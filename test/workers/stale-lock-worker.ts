// Run by test/lock.test.ts: at startAt (ms since the epoch), takes the lock (finding it stale, together with the other
// workers), and while holding it creates a marker with O_EXCL, so two holders at once would fail.
// usage: bun stale-lock-worker.ts <lock> <marker> <startAt>
import { rmSync, writeFileSync } from "node:fs";
import { releaseLock, tryLock } from "../../lib/lock.ts";

const [lock, marker, startAt] = process.argv.slice(2);
await Bun.sleep(Math.max(0, Number(startAt) - Date.now()));
const deadline = Date.now() + 20_000;
let token = tryLock(lock, 5_000);
while (token === null) {
  if (Date.now() > deadline) throw new Error("lock timed out");
  await Bun.sleep(1);
  token = tryLock(lock, 5_000);
}
writeFileSync(marker, String(process.pid), { flag: "wx" });
await Bun.sleep(20);
rmSync(marker);
releaseLock(lock, token);
