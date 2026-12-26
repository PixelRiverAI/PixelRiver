// The close-up capture set: what play-size captures hide, captured up close for reviewers by
// both the scene packet (scene-packet.mts) and the critic packet (critic-packet.mts). None of it counts toward the
// critic packet's 12-state cap, and none of it is optional:
// - characters: every rig the three probe sees at each key state (the followed one first, at most MAX_ACTORS), lit
//   and grey, framed with the game's own renderer and camera direction so the body fills at least MIN_SHARE of the
//   frame height (a hero that is 0.16 of a 720 px frame hides what is wrong with its arm);
// - holds: the hold readout's tile of the hand and the held item, captioned with its numbers and graded against the
//   hold tolerances (hold-math.mts: grip to palm, palm vs grip, the hand inside the gun);
// - heroes: each hero region's close-up state (hero-rules.mts) at frames 1, 15 and 30 as a strip, ending in a
//   difference tile that marks what changes between the frames. The share that changes is reported but is no verdict:
//   rain, falls ribbons and characters in the crop change as much as water (a 3D scene's fog card behind falling rain
//   changed 20.5%, its flow-mapped river 11.1%), so the reviewer judges from the tile whether the hero itself moves;
//   only a crop where nothing changes is flagged (a still card). A hero with no close-up state, or one the game does
//   not declare, is listed as missing, never left out.
// Characters and holds come from the page-side three probe (three-probe.mts, hold-probe.mts); on a page that makes no
// three.js scene the set says so, once for every key state it holds for.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fitMap, mapRect } from './compare.mts';
import { gradeHold } from './hold-math.mts';
import { gameAim, measureHoldCall } from './hold-probe.mts';
import { callKit, closeWhenStuck, HMR_FREEZE_SCRIPT, kitUrl, runStep, waitForKit } from './kit-driver.mts';
import { PAD_INIT_SCRIPT, probeRenderer } from './page-watch.mts';
import { rendererName } from './picture-browser.mts';
import { decodePng, encodePng } from './png.mts';
import { composeWrapped, withNote } from './sheet.mts';
import { parseJsonText, parseScript } from './scenario-spec.mts';
import { readScenes, sceneTarget } from './scene-store.mts';
import { cropFrame } from './sprite.mts';
import { NOT_DRAWN, THREE_PROBE_SCRIPT } from './three-probe.mts';
import { rigCloseupProbe, rigSummaryProbe } from './closeups.page.mjs';
import { contextOptions, DEFAULT_VIEWPORT } from './viewports.mts';
import { count as countOf } from './output.mts';
import { errorMessage, field } from './guards.mts';
import type { HoldReadout } from './hold-math.mts';
import type { Scene, SceneHero, SceneRegion } from './scene-store.mts';
import type { RigCloseupShot } from './three-probe.mts';
import type { Viewport } from './viewports.mts';
import type { Browser, Page } from 'playwright';

/** Rigs given close-ups per key state (the followed one first, then the nearest the middle of the frame). */
export const MAX_ACTORS = 4;
/** A character close-up passes when the body fills at least this share of the frame height. */
export const MIN_SHARE = 0.6;
/** The fill a character close-up is framed at (rig-probe.mts CLOSEUP_FILL). */
export const CHARACTER_FILL = 0.75;
/** The frames of a hero strip, ticked after its close-up state is injected. */
export const HERO_FRAMES = Object.freeze([1, 15, 30]);
/** A pixel whose largest channel moves by more than this between two frames of a strip counts as changing. */
export const MOTION_DELTA = 10;
/** Under this share of the crop changing, nothing in it moves: the one flag the strip raises (a still card). */
export const MOTION_STATIC = 0.01;
/** The difference tile's mark for a changing pixel (on the first frame darkened to a third). */
const DIFF_MARK = Object.freeze([255, 64, 170]);
/** A hero close-up state no capture script sets up: after its inject, this much wall time (assets load) and these frames. */
export const HERO_SETTLE_MS = 3000;
export const HERO_SETTLE_TICKS = 60;
/** Key states set up for close-ups (each one page load). */
export const MAX_CLOSEUP_STATES = 12;
/** Wall time a key state waits for the probe to see a rig (GLBs still loading). */
const RIG_WAIT_MS = 15_000;
const PAGE_MS = 60_000;
const CALL_MS = 10_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
const slug = (s: unknown) => String(s ?? '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'x';
const firstLine = (e: unknown) => String(errorMessage(e) ?? e).split('\n')[0].slice(0, 200);

/** hold-math.mts gradeHold, the grader a probe carries. */
type GradeHold = typeof gradeHold;

/** What loadProbe gives: the three probe's script and the hold probe's page call, aim and grader. */
type Probe = Awaited<ReturnType<typeof loadProbe>>;

/** A key state set up for close-ups: its script's steps, else an inject and ticks. */
type CloseupState = NonNullable<Parameters<typeof captureCloseups>[0]['states']>[number];

/** One hero's close-up job (heroJobs). */
type HeroJob = ReturnType<typeof heroJobs>[number];

/** One character close-up: both renders and the share of the frame height the body fills; `drawn` false: the body was in neither, so there are none. */
type Character = { state: string; id: string; label: string; followed: boolean; down?: string; share: number | null; ok: boolean; files: string[]; drawn?: false; error?: string; greyError?: string };

/** One captured hero strip. */
type HeroStrip = { region: string; scene: string | null | undefined; state: string; crop: string; techniques: string[]; frames: number[]; files: string[]; strip: string; diff: string; still: boolean; motionShare: number };

/** A hero close-up that was not captured: no state, or one the game cannot set up. */
type HeroMissing = { region: string; scene: string | null | undefined; state?: string; reason: string };

/** A key state or hero whose capture failed, with the error line. */
type CloseupFailure = { kind: 'state' | 'hero'; state?: string; region?: string; scene?: string | null; error: string };

/** The close-up set captureCloseups returns (and writes to closeups.json). */
type CloseupResult = {
  probe: string; characters: Character[]; holds: Array<ReturnType<typeof holdRecord>>; heroes: HeroStrip[]; missing: HeroMissing[]; failed: CloseupFailure[]; notes: string[]; sheets: string[];
};

/**
 * The page-side probes: the three probe's init script (three-probe.mts), the hold readout's page call and the game's own
 * aim from its kit state (hold-probe.mts measureHoldCall, gameAim), and the hold grading (hold-math.mts gradeHold, the
 * tolerances `pixelriver hold check` uses). A caller (a test) may pass its own probe in this shape to captureCloseups.
 */
export async function loadProbe(): Promise<{ script: string | null; holdCall: typeof measureHoldCall | null; gameAim: typeof gameAim | null; gradeHold: GradeHold | null; source: string }> {
  return { script: THREE_PROBE_SCRIPT, holdCall: measureHoldCall, gameAim, gradeHold, source: 'three-probe' };
}

/**
 * The share of a hand inside the held object from a hold readout: the mesh test (hold-probe.mts insideOf: { n, box,
 * mesh }), else the bounding-box share when the held mesh has no triangles to test; a bare number (an older readout)
 * as it is. Null when not measured.
 */
export function insideShare(v: number | { mesh?: unknown; box?: unknown; share?: unknown } | null | undefined) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (v && typeof v === 'object') {
    if (typeof v.mesh === 'number') return v.mesh;
    if (typeof v.box === 'number') return v.box;
    if (typeof v.share === 'number') return v.share;
  }
  return null;
}

/**
 * The hold read's options, as `pixelriver hold check` reads a hold: the game's own aim from game.holds in the kit state when
 * it publishes one (hold-probe.mts gameAim), a tile of the hand and the held item.
 */
export function holdReadOpts(state: unknown, probe: Probe | null | undefined) {
  const aim = state && typeof probe?.gameAim === 'function' ? probe.gameAim(state, null) : {};
  return { ...aim, tile: true, fill: 0.6 };
}

/** One close-up hold from the hold probe's readout (hold-probe.mts measureHold): its numbers, graded by hold-math. */
export function holdRecord(stateName: string, h: HoldReadout, { file = null, gradeHold = null }: { file?: string | null; gradeHold?: GradeHold | null } = {}) {
  const pct = (v: unknown) => (typeof v === 'number' ? Math.round(v * 100) : null);
  const g = holdGrade(h, gradeHold);
  return {
    state: stateName,
    id: h.id,
    holder: h.holder ?? null,
    held: h.held ?? null,
    file,
    gripToPalmCm: typeof h.gripToPalm === 'number' ? Math.round(h.gripToPalm * 1000) / 10 : null,
    palmVsGripDeg: h.palmVsGrip ?? null,
    ...(typeof h.muzzleAngle === 'number' ? { muzzleAngleDeg: h.muzzleAngle } : {}),
    ...(typeof h.heldLength === 'number' ? { heldLengthM: h.heldLength } : {}),
    ...(h.estimated ? { estimated: Object.keys(h.estimated).filter((k) => (h.estimated! as Record<string, unknown>)[k]) } : {}),
    insidePct: { main: pct(insideShare(h.inside?.main)), ...(h.inside?.support !== undefined ? { support: pct(insideShare(h.inside?.support)) } : {}) },
    ...(g ? { grade: g } : {}),
    ...(h.tileError ? { error: String(h.tileError).slice(0, 200) } : {}),
  };
}

/**
 * A hold's grade as the close-ups print it: PASS, FAIL with each miss, or unmeasured. Null without the grader. A probe
 * readout (found) with no muzzle angle had no aim to measure it against (the packet drives no aim; game.holds gives
 * none): pixelriver hold check measures it over its aim sweep, so the hold is no PASS here (`missing` names it).
 */
export function holdGrade(readout: HoldReadout | null | undefined, gradeHold: GradeHold | null | undefined) {
  if (typeof gradeHold !== 'function') return null;
  try {
    const g = gradeHold(readout);
    const missing = readout?.found === true && !g.unmeasured && typeof readout.muzzleAngle !== 'number' ? ['muzzle angle'] : [];
    return { ok: Boolean(g.ok) && !missing.length, unmeasured: g.unmeasured ?? null, fails: (g.checks ?? []).filter((c) => !c.ok).map((c) => c.text), ...(missing.length ? { missing } : {}) };
  } catch {
    return null;
  }
}

/** Why a hold read in a close-up has no muzzle angle, with where it is measured. */
const NO_AIM = "no aim here (the packet aims nothing and game.holds gives no aimDir): pixelriver hold check measures it over its aim sweep";

/** A close-up hold's grade in words (the packet's text). */
export function holdGradeText(grade: ReturnType<typeof holdGrade> | undefined) {
  if (!grade) return '';
  if (grade.ok) return ": PASS (within pixelriver hold check's tolerances)";
  if (grade.unmeasured) return `: UNMEASURED (${grade.unmeasured}): an unmeasured hold never passes`;
  const miss = grade.missing?.length ? `${grade.missing.join(', ')} not measured: ${NO_AIM}` : '';
  if (grade.fails.length) return `: FAILS ${grade.fails.join(', ')}${miss ? `; ${miss}` : ''}`;
  return `: NOT GRADED: within pixelriver hold check's tolerances on what was measured, but the ${miss}; an unmeasured metric never passes`;
}

/**
 * How much of a strip moves: for each pair of consecutive frames (one size), the share of pixels whose largest
 * channel changes by more than MOTION_DELTA; the largest share of the pairs. 0 for fewer than two frames.
 */
export function motionShare(frames: Array<{ width: number; height: number; data: Uint8Array }>, { delta = MOTION_DELTA } = {}) {
  let best = 0;
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1];
    const b = frames[i];
    if (!a || !b || a.width !== b.width || a.height !== b.height) continue;
    const n = a.width * a.height;
    let moved = 0;
    for (let p = 0; p < n; p++) {
      const o = p * 4;
      const d = Math.max(Math.abs(a.data[o] - b.data[o]), Math.abs(a.data[o + 1] - b.data[o + 1]), Math.abs(a.data[o + 2] - b.data[o + 2]));
      if (d > delta) moved += 1;
    }
    best = Math.max(best, n ? moved / n : 0);
  }
  return Math.round(best * 10000) / 10000;
}

/** Nothing in the crop moves (under MOTION_STATIC changes): a still card where water, fire or smoke should move. */
export const isStill = (share: number) => share < MOTION_STATIC;

/**
 * The difference tile of a strip: the first frame darkened to a third, every pixel whose largest channel changes by more
 * than `delta` between any two consecutive frames marked pink (stronger the more it changes). It shows WHAT moves: rain
 * streaks and a falls ribbon light up as much as water, so the reviewer sees whether the hero itself moves.
 * @param frames one size
 */
export function diffImage(frames: Array<{ width: number; height: number; data: Uint8Array }>, { delta = MOTION_DELTA } = {}) {
  const base = frames[0];
  const out = { width: base.width, height: base.height, data: new Uint8Array(base.width * base.height * 4) };
  const n = base.width * base.height;
  for (let p = 0; p < n; p++) {
    const o = p * 4;
    let d = 0;
    for (let i = 1; i < frames.length; i++) {
      const a = frames[i - 1].data;
      const b = frames[i].data;
      if (frames[i].width !== base.width || frames[i].height !== base.height) continue;
      d = Math.max(d, Math.abs(a[o] - b[o]), Math.abs(a[o + 1] - b[o + 1]), Math.abs(a[o + 2] - b[o + 2]));
    }
    const dim = [base.data[o] / 3, base.data[o + 1] / 3, base.data[o + 2] / 3];
    const k = d > delta ? Math.min(1, 0.45 + d / 96) : 0;
    for (let c = 0; c < 3; c++) out.data[o + c] = Math.round(dim[c] * (1 - k) + DIFF_MARK[c] * k);
    out.data[o + 3] = 255;
  }
  return out;
}

/** "11.1%" for a share of the crop. */
const pctText = (share: number) => `${Math.round(share * 1000) / 10}%`;

/**
 * A hero strip's image: its frames, then the difference tile captioned with the share that changes (no verdict word:
 * the share counts rain and characters too); a crop where nothing changes says so.
 */
export function heroStripImage(crops: Parameters<typeof motionShare>[0], { region, frames = HERO_FRAMES, share = motionShare(crops) }: { region?: string; frames?: readonly number[]; share?: number } = {}) {
  const tiles = crops.map((img, i) => ({ img, label: `${region} f${frames[i]}` }));
  // the difference tile is a cell of its own: it wraps under the frames when the row is full, never clipped (the sheet
  // font has no %: "pct")
  const diff = crops.length > 1 ? [[{ img: diffImage(crops), label: isStill(share) ? 'nothing changes: still' : `pink changes ${pctText(share).replace('%', ' pct')}` }]] : [];
  return composeWrapped([tiles, ...diff], { height: 360, maxTileWidth: 520, stackAspect: 99 });
}

/**
 * The rect of a frame a hero strip keeps: the whole frame (`crop` frame, the default for a close-up state of its own),
 * else the region's game rect, else its lead rect fitted onto the frame (the lead's framing).
 */
export function heroRect(hero: { rect: number[]; gameRect?: number[]; crop?: string }, frame: { width: number; height: number }, lead: { width: number; height: number } | null) {
  if (hero.crop !== 'region') return { x: 0, y: 0, width: frame.width, height: frame.height };
  const whole = { x: 0, y: 0, width: frame.width, height: frame.height };
  // a rect that maps to no pixels of the frame (outside it, or too thin) keeps the whole frame
  const kept = ({ x, y, width, height }: { x: number; y: number; width: number; height: number }) => (width > 0 && height > 0 ? { x, y, width, height } : whole);
  if (Array.isArray(hero.gameRect)) return kept(mapRect(hero.gameRect, frame));
  if (!lead) return whole;
  return kept(mapRect(hero.rect, frame, fitMap(lead, frame), lead));
}

/** A scene region as heroCrop reads it: its name and hero block (techniques, close-up state, crop). */
type HeroRegion = { name: string; hero?: { techniques?: unknown; closeup?: string | null; crop?: string | null } | null };

/**
 * The crop a hero's close-up keeps unless the hero sets one (`--crop`): its region's rect when its close-up state is
 * one of the scene's framing states, or a state another hero of the scene shares (two heroes cropped to the whole frame
 * of one state are the same picture); else the whole frame (a close-up state of its own frames the hero). `why` says
 * which, for the `scene regions --hero` reply.
 */
export function heroCrop(scene: { regions?: HeroRegion[] } | null, name: string, { framingStates = [] }: { framingStates?: string[] } = {}): { crop: 'region' | 'frame'; why: string } {
  const regions = Array.isArray(scene?.regions) ? scene.regions : [];
  const heroes = regions.filter((r) => r.hero && Array.isArray(r.hero.techniques) && r.hero.techniques.length);
  const own = regions.find((r) => r.name === name);
  const set = own?.hero?.crop;
  if (set === 'region' || set === 'frame') return { crop: set, why: 'set with --crop' };
  const state = own?.hero?.closeup ?? null;
  if (!state) return { crop: 'frame', why: 'no close-up state yet' };
  if (framingStates.includes(state)) return { crop: 'region', why: `${state} is one of the scene's framing states` };
  const sharing = heroes.filter((r) => r.name !== name && r.hero?.closeup === state).map((r) => r.name);
  if (sharing.length) return { crop: 'region', why: `${state} is also the close-up state of ${sharing.join(', ')}` };
  return { crop: 'frame', why: `${state} is taken as a close-up state of its own; --crop region keeps only the region's rect` };
}

/**
 * The heroes of a scene as close-up jobs: each hero region with its close-up state, its crop (heroCrop: region when its
 * state is one of the scene's framing states or one another hero shares, else the whole frame, unless the hero says),
 * and the lead's size.
 *   `setups`: the steps of each state a capture script injects (scriptSetups), so a close-up starts where that script frames
 */
export function heroJobs(scene: Scene, { framingStates = [], lead = null, sceneId = null, setups = {} }: { framingStates?: string[]; lead?: { width: number; height: number } | null; sceneId?: string | null; setups?: Record<string, any[]> } = {}) {
  return ((scene?.regions ?? [])
    .filter((r) => r.hero && Array.isArray(r.hero.techniques) && r.hero.techniques.length) as Array<SceneRegion & { hero: SceneHero }>)
    .map((r) => ({
      scene: sceneId,
      region: r.name,
      rect: r.rect,
      ...(Array.isArray(r.gameRect) ? { gameRect: r.gameRect } : {}),
      techniques: [...r.hero.techniques],
      state: r.hero.closeup ?? null,
      crop: heroCrop(scene, r.name, { framingStates }).crop,
      lead,
      // a close-up state a capture script injects: that script's own setup (its boot waits, its camera), not a bare inject
      ...(r.hero.closeup && Array.isArray(setups[r.hero.closeup]) ? { steps: setups[r.hero.closeup] } : {}),
    }));
}

/**
 * The setup of each state the capture scripts inject: the script's steps before its first screenshot (screenshots
 * dropped), by the injected state's name (the first script that injects it). A hero close-up then starts where that
 * script frames, with its boot waits, not at a bare inject on a page still loading.
 * @param scripts parsed playtest scripts
 */
export function scriptSetups(scripts: Array<{ steps: any[] }>): Record<string, any[]> {
  const out: ReturnType<typeof scriptSetups> = {};
  for (const sc of scripts) {
    const steps = Array.isArray(sc?.steps) ? sc.steps : [];
    const first = steps.findIndex((x) => x.kind === 'screenshot');
    const before = (first < 0 ? steps : steps.slice(0, first)).filter((x) => x.kind !== 'screenshot');
    for (const st of before) if (st.kind === 'inject' && st.name && !out[st.name]) out[st.name] = before;
  }
  return out;
}

/** Every scene's hero jobs (scenes.json), for the critic packet: each on its lead, its framing state the lead's. */
export function sceneHeroJobs(root: string) {
  const read = readScenes(root);
  if (!read.ok || !read.data) return [];
  const out = [];
  for (const [id, scene] of Object.entries(read.data.scenes)) {
    let lead = null;
    try {
      const t = sceneTarget(root, scene);
      const png = t ? decodePng(readFileSync(t.abs)) : null;
      lead = png ? { width: png.width, height: png.height } : null;
    } catch {
      lead = null;
    }
    const setups = sceneSetups(root, scene);
    out.push(...heroJobs(scene, { framingStates: [scene.fromState, ...Object.keys(setups)], lead, sceneId: id, setups }));
  }
  return out;
}

/** The setups of the states a scene's capture script injects (scriptSetups); none when it has no script that reads. */
function sceneSetups(root: string, scene: { capture?: { script?: unknown } | null } | null): ReturnType<typeof scriptSetups> {
  try {
    const rel = scene?.capture?.script;
    return typeof rel === 'string' ? scriptSetups([parseScript(parseJsonText(readFileSync(path.join(root, rel), 'utf8'), rel), rel)]) : {};
  } catch {
    return {};
  }
}

/** A scene's framing states for the critic packet's close-ups: its lead's state and those its capture script injects. */
export function sceneFramingStates(root: string, scene: { fromState?: unknown; capture?: { script?: unknown } | null } | null): string[] {
  return [scene?.fromState, ...Object.keys(sceneSetups(root, scene))].filter((s): s is string => typeof s === 'string');
}

/**
 * Open a fresh kit page (seeded, paused) with the probe installed before any game script. A page the game's own code holds
 * for good is closed (`stuck` then says so), so no read of it waits for ever; `close` it when done.
 */
async function openPage(browser: Browser, url: string, { viewport, seed, probe, readyMs, pad = false }: { viewport: Viewport; seed: number; probe: Probe | null; readyMs: number; pad?: boolean }) {
  const context = await browser.newContext(contextOptions(viewport));
  await context.addInitScript({ content: HMR_FREEZE_SCRIPT });
  // the stub gamepad, before the game's first getGamepads() read: for a key state whose script has a pad step
  if (pad) await context.addInitScript({ content: PAD_INIT_SCRIPT });
  if (probe?.script) await context.addInitScript({ content: probe.script });
  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on('pageerror', (e) => {
    if (pageErrors.length < 20) pageErrors.push(firstLine(e));
  });
  try {
    const resp = await page.goto(kitUrl(url, { seed, paused: true }), { waitUntil: 'load', timeout: Math.max(PAGE_MS, readyMs) });
    if (resp && !resp.ok()) throw new Error(`the page answered HTTP ${resp.status()}`);
    await waitForKit(page, readyMs);
    await callKit(page, 'pause');
  } catch (err) {
    await context.close().catch(() => {});
    throw err;
  }
  const guard = closeWhenStuck(page);
  const close = async () => {
    guard.stop();
    await context.close().catch(() => {});
  };
  return { page, pageErrors, close, stuck: guard.stuck };
}

/** Tick `n` frames in calls of at most 60. */
async function tick(page: Page, n: number) {
  let left = Math.max(0, Math.round(n));
  while (left > 0) {
    const k = Math.min(60, left);
    const r = await callKit(page, 'tick', [k], CALL_MS);
    if (r && r.ok === false) throw new Error(`tick failed: ${r.error}`);
    left -= k;
  }
}

/** Set a key state up on a fresh page: its script's steps (screenshots skipped), else an inject and ticks. */
async function setUp(page: Page, state: CloseupState, { outDir, viewport }: { outDir: string; viewport: Viewport }) {
  if (Array.isArray(state.steps)) {
    const ctx = { page, outDir, screenshots: [], viewport, kit: true, shotPrefix: 'closeup-setup-' };
    for (const step of state.steps) {
      if (step.kind === 'screenshot') continue;
      const r = await runStep(step, ctx);
      if (!r.ok) throw new Error(`step ${step.kind} failed: ${r.error}`);
    }
    return;
  }
  if (state.inject) {
    const r = await callKit(page, 'inject', [state.inject]);
    if (r && r.ok === false) throw new Error(`inject ${state.inject} failed: ${r.error}`);
  }
  await tick(page, state.ticks ?? 60);
}

/** Tick one frame at a time (wall time between, so GLBs load) until the probe sees a rig, up to RIG_WAIT_MS. */
async function waitForRigs(page: Page, waitMs: number) {
  const until = Date.now() + waitMs;
  for (;;) {
    const n = await page.evaluate(() => {
      const P = window.__pixelriverThree;
      // no probe, or a page that never made a three.js scene or renderer (a 2D game): nothing to wait for
      if (!P || (Array.isArray(P.scenes) && Array.isArray(P.renderers) && !P.scenes.length && !P.renderers.length)) return -1;
      const s = P.rig && typeof P.rig.summary === 'function' ? P.rig.summary() : null;
      return s && Array.isArray(s.rigs) ? s.rigs.length : 0;
    }).catch(() => 0);
    if (n !== 0 || Date.now() >= until) return n;
    await callKit(page, 'tick', [1], CALL_MS).catch(() => null);
    await sleep(200);
  }
}

const writeDataUrl = (file: string, url: unknown) => {
  const m = /^data:image\/png;base64,(.+)$/s.exec(String(url ?? ''));
  if (!m) return false;
  writeFileSync(file, Buffer.from(m[1], 'base64'));
  return true;
};

/** One rig the probe saw at a key state. */
type Rig = { id: string; label?: string; followed?: boolean; down?: string; pos?: number[]; view?: { off?: number } | null };

/** Two rigs this close (m, hips to hips) stand in one place: a pile of cleared bodies, one model drawn twice. */
export const SAME_PLACE_M = 0.15;

/**
 * Which rigs of a key state get a close-up: standing ones first (the followed one, then the nearest the middle of the
 * frame), then bodies down (lying, or playing a death or knocked-out clip); one per place (rigs within SAME_PLACE_M of
 * one already taken are the same pile of bodies); at most `maxActors`. Notes say what was left out.
 */
export function pickActors(rigs: Rig[], maxActors = MAX_ACTORS) {
  const sorted = [...rigs].sort((a, b) => Number(Boolean(a.down)) - Number(Boolean(b.down)) || Number(Boolean(b.followed)) - Number(Boolean(a.followed)) || (a.view?.off ?? 9) - (b.view?.off ?? 9));
  const near = (a: Rig, b: Rig) => Array.isArray(a?.pos) && Array.isArray(b?.pos) && a.pos.length === 3 && b.pos.length === 3 && Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1], a.pos[2] - b.pos[2]) <= SAME_PLACE_M;
  const kept: Rig[] = [];
  const piled: Rig[] = [];
  for (const r of sorted) {
    if (kept.some((k) => near(k, r))) piled.push(r);
    else kept.push(r);
  }
  const order = kept.slice(0, maxActors);
  const notes = [];
  if (piled.length) notes.push(`${countOf(piled.length, 'rig')} in the same place as one shown (${piled.slice(0, 3).map((r) => r.id).join(', ')}): one close-up for the place`);
  if (kept.length > order.length) notes.push(`${kept.length} rigs in different places, close-ups of the first ${order.length} (standing ones first: the followed one, then the nearest the middle)`);
  return { order, notes };
}

/** A character close-up is good: both renders, and the body at least MIN_SHARE of the frame height (one standing up: a body lying down is short in any frame). */
export function characterOk({ share, files, down = null }: { share: number | null; files: string[]; down?: string | null }) {
  return files.length === 2 && share !== null && (Boolean(down) || share >= MIN_SHARE);
}

/** Characters and holds at one key state, on its page. `noScene`: the page made no three.js scene or renderer. */
async function actorsAt(page: Page, state: CloseupState, { outDir, probe, maxActors, rigWaitMs }: { outDir: string; probe: Probe | null; maxActors: number; rigWaitMs: number }) {
  const out: { characters: Character[]; holds: CloseupResult['holds']; notes: string[]; noScene: boolean } = { characters: [], holds: [], notes: [], noScene: false };
  const seen = await waitForRigs(page, rigWaitMs);
  if (seen < 0) {
    out.noScene = true;
    return out;
  }
  const summary = await page.evaluate(rigSummaryProbe).catch((e): { error: string; rigs?: undefined } => ({ error: firstLine(e) }));
  const rigs = Array.isArray(summary?.rigs) ? summary.rigs : [];
  if (field(summary, 'error')) out.notes.push(`${state.name}: the rig probe failed (${String(field(summary, 'error')).slice(0, 200)}): no character close-ups`);
  else if (!rigs.length) out.notes.push(`${state.name}: no skinned character visible`);
  const { order, notes } = pickActors(rigs, maxActors);
  out.notes.push(...notes.map((n) => `${state.name}: ${n}`));
  for (const rig of order) {
    const shot = await page.evaluate(rigCloseupProbe, [rig.id, CHARACTER_FILL] as const).catch((e): RigCloseupShot => ({ error: String(e?.message ?? e).split('\n')[0] }));
    const base = `char-${slug(state.name)}-${slug(rig.id)}`;
    const files: string[] = [];
    const lost = shot?.drawn === false;
    if (!lost && shot?.lit && writeDataUrl(path.join(outDir, `${base}-lit.png`), shot.lit)) files.push(`${base}-lit.png`);
    if (!lost && shot?.grey && writeDataUrl(path.join(outDir, `${base}-grey.png`), shot.grey)) files.push(`${base}-grey.png`);
    const share = typeof shot?.share === 'number' ? shot.share : null;
    out.characters.push({
      state: state.name,
      id: rig.id,
      label: rig.label ?? rig.id,
      followed: Boolean(rig.followed),
      ...(rig.down ? { down: String(rig.down) } : {}),
      share,
      ok: characterOk({ share, files, down: rig.down }),
      files,
      ...(lost ? { drawn: false as const } : {}),
      ...(shot?.error ? { error: String(shot.error).slice(0, 200) } : {}),
      ...(shot?.greyError ? { greyError: String(shot.greyError).slice(0, 200) } : {}),
    });
  }
  if (probe?.holdCall) {
    // the hold check's own read (hold-probe.mts): the game's aim from game.holds when it publishes one, as pixelriver hold check
    const st = typeof probe.gameAim === 'function' ? await callKit(page, 'state', [], CALL_MS).catch(() => null) : null;
    const h = await page.evaluate(probe.holdCall(holdReadOpts(st, probe))).catch((e) => ({ found: false, reason: String(e?.message ?? e).split('\n')[0] }));
    if (field(h, 'found')) {
      const file = `hold-${slug(state.name)}-${slug(field(h, 'id'))}.png`;
      const wrote = field(h, 'tile') ? writeDataUrl(path.join(outDir, file), field(h, 'tile')) : false;
      // page.evaluate of the hold probe's measureHold (hold-probe.page.mjs): the check above proves found is set, not the readout's other fields
      out.holds.push(holdRecord(state.name, h as HoldReadout, { file: wrote ? file : null, gradeHold: probe.gradeHold }));
    }
  }
  return out;
}

/**
 * The file name stem of each hero's strip: hero-<region>, or hero-<scene>-<region> for a region name that more than
 * one scene's heroes share (the critic packet captures every scene's heroes into one folder), numbered if still taken.
 */
export function heroBases(heroes: Array<{ region: string; scene?: string | null }>) {
  const count = new Map<string, number>();
  for (const h of heroes) count.set(slug(h.region), (count.get(slug(h.region)) ?? 0) + 1);
  const taken = new Set<string>();
  return heroes.map((h) => {
    const plain = `hero-${slug(h.region)}`;
    let base = count.get(slug(h.region))! > 1 && h.scene ? `hero-${slug(h.scene)}-${slug(h.region)}` : plain;
    for (let k = 2; taken.has(base); k += 1) base = `${plain}-${k}`;
    taken.add(base);
    return base;
  });
}

/** One hero's strip on its own page: inject its close-up state, then frames 1, 15 and 30, cropped, with the motion flag. */
async function heroStrip(browser: Browser, url: string, job: HeroJob & { settleMs?: number; settleTicks?: number }, { outDir, viewport, seed, probe, readyMs, base = `hero-${slug(job.region)}` }: { outDir: string; viewport: Viewport; seed: number; probe: Probe | null; readyMs: number; base?: string }): Promise<{ missing: true; reason: string } | { missing: false; files: string[]; strip: string; diff: string; still: boolean; motionShare: number; pageErrors: string[] }> {
  const session = await openPage(browser, url, { viewport, seed, probe, readyMs, pad: Array.isArray(job.steps) && job.steps.some((x) => x.kind === 'pad') });
  try {
    // job.state is set: captureCloseups, the only caller, sends a job without one to missing instead (closeups.mts:615)
    if (Array.isArray(job.steps)) await setUp(session.page, { name: job.state!, steps: job.steps }, { outDir, viewport });
    else {
      const r = await callKit(session.page, 'inject', [job.state]);
      if (r && r.ok === false) return { missing: true, reason: `the game cannot set up its close-up state ${job.state} (${String(r.error ?? 'inject failed').slice(0, 160)}): declare it in definePlaytest({ scenarios }) with a camera on ${job.region}` };
      // assets load in wall time while the clock is paused: give them time, then let the state settle
      await sleep(job.settleMs ?? HERO_SETTLE_MS);
      await tick(session.page, job.settleTicks ?? HERO_SETTLE_TICKS);
    }
    const crops: Array<ReturnType<typeof cropFrame>> = [];
    const files: string[] = [];
    let at = 0;
    for (const f of HERO_FRAMES) {
      await tick(session.page, f - at);
      at = f;
      const frame = decodePng(await session.page.screenshot({ type: 'png' }));
      const crop = cropFrame(frame, heroRect(job, frame, job.lead));
      crops.push(crop);
      const file = `${base}-f${f}.png`;
      writeFileSync(path.join(outDir, file), encodePng(crop));
      files.push(file);
    }
    const share = motionShare(crops);
    const diff = `${base}-diff.png`;
    writeFileSync(path.join(outDir, diff), encodePng(diffImage(crops)));
    const strip = `${base}-strip.png`;
    writeFileSync(path.join(outDir, strip), encodePng(heroStripImage(crops, { region: job.region, share })));
    return { missing: false, files, strip, diff, still: isStill(share), motionShare: share, pageErrors: session.pageErrors.slice(0, 5) };
  } catch (err) {
    const held = session.stuck();
    throw held ? new Error(held) : err;
  } finally {
    await session.close();
  }
}

/**
 * Capture the close-up set into `outDir`: characters (lit and grey) and holds at each key state, and every hero's
 * strip. Never throws for one state or hero that fails: it is listed with its error. Writes closeups.json and a sheet
 * per kind (sheet-characters.png, sheet-holds.png). `readyMs`: how long the game may take to start (kit-driver.mts
 * startLimit).
 */
export async function captureCloseups({ browser, url, outDir, states = [], heroes = [], viewport = DEFAULT_VIEWPORT, seed = 1, probe = null, maxActors = MAX_ACTORS, rigWaitMs = RIG_WAIT_MS, readyMs = 30_000 }: {
    browser: any; url: string; outDir: string; states?: Array<{ name: string; steps?: any[]; inject?: string; ticks?: number }>;
    heroes?: ReturnType<typeof heroJobs>; viewport?: Viewport; seed?: number; probe?: Awaited<ReturnType<typeof loadProbe>> | null;
    maxActors?: number; rigWaitMs?: number; readyMs?: number;
  }) {
  mkdirSync(outDir, { recursive: true });
  const pr = probe ?? (await loadProbe());
  const notes: string[] = [];
  const result: CloseupResult = { probe: pr.source ?? (pr.script ? 'given' : 'absent'), characters: [], holds: [], heroes: [], missing: [], failed: [], notes, sheets: [] };
  const keyStates = states.slice(0, MAX_CLOSEUP_STATES);
  if (states.length > keyStates.length) result.notes.push(`${states.length} key states: close-ups at the first ${MAX_CLOSEUP_STATES} (${states.slice(MAX_CLOSEUP_STATES).map((s) => s.name).join(', ')} not set up)`);
  if (keyStates.length && !pr.script) result.notes.push('character and hold close-ups need the three probe, and the probe given has no script: not taken; hero strips are');
  const noScene: string[] = [];
  if (pr.script) {
    for (const st of keyStates) {
      let session: Awaited<ReturnType<typeof openPage>> | null = null;
      try {
        session = await openPage(browser, url, { viewport, seed, probe: pr, readyMs, pad: Array.isArray(st.steps) && st.steps.some((x) => x.kind === 'pad') });
        await setUp(session.page, st, { outDir, viewport });
        const got = await actorsAt(session.page, st, { outDir, probe: pr, maxActors, rigWaitMs });
        const held = session.stuck();
        if (held) throw new Error(held);
        result.characters.push(...got.characters);
        result.holds.push(...got.holds);
        result.notes.push(...got.notes);
        if (got.noScene) noScene.push(st.name);
      } catch (err) {
        result.failed.push({ kind: 'state', state: st.name, error: session?.stuck() ?? firstLine(err) });
      } finally {
        await session?.close();
      }
    }
  }
  // one line for the key states whose page drew no three.js scene; a game that draws none at any of them (a 2D game) is
  // no gap: those close-ups are for 3D scenes, said once as such
  if (noScene.length) {
    result.notes.push(noScene.length === keyStates.length
      ? 'character and hold close-ups are for three.js scenes, and the game draws none at its key states (a 2D game): none taken, as expected'
      : `${noScene.join(', ')}: the game draws no three.js scene there: no character or hold close-ups`);
  }
  const bases = heroBases(heroes);
  for (const [i, job] of heroes.entries()) {
    if (!job.state) {
      result.missing.push({ region: job.region, scene: job.scene, reason: `no close-up state: pixelriver scene regions ${job.scene ?? '<scene>'} --hero ${job.region} --closeup <setup scenario that frames it up close>` });
      continue;
    }
    try {
      const s = await heroStrip(browser, url, job, { outDir, viewport, seed, probe: pr, readyMs, base: bases[i] });
      if (s.missing) result.missing.push({ region: job.region, scene: job.scene, state: job.state, reason: s.reason });
      else result.heroes.push({ region: job.region, scene: job.scene, state: job.state, crop: job.crop, techniques: job.techniques, frames: [...HERO_FRAMES], files: s.files, strip: s.strip, diff: s.diff, still: s.still, motionShare: s.motionShare });
    } catch (err) {
      result.failed.push({ kind: 'hero', region: job.region, scene: job.scene, state: job.state, error: firstLine(err) });
    }
  }
  result.notes.push(...sameHeroStrips(result.heroes, (f) => readFileSync(path.join(outDir, f))));
  // the sheets: one cell per character (lit | grey) and per hold tile
  const read = (f: string) => {
    try {
      return decodePng(readFileSync(path.join(outDir, f)));
    } catch {
      return null;
    }
  };
  const charCells = result.characters.filter((c) => c.files.length).map((c) => c.files.map((f) => ({ img: read(f), label: `${c.id} ${c.state} ${/grey/.test(f) ? 'grey' : 'lit'}${c.share !== null ? ` h${c.share.toFixed(2)}` : ''}` })));
  if (charCells.length) {
    writeFileSync(path.join(outDir, 'sheet-characters.png'), encodePng(withNote(composeWrapped(charCells, { height: 360, maxTileWidth: 480 }), `drawn on ${rendererName(await probeRenderer(browser))}`)));
    result.sheets.push('sheet-characters.png');
  }
  const holdCells = result.holds.filter((h) => h.file).map((h) => [{ img: read(h.file!), label: `${h.grade ? (h.grade.ok ? 'PASS ' : h.grade.unmeasured ? 'UNMEASURED ' : h.grade.fails.length ? 'FAIL ' : 'NO AIM ') : ''}${h.id} ${h.state}${h.gripToPalmCm !== null ? ` grip ${h.gripToPalmCm} cm` : ''}` }]);
  if (holdCells.length) {
    writeFileSync(path.join(outDir, 'sheet-holds.png'), encodePng(withNote(composeWrapped(holdCells, { height: 360, maxTileWidth: 480 }), `drawn on ${rendererName(await probeRenderer(browser))}`)));
    result.sheets.push('sheet-holds.png');
  }
  writeFileSync(path.join(outDir, 'closeups.json'), `${JSON.stringify(result, null, 2)}\n`);
  return result;
}

/**
 * A note per group of hero close-ups whose frames are the same image (byte for byte): they cannot be judged apart, so
 * each needs its region's crop or a close-up state of its own. `read` gives a file's bytes (a file it cannot read is
 * left out of the comparison).
 */
export function sameHeroStrips(heroes: Array<{ region: string; scene?: string | null; state?: string; crop?: string; files?: string[] }>, read: (file: string) => Buffer): string[] {
  const groups = new Map<string, typeof heroes>();
  for (const h of heroes) {
    const files = Array.isArray(h.files) ? h.files : [];
    if (!files.length) continue;
    let key = '';
    try {
      key = files.map((f) => createHash('sha256').update(new Uint8Array(read(f))).digest('hex')).join('|');
    } catch {
      continue;
    }
    groups.set(key, [...(groups.get(key) ?? []), h]);
  }
  const out: string[] = [];
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const who = g.map((h) => (h.scene ? `${h.scene}/${h.region}` : h.region)).join(', ');
    const scene = g[0].scene ?? '<scene>';
    const how = g.some((h) => h.crop !== 'region') ? `crop each to its region (pixelriver scene regions ${scene} --hero <name> --crop region)` : 'move each region onto its hero (pixelriver scene regions --add) or give each a close-up state of its own (--closeup)';
    out.push(`heroes ${who}: their close-ups are the same image (state ${[...new Set(g.map((h) => h.state ?? '?'))].join(', ')}, crop ${[...new Set(g.map((h) => h.crop ?? 'frame'))].join(', ')}), so no technique can be judged apart: ${how}, then make the packet again`);
  }
  return out;
}

/** The close-up set in a few lines for a packet's text and brief. */
export function closeupLines(r: CloseupResult | null | undefined, { dir = 'closeups' }: { dir?: string } = {}) {
  if (!r) return [];
  const lines = [];
  const shown = r.characters.filter((c) => c.drawn !== false);
  const small = shown.filter((c) => !c.ok);
  if (shown.length) lines.push(`characters: ${countOf(shown.length, 'close-up')} lit and grey (${dir}/char-*.png, ${dir}/sheet-characters.png)${small.length ? `; ${small.length} under ${Math.round(MIN_SHARE * 100)}% of the frame height or missing a render: ${small.slice(0, 3).map((c) => `${c.id} at ${c.state}${c.share !== null ? ` ${Math.round(c.share * 100)}%` : ''}`).join(', ')}` : ''}`);
  for (const c of r.characters) if (c.drawn === false) lines.push(`character ${c.id} at ${c.state}: ${NOT_DRAWN}`);
  if (r.holds.length) {
    const graded = (h: CloseupResult['holds'][number]) => holdGradeText(h.grade);
    const nums = (h: CloseupResult['holds'][number]) => [h.gripToPalmCm !== null ? `grip to palm ${h.gripToPalmCm} cm` : null, h.palmVsGripDeg !== null ? `palm vs grip ${h.palmVsGripDeg} deg` : null, typeof h.insidePct?.main === 'number' ? `hand inside the held mesh ${h.insidePct.main}%` : null, typeof h.muzzleAngleDeg === 'number' ? `muzzle ${h.muzzleAngleDeg} deg off the game's aim` : null, typeof h.heldLengthM === 'number' ? `held item ${h.heldLengthM} m long` : null].filter(Boolean);
    lines.push(`holds: ${r.holds.map((h) => `${h.id} at ${h.state}${nums(h).length ? ` (${nums(h).join(', ')})` : ''}${graded(h)}`).join('; ')} (${dir}/hold-*.png)`);
  }
  // heroes of more than one scene, captured, missing or failed: each named with its scene
  const scenes = new Set([...r.heroes, ...r.missing, ...r.failed.filter((f) => f.kind === 'hero')].map((h) => h.scene ?? null));
  const heroName = (h: { scene?: string | null; region?: string }) => (scenes.size > 1 && h.scene ? `${h.scene}/${h.region}` : h.region);
  for (const h of r.heroes) {
    const where = h.crop === 'region' ? 'region' : 'frame';
    const moved = (h.still ?? isStill(h.motionShare ?? 0))
      ? `nothing in the ${where} changes between frames: a still card where moving water, fire or smoke should be`
      : `${pctText(h.motionShare ?? 0)} of the ${where} changes between frames (the last tile marks it pink: rain, particles and characters count too, so look at what moves; the share is no verdict)`;
    lines.push(`hero ${heroName(h)}: ${h.strip} at ${h.state} frames ${h.frames.join(', ')} and a difference tile: ${moved}; techniques to judge: ${h.techniques.join(', ')}`);
  }
  for (const m of r.missing) lines.push(`hero ${heroName(m)}: MISSING: ${m.reason}`);
  for (const f of r.failed) lines.push(`${f.kind} ${f.kind === 'hero' ? heroName(f) : f.state}: not captured (${f.error})`);
  for (const n of r.notes) lines.push(`note: ${n}`);
  return lines;
}
