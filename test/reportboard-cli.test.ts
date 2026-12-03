import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createReportWindow, upgradeLegacySend } from "../reportboard.ts";
import { readComments } from "../lib/comments.ts";
import { renderReport } from "../lib/report.ts";
import { addComment } from "../lib/reportComments.ts";

const SCRIPT = resolve(import.meta.dir, "../reportboard.ts");
const OUTBOX = join(`/tmp/reportboard-${process.getuid?.() ?? 0}`, "outbox");
const cleanup: string[] = [];
afterEach(() => {
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function run(args: string[], env: Record<string, string> = {}) {
  const result = Bun.spawnSync(["bun", SCRIPT, ...args], { env: { ...process.env, REPORTBOARD_LANG: "en", ...env }, stdout: "pipe", stderr: "pipe" });
  return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}

const newTarget = () => {
  const target = `test-${process.pid}-${Math.random().toString(16).slice(2, 8)}`;
  cleanup.push(join(OUTBOX, target));
  return target;
};

describe("reply is gone", () => {
  test("an agent that runs it is told to answer in the conversation, with rc 1", () => {
    const result = run(["reply", "--thread", "t-1", "--file", "/tmp/x.md"]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("reportboard reply has been removed");
    expect(result.stderr).toContain("in the conversation with the user");
  });
});

describe("a message left by the version before comments", () => {
  const legacy = {
    id: "1700000000000-abcd1234",
    target: "estimate",
    file: "/r/report.md",
    section: { level: 2, heading: "Breakdown", row: "A. Camera" },
    thread: { id: "t-1", messages: [] },
    instruction: "Cut the tests",
    reply: "reportboard reply --thread t-1 --file <path>",
    sentAt: "2026-12-01T00:00:00.000Z",
  };

  test("is handed over in the new shape", () => {
    expect(JSON.parse(upgradeLegacySend(JSON.stringify(legacy)))).toEqual({
      id: legacy.id,
      target: "estimate",
      file: "/r/report.md",
      instruction: "Cut the tests",
      comments: [],
      legacySection: { level: 2, heading: "Breakdown", row: "A. Camera" },
      sentAt: legacy.sentAt,
    });
  });

  test("a send in the new shape is left as it is", () => {
    const current = JSON.stringify({ id: "x", target: "t", file: "/r", instruction: "", comments: [], sentAt: "s" });
    expect(upgradeLegacySend(current)).toBe(current);
  });

  test("watch prints it as one line in the new shape", () => {
    const target = newTarget();
    mkdirSync(join(OUTBOX, target), { recursive: true, mode: 0o700 });
    writeFileSync(join(OUTBOX, target, `${legacy.id}.json`), JSON.stringify({ ...legacy, target }));
    const result = run(["watch", "--target", target, "--timeout", "1"]);
    const lines = result.stdout.trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toMatchObject({ comments: [], instruction: "Cut the tests", legacySection: { heading: "Breakdown", row: "A. Camera" } });
  });
});

describe("the AI takes a send", () => {
  test("a send made while nobody waits is kept; wait prints it and the window shows when it was taken", () => {
    const dir = mkdtempSync(join(tmpdir(), "rb-cli-"));
    cleanup.push(dir);
    const path = join(dir, "report.md");
    const md = "# Report\n\nSome text to comment on.\n";
    writeFileSync(path, md);
    const home = join(dir, "home");
    const target = newTarget();
    const window = createReportWindow({ target, home });
    window.open(path);
    const index = renderReport(md, { baseDir: dir }).index;
    const at = index.text.indexOf("text");
    addComment({ home, reportPath: path, index, selection: { start: at, end: at + 4, quote: "text", prefix: "", suffix: "" }, shownMatches: true, body: "Clearer" });
    const sent = window.send({ instruction: "Please" }) as { ok: boolean; waiting: boolean; delivery: { receivedAt?: string } };
    expect(sent).toMatchObject({ ok: true, waiting: false });
    expect(sent.delivery.receivedAt).toBeUndefined();

    const result = run(["wait", "--target", target, "--timeout", "1"], { REPORTBOARD_HOME: home });
    expect(result.code).toBe(0);
    const message = JSON.parse(result.stdout);
    expect(message).toMatchObject({ target, file: path, instruction: "Please", comments: [{ quote: "text", comment: "Clearer", line: 3, endLine: 3, sentBefore: false, section: { level: 1, heading: "Report" } }] });
    expect(readComments(home, path).sends[target].receivedAt).toEqual(expect.any(String));
    const poll = window.poll(null, null) as { report: { delivery: { receivedAt?: string } } };
    expect(poll.report.delivery.receivedAt).toEqual(expect.any(String));
  });
});
