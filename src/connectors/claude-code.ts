/** Runs the local Claude Code CLI headless (`claude -p`) in a checkout. */
import { execFile } from "node:child_process";
import { childEnv } from "./git.ts";

export interface ClaudeCodeRequest {
  /** The CLI to run, from claude.cli.command. */
  command: string;
  cwd: string;
  prompt: string;
  model?: string;
  /** Tools Claude may use without asking, e.g. "Bash(git:*)". */
  allowedTools: string[];
  disallowedTools: string[];
  timeoutMs: number;
}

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

export const runClaudeCode: ClaudeCodeRunner = (req) =>
  new Promise((resolve) => {
    const args = [
      "-p",
      req.prompt,
      "--output-format",
      "json",
      "--permission-mode",
      "acceptEdits",
      // Only your own settings: a project's .claude/settings.json on the PR branch can't widen permissions or add hooks.
      "--setting-sources",
      "user",
      "--allowedTools",
      req.allowedTools.join(","),
      "--disallowedTools",
      req.disallowedTools.join(","),
      ...(req.model ? ["--model", req.model] : []),
    ];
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
      if (e?.code === "ENOENT") return resolve({ ok: false, reason: `${req.command} not found. Install Claude Code and log in.` });
      if (e?.killed) return resolve({ ok: false, reason: `Claude took longer than ${Math.round(req.timeoutMs / 1000)} s and was stopped`, costUsd });
      const detail = parsed?.result || parsed?.subtype || stderr.trim() || e?.message || "unknown error";
      resolve({ ok: false, reason: `Claude Code failed: ${detail.slice(0, 500)}`, costUsd });
    });
  });
