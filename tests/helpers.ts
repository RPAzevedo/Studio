import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initHome } from "../src/cli/init.ts";
import type { CommandRunner } from "../src/config/secrets.ts";
import { parseDocument } from "yaml";

export const tmp = () => mkdtempSync(join(tmpdir(), "studio-test-"));

/** A fresh data home from the template, in a throwaway folder. */
export const newHome = () => {
  const home = join(tmp(), "Studio");
  initHome(home, { env: { XDG_CONFIG_HOME: tmp() } });
  return home;
};

/** Adds repos to the data home's config/pr-review.yaml. */
export const watch = (home: string, repos: string[]) => {
  const path = join(home, "config", "pr-review.yaml");
  const doc = parseDocument(readFileSync(path, "utf8"));
  doc.setIn(["repos"], repos.map((repo) => ({ repo, directions_file: "CLAUDE.md" })));
  writeFileSync(path, doc.toString());
};

/** Headers that pass the server's Host check. */
export const LOCAL = { host: "127.0.0.1:4800" };

/** Stands in for `gh auth token`: prints the token, or fails with the error. Records each call. */
export const fakeGh = (token: string | Error) => {
  const calls: string[][] = [];
  const run: CommandRunner = async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (token instanceof Error) throw token;
    return `${token}\n`;
  };
  return { run, calls };
};
