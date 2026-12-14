// Held objects in pixelriver model check (a hold bug caught at the asset: a sidearm with no grip, no
// muzzle and a length of 1 m has to be posed by hand beside an open palm). From the .glb alone: its marker nodes
// (empties named grip, muzzle, support or fore: the names the hold check and the kit's hold helper read), the grip and
// muzzle estimated from its shape when it has none (a gun, as the hold probe estimates it: the longest axis is the bore,
// the narrower third along the next axis is the grip, in the rear 45%; a thing held by a handle along its length, a
// sword, a hammer or a staff: the middle of its handle, on the handle's own axis), and its size against the hand that
// holds it.
import type { Gltf } from './glb.mts';
import { readAccessor } from './glb.mts';
import { field, isInt } from './guards.mts';
import { apply, parentsOf, worldOf as worldAt } from './glb-math.mts';

/** The marker a node's name makes (the hold probe's names, hold-probe.mts): grip, muzzle, support, or null. */
export function markerKind(name: unknown): 'grip' | 'muzzle' | 'support' | null {
  const nm = String(name ?? '');
  if (/grip/i.test(nm) && !/fore.?grip/i.test(nm)) return 'grip';
  if (/muzzle|bore|barrel.?end/i.test(nm)) return 'muzzle';
  if (/support|fore.?grip|handguard|^fore$|fore[_.\s-]?end|forehand|off.?hand/i.test(nm)) return 'support';
  return null;
}

/**
 * What a held thing is from its name or the Holds line, and how long it is (m, for a 1.75 m holder; scaled by the
 * holder's height). `muzzle`: it fires, so it needs a muzzle marker too. Checked in order.
 */
export const HELD_KINDS = Object.freeze([
  { kind: 'pistol', rx: /pistol|sidearm|hand.?gun|revolver|blaster|taser|flare.?gun/i, length: [0.15, 0.36], muzzle: true },
  { kind: 'long gun', rx: /rifle|carbine|shotgun|smg|sub.?machine|sniper|musket|launcher|minigun|machine.?gun|assault/i, length: [0.6, 1.4], muzzle: true },
  { kind: 'torch', rx: /torch|flash.?light|lantern|lamp/i, length: [0.12, 0.5], muzzle: false },
  { kind: 'blade', rx: /knife|dagger|machete|cleaver/i, length: [0.15, 0.55], muzzle: false },
  { kind: 'sword', rx: /sword|katana|sabre|saber|blade/i, length: [0.55, 1.5], muzzle: false },
  { kind: 'hafted', rx: /axe|hammer|mace|club|bat|crowbar|wrench|pickaxe/i, length: [0.3, 1.1], muzzle: false },
  { kind: 'pole', rx: /staff|spear|pike|halberd|polearm|broom/i, length: [1.1, 2.6], muzzle: false },
  { kind: 'gun', rx: /gun|weapon/i, length: [0.15, 1.4], muzzle: true },
]);

/** The kind of held thing a name (file stem, or the Holds line's words for it) says, or null. */
export const heldKind = (text: unknown) => HELD_KINDS.find((k) => k.rx.test(String(text ?? ''))) ?? null;

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const centroid = (ps: readonly number[][]): number[] | null => (ps.length ? [0, 1, 2].map((k) => ps.reduce((s, p) => s + p[k], 0) / ps.length) : null);
const AXES = ['x', 'y', 'z'];
/** Points sampled from all of a held model's primitives together: the estimate needs the shape, not every vertex. */
export const HELD_SAMPLE_POINTS = 60000;
/** [min, max] of one coordinate over many points (plain loops: spreading 100k+ values into Math.min overflows the stack). */
function rangeOf(ps: readonly number[][], k: number): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of ps) {
    if (p[k] < lo) lo = p[k];
    if (p[k] > hi) hi = p[k];
  }
  return [lo, hi];
}

/** The slices a long held thing is cut into along its length to find its handle (longGrip). */
const LONG_SLICES = 48;
/** A handle is at least this many slices long (an eighth of the length): a shorter steady stretch is a part, not a handle. */
const HANDLE_SLICES = 6;
/** A handle's slices are at most this many times its thinnest stretch's width: a guard, a head, a pommel or a flared butt breaks it. */
const HANDLE_SLACK = 1.3;
/** ...and at least this share of it (a handle narrowing toward its end stays one; a point tapering to nothing does not). */
const HANDLE_NARROW = 0.5;
/** A thing whose thinnest stretch is wider than this share of its length has no handle along it (a ball, a shield). */
const HANDLE_THICK = 0.35;
/** Points sampled on a held model's surface by area, for its cross-sections along its length: a flat face has no vertex inside it. */
export const HELD_SURFACE_POINTS = 60000;
/** A held thing at least this many times longer than it is wide, named as no kind, has its handle along its length (a sword, a staff) and not across a bore (a gun). */
const LONG_SHAPE = 3;

/** The handle a thing held along its length has: the steady stretch a hand closes round (longGrip). */
export type Handle = {
  /** The axis it runs along (X, Y or Z) and where along it it starts and ends, in the file's units. */
  axis: string; from: number; to: number;
  /** Its widest cross-section (the slices' boxes across the other two axes). */
  width: number;
  /** A point on its own axis, at its middle along the length: the grip. */
  at: number[];
};

/**
 * Points on the surface of the triangles of a held model's primitives (world frame), about HELD_SURFACE_POINTS in all,
 * spread by area, the same points every time (a fixed sequence in each triangle). A primitive that draws no triangles,
 * or whose indices do not read, adds none: its vertices still count.
 */
function surfacePoints(gltf: Gltf, bin: Buffer, prims: ReadonlyArray<{ m: number[]; acc: { count: number; rows: number[][] }; indices: unknown; mode: unknown }>): number[][] {
  const tris: number[][][] = [];
  for (const { m, acc, indices, mode } of prims) {
    if (mode !== undefined && mode !== 4) continue;
    const w = acc.rows.map((r) => apply(m, r));
    const ix = indices === undefined || indices === null ? null : readAccessor(gltf, bin, indices);
    if (indices !== undefined && indices !== null && (!ix || ix.size !== 1)) continue;
    const count = ix ? ix.count : w.length;
    const at = (k: number) => (ix ? w[ix.rows[k][0]] : w[k]);
    for (let k = 0; k + 2 < count; k += 3) {
      const t = [at(k), at(k + 1), at(k + 2)];
      if (t.every((p) => p !== undefined)) tris.push(t);
    }
  }
  const areas = tris.map(([a, b, c]) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
  });
  const total = areas.reduce((s, a) => s + (Number.isFinite(a) ? a : 0), 0);
  const out: number[][] = [];
  if (!(total > 0)) return out;
  // each triangle its share of the points by area, the fractions carried on so the total holds; inside it a fixed
  // low-discrepancy sequence folded into the triangle
  let carry = 0;
  tris.forEach(([a, b, c], i) => {
    carry += Number.isFinite(areas[i]) ? (areas[i] / total) * HELD_SURFACE_POINTS : 0;
    const k = Math.floor(carry);
    carry -= k;
    for (let j = 0; j < k; j++) {
      let r1 = ((j + 0.5) * 0.6180339887) % 1;
      let r2 = ((j + 0.5) * 0.7548776662) % 1;
      if (r1 + r2 > 1) [r1, r2] = [1 - r1, 1 - r2];
      out.push([0, 1, 2].map((d) => a[d] + r1 * (b[d] - a[d]) + r2 * (c[d] - a[d])));
    }
  });
  return out;
}

/**
 * The grip of a thing held by a handle along its length (a sword, a hammer, an axe, a staff): its points (its vertices
 * and points on its surface) cut into LONG_SLICES slices along the longest axis `L`, each slice's cross-section measured
 * (its box across the other two axes, so a head hanging beside the handle widens the slices it shares with it; a slice
 * with no point takes the narrower of its nearest that have one). The handle is what a hand closes round: the longest
 * run of slices whose width stays steady about the thinnest stretch of the thing (the narrowest HANDLE_SLICES slices in
 * a row: each slice of the run from HANDLE_NARROW to HANDLE_SLACK times that width, each centred where the one before is,
 * so a part off the run's axis is another part), at least HANDLE_SLICES long; the head is what breaks it (of the two
 * ends past the run, the one that grows widest). The grip is the middle of that run along the length, on the run's own
 * axis (the median centre of its slices' cross-sections, never a centroid that a guard, a pommel or a head beside it
 * pulls aside); `gripUp` points along the length toward the head; the tip is the far end from the handle.
 * `handle` null when there is none (the thinnest stretch wider than HANDLE_THICK of the length, a ball or a shield; or
 * no steady run that long): `why` says so with its numbers.
 */
function longGrip(pts: readonly number[][], lo: readonly number[], hi: readonly number[], L: number): { grip: number[]; gripUp: number[]; gripHeight: number; tip: number[]; toTip: 1 | -1; handle: Handle } | { handle: null; why: string } {
  const ext = hi[L] - lo[L];
  const axis = AXES[L].toUpperCase();
  if (!(ext > 0)) return { handle: null, why: `it has no length along ${axis}` };
  const [A, B] = [0, 1, 2].filter((k) => k !== L);
  const n = LONG_SLICES;
  const box = Array.from({ length: n }, () => ({ has: false, a0: Infinity, a1: -Infinity, b0: Infinity, b1: -Infinity }));
  for (const p of pts) {
    const s = box[Math.min(n - 1, Math.max(0, Math.floor(((p[L] - lo[L]) / ext) * n)))];
    s.has = true;
    s.a0 = Math.min(s.a0, p[A]);
    s.a1 = Math.max(s.a1, p[A]);
    s.b0 = Math.min(s.b0, p[B]);
    s.b1 = Math.max(s.b1, p[B]);
  }
  // a slice no vertex falls in (a long smooth handle has rings at its ends only, one beside the guard's) takes the box of
  // the narrower of its nearest slices that have one: the surface between two rings is no wider than the narrower ring
  // past a taper, and a guard's ring never widens the handle it ends
  const wide = (s: (typeof box)[number]) => Math.max(s.a1 - s.a0, s.b1 - s.b0);
  const filled = box.map((s, i) => {
    let j = i;
    while (j >= 0 && !box[j].has) j--;
    let k = i;
    while (k < n && !box[k].has) k++;
    const near = [j >= 0 ? box[j] : null, k < n ? box[k] : null].filter((x) => x !== null);
    const t = near.reduce((a, b) => (wide(b) < wide(a) ? b : a));
    return { a0: t.a0, a1: t.a1, b0: t.b0, b1: t.b1 };
  });
  const width = filled.map((s) => Math.max(s.a1 - s.a0, s.b1 - s.b0));
  const ca = filled.map((s) => (s.a0 + s.a1) / 2);
  const cb = filled.map((s) => (s.b0 + s.b1) / 2);
  const median = (xs: number[]) => [...xs].sort((x, y) => x - y)[xs.length >> 1];
  const num = r3;
  // the thinnest stretch: the narrowest widest-slice of any HANDLE_SLICES slices in a row (a tapering tip is no stretch)
  const m = Math.min(HANDLE_SLICES, n);
  let thin = Infinity;
  for (let i = 0; i + m <= n; i++) thin = Math.min(thin, Math.max(...width.slice(i, i + m)));
  if (!(thin > 0)) return { handle: null, why: `it has no width across ${axis}` };
  if (thin > HANDLE_THICK * ext) return { handle: null, why: `its thinnest stretch along ${axis} is ${num(thin)} across against a length of ${num(ext)} (a handle is at most ${HANDLE_THICK} of the length across)` };
  const [w0, w1] = [thin * HANDLE_NARROW, thin * HANDLE_SLACK];
  const steady = (i: number) => width[i] >= w0 && width[i] <= w1;
  let run: [number, number] | null = null;
  for (let i = 0; i < n; i++) {
    if (!steady(i)) continue;
    let j = i;
    while (j + 1 < n && steady(j + 1) && Math.hypot(ca[j + 1] - ca[j], cb[j + 1] - cb[j]) <= thin / 2) j++;
    if (!run || j - i > run[1] - run[0]) run = [i, j];
    i = j;
  }
  if (!run || run[1] - run[0] + 1 < m) {
    const longest = run ? run[1] - run[0] + 1 : 0;
    return { handle: null, why: `its longest steady stretch along ${axis} (${num(w0)} to ${num(w1)} across) is ${num((longest / n) * ext)} of its ${num(ext)} length (${longest} of ${n} slices; a handle is at least ${m})` };
  }
  const grip = [0, 0, 0];
  grip[L] = lo[L] + ((run[0] + run[1] + 1) / 2 / n) * ext;
  grip[A] = median(ca.slice(run[0], run[1] + 1));
  grip[B] = median(cb.slice(run[0], run[1] + 1));
  // toward the head: the end past the run that grows widest; with none wider (the run is the whole length, a staff),
  // toward the end the handle is farther from
  const widestOf = (a: number, b: number) => (a <= b ? Math.max(...width.slice(a, b + 1)) : 0);
  const below = widestOf(0, run[0] - 1);
  const above = widestOf(run[1] + 1, n - 1);
  const toHead: 1 | -1 = below !== above ? (above > below ? 1 : -1) : (run[0] + run[1] + 1) / 2 <= n / 2 ? 1 : -1;
  const gripUp = [0, 0, 0];
  gripUp[L] = toHead;
  const tipBand = pts.filter((p) => (toHead > 0 ? (p[L] - lo[L]) / ext > 0.96 : (hi[L] - p[L]) / ext > 0.96));
  const tip = centroid(tipBand) ?? (() => {
    const p = lo.map((v, k) => (v + hi[k]) / 2);
    p[L] = toHead > 0 ? hi[L] : lo[L];
    return p;
  })();
  const handle: Handle = { axis, from: lo[L] + (run[0] / n) * ext, to: lo[L] + ((run[1] + 1) / n) * ext, width: Math.max(...width.slice(run[0], run[1] + 1)), at: grip };
  return { grip, gripUp, gripHeight: ((run[1] - run[0] + 1) / n) * ext, tip, toTip: toHead, handle };
}

/**
 * The held-object facts of a parsed .glb: its marker nodes (world positions), the size of what it draws (world, in the
 * file's units), and, from the vertices, the bore axis, the muzzle end and the grip (the estimate the hold check uses
 * when markers are missing). null when it draws nothing. `long` says how it is held: true, by a handle along its length
 * (a sword, a hammer, a staff: longGrip); false, by a grip across a bore (a gun: the narrower third along the next axis,
 * in the rear 45%); null, by its shape (LONG_SHAPE times longer than wide is held along its length).
 *   `gripUp`: the unit direction up the handle (a grip marker's +Y), from the grip's bottom to its top
 *   `along`: it was read as held along its length; `handle`: the handle found then (null when there is none: its grip
 *   is not known, the estimate is the bore rule's, and `noHandle` says why with its numbers)
 */
export function heldInfo(gltf: Gltf, bin: Buffer, { long = null }: { long?: boolean | null } = {}): {
  markers: Record<string, { node: string; at: number[] }>; size: number[]; length: number;
  estimate: { bore: string; grip: number[] | null; muzzle: number[]; gripHeight: number | null; gripUp: number[]; along: boolean; handle: Handle | null; noHandle: string | null };
} | null {
  const nodes: unknown[] = Array.isArray(gltf.nodes) ? gltf.nodes : [];
  const parent = parentsOf(nodes);
  const W = new Map<number, number[]>();
  const worldOf = (i: number): number[] => {
    if (!W.has(i)) W.set(i, worldAt(nodes, parent, i));
    return W.get(i)!;
  };
  const joints = new Set((gltf.skins ?? []).flatMap((s: unknown) => field(s, 'joints') ?? []));
  const markers: Record<string, { node: string; at: number[] }> = {};
  nodes.forEach((n, i) => {
    if (Number.isInteger(field(n, 'mesh')) || joints.has(i) || Number.isInteger(field(n, 'camera'))) return;
    const kind = markerKind(field(n, 'name'));
    if (kind && !markers[kind]) {
      const m = worldOf(i);
      markers[kind] = { node: String(field(n, 'name')), at: [r3(m[12]), r3(m[13]), r3(m[14])] };
    }
  });
  // every primitive's positions, then one stride over the total: at most about HELD_SAMPLE_POINTS points, however many
  // primitives a multi-material model has
  const prims: Array<{ m: number[]; acc: NonNullable<ReturnType<typeof readAccessor>>; indices: unknown; mode: unknown }> = [];
  nodes.forEach((n, i) => {
    const meshIndex = field(n, 'mesh');
    const mesh = isInt(meshIndex) ? field(gltf.meshes, meshIndex) : null;
    if (!mesh || Number.isInteger(field(n, 'skin'))) return;
    const m = worldOf(i);
    for (const prim of mesh.primitives ?? []) {
      const acc = readAccessor(gltf, bin, prim.attributes?.POSITION);
      if (acc && acc.size === 3) prims.push({ m, acc, indices: field(prim, 'indices'), mode: field(prim, 'mode') });
    }
  });
  const total = prims.reduce((s, p) => s + p.acc.count, 0);
  const step = Math.max(1, Math.ceil(total / HELD_SAMPLE_POINTS));
  const pts: number[][] = [];
  for (const { m, acc } of prims) for (let k = 0; k < acc.count; k += step) pts.push(apply(m, acc.rows[k]));
  if (pts.length < 8) return null;
  const ranges = [0, 1, 2].map((k) => rangeOf(pts, k));
  const lo = ranges.map((r) => r[0]);
  const hi = ranges.map((r) => r[1]);
  const ext = hi.map((h, k) => h - lo[k]);
  const [L, H] = [0, 1, 2].sort((a, b) => ext[b] - ext[a]);
  const along = long ?? ext[L] >= LONG_SHAPE * ext[H];
  const held = along ? longGrip([...pts, ...surfacePoints(gltf, bin, prims)], lo, hi, L) : null;
  if (held?.handle) {
    const h = held.handle;
    return {
      markers,
      size: ext.map(r3),
      length: r3(ext[L]),
      estimate: {
        bore: `${held.toTip > 0 ? '+' : '-'}${AXES[L].toUpperCase()}`,
        grip: held.grip.map(r3),
        muzzle: held.tip.map(r3),
        gripHeight: r3(held.gripHeight),
        gripUp: held.gripUp.map(r3),
        along: true,
        handle: { axis: h.axis, from: r3(h.from), to: r3(h.to), width: r3(h.width), at: h.at.map(r3) },
        noHandle: null,
      },
    };
  }
  // no handle along its length (or held across a bore): the bore rule's estimate, and, held along, why there is none
  const noHandle = held && !held.handle ? held.why : null;
  const span = (pred: (p: number[]) => boolean) => {
    let a = Infinity;
    let b = -Infinity;
    for (const p of pts) {
      if (!pred(p)) continue;
      a = Math.min(a, p[L]);
      b = Math.max(b, p[L]);
    }
    return b > a ? b - a : 0;
  };
  // the grip end along H: the third whose span along the bore is shorter (a grip is narrow; the slide or barrel runs long)
  const sH = span((p) => p[H] < lo[H] + ext[H] / 3) <= span((p) => p[H] > hi[H] - ext[H] / 3) ? -1 : 1;
  const hgt = (p: number[]) => (sH < 0 ? (p[H] - lo[H]) / ext[H] : (hi[H] - p[H]) / ext[H]); // 0 grip end, 1 top
  const gripBand = pts.filter((p) => hgt(p) < 0.4);
  const gc = centroid(gripBand);
  // the muzzle is the bore's end away from the grip (a marker, when there is one, decides)
  const mid = (lo[L] + hi[L]) / 2;
  let sL = gc && gc[L] < mid ? 1 : -1;
  if (markers.muzzle) sL = markers.muzzle.at[L] >= mid ? 1 : -1;
  const u = (p: number[]) => (sL > 0 ? (p[L] - lo[L]) / ext[L] : (hi[L] - p[L]) / ext[L]); // 0 rear, 1 muzzle
  const grip = centroid(pts.filter((p) => hgt(p) < 0.4 && u(p) < 0.45));
  const front = centroid(pts.filter((p) => u(p) > 0.96)) ?? (() => {
    const p = lo.map((v, k) => (v + hi[k]) / 2);
    p[L] = sL > 0 ? hi[L] : lo[L];
    return p;
  })();
  const gripPts = pts.filter((p) => hgt(p) < 0.4 && u(p) < 0.45);
  const gripRange = gripPts.length ? rangeOf(gripPts, H) : null;
  const gripHeight = gripRange ? gripRange[1] - gripRange[0] : null;
  // up the handle (a grip marker's +Y): from the grip's bottom band to its top band, as the hold probe estimates it (a
  // raked grip leans), else the axis across the bore toward the top
  const bot = centroid(pts.filter((p) => hgt(p) < 0.12 && u(p) < 0.45));
  const top = centroid(pts.filter((p) => hgt(p) > 0.3 && hgt(p) < 0.45 && u(p) < 0.45));
  const rise = bot && top ? [0, 1, 2].map((k) => top[k] - bot[k]) : null;
  const riseLen = rise ? Math.hypot(...rise) : 0;
  const gripUp = riseLen > ext[H] * 0.05 ? rise.map((v) => v / riseLen) : [0, 1, 2].map((k) => (k === H ? (sH < 0 ? 1 : -1) : 0));
  return {
    markers,
    size: ext.map(r3),
    length: r3(ext[L]),
    estimate: {
      bore: `${sL > 0 ? '+' : '-'}${AXES[L].toUpperCase()}`,
      grip: grip ? grip.map(r3) : null,
      muzzle: front.map(r3),
      gripHeight: gripHeight === null ? null : r3(gripHeight),
      gripUp: gripUp.map(r3),
      along,
      handle: null,
      noHandle,
    },
  };
}

const pt = (a: readonly number[]) => `(${a.map((n) => Math.round(n * 1000) / 1000).join(', ')})`;

/**
 * Whether a point lies on a handle: along its axis between its ends (with a slice's slack, LONG_SLICES of the length),
 * and across it no farther from the handle's own axis than its width.
 */
export function onHandle(h: Handle, at: readonly number[], length: number): boolean {
  const L = AXES.indexOf(h.axis.toLowerCase());
  const slack = length / LONG_SLICES;
  const across = Math.hypot(...[0, 1, 2].filter((k) => k !== L).map((k) => at[k] - h.at[k]));
  return at[L] >= h.from - slack && at[L] <= h.to + slack && across <= h.width;
}

/**
 * The grip against the handle of a thing held along its length (glb-held's estimate): held-no-handle when no part of
 * it is a handle (its grip is not known: the estimate is the bore rule's guess), held-grip-off-handle when its grip
 * marker lies off the handle found. Each with its numbers and the fix; none for a thing held across a bore.
 *   `file`: its project-relative path (the fix lines' pixelriver model mark commands name it)
 */
export function handleFindings(info: ReturnType<typeof heldInfo>, file: string): Array<{ level: 'warning'; code: string; message: string }> {
  if (!info?.estimate.along) return [];
  const arg = /[\s"]/.test(file) ? `"${file.replace(/"/g, '')}"` : file;
  const h = info.estimate.handle;
  const g = info.markers.grip;
  if (!h) {
    const guess = info.estimate.grip ? `the estimate ${pt(info.estimate.grip)} is a guess from its overall shape` : 'there is no estimate';
    return [{
      level: 'warning',
      code: 'held-no-handle',
      message: `it is held along its length, but no part of it is a handle a hand closes round: ${info.estimate.noHandle}. Its grip is not known (${guess}${g ? `; its grip marker "${g.node}" is at ${pt(g.at)}` : ''}): a ball or a shield is held another way, and a tool shaped so is malformed (look at it: pixelriver model shot ${arg} --out <picture.png>). Put the grip where the hand holds it with pixelriver model mark ${arg} --grip x,y,z${g ? ' --force' : ''}`,
    }];
  }
  if (!g || onHandle(h, g.at, info.length)) return [];
  return [{
    level: 'warning',
    code: 'held-grip-off-handle',
    message: `its grip marker "${g.node}" at ${pt(g.at)} lies off its handle (the steady stretch along ${h.axis} from ${h.from} to ${h.to}, at most ${h.width} across, its middle on its own axis at ${pt(h.at)}), so a hand holding it closes round another part: its head, a guard or nothing. Move it to the handle's middle with pixelriver model mark ${arg} --grip ${h.at.join(',')} --force, or where the hand holds it`,
  }];
}

/**
 * Findings for a held model: held-markers-missing (no grip marker, or a firing weapon with no muzzle marker: with
 * the estimated points to put them at), held-scale-off (its length against what its kind measures in the hand of a
 * holder that tall), and the grip against its handle (handleFindings: held-no-handle, held-grip-off-handle).
 *   `name`: the file's name; `file`: its project-relative path (the fix lines' pixelriver model mark commands name it);
 *   `holds`: the Holds line naming it; `holder`: the holding models' files ("a and b"), `plural` when several
 */
export function heldFindings(info: ReturnType<typeof heldInfo>, ctx: { name: string; file?: string; holds: string | null; holder?: string | null; holderHeight?: number | null; plural?: boolean; from?: string | null }): Array<{ level: 'warning' | 'note'; code: string; message: string }> {
  const out: Array<{ level: 'warning' | 'note'; code: string; message: string }> = [];
  if (!info) return out;
  const kind = heldKind(ctx.name) ?? heldKind(ctx.holds);
  const who = ctx.holder ? `${ctx.holder}${ctx.holderHeight ? ` (${ctx.holderHeight} m)` : ''}` : 'its holder';
  const from = ctx.from ? ` (${ctx.from})` : '';
  const file = String(ctx.file ?? ctx.name ?? '<file.glb>');
  const arg = /[\s"]/.test(file) ? `"${file.replace(/"/g, '')}"` : file;
  const need = ['grip', ...(kind?.muzzle ? ['muzzle'] : [])].filter((k) => !info.markers[k]);
  if (need.length) {
    const est = [
      ...(need.includes('grip') && info.estimate.grip ? [`grip about ${pt(info.estimate.grip)}${info.estimate.along && !info.estimate.handle ? ' (not known: it has no handle, see held-no-handle)' : ''}`] : []),
      ...(need.includes('muzzle') ? [`muzzle about ${pt(info.estimate.muzzle)}`] : []),
    ];
    out.push({
      level: 'warning',
      code: 'held-markers-missing',
      message: `${who} ${ctx.plural ? 'hold' : 'holds'} it${from}, but it has no ${need.join(' or ')} marker (an empty node named ${need.join(' / ')}${kind?.muzzle ? '; "fore" for the support hand of a two-handed hold' : ''}): the game can only pose it by guesswork beside the hand. Estimated from its shape, in the file's units: ${est.join(', ')}, bore along ${info.estimate.bore}. Write them into the file with pixelriver model mark ${arg} --from-estimate (or ${need.map((k) => `--${k} x,y,z`).join(' ')} where the estimate is off: the grip at the centre of the handle, the muzzle at the bore's end; only the file's JSON changes, and its provenance records the step), else add the empties in Blender (grip with +Y running up the handle) or at load with the kit's three-hold addMarkers(); then hang it from the hand with three-hold attachHeld() and measure it with pixelriver hold check`,
    });
  }
  if (kind) {
    const scale = (ctx.holderHeight && ctx.holderHeight > 0 ? ctx.holderHeight : 1.75) / 1.75;
    const band = kind.length.map((v) => Math.round(v * scale * 100) / 100);
    if (info.length < band[0] * 0.8 || info.length > band[1] * 1.25) {
      const factor = Math.round((((band[0] + band[1]) / 2) / info.length) * 100) / 100;
      out.push({
        level: 'warning',
        code: 'held-scale-off',
        message: `it is ${info.length} m long (bounds ${info.size.join(' x ')}) as a ${kind.kind} held by ${who}, which wants about ${band[0]}-${band[1]} m in that hand: at this size the grip cannot fit the palm, so a game scales it at load (about ${factor}x) and every marker and offset with it. Make it real size in the file with pixelriver model mark ${arg} --scale ${factor} (a scale node above the model: its vertex data is untouched; then drop the game's own load-time scale of it), or re-export it at real size (Blender: scale, then apply the scale): the kit's three-hold attachHeld() cancels the hand bone's own scale (0.01 on a Meshy or Mixamo armature, bones in cm) and keeps the size a model is drawn at, so a real-size model hangs from the hand at 1:1 on any rig; game.holds reports its drawn length (lengthM)`,
      });
    }
  }
  out.push(...handleFindings(info, file));
  return out;
}
