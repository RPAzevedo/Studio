import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ResolvedHome } from "../config/home.ts";
import { ConfigError, loadConfig } from "../config/load.ts";
import type { Config } from "../config/schema.ts";
import { envFilePath, envFileTooOpen, loadSecrets, type Secrets } from "../config/secrets.ts";
import { readMarker } from "../core/marker.ts";
import { SCHEMA_VERSION } from "../core/version.ts";

export type CheckStatus = "ok" | "warn" | "fail" | "skip";

export interface Check {
  name: string;
  status: CheckStatus;
  detail: string;
}

export interface DoctorOptions {
  offline?: boolean;
  fetch?: typeof fetch;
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
  else if (marker.schema_version < SCHEMA_VERSION) add("Schema version", "fail", `Data home is v${marker.schema_version}, code expects v${SCHEMA_VERSION}. Run studio migrate.`);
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

  const gh = config.connectors.github;
  const ghToken = gh.enabled ? secrets[gh.token_env] : undefined;
  if (gh.enabled) add("GitHub token", ghToken ? "ok" : "fail", ghToken ? `${gh.token_env} is set` : `Add ${gh.token_env} to .env`);
  else add("GitHub connector", "skip", "Disabled in config/connectors.yaml");

  if (opts.offline) {
    add("Network checks", "skip", "Skipped (--offline)");
    return checks;
  }

  const doFetch = opts.fetch ?? fetch;
  if (claudeKey) await checkAnthropic(doFetch, claudeKey, add);
  if (gh.enabled && ghToken) await checkGitHub(doFetch, config, secrets, add);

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

async function checkGitHub(doFetch: typeof fetch, config: Config, secrets: Secrets, add: Add) {
  const gh = config.connectors.github;
  const headers = {
    authorization: `Bearer ${secrets[gh.token_env]}`,
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": "studio",
  };
  const { defaults, repos } = config["pr-review"];
  if (repos.length === 0) add("Watched repos", "warn", "None listed in config/pr-review.yaml");

  for (const r of repos) {
    try {
      const res = await doFetch(`${gh.api_url}/repos/${r.repo}`, { headers });
      if (!res.ok) {
        add(`Repo ${r.repo}`, "fail", res.status === 404 ? "Not found, or the token cannot see it" : `HTTP ${res.status}`);
        continue;
      }
      const body = (await res.json()) as { private?: boolean; default_branch?: string };
      add(`Repo ${r.repo}`, "ok", `${body.private ? "private" : "public"}, default branch ${body.default_branch ?? "?"}`);

      const file = r.directions_file ?? defaults.directions_file;
      if (file) {
        const f = await doFetch(`${gh.api_url}/repos/${r.repo}/contents/${file}`, { headers });
        add(`  ${file}`, f.ok ? "ok" : "warn", f.ok ? "Found; used as review directions" : "Not found; config directions only");
      }
    } catch (err) {
      add(`Repo ${r.repo}`, "fail", `Could not reach GitHub: ${String(err)}`);
    }
  }
}

const ICON: Record<CheckStatus, string> = { ok: "✓", warn: "!", fail: "✗", skip: "–" };

export function formatChecks(checks: Check[]): string {
  const width = Math.max(...checks.map((c) => c.name.length));
  return checks.map((c) => `${ICON[c.status]} ${c.name.padEnd(width)}  ${c.detail}`).join("\n");
}
