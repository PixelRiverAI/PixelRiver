// The clips of a rigged .glb, measured from the file alone, so a rig bug is caught at the asset (an arm that
// candy-wraps, a creep clip played as fast as a walk). Each clip is sampled at 30 fps from its own tracks
// (LINEAR, STEP and CUBICSPLINE) against the bind pose (from the inverse bind matrices, as the three probe reads it):
//   twist   each limb bone's roll about its own axis (upper arm, forearm, thigh, shin: swing-twist decomposition), the
//           candy-wrap measure; over 90 deg the skin folds in the clip itself, before any IK layer
//   bend    spine, neck and head bones' swing from the bind pose (reported; a crouch bends the spine by design)
//   speed   the ground speed the clip was authored for: the hips' root travel over the clip (when it has root motion),
//           else the planted feet moving against the hips over their stances; both read the same on a clean clip
//   crouch  how far the hips sit below the rest pose on average (a creep or crouch clip)
// Pure functions over parseGlb's { gltf, bin }; pixelriver model check grades them (model.mts clipFindings).
import { animationTracks, readAccessor } from './glb.mts';
import type { Gltf } from './glb.mts';
import { chainOf, localMatrix, mInv, mul, parentsOf } from './glb-math.mts';
import { field, isInt, isRecord } from './guards.mts';

/** A vector, a unit quaternion [x, y, z, w] and a column-major 4x4 matrix: plain arrays of numbers. */
type Vec = number[];
type Quat = number[];
type Mat = number[];
/** One animation channel of animationTracks. */
type Channel = ReturnType<typeof animationTracks>[number]['channels'][number];
/** A node's translation, rotation and scale; a null part is the rest pose's. */
type Pose = { t: Vec | null; q: Quat | null; s: Vec | null };
/** A limb bone: its axis, what it is, and (for a shin) the foot below it. */
type Limb = { axis: Vec; kind: string; foot: number | null };
/** The worst sample of a bone: its angle, when, and (twist, from bind) the bone's own twist. */
type Worst = { bone: string; deg: number; t: number; kind?: string; twist?: number };
/**
 * The ground speed a clip was authored for: from the hips' root travel or the planted feet, along the body's own front
 * (across it for a clip named as a sidestep); `across`, what moved the other way (a two-footed body only).
 */
type Speed = { mps: number; from: string; across?: number; feet?: number; stances?: number };
/** One clip of a clipReport. */
export type ClipRow = {
  name: string; seconds: number; samples: number; kind: string | null; down: boolean;
  twist: Worst[]; bend: Worst[]; fromBind: Worst[]; speed: Speed | null; crouch: { drop: number; share: number } | null;
  /** Its last pose is its first, apart from the hips' travel along the ground (LOOP_TOLERANCE); `loopGap` the farthest joint apart, m. */
  loops: boolean; loopGap: number;
};
/** What clipReport returns. */
export type ClipReport = { fps: number; limbs: number; figure: number; clips: ClipRow[]; unsampled: Array<{ name: string; why: string }> };
/** A finding of clipFindings. */
type Finding = { level: 'warning' | 'note'; code: string; message: string };

/** A clip whose name says it steps to the side: its speed is measured across the body's front, not along it. */
const SIDEWAYS = /strafe|side|left|right/i;
/** Samples per second of clip time. */
export const CLIP_FPS = 30;
/** The most samples one clip gets: a longer clip is sampled at a lower rate. */
export const MAX_CLIP_SAMPLES = 20_000;
/** Warn limits (degrees), the rig check's (rig-probe.mts RIG_LIMITS) so an asset and a running game agree. */
export const CLIP_LIMITS = Object.freeze({ twist: 90, spine: 35, neck: 60, head: 60 });
/** The playback rates a locomotion clip reads right at (rate = the body's speed / the clip's own speed). */
export const RATE_BAND = Object.freeze([0.8, 1.25]);
/**
 * A clip loops when no joint of its last pose is farther than this share of the figure's height from where it is in
 * its first pose, the hips' travel along the ground taken away: a death that ends lying down and a turn do not; a walk,
 * and a jump that lands standing as it began, do.
 */
export const LOOP_TOLERANCE = 0.05;
/** A crouched clip: the hips sit this share of their rest height lower on average. */
export const CROUCH_SHARE = 0.1;
/**
 * What a clip's name says it is, and the ground speeds that kind moves at (m/s for a 1.75 m figure, scaled by the
 * figure's height). Checked in order: a crouch walk is a creep, not a walk.
 */
export const NAME_BANDS = Object.freeze([
  { kind: 'creep', rx: /creep|sneak|stalk|crouch.?(?:walk|move|run)|tip.?toe|prowl/i, band: [0.3, 1.8] },
  { kind: 'sprint', rx: /sprint/i, band: [4.5, 10] },
  { kind: 'jog', rx: /jog/i, band: [2, 4.2] },
  // "run" as a word of the name (run, Run, rifle_run, RunForward, jogRun, Running), never inside one (Grunt, Brun, RuneCast)
  { kind: 'run', rx: /(?:^|[^A-Za-z]|(?<=[a-z])(?=R))(?:[Rr]un|RUN)(?:ning|NING)?(?![a-z])/, band: [2.8, 7.5] },
  { kind: 'walk', rx: /walk|patrol|stroll/i, band: [0.8, 2.3] },
]);
/** A clip that plays a body going down (knocked out, dying): named so in the twist warning, left out of the speeds. */
const RX_DOWN = /^ko|[_.\s-]ko(?![a-z])|death|dead|dying|die(?![a-z])|collapse|knock|fallen|fall(?:back|forward|down)|blown|ragdoll/i;
const RX = {
  fore: /fore.?arm|lower.?arm|elbow/i,
  shin: /calf|shin|lower.?leg|knee/i,
  leg: /leg/i,
  thigh: /up|upper|thigh/i,
  spine: /spine|chest|torso/i,
  neck: /neck/i,
  head: /head/i,
  shoulder: /shoulder|clavicle/i,
  marker: /end|nub|tip|top|site|front/i,
  hips: /hips|pelvis/i,
};
const DEG = 180 / Math.PI;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;

// ------------------------------------------------------------------------------------------------ math
const qMul = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const qConj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
const qNorm = (q: Quat): Quat => {
  const n = Math.hypot(q[0], q[1], q[2], q[3]);
  return n > 1e-12 ? [q[0] / n, q[1] / n, q[2] / n, q[3] / n] : [0, 0, 0, 1];
};
const qRotate = (q: Quat, v: Vec): Vec => {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
};
const len = (v: Vec) => Math.hypot(v[0], v[1], v[2]);
const norm = (v: Vec): Vec => {
  const n = len(v);
  return n > 1e-12 ? [v[0] / n, v[1] / n, v[2] / n] : [0, 0, 0];
};
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** The angle between two orientations, 0-180 degrees. */
export const qAngle = (a: Quat, b: Quat) => 2 * Math.acos(clamp(Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]), 0, 1)) * DEG;
/** The twist of the rotation d about a unit axis (swing-twist decomposition), 0-180 degrees. */
export function twistAbout(d: Quat, axis: Vec) {
  const p = d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2];
  const n = Math.hypot(d[3], p);
  return n < 1e-9 ? 180 : 2 * Math.acos(clamp(Math.abs(d[3]) / n, 0, 1)) * DEG;
}
/** The swing of the rotation d: how far it tilts the axis, in degrees. */
export function swingOf(d: Quat, axis: Vec) {
  const v = qRotate(d, axis);
  return Math.acos(clamp(dot(norm(v), axis), -1, 1)) * DEG;
}
export function qSlerp(a: Quat, b: Quat, t: number): Quat {
  let [bx, by, bz, bw] = b;
  let c = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (c < 0) {
    [bx, by, bz, bw] = [-bx, -by, -bz, -bw];
    c = -c;
  }
  if (c > 0.9995) return qNorm([a[0] + (bx - a[0]) * t, a[1] + (by - a[1]) * t, a[2] + (bz - a[2]) * t, a[3] + (bw - a[3]) * t]);
  const th = Math.acos(c);
  const s = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / s;
  const wb = Math.sin(t * th) / s;
  return [a[0] * wa + bx * wb, a[1] * wa + by * wb, a[2] * wa + bz * wb, a[3] * wa + bw * wb];
}

/** The rotation of a 4x4 (its scale removed) as a unit quaternion [x, y, z, w]. */
export function quatFromMat(m: Mat): Quat {
  const sx = Math.hypot(m[0], m[1], m[2]) || 1;
  const sy = Math.hypot(m[4], m[5], m[6]) || 1;
  const sz = Math.hypot(m[8], m[9], m[10]) || 1;
  const [m11, m21, m31] = [m[0] / sx, m[1] / sx, m[2] / sx];
  const [m12, m22, m32] = [m[4] / sy, m[5] / sy, m[6] / sy];
  const [m13, m23, m33] = [m[8] / sz, m[9] / sz, m[10] / sz];
  const tr = m11 + m22 + m33;
  let q: Quat;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    q = [(m32 - m23) * s, (m13 - m31) * s, (m21 - m12) * s, 0.25 / s];
  } else if (m11 > m22 && m11 > m33) {
    const s = 2 * Math.sqrt(1 + m11 - m22 - m33);
    q = [0.25 * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s];
  } else if (m22 > m33) {
    const s = 2 * Math.sqrt(1 + m22 - m11 - m33);
    q = [(m12 + m21) / s, 0.25 * s, (m23 + m32) / s, (m13 - m31) / s];
  } else {
    const s = 2 * Math.sqrt(1 + m33 - m11 - m22);
    q = [(m13 + m31) / s, (m23 + m32) / s, 0.25 * s, (m21 - m12) / s];
  }
  return qNorm(q);
}
/** A local matrix from translation, rotation (quaternion) and scale. */
const trs = (t: Vec, q: Quat, s: Vec): Mat => localMatrix({ translation: t, rotation: q, scale: s });

/** A node's rest translation, rotation and scale (a `matrix` node is decomposed). */
function restTrs(node: unknown): { t: Vec; q: Quat; s: Vec } {
  const m = field(node, 'matrix');
  if (Array.isArray(m) && m.length === 16 && m.every(Number.isFinite)) {
    return { t: [m[12], m[13], m[14]], q: quatFromMat(m), s: [Math.hypot(m[0], m[1], m[2]), Math.hypot(m[4], m[5], m[6]), Math.hypot(m[8], m[9], m[10])] };
  }
  const ok = (a: unknown, n: number): a is number[] => Array.isArray(a) && a.length === n && a.every(Number.isFinite);
  const [translation, rotation, scale] = [field(node, 'translation'), field(node, 'rotation'), field(node, 'scale')];
  return { t: ok(translation, 3) ? [...translation] : [0, 0, 0], q: ok(rotation, 4) ? qNorm(rotation) : [0, 0, 0, 1], s: ok(scale, 3) ? [...scale] : [1, 1, 1] };
}

/** One channel's value at time t (clamped to its keys). */
export function sampleChannel(ch: Pick<Channel, 'path' | 'interpolation' | 'times' | 'values'>, t: number): Vec {
  const { times, values, interpolation } = ch;
  const n = times.length;
  const cubic = interpolation === 'CUBICSPLINE';
  const val = (k: number) => values[cubic ? k * 3 + 1 : k];
  const rot = ch.path === 'rotation';
  if (n === 1 || t <= times[0]) return rot ? qNorm(val(0)) : [...val(0)];
  if (t >= times[n - 1]) return rot ? qNorm(val(n - 1)) : [...val(n - 1)];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  const dt = times[hi] - times[lo];
  const u = dt > 0 ? (t - times[lo]) / dt : 0;
  if (interpolation === 'STEP') return rot ? qNorm(val(lo)) : [...val(lo)];
  const a = val(lo);
  const b = val(hi);
  if (cubic) {
    const m0 = values[lo * 3 + 2];
    const m1 = values[hi * 3];
    const u2 = u * u;
    const u3 = u2 * u;
    const out = a.map((_, k) => (2 * u3 - 3 * u2 + 1) * a[k] + (u3 - 2 * u2 + u) * dt * m0[k] + (-2 * u3 + 3 * u2) * b[k] + (u3 - u2) * dt * m1[k]);
    return rot ? qNorm(out) : out;
  }
  return rot ? qSlerp(qNorm(a), qNorm(b), u) : a.map((v, k) => v + (b[k] - v) * u);
}

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * A two-footed body's forward along the ground, as a unit [x, z]: across the line between its two feet at rest (sign
 * free: a stride is measured either way along it). null for any other count of feet, or feet at one spot.
 */
export function feetForward(feet: readonly Vec[]): [number, number] | null {
  if (feet.length !== 2) return null;
  const side = [feet[1][0] - feet[0][0], feet[1][2] - feet[0][2]];
  const l = Math.hypot(side[0], side[1]);
  return l > 1e-6 ? [-side[1] / l, side[0] / l] : null;
}

/** What a clip's name says it is ({ kind, band } of NAME_BANDS), or null. */
export function clipKind(name: string) {
  return NAME_BANDS.find((b) => b.rx.test(String(name))) ?? null;
}

/**
 * The skeleton a clip check reads: joints, bind locals, limb axes (upper and lower bone of each elbow and knee), the
 * spine/neck/head joints, hips and feet. null when the file has no skin.
 */
export function skeletonOf(gltf: Gltf, bin: Buffer) {
  const nodes: unknown[] = Array.isArray(gltf.nodes) ? gltf.nodes : [];
  const skins: unknown[] = Array.isArray(gltf.skins) ? gltf.skins : [];
  const skin = skins.reduce<unknown>((best, s) => ((field(field(s, 'joints'), 'length') ?? 0) > (field(field(best, 'joints'), 'length') ?? 0) ? s : best), null);
  // an array or a truthy non-object has no joints: it returned null before too
  if (!isRecord(skin) || !Array.isArray(skin.joints) || !skin.joints.length) return null;
  const parent: Map<number, number> = parentsOf(nodes);
  const joints: number[] = skin.joints.filter((j) => Number.isInteger(j) && nodes[j]);
  const isJoint = new Set<number | undefined>(joints);
  const ibmRows = isInt(skin.inverseBindMatrices) ? readAccessor(gltf, bin, skin.inverseBindMatrices) : null;
  const ibm = new Map<number, number[]>();
  if (ibmRows && ibmRows.size === 16) skin.joints.forEach((j, k) => ibmRows.rows[k] && ibm.set(j, ibmRows.rows[k]));
  const name = (i: number) => {
    const n = field(nodes[i], 'name');
    return typeof n === 'string' && n ? n : `node ${i}`;
  };
  // bind local of joint j = boneInverse(parent) x inverse(boneInverse(j)), as three's probe reads it; the node's rest
  // transform when either is missing
  const bindLocal = new Map<number, Mat>();
  for (const j of joints) {
    const p = parent.get(j);
    const inv = ibm.has(j) ? mInv(ibm.get(j)!) : null;
    if (p !== undefined && isJoint.has(p) && ibm.has(p) && inv) bindLocal.set(j, mul(ibm.get(p)!, inv));
    else {
      const r = restTrs(nodes[j]);
      bindLocal.set(j, trs(r.t, r.q, r.s));
    }
  }
  // the loop above sets bindLocal for every joint
  const bindQ = new Map(joints.map((j): [number, Quat] => [j, quatFromMat(bindLocal.get(j)!)]));
  const tOf = (j: number): Vec => {
    const m = bindLocal.get(j);
    return m ? [m[12], m[13], m[14]] : restTrs(nodes[j]).t;
  };
  const kids = new Map<number, number[]>(joints.map((j): [number, number[]] => [j, []]));
  for (const j of joints) {
    const p = parent.get(j);
    if (p !== undefined && kids.has(p)) kids.get(p)!.push(j);
  }
  const chainy = (i: number) => RX.spine.test(name(i)) || RX.neck.test(name(i)) || RX.head.test(name(i));
  const childFor = (i: number): number => {
    const ks = kids.get(i) ?? [];
    if (!ks.length) return -1;
    if (ks.length === 1) return ks[0];
    const real = ks.filter((k) => !RX.marker.test(name(k)));
    // chainy is a plain test (the RX patterns have no g flag), so the kid some() found, find() finds
    if ((chainy(i) || RX.hips.test(name(i))) && real.some(chainy)) return real.find(chainy)!;
    const pool = real.length ? real : ks;
    return pool.reduce((best, k) => (len(tOf(k)) > len(tOf(best)) ? k : best), pool[0]);
  };
  const limbs = new Map<number, Limb>();
  for (const j of joints) {
    const p = parent.get(j);
    const c = childFor(j);
    if (p === undefined || !isJoint.has(p) || c < 0 || RX.marker.test(name(j))) continue;
    const kind = RX.fore.test(name(j)) ? 'elbow' : RX.shin.test(name(j)) || (RX.leg.test(name(j)) && !RX.thigh.test(name(j))) ? 'knee' : null;
    if (!kind) continue;
    const upper = norm(tOf(j));
    const lower = norm(tOf(c));
    if (!len(upper) || !len(lower)) continue;
    limbs.set(p, { axis: upper, kind: kind === 'elbow' ? 'upper arm' : 'thigh', foot: null });
    limbs.set(j, { axis: lower, kind: kind === 'elbow' ? 'forearm' : 'shin', foot: kind === 'knee' ? c : null });
  }
  const trunk: Array<{ j: number; kind: string; axis: Vec }> = [];
  for (const j of joints) {
    if (RX.marker.test(name(j)) || RX.shoulder.test(name(j))) continue;
    const kind = RX.head.test(name(j)) ? 'head' : RX.neck.test(name(j)) ? 'neck' : RX.spine.test(name(j)) ? 'spine' : null;
    const c = childFor(j);
    if (!kind || c < 0) continue;
    const axis = norm(tOf(c));
    if (len(axis)) trunk.push({ j, kind, axis });
  }
  let hips = joints.find((j) => RX.hips.test(name(j)));
  if (hips === undefined) hips = joints.find((j) => !isJoint.has(parent.get(j)));
  // Meshy's quadrupeds can have two "leg" joints high on each hind leg. Measure their four ground
  // contacts instead, but keep the generic limb inference for any incomplete or ambiguous set.
  const paws = joints.filter((j) => /^(frontToe|rearFoot)\.[LR]$/.test(name(j)));
  const feet = paws.length === 4 && new Set(paws.map(name)).size === 4 ? paws
    : [...limbs.values()].map((l) => l.foot).filter((f): f is number => f !== null && f >= 0);
  return { nodes, parent, joints, name, bindQ, bindLocal, limbs, trunk, hips, feet };
}

/**
 * Every clip of a parsed rigged .glb measured at `fps`: per clip its length, the limb twists and trunk bends at their
 * worst sample, the most-rotated bone, the ground speed it was authored for and whether it crouches. null without a
 * skin. `height` is the figure's rest height (rigOf), used to tell a clip in place from one that travels.
 */
export function clipReport(gltf: Gltf, bin: Buffer, { fps = CLIP_FPS, height = null }: { fps?: number; height?: number | null } = {}): ClipReport | null {
  const sk = skeletonOf(gltf, bin);
  if (!sk) return null;
  const { nodes, parent, name, bindQ, limbs, trunk, hips, feet } = sk;
  /** A limb's or trunk bone's bind orientation: skeletonOf makes limbs and trunk of joints only, and bindQ has every joint. */
  const bindOf = (j: number): Quat => {
    const q = bindQ.get(j);
    if (!q) throw new Error(`clipReport: no bind orientation for joint ${name(j)}`);
    return q;
  };
  const rest = nodes.map((n) => restTrs(n));
  const figure = height && height > 0 ? height : 1.75;
  // the nodes whose world matrix a sample needs: every joint and its ancestors
  const needed = new Set<number>();
  for (const j of sk.joints) for (const k of chainOf(parent, j)) needed.add(k);
  const depth = new Map([...needed].map((i): [number, number] => [i, chainOf(parent, i).length]));
  // depth has every node of needed: it is built from needed on the line above
  const order = [...needed].sort((a, b) => depth.get(a)! - depth.get(b)!);
  const restWorld = worldAt(() => null);
  function worldAt(local: (i: number) => Pose | null): Map<number, Mat> {
    const W = new Map<number, Mat>();
    for (const i of order) {
      const r = rest[i];
      const l = local(i);
      const m = trs(l?.t ?? r.t, l?.q ?? r.q, l?.s ?? r.s);
      const p = parent.get(i);
      W.set(i, p !== undefined && W.has(p) ? mul(W.get(p)!, m) : m);
    }
    return W;
  }
  const pos = (W: Map<number, Mat>, i: number): Vec => {
    const m = W.get(i);
    return m ? [m[12], m[13], m[14]] : [0, 0, 0];
  };
  const restHipsY = hips !== undefined ? pos(restWorld, hips)[1] : null;
  // a joint's place in the bind pose, in the frame the samples are in: its bind local under its parent joint's bind
  // place, or under its parent node at rest (an armature node above the skeleton)
  const bindWorld = new Map<number, Mat>();
  const bindAt = (j: number): Mat => {
    const had = bindWorld.get(j);
    if (had) return had;
    const p = parent.get(j);
    const local = sk.bindLocal.get(j) ?? trs(rest[j].t, rest[j].q, rest[j].s);
    const above = p === undefined ? null : sk.bindLocal.has(p) ? bindAt(p) : restWorld.get(p) ?? null;
    const m = above ? mul(above, local) : local;
    bindWorld.set(j, m);
    return m;
  };
  const bindFront = feetForward(feet.map((f) => bindAt(f).slice(12, 15)));
  const clips = [];
  const unsampled = [];
  for (const clip of animationTracks(gltf, bin)) {
    if (!Number.isFinite(clip.seconds)) {
      unsampled.push({ name: clip.name, why: `its last key time is ${clip.seconds}` });
      continue;
    }
    // keys that could not be read (compressed, as Meshopt stores them, or past the file's data) are no motion: a clip
    // missing them is not sampled, rather than measured as if it stood still
    if (clip.skipped > 0) {
      unsampled.push({ name: clip.name, why: `${clip.skipped} of its channels hold key data that could not be read (compressed, or past the file's data)` });
      continue;
    }
    const by = new Map<number, Partial<Record<string, Channel>>>();
    for (const ch of clip.channels) {
      if (!needed.has(ch.node) || !['translation', 'rotation', 'scale'].includes(ch.path)) continue;
      if (!by.has(ch.node)) by.set(ch.node, {});
      by.get(ch.node)![ch.path] = ch; // set on the line above when it was missing
    }
    // a very long clip is sampled more sparsely, never more than MAX_CLIP_SAMPLES times
    const n = Math.max(1, Math.min(MAX_CLIP_SAMPLES, Math.round(clip.seconds * fps)));
    const step = n === MAX_CLIP_SAMPLES ? clip.seconds / n : 1 / fps;
    const twist = new Map<number, Worst>();
    const bend = new Map<number, Worst>();
    const fromBind = new Map<number, Worst>();
    const hipsAt: Vec[] = [];
    const feetAt: Vec[][] = feet.map(() => []);
    // every joint's place in the first and the last pose, against the hips' place along the ground
    const ends: Vec[][] = [];
    for (let k = 0; k <= n; k++) {
      const t = Math.min(clip.seconds, k * step);
      const local = (i: number): Pose | null => {
        const c = by.get(i);
        if (!c) return null;
        return { t: c.translation ? sampleChannel(c.translation, t) : null, q: c.rotation ? sampleChannel(c.rotation, t) : null, s: c.scale ? sampleChannel(c.scale, t) : null };
      };
      const qOf = (j: number) => local(j)?.q ?? rest[j].q;
      for (const [j, limb] of limbs) {
        const q = qOf(j);
        const d = qMul(qConj(bindOf(j)), q);
        const tw = twistAbout(d, limb.axis);
        const prevTwist = twist.get(j);
        if (!prevTwist || !(prevTwist.deg >= tw)) twist.set(j, { bone: name(j), kind: limb.kind, deg: tw, t });
        const all = qAngle(bindOf(j), q);
        const prevBind = fromBind.get(j);
        if (!prevBind || !(prevBind.deg >= all)) fromBind.set(j, { bone: name(j), deg: all, twist: tw, t });
      }
      for (const tr of trunk) {
        const d = qMul(qConj(bindOf(tr.j)), qOf(tr.j));
        const sw = swingOf(d, tr.axis);
        const prevBend = bend.get(tr.j);
        if (!prevBend || !(prevBend.deg >= sw)) bend.set(tr.j, { bone: name(tr.j), kind: tr.kind, deg: sw, t });
      }
      if (hips !== undefined) {
        const W = worldAt(local);
        hipsAt.push(pos(W, hips));
        if (k === 0 || k === n) {
          const h = pos(W, hips);
          ends.push(sk.joints.map((j) => {
            const p = pos(W, j);
            return [p[0] - h[0], p[1], p[2] - h[2]];
          }));
        }
        feet.forEach((f, i) => feetAt[i].push(pos(W, f)));
      }
    }
    const dt = clip.seconds / n;
    const loopGap = ends.length === 2 ? Math.max(0, ...ends[0].map((p, i) => Math.hypot(p[0] - ends[1][i][0], p[1] - ends[1][i][1], p[2] - ends[1][i][2]))) : 0;
    // the travel is over the clip's keyed time: a provider's clip often starts at its second frame, not 0
    const start = clip.channels.length ? Math.min(...clip.channels.map((c) => c.times[0])) : 0;
    const keyed = clip.seconds - Math.max(0, Math.min(start, clip.seconds));
    // ground speed: root travel (the hips' net horizontal move over the clip) when it travels, else the planted feet
    // against the hips (a foot on the ground moves back past the hips at the body's speed, in place or not); both along
    // the body's own front (across the line between its two feet in the bind pose: the same whichever way the body faces,
    // and a planted foot's sway to the side as the hips rock is no stride), or across it for a clip named as a sidestep;
    // `across` keeps what moved the other way. A body with other than two feet is measured in any direction.
    let speed: Speed | null = null;
    if (hipsAt.length > 1 && clip.seconds > 0) {
      const a = hipsAt[0];
      const b = hipsAt[hipsAt.length - 1];
      const net = Math.hypot(b[0] - a[0], b[2] - a[2]);
      const pairs: number[] = [];
      const pairsAcross: number[] = [];
      let stances = 0;
      const front = bindFront;
      const axis = front && SIDEWAYS.test(clip.name) ? [-front[1], front[0]] : front;
      const along = (d: number[]) => (axis ? Math.abs(d[0] * axis[0] + d[1] * axis[1]) : Math.hypot(d[0], d[1]));
      const across = (d: number[]) => (axis ? Math.abs(d[0] * axis[1] - d[1] * axis[0]) : 0);
      feetAt.forEach((ps) => {
        let minY = Infinity;
        for (const p of ps) minY = Math.min(minY, p[1]);
        const tol = 0.03 * (figure / 1.75);
        let run = 0;
        for (let k = 1; k < ps.length; k++) {
          const down = ps[k][1] - minY < tol && ps[k - 1][1] - minY < tol;
          if (!down) {
            run = 0;
            continue;
          }
          if (run === 0) stances++;
          run++;
          const rel0 = [ps[k - 1][0] - hipsAt[k - 1][0], ps[k - 1][2] - hipsAt[k - 1][2]];
          const rel1 = [ps[k][0] - hipsAt[k][0], ps[k][2] - hipsAt[k][2]];
          const d = [rel1[0] - rel0[0], rel1[1] - rel0[1]];
          pairs.push(along(d) / dt);
          pairsAcross.push(across(d) / dt);
        }
      });
      const feetSpeed = median(pairs);
      const feetAcross = median(pairsAcross);
      const time = keyed > 0 ? keyed : clip.seconds;
      const travel = [b[0] - a[0], b[2] - a[2]];
      // `across`: only where a front was measured along
      const side = (v: number | null) => (axis && v !== null ? { across: r2(v) } : {});
      if (net > 0.1 * (figure / 1.75)) speed = { mps: r2(along(travel) / time), from: 'root', ...side(across(travel) / time), ...(feetSpeed !== null ? { feet: r2(feetSpeed) } : {}) };
      else if (feetSpeed !== null) speed = { mps: r2(feetSpeed), from: 'feet', ...side(feetAcross), stances };
    }
    let crouch: ClipRow['crouch'] = null;
    if (restHipsY && hipsAt.length) {
      const mean = hipsAt.reduce((s, p) => s + p[1], 0) / hipsAt.length;
      const drop = restHipsY - mean;
      if (drop > CROUCH_SHARE * restHipsY) crouch = { drop: r2(drop), share: r2(drop / restHipsY) };
    }
    const top = (m: Map<number, Worst>): Worst[] => [...m.values()].sort((x, y) => y.deg - x.deg).map((e) => ({ ...e, deg: r1(e.deg), ...(e.twist !== undefined ? { twist: r1(e.twist) } : {}), t: r2(e.t) }));
    const kind = clipKind(clip.name);
    clips.push({
      name: clip.name,
      seconds: clip.seconds,
      samples: n + 1,
      kind: kind?.kind ?? null,
      down: RX_DOWN.test(clip.name),
      twist: top(twist),
      bend: top(bend),
      fromBind: top(fromBind).slice(0, 3),
      speed,
      crouch,
      loops: loopGap <= LOOP_TOLERANCE * figure,
      loopGap: r2(loopGap),
    });
  }
  return { fps, limbs: limbs.size, figure: r2(figure), clips, unsampled };
}

/**
 * The game's use of each clip: "stalk 1.5-2.7, run 6" (an asset page's "Speeds:" line or --speeds): clip name to the
 * body speeds (m/s, one value or a range) the game moves the figure at while it plays. Returns the parsed map or
 * { error }.
 */
export function parseSpeeds(text: unknown): { uses: Map<string, [number, number]>; error?: undefined } | { error: string; uses?: undefined } {
  const uses = new Map<string, [number, number]>();
  for (const part of String(text ?? '').split(/[,;]/).map((s) => s.trim()).filter(Boolean)) {
    const m = /^([A-Za-z][\w.|-]*)\s*(?:=|:|\s)\s*(\d+(?:\.\d+)?)(?:\s*(?:-|to|\.\.)\s*(\d+(?:\.\d+)?))?\s*(?:m\/s)?(?:\s*\(.*\))?$/i.exec(part);
    if (!m) return { error: `"${part}" is not <clip> <m/s> or <clip> <min>-<max> (e.g. "stalk 1.5-2.7, run 6")` };
    const lo = Number(m[2]);
    const hi = m[3] !== undefined ? Number(m[3]) : lo;
    if (!(lo > 0) || !(hi >= lo) || hi > 50) return { error: `"${part}": speeds are metres per second, low to high (e.g. 1.5-2.7)` };
    uses.set(m[1], [lo, hi]);
  }
  if (!uses.size) return { error: 'no clip speeds given (e.g. "stalk 1.5-2.7, run 6")' };
  return { uses };
}

/**
 * A locomotion clip: named as one (walk, run, creep...), or a stride in place (planted feet moving 0.3 m/s or more);
 * a clip that only travels through root motion (a stagger, a climb) is not one unless its name says so.
 */
export const isLocomotion = (c: ClipRow): c is ClipRow & { speed: Speed } => !!c.speed && !c.down && (Boolean(c.kind) || (c.speed.from === 'feet' && c.speed.mps >= 0.3));

/** The band of body speeds a clip of `mps` reads right at (RATE_BAND). */
export const playBand = (mps: number) => [r2(mps * RATE_BAND[0]), r2(mps * RATE_BAND[1])];

/**
 * Findings for a clip report (clipReport): clip-twist (a limb rolled past the limit in the clip itself),
 * clip-speed-off (the game plays a clip at body speeds its own speed cannot cover inside RATE_BAND, from a
 * "Speeds:" line or --speeds; or a clip whose name says walk, run or creep moving at another kind's speed), and the
 * clip-speeds note (each locomotion clip's own speed and the body speeds it reads right at).
 */
export function clipFindings(report: (Omit<ClipReport, 'unsampled'> & { unsampled?: ClipReport['unsampled'] }) | null, want: { speeds?: string | null; from?: Record<string, string>; height?: number | null; rigHeight?: number | null } = {}): Finding[] {
  const out: Finding[] = [];
  const add = (level: Finding['level'], code: string, message: string) => out.push({ level, code, message });
  // keys clipReport could not read (its own words) are most often a compressed file's: the file before it was compressed reads
  const unread = report?.unsampled?.some((u) => u.why.includes('could not be read')) ? ', or check the file before it is compressed' : '';
  if (report?.unsampled?.length) add('note', 'clip-unsampled', `${report.unsampled.map((u) => `"${u.name}" (${u.why})`).join(', ')} could not be sampled, so the clip checks skipped ${report.unsampled.length === 1 ? 'it' : 'them'}: re-export ${report.unsampled.length === 1 ? 'the clip' : 'those clips'}${unread}`);
  if (!report?.clips?.length) return out;
  // the game fits the figure to the page's height: the clip's speeds scale with it
  const fit = want.height && want.rigHeight && want.rigHeight > 0 ? want.height / want.rigHeight : 1;
  // the figure the game shows: the name bands scale with it, as the speeds do (one scale for both)
  const shown = fit !== 1 && want.height ? want.height : report.figure;
  const fitNote = Math.abs(fit - 1) > 0.02 ? ` (at the page's ${want.height} m: the file's figure is ${want.rigHeight} m)` : '';
  const mps = (c: ClipRow) => (c.speed ? r2(c.speed.mps * fit) : null);
  // a clip that steps across the body's front more than along it: made for a body facing another way
  const sideways = (c: ClipRow) => (c.speed?.across !== undefined && c.speed.across > c.speed.mps ? `; it steps sideways, ${r2(c.speed.across * fit)} m/s across its front: a clip made for a body facing another way (check the front the model was turned to before it was rigged)` : '');
  const twisted = report.clips.map((c) => ({ c, bad: c.twist.filter((t) => t.deg > CLIP_LIMITS.twist) })).filter((x) => x.bad.length);
  if (twisted.length) {
    const list = twisted.map(({ c, bad }) => `${c.name} ${bad.map((t) => `${t.bone} ${Math.round(t.deg)} deg at ${t.t} s`).join(', ')}${c.down ? ' (a body going down)' : ''}`).join('; ');
    add('warning', 'clip-twist', `${twisted.length === 1 ? 'a clip rolls' : `${twisted.length} clips roll`} a limb past ${CLIP_LIMITS.twist} deg about the bone's own axis from the bind pose, in the clip itself: ${list}. The skin candy-wraps there before any IK layer runs (a flat pale sheet across the shoulder or knee). Re-export the clip with the roll kept under about 60 deg (or on twist bones), retarget it to this rig, or pick another clip; pixelriver rig check measures the same twist in the running game`);
  }
  const speeds = want.speeds ? parseSpeeds(want.speeds) : null;
  const from = want.from?.speeds ? ` (${want.from.speeds})` : '';
  if (speeds && 'error' in speeds && speeds.error) add('warning', 'speeds-unreadable', `the Speeds line${from} could not be read: ${speeds.error}`);
  const useMap = speeds && 'uses' in speeds ? speeds.uses : null;
  const used = new Set();
  const findClip = (name: string) => report.clips.find((x) => x.name === name) ?? report.clips.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (useMap) {
    // one page often lists several models (a characters.md: the hero, the guard, the sidearm): a clip another
    // model has is not this file's; only a line naming none of this file's clips is a finding
    const missing = [...useMap.keys()].filter((n) => !findClip(n) && !report.unsampled?.some((u) => u.name.toLowerCase() === n.toLowerCase()));
    if (missing.length === useMap.size) {
      add('warning', 'clip-speed-off', `Speeds${from} names ${missing.map((n) => `"${n}"`).join(', ')}, none of them a clip of this file (clips: ${report.clips.map((x) => x.name).slice(0, 12).join(', ')})`);
    }
    for (const [clipName, [lo, hi]] of useMap) {
      const c = findClip(clipName);
      if (!c) continue;
      used.add(c.name);
      const own = mps(c);
      if (!own || own < 0.05) {
        add('warning', 'clip-speed-off', `the game moves the body at ${lo === hi ? lo : `${lo}-${hi}`} m/s while "${c.name}" plays${from}, but the clip itself does not travel (no root motion and no planted-foot stride): its feet slide at the body's speed; play a locomotion clip there`);
        continue;
      }
      const rates = [r2(lo / own), r2(hi / own)];
      if (rates[0] >= RATE_BAND[0] && rates[1] <= RATE_BAND[1]) continue;
      const crouched = c.crouch ? ` (a crouched clip: the hips ${Math.round(c.crouch.share * 100)}% below rest)` : '';
      const creepAsWalk = (c.kind === 'creep' || c.crouch) && hi > (NAME_BANDS[0].band[1] * shown) / 1.75 ? ' A creep clip time-scaled up to a walk reads as frantic, sliding legs.' : '';
      add(
        'warning',
        'clip-speed-off',
        `"${c.name}" moves the body ${own} m/s${fitNote}${crouched}; the game plays it at ${lo === hi ? lo : `${lo}-${hi}`} m/s${from}, so it runs at ${rates[0] === rates[1] ? rates[0] : `${rates[0]}-${rates[1]}`}x (reads right at ${RATE_BAND[0]}-${RATE_BAND[1]}x: ${playBand(own).join('-')} m/s).${creepAsWalk} Pick clips by speed band (switch to a walk or run clip whose own speed covers it: the kit's three-pose pickClip), never by time-scaling one clip across every speed`,
      );
    }
  }
  for (const c of report.clips) {
    if (used.has(c.name) || !c.kind || !c.speed) continue;
    const band = (NAME_BANDS.find((b) => b.kind === c.kind)?.band ?? [0, Infinity]).map((v) => r2((v * shown) / 1.75));
    const own = mps(c)!; // c.speed is set (the continue above), so mps gives a number
    if (own >= band[0] * 0.75 && own <= band[1] * 1.3) continue;
    add('warning', 'clip-speed-off', `"${c.name}" is named a ${c.kind} but moves the body ${own} m/s${fitNote} (a ${c.kind} moves about ${band[0]}-${band[1]} m/s for this figure)${sideways(c)}: check what it really is before the game plays it as a ${c.kind}; write "Speeds: ${c.name} <m/s>" on its asset page to check the game's use`);
  }
  const loco = report.clips.filter(isLocomotion);
  if (loco.length) {
    // a locomotion clip has a speed (isLocomotion), so mps gives a number
    const rows = loco.map((c) => `${c.name} ${mps(c)} m/s${c.speed.across !== undefined && c.speed.across > c.speed.mps ? ` (${r2(c.speed.across * fit)} m/s across its front)` : ''}${c.crouch ? ' (crouched)' : ''}, plays right at ${playBand(mps(c)!).join('-')} m/s`);
    add('note', 'clip-speeds', `locomotion clips' own ground speeds${fitNote}: ${rows.join('; ')}.${useMap ? '' : ' Write "Speeds: <clip> <m/s or min-max>, ..." on its asset page (or pass --speeds) to check the speeds the game plays each one at'}`);
  }
  return out;
}

/** The short clip lines of a model's row: the most-twisted limb bone of each clip that has one over 45 deg. */
export function clipSummary(report: ClipReport | null | undefined) {
  if (!report?.clips?.length) return null;
  const worst = report.clips
    .map((c) => ({ c, t: c.twist[0] }))
    .filter((x) => x.t && x.t.deg > 45)
    .sort((a, b) => b.t.deg - a.t.deg)
    .slice(0, 4)
    .map((x) => `${x.c.name} ${x.t.bone} ${Math.round(x.t.deg)} deg`);
  return { clips: report.clips.length, worstTwist: worst };
}
