/**
 * The tasks Studio can hand to Claude, for the Tasks page. Prompts come from the functions that build the real ones,
 * and settings from the loaded config, so the page shows what Claude actually gets.
 */
import type { Config } from "../config/schema.ts";
import { CLAUDE_ALLOWED_TOOLS, CLAUDE_DISALLOWED_TOOLS, CLAUDE_TOOLS, resolvePrompt, verifyCommandFor } from "./conflicts.ts";
import { repoOverviews } from "./repos.ts";
import { listSkills, type Skill } from "./skills.ts";

export type TaskStatus = "live" | "planned";

export interface TaskText {
  title: string;
  text: string;
}

export interface TaskInfo {
  id: string;
  title: string;
  status: TaskStatus;
  /** For planned tasks: when it lands, e.g. "roadmap phase 4". */
  plannedFor?: string;
  summary: string;
  trigger: string;
  runsOn: string;
  prompts: TaskText[];
  promptNote?: string;
  /** Skill ids the task uses; `skill` is undefined when <data home>/skills has no such folder. */
  skills: { id: string; skill?: Skill }[];
  skillsNote?: string;
  tools: { label: string; items: string[] }[];
  /** A list value is shown one item per line. */
  settings: { label: string; value: string | string[] }[];
  settingsNote?: string;
  link?: { href: string; label: string };
}

const usd = (n: number) => `$${n.toFixed(2)}`;
const PLACEHOLDER = (what: string) => `<filled in by Studio: ${what}>`;

/** The resolve prompt as Claude gets it, with placeholders for what Studio fills in per conflicting commit. */
export function resolvePromptTemplate(): string {
  return resolvePrompt("<owner/name>", "<pr-branch>", "<base>", {
    files: [PLACEHOLDER("the files with conflicts")],
    commit: PLACEHOLDER("the PR commit the rebase stopped on"),
    prSide: PLACEHOLDER("that commit's diff of those files"),
    baseSide: PLACEHOLDER("commits and diff that landed on the base since the PR branched"),
  });
}

/** "default (claude-sonnet-5-5)" for a model alias from claude.yaml, or the name as written. `unset` is what runs when no model is set. */
function modelLabel(config: Config, model: string | undefined, unset: string): string {
  if (!model) return unset;
  const resolved = config.claude.models[model];
  return resolved ? `${model} (${resolved})` : model;
}

/** The defaults' verify_command, then each watched repo's, saying when a repo falls back to the defaults. */
export function verifyCommands(config: Config): string[] {
  const { defaults, repos } = config["pr-review"];
  const lines = [`defaults: ${defaults.resolve_conflicts?.verify_command || "not set"}`];
  for (const r of repos) {
    const command = verifyCommandFor(config, r.repo);
    const fromDefaults = r.resolve_conflicts?.verify_command === undefined;
    lines.push(`${r.repo}: ${command ? `${command}${fromDefaults ? " (from defaults)" : ""}` : "not set"}`);
  }
  return lines;
}

function resolveConflictsTask(config: Config): TaskInfo {
  const { budgets, cli, models } = config.claude;
  return {
    id: "resolve-conflicts",
    title: "Resolve with Claude",
    status: "live",
    summary: "Rebases a conflicting PR onto its base, has Claude resolve each conflicting commit, checks the result and force-pushes it.",
    trigger: "The Resolve with Claude button on the Repos page, shown for open PRs with conflicts.",
    runsOn: `Claude Code CLI (${cli.command}), headless, one session per conflicting commit`,
    prompts: [{ title: "Prompt for each conflicting commit", text: resolvePromptTemplate() }],
    skills: [],
    skillsNote: "None. The session runs with --safe-mode, so skills, CLAUDE.md, plugins and your own Claude Code settings are all off.",
    tools: [
      { label: "Tools", items: CLAUDE_TOOLS },
      { label: "Allowed without asking", items: CLAUDE_ALLOWED_TOOLS },
      { label: "Always refused", items: CLAUDE_DISALLOWED_TOOLS },
    ],
    settings: [
      { label: "Model", value: modelLabel(config, models.default, "Claude Code's own default") },
      { label: "Budget per run", value: usd(budgets.per_run_usd) },
      { label: "Budget per day", value: usd(budgets.per_day_usd) },
      { label: "Timeout per session", value: `${cli.timeout_seconds} s` },
      { label: "verify_command", value: verifyCommands(config) },
    ],
    link: { href: "/runs", label: "See past runs" },
  };
}

function prReviewTask(config: Config, skills: Skill[]): TaskInfo {
  const { defaults, repos } = config["pr-review"];
  const ids = [...new Set([...(defaults.skills ?? []), ...repoOverviews(config).flatMap((r) => r.skills)])];
  const job = config.jobs.jobs.find((j) => "action" in j.run && j.run.action === "pr-review");
  const directions: TaskText[] = [];
  if (defaults.directions) directions.push({ title: "Directions (defaults)", text: defaults.directions.trim() });
  for (const r of repos) {
    if (r.directions) directions.push({ title: `Directions for ${r.repo}`, text: r.directions.trim() });
    const file = r.directions_file ?? defaults.directions_file;
    if (file) directions.push({ title: `Directions file for ${r.repo}`, text: `${file}, read from the repo when it exists` });
  }
  return {
    id: "pr-review",
    title: "PR review",
    status: "planned",
    plannedFor: "roadmap phase 4",
    summary: "Reviews each new or updated PR in the watched repos against the skills and directions below, and proposes findings for you to post.",
    trigger: job ? `The ${job.name} job in jobs.yaml (${job.schedule}, ${job.enabled ? "enabled" : "disabled"})` : "No pr-review job in jobs.yaml yet",
    runsOn: "Claude API",
    prompts: directions,
    promptNote: "The full review prompt lands with phase 4. It will combine the skills and directions shown here with the PR's diff.",
    skills: ids.map((id) => ({ id, skill: skills.find((s) => s.id === id) })),
    tools: [],
    settings: [
      { label: "Model", value: modelLabel(config, defaults.model, "not set") },
      { label: "Budget per review", value: defaults.budget_usd_per_review !== undefined ? usd(defaults.budget_usd_per_review) : "not set" },
      { label: "Max changed files", value: defaults.max_changed_files !== undefined ? String(defaults.max_changed_files) : "not set" },
      { label: "Posting", value: defaults.post_mode === "auto_comment" ? "posts comments automatically" : "you post each review" },
    ],
    settingsNote: "From the defaults in pr-review.yaml. Each repo can override them.",
  };
}

/** Every task, live ones first. */
export function listTasks(config: Config, home: string): TaskInfo[] {
  const skills = listSkills(home);
  return [resolveConflictsTask(config), prReviewTask(config, skills)];
}
