import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Absolute path of the code root (the folder that holds package.json). */
export const CODE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Expands a leading `~` to the user's home folder and makes the path absolute. */
export function expandHome(p: string, home: string = homedir()): string {
  if (p === "~") return home;
  if (p.startsWith("~/")) return join(home, p.slice(2));
  return resolve(p);
}
