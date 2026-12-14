// `pixelriver model pack`: the clips of .glb files that share one skeleton packed into one .glb, each clip named, without
// a dependency. The first file gives the model, its skeleton and its clips (its JSON and binary chunk as they are); every
// further file gives its clips only: each channel is matched to the model's node of the same name, and its key data is
// copied into the output's binary chunk as float accessors and views of its own. Nothing else of a further file is kept.
// Every clip's ground speed is measured on the packed model with model check's own measure (glb-clips.mts clipReport:
// the hips' travel when the clip travels, else the planted feet against the hips), and with `inPlace` the travel is
// then taken out: the horizontal drift of each translation track from the root down to the hips is removed in a straight
// line from its first key to its last (the sway stays, and a loop stays a loop); the vertical part stays. The result is
// measured again, and a clip that still travels is refused. The speeds go into `<out base>.clips.json` (clipsData).
import { parseGlb, readAccessor, rigOf, dataStart } from './glb.mts';
import type { Gltf } from './glb.mts';
import { clipReport, qAngle, quatFromMat, skeletonOf } from './glb-clips.mts';
import type { ClipRow } from './glb-clips.mts';
import { MARK_EXTRAS, joinGlb, markGlb } from './glb-mark.mts';
import { I4, applyDir, chainOf, localMatrix, mInv, mul, parentsOf, worldOf } from './glb-math.mts';
import { errorMessage, field, isFiniteNumber, isInt, isRecord } from './guards.mts';
import { CliError } from './output.mts';

/** A packed clip's name: a lowercase letter, then up to 31 lowercase letters, digits or dashes (a state id's rule). */
export const CLIP_NAME = /^[a-z][a-z0-9-]{0,31}$/;
/** A measured speed under this (m/s) is no speed: the clip does not move along the ground (clipFindings' own line). */
export const NO_SPEED_BELOW = 0.05;
/** Compression whose data cannot be read or copied here. */
const COMPRESSED: readonly string[] = ['KHR_draco_mesh_compression', 'EXT_meshopt_compression'];
const PATHS: readonly string[] = ['translation', 'rotation', 'scale', 'weights'];
const COMPONENTS: Readonly<Record<string, number>> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

/** One input file: the name it is shown by and its bytes. */
export type PackSource = { file: string; bytes: Buffer };
/** One packed clip: its new name, its length, its ground speed and how it was measured, and where it came from. */
export type PackedClip = { name: string; seconds: number; speed: number | null; travelled: boolean; loops: boolean; inPlace: boolean; measuredBy: 'root' | 'feet' | null; from: { file: string; clip: string } };
/** The clips file written beside a packed model: its standing height when measured, each clip's speed at that size. */
export type ClipsData = { schema: 1; model: string; height: number | null; clips: Array<{ name: string; seconds: number; speed: number | null; travelled: boolean; loops: boolean; measuredBy: 'root' | 'feet' | null }> };

const refuse = (message: string, code: string, fix: string, extra: Record<string, unknown> = {}) => new CliError(message, 1, { ...extra, error: { code, fix } });
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

type Source = { file: string; gltf: Gltf; bin: Buffer };
/** Key data a packed file writes itself: float rows of one accessor, by its index in the output. */
type Pending = Map<number, number[][]>;

/** A source read and held to what pack can copy: a .glb, uncompressed, its data inside it. */
function readSource(s: PackSource): Source {
  let parsed: ReturnType<typeof parseGlb>;
  try {
    parsed = parseGlb(s.bytes);
  } catch (err) {
    throw refuse(`${s.file} could not be read: ${String(errorMessage(err) ?? err)}`, 'pack-unreadable', 'export it again as a binary glTF (.glb)');
  }
  const { gltf, bin } = parsed;
  const compressed = [...new Set([...list(gltf.extensionsUsed), ...list(gltf.extensionsRequired)].filter((e): e is string => typeof e === 'string' && COMPRESSED.includes(e)))];
  if (compressed.length) throw refuse(`${s.file} is compressed (${compressed.join(', ')}), so its data cannot be read or copied here`, 'pack-unreadable', 'pack the files as the provider gave them, before any compression (pixelriver model optimize --meshopt comes after the pack)');
  if (list(gltf.buffers).some((b) => typeof field(b, 'uri') === 'string')) throw refuse(`${s.file} keeps data in a file beside it (a buffer with a uri)`, 'pack-unreadable', 'export it as one .glb with its data inside');
  return { file: s.file, gltf, bin };
}

/** The clips of a source, each channel held to what can be read: a node target, a known path, readable keys. */
function clipsOf(src: Source): Array<{ name: string; index: number }> {
  const nodes = list(src.gltf.nodes);
  return list(src.gltf.animations).map((a, index) => {
    const named = field(a, 'name');
    const name = typeof named === 'string' && named ? named : `animation ${index}`;
    const samplers = list(field(a, 'samplers'));
    for (const c of list(field(a, 'channels'))) {
      const node = field(field(c, 'target'), 'node');
      const p = field(field(c, 'target'), 'path');
      const s = samplers[Number(field(c, 'sampler'))];
      const input = isInt(field(c, 'sampler')) && s ? readAccessor(src.gltf, src.bin, field(s, 'input')) : null;
      const output = input ? readAccessor(src.gltf, src.bin, field(s, 'output')) : null;
      const per = field(s, 'interpolation') === 'CUBICSPLINE' ? 3 : 1;
      if (!isInt(node) || !nodes[node] || typeof p !== 'string' || !PATHS.includes(p) || !input || !input.count || !output || output.count < input.count * per) {
        throw refuse(`clip "${name}" of ${src.file} has a channel that cannot be read (a target that is no node, or keys past the file's data)`, 'pack-unreadable', 'export the clip again');
      }
    }
    return { name, index };
  });
}

/** The 3x3 part of a matrix, column-major. */
const linear = (m: readonly number[]) => [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];

/** How many references the file has to accessor `idx` (samplers, skins, meshes). */
function accessorUses(g: Gltf, idx: number): number {
  let n = 0;
  for (const a of list(g.animations)) for (const s of list(field(a, 'samplers'))) n += Number(field(s, 'input') === idx) + Number(field(s, 'output') === idx);
  for (const s of list(g.skins)) n += Number(field(s, 'inverseBindMatrices') === idx);
  for (const m of list(g.meshes)) {
    for (const p of list(field(m, 'primitives'))) {
      n += Number(field(p, 'indices') === idx);
      const attributes = field(p, 'attributes');
      for (const v of Object.values(isRecord(attributes) ? attributes : {})) n += Number(v === idx);
      for (const t of list(field(p, 'targets'))) for (const v of Object.values(isRecord(t) ? t : {})) n += Number(v === idx);
    }
  }
  return n;
}

/** min and max of each component of rows. */
function bounds(rows: readonly number[][], size: number) {
  const min = new Array<number>(size).fill(Infinity);
  const max = new Array<number>(size).fill(-Infinity);
  for (const r of rows) for (let k = 0; k < size; k++) {
    min[k] = Math.min(min[k], r[k]);
    max[k] = Math.max(max[k], r[k]);
  }
  return { min, max };
}

/** A .glb from its JSON and its binary chunk: the first file's data, then each pending accessor as floats in a view of its own. */
function build(out: Gltf, firstBin: Buffer, pending: Pending): { gltf: Gltf; bin: Buffer; bytes: Buffer } {
  const g = structuredClone(out);
  const accessors = list(g.accessors).slice();
  const views = list(g.bufferViews).slice();
  const parts: Buffer[] = [firstBin, Buffer.alloc((4 - (firstBin.length % 4)) % 4)];
  let offset = firstBin.length + ((4 - (firstBin.length % 4)) % 4);
  for (const [idx, rows] of [...pending].sort((a, b) => a[0] - b[0])) {
    const acc = accessors[idx];
    const size = COMPONENTS[String(field(acc, 'type'))] ?? 1;
    const buf = Buffer.alloc(rows.length * size * 4);
    rows.forEach((r, i) => {
      for (let k = 0; k < size; k++) buf.writeFloatLE(r[k], (i * size + k) * 4);
    });
    views.push({ buffer: 0, byteOffset: offset, byteLength: buf.length });
    accessors[idx] = { type: field(acc, 'type'), componentType: 5126, count: rows.length, bufferView: views.length - 1, ...bounds(rows, size) };
    parts.push(buf);
    offset += buf.length;
  }
  const bin = Buffer.concat(parts);
  g.accessors = accessors;
  g.bufferViews = views;
  const buffers = list(g.buffers).slice();
  buffers[0] = { ...(isRecord(buffers[0]) ? buffers[0] : {}), byteLength: bin.length };
  g.buffers = buffers;
  const head = Buffer.alloc(8);
  head.writeUInt32LE(bin.length, 0);
  head.writeUInt32LE(0x004e4942, 4);
  const bytes = joinGlb(JSON.stringify(g), Buffer.concat([head, bin]));
  const back = parseGlb(bytes);
  return { gltf: back.gltf, bin: back.bin, bytes };
}

/** The new rows of a translation track with its horizontal drift (in the world, through the parent's rest matrix) removed in a straight line. */
function withoutDrift(times: readonly number[], values: readonly number[][], cubic: boolean, parentWorld: readonly number[]): number[][] | null {
  const n = times.length;
  const span = times[n - 1] - times[0];
  const inv = mInv(parentWorld);
  if (!(span > 0) || !inv) return null;
  const val = (k: number) => values[cubic ? k * 3 + 1 : k];
  const d = [0, 1, 2].map((c) => val(n - 1)[c] - val(0)[c]);
  const w = applyDir(parentWorld, d);
  const h = applyDir(inv, [w[0], 0, w[2]]);
  const out = values.map((r) => [...r]);
  for (let k = 0; k < n; k++) {
    const f = (times[k] - times[0]) / span;
    for (let c = 0; c < 3; c++) {
      if (cubic) {
        out[k * 3 + 1][c] -= h[c] * f;
        out[k * 3][c] -= h[c] / span;
        out[k * 3 + 2][c] -= h[c] / span;
      } else out[k][c] -= h[c] * f;
    }
  }
  return out;
}

/** A measured speed by the feet under this (m/s) is no speed: a clip standing still shuffles (isLocomotion's stride line). */
export const FEET_SPEED_MIN = 0.3;

/**
 * A clip's ground speed as pack and model check read it from glb-clips' measure: by the root over NO_SPEED_BELOW, by
 * the feet over FEET_SPEED_MIN; null when it does not move along the ground.
 */
export function groundSpeed(row: ClipRow): { speed: number; measuredBy: 'root' | 'feet' } | null {
  const s = row.speed;
  if (!s) return null;
  if (s.from === 'root') return s.mps >= NO_SPEED_BELOW ? { speed: r2(s.mps), measuredBy: 'root' } : null;
  return s.mps >= FEET_SPEED_MIN ? { speed: r2(s.mps), measuredBy: 'feet' } : null;
}

/** The clips of a packed model measured: each clip's speed, whether it travels and whether it loops, by name. */
function measure(built: { gltf: Gltf; bin: Buffer }, names: readonly string[]) {
  const rig = rigOf(built.gltf, built.bin);
  const report = clipReport(built.gltf, built.bin, { height: rig.height });
  if (!report) throw refuse('the packed model has no skin', 'pack-no-skin', 'pack a rigged model (its first file)');
  if (report.unsampled.length) throw refuse(`${report.unsampled.map((u) => `"${u.name}" (${u.why})`).join(', ')} could not be sampled`, 'pack-unreadable', 'export those clips again');
  return new Map(names.map((name) => {
    const row = report.clips.find((c) => c.name === name);
    if (!row) throw refuse(`the clip "${name}" could not be measured in the packed model`, 'pack-unreadable', 'export the clip again');
    const sp = groundSpeed(row);
    return [name, { seconds: row.seconds, speed: sp?.speed ?? null, travelled: row.speed?.from === 'root', loops: row.loops, measuredBy: sp?.measuredBy ?? null }];
  }));
}

/** A node's rest translation, rotation and scale from its local matrix. */
function restOf(node: unknown) {
  const m = localMatrix(node);
  return { t: [m[12], m[13], m[14]], q: quatFromMat(m), s: [Math.hypot(m[0], m[1], m[2]), Math.hypot(m[4], m[5], m[6]), Math.hypot(m[8], m[9], m[10])] };
}
/** A rest transform's difference allowed: 1% of a bone's length or a scale, 1 degree of rotation. */
const REST_SHARE = 0.01;
const REST_DEG = 1;
const fmt = (v: readonly number[]) => `(${v.map((x) => r3(x)).join(', ')})`;
/** Did this tool write the node (model mark's fit or scale node, its markers)? */
const ours = (nd: unknown) => isRecord(field(nd, 'extras')) && field(field(nd, 'extras'), MARK_EXTRAS) !== undefined;

/** A file's skeleton by joint name: each joint's node, its parent joint's name, its rest; the nodes above it left out. */
function skeletonByName(src: Source, driven: readonly number[]): { joints: Map<string, { node: number; parent: string | null }>; nodes: unknown[]; parent: Map<number, number>; skinned: boolean } | string {
  const nodes = list(src.gltf.nodes);
  const parent = parentsOf(nodes);
  const fromSkins = list(src.gltf.skins).flatMap((sk) => list(field(sk, 'joints'))).filter((j): j is number => isInt(j) && Boolean(nodes[j]));
  const set = new Set(fromSkins.length ? fromSkins : driven);
  const joints = new Map<string, { node: number; parent: string | null }>();
  for (const j of set) {
    const name = field(nodes[j], 'name');
    if (typeof name !== 'string' || !name) return `node ${j}, which has no name`;
    if (joints.has(name)) return `two joints named "${name}"`;
    const p = parent.get(j);
    const pn = p !== undefined && set.has(p) ? field(nodes[p], 'name') : null;
    joints.set(name, { node: j, parent: typeof pn === 'string' ? pn : null });
  }
  return { joints, nodes, parent, skinned: fromSkins.length > 0 };
}

/**
 * The skeleton of a file whose clips are packed, held to the model's: every joint by name, its parent joint, its rest
 * (bone length and direction, rotation, scale within REST_SHARE and REST_DEG) and, for the joints at its root, the
 * transform above them with the nodes this tool wrote (a fit) left out, so a skeleton's units match. A joint on either
 * side that the other lacks is a difference. Throws pack-skeleton-differs naming the joint, the two values and the files.
 */
function sameSkeleton(model: Source, src: Source, driven: readonly number[]) {
  const fix = 'pack clips made for this model\'s skeleton (rig the model once and ask every clip of that rig), or retarget them to it first';
  const differs = (message: string, joint: string) => refuse(message, 'pack-skeleton-differs', fix, { joint, file: src.file });
  const a = skeletonByName(model, []);
  const b = skeletonByName(src, driven);
  if (typeof a === 'string') throw differs(`the model (${model.file}) has ${a}, so its skeleton cannot be matched by name`, '');
  if (typeof b === 'string') throw differs(`${src.file} has ${b}, so its skeleton cannot be matched to the model's by name`, '');
  for (const [name, jb] of b.joints) {
    const ja = a.joints.get(name);
    if (!ja) throw differs(`${src.file} has the joint "${name}", which the model (${model.file}) lacks`, name);
    if (ja.parent !== jb.parent) throw differs(`the joint "${name}" hangs from "${jb.parent ?? 'no joint'}" in ${src.file} and from "${ja.parent ?? 'no joint'}" in the model (${model.file})`, name);
    const ra = restOf(a.nodes[ja.node]);
    const rb = restOf(b.nodes[jb.node]);
    const la = Math.hypot(...ra.t);
    const lb = Math.hypot(...rb.t);
    if (Math.hypot(ra.t[0] - rb.t[0], ra.t[1] - rb.t[1], ra.t[2] - rb.t[2]) > REST_SHARE * Math.max(la, lb) + 1e-6) throw differs(`the bone to "${name}" rests at ${fmt(rb.t)} (${r3(lb)} long) in ${src.file} and at ${fmt(ra.t)} (${r3(la)} long) in the model (${model.file})`, name);
    const deg = qAngle(ra.q, rb.q);
    if (deg > REST_DEG) throw differs(`the joint "${name}" rests turned ${r3(deg)} deg from the model's in ${src.file} (the model: ${model.file})`, name);
    if (ra.s.some((v, i) => Math.abs(v - rb.s[i]) > REST_SHARE * Math.max(v, rb.s[i]))) throw differs(`the joint "${name}" is scaled ${fmt(rb.s)} in ${src.file} and ${fmt(ra.s)} in the model (${model.file})`, name);
    if (jb.parent === null) {
      // the units the skeleton hangs in: the transform above its root, a fit this tool wrote left out
      const above = (sk: { nodes: unknown[]; parent: Map<number, number> }, j: number) => {
        const chain = chainOf(sk.parent, j).slice(0, -1).filter((k) => !ours(sk.nodes[k]));
        return linear(chain.reduce((acc, k) => mul(acc, localMatrix(sk.nodes[k])), [...I4]));
      };
      const ua = above(a, ja.node);
      const ub = above(b, jb.node);
      const tol = REST_SHARE * Math.max(...ua.map(Math.abs), ...ub.map(Math.abs), 1e-9);
      if (ua.some((v, i) => Math.abs(v - ub[i]) > tol)) throw differs(`the skeleton's root "${name}" hangs under a transform of scale ${r3(scaleOf3(ub))} in ${src.file} and ${r3(scaleOf3(ua))} in the model (${model.file})`, name);
    }
  }
  if (b.skinned) for (const name of a.joints.keys()) if (!b.joints.has(name)) throw differs(`the model (${model.file}) has the joint "${name}", which the skeleton of ${src.file} lacks`, name);
}
/** The mean scale of a column-major 3x3. */
const scaleOf3 = (m: readonly number[]) => (Math.hypot(m[0], m[1], m[2]) + Math.hypot(m[3], m[4], m[5]) + Math.hypot(m[6], m[7], m[8])) / 3;

/** Leave a clip out of a pack: its name in --names. */
export const LEAVE_OUT = '-';

/**
 * Pack the clips of `sources` into one .glb: the first file's model, skeleton and clips, then each further file's clips,
 * named `names` in that order (LEAVE_OUT leaves that clip out), with each clip's ground speed measured; `inPlace` then
 * takes the travel out of each clip that travels and loops (one that does not loop keeps it); `fit` (a standing height
 * and/or the ground) is written into the model first, as model mark writes it, so the speeds are the fitted model's.
 * Refusals: pack-unreadable, pack-no-skin, pack-no-clips, pack-skeleton-differs, pack-morph-clip, pack-names-count,
 * pack-names-invalid, pack-in-place, and a fit's mark-* refusals.
 */
export function packGlb(sources: readonly PackSource[], { names, inPlace, fit = null }: { names: readonly string[]; inPlace: boolean; fit?: { height: number | null; ground: boolean } | null }): { bytes: Buffer; clips: PackedClip[]; left: Array<{ file: string; clip: string }>; height: number | null } {
  if (!sources.length) throw refuse('no model to pack', 'pack-no-clips', 'name the model first, then the files whose clips it takes');
  const [first0, ...more] = sources.map(readSource);
  if (!skeletonOf(first0.gltf, first0.bin)) throw refuse(`${first0.file} has no skin, so it has no skeleton to pack clips onto`, 'pack-no-skin', 'name the rigged model first (the provider\'s rig step gives it)');
  const found: Array<{ file: string; clip: string; index: number }> = [];
  for (const c of clipsOf(first0)) found.push({ file: first0.file, clip: c.name, index: c.index });
  const fromMore = more.map((src) => ({ src, clips: clipsOf(src) }));
  for (const m of fromMore) for (const c of m.clips) found.push({ file: m.src.file, clip: c.name, index: c.index });
  if (!found.length) throw refuse(`none of the files has a clip (${sources.map((s) => s.file).join(', ')})`, 'pack-no-clips', 'name the files the provider\'s clips came in');
  const had = found.map((c) => `${c.file}: "${c.clip}"`).join(', ');
  if (names.length !== found.length) throw refuse(`--names gives ${names.length} ${names.length === 1 ? 'name' : 'names'} for the ${found.length} ${found.length === 1 ? 'clip' : 'clips'} found (${had})`, 'pack-names-count', `give one name per clip, in this order, and ${LEAVE_OUT} for a clip to leave out (a rest pose): --names ${found.map((_, i) => names[i] ?? '<name>').join(',')}`, { clips: found.map((c) => ({ file: c.file, clip: c.clip })) });
  const named = names.filter((n) => n !== LEAVE_OUT);
  const bad = named.filter((n) => !CLIP_NAME.test(n));
  if (bad.length) throw refuse(`${bad.map((n) => JSON.stringify(n)).join(', ')} ${bad.length === 1 ? 'is no clip name' : 'are no clip names'}: a lowercase letter, then up to 31 lowercase letters, digits or dashes (${LEAVE_OUT} leaves a clip out)`, 'pack-names-invalid', 'name each clip by what it is for: idle, walk, run, attack, hit, die');
  const twice = [...new Set(named.filter((n, i) => named.indexOf(n) !== i))];
  if (twice.length) throw refuse(`--names gives ${twice.map((n) => `"${n}"`).join(', ')} twice: a clip name is one clip`, 'pack-names-invalid', 'give every clip its own name');
  if (!named.length) throw refuse(`--names leaves every clip out (${had})`, 'pack-no-clips', 'name at least one clip');
  const left = found.filter((_, i) => names[i] === LEAVE_OUT).map((c) => ({ file: c.file, clip: c.clip }));

  // the fit first, as model mark writes it: the speeds are measured on the model as it ships
  let first = first0;
  if (fit && (fit.height !== null || fit.ground)) {
    const r = markGlb(sources[0].bytes, { name: sources[0].file, height: fit.height, ground: fit.ground });
    if (r.bytes) first = readSource({ file: first0.file, bytes: r.bytes });
  }

  // the kept clips in order: the first file's own (renamed), then each further file's, matched to the model's nodes by
  // name, their keys copied as floats
  const out: Gltf = structuredClone(first.gltf);
  const accessors = list(out.accessors).slice();
  const own = list(out.animations);
  const animations: unknown[] = [];
  const kept: Array<{ file: string; clip: string; name: string; index: number }> = [];
  let k = 0;
  for (const c of clipsOf(first)) {
    const name = names[k++];
    if (name === LEAVE_OUT) continue;
    const a = own[c.index];
    animations.push({ ...(isRecord(a) ? a : {}), name });
    kept.push({ file: first.file, clip: c.name, name, index: animations.length - 1 });
  }
  const pending: Pending = new Map();
  const nodes = list(first.gltf.nodes);
  const byName = new Map<string, number[]>();
  nodes.forEach((nd, i) => {
    const n = field(nd, 'name');
    if (typeof n === 'string' && n) byName.set(n, [...(byName.get(n) ?? []), i]);
  });
  for (const { src, clips } of fromMore) {
    const srcNodes = list(src.gltf.nodes);
    const want = clips.map((c) => ({ c, name: names[k++] })).filter((x) => x.name !== LEAVE_OUT);
    if (!want.length) continue;
    const driven = [...new Set(want.flatMap(({ c }) => list(field(list(src.gltf.animations)[c.index], 'channels')).map((ch) => Number(field(field(ch, 'target'), 'node')))))];
    for (const { c } of want) {
      const morph = list(field(list(src.gltf.animations)[c.index], 'channels')).some((ch) => field(field(ch, 'target'), 'path') === 'weights');
      if (morph) throw refuse(`clip "${c.name}" of ${src.file} moves morph targets, which pack does not carry across files`, 'pack-morph-clip', 'bake the morph clip into the model\'s own file, or leave that file out');
    }
    sameSkeleton(first, src, driven);
    const mapNode = (n: number, clip: string): number => {
      const name = field(srcNodes[n], 'name');
      const fix = 'pack clips made for this model\'s skeleton (rig the model once and ask every clip of that rig), or retarget them to it first';
      if (typeof name !== 'string' || !name) throw refuse(`clip "${clip}" of ${src.file} drives node ${n}, which has no name, so it cannot be matched to the model's skeleton`, 'pack-skeleton-differs', fix);
      const hits = byName.get(name) ?? [];
      if (!hits.length) throw refuse(`clip "${clip}" of ${src.file} drives the joint "${name}", which the model (${first.file}) lacks`, 'pack-skeleton-differs', fix, { joint: name, file: src.file });
      if (hits.length > 1) throw refuse(`the model (${first.file}) has ${hits.length} nodes named "${name}", so the clips of ${src.file} cannot be matched by name`, 'pack-skeleton-differs', 'give each joint of the model its own name');
      return hits[0];
    };
    for (const { c, name } of want) {
      const a = list(src.gltf.animations)[c.index];
      const copied = new Map<number, number>();
      const copy = (idx: unknown): number => {
        const at = Number(idx);
        const done = copied.get(at);
        if (done !== undefined) return done;
        const acc = readAccessor(src.gltf, src.bin, at);
        // clipsOf read every sampler's input and output already
        if (!acc) throw refuse(`clip "${c.name}" of ${src.file} has keys that cannot be read`, 'pack-unreadable', 'export the clip again');
        accessors.push({ type: field(field(src.gltf.accessors, at), 'type') });
        pending.set(accessors.length - 1, acc.rows);
        copied.set(at, accessors.length - 1);
        return accessors.length - 1;
      };
      const samplers: Array<Record<string, unknown>> = [];
      const channels: Array<Record<string, unknown>> = [];
      const srcSamplers = list(field(a, 'samplers'));
      const samplerAt = new Map<number, number>();
      for (const ch of list(field(a, 'channels'))) {
        const node = Number(field(field(ch, 'target'), 'node'));
        const p = String(field(field(ch, 'target'), 'path'));
        if (p === 'weights') throw refuse(`clip "${c.name}" of ${src.file} moves morph targets, which pack does not carry across files`, 'pack-morph-clip', 'bake the morph clip into the model\'s own file, or leave that file out');
        const si = Number(field(ch, 'sampler'));
        let to = samplerAt.get(si);
        if (to === undefined) {
          const s = srcSamplers[si];
          const interpolation = field(s, 'interpolation');
          samplers.push({ input: copy(field(s, 'input')), output: copy(field(s, 'output')), ...(typeof interpolation === 'string' ? { interpolation } : {}) });
          to = samplers.length - 1;
          samplerAt.set(si, to);
        }
        channels.push({ sampler: to, target: { node: mapNode(node, c.name), path: p } });
      }
      animations.push({ name, samplers, channels });
      kept.push({ file: src.file, clip: c.name, name, index: animations.length - 1 });
    }
  }
  out.accessors = accessors;
  out.animations = animations;
  const keptNames = kept.map((c) => c.name);
  const firstBin = Buffer.from(first.bin);
  let built = build(out, firstBin, pending);
  const measured = measure(built, keptNames);

  // in place: the travel taken out of each clip that travels and loops; one that does not loop (a death, a jump) keeps it
  const flatten = (c: (typeof kept)[number]) => inPlace && Boolean(measured.get(c.name)?.travelled) && Boolean(measured.get(c.name)?.loops);
  if (kept.some(flatten)) {
    const sk = skeletonOf(built.gltf, built.bin);
    const hips = sk?.hips;
    const chain = sk && hips !== undefined ? chainOf(sk.parent, hips) : [];
    const builtNodes = list(built.gltf.nodes);
    for (const c of kept) {
      if (!flatten(c)) continue;
      const anim = animations[c.index];
      const samplers = list(field(anim, 'samplers')).map((s) => ({ ...(isRecord(s) ? s : {}) }));
      const channels = list(field(anim, 'channels')).map((ch) => ({ ...(isRecord(ch) ? ch : {}) }));
      for (const ch of channels) {
        const node = Number(field(field(ch, 'target'), 'node'));
        if (field(field(ch, 'target'), 'path') !== 'translation' || !chain.includes(node) || !sk) continue;
        let si = Number(ch.sampler);
        const s = samplers[si];
        const input = readAccessor(built.gltf, built.bin, s.input);
        const output = readAccessor(built.gltf, built.bin, s.output);
        if (!input || !output || output.size !== 3) continue;
        const rows = withoutDrift(input.rows.map((r) => r[0]), output.rows, s.interpolation === 'CUBICSPLINE', worldOf(builtNodes, sk.parent, sk.parent.get(node) ?? null));
        if (!rows) continue;
        // a sampler two channels share gets a copy of its own for this one, with keys of its own
        const shared = channels.filter((x) => Number(x.sampler) === si).length > 1;
        if (shared) {
          samplers.push({ ...s });
          si = samplers.length - 1;
          ch.sampler = si;
        }
        const outIdx = Number(samplers[si].output);
        const view = field(built.gltf.bufferViews, Number(field(field(built.gltf.accessors, outIdx), 'bufferView')));
        const acc = field(built.gltf.accessors, outIdx);
        const start = pending.has(outIdx) ? null : dataStart(built.gltf, view, field(acc, 'byteOffset'));
        const stride = Number(field(view, 'byteStride') ?? 12) || 12;
        const single = !shared && accessorUses(out, outIdx) === 1;
        if (single && pending.has(outIdx)) pending.set(outIdx, rows);
        else if (single && start !== null && field(acc, 'componentType') === 5126 && field(acc, 'sparse') === undefined) {
          // the model's own float keys, written over in its binary chunk (no copy left behind)
          rows.forEach((r, kk) => r.forEach((v, cc) => firstBin.writeFloatLE(v, start + kk * stride + cc * 4)));
          if (isRecord(acc) && Array.isArray(acc.min) && Array.isArray(acc.max)) accessors[outIdx] = { ...acc, ...bounds(rows, 3) };
        } else {
          accessors.push({ type: 'VEC3' });
          pending.set(accessors.length - 1, rows);
          samplers[si] = { ...samplers[si], output: accessors.length - 1 };
        }
      }
      animations[c.index] = { ...(isRecord(anim) ? anim : {}), samplers, channels };
    }
    out.accessors = accessors;
    out.animations = animations;
    built = build(out, firstBin, pending);
    const after = measure(built, keptNames);
    const still = kept.filter((c) => flatten(c) && after.get(c.name)?.travelled).map((c) => c.name);
    if (still.length) throw refuse(`the travel could not be taken out of ${still.map((n) => `"${n}"`).join(', ')}: it is not on a translation track from the root to the hips`, 'pack-in-place', 'pack without --in-place and ask the provider for in-place clips, or take the travel out in Blender');
  }
  const rig = rigOf(built.gltf, built.bin);
  const clips: PackedClip[] = kept.map((c) => {
    const m = measured.get(c.name)!; // measure() returns a row for every name
    return { name: c.name, seconds: r3(m.seconds), speed: m.speed, travelled: m.travelled, loops: m.loops, inPlace: flatten(c), measuredBy: m.measuredBy, from: { file: c.file, clip: c.clip } };
  });
  return { bytes: built.bytes, clips, left, height: rig.height };
}

/** The clips file of a packed model (`<out base>.clips.json`). */
export function clipsData(model: string, height: number | null, clips: readonly Pick<PackedClip, 'name' | 'seconds' | 'speed' | 'travelled' | 'loops' | 'measuredBy'>[]): ClipsData {
  return { schema: 1, model, height, clips: clips.map(({ name, seconds, speed, travelled, loops, measuredBy }) => ({ name, seconds, speed, travelled, loops, measuredBy })) };
}

/** A clips file for the model scaled by `k` (model mark): its height and every speed times k. */
export function scaledClips(data: ClipsData, model: string, k: number): ClipsData {
  return { ...data, model, height: data.height === null ? null : r3(data.height * k), clips: data.clips.map((c) => ({ ...c, speed: c.speed === null ? null : r2(c.speed * k) })) };
}

/** A clips file read back (untrusted): the data, or the problem that refuses it. */
export function readClipsData(value: unknown): { data: ClipsData } | { problem: string } {
  if (!isRecord(value) || value.schema !== 1) return { problem: 'it is not a clips file of schema 1 (pixelriver model pack writes one)' };
  if (typeof value.model !== 'string' || !Array.isArray(value.clips)) return { problem: 'it has no model name or no clips list' };
  const height = value.height;
  if (!(height === null || (isFiniteNumber(height) && height > 0))) return { problem: 'its height is not the standing height of the model in metres (or null)' };
  const clips: ClipsData['clips'] = [];
  for (const [i, c] of value.clips.entries()) {
    const [name, seconds, speed, travelled, loops, by] = [field(c, 'name'), field(c, 'seconds'), field(c, 'speed'), field(c, 'travelled'), field(c, 'loops'), field(c, 'measuredBy')];
    const measuredBy = by === 'root' || by === 'feet' ? by : by === null ? null : undefined;
    if (typeof name !== 'string' || !isFiniteNumber(seconds) || !(speed === null || (isFiniteNumber(speed) && speed >= 0)) || typeof travelled !== 'boolean' || typeof loops !== 'boolean' || measuredBy === undefined) {
      return { problem: `clips[${i}] is not { name, seconds, speed (a number or null), travelled, loops, measuredBy ("root", "feet" or null) }` };
    }
    clips.push({ name, seconds, speed, travelled, loops, measuredBy });
  }
  return { data: { schema: 1, model: value.model, height, clips } };
}
