import type { Config } from "../config/schema.ts";
import type { Secrets } from "../config/secrets.ts";
import { connectGitHub, type GitHubDeps, PULLS_PAGE_SIZE, type PullSummary } from "../connectors/github.ts";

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

export type OpenPulls =
  | { kind: "ok"; pulls: PullSummary[]; truncated: boolean }
  | { kind: "unavailable"; reason: string }
  | { kind: "error"; reason: string }
  | { kind: "not-watched" };

interface OpenPullsDeps extends GitHubDeps {
  config: Config;
  secrets: Secrets;
}

/** Fetches the open PRs of a watched repo live from GitHub. Never throws. */
export async function openPullsFor(repo: string, deps: OpenPullsDeps): Promise<OpenPulls> {
  if (!deps.config["pr-review"].repos.some((r) => r.repo === repo)) return { kind: "not-watched" };

  const github = await connectGitHub(deps.config.connectors.github, deps.secrets, deps);
  if ("problem" in github) return { kind: "unavailable", reason: `Open PRs can't be shown. ${github.problem}` };

  try {
    const pulls = await github.listOpenPulls(repo);
    return { kind: "ok", pulls, truncated: pulls.length >= PULLS_PAGE_SIZE };
  } catch (err) {
    return { kind: "error", reason: err instanceof Error ? err.message : String(err) };
  }
}
