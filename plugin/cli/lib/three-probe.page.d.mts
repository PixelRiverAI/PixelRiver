// Types for three-probe.page.mjs (the three probe's page code, whose text ships into the page as THREE_PROBE_SCRIPT).
// The functions' inner closures stay untyped there; these type what they take, what probeMath builds and what
// installThreeProbe leaves on the window. three-probe.mts re-exports them. Nothing checks the page file's bodies against
// these declarations, so each one is written from what its body does.

/** A vector, quaternion or matrix as the math reads it: by index and length. */
type Vec = ArrayLike<number>;
/** One the math also destructures (`const [x, y, z, w] = q`), so it is iterable too. */
type VecIter = ArrayLike<number> & Iterable<number>;

/**
 * The probe's math, as probeMath() builds it (quaternions [x, y, z, w]; 4x4 matrices column-major, as three's
 * Matrix4.elements; vectors and results are 3 numbers, quaternions 4, matrices 16). plantedSpeeds' options are given as
 * its callers pass them: the null defaults in its text would type `keep` and `seg` as null.
 */
export type ProbeMath = {
  DEG: number;
  clamp: (v: number, lo: number, hi: number) => number;
  sub: (a: Vec, b: Vec) => number[];
  add: (a: Vec, b: Vec) => number[];
  scale: (a: Vec, s: number) => number[];
  dot: (a: Vec, b: Vec) => number;
  cross: (a: Vec, b: Vec) => number[];
  len: (a: Vec) => number;
  norm: (a: Vec) => number[];
  dist: (a: Vec, b: Vec) => number;
  /** The angle between two vectors in degrees (null when one is zero). */
  angle: (a: Vec, b: Vec) => number | null;
  /** The angle between two undirected axes, 0-90 degrees. */
  axisAngle: (a: Vec, b: Vec) => number | null;
  centroid: (pts: ReadonlyArray<Vec>) => number[] | null;
  qMul: (a: Vec, b: Vec) => number[];
  qConj: (q: Vec) => number[];
  qNorm: (q: Vec) => number[];
  /** A unit quaternion from an axis and an angle in degrees. */
  qAxis: (axis: Vec, deg: number) => number[];
  /** v rotated by the unit quaternion q. */
  qRotate: (q: VecIter, v: Vec) => number[];
  /** The rotation between two orientations in degrees, 0-180. */
  qAngle: (a: Vec, b: Vec) => number;
  /** The twist of the rotation d about a unit axis (swing-twist decomposition), 0-180 degrees. */
  twistAbout: (d: Vec, axis: Vec) => number;
  /** The swing of the rotation d: how far it tilts the axis, in degrees. */
  swingOf: (d: VecIter, axis: Vec) => number;
  qSlerp: (a: Vec, b: VecIter, t: number) => number[];
  /** A quaternion track's value at time t: slerp between keys, held at the ends (null without keys or values). */
  trackQuat: (times: Vec | null | undefined, values: Vec | null | undefined, t: number) => number[] | null;
  mIdentity: () => number[];
  mMul: (a: Vec, b: Vec) => number[];
  /** Translation × rotation × scale. */
  mCompose: (p: Vec, q: VecIter, s: VecIter) => number[];
  mApply: (m: Vec, v: Vec) => number[];
  mDir: (m: Vec, v: Vec) => number[];
  mPos: (m: Vec) => number[];
  /** The rotation part of a matrix as unit column axes (scale removed). */
  mAxes: (m: Vec) => number[][];
  /** R^T v for the rotation part of m: a world direction in the matrix's own frame. */
  mToLocalDir: (m: Vec, v: Vec) => number[];
  /** The general 4x4 inverse (three's Matrix4.invert); a singular matrix gives the identity. */
  mInv: (te: Iterable<number>) => number[];
  /** The rotation of a matrix (its upper 3x3 with the scale removed) as a quaternion (three's setFromRotationMatrix). */
  quatFromMat: (m: Vec) => number[];
  sorted: (xs: ArrayLike<number> | Iterable<number>) => Float64Array<ArrayBuffer>;
  quantile: (s: ArrayLike<number>, p: number) => number | null;
  median: (xs: ArrayLike<number> | Iterable<number>) => number | null;
  /** Principal axes of a point set (covariance, Jacobi rotations), largest variance first: { axes, values, mean }. */
  pca: (pts: ReadonlyArray<Vec>) => { mean: number[]; values: number[]; axes: number[][] } | null;
  /** How fast planted feet slide: the planted speeds (m/s); `stances`: the runs that gave a kept pair. */
  plantedSpeeds: (
    hist: ArrayLike<number>,
    opts?: { lift?: number; maxDt?: number; window?: number; minRun?: number; keep?: ((i: number, sp: number) => unknown) | null; seg?: ((i: number) => unknown) | null },
  ) => number[] & { stances: number };
  /** Horizontal speeds of consecutive samples (0 < dt <= maxDt) of a flat [t, x, y, z, ...] list. */
  groundSpeeds: (hist: ArrayLike<number>, opts?: { maxDt?: number }) => number[];
};
/** probeMath's type: the function's text ships into the page. */
export type ProbeMathFn = () => ProbeMath;
/**
 * Pure vector, quaternion and matrix math for the probe (quaternions [x, y, z, w]; 4x4 matrices column-major, as
 * three's Matrix4.elements). Self-contained: stringified into the page and called directly by the tests.
 */
export declare const probeMath: ProbeMathFn;

/**
 * three's devtools hook: an EventTarget whose 'register' and 'observe' events carry a detail (three dispatches
 * CustomEvents; any other event on it has none).
 */
type ThreeDevtoolsHook = { addEventListener(type: 'register' | 'observe', listener: (e: Event & { detail?: unknown }) => void): void } & EventTarget;
/** The window the probe installs on: the page's, or a stand-in with an EventTarget in tests. */
export type ProbeWindow = Pick<Window, '__pixelriverThree' | '__playtest'> & {
  /** three's devtools hook, the EventTarget three dispatches its events on: the probe's own, or one set there first. */
  __THREE_DEVTOOLS__?: ThreeDevtoolsHook;
  EventTarget: typeof EventTarget;
};

/** Where a sample was taken: the probe's sample count and the rig's mixer time (null without a mixer). */
export type RigSampleAt = { sample: number; t: number | null };
/** The worst sample's moment, with the kit's frame (null without the kit). */
export type RigWorstAt = RigSampleAt & { frame: number | null };
/**
 * A running maximum (bump): the largest value, the sample that set it, its kind, how many samples and how many went
 * over the limit, and what describes the sample that set it.
 */
export type RigMax<X> = { max: number; at: RigSampleAt; kind: string | null; n: number; over: number; x: X | null };
/** What a twist maximum carries: the twist the mixer's own pose had then, and its clip. */
export type RigTwistExtra = { clipDeg: number | null; clip: string | null };
/** What the lean maximum carries: the chest and torso tilts, final and the mixer's own, and the clip. */
export type RigLeanExtra = { chest: number | null; clipChest: number | null; torso: number | null; clipTorso: number | null; clip: string | null };
/** What the crank maximum carries: the chest's pitch the layers add, how far the head turned back, and the clip. */
export type RigCrankExtra = { lean: number | null; back: number | null; clip: string | null };
/** A clip's loop rates while it plays at half weight or more. */
export type RigRate = { n: number; out: number; min: number; max: number; list: number[] };
/** An elbow or knee: its upper, lower and end bones, the lower bone's axis and end offset, and the body's front. */
export type RigHinge = { kind: 'elbow' | 'knee'; upper: number; lower: number; end: number; axis: number[]; endT: number[]; front: number[] | null };
/** A spine, neck or head joint and the axis to its child. */
export type RigJoint = { i: number; kind: 'head' | 'neck' | 'spine'; axis: number[] };
/** The torso chain: hips to the top joint, then on to the head (-1 without one). */
export type RigChain = { path: number[]; top: number; head: number; headAxis: number[] | null };
/** A clip's quaternion track for one bone, with its interpolant once made. */
export type RigTrack = { i: number; track: unknown; interp: unknown };
/** The probe's per-skeleton record (buildRec): the bind pose, the limb chains, the running maxima and the histories. */
export type RigRec = {
  id: string; label: string; mesh: unknown; scene: unknown; skeleton: unknown; bones: unknown[]; names: string[]; parent: number[];
  bindQ: Array<number[] | null>; limbAxis: Map<number, number[]>; hinges: RigHinge[]; joints: RigJoint[]; feet: number[]; hips: number;
  chain: RigChain | null; byName: Map<string, number>; mixer: unknown; clip: string | null; steady: boolean; samples: number;
  lastKey: string | null; linkTries: number; mixersSeen: number;
  twist: Map<number, RigMax<RigTwistExtra>>; bend: Map<number, RigMax<never>>; backwards: Map<number, RigMax<never>>;
  override: Map<number, RigMax<never>>; rates: Map<string, RigRate>; clipTracks: Map<unknown, RigTrack[]>;
  lean: Map<number, RigMax<RigLeanExtra>>; crank: Map<number, RigMax<RigCrankExtra>>;
  footHist: number[][]; hipsHist: number[]; histSeg: Array<string | null>; histLast: { t: number; hp: number[] | null } | null;
  jumps: number; lastPos: Array<number | null> | null; worst: { score: number; at: RigWorstAt | null; pose: Float64Array | null };
};
/** The sampler's warn limits in degrees. */
export type RigProbeLimits = { twist: number; spine: number; neck: number; head: number; hinge: number; override: number; lean: number; crank: number };
/** One running maximum as the summary lists it (largest first): its bone, degrees (0.1), counts and what it carried. */
export type RigTop<X extends object = Record<never, never>> = { bone: string; deg: number | null; over: number; n: number; at: RigSampleAt; kind?: string } & Partial<X>;
/** The lean or crank maximum as the summary gives it. */
export type RigOne<X extends object> = { deg: number | null; over: number; n: number; at: RigSampleAt } & Partial<X>;
/** Planted-foot slide (footSummary): while the body moves, else while it stands. */
export type RigFeet = { mode: 'moving' | 'standing'; pairs: number; stances: number; slide: number | null; p90: number | null; body: number | null; jumps?: number };
/** One sampled rig of the summary (R.summary). */
export type RigEntry = {
  id: string; label: string; bones: number; samples: number; mixer: boolean; clip: string | null; pos: Array<number | null>; tilt: number | null;
  down?: string; view: { off: number | null; z: number | null } | null;
  structure: { hinges: string[]; joints: number; feet: string[]; chain: string | null };
  twist: Array<RigTop<RigTwistExtra>>; bend: RigTop[]; backwards: RigTop[]; override: RigTop[];
  lean: RigOne<RigLeanExtra> | null; crank: RigOne<RigCrankExtra> | null;
  rates: Array<{ clip: string; samples: number; outside: number; min: number | null; max: number | null; median: number | null }>;
  feet: RigFeet | null; worst: { score: number | null; at: RigWorstAt } | null;
  /** The rig the camera follows. */
  followed?: boolean;
};
/** The in-page sampler's summary (window.__pixelriverThree.rig.summary()). */
export type RigSummary = {
  revision: unknown; observed: { scenes: number; renderers: number; mixers: number; drawn: number }; samples: number; limits: RigProbeLimits;
  rigs: RigEntry[]; errors: string[];
};
/** A rig's body now (bodyOf): its hips in the world, the torso's tilt, where it is for the camera, why it is down. */
export type RigBody = { pos: number[]; tilt: number | null; view: { off: number; z: number } | null; down: string | null };
/** How renderFramed frames: the share of the frame, the grey pass and the meshes that wear it, the meshes the picture is of. */
export type RenderFramedOpts = { fill?: number; grey?: boolean; mesh?: unknown; greyMeshes?: readonly unknown[]; body?: readonly unknown[] };
/** A framed render: PNG data URLs, whether the meshes it is of are in it (left out when not measured), the share of the frame height the points fill, the canvas size, or what failed. */
export type FramedShot = { lit?: string; grey?: string; greyError?: string; drawn?: boolean; share?: number | null; width?: number; height?: number; error?: string };
/**
 * A rig's close-up (R.closeup): the framed render with the rig's id and the worst sample's moment; only an error for a
 * rig it has not got.
 */
export type RigCloseupShot = FramedShot & { id?: string; at?: RigWorstAt | null };
/** The rig sampler (P.rig). */
export type RigState = {
  enabled: boolean; samples: number; limits: RigProbeLimits; recs: Map<unknown, RigRec>; byMixer: Map<unknown, RigRec[]>;
  sceneLists: Map<unknown, { at: number; list: unknown[] }>; labels: Map<string, number>; sampledBurst?: number; sampledScene?: unknown;
  summary: () => RigSummary;
  reset: () => boolean;
  closeup: (id: string, opts?: { fill?: number; current?: boolean }) => RigCloseupShot;
};
/** The probe's scene-graph helpers (P.util), for the page code that reads the probe. */
export type ProbeUtil = {
  comp: (a: unknown, i: number, k: number) => number;
  worldOf: (o: unknown, cache?: Map<unknown, number[]>) => number[];
  traverse: (root: unknown, fn: (o: unknown) => unknown) => void;
  topOf: (o: unknown) => unknown;
  visibleChain: (o: unknown) => boolean;
  labelOf: (o: unknown) => string;
  skinnedPoints: (mesh: unknown, opts?: { max?: number; indices?: Iterable<number> | null; cache?: Map<unknown, number[]> }) => number[][];
  dominatedBy: (mesh: unknown, boneSet: ReadonlySet<number>, min?: number) => number[];
  snapshotPose: (bones: readonly unknown[]) => Float64Array;
  applyPose: (bones: readonly unknown[], pose: ArrayLike<number>) => void;
  recFor: (mesh: unknown, scene: unknown) => RigRec | null;
  skinnedIn: (scene: unknown) => unknown[];
  viewOf: (p: readonly number[] | null, cache?: Map<unknown, number[]>) => { off: number; z: number } | null;
  bodyOf: (rec: RigRec, cache?: Map<unknown, number[]>) => RigBody;
};
/**
 * A scene the probe saw drawn (the first argument of a renderer's render call): the game's three.js object, kept as the
 * page code reads it (its children, name and type), none of which the probe checks.
 */
export interface ThreeDrawn { children?: unknown[]; name?: unknown; type?: unknown }
/**
 * The probe installThreeProbe builds (window.__pixelriverThree). An interface, so a module that adds to the probe in
 * the page (hold-probe.mts's hold) can declare what it adds.
 */
export interface ThreeProbe {
  version: number; M: ProbeMath; revision: unknown; scenes: unknown[]; renderers: unknown[]; mixers: unknown[]; mixerCount: number;
  rendered: Set<ThreeDrawn>; last: { renderer: unknown; scene: ThreeDrawn; camera: unknown } | null; busy: boolean; errors: string[]; burst: number;
  rig: RigState;
  observe: (o: unknown) => void;
  /** The grey close-up material, once made. */
  grey?: unknown;
  renderFramed: (points: ReadonlyArray<readonly number[]>, opts?: RenderFramedOpts) => FramedShot;
  util: ProbeUtil;
}

declare global {
  interface Window {
    /** The three probe (THREE_PROBE_SCRIPT); a page without it has none. */
    __pixelriverThree?: ThreeProbe;
  }
}

/** installThreeProbe's type, kept outside its text: the function is stringified into the page. */
export type InstallThreeProbeFn = (win: ProbeWindow | null | undefined, M: ProbeMath) => ThreeProbe | null;
/**
 * Install the probe on a window (the page's, or a stand-in in tests) with the math of probeMath(). Idempotent: a second
 * install (the kit driver's and a command's own) returns the first. Never throws into the game: every hook catches and
 * records the error in `__pixelriverThree.errors`.
 */
export declare const installThreeProbe: InstallThreeProbeFn;
