import { z } from "zod";

const repoName = z.string().regex(/^[\w.-]+\/[\w.-]+$/, "must look like owner/repo");

export const appSchema = z.object({
  server: z.object({
    host: z.string().default("127.0.0.1"),
    port: z.number().int().min(1).max(65535).default(4800),
  }).default({ host: "127.0.0.1", port: 4800 }),
  data: z.object({
    git_autocommit: z.object({
      enabled: z.boolean().default(false),
      debounce_seconds: z.number().int().positive().default(60),
    }).default({ enabled: false, debounce_seconds: 60 }),
  }).default({ git_autocommit: { enabled: false, debounce_seconds: 60 } }),
  ui: z.object({ default_view: z.string().default("board") }).default({ default_view: "board" }),
  logging: z.object({ level: z.enum(["debug", "info", "warn", "error"]).default("info") }).default({ level: "info" }),
});

export const claudeSchema = z.object({
  api_key_env: z.string().default("ANTHROPIC_API_KEY"),
  models: z.record(z.string(), z.string()).default({}),
  budgets: z.object({
    per_run_usd: z.number().positive().default(0.5),
    per_day_usd: z.number().positive().default(5),
  }).default({ per_run_usd: 0.5, per_day_usd: 5 }),
  approval: z.object({ default: z.enum(["propose", "auto_apply"]).default("propose") }).default({ default: "propose" }),
  /** The Claude Code CLI, used to resolve PR conflicts. timeout_seconds limits each Claude session and each verify_command. */
  cli: z.object({
    command: z.string().default("claude"),
    timeout_seconds: z.number().int().positive().default(900),
  }).default({ command: "claude", timeout_seconds: 900 }),
});

export const connectorsSchema = z.object({
  github: z.object({
    enabled: z.boolean().default(false),
    /** Where the token comes from: the token_env entry in .env, or the gh CLI's login (`gh auth token`). */
    token_from: z.enum(["env", "gh"]).default("env"),
    token_env: z.string().default("GITHUB_TOKEN"),
    api_url: z.string().url().default("https://api.github.com"),
  }).default({ enabled: false, token_from: "env", token_env: "GITHUB_TOKEN", api_url: "https://api.github.com" }),
  mcp: z.array(z.object({
    name: z.string(),
    command: z.array(z.string()).optional(),
    url: z.string().url().optional(),
    allow_tools: z.array(z.string()).default([]),
  })).default([]),
});

export const jobsSchema = z.object({
  timezone: z.string().optional(),
  jobs: z.array(z.object({
    name: z.string().regex(/^[a-z0-9][a-z0-9.-]*$/, "use lowercase letters, digits, dots and dashes"),
    schedule: z.string(),
    enabled: z.boolean().default(true),
    run: z.union([z.object({ action: z.string() }), z.object({ builtin: z.string() })]),
    catch_up: z.boolean().default(false),
    timeout_seconds: z.number().int().positive().default(900),
  })).default([]),
});

const reviewSettings = z.object({
  skills: z.array(z.string()).optional(),
  directions: z.string().optional(),
  directions_file: z.string().optional(),
  model: z.string().optional(),
  max_changed_files: z.number().int().positive().optional(),
  budget_usd_per_review: z.number().positive().optional(),
  base_branches: z.array(z.string()).optional(),
  skip: z.object({
    drafts: z.boolean().optional(),
    authors: z.array(z.string()).optional(),
    labels: z.array(z.string()).optional(),
  }).optional(),
  post_mode: z.enum(["manual", "auto_comment"]).optional(),
  resolve_conflicts: z.object({
    /** Shell command run in the checkout after Claude resolves conflicts, e.g. "pnpm install && pnpm test". Nothing is pushed if it fails. */
    verify_command: z.string().optional(),
  }).optional(),
});

export const prReviewSchema = z.object({
  defaults: reviewSettings.default({}),
  repos: z.array(reviewSettings.extend({ repo: repoName })).default([]),
  backfill: z.object({
    include: z.array(z.enum(["merged", "approved"])).default(["merged", "approved"]),
    since: z.coerce.string().optional(),
    limit_per_repo: z.number().int().positive().default(10),
  }).default({ include: ["merged", "approved"], limit_per_repo: 10 }),
});

/** One entry per YAML file in <home>/config/. The key is the file name without .yaml. */
export const configFiles = {
  app: appSchema,
  claude: claudeSchema,
  connectors: connectorsSchema,
  jobs: jobsSchema,
  "pr-review": prReviewSchema,
} as const;

export type ConfigFile = keyof typeof configFiles;

export type GitHubConnectorConfig = z.infer<typeof connectorsSchema>["github"];

export type Config = { readonly [K in ConfigFile]: z.infer<(typeof configFiles)[K]> };
