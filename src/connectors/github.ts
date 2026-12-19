/** Minimal GitHub client (REST plus one GraphQL query). It owns URLs, headers, error wording and token redaction. */
import type { GitHubConnectorConfig } from "../config/schema.ts";
import { type CommandRunner, redact, resolveGitHubToken, type Secrets } from "../config/secrets.ts";

export class GitHubError extends Error {
  override name = "GitHubError";
}

/** Replaceable I/O, injected by tests. */
export interface GitHubDeps {
  fetch?: typeof fetch;
  run?: CommandRunner;
}

export const MERGE_METHODS = ["merge", "squash", "rebase"] as const;
export type MergeMethod = (typeof MERGE_METHODS)[number];

/**
 * Combined result of all checks and commit statuses on the PR's head commit.
 * "unknown" means the token may not read them (e.g. a fine-grained token without Checks or Commit statuses access).
 */
export type CiState = "success" | "failure" | "pending" | "none" | "unknown";

export interface PullSummary {
  number: number;
  title: string;
  url: string;
  author: string;
  draft: boolean;
  base: string;
  labels: string[];
  updatedAt: string;
  headSha: string;
  ci: CiState;
  mergeable: "mergeable" | "conflicting" | "unknown";
  /** GitHub's mergeStateStatus, e.g. CLEAN, BLOCKED, BEHIND, DIRTY, UNSTABLE. */
  mergeState: string;
  /** True when the head branch lives in a fork. */
  crossRepo: boolean;
}

/** What Studio needs to check out and push a PR's branch. */
export interface PullBranch {
  state: string;
  headSha: string;
  headBranch: string;
  /** owner/name of the repo holding the head branch; differs from the PR's repo for forks. */
  headRepo: string;
  base: string;
}

export interface OpenPullList {
  pulls: PullSummary[];
  /** Methods the repo allows, in MERGE_METHODS order. */
  mergeMethods: MergeMethod[];
  /** The method GitHub preselects for the token's user in this repo. */
  defaultMergeMethod: MergeMethod;
}

/** A merged or closed PR, for the Repos page's "Merged & closed" tab. */
export interface ClosedPullSummary {
  number: number;
  title: string;
  url: string;
  author: string;
  base: string;
  labels: string[];
  state: "merged" | "closed";
  /** When it was merged, or closed without merging. */
  closedAt: string;
}

export interface GitHubClient {
  /** Where the token came from, for doctor. */
  tokenSource: string;
  getRepo(repo: string): Promise<{ private: boolean; defaultBranch: string }>;
  hasFile(repo: string, path: string): Promise<boolean>;
  /** Open PRs, most recently updated first, with CI status. Returns at most PULLS_PAGE_SIZE. */
  listOpenPulls(repo: string): Promise<OpenPullList>;
  /**
   * The CLOSED_PULLS_SHOWN most recently merged or closed PRs, newest first. GitHub can't order PRs by close
   * time, so this sorts the CLOSED_PULLS_CANDIDATES most recently updated ones. Closing a PR updates it, so a
   * recent closure is only missed if that many closed PRs were updated after it.
   */
  listClosedPulls(repo: string): Promise<ClosedPullSummary[]>;
  /** Merges only if the head is still `sha`, so commits pushed after the page loaded are never merged unseen. */
  mergePull(repo: string, number: number, opts: { method: MergeMethod; sha: string }): Promise<void>;
  closePull(repo: string, number: number): Promise<void>;
  getPull(repo: string, number: number): Promise<PullBranch>;
}

export const PULLS_PAGE_SIZE = 100;
export const CLOSED_PULLS_SHOWN = 20;
/** GitHub's maximum page size. */
export const CLOSED_PULLS_CANDIDATES = 100;

/**
 * The GraphQL endpoint for a REST API URL.
 * https://api.github.com → https://api.github.com/graphql; Enterprise Server …/api/v3 → …/api/graphql.
 */
export function graphqlUrl(apiUrl: string): string {
  const base = apiUrl.replace(/\/+$/, "");
  return /\/api\/v3$/.test(base) ? base.replace(/\/v3$/, "/graphql") : `${base}/graphql`;
}

const OPEN_PULLS_QUERY = `query($owner: String!, $name: String!, $first: Int!) {
  repository(owner: $owner, name: $name) {
    mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed viewerDefaultMergeMethod
    pullRequests(states: OPEN, first: $first, orderBy: {field: UPDATED_AT, direction: DESC}) {
      nodes {
        number title url isDraft baseRefName headRefOid updatedAt mergeable mergeStateStatus isCrossRepository
        author { login }
        labels(first: 20) { nodes { name } }
        commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
      }
    }
  }
}`;

const CLOSED_PULLS_QUERY = `query($owner: String!, $name: String!, $first: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: [MERGED, CLOSED], first: $first, orderBy: {field: UPDATED_AT, direction: DESC}) {
      nodes {
        number title url baseRefName state mergedAt closedAt
        author { login }
        labels(first: 20) { nodes { name } }
      }
    }
  }
}`;

interface RawClosedPull {
  number: number;
  title: string;
  url: string;
  baseRefName: string;
  state: "MERGED" | "CLOSED" | "OPEN";
  mergedAt: string | null;
  closedAt: string | null;
  author: { login: string } | null;
  labels: { nodes: { name: string }[] } | null;
}

/** The fields Studio reads from OPEN_PULLS_QUERY. */
interface RawRepo {
  mergeCommitAllowed: boolean;
  squashMergeAllowed: boolean;
  rebaseMergeAllowed: boolean;
  viewerDefaultMergeMethod: "MERGE" | "SQUASH" | "REBASE";
  /** A node is null when GitHub refused a non-nullable field inside it. */
  pullRequests: { nodes: (RawPull | null)[] };
}

interface RawPull {
  number: number;
  title: string;
  url: string;
  isDraft: boolean;
  baseRefName: string;
  headRefOid: string;
  updatedAt: string;
  mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN";
  mergeStateStatus: string;
  isCrossRepository?: boolean;
  author: { login: string } | null;
  labels: { nodes: { name: string }[] } | null;
  commits: { nodes: { commit: { statusCheckRollup: { state: string } | null } }[] };
}

interface GraphQLError {
  type?: string;
  message?: string;
  path?: (string | number)[];
}

/** UI wording for a GraphQL error that left no usable data. */
function graphqlFailure(error: GraphQLError | undefined, token: string): string {
  if (!error) return "GitHub returned no data";
  if (error.type === "NOT_FOUND") return "Not found, or the token cannot see it";
  return redact(`GitHub said: ${error.message ?? "unknown error"}`, { token });
}

/** Indexes of PR nodes whose CI rollup GitHub refused, from paths like repository.pullRequests.nodes.3.commits…statusCheckRollup. */
function pullsWithHiddenCi(errors: GraphQLError[]): Set<number> {
  const hidden = new Set<number>();
  for (const { path = [] } of errors) {
    const index = path[3];
    if (path[1] === "pullRequests" && typeof index === "number" && path.includes("statusCheckRollup")) hidden.add(index);
  }
  return hidden;
}

function ciState(rollup: string | undefined): CiState {
  switch (rollup) {
    case "SUCCESS":
      return "success";
    case "FAILURE":
    case "ERROR":
      return "failure";
    case "PENDING":
    case "EXPECTED":
      return "pending";
    default:
      return "none";
  }
}

/**
 * Returns a client for the configured GitHub, or the reason there isn't one
 * (connector disabled, no token). Client methods throw GitHubError with a message fit for the UI.
 */
export async function connectGitHub(gh: GitHubConnectorConfig, secrets: Secrets, deps: GitHubDeps = {}): Promise<GitHubClient | { problem: string }> {
  if (!gh.enabled) return { problem: "The GitHub connector is disabled in config/connectors.yaml" };
  const resolved = await resolveGitHubToken(gh, secrets, deps.run);
  if ("problem" in resolved) return resolved;

  const { token } = resolved;
  const doFetch = deps.fetch ?? fetch;
  const headers = {
    authorization: `Bearer ${token}`,
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": "studio",
  };

  const request = async (url: string, init: { method?: string; body?: unknown } = {}): Promise<Response> => {
    try {
      return await doFetch(url, {
        method: init.method ?? "GET",
        headers: init.body === undefined ? headers : { ...headers, "content-type": "application/json" },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
    } catch (err) {
      throw new GitHubError(redact(`Could not reach GitHub: ${String(err)}`, { token }));
    }
  };
  const get = (path: string) => request(`${gh.api_url}${path}`);
  const getJson = async <T,>(path: string): Promise<T> => {
    const res = await get(path);
    if (!res.ok) throw new GitHubError(res.status === 404 ? "Not found, or the token cannot see it" : `GitHub returned HTTP ${res.status}`);
    return (await res.json()) as T;
  };
  /**
   * Runs a query and returns its data with any field errors. GraphQL answers partially: a field the token
   * may not read comes back null with an error naming its path. So this throws only when there is no data at all.
   */
  const graphql = async <T,>(query: string, variables: Record<string, unknown>): Promise<{ data: T; errors: GraphQLError[] }> => {
    const res = await request(graphqlUrl(gh.api_url), { method: "POST", body: { query, variables } });
    if (!res.ok) throw new GitHubError(`GitHub returned HTTP ${res.status}`);
    const body = (await res.json()) as { data?: T | null; errors?: GraphQLError[] };
    const errors = body.errors ?? [];
    if (!body.data) throw new GitHubError(graphqlFailure(errors[0], token));
    return { data: body.data, errors };
  };
  /** A PR write (merge, close). GitHub's own message is shown where it explains a refusal. */
  const writePull = async (path: string, method: "PUT" | "PATCH", body: unknown, verb: string): Promise<void> => {
    const res = await request(`${gh.api_url}${path}`, { method, body });
    if (res.ok) return;
    const message = ((await res.json().catch(() => ({}))) as { message?: string }).message;
    if (res.status === 409) throw new GitHubError("The PR changed since this page loaded. Refresh and try again.");
    if (res.status === 403 || res.status === 404) throw new GitHubError(`The token can't ${verb} this PR. It needs pull request and contents write access.`);
    throw new GitHubError(redact(message ? `GitHub refused: ${message}` : `GitHub returned HTTP ${res.status}`, { token }));
  };

  return {
    tokenSource: resolved.source,
    async getRepo(repo) {
      const r = await getJson<{ private?: boolean; default_branch?: string }>(`/repos/${repo}`);
      return { private: r.private ?? false, defaultBranch: r.default_branch ?? "?" };
    },
    async hasFile(repo, path) {
      return (await get(`/repos/${repo}/contents/${path}`)).ok;
    },
    async listOpenPulls(repo) {
      const [owner, name] = repo.split("/");
      const { data, errors } = await graphql<{ repository: RawRepo | null }>(OPEN_PULLS_QUERY, { owner, name, first: PULLS_PAGE_SIZE });
      const r = data.repository;
      if (!r) throw new GitHubError(graphqlFailure(errors.find((e) => e.path?.[0] === "repository") ?? errors[0], token));
      const ciHidden = pullsWithHiddenCi(errors);
      const allowed = { merge: r.mergeCommitAllowed, squash: r.squashMergeAllowed, rebase: r.rebaseMergeAllowed };
      const mergeMethods = MERGE_METHODS.filter((m) => allowed[m]);
      const preferred = r.viewerDefaultMergeMethod.toLowerCase() as MergeMethod;
      return {
        mergeMethods,
        defaultMergeMethod: mergeMethods.includes(preferred) ? preferred : (mergeMethods[0] ?? "merge"),
        pulls: r.pullRequests.nodes.flatMap((p, i) => (p ? [{ p, i }] : [])).map(({ p, i }) => ({
          number: p.number,
          title: p.title,
          url: p.url,
          author: p.author?.login ?? "unknown",
          draft: p.isDraft,
          base: p.baseRefName,
          labels: (p.labels?.nodes ?? []).map((l) => l.name),
          updatedAt: p.updatedAt,
          headSha: p.headRefOid,
          ci: ciHidden.has(i) ? "unknown" : ciState(p.commits.nodes[0]?.commit.statusCheckRollup?.state),
          mergeable: p.mergeable === "MERGEABLE" ? "mergeable" : p.mergeable === "CONFLICTING" ? "conflicting" : "unknown",
          mergeState: p.mergeStateStatus,
          crossRepo: p.isCrossRepository ?? false,
        })),
      };
    },
    async listClosedPulls(repo) {
      const [owner, name] = repo.split("/");
      const { data, errors } = await graphql<{ repository: { pullRequests: { nodes: (RawClosedPull | null)[] } } | null }>(CLOSED_PULLS_QUERY, { owner, name, first: CLOSED_PULLS_CANDIDATES });
      const r = data.repository;
      if (!r) throw new GitHubError(graphqlFailure(errors.find((e) => e.path?.[0] === "repository") ?? errors[0], token));
      return r.pullRequests.nodes
        .filter((p): p is RawClosedPull => p !== null)
        .map((p) => ({
          number: p.number,
          title: p.title,
          url: p.url,
          author: p.author?.login ?? "unknown",
          base: p.baseRefName,
          labels: (p.labels?.nodes ?? []).map((l) => l.name),
          state: p.state === "MERGED" ? ("merged" as const) : ("closed" as const),
          closedAt: p.mergedAt ?? p.closedAt ?? "",
        }))
        .sort((a, b) => b.closedAt.localeCompare(a.closedAt))
        .slice(0, CLOSED_PULLS_SHOWN);
    },
    async mergePull(repo, number, { method, sha }) {
      await writePull(`/repos/${repo}/pulls/${number}/merge`, "PUT", { merge_method: method, sha }, "merge");
    },
    async closePull(repo, number) {
      await writePull(`/repos/${repo}/pulls/${number}`, "PATCH", { state: "closed" }, "close");
    },
    async getPull(repo, number) {
      const p = await getJson<{ state: string; head: { sha: string; ref: string; repo: { full_name: string } | null }; base: { ref: string } }>(`/repos/${repo}/pulls/${number}`);
      return { state: p.state, headSha: p.head.sha, headBranch: p.head.ref, headRepo: p.head.repo?.full_name ?? "", base: p.base.ref };
    },
  };
}
