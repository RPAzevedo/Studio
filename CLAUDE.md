# Notes for Claude

Studio is a local TypeScript web app. Read README.md first; the full design is in the architecture doc linked there.

## Rules that keep the design intact

- **Code and data never mix.** Never write to the code repo at runtime. All state goes under the data home (`STUDIO_HOME`, default `~/Data/Studio`).
- **Files are the source of truth.** Records are Markdown with YAML frontmatter. Any index or cache must be rebuildable from the files.
- **Secrets stay private.** Read them only through `src/config/secrets.ts`. Never copy them into `process.env`, logs, records or prompts.
- **One core, thin entry points.** `src/cli` and `src/server` call services; they hold no business logic.
- **UI stack.** Server-rendered Hono JSX, htmx for interactivity, Pico CSS plus `public/app.css`. No React, no bundler. Start every `.tsx` file with `/** @jsxImportSource hono/jsx */`.
- **Local only.** The server binds to 127.0.0.1 and rejects other Host headers.
- **Leave the user's data home alone.** For a throwaway or demo data home, run `studio init <path> --no-pointer`, then use `--home <path>` or `STUDIO_HOME=<path>`. Never write `~/.config/studio/home`: it decides which data home the user's own `studio serve` opens.

## Layout

- `src/config`: data home resolution, YAML config (zod schemas in `schema.ts`), secrets
- `src/core`: shared paths, version, marker file
- `src/cli`: commands (`init`, `doctor`, `config`, `serve`)
- `src/server`, `src/views`: Hono app and JSX pages
- `templates/home`: what `studio init` copies into a new data home
- `tests`: vitest; each test builds a throwaway data home in a temp folder

## Before finishing a change

Run `pnpm test` and `pnpm typecheck`.
