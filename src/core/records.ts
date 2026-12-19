/** Markdown records with YAML frontmatter: the files that are Studio's source of truth. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parse, stringify } from "yaml";

export interface MarkdownRecord<T> {
  data: T;
  body: string;
}

/** Writes a record atomically (temp file, then rename), so readers never see half a file. */
export function writeRecord<T extends object>(path: string, record: MarkdownRecord<T>): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `---\n${stringify(record.data)}---\n\n${record.body.trimEnd()}\n`);
  renameSync(tmp, path);
}

/** Reads a record, or undefined when the file is missing or has no frontmatter. */
export function readRecord<T>(path: string): MarkdownRecord<T> | undefined {
  if (!existsSync(path)) return undefined;
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(readFileSync(path, "utf8"));
  if (!match) return undefined;
  return { data: parse(match[1] ?? "") as T, body: (match[2] ?? "").replace(/^\n/, "") };
}
