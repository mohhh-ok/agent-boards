#!/usr/bin/env bun
// For verification: serves reportboard.html over http with the window process's own code behind it
// (createReportWindow in reportboard.ts), so a browser (headless WebKit) can use the page without the webview window.
//   bun scripts/preview-report.ts <file.md> [--port <n>] [--lang ja|en] [--target <name> | --unnamed] [--home <dir>]
// Comments are kept under --home (default: a new directory under /tmp/agent-boards), never in ~/.reportboard.
// "Send to AI" writes to the outbox of --target (default "preview"), so `reportboard wait --target <name>` prints what was sent.
// The page polls the file like the window does: edit the Markdown to see the reload, the change marks and comments
// being placed again. See docs/reportboard-development.md "Verifying"
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createReportWindow } from "../reportboard.ts";

const args = process.argv.slice(2);
const option = (name: string) => {
  const at = args.indexOf(name);
  return at === -1 ? null : (args.splice(at, 2)[1] ?? null);
};
const flag = (name: string) => {
  const at = args.indexOf(name);
  if (at !== -1) args.splice(at, 1);
  return at !== -1;
};
const port = Number(option("--port") ?? "4177");
const lang = option("--lang") === "en" ? "en" : "ja";
const unnamed = flag("--unnamed");
const target = unnamed ? null : (option("--target") ?? "preview");
const homeArg = option("--home");
const [input] = args;
if (input === undefined) {
  console.error("usage: bun scripts/preview-report.ts <file.md> [--port <n>] [--lang ja|en] [--target <name> | --unnamed] [--home <dir>]");
  process.exit(1);
}
mkdirSync("/tmp/agent-boards", { recursive: true });
const home = homeArg === null ? mkdtempSync("/tmp/agent-boards/preview-home-") : resolve(homeArg);
const path = resolve(input);
const report = createReportWindow({ target, home });

// The bound functions become requests to this server; their answers are what the window process would return
const stubs = `<script>
for (const name of ["__reportboardLoad", "__reportboardReady", "__reportboardPoll", "__reportboardComment", "__reportboardSendComments", "__reportboardLog", "__reportboardOpen", "__reportboardClose"]) {
  window[name] = async (...args) => (await fetch("/bind/" + name, { method: "POST", body: JSON.stringify(args) })).json();
}
</script>`;
const enterKey = readFileSync(resolve(import.meta.dir, "../enterKey.js"), "utf8");
const page = () =>
  readFileSync(resolve(import.meta.dir, "../reportboard.html"), "utf8")
    .replace('<script src="enterKey.js"></script>', () => `<script>${enterKey}</script>`)
    .replace("<script>", `${stubs}\n<script>`);

const binds: Record<string, (...a: never[]) => unknown> = {
  __reportboardLoad: () => {
    try {
      return report.open(path);
    } catch (error) {
      return { error: (error as Error).message };
    }
  },
  __reportboardReady: () => null,
  __reportboardPoll: (shown, shownComments) => ({ replaceUrl: null, ...report.poll(shown, shownComments) }),
  __reportboardComment: (request) => report.comment(request),
  __reportboardSendComments: (payload) => report.send(payload),
  __reportboardLog: (text) => {
    console.error(`page: ${text}`);
    return null;
  },
  __reportboardOpen: (href) => {
    console.error(`open: ${href}`);
    return { ok: false };
  },
  __reportboardClose: () => null,
};

Bun.serve({
  port,
  hostname: "127.0.0.1",
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/") return new Response(page(), { headers: { "content-type": "text/html; charset=utf-8" } });
    const bind = url.pathname.startsWith("/bind/") ? binds[url.pathname.slice("/bind/".length)] : undefined;
    if (bind === undefined || request.method !== "POST") return new Response("not found", { status: 404 });
    const params = (await request.json()) as never[];
    return Response.json(bind(...params) ?? null);
  },
});
console.log(`http://127.0.0.1:${port}/?rid=preview&lang=${lang}`);
console.log(`file: ${path}`);
console.log(`comments: ${home}`);
console.log(`target: ${target ?? "(unnamed)"}`);
