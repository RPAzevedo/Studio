import { join } from "node:path";
import { DEFAULT_HOME, pointerFilePath, type ResolvedHome } from "../config/home.ts";
import { checkHome } from "../core/marker.ts";
import { MARKER_FILE } from "../core/version.ts";
import { shellQuote } from "./shell-quote.ts";

/** Returns the home path, or throws an error that says what is wrong, where the path came from and how to fix it. */
export function requireHome(resolved: ResolvedHome, env: NodeJS.ProcessEnv = process.env): string {
  const state = checkHome(resolved.path);
  if (state === "ok") return resolved.path;

  // The folder is the right one; only its marker is broken. Don't steer the user away from it.
  if (state === "invalid-marker") {
    throw new Error(`${join(resolved.path, MARKER_FILE)} could not be read (bad YAML or no schema_version). Fix it.`);
  }

  const base = `${resolved.path} is not a Studio data home (${state === "missing-folder" ? "folder not found" : `no ${MARKER_FILE}`})`;
  const init = `studio init ${state === "missing-marker" ? "--force " : ""}${shellQuote(resolved.path)}`;
  switch (resolved.source) {
    case "pointer":
      throw new Error(
        `${base}. The path comes from the pointer file ${pointerFilePath(env)}.\n` +
          (state === "missing-marker"
            ? `If that folder is your data home, run: ${init}\nOtherwise edit`
            : "Edit") +
          ` that file, or delete it to use ${DEFAULT_HOME}. Or set STUDIO_HOME, or pass --home.`,
      );
    case "env":
      throw new Error(`${base}. The path comes from STUDIO_HOME. Fix it, or run: ${init}`);
    default:
      throw new Error(`${base}. Run: ${init}`);
  }
}
