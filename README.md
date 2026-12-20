# Studio

A local web app that keeps its data in Markdown files, its settings in YAML and its secrets in `.env`, and uses Claude to review pull requests. It grows by adding connectors and skills.

Architecture: [Studio architecture](https://claude.ai/artifact/ACgA9USw6Yd6cS8YqhNFqQ)

## Two folders

| Folder | What lives there |
| --- | --- |
| `~/Code/Apps/Studio` | This repo: code, templates, defaults. Nothing is written here at runtime. |
| `~/Data/Studio` | Your data home: `config/*.yaml`, `.env`, `skills/`, `data/` records, `runs/`, caches. It has its own git repo. |

Studio finds the data home from `--home`, then `STUDIO_HOME`, then `~/.config/studio/home`, then `~/Data/Studio`.

## Prerequisites

- **macOS or Linux** with `git`.
- **Node.js 22.12 or later and pnpm 10.** The exact versions are pinned in `.tool-versions` for [asdf](https://asdf-vm.com), which is the recommended setup. `nvm use` (via `.nvmrc`) or any other install works too; see [pnpm.io/installation](https://pnpm.io/installation) for pnpm.
- **An Anthropic API key** from [console.anthropic.com/settings/keys](https://console.anthropic.com/settings/keys).
- **GitHub access**, either way:
  - the [gh CLI](https://cli.github.com), logged in with `gh auth login` (recommended: the token stays in the macOS keychain), or
  - a [fine-grained token](https://github.com/settings/personal-access-tokens) for the repos you want reviewed, with read access to Contents, Metadata, Pull requests and Commit statuses. Merging and closing PRs from Studio also needs write access to Contents and Pull requests.

## Getting started

```sh
cd ~/Code/Apps/Studio
asdf plugin add nodejs   # once per machine (skip if you don't use asdf)
asdf plugin add pnpm     # once per machine
asdf install             # installs the versions in .tool-versions
pnpm install
mkdir -p ~/.local/bin && ln -s "$PWD/bin/studio" ~/.local/bin/studio   # optional; ~/.local/bin must be on your PATH

studio init ~/Data/Studio      # creates the data home, its git repo and the pointer file
open -e ~/Data/Studio/.env     # add ANTHROPIC_API_KEY and GITHUB_TOKEN (or see "GitHub token" below)
open -e ~/Data/Studio/config/pr-review.yaml   # list the repos to review under repos:
studio doctor                  # checks config, secrets, Claude and GitHub access
studio serve                   # http://127.0.0.1:4800
```

Without the symlink, run commands as `pnpm studio <command>`.

`bin/studio` puts the asdf shims on `PATH` and sets `ASDF_NODEJS_VERSION` from `.tool-versions`. So cron, which has a minimal `PATH` and runs from your home folder, uses the same Node as your shell. To upgrade Node, change `.tool-versions` and run `asdf install`.

## GitHub token

By default Studio reads `GITHUB_TOKEN` from the data home's `.env`. To use your `gh` CLI login instead, so the token stays in the macOS keychain, set this in `<data home>/config/connectors.yaml`:

```yaml
github:
  token_from: gh   # runs `gh auth token --hostname <host from api_url>` when a token is needed
```

`studio doctor` shows which source it used. Studio never reads tokens from shell variables such as those in `~/.zshrc`.

## Commands

| Command | What it does |
| --- | --- |
| `studio init [path]` | Creates a data home from `templates/home`. Writes the pointer file `~/.config/studio/home`, unless it already names another working data home (`--no-pointer` skips it). `--force` adds missing files without overwriting them. `--repoint` points the pointer file here even if it names another data home. |
| `studio doctor` | Checks the data home, config, `.env` permissions, git safety, API keys and each watched repo. `--offline` skips network checks. |
| `studio config` | Prints the merged configuration (never secrets). |
| `studio serve` | Starts the web UI on localhost. `--port` overrides the port. The Repos page shows each watched repo's open PRs, fetched live from GitHub, with their CI status, and lets you merge (with any method the repo allows) or close each one. A **Merged & closed** tab per repo shows its 20 most recently closed PRs instead. Under each PR, a folded list shows its Resolve with Claude runs; each run unfolds into its full record. Merging and closing need a token with pull request and contents write access; the `gh` CLI login has it. Conflicting PRs also get **Resolve with Claude** (see below). The **Tasks** and **Skills** pages show what Studio can hand to Claude (see below). |

## Resolve with Claude

On the Repos page, a PR with conflicts has a **Resolve with Claude** button. It:

1. Checks on GitHub that the PR is open, not from a fork, and still at the commit the page showed.
2. Fetches the branch into `<data home>/.cache/checkouts/<owner>__<name>/pr-<n>` and rebases it onto the PR's base.
3. Each time the rebase stops on a conflicting commit, runs the Claude Code CLI headless (`claude -p`) there to resolve it, with the conflicting commit and both sides' diffs in the prompt. Studio then continues the rebase itself.
   - Claude's session has only the Read, Edit, Write, Glob, Grep and Bash tools. Bash may run only `git status`, `add` and `rm`; any other command is refused. That rules out diff, log and show (they can write to any path), rebase, commit, push and config.
   - The session ignores your own and the PR branch's Claude Code settings, CLAUDE.md, skills, plugins, hooks and MCP servers (`--restricted --safe-mode --strict-mcp-config`). File tools stay inside the checkout and outside `.git/`.
   - Each session is capped (`--max-budget-usd`) by what is left of `claude.budgets.per_run_usd` for this run and `per_day_usd` across today's runs. A session's budget is reserved while it runs, and the reservation is kept in its run record, so concurrent runs can't spend the same money and a session cut off by a restart still counts. A session that ends without reporting its cost (for example, a timeout) counts as having spent all of it. The run stops when either limit is used up.
4. Checks the rebase finished, nothing is left uncommitted (including new files Claude didn't stage), no conflict markers remain and `.git/config` is unchanged. Then it runs the optional `verify_command` and checks again that it left the commit, tracked files and `.git/config` alone.
5. Force-pushes the rebased branch with `--force-with-lease` on the commit the page showed, so commits pushed in the meantime are never overwritten.

The row shows progress and the result. Each run is logged in `<data home>/runs/resolve-conflicts/<owner>__<name>/pr-<n>/`, including Claude's summary and cost. The **Runs** page lists every run, newest first, with today's Claude spend. Each run has its own page with the step log, Claude's summary for each conflicting commit, and the verify_command output. It needs the `claude` CLI installed and logged in (`studio doctor` checks both), and a GitHub token with contents write access. Settings:

```yaml
# config/claude.yaml
cli:
  command: claude
  timeout_seconds: 900     # per Claude session, and per verify_command
budgets:
  per_run_usd: 0.50        # across all Claude sessions of one resolve run
  per_day_usd: 5.00        # across today's resolve runs

# config/pr-review.yaml (under defaults, or per repo)
resolve_conflicts:
  verify_command: pnpm install && pnpm test   # nothing is pushed if it fails
  # It runs the repo's own code with your user's access, so set it only for repos you trust.
```

## Tasks and skills

The **Tasks** page lists each job Studio can give Claude, live or planned: what starts it, what it runs on, the skills it uses, the exact prompt Claude gets (with placeholders for what Studio fills in), the tools Claude may use and the settings from your config. A skill that `pr-review.yaml` names is flagged when `<data home>/skills/` lacks it, or when it can't be used (no `SKILL.md`, no frontmatter or description, or a broken symlink).

The **Skills** page lists every folder in `<data home>/skills/` with its `SKILL.md` name, description and full text, and which repos use it. To add a skill, create `skills/<id>/SKILL.md` starting with `name` and `description` in YAML frontmatter, then list `<id>` under `skills:` in `config/pr-review.yaml`.

## Development

```sh
pnpm dev         # server with reload
pnpm test        # vitest
pnpm typecheck   # tsc --noEmit
```

Configuration layers, lowest to highest: `config/defaults.yaml`, `<data home>/config/*.yaml`, then environment variables such as `STUDIO__APP__SERVER__PORT=4801`.

## Roadmap

1. **Foundations** (this commit): data home resolution, config and secrets, `init`, `doctor`, the web shell.
2. Markdown store: records, schemas, atomic writes, locks, index.
3. GitHub connector, PR sync and the board.
4. Claude reviews, skills, backfill test mode.
5. Posting reviews to GitHub.
