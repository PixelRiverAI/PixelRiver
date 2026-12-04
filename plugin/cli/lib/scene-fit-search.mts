// The search half of `pixelriver scene fit` (scene-fit.mts), with no browser and no files: the fit configuration's
// strict schema and its limits, the numeric lattices, the capture plan, the noise thresholds and the deterministic
// coordinate descent over at most four editor knobs. Every rule here is checked on known objectives
// (scene-fit-search.test.mts); the scores come from the caller's evaluate().
import { isRecord } from './guards.mts';
import { CliError } from './output.mts';
import { isSceneId } from './scene-store.mts';
import { KNOB_ID_RE } from './scene-variants.mts';

/** The configuration's schema version. */
export const FIT_SCHEMA_VERSION = 1;

/**
 * Every limit of a fit in one place. knobs, choices (values of a discrete knob), lattice (values of a numeric knob),
 * training and validation (scenes) bound the configuration; candidates, captures, seconds and passes bound a run and
 * are the most `limits` may ask for; ticks bounds `ticks` (as scene variants' --ticks); weight a training scene's
 * weight; points minimumGain and maxRegionDrop (closeness points, 0-100); text a discrete text value's length.
 */
export const FIT_LIMITS = Object.freeze({
  knobs: 4, choices: 16, lattice: 1001, training: 4, validation: 4,
  candidates: 128, captures: 1024, seconds: 600, passes: 8, ticks: 600, weight: 100, points: 100, text: 200,
});
/** A run's limits and acceptance when the configuration leaves them out. */
export const FIT_DEFAULTS = Object.freeze({ maxCandidates: 64, maxCaptures: 256, maxSeconds: 300, maxPasses: 4, minimumGain: 1, maxRegionDrop: 1 });

/**
 * Captures a run spends besides the candidates: per training scene its baseline (the base, the base again and a third
 * base shot, reserved even when the first two match) and its final two (the winner measured again, the restored frame);
 * per validation scene its base, again, third, the winner and the restored frame. Each scene also spends the recipe's
 * own screenshots up to its shot when it loads.
 */
export const BASELINE_SHOTS = 3;
export const FINAL_SHOTS = 2;
export const VALIDATION_SHOTS = 5;

export type FitScalar = number | boolean | string;
/** A numeric knob: its lattice min + k * step, every value of it in `values` (the last is max itself). */
export type FitRange = { id: string; kind: 'range'; min: number; max: number; step: number; values: number[] };
/** A discrete knob: its values in the order they are tried. */
export type FitChoices = { id: string; kind: 'choices'; values: FitScalar[] };
export type FitKnob = FitRange | FitChoices;
/** A fit configuration as parseFitConfig proves it, with the defaults filled in. */
export type FitConfig = {
  schemaVersion: 1;
  scene: string;
  knobs: FitKnob[];
  training: Array<{ scene: string; weight: number }>;
  validation: Array<{ scene: string }>;
  limits: { maxCandidates: number; maxCaptures: number; maxSeconds: number; maxPasses: number };
  acceptance: { minimumGain: number; maxRegionDrop: number };
  saveFile: string | null;
  ticks: number | null;
};

/** A key path segment that would reach an object's prototype when set: never a knob id a fit takes or a proposal writes. */
export const UNSAFE_SEGMENT = /(?:^|\.)(?:__proto__|constructor|prototype)(?:\.|$)/;

const TOP_KEYS = ['schemaVersion', 'scene', 'knobs', 'training', 'validation', 'limits', 'acceptance', 'saveFile', 'ticks'];
const show = (v: unknown) => (v === undefined ? 'nothing' : JSON.stringify(v)?.slice(0, 60) ?? String(v));
const configError = (problems: string[]) => new CliError(`the fit configuration is not valid:\n${problems.slice(0, 20).map((p) => `  ${p}`).join('\n')}${problems.length > 20 ? `\n  … and ${problems.length - 20} more` : ''}`, 1, { error: { code: 'fit-config', problems } });

/** The decimals a number is written with (0.05 → 2, 1e-7 → 7), at most 12. */
function decimalsOf(x: number) {
  const s = String(x);
  const e = /e-(\d+)$/i.exec(s);
  const mantissa = e ? s.slice(0, e.index) : s;
  const dot = mantissa.indexOf('.');
  return Math.min(12, (dot < 0 ? 0 : mantissa.length - dot - 1) + (e ? Number(e[1]) : 0));
}

/**
 * A numeric knob's lattice: value k is min + k * step, rounded to the decimals min and step are written with (no drift
 * from adding the step again and again: 0.6 + 3 * 0.05 is 0.75, not 0.7500000000000001); the last is max itself.
 */
export function latticeValues(min: number, step: number, count: number, max: number) {
  const dec = Math.max(decimalsOf(min), decimalsOf(step));
  return Array.from({ length: count }, (_, k) => (k === count - 1 ? max : Number((min + k * step).toFixed(dec))));
}

/**
 * The configuration, checked strictly (unknown fields, types, counts, limits, the lattices), with every problem named by
 * its place ("knobs[1].step: …"); throws a CliError (code fit-config) listing them. The save file's path and the scenes
 * themselves are checked against the game by scene-fit.mts readFitConfig.
 */
export function parseFitConfig(raw: unknown): FitConfig {
  const problems: string[] = [];
  const bad = (at: string, msg: string) => {
    problems.push(`${at}: ${msg}`);
  };
  if (!isRecord(raw)) throw configError(['the file must hold one JSON object']);
  const only = (obj: Record<string, unknown>, at: string, keys: string[]) => {
    for (const k of Object.keys(obj)) if (!keys.includes(k)) bad(at ? `${at}.${k}` : k, `unknown field (allowed: ${keys.join(', ')})`);
  };
  const whole = (v: unknown, at: string, lo: number, hi: number, def: number) => {
    if (v === undefined) return def;
    if (!Number.isInteger(v) || (v as number) < lo || (v as number) > hi) {
      bad(at, `must be a whole number from ${lo} to ${hi} (got ${show(v)})`);
      return def;
    }
    return v as number;
  };
  const points = (v: unknown, at: string, def: number) => {
    if (v === undefined) return def;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > FIT_LIMITS.points) {
      bad(at, `must be a number of closeness points from 0 to ${FIT_LIMITS.points} (got ${show(v)})`);
      return def;
    }
    return v;
  };
  const sceneOf = (v: unknown, at: string) => {
    if (typeof v === 'string' && isSceneId(v)) return v;
    bad(at, `must be a scene id (a slug such as opening; got ${show(v)})`);
    return null;
  };
  only(raw, '', TOP_KEYS);
  if (raw.schemaVersion !== FIT_SCHEMA_VERSION) bad('schemaVersion', `must be ${FIT_SCHEMA_VERSION} (got ${show(raw.schemaVersion)})`);
  const scene = sceneOf(raw.scene, 'scene') ?? '';

  const knobs: FitKnob[] = [];
  if (!Array.isArray(raw.knobs) || raw.knobs.length < 1 || raw.knobs.length > FIT_LIMITS.knobs) {
    bad('knobs', `must list 1 to ${FIT_LIMITS.knobs} knobs (got ${Array.isArray(raw.knobs) ? raw.knobs.length : show(raw.knobs)})`);
  } else {
    const seen = new Map<string, number>();
    raw.knobs.forEach((k: unknown, i: number) => {
      const at = `knobs[${i}]`;
      if (!isRecord(k)) {
        bad(at, 'must be an object: { "id", "min", "max", "step" } or { "id", "values" }');
        return;
      }
      only(k, at, ['id', 'min', 'max', 'step', 'values']);
      const id = typeof k.id === 'string' && KNOB_ID_RE.test(k.id) && !UNSAFE_SEGMENT.test(k.id) ? k.id : null;
      if (!id) bad(`${at}.id`, `must be a knob id as the editor names it, "set.path" (got ${show(k.id)})`);
      else if (seen.has(id)) bad(`${at}.id`, `${id} is also knobs[${seen.get(id)}]`);
      else seen.set(id, i);
      const ranged = ['min', 'max', 'step'].some((f) => k[f] !== undefined);
      if (ranged && k.values !== undefined) {
        bad(at, 'gives both a range (min, max, step) and values: give one');
        return;
      }
      if (ranged) {
        const num = (f: string) => {
          const v = k[f];
          if (typeof v === 'number' && Number.isFinite(v)) return v;
          bad(`${at}.${f}`, `must be a finite number (got ${show(v)})`);
          return null;
        };
        const min = num('min');
        const max = num('max');
        const step = num('step');
        if (min === null || max === null || step === null) return;
        if (step <= 0) return bad(`${at}.step`, `must be above 0 (got ${step})`);
        if (max <= min) return bad(`${at}.max`, `must be above min ${min} (got ${max})`);
        const span = (max - min) / step;
        const k1 = Math.round(span);
        if (k1 + 1 > FIT_LIMITS.lattice) return bad(at, `${k1 + 1} lattice values from ${min} to ${max} by ${step}, at most ${FIT_LIMITS.lattice}: raise step or narrow the range`);
        const tol = 1e-9 * Math.max(1, Math.abs(min), Math.abs(max));
        if (Math.abs(min + k1 * step - max) > tol) {
          const dec = Math.max(decimalsOf(min), decimalsOf(step));
          const near = (k: number) => Number((min + k * step).toFixed(dec));
          return bad(`${at}.max`, `${max} is not on the lattice min + k * step: the nearest values are ${near(Math.floor(span))} and ${near(Math.ceil(span))}`);
        }
        if (id) knobs.push({ id, kind: 'range', min, max, step, values: latticeValues(min, step, k1 + 1, max) });
        return;
      }
      if (!Array.isArray(k.values) || k.values.length < 1 || k.values.length > FIT_LIMITS.choices) {
        bad(`${at}.values`, `must list 1 to ${FIT_LIMITS.choices} values (or give min, max and step for a numeric range)`);
        return;
      }
      const keys = new Map<string, number>();
      const values: FitScalar[] = [];
      k.values.forEach((v: unknown, j: number) => {
        const vat = `${at}.values[${j}]`;
        if (!(typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length > 0 && v.length <= FIT_LIMITS.text))) {
          return bad(vat, `must be a finite number, true or false, or text of 1-${FIT_LIMITS.text} characters (got ${show(v)})`);
        }
        const key = JSON.stringify(v);
        if (keys.has(key)) return bad(vat, `${show(v)} is also values[${keys.get(key)}]`);
        keys.set(key, j);
        values.push(v);
      });
      if (id && values.length === k.values.length) knobs.push({ id, kind: 'choices', values });
    });
  }

  const training: FitConfig['training'] = [];
  const validation: FitConfig['validation'] = [];
  const roles = new Map<string, string>();
  if (!Array.isArray(raw.training) || raw.training.length < 1 || raw.training.length > FIT_LIMITS.training) {
    bad('training', `must list 1 to ${FIT_LIMITS.training} scenes (got ${Array.isArray(raw.training) ? raw.training.length : show(raw.training)})`);
  } else {
    raw.training.forEach((t: unknown, i: number) => {
      const at = `training[${i}]`;
      if (!isRecord(t)) return bad(at, 'must be an object: { "scene", "weight" }');
      only(t, at, ['scene', 'weight']);
      const s = sceneOf(t.scene, `${at}.scene`);
      let weight = 1;
      if (t.weight !== undefined) {
        if (typeof t.weight !== 'number' || !Number.isFinite(t.weight) || t.weight <= 0 || t.weight > FIT_LIMITS.weight) bad(`${at}.weight`, `must be a number above 0, at most ${FIT_LIMITS.weight} (got ${show(t.weight)})`);
        else weight = t.weight;
      }
      if (!s) return;
      if (roles.has(s)) return bad(`${at}.scene`, `${s} is also ${roles.get(s)}`);
      roles.set(s, at);
      training.push({ scene: s, weight });
    });
  }
  if (raw.validation !== undefined) {
    if (!Array.isArray(raw.validation) || raw.validation.length > FIT_LIMITS.validation) {
      bad('validation', `must list 0 to ${FIT_LIMITS.validation} scenes (got ${Array.isArray(raw.validation) ? raw.validation.length : show(raw.validation)})`);
    } else {
      raw.validation.forEach((v: unknown, i: number) => {
        const at = `validation[${i}]`;
        if (!isRecord(v)) return bad(at, 'must be an object: { "scene" }');
        only(v, at, ['scene']);
        const s = sceneOf(v.scene, `${at}.scene`);
        if (!s) return;
        const prior = roles.get(s);
        if (prior) return bad(`${at}.scene`, `${s} is also ${prior}${prior.startsWith('training') ? ': one capture cannot both train and validate' : ''}`);
        roles.set(s, at);
        validation.push({ scene: s });
      });
    }
  }

  const limits: FitConfig['limits'] = { maxCandidates: FIT_DEFAULTS.maxCandidates, maxCaptures: FIT_DEFAULTS.maxCaptures, maxSeconds: FIT_DEFAULTS.maxSeconds, maxPasses: FIT_DEFAULTS.maxPasses };
  if (raw.limits !== undefined) {
    if (!isRecord(raw.limits)) bad('limits', 'must be an object: { "maxCandidates", "maxCaptures", "maxSeconds", "maxPasses" }');
    else {
      only(raw.limits, 'limits', ['maxCandidates', 'maxCaptures', 'maxSeconds', 'maxPasses']);
      limits.maxCandidates = whole(raw.limits.maxCandidates, 'limits.maxCandidates', 1, FIT_LIMITS.candidates, FIT_DEFAULTS.maxCandidates);
      limits.maxCaptures = whole(raw.limits.maxCaptures, 'limits.maxCaptures', 1, FIT_LIMITS.captures, FIT_DEFAULTS.maxCaptures);
      limits.maxSeconds = whole(raw.limits.maxSeconds, 'limits.maxSeconds', 1, FIT_LIMITS.seconds, FIT_DEFAULTS.maxSeconds);
      limits.maxPasses = whole(raw.limits.maxPasses, 'limits.maxPasses', 1, FIT_LIMITS.passes, FIT_DEFAULTS.maxPasses);
    }
  }
  const acceptance: FitConfig['acceptance'] = { minimumGain: FIT_DEFAULTS.minimumGain, maxRegionDrop: FIT_DEFAULTS.maxRegionDrop };
  if (raw.acceptance !== undefined) {
    if (!isRecord(raw.acceptance)) bad('acceptance', 'must be an object: { "minimumGain", "maxRegionDrop" }');
    else {
      only(raw.acceptance, 'acceptance', ['minimumGain', 'maxRegionDrop']);
      acceptance.minimumGain = points(raw.acceptance.minimumGain, 'acceptance.minimumGain', FIT_DEFAULTS.minimumGain);
      acceptance.maxRegionDrop = points(raw.acceptance.maxRegionDrop, 'acceptance.maxRegionDrop', FIT_DEFAULTS.maxRegionDrop);
    }
  }
  let saveFile: string | null = null;
  if (raw.saveFile !== undefined && raw.saveFile !== null) {
    if (typeof raw.saveFile !== 'string' || !raw.saveFile) bad('saveFile', `must be the project-relative path of the knobs' JSON file sink, e.g. src/tuning.json (got ${show(raw.saveFile)})`);
    else saveFile = raw.saveFile;
  }
  let ticks: number | null = null;
  if (raw.ticks !== undefined && raw.ticks !== null) ticks = whole(raw.ticks, 'ticks', 0, FIT_LIMITS.ticks, 0);
  if (problems.length) throw configError(problems);
  return { schemaVersion: FIT_SCHEMA_VERSION, scene, knobs, training, validation, limits, acceptance, saveFile, ticks };
}

/**
 * The captures a run spends besides its candidates (`reserve` stays free through the search for the final checks), and
 * the fewest a run needs: the baselines, one candidate and the reserve. `trainingShots` and `validationShots`: the
 * screenshots each scene's recipe takes up to and with its shot.
 */
export function capturePlan(trainingShots: number[], validationShots: number[]) {
  const baseline = trainingShots.reduce((s, n) => s + n + BASELINE_SHOTS, 0);
  const reserve = trainingShots.length * FINAL_SHOTS + validationShots.reduce((s, n) => s + n + VALIDATION_SHOTS, 0);
  return { baseline, perCandidate: trainingShots.length, reserve, minimum: baseline + trainingShots.length + reserve };
}

/** A capture's scores on its scene: each region's closeness (null outside the capture) and their mean (scoreCapture's). */
export type FitScore = { overall: number; regions: Array<{ name: string; closeness: number | null }> };

const r1 = (v: number) => Math.round(v * 10) / 10;

/**
 * How far the scores of the same frame move: per region, the largest closeness change between the base and a repeat of
 * it, and the same for the mean. Zero with no repeat.
 */
export function scoreNoise(base: FitScore, repeats: FitScore[]) {
  const regions: Record<string, number> = {};
  for (const [i, r] of base.regions.entries()) {
    let most = 0;
    for (const s of repeats) {
      const c = s.regions[i]?.closeness;
      if (r.closeness !== null && c != null) most = Math.max(most, Math.abs(r.closeness - c));
    }
    regions[r.name] = r1(most);
  }
  return { regions, overall: r1(Math.max(0, ...repeats.map((s) => Math.abs(s.overall - base.overall)))) };
}

/** A region's allowed drop in closeness points: the configured one or its measured noise, whichever is larger. */
export const allowedDrops = (noise: Record<string, number>, maxRegionDrop: number) => Object.fromEntries(Object.entries(noise).map(([name, n]) => [name, Math.max(maxRegionDrop, n)]));

/**
 * The regions of `cand` that dropped more than allowed below the original baseline's (regions outside either capture are
 * not compared).
 */
export function regionDrops(baseline: FitScore, cand: FitScore, allowed: Record<string, number>) {
  const out: Array<{ region: string; baseline: number; candidate: number; drop: number; allowed: number }> = [];
  for (const [i, r] of baseline.regions.entries()) {
    const c = cand.regions[i]?.closeness;
    if (r.closeness === null || c == null) continue;
    const drop = r1(r.closeness - c);
    const limit = allowed[r.name] ?? 0;
    if (drop > limit) out.push({ region: r.name, baseline: r.closeness, candidate: c, drop, allowed: limit });
  }
  return out;
}

/** The weighted mean of the scenes' scores, to one decimal. */
export const weightedScore = (scores: number[], weights: number[]) => {
  const total = weights.reduce((s, w) => s + w, 0);
  return r1(scores.reduce((s, v, i) => s + v * weights[i], 0) / total);
};

/**
 * The thresholds of a run from the training scenes' noise: each region's allowed drop, the aggregate noise (the weighted
 * mean of the scenes' noise, the most a weighted mean of single captures moves) and the gain a candidate needs over the
 * incumbent: at least max(minimumGain, the aggregate noise, 1) and above the aggregate noise.
 */
export function fitThresholds(noise: Array<ReturnType<typeof scoreNoise>>, weights: number[], acceptance: FitConfig['acceptance']) {
  const aggregate = weightedScore(noise.map((n) => n.overall), weights);
  return { allowed: noise.map((n) => allowedDrops(n.regions, acceptance.maxRegionDrop)), aggregateNoise: aggregate, requiredGain: Math.max(acceptance.minimumGain, aggregate, 1) };
}

/** Is a gain over the incumbent enough: at least the required gain and above the noise. */
export const gainEnough = (gain: number, required: number, noise: number) => gain >= required && gain > noise;

/**
 * Why a search stopped: precision (a pass at every numeric knob's finest step found nothing better), plateau (a full pass
 * of an all-discrete search found nothing better), exhausted (every combination was measured), pass-limit
 * (limits.maxPasses), candidate-budget, capture-budget, deadline (limits.maxSeconds) or cancelled.
 */
export type FitStop = 'precision' | 'plateau' | 'exhausted' | 'pass-limit' | 'candidate-budget' | 'capture-budget' | 'deadline' | 'cancelled';
/** What evaluate() says of a candidate: whether it may become the incumbent, its score, and why not. */
export type FitEval = { eligible: boolean; score: number | null; status: string };
/** One step of the search: a candidate measured (n), or one whose values were already measured (cached: that n). */
export type FitTrail<E> = { pass: number; knob: string; values: Record<string, unknown>; n?: number; cached?: number; result?: E; gain?: number | null; accepted?: boolean };

const sameValue = (a: unknown, b: unknown) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)) : a === b);

/** The index of `v` in a knob's values, or null. */
const indexOf = (k: FitKnob, v: unknown) => {
  const i = k.values.findIndex((x) => sameValue(x, v));
  return i < 0 ? null : i;
};

/** The lattice index nearest a number (the lower on a tie); 0 for anything else. */
const nearest = (k: FitRange, v: unknown) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0;
  let best = 0;
  for (let i = 1; i < k.values.length; i++) if (Math.abs(k.values[i] - v) < Math.abs(k.values[best] - v)) best = i;
  return best;
};

/** The first pass's positions on a lattice of n values: five evenly spaced, the ends among them. */
const coarse = (n: number) => [...new Set([0, 1, 2, 3, 4].map((i) => Math.round((i * (n - 1)) / 4)))];

/**
 * The deterministic coordinate descent. Starting at `start` (the game's own values, scored `startScore`), each pass goes
 * through the knobs in configuration order, the others held at the incumbent: a numeric knob first tries five evenly
 * spaced lattice points (the ends among them, and the lattice point nearest an off-lattice start), then in each later
 * pass the incumbent's point plus and minus a radius that halves every pass down to one step, also after a pass found
 * nothing; a discrete knob tries its values in order. A candidate whose values were measured before is not measured
 * again. A candidate becomes the incumbent (the point the next steps search around) only when evaluate() calls it
 * eligible and it beats the incumbent by gainEnough. `budget()` is asked before every new measurement and stops the
 * search with its reason. Ends after a pass at the finest radius that found nothing better, when every combination is
 * measured, or at maxPasses. The winner (`best`) is the best eligible candidate measured, when it beats the start by
 * gainEnough: a candidate measured after the incumbent moved, better than it by less than the threshold, still wins
 * (ties go to the incumbent, then to the earlier candidate); else the start (n null).
 */
export async function searchFit<E extends FitEval>({ knobs, start, startScore, requiredGain, noise, maxPasses, budget, evaluate }: {
  knobs: FitKnob[]; start: Record<string, unknown>; startScore: number; requiredGain: number; noise: number; maxPasses: number;
  budget: () => FitStop | null; evaluate: (values: Record<string, unknown>, meta: { n: number; pass: number; knob: string }) => Promise<E>;
}) {
  const keyOf = (values: Record<string, unknown>) => JSON.stringify(knobs.map((k) => values[k.id]));
  const states = knobs.map((k) => ({ k, radius: k.kind === 'range' ? Math.max(1, Math.ceil((k.values.length - 1) / 4)) : 1 }));
  let best: { values: Record<string, unknown>; score: number; n: number | null } = { values: { ...start }, score: startScore, n: null };
  const cache = new Map<string, number>([[keyOf(start), 0]]);
  const onGrid = (values: Record<string, unknown>) => knobs.every((k) => indexOf(k, values[k.id]) !== null);
  const gridSize = knobs.reduce((s, k) => s * k.values.length, 1);
  let gridMeasured = onGrid(start) ? 1 : 0;
  const trail: Array<FitTrail<E>> = [];
  let n = 0;
  let pass = 0;
  let stop: FitStop | null = null;
  /** The best eligible candidate measured so far (the incumbent on a tie, else the earlier one). */
  let top: { values: Record<string, unknown>; score: number; n: number } | null = null;
  outer: for (;;) {
    if (pass >= maxPasses) {
      stop = 'pass-limit';
      break;
    }
    pass += 1;
    let improved = false;
    for (const s of states) {
      const k = s.k;
      const at = indexOf(k, best.values[k.id]);
      let positions: number[];
      if (k.kind === 'choices') positions = k.values.map((_, i) => i);
      else {
        const c = at ?? nearest(k, best.values[k.id]);
        positions = pass === 1 ? coarse(k.values.length) : [c - s.radius, c + s.radius].filter((i) => i >= 0 && i < k.values.length);
        if (at === null) positions = [...new Set([...positions, c])].sort((a, b) => a - b);
      }
      for (const pos of positions) {
        const values = { ...best.values, [k.id]: k.values[pos] };
        const key = keyOf(values);
        const seen = cache.get(key);
        if (seen !== undefined) {
          trail.push({ pass, knob: k.id, values, cached: seen });
          continue;
        }
        const why = budget();
        if (why) {
          stop = why;
          break outer;
        }
        n += 1;
        cache.set(key, n);
        if (onGrid(values)) gridMeasured += 1;
        const result = await evaluate(values, { n, pass, knob: k.id });
        const gain = result.score === null ? null : Math.round((result.score - best.score) * 10) / 10;
        const accepted = result.eligible && gain !== null && gainEnough(gain, requiredGain, noise);
        trail.push({ pass, knob: k.id, values, n, result, gain, accepted });
        if (accepted) {
          // checked just above: an accepted result has a score
          best = { values, score: result.score!, n };
          improved = true;
        }
        if (result.eligible && result.score !== null && (!top || result.score > top.score)) top = { values, score: result.score, n };
      }
    }
    const finest = states.every((s) => s.k.kind === 'choices' || s.radius <= 1);
    if (gridMeasured >= gridSize) {
      stop = 'exhausted';
      break;
    }
    if (!improved && finest) {
      stop = states.some((s) => s.k.kind === 'range') ? 'precision' : 'plateau';
      break;
    }
    for (const s of states) if (s.k.kind === 'range') s.radius = Math.max(1, Math.ceil(s.radius / 2));
  }
  const winner = top && gainEnough(Math.round((top.score - startScore) * 10) / 10, requiredGain, noise) && top.score > best.score ? top : best;
  return { best: winner, stop, passes: pass, measured: n, trail };
}
