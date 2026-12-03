// A lock between processes: a directory made with mkdir (atomic), holding the owner's token. How long to wait and how
// to sleep between tries are the caller's
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { isErrorCode, mtimeOf } from "./files.ts";

const ownerFile = (lock: string) => join(lock, "owner");

function ownerOf(lock: string): string {
  try {
    return readFileSync(ownerFile(lock), "utf8");
  } catch (error) {
    // Made but its owner not written yet, or the owner was killed in between
    if (isErrorCode(error, "ENOENT")) return "";
    throw error;
  }
}

// Returns the token to release it with, or null while another holds it. A lock older than staleMs was left by a
// killed process and is taken over
export function tryLock(lock: string, staleMs: number): string | null {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      mkdirSync(lock);
    } catch (error) {
      if (!isErrorCode(error, "EEXIST")) throw error;
      if (breakIfStale(lock, staleMs)) continue;
      return null;
    }
    const token = `${process.pid}-${randomUUID()}`;
    try {
      writeFileSync(ownerFile(lock), token);
    } catch (error) {
      // Left in place, a lock with no owner would make every other process wait until it goes stale
      rmSync(lock, { recursive: true, force: true });
      throw error;
    }
    return token;
  }
  return null;
}

// Only removes the lock while it is still the holder's: one taken over as stale and made again by another is left alone
export function releaseLock(lock: string, token: string): void {
  try {
    if (ownerOf(lock) === token) rmSync(lock, { recursive: true, force: true });
  } catch (error) {
    if (!isErrorCode(error, "ENOENT")) throw error;
  }
}

// Two processes that both find the same stale lock must not both remove it: the second would remove the lock the
// first has just made. So the removal is done holding <lock>.break, after checking the lock is still the one found stale
// (same mtime and owner; making a lock and writing its owner both change the mtime)
function breakIfStale(lock: string, staleMs: number): boolean {
  const seenAt = mtimeOf(lock);
  if (seenAt === null) return true;
  if (Date.now() - seenAt <= staleMs) return false;
  const seenOwner = ownerOf(lock);
  const breaker = `${lock}.break`;
  try {
    mkdirSync(breaker);
  } catch (error) {
    if (!isErrorCode(error, "EEXIST")) throw error;
    // Holding it takes microseconds; an old one was left by a process killed while holding it
    const breakerAt = mtimeOf(breaker);
    if (breakerAt !== null && Date.now() - breakerAt > staleMs) rmSync(breaker, { recursive: true, force: true });
    return false;
  }
  try {
    if (mtimeOf(lock) !== seenAt || ownerOf(lock) !== seenOwner) return false;
    rmSync(lock, { recursive: true, force: true });
    return true;
  } finally {
    rmSync(breaker, { recursive: true, force: true });
  }
}
