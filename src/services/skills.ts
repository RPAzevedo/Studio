/** Skills: folders in <data home>/skills/, each with a SKILL.md that has `name` and `description` in its frontmatter. */
import { type Dirent, existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "../config/schema.ts";
import { readRecord } from "../core/records.ts";
import { repoOverviews } from "./repos.ts";

export interface Skill {
  /** The folder name. pr-review.yaml refers to skills by it. */
  id: string;
  name: string;
  description?: string;
  body: string;
  /** Why the skill can't be used as it is, e.g. SKILL.md is missing or has no frontmatter. */
  problem?: string;
}

export const skillsDir = (home: string) => join(home, "skills");

/** Every skill folder in the data home, sorted by folder name. Broken skills are listed with a problem, not skipped. */
export function listSkills(home: string): Skill[] {
  const dir = skillsDir(home);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => !e.name.startsWith(".") && isFolder(dir, e))
    .map((e) => (e.isSymbolicLink() && !existsSync(join(dir, e.name)) ? brokenLink(e.name) : readSkill(dir, e.name)))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** A folder, or a symlink to one (a common way to share skills from another checkout). A broken symlink counts, so it is listed with its problem. */
function isFolder(dir: string, e: Dirent): boolean {
  if (e.isDirectory()) return true;
  if (!e.isSymbolicLink()) return false;
  try {
    return statSync(join(dir, e.name)).isDirectory();
  } catch {
    return true;
  }
}

const brokenLink = (id: string): Skill => ({ id, name: id, body: "", problem: "This is a symlink to something that doesn't exist" });

function readSkill(dir: string, id: string): Skill {
  const path = join(dir, id, "SKILL.md");
  if (!existsSync(path)) return { id, name: id, body: "", problem: "No SKILL.md in this folder" };
  let record: ReturnType<typeof readRecord<Record<string, unknown>>>;
  try {
    record = readRecord<Record<string, unknown>>(path);
  } catch (err) {
    return { id, name: id, body: "", problem: `SKILL.md frontmatter isn't valid YAML: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (!record || typeof record.data !== "object" || record.data === null) return { id, name: id, body: "", problem: "SKILL.md has no frontmatter (name and description between --- lines)" };
  const { name, description } = record.data;
  const skill: Skill = { id, name: typeof name === "string" && name ? name : id, body: record.body };
  if (typeof description === "string" && description) skill.description = description;
  else skill.problem = "SKILL.md frontmatter has no description";
  return skill;
}

/** Who uses each skill: "defaults" when pr-review.yaml's defaults list it, then each watched repo whose resolved skills include it. */
export function skillUsage(config: Config): Map<string, string[]> {
  const usage = new Map<string, string[]>();
  const add = (id: string, user: string) => usage.set(id, [...(usage.get(id) ?? []), user]);
  for (const id of config["pr-review"].defaults.skills ?? []) add(id, "defaults");
  for (const r of repoOverviews(config)) for (const id of r.skills) add(id, r.repo);
  return usage;
}
