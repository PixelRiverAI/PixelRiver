// `pixelriver model mark`: the grip and muzzle markers a held model lacks, and a
// real-size scale, written into the .glb itself, so the kit's three-hold (findMarkers, attachHeld), pixelriver hold check
// and pixelriver model check read them without a trip through Blender. Markers are empties named `grip` (its +Y up the
// handle) and `muzzle`, the names three-hold's addMarkers writes, placed at points in the file's own units and frame
// (the frame pixelriver model check prints its estimates in). Only the JSON chunk changes, and only by insertion: the new
// nodes at the end of `nodes`, one child list (or the scene's root list), and a moved marker's own node with --force.
// Every byte of the binary chunk and of any chunk after it, and the JSON text of every accessor, buffer view, buffer,
// image, material, mesh, skin, animation and extension, stay as they were. Before anything is returned the new JSON is
// compared with the same change made on the parsed object, and the result is read back (glb-held's heldInfo) to find
// each marker where it was asked for. What this command did to a node is recorded on it as extras.modelMark, a key
// without the tool's name: ship-check refuses a build file holding a "pixelriver" string, and a marked model ships.
import { isDeepStrictEqual } from 'node:util';
import { errorMessage, field, isInt } from './guards.mts';
import { CliError } from './output.mts';
import { parseGlb, rigOf } from './glb.mts';
import { handleFindings, heldInfo, heldKind, markerKind } from './glb-held.mts';
import { I4, apply, applyDir, mInv, parentsOf, worldOf } from './glb-math.mts';

const err = (message: string, code: string, fix?: string) => new CliError(message, 1, { error: { code, fix } });

/** The node names markers get (three-hold's addMarkers names them so; markerKind reads them). */
export const MARKER_NODE = Object.freeze({ grip: 'grip', muzzle: 'muzzle' });
/** The node --scale, --height, --ground and a turn put above the model's roots (a name no marker rule matches). */
export const SCALE_NODE = 'real-size';
/** The extras key on a node this command wrote: { marker, from } on a marker, { scale, lift, turn } on the scale node. */
export const MARK_EXTRAS = 'modelMark';
/** The quarter turns a model may be given about its vertical axis, in degrees (three.js's and glTF's: counter-clockwise seen from above). */
export const QUARTER_TURNS: readonly number[] = Object.freeze([0, 90, 180, 270]);
/** Cosine and sine of each quarter turn, exactly (no float noise in a written rotation). */
const TURN_CS: Readonly<Record<number, [number, number]>> = Object.freeze({ 0: [1, 0], 90: [0, 1], 180: [-1, 0], 270: [0, -1] });
/** A point turned `deg` (a quarter turn) about +Y: x' = x cos + z sin, z' = -x sin + z cos (glTF's rotation about Y). */
export function turnY(p: readonly number[], deg: number): number[] {
  const [c, s] = TURN_CS[deg] ?? [1, 0];
  return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c];
}
/** What this command recorded on a node (under MARK_EXTRAS), or null. */
function markOf(nd: unknown): Record<string, unknown> | null {
  const x = nd && typeof nd === 'object' && 'extras' in nd ? nd.extras : null;
  if (!x || typeof x !== 'object' || !(MARK_EXTRAS in x)) return null;
  const now: unknown = x[MARK_EXTRAS];
  return now && typeof now === 'object' && !Array.isArray(now) ? { ...now } : null;
}
/** Geometry compression whose vertices cannot be read here: no shape estimate from such a file. */
const COMPRESSED = Object.freeze(['EXT_meshopt_compression', 'KHR_draco_mesh_compression']);

// ------------------------------------------------------------------------------------------------ the container

/**
 * A .glb split at its JSON chunk: the JSON text (trailing padding removed), everything after the JSON chunk up to the
 * header's length (`rest`: the binary chunk and any other chunk, byte for byte) and any bytes past that length (`tail`).
 */
export function splitGlb(bytes: Buffer): { text: string; rest: Buffer; tail: Buffer; jsonBytes: number } {
  if (!Buffer.isBuffer(bytes) || bytes.length < 20 || bytes.toString('ascii', 0, 4) !== 'glTF') throw err('it is not a binary glTF (.glb) file', 'mark-not-glb', 'mark a .glb (a .gltf with side files: mark it in Blender, or convert it to .glb first)');
  const version = bytes.readUInt32LE(4);
  if (version !== 2) throw err(`it is a version ${version} .glb; only glTF 2.0 is written`, 'mark-not-glb', 'convert it to glTF 2.0 (Blender, or gltf-transform copy)');
  const total = bytes.readUInt32LE(8);
  if (total < 20 || total > bytes.length) throw err(`its header says ${total} bytes but the file has ${bytes.length} (truncated?)`, 'mark-not-glb', 'download or export it again');
  const jsonBytes = bytes.readUInt32LE(12);
  if (bytes.toString('ascii', 16, 20) !== 'JSON' || 20 + jsonBytes > total) throw err('the .glb has no JSON chunk', 'mark-not-glb', 'export it again');
  const text = bytes.toString('utf8', 20, 20 + jsonBytes).replace(/[\s\0]+$/, '');
  return { text, rest: bytes.subarray(20 + jsonBytes, total), tail: bytes.subarray(total), jsonBytes };
}

/** A .glb from JSON text and the bytes after the JSON chunk: the JSON padded with spaces to 4 bytes (the spec's rule). */
export function joinGlb(text: string, rest: Buffer, tail: Buffer = Buffer.alloc(0)) {
  let json = Buffer.from(text, 'utf8');
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(20);
  head.write('glTF', 0, 'ascii');
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + json.length + rest.length, 8);
  head.writeUInt32LE(json.length, 12);
  head.write('JSON', 16, 'ascii');
  return Buffer.concat([head, json, rest, tail]);
}

// ------------------------------------------------------------------------------------------------ JSON positions

/** Where one JSON value sits (locateJson): its type, start and end, and its members or items. */
type JsonLoc = { t: 'o'; s: number; e: number; p: Map<string, JsonLoc>; items?: undefined } | { t: 'a'; s: number; e: number; items: JsonLoc[]; p?: undefined } | { t: 's' | 'v'; s: number; e: number; p?: undefined; items?: undefined };
type ArrayLoc = Extract<JsonLoc, { t: 'a' }>;
type JsonEdit = { at: number; end: number; text: string };
/**
 * Where each value of a JSON text sits: `{ t, s, e }` (type o/a/s/v, start and end offsets), objects with `p` (key to
 * value, the last of a repeated key, as JSON.parse keeps it), arrays with `items`. The text must be valid JSON (it was
 * parsed already); this only finds offsets.
 */
export function locateJson(text: string): JsonLoc {
  let i = 0;
  const n = text.length;
  const ws = () => {
    while (i < n && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' || text[i] === '\r')) i++;
  };
  const fail = (what: string): never => {
    throw err(`its JSON chunk could not be read: ${what} at character ${i}`, 'mark-json', 'export it again');
  };
  const str = (): JsonLoc => {
    const s = i;
    if (text[i] !== '"') fail('a string expected');
    i++;
    while (i < n && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
    if (i >= n) fail('an unterminated string');
    i++;
    return { t: 's', s, e: i };
  };
  const val = (depth: number): JsonLoc => {
    if (depth > 256) fail('nesting deeper than 256');
    ws();
    const s = i;
    if (text[i] === '{') {
      i++;
      const p = new Map<string, JsonLoc>();
      ws();
      if (text[i] === '}') return { t: 'o', s, e: ++i, p };
      for (;;) {
        ws();
        const k = str();
        ws();
        if (text[i] !== ':') fail('":" expected');
        i++;
        p.set(JSON.parse(text.slice(k.s, k.e)), val(depth + 1));
        ws();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === '}') return { t: 'o', s, e: ++i, p };
        fail('"," or "}" expected');
      }
    }
    if (text[i] === '[') {
      i++;
      const items: JsonLoc[] = [];
      ws();
      if (text[i] === ']') return { t: 'a', s, e: ++i, items };
      for (;;) {
        items.push(val(depth + 1));
        ws();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === ']') return { t: 'a', s, e: ++i, items };
        fail('"," or "]" expected');
      }
    }
    if (text[i] === '"') return str();
    while (i < n && !/[\s,\]}]/.test(text[i])) i++;
    if (i === s) fail('a value expected');
    return { t: 'v', s, e: i };
  };
  const root = val(0);
  ws();
  if (i !== n) fail('text after the JSON');
  return root;
}

/** Text with each edit ({ at, end, text }: [at, end) replaced) applied; edits must not overlap. */
function applyEdits(text: string, edits: JsonEdit[]) {
  const sorted = [...edits].sort((a, b) => b.at - a.at || b.end - a.end);
  let out = text;
  let limit = Infinity;
  for (const ed of sorted) {
    if (ed.end > limit) throw err('internal: overlapping JSON edits', 'mark-internal', 'report this file to PixelRiver');
    out = out.slice(0, ed.at) + ed.text + out.slice(ed.end);
    limit = ed.at;
  }
  return out;
}

/** An edit appending `json` (already serialized, comma-joined) to a located array. */
const appendTo = (arr: ArrayLoc, json: string) => ({ at: arr.e - 1, end: arr.e - 1, text: `${arr.items.length ? ',' : ''}${json}` });

// ------------------------------------------------------------------------------------------------ math

const len3 = (v: number[]) => Math.hypot(v[0], v[1], v[2]);
const unit = (v: number[]): number[] | null => {
  const l = len3(v);
  return l > 1e-12 ? v.map((x) => x / l) : null;
};
/** The rotation (x, y, z, w) taking +Y to the unit vector `b`. */
function yTo(b: number[]) {
  const c = b[1];
  if (c < -0.999999) return [1, 0, 0, 0];
  const q = [b[2], 0, -b[0], 1 + c]; // cross([0, 1, 0], b), 1 + dot
  const l = Math.hypot(...q);
  return q.map((x) => x / l);
}
/** A number as written into the JSON: 9 significant digits, tiny noise and -0 as 0. */
const num = (v: number) => (Math.abs(v) < 1e-12 ? 0 : Number(v.toPrecision(9)));
const r3 = (v: number) => Math.round(v * 1000) / 1000;
export const fmtPoint = (p: number[]) => `(${p.map((v) => r3(v)).join(', ')})`;

/**
 * A point as a three-number list ("x,y,z", "x y z" or "(x, y, z)" as pixelriver model check prints it), or null.
 */
export function parsePoint(text: unknown) {
  const parts = String(text ?? '').trim().replace(/^\(|\)$/g, '').split(/[\s,]+/).filter(Boolean);
  if (parts.length !== 3) return null;
  const p = parts.map(Number);
  return p.every(Number.isFinite) && p.every((v) => Math.abs(v) < 1e7) ? p : null;
}

// ------------------------------------------------------------------------------------------------ the mark

/**
 * Write grip and muzzle markers (and a real-size scale) into a .glb. Points are in the file's own units and frame, as
 * pixelriver model check prints them, before any --scale: with --scale the markers sit under the scale node, so they scale
 * with the model. A grip's +Y runs up the handle (glb-held's estimate of the handle's direction; +Y when the shape
 * cannot be read). Existing markers are kept: an estimate never replaces one, a given point is refused without `force`,
 * and with it the marker's own node moves (refused when two nodes claim the kind, or a clip animates it).
 * `fromEstimate` takes glb-held's grip, and its muzzle unless the file's name says a thing that does not fire (a torch,
 * a blade); `estimateMuzzle` decides that in place of the name (a recipe's step, whose take has no telling name: false
 * estimates the grip alone, true the muzzle too). New markers hang from the scene's one root node (so both gltf.scene
 * and its child find them), else from the scene itself.
 * `height` scales the model so its standing height (its drawn bounds, as pixelriver model check measures them, through
 * its joints when it is skinned) is that many metres, and `ground` moves it so its lowest point is at y = 0: both by the
 * same root node above every root of the scene (above the armature, so a skin follows its joints), refused when a joint
 * of a skin does not hang from the scene (mark-skin-outside) or the model has no bounds (mark-no-bounds).
 * `turn` (a quarter turn, QUARTER_TURNS) turns the model about its vertical axis by the same root node, so the side
 * that faced that way faces +Z, the front glTF and three.js give a model (model-stage.mts STAGE_VIEWS: the view of that
 * turn showed it); its markers turn with it, and its height and ground do not change. A turn of 0 writes nothing.
 *   `name`: the file's name (its kind: pistol, torch…)
 *   `bytes` null: nothing to write (every marker asked for is there, no --scale, no turn, and the fit asked for is there already)
 */
export function markGlb(bytes: Buffer, { name = '', grip = null, muzzle = null, fromEstimate = false, estimateMuzzle = null, force = false, scale = null, height = null, ground = false, turn = null }: { name?: string; grip?: number[] | null; muzzle?: number[] | null; fromEstimate?: boolean; estimateMuzzle?: boolean | null; force?: boolean; scale?: number | null; height?: number | null; ground?: boolean; turn?: number | null } = {}): {
  bytes: Buffer | null; written: Array<{ kind: string; node: string; index: number; at: number[]; up?: number[]; from: 'given' | 'estimate'; moved: boolean }>;
  kept: Array<{ kind: string; node: string; at: number[] }>; skipped: Array<{ kind: string; why: string }>; scale: number | null;
  parent: string; length: number | null; lengthAfter: number | null; size: { before: number; after: number | null }; kind: string | null;
  fit: { height: number; lowest: number; heightAfter: number; lowestAfter: number; lift: number } | null;
  /** It has a skin (the fit node then sits above its armature). */
  skinned: boolean;
  /** The quarter turn written about its vertical axis (0: none), or null when none was asked. */
  turn: number | null;
  /** With a grip asked for: its grip against its handle as model check holds it (held-no-handle, held-grip-off-handle). */
  held: ReturnType<typeof handleFindings>;
} {
  const parts = splitGlb(bytes);
  let parsed: ReturnType<typeof parseGlb>;
  try {
    parsed = parseGlb(bytes);
  } catch (e) {
    throw err(`it could not be read: ${errorMessage(e)}`, 'mark-not-glb', 'export it again');
  }
  const { gltf, bin } = parsed;
  const nodes = Array.isArray(gltf.nodes) ? gltf.nodes : [];
  if (!nodes.length) throw err('it has no nodes, so nothing in it is drawn', 'mark-no-nodes', 'mark the model file itself (pixelriver model check reads it first)');
  const sceneIx = isInt(gltf.scene) ? gltf.scene : 0;
  const scene = Array.isArray(gltf.scenes) ? gltf.scenes[sceneIx] : null;
  if (!scene || !Array.isArray(scene.nodes) || !scene.nodes.length) throw err('it has no scene listing its root nodes, so a viewer draws nothing of it', 'mark-no-scene', 'export it again with its scene');
  if (scale !== null && !(Number.isFinite(scale) && scale > 0)) throw err('--scale is a factor above 0', 'mark-scale', 'e.g. --scale 0.26 (pixelriver model check prints it)');
  if (scale !== null && height !== null) throw err('--scale and --height both set the size: give one', 'mark-scale', '--height <metres> scales it to a standing height; --scale <k> by a factor');
  if (height !== null && !(Number.isFinite(height) && height > 0)) throw err('--height is a standing height in metres, above 0', 'mark-scale', 'e.g. --height 1.8');
  if (turn !== null && !QUARTER_TURNS.includes(turn)) throw err(`a turn is a quarter turn: ${QUARTER_TURNS.join(', ')} degrees, not ${String(turn).slice(0, 20)}`, 'mark-turn', `turn it by ${QUARTER_TURNS.join(', ')} degrees: the turn of the view that shows its front`);
  const fitting = height !== null || ground;
  const turnOff = turn !== null && turn !== 0;
  if ((scale !== null || fitting || turnOff) && Array.isArray(gltf.scenes) && gltf.scenes.length > 1) throw err(`${scale !== null ? '--scale' : height !== null ? '--height' : ground ? '--ground' : 'a turn'}: it has ${gltf.scenes.length} scenes, and a node can hang under one scale node only`, 'mark-scenes', 'export the model as one scene');
  const parent = parentsOf(nodes);
  // each cast follows Array.isArray of the same read, which also shows s (or a) is there
  const joints = new Set((gltf.skins ?? []).flatMap((s: unknown) => (Array.isArray(field(s, 'joints')) ? (field(s, 'joints') as unknown[]) : [])));
  const animated = new Set((gltf.animations ?? []).flatMap((a: unknown) => (Array.isArray(field(a, 'channels')) ? (field(a, 'channels') as unknown[]) : []).map((c) => field(field(c, 'target'), 'node'))).filter(Number.isInteger));
  const nameOf = (i: number) => (typeof nodes[i]?.name === 'string' && nodes[i].name ? nodes[i].name : `node ${i}`);
  // a node above the scene's roots moves a skin only when every joint of it hangs from the scene
  const skinOutside = () => {
    const reached = new Set<number>();
    const walk = (scene.nodes as unknown[]).filter((r): r is number => isInt(r)); // scene.nodes is a list: the scene check above
    while (walk.length && reached.size < 200000) {
      const i = walk.pop()!; // the loop condition proves it is not empty
      if (reached.has(i) || !nodes[i]) continue;
      reached.add(i);
      walk.push(...(Array.isArray(nodes[i].children) ? nodes[i].children.filter(isInt) : []));
    }
    const outside = [...joints].filter((j): j is number => isInt(j) && !reached.has(j));
    if (outside.length) throw err(`the joint${outside.length === 1 ? '' : 's'} ${outside.slice(0, 4).map((j) => `"${nameOf(j)}"`).join(', ')} of its skin ${outside.length === 1 ? 'does' : 'do'} not hang from its scene, so a node above the scene would not move the skin with it`, 'mark-skin-outside', 'export the armature inside the scene (Blender: the armature and the mesh in one scene), or fit it in the game with fitModel');
  };
  if (turnOff && !fitting) skinOutside();
  // the fit: a scale to the standing height and a lift to the ground, by one root node above the scene's roots
  let fit: { k: number; lift: number; height: number; lowest: number } | null = null;
  if (fitting) {
    const rig = rigOf(gltf, bin);
    if (rig.bounds === null) throw err('its height and lowest point cannot be read soundly (a mesh with no POSITION bounds, or a skin whose inverse bind matrices are compressed or unreadable), so nothing is fitted', 'mark-no-bounds', 'fit the file before it is compressed (pixelriver model optimize --meshopt comes after the fit), or export it again with its mesh');
    skinOutside();
    if (height !== null && !(rig.height > 0)) throw err(`it has no height to scale (its bounds are flat: ${rig.height} m)`, 'mark-no-bounds', 'scale it by a factor with --scale <k>, or fit it in the game');
    const k = height !== null ? height / rig.height : scale ?? 1;
    // a factor this far from 1 is a model in other units or a height read wrong more often than a fit: said, not written
    if (height !== null && (k < 0.01 || k > 100) && !force) throw err(`--height ${height} would scale it ${num(k)}x: it measures ${rig.height} m tall`, 'mark-fit-extreme', `check the height asked and the model's units (pixelriver model check ${name || '<file.glb>'} prints its height); --force writes ${num(k)}x all the same`);
    fit = { k, lift: ground ? -rig.bounds.min[1] * k : 0, height: rig.height, lowest: rig.bounds.min[1] };
  }
  const fitOff = fit !== null && (Math.abs(fit.k - 1) > 1e-6 || Math.abs(fit.lift) > 1e-6);
  const atOf = (i: number) => apply(worldOf(nodes, parent, i), [0, 0, 0]).map(r3);
  // the markers it has (glb-held's rule: never a mesh, joint or camera), every node of each kind
  const existing: Record<string, number[]> = { grip: [], muzzle: [], support: [] };
  nodes.forEach((nd, i) => {
    if (Number.isInteger(nd?.mesh) || joints.has(i) || Number.isInteger(nd?.camera)) return;
    const k = markerKind(nd?.name);
    if (k) existing[k].push(i);
  });
  const kind = heldKind(String(name).replace(/\.glb$/i, ''));
  const compressed = (Array.isArray(gltf.extensionsUsed) ? gltf.extensionsUsed : []).filter((e) => COMPRESSED.includes(e));
  // how it is held: a thing asked for its grip alone (a recipe's grip, not grip and muzzle) or named as a thing that does
  // not fire is held by a handle along its length; one asked for a muzzle, or named as a gun, by a grip across its bore;
  // else its shape says (heldInfo)
  const heldAlong = estimateMuzzle !== null ? !estimateMuzzle : kind ? !kind.muzzle : null;
  let info: ReturnType<typeof heldInfo> = null;
  if (!compressed.length) {
    try {
      info = heldInfo(gltf, bin, { long: heldAlong });
    } catch {
      info = null;
    }
  }
  // --scale again on a file this command already scaled multiplies (a retried fix line: 0.26 then 0.068 m): refused,
  // unless --force asks for the second factor on top
  if (scale !== null && !force) {
    // a node this command wrote only to lift the model to the ground or to turn it (no scale of its own) does not count
    const liftOnly = (nd: unknown) => {
      const m = markOf(nd);
      return m !== null && m.scale === undefined && (m.lift !== undefined || m.turn !== undefined);
    };
    const done = nodes.map((nd, i) => ({ nd, i })).filter(({ nd }) => (nd?.name === SCALE_NODE && !liftOnly(nd)) || Number.isFinite(markOf(nd)?.scale));
    if (done.length) {
      const was = done.map(({ nd }) => Number(markOf(nd)?.scale ?? nd.scale?.[0])).filter((v) => Number.isFinite(v) && v > 0);
      const total = was.reduce((a, b) => a * b, 1);
      const now = info?.length ?? null;
      throw err(
        `it was scaled ${was.length ? `${r3(total)}x ` : ''}by pixelriver model mark already (its "${SCALE_NODE}" root node${done.length > 1 ? `s: ${done.length}` : ''})${now !== null ? `: it is ${now} m long now, and --scale ${scale} would make it ${r3(now * scale)} m` : `: --scale ${scale} would multiply that`}`,
        'mark-scaled',
        'leave --scale off (pixelriver model check says whether its size in the hand is right now), or add --force to scale it again on top',
      );
    }
  }
  const plan: Array<{ kind: 'grip' | 'muzzle'; at: number[]; from: 'given' | 'estimate'; move: number | null }> = [];
  const kept: ReturnType<typeof markGlb>['kept'] = [];
  const skipped: ReturnType<typeof markGlb>['skipped'] = [];
  for (const k of ['grip', 'muzzle'] as const) {
    let at = k === 'grip' ? grip : muzzle;
    let from: 'given' | 'estimate' = 'given';
    if (!at && fromEstimate) {
      if (k === 'muzzle' && estimateMuzzle === false) {
        skipped.push({ kind: k, why: 'the grip alone was asked of the estimate' });
        continue;
      }
      if (k === 'muzzle' && estimateMuzzle === null && kind && !kind.muzzle) {
        skipped.push({ kind: k, why: `its name says a ${kind.kind}, which does not fire (--muzzle x,y,z writes one anyway)` });
        continue;
      }
      if (compressed.length) throw err(`its geometry is compressed (${compressed.join(', ')}), so its shape cannot be read for an estimate`, 'mark-compressed', 'mark the uncompressed file before compressing it, or give --grip x,y,z and --muzzle x,y,z');
      if (!info) throw err('its shape could not be read for an estimate (no unskinned mesh with 8 or more readable vertices)', 'mark-no-estimate', 'give --grip x,y,z and --muzzle x,y,z in the file\'s units');
      at = k === 'grip' ? info.estimate.grip : info.estimate.muzzle;
      from = 'estimate';
      if (!at) throw err('its grip could not be estimated (no vertices in the lower rear of its shape)', 'mark-no-estimate', 'give --grip x,y,z in the file\'s units');
    }
    if (!at) continue;
    const have = existing[k];
    if (!have.length) {
      plan.push({ kind: k, at, from, move: null });
      continue;
    }
    const listed = have.map((i) => `"${nameOf(i)}" at ${fmtPoint(atOf(i))}`).join(', ');
    if (!force) {
      if (from === 'estimate') {
        kept.push({ kind: k, node: nameOf(have[0]), at: atOf(have[0]) });
        continue;
      }
      throw err(`it already has a ${k} marker (${listed}): --${k} would overwrite it`, 'mark-exists', `--force moves it to the new point; leave --${k} off to keep it`);
    }
    if (have.length > 1) throw err(`it has ${have.length} ${k} markers (${listed}), so a moved one may not be the one the game reads`, 'mark-ambiguous', 'rename the extra ones in Blender (a name without grip, muzzle, bore, barrel end, support or fore), then mark it again');
    if (animated.has(have[0])) throw err(`its ${k} marker "${nameOf(have[0])}" is animated: a clip would move it back`, 'mark-animated', 'move it in Blender, in the clip');
    plan.push({ kind: k, at, from, move: have[0] });
  }
  // the factor written: --scale, or the one --height asks
  const k = fit && height !== null ? fit.k : scale;
  // a grip asked for (given or estimated) is held to the handle the shape has: none (its grip is not known), or a grip
  // marker off it (handleFindings)
  const gripAsked = grip !== null || fromEstimate;
  const base = { kept, skipped, scale: k !== null ? num(k) : null, kind: kind?.kind ?? null, length: info?.length ?? null, lengthAfter: info && k !== null ? r3(info.length * k) : info?.length ?? null, turn };
  if (!plan.length && scale === null && !fitOff && !turnOff) return { ...base, held: gripAsked ? handleFindings(info, name || 'model.glb') : [], bytes: null, written: [], parent: '', size: { before: bytes.length, after: null }, skinned: joints.size > 0, fit: fit ? { height: fit.height, lowest: fit.lowest, heightAfter: fit.height, lowestAfter: fit.lowest, lift: 0 } : null };

  // where new markers hang: under the scale node, else the scene's one root (gltf.scene and its child both find them),
  // else the scene itself
  // scene.nodes is a list: the check after the scene's read throws otherwise
  const roots = [...new Set((scene.nodes as unknown[]).filter((r: unknown): r is number => isInt(r) && nodes[r]))];
  const N = nodes.length;
  const W = scale !== null || fitOff || turnOff ? N : null;
  const lift = fit?.lift ?? 0;
  const single = roots.length === 1 && !joints.has(roots[0]) && !Number.isInteger(nodes[roots[0]]?.camera) && !markerKind(nodes[roots[0]]?.name) ? roots[0] : null;
  const anchor = W ?? single;
  const parentDesc = W !== null ? `the new "${SCALE_NODE}" scale node` : single !== null ? `its root node "${nameOf(single)}"` : 'the scene root';
  // a marker's local transform under a parent whose world (in the file's frame, before --scale) is P
  const up = unit(info?.estimate?.gripUp ?? [0, 1, 0]) ?? [0, 1, 0];
  const placed = (k: string, at: number[], P: number[]) => {
    const inv = mInv(P);
    if (!inv) throw err('a marker\'s parent node has a zero scale', 'mark-degenerate', 'fix the node\'s scale in Blender');
    const out: { translation: number[]; rotation?: number[] } = { translation: apply(inv, at).map(num) };
    if (k === 'grip') {
      const q = yTo(unit(applyDir(inv, up)) ?? [0, 1, 0]).map(num);
      if (!(q[0] === 0 && q[1] === 0 && q[2] === 0 && q[3] === 1)) out.rotation = q;
    }
    return out;
  };
  const anchorWorld = W !== null || anchor === null ? [...I4] : worldOf(nodes, parent, anchor);
  const fresh = plan.filter((p) => p.move === null);
  const freshIdx = fresh.map((_, j) => N + (W !== null ? 1 : 0) + j);
  const newNodes: Array<Record<string, unknown>> = [];
  // W is not null exactly when scale is not null (its definition above)
  if (W !== null) {
    // W is set when a factor or a lift is written (its definition above)
    const kk = num(k ?? 1);
    // a quarter turn about +Y as a quaternion (x, y, z, w): (0, sin θ/2, 0, cos θ/2)
    const half = ((turnOff ? (turn ?? 0) : 0) * Math.PI) / 360;
    const rotation = turnOff ? [0, num(Math.sin(half)), 0, num(Math.cos(half))] : null;
    newNodes.push({ name: SCALE_NODE, ...(lift ? { translation: [0, num(lift), 0] } : {}), ...(rotation ? { rotation } : {}), ...(kk !== 1 ? { scale: [kk, kk, kk] } : {}), children: [...roots, ...freshIdx], extras: { [MARK_EXTRAS]: { ...(kk !== 1 ? { scale: kk } : {}), ...(lift ? { lift: num(lift) } : {}), ...(turnOff ? { turn } : {}) } } });
  }
  fresh.forEach((p) => newNodes.push({ name: MARKER_NODE[p.kind], ...placed(p.kind, p.at, anchorWorld), extras: { [MARK_EXTRAS]: { marker: p.kind, from: p.from } } }));
  const moved = new Map<number, Record<string, unknown>>();
  for (const p of plan.filter((x): x is (typeof plan)[number] & { move: number } => x.move !== null)) {
    const old = nodes[p.move];
    const { matrix, translation: _t, rotation: _r, ...keep } = old;
    // a matrix node keeps its scale (its children's size) as `scale`
    if (Array.isArray(matrix) && matrix.length === 16) {
      const s = [0, 4, 8].map((o) => Math.hypot(matrix[o], matrix[o + 1], matrix[o + 2]));
      if (s.some((v) => Math.abs(v - 1) > 1e-6)) keep.scale = s.map(num);
    }
    // the parent's world without the node itself; its own scale never moves its origin, and only scales its +Y
    const P = worldOf(nodes, parent, parent.get(p.move) ?? null);
    // its other extras stay
    const extras = { ...(keep.extras && typeof keep.extras === 'object' ? keep.extras : {}) };
    extras[MARK_EXTRAS] = { marker: p.kind, from: p.from };
    moved.set(p.move, JSON.parse(JSON.stringify({ ...keep, ...placed(p.kind, p.at, P), extras })));
  }

  // the change on the parsed object (what the new JSON must parse to) and as text edits
  const want = structuredClone(gltf);
  const top = locateJson(parts.text);
  // the root is an object: it is the JSON chunk parseGlb read above, which refuses one that is not (glb.mts:89)
  const nodesLoc = top.p!.get('nodes');
  const scenesLoc = top.p!.get('scenes');
  const sceneLoc = scenesLoc?.items?.[sceneIx];
  const sceneNodes = sceneLoc?.p?.get('nodes');
  if (nodesLoc?.t !== 'a' || nodesLoc.items.length !== N || sceneNodes?.t !== 'a') throw err('internal: the JSON text and its parse disagree', 'mark-internal', 'report this file to PixelRiver');
  const edits: JsonEdit[] = [];
  const text = (o: unknown) => JSON.stringify(o);
  // want is a clone of gltf, whose nodes are a list (the nodes check near the top of markGlb, glb-mark.mts:222-223)
  (want.nodes as unknown[]).push(...JSON.parse(text(newNodes)));
  if (newNodes.length) edits.push(appendTo(nodesLoc, newNodes.map(text).join(',')));
  for (const [i, nd] of moved) {
    (want.nodes as unknown[])[i] = nd; // a list (glb-mark.mts:222-223)
    edits.push({ at: nodesLoc.items[i].s, end: nodesLoc.items[i].e, text: text(nd) });
  }
  if (W !== null) {
    // its scenes are a list and the scene an object with a nodes list (the scene check, glb-mark.mts:225-226)
    (want.scenes as Array<Record<string, unknown>>)[sceneIx].nodes = [W];
    edits.push({ at: sceneNodes.s, end: sceneNodes.e, text: `[${W}]` });
  } else if (freshIdx.length && anchor !== null) {
    // a list (glb-mark.mts:222-223); its anchor node is truthy (the roots filter), and the assignment below throws for
    // one that is not an object, as it always did
    const nd = (want.nodes as unknown[])[anchor] as Record<string, unknown>;
    nd.children = [...(Array.isArray(nd.children) ? nd.children : []), ...freshIdx];
    const loc = nodesLoc.items[anchor];
    const kids = loc.p?.get('children');
    if (kids && kids.t !== 'a') throw err(`node "${nameOf(anchor)}" has a children entry that is not a list`, 'mark-json', 'export it again');
    // loc is the node nd is, an object (an array node throws on this p.size, as it always did)
    edits.push(kids ? appendTo(kids, freshIdx.join(',')) : { at: loc.e - 1, end: loc.e - 1, text: `${loc.p!.size ? ',' : ''}"children":[${freshIdx.join(',')}]` });
  } else if (freshIdx.length) {
    // a list of scenes, the scene an object with a nodes list (the scene check, glb-mark.mts:225-226)
    ((want.scenes as Array<Record<string, unknown>>)[sceneIx].nodes as unknown[]).push(...freshIdx);
    edits.push(appendTo(sceneNodes, freshIdx.join(',')));
  }
  const newText = applyEdits(parts.text, edits);
  if (!isDeepStrictEqual(JSON.parse(newText), want)) throw err('internal: the edited JSON does not match the change it was meant to make (nothing written)', 'mark-internal', 'report this file to PixelRiver');
  const out = joinGlb(newText, parts.rest, parts.tail);

  // read it back as pixelriver model check does: each marker where it was asked for, reachable from the scene, +Y up the handle
  const back = parseGlb(out);
  if (!back.bin.equals(parseGlb(bytes).bin)) throw err('internal: the binary chunk changed (nothing written)', 'mark-internal', 'report this file to PixelRiver');
  // a list: the JSON just written, which the isDeepStrictEqual check above found equal to want (the file's nodes, a list
  // by the check near the top, plus the new ones); its items are not checked
  const bn = back.gltf.nodes as unknown[];
  const bp = parentsOf(bn);
  const reach = new Set<number>();
  const stack = [...back.gltf.scenes[sceneIx].nodes];
  while (stack.length && reach.size < 200000) {
    const i = stack.pop();
    if (reach.has(i) || !bn[i]) continue;
    reach.add(i);
    stack.push(...(Array.isArray(field(bn[i], 'children')) ? (field(bn[i], 'children') as unknown[]) : []));
  }
  const k0 = W !== null ? num(k ?? 1) : 1;
  const l0 = W !== null ? num(lift) : 0;
  const t0 = turnOff ? (turn ?? 0) : 0;
  // where a point of the file lands under the new root node: scaled, turned, then lifted (glTF's T * R * S)
  const landed = (p: readonly number[]) => turnY(p.map((v) => v * k0), t0).map((v, c) => v + (c === 1 ? l0 : 0));
  const upLanded = turnY(up, t0);
  const written: ReturnType<typeof markGlb>['written'] = [];
  const index = new Map<string, number>(fresh.map((p, j): [string, number] => [p.kind, freshIdx[j]]));
  for (const p of plan) {
    // a plan entry with no node to move is one of fresh, whose kinds index maps (one entry per kind)
    const i = p.move ?? index.get(p.kind)!;
    const Wm = worldOf(bn, bp, i);
    const got = apply(Wm, [0, 0, 0]);
    const wantAt = landed(p.at);
    const off = Math.hypot(...got.map((v, c) => v - wantAt[c]));
    const gotUp = unit([Wm[4], Wm[5], Wm[6]]);
    if (!reach.has(i) || off > 1e-6 * Math.max(1, len3(wantAt)) || (p.kind === 'grip' && (!gotUp || Math.hypot(...gotUp.map((v, c) => v - upLanded[c])) > 1e-4))) {
      throw err(`internal: the ${p.kind} marker did not read back where it was put (nothing written)`, 'mark-internal', 'report this file to PixelRiver');
    }
    // bn[i] is there: reach holds only nodes that are (the walk above), and an unreached one threw on the line above
    written.push({ kind: p.kind, node: typeof field(bn[i], 'name') === 'string' ? (field(bn[i], 'name') as string) : `node ${i}`, index: i, at: p.at.map(num), ...(p.kind === 'grip' ? { up: up.map((v) => r3(v)) } : {}), from: p.from, moved: p.move !== null });
  }
  // and as pixelriver model check reads a held model (a file it reads no shape from gets no held checks there either)
  let check: ReturnType<typeof heldInfo> = null;
  try {
    check = info ? heldInfo(back.gltf, back.bin, { long: heldAlong }) : null;
  } catch {
    check = null;
  }
  for (const p of check ? plan : []) {
    // the loop runs over plan only when check is set (the line above)
    const m = check!.markers?.[p.kind];
    const wantAt = landed(p.at);
    if (!m || Math.hypot(...m.at.map((v, c) => v - wantAt[c])) > 2e-3 * Math.max(1, len3(wantAt))) throw err(`internal: pixelriver model check would not read the ${p.kind} marker where it was put (nothing written)`, 'mark-internal', 'report this file to PixelRiver');
  }
  // and the fit as pixelriver model check measures it: the standing height asked for, the lowest point on the ground
  let fitDone: ReturnType<typeof markGlb>['fit'] = null;
  if (fit) {
    const after = rigOf(back.gltf, back.bin);
    const want = { height: height ?? fit.height * (k ?? 1), lowest: ground ? 0 : fit.lowest * (k ?? 1) };
    if (after.bounds === null || Math.abs(after.height - want.height) > 1e-3 * Math.max(1, want.height) || Math.abs(after.bounds.min[1] - want.lowest) > 1e-3 * Math.max(1, want.height)) {
      throw err('internal: the model did not measure back at the height and ground asked for (nothing written)', 'mark-internal', 'report this file to PixelRiver');
    }
    fitDone = { height: fit.height, lowest: fit.lowest, heightAfter: after.height, lowestAfter: after.bounds.min[1], lift: num(lift) };
  }
  return { ...base, held: gripAsked ? handleFindings(check, name || 'model.glb') : [], bytes: out, written, parent: parentDesc, size: { before: bytes.length, after: out.length }, fit: fitDone, skinned: joints.size > 0 };
}
