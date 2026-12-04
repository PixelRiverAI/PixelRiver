// A scenario's motion trace, driven from outside the page: the {"motion": {"start": [checks]}} step resolves the
// checks (pixelriver/motion.json) to the signals and events they read, starts the kit's trace, and the run drains it
// after every step (so a reload loses nothing it had sampled), restarts it on the new page after a reload or goto (a
// new segment), marks a new segment after an editor operation, and stops it at {"motion": "stop"} or the scenario's
// end. A scenario that fails keeps its partial trace for diagnosis (finalized "partial"): never passing evidence.
// The kit-driver hooks call these; runScenario puts motionRecord's trace on the outcome and the event log's run ID on
// both, and recordFeel stores it (motion-store.mts).
import { randomUUID } from 'node:crypto';
import type { Page } from 'playwright';
import type { MotionEvent, MotionSample, MotionSignalInfo, MotionTraceRead } from '../../kit/playtest-core.js';
import { MOTION_LIMITS } from '../../kit/playtest-core.js';
import { checkEvents, checkHash, checkSignals, isMotionEvent, isMotionInvalid, isMotionSample, isMotionSegment, isMotionSignal, MOTION_EVALUATOR_VERSION, MOTION_TRACE_SCHEMA, unitProblem } from './motion.mts';
import type { MotionCheck, MotionDefs } from './motion.mts';
import { isRecord } from './guards.mts';

/** What the scenario suite read of pixelriver/motion.json: the checks, why they could not be read, or none (no file). */
export type MotionDefsLoad = { ok: true; defs: MotionDefs } | { ok: false; error: string } | null;

/** A page of the run (a reload starts another): where its kit's segments and events start in the run's numbering. */
type MotionPage = { segBase: number; nBase: number; cursor: { samples: number; events: number }; last: MotionTraceRead | null; first: string };

/** A scenario run's motion state (ctx.motionRun). */
export type MotionRun = {
  runId: string;
  load: MotionDefsLoad;
  started: boolean;
  active: boolean;
  /** Why the run has no trace although it asked for one (an older kit: no motion capability). */
  missing?: string;
  finalized?: 'stopped' | 'end';
  checks: Record<string, { hash: string; def: MotionCheck }>;
  signals: MotionSignalInfo[];
  events: string[];
  maxFrames: number;
  fixedDtMs: number;
  /** The kit's motion capability version (its start answer), null until a trace starts. */
  kitVersion: number | null;
  samples: MotionSample[];
  log: MotionEvent[];
  pages: MotionPage[];
  /** Segments of the pages before this one (each page's own come from its kit). */
  segments: Array<{ id: number; frame: number; reason: string }>;
  invalid: Array<{ signal: string; seg: number; frame: number; error: string }>;
  truncated: null | 'frames' | 'bytes' | 'events';
  dropped: number;
  bytes: number;
  errors: string[];
};

/** The steps' context the motion hooks read (kit-driver's RunCtx has these). */
type MotionCtx = { page: Page; motionRun?: MotionRun; eventLog?: { runId?: string } };
type Cap = () => number;
type MotionStep = { kind: string; op?: string; checks?: string[]; maxFrames?: number };
type StepOut = { ok: boolean; error?: string; note?: string; [field: string]: unknown };

/** A new run's motion state (no trace until a motion step starts one). */
export function newMotionRun(load: MotionDefsLoad): MotionRun {
  return { runId: randomUUID(), load, started: false, active: false, checks: {}, signals: [], events: [], maxFrames: 0, fixedDtMs: 0, kitVersion: null, samples: [], log: [], pages: [], segments: [], invalid: [], truncated: null, dropped: 0, bytes: 0, errors: [] };
}

/**
 * In the page: call window.__playtest.motion[m] with `a`, plain JSON back; `{ __kit }` when the kit or its motion
 * calls are not there (a kit from before motion traces). Self-contained.
 */
const motionCallInPage: (call: [string, unknown]) => unknown = ([m, a]) => {
  const k = window.__playtest;
  if (!k) return { __kit: 'absent' };
  const mo = k.motion;
  const f = mo ? Reflect.get(mo, m) : undefined;
  if (typeof f !== 'function') return { __kit: 'nomotion' };
  const r = Reflect.apply(f, mo, a === undefined ? [] : [a]);
  return r === undefined ? null : JSON.parse(JSON.stringify(r));
};

async function callMotion(page: Page, method: string, arg: unknown, ms: number): Promise<unknown> {
  const p = page.evaluate<unknown, [string, unknown]>(motionCallInPage, [method, arg]);
  let timer: NodeJS.Timeout | undefined;
  const cap = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`motion.${method}() did not answer within ${Math.round(ms / 1000)} s`)), ms);
  });
  try {
    return await Promise.race([p, cap]);
  } finally {
    clearTimeout(timer);
  }
}

const TRUNCATED: unknown[] = [null, 'frames', 'bytes', 'events'];
/** A kit's version-1 trace read (page.evaluate: untrusted until checked), every field the run takes from it. */
const isTraceRead = (r: unknown): r is MotionTraceRead => isRecord(r) && r.ok === true && Array.isArray(r.samples) && r.samples.every(isMotionSample) && Array.isArray(r.events) && r.events.every(isMotionEvent)
  && Array.isArray(r.segments) && r.segments.every(isMotionSegment) && Array.isArray(r.invalid) && r.invalid.every(isMotionInvalid) && Number.isInteger(r.nextSamples) && Number.isInteger(r.nextEvents)
  && typeof r.fixedDtMs === 'number' && r.fixedDtMs > 0 && Number.isInteger(r.dropped) && TRUNCATED.includes(r.truncated);

const mark = (r: unknown) => (isRecord(r) && typeof r.__kit === 'string' ? r.__kit : null);
const refusal = (r: unknown) => (isRecord(r) && r.ok === false ? String(r.error ?? 'refused') : null);

/** Run a motion step: start the trace for the named checks, or stop it. */
export async function motionStep(step: MotionStep, ctx: MotionCtx, cap: Cap): Promise<StepOut> {
  const run = ctx.motionRun;
  // a run that keeps no trace (a playtest script, a hitch or close-up replay of the scenario's steps) plays on without one
  if (!run) return { ok: true, note: 'this run keeps no motion trace: pixelriver scenario run traces it (reading the checks from pixelriver/motion.json)' };
  if (step.op === 'stop') {
    if (!run.started) return { ok: false, error: 'motion stop: no motion trace was started in this run ({"motion": {"start": ["<check>"]}} first)' };
    if (!run.active) return { ok: true, note: run.missing ? `no trace to stop (${run.missing})` : 'the motion trace was already stopped' };
    await drainMotion(ctx, cap);
    const r = await callMotion(ctx.page, 'stop', undefined, cap());
    run.active = false;
    run.finalized = 'stopped';
    const no = refusal(r);
    if (no) return { ok: false, error: `motion stop: ${no}` };
    return { ok: true, samples: run.samples.length, events: run.log.length, ...(run.truncated ? { truncated: run.truncated } : {}) };
  }
  if (run.started) return { ok: false, error: 'motion start: this run already started its motion trace (one trace per scenario run: name every check in one start)' };
  const load = run.load;
  if (!load) return { ok: false, error: 'motion start: no pixelriver/motion.json: define the checks there ({ "schemaVersion": 1, "checks": { "<id>": { "kind": …, "signal": …, "start": … } } })' };
  if (!load.ok) return { ok: false, error: `motion start: pixelriver/motion.json is not valid: ${load.error}` };
  const ids = step.checks ?? [];
  const unknown = ids.filter((id) => !Object.hasOwn(load.defs.checks, id));
  if (unknown.length) return { ok: false, error: `motion start: no check ${unknown.map((x) => `"${x}"`).join(', ')} in pixelriver/motion.json (checks: ${Object.keys(load.defs.checks).join(', ')})` };
  const checks = ids.map((id) => [id, load.defs.checks[id]] as const);
  const signals = [...new Set(checks.flatMap(([, c]) => checkSignals(c)))];
  const events = [...new Set(checks.flatMap(([, c]) => checkEvents(c)))];
  if (signals.length > MOTION_LIMITS.signals) return { ok: false, error: `motion start: those checks read ${signals.length} signals (${signals.join(', ')}): at most ${MOTION_LIMITS.signals} in one trace` };
  const maxFrames = step.maxFrames ?? MOTION_LIMITS.frames;
  run.started = true;
  run.checks = Object.fromEntries(checks.map(([id, c]) => [id, { hash: checkHash(c), def: c }]));
  run.events = events;
  run.maxFrames = maxFrames;
  if (ctx.eventLog) ctx.eventLog.runId = run.runId;
  const r = await callMotion(ctx.page, 'start', { signals, events, maxFrames }, cap());
  const m = mark(r);
  if (m === 'absent') return { ok: false, error: 'motion start: window.__playtest is gone (the page reloaded?)' };
  if (m === 'nomotion') {
    // an older kit: the run goes on (its event rows still measure), the motion rows say why they are unmeasured
    run.missing = "the game's playtest kit has no motion traces (it predates them): pixelriver kit add updates it";
    return { ok: true, note: `motion start: ${run.missing}; the scenario goes on and its motion rows stay unmeasured` };
  }
  const no = refusal(r);
  if (no) {
    run.started = false;
    return { ok: false, error: `motion start: ${no}` };
  }
  const listed: unknown = isRecord(r) ? r.signals : null;
  if (!Array.isArray(listed) || !listed.every(isMotionSignal)) return { ok: false, error: 'motion start: the kit answered no signal list' };
  run.signals = listed;
  run.kitVersion = isRecord(r) && typeof r.version === 'number' ? r.version : null;
  const units = Object.fromEntries(run.signals.map((s) => [s.key, s.unit as string]));
  for (const [id, c] of checks) {
    const bad = unitProblem(c, units);
    if (bad) {
      await callMotion(ctx.page, 'stop', undefined, cap()).catch(() => null);
      run.started = false;
      return { ok: false, error: `motion start: check "${id}": ${bad}` };
    }
  }
  run.active = true;
  run.pages.push({ segBase: 0, nBase: 0, cursor: { samples: 0, events: 0 }, last: null, first: 'start' });
  await drainMotion(ctx, cap);
  return { ok: true, checks: ids, signals: run.signals.map((s) => `${s.key} (${s.unit})`), frame: isRecord(r) && typeof r.frame === 'number' ? r.frame : null };
}

/** Take what the running trace sampled since the last read (best effort: a page that stopped answering keeps what was read). */
export async function drainMotion(ctx: MotionCtx, cap: Cap) {
  const run = ctx.motionRun;
  const page = run?.pages.at(-1);
  if (!run?.active || !page) return;
  let r: unknown;
  try {
    r = await callMotion(ctx.page, 'read', { ...page.cursor }, cap());
  } catch (err) {
    run.errors.push(`a read of the trace failed: ${String(err instanceof Error ? err.message : err).split('\n')[0]}`);
    return;
  }
  if (!isTraceRead(r)) {
    run.errors.push(`a read of the trace answered ${refusal(r) ?? 'no trace'}`);
    return;
  }
  const read = r;
  run.fixedDtMs = read.fixedDtMs;
  for (const s of read.samples) {
    const row = { ...s, g: s.g + page.segBase };
    const size = JSON.stringify(row).length + 1;
    if (run.truncated || run.bytes + size > MOTION_LIMITS.bytes) {
      run.truncated ??= 'bytes';
      run.dropped += 1;
      continue;
    }
    run.bytes += size;
    run.samples.push(row);
  }
  for (const e of read.events) run.log.push({ ...e, seg: e.seg + page.segBase, n: e.n + page.nBase });
  page.cursor = { samples: read.nextSamples, events: read.nextEvents };
  page.last = read;
}

/** After a reload or goto: the trace goes on on the new page, in a new segment. */
export async function motionAfterNavigation(ctx: MotionCtx, cap: Cap, why: string) {
  const run = ctx.motionRun;
  if (!run?.active) return;
  closePage(run);
  const segBase = run.segments.length ? Math.max(...run.segments.map((s) => s.id)) + 1 : 0;
  const r = await callMotion(ctx.page, 'start', { signals: run.signals.map((s) => s.key), events: run.events, maxFrames: run.maxFrames }, cap()).catch((err) => ({ ok: false, error: String(err instanceof Error ? err.message : err) }));
  const no = mark(r) ?? refusal(r);
  if (no) {
    run.active = false;
    run.errors.push(`the trace could not go on after a ${why} (${no})`);
    return;
  }
  // the new page's first segment is the navigation's
  run.pages.push({ segBase, nBase: run.log.length, cursor: { samples: 0, events: 0 }, last: null, first: why });
  await drainMotion(ctx, cap);
}

/** A page's segments in the run's numbering (its first one named by how the page began). */
const pageSegments = (page: MotionPage, last: MotionTraceRead) => last.segments.map((s) => ({ ...s, id: s.id + page.segBase, ...(s.id === 0 ? { reason: page.first } : {}) }));

/**
 * A setup the kit cannot see (an editor operation) begins: the events it emits are the setup's (motionSetup), and when it
 * is done a new segment starts (motionBoundary).
 */
export async function motionSetup(ctx: MotionCtx, cap: Cap, kind: string) {
  const run = ctx.motionRun;
  if (!run?.active) return;
  const r = await callMotion(ctx.page, 'setup', kind, cap()).catch((err) => ({ __kit: String(err instanceof Error ? err.message : err) }));
  const no = mark(r);
  // a setup the trace cannot mark: its events would read as play, so the trace is never evidence
  if (no) run.errors.push(`the ${kind} setup could not be marked (${no === 'nomotion' ? 'the kit has no motion.setup: pixelriver kit add updates it' : no})`);
}

export async function motionBoundary(ctx: MotionCtx, cap: Cap, reason: string) {
  const run = ctx.motionRun;
  if (!run?.active) return;
  const r = await callMotion(ctx.page, 'boundary', reason, cap()).catch((err) => ({ __kit: String(err instanceof Error ? err.message : err) }));
  const no = mark(r);
  if (no) run.errors.push(`the ${reason} boundary could not be marked (${no === 'nomotion' ? 'the kit has no motion.boundary: pixelriver kit add updates it' : no})`);
}

/** The scenario's steps are done: the last samples are read and a running trace is stopped ("end"). */
export async function finishMotion(ctx: MotionCtx, cap: Cap) {
  const run = ctx.motionRun;
  if (!run?.active) return;
  await drainMotion(ctx, cap);
  await callMotion(ctx.page, 'stop', undefined, cap()).catch(() => null);
  run.active = false;
  run.finalized = 'end';
}

/** Fold a finished page's segments and invalid reads into the run's numbering. */
function closePage(run: MotionRun) {
  const page = run.pages.at(-1);
  if (!page?.last) return;
  run.segments.push(...pageSegments(page, page.last));
  for (const x of page.last.invalid) run.invalid.push({ ...x, seg: x.seg + page.segBase });
  if (page.last.truncated) run.truncated ??= page.last.truncated;
  run.dropped += page.last.dropped;
  page.last = null;
}

/**
 * The run's trace as its outcome records it (null when no motion step started one): what the evaluator reads, plus
 * the run ID it shares with the event log, the checks it was started for (with their definition hashes) and how it
 * ended (`finalized`: stopped, end, or partial when the scenario stopped first).
 */
export function motionRecord(run: MotionRun | undefined) {
  if (!run?.started) return null;
  const segments = [...run.segments];
  const invalid = [...run.invalid];
  let truncated = run.truncated;
  let dropped = run.dropped;
  const page = run.pages.at(-1);
  if (page?.last) {
    segments.push(...pageSegments(page, page.last));
    for (const x of page.last.invalid) invalid.push({ ...x, seg: x.seg + page.segBase });
    truncated ??= page.last.truncated;
    dropped += page.last.dropped;
  }
  return {
    schema: MOTION_TRACE_SCHEMA,
    evaluator: MOTION_EVALUATOR_VERSION,
    runId: run.runId,
    ...(run.missing ? { missing: run.missing } : {}),
    finalized: run.finalized ?? 'partial',
    kitVersion: run.kitVersion,
    startFrame: run.samples[0]?.f ?? null,
    endFrame: run.samples.at(-1)?.f ?? null,
    checks: run.checks,
    signals: run.signals,
    events: run.log,
    fixedDtMs: run.fixedDtMs,
    maxFrames: run.maxFrames,
    samples: run.samples,
    segments,
    invalid,
    truncated,
    dropped,
    bytes: run.bytes,
    ...(run.errors.length ? { errors: run.errors } : {}),
  };
}

/** A scenario outcome's motion trace (motionRecord). */
export type MotionTraceRecord = NonNullable<ReturnType<typeof motionRecord>>;
