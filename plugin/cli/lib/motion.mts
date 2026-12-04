// Motion measurements: how a game moves, measured from a trace of named numeric signals the game declares
// (definePlaytest({ motion: { signals } })) and a scenario samples after every fixed step ({"motion": {"start": [...]}}).
// pixelriver/motion.json defines each check's mechanics (which signal, which events bound it, epsilons, horizon); the
// numeric targets stay in the feel contract (design/feel.md ## Contract, a row "motion <check>").
//
// Pure functions: the definitions' grammar, unit rules, the windows of a trace and the six kinds. A window starts at a
// start event (the effective frame E: the step it was emitted in, or the next step for one emitted between steps), its
// baseline is the last sample before E in the same segment, its responses are the samples from E on. A window never
// spans a segment (a reset, restore, inject, stage, editor operation or reload), a change of the subject's identity or
// a second start; it is ok (a value), timeout (an observed failure: the end or the condition did not come within
// maxFrames), incomplete (the trace ended first), interrupted, invalid (no baseline, a null or invalid value, a wrapped
// angle) or setup (its start event came from a setup: never gameplay proof).
import { createHash } from 'node:crypto';
import { MOTION_LIMITS, MOTION_UNITS } from '../../kit/playtest-core.js';
import type { MotionEvent, MotionSample, MotionSignalInfo, MotionUnit } from '../../kit/playtest-core.js';
import { isRecord } from './guards.mts';

/** pixelriver/motion.json's schema version, the stored trace's, and the evaluator's (a new one makes older traces stale). */
export const MOTION_SCHEMA_VERSION = 1;
export const MOTION_TRACE_SCHEMA = 1;
export const MOTION_EVALUATOR_VERSION = 1;
/** The game-maintained definitions file, project-relative. */
export const MOTION_FILE = 'pixelriver/motion.json';
export const MAX_CHECKS = 64;
/** The longest horizon (maxFrames) one check may have: a minute at 60 steps per second. */
export const MAX_CHECK_FRAMES = 3600;
export const AGGREGATES = Object.freeze(['median', 'max', 'min'] as const);
export const MOTION_KINDS = Object.freeze(['response-latency', 'peak-displacement', 'time-to-peak', 'stopping-distance', 'settle-time', 'overshoot'] as const);
export type MotionKind = (typeof MOTION_KINDS)[number];
export type Aggregate = (typeof AGGREGATES)[number];

/** Positions (displacement kinds), their speeds, and every unit a signal may declare (the kit's list). */
const POSITION_UNITS: readonly string[] = ['wu', 'px', 'deg'];
const SPEED_UNITS: readonly string[] = ['wu/s', 'px/s', 'deg/s'];
export { MOTION_UNITS };

/** The fields each kind requires besides kind, signal, start and maxFrames (aggregate and minSamples are optional). */
const KIND_FIELDS: Record<MotionKind, readonly string[]> = {
  'response-latency': ['direction', 'epsilon', 'sustainFrames'],
  'peak-displacement': ['end', 'direction'],
  'time-to-peak': ['end', 'direction', 'peakEpsilon'],
  'stopping-distance': ['speedSignal', 'direction', 'speedEpsilon', 'settleFrames'],
  'settle-time': ['targetValue', 'epsilon', 'settleFrames'],
  overshoot: ['targetSignal', 'end', 'targetEpsilon'],
};
const COMMON_FIELDS = ['kind', 'signal', 'start', 'maxFrames', 'aggregate', 'minSamples'];
/** What each kind measures: a time (ms) or a displacement in the signal's own unit. */
const TIME_KINDS: readonly string[] = ['response-latency', 'time-to-peak', 'settle-time'];

/** One check of pixelriver/motion.json, defaults applied. */
export type MotionCheck = {
  kind: MotionKind; signal: string; start: string; maxFrames: number; aggregate: Aggregate; minSamples: number;
  end?: string; direction?: 1 | -1; epsilon?: number; sustainFrames?: number; peakEpsilon?: number; speedSignal?: string;
  speedEpsilon?: number; settleFrames?: number; targetValue?: number; targetSignal?: string; targetEpsilon?: number;
};
export type MotionDefs = { schemaVersion: 1; checks: Record<string, MotionCheck> };

export class MotionDefError extends Error {}

const CHECK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SIGNAL_KEY = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
const isEvent = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 100 && !CONTROL.test(v) && v.trim() === v;

/**
 * pixelriver/motion.json read strictly: `{ schemaVersion: 1, checks: { "<id>": { kind, signal, start, ... } } }`. Every
 * problem of the file at once (MotionDefError), never a partial set: an unknown field, kind or aggregate, a misspelled
 * key, a direction other than 1 or -1, a negative or non-finite tolerance, a horizon outside 1..3600.
 */
export function parseMotionDefs(raw: unknown, at = 'motion.json'): MotionDefs {
  const errors: string[] = [];
  if (!isRecord(raw)) throw new MotionDefError(`${at} must be a JSON object { "schemaVersion": 1, "checks": { … } }`);
  for (const k of Object.keys(raw)) if (k !== 'schemaVersion' && k !== 'checks') errors.push(`${at} has unknown field "${k}"; allowed: schemaVersion, checks`);
  if (raw.schemaVersion !== MOTION_SCHEMA_VERSION) errors.push(`${at}.schemaVersion must be ${MOTION_SCHEMA_VERSION} (got ${JSON.stringify(raw.schemaVersion)})`);
  const checks: Record<string, MotionCheck> = {};
  if (!isRecord(raw.checks)) errors.push(`${at}.checks must be an object of { "<check id>": { "kind": …, … } }`);
  else {
    const ids = Object.keys(raw.checks);
    if (!ids.length) errors.push(`${at}.checks is empty: define at least one check`);
    if (ids.length > MAX_CHECKS) errors.push(`${at}.checks has ${ids.length} checks: at most ${MAX_CHECKS}`);
    for (const id of ids) {
      const c = parseCheck(raw.checks[id], `${at}.checks["${id}"]`, errors);
      if (!CHECK_ID.test(id)) errors.push(`${at}.checks: the id "${id}" must be letters, digits, . _ and - (up to 64, starting with a letter or digit)`);
      else if (c) checks[id] = c;
    }
  }
  if (errors.length === 1) throw new MotionDefError(errors[0]);
  if (errors.length) throw new MotionDefError(`${errors.length} problems: ${errors.map((e, i) => `(${i + 1}) ${e}`).join('; ')}`);
  return { schemaVersion: 1, checks };
}

function parseCheck(raw: unknown, at: string, errors: string[]): MotionCheck | null {
  if (!isRecord(raw)) {
    errors.push(`${at} must be an object with "kind" (${MOTION_KINDS.join(', ')})`);
    return null;
  }
  const kind = raw.kind;
  if (typeof kind !== 'string' || !(MOTION_KINDS as readonly string[]).includes(kind)) {
    errors.push(`${at}.kind must be one of ${MOTION_KINDS.join(', ')} (got ${JSON.stringify(kind)})`);
    return null;
  }
  const k = kind as MotionKind;
  const allowed = [...COMMON_FIELDS, ...KIND_FIELDS[k]];
  const before = errors.length;
  for (const f of Object.keys(raw)) if (!allowed.includes(f)) errors.push(`${at} has unknown field "${f}" for kind ${k}; allowed: ${allowed.join(', ')}`);
  for (const f of ['signal', 'start', 'maxFrames', ...KIND_FIELDS[k]]) if (raw[f] === undefined) errors.push(`${at}.${f} is required for kind ${k}`);
  const signal = (f: string) => {
    if (raw[f] !== undefined && (typeof raw[f] !== 'string' || !SIGNAL_KEY.test(raw[f]))) errors.push(`${at}.${f} must be a signal key the game declares (letters, digits, _ . -; got ${JSON.stringify(raw[f])})`);
  };
  const event = (f: string) => {
    if (raw[f] !== undefined && !isEvent(raw[f])) errors.push(`${at}.${f} must be an event name (1-100 characters, no surrounding spaces; got ${JSON.stringify(raw[f])})`);
  };
  const tolerance = (f: string) => {
    if (raw[f] !== undefined && (typeof raw[f] !== 'number' || !Number.isFinite(raw[f]) || raw[f] < 0)) errors.push(`${at}.${f} must be a finite number >= 0 (in the signal's unit; got ${JSON.stringify(raw[f])})`);
  };
  const frames = (f: string, hi: number) => {
    if (raw[f] !== undefined && (!Number.isInteger(raw[f]) || (raw[f] as number) < 1 || (raw[f] as number) > hi)) errors.push(`${at}.${f} must be an integer from 1 to ${hi} (got ${JSON.stringify(raw[f])})`);
  };
  signal('signal');
  signal('speedSignal');
  signal('targetSignal');
  event('start');
  event('end');
  for (const f of ['epsilon', 'peakEpsilon', 'speedEpsilon', 'targetEpsilon']) tolerance(f);
  frames('maxFrames', MAX_CHECK_FRAMES);
  frames('sustainFrames', MAX_CHECK_FRAMES);
  frames('settleFrames', MAX_CHECK_FRAMES);
  if (raw.direction !== undefined && raw.direction !== 1 && raw.direction !== -1) errors.push(`${at}.direction must be exactly 1 or -1 (the direction of travel along the signal; got ${JSON.stringify(raw.direction)})`);
  if (raw.targetValue !== undefined && (typeof raw.targetValue !== 'number' || !Number.isFinite(raw.targetValue))) errors.push(`${at}.targetValue must be a finite number (got ${JSON.stringify(raw.targetValue)})`);
  if (raw.aggregate !== undefined && (typeof raw.aggregate !== 'string' || !(AGGREGATES as readonly string[]).includes(raw.aggregate))) errors.push(`${at}.aggregate must be one of ${AGGREGATES.join(', ')} (got ${JSON.stringify(raw.aggregate)})`);
  if (raw.minSamples !== undefined && (!Number.isInteger(raw.minSamples) || (raw.minSamples as number) < 1 || (raw.minSamples as number) > 1000)) errors.push(`${at}.minSamples must be an integer from 1 to 1000 (got ${JSON.stringify(raw.minSamples)})`);
  if (raw.end !== undefined && raw.end === raw.start) errors.push(`${at}.end must be another event than start ("${String(raw.start)}")`);
  if (raw.speedSignal !== undefined && raw.speedSignal === raw.signal) errors.push(`${at}.speedSignal must be another signal than signal (a speed, in the position's unit per second)`);
  if (raw.targetSignal !== undefined && raw.targetSignal === raw.signal) errors.push(`${at}.targetSignal must be another signal than signal`);
  for (const f of ['sustainFrames', 'settleFrames']) {
    if (Number.isInteger(raw[f]) && Number.isInteger(raw.maxFrames) && (raw[f] as number) > (raw.maxFrames as number) + 1) errors.push(`${at}.${f} (${String(raw[f])}) cannot fit within maxFrames (${String(raw.maxFrames)})`);
  }
  if (errors.length > before) return null;
  // every field checked above: the casts name what the checks proved
  const out: MotionCheck = { kind: k, signal: raw.signal as string, start: raw.start as string, maxFrames: raw.maxFrames as number, aggregate: (raw.aggregate as Aggregate | undefined) ?? 'median', minSamples: (raw.minSamples as number | undefined) ?? 1 };
  for (const f of KIND_FIELDS[k]) Object.assign(out, { [f]: raw[f] });
  return out;
}

/** The signals a check reads and the events it needs, in a stable order. */
export function checkSignals(c: MotionCheck): string[] {
  return [c.signal, c.speedSignal, c.targetSignal].filter((x): x is string => typeof x === 'string');
}
export function checkEvents(c: MotionCheck): string[] {
  return [c.start, c.end].filter((x): x is string => typeof x === 'string');
}

/** A check's definition hash: every field, defaults applied, in key order (16 hex). A change needs a new trace. */
export function checkHash(c: MotionCheck): string {
  const sorted = Object.fromEntries(Object.keys(c).sort().map((k) => [k, c[k as keyof MotionCheck]]));
  return createHash('sha256').update(`pixelriver-motion-check-v1\0${JSON.stringify(sorted)}`).digest('hex').slice(0, 16);
}

/** What a check's value is measured in: ms for the time kinds, else the signal's own position unit. */
export function outputUnit(c: MotionCheck, units: Record<string, string>): string {
  return TIME_KINDS.includes(c.kind) ? 'ms' : (units[c.signal] ?? '');
}
export const isTimeKind = (kind: string) => TIME_KINDS.includes(kind);

/**
 * Why a check cannot read these signals as declared (null when it can): a displacement needs a position (wu, px,
 * continuous deg), a stopping distance a speed in that position's unit per second, an overshoot a target in the same
 * unit; a response latency reads a position or a speed; a settle time any signal, 1 (a plain scalar) included.
 */
export function unitProblem(c: MotionCheck, units: Record<string, string | undefined>): string | null {
  const u = (k: string | undefined) => (k === undefined ? undefined : units[k]);
  for (const k of checkSignals(c)) if (u(k) === undefined) return `the game declares no motion signal "${k}"`;
  const unit = u(c.signal) ?? '';
  const named = `"${c.signal}" (${unit})`;
  switch (c.kind) {
    case 'peak-displacement':
    case 'time-to-peak':
    case 'overshoot':
    case 'stopping-distance':
      if (!POSITION_UNITS.includes(unit)) return `${c.kind} measures a position: ${named} must be in wu, px or deg, not ${unit}`;
      break;
    case 'response-latency':
      if (![...POSITION_UNITS, ...SPEED_UNITS].includes(unit)) return `response-latency reads a position or a speed: ${named} must be in wu, px, deg, wu/s, px/s or deg/s, not ${unit}`;
      break;
    default:
      break;
  }
  if (c.kind === 'stopping-distance' && u(c.speedSignal) !== `${unit}/s`) return `stopping-distance needs a speed in ${unit}/s for ${named}: "${c.speedSignal}" is ${u(c.speedSignal)} (a speed per second of game time, never per frame)`;
  if (c.kind === 'overshoot' && u(c.targetSignal) !== unit) return `overshoot compares ${named} with its target: "${c.targetSignal}" must be in ${unit} too, not ${u(c.targetSignal)}`;
  return null;
}

// --- a trace --------------------------------------------------------------------------------------------

// --- guards for a trace read from outside (the page's kit, a stored file): untrusted until checked ---------------

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const isMotionSample = (x: unknown): x is MotionSample => isRecord(x) && num(x.f) && num(x.t) && num(x.g) && Array.isArray(x.v) && x.v.every((v) => v === null || num(v)) && (x.i === undefined || (Array.isArray(x.i) && x.i.every((v) => v === null || typeof v === 'string' || num(v))));
export const isMotionEvent = (x: unknown): x is MotionEvent => isRecord(x) && num(x.n) && typeof x.name === 'string' && num(x.frame) && num(x.seg) && (x.phase === 'step' || x.phase === 'between') && (x.setup === undefined || typeof x.setup === 'string');
export const isMotionSignal = (x: unknown): x is MotionSignalInfo => isRecord(x) && typeof x.key === 'string' && typeof x.unit === 'string' && (MOTION_UNITS as string[]).includes(x.unit) && typeof x.identity === 'boolean';
export const isMotionSegment = (x: unknown): x is TraceData['segments'][number] => isRecord(x) && num(x.id) && num(x.frame) && typeof x.reason === 'string';
export const isMotionInvalid = (x: unknown): x is TraceData['invalid'][number] => isRecord(x) && typeof x.signal === 'string' && num(x.seg) && num(x.frame) && typeof x.error === 'string';

/** The parts of a trace the evaluator reads (a stored trace has more: motion-store.mts). */
export type TraceData = {
  fixedDtMs: number;
  signals: MotionSignalInfo[];
  samples: MotionSample[];
  events: MotionEvent[];
  segments: Array<{ id: number; frame: number; reason: string }>;
  invalid: Array<{ signal: string; seg: number; frame: number; error: string }>;
};

export type WindowStatus = 'ok' | 'timeout' | 'incomplete' | 'interrupted' | 'invalid' | 'setup';
/** One window of a check: its start (frame, segment, order), status, value (ok), the end frame, the frames looked at, why. */
export type MotionWindow = {
  start: number; seg: number; n: number; status: WindowStatus; value?: number; end?: number; frames?: number; horizon?: number; reason?: string;
};

/** The frame of the step a start event triggers: its own step, or the next one for an event between steps. */
const effective = (e: MotionEvent) => (e.phase === 'step' ? e.frame : e.frame + 1);

/** The windows of one check over one trace, in the order their start events came. */
export function checkWindows(c: MotionCheck, trace: TraceData): MotionWindow[] {
  const col = new Map(trace.signals.map((s, i) => [s.key, i]));
  const unitOf = new Map(trace.signals.map((s) => [s.key, s.unit as string]));
  const idx = (k: string | undefined) => (k === undefined ? -1 : col.get(k) ?? -1);
  const si = idx(c.signal);
  const vi = idx(c.speedSignal);
  const ti = idx(c.targetSignal);
  const used = [si, vi, ti].filter((i) => i >= 0);
  const wraps = unitOf.get(c.signal) === 'deg';
  const dt = trace.fixedDtMs;
  const starts = trace.events.filter((e) => e.name === c.start).sort((a, b) => a.n - b.n);
  const ends = c.end ? trace.events.filter((e) => e.name === c.end).sort((a, b) => a.n - b.n) : [];
  const bySeg = new Map<number, MotionSample[]>();
  for (const s of trace.samples) {
    const list = bySeg.get(s.g) ?? [];
    list.push(s);
    bySeg.set(s.g, list);
  }
  const segAfter = (g: number) => trace.segments.filter((s) => s.id > g).sort((a, b) => a.id - b.id)[0] ?? null;
  const invalidIn = (g: number) => trace.invalid.find((x) => x.seg === g && checkSignals(c).includes(x.signal)) ?? null;
  return starts.map((s) => {
    const base = { start: s.frame, seg: s.seg, n: s.n };
    if (s.setup) return { ...base, status: 'setup', reason: `"${c.start}" came from a setup (${s.setup}), not from play` };
    const E = effective(s);
    const horizon = E + c.maxFrames;
    const samples = bySeg.get(s.seg) ?? [];
    const bad = invalidIn(s.seg);
    if (bad) return { ...base, status: 'invalid', reason: `${bad.signal} was invalid in this segment from frame ${bad.frame}: ${bad.error}` };
    const baseline = [...samples].reverse().find((x) => x.f < E) ?? null;
    if (!baseline && c.kind !== 'settle-time') return { ...base, status: 'invalid', reason: `no sample before frame ${E} in its segment to measure from (start the trace before the "${c.start}" event)` };
    const next = segAfter(s.seg);
    const cut = (what: string) => (next ? { status: 'interrupted' as const, reason: `${what}: a ${next.reason} at frame ${next.frame} started a new segment` } : { status: 'incomplete' as const, reason: `${what}: the trace ended at frame ${samples.at(-1)?.f ?? '?'}` });
    const nxt = starts.find((x) => x.n > s.n) ?? null;
    const nextHere = nxt && nxt.seg === s.seg ? nxt : null;
    const lastF = samples.at(-1)?.f ?? -Infinity;
    // a sample is usable when every signal the check reads has a value, the subject is the baseline's, and a degree
    // signal did not jump by more than half a turn since the sample before (a wrapped angle)
    const ref = baseline ?? samples.find((x) => x.f >= E) ?? null;
    let prev: MotionSample | null = baseline;
    const unusable = (x: MotionSample): { status: 'invalid' | 'interrupted'; reason: string } | null => {
      for (const i of used) {
        if (x.v[i] === null || x.v[i] === undefined) return { status: 'invalid', reason: `${trace.signals[i].key} was unavailable (null) at frame ${x.f}` };
        if (ref?.i && x.i && trace.signals[i].identity && ref.i[i] !== x.i[i]) return { status: 'interrupted', reason: `the subject of ${trace.signals[i].key} changed at frame ${x.f} (${JSON.stringify(ref.i[i])} -> ${JSON.stringify(x.i[i])})` };
      }
      if (wraps && prev && prev !== x && Math.abs((x.v[si] as number) - (prev.v[si] as number)) > 180) return { status: 'invalid', reason: `${c.signal} jumped ${Math.round(Math.abs((x.v[si] as number) - (prev.v[si] as number)))} deg between frames ${prev.f} and ${x.f}: a wrapped angle (expose a continuous, unwrapped angle)` };
      prev = x;
      return null;
    };
    if (baseline) {
      const b = unusable(baseline);
      if (b) return { ...base, ...b };
    }
    const d = (x: MotionSample) => (c.direction ?? 1) * ((x.v[si] as number) - (baseline!.v[si] as number));
    if (c.end) {
      // a window bounded by an end event: the first end after the start closes it; a second start first interrupts it
      const end = ends.find((e) => e.n > s.n) ?? null;
      const endHere = end && end.seg === s.seg && (!nextHere || end.n < nextHere.n) ? end : null;
      if (!endHere) {
        // what happened before the window would have closed: a replaced subject or a hole interrupts it first
        const until = Math.min(horizon, nextHere ? effective(nextHere) - 1 : Infinity);
        for (const x of samples) {
          if (x.f < E || x.f > until) continue;
          const u = unusable(x);
          if (u) return { ...base, ...u };
        }
        if (lastF >= horizon && (!nextHere || effective(nextHere) > horizon)) return { ...base, status: 'timeout', horizon: c.maxFrames, frames: c.maxFrames, reason: `no "${c.end}" within ${c.maxFrames} frames (${round(c.maxFrames * dt, 1)} ms) of the start` };
        if (nextHere) return { ...base, status: 'interrupted', reason: `another "${c.start}" (frame ${nextHere.frame}) before "${c.end}"` };
        return { ...base, ...cut(`no "${c.end}" yet`) };
      }
      const L = endHere.frame;
      // an end a setup emitted (an inject that lands the player) is the setup's, never the end of the play it cut
      if (endHere.setup) return { ...base, status: 'interrupted', end: L, reason: `"${c.end}" came from a setup (${endHere.setup}) at frame ${L}, not from play` };
      if (L > horizon) return { ...base, status: 'timeout', end: L, horizon: c.maxFrames, frames: L - E, reason: `"${c.end}" came ${L - E} frames after the start, past maxFrames ${c.maxFrames}` };
      const win = samples.filter((x) => x.f >= E && x.f <= L);
      if (!win.length) return { ...base, status: 'invalid', end: L, reason: `"${c.end}" came before any step after "${c.start}"` };
      for (const x of win) {
        const u = unusable(x);
        if (u) return { ...base, ...u, end: L };
      }
      if (c.kind === 'overshoot') {
        const t0 = win[0].v[ti] as number;
        const eps = c.targetEpsilon ?? 0;
        const dist = t0 - (baseline!.v[si] as number);
        if (Math.abs(dist) <= eps) return { ...base, status: 'invalid', end: L, reason: `${c.signal} was already at its target (${round(t0, 4)}) at the start: no distance to overshoot` };
        const moved = win.find((x) => Math.abs((x.v[ti] as number) - t0) > eps);
        if (moved) return { ...base, status: 'invalid', end: L, reason: `${c.targetSignal} moved (${round(t0, 4)} -> ${round(moved.v[ti] as number, 4)} at frame ${moved.f}): overshoot needs a target that holds still` };
        const dir = Math.sign(dist);
        return { ...base, status: 'ok', end: L, frames: L - E, value: Math.max(0, ...win.map((x) => dir * ((x.v[si] as number) - t0))) };
      }
      const peak = Math.max(...win.map(d));
      if (c.kind === 'peak-displacement') return { ...base, status: 'ok', end: L, frames: L - E, value: Math.max(0, peak) };
      // time-to-peak: the earliest sample within peakEpsilon of the window's highest projected displacement (a
      // window that never moved along the direction has no peak to time: a wrong direction is no plausible number)
      if (!(peak > 0)) return { ...base, status: 'invalid', end: L, reason: `${c.signal} never moved in direction ${c.direction} after the start: no peak to time (check the direction)` };
      const at = win.find((x) => d(x) >= peak - (c.peakEpsilon ?? 0))!;
      return { ...base, status: 'ok', end: L, frames: L - E, value: (at.f - E) * dt };
    }
    // a window without an end event: the first sustained run of the condition within maxFrames decides it
    const need = c.kind === 'response-latency' ? (c.sustainFrames ?? 1) : (c.settleFrames ?? 1);
    const E2 = nextHere ? effective(nextHere) : Infinity;
    let run = 0;
    let runStart: MotionSample | null = null;
    let reach = 0;
    for (const x of samples) {
      if (x.f < E) continue;
      if (x.f >= E2) return { ...base, status: 'interrupted', reason: `another "${c.start}" (frame ${nextHere!.frame}) before the ${c.kind} was decided` };
      if (x.f > horizon) break;
      const u = unusable(x);
      if (u) return { ...base, ...u };
      let ok: boolean;
      if (c.kind === 'response-latency') ok = d(x) > (c.epsilon ?? 0);
      else if (c.kind === 'settle-time') ok = Math.abs((x.v[si] as number) - (c.targetValue ?? 0)) <= (c.epsilon ?? 0);
      else {
        ok = Math.abs(x.v[vi] as number) <= (c.speedEpsilon ?? 0);
        reach = Math.max(reach, d(x));
      }
      if (ok) {
        run += 1;
        runStart ??= x;
      } else {
        run = 0;
        runStart = null;
      }
      if (run >= need) {
        const value = c.kind === 'stopping-distance' ? Math.max(0, reach) : (runStart!.f - E) * dt;
        return { ...base, status: 'ok', end: x.f, frames: x.f - E, value };
      }
    }
    const what = c.kind === 'response-latency' ? `${c.signal} moved past ${c.epsilon} for ${need} samples` : c.kind === 'settle-time' ? `${c.signal} held within ${c.epsilon} of ${c.targetValue} for ${need} samples` : `|${c.speedSignal}| held at or under ${c.speedEpsilon} for ${need} samples`;
    if (lastF >= horizon) return { ...base, status: 'timeout', horizon: c.maxFrames, frames: c.maxFrames, reason: `not ${what} within ${c.maxFrames} frames (${round(c.maxFrames * dt, 1)} ms)` };
    return { ...base, ...cut(`not ${what} yet`) };
  });
}

function round(v: number, digits: number) {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

export const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** The configured aggregate of the ok windows' values, with their count, min, median and max (null when none). */
export function aggregateOf(values: number[], how: Aggregate) {
  if (!values.length) return null;
  const stats = { n: values.length, min: Math.min(...values), median: median(values), max: Math.max(...values) };
  return { value: how === 'max' ? stats.max : how === 'min' ? stats.min : stats.median, stats };
}

/**
 * The verdict a set of windows allows before the target is read: `miss` when a window failed (an observed timeout
 * takes precedence), `unmeasured` when a window is incomplete, interrupted or invalid, or too few are ok (none at all
 * included), `judge` when every window is ok and there are at least minSamples of them. Setup windows are left out.
 */
export function windowsVerdict(windows: Array<Pick<MotionWindow, 'status'>>, minSamples: number): { verdict: 'miss' | 'unmeasured' | 'judge'; counts: Record<WindowStatus, number> } {
  const counts: Record<WindowStatus, number> = { ok: 0, timeout: 0, incomplete: 0, interrupted: 0, invalid: 0, setup: 0 };
  for (const w of windows) counts[w.status] += 1;
  if (counts.timeout) return { verdict: 'miss', counts };
  if (counts.incomplete || counts.interrupted || counts.invalid || counts.ok < minSamples) return { verdict: 'unmeasured', counts };
  return { verdict: 'judge', counts };
}

/** The limits a motion step's trace runs under (the kit's), for the docs and the step grammar. */
export { MOTION_LIMITS };
export type { MotionUnit };
