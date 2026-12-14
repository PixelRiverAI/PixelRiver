// Read a binary glTF (.glb) without dependencies: its JSON, triangle and vertex counts, and every texture each
// material uses (slot, size, format, bytes). Image sizes come from the PNG, JPEG, WebP or KTX2 header inside the
// file's binary chunk; nothing is decoded. And its rig (skins, joints, armature scale, animation clips) and its bounds
// in the rest pose as a viewer draws them (rigOf).
import { readFileSync } from 'node:fs';
import { apply, chainOf, localMatrix, mul, parentsOf, worldOf as worldAt } from './glb-math.mts';
import { errorMessage, field, isFiniteNumber, isInt, isRecord } from './guards.mts';

/**
 * A parsed glTF JSON: an object that is not null and not an array, which is all parseGlb proves. The file is untrusted,
 * so every field is unknown until the code that reads it checks it.
 */
export type Gltf = Record<string, unknown>;
/** One channel of an animation clip (animationTracks). */
export type AnimationChannel = { node: number; path: string; interpolation: string; times: number[]; values: number[][] };
/** An axis-aligned box. */
type Box = { min: number[]; max: number[] };

/** The texture slots of a glTF material, as their glTF property names. */
export const SLOTS = Object.freeze(['baseColorTexture', 'metallicRoughnessTexture', 'normalTexture', 'occlusionTexture', 'emissiveTexture']);

/**
 * The width, height and format of an embedded image from its first bytes.
 */
export function imageInfo(buf: Buffer, mime?: unknown): { width: number; height: number; format: 'png' | 'jpeg' | 'webp' | 'webp-lossless' | 'ktx2' | 'avif' | 'unknown' } {
  if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), format: 'png' };
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let o = 2;
    while (o + 9 < buf.length) {
      if (buf[o] !== 0xff) {
        o++;
        continue;
      }
      const m = buf[o + 1];
      if (m === 0xff) {
        o++; // fill byte before a marker
        continue;
      }
      // a start-of-frame marker (C0-CF, except DHT C4, JPG C8 and DAC CC) holds the size
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { width: buf.readUInt16BE(o + 7), height: buf.readUInt16BE(o + 5), format: 'jpeg' };
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
        o += 2;
        continue;
      }
      o += 2 + buf.readUInt16BE(o + 2);
    }
    return { width: 0, height: 0, format: 'jpeg' };
  }
  if (buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    // 'webp-lossless' when the image data is a VP8L chunk (lossless), 'webp' when it is VP8 (lossy)
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8X') {
      let o = 12;
      let lossless = false;
      while (o + 8 <= buf.length) {
        const id = buf.toString('ascii', o, o + 4);
        if (id === 'VP8L') lossless = true;
        if (id === 'VP8L' || id === 'VP8 ') break;
        o += 8 + buf.readUInt32LE(o + 4) + (buf.readUInt32LE(o + 4) & 1);
      }
      return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3), format: lossless ? 'webp-lossless' : 'webp' };
    }
    if (chunk === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff, format: 'webp' };
    if (chunk === 'VP8L') {
      const b = buf.readUInt32LE(21);
      return { width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff), format: 'webp-lossless' };
    }
    return { width: 0, height: 0, format: 'webp' };
  }
  if (buf.length >= 28 && buf[0] === 0xab && buf.toString('ascii', 1, 7) === 'KTX 20') return { width: buf.readUInt32LE(20), height: buf.readUInt32LE(24), format: 'ktx2' };
  const MIMES: Record<string, 'png' | 'jpeg' | 'webp' | 'ktx2' | 'avif'> = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/webp': 'webp', 'image/ktx2': 'ktx2', 'image/avif': 'avif' };
  return { width: 0, height: 0, format: typeof mime === 'string' && Object.hasOwn(MIMES, mime) ? MIMES[mime] : 'unknown' };
}

/**
 * The JSON and binary chunk of a .glb file.
 */
export function parseGlb(bytes: Buffer): { gltf: Gltf; bin: Buffer } {
  if (bytes.length < 20 || bytes.toString('ascii', 0, 4) !== 'glTF') throw new Error('not a binary glTF (.glb) file');
  const jsonLength = bytes.readUInt32LE(12);
  if (bytes.toString('ascii', 16, 20) !== 'JSON' || 20 + jsonLength > bytes.length) throw new Error('the .glb has no JSON chunk');
  let gltf: unknown;
  try {
    gltf = JSON.parse(bytes.toString('utf8', 20, 20 + jsonLength));
  } catch (err) {
    throw new Error(`the .glb's JSON chunk is not valid JSON (${errorMessage(err)})`);
  }
  // isRecord is the test this line has always made: an object that is not null and not an array
  if (!isRecord(gltf)) throw new Error("the .glb's JSON chunk is not a glTF object");
  let bin: Buffer = Buffer.alloc(0);
  const at = 20 + jsonLength;
  if (at + 8 <= bytes.length && bytes.readUInt32LE(at + 4) === 0x004e4942) bin = bytes.subarray(at + 8, at + 8 + bytes.readUInt32LE(at));
  return { gltf, bin };
}

/** The image a texture shows: a texture extension's (EXT_texture_webp, KHR_texture_basisu, …), which a viewer that
 *  supports it uses, else its own source (the fallback). */
function textureSource(texture: unknown): number | undefined {
  // an array or a truthy non-object has no extensions and no source either: it read as undefined before too
  if (!isRecord(texture)) return undefined;
  const extensions: unknown[] = Object.values(texture.extensions ?? {});
  for (const ext of extensions) {
    const source = field(ext, 'source');
    if (isInt(source)) return source;
  }
  if (isInt(texture.source)) return texture.source;
  return undefined;
}

/**
 * What a .glb holds.
 */
export function describeGlb(fileOrBytes: string | Buffer): {
  bytes: number; triangles: number; vertices: number; meshes: unknown; generator: string | null;
  extensionsUsed: unknown[]; materials: Array<{
    name: string | null; metallic: number; roughness: number; unlit: boolean;
    textures: Record<string, { width: number; height: number; format: string; bytes: number }>;
  }>;
} {
  const bytes = Buffer.isBuffer(fileOrBytes) ? fileOrBytes : readFileSync(fileOrBytes);
  const { gltf, bin } = parseGlb(bytes);
  let triangles = 0;
  let vertices = 0;
  for (const mesh of gltf.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      // the key is worked out only when there are accessors, as the optional chain did (a null primitive)
      const pos = gltf.accessors == null ? undefined : field(gltf.accessors, prim.attributes?.POSITION);
      if (!pos) continue;
      vertices += pos.count;
      const mode = prim.mode ?? 4; // 4 = TRIANGLES; strips and fans are counted as count - 2
      const count = prim.indices != null ? field(field(gltf.accessors, prim.indices), 'count') ?? 0 : pos.count;
      triangles += mode === 4 ? Math.floor(count / 3) : mode === 5 || mode === 6 ? Math.max(0, count - 2) : 0;
    }
  }
  const images = (gltf.images ?? []).map((im) => {
    const view = Number.isInteger(im.bufferView) ? field(gltf.bufferViews, im.bufferView) : null;
    if (!view) return { width: 0, height: 0, format: 'external', bytes: 0 };
    const start = view.byteOffset ?? 0;
    return { ...imageInfo(bin.subarray(start, start + view.byteLength), im.mimeType), bytes: view.byteLength };
  });
  const materials = (gltf.materials ?? []).map((m) => {
    const pbr = m.pbrMetallicRoughness ?? {};
    const refs: Record<string, unknown> = { baseColorTexture: pbr.baseColorTexture, metallicRoughnessTexture: pbr.metallicRoughnessTexture, normalTexture: m.normalTexture, occlusionTexture: m.occlusionTexture, emissiveTexture: m.emissiveTexture };
    const textures: Record<string, { width: number; height: number; format: string; bytes: number }> = {};
    for (const slot of SLOTS) {
      const ref = refs[slot];
      // an array or a truthy non-object has no index: it was skipped before too
      if (!isRecord(ref) || !isInt(ref.index)) continue;
      const img = images[textureSource(field(gltf.textures, ref.index))];
      if (img) textures[slot] = img;
    }
    return { name: typeof m.name === 'string' ? m.name : null, metallic: pbr.metallicFactor ?? 1, roughness: pbr.roughnessFactor ?? 1, unlit: Boolean(m.extensions?.KHR_materials_unlit), textures };
  });
  const generator = field(gltf.asset, 'generator');
  const extensionsUsed: unknown[] = Array.isArray(gltf.extensionsUsed) ? gltf.extensionsUsed : [];
  return {
    bytes: bytes.length,
    triangles,
    vertices,
    meshes: field(gltf.meshes, 'length') ?? 0,
    generator: typeof generator === 'string' ? generator : null,
    extensionsUsed,
    materials,
  };
}

/** The largest side of each slot's texture across a model's materials. */
export function slotSizes(desc: { materials: Array<{ textures: Record<string, { width: number; height: number }> }> }) {
  const out: Record<string, number> = {};
  for (const m of desc.materials) for (const [slot, t] of Object.entries(m.textures)) out[slot] = Math.max(out[slot] ?? 0, t.width, t.height);
  return out;
}

// ------------------------------------------------------------------------------------------------ rig and bounds
// The node tree, skins, joints and animation clips of a .glb, and its bounds in the rest pose as a viewer draws it:
// every node's world matrix composed from the scene roots, and a skinned mesh through its joints (world matrix times
// inverse bind matrix), never its raw POSITION numbers alone. glTF is Y-up, in metres. Matrices are column-major.

/**
 * Does a joint name a head (Head, head_01, mixamorig:Head, mixamorigHead), not its end, top, nub, tip or site marker?
 * "head" stands as a word, or starts a capitalised part of a camelCase name.
 */
export const isHeadName = (n: string) => (/(?:^|[^a-z])head(?![a-z])/i.test(n) || /[a-z]Head(?![a-z])/.test(n)) && !/end|top|nub|tip|site/i.test(n);

/** The scale a matrix applies along each axis (its column lengths). */
const scaleOf = (m: number[]) => [0, 4, 8].map((o) => Math.hypot(m[o], m[o + 1], m[o + 2]));

/**
 * The 8 corners of an accessor's min/max box as a loader reads the positions, or null when it has none. The min and max
 * of a quantized accessor (KHR_mesh_quantization: integer components) are in its stored units, so a normalized one's are
 * mapped to -1..1 or 0..1 as its data is (the node transforms then undo the quantization, as in a loader); they are in
 * the JSON even when the data itself is compressed (EXT_meshopt_compression).
 */
function corners(acc: unknown): unknown[][] | null {
  const [min, max] = [field(acc, 'min'), field(acc, 'max')];
  if (!Array.isArray(min) || !Array.isArray(max) || min.length < 3 || max.length < 3) return null;
  const type = field(acc, 'componentType');
  const normalized = field(acc, 'normalized') === true;
  const unit = (v: unknown): unknown => (normalized && isFiniteNumber(v) && isInt(type) && type !== 5126 ? readNormalized(v, type) : v);
  const [a, b]: unknown[][] = [min.map(unit), max.map(unit)];
  const out: unknown[][] = [];
  for (const x of [a[0], b[0]]) for (const y of [a[1], b[1]]) for (const z of [a[2], b[2]]) out.push([x, y, z]);
  return out;
}

/** Grow a { min, max } box by points (a coordinate that is not a finite number is skipped). */
function grow(box: Box, points: unknown[][]): Box {
  for (const p of points) {
    for (let i = 0; i < 3; i++) {
      const v = p[i];
      if (!isFiniteNumber(v)) continue;
      box.min[i] = Math.min(box.min[i], v);
      box.max[i] = Math.max(box.max[i], v);
    }
  }
  return box;
}
const emptyBox = (): Box => ({ min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
const boxOk = (b: Box) => b.min.every(Number.isFinite) && b.max.every(Number.isFinite);
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

/** The float matrices of a MAT4 accessor (inverse bind matrices), or null when they cannot be read. */
function readMat4s(gltf: Gltf, bin: Buffer, index: number): number[][] | null {
  const acc = field(gltf.accessors, index);
  const view = acc && gltf.bufferViews?.[field(acc, 'bufferView')];
  // an array or a truthy non-object has no type: it read as null before too
  if (!isRecord(acc) || !view || acc.type !== 'MAT4' || acc.componentType !== 5126 || !isInt(acc.count) || acc.count < 1) return null;
  const start = dataStart(gltf, view, acc.byteOffset);
  if (start === null) return null;
  const stride = Number.isInteger(view.byteStride) && view.byteStride > 64 ? view.byteStride : 64;
  if (start + stride * (acc.count - 1) + 64 > bin.length) return null;
  const out: number[][] = [];
  for (let i = 0; i < acc.count; i++) out.push(Array.from({ length: 16 }, (_, k) => bin.readFloatLE(start + i * stride + k * 4)));
  return out;
}

/**
 * The rig and the rest-pose bounds of a parsed .glb. `skins[].scaled` lists the armature nodes (the joints and every
 * node above them) whose scale is far from 1 (under 0.2 or over 5: the 0.01 of many exports). `bounds` and `height`
 * are what a viewer draws (world matrices from the scene roots; a skinned mesh through its root-most joint's world
 * matrix times its inverse bind matrix); `rawBounds` and `rawHeight` are the POSITION numbers alone. `headBaseY` is the
 * world height of the root-most joint named head (not an end, top or nub marker).
 */
export function rigOf(gltf: Gltf, bin: Buffer): {
  nodes: number; skins: Array<{ name: string | null; joints: number; scaled: Array<{ node: string; scale: number; joint: boolean }> }>;
  joints: number; animations: Array<{ name: string; channels: number; seconds: number }>;
  rawBounds: { min: number[]; max: number[] } | null;
  rawHeight: number | null; headJoint: string | null; headBaseY: number | null;
  hands: Array<{ joint: string; fingerJoints: number }>; twistJoints: number;
} & ({ bounds: { min: number[]; max: number[] }; height: number } | { bounds: null; height: null }) {
  const nodes: unknown[] = Array.isArray(gltf.nodes) ? gltf.nodes : [];
  const parent: Map<number, number> = parentsOf(nodes);
  /** The nodes above node i, root first. */
  const ancestors = (i: number): number[] => chainOf(parent, i).slice(0, -1);
  const world: Map<number, number[]> = new Map();
  const worldOf = (i: number): number[] => {
    if (!world.has(i)) world.set(i, worldAt(nodes, parent, i));
    return world.get(i)!; // set on the line above when it was missing
  };
  const depthOf = (i: number) => ancestors(i).length;
  const nameOf = (i: number) => {
    const name = field(nodes[i], 'name');
    return typeof name === 'string' && name ? name : `node ${i}`;
  };
  // the nodes a viewer draws: the default scene's tree (every root when there is no scene)
  const scene = field(gltf.scenes, isInt(gltf.scene) ? gltf.scene : 0);
  const sceneNodes = field(scene, 'nodes');
  const roots: unknown[] = Array.isArray(sceneNodes) ? sceneNodes : nodes.map((_, i) => i).filter((i) => !parent.has(i));
  const drawn = new Set<number>();
  const stack = roots.filter((r): r is number => isInt(r) && Boolean(nodes[r]));
  while (stack.length && drawn.size < 100000) {
    const i = stack.pop()!; // the loop condition proves the stack is not empty
    if (drawn.has(i)) continue;
    drawn.add(i);
    for (const c of nodes[i].children ?? []) if (Number.isInteger(c) && nodes[c]) stack.push(c);
  }
  const skins = (Array.isArray(gltf.skins) ? gltf.skins : []).map((skin: unknown) => {
    const listed = field(skin, 'joints');
    const list: unknown[] = Array.isArray(listed) ? listed : [];
    const joints = list.filter((j): j is number => isInt(j) && Boolean(nodes[j]));
    const jointSet = new Set(joints);
    const chain = new Set(joints);
    for (const j of joints) for (const p of ancestors(j)) chain.add(p);
    const scaled = [...chain]
      .map((i) => ({ i, s: scaleOf(localMatrix(nodes[i])) }))
      .filter(({ s }) => s.some((v) => v > 0 && (v < 0.2 || v > 5)))
      .sort((a, b) => depthOf(a.i) - depthOf(b.i))
      .map(({ i, s }) => ({ node: nameOf(i), scale: r4((s[0] + s[1] + s[2]) / 3), joint: jointSet.has(i) }));
    const root = joints.reduce<number | null>((best, j) => (best === null || depthOf(j) < depthOf(best) ? j : best), null);
    const ibmIndex = field(skin, 'inverseBindMatrices');
    const ibm = isInt(ibmIndex) ? readMat4s(gltf, bin, ibmIndex) : null;
    const skinName = field(skin, 'name');
    // a root is one of the joints, so the skin's joints are the array `list` holds
    // inverse bind matrices the skin declares but that cannot be read (compressed, past the data) leave its bounds unknown;
    // a skin with none has identity matrices (the glTF rule)
    return { name: typeof skinName === 'string' ? skinName : null, joints: joints.length, jointNodes: joints, scaled, root, rootIbm: root !== null ? ibm?.[list.indexOf(root)] ?? null : null, ibmUnread: ibmIndex !== undefined && !ibm };
  });
  const bounds = emptyBox();
  const rawBounds = emptyBox();
  // a drawn primitive whose positions have no readable box leaves the model's bounds unknown, never a part of them
  let unsound = false;
  for (const i of drawn) {
    const node = nodes[i];
    const meshIndex = field(node, 'mesh');
    const mesh = isInt(meshIndex) ? field(gltf.meshes, meshIndex) : null;
    if (!mesh) continue;
    const skinIndex = field(node, 'skin');
    const skin = isInt(skinIndex) ? skins[skinIndex] : null;
    // a skinned mesh is drawn through its joints (the mesh node's own transform does not apply): its root joint's world
    // matrix times that joint's inverse bind matrix (identity when the skin has none)
    let m = worldOf(i);
    if (skin && skin.ibmUnread) unsound = true;
    if (skin && skin.root !== null) m = skin.rootIbm ? mul(worldOf(skin.root), skin.rootIbm) : worldOf(skin.root);
    for (const prim of mesh.primitives ?? []) {
      // the key is worked out only when there are accessors, as the optional chain did (a null primitive)
      const c = corners(gltf.accessors == null ? undefined : field(gltf.accessors, prim.attributes?.POSITION));
      if (!c || !c.every((p) => p.every(isFiniteNumber))) {
        unsound = true;
        continue;
      }
      grow(rawBounds, c);
      grow(bounds, c.map((p) => apply(m, p)));
    }
  }
  const head = skins
    .flatMap((s) => s.jointNodes)
    .filter((j) => isHeadName(nameOf(j)))
    .sort((a, b) => depthOf(a) - depthOf(b))[0];
  const animations = (Array.isArray(gltf.animations) ? gltf.animations : []).map((a: unknown, n) => {
    let seconds = 0;
    const listed = field(a, 'samplers');
    const samplers: unknown[] = Array.isArray(listed) ? listed : [];
    for (const s of samplers) {
      const max = gltf.accessors?.[field(s, 'input')]?.max?.[0];
      if (Number.isFinite(max)) seconds = Math.max(seconds, max);
    }
    const name = field(a, 'name');
    const channels = field(a, 'channels');
    return { name: typeof name === 'string' && name ? name : `animation ${n}`, channels: Array.isArray(channels) ? channels.length : 0, seconds: Math.round(seconds * 1000) / 1000 };
  });
  const box = (b: Box) => (boxOk(b) ? { min: b.min.map(r4), max: b.max.map(r4) } : null);
  // hands (joints named hand, not an end marker or a finger) with the joints below them, and twist joints: a rig whose
  // hands stop at the wrist cannot close on anything it holds (pixelriver model check no-finger-bones)
  const jointSet = new Set(skins.flatMap((s) => s.jointNodes));
  const below = (i: number) => {
    const out: number[] = [];
    const stack = [...(nodes[i]?.children ?? [])];
    while (stack.length && out.length < 256) {
      const c = stack.pop();
      if (!Number.isInteger(c) || !nodes[c]) continue;
      if (jointSet.has(c)) out.push(c);
      stack.push(...(nodes[c].children ?? []));
    }
    return out;
  };
  const hands = [...jointSet]
    .filter((j) => /hand/i.test(nameOf(j)) && !/end|nub|tip|site|thumb|index|middle|ring|pinky|finger|ik|target/i.test(nameOf(j)))
    .filter((j) => !ancestors(j).some((a) => jointSet.has(a) && /hand/i.test(nameOf(a))))
    .map((j) => ({ joint: nameOf(j), fingerJoints: below(j).filter((c) => !/end$|_end|nub|site/i.test(nameOf(c))).length }));
  const twistJoints = [...jointSet].filter((j) => /twist|roll/i.test(nameOf(j))).length;
  return {
    nodes: nodes.length,
    skins: skins.map(({ name, joints, scaled }) => ({ name, joints, scaled })),
    joints: new Set(skins.flatMap((s) => s.jointNodes)).size,
    animations,
    // bounds and height are set together (box returns null exactly when boxOk fails), in the same key order
    ...(boxOk(bounds) && !unsound ? { bounds: box(bounds)!, rawBounds: box(rawBounds), height: r4(bounds.max[1] - bounds.min[1]) } : { bounds: null, rawBounds: box(rawBounds), height: null }),
    rawHeight: boxOk(rawBounds) ? r4(rawBounds.max[1] - rawBounds.min[1]) : null,
    headJoint: head !== undefined ? nameOf(head) : null,
    headBaseY: head !== undefined ? r4(worldOf(head)[13]) : null,
    hands,
    twistJoints,
  };
}

/** The rig and rest-pose bounds of a .glb file or its bytes (rigOf). */
export function describeRig(fileOrBytes: string | Buffer) {
  const { gltf, bin } = parseGlb(Buffer.isBuffer(fileOrBytes) ? fileOrBytes : readFileSync(fileOrBytes));
  return rigOf(gltf, bin);
}

// ------------------------------------------------------------------------------------------------ accessors
// Accessor data as plain numbers (animation samplers, POSITION, JOINTS_0 and WEIGHTS_0 for the clip and held
// checks in glb-clips.mts and glb-held.mts). Normalized integers map to -1..1 or 0..1 as the glTF spec says.

const COMPONENTS: Readonly<Record<string, number>> = Object.freeze({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 });
const COMPONENT_BYTES: Readonly<Record<number, number>> = Object.freeze({ 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 });
/** The component types a sparse accessor's indices may use (unsigned integers). */
const SPARSE_INDEX_TYPES: readonly number[] = Object.freeze([5121, 5123, 5125]);

/**
 * Where data starts in the binary chunk: a view of buffer 0 (the .glb's own chunk; buffer 0 with a uri is a file
 * beside it, never read) at whole, non-negative offsets; null otherwise.
 */
export function dataStart(gltf: Gltf, view: unknown, byteOffset: unknown): number | null {
  if (!view || (field(view, 'buffer') ?? 0) !== 0 || typeof field(field(gltf.buffers, 0), 'uri') === 'string') return null;
  const [a, b] = [field(view, 'byteOffset') ?? 0, byteOffset ?? 0];
  return isInt(a) && isInt(b) && a >= 0 && b >= 0 ? a + b : null;
}

/** A normalized integer component as a number from -1 or 0 to 1 (the glTF spec's mapping); NaN for a type that is not one. */
function readNormalized(v: number, type: number): number {
  switch (type) {
    case 5120:
      return Math.max(v / 127, -1);
    case 5121:
      return v / 255;
    case 5122:
      return Math.max(v / 32767, -1);
    case 5123:
      return v / 65535;
    default:
      return NaN;
  }
}

/** One component at a byte offset, normalized when the accessor says so. */
function readComponent(bin: Buffer, at: number, type: unknown, normalized: boolean): number {
  switch (type) {
    case 5126:
      return bin.readFloatLE(at);
    case 5120: {
      const v = bin.readInt8(at);
      return normalized ? readNormalized(v, 5120) : v;
    }
    case 5121: {
      const v = bin.readUInt8(at);
      return normalized ? readNormalized(v, 5121) : v;
    }
    case 5122: {
      const v = bin.readInt16LE(at);
      return normalized ? readNormalized(v, 5122) : v;
    }
    case 5123: {
      const v = bin.readUInt16LE(at);
      return normalized ? readNormalized(v, 5123) : v;
    }
    case 5125:
      return bin.readUInt32LE(at);
    default:
      return NaN;
  }
}

/**
 * An accessor's elements as arrays of numbers (`count` rows of `size` components), or null when it cannot be read
 * (no buffer view and no sparse data, an unknown type, data past the binary chunk). Sparse accessors are applied.
 * Animation rotations stored as normalized bytes or shorts come back as -1..1 floats (KHR_mesh_quantization).
 */
export function readAccessor(gltf: Gltf, bin: Buffer, index: unknown): { size: number; count: number; rows: number[][] } | null {
  const acc = isInt(index) ? field(gltf.accessors, index) : null;
  const size = COMPONENTS[acc?.type];
  const bytes = COMPONENT_BYTES[acc?.componentType];
  // an array or a truthy non-object has no type, so its size was undefined: it read as null before too
  if (!isRecord(acc) || !size || !bytes || !isInt(acc.count) || acc.count < 0 || acc.count > 5_000_000) return null;
  const normalized = Boolean(acc.normalized);
  let rows: number[][];
  if (isInt(acc.bufferView)) {
    const start = dataStart(gltf, field(gltf.bufferViews, acc.bufferView), acc.byteOffset);
    if (start === null) return null;
    // dataStart found this view, so it is there (and so are the bufferViews)
    const view = field(gltf.bufferViews, acc.bufferView);
    const elem = size * bytes;
    const viewStride = field(view, 'byteStride');
    const stride = isInt(viewStride) && viewStride >= elem ? viewStride : elem;
    if (acc.count && start + stride * (acc.count - 1) + elem > bin.length) return null;
    rows = new Array<number[]>(acc.count);
    for (let i = 0; i < acc.count; i++) {
      const row = new Array<number>(size);
      for (let k = 0; k < size; k++) row[k] = readComponent(bin, start + i * stride + k * bytes, acc.componentType, normalized);
      rows[i] = row;
    }
  } else {
    rows = Array.from({ length: acc.count }, () => new Array(size).fill(0));
  }
  const sp = acc.sparse;
  // an array or a truthy non-object has no count: it was skipped before too
  if (isRecord(sp) && isInt(sp.count) && sp.count > 0) {
    const indexType = field(sp.indices, 'componentType');
    if (!isInt(indexType) || !SPARSE_INDEX_TYPES.includes(indexType)) return null;
    const ib = COMPONENT_BYTES[indexType];
    // sp.indices is there: it has a component type
    const i0 = dataStart(gltf, gltf.bufferViews?.[field(sp.indices, 'bufferView')], field(sp.indices, 'byteOffset'));
    const v0 = dataStart(gltf, gltf.bufferViews?.[field(sp.values, 'bufferView')], field(sp.values, 'byteOffset'));
    if (i0 === null || v0 === null) return null;
    if (i0 + ib * sp.count > bin.length || v0 + size * bytes * sp.count > bin.length) return null;
    for (let s = 0; s < sp.count; s++) {
      const i = readComponent(bin, i0 + s * ib, indexType, false);
      if (!(i >= 0 && i < acc.count)) continue;
      for (let k = 0; k < size; k++) rows[i][k] = readComponent(bin, v0 + (s * size + k) * bytes, acc.componentType, normalized);
    }
  }
  return { size, count: acc.count, rows };
}

/**
 * The animation tracks of a parsed .glb: per clip, every channel with its node, path (translation, rotation, scale,
 * weights), interpolation (LINEAR, STEP, CUBICSPLINE) and keys (times, and values: for CUBICSPLINE each key's
 * [in-tangent, value, out-tangent] rows). Channels whose data cannot be read are left out and counted.
 */
export function animationTracks(gltf: Gltf, bin: Buffer): Array<{ name: string; seconds: number; skipped: number; channels: AnimationChannel[] }> {
  return (Array.isArray(gltf.animations) ? gltf.animations : []).map((a: unknown, n) => {
    const channels: AnimationChannel[] = [];
    let skipped = 0;
    let seconds = 0;
    const listed = field(a, 'channels');
    const list: unknown[] = Array.isArray(listed) ? listed : [];
    for (const c of list) {
      // a is there: a null or undefined a has no channels, so the loop does not run
      const s = field(a, 'samplers')?.[field(c, 'sampler')];
      const node = field(field(c, 'target'), 'node');
      const pathName = field(field(c, 'target'), 'path');
      const input = s ? readAccessor(gltf, bin, s.input) : null;
      const output = s ? readAccessor(gltf, bin, s.output) : null;
      const interpolation = ['LINEAR', 'STEP', 'CUBICSPLINE'].includes(s?.interpolation) ? s.interpolation : 'LINEAR';
      const per = interpolation === 'CUBICSPLINE' ? 3 : 1;
      if (!isInt(node) || typeof pathName !== 'string' || !input || !output || !input.count || output.count < input.count * per) {
        skipped++;
        continue;
      }
      const times = input.rows.map((r) => r[0]);
      seconds = Math.max(seconds, times[times.length - 1]);
      channels.push({ node, path: pathName, interpolation, times, values: output.rows });
    }
    const name = field(a, 'name');
    return { name: typeof name === 'string' && name ? name : `animation ${n}`, seconds: Math.round(seconds * 1000) / 1000, skipped, channels };
  });
}
