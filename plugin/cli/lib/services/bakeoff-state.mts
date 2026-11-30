// The bake-off's concurrency layer: what lets several pixelriver bakeoff commands, background reviews and the
// pick in the Home page work on one bake-off safely.
//   - The advisory lock: every read-modify-write of a bake-off's bakeoff.json, and every sweep of its folders, runs
//     under `<bake-off dir>/.lock` (created with `wx`, holding `{ pid, startedAt, host }`). It is held for milliseconds,
//     never across a judge run or a wait for the owner. A lock older than 30 s (by `startedAt`, either direction, so a
//     clock step cannot keep it) is stale: it is removed and taken again. Nothing is ever killed. Within one process the
//     lock is re-entrant (the code under it is synchronous, so nothing else in this process runs while it is held).
//     The lock file itself is fsutil.mts withFileLock (shared with the state, wiki and credit-hold locks).
//   - Link-safe folders: a folder the bake-off writes or deletes in must be a real folder inside it, never a link.
//   - Leases and reservations: a review's runner holds a lease file from its reservation to its last status write.
//   - The sweep: packets and leases no review needs any more.
// Known edge cases (best effort; see the pixelriver-services known limitations): breaking a stale lock can race a third
// process on a drive without hard links (an ownerless lock then lives up to 30 s); the last write of a paid verdict
// waits only 5 s for the lock; an unreadable lease counts as dead; a lock EPERM reads as busy; a killed `add` leaves a candidates/.add-* staging folder; project.json
// writes from different aspects are not serialized.
import { lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { errorCode } from '../guards.mts';
import { bakeoffError, inside } from './bakeoff-judges.mts';
import { sleepSync, withFileLock } from './fsutil.mts';
import { isObj, writeJsonAtomic } from './ledger.mts';

const fail = bakeoffError;
const usageErr = (message: string) => fail(message, 'bakeoff-usage', undefined, 2);
const caseFold = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);

// ------------------------------------------------------------------------------------------ the lock

export const LOCK_FILE = '.lock';
/** A lock older than this (by its `startedAt`) is stale: its holder died or hung. */
export const LOCK_STALE_MS = 30_000;
/** How long a command waits for the lock before it fails with `bakeoff-locked`. */
export const LOCK_WAIT_MS = 5_000;

const held = new Map(); // lock file (case-folded on Windows) → depth, in this process

/** Block this thread for `ms` (fsutil.mts sleepSync; exported here for the bake-off commands that wait). */
export { sleepSync };

/** When a lock was taken: its `startedAt`, else (no or partial content: its holder is still writing it, or died doing so) the file's mtime; null when it is gone. */
function lockTime(file: string) {
  try {
    const at = Date.parse(JSON.parse(readFileSync(file, 'utf8'))?.startedAt);
    if (Number.isFinite(at)) return at;
  } catch {
    // unreadable or partial: fall back to the file's own time
  }
  try {
    return statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

/** How far a lock's time is from now, in either direction (so a clock step cannot keep a lock); null when it is gone. */
function lockAge(file: string) {
  const at = lockTime(file);
  return at === null ? null : Math.abs(Date.now() - at);
}

/**
 * Run `fn` (synchronous) holding the bake-off's lock (fsutil.mts withFileLock: a stale lock is moved away by an
 * atomic rename and put back when it turns out to be fresh). Waits with a bounded backoff (10 ms doubling to 250 ms,
 * up to `waitMs`, about 5 s) and then fails with `bakeoff-locked`. A lock is only removed by its holder while it still
 * holds that holder's content. `staleMs`, `waitMs` and `sleep` are injectable for tests.
 * @template T
 * @param dir the bake-off folder
 */
export function withBakeoffLock<T>(dir: string, fn: () => T, { staleMs = LOCK_STALE_MS, waitMs = LOCK_WAIT_MS, sleep = sleepSync } = {}): T {
  const file = path.join(dir, LOCK_FILE);
  const key = caseFold(path.resolve(file));
  if (held.has(key)) {
    held.set(key, held.get(key) + 1);
    try {
      return fn();
    } finally {
      held.set(key, held.get(key) - 1);
    }
  }
  return withFileLock(file, () => {
    held.set(key, 1);
    try {
      const out = fn();
      if (out && typeof (out as { then?: unknown }).then === 'function') throw new TypeError('withBakeoffLock runs synchronous code only');
      return out;
    } finally {
      held.delete(key);
    }
  }, {
    staleMs,
    waitMs,
    sleep,
    content: JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), host: os.hostname() }),
    age: lockAge,
    pause: (waits, leftMs) => Math.min(10 * 2 ** Math.min(waits, 5), 250, leftMs),
    permissionIsBusy: true, // a lock EPERM or EACCES reads as busy on every platform
    unlocked: (why, err) => {
      if (why === 'impossible') throw err;
      const aspect = path.basename(path.dirname(path.resolve(dir)));
      throw fail(`the bake-off for "${aspect}" is busy: another pixelriver bakeoff command is writing it`, 'bakeoff-locked', 'another pixelriver bakeoff command is writing this bake-off right now; retry in a moment');
    },
  });
}

// ---------------------------------------------------------------------------------------- folders

/**
 * `<base>/<name>` when it is a real folder (not a symlink or junction) whose real path is inside `base`; null when it is
 * missing, a link, a file, or resolves elsewhere. Folders the bake-off deletes from are checked with this first, so a
 * planted link can never turn a sweep into a delete outside the bake-off.
 */
export function ownDir(base: string, name: string) {
  const dir = path.join(base, name);
  let st;
  try {
    st = lstatSync(dir);
  } catch {
    return null;
  }
  if (st.isSymbolicLink() || !st.isDirectory()) return null;
  return inside(dir, base) ? dir : null;
}

/** `ownDir`, created when missing; anything else in its place (a link, a file) is refused (`bakeoff-unsafe-folder`). */
export function ensureOwnDir(base: string, name: string) {
  const dir = path.join(base, name);
  let exists = true;
  try {
    lstatSync(dir);
  } catch {
    exists = false;
  }
  if (!exists) {
    try {
      mkdirSync(dir);
    } catch (err) {
      if (errorCode(err) !== 'EEXIST') throw err; // another command made it meanwhile: checked below like any other
    }
  }
  const ok = ownDir(base, name);
  if (!ok) throw fail(`${name}/ in the bake-off folder is a link or not a folder, so PixelRiver will not write or delete there`, 'bakeoff-unsafe-folder', `delete the link or file ${path.join(base, name)} (only it, not what a link points to), then run the command again`);
  return ok;
}

// ------------------------------------------------------------------------------------------ names

const ASPECT_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** A bake-off folder's name (its start time), as `current` names it. */
export const STAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(?:-\d{1,3})?$/;

/** An aspect name is checked before it becomes part of any path. */
export function checkAspect(aspect: unknown) {
  if (typeof aspect !== 'string' || !ASPECT_RE.test(aspect)) throw usageErr('an aspect is lowercase letters, digits and dashes (up to 63 characters), for example enemy-sprites');
}

// ------------------------------------------------------------------------------------ leases and packets

/** A review of a bake-off as bakeoff.json keeps it. */
export type BakeoffReview = { id?: unknown; status?: unknown };
/** The loaded bake-off the lease, reservation and sweep functions work on: its folder and its bakeoff.json data. */
export type BakeoffRef<R extends BakeoffReview = BakeoffReview> = { dir: string; data: { reviews: R[]; reservations?: unknown } };
type LeaseOpts = { staleMs?: number; now?: number };

const REVIEW_ID_RE = /^[0-9a-f]{16}$/;
/** How often a judging review's runner refreshes its lease, and how old a lease may get before the run counts as stopped. */
export const LEASE_BEAT_MS = 10_000;
export const LEASE_STALE_MS = 60_000;

/**
 * Where a review's blind copies are: `<dir>/blind/<review id>`, from the review's id only (a path stored in bakeoff.json
 * is never trusted), so a newer review never rewrites the files an older review's page serves. Null for a bad id.
 */
export const packetDir = (b: { dir: string }, review: BakeoffReview | null | undefined) => (typeof review?.id === 'string' && REVIEW_ID_RE.test(review.id) ? path.join(b.dir, 'blind', review.id) : null);

/** A packet that will not be used goes (its page shows nothing any more); best effort, and never through a linked `blind/`. */
export function dropPacket(b: { dir: string }, review: BakeoffReview | null | undefined) {
  const blind = ownDir(b.dir, 'blind');
  if (!blind || !packetDir(b, review)) return;
  try {
    rmSync(path.join(blind, review!.id as string), { recursive: true, force: true }); // packetDir above is null unless review.id is a string
  } catch {
    // a scanner may hold a file: it is only a copy
  }
}

const leaseFile = (b: { dir: string }, id: string) => path.join(b.dir, 'leases', `${id}.json`);

/**
 * Is the run that holds the lease of review `id` alive? Its runner refreshes the lease file every 10 s; a lease older
 * than `staleMs` (default 60 s, in either direction, so a clock step cannot keep a dead run alive), or none, means the
 * run stopped (its process was killed, or the machine slept). Nothing here ever signals or kills that process.
 */
export function leaseLive(b: { dir: string }, id: unknown, { staleMs = LEASE_STALE_MS, now = Date.now() }: LeaseOpts = {}) {
  if (typeof id !== 'string' || !REVIEW_ID_RE.test(id)) return false;
  try {
    const at = Date.parse(JSON.parse(readFileSync(leaseFile(b, id), 'utf8'))?.heartbeatAt);
    return Number.isFinite(at) && Math.abs(now - at) < staleMs;
  } catch {
    return false;
  }
}

/** Is a `judging` review still being judged (its runner's lease is live)? */
export function reviewRunning(b: { dir: string }, review: BakeoffReview | null | undefined, opts: LeaseOpts = {}) {
  return review?.status === 'judging' && leaseLive(b, review.id, opts);
}

/**
 * Is the review's runner still at work on it: judging, or writing the status that follows? The runner holds its
 * lease until the review's last status write, so "not live" means it stopped.
 */
export function runnerLive(b: { dir: string }, review: BakeoffReview | null | undefined, opts: LeaseOpts = {}) {
  return (review?.status === 'judging' || review?.status === 'pending') && leaseLive(b, review.id, opts);
}

/**
 * Hold the lease of the review this process runs: written now (a failure throws: no run without a lease) and every
 * `beatMs`; `touch()` refreshes it at most once a second (a long synchronous copy starves the timer); `stop()` (in the
 * run's final `finally`) removes it.
 */
export function holdLease(b: { dir: string }, review: { id: string; runner: { pid?: unknown; startedAt?: unknown } }, beatMs: number) {
  const file = path.join(ensureOwnDir(b.dir, 'leases'), `${review.id}.json`);
  let last = 0;
  const write = () => {
    writeJsonAtomic(file, { pid: review.runner.pid, startedAt: review.runner.startedAt, heartbeatAt: new Date().toISOString() });
    last = Date.now();
  };
  const beat = () => {
    try {
      write();
    } catch {
      // a missed beat only makes the run look stopped sooner
    }
  };
  write();
  const timer = setInterval(beat, beatMs);
  timer.unref?.();
  return {
    touch() {
      if (Date.now() - last >= 1000) beat();
    },
    stop() {
      clearInterval(timer);
      try {
        rmSync(file, { force: true });
      } catch {
        // stale leases are ignored anyway
      }
    },
  };
}

/** The reservations of reviews whose packet is being built (`bakeoff.json reservations`), live ones only (their runner's lease is live). */
export const reservationsOf = (b: BakeoffRef, opts?: LeaseOpts) => (Array.isArray(b.data.reservations) ? b.data.reservations : []).filter((r) => isObj(r) && leaseLive(b, r.id, opts));
export function setReservations(b: BakeoffRef, list: unknown[]) {
  if (list.length) b.data.reservations = list;
  else delete b.data.reservations;
}

// ------------------------------------------------------------------------------------------ the sweep

/** A leftover temp file (a lease write that died midway) is removed once it is this old. */
const TMP_KEEP_MS = 10 * 60_000;

/** A review that waits for the owner's pick in the Home page (`pending`), or null. */
export const waitingPick = <R extends BakeoffReview>(b: BakeoffRef<R>) => b.data.reviews.find((r) => r.status === 'pending') ?? null;

export const refusePending = (aspect: string, what: string) =>
  fail(`a pick for "${aspect}" is waiting for the user in the Home page, so ${what}`, 'bakeoff-review-pending', `wait for the user's pick (pixelriver bakeoff wait ${aspect}); pixelriver bakeoff review ${aspect} prints its link line again`);

/**
 * Remove what no review needs any more (under the lock): every packet folder under `blind/` except those of reviews
 * that are reserved (being built), judging or pending (the pick in the Home page shows the packet's blind copies; a
 * decided bake-off shows its candidates' own files), and every lease of a run that is not live. A leftover temp file
 * goes once it is old. A `blind/` or `leases/` that is a link (or resolves outside the bake-off) is never listed or
 * deleted from. Best effort.
 */
export function sweepBakeoff(b: BakeoffRef) {
  withBakeoffLock(b.dir, () => {
    const now = Date.now();
    const reserved = new Set(reservationsOf(b, { now }).map((r) => r.id));
    const busy = (r: BakeoffReview) => r.status === 'judging' || r.status === 'pending';
    const keep = new Set([...reserved, ...b.data.reviews.filter(busy).map((r) => r.id)]);
    const remove = (p: string) => {
      try {
        rmSync(p, { recursive: true, force: true }); // an entry that is a link is removed itself, never followed
      } catch {
        // a scanner may hold a file: the next sweep tries again
      }
    };
    const names = (dir: string | null) => {
      try {
        return dir ? readdirSync(dir) : [];
      } catch {
        return [];
      }
    };
    const blind = ownDir(b.dir, 'blind');
    for (const name of names(blind)) if (!keep.has(name)) remove(path.join(blind!, name)); // blind!: names(null) is empty
    const leases = ownDir(b.dir, 'leases');
    for (const name of names(leases)) {
      const file = path.join(leases!, name); // leases!: names(null) is empty
      if (name.endsWith('.tmp')) {
        let young = true;
        try {
          young = Math.abs(now - lstatSync(file).mtimeMs) < TMP_KEEP_MS; // a heartbeat being written right now
        } catch {
          // gone already
        }
        if (!young) remove(file);
        continue;
      }
      const id = /^([0-9a-f]{16})\.json$/.exec(name)?.[1];
      const live = id && (reserved.has(id) || b.data.reviews.some((r) => r.id === id && busy(r))) && leaseLive(b, id, { now });
      if (!live) remove(file);
    }
  });
}
