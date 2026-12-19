/** @jsxImportSource hono/jsx */
import type { RunDetail, RunStatus, RunSummary } from "../services/conflicts.ts";
import { Layout } from "./layout.tsx";

const STATUS_LABEL: Record<RunStatus, string> = { running: "running", pushed: "pushed", failed: "failed", interrupted: "interrupted" };

/** /runs/<owner>/<name>/<number>/<timestamp>. The server turns it back into the run's id. */
export const runHref = (repo: string, number: number, id: string) => `/runs/${repo}/${number}/${id.split("/").at(-1)}`;

const usd = (n: number) => `$${n.toFixed(2)}`;
const shortSha = (sha?: string) => sha?.slice(0, 7);
/** "2026-12-20T10:11:12.345Z" → "2026-12-20 10:11:12" (UTC, as written in the record). */
const when = (iso?: string) => (iso ? iso.replace("T", " ").replace(/\.\d+Z$|Z$/, "") : "");

function duration(start: string, end?: string): string | undefined {
  const ms = end ? Date.parse(end) - Date.parse(start) : Number.NaN;
  if (!Number.isFinite(ms) || ms < 0) return undefined;
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

function StatusBadge(props: { status: RunStatus }) {
  return <span class={`badge run-status run-${props.status}`}>{STATUS_LABEL[props.status]}</span>;
}

const ESTIMATE_NOTE = "An upper bound: at least one Claude session ended without reporting its cost (a timeout, or Studio stopped mid-session), so its whole budget is counted";

function Cost(props: { run: RunSummary }) {
  const { costUsd, costEstimated } = props.run;
  if (costUsd === undefined) return <span class="muted">–</span>;
  return <span title={costEstimated ? ESTIMATE_NOTE : undefined}>{`${costEstimated ? "~" : ""}${usd(costUsd)}`}</span>;
}

/** `githubWeb` is the configured GitHub's web address (see githubWebUrl), so PR links work on Enterprise too. */
export function RunsPage(props: { runs: RunSummary[]; spend: { spentUsd: number; limitUsd: number; estimated: boolean }; home: string; githubWeb: string }) {
  const { runs, spend } = props;
  return (
    <Layout title="Runs">
      <hgroup>
        <h1>Resolve runs</h1>
        <p>
          Records in <code>{props.home}/runs/resolve-conflicts</code>. Spent on Claude today:{" "}
          <span title={spend.estimated ? ESTIMATE_NOTE : undefined}>{`${spend.estimated ? "~" : ""}${usd(spend.spentUsd)}`}</span> of {usd(spend.limitUsd)}.
        </p>
      </hgroup>
      {runs.length === 0 ? (
        <p class="muted">No runs yet. Start one with "Resolve with Claude" on the Repos page.</p>
      ) : (
        <table class="runs">
          <thead>
            <tr>
              <th>Started (UTC)</th>
              <th>PR</th>
              <th>Status</th>
              <th>Step or error</th>
              <th>Cost</th>
              <th>Pushed</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr>
                <td>
                  <a href={runHref(r.repo, r.number, r.id)}>
                    <time datetime={r.started}>{when(r.started)}</time>
                  </a>
                </td>
                <td>
                  <a href={`${props.githubWeb}/${r.repo}/pull/${r.number}`}>
                    {r.repo}#{r.number}
                  </a>
                </td>
                <td>
                  <StatusBadge status={r.status} />
                </td>
                <td class={r.status === "failed" ? "error" : "muted"}>{r.status === "failed" ? r.error : r.status === "interrupted" ? `Stopped at: ${r.step}` : r.status === "running" ? r.step : "–"}</td>
                <td>
                  <Cost run={r} />
                </td>
                <td>{r.newSha ? <code>{shortSha(r.newSha)}</code> : <span class="muted">–</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Layout>
  );
}

/** One run's record. While the run is going it reloads its own #run block every 3 s; a finished run stops. */
export function RunPage(props: { run: RunDetail; githubWeb: string }) {
  const { run } = props;
  const href = runHref(run.repo, run.number, run.id);
  const live = run.status === "running" ? { "hx-get": href, "hx-trigger": "every 3s", "hx-select": "#run", "hx-target": "#run", "hx-swap": "outerHTML" } : {};
  return (
    <Layout title={`Run ${run.repo}#${run.number}`}>
      <p>
        <a href="/runs">← All runs</a>
      </p>
      <div id="run" {...live}>
        <hgroup>
          <h1>
            Resolve conflicts: {run.repo}#{run.number} <StatusBadge status={run.status} />
          </h1>
          <p aria-busy={run.status === "running" ? "true" : undefined}>
            {run.status === "running" ? `${run.step}…` : run.status === "interrupted" ? "Studio stopped before the run finished. Nothing was pushed." : run.status === "pushed" ? "Resolved and pushed." : run.error}
          </p>
        </hgroup>
        <dl class="run-facts">
          <dt>PR</dt>
          <dd>
            <a href={`${props.githubWeb}/${run.repo}/pull/${run.number}`}>
              {run.repo}#{run.number}
            </a>
            {run.branch && (
              <>
                {" "}
                <code>{run.branch}</code> onto <code>{run.base ?? "?"}</code>
              </>
            )}
          </dd>
          <dt>Commits</dt>
          <dd>
            <code title={run.headSha}>{shortSha(run.headSha)}</code>
            {run.newSha && (
              <>
                {" → "}
                <code title={run.newSha}>{shortSha(run.newSha)}</code>
              </>
            )}
          </dd>
          <dt>Started (UTC)</dt>
          <dd>
            <time datetime={run.started}>{when(run.started)}</time>
            {run.finished && (
              <>
                {", finished "}
                <time datetime={run.finished}>{when(run.finished)}</time>
                {duration(run.started, run.finished) && ` (${duration(run.started, run.finished)})`}
              </>
            )}
          </dd>
          <dt>Claude cost</dt>
          <dd>
            <Cost run={run} />
          </dd>
          <dt>Record</dt>
          <dd>
            <code>{run.recordPath}</code>
          </dd>
        </dl>
        <RunRecord run={run} />
      </div>
    </Layout>
  );
}

/** A run record's log and sections (Claude's summaries, verify_command output). `compact` for the fold on the Repos page. */
function RunRecord(props: { run: RunDetail; compact?: boolean }) {
  const { run, compact } = props;
  const Heading = (p: { children: string }) => (compact ? <h4>{p.children}</h4> : <h2>{p.children}</h2>);
  return (
    <div class={compact ? "run-record compact" : "run-record"}>
      <Heading>Log</Heading>
      <ol class="run-log">
        {run.log.map((l) => (
          <li>
            <time datetime={l.time}>{when(l.time)}</time> <span class="record-text">{l.text}</span>
          </li>
        ))}
      </ol>
      {run.sections.map((s) => (
        <section>
          <Heading>{s.title}</Heading>
          <pre class="record-text">{s.text}</pre>
        </section>
      ))}
    </div>
  );
}

const outcome = (r: RunSummary) => (r.status === "failed" ? r.error : r.status === "interrupted" ? `Stopped at: ${r.step}` : r.status === "running" ? `${r.step}…` : `Pushed ${shortSha(r.newSha)}`);

/**
 * A PR's resolve runs, folded, for the Repos page. Each run is one line that unfolds into its record.
 * Rendered as a table row so it sits directly under the PR's row.
 */
export function PullRunsRow(props: { repo: string; number: number; runs: RunDetail[]; columns: number }) {
  const { runs } = props;
  const latest = runs[0];
  if (!latest) return null;
  return (
    <tr class="pull-runs">
      <td></td>
      <td colspan={props.columns - 1}>
        <details>
          <summary>
            Resolve runs ({runs.length}) · latest <StatusBadge status={latest.status} />
          </summary>
          <ul>
            {runs.map((r) => (
              <li>
                <details class="run-fold">
                  <summary>
                    <time datetime={r.started}>{when(r.started)}</time> <StatusBadge status={r.status} /> <span class={r.status === "failed" ? "error" : "muted"}>{outcome(r)}</span> · <Cost run={r} /> ·{" "}
                    <a href={runHref(props.repo, props.number, r.id)} title={r.recordPath}>
                      Full record
                    </a>
                  </summary>
                  <RunRecord run={r} compact />
                </details>
              </li>
            ))}
          </ul>
        </details>
      </td>
    </tr>
  );
}
