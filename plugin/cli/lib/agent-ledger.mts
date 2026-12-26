// The background-agent ledger (.pixelriver/agents.jsonl): which helpers were started, with what time box and partial-results
// notes file, and which reported done. `pixelriver agent start|done|list` write and read it; `pixelriver status` prints a
// "background:" line per helper still out, from its box and how long ago its notes file last changed.
// One JSON line per event: a start line { name, role, box, notes, startedAt }, and on done the same record with doneAt
// (and result). A short line with no startedAt ({ name, doneAt, result }, as an agent may append by hand) closes the
// newest run of its name too. Appends never rewrite the file. readAgentRuns is the one parser (lint and the Stop hook
// read through it); it parses the file once per process while it is unchanged (file-memo.mts), and the writers here fold
// the line they append into that parse, so a status line or a hook that asks several times reads the file once.
// A line is untrusted input: only the fields of AgentRun with their own types are read (a hand-typed `box: "30"`,
// `notes: null` or a field no writer here sets is left out), so every reader works on the shapes it expects.
// Tracks: every run has a track (look, audio, ui, story, other; the lead's is look), from --track or from its name.
// The hooks record runs by the host's agent id (agentId, agent-auto.mts): SubagentStart starts one, the Agent tool call
// (PostToolUse) fills its name, box and notes, SubagentStop closes it. Lines a hook writes carry auto: true and never
// override what `pixelriver agent start` set; an amend line ({ name, agentId?, amend: true, … }) changes a run without
// restarting it. A host start for a name whose newest run is out with no agentId, started within JOIN_MINUTES, joins
// that run: the lead's `pixelriver agent start` and the host's own record are one helper. A host start for an agent id
// whose run is done is a resumed helper (SendMessage): a new run under the same name and agent id.
import { appendFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { isoDateTime } from './dates.mts';
import { fail } from './output.mts';
import { linkBelowScratch, toPosix } from './paths.mts';
import { ensureScratch } from './services/ledger.mts';
import { memoAppend, memoRead, type FileMemo } from './file-memo.mts';
import { lastProcessStart } from './hooks/index.mts';

export const LEDGER_FILE = path.join('.pixelriver', 'agents.jsonl');
/** Notes unchanged this long (minutes) at box end: a helper the host does not track is treated as dead (pixelriver-build references/orchestration.md §6). */
export const QUIET_MINUTES = 5;
/** Undone helpers older than this (minutes) are left out of the status lines (a dead session long ago). */
export const LEDGER_HORIZON_MINUTES = 24 * 60;
export const AGENT_NAME_RE = /^[A-Za-z0-9][\w.-]{0,63}$/;
export const MAX_BOX_MINUTES = 240;
/** A host start this close (minutes, either side) to an open run of the same name with no agentId is that run. */
export const JOIN_MINUTES = 60;
/**
 * A run the host tracks (it has an agentId) is at work until SubagentStop closes it: past its box it is over-box, however
 * long that lasts. It is dead only when a host process has started since the run did (the session that ran it may be gone
 * and never report its end), once it is this many minutes past its box (or twice its box, the longer) with no fresh notes.
 */
export const TRACKED_DEAD_MINUTES = 60;

/** The tracks a helper can be in. The lead's own work is the look track. */
export const TRACKS = Object.freeze(['look', 'audio', 'ui', 'story', 'other']);
export const LEAD_TRACK = 'look';
/** Name segments (split on - . _) that put a helper in a track; any other name stays in the lead's track. */
export const TRACK_WORDS = Object.freeze({
  audio: ['audio', 'sfx', 'sound', 'sounds', 'music', 'snd', 'voice', 'vo'],
  ui: ['ui', 'hud', 'menu', 'menus', 'ux'],
  story: ['story', 'lore', 'dialog', 'dialogue', 'narrative', 'writing', 'script'],
  other: ['other'],
  look: ['look'],
});
export const TRACK_RE = /^[a-z][a-z0-9-]{0,23}$/;

/**
 * A run as the ledger keeps it: what its lines set. A line's field of another type than this (a hand-typed line) is left
 * out when the line is read.
 */
export type AgentRun = {
  name: string; role?: string; box?: number; notes?: string; startedAt?: string; doneAt?: string; result?: string;
  supersededAt?: string; track?: string; agentId?: string; auto?: boolean; amend?: boolean; doneBy?: string;
  agentType?: string; desc?: string; meta?: string; files?: string[]; harvested?: number; stoppedAt?: string;
};
/** A run with a readable start: the rows of readAgents. */
export type StartedRun = AgentRun & { startedAt: string };

/**
 * The track a helper's name puts it in: the first segment (split on - . _) naming one, else the lead's track (look).
 * w9-audio -> audio, w8-ui -> ui, w9-story -> story, w8-road / w8-fx2 / review-r7-world -> look.
 */
export function inferTrack(name: unknown) {
  for (const seg of String(name ?? '').toLowerCase().split(/[-._]+/)) {
    for (const [track, words] of Object.entries(TRACK_WORDS)) if (words.includes(seg)) return track;
  }
  return LEAD_TRACK;
}

/** A run's track: the one it was given, else the one its name puts it in. */
export const trackOf = (run: { track?: unknown; name?: unknown } | null | undefined) => (typeof run?.track === 'string' && TRACK_RE.test(run.track) ? run.track : inferTrack(run?.name));

/** A host's agent id as the ledger keeps it ("agent-a9e1…" and "a9e1…" are one id), or null. */
export function normAgentId(id: unknown) {
  if (typeof id !== 'string') return null;
  const s = id.trim().replace(/^agent-/, '');
  return /^[\w.-]{4,80}$/.test(s) ? s : null;
}

/** A readable ISO start time. */
const isStart = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));
const isStartedRun = (run: AgentRun): run is StartedRun => isStart(run.startedAt);
/** What a run's start line set: a line that only closes the run never changes them. */
const START_FIELDS = ['startedAt', 'role', 'box', 'notes'] as const;
/** What an amend line (or a host line joining a run) may set; a hook's value never replaces one a person set. */
const AMEND_FIELDS = ['role', 'box', 'notes', 'track', 'files', 'desc', 'agentType', 'meta'] as const;
/** What a run keeps when another run with the same agent merges into it (the host's record of one helper). */
const HOST_FIELDS = ['agentType', 'desc', 'meta', 'doneAt', 'doneBy', 'result', 'harvested'] as const;
/** What a line that closes or amends a run sets whenever it has them. */
const CLOSE_FIELDS = ['doneAt', 'doneBy', 'result', 'harvested', 'stoppedAt'] as const;
/** The ledger's text fields, as a line may carry them. */
const TEXT_FIELDS = ['role', 'notes', 'startedAt', 'doneAt', 'result', 'supersededAt', 'track', 'agentId', 'doneBy', 'agentType', 'desc', 'meta', 'stoppedAt'] as const;

/** Copy field `k` from `from` to `to` when `from` has it. */
function copyField<K extends keyof AgentRun>(to: Partial<AgentRun>, from: Partial<AgentRun>, k: K) {
  const v = from[k];
  if (v !== undefined && v !== null) to[k] = v;
}

/** One ledger line as a run's fields, or null for a line that is no record (not an object, or no name). */
function lineRecord(raw: unknown): AgentRun | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const entries: Array<[string, unknown]> = Object.entries(raw);
  const got = new Map(entries);
  const name = got.get('name');
  if (typeof name !== 'string') return null;
  const rec: AgentRun = { name };
  for (const k of TEXT_FIELDS) {
    const v = got.get(k);
    if (typeof v === 'string') rec[k] = v;
  }
  const box = got.get('box');
  if (typeof box === 'number') rec.box = box;
  const harvested = got.get('harvested');
  if (typeof harvested === 'number') rec.harvested = harvested;
  if (got.get('auto') === true) rec.auto = true;
  if (got.get('amend') === true) rec.amend = true;
  const files = got.get('files');
  if (Array.isArray(files)) rec.files = files.filter((f): f is string => typeof f === 'string');
  return rec;
}

/**
 * Apply an amend line (or a host line about a run that exists) to `run`. A field a line without auto: true set (the
 * person's `pixelriver agent start`) is kept against later auto lines; doneAt, doneBy, result and harvested are taken when
 * present.
 */
function amendRun(run: AgentRun, rec: AgentRun, manual: Map<AgentRun, Set<string>>) {
  const set = manual.get(run) ?? new Set<string>();
  manual.set(run, set);
  for (const k of AMEND_FIELDS) {
    if (rec[k] === undefined || rec[k] === null) continue;
    if (rec.auto && set.has(k)) continue;
    copyField(run, rec, k);
    if (!rec.auto) set.add(k);
  }
  for (const k of CLOSE_FIELDS) copyField(run, rec, k);
  const id = normAgentId(rec.agentId);
  if (id && !run.agentId) run.agentId = id;
}

/**
 * Where reading the ledger stands after its lines so far: the runs, oldest first, and what the next line is matched
 * against. The rules read one line after another, so the lines this process appends continue the same state.
 */
type LedgerState = {
  runs: AgentRun[];
  /** name -> its newest run */
  newest: Map<string, AgentRun>;
  /** agent id -> its run */
  byId: Map<string, AgentRun>;
  /** run -> the fields a person set (an auto line never replaces them) */
  manual: Map<AgentRun, Set<string>>;
  /** runs merged into another (the host's record of a helper the lead started by hand): never shown */
  merged: Set<AgentRun>;
};

const newState = (): LedgerState => ({ runs: [], newest: new Map(), byId: new Map(), manual: new Map(), merged: new Set() });

/** Read one record into the state (the merge rules of readAgentRuns). */
function takeRecord(s: LedgerState, rec: AgentRun) {
  const { runs, newest, byId, manual, merged } = s;
  const id = normAgentId(rec.agentId);
  const known = id ? byId.get(id) : undefined;
  // a start line for an agent id whose run is done: the host resumed that helper (SendMessage), a new run of it
  const resumed = Boolean(id && known?.doneAt && isStart(rec.startedAt) && rec.startedAt !== known.startedAt && !rec.doneAt && !rec.amend);
  if (id && known && !resumed) {
    if (rec.name !== known.name) {
      const target = newest.get(rec.name);
      if (target && target !== known && !target.doneAt && !target.agentId && !target.supersededAt) {
        // the host's record of a helper the lead started by hand: one run, the lead's
        for (const k of HOST_FIELDS) if (target[k] === undefined) copyField(target, known, k);
        target.agentId = id;
        if (known.auto) target.auto = true;
        merged.add(known);
        if (newest.get(known.name) === known) newest.delete(known.name);
        byId.set(id, target);
        amendRun(target, rec, manual);
        return;
      }
      if (newest.get(known.name) === known) newest.delete(known.name);
      if (target && target !== known && !target.doneAt && !target.supersededAt) target.supersededAt = known.startedAt;
      known.name = rec.name;
      newest.set(rec.name, known);
    }
    amendRun(known, rec, manual);
    return;
  }
  const cur = newest.get(rec.name);
  if (id && !resumed && cur && isStart(rec.startedAt) && !cur.doneAt && !cur.agentId && !cur.supersededAt && isStart(cur.startedAt) && Math.abs(Date.parse(rec.startedAt) - Date.parse(cur.startedAt)) <= JOIN_MINUTES * 60000) {
    amendRun(cur, rec, manual);
    if (rec.auto) cur.auto = true;
    byId.set(id, cur);
    return;
  }
  const starts = isStart(rec.startedAt) && (rec.startedAt !== cur?.startedAt || (Boolean(cur?.doneAt) && !rec.doneAt)) && !rec.amend;
  if (cur && !starts) {
    if (rec.amend || rec.auto) amendRun(cur, rec, manual);
    else {
      const kept: Partial<AgentRun> = {};
      for (const k of START_FIELDS) copyField(kept, cur, k);
      Object.assign(cur, rec, kept);
    }
    if (id && !byId.has(id)) byId.set(id, cur);
    return;
  }
  if (rec.amend) return; // an amend for a name never started changes nothing
  if (cur && !cur.doneAt) cur.supersededAt = rec.startedAt;
  const { amend: _amend, ...fields } = rec;
  const run: AgentRun = { ...fields };
  if (id) {
    run.agentId = id;
    byId.set(id, run);
  }
  if (!rec.auto) manual.set(run, new Set<string>(AMEND_FIELDS.filter((k) => rec[k] !== undefined && rec[k] !== null)));
  runs.push(run);
  newest.set(rec.name, run);
}

/** Read the ledger's lines in `text` into the state. Unreadable lines are skipped. */
function takeLines(s: LedgerState, text: string) {
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      continue; // a torn line: skip it
    }
    const rec = lineRecord(raw);
    if (rec) takeRecord(s, rec);
  }
}

/** The ledger read so far, by its path: the status line and the hooks ask for it several times a run (file-memo.mts). */
const ledgerMemo: FileMemo<LedgerState> = new Map();

/** The ledger of `root` as it is now: parsed once while the file is unchanged, an empty one when there is none. */
function ledgerState(root: string) {
  return memoRead(ledgerMemo, path.join(root, LEDGER_FILE), (text) => {
    const s = newState();
    takeLines(s, text);
    return s;
  }) ?? newState();
}

/** The runs a caller sees: every run but those merged into another. */
const liveRuns = (s: LedgerState) => (s.merged.size ? s.runs.filter((r) => !s.merged.has(r)) : s.runs);

/** A caller's own copy of a run: the memo's runs change as lines are appended. */
const copyRun = <R extends AgentRun>(run: R): R => (run.files ? { ...run, files: [...run.files] } : { ...run });

/** The newest run of `name` that has a start (the run readAgents gives for it), or null. */
function newestStarted(s: LedgerState, name: string) {
  const runs = liveRuns(s);
  for (let i = runs.length - 1; i >= 0; i--) {
    const r = runs[i];
    if (r.name === name && isStartedRun(r)) return r;
  }
  return null;
}

/** The newest run with agent id `id`, or null. */
function runOfAgent(s: LedgerState, id: string) {
  const runs = liveRuns(s);
  for (let i = runs.length - 1; i >= 0; i--) if (runs[i].agentId === id) return runs[i];
  return null;
}

/**
 * The runs in the ledger, oldest first. A line whose startedAt differs from the newest run of its name starts a new
 * run: a reused name (a scoped re-audit called "auditor" again, a dead agent relaunched under its own name) is a new
 * run, never the old one's doneAt. A line with no readable startedAt, or the same one (the done line repeats the
 * record), adds to the newest run of its name (doneAt, result), keeping the start line's startedAt, role, box and
 * notes. A start line (a startedAt, no doneAt) after a done run starts a new run even with the same startedAt: a restart
 * in the same second, or a start line echoed again by hand, is out again, never folded into the done run. A run with no
 * doneAt when its name starts again gets `supersededAt` (the relaunch): it no longer runs.
 * A line with an agentId the ledger knows is about that run, whatever name it carries: a new name renames the run (the
 * host's provisional name becomes the Agent call's), or merges it into an open run of that name with no agentId (the
 * lead recorded it by hand). A start line with a new agentId joins an open run of its name with no agentId started
 * within JOIN_MINUTES. A start line (a new startedAt, no doneAt) for an agent id whose run is done starts a new run of
 * that agent: the host resumed the helper (agent-auto.mts), and SubagentStop closes the new run.
 * Unreadable lines are skipped; a short line for a name never started is a run with no startedAt. The file is parsed
 * once per process while it is unchanged; each call gets its own copies.
 * @param root project root
 */
export function readAgentRuns(root: string): AgentRun[] {
  return liveRuns(ledgerState(root)).map(copyRun);
}

/**
 * Every helper's newest run that has a start, in the order they were started (a restart moves the helper to the end).
 * @param root project root
 */
export function readAgents(root: string): StartedRun[] {
  const latest = new Map<string, StartedRun>();
  for (const run of liveRuns(ledgerState(root))) {
    if (!isStartedRun(run)) continue;
    latest.delete(run.name);
    latest.set(run.name, run);
  }
  return [...latest.values()].map(copyRun);
}

/** The run the host's agent id names (its newest record), or null. */
export function runByAgentId(root: string, agentId: unknown) {
  const id = normAgentId(agentId);
  if (!id) return null;
  const run = runOfAgent(ledgerState(root), id);
  return run ? copyRun(run) : null;
}

/** Append one line to the ledger; the memo takes it in as it is, so the next read parses nothing. */
function appendRecord(root: string, rec: object) {
  const file = path.join(root, LEDGER_FILE);
  ensureScratch(root, { noLinks: true });
  // a planted link would carry the line to whatever file it names
  if (linkBelowScratch(file)) fail(`${toPosix(LEDGER_FILE)} is a link: the agent ledger is never written through one (remove the link; the next write makes a plain file)`);
  const line = `${JSON.stringify(rec)}\n`;
  appendFileSync(file, line);
  memoAppend(ledgerMemo, file, line, (s) => takeLines(s, line));
}

/** The record without its undefined and null fields. */
function compact<T extends object>(o: T) {
  const out = { ...o };
  const entries: Array<[string, unknown]> = Object.entries(out);
  for (const [k, v] of entries) if (v === undefined || v === null) Reflect.deleteProperty(out, k);
  // every field that was null or undefined is gone (the loop right above)
  return out as { [K in keyof T]?: Exclude<T[K], null | undefined> };
}

/**
 * Record a helper's start. A name already out is restarted (a new record), unless the host recorded it (an auto run:
 * the lead's `pixelriver agent start` after the Agent call names its box, notes and track, `amended`). `record` is the run
 * as the ledger has it now, taken from the line just appended (the file is not read again).
 *   `notes` relative to the project root
 */
export function startAgent(root: string, { name, role = 'helper', box, notes = null, track = null, files = null, agentId = null, agentType = null, desc = null, meta = null, auto = false, now = new Date() }: {
    name: string; role?: string; box: number; notes?: string | null; track?: string | null; files?: string[] | null;
    agentId?: string | null; agentType?: string | null; desc?: string | null; meta?: string | null; auto?: boolean; now?: Date;
  }): { record: AgentRun; restarted: boolean; amended: boolean } {
  const found = newestStarted(ledgerState(root), name);
  const before = found ? copyRun(found) : null;
  const out = Boolean(before && !before.doneAt && !before.supersededAt);
  if (before && out && !auto && before.auto && Date.parse(before.startedAt) >= now.getTime() - JOIN_MINUTES * 60000) {
    const rec = compact({ name, role, box, notes, track, files, amend: true });
    appendRecord(root, rec);
    const after = newestStarted(ledgerState(root), name);
    return { record: after ? copyRun(after) : { ...before, ...rec }, restarted: false, amended: true };
  }
  const rec = compact({ name, role, box, notes, startedAt: isoDateTime(now), track, files, agentId: normAgentId(agentId), agentType, desc, meta, ...(auto ? { auto: true } : {}) });
  appendRecord(root, rec);
  const after = newestStarted(ledgerState(root), name);
  return { record: after ? copyRun(after) : { ...rec, name }, restarted: out && !auto, amended: false };
}

/** What an amend line may change (a null field changes nothing). */
export type AgentAmend = {
  name: string; agentId?: string | null; auto?: boolean; role?: string | null; box?: number | null; notes?: string | null;
  track?: string | null; files?: string[] | null; desc?: string | null; agentType?: string | null; meta?: string | null;
  result?: string | null; harvested?: number | null;
};

/**
 * Change a run without restarting it (an amend line). Null when no run of that name (or agent id) was started; else the
 * run as the ledger has it now, taken from the line just appended.
 */
export function amendAgent(root: string, fields: AgentAmend): AgentRun | null {
  const id = normAgentId(fields.agentId);
  const pick = (s: LedgerState) => (id ? runOfAgent(s, id) : null) ?? newestStarted(s, fields.name);
  const found = pick(ledgerState(root));
  if (!found) return null;
  const run = copyRun(found);
  const rec = compact({ ...fields, agentId: id, amend: true, ...(fields.auto ? { auto: true } : {}) });
  appendRecord(root, rec);
  const after = pick(ledgerState(root));
  return after ? copyRun(after) : run;
}

/**
 * Record a helper's end. Null when no helper of that name was started; `already` when it was done before.
 *   `by`: what closed it ('host' for SubagentStop, 'transcript' when its transcript ended with the hand-back and no
 *   SubagentStop came; none for `pixelriver agent done`)
 */
export function finishAgent(root: string, name: string, { result = null, now = new Date(), by = null, agentId = null, harvested = null }: { result?: string | null; now?: Date; by?: string | null; agentId?: string | null; harvested?: number | null } = {}): { record: AgentRun; already: boolean } | null {
  const id = normAgentId(agentId);
  const s = ledgerState(root);
  const found = id ? runOfAgent(s, id) : newestStarted(s, name);
  if (!found) return null;
  const rec = copyRun(found);
  if (rec.doneAt) return { record: rec, already: true };
  const { auto: _auto, amend: _amend, ...kept } = rec;
  const done: AgentRun = { name: rec.name, ...compact({ ...kept, doneAt: isoDateTime(now), result: result || rec.result, doneBy: by, harvested }) };
  // the host's line (or the one its transcript gave) carries only the close: repeating role, box, notes or track without auto would make them person-set,
  // and a foreground helper's Agent call (after its SubagentStop) could no longer name them
  const line = by === 'host' || by === 'transcript' ? compact({ name: rec.name, startedAt: rec.startedAt, doneAt: done.doneAt, doneBy: by, result: done.result, harvested }) : done;
  appendRecord(root, id ? { ...line, agentId: id } : line);
  return { record: done, already: false };
}

/** Minutes from `a` (ms) to `b` (ms), whole and never negative. */
const minutesBetween = (a: number, b: number) => Math.max(0, Math.floor((b - a) / 60000));

/** Is a notes path (relative to the project root, or absolute) inside the project? */
export function notesInProject(root: string, notes: unknown) {
  if (typeof notes !== 'string' || !notes) return false;
  const rel = path.relative(root, path.resolve(root, notes));
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * The notes file's last change (ms), or null when there is none. Only its time is read, so a file outside the project
 * (a workflow's journal in the host's transcript folder) counts as a helper's pulse too.
 */
function notesMtime(root: string, notes: unknown) {
  if (typeof notes !== 'string' || !notes) return null;
  try {
    return statSync(path.resolve(root, notes)).mtimeMs;
  } catch {
    return null;
  }
}

/**
 * One helper's state on its box and notes: `running` (inside its box, notes fresh), `quiet` (inside its box, notes
 * unchanged QUIET_MINUTES or more), `over-box` (box ended, notes still changing), `dead` (box ended and notes unchanged
 * QUIET_MINUTES or more, or none written), `done`; with the status text that says what to do. A run the host tracks (an
 * agentId: SubagentStop closes it) is running inside its box whatever its notes say and over-box past it: the host has
 * reported no end, so it may still be at work and its text never asks for its work to be started again. It is dead only
 * when TRACKED_DEAD_MINUTES says so. A caller's run may say "no notes" with null.
 */
export function agentState(root: string, rec: Omit<StartedRun, 'notes'> & { notes?: string | null }, now: Date = new Date()) {
  const t = now.getTime();
  const started = Date.parse(rec.startedAt);
  const ranMin = minutesBetween(started, rec.doneAt ? Date.parse(rec.doneAt) : t);
  const box = typeof rec.box === 'number' && Number.isFinite(rec.box) ? rec.box : null;
  const mtime = notesMtime(root, rec.notes);
  const notesAgeMin = mtime === null ? null : minutesBetween(mtime, t);
  const who = `${rec.name} (${rec.role || 'helper'})`;
  const tracked = Boolean(normAgentId(rec.agentId));
  const base = { name: rec.name, role: rec.role || 'helper', box, started: rec.startedAt, notes: rec.notes ?? null, notesAgeMin, ranMin, track: trackOf(rec), ...(tracked ? { agentId: rec.agentId } : {}) };
  if (rec.doneAt) return { ...base, state: 'done', ...(rec.doneBy ? { doneBy: rec.doneBy } : {}), text: `${who}: done after ${ranMin} min${rec.result ? `: ${rec.result}` : ''}` };
  // no notes file yet counts from the start
  const quietFor = notesAgeMin ?? ranMin;
  const notesText = notesAgeMin === null ? `no notes file yet (${rec.notes ?? 'none named'})` : quietFor >= QUIET_MINUTES ? `notes stale ${quietFor} min` : `notes updated ${notesAgeMin} min ago`;
  if (tracked) {
    // the host closes it when it ends (SubagentStop): its notes are not its pulse
    if (box === null || ranMin <= box) return { ...base, state: 'running', text: `${who}: running, ${ranMin} of ${box ?? '?'} min (the host reports its end), ${notesText}` };
    const ended = ranMin - box;
    const restarted = Date.parse(lastProcessStart(root) ?? '') > started;
    if (restarted && ended > Math.max(TRACKED_DEAD_MINUTES, box) && quietFor >= QUIET_MINUTES) {
      return { ...base, state: 'dead', boxEndedMin: ended, text: `${who}: the session that ran it has restarted and its end was never reported (box ended ${ended} min ago), ${notesText}: use what its notes hold, do only what is missing, then pixelriver agent done ${rec.name}` };
    }
    return { ...base, state: 'over-box', boxEndedMin: ended, text: `${who}: still out after ${ranMin} min (time box ${box}), the host has reported no end${restarted ? ' (a session that restarted never will)' : ''}, ${notesText}: use what its notes hold now; if its report arrived, pixelriver agent done ${rec.name}` };
  }
  // a quiet, over-box or dead helper may simply have finished with no `pixelriver agent done` (a helper whose work
  // was committed would read as dead): marking it done comes first, relaunching only when it did not finish
  const finished = `if it finished (its report arrived), pixelriver agent done ${rec.name}; else`;
  if (box === null || ranMin <= box) {
    if (quietFor >= QUIET_MINUTES) return { ...base, state: 'quiet', text: `${who}: ${ranMin} of ${box ?? '?'} min, ${notesText}: ${finished} at box end use what its notes hold` };
    return { ...base, state: 'running', text: `${who}: running, ${ranMin} of ${box ?? '?'} min, ${notesText}` };
  }
  const ended = ranMin - box;
  if (quietFor >= QUIET_MINUTES) {
    return { ...base, state: 'dead', boxEndedMin: ended, text: `${who}: box ended ${ended} min ago, ${notesText}: ${finished} treat as dead and relaunch the missing items under the same name` };
  }
  return { ...base, state: 'over-box', boxEndedMin: ended, text: `${who}: box ended ${ended} min ago, ${notesText}: ${finished} use what its notes hold now and relaunch only the missing items` };
}

/**
 * The helpers still out (started within LEDGER_HORIZON_MINUTES and not done), with their states.
 */
export function agentStates(root: string, now: Date = new Date()) {
  const horizon = now.getTime() - LEDGER_HORIZON_MINUTES * 60000;
  return readAgents(root)
    .filter((a) => !a.doneAt && Date.parse(a.startedAt) >= horizon)
    .map((a) => agentState(root, a, now));
}

/** A notes path as the ledger keeps it: relative to the project root, forward slashes. */
export function ledgerNotesPath(root: string, cwd: string, notes: string) {
  return toPosix(path.relative(root, path.resolve(cwd, notes))) || notes;
}
