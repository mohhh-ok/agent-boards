// reportboard's comments, kept apart from the report: <home>/comments/<sha256 of the report's absolute path>.json.
// The window never writes the Markdown. Every window showing the same report reads and writes the same file, and every
// change is made under a per-file lock, so two windows (and `wait` noting that the AI took a send) never undo each other
// (docs/design.md "保存（lib/comments.ts）").
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { LedgerPart } from "./reportText.ts";

// Where a comment was made, for placing it again when its text is gone (lib/reportComments.ts). Texts have their
// numbers replaced by "#", so a heading or a row whose numbers changed is still the same place
export type CommentPlace = {
  heading: { level: number; text: string; occurrence: number } | null;
  kind: "heading" | "cell" | "ledger" | null;
  row?: string;
  column?: string;
  part?: LedgerPart;
};

export type StoredComment = {
  id: string;
  // The selected text and the text around it, in the report's text (lib/reportText.ts), as last placed
  quote: string;
  prefix: string;
  suffix: string;
  start: number;
  place: CommentPlace;
  // The text first selected, when the comment was moved onto its place's new text
  originalQuote?: string;
  body: string;
  created: string;
  updated: string;
  // When the comment was sent to each window name. Cleared when its text is changed
  sentTo: Record<string, string>;
};

// The last send to each window name, and when `wait` / `watch` handed it to the AI
export type Send = { id: string; at: string; receivedAt?: string };
export type CommentFile = { file: string; comments: StoredComment[]; sends: Record<string, Send> };

export class UnreadableComments extends Error {
  constructor(readonly path: string, cause: string) {
    super(`could not read the comments file ${path}: ${cause}`);
  }
}

const LOCK_RETRY_MS = 5;
const LOCK_WAIT_MS = 15_000;
// A lock left by a killed process is taken over after this long (a change takes milliseconds)
const LOCK_STALE_MS = 10_000;

export function commentsDir(home: string): string {
  return join(home, "comments");
}

export function commentsPath(home: string, reportPath: string): string {
  return join(commentsDir(home), createHash("sha256").update(reportPath).digest("hex") + ".json");
}

// Throws UnreadableComments when the file is there but is not a comments file; nothing is then written over it
export function readComments(home: string, reportPath: string): CommentFile {
  const path = commentsPath(home, reportPath);
  if (!existsSync(path)) return { file: reportPath, comments: [], sends: {} };
  let data: Partial<CommentFile>;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new UnreadableComments(path, (error as Error).message);
  }
  if (typeof data !== "object" || data === null || !Array.isArray(data.comments)) throw new UnreadableComments(path, "no comments list");
  return { file: reportPath, comments: data.comments, sends: data.sends ?? {} };
}

// Read, change and write the file under its lock. change returns what the caller gets back. With nothing left the file
// is deleted (deleting the last comment also forgets the sends: removeComment). A send with only a note to the AI and
// no comment keeps the file, so the window can show when the AI took it
export function changeComments<T>(home: string, reportPath: string, change: (data: CommentFile) => T): T {
  const path = commentsPath(home, reportPath);
  return withLock(path, () => {
    const data = readComments(home, reportPath);
    const result = change(data);
    if (data.comments.length === 0 && Object.keys(data.sends).length === 0) rmSync(path, { force: true });
    else writeComments(path, { ...data, file: reportPath });
    return result;
  });
}

export function newCommentId(): string {
  return `c-${randomUUID().replaceAll("-", "").slice(0, 12)}`;
}

function withLock<T>(path: string, change: () => T): T {
  mkdirSync(join(path, ".."), { recursive: true, mode: 0o700 });
  const lock = `${path}.lock`;
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch (error) {
      if (!isErrorCode(error, "EEXIST")) throw error;
      try {
        if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) rmSync(lock, { recursive: true, force: true });
      } catch (statError) {
        if (!isErrorCode(statError, "ENOENT")) throw statError;
      }
      if (Date.now() > deadline) throw new Error(`could not lock ${lock}`);
      Bun.sleepSync(LOCK_RETRY_MS);
    }
  }
  try {
    return change();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

function isErrorCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

// Written to a temporary file and renamed over, so a symlink placed there is replaced rather than followed
function writeComments(path: string, data: CommentFile): void {
  const tmp = `${path}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  renameSync(tmp, path);
}
