// The only package boundary for creator releases. Read, validate and edit an in-memory
// tree. No extraction, imports, project discovery, remote URLs or player execution.
import { randomUUID } from 'node:crypto';
import {
  closeSync, constants, fstatSync, linkSync, lstatSync, openSync, opendirSync, readSync, realpathSync, unlinkSync, writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import { isFiniteNumber, isPlainRecord, isRecord } from './guards.mts';
import { KEY_SHAPES } from './key-shapes.mts';
import { linkOnTheWay } from './paths.mts';
import { studioId } from './studio-core.mts';
import { riverAssetSlot, riverTools, riverValue } from './river-core.mts';
import type { RiverAsset, RiverChanges, RiverField, RiverObject } from './river-core.mts';
import {
  checkRiverArt, checkRiverAsset, parseRiverJson, RIVER_ARCHIVE_BYTES, riverCredits, riverHash,
  riverId, riverLineage, riverNumber, riverPath, riverRecord, riverText,
} from './river-format.mts';
import type { RiverAncestor, RiverCredit } from './river-format.mts';

export type { RiverAncestor, RiverCredit };
type Design = Record<string, RiverChanges>;
export type RiverRelease = {
  schema: 'pixelriver.release/1';
  id: string; title: string; version: number; kind: 'game' | 'kit'; remix: boolean;
  license?: string; design: Design; lineage: RiverAncestor[]; credits: RiverCredit[];
};
export type RiverArchive = {
  files: Map<string, Buffer>; release: RiverRelease; manifest: Record<string, unknown>;
  script: string; objects: RiverObject[]; sha256: string; bytes: number;
};
export type RiverExport = Pick<RiverRelease, 'id' | 'title' | 'version' | 'kind' | 'remix' | 'license'> & {
  edits: unknown; parent?: RiverAncestor; assets?: { credit: RiverCredit; bytes: Buffer }[];
  description?: string; playHint?: string; cover?: Buffer;
};

const REQUIRED = ['river.json', 'manifest.json', 'objects.json', 'index.html', 'cover.webp'];
const LIMITS = new Map([['river.json', 2_000_000], ['manifest.json', 65_536], ['objects.json', 2_000_000]]);
const EXPANDED = 100_000_000;
const FILES = 1024;
const ASSET = /\.(?:js|mjs|css|png|jpe?g|webp|gif|svg|mp3|ogg|wav|m4a|mp4|glb|woff2?|wasm|json|bin)$/i;
const PRIVATE = /(?:^|\/)(?:private|credentials?|secrets?|prompts?|sessions?|accounts?|undo|progress|checkpoints?|saves?|history|chat|package(?:-lock)?|state|test-runs?|tokens?|passwords?)(?:\.(?:json|bin)|\/|$)/i;
const decoder = new TextDecoder('utf-8', { fatal: true });

function check(ok: unknown, message = 'Invalid or incomplete .river ZIP32 archive.'): asserts ok {
  if (!ok) throw new Error(message);
}

function playable(name: string, directory = false) {
  riverPath(name);
  if (directory) check(name === 'assets' || name.startsWith('assets/'), 'Unexpected folder in release.');
  else check(REQUIRED.includes(name) || (name.startsWith('assets/') && ASSET.test(name) && !PRIVATE.test(name)),
    'Only playable files can be packed. Remove ' + name + '.');
}

function limits(name: string, size: number, remaining: number) {
  check(size <= remaining && size <= (LIMITS.get(name) ?? EXPANDED), 'Oversized release file ' + name + '.');
}

export function readRiverInput(file: string, max: number): Buffer {
  const before = lstatSync(file, { bigint: true });
  check(before.isFile() && before.nlink === 1n, 'Expected a regular, unlinked file.');
  check(before.size <= max, 'Measured ' + before.size + ' bytes, maximum ' + max + ' bytes.');
  const fd = openSync(file, process.platform === 'win32' ? 'r' :
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd, { bigint: true });
    check(stat.dev === before.dev && stat.ino === before.ino && stat.size === before.size && stat.nlink === 1n &&
      stat.isFile(), 'Release file changed during read.');
    const bytes = Buffer.alloc(Number(stat.size));
    let pos = 0;
    while (pos < bytes.length) {
      const n = readSync(fd, bytes, pos, bytes.length - pos, pos);
      check(n > 0, 'Incomplete file.');
      pos += n;
    }
    check(fstatSync(fd).size === bytes.length, 'Release file changed during read.');
    return bytes;
  } finally { closeSync(fd); }
}

/** Resolve relative feed paths without following links or accepting case/short-name aliases. */
export function readRiverResource(root: string, relative: string, max: number): Buffer {
  root = path.resolve(root);
  riverPath(relative);
  check(lstatSync(root).isDirectory() && !linkOnTheWay(root, relative), 'Linked release files are not allowed.');
  const file = path.join(root, relative);
  check(realpathSync.native(file) === path.join(realpathSync.native(root), relative), 'Use exact release paths.');
  return readRiverInput(file, max);
}

export function readRiverFile(file: string): RiverArchive {
  return readRiver(readRiverInput(file, RIVER_ARCHIVE_BYTES));
}

/** Only a prebuilt public tree is eligible. Never walk the project or follow a link out of its assets. */
export function packRiver(folder: string): Buffer {
  const files = new Map<string, Buffer>();
  let remaining = EXPANDED, directories = 0;
  function add(name: string) {
    playable(name);
    check(files.size < FILES, 'A release can include at most 1,024 files.');
    const bytes = readRiverResource(folder, name, Math.min(remaining, LIMITS.get(name) ?? EXPANDED));
    remaining -= bytes.length;
    files.set(name, bytes);
  }
  function visit(relative: string) {
    playable(relative, true);
    check(++directories <= FILES && !linkOnTheWay(folder, relative), 'Too many folders or a linked assets folder.');
    const dir = opendirSync(path.join(folder, relative));
    try {
      for (let entry; (entry = dir.readSync());) {
        const name = relative + '/' + entry.name;
        if (entry.isDirectory()) visit(name);
        else add(name);
      }
    } finally { dir.closeSync(); }
  }
  for (const name of REQUIRED) add(name);
  visit('assets');
  return writeRiver(files);
}

function fieldShape(field: unknown): field is RiverField {
  if (!isPlainRecord(field) || typeof field.type !== 'string') return false;
  riverRecord(field, ['type', 'label', 'value', 'min', 'max', 'step', 'options', 'asset', 'unit', 'priority', 'group', 'help']);
  if (field.label !== undefined) riverText(field.label, 256, true);
  if (field.type === 'number') {
    const min = field.min ?? 0, max = field.max ?? 100;
    if (!isFiniteNumber(min) || !isFiniteNumber(max) || !Number.isFinite(Math.fround(min)) ||
      !Number.isFinite(Math.fround(max)) || min > max) return false;
  }
  return (typeof field.value === 'boolean' || typeof field.value === 'string' && field.value.length <= 65536 || isFiniteNumber(field.value)) &&
    [field.min, field.max, field.step, field.priority].every(v => v === undefined || isFiniteNumber(v)) &&
    [field.unit, field.group, field.help].every(v => v === undefined || typeof v === 'string') &&
    (field.options === undefined || (Array.isArray(field.options) && field.options.length <= 512 && field.options.every(v => typeof v === 'string'))) &&
    (field.asset === undefined || riverAssetSlot(field.asset));
}

function levelPalette(input: unknown) {
  const level = riverRecord(input, ['width', 'height', 'tiles', 'grid']);
  check(Array.isArray(level.tiles) && level.tiles.length <= 26, 'Missing tile palette.');
  if (level.grid !== undefined) {
    const grid = riverRecord(level.grid, ['left', 'top', 'dx', 'dy']);
    check([grid.left, grid.top, grid.dx, grid.dy].every(isFiniteNumber), 'Invalid level grid.');
  }
  const tiles = new Set<string>();
  for (const tile of level.tiles) {
    const { code, label, color } = riverRecord(tile, ['code', 'label', 'color']);
    check(typeof code === 'string' && /^[A-Z]$/.test(code) && !tiles.has(code) &&
      (label === undefined || typeof label === 'string') && (color === undefined || typeof color === 'string'),
      'Invalid tile code.');
    tiles.add(code);
  }
  return { tiles, width: riverNumber(level.width, 160), height: riverNumber(level.height, 40) };
}

function levelRow(level: ReturnType<typeof levelPalette> | undefined, key: string, value: unknown) {
  check(level && level.tiles.size && /^row(?:0|[1-9]\d?)$/.test(key) && Number(key.slice(3)) < level.height &&
    typeof value === 'string' && value.length === level.width &&
    [...value].every(c => c === '.' || level.tiles.has(c)), 'Invalid tile row.');
}

function objectShape(object: unknown): object is RiverObject {
  if (!isPlainRecord(object) || !studioId(object.id) || !isPlainRecord(object.fields) ||
    ![object.kind, object.description, object.parent, object.palette].every(v => v === undefined || typeof v === 'string') ||
    (object.visible !== undefined && typeof object.visible !== 'boolean') ||
    (object.layer !== undefined && !isFiniteNumber(object.layer))) return false;
  riverRecord(object, ['id', 'label', 'kind', 'parent', 'description', 'visible', 'layer', 'fields', 'tools', 'palette', 'level', 'placement']);
  riverText(object.label, 256);
  riverTools({ tools: object.tools });
  if (object.placement !== undefined) {
    check(Object.entries(riverRecord(object.placement)).every(([k, v]) => studioId(k) && isFiniteNumber(v)), 'Invalid placement.');
  }
  const level = object.kind === 'levelLayer' ? levelPalette(object.level) : undefined;
  if (!level && object.level !== undefined) {
    const sprite = riverRecord(object.level, ['color', 'footprint']);
    check(typeof sprite.color === 'string', 'Invalid sprite.');
    if (sprite.footprint !== undefined) {
      const size = riverRecord(sprite.footprint, ['w', 'h', 'behind']);
      check(object.kind === 'levelSprite' && [size.w, size.h].every(n => isFiniteNumber(n) && n >= 0.25 && n <= 12) &&
        (size.behind === undefined || typeof size.behind === 'boolean'), 'Invalid sprite footprint.');
    }
  }
  for (const [key, field] of Object.entries(object.fields)) {
    check(studioId(key) && fieldShape(field) && riverValue(field, field.value),
      'Invalid player field or default on ' + object.id + '.');
    if (level && key.startsWith('row')) {
      check(field.type === 'text', 'A tile row must be text.');
      levelRow(level, key, field.value);
    }
  }
  return true;
}

function registry(raw: unknown): RiverObject[] {
  check(Array.isArray(raw) && raw.length <= 5000, 'Expected an array of up to 5,000 objects.');
  const objects: RiverObject[] = [], ids = new Set<string>();
  let count = 0;
  for (const object of raw) {
    check(objectShape(object) && !ids.has(object.id), 'Invalid or repeated release object.');
    const size = Object.keys(object.fields).length;
    count += size;
    check(size <= 512 && count <= 25_000, 'Too many editable fields.');
    ids.add(object.id);
    objects.push(object);
  }
  return objects;
}

/** Use field rules for the complete map. The 500-field proposal bound is per transaction. */
export function validateRiverDesign(objects: RiverObject[], value: unknown): Design {
  check(isPlainRecord(value), 'Expected a design by object ID.');
  const byId = new Map(objects.map(o => [o.id, o]));
  const design: Design = {};
  for (const [id, edits] of Object.entries(value)) {
    const object = byId.get(id);
    check(studioId(id) && object && isPlainRecord(edits) && Object.keys(edits).length > 0,
      'Unknown design object or empty edit.');
    const changes: RiverChanges = {};
    const level = object.kind === 'levelLayer' ? levelPalette(Reflect.get(object, 'level')) : undefined;
    for (const [key, val] of Object.entries(edits)) {
      check(studioId(key) && Object.hasOwn(object.fields, key) && riverValue(object.fields[key], val),
        'Unsupported design change on ' + id + '.');
      if (object.fields[key].type === 'text') check(typeof val === 'string' && val.length <= 65536 && !/[\x00-\x1f]/.test(val),
        'Unsupported control character or text length.');
      if (level && key.startsWith('row')) levelRow(level, key, val);
      changes[key] = val;
    }
    design[id] = changes;
  }
  return design;
}

function releaseInfo(raw: unknown, objects: RiverObject[]): RiverRelease {
  riverRecord(raw, ['schema', 'kind', 'id', 'version', 'title', 'remix', 'license', 'design', 'lineage', 'credits']);
  check(isPlainRecord(raw) && raw.schema === 'pixelriver.release/1' && (raw.kind === 'game' || raw.kind === 'kit') &&
    typeof raw.remix === 'boolean', 'Expected a game or kit release v1 with an explicit remix permission.');
  return {
    schema: raw.schema, kind: raw.kind, id: riverId(raw.id), version: riverNumber(raw.version),
    title: riverText(raw.title), remix: raw.remix,
    ...(raw.license !== undefined && { license: riverText(raw.license, 1024) }),
    design: validateRiverDesign(objects, raw.design === undefined ? {} : raw.design),
    lineage: riverLineage(raw.lineage), credits: riverCredits(raw.credits),
  };
}

// The manifest has no authority over identity or membership in private catalogs.
function manifestInfo(raw: unknown, { id, version, title }: RiverRelease): Record<string, unknown> {
  check(isPlainRecord(raw) && raw.id === id && raw.title === title && raw.version === version &&
    raw.schemaVersion === 1 && raw.sdkVersion === 1 && raw.entry === 'index.html' &&
    raw.objects === 'objects.json' && raw.cover === 'cover.webp', 'Player v1 manifest does not match the release.');
  const manifest: Record<string, unknown> = {
    schemaVersion: 1, sdkVersion: 1, stateVersion: riverNumber(raw.stateVersion),
    id, title, version, entry: raw.entry, objects: raw.objects, cover: raw.cover,
  };
  if (raw.description !== undefined) manifest.description = riverText(raw.description, 4096, true);
  if (raw.playHint !== undefined) manifest.playHint = riverText(raw.playHint, 2048, true);
  if (raw.tags !== undefined) {
    check(Array.isArray(raw.tags) && raw.tags.length <= 64, 'Invalid player tags.');
    manifest.tags = raw.tags.map(tag => riverText(tag, 128));
  }
  return manifest;
}

function required(files: ReadonlyMap<string, Buffer>, name: string): Buffer {
  const value = files.get(name);
  check(value?.length, 'Missing or empty ' + name + '.');
  return value;
}

function checkCredits(files: ReadonlyMap<string, Buffer>, release: RiverRelease, objects: RiverObject[]) {
  const credits = new Map(release.credits.map(c => [c.file, c]));
  for (const file of files.keys()) {
    if (file.toLowerCase().startsWith('assets/river/')) check(credits.has(file), 'Uncredited asset.');
  }
  // Check each imported file even when it is currently unused. Avoid repeatedly hashing or
  // parsing a large asset when many fields refer to it. Combine all declared constraints.
  const slots = new Map<string, RiverAsset>();
  for (const { id, fields } of objects) {
    const edits = Object.hasOwn(release.design, id) ? release.design[id] : undefined;
    for (const [key, field] of Object.entries(fields)) {
      const slot = field.asset;
      if (!slot) continue;
      const edited = edits && Object.hasOwn(edits, key) ? edits[key] : undefined;
      for (const value of [field.value, edited]) {
        if (value === '' || value === undefined) continue;
        check(typeof value === 'string' && credits.get(value)?.kind === slot.kind, 'Missing or mismatched design asset credit.');
        const existing = slots.get(value);
        if (!existing) slots.set(value, { ...slot });
        else {
          for (const [k, v] of Object.entries(slot)) {
            if (k === 'animations') continue;
            check(!Object.hasOwn(existing, k) || Reflect.get(existing, k) === v, 'Incompatible asset dimensions.');
          }
          const animations = new Set([...(existing.animations ?? []), ...(slot.animations ?? [])]);
          check(animations.size <= 128, 'Incompatible asset animations.');
          slots.set(value, { ...existing, ...slot, animations: [...animations] });
        }
      }
    }
  }
  for (const [file, credit] of credits) checkRiverAsset(required(files, file), credit, slots.get(file));
}

function inspect(files: ReadonlyMap<string, Buffer>) {
  check(files.size <= FILES, 'A release can include at most 1,024 files.');
  const names = new Set<string>();
  let remaining = EXPANDED;
  for (const [name, bytes] of files) {
    playable(name);
    if (/\.css$/i.test(name)) check(/^assets\/[^/]+\.css$/.test(name), 'Place stylesheets directly under assets/.');
    const lower = name.toLowerCase();
    check(!names.has(lower), 'Repeated release path.');
    names.add(lower);
    limits(name, bytes.length, remaining);
    remaining -= bytes.length;
  }
  for (const name of names) {
    for (let i = name.indexOf('/'); i !== -1; i = name.indexOf('/', i + 1)) {
      check(!names.has(name.slice(0, i)), 'A release path is both a file and a folder.');
    }
  }
  const metadata = (name: string) => parseRiverJson(required(files, name));
  const objects = registry(metadata('objects.json'));
  const release = releaseInfo(metadata('river.json'), objects);
  const manifest = manifestInfo(metadata('manifest.json'), release);
  checkRiverArt(required(files, 'cover.webp'), 'cover.webp');
  checkCredits(files, release, objects);
  const scripts = [...files.keys()].filter(name => /\.m?js$/i.test(name));
  const script = scripts[0];
  check(scripts.length === 1 && /^assets\/[^/]+\.js$/.test(script), 'Use a single bundled JS module directly under assets/.');
  required(files, script);
  // A build consistency check only. The preview host must still isolate every byte of player code.
  const html = decoder.decode(required(files, 'index.html'));
  const scriptsInPage = /<script\b/gi;
  const first = scriptsInPage.exec(html);
  const tag = first && html.slice(first.index, html.indexOf('>', first.index) + 1);
  check(tag && !scriptsInPage.test(html) && /\stype\s*=\s*["']?module(?:["'\s>])/i.test(tag) &&
    /\ssrc\s*=\s*["']?(?:\.\/)?([^"'\s>]+)/i.exec(tag)?.[1] === script,
    'index.html must load the bundled module from ' + script + '.');
  return { script, release, manifest, objects };
}

// Android's ZipOutputStream emits a descriptor after each entry. Ordinary seekable
// writers put these three words directly in the local header instead.
type Entry = {
  name: string; directory: boolean; offset: number; flags: number; method: number;
  crc: number; compressed: number; size: number;
};
const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, DESCRIPTOR = 0x08074b50, END = 0x06054b50;

// A Java ZIP writer may include an extended timestamp. Do not carry alternate path
// records, ZIP64 fields, user IDs or arbitrary comments through direct publication.
function checkExtras(bytes: Buffer, start: number, size: number) {
  if (size === 0) return;
  check(start + size <= bytes.length && [9, 13, 17].includes(size) && bytes.readUInt16LE(start) === 0x5455 &&
    bytes.readUInt16LE(start + 2) === size - 4, 'Unsupported ZIP metadata. Repack the playable files.');
}

function inflate(raw: Buffer, size: number): Buffer {
  const result: unknown = inflateRawSync(raw, { info: true, maxOutputLength: Math.max(1, size) });
  check(isRecord(result) && Buffer.isBuffer(result.buffer) && isRecord(result.engine) &&
    result.engine.bytesWritten === raw.length, 'Invalid compressed release file.');
  return result.buffer;
}

// The source subset uses the same ZIP32 integrity checks but its own names,
// no extra fields and much smaller budgets. Neither path extracts files.
export function unzipRiver(bytes: Buffer, source?: {
  name: (path: string, directory: boolean) => void; remaining: number;
}) {
  check(bytes.length <= RIVER_ARCHIVE_BYTES && bytes.length >= 22, 'Expected a .river ZIP32 archive up to 32 MiB.');
  const u16 = (i: number) => bytes.readUInt16LE(i);
  const u32 = (i: number) => bytes.readUInt32LE(i);
  const end = bytes.length - 22;
  check(u32(end) === END && u16(end + 20) === 0 && u32(end + 4) === 0);
  const count = u16(end + 10), start = u32(end + 16);
  check(count > 0 && count <= (source ? 128 : FILES) && u16(end + 8) === count && start + u32(end + 12) === end);
  const entries: Entry[] = [], seen = new Set<string>();
  let at = start, remaining = source?.remaining ?? EXPANDED;
  for (let i = 0; i < count; i++) {
    check(at + 46 <= end && u32(at) === CENTRAL && u16(at + 34) === 0);
    const flags = u16(at + 8), method = u16(at + 10), crc = u32(at + 16);
    const compressed = u32(at + 20), size = u32(at + 24), length = u16(at + 28);
    const mode = u32(at + 38) >>> 28, offset = u32(at + 42);
    check(length > 0 && length <= 241 && (flags & ~0x80e) === 0 &&
      (method === 8 || (method === 0 && compressed === size && !(flags & 14))));
    check(u16(at + 32) === 0 && !(u32(at + 38) & 0x4e), 'Hidden or annotated ZIP entries are not supported.');
    if (source) check(u16(at + 30) === 0, 'Remove extra ZIP fields from the source.');
    else checkExtras(bytes, at + 46 + length, u16(at + 30));
    const name = bytes.toString('latin1', at + 46, at + 46 + length);
    const directory = name.endsWith('/'), key = directory ? name.slice(0, -1) : name;
    if (source) source.name(key, directory);
    else playable(key, directory);
    check(!seen.has(key.toLowerCase()) && (!mode || mode === (directory ? 4 : 8)) && (!directory || size === 0),
      'Unsupported link, folder or duplicate release file.');
    seen.add(key.toLowerCase());
    limits(key, size, remaining);
    remaining -= size;
    entries.push({ name, directory, offset, flags, method, crc, compressed, size });
    at += 46 + length + u16(at + 30);
  }
  check(at === end);
  const files = new Map<string, Buffer>();
  let next = 0;
  // Require contiguous records, even if the directory is in a different order.
  for (const entry of entries.sort((a, b) => a.offset - b.offset)) {
    const { name, directory, offset, flags, method, crc, compressed, size } = entry;
    check(offset === next && offset + 30 <= start && u32(offset) === LOCAL &&
      u16(offset + 6) === flags && u16(offset + 8) === method && u16(offset + 26) === name.length &&
      bytes.toString('latin1', offset + 30, offset + 30 + name.length) === name);
    if (source) check(u16(offset + 28) === 0, 'Remove extra ZIP fields from the source.');
    else checkExtras(bytes, offset + 30 + name.length, u16(offset + 28));
    const data = offset + 30 + name.length + u16(offset + 28);
    next = data + compressed;
    check(next <= start);
    let record = offset + 14;
    if (flags & 8) {
      check(u32(record) === 0 && u32(record + 4) === 0 && u32(record + 8) === 0);
      record = next + (u32(next) === DESCRIPTOR ? 4 : 0);
      next = record + 12;
      check(next <= start);
    }
    check(u32(record) === crc && u32(record + 4) === compressed && u32(record + 8) === size);
    const raw = bytes.subarray(data, data + compressed);
    const body = method === 8 ? inflate(raw, size) : Buffer.from(raw);
    check(body.length === size && crc32(body) === crc, 'Release file size or checksum mismatch.');
    if (!directory) files.set(name, body);
  }
  check(next === start);
  return files;
}

export function readRiver(bytes: Buffer): RiverArchive {
  const files = unzipRiver(bytes);
  const data = inspect(files), sha256 = riverHash(bytes);
  check(!data.release.lineage.some(item => item.sha256 === sha256), 'A release cannot be its own ancestor.');
  return { files, ...data, bytes: bytes.length, sha256 };
}

// Canonical order, DOS epoch, no ZIP comments, extras, links, timestamps or source paths.
export function zipRiver(files: ReadonlyMap<string, Buffer>) {
  const local: Buffer[] = [], central: Buffer[] = [];
  const end = Buffer.alloc(22);
  let pos = 0, directory = 0;
  for (const name of [...files.keys()].sort()) {
    const bytes = files.get(name);
    check(bytes);
    const packed = deflateRawSync(bytes);
    const data = packed.length < bytes.length ? packed : bytes;
    const entry = Buffer.alloc(30 + name.length);
    entry.writeUInt32LE(LOCAL);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(0x800, 6);
    entry.writeUInt16LE(data === bytes ? 0 : 8, 8);
    entry.writeUInt16LE(33, 12);
    entry.writeUInt32LE(crc32(bytes), 14);
    entry.writeUInt32LE(data.length, 18);
    entry.writeUInt32LE(bytes.length, 22);
    entry.writeUInt16LE(name.length, 26);
    entry.write(name, 30, 'ascii');
    const record = Buffer.alloc(46 + name.length);
    record.writeUInt32LE(CENTRAL);
    record.writeUInt16LE(20, 4);
    entry.copy(record, 6, 4, 30);
    record.writeUInt32LE(pos, 42);
    record.write(name, 46, 'ascii');
    local.push(entry, data);
    central.push(record);
    pos += entry.length + data.length;
    directory += record.length;
    check(pos + directory + end.length <= RIVER_ARCHIVE_BYTES, 'Release exceeds 32 MiB compressed.');
  }
  end.writeUInt32LE(END);
  end.writeUInt16LE(files.size, 8);
  end.writeUInt16LE(files.size, 10);
  end.writeUInt32LE(directory, 12);
  end.writeUInt32LE(pos, 16);
  return Buffer.concat([...local, ...central, end]);
}

const encode = (value: unknown) => Buffer.from(JSON.stringify(value));

function publicFiles(files: ReadonlyMap<string, Buffer>) {
  let remaining = EXPANDED;
  for (const [name, bytes] of files) {
    limits(name, bytes.length, remaining);
    remaining -= bytes.length;
    if (!/\.(?:html|m?js|json|css|svg)$/i.test(name)) continue;
    const text = decoder.decode(bytes);
    check(!/(?:\/\/|\/\*)[#@]\s*sourceMappingURL\s*=/.test(text), 'Remove source maps from ' + name + '.');
    check(!/(?:file:\/\/\/|\b[a-z]:[\\/]+(?:users|documents and settings)[\\/]|(?:^|\s|["'])\/(?:users|home)\/[^/]+\/)/i.test(text),
      'Remove local file paths from ' + name + '.');
    check(!KEY_SHAPES.some(({ source, flags }) => new RegExp(source, flags).test(text)),
      'Remove possible credentials from ' + name + ' before exporting.');
  }
}

/** Existing ZIP bytes keep their published hash. Reject private metadata rather
 * than silently copying it. Android adds fixed local placeholders to exports. */
export function checkRiverPublication(archive: RiverArchive): void {
  const { files, manifest } = archive;
  const player = parseRiverJson(required(files, 'manifest.json'));
  const local = {
    isDemo: false, stats: { plays: 0, likes: 0, remixes: 0 },
    creator: { id: 'local', displayName: 'Local creator', handle: '@local', avatarSeed: 'local' },
  };
  check(isPlainRecord(player) && Object.entries(player).every(([k, value]) => Object.hasOwn(manifest, k) ||
      (Object.hasOwn(local, k) && isDeepStrictEqual(Reflect.get(local, k), value))),
  'Remove private metadata and repack this release before publishing.');
  publicFiles(files);
}

export function writeRiver(input: ReadonlyMap<string, Buffer>): Buffer {
  const { release, manifest } = inspect(input);
  const files = new Map(input);
  files.set('river.json', encode(release));
  files.set('manifest.json', encode(manifest));
  publicFiles(files);
  return zipRiver(files);
}

/** The caller checks any feed permission. A published parent is bound to these exact
 * bytes. Editing an existing local edition retains its lineage without a new entry. */
export function exportRiver(base: RiverArchive, options: RiverExport): Buffer {
  const { id, version, title, kind, remix, parent, license = base.release.license } = options;
  check(base.release.remix === true, 'The creator disabled remixing.');
  const lineage = [...base.release.lineage];
  if (parent) {
    check(parent.id === base.release.id && parent.title === base.release.title && parent.version === base.release.version &&
      parent.sha256 === base.sha256, 'The parent does not match this release.');
    lineage.push(parent);
  }
  const design = { ...base.release.design };
  for (const [object, edits] of Object.entries(validateRiverDesign(base.objects, options.edits))) {
    design[object] = Object.hasOwn(design, object) ? { ...design[object], ...edits } : edits;
  }
  const files = new Map(base.files);
  if (options.cover) files.set('cover.webp', options.cover);
  const credits = new Map(base.release.credits.map(credit => [credit.file, credit]));
  for (const asset of options.assets ?? []) {
    const [credit] = riverCredits([asset.credit]);
    const old = credits.get(credit.file);
    check(!old || (isDeepStrictEqual(old, credit) && files.get(credit.file)?.equals(asset.bytes)),
      'Conflicting asset attribution or content.');
    credits.set(credit.file, credit);
    files.set(credit.file, asset.bytes);
  }
  files.set('river.json', encode({
    schema: 'pixelriver.release/1', id, version, title, kind, remix, license, design, lineage, credits: [...credits.values()],
  }));
  // An owner can keep or clear their own notes. A new remix starts without its parent's instructions.
  const { description, playHint, ...manifest } = base.manifest;
  files.set('manifest.json', encode({ ...manifest, id, version, title,
    description: (options.description ?? (parent ? undefined : description)) || undefined,
    playHint: (options.playHint ?? (parent ? undefined : playHint)) || undefined }));
  return writeRiver(files);
}

export function saveRiverCopy(file: string, bytes: Buffer) {
  if (!/\.river$/.test(file) || /[:\\/]/.test(path.basename(file))) throw Error('Choose a new .river filename.');
  const temp = path.join(path.dirname(file), '.' + randomUUID() + '.tmp');
  writeFileSync(temp, bytes, { mode: 0o600, flag: 'wx', flush: true });
  try {
    // An interrupted write cannot replace a previous edition or expose partial ZIP bytes.
    linkSync(temp, file);
  } finally { unlinkSync(temp); }
}
