// reportboard's change marks: which blocks of the report differ from the version the user last cleared the marks on
// (the seen version), and in which rewrite after it each one last changed (docs/design.md "印は使う人が消すまで残す").
// Kept per report in <home>/marks/<sha256 of the report's absolute path>.json, shared by every window. Only the
// "Clear the change marks" button moves the seen version forward (clearMarks); a rendering only adds versions.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stampOf, writeFileAtomic } from "./files.ts";
import { releaseLock, tryLock } from "./lock.ts";
import { decodeEntities } from "./reportText.ts";

// hashes[i]: the text of block i; parent[i]: the block it sits in, or -1
export type ChangeBlocks = { html: string; hashes: string[]; parent: number[] };
export type MarkVersion = { n: number; at: string };
export type MarksFile = {
  file: string;
  seen: string[];
  // version[i]: the rewrite block i last changed in, 0 when it is as in the seen version
  latest: { mtimeMs: number; blocks: string[]; version: number[] } | null;
  versions: MarkVersion[];
};
export type MarksView = { list: { b: number; v: number }[]; versions: (MarkVersion & { count: number })[] };

export class UnreadableMarks extends Error {
  constructor(readonly path: string, cause: string) {
    super(`could not read the change marks file ${path}: ${cause}`);
  }
}

export function marksPath(home: string, reportPath: string): string {
  return join(home, "marks", createHash("sha256").update(reportPath).digest("hex") + ".json");
}

export function marksVersion(home: string, reportPath: string): string {
  const stamp = stampOf(marksPath(home, reportPath));
  return `${stamp?.mtimeMs ?? "-"}:${stamp?.size ?? "-"}`;
}

const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const BLOCK_TAGS = new Set(["tr", "li", "h1", "h2", "h3", "h4"]);
const TOP_BLOCK_TAGS = new Set(["p", "blockquote", "pre"]);

// The same blocks the page used to compare: p, blockquote and pre at the top of the report, table rows outside the
// header, list items and headings; nothing inside a breakdown row's details, which a closed row hides
export function changeBlocks(html: string): ChangeBlocks {
  type Open = { tag: string; block: number; ledgerBody: boolean; thead: boolean };
  const out: string[] = [];
  const stack: Open[] = [];
  const texts: string[] = [];
  const parent: number[] = [];
  const openBlocks: number[] = [];
  for (const part of html.split(/(<[^>]*>)/)) {
    if (part === "") continue;
    if (!part.startsWith("<")) {
      const text = decodeEntities(part);
      for (const b of openBlocks) texts[b] += text;
      out.push(part);
      continue;
    }
    const closing = /^<\/([a-zA-Z0-9]+)\s*>$/.exec(part);
    if (closing !== null) {
      const tag = closing[1].toLowerCase();
      const at = stack.findLastIndex((o) => o.tag === tag);
      if (at !== -1) {
        for (const open of stack.splice(at)) if (open.block !== -1) openBlocks.splice(openBlocks.indexOf(open.block), 1);
      }
      out.push(part);
      continue;
    }
    const opening = /^<([a-zA-Z0-9]+)([\s\S]*?)(\/?)>$/.exec(part);
    if (opening === null) {
      out.push(part);
      continue;
    }
    const tag = opening[1].toLowerCase();
    const attrs = opening[2];
    const inLedgerBody = stack.some((o) => o.ledgerBody);
    const inThead = stack.some((o) => o.thead);
    const isBlock = !inLedgerBody && !inThead && (BLOCK_TAGS.has(tag) || (TOP_BLOCK_TAGS.has(tag) && stack.length === 0));
    if (opening[3] === "/" || VOID_TAGS.has(tag)) {
      out.push(part);
      continue;
    }
    let block = -1;
    if (isBlock) {
      block = texts.length;
      texts.push("");
      parent.push(openBlocks.at(-1) ?? -1);
      openBlocks.push(block);
      out.push(`<${opening[1]}${attrs} data-b="${block}">`);
    } else out.push(part);
    stack.push({ tag, block, ledgerBody: /\bclass="[^"]*\bledger-body\b/.test(attrs), thead: tag === "thead" });
  }
  const hashes = texts.map((text) => createHash("sha256").update(text.replace(/\s+/g, " ").trim()).digest("hex").slice(0, 16));
  return { html: out.join(""), hashes, parent };
}

function readMarks(path: string): MarksFile | null {
  if (!existsSync(path)) return null;
  let data: Partial<MarksFile>;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new UnreadableMarks(path, (error as Error).message);
  }
  if (typeof data !== "object" || data === null || !Array.isArray(data.seen) || !Array.isArray(data.versions)) {
    throw new UnreadableMarks(path, "not a change marks file");
  }
  return data as MarksFile;
}

const LOCK_RETRY_MS = 5;
const LOCK_WAIT_MS = 15_000;
const LOCK_STALE_MS = 10_000;

function withLock<T>(path: string, change: () => T): T {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const lock = `${path}.lock`;
  const deadline = Date.now() + LOCK_WAIT_MS;
  let token = tryLock(lock, LOCK_STALE_MS);
  while (token === null) {
    if (Date.now() > deadline) throw new Error(`could not lock ${lock}`);
    Bun.sleepSync(LOCK_RETRY_MS);
    token = tryLock(lock, LOCK_STALE_MS);
  }
  try {
    return change();
  } finally {
    releaseLock(lock, token);
  }
}

function counts(hashes: string[]): Map<string, number> {
  const left = new Map<string, number>();
  for (const h of hashes) left.set(h, (left.get(h) ?? 0) + 1);
  return left;
}

function sameBlocks(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const left = counts(a);
  for (const h of b) {
    const n = left.get(h) ?? 0;
    if (n === 0) return false;
    left.set(h, n - 1);
  }
  return true;
}

// The version of each block. A text that is in the latest version keeps the version it had there, the k-th block with
// a text taking what the k-th had, so of two blocks with the same text the one the user read stays read. Else 0 when
// the text is left in the seen version (changed back), else n
function versionsOf(hashes: string[], data: MarksFile, n: number): number[] {
  const seenLeft = counts(data.seen);
  const latestLeft = new Map<string, number[]>();
  if (data.latest !== null) {
    data.latest.blocks.forEach((h, i) => {
      const v = data.latest!.version[i];
      latestLeft.set(h, [...(latestLeft.get(h) ?? []), v]);
      if (v === 0) seenLeft.set(h, (seenLeft.get(h) ?? 0) - 1);
    });
  }
  return hashes.map((h) => {
    const carried = latestLeft.get(h)?.shift();
    if (carried !== undefined) return carried;
    const seen = seenLeft.get(h) ?? 0;
    if (seen > 0) {
      seenLeft.set(h, seen - 1);
      return 0;
    }
    return n;
  });
}

// Only the innermost changed block is marked: a list item whose nested item changed has changed text too
function view(blocks: ChangeBlocks, version: number[], versions: MarkVersion[]): MarksView {
  const hasChangedChild = new Set<number>();
  version.forEach((v, i) => {
    if (v > 0 && blocks.parent[i] !== -1) for (let p = blocks.parent[i]; p !== -1; p = blocks.parent[p]) hasChangedChild.add(p);
  });
  const list = version.flatMap((v, b) => (v > 0 && !hasChangedChild.has(b) ? [{ b, v }] : []));
  return { list, versions: versions.map((ver) => ({ ...ver, count: list.filter((m) => m.v === ver.n).length })) };
}

// On every rendering: the first one makes the seen version; a rendering whose blocks differ from the latest version
// adds a version, unless another window already recorded a newer file. Throws UnreadableMarks, writing nothing
export function recordMarks(params: { home: string; reportPath: string; blocks: ChangeBlocks; mtimeMs: number }): MarksView {
  const { home, reportPath, blocks, mtimeMs } = params;
  const path = marksPath(home, reportPath);
  return withLock(path, () => {
    const data = readMarks(path);
    if (data === null) {
      writeMarks(path, { file: reportPath, seen: blocks.hashes, latest: null, versions: [] });
      return view(blocks, blocks.hashes.map(() => 0), []);
    }
    const base = data.latest?.blocks ?? data.seen;
    if (sameBlocks(base, blocks.hashes)) {
      const version = data.latest === null ? blocks.hashes.map(() => 0) : versionsOf(blocks.hashes, data, 0);
      return view(blocks, version, data.versions);
    }
    // Shown until the next poll brings the newer file: its new text goes under the latest version, nothing is written
    if (data.latest !== null && mtimeMs < data.latest.mtimeMs) return view(blocks, versionsOf(blocks.hashes, data, data.versions.length), data.versions);
    const n = data.versions.length + 1;
    const version = versionsOf(blocks.hashes, data, n);
    const versions = [...data.versions, { n, at: new Date(mtimeMs).toISOString() }];
    writeMarks(path, { ...data, file: reportPath, latest: { mtimeMs, blocks: blocks.hashes, version }, versions });
    return view(blocks, version, versions);
  });
}

// "Clear the change marks": the blocks on screen become the seen version
export function clearMarks(params: { home: string; reportPath: string; blocks: ChangeBlocks }): MarksView {
  const { home, reportPath, blocks } = params;
  const path = marksPath(home, reportPath);
  return withLock(path, () => {
    readMarks(path);
    writeMarks(path, { file: reportPath, seen: blocks.hashes, latest: null, versions: [] });
    return view(blocks, blocks.hashes.map(() => 0), []);
  });
}

export class MarksMoved extends Error {}

// "Read" on one mark: block b's text is added to the seen version, and so is the text of each block around it that
// was marked only because b changed inside it. The other marks and the version numbers stay. Throws MarksMoved when the
// window's rendering is not the latest version recorded (the page is about to get a newer one)
export function readMark(params: { home: string; reportPath: string; blocks: ChangeBlocks; b: number }): MarksView & { undo: MarkUndo } {
  const { home, reportPath, blocks, b } = params;
  const path = marksPath(home, reportPath);
  return withLock(path, () => {
    const data = readMarks(path);
    if (data === null || data.latest === null || !sameBlocks(data.latest.blocks, blocks.hashes)) throw new MarksMoved();
    const version = versionsOf(blocks.hashes, data, 0);
    const seen = [...data.seen];
    const read = (i: number) => {
      if (version[i] === 0) return;
      seen.push(blocks.hashes[i]);
      version[i] = 0;
    };
    const undone: MarkUndo = [];
    const readOne = (i: number) => {
      if (version[i] !== 0) undone.push({ i, v: version[i], h: blocks.hashes[i] });
      read(i);
    };
    readOne(b);
    const inside = (i: number, outer: number) => {
      for (let p = blocks.parent[i]; p !== -1; p = blocks.parent[p]) if (p === outer) return true;
      return false;
    };
    for (let p = blocks.parent[b]; p !== -1; p = blocks.parent[p]) {
      if (!version.some((v, i) => v > 0 && inside(i, p))) readOne(p);
    }
    writeMarks(path, { ...data, file: reportPath, seen, latest: { ...data.latest, blocks: blocks.hashes, version } });
    return { ...view(blocks, version, data.versions), undo: undone };
  });
}

// What one "Read" changed, so it can be taken back: each block read, the version it had and its text
export type MarkUndo = { i: number; v: number; h: string }[];

// Taking back a "Read": the marks come back as they were. Throws MarksMoved when the report was rewritten since, or
// the blocks were read again or cleared (their text is no longer in the seen version)
export function unreadMark(params: { home: string; reportPath: string; blocks: ChangeBlocks; undo: MarkUndo }): MarksView {
  const { home, reportPath, blocks, undo } = params;
  const path = marksPath(home, reportPath);
  return withLock(path, () => {
    const data = readMarks(path);
    if (data === null || data.latest === null || !sameBlocks(data.latest.blocks, blocks.hashes)) throw new MarksMoved();
    const version = versionsOf(blocks.hashes, data, 0);
    const seen = [...data.seen];
    for (const { i, v, h } of undo) {
      const at = seen.lastIndexOf(h);
      if (!Number.isInteger(i) || blocks.hashes[i] !== h || version[i] !== 0 || !Number.isInteger(v) || v < 1 || v > data.versions.length || at === -1) {
        throw new MarksMoved();
      }
      seen.splice(at, 1);
      version[i] = v;
    }
    writeMarks(path, { ...data, file: reportPath, seen, latest: { ...data.latest, blocks: blocks.hashes, version } });
    return view(blocks, version, data.versions);
  });
}

function writeMarks(path: string, data: MarksFile): void {
  writeFileAtomic(path, JSON.stringify(data) + "\n");
}
