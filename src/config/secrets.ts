import { execFile } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseEnv, promisify } from "node:util";
import type { GitHubConnectorConfig } from "./schema.ts";

const execFileAsync = promisify(execFile);

export type Secrets = Readonly<Record<string, string>>;

export const envFilePath = (home: string) => join(home, ".env");

/**
 * Reads <home>/.env into a private, frozen object.
 * Nothing is copied into process.env, so child processes and logs never inherit secrets.
 */
export function loadSecrets(home: string): Secrets {
  const path = envFilePath(home);
  if (!existsSync(path)) return Object.freeze({});
  const parsed = parseEnv(readFileSync(path, "utf8")) as Record<string, string | undefined>;
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed)) if (v) clean[k] = v;
  return Object.freeze(clean);
}

/** True when the .env file can be read by group or others (should be chmod 600). */
export function envFileTooOpen(home: string): boolean {
  const path = envFilePath(home);
  if (!existsSync(path) || process.platform === "win32") return false;
  return (statSync(path).mode & 0o077) !== 0;
}

/** Masks every secret value that appears in text. */
export function redact(text: string, secrets: Secrets): string {
  let out = text;
  for (const value of Object.values(secrets)) {
    if (value.length >= 8) out = out.split(value).join(`${value.slice(0, 4)}…[redacted]`);
  }
  return out;
}

/** Runs a command and returns its stdout. Injected in tests. */
export type CommandRunner = (cmd: string, args: string[]) => Promise<string>;

/** Variables gh reads before its keychain login. Removed so a shell export can't pose as the gh login. */
export const GH_TOKEN_VARS = ["GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN"];

export const runCommand: CommandRunner = async (cmd, args) => {
  const env = { ...process.env };
  for (const name of GH_TOKEN_VARS) delete env[name];
  const { stdout } = await execFileAsync(cmd, args, { timeout: 5000, encoding: "utf8", env });
  return stdout;
};

type GitHubToken = { token: string; source: string } | { problem: string };

/**
 * The GitHub host the gh CLI knows the login under, derived from the API URL.
 * api.github.com → github.com and api.<tenant>.ghe.com → <tenant>.ghe.com.
 * Enterprise Server serves its API under /api/v3 on the host itself, so that host is kept.
 */
export function githubHost(apiUrl: string): string {
  const url = new URL(apiUrl);
  return url.pathname.startsWith("/api/") ? url.host : url.host.replace(/^api\./, "");
}

/**
 * Finds the GitHub token. With token_from: gh it asks the gh CLI each time, so the token
 * stays in the macOS keychain and refreshes are picked up. Never throws.
 */
export async function resolveGitHubToken(gh: GitHubConnectorConfig, secrets: Secrets, run: CommandRunner = runCommand): Promise<GitHubToken> {
  if (gh.token_from === "env") {
    const token = secrets[gh.token_env];
    return token ? { token, source: `${gh.token_env} in .env` } : { problem: `Add ${gh.token_env} to .env` };
  }
  const host = githubHost(gh.api_url);
  try {
    const token = (await run("gh", ["auth", "token", "--hostname", host])).trim();
    if (token) return { token, source: `gh CLI login for ${host}` };
  } catch {
    // Not installed, not logged in, or timed out: all mean the same to the user.
  }
  return { problem: `The gh CLI has no login for ${host}. Run: gh auth login --hostname ${host}` };
}
