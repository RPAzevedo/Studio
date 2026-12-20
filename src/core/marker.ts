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

export type HomeState = "ok" | "missing-folder" | "missing-marker" | "invalid-marker";

/** Says whether a folder is a working data home, and if not, why. */
export function checkHome(home: string): HomeState {
  if (!existsSync(home)) return "missing-folder";
  if (!existsSync(join(home, MARKER_FILE))) return "missing-marker";
  try {
    return readMarker(home) ? "ok" : "invalid-marker";
  } catch {
    return "invalid-marker";
  }
}

/** True if the folder has a readable marker. A missing or unparseable studio.yaml means it is not a working home. */
export function isDataHome(home: string): boolean {
  return checkHome(home) === "ok";
}
