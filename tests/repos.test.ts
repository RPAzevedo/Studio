import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/load.ts";
import { loadSecrets } from "../src/config/secrets.ts";
import { type GitHubDeps, graphqlUrl } from "../src/connectors/github.ts";
import { writeRecord } from "../src/core/records.ts";
import { createApp } from "../src/server/app.tsx";
import { PullsFragment, pullMessageId } from "../src/views/pages.tsx";
import { relativeTime } from "../src/views/time.tsx";
import { fakeGh, LOCAL, newHome, watch } from "./helpers.ts";

const TOKEN = "ghp_supersecrettoken123";
const SHA = "a".repeat(40);
/** The disabled attribute, not the hx-disabled-elt one. */
const DISABLED = /\sdisabled(=|\s|>)/;
/** Headers of a same-origin htmx form post. */
const POST = { ...LOCAL, origin: "http://127.0.0.1:4800", "content-type": "application/x-www-form-urlencoded" };

/** A PR node as GitHub's GraphQL API returns it. */
const pull = (n: number, extra: Record<string, unknown> = {}) => ({
  number: n,
  title: `PR <b>${n}</b>`,
  url: `https://github.com/RPAzevedo/Ontos/pull/${n}`,
  isDraft: false,
  baseRefName: "main",
  headRefOid: SHA,
  updatedAt: "2026-12-18T10:00:00Z",
  mergeable: "MERGEABLE",
  mergeStateStatus: "CLEAN",
  author: { login: "octocat" },
  labels: { nodes: [] },
  commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }] },
  ...extra,
});

const rollup = (state: string | null) => ({ commits: { nodes: [{ commit: { statusCheckRollup: state ? { state } : null } }] } });

const repoResponse = (pulls: unknown[], settings: Record<string, unknown> = {}) =>
  Response.json({
    data: {
      repository: {
        mergeCommitAllowed: true,
        squashMergeAllowed: true,
        rebaseMergeAllowed: false,
        viewerDefaultMergeMethod: "SQUASH",
        pullRequests: { nodes: pulls },
        ...settings,
      },
    },
  });

interface Call {
  url: string;
  method: string;
  auth?: string;
  body?: Record<string, unknown>;
}

interface SetupOptions {
  /** Contents of the data home's .env. */
  dotenv?: string;
  /** STUDIO__ config overrides. */
  configEnv?: NodeJS.ProcessEnv;
  /** GitHub's answer to every request. Defaults to a repo with no open PRs. */
  respond?: (call: Call) => Response | Promise<Response>;
  run?: GitHubDeps["run"];
}

function setup(opts: SetupOptions = {}) {
  const home = newHome();
  watch(home, ["RPAzevedo/Ontos", "RPAzevedo/Gammy"]);
  writeFileSync(join(home, ".env"), opts.dotenv ?? `GITHUB_TOKEN=${TOKEN}\n`, { mode: 0o600 });
  const calls: Call[] = [];
  const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
    const call: Call = {
      url: String(url),
      method: init?.method ?? "GET",
      auth: (init?.headers as Record<string, string>).authorization,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    return opts.respond ? opts.respond(call) : repoResponse([]);
  }) as typeof fetch;
  const app = createApp({ config: loadConfig(home, opts.configEnv ?? {}), home, secrets: loadSecrets(home), fetch: fakeFetch, run: opts.run });
  const pulls = async (repo = "RPAzevedo/Ontos") => app.request(`/repos/${repo}/pulls`, { headers: LOCAL });
  const act = async (action: "merge" | "close", fields: Record<string, string> = {}, path = "RPAzevedo/Ontos/pulls/7", headers: Record<string, string> = POST) =>
    app.request(`/repos/${path}/${action}`, { method: "POST", headers, body: new URLSearchParams(fields).toString() });
  return { app, home, calls, pulls, act };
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
    const { calls, pulls } = setup({ respond: () => repoResponse([pull(7, { isDraft: true, labels: { nodes: [{ name: "bug" }] } }), pull(3)]) });
    const res = await pulls();
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("PR &lt;b&gt;7&lt;/b&gt;");
    expect(html).toContain("https://github.com/RPAzevedo/Ontos/pull/3");
    expect(html).toContain("octocat");
    expect(html).toContain(">draft<");
    expect(html).toContain(">bug<");
    expect(html).not.toContain(TOKEN);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: "https://api.github.com/graphql", method: "POST", auth: `Bearer ${TOKEN}` });
    expect(calls[0]?.body?.variables).toEqual({ owner: "RPAzevedo", name: "Ontos", first: 100 });
  });

  it("derives the GraphQL endpoint from api_url, including Enterprise Server", () => {
    expect(graphqlUrl("https://api.github.com")).toBe("https://api.github.com/graphql");
    expect(graphqlUrl("https://github.example.com/api/v3")).toBe("https://github.example.com/api/graphql");
    expect(graphqlUrl("https://github.example.com/api/v3/")).toBe("https://github.example.com/api/graphql");
  });

  it("shows each PR's CI status, linked to its checks", async () => {
    const states: [string | null, string][] = [["SUCCESS", "✓ passing"], ["FAILURE", "✗ failing"], ["ERROR", "✗ failing"], ["PENDING", "● pending"], ["EXPECTED", "● pending"], [null, "–"]];
    for (const [state, label] of states) {
      const { pulls } = setup({ respond: () => repoResponse([pull(7, rollup(state))]) });
      const html = await (await pulls()).text();
      expect(html).toContain(`>${label}</a>`);
      expect(html).toContain('href="https://github.com/RPAzevedo/Ontos/pull/7/checks"');
    }
    const noCommits = setup({ respond: () => repoResponse([pull(7, { commits: { nodes: [] } })]) });
    expect(await (await noCommits.pulls()).text()).toContain("ci-none");
  });

  it("still lists PRs when the token can't read CI, showing CI as unknown", async () => {
    // What GitHub returns for a fine-grained token with Pull requests: read but no Checks or Commit statuses access.
    const forbidden = (i: number) => ({
      type: "FORBIDDEN",
      message: "Resource not accessible by personal access token",
      path: ["repository", "pullRequests", "nodes", i, "commits", "nodes", 0, "commit", "statusCheckRollup"],
    });
    const body = (await repoResponse([pull(7, rollup(null)), pull(3, rollup(null)), pull(2)]).json()) as Record<string, unknown>;
    const { pulls } = setup({ respond: () => Response.json({ ...body, errors: [forbidden(0), forbidden(1)] }) });
    const res = await pulls();
    const html = await res.text();
    expect(html).not.toContain("Could not load PRs");
    expect(html.match(/>\? unknown<\/a>/g)).toHaveLength(2);
    expect(html).toContain("The token can&#39;t read checks or commit statuses");
    expect(html).toContain(">✓ passing</a>");
  });

  it("skips PR nodes GitHub nulled out, keeping the rest", async () => {
    const body = (await repoResponse([null, pull(3)]).json()) as Record<string, unknown>;
    const { pulls } = setup({ respond: () => Response.json({ ...body, errors: [{ type: "FORBIDDEN", message: "nope", path: ["repository", "pullRequests", "nodes", 0, "commits"] }] }) });
    const html = await (await pulls()).text();
    expect(html).toContain("/pulls/3/merge");
    expect(html).not.toContain("Could not load PRs");
  });

  it("fails the list only when GitHub returns no repository data", async () => {
    const { pulls } = setup({ respond: () => Response.json({ data: null, errors: [{ type: "FORBIDDEN", message: `Resource not accessible ${TOKEN}` }] }) });
    const html = await (await pulls()).text();
    expect(html).toContain("Could not load PRs: GitHub said: Resource not accessible");
    expect(html).not.toContain(TOKEN);
  });

  it("offers only the merge methods the repo allows, preselecting the user's default", async () => {
    const { pulls } = setup({ respond: () => repoResponse([pull(7)]) });
    const html = await (await pulls()).text();
    expect(html).toContain('<option value="squash" selected="">Squash</option>');
    expect(html).toContain('<option value="merge">Merge commit</option>');
    expect(html).not.toContain('value="rebase"');
    expect(html).toContain(`name="sha" value="${SHA}"`);
    expect(html).toContain('hx-post="/repos/RPAzevedo/Ontos/pulls/7/merge"');
    expect(html).toContain('hx-post="/repos/RPAzevedo/Ontos/pulls/7/close"');
    expect(html).toContain("hx-confirm=\"Merge #7 &quot;PR &lt;b&gt;7&lt;/b&gt;&quot; into main?\"");
    expect(html).toContain("Close #7");

    const single = setup({ respond: () => repoResponse([pull(7)], { mergeCommitAllowed: false, squashMergeAllowed: false, rebaseMergeAllowed: true, viewerDefaultMergeMethod: "MERGE" }) });
    const singleHtml = await (await single.pulls()).text();
    expect(singleHtml).not.toContain("<select");
    expect(singleHtml).toContain('name="method" value="rebase"');
  });

  it("disables Merge for drafts and conflicting PRs, and explains blocked ones", async () => {
    const { pulls } = setup({
      respond: () => repoResponse([pull(1, { isDraft: true }), pull(2, { mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" }), pull(3, { mergeStateStatus: "BLOCKED" }), pull(4)]),
    });
    const html = await (await pulls()).text();
    const mergeButton = (n: number) => html.match(new RegExp(`<button[^>]*hx-post="/repos/RPAzevedo/Ontos/pulls/${n}/merge"[^>]*>`))?.[0] ?? "";
    expect(mergeButton(1)).toMatch(DISABLED);
    expect(mergeButton(2)).toMatch(DISABLED);
    expect(mergeButton(3)).not.toMatch(DISABLED);
    expect(mergeButton(4)).not.toMatch(DISABLED);
    expect(html).toContain("Has conflicts");
    expect(html).toContain("Blocked by branch rules");
  });

  it("offers Resolve with Claude only on conflicting PRs, disabled for forks", async () => {
    const { pulls } = setup({
      respond: () => repoResponse([pull(2, { mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" }), pull(5, { mergeable: "CONFLICTING", isCrossRepository: true }), pull(4)]),
    });
    const html = await (await pulls()).text();
    const resolveButton = (n: number) => html.match(new RegExp(`<button[^>]*hx-post="/repos/RPAzevedo/Ontos/pulls/${n}/resolve"[^>]*>`))?.[0];
    expect(resolveButton(2)).toContain(`hx-target="#${pullMessageId("RPAzevedo/Ontos", 2)}"`);
    expect(resolveButton(2)).toContain("force-pushes the rewritten branch");
    expect(resolveButton(2)).not.toMatch(DISABLED);
    expect(resolveButton(5)).toMatch(DISABLED);
    expect(resolveButton(5)).toContain("PRs from forks aren&#39;t supported");
    expect(resolveButton(4)).toBeUndefined();
  });

  it("says so when there are no open PRs", async () => {
    expect(await (await setup().pulls()).text()).toContain("No open PRs");
  });

  it("notes when the list is truncated", async () => {
    const { pulls } = setup({ respond: () => repoResponse(Array.from({ length: 100 }, (_, i) => pull(i + 1))) });
    expect(await (await pulls()).text()).toContain("Showing the 100 most recently updated");
  });

  it("shows GitHub errors per repo, without the token", async () => {
    const notFound = setup({ respond: () => Response.json({ data: { repository: null }, errors: [{ type: "NOT_FOUND", message: "Could not resolve" }] }) });
    expect(await (await notFound.pulls()).text()).toContain("Not found, or the token cannot see it");

    const unauthorized = setup({ respond: () => new Response("", { status: 401 }) });
    expect(await (await unauthorized.pulls()).text()).toContain("GitHub returned HTTP 401");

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

describe("merging and closing PRs", () => {
  it("merges with the chosen method, pinned to the head SHA the page showed", async () => {
    const { calls, act } = setup({ respond: () => Response.json({ merged: true }) });
    const res = await act("merge", { method: "squash", sha: SHA });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Merged #7");
    expect(calls).toEqual([
      { url: "https://api.github.com/repos/RPAzevedo/Ontos/pulls/7/merge", method: "PUT", auth: `Bearer ${TOKEN}`, body: { merge_method: "squash", sha: SHA } },
    ]);
  });

  it("closes without merging", async () => {
    const { calls, act } = setup({ respond: () => Response.json({ state: "closed" }) });
    const res = await act("close");
    expect(await res.text()).toContain("Closed #7");
    expect(calls).toEqual([{ url: "https://api.github.com/repos/RPAzevedo/Ontos/pulls/7", method: "PATCH", auth: `Bearer ${TOKEN}`, body: { state: "closed" } }]);
  });

  it("shows GitHub's refusal in the row's message cell, without the token", async () => {
    const refused = setup({ respond: () => Response.json({ message: "Required status check \"ci\" is expected." }, { status: 405 }) });
    const res = await refused.act("merge", { method: "merge", sha: SHA });
    expect(res.status).toBe(200);
    expect(res.headers.get("HX-Retarget")).toBe("#pr-msg-RPAzevedo_2fOntos-7");
    expect(res.headers.get("HX-Reswap")).toBe("innerHTML");
    expect(await res.text()).toContain("GitHub refused: Required status check &quot;ci&quot; is expected.");

    const moved = setup({ respond: () => Response.json({ message: "Head branch was modified" }, { status: 409 }) });
    expect(await (await moved.act("merge", { method: "merge", sha: SHA })).text()).toContain("The PR changed since this page loaded");

    const forbidden = setup({ respond: () => Response.json({ message: "Resource not accessible" }, { status: 403 }) });
    expect(await (await forbidden.act("close")).text()).toContain("The token can&#39;t close this PR");

    const down = setup({ respond: () => { throw new Error(`boom ${TOKEN}`); } });
    const html = await (await down.act("close")).text();
    expect(html).toContain("Could not reach GitHub");
    expect(html).not.toContain(TOKEN);
  });

  it("gives each repo's rows distinct message ids, safe as CSS selectors", () => {
    const repos = ["acme/foo.js", "acme/foo-js", "acme/foo_js", "a-b/c", "a/b-c"];
    const ids = repos.map((r) => pullMessageId(r, 7));
    expect(new Set(ids).size).toBe(repos.length);
    for (const id of ids) expect(id).toMatch(/^pr-msg-[A-Za-z0-9_-]+$/);
    expect(pullMessageId("acme/foo.js", 7)).toBe("pr-msg-acme_2ffoo_2ejs-7");
  });

  it("rejects a bad merge method, SHA or PR number without calling GitHub", async () => {
    const { calls, act } = setup();
    expect((await act("merge", { method: "octopus", sha: SHA })).status).toBe(400);
    expect((await act("merge", { method: "merge", sha: "abc" })).status).toBe(400);
    expect((await act("merge", { method: "merge" })).status).toBe(400);
    expect((await act("close", {}, "RPAzevedo/Ontos/pulls/0")).status).toBe(400);
    expect((await act("close", {}, "RPAzevedo/Ontos/pulls/7x")).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("refuses repos that are not watched", async () => {
    const { calls, act } = setup();
    expect((await act("close", {}, "someone/else/pulls/7")).status).toBe(404);
    expect((await act("merge", { method: "merge", sha: SHA }, "someone/else/pulls/7")).status).toBe(404);
    expect(calls).toEqual([]);
  });

  it("refuses cross-site form posts", async () => {
    const { calls, act } = setup();
    const evil = { ...POST, origin: "https://evil.example" };
    expect((await act("close", {}, undefined, evil)).status).toBe(403);
    expect((await act("close", {}, undefined, { ...evil, "sec-fetch-site": "cross-site" })).status).toBe(403);
    const { origin: _, ...noOrigin } = POST;
    expect((await act("close", {}, undefined, noOrigin)).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it("explains a missing token without calling GitHub", async () => {
    const { calls, act } = setup({ dotenv: "" });
    expect(await (await act("close")).text()).toContain("Can&#39;t close. Add GITHUB_TOKEN to .env");
    expect(calls).toEqual([]);
  });
});

/** A merged or closed PR node as the closed-PRs query returns it. */
const closedPull = (n: number, state: "MERGED" | "CLOSED", at: string) => ({
  number: n,
  title: `Closed <i>${n}</i>`,
  url: `https://github.com/RPAzevedo/Ontos/pull/${n}`,
  baseRefName: "main",
  state,
  mergedAt: state === "MERGED" ? at : null,
  closedAt: at,
  author: { login: "hubot" },
  labels: { nodes: [] },
});

/** Answers the closed-PRs query with `closed` and the open-PRs query with `open`. */
const byQuery = (open: unknown[], closed: unknown[]) => (call: Call) =>
  String(call.body?.query).includes("MERGED") ? Response.json({ data: { repository: { pullRequests: { nodes: closed } } } }) : repoResponse(open);

/** Writes a resolve-run record for PR `n` of RPAzevedo/Ontos. */
function writeRun(home: string, n: number, stamp: string, data: Record<string, unknown>, body = "") {
  const dir = join(home, "runs", "resolve-conflicts", "RPAzevedo__Ontos", `pr-${n}`);
  mkdirSync(dir, { recursive: true });
  const started = stamp.replace(/T(\d\d)-(\d\d)-(\d\d)-(\d+)Z$/, "T$1:$2:$3.$4Z");
  writeRecord(join(dir, `${stamp}.md`), { data: { repo: "RPAzevedo/Ontos", number: n, head_sha: SHA, step: "Pushing", started, ...data }, body });
}

describe("PR tabs and folded resolve runs", () => {
  it("shows Open and Merged & closed tabs that reload the repo's section", async () => {
    const { pulls } = setup();
    const html = await (await pulls()).text();
    expect(html).toContain('role="tablist"');
    expect(html).toMatch(/aria-selected="true"[^>]*hx-get="\/repos\/RPAzevedo\/Ontos\/pulls"/);
    expect(html).toContain('hx-get="/repos/RPAzevedo/Ontos/pulls?state=closed"');
    expect(html).toContain('hx-target="closest [data-pulls]"');
  });

  it("lists the most recently closed PRs, newest first, without actions", async () => {
    const { app, calls } = setup({
      respond: byQuery([], [closedPull(4, "CLOSED", "2026-12-10T00:00:00Z"), closedPull(9, "MERGED", "2026-12-19T00:00:00Z"), null]),
    });
    const res = await app.request("/repos/RPAzevedo/Ontos/pulls?state=closed", { headers: LOCAL });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toMatch(/aria-selected="true"[^>]*hx-get="\/repos\/RPAzevedo\/Ontos\/pulls\?state=closed"/);
    expect(html).toContain("Closed &lt;i&gt;9&lt;/i&gt;");
    expect(html.indexOf(">9<")).toBeLessThan(html.indexOf(">4<"));
    expect(html).toContain('class="badge pull-merged">merged<');
    expect(html).toContain('class="badge pull-closed">closed<');
    expect(html).toContain("2026-12-19");
    expect(html).not.toContain("hx-post");
    expect(calls).toHaveLength(1);
    expect(String(calls[0]?.body?.query)).toContain("states: [MERGED, CLOSED]");
    expect(calls[0]?.body?.variables).toEqual({ owner: "RPAzevedo", name: "Ontos", first: 100 });
  });

  it("keeps the 20 most recently closed, even when older closed PRs were updated more recently", async () => {
    // GitHub answers in updated order: an old closure (#1, commented on today) first, then 25 recent ones.
    const recent = Array.from({ length: 25 }, (_, i) => closedPull(100 + i, "MERGED", `2026-12-${String(i + 1).padStart(2, "0")}T00:00:00Z`));
    const { app } = setup({ respond: byQuery([], [closedPull(1, "CLOSED", "2025-01-01T00:00:00Z"), ...recent]) });
    const html = await (await app.request("/repos/RPAzevedo/Ontos/pulls?state=closed", { headers: LOCAL })).text();
    const shown = [...html.matchAll(/<tr><td>(\d+)<\/td>/g)].map((m) => Number(m[1]));
    expect(shown).toEqual(Array.from({ length: 20 }, (_, i) => 124 - i));
  });

  it("keeps the tabs when the closed list is empty or fails", async () => {
    const empty = setup({ respond: byQuery([], []) });
    const emptyHtml = await (await empty.app.request("/repos/RPAzevedo/Ontos/pulls?state=closed", { headers: LOCAL })).text();
    expect(emptyHtml).toContain("No merged or closed PRs");
    expect(emptyHtml).toContain('role="tablist"');
    const failing = setup({ respond: () => new Response("nope", { status: 502 }) });
    const failHtml = await (await failing.app.request("/repos/RPAzevedo/Ontos/pulls?state=closed", { headers: LOCAL })).text();
    expect(failHtml).toContain("Could not load PRs: GitHub returned HTTP 502");
    expect(failHtml).toContain('role="tablist"');
    expect((await failing.app.request("/repos/someone/else/pulls?state=closed", { headers: LOCAL })).status).toBe(404);
  });

  it("folds each PR's resolve runs under its row, newest first, each unfolding into its record", async () => {
    const { pulls, home } = setup({ respond: () => repoResponse([pull(7), pull(3)]) });
    writeRun(home, 7, "2026-12-01T10-00-00-000Z", { status: "failed", error: "Claude Code failed: boom. Nothing was pushed.", cost_usd: 0.05 });
    writeRun(home, 7, "2026-12-02T10-00-00-000Z", { status: "pushed", new_sha: "b".repeat(40), cost_usd: 0.12 },
      "# Resolve conflicts: RPAzevedo/Ontos#7\n\n## Log\n\n- 2026-12-02T10:00:00.000Z Checking the PR\n\n## Claude's summary: abc1234 feature\n\nKept <b>both</b>");
    const html = await (await pulls()).text();
    const rows = html.split("<tr");
    const fold = rows.find((r) => r.includes("pull-runs")) ?? "";
    expect(rows.filter((r) => r.includes("pull-runs"))).toHaveLength(1); // PR 3 has no runs
    expect(fold).toContain("Resolve runs (2) · latest");
    expect(fold).toContain("run-pushed");
    expect(fold.indexOf("Pushed bbbbbbb")).toBeLessThan(fold.indexOf("Claude Code failed: boom"));
    expect(fold).toContain('href="/runs/RPAzevedo/Ontos/7/2026-12-02T10-00-00-000Z"');
    expect(fold).toContain("Checking the PR");
    expect(fold).toContain("Kept &lt;b&gt;both&lt;/b&gt;");
    // The fold row comes right after PR 7's row.
    expect(rows.findIndex((r) => r.includes("pull-runs"))).toBe(rows.findIndex((r) => r.includes("/pull/7\"")) + 1);
  });

  it("folds runs under merged and closed PRs too", async () => {
    const { app, home } = setup({ respond: byQuery([], [closedPull(9, "MERGED", "2026-12-19T00:00:00Z")]) });
    writeRun(home, 9, "2026-12-18T10-00-00-000Z", { status: "pushed", new_sha: "c".repeat(40), cost_usd: 0.2 });
    const html = await (await app.request("/repos/RPAzevedo/Ontos/pulls?state=closed", { headers: LOCAL })).text();
    expect(html).toContain("Resolve runs (1)");
    expect(html).toContain("Pushed ccccccc");
  });
});

describe("Repos page guidance", () => {
  it("explains how to add a repo when none are watched", async () => {
    const home = newHome();
    const app = createApp({ config: loadConfig(home, {}), home, secrets: {} });
    const html = await (await app.request("/repos", { headers: LOCAL })).text();
    expect(html).toContain("No repos watched yet");
    expect(html).toContain(`${home}/config/pr-review.yaml`);
    expect(html).toContain("- repo: owner/name");
    expect(html).toContain("studio doctor");
    expect(html).toContain("Restart <code>studio serve</code>");
  });

  it("explains disabled or risky merges, and warns before merging with failing CI", async () => {
    const { pulls } = setup({
      respond: () => repoResponse([pull(1, { isDraft: true }), pull(2, { ...rollup("FAILURE") }), pull(3, { ...rollup("PENDING") }), pull(4)]),
    });
    const html = await (await pulls()).text();
    const mergeButton = (n: number) => html.match(new RegExp(`<button[^>]*hx-post="/repos/RPAzevedo/Ontos/pulls/${n}/merge"[^>]*>`))?.[0] ?? "";
    expect(html).toContain("Draft: mark it ready for review on GitHub to merge");
    expect(html).toContain("CI failing");
    expect(mergeButton(2)).toContain("CI is failing on this PR. Merge #2");
    expect(mergeButton(3)).toContain("CI is still running on this PR");
    expect(mergeButton(4)).toContain('hx-confirm="Merge #4');
    expect(mergeButton(4)).toContain('hx-disabled-elt="this"');
  });

  it("says why Merge is disabled when the repo allows no merge method", async () => {
    const { pulls } = setup({ respond: () => repoResponse([pull(1)], { mergeCommitAllowed: false, squashMergeAllowed: false, rebaseMergeAllowed: false }) });
    const html = await (await pulls()).text();
    expect(html).toContain("The repo&#39;s settings allow no merge method");
  });

  it("offers a Refresh that reloads the current tab", async () => {
    const { pulls, app } = setup();
    expect(await (await pulls()).text()).toMatch(/hx-get="\/repos\/RPAzevedo\/Ontos\/pulls"[^>]*>\s*Refresh/);
    const closed = await (await app.request("/repos/RPAzevedo/Ontos/pulls?state=closed", { headers: LOCAL })).text();
    expect(closed).toMatch(/hx-get="\/repos\/RPAzevedo\/Ontos\/pulls\?state=closed"[^>]*>\s*Refresh/);
  });

  it("keeps showing a running resolve after the page reloads", async () => {
    const summary = { number: 2, title: "t", url: "u", author: "a", draft: false, base: "main", labels: [], updatedAt: "2026-12-18T10:00:00Z", headSha: SHA, ci: "success" as const, mergeable: "conflicting" as const, mergeState: "DIRTY", crossRepo: false };
    const run = { id: "RPAzevedo__Ontos/pr-2/2026-12-20T10-00-00-000Z", status: "running" as const, step: "Claude is resolving the conflicts", recordPath: "/x.md", repo: "RPAzevedo/Ontos", number: 2, headSha: SHA, costEstimated: false, started: "2026-12-20T10:00:00.000Z", log: [], sections: [] };
    const render = async (status: "running" | "failed") =>
      String(await PullsFragment({ repo: "RPAzevedo/Ontos", result: { kind: "ok", truncated: false, pulls: [summary], mergeMethods: ["squash"], defaultMergeMethod: "squash" }, runs: new Map([[2, [{ ...run, status }]]]) }).toString());
    const live = await render("running");
    expect(live).toContain('hx-get="/repos/RPAzevedo/Ontos/pulls/2/resolve"');
    expect(live).toContain('hx-trigger="every 3s"');
    expect(live).toContain("Claude is resolving the conflicts…");
    const done = await render("failed");
    expect(done).not.toContain('hx-trigger="every 3s"');
    expect(done).toContain("Has conflicts");
  });
});

describe("relative times", () => {
  const now = Date.parse("2026-12-20T12:00:00Z");
  it("reads like a person would say it", () => {
    expect(relativeTime("2026-12-20T11:59:30Z", now)).toBe("just now");
    expect(relativeTime("2026-12-20T11:55:00Z", now)).toBe("5 min ago");
    expect(relativeTime("2026-12-20T09:00:00Z", now)).toBe("3 h ago");
    expect(relativeTime("2026-12-19T11:00:00Z", now)).toBe("yesterday");
    expect(relativeTime("2026-12-15T12:00:00Z", now)).toBe("5 days ago");
    expect(relativeTime("2026-10-01T12:00:00Z", now)).toMatch(/^2026-(09-30|10-01)$/);
    expect(relativeTime("not a date", now)).toBe("not a date");
  });

  it("treats a timestamp slightly ahead of the local clock as just now", () => {
    expect(relativeTime("2026-12-20T12:00:30Z", now)).toBe("just now");
    expect(relativeTime("2026-12-20T12:04:59Z", now)).toBe("just now");
    expect(relativeTime("2026-12-20T13:00:00Z", now)).toMatch(/^2026-12-2\d \d\d:\d\d$/);
  });
});
