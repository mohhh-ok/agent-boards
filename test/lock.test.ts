import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { releaseLock, tryLock } from "../lib/lock.ts";

let dir: string;
let lock: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "agent-boards-lock-"));
  lock = join(dir, "x.lock");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function leaveStaleLock() {
  mkdirSync(lock);
  writeFileSync(join(lock, "owner"), "a killed process");
  const old = new Date(Date.now() - 60 * 60 * 1000);
  utimesSync(lock, old, old);
}

test("only one holder until it releases", () => {
  const token = tryLock(lock, 10_000);
  expect(token).not.toBeNull();
  expect(tryLock(lock, 10_000)).toBeNull();
  releaseLock(lock, token as string);
  expect(existsSync(lock)).toBe(false);
  expect(tryLock(lock, 10_000)).not.toBeNull();
});

test("a lock left by a killed process is taken over", () => {
  leaveStaleLock();
  expect(tryLock(lock, 10_000)).not.toBeNull();
});

test("a fresh lock is not taken over", () => {
  mkdirSync(lock);
  writeFileSync(join(lock, "owner"), "someone");
  expect(tryLock(lock, 10_000)).toBeNull();
});

test("a holder whose lock was taken over as stale does not release the new holder's lock", () => {
  const first = tryLock(lock, 10_000) as string;
  const old = new Date(Date.now() - 60 * 60 * 1000);
  utimesSync(lock, old, old);
  const second = tryLock(lock, 10_000);
  expect(second).not.toBeNull();
  releaseLock(lock, first);
  expect(existsSync(lock)).toBe(true);
  expect(tryLock(lock, 10_000)).toBeNull();
});

// The umask makes mkdir create a lock its maker cannot write the owner into; root writes anyway, so it is skipped there
test.skipIf(process.getuid?.() === 0)("a lock whose owner could not be written is removed, not left for others to wait on", () => {
  const umask = process.umask(0o222);
  try {
    expect(() => tryLock(lock, 10_000)).toThrow();
  } finally {
    process.umask(umask);
  }
  expect(existsSync(lock)).toBe(false);
  expect(tryLock(lock, 10_000)).not.toBeNull();
});

test("a breaker left by a process killed while taking over is cleared", () => {
  leaveStaleLock();
  mkdirSync(`${lock}.break`);
  const old = new Date(Date.now() - 60 * 60 * 1000);
  utimesSync(`${lock}.break`, old, old);
  expect(tryLock(lock, 10_000)).toBeNull();
  expect(tryLock(lock, 10_000)).not.toBeNull();
});

test("processes finding the same stale lock at once never hold it together", async () => {
  const worker = join(import.meta.dir, "workers/stale-lock-worker.ts");
  for (let round = 0; round < 3; round++) {
    leaveStaleLock();
    const startAt = String(Date.now() + 700);
    const procs = Array.from({ length: 8 }, () => Bun.spawn(["bun", worker, lock, join(dir, "holder"), startAt], { stdout: "pipe", stderr: "pipe" }));
    const results = await Promise.all(procs.map(async (p) => ({ code: await p.exited, stderr: await new Response(p.stderr).text() })));
    for (const r of results) expect(r).toEqual({ code: 0, stderr: "" });
    expect(existsSync(lock)).toBe(false);
  }
}, 60_000);
