/** @jsxImportSource hono/jsx */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Hono } from "hono";
import type { Config } from "../config/schema.ts";
import type { Secrets } from "../config/secrets.ts";
import type { GitHubDeps } from "../connectors/github.ts";
import { CODE_ROOT } from "../core/paths.ts";
import { openPullsFor, repoOverviews } from "../services/repos.ts";
import { BoardPage, PullsFragment, ReposPage } from "../views/pages.tsx";

/** Static files the UI needs, mapped to fixed paths so nothing else on disk can be served. */
const STATIC_FILES: Record<string, { file: string; type: string }> = {
  "/public/app.css": { file: join(CODE_ROOT, "public", "app.css"), type: "text/css" },
  "/vendor/htmx.min.js": { file: join(CODE_ROOT, "node_modules", "htmx.org", "dist", "htmx.min.js"), type: "text/javascript" },
  "/vendor/pico.min.css": { file: join(CODE_ROOT, "node_modules", "@picocss", "pico", "css", "pico.min.css"), type: "text/css" },
};

export interface AppContext extends GitHubDeps {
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

  // Pico CSS needs standards mode, so every page starts with a doctype.
  const page = async (node: { toString(): string | Promise<string> }) => `<!DOCTYPE html>${await node.toString()}`;

  app.get("/", async (c) => c.html(await page(<BoardPage config={ctx.config} />)));
  app.get("/repos", async (c) => c.html(await page(<ReposPage repos={repoOverviews(ctx.config)} home={ctx.home} />)));
  app.get("/repos/:owner/:name/pulls", async (c) => {
    const result = await openPullsFor(`${c.req.param("owner")}/${c.req.param("name")}`, ctx);
    if (result.kind === "not-watched") return c.text("Not a watched repo", 404);
    return c.html(<PullsFragment result={result} />);
  });
  app.get("/health", (c) => c.json({ ok: true, home: ctx.home }));

  for (const [path, { file, type }] of Object.entries(STATIC_FILES)) {
    app.get(path, async (c) => {
      const body = await readFile(file);
      return c.body(body, 200, { "content-type": type, "cache-control": "no-cache" });
    });
  }

  return app;
}
