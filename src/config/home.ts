import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { expandHome } from "../core/paths.ts";

export type HomeSource = "flag" | "env" | "pointer" | "default";

export interface ResolvedHome {
  path: string;
  source: HomeSource;
}

export interface ResolveHomeOptions {
  flag?: string;
  env?: NodeJS.ProcessEnv;
  userHome?: string;
}

export const DEFAULT_HOME = "~/Data/Studio";

/** Where the pointer file lives: $XDG_CONFIG_HOME/studio/home or ~/.config/studio/home. */
export function pointerFilePath(env: NodeJS.ProcessEnv = process.env, userHome: string = homedir()): string {
  const base = env.XDG_CONFIG_HOME ? expandHome(env.XDG_CONFIG_HOME, userHome) : join(userHome, ".config");
  return join(base, "studio", "home");
}

/** The folder the pointer file names, expanded, or undefined if there is no pointer or it is empty. */
export function readPointer(env: NodeJS.ProcessEnv = process.env, userHome: string = homedir()): string | undefined {
  const pointer = pointerFilePath(env, userHome);
  if (!existsSync(pointer)) return undefined;
  const target = readFileSync(pointer, "utf8").trim();
  return target ? expandHome(target, userHome) : undefined;
}

/**
 * Finds the data home. First match wins:
 * --home flag, STUDIO_HOME, the pointer file, then ~/Data/Studio.
 */
export function resolveHome(opts: ResolveHomeOptions = {}): ResolvedHome {
  const env = opts.env ?? process.env;
  const userHome = opts.userHome ?? homedir();

  if (opts.flag) return { path: expandHome(opts.flag, userHome), source: "flag" };
  if (env.STUDIO_HOME) return { path: expandHome(env.STUDIO_HOME, userHome), source: "env" };

  const pointer = readPointer(env, userHome);
  if (pointer) return { path: pointer, source: "pointer" };

  return { path: expandHome(DEFAULT_HOME, userHome), source: "default" };
}
