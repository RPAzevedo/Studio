/** @jsxImportSource hono/jsx */
import type { Child } from "hono/jsx";

/** The pages in the top bar. Board stays reachable at /board but is left out until PR sync fills it. */
const NAV = [
  { href: "/repos", label: "Repos" },
  { href: "/runs", label: "Runs" },
  { href: "/tasks", label: "Tasks" },
  { href: "/skills", label: "Skills" },
] as const;

export type NavPage = (typeof NAV)[number]["href"];

export function Layout(props: { title: string; active?: NavPage; children: Child }) {
  return (
    <html lang="en" data-theme="light">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{props.title} · Studio</title>
        <link rel="stylesheet" href="/vendor/pico.min.css" />
        <link rel="stylesheet" href="/public/app.css" />
        <script src="/vendor/htmx.min.js" defer></script>
        <script src="/public/app.js" defer></script>
      </head>
      <body>
        <header class="container-fluid topbar">
          <a href="/" class="brand">
            <strong>Studio</strong>
          </a>
          <nav>
            {NAV.map((n) => (
              <a href={n.href} aria-current={props.active === n.href ? "page" : undefined}>
                {n.label}
              </a>
            ))}
          </nav>
        </header>
        <main class="container-fluid">{props.children}</main>
        <div id="toast" class="toast" role="alert" hidden></div>
      </body>
    </html>
  );
}
