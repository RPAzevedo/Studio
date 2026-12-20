/** @jsxImportSource hono/jsx */
import type { Skill } from "../services/skills.ts";
import type { TaskInfo } from "../services/tasks.ts";
import { Layout } from "./layout.tsx";

/** The anchor of a skill on the Skills page. */
export const skillHref = (id: string) => `/skills#skill-${encodeURIComponent(id)}`;

function TaskCard(props: { task: TaskInfo }) {
  const t = props.task;
  return (
    <article class="task" id={`task-${t.id}`}>
      <header>
        <strong>{t.title}</strong>
        <span class={`badge task-${t.status}`}>{t.status === "live" ? "live" : `planned: ${t.plannedFor ?? "later"}`}</span>
      </header>
      <p>{t.summary}</p>
      <dl class="task-facts">
        <dt>Starts from</dt>
        <dd>{t.trigger}</dd>
        <dt>Runs on</dt>
        <dd>{t.runsOn}</dd>
        <dt>Skills</dt>
        <dd>
          {t.skills.length === 0 ? (
            <span class="muted">{t.skillsNote ?? "None"}</span>
          ) : (
            <ul class="task-skills">
              {t.skills.map(({ id, skill }) =>
                skill?.problem ? (
                  <li class="skill-missing">
                    <a href={skillHref(id)}>{skill.name}</a> · can't be used: {skill.problem}
                  </li>
                ) : skill ? (
                  <li>
                    <a href={skillHref(id)}>{skill.name}</a>
                    {skill.description && <span class="muted"> · {skill.description}</span>}
                  </li>
                ) : (
                  <li class="skill-missing">
                    <code>{id}</code> · missing: no <code>skills/{id}/SKILL.md</code> in the data home
                  </li>
                ),
              )}
            </ul>
          )}
        </dd>
      </dl>

      {t.promptNote && <p class="muted">{t.promptNote}</p>}
      {t.prompts.map((p) => (
        <details class="task-fold">
          <summary>{p.title}</summary>
          <pre class="record-text">{p.text}</pre>
        </details>
      ))}

      {t.tools.length > 0 && (
        <details class="task-fold">
          <summary>Tools Claude may use</summary>
          <dl class="task-facts">
            {t.tools.map((group) => (
              <>
                <dt>{group.label}</dt>
                <dd>
                  {group.items.map((item, i) => (
                    <>
                      {i > 0 && " "}
                      <code>{item}</code>
                    </>
                  ))}
                </dd>
              </>
            ))}
          </dl>
        </details>
      )}

      <details class="task-fold">
        <summary>Settings</summary>
        {t.settingsNote && <p class="muted">{t.settingsNote}</p>}
        <dl class="task-facts">
          {t.settings.map((s) => (
            <>
              <dt>{s.label}</dt>
              <dd>
                {Array.isArray(s.value) ? (
                  <ul class="task-values">
                    {s.value.map((v) => (
                      <li>{v}</li>
                    ))}
                  </ul>
                ) : (
                  s.value
                )}
              </dd>
            </>
          ))}
        </dl>
      </details>

      {t.link && (
        <footer>
          <a href={t.link.href}>{t.link.label}</a>
        </footer>
      )}
    </article>
  );
}

export function TasksPage(props: { tasks: TaskInfo[] }) {
  return (
    <Layout title="Tasks" active="/tasks">
      <hgroup>
        <h1>Tasks</h1>
        <p>What Studio can hand to Claude, with the prompt Claude gets and the skills it uses. Settings come from your data home's config.</p>
      </hgroup>
      {props.tasks.map((t) => (
        <TaskCard task={t} />
      ))}
    </Layout>
  );
}

export function SkillsPage(props: { skills: Skill[]; usage: Map<string, string[]>; dir: string }) {
  return (
    <Layout title="Skills" active="/skills">
      <hgroup>
        <h1>Skills</h1>
        <p>
          From <code>{props.dir}</code>. Each folder holds a <code>SKILL.md</code>; list a skill under <code>skills:</code> in <code>config/pr-review.yaml</code> to use it in PR reviews.
        </p>
      </hgroup>
      {props.skills.length === 0 && (
        <p class="muted">
          No skills yet. Add a folder with a <code>SKILL.md</code> that starts with <code>name</code> and <code>description</code> between <code>---</code> lines.
        </p>
      )}
      {props.skills.map((s) => {
        const users = props.usage.get(s.id) ?? [];
        return (
          <article class="skill" id={`skill-${s.id}`}>
            <header>
              <strong>{s.name}</strong>
              {s.name !== s.id && <code class="muted"> {s.id}</code>}
            </header>
            {s.description && <p>{s.description}</p>}
            {s.problem && <p class="skill-missing">{s.problem}</p>}
            <p>
              <small class="muted">{users.length > 0 ? `Used by: ${users.join(", ")}` : "Not used by any repo"}</small>
            </p>
            {s.body && (
              <details class="task-fold">
                <summary>Full text</summary>
                <pre class="record-text">{s.body}</pre>
              </details>
            )}
          </article>
        );
      })}
    </Layout>
  );
}
