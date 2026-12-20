/** @jsxImportSource hono/jsx */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type Context, Hono } from "hono";
import { csrf } from "hono/csrf";
import type { Config } from "../config/schema.ts";
import type { Secrets } from "../config/secrets.ts";
import type { GitHubDeps } from "../connectors/github.ts";
import { githubWebUrl } from "../connectors/git.ts";
import { CODE_ROOT } from "../core/paths.ts";
import { type ConflictDeps, listRuns, readRun, resolveStatus, runsForPulls, spendToday, startResolve } from "../services/conflicts.ts";
import { listSkills, skillsDir, skillUsage } from "../services/skills.ts";
import { listTasks } from "../services/tasks.ts";
import { closedPullsFor, closePull, mergePull, openPullsFor, type PullAction, repoOverviews } from "../services/repos.ts";
import { BoardPage, ClosedPullsFragment, PullActionError, PullDoneRow, PullsFragment, pullMessageId, ReposPage, ResolveStatus } from "../views/pages.tsx";
import { RunPage, RunsPage } from "../views/runs.tsx";
import { SkillsPage, TasksPage } from "../views/tasks.tsx";

/** Static files the UI needs, mapped to fixed paths so nothing else on disk can be served. */
const STATIC_FILES: Record<string, { file: string; type: string }> = {
  "/public/app.css": { file: join(CODE_ROOT, "public", "app.css"), type: "text/css" },
  "/public/app.js": { file: join(CODE_ROOT, "public", "app.js"), type: "text/javascript" },
  "/vendor/htmx.min.js": { file: join(CODE_ROOT, "node_modules", "htmx.org", "dist", "htmx.min.js"), type: "text/javascript" },
  "/vendor/pico.min.css": { file: join(CODE_ROOT, "node_modules", "@picocss", "pico", "css", "pico.min.css"), type: "text/css" },
};

export interface AppContext extends GitHubDeps, ConflictDeps {
  config: Config;
  home: string;
  secrets: Secrets;
}

export function createApp(ctx: AppContext) {
  const app = new Hono();
  const { host, port } = ctx.config.app.server;
  const allowedHosts = new Set([`${host}:${port}`, `localhost:${port}`, `127.0.0.1:${port}`]);

  // Blocks DNS-rebinding: a page on another site cannot reach the API through a hostname it controls.
  app.use("*", async (c, next) => {
    const reqHost = c.req.header("host");
    if (!reqHost || !allowedHosts.has(reqHost)) return c.text("Forbidden host", 403);
    await next();
  });

  // Blocks cross-site form posts: a page on another site can send a POST to 127.0.0.1 with a valid Host,
  // but the browser marks it with its own Origin and Sec-Fetch-Site.
  app.use("*", csrf({ origin: [...allowedHosts].map((h) => `http://${h}`) }));

  // Pico CSS needs standards mode, so every page starts with a doctype.
  const page = async (node: { toString(): string | Promise<string> }) => `<!DOCTYPE html>${await node.toString()}`;

  // The board is empty until PR sync lands (roadmap phase 3), so start on the page that works.
  app.get("/", (c) => c.redirect("/repos"));
  app.get("/board", async (c) => c.html(await page(<BoardPage config={ctx.config} />)));
  app.get("/repos", async (c) => c.html(await page(<ReposPage repos={repoOverviews(ctx.config)} home={ctx.home} />)));
  app.get("/repos/:owner/:name/pulls", async (c) => {
    const repo = `${c.req.param("owner")}/${c.req.param("name")}`;
    const runsOf = (pulls: { number: number }[]) => runsForPulls(ctx.home, repo, pulls.map((p) => p.number));
    if (c.req.query("state") === "closed") {
      const result = await closedPullsFor(repo, ctx);
      if (result.kind === "not-watched") return c.text("Not a watched repo", 404);
      return c.html(<ClosedPullsFragment repo={repo} result={result} runs={runsOf(result.kind === "ok" ? result.pulls : [])} />);
    }
    const result = await openPullsFor(repo, ctx);
    if (result.kind === "not-watched") return c.text("Not a watched repo", 404);
    return c.html(<PullsFragment repo={repo} result={result} runs={runsOf(result.kind === "ok" ? result.pulls : [])} />);
  });
  app.post("/repos/:owner/:name/pulls/:number/merge", async (c) => {
    const target = pullTarget(c);
    if (!target) return c.text("Bad PR number", 400);
    const form = await c.req.parseBody();
    const result = await mergePull(target.repo, target.number, { method: String(form.method ?? ""), sha: String(form.sha ?? "") }, ctx);
    return actionResponse(c, target, result, "merged");
  });
  app.post("/repos/:owner/:name/pulls/:number/close", async (c) => {
    const target = pullTarget(c);
    if (!target) return c.text("Bad PR number", 400);
    return actionResponse(c, target, await closePull(target.repo, target.number, ctx), "closed");
  });
  app.post("/repos/:owner/:name/pulls/:number/resolve", async (c) => {
    const target = pullTarget(c);
    if (!target) return c.text("Bad PR number", 400);
    const form = await c.req.parseBody();
    const result = await startResolve(target.repo, target.number, { sha: String(form.sha ?? "") }, ctx);
    if (result.kind === "not-watched") return c.text("Not a watched repo", 404);
    if (result.kind === "invalid") return c.text(result.reason, 400);
    if (result.kind !== "ok") return c.html(<PullActionError reason={result.reason} />);
    return c.html(<ResolveStatus repo={target.repo} number={target.number} run={result.run} />);
  });
  app.get("/repos/:owner/:name/pulls/:number/resolve", (c) => {
    const target = pullTarget(c);
    if (!target) return c.text("Bad PR number", 400);
    const result = resolveStatus(target.repo, target.number, ctx);
    if (result.kind === "not-watched") return c.text("Not a watched repo", 404);
    return c.html(result.run ? <ResolveStatus repo={target.repo} number={target.number} run={result.run} /> : "");
  });
  app.get("/runs", async (c) => c.html(await page(<RunsPage runs={listRuns(ctx.home)} spend={spendToday(ctx.home, ctx.config)} home={ctx.home} githubWeb={githubWebUrl(ctx.config.connectors.github)} />)));
  app.get("/runs/:owner/:name/:number/:run", async (c) => {
    const target = pullTarget(c);
    if (!target) return c.text("No such run", 404);
    const run = readRun(ctx.home, `${target.repo.replace("/", "__")}/pr-${target.number}/${c.req.param("run")}`);
    if (!run) return c.text("No such run", 404);
    return c.html(await page(<RunPage run={run} githubWeb={githubWebUrl(ctx.config.connectors.github)} />));
  });
  app.get("/tasks", async (c) => c.html(await page(<TasksPage tasks={listTasks(ctx.config, ctx.home)} />)));
  app.get("/skills", async (c) => c.html(await page(<SkillsPage skills={listSkills(ctx.home)} usage={skillUsage(ctx.config)} dir={skillsDir(ctx.home)} />)));
  app.get("/health", (c) => c.json({ ok: true, home: ctx.home }));

  for (const [path, { file, type }] of Object.entries(STATIC_FILES)) {
    app.get(path, async (c) => {
      const body = await readFile(file);
      return c.body(body, 200, { "content-type": type, "cache-control": "no-cache" });
    });
  }

  return app;
}

interface PullTarget {
  repo: string;
  number: number;
}

function pullTarget(c: Context): PullTarget | undefined {
  const raw = c.req.param("number") ?? "";
  const number = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(number) || number < 1) return undefined;
  return { repo: `${c.req.param("owner")}/${c.req.param("name")}`, number };
}

/** Success replaces the PR's row. A failure goes into the row's message cell, leaving the buttons usable. */
function actionResponse(c: Context, target: PullTarget, result: PullAction, done: "merged" | "closed") {
  if (result.kind === "not-watched") return c.text("Not a watched repo", 404);
  if (result.kind === "invalid") return c.text(result.reason, 400);
  if (result.kind === "ok") return c.html(<PullDoneRow number={target.number} action={done} />);
  c.header("HX-Retarget", `#${pullMessageId(target.repo, target.number)}`);
  c.header("HX-Reswap", "innerHTML");
  return c.html(<PullActionError reason={result.reason} />);
}
