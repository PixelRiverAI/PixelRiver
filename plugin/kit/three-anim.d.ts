// Types for three-anim.js (animation states for a three.js character: its <model>.anim.json, the pure core, the animator).

/** One problem of a states file, or of a call: `where` is a path in the file (`states.attack.then`) or the call's argument. */
export interface AnimProblem {
  code: string;
  where: string;
  message: string;
  fix: string;
}
/** What readAnimStates and createAnimator throw: the message lists every problem; `code` is the first one's. */
export interface AnimError extends Error {
  code: string;
  problems: AnimProblem[];
}
/**
 * A state: one clip, or one band set pickClip() chooses from by speed (each band's speed in m/s). `length`: a
 * one-shot's clip in seconds, when read with the model's lengths: its blends take at most a quarter of it.
 */
export interface AnimStateDef {
  clip?: string;
  bands?: Array<{ clip: string; speed: number }>;
  once?: boolean;
  then?: string;
  length?: number;
}
/** A transition on trigger `on`; `from`: "*" (every state but `to` and the states that stay), a state or a list. */
export interface AnimTransition {
  on: string;
  from: '*' | string | string[];
  to: string;
  fade?: number;
}
/** A states file as readAnimStates returns it: checked, defaults filled in. */
export interface AnimStates {
  schema: 1;
  default: string;
  fade: number;
  states: Record<string, AnimStateDef>;
  transitions: AnimTransition[];
}
/**
 * One character's whole animation state, plain JSON. `clip` is the target clip and `fade` its blend time; `speed` the
 * last speed passed; `weights` every playing clip's weight (they sum to 1; keyed by clip name, with no prototype);
 * `start` the clip the next apply must start (the animator clears it once applied), or null.
 */
export interface AnimSnap {
  state: string;
  clip: string;
  rate: number;
  slide: number;
  fade: number;
  speed: number;
  weights: Record<string, number>;
  start: string | null;
  ended: boolean;
  entered: Record<string, number>;
}
/** What state() returns for the playtest: `fading` while another clip still has weight, `ended` once a one-shot that stays is on its last frame. */
export interface AnimReport {
  state: string;
  clip: string;
  rate: number;
  slide: number;
  fading: boolean;
  ended: boolean;
  entered: Record<string, number>;
}

// The core: no three, no mixer.
export declare const ANIM_FADE: number;
/** Every problem of a file; with `clips` (the model's clip names) also the clips it names against them. */
export declare function checkAnimStates(value: unknown, opts?: { clips?: readonly string[] }): AnimProblem[];
/**
 * The file as checked, defaults filled in, band speeds times `scale`. With `lengths` (each clip's seconds) every
 * one-shot gets its `length`, and one with `then` on a clip of length 0 is refused (anim-clip-empty). Throws an
 * AnimError on any problem.
 */
export declare function readAnimStates(value: unknown, opts?: { clips?: readonly string[]; scale?: number; lengths?: ReadonlyMap<string, number> }): AnimStates;
/** The file's triggers: the `on` names of its transitions. */
export declare function animTriggers(states: AnimStates): string[];
/** The first snapshot: the default state at full weight, its clip to start. */
export declare function enterAnim(states: AnimStates): AnimSnap;
/**
 * Fire a trigger: taken at once by the one transition that leaves the current state. Not taken (`taken` false, the
 * same snapshot) when none leaves it, or when the state it leads to would restart its clip while that clip still
 * holds weight (a one-shot still blending out; a restart before its clip is in full play).
 */
export declare function fireAnim(states: AnimStates, snap: AnimSnap, trigger: string): { snap: AnimSnap; taken: boolean };
/**
 * Steps 1 to 4 of update: `dt` and `speed` checked (anim-dt, anim-speed), a one-shot's end, the band clip, the blend.
 * `remaining` is the seconds left of the current one-shot's clip (Infinity for a loop).
 */
export declare function stepAnim(states: AnimStates, snap: AnimSnap, input: { dt: number; speed?: number; remaining: number }): AnimSnap;
export declare function animReport(snap: AnimSnap): AnimReport;

// The three part: duck-typed on the mixer and its actions, no import of three. A real AnimationMixer with its
// AnimationClips fits, and so does a stand-in that has only these members.
export interface ActionLike {
  time: number;
  clampWhenFinished: boolean;
  reset(): unknown;
  play(): unknown;
  stop(): unknown;
  setLoop(mode: number, repetitions: number): unknown;
  setEffectiveWeight(weight: number): unknown;
  setEffectiveTimeScale(scale: number): unknown;
}
export interface MixerLike<C> {
  clipAction(clip: C): ActionLike;
  update(dt: number): unknown;
}
export interface Animator<M> {
  /** One step: `dt` in seconds (from the kit's fixed step), `speed` the ground speed in m/s (needed with a band set). */
  update(dt: number, input?: { speed?: number }): void;
  /** Fire a trigger: true when the current state took it. A name no transition has throws. */
  fire(trigger: string): boolean;
  state(): AnimReport;
  /** Snap to the default state's clip at full weight, every other clip stopped, the pose applied; clear the counts. */
  reset(): void;
  readonly mixer: M;
}
/**
 * Plays the default state's clip at full weight from the start. `states`: the file as parsed (not readAnimStates'
 * result). `scale`: the size the game draws the model at over the file's own (default 1); band speeds follow it.
 */
export declare function createAnimator<C extends { name: string; duration: number }, M extends MixerLike<C>>(opts: { mixer: M; clips: readonly C[]; states: unknown; scale?: number }): Animator<M>;
