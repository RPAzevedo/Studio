import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stringify } from "yaml";
import { pointerFilePath } from "../config/home.ts";
import { CODE_ROOT } from "../core/paths.ts";
import { MARKER_FILE, SCHEMA_VERSION } from "../core/version.ts";

export interface InitOptions {
  force?: boolean;
  pointer?: boolean;
  git?: boolean;
  env?: NodeJS.ProcessEnv;
}

export interface InitResult {
  home: string;
  pointerFile?: string;
  git: boolean;
}

/** Creates a data home from templates/home. Refuses to touch a non-empty folder unless forced. */
export function initHome(home: string, opts: InitOptions = {}): InitResult {
  if (existsSync(home) && readdirSync(home).length > 0 && !opts.force) {
    throw new Error(`${home} already exists and is not empty. Use --force to add missing files.`);
  }
  mkdirSync(home, { recursive: true });

  // Copy the template without overwriting anything that is already there.
  cpSync(join(CODE_ROOT, "templates", "home"), home, { recursive: true, force: false, errorOnExist: false });

  // Dotfiles are stored without the dot so tools and packagers never skip them.
  for (const [from, to] of [["env.template", ".env"], ["gitignore.template", ".gitignore"]] as const) {
    const src = join(home, from);
    if (!existsSync(src)) continue;
    if (existsSync(join(home, to))) continue;
    renameSync(src, join(home, to));
  }
  chmodSync(join(home, ".env"), 0o600);

  const markerPath = join(home, MARKER_FILE);
  if (!existsSync(markerPath)) {
    writeFileSync(markerPath, stringify({ schema_version: SCHEMA_VERSION, created: new Date().toISOString() }));
  }

  let pointerFile: string | undefined;
  if (opts.pointer !== false) {
    pointerFile = pointerFilePath(opts.env ?? process.env);
    mkdirSync(dirname(pointerFile), { recursive: true });
    writeFileSync(pointerFile, `${home}\n`);
  }

  let git = false;
  if (opts.git !== false && !existsSync(join(home, ".git"))) {
    try {
      execFileSync("git", ["init", "-q"], { cwd: home, stdio: "ignore" });
      git = true;
    } catch {
      git = false;
    }
  }

  return { home, pointerFile, git };
}
