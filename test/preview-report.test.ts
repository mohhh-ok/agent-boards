import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { bindRefusal } from "../scripts/preview-report.ts";

const PORT = 4177;
const post = (headers: Record<string, string>) => new Request(`http://127.0.0.1:${PORT}/bind/__reportboardPoll`, { method: "POST", headers, body: "[]" });

describe("who may call the bound functions", () => {
  test("the server's own page", () => {
    expect(bindRefusal(post({ host: `127.0.0.1:${PORT}`, origin: `http://127.0.0.1:${PORT}`, "content-type": "application/json" }), PORT)).toBeNull();
    expect(bindRefusal(post({ host: `localhost:${PORT}`, "content-type": "application/json; charset=utf-8" }), PORT)).toBeNull();
  });

  test("another host name (a DNS name rebound to 127.0.0.1) is refused", () => {
    expect(bindRefusal(post({ host: `evil.example:${PORT}`, "content-type": "application/json" }), PORT)?.status).toBe(403);
    expect(bindRefusal(post({ host: "127.0.0.1:1", "content-type": "application/json" }), PORT)?.status).toBe(403);
  });

  test("a page from another origin is refused", () => {
    expect(bindRefusal(post({ host: `127.0.0.1:${PORT}`, origin: "https://evil.example", "content-type": "application/json" }), PORT)?.status).toBe(403);
    expect(bindRefusal(post({ host: `127.0.0.1:${PORT}`, origin: "null", "content-type": "application/json" }), PORT)?.status).toBe(403);
  });

  test("a post that is not JSON (what a cross-site form can send) is refused", () => {
    expect(bindRefusal(post({ host: `127.0.0.1:${PORT}`, "content-type": "text/plain" }), PORT)?.status).toBe(415);
    expect(bindRefusal(post({ host: `127.0.0.1:${PORT}` }), PORT)?.status).toBe(415);
  });
});

describe("the running server", () => {
  let port: number;
  let dir: string;
  let server: Bun.Subprocess<"ignore", "pipe", "pipe">;
  // Port 0: the system gives a free one, so a server another program runs on this machine is never the one answering
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "preview-report-"));
    writeFileSync(join(dir, "report.md"), "# Report\n\nText.\n");
    server = Bun.spawn(["bun", resolve(import.meta.dir, "../scripts/preview-report.ts"), join(dir, "report.md"), "--port", "0", "--home", join(dir, "home")], { stdout: "pipe", stderr: "pipe" });
    let printed = "";
    const decoder = new TextDecoder();
    for await (const chunk of server.stdout) {
      printed += decoder.decode(chunk, { stream: true });
      const url = /^http:\/\/127\.0\.0\.1:(\d+)\//m.exec(printed);
      if (url !== null) {
        port = Number(url[1]);
        return;
      }
    }
    throw new Error(`the preview server did not start: ${await new Response(server.stderr).text()}`);
  });
  afterAll(() => {
    server.kill();
    rmSync(dir, { recursive: true, force: true });
  });

  test("the page's calls carry application/json and are answered", async () => {
    const html = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    expect(html).toContain('"Content-Type": "application/json"');
    const answer = await fetch(`http://127.0.0.1:${port}/bind/__reportboardReady`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "[]" });
    expect(answer.status).toBe(200);
  });

  test("a call from another origin or without JSON is refused", async () => {
    const url = `http://127.0.0.1:${port}/bind/__reportboardReady`;
    expect((await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://evil.example" }, body: "[]" })).status).toBe(403);
    expect((await fetch(url, { method: "POST", headers: { "Content-Type": "text/plain" }, body: "[]" })).status).toBe(415);
  });
});
