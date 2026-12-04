// Motion traces on disk and the evidence a feel row reads from them. A scenario run's trace is stored beside its event
// log as .pixelriver/feel/motion/<scenario>-<hash>/<run-id>.json (the run ID is the event log's, so a trace is never read
// with another run's events), stamped with the game's source stamp and the scenario file's hash; only each scenario's
// newest run is kept (the event logs' rule). latest.json holds the rows' summaries and the trace paths, never samples.
//
// A trace is evidence for a check only when it is fresh: the same trace schema and evaluator, the run ID of the stored
// event log's run, the check's definition hash (a changed signal, event, epsilon or horizon needs a new trace; a
// changed target in the feel table only needs the trace judged again), the game's source stamp and the scenario file.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { botProof } from '../../kit/playtest-core.js';
import { isRecord } from './guards.mts';
import { toPosix } from './paths.mts';
import { aggregateOf, checkHash, checkWindows, isMotionEvent, isMotionInvalid, isMotionSample, isMotionSegment, isMotionSignal, isTimeKind, MOTION_EVALUATOR_VERSION, MOTION_FILE, MOTION_TRACE_SCHEMA, MotionDefError, outputUnit, parseMotionDefs, unitProblem, windowsVerdict } from './motion.mts';
import type { MotionCheck, MotionWindow, TraceData, WindowStatus } from './motion.mts';
import type { MotionDefsLoad } from './motion-driver.mts';

/** Where the traces are kept (git-ignored .pixelriver/). */
export const FEEL_MOTION = path.join('.pixelriver', 'feel', 'motion');
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** pixelriver/motion.json read strictly (null: no file; `ok: false`: why it cannot be used). */
export function readMotionDefs(root: string): MotionDefsLoad {
  const file = path.join(root, ...MOTION_FILE.split('/'));
  if (!existsSync(file)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
  } catch (err) {
    return { ok: false, error: `${MOTION_FILE} is not JSON (${String(err instanceof Error ? err.message : err).split('\n')[0]})` };
  }
  try {
    return { ok: true, defs: parseMotionDefs(raw, MOTION_FILE) };
  } catch (err) {
    if (err instanceof MotionDefError) return { ok: false, error: err.message };
    throw err;
  }
}

/** One scenario's trace folder: a file-safe name plus a short hash of the exact name (as its event log is named). */
export function motionDirFor(name: string) {
  const safe = String(name).replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+/, '').slice(0, 60) || 'scenario';
  return path.join(FEEL_MOTION, `${safe}-${createHash('sha256').update(String(name)).digest('hex').slice(0, 8)}`);
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
  } catch {
    return null;
  }
}

/** A scenario result as recordFeel hands it over: its trace (motionRecord's) is replaced by the stored file's path. */
type ResultIn = { name: string; file?: string; seed?: number; size?: string; run?: number; status?: string; bots?: unknown; motion?: unknown };

/**
 * Store each result's trace (`r.motion`, replaced by its project-relative path), stamped with what freshness reads, and
 * drop each recorded scenario's older traces (`names`: every scenario this record keeps a log of). Best effort per
 * file: a write that fails is a note.
 */
export function storeTraces(root: string, results: ResultIn[], names: string[], stamp: { at: string; commit: string | null; dir: string | null; source: string | null }) {
  const notes: string[] = [];
  const kept = new Map<string, Set<string>>();
  for (const r of results) {
    if (!isRecord(r.motion) || typeof r.motion.runId !== 'string' || !RUN_ID.test(r.motion.runId)) continue;
    const rel = path.join(motionDirFor(r.name), `${r.motion.runId}.json`);
    const scenarioHash = typeof r.file === 'string' ? fileHashOf(path.join(root, r.file)) : null;
    const record = { ...r.motion, scenario: r.name, ...(r.file ? { file: r.file } : {}), seed: r.seed ?? 1, ...(r.size ? { size: r.size } : {}), run: r.run ?? 1, status: r.status ?? 'fail', at: stamp.at, commit: stamp.commit, ...(stamp.source ? { dir: stamp.dir, source: stamp.source } : {}), scenarioHash, ...(Array.isArray(r.bots) ? { bots: r.bots } : {}) };
    try {
      mkdirSync(path.join(root, path.dirname(rel)), { recursive: true });
      writeFileSync(path.join(root, rel), `${JSON.stringify(record)}\n`);
      r.motion = toPosix(rel);
      const set = kept.get(r.name) ?? new Set();
      set.add(path.basename(rel));
      kept.set(r.name, set);
    } catch (err) {
      notes.push(`feel: the motion trace of ${r.name} was not stored (${String(err instanceof Error ? err.message : err).split('\n')[0]})`);
    }
  }
  // each scenario keeps its newest run's traces only (none when that run traced nothing)
  for (const name of names) {
    const dir = path.join(root, motionDirFor(name));
    if (!existsSync(dir)) continue;
    const keep = kept.get(name) ?? new Set();
    for (const f of readdirSync(dir)) {
      if (keep.has(f)) continue;
      try {
        unlinkSync(path.join(dir, f));
      } catch {
        // housekeeping: a trace the stored event log does not name is never read
      }
    }
  }
  return notes;
}

/** Remove the trace folders of scenarios with no stored event log any more (deleted or renamed: pruned with their logs). */
export function pruneTraceDirs(root: string, names: string[]) {
  const base = path.join(root, FEEL_MOTION);
  if (!existsSync(base)) return;
  const keep = new Set(names.map((n) => path.basename(motionDirFor(n))));
  for (const d of readdirSync(base)) {
    if (keep.has(d)) continue;
    try {
      rmSync(path.join(base, d), { recursive: true, force: true });
    } catch {
      // housekeeping only
    }
  }
}

/** A file's content hash (line ends normalized, as the source stamp reads files), or null when it cannot be read. */
function fileHashOf(file: string) {
  try {
    return createHash('sha256').update(readFileSync(file, 'utf8').replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);
  } catch {
    return null;
  }
}

/** A stored run as feel reads it: its scenario, run ID, trace path, and the log's source stamp and folder. */
export type MotionRunIn = { name?: string; runId?: unknown; motion?: unknown; file?: string; dir?: string; source?: string; setup?: string | null };

/** How the evidence for one motion row is read: the trace files, the game's source stamp now, the scenario files now. */
export type MotionReader = { readTrace: (rel: string) => unknown; stampOf: (dir: string) => string | null; scenarioHashOf: (file: string) => string | null };

/** The reader on disk under `root`. */
export function diskReader(root: string, stampOf: (dir: string) => string | null): MotionReader {
  return { readTrace: (rel) => readJson(path.join(root, ...rel.split('/'))), stampOf, scenarioHashOf: (file) => fileHashOf(path.join(root, file)) };
}

/** One trace's part in a row: where it is, whether it may count (stale or incomplete say why), and its windows. */
export type TraceEvidence = {
  scenario: string; path: string; runId: string; seed: number | null; status: string; stale?: string; incomplete?: string; missing?: string;
  windows: Array<MotionWindow & { bot?: { id: string; proof: string } }>;
};


/** A stored trace (a file: untrusted until checked) with the evaluator's fields checked element by element, or null. */
function traceOf(x: unknown): (TraceData & { raw: Record<string, unknown> }) | null {
  if (!isRecord(x) || typeof x.fixedDtMs !== 'number' || !Number.isFinite(x.fixedDtMs)) return null;
  const { signals, samples, events, segments, invalid } = x;
  if (!Array.isArray(signals) || !signals.every(isMotionSignal) || !Array.isArray(samples) || !samples.every(isMotionSample) || !Array.isArray(events) || !events.every(isMotionEvent)) return null;
  if (!Array.isArray(segments) || !segments.every(isMotionSegment) || !Array.isArray(invalid) || !invalid.every(isMotionInvalid)) return null;
  return { fixedDtMs: x.fixedDtMs, signals, samples, events, segments, invalid, raw: x };
}

/** Why a stored trace no longer measures the game as it is now (null when it is fresh for check `id`). */
function staleWhy(t: Record<string, unknown>, run: MotionRunIn, id: string, def: MotionCheck, reader: MotionReader): string | null {
  if (t.schema !== MOTION_TRACE_SCHEMA || t.evaluator !== MOTION_EVALUATOR_VERSION) return `stored by another version of the motion evaluator (trace ${String(t.schema)}, evaluator ${String(t.evaluator)}; now ${MOTION_TRACE_SCHEMA}, ${MOTION_EVALUATOR_VERSION})`;
  if (t.runId !== run.runId) return `its run ID ${String(t.runId)} is not the stored event log's run (${String(run.runId)}): a trace is never read with another run's events`;
  const c = isRecord(t.checks) ? t.checks[id] : undefined;
  if (!isRecord(c)) return `the run did not trace "${id}"`;
  if (c.hash !== checkHash(def)) return `"${id}" in ${MOTION_FILE} changed since the trace (its signals, events, tolerances or horizon)`;
  if (typeof t.source === 'string' && typeof t.dir === 'string') {
    const now = reader.stampOf(t.dir);
    if (now === null) return `the game's source in ${t.dir || 'the project folder'} cannot be read now, so the trace cannot be shown to measure it`;
    if (now !== t.source) return "the game's source changed since the trace";
  } else return 'the trace has no source stamp to compare with the game now';
  if (typeof t.file === 'string') {
    const h = reader.scenarioHashOf(t.file);
    if (h === null) return `its scenario file ${t.file} is gone`;
    if (t.scenarioHash !== h) return `its scenario file ${t.file} changed since the trace (steps, setups or seed)`;
  }
  return null;
}

/** The bot that was playing at a frame (the run's bots, with proof labels), if any. */
function botAt(bots: unknown, frame: number): { id: string; proof: string } | null {
  if (!Array.isArray(bots)) return null;
  for (const b of bots) {
    if (!isRecord(b) || typeof b.id !== 'string') continue;
    const from = typeof b.fromFrame === 'number' ? b.fromFrame : -Infinity;
    const to = typeof b.toFrame === 'number' ? b.toFrame : Infinity;
    if (frame >= from && frame <= to) return { id: b.id, proof: typeof b.proof === 'string' ? b.proof : botProof(b.privileges).proof };
  }
  return null;
}

/**
 * The evidence for the motion row of check `id` over these runs (each scenario's current run): its definition, each
 * trace started for it with its windows (stale or incomplete traces say why and count no window), and what the windows
 * allow (windowsVerdict, with a stale or incomplete trace counted as incomplete), the aggregate of the ok windows and
 * its unit. Never a pass from missing, stale, interrupted or invalid evidence.
 */
export function motionEvidence(id: string, load: MotionDefsLoad, runs: MotionRunIn[], reader: MotionReader) {
  if (!load) return { problem: `no ${MOTION_FILE}: define "${id}" there (kind, signal, start, …), declare the signals in the game's definePlaytest({ motion }), and start a trace in a scenario ({"motion": {"start": ["${id}"]}})` };
  if (!load.ok) return { problem: `${MOTION_FILE} is not valid: ${load.error}` };
  const def = load.defs.checks[id];
  if (!def) return { problem: `no check "${id}" in ${MOTION_FILE} (checks: ${Object.keys(load.defs.checks).join(', ')})` };
  const traces: TraceEvidence[] = [];
  let unit: string | null = isTimeKind(def.kind) ? 'ms' : null;
  let dtMs: number | null = null;
  for (const run of runs) {
    if (typeof run.motion !== 'string') continue;
    const t = traceOf(reader.readTrace(run.motion));
    const scenario = run.name ?? '?';
    const ev: TraceEvidence = { scenario, path: run.motion, runId: String(run.runId ?? '?'), seed: null, status: '?', windows: [] };
    if (!t) {
      // a trace the log names but that is gone or unreadable: say so for the runs that traced this check
      traces.push({ ...ev, incomplete: `the trace ${run.motion} is missing or unreadable: rerun pixelriver scenario run ${scenario}` });
      continue;
    }
    const r = t.raw;
    if (!isRecord(r.checks) || !Object.hasOwn(r.checks, id)) continue;
    ev.seed = typeof r.seed === 'number' ? r.seed : null;
    ev.status = typeof r.status === 'string' ? r.status : '?';
    if (typeof r.missing === 'string') {
      traces.push({ ...ev, missing: r.missing });
      continue;
    }
    const stale = staleWhy(r, run, id, def, reader);
    if (stale) {
      traces.push({ ...ev, stale });
      continue;
    }
    const units = Object.fromEntries(t.signals.map((s) => [s.key, s.unit as string]));
    const bad = unitProblem(def, units);
    if (bad) {
      traces.push({ ...ev, stale: bad });
      continue;
    }
    unit = outputUnit(def, units);
    dtMs = t.fixedDtMs;
    const why = [
      ev.status !== 'pass' ? `the scenario ${ev.status === 'fail' ? 'failed' : 'did not run to its end'}: its partial trace is kept for diagnosis, never as evidence` : null,
      r.finalized !== 'stopped' && r.finalized !== 'end' ? 'the trace stopped before the scenario ended' : null,
      r.truncated ? `the trace was truncated (${String(r.truncated)} cap): too long for one trace; split the scenario` : null,
      Array.isArray(r.errors) && r.errors.length ? `the trace was not read whole (${String(r.errors[0])})` : null,
    ].filter((x): x is string => x !== null);
    const windows = checkWindows(def, t).map((w) => {
      const bot = botAt(r.bots, w.start);
      return bot ? { ...w, bot } : w;
    });
    traces.push({ ...ev, windows, ...(why.length ? { incomplete: why.join('; ') } : {}) });
  }
  // setup windows are counted apart (windowsVerdict never lets them decide)
  const counted = traces.flatMap((t) => (t.stale || t.missing ? [] : t.windows));
  const verdict = windowsVerdict(counted, def.minSamples);
  const blocked = traces.filter((t) => t.stale || t.missing || t.incomplete);
  // a stale, missing or incomplete trace is incomplete evidence: it never lets the row pass (a timeout still misses)
  const final: 'miss' | 'unmeasured' | 'judge' = verdict.verdict === 'judge' && blocked.length ? 'unmeasured' : verdict.verdict;
  const ok = counted.filter((w) => w.status === 'ok' && typeof w.value === 'number').map((w) => w.value as number);
  const agg = aggregateOf(ok, def.aggregate);
  return { def, hash: checkHash(def), traces, verdict: final, counts: verdict.counts, aggregate: agg, unit, dtMs };
}

/** The window statuses as a short phrase: "2 ok, 1 timeout". */
export function countsText(counts: Record<WindowStatus, number>) {
  return (Object.entries(counts) as Array<[WindowStatus, number]>).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`).join(', ');
}
