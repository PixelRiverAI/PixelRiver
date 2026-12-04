// One PixelRiver browser run per game at a time: the record each recorded browser run of a game keeps while it runs
// (.pixelriver/locks/browser-<pid>.json), and the turn the commands below take (takeBrowserTurn): each waits while
// another runs (the scenario gate, gate-run.mts, or another recorded run), then records itself until it ends.
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { CliError } from './output.mts';
import { linkBelowScratch } from './paths.mts';
import { ensureLocalDir } from './build-cache.mts';
import { GATE_RUN_ENV, GATE_RUN_STALE_MS, HEARTBEAT_MS, gateRunToken, hhmm, readGateRun } from './gate-run.mts';
import { LOCKS_DIR, processState } from './serve.mts';
import { writeJsonAtomic } from './services/ledger.mts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

// Two PixelRiver browser runs in one game at once starve each other on SwiftShader: beside a production playtest the
// packet's screenshots took up to 11 s, a timed shot came 27 s late and a phone page timed out, and the critic scored
// what the stalls showed. The scenario gate records itself (gate-run.mts); every other command that drives the game in
// a browser for a capture or a measurement records itself here, one file per process
// (.pixelriver/locks/browser-<pid>.json, `at` kept fresh by a heartbeat, so two runs never write one file and a killed
// run's record is removed once its process is gone): the critic packet, `pixelriver playtest` (and `playtest script`), the targets packet's game
// run, `pixelriver perf hitch`, `pixelriver perf probe`, `pixelriver sweep`, the scene packet, `pixelriver scene
// variants` (with its --hide and --bisect passes: scene-variants.mts runVariants, scene-hide.mts runHide), `pixelriver
// scene fit` (its search and validation; `--apply` starts no browser), the bake-off close-ups (`bakeoff closeups`, and
// those `bakeoff review` makes), `hold check` and `rig check` (probe-page.mts openProbeRun) and `feel check --run`.
// Commands that open Chromium only to decode or draw a picture (`zoom`, `scene page --png`) never drive the game and
// take no turn.
//
// Each of them takes its turn (takeBrowserTurn or inBrowserTurn; the critic packet calls waitForBrowser and
// holdBrowserRun itself): it waits while the gate or another recorded run of the game runs, then records itself until
// it ends, on error too. The scenario gate waits the same way for the recorded runs before it takes its own record, and
// again after any wait for that record, since a run that waited for the gate before it may have taken its turn
// meanwhile (commands/scenario.mts; a second gate is its record's business). A command never waits while it holds its
// record, so no two commands wait on each other, and a run inside a gate (its commit's hooks: GATE_RUN_ENV) never
// waits, since the gate around it holds. A run is judged when a run wants to start, by pid plus process start time
// (never a bare pid): a record whose process is gone is no run, even with a fresh heartbeat (a run killed outright, as a
// host's tool timeout kills one, never released it), and is removed; otherwise a fresh heartbeat is a run, and a stale
// one is still a run while its process is provably the same one (a run stuck in synchronous work). The scenario gate's
// record is judged the same way, but never removed here: a gate takes it over (gate-run.mts). Best effort: a
// command's last look and its record are two steps, not one exclusive create as the gate's running.json is, so two runs
// whose last looks fall within the same few milliseconds both run.

/** Where a PixelRiver browser run's record is (one per process). */
export const browserRunFile = (root: string, pid: number = process.pid) => path.join(root, LOCKS_DIR, `browser-${pid}.json`);
const BROWSER_RUN_RE = /^browser-\d{1,10}\.json$/;
/** A record stale this long whose process is not provably alive is a dead run's: the next reader removes it. */
const BROWSER_RUN_DEAD_MS = 10 * GATE_RUN_STALE_MS;
/** How long a command waits for another browser run of the game, and how often it looks again. */
export const BROWSER_WAIT_MS = 15 * 60_000;
export const BROWSER_POLL_MS = 5_000;
/** A "still waiting" line at most this often. */
const BROWSER_NOTE_MS = 60_000;

/**
 * A browser run's record: its process (pid, and its start time in ms since the epoch: NaN in a record written without
 * it), when it began, its last heartbeat, what it runs, its estimate.
 */
export type BrowserRun = { pid: number; processStartedAt: number; began: string; at: string; command: string; estimateSec: number | null };

/** Whether `pid` is still the process that started at `startedAt` (serve.mts processState). */
export type HolderState = (pid: number, startedAt: number) => 'same' | 'gone' | 'unknown';
const holderStateOf: HolderState = (pid, startedAt) => processState(pid, startedAt, {});

/** A record as read from its file (untrusted until checked), or null. */
function browserRunOf(value: unknown): BrowserRun | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v: Record<string, unknown> = { ...value };
  if (typeof v.pid !== 'number' || !Number.isInteger(v.pid) || typeof v.began !== 'string' || typeof v.at !== 'string' || typeof v.command !== 'string') return null;
  if (!Number.isFinite(Date.parse(v.began)) || !Number.isFinite(Date.parse(v.at))) return null;
  const processStartedAt = typeof v.processStartedAt === 'number' && Number.isFinite(v.processStartedAt) ? v.processStartedAt : NaN;
  return { pid: v.pid, processStartedAt, began: v.began, at: v.at, command: v.command, estimateSec: typeof v.estimateSec === 'number' && Number.isFinite(v.estimateSec) ? v.estimateSec : null };
}

/**
 * The other PixelRiver browser runs of this game, oldest first: a record whose process is not gone (`holderState`: pid
 * plus start time) and whose heartbeat is fresh (within GATE_RUN_STALE_MS), or stale while its process is provably the
 * same one. This process's own record is left out; a record whose process is gone (fresh or not: a run killed outright
 * leaves a fresh one), or stale for BROWSER_RUN_DEAD_MS and not provably alive, is removed.
 */
export function liveBrowserRuns(root: string, { now = Date.now(), pid = process.pid, holderState = holderStateOf }: { now?: number; pid?: number; holderState?: HolderState } = {}): BrowserRun[] {
  const dir = path.join(root, LOCKS_DIR);
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => BROWSER_RUN_RE.test(n));
  } catch {
    return [];
  }
  const live: BrowserRun[] = [];
  for (const name of names) {
    const file = path.join(dir, name);
    let run: BrowserRun | null = null;
    try {
      run = browserRunOf(JSON.parse(readFileSync(file, 'utf8')));
    } catch {
      run = null; // being written, or not a record: judged on the next look
    }
    if (!run || run.pid === pid) continue;
    const age = now - Date.parse(run.at);
    // its process, by pid plus start time (never a bare pid: Windows reuses pids); an older CLI's record has no start
    const state = Number.isFinite(run.processStartedAt) ? holderState(run.pid, run.processStartedAt) : 'unknown';
    // gone (killed outright, so its release never ran; or its pid now another process's): no run, however fresh
    if (state === 'gone') removeQuietly(file);
    // a fresh heartbeat; or a stale one while its process is provably the same one (stuck in synchronous work)
    else if (age <= GATE_RUN_STALE_MS || state === 'same') live.push(run);
    else if (age > BROWSER_RUN_DEAD_MS) removeQuietly(file);
  }
  return live.sort((a, b) => Date.parse(a.began) - Date.parse(b.began));
}

const removeQuietly = (file: string) => {
  try {
    rmSync(file, { force: true });
  } catch {
    // a record left behind goes stale and is removed by a later reader
  }
};

/** Run `fn` every `ms` on a timer that never keeps the process alive; returns its stop function. */
function unrefEvery(fn: () => void, ms: number): () => void {
  const h = setInterval(fn, ms);
  h.unref();
  return () => clearInterval(h);
}

/**
 * Record this process as a browser run of the game until the returned release is called (its heartbeat keeps `at`
 * fresh every HEARTBEAT_MS). Best effort: a record that cannot be written (a link below .pixelriver) leaves the run
 * unrecorded, never stopped.
 */
export function holdBrowserRun(root: string, info: { command: string; estimateSec?: number | null }, { now = Date.now, every = unrefEvery }: { now?: () => number; every?: (fn: () => void, ms: number) => () => void } = {}): () => void {
  const file = browserRunFile(root);
  if (linkBelowScratch(file)) return () => {};
  const record: BrowserRun = { pid: process.pid, processStartedAt: performance.timeOrigin, began: new Date(now()).toISOString(), at: new Date(now()).toISOString(), command: info.command.slice(0, 200), estimateSec: info.estimateSec ?? null };
  const write = () => {
    try {
      ensureLocalDir(root); // .pixelriver/.gitignore first: a run in a fresh game commits no record
      mkdirSync(path.dirname(file), { recursive: true });
      writeJsonAtomic(file, record);
    } catch {
      // a missed write only makes the record look older
    }
  };
  write();
  const stop = every(() => {
    record.at = new Date(now()).toISOString();
    write();
  }, HEARTBEAT_MS);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    stop();
    removeQuietly(file);
  };
}

/**
 * What runs a browser in the game now: the scenario gate (unless `gate` is false: the gate's own wait leaves a second
 * gate to its record), then the other browser runs (liveBrowserRuns); [] when nothing does. The gate is judged as the
 * other runs are: a record whose process is gone (pid plus start time) is no run however fresh (a gate killed outright
 * never released it); otherwise a fresh heartbeat, or a stale one while its process is provably the same one. A gone
 * gate's record is left where it is: only a gate takes the record over (gate-run.mts startGateRun), and the status
 * readers take it for no run once its heartbeat is stale.
 */
export function browserBusy(root: string, { now = Date.now(), gate = true, holderState = holderStateOf }: { now?: number; gate?: boolean; holderState?: HolderState } = {}): string[] {
  const about = (sec: number | null) => (sec ? `, about ${Math.max(1, Math.round(sec / 60))} min in all` : '');
  const out: string[] = [];
  const g = gate ? readGateRun(root, { now }) : null;
  // an older CLI's record has no start time: a run while fresh, as before
  const gState = g && Number.isFinite(g.processStartedAt) ? holderState(g.pid, g.processStartedAt) : 'unknown';
  if (g && gState !== 'gone' && (g.fresh || gState === 'same')) {
    const quiet = g.fresh ? '' : `; its process is alive but its heartbeat stopped ${g.ageSec} s ago`;
    out.push(`the scenario gate started ${hhmm(g.heldSince)} (pid ${g.pid}: ${g.command}${about(g.estimateSec)}${quiet})`);
  }
  for (const r of liveBrowserRuns(root, { now, holderState })) {
    const quiet = now - Date.parse(r.at) > GATE_RUN_STALE_MS ? `; its process is alive but its heartbeat stopped ${Math.round((now - Date.parse(r.at)) / 1000)} s ago` : '';
    out.push(`${r.command} started ${hhmm(r.began)} (pid ${r.pid}${about(r.estimateSec)}${quiet})`);
  }
  return out;
}

/** How long a wait keeps a holder it found alive before it asks again (a heartbeat plus slack: one look in four). */
const HOLDER_KEPT_MS = HEARTBEAT_MS + 5_000;

/**
 * The holder check of one wait, remembered: a process found alive is taken as alive for HOLDER_KEPT_MS, and one found
 * gone stays gone, so a wait of many looks asks the system (on Windows a PowerShell process each time, beside the run it
 * waits for) about once per missed heartbeat, not on every look. A run killed during the wait is found at the next
 * ask; one killed before it, at the first look.
 */
function rememberedHolders(holderState: HolderState, now: () => number): HolderState {
  const seen = new Map<string, { state: ReturnType<HolderState>; at: number }>();
  return (pid, startedAt) => {
    const key = `${pid}:${startedAt}`;
    const hit = seen.get(key);
    if (hit && (hit.state === 'gone' || now() - hit.at < HOLDER_KEPT_MS)) return hit.state;
    const state = holderState(pid, startedAt);
    seen.set(key, { state, at: now() });
    return state;
  };
}

/** A wait's test seams: the sleep between looks, the clock, how long it waits, how often it looks, the holder check. */
export type BrowserWaitSeams = { sleep?: (ms: number) => Promise<unknown>; now?: () => number; waitMs?: number; pollMs?: number; holderState?: HolderState };

/**
 * A wait for the game's browser: `what` is the command that waits, as the lines name it; `say` gets the lines; `gate`
 * false leaves the scenario gate's record out (the gate's own wait); `inside` is GATE_RUN_ENV of this process (default:
 * process.env's), the gate this run was started inside.
 */
export type BrowserWaitOptions = BrowserWaitSeams & { what?: string; say?: (line: string) => void; gate?: boolean; inside?: string | null };

/**
 * Wait while another browser run of the game runs (browserBusy), saying so when the wait starts and once a minute;
 * refused (exit 1, browser-busy) once `waitMs` passes with it still running. A run inside the gate that holds the gate
 * record (`inside` is its token) never waits: the gate around it holds, and a wait there would hold the gate. Returns
 * the milliseconds waited.
 */
export async function waitForBrowser(root: string, { what = 'pixelriver critic packet', say = () => {}, gate = true, inside = process.env[GATE_RUN_ENV] ?? null, sleep: pause = sleep, now = Date.now, waitMs = BROWSER_WAIT_MS, pollMs = BROWSER_POLL_MS, holderState = holderStateOf }: BrowserWaitOptions = {}): Promise<number> {
  if (inside) {
    const g = readGateRun(root, { now: now() });
    if (g && gateRunToken(g) === inside) return 0;
  }
  const began = now();
  const mins = (ms: number) => Math.round(ms / 6000) / 10;
  let notes = -1;
  const judge = rememberedHolders(holderState, now);
  for (;;) {
    const busy = browserBusy(root, { now: now(), gate, holderState: judge });
    const waited = now() - began;
    if (!busy.length) {
      if (notes >= 0) say(`the game's browser is free after ${mins(waited)} min: ${what} starts`);
      return waited;
    }
    if (waited >= waitMs) {
      throw new CliError(`${what} refused, nothing run: ${busy.join(' and ')} still run${busy.length > 1 ? '' : 's'} in this game after ${mins(waited)} min of waiting, and two browser runs at once starve each other (screenshots time out, the timed shots come late): run it again once ${busy.length > 1 ? 'they end' : 'that one ends'}`, 1, { error: { code: 'browser-busy', fix: `run ${what} again once that run ends` } });
    }
    if (notes < 0) say(`waiting for ${busy.join(' and ')} to end before ${what} starts (up to ${mins(waitMs)} min): two browser runs at once starve each other`);
    else if (Math.floor(waited / BROWSER_NOTE_MS) > notes) say(`still waiting (${mins(waited)} min so far): ${busy.join(' and ')}`);
    notes = Math.max(notes, Math.floor(waited / BROWSER_NOTE_MS));
    await pause(Math.min(pollMs, waitMs - waited));
  }
}

/**
 * Take this command's turn at the game's browser: wait for the browser runs already running (waitForBrowser, named by
 * `opts.what`, else by its command), then record this one (holdBrowserRun) until the returned release is called. It
 * never waits once it holds. A refusal after the wait holds nothing.
 */
export async function takeBrowserTurn(root: string, info: { command: string; estimateSec?: number | null }, opts: BrowserWaitOptions = {}): Promise<() => void> {
  await waitForBrowser(root, { ...opts, what: opts.what ?? info.command });
  return holdBrowserRun(root, info);
}

/** Run `fn` in this command's turn at the game's browser (takeBrowserTurn), its record released when `fn` ends, on error too. */
export async function inBrowserTurn<T>(root: string, info: { command: string; estimateSec?: number | null }, fn: () => Promise<T>, opts: BrowserWaitOptions = {}): Promise<T> {
  const release = await takeBrowserTurn(root, info, opts);
  try {
    return await fn();
  } finally {
    release();
  }
}
