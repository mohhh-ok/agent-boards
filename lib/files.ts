// File helpers shared by the commands
import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";

export function isErrorCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

// The comments on a file live apart from it, under the command's home (~/.textboard, ~/.reportboard)
export function commentsPath(home: string, path: string): string {
  return join(home, "comments", createHash("sha256").update(path).digest("hex") + ".json");
}

// Written to a temporary file and renamed over, so a reader never sees half a file and a symlink placed there is
// replaced rather than followed
export function writeFileAtomic(path: string, content: string): void {
  const tmp = `${path}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(tmp, content, { flag: "wx", mode: 0o600 });
  renameSync(tmp, path);
}
