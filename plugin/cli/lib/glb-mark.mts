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
import { parseGlb } from './glb.mts';
import { heldInfo, heldKind, markerKind } from './glb-held.mts';
import { I4, apply, applyDir, mInv, parentsOf, worldOf } from './glb-math.mts';

const err = (message: string, code: string, fix?: string) => new CliError(message, 1, { error: { code, fix } });

/** The node names markers get (three-hold's addMarkers names them so; markerKind reads them). */
export const MARKER_NODE = Object.freeze({ grip: 'grip', muzzle: 'muzzle' });
/** The node --scale puts above the model's roots (a name no marker rule matches). */
export const SCALE_NODE = 'real-size';
/** The extras key on a node this command wrote: { marker, from } on a marker, { scale } on the scale node. */
export const MARK_EXTRAS = 'modelMark';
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
 * a blade). New markers hang from the scene's one root node (so both gltf.scene and its child find them), else from
 * the scene itself.
 *   `name`: the file's name (its kind: pistol, torch…)
 *   `bytes` null: nothing to write (every marker asked for is there and no --scale)
 */
export function markGlb(bytes: Buffer, { name = '', grip = null, muzzle = null, fromEstimate = false, force = false, scale = null }: { name?: string; grip?: number[] | null; muzzle?: number[] | null; fromEstimate?: boolean; force?: boolean; scale?: number | null } = {}): {
  bytes: Buffer | null; written: Array<{ kind: string; node: string; index: number; at: number[]; up?: number[]; from: 'given' | 'estimate'; moved: boolean }>;
  kept: Array<{ kind: string; node: string; at: number[] }>; skipped: Array<{ kind: string; why: string }>; scale: number | null;
  parent: string; length: number | null; lengthAfter: number | null; size: { before: number; after: number | null }; kind: string | null;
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
  if (scale !== null && Array.isArray(gltf.scenes) && gltf.scenes.length > 1) throw err(`--scale: it has ${gltf.scenes.length} scenes, and a node can hang under one scale node only`, 'mark-scenes', 'export the held model as one scene');
  const parent = parentsOf(nodes);
  // each cast follows Array.isArray of the same read, which also shows s (or a) is there
  const joints = new Set((gltf.skins ?? []).flatMap((s: unknown) => (Array.isArray(field(s, 'joints')) ? (field(s, 'joints') as unknown[]) : [])));
  const animated = new Set((gltf.animations ?? []).flatMap((a: unknown) => (Array.isArray(field(a, 'channels')) ? (field(a, 'channels') as unknown[]) : []).map((c) => field(field(c, 'target'), 'node'))).filter(Number.isInteger));
  const nameOf = (i: number) => (typeof nodes[i]?.name === 'string' && nodes[i].name ? nodes[i].name : `node ${i}`);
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
  let info: ReturnType<typeof heldInfo> = null;
  if (!compressed.length) {
    try {
      info = heldInfo(gltf, bin);
    } catch {
      info = null;
    }
  }
  // --scale again on a file this command already scaled multiplies (a retried fix line: 0.26 then 0.068 m): refused,
  // unless --force asks for the second factor on top
  if (scale !== null && !force) {
    const done = nodes.map((nd, i) => ({ nd, i })).filter(({ nd }) => nd?.name === SCALE_NODE || Number.isFinite(markOf(nd)?.scale));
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
      if (k === 'muzzle' && kind && !kind.muzzle) {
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
  const base = { kept, skipped, scale, kind: kind?.kind ?? null, length: info?.length ?? null, lengthAfter: info && scale !== null ? r3(info.length * scale) : info?.length ?? null };
  if (!plan.length && scale === null) return { ...base, bytes: null, written: [], parent: '', size: { before: bytes.length, after: null } };

  // where new markers hang: under the scale node, else the scene's one root (gltf.scene and its child both find them),
  // else the scene itself
  // scene.nodes is a list: the check after the scene's read throws otherwise
  const roots = [...new Set((scene.nodes as unknown[]).filter((r: unknown): r is number => isInt(r) && nodes[r]))];
  const N = nodes.length;
  const W = scale !== null ? N : null;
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
  if (W !== null) newNodes.push({ name: SCALE_NODE, scale: [num(scale!), num(scale!), num(scale!)], children: [...roots, ...freshIdx], extras: { [MARK_EXTRAS]: { scale: num(scale!) } } });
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
  const k0 = scale ?? 1;
  const written: ReturnType<typeof markGlb>['written'] = [];
  const index = new Map<string, number>(fresh.map((p, j): [string, number] => [p.kind, freshIdx[j]]));
  for (const p of plan) {
    // a plan entry with no node to move is one of fresh, whose kinds index maps (one entry per kind)
    const i = p.move ?? index.get(p.kind)!;
    const Wm = worldOf(bn, bp, i);
    const got = apply(Wm, [0, 0, 0]);
    const wantAt = p.at.map((v) => v * k0);
    const off = Math.hypot(...got.map((v, c) => v - wantAt[c]));
    const gotUp = unit([Wm[4], Wm[5], Wm[6]]);
    if (!reach.has(i) || off > 1e-6 * Math.max(1, len3(wantAt)) || (p.kind === 'grip' && (!gotUp || Math.hypot(...gotUp.map((v, c) => v - up[c])) > 1e-4))) {
      throw err(`internal: the ${p.kind} marker did not read back where it was put (nothing written)`, 'mark-internal', 'report this file to PixelRiver');
    }
    // bn[i] is there: reach holds only nodes that are (the walk above), and an unreached one threw on the line above
    written.push({ kind: p.kind, node: typeof field(bn[i], 'name') === 'string' ? (field(bn[i], 'name') as string) : `node ${i}`, index: i, at: p.at.map(num), ...(p.kind === 'grip' ? { up: up.map((v) => r3(v)) } : {}), from: p.from, moved: p.move !== null });
  }
  // and as pixelriver model check reads a held model (a file it reads no shape from gets no held checks there either)
  let check: ReturnType<typeof heldInfo> = null;
  try {
    check = info ? heldInfo(back.gltf, back.bin) : null;
  } catch {
    check = null;
  }
  for (const p of check ? plan : []) {
    // the loop runs over plan only when check is set (the line above)
    const m = check!.markers?.[p.kind];
    const wantAt = p.at.map((v) => v * k0);
    if (!m || Math.hypot(...m.at.map((v, c) => v - wantAt[c])) > 2e-3 * Math.max(1, len3(wantAt))) throw err(`internal: pixelriver model check would not read the ${p.kind} marker where it was put (nothing written)`, 'mark-internal', 'report this file to PixelRiver');
  }
  return { ...base, bytes: out, written, parent: parentDesc, size: { before: bytes.length, after: out.length } };
}
