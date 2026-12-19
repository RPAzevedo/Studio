# Studio

A local web app that keeps its data in Markdown files, its settings in YAML and its secrets in `.env`, and uses Claude to review pull requests. It grows by adding connectors and skills.

Architecture: [Studio architecture](https://claude.ai/artifact/ACgA9USw6Yd6cS8YqhNFqQ)

## Two folders

| Folder | What lives there |
| --- | --- |
| `~/Code/Apps/Studio` | This repo: code, templates, defaults. Nothing is written here at runtime. |
| `~/Data/Studio` | Your data home: `config/*.yaml`, `.env`, `skills/`, `data/` records, `runs/`, caches. It has its own git repo. |

Studio finds the data home from `--home`, then `STUDIO_HOME`, then `~/.config/studio/home`, then `~/Data/Studio`.

## Getting started

Node.js and pnpm versions are pinned in `.tool-versions` for [asdf](https://asdf-vm.com).

```sh
cd ~/Code/Apps/Studio
asdf plugin add nodejs   # once per machine
asdf plugin add pnpm     # once per machine
asdf install             # installs the versions in .tool-versions
pnpm install
ln -s "$PWD/bin/studio" ~/.local/bin/studio     # optional: any folder on your PATH

studio init ~/Data/Studio      # creates the data home, its git repo and the pointer file
open -e ~/Data/Studio/.env     # add ANTHROPIC_API_KEY and GITHUB_TOKEN (or see "GitHub token" below)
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
| `studio init [path]` | Creates a data home from `templates/home`. `--force` adds missing files without overwriting. |
| `studio doctor` | Checks the data home, config, `.env` permissions, git safety, API keys and each watched repo. `--offline` skips network checks. |
| `studio config` | Prints the merged configuration (never secrets). |
| `studio serve` | Starts the web UI on localhost. `--port` overrides the port. The Repos page shows each watched repo's open PRs, fetched live from GitHub, with their CI status, and lets you merge (with any method the repo allows) or close each one. Merging and closing need a token with pull request and contents write access; the `gh` CLI login has it. Conflicting PRs also get **Resolve with Claude** (see below). |

## Resolve with Claude

On the Repos page, a PR with conflicts has a **Resolve with Claude** button. It:

1. Checks on GitHub that the PR is open, not from a fork, and still at the commit the page showed.
2. Fetches the branch into `<data home>/.cache/checkouts/<owner>__<name>/pr-<n>` and rebases it onto the PR's base.
3. Each time the rebase stops on a conflicting commit, runs the Claude Code CLI headless (`claude -p`) there to resolve it. Studio then continues the rebase itself. Studio puts the conflicting commit and both sides' diffs in the prompt. Claude may read and edit files outside `.git/` and run `git status`, `add` and `rm`, but nothing else: no diff, log or show (they can write to any path), rebase, commit, push or config. It ignores the PR branch's own `.claude/settings.json`, and the run fails if `.git/config` changes.
4. Checks the rebase finished, nothing is left uncommitted and no conflict markers remain, then runs the optional `verify_command`.
5. Force-pushes the rebased branch with `--force-with-lease` on the commit the page showed, so commits pushed in the meantime are never overwritten.

The row shows progress and the result. Each run is logged in `<data home>/runs/resolve-conflicts/<owner>__<name>/pr-<n>/`, including Claude's summary and cost. It needs the `claude` CLI installed and logged in (`studio doctor` checks), and a GitHub token with contents write access. Settings:

```yaml
# config/claude.yaml
cli:
  command: claude
  timeout_seconds: 900     # per Claude session, and per verify_command

# config/pr-review.yaml (under defaults, or per repo)
resolve_conflicts:
  verify_command: pnpm install && pnpm test   # nothing is pushed if it fails
```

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
