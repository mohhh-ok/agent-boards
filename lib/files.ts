// File helpers shared by the commands
import { renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";

// What a file looked like on disk, to tell whether it changed since; null when it is not there
export type DiskStamp = { mtimeMs: number; size: number } | null;

export function stampOf(path: string): DiskStamp {
  try {
    const stat = statSync(path);
    return { mtimeMs: stat.mtimeMs, size: stat.size };
  } catch {
    return null;
  }
}

export function sameStamp(a: DiskStamp, b: DiskStamp): boolean {
  return a?.mtimeMs === b?.mtimeMs && a?.size === b?.size;
}

export function mtimeOf(path: string): number | null {
  try {
    return statSync(path).mtimeMs;
  } catch (error) {
    if (isErrorCode(error, "ENOENT")) return null;
    throw error;
  }
}

export function isErrorCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

// What is kept about a file (its comments, its change marks) lives apart from it, under the command's home
// (~/.textboard, ~/.reportboard): <home>/<folder>/<sha256 of the file's path>.json
export function recordPath(home: string, folder: string, path: string): string {
  return join(home, folder, createHash("sha256").update(path).digest("hex") + ".json");
}

export function commentsPath(home: string, path: string): string {
  return recordPath(home, "comments", path);
}

// Written to a temporary file and renamed over, so a reader never sees half a file and a symlink placed there is
// replaced rather than followed
export function writeFileAtomic(path: string, content: string): void {
  const tmp = `${path}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(tmp, content, { flag: "wx", mode: 0o600 });
  renameSync(tmp, path);
}
