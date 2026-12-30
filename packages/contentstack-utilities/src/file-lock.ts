import { closeSync, openSync, statSync, unlinkSync } from 'fs';

const STALE_AFTER_MS = 5_000;
const GIVE_UP_AFTER_MS = 3_000;
const RETRY_EVERY_MS = 15;

const held = new Set<string>();

function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function tryAcquire(lockPath: string): 'acquired' | 'busy' | 'unavailable' {
  try {
    closeSync(openSync(lockPath, 'wx'));
    return 'acquired';
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    // Windows reports EPERM while another process is still deleting the lock.
    if (code === 'EEXIST' || (code === 'EPERM' && process.platform === 'win32')) return 'busy';
    // Anything else (missing folder, read-only disk) means locking cannot work here.
    return 'unavailable';
  }
}

/** Removes a lock whose owner died before releasing it. */
function removeIfStale(lockPath: string): void {
  try {
    if (Date.now() - statSync(lockPath).mtimeMs > STALE_AFTER_MS) unlinkSync(lockPath);
  } catch {
    /* another process released or removed it first */
  }
}

/**
 * Runs `action` while holding `<filePath>.lock`, so read-then-write updates from parallel processes do not
 * overwrite each other. If the lock cannot be taken, the action still runs, as it did before locking existed.
 */
export function withFileLock<T>(filePath: string, action: () => T): T {
  const lockPath = `${filePath}.lock`;
  if (held.has(lockPath)) return action();

  const deadline = Date.now() + GIVE_UP_AFTER_MS;
  let state = tryAcquire(lockPath);
  while (state === 'busy' && Date.now() < deadline) {
    removeIfStale(lockPath);
    pause(RETRY_EVERY_MS);
    state = tryAcquire(lockPath);
  }
  if (state !== 'acquired') return action();

  held.add(lockPath);
  try {
    return action();
  } finally {
    held.delete(lockPath);
    try {
      unlinkSync(lockPath);
    } catch {
      /* already removed as stale by another process */
    }
  }
}
