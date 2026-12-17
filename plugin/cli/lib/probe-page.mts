// The page the rig and hold checks drive: the game served as `pixelriver scenario run` serves it (dev server,
// --url, --cmd/--port, --preview), opened at the kit's URL (seeded, paused) in a context that has the three probe
// installed before any game script, so the commands work standalone; the kit driver's openKitPage installs the same
// script in every kit run. Then a setup (--state <inject>) and a script's steps (--script <steps.json>) in the
// playtest step grammar, and a wait for what the check needs (a skinned mesh, a held object) while GLBs load.
// It has the protections kit runs have. From the page's start it holds back Vite's hot reloads (HMR_FREEZE_SCRIPT; until
// the kit is ready a reload that names no file, a dependency re-optimize, goes through), so another agent's save cannot
// reset the samples; and the document is marked once the kit is ready, so a load the
// check did not ask for (a dev-server restart, the game's own location.reload()) fails the check with a line naming it
// (reloadLine) instead of reading a fresh game's samples as the run's; one during the --state or --script setup too
// (the check then writes its report.json with that line, not a usage error).
// Once its script, Playwright and what its target refuses without a served game (kit-driver.mts checkKitTarget: a
// Babylon Lite game, a --url that is not http(s), a game folder that is not there, ...) are checked, a check takes its
// turn at the game's browser in the project of the folder it runs in (browser-run.mts takeBrowserTurn), where the
// scenario gate, perf, sweep, the critic packet and the scene commands take theirs, and where its run folder and its
// dev-server records go, --dir or not: it waits while the gate or another recorded browser run there runs (up to 15
// min, then refused: browser-busy, with nothing served, launched or written), then records itself there until run.stop
// has closed its browser and stopped its server, on error too. A check inside the gate that holds the gate record (its
// commit's hooks: GATE_RUN_ENV) never waits. Only the rig and hold checks open a probe page, neither inside another
// recorded run: the record is one per process, so a caller already holding one would not wait for itself, but this
// release would remove its record.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { takeBrowserTurn } from './browser-run.mts';
import type { BrowserWaitSeams } from './browser-run.mts';
import { GATE_RUN_ENV } from './gate-run.mts';
import { CliError, count as countOf } from './output.mts';
import { CALL_TIMEOUT_MS, callKit, checkKitTarget, HMR_FREEZE_SCRIPT, KitTimeout, KitUnavailable, kitUrl, markDocument, RELOAD_FIX, resolveKitTarget, runStep, servesFiles, trackLoads, unexpectedLoad, waitForKit } from './kit-driver.mts';
import { PAD_INIT_SCRIPT, watchPage } from './page-watch.mts';
import { gpuWanted, isPlaywrightError, launchError, launchOptions, makeRunDir } from './playtest.mts';
import { PLAYWRIGHT_INSTALL_HINT, resolvePlaywright } from './resolve-playwright.mts';
import type { ResolvedPlaywright } from './resolve-playwright.mts';
import { findProjectRoot } from './project.mts';
import { describeStep, parseJsonText, parseScript, SpecError } from './scenario-spec.mts';
import { contextOptions, DEFAULT_VIEWPORT } from './viewports.mts';
import type { Viewport } from './viewports.mts';
import { capped, THREE_PROBE_SCRIPT } from './three-probe.mts';
import { errorMessage } from './guards.mts';
import { tickFramesProbe } from './probe-page.page.mjs';
import type { Browser, BrowserContext, Page } from 'playwright';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A playtest script file (`--script`): its steps, parsed with the playtest grammar (a scenario file works too). */
export function loadScript(file: string, cwd: string) {
  const abs = path.resolve(cwd, file);
  if (!existsSync(abs)) throw new CliError(`--script: ${file} does not exist`, 2);
  try {
    return parseScript(parseJsonText(readFileSync(abs, 'utf8'), file), file);
  } catch (err) {
    if (err instanceof SpecError) throw new CliError(err.message, 2);
    throw err;
  }
}

/** Chromium for the probe: the GPU launch with `gpu` (or PIXELRIVER_PLAYTEST_GPU), else SwiftShader; `dir` is the game's folder. */
export async function launchProbeBrowser(pw: ResolvedPlaywright, { gpu = gpuWanted(), dir = null }: { gpu?: boolean; dir?: string | null } = {}): Promise<Browser> {
  try {
    return await pw.chromium.launch(launchOptions('webgl', { gpu }));
  } catch (err) {
    throw launchError(err, { pw, dir });
  }
}

/** What unexpectedLoad reports about a load the check did not ask for, with the setup step it landed in. */
export type Reload = NonNullable<Awaited<ReturnType<typeof unexpectedLoad>>> & { step?: string };

/** The run openProbeRun returns: the served game, the browser, the context and the page, and what the setup did. */
export type ProbeRun = {
  target: Awaited<ReturnType<typeof resolveKitTarget>>;
  outDir: string;
  browser: Browser | null;
  context: BrowserContext | null;
  page: Page | null;
  watch: ReturnType<typeof watchPage> | null;
  setup: string[];
  seed: number;
  gpu: boolean;
  stop?: () => Promise<void>;
  loads?: ReturnType<typeof trackLoads>;
  ctx?: Parameters<typeof runStep>[1];
  reloaded?: () => Promise<Reload | null>;
  reload?: Reload | null;
};

/** The command each kind of probe run is, as its browser-run record and its wait name it. */
const PROBE_COMMAND = Object.freeze({ rig: 'pixelriver rig check', holds: 'pixelriver hold check' });

/**
 * Serve the game, launch Chromium and open the kit page with the probe; run the setup and the steps. Once the script,
 * Playwright and the target's refusals that need no served game (checkKitTarget) are checked, it takes its turn at the
 * game's browser in the project of the folder it runs in (findProjectRoot(cwd), where its run folder and dev-server
 * records go; takeBrowserTurn: `say` gets the wait's lines, `browserWait` is its test seams), released by run.stop, or
 * before it throws when it returns no run.
 */
export async function openProbeRun(opts: {
    cwd: string; kind: keyof typeof PROBE_COMMAND; url?: string; cmd?: string; port?: number; preview?: boolean; reuseBuild?: boolean;
    dir?: string; out?: string; state?: string; script?: string; seed?: number; gpu?: boolean; viewport?: Viewport;
    env?: Record<string, string | undefined>; now?: Date; resolvePlaywright?: typeof resolvePlaywright;
    say?: (line: string) => void; browserWait?: BrowserWaitSeams;
    /** Init scripts installed after the three probe, before any game script (rig check --anim's watch). */
    initScripts?: readonly string[];
  }) {
  const { cwd, env = process.env } = opts;
  const script = opts.script ? loadScript(opts.script, cwd) : null;
  const steps = script?.steps ?? [];
  const seed = opts.seed ?? script?.seed ?? 1;
  const root = findProjectRoot(cwd);
  const gameDir = opts.dir ? path.resolve(cwd, opts.dir) : root;
  const pw = (opts.resolvePlaywright ?? resolvePlaywright)(gameDir, { game: true });
  if (!pw) throw new CliError(PLAYWRIGHT_INSTALL_HINT, 1);
  const where = { dir: opts.dir, url: opts.url, cmd: opts.cmd, port: opts.port, preview: opts.preview };
  // what the target refuses without a served game is refused at once, never after the wait
  try {
    checkKitTarget(cwd, where);
  } catch (err) {
    throw probeError(err);
  }
  // the turn at the game's browser, before anything is served or written: a check refused after its wait leaves
  // nothing behind
  const releaseRun = await takeBrowserTurn(root, { command: PROBE_COMMAND[opts.kind] }, { say: opts.say, inside: env[GATE_RUN_ENV] ?? null, ...opts.browserWait });
  let outDir: string;
  let target: Awaited<ReturnType<typeof resolveKitTarget>>;
  try {
    outDir = makeRunDir({ out: opts.out, cwd, now: opts.now ?? new Date(), kind: opts.kind });
    target = await resolveKitTarget({ cwd, ...where, reuseBuild: opts.reuseBuild, env }).catch((err) => {
      throw probeError(err);
    });
  } catch (err) {
    releaseRun();
    throw err;
  }
  const run: ProbeRun = { target, outDir, browser: null, context: null, page: null, watch: null, setup: [], seed, gpu: Boolean(opts.gpu ?? gpuWanted(env)) };
  run.stop = async () => {
    try {
      if (run.context) await run.context.close().catch(() => {});
      if (run.browser) await run.browser.close().catch(() => {});
      await target.stop().catch(() => {});
    } finally {
      releaseRun();
    }
  };
  try {
    run.browser = await launchProbeBrowser(pw, { gpu: run.gpu, dir: gameDir });
    const viewport = opts.viewport ?? DEFAULT_VIEWPORT;
    run.context = await run.browser.newContext(contextOptions(viewport));
    await run.context.addInitScript({ content: THREE_PROBE_SCRIPT });
    for (const content of opts.initScripts ?? []) await run.context.addInitScript({ content });
    // Vite's hot reloads and error overlay are held back from the page's start; until waitForKit arms it once the kit
    // is ready, a reload that names no file (a dependency re-optimize) goes through
    await run.context.addInitScript({ content: HMR_FREEZE_SCRIPT });
    if (steps.some((s) => s.kind === 'pad')) await run.context.addInitScript({ content: PAD_INIT_SCRIPT });
    run.page = await run.context.newPage();
    run.watch = watchPage(run.page, { maxErrors: 50, textLength: 300 });
    run.loads = trackLoads(run.page);
    const resp = await run.page.goto(kitUrl(target.url, { seed, paused: true }), { waitUntil: 'load', timeout: 60_000 });
    if (resp && !resp.ok()) throw new CliError(`the page answered HTTP ${resp.status()} (${target.url})`, 1);
    await waitForKit(run.page, 30_000);
    const ctx = { page: run.page, outDir, screenshots: [], viewport, kit: true, shotPrefix: 'setup-', loads: run.loads, staticBuild: servesFiles(target) };
    run.ctx = ctx;
    // the document the check samples: a load after this that the check did not ask for fails it (run.reloaded)
    await markDocument(ctx);
    run.reloaded = async () => {
      if (!run.reload) run.reload = await unexpectedLoad(ctx, { waitMs: 0 }).catch(() => null);
      return run.reload ?? null;
    };
    // a load during the setup ends it: the run comes back with run.reloaded() set (where: the setup step it landed in),
    // so the check fails with its reload line and writes report.json, as for a load later in the check
    const movedAt = async (where: string, waitMs: number) => {
      const moved = await unexpectedLoad(ctx, { waitMs }).catch(() => null);
      if (moved) run.reload = { ...moved, step: where };
      return Boolean(moved);
    };
    await callKit(run.page, 'pause');
    if (opts.state) {
      let r;
      try {
        r = await callKit(run.page, 'inject', [opts.state]);
      } catch (err) {
        if (await movedAt(`inject ${opts.state}`, 1000)) return run;
        throw err;
      }
      run.setup.push(`inject ${opts.state}`);
      if (await movedAt(`inject ${opts.state}`, r?.ok === false ? 1000 : 0)) return run;
      if (r?.ok === false) throw new CliError(`--state ${opts.state}: inject failed: ${r.error}`, 1);
    }
    for (const step of steps) {
      const r = await runStep(step, ctx);
      run.setup.push(describeStep(step));
      if (await movedAt(describeStep(step), r.ok ? 0 : 1000)) return run;
      if (!r.ok) throw new CliError(`--script: step "${describeStep(step)}" failed: ${r.error}`, 1);
    }
    return run;
  } catch (err) {
    await run.stop();
    throw probeError(err);
  }
}

/**
 * A failure of the page the check drives, as the CLI reports it: an expected one (the kit absent or too slow, a page
 * Playwright could not open or that stopped answering: its "page.goto: …" form, or a TimeoutError) is a CliError with its
 * first line, not an unexpected error with a stack trace. A CliError, and any other error (a bug), stays as it is.
 */
export function probeError(err: unknown) {
  if (err instanceof CliError) return err;
  if (!(err instanceof KitUnavailable || err instanceof KitTimeout || isPlaywrightError(err))) return err;
  const first = String(errorMessage(err) ?? err).split('\n').map((l) => l.trim()).find(Boolean) ?? 'the page could not be driven';
  return new CliError(first, 1);
}

/**
 * The line a rig or hold check prints when the page loaded again under it (`moved`: unexpectedLoad's answer, with
 * `step` when it landed in a setup step): the samples restarted on a fresh game, so the check measured nothing of the
 * setup and fails.
 */
export function reloadLine(kind: string, moved: Reload) {
  const fix = moved.by === 'dev-server' ? RELOAD_FIX : moved.unsure ? 'find what reloads it; if a save did, run on a frozen build: add --preview' : 'find what reloads it';
  const at = moved.step ? `; at setup step "${moved.step}"` : '';
  return `${kind}: FAIL the page reloaded during the check (${moved.why}${at}): its samples restarted on a fresh game, so the setup was not measured; ${fix}`;
}

/** The cap on one page call of the probe commands (a stalled game step holds the page's main thread). */
export const PAGE_CALL_MS = 5000;

/**
 * Tick one frame at a time while `ready()` (evaluated in the page) is false, waiting `stepMs` of wall time between
 * frames so GLBs can load: up to `maxMs` (each page call is capped too, so a stalled game cannot hold the wait).
 * Returns whether it became ready.
 */
export async function tickUntil(page: Page, ready: () => unknown, { maxMs = 20_000, stepMs = 200, callMs = PAGE_CALL_MS } = {}) {
  const until = Date.now() + maxMs;
  const capMs = (most: number) => Math.max(1, Math.min(most, until - Date.now()));
  // A zero load wait still reads the initial frame once. Otherwise every call
  // shares the load deadline, including a last poll after a short sleep.
  do {
    const readMs = maxMs === 0 ? Math.min(1000, callMs) : capMs(callMs);
    if (await capped(page.evaluate(ready).catch(() => false), readMs, false)) return true;
    if (Date.now() >= until) return false;
    await capped(callKit(page, 'tick', [1], capMs(CALL_TIMEOUT_MS)).catch(() => null), capMs(CALL_TIMEOUT_MS) + 100, null);
    if (Date.now() >= until) return false;
    await sleep(Math.min(stepMs, Math.max(0, until - Date.now())));
  } while (Date.now() < until);
  return false;
}

/**
 * Tick `n` single frames, `chunk` frames per page call, each call capped at `callMs` and the whole at `maxMs`. The page
 * yields a microtask after every frame, so each frame's paint is its own probe burst and a rig without a mixer (posed
 * in code) is sampled every frame, not once per call. Never throws: a stall or a page error comes back as
 * { ok: false, error, frames } (the frames done before it).
 */
export async function tickFrames(page: Pick<Page, 'evaluate'>, n: number, { chunk = 30, callMs = CALL_TIMEOUT_MS, maxMs = 120_000 } = {}) {
  const until = Date.now() + maxMs;
  let done = 0;
  let last = null;
  while (done < n) {
    const k = Math.min(chunk, n - done);
    const left = until - Date.now();
    if (left <= 0) return { ok: false, error: `stopped after ${done} of ${n} frames: the sampling ran over ${Math.round(maxMs / 1000)} s`, frames: done };
    const cap = Math.min(callMs, left);
    const r = await capped(
      page
        .evaluate(tickFramesProbe, k)
        .catch((err) => ({ ok: false as const, error: `the page failed: ${String(errorMessage(err) ?? err).split('\n')[0]}`, done: 0 })),
      cap,
      () => ({ ok: false as const, error: `the page did not finish ${countOf(k, 'frame')} within ${Math.round(cap / 100) / 10} s (a game step stalls the page)`, done: 0 }),
    );
    if (r && r.ok === false) return { ...r, frames: done + (r.done ?? 0) };
    last = r;
    done += k;
  }
  return last ?? { ok: true, frames: 0 };
}
