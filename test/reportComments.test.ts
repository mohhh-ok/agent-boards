import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readComments } from "../lib/comments.ts";
import { commentsPath } from "../lib/files.ts";
import { renderReport } from "../lib/report.ts";
import { addComment, commentsToSend, editComment, markReceived, markSent, placeComments, reattachComment, removeComment, removeLostComments } from "../lib/reportComments.ts";

let home: string;
const reportPath = "/reports/estimate.md";
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "reportboard-comments-"));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const indexOf = (md: string) => renderReport(md, { baseDir: "/reports" }).index;

// A comment on the n-th occurrence of quote, made on the version md as the page would send it
function comment(md: string, quote: string, body: string, nth = 0) {
  const index = indexOf(md);
  let at = -1;
  for (let i = 0; i <= nth; i++) at = index.text.indexOf(quote, at + 1);
  if (at === -1) throw new Error(`not in the text: ${quote}`);
  const selection = { start: at, end: at + quote.length, quote, prefix: index.text.slice(Math.max(0, at - 32), at), suffix: index.text.slice(at + quote.length, at + quote.length + 32) };
  return addComment({ home, reportPath, index, selection, shownMatches: true, body });
}

const placed = (md: string) => {
  const index = indexOf(md);
  return placeComments({ home, reportPath, index, target: "estimate" }).map((c) => ({ ...c, text: c.start === null ? null : index.text.slice(c.start, c.end ?? c.start) }));
};

const REPORT = [
  "# Estimate",
  "",
  "The work splits into two parts and takes about two months.",
  "",
  "## Breakdown — 51 days",
  "",
  "- A. Camera check — 4.5 days. Setup and the adapter",
  "- B. Selfie capture — 9 days",
  "",
  "## Tests",
  "",
  "| Item | Days |",
  "|---|---|",
  "| Screens | 4.5 |",
  "| Tests | 2 |",
  "| Total | 6.5 |",
  "",
].join("\n");

describe("placing comments after the report is rewritten", () => {
  test("the text around the quote changed: it stays on the quote", () => {
    comment(REPORT, "two parts", "Which two?");
    const next = REPORT.replace("The work splits into", "After the review, the work still splits into").replace("takes about two months", "takes ten weeks");
    const [c] = placed(next);
    expect(c).toMatchObject({ lost: false, text: "two parts", originalQuote: null });
  });

  test("the number in a heading changed: it stays on the heading and shows the original text", () => {
    comment(REPORT, "51 days", "Too much");
    const [c] = placed(REPORT.replace("— 51 days", "— 49 days"));
    expect(c.lost).toBe(false);
    expect(c.text).toContain("49 days");
    expect(c.originalQuote).toBe("51 days");
  });

  test("the full-width number in a heading changed: it stays on the heading", () => {
    const wide = REPORT.replace("— 51 days", "— ５１ 人日");
    comment(wide, "５１ 人日", "Too much");
    // The text around it changes too, so only the heading's place can find it
    const next = wide.replace("— ５１ 人日", "— ４９ 人日").replace("takes about two months", "takes ten weeks").replace("4.5 days", "3 days");
    const [c] = placed(next);
    expect(c.lost).toBe(false);
    expect(c.text).toContain("４９ 人日");
    expect(c.originalQuote).toBe("５１ 人日");
  });

  test("a table cell and the total changed: it stays on the same row and column", () => {
    comment(REPORT, "4.5", "Why so long?", 1);
    const [c] = placed(REPORT.replace("| Screens | 4.5 |", "| Screens | 3.5 |").replace("| Total | 6.5 |", "| Total | 5.5 |"));
    expect(c).toMatchObject({ lost: false, text: "3.5", originalQuote: "4.5" });
  });

  test("the number of a breakdown row changed: it stays on the row's number", () => {
    comment(REPORT, "4.5", "Cut this", 0);
    const next = REPORT.replace("A. Camera check — 4.5 days", "A. Camera check — 3 days").replace("B. Selfie capture — 9 days", "B. Selfie capture — 8 days").replace("— 51 days", "— 40 days");
    const [c] = placed(next);
    expect(c.lost).toBe(false);
    expect(c.text).toBe("3 days");
    expect(c.originalQuote).toBe("4.5");
  });

  const PHASES = [
    "# Estimate",
    "",
    "## Phase 1",
    "",
    "- A. Camera check — 4.5 days. Setup and the adapter",
    "- B. Selfie capture — 9 days",
    "- C. Upload — 2 days",
    "",
    "## Phase 2",
    "",
    "- D. Reports — 3 days",
    "- E. Billing — 5 days",
    "",
  ].join("\n");
  const TABLE = "| Item | Days |\n|---|---|\n| Screens | 4.5 |\n| Tests | 2 |\n";
  const PHASES_WITH_TABLE = PHASES.replace("- C. Upload — 2 days\n", `- C. Upload — 2 days\n\n${TABLE}`);
  const movedTable = (days: string, qa: string) => TABLE.replace("4.5", days).replace("| Tests | 2 |", `| QA | ${qa} |`);
  const moveA = (md: string, row: string) =>
    md.replace("- A. Camera check — 4.5 days. Setup and the adapter\n", "").replace("- D. Reports — 3 days\n", `${row}\n- D. Reports — 3 days\n`);

  test("a breakdown row moved under another heading with new text: it follows the row when no other row has its name", () => {
    comment(PHASES, "Setup and the adapter", "Split these");
    const [c] = placed(moveA(PHASES, "- A. Camera check — 3 days. The adapter only"));
    expect(c).toMatchObject({ lost: false, text: "The adapter only", originalQuote: "Setup and the adapter" });
  });

  test("a breakdown row moved under another heading: with two rows of its name, it loses its place", () => {
    comment(PHASES, "Setup and the adapter", "Split these");
    const next = moveA(PHASES, "- A. Camera check — 3 days. The adapter only").replace("- E. Billing — 5 days", "- A. Camera check — 1 days. Retakes");
    expect(placed(next)[0]).toMatchObject({ lost: true });
  });

  test("a table moved under another heading with a new number: it follows the cell when no other cell has its row and column", () => {
    comment(PHASES_WITH_TABLE, "4.5", "Why so long?", 1);
    const next = PHASES_WITH_TABLE.replace(`\n${TABLE}`, "").replace("- E. Billing — 5 days\n", `- E. Billing — 5 days\n\n${movedTable("3.5", "7")}`);
    const [c] = placed(next);
    expect(c).toMatchObject({ lost: false, text: "3.5", originalQuote: "4.5" });
  });

  test("a table moved under another heading: with two cells of its row and column, it loses its place", () => {
    comment(PHASES_WITH_TABLE, "4.5", "Why so long?", 1);
    const next = PHASES_WITH_TABLE.replace("— 4.5 days", "— 6 days")
      .replace(`\n${TABLE}`, "")
      .replace("- E. Billing — 5 days\n", `- E. Billing — 5 days\n\n${movedTable("3.5", "7")}\n## Phase 3\n\n${movedTable("1.5", "8")}`);
    expect(placed(next)[0]).toMatchObject({ lost: true });
  });

  test("a short quote found elsewhere does not win over the place the comment was made in", () => {
    comment(REPORT, "4.5", "Why so long?", 1);
    // The table's 4.5 changes; the breakdown still has a 4.5
    const [c] = placed(REPORT.replace("| Screens | 4.5 |", "| Screens | 3.5 |").replace("| Total | 6.5 |", "| Total | 5.5 |"));
    expect(c.text).toBe("3.5");
  });

  test("the quote and its place are both gone: it lost its place, and comes back if the text returns", () => {
    comment(REPORT, "Setup and the adapter", "Split these");
    const gone = REPORT.replace("- A. Camera check — 4.5 days. Setup and the adapter\n", "");
    expect(placed(gone)[0]).toMatchObject({ lost: true, start: null, quote: "Setup and the adapter" });
    expect(placed(REPORT)[0]).toMatchObject({ lost: false, text: "Setup and the adapter" });
  });

  test("lost comments come last; the others in the order of the report", () => {
    comment(REPORT, "Tests", "b", 1);
    comment(REPORT, "Setup and the adapter", "gone");
    comment(REPORT, "two parts", "a");
    const order = placed(REPORT.replace("- A. Camera check — 4.5 days. Setup and the adapter\n", "")).map((c) => c.body);
    expect(order).toEqual(["a", "b", "gone"]);
  });

  test("where a comment moved is written back, so the next rewrite starts from there", () => {
    comment(REPORT, "51 days", "x");
    placed(REPORT.replace("— 51 days", "— 49 days"));
    const stored = readComments(home, reportPath).comments[0];
    expect(stored.quote).toContain("49 days");
    expect(stored.originalQuote).toBe("51 days");
  });
});

describe("keeping comments", () => {
  test("the file is apart from the report and goes away with the last comment", () => {
    const id = comment(REPORT, "two parts", "x");
    expect(readComments(home, reportPath).file).toBe(reportPath);
    expect(existsSync(commentsPath(home, reportPath))).toBe(true);
    removeComment({ home, reportPath, id });
    expect(existsSync(commentsPath(home, reportPath))).toBe(false);
  });

  test("a comment sent again keeps the time it was first sent", () => {
    comment(REPORT, "two parts", "x");
    const index = indexOf(REPORT);
    markSent({ home, reportPath, target: "estimate", sendId: "s1", at: "2026-12-03T00:00:00.000Z", updated: commentsToSend({ home, reportPath, index, target: "estimate" }).updated });
    markSent({ home, reportPath, target: "estimate", sendId: "s2", at: "2026-12-03T01:00:00.000Z", updated: commentsToSend({ home, reportPath, index, target: "estimate" }).updated });
    expect(placed(REPORT)[0].sentAt).toBe("2026-12-03T00:00:00.000Z");
    expect(readComments(home, reportPath).sends.estimate.id).toBe("s2");
  });

  test("changing the text takes the send marks off", () => {
    const id = comment(REPORT, "two parts", "x");
    const index = indexOf(REPORT);
    const { updated } = commentsToSend({ home, reportPath, index, target: "estimate" });
    markSent({ home, reportPath, target: "estimate", sendId: "s1", at: "2026-12-03T00:00:00.000Z", updated });
    expect(placed(REPORT)[0].sentAt).toBe("2026-12-03T00:00:00.000Z");
    editComment({ home, reportPath, id, body: "y" });
    expect(placed(REPORT)[0].sentAt).toBeNull();
  });

  test("a lost comment put on a new selection loses its original text", () => {
    const id = comment(REPORT, "51 days", "x");
    const next = REPORT.replace("— 51 days", "— 49 days");
    placed(next);
    const index = indexOf(next);
    const at = index.text.indexOf("B. Selfie");
    reattachComment({ home, reportPath, index, id, selection: { start: at, end: at + 9, quote: "B. Selfie", prefix: "", suffix: "" }, shownMatches: true });
    expect(placed(next)[0]).toMatchObject({ text: "B. Selfie", originalQuote: null });
  });

  describe("deleting the lost comments at once", () => {
    const GONE = REPORT.replace("- A. Camera check — 4.5 days. Setup and the adapter\n", "").replace("- B. Selfie capture — 9 days\n", "");
    const lostIds = () => placed(GONE).filter((c) => c.lost).map((c) => c.id);

    test("the lost ones go; the attached one stays", () => {
      comment(REPORT, "Setup and the adapter", "gone 1");
      comment(REPORT, "Selfie capture", "gone 2");
      comment(REPORT, "two parts", "kept");
      const ids = lostIds();
      expect(ids).toHaveLength(2);
      expect(removeLostComments({ home, reportPath, index: indexOf(GONE), ids })).toBe(2);
      expect(readComments(home, reportPath).comments.map((c) => c.body)).toEqual(["kept"]);
    });

    test("when every comment was lost, the file goes", () => {
      comment(REPORT, "Setup and the adapter", "gone 1");
      comment(REPORT, "Selfie capture", "gone 2");
      removeLostComments({ home, reportPath, index: indexOf(GONE), ids: lostIds() });
      expect(existsSync(commentsPath(home, reportPath))).toBe(false);
    });

    test("only those asked about and still lost: one attached again and one lost later stay", () => {
      const attachedAgain = comment(REPORT, "Setup and the adapter", "attached again");
      comment(REPORT, "Selfie capture", "gone");
      const ids = lostIds();
      // Meanwhile another window attaches one again and a new comment loses its place
      const index = indexOf(GONE);
      const at = index.text.indexOf("two parts");
      reattachComment({ home, reportPath, index, id: attachedAgain, selection: { start: at, end: at + 9, quote: "two parts", prefix: "", suffix: "" }, shownMatches: true });
      const lostLater = comment(REPORT, "Camera check", "lost later");
      expect(lostIds()).toContain(lostLater);
      expect(lostIds()).not.toContain(attachedAgain);
      expect(removeLostComments({ home, reportPath, index, ids })).toBe(1);
      expect(readComments(home, reportPath).comments.map((c) => c.body)).toEqual(["attached again", "lost later"]);
    });
  });

  test("an unreadable file is not written over", () => {
    comment(REPORT, "two parts", "x");
    writeFileSync(commentsPath(home, reportPath), "{ broken");
    expect(() => comment(REPORT, "Tests", "y")).toThrow(/could not read the comments file/);
    expect(readFileSync(commentsPath(home, reportPath), "utf8")).toBe("{ broken");
  });
});

describe("what is sent", () => {
  test("every comment with its section, lines, visible quote and whether it was sent before", () => {
    comment(REPORT, "4.5", "Cut this", 0);
    comment(REPORT, "Screens | 4.5".replace(" | ", ""), "?");
    const index = indexOf(REPORT);
    const first = commentsToSend({ home, reportPath, index, target: "estimate" });
    expect(first.comments).toEqual([
      { id: expect.any(String), section: { level: 2, heading: "Breakdown — 51 days", row: "A. Camera check" }, line: 7, endLine: 7, quote: "4.5", comment: "Cut this", sentBefore: false },
      { id: expect.any(String), section: { level: 2, heading: "Tests" }, line: 14, endLine: 14, quote: "Screens 4.5", comment: "?", sentBefore: false },
    ]);
    markSent({ home, reportPath, target: "estimate", sendId: "s1", at: "t1", updated: first.updated });
    const again = commentsToSend({ home, reportPath, index, target: "estimate" });
    expect(again.comments.map((c) => c.sentBefore)).toEqual([true, true]);
    // Another window name has not had them yet
    expect(commentsToSend({ home, reportPath, index, target: "other" }).comments.map((c) => c.sentBefore)).toEqual([false, false]);
  });

  test("lines come from the version given, not the one the comment was made on", () => {
    comment(REPORT, "Setup and the adapter", "x");
    const rewritten = REPORT.replace("# Estimate\n", "# Estimate\n\nA new paragraph.\n\nAnd another.\n");
    const [sent] = commentsToSend({ home, reportPath, index: indexOf(rewritten), target: "estimate" }).comments;
    expect(sent.line).toBe(11);
  });

  test("a lost comment is sent with no place", () => {
    comment(REPORT, "Setup and the adapter", "x");
    const gone = REPORT.replace("- A. Camera check — 4.5 days. Setup and the adapter\n", "");
    expect(commentsToSend({ home, reportPath, index: indexOf(gone), target: "estimate" }).comments[0]).toMatchObject({ section: null, line: null, endLine: null, lost: true, quote: "Setup and the adapter" });
  });

  test("taking a send notes when the AI took it, only for the latest send", () => {
    comment(REPORT, "two parts", "x");
    const { updated } = commentsToSend({ home, reportPath, index: indexOf(REPORT), target: "estimate" });
    markSent({ home, reportPath, target: "estimate", sendId: "s2", at: "t2", updated });
    markReceived({ home, reportPath, target: "estimate", sendId: "s1", at: "t1" });
    expect(readComments(home, reportPath).sends.estimate.receivedAt).toBeUndefined();
    markReceived({ home, reportPath, target: "estimate", sendId: "s2", at: "t2", now: new Date(0) });
    expect(readComments(home, reportPath).sends.estimate.receivedAt).toBe(new Date(0).toISOString());
  });

  test("a send taken before it is marked as sent still shows when the AI took it", () => {
    comment(REPORT, "two parts", "x");
    const { updated } = commentsToSend({ home, reportPath, index: indexOf(REPORT), target: "estimate" });
    markSent({ home, reportPath, target: "estimate", sendId: "s1", at: "t1", updated });
    markReceived({ home, reportPath, target: "estimate", sendId: "s2", at: "t2", now: new Date(0) });
    markSent({ home, reportPath, target: "estimate", sendId: "s2", at: "t2", updated });
    const data = readComments(home, reportPath);
    expect(data.sends.estimate).toEqual({ id: "s2", at: "t2", receivedAt: new Date(0).toISOString() });
    expect(data.comments[0].sentTo.estimate).toBe("t1");
  });

  test("the first send to a name, taken before it is marked as sent", () => {
    comment(REPORT, "two parts", "x");
    const { updated } = commentsToSend({ home, reportPath, index: indexOf(REPORT), target: "estimate" });
    markReceived({ home, reportPath, target: "estimate", sendId: "s1", at: "t1", now: new Date(0) });
    markSent({ home, reportPath, target: "estimate", sendId: "s1", at: "t1", updated });
    const data = readComments(home, reportPath);
    expect(data.sends.estimate).toEqual({ id: "s1", at: "t1", receivedAt: new Date(0).toISOString() });
    expect(data.comments[0].sentTo.estimate).toBe("t1");
  });

  test("a send marked as sent and then taken", () => {
    comment(REPORT, "two parts", "x");
    const { updated } = commentsToSend({ home, reportPath, index: indexOf(REPORT), target: "estimate" });
    markSent({ home, reportPath, target: "estimate", sendId: "s1", at: "t1", updated });
    markReceived({ home, reportPath, target: "estimate", sendId: "s1", at: "t1", now: new Date(0) });
    expect(readComments(home, reportPath).sends.estimate).toEqual({ id: "s1", at: "t1", receivedAt: new Date(0).toISOString() });
  });
});
