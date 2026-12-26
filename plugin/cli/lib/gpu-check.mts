// The GPU check: every capture PixelRiver judges is rendered on SwiftShader, but players run the game on a GPU, and a game
// that picks a quality tier from its own renderer probe (MSAA, float targets) runs a path SwiftShader never shows.
// An example: with 4x MSAA, on hardware only, a beam shader's pow() of a slightly negative uv gives NaN on
// D3D11; bloom spreads it over most of the frame and tone mapping turns it black. Every gate run and script run on
// SwiftShader passes it. So one browser on the machine's GPU (when it has one) replays what the SwiftShader run
// captured, and a frame with detail on SwiftShader that goes blank on the GPU (or a scenario that fails only there)
// fails the run. Under PIXELRIVER_PLAYTEST_GPU=1 the run itself is on the GPU, so the extra browser is SwiftShader and the
// comparison runs the other way. The scenario gate takes that software replay only of a scenario one of whose GPU frames
// looks blank by itself (ownFrames), of one whose last comparison failed or is owed, and of each scenario once at
// Finishing, for players without a graphics card: the run is already on the hardware players use, and a software replay
// of everything beside each gate took longer than the gate. A frame looked at by itself is 'looked', never 'ok': a blank
// scene under a HUD passes that look, so it neither clears nor stands for a comparison. The run's own captures and reports stay as they are: the extra browser's frames only feed this comparison, in
// the run's gpu/ (or swiftshader/) folder under names of their own (<shot>-gpu.png,
// gpu-shot-1.png), so a capture:<shot> reference never resolves to one. Eval runs (PIXELRIVER_TEST=1) get the check; only
// node --test leaves it out.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { closesPromptly } from './browser-close.mts';
import { errorMessage, field } from './guards.mts';
import { findProjectRoot } from './project-root.mts';
import { decodePng, detailTiles, frameDetail } from './png.mts';
import { glErrors, mergeWarnings, probeRenderer } from './page-watch.mts';
import { toPosix } from './paths.mts';
import { meantCommand } from './scenario-runs.mts';
import type { Browser, BrowserType } from 'playwright';

type GpuMode = 'auto' | 'off' | 'gpu-run' | 'test';
type Renderer = Awaited<ReturnType<typeof probeRenderer>>;
type Frame = { width: number; height: number; data: Uint8Array };
type Region = { x: number; y: number; width: number; height: number };
type Detail = { detail: number; luma: number };
type Counts = { same: number; of: number; detailed: number; flat: number };
type Uncertain = { ref: Detail; gpu: Detail; tiles: number };
type Sample = { edges: number; pairs: number; lum: number; n: number };
type Tile = NonNullable<ReturnType<typeof detailTiles>>[number];
/** One frame compared: with its tile counts, and `uncertain` only when the tiles that differ went blank and the whole did not. */
type Compared = { ref: Detail; gpu: Detail; blank: boolean; tiles?: undefined; uncertain?: undefined } | { ref: Detail; gpu: Detail; blank: boolean; tiles: Counts; uncertain?: Uncertain };
/**
 * A pair of frames, by their PNG files, to compare (SwiftShader `ref`, GPU `gpu`); `cut`: the retake's looks at the GPU
 * frame ended at the run's time cap before their window did.
 */
type PairIn = { label: string; ref: string; gpu: string; group?: string; region?: Region | null; looks?: number; lookMs?: number; cut?: boolean };
/** A frame comparePairs compared. */
type Pair = { label: string; group?: string; size?: string; ref: Detail; gpu: Detail; tiles?: Counts; refFile: string; gpuFile: string; looks?: number; lookMs?: number; why?: undefined };
/**
 * An entry comparePairs did not compare, or a replay that was owed: then `pictures` are the card's own that nothing was
 * compared with (those that look blank by themselves, `flat`, else its first) and `gpuFile` the first of them. `size`: a
 * size other than the scenario's first. `stands`: its size was compared, or looked at, before on the same files.
 */
export type NotCompared = { label: string; why: string; group?: string; size?: string; suspect?: string; owed?: unknown; noSoftware?: true; stands?: true; refFile?: string; gpuFile?: string; pictures?: Array<{ label: string; file: string; flat?: true }>; looks?: number; lookMs?: number };
/** What a gpuCheck report lists for one frame. */
type ShotRow = { label: string; ref: Detail; gpu: Detail; tiles?: Counts; refFile?: string | null; gpuFile?: string | null; looks?: number; lookMs?: number };
type Warnings = ReadonlyArray<object | null | undefined>;
/** A frame's state in a comparison: a frame that compared is 'fine' or 'blank', one that did not (a suspect) is 'unsure'. */
type State = { s: 'blank' | 'fine'; f: Pair } | { s: 'unsure'; f: NotCompared };

/**
 * Blank on the GPU: under this share of the SwiftShader frame's detail. Measured on a desktop GPU: blank
 * frames 0.038-0.053 of their reference; 25 healthy pairs of one 3D game 0.93-1.11; 8 healthy three.js and Phaser games in
 * their own loop 0.97-1.10. About 4x margin on both sides.
 */
export const BLANK_RATIO = 0.25;
/** A reference frame with less detail than this (a black fade, a flat screen) is never compared. */
export const MIN_DETAIL = 0.02;
/**
 * A tile (1/64 of the frame) whose samples differ between the two renderers in under this share is the same on both
 * and left out: a DOM HUD over the canvas. Its text drew pixel-identical on SwiftShader and a desktop GPU (0.0% of
 * samples), while a flat canvas under it differed in 8-100% of each tile; a 28%-wide text panel kept a blank canvas at
 * 0.47 of its reference detail when the whole page was measured.
 */
export const SAME_SHARE = 0.02;
/**
 * Also blank: the tiles that go flat on the GPU (under BLANK_RATIO of their own SwiftShader detail) hold this share of
 * the SwiftShader detail, over at least MIN_FLAT_TILES tiles: half the scene gone, while what is left keeps the whole
 * above BLANK_RATIO. Weighted by detail, so near-empty tiles (a sky) barely count.
 */
export const FLAT_TILE_SHARE = 0.5;
export const MIN_FLAT_TILES = 6;
/**
 * A frame looks blank by itself (no reference beside it) when its whole detail is under MIN_DETAIL, or when this share
 * of its tiles hold next to none (under EMPTY_TILE): a flat canvas under a HUD's text. A calm screen of the game's own (a
 * title on one colour) looks the same, so the frame is flagged, never failed, and one software replay decides.
 */
export const EMPTY_SHARE = 0.75;
export const EMPTY_TILE = 0.005;
/**
 * The tiles that differ stand for the frame when they are at least this share of its tiles; fewer, and the frame is
 * judged whole. Two renderers that draw a scene the same almost everywhere (pixel art, a 2D canvas, a kit-stepped frame)
 * differ only where wall time differs: a blinking "PRESS START" or a timed toast over a flat bar, off in the GPU shot,
 * left 2 of 64 tiles kept, and those 2 alone called a fully drawn frame blank. But a dark scene's
 * few lit tiles going black on the GPU, beside a DOM text bar drawn the same, looks just like that toast: judged whole,
 * a fully black canvas under 5-12 lit tiles passed. So from more than FEW_KEPT tiles, kept tiles that go
 * blank while the whole frame does not make the frame uncertain: not compared (owed, retaken), never failed, never ok.
 * Kit-stepped frames (the gate, scripts) are retaken with looks over wall time (kit-driver retakeLooks), where a blink
 * or a toast shows again, so from 2 tiles (2-4 lit tiles going black must not pass as ok); `pixelriver playtest`'s
 * last frames (the game's own loop, one look) from 5 (FEW_KEPT_LOOP), so a blinking prompt there stays ok. A blank
 * canvas under a 28vw text panel keeps 46.
 */
export const KEPT_SHARE = 0.25;
export const FEW_KEPT = 1;
export const FEW_KEPT_LOOP = 4;
/**
 * GPU replays still unstarted this long after the SwiftShader run finished are not started (a time-cap note); the
 * retakes get a cap of their own as long, from when they start. Either way what was not started is owed next run.
 */
export const GPU_GRACE_MS = 60_000;
/** The GPU launch gives up after this long (a driver that hangs must not hold the run). */
export const GPU_LAUNCH_TIMEOUT_MS = 30_000;
/** Pages the GPU browser runs at once (never more than --jobs). */
export const GPU_PAGES = 4;
/**
 * A frame that looks blank on the GPU, or a scenario that fails only there, is taken again on a fresh GPU browser. A
 * CSS transition, a Web Animation, a setTimeout scene switch or a DOM card shown a moment after a click runs on wall
 * time, and the GPU reaches a kit-stepped step far sooner than SwiftShader does (a heavy scene's first SwiftShader shot
 * alone takes 3.5-9 s), so a boot splash or fade can still cover a frame, a card not be shown yet or be gone, a menu
 * button not be shown yet. So each frame with a reference is looked at over wall time (kit-driver.mts retakeLooks):
 * from its own settle after the step before it until at least this long after it and until the retake has run as long
 * as SwiftShader had when it got there (paceWaitMs), and the first fine look decides it; for a GPU-only failure each
 * input or check step also waits until SwiftShader's time there, at least this long into the run. A kit-stepped frame
 * really blank on the GPU is blank at every look. Only a frame blank at every look, or a run that fails at the same step
 * again, fails; a frame or step the retake did not reach is not compared (owed next run). That wall time is the retake
 * page's own, held from its first step (kit-driver holdPageTime) and moved on only by the retake's waits and looks, so
 * a busy machine's slow page calls and screenshots move no wall-time effect past the looks.
 */
export const RETAKE_SETTLE_MS = 2000;
/** `pixelriver playtest`: the GPU session waits at most this long for the SwiftShader session to reach a point of its timeline. */
export const PACE_MAX_MS = 180_000;

/**
 * When the GPU check runs, from `PIXELRIVER_PLAYTEST_GPU` (read like gpuWanted): unset 'auto' (the extra browser is on the GPU,
 * when the machine has one); 0/false/no/off 'off' (the user's word, or a broken driver); 1/true/yes/on 'gpu-run' (the
 * run itself is on the GPU, so the extra browser is SwiftShader); under node --test 'test': no check, no report key,
 * no line. PIXELRIVER_TEST=1 is not a test run here: an unattended run (CI, automation) may set it for its key store,
 * and its games get the check.
 */
export function gpuCheckMode(env = process.env): GpuMode {
  if (env?.NODE_TEST_CONTEXT) return 'test';
  const v = String(env?.PIXELRIVER_PLAYTEST_GPU ?? '').trim();
  if (/^(0|false|no|off)$/i.test(v)) return 'off';
  if (/^(1|true|yes|on)$/i.test(v)) return 'gpu-run';
  return 'auto';
}

/** A library caller's `gpuCheck` option over the env: true runs it ('auto'), false leaves it out ('test'), a mode name is that mode. */
export function resolveGpuCheckMode(option: unknown, env = process.env): GpuMode {
  if (option === true) return 'auto';
  if (option === false) return 'test';
  if ((['auto', 'off', 'gpu-run', 'test'] as readonly unknown[]).includes(option)) return option as GpuMode;
  return gpuCheckMode(env);
}

/** Whether a mode runs the check (its extra browser launches). */
export const gpuChecking = (mode: GpuMode) => mode === 'auto' || mode === 'gpu-run';

/**
 * Where the extra browser's frames go in a mode: `reverse` (PIXELRIVER_PLAYTEST_GPU=1: the run is on the GPU, the extra
 * browser on SwiftShader), the run-folder subfolder, the screenshot suffix and `pixelriver playtest`'s shot name.
 */
export function checkSide(mode: GpuMode) {
  return mode === 'gpu-run'
    ? { reverse: true, dir: 'swiftshader', suffix: '-swiftshader', shot: 'swiftshader-shot-1.png' }
    : { reverse: false, dir: 'gpu', suffix: '-gpu', shot: 'gpu-shot-1.png' };
}

/** The report's gpuCheck for a mode that does not run it: off, or nothing under tests. */
export function gpuCheckSkipped(mode: GpuMode) {
  if (mode === 'off') return { status: 'off', why: 'PIXELRIVER_PLAYTEST_GPU=0' };
  return null;
}

/**
 * Does the frame go blank on the GPU? Only when the SwiftShader frame shows something (detail >= MIN_DETAIL) and the
 * GPU frame keeps under BLANK_RATIO of it. Brightness is reported, never judged: a softer GPU look (thicker bloom, MSAA
 * edges) keeps most of its detail, and a black SwiftShader frame is never a reference.
 * @param ref the SwiftShader frame's frameDetail
 * @param gpu the GPU frame's frameDetail
 */
export function goesBlank(ref: { detail: number }, gpu: { detail: number }) {
  return Boolean(ref && gpu) && ref.detail >= MIN_DETAIL && gpu.detail < BLANK_RATIO * ref.detail;
}

const ratio = (s: Sample) => (s.pairs ? Math.round((s.edges / s.pairs) * 10000) / 10000 : 0);
const sum = <T,>(list: T[], pick: (t: T) => Sample) => list.reduce<Sample>((acc, t) => {
  const s = pick(t);
  return { edges: acc.edges + s.edges, pairs: acc.pairs + s.pairs, lum: acc.lum + s.lum, n: acc.n + s.n };
}, { edges: 0, pairs: 0, lum: 0, n: 0 });
const measured = (s: Sample) => ({ detail: ratio(s), luma: s.n ? Math.round((s.lum / s.n) * 10) / 10 : 0 });

/**
 * Compare a SwiftShader frame with the GPU frame of the same state, without what both draw the same: the frame is split
 * into 8 x 8 tiles, the tiles under SAME_SHARE of differing samples (a DOM HUD, a panel of text) are left out, and the
 * rest is measured on each side, when it is at least KEPT_SHARE of the tiles (fewer: the whole frame is measured, so a
 * toast or blink on wall time over a flat bar is no blank; from more than FEW_KEPT, kept tiles that go blank when the
 * whole does not make it `uncertain`). Blank: what is measured keeps under BLANK_RATIO of its detail (goesBlank), or
 * tiles holding half its detail go flat (FLAT_TILE_SHARE). Frames of different sizes, and a region with no area (a
 * canvas still hidden when it was read), are measured whole.
 * @param [region] device px (the canvas, in `pixelriver playtest`)
 * @param [o] the most kept tiles that are never uncertain (FEW_KEPT; FEW_KEPT_LOOP for `pixelriver playtest`)
 */
export function compareFrames(ref: Frame, gpu: Frame, region?: Region | null, { fewKept = FEW_KEPT }: { fewKept?: number } = {}): Compared {
  const tiles = detailTiles(ref, gpu, region);
  // a region with no area in the frame compares nothing: never "ok" on that, measure the whole frame
  if (tiles && !tiles.length && region) return compareFrames(ref, gpu, null, { fewKept });
  if (!tiles) {
    const where = region && frameDetail(ref, region).samples ? region : null;
    const r = frameDetail(ref, where);
    const g = frameDetail(gpu, where);
    return { ref: { detail: r.detail, luma: r.luma }, gpu: { detail: g.detail, luma: g.luma }, blank: goesBlank(r, g) };
  }
  const kept = tiles.filter((t) => t.a.n && t.diff / t.a.n >= SAME_SHARE);
  const weightOf = (list: Tile[]) => list.reduce((n, t) => n + ratio(t.a), 0);
  const judge = (used: Tile[]) => {
    const r = measured(sum(used, (t) => t.a));
    const g = measured(sum(used, (t) => t.b));
    const detailed = used.filter((t) => ratio(t.a) >= MIN_DETAIL);
    const flat = detailed.filter((t) => ratio(t.b) < BLANK_RATIO * ratio(t.a));
    const mostFlat = flat.length >= MIN_FLAT_TILES && weightOf(flat) >= FLAT_TILE_SHARE * weightOf(detailed);
    return { r, g, detailed, flat, blank: goesBlank(r, g) || mostFlat };
  };
  // nothing differs: the same frame on both renderers; a few tiles that differ (wall time) do not stand for the frame
  const few = kept.length < Math.max(1, Math.ceil(KEPT_SHARE * tiles.length));
  const j = judge(kept.length && !few ? kept : tiles);
  const out: Extract<Compared, { tiles: Counts }> = { ref: j.r, gpu: j.g, tiles: { same: tiles.length - kept.length, of: tiles.length, detailed: j.detailed.length, flat: j.flat.length }, blank: kept.length > 0 && j.blank };
  if (few && kept.length > fewKept && !out.blank) {
    const k = judge(kept);
    if (k.blank) out.uncertain = { ref: k.r, gpu: k.g, tiles: kept.length };
  }
  return out;
}

const firstLine = (err: unknown) => String(errorMessage(err) ?? err).split('\n')[0];
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/**
 * Launch the extra browser, check its renderer, and run `run(browser, renderer)` on it. Never throws: without a hardware
 * GPU (the probe says software or finds no WebGL), when the launch fails, or when `run` throws, the answer is `{ why }`,
 * a note that never makes a run red. The browser is closed through its handle either way. `launch` replaces
 * `chromium.launch` (tests: a spoofed GPU). `reverse` (PIXELRIVER_PLAYTEST_GPU=1): the extra browser is SwiftShader and its
 * renderer is not probed; the caller checks that the run's own browser is on hardware (onMainGpu). `noHardware`: the
 * machine has no hardware GPU to check on (the probe's answer), where the other `why`s may pass by next run. `dir`: the
 * game's folder, whose record its processes go on while it is open (browser-close.mts).
 * @param launchOpts Playwright launch options (launchOptions('webgl', { gpu: true }) plus a timeout)
 */
export async function withGpuBrowser(chromium: Pick<BrowserType, 'launch'>, launchOpts: object, run: (browser: Browser, renderer: Renderer | null) => Promise<any>, { launch, reverse = false, dir = null }: { launch?: (o: object) => Promise<Browser>; reverse?: boolean; dir?: string | null } = {}): Promise<{ renderer?: Renderer; value?: any; why?: string; noHardware?: boolean; ms: number }> {
  const started = Date.now();
  const ms = () => Date.now() - started;
  const what = reverse ? 'SwiftShader' : 'GPU';
  let browser = null;
  try {
    try {
      browser = closesPromptly(await (launch && !reverse ? launch(launchOpts) : chromium.launch(launchOpts)), { root: dir === null ? null : findProjectRoot(dir) });
    } catch (err) {
      return { why: `the ${what} browser did not start: ${clip(firstLine(err), 160)}`, ms: ms() };
    }
    let renderer: Renderer | null = null;
    if (!reverse) {
      renderer = await probeRenderer(browser);
      if (renderer.software !== false) {
        const gave = renderer.webgl ? `gave ${clip(renderer.webgl, 60)}` : `has no WebGL${renderer.error ? ` (${clip(renderer.error, 80)})` : ''}`;
        return { renderer, why: `no hardware GPU: the GPU launch ${gave}`, noHardware: true, ms: ms() };
      }
    }
    try {
      return { ...(renderer ? { renderer } : {}), value: await run(browser, renderer), ms: ms() };
    } catch (err) {
      return { ...(renderer ? { renderer } : {}), why: `the ${what} run failed: ${clip(firstLine(err), 160)}`, ms: ms() };
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

/**
 * A reverse run (PIXELRIVER_PLAYTEST_GPU=1) takes its GPU renderer from the run's own browser: without a hardware one there,
 * nothing was on the GPU, and the check is a note.
 */
export function onMainGpu(run: Awaited<ReturnType<typeof withGpuBrowser>>, mainRenderer: Renderer | null | undefined) {
  if (run.why) return run;
  if (mainRenderer?.software !== false) {
    const gave = mainRenderer?.webgl ? `ran on ${clip(mainRenderer.webgl, 60)}` : 'has no WebGL';
    return { ...run, why: `no hardware GPU: PIXELRIVER_PLAYTEST_GPU=1 asked for it, but the run ${gave}`, noHardware: true };
  }
  return { ...run, renderer: mainRenderer };
}

/**
 * Compare SwiftShader and GPU frames of the same states: `pairs` [{ label, ref, gpu, group?, region? }] (PNG files). A
 * frame compareFrames calls uncertain is not compared (`suspect: 'blank'`, with both files): owed, and taken again
 * like a blank one.
 */
export function comparePairs(pairs: PairIn[] | null | undefined): { compared: number; frames: Pair[]; blank: Pair[]; notCompared: NotCompared[] } {
  const frames: Pair[] = [];
  const blank: Pair[] = [];
  const notCompared: NotCompared[] = [];
  for (const p of pairs ?? []) {
    let c: Compared;
    try {
      c = compareFrames(decodePng(readFileSync(p.ref)), decodePng(readFileSync(p.gpu)), p.region);
    } catch (err) {
      notCompared.push({ label: p.label, ...(p.group ? { group: p.group } : {}), why: `a frame could not be read: ${clip(firstLine(err), 100)}` });
      continue;
    }
    const looks = p.looks !== undefined && p.looks > 1 ? { looks: p.looks, ...(p.lookMs ? { lookMs: p.lookMs } : {}) } : {};
    const pair = { label: p.label, ...(p.group ? { group: p.group } : {}), ref: c.ref, gpu: c.gpu, ...(c.tiles ? { tiles: c.tiles } : {}), refFile: p.ref, gpuFile: p.gpu, ...looks };
    // looks the time cap ended before their window: a frame blank at each of them was not looked at over its wall time
    if (p.cut && (c.blank || c.uncertain)) {
      const why = `it looked blank at each of ${plural(p.looks ?? 1, 'look')} over ${secs(p.lookMs)} of its page time, then the run's time cap ended the looks short of their window: not looked at over its whole wall time`;
      notCompared.push({ label: p.label, ...(p.group ? { group: p.group } : {}), suspect: 'blank', why, refFile: p.ref, gpuFile: p.gpu, ...looks });
      continue;
    }
    if (c.uncertain) {
      const u = c.uncertain;
      const why = `only ${u.tiles} of ${c.tiles.of} tiles differ, and they go blank on the GPU (detail ${num(u.ref.detail)} -> ${num(u.gpu.detail)}) while the frame as a whole does not: a timed toast or blink on wall time, or a small part of the scene gone`;
      notCompared.push({ label: p.label, ...(p.group ? { group: p.group } : {}), suspect: 'blank', why, refFile: p.ref, gpuFile: p.gpu, ...looks });
      continue;
    }
    frames.push(pair);
    if (c.blank) blank.push(pair);
  }
  return { compared: frames.length, frames, blank, notCompared };
}

/**
 * The retake's judge of its looks at each frame (kit-driver.mts retakeLooks): `has(k)` when the reference run took shot
 * k (and `k` is under `limit`: a script's shots before its first wall-time step), `judge(k, png)` compares a look with
 * that reference frame as comparePairs does: 'fine', 'blank', 'unsure' (compareFrames calls it uncertain), or null when
 * a frame cannot be read. The reference frame is decoded once per shot.
 * @param refFiles the reference run's screenshots, in order
 */
export function lookJudge(refFiles: string[] | null | undefined, { limit = Infinity }: { limit?: number } = {}) {
  let held: { k: number; frame: Frame | null } = { k: -1, frame: null };
  const has = (k: number) => Number.isInteger(k) && k < limit && typeof refFiles?.[k] === 'string';
  return {
    has,
    judge(k: number, png: Buffer) {
      if (!has(k)) return null;
      try {
        if (held.k !== k) held = { k, frame: decodePng(readFileSync(refFiles![k])) };
        // the line above decodes shot k unless held is k already; held.k is -1 (no frame) only before that, and has(k) refuses -1
        const c = compareFrames(held.frame!, decodePng(png));
        return c.blank ? 'blank' : c.uncertain ? 'unsure' : 'fine';
      } catch {
        return null;
      }
    },
  };
}

/** Does a frame look blank by itself (EMPTY_SHARE)? */
export function looksBlank(frame: Frame): boolean {
  if (frameDetail(frame, null).detail < MIN_DETAIL) return true;
  const tiles = (detailTiles(frame, frame, null) ?? []).filter((t) => t.a.n);
  return tiles.length > 0 && tiles.filter((t) => ratio(t.a) < EMPTY_TILE).length >= EMPTY_SHARE * tiles.length;
}

/** The frames of a run on the GPU looked at by themselves: how many, of how many scenarios, and the ones that look blank. */
export type OwnFrames = { frames: number; scenarios: number; flat: Array<{ label: string; group: string }> };

/** Look at each frame of a GPU run by itself (looksBlank); one that cannot be read counts as blank, so a replay looks at it. */
export function ownFrames(list: ReadonlyArray<{ label: string; group: string; file: string }>): OwnFrames {
  const flat = list.filter((f) => {
    try {
      return looksBlank(decodePng(readFileSync(f.file)));
    } catch {
      return true;
    }
  });
  return { frames: list.length, scenarios: new Set(list.map((f) => f.group)).size, flat: flat.map(({ label, group }) => ({ label, group })) };
}

/** "1 of the run's 9 frames looks blank by itself on the GPU (title logo)". */
export function flatText(own: OwnFrames) {
  const n = own.flat.length;
  return `${n} of the run's ${plural(own.frames, 'frame')} ${n === 1 ? 'looks blank by itself' : 'look blank by themselves'} on the GPU (${own.flat.slice(0, 6).map((f) => f.label).join(', ')}${n > 6 ? ` and ${n - 6} more` : ''})`;
}

/** The gpuCheck of a gate that ran on the GPU with no frame that looks blank: no software replay ran, so no verdict ('looked'). */
export function ownCheck(own: OwnFrames, renderer: Renderer | null, ms: number) {
  return { status: 'looked', reverse: true as const, renderer: renderer?.webgl ?? null, own, ms };
}

/** Each frame of a comparison by label: 'fine', 'blank', or 'unsure' (not compared as a suspect: it looked blank there). */
function takeStates(c: ReturnType<typeof comparePairs> | null | undefined, match: (f: { label: string; group?: string }) => boolean) {
  const states = new Map<string, State>();
  if (!c) return states;
  const blank = new Set(c.blank.map((x) => x.label));
  for (const x of c.frames) if (match(x)) states.set(x.label, { s: blank.has(x.label) ? 'blank' : 'fine', f: x });
  for (const n of c.notCompared) if (n.suspect === 'blank' && match(n) && !states.has(n.label)) states.set(n.label, { s: 'unsure', f: n });
  return states;
}

/**
 * Fold a retake of one scenario (the frames `match` picks; a script: all of them) into the first comparison `c`. A
 * frame decides only when both GPU takes agree: blank on both fails; fine on the retake after a first take that looked
 * blank is fine (a fade on wall time); fine on the first take and not blank on the retake stays as the first take
 * compared it. One look that saw it blank (the other take fine, not reached, or uncertain: compareFrames), or a frame
 * only the retake reached and saw blank, is not compared (`suspect: 'blank'`): owed next run, never failed, and no "ok"
 * either (framesCheck: pending). Without a retake (`again` null: its launch failed, the time cap, no screenshot) every
 * first take that looked blank is not compared, with `why`. A frame only the retake reached that looks fine is
 * compared. The first take's other not-compared entries give way to the retake's.
 * @param again the retake's comparison (its notCompared may add the replay's own)
 * @param why why it was not taken again, or what ended the retake early
 * @returns `retaken`: the labels of the frames that
 *   looked blank at first and were taken again (the retake decided them: still blank, or fine)
 */
export function foldRetake(c: ReturnType<typeof comparePairs>, match: (f: { label: string; group?: string }) => boolean, again: ReturnType<typeof comparePairs> | null, why: string): { compared: ReturnType<typeof comparePairs>; retaken: string[] } {
  const first = takeStates(c, match);
  const second = again ? takeStates(again, () => true) : new Map<string, State>();
  const frames: Pair[] = [];
  const blank: Pair[] = [];
  const retaken: string[] = [];
  // the first take's frames that looked blank are decided below; its other entries give way to the retake's
  const notCompared = c.notCompared.filter((n) => !match(n) || (!again && n.suspect !== 'blank'));
  const add = (f: Pair, isBlank: boolean) => {
    frames.push(f);
    if (isBlank) blank.push(f);
  };
  const seen = (t: State) => (t.s === 'blank' ? 'looked blank' : `looked uncertain (${t.f.why})`);
  const owe = (label: string, x: State | undefined, y: State | undefined) => {
    let how;
    if (x && !y) how = again ? `it ${seen(x)} on the GPU, and the retake ended before it: ${why}` : `it ${seen(x)} on the GPU and was not taken again: ${why}`;
    // decide (below) owes only a label of first or second, so y is set where x is not
    else if (!x) how = `only the retake reached it (the first GPU take ended before it), and it ${seen(y!)} there: one look is no failure`;
    // x is set here, and the first branch took x without y
    else if (x.s === 'fine') how = `it was fine on the first GPU take and ${seen(y!)} on the retake (something on wall time): one blank take of two is no failure`;
    else how = `it ${seen(x)} on the first GPU take and ${seen(y!)} on the retake: the two takes do not agree`;
    const group = x?.f.group ?? y?.f.group;
    // each branch above read x or y
    const files = (y ?? x)!.f;
    notCompared.push({ label, ...(group ? { group } : {}), suspect: 'blank', why: clip(how, 240), ...(files.refFile ? { refFile: files.refFile, gpuFile: files.gpuFile } : {}) });
  };
  const decide = (label: string) => {
    const x = first.get(label);
    const y = second.get(label);
    if (x?.s === 'fine' && (!y || y.s === 'fine')) return add(x.f, false);
    if (y?.s === 'fine') {
      add(y.f, false);
      if (x) retaken.push(label);
      return;
    }
    if (x?.s === 'blank' && y?.s === 'blank') {
      add(y.f, true);
      retaken.push(label);
      return;
    }
    owe(label, x, y);
  };
  for (const f of c.frames) {
    if (match(f)) decide(f.label);
    else add(f, c.blank.includes(f));
  }
  // the first take's uncertain frames, then the frames only the retake reached (the first take ended before them)
  for (const label of first.keys()) if (first.get(label)!.s === 'unsure') decide(label);
  for (const label of second.keys()) if (!first.has(label)) decide(label);
  notCompared.push(...(again?.notCompared ?? []).filter((n) => n.suspect !== 'blank'));
  return { compared: { compared: frames.length, frames, blank, notCompared }, retaken };
}

/**
 * Where a run failed, so a retake that fails the same way is told from one that fails elsewhere: 'load' (a scenario
 * that could not run), 'run' (a script that could not run), 'step <i>' (the failed step; a scenario's inject is step
 * -1), 'end' (a scenario's final expectations). null for a run that did not fail.
 */
export function failurePoint(res: { status?: string; ok?: boolean; error?: string; failedStep?: { i: number }; steps?: Array<{ i: number; ok: boolean }> } | null | undefined) {
  if (!res || res.status === 'pass' || (res.status === undefined && res.ok)) return null;
  if (res.status === 'skipped') return 'load';
  if (res.error) return 'run';
  if (res.failedStep) return `step ${res.failedStep.i}`;
  const bad = (res.steps ?? []).find((st) => st.ok === false);
  return bad ? `step ${bad.i}` : 'end';
}

/**
 * The pace of `pixelriver playtest`'s GPU session: the SwiftShader session (the leader) marks each point of its timeline
 * (`mark(name, ms after its load)`), and the GPU session (the follower) waits at the same point until as long after
 * its own load (`wait(name)` answers the leader's ms, or null when it has none). Same steps alone are not the same
 * timeline: a SwiftShader screenshot of a heavy scene takes seconds, a GPU one 50 ms, so the GPU session's last frames
 * came 30-60 s sooner after load, on a loading screen SwiftShader had long left. `close()` (the leader is done, or never
 * ran) answers every wait with null. Never throws.
 */
export function wallPace() {
  const marks = new Map<string, number>();
  const waiting = new Map<string, Array<(ms: number | null) => void>>();
  let closed = false;
  return {
    mark(name: string, ms: number) {
      if (closed || marks.has(name)) return;
      marks.set(name, ms);
      for (const done of waiting.get(name) ?? []) done(ms);
      waiting.delete(name);
    },
    close() {
      closed = true;
      for (const list of waiting.values()) for (const done of list) done(null);
      waiting.clear();
    },
    wait(name: string) {
      if (marks.has(name)) return Promise.resolve(marks.get(name)!);
      if (closed) return Promise.resolve(null);
      return new Promise<number | null>((done) => waiting.set(name, [...(waiting.get(name) ?? []), done]));
    },
  };
}

/** GL errors the GPU run logged and the SwiftShader run did not (texts after the per-context prefix is merged). */
export function gpuOnlyGlErrors(gpuWarnings: Warnings | null | undefined, refWarnings: Warnings | null | undefined) {
  const seen = new Set((refWarnings ?? []).map((w) => field(w, 'text')));
  return glErrors(mergeWarnings([gpuWarnings ?? []])).filter((w) => !seen.has(w.text));
}

/**
 * Failures that are the machine's or the capture's on a replay beside other runs (scenario-runs.mts failureCategory's
 * environment class, and a scenario cap), and a GPU retake's that are its method's: a call that ran out of time on its
 * page's held time (kit-driver HELD_TIME_NOTE: a page that waits for its own clock inside a call never returns), and a
 * retake a Playwright with no page clock could not hold (kit-driver NO_PAGE_CLOCK).
 */
const REPLAY_ENV = /ERR_CONNECTION_REFUSED|ECONNREFUSED|connection refused|browser has been closed|the dev server stopped answering|\(the dev server (?:reloaded|restarted)|net::ERR_|ran past the [\d.]+ s cap per call|no frame finished|paints no frames|\btimed out\b|took longer|exceeded|the GPU retake holds the page's time|holds the page's time with Playwright's page clock/i;
/** The skip of a page that answered nothing while it started (kit-driver waitForKit, openKitPage). */
const STUCK_START = /stopped answering while it started/i;
/** What is said of a page that answered nothing on the graphics card. */
const STUCK_WHY = 'its page answered nothing at all there: an endless loop, or one very long task, in the code that ran last';

/**
 * A GPU replay that failed or could not run where the SwiftShader run of the same scenario passed: the game's (a page
 * error, the kit missing because the page threw before it was defined, a step or expectation that fails only on
 * hardware) unless it reads as the machine's (a server gone, a stall or time-out beside other runs). The game's is a
 * failure of the check: players with a GPU get a broken game. null when it is no GPU-only failure. A page that answered
 * nothing once its time ran out (`stuck`) is a suspect whatever the machine did: it is taken again alone, with more time,
 * and only one that answers nothing there too is a failure (scenarios.mts retakeSuspects).
 * @param res the GPU replay
 * @param ref the SwiftShader result
 */
export function gpuOnlyFailure(res: { status?: string; skipCategory?: string; reason?: string; error?: string; reloaded?: string; pageErrors?: string[]; stuck?: boolean } | null | undefined, ref: { status?: string } | null | undefined): { environment: boolean; why: string; pageErrors: string[]; stuck?: true } | null {
  if (!res || res.status === 'pass' || ref?.status !== 'pass') return null;
  const full = String(res.reason ?? res.error ?? 'it failed').replace(/\s+/g, ' ').trim();
  const stuck = res.stuck === true || (res.status === 'skipped' && STUCK_START.test(full));
  const why = stuck ? STUCK_WHY : clip(full, 160);
  // the whole reason is read (a long step name can push "(the dev server reloaded" past the clip)
  const machine = REPLAY_ENV.test(full) || res.reloaded === 'dev-server';
  const environment = !stuck && (res.status === 'skipped' ? res.skipCategory === 'environment' || machine : machine);
  return { environment, why, ...(stuck ? { stuck: true as const } : {}), pageErrors: (res.pageErrors ?? []).slice(0, 3).map((e) => clip(String(e).split('\n')[0], 160)) };
}

/** "1 frame that looked blank and 1 scenario that failed only on the GPU were not compared". */
function owedWhy(owed: NotCompared[]) {
  const frames = owed.filter((n) => n.suspect === 'blank').length;
  const fails = owed.filter((n) => n.suspect === 'failure').length;
  const late = owed.filter((n) => n.noSoftware);
  const slow = new Set(late.map((n) => n.group ?? n.label)).size;
  const rest = owed.length - frames - fails - late.length;
  const parts = [frames ? `${plural(frames, 'frame')} that looked blank` : null, fails ? `${fails === 1 ? 'steps' : `${fails} scenarios`} that failed only on the GPU` : null, slow ? `${plural(slow, 'scenario')} too slow for software` : null, rest ? `${plural(rest, 'run')} that ended early` : null].filter(Boolean);
  return `${parts.join(' and ')} not compared yet`;
}

/** A scenario that failed only on the GPU, as framesCheck reports it (gpuOnlyFailure's answer, named). */
export type GpuFailure = { label: string; why: string; pageErrors?: string[]; stuck?: true; size?: string };
/** What framesCheck reports beside its status once a replay ran. */
type FramesBase = {
  renderer: string | null; reverse?: true; frames: number; scenarios?: number; ms: number; waitedMs?: number; retaken?: string[]; cleared?: string[];
  notCompared?: NotCompared[]; capped?: string[]; noWebgl?: string; glErrorsGpuOnly?: ReturnType<typeof gpuOnlyGlErrors>; pairs: Pair[];
  own?: OwnFrames;
};
/** The keys of every arm of a union. */
type KeysOf<U> = U extends unknown ? keyof U : never;
/** Each arm of a union with the keys only other arms have as `?: undefined`, so any arm's key reads on the whole union. */
export type Marked<U, K extends PropertyKey = KeysOf<U>> = U extends unknown ? U & { [P in Exclude<K, keyof U>]?: undefined } : never;
/** framesCheck's report: not run without a replay, else failed (with GPU-only failures, or blank frames), not run, pending or ok. */
type FramesCheck = Marked<
  | { status: string; why: string; ms: number; noHardware?: boolean; reverse?: true }
  | (FramesBase & { status: string; blank: Pair[]; failures: GpuFailure[] })
  | (FramesBase & { status: string; why: string })
  | (FramesBase & { status: string; blank: Pair[] })
  | (FramesBase & { status: string; why: string; blank: Pair[] })
>;

/**
 * The gpuCheck of kit-stepped runs (the scenario gate, `pixelriver playtest script`): the GPU frames against the SwiftShader
 * frames of the same states (compareFrames, without what both draw the same), and the scenarios that fail only on the
 * GPU. `compared` is comparePairs' answer (or `pairs` to compare here). `retaken`: the labels of frames that looked
 * blank and were taken again; `cleared`: scenarios (or 'the script') that failed only on the GPU and passed when taken
 * again. Status: 'failed' (a frame still blank when taken again, or a GPU-only failure at the same point again),
 * 'not-run' (nothing compared), 'pending' (none blank, but a not-compared entry is owed: `suspect`, a frame that looked
 * blank or steps that failed only on the GPU, or `owed`, shots one side never reached or (`noSoftware`) a scenario
 * software was too slow for: no verdict, so the done gate keeps an older failure), else 'ok'. `own`: the GPU run's frames looked at by themselves, when that chose the replays.
 * @param run withGpuBrowser's answer (onMainGpu's for a reverse run)
 */
export function framesCheck(run: { renderer?: Renderer; why?: string; noHardware?: boolean; ms: number }, { pairs = [], compared, notCompared = [], capped = [], failures = [], gpuWarnings = [], refWarnings = [], waitedMs = 0, retaken = [], cleared = [], reverse = false, noWebgl = null, own = null }: {
  pairs?: PairIn[]; compared?: ReturnType<typeof comparePairs>; notCompared?: NotCompared[]; capped?: string[]; failures?: GpuFailure[];
  gpuWarnings?: Warnings; refWarnings?: Warnings; waitedMs?: number; retaken?: string[]; cleared?: string[]; reverse?: boolean; noWebgl?: string | null; own?: OwnFrames | null;
} = {}): FramesCheck {
  if (run.why) return { status: 'not-run', why: run.why, ms: run.ms, ...(run.noHardware ? { noHardware: true } : {}), ...(reverse ? { reverse } : {}) };
  const c = compared ?? comparePairs(pairs);
  const gl = gpuOnlyGlErrors(gpuWarnings, refWarnings);
  const left = [...notCompared, ...c.notCompared];
  const groups = new Set(c.frames.map((f) => f.group).filter(Boolean));
  const base = {
    renderer: run.renderer?.webgl ?? null,
    ...(reverse ? { reverse } : {}),
    frames: c.compared,
    ...(groups.size ? { scenarios: groups.size } : {}),
    ms: run.ms,
    ...(waitedMs > 0 ? { waitedMs } : {}),
    ...(retaken.length ? { retaken } : {}),
    ...(cleared.length ? { cleared } : {}),
    ...(left.length ? { notCompared: left } : {}),
    ...(capped.length ? { capped } : {}),
    ...(noWebgl ? { noWebgl } : {}),
    ...(gl.length ? { glErrorsGpuOnly: gl } : {}),
    pairs: c.frames,
    ...(own ? { own } : {}),
  };
  if (failures.length) return { status: 'failed', ...base, blank: c.blank, failures };
  // a frame that looked blank, or steps that failed only on the GPU, not decided (one look, a retake that did not reach
  // it), shots one side never reached, or a scenario with no software frame: no verdict, so the done gate keeps an
  // older failure (doneGateReports)
  const owed = left.filter((n) => n.suspect || n.owed);
  if (!c.compared) return { status: 'not-run', why: noWebgl ?? (owed.some((n) => n.noSoftware) ? owedWhy(owed) : 'no GPU replay gave a frame to compare'), ...base };
  if (c.blank.length) return { status: 'failed', ...base, blank: c.blank };
  if (owed.length) return { status: 'pending', why: owedWhy(owed), ...base, blank: [] };
  return { status: 'ok', ...base, blank: [] };
}

/**
 * The gpuCheck of `pixelriver playtest` (the game's own loop): each side's most detailed of its last frames (runSession's
 * `end` and `endFrame`; the GPU session follows the SwiftShader one's wall time, wallPace, to its final frame, and takes
 * no frame the SwiftShader one does not), compared inside the canvas region as the SwiftShader session read it at its
 * end (the whole frame when that has no area) without what both draw the same, so a fade caught half-way on one
 * renderer is not a blank. No verdict ('not-run') when the SwiftShader frames show nothing to compare (detail under
 * MIN_DETAIL), and 'pending' when compareFrames calls the frame uncertain. The extra session's frames and warnings stay
 * out of the report.
 * @param main the run's own first session
 * @param run withGpuBrowser's answer (onMainGpu's for a reverse run)
 * @param mainWarnings the run's console warnings (every size and smoke path)
 */
export function sessionCheck(main: { end?: Detail | null; endFrame?: Frame | null; region?: Region | null; screenshots?: string[]; consoleWarnings?: Warnings }, run: { renderer?: Renderer; value?: any; why?: string; noHardware?: boolean; ms: number }, mainWarnings: Warnings = [], { reverse = false }: { reverse?: boolean } = {}) {
  const rev = reverse ? { reverse } : {};
  if (run.why) return { status: 'not-run', why: run.why, ms: run.ms, ...(run.noHardware ? { noHardware: true } : {}), ...rev };
  const x = run.value;
  const renderer = run.renderer?.webgl ?? null;
  const which = reverse ? 'SwiftShader' : 'GPU';
  // a page that loaded and then stalled (a screenshot that timed out: runSession's `stalled`) is no page that did not load
  if (x?.loadOk && typeof x.stalled === 'string' && x.stalled) return { status: 'not-run', why: `the ${which} session's capture stalled (${clip(x.stalled, 100)})`, renderer, ms: run.ms, ...rev };
  if (!x?.loadOk || !x.end) return { status: 'not-run', why: `the ${which} page did not load${x?.loadError ? ` (${clip(x.loadError, 100)})` : ''}`, renderer, ms: run.ms, ...rev };
  if (!main?.end) return { status: 'not-run', why: 'no frame of the run to compare', renderer, ms: run.ms, ...rev };
  const [refS, gpuS] = reverse ? [x, main] : [main, x];
  const gl = gpuOnlyGlErrors(reverse ? mainWarnings : x.consoleWarnings, reverse ? x.consoleWarnings : mainWarnings);
  const region = refS.region ?? null;
  const c: Compared = refS.endFrame && gpuS.endFrame ? compareFrames(refS.endFrame, gpuS.endFrame, region, { fewKept: FEW_KEPT_LOOP }) : { ref: refS.end, gpu: gpuS.end, blank: goesBlank(refS.end, gpuS.end) };
  const refFile = refS.screenshots?.at(-1) ?? null;
  const gpuFile = gpuS.screenshots?.at(-1) ?? null;
  // a SwiftShader end frame with no detail (a black or flat screen) is nothing to compare: no verdict (an "ok,
  // keep 0% of their detail" would clear an older failure at the done gate)
  const area = region && refS.endFrame && frameDetail(refS.endFrame, region).samples ? region : null;
  const refDetail = refS.endFrame ? frameDetail(refS.endFrame, area).detail : refS.end?.detail ?? 0;
  if (refDetail < MIN_DETAIL) return { status: 'not-run', why: `the SwiftShader session's last frames show nothing to compare (detail ${num(refDetail)}, under ${MIN_DETAIL}: a black or flat screen)`, renderer, ms: run.ms, ...rev, refFile, gpuFile };
  const out: { status: string; renderer: string | null; reverse?: boolean; ref: Detail; gpu: Detail; tiles?: Counts; refFile: string | null; gpuFile: string | null; ms: number; glErrorsGpuOnly?: ReturnType<typeof gpuOnlyGlErrors>; blank?: ShotRow[]; why?: string } = { status: c.blank ? 'failed' : c.uncertain ? 'pending' : 'ok', renderer, ...rev, ref: c.ref, gpu: c.gpu, ...(c.tiles ? { tiles: c.tiles } : {}), refFile, gpuFile, ms: run.ms, ...(gl.length ? { glErrorsGpuOnly: gl } : {}) };
  if (out.status === 'failed') out.blank = [{ label: 'the last frames', ref: c.ref, gpu: c.gpu, refFile, gpuFile }];
  if (c.uncertain) out.why = `only ${c.uncertain.tiles} of ${c.tiles.of} tiles differ, and they go blank on the GPU (detail ${num(c.uncertain.ref.detail)} -> ${num(c.uncertain.gpu.detail)}) while the frame as a whole does not: a timed toast or blink on wall time, or a small part of the scene gone`;
  return out;
}

/** "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 …)": the renderer string without its device id and backend. */
export function shortRenderer(s: unknown) {
  const text = String(s ?? 'unknown renderer');
  const id = /^(.{8,70}?)\s*\(0x[0-9a-f]+\)/i.exec(text);
  if (id) return `${id[1]}${text.startsWith('ANGLE (') ? ' …)' : ' …'}`;
  return clip(text, 60);
}

const num = (n: number) => (Number.isFinite(n) ? n.toFixed(2) : '?');
const lum = (n: number) => (Number.isFinite(n) ? String(Math.round(n)) : '?');
const sec = (ms: number | null | undefined) => `${Math.round((ms ?? 0) / 1000)} s`;
const secs = (ms: number | null | undefined) => `${(Math.round((ms ?? 0) / 100) / 10).toFixed(1)} s`;
const plural = (n: number | undefined, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const pct = (b: Pick<ShotRow, 'ref' | 'gpu'>) => (b.ref?.detail > 0 ? `${Math.round((100 * b.gpu.detail) / b.ref.detail)}%` : '?');
/** "detail 0.23 -> 0.01, brightness 59 -> 17": SwiftShader first, then the GPU; with the HUD tiles left out. */
const change = (b: Pick<ShotRow, 'ref' | 'gpu' | 'tiles'>) => `detail ${num(b.ref.detail)} -> ${num(b.gpu.detail)}, brightness ${lum(b.ref.luma)} -> ${lum(b.gpu.luma)}${b.tiles?.same ? ` (${b.tiles.same} of ${b.tiles.of} tiles the same on both left out)` : ''}`;
const HINT =
  'find what the game does differently on hardware (MSAA, float targets, shader precision, a quality tier picked from ' +
  'the renderer), or a fade or transition on wall time (CSS, setTimeout) that still covers it; ' +
  '`PIXELRIVER_PLAYTEST_GPU=1 pixelriver playtest script <file>` runs any steps on the GPU (the check then compares the other way)';

/**
 * A report's gpuCheck: framesCheck's, sessionCheck's or gpuCheckSkipped's, and, carried from an earlier report by the
 * done gate (playtest.mts doneGateReports), the report it came from and why.
 */
export type GpuCheckReport = Marked<FramesCheck | ReturnType<typeof sessionCheck> | NonNullable<ReturnType<typeof gpuCheckSkipped>> | ReturnType<typeof ownCheck>> & { carriedFrom?: string; carriedBecause?: string };

/** The picture to look at of an entry nothing was compared with; one that looks blank by itself, with how to say it is meant. */
function lookText(n: NotCompared, rel: (f: string) => string) {
  const flat = (n.pictures ?? []).filter((p) => p.flat);
  if (!flat.length) return n.pictures?.length ? `; its picture: ${rel(n.pictures[0].file)}` : '';
  const one = flat.length === 1;
  return `; ${one ? 'its picture looks blank by itself' : `${flat.length} of its pictures look blank by themselves`}, so look at ${flat.slice(0, 3).map((p) => rel(p.file)).join(', ')}, and when ${one ? 'it is' : 'they are'} meant: ${meantCommand(n.group ?? n.label)}`;
}

/**
 * The "gpu check:" lines of a report's gpuCheck (none without one). Files are named relative to `cwd`, as every other
 * path in the output is.
 */
export function gpuCheckLines(c: GpuCheckReport | null | undefined, cwd: string = process.cwd()): string[] {
  if (!c || typeof c !== 'object') return [];
  const rel = (f: string | null | undefined) => (f ? toPosix(path.relative(cwd, f)) || String(f) : '?');
  const pad = '        ';
  const sub: string[] = [];
  if (Array.isArray(c.glErrorsGpuOnly) && c.glErrorsGpuOnly.length) {
    const top = c.glErrorsGpuOnly.slice(0, 3).map((w) => `"${clip(String(w.text).replace(/\s+/g, ' ').trim(), 70)}" x${w.count}`).join('; ');
    sub.push(`${pad}GL errors on the GPU only: ${top}${c.glErrorsGpuOnly.length > 3 ? `; and ${c.glErrorsGpuOnly.length - 3} more` : ''} (reported, not failed)`);
  }
  for (const n of (c.notCompared ?? []).slice(0, 5)) sub.push(`${pad}not compared: ${n.label} (${n.why})${lookText(n, rel)}`);
  if ((c.notCompared ?? []).length > 5) sub.push(`${pad}not compared: and ${c.notCompared!.length - 5} more (report.json gpuCheck.notCompared)`);
  if (c.capped?.length) sub.push(`${pad}not replayed (time cap; they go first next run): ${c.capped.join(', ')}`);
  if (c.noWebgl && c.status !== 'not-run') sub.push(`${pad}${c.noWebgl}`);
  const gpu = shortRenderer(c.renderer);
  const how = c.reverse ? 'the run is on the GPU (PIXELRIVER_PLAYTEST_GPU=1), compared with a SwiftShader replay' : null;
  if (c.status === 'off') return [`gpu check: off (${c.why}): nothing compares this run with the GPU; a blank there passes`];
  if (c.status === 'not-run') return [`gpu check: not run (${c.why})`, ...sub];
  // the gate ran on the GPU: its frames looked at by themselves, and the replays that look asked for
  const own = c.own;
  if (own && !c.pairs) return [`gpu check: the run is on the GPU (${gpu}): ${plural(own.frames, 'frame')} of ${plural(own.scenarios, 'scenario')} looked at by themselves, none blank; none compared with a software frame (each is once at Finishing, for players without a graphics card)`];
  if (own?.flat.length) {
    const scenarios = new Set(own.flat.map((f) => f.group)).size;
    sub.unshift(`${pad}${flatText(own)}, so ${plural(scenarios, 'scenario')} ${scenarios === 1 ? 'was' : 'were'} replayed in software to tell`);
    const both = (c.pairs ?? []).filter((p) => p.ref.detail < MIN_DETAIL && own.flat.some((f) => f.label === p.label)).map((p) => p.label);
    if (both.length) sub.push(`${pad}blank on both renderers: ${both.slice(0, 6).join(', ')}: look at ${both.length === 1 ? 'it' : 'them'}`);
  }
  const alone = own ? own.scenarios - new Set([...(c.pairs ?? []), ...own.flat].map((f) => f.group)).size : 0;
  if (alone > 0) sub.push(`${pad}${plural(alone, 'more scenario')} only looked at on the GPU, with no software frame to compare`);
  const files = (b: Pick<ShotRow, 'refFile' | 'gpuFile'>) => `${rel(b.refFile)} vs ${rel(b.gpuFile)}`;
  // pixelriver playtest: one pair, the game's own loop
  if (c.ref && c.gpu && !c.pairs) {
    if (c.status === 'failed') {
      return [
        `gpu check: FAILED: the last frames go blank on the GPU (${gpu}) but not on SwiftShader (${change(c)}): players with a GPU see the game blank${how ? `; ${how}` : ''}`,
        `${pad}look at ${files(c)}, then ${HINT}`,
        ...sub,
      ];
    }
    if (c.status === 'pending') return [`gpu check: pending: the last frames were not compared (${c.why}); the next run compares them again (look at ${files(c)})${how ? `; ${how}` : ''}`, ...sub];
    return [`gpu check: ok: the last frames keep ${pct(c)} of their detail on the GPU (${gpu}) against SwiftShader (${num(c.gpu.detail)} vs ${num(c.ref.detail)}${c.tiles?.same ? `, ${c.tiles.same} of ${c.tiles.of} tiles the same on both left out` : ''})${how ? `; ${how}` : ''}`, ...sub];
  }
  const of = c.scenarios ? ` of ${plural(c.scenarios, 'scenario')}` : '';
  const after = c.waitedMs !== undefined && c.waitedMs > 1000 ? `, ${sec(c.waitedMs)} after it` : '';
  if (c.status === 'failed') {
    const blank = c.blank ?? [];
    const failures = c.failures ?? [];
    const what = [blank.length ? `${blank.length} of ${c.frames} frames go blank` : null, failures.length ? `${plural(failures.length, 'scenario')} fail${failures.length === 1 ? 's' : ''}` : null].filter(Boolean).join(' and ');
    return [
      `gpu check: FAILED: ${what} on the GPU (${gpu}) but not on SwiftShader, which every other check uses${how ? ` (${how})` : ''}:`,
      ...blank.map((b) => `${pad}${b.label}: ${change(b)}${c.retaken?.includes(b.label) ? `, still blank when taken again${b.looks !== undefined && b.looks > 1 ? `, at each of ${b.looks} looks over ${secs(b.lookMs)}` : ''}` : ''} (${files(b)})`),
      ...failures.map((f) => `${pad}${f.label}: fails only on the GPU: ${f.why}${f.pageErrors?.length ? ` (page error: ${f.pageErrors.join(' | ')})` : ''}`),
      `${pad}players with a GPU see ${blank.length ? (blank.length === 1 ? 'this frame blank' : 'these frames blank') : 'this fail'}: ${blank.length ? 'look at both PNGs, then ' : ''}${HINT}`,
      ...sub,
    ];
  }
  const kept = (c.pairs ?? []).filter((p) => p.ref?.detail >= MIN_DETAIL);
  const least = kept.length ? kept.reduce((m, p) => Math.min(m, p.gpu.detail / p.ref.detail), Infinity) : null;
  const keeps = least === null ? '' : `, each keeping at least ${Math.round(Math.min(1, least) * 100)}% of its SwiftShader detail`;
  // `retaken` names frames (a scenario's "<scenario> <shot>"): here none is blank, so each looked blank only at first
  const n = c.retaken?.length ?? 0;
  const retook = n ? `; ${plural(n, 'frame')} looked blank at first and not when taken again over wall time (a fade or card on wall time)` : '';
  const k = c.cleared?.length ?? 0;
  const passed = k ? `; ${k === 1 ? `${c.cleared![0]} failed` : `${k} scenarios failed`} only on the GPU at first and passed when taken again at SwiftShader's pace (an input or check on wall time)` : '';
  // pending: none blank, but a frame that looked blank (or steps that failed only on the GPU) is owed a look: no verdict
  const owed = c.status === 'pending' ? `, but ${c.why} (owed: the next run takes them again; one look is never a failure)` : '';
  return [`gpu check: ${c.status === 'pending' ? 'pending: ' : ''}${plural(c.frames, 'frame')}${of} compared on the GPU (${gpu}${how ? `; ${how}` : ''}), none blank${keeps}${owed}${retook}${passed} (${sec(c.ms)} beside the run${after})`, ...sub];
}

/**
 * The reason a failed GPU check adds: to the playtest verdict ("the game goes blank on the GPU (gpu check)"), and with
 * `label` to the done gate, whose refusal reads "<report> has a frame that goes blank on the GPU (gpu check:
 * core-loop on-container)". A check carried from an earlier report (doneGateReports: the newest gave no verdict: the
 * check off, not run, pending, or none) says so.
 * @returns null unless the check failed
 */
export function gpuReason(c: Parameters<typeof gpuCheckLines>[0], { label = false }: { label?: boolean } = {}): string | null {
  if (c?.status !== 'failed') return null;
  const blank = Array.isArray(c.blank) && c.blank.length;
  if (!label) return blank ? 'the game goes blank on the GPU (gpu check)' : 'the game fails on the GPU (gpu check)';
  const first = blank ? c.blank![0].label ?? 'the last frames' : c.failures?.[0]?.label ?? 'a scenario';
  const newer = c.carriedBecause ?? 'had the check off';
  const carried = c.carriedFrom ? `; from ${c.carriedFrom}: the newer run ${newer}` : '';
  return `${blank ? 'a frame that goes blank on the GPU' : 'a scenario that fails only on the GPU'} (gpu check: ${first}${carried})`;
}
