#!/usr/bin/env bun
// For verification: serves reportboard.html over http with the window process's own code behind it
// (createReportWindow in reportboard.ts), so a browser (headless WebKit) can use the page without the webview window.
//   bun scripts/preview-report.ts <file.md> [--port <n>] [--lang ja|en] [--target <name> | --unnamed] [--home <dir>]
// --port 0 takes a free port the system gives; the first line printed is the page's URL with it.
// Comments are kept under --home (default: a new directory under /tmp/agent-boards), never in ~/.reportboard.
// "Send to AI" writes to the outbox of --target (default "preview"), so `reportboard wait --target <name>` prints what was sent.
// The page polls the file like the window does: edit the Markdown to see the reload, the change marks and comments
// being placed again. See docs/reportboard-development.md "Verifying"
import { mkdirSync, mkdtempSync } from "node:fs";
import { resolve } from "node:path";
import { createReportWindow } from "../reportboard.ts";
import { pageWithScripts } from "./inline-scripts.ts";

// The bound functions write comments and the outbox. A page from another site open in the same browser could post to
// 127.0.0.1, and a DNS name rebound to 127.0.0.1 could read the answers: only this server's own page may call them.
// A cross-site form can post only a "simple" content type, so requiring application/json also keeps those out
export function bindRefusal(request: Request, port: number): Response | null {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!hosts.includes(request.headers.get("host") ?? "")) return new Response("forbidden", { status: 403 });
  const origin = request.headers.get("origin");
  if (origin !== null && !hosts.some((host) => origin === `http://${host}`)) return new Response("forbidden", { status: 403 });
  if (request.method === "POST" && request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return new Response("unsupported media type", { status: 415 });
  }
  return null;
}

if (import.meta.main) {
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
for (const name of ["__reportboardLoad", "__reportboardReady", "__reportboardPoll", "__reportboardComment", "__reportboardSendComments", "__reportboardClearMarks", "__reportboardReadMark", "__reportboardUnreadMark", "__reportboardLog", "__reportboardOpen", "__reportboardClose"]) {
  window[name] = async (...args) => (await fetch("/bind/" + name, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(args) })).json();
}
</script>`;
  const page = () => pageWithScripts("reportboard.html").replace("<script>", `${stubs}\n<script>`);

  const binds: Record<string, (...a: never[]) => unknown> = {
    __reportboardLoad: () => {
      try {
        return report.open(path);
      } catch (error) {
        return { error: (error as Error).message };
      }
    },
    __reportboardReady: () => null,
    __reportboardPoll: (shown, shownComments, shownMarks) => ({ replaceUrl: null, ...report.poll(shown, shownComments, shownMarks) }),
    __reportboardComment: (request) => report.comment(request),
    __reportboardSendComments: (payload) => report.send(payload),
    __reportboardClearMarks: (shown) => report.clearChangeMarks(shown),
    __reportboardReadMark: (b, shown) => report.readChangeMark(b, shown),
    __reportboardUnreadMark: (undo, shown) => report.unreadChangeMark(undo, shown),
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

  // --port 0: the system gives a port that is free, printed in the first line
  const server = Bun.serve({
    port,
    hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/") return new Response(page(), { headers: { "content-type": "text/html; charset=utf-8" } });
      if (url.pathname.startsWith("/bind/")) {
        const refusal = bindRefusal(request, server.port!);
        if (refusal !== null) return refusal;
      }
      const bind = url.pathname.startsWith("/bind/") ? binds[url.pathname.slice("/bind/".length)] : undefined;
      if (bind === undefined || request.method !== "POST") return new Response("not found", { status: 404 });
      const params = (await request.json()) as never[];
      return Response.json(bind(...params) ?? null);
    },
  });
  console.log(`http://127.0.0.1:${server.port}/?rid=preview&lang=${lang}`);
  console.log(`file: ${path}`);
  console.log(`comments: ${home}`);
  console.log(`target: ${target ?? "(unnamed)"}`);
}
