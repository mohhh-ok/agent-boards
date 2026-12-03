import { describe, expect, test } from "bun:test";
// lcs.js is CommonJS shared with the window (<script>)
const { lcsMatch } = require("../lib/lcs.js");

describe("lcsMatch", () => {
  test("pairs the items of one longest common subsequence", () => {
    const a = ["A", "B", "C", "D"];
    const b = ["B", "X", "D", "C"];
    const match: number[] = lcsMatch(a, b, 100);
    expect(match.filter((i) => i !== -1).length).toBe(2);
    match.forEach((i, j) => {
      if (i !== -1) expect(a[i]).toBe(b[j]);
    });
    const paired = match.filter((i) => i !== -1);
    expect(paired).toEqual([...paired].sort((x, y) => x - y));
  });

  test("where two ways are as long, the item of a is left out first", () => {
    expect(lcsMatch(["x", "y"], ["y", "x"], 100)).toEqual([1, -1]);
  });

  test("empty lists, and null over the cell limit", () => {
    expect(lcsMatch([], ["a"], 100)).toEqual([-1]);
    expect(lcsMatch(["a"], [], 100)).toEqual([]);
    expect(lcsMatch(["a", "b"], ["a", "b"], 3)).toBeNull();
  });

  test("null when both are longer than 16 bits can count, whatever the cell limit; one long list is compared", () => {
    const long = Array.from({ length: 70_000 }, () => "s");
    expect(lcsMatch(long, long, Infinity)).toBeNull();
    expect(lcsMatch(long, ["s", "s"], Infinity)).toEqual([0, 1]);
  });
});
