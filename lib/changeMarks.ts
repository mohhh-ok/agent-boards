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

// hashes[i]: the text of block i; texts[i]: that text as shown to the user, with cells and lines kept apart;
// parent[i]: the block it sits in, or -1
export type ChangeBlocks = { html: string; hashes: string[]; texts: string[]; parent: number[] };
export type MarkVersion = { n: number; at: string };
// The text a marked block had in the seen version; null when it was not there. A file written before the texts were
// kept has no texts and no before: the earlier text is then unknown (left out)
export type Before = Record<string, string | null>;
export type MarksFile = {
  file: string;
  seen: string[];
  // In the order of latest.blocks, or of seen while latest is null
  texts?: string[];
  // version[i]: the rewrite block i last changed in, 0 when it is as in the seen version
  latest: { mtimeMs: number; blocks: string[]; version: number[]; before?: Before } | null;
  versions: MarkVersion[];
};
// now: the block's shown text, given with an earlier text so the page can show what changed in it
export type MarkEntry = { b: number; v: number; before?: string | null; now?: string };
export type MarksView = { list: MarkEntry[]; versions: (MarkVersion & { count: number })[] };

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
  const shown: string[] = [];
  const parent: number[] = [];
  const openBlocks: number[] = [];
  const addShown = (text: string) => {
    for (const b of openBlocks) shown[b] += text;
  };
  for (const part of html.split(/(<[^>]*>)/)) {
    if (part === "") continue;
    if (!part.startsWith("<")) {
      const text = decodeEntities(part);
      for (const b of openBlocks) texts[b] += text;
      addShown(stack.some((o) => o.tag === "pre") ? text : text.replace(/\s+/g, " "));
      out.push(part);
      continue;
    }
    const closing = /^<\/([a-zA-Z0-9]+)\s*>$/.exec(part);
    if (closing !== null) {
      const tag = closing[1].toLowerCase();
      if (tag === "td" || tag === "th") addShown(CELL);
      else if (LINE_END_TAGS.has(tag)) addShown("\n");
      const at = stack.findLastIndex((o) => o.tag === tag);
      if (at !== -1) {
        for (const open of stack.splice(at)) if (open.block !== -1) openBlocks.splice(openBlocks.indexOf(open.block), 1);
      }
      out.push(part);
      continue;
    }
    if (/^<br\b/i.test(part)) addShown("\n");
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
      shown.push("");
      parent.push(openBlocks.at(-1) ?? -1);
      openBlocks.push(block);
      out.push(`<${opening[1]}${attrs} data-b="${block}">`);
    } else out.push(part);
    stack.push({ tag, block, ledgerBody: /\bclass="[^"]*\bledger-body\b/.test(attrs), thead: tag === "thead" });
  }
  const hashes = texts.map((text) => createHash("sha256").update(text.replace(/\s+/g, " ").trim()).digest("hex").slice(0, 16));
  return { html: out.join(""), hashes, texts: shown.map(tidyShown), parent };
}

const CELL = "\u0001";
const LINE_END_TAGS = new Set(["p", "div", "li", "blockquote", "pre", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "dt", "dd"]);

// Cells joined by " │ " and one line per paragraph, so a table row does not read as one run-on word
function tidyShown(text: string): string {
  return text
    .split("\n")
    .map((line) =>
      !line.includes(CELL)
        ? line.replace(/^ (?! )/, "").trimEnd()
        : line
        .split(CELL)
        .map((cell) => cell.trim())
        // The last is what follows the last cell's end; an empty cell elsewhere keeps its column
        .filter((cell, i, cells) => cell !== "" || i < cells.length - 1)
        .join(" │ "),
    )
    .filter((line) => line.trim() !== "")
    .join("\n");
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

// The blocks of the last recorded version (latest, else seen) and the version each had there
function lastRecorded(data: MarksFile): { blocks: string[]; version: number[] } {
  if (data.latest !== null) return { blocks: data.latest.blocks, version: data.latest.version };
  return { blocks: data.seen, version: data.seen.map(() => 0) };
}

// The version of each block, and match[j]: the block of the last recorded version block j stands for, or -1 when it is
// new (correspond). A block standing for one with its text keeps that one's version, so of two blocks with the same text
// the one the user read stays read and a copy put in is the one marked. Else 0 when the text is left in the seen version
// (changed back), else n
function versionsOf(hashes: string[], data: MarksFile, n: number): { version: number[]; match: number[] } {
  const old = lastRecorded(data);
  const match = correspond(old.blocks, hashes);
  const seenLeft = counts(data.seen);
  old.blocks.forEach((h, i) => {
    if (old.version[i] === 0) seenLeft.set(h, (seenLeft.get(h) ?? 0) - 1);
  });
  const version = hashes.map((h, j) => {
    const i = match[j];
    if (i !== -1 && old.blocks[i] === h) return old.version[i];
    const seen = seenLeft.get(h) ?? 0;
    if (seen > 0) {
      seenLeft.set(h, seen - 1);
      return 0;
    }
    return n;
  });
  return { version, match };
}

const ALIGN_MAX_CELLS = 4_000_000;

// match[j]: the block of old that block j of now is the same block as, or -1. The longest common run of texts between
// the common head and tail; past ALIGN_MAX_CELLS the middle is left to the pairing in order (beforesOf)
function align(old: string[], now: string[]): number[] {
  const match = now.map(() => -1);
  let head = 0;
  while (head < old.length && head < now.length && old[head] === now[head]) match[head] = head++;
  let tail = 0;
  while (tail < old.length - head && tail < now.length - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) {
    match[now.length - 1 - tail] = old.length - 1 - tail;
    tail++;
  }
  const rows = old.length - head - tail;
  const cols = now.length - head - tail;
  if (rows === 0 || cols === 0 || rows * cols > ALIGN_MAX_CELLS) return match;
  const width = cols + 1;
  const lcs = new Uint16Array((rows + 1) * width);
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = cols - 1; j >= 0; j--) {
      lcs[i * width + j] = old[head + i] === now[head + j] ? lcs[(i + 1) * width + j + 1] + 1 : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
    }
  }
  for (let i = 0, j = 0; i < rows && j < cols; ) {
    if (old[head + i] === now[head + j]) {
      match[head + j] = head + i;
      i++;
      j++;
    } else if (lcs[(i + 1) * width + j] >= lcs[i * width + j + 1]) i++;
    else j++;
  }
  return match;
}

// match[j]: the block of old that block j of now stands for, or -1 when it is new. A block that is the same as one of
// old stands for it (align); a block moved stands for one with its text; a block rewritten stands for the one it is in
// place of, in order between the blocks that stayed
function correspond(old: string[], now: string[]): number[] {
  const match = align(old, now);
  const used = new Set(match.filter((i) => i !== -1));
  const anchors = new Set<number>();
  match.forEach((i, j) => {
    if (i !== -1) anchors.add(j);
  });
  const moved = new Map<string, number[]>();
  old.forEach((h, i) => {
    if (!used.has(i)) moved.set(h, [...(moved.get(h) ?? []), i]);
  });
  now.forEach((h, j) => {
    if (match[j] !== -1) return;
    const i = moved.get(h)?.shift();
    if (i === undefined) return;
    match[j] = i;
    used.add(i);
  });
  let lastOld = -1;
  let gap: number[] = [];
  const pairGap = (untilOld: number) => {
    const olds: number[] = [];
    for (let i = lastOld + 1; i < untilOld; i++) if (!used.has(i)) olds.push(i);
    gap.forEach((j, k) => {
      if (k < olds.length) match[j] = olds[k];
    });
    gap = [];
  };
  now.forEach((_, j) => {
    if (anchors.has(j)) {
      pairGap(match[j]);
      lastOld = match[j];
    } else if (match[j] === -1) gap.push(j);
  });
  pairGap(old.length);
  return match;
}

// The earlier text of each marked block: what the block it stands for (match, from versionsOf) had in the seen
// version, null when it is new. dropRead: a block read since has its earlier text in texts, not in the before kept for
// taking the read back
function beforesOf(version: number[], match: number[], data: MarksFile, dropRead: boolean): Before {
  const old = lastRecorded(data);
  const oldBefore = data.latest?.before ?? {};
  const oldTexts = data.texts?.length === old.blocks.length ? data.texts : null;
  const beforeOf = (i: number): string | null | undefined => {
    if (Object.hasOwn(oldBefore, String(i)) && (old.version[i] > 0 || !dropRead)) return oldBefore[String(i)];
    return old.version[i] === 0 ? oldTexts?.[i] : undefined;
  };
  const before: Before = {};
  version.forEach((v, j) => {
    if (v === 0) return;
    const text = match[j] === -1 ? null : beforeOf(match[j]);
    if (text !== undefined) before[String(j)] = text;
  });
  return before;
}

function entryOf(b: number, v: number, before: Before, blocks: ChangeBlocks): MarkEntry {
  if (!Object.hasOwn(before, String(b))) return { b, v };
  const text = before[String(b)];
  return text === null ? { b, v, before: null } : { b, v, before: text, now: blocks.texts[b] };
}

// Only the innermost changed block is marked: a list item whose nested item changed has changed text too
function view(blocks: ChangeBlocks, version: number[], versions: MarkVersion[], before: Before = {}): MarksView {
  const hasChangedChild = new Set<number>();
  version.forEach((v, i) => {
    if (v > 0 && blocks.parent[i] !== -1) for (let p = blocks.parent[i]; p !== -1; p = blocks.parent[p]) hasChangedChild.add(p);
  });
  const list = version.flatMap((v, b): MarkEntry[] =>
    v > 0 && !hasChangedChild.has(b) ? [entryOf(b, v, before, blocks)] : [],
  );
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
      writeMarks(path, { file: reportPath, seen: blocks.hashes, texts: blocks.texts, latest: null, versions: [] });
      return view(blocks, blocks.hashes.map(() => 0), []);
    }
    const base = data.latest?.blocks ?? data.seen;
    if (sameBlocks(base, blocks.hashes)) {
      if (data.latest === null) return view(blocks, blocks.hashes.map(() => 0), data.versions);
      const { version, match } = versionsOf(blocks.hashes, data, 0);
      return view(blocks, version, data.versions, beforesOf(version, match, data, false));
    }
    // Shown until the next poll brings the newer file: its new text goes under the latest version, nothing is written
    if (data.latest !== null && mtimeMs < data.latest.mtimeMs) {
      const { version, match } = versionsOf(blocks.hashes, data, data.versions.length);
      return view(blocks, version, data.versions, beforesOf(version, match, data, true));
    }
    const n = data.versions.length + 1;
    const { version, match } = versionsOf(blocks.hashes, data, n);
    const before = beforesOf(version, match, data, true);
    const versions = [...data.versions, { n, at: new Date(mtimeMs).toISOString() }];
    writeMarks(path, { ...data, file: reportPath, texts: blocks.texts, latest: { mtimeMs, blocks: blocks.hashes, version, before }, versions });
    return view(blocks, version, versions, before);
  });
}

// "Clear the change marks": the blocks on screen become the seen version
export function clearMarks(params: { home: string; reportPath: string; blocks: ChangeBlocks }): MarksView {
  const { home, reportPath, blocks } = params;
  const path = marksPath(home, reportPath);
  return withLock(path, () => {
    readMarks(path);
    writeMarks(path, { file: reportPath, seen: blocks.hashes, texts: blocks.texts, latest: null, versions: [] });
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
    const { version, match } = versionsOf(blocks.hashes, data, 0);
    // Kept for the read blocks too, so "Undo" brings their earlier text back with the mark
    const before = beforesOf(version, match, data, false);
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
    writeMarks(path, { ...data, file: reportPath, seen, texts: blocks.texts, latest: { ...data.latest, blocks: blocks.hashes, version, before } });
    return { ...view(blocks, version, data.versions, before), undo: undone };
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
    const { version, match } = versionsOf(blocks.hashes, data, 0);
    const seen = [...data.seen];
    for (const { i, v, h } of undo) {
      const at = seen.lastIndexOf(h);
      if (!Number.isInteger(i) || blocks.hashes[i] !== h || version[i] !== 0 || !Number.isInteger(v) || v < 1 || v > data.versions.length || at === -1) {
        throw new MarksMoved();
      }
      seen.splice(at, 1);
      version[i] = v;
    }
    const before = beforesOf(version, match, data, false);
    writeMarks(path, { ...data, file: reportPath, seen, texts: blocks.texts, latest: { ...data.latest, blocks: blocks.hashes, version, before } });
    return view(blocks, version, data.versions, before);
  });
}

function writeMarks(path: string, data: MarksFile): void {
  writeFileAtomic(path, JSON.stringify(data) + "\n");
}
