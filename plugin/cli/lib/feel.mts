// The feel contract: design/feel.md `## Contract` (| Metric | Target | Why |) measured from the kit events a scenario
// run logged. Any genre: the combat metrics read the `hit` event convention ({ source, actor?, target, targetKind?,
// amount, killed? }), the generic ones (gap, rate, count) any event, so a puzzle game's contract needs no combat row.
// The metric words are a seed list: an unknown word is a note on its row, never an error.
//
// A scenario run (scenarios.mts, one recordFeel call) stores each scenario's newest event log and bots in
// .pixelriver/feel/events/ (with its time, commit and a stamp of the game's source) and checks the contract over every
// stored log into .pixelriver/feel/latest.json:
// { at, commit, scenarios: [names], rows: [{ metric, target, measured, unit, pass, kind, samples, note?, scenarios? }], bots: [...], stale?, old? }.
// A gap row never measures a pair a setup made (an inject or a stage step: its "from" fired before the setup ended or
// right after it, its "to" after): the event log records where each setup ended.
// A rate or count row reads whole runs, so one with a ceiling (<=, <, a range, an exact value) leaves out every run of a
// set-up scenario (an inject or a stage step); one with only a floor (>=, >) keeps them. A row whose kept runs hold
// none of the event while set-up runs do is unmeasured, not a miss.
// A log whose scenario file is gone or now names another scenario is stale: never pooled, pruned on the next record.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { botProof } from '../../kit/playtest-core.js';
import { buildInputFiles } from './build-cache.mts';
import { isoDateTime } from './dates.mts';
import { errorMessage, isInt, isRecord } from './guards.mts';
import { toPosix } from './paths.mts';
import { readProject } from './project.mts';
import { fileHash } from './scenario-runs.mts';
import { gitCall, wikiRootFor } from './wiki.mts';
import { count as countOf } from './output.mts';

/** The proof label of a bot run, from its privileges (the kit's rule: one place decides it). */
export { botProof };

/** The feel page in the wiki, and where runs leave their results (git-ignored .pixelriver/). */
export const FEEL_PAGE = 'design/feel.md';
export const FEEL_DIR = path.join('.pixelriver', 'feel');
export const FEEL_LATEST = path.join(FEEL_DIR, 'latest.json');
export const FEEL_EVENTS = path.join(FEEL_DIR, 'events');

/** A fixed step at 60 steps per second: the frame length when a run does not say its own. */
const DEFAULT_FRAME_MS = 1000 / 60;

/** The seed metrics: the grammar each row's Metric cell is read with (unknown words are notes). */
export const METRIC_SHAPES = Object.freeze([
  'hits-to-kill <kind or *> [by <source>]',
  'time-to-kill <kind or *> [by <source>]',
  'kill-share <source>',
  'damage-share <source>',
  'gap <eventA> -> <eventB>',
  'rate <event>',
  'count <event>',
]);
export const METRIC_KINDS = Object.freeze(METRIC_SHAPES.map((s) => s.split(' ')[0]));
/** The unit each metric is measured in ('' is a plain number: hits, events per minute, events). */
const NATURAL_UNIT = Object.freeze({ 'hits-to-kill': '', 'time-to-kill': 'ms', 'kill-share': '%', 'damage-share': '%', gap: 'ms', rate: '', count: '' });
const TIME_UNITS = ['ms', 's'];

/** A cell without code ticks and surrounding bold (a `*` kind and event names with underscores stay as written). */
const strip = (s: unknown) => String(s ?? '').replace(/`/g, '').trim().replace(/^(\*\*|__)(.*)\1$/, '$2').trim();
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// --- the contract page -------------------------------------------------------------------------------

/**
 * The rows of the `## Contract` table: `{ metric, target, why, line }` (line: 1-based in `pageText`). Rows that are
 * template placeholders (`<metric>`), TODO(pixelriver) lines or inside an HTML comment are skipped.
 * @param pageText the whole page (frontmatter included) or its body
 */
export function parseContract(pageText: string): Array<{ metric: string; target: string; why: string; line: number }> {
  const lines = String(pageText ?? '').split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+contract\b/i.test(l.trim()));
  if (start < 0) return [];
  const rows = [];
  let cols = null;
  let comment = false;
  for (let i = start + 1; i < lines.length; i++) {
    const text = lines[i];
    if (/^##\s/.test(text)) break;
    if (comment) {
      if (text.includes('-->')) comment = false;
      continue;
    }
    if (/<!--/.test(text) && !/-->/.test(text.slice(text.indexOf('<!--')))) {
      comment = true;
      continue;
    }
    if (!/^\s*\|/.test(text)) {
      if (cols && text.trim()) cols = null;
      continue;
    }
    // a cell may hold an escaped pipe (\|, as feelPageText writes one): it is text, not a column break
    const cells = text.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
    if (!cols) {
      const head = cells.map((c) => strip(c).toLowerCase());
      const metric = head.indexOf('metric');
      const target = head.indexOf('target');
      if (metric >= 0 && target >= 0) cols = { metric, target, why: head.indexOf('why') };
      continue;
    }
    if (/^\s*\|?\s*:?-{3,}/.test(text)) continue;
    if (/TODO\(pixelriver\)/.test(text)) continue;
    const metric = strip(cells[cols.metric]);
    if (!metric || /^<[^>]*>$/.test(metric) || /^[-–—]+$/.test(metric)) continue;
    rows.push({ metric, target: strip(cells[cols.target]), why: cols.why >= 0 ? strip(cells[cols.why]) : '', line: i + 1 });
  }
  return rows;
}

// --- targets -----------------------------------------------------------------------------------------

const NUM = String.raw`(\d+(?:\.\d+)?)`;
/** A unit after a number: ms, s (sec, seconds), %, or a counting label that is no unit ("hits", "/min", "per minute"). */
const UNIT = String.raw`(ms|s|secs?|seconds?|%|hits?|kills?|events?|times|x|\/\s*min(?:ute)?|per\s+min(?:ute)?)?`;
const unitOf = (u: unknown) => {
  const t = String(u ?? '').toLowerCase().replace(/\s+/g, '');
  if (t === 'ms') return 'ms';
  if (/^(s|secs?|seconds?)$/.test(t)) return 's';
  if (t === '%') return '%';
  return '';
};
const SINGLE_RE = new RegExp(String.raw`^(<=|>=|==|<|>|=)?\s*${NUM}\s*${UNIT}$`, 'i');
const RANGE_RE = new RegExp(String.raw`^${NUM}\s*${UNIT}\s*(?:-|to)\s*${NUM}\s*${UNIT}$`, 'i');
const PLUS_MINUS_RE = new RegExp(String.raw`^${NUM}\s*${UNIT}\s*(?:±|\+-|\+\/-)\s*${NUM}\s*${UNIT}$`, 'i');

/** Two units written on the two numbers of a range: one may be left out, two must agree. */
function bothUnits(a: unknown, b: unknown) {
  const x = unitOf(a);
  const y = unitOf(b);
  if (x && y && x !== y) return null;
  return x || y;
}

/**
 * A Target cell: `1-3`, `<= 1.5 s`, `>= 70%`, `2 s ± 0.5`, `< 400 ms`, `3` (exactly). Units: none, ms, s, %; a
 * counting word ("5-8 hits", ">= 30 /min") is a label. Null when the cell is not in the grammar.
 */
export function parseTarget(s: unknown): { op: 'range' | '=='; lo: number; hi: number; unit: '' | 'ms' | 's' | '%' } | { op: '<=' | '<'; lo: null; hi: number; unit: '' | 'ms' | 's' | '%' } | { op: '>=' | '>'; lo: number; hi: null; unit: '' | 'ms' | 's' | '%' } | null {
  const t = strip(s).replace(/≤/g, '<=').replace(/≥/g, '>=').replace(/[–—]/g, '-').replace(/\s+/g, ' ');
  if (!t) return null;
  let m = SINGLE_RE.exec(t);
  if (m) {
    const v = Number(m[2]);
    const op = !m[1] || m[1] === '=' ? '==' : (m[1] as '<=' | '>=' | '==' | '<' | '>');
    const unit = unitOf(m[3]);
    if (op === '==') return { op, lo: v, hi: v, unit };
    return op.startsWith('<') ? ({ op, lo: null, hi: v, unit } as { op: '<=' | '<'; lo: null; hi: number; unit: typeof unit }) : ({ op, lo: v, hi: null, unit } as { op: '>=' | '>'; lo: number; hi: null; unit: typeof unit });
  }
  m = RANGE_RE.exec(t);
  if (m) {
    const unit = bothUnits(m[2], m[4]);
    const lo = Number(m[1]);
    const hi = Number(m[3]);
    if (unit === null || lo > hi) return null;
    return { op: 'range', lo, hi, unit };
  }
  m = PLUS_MINUS_RE.exec(t);
  if (m) {
    const unit = bothUnits(m[2], m[4]);
    if (unit === null) return null;
    const c = Number(m[1]);
    const d = Number(m[3]);
    return { op: 'range', lo: round(c - d, 6), hi: round(c + d, 6), unit };
  }
  return null;
}

/** Does a measured value (in the target's unit) meet the target? */
export function meets(value: number, target: NonNullable<ReturnType<typeof parseTarget>>) {
  const eps = 1e-9;
  switch (target.op) {
    case 'range': return value >= target.lo - eps && value <= target.hi + eps;
    case '<=': return value <= target.hi + eps;
    case '<': return value < target.hi;
    case '>=': return value >= target.lo - eps;
    case '>': return value > target.lo;
    default: return Math.abs(value - target.lo) <= eps;
  }
}

function round(v: number, digits: number) {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/** A measurement shown in its unit: ms whole, s to 2 places, % to 1, plain numbers to 2. */
function shown(v: number, unit: unknown) {
  if (unit === 'ms') return Math.round(v);
  if (unit === '%') return round(v, 1);
  return round(v, 2);
}

// --- metrics -----------------------------------------------------------------------------------------

/**
 * " in <scenario>[,<scenario>…]" at the end of a Metric cell: the scenarios whose runs the row is measured on. A name
 * with a space is quoted: `in "boss fight",arena`.
 */
const IN_SCENARIOS_RE = / in ((?:"[^"]+"|[^\s,"]+)(?:\s*,\s*(?:"[^"]+"|[^\s,"]+))*)$/i;

/**
 * A Metric cell read with the seed grammar: `{ kind, ... }`, `{ error }` (a known word with the wrong arguments) or
 * `{ unknown }` (a word outside the seed list). Any metric may end with ` in <scenario>[,<scenario>…]` (`scenarios`):
 * it is then measured on those scenarios' runs only, set-up ones included.
 */
export function parseMetric(text: unknown): Metric {
  const cell = strip(text).replace(/→/g, '->').replace(/\s+/g, ' ');
  const within = IN_SCENARIOS_RE.exec(cell);
  const m = metricOf(within ? cell.slice(0, within.index) : cell);
  if (!within || m.kind === undefined) return m;
  return { ...m, scenarios: [...within[1].matchAll(/"([^"]+)"|([^\s,"]+)/g)].map((x) => (x[1] ?? x[2]).trim()).filter(Boolean) };
}

/**
 * A Metric cell as read: `kind` and its arguments, `unknown` (a word outside the seed list) or `error` (a known word
 * with the wrong arguments), and the `scenarios` it is measured on.
 */
export type Metric = {
  kind?: string; targetKind?: string; by?: string; source?: string; from?: string; to?: string; event?: string;
  scenarios?: string[]; unknown?: string; error?: string;
};

/** A Metric cell without its scenarios, read with the seed grammar (parseMetric). */
function metricOf(t: string): Metric {
  const word = (t.split(' ')[0] ?? '').toLowerCase();
  if (!METRIC_KINDS.includes(word)) return { unknown: word || t };
  const shape = METRIC_SHAPES[METRIC_KINDS.indexOf(word)];
  const bad = { error: `"${t}" does not read as ${shape}` };
  let m;
  switch (word) {
    case 'hits-to-kill':
    case 'time-to-kill':
      m = /^\S+ (\S+)(?: by (\S+))?$/i.exec(t);
      return m ? { kind: word, targetKind: m[1], ...(m[2] ? { by: m[2] } : {}) } : bad;
    case 'kill-share':
    case 'damage-share':
      m = /^\S+ (\S+)$/.exec(t);
      return m ? { kind: word, source: m[1] } : bad;
    case 'gap':
      m = /^gap (\S+) ?-> ?(\S+)$/i.exec(t);
      return m ? { kind: word, from: m[1], to: m[2] } : bad;
    default:
      m = /^\S+ (\S+)$/.exec(t);
      return m ? { kind: word, event: m[1] } : bad;
  }
}

/** A hit's source label matches `who` when its source or its actor is that label. */
const byWho = (d: Record<string, unknown>, who: unknown) => d.source === who || d.actor === who;
const segOf = (e: { seg?: unknown }) => (isInt(e.seg) ? e.seg : 0);

/**
 * The set-up state a stored scenario's play starts from, read from its scenario file (`file`, project-relative): a
 * top-level or step `inject` ("inject <name>"), a `stage` step ("stage") or an `editor` step ("editor"). Null for a run that plays from the game's
 * own start, or when the file cannot be read.
 */
export function setupOf(root: string, log: { file?: unknown }): string | null {
  if (typeof log.file !== 'string' || !log.file) return null;
  const spec: unknown = readJson(path.join(root, log.file));
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return null;
  const top = spec as Record<string, unknown>;
  if (typeof top.inject === 'string' && top.inject) return `inject ${top.inject}`;
  for (const step of Array.isArray(top.steps) ? top.steps : []) {
    if (!step || typeof step !== 'object' || Array.isArray(step)) continue;
    const s = step as Record<string, unknown>;
    if (typeof s.inject === 'string' && s.inject) return `inject ${s.inject}`;
    if (Object.hasOwn(s, 'stage')) return 'stage';
    if (Object.hasOwn(s, 'editor')) return 'editor';
  }
  return null;
}

/**
 * Where a stored run's setups ended (`setups`, the kit driver's event log: `[{ seg, frame }]`, one per inject, stage or editor step),
 * or null for a log stored before PixelRiver recorded them.
 */
export function setupsOf(run: { setups?: unknown }): Array<{ seg: number; frame: number }> | null {
  if (!Array.isArray(run.setups)) return null;
  return run.setups.filter((s): s is { seg: number; frame: number } => isRecord(s) && Number.isFinite(s.seg) && Number.isFinite(s.frame));
}

/**
 * How many updates after a setup ends a gap's start event still counts as the setup's: a level an inject restarts emits
 * its start on the next update or two (an engine's deferred scene restart), not during the inject call. Short enough
 * that a response the scenario plays into (a death after walking off a ledge) is play.
 */
const SETUP_SETTLE_FRAMES = 5;

type Acc = { values: number[]; num: number; den: number; count: number; ms: number; hits: number; badHits: number; runs: number };

/**
 * One run's raw material for a metric (pooled across runs before the measurement). `setups` (a gap row on a run that
 * records them): where each setup ended, so the pairs it made are counted in `setupPairs` instead of measured.
 */
function collect(metric: Metric, events: unknown, { frameMs = DEFAULT_FRAME_MS, frames, setups = null }: { frameMs?: number; frames?: number; setups?: Array<{ seg: number; frame: number }> | null } = {}) {
  const acc: Acc & { setupPairs: number } = { values: [], num: 0, den: 0, count: 0, ms: 0, hits: 0, badHits: 0, setupPairs: 0, runs: 1 };
  const list = Array.isArray(events) ? events : [];
  const hitsOf = () => list.filter((e) => e?.name === 'hit').map((e) => {
    acc.hits += 1;
    const d = isRecord(e.data) ? e.data : null;
    if (!d || (typeof d.target !== 'string' && typeof d.target !== 'number')) {
      acc.badHits += 1;
      return null;
    }
    return { ...e, data: d, key: `${segOf(e)}\0${d.target}` };
  }).filter(Boolean);
  switch (metric.kind) {
    case 'hits-to-kill':
    case 'time-to-kill': {
      const open = new Map();
      for (const h of hitsOf()) {
        const life = open.get(h.key) ?? { hits: 0, first: null, kind: null };
        life.kind ??= typeof h.data.targetKind === 'string' ? h.data.targetKind : null;
        const counts = !metric.by || byWho(h.data, metric.by);
        if (counts) {
          life.hits += 1;
          life.first ??= h.frame;
        }
        if (h.data.killed === true) {
          open.delete(h.key);
          const kindOk = metric.targetKind === '*' || life.kind === metric.targetKind;
          if (!kindOk || (metric.by && !counts) || !life.hits) continue;
          acc.values.push(metric.kind === 'hits-to-kill' ? life.hits : (h.frame - life.first) * frameMs);
        } else open.set(h.key, life);
      }
      return acc;
    }
    case 'kill-share':
      for (const h of hitsOf()) {
        if (h.data.killed !== true) continue;
        acc.den += 1;
        if (byWho(h.data, metric.source)) acc.num += 1;
      }
      return acc;
    case 'damage-share':
      for (const h of hitsOf()) {
        const a = Number(h.data.amount);
        if (!Number.isFinite(a) || a < 0) {
          acc.badHits += 1;
          continue;
        }
        acc.den += a;
        if (byWho(h.data, metric.source)) acc.num += a;
      }
      return acc;
    case 'gap': {
      // each "from" event to the next "to" event of its segment, in one pass from the end (a "from" is checked before
      // it can be a "to", so `gap checkpoint -> checkpoint` pairs each with the one after it)
      // A pair the run's setups made is left out (`setups`: where each inject or stage ended): one whose "from" fired
      // before a setup in its segment while its "to" came after (an inject beside the exit), or within SETUP_SETTLE_FRAMES
      // updates after one (a level the inject restarted)
      const nextTo = new Map();
      const madeBySetup = (a: { frame: number; seg?: unknown }, b: { frame: number }) => (setups ?? []).some((s) => s.seg === segOf(a) && a.frame <= s.frame + SETUP_SETTLE_FRAMES && s.frame <= b.frame);
      for (let i = list.length - 1; i >= 0; i--) {
        const e = list[i];
        if (e?.name === metric.from && nextTo.has(segOf(e))) {
          const to = nextTo.get(segOf(e));
          if (madeBySetup(e, to)) acc.setupPairs += 1;
          else acc.values.push((to.frame - e.frame) * frameMs);
        }
        if (e?.name === metric.to) nextTo.set(segOf(e), e);
      }
      return acc;
    }
    case 'rate':
      acc.count = list.filter((e) => e?.name === metric.event).length;
      acc.ms = typeof frames === 'number' && Number.isFinite(frames) && frames > 0 ? frames * frameMs : NaN;
      return acc;
    default:
      // count: one sample per run (a scenario's sizes and repeats are runs of their own), reported as the median
      acc.count = list.filter((e) => e?.name === metric.event).length;
      acc.values.push(acc.count);
      return acc;
  }
}

function pool(accs: Acc[]) {
  const out: Acc = { values: [], num: 0, den: 0, count: 0, ms: 0, hits: 0, badHits: 0, runs: accs.length };
  for (const a of accs) {
    out.values.push(...a.values);
    out.num += a.num;
    out.den += a.den;
    out.count += a.count;
    out.ms += a.ms;
    out.hits += a.hits;
    out.badHits += a.badHits;
  }
  return out;
}

/** The measurement from pooled material: `{ measured, unit, samples, note? }` (measured null when nothing was seen). */
function finish(metric: Metric, acc: Acc) {
  // both callers (computeMetric, measureRow) return first for an unknown or error metric, and metricOf (feel.mts:225)
  // sets kind only to a METRIC_KINDS word, each a NATURAL_UNIT key
  const unit = NATURAL_UNIT[metric.kind as keyof typeof NATURAL_UNIT];
  const ignored = acc.badHits ? `; ${countOf(acc.badHits, 'hit event')} without a target id or a number amount ${acc.badHits === 1 ? 'was' : 'were'} left out` : '';
  const noHits = `no \`hit\` event${acc.hits ? ' with a target id' : ''} in any run: the game calls emit('hit', { source, target, amount, killed }) once per landed hit`;
  switch (metric.kind) {
    case 'hits-to-kill':
    case 'time-to-kill':
      if (!acc.values.length) {
        const what = metric.targetKind === '*' ? 'any target' : `a "${metric.targetKind}" target`;
        return { measured: null, unit, samples: 0, note: acc.hits ? `no killing hit on ${what}${metric.by ? ` by "${metric.by}"` : ''} (killed: true on the hit that killed it)${ignored}` : noHits };
      }
      return { measured: median(acc.values), unit, samples: acc.values.length, ...(ignored ? { note: ignored.slice(2) } : {}) };
    case 'kill-share':
    case 'damage-share':
      if (!acc.den) return { measured: null, unit, samples: 0, note: acc.hits ? `no ${metric.kind === 'kill-share' ? 'killing hit (killed: true)' : 'damage (amount > 0)'} in any run${ignored}` : noHits };
      return { measured: (100 * acc.num) / acc.den, unit, samples: metric.kind === 'kill-share' ? acc.den : acc.hits - acc.badHits, ...(ignored ? { note: ignored.slice(2) } : {}) };
    case 'gap':
      if (!acc.values.length) return { measured: null, unit, samples: 0, note: `no "${metric.from}" event followed by a "${metric.to}" event in any run` };
      return { measured: median(acc.values), unit, samples: acc.values.length };
    case 'rate':
      if (!acc.runs) return { measured: null, unit, samples: 0, note: 'no run measured' };
      if (!(acc.ms > 0)) return { measured: null, unit, samples: acc.count, note: 'the run length is unknown, so no rate (a scenario run records it)' };
      if (!acc.count) return { measured: 0, unit, samples: 0, note: `no "${metric.event}" event in any run` };
      return { measured: acc.count / (acc.ms / 60_000), unit, samples: acc.count };
    default: {
      // per run, the median over the runs: three sizes of one boss run are 1 boss_defeated, not 3
      if (!acc.values.length) return { measured: null, unit, samples: 0, note: 'no run measured' };
      const lo = Math.min(...acc.values);
      const hi = Math.max(...acc.values);
      return { measured: median(acc.values), unit, samples: acc.values.length, ...(lo !== hi ? { note: `per run: ${lo}-${hi}` } : {}) };
    }
  }
}

/**
 * Measure one metric over one run's events (`{ name, frame, seg?, data? }`; `seg` separates the parts of a run a
 * restore or reload rewound). `frames` (the run's length in fixed steps) is needed by `rate`.
 */
export function computeMetric(metricText: string, events: Array<{ name: string; frame: number; seg?: number; data?: any }>, opts: { frameMs?: number; frames?: number } = {}): { measured: number | null; unit: string; samples: number; note?: string } | { note: string; measured?: undefined; unit?: undefined; samples?: undefined } {
  const metric = parseMetric(metricText);
  if (metric.unknown !== undefined) return { note: unknownNote(metric.unknown) };
  if (metric.error) return { note: metric.error };
  const m = finish(metric, collect(metric, events, opts));
  return m.measured === null ? m : { ...m, measured: shown(m.measured, m.unit) };
}

const unknownNote = (word: string) => `unknown metric "${word}": not measured (a note, never an error). The seed metrics: ${METRIC_SHAPES.join('; ')}`;

/** A measurement in the natural unit converted to the target's: `{ value, unit }` or `{ note }` when they do not fit. */
function inTargetUnit(value: number, natural: string, target: NonNullable<ReturnType<typeof parseTarget>>, kind: string | undefined) {
  if (natural === 'ms') {
    if (target.unit === 's') return { value: value / 1000, unit: 's' };
    if (target.unit === 'ms') return { value, unit: 'ms' };
    if (target.unit === '') return { value, unit: 'ms', note: 'the target has no unit: read as ms' };
    return { note: `the target's unit ${target.unit} does not fit ${kind} (a time: ms or s)` };
  }
  if (natural === '%') {
    if (target.unit === '%') return { value, unit: '%' };
    if (target.unit === '') {
      const bounds = [target.lo, target.hi].filter((b) => b !== null);
      return bounds.every((b) => b <= 1) ? { value: value / 100, unit: '', note: 'the target has no unit: read as a fraction' } : { value, unit: '%', note: 'the target has no unit: read as %' };
    }
    return { note: `the target's unit ${target.unit} does not fit ${kind} (a share: %)` };
  }
  if (target.unit) return { note: `the target's unit ${target.unit} does not fit ${kind} (a plain number${kind === 'rate' ? ' per minute' : ''})` };
  return { value, unit: '' };
}

/** A metric kind's own unit (NATURAL_UNIT), '' for a word outside the seed list. */
const naturalUnit = (kind: string): string => (Object.hasOwn(NATURAL_UNIT, kind) ? NATURAL_UNIT[kind as keyof typeof NATURAL_UNIT] : '');

/** A measured value (in `unit`) judged against a target cell again, as lint does when the contract changed since. */
export function judge(measured: number | null | undefined, unit: string, targetText: unknown, metricText: unknown) {
  const target = parseTarget(targetText);
  const metric = parseMetric(metricText);
  if (!target || measured === null || measured === undefined || metric.kind === undefined) return null;
  const natural = naturalUnit(metric.kind);
  const base = unit === 's' ? measured * 1000 : unit === '' && natural === '%' ? measured * 100 : measured;
  const r = inTargetUnit(base, natural, target, metric.kind);
  // a result of inTargetUnit without a value always carries its (non-empty) note
  return r.note && r.value === undefined ? null : meets(r.value!, target);
}

/** The event names a metric reads. */
const metricEvents = (metric: Metric) => (metric.kind === 'gap' ? ([metric.from, metric.to] as string[]) : metric.event ? [metric.event] : ['hit']); // as string[]: metricOf (feel.mts:242) gives a gap metric both, from the regex's two required groups

/**
 * Events a run lost that this metric may have read: every event the kit ring evicted between reads (`dropped`, no
 * names), plus the ones past the log cap (`truncated`; by name when `truncatedBy` says, else all of them).
 */
function lostFor(metric: Metric, run: { truncatedBy?: unknown; truncated?: unknown; dropped?: unknown }) {
  const names = metricEvents(metric);
  // as Record: isRecord(run.truncatedBy) on this line proves it; the narrowing does not reach into the callback
  const cut = isRecord(run.truncatedBy) ? names.reduce((n, k) => n + (Object.hasOwn(run.truncatedBy as Record<string, unknown>, k) ? Number((run.truncatedBy as Record<string, unknown>)[k]) || 0 : 0), 0) : Number(run.truncated) || 0;
  return (Number(run.dropped) || 0) + cut;
}

/** Did a run give this metric anything to measure? */
const contributed = (acc: Acc) => acc.values.length > 0 || acc.count > 0 || acc.den > 0 || acc.hits > 0;
/** Does a run hold the event a rate or count row reads (a count's run of 0 gives a sample, but holds none)? */
const holdsEvent = (acc: { count: number }) => acc.count > 0;

/**
 * Check every contract row against the runs (pooled: medians over every sample, shares over every hit, rates over
 * the total game time, counts per run with their median). Each row: `{ metric, target, measured, unit, pass, kind,
 * samples, note?, scenarios? }`; `pass` is null when the row was not measured (no events, an unknown metric, a target outside the
 * grammar or in a unit that does not fit) or its events were lost (`dropped` / `truncated` on a run: the measurement is
 * incomplete); `kind` is its class (ROW_KINDS); `scenarios` names the runs that gave it samples. A run marked
 * `old` (its log is older than the game's source) that gave the row samples is named in its note. A gap row leaves out
 * the pairs a setup made (an inject or a stage: a "from" fired before the setup ended, or within SETUP_SETTLE_FRAMES updates of it,
 * with its "to" after it; the run's `setups`), and the whole run of a set-up scenario (`setup`: setupOf) whose log
 * predates `setups`, named in its note; a rate or count row with a ceiling leaves out every run of a set-up scenario,
 * named in its note (unmeasured when only those runs hold the event and the rest would miss), one with only a floor
 * keeps them; a row whose metric ends with `in <scenario>,…` is measured on those scenarios
 * alone, every pair counted. `stored`: every stored scenario's name, so a named one that is stored but not checked now
 * is told apart from one never run.
 */
export function checkContract(rows: Array<{ metric: string; target: string }>, runs: Array<{ name?: string; frameMs?: number; frames?: number; events: unknown[]; dropped?: number; truncated?: number; truncatedBy?: Record<string, number>; old?: boolean; setup?: string | null; setups?: unknown }>, { stored = null }: { stored?: string[] | null } = {}) {
  const all = runs ?? [];
  return rows.map((row) => {
    const metric = parseMetric(row.metric);
    if (metric.unknown !== undefined || metric.error) return measureRow(row, metric, []);
    // a row that names its scenarios is measured on them alone, every pair counted. Else a gap leaves out the pairs a
    // setup made (an inject beside the exit is no level's length; a death after an inject beside a pit is a response):
    // a run that records where its setups ended (setupsOf) keeps the rest, an older log of a set-up scenario is left out
    // A rate or a count reads the whole run, and a set-up scenario (an inject beside a pit, a regression that falls on
    // purpose) raises it with what its setup provoked: a row with a ceiling (<=, <, a range, an exact value) leaves
    // those runs out whole. A row with only a floor (>=, >: hits a minute in the combat an inject reaches) keeps them:
    // more of the event there never makes it pass where play from the start would not
    const only = metric.scenarios;
    const named = only ? all.filter((r) => only.includes(r.name ?? '')) : all;
    const gapFilter = !only && metric.kind === 'gap';
    const goal = parseTarget(row.target);
    const capped = goal !== null && goal.op !== '>=' && goal.op !== '>';
    const wholeRun = !only && capped && (metric.kind === 'rate' || metric.kind === 'count');
    const setUp = wholeRun ? named.filter((r) => r.setup) : [];
    const unsplit = gapFilter ? named.filter((r) => r.setup && setupsOf(r) === null) : [];
    const list = named.filter((r) => !unsplit.includes(r) && !setUp.includes(r));
    const accs = list.map((r) => collect(metric, r.events, { frameMs: r.frameMs, frames: r.frames, setups: gapFilter ? setupsOf(r) : null }));
    const from = [...new Set(list.filter((r, i) => contributed(accs[i])).map((r) => r.name ?? '?'))];
    let measured = measureRow(row, metric, accs);
    // the runs kept hold none of the event and only the set-up runs do: a miss there measures no play (a smoke run is
    // no combat), so the row is unmeasured until it names the scenarios that reach it
    const setUpOnly = setUp.length > 0 && measured.kind === 'miss' && !accs.some(holdsEvent) && setUp.some((r) => holdsEvent(collect(metric, r.events, { frameMs: r.frameMs, frames: r.frames })));
    if (setUpOnly) measured = { ...measured, measured: null, pass: null, kind: 'unmeasured', note: `only the set-up scenarios' runs hold a "${metric.event}" event: name them after the metric ("${strip(row.metric)} in <scenario>") to measure them` };
    const out: ReturnType<typeof measureRow> & { scenarios?: string[] } = from.length ? { ...measured, scenarios: from } : measured;
    const notes = [];
    if (only) {
      const known = stored ?? all.map((r) => r.name ?? '');
      const none = only.filter((n) => !known.includes(n));
      if (none.length) notes.push(`no stored run of ${none.join(', ')} (named by this row): run pixelriver scenario run ${none.join(' ')}`);
      const unselected = only.filter((n) => known.includes(n) && !all.some((r) => r.name === n));
      if (unselected.length) notes.push(`${unselected.join(', ')} (named by this row) not among the scenarios checked now`);
    }
    const pairs = list.map((r, i) => ({ r, n: accs[i].setupPairs })).filter((x) => x.n > 0);
    const dropped = [...new Set(pairs.map(({ r }) => `${r.name ?? '?'}${r.setup ? ` (${r.setup})` : ''}`))];
    const how = `a gap measures play, not a setup; a scenario that plays from the game's start measures it, or name the scenarios to measure after the metric ("${strip(row.metric)} in <scenario>")`;
    if (dropped.length) notes.push(`left out ${countOf(pairs.reduce((n, x) => n + x.n, 0), 'pair')} a setup made (the "${metric.from}" came from the setup or before it): ${dropped.join(', ')}: ${how}`);
    const leftOut = [...new Set(unsplit.filter((r) => contributed(collect(metric, r.events, { frameMs: r.frameMs, frames: r.frames }))).map((r) => `${r.name ?? '?'} (${r.setup})`))];
    if (leftOut.length) notes.push(`left out the runs of set-up scenarios stored before PixelRiver recorded where a setup ends: ${leftOut.join(', ')}: run pixelriver scenario run ${leftOut.map((x) => x.replace(/ \(.*$/, '')).join(' ')} again to measure their play; ${how}`);
    const setUpOut = [...new Set(setUp.filter((r) => holdsEvent(collect(metric, r.events, { frameMs: r.frameMs, frames: r.frames }))).map((r) => `${r.name ?? '?'} (${r.setup})`))];
    if (setUpOut.length) notes.push(`left out the runs of set-up scenarios: ${setUpOut.join(', ')}: a ${metric.kind} reads the whole run, and a setup's run measures what the setup provoked, not play from the game's start; to measure set-up scenarios on purpose, name them after the metric ("${strip(row.metric)} in <scenario>")`);
    // with runs or pairs left out, "in any run" overstates what was read
    if ((dropped.length || leftOut.length || setUpOut.length) && typeof out.note === 'string') out.note = out.note.replace(/ in any run\b/, ' in the runs and pairs measured');
    const lost = list.reduce((n, r) => n + lostFor(metric, r), 0);
    if (lost) notes.push(`${lost} event${lost === 1 ? '' : 's'} lost (kit buffer): measurement incomplete — tick in shorter chunks or emit fewer events`);
    const old = [...new Set(list.filter((r, i) => r.old && contributed(accs[i])).map((r) => r.name ?? '?'))];
    if (old.length) notes.push(`samples from event logs older than the game's current source (${old.join(', ')}): rerun pixelriver scenario run ${old.join(' ')} for a current measurement`);
    if (!notes.length) return out;
    const incomplete = lost && (out.kind === 'pass' || out.kind === 'miss');
    return { ...out, ...(lost ? { pass: null } : {}), ...(incomplete ? { kind: 'unmeasured' } : {}), note: [...notes, out.note].filter(Boolean).join('; ') };
  });
}

/**
 * The classes of a checked row (its `kind`, decided once in measureRow and checkContract): pass, miss, unmeasured (a
 * measurable row without samples, or whose events were lost), note (an unknown metric or a target outside the grammar:
 * never fails the contract) and unit (the target's unit does not fit the metric: the Target cell needs fixing, and the
 * contract is not met until it is).
 */
export const ROW_KINDS = Object.freeze(['pass', 'miss', 'unmeasured', 'note', 'unit']);

/**
 * One row measured from its runs' collected material (`accs`; the lost-event and old-log notes are checkContract's).
 * The value is judged as it is shown (ms whole, s to 2 places, % to 1), so a row never reads "1.5 s (target <= 1.5 s)"
 * as a miss, and lint judging the stored value after a target edit agrees with the check.
 */
function measureRow(row: { metric: string; target: string }, metric: Metric, accs: Acc[]) {
  const base = { metric: row.metric, target: row.target };
  if (metric.unknown !== undefined) return { ...base, measured: null, unit: '', pass: null, kind: 'note', samples: 0, note: unknownNote(metric.unknown) };
  if (metric.error) return { ...base, measured: null, unit: '', pass: null, kind: 'note', samples: 0, note: metric.error };
  const target = parseTarget(row.target);
  const m = finish(metric, pool(accs));
  // the unknown and error returns above leave a metric metricOf (feel.mts:225) gave a METRIC_KINDS word, a NATURAL_UNIT key
  const natural = NATURAL_UNIT[metric.kind as keyof typeof NATURAL_UNIT];
  if (!target) {
    return { ...base, measured: m.measured === null ? null : shown(m.measured, natural), unit: natural, pass: null, kind: 'note', samples: m.samples, note: `target "${row.target}" is not in the target grammar (1-3, <= 1.5 s, >= 70%, 2 s ± 0.5, < 400 ms)` };
  }
  if (m.measured === null) return { ...base, measured: null, unit: target.unit || natural, pass: null, kind: 'unmeasured', samples: m.samples, note: m.note };
  const conv = inTargetUnit(m.measured, natural, target, metric.kind);
  if (conv.value === undefined) return { ...base, measured: shown(m.measured, natural), unit: natural, pass: null, kind: 'unit', samples: m.samples, note: conv.note };
  const notes = [m.note, conv.note].filter(Boolean);
  const value = shown(conv.value, conv.unit);
  const pass = meets(value, target);
  return { ...base, measured: value, unit: conv.unit, pass, kind: pass ? 'pass' : 'miss', samples: m.samples, ...(notes.length ? { note: notes.join('; ') } : {}) };
}

// --- runs: stored event logs, latest.json --------------------------------------------------------------

/** Where one scenario's newest event log is kept: a file-safe name plus a short hash of the exact name. */
export function eventLogFile(name: unknown) {
  const safe = String(name).replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+/, '').slice(0, 60) || 'scenario';
  return path.join(FEEL_EVENTS, `${safe}-${createHash('sha256').update(String(name)).digest('hex').slice(0, 8)}.json`);
}

function readJson(file: string) {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

/**
 * Why a stored log no longer stands for a scenario, or null: its scenario file (`file`, project-relative) is gone, or
 * that file now declares another name (a rename). A log without `file`, or a file that does not parse, is kept.
 */
function staleWhy(root: string, log: { file?: unknown; name?: unknown }) {
  if (typeof log.file !== 'string' || !log.file) return null;
  const abs = path.join(root, log.file);
  if (!existsSync(abs)) return `its scenario file ${log.file} is gone`;
  const spec = readJson(abs);
  return typeof spec?.name === 'string' && spec.name !== log.name ? `${log.file} is now scenario "${spec.name}"` : null;
}

type StoredRun = { size?: string; run: number; status?: string; frameMs?: number; frames?: number; events: unknown[]; dropped?: number; truncated?: number; truncatedBy?: Record<string, number>; setups?: unknown; bots?: Array<{ id: string; proof: string; privileges: unknown; fromFrame: unknown; toFrame: unknown }> };
type StoredLog = { name: string; file?: string; proves?: string; at?: string; commit?: string; dir?: string; source?: string; run?: string; runs: StoredRun[]; path: string; stale?: string; old?: boolean };

/**
 * Every stored event log: `{ name, file?, proves?, at, commit?, dir?, source?, run?, runs: [{ size?, run, status, frameMs,
 * frames, events, dropped?, truncated?, truncatedBy?, bots? }], path, stale? }`, by name. `stale`: why it no longer
 * stands for a scenario (staleWhy).
 */
export function readEventLogs(root: string) {
  const dir = path.join(root, FEEL_EVENTS);
  if (!existsSync(dir)) return [];
  const out: StoredLog[] = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    const log = readJson(path.join(dir, f));
    if (!log || typeof log.name !== 'string' || !Array.isArray(log.runs)) continue;
    const why = staleWhy(root, log);
    out.push({ ...log, path: toPosix(path.join(FEEL_EVENTS, f)), ...(why ? { stale: why } : {}) });
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * A stamp of the game's source (its build inputs: src/, public/, root config; text with LF line ends), 16 hex, or
 * null when the folder cannot be read. A log stamped differently is older than the source it would measure now.
 */
export function sourceStamp(gameDir: string) {
  try {
    const h = createHash('sha256').update('pixelriver-feel-source-v1\0');
    for (const rel of buildInputFiles(gameDir)) h.update(toPosix(rel)).update('\0').update(String(fileHash(path.join(gameDir, rel)))).update('\0');
    return h.digest('hex').slice(0, 16);
  } catch {
    return null;
  }
}

/** The project's feel page and its contract rows (`page: null` when there is no design/feel.md). */
export function readContract(root: string) {
  let project = null;
  try {
    project = readProject(root);
  } catch {
    project = null;
  }
  const file = path.join(wikiRootFor(root, project), ...FEEL_PAGE.split('/'));
  let text = null;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    text = null;
  }
  return { page: text === null ? null : toPosix(path.relative(root, file)), rows: text === null ? [] : parseContract(text) };
}

/** The short commit the game is at, or null (no git, not a repository). */
function shortCommit(root: string) {
  const sha = String(gitCall(root, ['rev-parse', '--short', 'HEAD']) ?? '').trim();
  return /^[0-9a-f]{4,40}$/.test(sha) ? sha : null;
}

/**
 * The contract checked over the stored event logs (`names`: only those scenarios). Writes .pixelriver/feel/latest.json for a
 * check over every log (`write`), never for a selection. `missing`: selected names with no stored log.
 * @param root the project root
 */
export function checkFeel(root: string, { names = [], now = new Date(), write = true }: { names?: string[]; now?: Date; write?: boolean } = {}) {
  const { page, rows } = readContract(root);
  const stored = readEventLogs(root);
  // a scenario deleted or renamed since: its log is never pooled (listed in `stale`; recordFeel prunes it)
  const stale = stored.filter((l) => l.stale).map((l) => ({ name: l.name, path: l.path, why: l.stale }));
  const all = stored.filter((l) => !l.stale);
  const logs = names.length ? all.filter((l) => names.includes(l.name)) : all;
  const missing = names.filter((n) => !all.some((l) => l.name === n));
  // a log stamped with another source than the game's now measured an older game
  const stamps = new Map<string, string | null>();
  const stampOf = (dir: string) => {
    if (!stamps.has(dir)) stamps.set(dir, sourceStamp(path.join(root, dir)));
    return stamps.get(dir);
  };
  for (const l of logs) {
    if (typeof l.source !== 'string' || typeof l.dir !== 'string') continue;
    const current = stampOf(l.dir);
    if (current && current !== l.source) l.old = true;
  }
  const runs = logs.flatMap((l) => {
    const setup = setupOf(root, l);
    return l.runs.map((r) => ({ name: l.name, ...r, ...(l.old ? { old: true } : {}), ...(setup ? { setup } : {}) }));
  });
  const bots = logs.flatMap((l) => l.runs.flatMap((r) => (Array.isArray(r.bots) ? r.bots : []).map((b) => ({
    scenario: l.name, ...(l.file ? { file: l.file } : {}), ...(l.proves ? { proves: l.proves } : {}), ...(r.size ? { size: r.size } : {}), id: b.id, proof: b.proof, privileges: b.privileges, fromFrame: b.fromFrame, toFrame: b.toFrame,
  }))));
  const old = logs.filter((l) => l.old).map((l) => l.name);
  const data = { at: isoDateTime(now), commit: shortCommit(root), scenarios: logs.map((l) => l.name), rows: checkContract(rows, runs, { stored: all.map((l) => l.name) }), bots, ...(stale.length ? { stale } : {}), ...(old.length ? { old } : {}) };
  let file = null;
  if (write && !names.length && logs.length) {
    mkdirSync(path.join(root, FEEL_DIR), { recursive: true });
    writeFileSync(path.join(root, FEEL_LATEST), `${JSON.stringify(data, null, 2)}\n`);
    file = toPosix(FEEL_LATEST);
  }
  return { ...data, stale, page, contract: rows.length > 0, logs: logs.map((l) => ({ name: l.name, at: l.at, ...(l.commit ? { commit: l.commit } : {}), path: l.path, ...(l.old ? { old: true } : {}) })), missing, file };
}

/**
 * The counts of checked rows by their kind: pass, miss, unmeasured, `notes` (an unknown metric or a target outside the
 * grammar) and `badUnits` (a target whose unit does not fit its metric).
 */
export function feelCounts(rows: Array<{ kind?: unknown }>) {
  const n = (kind: string) => rows.filter((r) => r.kind === kind).length;
  return { passed: n('pass'), missed: n('miss'), unmeasured: n('unmeasured'), notes: n('note'), badUnits: n('unit') };
}

/** Is the contract met: a row passes, and none misses, is unmeasured or has a target in a unit that does not fit. */
export const feelMet = (c: ReturnType<typeof feelCounts>) => c.passed > 0 && c.missed === 0 && c.unmeasured === 0 && c.badUnits === 0;

/** One row as text: `hits-to-kill wolf 3 (target 1-3)`; a rate says "per min". */
export function rowText(r: { metric: unknown; target?: unknown; measured?: unknown; unit?: unknown; samples?: unknown }) {
  const kind = parseMetric(r.metric).kind;
  const unit = r.unit === '%' ? '%' : r.unit ? ` ${r.unit}` : kind === 'rate' ? ' per min' : kind === 'count' && r.samples ? ` per run, median of ${r.samples}` : '';
  return `${r.metric} ${r.measured === null || r.measured === undefined ? 'unmeasured' : `${r.measured}${unit}`} (target ${r.target})`;
}

/** The scenario run's feel line: how many rows pass, then each miss and each unmeasured row. */
function feelNote(page: string | null, rows: ReturnType<typeof checkContract>) {
  if (!page || !rows.length) return `feel: no feel contract yet (pixelriver/wiki/${FEEL_PAGE} ## Contract): pixelriver feel init [--preset <genre>] writes the page, then fill its rows`;
  const c = feelCounts(rows);
  const parts = [`feel: ${c.passed} of ${rows.length} contract rows pass`];
  const miss = rows.filter((r) => r.kind === 'miss').map(rowText);
  const open = rows.filter((r) => r.kind === 'unmeasured').map((r) => r.metric);
  const units = rows.filter((r) => r.kind === 'unit').map((r) => r.metric);
  if (miss.length) parts.push(`miss: ${miss.join('; ')}`);
  if (open.length) parts.push(`unmeasured: ${open.join(', ')}`);
  if (units.length) parts.push(`target unit to fix: ${units.join(', ')}`);
  return `${parts.join('; ')} (${toPosix(FEEL_LATEST)}; pixelriver feel check)`;
}

/** The scenario run's bots line: each scenario's bots with their proof label. */
function botsNote(results: Array<{ name: string; bots?: Array<{ id: string; proof: string }> }>) {
  const by = new Map<string, string[]>();
  for (const r of results) {
    for (const b of r.bots ?? []) {
      const list = by.get(r.name) ?? [];
      const label = `${b.id} (${b.proof})`;
      if (!list.includes(label)) list.push(label);
      by.set(r.name, list);
    }
  }
  if (!by.size) return null;
  return `bots: ${[...by].map(([n, l]) => `${n}: ${l.join(', ')}`).join('; ')} (a reachability run never proves fun or difficulty)`;
}

/**
 * After `pixelriver scenario run`: store each scenario's newest event log and bots in .pixelriver/feel/events/ (the report keeps
 * the path, not the events), check the contract over every stored log into .pixelriver/feel/latest.json, and add
 * `report.feel` and the feel and bots lines to `report.notes`. Each log keeps its time, the commit and, with
 * `gameDir`, a stamp of the game's source (sourceStamp), so a later check can say a row measured an older game. Logs
 * of scenarios deleted or renamed since are pruned. Best effort: a write that fails is a note.
 * @param root the project root
 */
export function recordFeel(root: string, report: { results: any[]; notes: string[]; outDir?: string; feel?: { file: string | null; page: string | null; rows: ReturnType<typeof checkContract> } & ReturnType<typeof feelCounts> }, { now = new Date(), gameDir = null }: { now?: Date; gameDir?: string | null } = {}) {
  try {
    const results = (report.results ?? []).filter((r) => r && r.eventLog && typeof r.eventLog === 'object');
    if (!results.length) return null;
    const run = report.outDir ? toPosix(path.relative(root, report.outDir)) : null;
    const commit = shortCommit(root);
    const dir = gameDir ? toPosix(path.relative(root, gameDir)) : null;
    const source = dir !== null && !dir.startsWith('..') ? sourceStamp(gameDir!) : null;
    const byName = new Map();
    for (const r of results) {
      const entry = byName.get(r.name) ?? { name: r.name, ...(r.file ? { file: r.file } : {}), ...(r.proves ? { proves: r.proves } : {}), at: isoDateTime(now), commit, ...(source ? { dir, source } : {}), ...(run ? { run } : {}), runs: [] };
      entry.runs.push({ ...(r.size ? { size: r.size } : {}), run: r.run ?? 1, status: r.status, ...r.eventLog, ...(r.bots ? { bots: r.bots } : {}) });
      byName.set(r.name, entry);
    }
    mkdirSync(path.join(root, FEEL_EVENTS), { recursive: true });
    for (const [name, entry] of byName) {
      const rel = eventLogFile(name);
      writeFileSync(path.join(root, rel), `${JSON.stringify(entry)}\n`);
      for (const r of results) if (r.name === name) r.eventLog = toPosix(rel);
    }
    const pruned = [];
    for (const l of readEventLogs(root)) {
      if (!l.stale) continue;
      try {
        unlinkSync(path.join(root, l.path));
        pruned.push(l.name);
      } catch {
        // pruning is housekeeping: checkFeel ignores a stale log anyway
      }
    }
    const feel = checkFeel(root, { now });
    report.feel = { file: feel.file, page: feel.page, ...feelCounts(feel.rows), rows: feel.rows };
    report.notes.push(feelNote(feel.page, feel.rows));
    if (pruned.length) report.notes.push(`feel: removed the stored event logs of scenarios deleted or renamed since: ${pruned.join(', ')}`);
    const bots = botsNote(report.results);
    if (bots) report.notes.push(bots);
    return report.feel;
  } catch (err) {
    report.notes?.push(`feel: not recorded (${String(errorMessage(err) ?? err).split('\n')[0]})`);
    return null;
  }
}

// --- genre presets and the page ------------------------------------------------------------------------

/**
 * Genre start values for the contract (`pixelriver feel init --preset <id>`): a seed list of starting points to agree with
 * the owner, never limits. Event names are suggestions: rename a row to the events the game emits (`objective_complete`
 * is the kit's own; `run_start` the starters'). Combat rows read the `hit` convention; the others any event.
 */
export const FEEL_PRESETS = Object.freeze({
  'action-rpg': {
    label: 'Action / ARPG (top-down action, hack-and-slash, brawler)',
    aliases: ['arpg', 'action', 'top-down-action', 'hack-and-slash', 'brawler'],
    rows: [
      ['hits-to-kill fodder', '1-3', 'fodder dies fast: the player feels strong from the first pack'],
      ['hits-to-kill elite', '5-8', 'an elite is a short duel, not a sponge'],
      ['time-to-kill boss', '30-90 s', 'a boss has phases but ends before it drags'],
      ['time-to-kill fodder by player', '<= 1.5 s', 'one enemy never soaks a whole combo'],
      ['kill-share player', '>= 70%', 'the player, not the companions or the environment, wins the fights'],
      ['gap pack_spawned -> pack_cleared', '<= 15 s', 'seconds per pack clear (a scenario whose inject spawns the pack: end the metric with in <scenario>)'],
      ['rate hit', '>= 30', 'landed hits per minute: the loop stays busy'],
    ],
  },
  shooter: {
    label: 'Shooter (arena, twin-stick, survivors-like, shmup)',
    aliases: ['arena-shooter', 'twin-stick', 'survivors', 'survivors-like', 'shmup', 'roguelite'],
    rows: [
      ['hits-to-kill fodder', '1-2', 'fodder pops: aim matters, not patience'],
      ['hits-to-kill elite', '4-10', 'an elite asks for focus fire'],
      ['time-to-kill * by player', '<= 2 s', 'a target drops soon after the player commits to it'],
      ['kill-share player', '>= 80%', 'the player earns the kills, not the auto-weapons or allies alone'],
      ['gap wave_start -> wave_cleared', '20-60 s', 'waves end before they blur together'],
      ['rate hit', '>= 40', 'landed hits per minute'],
    ],
  },
  platformer: {
    label: 'Platformer',
    aliases: ['platform', 'precision-platformer'],
    rows: [
      ['gap checkpoint -> checkpoint', '20-60 s', 'a checkpoint every 20-60 s of play'],
      ['gap death -> respawn', '<= 1 s', 'a retry is instant'],
      ['rate death', '<= 2', 'deaths per minute of a first-timer (the novice bot)'],
      ['gap level_start -> level_complete', '60-180 s', 'a level is a short, complete challenge'],
      ['rate jump', '>= 10', 'the core verb is in constant use'],
    ],
  },
  puzzle: {
    label: 'Puzzle (match-3, logic, sliding, physics)',
    aliases: ['match-3', 'match3', 'logic', 'physics-puzzle'],
    rows: [
      ['gap puzzle_start -> puzzle_solved', '30-180 s', 'one puzzle fits one sitting'],
      ['gap fail -> retry', '<= 1 s', 'a mistake costs seconds, not a trip through a menu'],
      ['rate move', '>= 6', 'the player acts more than waits'],
      ['gap objective_complete -> objective_complete', '60-120 s', 'a new goal every 1-2 minutes'],
    ],
  },
  racing: {
    label: 'Racing',
    aliases: ['racer', 'kart', 'driving'],
    rows: [
      ['gap lap_start -> lap_complete', '40-90 s', 'a lap is short enough to learn'],
      ['gap crash -> back_on_track', '<= 2 s', 'a crash costs time, not the race'],
      ['count overtake', '>= 3', 'a race has passes, not a procession'],
      ['rate boost', '>= 2', 'the speed verb comes up every half minute'],
    ],
  },
  survival: {
    label: 'Survival (crafting, base defense, horde)',
    aliases: ['crafting', 'survival-craft', 'horde'],
    rows: [
      ['gap run_start -> threat_spawned', '<= 60 s', 'the first threat arrives in the first minute'],
      ['rate resource_gathered', '>= 4', 'gathering keeps the hands busy'],
      ['hits-to-kill fodder', '2-4', 'threats take effort but never stall the loop'],
      ['rate death', '<= 0.5', 'the novice bot survives its first nights'],
    ],
  },
  strategy: {
    label: 'Strategy (tower defense, RTS, tactics)',
    aliases: ['tower-defense', 'td', 'rts', 'tactics', 'auto-battler'],
    rows: [
      ['gap wave_start -> wave_cleared', '30-90 s', 'a wave is one plan carried out'],
      ['rate decision', '>= 4', 'a meaningful choice (build, place, command) every 15 s'],
      ['rate leak', '<= 1', 'leaks per minute of a novice: pressure without a rout'],
      ['gap objective_complete -> objective_complete', '60-120 s', 'a new goal every 1-2 minutes'],
    ],
  },
  generic: {
    label: 'Any other game (the generic fallback)',
    aliases: ['other', 'none'],
    rows: [
      ['gap run_start -> objective_complete', '<= 60 s', 'the first goal lands within a minute'],
      ['gap objective_complete -> objective_complete', '60-120 s', 'a new goal or reward every 1-2 minutes'],
    ],
  },
});

/** A preset by its id or an alias (case and spaces ignored), or null. */
export function findPreset(name: unknown) {
  const key = String(name ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  for (const [id, p] of Object.entries(FEEL_PRESETS)) if (id === key || p.aliases.includes(key)) return { id, ...p };
  return null;
}

/**
 * design/feel.md's text from the template, with a preset's rows in the Contract table (its TODO line then names the
 * preset). `template` is the template text; `fill` fills its {{placeholders}}. The template's line ends are kept (a
 * CRLF checkout gets CRLF preset rows too).
 */
export function feelPageText(template: string, { preset = null, fill }: { preset?: { id: string; label: string; rows: string[][] } | null; fill: (text: string) => string }) {
  if (typeof template !== 'string') throw new TypeError('feelPageText needs the design/feel.md template text');
  const text = fill(template);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  if (!preset) return lines.join(eol);
  const start = lines.findIndex((l) => /^##\s+contract\b/i.test(l.trim()));
  const sep = lines.findIndex((l, i) => i > start && /^\s*\|?\s*:?-{3,}/.test(l));
  if (start < 0 || sep < 0) return lines.join(eol);
  const todo = lines.findIndex((l, i) => i > start && i < sep && /TODO\(pixelriver\)/.test(l));
  const cell = (s: unknown) => String(s).replace(/\|/g, '\\|');
  lines.splice(sep + 1, 0, ...preset.rows.map((r) => `| ${cell(r[0])} | ${cell(r[1])} | ${cell(r[2] ?? '')} |`));
  if (todo >= 0) {
    lines[todo] = `Started from the ${preset.label} preset (\`pixelriver feel init --preset ${preset.id}\`): genre start values, not the owner's. TODO(pixelriver): agree each row with the owner (keep, change or drop it, in their words in Why), rename events to the ones the game emits, and add the outcomes this game adds. \`pixelriver scenario run\` measures every row; \`pixelriver feel check\` shows pass, miss or unmeasured.`;
  }
  return lines.join(eol);
}
