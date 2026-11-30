// Holding one object in a hand, for three.js (copied into the game with the playtest kit, where the copy stays Game Code,
// copyright Pixel River Inc., under the licence the notice file and kit.json beside it name: use and change it inside
// this game, never offer it on its own). The contract a hold check measures:
//   - the held object hangs from the hand bone (a socket on the bone, never posed in the frame beside it), so the hand's
//     orientation carries it;
//   - its `grip` marker (an empty: +Y runs up the handle) sits on the palm, the grip running across the palm's knuckle
//     line; its `muzzle` marker (a weapon) is where shots start, along the bore; `fore` / `support` is where the second
//     hand goes on a two-handed hold;
//   - game.holds (holds.state() in definePlaytest) reports each hold's measured numbers (the held object's drawn length
//     and world scale among them) and its aim origin and direction.
// Bone scale: a Meshy or Mixamo armature is scaled 0.01 with its bones in cm, so the hand bone's world scale is 0.01 and
// anything parented to it is drawn 100x small. handFrame's palm is in the hand bone's own units (cm there); attachHeld
// cancels the hand bone's world scale, so the held object keeps the size it is drawn at before the call (make the model
// real size, then attach it: it hangs at 1:1) and its offset is in metres.
// Markers come from the model (empties named grip / muzzle / fore) or from addMarkers(). The palm comes from the hand's
// own skinned vertices (handFrame). Duck-typed on three's objects (no import): position, quaternion with set(), scale,
// matrixWorld.elements, add(), traverse(), updateWorldMatrix; skinned meshes with geometry attributes, skeleton.bones,
// skeleton.boneInverses and bindMatrix.
import { colScales, mInv, mMul, qConj, qFromTo, qMul, qRotate, quatOfMatrix, twoBoneIK, updateWorld, vNorm, worldPos } from './three-pose.js';

const DEG = 180 / Math.PI;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (v) => Math.hypot(v[0], v[1], v[2]);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const r4 = (v) => (Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : null);
const r1 = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
const mean3 = (v) => (v[0] + v[1] + v[2]) / 3;
const arr = (p) => (Array.isArray(p) ? [p[0], p[1], p[2]] : [p.x, p.y, p.z]);
const apply = (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
const applyDir = (m, d) => [m[0] * d[0] + m[4] * d[1] + m[8] * d[2], m[1] * d[0] + m[5] * d[1] + m[9] * d[2], m[2] * d[0] + m[6] * d[1] + m[10] * d[2]];

/** The marker a node's name makes (the names a hold check reads): grip, muzzle, support, or null. */
export function markerKind(name) {
  const nm = String(name ?? '');
  if (/grip/i.test(nm) && !/fore.?grip/i.test(nm)) return 'grip';
  if (/muzzle|bore|barrel.?end/i.test(nm)) return 'muzzle';
  if (/support|fore.?grip|handguard|^fore$|fore[_.\s-]?end|forehand|off.?hand/i.test(nm)) return 'support';
  return null;
}

/** The marker nodes under a held object: { grip, muzzle, support } (the first of each; meshes and bones are never markers). */
export function findMarkers(held) {
  const out = {};
  const visit = (o) => {
    if (o !== held && !o.isMesh && !o.isBone) {
      const k = markerKind(o.name);
      if (k && !out[k]) out[k] = o;
    }
    for (const c of o.children ?? []) visit(c);
  };
  visit(held);
  return out;
}

/** three's Object3D class, found from any object (constructors are tried up its prototype chain; type is 'Object3D'). */
function object3DClass(o) {
  for (let p = Object.getPrototypeOf(o); p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
    try {
      const x = new p.constructor();
      if (x && x.isObject3D && x.type === 'Object3D') return p.constructor;
    } catch {
      // not constructible without arguments
    }
  }
  return null;
}

/**
 * Add the marker empties a model lacks, at points in the held object's own space (the model check prints estimates):
 * { grip: [x, y, z], gripUp?: [x, y, z] (the handle's up, default +Y), muzzle?: [x, y, z], support?: [x, y, z] }.
 * Existing markers are kept. Returns findMarkers(held).
 * @param {any} held
 * @param {{ grip?: number[], gripUp?: number[], muzzle?: number[], support?: number[] }} points
 * @param {{ Object3D?: new () => any }} [opts] three's Object3D (found from `held` when omitted)
 */
export function addMarkers(held, points, { Object3D = null } = {}) {
  const C = Object3D ?? object3DClass(held);
  if (!C) throw new Error('addMarkers needs three\'s Object3D: pass { Object3D }');
  const have = findMarkers(held);
  for (const [kind, name] of [['grip', 'grip'], ['muzzle', 'muzzle'], ['support', 'fore']]) {
    if (have[kind] || !points[kind]) continue;
    const m = new C();
    m.name = name;
    m.position.set(...arr(points[kind]));
    if (kind === 'grip' && points.gripUp) {
      const q = qFromTo([0, 1, 0], arr(points.gripUp));
      m.quaternion.set(q[0], q[1], q[2], q[3]);
    }
    held.add(m);
  }
  return findMarkers(held);
}

/**
 * The bore of a held object in its own space: `bore` when given, else the axis (+-X, +-Y, +-Z) nearest the grip-to-muzzle
 * line (models are built along an axis: a sidearm may fire along -Z), else +Z.
 */
export function boreOf(held, markers = findMarkers(held), bore = null) {
  if (bore) return vNorm(arr(bore));
  if (!markers.grip || !markers.muzzle) return [0, 0, 1];
  updateWorld(held);
  const inv = invRigid(held.matrixWorld.elements);
  const at = (o) => apply(mMul(inv, o.matrixWorld.elements), [0, 0, 0]);
  const d = sub(at(markers.muzzle), at(markers.grip));
  const k = [0, 1, 2].reduce((best, c) => (Math.abs(d[c]) > Math.abs(d[best]) ? c : best), 0);
  return [0, 1, 2].map((c) => (c === k ? Math.sign(d[c]) || 1 : 0));
}

/**
 * The hand's frame in the hand bone's own space, from the skinned vertices the hand bone (and the bones under it)
 * mostly moves, in the bind pose: `palm` (their centroid), `long` (wrist to fingertips), `across` (the knuckle line, the
 * axis a grip runs along), `normal` (out of the palm or the back: the sign is unknown, flip it in attachHeld), and
 * `fingerJoints` (bones under the hand: none means the hand cannot close on a grip).
 * @param {any} skinned a SkinnedMesh
 * @param {any|string} hand the hand bone or its name
 */
export function handFrame(skinned, hand) {
  const sk = skinned.skeleton;
  const bones = sk.bones;
  const i = typeof hand === 'string' ? bones.findIndex((b) => b.name === hand) : bones.indexOf(hand);
  if (i < 0) throw new Error(`handFrame: no bone ${typeof hand === 'string' ? hand : hand?.name} in the skeleton`);
  const under = new Set([i]);
  for (let changed = true; changed; ) {
    changed = false;
    bones.forEach((b, k) => {
      if (!under.has(k) && under.has(bones.indexOf(b.parent))) {
        under.add(k);
        changed = true;
      }
    });
  }
  const g = skinned.geometry;
  const pos = g.attributes.position;
  const si = g.attributes.skinIndex;
  const sw = g.attributes.skinWeight;
  const comp = (a, k, c) => (typeof a.getComponent === 'function' ? a.getComponent(k, c) : a.array[k * a.itemSize + c]);
  const toBone = mMul(sk.boneInverses[i].elements, skinned.bindMatrix?.elements ?? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const pts = [];
  for (let k = 0; k < pos.count; k++) {
    let w = 0;
    for (let c = 0; c < 4; c++) if (under.has(comp(si, k, c))) w += comp(sw, k, c);
    if (w < 0.5) continue;
    pts.push(apply(toBone, [comp(pos, k, 0), comp(pos, k, 1), comp(pos, k, 2)]));
  }
  if (pts.length < 4) throw new Error(`handFrame: only ${pts.length} vertices follow ${bones[i].name}`);
  const palm = [0, 1, 2].map((c) => pts.reduce((s, p) => s + p[c], 0) / pts.length);
  // principal axes (power iteration on the covariance, deflated): the longest is the hand's length, then the knuckle line
  const cov = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const p of pts) {
    const d = sub(p, palm);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) cov[r * 3 + c] += d[r] * d[c];
  }
  const axes = [];
  let m = cov.slice();
  for (let n = 0; n < 2; n++) {
    let v = n === 0 ? [0.57, 0.58, 0.58] : [0.58, -0.57, 0.58];
    for (let it = 0; it < 64; it++) v = vNorm([m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]]);
    const lambda = dot(v, [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]]);
    axes.push(v);
    m = m.map((x, k) => x - lambda * v[Math.floor(k / 3)] * v[k % 3]);
  }
  let long = axes[0];
  if (dot(long, palm) < 0) long = long.map((x) => -x); // from the wrist (the bone's origin) out to the fingers
  const across = vNorm(sub(axes[1], long.map((x) => x * dot(axes[1], long))));
  const normal = vNorm(cross(long, across));
  return { bone: bones[i], palm, long, across, normal, fingerJoints: under.size - 1, vertices: pts.length };
}

/** A rotation (as [x, y, z, w]) whose +Y is `up` and whose +Z is as close to `fwd` as the two allow. */
function frameQuat(up, fwd) {
  const y = vNorm(up);
  const z = vNorm(sub(fwd, y.map((v) => v * dot(fwd, y))));
  const x = cross(y, z);
  return quatOfMatrix([x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, 0, 0, 0, 1]);
}

/**
 * Hang `held` from the hand bone: it becomes the bone's child, placed so its grip marker sits on `palm` with the
 * handle's +Y along `up` and the bore (grip to muzzle, or `bore` in the held object's space) along `forward`. palm, up
 * and forward are in the hand bone's space (handFrame gives them: palm, across, long; `flip` turns the grip over).
 * The hand bone's world scale is cancelled (0.01 on a Meshy or Mixamo armature): the held object keeps the world size
 * it has before the call (its own scale, times its parents' when it sits in the scene), so a real-size model hangs at
 * 1:1 on any rig, and calling it again (the other hand) never changes the size. `offset` is in metres along the hand
 * bone's axes.
 * @param {any} hand the hand bone
 * @param {any} held
 * @param {{ palm: number[], up: number[], forward: number[], bore?: number[], flip?: boolean, offset?: number[] }} opts `bore`: boreOf()'s default
 * @returns {{ grip: any, muzzle: any|null, support: any|null, handScale: number }}
 */
export function attachHeld(hand, held, { palm, up, forward, bore = null, flip = false, offset = [0, 0, 0] }) {
  const mk = findMarkers(held);
  if (!mk.grip) throw new Error(`attachHeld: ${held.name || 'the held object'} has no grip marker (addMarkers first)`);
  // the size it is drawn at now, kept under the hand whatever the bone's scale
  updateWorld(held);
  const drawn = colScales(held.matrixWorld.elements);
  hand.add(held);
  updateWorld(hand);
  const k = mean3(colScales(hand.matrixWorld.elements)) || 1;
  held.scale.set(drawn[0] / k, drawn[1] / k, drawn[2] / k);
  held.position.set(0, 0, 0);
  held.quaternion.set(0, 0, 0, 1);
  updateWorld(held);
  // the grip marker's frame in the held object's space
  const inv = invRigid(held.matrixWorld.elements);
  const g = mMul(inv, mk.grip.matrixWorld.elements);
  const gripAt = [g[12], g[13], g[14]];
  const gripUp = vNorm([g[4], g[5], g[6]]);
  const boreDir = boreOf(held, mk, bore);
  // the held object's rotation in the hand: its (gripUp, bore) frame onto the hand's (up, forward) frame
  const want = frameQuat(flip ? up.map((v) => -v) : up, forward);
  const have = frameQuat(gripUp, boreDir);
  const q = qMul(want, qConj(have));
  held.quaternion.set(q[0], q[1], q[2], q[3]);
  // then its position, in the hand bone's units: the grip lands on the palm (the held object's scale under the hand counts)
  const s = [held.scale.x, held.scale.y, held.scale.z];
  const gs = qRotate(q, [gripAt[0] * s[0], gripAt[1] * s[1], gripAt[2] * s[2]]);
  held.position.set(palm[0] - gs[0] + offset[0] / k, palm[1] - gs[1] + offset[1] / k, palm[2] - gs[2] + offset[2] / k);
  updateWorld(held);
  return { grip: mk.grip, muzzle: mk.muzzle ?? null, support: mk.support ?? null, handScale: k };
}

/**
 * What the held object draws, in its own space: the bounds of its meshes (geometry.boundingBox, computed when
 * missing), its longest side and that axis; null when it has no mesh with a geometry.
 */
export function heldExtent(held) {
  updateWorld(held);
  const inv = mInv(held.matrixWorld.elements);
  if (!inv) return null;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  held.traverse((o) => {
    const g = o.isMesh ? o.geometry : null;
    if (!g) return;
    if (!g.boundingBox && typeof g.computeBoundingBox === 'function') g.computeBoundingBox();
    const b = g.boundingBox;
    if (!b?.min || !b?.max || !Number.isFinite(b.min.x) || !Number.isFinite(b.max.x)) return;
    const m = mMul(inv, o.matrixWorld.elements);
    for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
      const p = apply(m, [x, y, z]);
      for (let c = 0; c < 3; c++) {
        lo[c] = Math.min(lo[c], p[c]);
        hi[c] = Math.max(hi[c], p[c]);
      }
    }
  });
  if (!(hi[0] >= lo[0])) return null;
  const ext = hi.map((h, c) => h - lo[c]);
  const axis = [0, 1, 2].reduce((best, c) => (ext[c] > ext[best] ? c : best), 0);
  return { size: ext, length: ext[axis], axis };
}

/** The inverse of a rotation-translation(-uniform scale) matrix. */
function invRigid(m) {
  const sx = Math.hypot(m[0], m[1], m[2]) || 1;
  const s2 = sx * sx;
  const r = [m[0] / s2, m[4] / s2, m[8] / s2, 0, m[1] / s2, m[5] / s2, m[9] / s2, 0, m[2] / s2, m[6] / s2, m[10] / s2, 0, 0, 0, 0, 1];
  const t = apply(r, [m[12], m[13], m[14]]);
  r[12] = -t[0];
  r[13] = -t[1];
  r[14] = -t[2];
  return r;
}

/**
 * The holds a game has, measured each time state() is read (put it in definePlaytest's state as `holds:
 * holds.state()`): per hold id ("<holder>:<held>") its grip-to-palm distance (m), the grip against the knuckle line
 * (deg, 0 = across the palm), the held object's drawn length (lengthM, m: a pistol is about 0.15-0.36) and the world
 * scale of it and of the hand bone (worldScale, handScale: a 1/100 hold on a 0.01 armature shows here), the muzzle and
 * bore as aimOrigin / aimDir, and on a two-handed hold the support hand's gap to its marker. A hold check grades its
 * own measure first; these lend it where shots start.
 */
export function createHolds() {
  const list = new Map();
  return {
    /**
     * @param {string} id "<holder>:<held>", e.g. "hero:sidearm"
     * @param {{ hand: any, held: any, frame: ReturnType<typeof handFrame>, support?: { upper: any, lower: any, hand: any, frame?: ReturnType<typeof handFrame>, rest?: Map<any, number[]>, pole?: number[] } }} spec
     */
    add(id, spec) {
      const markers = findMarkers(spec.held);
      list.set(String(id), { ...spec, markers, bore: boreOf(spec.held, markers, spec.bore ?? null), extent: heldExtent(spec.held) });
      return this;
    },
    remove(id) {
      list.delete(String(id));
      return this;
    },
    /** Reach the support hand to its marker by IK (call after the clip and the aim layer, before rendering). */
    solveSupport(id) {
      const h = list.get(String(id));
      const s = h?.support;
      const target = h?.markers.support;
      if (!s || !target) return null;
      updateWorld(h.held);
      return twoBoneIK(s.upper, s.lower, s.hand, worldPos(target), { rest: s.rest, pole: s.pole ?? null });
    },
    /** game.holds: every hold measured now (plain JSON). */
    state() {
      const out = {};
      for (const [id, h] of list) out[id] = measure(h);
      return out;
    },
  };
}

/** One hold measured from the posed world: the numbers game.holds reports. */
function measure(h) {
  updateWorld(h.held);
  const handW = h.hand.matrixWorld.elements;
  const palm = apply(handW, h.frame.palm);
  const across = vNorm(applyDir(handW, h.frame.across));
  const g = h.markers.grip;
  const grip = g ? worldPos(g) : null;
  const gripUp = g ? vNorm(applyDir(g.matrixWorld.elements, [0, 1, 0])) : null;
  const muzzle = h.markers.muzzle ? worldPos(h.markers.muzzle) : null;
  const aimDir = muzzle ? vNorm(applyDir(h.held.matrixWorld.elements, h.bore)) : null;
  const heldScale = colScales(h.held.matrixWorld.elements);
  const out = {
    gripToPalm: grip ? r4(len(sub(grip, palm))) : null,
    palmVsGrip: gripUp ? r1(Math.acos(clamp(Math.abs(dot(gripUp, across)), 0, 1)) * DEG) : null,
    lengthM: h.extent ? r4(h.extent.length * heldScale[h.extent.axis]) : null,
    worldScale: r4(mean3(heldScale)),
    handScale: r4(mean3(colScales(handW))),
    fingerJoints: h.frame.fingerJoints,
    ...(muzzle ? { aimOrigin: muzzle.map(r4) } : {}),
    ...(aimDir ? { aimDir: aimDir.map(r4) } : {}),
    twoHanded: Boolean(h.support),
  };
  if (h.support && h.markers.support) {
    const sf = h.support.frame;
    const sp = sf ? apply(h.support.hand.matrixWorld.elements, sf.palm) : worldPos(h.support.hand);
    out.supportGap = r4(len(sub(sp, worldPos(h.markers.support))));
  }
  return out;
}
