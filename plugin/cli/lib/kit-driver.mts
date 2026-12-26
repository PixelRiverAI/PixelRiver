// Drives the playtest kit (window.__playtest, version 2) in headless Chromium: where to run (dev server,
// --url, --cmd/--port, a playtest-mode preview build, or the production build without the kit), step
// execution, and scenario runs. One browser per command; a fresh page (a fresh game) per script or scenario.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { CliError, count as countOf } from './output.mts';
import { isRecord } from './guards.mts';
import { isPortOpen, joinDevServer, launchWebgl, leaveDevServer, mergeCanvasFilters, playtestProject, prepareTarget, readCanvasFilters, reapDevServersAndWait, SERVED_ROOT_NOTE, startDevServer, untilStop, viteCommand } from './playtest.mts';
import type { CanvasFilter } from './playtest.mts';
import { devServerRecords, portHolder, startStaticServer } from './serve.mts';
import { runProcess, scriptRunEnv } from './proc.mts';
import { findProjectRoot, PROJECT_FILE } from './project.mts';
import { BABYLON_LITE_NA, isBabylonLiteGame } from './kit.mts';
import { portFromViteConfig } from './scaffold.mts';
import { readRuns, readyLimit } from './scenario-runs.mts';
import { describeStep, fileSafeName, gradeExpect, KIT_STEPS, PAD_BUTTONS, resolvePath, SCENARIO_TIMEOUT_MS } from './scenario-spec.mts';
import { contextOptions, DEFAULT_VIEWPORT, isPhoneSize, resizedViewport, sizeText } from './viewports.mts';
import { AUDIO_PROBE_SCRIPT, mergeAudioRaw, mergeLegibility, mergeUiSystem, PAD_INIT_SCRIPT, readAudioState, readAudioStats, readLegibility, summarizeAudio, TARGET_PROBE_SCRIPT, watchPage } from './page-watch.mts';
import { captureBlock, GL_PROBE_SCRIPT, readCaptureDiagnostics, timingSplit } from './page-watch.mts';
import { BUILD_LOCK_WAIT_MS, buildNote, PREVIEW_BUILD_DIR, snapshotBuild } from './build-cache.mts';
import { botProof } from './feel.mts';
import { LOADING_SELECTOR, programFindings, RELINK_EXPECTATION, stepPrograms } from './gl-programs.mts';
import { THREE_PROBE_SCRIPT } from './three-probe.mts';
import { closeupPrefix, readRig, rigRecord } from './rig-probe.mts';
import { readHoldsFor } from './hold-probe.mts';
import { readKitHitches, scenarioKitFrames } from './kit-hitches.mts';
import { inputsStep } from './replay-drive.mts';
import { installHmrFreeze } from './hmr-freeze.mjs';
import { loaderShows, reportTimerErrors } from './kit-driver.page.mjs';
import { drainMotion, finishMotion, motionAfterNavigation, motionBoundary, motionRecord, motionSetup, motionStep, newMotionRun } from './motion-driver.mts';
import type { MotionDefsLoad, MotionRun } from './motion-driver.mts';
import type { Browser, BrowserContext, CDPSession, Page } from 'playwright';
import type { Clock, PlaytestApi, PlaytestEvent, PlaytestState, Refusal } from '../../kit/playtest-core.js';
import type { EditorRef, parseStep } from './scenario-spec.mts';
import type { GlProgram, LoggedStep } from './gl-programs.mts';
import type { LegibilityRead, PadChange } from './page-watch.mts';
import type { ResolvedPlaywright } from './resolve-playwright.mts';

// The pages' own globals this file reads (the version-1 test hook, setTabVisibility's mark, installHmrFreeze's switches)
// are declared in kit-driver.page.d.mts, where the page check sees them too. window.__playtest is the kit's
// (plugin/kit/playtest-core.d.ts).

/** A parsed script or scenario step (scenario-spec.mts parseStep). */
type Step = ReturnType<typeof parseStep>;
/** A viewport record (viewports.mts viewportFor and resizedViewport). */
type Viewport = typeof DEFAULT_VIEWPORT & { deviceKept?: boolean };
/** The kit's methods (window.__playtest, version 2): what callKit calls. */
type KitMethod = { [K in keyof PlaytestApi]-?: PlaytestApi[K] extends (...args: never[]) => unknown ? K : never }[keyof PlaytestApi];
/** What a kit refusal carries besides its error (playtest-core.js refuse(): the frames a tick or watch ran, the clock). */
type KitRefusal = Refusal & { frames?: number; clock?: Clock };
/**
 * A kit method's answer as the kit's version-2 contract types it (waitForKit checked the version; callKit sends it
 * back as plain JSON), its refusals with what they carry.
 */
type KitReply<M extends KitMethod> = PlaytestApi[M] extends (...args: never[]) => infer R ? (R extends Refusal ? KitRefusal : R) : never;
/** A reference run's pace for the GPU check's retake (paceOf): each step's wall time after the start, and its final reading's. */
type Pace = { steps?: Record<string, number>; end?: number | null };
/** The GPU check's judge of a retake's looks (gpu-check.mts): whether shot k has a reference, and a look at it against that. */
type Looks = { has(k: number): boolean; judge(k: number, png: Buffer): string | null | undefined };
/** A pointer a drag or a pointer step drives: mouse or one finger. */
type Pointer = { down(p: Point): Promise<unknown>; move(p: Point): Promise<unknown>; up(p?: Point | null): Promise<unknown>; dispose(): Promise<unknown> };
type Point = { x: number; y: number };
/** A pointer a pointer step pressed and holds until {"pointer": "up"}. */
type HeldPointer = { ptr: Pointer; how: string; at: Point; since: number };
/** What trackLoads keeps of a page's documents and of the dev server's messages. */
type Loads = ReturnType<typeof trackLoads>;
/** A Vite message trackLoads kept (viteMessage), stamped with its sequence number, the navigation requests by then and the time. */
type LoggedVite = Exclude<ReturnType<typeof viteMessage>, null | { type: 'connected' }> & Stamp;
type Stamp = { seq: number; requests: number; t: number };
/**
 * The document a run expects (markDocument): its id, whether it has the hot-reload freeze (`frozen`: installed from its
 * start, it held a save's reload while it booted) and whether that was armed, and the counts and time of the mark.
 */
type DocMark = { id: number | null; frozen?: boolean; armed: boolean; t?: number; navigations: number; requests: number; seq: number };
/** A kit event as a scenario's event log keeps it. */
type LoggedEvent = { name: string; frame: number; seg: number; data?: unknown };
/** A scenario's event log (newEventLog). */
type EventLog = {
  frameMs: number; lastSeq: number; seg: number; segments: Array<{ from: number; to: number }>; events: LoggedEvent[]; dropped: number;
  truncated: number; truncatedBy: Record<string, number>;
  /** Where each setup (an inject or a stage) ended: its segment and frame (feel.mts keeps gaps that start in a setup out). */
  setups: Array<{ seg: number; frame: number }>;
  /** The run's ID, set when it starts a motion trace: the trace carries the same one (motion-driver.mts). */
  runId?: string;
};
/** A bot a scenario ran, from the frame it started to the one it stopped at (null while it runs). */
type BotRun = { id: string; privileges: object; proof: string; why?: string[]; fromFrame: number | null; toFrame: number | null; note?: string };
/** The program log a scenario keeps (drainPrograms, logPrograms): where the page's log was read to, and each step's programs. */
type ProgramLog = { doc: unknown; next: number; dropped: number; steps: LoggedStep[]; stepStart?: number };
/** A committed scenario's watch that ran out (watchRunOut found no hit). */
type RanOut = { i: number; step: string; frame: number | null; text: string };
/** An expect's graded lines (scenario-spec.mts gradeExpect). */
type Graded = ReturnType<typeof gradeExpect>;
/** Who loaded the page again when a run's page moved under it (loadCause, unexpectedLoad). */
type ReloadedBy = ReturnType<typeof loadCause>['by'];
/**
 * One step's outcome. `error` when it failed; the rest is what the step read or did (`expectations`: an expect step's
 * graded lines; `reloaded`: who loaded the page again under it).
 */
type StepResult = { ok: boolean; error?: string; clock?: Clock | null; state?: PlaytestState; frames?: number; readbackMs?: number; expectations?: Graded; reloaded?: ReloadedBy; [field: string]: unknown };
/** A step as a script or scenario run records it: its index, its text, its kind, its outcome, when it began and how long it took. */
type StepRecord = StepResult & { i: number; step: string; kind: string; at: number; ms: number };

/**
 * What the steps of a script or a scenario share (runStep's `ctx`): the page and where shots go, then what the run
 * set (the kit or --prod, the size, the time left, the GPU check's retake options) and what it records as it goes.
 */
type RunCtx = {
  page: Page;
  /** Where screenshots go: runScenario takes none when its options leave it out (its screenshot steps then fail). */
  outDir: string | undefined;
  screenshots: string[];
  kit?: boolean;
  viewport?: Viewport;
  shotPrefix?: string;
  shotSuffix?: string;
  timeLeft?: () => number;
  capText?: string;
  /** How long a page may take to start its kit again after a reload or a goto (runScenario `readyMs`); CALL_TIMEOUT_MS without it. */
  readyMs?: number;
  /** A scenario's run again alone (runScenario `patience`): the longer waits its calls get. */
  patience?: Patience | null;
  /**
   * A script run's --max-seconds limit (runScript `stopAt`): aborted when the limit closes the run's page, which ends
   * every wait a step makes in Node there (wallSleep: a wait, a hold or a drag on wall time under --prod, an until's
   * polls, a reload's wait for the kit), as closing the page ends its page calls; runScript then reads the step as cut.
   */
  signal?: AbortSignal | null;
  /** When the run's page was ready (its kit answered): the origin of each step's `at` and of the retake's pace (paceWaitMs). */
  started?: number;
  stepIndex?: number;
  /** When each step of this run began (wall time, by step index; a scenario's inject is -1): the retake's pace (paceWaitMs). */
  stepStarts?: Record<string, number>;
  /**
   * The GPU check's retake: the page's own time, held (holdPageTime) from right before its first step, at `heldAt` (the
   * page's wall time then), and `ms` of it since. While it is set, `started` and `stepStarts` count in it, and the
   * page's wall time moves only by passTime (and while a reload or goto boots the new document: afterNavigation).
   */
  pageTime?: PageTime | null;
  paceTo?: Pace | null;
  shotSettleMs?: number;
  inputSettleMs?: number;
  looks?: Looks | null;
  staticBuild?: boolean;
  audioParts?: Array<Awaited<ReturnType<typeof readAudioStats>>> | null;
  legibility?: LegibilityRead[];
  loads?: Loads;
  doc?: DocMark;
  firstSeq?: number;
  eventLog?: EventLog;
  bots?: BotRun[];
  heldPointer?: HeldPointer | null;
  startSize?: { width: number; height: number };
  liveTag?: string;
  programLog?: ProgramLog;
  loadEvents?: unknown[];
  watchFrom?: Map<string, number>;
  /** The game folder (project-relative files a step reads, such as an {"inputs": …} fixture); null: the cwd's project. */
  root?: string | null;
  stepOfEvent?: number[];
  ranOut?: RanOut[];
  /**
   * The kit clock's mode as the steps left it (runStep keeps it from each answer's clock): the runs pause the clock
   * once the kit is ready, so a run that never said otherwise is paused. An input step on a running clock (after a
   * "resume") resumes it again when its frames are done, and a wait on a paused clock is noted.
   */
  clockMode?: 'running' | 'paused';
  /**
   * The kit's event number an `until` event wait counts from (events after it), when the caller keeps the cursor: the
   * critic packet's opening, whose clock runs between steps, sets it before each input step, so an event the input
   * caused is seen by the wait after it. Without it a wait counts from when it begins (a scenario's clock is paused
   * between steps, so nothing fires in between).
   */
  eventsFrom?: number;
  /** A scenario run's motion trace state (motion-driver.mts): none in scripts and replays, whose motion steps play on. */
  motionRun?: MotionRun;
  /**
   * A play session's strip (play-session.mts): the frames of the turn at which its stepping stops for a picture (`at`,
   * ascending), the frames stepped so far (`seen`), and what takes one.
   */
  framePeek?: { at: number[]; seen: number; take: (frame: number) => Promise<void> };
};
/** What the document checks (markDocument, unexpectedLoad) read of a run: its page, its loads and the document it expects. */
type DocCtx = { page: Page; loads?: Loads; doc?: DocMark; firstSeq?: number; staticBuild?: boolean };
/** A kit step's time cap now: what is left of the scenario's time, at most the run's cap per call (callMsOf). */
type Cap = () => number;
/**
 * The longer waits of a scenario's run again alone: `callMs` per kit call, `firstChunk` frames in the first call of a
 * tick or watch, and `waits` times an until step's own timeout.
 */
export type Patience = { callMs: number; firstChunk: number; waits: number };

/**
 * A value's fields as `x?.field` reads them: Object(x), so none for null, undefined and a primitive without them. For
 * parsed JSON and thrown values, which are unknown until read.
 */
const fields = (x: unknown): Record<string, unknown> => Object(x);
/** `String(err?.message ?? err)`: a thrown value's message, else the value itself. */
const errorText = (err: unknown) => String(fields(err).message ?? err);
/** A number that is finite (Number.isFinite, as a check the types follow). */
const finite = (x: unknown): x is number => Number.isFinite(x);

/** Wall-time cap of one kit call. A long tick, watch or held key is split into calls of about a second each. */
export const CALL_TIMEOUT_MS = 10_000;
/** The wall-time cap of one kit call in a run (`patience` gives the run again alone a longer one). */
const callMsOf = (ctx: { patience?: Patience | null }) => ctx.patience?.callMs ?? CALL_TIMEOUT_MS;
/** What a scenario's run again alone gets (scenarios.mts): three times a call, few frames in the first one, waits twice as long. */
export const LONE_PATIENCE: Patience = Object.freeze({ callMs: 30_000, firstChunk: 30, waits: 2 });
/** A page's load gives up after this long, or after the run's ready limit when that is longer. */
export const PAGE_LOAD_MS = 30_000;
// a scenario's own cap lives with the spec, whose parse refuses waits that fill it (scenario-spec.mts)
export { SCENARIO_TIMEOUT_MS };
/**
 * Wall-time cap of one screenshot (inside the scenario's own cap): a software renderer (SwiftShader) reads back every
 * pixel, seconds a capture for a 3D game, and under the game's own frame load that can cross the 10 s call cap, where an agent
 * would delete screenshots from scenarios to get the gate green.
 */
export const SCREENSHOT_TIMEOUT_MS = 30_000;
/**
 * One throwaway screenshot right after the page is ready, while the scene is still light: a fresh headless page's first
 * capture carries a one-off readback set-up cost that would stack on whatever frame it lands on. (It does not hide a
 * first-use shader compile: programs that were never warmed stall the frame that first draws them,
 * which no screenshot can hide: the GL probe's program log and pixelriver perf hitch name such
 * compiles.) Errors are ignored: the scenario's own shots report a real problem.
 */
export async function warmCapture(page: Pick<Page, 'screenshot'>, timeoutMs = 5000) {
  try {
    await withTimeout(page.screenshot({ type: 'jpeg', quality: 10 }), timeoutMs, 'warm-up screenshot');
    return true;
  } catch {
    return false;
  }
}
/**
 * In a kit capture run, right before each screenshot: put every running finite CSS transition and animation (and Web
 * Animations the page started) at a fixed point, so a wall-time UI effect never lands at a random phase in a kit-stepped
 * frame (a HUD's 0.25 s red hurt fade on the health panel, caught red in one capture and not in the next of
 * the same build). A transition is finished: its end is the element's resting style. Keyframes that end hidden (the
 * enter-hold-exit banner, callout or score pop whose last keyframe is opacity 0, kept by `forwards`: a
 * PERFECT! callout) are put in the middle of their last fully visible stretch, where the effect shows, and keep running;
 * other keyframes are finished. Infinite animations, ones that run in another direction, and paused ones are left as
 * they are. The number set; 0 when the page cannot say. Never throws.
 */
export async function finishAnimations(page: Page, timeoutMs = 2000) {
  const p = page.evaluate(finishInPage);
  try {
    return (await withTimeout(p, Math.max(1, timeoutMs), 'finishing CSS animations')) ?? 0;
  } catch {
    return 0;
  }
}
/** A keyframe as finishAnimations reads it (getKeyframes() gives them). */
type Keyframe = { computedOffset?: unknown; offset?: unknown; opacity?: unknown; visibility?: unknown };
/**
 * In the page: finishAnimations' work, the number it set. Self-contained; its helpers are defaulted parameters the page
 * never passes, so their types live here (the text ships): `opacityOf`, the opacity of a keyframe that sets it
 * (visibility: hidden counts as 0, visible as 1), else null; `visibleOffset`, for keyframes that end hidden, the middle
 * of their last stretch at full opacity (an offset 0-1), else null.
 */
type FinishInPage = (arg?: unknown, opacityOf?: (k: Keyframe) => number | null, visibleOffset?: (frames: Keyframe[]) => number | null) => number;
const finishInPage: FinishInPage = (
  _,
  opacityOf = (k) => {
    if (k.opacity !== undefined && k.opacity !== null && k.opacity !== '') return Number(k.opacity);
    if (k.visibility === 'hidden') return 0;
    if (k.visibility === 'visible') return 1;
    return null;
  },
  visibleOffset = (frames) => {
    if (!frames.length) return null;
    // the keyframes that set an opacity, as [offset, opacity]
    const pts = frames.flatMap((k, i) => {
      const o = opacityOf(k);
      return o !== null && Number.isFinite(o) ? [[typeof k.computedOffset === 'number' && Number.isFinite(k.computedOffset) ? k.computedOffset : typeof k.offset === 'number' && Number.isFinite(k.offset) ? k.offset : i / Math.max(1, frames.length - 1), o]] : [];
    });
    if (!pts.length || pts[pts.length - 1][1] > 0.05 || pts[pts.length - 1][0] < 1) return null;
    if (pts[0][0] > 0) pts.unshift([0, 1]); // no opacity at the start: the element's own (visible)
    const top = Math.max(...pts.map((x) => x[1]));
    if (top <= 0.05) return null;
    let end = -1;
    for (let i = pts.length - 1; i >= 0; i--) if (pts[i][1] >= top - 0.01) {
      end = i;
      break;
    }
    let start = end;
    while (start > 0 && pts[start - 1][1] >= top - 0.01) start -= 1;
    return (pts[start][0] + pts[end][0]) / 2;
  },
) => {
  if (typeof document === 'undefined' || typeof document.getAnimations !== 'function') return 0;
  let n = 0;
  for (const a of document.getAnimations()) {
    try {
      if (a.playState !== 'running') continue;
      const eff = a.effect;
      const t = eff && typeof eff.getComputedTiming === 'function' ? eff.getComputedTiming() : null;
      if (t && !Number.isFinite(t.endTime)) continue;
      const transition = ('transitionProperty' in a && typeof a.transitionProperty === 'string') || (typeof CSSTransition === 'function' && a instanceof CSSTransition);
      if (!transition && eff && 'getKeyframes' in eff && typeof eff.getKeyframes === 'function') {
        const at = visibleOffset(eff.getKeyframes());
        if (at !== null) {
          const tm = typeof eff.getTiming === 'function' ? eff.getTiming() : null;
          const dur = Number(tm?.duration);
          const iters = Number.isFinite(Number(tm?.iterations)) ? Math.max(1, Number(tm?.iterations)) : 1;
          if (!Number.isFinite(dur) || (tm?.direction && tm.direction !== 'normal')) continue;
          a.currentTime = Math.round((Number(tm?.delay) || 0) + (Math.ceil(iters) - 1) * dur + at * dur);
          n += 1;
          continue;
        }
      }
      a.finish();
      n += 1;
    } catch (e) {}
  }
  return n;
};
/** How often an "until" step reads the page while it waits. */
const UNTIL_POLL_MS = 100;
/** Wall-time cap of one tick, watch or keys step in a script (scenarios have their own 60 s cap). */
export const STEP_TIMEOUT_MS = 120_000;
/** The steps a run with `inputSettleMs` (the GPU check's retake) waits before: input on the page and checks of it. */
export const SETTLED_STEPS = Object.freeze(['click', 'tap', 'drag', 'pointer', 'pad', 'keys', 'blur', 'expect', 'state']);

/**
 * The GPU check's retake: how long to wait before a point of the run (a screenshot, an input or check step, a
 * scenario's final expectations) so it comes no sooner than the reference run reached it. `ctx.paceTo` holds the
 * reference run's wall time to each step (`steps[i]`: ms after its page was ready, kit-driver's `at`) and to its final
 * expectations (`end`); `ctx.started` is when this run's page was ready and `ctx.stepStarts` when each of its steps
 * began. The point comes no sooner after the page's ready moment, nor after any earlier step's start, than it did in
 * the reference: a wall-time effect runs from whichever of them set it off (a boot fade from the load, a fade from an
 * inject, a card from a click), and a retake slow somewhere before it (a browser that takes seconds longer to open a
 * page or to take its first screenshot: a GPU process starting, a busy machine) would otherwise reach the point that
 * much sooner after it, its looks ending before a fade did. The wait reaches the latest of those times + `extraMs`,
 * and `floorMs` of this run's wall time after its page was ready; a point the reference has no time for waits
 * `floorMs` from now (the retake before pacing). A retake counts in its page's held time (`ctx.pageTime`), as its
 * `started` and `stepStarts` do.
 */
export function paceWaitMs(ctx: { paceTo?: Pace | null; started?: number; stepIndex?: number; stepStarts?: Record<string, number>; pageTime?: PageTime | null }, floorMs: number, { point = ctx.stepIndex, extraMs = 0 }: { point?: number | 'end'; extraMs?: number } = {}) {
  const ref = ctx.paceTo?.steps ?? {};
  const target = point === 'end' ? ctx.paceTo?.end : ref[String(point)];
  if (!finite(target) || !finite(ctx.started)) return floorMs;
  let due = ctx.started + target;
  for (const [i, began] of Object.entries(ctx.stepStarts ?? {})) {
    const at = ref[i];
    if (finite(at) && finite(began) && at <= target) due = Math.max(due, began + (target - at));
  }
  return Math.max(0, Math.round(Math.max(due + extraMs, ctx.started + floorMs) - nowOf(ctx)));
}

/** A GPU retake's held page time (RunCtx `pageTime`): the page's wall time it was first held at, and the ms of it since. */
type PageTime = { ms: number; heldAt: number };

/** Now, on the clock a run's `started` and `stepStarts` count on: its held page time (a GPU retake), else the machine's. */
const nowOf = (ctx: { pageTime?: PageTime | null }) => (ctx.pageTime ? ctx.pageTime.ms : Date.now());

/**
 * How far ahead of the page's own time a GPU retake asks its page's clock to stop (holdPageTime). Playwright stops it
 * at a moment of the page's wall time and refuses one the page's clock has already passed, which a busy machine slow
 * to deliver the call makes it do; it stops the clock before it refuses, so the hold then asks again, the same lead
 * ahead of the time the clock stopped at, and that moment cannot pass.
 */
export const HOLD_LEAD_MS = 250;

/** One animation frame of a GPU retake's held page time (passTime moves its clock in whole ms; a frame comes every 16). */
export const PAGE_FRAME_MS = 17;

/**
 * The most page time one move of a GPU retake's held clock runs (passTime splits a longer one): each move is one page
 * call with its own time cap, so a long wait of a heavy game runs as several calls, as a long tick does.
 */
const PASS_CHUNK_MS = 1000;

/**
 * What a GPU retake's call that ran out of time on held page time adds to its error. Its page's time moves only as the
 * run moves it, so a page that waits for its own clock inside one call never sees it move; the retake then gives no
 * verdict (gpu-check.mts reads the phrase as the machine's), never a blank frame or a failure of the game.
 */
const HELD_TIME_NOTE = 'the GPU retake holds the page\'s time (it moves only as the run moves it), so a page that waits for its own clock inside one call (a loop on performance.now() or Date.now()) never returns: this retake gives no verdict';

/** Why a GPU retake cannot hold its page's time: the resolved Playwright has no page clock. */
export const NO_PAGE_CLOCK = 'the GPU check\'s retake holds the page\'s time with Playwright\'s page clock (page.clock, Playwright 1.45 or newer), and the Playwright this game resolves has none: update it (in the game folder run: npm i -D playwright@latest, then pixelriver playtest install-browser), and the frames are compared on the next run';

/** The page's wall time (Date.now() on its own clock: Playwright's page clock when it is installed). Self-contained. */
const pageWallInPage: () => number = () => Date.now();

/**
 * Hold a GPU retake's page time (Playwright's page clock, installed before the page loaded: openKitPage `pageClock`):
 * from here its timers, animation frames and clock reads (setTimeout, setInterval, requestAnimationFrame, Date,
 * performance.now) stand still while the run works the page, and move only by passTime. Called right before the run's
 * first step, so nothing a step sets off is on the clock yet, and again after a reload or goto (afterNavigation). The
 * clock stops a lead ahead of the page's own wall time, never the machine's: a page held before runs behind the
 * machine, and a stop at the machine's time would jump its clock by that lag, firing every timer due in it. The page's
 * wall time it stopped at is returned.
 */
export async function holdPageTime(page: Pick<Page, 'clock' | 'evaluate'>, timeLeft: () => number) {
  const cap = () => Math.max(1, Math.min(CALL_TIMEOUT_MS, timeLeft()));
  for (let ask = 1; ; ask++) {
    const at = (await withTimeout(page.evaluate(pageWallInPage), cap(), 'reading the page\'s time')) + HOLD_LEAD_MS;
    try {
      await withTimeout(page.clock.pauseAt(at), cap(), 'holding the page\'s time');
      return at;
    } catch (err) {
      // the page's clock passed that moment before the call reached it (Playwright: "Cannot fast-forward to the past").
      // Playwright stopped the clock before it refused, so the time read again stands still and the next ask lands
      if (!/fast-forward to the past/i.test(errorText(err))) throw err;
      // a clock still running after it refused (no Playwright's): the machine's, never the game's
      if (ask >= 2) throw new KitTimeout(`holding the page's time timed out: its clock ran on past the moment asked for (${HOLD_LEAD_MS} ms ahead of it), also after it refused the first`);
    }
  }
}

/**
 * Let `ms` of the page's wall time pass. A GPU retake (`ctx.pageTime`) moves its held page clock on by exactly that
 * much (Playwright's clock.runFor: the timers and animation frames that come due run, in order), however long the
 * machine takes over it, PASS_CHUNK_MS at a time, each move capped as a kit call is (a move that runs out of time says
 * why: HELD_TIME_NOTE); with `real`, the machine's time passes too (a script's wait or an until's poll: loads run on the
 * network and decoders, not on the page's timers). Any other run sleeps.
 */
async function passTime(ctx: RunCtx, ms: number, { real = false }: { real?: boolean } = {}) {
  const n = Math.max(0, Math.round(ms));
  if (!n) return;
  const held = ctx.pageTime;
  if (!held) {
    await wallSleep(ctx, n);
    return;
  }
  for (let left = n; left > 0; ) {
    const step = Math.min(left, PASS_CHUNK_MS);
    const cap = Math.max(1, Math.min(CALL_TIMEOUT_MS, ctx.timeLeft ? ctx.timeLeft() : CALL_TIMEOUT_MS));
    try {
      await withTimeout(ctx.page.clock.runFor(step), cap, `moving the page's held time on by ${step} ms`);
    } catch (err) {
      if (err instanceof KitTimeout) throw new KitTimeout(`${err.message}: ${HELD_TIME_NOTE}`);
      throw err;
    }
    held.ms += step;
    left -= step;
  }
  if (real) await wallSleep(ctx, n);
}

/**
 * Before a GPU retake's reload or goto: its page's time runs again, so the new document boots on running time (a held
 * one would run none of its timers before its kit is ready); afterNavigation holds it again.
 */
async function releasePageTime(ctx: RunCtx, cap: Cap) {
  if (ctx.pageTime) await withTimeout(ctx.page.clock.resume(), cap(), 'letting the page\'s time run for the load');
}

/**
 * A reference run's pace for a retake (paceWaitMs): each step's wall time after the run's page was ready (`at`, recorded
 * by runScenario and runScript) and the time its final expectations were read (after its last step); null without times.
 */
export function paceOf(res: { steps?: Array<{ i: number; at?: number; ms?: number }> } | null | undefined): { steps: Record<string, number>; end: number | null } | null {
  const timed = (res?.steps ?? []).filter((st): st is { i: number; at: number; ms?: number } => Number.isFinite(st?.at) && Number.isInteger(st?.i));
  if (!timed.length) return null;
  const lastStep = timed[timed.length - 1];
  return { steps: Object.fromEntries(timed.map((st) => [st.i, st.at])), end: finite(lastStep.ms) ? lastStep.at + lastStep.ms : null };
}

/** The longest single retake wait: what is left of a scenario's own cap, or 10 minutes in a script (no cap of its own). */
const paceCap = (ctx: RunCtx) => Math.max(1, ctx.timeLeft ? ctx.timeLeft() : 600_000);

/** The least time between two looks of a retaken frame (retakeLooks), and the most looks of one frame (the gap widens to fit). */
export const LOOK_GAP_MS = 250;
export const MAX_LOOKS = 40;

/**
 * The GPU check's retake of a frame that has a reference (`ctx.looks`: `has(k)`, and `judge(k, png)` -> 'fine', 'blank',
 * 'unsure' or null against the reference run's shot k). A kit-stepped frame that is really blank on the GPU is blank at
 * any wall time, while a DOM card, banner, toast, splash or fade on wall time is not, so the frame is looked at again
 * and again: from its own settle after the step before it to the later of `shotSettleMs` (RETAKE_SETTLE_MS) and the
 * reference run's own time there (paceWaitMs), every LOOK_GAP_MS or more, and the first fine look ends it. Inputs and
 * ticks run at GPU speed, so whatever showed a card (a click, a game event inside a tick) came sooner before the shot
 * than on SwiftShader, by up to SwiftShader's whole lag: the looks cover every delay from there up to SwiftShader's own
 * (review 3: one look at SwiftShader's pace came too late for a card shown 400 ms after a click for 2.5 s, and failed a
 * healthy game). The looks are spaced on the page's held time (`ctx.pageTime`), never the machine's: the steps before
 * the shot took none of it, and a look's screenshot and judge take none, so the looks see the page `gap` ms of its own
 * time apart from the shot's settle on, however slow the machine (on the machine's time, page calls of 0.85 s put the
 * first look 4.5 s after a click and the next ones 2.6 s apart, and a 2.5 s card a second after the click was in no
 * look). Kept: the fine look, else an uncertain one, else the last; `verdict` is the judge's on it; `covered`: the looks
 * reached the window's end or a fine look (false: the run's time cap cut them, so no "blank at every look").
 */
async function retakeLooks(ctx: RunCtx, judge: Looks, k: number, own: number, shotCap: Cap): Promise<{ buf: Buffer; verdict: string | null; looks: number; lookMs: number; readbackMs: number; covered: boolean }> {
  const clock = ctx.pageTime;
  if (!clock) throw new Error('the GPU check\'s retake looks on its page\'s held time: runScript and runScenario hold it (pageTime) when they get `looks`');
  const now = clock.ms;
  const from = now + own;
  const paced = ctx.paceTo ? paceWaitMs(ctx, 0, { extraMs: own }) : 0;
  const end = now + Math.max(own, ctx.shotSettleMs ?? 0, paced);
  const gap = Math.max(LOOK_GAP_MS, Math.ceil((end - from) / (MAX_LOOKS - 1)));
  let at = from;
  let keep: { buf: Buffer; verdict: string | null } | null = null;
  let looks = 0;
  let readbackMs = 0;
  let covered = false;
  for (;;) {
    if (at > clock.ms) await passTime(ctx, at - clock.ms);
    if (ctx.kit) await finishAnimations(ctx.page, Math.min(2000, shotCap()));
    const t0 = Date.now();
    const buf = await withTimeout(ctx.page.screenshot(), shotCap(), 'screenshot');
    readbackMs = Math.max(readbackMs, Date.now() - t0);
    looks += 1;
    let verdict: string | null = null;
    try {
      verdict = judge.judge(k, buf) ?? null;
    } catch {
      verdict = null;
    }
    if (verdict === 'fine' || verdict === null) {
      keep = { buf, verdict };
      covered = true;
      break;
    }
    // an uncertain look stands over blank ones (the frame is then not compared, never failed); else the latest
    if (verdict === 'unsure' || keep?.verdict !== 'unsure') keep = { buf, verdict };
    if (at >= end) {
      covered = true;
      break;
    }
    if (ctx.timeLeft && ctx.timeLeft() < 3000) break;
    at = Math.min(end, at + gap);
  }
  return { buf: keep.buf, verdict: keep.verdict, looks, lookMs: clock.ms - from, readbackMs, covered };
}
/** Where playtest-mode builds go: one folder per build-input hash inside it (see build-cache.mts). */
export const PREVIEW_DIR = PREVIEW_BUILD_DIR;
/** A frame of game time at 60 steps per second, for steps that run on wall time without the kit (--prod). */
const FRAME_MS = 1000 / 60;
/** Frames of the first call of a split tick or watch; later calls are sized to take about CHUNK_TARGET_MS. */
const FIRST_CHUNK = 600;
const CHUNK_TARGET_MS = 1000;
const PROD_SETTLE_MS = 500;
/** The wait before the one retry of a page load whose connection was refused (a dev server restarting or gone). */
export const REFUSED_RETRY_MS = 2_000;
/** A refused connection, as Chromium, Firefox and Node word it. */
const REFUSED = /ERR_CONNECTION_REFUSED|NS_ERROR_CONNECTION_REFUSED|ECONNREFUSED/;
/** What a run the dev server reloaded under it says to do instead (the reload errors end on it). */
export const RELOAD_FIX = 'while others edit the source, run on a frozen build: add --preview (a vite build snapshot; no type check needed)';
/** A screenshot step that timed out (withTimeout's "screenshot timed out after 30 s", or Playwright's own time-out). */
const SHOT_STALLED = /screenshot timed out|Timeout \d+ ?ms exceeded/i;
/**
 * A step the page ran out of time on: a page call or capture (withTimeout's and KitTimeout's "… timed out after 10 s",
 * Playwright's own time-out). Never an `until` that was not reached or a tick that ran out of its time: the game's.
 */
const PAGE_TIMED_OUT = /\btimed out after \d|Timeout \d+ ?ms exceeded/i;
/** A scenario that ended because time ran out: its cap, a call's, a screenshot's, a wait's. */
const RAN_OUT = /\btimed out\b|scenario exceeded|s cap per call|Timeout \d+ ?ms exceeded/i;
/** The same, or a tick, a watch or a held key whose frames ran past a call's time (chunked). */
const PAGE_OUT_OF_TIME = /\btimed out after \d|Timeout \d+ ?ms exceeded|ran past the [\d.]+ s cap per call/i;
/** A kit call or step that died with its document (the page loaded again under it). */
const DIED_WITH_PAGE = /context was destroyed|reloaded or closed during|disappeared during/i;
/** How long a run waits for a load that has started (or killed a kit call) to commit before it reads the document. */
const LOAD_SETTLE_MS = 3000;
/** Wall-time cap of the animation frame a pointer press waits for (paintFirst); a page that paints none goes on after it. */
export const POINTER_FRAME_WAIT_MS = 5000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/**
 * A step's wait in Node (wall time): it ends early, throwing, when the run's --max-seconds limit aborts `ctx.signal`
 * (RunCtx), so a step the limit cuts ends there and nothing of it outlives the run. Without a signal, a plain sleep.
 */
const wallSleep = (ctx: { signal?: AbortSignal | null }, ms: number) => delay(ms, undefined, { signal: ctx.signal ?? undefined });
const originOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
};

/**
 * A target that serves files as they are (a playtest-mode preview build, the production build, a static folder): no
 * dev server reloads its pages, so a page that loads again under a run did so by itself.
 * @param target resolveKitTarget's answer
 */
export const servesFiles = (target: { kind?: string } | null | undefined) => target?.kind !== undefined && ['preview-build', 'production-build', 'static'].includes(target.kind);

/**
 * The run could not start or the kit is not there: a scenario that hits this is skipped, never passed.
 * `category`: 'game' (the game's page failed to load, answered an HTTP error, or has no usable kit:
 * fix the game) unless created as 'environment' (the machine: fix it, may be committed over).
 * `ranOut`: the wait ended on its time with no answer (no kit yet, a kit not ready yet, a page load past its time),
 * not on what the page said; when the scenario's own time bounded that wait, the scenario ran out of time (runScenario).
 */
export class KitUnavailable extends Error {
  category: string;
  ranOut: boolean;
  constructor(message: string, category = 'game', { ranOut = false }: { ranOut?: boolean } = {}) {
    super(message);
    this.category = category;
    this.ranOut = ranOut;
  }
}
export class KitTimeout extends Error {}

/**
 * A target problem that is the game's fault (its build fails, nothing to serve): a scenario skipped
 * for it is `[game]`, never `[environment]`. Only no browser, Playwright not resolvable, a port in use
 * or a dev server process that fails to start are the machine's.
 */
function gameFault(message: string) {
  return Object.assign(new CliError(message, 1), { category: 'game' });
}

/** A JSON file's value (unknown until read with `fields`), or null when it cannot be read or parsed. */
function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}
/** A package.json's dependencies and devDependencies together (none when there is no such file). */
const allDeps = (pkg: unknown) => ({ ...fields(fields(pkg).dependencies), ...fields(fields(pkg).devDependencies) });

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new KitTimeout(`${what} timed out after ${Math.round(ms / 100) / 10} s`)), Math.max(1, ms));
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Add the kit's URL flags: enable it (preview builds), seed it, start it paused. */
export function kitUrl(base: string, { seed = 1, paused = true }: { seed?: number; paused?: boolean } = {}) {
  const u = new URL(base);
  u.searchParams.set('playtest', '1');
  u.searchParams.set('playtest-seed', String(seed));
  if (paused) u.searchParams.set('playtest-paused', '1');
  return u.href;
}

function projectPort(root: string) {
  const p = fields(readJson(path.join(root, PROJECT_FILE))).port;
  return typeof p === 'number' && Number.isInteger(p) && p > 0 && p < 65536 ? p : null;
}

/**
 * Do arguments npm passes on to a package.json dev script (`--port N --strictPort`) reach Vite itself? They land on
 * the script's last command, so that command (after `&&` or `;`, as in `tsc && vite`) must be `vite`, optionally
 * after env assignments, cross-env, npx, pnpm (exec), yarn or bunx. A wrapper (`concurrently "vite" …`), a pipe, a
 * redirect or a background `&` is not: the arguments would go to the wrapper or to another command.
 */
export function isPlainViteScript(script: unknown) {
  const s = String(script ?? '').trim();
  if (/[|<>`]|\$\(/.test(s) || /&/.test(s.replace(/&&/g, ''))) return false;
  const commands = s.split(/&&|;/);
  const last = commands[commands.length - 1].trim();
  // a quote left open: the command sits inside a wrapper's argument
  if ((last.match(/["']/g) ?? []).length % 2) return false;
  return /^(?:cross-env\s+)?(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)*(?:(?:npx|bunx|yarn|pnpm(?:\s+exec)?)\s+)?vite(?:\s|$)/.test(last);
}

/** Does this folder build with Vite (a vite dependency or a vite.config.*)? */
export function isViteProject(root: string) {
  const deps = allDeps(readJson(path.join(root, 'package.json')));
  return Boolean(deps.vite) || ['js', 'mjs', 'cjs', 'ts', 'mts', 'cts'].some((e) => existsSync(path.join(root, `vite.config.${e}`)));
}

/**
 * A playtest-mode build (`vite build --mode playtest`) served statically from its own folder,
 * .pixelriver/preview-build/<inputs hash>/: parallel runs never empty each other's build, and `reuseBuild` serves an
 * existing build of unchanged inputs without building, unless a later build of the same inputs (a run without
 * `reuseBuild`, a forced `pixelriver play` build) differed from it (build-cache.mts marks it outdated; the notes then
 * say so). `stopAt` (a run's --max-seconds limit): the wait for another run's build lock and the build get no more than
 * the time left.
 */
export async function servePreviewBuild({ root, env = process.env, reuseBuild = false, buildTimeoutMs = 300_000, stopAt = null }: { root: string; env?: Record<string, string | undefined>; reuseBuild?: boolean; buildTimeoutMs?: number; stopAt?: number | null }) {
  // the build runs the game's own Vite: one that is not installed is never fetched in its place
  const pkg = readJson(path.join(root, 'package.json'));
  if (Object.keys(allDeps(pkg)).length && !existsSync(path.join(root, 'node_modules'))) {
    throw gameFault(`${root} has dependencies but no node_modules, so the playtest-mode build cannot run: run "npm install" there first`);
  }
  const vite = viteCommand(root, env);
  const snap = await snapshotBuild({
    dir: root,
    parent: PREVIEW_DIR,
    kind: 'preview',
    reuse: reuseBuild,
    ...(stopAt === null ? {} : { lockTimeoutMs: untilStop(BUILD_LOCK_WAIT_MS, stopAt) }),
    make: async (tmp) => {
      const r = await runProcess({ cmd: vite.cmd, args: [...vite.args, 'build', '--mode', 'playtest', '--outDir', tmp, '--emptyOutDir'], cwd: root, env: scriptRunEnv(env), timeoutMs: untilStop(buildTimeoutMs, stopAt) });
      if (r.code !== 0 || r.timedOut) {
        const tail = `${r.stderr || r.stdout}`.trim().slice(-800);
        throw gameFault(`The playtest-mode build failed (${vite.label} build --mode playtest, exit ${r.code}${r.timedOut ? ', timed out' : ''}):\n${tail}`);
      }
      return { label: vite.label };
    },
  }).catch((err: unknown) => {
    if (err instanceof CliError) throw err;
    throw gameFault(errorText(err));
  });
  const srv = await startStaticServer(snap.servedDir).catch((err: unknown) => {
    snap.release();
    throw err;
  });
  const rel = path.relative(root, snap.servedDir).split(path.sep).join('/');
  const notes = [`Preview build (vite build --mode playtest) served from ${rel}; the kit installs only with ?playtest=1 (added for you).`];
  const extra = buildNote(snap, 'preview build');
  if (extra) notes.push(extra);
  return {
    url: srv.url,
    servedDir: snap.servedDir,
    build: { key: snap.key, reused: snap.reused, servedDir: snap.servedDir, waitedMs: snap.waitedMs },
    notes,
    stop: async () => {
      await srv.close();
      snap.release();
    },
  };
}

/**
 * A dev server this run uses and did not start. It may stop under the run: the run that started it was killed, the
 * person closed it. Then this run starts one of its own in its place, once for all its pages, and goes on (replaceServer).
 */
type Borrowed = {
  port: number; start: () => ReturnType<typeof startDevServer>; notes: string[];
  /** This run's own server in its place: its start, and since when it is there. */
  own: { dev: ReturnType<typeof startDevServer>; since: number; reused: boolean } | null;
};
const borrowed = new Map<string, Borrowed>();

/** Keep a server this run did not start replaceable until the stop that is returned. `notes` hears of a replacement. */
function borrowServer(url: string, { port, start, stop, notes }: { port: number; start: Borrowed['start']; stop: () => Promise<void>; notes: string[] }): () => Promise<void> {
  const b: Borrowed = { port, start, notes, own: null };
  borrowed.set(originOf(url), b);
  return async () => {
    if (borrowed.get(originOf(url)) === b) borrowed.delete(originOf(url));
    await stop();
    await b.own?.dev.then((dev) => dev.stop(), () => {});
  };
}

/**
 * When the dev server at `url` is not this run's and has stopped, start one of this run's own in its place. True when one
 * stands there that came after `since` (ms): what ran since then ran without a server and is worth running again. False
 * while the server is there, and for any other server.
 */
export async function replaceServer(url: string, since: number): Promise<boolean> {
  const b = borrowed.get(originOf(url));
  if (!b) return false;
  const was = b.own;
  if (!was || was.reused) {
    if (await isPortOpen(b.port)) return was !== null && was.since >= since;
    // another page of this run may have seen it first
    if (b.own === was) {
      const own: NonNullable<Borrowed['own']> = { dev: b.start(), since: Infinity, reused: false };
      b.own = own;
      own.dev.then((dev) => {
        Object.assign(own, { since: Date.now(), reused: dev.reused === true });
        b.notes.push(`The dev server this run was using on port ${b.port} stopped: it went on with ${dev.reused ? "another run's" : 'one of its own'}.`, ...dev.notes);
      }, () => {});
    }
  }
  try {
    await b.own!.dev;
  } catch (err) {
    throw new KitUnavailable(`the dev server this run was using stopped, and one of its own did not start: ${errorText(err).split('\n')[0]}`, 'environment');
  }
  return b.own!.since >= since;
}

/** Does the page come from a server of this machine that is gone? */
async function serverGone(page: Pick<Page, 'url'>): Promise<boolean> {
  try {
    const { hostname, port } = new URL(page.url());
    return ['localhost', '127.0.0.1', '[::1]'].includes(hostname) && Number(port) > 0 && !(await isPortOpen(Number(port)));
  } catch {
    return false; // a page with no address of its own
  }
}

/** What resolveKitTarget takes to find where the game runs (checkKitTarget takes the same). */
export type KitTargetOptions = {
  dir?: string | null; url?: string | null; cmd?: string | null; port?: number | null; preview?: boolean; prod?: boolean; projectRoot?: string | null;
};

/**
 * Where resolveKitTarget runs the game, as checkKitTarget finds it with nothing started: the --url as given, the
 * production build of `root`, a --cmd on its --port, the preview build of `root`, `root`'s dev script on `port`, or
 * `root` served as it is.
 */
export type KitTargetPlan =
  | { kind: 'url'; url: string }
  | { kind: 'prod'; root: string }
  | { kind: 'cmd'; root: string; cmd: string; port: number }
  | { kind: 'preview'; root: string }
  | { kind: 'dev'; root: string; devScript: string; port: number }
  | { kind: 'static'; root: string };

/**
 * Every refusal of resolveKitTarget that needs no served game, in its order, with its message and exit code; else where
 * it will run the game. It reads files only and starts nothing: a Babylon Lite game (not with `prod`, the production
 * build without the kit), a --url that is not http(s), a game folder that is not there, --cmd without --port,
 * dependencies without node_modules (for a preview build or a dev script), a dev script with no port known, a folder
 * with nothing to run. resolveKitTarget calls it first, so the rule lives here; a command that takes its turn at the
 * game's browser (browser-run.mts) calls it with resolveKitTarget's arguments before its wait, so such a target is
 * refused at once, never after up to 15 min (resolveKitTarget checks it again in the turn: files can change meanwhile).
 */
export function checkKitTarget(cwd: string, { dir = null, url = null, cmd = null, port = null, preview = false, prod = false, projectRoot = null }: KitTargetOptions = {}): KitTargetPlan {
  // A Babylon Lite game has no kit binding yet: say so before any server or page wait ("pixelriver kit add" refuses
  // it).
  const records = projectRoot ?? findProjectRoot(cwd);
  if (!prod && isBabylonLiteGame(records, dir ? path.resolve(cwd, dir) : records)) throw new KitUnavailable(BABYLON_LITE_NA, 'game');
  if (url) {
    if (!/^https?:\/\//i.test(url)) throw new CliError(`--url must be an http(s) URL (got ${url})`, 2);
    return { kind: 'url', url };
  }
  const root = dir ? path.resolve(cwd, dir) : findProjectRoot(cwd);
  if (!existsSync(root)) throw new CliError(`Game folder not found: ${root}`, 1);
  if (prod) return { kind: 'prod', root };
  if (cmd) {
    if (!port) throw new CliError('--cmd needs --port N (the port the dev server listens on)', 2);
    return { kind: 'cmd', root, cmd, port };
  }
  const pkg = readJson(path.join(root, 'package.json'));
  const deps = allDeps(pkg);
  const devScript = fields(fields(pkg).scripts).dev;
  if (Object.keys(deps).length && !existsSync(path.join(root, 'node_modules')) && (preview || devScript)) {
    throw new CliError(`${root} has dependencies but no node_modules: run "npm install" there first`, 1);
  }
  if (preview) return { kind: 'preview', root };
  if (typeof devScript === 'string') {
    const p = port ?? projectPort(root) ?? projectPort(findProjectRoot(cwd)) ?? portFromViteConfig(root);
    if (!p) throw new CliError('No dev-server port known: pass --port N (or --url <url>, or --cmd "<dev cmd>" --port N). pixelriver/project.json has no "port" and vite.config sets none.', 2);
    return { kind: 'dev', root, devScript, port: p };
  }
  if (existsSync(path.join(root, 'index.html'))) return { kind: 'static', root };
  throw gameFault(`Nothing to run in ${root}: no package.json "dev" script and no index.html. Pass --url, or --cmd "<dev cmd>" --port N.`);
}

/**
 * Where the game runs. Default: the project's dev server on its port (reused when something already
 * listens there, else started with `npm run dev`); `--url`; `--cmd "<dev cmd>" --port N`;
 * `--preview` (a `vite build --mode playtest` build in .pixelriver/preview-build/<hash>/, served statically); or
 * `--prod` (the production build, as `pixelriver playtest .` makes it, served without the kit). `projectRoot`: where the
 * dev-server records go and are reaped (the staged gate serves its snapshot for the real project, so a server a killed
 * gate left is reaped from there); `devArgs`: more arguments for a Vite dev script (the snapshot's --config). What it
 * refuses before it builds or serves anything is checkKitTarget's. `stopAt` (a run's --max-seconds limit, playtest.mts
 * TimeLimit): the wait for another run's build lock, the build and the dev server's start get no more than the time left.
 */
export async function resolveKitTarget({ cwd, dir, url, cmd, port, preview = false, prod = false, reuseBuild = false, env = process.env, devTimeoutMs = 60_000, buildTimeoutMs = 300_000, projectRoot: recordsRoot = null, devArgs = [], stopAt = null }: KitTargetOptions & {
  cwd: string; reuseBuild?: boolean; env?: Record<string, string | undefined>; devTimeoutMs?: number; buildTimeoutMs?: number; devArgs?: string[]; stopAt?: number | null;
}): Promise<{ url: string; kind: string; notes: string[]; servedDir?: string | null; projectDir?: string; build?: object; degradedBuild?: boolean; stop: () => Promise<void> }> {
  const noop = async () => {};
  const notes: string[] = [];
  const plan = checkKitTarget(cwd, { dir, url, cmd, port, preview, prod, projectRoot: recordsRoot });
  if (plan.kind === 'url') return { url: plan.url, kind: prod ? 'url-production' : 'url', notes, stop: noop };
  const projectRoot = recordsRoot ?? findProjectRoot(cwd);
  const { root } = plan;
  if (plan.kind === 'prod') {
    let t: Awaited<ReturnType<typeof prepareTarget>>;
    try {
      // prepareTarget's options name a dev command, a port and an out dir: none for a production build here
      t = await prepareTarget({ target: root, cwd, build: true, reuseBuild, env, buildTimeoutMs, cmd: undefined, port: undefined, outDir: undefined, stopAt });
    } catch (err) {
      if (err instanceof CliError && err.code === 2) throw err;
      throw gameFault(errorText(err));
    }
    notes.push(`Production build (${t.buildRecipe}) served without the playtest kit: steps run on wall time, and kit steps (tick, act, inject, state, expect, watch, snapshot) are refused.`, ...t.notes);
    if (t.degradedBuild) notes.push('DEGRADED build: "npm run build" failed (type errors?) and the "vite build" fallback was served; fix the build before trusting this run.');
    return { url: t.url, kind: 'production-build', notes, servedDir: t.servedDir, projectDir: root, build: t.build, degradedBuild: t.degradedBuild, stop: t.stop };
  }
  /** The dev server `dev` as the target: one this run did not start is replaced when it stops under it (borrowServer). */
  const served = (port: number, dev: { stop: () => Promise<void>; reused?: boolean }, start: () => ReturnType<typeof startDevServer>) => {
    const at = `http://localhost:${port}/`;
    return { url: at, kind: dev.reused ? 'running-server' : 'dev-server', notes, projectDir: root, stop: dev.reused ? borrowServer(at, { port, start, stop: dev.stop, notes }) : dev.stop };
  };
  if (plan.kind === 'cmd') {
    const start = () => startDevServer({ cmd: plan.cmd, port: plan.port, cwd: root, env, timeoutMs: untilStop(devTimeoutMs, stopAt), projectRoot });
    const dev = await start();
    notes.push(...dev.notes);
    return served(plan.port, dev, start);
  }
  if (plan.kind === 'preview') {
    const p = await servePreviewBuild({ root, env, reuseBuild, buildTimeoutMs, stopAt });
    return { url: p.url, kind: 'preview-build', notes: p.notes, servedDir: p.servedDir, projectDir: root, build: p.build, stop: p.stop };
  }
  if (plan.kind === 'dev') {
    const p = plan.port;
    // a server a killed earlier run left on the port is stopped first, so it is never reused as if it were current
    notes.push(...(await reapDevServersAndWait(projectRoot)));
    const devCmd = isPlainViteScript(plan.devScript) ? `npm run dev -- --port ${p} --strictPort${devArgs.length ? ` ${devArgs.join(' ')}` : ''}` : 'npm run dev';
    const start = () => startDevServer({ cmd: devCmd, port: p, cwd: root, env, timeoutMs: untilStop(devTimeoutMs, stopAt), projectRoot });
    // the run that started it leaves it up while this run still uses it; one that is just stopping it is waited out
    const there = (await isPortOpen(p)) ? await joinDevServer(projectRoot, p) : null;
    if (there) {
      notes.push(reusedServerNote(projectRoot, p));
      return served(p, { reused: true, stop: () => leaveDevServer(projectRoot, p, there.user) }, start);
    }
    const dev = await start();
    notes.push(...dev.notes);
    return served(p, dev, start);
  }
  // the whole game folder, not a build of it: the server answers 127.0.0.1 only and refuses dot files and dot folders
  // (serve.mts), but any other user of this machine can ask it for the rest (source, notes, pixelriver/) until stop()
  const srv = await startStaticServer(root);
  notes.push(NO_KIT_STATIC_NOTE, SERVED_ROOT_NOTE);
  return { url: srv.url, kind: 'static', notes, servedDir: root, projectDir: root, stop: () => srv.close() };
}

/** The note of a run that served a folder with no dev script as it is: the kit is not there. */
export const NO_KIT_STATIC_NOTE = 'No package.json "dev" script: served the folder as-is. Without Vite the playtest kit never installs (such games take the "playtest kit: n/a" path).';
/** The note of a run that served the game folder itself (defined in playtest.mts; prepareTarget adds the same one). */
export { SERVED_ROOT_NOTE };

/** The process listening on a port: its pid, name and command line (each null when it cannot be read). */
type PortHolder = { pid: number; name: string | null; command: string | null } | null;

/**
 * What a run says when it reuses a server already on the game's port: one another pixelriver run started (its record in
 * .pixelriver/locks/); one this game's own folder runs (its command line names a file under the project root: the
 * host started it from the .claude/launch.json `pixelriver scaffold` wrote, or the user ran npm run dev), as a short
 * line; else a warning naming the process PixelRiver did not start. `holder` (serve.mts portHolder) and `commandOf` (a
 * pid's command line where the holder lookup gives none: macOS and Linux) are seams for tests.
 */
export function reusedServerNote(projectRoot: string, port: number, { holder = portHolder, commandOf = processCommand }: { holder?: (port: number) => PortHolder; commandOf?: (pid: number) => string | null } = {}) {
  const ours = devServerRecords(projectRoot).find((r) => r.port === port);
  if (ours) return `Reused the dev server another pixelriver run started on port ${port} (pid ${ours.pid}: ${ours.cmd}); it stays up while this run uses it.`;
  const h = holder(port);
  const command = h ? (h.command ?? commandOf(h.pid)) : null;
  if (h && command && runsFrom(command, projectRoot)) return `Using the dev server already running on port ${port} (pid ${h.pid}, from this game's folder).`;
  const held = h ? ` (held by pid ${h.pid}${h.name || command ? `: ${[h.name, command?.slice(0, 200)].filter(Boolean).join(', ')}` : ''})` : '';
  return `warning: reused the server already listening on port ${port}${held}, which PixelRiver did not start: if it is not this game's dev server (or it serves an old build), stop it or pass --url / --cmd.`;
}

/**
 * Does a command line name a file under `root` (the game's own node_modules/.bin/vite, its npm run dev)? Compared with
 * forward slashes and, on Windows and macOS, without case: the game's node_modules\.bin\\..\vite (a doubled backslash
 * and all) reads as under the game's folder. The root resolves by `platform`'s path rules, not the host's: a Windows
 * root read on Linux or macOS is still a Windows path.
 */
export function runsFrom(command: string, root: string, platform: string = process.platform): boolean {
  const norm = (s: string) => {
    const p = s.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
    return platform === 'win32' || platform === 'darwin' ? p.toLowerCase() : p;
  };
  const rules = platform === 'win32' ? path.win32 : path.posix;
  const base = norm(rules.resolve(root)).replace(/\/$/, '');
  return base.length > 3 && norm(command).includes(`${base}/`);
}

/** A process's command line outside Windows (`ps -o args= -p <pid>`), or null when it cannot be read. */
function processCommand(pid: number): string | null {
  if (process.platform === 'win32' || !Number.isInteger(pid) || pid <= 0) return null;
  const r = spawnSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8', shell: false, windowsHide: true, timeout: 5000 });
  const out = r.status === 0 ? String(r.stdout ?? '').trim() : '';
  return out ? out.slice(0, 2000) : null;
}

/**
 * The kit runs' WebGL launch. `dir` is the game folder `pw` was resolved for: a launch that finds no usable build then
 * says why (an install still running, a half-written build: playtest.mts launchError), not only "not installed".
 * `timeoutMs`: the launch's cap (a run's --max-seconds time left); left out, Playwright's own.
 */
export async function launchBrowser(pw: ResolvedPlaywright, dir: string | null = null, { timeoutMs }: { timeoutMs?: number } = {}) {
  return launchWebgl(pw.chromium, timeoutMs === undefined ? {} : { timeout: timeoutMs }, { pw, dir });
}

/**
 * The hot-reload freeze as an init script (hmr-freeze.mjs installHmrFreeze, called on the page's window): a kit run
 * keeps the code it loaded. Its text ships, so the function stays JavaScript, typed by hmr-freeze.d.mts.
 */
export const HMR_FREEZE_SCRIPT = `(${installHmrFreeze.toString()})(window);`;

/**
 * A GPU retake's page: its timer callbacks report what they throw as the page's uncaught error under Playwright's page
 * clock (kit-driver.page.mjs reportTimerErrors, called on the page's window), added right after the clock's install.
 */
export const TIMER_ERRORS_SCRIPT = `(${reportTimerErrors.toString()})(window);`;
export { reportTimerErrors };

/**
 * A fresh page (a fresh game) with error collection, at a size (default 1280x720). `audio` installs the audio probe.
 * A refused connection is tried once more after `refusedRetryMs`; refused again, it is an `environment` problem.
 * The GL probe (capture diagnostics) is always installed; `coverage` also records which scripts ran (see
 * startCoverage), as `coverage.take()`. `freezeHmr` (kit runs; never --prod) keeps the code the page loaded from the
 * page's start (installHmrFreeze; until the kit is ready a reload that names no file, a dependency re-optimize, goes
 * through). `loads` tracks the page's documents and the dev server's messages (trackLoads).
 * The three probe (three-probe.mts) samples every visible skinned rig at each render: `threeProbe: false` leaves it out,
 * for runs that time frames (pixelriver perf probe), where that sampling would be part of every frame measured.
 * `pageClock` (the GPU check's retake) installs Playwright's page clock before the page loads: it runs with the machine's
 * time until the run holds it (holdPageTime), so the page's timers are on a clock the run can stop. The page's timer
 * callbacks then run inside the clock, which keeps an error one throws from the page; TIMER_ERRORS_SCRIPT reports it
 * as the page's uncaught error, as without the clock. A Playwright with no page clock is refused (NO_PAGE_CLOCK, the
 * machine's), never run on the machine's time.
 */
export async function openKitPage(browser: Browser, url: string, { timeoutMs = 30_000, viewport = DEFAULT_VIEWPORT, audio = false, pad = false, refusedRetryMs = REFUSED_RETRY_MS, coverage = false, freezeHmr = true, initScripts = [], threeProbe = true, pageClock = false }: {
  timeoutMs?: number; viewport?: Viewport; audio?: boolean; pad?: boolean; refusedRetryMs?: number; coverage?: boolean; freezeHmr?: boolean; initScripts?: string[]; threeProbe?: boolean; pageClock?: boolean;
} = {}): Promise<{ context: BrowserContext; page: Page; loads: Loads; coverage?: Coverage } & ReturnType<typeof watchPage>> {
  const context = await browser.newContext(contextOptions(viewport));
  if (pageClock) {
    // Playwright 1.45 added the clock: an older one's context has none (its types are this checkout's Playwright's)
    const clock = fields(fields(context).clock);
    if (typeof clock.install !== 'function' || typeof clock.pauseAt !== 'function' || typeof clock.runFor !== 'function' || typeof clock.resume !== 'function') {
      await context.close().catch(() => {});
      throw new KitUnavailable(NO_PAGE_CLOCK, 'environment');
    }
    await context.clock.install();
    await context.addInitScript({ content: TIMER_ERRORS_SCRIPT });
  }
  await context.addInitScript({ content: TARGET_PROBE_SCRIPT });
  await context.addInitScript({ content: GL_PROBE_SCRIPT });
  if (threeProbe) await context.addInitScript({ content: THREE_PROBE_SCRIPT });
  for (const content of initScripts) await context.addInitScript({ content });
  if (freezeHmr) await context.addInitScript({ content: HMR_FREEZE_SCRIPT });
  if (audio) await context.addInitScript({ content: AUDIO_PROBE_SCRIPT });
  // the stub gamepad must be there before the game's first getGamepads() read: only for runs with a pad step
  if (pad) await context.addInitScript({ content: PAD_INIT_SCRIPT });
  const page = await context.newPage();
  const watch = watchPage(page, { maxErrors: 50, textLength: 300 });
  const loads = trackLoads(page);
  const cov = coverage ? await startCoverage(context, page) : null;
  const opened = Date.now();
  const deadline = opened + Math.max(1000, timeoutMs);
  const load = () => page.goto(url, { waitUntil: 'load', timeout: Math.max(1000, deadline - Date.now()) });
  try {
    let resp: Awaited<ReturnType<typeof load>> | undefined;
    try {
      resp = await load();
    } catch (err) {
      // A shared dev server restarting, or stopped by whoever started it: one this run did not start is replaced by its
      // own; else wait, try once more, and if it is still gone say so as the machine's fault, not the game's.
      if (!REFUSED.test(errorText(err))) throw err;
      if (!(await replaceServer(url, opened))) await sleep(refusedRetryMs);
      try {
        resp = await load();
      } catch (again) {
        if (!REFUSED.test(errorText(again))) throw again;
        throw new KitUnavailable(`the dev server stopped answering (connection refused at ${originOf(url)}, retried once after ${Math.round(refusedRetryMs / 10) / 100} s); restart it or run with --preview`, 'environment');
      }
    }
    if (resp && !resp.ok()) throw new KitUnavailable(`the page answered HTTP ${resp.status()} (${url})`, 'game');
  } catch (err) {
    // Playwright's TimeoutError: the load ran out of its time; a page that answers nothing now is stuck in its own code
    const ranOut = fields(err).name === 'TimeoutError';
    const stuck = ranOut && (await stopsAnswering(page));
    await context.close().catch(() => {});
    if (err instanceof KitUnavailable) throw err;
    throw new KitUnavailable(`the page did not load (${errorText(err).split('\n')[0]})${stuck ? `; it ${STUCK_START}: ${STUCK_WHY}` : ''}`, 'game', { ranOut });
  }
  return { context, page, loads, ...watch, ...(cov ? { coverage: cov } : {}) };
}

/**
 * A Vite dev-server message (a frame its HMR socket received), or null for anything else: `connected` (what marks a
 * socket as Vite's), `full-reload` with the file a save reloaded the page for (Vite 8's absolute `triggeredBy`, else an
 * .html `path`; null for a dependency re-optimize or a config change, path "*"), `update` and `prune` with their files,
 * `error` (a module that failed to transform: Vite's error overlay) with the file it names.
 */
export function viteMessage(payload: unknown): { type: 'connected' } | { type: 'full-reload'; file: string | null } | { type: 'update' | 'prune'; files: string[] } | { type: 'error'; file: string | null } | null {
  if (typeof payload !== 'string' || payload.length > 2_000_000 || !payload.startsWith('{')) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return null;
  }
  const m = fields(parsed);
  const strings = (list: unknown) => (Array.isArray(list) ? list.filter((p): p is string => typeof p === 'string').slice(0, 20) : []);
  switch (m.type) {
    case 'connected':
      return { type: 'connected' };
    case 'full-reload':
      return { type: 'full-reload', file: typeof m.triggeredBy === 'string' && m.triggeredBy ? m.triggeredBy : typeof m.path === 'string' && m.path !== '*' && m.path ? m.path : null };
    case 'update':
      return { type: 'update', files: strings((Array.isArray(m.updates) ? m.updates : []).map((u) => fields(u).path)) };
    case 'prune':
      return { type: 'prune', files: strings(m.paths) };
    case 'error': {
      const f = fields(m.err).id ?? fields(fields(m.err).loc).file;
      return { type: 'error', file: typeof f === 'string' && f ? f : null };
    }
    default:
      return null;
  }
}

/** A file a Vite message names, for a person: relative to the folder the run started in when inside it, `/` separators. */
function shownFile(file: unknown) {
  const f = String(file);
  if (path.isAbsolute(f)) {
    const rel = path.relative(process.cwd(), f);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel.split(path.sep).join('/');
  }
  return f.replace(/\\/g, '/').replace(/^\/(?![A-Za-z]:)/, '');
}

/**
 * What tells a run's own document from a new one, kept across the page's documents: main-frame commits (framenavigated,
 * which a hash, pushState or replaceState change fires too, so unexpectedLoad confirms with performance.timeOrigin),
 * main-frame navigation requests (a load that has started but not committed), and the Vite messages of its HMR sockets
 * and their closes, each with a sequence number (`seq`), the time (`t`) and the navigation requests seen by then
 * (`requests`). A socket is Vite's when its first frame is exactly Vite's greeting, `{"type":"connected"}`: a game's own
 * server that greets with `{"type":"connected","id":…}` and streams `{"type":"update",…}` state is never read as Vite
 * (its state would count as held hot reloads). `viteSockets` counts Vite's sockets seen (none: the server is not
 * Vite, so the run cannot tell its live reloads from the game's). The lists keep their last 200 entries.
 */
export function trackLoads(page: Page) {
  const t: { navigations: number; requests: number; seq: number; vite: LoggedVite[]; closes: Stamp[]; viteSockets: number } = { navigations: 0, requests: 0, seq: 0, vite: [], closes: [], viteSockets: 0 };
  const main = () => (typeof page.mainFrame === 'function' ? page.mainFrame() : undefined);
  // the next sequence number, with the navigation requests seen by now and the time
  const stamp = (): Stamp => ({ seq: ++t.seq, requests: t.requests, t: Date.now() });
  const keep = <T,>(list: T[], x: T) => {
    list.push(x);
    if (list.length > 200) list.shift();
  };
  try {
    page.on('framenavigated', (f) => {
      if (f === main()) t.navigations += 1;
    });
    page.on('request', (r) => {
      try {
        if (r.isNavigationRequest() && r.frame() === main()) t.requests += 1;
      } catch {
        // a service worker's request has no frame
      }
    });
    page.on('websocket', (ws) => {
      let first = true;
      let vite = false;
      ws.on('framereceived', ({ payload }) => {
        // decided on the first frame only: a game's own socket then costs one comparison per frame, never a parse
        if (first) {
          first = false;
          vite = typeof payload === 'string' && VITE_GREETING.test(payload);
          if (vite) t.viteSockets += 1;
          return;
        }
        if (!vite) return;
        const m = viteMessage(payload);
        if (m && m.type !== 'connected') keep(t.vite, { ...m, ...stamp() });
      });
      ws.on('close', () => {
        if (vite) keep(t.closes, stamp());
      });
    });
  } catch {
    // a page without events (a stand-in): nothing to track
  }
  return t;
}

/** Vite's greeting, the first frame of its HMR socket (`{ type: 'connected' }`, exactly). */
const VITE_GREETING = /^\{\s*"type"\s*:\s*"connected"\s*\}$/;
/**
 * A full-reload the page took in the second before the run marked its document: the freeze was not armed yet, and
 * Vite's client reloads 20 ms later (longer with a vite:beforeFullReload listener), after the mark.
 */
const RELOAD_LEAD_MS = 1000;
/** A message logged this soon after the mark of an armed page may still have reached it before it armed. */
const ARM_RACE_MS = 100;

/** The page's document: performance.timeOrigin, new for each document and kept by a hash or pushState change; null when unread. */
const documentId = (page: Page, ms: number) => withTimeout(Promise.resolve().then(() => page.evaluate(() => performance.timeOrigin)), Math.max(1, ms), 'reading the document').then((v) => (Number.isFinite(v) ? v : null), () => null);

/**
 * Whether the page has the hot-reload freeze (installHmrFreeze: `frozen`) and whether it is armed; both false when it
 * has none or cannot be read.
 */
const freezeState = (page: Page, ms: number) =>
  withTimeout(
    Promise.resolve().then(() =>
      page.evaluate(() => {
        const armed = window[Symbol.for('pixelriver.hmrArmed')];
        return typeof armed === 'function' ? { frozen: true, armed: Boolean(armed()) } : { frozen: false, armed: false };
      }),
    ),
    Math.max(1, ms),
    'reading the hot-reload freeze',
  ).then((v) => ({ frozen: v?.frozen === true, armed: v?.armed === true }), () => ({ frozen: false, armed: false }));

/** The document and its hot-reload freeze (freezeState); `{ id: null, frozen: false, armed: false }` when unread. */
const documentInfo = async (page: Page, ms: number) => {
  const id = await documentId(page, ms);
  return { id, ...(id === null ? { frozen: false, armed: false } : await freezeState(page, ms)) };
};

/**
 * The document the run expects from now on: after the first load, and after its own reload or goto steps (also when
 * such a step fails after its load: its own load is never one the run did not ask for). Never throws. Also the rig and
 * hold checks' page (probe-page.mts), once the kit is ready.
 */
export async function markDocument(ctx: DocCtx | null | undefined, ms = CALL_TIMEOUT_MS) {
  const loads = ctx?.loads;
  if (!ctx || !loads) return;
  const { id, frozen, armed } = await documentInfo(ctx.page, Math.min(ms, 5000));
  ctx.doc = { id, frozen, armed, t: Date.now(), navigations: loads.navigations, requests: loads.requests, seq: loads.seq };
  ctx.firstSeq ??= loads.seq;
}

/**
 * Why a new document came: the dev server (a full-reload message the page did not hold back, with or without the file,
 * or its HMR socket closing before the load's request: a restart) or the game itself. A full-reload logged after the
 * mark of an armed page was held (installHmrFreeze) and is never the cause (a held save is not blamed for the game's
 * own reload), nor is one that names a file on a page with the freeze (held from the page's start, booting or not); one
 * that names none (a dependency re-optimize) the document took in the second before its mark is. `staticBuild`: the target is
 * files served as they are (--preview, a static folder), with no live reload. Without a Vite socket on a live server,
 * the run cannot tell a live reload after a save (webpack, Parcel, esbuild) from the game's own, and says so.
 */
export function loadCause(loads: Loads, doc: DocMark, { staticBuild = false }: { staticBuild?: boolean } = {}): { by: 'dev-server' | 'game'; why: string; unsure?: true } {
  // a save's reload (it names its file) never reached a page with the freeze, armed or still booting
  const held = (m: LoggedVite) => (doc.frozen === true && m.type === 'full-reload' && m.file !== null) || (doc.armed && m.t > (doc.t ?? 0) + ARM_RACE_MS);
  const took = (m: LoggedVite) => !held(m) && (m.seq > doc.seq || (m.requests === doc.requests && m.t >= (doc.t ?? 0) - RELOAD_LEAD_MS));
  const reloads = loads.vite.filter((m): m is Extract<LoggedVite, { type: 'full-reload' }> => m.type === 'full-reload' && took(m));
  const file = reloads.map((m) => m.file).filter(Boolean).at(-1);
  if (reloads.length) return { by: 'dev-server', why: file ? `the dev server reloaded it after ${shownFile(file)} changed` : 'the dev server reloaded it: a dependency re-optimize or a config change' };
  if (loads.closes.some((c) => c.seq > doc.seq && c.requests === doc.requests)) return { by: 'dev-server', why: 'the dev server restarted: its hot-reload connection closed, then the page loaded again' };
  const own = 'location.reload() in the game, a crash handler, or a navigation the game made';
  if (staticBuild) return { by: 'game', why: `${own}: the build is served as files, so nothing else reloads it` };
  if (loads.viteSockets > 0) return { by: 'game', why: `${own}; the dev server sent no reload` };
  return { by: 'game', unsure: true, why: `${own}, or a live reload after a save by a dev server PixelRiver cannot read (no Vite connection was seen)` };
}

/**
 * A new document the run did not load itself (a dev-server reload or restart, location.reload() in the game, a crash
 * handler back to the title), found after a step or before the final reading: `{ by: 'dev-server'|'game', why, error }`
 * (`why`: the cause alone, for a caller's own line), else null. Free while the page has not navigated. A same-document change (hash, pushState) is no load, and a document
 * that cannot be read is never counted as one (checked again after the next step). A load that has started (a
 * navigation request) or killed a kit call (`waitMs`) gets up to LOAD_SETTLE_MS to commit first.
 */
export async function unexpectedLoad(ctx: DocCtx | null | undefined, { waitMs = 0, ms = CALL_TIMEOUT_MS }: { waitMs?: number; ms?: number } = {}): Promise<{ by: 'dev-server' | 'game'; why: string; unsure?: true; error: string } | null> {
  const loads = ctx?.loads;
  const doc = ctx?.doc;
  if (!ctx || !loads || !doc) return null;
  if (loads.navigations === doc.navigations && (waitMs > 0 || loads.requests !== doc.requests)) {
    const until = Date.now() + Math.max(waitMs, LOAD_SETTLE_MS);
    while (loads.navigations === doc.navigations && Date.now() < until) await sleep(50);
  }
  if (loads.navigations === doc.navigations) {
    // a navigation request that never committed (a 204, a cancelled load) is no new document
    doc.requests = loads.requests;
    return null;
  }
  const id = await documentId(ctx.page, Math.min(ms, 5000));
  if (id === null) return null;
  if (doc.id === null || id === doc.id) {
    Object.assign(doc, { id, navigations: loads.navigations, requests: loads.requests });
    return null;
  }
  const cause = loadCause(loads, doc, { staticBuild: ctx.staticBuild === true });
  const fresh = 'so the rest would run on a fresh game at its first screen';
  const error =
    cause.by === 'dev-server'
      ? `the page reloaded during or just before this step (${cause.why}), ${fresh}; ${RELOAD_FIX}`
      : cause.unsure
        ? `the page reloaded by itself during or just before this step (${cause.why}), ${fresh}: find what reloads it; if a save did, run on a frozen build: add --preview`
        : `the page reloaded by itself during or just before this step (${cause.why}), ${fresh}: find what reloads it`;
  return { by: cause.by, why: cause.why, ...(cause.unsure ? { unsure: true } : {}), error };
}

/**
 * Under --prod: the URL of the new document a step led to (the game's own navigation, or its own reload), else null;
 * the run goes on there. A hash or pushState change is no new document. Never throws.
 */
async function prodNavigation(ctx: RunCtx) {
  const loads = ctx?.loads;
  const doc = ctx?.doc;
  if (!loads || !doc || loads.navigations === doc.navigations) return null;
  const id = await documentId(ctx.page, 5000);
  Object.assign(doc, { navigations: loads.navigations, requests: loads.requests });
  if (id === null || id === doc.id) return null;
  doc.id = id;
  try {
    return ctx.page.url();
  } catch {
    return 'a new page';
  }
}

/**
 * The hot-reload messages the run's pages held back (installHmrFreeze) since its first document was marked: how many,
 * the files they name, and how many were compile errors (Vite's overlay kept off the page), or null when there were
 * none. The run tested the code it loaded, not those edits.
 */
function heldReloads(ctx: RunCtx | null) {
  const loads = ctx?.loads;
  const first = ctx?.firstSeq;
  if (!loads || typeof first !== 'number' || !Number.isInteger(first)) return null;
  const held = loads.vite.filter((m) => m.seq > first);
  if (!held.length) return null;
  const files = [...new Set(held.flatMap((m) => (m.type === 'full-reload' || m.type === 'error' ? [m.file] : m.files)).filter(Boolean).map(shownFile))];
  const errors = held.filter((m) => m.type === 'error').length;
  return { messages: held.length, files: files.slice(0, 10), ...(errors ? { errors } : {}) };
}

/**
 * Which of the page's scripts ran and which files it fetched, for `pixelriver scenario run --changed`. Chromium's
 * function-level precise coverage (no call counts, no block detail: the cheapest mode) starts before the page loads; a
 * dev server serves each source module at its own URL, so a script URL names a source file. `take()` answers
 * `{ scripts: [{ url, functions, ran, ranNames, repeated }], requests: [url] }`: `functions` the script's own functions
 * besides its top level, `ran` how many of them executed, `ranNames` which (coverageScripts). null when the browser has
 * no CDP (not Chromium) or coverage could not start.
 */
async function startCoverage(context: BrowserContext, page: Page): Promise<Coverage> {
  const requests = new Set<string>();
  page.on('request', (r) => {
    if (requests.size < 5000) requests.add(r.url());
  });
  let cdp: CDPSession | null = null;
  try {
    cdp = await context.newCDPSession(page);
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.startPreciseCoverage', { callCount: false, detailed: false });
  } catch {
    cdp = null;
  }
  return {
    take: async () => {
      if (!cdp) return null;
      const r = await withTimeout(cdp.send('Profiler.takePreciseCoverage'), 5000, 'coverage');
      return { scripts: coverageScripts(r?.result ?? []), requests: [...requests] };
    },
  };
}

/** More named functions that ran in one script than this, and the script keeps no names (its file goes to file level). */
const RAN_NAMES_CAP = 2000;

/**
 * Each http(s) script of a precise coverage result (Profiler.takePreciseCoverage) as the runs record reads it: its own
 * functions (functions[0] is its top level, which always runs when it loads), how many ran, and `ranNames`, the names
 * V8 reports for those that ran (empty names left out). A name V8's list holds more than once is numbered as the
 * source scanner keys it (`update`, `update#2`, in V8's order, which is source order) and `repeated` says how many
 * of that name the list holds, so the record can tell which one ran (scenario-runs.mts touchedShapes). A script
 * with more than RAN_NAMES_CAP names to keep has no `ranNames`: a cut list would read as functions that never ran.
 */
export function coverageScripts(result: ReadonlyArray<{ url: string; functions?: ReadonlyArray<{ functionName: string; ranges?: ReadonlyArray<{ count: number }> }> }>): CoverageRecord['scripts'] {
  const scripts: CoverageRecord['scripts'] = [];
  for (const sc of result) {
    if (!sc.url || !/^https?:/i.test(sc.url)) continue;
    const own = (sc.functions ?? []).slice(1);
    const seen = new Map<string, number>();
    const ranNames: string[] = [];
    let ran = 0;
    for (const f of own) {
      const ranNow = (f.ranges?.[0]?.count ?? 0) > 0;
      if (ranNow) ran++;
      if (!f.functionName) continue;
      const nth = (seen.get(f.functionName) ?? 0) + 1;
      seen.set(f.functionName, nth);
      if (ranNow) ranNames.push(nth === 1 ? f.functionName : `${f.functionName}#${nth}`);
    }
    const repeated = [...seen].filter(([, n]) => n > 1);
    const named = ranNames.length <= RAN_NAMES_CAP && repeated.length <= RAN_NAMES_CAP;
    scripts.push({ url: sc.url, functions: own.length, ran, ...(named ? { ranNames } : {}), ...(named && repeated.length ? { repeated: Object.fromEntries(repeated) } : {}) });
  }
  return scripts;
}
/**
 * What a coverage run took (startCoverage): each http(s) script with its own functions, how many ran and which by name
 * (coverageScripts), and the URLs fetched.
 */
type CoverageRecord = { scripts: Array<{ url: string; functions: number; ran: number; ranNames?: string[]; repeated?: Record<string, number> }>; requests: string[] };
type Coverage = { take: () => Promise<CoverageRecord | null> };

/** A script module's path (what Vite serves the game's code as). */
const MODULE_PATH = /\.(?:[cm]?[jt]sx?|vue|svelte)$/i;

/**
 * The game's own script modules that failed to load (a page watch's failedRequests): HTTP 500 (Vite: a syntax error,
 * an import it cannot resolve) or 404 (a missing file), never a package's (node_modules, Vite's own /@…/ paths).
 * [{ path, status }] with the URL's path, without its leading slash.
 */
export function moduleLoadFailures(failed: Array<{ url?: string; status?: number }> | undefined) {
  const out: ModuleFailure[] = [];
  for (const f of Array.isArray(failed) ? failed : []) {
    if (f?.status !== 500 && f?.status !== 404) continue;
    let p = '';
    try {
      p = decodeURIComponent(new URL(String(f.url)).pathname).replace(/^\/+/, '');
    } catch {
      continue;
    }
    if (!MODULE_PATH.test(p) || /(?:^|\/)node_modules\//.test(p) || p.startsWith('@')) continue;
    if (!out.some((x) => x.path === p)) out.push({ path: p, status: f.status });
  }
  return out;
}

/** A game module that failed to load: its URL path and HTTP status. */
type ModuleFailure = { path: string; status: number };

/** "the game's code did not load: src/core/audio.ts (HTTP 500): a syntax or import error …": what stopped the game before its kit. */
export function moduleFailureText(broken: ModuleFailure[]) {
  const named = broken.slice(0, 3).map((b) => `${b.path} (HTTP ${b.status})`).join(', ');
  const why = broken.some((b) => b.status === 500) ? "a syntax or import error in it or in what it imports (npx tsc --noEmit, or Vite's error overlay on the page, names the line)" : 'a file that is not there';
  return `the game's code did not load: ${named}${broken.length > 3 ? ` and ${broken.length - 3} more` : ''}: ${why}`;
}

/** What a start skip says of a page that answers nothing (scenario-runs.mts reads it: such a page is stuck, not slow). */
const STUCK_START = 'stopped answering while it started';
const STUCK_WHY = 'its code is busy with one long task, or stuck in an endless loop';
/** Whether a page leaves a trivial question open for `ms`: its main thread is busy. A page that is gone answers with an error. */
export async function stopsAnswering(page: Pick<Page, 'evaluate'>, ms = 2000): Promise<boolean> {
  try {
    await withTimeout(Promise.resolve(page.evaluate(() => 1)).catch(() => 1), ms, 'a question');
    return false;
  } catch (err) {
    return err instanceof KitTimeout;
  }
}
/** What is said of a page that left a question open for `ms`. */
export const stuckText = (ms: number) => `the page stopped answering: no answer in ${waitText(ms)} (${STUCK_WHY})`;

/** A page silent this long is stuck: a heavy frame, a shader compile or a screenshot in software takes seconds. */
export const PAGE_SILENT_MS = 60_000;
/** Between two questions to a page that answers. */
const PAGE_ASK_MS = 5000;
/**
 * Watch over a page that code asks things with no time limit of their own (a packet's opening and close-ups): a page
 * silent for `silentMs` has its context closed, which ends every call that waits on it, so what drives the page always
 * comes back. `stuck` then says why; `stop` it once the page is done with.
 */
export function closeWhenStuck(page: Page, { silentMs = PAGE_SILENT_MS, everyMs = PAGE_ASK_MS }: { silentMs?: number; everyMs?: number } = {}): { stuck: () => string | null; stop: () => void } {
  let why: string | null = null;
  let over = false;
  const watch = async () => {
    while (!over) {
      if (await stopsAnswering(page, silentMs)) {
        if (over) return;
        why = stuckText(silentMs);
        await page.context().close().catch(() => {});
        return;
      }
      await new Promise((r) => setTimeout(r, everyMs).unref());
    }
  };
  void watch();
  return { stuck: () => why, stop: () => { over = true; } };
}

/**
 * How long the game of the project at `root` may take to start in a run beside the scenario gate (a script, a look, a
 * packet): the gate's own rule (scenario-runs.mts readyLimit), so a heavy game that passes there starts here too.
 */
export const startLimit = (root: string, onCard = false): number => readyLimit(readRuns(root), playtestProject(root), onCard ? 'gpu' : 'software');

/**
 * Wait for window.__playtest (version 2) and state().ready; the Babylon Lite starter's version-1 window.__pixelriver
 * test hook is named as such. A ready kit arms the page's hot-reload freeze (installHmrFreeze), when the page has one.
 * A page whose code never lets it answer (an endless loop while it starts) ends the wait too, and is said to be stuck.
 * `signal` (a script run's --max-seconds limit, RunCtx): the wait ends, throwing, when it is aborted.
 */
export async function waitForKit(page: Page, timeoutMs = CALL_TIMEOUT_MS, { signal = null }: { signal?: AbortSignal | null } = {}) {
  const deadline = Date.now() + timeoutMs;
  let seen: KitSeen | null = null;
  let legacy = false;
  // when the question the page has not answered was asked (null: it answered the last one)
  let asked: number | null = null;
  let serverAsked = Date.now();
  while (Date.now() < deadline) {
    asked = Date.now();
    const s = await withTimeout(page.evaluate(kitReadyInPage).catch(() => null), deadline - asked, 'the kit\'s state').catch((err: unknown) => {
      if (err instanceof KitTimeout) return undefined;
      throw err;
    });
    if (s === undefined) break;
    asked = null;
    if (s && s.version !== undefined && s.version !== 2) throw new KitUnavailable(`window.__playtest is version ${s.version}, not 2: run "pixelriver kit add" to update the kit.`, 'game');
    if (s?.version === 2) {
      seen = s;
      if (s.ready) return;
    } else if (s?.legacy) legacy = true;
    // the game's code comes from a server: with that gone no wait brings the kit, and the kit is not at fault
    if (!seen && Date.now() - serverAsked >= SERVER_ASK_MS) {
      serverAsked = Date.now();
      if (await serverGone(page)) throw new KitUnavailable(`the dev server stopped answering while the page loaded (${originOf(page.url())}); restart it or run with --preview`, 'environment');
    }
    await wallSleep({ signal }, 100);
  }
  const within = waitText(timeoutMs);
  // the page left the last question open: its main thread never came back
  if (asked !== null && Date.now() - asked >= Math.min(STUCK_MS, timeoutMs / 2)) {
    throw new KitUnavailable(`the page ${STUCK_START}: no answer in ${waitText(Date.now() - asked)}, within ${within} of its load (${STUCK_WHY})`, 'game', { ranOut: true });
  }
  if (seen) throw new KitUnavailable(`the kit never became ready within ${within} (no game loop attached: startLoop()/startPhaser() not called; or the engine did not boot; or the game called setReady(false) and never setReady(true))`, 'game', { ranOut: true });
  if (legacy) {
    throw new KitUnavailable(
      'the page has the Babylon Lite starter\'s window.__pixelriver test hook, not the playtest kit: a Babylon Lite game has no kit binding yet ("playtest kit: n/a (no binding yet)"): verify it with pixelriver playtest instead.',
      'game',
    );
  }
  throw new KitUnavailable(
    `the playtest kit is absent: no window.__playtest within ${within}. A production build or "vite preview" has no kit; ` +
      'use the dev server (default), or --preview for a playtest-mode build. Not installed yet? "pixelriver kit add", then wire startLoop()/startPhaser().',
    'game',
    { ranOut: true },
  );
}

/** The longest a picture made for a judge or a look waits for a loader to leave the screen. */
export const LOADER_WAIT_MS = 20_000;
/** Between two looks at a loader, and the game frames a kit-stepped page gets there (its loading screen may end in its own update). */
const LOADER_POLL_MS = 200;
const LOADER_TICKS = 6;
/** Stands in a loader's place when the page did not say in time whether it shows one: that is not "none". */
export const LOADER_UNSAID = 'the page did not answer whether it still loads';
/** A picture's loader (loaderOn, waitOutLoader) as a line says it. */
export const loaderText = (loader: string) => (loader === LOADER_UNSAID ? `may still show a loader (${loader})` : `still shows the loader (${loader})`);
/** What a page that is still loading shows (loaderShows), else null; LOADER_UNSAID when it does not answer within `ms`. A page that is gone shows none: what is done with it next fails with an error of its own. */
export const loaderOn = (page: Pick<Page, 'evaluate'>, ms = CALL_TIMEOUT_MS): Promise<string | null> => withTimeout(page.evaluate(loaderShows, LOADING_SELECTOR), ms, 'looking for a loader').then((s) => (typeof s === 'string' ? s.slice(0, 120) : null), (err: unknown) => (err instanceof KitTimeout ? LOADER_UNSAID : null));

/**
 * Wait up to `maxMs` until the page shows no loader (loaderShows). `step` runs between two looks: a kit-stepped page
 * needs game frames to leave its loading screen once the files are there. What still shows at the end, else null. A page
 * gets at least one call's time to answer, and one that does not is asked no more: the loader it showed last, else
 * LOADER_UNSAID.
 */
export async function waitOutLoader(page: Pick<Page, 'evaluate'>, maxMs: number = LOADER_WAIT_MS, step: () => Promise<unknown> = async () => {}): Promise<string | null> {
  const end = Date.now() + maxMs;
  let last: string | null = null;
  for (;;) {
    const shows = await loaderOn(page, Math.max(CALL_TIMEOUT_MS, end - Date.now()));
    if (shows === LOADER_UNSAID) return last ?? shows;
    if (!shows || Date.now() >= end) return shows;
    last = shows;
    await step();
    await sleep(LOADER_POLL_MS);
  }
}
/** How often a wait for the kit asks whether the page's server is still there. */
const SERVER_ASK_MS = 1000;
/** A page that leaves a question open this long while it starts is said to have stopped answering (waitForKit). */
const STUCK_MS = 5000;

/** A wait's length in a message: whole seconds from 10 s, tenths from 1 s, milliseconds below (never "0 s"). */
function waitText(ms: number) {
  if (ms >= 10_000) return `${Math.round(ms / 1000)} s`;
  if (ms >= 1000) return `${Number((ms / 1000).toFixed(1))} s`;
  return `${Math.max(1, Math.round(ms))} ms`;
}

/** What waitForKit reads of the page's kit each time (kitReadyInPage). */
type KitSeen = { legacy?: boolean; version?: unknown; ready?: boolean };
/**
 * In the page: the kit's version and whether it is ready (arming the hot-reload freeze once it is), or whether only the
 * Babylon Lite starter's version-1 test hook is there. Self-contained.
 */
const kitReadyInPage: () => KitSeen = () => {
  const k = window.__playtest;
  if (!k || typeof k.state !== 'function') return { legacy: Boolean(window.__pixelriver && typeof window.__pixelriver.state === 'function') };
  const ready = k.version === 2 && k.state().ready === true;
  const freeze = ready ? window[Symbol.for('pixelriver.hmrFreeze')] : null;
  if (typeof freeze === 'function') freeze();
  return { version: k.version ?? null, ready };
};

/**
 * In the page: call kit method `m` with the arguments `a` and answer its result as plain JSON (null for none), or
 * `{ __kit }` when the kit or the method is not there. Self-contained; the method is read once and called on the kit.
 * What it answers is unknown to callKit until kitReplyError has checked its envelope.
 */
const kitCallInPage: (call: [string, unknown[]]) => unknown = ([m, a]) => {
  const k = window.__playtest;
  if (!k) return { __kit: 'absent' };
  const f = Reflect.get(k, m);
  if (typeof f !== 'function') return { __kit: 'nomethod' };
  const r = Reflect.apply(f, k, a);
  return r === undefined ? null : JSON.parse(JSON.stringify(r));
};

/** An editor step for the page (editorCallInPage): its operation and arguments as plain JSON (scenario-spec.mts editorStep). */
type EditorCall = { op: string; knob?: string; value?: unknown; entity?: EditorRef; set?: Record<string, unknown>; type?: string; at?: { x: number; y: number }; item?: string; id?: string; params?: Record<string, unknown> };

/**
 * In the page: one editor step through window.__playtest.editor, the API the playtest window's Tweaks tab and Edit mode
 * use; an entity named { type, nth } is the nth of that type as entities() lists it. Answers the editor's reply as
 * plain JSON (a knob's carrying `__knob`: the knob's type, min and max as describe() lists them, null for a knob it does
 * not list), a refusal of its own (`unresolved`) when no entity answers to { type, nth }, or `{ __kit }` when the kit or
 * its editor is not there. Self-contained.
 */
const editorCallInPage: (call: EditorCall) => unknown = (c) => {
  const k = window.__playtest;
  if (!k) return { __kit: 'absent' };
  const e = k.editor;
  if (!e) return { __kit: 'noeditor' };
  const ref = c.entity;
  const typed = ref !== undefined && typeof ref === 'object' ? ref : null;
  const list = typed ? e.entities().filter((x) => x.type === typed.type) : [];
  const hit = typed ? list[typed.nth] : null;
  if (typed && !hit) {
    const types = e.describe().types.map((x) => x.type);
    if (!list.length && !types.includes(typed.type)) return { ok: false, unresolved: true, error: `no entity type '${typed.type}': the game declares ${types.length ? `the types ${types.join(', ')}` : 'no entity types'}` };
    return { ok: false, unresolved: true, error: `no ${typed.type} #${typed.nth} on the stage: entities() lists ${list.length} of that type${list.length ? '' : ' (is the mode that declares them on?)'}` };
  }
  if (c.op === 'knob') {
    const set = e.setKnob(c.knob ?? '', c.value);
    // the knob's type and limits, for the driver's clamp check: a number knob clamps, an int knob rounds, then clamps
    const spec = e.describe().knobSets.flatMap((s) => s.knobs).find((x) => x.id === c.knob);
    return JSON.parse(JSON.stringify({ ...set, __knob: spec ? { type: spec.type, min: spec.min, max: spec.max } : null }));
  }
  const id = hit ? String(hit.id) : String(ref ?? '');
  const r = c.op === 'entity' ? e.setEntity(id, c.set ?? {})
    : c.op === 'create' ? e.create(c.type ?? '', c.at ?? { x: 0, y: 0 })
      : c.op === 'remove' ? e.remove(id)
        : c.op === 'item' ? e.runItem(id, c.item ?? '', c.params ?? {})
          : e.act(c.id ?? '', c.params ?? {});
  return r === undefined ? null : JSON.parse(JSON.stringify(r));
};

/** A knob's type and limits as editorCallInPage reads them from describe() (null: the knob declares no min or max). */
type KnobLimits = { type: string; min: number | null; max: number | null };

/** The `__knob` field of editorCallInPage's knob reply, checked: null when it is absent or not the shape it sends. */
function knobLimitsOf(v: unknown): KnobLimits | null {
  if (!isRecord(v) || typeof v.type !== 'string') return null;
  return { type: v.type, min: typeof v.min === 'number' ? v.min : null, max: typeof v.max === 'number' ? v.max : null };
}

/** The knob types whose value the editor reads as a number (a numeric string too) and clamps to their min and max. */
const NUMBER_KNOBS: ReadonlySet<string> = new Set(['number', 'angle', 'int']);

/**
 * Why a knob step's value is not the one the game runs at, or null when it is: the asked number lies outside the knob's
 * min and max, or what landed differs from it, unless the knob is an int knob and what landed is the asked number
 * rounded (an int knob rounds every value: that alone is no clamp). Without the knob's limits (describe() did not list
 * it), what landed must be the asked number, or that number rounded.
 */
function knobClampError(asked: unknown, landed: unknown, limits: KnobLimits | null): string | null {
  const numeric = typeof asked === 'number' || (typeof asked === 'string' && asked.trim() !== '' && limits !== null && NUMBER_KNOBS.has(limits.type));
  const want = numeric ? Number(asked) : NaN;
  if (!Number.isFinite(want) || typeof landed !== 'number') return null;
  const lo = limits?.min ?? null;
  const hi = limits?.max ?? null;
  const outside = (lo !== null && want < lo) || (hi !== null && want > hi);
  const rounded = landed === Math.round(want) && (limits === null || limits.type === 'int');
  if (!outside && (landed === want || rounded)) return null;
  const range = lo !== null && hi !== null ? ` (${lo} to ${hi})` : lo !== null ? ` (from ${lo})` : hi !== null ? ` (up to ${hi})` : '';
  return `the knob's limits clamped ${want} to ${landed}, so the game never ran at ${want}: set a value inside its min and max${range}, or widen them`;
}

/**
 * Run an editor step in the page (editorCallInPage) with a time cap: ok with what the editor answered (the entity's id
 * and record, an item's before and after), or the editor's refusal as the step's error. A knob value the editor clamped
 * to its limits, a game hook that threw (the knob's onChange, refresh()) and a created thing the game does not list
 * fail the step too: the game is not in the state the step asked for. The scenario runner calls it through runStep, a
 * real-time play (hitch.mts playRealTime) directly.
 */
export async function editorStepRun(page: Page, step: Step, timeoutMs: number): Promise<StepResult> {
  const call: EditorCall = { op: step.op, knob: step.knob, value: step.value, entity: step.entity, set: step.set, type: step.type, at: step.at, item: step.item, id: step.id, params: step.params };
  let r: unknown;
  try {
    r = await withTimeout(page.evaluate<unknown, EditorCall>(editorCallInPage, call), timeoutMs, `editor ${step.op}`);
  } catch (err) {
    if (err instanceof KitTimeout) throw err;
    throw new Error(`the editor step (${describeStep(step)}) failed in the page: ${errorText(err).split('\n')[0]}`);
  }
  if (isRecord(r) && r.__kit === 'absent') throw new Error(`window.__playtest disappeared during the editor step (the page reloaded?); ${RELOAD_FIX}`);
  if (isRecord(r) && r.__kit === 'noeditor') return { ok: false, error: 'this game\'s playtest kit has no editor (window.__playtest.editor): an older copy? Run "pixelriver kit add"' };
  if (!isRecord(r) || typeof r.ok !== 'boolean') return { ok: false, error: `the editor answered ${JSON.stringify(r)?.slice(0, 120)}, not its reply object` };
  // the run's report names the step ("step 3 (editor knob tuning.speed = 9) failed: …"), so the error says only why
  if (r.ok === false) {
    const why = typeof r.error === 'string' && r.error ? r.error : 'no reason given';
    return { ok: false, error: r.unresolved === true ? why : `the editor refused it: ${why}` };
  }
  const { ok: _ok, __knob: knob, ...rest } = r;
  const fail = (why: string) => ({ ok: false, error: why, editor: rest });
  // the editor clamps a number to the knob's min and max (an int knob rounds first): a value outside them is not what
  // was asked
  const clamped = step.op === 'knob' ? knobClampError(step.value, r.value, knobLimitsOf(knob)) : null;
  if (clamped) return fail(clamped);
  // the change landed, but the game's own hook threw: what the owner sees in the window is not what the code meant
  if (typeof r.warning === 'string' && r.warning) return fail(`the change landed, but ${r.warning.replace(/^onChange threw/, "the knob's onChange threw")}`);
  if (typeof r.refreshError === 'string' && r.refreshError) return fail(`the change landed, but the game's refresh() threw: ${r.refreshError}`);
  if (step.op === 'create' && r.entity === null) return fail(`the game's create returned the id ${JSON.stringify(r.id)}, but its entities list() does not report it, so nothing appears on the stage`);
  return { ok: true, editor: rest };
}

/** The kit methods callKit may call whose answer carries `ok` (a reply or a refusal); the others answer a plain object. */
const OK_REPLIES: ReadonlySet<string> = new Set<KitMethod>(['pause', 'resume', 'tick', 'dilate', 'watch', 'reset', 'act', 'inject', 'stage', 'snapshot', 'restore', 'invalidate', 'bot']);
const kindOf = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'an array' : `a ${typeof v}`);

/**
 * What is wrong with the envelope of a kit method's answer, or null when it reads as the kit's reply: an object; `ok`
 * a boolean where the method's answer carries it; a refusal's error a string; frames a number and clock an object
 * where they are there. Each method's payload beyond that stays the kit's version-2 contract (waitForKit checked the
 * version), as R14 rules.
 */
function kitReplyError(method: string, r: unknown): string | null {
  if (typeof r !== 'object' || r === null || Array.isArray(r)) return `answered ${kindOf(r)}, not the kit's reply object`;
  if (OK_REPLIES.has(method) || 'ok' in r) {
    const ok = 'ok' in r ? r.ok : undefined;
    if (typeof ok !== 'boolean') return `answered no boolean ok (${kindOf(ok)})`;
    if (ok === false && (!('error' in r) || typeof r.error !== 'string')) return 'answered a refusal whose error is no string';
  }
  if ('frames' in r && typeof r.frames !== 'number') return 'answered frames that are no number';
  if ('clock' in r && (typeof r.clock !== 'object' || r.clock === null || Array.isArray(r.clock))) return 'answered a clock that is no object';
  return null;
}

/**
 * Call a kit method in the page with a time cap; plain JSON back, its envelope checked (kitReplyError), typed as the
 * kit's version-2 contract types its answer. A malformed envelope fails the call, naming the method and what was wrong.
 */
export async function callKit<M extends KitMethod>(page: Page, method: M, args: unknown[] = [], timeoutMs = CALL_TIMEOUT_MS): Promise<KitReply<M>> {
  const p = page.evaluate<unknown, [string, unknown[]]>(kitCallInPage, [method, args]);
  let r: unknown;
  try {
    r = await withTimeout(p, timeoutMs, `${method}()`);
  } catch (err) {
    if (err instanceof KitTimeout) throw err;
    const msg = errorText(err).split('\n')[0];
    if (/context was destroyed|navigat|Target page, context or browser has been closed/i.test(msg)) {
      throw new Error(`the page reloaded or closed during ${method}() (a source edit while the run was in flight?): ${msg}; ${RELOAD_FIX}`);
    }
    throw new Error(`${method}() failed in the page: ${msg}`);
  }
  if (isKitMark(r)) {
    if (r.__kit === 'absent') throw new Error(`window.__playtest disappeared during ${method}() (the page reloaded: a source edit while the run was in flight?); ${RELOAD_FIX}`);
    throw new Error(`the kit in this game has no ${method}(): an older copy? Run "pixelriver kit add".`);
  }
  const bad = kitReplyError(method, r);
  if (bad !== null) throw new Error(`${method}() ${bad}: not the playtest kit's version-2 reply (a game that replaced window.__playtest, or an older or hand-edited kit? Run "pixelriver kit add")`);
  // the envelope is checked just above; the payload is the kit's version-2 contract for this method (R14)
  return r as KitReply<M>;
}
/** The page's answer when the kit or the method was not there (kitCallInPage). */
function isKitMark(r: unknown): r is { __kit: 'absent' } | { __kit: 'nomethod' } {
  return typeof r === 'object' && r !== null && '__kit' in r && (r.__kit === 'absent' || r.__kit === 'nomethod');
}

const okOrError = (r: { ok?: boolean; error?: string } | null | undefined, extra: Record<string, unknown> = {}): StepResult => (r && r.ok === false ? { ok: false, error: r.error, ...extra } : { ok: true, ...extra });
const fps = (frames: number, ms: number) => Math.round((frames * 1000) / Math.max(1, ms));

/** The step-wide budget: a scenario's time left, else STEP_TIMEOUT_MS. */
const stepBudget = (ctx: RunCtx) => (ctx.timeLeft ? Math.max(1, ctx.timeLeft()) : STEP_TIMEOUT_MS);
/** A split tick or watch that stopped short: why, the frames it ran, the clock it last saw. */
type ChunkFail = { ok: false; error: string; frames: number; clock: Clock | null; timedOut?: boolean };

/**
 * Run a kit stepping call (tick or watch) over `total` frames in calls of about a second each (the first is up to 600
 * frames, so a short tick is one call, as before), sized to fit the time left. Running out of the step's time, or one
 * call past the 10 s cap, says how far it got and how fast; in a scenario the step's time is the scenario's, and the
 * error names its cap (`ctx.capText`), which failureCategory files it by. `how`: the kit call for `size` frames under
 * `capMs`, whether an answer is a hit (watch: it stops there), and what the errors call the step.
 */
async function chunked<R extends { ok: true; frames: number; clock: Clock }>(ctx: RunCtx, cap: Cap, total: number, { call, isHit, what }: { call: (size: number, capMs: number) => Promise<R | KitRefusal>; isHit?: (r: R) => boolean; what: string }): Promise<{ ok: true; frames: number; hit?: boolean; last: R | null } | ChunkFail> {
  const t0 = Date.now();
  const deadline = t0 + stepBudget(ctx);
  let done = 0;
  let chunk = Math.min(total, ctx.patience?.firstChunk ?? FIRST_CHUNK);
  let last: R | null = null;
  let msPerFrame: number | null = null;
  const secs = () => ((Date.now() - t0) / 1000).toFixed(1);
  // a GPU retake's call on held page time that runs out of time: the page may wait for its own clock (HELD_TIME_NOTE)
  const held = ctx.pageTime ? `; or ${HELD_TIME_NOTE}` : '';
  const outOfTime = (): ChunkFail => {
    const rate = fps(done, Date.now() - t0);
    return { ok: false, timedOut: true, frames: done, clock: last?.clock ?? null, error: `${what} reached ${done} of ${total} frames in ${secs()} s (${rate} frames/s, ${(rate / 60).toFixed(2)}x real time) and ran out of time${ctx.capText ? ` (${ctx.capText})` : ''}: use fewer frames, or check the per-frame cost${held}` };
  };
  while (done < total) {
    const left = deadline - Date.now();
    let size = Math.min(chunk, total - done);
    const peek = ctx.framePeek;
    // a play session's strip: this call ends on the frame the next picture is due at
    if (peek?.at.length) size = Math.min(size, Math.max(1, peek.at[0] - peek.seen));
    if (msPerFrame !== null) size = Math.min(size, Math.floor((left * 0.8) / msPerFrame));
    if (left < 50 || size < 1) return outOfTime();
    const capMs = cap();
    const t = Date.now();
    let r: R | KitRefusal;
    try {
      r = await call(size, capMs);
    } catch (err) {
      if (!(err instanceof KitTimeout) || /scenario exceeded/.test(err.message)) throw err;
      if (capMs < callMsOf(ctx)) return outOfTime(); // the scenario's deadline cut the call short, not the per-call cap
      return {
        ok: false,
        timedOut: true,
        frames: done,
        clock: last?.clock ?? null,
        error: `${what} reached ${done} of ${total} frames in ${secs()} s: a call of ${size} frames ran past the ${(capMs / 1000).toFixed(1)} s cap per call (${done ? `${fps(done, t - t0)} frames/s before it` : 'no frame finished'}), so the game steps slower than real time here; split the step into smaller ticks or check the per-frame cost${held}`,
      };
    }
    if (r?.ok === false) return { ok: false, error: r.error, frames: done + (r.frames ?? 0), clock: r.clock ?? last?.clock ?? null };
    const ran = isHit ? (r.frames ?? size) : size;
    last = r;
    // a long tick can emit more events than the kit's 512-entry ring holds: the event log takes them after each call
    if (ctx.eventLog && done + ran < total) await drainEvents(ctx, r.clock, cap);
    done += ran;
    if (peek) peek.seen += ran;
    if (isHit && isHit(r)) return { ok: true, hit: true, frames: done, last: r };
    if (isHit && !ran) break;
    msPerFrame = Math.max(0.01, (Date.now() - t) / Math.max(1, ran));
    chunk = Math.max(1, Math.min(36000, Math.floor(CHUNK_TARGET_MS / msPerFrame)));
    if (peek?.at.length && peek.seen >= peek.at[0]) {
      peek.at = peek.at.filter((f) => f > peek.seen);
      await peek.take(peek.seen);
    }
  }
  return { ok: true, hit: false, frames: done, last };
}

/** n fixed steps (see chunked). */
async function tickChunked(ctx: RunCtx, n: number, cap: Cap, what = `tick ${n}`): Promise<{ ok: true; frames: number; clock: Clock | null } | ChunkFail> {
  const r = await chunked(ctx, cap, n, { call: (size, capMs) => callKit(ctx.page, 'tick', [size], capMs), what });
  return r.ok ? { ok: true, frames: r.frames, clock: r.last?.clock ?? null } : r;
}

/** watch() over at most maxFrames (see chunked): stops at the first call that hits. */
async function watchChunked(ctx: RunCtx, step: Step, cap: Cap): Promise<ChunkFail | { ok: true; hit?: boolean; frames: number; clock?: Clock; firedEvent?: PlaytestEvent; objective?: string }> {
  const base: { event?: unknown; objective?: unknown } = {};
  if (step.event) base.event = step.event;
  if (step.objective) base.objective = step.objective;
  const r = await chunked(ctx, cap, step.maxFrames, { call: (size, capMs) => callKit(ctx.page, 'watch', [{ ...base, maxFrames: size }], capMs), isHit: (x) => Boolean(x.hit), what: 'watch' });
  if (!r.ok) return r;
  const l = r.last;
  return { ok: true, hit: r.hit, frames: r.frames, clock: l?.clock, ...(r.hit && l?.firedEvent ? { firedEvent: l.firedEvent } : {}), ...(r.hit && l?.objective ? { objective: l.objective } : {}) };
}

/** What letting frames pass after an input did: the frames ticked and the clock, the wall time waited, or why it failed. */
type Advance = { frames?: number; clock?: Clock | null; waitedMs?: number; error?: string };
/** Let `frames` of game time pass after an input: ticks with the kit, wall time without it (--prod). */
async function advance(ctx: RunCtx, frames: number, cap: Cap): Promise<Advance> {
  if (!frames) return {};
  if (!ctx.kit) {
    await wallSleep(ctx, Math.round(frames * FRAME_MS));
    return { waitedMs: Math.round(frames * FRAME_MS) };
  }
  const r = await tickChunked(ctx, frames, cap, `${countOf(frames, 'frame')} after the input`);
  return r.ok ? { frames: r.frames, clock: r.clock } : { error: r.error, clock: r.clock };
}

/**
 * Before a pointer press in a kit-stepped run: one animation frame (at most POINTER_FRAME_WAIT_MS), so the page paints
 * what the ticks since its last frame made before the press lands, as a real player's page always has at 60 frames a
 * second. A game that maps the pointer through its camera as last rendered (three.js sets the camera in render) would read a
 * click through the camera of a frame long gone: a game that paints in an animation frame while the kit is paused has its
 * mouse-aim scenario aim far off whenever the machine is loaded enough (another run's replays
 * beside the gate) that no frame comes between the inject's camera snap and the click. Nothing without the kit (--prod:
 * the game's own loop paints every frame). A GPU retake on held page time lets one frame of it pass: its animation
 * frames run then and only then.
 */
async function paintFirst(ctx: RunCtx, cap: Cap) {
  if (!ctx.kit) return false;
  if (ctx.pageTime) {
    await passTime(ctx, PAGE_FRAME_MS);
    return true;
  }
  const ms = Math.min(POINTER_FRAME_WAIT_MS, cap());
  const frame = ctx.page.evaluate(
    (wait) =>
      new Promise((done) => {
        if (typeof requestAnimationFrame !== 'function') return done(false);
        const timer = setTimeout(() => done(false), wait);
        requestAnimationFrame(() => {
          clearTimeout(timer);
          done(true);
        });
        return undefined;
      }),
    ms,
  );
  return withTimeout(frame, ms + 1000, 'waiting for a frame before the press').catch(() => false);
}

/**
 * Where a click or tap lands: the centre of the selector's element (refused when something else is there), or x,y.
 * `strict: false` (where a drag passes or ends) only asks that the element is there, visible and in view: a drop slot may
 * sit under the dragged piece or let pointer events through.
 */
async function pointFor(page: Page, step: PointSpec, cap: Cap, { strict = true }: { strict?: boolean } = {}): Promise<{ ok: false; error: string } | { ok: true; x: number; y: number; hit: string }> {
  if (step.selector === undefined) {
    const r = await withTimeout(page.evaluate(pointInPage, { x: step.x, y: step.y }), cap(), 'locating the point');
    if (r.out) return { ok: false, error: `(${step.x}, ${step.y}) is outside the ${r.w}x${r.h} viewport (CSS px)` };
    return { ok: true, x: step.x, y: step.y, hit: r.hit };
  }
  let r: ElementRead;
  try {
    r = await withTimeout(page.evaluate(elementInPage, step.selector), cap(), 'locating the element');
  } catch (err) {
    if (err instanceof KitTimeout) throw err;
    return { ok: false, error: `cannot use selector "${step.selector}": ${errorText(err).split('\n')[0]}` };
  }
  if (!r.found) return { ok: false, error: `no element matches "${step.selector}"` };
  if (!r.visible) return { ok: false, error: `"${step.selector}" (${r.target}) is not visible (zero size, hidden, display:none or opacity 0)` };
  if (!r.inView) return { ok: false, error: `"${step.selector}" (${r.target}) is outside the viewport (centre at ${Math.round(r.x)}, ${Math.round(r.y)})` };
  if (!strict) return { ok: true, x: Math.round(r.x), y: Math.round(r.y), hit: r.hit };
  if (r.disabled) return { ok: false, error: `"${step.selector}" (${r.target}) is disabled: a real click or tap does nothing` };
  if (!r.hits) {
    const why = r.pointerEvents === 'none' ? ' (the target has pointer-events: none, set or inherited from a parent such as .ui: real clicks and taps pass through it to what is below)' : ' (it is covered: a real click or tap lands on that instead)';
    return { ok: false, error: `the element at the centre of "${step.selector}" is ${r.hit}, not the target ${r.target}${why}` };
  }
  return { ok: true, x: Math.round(r.x), y: Math.round(r.y), hit: r.hit };
}
/** Where a press lands: an element's selector, or a point in CSS px. */
type PointSpec = { selector: string } | { selector?: undefined; x: number; y: number };
/** A click, tap or pointer step's press target (its selector, else its point). */
const pressTarget = (step: Step): PointSpec => (step.selector === undefined ? { x: step.x, y: step.y } : { selector: step.selector });
/** An element as a press target reads in the page: tag#id.classes (up to three), or "nothing". */
type Describe = (e: Element | null) => string;
/**
 * In the page: whether (x, y) is inside the viewport and what is there. Self-contained; `desc` is a defaulted
 * parameter the page never passes, so its type lives here (the text ships).
 */
const pointInPage: (at: Point, desc?: Describe) => { out: true; w: number; h: number } | { out?: undefined; hit: string } = (
  { x, y },
  desc = (e) => (e ? `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${typeof e.className === 'string' && e.className.trim() ? `.${e.className.trim().split(/\s+/).slice(0, 3).join('.')}` : ''}` : 'nothing'),
) => {
  if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return { out: true, w: innerWidth, h: innerHeight };
  return { hit: desc(document.elementFromPoint(x, y)) };
};
/** What the page says of a press target (elementInPage). */
type ElementRead =
  | { found: false }
  | { found: true; visible: boolean; inView: boolean; x: number; y: number; hits: boolean; hit: string; target: string; pointerEvents: string; disabled: boolean };
/**
 * In the page: the first element `selector` matches, its centre, whether it shows and is in view, what is at its centre
 * (and whether that is it or inside it), its pointer-events and whether it is disabled. Self-contained; `desc` as in
 * pointInPage.
 */
const elementInPage: (selector: string, desc?: Describe) => ElementRead = (
  selector,
  desc = (e) => (e ? `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${typeof e.className === 'string' && e.className.trim() ? `.${e.className.trim().split(/\s+/).slice(0, 3).join('.')}` : ''}` : 'nothing'),
) => {
  const el = document.querySelector(selector);
  if (!el) return { found: false };
  const box = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  const visible = box.width > 0 && box.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0;
  const inView = x >= 0 && y >= 0 && x < innerWidth && y < innerHeight;
  const at = inView ? document.elementFromPoint(x, y) : null;
  return { found: true, visible, inView, x, y, hits: Boolean(at) && (at === el || el.contains(at)), hit: desc(at), target: desc(el), pointerEvents: cs.pointerEvents, disabled: 'disabled' in el && Boolean(el.disabled) };
};

// --- drag, viewport and visibility steps -------------------------------------------------------------

/**
 * The points a drag moves through: `moves` points spread by length along the path (from, via…, to), the last one
 * the end. A path of no length stays on its point.
 */
export function dragPath(points: Array<{ x: number; y: number }>, moves: number) {
  const segs: Array<{ a: Point; b: Point; len: number; start: number }> = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const len = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    segs.push({ a: points[i - 1], b: points[i], len, start: total });
    total += len;
  }
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const last = points[points.length - 1];
  return Array.from({ length: moves }, (_, k) => {
    if (!total || k === moves - 1) return { x: last.x, y: last.y };
    const d = ((k + 1) / moves) * total;
    const s = segs.find((x) => x.len > 0 && d <= x.start + x.len) ?? segs[segs.length - 1];
    const t = s.len ? (d - s.start) / s.len : 1;
    return { x: r2(s.a.x + (s.b.x - s.a.x) * t), y: r2(s.a.y + (s.b.y - s.a.y) * t) };
  });
}

/**
 * When a drag's moves happen: move k at (k/moves) x ms after the press (wall time without the kit), and the frames of
 * game time to tick before it (with the kit: a 60 Hz pointer stream is one frame per move). The pointer rests one frame
 * on the end before it is released, so the game sees the final position while pressed.
 */
export function dragTimeline(ms: number, moves: number) {
  const moveMs = Array.from({ length: moves }, (_, k) => Math.round(((k + 1) * ms) / moves));
  let last = 0;
  const ticksBefore = moveMs.map((t) => {
    const f = Math.round(t / FRAME_MS);
    const d = f - last;
    last = f;
    return d;
  });
  return { moveMs, ticksBefore, restFrames: 1 };
}

/** Mouse drag input (Playwright's mouse: buttons and position are tracked). */
function mousePointer(page: Page): Pointer {
  return {
    down: async (p) => {
      await page.mouse.move(p.x, p.y);
      await page.mouse.down();
    },
    move: (p) => page.mouse.move(p.x, p.y),
    up: () => page.mouse.up(),
    dispose: async () => {},
  };
}

/** How long a finger rests before Chromium takes its release for a stop and not a fling (40 ms in its velocity tracker). */
const FLING_REST_MS = 70;

/** Touch drag input: one finger through the DevTools protocol (Playwright's touchscreen has only tap). */
export async function touchPointer(page: Page): Promise<Pointer> {
  const cdp = await page.context().newCDPSession(page);
  const finger = (p: Point) => [{ x: p.x, y: p.y, id: 1, radiusX: 2, radiusY: 2, force: 1 }];
  return {
    down: (p) => cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: finger(p) }),
    move: (p) => cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: finger(p) }),
    up: () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }),
    dispose: () => cdp.detach().catch(() => {}),
  };
}

/**
 * A drag step: press at `from`, move through the path one move at a time, rest a frame, release (see dragTimeline).
 * [x, y] stops are checked before the press; selector stops are found after the press and the first frame (a drop slot
 * the game shows or moves on pickup), and the `to` selector again before the last move (one that slid meanwhile).
 */
async function runDrag(step: Step, ctx: RunCtx, cap: Cap): Promise<StepResult> {
  const { page, kit } = ctx;
  const touch = step.pointer ? step.pointer === 'touch' : Boolean(ctx.viewport?.hasTouch);
  await paintFirst(ctx, cap);
  const start = await pointFor(page, step.from, cap);
  if (!start.ok) return { ok: false, error: `drag from: ${start.error}` };
  const stopList: PointSpec[] = [...step.via, step.to];
  const stopName = (i: number) => (i < step.via.length ? `via[${i}]` : 'to');
  for (const [i, p] of stopList.entries()) {
    if (p.selector !== undefined) continue;
    const r = await pointFor(page, p, cap, { strict: false });
    if (!r.ok) return { ok: false, error: `drag ${stopName(i)}: ${r.error}` };
  }
  const plan = dragTimeline(step.ms, step.moves);
  if (kit) await callKit(page, 'pause', [], cap());
  const ptr = touch ? await touchPointer(page) : mousePointer(page);
  const how = touch ? 'touch' : 'mouse';
  let pressed = false;
  let frames = 0;
  let points: Point[] = [];
  let end: Point | null = null;
  let toAtPress: Point | null = null;
  const t0 = Date.now();
  const rest = async (n: number): Promise<StepResult | null> => {
    if (!kit) {
      await wallSleep(ctx, Math.round(n * FRAME_MS));
      return null;
    }
    const r = await tickChunked(ctx, n, cap, `the drag (${countOf(n, 'frame')})`);
    if (r.ok === false) return { ok: false, error: r.error, clock: r.clock };
    frames += r.frames;
    return null;
  };
  try {
    await withTimeout(ptr.down({ x: start.x, y: start.y }), cap(), `${how} press`);
    pressed = true;
    for (let k = 0; k < step.moves; k++) {
      if (kit) {
        if (plan.ticksBefore[k]) {
          const bad = await rest(plan.ticksBefore[k]);
          if (bad) return bad;
        }
      } else {
        const wait = t0 + plan.moveMs[k] - Date.now();
        if (wait > 0) await wallSleep(ctx, wait);
      }
      if (k === 0) {
        const stops: Point[] = [];
        for (const [i, p] of stopList.entries()) {
          const r = await pointFor(page, p, cap, { strict: false });
          if (!r.ok) return { ok: false, error: `drag ${stopName(i)}: ${r.error}${p.selector !== undefined ? ' (looked up after the press)' : ''}` };
          stops.push({ x: r.x, y: r.y });
        }
        end = stops[stops.length - 1];
        points = dragPath([{ x: start.x, y: start.y }, ...stops], step.moves);
      } else if (k === step.moves - 1 && step.to.selector !== undefined) {
        const r = await pointFor(page, step.to, cap, { strict: false });
        // `end` is set at the first move, before this last one
        if (r.ok && end && (r.x !== end.x || r.y !== end.y)) {
          toAtPress = end;
          end = { x: r.x, y: r.y };
          points[k] = end;
        }
      }
      await withTimeout(ptr.move(points[k]), cap(), `${how} move`);
    }
    const bad = await rest(plan.restFrames);
    if (bad) return bad;
    // a finger lifted at speed starts the browser's fling, which swallows the click of the next tap: with the game's clock
    // held it rests a moment of wall time first, which the game does not see (without the kit a swipe keeps its speed)
    if (touch && kit) await wallSleep(ctx, FLING_REST_MS);
    await withTimeout(ptr.up(end), cap(), `${how} release`);
    pressed = false;
  } finally {
    if (pressed) await withTimeout(ptr.up(end ?? start), cap(), `${how} release`).catch(() => {});
    await ptr.dispose();
  }
  const tookMs = Date.now() - t0;
  const after = await advance(ctx, step.frames, cap);
  if (after.error) return { ok: false, error: after.error, clock: after.clock };
  const res: StepResult = { ok: true, via: how, from: { x: start.x, y: start.y, hit: start.hit }, to: end, ...(toAtPress ? { toAtPress } : {}), moves: points.length, ms: step.ms, tookMs, ...(kit ? { dragFrames: frames } : {}), ...after };
  const notes: string[] = [];
  // a `to` that moved was read at the last move, after `end` was set at the first
  if (toAtPress && end) notes.push(`"${step.to.selector}" moved during the drag: (${toAtPress.x}, ${toAtPress.y}) after the press, (${end.x}, ${end.y}) at the last move, where it was released`);
  if (!kit && tookMs > step.ms * 2 + 250) {
    notes.push(`the drag took ${tookMs} ms of wall time for ${step.ms} ms planned: this browser delivers pointer moves slowly (software rendering hands them over about once a frame), so a game that reads the gesture's speed saw a slower drag; with the kit (no --prod) the moves are spread over frames of game time`);
  }
  if (notes.length) res.note = notes.join('; ');
  return res;
}

/**
 * The tag a screenshot name gets after a viewport step: "" at the size the run started at, else "@WxH" (the live size),
 * so `<name>-<size>@844x390.png` is never filed under its starting size in a --sizes sheet.
 */
export function liveSizeTag(start: { width: number; height: number } | null | undefined, width: number, height: number) {
  return start && width === start.width && height === start.height ? '' : `@${width}x${height}`;
}

/** A viewport step: resize the live page (rotate swaps its width and height), settle, tick `frames`. */
async function runViewport(step: Step, ctx: RunCtx, cap: Cap): Promise<StepResult> {
  const { page } = ctx;
  const base = ctx.viewport ?? DEFAULT_VIEWPORT;
  const cur = page.viewportSize() ?? { width: base.width, height: base.height };
  const [w, h] = step.rotate ? [cur.height, cur.width] : [step.size.width, step.size.height];
  const next = resizedViewport(base, w, h);
  ctx.startSize ??= { width: cur.width, height: cur.height };
  await withTimeout(page.setViewportSize({ width: w, height: h }), cap(), 'setViewportSize');
  ctx.liveTag = liveSizeTag(ctx.startSize, w, h);
  if (step.settleMs) await passTime(ctx, Math.min(step.settleMs, cap()), { real: true });
  const after = await advance(ctx, step.frames, cap);
  if (after.error) return { ok: false, error: after.error, clock: after.clock };
  const seen = await withTimeout(page.evaluate(() => ({ width: innerWidth, height: innerHeight, orientation: screen.orientation ? screen.orientation.type : null })), cap(), 'reading the new size').catch(() => null);
  const from = sizeText(base);
  ctx.viewport = next;
  const res: StepResult = { ok: true, from, to: sizeText(next), size: next.id, ...(seen ? { inner: { width: seen.width, height: seen.height }, orientation: seen.orientation } : {}), ...after };
  if (next.deviceKept) {
    res.note = `${next.id} is ${isPhoneSize(w, h) ? 'a phone' : 'a desktop'} size, but the page keeps the device it opened with (${base.hasTouch ? 'touch' : 'mouse'}, DPR ${base.deviceScaleFactor}): a live page cannot change it; start a run at ${next.id} (--sizes ${next.id}) for ${isPhoneSize(w, h) ? 'touch and a 2x display' : 'mouse input and a 1x display'}`;
  }
  return res;
}

/**
 * In the page: the tab hidden or shown as a browser would report it. document.visibilityState / hidden / hasFocus()
 * answer for the hidden tab, and the events fire in a browser's order (blur, visibilitychange; then visibilitychange,
 * focus). Self-contained. Showing it again deletes the three overrides (Reflect.deleteProperty, as `delete` does).
 */
const setTabVisibility: (hidden: boolean) => { unchanged?: true; fired: string[]; visibilityState: DocumentVisibilityState } = function setTabVisibility(hidden) {
  const d = document;
  const was = Boolean(window.__pixelriverTabHidden);
  if (was === hidden) return { unchanged: true, fired: [], visibilityState: d.visibilityState };
  const fired = [];
  if (hidden) {
    Object.defineProperty(d, 'visibilityState', { configurable: true, get: () => 'hidden' });
    Object.defineProperty(d, 'hidden', { configurable: true, get: () => true });
    Object.defineProperty(d, 'hasFocus', { configurable: true, writable: true, value: () => false });
    Object.defineProperty(window, '__pixelriverTabHidden', { configurable: true, writable: true, enumerable: false, value: true });
    window.dispatchEvent(new FocusEvent('blur'));
    fired.push('blur');
    d.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    fired.push('visibilitychange');
  } else {
    Reflect.deleteProperty(d, 'visibilityState');
    Reflect.deleteProperty(d, 'hidden');
    Reflect.deleteProperty(d, 'hasFocus');
    window.__pixelriverTabHidden = false;
    d.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    fired.push('visibilitychange');
    window.dispatchEvent(new FocusEvent('focus'));
    fired.push('focus');
  }
  return { fired, visibilityState: d.visibilityState };
};

/**
 * What a visibility step did to the music, from the audio state after it (see readAudioState). Hidden: silent means
 * every AudioContext is suspended or closed, the probe saw music pause and not start again, or the game's
 * <html data-music> says paused, ducked or stopped. Shown: "ducked" is lowered music, not silence (a starter keeps its
 * music ducked behind the pause menu a hidden tab opened), so only suspended contexts, paused or stopped count.
 * Without the probe only a paused, stopped or ducked signal says anything: "playing" cannot see a suspended context.
 */
export function visibilityVerdict(state: string, a: { contexts?: string[]; signal?: string | null; probe?: boolean; musicStarts?: number; paused?: boolean; resumes?: number } | null | undefined) {
  if (!a) return 'audio not measured';
  const contexts = a.contexts ?? [];
  const signal = a.signal ?? null;
  const ducked = signal === 'ducked';
  const off = signal === 'paused' || signal === 'stopped';
  if (a.probe === false) {
    if (off || (ducked && state === 'hidden')) return state === 'hidden' ? 'music paused' : 'music still paused';
    return ducked ? 'audio not measured (<html data-music> ducked; no AudioContext reading)' : 'audio not measured';
  }
  // "stopped" before any start is a starter before its first song (a title screen): there is no music to pause
  if (!((a.musicStarts ?? 0) > 0) && (!signal || signal === 'stopped')) return 'no music started';
  const suspended = contexts.length > 0 && contexts.every((s) => s !== 'running');
  if (state === 'hidden') return suspended || off || ducked || a.paused ? 'music paused' : 'music kept playing';
  // the probe's pause edge also counts a duck, so a ducked signal over a running context is sounding, lowered
  if (suspended || off || (a.paused && !ducked)) return 'music still paused';
  const how = (a.resumes ?? 0) > 0 ? 'music resumed' : 'music playing';
  return ducked ? `${how} (ducked: lowered, as behind a pause menu)` : how;
}

/** A visibility step: hide or show the tab, settle, then read the audio state. */
async function runVisibility(step: Step, ctx: RunCtx, cap: Cap): Promise<StepResult> {
  const r = await withTimeout(ctx.page.evaluate(setTabVisibility, step.state === 'hidden'), cap(), 'visibility');
  if (step.settleMs) await passTime(ctx, Math.min(step.settleMs, cap()), { real: true });
  const audio = await withTimeout(readAudioState(ctx.page), cap(), 'reading the audio state').catch(() => null);
  return { ok: true, state: step.state, fired: r.fired, ...(r.unchanged ? { note: `the tab was already ${step.state}: nothing fired` } : {}), ...(audio ? { audio, verdict: visibilityVerdict(step.state, audio) } : {}) };
}

// --- pad and pointer-hold steps --------------------------------------------------------------------------

/** Animation frames a pad step waits after changing the pad, so the game's rAF pad reader sees the change. */
export const PAD_WAIT_FRAMES = 2;
/**
 * Animation frames the blur step waits before it unfocuses (at most BLUR_WAIT_MS of wall time), so a focus move the page
 * scheduled a frame later (the starters' menus focus their primary button one frame after a screen change) lands first.
 */
export const BLUR_WAIT_FRAMES = 2;
export const BLUR_WAIT_MS = 500;
const BUTTON_INDEX = Object.freeze(Object.fromEntries(PAD_BUTTONS.map((n, i) => [n, i])));

/**
 * Change the stub pad (window.__pixelriverPad, see page-watch.mts padStub), then wait PAD_WAIT_FRAMES animation frames. The
 * clock is paused meanwhile (with the kit), so no game time passes: the frames only let the game's pad reader run. A GPU
 * retake's held page paints no frame by itself: those frames pass on its held time instead (passTime).
 */
async function setPad(ctx: RunCtx, cap: Cap, next: PadChange) {
  const r = await withTimeout(ctx.page.evaluate((n) => (window.__pixelriverPad ? window.__pixelriverPad.set(n) : null), next), cap(), 'setting the pad');
  if (r === null) throw new Error('the stub gamepad is not in this page: it is installed before the game loads, for a script or scenario with a pad step (a page loaded by a goto or reload keeps it)');
  if (ctx.pageTime) await passTime(ctx, PAD_WAIT_FRAMES * PAGE_FRAME_MS);
  else await withTimeout(ctx.page.evaluate((n) => window.__pixelriverPad.frames(n), PAD_WAIT_FRAMES), cap(), `waiting ${PAD_WAIT_FRAMES} animation frames after the pad changed (the page paints no frames: a hidden or frozen tab?)`);
  return r;
}

/**
 * A pad step on the stub standard gamepad: press taps each button in turn (down, wait, tick `frames`, up, wait); hold
 * and stick add to what is held (kept until a release); release lets go of everything; disconnect unplugs it
 * (gamepaddisconnected). Each change waits PAD_WAIT_FRAMES animation frames with the clock paused, then ticks `frames`
 * (wall time without the kit).
 */
async function runPad(step: Step, ctx: RunCtx, cap: Cap): Promise<StepResult> {
  const { page, kit } = ctx;
  if (kit) await callKit(page, 'pause', [], cap());
  const buttons = (names: string[], v: number) => Object.fromEntries(names.map((n) => [BUTTON_INDEX[n], v]));
  let pad: unknown;
  let after: Advance = {};
  if (step.action === 'press') {
    for (const b of step.press) {
      pad = await setPad(ctx, cap, { buttons: buttons([b], 1) });
      after = await advance(ctx, step.frames, cap);
      if (after.error) return { ok: false, error: after.error, clock: after.clock, pad };
      pad = await setPad(ctx, cap, { buttons: buttons([b], 0) });
    }
    return { ok: true, pad, pressed: step.press, ...after };
  }
  if (step.action === 'hold') pad = await setPad(ctx, cap, { buttons: buttons(step.hold, 1), ...(step.stick ? { axes: step.stick } : {}) });
  else if (step.action === 'release') pad = await setPad(ctx, cap, { release: true });
  else pad = await setPad(ctx, cap, { disconnect: true });
  after = await advance(ctx, step.frames, cap);
  if (after.error) return { ok: false, error: after.error, clock: after.clock, pad };
  return { ok: true, pad, ...after };
}

/**
 * Press and hold a real pointer ({"pointer": {"down": …}}), or release the held one ({"pointer": "up"}); the steps in
 * between run with it held (a held-input bug such as a pointer still "down" through a blur). Touch on phone sizes,
 * mouse on desktop ("pointer" overrides). Ticks `frames` after each.
 */
async function runPointerHold(step: Step, ctx: RunCtx, cap: Cap): Promise<StepResult> {
  const { page, kit } = ctx;
  const held = ctx.heldPointer;
  if (step.action === 'up') {
    if (!held) return { ok: false, error: 'no pointer is held: press one first with {"pointer": {"down": "#sel"}} (or [x, y])' };
    if (kit) await callKit(page, 'pause', [], cap());
    try {
      await withTimeout(held.ptr.up(held.at), cap(), `${held.how} release`);
    } finally {
      ctx.heldPointer = null;
      await held.ptr.dispose();
    }
    const after = await advance(ctx, step.frames, cap);
    if (after.error) return { ok: false, error: after.error, clock: after.clock };
    return { ok: true, via: held.how, x: held.at.x, y: held.at.y, heldMs: Date.now() - held.since, ...after };
  }
  if (held) return { ok: false, error: `a ${held.how} pointer is already held at (${held.at.x}, ${held.at.y}): release it with {"pointer": "up"} first` };
  await paintFirst(ctx, cap);
  const pt = await pointFor(page, pressTarget(step), cap);
  if (!pt.ok) return { ok: false, error: pt.error };
  const touch = step.pointer ? step.pointer === 'touch' : Boolean(ctx.viewport?.hasTouch);
  const how = touch ? 'touch' : 'mouse';
  if (kit) await callKit(page, 'pause', [], cap());
  const ptr = touch ? await touchPointer(page) : mousePointer(page);
  try {
    await withTimeout(ptr.down({ x: pt.x, y: pt.y }), cap(), `${how} press`);
  } catch (err) {
    await ptr.dispose();
    throw err;
  }
  ctx.heldPointer = { ptr, how, at: { x: pt.x, y: pt.y }, since: Date.now() };
  const after = await advance(ctx, step.frames, cap);
  if (after.error) return { ok: false, error: after.error, clock: after.clock };
  return { ok: true, via: how, x: pt.x, y: pt.y, hit: pt.hit, held: true, ...after };
}

/** Let go of a pointer a script or scenario left held (best effort, before its page closes). */
async function releaseHeld(ctx: RunCtx | null) {
  const held = ctx?.heldPointer;
  if (!ctx || !held) return false;
  ctx.heldPointer = null;
  await withTimeout(held.ptr.up(held.at), CALL_TIMEOUT_MS, `${held.how} release`).catch(() => {});
  await held.ptr.dispose();
  return true;
}

// --- the event log and bot policies (what the feel contract is measured from) ------------------------------

/** Events one scenario's log keeps; later ones are counted (`truncated`, by name in `truncatedBy`), not kept. */
export const MAX_LOGGED_EVENTS = 20_000;

/**
 * A scenario's event log: every kit event of the run (`{ name, frame, seg, data? }`), taken after each step and each
 * call of a long tick, so the 512-entry ring never drops one between reads. A restore or reload rewinds the game: its
 * events and frames start a new segment (`seg`), so rewound frames are not counted twice.
 */
function newEventLog(clock: Clock | null | undefined): EventLog {
  const at = clock?.frame ?? 0;
  return { frameMs: clock?.fixedDtMs ?? FRAME_MS, lastSeq: 0, seg: 0, segments: [{ from: at, to: at }], events: [], dropped: 0, truncated: 0, truncatedBy: Object.create(null), setups: [] };
}

function newSegment(log: EventLog, frame: number | null | undefined) {
  log.seg += 1;
  log.segments.push({ from: frame ?? 0, to: frame ?? 0 });
}

/** The log's current segment (a log starts with one). */
const lastSegment = (log: EventLog) => log.segments[log.segments.length - 1];

/** The segment's end moves with the newest frame seen; an earlier frame (a restore) starts a new segment. */
function seeFrame(log: EventLog, frame: unknown) {
  if (!finite(frame)) return;
  const s = lastSegment(log);
  if (frame < s.to) newSegment(log, frame);
  else s.to = frame;
}

/** Take the events since the last read into the run's event log (best effort: a page that stopped answering is left as it is). */
async function drainEvents(ctx: RunCtx, clock: Clock | null | undefined, cap?: Cap) {
  const log = ctx.eventLog;
  if (!log) return;
  let r: KitReply<'events'>;
  try {
    r = await callKit(ctx.page, 'events', [log.lastSeq], cap ? cap() : CALL_TIMEOUT_MS);
  } catch {
    return;
  }
  if (!r || !Array.isArray(r.events)) return;
  if (r.nextSeq < log.lastSeq) {
    // rewound (a restore put back an older ring): its events were logged before the snapshot
    newSegment(log, clock?.frame);
    log.lastSeq = r.nextSeq;
    return;
  }
  log.dropped += r.dropped ?? 0;
  for (const e of r.events) {
    seeFrame(log, e.frame);
    if (log.events.length >= MAX_LOGGED_EVENTS) {
      log.truncated += 1;
      log.truncatedBy[e.name] = (log.truncatedBy[e.name] ?? 0) + 1;
    }
    else log.events.push({ name: e.name, frame: e.frame, seg: log.seg, ...(e.data !== undefined ? { data: e.data } : {}) });
  }
  log.lastSeq = r.nextSeq;
  seeFrame(log, clock?.frame);
}

/** A setup (an inject or a stage) just ran: where it ended, the log's segment and newest frame. */
function noteSetup(log: EventLog) {
  log.setups.push({ seg: log.seg, frame: lastSegment(log).to });
}

/** The event log as a result records it: its length in fixed steps (all segments), and the events. */
function eventLogRecord(log: EventLog | undefined) {
  if (!log) return null;
  const frames = log.segments.reduce((n, s) => n + Math.max(0, s.to - s.from), 0);
  return { frameMs: log.frameMs, frames, segments: log.segments.length, dropped: log.dropped, ...(log.truncated ? { truncated: log.truncated, truncatedBy: log.truncatedBy } : {}), setups: log.setups, events: log.events, ...(log.runId ? { runId: log.runId } : {}) };
}

/**
 * A bot step's bookkeeping: the bot running until now ends at `frame`; a started bot is recorded with its privileges and
 * the proof label the CLI works out from them (botProof: never the game's own word for it).
 */
function trackBot(ctx: RunCtx, step: Step, r: { clock?: Clock; stopped?: string | null; privileges?: unknown; id?: unknown }): StepResult {
  const frame = r.clock?.frame ?? null;
  ctx.bots ??= [];
  const open = ctx.bots[ctx.bots.length - 1];
  if (open && open.toFrame === null) open.toFrame = frame;
  if (step.id === null) return { ok: true, stopped: r.stopped ?? null, clock: r.clock, ...(r.stopped ? {} : { note: 'no bot was running' }) };
  const privileges = r.privileges && typeof r.privileges === 'object' ? r.privileges : {};
  const { proof, why } = botProof(privileges);
  const id = typeof r.id === 'string' ? r.id : step.id;
  ctx.bots.push({ id, privileges, proof, ...(why.length ? { why } : {}), fromFrame: frame, toFrame: null });
  return { ok: true, id, privileges, proof, ...(why.length ? { why } : {}), clock: r.clock };
}

/** The run's bots, the one still running closed at the last frame. */
function botsRecord(ctx: RunCtx | null, lastFrame: number | null | undefined) {
  if (!ctx?.bots?.length) return null;
  return ctx.bots.map((b) => (b.toFrame === null ? { ...b, toFrame: lastFrame ?? b.fromFrame } : b));
}

/** Add a legibility reading of the page as it is now to the run's list (when the run collects them). */
async function noteLegibility(ctx: RunCtx, at: string, cap: Cap) {
  if (!ctx.legibility) return;
  const r = await withTimeout(readLegibility(ctx.page, at), cap(), 'legibility').catch(() => null);
  if (r) ctx.legibility.push(r);
}

/**
 * After a reload or goto: wait for the kit again and pause it (with the kit), or let the page settle (without). A GPU
 * retake's new document booted on running page time (releasePageTime, before the load) from where the old one's held
 * time stood; it is held again once the kit is paused, and the run's page time counts that boot.
 */
async function afterNavigation(ctx: RunCtx, cap: Cap) {
  if (ctx.kit) {
    // the game starts again: the time its first start had, never more than the scenario has left
    const left = ctx.timeLeft ? Math.max(1, ctx.timeLeft()) : Infinity;
    await waitForKit(ctx.page, Math.max(cap(), Math.min(ctx.readyMs ?? 0, left)), { signal: ctx.signal });
    const r = await callKit(ctx.page, 'pause', [], cap());
    const held = ctx.pageTime;
    if (held) held.ms = (await holdPageTime(ctx.page, cap)) - held.heldAt;
    // a new document: a new game, with no bot running, whose events count from 0 again
    const open = ctx.bots?.[ctx.bots.length - 1];
    if (open && open.toFrame === null) Object.assign(open, { toFrame: (ctx.eventLog ? lastSegment(ctx.eventLog).to : undefined) ?? open.fromFrame, note: 'stopped by a page load' });
    if (ctx.eventLog) {
      ctx.eventLog.lastSeq = 0;
      newSegment(ctx.eventLog, r?.clock?.frame ?? 0);
    }
    await motionAfterNavigation(ctx, cap, 'page load');
  } else await wallSleep(ctx, PROD_SETTLE_MS);
}

/**
 * The wall-time "until" step: read the page every UNTIL_POLL_MS, with the game clock left as it is (paused in a kit
 * run), until the objective is done, the event has fired since the step began (since `ctx.eventsFrom` when the run
 * keeps an event cursor), or the state predicate holds; at
 * `timeoutMs` (and never past the scenario's own time) it fails, saying what it read last. For loads that outrun game
 * frames: a GLB still decoding, compileAsync still compiling (game frames can reach the check before
 * the load does).
 */
async function runUntil(step: Step, ctx: RunCtx, cap: Cap): Promise<StepResult> {
  const t0 = Date.now();
  const timeoutMs = step.timeoutMs * (ctx.patience?.waits ?? 1);
  const budget = ctx.timeLeft ? Math.max(1, ctx.timeLeft() - 500) : timeoutMs;
  const end = t0 + Math.min(timeoutMs, budget);
  const ev0 = !step.event ? 0 : typeof ctx.eventsFrom === 'number' ? ctx.eventsFrom : ((await callKit(ctx.page, 'events', [0], cap()))?.nextSeq ?? 0);
  let last = 'nothing read yet';
  for (;;) {
    const st = await callKit(ctx.page, 'state', [], cap());
    if (step.objective) {
      const o = (st?.objectives ?? []).find((x) => x.id === step.objective);
      if (!o) return { ok: false, error: `until: objective "${step.objective}" is not declared${st?.objectives?.length ? ` (declared: ${st.objectives.map((x) => x.id).join(', ')})` : ' (the game declares none)'}` };
      if (o.done === true) return { ok: true, hit: true, waitedMs: Date.now() - t0, clock: st.clock };
      last = `objective ${step.objective} done: ${o.done}`;
    }
    if (step.event) {
      const ev = await callKit(ctx.page, 'events', [ev0], cap());
      if ((ev?.events ?? []).some((e) => e.name === step.event)) return { ok: true, hit: true, waitedMs: Date.now() - t0, clock: st?.clock };
      last = `event ${step.event} not fired`;
    }
    if (step.state) {
      const g = gradeExpect({ state: [step.state] }, { state: st, events: [] })[0];
      if (g.ok) return { ok: true, hit: true, waitedMs: Date.now() - t0, value: g.observed, clock: st?.clock };
      last = g.observed;
    }
    if (Date.now() + UNTIL_POLL_MS > end) break;
    await passTime(ctx, UNTIL_POLL_MS, { real: true });
  }
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  // the scenario's time ended before the step's own: it ran out of time, which says nothing of the load yet
  if (budget < timeoutMs && ctx.capText) return { ok: false, hit: false, waitedMs: Date.now() - t0, error: `until: ${secs} of its ${(timeoutMs / 1000).toFixed(0)} s of wall time passed when the scenario ran out of time (${ctx.capText}); last read: ${last}` };
  return { ok: false, hit: false, waitedMs: Date.now() - t0, error: `until: not reached in ${secs} s of wall time (timeout ${(timeoutMs / 1000).toFixed(0)} s; last read: ${last}): the load never finished, or the predicate names the wrong thing` };
}

/** Input steps that pause the kit clock to hold their input over exact frames: a running clock is resumed after them. */
const INPUT_STEPS: ReadonlySet<string> = new Set(['keys', 'click', 'tap', 'drag', 'pad', 'pointer']);

/** What a wait on a paused kit clock is told (the game did not advance while it waited). */
export const PAUSED_WAIT_NOTE = 'the game clock was paused, so the game did not advance: step it with {"tick": n} or {"watch": …}, or start the script with "resume" to play on wall time';

/**
 * Run one parsed step, keeping the kit clock's mode across it: an input step holds its input over exact frames on a
 * paused clock, then gives a clock that was running (a script that said "resume") back to wall time, so its later
 * waits play the game. A wait on a paused clock carries `pausedClock: true` and a note: it only lets wall time pass.
 * @param ctx `kit: false` (--prod) refuses the kit steps and runs input on wall time
 */
export async function runStep(step: Step, ctx: RunCtx): Promise<StepResult> {
  const kit = ctx.kit !== false;
  const running = kit && ctx.clockMode === 'running';
  let res = await runStepOnce(step, ctx);
  if (kit) {
    if (running && INPUT_STEPS.has(step.kind) && ctx.kit !== false) {
      const cap = Math.max(1, Math.min(callMsOf(ctx), ctx.timeLeft ? ctx.timeLeft() : callMsOf(ctx)));
      const r = await callKit(ctx.page, 'resume', [], cap).catch(() => null);
      if (r?.clock) res = { ...res, clock: r.clock, resumed: true };
    }
    if (step.kind === 'wait' && res.ok && ctx.clockMode !== 'running') res = { ...res, pausedClock: true, note: PAUSED_WAIT_NOTE };
    const mode = res.clock?.mode;
    if (mode === 'running' || mode === 'paused') ctx.clockMode = mode;
    else if (step.kind === 'reload' || step.kind === 'goto') ctx.clockMode = 'paused';
  }
  return res;
}

async function runStepOnce(step: Step, ctx: RunCtx): Promise<StepResult> {
  const { page } = ctx;
  const kit = ctx.kit !== false;
  ctx.kit = kit;
  const cap = () => Math.max(1, Math.min(callMsOf(ctx), ctx.timeLeft ? ctx.timeLeft() : callMsOf(ctx)));
  const call = <M extends KitMethod>(m: M, a: unknown[] = []) => callKit(page, m, a, cap());
  if (!kit && KIT_STEPS.includes(step.kind)) {
    return { ok: false, error: `${step.kind} needs the playtest kit, and --prod runs the production build without it: use wait, keys, click, tap, drag, pad, pointer, blur, reload, goto, storage, viewport, visibility and screenshot there, or run this step without --prod` };
  }
  // `inputSettleMs` (the GPU check's retake of a step that failed only on the GPU): before every input or check step,
  // wall time until the reference run's own time there (paceWaitMs), for a menu, overlay or state a CSS transition or
  // setTimeout shows on wall time, which the GPU reaches far sooner than SwiftShader (on its held page time: moved on
  // at once, whatever the machine)
  if (ctx.inputSettleMs && SETTLED_STEPS.includes(step.kind)) await passTime(ctx, Math.min(paceWaitMs(ctx, ctx.inputSettleMs), paceCap(ctx)));
  switch (step.kind) {
    case 'pause':
    case 'resume': {
      const r = await call(step.kind);
      return { ok: true, clock: r.clock };
    }
    case 'tick': {
      const r = await tickChunked(ctx, step.n, cap);
      return okOrError(r, { frames: r.frames, clock: r.clock });
    }
    case 'dilate': {
      const r = await call('dilate', [step.factor]);
      return okOrError(r, { clock: r.clock });
    }
    case 'act':
      return okOrError(await call('act', [step.id, step.params]));
    case 'bot': {
      const r = await call('bot', [step.id, step.params ?? {}]);
      return r?.ok === false ? { ok: false, error: r.error } : trackBot(ctx, step, r ?? {});
    }
    case 'inject':
      return okOrError(await call('inject', [step.name]));
    case 'stage':
      return okOrError(await call('stage', [step.spec]));
    case 'editor':
      return editorStepRun(page, step, cap());
    case 'snapshot':
    case 'restore': {
      const r = await call(step.kind, [step.name]);
      return okOrError(r, { clock: r.clock });
    }
    case 'watch': {
      const r = await watchChunked(ctx, step, cap);
      if (r.ok === false) return { ok: false, error: r.error };
      // a committed scenario's watch that runs out is judged by runScenario (watchRunOut): it never stops the run itself
      return { ok: true, hit: r.hit, frames: r.frames, clock: r.clock, ...(r.firedEvent ? { firedEvent: r.firedEvent } : {}), ...(r.objective ? { objective: r.objective } : {}) };
    }
    case 'until':
      return runUntil(step, ctx, cap);
    case 'keys': {
      // Hold real keys while the clock is paused, tick exactly n frames, release: native input over exact frames.
      // `press`: each key in turn, down for `frames` frames, then up. Without the kit, frames are wall time.
      if (kit) await call('pause');
      const groups: string[][] = step.press ? step.press.map((k: string) => [k]) : [step.down];
      let last: Record<string, unknown> = {};
      for (const group of groups) {
        const held: string[] = [];
        try {
          for (const key of group) {
            await withTimeout(page.keyboard.down(key), cap(), `keyboard.down(${key})`);
            held.push(key);
          }
          if (kit) {
            const r = await tickChunked(ctx, step.frames, cap, `keys ${group.join('+')} for ${countOf(step.frames, 'frame')}`);
            if (r.ok === false) return { ok: false, error: r.error, clock: r.clock };
            last = { frames: r.frames, clock: r.clock };
          } else {
            await wallSleep(ctx, Math.round(step.frames * FRAME_MS));
            last = { heldMs: Math.round(step.frames * FRAME_MS) };
          }
        } finally {
          // sent whatever the page does; a page that answers nothing is not waited for beyond one call's time
          const release = async () => {
            for (const key of held.reverse()) await page.keyboard.up(key).catch(() => {});
          };
          await withTimeout(release(), cap(), 'keyboard.up').catch(() => {});
        }
      }
      return { ok: true, ...last };
    }
    case 'click':
    case 'tap': {
      await paintFirst(ctx, cap);
      const pt = await pointFor(page, pressTarget(step), cap);
      if (!pt.ok) return { ok: false, error: pt.error };
      const touch = step.kind === 'tap' && Boolean(ctx.viewport?.hasTouch);
      if (touch) await withTimeout(page.touchscreen.tap(pt.x, pt.y), cap(), 'touchscreen.tap');
      else await withTimeout(page.mouse.click(pt.x, pt.y), cap(), 'mouse.click');
      const after = await advance(ctx, step.frames, cap);
      if (after.error) return { ok: false, error: after.error, clock: after.clock };
      return { ok: true, x: pt.x, y: pt.y, hit: pt.hit, via: touch ? 'touch' : 'mouse', ...after };
    }
    case 'blur': {
      // First let the page's pending focus moves land (BLUR_WAIT_FRAMES animation frames; menus that focus their primary
      // button one frame after a screen change): a focus landing after the blur would put the next key on a button
      // again. A page that paints no frames (a hidden tab) waits BLUR_WAIT_MS instead. A GPU retake's held page time
      // lets those frames pass first, and the page then waits for none (its frames run only as the run moves its time)
      if (ctx.pageTime) await passTime(ctx, BLUR_WAIT_FRAMES * PAGE_FRAME_MS);
      const wait: [number, number] = ctx.pageTime ? [0, 0] : [BLUR_WAIT_FRAMES, BLUR_WAIT_MS];
      const r = await withTimeout(page.evaluate<{ blurred: string | null }, [number, number]>(blurInPage, wait), cap(), 'blur');
      return { ok: true, blurred: r.blurred };
    }
    case 'reload': {
      if (ctx.audioParts) ctx.audioParts.push(await readAudioStats(page));
      try {
        await releasePageTime(ctx, cap);
        await withTimeout(page.reload({ waitUntil: 'load' }), Math.max(cap(), Math.min(30_000, ctx.timeLeft ? ctx.timeLeft() : 30_000)), 'reload');
        await afterNavigation(ctx, cap);
      } finally {
        // the run's own load: the document it expects from now on, also when the step fails after it (a game that
        // throws while booting from its save keeps its own error, never "the page reloaded by itself")
        await markDocument(ctx, cap());
      }
      return { ok: true, url: page.url() };
    }
    case 'goto': {
      const u = new URL(page.url());
      if (step.path) u.pathname = step.path;
      for (const [k, v] of Object.entries(step.query ?? {})) u.searchParams.set(k, String(v));
      if (ctx.audioParts) ctx.audioParts.push(await readAudioStats(page));
      try {
        await releasePageTime(ctx, cap);
        await withTimeout(page.goto(u.href, { waitUntil: 'load' }), Math.max(cap(), Math.min(30_000, ctx.timeLeft ? ctx.timeLeft() : 30_000)), 'goto');
        await afterNavigation(ctx, cap);
      } finally {
        await markDocument(ctx, cap());
      }
      return { ok: true, url: u.href };
    }
    case 'wait': {
      const ms = ctx.timeLeft ? Math.min(step.ms, Math.max(0, ctx.timeLeft())) : step.ms;
      // a script run's --max-seconds limit ends it there (ctx.signal), and runScript reads the step as cut
      await passTime(ctx, ms, { real: true });
      return { ok: true, waitedMs: ms };
    }
    // a recorded run's input, replayed through the game's input adapter (replay-drive.mts); the fixture is project-relative
    case 'inputs':
      return inputsStep(page, { file: step.file, sha256: step.sha256 }, ctx.root ?? findProjectRoot(process.cwd()), ctx.timeLeft ? ctx.timeLeft() : null);
    case 'storage': {
      const r = await withTimeout(page.evaluate(storageInPage, step.key ?? null), cap(), 'storage');
      return r.error ? { ok: false, error: `localStorage: ${r.error}` } : { ok: true, storage: r.values };
    }
    case 'screenshot': {
      // no outDir (runScenario's options left it out): the step fails with the error path.join(undefined, …) throws
      if (ctx.outDir === undefined) throw new TypeError('The "path" argument must be of type string. Received undefined');
      // after a viewport step the name carries the live size (see liveSizeTag)
      const file = path.join(ctx.outDir, `${ctx.shotPrefix ?? ''}${step.name}${ctx.shotSuffix ?? ''}${ctx.liveTag ?? ''}.png`);
      const own = step.settleMs ?? 0;
      const shotCap = () => Math.max(1, Math.min(SCREENSHOT_TIMEOUT_MS, ctx.timeLeft ? ctx.timeLeft() : SCREENSHOT_TIMEOUT_MS));
      // the GPU check's retake of a frame with a reference to judge against: looks over its page's held time (retakeLooks)
      const k = ctx.screenshots.length;
      if (ctx.looks?.has(k)) {
        const r = await retakeLooks(ctx, ctx.looks, k, own, shotCap);
        writeFileSync(file, r.buf);
        ctx.screenshots.push(file);
        await noteLegibility(ctx, step.name, cap);
        return { ok: true, file, readbackMs: r.readbackMs, looks: r.looks, lookMs: r.lookMs, ...(r.covered ? {} : { looksCut: true }), ...(r.verdict ? { lookVerdict: r.verdict } : {}) };
      }
      // `shotSettleMs` (the GPU check's retake): before every screenshot, wall time until the reference run's own shot
      // time (its step time plus its settle; paceWaitMs), for fades and screens on wall time
      const paced = ctx.shotSettleMs ? paceWaitMs(ctx, ctx.shotSettleMs, { extraMs: own }) : 0;
      if (paced > own) await passTime(ctx, Math.min(paced, paceCap(ctx)));
      else if (own) await passTime(ctx, Math.min(own, cap()));
      // A running kit clock (a script that said "resume") is paused for the readback and runs again after it: a
      // readback takes seconds under software rendering, and the game would play them with no input held, while its
      // key steps play as exact frames (an own settleMs above still plays on wall time, as asked)
      const hold = kit && ctx.clockMode === 'running' ? await call('pause').then(() => true, () => false) : false;
      let clock: Clock | null = null;
      let readbackMs = 0;
      let finished = 0;
      try {
        // a kit-stepped frame: wall-time CSS effects at their end, never a random phase
        finished = kit ? await finishAnimations(page, Math.min(2000, cap())) : 0;
        const t0 = Date.now();
        await withTimeout(page.screenshot({ path: file }), shotCap(), 'screenshot');
        readbackMs = Date.now() - t0;
      } finally {
        if (hold) clock = (await call('resume').catch(() => null))?.clock ?? null;
      }
      ctx.screenshots.push(file);
      await noteLegibility(ctx, step.name, cap);
      return { ok: true, file, readbackMs, ...(finished ? { animationsFinished: finished } : {}), ...(hold ? { heldClock: true, ...(clock ? { clock } : {}) } : {}) };
    }
    case 'drag':
      return runDrag(step, ctx, cap);
    case 'viewport':
      return runViewport(step, ctx, cap);
    case 'visibility':
      return runVisibility(step, ctx, cap);
    case 'pad':
      return runPad(step, ctx, cap);
    case 'pointer':
      return runPointerHold(step, ctx, cap);
    case 'state': {
      const s = await call('state');
      if (!step.path) return { ok: true, state: s };
      const r = resolvePath(s, step.path);
      return r.ok ? { ok: true, path: step.path, value: r.value } : { ok: false, error: `${step.path}: ${r.observed}` };
    }
    case 'expect': {
      const live = await readLive(page, cap());
      if (step.expect.holds) live.holds = await readHoldsFor(page, step.expect.holds, live.state, cap());
      const expectations = gradeExpect(step.expect, live);
      const failed = expectations.filter((e) => !e.ok);
      return failed.length
        ? { ok: false, error: failed.map((f) => `expected ${f.expectation}: ${f.observed}`).join('; '), expectations }
        : { ok: true, expectations };
    }
    case 'motion':
      return motionStep(step, ctx, cap);
    default:
      return { ok: false, error: `unsupported step ${step.kind}` };
  }
}

/**
 * In the page: let `frames` animation frames pass (at most `ms` of wall time; none for 0: a GPU retake let them pass on
 * its held page time first), then unfocus what has focus and focus the body; what had focus (tag#id), or null.
 * Self-contained.
 */
const blurInPage: (wait: [number, number]) => Promise<{ blurred: string | null }> = async ([frames, ms]) => {
  if (frames > 0) await new Promise((done) => {
    const timer = setTimeout(done, ms);
    let left = frames;
    const step = () => {
      if (--left <= 0) {
        clearTimeout(timer);
        done(undefined);
      } else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  const a = document.activeElement;
  const was = a && a !== document.body && a !== document.documentElement ? `${a.tagName.toLowerCase()}${a.id ? `#${a.id}` : ''}` : null;
  if (a && 'blur' in a && typeof a.blur === 'function') a.blur();
  if (document.body && typeof document.body.focus === 'function') document.body.focus();
  return { blurred: was };
};

/** What a storage step reads: localStorage's values (clipped), or why it could not. */
type StorageRead = { values: Record<string, string | null>; error?: undefined } | { error: string; values?: undefined };
/**
 * In the page: localStorage's value for `key`, or its first 100 values, each clipped to 500 characters. Self-contained;
 * `clip` and `values` (the values read) are defaulted parameters the page never passes, so their types live here.
 */
const storageInPage: (key: string | null, clip?: (v: string | null) => string | null, values?: Record<string, string | null>) => StorageRead = (
  key,
  clip = (v) => (typeof v === 'string' && v.length > 500 ? `${v.slice(0, 500)}…` : v),
  values = {},
) => {
  try {
    if (key) return { values: { [key]: clip(localStorage.getItem(key)) } };
    for (let i = 0; i < localStorage.length && i < 100; i++) {
      // a key past the end is null, read as "null" (String(null)), as an index or a getItem argument reads it
      const k = String(localStorage.key(i));
      values[k] = clip(localStorage.getItem(k));
    }
    return { values };
  } catch (e) {
    return { error: String((e && typeof e === 'object' && 'message' in e && e.message) || e) };
  }
};

/** Steps after which the page gets two animation frames before its program log is read (they change what it draws). */
const PAINTED_STEPS = new Set(['tick', 'keys', 'act', 'watch', 'until', 'click', 'tap', 'drag', 'pad', 'pointer', 'bot', 'inject', 'restore', 'viewport', 'stage', 'editor']);
/** The most one step waits for those two frames (a hidden tab paints none and does not wait). */
const PAINT_WAIT_MS = 1000;
/**
 * The longest wait for the program log after a step: a page compiling a relink burst answers only once it is done
 * (a 4-6 s paint on SwiftShader: with a 3 s wait the step would go unlogged and its programs land on
 * the next step, a bare tick).
 */
export const PROGRAM_READ_MS = 10_000;

/**
 * In the page: the program log from record `from` on, the page's time, and what the gate reads as a load: the game's
 * screen key (scene, screen, mode, state and phase in game state, the strings only) and whether loading shows
 * (game.loading, a "loading" scene or screen, or a visible loading screen matching `sel`). Self-contained; the game
 * state's fields are read with Reflect.get (the kit types game state as unknown).
 */
const readProgramLog: (read: [number, string]) => ProgramRead | null = function readProgramLog([from, sel]) {
  const gl = window.__pixelriverGl;
  if (!gl || typeof gl.programs !== 'function') return null;
  const r = gl.programs(from);
  let screen = null;
  let loading = false;
  try {
    const k = window.__playtest;
    const st = k && typeof k.state === 'function' ? k.state() : null;
    const g = st && st.game && typeof st.game === 'object' ? st.game : null;
    if (g) {
      screen = JSON.stringify(['scene', 'screen', 'mode', 'state', 'phase'].map((p) => Reflect.get(g, p)).map((v) => (typeof v === 'string' ? v : null)));
      loading = Reflect.get(g, 'loading') === true || Reflect.get(g, 'scene') === 'loading' || Reflect.get(g, 'screen') === 'loading';
    }
  } catch (e) {}
  if (!loading && sel) {
    try {
      // any visible match counts (a hidden #loading does not mask a visible .loader); the first 8 are looked at
      const list = document.querySelectorAll(sel);
      for (let i = 0; i < list.length && i < 8 && !loading; i++) {
        const b = list[i].getBoundingClientRect();
        if (b.width < 2 || b.height < 2) continue;
        const cs = getComputedStyle(list[i]);
        loading = cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05;
      }
    } catch (e) {}
  }
  return { doc: r.doc, next: r.next, dropped: r.dropped, list: r.list, now: performance.now(), screen, loading };
};
/** What readProgramLog answers: the probe's log from the record asked for, the page's time, the screen key and the loading flag. */
type ProgramRead = { doc: unknown; next: number; dropped?: number; list: GlProgram[]; now: number; screen: string | null; loading: boolean };
/** What drainPrograms gives a step: the programs linked since the last read, the page's time, the screen key, loading. */
type ProgramDrain = { list: GlProgram[]; now: number; screen: string | null; loading: boolean };

/**
 * The GL probe's program records linked since the run last read them (a new document starts its log again), with the
 * page's time, screen key and loading flag (readProgramLog): `{ list, now, screen, loading }`, or null when the page has
 * no probe or does not answer within PROGRAM_READ_MS. `paint`: first let the page paint two animation frames, so what
 * a step changed is drawn, and compiled, inside that step: a game that relinks its lit programs for a new light does so in
 * the game's own frame after the tick (a stepped run with no frame between steps would log them only once the page sits
 * idle, against a later step or none).
 */
export async function drainPrograms(ctx: RunCtx, { paint = false }: { paint?: boolean } = {}): Promise<ProgramDrain | null> {
  const log = ctx.programLog;
  if (!log) return null;
  const left = ctx.timeLeft ? ctx.timeLeft() : PROGRAM_READ_MS;
  const ms = Math.max(1, Math.min(PROGRAM_READ_MS, left));
  // a GPU retake's held page time: its two frames are let pass (they run only as the run moves its time)
  if (paint && ctx.pageTime) await passTime(ctx, 2 * PAGE_FRAME_MS);
  else if (paint) {
    const frames = ctx.page.evaluate(() => new Promise((done) => {
      if (document.hidden || typeof requestAnimationFrame !== 'function') return done(false);
      requestAnimationFrame(() => requestAnimationFrame(() => done(true)));
      return undefined;
    }));
    await withTimeout(frames, Math.min(PAINT_WAIT_MS, ms), 'two animation frames').catch(() => false);
  }
  const read = (from: number) => withTimeout(ctx.page.evaluate<ProgramRead | null, [number, string]>(readProgramLog, [from, LOADING_SELECTOR]), ms, 'program log').catch(() => null);
  let r = await read(log.doc ? log.next : 0);
  if (r && log.doc && r.doc !== log.doc) r = await read(0);
  if (!r || !Array.isArray(r.list)) return null;
  log.doc = r.doc;
  log.next = r.next;
  log.dropped = r.dropped ?? 0;
  return { list: r.list, now: r.now, screen: r.screen ?? null, loading: r.loading === true };
}

/**
 * A step's programs into the run's program log (programFindings reads it), with the kit events the step fired, the
 * screen key and loading flag the read saw. A step whose read timed out (`read` null: the page busy compiling) is still
 * logged, `unread`, with no programs: the gate names it beside the step its programs then come with. When the step
 * after it took the page's time as it began (`ctx.programLog.stepStart`), the programs linked before then go back to it.
 */
export function logPrograms(ctx: { programLog?: ProgramLog }, entry: { i: number | string; kind: string; label: string; events: string[] }, read: ProgramDrain | null): { list: GlProgram[]; late: LoggedStep | null } | undefined {
  const log = ctx.programLog;
  if (!log) return;
  if (!read) {
    log.steps.push({ ...entry, programs: [], unread: true });
    return;
  }
  let list = read.list;
  const prev = log.steps.at(-1);
  const stepStart = log.stepStart;
  if (prev?.unread && finite(stepStart)) {
    const late = list.filter((p) => finite(p.t) && p.t <= stepStart);
    if (late.length) {
      prev.programs = late;
      prev.unread = false;
      prev.late = true;
      list = list.filter((p) => !late.includes(p));
    }
  }
  log.stepStart = undefined;
  log.steps.push({ ...entry, programs: list, ...(read.screen !== null ? { screen: read.screen } : {}), ...(read.loading ? { loading: true } : {}) });
  return { list, late: prev?.late && prev.programs.length && !prev.counted ? prev : null };
}

/** The page's time, for the step after an unread one (its programs are split there); undefined when it does not answer. */
async function pageNow(page: Page, ms: number) {
  return withTimeout(page.evaluate(() => performance.now()), Math.max(1, ms), 'page time').catch(() => undefined);
}

/** The run's program log read by the gate (gl-programs programFindings), or null for a page that linked nothing. */
function glRecord(ctx: RunCtx | null) {
  const log = ctx?.programLog;
  if (!ctx || !log || !log.steps.some((st) => st.programs.length)) return null;
  const f = programFindings(log.steps, { loadEvents: ctx.loadEvents ?? [] });
  return { linked: f.linked, lit: f.lit, compileMs: f.compileMs, ...(log.dropped ? { dropped: log.dropped } : {}), errors: f.errors.map((e) => e.text), warnings: f.warnings.map((w) => w.text), relinks: f.errors.map(({ text, ...rest }) => rest), firstUse: f.warnings.map(({ text, ...rest }) => rest) };
}

/** What a watch or until step waits on, as keys ("event:x", "objective:y"). */
const waitKeys = (s: WaitSpec) => [s.event ? `event:${s.event}` : null, s.objective ? `objective:${s.objective}` : null].filter((k): k is string => Boolean(k));
/** A step as a wait reads it: its kind, and the event or objective it waits on. */
type WaitSpec = { kind?: string; event?: unknown; objective?: unknown };

/**
 * A committed scenario's `watch` that ran out (hit false), judged (failing every run-out would turn
 * healthy scenarios red):
 * - its event already fired in this run, since the last watch on that event (and in this segment: a restore rewinds):
 *   the kit's watch counts only events after it starts, so an event the step before set off (a barrel chain:
 *   the explosion in step 11, its watch at step 22) is a hit: `{ earlier: { frame, step } }`;
 * - a later watch or until step waits on the same event or objective (a long wait split into several watches):
 *   `{ continues: <step index> }`;
 * - else null: it ran out. The run goes on and the scenario's expect stays the judge (a watch is also a bounded wait);
 *   when the scenario then fails, its reason starts with this watch (a load the watch waited for never
 *   comes, and the failure would otherwise read "absent state" two steps later).
 * `events`: the run's event log ({ name, frame, seg }); `from`: the log index after the last watch on the event;
 * `stepOf`: the step each logged event was read after (-1 the inject), to name the step it fired in.
 */
export function watchRunOut(step: WaitSpec, i: number, { specSteps = [], events = [], seg, from = 0, stepOf = [] }: {
  specSteps?: WaitSpec[]; events?: Array<{ name: string; frame: number; seg?: number }>; seg?: number; from?: number; stepOf?: number[];
} = {}):{ earlier: { frame: number; step: number | null } } | { continues: number } | null {
  if (step.event) {
    for (let k = events.length - 1; k >= Math.max(0, from); k--) {
      const e = events[k];
      if (e.name !== step.event || (seg !== undefined && e.seg !== undefined && e.seg !== seg)) continue;
      return { earlier: { frame: e.frame, step: Number.isInteger(stepOf[k]) ? stepOf[k] : null } };
    }
  }
  const mine = new Set(waitKeys(step));
  const j = specSteps.findIndex((s, k) => k > i && (s.kind === 'watch' || s.kind === 'until') && waitKeys(s).some((x) => mine.has(x)));
  return j >= 0 ? { continues: j } : null;
}

/** One consistent reading: state() and the event ring. */
async function readLive(page: Page, timeoutMs: number): Promise<{ state: PlaytestState; events: PlaytestEvent[]; dropped: number; holds?: Awaited<ReturnType<typeof readHoldsFor>> }> {
  const r = await callKit(page, 'state', [], timeoutMs);
  const ev = await callKit(page, 'events', [0], timeoutMs);
  return { state: r, events: ev?.events ?? [], dropped: ev?.dropped ?? 0 };
}

/** The script's `final`: the last state the page gave, never null once the kit was ready. */
function finalOf(state: PlaytestState | null, lastState: PlaytestState | null, lastClock: Clock | null, error: string | null) {
  const s = state ?? lastState;
  if (s) return { clock: s.clock, game: s.game, objectives: s.objectives ?? [], counters: s.counters ?? {}, errors: s.errors ?? { total: 0, recent: [] }, ...(state ? {} : { stale: true, note: `the page did not answer state() at the end${error ? ` (${error})` : ''}; this is the last state a step read` }) };
  if (!lastClock) return null;
  return { clock: lastClock, game: null, objectives: [], counters: {}, errors: { total: 0, recent: [] }, stale: true, note: `the page did not answer state() at the end${error ? ` (${error})` : ''}; only the last clock a step saw is known` };
}

/**
 * Run a script (steps against one fresh page). Never throws for game-side problems: every step's
 * outcome is recorded; `ok` is false when any step failed or the kit was unavailable.
 * `prod`: the page is the production build without the kit (no URL flags; kit steps refused).
 * `viewport` picks the size; `shotSuffix` ("-phone-portrait") is added to every screenshot name (then "@WxH" after a
 * viewport step changed the size: see liveSizeTag). The GPU check's retake (runScenario takes these too): `paceTo`
 * (paceOf of the reference run) and `shotSettleMs`, before every screenshot, wait until this run's wall time reaches the
 * reference's own time there and at least `shotSettleMs` (paceWaitMs); `inputSettleMs` does the same before every
 * input or check step (SETTLED_STEPS); `looks` (the reference's frames and a judge) looks at each shot that has a
 * reference over that time instead (retakeLooks). Each step records `at`: its start, in ms after the page was ready
 * (its kit answered; under `prod`, loaded), the moment a retake's pace counts from.
 * `staticBuild`: the target serves files as they are (a preview build, a static folder): nothing but the game reloads
 * the page. Under --prod a new document is a navigation the game made (a multi-page game's Play link): the step notes
 * it (`navigated`) and the run goes on, as there is no kit state to lose and no dev server to reload it.
 * `at` ({ shot, onShot }, pixelriver scene variants): once the screenshot step named `shot` succeeds, `onShot({ page, ctx,
 * step, file, steps })` works on the live page (clock paused, seed fixed; `steps`: the steps run so far, a failed one
 * among them included) and the run stops there; the result carries `stoppedAt` (the step, the steps skipped) and
 * `atResult` (what onShot returned, or { error } when it threw).
 * The first step the page runs out of time on (a screenshot, a kit call), and a screenshot that timed out and stopped
 * the run (`captureStalled`) when that is a later step, have the page asked, while it is still open, for the CSS
 * filters over its canvas (playtest.mts readCanvasFilters, at most 5 s each; the screen may have changed between the
 * two). Each step whose reading named any carries it (`canvasFilters`); `captureStalled` carries its own reading, or
 * the earlier one when its own named none; the result carries every reading as one list (mergeCanvasFilters).
 * `stopAt` (a run's --max-seconds limit, playtest.mts TimeLimit): no step starts after it, and a step still running then
 * is cut: the page is closed under it, which ends the page calls it waits on, and its waits in Node (a wait, a hold on
 * wall time) end there too (RunCtx `signal`). A cut step is not recorded (what it did so far is no check of it), the
 * run reads no final state from a closed page (only the last state a step read), and the result carries `cutAt` (the
 * step, the steps not run: not checked, never passed) with `ok` false. A run cut before its page was ready has no step
 * and no error.
 * `loaderWaitMs` (pictures for a judge or a look, kit runs only): a loader still on screen before the first step or
 * before a screenshot is waited out, at most that long in all, the game getting a few frames between two looks
 * (waitOutLoader); a screenshot taken with one still up says so on its step (`loader`). Such a run also stops at the
 * first step that ran out of time on a page that then answers nothing at all, and says so.
 * `readyMs`: how long the game may take to start (startLimit), within `stopAt` as everything else is.
 */
export async function runScript(browser: Browser, baseUrl: string, script: { steps: Step[] }, { outDir, seed = 1, viewport = DEFAULT_VIEWPORT, shotSuffix = '', prod = false, audio = true, shotSettleMs = 0, inputSettleMs = 0, paceTo = null, looks = null, staticBuild = false, at = null, root = null, stopAt = null, loaderWaitMs = 0, readyMs = CALL_TIMEOUT_MS }: {
  outDir: string; seed?: number; viewport?: Viewport; shotSuffix?: string; prod?: boolean; audio?: boolean; shotSettleMs?: number; inputSettleMs?: number;
  paceTo?: Pace | null; looks?: Looks | null; staticBuild?: boolean; root?: string | null;
  at?: { shot: string; onShot: (live: { page: Page; ctx: RunCtx; step: Step; file: unknown; steps: StepRecord[] }) => unknown } | null;
  stopAt?: number | null; loaderWaitMs?: number; readyMs?: number;
}) {
  const started = Date.now();
  const url = prod ? baseUrl : kitUrl(baseUrl, { seed, paused: true });
  const steps: StepRecord[] = [];
  const screenshots: string[] = [];
  let session: Awaited<ReturnType<typeof openKitPage>> | null = null;
  let error: string | null = null;
  let final: ReturnType<typeof finalOf> = null;
  let audioBlock: ReturnType<typeof summarizeAudio> | null = null;
  let lastState: PlaytestState | null = null;
  let lastClock: Clock | null = null;
  let kitReady = false;
  const readings: LegibilityRead[] = [];
  const resizes: Array<{ i: number; from: unknown; to: unknown }> = [];
  let ctx: RunCtx | null = null;
  let loadMs: number | null = null;
  let capture: Awaited<ReturnType<typeof readCapture>> | null = null;
  let stoppedAt: { step: number; shot: string; skipped: string[] } | null = null;
  let atResult: unknown = null;
  // a screenshot that timed out: the run stopped there (every later capture would time out behind it), with the CSS
  // filters over the canvas the page showed then (scenarios.mts captureStalledText names them as the likely cost)
  let captureStalled: { step: number; error: string; skipped: string[]; canvasFilters?: CanvasFilter[] } | null = null;
  // a reload or goto that found no usable kit (KitUnavailable): the run stopped there, with that as its failure, since
  // every later kit step would ask a page without one (and report the kit "disappeared", waiting for a load to settle)
  let kitGone: string | null = null;
  // a picture run's page that answers nothing any more (an endless loop in the game): the run stopped there, unread
  let stuck = false;
  // the CSS filters over the canvas, read while the page is still open at the first step it ran out of time on and at a
  // screenshot that stalled (playtest.mts readCanvasFilters: a backdrop blur over the canvas starves a software
  // renderer, which a busy machine only makes worse): each reading that answered
  const filterReads: CanvasFilter[][] = [];
  let filtersRead = false;
  // the --max-seconds limit (`stopAt`): where it cut the run (the step, the steps not run), whether it closed the page
  // under a step, and whether the steps still run (after them the readings are capped by their own time-outs)
  let cutAt: { step: number; skipped: string[] } | null = null;
  // set by the limit's timer as well as here (an object: its field is read after awaits, never narrowed away)
  const limitState = { closed: false, stepping: true };
  // what the limit's timer aborts: the steps' waits in Node (RunCtx signal), which closing the page does not end
  const limitAbort = stopAt === null ? null : new AbortController();
  const limitTimer = stopAt === null ? null : setTimeout(() => {
    if (!limitState.stepping) return;
    limitState.closed = true;
    limitAbort?.abort();
    void session?.context.close().catch(() => {});
  }, Math.max(0, stopAt - Date.now()));
  const pastLimit = () => limitState.closed || (stopAt !== null && Date.now() >= stopAt);
  const cutFrom = (i: number) => ({ step: i, skipped: script.steps.slice(i).map(describeStep) });
  let loaderLeft = loaderWaitMs;
  try {
    // the GPU check's retake (`looks`) runs its page on a clock it holds from its first step (holdPageTime)
    const pageClock = Boolean(looks) && !prod;
    // the page's load ends a second after the limit at most (its own cap is PAGE_LOAD_MS or readyMs): the limit's timer has
    // marked the run cut by then, so a load the limit ended is a cut, never "the page did not load"
    session = await openKitPage(browser, url, { viewport, audio, pad: script.steps.some((s) => s.kind === 'pad'), freezeHmr: !prod, pageClock, timeoutMs: untilStop(Math.max(PAGE_LOAD_MS, readyMs) - 1000, stopAt) + 1000 });
    // the limit passed while the page opened (its timer found no page to close): the page is closed here
    if (pastLimit()) {
      limitState.closed = true;
      await session.context.close().catch(() => {});
      throw new Error('cut by the --max-seconds limit');
    }
    if (!prod) {
      // its wait for the kit (which reads on through a closed page) ends at the limit too
      await waitForKit(session.page, untilStop(readyMs, stopAt));
      loadMs = Date.now() - started;
      // the waits for a reload at boot end at the limit (the pause call itself ends as the limit closes the page; a
      // time-out of its own at the limit could fire first and read as the game's failure)
      await firstPause(session.page, () => CALL_TIMEOUT_MS, () => untilStop(readyMs, stopAt), { readyMs });
      kitReady = true;
      if (script.steps.some((st) => st.kind === 'screenshot')) await warmCapture(session.page);
    } else {
      loadMs = Date.now() - started;
      await sleep(PROD_SETTLE_MS);
    }
    // the steps' times (and a retake's pace) count from the page's ready moment, not from opening it
    const ready = started + loadMs;
    const stepStarts: Record<string, number> = {};
    ctx = { page: session.page, outDir, screenshots, viewport, kit: !prod, shotSuffix, shotSettleMs, inputSettleMs, paceTo, looks, staticBuild, started: ready, stepStarts, audioParts: audio ? [] : null, legibility: readings, loads: session.loads, root, readyMs, signal: limitAbort?.signal ?? null };
    // the document the steps run on: a load the script did not ask for fails the step it lands in and stops the run
    await markDocument(ctx);
    // a retake: the page's time held from here, before anything a step sets off; its ready moment in that time (until
    // the hold the page's clock ran with the machine's)
    if (pageClock) {
      const heldAt = await holdPageTime(session.page, () => STEP_TIMEOUT_MS);
      ctx.pageTime = { ms: 0, heldAt };
      ctx.started = ready - heldAt;
    }
    for (let i = 0; i < script.steps.length; i++) {
      // past the limit no step starts
      if (pastLimit()) {
        cutAt = cutFrom(i);
        break;
      }
      const step = script.steps[i];
      const t0 = Date.now();
      ctx.stepIndex = i;
      stepStarts[i] = ctx.pageTime ? ctx.pageTime.ms : t0;
      let res: StepResult;
      // a picture for a judge or a look: a loader still up is waited out before the first step and before each picture
      let loader: string | null = null;
      if (loaderWaitMs && !prod && (i === 0 || step.kind === 'screenshot')) {
        const { page } = session;
        const from = Date.now();
        loader = await waitOutLoader(page, loaderLeft, () => callKit(page, 'tick', [LOADER_TICKS]).catch(() => null));
        loaderLeft = Math.max(0, loaderLeft - (Date.now() - from));
      }
      try {
        res = await runStep(step, ctx);
        if (loader && res.ok && step.kind === 'screenshot') res = { ...res, loader };
        // a retake's held page time: two of its animation frames pass after a step that changes what the page draws, so
        // what the step set off for the page's next frame or a 0 ms timer (a menu a click shows a frame later) runs
        // before the next step reads or presses the page, as the machine's time between two calls lets it in any other
        // run (runScenario's program read lets the same two pass: drainPrograms `paint`)
        if (res.ok && ctx.pageTime && PAINTED_STEPS.has(step.kind)) await passTime(ctx, 2 * PAGE_FRAME_MS);
      } catch (err) {
        res = { ok: false, error: errorText(err) };
        if (err instanceof KitUnavailable) kitGone = errorText(err);
      }
      // a step the limit reached while it ran (its page closed and its waits ended under it): not checked, so it is not
      // recorded, never as failed
      if (pastLimit()) {
        cutAt = cutFrom(i);
        break;
      }
      if (prod) {
        // the production build: a new document is the game's own navigation, noted, never a failure
        const went = await prodNavigation(ctx);
        if (went) res = { ...res, navigated: went };
      } else {
        const moved = await unexpectedLoad(ctx, { waitMs: !res.ok && DIED_WITH_PAGE.test(res.error ?? '') ? LOAD_SETTLE_MS : 0 });
        if (moved) res = { ...res, ok: false, error: moved.error, reloaded: moved.by };
      }
      // pictures for a judge or a look: a page still silent after a step that ran out of time is stuck in its own code, and
      // every later step would only wait for it
      if (loaderWaitMs && !res.ok && PAGE_OUT_OF_TIME.test(res.error ?? '') && (await stopsAnswering(session.page, CALL_TIMEOUT_MS))) {
        stuck = true;
        kitGone = stuckText(CALL_TIMEOUT_MS);
        res = { ...res, error: `${res.error}; ${kitGone}` };
      }
      // the page closed by the limit while the step's load check read it
      if (limitState.closed) {
        cutAt = cutFrom(i);
        break;
      }
      if (res.clock) lastClock = res.clock;
      if (res.state && typeof res.state === 'object') lastState = res.state;
      if (step.kind === 'viewport' && res.ok) resizes.push({ i, from: res.from, to: res.to });
      steps.push({ i, step: describeStep(step), kind: step.kind, ...res, at: t0 - ready, ms: Date.now() - t0 });
      if (!res.ok && (res.reloaded || kitGone || /disappeared during|the page reloaded|context was destroyed/.test(res.error ?? ''))) break;
      // a screenshot that timed out: the renderer is starved (a busy machine, a heavy page on SwiftShader, a filter over
      // the canvas), and every later step would fail behind it, so the run stops here and says so in one line
      // (scenarios.mts formatScript)
      const stalled = !res.ok && step.kind === 'screenshot' && SHOT_STALLED.test(res.error ?? '');
      // the page's filters now: at the first time-out, and again at the stall (an earlier time-out may have read another
      // screen: a title before a blurred settings screen)
      let atStep: CanvasFilter[] | null = null;
      if (stalled || (!res.ok && !filtersRead && PAGE_TIMED_OUT.test(res.error ?? ''))) {
        filtersRead = true;
        atStep = await readCanvasFilters(session.page);
        if (atStep?.length) steps[steps.length - 1] = { ...steps[steps.length - 1], canvasFilters: atStep };
      }
      if (stalled) {
        // this page's own reading, else what it showed at the earlier time-out
        const filters = atStep?.length ? atStep : mergeCanvasFilters(...filterReads);
        captureStalled = { step: i, error: res.error ?? 'screenshot timed out', skipped: script.steps.slice(i + 1).map(describeStep), ...(filters.length ? { canvasFilters: filters } : {}) };
      }
      if (atStep) filterReads.push(atStep);
      if (stalled) break;
      if (at && res.ok && step.kind === 'screenshot' && step.name === at.shot) {
        stoppedAt = { step: i, shot: at.shot, skipped: script.steps.slice(i + 1).map(describeStep) };
        atResult = await Promise.resolve(at.onShot({ page: session.page, ctx, step, file: res.file, steps: steps.slice() })).catch((err: unknown) => ({ error: errorText(err).split('\n')[0] }));
        break;
      }
    }
    // the steps are done: the limit closes no page from here (the readings below are capped by their own time-outs)
    limitState.stepping = false;
    if (limitTimer) clearTimeout(limitTimer);
    // a page the limit closed after the last step was recorded: what is left is the end of the run
    if (limitState.closed && !cutAt) cutAt = cutFrom(steps.length);
    // a page the limit closed has nothing to read: the final state is the last one a step read
    if (limitState.closed) throw new Error('cut by the --max-seconds limit');
    // a load the last step set off (a deferred location.reload()) before the final state is read: that state would be
    // a fresh game's, so the last step fails
    if (!prod && steps.length && !steps[steps.length - 1].reloaded) {
      const moved = await unexpectedLoad(ctx);
      const last = steps[steps.length - 1];
      if (moved) steps[steps.length - 1] = { ...last, ok: false, error: last.ok ? moved.error : `${last.error}; ${moved.error}`, reloaded: moved.by };
    }
    if (!captureStalled && !stuck) await noteLegibility(ctx, 'end', () => CALL_TIMEOUT_MS);
    if (!prod) {
      // a page that has no usable kit is not asked: why is the error of the step that found it so
      let endError: string | null = kitGone;
      const state = kitGone
        ? null
        : await callKit(session.page, 'state').catch((err: unknown) => {
            endError = errorText(err).split('\n')[0];
            return null;
          });
      final = finalOf(state, lastState, lastClock, endError);
    }
    // A reload or goto starts a new document: the audio of every document of the run is added up (audioParts is a
    // list whenever `audio` is on)
    if (audio) audioBlock = summarizeAudio(mergeAudioRaw([...(ctx.audioParts ?? []), await readAudioStats(session.page)]), session.audioRequests, url);
    // the kit steps the game's clock (ticks run frames at once): the mix it read is not the one a player hears
    if (!prod && audioBlock && 'mix' in audioBlock && audioBlock.mix) audioBlock = { ...audioBlock, mix: { ...audioBlock.mix, stepped: true } };
  } catch (err) {
    if (pastLimit()) {
      // past the limit (the page closed while it opened, under a step or at the end, or a wait for the page that ended
      // there): a cut, no error of the game's
      if (!cutAt) cutAt = cutFrom(steps.length);
      if (kitReady) final = finalOf(null, lastState, lastClock, `the run's --max-seconds limit closed the page before its final state was read`);
    } else {
      error = errorText(err);
      if (kitReady) final = finalOf(null, lastState, lastClock, error);
    }
  } finally {
    limitState.stepping = false;
    if (limitTimer) clearTimeout(limitTimer);
    await releaseHeld(ctx).catch(() => {});
    if (session) capture = await readCapture(session.page, { loadMs, steps, totalMs: Date.now() - started });
    if (session) await session.context.close().catch(() => {});
  }
  const failed = steps.filter((s) => !s.ok);
  const legibility = mergeLegibility(readings);
  const uiSystem = mergeUiSystem(readings);
  const bots = botsRecord(ctx, final?.clock?.frame ?? lastClock?.frame);
  // the hot reloads the page held back (a run that a reload stopped held nothing back: it says why it stopped)
  const held = steps.some((s) => s.reloaded) ? null : heldReloads(ctx);
  const canvasFilters = mergeCanvasFilters(...filterReads);
  return {
    // a run the limit cut is never ok: the steps it did not run were not checked
    ok: !error && failed.length === 0 && !cutAt,
    ...(bots ? { bots } : {}),
    url,
    seed,
    mode: prod ? 'production' : 'kit',
    ...(error ? { error } : {}),
    ...(cutAt ? { cutAt } : {}),
    ...(held ? { hotReloadsHeld: held } : {}),
    steps,
    failedSteps: failed.map((s) => s.i),
    final: final ? { clock: final.clock, game: final.game, objectives: final.objectives, counters: final.counters, errors: final.errors, ...(final.stale ? { stale: true, note: final.note } : {}) } : null,
    pageErrors: session?.pageErrors ?? [],
    consoleErrors: session?.consoleErrors ?? [],
    consoleWarnings: session?.consoleWarnings ?? [],
    failedRequests: session?.failedRequests ?? [],
    ...(audioBlock ? { audio: audioBlock } : {}),
    ...(resizes.length ? { resizes } : {}),
    ...(legibility ? { legibility } : {}),
    ...(uiSystem ? { uiSystem } : {}),
    ...(capture ? { capture } : {}),
    ...(stoppedAt ? { stoppedAt, atResult } : {}),
    ...(captureStalled ? { captureStalled } : {}),
    // the CSS filters over the canvas when a step ran out of time on the page, every reading's (a critic packet's key
    // state names them)
    ...(canvasFilters.length ? { canvasFilters } : {}),
    screenshots,
    durationMs: Date.now() - started,
  };
}

/**
 * A scenario's first kit call (pause) on a fresh page. A reload the dev server sent while the page still booted (one
 * that names no file, a dependency re-optimize, which the hot-reload freeze lets through until the kit is ready; or a
 * dev server too old to name the file it reloads for) commits during this call and destroys its document: the run then
 * waits for the new document's kit, once, and pauses that one, so a reload at boot costs a few seconds instead of a red
 * run. A second reload there fails the call as it is (failureCategory files it under the environment, with the
 * --preview advice).
 */
export async function firstPause(page: Page, cap: () => number, timeLeft: () => number, { settleMs = LOAD_SETTLE_MS, readyMs = CALL_TIMEOUT_MS }: { settleMs?: number; readyMs?: number } = {}) {
  try {
    return await callKit(page, 'pause', [], cap());
  } catch (err) {
    if (err instanceof KitTimeout || !DIED_WITH_PAGE.test(errorText(err))) throw err;
    await sleep(Math.min(settleMs, Math.max(1, timeLeft())));
    await waitForKit(page, Math.min(readyMs, Math.max(1, timeLeft())));
    return callKit(page, 'pause', [], cap());
  }
}

/**
 * The capture block of a run: sizes, DPR, render targets and the GL counts read from the page as it ends, and
 * the time split of `steps` (each with `ms`). Never throws; a page that does not answer within 3 s gives the split alone.
 */
async function readCapture(page: Page, { loadMs, steps, totalMs }: { loadMs: number | null; steps: StepRecord[]; totalMs: number }) {
  const d = await withTimeout(readCaptureDiagnostics(page), 3000, 'capture diagnostics').catch(() => null);
  return captureBlock(d, timingSplit({ loadMs, steps, gl: d?.gl ?? null, totalMs }));
}

/**
 * Run one committed scenario on a fresh page: load (paused, seeded) → ready → inject → steps →
 * grade. pass | fail | skipped (could not run: never a pass). The GPU check's retake options (`shotSettleMs`,
 * `inputSettleMs`, `paceTo`, `looks`) and `staticBuild` are runScript's. At the end the three probe's rigs are read
 * (`rig`) and flagged ones get close-ups in `outDir` (closeupPrefix names them); `rigCloseups: false` (the GPU check's
 * replays: up to 4 close-ups of up to 10 s each, already taken by the main run) reads the rigs without them.
 * `readyMs`: how long the game may take to start (its page's load, then its kit ready). The scenario's own cap is for its
 * steps: a start past CALL_TIMEOUT_MS takes nothing from them (how long a start may take is `pixelriver perf hitch`'s
 * check). `patience`: the longer waits of a run again alone.
 */
export async function runScenario(browser: Browser, baseUrl: string, spec: ScenarioSpec, { outDir, scenarioTimeoutMs = SCENARIO_TIMEOUT_MS, readyMs = CALL_TIMEOUT_MS, patience = null, shotPrefix, shotSuffix = '', viewport = DEFAULT_VIEWPORT, size, refusedRetryMs = REFUSED_RETRY_MS, coverage = false, shotSettleMs = 0, inputSettleMs = 0, paceTo = null, looks = null, staticBuild = false, loadEvents = [], rigCloseups = true, root = null, motion = null }: {
  outDir?: string; scenarioTimeoutMs?: number; readyMs?: number; patience?: Patience | null; shotPrefix?: string; shotSuffix?: string; viewport?: Viewport; size?: string; refusedRetryMs?: number; coverage?: boolean;
  shotSettleMs?: number; inputSettleMs?: number; paceTo?: Pace | null; looks?: Looks | null; staticBuild?: boolean; loadEvents?: unknown[]; rigCloseups?: boolean; root?: string | null;
  /** pixelriver/motion.json as the suite read it, for the scenario's motion steps (null: no file). */
  motion?: MotionDefsLoad;
} = {}): Promise<ScenarioOutcome> {
  const started = Date.now();
  // a start may take the ready limit on top of the scenario's own time; once the game is ready, what the start took past
  // CALL_TIMEOUT_MS is given back to the steps
  let deadline = started + scenarioTimeoutMs + Math.max(0, readyMs - CALL_TIMEOUT_MS);
  const timeLeft = () => deadline - Date.now();
  const capText = `scenario exceeded ${scenarioTimeoutMs / 1000} s`;
  const seed = spec.seed ?? 1;
  const base = { name: spec.name, ...(size ? { size } : {}), ...(spec.proves ? { proves: spec.proves } : {}), seed };
  const steps: StepRecord[] = [];
  const screenshots: string[] = [];
  const readings: LegibilityRead[] = [];
  const resizes: Array<{ i: number; from: unknown; to: unknown }> = [];
  let session: Awaited<ReturnType<typeof openKitPage>> | null = null;
  let ctx: ScenarioCtx | null = null;
  let loadMs: number | null = null;
  // the step running now: a failure is filed under its kind (a screenshot that times out is a capture problem)
  let current: { i: number; kind: string } | null = null;
  // what a reload found outside a step's own check is reported under (the inject, a step, the final reading)
  let where = '';
  // a step that failed, while the checks after it run: when the scenario's time ends in them, its reason stands
  let stepFailed: { i: number; step: Step; res: StepResult; t0: number; at: number } | null = null;
  let outcome: ScenarioOutcome | undefined;
  const done = (status: ScenarioOutcome['status'], extra: DoneExtra) => {
    const legibility = mergeLegibility(readings);
    const uiSystem = mergeUiSystem(readings);
    // what the page logged, so a capture of this run is refused as evidence when it was not clean (evidence.mts)
    const logged = {
      ...(session?.pageErrors?.length ? { pageErrors: session.pageErrors } : {}),
      ...(session?.consoleErrors?.length ? { consoleErrors: session.consoleErrors } : {}),
      ...(session?.consoleWarnings?.length ? { consoleWarnings: session.consoleWarnings } : {}),
      ...(session?.failedRequests?.length ? { failedRequests: session.failedRequests } : {}),
    };
    // the bots that played (with proof labels) and the events, for the feel contract (feel.mts recordFeel)
    const log = eventLogRecord(ctx?.eventLog);
    const bots = botsRecord(ctx, ctx?.eventLog ? lastSegment(ctx.eventLog).to : undefined);
    // the motion trace (partial when the run stopped before its end), linked to the event log by the run ID
    const motionTrace = motionRecord(ctx?.motionRun);
    const at = status === 'fail' && current ? { failedStep: current } : {};
    // the dev server's hot reloads the page held back: the run tested the code it loaded, not those edits
    const held = status === 'skipped' || extra?.reloaded ? null : heldReloads(ctx);
    const gl = status === 'skipped' ? null : glRecord(ctx);
    // a watch that ran out before a failure is its likely cause: the reason starts with it
    const ranOut = status === 'skipped' ? [] : ctx?.ranOut ?? [];
    if (status === 'fail' && ranOut.length && extra?.reason) {
      const w = ranOut[0];
      extra = { ...extra, reason: `step ${w.i} (${w.step}) ran out first (frame ${w.frame ?? '?'}), so the steps after it ran without it; then: ${extra.reason}` };
    }
    outcome = { ...base, status, ...extra, ...at, ...(ranOut.length ? { watchRanOut: ranOut } : {}), ...(gl ? { glPrograms: gl } : {}), steps, screenshots, ...(resizes.length ? { resizes } : {}), ...(legibility ? { legibility } : {}), ...(uiSystem ? { uiSystem } : {}), ...logged, ...(bots ? { bots } : {}), ...(log ? { eventLog: log } : {}), ...(motionTrace ? { motion: motionTrace } : {}), ...(held ? { hotReloadsHeld: held } : {}), durationMs: Date.now() - started };
    return outcome;
  };
  try {
    try {
      // a visibility step's music verdict needs the audio probe (AudioContext states), not just <html data-music>
      const audio = spec.steps.some((s) => s.kind === 'visibility');
      const pad = spec.steps.some((s) => s.kind === 'pad');
      // the GPU check's retake (`looks`) runs its page on a clock it holds from the inject on (holdPageTime)
      session = await openKitPage(browser, kitUrl(baseUrl, { seed, paused: true }), { timeoutMs: Math.min(Math.max(PAGE_LOAD_MS, readyMs), timeLeft()), viewport, audio, pad, refusedRetryMs, coverage, pageClock: Boolean(looks) });
      await waitForKit(session.page, Math.min(readyMs, timeLeft()));
      loadMs = Date.now() - started;
      deadline = started + scenarioTimeoutMs + Math.max(0, loadMs - CALL_TIMEOUT_MS);
      if (spec.steps.some((st) => st.kind === 'screenshot')) await warmCapture(session.page, Math.min(5000, timeLeft()));
    } catch (caught) {
      // a module that failed to load (Vite answers 500 for a syntax or import error, 404 for a missing file) stops the
      // game before its kit loads: say that first, not only "the playtest kit is absent"
      const thrown = fields(caught);
      // its category only when it is a string (KitUnavailable and gameFault's CliError set one)
      const err = { message: thrown.message, category: typeof thrown.category === 'string' ? thrown.category : null };
      const broken = /kit is absent|never became ready|stopped answering while it started/.test(String(err?.message ?? '')) ? moduleLoadFailures(session?.failedRequests) : [];
      // the page's load or the kit's start ran into the scenario's own deadline (a wait it bounded ended with no answer,
      // and no module failed): the scenario ran out of time, in the words a step past the cap gives, never a skip that
      // names a cut wait as the page's
      if (!broken.length && caught instanceof KitUnavailable && caught.ranOut && timeLeft() <= 0) return done('fail', { reason: `timed out: ${capText}` });
      return done('skipped', { skipCategory: err?.category ?? 'game', reason: `could not run: ${broken.length ? `${moduleFailureText(broken)}; so ` : ''}${errorText(caught)}` });
    }
    const { page } = session;
    const cap = () => {
      const left = timeLeft();
      if (left <= 0) throw new KitTimeout(capText);
      return Math.min(patience?.callMs ?? CALL_TIMEOUT_MS, left);
    };
    const paused = await firstPause(page, cap, timeLeft, { readyMs });
    // the steps' times (and a retake's pace) count from the page's ready moment, not from opening it
    const ready = started + loadMs;
    const stepStarts: Record<string, number> = {};
    ctx = { page, outDir, shotPrefix: shotPrefix ?? `${fileSafeName(spec.name)}-`, shotSuffix, shotSettleMs, inputSettleMs, paceTo, looks, staticBuild, started: ready, stepStarts, screenshots, timeLeft, capText, readyMs, patience, viewport, kit: true, legibility: readings, eventLog: newEventLog(paused?.clock), loads: session.loads, watchFrom: new Map(), stepOfEvent: [], ranOut: [], loadEvents, programLog: { doc: null, next: 0, dropped: 0, steps: [] }, root, ...(spec.steps.some((st) => st.kind === 'motion') ? { motionRun: newMotionRun(motion) } : {}) };
    // what linked while the game booted: the load every later step is compared with
    logPrograms(ctx, { i: 'boot', kind: 'boot', label: 'boot', events: [] }, await drainPrograms(ctx));
    // the document the scenario runs on: a load it did not ask for fails the step it lands in (unexpectedLoad)
    await markDocument(ctx, cap());
    // a retake: the page's time held from here, before the inject and anything a step sets off; its ready moment in it
    // (until the hold the page's clock ran with the machine's)
    if (looks) {
      const heldAt = await holdPageTime(page, timeLeft);
      ctx.pageTime = { ms: 0, heldAt };
      ctx.started = ready - heldAt;
    }
    if (spec.inject) {
      const t0 = Date.now();
      stepStarts[-1] = ctx.pageTime ? ctx.pageTime.ms : t0;
      where = `inject "${spec.inject}" failed: `;
      const r = await callKit(page, 'inject', [spec.inject], cap());
      const ev0 = ctx.eventLog.events.length;
      await drainEvents(ctx, r?.clock, cap);
      noteSetup(ctx.eventLog);
      while (ctx.stepOfEvent.length < ctx.eventLog.events.length) ctx.stepOfEvent.push(-1);
      const injected = await drainPrograms(ctx, { paint: true });
      logPrograms(ctx, { i: -1, kind: 'inject', label: `inject ${spec.inject}`, events: ctx.eventLog.events.slice(ev0).map((e) => e.name) }, injected);
      const ip = stepPrograms(injected?.list);
      steps.push({ i: -1, step: `inject ${spec.inject}`, kind: 'inject', ok: r.ok !== false, ...(r.ok === false ? { error: r.error } : {}), ...(ip ? { programs: ip } : {}), at: t0 - ready, ms: Date.now() - t0 });
      if (r.ok === false) return done('fail', { reason: `inject "${spec.inject}" failed: ${r.error}` });
    }
    for (let i = 0; i < spec.steps.length; i++) {
      const step = spec.steps[i];
      cap();
      current = { i, kind: step.kind };
      where = `step ${i} (${describeStep(step)}) failed: `;
      const t0 = Date.now();
      ctx.stepIndex = i;
      stepStarts[i] = ctx.pageTime ? ctx.pageTime.ms : t0;
      const ev0 = ctx.eventLog.events.length;
      // the step before was too busy to report its programs: this step's start splits what comes next between the two
      if (ctx.programLog.steps.at(-1)?.unread) ctx.programLog.stepStart = await pageNow(page, cap());
      let res: StepResult;
      // an editor step is a setup the kit cannot see: its events are the setup's, and a new segment follows it
      if (step.kind === 'editor') await motionSetup(ctx, cap, 'editor');
      try {
        res = await runStep(step, ctx);
      } catch (err) {
        // a kit call that died with its document: the load's cause (a dev-server reload is the environment's)
        const moved = err instanceof KitTimeout ? null : await unexpectedLoad(ctx, { waitMs: DIED_WITH_PAGE.test(errorText(err)) ? LOAD_SETTLE_MS : 0 });
        if (!moved) {
          if (err && typeof err === 'object') Object.assign(err, { loadChecked: true });
          throw err;
        }
        res = { ok: false, error: moved.error, reloaded: moved.by };
      }
      stepFailed = res.ok ? null : { i, step, res, t0, at: t0 - ready };
      if (!res.reloaded) {
        const moved = await unexpectedLoad(ctx, { ms: cap() });
        if (moved) res = { ...res, ok: false, error: moved.error, reloaded: moved.by };
      }
      if (!res.reloaded) await drainEvents(ctx, res.clock, cap);
      if (!res.reloaded && (step.kind === 'inject' || step.kind === 'stage' || step.kind === 'editor')) noteSetup(ctx.eventLog);
      if (!res.reloaded && step.kind === 'editor') await motionBoundary(ctx, cap, 'editor');
      if (!res.reloaded) await drainMotion(ctx, cap);
      while (ctx.stepOfEvent.length < ctx.eventLog.events.length) ctx.stepOfEvent.push(i);
      // a watch that ran out: an event that fired before it began is a hit, a later watch on it continues it, else it
      // is noted and the expect judges (watchRunOut)
      if (step.kind === 'watch' && res.ok && res.hit === false) {
        const ro = watchRunOut(step, i, { specSteps: spec.steps, events: ctx.eventLog.events, seg: ctx.eventLog.seg, from: ctx.watchFrom.get(`event:${step.event}`) ?? 0, stepOf: ctx.stepOfEvent });
        if (ro && 'earlier' in ro) res = { ...res, hit: true, firedEvent: step.event, earlier: ro.earlier };
        else if (ro) res = { ...res, continues: ro.continues };
        else {
          res = { ...res, ranOut: true };
          const what = [step.event && `event ${step.event}`, step.objective && `objective ${step.objective}`].filter(Boolean).join(' or ');
          ctx.ranOut.push({ i, step: describeStep(step), frame: res.clock?.frame ?? null, text: `step ${i} (${describeStep(step)}) ran out at frame ${res.clock?.frame ?? '?'}: ${what} did not happen in ${step.maxFrames} frames and the run went on without it (the expect judged the run); for a load use until (wall time), raise maxFrames when it comes later, or drop it if it is only a pause` });
        }
      }
      if (step.kind === 'watch' || step.kind === 'until') for (const k of waitKeys(step)) ctx.watchFrom.set(k, ctx.eventLog.events.length);
      // the programs the step linked, stamped with it and the kit events it fired (the relink gate reads them)
      const linked = res.reloaded ? null : await drainPrograms(ctx, { paint: PAINTED_STEPS.has(step.kind) });
      const logged = logPrograms(ctx, { i, kind: step.kind, label: describeStep(step), events: ctx.eventLog.events.slice(ev0).map((e) => e.name) }, linked);
      // the step before's programs, back where they linked
      const late = logged?.late;
      if (late) {
        const rec = steps.find((x) => x.i === late.i);
        const lp = stepPrograms(late.programs);
        if (rec && lp) rec.programs = { ...lp, late: true };
        late.counted = true;
      }
      const sp = stepPrograms(logged?.list ?? null);
      if (step.kind === 'viewport' && res.ok) resizes.push({ i, from: res.from, to: res.to });
      steps.push({ i, step: describeStep(step), kind: step.kind, ...res, ...(sp ? { programs: sp } : {}), at: t0 - ready, ms: Date.now() - t0 });
      if (!res.ok) return done('fail', { reason: `step ${i} (${describeStep(step)}) failed: ${res.error}`, ...(res.expectations ? { expectations: res.expectations } : {}), ...(res.reloaded ? { reloaded: res.reloaded } : {}) });
    }
    current = null;
    where = 'before the final expectations: ';
    await finishMotion(ctx, cap);
    await noteLegibility(ctx, 'end', cap);
    // the retake's settle before the final expectations too (they read the page as a step's expect does)
    if (inputSettleMs && spec.expect) await passTime(ctx, Math.min(paceWaitMs(ctx, inputSettleMs, { point: 'end' }), Math.max(1, timeLeft())));
    const live = await readLive(page, cap());
    // a load the last step set off (a deferred location.reload()): the reading above may be a fresh game's
    const moved = await unexpectedLoad(ctx, { ms: cap() });
    if (moved) return done('fail', { reason: `${where}${moved.error}`, reloaded: moved.by });
    await drainEvents(ctx, live.state?.clock, cap);
    if (spec.expect.holds) live.holds = await readHoldsFor(page, spec.expect.holds, live.state, cap());
    const expectations = gradeExpect(spec.expect, live);
    const kitErrors = live.state?.errors ?? { total: 0, recent: [] };
    const uncaught = kitErrors.total + (kitErrors.total === 0 ? session.pageErrors.length : 0);
    expectations.push({
      expectation: 'no uncaught errors',
      ok: uncaught === 0,
      observed: uncaught === 0 ? 'none' : [...kitErrors.recent.map((e) => `frame ${e.frame}: ${e.message}`), ...(kitErrors.total ? [] : session.pageErrors)].slice(0, 5).join(' | '),
    });
    // the relink gate (GL probe program log): lit programs rebuilt for a light added or removed mid-play
    const gl = glRecord(ctx);
    if (gl) expectations.push({ expectation: RELINK_EXPECTATION, ok: gl.errors.length === 0, observed: gl.errors.length ? gl.errors.join(' | ') : `none (${gl.linked} programs linked, ${gl.lit} lit)` });
    const failed = expectations.filter((e) => !e.ok);
    const result = { frame: live.state?.clock?.frame ?? null, expectations };
    if (failed.length) return done('fail', { reason: failed.map((f) => `expected ${f.expectation}: ${f.observed}`).join('; '), ...result });
    return done('pass', result);
  } catch (err) {
    const msg = errorText(err);
    if (stepFailed && err instanceof KitTimeout) {
      const { i, step, res, t0, at } = stepFailed;
      steps.push({ i, step: describeStep(step), kind: step.kind, ...res, at, ms: Date.now() - t0 });
      return done('fail', { reason: `step ${i} (${describeStep(step)}) failed: ${res.error}`, ...(res.expectations ? { expectations: res.expectations } : {}), ...(res.reloaded ? { reloaded: res.reloaded } : {}) });
    }
    // a kit call outside a step (the inject, the final reading) that died with its document: say why it loaded again
    const moved = err instanceof KitTimeout || fields(err).loadChecked ? null : await unexpectedLoad(ctx, { waitMs: DIED_WITH_PAGE.test(msg) ? LOAD_SETTLE_MS : 0 }).catch(() => null);
    if (moved) return done('fail', { reason: `${where}${moved.error}`, reloaded: moved.by });
    return done('fail', { reason: err instanceof KitTimeout ? `timed out: ${msg}` : `errored mid-run: ${msg}` });
  } finally {
    await releaseHeld(ctx).catch(() => {});
    // the capture block and the coverage join the result returned above (the same object)
    if (session && outcome) {
      // its time ran out: a page that then leaves a trivial question open twice as long as a kit call may take is stuck, not
      // slow (its time can end right after a call began, and that call gets its own time too)
      if (outcome.status === 'fail' && RAN_OUT.test(outcome.reason ?? '') && (await stopsAnswering(session.page, 2 * callMsOf({ patience })))) outcome.stuck = true;
      outcome.capture = await readCapture(session.page, { loadMs, steps, totalMs: outcome.durationMs });
      const rig = rigRecord(await readRig(session.page, { outDir, prefix: closeupPrefix(shotPrefix ?? `${fileSafeName(spec.name)}-`, shotSuffix), closeups: rigCloseups }));
      if (rig) outcome.rig = rig;
      // the kit's hitch ring (kit-hitches.mts): the play's own frame, step and paint times (kit-call time taken off,
      // boot frames before the kit was ready left to perf hitch)
      const frames = scenarioKitFrames(await readKitHitches(session.page));
      if (frames) outcome.kitFrames = frames;
      if (session.coverage) outcome.coverage = await session.coverage.take().catch(() => null);
    }
    if (session) await session.context.close().catch(() => {});
  }
}
/** A committed scenario (scenario-spec.mts parseScenario): its name, seed and purpose, the inject it starts from, its steps, its expect. */
type ScenarioSpec = { name: string; seed?: number; proves?: string; inject?: string; steps: Step[]; expect: object & { holds?: Parameters<typeof readHoldsFor>[1] } };
/** A scenario's steps' context: a run's, with the scenario's event log, waits, run-outs and program log always there. */
type ScenarioCtx = RunCtx & { timeLeft: () => number; capText: string; eventLog: EventLog; watchFrom: Map<string, number>; stepOfEvent: number[]; ranOut: RanOut[]; programLog: ProgramLog };
/** What a scenario's end adds to its outcome: why it failed or was skipped, what it graded, and the load that stopped it. */
type DoneExtra = { reason?: string; skipCategory?: string; expectations?: Graded; reloaded?: ReloadedBy; frame?: number | null };
/** A scenario run's outcome (runScenario): pass, fail or skipped, why, its steps and shots, and what the page showed and logged. */
type ScenarioOutcome = {
  name: string; size?: string; proves?: string; seed: number; status: 'pass' | 'fail' | 'skipped';
  failedStep?: { i: number; kind: string }; watchRanOut?: RanOut[]; glPrograms?: NonNullable<ReturnType<typeof glRecord>>;
  /** Its time ran out, and the page then answered nothing for twice as long as a kit call may take. */
  stuck?: true;
  steps: StepRecord[]; screenshots: string[]; resizes?: Array<{ i: number; from: unknown; to: unknown }>;
  legibility?: NonNullable<ReturnType<typeof mergeLegibility>>; uiSystem?: NonNullable<ReturnType<typeof mergeUiSystem>>;
  pageErrors?: string[]; consoleErrors?: string[]; consoleWarnings?: ReturnType<typeof watchPage>['consoleWarnings']; failedRequests?: ReturnType<typeof watchPage>['failedRequests'];
  bots?: BotRun[]; eventLog?: NonNullable<ReturnType<typeof eventLogRecord>>; motion?: NonNullable<ReturnType<typeof motionRecord>>; hotReloadsHeld?: NonNullable<ReturnType<typeof heldReloads>>; durationMs: number;
  capture?: Awaited<ReturnType<typeof readCapture>>; rig?: NonNullable<ReturnType<typeof rigRecord>>; kitFrames?: NonNullable<ReturnType<typeof scenarioKitFrames>>; coverage?: CoverageRecord | null;
} & DoneExtra;
