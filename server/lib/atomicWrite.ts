import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

/**
 * Unique scratch path for an atomic replace. A pid-only suffix collides when
 * two requests in one process write the same archive at once: the loser's
 * rename then fails with ENOENT because the winner already moved the temp file.
 */
export function tempPathFor(target: string): string {
  return `${target}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
}

/**
 * Serialises read-modify-write callers per target. Unique temp names alone are
 * not enough on Windows, where two concurrent renames onto one existing file
 * fail with EPERM. Keeping one queue per file makes the last writer win cleanly.
 */
const queues = new Map<string, Promise<unknown>>();

const RENAME_ATTEMPTS = 5;
const RENAME_BACKOFF_MS = 20;

function isTransientRenameError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Windows can reject a rename with EPERM while a scanner or another process
 * briefly holds the target, even when writes are serialised in-process. Retry
 * only those transient codes; a missing temp file or bad path must fail fast.
 */
export async function renameWithRetry(
  rename: (from: string, to: string) => Promise<void>,
  from: string,
  to: string,
  pause: (ms: number) => Promise<void> = sleep
): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      if (attempt >= RENAME_ATTEMPTS - 1 || !isTransientRenameError(error)) {
        throw error;
      }
      await pause(RENAME_BACKOFF_MS * (attempt + 1));
    }
  }
}

/** Runs one file operation after all earlier operations on that target. */
async function enqueue<T>(target: string, task: () => Promise<T>): Promise<T> {
  const previous = queues.get(target) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(task);
  queues.set(target, run);
  try {
    return await run;
  } finally {
    if (queues.get(target) === run) queues.delete(target);
  }
}

/** Must be called from inside the target's queue. */
async function writeJson(target: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(target), { recursive: true });
  const temp = tempPathFor(target);
  await fs.writeFile(temp, JSON.stringify(value), 'utf8');
  try {
    await renameWithRetry(fs.rename, temp, target);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

/** Writes a JSON value via a unique temp file, then atomically replaces target. */
export async function writeJsonAtomic(
  target: string,
  value: unknown
): Promise<void> {
  await enqueue(target, () => writeJson(target, value));
}

/**
 * Serialises the complete read-modify-write sequence for one JSON file. Atomic
 * rename alone cannot prevent two callers from merging against the same stale
 * snapshot and losing one caller's records. The fallback is used only when the
 * file does not exist; malformed or unreadable existing JSON fails loudly.
 */
export async function updateJsonAtomic<T>(
  target: string,
  fallback: T,
  updater: (current: T) => T | Promise<T>
): Promise<T> {
  return enqueue(target, async () => {
    let current = fallback;
    try {
      current = JSON.parse(await fs.readFile(target, 'utf8')) as T;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const next = await updater(current);
    await writeJson(target, next);
    return next;
  });
}
