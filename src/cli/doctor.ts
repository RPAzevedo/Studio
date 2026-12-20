import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ResolvedHome } from "../config/home.ts";
import { ConfigError, loadConfig } from "../config/load.ts";
import type { Config } from "../config/schema.ts";
import { type CommandRunner, envFilePath, envFileTooOpen, loadSecrets, runCommand } from "../config/secrets.ts";
import { connectGitHub, type GitHubClient, type GitHubDeps } from "../connectors/github.ts";
import { readMarker } from "../core/marker.ts";
import { SCHEMA_VERSION } from "../core/version.ts";
import { repoOverviews } from "../services/repos.ts";

export type CheckStatus = "ok" | "warn" | "fail" | "skip";

export interface Check {
  name: string;
  status: CheckStatus;
  detail: string;
}

export interface DoctorOptions extends GitHubDeps {
  offline?: boolean;
}

/** Runs every health check against a data home. Never throws; failures become checks. */
export async function runDoctor(resolved: ResolvedHome, opts: DoctorOptions = {}): Promise<Check[]> {
  const home = resolved.path;
  const checks: Check[] = [];
  const add = (name: string, status: CheckStatus, detail: string) => checks.push({ name, status, detail });

  add("Data home", existsSync(home) ? "ok" : "fail", `${home} (from ${resolved.source})`);
  if (!existsSync(home)) {
    add("Next step", "fail", `Run: studio init ${home}`);
    return checks;
  }

  const marker = readMarker(home);
  if (!marker) add("Marker file", "fail", "studio.yaml is missing. Run studio init --force to add it.");
  else if (marker.schema_version < SCHEMA_VERSION) add("Schema version", "fail", `Data home is v${marker.schema_version}, code expects v${SCHEMA_VERSION}. Studio has no migration for it yet; create a new data home with studio init and move your files over.`);
  else if (marker.schema_version > SCHEMA_VERSION) add("Schema version", "fail", `Data home is v${marker.schema_version}, newer than this code (v${SCHEMA_VERSION}). Update the code.`);
  else add("Schema version", "ok", `v${marker.schema_version}`);

  let config: Config | undefined;
  try {
    config = loadConfig(home);
    add("Configuration", "ok", "All files in config/ are valid");
  } catch (err) {
    add("Configuration", "fail", err instanceof ConfigError ? err.issues.join("; ") : String(err));
  }

  const secrets = loadSecrets(home);
  if (!existsSync(envFilePath(home))) add(".env file", "fail", "Missing. Run studio init --force to create it.");
  else if (envFileTooOpen(home)) add(".env file", "warn", `Readable by others. Run: chmod 600 ${envFilePath(home)}`);
  else add(".env file", "ok", "Present, permissions 600");

  checkGitSafety(home, add);

  if (!config) return checks;

  const claudeKey = secrets[config.claude.api_key_env];
  add("Claude API key", claudeKey ? "ok" : "fail", claudeKey ? `${config.claude.api_key_env} is set` : `Add ${config.claude.api_key_env} to .env`);

  await checkClaudeCli(config.claude.cli.command, opts.run ?? runCommand, add);

  let github: GitHubClient | undefined;
  if (config.connectors.github.enabled) {
    const conn = await connectGitHub(config.connectors.github, secrets, opts);
    if ("problem" in conn) add("GitHub token", "fail", conn.problem);
    else {
      github = conn;
      add("GitHub token", "ok", `From ${conn.tokenSource}`);
    }
  } else add("GitHub connector", "skip", "Disabled in config/connectors.yaml");

  if (opts.offline) {
    add("Network checks", "skip", "Skipped (--offline)");
    return checks;
  }

  const doFetch = opts.fetch ?? fetch;
  if (claudeKey) await checkAnthropic(doFetch, claudeKey, add);
  if (github) await checkGitHub(github, config, add);

  return checks;
}

type Add = (name: string, status: CheckStatus, detail: string) => void;

function checkGitSafety(home: string, add: Add) {
  if (!existsSync(join(home, ".git"))) {
    add("Git history", "warn", "Data home is not a git repo. Run git init there to get history and undo.");
    return;
  }
  const ignore = existsSync(join(home, ".gitignore")) ? readFileSync(join(home, ".gitignore"), "utf8") : "";
  const ignored = ignore.split("\n").some((l) => l.trim() === ".env");
  let tracked = false;
  try {
    execFileSync("git", ["ls-files", "--error-unmatch", ".env"], { cwd: home, stdio: "ignore" });
    tracked = true;
  } catch {
    tracked = false;
  }
  if (tracked) add("Secrets in git", "fail", ".env is tracked by git. Run: git rm --cached .env");
  else if (!ignored) add("Secrets in git", "warn", "Add .env to .gitignore");
  else add("Secrets in git", "ok", ".env is ignored");
}

/**
 * "Resolve with Claude" needs the Claude Code CLI, installed and logged in. Without it only that button fails,
 * so problems are warnings. `--version` works logged out, so the login is checked separately.
 */
async function checkClaudeCli(command: string, run: CommandRunner, add: Add) {
  let version: string;
  try {
    version = (await run(command, ["--version"])).trim().split("\n")[0]?.slice(0, 60) ?? "";
  } catch {
    add("Claude Code CLI", "warn", `${command} not found. Install Claude Code and log in to resolve PR conflicts from the Repos page.`);
    return;
  }
  // A logged-out CLI prints {"loggedIn": false} but exits 1, which the runner reports as an error carrying stdout.
  let output: string | undefined;
  try {
    output = await run(command, ["auth", "status", "--json"]);
  } catch (err) {
    output = (err as { stdout?: string }).stdout;
  }
  let status: { loggedIn?: boolean; authMethod?: string } | undefined;
  try {
    status = output ? (JSON.parse(output) as typeof status) : undefined;
  } catch {
    status = undefined;
  }
  if (status?.loggedIn) add("Claude Code CLI", "ok", `${command} ${version}, logged in${status.authMethod ? ` (${status.authMethod})` : ""}`);
  else if (status) add("Claude Code CLI", "warn", `${command} ${version} is not logged in. Run: ${command} auth login`);
  else add("Claude Code CLI", "warn", `${command} ${version}: couldn't read its login status (${command} auth status)`);
}

async function checkAnthropic(doFetch: typeof fetch, key: string, add: Add) {
  try {
    const res = await doFetch("https://api.anthropic.com/v1/models?limit=1", {
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
    });
    add("Claude API access", res.ok ? "ok" : "fail", res.ok ? "Key accepted" : `HTTP ${res.status}`);
  } catch (err) {
    add("Claude API access", "fail", `Could not reach api.anthropic.com: ${String(err)}`);
  }
}

async function checkGitHub(github: GitHubClient, config: Config, add: Add) {
  const repos = repoOverviews(config);
  if (repos.length === 0) add("Watched repos", "warn", "None listed in config/pr-review.yaml");

  for (const r of repos) {
    try {
      const info = await github.getRepo(r.repo);
      add(`Repo ${r.repo}`, "ok", `${info.private ? "private" : "public"}, default branch ${info.defaultBranch}`);
      if (r.directionsFile) {
        const found = await github.hasFile(r.repo, r.directionsFile);
        add(`  ${r.directionsFile}`, found ? "ok" : "warn", found ? "Found; used as review directions" : "Not found; config directions only");
      }
    } catch (err) {
      add(`Repo ${r.repo}`, "fail", err instanceof Error ? err.message : String(err));
    }
  }
}

const ICON: Record<CheckStatus, string> = { ok: "✓", warn: "!", fail: "✗", skip: "–" };

export function formatChecks(checks: Check[]): string {
  const width = Math.max(...checks.map((c) => c.name.length));
  return checks.map((c) => `${ICON[c.status]} ${c.name.padEnd(width)}  ${c.detail}`).join("\n");
}
