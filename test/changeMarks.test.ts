import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changeBlocks, clearMarks, marksPath, recordMarks, UnreadableMarks } from "../lib/changeMarks.ts";
import { renderReport } from "../lib/report.ts";

// The change marks stay until the user clears them, numbered and coloured by rewrite (docs/design.md "印は使う人が消すまで残す")

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "rb-marks-"));
  dirs.push(dir);
  return { home: join(dir, "home"), reportPath: join(dir, "report.md") };
}

let clock = 1_700_000_000_000;

// What a window does on each rendering: the blocks of the Markdown, recorded at the file's mtime
function show(ctx: { home: string; reportPath: string }, markdown: string, mtimeMs = (clock += 60_000)) {
  const blocks = changeBlocks(renderReport(markdown, { baseDir: "/" }).html);
  const view = recordMarks({ ...ctx, blocks, mtimeMs });
  return { blocks, view, marked: markedTexts(markdown, view) };
}

// The text of each marked block with its version, e.g. ["Beta changed:1"]
function markedTexts(markdown: string, view: { list: { b: number; v: number }[] }): string[] {
  const { html } = changeBlocks(renderReport(markdown, { baseDir: "/" }).html);
  return view.list.map(({ b, v }) => {
    const match = new RegExp(`<([a-z0-9]+)[^>]*\\sdata-b="${b}"[^>]*>([\\s\\S]*?)</\\1>`).exec(html);
    const text = (match?.[2] ?? "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
    return `${text}:${v}`;
  });
}

const A = "# Report\n\nAlpha.\n\nBeta.\n\nGamma.\n";
const B = "# Report\n\nAlpha.\n\nBeta changed.\n\nGamma.\n";
const C = "# Report\n\nAlpha changed.\n\nBeta changed.\n\nGamma.\n";

describe("blocks", () => {
  test("every block gets data-b, the text is unchanged and a breakdown row's details are not blocks", () => {
    const html = renderReport("# T\n\n- one\n  - inner\n- two\n\n| a | b |\n| - | - |\n| 1 | 2 |\n", { baseDir: "/" }).html;
    const blocks = changeBlocks(html);
    expect(blocks.html.replace(/ data-b="\d+"/g, "")).toBe(html);
    // h1, li one, li inner, li two, tr (not the header row)
    expect(blocks.hashes.length).toBe(5);
    // "inner" sits inside "one"
    expect(blocks.parent[2]).toBe(1);
  });
});

describe("marks stay until cleared", () => {
  test("the first opening is the seen version: no marks", () => {
    const ctx = setup();
    expect(show(ctx, A).view.list).toEqual([]);
    expect(existsSync(marksPath(ctx.home, ctx.reportPath))).toBe(true);
  });

  test("A → B → C: B's change is version 1, C's is version 2, and both stay", () => {
    const ctx = setup();
    show(ctx, A);
    expect(show(ctx, B).marked).toEqual(["Beta changed.:1"]);
    const c = show(ctx, C);
    expect(c.marked).toEqual(["Alpha changed.:2", "Beta changed.:1"]);
    expect(c.view.versions.map((v) => [v.n, v.count])).toEqual([[1, 1], [2, 1]]);
  });

  test("a block changed in B and again in C is version 2", () => {
    const ctx = setup();
    show(ctx, A);
    show(ctx, B);
    expect(show(ctx, "# Report\n\nAlpha.\n\nBeta changed twice.\n\nGamma.\n").marked).toEqual(["Beta changed twice.:2"]);
  });

  test("reopening (a new window on the same file) shows the same numbers", () => {
    const ctx = setup();
    show(ctx, A);
    show(ctx, B);
    const c = show(ctx, C);
    // Same file, same mtime: nothing new to record
    const again = show(ctx, C, clock);
    expect(again.marked).toEqual(c.marked);
    expect(again.view.versions).toEqual(c.view.versions);
  });

  test("clearing makes the shown version the seen one; the next rewrite is version 1 again", () => {
    const ctx = setup();
    show(ctx, A);
    show(ctx, B);
    const c = show(ctx, C);
    expect(clearMarks({ ...ctx, blocks: c.blocks }).list).toEqual([]);
    expect(show(ctx, C).view.list).toEqual([]);
    expect(show(ctx, "# Report\n\nAlpha changed.\n\nBeta changed.\n\nGamma changed.\n").marked).toEqual(["Gamma changed.:1"]);
  });

  test("a block changed back to the seen text loses its mark", () => {
    const ctx = setup();
    show(ctx, A);
    show(ctx, B);
    expect(show(ctx, A).view.list).toEqual([]);
  });

  test("a rewrite that changes no block text adds no version", () => {
    const ctx = setup();
    show(ctx, A);
    show(ctx, B);
    const again = show(ctx, B);
    expect(again.view.versions.map((v) => v.n)).toEqual([1]);
  });

  test("an older reading after another window recorded a newer version adds nothing", () => {
    const ctx = setup();
    show(ctx, A);
    const late = clock + 120_000;
    show(ctx, C, late);
    const stale = show(ctx, B, late - 60_000);
    expect(stale.view.versions.map((v) => v.n)).toEqual([1]);
    expect(show(ctx, C, late).marked).toEqual(["Alpha changed.:1", "Beta changed.:1"]);
  });

  test("the version's time is the mtime of the Markdown it was read from", () => {
    const ctx = setup();
    show(ctx, A);
    const b = show(ctx, B, 1_764_730_000_000);
    expect(b.view.versions[0].at).toBe(new Date(1_764_730_000_000).toISOString());
  });

  test("an unreadable marks file is never written over", () => {
    const ctx = setup();
    show(ctx, A);
    const path = marksPath(ctx.home, ctx.reportPath);
    writeFileSync(path, "{ broken");
    expect(() => show(ctx, B)).toThrow(UnreadableMarks);
    expect(readFileSync(path, "utf8")).toBe("{ broken");
  });

  test("the marks of one report are not the marks of another", () => {
    const ctx = setup();
    show(ctx, A);
    show(ctx, B);
    const other = { home: ctx.home, reportPath: `${ctx.reportPath}.other.md` };
    expect(show(other, B).view.list).toEqual([]);
  });
});
