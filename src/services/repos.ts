import type { Config } from "../config/schema.ts";
import type { Secrets } from "../config/secrets.ts";
import { type ClosedPullSummary, connectGitHub, type GitHubClient, type GitHubDeps, MERGE_METHODS, type MergeMethod, type OpenPullList, PULLS_PAGE_SIZE } from "../connectors/github.ts";

export interface RepoOverview {
  repo: string;
  skills: string[];
  directionsFile?: string;
}

/** Each watched repo from pr-review.yaml, with the defaults applied. */
export function repoOverviews(config: Config): RepoOverview[] {
  const { defaults, repos } = config["pr-review"];
  return repos.map((r) => ({
    repo: r.repo,
    skills: r.skills ?? defaults.skills ?? [],
    directionsFile: r.directions_file ?? defaults.directions_file,
  }));
}

/** Why a GitHub call could not run or failed. Shared by reads and writes. */
export type Failure = { kind: "unavailable"; reason: string } | { kind: "error"; reason: string } | { kind: "not-watched" };

export type OpenPulls = ({ kind: "ok"; truncated: boolean } & OpenPullList) | Failure;

export type ClosedPulls = { kind: "ok"; pulls: ClosedPullSummary[] } | Failure;

export type PullAction = { kind: "ok" } | { kind: "invalid"; reason: string } | Failure;

export interface RepoDeps extends GitHubDeps {
  config: Config;
  secrets: Secrets;
}

export const isWatched = (repo: string, config: Config) => config["pr-review"].repos.some((r) => r.repo === repo);

/** Connects to GitHub for a watched repo and runs `use`, turning every failure into a result. Never throws. */
export async function withGitHub<T>(repo: string, deps: RepoDeps, what: string, use: (github: GitHubClient) => Promise<T>): Promise<T | Failure> {
  if (!isWatched(repo, deps.config)) return { kind: "not-watched" };
  const github = await connectGitHub(deps.config.connectors.github, deps.secrets, deps);
  if ("problem" in github) return { kind: "unavailable", reason: `${what} ${github.problem}` };
  try {
    return await use(github);
  } catch (err) {
    return { kind: "error", reason: err instanceof Error ? err.message : String(err) };
  }
}

/** Fetches the open PRs of a watched repo live from GitHub, with CI status. Never throws. */
export async function openPullsFor(repo: string, deps: RepoDeps): Promise<OpenPulls> {
  return withGitHub(repo, deps, "Open PRs can't be shown.", async (github) => {
    const list = await github.listOpenPulls(repo);
    return { kind: "ok" as const, ...list, truncated: list.pulls.length >= PULLS_PAGE_SIZE };
  });
}

/** Fetches the most recently merged or closed PRs of a watched repo live from GitHub. Never throws. */
export async function closedPullsFor(repo: string, deps: RepoDeps): Promise<ClosedPulls> {
  return withGitHub(repo, deps, "Merged and closed PRs can't be shown.", async (github) => ({ kind: "ok" as const, pulls: await github.listClosedPulls(repo) }));
}

const isMergeMethod = (m: string): m is MergeMethod => (MERGE_METHODS as readonly string[]).includes(m);

/** Merges a PR of a watched repo, only if its head is still `sha`. Never throws. */
export async function mergePull(repo: string, number: number, opts: { method: string; sha: string }, deps: RepoDeps): Promise<PullAction> {
  const { method, sha } = opts;
  if (!isMergeMethod(method)) return { kind: "invalid", reason: `Unknown merge method: ${method}` };
  if (!/^[0-9a-f]{40}$/.test(sha)) return { kind: "invalid", reason: "Missing or malformed head commit SHA" };
  return withGitHub(repo, deps, "Can't merge.", async (github) => {
    await github.mergePull(repo, number, { method, sha });
    return { kind: "ok" as const };
  });
}

/** Closes a PR of a watched repo without merging. Never throws. */
export async function closePull(repo: string, number: number, deps: RepoDeps): Promise<PullAction> {
  return withGitHub(repo, deps, "Can't close.", async (github) => {
    await github.closePull(repo, number);
    return { kind: "ok" as const };
  });
}
