import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runDoctor } from "../src/cli/doctor.ts";
import { initHome } from "../src/cli/init.ts";
import { loadConfig } from "../src/config/load.ts";
import { createApp } from "../src/server/app.tsx";
import { newHome, tmp, watch } from "./helpers.ts";

describe("init", () => {
  it("creates a complete data home", () => {
    const home = newHome();
    for (const f of ["studio.yaml", ".env", ".gitignore", "config/pr-review.yaml", "skills/code-review-core/SKILL.md", "data/_schema/pr.yaml"]) {
      expect(existsSync(join(home, f)), f).toBe(true);
    }
    expect(existsSync(join(home, "env.template"))).toBe(false);
    expect(statSync(join(home, ".env")).mode & 0o777).toBe(0o600);
    expect(loadConfig(home, {})["pr-review"].repos).toEqual([]);
    expect(readFileSync(join(home, ".env"), "utf8")).not.toMatch(/RPAzevedo/);
  });

  it("refuses a non-empty folder unless forced, and never overwrites", () => {
    const home = newHome();
    writeFileSync(join(home, ".env"), "ANTHROPIC_API_KEY=keep-me\n");
    expect(() => initHome(home, { pointer: false })).toThrow(/not empty/);
    initHome(home, { force: true, pointer: false });
    expect(readFileSync(join(home, ".env"), "utf8")).toContain("keep-me");
  });
});

describe("doctor", () => {
  it("fails on missing keys and passes once they are set", async () => {
    const home = newHome();
    const before = await runDoctor({ path: home, source: "flag" }, { offline: true });
    expect(before.find((c) => c.name === "Claude API key")?.status).toBe("fail");

    writeFileSync(join(home, ".env"), "ANTHROPIC_API_KEY=sk-ant-test\nGITHUB_TOKEN=ghp_test\n", { mode: 0o600 });
    const after = await runDoctor({ path: home, source: "flag" }, { offline: true });
    expect(after.filter((c) => c.status === "fail")).toEqual([]);
  });

  it("checks each watched repo through the GitHub API", async () => {
    const home = newHome();
    watch(home, ["RPAzevedo/Ontos", "RPAzevedo/Gammy"]);
    writeFileSync(join(home, ".env"), "ANTHROPIC_API_KEY=sk-ant-test\nGITHUB_TOKEN=ghp_test\n", { mode: 0o600 });
    const fakeFetch = (async (url: string | URL) => {
      const u = String(url);
      if (u.includes("anthropic")) return new Response("{}", { status: 200 });
      if (u.endsWith("/repos/RPAzevedo/Ontos")) return Response.json({ private: true, default_branch: "main" });
      if (u.includes("/contents/")) return new Response("", { status: 404 });
      return new Response("", { status: 404 });
    }) as typeof fetch;
    const checks = await runDoctor({ path: home, source: "flag" }, { fetch: fakeFetch });
    expect(checks.find((c) => c.name === "Repo RPAzevedo/Ontos")?.status).toBe("ok");
    expect(checks.find((c) => c.name === "Repo RPAzevedo/Gammy")?.status).toBe("fail");
  });

  it("checks the Claude Code CLI is installed and logged in", async () => {
    const home = newHome();
    const cli = (auth: string | Error) => async (cmd: string, args: string[]) => {
      if (cmd !== "claude") throw new Error("unexpected");
      if (args[0] === "--version") return "2.1.295 (Claude Code)\n";
      if (auth instanceof Error) throw auth;
      return auth;
    };
    const status = async (run: (cmd: string, args: string[]) => Promise<string>) =>
      (await runDoctor({ path: home, source: "flag" }, { offline: true, run })).find((c) => c.name === "Claude Code CLI");

    expect(await status(cli(JSON.stringify({ loggedIn: true, authMethod: "claude.ai" })))).toMatchObject({ status: "ok", detail: "claude 2.1.295 (Claude Code), logged in (claude.ai)" });
    // What the real CLI does when logged out: prints the JSON, then exits 1.
    const loggedOut = Object.assign(new Error("Command failed: claude auth status --json"), { stdout: JSON.stringify({ loggedIn: false }) });
    expect(await status(cli(loggedOut))).toMatchObject({ status: "warn", detail: expect.stringContaining("not logged in. Run: claude auth login") });
    expect(await status(cli(new Error("old CLI")))).toMatchObject({ status: "warn", detail: expect.stringContaining("couldn't read its login status") });
    expect(await status(async () => { throw new Error("ENOENT"); })).toMatchObject({ status: "warn", detail: expect.stringContaining("not found") });
  });

  it("gives advice it can back up for an old data home", async () => {
    const home = newHome();
    writeFileSync(join(home, "studio.yaml"), "schema_version: 0\n");
    const checks = await runDoctor({ path: home, source: "flag" }, { offline: true });
    const schema = checks.find((c) => c.name === "Schema version");
    expect(schema?.status).toBe("fail");
    expect(schema?.detail).not.toContain("studio migrate");
    expect(schema?.detail).toContain("studio init");
  });

  it("points to studio init when the home does not exist", async () => {
    const checks = await runDoctor({ path: join(tmp(), "missing"), source: "default" }, { offline: true });
    expect(checks.at(-1)?.detail).toContain("studio init");
  });
});

describe("web app", () => {
  const app = () => {
    const home = newHome();
    watch(home, ["RPAzevedo/Ontos", "RPAzevedo/Gammy"]);
    return createApp({ config: loadConfig(home, {}), home, secrets: {} });
  };

  it("starts on the Repos page, keeping the board at /board", async () => {
    const root = await app().request("/", { headers: { host: "127.0.0.1:4800" } });
    expect(root.status).toBe(302);
    expect(root.headers.get("location")).toBe("/repos");
    const res = await app().request("/board", { headers: { host: "127.0.0.1:4800" } });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Awaiting you");
    expect(html).toContain("Watching 2 repos");
  });

  it("marks the current page in the nav", async () => {
    const html = await (await app().request("/runs", { headers: { host: "127.0.0.1:4800" } })).text();
    expect(html).toContain('<a href="/runs" aria-current="page">');
    expect(html).not.toContain('<a href="/repos" aria-current');
    expect(html).toContain('<script src="/public/app.js" defer="">');
    expect((await app().request("/public/app.js", { headers: { host: "127.0.0.1:4800" } })).status).toBe(200);
  });

  it("serves vendored assets", async () => {
    const res = await app().request("/vendor/htmx.min.js", { headers: { host: "localhost:4800" } });
    expect(res.status).toBe(200);
  });

  it("rejects requests for other hostnames", async () => {
    const res = await app().request("/", { headers: { host: "evil.example:4800" } });
    expect(res.status).toBe(403);
  });
});
