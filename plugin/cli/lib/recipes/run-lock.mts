// The run lock: one stepper per recipe run. `runs/<id>/stepper.json` is made by an exclusive create (a finished temp
// file hard-linked into place: exclusive-file.mts, shared with the gate run) and holds a token, the pid, the process's
// start time, when it began and a heartbeat (`at`) the holder rewrites every LOCK_BEAT_MS on an unref'd timer, only while
// the file still holds its token.
//
// Whether a worker is alive is one rule everywhere (lockState, judgeHolder): its heartbeat is fresh (written within
// LOCK_STALE_MS), whatever a process check says (a stepped clock, a check that failed, can make a live process look
// gone); once the heartbeat is stale, it is alive only while its process is the same one (pid and start time, serve.mts
// processState). A heartbeat over two minutes ahead of the clock is stale. A holder that is not alive is taken over by
// the next process that takes the lock, and so is a record that does not parse; a lock that is not a file (a folder, a link) is
// refused as damage (`run-lock-damaged`), naming the file to remove. Nothing is ever killed.
//
// A worker that was killed leaves a heartbeat that stays fresh for up to LOCK_STALE_MS. A command that would act on the
// run (start a worker, fold a choice) and finds such a holder, its heartbeat fresh and its process gone, waits out the
// rest of that window itself, saying so (waitOutStopped), and then takes over: it never answers that a worker is at it
// when the process the lock names has exited. A reader (status) says the worker stopped (lockState with `ask`).
//
// The holder passes its handle as the receipt store's `lock` option on every append: `assert()` throws
// (`run-lock-lost`) once the file no longer holds its token, so a worker that was taken over as dead never adds a line
// beside the new one. `release()` removes only its own record.
import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { createExclusive, takeOverFile } from '../exclusive-file.mts';
import { isInt, isRecord } from '../guards.mts';
import { linkBelowScratch, toPosix } from '../paths.mts';
import { processState } from '../serve.mts';
import { cliErr, writeJsonAtomic } from '../services/ledger.mts';
import type { RunLock } from './receipts.mts';
import { RUN_ID_RE } from './run-events.mts';

/** The lock's file in a run's folder. */
export const STEPPER_FILE = 'stepper.json';
/** How often the holder rewrites its heartbeat. */
export const LOCK_BEAT_MS = 5_000;
/** A heartbeat older than this is a holder that died without removing its record (or stopped beating). */
export const LOCK_STALE_MS = 15_000;
const RUNS = path.join('.pixelriver', 'recipes', 'runs');

/** What a holder writes about itself. */
export type LockRecord = {
  token: string; pid: number;
  /** The process start time (ms since the epoch), to tell this process from a later one that reused its pid. */
  processStartedAt: number;
  /** When it took the lock and when it last said it is alive (ISO). */
  began: string; at: string;
  /** What holds it, in a few words (`recipe worker`). */
  command: string;
};
export type LockHolder = LockRecord & { fresh: boolean; ageSec: number };
/**
 * A reader's view: whether a worker holds the run now (the lock's rule), and the record when there is one; `stopped`
 * when its heartbeat is still fresh but the process it names has exited (asked only with `ask`): it is taken over once
 * the heartbeat is stale.
 */
export type LockState = { held: boolean; holder: LockHolder | null; stopped?: boolean };
/** The handle of the process that holds a run: the store's lock, its record, and the way to let go. */
export type RunLockHandle = RunLock & { token: string; record: LockRecord; release(): void; lost(): boolean };
/** Test hooks and the identity of this process. */
export type RunLockDeps = {
  now?: () => number;
  pid?: number;
  processStartedAt?: number;
  /** processState (serve.mts) by default. */
  holderState?: HolderState;
  /** Starts the heartbeat and returns its stop function (an unref'd setInterval by default). */
  startTimer?: (fn: () => void, ms: number) => () => void;
};

/** The lock file of a run. */
export const lockFile = (root: string, run: string) => path.join(root, RUNS, run, STEPPER_FILE);

/** A record as read, or null when it is not one. */
function parseRecord(text: string | null): LockRecord | null {
  if (text === null) return null;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(v)) return null;
  const { token, pid, processStartedAt, began, at, command } = v;
  if (typeof token !== 'string' || !token || !isInt(pid) || typeof processStartedAt !== 'number' || typeof began !== 'string' || typeof at !== 'string' || typeof command !== 'string') return null;
  if (!Number.isFinite(Date.parse(began)) || !Number.isFinite(Date.parse(at))) return null;
  return { token, pid, processStartedAt, began, at, command };
}

function readText(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/**
 * How far ahead of this clock a heartbeat may be and still count as written now (a clock stepped back, a share whose
 * clock runs ahead): no clock steps back minutes while a worker beats every few seconds.
 */
const FUTURE_SLACK_MS = 120_000;

/**
 * The record in a run's lock file with its heartbeat's age, or null (none, or not a record). A heartbeat dated ahead of
 * this clock is fresh (age 0) up to FUTURE_SLACK_MS ahead; past that it is stale, so it never keeps the run for ever.
 */
function holderOf(file: string, now: number): LockHolder | null {
  const rec = parseRecord(readText(file));
  if (!rec) return null;
  const ageMs = now - Date.parse(rec.at);
  if (ageMs < -FUTURE_SLACK_MS) return { ...rec, fresh: false, ageSec: 0 };
  const age = Math.max(0, ageMs);
  return { ...rec, fresh: age <= LOCK_STALE_MS, ageSec: Math.round(age / 1000) };
}

/** Is a process the same one that started then: serve.mts processState, 'same', 'gone' or 'unknown'. */
export type HolderState = (pid: number, startedAt: number) => 'same' | 'gone' | 'unknown';
// this very process (its pid and the start time a lock it takes records) is alive: it is not asked about
const realHolderState: HolderState = (p, s) => (p === process.pid && Math.abs(s - performance.timeOrigin) < 1000 ? 'same' : processState(p, s, {}));

/**
 * What the process a lock's record names is now, the one way every caller asks: holderState for its pid and start time,
 * or `unknown` for a start time that is no finite number (a record that says 1e999 parses as Infinity), never asked.
 */
function processOf(holder: LockHolder, holderState: HolderState): 'same' | 'gone' | 'unknown' {
  return Number.isFinite(holder.processStartedAt) ? holderState(holder.pid, holder.processStartedAt) : 'unknown';
}

/**
 * Whether a lock's holder is alive, by the rule every caller shares: its heartbeat is fresh, whatever a process check
 * would say (a stepped clock, a check that failed, can make a live process look gone); once the heartbeat is stale, it
 * is alive only while it is the same process (pid and start time). Asks about the process only then (about 0.6 s on
 * Windows).
 */
export function judgeHolder(holder: LockHolder, holderState: HolderState = realHolderState): 'alive' | 'gone' {
  if (holder.fresh) return 'alive';
  return processOf(holder, holderState) === 'same' ? 'alive' : 'gone';
}

/**
 * Whether a worker holds a run now, and its record. A worker is alive while its heartbeat is fresh, or, once the
 * heartbeat is stale (a step that blocks the event loop, a machine waking from sleep), while its process is the same
 * one: only then is the process asked about. Spawns nothing while the heartbeat is fresh, unless `ask`: then a fresh
 * holder whose process is gone is said as `stopped` (not held).
 */
export function lockState(root: string, run: string, { now = Date.now(), holderState = realHolderState, ask = false }: { now?: number; holderState?: HolderState; ask?: boolean } = {}): LockState {
  const holder = RUN_ID_RE.test(run) ? holderOf(lockFile(path.resolve(root), run), now) : null;
  if (!holder) return { held: false, holder: null };
  if (holder.fresh && ask && processOf(holder, holderState) === 'gone') return { held: false, holder, stopped: true };
  return { held: judgeHolder(holder, holderState) === 'alive', holder };
}

/**
 * Wait out a holder that stopped: its heartbeat still fresh, the process it names gone (a worker killed less than
 * LOCK_STALE_MS ago). Waits until its heartbeat is stale, and stops waiting at once when the record changes (it beats
 * again: it was alive; another took it; it was released). `onWait` is told once, before the wait, how long it can be.
 * Returns the milliseconds waited (0: nothing to wait for, which is also the answer for a holder that is the same
 * process or cannot be told).
 */
export async function waitOutStopped(root: string, run: string, { holderState = realHolderState, now = Date.now, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), onWait = () => {} }: { holderState?: HolderState; now?: () => number; sleep?: (ms: number) => Promise<void>; onWait?: (holder: LockHolder, ms: number) => void } = {}): Promise<number> {
  if (!RUN_ID_RE.test(run)) return 0;
  const file = lockFile(path.resolve(root), run);
  const first = holderOf(file, now());
  if (!first?.fresh || processOf(first, holderState) !== 'gone') return 0;
  const start = now();
  const until = Date.parse(first.at) + LOCK_STALE_MS + 1;
  onWait(first, Math.max(0, until - start));
  for (;;) {
    const t = now();
    if (t >= until) break;
    await sleep(Math.min(250, until - t));
    const rec = holderOf(file, now());
    if (!rec || rec.token !== first.token || rec.at !== first.at) break;
  }
  return Math.max(0, now() - start);
}

/** The holder of a run's lock as a process that takes over would judge it (judgeHolder): null when there is no record. */
export function holderNow(root: string, run: string, { holderState = realHolderState }: { holderState?: HolderState } = {}): { holder: LockHolder; judged: 'alive' | 'gone' } | null {
  const holder = RUN_ID_RE.test(run) ? holderOf(lockFile(path.resolve(root), run), Date.now()) : null;
  return holder ? { holder, judged: judgeHolder(holder, holderState) } : null;
}

function unrefTimer(fn: () => void, ms: number): () => void {
  const h = setInterval(fn, ms);
  h.unref();
  return () => clearInterval(h);
}

/** The lock file of a run that exists, refused through a link below `.pixelriver` (`scratch-link`). */
function placeOf(root: string, run: string): string {
  const fix = 'pixelriver recipe status lists the open runs (a run id looks like 20261204t101502123z-a1b2c3)';
  if (!RUN_ID_RE.test(run)) throw cliErr(`"${run.slice(0, 60)}" is not a run id`, 'receipt-not-found', fix);
  let dir = false;
  try {
    dir = statSync(path.join(root, RUNS, run)).isDirectory();
  } catch {
    dir = false;
  }
  if (!dir) throw cliErr(`there is no run ${run} in ${toPosix(RUNS)}`, 'receipt-not-found', fix);
  const file = lockFile(root, run);
  const shown = toPosix(path.join(RUNS, run, STEPPER_FILE));
  if (linkBelowScratch(file)) throw cliErr(`a link or junction is on the way to ${shown}, so the run is not locked through it`, 'scratch-link', `make every folder below .pixelriver an ordinary folder inside the project`);
  // the lock is a file PixelRiver writes; anything else in its place is damage, said, never waited on or moved
  let st: ReturnType<typeof lstatSync> | null = null;
  try {
    st = lstatSync(file);
  } catch {
    st = null;
  }
  if (st && !st.isFile()) throw cliErr(`${shown} is ${st.isDirectory() ? 'a folder' : st.isSymbolicLink() ? 'a link' : 'not a file'}, not the run's lock, so no command can take the run`, 'run-lock-damaged', `remove ${shown} (no PixelRiver command makes it), then run the command again`);
  return file;
}

/**
 * Take a run's lock. Another process holds it while it is alive by judgeHolder (its heartbeat fresh, or, once stale, the
 * same process): then `{ held }` names it and nothing is written (a command first waits out a stopped holder:
 * waitOutStopped). A stale holder whose process is gone or cannot be told, a record that does not parse and this very
 * process's own record are taken over. Refused for a run that does not exist (`receipt-not-found`), through a link
 * (`scratch-link`) and when its lock is not a file (`run-lock-damaged`).
 */
export function takeRunLock(projectRoot: string, run: string, { command = 'recipe worker' }: { command?: string } = {}, deps: RunLockDeps = {}): { held: LockHolder } | { lock: RunLockHandle } {
  const root = path.resolve(projectRoot);
  const file = placeOf(root, run);
  const now = deps.now ?? Date.now;
  const pid = deps.pid ?? process.pid;
  const startedAt = deps.processStartedAt ?? performance.timeOrigin;
  const t = new Date(now()).toISOString();
  const record: LockRecord = { token: randomBytes(8).toString('hex'), pid, processStartedAt: startedAt, began: t, at: t, command: command.slice(0, 120) };
  // a record that appears between the check and the create is judged again on the next pass, and then it holds
  for (let pass = 0; pass < 3; pass++) {
    const existing = holderOf(file, now());
    if (existing) {
      const self = existing.pid === pid && Math.abs(existing.processStartedAt - startedAt) < 1000;
      if (!self && judgeHolder(existing, deps.holderState) === 'alive') return { held: existing };
      takeOverFile(file, (text) => parseRecord(text)?.token === existing.token);
    } else if (existsSync(file)) {
      takeOverFile(file, (text) => parseRecord(text) === null);
    }
    if (createExclusive(file, `${JSON.stringify(record, null, 2)}\n`)) return { lock: holding(file, run, record, now, deps) };
  }
  const holder = holderOf(file, now());
  if (holder) return { held: holder };
  throw cliErr(`run ${run}'s lock could not be taken: another process keeps replacing it`, 'run-lock-busy', `pixelriver recipe status ${run} shows who holds it`);
}

/** The heartbeat and the handle of the process that holds a run. */
function holding(file: string, run: string, record: LockRecord, now: () => number, deps: RunLockDeps): RunLockHandle {
  let lost = false;
  let released = false;
  const mine = () => parseRecord(readText(file))?.token === record.token;
  const lostError = () => cliErr(`run ${run}'s stepper lock is no longer this process's (it was released, or another worker took it over as dead), so nothing more is added to the run`, 'run-lock-lost', `pixelriver recipe status ${run} shows who holds it now`);
  let stopBeat = () => {};
  const beat = () => {
    if (lost || released) return;
    if (!mine()) {
      lost = true;
      stopBeat();
      return;
    }
    record.at = new Date(now()).toISOString();
    try {
      writeJsonAtomic(file, record);
    } catch {
      // a missed heartbeat only makes the record look older
    }
  };
  stopBeat = (deps.startTimer ?? unrefTimer)(beat, LOCK_BEAT_MS);
  return {
    token: record.token,
    record,
    lost: () => lost,
    assert() {
      if (released || lost || !mine()) {
        lost = true;
        throw lostError();
      }
    },
    release() {
      if (released) return;
      released = true;
      stopBeat();
      if (mine()) {
        try {
          rmSync(file, { force: true });
        } catch {
          // a leftover record goes stale within LOCK_STALE_MS
        }
      }
    },
  };
}
