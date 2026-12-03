import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changeBlocks, clearMarks, MarksMoved, marksPath, readMark, recordMarks, unreadMark, UnreadableMarks } from "../lib/changeMarks.ts";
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

describe("Read on one mark", () => {
  const A4 = "# R\n\nOne.\n\nTwo.\n\nThree.\n\nFour.\n";
  const V1 = "# R\n\nOne v1.\n\nTwo v1.\n\nThree.\n\nFour.\n";
  const V2 = "# R\n\nOne v1.\n\nTwo v1.\n\nThree v2.\n\nFour.\n";
  const blockOf = (shown: ReturnType<typeof show>, text: string) => shown.view.list[shown.marked.findIndex((m) => m.startsWith(text))].b;

  test("only that mark goes; the rest and the numbers stay, also after opening again", () => {
    const ctx = setup();
    show(ctx, A4);
    show(ctx, V1);
    const v2 = show(ctx, V2);
    expect(v2.marked).toEqual(["One v1.:1", "Two v1.:1", "Three v2.:2"]);
    const after = readMark({ ...ctx, blocks: v2.blocks, b: blockOf(v2, "One v1.") });
    expect(markedTexts(V2, after)).toEqual(["Two v1.:1", "Three v2.:2"]);
    expect(show(ctx, V2, clock).marked).toEqual(["Two v1.:1", "Three v2.:2"]);
  });

  test("a version with no mark left has no count; the next rewrite of the read block is a new version", () => {
    const ctx = setup();
    show(ctx, A4);
    show(ctx, V1);
    const v2 = show(ctx, V2);
    const after = readMark({ ...ctx, blocks: v2.blocks, b: blockOf(v2, "Three v2.") });
    expect(after.versions.map((v) => [v.n, v.count])).toEqual([[1, 2], [2, 0]]);
    // Another block rewritten: the read block stays unmarked
    expect(show(ctx, V2.replace("Four.", "Four v3.")).marked).toEqual(["One v1.:1", "Two v1.:1", "Four v3.:3"]);
    // The read block rewritten again: version 4
    expect(show(ctx, V2.replace("Four.", "Four v3.").replace("Three v2.", "Three v4.")).marked).toEqual(["One v1.:1", "Two v1.:1", "Three v4.:4", "Four v3.:3"]);
  });

  test("a list item marked because of its nested item is read with it", () => {
    const ctx = setup();
    const L = "# R\n\n- Outer\n  - Inner\n";
    show(ctx, L);
    const changed = show(ctx, L.replace("Inner", "Inner changed"));
    expect(changed.marked).toEqual(["Inner changed:1"]);
    const after = readMark({ ...ctx, blocks: changed.blocks, b: changed.view.list[0].b });
    expect(after.list).toEqual([]);
  });

  test("of two marked blocks with the same text, the one pressed is read and the other stays", () => {
    const ctx = setup();
    const T = "# R\n\n## One\n\nTotal 10.\n\n## Two\n\nTotal 10.\n\nEnd.\n";
    show(ctx, T);
    const v1 = show(ctx, T.replaceAll("Total 10.", "Total 12."));
    expect(v1.marked).toEqual(["Total 12.:1", "Total 12.:1"]);
    const second = v1.view.list[1].b;
    const after = readMark({ ...ctx, blocks: v1.blocks, b: second });
    expect(after.list.map((m) => m.b)).toEqual([v1.view.list[0].b]);
    // Opened again, and after a rewrite elsewhere, the read one stays read
    expect(show(ctx, T.replaceAll("Total 10.", "Total 12."), clock).view.list.map((m) => m.b)).toEqual([v1.view.list[0].b]);
    const v2 = show(ctx, T.replaceAll("Total 10.", "Total 12.").replace("End.", "End v2."));
    expect(v2.view.list.map((m) => [m.b, m.v])).toEqual([[v1.view.list[0].b, 1], [v2.blocks.hashes.length - 1, 2]]);
  });

  test("a copy of a paragraph put in is the one marked, as new; the paragraph it copies keeps its mark state", () => {
    // [before, after, the block of after that is the copy put in]
    const cases: [string[], string[], number][] = [
      [["B", "X"], ["X", "B", "X"], 0],
      [["X", "B"], ["X", "X", "B"], 1],
      [["A", "X", "B"], ["A", "X", "X", "B"], 2],
      [["A", "X", "B", "X", "C"], ["A", "X", "X", "B", "X", "C"], 2],
      [["P", "Q", "X"], ["X", "P", "Q", "X"], 0],
      [["A", "B", "C", "D"], ["A", "B", "C", "D", "D"], 4],
      [["A", "B", "C", "A"], ["A", "B", "C", "A", "A"], 4],
      [["T", "x", "y", "T", "z"], ["T", "x", "y", "T", "T", "z"], 4],
      [["T", "x", "y", "T", "z"], ["T", "x", "T", "y", "T", "z"], 2],
      [["h", "r1", "r2", "h", "r3"], ["h", "r1", "r2", "h", "r3", "r3"], 5],
    ];
    for (const [before, after, copy] of cases) {
      const ctx = setup();
      show(ctx, before.join("\n\n") + "\n");
      const shown = show(ctx, after.join("\n\n") + "\n");
      expect({ before, after, list: shown.view.list }).toEqual({ before, after, list: [{ b: copy, v: 1, before: null }] });
    }
  });

  test("a copy put in next to a marked paragraph with the same text: the marked one keeps its mark and earlier text", () => {
    const ctx = setup();
    show(ctx, "A\n\nX\n\nB\n");
    const v1 = show(ctx, "A\n\nX2\n\nB\n");
    expect(v1.view.list).toEqual([{ b: 1, v: 1, before: "X", now: "X2" }]);
    const v2 = show(ctx, "X2\n\nA\n\nX2\n\nB\n");
    expect(v2.view.list).toEqual([
      { b: 0, v: 2, before: null },
      { b: 2, v: 1, before: "X", now: "X2" },
    ]);
  });

  test("a rendering older than the latest version is refused", () => {
    const ctx = setup();
    show(ctx, A4);
    const v1 = show(ctx, V1);
    show(ctx, V2);
    expect(() => readMark({ ...ctx, blocks: v1.blocks, b: v1.view.list[0].b })).toThrow(MarksMoved);
  });
});

// docs/design.md "印に前の文を出す" and "合否（前の文）"
describe("the earlier text of a mark", () => {
  const beforeOf = (shown: { marked: string[]; view: { list: { before?: string | null }[] } }, text: string) => {
    const entry = shown.view.list[shown.marked.findIndex((m) => m.startsWith(text))];
    return entry === undefined ? "no mark" : Object.hasOwn(entry, "before") ? entry.before : "unknown";
  };

  test("A → B: the text in A; a block added is null; B → C keeps A's text; opened again, the same", () => {
    const ctx = setup();
    show(ctx, A);
    const b = show(ctx, B.replace("Gamma.", "Gamma.\n\nDelta."));
    expect(beforeOf(b, "Beta changed.")).toBe("Beta.");
    expect(beforeOf(b, "Delta.")).toBe(null);
    const c = show(ctx, B.replace("Gamma.", "Gamma.\n\nDelta.").replace("Beta changed.", "Beta again."));
    expect(beforeOf(c, "Beta again.")).toBe("Beta.");
    expect(beforeOf(c, "Delta.")).toBe(null);
    const reopened = show(ctx, B.replace("Gamma.", "Gamma.\n\nDelta.").replace("Beta changed.", "Beta again."), clock);
    expect(reopened.view.list).toEqual(c.view.list);
  });

  test("after Read, a rewrite shows the text at the time of the Read; Undo brings the earlier text back", () => {
    const ctx = setup();
    show(ctx, A);
    const b = show(ctx, B);
    const { undo } = readMark({ ...ctx, blocks: b.blocks, b: b.view.list[0].b });
    expect(beforeOf({ marked: b.marked, view: unreadMark({ ...ctx, blocks: b.blocks, undo }) }, "Beta changed.")).toBe("Beta.");
    readMark({ ...ctx, blocks: b.blocks, b: b.view.list[0].b });
    expect(beforeOf(show(ctx, B.replace("Beta changed.", "Beta third.")), "Beta third.")).toBe("Beta changed.");
  });

  test("after clearing, the earlier text is the text at the time of clearing", () => {
    const ctx = setup();
    show(ctx, A);
    const b = show(ctx, B);
    clearMarks({ ...ctx, blocks: b.blocks });
    expect(beforeOf(show(ctx, C), "Alpha changed.")).toBe("Alpha.");
  });

  test("a paragraph added above does not shift the earlier text of the one rewritten below it", () => {
    const ctx = setup();
    show(ctx, A);
    const next = show(ctx, A.replace("Alpha.", "New one.\n\nNew two.\n\nAlpha.").replace("Gamma.", "Gamma changed."));
    expect(beforeOf(next, "Gamma changed.")).toBe("Gamma.");
    expect(beforeOf(next, "New one.")).toBe(null);
    expect(beforeOf(next, "New two.")).toBe(null);
  });

  test("a table row, a breakdown row and a heading show their earlier text with the cells and lines apart", () => {
    const ctx = setup();
    const T = "# Plan\n\n| Item | Days |\n| - | - |\n| Camera | 2 |\n\n- A. Camera — 4.5 人日。Setup 0.5\n- B. Selfie — 9 人日\n";
    show(ctx, T);
    const next = show(ctx, T.replace("# Plan", "# Plan v2").replace("| Camera | 2 |", "| Camera | 3 |").replace("4.5 人日。Setup 0.5", "5 人日。Setup 1"));
    expect(beforeOf(next, "Plan v2")).toBe("Plan");
    expect(beforeOf(next, "Camera3")).toBe("Camera │ 2");
    expect(beforeOf(next, "5 人日")).toBe("4.5 人日\nA. Camera\nSetup 0.5");
  });

  test("a marks file written before the texts were kept: no earlier text, nothing breaks, and later rewrites have it", () => {
    const ctx = setup();
    show(ctx, A);
    const path = marksPath(ctx.home, ctx.reportPath);
    const old = JSON.parse(readFileSync(path, "utf8"));
    delete old.texts;
    writeFileSync(path, JSON.stringify(old));
    const b = show(ctx, B.replace("Gamma.", "Gamma.\n\nDelta."));
    expect(beforeOf(b, "Beta changed.")).toBe("unknown");
    expect(beforeOf(b, "Delta.")).toBe(null);
    const c = show(ctx, B.replace("Gamma.", "Gamma.\n\nDelta.").replace("Alpha.", "Alpha changed."));
    expect(beforeOf(c, "Alpha changed.")).toBe("Alpha.");
    expect(beforeOf(c, "Beta changed.")).toBe("unknown");
  });
});

describe("taking back a Read", () => {
  const A4 = "# R\n\nOne.\n\nTwo.\n\nThree.\n";
  const V1 = "# R\n\nOne v1.\n\nTwo.\n\nThree.\n";
  const V2 = "# R\n\nOne v1.\n\nTwo v2.\n\nThree.\n";

  test("the mark comes back in its version, also after opening again and after the next rewrite", () => {
    const ctx = setup();
    show(ctx, A4);
    show(ctx, V1);
    const v2 = show(ctx, V2);
    const { undo } = readMark({ ...ctx, blocks: v2.blocks, b: v2.view.list[0].b });
    expect(markedTexts(V2, unreadMark({ ...ctx, blocks: v2.blocks, undo }))).toEqual(["One v1.:1", "Two v2.:2"]);
    expect(show(ctx, V2, clock).marked).toEqual(["One v1.:1", "Two v2.:2"]);
    expect(show(ctx, V2.replace("Three.", "Three v3.")).marked).toEqual(["One v1.:1", "Two v2.:2", "Three v3.:3"]);
  });

  test("a nested item and the list item read with it come back together", () => {
    const ctx = setup();
    const L = "# R\n\n- Outer\n  - Inner\n";
    show(ctx, L);
    const changed = show(ctx, L.replace("Inner", "Inner changed"));
    const { undo } = readMark({ ...ctx, blocks: changed.blocks, b: changed.view.list[0].b });
    expect(undo.length).toBe(2);
    expect(markedTexts(L.replace("Inner", "Inner changed"), unreadMark({ ...ctx, blocks: changed.blocks, undo }))).toEqual(["Inner changed:1"]);
  });

  test("refused after a rewrite, after clearing, or twice", () => {
    const ctx = setup();
    show(ctx, A4);
    const v1 = show(ctx, V1);
    const { undo } = readMark({ ...ctx, blocks: v1.blocks, b: v1.view.list[0].b });
    unreadMark({ ...ctx, blocks: v1.blocks, undo });
    expect(() => unreadMark({ ...ctx, blocks: v1.blocks, undo })).toThrow(MarksMoved);
    const again = readMark({ ...ctx, blocks: v1.blocks, b: v1.view.list[0].b });
    clearMarks({ ...ctx, blocks: v1.blocks });
    expect(() => unreadMark({ ...ctx, blocks: v1.blocks, undo: again.undo })).toThrow(MarksMoved);
    const v2 = show(ctx, V2);
    const third = readMark({ ...ctx, blocks: v2.blocks, b: v2.view.list[0].b });
    show(ctx, V2.replace("Three.", "Three v3."));
    expect(() => unreadMark({ ...ctx, blocks: v2.blocks, undo: third.undo })).toThrow(MarksMoved);
  });
});
