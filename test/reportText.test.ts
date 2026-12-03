import { describe, expect, test } from "bun:test";
import { renderReport } from "../lib/report.ts";
import { decodeEntities, linesOf, readableText, sectionAt } from "../lib/reportText.ts";

const REPORT = [
  "# Estimate", // 1
  "", // 2
  "The work splits into two parts.", // 3
  "The second line of the intro.", // 4
  "", // 5
  "## Breakdown — 51 days", // 6
  "", // 7
  "- A. Camera check — 4.5 days. Setup and", // 8
  "  the adapter", // 9
  "  - Setup 0.5", // 10
  "  - Adapter 0.5", // 11
  "", // 12
  "  > Assumes the existing form", // 13
  "- B. Selfie capture — 9 days", // 14
  "", // 15
  "| Item | Days |", // 16
  "|---|---|", // 17
  "| Screens | 4.5 |", // 18
  "| Tests | 2 |", // 19
  "| Total | 6.5 |", // 20
  "", // 21
  "```sh", // 22
  "bun test", // 23
  "bun run build", // 24
  "```", // 25
  "", // 26
  "> A note", // 27
  "> on two lines", // 28
  "", // 29
].join("\n");

const index = renderReport(REPORT, { baseDir: "/r" }).index;

// The position of the n-th occurrence of quote in the report's text, as the page would send it
function select(quote: string, nth = 0) {
  let at = -1;
  for (let i = 0; i <= nth; i++) at = index.text.indexOf(quote, at + 1);
  if (at === -1) throw new Error(`not in the text: ${quote}`);
  return { start: at, end: at + quote.length };
}

function linesFor(quote: string, nth = 0) {
  const { start, end } = select(quote, nth);
  return linesOf(index, start, end);
}

describe("lines of a selection", () => {
  test.each([
    ["the first line of a paragraph", "splits into two", 0, 3, 3],
    ["only the second line of a paragraph", "second line of the intro", 0, 4, 4],
    ["a whole paragraph", "The work splits into two parts.\nThe second line", 0, 3, 4],
    ["the title", "Estimate", 0, 1, 1],
    ["the number in a heading", "51", 0, 6, 6],
    ["a table cell", "4.5", 1, 18, 18],
    ["a table header", "Days", 0, 16, 16],
    ["the total row", "6.5", 0, 20, 20],
    ["the number of a breakdown row", "4.5", 0, 8, 8],
    ["the name of a breakdown row", "B. Selfie capture", 0, 14, 14],
    ["the text after the number, on its next line", "the adapter", 0, 9, 9],
    ["a nested item in the details", "Adapter 0.5", 0, 11, 11],
    ["a note inside the details", "Assumes the existing form", 0, 13, 13],
    ["code", "bun run build", 0, 24, 24],
    ["a note's second line", "on two lines", 0, 28, 28],
  ])("%s", (_, quote, nth, line, endLine) => {
    expect(linesFor(quote as string, nth as number)).toEqual({ line: line as number, endLine: endLine as number });
  });

  test("a selection across blocks runs from the first block's line to the last one's", () => {
    const from = select("Breakdown").start;
    const to = select("Camera check").end;
    expect(linesOf(index, from, to)).toEqual({ line: 6, endLine: 8 });
  });

  test("a selection starting in the whitespace between blocks starts at the next block", () => {
    const end = select("second line of the intro").end;
    const { start } = select("Breakdown");
    expect(linesOf(index, end + 1, start + 3)).toEqual({ line: 6, endLine: 6 });
  });
});

describe("readable text of a selection", () => {
  test("cells of a row are apart, rows and blocks on lines of their own", () => {
    const from = select("Item").start;
    const to = select("4.5", 1).end;
    expect(readableText(index, from, to).replace(/\s*\n\s*/g, "\n")).toBe("Item Days\nScreens 4.5");
  });

  test("a heading and the block under it are apart", () => {
    const from = select("Breakdown").start;
    const to = select("Camera check").end;
    expect(readableText(index, from, to).replace(/\s+/g, " ")).toMatch(/^Breakdown — 51 days 4\.5 /);
  });

  test("text within one block is as it is", () => {
    const { start, end } = select("splits into two");
    expect(readableText(index, start, end)).toBe("splits into two");
  });
});

describe("section of a position", () => {
  test("the nearest heading, and the breakdown row by its visible name", () => {
    expect(sectionAt(index, select("4.5").start)).toEqual({ level: 2, heading: "Breakdown — 51 days", row: "A. Camera check" });
    expect(sectionAt(index, select("Adapter 0.5").start)).toEqual({ level: 2, heading: "Breakdown — 51 days", row: "A. Camera check" });
    expect(sectionAt(index, select("Screens").start)).toEqual({ level: 2, heading: "Breakdown — 51 days" });
    expect(sectionAt(index, select("Estimate").start)).toEqual({ level: 1, heading: "Estimate" });
  });

  test("before the first heading", () => {
    const i = renderReport("Just text\n\n## Later\n", { baseDir: "/r" }).index;
    expect(sectionAt(i, 0)).toEqual({ level: 0, heading: "" });
  });

  test("a row name with code shows without the code marks", () => {
    const i = renderReport("## B\n\n- A. `cam` — 1 day\n- B — 2 day\n", { baseDir: "/r" }).index;
    expect(sectionAt(i, i.text.indexOf("cam")).row).toBe("A. cam");
  });
});

describe("the text of a report", () => {
  test("is the HTML without tags, entities turned into characters", () => {
    const i = renderReport("Tom & Jerry <b> \"q\" it's 5 < 6\n", { baseDir: "/r" }).index;
    expect(i.text).toContain(`Tom & Jerry <b> "q" it's 5 < 6`);
  });

  test("a named entity is shown as written", () => {
    const r = renderReport("&copy; 2026 and &amp; here\n", { baseDir: "/r" });
    expect(r.index.text).toContain("&copy; 2026 and & here");
  });

  test("blocks carry data-o, their position in the text", () => {
    const r = renderReport("# T\n\nabc\n", { baseDir: "/r" });
    const at = /<p data-src="3-3" data-o="(\d+)">/.exec(r.html);
    expect(at).not.toBeNull();
    expect(r.index.text.slice(Number(at?.[1]), Number(at?.[1]) + 3)).toBe("abc");
  });

  test("numeric references", () => {
    expect(decodeEntities("&#65;&#x42;&nbsp;")).toBe("AB ");
  });
});
