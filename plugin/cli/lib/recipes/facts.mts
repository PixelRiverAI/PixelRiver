// The measured facts of a file a step made, as a receipt keeps them beside its hash: what kind of file it is and what
// can be read of it cheaply in Node, by code that exists (picture-info.mts pictureInfo, png.mts decodePng, gif.mts decodeGif,
// glb.mts parseGlb / describeGlb / rigOf, and a WAV's header chunks). What could not be measured is recorded with its
// reason (`unmeasured`) beside the facts that were read, never hidden and never thrown: a receipt is written for a
// file whatever its bytes are. The kind comes from the file's extension; `format` is a fact only when the file's bytes
// confirm it (a picture's header, a .glb's container, a .gltf's or a .json's JSON, an audio signature, Blender's file
// header): a file whose
// bytes do not read has no format, only `unmeasured`, so it meets no need or promise of a format.
// Later stages add facts a recipe needs (a pixel grid, a palette, a frame layout) through check steps.
import { closeSync, fstatSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import path from 'node:path';
import { constants as zlibConstants, zstdDecompressSync } from 'node:zlib';
import { decodeGif } from '../gif.mts';
import { describeGlb, parseGlb, rigOf, slotSizes } from '../glb.mts';
import { errorCode, errorMessage, isInt, isRecord } from '../guards.mts';
import { pictureInfo } from '../picture-info.mts';
import type { PictureFormat } from '../picture-info.mts';
import { decodePng } from '../png.mts';
import { readFrameData } from '../sprite-frames.mts';

/** The kinds of file facts know, and what a step type's input or output may name (with `any`). */
export const FACT_KINDS = Object.freeze(['image', 'mesh', 'audio', 'data', 'file'] as const);
export type FactKind = (typeof FACT_KINDS)[number];

/** Why some facts of a file were not read; absent when every fact of its kind was. */
type Unmeasured = { unmeasured?: string };
export type ImageFacts = { kind: 'image'; format?: PictureFormat | 'svg'; width?: number; height?: number; alpha?: 'none' | 'binary' | 'soft'; colours?: number; frames?: number } & Unmeasured;
export type MeshFormat = 'glb' | 'gltf' | 'fbx' | 'obj';
export type MeshFacts = { kind: 'mesh'; format?: MeshFormat; faces?: number; vertices?: number; materials?: number; maxTexture?: number; rigged?: boolean; joints?: number; clips?: string[]; clipCount?: number } & Unmeasured;
export type AudioFormat = 'wav' | 'mp3' | 'ogg' | 'flac' | 'm4a' | 'aac';
export type AudioFacts = { kind: 'audio'; format?: AudioFormat; seconds?: number; sampleRate?: number; channels?: number } & Unmeasured;
/** A data file's facts: its format, and for frame data (what sprite frames writes) the frame count and the frame size. */
export type DataFacts = { kind: 'data'; format?: 'json'; frames?: number; frameSize?: string } & Unmeasured;
/** Any other file's facts: for a `.blend`, `format: 'blend'` when its first bytes are Blender's file header. */
export type FileFacts = { kind: 'file'; format?: 'blend' } & Unmeasured;
export type Facts = ImageFacts | MeshFacts | AudioFacts | DataFacts | FileFacts;

/** What a fact's value is: a number, `true` or `false`, a size as `<width>x<height>`, or one of a list of words. */
export type FactField = 'number' | 'boolean' | 'size' | readonly string[];
/**
 * The facts of each kind a step type's `needs` and `promises` (and a recipe's agent outputs) may name, with the value
 * each takes: the facts measureFacts reads, but for a mesh's clip names (a list, not a value), and an image's `size`,
 * which is read from its width and height (factOf).
 */
export const FACT_FIELDS: Readonly<Record<FactKind, Readonly<Record<string, FactField>>>> = Object.freeze({
  image: { format: ['png', 'jpeg', 'webp', 'gif', 'svg'], width: 'number', height: 'number', size: 'size', alpha: ['none', 'binary', 'soft'], colours: 'number', frames: 'number' },
  mesh: { format: ['glb', 'gltf', 'fbx', 'obj'], faces: 'number', vertices: 'number', materials: 'number', maxTexture: 'number', rigged: 'boolean', joints: 'number', clipCount: 'number' },
  audio: { format: ['wav', 'mp3', 'ogg', 'flac', 'm4a', 'aac'], seconds: 'number', sampleRate: 'number', channels: 'number' },
  data: { format: ['json'], frames: 'number', frameSize: 'size' },
  file: { format: ['blend'] },
});

/**
 * One fact of a file as measured: its own value, or an image's `size` (`<width>x<height>`) from its width and height;
 * undefined when it was not measured.
 */
export function factOf(facts: Readonly<Record<string, unknown>>, fact: string): unknown {
  if (fact === 'size' && facts.kind === 'image' && facts.size === undefined) {
    return typeof facts.width === 'number' && typeof facts.height === 'number' ? `${facts.width}x${facts.height}` : undefined;
  }
  return facts[fact];
}

/** A PNG with at most this many pixels is decoded for its alpha and colours (and a GIF for its frames). */
export const DECODE_MAX_PIXELS = 4_000_000;
/** A picture or mesh larger than this is not read into memory for its facts. */
const MAX_READ_BYTES = 512 * 1024 * 1024;
/** A mesh with more nodes than this is not walked for its rig (the walk grows with the square of a joint chain). */
export const MAX_RIG_NODES = 4096;
/** Most clip names kept, and their longest length (characters); `clipCount` keeps the true count. */
export const MAX_CLIPS = 64;
export const MAX_CLIP_CHARS = 120;
/** Most chunk headers of a WAV read before its `data` chunk. */
const MAX_WAV_CHUNKS = 64;
/** How far into an SVG the `<svg` element is looked for. */
const SVG_HEAD_BYTES = 16 * 1024;

const IMAGE_EXT: Readonly<Record<string, PictureFormat | 'svg'>> = Object.freeze({ '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.webp': 'webp', '.gif': 'gif', '.svg': 'svg' });
const MESH_EXT: Readonly<Record<string, MeshFormat>> = Object.freeze({ '.glb': 'glb', '.gltf': 'gltf', '.fbx': 'fbx', '.obj': 'obj' });
const AUDIO_EXT: Readonly<Record<string, AudioFormat>> = Object.freeze({ '.wav': 'wav', '.mp3': 'mp3', '.ogg': 'ogg', '.oga': 'ogg', '.opus': 'ogg', '.flac': 'flac', '.m4a': 'm4a', '.aac': 'aac' });

/** The kind of file a path names, by its extension. */
export function factKindOf(file: string): FactKind {
  const ext = path.extname(file).toLowerCase();
  if (Object.hasOwn(IMAGE_EXT, ext)) return 'image';
  if (Object.hasOwn(MESH_EXT, ext)) return 'mesh';
  if (Object.hasOwn(AUDIO_EXT, ext)) return 'audio';
  if (ext === '.json') return 'data';
  return 'file';
}

/**
 * Every extension the facts read, with the format it names: the one table the checker (a part's suffix) and the ship path
 * rule (a file's path) both read. A format's usual extension comes first.
 */
const FORMAT_OF_EXT: Readonly<Record<string, string>> = Object.freeze({ ...IMAGE_EXT, ...MESH_EXT, ...AUDIO_EXT, '.json': 'json' });

/** The format a path's extension names (`.jpg`: jpeg, `.json`: json), or null for an extension no format has. */
export function formatOfFile(file: string): string | null {
  const ext = path.extname(file).toLowerCase();
  return Object.hasOwn(FORMAT_OF_EXT, ext) ? FORMAT_OF_EXT[ext] : null;
}

/** The extensions a file of `format` may end in, its usual one first (jpeg: `.jpg`, `.jpeg`), or null for a format no extension names. */
export function extensionsOf(format: string): readonly string[] | null {
  const exts = Object.keys(FORMAT_OF_EXT).filter((e) => FORMAT_OF_EXT[e] === format);
  return exts.length ? exts : null;
}

/** An error's message as text. */
const messageOf = (err: unknown) => {
  const m = errorMessage(err);
  return typeof m === 'string' ? m : String(err);
};
/** Why a read failed, in a few words: the system's code, else the message. */
const why = (err: unknown) => {
  const code = errorCode(err);
  return typeof code === 'string' ? code : messageOf(err);
};

/** The whole file, or why it was not read. */
function readWhole(file: string): { bytes: Buffer } | { problem: string } {
  try {
    const size = statSync(file).size;
    if (size > MAX_READ_BYTES) return { problem: `the file is ${size} bytes, more than the ${MAX_READ_BYTES} read for its facts` };
    return { bytes: readFileSync(file) };
  } catch (err) {
    return { problem: `the file could not be read (${why(err)})` };
  }
}

/** The file's JSON, or why it is none. */
function jsonOf(file: string): { value: unknown } | { problem: string } {
  const read = readWhole(file);
  if ('problem' in read) return read;
  try {
    return { value: JSON.parse(read.bytes.toString('utf8')) };
  } catch {
    return { problem: 'the file is not JSON' };
  }
}

/** Up to `max` bytes from the file's start, or why they were not read. */
function readHead(file: string, max: number): { bytes: Buffer; size: number } | { problem: string } {
  let fd: number | null = null;
  try {
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size;
    const buf = Buffer.alloc(Math.min(max, size));
    const n = readSync(fd, buf, 0, buf.length, 0);
    return { bytes: buf.subarray(0, n), size };
  } catch (err) {
    return { problem: `the file could not be read (${why(err)})` };
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** `none` when every pixel is opaque, `binary` when alpha is 0 or 255 only, `soft` when some is in between; and the distinct visible (alpha above 0) RGB colours. */
function alphaAndColours(data: Uint8Array, pixels: number): { alpha: 'none' | 'binary' | 'soft'; colours: number } {
  const colours = new Set<number>();
  let clear = false;
  let soft = false;
  for (let i = 0, o = 0; i < pixels; i++, o += 4) {
    const a = data[o + 3];
    if (a === 0) {
      clear = true;
      continue;
    }
    if (a < 255) soft = true;
    colours.add((data[o] << 16) | (data[o + 1] << 8) | data[o + 2]);
  }
  return { alpha: soft ? 'soft' : clear ? 'binary' : 'none', colours: colours.size };
}

function imageFacts(file: string, byExt: PictureFormat | 'svg'): ImageFacts {
  if (byExt === 'svg') {
    const head = readHead(file, SVG_HEAD_BYTES);
    if ('problem' in head) return { kind: 'image', unmeasured: head.problem };
    return /<svg[\s>]/i.test(head.bytes.toString('utf8')) ? { kind: 'image', format: 'svg' } : { kind: 'image', unmeasured: `no <svg> element in its first ${SVG_HEAD_BYTES / 1024} KiB` };
  }
  const read = readWhole(file);
  if ('problem' in read) return { kind: 'image', unmeasured: read.problem };
  const info = pictureInfo(read.bytes);
  if (!info) return { kind: 'image', unmeasured: `the bytes are no ${byExt} picture (nor a PNG, JPEG, WebP or GIF)` };
  const facts: ImageFacts = { kind: 'image', format: info.format };
  if (!info.width || !info.height) return { ...facts, unmeasured: 'its header holds no size' };
  facts.width = info.width;
  facts.height = info.height;
  const pixels = info.width * info.height;
  if (info.format !== 'png' && info.format !== 'gif') return facts;
  if (pixels > DECODE_MAX_PIXELS) return { ...facts, unmeasured: `${info.width}x${info.height} is more than the ${DECODE_MAX_PIXELS / 1e6} million pixels decoded for ${info.format === 'png' ? 'alpha and colours' : 'frames'}` };
  try {
    if (info.format === 'gif') return { ...facts, frames: decodeGif(read.bytes).frames.length };
    const png = decodePng(read.bytes);
    return { ...facts, ...alphaAndColours(png.data, png.width * png.height) };
  } catch (err) {
    return { ...facts, unmeasured: `the ${info.format === 'png' ? 'PNG' : 'GIF'} did not decode (${messageOf(err)})` };
  }
}

/** A count read from a file: a whole number of at least 0, else null. */
const countOf = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null);

/**
 * What in a glTF's meshes is not of the type describeGlb counts with (a mesh, a primitive, its POSITION and index
 * accessors' `count`, its `mode`), or null. Checked on the raw JSON first: the counting arithmetic would turn `true`,
 * `null`, `"3"` or `[3]` into a number.
 */
function geometryProblem(gltf: Record<string, unknown>): string | null {
  const { meshes, accessors } = gltf;
  if (meshes === undefined) return null;
  if (!Array.isArray(meshes)) return 'its meshes';
  const accessor = (i: unknown) => (isInt(i) && Array.isArray(accessors) ? accessors[i] : undefined);
  for (const mesh of meshes) {
    if (!isRecord(mesh)) return 'a mesh';
    if (mesh.primitives === undefined) continue;
    if (!Array.isArray(mesh.primitives)) return 'a mesh\'s primitives';
    for (const prim of mesh.primitives) {
      if (!isRecord(prim)) return 'a primitive';
      const position = isRecord(prim.attributes) ? prim.attributes.POSITION : undefined;
      if (position === undefined) continue;
      if (!isInt(position)) return 'a POSITION accessor index';
      const pos = accessor(position);
      if (pos === undefined) continue; // no such accessor: describeGlb counts nothing for it
      if (!isRecord(pos) || countOf(pos.count) === null) return 'a POSITION accessor\'s count';
      if (prim.mode !== undefined && !isInt(prim.mode)) return 'a primitive\'s mode';
      if (prim.indices === undefined || prim.indices === null) continue;
      const ix = accessor(prim.indices);
      if (!isRecord(ix) || countOf(ix.count) === null) return 'an index accessor\'s count';
    }
  }
  return null;
}

function meshFacts(file: string, format: MeshFormat): MeshFacts {
  if (format === 'gltf') {
    const json = jsonOf(file);
    if ('problem' in json) return { kind: 'mesh', unmeasured: json.problem };
    return isRecord(json.value) && isRecord(json.value.asset) ? { kind: 'mesh', format, unmeasured: 'only a .glb mesh is read for its counts' } : { kind: 'mesh', unmeasured: 'its JSON holds no glTF asset' };
  }
  if (format !== 'glb') return { kind: 'mesh', unmeasured: `a .${format} file is not read: only a .glb or .gltf mesh is` };
  const read = readWhole(file);
  if ('problem' in read) return { kind: 'mesh', unmeasured: read.problem };
  let parsed;
  try {
    parsed = parseGlb(read.bytes);
  } catch (err) {
    return { kind: 'mesh', unmeasured: `the file did not read as a .glb (${messageOf(err)})` };
  }
  let desc;
  try {
    desc = describeGlb(read.bytes);
  } catch (err) {
    return { kind: 'mesh', format, unmeasured: `its contents did not read (${messageOf(err)})` };
  }
  const facts: MeshFacts = { kind: 'mesh', format };
  const missed: string[] = [];
  // a fact read from the file's JSON is kept only when it is a count: a malformed file is not recorded as a number
  const sizes: unknown[] = Object.values(slotSizes(desc));
  const geometry = geometryProblem(parsed.gltf);
  if (geometry) missed.push(`faces and vertices (${geometry} is not a count)`);
  type Count = ['faces' | 'vertices' | 'materials' | 'maxTexture', unknown];
  const geometryCounts: Count[] = geometry ? [] : [['faces', desc.triangles], ['vertices', desc.vertices]];
  const counts: Count[] = [
    ...geometryCounts,
    ['materials', desc.materials.length],
    ['maxTexture', sizes.reduce((max: number | null, v) => (max === null || countOf(v) === null ? null : Math.max(max, Number(v))), 0)],
  ];
  for (const [name, v] of counts) {
    const n = countOf(v);
    if (n === null) missed.push(name);
    else facts[name] = n;
  }
  const nodes = parsed.gltf.nodes;
  if (Array.isArray(nodes) && nodes.length > MAX_RIG_NODES) missed.push(`the rig (${nodes.length} nodes, more than the ${MAX_RIG_NODES} walked)`);
  else {
    try {
      const rig = rigOf(parsed.gltf, parsed.bin);
      const joints = countOf(rig.joints);
      const names = rig.animations.map((a) => a.name).filter((n): n is string => typeof n === 'string');
      facts.rigged = rig.skins.length > 0;
      if (joints === null) missed.push('joints');
      else facts.joints = joints;
      facts.clips = names.slice(0, MAX_CLIPS).map((n) => (n.length > MAX_CLIP_CHARS ? `${n.slice(0, MAX_CLIP_CHARS)}…` : n));
      facts.clipCount = rig.animations.length;
    } catch (err) {
      missed.push(`the rig (${messageOf(err)})`);
    }
  }
  return missed.length ? { ...facts, unmeasured: `not read: ${missed.join(', ')}` } : facts;
}

/** The audio format the first bytes show, or null. */
function audioSignature(b: Buffer): AudioFormat | null {
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE') return 'wav';
  if (b.length >= 4 && b.toString('latin1', 0, 4) === 'OggS') return 'ogg';
  if (b.length >= 4 && b.toString('latin1', 0, 4) === 'fLaC') return 'flac';
  if (b.length >= 8 && b.toString('latin1', 4, 8) === 'ftyp') return 'm4a';
  if (b.length >= 3 && b.toString('latin1', 0, 3) === 'ID3') return 'mp3';
  // a frame sync: MPEG audio layer 1-3 (mp3) or ADTS (aac, layer bits 00)
  if (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return (b[1] & 0x06) === 0 ? 'aac' : 'mp3';
  return null;
}

/**
 * A WAV's sample rate and channels, and its length in seconds, from its `fmt ` and `data` chunk headers (no sample is
 * read; at most MAX_WAV_CHUNKS chunk headers, one read each). A `data` size of 0 or 0xFFFFFFFF (a header written before
 * the length was known) gives no length.
 */
function wavHeader(file: string): { sampleRate?: number; channels?: number; seconds?: number; problem?: string } {
  let fd: number | null = null;
  try {
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size;
    const head = Buffer.alloc(24);
    let at = 12;
    let fmt: { channels: number; rate: number; byteRate: number } | null = null;
    for (let chunk = 0; chunk < MAX_WAV_CHUNKS && at + 8 <= size; chunk++) {
      const got = readSync(fd, head, 0, 24, at);
      if (got < 8) break;
      const id = head.toString('latin1', 0, 4);
      const len = head.readUInt32LE(4);
      if (id === 'fmt ') {
        if (got < 24) return { problem: 'its fmt chunk is cut short' };
        fmt = { channels: head.readUInt16LE(10), rate: head.readUInt32LE(12), byteRate: head.readUInt32LE(16) };
      } else if (id === 'data') {
        if (!fmt) return { problem: 'its data chunk comes before its fmt chunk' };
        if (!fmt.rate || !fmt.byteRate || !fmt.channels) return { problem: 'its fmt chunk names no sample rate or channels' };
        const known = { sampleRate: fmt.rate, channels: fmt.channels };
        if (len === 0 || len === 0xffffffff) return { ...known, problem: 'its data chunk names no length (a streamed header)' };
        const dataBytes = Math.min(len, size - at - 8);
        return { ...known, seconds: Math.round((dataBytes / fmt.byteRate) * 1000) / 1000 };
      }
      at += 8 + len + (len & 1);
    }
    return { problem: at + 8 <= size ? `no data chunk among its first ${MAX_WAV_CHUNKS} chunks` : 'it has no data chunk' };
  } catch (err) {
    return { problem: `the file could not be read (${why(err)})` };
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

function audioFacts(file: string, byExt: AudioFormat): AudioFacts {
  const head = readHead(file, 16);
  if ('problem' in head) return { kind: 'audio', unmeasured: head.problem };
  const signed = audioSignature(head.bytes);
  if (signed === null) return { kind: 'audio', unmeasured: `the bytes are not a ${byExt} file` };
  if (signed !== 'wav') return { kind: 'audio', format: signed };
  const { problem, ...wav } = wavHeader(file);
  return { kind: 'audio', format: 'wav', ...wav, ...(problem ? { unmeasured: problem } : {}) };
}

/** How far into a `.blend` its header is looked for: a Zstandard frame's header and its first block (at most 128 KiB). */
const BLEND_HEAD_BYTES = 128 * 1024 + 32;
/** Blender's file header: BLENDER, then the pointer size (_ or -) or, from Blender 5, the header's own size in digits. */
const BLEND_MAGIC_RE = /^BLENDER[-_0-9]/;

/**
 * The first bytes of a Zstandard frame's content (Blender's "Compress" writes one): its first block, decompressed by
 * Node's own zlib when it is a compressed block, read as it is when raw; null when the bytes are no frame or the block
 * does not read (a dictionary, a block cut short).
 */
function zstdStart(b: Buffer): Buffer | null {
  if (b.length < 6 || b.readUInt32LE(0) !== 0xfd2fb528) return null;
  const fhd = b[4];
  const single = (fhd >> 5) & 1;
  const fcs = fhd >> 6;
  const at = 5 + (single ? 0 : 1) + [0, 1, 2, 4][fhd & 3] + (fcs === 0 ? single : [1, 2, 4, 8][fcs]);
  if (b.length < at + 3) return null;
  const block = b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
  const type = (block >> 1) & 3;
  const size = block >>> 3;
  if (type === 0) return b.subarray(at + 3, at + 3 + size);
  if (type !== 2 || b.length < at + 3 + size) return null;
  try {
    return zstdDecompressSync(b.subarray(0, at + 3 + size), { finishFlush: zlibConstants.ZSTD_e_flush });
  } catch {
    return null;
  }
}

/** A `.blend`: Blender's file, held to its header (also inside a Zstandard frame); any other bytes are unmeasured. */
function blendFacts(file: string): FileFacts {
  const head = readHead(file, BLEND_HEAD_BYTES);
  if ('problem' in head) return { kind: 'file', unmeasured: head.problem };
  if (BLEND_MAGIC_RE.test(head.bytes.toString('latin1', 0, 8))) return { kind: 'file', format: 'blend' };
  const inner = zstdStart(head.bytes);
  if (inner !== null && BLEND_MAGIC_RE.test(inner.toString('latin1', 0, 8))) return { kind: 'file', format: 'blend' };
  const gzip = head.bytes.length >= 2 && head.bytes[0] === 0x1f && head.bytes[1] === 0x8b;
  const compressed = gzip || (head.bytes.length >= 4 && head.bytes.readUInt32LE(0) === 0xfd2fb528);
  return { kind: 'file', unmeasured: compressed ? 'it is compressed in a way that is not read here, so it is not held to Blender\'s file header: save it in Blender without "Compress"' : 'its first bytes are not Blender\'s file header (BLENDER)' };
}

/**
 * The facts of a file: an image (`format`, `width`, `height`; a PNG of at most DECODE_MAX_PIXELS adds `alpha` and
 * `colours`, a GIF `frames`), a mesh (`format`; a `.glb` adds `faces`, `vertices`, `materials`, `maxTexture`, `rigged`,
 * `joints`, `clips` (at most MAX_CLIPS names) and `clipCount`), audio (`format`; a WAV adds `seconds`, `sampleRate`,
 * `channels`), a `.json` data file (frame data, as sprite frames writes it, adds `frames` and `frameSize`), or any other
 * file (a `.blend` adds `format: 'blend'` when its bytes are Blender's file). Never throws: what could not be read is
 * named in `unmeasured`.
 * @param name the name whose extension gives the kind, when `file` has lost it (a kept take)
 */
export function measureFacts(file: string, name: string = file): Facts {
  const ext = path.extname(name).toLowerCase();
  const kind = factKindOf(name);
  if (kind === 'image') return imageFacts(file, IMAGE_EXT[ext]);
  if (kind === 'mesh') return meshFacts(file, MESH_EXT[ext]);
  if (kind === 'audio') return audioFacts(file, AUDIO_EXT[ext]);
  if (kind === 'data') {
    const json = jsonOf(file);
    return 'value' in json ? { kind: 'data', format: 'json', ...frameFacts(json.value) } : { kind: 'data', unmeasured: json.problem };
  }
  if (ext === '.blend') return blendFacts(file);
  return { kind: 'file' };
}

/** The frame count and frame size of frame data (readFrameData's whole shape), or nothing for any other JSON. */
function frameFacts(v: unknown): { frames?: number; frameSize?: string } {
  const r = readFrameData(v);
  return 'data' in r ? { frames: r.data.frames, frameSize: `${r.data.frameWidth}x${r.data.frameHeight}` } : {};
}
