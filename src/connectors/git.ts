/** Runs git in a checkout. Only network commands get credentials, and the token never reaches argv, process.env or output. */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { GitHubConnectorConfig } from "../config/schema.ts";
import { GH_TOKEN_VARS, githubHost, redact, type Secrets } from "../config/secrets.ts";

const execFileAsync = promisify(execFile);

export class GitError extends Error {
  override name = "GitError";
}

/** How git authenticates to GitHub: through the gh CLI's credential helper, or with a token from .env. */
export type GitAuth = { kind: "gh" } | { kind: "token"; token: string } | { kind: "none" };

export function gitAuth(gh: GitHubConnectorConfig, secrets: Secrets): GitAuth {
  if (gh.token_from === "gh") return { kind: "gh" };
  const token = secrets[gh.token_env];
  return token ? { kind: "token", token } : { kind: "none" };
}

/** The HTTPS clone URL of a repo on the configured GitHub. */
export const githubRemoteUrl = (gh: GitHubConnectorConfig, repo: string) => `https://${githubHost(gh.api_url)}/${repo}.git`;
/** The web address of the configured GitHub (github.com, a *.ghe.com tenant or an Enterprise Server host), for links. */
export const githubWebUrl = (gh: GitHubConnectorConfig) => `https://${githubHost(gh.api_url)}`;

/** The environment of every child process Studio starts in a checkout: no GitHub tokens, no prompts. */
export function childEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", ...extra };
  for (const name of GH_TOKEN_VARS) delete env[name];
  return env;
}

/**
 * Passed on every git call Studio makes. Claude edits files in the checkout, so Studio never runs
 * repo hooks or an fsmonitor command, whatever the checkout's config says.
 */
const HARDENED = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];

/** The token is read by this helper from the git child's own environment. */
const TOKEN_HELPER = '!f() { echo username=x-access-token; echo "password=$STUDIO_GIT_TOKEN"; }; f';

export interface Git {
  /** Runs a local git command and returns its stdout. Throws GitError with redacted output. */
  run(args: string[]): Promise<string>;
  /** Like run, with credentials, for clone, fetch and push. */
  net(args: string[]): Promise<string>;
  /** True when the command exits 0. */
  ok(args: string[]): Promise<boolean>;
}

export function gitIn(cwd: string, auth: GitAuth, opts: { timeoutMs?: number; secrets?: Secrets } = {}): Git {
  const secrets: Secrets = auth.kind === "token" ? { ...opts.secrets, git: auth.token } : (opts.secrets ?? {});
  const exec = async (args: string[], withAuth: boolean) => {
    let pre: string[] = [];
    let env = childEnv();
    if (withAuth && auth.kind === "gh") pre = ["-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential"];
    if (withAuth && auth.kind === "token") {
      pre = ["-c", "credential.helper=", "-c", `credential.helper=${TOKEN_HELPER}`];
      env = childEnv({ STUDIO_GIT_TOKEN: auth.token });
    }
    try {
      const { stdout } = await execFileAsync("git", [...HARDENED, ...pre, ...args], { cwd, env, encoding: "utf8", timeout: opts.timeoutMs ?? 300_000, maxBuffer: 20 * 1024 * 1024 });
      return stdout;
    } catch (err) {
      const e = err as { stderr?: string; message?: string };
      const detail = (e.stderr || e.message || String(err)).trim();
      throw new GitError(redact(`git ${args[0]} failed: ${detail}`, secrets));
    }
  };
  return {
    run: (args) => exec(args, false),
    net: (args) => exec(args, true),
    ok: (args) => exec(args, false).then(() => true, () => false),
  };
}
