/** @jsxImportSource hono/jsx */
import type { Config } from "../config/schema.ts";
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

export function ReposPage(props: { config: Config; home: string }) {
  const { defaults, repos } = props.config["pr-review"];
  return (
    <Layout title="Repos">
      <hgroup>
        <h1>Watched repos</h1>
        <p>
          From <code>{props.home}/config/pr-review.yaml</code>
        </p>
      </hgroup>
      <table>
        <thead>
          <tr>
            <th>Repo</th>
            <th>Skills</th>
            <th>Directions file</th>
          </tr>
        </thead>
        <tbody>
          {repos.map((r) => (
            <tr>
              <td>
                <a href={`https://github.com/${r.repo}`}>{r.repo}</a>
              </td>
              <td>{(r.skills ?? defaults.skills ?? []).join(", ")}</td>
              <td>{r.directions_file ?? defaults.directions_file ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Layout>
  );
}
