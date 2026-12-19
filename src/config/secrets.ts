import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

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
