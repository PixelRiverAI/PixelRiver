// A capture session for `pixelriver scene fit` (scene-fit.mts): one scene's recipe run up to its shot in a page of its
// own, then held there (runScript's `at` hook waits) while the fit sets knob values and shoots as often as it needs,
// and released at the end. Several sessions share one browser, so every training scene stays loaded through a search.
//
// The page work is scene variants' own (scene-variants.mts): its at hook, pageApply (every knob of a candidate set in
// one editor batch), pageRepaint, the page mark that notices a reload, and runStep's screenshot with the recipe's
// settle. Every capture sets all the fit's knobs, so a frame never depends on the candidates before it; with ticks
// (a knob that shows only while the game runs) every capture first restores one saved state. Every call is bounded by
// the run's time left and its abort signal (bounded()).
import type { Page } from 'playwright';
import { field, isRecord } from './guards.mts';
import { runScript, runStep } from './kit-driver.mts';
import { evalIn, failedBeforeText, pageRepaint, readRecipe } from './scene-variants.mts';
import { pageApply, pageKitCall } from './scene-variants.page.mjs';
import { pageFileValues, pageSessionDescribe } from './scene-session.page.mjs';
import { DEFAULT_VIEWPORT } from './viewports.mts';

/** A run that stopped waiting: its time ran out (`deadline`) or it was cancelled. */
export class SessionStopped extends Error {
  reason: 'deadline' | 'cancelled';
  constructor(reason: 'deadline' | 'cancelled', what: string) {
    super(reason === 'deadline' ? `the fit's time ran out while ${what}` : `the fit was cancelled while ${what}`);
    this.reason = reason;
  }
}

/** The run's time left in ms and its abort signal, asked before every call. */
export type SessionLimit = () => { ms: number; signal: AbortSignal | null };

/** `p`, refused once the run's time is up or it is cancelled (whatever `p` still does is left to the browser's close). */
export function bounded<T>(p: Promise<T>, limit: SessionLimit, what: string): Promise<T> {
  const { ms, signal } = limit();
  p.catch(() => {});
  if (signal?.aborted) return Promise.reject(new SessionStopped('cancelled', what));
  if (ms <= 0) return Promise.reject(new SessionStopped('deadline', what));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const stop = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SessionStopped('deadline', what)), ms);
    onAbort = () => reject(new SessionStopped('cancelled', what));
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  return Promise.race([p, stop]).finally(() => {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  });
}

/** What runScript's `at` hook hands onShot. */
type AtShot = Parameters<NonNullable<Parameters<typeof runScript>[3]['at']>['onShot']>[0];
/** What the page says of its kit and editor (pageSessionDescribe). */
export type SessionInfo = ReturnType<typeof pageSessionDescribe>;
/** One knob's setKnob result in a capture's batch. */
export type SetResult = { ok: boolean; id?: string; value?: unknown; error?: string; warning?: string };
/** One capture: its file, each knob's setKnob result and the refresh's error (null without one). */
export type Captured = { file: string; results: SetResult[]; refreshError: string | null };

/** A live session: the page held at its recipe's shot. */
export type CaptureSession = {
  info: SessionInfo;
  /** The recipe's screenshots up to and with its shot, taken while it loaded. */
  loadShots: number;
  /** The capture identity's viewport and seed. */
  viewport: { width: number; height: number };
  seed: number;
  /** Captures tried so far (the load's included), a failed one too. */
  captures(): number;
  /** Save the state every later capture starts from (the game's snapshot hook); refused without one. */
  snapshot(): Promise<{ ok: true } | { ok: false; error: string }>;
  /** Restore the saved state (if any), set every knob in `values`, run `ticks`, repaint and shoot `name`. */
  capture(values: Record<string, unknown>, name: string, ticks: number): Promise<Captured>;
  /** Restore the saved state (if any) and set `values`, without a shot (cleanup: `own` bounds it in place of the run's limit). */
  set(values: Record<string, unknown>, own?: SessionLimit): Promise<{ results: SetResult[]; refreshError: string | null }>;
  /** What the editor says the file sink `file` should hold now. */
  fileValues(file: string): Promise<Record<string, unknown>>;
  /** Release the page: the recipe's run ends and its page closes. */
  close(): Promise<void>;
};

/** A setKnob result as the page returned it, checked: ok only when it says so, its id, value, error and warning as text. */
function setResult(r: unknown): SetResult {
  const id = field(r, 'id');
  const error = field(r, 'error');
  const warning = field(r, 'warning');
  return {
    ok: field(r, 'ok') === true,
    ...(typeof id === 'string' ? { id } : {}),
    ...(isRecord(r) && Object.hasOwn(r, 'value') ? { value: r.value } : {}),
    ...(typeof error === 'string' ? { error } : field(r, 'ok') === true ? {} : { error: 'refused' }),
    ...(typeof warning === 'string' ? { warning } : {}),
  };
}

/** Why a session did not open: a step before the shot failed, the page has no usable kit, or it never got there. */
export type OpenFailure = 'recipe' | 'no-kit' | 'load';

/**
 * A run's error that says the page has no usable playtest kit (kit-driver's waitForKit: none, or an older version), else
 * a load failure (a kit that never became ready is the game's loop or engine not starting, or a slow boot).
 */
export const loadFailure = (error: string | undefined): OpenFailure => (/the playtest kit is absent|window\.__playtest is version/.test(error ?? '') ? 'no-kit' : 'load');

const SNAPSHOT = 'pixelriver-fit';
const RELOADED = 'the page loaded again during the fit (a reload, or a server that restarted): run the fit again on a frozen build';

/**
 * Open a session: the recipe in a fresh page of `browser` up to its shot, held there. `{ ok: false, failed, reason }`
 * when a step before the shot failed (`recipe`: the shots would not be the recipe's framing), the page has no usable
 * playtest kit (`no-kit`), or the run ended before its shot otherwise (`load`: the page did not load, a reload, a shot
 * that failed).
 */
export async function openSession({ browser, url, recipe, seed, outDir, staticBuild, readyMs, limit }: {
  browser: Parameters<typeof runScript>[0]; url: string; recipe: ReturnType<typeof readRecipe>; seed: number; outDir: string; staticBuild: boolean; readyMs: number; limit: SessionLimit;
}): Promise<{ ok: true; session: CaptureSession } | { ok: false; failed: string; reason: OpenFailure }> {
  let release: () => void = () => {};
  const held = new Promise<void>((r) => {
    release = r;
  });
  let reached: (v: { at: AtShot } | { failedBefore: AtShot['steps'][number] }) => void = () => {};
  const live = new Promise<{ at: AtShot } | { failedBefore: AtShot['steps'][number] }>((r) => {
    reached = r;
  });
  const run = runScript(browser, url, recipe.parsed, {
    outDir,
    seed,
    staticBuild,
    readyMs,
    audio: false,
    at: {
      shot: recipe.shot,
      onShot: async (at) => {
        // the first step that failed before the shot (failedBeforeShot's rule, on the steps' own type)
        const bad = at.steps.find((st) => st.ok === false);
        if (bad) {
          reached({ failedBefore: bad });
          return { failedBefore: bad };
        }
        reached({ at });
        await held;
        return { released: true };
      },
    },
  });
  let first;
  try {
    first = await bounded(Promise.race([live, run.then((r) => ({ ended: r }))]), limit, `loading ${recipe.script} to its ${recipe.shot} shot`);
  } catch (err) {
    release();
    throw err;
  }
  if ('ended' in first) {
    const r = first.ended;
    const failedStep = r.steps?.find((s) => !s.ok);
    return { ok: false, reason: loadFailure(r.error), failed: `the recipe did not reach the shot: ${r.error ?? (failedStep ? `step ${failedStep.i} (${failedStep.step}) failed: ${failedStep.error}` : `the script never reached its ${recipe.shot} screenshot`)}` };
  }
  if ('failedBefore' in first) {
    await bounded(run, () => ({ ms: 30_000, signal: null }), 'closing the page').catch(() => {});
    return { ok: false, reason: 'recipe', failed: failedBeforeText(recipe, first.failedBefore) };
  }
  const { page, ctx, step, steps } = first.at;
  let shots = steps.filter((s) => s.kind === 'screenshot').length;
  let saved = false;
  const pageOf: Page = page;
  const call = (m: string, a: unknown[], what: string, lim: SessionLimit = limit) => bounded(evalIn(pageOf, pageKitCall, { m, a }, what), lim, what);
  let info: SessionInfo;
  try {
    info = await bounded(evalIn(pageOf, pageSessionDescribe, null, 'reading the knobs'), limit, 'reading the knobs');
    // a script that resumed the clock: the session's shots are taken paused, as variants' are
    if (info.kit && info.editor && info.paused === false) await call('pause', [], 'pausing the clock');
  } catch (err) {
    release();
    await bounded(run, () => ({ ms: 30_000, signal: null }), 'closing the page').catch(() => {});
    throw err;
  }
  const mark = info.kit && info.editor ? info.page : null;
  const settle = field(step, 'settleMs');
  const apply = async (values: Record<string, unknown>, what: string, lim: SessionLimit = limit) => {
    if (saved) {
      const r = await call('restore', [SNAPSHOT], 'restoring the saved state', lim);
      if (field(r, 'ok') === false) throw new Error(`restoring the saved state: ${String(field(r, 'error') ?? 'refused')}`);
    }
    const applied = await bounded(evalIn(pageOf, pageApply, values, what), lim, what);
    if (applied.lost || applied.page !== mark) throw new Error(RELOADED);
    return { results: applied.results.map(setResult), refreshError: typeof applied.refreshError === 'string' ? applied.refreshError : null };
  };
  const session: CaptureSession = {
    info,
    loadShots: shots,
    viewport: { width: ctx.viewport?.width ?? DEFAULT_VIEWPORT.width, height: ctx.viewport?.height ?? DEFAULT_VIEWPORT.height },
    seed,
    captures: () => shots,
    async snapshot() {
      const r = await call('snapshot', [SNAPSHOT], 'saving the state');
      if (field(r, 'ok') === false) return { ok: false, error: String(field(r, 'error') ?? 'refused') };
      saved = true;
      return { ok: true };
    },
    async capture(values, name, ticks) {
      const applied = await apply(values, `setting ${name}`);
      if (ticks > 0) {
        const r = await bounded(runStep({ kind: 'tick', n: ticks }, ctx), limit, `ticking ${name}`);
        if (!r.ok) throw new Error(`tick ${ticks}: ${r.error}`);
      }
      const at = await bounded(evalIn(pageOf, pageRepaint, null, 'repainting'), limit, `repainting ${name}`);
      if (at !== mark) throw new Error(RELOADED);
      // a failed shot counts as a capture too: the budget covers what was tried
      shots += 1;
      const r = await bounded(runStep({ kind: 'screenshot', name, settleMs: typeof settle === 'number' ? settle : 0 }, ctx), limit, `the ${name} screenshot`);
      if (!r.ok || typeof r.file !== 'string') throw new Error(`screenshot ${name}: ${r.error ?? 'no file'}`);
      return { file: r.file, ...applied };
    },
    set: (values, own) => apply(values, 'setting the knobs back', own ?? limit),
    async fileValues(file) {
      const r = await bounded(evalIn(pageOf, pageFileValues, file, 'reading the file sink'), limit, 'reading the file sink');
      if (!r.ok) throw new Error(r.error);
      if (r.page !== mark) throw new Error(RELOADED);
      return r.values;
    },
    async close() {
      release();
      await bounded(run, () => ({ ms: 30_000, signal: null }), 'closing the page').catch(() => {});
    },
  };
  return { ok: true, session };
}
