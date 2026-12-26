// The worker and the watcher. A paid step may take minutes and an agent host may kill a command after two, so `recipe
// run` and `recipe advance` never run steps in their own process: they start a worker (the hidden command
// `_recipe-worker <run>`, spawned detached with shell:false, its stdout and stderr appended to `runs/<id>/stepper.log`),
// which takes the run's lock, advances with the real executor table, releases the lock and exits. The command the agent
// ran then watches the run: it reads the computed state and whether a worker is alive (the lock's rule, run-lock.mts:
// a fresh heartbeat, or the same process once the heartbeat is stale), waking on any change in the run's folder or
// after a short poll, and returns when the run waits on something, is finished, sealed or stuck and no worker runs it,
// or after its wait: then it says which step is running, for how long against the usual time for its step type (this
// machine's earlier receipts, else the type's declared usualSeconds), and to run `recipe advance <run>` again to keep
// watching. Killing the watcher harms nothing: the worker is a process of its own. A worker that ends with an error is
// said, with the end of its log. The worker writes its own log (recipe-worker.mts: redacted, kept to its newest MiB).
import { spawn as nodeSpawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { readFileSync, watch } from 'node:fs';
import type { FSWatcher } from 'node:fs';
import path from 'node:path';
import { CLI_ROOT, linkBelowScratch, toPosix } from '../paths.mts';
import { processState } from '../serve.mts';
import { cliErr } from '../services/ledger.mts';
import { runNow, unfoldedChoices } from './choices.mts';
import type { ExecutorTable } from './executors.mts';
import { listRuns, readRun, RUNS_DIR } from './receipts.mts';
import { lockState } from './run-lock.mts';
import { pathHolds, replacesMisfit } from './shipping.mts';
import type { HolderState, LockState } from './run-lock.mts';
import { stepType as registeredType } from './step-types.mts';
import type { RunStatus, WaitsOn } from './run-state.mts';
import { nextAction, recoverable, takeUpAgain } from './stepper.mts';
import type { Stop } from './stepper.mts';

/** The CLI entry a worker is started with. */
const CLI_FILE = path.join(CLI_ROOT, 'pixelriver.mjs');
/** The worker's log in a run's folder. */
export const STEPPER_LOG = 'stepper.log';
/** The watcher's longest pause between two looks at the run (it wakes sooner on a change in the run's folder). */
export const WATCH_POLL_MS = 250;
/** The watcher's default wait, in seconds, before it returns with the run still going. */
export const DEFAULT_WAIT_S = 100;
/** How many recent runs the usual time of a step type is read from. */
const USUAL_RUNS = 200;

/**
 * Start a run's worker: the CLI's hidden `_recipe-worker <run>`, detached (it outlives the command that started it),
 * shell:false, no stdio of the command's (the worker writes its own log). Refused through a link (`scratch-link`).
 * `spend: false` starts it with `--no-spend`: it starts no step that can spend or calls a service (stepper.mts), as Home
 * starts it (homeFinishBlock).
 */
export function startWorker(projectRoot: string, run: string, { env = process.env, spawn = nodeSpawn, spend = true }: { env?: NodeJS.ProcessEnv; spawn?: typeof nodeSpawn; spend?: boolean } = {}): ChildProcess {
  const root = path.resolve(projectRoot);
  const logFile = path.join(root, RUNS_DIR, run, STEPPER_LOG);
  if (linkBelowScratch(logFile)) throw cliErr(`a link or junction is on the way to ${toPosix(path.relative(root, logFile))}, so no worker is started`, 'scratch-link', 'make every folder below .pixelriver an ordinary folder inside the project');
  const child = spawn(process.execPath, [CLI_FILE, '_recipe-worker', run, '--cwd', root, ...(spend ? [] : ['--no-spend'])], { cwd: root, env, detached: true, stdio: 'ignore', windowsHide: true, shell: false });
  // a spawn that fails after the call is the watcher's to say (the exit below), never an uncaught error
  child.on('error', () => {});
  child.unref();
  return child;
}

/** The last lines of a run's worker log (at most `n`), for a worker that ended with an error. */
export function logTail(projectRoot: string, run: string, n = 3): string[] {
  try {
    return readFileSync(path.join(path.resolve(projectRoot), RUNS_DIR, run, STEPPER_LOG), 'utf8').split(/\r?\n/).filter((l) => l.trim()).slice(-n);
  } catch {
    return [];
  }
}

/** Resolve after `ms`, or sooner when anything in `dir` changes. */
function changeOrPoll(dir: string, ms: number): Promise<void> {
  return new Promise((resolve) => {
    let watcher: FSWatcher | null = null;
    let over = false;
    const done = () => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      try {
        watcher?.close();
      } catch {
        // already closed
      }
      resolve();
    };
    const timer = setTimeout(done, ms);
    try {
      watcher = watch(dir, { persistent: false }, done);
      watcher.on('error', done);
    } catch {
      // the poll alone wakes it
    }
  });
}

/**
 * How long an attempt of a step type usually takes, in seconds: the median of the earlier finished attempts of that type
 * on this machine (`from: 'here'`), else the type's declared usualSeconds (`from: 'declared'`); null when neither is known.
 */
export function usualSeconds(projectRoot: string, stepType: string, { skip = null }: { skip?: string | null } = {}): { seconds: number; from: 'here' | 'declared' } | null {
  const root = path.resolve(projectRoot);
  let ids: string[];
  try {
    ids = listRuns(root).slice(-USUAL_RUNS);
  } catch {
    ids = [];
  }
  const secs: number[] = [];
  for (const id of ids) {
    if (id === skip) continue;
    const r = readRun(root, id);
    for (const ev of r?.events ?? []) {
      // only attempts that finished their work (done, or a check's verdict), and never one a test's stand-in ran
      if (ev.type !== 'step-finished' || (ev.outcome !== 'done' && ev.outcome !== 'pass' && ev.outcome !== 'fail') || ev.recovered === true) continue;
      if (typeof ev.details === 'object' && ev.details !== null && Reflect.get(ev.details, 'testExecutor') === true) continue;
      const start = r?.events.find((e) => e.type === 'step-started' && e.step === ev.step && e.attempt === ev.attempt);
      if (start?.stepType !== stepType || typeof ev.startedAt !== 'string' || typeof ev.finishedAt !== 'string') continue;
      const s = (Date.parse(ev.finishedAt) - Date.parse(ev.startedAt)) / 1000;
      if (Number.isFinite(s) && s >= 0) secs.push(s);
    }
  }
  if (!secs.length) {
    const declared = registeredType(stepType)?.usualSeconds;
    return typeof declared === 'number' ? { seconds: declared, from: 'declared' } : null;
  }
  secs.sort((a, b) => a - b);
  const mid = Math.floor(secs.length / 2);
  return { seconds: secs.length % 2 ? secs[mid] : (secs[mid - 1] + secs[mid]) / 2, from: 'here' };
}

/** A step that is running now (started or calling): its id, type, attempt and how long it has run. */
export type Running = { step: string; stepType: string | null; attempt: number; state: 'started' | 'calling'; seconds: number; usual: { seconds: number; from: 'here' | 'declared' } | null };

/** The run's step that is started or calling, with its elapsed time and the usual time for its type. */
export function runningStep(projectRoot: string, run: string, now: number = Date.now()): Running | null {
  const cur = runNow(projectRoot, run);
  const s = cur?.view.steps.find((x) => x.state === 'started' || x.state === 'calling');
  if (!cur || !s || (s.state !== 'started' && s.state !== 'calling')) return null;
  const a = cur.model.steps.get(s.id)?.attempts.filter((x) => !x.stale).at(-1);
  const at = a ? Date.parse(a.started.at) : NaN;
  return { step: s.id, stepType: s.stepType, attempt: a?.attempt ?? 0, state: s.state, seconds: Number.isFinite(at) ? Math.max(0, Math.round((now - at) / 1000)) : 0, usual: s.stepType ? usualSeconds(projectRoot, s.stepType, { skip: run }) : null };
}

/** What a watch ends with. */
export type WatchResult = {
  run: string; status: RunStatus | null; waitsOn: WaitsOn; sealed: string | null;
  /** The watch ended at its wait with a worker still at work. */
  stillGoing: boolean;
  running: Running | null;
  worker: LockState;
  /** Why the run does not go on, when no worker runs it (nextAction's stop, or the worker's failure); null while it is going. */
  stopped: Stop | null;
  /** Choice files no event names yet. */
  unfolded: string[];
  /** The damage the run's log shows (none: it is sound). */
  damaged: string[];
};

/** Whether a run should get a worker: it is open and has work a worker can do (a step to run, a choice to fold, an attempt to settle, a cancel to seal). */
export function wantsWorker(projectRoot: string, run: string, executors: ExecutorTable): { want: boolean; stop: Stop | null } {
  const cur = runNow(projectRoot, run);
  if (!cur || cur.damaged.length || cur.view.sealed !== null) return { want: false, stop: null };
  if (cur.view.cancelled) return { want: true, stop: null };
  if (unfoldedChoices(projectRoot, run, cur.events).length) return { want: true, stop: null };
  if (cur.view.steps.some((s) => s.state === 'started' || s.state === 'calling')) return { want: true, stop: null };
  // a paid call recorded unclear that answered after all: a worker recovers its result
  if (recoverable(projectRoot, cur).length) return { want: true, stop: null };
  // a service attempt recorded unclear that was given its job by id since: a worker collects it
  if (cur.view.steps.some((s) => {
    const a = cur.model.steps.get(s.id)?.attempts.filter((x) => !x.stale).at(-1);
    return a?.outcome === 'unclear' && takeUpAgain(cur.model, s.id, a, true) !== null;
  })) return { want: true, stop: null };
  const next = nextAction(cur.view, cur.model, executors);
  return next.kind === 'stop' ? { want: false, stop: next.stop } : { want: true, stop: null };
}

/**
 * Why the person's answer written in Home (`choice`: their approval of a result, or their pick of a take; several
 * approvals given on one word: each) may not start
 * the run's worker, or null when it may: the worker `recipe advance` starts then folds it as that command would, under
 * the run's lock, and goes on, so an approval ships and a pick runs the steps after it without waiting for the agent.
 * It may only when nothing the run has left to do can spend or waits on someone:
 *   - the run reads whole and is open (not sealed, not cancelled, no stop-at step), and the answer is the only choice not
 *     folded yet;
 *   - an approval: its result has its take, its own chain settled, no verdict, and a path in the game that is free or
 *     holds the file the owner was told it replaces, and every other result of the run is shipped, set aside, or approved
 *     with a path; a pick: its step waits on that pick;
 *   - every step that is not done or skipped is a tool or check step that waits (ready, or blocked on such steps), whose
 *     pinned contract and registered step type both say it spends nothing (`paid`, the mark the gate and a failed check
 *     hold a step by) and whose registered type is marked `fromHome` (step-types.mts: local work alone, the same mark the
 *     stepper requires of a worker told not to spend); a check that failed on a result the person answers counts as
 *     settled. A step that can spend, a service step, agent work, another pick, a step left running, unclear or failed,
 *     or one whose type is not known or not marked stops it.
 * The worker is started with `--no-spend` all the same (startWorker), so a choice written after this look never makes it spend.
 */
export function homeFinishBlock(projectRoot: string, run: string, choice: string | readonly string[]): string | null {
  const root = path.resolve(projectRoot);
  const cur = runNow(root, run);
  if (!cur || cur.damaged.length) return 'the run does not read whole';
  const v = cur.view;
  if (v.sealed !== null || v.cancelled) return 'the run is over';
  if (cur.header.stopAt !== null) return 'the run stops at a step';
  const unfolded = unfoldedChoices(root, run, cur.events);
  const names = typeof choice === 'string' ? [choice] : choice;
  const answers = names.map((name) => unfolded.find((c) => c.name === name)?.choice ?? null);
  const mine = answers[0];
  if (!mine || answers.some((a) => !a || a.by !== 'person' || a.via !== 'home')) return 'the answer is not the person\'s from Home, or is folded already';
  if (unfolded.length !== names.length) return 'another choice waits to be folded';
  const settled = new Set(v.results.filter((r) => r.take !== null).flatMap((r) => r.failedChecks));
  const held = new Set([...cur.model.steps.values()].flatMap((m) => (m.heldBy ? [m.heldBy] : [])));
  if (answers.every((a) => a?.kind === 'approve')) {
    for (const a of answers) {
      const r = v.results.find((x) => x.name === a?.result);
      if (!r || r.take === null || !r.ready || r.approved || r.setAside) return 'its result does not wait for approval';
      if (r.out === null) return `result ${r.name} has no path in the game yet`;
      // a file in the way that the answer does not name stays: the agent gives the result another path
      if (!r.replace && pathHolds(root, r.out).at !== 'none' && replacesMisfit(root, cur, r.name, r.out, a?.replaces ?? { run: null, hash: r.take.hash }) !== null) return `another file is at ${r.out}`;
    }
    const approved = answers.map((a) => a?.result);
    const open = v.results.find((x) => !approved.includes(x.name) && !x.shipped && !x.setAside && !(x.approved && x.out !== null));
    if (open) return `result ${open.name} is not answered yet`;
    if (v.status === 'waiting' && !(v.waitsOn?.kind === 'approval' && approved.includes(v.waitsOn.result))) return 'the run waits on something else';
  } else if (mine.kind === 'pick' && answers.length === 1) {
    if (v.waitsOn?.kind !== 'pick' || v.waitsOn.step !== mine.step) return 'the run does not wait on that pick';
  } else return `a ${mine.kind} is not one Home goes on from`;
  for (const s of v.steps) {
    if (s.state === 'done' || s.state === 'skipped') continue;
    if (mine.kind === 'pick' && s.id === mine.step && s.state === 'pick') continue;
    if (s.state === 'failed' && s.kind === 'check' && settled.has(s.id) && !held.has(s.id)) continue;
    const m = cur.model.steps.get(s.id);
    const type = m?.body && (m.body.kind === 'tool' || m.body.kind === 'check') ? m.body.type : null;
    if (s.state !== 'ready' && s.state !== 'blocked') return `step ${s.id} is ${s.state}`;
    if (!m || type === null || (m.kind !== 'tool' && m.kind !== 'check')) return `step ${s.id} is ${m?.kind === 'agent' ? 'agent work' : m?.kind === 'choose' ? 'a pick' : m?.kind === 'service' ? 'a service step' : 'not a tool or check step'}`;
    const registered = registeredType(type);
    if (!m.contract || !registered) return `step ${s.id}'s type ${type} is not known here`;
    if (m.contract.paid === true || registered.paid === true) return `step ${s.id} can spend money`;
    // opt-in: only a type marked as local work runs from Home's start (a desktop render, a free provider call do not)
    if (registered.fromHome !== true) return `step ${s.id}'s type ${type} does not run from Home`;
  }
  return null;
}

/** How long the watcher keeps a process check's answer about a stale holder before asking again. */
const HOLDER_KEPT_MS = 5_000;

/**
 * Watch a run until it waits on something, is finished, sealed or stuck with no worker alive, or `waitMs` passes. A
 * worker is alive while the child this command started runs, or while the lock's holder is alive by the lock's rule
 * (lockState; a stale holder's process is asked at most every 5 s). A child that ended with an error is said, with the
 * end of the worker's log.
 */
export async function watchRun(projectRoot: string, run: string, { waitMs, child = null, executors, now = Date.now, holderState }: { waitMs: number; child?: ChildProcess | null; executors: ExecutorTable; now?: () => number; holderState?: HolderState }): Promise<WatchResult> {
  const root = path.resolve(projectRoot);
  const dir = path.join(root, RUNS_DIR, run);
  let exit: { code: number | null; signal: string | null } | null = child && (child.exitCode !== null || child.signalCode !== null) ? { code: child.exitCode, signal: child.signalCode } : null;
  child?.once('exit', (code, signal) => {
    exit = { code, signal };
  });
  child?.once('error', () => {
    exit = exit ?? { code: -1, signal: null };
  });
  // a stale holder's process is asked about at most every HOLDER_KEPT_MS
  const kept = new Map<string, { at: number; state: 'same' | 'gone' | 'unknown' }>();
  const ask: HolderState = (pid, startedAt) => {
    const key = `${pid}:${startedAt}`;
    const k = kept.get(key);
    if (k && now() - k.at < HOLDER_KEPT_MS) return k.state;
    const state = (holderState ?? ((p: number, s: number) => processState(p, s, {})))(pid, startedAt);
    kept.set(key, { at: now(), state });
    return state;
  };
  const deadline = now() + Math.max(0, waitMs);
  for (;;) {
    const seen = lockState(root, run, { now: now(), holderState: ask });
    // the worker this command started and saw end is not alive, whatever its last heartbeat says
    const oursEnded = child !== null && exit !== null && seen.holder !== null && seen.holder.pid === child.pid;
    const worker: LockState = oursEnded ? { held: false, holder: seen.holder } : seen;
    const cur = runNow(root, run);
    const live = (child !== null && exit === null) || (worker.held && cur?.view.sealed === null);
    const unfolded = cur ? unfoldedChoices(root, run, cur.events).map((c) => c.name) : [];
    const base = { run, status: cur?.view.status ?? null, waitsOn: cur?.view.waitsOn ?? null, sealed: cur?.view.sealed ?? null, worker, unfolded, damaged: cur?.damaged ?? [] };
    if (!live) {
      const ended: { code: number | null; signal: string | null } | null = exit;
      const failed = ended !== null && (ended.code !== 0 || ended.signal !== null);
      const tail = failed ? logTail(root, run) : [];
      const logPath = `${toPosix(RUNS_DIR)}/${run}/${STEPPER_LOG}`;
      const stop = cur && !cur.damaged.length ? nextAction(cur.view, cur.model, executors) : null;
      const stopped: Stop = failed && ended
        ? { why: 'worker-failed', step: null, message: `the worker stopped with ${ended.signal ? `signal ${ended.signal}` : `exit code ${ended.code}`}; the end of ${logPath}: ${tail.length ? tail.join(' | ') : '(empty)'}` }
        : cur?.damaged.length ? { why: 'damaged', step: null, message: `run ${run}'s log is damaged (${cur.damaged[0]}): pixelriver receipt verify ${run} says what changed` }
          : stop?.kind === 'stop' ? stop.stop
            : stop?.kind === 'hand' ? { why: 'waiting', step: stop.step, message: `the run waits on agent work at step ${stop.step}` }
            : stop ? { why: 'stuck', step: 'step' in stop ? stop.step : null, message: `no worker is running the run, and ${'step' in stop ? `step ${stop.step}` : stop.kind === 'ship' ? 'shipping its approved result' : 'its seal'} is next: pixelriver recipe advance ${run} continues it` }
              : { why: 'damaged', step: null, message: `run ${run} cannot be read whole (pixelriver receipt verify ${run} says why)` };
      return { ...base, stillGoing: false, running: runningStep(root, run, now()), stopped };
    }
    if (now() >= deadline) return { ...base, stillGoing: true, running: runningStep(root, run, now()), stopped: null };
    await changeOrPoll(dir, Math.min(WATCH_POLL_MS, Math.max(1, deadline - now())));
  }
}

/** Seconds in words: "under 1 s", "40 s", "3 min 5 s". */
export function secondsWords(n: number): string {
  if (n < 0.5) return 'under 1 s';
  const s = Math.round(n);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
}

/** The worker in words: "a worker is at it (last seen 4 s ago)", or "no worker". */
export function workerWords(state: LockState): string {
  if (state.held && state.holder) return `a worker is at it (last seen ${secondsWords(state.holder.ageSec)} ago)`;
  return 'no worker';
}
