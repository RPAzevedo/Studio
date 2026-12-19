/** Runs the local Claude Code CLI headless (`claude -p`) in a checkout. */
import { execFile } from "node:child_process";
import { childEnv } from "./git.ts";

export interface ClaudeCodeRequest {
  /** The CLI to run, from claude.cli.command. */
  command: string;
  cwd: string;
  prompt: string;
  model?: string;
  /** The only built-in tools the session has, e.g. ["Read", "Bash"]. */
  tools: string[];
  /** Rules for calls that run without asking, e.g. "Bash(git add:*)". Any other call is refused (there is nobody to ask). */
  allowedTools: string[];
  disallowedTools: string[];
  /** Spending cap for this session, passed as --max-budget-usd. */
  maxBudgetUsd?: number;
  timeoutMs: number;
}

/** costUsd is undefined when the session ended without reporting it (e.g. killed by the timeout). */
export type ClaudeCodeResult = { ok: true; summary: string; costUsd?: number } | { ok: false; reason: string; costUsd?: number };

/** Runs one headless Claude Code session. Injected in tests. Never throws. */
export type ClaudeCodeRunner = (req: ClaudeCodeRequest) => Promise<ClaudeCodeResult>;

/** The fields Studio reads from `claude -p --output-format json`. */
interface CliResult {
  result?: string;
  is_error?: boolean;
  subtype?: string;
  total_cost_usd?: number;
}

/** Rounds down to whole cents, so a budget passed to the CLI never exceeds what is left. The epsilon absorbs float error (0.29 * 100 = 28.999…). */
export const floorCents = (usd: number) => Math.floor(usd * 100 + 1e-9) / 100;

/**
 * The CLI arguments for one session. Nothing from your own or the repo's Claude Code setup can widen what it may do:
 * --restricted ignores user, project and local settings (their allow rules, hooks, plugins) and keeps file tools in the
 * checkout; --safe-mode turns off CLAUDE.md, skills, plugins and other customizations; --strict-mcp-config with no
 * --mcp-config leaves no MCP servers; --tools leaves only the listed built-in tools.
 */
export function claudeArgs(req: ClaudeCodeRequest): string[] {
  return [
    "-p",
    req.prompt,
    "--output-format",
    "json",
    "--restricted",
    "--safe-mode",
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--permission-mode",
    "acceptEdits",
    "--tools",
    req.tools.join(","),
    "--allowedTools",
    req.allowedTools.join(","),
    "--disallowedTools",
    req.disallowedTools.join(","),
    ...(req.maxBudgetUsd !== undefined ? ["--max-budget-usd", floorCents(req.maxBudgetUsd).toFixed(2)] : []),
    ...(req.model ? ["--model", req.model] : []),
  ];
}

export const runClaudeCode: ClaudeCodeRunner = (req) =>
  new Promise((resolve) => {
    const args = claudeArgs(req);
    // GIT_EDITOR=true lets `git rebase --continue` finish without opening an editor.
    const env = childEnv({ GIT_EDITOR: "true" });
    execFile(req.command, args, { cwd: req.cwd, env, encoding: "utf8", timeout: req.timeoutMs, maxBuffer: 20 * 1024 * 1024 }, (err, stdout, stderr) => {
      let parsed: CliResult | undefined;
      try {
        parsed = JSON.parse(stdout) as CliResult;
      } catch {
        parsed = undefined;
      }
      const costUsd = parsed?.total_cost_usd;
      if (parsed && !parsed.is_error && !err) return resolve({ ok: true, summary: parsed.result ?? "", costUsd });
      const e = err as (NodeJS.ErrnoException & { killed?: boolean }) | null;
      // costUsd 0, not undefined: no session started, so nothing was spent.
      if (e?.code === "ENOENT") return resolve({ ok: false, reason: `${req.command} not found. Install Claude Code and log in.`, costUsd: 0 });
      if (e?.killed) return resolve({ ok: false, reason: `Claude took longer than ${Math.round(req.timeoutMs / 1000)} s and was stopped`, costUsd });
      if (parsed?.subtype?.includes("budget")) return resolve({ ok: false, reason: "Claude stopped at the spending limit (claude.budgets in claude.yaml)", costUsd });
      const detail = parsed?.result || parsed?.subtype || stderr.trim() || e?.message || "unknown error";
      resolve({ ok: false, reason: `Claude Code failed: ${detail.slice(0, 500)}`, costUsd });
    });
  });
