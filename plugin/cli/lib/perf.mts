// `pixelriver perf probe`: a bounded run of the game's own loop (default 20 s) that measures frame time,
// draw calls, triangles, textures, render targets and screenshot readback, then names the likely top cost in plain
// words. Run it before repeating full gates on a slow scene: missed screenshot deadlines can come from a composer at
// twice the renderer's pixel ratio or from shadow passes, which repeating the gates never names.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { CliError, count as countOf } from './output.mts';
import { launchWebgl, makeRunDir } from './playtest.mts';
import { PLAYWRIGHT_INSTALL_HINT, resolvePlaywright } from './resolve-playwright.mts';
import { findProjectRoot } from './project.mts';
import { toPosix } from './paths.mts';
import { callKit, checkKitTarget, closeWhenStuck, kitUrl, openKitPage, PAGE_LOAD_MS, resolveKitTarget, startLimit, waitForKit } from './kit-driver.mts';
import { HITCH_SAMPLER_SCRIPT, playRealTime } from './hitch.mts';
import { captureBlock, oversizedBackbuffer, oversizedTargets, probeRenderer, readCaptureDiagnostics, rendererLine } from './page-watch.mts';
import { loadScenarios, selectScenarioNames, targetRecord } from './scenarios.mts';
import { DEFAULT_VIEWPORT, parseSizes, SizeError, sizeText } from './viewports.mts';
import { field } from './guards.mts';
import { takeBrowserTurn } from './browser-run.mts';
import type { BrowserWaitSeams } from './browser-run.mts';
import { GATE_RUN_ENV } from './gate-run.mts';
// the frame sampler, whose text ships into the page, typed by perf.page.d.mts (which also declares the sampler's window
// global, window.__pixelriverPerf)
import { startSampler } from './perf.page.mjs';

export const PROBE_SECONDS = 20;
export const PROBE_MIN_SECONDS = 2;
export const PROBE_MAX_SECONDS = 120;
/** Screenshots timed after the sampling (readback is what a capture-heavy gate pays per shot). */
export const READBACK_SHOTS = 3;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The p-th percentile (0-100) of numbers, nearest rank; null for none. */
export function percentile(values: number[], p: number) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const i = Math.min(v.length - 1, Math.max(0, Math.ceil((p / 100) * v.length) - 1));
  return v[i];
}

const r1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);

/**
 * Frame statistics from sampler frames `[[t, drawsTotal, trianglesTotal], …]`: per-frame time and the draws and
 * triangles each frame added (differences of the running totals).
 */
export function frameStats(frames: number[][], long = { count: 0, ms: 0 }, wallMs: number | null = null) {
  const dt = [];
  const draws = [];
  const tris = [];
  for (let i = 1; i < frames.length; i++) {
    dt.push(frames[i][0] - frames[i - 1][0]);
    draws.push(frames[i][1] - frames[i - 1][1]);
    tris.push(frames[i][2] - frames[i - 1][2]);
  }
  const span = frames.length > 1 ? frames[frames.length - 1][0] - frames[0][0] : 0;
  return {
    frames: dt.length,
    fps: span > 0 ? r1((dt.length * 1000) / span) : null,
    frameMs: { p50: r1(percentile(dt, 50)), p90: r1(percentile(dt, 90)), p99: r1(percentile(dt, 99)), max: r1(dt.length ? Math.max(...dt) : null) },
    drawCalls: { p50: percentile(draws, 50), max: draws.length ? Math.max(...draws) : null },
    triangles: { p50: percentile(tris, 50), max: tris.length ? Math.max(...tris) : null },
    longTasks: { count: long.count, ms: long.ms, share: wallMs ? Math.round((long.ms / wallMs) * 100) / 100 : null },
  };
}

/** A frame over this many ms is a spike; the spike rule needs one over SPIKE_MS and over 4x the median. */
export const SPIKE_FRAME_MS = 50;
export const SPIKE_MS = 100;

/**
 * The spikes in sampler frames `[[t, draws, triangles, programs, waitMs], …]`: frames over SPIKE_FRAME_MS, the worst
 * (its ms and its time after the first frame), and the programs linked and compile wait in them.
 */
export function spikeStats(frames: number[][]) {
  const out: { count: number; worstMs: number; worstAt: number | null; programs: number; compileMs: number } = { count: 0, worstMs: 0, worstAt: null, programs: 0, compileMs: 0 };
  for (let i = 1; i < frames.length; i++) {
    const dt = frames[i][0] - frames[i - 1][0];
    if (dt <= SPIKE_FRAME_MS) continue;
    out.count += 1;
    out.programs += (frames[i][3] ?? 0) - (frames[i - 1][3] ?? 0);
    out.compileMs += (frames[i][4] ?? 0) - (frames[i - 1][4] ?? 0);
    // r1 gives null only for null (its own body: n === null ? null : ...), and dt is a number
    if (dt > out.worstMs) [out.worstMs, out.worstAt] = [r1(dt)!, Math.round(frames[i][0] - frames[0][0])];
  }
  out.compileMs = Math.round(out.compileMs);
  return out;
}

const mpx = (n: number) => `${Math.round(n / 100_000) / 10} Mpx`;
const px = (w: number, h: number) => `${w}x${h}`;

type CaptureDiag = NonNullable<Awaited<ReturnType<typeof readCaptureDiagnostics>>>;
/** What likelyCosts reads of readCaptureDiagnostics's answer (any part of it may be missing). */
type CostDiag = Partial<Pick<CaptureDiag, 'dpr' | 'canvas' | 'game'>> & {
  gl?: { contexts?: readonly unknown[]; renderTargets?: ReadonlyArray<Pick<NonNullable<CaptureDiag['gl']>['renderTargets'][number], 'width' | 'height' | 'count'>> } | null;
};

/**
 * The costs a probe shows, most likely first, each `{ id, text }` in plain words; the first is the likely top cost.
 * Order: render targets bigger than the canvas (a composer at the wrong pixel ratio), an oversized backbuffer, shadow
 * maps, draw calls, triangles, main-thread work, texture memory; screenshot readback is listed as its own (capture)
 * cost. A run with none of them and frames near 60/s says so.
 * Spikes come first (frames over SPIKE_MS and over 4x the median: a stall, not a cost per frame), naming the programs
 * that linked in them.
 */
export function likelyCosts({ stats, capture, diag, readback, renderer = null, spikes = null }: { stats: ReturnType<typeof frameStats>; capture: ReturnType<typeof captureBlock>; diag: CostDiag | null; readback: { avgMs: number | null }; renderer?: { software?: boolean | null } | null; spikes?: ReturnType<typeof spikeStats> | null }): Array<{ id: string; text: string }> {
  const out = [];
  const p50 = stats.frameMs.p50 ?? null;
  const max = stats.frameMs.max ?? null;
  if (max !== null && max > SPIKE_MS && (p50 === null || max > 4 * p50)) {
    const s = spikes ?? { count: null, programs: 0, compileMs: 0, worstAt: null };
    // a Canvas 2D game (no WebGL context) compiles no shaders: its hitches are code, garbage collection, decodes and loads
    const webgl = !Array.isArray(diag?.gl?.contexts) || diag.gl.contexts.length > 0;
    const comp = !webgl ? 'on a Canvas 2D page (no WebGL: no shader compiles)' : s.programs ? `${s.programs} program${s.programs === 1 ? '' : 's'} compiling in them (${(s.compileMs / 1000).toFixed(1)} s of compile wait)` : 'no program linked in them (game code, garbage collection, a load)';
    const causes = webgl ? 'a light-count change, an unwarmed variant' : 'a load, an image decode, a first-use cost, garbage collection';
    out.push({ id: 'spikes', text: `spikes: ${s.count ?? 'some'} frame${s.count === 1 ? '' : 's'} over ${SPIKE_FRAME_MS} ms, the worst ${Math.round(max)} ms${s.worstAt !== null ? ` (${(s.worstAt / 1000).toFixed(1)} s into the probe)` : ''} against a ${p50 ?? '?'} ms median, ${comp}: a hitch a player feels, not a per-frame cost; pixelriver perf hitch names its cause (${causes})${renderer?.software ? ' (on SwiftShader: measure it on the GPU)' : ''}` });
  }
  const c = diag?.canvas;
  const targets = diag?.gl?.renderTargets ?? [];
  const big = oversizedTargets(targets, c);
  if (big.length) {
    // big is [] without a canvas (oversizedTargets, page-watch.mts:1039), so c is set here
    const extra = big.reduce((n, t) => n + t.width * t.height * t.count, 0);
    out.push({ id: 'render-targets', text: `post-processing render targets bigger than the canvas: ${big.slice(0, 3).map((t) => `${px(t.width, t.height)}${t.count > 1 ? ` x${t.count}` : ''}`).join(', ')} against a ${px(c!.width, c!.height)} backbuffer, ${mpx(extra)} more per pass than the canvas: a composer or pass sized at a higher pixel ratio than the renderer (set its pixel ratio and size with the renderer's on every resize; glow at half size)` });
  }
  const backWarn = oversizedBackbuffer(diag);
  if (backWarn) out.push({ id: 'backbuffer', text: backWarn });
  const shadowTargets = targets.filter((t) => t.width === t.height && t.width >= 2048 && (t.width & (t.width - 1)) === 0);
  const shadows = diag?.game?.shadows;
  const casters = typeof field(shadows, 'casters') === 'number' ? (field(shadows, 'casters') as number) : null;
  const mapSize = typeof field(shadows, 'mapSize') === 'number' ? (field(shadows, 'mapSize') as number) : null;
  if ((casters !== null && casters > 2) || (mapSize !== null && mapSize >= 4096) || shadowTargets.length >= 2) {
    const what = casters !== null || mapSize !== null ? `the game reports ${casters ?? '?'} shadow-casting ${casters === 1 ? 'light' : 'lights'}${mapSize ? ` at ${mapSize} px maps` : ''}` : `${shadowTargets.reduce((n, t) => n + t.count, 0)} square ${px(shadowTargets[0].width, shadowTargets[0].height)} render targets (usually shadow maps)`;
    out.push({ id: 'shadows', text: `shadows: ${what}; each caster re-renders the scene into its map every frame (cast from one light, 1024-2048 px maps, no shadows from foliage or canopy)` });
  }
  if ((stats.drawCalls.p50 ?? 0) > 500) out.push({ id: 'draw-calls', text: `draw calls: ${stats.drawCalls.p50} per frame (max ${stats.drawCalls.max}): merge static meshes, instance repeated ones, share materials` });
  if ((stats.triangles.p50 ?? 0) > 1_000_000) out.push({ id: 'triangles', text: `triangles: ${Math.round(stats.triangles.p50! / 1000)}k per frame: lower-poly or LOD models, cull what is off screen` });
  if ((stats.longTasks.share ?? 0) > 0.3) out.push({ id: 'scripts', text: `main-thread work: long tasks took ${Math.round(stats.longTasks.share! * 100)}% of the run (${stats.longTasks.count} over 50 ms): game code, physics or garbage collection, not the GPU; profile the update loop` });
  if ((capture?.textureMB ?? 0) > 512) out.push({ id: 'textures', text: `texture memory: about ${capture!.textureMB} MB in ${capture!.textures} textures: cap texture sizes (2048 px or less), compress` });
  if ((readback.avgMs ?? 0) > 1000) out.push({ id: 'readback', text: `screenshot readback: ${(readback.avgMs! / 1000).toFixed(1)} s per capture${renderer?.software ? ' on a software renderer (SwiftShader reads back every pixel)' : ''}: gates pay this per screenshot, but it is the machine, not the game (a screenshot may take up to 30 s; PIXELRIVER_PLAYTEST_GPU=1 renders on the GPU where there is one): keep the captures that prove each scenario, fix the render cost above for the game's own sake, and drop only screenshots nothing reads` });
  if (!out.length) {
    out.push({ id: 'none', text: p50 !== null && p50 <= 20 ? `no clear cost: frames at ${p50} ms (p50), ${stats.fps} per second` : `no single cause in what WebGL and the page report: frames at ${p50 ?? '?'} ms (p50); profile the game's update and render code` });
  }
  return out;
}

/**
 * `pixelriver perf probe`: open the game on the GPU (`software`: SwiftShader), sample every frame from the page's load on,
 * with --scenario play its inject and steps in real time on the game's own loop (the sampler running: a probe that
 * sampled only after the steps would leave load, Play and every first use unseen), then sample for
 * `seconds`, time READBACK_SHOTS screenshots, read the capture diagnostics, and write .pixelriver/perf/<ts>/report.json.
 * The page has no three probe (kit runs sample every skinned rig at each render; here that would be measured too):
 * `threeProbe: true` puts it back, for a run that compares the two (the report says which). Once its options and what
 * its target refuses with nothing served (kit-driver.mts checkKitTarget) are checked it takes its turn at the game's
 * browser (browser-run.mts takeBrowserTurn: `say` gets the wait's lines, `browserWait` is its test seams): it waits
 * while the scenario gate or another browser run of the game runs (up to 15 min, then refused: browser-busy), so its
 * frame times are never that run's stalls, and records itself until its browser closes.
 */
export async function perfProbe(opts: {
    cwd: string; seconds?: number; scenario?: string; size?: string; url?: string; cmd?: string; port?: number;
    preview?: boolean; prod?: boolean; reuseBuild?: boolean; software?: boolean; dir?: string; out?: string; env?: Record<string, string | undefined>; now?: Date;
    threeProbe?: boolean; resolvePlaywright?: (dir: string, o?: object) => any; say?: (line: string) => void; browserWait?: BrowserWaitSeams;
  }) {
  const { cwd, env = process.env, now = new Date() } = opts;
  const seconds = opts.seconds ?? PROBE_SECONDS;
  if (!Number.isFinite(seconds) || seconds < PROBE_MIN_SECONDS || seconds > PROBE_MAX_SECONDS) throw new CliError(`--seconds must be from ${PROBE_MIN_SECONDS} to ${PROBE_MAX_SECONDS} (default ${PROBE_SECONDS})`, 2);
  const root = findProjectRoot(cwd);
  let spec = null;
  if (opts.scenario) {
    if (opts.prod) throw new CliError('--scenario needs the playtest kit, so it cannot run with --prod: drop one of them', 2);
    const { specs, invalid } = loadScenarios(root);
    const [name] = selectScenarioNames(specs, [opts.scenario], { root, cwd, invalid });
    spec = specs.find((s) => s.spec.name === name).spec;
  }
  let viewport = DEFAULT_VIEWPORT;
  if (opts.size) {
    try {
      const list = parseSizes(opts.size);
      if (list.length !== 1) throw new SizeError('perf probe runs at one size: name one (desktop, phone-portrait, phone-landscape, small or WxH)');
      viewport = list[0];
    } catch (err) {
      if (err instanceof SizeError) throw new CliError(`--size: ${err.message}`, 2);
      throw err;
    }
  }
  const gameDir = opts.dir ? path.resolve(cwd, opts.dir) : root;
  const pw = (opts.resolvePlaywright ?? resolvePlaywright)(gameDir, { game: true });
  if (!pw) throw new CliError(PLAYWRIGHT_INSTALL_HINT, 1);
  // what the target refuses with nothing served (a Babylon Lite game, a --url that is not http(s), ...) is refused at
  // once, never after the wait
  const where = { dir: opts.dir, url: opts.url, cmd: opts.cmd, port: opts.port, preview: opts.preview, prod: opts.prod };
  checkKitTarget(cwd, where);
  const release = await takeBrowserTurn(root, { command: 'pixelriver perf probe' }, { say: opts.say, inside: env[GATE_RUN_ENV] ?? null, ...opts.browserWait });
  let outDir: string;
  let target: Awaited<ReturnType<typeof resolveKitTarget>>;
  try {
    outDir = makeRunDir({ out: opts.out, cwd, now, kind: 'perf' });
    target = await resolveKitTarget({ cwd, ...where, reuseBuild: opts.reuseBuild, env });
  } catch (err) {
    release();
    throw err;
  }
  const notes = [...target.notes];
  let browser = null;
  let session = null;
  let renderer = null;
  const started = Date.now();
  let sample = null;
  let diag = null;
  const shots = [];
  const setup = [];
  let threeProbe = null;
  let guard: ReturnType<typeof closeWhenStuck> | null = null;
  try {
    // the GPU unless --software: a probe on SwiftShader named "readback" or "scripts" for what were GPU-side stalls
    browser = await launchWebgl(pw.chromium, { gpu: opts.software !== true }, { pw, dir: gameDir });
    const readyMs = startLimit(root, opts.software !== true);
    const url = spec ? kitUrl(target.url, { seed: spec.seed ?? 1, paused: false }) : target.url;
    // no three probe: its rig sampling at every render would be in the frame times this measures (`threeProbe` is
    // for a comparison run only; the CLI never sets it)
    session = await openKitPage(browser, url, { viewport, pad: Boolean(spec?.steps.some((s) => s.kind === 'pad')), initScripts: spec ? [HITCH_SAMPLER_SCRIPT] : [], threeProbe: opts.threeProbe === true, timeoutMs: Math.max(PAGE_LOAD_MS, readyMs) });
    const { page } = session;
    guard = closeWhenStuck(page);
    // sampling starts with the page, before any step: a load, the inject and every first use are in the frames
    await page.evaluate(startSampler);
    if (spec) {
      await waitForKit(page, readyMs);
      await callKit(page, 'resume');
      const skipped: Set<string> = new Set();
      const played = await playRealTime(page, { ...spec, hitch: null }, { play: 1, outDir, viewport, notes, skipped });
      setup.push({ scenario: spec.name, ...(played.error ? { error: played.error } : {}) });
      if (played.error) notes.push(`--scenario ${spec.name}: ${played.error}`);
      if (skipped.size) notes.push(`steps not played in real time: ${[...skipped].join(', ')}`);
      notes.push(`probed from scenario "${spec.name}" (its inject and steps played in real time on the game's own loop, sampled from the page's load on)`);
    }
    await sleep(Math.round(seconds * 1000));
    sample = await page.evaluate(() => (window.__pixelriverPerf ? window.__pixelriverPerf.take() : null));
    if (!sample) notes.push('the frame sampler was gone when the probe read it (the game navigated to another page): the frame numbers are empty');
    else if (sample.dropped) notes.push(`the frame sampler kept the first 20000 frames; the ${sample.dropped} after them are not in the frame numbers`);
    for (let i = 0; i < READBACK_SHOTS; i++) {
      const t0 = Date.now();
      const file = path.join(outDir, `probe-${i + 1}.png`);
      await page.screenshot({ path: file });
      shots.push({ file, ms: Date.now() - t0 });
    }
    diag = await readCaptureDiagnostics(page);
    renderer = await probeRenderer(browser);
    threeProbe = await page.evaluate(() => Boolean(window.__pixelriverThree)).catch(() => null);
  } catch (err) {
    // the page was closed under the probe: the game's own code held it for good
    const held = guard?.stuck();
    throw held ? new CliError(held, 1) : err;
  } finally {
    guard?.stop();
    if (session) await session.context.close().catch(() => {});
    if (browser) await browser.close().catch(() => {});
    await target.stop().catch(() => {});
    release();
  }
  const stats = frameStats(sample?.frames ?? [], sample?.long, sample?.ms ?? null);
  const capture = captureBlock(diag);
  const readback = { shots: shots.length, avgMs: shots.length ? Math.round(shots.reduce((n, s) => n + s.ms, 0) / shots.length) : null, maxMs: shots.length ? Math.max(...shots.map((s) => s.ms)) : null };
  const spikes = spikeStats(sample?.frames ?? []);
  const costs = likelyCosts({ stats, capture, diag, readback, renderer, spikes });
  if (renderer?.software) notes.push(opts.software ? 'rendered on SwiftShader (--software): absolute frame times are slower than on a GPU; the counts and the ranking of costs still hold' : 'rendered on SwiftShader (software WebGL: the GPU launch found no hardware GPU here): absolute frame times are slower than on a GPU; the counts and the ranking of costs still hold');
  if (!stats.frames) notes.push('no animation frame ran during the probe (a hung page, or a game that renders only on input): the frame numbers are empty');
  const report = {
    at: now.toISOString(),
    seconds,
    size: sizeText(viewport),
    ...(spec ? { scenario: spec.name } : {}),
    target: targetRecord(target),
    renderer,
    software: renderer?.software ?? null,
    // whether the page had the three probe (its rig sampling at each render): false unless a comparison asked for it
    threeProbe,
    ...stats,
    spikes,
    capture,
    readback,
    top: costs[0],
    costs,
    notes,
    screenshots: shots.map((s) => s.file),
    durationMs: Date.now() - started,
    outDir,
  };
  writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  return report;
}

/** The probe as text: what ran, frame time, counts, render targets, readback, the likely top cost and the others. */
export function formatPerf(r: Awaited<ReturnType<typeof perfProbe>>, cwd: string) {
  const rel = (f: string) => toPosix(path.relative(cwd, f)) || f;
  const c: Partial<NonNullable<typeof r.capture>> = r.capture ?? {};
  const lines = [`perf probe: ${r.seconds} s of the game's own loop on ${r.target.url} (${r.target.kind}), ${r.size}${r.scenario ? `, from scenario ${r.scenario}` : ''}${r.renderer?.software === true ? ', on SwiftShader (software WebGL)' : r.renderer?.software === false ? ', on the GPU' : ', renderer unknown (no WebGL renderer read)'}`];
  lines.push(`likely top cost: ${r.top.text}`);
  lines.push(`frames: ${r.frames}${r.fps !== null ? ` (${r.fps}/s)` : ''}; frame time p50 ${r.frameMs.p50 ?? '?'} ms, p90 ${r.frameMs.p90 ?? '?'} ms, p99 ${r.frameMs.p99 ?? '?'} ms, max ${r.frameMs.max ?? '?'} ms`);
  if (r.spikes?.count) lines.push(`spikes: ${countOf(r.spikes.count, 'frame')} over ${SPIKE_FRAME_MS} ms, worst ${r.spikes.worstMs} ms; ${countOf(r.spikes.programs, 'program')} linked in them (${r.spikes.compileMs} ms of compile wait)`);
  lines.push(`per frame: ${r.drawCalls.p50 ?? 0} draw calls (max ${r.drawCalls.max ?? 0}), ${r.triangles.p50 ?? 0} triangles (max ${r.triangles.max ?? 0}); long tasks ${r.longTasks.count} (${r.longTasks.ms} ms)`);
  if (c.canvas) lines.push(`canvas ${c.canvas.cssWidth}x${c.canvas.cssHeight} CSS, backbuffer ${c.canvas.width}x${c.canvas.height}, DPR ${c.dpr}${c.drawingBuffer ? `, drawing buffer ${c.drawingBuffer.width}x${c.drawingBuffer.height}` : ''}${c.textures !== undefined ? `; ${c.textures} textures (~${c.textureMB} MB), ${c.programs} shader programs` : ''}`);
  if (c.renderTargets?.length) lines.push(`render targets: ${c.renderTargets.map((t) => `${t.width}x${t.height}${t.count > 1 ? ` x${t.count}` : ''} (${t.kind})`).join(', ')}`);
  if (c.game) lines.push(`game render info: ${JSON.stringify(c.game).slice(0, 300)}`);
  lines.push(`readback: ${r.readback.shots} screenshots, avg ${r.readback.avgMs ?? '?'} ms, max ${r.readback.maxMs ?? '?'} ms`);
  const rl = rendererLine(r.renderer);
  if (rl) lines.push(rl);
  for (const x of r.costs.slice(1)) lines.push(`also: ${x.text}`);
  for (const n of r.notes) lines.push(`note: ${n}`);
  lines.push(`report: ${rel(path.join(r.outDir, 'report.json'))}`);
  return lines.join('\n');
}
