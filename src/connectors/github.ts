/** Minimal GitHub REST client. It owns URLs, headers, error wording and token redaction. */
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

export interface PullSummary {
  number: number;
  title: string;
  url: string;
  author: string;
  draft: boolean;
  base: string;
  labels: string[];
  updatedAt: string;
}

export interface GitHubClient {
  /** Where the token came from, for doctor. */
  tokenSource: string;
  getRepo(repo: string): Promise<{ private: boolean; defaultBranch: string }>;
  hasFile(repo: string, path: string): Promise<boolean>;
  /** Open PRs, most recently updated first. Returns at most PULLS_PAGE_SIZE. */
  listOpenPulls(repo: string): Promise<PullSummary[]>;
}

export const PULLS_PAGE_SIZE = 100;

/** The fields Studio reads from GET /repos/{owner}/{repo}/pulls. */
interface RawPull {
  number: number;
  title: string;
  html_url: string;
  user: { login: string } | null;
  draft?: boolean;
  base: { ref: string };
  labels: { name: string }[];
  updated_at: string;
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

  const get = async (path: string): Promise<Response> => {
    try {
      return await doFetch(`${gh.api_url}${path}`, { headers });
    } catch (err) {
      throw new GitHubError(redact(`Could not reach GitHub: ${String(err)}`, { token }));
    }
  };
  const getJson = async <T,>(path: string): Promise<T> => {
    const res = await get(path);
    if (!res.ok) throw new GitHubError(res.status === 404 ? "Not found, or the token cannot see it" : `GitHub returned HTTP ${res.status}`);
    return (await res.json()) as T;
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
      const pulls = await getJson<RawPull[]>(`/repos/${repo}/pulls?state=open&sort=updated&direction=desc&per_page=${PULLS_PAGE_SIZE}`);
      return pulls.map((p) => ({
        number: p.number,
        title: p.title,
        url: p.html_url,
        author: p.user?.login ?? "unknown",
        draft: p.draft ?? false,
        base: p.base.ref,
        labels: p.labels.map((l) => l.name),
        updatedAt: p.updated_at,
      }));
    },
  };
}
