import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stringify } from "yaml";
import { pointerFilePath, readPointer } from "../config/home.ts";
import { isDataHome } from "../core/marker.ts";
import { CODE_ROOT } from "../core/paths.ts";
import { MARKER_FILE, SCHEMA_VERSION } from "../core/version.ts";

export interface InitOptions {
  /** Add missing files to a non-empty folder. */
  force?: boolean;
  pointer?: boolean;
  /** Point the pointer file here even if it names another working data home. */
  repoint?: boolean;
  git?: boolean;
  env?: NodeJS.ProcessEnv;
}

export interface InitResult {
  home: string;
  /** Set when the pointer file was written. */
  pointerFile?: string;
  /** Set when the pointer file already named another working data home and was left alone. */
  pointerKept?: string;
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
  let pointerKept: string | undefined;
  if (opts.pointer !== false) {
    const env = opts.env ?? process.env;
    const path = pointerFilePath(env);
    const current = readPointer(env);
    if (current && current !== home && isDataHome(current) && !opts.repoint) {
      // Never silently move the user off a working data home (e.g. a throwaway demo init).
      pointerKept = current;
    } else {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, `${home}\n`);
      pointerFile = path;
    }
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

  return { home, pointerFile, pointerKept, git };
}
