import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readComments } from "../lib/comments.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "agent-boards-concurrency-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function runAll(commands: string[][]) {
  const procs = commands.map((cmd) => Bun.spawn(["bun", ...cmd], { stdout: "pipe", stderr: "pipe" }));
  return Promise.all(procs.map(async (p) => ({ code: await p.exited, stderr: await new Response(p.stderr).text() })));
}

test("launches for the same name that overlap all get the lock in turn, without crashing", async () => {
  const worker = join(import.meta.dir, "workers/lock-worker.ts");
  const stateDir = join(dir, "state");
  const results = await runAll(Array.from({ length: 6 }, () => [worker, stateDir, "150"]));
  for (const r of results) expect({ code: r.code, stderr: r.stderr }).toEqual({ code: 0, stderr: "" });
}, 60_000);

test("windows writing comments on one report at the same time lose none", async () => {
  const worker = join(import.meta.dir, "workers/comment-worker.ts");
  const report = "/reports/race.md";
  const tags = ["w1", "w2", "w3", "w4"];
  const results = await runAll(tags.map((tag) => [worker, dir, report, "40", tag]));
  for (const r of results) expect({ code: r.code, stderr: r.stderr }).toEqual({ code: 0, stderr: "" });
  const bodies = readComments(dir, report).comments.map((c) => c.body);
  expect(bodies).toHaveLength(4 * 40);
  for (const tag of tags) for (let i = 0; i < 40; i++) expect(bodies).toContain(`${tag}-${i}`);
}, 60_000);
