/** @jsxImportSource hono/jsx */
import type { Config } from "../config/schema.ts";
import type { OpenPulls, RepoOverview } from "../services/repos.ts";
import { Layout } from "./layout.tsx";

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
          Watching {repos.length} {repos.length === 1 ? "repo" : "repos"}. PR sync arrives in phase 3 of the roadmap.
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
    <Layout title="Repos">
      <hgroup>
        <h1>Watched repos</h1>
        <p>
          From <code>{props.home}/config/pr-review.yaml</code>. Open PRs are fetched live from GitHub.
        </p>
      </hgroup>
      {props.repos.length === 0 && <p class="muted">No repos listed yet.</p>}
      {props.repos.map((r) => (
        <article class="repo" data-repo={r.repo}>
          <header>
            <a href={`https://github.com/${r.repo}`}>
              <strong>{r.repo}</strong>
            </a>
            <small class="muted">
              Skills: {r.skills.join(", ") || "none"} · Directions file: {r.directionsFile ?? "none"}
            </small>
          </header>
          <div hx-get={`/repos/${r.repo}/pulls`} hx-trigger="load" hx-swap="innerHTML">
            <p aria-busy="true">Loading open PRs…</p>
          </div>
        </article>
      ))}
    </Layout>
  );
}

/** The open-PR table for one repo. Served on its own and swapped into ReposPage by htmx. */
export function PullsFragment(props: { result: Exclude<OpenPulls, { kind: "not-watched" }> }) {
  const { result } = props;
  if (result.kind === "unavailable") return <p class="muted">{result.reason}</p>;
  if (result.kind === "error") return <p class="error">Could not load PRs: {result.reason}</p>;
  if (result.pulls.length === 0) return <p class="muted">No open PRs</p>;
  return (
    <>
      <table class="pulls">
        <thead>
          <tr>
            <th>#</th>
            <th>Title</th>
            <th>Author</th>
            <th>Base</th>
            <th>Updated</th>
          </tr>
        </thead>
        <tbody>
          {result.pulls.map((p) => (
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
                <time datetime={p.updatedAt}>{p.updatedAt.slice(0, 10)}</time>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {result.truncated && <p class="muted">Showing the {result.pulls.length} most recently updated.</p>}
    </>
  );
}
