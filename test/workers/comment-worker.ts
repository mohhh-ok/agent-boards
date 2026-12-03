// Run by test/concurrency.test.ts: adds comments to one report, as one of two windows showing it would.
// usage: bun comment-worker.ts <home> <reportPath> <count> <tag>
import { addComment } from "../../lib/reportComments.ts";
import { renderReport } from "../../lib/report.ts";

const [home, reportPath, count, tag] = process.argv.slice(2);
const index = renderReport("# Report\n\nSome text to comment on.\n", { baseDir: "/" }).index;
const start = index.text.indexOf("text");
const selection = { start, end: start + 4, quote: "text", prefix: "", suffix: "" };
for (let i = 0; i < Number(count); i++) addComment({ home, reportPath, index, selection, shownMatches: true, body: `${tag}-${i}` });
