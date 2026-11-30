// Pose helpers for three.js rigs (copied into the game with the playtest kit, where the copy stays Game Code, copyright
// Pixel River Inc., under the licence the notice file and kit.json beside it name: use and change it inside this game,
// never offer it on its own). They keep procedural layers from breaking a skinned body:
//   - twist: an IK or aim layer that swings a limb also rolls it about its own axis; past about 60-90 degrees the skin
//     candy-wraps (a flat pale sheet across the shoulder). limitTwist() clamps a bone's roll against its rest pose and
//     moves the excess into the next bone (the forearm takes what the upper arm may not), so the elbow and the hand stay
//     exactly where the layer put them; keepClipTwist() keeps the clip's own roll under an IK swing; twoBoneIK() solves
//     an arm or a leg and applies both.
//   - lean: spreadLean() splits a bend over every spine bone instead of kinking one.
//   - stride: pickClip() switches clips by speed band (walk, jog, run) and plays each within 0.8-1.25x of its own speed,
//     instead of time-scaling one clip across every speed (a creep clip fast-forwarded to a walk slides its feet).
// Duck-typed on three's objects (Object3D / Bone: position, quaternion with set(), matrixWorld.elements,
// updateWorldMatrix or updateMatrixWorld, parent, children): no import, so it runs with any three version.

const DEG = 180 / Math.PI;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// ------------------------------------------------------------------------------------------------ quaternion math
// quaternions are [x, y, z, w] arrays (three's Quaternion order); vectors [x, y, z]
export const qMul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
export const qConj = (q) => [-q[0], -q[1], -q[2], q[3]];
export function qNorm(q) {
  const n = Math.hypot(q[0], q[1], q[2], q[3]);
  return n > 1e-12 ? [q[0] / n, q[1] / n, q[2] / n, q[3] / n] : [0, 0, 0, 1];
}
const len = (v) => Math.hypot(v[0], v[1], v[2]);
export function vNorm(v) {
  const n = len(v);
  return n > 1e-12 ? [v[0] / n, v[1] / n, v[2] / n] : [0, 0, 0];
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** The angle between two vectors in radians. */
const angleOf = (a, b) => Math.acos(clamp(dot(vNorm(a), vNorm(b)), -1, 1));
/** A unit quaternion turning by `rad` about a unit axis. */
export function qAxis(axis, rad) {
  const a = vNorm(axis);
  const s = Math.sin(rad / 2);
  return [a[0] * s, a[1] * s, a[2] * s, Math.cos(rad / 2)];
}
/** v turned by the unit quaternion q. */
export function qRotate(q, v) {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}
/** The shortest rotation taking direction a to direction b. */
export function qFromTo(a, b) {
  const u = vNorm(a);
  const v = vNorm(b);
  const c = dot(u, v);
  if (c < -0.999999) {
    const ortho = Math.abs(u[0]) < 0.9 ? cross(u, [1, 0, 0]) : cross(u, [0, 1, 0]);
    return qAxis(ortho, Math.PI);
  }
  const x = cross(u, v);
  return qNorm([x[0], x[1], x[2], 1 + c]);
}

/**
 * Swing-twist decomposition of q about a unit axis: q = swing * twist, twist turning about the axis by twistDeg
 * (signed, -180..180), swing tilting the axis.
 * @returns {{ swing: number[], twist: number[], twistDeg: number }}
 */
export function swingTwist(q, axis) {
  const a = vNorm(axis);
  const p = q[0] * a[0] + q[1] * a[1] + q[2] * a[2];
  let twist = [a[0] * p, a[1] * p, a[2] * p, q[3]];
  const n = Math.hypot(twist[0], twist[1], twist[2], twist[3]);
  twist = n < 1e-9 ? [0, 0, 0, 1] : [twist[0] / n, twist[1] / n, twist[2] / n, twist[3] / n];
  if (twist[3] < 0) twist = twist.map((v) => -v);
  const s = Math.hypot(twist[0], twist[1], twist[2]);
  const ang = 2 * Math.atan2(s, twist[3]) * DEG;
  const sign = twist[0] * a[0] + twist[1] * a[1] + twist[2] * a[2] >= 0 ? 1 : -1;
  return { swing: qMul(q, qConj(twist)), twist, twistDeg: ang * sign };
}

// ------------------------------------------------------------------------------------------------ matrices
/** The inverse of a column-major 4x4, or null when it is singular. */
export function mInv(m) {
  const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m;
  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;
  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-20) return null;
  const d = 1 / det;
  return [
    (a11 * b11 - a12 * b10 + a13 * b09) * d, (a02 * b10 - a01 * b11 - a03 * b09) * d, (a31 * b05 - a32 * b04 + a33 * b03) * d, (a22 * b04 - a21 * b05 - a23 * b03) * d,
    (a12 * b08 - a10 * b11 - a13 * b07) * d, (a00 * b11 - a02 * b08 + a03 * b07) * d, (a32 * b02 - a30 * b05 - a33 * b01) * d, (a20 * b05 - a22 * b02 + a23 * b01) * d,
    (a10 * b10 - a11 * b08 + a13 * b06) * d, (a01 * b08 - a00 * b10 - a03 * b06) * d, (a30 * b04 - a31 * b02 + a33 * b00) * d, (a21 * b02 - a20 * b04 - a23 * b00) * d,
    (a11 * b07 - a10 * b09 - a12 * b06) * d, (a00 * b09 - a01 * b07 + a02 * b06) * d, (a31 * b01 - a30 * b03 - a32 * b00) * d, (a20 * b03 - a21 * b01 + a22 * b00) * d,
  ];
}
/** a * b (column-major 4x4). */
export function mMul(a, b) {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return out;
}
/** The scale along each local axis of a column-major 4x4 (its columns' lengths): an object's world scale from its matrixWorld. */
export const colScales = (m) => [Math.hypot(m[0], m[1], m[2]), Math.hypot(m[4], m[5], m[6]), Math.hypot(m[8], m[9], m[10])];
/** The rotation of a column-major 4x4 (scale removed) as [x, y, z, w]. */
export function quatOfMatrix(m) {
  const sx = Math.hypot(m[0], m[1], m[2]) || 1;
  const sy = Math.hypot(m[4], m[5], m[6]) || 1;
  const sz = Math.hypot(m[8], m[9], m[10]) || 1;
  const [m11, m21, m31, m12, m22, m32, m13, m23, m33] = [m[0] / sx, m[1] / sx, m[2] / sx, m[4] / sy, m[5] / sy, m[6] / sy, m[8] / sz, m[9] / sz, m[10] / sz];
  const tr = m11 + m22 + m33;
  let q;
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

// ------------------------------------------------------------------------------------------------ three objects
const getQ = (o) => [o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w];
const setQ = (o, q) => {
  const n = qNorm(q);
  o.quaternion.set(n[0], n[1], n[2], n[3]);
};
/** Bring an object's world matrix (and its parents') up to date. */
export function updateWorld(o) {
  if (typeof o.updateWorldMatrix === 'function') o.updateWorldMatrix(true, true);
  else if (typeof o.updateMatrixWorld === 'function') o.updateMatrixWorld(true);
}
/** An object's world position as [x, y, z] (its matrixWorld as it stands). */
export const worldPos = (o) => {
  const e = o.matrixWorld.elements;
  return [e[12], e[13], e[14]];
};
/** An object's world rotation as [x, y, z, w]. */
export const worldQuat = (o) => quatOfMatrix(o.matrixWorld.elements);
const parentWorldQuat = (o) => (o.parent ? worldQuat(o.parent) : [0, 0, 0, 1]);
/** Set an object's local rotation so its world rotation becomes q (its parent's world matrix as it stands). */
export function setWorldQuat(o, q) {
  setQ(o, qMul(qConj(parentWorldQuat(o)), q));
}

/** The bone's own axis in its local space: towards its child joint (the first child bone, else the first child). */
export function boneAxis(bone, child = null) {
  const c = child ?? (bone.children ?? []).find((k) => k.isBone) ?? (bone.children ?? [])[0];
  if (!c) return [0, 1, 0];
  const a = vNorm([c.position.x, c.position.y, c.position.z]);
  return len(a) ? a : [0, 1, 0];
}

/**
 * The rest (bind) local rotation of every bone of a skeleton, from its inverse bind matrices (the pose the skin was
 * bound in), as a Map(bone -> [x, y, z, w]); a bone without one keeps its current local rotation. Take it once at
 * load, before any clip plays.
 * @param {{ bones: any[], boneInverses?: Array<{ elements: number[] }> }} skeleton
 */
export function restPose(skeleton) {
  const rest = new Map();
  const bones = skeleton.bones ?? [];
  const inv = bones.map((_, i) => (skeleton.boneInverses?.[i]?.elements ? Array.from(skeleton.boneInverses[i].elements) : null));
  bones.forEach((b, i) => {
    const p = bones.indexOf(b.parent);
    const bindW = inv[i] ? mInv(inv[i]) : null;
    if (p >= 0 && inv[p] && bindW) rest.set(b, quatOfMatrix(mMul(inv[p], bindW)));
    else rest.set(b, getQ(b));
  });
  return rest;
}

/**
 * Set a bone's roll about its own axis (against its rest rotation) to `deg`, keeping its swing. With `into` (the next
 * bone down the chain, child of this one) the change is handed to it so it keeps its world rotation: the joint below
 * and everything under it stay exactly where they were; only the roll moves. Returns the roll before and after.
 * @param {any} bone
 * @param {number} deg
 * @param {{ rest: number[], axis?: number[], into?: any }} opts
 */
export function setTwist(bone, deg, { rest, axis = boneAxis(bone), into = null } = {}) {
  const q = getQ(bone);
  const d = qMul(qConj(rest), q);
  const { swing, twistDeg } = swingTwist(d, axis);
  const next = qMul(rest, qMul(swing, qAxis(axis, deg / DEG)));
  setQ(bone, next);
  if (into) {
    // the child's local rotation is expressed in this bone's frame: undo the change of this bone's rotation there
    const change = qMul(qConj(next), q);
    setQ(into, qMul(change, getQ(into)));
  }
  return { before: twistDeg, after: deg };
}

/**
 * Clamp a bone's roll about its own axis to +-maxDeg against its rest rotation (the candy-wrap limit), handing the
 * excess to `into` (the forearm under an upper arm, the hand under a forearm) so nothing else moves. Returns
 * { twistDeg (before), keptDeg, movedDeg }.
 * @param {any} bone
 * @param {{ rest: number[], axis?: number[], maxDeg?: number, into?: any }} opts
 */
export function limitTwist(bone, { rest, axis = boneAxis(bone), maxDeg = 60, into = null } = {}) {
  const { twistDeg } = swingTwist(qMul(qConj(rest), getQ(bone)), axis);
  const kept = clamp(twistDeg, -maxDeg, maxDeg);
  if (kept !== twistDeg) setTwist(bone, kept, { rest, axis, into });
  return { twistDeg, keptDeg: kept, movedDeg: twistDeg - kept };
}

/**
 * After an IK or aim layer replaced a bone's rotation, give it back the roll the clip had (`clipQ`: the bone's local
 * rotation before the layer), keeping the layer's swing. With `into`, the joint below keeps its world rotation.
 */
export function keepClipTwist(bone, clipQ, { rest, axis = boneAxis(bone), into = null, maxDeg = 180 } = {}) {
  const want = swingTwist(qMul(qConj(rest), clipQ), axis).twistDeg;
  return setTwist(bone, clamp(want, -maxDeg, maxDeg), { rest, axis, into });
}

/**
 * Two-bone IK (an arm: upper arm, forearm, hand; a leg: thigh, shin, foot): bend the middle joint and swing the chain so
 * `end` reaches `target` (world [x, y, z]), the middle joint turned towards `pole` (world, optional: else the current
 * bend plane is kept), then clamp the roll of the upper and lower bone (`twistDeg`, default 60 and 80) handing the
 * excess down the chain, so the skin never candy-wraps. `rest`: restPose() of the skeleton. Returns the reach error (m)
 * and the rolls moved.
 * @param {any} upper
 * @param {any} lower
 * @param {any} end
 * @param {number[]} target
 * @param {{ rest: Map<any, number[]>, pole?: number[], twistDeg?: [number, number] }} opts
 */
export function twoBoneIK(upper, lower, end, target, { rest, pole = null, twistDeg = [60, 80] } = {}) {
  updateWorld(upper);
  const a = worldPos(upper);
  const b = worldPos(lower);
  const c = worldPos(end);
  const l1 = len(sub(b, a));
  const l2 = len(sub(c, b));
  const t = [target[0], target[1], target[2]];
  const d = clamp(len(sub(t, a)), 1e-4, (l1 + l2) * 0.9999);
  // 1. bend the middle joint to the angle that makes the reach d (law of cosines), in the current bend plane
  let n = cross(sub(a, b), sub(c, b));
  if (len(n) < 1e-9) n = pole ? cross(sub(b, a), sub(pole, a)) : cross(sub(b, a), [0, 0, 1]);
  if (len(n) < 1e-9) n = [1, 0, 0];
  n = vNorm(n);
  const want = Math.acos(clamp((l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2), -1, 1));
  const have = angleOf(sub(a, b), sub(c, b));
  setWorldQuat(lower, qMul(qAxis(n, want - have), worldQuat(lower)));
  updateWorld(upper);
  // 2. swing the chain from the root so the end points at the target
  const c2 = worldPos(end);
  let turn = qFromTo(sub(c2, a), sub(t, a));
  setWorldQuat(upper, qMul(turn, worldQuat(upper)));
  updateWorld(upper);
  // 3. turn the bend plane about the root-to-target line so the middle joint faces the pole
  if (pole) {
    const axis = vNorm(sub(t, a));
    const flat = (p) => {
      const v = sub(p, a);
      return sub(v, scale(axis, dot(v, axis)));
    };
    const bj = flat(worldPos(lower));
    const pj = flat(pole);
    if (len(bj) > 1e-6 && len(pj) > 1e-6) {
      const ang = Math.atan2(dot(cross(bj, pj), axis), dot(bj, pj));
      turn = qAxis(axis, ang);
      setWorldQuat(upper, qMul(turn, worldQuat(upper)));
      updateWorld(upper);
    }
  }
  // 4. the roll limits: the upper bone hands its excess roll to the lower, the lower to the end
  const moved = [];
  if (rest?.get(upper)) moved.push(limitTwist(upper, { rest: rest.get(upper), axis: boneAxis(upper, lower), maxDeg: twistDeg[0], into: lower }).movedDeg);
  if (rest?.get(lower)) moved.push(limitTwist(lower, { rest: rest.get(lower), axis: boneAxis(lower, end), maxDeg: twistDeg[1], into: end }).movedDeg);
  updateWorld(upper);
  return { error: len(sub(worldPos(end), t)), moved };
}

/**
 * Spread a bend of `deg` over every bone of a spine (hips to neck, in order), each turning by its share about `axis`
 * (in each bone's local space; default +X, a forward pitch for most rigs), so the lean curves instead of kinking at
 * one joint. `weights` (default even) splits it.
 */
export function spreadLean(bones, deg, { axis = [1, 0, 0], weights = null } = {}) {
  const w = weights ?? bones.map(() => 1);
  const total = w.reduce((s, v) => s + v, 0) || 1;
  bones.forEach((b, i) => setQ(b, qMul(getQ(b), qAxis(axis, ((deg * w[i]) / total) / DEG))));
}

// ------------------------------------------------------------------------------------------------ stride
/** The playback rates a locomotion clip reads right at (rate = the body's speed / the clip's own speed). */
export const RATE_BAND = Object.freeze([0.8, 1.25]);

/**
 * Pick the clip for a body speed from speed bands: each band is a locomotion clip and its own ground speed (m/s: from
 * the model check's clip-speeds line, or clipGroundSpeed(clip, { root: model })), plus `{ clip, speed: 0 }` for
 * standing. The clip whose own speed needs a rate nearest 1 wins, the current one kept while its rate stays within RATE_BAND widened by
 * `hysteresis` (no flicker at a boundary). The rate is clamped to RATE_BAND; `slide` is how fast the feet would slide
 * (m/s) when the speed falls between two bands (add a clip there, or blend the two).
 * @param {Array<{ clip: string, speed: number }>} bands
 * @param {number} speed
 * @param {{ current?: string|null, hysteresis?: number, standBelow?: number }} [opts]
 * @returns {{ clip: string|null, rate: number, slide: number, inBand: boolean }}
 */
export function pickClip(bands, speed, { current = null, hysteresis = 0.1, standBelow = null } = {}) {
  const moving = bands.filter((b) => b.speed > 0).sort((x, y) => x.speed - y.speed);
  const stand = bands.find((b) => !(b.speed > 0)) ?? null;
  const v = Math.max(0, Number(speed) || 0);
  const floor = standBelow ?? (moving.length ? moving[0].speed * RATE_BAND[0] * 0.5 : Infinity);
  if (v < floor || !moving.length) return { clip: stand ? stand.clip : null, rate: 1, slide: stand ? v : 0, inBand: true };
  const rateOf = (b) => v / b.speed;
  const cur = moving.find((b) => b.clip === current);
  if (cur) {
    const r = rateOf(cur);
    if (r >= RATE_BAND[0] - hysteresis && r <= RATE_BAND[1] + hysteresis) {
      const rate = clamp(r, RATE_BAND[0], RATE_BAND[1]);
      return { clip: cur.clip, rate, slide: Math.abs(v - cur.speed * rate), inBand: r >= RATE_BAND[0] && r <= RATE_BAND[1] };
    }
  }
  const best = moving.reduce((x, y) => (Math.abs(Math.log(rateOf(y))) < Math.abs(Math.log(rateOf(x))) ? y : x));
  const r = rateOf(best);
  const rate = clamp(r, RATE_BAND[0], RATE_BAND[1]);
  return { clip: best.clip, rate, slide: Math.abs(v - best.speed * rate), inBand: r === rate };
}

/**
 * A clip's own ground speed from its root motion: the net horizontal travel of the hips' position track over the clip,
 * in m/s of the game's world. The track is in the units of the hips bone's parent, which is rarely metres: a Meshy or
 * Mixamo armature is scaled 0.01 with its bones in cm (a raw track reads 100x fast), and a Z-up armature puts forward
 * travel in its local Y. So pass `root`, the model as the game places it (fitted and scaled): the travel is mapped
 * through the hips' parent's world matrix, scale and turn included. Without `root`, `scale` is the world scale of the
 * hips bone's parent (the model's scale times the armature's: 0.01 x the model's on a Meshy rig), default 1 (a track
 * already in metres, Y up). null for a clip in place (under 5 cm of travel in the world).
 * @param {{ duration: number, tracks: Array<{ name: string, values: ArrayLike<number> }> }} clip a three AnimationClip
 * @param {{ root?: any, hips?: RegExp, scale?: number }} [opts]
 */
export function clipGroundSpeed(clip, { root = null, hips = /hips|pelvis|root/i, scale = 1 } = {}) {
  const tr = (clip.tracks ?? []).find((t) => /\.position$/.test(t.name) && hips.test(t.name.split('.')[0]));
  if (!tr || !(clip.duration > 0) || tr.values.length < 6) return null;
  const v = tr.values;
  const n = v.length;
  const d = [v[n - 3] - v[0], v[n - 2] - v[1], v[n - 1] - v[2]];
  let net;
  if (root) {
    const node = tr.name.split('.')[0];
    let bone = null;
    const visit = (o) => {
      if (bone) return;
      if (o.name === node) bone = o;
      for (const c of o.children ?? []) visit(c);
    };
    visit(root);
    if (!bone) throw new Error(`clipGroundSpeed: no node "${node}" under the model (the track ${tr.name})`);
    updateWorld(root);
    const m = bone.parent?.matrixWorld?.elements;
    const w = m ? [m[0] * d[0] + m[4] * d[1] + m[8] * d[2], m[1] * d[0] + m[5] * d[1] + m[9] * d[2], m[2] * d[0] + m[6] * d[1] + m[10] * d[2]] : d;
    net = Math.hypot(w[0], w[2]);
  } else {
    net = Math.hypot(d[0], d[2]) * scale;
  }
  return net > 0.05 ? net / clip.duration : null;
}
