// Small file helpers with no imports but Node's own and guards.mts (which imports nothing), so cheap modules (the stable launcher, run on every command) can
// use them without loading the key store: the rename that retries, the move with a copy fallback, the atomic file
// write (writeFileAtomic, writeJsonAtomic) and the lock file (withFileLock) behind the state lock, the wiki locks, the
// bake-off lock and the credit-hold lock.
import { randomBytes } from 'node:crypto';
import {
  closeSync, copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, writeSync,
} from 'node:fs';
import path from 'node:path';
import { errorCode, errorMessage } from '../guards.mts';

/** Rename failures that a virus scanner or indexer holding the file for a moment can cause on Windows. */
const RETRY_CODES: ReadonlySet<unknown> = new Set(['EPERM', 'EBUSY', 'EACCES']);
/** Elsewhere EPERM and EACCES are real permission errors: only a busy file is worth waiting for. */
const POSIX_RETRY_CODES: ReadonlySet<unknown> = new Set(['EBUSY']);
const RENAME_DELAYS_MS = Object.freeze([10, 20, 40, 80, 160, 320]);

/** Block this thread for `ms` without spinning (synchronous code: rename retries, lock waits). 0 or less returns at once. */
export function sleepSync(ms: number) {
  if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * `renameSync` that retries a few times with a short backoff on EPERM/EBUSY/EACCES on Windows (EBUSY only elsewhere),
 * so a transient antivirus or indexer lock does not lose the file. Other errors, and the last failure, throw.
 */
export function renameWithRetry(from: string, to: string, { rename = renameSync, sleep = sleepSync, delaysMs = RENAME_DELAYS_MS, platform = process.platform }: { rename?: typeof renameSync; sleep?: (ms: number) => void; delaysMs?: readonly number[]; platform?: string } = {}) {
  const retry = platform === 'win32' ? RETRY_CODES : POSIX_RETRY_CODES;
  for (let attempt = 0; ; attempt++) {
    try {
      rename(from, to);
      return;
    } catch (err) {
      if (!retry.has(errorCode(err)) || attempt >= delaysMs.length) throw err;
      sleep(delaysMs[attempt]);
    }
  }
}

/** Copy a file or a folder tree (regular files and folders only: a link or anything else is refused), checking each file's size. */
function copyTree(from: string, to: string) {
  const st = lstatSync(from);
  if (st.isDirectory()) {
    mkdirSync(to, { recursive: true });
    for (const name of readdirSync(from)) copyTree(path.join(from, name), path.join(to, name));
    return;
  }
  if (!st.isFile()) throw Object.assign(new Error(`${from} is not a file or a folder, so it is not copied`), { code: 'ENOTFILE' });
  copyFileSync(from, to);
  const copied = lstatSync(to).size;
  if (copied !== st.size) throw Object.assign(new Error(`the copy of ${from} has ${copied} bytes, not ${st.size}`), { code: 'ECOPYSIZE' });
}

/**
 * Move a file or folder: `renameWithRetry`, and when the rename is still refused with EPERM, EACCES or EBUSY (a
 * watched folder on Windows: an indexer, an editor or a dev server holds a handle) copy it instead: every file copied
 * and its size checked, then the source removed. A copy that fails (or comes out short) removes what it wrote and
 * throws. A source that cannot be removed afterwards stays where it is: the move still counts, and `removeError` says
 * why (the caller warns). Other rename errors throw as they are.
 * @param to `to` must not exist
 */
export function moveWithFallback(from: string, to: string, { rename = renameSync, sleep = sleepSync, delaysMs = RENAME_DELAYS_MS, remove = rmSync }: { rename?: typeof renameSync; sleep?: (ms: number) => void; delaysMs?: readonly number[]; remove?: typeof rmSync } = {}): { copied: false } | { copied: true; renameError: unknown; removeError?: string } {
  try {
    renameWithRetry(from, to, { rename, sleep, delaysMs });
    return { copied: false };
  } catch (err) {
    const code = errorCode(err);
    if (!RETRY_CODES.has(code)) throw err;
    // never copy into something that is already there (renaming onto an existing folder fails with EPERM on Windows)
    if (existsSync(to)) throw err;
    try {
      copyTree(from, to);
    } catch (copyErr) {
      try {
        rmSync(to, { recursive: true, force: true });
      } catch {
        // best effort: a partial copy that cannot be removed now is cleared by the next move into place
      }
      throw copyErr;
    }
    try {
      remove(from, { recursive: true, force: true });
      return { copied: true, renameError: code };
    } catch (removeErr) {
      return { copied: true, renameError: code, removeError: String(errorCode(removeErr) ?? errorMessage(removeErr) ?? 'error') };
    }
  }
}

// ------------------------------------------------------------------------------------------ atomic writes

/**
 * Write `data` to `file` atomically: a temp file (`<name>.<pid>.<random>.tmp`), then a rename that retries transient
 * Windows locks (renameWithRetry), so a reader never sees half a file and an interrupted write leaves the old one. The
 * file's folder is made when missing. The temp file sits next to `file` unless `tmpDir` names another folder (so a
 * committed folder never holds a stray temp file after a crash); when that rename crosses volumes (EXDEV, for example
 * `.pixelriver` is a junction to another drive) the temp file is staged next to the target instead, under a
 * dot-prefixed name. A failed write removes its temp files and throws the file system error as it is.
 * @param [opts] `mode`: the permission bits of the new
 *   file; `rename` is a test hook
 */
export function writeFileAtomic(file: string, data: string | Uint8Array, { mode, tmpDir, rename }: { mode?: number; tmpDir?: string; rename?: typeof renameSync } = {}) {
  const targetDir = path.dirname(file);
  const stamp = `${process.pid}.${randomBytes(4).toString('hex')}`;
  const renameOpts = rename ? { rename } : undefined;
  const temps = [];
  try {
    mkdirSync(targetDir, { recursive: true });
    if (tmpDir) mkdirSync(tmpDir, { recursive: true });
    const first = path.join(tmpDir ?? targetDir, `${path.basename(file)}.${stamp}.tmp`);
    temps.push(first);
    writeFileSync(first, data, { mode });
    try {
      renameWithRetry(first, file, renameOpts);
    } catch (err) {
      if (errorCode(err) !== 'EXDEV' || !tmpDir) throw err;
      rmSync(first, { force: true }); // the cross-volume copy is no longer needed
      const local = path.join(targetDir, `.${path.basename(file)}.${stamp}.tmp`);
      temps.push(local);
      writeFileSync(local, data, { mode });
      renameWithRetry(local, file, renameOpts);
    }
  } catch (err) {
    for (const tmp of temps) {
      try {
        rmSync(tmp, { force: true });
      } catch {
        // best effort
      }
    }
    throw err;
  }
}

/**
 * `writeFileAtomic` of `data` as JSON: two-space indent and a final newline.
 */
export function writeJsonAtomic(file: string, data: unknown, opts?: { mode?: number; tmpDir?: string; rename?: typeof renameSync }) {
  writeFileAtomic(file, `${JSON.stringify(data, null, 2)}\n`, opts);
}

// ------------------------------------------------------------------------------------------ the lock file

/**
 * A lock older than this belongs to a crashed process (a holder keeps it for milliseconds). It is longer than any pause
 * a live holder can have, and shorter than the wait, so a crashed holder is replaced before the waiters give up.
 */
export const LOCK_STALE_MS = 10_000;
/** How long to wait for a lock before `unlocked` decides (by default: go ahead without it). */
export const LOCK_WAIT_MS = 12_000;
/** Lock-file create errors that mean the lock file can never be made here (a read-only or foreign-owned folder). */
const LOCK_IMPOSSIBLE_CODES: ReadonlySet<unknown> = new Set(['EPERM', 'EACCES', 'EROFS']);

/**
 * How far ahead of this clock a lock's time may be and still be a live lock (a share whose clock runs ahead, a clock
 * stepped back): a holder keeps a lock for seconds, and no clock steps back minutes while it does.
 */
const LOCK_FUTURE_SLACK_MS = 120_000;

/**
 * How old a lock file is by its modification time; null when it is gone, unreadable or not a regular file (never judged
 * stale: a lock that is not a file is damage, lockDamage). A time ahead of the clock is a lock made now (age 0), waited
 * for as any other, until it is more than LOCK_FUTURE_SLACK_MS ahead: that one is stale, so it never holds for ever.
 */
function fileAge(file: string) {
  try {
    const st = statSync(file);
    if (!st.isFile()) return null;
    const age = Date.now() - st.mtimeMs;
    return age < -LOCK_FUTURE_SLACK_MS ? Number.POSITIVE_INFINITY : Math.max(0, age);
  } catch {
    return null;
  }
}

/** What is at a lock's path when it is no lock file (a folder, a link, another kind of file), or null. */
function lockDamage(file: string): string | null {
  let st;
  try {
    st = lstatSync(file);
  } catch {
    return null; // gone meanwhile, or cannot be looked at: the next attempt decides
  }
  if (st.isFile()) return null;
  return st.isDirectory() ? 'a folder' : st.isSymbolicLink() ? 'a link' : 'not a file';
}

/**
 * Create the lock file holding `content`: 'held', 'busy' when someone else has it (or a delete is still pending, which
 * Windows answers EPERM or EACCES; 'busy' carries the create error), or 'impossible' when it cannot be made at all.
 * Any other error throws.
 */
function tryCreateLock(lockFile: string, content: string, open: typeof openSync, permissionIsBusy: boolean): { got: 'held' } | { got: 'busy' | 'impossible'; err: unknown } {
  let fd;
  try {
    fd = open(lockFile, 'wx');
  } catch (err) {
    const code = errorCode(err);
    if (code === 'EEXIST' || code === 'EBUSY' || (permissionIsBusy && (code === 'EPERM' || code === 'EACCES'))) return { got: 'busy', err };
    if (LOCK_IMPOSSIBLE_CODES.has(code)) return { got: 'impossible', err };
    throw err;
  }
  try {
    writeSync(fd, content);
  } catch {
    // without its content the lock can never be released by us: it goes stale and is taken over
  }
  closeSync(fd);
  return { got: 'held' };
}

/**
 * Take over a lock judged stale. The rename is atomic, so of several waiters exactly one moves the file (the others
 * see ENOENT and just retry). The judgement and the rename are separate steps, so a lock that turned out to be live
 * (replaced in between) is put back if its slot is still empty; waiters then wait on that revived lock until it is
 * released or goes stale (best effort, and rare).
 * @returns true when the lock slot is free again
 */
function stealStaleLock(lockFile: string, token: string, staleMs: number, age: (file: string) => number | null, rename: typeof renameSync): boolean {
  const stolen = `${lockFile}.stale.${token}`;
  try {
    rename(lockFile, stolen);
  } catch {
    return false; // lost the race, or locked: the caller waits and retries
  }
  let freed = true;
  const moved = age(stolen);
  if (moved !== null && moved <= staleMs) {
    try {
      linkSync(stolen, lockFile); // only succeeds while the slot is empty
      freed = false;
    } catch {
      // the slot was refilled (or hard links are unsupported): the live holder loses, as with any crash
    }
  }
  try {
    rmSync(stolen, { force: true, maxRetries: 3, retryDelay: 20 });
  } catch {
    // a leftover .stale file is clutter, not a problem
  }
  return freed;
}

export interface FileLockOpts {
  /** a lock older than this is a crashed holder's and is taken over (default LOCK_STALE_MS) */
  staleMs?: number;
  /** how long to wait for the lock (default LOCK_WAIT_MS) */
  waitMs?: number;
  /** what the lock file holds; it must differ on every take (default: a random token) */
  content?: string;
  /** how old the lock `file` is in ms, null when that cannot be told (never stale then); default: by its modification time, regular files only */
  age?: (file: string) => number|null;
  /** the ms to sleep before the next attempt, from how many waits there were and the time left (default: 10-29 ms, random) */
  pause?: (waits: number, leftMs: number) => number;
  /** called when the lock is not had: in time (`timeout`, with the last attempt's create error: EEXIST for a held lock, EPERM or EACCES where those count as held), because the lock file cannot be made at all (`impossible`, with the create error), or at once because something that is no file (a folder, a link) is in its place (`damaged`: it never frees, so it is not waited for). Throw to refuse; return and `fn` runs without the lock (the default) */
  unlocked?: (why: 'timeout'|'impossible'|'damaged', err?: unknown) => void;
  /** EPERM and EACCES at create mean "held", not "impossible" (default: on Windows only, where a delete still pending answers so) */
  permissionIsBusy?: boolean;
  /** test hook */
  sleep?: (ms: number) => void;
  /** test hook */
  rename?: typeof renameSync;
  /** test hook */
  open?: typeof openSync;
  /** test hook */
  platform?: string;
}

/**
 * Run `fn` (synchronous) holding an exclusive lock file, made with `wx`. The one implementation behind the state lock
 * (ledger.mts withLock), the wiki locks (wiki-learn.mts withLock), the bake-off lock (bakeoff-state.mts
 * withBakeoffLock) and the credit-hold lock (credit-hold.mts), which differ only in their options.
 *   - A lock older than `staleMs` is taken over by an atomic rename (stealStaleLock); one dated more than two minutes
 *     ahead of the clock is stale too (fileAge). Something that is no file in its place is `damaged`: `unlocked` is told at once.
 *   - Every failed attempt checks the deadline and sleeps unless it just freed the slot, so a lock that can never be
 *     made or never stolen ends after `waitMs`, not in a spin. An attempt that freed the slot gets one more try past
 *     the deadline.
 *   - The lock is released only while it still holds this take's content, so a lock that was taken over as stale is
 *     never deleted by its old owner.
 *   - When the lock is not had, `unlocked` decides: by default `fn` runs anyway (a write it makes then reports the
 *     real error).
 * The folder of `lockFile` must exist.
 * @template T
 */
export function withFileLock<T>(lockFile: string, fn: () => T, opts: FileLockOpts = {}): T {
  const { staleMs = LOCK_STALE_MS, waitMs = LOCK_WAIT_MS, sleep = sleepSync, rename = renameSync, open = openSync, platform = process.platform } = opts;
  const { age = fileAge, pause = () => 10 + Math.floor(Math.random() * 20), unlocked, permissionIsBusy = platform === 'win32' } = opts;
  const token = randomBytes(8).toString('hex');
  const content = typeof opts.content === 'string' ? opts.content : token;
  const deadline = Date.now() + waitMs;
  let held = false;
  let freedLast = false;
  for (let waits = 0; ; ) {
    const made = tryCreateLock(lockFile, content, open, permissionIsBusy);
    if (made.got === 'held') {
      held = true;
      break;
    }
    if (made.got === 'impossible') {
      unlocked?.('impossible', made.err);
      break;
    }
    // a lock that is no file never frees: it is damage, said at once and never moved
    if (lockDamage(lockFile) !== null) {
      unlocked?.('damaged', made.err);
      break;
    }
    const old = age(lockFile); // a lock that cannot be inspected (or just vanished) is not judged stale
    const freed = old !== null && old > staleMs && stealStaleLock(lockFile, token, staleMs, age, rename);
    const left = deadline - Date.now();
    if (left < 0 && !(freed && !freedLast)) {
      unlocked?.('timeout', made.err);
      break;
    }
    freedLast = freed;
    if (!freed) sleep(pause(waits++, Math.max(0, left)));
  }
  try {
    return fn();
  } finally {
    if (held) {
      try {
        if (readFileSync(lockFile, 'utf8') === content) rmSync(lockFile, { force: true, maxRetries: 3, retryDelay: 20 });
      } catch {
        // a lock that cannot be removed goes stale and is taken over
      }
    }
  }
}
