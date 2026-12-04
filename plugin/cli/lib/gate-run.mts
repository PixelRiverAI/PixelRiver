// The gate run record (.pixelriver/gate/running.json): which `pixelriver scenario run` is running now, so a second run
// says so instead of starting a suite beside it, and the status line, `pixelriver status`, `pixelriver turn` and the
// activity record can say "gate running since HH:MM" while the agent waits on its own gate (a run in the background
// ends the agent's turn, which would otherwise read as "waiting on you").
//
// The running process keeps `at` fresh (a heartbeat every HEARTBEAT_MS), so readers tell a live run from a dead one
// without spawning anything (`readGateRun`: cheap enough for the status line). Only a second run that wants to start
// checks the holder's pid and process start time (AGENTS.md: never trust a bare pid; Windows reuses them) before it
// takes the record over.
//
// The record is created exclusively (a hard link of a finished file, so a reader never sees half of it), so of two
// runs that start at once one holds it and the other is told. A run only ever rewrites or removes its own record: a
// run whose record was taken over (it looked dead) stops its heartbeat instead of writing over the new holder's.
//
// The record says the run's kind (quick, changed, all, named), so a quick check that finds it held can pre-empt the
// owed run (changed) or supersede its own session's quick check: it writes a request naming the holder by its token
// (PREEMPT_FILE, requestPreempt), the holder's suite reads it before each scenario it starts (preemptRequested) and
// stops starting them, and the quick check takes the record once it is released (commands/scenario.mts has the rules).
//
// The record says whose shell call started the run when a helper's did (`agentId`): the PreToolUse hook notes each
// gate start with its agent id (GATE_STARTS_FILE, noteGateStart) and the run claims the newest of its session and kind
// (claimGateStart), so the activity record never reads a helper's gate as the main agent's approved call.
import { existsSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { isObj, writeJsonAtomic } from './services/ledger.mts';
import { processState } from './serve.mts';

/** Where the record lives, relative to the game root. */
export const GATE_RUN_FILE = path.join('.pixelriver', 'gate', 'running.json');

/** How often the running gate refreshes `at`. */
export const HEARTBEAT_MS = 15_000;

/** A record whose `at` is older than this is a run that died without removing it. */
export const GATE_RUN_STALE_MS = 60_000;

/**
 * The environment variable a gate sets for the processes it starts (git commit and its hooks): a `pixelriver scenario
 * run` in a pre-commit hook runs inside the gate that holds the record, so it must not be refused as a second gate.
 */
export const GATE_RUN_ENV = 'PIXELRIVER_GATE_RUN';

/** A quick check's request that the run holding the record stop starting scenarios, relative to the game root. */
export const PREEMPT_FILE = path.join('.pixelriver', 'gate', 'preempt.json');

/** How often a quick check waiting for the record looks at it again. */
export const PREEMPT_POLL_MS = 500;

/** How long a quick check waits for another session's quick check before it is refused (gate-running). */
export const QUICK_WAIT_MS = 120_000;

/**
 * What a run is, from its flags: `quick` (--quick), `changed` (--changed: the owed run), `all` (the full gate: --all, or
 * no selection) or `named` (scenarios named on the command line).
 */
export const GATE_RUN_KINDS = Object.freeze(['quick', 'changed', 'all', 'named'] as const);
export type GateRunKind = (typeof GATE_RUN_KINDS)[number];
const isKind = (v: unknown): v is GateRunKind => typeof v === 'string' && (GATE_RUN_KINDS as readonly string[]).includes(v);

/** What a running gate records about itself. */
export type GateRun = {
  pid: number;
  /** The process start time (ms since the epoch), to tell this process from a later one that reused its pid. */
  processStartedAt: number;
  /**
   * When the run began (its command's start, before any wait: for the game's browser and for the record; of two quick
   * checks the newer is told by it), when it took the record (the time its run counts from: what has run so far and
   * when its estimate ends) and when it last said it is alive (ISO).
   */
  began: string;
  heldSince: string;
  at: string;
  /** The command line as typed (`scenario run --all --commit -m "…"`), clipped. */
  command: string;
  /** Where its report will be (report.json under it), project-relative; null until the run picks it. */
  outDir: string | null;
  /** The run's own estimate in seconds, when it has one. */
  estimateSec: number | null;
  /** The host session that started it, when known. */
  sessionId: string | null;
  /**
   * The helper (the host's agent id) whose shell call started it, from the start the PreToolUse hook noted
   * (claimGateStart); null for the main agent, a host with no session id, the owner's terminal, and a record without it.
   */
  agentId: string | null;
  /** What it runs (GATE_RUN_KINDS); a record written without one (an older CLI) reads as `named`. */
  kind: GateRunKind;
};

/** A record read back, with whether its heartbeat is fresh. */
export type GateRunRead = GateRun & { fresh: boolean; ageSec: number };

const fileOf = (root: string) => path.join(root, GATE_RUN_FILE);

function parse(value: unknown): GateRun | null {
  if (!isObj(value)) return null;
  const v = value as Record<string, unknown>;
  const { pid, began, at, command } = v;
  if (typeof pid !== 'number' || !Number.isInteger(pid) || typeof began !== 'string' || typeof at !== 'string' || typeof command !== 'string') return null;
  if (!Number.isFinite(Date.parse(began)) || !Number.isFinite(Date.parse(at))) return null;
  return {
    pid,
    processStartedAt: typeof v.processStartedAt === 'number' && Number.isFinite(v.processStartedAt) ? v.processStartedAt : NaN,
    began,
    // a record an older CLI wrote has only `began`, taken when it went for the record
    heldSince: typeof v.heldSince === 'string' && Number.isFinite(Date.parse(v.heldSince)) ? v.heldSince : began,
    at,
    command,
    outDir: typeof v.outDir === 'string' ? v.outDir : null,
    estimateSec: typeof v.estimateSec === 'number' && Number.isFinite(v.estimateSec) ? v.estimateSec : null,
    sessionId: typeof v.sessionId === 'string' ? v.sessionId : null,
    agentId: typeof v.agentId === 'string' && v.agentId ? v.agentId : null,
    kind: isKind(v.kind) ? v.kind : 'named',
  };
}

/**
 * The gate run record, or null when there is none or it does not parse. Cheap: one small file read, no process
 * check. `fresh` is false once the heartbeat is older than GATE_RUN_STALE_MS (a run that died without cleaning up);
 * readers that show status treat a stale record as no run.
 */
export function readGateRun(root: string, { now = Date.now() }: { now?: number } = {}): GateRunRead | null {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(fileOf(root), 'utf8'));
  } catch {
    return null;
  }
  const run = parse(raw);
  if (!run) return null;
  const ageMs = Math.max(0, now - Date.parse(run.at));
  return { ...run, fresh: ageMs <= GATE_RUN_STALE_MS, ageSec: Math.round(ageMs / 1000) };
}

/** A live gate run (fresh heartbeat), or null: what status readers use. */
export function liveGateRun(root: string, opts: { now?: number } = {}): GateRunRead | null {
  const run = readGateRun(root, opts);
  return run && run.fresh ? run : null;
}

/** The value of GATE_RUN_ENV for a record: its pid and when it began, which no other run shares. */
export const gateRunToken = (run: { pid: number; began: string }) => `${run.pid}:${run.began}`;

/** The handle a started run keeps: `release` stops the heartbeat and removes the record if it is still this run's. */
export type GateRunHandle = {
  record: GateRun;
  /** GATE_RUN_ENV's value for the processes this run starts. */
  token: string;
  /** A run inside the holder (its commit's pre-commit hook): it holds nothing, and a pre-empt request is not for it. */
  inside: boolean;
  release: () => void;
  /** Where the report will be (absolute or project-relative; stored project-relative) and the run's estimate. */
  setOutDir: (outDir: string, estimateSec?: number | null) => void;
};

/** Test hooks and the identity of this process. */
export type GateRunDeps = {
  now?: () => number;
  pid?: number;
  processStartedAt?: number;
  /** processState (serve.mts) by default: 'same', 'gone' or 'unknown'. */
  holderState?: (pid: number, startedAt: number) => 'same' | 'gone' | 'unknown';
  /** Starts the heartbeat and returns its stop function (an unref'd setInterval by default). */
  startTimer?: (fn: () => void, ms: number) => () => void;
};

function unrefTimer(fn: () => void, ms: number): () => void {
  const h = setInterval(fn, ms);
  h.unref();
  return () => clearInterval(h);
}

/**
 * Create `file` holding `text` only when there is none: a hard link of a finished temporary file (a reader never sees
 * half of it), or where the file system has no hard links (exFAT, FAT32, some network shares) an exclusive write.
 * @returns false when the file is there already
 */
function createExclusive(file: string, text: string): boolean {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}-${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, text);
  try {
    linkSync(tmp, file);
    return true;
  } catch (err) {
    if (isObj(err) && (err as { code?: unknown }).code === 'EEXIST') return false;
    try {
      writeFileSync(file, text, { flag: 'wx' });
      return true;
    } catch (again) {
      if (isObj(again) && (again as { code?: unknown }).code === 'EEXIST') return false;
      throw again;
    }
  } finally {
    rmSync(tmp, { force: true });
  }
}

const sameRun = (a: { pid: number; began: string } | null, b: { pid: number; began: string }) => a !== null && a.pid === b.pid && a.began === b.began;

const removeQuietly = (file: string) => {
  try {
    rmSync(file, { force: true });
  } catch {
    // the exclusive create below then finds it there and the next pass judges it again
  }
};

/** The record in `file` as parsed, or null (none, unreadable, or not a record). */
function recordIn(file: string): GateRun | null {
  try {
    return parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    return null;
  }
}

/**
 * Take the record judged stale (`judged`; null: one that did not parse) out of the way: it is moved aside (atomic, so of
 * two runs taking it over one moves it), and when what was moved is not that record (another run took it over and made
 * its own meanwhile) it is put back, never over a record that is there again: by a hard link, or where the file system
 * has none by writing its content exclusively. A plain remove after the check could remove the other run's new record,
 * and both runs would then hold it (git-tree.mts takeOverLock does the same for the commit lock).
 */
export function takeOverGateRun(file: string, judged: GateRun | null): void {
  const aside = `${file}.stale-${process.pid}-${randomBytes(4).toString('hex')}`;
  try {
    renameSync(file, aside);
  } catch {
    return; // gone meanwhile (released, or moved by another run): the exclusive create decides
  }
  const moved = recordIn(aside);
  const same = judged ? sameRun(moved, judged) : moved === null;
  if (!same) {
    try {
      linkSync(aside, file);
    } catch (err) {
      if (!(isObj(err) && (err as { code?: unknown }).code === 'EEXIST')) {
        try {
          writeFileSync(file, readFileSync(aside), { flag: 'wx' });
        } catch {
          // there again, or not writable: the exclusive create below then fails and the next pass judges what is there
        }
      }
    }
  }
  removeQuietly(aside);
}

/** End this process by `sig` again, as playtest.mts raiseSignal does: Windows cannot send itself SIGHUP or SIGBREAK. */
function endBySignal(sig: string): void {
  try {
    process.kill(process.pid, sig);
  } catch {
    const code = Object.entries(os.constants.signals).find(([name]) => name === sig)?.[1];
    process.exit(128 + (code ?? 1));
  }
}

/**
 * The re-raise for a signal cleanup (installSignalCleanup, playtest.mts) installed before others, such as the gate's own
 * before the dev server's: it raises the signal only when no other listener for it is left, and otherwise leaves that to
 * them, with a raise of its own after they ran in case none does. On Windows a raised SIGINT or SIGTERM ends the process
 * at once (TerminateProcess), so a raise from the first listener would skip the dev server's cleanup after it; the
 * listeners an emit runs are fixed when it starts, so the later ones still run.
 */
export function raiseWhenLast({ raise = endBySignal, listenerCount = (sig: string) => process.listenerCount(sig), later = (fn: () => void) => void setImmediate(fn) }: { raise?: (sig: string) => void; listenerCount?: (sig: string) => number; later?: (fn: () => void) => void } = {}): (sig: string) => void {
  return (sig) => {
    if (listenerCount(sig) === 0) raise(sig);
    else later(() => raise(sig));
  };
}

/**
 * Take the record for this run. Another run holds it while its heartbeat is fresh, or (heartbeat stale) while its
 * process is provably the same one (a run stuck in synchronous work): then `{ held }` names it and nothing is written.
 * A record whose holder is gone (pid plus process start time), whose heartbeat is stale and whose holder cannot be
 * checked, that does not parse, or that is this very process's, is taken over. `inside` (GATE_RUN_ENV of this process):
 * a run started by the run that holds the record (its commit's pre-commit hook) runs inside it, with a handle that
 * changes nothing. `kind` is what the run is (`named` when not given). `began`: when the command started (ISO; a quick
 * check that waited for the record keeps its own start, so a newer check can tell it is older), else now; `heldSince`
 * is always now, when this run takes the record. A run that takes the record drops a pre-empt request left for an
 * earlier holder.
 */
export function startGateRun(root: string, info: { command: string; kind?: GateRunKind; outDir?: string | null; estimateSec?: number | null; sessionId?: string | null; agentId?: string | null; inside?: string | null; began?: string }, deps: GateRunDeps = {}): { held: GateRunRead } | { handle: GateRunHandle } {
  const now = deps.now ?? Date.now;
  const pid = deps.pid ?? process.pid;
  const startedAt = deps.processStartedAt ?? performance.timeOrigin;
  const file = fileOf(root);
  const t = new Date(now()).toISOString();
  const record: GateRun = {
    pid,
    processStartedAt: startedAt,
    began: info.began ?? t,
    heldSince: t,
    at: t,
    command: info.command.length > 200 ? `${info.command.slice(0, 199)}…` : info.command,
    outDir: info.outDir ?? null,
    estimateSec: info.estimateSec ?? null,
    sessionId: info.sessionId ?? null,
    agentId: info.agentId ?? null,
    kind: info.kind ?? 'named',
  };
  // a record that appears between the check and the create (another run starting at the same moment) is judged again
  // on the next pass, and then it holds
  for (let pass = 0; pass < 3; pass++) {
    const existing = readGateRun(root, { now: now() });
    if (existing && info.inside && gateRunToken(existing) === info.inside) {
      const noop = () => {};
      return { handle: { record: existing, token: info.inside, inside: true, release: noop, setOutDir: noop } };
    }
    if (existing) {
      const self = existing.pid === pid && Number.isFinite(existing.processStartedAt) && Math.abs(existing.processStartedAt - startedAt) < 1000;
      if (!self) {
        const state = Number.isFinite(existing.processStartedAt)
          ? (deps.holderState ?? ((p, s) => processState(p, s, {})))(existing.pid, existing.processStartedAt)
          : 'unknown';
        if (state === 'same' || (state === 'unknown' && existing.fresh)) return { held: existing };
      }
      // taken over: moved away only while it is still the record judged here, never a new holder's that replaced it
      takeOverGateRun(file, existing);
    } else if (existsSync(file)) {
      // a record that does not parse (torn by a crash, or not ours): nothing can hold it
      takeOverGateRun(file, null);
    }
    if (createExclusive(file, `${JSON.stringify(record, null, 2)}\n`)) {
      // a request names the run that held the record when it was made: one for an earlier holder is answered or orphaned
      dropRequest(root, (target) => target !== gateRunToken(record));
      return { handle: holding(root, record, now, deps) };
    }
  }
  const holder = readGateRun(root, { now: now() });
  if (holder) return { held: holder };
  throw new Error(`${GATE_RUN_FILE.split(path.sep).join('/')} could not be taken: another run keeps replacing it`);
}

/** The heartbeat and the handle of a run that holds the record. */
function holding(root: string, record: GateRun, now: () => number, deps: GateRunDeps): GateRunHandle {
  const file = fileOf(root);
  let lost = false;
  // a write only while the record on disk is still this run's: a run taken over as dead never writes over the new one
  const write = () => {
    if (lost) return;
    if (!sameRun(readGateRun(root, { now: now() }), record)) {
      lost = true;
      return;
    }
    writeJsonAtomic(file, record);
  };
  let stopBeat = () => {};
  const beat = () => {
    record.at = new Date(now()).toISOString();
    try {
      write();
    } catch {
      // a missed heartbeat only makes the record look older
    }
    if (lost) stopBeat();
  };
  stopBeat = (deps.startTimer ?? unrefTimer)(beat, HEARTBEAT_MS);
  let released = false;
  const token = gateRunToken(record);
  return {
    record,
    token,
    inside: false,
    setOutDir(outDir, estimateSec) {
      const rel = path.isAbsolute(outDir) ? path.relative(root, outDir) : outDir;
      record.outDir = rel.split(path.sep).join('/');
      if (estimateSec !== undefined) record.estimateSec = estimateSec;
      try {
        write();
      } catch {
        // the next heartbeat writes it
      }
    },
    release() {
      if (released) return;
      released = true;
      stopBeat();
      if (sameRun(readGateRun(root, { now: now() }), record)) {
        try {
          rmSync(file, { force: true });
        } catch {
          // a leftover record goes stale within GATE_RUN_STALE_MS
        }
      }
      // the request this run answered goes with it
      dropRequest(root, (target) => target === token);
    },
  };
}

/** A pre-empt request as written: the holder's token, who asked and when. */
type PreemptRequest = { target: string; by: { pid: number; kind: GateRunKind; sessionId: string | null }; at: string };

/** The target token of the pre-empt request, or null when there is none or it does not parse. */
function requestTarget(root: string): string | null {
  try {
    const raw: unknown = JSON.parse(readFileSync(path.join(root, PREEMPT_FILE), 'utf8'));
    if (!isObj(raw)) return null;
    const target = (raw as Record<string, unknown>).target;
    return typeof target === 'string' ? target : null;
  } catch {
    return null;
  }
}

/** Remove the pre-empt request when `drop` says so of its target (a request that does not parse always goes). */
function dropRequest(root: string, drop: (target: string) => boolean): void {
  const file = path.join(root, PREEMPT_FILE);
  if (!existsSync(file)) return;
  const target = requestTarget(root);
  if (target === null || drop(target)) removeQuietly(file);
}

/**
 * Ask the run holding the record (`target`, as read) to stop starting scenarios: a quick check pre-empting the owed run
 * or superseding its own session's quick check (`by`). The request names the run by its token, so a later run never
 * reads it as its own; a newer request replaces it.
 */
export function requestPreempt(root: string, target: GateRunRead, by: { pid: number; kind: GateRun['kind']; sessionId: string | null }): void {
  const file = path.join(root, PREEMPT_FILE);
  mkdirSync(path.dirname(file), { recursive: true });
  const request: PreemptRequest = { target: gateRunToken(target), by: { pid: by.pid, kind: by.kind, sessionId: by.sessionId }, at: new Date().toISOString() };
  writeJsonAtomic(file, request);
}

/**
 * Whether a quick check asked this run to stop: the request names its token. Cheap (one small file read), so the suite
 * asks before each scenario it starts. A run inside the holder (its pre-commit hook) is never asked: it finishes.
 */
export function preemptRequested(root: string, handle: GateRunHandle): boolean {
  return !handle.inside && requestTarget(root) === handle.token;
}

/**
 * The gate starts the PreToolUse hook saw, relative to the game root: which agent's shell call starts which kind of gate
 * (activity.mts noteActivity). A helper shares its session's id and its shell gets no agent id of its own (Claude Code
 * sets the same environment for a subagent's commands as for the main agent's), so the run learns whose call it is from
 * here (claimGateStart).
 */
export const GATE_STARTS_FILE = path.join('.pixelriver', 'gate', 'starts.json');
/** A start older than this is no longer claimed (a call the owner never approved): an approval wait goes stale as soon. */
const START_KEEP_MS = 60 * 60_000;
const MAX_STARTS = 16;
/** A gate start as noted: the session, the helper's agent id (null: the main agent), the kind its command runs, when. */
export type GateStart = { session: string; agent: string | null; kind: GateRunKind; at: string };

/** The starts noted within START_KEEP_MS of `now`, oldest first; [] when there are none or they do not read. */
function readStarts(root: string, now: number): GateStart[] {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path.join(root, GATE_STARTS_FILE), 'utf8'));
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const out: GateStart[] = [];
  for (const v of raw) {
    if (!isObj(v)) continue;
    const { session, agent, kind, at } = v as Record<string, unknown>;
    if (typeof session !== 'string' || !session || !isKind(kind) || typeof at !== 'string' || !Number.isFinite(Date.parse(at))) continue;
    if (agent !== null && (typeof agent !== 'string' || !agent)) continue;
    if (now - Date.parse(at) > START_KEEP_MS) continue;
    out.push({ session, agent, kind, at });
  }
  return out;
}

/**
 * Note that an agent's shell call starts a gate of `kind` (the PreToolUse hook, before the call runs): the run claims it
 * when it starts. Keeps the newest MAX_STARTS within START_KEEP_MS. Best effort: never throws.
 */
export function noteGateStart(root: string, start: GateStart): void {
  try {
    const kept = [...readStarts(root, Date.parse(start.at)), start].slice(-MAX_STARTS);
    const file = path.join(root, GATE_STARTS_FILE);
    mkdirSync(path.dirname(file), { recursive: true });
    writeJsonAtomic(file, kept);
  } catch {
    // a start not noted: the run records no agent id, and reads as today
  }
}

/**
 * The agent id of the newest start noted for this session and kind (a --quick start for a run that runs as --changed),
 * which this run takes (it is removed): null for the main agent's start, or when there is none. The newest, because a
 * call that waits at an approval prompt starts after the calls that did not wait. Never throws.
 */
export function claimGateStart(root: string, { session, kind, now = Date.now() }: { session: string; kind: GateRunKind; now?: number }): string | null {
  try {
    const starts = readStarts(root, now);
    const i = starts.findLastIndex((s) => s.session === session && (s.kind === kind || (s.kind === 'quick' && kind === 'changed')));
    if (i < 0) return null;
    writeJsonAtomic(path.join(root, GATE_STARTS_FILE), starts.filter((_, j) => j !== i));
    return starts[i].agent;
  } catch {
    return null;
  }
}

/** An ISO time as the local clock reads it: "14:05". */
export const hhmm = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const reportOf = (outDir: string) => path.posix.join(outDir.split(path.sep).join('/'), 'report.json');

/**
 * "gate running since 14:05 (4 min so far, about 7 min in all; report: .pixelriver/gate/r3/report.json)", from when it
 * took the record (`heldSince`): a wait for the game's browser before it is no run time.
 */
export function gateRunText(run: GateRunRead, { now = Date.now() }: { now?: number } = {}): string {
  const ranMin = Math.max(0, Math.round((now - Date.parse(run.heldSince)) / 60_000));
  const est = run.estimateSec ? `, about ${Math.max(1, Math.round(run.estimateSec / 60))} min in all` : '';
  const report = run.outDir ? `; report: ${reportOf(run.outDir)}` : '';
  return `gate running since ${hhmm(run.heldSince)} (${ranMin} min so far${est}${report})`;
}

/**
 * Why a second gate does not start: "a gate started 14:05 is still running (pid 4242: pixelriver scenario run --all
 * --commit -m "…"); it commits on its own when green; its report will be <outDir>/report.json: wait for it, do not
 * start it again". One sentence with no full stop (a CliError message).
 */
export function heldGateText(run: GateRunRead): string {
  const commits = /(?:^|\s)--commit(?:\s|=|$)/.test(run.command) ? '; it commits on its own when green' : '';
  const report = run.outDir ? `; its report will be ${reportOf(run.outDir)}` : '; its report folder is not picked yet (pixelriver status shows it once it is)';
  const quiet = run.fresh ? '' : ` (its process is alive but its heartbeat stopped ${run.ageSec} s ago)`;
  return `a gate started ${hhmm(run.heldSince)} is still running (pid ${run.pid}: ${run.command})${quiet}${commits}${report}: wait for it, do not start it again`;
}

/**
 * Why a quick check does not pre-empt a full gate (kind all or named): "a full gate is running until about 14:12: run
 * the quick check after it", from when it took the record (`heldSince`: its wait for the game's browser is no run
 * time) and its estimate. Before the run has an estimate there is no end to give, so it says when the gate started: "a
 * full gate is running (started 14:05, no estimate yet): run the quick check after it". Which run it is goes in the
 * refusal's details (`held`). One sentence with no full stop (a CliError message).
 */
export function fullGateText(run: GateRunRead): string {
  const when = run.estimateSec ? ` until about ${hhmm(new Date(Date.parse(run.heldSince) + run.estimateSec * 1000).toISOString())}` : ` (started ${hhmm(run.heldSince)}, no estimate yet)`;
  return `a full gate is running${when}: run the quick check after it`;
}
