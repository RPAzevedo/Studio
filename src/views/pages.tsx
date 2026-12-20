/** @jsxImportSource hono/jsx */
import type { Config } from "../config/schema.ts";
import type { CiState, MergeMethod, PullSummary } from "../connectors/github.ts";
import type { ResolveRun, RunDetail } from "../services/conflicts.ts";
import type { ClosedPulls, OpenPulls, RepoOverview } from "../services/repos.ts";
import { Layout } from "./layout.tsx";
import { PullRunsRow, runHref } from "./runs.tsx";
import { skillHref } from "./tasks.tsx";
import { When } from "./time.tsx";

/** Board columns, in lifecycle order. They match review_status values on PR records. */
export const BOARD_COLUMNS = [
  { id: "new", label: "New" },
  { id: "queued", label: "Queued" },
  { id: "reviewing", label: "Reviewing" },
  { id: "awaiting-you", label: "Awaiting you" },
  { id: "posted", label: "Posted" },
  { id: "needs-rereview", label: "Needs re-review" },
] as const;

export function BoardPage(props: { config: Config }) {
  const repos = props.config["pr-review"].repos;
  return (
    <Layout title="Board">
      <hgroup>
        <h1>PR board</h1>
        <p>
          Watching {repos.length} {repos.length === 1 ? "repo" : "repos"}. PR sync arrives in phase 3 of the roadmap; until then, manage PRs on the{" "}
          <a href="/repos">Repos</a> page.
        </p>
      </hgroup>
      <section class="board">
        {BOARD_COLUMNS.map((col) => (
          <article class="column" data-status={col.id}>
            <header>
              {col.label} <span class="count">0</span>
            </header>
            <p class="empty">No PRs yet</p>
          </article>
        ))}
      </section>
    </Layout>
  );
}

export function ReposPage(props: { repos: RepoOverview[]; home: string }) {
  return (
    <Layout title="Repos" active="/repos">
      <hgroup>
        <h1>Watched repos</h1>
        <p>
          From <code>{props.home}/config/pr-review.yaml</code>. PRs are fetched live from GitHub; each one lists its Resolve with Claude runs.
        </p>
      </hgroup>
      {props.repos.length === 0 && <GettingStarted home={props.home} />}
      {props.repos.map((r) => (
        <article class="repo" data-repo={r.repo}>
          <header>
            <a href={`https://github.com/${r.repo}`}>
              <strong>{r.repo}</strong>
            </a>
            <small class="muted">
              Skills:{" "}
              {r.skills.length === 0
                ? "none"
                : r.skills.map((id, i) => (
                    <>
                      {i > 0 && ", "}
                      <a href={skillHref(id)}>{id}</a>
                    </>
                  ))}{" "}
              · Directions file: {r.directionsFile ?? "none"}
            </small>
          </header>
          <div data-pulls hx-get={`/repos/${r.repo}/pulls`} hx-trigger="load" hx-swap="innerHTML">
            <p aria-busy="true">Loading open PRs…</p>
          </div>
        </article>
      ))}
      <p>
        <small class="muted">
          Studio reads its config when <code>studio serve</code> starts, so restart it after editing <code>config/</code> or <code>.env</code>. Something not working? Run{" "}
          <code>studio doctor</code>.
        </small>
      </p>
    </Layout>
  );
}

/** What to do when no repos are watched yet: the template's state on a fresh data home. */
function GettingStarted(props: { home: string }) {
  return (
    <article class="getting-started">
      <header>
        <strong>No repos watched yet</strong>
      </header>
      <ol>
        <li>
          List them under <code>repos:</code> in <code>{props.home}/config/pr-review.yaml</code>:
          <pre>{"repos:\n  - repo: owner/name"}</pre>
        </li>
        <li>
          Check GitHub access and the rest of the setup: <code>studio doctor</code>
        </li>
        <li>
          Restart <code>studio serve</code> and reload this page.
        </li>
      </ol>
    </article>
  );
}

const CI_BADGE: Record<CiState, { label: string; title: string }> = {
  success: { label: "✓ passing", title: "All checks passed" },
  failure: { label: "✗ failing", title: "At least one check failed" },
  pending: { label: "● pending", title: "Checks are still running" },
  none: { label: "–", title: "No checks reported" },
  unknown: { label: "? unknown", title: "The token can't read checks or commit statuses" },
};

const MERGE_LABEL: Record<MergeMethod, string> = { merge: "Merge commit", squash: "Squash", rebase: "Rebase" };

/** Why Merge is disabled, or why GitHub may refuse it or the user may want to wait. The most important reason only. */
function mergeHint(p: PullSummary, mergeMethods: MergeMethod[]): string | undefined {
  if (p.draft) return "Draft: mark it ready for review on GitHub to merge";
  if (p.mergeable === "conflicting") return "Has conflicts";
  if (mergeMethods.length === 0) return "The repo's settings allow no merge method";
  if (p.mergeState === "BLOCKED") return "Blocked by branch rules";
  if (p.mergeState === "BEHIND") return "Behind base";
  if (p.ci === "failure") return "CI failing";
  if (p.ci === "pending") return "CI still running";
  return undefined;
}

/** The merge confirmation, louder when CI hasn't passed. */
function mergeConfirm(p: PullSummary): string {
  const what = `#${p.number} "${p.title}" into ${p.base}`;
  if (p.ci === "failure") return `CI is failing on this PR. Merge ${what} anyway?`;
  if (p.ci === "pending") return `CI is still running on this PR. Merge ${what} anyway?`;
  return `Merge ${what}?`;
}

/**
 * DOM id of a row's message cell. Action errors are swapped into it.
 * Escapes reversibly (letters, digits and "-" kept; anything else becomes "_" plus its hex code, so
 * "/" → "_2f", "." → "_2e", "_" → "_5f"). Distinct repos such as acme/foo.js and acme/foo-js thus get
 * distinct ids, and the id needs no further escaping in a CSS selector.
 */
export const pullMessageId = (repo: string, number: number) =>
  `pr-msg-${repo.replace(/[^A-Za-z0-9-]/g, (ch) => `_${ch.charCodeAt(0).toString(16).padStart(2, "0")}`)}-${number}`;

const COLUMN_COUNT = 7;

function PullRow(props: { repo: string; pull: PullSummary; mergeMethods: MergeMethod[]; defaultMergeMethod: MergeMethod; running?: ResolveRun }) {
  const { repo, pull: p, mergeMethods } = props;
  const base = `/repos/${repo}/pulls/${p.number}`;
  const hint = mergeHint(p, mergeMethods);
  const ci = CI_BADGE[p.ci];
  const canMerge = !p.draft && p.mergeable !== "conflicting" && mergeMethods.length > 0;
  const messageId = pullMessageId(repo, p.number);
  return (
    <tr class={p.draft ? "draft" : undefined}>
      <td>{p.number}</td>
      <td>
        <a href={p.url}>{p.title}</a>
        {p.draft && <span class="badge">draft</span>}
        {p.labels.map((l) => (
          <span class="badge label">{l}</span>
        ))}
      </td>
      <td>{p.author}</td>
      <td>
        <code>{p.base}</code>
      </td>
      <td>
        <a class={`ci ci-${p.ci}`} href={`${p.url}/checks`} title={ci.title}>
          {ci.label}
        </a>
      </td>
      <td>
        <When iso={p.updatedAt} relative />
      </td>
      <td>
        <form class="pull-actions" hx-target="closest tr" hx-swap="outerHTML">
          <input type="hidden" name="sha" value={p.headSha} />
          {mergeMethods.length > 1 && (
            <select name="method" aria-label="Merge method">
              {mergeMethods.map((m) => (
                <option value={m} selected={m === props.defaultMergeMethod}>
                  {MERGE_LABEL[m]}
                </option>
              ))}
            </select>
          )}
          {mergeMethods.length === 1 && <input type="hidden" name="method" value={mergeMethods[0]} />}
          <button type="button" hx-post={`${base}/merge`} hx-confirm={mergeConfirm(p)} hx-disabled-elt="this" disabled={!canMerge} title={hint}>
            Merge
          </button>
          {p.mergeable === "conflicting" && (
            <button
              type="button"
              class="contrast outline"
              hx-post={`${base}/resolve`}
              hx-target={`#${messageId}`}
              hx-swap="innerHTML"
              hx-confirm={`Rebase #${p.number} onto ${p.base} and let Claude resolve the conflicts? Studio then force-pushes the rewritten branch.`}
              hx-disabled-elt="this"
              disabled={p.crossRepo}
              title={p.crossRepo ? "PRs from forks aren't supported" : undefined}
            >
              Resolve with Claude
            </button>
          )}
          <button type="button" class="secondary outline" hx-post={`${base}/close`} hx-confirm={`Close #${p.number} "${p.title}" without merging?`} hx-disabled-elt="this">
            Close
          </button>
        </form>
        <small class="pull-message" id={messageId}>
          {props.running ? <ResolveStatus repo={repo} number={p.number} run={props.running} /> : hint && <span class="muted">{hint}</span>}
        </small>
      </td>
    </tr>
  );
}

/** Replaces a row once its PR is merged or closed. */
export function PullDoneRow(props: { number: number; action: "merged" | "closed" }) {
  return (
    <tr class="done">
      <td>{props.number}</td>
      <td colspan={COLUMN_COUNT - 1} class="muted">
        {props.action === "merged" ? "Merged" : "Closed"} #{props.number}
      </td>
    </tr>
  );
}

/** An action error, swapped into the row's message cell so the row stays usable. */
export function PullActionError(props: { reason: string }) {
  return <span class="error">{props.reason}</span>;
}

/**
 * A "Resolve with Claude" run, swapped into the row's message cell.
 * While the run is going it polls itself every 3 s; a finished run renders without the trigger, which stops polling.
 */
export function ResolveStatus(props: { repo: string; number: number; run: ResolveRun }) {
  const { run } = props;
  const record = (
    <a href={runHref(props.repo, props.number, run.id)} title={run.recordPath}>
      View run
    </a>
  );
  if (run.status === "running") {
    return (
      <span class="resolve-status" aria-busy="true" hx-get={`/repos/${props.repo}/pulls/${props.number}/resolve`} hx-trigger="every 3s" hx-target="this" hx-swap="outerHTML">
        {run.step}…
      </span>
    );
  }
  if (run.status === "pushed") {
    return (
      <span class="resolve-status">
        <span class="ok">Resolved and pushed {run.newSha?.slice(0, 7)}.</span>{" "}
        <a href="#" hx-get={`/repos/${props.repo}/pulls`} hx-target="closest [data-pulls]" hx-swap="innerHTML">
          Reload PRs
        </a>{" "}
        · {record}
      </span>
    );
  }
  const reason = run.status === "interrupted" ? "Studio stopped before the run finished. Nothing was pushed." : run.error;
  return (
    <span class="resolve-status">
      <span class="error">{reason}</span> {record}
    </span>
  );
}

export type PullState = "open" | "closed";

const pullsHref = (repo: string, state: PullState) => `/repos/${repo}/pulls${state === "closed" ? "?state=closed" : ""}`;

/** The "Open" / "Merged & closed" switch at the top of a repo's PR section. Each tab reloads the section. */
function PullTabs(props: { repo: string; active: PullState }) {
  const tab = (state: PullState, label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={props.active === state ? "true" : "false"}
      class={props.active === state ? undefined : "secondary outline"}
      hx-get={pullsHref(props.repo, state)}
      hx-target="closest [data-pulls]"
      hx-swap="innerHTML"
      hx-disabled-elt="this"
    >
      {label}
    </button>
  );
  return (
    <div class="pull-tabs">
      <div role="tablist">
        {tab("open", "Open")}
        {tab("closed", "Merged & closed")}
      </div>
      <button
        type="button"
        class="secondary outline refresh"
        hx-get={pullsHref(props.repo, props.active)}
        hx-target="closest [data-pulls]"
        hx-swap="innerHTML"
        hx-disabled-elt="this"
        title="Fetch this repo's PRs from GitHub again"
      >
        Refresh
      </button>
    </div>
  );
}

/** Why a PR list couldn't load, under the tabs. */
function PullsFailure(props: { result: { kind: "unavailable" | "error"; reason: string } }) {
  return props.result.kind === "unavailable" ? <p class="muted">{props.result.reason}</p> : <p class="error">Could not load PRs: {props.result.reason}</p>;
}

/** The open-PR table for one repo, each PR followed by its folded resolve runs. Served on its own and swapped into ReposPage by htmx. */
export function PullsFragment(props: { repo: string; result: Exclude<OpenPulls, { kind: "not-watched" }>; runs: Map<number, RunDetail[]> }) {
  return (
    <>
      <PullTabs repo={props.repo} active="open" />
      <OpenPullsTable {...props} />
    </>
  );
}

/** A PR's latest run when it is still going, so a reloaded page keeps showing its progress. */
const runningRun = (runs: RunDetail[] | undefined) => (runs?.[0]?.status === "running" ? runs[0] : undefined);

function OpenPullsTable(props: { repo: string; result: Exclude<OpenPulls, { kind: "not-watched" }>; runs: Map<number, RunDetail[]> }) {
  const { result } = props;
  if (result.kind !== "ok") return <PullsFailure result={result} />;
  if (result.pulls.length === 0) return <p class="muted">No open PRs</p>;
  return (
    <>
      <div class="table-scroll">
        <table class="pulls">
          <thead>
            <tr>
              <th>#</th>
              <th>Title</th>
              <th>Author</th>
              <th>Base</th>
              <th>CI</th>
              <th>Updated</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {result.pulls.map((p) => (
              <>
                <PullRow repo={props.repo} pull={p} mergeMethods={result.mergeMethods} defaultMergeMethod={result.defaultMergeMethod} running={runningRun(props.runs.get(p.number))} />
                <PullRunsRow repo={props.repo} number={p.number} runs={props.runs.get(p.number) ?? []} columns={COLUMN_COUNT} />
              </>
            ))}
          </tbody>
        </table>
      </div>
      {result.truncated && <p class="muted">Showing the {result.pulls.length} most recently updated.</p>}
    </>
  );
}

const CLOSED_COLUMN_COUNT = 6;

/** The most recently merged or closed PRs of one repo, read-only, each followed by its folded resolve runs. */
export function ClosedPullsFragment(props: { repo: string; result: Exclude<ClosedPulls, { kind: "not-watched" }>; runs: Map<number, RunDetail[]> }) {
  const { result } = props;
  if (result.kind !== "ok" || result.pulls.length === 0) {
    return (
      <>
        <PullTabs repo={props.repo} active="closed" />
        {result.kind === "ok" ? <p class="muted">No merged or closed PRs</p> : <PullsFailure result={result} />}
      </>
    );
  }
  return (
    <>
      <PullTabs repo={props.repo} active="closed" />
      <div class="table-scroll">
        <table class="pulls closed">
          <thead>
            <tr>
              <th>#</th>
              <th>Title</th>
              <th>Author</th>
              <th>Base</th>
              <th>State</th>
              <th>Closed</th>
            </tr>
          </thead>
          <tbody>
            {result.pulls.map((p) => (
              <>
                <tr>
                  <td>{p.number}</td>
                  <td>
                    <a href={p.url}>{p.title}</a>
                    {p.labels.map((l) => (
                      <span class="badge label">{l}</span>
                    ))}
                  </td>
                  <td>{p.author}</td>
                  <td>
                    <code>{p.base}</code>
                  </td>
                  <td>
                    <span class={`badge pull-${p.state}`}>{p.state}</span>
                  </td>
                  <td>
                    <When iso={p.closedAt} relative />
                  </td>
                </tr>
                <PullRunsRow repo={props.repo} number={p.number} runs={props.runs.get(p.number) ?? []} columns={CLOSED_COLUMN_COUNT} />
              </>
            ))}
          </tbody>
        </table>
      </div>
      <p class="muted" title="GitHub can't sort PRs by close time, so these come from the 100 most recently updated merged or closed PRs.">
        The {result.pulls.length} most recently closed, newest first.
      </p>
    </>
  );
}
