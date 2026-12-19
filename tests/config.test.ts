import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pointerFilePath, resolveHome } from "../src/config/home.ts";
import { ConfigError, deepMerge, envOverrides, loadConfig } from "../src/config/load.ts";
import { loadSecrets, redact } from "../src/config/secrets.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "studio-test-"));

describe("resolveHome", () => {
  const userHome = "/Users/test";

  it("prefers the flag, then STUDIO_HOME, then the default", () => {
    expect(resolveHome({ flag: "~/x", env: { STUDIO_HOME: "/y" }, userHome })).toEqual({ path: "/Users/test/x", source: "flag" });
    expect(resolveHome({ env: { STUDIO_HOME: "/y" }, userHome })).toEqual({ path: "/y", source: "env" });
    expect(resolveHome({ env: { XDG_CONFIG_HOME: tmp() }, userHome })).toEqual({ path: "/Users/test/Data/Studio", source: "default" });
  });

  it("reads the pointer file", () => {
    const xdg = tmp();
    const env = { XDG_CONFIG_HOME: xdg };
    mkdirSync(join(xdg, "studio"));
    writeFileSync(pointerFilePath(env, userHome), "~/Elsewhere\n");
    expect(resolveHome({ env, userHome })).toEqual({ path: "/Users/test/Elsewhere", source: "pointer" });
  });
});

describe("loadConfig", () => {
  it("applies defaults when the data home has no config", () => {
    const config = loadConfig(tmp(), {});
    expect(config.app.server).toEqual({ host: "127.0.0.1", port: 4800 });
    expect(config.claude.models.default).toBe("claude-sonnet-5-5");
    expect(Object.isFrozen(config.app.server)).toBe(true);
  });

  it("merges data-home files and env overrides", () => {
    const home = tmp();
    mkdirSync(join(home, "config"));
    writeFileSync(join(home, "config", "app.yaml"), "server:\n  port: 5000\n");
    writeFileSync(join(home, "config", "pr-review.yaml"), "repos:\n  - repo: acme/web\n");
    const config = loadConfig(home, { STUDIO__APP__SERVER__PORT: "5001", STUDIO__PR_REVIEW__BACKFILL__LIMIT_PER_REPO: "3" });
    expect(config.app.server.port).toBe(5001);
    expect(config["pr-review"].repos[0]?.repo).toBe("acme/web");
    expect(config["pr-review"].backfill.limit_per_repo).toBe(3);
  });

  it("reports readable errors with file and key", () => {
    const home = tmp();
    mkdirSync(join(home, "config"));
    writeFileSync(join(home, "config", "pr-review.yaml"), "repos:\n  - repo: not-a-repo\n");
    expect(() => loadConfig(home, {})).toThrow(ConfigError);
    try {
      loadConfig(home, {});
    } catch (err) {
      expect((err as ConfigError).issues[0]).toContain("config/pr-review.yaml: repos.0.repo");
    }
  });
});

describe("helpers", () => {
  it("deepMerge replaces arrays and merges objects", () => {
    expect(deepMerge({ a: { b: 1, c: [1] } }, { a: { c: [2], d: 3 } })).toEqual({ a: { b: 1, c: [2], d: 3 } });
  });

  it("envOverrides ignores unrelated variables", () => {
    expect(envOverrides({ STUDIO_HOME: "/x", STUDIO__NOPE__X: "1", PATH: "/bin" })).toEqual({});
  });

  it("loads secrets privately and redacts them", () => {
    const home = tmp();
    writeFileSync(join(home, ".env"), "ANTHROPIC_API_KEY=sk-ant-1234567890\nEMPTY=\n");
    const secrets = loadSecrets(home);
    expect(secrets).toEqual({ ANTHROPIC_API_KEY: "sk-ant-1234567890" });
    expect(process.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(redact("key=sk-ant-1234567890", secrets)).toBe("key=sk-a…[redacted]");
  });
});
