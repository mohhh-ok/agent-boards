#!/usr/bin/env bun
// Launcher that opens a Markdown report in reportboard.html in a webview-bun window. No server or browser needed.
//
// Usage:
//   reportboard [--target <name>] <file.md>   Open. If a window with that name exists, switch it to the file
//   reportboard wait --target <name> [--timeout <sec>]   Wait until the user sends the comments to the AI; print them as JSON
//                                                      (a JSON array when several sends were queued)
//   reportboard watch --target <name> [--timeout <sec>]  Keep receiving: print each send as one line of JSON (for Claude Code's Monitor)
//   reportboard --close <name>                Close only the window with that name
//   reportboard --list                        List the open named windows
// Every form may start with --lang ja|en (display language; see "Language" in docs/reportboard.md)
//
// The window process renders the Markdown (lib/report.ts) and hands the page finished HTML. The page polls
// __reportboardPoll every 500 ms; when the file changed on disk, the poll returns the new rendering, so the window
// follows the file as the agent rewrites it. Named windows, locks and acks are shared with the other commands (lib/windows.ts).
//
// Comments: the user selects text in the report and comments on it. Comments are kept apart from the report
// (lib/comments.ts, in ~/.reportboard/comments) and placed on each rendering here (lib/reportComments.ts). "Send to AI"
// queues all of them in the outbox for `wait` / `watch` (lib/outbox.ts, shared with textboard).
//
// Exit codes of opening: 0 = shown / 1 = bad arguments or path / 2 = not shown in time / 3 = the window opened but could not read the report
import { Webview, SizeHint } from "webview-bun";
import { spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { applyLang, createI18n, type Lang } from "./lib/lang.ts";
import { createWindowHost, isValidTargetName } from "./lib/windows.ts";
import { renderReport } from "./lib/report.ts";
import type { ReportIndex } from "./lib/reportText.ts";
import { installEditMenu } from "./editMenu.ts";
import { OUTBOX_DIR_NAME, createOutbox } from "./lib/outbox.ts";
import { readComments, UnreadableComments } from "./lib/comments.ts";
import { commentsPath, sameStamp, stampOf, type DiskStamp } from "./lib/files.ts";
import { changeBlocks, clearMarks, MarksMoved, marksVersion, readMark, recordMarks, unreadMark, UnreadableMarks, type ChangeBlocks, type MarkUndo } from "./lib/changeMarks.ts";
import { checkedTextFile, createCliErrors, fatal } from "./lib/cli.ts";
import { addComment, commentsToSend, editComment, markReceived, markSent, placeComments, reattachComment, removeComment, removeLostComments, SelectionGone, type Selection } from "./lib/reportComments.ts";

const scriptPath = fileURLToPath(import.meta.url);
const htmlPath = resolve(dirname(scriptPath), "reportboard.html");
const host = createWindowHost({ name: "reportboard", scriptPath, htmlPath, extraDirs: [OUTBOX_DIR_NAME] });
const outbox = createOutbox(host);
// REPORTBOARD_HOME is for verification
const HOME = process.env.REPORTBOARD_HOME || join(homedir(), ".reportboard");
// Larger files are not treated as a report
const MAX_FILE_BYTES = 5 * 1024 * 1024;

type WindowConfig = { target: string | null; url: string; requestId: string; lang: Lang };
// failed: why the page could not show the report (the window stays open with the message)
type Ack = { pid: number; failed: string | null };
// What to show for one request. Written to boards/<rid>.json; the page reads it with __reportboardLoad(rid)
type Board = { path: string };

// The `opened ...` line on success is for scripts, so it is not translated
const MESSAGES = {
  ja: {
    usage:
      "usage: reportboard [--lang ja|en] [--target <名前>] <file.md>\n       reportboard [--lang ja|en] wait --target <名前> [--timeout <秒>]\n       reportboard [--lang ja|en] watch --target <名前> [--timeout <秒>]\n       reportboard [--lang ja|en] --close <名前>\n       reportboard [--lang ja|en] --list",
    badLang: (source: string, value: string) => `${source} は ja か en で指定してください: ${value}`,
    badTargetName: "--target の名前は英数字と . _ - だけで指定してください",
    oneFile: "開く Markdown ファイルを 1 つだけ指定してください",
    notFound: (path: string) => `ファイルが見つかりません: ${path}`,
    notFile: (path: string) => `通常のファイルではありません: ${path}`,
    tooLarge: (path: string) => `ファイルが大きすぎます(5MB まで): ${path}`,
    notText: (path: string) => `テキストファイルではないようです(NUL を含む): ${path}`,
    lockFailed: (target: string, path: string) => `target=${target} のロックを取れませんでした (${path})`,
    notShown: (target: string | null, replaced: boolean) =>
      `表示を確認できませんでした (target=${target ?? "(名前なし)"}, ${replaced ? "差し替え" : "新規"})`,
    notOpen: (target: string) => `target=${target} のウィンドウは開いていません`,
    badStateDir: (dir: string) => `${dir} が自分の所有する権限 700 のディレクトリではありません。中身を確かめて削除してください`,
    badTimeout: "--timeout は正の秒数で指定してください",
    windowClosed: (target: string) => `target=${target} のウィンドウが閉じられました`,
    waitTimeout: (target: string) => `target=${target} から何も送られないまま --timeout が過ぎました`,
    replyRemoved:
      "reportboard reply は廃止しました。窓には AI の返事を書く欄がありません。答えと、レポートの何を直したかは、AI を動かしている会話（チャット）に書いてください",
    loadFailed: (detail: string) => `窓は開きましたが、レポートを読み込めませんでした: ${detail}`,
  },
  en: {
    usage: "usage: reportboard [--lang ja|en] [--target <name>] <file.md>\n       reportboard [--lang ja|en] wait --target <name> [--timeout <seconds>]\n       reportboard [--lang ja|en] watch --target <name> [--timeout <seconds>]\n       reportboard [--lang ja|en] --close <name>\n       reportboard [--lang ja|en] --list",
    badLang: (source: string, value: string) => `${source} must be ja or en: ${value}`,
    badTargetName: "--target names may use only letters, digits and . _ -",
    oneFile: "Give exactly one Markdown file to open",
    notFound: (path: string) => `File not found: ${path}`,
    notFile: (path: string) => `Not a regular file: ${path}`,
    tooLarge: (path: string) => `File is too large (5 MB max): ${path}`,
    notText: (path: string) => `This does not look like a text file (contains NUL): ${path}`,
    lockFailed: (target: string, path: string) => `Could not take the lock for target=${target} (${path})`,
    notShown: (target: string | null, replaced: boolean) =>
      `Could not confirm that the window showed the file (target=${target ?? "(unnamed)"}, ${replaced ? "replaced" : "new window"})`,
    notOpen: (target: string) => `No window is open for target=${target}`,
    badStateDir: (dir: string) => `${dir} is not a directory owned by you with mode 700. Check its contents and delete it`,
    badTimeout: "--timeout must be a positive number of seconds",
    windowClosed: (target: string) => `The window target=${target} was closed`,
    waitTimeout: (target: string) => `Nothing was sent from target=${target} before --timeout`,
    replyRemoved:
      "reportboard reply has been removed. The window has no place for the AI's replies: write your answer, and what you changed in the report, in the conversation with the user",
    loadFailed: (detail: string) => `The window opened but could not read the report: ${detail}`,
  },
} satisfies Record<Lang, unknown>;

const i18n = createI18n(MESSAGES);
const { usageError, requireTargetName, badStateDir } = createCliErrors(i18n);

if (import.meta.main) await main(process.argv.slice(2));

async function main(argv: string[]) {
  if (argv[0] === "--window") {
    host.ensureStateDir(badStateDir);
    runWindow(JSON.parse(argv[1]) as WindowConfig);
    return;
  }

  argv = applyLang({ argv, envName: "REPORTBOARD_LANG", i18n, onBad: (source, value) => usageError(i18n.M.badLang(source, value)) });
  // An agent that read an older skill still runs reply; it is told where its answer goes now
  if (argv[0] === "reply") fatal(i18n.M.replyRemoved);
  host.ensureStateDir(badStateDir);
  if (argv[0] === "--close") process.exit(host.closeTarget(requireTargetName(argv[1]), i18n.M.notOpen));
  if (argv[0] === "--list") {
    host.listTargets();
    return;
  }

  const receive = { messages: i18n.M, usageError, isTargetName: isValidTargetName, onTaken: noteReceived, transform: upgradeLegacySend };
  if (argv[0] === "wait") process.exit(await outbox.wait({ args: argv.slice(1), ...receive }));
  if (argv[0] === "watch") process.exit(await outbox.watch({ args: argv.slice(1), ...receive }));

  host.sweepStaleFiles();
  let target: string | null = null;
  let rest = argv;
  if (argv[0] === "--target") {
    target = requireTargetName(argv[1]);
    rest = argv.slice(2);
  }
  if (rest.length !== 1 || rest[0].startsWith("--")) usageError(i18n.M.oneFile);
  const path = checkedTextFile(rest[0], MAX_FILE_BYTES, i18n.M);
  process.exit(await openReport({ target, path }));
}

// A message sent from a section by a version before comments ("Edit with AI") and never taken. It is handed over in
// the shape of a send, with the section it came from, so it is not dropped (docs/design.md "コメントで AI に伝える", 7)
export function upgradeLegacySend(instruction: string): string {
  let sent: Record<string, unknown>;
  try {
    sent = JSON.parse(instruction);
  } catch {
    return instruction;
  }
  if (typeof sent !== "object" || sent === null || sent.thread === undefined || Array.isArray(sent.comments)) return instruction;
  const section = sent.section as { level?: number; heading?: string; row?: string } | undefined;
  const upgraded = {
    id: sent.id,
    target: sent.target,
    file: sent.file,
    instruction: typeof sent.instruction === "string" ? sent.instruction : "",
    comments: [],
    legacySection:
      section === undefined ? null : { level: section.level ?? 0, heading: section.heading ?? "", ...(section.row === undefined ? {} : { row: section.row }) },
    sentAt: sent.sentAt,
  };
  return JSON.stringify(upgraded, null, 2) + "\n";
}

// Note when the AI took a send, so the window can show it. The send has already been printed, so a failure here only
// loses the sign, never the send
function noteReceived(instruction: string): void {
  try {
    const { id, target, file, comments, sentAt, legacySection } = JSON.parse(instruction) as Record<string, unknown>;
    // A send from the old "AI と直す" has no place in the comments file
    if (legacySection !== undefined) return;
    if (typeof id !== "string" || typeof target !== "string" || typeof file !== "string" || !Array.isArray(comments) || typeof sentAt !== "string") return;
    markReceived({ home: HOME, reportPath: file, target, sendId: id, at: sentAt });
  } catch (error) {
    console.error(`could not note that the AI took the send: ${(error as Error).message}`);
  }
}

// ---------------- Showing the window ----------------

async function openReport(request: { target: string | null; path: string }): Promise<number> {
  if (request.target === null) return await showReport(request);
  // If two launches for the same name overlap, both decide "not open" and two windows open. Serialize with a per-name lock
  const target = request.target;
  const lock = await host.acquireTargetLock(target);
  if (!lock) {
    console.error(i18n.M.lockFailed(target, host.lockPath(target)));
    return 2;
  }
  try {
    return await showReport(request);
  } finally {
    host.releaseTargetLock(target);
  }
}

async function showReport(request: { target: string | null; path: string }): Promise<number> {
  const requestId = randomUUID();
  host.writeBoard(requestId, { path: request.path } satisfies Board);
  const url = host.buildUrl(requestId, i18n.lang);
  const existingPid = request.target === null ? null : host.findWindowPid(request.target);

  let child: ChildProcess | null = null;
  let logPath: string | null = null;
  if (existingPid !== null && request.target !== null) {
    host.writeReplaceRequest(request.target, { requestId, url, pid: existingPid });
  } else {
    const config: WindowConfig = { target: request.target, url, requestId, lang: i18n.lang };
    ({ child, logPath } = host.spawnWindow({ requestId, config }));
  }

  const ack = await host.waitForAck<Ack>({ requestId, child });
  if (ack === null) {
    host.discardUnreceived({ target: request.target, requestId, replaced: existingPid !== null });
    console.error(i18n.M.notShown(request.target, existingPid !== null) + (logPath ? `\nlog: ${logPath}` : ""));
    return 2;
  }
  const action = existingPid !== null ? "replaced" : "new";
  console.log(`opened target=${request.target ?? "(unnamed)"} pid=${ack.pid} ${action} file=${request.path}`);
  if (ack.failed !== null) {
    console.error(i18n.M.loadFailed(ack.failed));
    return 3;
  }
  return 0;
}

// ---------------- Window process ----------------

type CommentRequest =
  | { op: "add"; selection: Selection; body: string; shown: DiskStamp }
  | { op: "edit"; id: string; body: string }
  | { op: "delete"; id: string }
  | { op: "deleteLost"; ids: string[] }
  | { op: "reattach"; id: string; selection: Selection; shown: DiskStamp };

// What the window process does for the page, apart from the webview, so the preview (scripts/preview-report.ts) and
// the tests run the same code. Synchronous: Bun's event loop is stopped while the window runs
export function createReportWindow(config: { target: string | null; home: string; onRender?: (report: { title: string | null; path: string }) => void }) {
  const { target, home } = config;
  // The open file. Which version of the file the page shows is kept by the page and sent with every poll (docs/design.md
  // "書き換えた版を取りこぼさない"), so a rendering that failed or never reached the page is sent again on the next poll
  let currentPath: string | null = null;
  // The last rendering error written to the log, so a failure repeated on every poll is logged once
  let lastRenderError: string | null = null;
  // The text of the last rendering, on which the comments are placed and new selections are read
  let shownIndex: { stamp: DiskStamp; index: ReportIndex } | null = null;
  if (target !== null) outbox.prepare(target);

  // The comments as the page should show them. They change with the comments file (another window, a send, the AI
  // taking it), so, like the report, the page sends back the version it shows
  const commentsVersion = () => {
    if (currentPath === null) return null;
    const stamp = stampOf(commentsPath(home, currentPath));
    return `${stamp?.mtimeMs ?? "-"}:${stamp?.size ?? "-"}`;
  };
  const commentsNow = () => {
    // Taken before reading, so a change landing in between is sent again
    const version = commentsVersion();
    if (currentPath === null || shownIndex === null) return { comments: [], commentsError: null, delivery: null, commentsVersion: version };
    try {
      const data = readComments(home, currentPath);
      const comments = placeComments({ home, reportPath: currentPath, index: shownIndex.index, target, data });
      const delivery = target === null ? null : (data.sends[target] ?? null);
      return { comments, commentsError: null, delivery, commentsVersion: version };
    } catch (error) {
      if (!(error instanceof UnreadableComments)) throw error;
      return { comments: [], commentsError: { path: error.path }, delivery: null, commentsVersion: version };
    }
  };
  // The change marks of the last rendering. Every window records the versions it renders in the shared marks file
  // (lib/changeMarks.ts); the page sends back the marksVersion it shows, so a clear in another window reaches it too
  let shownBlocks: { stamp: DiskStamp; mtimeMs: number; blocks: ChangeBlocks } | null = null;
  const marksNow = () => {
    const version = currentPath === null ? null : marksVersion(home, currentPath);
    if (currentPath === null || shownBlocks === null) return { marks: null, marksError: null, marksVersion: version };
    try {
      const marks = recordMarks({ home, reportPath: currentPath, blocks: shownBlocks.blocks, mtimeMs: shownBlocks.mtimeMs });
      return { marks, marksError: null, marksVersion: version };
    } catch (error) {
      if (!(error instanceof UnreadableMarks)) throw error;
      return { marks: null, marksError: { path: error.path }, marksVersion: version };
    }
  };
  const renderNow = (path: string) => {
    const { index, ...report } = renderFile(path);
    shownIndex = { stamp: report.stamp, index };
    const blocks = changeBlocks(report.html);
    shownBlocks = { stamp: report.stamp, mtimeMs: report.modifiedAt, blocks };
    config.onRender?.({ title: report.title, path });
    // text: the report's text, from which the page takes the quote and context of a selection
    return { ...report, html: blocks.html, text: index.text, target, ...commentsNow(), ...marksNow() };
  };

  function open(path: string) {
    currentPath = path;
    return renderNow(path);
  }

  // A new rendering when the file on disk is not the version the page shows (shown), else the comments when they are
  // not the version the page shows (shownComments). Throws nothing: renderError says why the report could not be shown
  function poll(shown: DiskStamp, shownComments: string | null, shownMarks: string | null = null) {
    let report: ReturnType<typeof renderNow> | null = null;
    let renderError: string | null = null;
    let comments: ReturnType<typeof commentsNow> | null = null;
    let marks: ReturnType<typeof marksNow> | null = null;
    let missing = false;
    if (currentPath !== null) {
      try {
        const path = currentPath;
        const next = nextRendering({ path, shown, render: () => renderNow(path) });
        missing = next.missing;
        report = next.report;
        renderError = next.error?.message ?? null;
        if (next.error !== null && renderError !== lastRenderError) console.error(`could not render ${path}: ${next.error.stack}`);
        lastRenderError = renderError;
        if (next.unchanged && commentsVersion() !== shownComments) comments = commentsNow();
        if (next.unchanged && marksVersion(home, path) !== shownMarks) marks = marksNow();
      } catch (error) {
        const message = (error as Error).message;
        if (message !== lastRenderError) console.error(`could not read the comments: ${(error as Error).stack}`);
        lastRenderError = message;
        renderError = message;
      }
    }
    const waiting = target !== null && outbox.waiterAlive(target);
    return { report, renderError, comments, marks, missing, waiting };
  }

  // "Clear the change marks": what the page shows becomes the seen version. Only when the page shows the last rendering,
  // so marks the user has not seen yet are never cleared
  function clearChangeMarks(shown: DiskStamp) {
    if (currentPath === null || shownBlocks === null) return { ok: false, error: "not loaded" };
    if (!sameStamp(shownBlocks.stamp, shown)) return { ok: false, error: "changed" };
    try {
      const version = marksVersion(home, currentPath);
      const marks = clearMarks({ home, reportPath: currentPath, blocks: shownBlocks.blocks });
      return { ok: true, marks, marksError: null, marksVersion: version };
    } catch (error) {
      if (error instanceof UnreadableMarks) return { ok: false, error: "unreadable", path: error.path };
      return { ok: false, error: (error as Error).message };
    }
  }

  // "Read" on one mark: only that block's mark goes, and only when the page shows the last rendering
  function readChangeMark(b: number, shown: DiskStamp) {
    if (currentPath === null || shownBlocks === null) return { ok: false, error: "not loaded" };
    if (!sameStamp(shownBlocks.stamp, shown) || !Number.isInteger(b) || b < 0 || b >= shownBlocks.blocks.hashes.length) return { ok: false, error: "changed" };
    try {
      const version = marksVersion(home, currentPath);
      const { undo, ...marks } = readMark({ home, reportPath: currentPath, blocks: shownBlocks.blocks, b });
      return { ok: true, marks, undo, marksError: null, marksVersion: version };
    } catch (error) {
      if (error instanceof MarksMoved) return { ok: false, error: "changed" };
      if (error instanceof UnreadableMarks) return { ok: false, error: "unreadable", path: error.path };
      return { ok: false, error: (error as Error).message };
    }
  }

  // Taking back a "Read" with what readChangeMark returned
  function unreadChangeMark(undo: MarkUndo, shown: DiskStamp) {
    if (currentPath === null || shownBlocks === null) return { ok: false, error: "not loaded" };
    if (!sameStamp(shownBlocks.stamp, shown) || !Array.isArray(undo)) return { ok: false, error: "changed" };
    try {
      const version = marksVersion(home, currentPath);
      const marks = unreadMark({ home, reportPath: currentPath, blocks: shownBlocks.blocks, undo });
      return { ok: true, marks, marksError: null, marksVersion: version };
    } catch (error) {
      if (error instanceof MarksMoved) return { ok: false, error: "changed" };
      if (error instanceof UnreadableMarks) return { ok: false, error: "unreadable", path: error.path };
      return { ok: false, error: (error as Error).message };
    }
  }

  // Errors are returned, so the page can keep what the user wrote
  function comment(request: CommentRequest) {
    if (currentPath === null || shownIndex === null) return { ok: false, error: "not loaded" };
    const reportPath = currentPath;
    try {
      if (request.op === "add" || request.op === "reattach") {
        const shownMatches = sameStamp(shownIndex.stamp, request.shown);
        const selection = request.selection;
        if (request.op === "add") addComment({ home, reportPath, index: shownIndex.index, selection, shownMatches, body: request.body });
        else reattachComment({ home, reportPath, index: shownIndex.index, id: request.id, selection, shownMatches });
      } else if (request.op === "edit") editComment({ home, reportPath, id: request.id, body: request.body });
      else if (request.op === "deleteLost") removeLostComments({ home, reportPath, index: shownIndex.index, ids: request.ids });
      else removeComment({ home, reportPath, id: request.id });
      return { ok: true, ...commentsNow() };
    } catch (error) {
      if (error instanceof SelectionGone) return { ok: false, error: "gone" };
      if (error instanceof UnreadableComments) return { ok: false, error: "unreadable", path: error.path };
      return { ok: false, error: (error as Error).message };
    }
  }

  // "Send to AI": every comment, placed on the Markdown on disk now (it may be newer than the page shows), goes to the
  // outbox with the note. Only after that do the comments get their send mark (docs/design.md "送る順番")
  function send(payload: { instruction: string }) {
    if (target === null) return { ok: false, error: "unnamed" };
    if (currentPath === null) return { ok: false, error: "not loaded" };
    const reportPath = currentPath;
    const instruction = typeof payload?.instruction === "string" ? payload.instruction.trim() : "";
    let index: ReportIndex;
    try {
      index = renderFile(reportPath).index;
    } catch (error) {
      return { ok: false, error: "missing", detail: (error as Error).message };
    }
    try {
      const { comments, updated } = commentsToSend({ home, reportPath, index, target });
      if (comments.length === 0 && instruction === "") return { ok: false, error: "empty" };
      const sentAt = new Date().toISOString();
      const { id } = outbox.send(target, { file: reportPath, instruction, comments, sentAt });
      let markError: string | null = null;
      try {
        markSent({ home, reportPath, target, sendId: id, at: sentAt, updated });
      } catch (error) {
        markError = (error as Error).message;
        console.error(`sent, but could not mark the comments as sent: ${markError}`);
      }
      return { ok: true, sentAt, markError, waiting: outbox.waiterAlive(target), ...commentsNow() };
    } catch (error) {
      if (error instanceof UnreadableComments) return { ok: false, error: "unreadable", path: error.path };
      return { ok: false, error: (error as Error).message };
    }
  }

  return { open, poll, comment, send, clearChangeMarks, readChangeMark, unreadChangeMark, currentPath: () => currentPath };
}

function runWindow(config: WindowConfig) {
  host.registerWindow(config.target);
  const webview = new Webview();
  const report = createReportWindow({
    target: config.target,
    home: HOME,
    onRender: ({ title, path }) => {
      webview.title = `${title ?? basename(path)} — reportboard${config.target === null ? "" : ` ${config.target}`}`;
    },
  });
  webview.title = config.target === null ? "reportboard" : `reportboard — ${config.target}`;
  webview.size = { width: 1440, height: 900, hint: SizeHint.NONE };
  installEditMenu(config.lang, "reportboard");
  // For verification: inject a script that drives the page in the real window (docs/reportboard-development.md). Not used normally
  const devInit = process.env.REPORTBOARD_DEV_INIT_SCRIPT;
  if (devInit) webview.init(readFileSync(devInit, "utf8"));

  // Errors are returned, not thrown: webview-bun turns a thrown Error into "{}" and the message is lost
  webview.bind("__reportboardLoad", (rid: string) => {
    try {
      return report.open(host.takeBoard<Board>(rid).path);
    } catch (error) {
      return { error: (error as Error).message };
    }
  });

  webview.bind("__reportboardReady", (rid: string, failed: string | null) => {
    host.writeAck(rid, { pid: process.pid, failed: failed ?? null } satisfies Ack);
  });

  // Called by the page every 500 ms with the version of the report and of the comments it shows. Nothing here may throw
  // past the replace request: a thrown error loses the whole answer
  webview.bind("__reportboardPoll", (shown: DiskStamp = null, shownComments: string | null = null, shownMarks: string | null = null) => {
    let replaceUrl: string | null = null;
    try {
      replaceUrl = config.target === null ? null : host.takeReplaceRequest(config.target);
    } catch (error) {
      console.error(`could not read the replace request: ${(error as Error).message}`);
    }
    return { replaceUrl, ...report.poll(shown, shownComments, shownMarks) };
  });

  webview.bind("__reportboardComment", (request: CommentRequest) => report.comment(request));
  webview.bind("__reportboardSendComments", (payload: { instruction: string }) => report.send(payload));
  webview.bind("__reportboardClearMarks", (shown: DiskStamp) => report.clearChangeMarks(shown));
  webview.bind("__reportboardReadMark", (b: number, shown: DiskStamp) => report.readChangeMark(b, shown));
  webview.bind("__reportboardUnreadMark", (undo: MarkUndo, shown: DiskStamp) => report.unreadChangeMark(undo, shown));

  // The page reports here what went wrong on its side, so it reaches the window's log
  webview.bind("__reportboardLog", (text: string) => {
    console.error(`page: ${text}`);
  });

  // Links leave the window. Web pages open in the browser. A local file is only revealed in Finder, never opened,
  // because `open` would launch an app or a script that a link in the Markdown points at
  webview.bind("__reportboardOpen", (href: string) => {
    const args = openArgsFor(href, report.currentPath());
    if (args === null) return { ok: false };
    const result = spawnSync("open", args);
    return { ok: result.status === 0 };
  });

  // ⌘W. webview-bun exposes no way to stop run() from outside, so clean up and exit the whole process
  webview.bind("__reportboardClose", () => {
    host.cleanupWindow(config);
    process.exit(0);
  });

  webview.navigate(config.url);
  webview.run();
  host.cleanupWindow(config);
}

// stamp: the version rendered, which the page sends back with each poll. Taken before reading, so a write landing in
// between makes the next poll render again rather than be missed
function renderFile(path: string) {
  const stat = statSync(path);
  const markdown = readFileSync(path, "utf8");
  const stamp = { mtimeMs: stat.mtimeMs, size: stat.size };
  return { path, name: basename(path), dir: dirname(path), modifiedAt: stat.mtimeMs, stamp, ...renderReport(markdown, { baseDir: dirname(path) }) };
}

export function openArgsFor(href: string, reportPath: string | null): string[] | null {
  if (/^(https?:\/\/|mailto:)/i.test(href)) return [href];
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || reportPath === null) return null;
  const path = resolve(dirname(reportPath), decodeURIComponent(href.split("#")[0]));
  return existsSync(path) ? ["-R", path] : null;
}

// What a poll sends for the report: a new rendering when the file on disk is not the version the page shows (shown).
// Nothing is remembered here, so when rendering fails, the next poll tries again. unchanged: the page is up to date
export function nextRendering<R>(params: { path: string; shown: DiskStamp; render: () => R }): {
  report: R | null;
  error: Error | null;
  missing: boolean;
  unchanged: boolean;
} {
  const stamp = stampOf(params.path);
  if (stamp === null) return { report: null, error: null, missing: true, unchanged: false };
  if (sameStamp(stamp, params.shown)) return { report: null, error: null, missing: false, unchanged: true };
  try {
    return { report: params.render(), error: null, missing: false, unchanged: false };
  } catch (error) {
    return { report: null, error: error as Error, missing: false, unchanged: false };
  }
}

