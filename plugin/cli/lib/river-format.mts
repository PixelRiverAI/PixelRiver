// The bounded public wire format shared by feed folders and .river archives.
// These readers neither run game code nor resolve a URL.
import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { isPlainRecord } from './guards.mts';
import { count } from './output.mts';
import { pictureInfo } from './picture-info.mts';
import { riverAssetPath, riverAssetSlot } from './river-core.mts';
import type { RiverAsset } from './river-core.mts';

export const RIVER_ARCHIVE_BYTES = 32 * 1024 * 1024;
export const RIVER_ASSET_BYTES = 16_000_000;
export const RIVER_ANCESTORS = 40;
export type RiverAncestor = { feed: string; creator: string; id: string; title: string; version: number; sha256: string };
export type RiverCredit = Omit<RiverAncestor, 'version'> & { kind: RiverAsset['kind']; license: string; file: string };
export type RiverAssetEntry = RiverAsset & {
  id: string; title: string; file: string; bytes: number; sha256: string; license: string; redistribute: boolean;
};

export function riverHash(bytes: Buffer) { return createHash('sha256').update(bytes).digest('hex'); }

/** JSON.parse checks the grammar, but would silently accept two conflicting permissions.
 * Scan the valid tokens as well, comparing decoded member names within each object. */
export function parseRiverJson(bytes: Buffer): unknown {
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  let result: unknown;
  try { result = JSON.parse(text); } catch { throw Error('Malformed River JSON'); }
  const stack: (Set<string> | null)[] = [];
  let nodes = 0;
  for (let i = 0; i < text.length; ) {
    const start = i;
    const c = text[i++];
    if (c === '}' || c === ']') { stack.pop(); continue; }
    if (/[ \t\r\n,:]/.test(c)) continue;
    const depth = stack.length;
    if (c === '{' || c === '[') stack.push(c === '{' ? new Set<string>() : null);
    else if (c === '"') {
      while (text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
      const value: unknown = JSON.parse(text.slice(start, ++i));
      if (typeof value !== 'string' || !value.isWellFormed()) throw Error('Invalid Unicode in River JSON');
      while (/[ \r\n\t]/.test(text[i])) i++;
      if (text[i] === ':') {
        const members = stack.at(-1);
        if (!members || members.has(value)) throw Error('Duplicate JSON member');
        members.add(value);
        continue;
      }
    } else {
      while (i < text.length && !/[ \r\n\t,\]}]/.test(text[i])) i++;
      if (c !== 'n' && c !== 't' && c !== 'f' && (i - start > 64 || !Number.isFinite(Number(text.slice(start, i))))) {
        throw Error('Invalid number in River JSON');
      }
    }
    if (depth > 32 || ++nodes > 200_000) throw Error('River JSON is too complex');
  }
  return result;
}

export function riverRecord(value: unknown, keys?: string[]) {
  if (!isPlainRecord(value)) throw Error('Expected a River object');
  if (keys && Object.keys(value).some(k => !keys.includes(k))) throw Error('Unexpected field in public metadata');
  return value;
}
export function riverList(value: unknown, limit: number): unknown[] {
  if (!Array.isArray(value) || value.length > limit) throw Error('Expected a list of up to ' + limit + ' items');
  return value;
}
export function riverText(value: unknown, max = 160, allowEmpty = false) {
  if (typeof value !== 'string' || !value.isWellFormed() || value.length > max || (!value.trim() && (!allowEmpty || value !== '')) ||
    /[<>\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(allowEmpty ? value.replace(/[\r\n]/g, '') : value)) {
    throw Error('Expected plain text up to ' + max + ' characters');
  }
  return value;
}
export function riverId(value: unknown) {
  const id = riverText(value, 63);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw Error('Use lowercase letters, digits and single hyphens in IDs');
  return id;
}
export function riverNumber(value: unknown, max = 2_147_483_647) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) {
    throw Error('Expected an integer between 1 and ' + max);
  }
  return value;
}
export function riverBool(value: unknown) {
  if (typeof value !== 'boolean') throw Error('Explicit true or false permission required');
  return value;
}
export function riverDigest(value: unknown) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw Error('Invalid SHA-256 digest');
  return value;
}
export function riverPath(value: unknown) {
  const file = riverText(value, 240);
  const parts = file.split('/');
  if (parts.length > 10 || !parts.every(s => /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,159}$/.test(s) && !s.endsWith('.') &&
    !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s))) {
    throw Error('Use safe, relative file paths inside the release or feed folder');
  }
  return file;
}

function https(value: unknown, feed: boolean) {
  const raw = riverText(value, feed ? 512 : 2048);
  // Check the raw path before URL normalizes dots, slashes or escapes.
  const parts = /^https:\/\/([a-z0-9.-]+)(?::([0-9]{1,5}))?([/?#].*)?$/i.exec(raw);
  const host = parts?.[1].toLowerCase();
  if (!parts || !host || host.length > 253 || !/\.[a-z][a-z0-9-]*$/.test(host) ||
    !host.split('.').every(s => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)) ||
    /\.(?:local|localhost|invalid|internal|home|arpa|test|lan|onion)$/.test(host) ||
    /[\s<>"\\]|%(?![a-f\d]{2})/i.test(raw)) {
    throw Error('Use a public HTTPS URL without credentials');
  }
  if (parts[2] && Number(parts[2]) !== 443) throw Error('Use the default HTTPS port (443).');
  const url = new URL(raw);
  if (!feed) return url.href;
  if (/[?#]/.test(raw)) throw Error('Remove the query string and fragment from the feed URL. Use a direct address like https://example.org/feed.json.');
  if (!parts[3]?.startsWith('/') || parts[3] === '/') throw Error('Include the feed path, for example https://example.org/feed.json.');
  try { return url.origin + '/' + riverPath(parts[3].slice(1)); }
  catch { throw Error('Use a direct HTTPS feed path with short, plain file and folder names, without escapes or dot segments.'); }
}
export function riverFeedUrl(value: unknown) { return https(value, true); }
export function riverLink(value: unknown) { return https(value, false); }

const attribution = ['feed', 'creator', 'id', 'title', 'sha256'];
function origin(entry: Record<string, unknown>) {
  const feed = riverFeedUrl(entry.feed);
  if (feed !== entry.feed) throw Error('Use a canonical feed URL in credits and lineage');
  return { feed, creator: riverText(entry.creator), id: riverId(entry.id), title: riverText(entry.title), sha256: riverDigest(entry.sha256) };
}
export function riverLineage(value: unknown = []): RiverAncestor[] {
  const seen = new Set<string>();
  return riverList(value, RIVER_ANCESTORS).map(row => {
    const raw = riverRecord(row, [...attribution, 'version']);
    const entry = { ...origin(raw), version: riverNumber(raw.version) };
    if (seen.has(entry.sha256)) throw Error('Repeated ancestor');
    seen.add(entry.sha256);
    return entry;
  });
}
export function riverCredits(value: unknown = []): RiverCredit[] {
  const seen = new Set<string>();
  return riverList(value, 512).map(row => {
    const raw = riverRecord(row, [...attribution, 'kind', 'license', 'file', 'redistribute']);
    const entry = origin(raw);
    const slot = { kind: raw.kind };
    const file = riverPath(raw.file);
    if (!riverAssetSlot(slot) || !riverAssetPath(slot, file) || !file.startsWith('assets/river/' + entry.sha256 + '.') ||
      seen.has(file) || ('redistribute' in raw && raw.redistribute !== true)) throw Error('Invalid, restricted or duplicate asset credit');
    seen.add(file);
    return { ...entry, file, kind: slot.kind, license: riverText(raw.license, 1024) };
  });
}

export function riverAssetEntry(value: unknown): RiverAssetEntry {
  const { id, title, license, redistribute, file, bytes, sha256, ...slot } = riverRecord(value);
  const name = riverPath(file);
  const hash = riverDigest(sha256);
  const suffix = name.slice(name.lastIndexOf('.')).toLowerCase();
  if (!riverAssetSlot(slot) || !riverAssetPath(slot, 'assets/river/' + hash + suffix)) {
    throw Error(name + ' · Invalid asset type, file extension or media constraints');
  }
  return { ...slot, id: riverId(id), title: riverText(title), license: riverText(license, 512), redistribute: riverBool(redistribute),
    file: name, bytes: riverNumber(bytes, RIVER_ASSET_BYTES), sha256: hash };
}

// Check containers, dimensions, digests and declared constraints without loading a
// decoder, a font or a 3D engine. Playback still depends on the device's codecs.
function pngComplete(b: Buffer) {
  let data = false;
  if (b.length < 45 || b.readUInt32BE(8) !== 13 || b.toString('latin1', 12, 16) !== 'IHDR') return false;
  for (let at = 8; at + 12 <= b.length;) {
    const size = b.readUInt32BE(at), type = b.toString('latin1', at + 4, at + 8), end = at + 8 + size;
    if (end + 4 > b.length || crc32(b.subarray(at + 4, end)) !== b.readUInt32BE(end)) return false;
    if (type === 'IDAT' && size) data = true;
    if (type === 'IEND') return data && size === 0 && end + 4 === b.length;
    at = end + 4;
  }
  return false;
}
function webpComplete(b: Buffer) {
  if (b.length < 30 || b.readUInt32LE(4) + 8 !== b.length) return false;
  let data = false;
  let at = 12;
  while (at + 8 <= b.length) {
    const size = b.readUInt32LE(at + 4), tag = b.toString('latin1', at, at + 4);
    if (tag === 'VP8L' && size > 5 && b[at + 8] === 0x2f ||
        tag === 'VP8 ' && size > 10 && b[at + 11] === 0x9d && b[at + 12] === 1 && b[at + 13] === 0x2a ||
        tag === 'ANMF' && size > 16) data = true;
    at += 8 + size + (size & 1);
  }
  return data && at === b.length;
}
function image(bytes: Buffer, file: string) {
  const info = pictureInfo(bytes);
  const ext = file.split('.').at(-1)?.toLowerCase();
  if (info && info.format !== (ext === 'jpg' ? 'jpeg' : ext))
    throw Error(file + ' · Found ' + info.format + ' data in a .' + ext + ' file');
  if (!info || !(info.format === 'png' ? pngComplete(bytes) : info.format === 'webp' ? webpComplete(bytes) :
      info.format === 'jpeg' && bytes.readUInt16BE(bytes.length - 2) === 0xffd9)) {
    throw Error(file + ' · Invalid or truncated image');
  }
  if (info.width < 1 || info.width > 8192 || info.height < 1 || info.height > 8192 || info.width * info.height > 24_000_000) {
    throw Error(file + ' · Measured ' + info.width + ' × ' + info.height + ' px. Use 1–8192 px per side and at most 24000000 pixels');
  }
  return info;
}
export function checkRiverArt(bytes: Buffer, file: string) { image(bytes, file); }

function checkModel(b: Buffer, names: string[] = []) {
  const length = b.length >= 20 ? b.readUInt32LE(12) : 0;
  if (length < 1 || length > 2_000_000 || length + 20 > b.length || b.readUInt32LE(0) !== 0x46546c67 ||
    b.readUInt32LE(4) !== 2 || b.readUInt32LE(8) !== b.length || b.readUInt32LE(16) !== 0x4e4f534a) throw Error('Invalid GLB');
  const doc = riverRecord(parseRiverJson(b.subarray(20, 20 + length)));
  if (riverRecord(doc.asset).version !== '2.0' || !Array.isArray(doc.meshes) || !doc.meshes.length) throw Error('Expected a GLB mesh');
  for (const key of ['buffers', 'images']) {
    if (!(key in doc)) continue;
    for (const entry of riverList(doc[key], 8192)) {
      const { uri } = riverRecord(entry);
      if (uri !== undefined && (typeof uri !== 'string' ||
        !/^data:(application\/(octet-stream|gltf-buffer)|image\/(png|jpeg|webp));base64,[a-z0-9+/]+=*$/i.test(uri))) {
        throw Error('Use a self-contained GLB without external references');
      }
    }
  }
  const clips = new Set(riverList('animations' in doc ? doc.animations : [], 4096).map(clip => riverRecord(clip).name));
  if (!names.every(name => clips.has(name))) throw Error('Missing declared GLB animation');
}
function checkFont(b: Buffer) {
  if (b.length <= 48 || b.readUInt32BE(0) !== 0x774f4632 || ![0x10000, 0x4f54544f, 0x74746366].includes(b.readUInt32BE(4)) ||
    b.readUInt32BE(8) !== b.length || !b.readUInt16BE(12) || b.readUInt16BE(12) > 4096 || b.readUInt16BE(14) ||
    !b.readUInt32BE(16) || b.readUInt32BE(16) > 32_000_000 || !b.readUInt32BE(20) || b.readUInt32BE(20) > b.length - 48) {
    throw Error('Invalid WOFF2 font');
  }
}

function wavMs(b: Buffer) {
  if (b.length < 44 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE' ||
    b.readUInt32LE(4) + 8 !== b.length) throw Error('Invalid WAV header');
  let rate = 0;
  for (let at = 12; at + 8 <= b.length;) {
    const type = b.toString('latin1', at, at + 4), size = b.readUInt32LE(at + 4);
    if (at + 8 + size > b.length) break;
    if (type === 'fmt ' && size >= 16 && b.readUInt16LE(at + 10) && b.readUInt32LE(at + 12)) rate = b.readUInt32LE(at + 16);
    if (type === 'data' && rate) return size * 1000 / rate;
    at += 8 + size + (size & 1);
  }
  throw Error('Incomplete WAV audio');
}

function oggMs(b: Buffer) {
  let at = 0, rate = 0, skip = 0, end = 0;
  while (at + 27 <= b.length && b.toString('latin1', at, at + 4) === 'OggS' && b[at + 4] === 0) {
    const body = at + 27 + b[at + 26];
    let next = body;
    for (let p = at + 27; p < body; p++) next += b[p];
    if (body > b.length || next > b.length || (!at && body + 16 > next) || b.readUInt32LE(at + 14) !== b.readUInt32LE(14)) break;
    if (!at) {
      if (b.toString('latin1', body, body + 8) === 'OpusHead') { rate = 48000; skip = b.readUInt16LE(body + 10); }
      else if (b.toString('latin1', body, body + 7) === '\x01vorbis') rate = b.readUInt32LE(body + 12);
    }
    if (b[at + 5] & 4) end = Number(b.readBigUInt64LE(at + 6));
    at = next;
  }
  if (at !== b.length || !rate || !end) throw Error('Use a complete Vorbis or Opus audio stream');
  return (end - skip) * 1000 / rate;
}

function mp3Ms(b: Buffer) {
  let at = 0, ms = 0;
  if (b.length >= 10 && b.toString('latin1', 0, 3) === 'ID3') {
    for (const byte of b.subarray(6, 10)) at = at * 128 + byte;
    at += 10 + (b[5] & 16 ? 10 : 0);
  }
  while (at + 4 <= b.length && b[at] === 0xff && (b[at + 1] & 0xe6) === 0xe2) {
    const version = (b[at + 1] >> 3) & 3;
    const hz = [44100, 48000, 32000][(b[at + 2] >> 2) & 3] / [4, 0, 2, 1][version];
    const kbps = (version === 3 ? [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320] :
      [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160])[b[at + 2] >> 4];
    const samples = version === 3 ? 1152 : 576;
    if (!kbps || !Number.isFinite(hz)) throw Error('Invalid MP3 frame');
    at += Math.floor(samples * 125 * kbps / hz) + ((b[at + 2] >> 1) & 1);
    ms += 1000 * samples / hz;
  }
  if (!ms || (at !== b.length && !(at + 128 === b.length && b.toString('latin1', at, at + 3) === 'TAG'))) {
    throw Error('Incomplete MP3 audio');
  }
  return ms;
}

/** Feed assets carry declared constraints. Credits in exported archives instead
 * bind the exact bytes. Check those bytes against any receiving game slot. */
export function checkRiverAsset(bytes: Buffer, asset: RiverCredit | RiverAssetEntry, slot?: RiverAsset) {
  const { file } = asset;
  const ext = file.split('.').at(-1)?.toLowerCase();
  const media: RiverAsset = slot ?? asset;
  if (!bytes.length || bytes.length > RIVER_ASSET_BYTES)
    throw Error(file + ' · Measured ' + bytes.length + ' bytes. Use 1–' + RIVER_ASSET_BYTES + ' bytes');
  if ('bytes' in asset && bytes.length !== asset.bytes)
    throw Error(file + ' · Measured ' + count(bytes.length, 'byte') + ', declared ' + count(asset.bytes, 'byte'));
  if (asset.sha256 !== riverHash(bytes)) throw Error(file + ' · SHA-256 differs from the declared digest');
  if (media.kind !== asset.kind || !riverAssetPath({ kind: asset.kind }, 'assets/river/' + asset.sha256 + '.' + ext))
    throw Error(file + ' · Expected a compatible ' + media.kind + ' file');
  try {
    if (ext === 'glb') return checkModel(bytes, media.animations);
    if (ext === 'woff2') return checkFont(bytes);
    if (asset.kind === 'audio') {
      const ms = ext === 'wav' ? wavMs(bytes) : ext === 'ogg' ? oggMs(bytes) : mp3Ms(bytes);
      const measured = 'durationMs measured ' + Number(ms.toFixed(3)) + ' ms';
      if (!(ms >= 1 && ms <= 3_600_000)) throw Error(measured + '. Use 1–3600000 ms');
      if (media.durationMs && Math.abs(ms - media.durationMs) > 100)
        throw Error(measured + ', declared ' + media.durationMs + ' ms (±100 ms)');
      return;
    }
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw Error(file + ' · ' + error.message);
  }
  const { width, height } = image(bytes, file);
  const { tileWidth: w, tileHeight: h, frames } = media;
  const issues = [];
  if (media.width && media.width !== width) issues.push('width measured ' + width + ' px, declared ' + media.width + ' px');
  if (media.height && media.height !== height) issues.push('height measured ' + height + ' px, declared ' + media.height + ' px');
  if (w && width % w) issues.push('tileWidth ' + w + ' px does not divide the image width of ' + width + ' px');
  if (h && height % h) issues.push('tileHeight ' + h + ' px does not divide the image height of ' + height + ' px');
  if (w && h && frames && !(width % w || height % h)) {
    const capacity = width / w * (height / h);
    if (frames > capacity) issues.push('frames declared ' + frames + ', image capacity ' + capacity);
  }
  if (issues.length) throw Error(file + ' · ' + issues.join(' · '));
}
