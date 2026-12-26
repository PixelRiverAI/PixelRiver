// `pixelriver perf hitch`: a cold GPU run of the game in real time with budgets. The other
// checks are blind to stalls in real time: scenarios step a paused clock (a 6 s frame is a slow tick),
// share one browser (the GPU program cache makes Play look like a few ms of compile), and the perf probe samples after
// the steps on SwiftShader. A game can freeze for seconds at Play, or when a light count changes and its lit programs
// relink, on a desktop GPU, while every gate is green.
//
// The run, in a fresh browser profile (a cold program cache) on the GPU, in the game's own loop: boot to a steady title,
// the start input to a steady playable frame, then every scenario with a `hitch` field (or only those named with
// --scenario) played in real time twice (first use, then repeat), each in its own cold session (a fresh browser that
// boots and starts the game again). Per frame: its time, programs linked and their compile wait,
// texture uploads, a visible loading state; per kit event: the worst frame around it and what linked there.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CliError, count as countOf } from './output.mts';
import { launchWebgl, makeRunDir } from './playtest.mts';
import { PLAYWRIGHT_INSTALL_HINT, resolvePlaywright } from './resolve-playwright.mts';
import { findProjectRoot } from './project.mts';
import { toPosix } from './paths.mts';
import { checkKitTarget, closeWhenStuck, editorStepRun, isViteProject, kitUrl, resolveKitTarget, runStep } from './kit-driver.mts';
import type { KitTargetOptions } from './kit-driver.mts';
import { GL_PROBE_SCRIPT, PAD_INIT_SCRIPT, probeRenderer, rendererLine, watchPage } from './page-watch.mts';
import { exampleHints, loadScenarios, selectScenarioNames, targetRecord } from './scenarios.mts';
import { exampleHint, exampleNote, isExample } from './example-scenarios.mts';
import { goneExample, readRuns } from './scenario-runs.mts';
import { describeStep, fileSafeName } from './scenario-spec.mts';
import { contextOptions, DEFAULT_VIEWPORT, parseSizes, SizeError, sizeText } from './viewports.mts';
import { isLoadEvent, lightsKey, lightsText, LOADING_SELECTOR, loadingVisible, programLabel, projectLoadEvents, variantHistory } from './gl-programs.mts';
import { formatKitHitches, readKitHitches } from './kit-hitches.mts';
import { gameState } from './wiki.mts';
import { detectKitEngine } from './kit.mts';
import { latestHitch, newestGameChange, scenarioList } from './hitch-report.mts';
import { errorMessage, isFiniteNumber } from './guards.mts';
import { inBrowserTurn } from './browser-run.mts';
import type { BrowserWaitSeams } from './browser-run.mts';
import { GATE_RUN_ENV } from './gate-run.mts';
// the functions whose text ships into the page, typed by hitch.page.d.mts (which also declares the sampler's window
// global, window.__pixelriverHitch)
import { hitchCallProbe, hitchSampler, resourcesProbe, settledAt } from './hitch.page.mjs';
import type { Page } from 'playwright';
import type { GlProgram } from './gl-programs.mts';
import type { ResolvedPlaywright } from './resolve-playwright.mts';
import type { Viewport } from './viewports.mts';
import type { RendererInfo } from './page-watch.mts';
import type { HitchReport } from '../../kit/playtest-core.js';
import type { HitchResource } from './hitch.page.mjs';
import type { KitHitchesIn } from './kit-hitches.mts';
import type { ParsedStep } from './scenario-spec.mts';

// the report and game-change lookups live in hitch-report.mts (no browser code); their callers import them from here too
export { hitchName, latestHitch, MAX_GAME_ENTRIES, newestGameChange, scenarioList, skippedHitchScenarios } from './hitch-report.mts';
export { settledAt };
export type { HitchResource, LoafRow } from './hitch.page.mjs';

/** The budgets (project.json `perf` may override any of them): ms to a steady title, start input to playable (more
 * with a visible loading state), the longest gameplay frame, and no lit program compiled after playable. */
export const HITCH_BUDGET = Object.freeze({ titleMs: 3000, playableMs: 2000, playableLoadingMs: 5000, frameMs: 50 });
/** A steady frame run: this many frames in a row under this many ms; held this long with no frame over 50 ms. */
export const STEADY = Object.freeze({ frames: 30, ms: 34, holdMs: 3000 });
/** The light budget: lit fragment shaders over this many bytes, or more point plus spot lights than this. */
export const LIGHT_BUDGET = Object.freeze({ fragmentBytes: 60_000, lights: 8 });
/** The variant budget: more distinct lit programs than this. */
export const VARIANT_BUDGET = 12;
/** Image files over this many bytes not compressed for the GPU (KTX2). */
export const BIG_IMAGE_BYTES = 1_000_000;
/** An event's window: from this many frames before the frame it was seen on to this many after. */
export const EVENT_WINDOW = Object.freeze([1, 30]);
/** Texture pixels an event uploads, above the gameplay median of a window, that count as a re-upload. */
export const REUPLOAD_PX = 256 * 256;
const FRAME_MS = 1000 / 60;
const BOOT_TIMEOUT_MS = 90_000;
const PLAYABLE_TIMEOUT_MS = 60_000;
const PLAY_TIMEOUT_MS = 120_000;
const TITLE_DWELL_MS = 2000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const r1 = (n: number) => Math.round(n * 10) / 10;
const secs = (ms: number | null | undefined) => (ms === null || ms === undefined ? '?' : ms >= 1000 ? `${(ms / 1000).toFixed(ms >= 10_000 ? 0 : 1)} s` : `${Math.round(ms)} ms`);
const mb = (b: number) => Math.round(b / 100_000) / 10;

/** The hitch sampler as an init script. */
export const HITCH_SAMPLER_SCRIPT = `(${hitchSampler.toString()})(${settledAt.toString()}, ${loadingVisible.toString()}, ${JSON.stringify(LOADING_SELECTOR)});`;

/**
 * Sampler frames (running counts) as per-frame records: `{ t, dt, links, wait, uploads, uploadPx, uploadMs, loading,
 * heap }` (`heap`: the JS heap in use at the frame, MB, when the browser reports it).
 * `calls` ([t0, t1] of the driver's own kit calls, the sampler's call()) are the driver's time, not the game's: a frame's
 * dt is its wall gap less the calls inside it (`callMs`), as the kit's hitch ring grades its frames.
 */
export function frameDeltas(raw: number[][], calls: number[][] = []) {
  const out = [];
  let c = 0;
  for (let i = 0; i < raw.length; i++) {
    const [t, p, w, u, px, ums, l, h] = raw[i];
    const prev = raw[i - 1];
    let callMs = 0;
    if (prev) {
      while (c < calls.length && calls[c][1] <= prev[0]) c += 1;
      for (let k = c; k < calls.length && calls[k][0] < t; k++) callMs += Math.max(0, Math.min(calls[k][1], t) - Math.max(calls[k][0], prev[0]));
    }
    const wall = prev ? t - prev[0] : 0;
    out.push({ t, dt: prev ? r1(Math.max(0, wall - callMs)) : 0, ...(callMs >= 1 ? { callMs: r1(callMs), wallDt: r1(wall) } : {}), links: prev ? p - prev[1] : 0, wait: prev ? r1(w - prev[2]) : 0, uploads: prev ? u - prev[3] : 0, uploadPx: prev ? px - prev[4] : 0, uploadMs: prev ? r1(ums - prev[5]) : 0, loading: Boolean(l), ...(Number.isFinite(h) && h >= 0 ? { heap: h } : {}) });
  }
  return out;
}

/** A kit call of the driver's through the sampler (timed in the page: frameDeltas takes it off its frame). */
export async function hitchCall(page, method: string, args: unknown[] = [], timeoutMs = 10_000) {
  let timer;
  const run = page.evaluate(hitchCallProbe, [method, args]);
  const cap = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${method}() did not answer within ${Math.round(timeoutMs / 1000)} s`)), timeoutMs);
  });
  try {
    const r = await Promise.race([run, cap]);
    if (r && r.__kit === 'absent') throw new Error(`window.__playtest is not there for ${method}()`);
    if (r && r.__kit === 'nomethod') throw new Error(`the kit in this game has no ${method}(): an older copy? Run "pixelriver kit add".`);
    return r;
  } finally {
    clearTimeout(timer);
  }
}

/** One cold session's kit hitch ring (kit-hitches.mts readKitHitches; null: none read), its scenario and its session. */
type KitRing = { readonly kit: KitHitchesIn | null; readonly scenario?: string | null; readonly session?: unknown };
/**
 * The kit's hitch ring over the cold sessions (each a fresh page with its own ring) as one block: frames, spans over
 * 50/100/250/1000 ms, the worst, the latest hitches (scenario named). Null when no session's kit has the ring.
 */
export function mergeKitFrames(list: readonly KitRing[]) {
  // the filter keeps the sessions whose kit ring is there
  const got = list.filter((x) => x?.kit) as Array<KitRing & { readonly kit: KitHitchesIn }>;
  if (!got.length) return null;
  const over: Record<string, number> = { 50: 0, 100: 0, 250: 0, 1000: 0 };
  let worst = null;
  const hitches = [];
  let seq = 0;
  for (const { kit, scenario } of got) {
    for (const k of Object.keys(over)) over[k] += kit.over?.[k] ?? 0;
    if (kit.worst && (!worst || kit.worst.ms > worst.ms)) worst = { ...kit.worst, ...(scenario ? { scenario } : {}) };
    for (const h of kit.hitches ?? []) hitches.push({ ...h, seq: ++seq, ...(scenario ? { scenario } : {}) });
  }
  // a session that loaded its page again (to its title) has a ring per document: sessions are counted once
  const ids = new Set<unknown>();
  let at = 0;
  for (const x of got) ids.add(x.session ?? `#${at++}`);
  return { sessions: ids.size, thresholdMs: got[0].kit.thresholdMs ?? 50, frames: got.reduce((n, x) => n + (x.kit.frames ?? 0), 0), forMs: got.reduce((n, x) => n + (x.kit.forMs ?? 0), 0), over, worst, hitches: hitches.sort((a, b) => b.ms - a.ms).slice(0, 16).sort((a, b) => a.seq - b.seq) };
}

/** A program as the analysis reads it: the GL probe's record (gl-programs.mts GlProgram) with its time, link order, compile wait and fragment size. */
type HitchProgram = GlProgram & { t: number; n?: number; wait: number; fs: number };
/** A program with its class (classifyPrograms): the light signature it had before, and the scene's. */
type ClassifiedProgram = HitchProgram & { kind: string; from: string | null; scene: string | null };
/** One frame as frameDeltas records it. */
type Frame = ReturnType<typeof frameDeltas>[number];
/** The budgets in force (HITCH_BUDGET and project.json's overrides). */
type Budget = { [K in keyof typeof HITCH_BUDGET]: number };
/** A kit event the sampler saw: its page time and name. */
type HitchMark = { t: number; name: string };
/** One cold session's record as analyzeSession reads it (hitchInput makes these from the run's data). */
type HitchSession = {
  readonly frames?: Frame[];
  readonly marks?: HitchMark[];
  readonly programs?: HitchProgram[];
  readonly loaf?: unknown;
  readonly loafOn?: unknown;
  readonly resources?: HitchResource[];
  readonly kitReadyT?: number | null;
  readonly pressT?: number | null;
  readonly input?: string | null;
  readonly confirmed?: unknown;
  readonly loadingState?: unknown;
  readonly plays?: PlayRecord[];
  readonly scenario?: string | null;
  readonly round?: number;
  readonly renderer?: RendererInfo | null;
};
/** A phase's numbers (boot, Play): its worst frame, programs linked, compile wait, and what made the worst frame. */
type PhaseNumbers = { worstFrameMs: number | null; programs: number; lit: number; compileMs: number; worst?: { t: number; ms: number; programs: number; lit: number; compileMs: number; loadingShown?: true }; causes?: Array<{ id: string; text: string }> };
/** A kit event's occurrence in a play: the frame window around it and what linked in it. */
type EventRec = { t: number; j: number; play: number; ms: number | null; programs: number; lit: number; compileMs: number; uploadPx: number; frames: number; progs: ClassifiedProgram[] };

const median = (v) => {
  const a = v.filter(Number.isFinite).sort((x, y) => x - y);
  return a.length ? a[Math.floor((a.length - 1) / 2)] : null;
};
const inAny = (t: number, wins: Array<[number, number]>) => wins.some(([a, b]) => t > a && t <= b);
const mode = (list: unknown[]) => {
  const m = new Map();
  for (const x of list) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
};
const sigWords = (k: unknown) => lightsText(k === '-' || k === null ? null : String(k).split('/').map(Number));

/**
 * Each program's class, in link order: 'first' (its variant never linked before: an unwarmed variant), 'stale' (linked
 * before only at another light count, now at the scene's: warmed at a stale count), 'light' (relinked at a light count
 * the scene did not draw at a moment before: a light added, removed or hidden), 'again' (the same variant at the same
 * count: released and compiled again). `from` is the signature it had before. The scene's signature is the last lit
 * program's as of the burst before (`burstOf(p)`: the frame a program linked in): one frame relinks many programs.
 * Programs are told apart by key and code (gl-programs variantHistory): two that share a key are two when their code
 * differs.
 */
export function classifyPrograms(programs: HitchProgram[], { burstOf = (p) => p.t }: { burstOf?: (p: HitchProgram) => number } = {}) {
  const history = variantHistory();
  let scene: string | null = null;
  let latest: string | null = null;
  let burst: number | undefined;
  return programs.map((p) => {
    const sig = lightsKey(p.lights);
    const had = history.had(p, sig);
    const b = burstOf(p);
    if (b !== burst) {
      burst = b;
      scene = latest;
    }
    const before = scene;
    let kind = 'first';
    if (had) kind = had.sigs.has(sig) ? 'again' : sig === before ? 'stale' : 'light';
    const from = had ? had.last : null;
    history.add(p, sig);
    if (p.lit) latest = sig;
    return { ...p, kind, from, scene: before };
  });
}

/** A long animation frame as the analysis reads it (loafRecords makes these from the sampler's rows). */
export type Loaf = { t: number; d: number; renderStart: number; styleStart: number; scriptMs: number; forcedMs: number; top: string | null; topMs: number };

/** The sampler's long-animation-frame rows (page data: checked here) as Loaf records. */
export function loafRecords(rows: unknown): Loaf[] {
  const out: Loaf[] = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!Array.isArray(r) || r.length < 8) continue;
    const [t, d, renderStart, styleStart, scriptMs, forcedMs, top, topMs] = r;
    const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
    if (typeof t !== 'number' || !Number.isFinite(t) || !(typeof d === 'number' && d > 0)) continue;
    out.push({ t, d, renderStart: n(renderStart), styleStart: n(styleStart), scriptMs: n(scriptMs), forcedMs: n(forcedMs), top: typeof top === 'string' && top ? top.slice(0, 200) : null, topMs: n(topMs) });
  }
  return out;
}

/**
 * Where a spike frame's time went, by the long animation frames (over 50 ms of main-thread work) that overlap it: its
 * scripts (`scriptMs`, less the style and layout they forced), the page's own style, layout and paint (`renderMs`,
 * from style and layout to the frame's end), layout forced by script (`forcedMs`), the rest of their main-thread time
 * (`otherMs`: work no script or rendering explains, such as a garbage collection between tasks, a decode or a parse;
 * the driver's kit calls taken off), and the frame's time no long animation frame covered (`offMainMs`: the GPU, raster,
 * the compositor, or a busy machine). `heapDropMB`: how far the JS heap in use fell across the frame (a collection).
 * Null when no long animation frame overlaps it.
 */
export type SpikeSplit = { scriptMs: number; renderMs: number; forcedMs: number; otherMs: number; offMainMs: number; top: string | null; topMs: number; heapDropMB: number | null };

export function spikeSplit(frame: { t: number; dt: number; callMs?: number }, prevT: number, loaf: readonly Loaf[], heapDropMB: number | null = null): SpikeSplit | null {
  const over = loaf.filter((e) => e.t < frame.t && e.t + e.d > prevT);
  if (!over.length) return null;
  let script = 0;
  let forced = 0;
  let render = 0;
  let main = 0;
  let top: Loaf | null = null;
  for (const e of over) {
    // the part of the long animation frame inside this frame (one that began in the frame before counts in part)
    const share = Math.min(1, Math.max(0, Math.min(e.t + e.d, frame.t) - Math.max(e.t, prevT)) / e.d);
    main += e.d * share;
    script += e.scriptMs * share;
    forced += e.forcedMs * share;
    if (e.styleStart > 0) render += Math.min(e.d, Math.max(0, e.t + e.d - e.styleStart)) * share;
    if (e.top && (!top || e.topMs > top.topMs)) top = e;
  }
  const pure = Math.max(0, script - forced);
  // the driver's own kit calls are main-thread time too, already taken off the frame (frameDeltas)
  const other = Math.max(0, main - pure - forced - render - (frame.callMs ?? 0));
  // never more main-thread time than the frame took
  const sum = pure + forced + render + other;
  const k = sum > frame.dt && sum > 0 ? frame.dt / sum : 1;
  const r = (x: number) => Math.round(x * k);
  return { scriptMs: r(pure), renderMs: r(render), forcedMs: r(forced), otherMs: r(other), offMainMs: Math.round(Math.max(0, frame.dt - sum * k)), top: top?.top ?? null, topMs: Math.round(top?.topMs ?? 0), heapDropMB: heapDropMB !== null && heapDropMB >= 0.5 ? Math.round(heapDropMB * 10) / 10 : null };
}

/** The cause ids mainThreadCause gives: a spike with one of them carries its split. */
export const MAIN_THREAD_CAUSES: ReadonlySet<string> = new Set(['dom-render', 'script', 'gc', 'main-thread', 'off-main-thread']);

/** A heap fall at least this big (MB) across an unexplained frame reads as a garbage collection in it. */
const GC_DROP_MB = 2;

/** What the split says about a spike, for a frame no program, upload or load explains; `split` null: none overlapped. */
type MainThreadAttribution = { split: SpikeSplit | null; loafOn: boolean | null };

/**
 * The cause of a spike frame no program link, texture upload or load explains, from its split (spikeSplit): the page's
 * style, layout and paint (`dom-render`), a script (`script`), a garbage collection (`gc`: unexplained main-thread time
 * while the heap fell), other main-thread work (`main-thread`), or time off the main thread (`off-main-thread`: no long
 * animation frame covered most of it). A browser that reports no long-animation-frame entries (`loafOn` false) gets the
 * plain main-thread line and says so; data recorded before the sampler kept them (`loafOn` null) gets the plain line.
 */
export function mainThreadCause(dt: number, att: MainThreadAttribution | null): { id: string; text: string } {
  const plain = 'main-thread work: no program linked and no texture uploaded in that frame (game code, garbage collection, a synchronous decode or load)';
  if (!att || att.loafOn === null) return { id: 'main-thread', text: plain };
  if (att.loafOn === false) return { id: 'main-thread', text: `${plain}; this browser reports no long-animation-frame entries, so script, style and layout, paint and garbage collection cannot be told apart here` };
  const sp = att.split;
  const ms = (n: number) => `${Math.round(n)} ms`;
  const main = sp ? sp.scriptMs + sp.renderMs + sp.forcedMs + sp.otherMs : 0;
  const parts = sp ? [`script ${ms(sp.scriptMs)}`, `style, layout and paint ${ms(sp.renderMs + sp.forcedMs)}${sp.forcedMs >= 1 ? ` (${ms(sp.forcedMs)} of it layout forced by script)` : ''}`, `other main-thread work ${ms(sp.otherMs)}`, `off the main thread ${ms(sp.offMainMs)}`] : [];
  const heap = sp?.heapDropMB ? `; the JS heap fell ${sp.heapDropMB} MB across it` : '';
  const longest = sp?.top ? `; the longest script: ${sp.top} (${ms(sp.topMs)})` : '';
  const split = sp ? ` [${parts.join(', ')}${heap}${longest}]` : '';
  if (!sp || main < dt / 2) {
    return { id: 'off-main-thread', text: `not main-thread work: ${sp ? `the long animation frames over it hold ${ms(main)} of its ${ms(dt)}` : `no long animation frame (over 50 ms of main-thread work) covers its ${ms(dt)}`}, so the time went to the GPU, raster or the compositor (a large or blurred layer, a CSS filter, many layers, a big canvas or texture upload), or the machine was busy${split}: look for an overlay or filter that changed in that frame, and run perf hitch again to see whether it comes back` };
  }
  const dom = sp.renderMs + sp.forcedMs;
  if (dom >= sp.scriptMs && dom >= sp.otherMs) {
    return { id: 'dom-render', text: `style, layout and paint of the page: ${ms(dom)} of the ${ms(dt)} frame went to restyling, laying out and painting the DOM (HTML, CSS, SVG)${split}: a DOM or SVG overlay (a HUD, text, a progress strip, markers) changed or moved in that frame and was repainted: draw it on the game's canvas, or move it with transform and opacity only, on its own layer (will-change: transform), so it is not restyled and repainted` };
  }
  if (sp.scriptMs >= sp.otherMs) {
    return { id: 'script', text: `script: ${ms(sp.scriptMs)} of the ${ms(dt)} frame ran in scripts${split}: profile that function (Performance panel) and spread its work over frames or do it at load${sp.heapDropMB !== null && sp.heapDropMB >= GC_DROP_MB ? '; part of it may be a garbage collection inside the script (the heap fell): allocate less per frame' : ''}` };
  }
  if (sp.heapDropMB !== null && sp.heapDropMB >= GC_DROP_MB) {
    return { id: 'gc', text: `garbage collection, likely: ${ms(sp.otherMs)} of the ${ms(dt)} frame was main-thread work outside any script or rendering while the JS heap fell ${sp.heapDropMB} MB${split}: allocate less per frame (reuse objects, arrays and closures in hot loops; no per-frame strings or temporary vectors)` };
  }
  return { id: 'main-thread', text: `main-thread work outside scripts and rendering: ${ms(sp.otherMs)} of the ${ms(dt)} frame${split}: a synchronous image decode or parse, a large DOM or storage write, or a garbage collection the heap reading did not show` };
}

/**
 * What made a spike frame: its programs (by class), texture uploads, a load event, else what the long animation frames
 * over it say (`att`, mainThreadCause: style, layout and paint, a script, a garbage collection, other main-thread
 * work, or time off the main thread). `phase`:
 * 'boot' and 'play' (the start input to playable) are loads themselves: a light-count change there is a warm-up at
 * another count, and a load is no cause. `names` on the unwarmed cause: its programs.
 */
function spikeCauses(f: Frame, progs: ClassifiedProgram[], events: string[], { phase = 'gameplay', loadEvents = [], engine = null, shown = false }: { phase?: string; loadEvents?: unknown[]; engine?: string | null; shown?: boolean } = {}, att: MainThreadAttribution | null = null) {
  const out = [];
  const lit = progs.filter((p) => p.lit);
  const light = lit.filter((p) => p.kind === 'light');
  const loading = phase !== 'gameplay';
  if (light.length) {
    const to = mode(light.map((p) => lightsKey(p.lights)));
    const n = `${light.length} lit program${light.length === 1 ? '' : 's'}`;
    if (loading) {
      const from = mode(light.map((p) => p.from));
      out.push({ id: 'light-count-change', text: `light-count change: ${n} relinked at ${sigWords(to)} after ${light.length === 1 ? 'it was' : 'they were'} linked at ${sigWords(from)} (a warm-up or the title at another light count, or a light added after the warm-up): warm up after the final lights exist and keep the light count fixed from load on` });
    } else {
      const from = mode(light.map((p) => p.scene ?? p.from));
      out.push({ id: 'light-count-change', text: `light-count change: ${n} relinked at ${sigWords(to)} (the scene drew ${sigWords(from)}): a light was added, removed or hidden; keep every light in the scene from load on and set its intensity to 0` });
    }
  }
  const unwarmed = progs.filter((p) => p.kind === 'first' || p.kind === 'stale');
  if (unwarmed.length) {
    const names = [...new Set(unwarmed.map(programLabel))];
    const stale = unwarmed.filter((p) => p.kind === 'stale');
    // the advice in the game's own engine's words (three.js names compileAsync; Phaser and the rest draw once at load);
    // a boot or Play compile while a loading state showed is the warm-up doing its job
    const three = engine === null || engine === 'three';
    const fix = loading
      ? shown
        ? 'compiled behind the loading state, as a warm-up should be (cut the variants if the wait is long)'
        : three
          ? 'compile them behind a loading state (renderer.compileAsync after the final lights exist), or cut the variants'
          : 'compile them behind a loading state (draw every material, texture count and effect once while the loader shows), or cut the variants'
      : three
        ? "warm every effect's material at load, after the final lights exist (renderer.compileAsync)"
        : 'warm every effect at load: draw it once (every texture count it uses) while the loader shows';
    const warmUp = loading && shown;
    out.push({ id: warmUp ? 'warm-up' : 'unwarmed-variant', names, text: `${warmUp ? 'warm-up' : 'unwarmed variant'}: ${unwarmed.length} program${unwarmed.length === 1 ? '' : 's'} first compiled here (${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''})${stale.length ? `; ${stale.length} of them warmed before at another light count (${sigWords(stale[0].from)})` : ''}: ${fix}` });
  }
  const again = progs.filter((p) => p.kind === 'again');
  if (again.length && !light.length && !unwarmed.length) out.push({ id: 'recompiled', text: `recompiled: ${again.length} program${again.length === 1 ? '' : 's'} linked again at the same light count (a material disposed and made again, or its program released): keep effect materials alive and reuse them` });
  if (f.uploadMs >= 20) out.push({ id: 'texture-upload', text: `texture upload: ${Math.round(f.uploadMs)} ms for ${Math.round(f.uploadPx / 1e5) / 10} Mpx in this frame: upload at load, compress (KTX2)` });
  const load = loading ? null : events.find((e) => isLoadEvent(e, loadEvents));
  if (load) out.push({ id: 'section-load', text: `section load (${load}): a load in gameplay without a loading state` });
  if (!out.length) {
    const c = mainThreadCause(f.dt ?? 0, att);
    out.push({ id: c.id, text: c.text });
  }
  return out;
}

/**
 * One browser session's numbers (its own timeline and program log): boot to the title, the start input to playable,
 * the gameplay spikes and late lit programs, the scenarios played in it. `primary`: the session whose boot and Play are
 * the report's (later sessions boot the game again only to play their scenario on a cold program cache).
 */
function analyzeSession(run: HitchSession, budget: Budget, { loadEvents = [], engine = null, round = 1 }: { loadEvents?: unknown[]; engine?: string | null; round?: number } = {}) {
  const frames = run.frames ?? [];
  const ts = frames.map((f) => f.t);
  const marks = (run.marks ?? []).filter((m) => !String(m.name).startsWith('pixelriver:'));
  const idxOf = (t: number) => {
    let lo = 0;
    let hi = ts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (ts[mid] < t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const progs = classifyPrograms([...(run.programs ?? [])].sort((a, b) => a.t - b.t || (a.n ?? 0) - (b.n ?? 0)), { burstOf: (p) => (ts.length ? idxOf(p.t) : p.t) });
  // the long animation frames over a frame, and the heap's fall across it: what a frame no program or upload explains spent
  const loaf: Loaf[] = Array.isArray(run.loaf) ? run.loaf : [];
  const loafOn: boolean | null = typeof run.loafOn === 'boolean' ? run.loafOn : null;
  const attributionAt = (j: number): MainThreadAttribution => {
    const f = frames[j];
    const prev = frames[j - 1];
    if (!f || !prev) return { split: null, loafOn };
    const drop = isFiniteNumber(prev.heap) && isFiniteNumber(f.heap) ? prev.heap - f.heap : null;
    return { split: spikeSplit(f, prev.t, loaf, drop), loafOn };
  };
  const bootFailures = [];
  const playFailures = [];
  const progsIn = (a: number, b: number) => progs.filter((p) => p.t > a && p.t <= b);
  const framesIn = (a: number, b: number) => frames.filter((f) => f.t > a && f.t <= b);
  const sum = (list: ReadonlyArray<Record<string, unknown>>, k: string) => r1(list.reduce((n, x) => n + (Number(x[k]) || 0), 0));
  const worst = (list: Frame[]) => (list.length ? Math.max(...list.map((f) => f.dt)) : null);
  const eventsAt = (j: number) => marks.filter((m) => {
    const k = idxOf(m.t);
    return k >= j - 1 && k <= j + 1;
  }).map((m) => m.name);
  // a phase (boot, Play): its numbers, and what made its worst frame (Play is the biggest freeze, so it is explained too)
  const phase = (a: number, b: number, name: string) => {
    const ps = progsIn(a, b);
    const out: PhaseNumbers = { worstFrameMs: worst(framesIn(a, b)), programs: ps.length, lit: ps.filter((p) => p.lit).length, compileMs: Math.round(sum(ps, 'wait')) };
    let jw = -1;
    for (let j = 1; j < frames.length; j++) if (frames[j].t > a && frames[j].t <= b && (jw < 0 || frames[j].dt > frames[jw].dt)) jw = j;
    if (jw > 0 && frames[jw].dt > budget.frameMs) {
      const wp = progsIn(frames[jw - 1].t, frames[jw].t);
      // a loading state on screen when the long frame began (or still at its end): the compile was behind it
      const shown = Boolean(frames[jw - 1].loading || frames[jw].loading);
      out.worst = { t: Math.round(frames[jw].t), ms: Math.round(frames[jw].dt), programs: wp.length, lit: wp.filter((p) => p.lit).length, compileMs: Math.round(sum(wp, 'wait')), ...(shown ? { loadingShown: true } : {}) };
      out.causes = spikeCauses(frames[jw], wp, eventsAt(jw), { phase: name, loadEvents, engine, shown }, attributionAt(jw)).map(({ names: _n, ...c }) => c);
    }
    return out;
  };

  // boot: navigation to a steady title (held: no frame over 50 ms in the 3 s after it)
  const from = isFiniteNumber(run.kitReadyT) ? run.kitReadyT : 0;
  const pressed = isFiniteNumber(run.pressT);
  // a steady title comes before the start input, held until it at most (what came after the input is Play's)
  const titleT = settledAt(pressed ? ts.filter((t) => t <= run.pressT!) : ts, from, STEADY.frames, STEADY.ms, STEADY.holdMs, budget.frameMs);
  const bootEnd = titleT ?? (pressed ? run.pressT : ts.at(-1) ?? 0);
  const before = (run.resources ?? []).filter((r) => r.start <= bootEnd);
  const byType: Record<string, { files: number; bytes: number }> = {};
  for (const r of before) {
    const ext = (String(r.name).split(/[?#]/)[0].match(/\.([a-z0-9]+)$/i)?.[1] ?? 'other').toLowerCase();
    const b = (byType[ext] ??= { files: 0, bytes: 0 });
    b.files += 1;
    b.bytes += r.bytes ?? 0;
  }
  const boot = { titleMs: titleT === null ? null : Math.round(titleT), kitReadyMs: isFiniteNumber(run.kitReadyT) ? Math.round(run.kitReadyT) : null, ...phase(0, bootEnd, 'boot'), fetchedMB: mb(before.reduce((n, r) => n + (r.bytes ?? 0), 0)), byType: Object.fromEntries(Object.entries(byType).sort((a, b) => b[1].bytes - a[1].bytes).map(([k, v]) => [k, { files: v.files, MB: mb(v.bytes) }])) };
  if (boot.titleMs === null) bootFailures.push(`title: never steady (${STEADY.frames} frames under ${STEADY.ms} ms in a row, held ${secs(STEADY.holdMs)})`);
  else if (boot.titleMs > budget.titleMs) bootFailures.push(`title ${secs(boot.titleMs)} (budget ${secs(budget.titleMs)})`);

  // Play: the start input to a steady playable frame
  let playT: number | null = null;
  let play: ({ input: string | null; confirmed: unknown; playableMs: number | null; loadingShown: boolean } & PhaseNumbers) | null = null;
  if (isFiniteNumber(run.pressT)) {
    playT = run.confirmed === false ? null : settledAt(ts, run.pressT, STEADY.frames, STEADY.ms, STEADY.holdMs, budget.frameMs);
    const end = playT ?? ts.at(-1) ?? run.pressT;
    const loadingShown = Boolean(run.loadingState) || framesIn(run.pressT, end).some((f) => f.loading);
    play = { input: run.input ?? null, confirmed: run.confirmed ?? null, playableMs: playT === null ? null : Math.round(playT - run.pressT), loadingShown, ...phase(run.pressT, end, 'play') };
    const cap = loadingShown ? budget.playableLoadingMs : budget.playableMs;
    if (run.confirmed === false) playFailures.push(`the start input (${run.input}) changed nothing: no kit event and no screen change (pass --start)`);
    else if (play.playableMs === null) playFailures.push('playable: never steady after the start input');
    else if (play.playableMs > cap) playFailures.push(`playable ${secs(play.playableMs)} after ${run.input ?? 'the start input'} (budget ${secs(cap)}${loadingShown ? ' with a loading state' : '; 5 s with a visible loading state'})`);
  }

  // gameplay: after playable, outside the scenarios' injects (and a step's inject or restore) until they settle
  const settles: Array<[number, number]> = [];
  for (const p of run.plays ?? []) {
    if (isFiniteNumber(p.injectT)) settles.push([p.injectT - 1, isFiniteNumber(p.settledT) ? p.settledT : p.injectT]);
    for (const [a, b] of p.settles ?? []) if (Number.isFinite(a)) settles.push([a - 1, Number.isFinite(b) ? b : a]);
  }
  const gameStart = playT ?? (run.plays?.length ? Math.min(...run.plays.map((p) => p.injectT ?? p.startT ?? Infinity)) : null);
  const gameplay = (t: number) => gameStart !== null && t > gameStart && !inAny(t, settles);
  // loads in gameplay: a load event (a section, a level; the game's own perf.loadEvents) or a visible loading state,
  // until the next steady run; `shown`: a loading state showed in it
  const loads: Array<[number, number]> = [];
  const steadyAfter = (t: number) => settledAt(ts, t, STEADY.frames, STEADY.ms, 0, budget.frameMs) ?? ts.at(-1) ?? t;
  for (const m of marks) if (isLoadEvent(m.name, loadEvents)) loads.push([m.t - 2 * FRAME_MS, steadyAfter(m.t)]);
  for (let j = 0; j < frames.length; j++) {
    if (!frames[j].loading || (j > 0 && frames[j - 1].loading)) continue;
    let k = j;
    while (k + 1 < frames.length && frames[k + 1].loading) k += 1;
    loads.push([frames[j].t - 2 * FRAME_MS, steadyAfter(frames[k].t)]);
  }
  const shownLoads = loads.filter(([a, b]) => frames.some((f) => f.loading && f.t >= a && f.t <= b));
  const inShownLoad = (t: number) => shownLoads.some(([a, b]) => t > a && t <= b);

  // spikes: gameplay frames over the frame budget, each with its causes
  const spikes = [];
  for (let j = 1; j < frames.length; j++) {
    const f = frames[j];
    if (f.dt <= budget.frameMs || !gameplay(f.t)) continue;
    const ps = progsIn(frames[j - 1].t, f.t);
    const ev = eventsAt(j);
    const att = attributionAt(j);
    const causes = spikeCauses(f, ps, ev, { loadEvents, engine }, att);
    const split = causes.some((c) => MAIN_THREAD_CAUSES.has(c.id)) ? att.split : null;
    const load = ev.some((e) => isLoadEvent(e, loadEvents));
    const shown = frames.slice(Math.max(0, j - 2), j + 1).some((x) => x.loading);
    const exempt = load && shown && f.dt <= budget.playableLoadingMs;
    const pl = (run.plays ?? []).find((p) => f.t > (p.injectT ?? p.startT ?? -Infinity) && f.t <= (p.endT ?? Infinity) + 1000);
    spikes.push({ t: Math.round(f.t), ms: Math.round(f.dt), events: [...new Set(ev)], ...(pl ? { scenario: pl.scenario, play: pl.play } : {}), ...(round > 1 ? { round } : {}), programs: ps.length, lit: ps.filter((p) => p.lit).length, compileMs: Math.round(sum(ps, 'wait')), uploadMs: Math.round(f.uploadMs), ...(exempt ? { exempt: 'a load behind a loading state' } : {}), ...(split ? { split } : {}), causes });
  }
  // lit programs compiled after playable: not inside a load shown behind a loading state; those that stalled (a compile
  // wait over a frame, or their frame over the budget) count, the rest compiled in the background or quickly here
  const late = progs.filter((p) => p.lit && gameplay(p.t) && !inShownLoad(p.t));
  const stalled = late.filter((p) => (p.wait ?? 0) > FRAME_MS || (frames[idxOf(p.t)]?.dt ?? 0) > budget.frameMs);
  const quiet = late.filter((p) => !stalled.includes(p));

  // events: first use against repeats, per scenario and event name
  const gameFrames = frames.filter((f) => gameplay(f.t));
  const windowPx = (lo: number, hi: number) => frames.slice(lo, hi + 1).reduce((n, f) => n + (f.uploadPx || 0), 0);
  const basePx = median(gameFrames.map((f) => f.uploadPx || 0));
  const scenarios = [];
  const reuploads: Array<{ event: string; with: string[]; at: string; scenario: string; px: number }> = [];
  for (const name of [...new Set((run.plays ?? []).map((p) => p.scenario))]) {
    // the loop runs over run.plays's own scenarios, so run.plays is there
    const plays = run.plays!.filter((p) => p.scenario === name);
    const wanted = plays[0]?.events ?? null;
    const occ: Array<HitchMark & { play: number; j: number }> = [];
    for (const p of plays) {
      const a = isFiniteNumber(p.settledT) ? p.settledT : p.injectT ?? p.startT;
      const b = (p.endT ?? Infinity) + 600;
      for (const m of marks) if (m.t > a && m.t <= b && gameplay(m.t) && (!wanted || wanted.includes(m.name))) occ.push({ ...m, play: p.play, j: idxOf(m.t) });
    }
    occ.sort((x, y) => x.t - y.t);
    const byName = new Map<string, EventRec[]>();
    const lastAt = new Map<string, number>();
    for (const m of occ) {
      const j = m.j;
      // the same event several times in one frame (two hits from one blast) is one occurrence
      if (lastAt.get(m.name) === j) continue;
      lastAt.set(m.name, j);
      // its window: the frame before to EVENT_WINDOW[1] frames after, ending before the next tracked event's own frames
      // (events within 2 frames of it come with it: one blast's hits and kills): a later event's spike is its own
      const next = occ.find((x) => x.j >= j + 3);
      const lo = Math.max(1, j - EVENT_WINDOW[0]);
      const hi = Math.min(frames.length - 1, j + EVENT_WINDOW[1], next ? Math.max(j + 1, next.j - 2) : Infinity);
      const win = frames.slice(lo, hi + 1);
      const ms = win.length ? Math.max(...win.map((f) => f.dt)) : null;
      const ps = progsIn(frames[lo - 1]?.t ?? m.t - 50, frames[hi]?.t ?? m.t + 500);
      const rec = { t: Math.round(m.t), j, play: m.play, ms: ms === null ? null : Math.round(ms), programs: ps.length, lit: ps.filter((p) => p.lit).length, compileMs: Math.round(sum(ps, 'wait')), uploadPx: windowPx(lo, hi), frames: hi - lo + 1, progs: ps };
      const list = byName.get(m.name) ?? [];
      list.push(rec);
      byName.set(m.name, list);
    }
    const events = [];
    for (const [ev, list] of byName) {
      const [first, ...rest] = list;
      const repeat = rest.length ? rest.reduce((a, b) => ((b.ms ?? 0) > (a.ms ?? 0) ? b : a)) : null;
      const firstCauses = (first.ms ?? 0) > budget.frameMs ? spikeCauses(frames[first.j] ?? {}, first.progs, [ev], { loadEvents, engine }, attributionAt(first.j)).map((c) => c.id) : [];
      const strip = ({ progs: _p, j: _j, frames: _f, ...r }: EventRec) => r;
      events.push({
        name: ev,
        count: list.length,
        first: { ...strip(first), names: [...new Set(first.progs.map(programLabel))].slice(0, 6), causes: firstCauses },
        ...(repeat ? { repeat: { ...strip(repeat), count: rest.length, clean: (repeat.ms ?? 0) <= budget.frameMs }, firstMinusRepeatMs: (first.ms ?? 0) - (repeat.ms ?? 0) } : {}),
      });
      if (list.length >= 2 && list.every((x) => x.uploadPx - basePx * x.frames >= REUPLOAD_PX)) {
        // events that always come together (a blast's hits and kills) are one line
        const at = list.map((x) => x.j).join(',');
        const same = reuploads.find((r) => r.at === at && r.scenario === name);
        if (same) same.with.push(ev);
        else reuploads.push({ event: ev, with: [], at, scenario: name, px: Math.round(median(list.map((x) => x.uploadPx - basePx * x.frames))) });
      }
    }
    events.sort((a, b) => (b.first.ms ?? 0) - (a.first.ms ?? 0));
    // an event of the first play that the second never reached: its repeat is not measured (an inject that does not
    // reset the whole game, or a real-time play that went another way)
    const unrepeated = plays.length > 1 ? events.filter((e) => !occ.some((m) => m.name === e.name && m.play > 1)).map((e) => e.name) : [];
    // the scenario's declared hitch events that never fired in gameplay: nothing measured them
    const missing = wanted ? wanted.filter((n) => !byName.has(n)) : [];
    // those of them that did fire inside a play, in frames the measurement leaves out (an inject settling)
    const inPlay = (t: number) => plays.some((p) => t >= (p.injectT ?? p.startT ?? Infinity) && t <= (p.endT ?? Infinity) + 600);
    const settling = missing.filter((n) => marks.some((m) => m.name === n && inPlay(m.t)));
    scenarios.push({ name, plays: plays.map((p) => ({ play: p.play, settleMs: isFiniteNumber(p.settledT) && isFiniteNumber(p.injectT) ? Math.round(p.settledT - p.injectT) : null, ...(p.error ? { error: p.error } : {}) })), events, ...(missing.length ? { missing } : {}), ...(settling.length ? { settling } : {}), ...(unrepeated.length ? { unrepeated } : {}) });
  }
  const loadingFrames = gameFrames.filter((f) => f.loading).length;
  return { boot, play, bootFailures, playFailures, spikes, stalled, quiet, scenarios, reuploads, progs, gameFrames: gameFrames.length, loadingFrames };
}

/** A hitch run's data: one session's record, or `sessions` (one record per fresh browser), with the budgets, load events, engine and notes. */
export type HitchRun = HitchSession & { readonly budget?: Partial<Budget>; readonly loadEvents?: unknown[]; readonly engine?: string | null; readonly notes?: string[]; readonly sessions?: HitchSession[] };

/**
 * The hitch report from a run's data. `run`: `frames` (frameDeltas records), `marks` [{ t, name }] (kit events; names
 * starting "pixelriver:" are the run's own), `programs` (the GL probe's log), `resources` [{ name, bytes, start }], `renderer`,
 * `kitReadyT` (or the first draw without the kit), `pressT`, `input`, `confirmed`, `loadingState` (the kit said a
 * loading screen showed), `plays` [{ scenario, play, injectT, settledT, endT, events, settles? }], `budget`,
 * `loadEvents` (the game's own, project.json perf.loadEvents), `scenario` (the hitch scenario the session boots for, or
 * null). Or `sessions`: one such record per fresh browser (the
 * first boots and plays the first hitch scenario, each later one boots again for its own scenario, so every scenario's
 * first use is a first use); the report's boot and Play are the first session's. A session with `round` 2 or more is
 * one played again in a later round (a fresh browser on the same build): it adds its gameplay spikes, each marked with
 * its round, and whether a spike comes back in every round (`recurrence`); everything else is the first round's.
 */
export function analyzeHitch(run: HitchRun) {
  const budget = { ...HITCH_BUDGET, ...(run.budget ?? {}) };
  const loadEvents = run.loadEvents ?? [];
  const every = Array.isArray(run.sessions) && run.sessions.length ? run.sessions : [run];
  const roundOf = (x: { round?: unknown }): number => (typeof x.round === 'number' && Number.isInteger(x.round) && x.round > 1 ? x.round : 1);
  const firstRound = every.filter((x) => roundOf(x) === 1);
  const sessions = firstRound.length ? firstRound : every;
  const parts = sessions.map((s) => analyzeSession(s, budget, { loadEvents, engine: run.engine ?? null }));
  const later = every.filter((x) => !sessions.includes(x));
  const laterParts = later.map((x) => analyzeSession(x, budget, { loadEvents, engine: run.engine ?? null, round: roundOf(x) }));
  const [main] = parts;
  const renderer = run.renderer ?? sessions[0].renderer ?? null;
  const software = renderer?.software !== false;
  const failures = [...main.bootFailures, ...main.playFailures];
  const notes = [...(run.notes ?? [])];
  // each session's spikes (a later round's marked with it), and in how many rounds each play's spikes came back
  const runs: RoundRun[] = [...sessions.map((x, k) => ({ scenario: x.scenario ?? null, round: 1, spikes: parts[k].spikes })), ...later.map((x, k) => ({ scenario: x.scenario ?? null, round: roundOf(x), spikes: laterParts[k].spikes }))];
  const rounds = Math.max(...runs.map((r) => r.round));
  const recurrence = rounds > 1 ? spikeRecurrence(runs) : [];
  const spikes = [...parts, ...laterParts].flatMap((p) => p.spikes);
  const counted = spikes.filter((s) => !s.exempt);
  if (counted.length) {
    const w = counted.reduce((a, b) => (b.ms > a.ms ? b : a));
    failures.push(`${counted.length} gameplay frame${counted.length === 1 ? '' : 's'} over ${budget.frameMs} ms${rounds > 1 ? ` in ${rounds} rounds` : ''} (worst ${secs(w.ms)}${w.events.length ? ` at ${w.events.slice(0, 2).join(', ')}` : ''}${w.scenario ? ` in ${w.scenario}` : ''})`);
  }
  for (const r of recurrence) {
    const where = recurWhere(r);
    if (r.seen < r.of) notes.push(`a spike that comes and goes: ${where} spiked in ${r.seen} of ${r.of} rounds (the same build, a fresh browser each round), so one green run does not prove it fixed: after a fix, run pixelriver perf hitch --rounds 3`);
    else notes.push(`a steady spike: ${where} spiked in every one of ${r.of} rounds`);
  }
  const lateLit = parts.flatMap((p) => p.stalled);
  const quiet = parts.flatMap((p) => p.quiet);
  if (lateLit.length) failures.push(`${lateLit.length} lit program${lateLit.length === 1 ? '' : 's'} compiled after playable (${[...new Set(lateLit.map(programLabel))].slice(0, 3).join(', ')}${lateLit.length > 3 ? ', …' : ''})`);
  if (quiet.length) notes.push(`${quiet.length} lit program${quiet.length === 1 ? '' : 's'} linked after playable without a stall here (${[...new Set(quiet.map(programLabel))].slice(0, 3).join(', ')}${quiet.length > 3 ? ', …' : ''}): compiled in the background (compileAsync) or quickly on this GPU; a slower one may stall on ${quiet.length === 1 ? 'it' : 'them'}: warm ${quiet.length === 1 ? 'it' : 'them'} at load`);
  const scenarios = parts.flatMap((p) => p.scenarios);
  const reuploads = parts.flatMap((p) => p.reuploads);
  // a scenario that did not play through, or whose events never fired, measured nothing of what it is there for
  for (const s of scenarios) {
    for (const p of s.plays) if (p.error) failures.push(`scenario ${s.name}${s.plays.length > 1 ? ` play ${p.play}` : ''} did not play through: ${p.error}`);
    // a declared event that fired only while an inject settled did fire: it needs a step to trigger it, not a fix in the game
    const settling = s.settling ?? [];
    const never = (s.missing ?? []).filter((n) => !settling.includes(n));
    const one = (list: unknown[]) => list.length === 1;
    if (settling.length) failures.push(`scenario ${s.name}: hitch event${one(settling) ? '' : 's'} ${settling.join(', ')} fired only while the inject settled, so ${one(settling) ? 'it was' : 'they were'} not measured: trigger ${one(settling) ? 'it' : 'them'} from a step`);
    if (!s.events.length && !settling.length) failures.push(`scenario ${s.name}: ${never.length ? `none of its hitch events (${never.join(', ')})` : 'no kit event'} fired in real time, so nothing in it was measured`);
    else if (never.length) failures.push(`scenario ${s.name}: hitch event${one(never) ? '' : 's'} ${never.join(', ')} never fired in real time, so ${one(never) ? 'it was' : 'they were'} not measured`);
  }
  // a session that boots for a scenario but never reaches playable plays nothing (its own boot and Play are not the report's)
  sessions.forEach((s, k) => {
    if (!s.scenario || (s.plays ?? []).length) return;
    const why = parts[k].playFailures[0] ?? parts[k].bootFailures[0] ?? 'it never reached playable';
    failures.push(`scenario ${s.scenario}: not played (session ${k + 1}: ${why})`);
  });
  // an element matching the loading selectors that stays visible through play makes every frame a load: the late-compile
  // check and the frame budget exempt loads behind a loading state
  const gameFrames = parts.reduce((n, p) => n + p.gameFrames, 0);
  const loadingFrames = parts.reduce((n, p) => n + p.loadingFrames, 0);
  if (gameFrames >= 60 && loadingFrames / gameFrames >= 0.9) notes.push(`a loading state showed on ${Math.round((loadingFrames / gameFrames) * 100)}% of the gameplay frames (a visible element matching ${LOADING_SELECTOR}): loads behind a loading state are exempt, so hide it once play starts or the late-compile and frame checks see little`);

  // budgets that are not one frame: lights, variants, what loads before the title, images, re-uploads
  const budgets = [];
  const litProgs = parts.flatMap((p) => p.progs).filter((p) => p.lit);
  if (litProgs.length) {
    const sig = mode(litProgs.map((p) => lightsKey(p.lights)));
    const [pt, sp] = String(sig).split('/').map(Number);
    const maxLights = Math.max(...litProgs.map((p) => (p.lights?.[0] ?? 0) + (p.lights?.[1] ?? 0)));
    const fsMed = median(litProgs.map((p) => p.fs));
    const waitMed = median(litProgs.filter((p) => p.wait > 1).map((p) => p.wait));
    if (fsMed > LIGHT_BUDGET.fragmentBytes || maxLights > LIGHT_BUDGET.lights) {
      budgets.push({ id: 'light-budget', text: `light budget: ${pt} point + ${sp} spot lights${maxLights !== pt + sp ? ` (up to ${maxLights} point and spot in one program)` : ''} make lit programs about ${Math.round(fsMed / 1000)} KB of fragment shader${waitMed !== null ? `, a median ${Math.round(waitMed)} ms each to compile cold here` : ''} (budget: ${LIGHT_BUDGET.lights} point+spot, ${Math.round(LIGHT_BUDGET.fragmentBytes / 1000)} KB): fake the extra practicals (emissive plus a light-pool decal, a baked lightmap) and keep the light count fixed` });
    }
    const variants = new Map();
    for (const p of litProgs) {
      const id = p.src ? `${p.key}#${p.src}` : p.key;
      if (!variants.has(id)) variants.set(id, p);
    }
    if (variants.size > VARIANT_BUDGET) {
      const names = [...new Set([...variants.values()].map((p) => p.name || p.type).filter(Boolean))].sort((a, b) => b.length - a.length);
      budgets.push({ id: 'variant-budget', text: `variant budget: ${variants.size} distinct lit programs (budget ${VARIANT_BUDGET}), each compiled on its own: ${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}: one program per look; per-material values go in uniforms, not baked into the shader or a customProgramCacheKey per material` });
    }
  }
  // every session's files (each scenario plays in its own cold session), each URL once; boot MB is the first session's
  const byUrl = new Map<string, { name: string; bytes: number }>();
  for (const s of sessions) {
    const list: Array<{ name: string; bytes: number }> = s.resources ?? [];
    for (const r of list) if ((r.bytes ?? 0) > (byUrl.get(r.name)?.bytes ?? -1)) byUrl.set(r.name, r);
  }
  const resources = [...byUrl.values()];
  const boot = main.boot;
  if (boot.fetchedMB > 0) {
    const kinds = Object.entries(boot.byType).slice(0, 4).map(([k, v]) => `${v.files} ${k.toUpperCase()} ${v.MB} MB`).join(', ');
    budgets.push({ id: 'boot-mb', text: `boot: ${boot.fetchedMB} MB fetched before the title (${kinds})${boot.fetchedMB > 25 ? ': stream what the title does not show after it, compress textures (KTX2) and models (pixelriver model optimize)' : ''}` });
  }
  const images = resources.filter((r) => /\.(png|jpe?g)(?:[?#]|$)/i.test(r.name) && (r.bytes ?? 0) > BIG_IMAGE_BYTES).sort((a, b) => b.bytes - a.bytes);
  if (images.length) {
    const short = (n: string) => String(n).split(/[?#]/)[0].replace(/^.*\/assets\//, '').replace(/^https?:\/\/[^/]+\//, '');
    budgets.push({ id: 'big-images', text: `images: ${images.length} PNG/JPG file${images.length === 1 ? '' : 's'} over ${mb(BIG_IMAGE_BYTES)} MB not in KTX2 (${mb(images.reduce((n, r) => n + r.bytes, 0))} MB): ${images.slice(0, 4).map((r) => `${short(r.name)} ${mb(r.bytes)} MB`).join(', ')}${images.length > 4 ? ', …' : ''}: compress them for the GPU (KTX2)` });
  }
  for (const r of reuploads) budgets.push({ id: 'reupload', text: `texture re-uploaded at every ${r.event}${r.with.length ? ` (with ${r.with.join(', ')})` : ''} in ${r.scenario}: about ${Math.round(r.px / 1e3)}k px each time, first use and repeats: a texture cloned or flagged needsUpdate per event; share one texture and move its UVs instead` });

  // the causes in one list: Play's and boot's worst frames, each gameplay spike's (one line per cause, the worst spike's
  // words, with the programs the other spikes first compiled), then the budget lines; the worst first
  const tally = new Map<string, { id: string; text: string; spikes: number; worstMs: number; names: string[]; worstNames: string[] }>();
  for (const s of counted) for (const c of s.causes) {
    const t = tally.get(c.id) ?? { id: c.id, text: c.text, spikes: 0, worstMs: 0, names: [], worstNames: [] };
    t.spikes += 1;
    if (s.ms > t.worstMs) [t.worstMs, t.text, t.worstNames] = [s.ms, c.text, c.names ?? []];
    for (const n of c.names ?? []) if (!t.names.includes(n)) t.names.push(n);
    tally.set(c.id, t);
  }
  const RANK = ['light-count-change', 'unwarmed-variant', 'recompiled', 'section-load', 'texture-upload', 'dom-render', 'script', 'gc', 'main-thread', 'off-main-thread'];
  const spikeCausesList = [...tally.values()].map(({ names, worstNames, ...t }) => {
    const others = names.filter((n) => !worstNames.includes(n));
    return others.length ? { ...t, text: `${t.text}; the other spikes first compiled ${others.slice(0, 4).join(', ')}${others.length > 4 ? ` and ${others.length - 4} more` : ''}` } : t;
  });
  const phaseCauses = [];
  for (const [label, ph] of [['Play', main.play], ['boot', boot]] as const) {
    if (!ph?.worst || !ph.causes?.length) continue;
    for (const c of ph.causes) phaseCauses.push({ id: `${label.toLowerCase()}:${c.id}`, text: `${label} (its ${secs(ph.worst.ms)} frame): ${c.text}`, worstMs: ph.worst.ms });
  }
  const causes: Array<{ id: string; text: string; worstMs?: number; spikes?: number }> = [...[...phaseCauses, ...spikeCausesList].sort((a, b) => b.worstMs - a.worstMs || RANK.indexOf(a.id) - RANK.indexOf(b.id)), ...budgets];
  if (renderer?.software === true) notes.push('rendered on SwiftShader (software WebGL): times are not a player\'s, so nothing here is measured against the budgets (run it on a machine with a GPU); the program counts, light signatures and causes still hold');
  else if (software) notes.push(`the WebGL renderer could not be read (${renderer?.error ?? (renderer?.webgl === null ? 'no WebGL in this browser' : 'no renderer probe')}): it may be software, so nothing here is measured against the budgets`);
  const verdict = software ? 'not-measured' : failures.length ? 'not-green' : 'green';
  return {
    verdict,
    green: verdict === 'green',
    renderer,
    budget,
    boot,
    ...(main.play ? { play: main.play } : {}),
    ...(parts.length > 1 ? { sessions: parts.map((p, k) => ({ session: k + 1, scenarios: p.scenarios.map((s) => s.name), titleMs: p.boot.titleMs, playableMs: p.play?.playableMs ?? null })) } : {}),
    ...(rounds > 1 ? { rounds, recurrence } : {}),
    scenarios,
    spikes: spikes.slice(0, 200),
    lateLit: lateLit.slice(0, 50).map((p) => ({ t: Math.round(p.t), program: programLabel(p), lights: lightsText(p.lights), kind: p.kind, compileMs: Math.round(p.wait ?? 0) })),
    ...(quiet.length ? { lateLitQuiet: quiet.length } : {}),
    failures,
    causes,
    // a note several sessions or rounds made once
    notes: [...new Set(notes)],
  };
}

/** A session's gameplay spikes and the round it ran in (analyzeHitch: later rounds play a session again). */
type RoundRun = { scenario: string | null; round: number; spikes: Array<{ exempt?: unknown; scenario?: string; play?: number }> };
/** Where spikes were seen: a scenario's play (0: outside its plays, after playable) and how many rounds of how many. */
export type Recurrence = { scenario: string | null; play: number; seen: number; of: number };

/**
 * For each scenario play (and the gameplay outside the plays) that spiked in some round: in how many of the rounds that
 * ran its session it spiked (a counted spike, not one exempt behind a loading state). A play that spiked in only some
 * rounds is a spike that comes and goes.
 */
export function spikeRecurrence(runs: readonly RoundRun[]): Recurrence[] {
  const ran = new Map<string, Set<number>>();
  for (const r of runs) ran.set(r.scenario ?? '', (ran.get(r.scenario ?? '') ?? new Set<number>()).add(r.round));
  const seen = new Map<string, { scenario: string | null; play: number; rounds: Set<number> }>();
  for (const r of runs) {
    for (const sp of r.spikes) {
      if (sp.exempt) continue;
      const scenario = sp.scenario ?? r.scenario;
      const play = sp.play ?? 0;
      const key = `${scenario ?? ''}\u0000${play}`;
      const e = seen.get(key) ?? { scenario, play, rounds: new Set<number>() };
      e.rounds.add(r.round);
      seen.set(key, e);
    }
  }
  return [...seen.values()].map((e) => ({ scenario: e.scenario, play: e.play, seen: e.rounds.size, of: ran.get(e.scenario ?? '')?.size ?? e.rounds.size })).filter((e) => e.of > 1);
}

/** " [1 of 2 rounds]" for a spike whose play's spikes came back in some rounds (the report's recurrence), else ''. */
function seenIn(recurrence: readonly Recurrence[] | undefined, sp: { scenario?: string; play?: number }): string {
  const r = (recurrence ?? []).find((x) => (x.scenario ?? undefined) === (sp.scenario ?? undefined) && x.play === (sp.play ?? 0));
  return r ? ` [${r.seen} of ${r.of} rounds]` : '';
}

/** A recurrence's place in words: "finale (first use)", "finale (repeat)", "the gameplay after playable". */
const recurWhere = (r: Recurrence) => (r.scenario ? `${r.scenario} (${r.play === 1 ? 'first use' : r.play === 2 ? 'repeat' : r.play ? `play ${r.play}` : 'outside its plays'})` : 'the gameplay after playable');

/** The verdict line's words. */
const VERDICT: Record<string, string> = { green: 'green', 'not-green': 'NOT green', 'not-measured': 'not measured (software renderer)' };
/** A verdict in words; `software`: the renderer's flag (null when it could not be read). */
const verdictText = (verdict: string, software: unknown) => (verdict === 'not-measured' && software !== true ? 'not measured (renderer unknown)' : VERDICT[verdict] ?? verdict);

/** A hitch report as formatHitch reads it: the analysis with where and how the run was made. */
type HitchReportText = ReturnType<typeof analyzeHitch> & { readonly target?: { url: string; kind: string } | null; readonly size?: string; readonly kit?: ReturnType<typeof mergeKitFrames>; readonly kitAbsent?: boolean; readonly outDir?: string | null };

/** The hitch report as text: the verdict, title, Play, each scenario's events (first use / repeat), causes, notes. */
export function formatHitch(r: HitchReportText, cwd: string) {
  const rel = (f: string) => toPosix(path.relative(cwd, f)) || f;
  const lines = [`perf hitch: ${verdictText(r.verdict, r.renderer?.software ?? null)}${r.target ? ` on ${r.target.url} (${r.target.kind})` : ''}${r.size ? `, ${r.size}` : ''}, a cold browser (fresh profile) in the game's own loop${r.sessions && r.sessions.length > 1 ? `; each hitch scenario in its own (${r.sessions!.length} sessions)` : ''}${r.rounds && r.rounds > 1 ? `; ${r.rounds} rounds` : ''}`];
  const rl = rendererLine(r.renderer);
  if (rl) lines.push(rl);
  const why = (ph: PhaseNumbers | null | undefined) => (ph?.causes?.length ? `; ${ph.causes[0].text}${ph.causes.length > 1 ? ` (and ${ph.causes.length - 1} more cause${ph.causes.length === 2 ? '' : 's'} below)` : ''}` : '');
  const b = r.boot;
  if (b) lines.push(`title: ${b.titleMs === null ? 'never steady' : secs(b.titleMs)} (budget ${secs(r.budget.titleMs)}); boot: ${b.programs} programs linked (${b.lit} lit), ${secs(b.compileMs)} of compile, worst frame ${secs(b.worstFrameMs)}, ${b.fetchedMB} MB fetched${why(b)}`);
  if (r.play) {
    const p = r.play;
    lines.push(`play: ${p.input ?? 'start'} -> playable ${p.playableMs === null ? 'never steady' : secs(p.playableMs)} (budget ${secs(p.loadingShown ? r.budget.playableLoadingMs : r.budget.playableMs)}${p.loadingShown ? ', a loading state showed' : ', no loading state seen'}): worst frame ${secs(p.worstFrameMs)}${p.worst ? ` (${p.worst.programs} programs, ${p.worst.lit} lit, in it)` : ''}, ${p.programs} programs (${p.lit} lit), ${secs(p.compileMs)} of compile${why(p)}`);
  }
  for (const s of r.scenarios ?? []) {
    // a first use that spiked on programs names them (the causes list keeps one line per cause)
    const evs = s.events.slice(0, 6).map((e) => {
      const progs = !e.first.lit ? '' : e.first.programs > e.first.lit ? `${e.first.programs} programs, ${e.first.lit} lit` : `${e.first.lit} lit program${e.first.lit === 1 ? '' : 's'}`;
      const named = progs && e.first.causes?.some((c) => c === 'unwarmed-variant' || c === 'light-count-change') && e.first.names?.length ? `${progs}: ${e.first.names.slice(0, 3).join(', ')}${e.first.names.length > 3 ? ', …' : ''}` : progs;
      return `${e.name} ${secs(e.first.ms)}${e.repeat ? ` / ${secs(e.repeat.ms)}` : ''}${named ? ` (${named})` : ''}`;
    });
    lines.push(`scenario ${s.name} (${s.plays.length === 1 ? 'played once' : 'first use / repeat'}): ${evs.length ? evs.join('; ') : 'no kit event seen'}${s.plays.some((p) => p.error) ? `; ${s.plays.find((p) => p.error)!.error}` : ''}`);
    if (s.unrepeated?.length) lines.push(`  not repeated: the second play never reached ${s.unrepeated.join(', ')} (its inject may not reset the whole game), so those repeats are not measured`);
  }
  const counted = (r.spikes ?? []).filter((s) => !s.exempt);
  if (counted.length) lines.push(`gameplay spikes over ${r.budget.frameMs} ms: ${counted.length}: ${counted.slice().sort((a, b) => b.ms - a.ms).slice(0, 5).map((s) => `${secs(s.ms)}${s.events.length ? ` at ${s.events.slice(0, 2).join(', ')}` : ''}${s.scenario ? ` (${s.scenario}${s.play && s.play > 1 ? ' repeat' : ''}${s.round ? `, round ${s.round}` : ''})` : s.round ? ` (round ${s.round})` : ''}${seenIn(r.recurrence, s)}`).join(', ')}`);
  if (r.causes?.length) {
    lines.push('causes:');
    for (const c of r.causes) lines.push(`  - ${c.text}${c.spikes ? ` [${c.spikes} spike${c.spikes === 1 ? '' : 's'}]` : ''}`);
  }
  for (const f of r.failures ?? []) lines.push(`over budget: ${f}`);
  if (r.kit) lines.push(`${formatKitHitches(r.kit)}${r.kit.sessions > 1 ? ` (${r.kit.sessions} sessions)` : ''}; the gate's numbers are the frame sampler's above (playtest.md section 8)`);
  else if (r.kitAbsent) lines.push(formatKitHitches(null));
  for (const n of r.notes ?? []) lines.push(`note: ${n}`);
  if (r.outDir) lines.push(`report: ${rel(path.join(r.outDir, 'hitch.json'))}`);
  lines.push(`hitch: ${verdictText(r.verdict, r.renderer?.software ?? null)}`);
  return lines.join('\n');
}

/**
 * What a hitch report records of the build it measured: HEAD's commit, `dirty` when game files had changes not in it
 * (wiki.mts gameState: the report then proves no commit), and the newest game file then (`gameChange`: a later change
 * makes the report stale, lint hitch-stale).
 */
export function hitchStamp(root: string): { commit: string | null; dirty: boolean | null; gameChange: { file: string; at: string } | null } {
  const change = newestGameChange(root);
  return { ...gameState(root), gameChange: change ? { file: change.file, at: new Date(change.at).toISOString() } : null };
}

/** A hitch.json as perfHitch writes it. */
export type HitchJson = Awaited<ReturnType<typeof perfHitch>>;
/**
 * The hitch block a critic packet carries: the newest report's verdict and numbers, `stale` when the game changed after
 * it (`changedAt`: the newest game change, ms). null without a report.
 */
export function hitchBlock(root: string, { changedAt = null }: { changedAt?: number | null } = {}) {
  const h = latestHitch(root);
  if (!h) return null;
  // hitch.json is perfHitch's report (written at its end, below): latestHitch only parses it, so its shape (an older
  // report's missing fields, a hand-edited file) is not checked here
  const r = h.report as HitchJson;
  const worst = (r.spikes ?? []).filter((s) => !s.exempt).sort((a, b) => b.ms - a.ms)[0] ?? null;
  return {
    file: h.file,
    at: new Date(h.at).toISOString(),
    verdict: r.verdict,
    stale: changedAt !== null && changedAt > h.at,
    titleMs: r.boot?.titleMs ?? null,
    playableMs: r.play?.playableMs ?? null,
    loadingShown: r.play?.loadingShown ?? null,
    worstFrameMs: worst?.ms ?? null,
    worstAt: worst ? [...worst.events.slice(0, 2), worst.scenario].filter(Boolean).join(' in ') || null : null,
    lateLit: r.lateLit?.length ?? 0,
    causes: (r.causes ?? []).slice(0, 4).map((c) => c.text),
    renderer: r.renderer?.webgl ?? null,
    software: r.renderer?.software ?? null,
    // only --prod runs: the hitch scenarios no report played; a newer --prod run passed over for this report
    ...(h.unplayed ? { unplayed: h.unplayed } : {}),
    ...(h.skippedNewer ? { prodNewer: h.skippedNewer.file } : {}),
  };
}

/** The hitch block as one brief line. */
export function hitchLine(h: ReturnType<typeof hitchBlock>) {
  if (!h) return '- Hitches: not measured (no `pixelriver perf hitch` report): judge loading and hitches only from a measurement, never from reading code';
  const parts = [`title ${secs(h.titleMs)}`, `Play to playable ${secs(h.playableMs)}${h.loadingShown ? ' (loading state)' : ''}`, `worst gameplay frame ${secs(h.worstFrameMs)}${h.worstAt ? ` at ${h.worstAt}` : ''}`, `${countOf(h.lateLit, 'lit program')} compiled after playable`];
  const scope = h.unplayed?.length
    ? `, a --prod run: the hitch scenarios ${scenarioList(h.unplayed)} were not played, so gameplay hitches are not measured`
    : h.prodNewer ? `, the newest that played the hitch scenarios (the newer \`${h.prodNewer}\` is a --prod run without them)` : '';
  return `- Hitches (\`${h.file}\`, ${h.at}${h.stale ? ', STALE: the game changed after it' : ''}${scope}): ${verdictText(h.verdict, h.software)}; ${parts.join('; ')}${h.causes.length ? `. Causes: ${h.causes.join(' | ')}` : ''}`;
}

/** What a step does in a real-time play (the rest are skipped: they read or capture, or reload the page). */
const SKIPPED_IN_REAL_TIME = new Set(['screenshot', 'state', 'expect', 'storage', 'pause', 'resume', 'dilate', 'reload', 'goto']);

/** Wait in real time for an event (seen by the sampler since `since`) or a done objective, at most maxFrames of frames plus 10 s. */
async function watchRealTime(page: Page, step: ParsedStep, since: number, deadline: number) {
  const end = Math.min(deadline, Date.now() + step.maxFrames * FRAME_MS + 10_000);
  for (;;) {
    if (step.event && (await page.evaluate(([n, t]) => window.__pixelriverHitch.seen(n, t), [step.event, since]).catch(() => false))) return { ok: true, hit: true };
    if (step.objective) {
      const st = await hitchCall(page, 'state').catch(() => null);
      if ((st?.objectives ?? []).some((o) => o.id === step.objective && o.done === true)) return { ok: true, hit: true };
    }
    if (Date.now() > end) return { ok: true, hit: false };
    await sleep(50);
  }
}

/**
 * Wait until the page has a held steady run after `from` (page time); the settled time, or null at the timeout. The hold
 * counts recorded frames, never the clock: during a freeze the long frame is not recorded until it ends, so a run that
 * only looked held by the clock (a 7.5 s frame 0.85 s after Enter, read as held at 3.5 s) is not one.
 */
export async function waitSettled(page: Page, from: number, timeoutMs: number, holdMs: number = STEADY.holdMs, pollMs = 250) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const r = await page.evaluate(([f, h]) => window.__pixelriverHitch.settled(f, h), [from, holdMs]).catch(() => null);
    if (r && r.t !== null && isFiniteNumber(r.last) && r.last >= r.t + holdMs) return r.t;
    if (Date.now() > end) return r?.t ?? null;
    await sleep(pollMs);
  }
}

/**
 * A hitch play as recorded (page times, ms): its start, its inject and when that settled, its end, the setups inside it
 * that settle (`settles`, left out of gameplay), why it stopped (`error`), and why its inject was refused, or null.
 */
export type PlayRecord = { scenario: string; play: number; events: string[] | null; startT: number; injectT?: number; settledT?: number | null; endT?: number | null; settles?: Array<[number, number]>; error?: string; injectRefused?: string | null };

/** A scenario as playRealTime plays it: a hitch play (hitchPlays), or one played once in real time with no hitch field (perf.mts: hitch null). */
type RealTimeSpec = Omit<ReturnType<typeof hitchPlays>[number], 'hitch'> & { hitch: ReturnType<typeof hitchPlays>[number]['hitch'] | null };
/**
 * A scenario played in real time on the running game: its inject, a settle, then its steps on wall time. An inject the
 * game refused ends the play at once, its reason in `injectRefused` (else null; hitchSession then puts the game back on
 * its title).
 */
export async function playRealTime(page: Page, spec: RealTimeSpec, { play, outDir, viewport, notes, skipped }: { play: number; outDir: string; viewport: Viewport; notes: string[]; skipped: Set<string> }) {
  const deadline = Date.now() + PLAY_TIMEOUT_MS;
  let refused: string | null = null;
  const rec: PlayRecord = { scenario: spec.name, play, events: spec.hitch?.events ?? null, startT: await page.evaluate((n) => window.__pixelriverHitch.mark(n), `pixelriver:play:${spec.name}:${play}`) };
  try {
    if (spec.inject) {
      rec.injectT = await page.evaluate((n) => window.__pixelriverHitch.mark(n), `pixelriver:inject:${spec.inject}`);
      const r = await hitchCall(page, 'inject', [spec.inject], 30_000);
      if (r?.ok === false) {
        refused = String(r.error ?? 'refused').slice(0, 240);
        throw new Error(`inject "${spec.inject}" failed: ${r.error}`);
      }
      await hitchCall(page, 'resume').catch(() => null);
      rec.settledT = await waitSettled(page, rec.injectT, 30_000, 1000);
    }
    const ctx = { page, outDir, screenshots: [], kit: false, viewport, timeLeft: () => deadline - Date.now(), shotPrefix: `hitch-${fileSafeName(spec.name)}-` };
    let lastWatch = rec.settledT ?? rec.injectT ?? rec.startT;
    for (const [i, step] of spec.steps.entries()) {
      if (Date.now() > deadline) {
        rec.error = `stopped at step ${i}: the play ran past ${PLAY_TIMEOUT_MS / 1000} s`;
        break;
      }
      if (SKIPPED_IN_REAL_TIME.has(step.kind)) {
        skipped.add(step.kind);
        continue;
      }
      let r;
      if (step.kind === 'tick') {
        // a tick step's n is a whole number: parseStep gives it from intIn (scenario-spec.mts), and every spec played
        // here is one loadScenarios parsed (with parseScenario, scenarios.mts)
        await sleep(Math.round((step.n as number) * FRAME_MS));
        r = { ok: true };
      } else if (step.kind === 'act') r = await hitchCall(page, 'act', [step.id, step.params]);
      else if (step.kind === 'bot') r = await hitchCall(page, 'bot', [step.id, step.params ?? {}]);
      else if (['inject', 'snapshot', 'restore', 'stage', 'editor'].includes(step.kind)) {
        // an inject, restore, stage or editor change mid-play is a load: its programs and frames are the setup's, until
        // it settles (an editor step goes to window.__playtest.editor, as the scenario runner sends it)
        const label = step.kind === 'editor' ? step.op : step.name ?? 'cast';
        const t0 = step.kind === 'snapshot' ? null : await page.evaluate((n) => window.__pixelriverHitch.mark(n), `pixelriver:${step.kind}:${label}`);
        r = step.kind === 'editor' ? await editorStepRun(page, step, 30_000) : await hitchCall(page, step.kind, [step.kind === 'stage' ? step.spec : step.name], 30_000);
        await hitchCall(page, 'resume').catch(() => null);
        if (t0 !== null) {
          const t1 = await waitSettled(page, t0, 30_000, 1000);
          (rec.settles ??= []).push([t0, isFiniteNumber(t1) ? t1 : await page.evaluate(() => window.__pixelriverHitch.now())]);
          lastWatch = Math.max(lastWatch, isFiniteNumber(t1) ? t1 : t0);
        }
      } else if (step.kind === 'watch') {
        // in real time the event may land just before the watch starts (inputs queue up behind a freeze): count it from
        // the previous watch, or the play's start
        r = await watchRealTime(page, step, lastWatch, deadline);
        lastWatch = await page.evaluate(() => window.__pixelriverHitch.now());
        if (!r.hit) notes.push(`${spec.name} play ${play}: step ${i} (${describeStep(step)}) did not happen in real time; the play went on`);
      } else if (step.kind === 'until') r = await runStep(step, { ...ctx, kit: true });
      else r = await runStep(step, ctx);
      if (r && r.ok === false && !rec.error) rec.error = `step ${i} (${describeStep(step)}): ${String(r.error).slice(0, 200)}`;
    }
  } catch (err) {
    rec.error = String(errorMessage(err) ?? err).split('\n')[0].slice(0, 240);
  }
  // the frames after the last step: an event near the end keeps its window (a refused inject played nothing)
  if (refused === null) await sleep(1000);
  rec.endT = await page.evaluate((n) => window.__pixelriverHitch.mark(n), `pixelriver:end:${spec.name}:${play}`).catch(() => null);
  rec.injectRefused = refused;
  return rec;
}

/** What the hitch sampler hands back (its take()): frames, marks, long tasks, the driver's kit calls, long animation frames. */
type SamplerTake = { frames: number[][]; marks: Array<[number, string, number | null]>; long: number[][]; calls: number[][]; loaf?: unknown[]; loafOn?: boolean; now?: number };
/** One document of a session: what its sampler and GL probe recorded, and its time origin less the first document's (ms). */
type DocSegment<P> = { offset: number; raw: SamplerTake | null; programs: P[] };

/**
 * A session's documents as one timeline (a session reloads its page to put the game back on its title): every time
 * moved onto the first document's clock by its offset, the frames' running counts (programs, compile wait, uploads,
 * upload pixels and ms) carried on from the document before, the program log in order.
 */
export function mergeSegments<P extends { t: number; n?: number }>(segs: ReadonlyArray<DocSegment<P>>): { raw: SamplerTake | null; programs: P[] } {
  const frames: number[][] = [];
  const marks: Array<[number, string, number | null]> = [];
  const long: number[][] = [];
  const calls: number[][] = [];
  const loaf: unknown[] = [];
  const programs: P[] = [];
  let carry = [0, 0, 0, 0, 0];
  let linked = 0;
  let loafOn: boolean | undefined;
  let any = false;
  let now: number | undefined;
  for (const seg of segs) {
    const o = seg.offset;
    for (const p of seg.programs) programs.push({ ...p, t: p.t + o, ...(typeof p.n === 'number' ? { n: p.n + linked } : {}) });
    linked += seg.programs.length;
    const r = seg.raw;
    if (!r) continue;
    any = true;
    let last: number[] | null = null;
    for (const f of r.frames) {
      const row = [f[0] + o, ...carry.map((c, i) => (Number(f[i + 1]) || 0) + c), ...f.slice(6)];
      frames.push(row);
      last = row;
    }
    if (last) carry = [last[1], last[2], last[3], last[4], last[5]];
    for (const [t, name, frame] of r.marks) marks.push([t + o, name, frame]);
    for (const [t, ...rest] of r.long) long.push([t + o, ...rest]);
    for (const [a, b] of r.calls) calls.push([a + o, b + o]);
    // a long animation frame's start, render start and style start are page times (0: no rendering in it)
    const moved = (v: unknown) => (typeof v === 'number' && v > 0 ? v + o : v);
    for (const row of r.loaf ?? []) loaf.push(Array.isArray(row) && typeof row[0] === 'number' ? [row[0] + o, row[1], moved(row[2]), moved(row[3]), ...row.slice(4)] : row);
    if (typeof r.loafOn === 'boolean') loafOn = loafOn === undefined ? r.loafOn : loafOn && r.loafOn;
    if (typeof r.now === 'number') now = r.now + o;
  }
  return { raw: any ? { frames, marks, long, calls, loaf, ...(loafOn === undefined ? {} : { loafOn }), ...(now === undefined ? {} : { now }) } : null, programs };
}

/** A play record's page times moved by `offset` ms (onto the session's first document's clock). */
function shiftPlay(rec: PlayRecord, offset: number): PlayRecord {
  if (!offset) return rec;
  return {
    ...rec,
    startT: rec.startT + offset,
    ...(rec.injectT !== undefined ? { injectT: rec.injectT + offset } : {}),
    ...(typeof rec.settledT === 'number' ? { settledT: rec.settledT + offset } : {}),
    ...(typeof rec.endT === 'number' ? { endT: rec.endT + offset } : {}),
    ...(rec.settles ? { settles: rec.settles.map(([a, b]): [number, number] => [a + offset, b + offset]) } : {}),
  };
}

/**
 * A key name Playwright presses: one character, a named key or a key code (a modifier alone or by side, punctuation,
 * the numpad, F1 to F24), with modifiers before it (Shift+Enter).
 */
const KEY_NAME = /^(?:(?:Shift|Control|Alt|Meta|ControlOrMeta)\+)*(?:\S|Enter|Space|Escape|Tab|Backspace|Delete|Insert|Home|End|PageUp|PageDown|CapsLock|NumLock|ScrollLock|Pause|PrintScreen|ContextMenu|ControlOrMeta|(?:Shift|Control|Alt|Meta)(?:Left|Right)?|Arrow(?:Up|Down|Left|Right)|Key[A-Z]|Digit[0-9]|Numpad\w+|Backquote|Minus|Equal|Bracket(?:Left|Right)|Backslash|IntlBackslash|Semicolon|Quote|Comma|Period|Slash|F(?:[1-9]|1[0-9]|2[0-4]))$/;
/** A selector that is one bare word: a tag name (button, canvas), or a key name spelled wrong (enter, Esc, Return). */
const BARE_WORD = /^[A-Za-z][\w-]*$/;

/**
 * The start input: `{ key }` for a key name (Enter, Space, KeyP, ArrowUp, F2, ShiftLeft, Period, a single character,
 * Shift+Enter), else `{ selector }` to click (#play, .start, button, canvas, text=Play).
 */
export function startInput(s: unknown) {
  const v = String(s);
  return KEY_NAME.test(v) ? { key: v } : { selector: v };
}

/** Why a session's boot wait ran out, from the page's last answer (`last`: what the boot loop read). */
function bootTimeout({ kit, last, url }: { kit: boolean; last: { t?: unknown; kit?: unknown; legacy?: unknown; version?: unknown; contexts?: unknown } | null; url: string }) {
  const within = `within ${BOOT_TIMEOUT_MS / 1000} s of loading ${url}`;
  if (!last) return `the page never ran the hitch sampler ${within} (it did not load, or it navigated away)`;
  if (!kit) return `the game drew nothing on a canvas (WebGL or 2D) ${within}${last.contexts ? '' : ': no WebGL context and no Canvas 2D draw (a page that draws no canvas)'}`;
  if (last.kit === 'absent') {
    return last.legacy
      ? `the page has the Babylon Lite starter's window.__pixelriver test hook, not the playtest kit (${within}): a Babylon Lite game has no kit binding yet, so pass --prod to time boot and Play without the kit`
      : `the playtest kit is absent: no window.__playtest ${within}. Not installed yet? "pixelriver kit add", then wire startLoop()/startPhaser(); or pass --prod to time boot and Play without the kit`;
  }
  if (last.version !== 2) return `window.__playtest is version ${last.version}, not 2 (${within}): run "pixelriver kit add" to update the kit`;
  return `the playtest kit never became ready ${within} (no game loop attached: startLoop()/startPhaser() not called; or the engine did not boot; or the game called setReady(false) and never setReady(true))`;
}

/**
 * The scenarios a hitch run plays: the `picked` names (--scenario) and only those, else every scenario with a `hitch`
 * field; a picked one without the field plays twice and times every event.
 */
export function hitchPlays(specs: ReturnType<typeof loadScenarios>['specs'], picked: string[] | null = null) {
  return specs.filter((s) => (picked?.length ? picked.includes(s.spec.name) : s.spec.hitch)).map((s) => ({ ...s.spec, hitch: s.spec.hitch ?? { events: null, repeat: true } }));
}

/** What --prod times: the production build has no playtest kit, so boot, the title and Play only. */
export const PROD_SCOPE = '--prod times the production build without the playtest kit: boot, the title and Play only';

/** The refusal of --prod with --scenario: the named scenarios need the kit, which the production build does not have. */
export function prodScenarioRefusal(names: readonly string[]): string {
  return `--scenario ${names.join(',')} plays hitch scenarios, which need the playtest kit (inject, actions, events), so it cannot run with --prod (${PROD_SCOPE}): play them on the default build (drop --prod: a playtest-mode preview build, production code with the kit), and time the production build with --prod alone`;
}

/** The note of a --prod run in a game with hitch scenarios: they were left out, and where they run. */
export function prodSkipNote(names: readonly string[]): string {
  const one = names.length === 1;
  return `${PROD_SCOPE}: the hitch scenario${one ? '' : 's'} ${names.slice(0, 6).join(', ')}${names.length > 6 ? ', …' : ''} ${one ? 'was' : 'were'} not played (${one ? 'it needs' : 'they need'} the kit), so this report never stands for ${one ? 'it' : 'them'} (milestone close, perf:hitch evidence and audit ready read the newest report that played ${one ? 'it' : 'them'}): pixelriver perf hitch without --prod plays ${one ? 'it' : 'them'} on a playtest-mode preview build`;
}

/**
 * Wait for a page to boot: the kit ready (or, without it, the first WebGL draw, else the first Canvas 2D draw); its
 * page time then. Throws, naming why, when it does not within BOOT_TIMEOUT_MS.
 */
async function waitBooted(page: Page, { kit, url, watch }: { kit: boolean; url: string; watch: { pageErrors: unknown[] } }): Promise<number> {
  const bootEnd = Date.now() + BOOT_TIMEOUT_MS;
  let last = null;
  for (;;) {
    const s = await page.evaluate((k) => {
      const h = window.__pixelriverHitch;
      if (!h) return null;
      if (k) {
        const pt = window.__playtest;
        if (!pt || typeof pt.state !== 'function') return { t: null, kit: 'absent', legacy: Boolean(window.__pixelriver && typeof window.__pixelriver.state === 'function') };
        return pt.state().ready === true ? { t: h.now() } : { t: null, kit: 'not-ready', version: pt.version ?? null };
      }
      // the first WebGL draw, else the first Canvas 2D draw (the sampler's)
      const g = window.__pixelriverGl ? window.__pixelriverGl.snapshot() : null;
      const t = g && g.firstDrawMs !== null ? g.firstDrawMs : h.first2d();
      return { t, contexts: g ? g.contexts.length : 0 };
    }, kit).catch(() => null);
    if (s) last = s;
    if (s && s.t !== null) return s.t;
    if (Date.now() > bootEnd) throw new CliError(`${bootTimeout({ kit, last, url })}${watch.pageErrors.length ? `; the page threw: ${String(watch.pageErrors[0]).split('\n')[0]}` : ''}`, 1);
    await sleep(50);
  }
}

/**
 * A session's documents' resources as one list (a reload to the title starts another document, which forgets what the
 * one before fetched): each moved onto the first document's clock by its offset, a URL fetched again after a reload
 * kept once, at its first fetch.
 */
export function mergeResources(docs: ReadonlyArray<{ offset: number; resources: readonly HitchResource[] }>): HitchResource[] {
  const out: HitchResource[] = [];
  const seen = new Set<string>();
  for (const d of docs) {
    for (const r of d.resources) {
      if (seen.has(r.name)) continue;
      seen.add(r.name);
      out.push({ ...r, start: Math.round(r.start + d.offset), end: Math.round(r.end + d.offset) });
    }
  }
  return out;
}

/** What the page fetched (its resource entries: name, bytes, start and end). */
const readResources = (page: Page): Promise<HitchResource[]> => page.evaluate(resourcesProbe).catch(() => []);

/**
 * One cold session: a fresh browser (a fresh profile, the GPU program cache empty, as a player's first visit), the game
 * booted to a steady title, the start input to a steady playable frame, then `spec` (a hitch scenario, or none) played
 * in real time, twice unless its hitch field says repeat: false. The sampler's frames and marks, the program log, the
 * resources and the page's errors, for analyzeHitch.
 */
async function hitchSession(pw: ResolvedPlaywright, { url, kit, viewport, start, software, outDir, notes, skipped, spec, renderer: known }: { url: string; kit: boolean; viewport: Viewport; start: string | undefined; software: boolean | undefined; outDir: string; notes: string[]; skipped: Set<string>; spec: ReturnType<typeof hitchPlays>[number] | null; renderer: RendererInfo | null | undefined }, gameDir: string) {
  let browser = null;
  let context = null;
  const data: { pressT: number | null; kitReadyT: number | null; confirmed: string | false | null; loadingState: boolean; plays: PlayRecord[]; input?: string } = { pressT: null, kitReadyT: null, confirmed: null, loadingState: false, plays: [] };
  const out: { data: typeof data; raw: SamplerTake | null; programs: Array<{ t: number; n?: number }>; resources: Array<{ name: string; bytes: number; start: number; end: number }>; kitRings: HitchReport[]; renderer: Awaited<ReturnType<typeof probeRenderer>> | null; errors: { page: string[]; console: string[] } } = { data, raw: null, programs: [], resources: [], kitRings: [], renderer: known ?? null, errors: { page: [], console: [] } };
  let watch: ReturnType<typeof watchPage> | null = null;
  let guard: ReturnType<typeof closeWhenStuck> | null = null;
  try {
    // the GPU unless --software (never PIXELRIVER_PLAYTEST_GPU's choice: the times are measured against the budgets); the
    // JS heap read exactly (performance.memory), so a spike's garbage collection shows as the heap falling
    browser = await launchWebgl(pw.chromium, { gpu: !software, args: ['--disable-gpu-shader-disk-cache', '--enable-precise-memory-info'] }, { pw, dir: gameDir });
    if (!out.renderer) out.renderer = await probeRenderer(browser);
    context = await browser.newContext(contextOptions(viewport));
    await context.addInitScript({ content: GL_PROBE_SCRIPT });
    await context.addInitScript({ content: HITCH_SAMPLER_SCRIPT });
    if (spec?.steps.some((st) => st.kind === 'pad')) await context.addInitScript({ content: PAD_INIT_SCRIPT });
    const page = await context.newPage();
    guard = closeWhenStuck(page);
    const watched = watchPage(page, { maxErrors: 50, textLength: 300 });
    watch = watched;
    try {
      await page.goto(url, { waitUntil: 'commit', timeout: BOOT_TIMEOUT_MS });
    } catch (err) {
      throw new CliError(`the page did not load (${url}): ${String(errorMessage(err) ?? err).split('\n')[0]}`, 1);
    }
    data.kitReadyT = await waitBooted(page, { kit, url, watch: watched });
    // the session's documents: a reload to the title (an inject the game in play refused) starts another, on its own
    // clock; their records are joined on the first one's at the end (mergeSegments)
    const origin0 = await page.evaluate(() => performance.timeOrigin);
    const docs = [];
    let offset = 0;
    const readDoc = async () => ({
      offset,
      raw: await page.evaluate(() => window.__pixelriverHitch.take()),
      // the kit's own hitch ring (kit-hitches.mts), read after the sampler's frames are taken
      kit: kit ? await readKitHitches(page) : null,
      programs: (await page.evaluate(() => (window.__pixelriverGl ? window.__pixelriverGl.programs(0) : null)).catch(() => null))?.list ?? [],
      // what this document fetched (boot, and what the scenario loaded in play), read before a reload replaces it
      resources: await readResources(page),
    });
    const toTitle = async () => {
      docs.push(await readDoc());
      try {
        await page.reload({ waitUntil: 'commit', timeout: BOOT_TIMEOUT_MS });
      } catch (err) {
        throw new CliError(`the page did not load again (${url}): ${(err instanceof Error ? err.message : String(err)).split('\n')[0]}`, 1);
      }
      const ready = await waitBooted(page, { kit, url, watch: watched });
      offset = (await page.evaluate(() => performance.timeOrigin)) - origin0;
      await waitSettled(page, ready, 30_000, 1000);
    };
    const titleT = await waitSettled(page, data.kitReadyT, BOOT_TIMEOUT_MS);
    if (titleT === null && !spec) notes.push('the title never held a steady frame run, so the start input was pressed anyway');
    await sleep(TITLE_DWELL_MS);
    // the start input, as a player gives it
    const input = start ?? 'Enter';
    const readKey = () => hitchCall(page, 'state').then((st) => JSON.stringify([st?.game?.scene, st?.game?.screen, st?.game?.mode, st?.game?.state, st?.game?.phase])).catch(() => null);
    const before = kit ? await readKey() : null;
    data.input = input;
    data.pressT = await page.evaluate(() => window.__pixelriverHitch.mark('pixelriver:start'));
    const how = startInput(input);
    if (how.selector) {
      // one bare word that names no element was most likely meant as a key: said at once, not after a click that times out
      if (BARE_WORD.test(how.selector) && (await page.locator(how.selector).count()) === 0) {
        throw new CliError(`--start ${input}: neither a key name PixelRiver knows (Enter, Space, Escape, KeyP, ArrowUp, ShiftLeft, F2) nor a selector that matched an element on the page (#play, button, text=Play)`, 2);
      }
      await page.click(how.selector, { timeout: 10_000 }).catch((err: unknown) => notes.push(`the start click on ${input} failed: ${String(errorMessage(err) ?? err).split('\n')[0]}`));
    } else {
      await page.keyboard.press(how.key).catch((err: unknown) => {
        throw new CliError(`--start ${input}: the key press failed (${String(errorMessage(err) ?? err).split('\n')[0]}): name a key (Enter, Space, KeyP, ArrowUp) or a selector to click (#play, button, text=Play)`, 2);
      });
    }
    if (kit) {
      const end = Date.now() + PLAYABLE_TIMEOUT_MS;
      for (;;) {
        const moved = await page.evaluate((t) => window.__pixelriverHitch.take().marks.some((m) => m[0] >= t && !String(m[1]).startsWith('pixelriver:')), data.pressT).catch(() => false);
        const st = await hitchCall(page, 'state').catch(() => null);
        if (st?.game && (st.game.loading === true || st.game.screen === 'loading' || st.game.scene === 'loading')) data.loadingState = true;
        const key = st ? JSON.stringify([st.game?.scene, st.game?.screen, st.game?.mode, st.game?.state, st.game?.phase]) : null;
        if (moved || (key !== null && before !== null && key !== before)) {
          data.confirmed = moved ? 'a kit event' : 'a screen change';
          break;
        }
        if (Date.now() > end) {
          data.confirmed = false;
          break;
        }
        await sleep(100);
      }
    } else if (!spec) notes.push('no playtest kit (--prod): playable is the first held steady run after the start input, unconfirmed');
    if (data.confirmed !== false) await waitSettled(page, data.pressT, PLAYABLE_TIMEOUT_MS);
    // the session's hitch scenario, played in real time, twice unless its hitch field says repeat: false
    if (spec && data.confirmed !== false) {
      for (let k = 1; k <= (spec.hitch.repeat ? 2 : 1); k++) {
        let rec = await playRealTime(page, spec, { play: k, outDir, viewport, notes, skipped });
        if (rec.injectRefused) {
          // a setup that starts a run from the title (the starters' own setups do) refuses a game already in play: the
          // page loads again to its title and the inject runs there; the reload, boot and title wait are a setup, not
          // gameplay (a settle window from the refused attempt to the new play's start)
          const why = rec.injectRefused;
          const before = offset;
          await toTitle();
          // the refused attempt's start on the reloaded document's clock (shiftPlay moves the record onto the first's)
          const from = rec.startT + before - offset;
          const again = await playRealTime(page, spec, { play: k, outDir, viewport, notes, skipped });
          rec = { ...again, settles: [[from, again.startT], ...(again.settles ?? [])] };
          notes.push(`${spec.name} play ${k}: its inject "${spec.inject}" refused the game in play (${why}), so the page loaded again to its title and the inject ran there${k > 1 ? '; the repeat ran in the reloaded page, so the programs its first play linked were linked again there' : ''}`);
        }
        data.plays.push(shiftPlay(rec, offset));
      }
    }
    docs.push(await readDoc());
    const merged = mergeSegments(docs);
    out.raw = merged.raw;
    out.programs = merged.programs;
    out.kitRings = docs.map((d) => d.kit).filter((k): k is HitchReport => k !== null);
    out.resources = mergeResources(docs);
  } catch (err) {
    // the page was closed under the session: the game's own code held it for good
    const held = guard?.stuck();
    throw held ? new CliError(held, 1) : err;
  } finally {
    guard?.stop();
    out.errors = { page: watch?.pageErrors?.slice(0, 10) ?? [], console: watch?.consoleErrors?.slice(0, 10) ?? [] };
    if (context) await context.close().catch(() => {});
    if (browser) await browser.close().catch(() => {});
  }
  return out;
}

/** The most rounds --rounds takes. */
export const MAX_ROUNDS = 5;

/**
 * Whether one first-round session had a counted gameplay spike on a measured renderer (not a software one): the default
 * second round plays such a session again.
 */
function spikedInGameplay(root: string, session: { data: { confirmed: unknown } }, { renderer, budget, loadEvents }: { renderer: RendererInfo | null; budget: Record<string, number>; loadEvents: string[] }): boolean {
  if (session.data.confirmed === false) return false;
  const r = analyzeHitch(hitchInput(root, { renderer, budget, loadEvents, notes: [], sessions: [session] }));
  return r.verdict !== 'not-measured' && r.spikes.some((sp) => !sp.exempt);
}

/**
 * What analyzeHitch reads for a perf hitch run of the game at `root`: the cold sessions' frames (driver kit calls taken
 * off their frames), marks and program logs, and the game's engine (kit.mts detectKitEngine), so the advice is in its
 * own words (no three.js compileAsync advice for a Phaser game).
 */
export function hitchInput(root: string, { renderer, budget, loadEvents, notes, sessions }: { renderer: any; budget: Record<string, number>; loadEvents: string[]; notes: string[]; sessions: any[] }) {
  return {
    renderer,
    engine: detectKitEngine(root),
    budget,
    loadEvents,
    notes,
    sessions: sessions.map((s) => ({
      frames: frameDeltas(s.raw?.frames ?? [], s.raw?.calls ?? []),
      marks: (s.raw?.marks ?? []).map(([t, name]) => ({ t, name })),
      // the long animation frames, and whether the browser reports them (null: a run recorded before they were kept)
      loaf: loafRecords(s.raw?.loaf),
      loafOn: typeof s.raw?.loafOn === 'boolean' ? s.raw.loafOn : null,
      programs: s.programs,
      resources: s.resources,
      kitReadyT: s.data.kitReadyT,
      pressT: s.data.pressT,
      input: s.data.input,
      confirmed: s.data.confirmed,
      loadingState: s.data.loadingState,
      plays: s.data.plays,
      scenario: s.spec?.name ?? null,
      ...(s.round > 1 ? { round: s.round } : {}),
    })),
  };
}

/**
 * `pixelriver perf hitch`: the run described at the top of this file, written to .pixelriver/perf/<ts>/hitch.json. Each hitch
 * scenario plays in its own cold session (a fresh browser that boots and starts the game again): played one after
 * another in one page, an effect an earlier scenario used is warm for a later one (a first use that
 * takes 83-267 ms alone can measure 17 ms after another scenario), and lights an earlier inject hid stay hidden.
 * The first session's boot and Play are the report's. `scenarios` (--scenario) picks the scenarios to play, and only
 * those; with none, every scenario with a `hitch` field. `rounds` (--rounds, 1 to MAX_ROUNDS) plays every session that
 * many times, each in a fresh browser, so a spike that comes and goes shows as one; with none given, a session whose
 * first round had a gameplay spike plays once more (on a GPU), and the report says whether the spike came back. Once
 * its options and what its target refuses with nothing served (kit-driver.mts checkKitTarget) are checked it takes its
 * turn at the game's browser (browser-run.mts inBrowserTurn: `say` gets the wait's lines, `browserWait` is its test
 * seams): it waits while the scenario gate or another browser run of the game runs (up to 15 min, then refused:
 * browser-busy), so its frame times are never another run's stalls, and records itself until it ends.
 */
export async function perfHitch(opts: PerfHitchOpts) {
  const { cwd, env = process.env } = opts;
  const root = findProjectRoot(cwd);
  const gameDir = opts.dir ? path.resolve(cwd, opts.dir) : root;
  let viewport = DEFAULT_VIEWPORT;
  if (opts.size) {
    try {
      const list = parseSizes(opts.size);
      if (list.length !== 1) throw new SizeError('perf hitch runs at one size: name one (desktop, phone-portrait, phone-landscape, small or WxH)');
      viewport = list[0];
    } catch (err) {
      if (err instanceof SizeError) throw new CliError(`--size: ${err.message}`, 2);
      throw err;
    }
  }
  if (opts.start !== undefined && !String(opts.start).trim()) throw new CliError('--start needs a key name (Enter, Space, KeyP) or a selector to click (#play, button, text=Play)', 2);
  if (opts.rounds !== undefined && !(Number.isInteger(opts.rounds) && opts.rounds >= 1 && opts.rounds <= MAX_ROUNDS)) throw new CliError(`--rounds takes a whole number from 1 to ${MAX_ROUNDS} (default: 1, and a second round for the sessions that spiked)`, 2);
  const { specs, invalid } = loadScenarios(root);
  const picked = opts.scenarios?.length ? selectScenarioNames(specs, opts.scenarios, { root, cwd, invalid }) : null;
  // --prod runs the production build without the kit: boot, the title and Play only. Hitch scenarios need the kit
  // (inject, actions, events): a named one is refused, the ones marked "hitch" are left to the default preview build
  if (opts.prod && picked) throw new CliError(prodScenarioRefusal(picked), 2);
  // a starter's example the running game refused by name at the last gate has nothing left to time: it is out here too
  const runs = readRuns(root);
  const gone = picked ? [] : specs.filter((s) => s.spec.hitch && isExample(s.spec)).flatMap((s) => {
    const why = goneExample(root, s, runs);
    return why === null ? [] : [{ name: s.spec.name, file: s.file, why }];
  });
  const inGame = specs.filter((s) => !gone.some((x) => x.name === s.spec.name));
  const marked = hitchPlays(inGame, picked);
  const plays = opts.prod ? [] : marked;
  // the hitch scenarios a --prod run leaves out (recorded in the report for its readers) and the examples: said in a note
  const prodSkipped: string[] = opts.prod ? marked.map((s: { name: string }) => s.name) : [];
  const playsNote = [prodSkipped.length ? prodSkipNote(prodSkipped) : null, gone.length ? exampleNote(gone) : null].filter(Boolean).join('. ') || null;
  const pw = (opts.resolvePlaywright ?? resolvePlaywright)(gameDir, { game: true });
  if (!pw) throw new CliError(PLAYWRIGHT_INSTALL_HINT, 1);
  // the default target: a playtest-mode preview build (production code, with the kit), never the dev server's modules
  const preview = opts.preview ?? (!opts.url && !opts.cmd && !opts.prod && isViteProject(gameDir));
  const where = { dir: opts.dir, url: opts.url, cmd: opts.cmd, port: opts.port, preview, prod: opts.prod };
  // what the target refuses with nothing served (a Babylon Lite game, a --url that is not http(s), ...) is refused at
  // once, never after the wait
  checkKitTarget(cwd, where);
  return inBrowserTurn(root, { command: 'pixelriver perf hitch' }, () => hitchRun(opts, { root, gameDir, viewport, plays, prodSkipped, playsNote, hints: exampleHints(gameDir, inGame.filter((s) => plays.some((p) => p.name === s.spec.name)), { root, runs }), pw, where }), { say: opts.say, inside: env[GATE_RUN_ENV] ?? null, ...opts.browserWait });
}

/** What `pixelriver perf hitch` takes (perfHitch). */
type PerfHitchOpts = {
  cwd: string; scenarios?: string[]; start?: string; size?: string; url?: string; cmd?: string; port?: number;
  preview?: boolean; prod?: boolean; reuseBuild?: boolean; software?: boolean; dir?: string; out?: string; env?: Record<string, string | undefined>;
  now?: Date; resolvePlaywright?: Function; rounds?: number; say?: (line: string) => void; browserWait?: BrowserWaitSeams;
};

/**
 * perfHitch in its turn at the browser, its options and target checked: the build, the cold sessions and the report.
 * `where`: the target perfHitch checked (resolveKitTarget's options); `hints`: the played examples whose events the
 * game's files do not hold.
 */
async function hitchRun(opts: PerfHitchOpts, { root, gameDir, viewport, plays, prodSkipped, playsNote, hints, pw, where }: { root: string; gameDir: string; viewport: Viewport; plays: ReturnType<typeof hitchPlays>; prodSkipped: string[]; playsNote: string | null; hints: ReturnType<typeof exampleHints>; pw: ResolvedPlaywright; where: KitTargetOptions }) {
  const { cwd, env = process.env, now = new Date() } = opts;
  const outDir = makeRunDir({ out: opts.out, cwd, now, kind: 'perf' });
  const target = await resolveKitTarget({ cwd, ...where, reuseBuild: opts.reuseBuild, env });
  if (target.kind === 'static') {
    // served as-is (no dev script, no Vite): the kit never installs, so a kit run would only wait for it
    await target.stop().catch(() => {});
    throw new CliError(plays.length
      ? 'this game is served as-is (no package.json "dev" script, no Vite), so the playtest kit never installs and hitch scenarios cannot play: set the game up with Vite and run "pixelriver kit add"'
      : 'this game is served as-is (no package.json "dev" script, no Vite), so the playtest kit never installs: pass --prod to time boot and Play without the kit, or set the game up with Vite and run "pixelriver kit add"', 2);
  }
  const notes = [...target.notes, ...(playsNote ? [playsNote] : [])];
  if (target.kind === 'dev-server' || target.kind === 'running-server') notes.push('measured on the dev server (unbundled modules, dev-only code): a preview build (--preview) or the production build (--prod) is what a player loads');
  const projectFile = path.join(root, 'pixelriver', 'project.json');
  const project = (() => {
    try {
      return JSON.parse(readFileSync(projectFile, 'utf8').replace(/^\uFEFF/, ''));
    } catch (err) {
      if (existsSync(projectFile)) notes.push(`pixelriver/project.json could not be read (${String(errorMessage(err) ?? err).split('\n')[0]}): the default budgets and load events were used`);
      return null;
    }
  })();
  const overrides: Record<string, number> = {};
  if (project?.perf && typeof project.perf === 'object') for (const [k, v] of Object.entries(project.perf)) if (k in HITCH_BUDGET && typeof v === 'number' && Number.isFinite(v) && v > 0) overrides[k] = v;
  if (Object.keys(overrides).length) notes.push(`budgets from pixelriver/project.json perf: ${Object.entries(overrides).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  const loadEvents = projectLoadEvents(project);
  if (loadEvents.length) notes.push(`load events from pixelriver/project.json perf.loadEvents: ${loadEvents.join(', ')}`);
  const kit = !opts.prod && target.kind !== 'url-production';
  const started = Date.now();
  const skipped = new Set<string>();
  const sessions: Array<Awaited<ReturnType<typeof hitchSession>> & { spec: (typeof plays)[number] | null; round: number }> = [];
  let firstRound = 0;
  try {
    const url = kit ? kitUrl(target.url, { seed: 1, paused: false }) : target.url;
    const play = async (spec: (typeof plays)[number] | null, round: number) => {
      const s = await hitchSession(pw, { url, kit, viewport, start: opts.start, software: opts.software, outDir, notes, skipped, spec, renderer: sessions[0]?.renderer }, gameDir);
      sessions.push({ ...s, spec, round });
      return s;
    };
    // one cold session per hitch scenario (the first also measures boot and Play); none: boot and Play alone
    for (const spec of plays.length ? plays : [null]) {
      const s = await play(spec, 1);
      // a start input that changed nothing changes nothing in the next session either
      if (s.data.confirmed === false) break;
    }
    firstRound = sessions.length;
    // later rounds: every session again (--rounds), or by default the sessions whose first round spiked in gameplay
    const again = opts.rounds !== undefined
      ? sessions.filter((x) => x.data.confirmed !== false).map((x) => x.spec)
      : sessions.filter((x) => spikedInGameplay(root, x, { renderer: sessions[0]?.renderer ?? null, budget: overrides, loadEvents })).map((x) => x.spec);
    const last = opts.rounds ?? (again.length ? 2 : 1);
    for (let round = 2; round <= last; round++) for (const spec of again) await play(spec, round);
  } finally {
    await target.stop().catch(() => {});
  }
  if (skipped.size) notes.push(`steps not played in real time: ${[...skipped].join(', ')} (they read, capture or reload; a capture is a stall of its own)`);
  if (firstRound > 1) notes.push(`${firstRound} cold sessions, one per hitch scenario (each boots and starts the game in a fresh browser): boot and Play are the first's`);
  if (sessions.length > firstRound && opts.rounds === undefined) notes.push(`a second round: ${sessions.length - firstRound === 1 ? 'the session' : `the ${sessions.length - firstRound} sessions`} whose gameplay spiked played again in a fresh browser, to tell a steady spike from one that comes and goes (--rounds N plays every session N times; --rounds 1 plays each once)`);
  const renderer = sessions[0]?.renderer ?? null;
  const analysis = analyzeHitch(hitchInput(root, { renderer, budget: overrides, loadEvents, notes, sessions }));
  for (const h of hints) if (analysis.failures.some((f) => f.startsWith(`scenario ${h.name}`))) analysis.notes.push(`${h.name}: ${exampleHint(h)}`);
  const report = {
    at: now.toISOString(),
    ...hitchStamp(root),
    size: sizeText(viewport),
    target: targetRecord(target),
    ...analysis,
    // a --prod run in a game with hitch scenarios played none of them: its green never stands for them (latestHitch reads
    // the newest report that played them)
    ...(prodSkipped.length ? { skippedHitchScenarios: prodSkipped } : {}),
    // the kit's hitch ring over the sessions: which game step or paint took a long frame, and what fired in it
    kit: kit ? mergeKitFrames(sessions.flatMap((s, k) => s.kitRings.map((ring) => ({ kit: ring, scenario: s.spec?.name ?? null, session: k })))) : null,
    // the kit had no ring to read (an older kit): the report says so and how to get it
    ...(kit && sessions.length && sessions.every((s) => !s.kitRings.length) ? { kitAbsent: true } : {}),
    errors: { page: sessions.flatMap((s) => s.errors.page).slice(0, 10), console: sessions.flatMap((s) => s.errors.console).slice(0, 10) },
    durationMs: Date.now() - started,
    outDir,
  };
  writeFileSync(path.join(outDir, 'hitch.json'), JSON.stringify(report, null, 2) + '\n');
  // the raw sessions beside it: frames, events, the program log (for a closer look, never read by the gate)
  writeFileSync(path.join(outDir, 'hitch-raw.json'), JSON.stringify({ sessions: sessions.map((s) => ({ scenario: s.spec?.name ?? null, round: s.round, frames: s.raw?.frames ?? [], marks: s.raw?.marks ?? [], long: s.raw?.long ?? [], loaf: s.raw?.loaf ?? [], loafOn: s.raw?.loafOn ?? null, programs: s.programs, resources: s.resources, plays: s.data.plays })) }) + '\n');
  return report;
}
