import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runDoctor } from "../src/cli/doctor.ts";
import type { GitHubConnectorConfig } from "../src/config/schema.ts";
import { githubHost, resolveGitHubToken } from "../src/config/secrets.ts";
import { fakeGh, newHome, tmp } from "./helpers.ts";

const gh = (over: Partial<GitHubConnectorConfig> = {}): GitHubConnectorConfig => ({
  enabled: true,
  token_from: "gh",
  token_env: "GITHUB_TOKEN",
  api_url: "https://api.github.com",
  ...over,
});

describe("resolveGitHubToken", () => {
  it("reads token_env from .env by default", async () => {
    expect(await resolveGitHubToken(gh({ token_from: "env" }), { GITHUB_TOKEN: "ghp_env" })).toEqual({ token: "ghp_env", source: "GITHUB_TOKEN in .env" });
    expect(await resolveGitHubToken(gh({ token_from: "env" }), {})).toEqual({ problem: "Add GITHUB_TOKEN to .env" });
  });

  it("asks the gh CLI for the github.com login and ignores .env", async () => {
    const { run, calls } = fakeGh("gho_fromkeychain");
    expect(await resolveGitHubToken(gh(), { GITHUB_TOKEN: "ghp_env" }, run)).toEqual({ token: "gho_fromkeychain", source: "gh CLI login for github.com" });
    expect(calls).toEqual([["gh", "auth", "token", "--hostname", "github.com"]]);
  });

  it("uses the Enterprise host from api_url", async () => {
    const { run, calls } = fakeGh("gho_ghe");
    await resolveGitHubToken(gh({ api_url: "https://ghe.example.com/api/v3" }), {}, run);
    expect(calls[0]).toContain("ghe.example.com");
    expect(githubHost("https://api.github.com")).toBe("github.com");
    expect(githubHost("https://api.acme.ghe.com")).toBe("acme.ghe.com");
    expect(githubHost("https://api.corp.example/api/v3")).toBe("api.corp.example");
  });

  it("explains how to log in when gh fails or prints nothing", async () => {
    const failed = await resolveGitHubToken(gh(), {}, fakeGh(new Error("not logged in")).run);
    expect(failed).toEqual({ problem: "The gh CLI has no login for github.com. Run: gh auth login --hostname github.com" });
    expect(await resolveGitHubToken(gh(), {}, fakeGh("").run)).toEqual(failed);
  });

  it("ignores gh token variables exported by the shell", async () => {
    // A stand-in gh that, like the real one, prefers GH_TOKEN or GITHUB_TOKEN over its keychain login.
    const bin = tmp();
    writeFileSync(join(bin, "gh"), '#!/bin/sh\necho "${GH_TOKEN:-${GITHUB_TOKEN:-gho_keychain}}"\n');
    chmodSync(join(bin, "gh"), 0o755);
    const saved = { PATH: process.env.PATH, GH_TOKEN: process.env.GH_TOKEN, GITHUB_TOKEN: process.env.GITHUB_TOKEN };
    Object.assign(process.env, { PATH: `${bin}:${process.env.PATH}`, GH_TOKEN: "ghp_shell", GITHUB_TOKEN: "ghp_shell" });
    try {
      expect(await resolveGitHubToken(gh(), {})).toMatchObject({ token: "gho_keychain" });
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it("is reported by doctor", async () => {
    const home = newHome();
    writeFileSync(join(home, "config", "connectors.yaml"), "github:\n  enabled: true\n  token_from: gh\n");
    const ok = await runDoctor({ path: home, source: "flag" }, { offline: true, run: fakeGh("gho_x").run });
    expect(ok.find((c) => c.name === "GitHub token")).toMatchObject({ status: "ok", detail: "From gh CLI login for github.com" });
    const bad = await runDoctor({ path: home, source: "flag" }, { offline: true, run: fakeGh(new Error("no")).run });
    expect(bad.find((c) => c.name === "GitHub token")?.status).toBe("fail");
  });
});
