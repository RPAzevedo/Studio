import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runDoctor } from "../src/cli/doctor.ts";
import { initHome } from "../src/cli/init.ts";
import { loadConfig } from "../src/config/load.ts";
import { createApp } from "../src/server/app.tsx";

const tmp = () => mkdtempSync(join(tmpdir(), "studio-test-"));
const newHome = () => {
  const home = join(tmp(), "Studio");
  initHome(home, { env: { XDG_CONFIG_HOME: tmp() } });
  return home;
};

describe("init", () => {
  it("creates a complete data home", () => {
    const home = newHome();
    for (const f of ["studio.yaml", ".env", ".gitignore", "config/pr-review.yaml", "skills/code-review-core/SKILL.md", "data/_schema/pr.yaml"]) {
      expect(existsSync(join(home, f)), f).toBe(true);
    }
    expect(existsSync(join(home, "env.template"))).toBe(false);
    expect(statSync(join(home, ".env")).mode & 0o777).toBe(0o600);
    expect(loadConfig(home, {})["pr-review"].repos.map((r) => r.repo)).toEqual(["RPAzevedo/Ontos", "RPAzevedo/Gammy"]);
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

  it("points to studio init when the home does not exist", async () => {
    const checks = await runDoctor({ path: join(tmp(), "missing"), source: "default" }, { offline: true });
    expect(checks.at(-1)?.detail).toContain("studio init");
  });
});

describe("web app", () => {
  const app = () => {
    const home = newHome();
    return createApp({ config: loadConfig(home, {}), home });
  };

  it("serves the board on localhost", async () => {
    const res = await app().request("/", { headers: { host: "127.0.0.1:4800" } });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Awaiting you");
    expect(html).toContain("Watching 2 repos");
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
