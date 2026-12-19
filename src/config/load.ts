import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { CODE_ROOT } from "../core/paths.ts";
import { type Config, type ConfigFile, configFiles } from "./schema.ts";

type Plain = Record<string, unknown>;

export class ConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid configuration:\n  ${issues.join("\n  ")}`);
    this.name = "ConfigError";
  }
}

const isPlain = (v: unknown): v is Plain => typeof v === "object" && v !== null && !Array.isArray(v);

/** Merges b into a. Objects merge key by key; arrays and scalars in b replace a. */
export function deepMerge(a: Plain, b: Plain): Plain {
  const out: Plain = { ...a };
  for (const [k, v] of Object.entries(b)) {
    const prev = out[k];
    out[k] = isPlain(prev) && isPlain(v) ? deepMerge(prev, v) : v;
  }
  return out;
}

function readYaml(path: string): Plain {
  if (!existsSync(path)) return {};
  const value: unknown = parse(readFileSync(path, "utf8"));
  if (value == null) return {};
  if (!isPlain(value)) throw new ConfigError([`${path}: expected a mapping at the top level`]);
  return value;
}

/**
 * Overrides from STUDIO__<FILE>__<KEY>__<KEY>=value, e.g. STUDIO__APP__SERVER__PORT=4801.
 * Values are parsed as YAML scalars, so numbers and booleans keep their type.
 */
export function envOverrides(env: NodeJS.ProcessEnv): Partial<Record<ConfigFile, Plain>> {
  const out: Partial<Record<ConfigFile, Plain>> = {};
  const files = Object.keys(configFiles) as ConfigFile[];
  for (const [name, raw] of Object.entries(env)) {
    if (!name.startsWith("STUDIO__") || raw === undefined) continue;
    const [fileKey, ...path] = name.slice("STUDIO__".length).toLowerCase().split("__");
    const file = files.find((f) => f.replace("-", "_") === fileKey);
    if (!file || path.length === 0) continue;
    let node: Plain = { [path.at(-1)!]: parse(raw) as unknown };
    for (const key of path.slice(0, -1).reverse()) node = { [key]: node };
    out[file] = deepMerge(out[file] ?? {}, node);
  }
  return out;
}

/**
 * Loads configuration in layers: code defaults, then <home>/config/<file>.yaml,
 * then STUDIO__ environment overrides. Validates and freezes the result.
 */
export function loadConfig(home: string, env: NodeJS.ProcessEnv = process.env): Config {
  const defaults = readYaml(join(CODE_ROOT, "config", "defaults.yaml"));
  const overrides = envOverrides(env);
  const issues: string[] = [];
  const result: Partial<Record<ConfigFile, unknown>> = {};

  for (const [file, schema] of Object.entries(configFiles) as [ConfigFile, z.ZodType][]) {
    const base = isPlain(defaults[file]) ? (defaults[file] as Plain) : {};
    const merged = deepMerge(deepMerge(base, readYaml(join(home, "config", `${file}.yaml`))), overrides[file] ?? {});
    const parsed = schema.safeParse(merged);
    if (parsed.success) result[file] = parsed.data;
    else for (const issue of parsed.error.issues) issues.push(`config/${file}.yaml: ${issue.path.join(".") || "(root)"}: ${issue.message}`);
  }

  if (issues.length) throw new ConfigError(issues);
  return deepFreeze(result) as Config;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}
