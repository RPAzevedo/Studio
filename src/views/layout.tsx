/** @jsxImportSource hono/jsx */
import type { Child } from "hono/jsx";

export function Layout(props: { title: string; children: Child }) {
  return (
    <html lang="en" data-theme="light">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{props.title} · Studio</title>
        <link rel="stylesheet" href="/vendor/pico.min.css" />
        <link rel="stylesheet" href="/public/app.css" />
        <script src="/vendor/htmx.min.js" defer></script>
      </head>
      <body>
        <header class="container-fluid topbar">
          <strong>Studio</strong>
          <nav>
            <a href="/">Board</a>
            <a href="/repos">Repos</a>
            <a href="/runs">Runs</a>
            <a href="/tasks">Tasks</a>
            <a href="/skills">Skills</a>
          </nav>
        </header>
        <main class="container-fluid">{props.children}</main>
      </body>
    </html>
  );
}
