import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/load.ts";
import { loadSecrets } from "../src/config/secrets.ts";
import type { GitHubDeps } from "../src/connectors/github.ts";
import { createApp } from "../src/server/app.tsx";
import { fakeGh, LOCAL, newHome } from "./helpers.ts";

const TOKEN = "ghp_supersecrettoken123";

const pull = (n: number, extra: Record<string, unknown> = {}) => ({
  number: n,
  title: `PR <b>${n}</b>`,
  html_url: `https://github.com/RPAzevedo/Ontos/pull/${n}`,
  user: { login: "octocat" },
  draft: false,
  base: { ref: "main" },
  labels: [],
  updated_at: "2026-12-18T10:00:00Z",
  ...extra,
});

interface SetupOptions {
  /** Contents of the data home's .env. */
  dotenv?: string;
  /** STUDIO__ config overrides. */
  configEnv?: NodeJS.ProcessEnv;
  /** GitHub's answer to every request. Defaults to an empty list. */
  respond?: () => Response | Promise<Response>;
  run?: GitHubDeps["run"];
}

function setup(opts: SetupOptions = {}) {
  const home = newHome();
  writeFileSync(join(home, ".env"), opts.dotenv ?? `GITHUB_TOKEN=${TOKEN}\n`, { mode: 0o600 });
  const calls: { url: string; auth?: string }[] = [];
  const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), auth: (init?.headers as Record<string, string>).authorization });
    return opts.respond ? opts.respond() : Response.json([]);
  }) as typeof fetch;
  const app = createApp({ config: loadConfig(home, opts.configEnv ?? {}), home, secrets: loadSecrets(home), fetch: fakeFetch, run: opts.run });
  const pulls = async (repo = "RPAzevedo/Ontos") => app.request(`/repos/${repo}/pulls`, { headers: LOCAL });
  return { app, calls, pulls };
}

describe("repos page", () => {
  it("lists each watched repo with a lazy-loaded PR section", async () => {
    const { app, calls } = setup();
    const html = await (await app.request("/repos", { headers: LOCAL })).text();
    expect(html).toContain('hx-get="/repos/RPAzevedo/Ontos/pulls"');
    expect(html).toContain('hx-get="/repos/RPAzevedo/Gammy/pulls"');
    expect(calls).toEqual([]);
  });

  it("renders open PRs from GitHub, escaping titles", async () => {
    const { calls, pulls } = setup({ respond: () => Response.json([pull(7, { draft: true, labels: [{ name: "bug" }] }), pull(3)]) });
    const res = await pulls();
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("PR &lt;b&gt;7&lt;/b&gt;");
    expect(html).toContain("https://github.com/RPAzevedo/Ontos/pull/3");
    expect(html).toContain("octocat");
    expect(html).toContain(">draft<");
    expect(html).toContain(">bug<");
    expect(html).not.toContain(TOKEN);
    expect(calls[0]?.url).toBe("https://api.github.com/repos/RPAzevedo/Ontos/pulls?state=open&sort=updated&direction=desc&per_page=100");
    expect(calls[0]?.auth).toBe(`Bearer ${TOKEN}`);
  });

  it("says so when there are no open PRs", async () => {
    expect(await (await setup().pulls()).text()).toContain("No open PRs");
  });

  it("notes when the list is truncated", async () => {
    const { pulls } = setup({ respond: () => Response.json(Array.from({ length: 100 }, (_, i) => pull(i + 1))) });
    expect(await (await pulls()).text()).toContain("Showing the 100 most recently updated");
  });

  it("shows GitHub errors per repo, without the token", async () => {
    const notFound = setup({ respond: () => new Response("", { status: 404 }) });
    expect(await (await notFound.pulls()).text()).toContain("Not found, or the token cannot see it");

    const down = setup({ respond: () => { throw new Error(`boom ${TOKEN}`); } });
    const html = await (await down.pulls()).text();
    expect(html).toContain("Could not reach GitHub");
    expect(html).not.toContain(TOKEN);
  });

  it("explains a missing token or disabled connector without calling GitHub", async () => {
    const noToken = setup({ dotenv: "" });
    expect(await (await noToken.pulls()).text()).toContain("Add GITHUB_TOKEN to .env");

    const disabled = setup({ configEnv: { STUDIO__CONNECTORS__GITHUB__ENABLED: "false" } });
    expect(await (await disabled.pulls()).text()).toContain("disabled");
    expect([...noToken.calls, ...disabled.calls]).toEqual([]);
  });

  it("uses the gh CLI login with token_from: gh", async () => {
    const { calls, pulls } = setup({ dotenv: "", configEnv: { STUDIO__CONNECTORS__GITHUB__TOKEN_FROM: "gh" }, run: fakeGh("gho_keychain").run });
    expect(await (await pulls()).text()).toContain("No open PRs");
    expect(calls[0]?.auth).toBe("Bearer gho_keychain");
  });

  it("leaves the gh login command copyable, with no trailing period", async () => {
    const { pulls } = setup({ configEnv: { STUDIO__CONNECTORS__GITHUB__TOKEN_FROM: "gh" }, run: fakeGh(new Error("no")).run });
    expect(await (await pulls()).text()).toMatch(/gh auth login --hostname github\.com</);
  });

  it("refuses repos that are not watched", async () => {
    const { calls, pulls } = setup();
    expect((await pulls("someone/else")).status).toBe(404);
    expect(calls).toEqual([]);
  });
});
