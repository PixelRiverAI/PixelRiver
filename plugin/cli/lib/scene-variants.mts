// `pixelriver scene variants <scene> --knob <set.path>=<v1>,<v2>[,...] [--knob ...] [--max <n>] [--gpu]`: tuning variants of
// a scene rendered in ONE page load at the scene's shot, scored against its lead with the region numbers and closeness
// of `pixelriver scene regions` (scene-store.mts measureScene), and ranked overall and per named region.
//
// The scene's recipe (scenes.json capture: { script, shot }) runs through kit-driver runScript with its `at` hook: at
// the shot the clock is paused (runScript pauses it at load; a script that resumed it is paused again) and the seed is
// the script's, so every variant is the same frame of the same game. There the playtest editor's knobs
// (__playtest.editor: describe, batch(setKnob), resetKnobs, plugin/kit/editor-core.js) set each variant, the frame is
// repainted (invalidate, twice: a material that compiles on its first render shows on the second) and shot, and the
// knobs go back to base. A knob that is not whilePaused needs game time to show: then every shot, the base included,
// is restore(snapshot) + the same --ticks (default 1), so all of them run the same game time.
//
// The no-op detector (a shader string-replace that missed its marker, a patch that needed a second
// render, a param a closure rewrote every frame): the base is shot twice before any change; where the two differ is
// the noise mask (a third base shot, taken only then, measures how far the noise reaches outside it). A variant whose
// steady pixels (outside the mask) did not change, by share or by mean (a small grade everywhere is a change), and
// whose noisy pixels moved no more than the noise moves them, is "no visible change at this framing" and is not
// ranked (unless its values are the base's own); one that matches an earlier variant is that variant's duplicate; a
// knob whose every pair of frames differing only in it (the base among them) match is named. A base shot after the
// variants checks that the knobs went back.
//
// Writes .pixelriver/scene/<scene>/variants/<stamp>/: the shots (<shot>.png is the base), crops/<variant>/ (measureScene's
// crop pairs), sheet.png (one row per region: lead | base | each variant with its closeness) and variants.json.
//
// A run takes its turn at the game's browser (browser-run.mts takeBrowserTurn), as its --hide and --bisect passes do
// (scene-hide.mts): it waits while the scenario gate or another browser run of the game runs, then records itself from
// the build until its browser closes, so neither run's shots are the other's stalls.
import { targetArtDir } from './game-targets.mts';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { editingHelpers, helpersEditing } from './editing-helpers.mts';
import { editingText } from './tracks.mts';
import { checkKitTarget, NO_KIT_STATIC_NOTE, resolveKitTarget, runScript, runStep, servesFiles, startLimit } from './kit-driver.mts';
import { CliError, count as countOf, escapeLine } from './output.mts';
import { toPosix } from './paths.mts';
import { probeRenderer } from './page-watch.mts';
import { launchWebgl } from './playtest.mts';
import { decodePng, encodePng } from './png.mts';
import { PLAYWRIGHT_INSTALL_STEPS, resolvePlaywright } from './resolve-playwright.mts';
import { parseJsonText, parseScript, SpecError } from './scenario-spec.mts';
import { SCENE_DIR, measureScene, rendererInfo, sceneTarget } from './scene-store.mts';
import { stageKitRefusal } from './kit-copy.mts';
import { composeGrid } from './sheet.mts';
import { errorMessage, field } from './guards.mts';
import { takeBrowserTurn } from './browser-run.mts';
import type { BrowserWaitSeams } from './browser-run.mts';
import { GATE_RUN_ENV } from './gate-run.mts';
import type { Page } from 'playwright';
import { pageApply, pageKitCall } from './scene-variants.page.mjs';

/** Variants per run unless --max says otherwise, and the most --max allows (one page load, one shot each). */
export const DEFAULT_MAX_VARIANTS = 6;
export const MAX_VARIANTS = 16;
/** Knobs per run and values per knob. */
export const MAX_KNOBS = 4;
export const MAX_VALUES = 8;
/** A pixel counts as changed when a channel moves more than this (0-255): below it is dither and rounding. */
export const PIXEL_NOISE = 3;
/** Steady pixels (a share of the frame, outside where the base moves on its own) that may change in the same frame. */
export const SAME_SHARE = 0.0001;
/**
 * The mean change (levels, 0-255) of the steady pixels the same frame may show: above it a small change everywhere is
 * an effect (a grade from exposure 1.00 to 1.03 moves a mid-grey 3 levels, under PIXEL_NOISE at every pixel).
 */
export const SAME_MEAN = 1;
/** The most --ticks a variants run takes. */
export const MAX_TICKS = 600;
const EVAL_TIMEOUT_MS = 15_000;
export const KNOB_ID_RE = /^[A-Za-z_$][\w$-]*(?:\.[A-Za-z_$0-9][\w$-]*)+$/;

const fail = (message: string, code: string, fix?: string) => new CliError(message, 1, { error: { code, ...(fix ? { fix } : {}) } });
const show = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ------------------------------------------------------------------------------------------------------ parsing

/** Split a value list at the commas outside brackets, braces and quotes ("[1,2],[3,4]" is two values). */
export function splitValues(text: string) {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let cur = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      cur += c;
      if (c === '\\' && i + 1 < text.length) cur += text[++i];
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === '[' || c === '{') depth += 1;
    else if (c === ']' || c === '}') depth = Math.max(0, depth - 1);
    else if (c === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += c;
  }
  out.push(cur.trim());
  return out;
}

/** A value as given: JSON when it is valid JSON (0.92, true, [1,2], "text"), else the text itself (#a8b1ba). */
export function parseKnobValue(raw: unknown) {
  const s = String(raw).trim();
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}

/**
 * One --knob spec: `<set.path>=<v1>,<v2>[,...]` (a knob id as `pixelriver playtest` editors name them: "look.falls.foam").
 */
export function parseKnobSpec(spec: unknown): { id: string; values: any[] } {
  const text = String(spec ?? '').trim();
  const eq = text.indexOf('=');
  const id = eq > 0 ? text.slice(0, eq).trim() : '';
  if (!KNOB_ID_RE.test(id)) throw fail(`--knob takes <set.path>=<v1>,<v2>,… with the knob's id as the editor names it (got "${text.slice(0, 80)}"), e.g. --knob "look.falls.foam=#b4bdc6,#a8b1ba" (quoted: a shell reads # or a space itself)`, 'variants-knob');
  const parts = splitValues(text.slice(eq + 1));
  if (parts.some((p) => p === '')) throw fail(`--knob ${id}: an empty value (two commas, or a comma at the end)`, 'variants-knob');
  if (parts.length > MAX_VALUES) throw fail(`--knob ${id}: ${parts.length} values, at most ${MAX_VALUES}`, 'variants-knob');
  const values = parts.map(parseKnobValue);
  const seen = new Set();
  for (const v of values) {
    const k = JSON.stringify(v);
    if (seen.has(k)) throw fail(`--knob ${id}: ${show(v)} is given twice`, 'variants-knob');
    seen.add(k);
  }
  return { id, values };
}

/**
 * The variants of a set of knob sweeps: every combination (the first knob changes slowest), named v1, v2, …
 * Refused past `max`, never cut silently.
 */
export function variantsOf(knobs: Array<{ id: string; values: any[] }>, { max = DEFAULT_MAX_VARIANTS }: { max?: number } = {}): Array<{ name: string; knobs: Record<string, any> }> {
  if (!knobs.length) throw fail('name at least one knob: --knob <set.path>=<v1>,<v2>', 'variants-knob');
  if (knobs.length > MAX_KNOBS) throw fail(`${knobs.length} knobs, at most ${MAX_KNOBS} per run`, 'variants-knob');
  const ids = knobs.map((k) => k.id);
  const twice = ids.find((id, i) => ids.indexOf(id) !== i);
  if (twice) throw fail(`--knob ${twice} is given twice: put all its values in one --knob`, 'variants-knob');
  const count = knobs.reduce((n, k) => n * k.values.length, 1);
  if (count > max) {
    throw fail(`${knobs.map((k) => k.values.length).join(' x ')} = ${count} variants, more than --max ${max}: drop values, or raise --max (up to ${MAX_VARIANTS}; one shot each, in one page load)`, 'variants-max');
  }
  let combos = [{}];
  for (const k of knobs) combos = combos.flatMap((c) => k.values.map((v) => ({ ...c, [k.id]: v })));
  return combos.map((c, i) => ({ name: `v${i + 1}`, knobs: c }));
}

/** "look.falls.foam=#a8b1ba, look.falls.opacity=0.92" */
export const knobsText = (knobs: Record<string, unknown>, sep = ', ') => Object.entries(knobs).map(([id, v]) => `${id}=${show(v)}`).join(sep);

// ------------------------------------------------------------------------------------------------ in the page

/** A knob as pageDescribe reads it from the game's editor. */
type PageKnob = { id: string; type: unknown; value: unknown; base: unknown; whilePaused: boolean; onChange: boolean; readOnly: boolean };

/** What pageDescribe finds in the page: no kit, a kit with no editor, or the editor's knobs. */
type PageDescription = { kit: false } | { kit: true; editor: false } | { kit: true; editor: true; knobs: PageKnob[]; refresh: boolean; paused: boolean | null; page: string | undefined };

/** One shot of a variants run: the base, a base repeat, or a variant with the knobs it set. */
type Shot = { name: string; role: string; file?: unknown; variant?: ReturnType<typeof variantsOf>[number]; error?: string; set?: Record<string, unknown>; warnings?: unknown[] };

/** The editor's knobs (id, type, value, base, whilePaused) and whether the clock is paused. Self-contained. */
const pageDescribe = function pageDescribe() {
  const k = window.__playtest;
  if (!k) return { kit: false };
  const e = k.editor;
  if (!e || typeof e.describe !== 'function' || typeof e.setKnob !== 'function') return { kit: true, editor: false };
  const d = e.describe();
  const knobs = [];
  for (const set of d.knobSets || []) for (const kn of set.knobs || []) knobs.push({ id: kn.id, type: kn.type, value: kn.value, base: kn.base, whilePaused: kn.whilePaused !== false, onChange: Boolean(kn.onChange), readOnly: Boolean(kn.readOnly) });
  let paused = null;
  try {
    paused = typeof e.paused === 'function' ? Boolean(e.paused()) : null;
  } catch {
    paused = null;
  }
  window.__pixelriverVariantsPage = window.__pixelriverVariantsPage || Math.random().toString(36).slice(2);
  return { kit: true, editor: true, knobs, refresh: Boolean(d.refresh), paused, page: window.__pixelriverVariantsPage };
} satisfies () => PageDescription;

/** Put knobs back to their value at load. */
const pageReset = function pageReset(bases) {
  const k = window.__playtest;
  if (!k || !k.editor) return { ok: false, lost: true };
  const e = k.editor;
  const ids = Object.keys(bases);
  const r = typeof e.resetKnobs === 'function' ? e.resetKnobs(ids, 'base') : { ok: true, reset: ids.map((id) => e.setKnob(id, bases[id])).filter((x) => x && x.ok).map((x) => x.id) };
  if (typeof k.invalidate === 'function') k.invalidate();
  return r;
} satisfies (bases: Record<string, unknown>) => unknown;

/**
 * Two animation frames, a paint mark, two more: a material that compiles on its first render shows by the second.
 * Self-contained; resolves to the variants run's page marker (null on a page it did not mark).
 */
export function pageRepaint() {
  const two = () => new Promise<void>((res) => requestAnimationFrame(() => requestAnimationFrame(() => res())));
  return two().then(() => {
    // an older kit has no invalidate(): it repainted on the change itself (the editor's paint) or every frame
    try {
      const k = window.__playtest;
      if (k && typeof k.invalidate === 'function') k.invalidate();
    } catch {
      // the next frames paint anyway
    }
    return two();
  }).then(() => window.__pixelriverVariantsPage || null);
}

/** `page.evaluate(fn, arg)`, refused after EVAL_TIMEOUT_MS with what it was doing. */
export function evalIn<R, Arg>(page: Page, fn: Parameters<typeof page.evaluate<R, Arg>>[0], arg: Arg, what: string): Promise<R> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    page.evaluate(fn, arg),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what} timed out after ${EVAL_TIMEOUT_MS / 1000} s`)), EVAL_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Two shot files with the same bytes (the same pixels); false when one cannot be read. */
function sameBytes(a: string, b: string) {
  try {
    return readFileSync(a).equals(readFileSync(b));
  } catch {
    return false;
  }
}

async function kitCall(page: Page, method: string, args: unknown[], what: string) {
  return evalIn(page, pageKitCall, { m: method, a: args }, what);
}

/** What runScript's `at` hook hands onShot: the live page, the run's ctx, the shot's step and file, the steps so far. */
type AtShot = Parameters<NonNullable<Parameters<typeof runScript>[3]['at']>['onShot']>[0];

/**
 * The `at` hook's work at the shot: check the knob ids against the editor, then shoot the base again (noise), every
 * variant (set, repaint, shoot, reset) and the base once more (the knobs went back). Each shot goes through runStep's
 * screenshot, so it keeps the script's settle, timeout and file rules. Never throws: a refusal or a failure is in the
 * result.
 */
export async function shootVariants({ page, ctx, step, file }: AtShot, { variants, ticks = null }: { variants: Array<{ name: string; knobs: Record<string, any> }>; ticks: number | null }) {
  const notes: string[] = [];
  const shots: Shot[] = [{ name: 'base', role: 'base', file }];
  const d = await evalIn(page, pageDescribe, null, 'reading the knobs');
  if (!d.kit) return { refused: 'no-kit', shots, notes };
  if (!d.editor) return { refused: 'no-editor', shots, notes };
  const known = new Map(d.knobs.map((k) => [k.id, k]));
  const ids = [...new Set(variants.flatMap((v) => Object.keys(v.knobs)))];
  const unknown = ids.filter((id) => !known.has(id));
  if (unknown.length) return { refused: 'unknown-knob', unknown, known: [...known.keys()], shots, notes };
  const readOnly = ids.filter((id) => known.get(id)!.readOnly);
  if (readOnly.length) return { refused: 'read-only', readOnly, known: [...known.keys()], shots, notes };
  const knobs = ids.map((id) => known.get(id)!);
  const bases = Object.fromEntries(knobs.map((k) => [k.id, k.base]));
  if (d.paused === false) {
    await kitCall(page, 'pause', [], 'pausing the clock');
    notes.push('the clock was running at the shot (the script resumed it): paused for the variants');
  }
  // a knob that shows only while the game runs: every shot gets the same ticks from one saved state
  const needTicks = ticks !== null ? ticks > 0 : knobs.some((k) => !k.whilePaused);
  const n = needTicks ? ticks ?? 1 : 0;
  let snapshot = false;
  if (n) {
    const r = await kitCall(page, 'snapshot', ['pixelriver-variants'], 'saving the state');
    snapshot = field(r, 'ok') !== false;
    notes.push(snapshot
      ? `${knobs.filter((k) => !k.whilePaused).map((k) => k.id).join(', ') || 'the knobs'} show only while the game runs: every shot, the base included, is the saved state plus ${countOf(n, 'tick')}`
      : `the game has no snapshot hook (${field(r, 'error') ?? 'refused'}): each shot ran ${countOf(n, 'more tick')} from where the last left off, so game time differs between shots (the noise floor includes it)`);
  }
  const shotStep = (name: string) => ({ kind: 'screenshot', name, settleMs: step.settleMs ?? 0 });
  const prepare = async () => {
    if (n && snapshot) await kitCall(page, 'restore', ['pixelriver-variants'], 'restoring the state');
  };
  const advance = async () => {
    if (!n) return;
    const r = await runStep({ kind: 'tick', n }, ctx);
    if (!r.ok) throw new Error(`tick ${n}: ${r.error}`);
  };
  const reloaded = 'the page loaded again during the variants (a reload or a dev-server restart): run again, or on a frozen build (--preview)';
  const shoot = async (name: string) => {
    const at = await evalIn(page, pageRepaint, null, 'repainting');
    if (at !== d.page) throw new Error(reloaded);
    const r = await runStep(shotStep(name), ctx);
    if (!r.ok) throw new Error(`screenshot ${name}: ${r.error}`);
    return r.file;
  };
  try {
    if (n) {
      // the script's own shot had no ticks: the base is taken again the way every variant will be
      await prepare();
      await advance();
      shots[0] = { name: 'base', role: 'base', file: await shoot('variant-base') };
    }
    await prepare();
    await advance();
    shots.push({ name: 'base again', role: 'repeat', file: await shoot('variant-base-again') });
    // the base moves on its own: a third shot measures how far that reaches outside where the first two differ
    // both are screenshot files: the hook's own shot and shoot()'s, each a successful screenshot step's path.join
    // (kit-driver.mts runStepOnce's case 'screenshot', given to onShot by runScript; its StepResult types file unknown)
    if (!sameBytes(shots[0].file as string, shots[1].file as string)) {
      await prepare();
      await advance();
      shots.push({ name: 'base third', role: 'repeat2', file: await shoot('variant-base-third') });
    }
    for (const v of variants) {
      await prepare();
      const applied = await evalIn(page, pageApply, v.knobs, `setting ${v.name}`);
      if (applied.lost || applied.page !== d.page) throw new Error(reloaded);
      const refused = applied.results.filter((r) => r && r.ok === false);
      if (refused.length) {
        shots.push({ name: v.name, role: 'variant', variant: v, error: refused.map((r) => r.error).join('; ') });
        await evalIn(page, pageReset, bases, 'resetting the knobs');
        continue;
      }
      await advance();
      const set = Object.fromEntries(applied.results.map((r) => [r.id, r.value]));
      const warnings = applied.results.map((r) => r.warning).filter(Boolean);
      if (applied.refreshError) warnings.push(applied.refreshError);
      const shotFile = await shoot(`variant-${v.name}`);
      shots.push({ name: v.name, role: 'variant', variant: v, file: shotFile, set, ...(warnings.length ? { warnings } : {}) });
      await evalIn(page, pageReset, bases, 'resetting the knobs');
    }
    await prepare();
    await advance();
    shots.push({ name: 'base after', role: 'after', file: await shoot('variant-base-after') });
  } catch (err) {
    return { failed: String(errorMessage(err) ?? err).split('\n')[0], shots, knobs, ticks: n, snapshot, notes };
  }
  return { shots, knobs, ticks: n, snapshot, notes };
}

// ---------------------------------------------------------------------------------------------------- scoring

/** A decoded frame: its size and RGBA bytes. */
type Frame = { width: number; height: number; data: Uint8Array };

/** The scores of one capture on the scene: each region's closeness, their mean and the frame's; whether the regions are named (scoreCapture's). */
type Score = { overall: number; regions: Array<{ name: string; closeness: number | null }>; frame: number | null; named?: boolean };

/** One variant's row of the ranking: what it set and how its frame compares with the base. */
type Row = { name: string; knobs: Record<string, unknown>; set: Record<string, unknown> | null; file: string | null; warnings: string[]; status?: string; error?: string; delta?: ReturnType<typeof frameDelta>; duplicateOf?: string; rank?: number; overall?: number; regions?: Score['regions']; frame?: number | null };

/** Each pixel's largest channel change between two frames of one size. */
function pixelChange(da: Uint8Array, db: Uint8Array, i: number) {
  const o = i * 4;
  return Math.max(Math.abs(da[o] - db[o]), Math.abs(da[o + 1] - db[o + 1]), Math.abs(da[o + 2] - db[o + 2]));
}

/**
 * Where the frame moves on its own: the pixels where the base and the base shot again differ at all, grown by one
 * pixel (a shimmer's edge moves too). A Uint8Array (1 = noisy) the frames' size, or null when they match exactly or
 * differ in size.
 */
export function noiseMask(a: Frame, b: Frame) {
  const { width: w, height: h } = a;
  if (w !== b.width || h !== b.height || !w || !h) return null;
  const raw = new Uint8Array(w * h);
  let any = false;
  for (let i = 0; i < w * h; i++) {
    if (pixelChange(a.data, b.data, i) > 0) {
      raw[i] = 1;
      any = true;
    }
  }
  if (!any) return null;
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!raw[y * w + x]) continue;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++) for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) mask[yy * w + xx] = 1;
    }
  }
  return mask;
}

/**
 * How two frames differ: the share of pixels where a channel moved more than PIXEL_NOISE and the mean of each pixel's
 * largest channel change, over the whole frame; with a noise mask also over the steady pixels (outside it: `steadyShare`
 * as a share of the whole frame, `steadyMean` per steady pixel) and inside it (`noisyMean`). Frames of different sizes
 * differ everywhere.
 * @param [mask] noiseMask of the base and the base again
 */
export function frameDelta(a: Frame, b: Frame, mask: Uint8Array | null = null): { share: number; meanAbs: number; steadyShare: number; steadyMean: number; noisyMean: number; noisyShare: number } {
  const total = a.width * a.height;
  if (a.width !== b.width || a.height !== b.height || !total) return { share: 1, meanAbs: 255, steadyShare: 1, steadyMean: 255, noisyMean: 255, noisyShare: 0 };
  const m0 = mask && mask.length === total ? mask : null;
  let changed = 0;
  let sum = 0;
  let steadyChanged = 0;
  let steadySum = 0;
  let steadyCount = 0;
  let noisySum = 0;
  for (let i = 0; i < total; i++) {
    const m = pixelChange(a.data, b.data, i);
    sum += m;
    if (m > PIXEL_NOISE) changed += 1;
    if (m0 && m0[i]) {
      noisySum += m;
      continue;
    }
    steadyCount += 1;
    steadySum += m;
    if (m > PIXEL_NOISE) steadyChanged += 1;
  }
  const noisyCount = total - steadyCount;
  return { share: changed / total, meanAbs: sum / total, steadyShare: steadyChanged / total, steadyMean: steadyCount ? steadySum / steadyCount : 0, noisyMean: noisyCount ? noisySum / noisyCount : 0, noisyShare: noisyCount / total };
}

/**
 * Two frames are the same frame when the steady pixels did not change (at most SAME_SHARE of the frame past
 * PIXEL_NOISE, and a mean change of at most SAME_MEAN levels) and the noisy ones moved no more than the noise moves
 * them: what they move past 1.5 times the noise's mean (plus SAME_MEAN), spread over the frame, stays under SAME_SHARE
 * of the frame changed fully (a few GPU sparkle pixels flicker by any amount; a shimmering falls band that a knob
 * brightens is a change). `noise.leak`, a third base shot measured with the same mask, widens the steady bounds by
 * what the noise reaches outside the mask (moving particles, game time without a snapshot).
 */
export const sameFrame = (delta: { share: number; meanAbs: number; steadyShare?: number; steadyMean?: number; noisyMean?: number; noisyShare?: number }, noise: { noisyMean?: number; leak?: { steadyShare: number; steadyMean: number } | null } | null = null) => {
  const leak = noise?.leak ?? null;
  const steadyShare = delta.steadyShare ?? delta.share;
  const steadyMean = delta.steadyMean ?? delta.meanAbs ?? 0;
  if (steadyShare > SAME_SHARE + (leak ? leak.steadyShare * 1.5 : 0)) return false;
  if (steadyMean > SAME_MEAN + (leak ? leak.steadyMean * 1.5 : 0)) return false;
  const excess = Math.max(0, (delta.noisyMean ?? 0) - ((noise?.noisyMean ?? 0) * 1.5 + SAME_MEAN));
  return excess * (delta.noisyShare ?? 0) <= SAME_SHARE * 255;
};

const pct = (share: number) => `${(share * 100).toFixed(share && share < 0.001 ? 3 : 2)}%`;

/**
 * Classify and rank the variant shots: the no-op detector (same frame as the base or an earlier variant), the knobs
 * with no effect, the region closeness of each frame and the ranking (overall: the mean over the regions).
 * @param shot the result of shootVariants
 *   the scores of a shot; `name` names its crops folder (base, base-again, v1, …)
 */
export function rankVariants(shot: { shots: any[]; knobs?: any[] }, score: (file: string, name: string) => Score, decode: (file: string) => any = (f) => decodePng(readFileSync(f))) {
  const base = shot.shots.find((s) => s.role === 'base');
  const repeat = shot.shots.find((s) => s.role === 'repeat');
  const third = shot.shots.find((s) => s.role === 'repeat2' && s.file);
  const after = shot.shots.find((s) => s.role === 'after');
  const frames = new Map();
  const frameOf = (s: { file: string }) => {
    if (!frames.has(s.file)) frames.set(s.file, decode(s.file));
    return frames.get(s.file);
  };
  const B = frameOf(base);
  // where the base moves on its own (the base against the base again); a change elsewhere is never noise
  const mask = repeat ? noiseMask(B, frameOf(repeat)) : null;
  const measured = repeat ? frameDelta(B, frameOf(repeat), mask) : { share: 0, meanAbs: 0, noisyMean: 0 };
  // a third base shot (taken when the first two differ): how far the noise reaches outside the mask
  const leak = third && mask ? frameDelta(B, frameOf(third), mask) : null;
  const noise = { share: measured.share, meanAbs: measured.meanAbs, noisyMean: Math.max(measured.noisyMean ?? 0, leak?.noisyMean ?? 0), leak };
  const delta = (x: Frame, y: Frame) => frameDelta(x, y, mask);
  const baseOf = new Map((shot.knobs ?? []).map((k) => [k.id, k.base]));
  const baseScore = score(base.file, 'base');
  // filter(Boolean) drops the nulls: a Score is an object, so every one is kept
  const againScores = [repeat ? score(repeat.file, 'base-again') : null, third ? score(third.file, 'base-third') : null].filter(Boolean) as Score[];
  // closeness that moves between two shots of the same frame is noise
  const pointsOf = (s: Score) => Math.max(0, ...baseScore.regions.map((r, i) => (r.closeness === null || s.regions[i]?.closeness == null ? 0 : Math.abs(r.closeness - s.regions[i].closeness))), Math.abs(baseScore.overall - s.overall));
  const noisePoints = Math.max(0, ...againScores.map(pointsOf));
  const rows: Row[] = [];
  for (const s of shot.shots.filter((x) => x.role === 'variant')) {
    const row: Row = { name: s.name, knobs: s.variant.knobs, set: s.set ?? null, file: s.file ?? null, warnings: s.warnings ?? [] };
    if (s.error) {
      rows.push({ ...row, status: 'refused', error: s.error });
      continue;
    }
    const F = frameOf(s);
    row.delta = delta(B, F);
    const asBase = Object.entries(s.set ?? s.variant.knobs).every(([id, v]) => baseOf.has(id) && sameJson(baseOf.get(id), v));
    if (sameFrame(row.delta, noise)) {
      row.status = asBase ? 'base-values' : 'no-effect';
    } else {
      const twin = rows.find((r) => r.file && (r.status === 'ranked' || r.status === 'duplicate') && sameFrame(delta(frameOf(r as Row & { file: string }), F), noise));
      if (twin) {
        row.status = 'duplicate';
        row.duplicateOf = twin.duplicateOf ?? twin.name;
      } else row.status = 'ranked';
    }
    Object.assign(row, score(s.file, s.name));
    rows.push(row);
  }
  // a knob whose every pair of frames that differ only in it (the base among them, at its base values) is the same
  // frame shows no change; two values that look the same (a clamp, a saturated colour) against a base that differs
  // are only a partial no-op
  const knobEffects = [];
  const ids = (shot.knobs ?? []).map((k) => k.id);
  // the rows whose file is set (a non-empty path)
  const shotRows = rows.filter((r) => r.file) as Array<Row & { file: string }>;
  const baseRow = { name: 'base', knobs: Object.fromEntries(ids.map((id) => [id, baseOf.get(id)])), set: null, file: base.file };
  const pool = shotRows.some((r) => ids.every((id) => sameJson(r.knobs[id], baseOf.get(id)))) ? shotRows : [baseRow, ...shotRows];
  for (const k of shot.knobs ?? []) {
    let pairs = 0;
    let same = 0;
    const coerced = [];
    for (let i = 0; i < pool.length; i++) {
      for (let j = i + 1; j < pool.length; j++) {
        const a = pool[i];
        const b = pool[j];
        const differ = ids.filter((id) => !sameJson(a.knobs[id], b.knobs[id]));
        if (differ.length !== 1 || differ[0] !== k.id) continue;
        pairs += 1;
        if (sameFrame(delta(frameOf(a), frameOf(b)), noise)) same += 1;
        // asked for two values, given one: the editor clamped or coerced them
        if (a.set && b.set && k.id in a.set && k.id in b.set && sameJson(a.set[k.id], b.set[k.id])) coerced.push({ variants: [a.name, b.name], asked: [a.knobs[k.id], b.knobs[k.id]], set: a.set[k.id] });
      }
    }
    knobEffects.push({ id: k.id, pairs, same, effect: pairs === 0 ? 'untested' : same === pairs ? 'none' : same ? 'partial' : 'shows', ...(coerced.length ? { coerced } : {}) });
  }
  // a ranked row took score()'s overall and regions (the Object.assign at scene-variants.mts:488)
  const ranked = rows.filter((r) => r.status === 'ranked').sort((a, b) => b.overall! - a.overall! || a.name.localeCompare(b.name));
  ranked.forEach((r, i) => {
    r.rank = i + 1;
  });
  const regionNames = baseScore.regions.map((r) => r.name);
  const perRegion = regionNames.map((name, i) => {
    const b = baseScore.regions[i].closeness;
    let best = { name: 'base', closeness: b };
    for (const r of ranked) {
      // a ranked row's regions: score()'s (scene-variants.mts:488)
      const c = r.regions![i]?.closeness;
      if (c != null && (best.closeness == null || c > best.closeness)) best = { name: r.name, closeness: c };
    }
    return { region: name, base: b, best: best.name, closeness: best.closeness, gain: best.closeness != null && b != null ? best.closeness - b : null };
  });
  const top = ranked[0] ?? null;
  // a gain under the noise (at least one point of closeness: the regions are whole numbers) is no gain
  // a ranked row's overall: score()'s (scene-variants.mts:488)
  const best = top && top.overall! - baseScore.overall >= Math.max(1, Math.ceil(noisePoints)) ? top : null;
  const back = after ? delta(B, frameOf(after)) : null;
  const r4 = (v: number) => Math.round(v * 10000) / 10000;
  return {
    noise: { share: noise.share, meanAbs: Math.round(noise.meanAbs * 100) / 100, points: Math.ceil(noisePoints), ...(leak ? { leak: { share: r4(leak.steadyShare), meanAbs: Math.round(leak.steadyMean * 100) / 100 } } : {}) },
    base: { file: base.file, ...baseScore },
    variants: rows,
    ranked: ranked.map((r) => r.name),
    perRegion,
    knobEffects,
    // best is a ranked row: its overall is score()'s (scene-variants.mts:488)
    best: best ? { name: best.name, knobs: best.knobs, overall: best.overall, gain: best.overall! - baseScore.overall } : null,
    after: back ? { share: back.share, back: sameFrame(back, noise) } : null,
  };
}

/** Scores of one capture on the scene: each region's closeness (null outside the capture), their mean, the frame's. */
export function scoreCapture(root: string, id: string, scene: Parameters<typeof measureScene>[2], file: string, { out = null }: { out?: string | null } = {}) {
  const m = measureScene(root, id, scene, file, { out });
  const live = m.regions.filter((r) => !r.empty);
  return {
    named: m.named,
    regions: m.regions.map((r) => ({ name: r.name, closeness: r.empty ? null : r.closeness })),
    overall: live.length ? Math.round((live.reduce((s, r) => s + r.closeness, 0) / live.length) * 10) / 10 : (m.frame?.closeness ?? 0),
    frame: m.frame?.closeness ?? null,
  };
}

// ------------------------------------------------------------------------------------------------------ the run

/** "20261102-235526": a run folder's name from its start time. */
const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

/**
 * The folder for this run: `out`, else .pixelriver/scene/<scene>/<kind>/<stamp>[-n]/ (never an existing one); `kind` is
 * variants, hide or bisect.
 */
export function runFolder(root: string, id: string, now: Date, out: string | null | undefined, kind = 'variants') {
  if (out) {
    mkdirSync(out, { recursive: true });
    return out;
  }
  const base = path.join(root, SCENE_DIR, id, kind);
  for (let i = 0; i < 100; i++) {
    const dir = path.join(base, `${stamp(now)}${i ? `-${i + 1}` : ''}`);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
      return dir;
    }
  }
  throw fail(`could not make a fresh ${kind} folder`, kind === 'variants' ? 'variants-out' : 'hide-out');
}

/**
 * The renderer a run reports: its label, whether the browser reported a GPU (`gpu`: true, false, or null when it could
 * not be read) and, when the GPU was asked for and not reported, the note that says so.
 * @param renderer what probeRenderer read, or null
 */
export function rendererHead(renderer: any, asked: boolean) {
  const info = rendererInfo(renderer);
  const gpu = info ? info.key === 'gpu' : null;
  const label = info?.label ?? (asked ? 'GPU (asked for, not confirmed)' : 'unknown renderer');
  const note = !asked || gpu === true ? null : gpu === false ? `asked for the GPU, but the browser reported ${label}: these shots are software-rendered` : 'asked for the GPU, but the browser\'s renderer could not be read';
  return { renderer: label, gpu, gpuAsked: Boolean(asked), note };
}

/**
 * The first step that failed before the recipe's shot, or null (runScript's `at` hook gets the steps run so far). The
 * kit goes on after a failed step, so the shot is still taken, but it is not the recipe's framing: a stage step the
 * game has no hook for leaves the cast unstaged, a failed inject or setup leaves another state. Variants, --hide and
 * --bisect refuse such a run (as scene packet marks it not captured) and name the step.
 */
export const failedBeforeShot = (steps: Array<{ ok?: boolean }> | undefined) => (Array.isArray(steps) ? steps.find((s) => s && s.ok === false) ?? null : null);

/** The refusal line for a step that failed before the shot. */
export function failedBeforeText(recipe: { shot: string; script: string }, s: { i?: unknown; step?: unknown; error?: unknown }) {
  const err = String(s?.error ?? 'failed').replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '');
  return `step ${s.i} (${s.step}) failed before the ${recipe.shot} shot: ${err.length > 220 ? `${err.slice(0, 219)}…` : err}; the shots would not be the recipe's framing, so none was taken (pixelriver playtest script ${recipe.script} shows the step; fix it, then run this again)`;
}

/** The scene's recipe, read and checked: the script parses and holds a screenshot step named `shot`. */
export function readRecipe(root: string, scene: { capture?: { script?: string; shot?: string } | null }, id: string) {
  const script = scene.capture?.script;
  const shot = scene.capture?.shot;
  if (!script || !shot) throw fail(`${id} has no capture recipe: the playtest script and shot that frame its lead`, 'variants-recipe', `pixelriver scene variants ${id} --script <file.json> --shot <name> (remembered for the scene), or pixelriver scene set ${id} --script <file.json> --shot <name>`);
  const abs = path.join(root, script);
  if (!existsSync(abs)) throw fail(`${script} (the recipe of ${id}) does not exist`, 'variants-recipe', `pixelriver scene set ${id} --script <file.json>`);
  let parsed;
  try {
    parsed = parseScript(parseJsonText(readFileSync(abs, 'utf8'), script));
  } catch (err) {
    if (err instanceof SpecError) throw fail(`${script} is not a valid playtest script: ${err.message}`, 'variants-recipe');
    throw err;
  }
  const shots = parsed.steps.filter((s) => s.kind === 'screenshot').map((s) => s.name);
  if (!shots.includes(shot)) throw fail(`${script} takes no screenshot named ${shot} (it takes ${shots.join(', ') || 'none'})`, 'variants-recipe', `pixelriver scene set ${id} --shot <name>`);
  const at = parsed.steps.findIndex((s) => s.kind === 'screenshot' && s.name === shot);
  const wall = parsed.steps.slice(0, at).find((s) => s.kind === 'resume' || s.kind === 'dilate');
  // a scoped pass's framing places its cast with stage steps (scene-pass.mts): they run before the shot like any step
  const staged = parsed.steps.slice(0, at).filter((s) => s.kind === 'stage').length;
  return { script, shot, abs, parsed, wall: wall ? wall.kind : null, staged };
}

/**
 * runScript's atResult in runVariants (kit-driver.mts runScript): what onShot returned (the step that failed before the
 * shot, else shootVariants' result), or { error } when onShot threw. Typed as shootVariants' result with those two
 * beside it: the failedBefore and error forms hold no shots, notes or knobs, and runVariants returns on them before it
 * reads those.
 */
type VariantsAt = Awaited<ReturnType<typeof shootVariants>> & { failedBefore?: AtShot['steps'][number]; error?: string };
/** The run; once the shots ran, how the clock ran (mode), the ticks per shot and the shots taken. */
type VariantsHead = {
  scene: string; at: string; script: string; shot: string; seed: number; renderer: string; gpu: boolean | null; gpuAsked: boolean;
  build: Awaited<ReturnType<typeof resolveKitTarget>>['kind']; pageLoads: number; outDir: string; knobs: Parameters<typeof variantsOf>[0]; skipped: string[]; notes: string[];
  mode?: string; ticks?: number; shots?: number;
};
/** A run that did not rank: the recipe or a step failed (`failed`), or the editor refused the knobs (`refused` and the ids). */
type VariantsFailed = { ok: false; failed: string | null; refused?: string; unknown?: string[] | null; readOnly?: string[] | null; known?: string[] | null };
/** A run that ranked its variants: rankVariants' result and the sheet. */
type VariantsRanked = ReturnType<typeof rankVariants> & { ok: true; sheet?: string | null };
/** A variants report as runVariants returns it and writes it to variants.json: the run, its time, then its outcome. */
export type VariantsReport = VariantsHead & { durationMs: number } & (VariantsFailed | VariantsRanked);

/**
 * Run the variants: the recipe up to its shot in one page load, the shots, the scores and the files. Once its knobs,
 * recipe, Playwright and target (kit-driver.mts checkKitTarget: what resolveKitTarget refuses with nothing served, as a
 * Babylon Lite game, a --url that is not http(s) or a --dir that is not there) are checked it takes its turn at the
 * game's browser (browser-run.mts takeBrowserTurn: `say` gets the wait's lines, `browserWait` is its test seams): it
 * waits while the scenario gate or another browser run of the game runs (up to 15 min, then refused: browser-busy, with
 * no run folder made and nothing started), then records itself from the build until its browser closes and the build's
 * server stops, on error too. Inside the gate that holds the gate record (`env` GATE_RUN_ENV: its commit's hooks) it
 * never waits.
 */
export async function runVariants(opts: {
    root: string; cwd: string; id: string; scene: any; knobs: Array<{ id: string; values: any[] }>; max?: number;
    gpu?: boolean; ticks?: number | null; seed?: number | null; target?: Record<string, any>; out?: string | null; now?: Date;
    env?: Record<string, string | undefined>; resolvePw?: (dir: string) => any; say?: (line: string) => void; browserWait?: BrowserWaitSeams;
  }): Promise<VariantsReport> {
  const { root, cwd, id, scene, knobs, max = DEFAULT_MAX_VARIANTS, gpu = false, ticks = null, target = {}, now = new Date(), env = process.env } = opts;
  const started = Date.now();
  if (!sceneTarget(root, scene)) throw fail(`the lead of ${id} (${targetArtDir(root)}/${scene.fromState}.png) is missing`, 'variants-lead');
  if (ticks !== null && (!Number.isInteger(ticks) || ticks < 0 || ticks > MAX_TICKS)) throw fail(`--ticks must be a whole number from 0 to ${MAX_TICKS}`, 'variants-ticks');
  const variants = variantsOf(knobs, { max });
  const recipe = readRecipe(root, scene, id);
  const notes = [];
  if (recipe.wall) notes.push(`${recipe.script} runs the game on wall time (${recipe.wall}) before the shot: the clock is paused at the shot, but where it stopped depends on the machine`);
  // a recipe that stages its cast (a scoped pass's framing) on a kit copy older than stage(): refused before any browser
  const kitRefusal = recipe.staged ? stageKitRefusal(root, [recipe.script]) : null;
  if (kitRefusal) throw kitRefusal;
  // the frozen build while helpers edit the source (their saves would reload a dev page between variants)
  const t = { ...target };
  const named = Boolean(t.url || t.cmd || t.preview || t.dir);
  const helpers = editingHelpers(root, now);
  if (!named && helpers.length) {
    t.preview = true;
    notes.push(`${helpers.length} helper${helpers.length === 1 ? '' : 's'} editing (${helpers.slice(0, 3).map((h) => h.name).join(', ')}): ran on the frozen preview build`);
  }
  // what the helpers out have saved so far in their own files (tracks' ownership) is in the build the variants shoot
  const editing = helpers.length ? await helpersEditing(root, env).catch(() => []) : [];
  if (editing.length) notes.push(`the build includes the unstaged edits of ${editingText(editing)}: rerun once they are in if a rank leans on those files`);
  const pw = (opts.resolvePw ?? resolvePlaywright)(t.dir ? path.resolve(cwd, t.dir) : root);
  if (!pw) throw fail(`Playwright is not resolvable from the game: ${PLAYWRIGHT_INSTALL_STEPS}`, 'variants-playwright');
  // what the target refuses with nothing served is refused at once, never after the wait
  const where = { dir: t.dir, url: t.url, cmd: t.cmd, port: t.port, preview: t.preview };
  checkKitTarget(cwd, where);
  const seed = opts.seed ?? recipe.parsed.seed ?? 1;
  // its turn at the game's browser, held from the build (or the dev server) until the browser closes and the server
  // stops, given back on error too; a refusal after the wait makes no run folder
  const releaseRun = await takeBrowserTurn(root, { command: `pixelriver scene variants ${id}` }, { say: opts.say, inside: env[GATE_RUN_ENV] ?? null, ...opts.browserWait });
  let outDir: string;
  let kitTarget: Awaited<ReturnType<typeof resolveKitTarget>>;
  try {
    outDir = runFolder(root, id, now, opts.out ?? null);
    kitTarget = await resolveKitTarget({ cwd, ...where, reuseBuild: t.reuseBuild, env });
  } catch (err) {
    releaseRun();
    throw err;
  }
  notes.push(...(kitTarget.notes ?? []));
  let browser = null;
  let run = null;
  let renderer = null;
  try {
    browser = await launchWebgl(pw.chromium, gpu ? { gpu: true } : {}, { pw, dir: t.dir ? path.resolve(cwd, t.dir) : root });
    run = await runScript(browser, kitTarget.url, recipe.parsed, {
      outDir,
      seed,
      staticBuild: servesFiles(kitTarget),
      audio: false,
      readyMs: startLimit(root, gpu),
      at: {
        shot: recipe.shot,
        onShot: (at) => {
          const bad = failedBeforeShot(at.steps);
          return bad ? { failedBefore: bad } : shootVariants(at, { variants, ticks });
        },
      },
    });
    renderer = await probeRenderer(browser);
  } finally {
    if (browser) await browser.close().catch(() => {});
    await kitTarget.stop().catch(() => {});
    releaseRun();
  }
  const rh = rendererHead(renderer, gpu);
  if (rh.note) notes.push(rh.note);
  // the run; once the shots ran, how the clock ran (mode), the ticks per shot and the shots taken
  const head: VariantsHead = {
    scene: id,
    at: now.toISOString(),
    script: recipe.script,
    shot: recipe.shot,
    seed,
    renderer: rh.renderer,
    gpu: rh.gpu,
    gpuAsked: rh.gpuAsked,
    build: kitTarget.kind,
    pageLoads: 1,
    outDir: toPosix(path.relative(root, outDir)) || toPosix(outDir),
    knobs: knobs.map((k) => ({ id: k.id, values: k.values })),
    skipped: run?.stoppedAt?.skipped ?? [],
    notes,
  };
  // what onShot above returned, or { error } (VariantsAt); runScript sets it with stoppedAt (kit-driver.mts runScript),
  // and before the stoppedAt check below it is read only through r &&
  const r = run?.atResult as VariantsAt;
  // a static folder that answered as a kit build (a playtest-mode build): the server's "the kit never installs" is moot
  if (r && r.refused !== 'no-kit') head.notes = head.notes.filter((n) => n !== NO_KIT_STATIC_NOTE);
  if (!run?.stoppedAt) {
    const failedStep = run?.steps?.find((s) => !s.ok);
    const why = run?.error ?? (failedStep ? `step ${failedStep.i} (${failedStep.step}) failed: ${failedStep.error}` : `the script never reached its ${recipe.shot} screenshot`);
    return finish(root, outDir, { ...head, ok: false, failed: `the recipe did not reach the shot: ${why}`, durationMs: Date.now() - started });
  }
  if (r?.failedBefore) return finish(root, outDir, { ...head, ok: false, failed: failedBeforeText(recipe, r.failedBefore), durationMs: Date.now() - started });
  // the stage steps ran: every variant is shot on that staging
  if (recipe.staged) head.notes.push(`${recipe.script} stages its cast before the shot (${recipe.staged} stage step${recipe.staged === 1 ? '' : 's'}): every variant is shot on that staging (with --ticks, as far as the game's snapshot hook keeps it)`);
  if (r?.refused || r?.error) {
    return finish(root, outDir, { ...head, ok: false, refused: r.refused ?? 'error', unknown: r.unknown ?? null, readOnly: r.readOnly ?? null, known: r.known ?? null, failed: r.error ?? null, durationMs: Date.now() - started });
  }
  head.notes.push(...(r.notes ?? []));
  head.mode = r.ticks ? (r.snapshot ? 'snapshot + ticks' : 'ticks, no snapshot') : 'paused';
  head.ticks = r.ticks;
  head.shots = r.shots.filter((s) => s.file).length;
  if (r.failed) return finish(root, outDir, { ...head, ok: false, failed: r.failed, durationMs: Date.now() - started });
  const crops = path.join(outDir, 'crops');
  const score = (file: string, name: string) => scoreCapture(root, id, scene, file, { out: path.join(crops, name) });
  const ranking = rankVariants(r, score);
  const sheet = writeVariantSheet(outDir, ranking);
  return finish(root, outDir, { ...head, ok: true, ...ranking, sheet: sheet ? toPosix(path.relative(root, sheet)) : null, durationMs: Date.now() - started });
}

/** variants.json beside the shots; files as project-relative paths. */
function finish<T>(root: string, outDir: string, report: T & { base?: { file?: string | null }; variants?: Array<{ file?: string | null }> }) {
  const rel = (f: string | null | undefined) => (f ? toPosix(path.relative(root, f)) || toPosix(f) : f);
  const out = { ...report };
  if (out.base) out.base = { ...out.base, file: rel(out.base.file) };
  if (out.variants) out.variants = out.variants.map((v) => ({ ...v, file: rel(v.file) }));
  writeFileSync(path.join(outDir, 'variants.json'), `${JSON.stringify(out, null, 2)}\n`);
  return out;
}

/**
 * sheet.png: one row per region, the lead's crop, the base and each variant (ranked first, then the rest), each
 * labelled with its closeness. Null when no crop was written.
 */
export function writeVariantSheet(outDir: string, ranking: ReturnType<typeof rankVariants>) {
  const crops = path.join(outDir, 'crops');
  const order = [...ranking.ranked, ...ranking.variants.filter((v) => v.status !== 'ranked' && v.file).map((v) => v.name)];
  const read = (dir: string, file: string) => {
    try {
      return decodePng(readFileSync(path.join(crops, dir, file)));
    } catch {
      return null;
    }
  };
  const rows = [];
  const names = ranking.base.regions.map((r) => r.name);
  for (const [i, region] of names.entries()) {
    const lead = read('base', `t-${region}.png`);
    if (!lead) continue;
    const row = [{ img: lead, label: `${region} lead` }, { img: read('base', `c-${region}.png`) ?? lead, label: `base ${ranking.base.regions[i].closeness ?? '-'}` }];
    for (const name of order) {
      // order names only rows of ranking.variants (the `const order` above: its ranked names and the other variants')
      const v = ranking.variants.find((x) => x.name === name)!;
      const img = read(name, `c-${region}.png`);
      if (!img) continue;
      const tag = v.status === 'ranked' ? '' : v.status === 'duplicate' ? ' =' + v.duplicateOf : v.status === 'base-values' ? ' =base' : ' no-op';
      row.push({ img, label: `${name} ${v.regions?.[i]?.closeness ?? '-'}${tag}` });
    }
    rows.push(row);
  }
  if (!rows.length) return null;
  // each region its own height, so a wide strip (a road band) does not shrink every other row to a thumbnail
  const most = Math.max(60, Math.min(200, Math.floor(5400 / rows.length) - 24));
  const parts = rows.map((row) => {
    const sum = row.reduce((s, t) => s + t.img.width / t.img.height, 0);
    return composeGrid([row], { height: Math.max(24, Math.min(most, Math.floor((SHEET_WIDTH - 8 * (row.length + 1)) / sum))) });
  });
  const file = path.join(outDir, 'sheet.png');
  writeFileSync(file, encodePng(stackRows(parts)));
  return file;
}

const SHEET_WIDTH = 2400;

/** Images stacked top to bottom on the sheet background, left-aligned. */
function stackRows(parts: Frame[]) {
  const width = Math.max(...parts.map((p) => p.width));
  const height = parts.reduce((s, p) => s + p.height, 0);
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([24, 24, 28, 255], i * 4);
  let y0 = 0;
  for (const p of parts) {
    for (let y = 0; y < p.height; y++) data.set(p.data.subarray(y * p.width * 4, (y + 1) * p.width * 4), ((y0 + y) * width) * 4);
    y0 += p.height;
  }
  return { width, height, data };
}

// ------------------------------------------------------------------------------------------------------- text

const signed = (v: number) => (v > 0 ? `+${v}` : String(v));
const r1 = (v: number) => Math.round(v * 10) / 10;

/**
 * A report's lines as text. Each line stays one line: a control or line-break character in it (an object name, a knob's
 * value or an error from the page) becomes a visible escape (escapeLine), so no page text can start a line of its own.
 */
export const reportText = (lines: string[]) => lines.map((l) => `${/^\s*/.exec(l)![0]}${escapeLine(l)}`).join('\n');

/**
 * A report as variantsText reads it: what it prints of a VariantsReport (a run that did not rank may leave out why it
 * failed, the notes and the steps skipped; only a ranked one needs outDir).
 */
type VariantsTextReport = Pick<VariantsHead, 'scene' | 'knobs' | 'pageLoads' | 'script' | 'shot' | 'seed' | 'renderer' | 'build' | 'mode'> & Partial<Pick<VariantsHead, 'notes' | 'skipped'>> & { durationMs: number }
  & ((Omit<VariantsFailed, 'failed'> & Partial<Pick<VariantsFailed, 'failed'>>) | (VariantsRanked & Pick<VariantsHead, 'outDir'>));
/** The report as lines: the run, the noise, the no-ops, the ranking, the regions, the knobs back, the best. */
export function variantsText(rep: VariantsTextReport) {
  const lines = [];
  const n = rep.knobs.reduce((x, k) => x * k.values.length, 1);
  lines.push(`${rep.scene} variants: ${n} of ${rep.knobs.length} knob${rep.knobs.length === 1 ? '' : 's'} in ${rep.pageLoads} page load (${rep.script} to shot ${rep.shot}, seed ${rep.seed}, ${rep.renderer}, ${rep.build}${rep.mode ? `, ${rep.mode}` : ''}), ${Math.round(rep.durationMs / 1000)} s`);
  for (const note of rep.notes ?? []) lines.push(`note: ${note}`);
  if (rep.skipped?.length) lines.push(`stopped at the shot: ${countOf(rep.skipped.length, 'later step')} skipped (${rep.skipped.slice(0, 4).join('; ')}${rep.skipped.length > 4 ? '; …' : ''})`);
  if (!rep.ok) {
    if (rep.refused === 'unknown-knob') {
      // an unknown-knob refusal carries the ids (shootVariants, scene-variants.mts:259; runVariants passes them on)
      lines.push(`REFUSED: no knob ${rep.unknown!.join(', ')} in the game's editor${rep.known?.length ? ` (it has ${rep.known.slice(0, 20).join(', ')}${rep.known.length > 20 ? ', …' : ''})` : ' (it declares no knobs)'}`);
      lines.push('declare what you tune toward the lead, e.g. const L = defineKnobs({ falls: { foam: { value: \'#b4bdc6\', whilePaused: true, onChange: (v) => setFoam(v) } } }, { name: \'look\' }) (pixelriver-build references/pixelriver-editor.md)');
      // a read-only refusal carries the ids (shootVariants, scene-variants.mts:261; runVariants passes them on)
    } else if (rep.refused === 'read-only') lines.push(`REFUSED: ${rep.readOnly!.join(', ')} ${rep.readOnly!.length === 1 ? 'is' : 'are'} read-only knobs`);
    else if (rep.refused === 'no-kit') lines.push('REFUSED: the page has no playtest kit (window.__playtest): run it on the dev server or --preview (pixelriver kit add)');
    else if (rep.refused === 'no-editor') lines.push('REFUSED: the playtest kit has no editor (window.__playtest.editor): update the kit (pixelriver kit add) so defineKnobs reaches it');
    else lines.push(`FAILED: ${rep.failed ?? rep.refused}`);
    return reportText(lines);
  }
  lines.push(rep.noise.share === 0
    ? 'noise: the base shot again matches it exactly (0 pixels moved)'
    : `noise: the base shot again differs in ${pct(rep.noise.share)} of pixels (mean change ${rep.noise.meanAbs}): differences under ${countOf(Math.max(1, rep.noise.points), 'point')} of closeness are noise`);
  if (rep.noise.leak) lines.push(`noise: a third base shot moved ${pct(rep.noise.leak.share)} of the pixels outside where the first two differed (mean change ${rep.noise.leak.meanAbs}): what counts as the same frame widens by that`);
  for (const k of rep.knobEffects ?? []) {
    if (k.effect === 'none') lines.push(`knob ${k.id}: no visible change at this framing (${k.same} of ${countOf(k.pairs, 'comparison')} that change only it gave the same frame): check that its onChange reaches what it changes and that the frame repaints, or frame a shot where it shows`);
    else if (k.effect === 'partial') lines.push(`knob ${k.id}: no visible change in ${k.same} of ${countOf(k.pairs, 'comparison')} that change only it (other values do change the frame)`);
    for (const c of k.coerced ?? []) lines.push(`knob ${k.id}: ${c.variants.join(' and ')} asked for ${c.asked.map(show).join(' and ')} and the editor set both to ${show(c.set)} (a clamp or a coercion)`);
  }
  for (const v of rep.variants) {
    if (v.status === 'no-effect') lines.push(`${v.name} (${knobsText(v.knobs)}): no visible change at this framing, the frame matches the base within the noise (not ranked): check the knob's wiring`);
    else if (v.status === 'base-values') lines.push(`${v.name} (${knobsText(v.knobs)}): the base's own values (not ranked)`);
    else if (v.status === 'duplicate') lines.push(`${v.name} (${knobsText(v.knobs)}): the same frame as ${v.duplicateOf} (not ranked)`);
    else if (v.status === 'refused') lines.push(`${v.name} (${knobsText(v.knobs)}): refused by the editor: ${v.error}`);
    for (const w of v.warnings ?? []) lines.push(`${v.name}: warning: ${w}`);
  }
  const named = rep.base.named;
  const regionCount = rep.base.regions.length;
  lines.push(`ranking (closeness 0-100 against the lead, higher is closer; overall = the mean over ${regionCount} ${named ? 'named regions' : 'thirds (no named regions)'}):`);
  // its callers are the base and ranked rows: both carry score()'s regions (scene-variants.mts:488)
  const cell = (row: { regions?: Score['regions'] }) => row.regions!.map((x) => `${x.name} ${x.closeness ?? '-'}`).join('  ');
  for (const name of rep.ranked) {
    // ranked names rows of variants, each with score()'s overall (rankVariants, scene-variants.mts:488)
    const v = rep.variants.find((x) => x.name === name)!;
    lines.push(`  #${v.rank} ${v.name}  ${knobsText(v.knobs, ' ')}  overall ${v.overall} (${signed(r1(v.overall! - rep.base.overall))})  ${cell(v)}`);
  }
  lines.push(`  base  overall ${rep.base.overall}  ${cell(rep.base)}`);
  if (!rep.ranked.length) lines.push('  no variant changed the frame: nothing to rank');
  if (named && rep.perRegion.length) {
    lines.push(`per region: ${rep.perRegion.map((p) => (p.best === 'base' ? `${p.region} base ${p.base ?? '-'}` : `${p.region} ${p.best} ${p.closeness} (base ${p.base}, ${signed(p.gain)})`)).join('; ')}`);
  }
  if (rep.after) lines.push(rep.after.back ? 'knobs back at base: the base shot after the variants matches the first' : `warning: the base shot after the variants differs from the first in ${pct(rep.after.share)} of pixels: a knob's revert (its onChange) left something behind, so later shots may carry it`);
  if (rep.best) lines.push(`best overall: ${rep.best.name} (${knobsText(rep.best.knobs)}), ${signed(r1(rep.best.gain))} over the base: put the values in code, then measure: pixelriver scene regions ${rep.scene}`);
  else if (rep.ranked.length) lines.push(`no variant beats the base by the noise or more (${countOf(Math.max(1, rep.noise.points), 'point')}): keep the base values, or try other values`);
  if (rep.sheet) lines.push(`sheet: ${rep.sheet} (a row per region: lead | base | each variant with its closeness); report: ${rep.outDir}/variants.json`);
  lines.push('The numbers are cues, the crops decide: open the sheet and judge each row (scene-review.md, Variants).');
  return reportText(lines);
}
