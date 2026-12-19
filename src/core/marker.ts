import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { MARKER_FILE } from "./version.ts";

export interface Marker {
  schema_version: number;
  created?: string;
}

/** Reads <home>/studio.yaml, or returns undefined if this is not a Studio data home. */
export function readMarker(home: string): Marker | undefined {
  const path = join(home, MARKER_FILE);
  if (!existsSync(path)) return undefined;
  const value = parse(readFileSync(path, "utf8")) as Partial<Marker> | null;
  if (!value || typeof value.schema_version !== "number") return undefined;
  return value as Marker;
}
