import { describe, expect, test } from "bun:test";
// readable.js is CommonJS shared with the window (<script>)
const { readableJoin } = require("../lib/readable.js");

describe("readableJoin", () => {
  const text = "TitleItemDaysScreens4.5";
  const starts = [
    { at: 5, cell: false },
    { at: 5, cell: true },
    { at: 9, cell: true },
    { at: 13, cell: false },
    { at: 13, cell: true },
    { at: 20, cell: true },
  ];

  test("a line break between blocks, a space between cells, the line break where both start", () => {
    expect(readableJoin(text, 0, text.length, starts)).toBe("Title\nItem Days\nScreens 4.5");
  });

  test("the order of the starts does not matter", () => {
    expect(readableJoin(text, 0, text.length, [...starts].reverse())).toBe("Title\nItem Days\nScreens 4.5");
  });

  test("nothing at the ends of the passage, nor after whitespace", () => {
    expect(readableJoin(text, 5, 13, starts)).toBe("Item Days");
    expect(readableJoin("a\nb c", 0, 5, [{ at: 2, cell: false }, { at: 4, cell: true }])).toBe("a\nb c");
  });
});
