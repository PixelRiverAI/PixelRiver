// The page-side three.js probe. An init script sets window.__THREE_DEVTOOLS__: three dispatches 'observe' from
// the Scene, WebGLRenderer and AnimationMixer constructors (r187: Scene.js:115, WebGLRenderer.js:3667,
// AnimationMixer.js:51) and 'register' with its revision, so PixelRiver sees every scene, renderer and mixer with no game
// code. On that it keeps: the scenes the game drew, the last perspective camera it drew one with, a pose sample of every
// visible skinned mesh (before each mixer update and at each render burst, so a tick that paints once still gives one
// sample per fixed step), the mixer's own pose at each sample (its clips evaluated from the actions as its last update
// left them, so the final pose minus it is what code layers added), and a close-up renderer that frames any set of
// world points with the game's own renderer and camera direction, lit and grey. Consumers: the rig check
// (rig-probe.mts) and the hold check (hold-probe.mts).
// The probe's functions (three-probe.page.mjs) are self-contained and stringified into the page; the tests run the
// same functions in Node on duck-typed objects shaped like three's (position/quaternion/scale, matrix elements,
// attributes with getX).
import { writeFileSync } from 'node:fs';
import { installThreeProbe, probeMath } from './three-probe.page.mjs';

// The page code (installThreeProbe, probeMath) and its types live in three-probe.page.mjs and three-probe.page.d.mts:
// their text ships, so they stay JavaScript; this module ships them and re-exports them.
export { installThreeProbe, probeMath };
export type {
  ProbeMath, ProbeMathFn, ProbeWindow, RigSampleAt, RigWorstAt, RigMax, RigTwistExtra, RigLeanExtra, RigCrankExtra, RigRate, RigHinge, RigJoint,
  RigChain, RigTrack, RigRec, RigProbeLimits, RigTop, RigOne, RigFeet, RigEntry, RigSummary, RigBody, RenderFramedOpts, FramedShot,
  RigCloseupShot, RigState, ProbeUtil, ThreeProbe, InstallThreeProbeFn,
} from './three-probe.page.mjs';

/**
 * The init script: the probe installed before any game script runs (`context.addInitScript({ content })`). The kit
 * driver installs it next to GL_PROBE_SCRIPT; a command that opens its own page installs it the same way. A second copy
 * on one page is a no-op.
 */
export const THREE_PROBE_SCRIPT = `(${installThreeProbe.toString()})(window, (${probeMath.toString()})());`;

/** What is said of a close-up its body is not in (renderFramed `drawn`): its files are not kept, so no judge gets them. */
export const NOT_DRAWN = 'the close-up shows none of it (the game draws in passes of its own, or something stands in front): judge it from the play pictures, or from a setup that frames it close';

/** A data: URL (PNG) as bytes, or null. */
export function dataUrlBytes(url: unknown): Buffer | null {
  const m = /^data:image\/png;base64,(.+)$/s.exec(String(url ?? ''));
  return m ? Buffer.from(m[1], 'base64') : null;
}

/** Write a PNG data URL to a file; false when it is not one. */
export function writeDataUrl(file: string, url: unknown): boolean {
  const bytes = dataUrlBytes(url);
  if (!bytes) return false;
  writeFileSync(file, bytes);
  return true;
}

/**
 * `promise`, or `fallback` (a value, or a function giving one) after `ms`. For page calls: a game step that stalls the
 * page's main thread holds every page.evaluate until it ends, so each read the checks make is capped; the late result
 * or error of the call is dropped.
 */
export function capped<T, F = null>(promise: T | PromiseLike<T>, ms: number, fallback: F | (() => F) | null = null): Promise<Awaited<T> | F | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const p = Promise.resolve(promise);
  p.catch(() => {});
  const late = new Promise<Awaited<T> | F | null>((resolve) => {
    // the typeof test proves a function, which this API always calls for the value (a function F is taken as a thunk);
    // that it returns an F is the caller's contract, not checked
    timer = setTimeout(() => resolve(typeof fallback === 'function' ? (fallback as () => F)() : fallback), Math.max(1, ms));
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/** A file-name-safe form of a rig or hold id. */
export const slugOf = (s: unknown): string => String(s).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'x';
