// Look reviews (`pixelriver targets review`, pixelriver-target-art references/look-review.md): the stores of a round the
// owner marks in the game's Home page (./review-round.mts shows it there).
// A review session is a playtest session (.pixelriver/play/<id>/, ./play.mts) with a `review` record and a set of items in
// place of a build: session.json `review: { scope, rounds: [{ r, at, scope, images: [n] }] }`, the items copied to
// images/<n>.<ext> (a frame sequence to images/<n>/<k>.<ext>) and listed in images.json (the name stays; its entries are
// items of any kind: image, animation, model, audio, video, font, text, palette). The player marks each item with a check
// or an X (looks.json, written by the page server only), writes notes on the items (the session's notes,
// `subject: { file: 'images/<n>.<ext>', kind, at? }`, `at` the frame, time, range, view or lines the note is about) and
// sends the round (sends/<k>/approval.json and round.json); `pixelriver targets wait` hands the agent one group of sent feedback at a time, by item.
// The agent's round summaries (summaries/<r>.json, written by the CLI only) show in the review. A new round adds its
// items to the same session, so earlier rounds stay in the review with their notes and the agent's answers.
import { createHash, randomUUID } from 'node:crypto';
import { processState } from './serve.mts';
import { closeSync, constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readTargets } from './game-targets.mts';
import { errorCode, errorMessage, field, isFiniteNumber, isInt, isRecord } from './guards.mts';
import { CliError, count as countOf } from './output.mts';
import { toPosix } from './paths.mts';
import { anchorFrom, createSession, isMarkedFrame, listNotes, markDelivered, PLAY_DIR, projectPageName, readSession, sessionDir, sessionIds, undeliveredNotes, updateSession, writeJsonAtomic as writeAtomic } from './play.mts';
import type { PlayNote, PlaySession } from './play.mts';
import { renameWithRetry, withFileLock, writeFileAtomic } from './services/fsutil.mts';
import { decodePng } from './png.mts';
import { cleanText, drawMarks, KEEP_ASPECTS, markFrom, markWhere, MAX_FRAMES, stateTitle } from './targets.mts';

export { KEEP_ASPECTS };
/** Review item n is served by the page at f/<REVIEW_FILE_BASE + n - 1> (the page's own pictures and the notes' frames sit below it). */
export const REVIEW_FILE_BASE = 2000;
export const MAX_REVIEW_IMAGES = 200;
/** The frames of frame sequences (`--frames`) are served from f/<REVIEW_FRAME_BASE> on, MAX_REVIEW_FRAMES a session (the Style Browser's pictures follow, review-styles.mts). */
export const REVIEW_FRAME_BASE = 2200;
export const MAX_REVIEW_FRAMES = 7500;
/** What the player says of a whole item: almost perfect, or nothing wanted from it (nothing: somewhere between). */
export const LOOK_MARKS = Object.freeze(['check', 'x']);
/** The tags a note's points offer in a review (the playtest's bug, feel, … tags do not fit a picture). */
export const REVIEW_TAGS = Object.freeze([['like', 'Like'], ['dislike', 'Dislike'], ['idea', 'Idea']]);
export const MAX_SEND_NOTE = 2000;
/**
 * The inks of a note's marks in a window, the same in both themes (they are drawn on a picture, and ./targets.mts
 * draws them into the PNG in these colours): change this, keep this, the text on a keep badge, and the dark edge
 * under a line.
 */
export const MARK_INK = Object.freeze({ change: '#ff453a', keep: '#30d158', onKeep: '#06240f', edge: 'rgba(8,9,12,.82)' });
/** The light and the dark ground a font under review shows its game samples on: [ground, ink]. */
export const SAMPLE_GROUNDS = Object.freeze({ light: Object.freeze(['#ffffff', '#16171d']), dark: Object.freeze(['#121318', '#f2f3f7']) });
/** What a look review shows, by file extension (a sprite sheet, an atlas or a frame folder by its flag). */
const REVIEW_KINDS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  image: Object.freeze(['.png', '.jpg', '.jpeg', '.webp', '.svg']),
  animation: Object.freeze(['.gif']),
  model: Object.freeze(['.glb', '.gltf']),
  audio: Object.freeze(['.wav', '.mp3', '.ogg', '.m4a', '.flac']),
  video: Object.freeze(['.webm', '.mp4']),
  font: Object.freeze(['.ttf', '.otf', '.woff', '.woff2']),
  text: Object.freeze(['.md', '.txt']),
  palette: Object.freeze(['.gpl', '.hex', '.pal', '.json']),
});
const MB = 1024 * 1024;
/** The largest file of each kind (a frame sequence: each frame as an image, all of them together as a video). */
const KIND_LIMITS: Readonly<Record<string, number>> = Object.freeze({ image: 20 * MB, animation: 20 * MB, text: 20 * MB, palette: 20 * MB, font: 20 * MB, audio: 20 * MB, model: 50 * MB, video: 50 * MB });
/** Frames of one frame sequence; frames of one sprite sheet or atlas. */
const MAX_SEQUENCE_FRAMES = 240;
const MAX_SHEET_FRAMES = 1024;
const MAX_CLIPS = 64;
const MAX_COLOURS = 256;
const SEQUENCE_EXTS = Object.freeze(['.png', '.jpg', '.jpeg', '.webp']);
const SHEET_EXTS = Object.freeze(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const MAX_SCOPE = 120;
const MAX_TITLE = 80;
const MAX_SUMMARY = 20000;
const fail = (message: string, code: string, fix?: string) => new CliError(message, 1, { error: { code, ...(fix ? { fix } : {}) } });
const keepIds = new Set(KEEP_ASPECTS.map(([id]) => id));
/** An ISO time to the millisecond: "since the last send" compares these. */
const isoMs = (d: Date) => d.toISOString();
const REVIEWABLE = 'a look review shows images (.png .jpg .jpeg .webp .svg), animations (.gif; a sprite sheet with --sheet <file>=<cols>x<rows>[@<fps>] or --sheet <file>=<atlas.json>; a numbered frame folder with --frames <folder>[@<fps>]), models (.glb, or a .gltf with its buffers embedded), audio (.wav .mp3 .ogg .m4a .flac), video (.webm .mp4), fonts (.ttf .otf .woff .woff2), text (.md .txt) and palettes (.gpl .hex .pal, or a .json array of colours)';

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}
/** play.mts's atomic JSON write, making the folder first. */
function writeJsonAtomic(file: string, value: unknown) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeAtomic(file, value);
}
/** The first `n` bytes of a file. */
function head(file: string, n: number) {
  let fd;
  try {
    fd = openSync(file, 'r');
    const b = Buffer.alloc(n);
    return b.subarray(0, readSync(fd, b, 0, n, 0));
  } catch {
    return Buffer.alloc(0);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** A round of a look review as openReview writes it into the session's `review.rounds`. */
export type ReviewRound = { r: number; at: string; scope: string; images: number[]; media?: string };
/** A session's look review as openReview writes it: the review's scope and its rounds, oldest first. */
export type PlayReview = { scope: string; rounds: ReviewRound[]; appending?: string };

/**
 * A look-review session as isReviewSession proves it (newestReview gives it): a playtest session whose `review` is an
 * object. What the review holds (`scope`, `rounds`) is not checked: it is as openReview wrote it (readSession).
 */
export type ReviewSession = PlaySession & { review: PlayReview };

/** Is this session a look review (items, no build)? */
export const isReviewSession = (session: PlaySession | null | undefined): session is ReviewSession => isRecord(session?.review);

/** The newest look-review session (`open`: one the player or the agent has not ended), or null. */
export function newestReview(root: string, { open = false } = {}) {
  for (const id of sessionIds(root)) {
    const s = readSession(root, id);
    if (isReviewSession(s) && (!open || !s.ended)) return s;
  }
  return null;
}

/**
 * An item of images.json as reviewImages gives it: an object, nothing in it checked, so every field, `n` included, is
 * as openReview wrote it (a ReviewItem; an item without a `kind` is an image).
 */
export type ReviewImage = Omit<ReviewItem, 'kind'> & { kind?: string; [key: string]: unknown };

// session.json commits a round. A newer images.json can be waiting for its matching session write.
function committedItems(session: ReviewSession) {
  if (!Array.isArray(session.review.rounds)) return -1;
  let count = 0;
  for (const [index, round] of session.review.rounds.entries()) {
    if (!round || round.r !== index + 1 || !Array.isArray(round.images) || !round.images.length) return -1;
    for (const n of round.images) if (n !== ++count || count > MAX_REVIEW_IMAGES) return -1;
  }
  return count;
}

/** The items of a review session, in order: `{ n, round, kind, state, title, source, file, w, h, bytes, … }`. */
export function reviewImages(root: string, id: string): ReviewImage[] {
  const session = readSession(root, id);
  const count = isReviewSession(session) ? committedItems(session) : -1;
  const list = readJson(path.join(sessionDir(root, id), 'images.json'));
  // the filter proves each item an object; its fields are as openReview wrote them, not checked
  return count >= 0 && Array.isArray(list) ? (list.slice(0, count).filter(isRecord) as ReviewImage[]) : [];
}

// ------------------------------------------------------------------------------------------------- file facts

/** Width and height from an image's header (PNG, JPEG, WebP, GIF), or null. */
function imageSize(buf: Buffer) {
  try {
    if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.toString('latin1', 12, 16) === 'IHDR') return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    if (buf.length >= 10 && buf.toString('latin1', 0, 3) === 'GIF') return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
    if (buf.length >= 30 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') {
      const t = buf.toString('latin1', 12, 16);
      if (t === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
      if (t === 'VP8L') {
        const b = buf.readUInt32LE(21);
        return { w: 1 + (b & 0x3fff), h: 1 + ((b >> 14) & 0x3fff) };
      }
      if (t === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
    }
    if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let p = 2;
      while (p + 9 < buf.length) {
        if (buf[p] !== 0xff) return null;
        const m = buf[p + 1];
        if (m === 0xff) {
          p += 1;
          continue;
        }
        const len = buf.readUInt16BE(p + 2);
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: buf.readUInt16BE(p + 7), h: buf.readUInt16BE(p + 5) };
        p += 2 + len;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/** An SVG's size from its width/height or viewBox (a vector has no pixels: the review draws it at this size). */
function svgSize(text: string) {
  const tag = /<svg\b[^>]*>/i.exec(text)?.[0] ?? '';
  const attr = (name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']+)["']`, 'i').exec(tag)?.[1] ?? null;
  const px = (v: string | null) => (v && /^\s*[\d.]+\s*(px)?\s*$/.test(v) ? parseFloat(v) : null);
  const vb = (attr('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const w = px(attr('width')) ?? (vb.length === 4 && vb[2] > 0 ? vb[2] : null);
  const h = px(attr('height')) ?? (vb.length === 4 && vb[3] > 0 ? vb[3] : null);
  return w && h ? { w: Math.round(w), h: Math.round(h) } : null;
}

/** A GIF's frames decoded (RGBA, the whole screen per frame): a review refuses more (the browser would stall). */
const MAX_GIF_DECODED_BYTES = 256 * MB;
/**
 * A GIF's frames, their delays (ms; 0 and 10 ms play as 100 ms in browsers) and its largest LZW code size, or null
 * when it is not a GIF.
 */
export function gifInfo(buf: Buffer) {
  if (buf.length < 13 || buf.toString('latin1', 0, 3) !== 'GIF') return null;
  let p = 13;
  let maxCode = 0;
  const flags = buf[10];
  if (flags & 0x80) p += 3 * (2 << (flags & 7));
  const delays = [];
  let delay = 0;
  const skipBlocks = () => {
    while (p < buf.length && buf[p] !== 0) p += buf[p] + 1;
    p += 1;
  };
  while (p < buf.length) {
    const b = buf[p++];
    if (b === 0x3b) break;
    if (b === 0x21) {
      const label = buf[p++];
      if (label === 0xf9 && p + 4 < buf.length) delay = buf.readUInt16LE(p + 2) * 10;
      skipBlocks();
    } else if (b === 0x2c) {
      if (p + 9 > buf.length) break;
      const f = buf[p + 8];
      p += 9;
      if (f & 0x80) p += 3 * (2 << (f & 7));
      maxCode = Math.max(maxCode, buf[p] ?? 0); // LZW minimum code size
      p += 1;
      skipBlocks();
      delays.push(delay > 10 ? delay : 100);
      delay = 0;
    } else break;
  }
  return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8), frames: delays.length, delays, maxCode };
}
/** Why a review would not play a GIF (no frames, a corrupt code size, too large decoded), or null. */
function gifProblem(g: ReturnType<typeof gifInfo>) {
  if (!g) return 'it is not a GIF';
  if (!g.frames || !g.w || !g.h) return 'it has no frames';
  if (g.maxCode < 2 || g.maxCode > 11) return `its image data is corrupt (LZW code size ${g.maxCode})`;
  if (g.w * g.h * 4 * g.frames > MAX_GIF_DECODED_BYTES) return `its ${g.frames} frames of ${g.w}x${g.h} come to more than ${MAX_GIF_DECODED_BYTES / MB} MB decoded`;
  return null;
}

/** A sound's length in seconds from its header (WAV, FLAC, OGG Vorbis/Opus, MP3, M4A/MP4), or null. */
export function mediaSeconds(file: string, ext: string) {
  try {
    const buf = readFileSync(file);
    const round = (s: number) => (Number.isFinite(s) && s > 0 ? Math.round(s * 1000) / 1000 : null);
    if (ext === '.wav') {
      if (buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') return null;
      let p = 12;
      let rate = 0;
      while (p + 8 <= buf.length) {
        const id = buf.toString('latin1', p, p + 4);
        const len = buf.readUInt32LE(p + 4);
        if (id === 'fmt ') rate = buf.readUInt32LE(p + 16);
        if (id === 'data') return rate ? round(Math.min(len, buf.length - p - 8) / rate) : null;
        p += 8 + len + (len & 1);
      }
      return null;
    }
    if (ext === '.flac') {
      if (buf.toString('latin1', 0, 4) !== 'fLaC') return null;
      const rate = (buf[18] << 12) | (buf[19] << 4) | (buf[20] >> 4);
      const total = (buf[21] & 0x0f) * 2 ** 32 + buf.readUInt32BE(22);
      return rate ? round(total / rate) : null;
    }
    if (ext === '.ogg') {
      const vorbis = buf.indexOf('\x01vorbis', 0, 'latin1');
      const opus = buf.indexOf('OpusHead', 0, 'latin1');
      const last = buf.lastIndexOf('OggS', buf.length, 'latin1');
      if (last < 0 || last + 14 > buf.length) return null;
      const granule = Number(buf.readBigInt64LE(last + 6));
      if (opus >= 0 && (vorbis < 0 || opus < vorbis)) return round((granule - buf.readUInt16LE(opus + 10)) / 48000);
      if (vorbis >= 0) return round(granule / buf.readUInt32LE(vorbis + 12));
      return null;
    }
    if (ext === '.m4a' || ext === '.mp4') {
      const box = (from: number, to: number, want: string) => {
        for (let p = from; p + 8 <= to;) {
          let len = buf.readUInt32BE(p);
          const type = buf.toString('latin1', p + 4, p + 8);
          if (len === 1) len = Number(buf.readBigUInt64BE(p + 8));
          if (len < 8) return null;
          if (type === want) return { start: p + 8, end: Math.min(to, p + len) };
          p += len;
        }
        return null;
      };
      const moov = box(0, buf.length, 'moov');
      const mvhd = moov && box(moov.start, moov.end, 'mvhd');
      if (!mvhd) return null;
      const v1 = buf[mvhd.start] === 1;
      const scale = buf.readUInt32BE(mvhd.start + (v1 ? 20 : 12));
      const dur = v1 ? Number(buf.readBigUInt64BE(mvhd.start + 24)) : buf.readUInt32BE(mvhd.start + 16);
      return scale ? round(dur / scale) : null;
    }
    if (ext === '.mp3') {
      let p = 0;
      if (buf.toString('latin1', 0, 3) === 'ID3') p = 10 + ((buf[6] << 21) | (buf[7] << 14) | (buf[8] << 7) | buf[9]);
      while (p + 4 < buf.length && !(buf[p] === 0xff && (buf[p + 1] & 0xe0) === 0xe0)) p += 1;
      if (p + 4 >= buf.length) return null;
      const ver = (buf[p + 1] >> 3) & 3; // 3: MPEG 1, 2: MPEG 2, 0: MPEG 2.5
      const layer = (buf[p + 1] >> 1) & 3; // 1: layer III
      const RATES: Record<number, number[]> = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
      const rate = RATES[ver]?.[(buf[p + 2] >> 2) & 3];
      const KBPS = ver === 3 ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320] : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
      const kbps = KBPS[buf[p + 2] >> 4];
      if (!rate || layer !== 1) return null;
      const perFrame = ver === 3 ? 1152 : 576;
      const mono = (buf[p + 3] >> 6) === 3;
      const xing = p + 4 + (ver === 3 ? (mono ? 17 : 32) : mono ? 9 : 17);
      const tag = buf.toString('latin1', xing, xing + 4);
      if ((tag === 'Xing' || tag === 'Info') && buf.readUInt32BE(xing + 4) & 1) return round((buf.readUInt32BE(xing + 8) * perFrame) / rate);
      return kbps ? round(((buf.length - p) * 8) / (kbps * 1000)) : null;
    }
  } catch {
    return null;
  }
  return null;
}

/** A model a review can open: a .glb, or a .gltf whose buffers and images are embedded (data: URIs). */
function checkModel(abs: string, ext: string, shown: string) {
  if (ext === '.glb') {
    if (head(abs, 4).toString('latin1') !== 'glTF') throw fail(`${shown} is not a glTF binary (.glb)`, 'targets-bad-file', 'export it again as glTF Binary (.glb)');
    return;
  }
  const g = readJson(abs);
  if (!isRecord(g) || !isRecord(g.asset)) throw fail(`${shown} is not a glTF file`, 'targets-bad-file', 'export it again as glTF Binary (.glb)');
  const outside = [...(Array.isArray(g.buffers) ? g.buffers : []), ...(Array.isArray(g.images) ? g.images : [])].map((b) => (isRecord(b) && typeof b.uri === 'string' && !b.uri.startsWith('data:') ? b.uri : null)).find(Boolean);
  if (outside) throw fail(`${shown} loads other files (${String(outside).slice(0, 80)}), which a review cannot open`, 'targets-gltf-external', 'pack it into one .glb (Blender: File > Export > glTF Binary; or npx @gltf-transform/cli copy in.gltf out.glb), or embed its buffers and images');
}

/** A colour as '#rrggbb' (from '#rgb', 'rrggbb', 'rgb(…)'-free hex, or [r, g, b]), or null. */
function hexOf(v: unknown) {
  if (Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every((c) => Number.isInteger(c) && c >= 0 && c <= 255)) return `#${v.slice(0, 3).map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  if (typeof v !== 'string') return null;
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(v.trim());
  if (!m) return null;
  const s = m[1].toLowerCase();
  return `#${s.length === 3 ? [...s].map((c) => c + c).join('') : s.slice(0, 6)}`;
}
/** The colours of a palette file (GIMP .gpl, Lospec .hex, JASC or RIFF .pal, a raw 768-byte .pal, a .json list), or null. */
export function parsePalette(buf: Buffer, ext: string) {
  const out: { hex: string; name?: string }[] = [];
  const add = (hex: string | null, name: unknown = null) => {
    if (hex && out.length < MAX_COLOURS) out.push({ hex, ...(name ? { name: cleanText(String(name).replace(/\s+/g, ' '), 40) } : {}) });
  };
  const rgb = (r: unknown, g: unknown, b: unknown) => hexOf([r, g, b].map(Number));
  if (ext === '.pal' && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'PAL ') {
    const at = buf.indexOf('data', 12, 'latin1');
    if (at < 0 || at + 12 > buf.length) return null;
    const count = buf.readUInt16LE(at + 10);
    for (let i = 0; i < count && at + 12 + i * 4 + 3 <= buf.length; i++) add(rgb(buf[at + 12 + i * 4], buf[at + 13 + i * 4], buf[at + 14 + i * 4]));
    return out.length ? out : null;
  }
  const text = buf.toString('utf8');
  if (ext === '.json') {
    let v;
    try {
      v = JSON.parse(text);
    } catch {
      return null;
    }
    const list = Array.isArray(v) ? v : isRecord(v) && Array.isArray(v.colors) ? v.colors : isRecord(v) && Array.isArray(v.colours) ? v.colours : null;
    if (!list?.length) return null;
    for (const c of list) {
      if (isRecord(c)) add(hexOf(c.hex ?? c.color ?? c.colour ?? c.value ?? c.rgb), c.name ?? c.role ?? c.label ?? null);
      else add(hexOf(c));
    }
    return out.length === Math.min(list.length, MAX_COLOURS) ? out : null;
  }
  if (ext === '.pal' && !/^JASC-PAL/.test(text) && buf.length === 768) {
    for (let i = 0; i < 256; i++) add(rgb(buf[i * 3], buf[i * 3 + 1], buf[i * 3 + 2]));
    return out;
  }
  const lines = text.split(/\r\n|\r|\n/).map((l) => l.trim()).filter(Boolean);
  if (ext === '.gpl') {
    if (!/^GIMP Palette/i.test(lines[0] ?? '')) return null;
    for (const l of lines.slice(1)) {
      const m = /^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})(?:\s+(.*))?$/.exec(l);
      if (m) add(rgb(m[1], m[2], m[3]), m[4] && !/^untitled$/i.test(m[4]) ? m[4] : null);
    }
  } else if (ext === '.pal') {
    if (lines[0] !== 'JASC-PAL') return null;
    for (const l of lines.slice(3)) {
      const m = /^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})/.exec(l);
      if (m) add(rgb(m[1], m[2], m[3]));
    }
  } else {
    for (const l of lines) {
      if (l.startsWith(';') || l.startsWith('//')) continue;
      const [hex, ...name] = l.split(/\s+/);
      add(hexOf(hex), name.join(' ') || null);
    }
  }
  return out.length ? out : null;
}

/**
 * An Aseprite or TexturePacker JSON atlas: its frames (`[x, y, w, h, ox, oy, sw, sh, ms, rotated]`, the source size and
 * where the trimmed frame sits in it) and its clips (Aseprite frame tags, TexturePacker animations) as frame lists.
 */
function parseAtlas(json: unknown, size: { w: number; h: number } | null, shown: string) {
  const bad = (why: string) => fail(`${shown}: ${why}`, 'targets-sheet', 'export the atlas from Aseprite (JSON, Hash or Array) or TexturePacker (JSON Hash or Array)');
  if (!isRecord(json)) throw bad('not a JSON atlas');
  const raw = Array.isArray(json.frames) ? json.frames.map((f) => [f?.filename ?? null, f]) : isRecord(json.frames) ? Object.entries(json.frames) : null;
  if (!raw?.length) throw bad('no frames');
  if (raw.length > MAX_SHEET_FRAMES) throw bad(`${raw.length} frames is more than ${MAX_SHEET_FRAMES}`);
  const int = (v: unknown) => (isFiniteNumber(v) ? Math.round(v) : NaN);
  const frames = raw.map(([, f], i) => {
    const r = f?.frame;
    if (!isRecord(r)) throw bad(`frame ${i + 1} has no rectangle`);
    const rot = f.rotated === true;
    const [x, y, w, h] = [int(r.x), int(r.y), int(r.w), int(r.h)];
    const sss = isRecord(f.spriteSourceSize) ? f.spriteSourceSize : { x: 0, y: 0 };
    const src = isRecord(f.sourceSize) ? f.sourceSize : { w, h };
    if (![x, y, w, h].every(Number.isFinite) || w < 1 || h < 1 || x < 0 || y < 0) throw bad(`frame ${i + 1} has a bad rectangle`);
    if (size && (x + (rot ? h : w) > size.w || y + (rot ? w : h) > size.h)) throw bad(`frame ${i + 1} reaches outside the ${size.w}x${size.h} image`);
    const ms = Number.isFinite(f.duration) && f.duration > 0 ? Math.min(60000, Math.round(f.duration)) : 0;
    return [x, y, w, h, int(sss.x) || 0, int(sss.y) || 0, int(src.w) || w, int(src.h) || h, ms, rot ? 1 : 0];
  });
  const names = raw.map(([name]) => name);
  const clips = [];
  // the second read is of the value the Array.isArray test just proved an array (meta is non-null when it passes)
  const tags = Array.isArray(field(json.meta, 'frameTags')) ? (field(json.meta, 'frameTags') as unknown[]) : [];
  for (const t of tags) {
    if (!isRecord(t) || !isInt(t.from) || !isInt(t.to) || t.from < 0 || t.to >= frames.length || t.to < t.from) continue;
    // t.from: an integer by the isInt test on the line above (a callback does not keep a property's narrowing)
    const fwd = Array.from({ length: t.to - t.from + 1 }, (_, i) => (t.from as number) + i);
    const dir = String(t.direction ?? 'forward');
    const list = dir === 'reverse' ? fwd.reverse() : dir === 'pingpong' ? [...fwd, ...fwd.slice(1, -1).reverse()] : fwd;
    clips.push({ name: cleanText(String(t.name ?? `clip ${clips.length + 1}`), 60) || `clip ${clips.length + 1}`, frames: list.slice(0, MAX_SHEET_FRAMES) });
  }
  if (isRecord(json.animations)) {
    for (const [name, list] of Object.entries(json.animations)) {
      if (!Array.isArray(list)) continue;
      const idx = list.map((fn) => names.indexOf(fn)).filter((i) => i >= 0);
      if (idx.length) clips.push({ name: cleanText(name, 60) || `clip ${clips.length + 1}`, frames: idx.slice(0, MAX_SHEET_FRAMES) });
    }
  }
  return { frames, clips: clips.slice(0, MAX_CLIPS) };
}

/** `8x1@12` or `atlas.json` (a sprite sheet's layout, from `--sheet <file>=<spec>`), or a usage error. */
export function parseSheetSpec(spec: unknown): { cols: number; rows: number; fps: number | null; atlas?: undefined } | { atlas: `${string}.${string}`; cols?: undefined; rows?: undefined; fps?: undefined } {
  const m = /^(\d{1,4})x(\d{1,4})(?:@(\d{1,3}(?:\.\d{1,2})?))?$/i.exec(String(spec).trim());
  if (m) {
    const cols = Number(m[1]);
    const rows = Number(m[2]);
    const fps = m[3] ? Number(m[3]) : null;
    if (cols < 1 || rows < 1 || cols * rows > MAX_SHEET_FRAMES) throw fail(`a sprite sheet is 1 to ${MAX_SHEET_FRAMES} frames (${cols}x${rows})`, 'targets-sheet');
    if (fps !== null && (fps <= 0 || fps > 120)) throw fail(`frames per second are 1-120 (got ${fps})`, 'targets-sheet');
    return { cols, rows, fps };
  }
  // the test proves the name ends in .json, so it holds a dot
  if (/\.json$/i.test(String(spec).trim())) return { atlas: String(spec).trim() as `${string}.${string}` };
  throw fail(`--sheet takes <file>=<cols>x<rows>[@<fps>] or <file>=<atlas.json> (got "${String(spec).slice(0, 60)}")`, 'targets-sheet');
}

const fpsOf = (v: unknown) => (isFiniteNumber(v) && v > 0 && v <= 120 ? Math.round(v * 100) / 100 : 12);

/** One item of a round as `pixelriver targets review` names it. */
type ReviewFile = { state?: string | null; source: string; title?: string | null; sheet?: ReturnType<typeof parseSheetSpec>; frames?: { fps?: number } };
/** How an animation item plays: a GIF, a sprite sheet, an atlas or a frame folder. */
type Anim = { type: string; frames: number; fps: number; w: number | null; h: number | null; cols?: number; rows?: number; rects?: number[][]; clips?: { name: string; frames: number[] }[]; atlas?: string; files?: string[]; base?: number };
/** What `inspect` found in one file. */
type Inspected = { kind: string; abs: string; ext: string; names?: string[]; size?: { w: number; h: number } | null; skipped?: string[]; anim?: Anim; duration?: number | null; lines?: number; palette?: NonNullable<ReturnType<typeof parsePalette>> };
/** One item of the review as openReview writes it to images.json. */
export type ReviewItem = { n: number; round: number; kind: string; state: string | null; title: string | null; source: string; file: string | null; w: number | null; h: number | null; bytes: number; anim?: Anim; duration?: number | null; lines?: number; palette?: NonNullable<ReturnType<typeof parsePalette>>; skipped?: string[] };

/**
 * What one file shows, checked (its kind, size limit and format): `{ kind, ext, …facts }`; refuses with the code that
 * says why. `f.sheet` (a grid or an atlas) and `f.frames` (a frame folder) name animations a file name cannot.
 */
function inspect(root: string, f: ReviewFile) {
  try {
    return inspectFile(root, f);
  } catch (err) {
    if (err instanceof CliError) throw err;
    throw fail(`${String(f.source ?? '')} could not be read (${errorCode(err) ?? errorMessage(err) ?? 'unknown error'})`, 'targets-bad-file');
  }
}
function inspectFile(root: string, f: ReviewFile): Inspected {
  const abs = path.resolve(root, String(f.source ?? ''));
  const shown = String(f.source ?? '');
  let st = null;
  try {
    st = statSync(abs);
  } catch {
    st = null;
  }
  if (f.frames) {
    if (!st?.isDirectory()) throw fail(`${shown} is not a folder of frames`, 'targets-frames', '--frames <folder>[@<fps>] names a folder of numbered PNG, JPEG or WebP frames');
    // a frame that cannot be read (a dangling link, no access) is left out and named on the item
    const sizes = new Map();
    const skipped = [];
    for (const n of readdirSync(abs)) {
      if (!SEQUENCE_EXTS.includes(path.extname(n).toLowerCase())) continue;
      try {
        const fst = statSync(path.join(abs, n));
        if (fst.isFile()) sizes.set(n, fst.size);
      } catch {
        skipped.push(n);
      }
    }
    const names = [...sizes.keys()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    if (!names.length) throw fail(`${shown} has no PNG, JPEG or WebP frames${skipped.length ? ` it can read (${skipped.length} could not be read)` : ''}`, 'targets-frames');
    if (names.length > MAX_SEQUENCE_FRAMES) throw fail(`${shown} has ${names.length} frames; a sequence shows at most ${MAX_SEQUENCE_FRAMES}`, 'targets-too-many', 'take every other frame, or split it into clips');
    let total = 0;
    for (const n of names) {
      const sz = sizes.get(n);
      if (sz > KIND_LIMITS.image) throw fail(`${shown}/${n} is larger than ${KIND_LIMITS.image / MB} MB`, 'targets-too-large');
      total += sz;
    }
    if (total > KIND_LIMITS.video) throw fail(`the frames of ${shown} come to more than ${KIND_LIMITS.video / MB} MB`, 'targets-too-large', 'make the frames smaller, or show a video of them');
    const size = imageSize(head(path.join(abs, names[0]), 65536));
    return { kind: 'animation', abs, ext: '', names, size, ...(skipped.length ? { skipped: skipped.slice(0, 20) } : {}), anim: { type: 'frames', frames: names.length, fps: fpsOf(f.frames.fps), w: size?.w ?? null, h: size?.h ?? null } };
  }
  if (!st?.isFile()) throw fail(`${shown} does not exist`, 'targets-missing-file');
  const ext = path.extname(abs).toLowerCase();
  if (f.sheet) {
    if (!SHEET_EXTS.includes(ext)) throw fail(`${shown}: a sprite sheet is a PNG, JPEG, WebP or GIF image`, 'targets-sheet');
    if (st.size > KIND_LIMITS.animation) throw fail(`${shown} is larger than ${KIND_LIMITS.animation / MB} MB`, 'targets-too-large');
    const size = imageSize(head(abs, 65536));
    if (!size) throw fail(`${shown}: the size of this image could not be read`, 'targets-bad-file');
    if (f.sheet.atlas) {
      const atlasAbs = path.resolve(root, f.sheet.atlas);
      const json = readJson(atlasAbs);
      if (!json) throw fail(`${f.sheet.atlas} is not a readable JSON atlas`, 'targets-sheet');
      const { frames, clips } = parseAtlas(json, size, f.sheet.atlas);
      const durs = frames.map((r) => r[8]).filter(Boolean).sort((a, b) => a - b);
      const fps = durs.length ? fpsOf(1000 / durs[Math.floor(durs.length / 2)]) : 12;
      const rel = toPosix(path.relative(root, atlasAbs));
      return { kind: 'animation', abs, ext, size, anim: { type: 'atlas', frames: frames.length, fps, w: Math.max(...frames.map((r) => r[6])), h: Math.max(...frames.map((r) => r[7])), rects: frames, clips, atlas: rel.startsWith('..') ? toPosix(atlasAbs) : rel } };
    }
    const { cols, rows, fps } = f.sheet;
    const fw = Math.floor(size.w / cols);
    const fh = Math.floor(size.h / rows);
    if (fw < 1 || fh < 1) throw fail(`${shown} (${size.w}x${size.h}) is too small for ${cols}x${rows} frames`, 'targets-sheet');
    return { kind: 'animation', abs, ext, size, anim: { type: 'sheet', frames: cols * rows, fps: fpsOf(fps), w: fw, h: fh, cols, rows } };
  }
  const kind = Object.keys(REVIEW_KINDS).find((k) => REVIEW_KINDS[k].includes(ext));
  if (!kind) throw fail(`${shown} is not something a look review shows`, 'targets-not-reviewable', REVIEWABLE);
  if (st.size > KIND_LIMITS[kind]) throw fail(`${shown} is ${Math.round(st.size / MB)} MB; a look review shows ${kind} files up to ${KIND_LIMITS[kind] / MB} MB`, 'targets-too-large', kind === 'video' ? 'make it shorter or smaller (a lower bitrate)' : 'make a smaller copy for the review');
  if (st.size === 0) throw fail(`${shown} is empty`, 'targets-bad-file');
  const out: Inspected = { kind, abs, ext };
  if (kind === 'image') out.size = ext === '.svg' ? svgSize(head(abs, 8192).toString('utf8')) : imageSize(head(abs, 65536));
  else if (kind === 'animation') {
    const g = gifInfo(readFileSync(abs));
    const why = gifProblem(g);
    if (why) throw fail(`${shown} cannot be reviewed: ${why}`, 'targets-bad-file', 'export it again (fewer or smaller frames), or as a sprite sheet: --sheet <png>=<cols>x<rows>');
    // g is non-null here: gifProblem names a null g ('it is not a GIF'), and that throws above
    const mean = g!.delays.length ? g!.delays.reduce((a, b) => a + b, 0) / g!.delays.length : 100;
    out.size = { w: g!.w, h: g!.h };
    out.anim = { type: 'gif', frames: g!.frames, fps: fpsOf(1000 / mean), w: g!.w, h: g!.h };
  } else if (kind === 'model') checkModel(abs, ext, shown);
  else if (kind === 'audio' || kind === 'video') out.duration = mediaSeconds(abs, ext);
  else if (kind === 'font') {
    const sig = head(abs, 4);
    const ok = sig.length === 4 && (sig.readUInt32BE(0) === 0x00010000 || ['true', 'OTTO', 'wOFF', 'wOF2', 'ttcf'].includes(sig.toString('latin1')));
    if (!ok) throw fail(`${shown} is not a font file`, 'targets-bad-file');
  } else if (kind === 'text') {
    const buf = readFileSync(abs);
    if (buf.subarray(0, 8192).includes(0)) throw fail(`${shown} is not a text file`, 'targets-bad-file');
    out.lines = buf.toString('utf8').split(/\r\n|\r|\n/).length;
  } else if (kind === 'palette') {
    const colours = parsePalette(readFileSync(abs), ext);
    if (!colours) throw fail(`${shown} is not a palette the review can read`, ext === '.json' ? 'targets-not-reviewable' : 'targets-bad-file', ext === '.json' ? `a .json is a palette when it is a list of colours ("#rrggbb", or { "hex", "name" }); an atlas goes with its image: --sheet <image>=${shown}` : 'a GIMP .gpl, a Lospec .hex (one colour per line), a JASC .pal, or a .json list of colours');
    out.palette = colours;
  }
  return out;
}

/**
 * Add a round of items to the open look review (a new review session when there is none): the files are copied into
 * the session so the page serves them even if the drafts change.
 *   `source`: absolute, or relative to the project (a folder for `frames`)
 * @returns `warnings`:
 *   what was left out (a frame sequence's unreadable files)
 */
export function openReview(root: string, { files, scope = null, now = new Date() }: { files: ReviewFile[]; scope?: string | null; now?: Date }): { session: ReviewSession; round: number; images: ReviewItem[]; warnings: string[] } {
  if (!Array.isArray(files) || files.length === 0) throw fail('a review round needs at least one item', 'targets-no-frames', 'pixelriver targets review <file|state=file>…');
  if (files.length > MAX_FRAMES) throw fail(`a round shows at most ${MAX_FRAMES} items (got ${files.length})`, 'targets-too-many', 'split them into rounds, or show the strongest');
  const session = newestReview(root, { open: true });
  // an unreadable item list would number the new items from 1 again, over the files of the earlier rounds
  const before = session ? reviewImages(root, session.id) : [];
  if (session && (committedItems(session) !== before.length ||
    session.review.rounds.some(round => round.images.some(n => before[n - 1].n !== n || before[n - 1].round !== round.r)))) {
    throw fail(`the open look review ${session.id} has an unreadable images.json, so its items are unknown`, 'targets-review-unreadable', `Keep the files and try restoring the review from a trusted backup. Ending may expose unsent feedback. Only at the owner’s request, end that review (pixelriver play stop --session ${session.id}) and start a new one.`);
  }
  if (before.length + files.length > MAX_REVIEW_IMAGES) throw fail(`a look review holds at most ${MAX_REVIEW_IMAGES} items`, 'targets-too-many', 'lock what is settled, then start a new review');
  const sources = files.map((f) => ({ ...f, ...inspect(root, f) }));
  let base = Math.max(REVIEW_FRAME_BASE, ...before.map((im) => (field(im.anim, 'type') === 'frames' && Number.isSafeInteger(field(im.anim, 'base')) ? (field(im.anim, 'base') as number) + (field(im.anim, 'frames') as number) : 0))); // base: checked a safe integer; frames: as openReview wrote it (the frame count), not checked
  const frameTotal = sources.reduce((a, s) => a + (s.anim?.type === 'frames' ? s.anim.frames : 0), 0);
  if (base + frameTotal > REVIEW_FRAME_BASE + MAX_REVIEW_FRAMES) throw fail(`a look review shows at most ${MAX_REVIEW_FRAMES} frames of frame sequences`, 'targets-too-many', 'lock what is settled, then start a new review');
  const prevScope = field(session?.review, 'scope') ?? null;
  const roundScope = cleanText(scope ?? prevScope ?? "The game's look", MAX_SCOPE).trim() || "The game's look";
  const r = (session?.review.rounds?.length ?? 0) + 1;
  const parent = reviewParent(root);
  const dir = mkdtempSync(path.join(parent, '.round-'));
  const media = createHash('sha256');
  const copies: { name: string; hash: string }[] = [];
  const stage = (source: string, name: string) => {
    const file = path.join(dir, name);
    copyFileSync(source, file, constants.COPYFILE_EXCL);
    const copy = bytes(root, file, 50 * MB);
    const hash = digest(copy);
    media.update(hash);
    copies.push({ name, hash });
    return copy.length;
  };
  try {
    mkdirSync(path.join(dir, 'images'));
    const added = sources.map((f, i) => {
      const n = before.length + i + 1;
      const rel = toPosix(path.relative(root, f.abs));
      const state = f.state ? String(f.state) : null;
      const item: ReviewItem = { n, round: r, kind: f.kind, state, title: cleanText(f.title ?? (state ? stateTitle(state) : ''), MAX_TITLE) || null, source: rel.startsWith('..') ? toPosix(f.abs) : rel, file: null, w: f.size?.w ?? null, h: f.size?.h ?? null, bytes: 0 };
      if (f.anim?.type === 'frames') {
        mkdirSync(path.join(dir, 'images', String(n)), { recursive: true });
        // inspectFile gives an anim of type 'frames' only with its frames' names (inspectFile, the frame-folder return)
        const list = f.names!.map((name, k) => {
          const to = `images/${n}/${String(k + 1).padStart(3, '0')}${path.extname(name).toLowerCase()}`;
          item.bytes += stage(path.join(f.abs, name), to);
          return to;
        });
        item.file = `images/${n}`;
        item.anim = { ...f.anim, files: list, base };
        base += list.length;
      } else {
        item.file = `images/${n}${f.ext}`;
        item.bytes = stage(f.abs, item.file);
        if (f.anim) item.anim = f.anim;
      }
      // the same key on both sides: each of the four is typed alike in inspect's result and in ReviewItem (TypeScript does
      // not tie the two reads of a key union together)
      for (const k of ['duration', 'lines', 'palette', 'skipped'] as const) if (f[k] !== undefined && f[k] !== null) (item as Record<typeof k, unknown>)[k] = f[k];
      return item;
    });
    const warnings = added.filter((im) => im.skipped?.length).map((im) => `${im.source}: ${countOf(im.skipped!.length, 'frame file')} could not be read and ${im.skipped!.length === 1 ? 'was' : 'were'} left out (${im.skipped!.join(', ')})`);
    const index = [...before, ...added];
    const round = { r, at: isoMs(now), scope: roundScope, images: added.map(x => x.n), media: media.digest('hex') };
    const review = { scope: roundScope, rounds: [...(session?.review.rounds ?? []), round] };
    if (!session) {
      // Publish the first review as one complete directory. Never expose a half-built Play session.
      const { id } = createSession(dir, { title: roundScope, now });
      const staged = sessionDir(dir, id);
      renameWithRetry(path.join(dir, 'images'), path.join(staged, 'images'));
      writeJsonAtomic(path.join(staged, 'images.json'), index);
      const saved = updateSession(dir, id, { review });
      return withReviewWriter(root, () => {
        const target = sessionDir(root, id);
        if (newestReview(root, { open: true }) || present(target)) throw staleReview();
        renameWithRetry(staged, target);
        return { session: saved, round: r, images: added, warnings };
      });
    }
    const { id } = session;
    const destination = directory(root, sessionDir(root, id));
    const pictures = directory(root, path.join(destination, 'images'));
    const file = path.join(destination, 'images.json');
    const intent = jsonHash([id, session.review.rounds, roundScope, index, round.media]);
    const conflict = () => fail('This review has an unfinished or conflicting round.', 'targets-review-conflict',
      'Keep the review files. Retry the same ordered items and scope. If the files differ, restore the review from a trusted backup.');
    const predecessor = () => {
      const current = newestReview(root, { open: true });
      if (!current || current.id !== id || jsonHash(current.review.rounds) !== jsonHash(session.review.rounds)) throw staleReview();
      regular(file);
      const stored = readJson(file);
      if (!Array.isArray(stored)) throw conflict();
      const prepared = jsonHash(stored) === jsonHash(index);
      if (!prepared && jsonHash(stored) !== jsonHash(before)) throw conflict();
      if (current.review.appending !== undefined && current.review.appending !== intent) throw conflict();
      return { current, prepared };
    };
    const resume = withReviewWriter(root, () => {
      const { current, prepared } = predecessor();
      // An older writer could leave the exact next index but no intent. Do not claim it until every byte agrees.
      if (prepared) return 'indexed';
      if (current.review.appending === intent) return 'partial';
      if (added.some(item => !item.file || present(path.join(destination, item.file)))) throw conflict();
      updateSession(root, id, { review: { ...current.review, appending: intent } });
      return 'new';
    });
    // Never replace an existing file. Check each retained copy against the input, including every frame.
    for (const { name, hash } of copies) {
      const target = path.join(destination, name);
      const folder = path.dirname(target);
      if (resume === 'indexed' && !present(target)) throw conflict();
      if (folder !== pictures && !present(folder)) mkdirSync(folder);
      directory(root, folder);
      if (resume !== 'new' && present(target)) {
        if (digest(bytes(root, target, 50 * MB)) !== hash) throw conflict();
      } else {
        copyFileSync(path.join(dir, name), target, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
      }
    }
    return withReviewWriter(root, () => {
      const { current, prepared } = predecessor();
      if (resume === 'indexed' ? !prepared : current.review.appending !== intent) throw staleReview();
      if (!prepared) writeJsonAtomic(file, index);
      const saved = updateSession(root, id, { title: roundScope, review });
      return { session: saved, round: r, images: added, warnings };
    });
  } finally {
    if (path.dirname(dir) === parent && present(dir) && directory(root, dir)) rmSync(dir, { recursive: true, force: true });
  }
}

/** The player's look on an item as writeLook records it. */
export type ReviewLook = { mark: string | null; keep: string[]; at: string };

/** The player's check or X per item (and keep-chips on an X'd item): `{ "<n>": { mark, keep, at } }`. */
export function readLooks(root: string, id: string) {
  const v = readJson(path.join(sessionDir(root, id), 'looks.json'));
  // the check proves an object; each look in it is as writeLook wrote it, not checked
  return isRecord(v) ? (v as Record<string, ReviewLook>) : {};
}

/** Record the player's check, X or nothing on item n (the page server is the only writer). */
export function writeLook(root: string, id: string, { n, mark = null, keep = [], now = new Date() }: { n: number; mark?: string | null; keep?: string[]; now?: Date }) {
  const images = reviewImages(root, id);
  if (!images.some((im) => im.n === n)) throw fail(`this review has no item ${n}`, 'targets-image-missing');
  if (mark !== null && !LOOK_MARKS.includes(mark)) throw fail(`a look is check, x or nothing (got ${mark})`, 'targets-look');
  const looks = readLooks(root, id);
  const look = { mark, keep: mark === 'x' ? [...new Set((keep ?? []).filter((k) => keepIds.has(k)))] : [], at: isoMs(now) };
  looks[String(n)] = look;
  writeJsonAtomic(path.join(sessionDir(root, id), 'looks.json'), looks);
  return look;
}

const sendsDir = (root: string, id: string) => path.join(sessionDir(root, id), 'sends');
/** A look as the send records it: '' (nothing), 'check', or 'x:<keep,…>' (sorted). */
// keep: a list of strings as writeLook wrote it (its one caller, writeSend, passes readLooks' looks), not checked
export const lookKey = (l: unknown) => (field(l, 'mark') === 'x' ? `x:${[...((field(l, 'keep') as ReviewLook['keep'] | undefined) ?? [])].sort().join(',')}` : field(l, 'mark') === 'check' ? 'check' : '');

// Home edits, publication and delivery share the same synchronous writer. Never hold it between polls.
// A checked request calling writeSend again already holds this session's lock on the same stack.
const held = new Set<string>();
const staleReview = () => fail('The review changed before this action finished.', 'targets-send-stale', 'Check the latest round in Studio.');
const damaged = () => fail('The approved round is incomplete or no longer matches its files.', 'targets-send-incomplete',
  'Keep the review files. Restore the complete review from a trusted backup before trying again.');
function checked(condition: unknown): asserts condition {
  if (!condition) throw damaged();
}
function directory(root: string, dir: string) {
  const rel = path.relative(root, dir);
  checked(rel && !path.isAbsolute(rel) && !rel.startsWith('..') && realpathSync(dir) === path.join(realpathSync(root), rel) && lstatSync(dir).isDirectory());
  return dir;
}
function reviewParent(root: string) {
  const dir = path.join(root, PLAY_DIR);
  try {
    for (const part of [path.dirname(dir), dir]) {
      mkdirSync(part, { recursive: true });
      directory(root, part);
    }
    return dir;
  } catch { throw unavailable(); }
}
const unavailable = () => fail('The review folder is unavailable.', 'targets-review-unavailable',
  'Keep the review files. Check folder permissions and available storage before retrying.');

// A sleeping desktop can leave a live process holding an old lock. Only reclaim a
// recorded holder when its process identity is gone. The normal path never queries the OS.
const STALE_REVIEW_MS = 120_000;
function reviewLockAge(file: string) {
  try {
    const st = lstatSync(file);
    if (!st.isFile() || st.size > 1024) return null;
    const age = Math.abs(Date.now() - st.mtimeMs);
    if (age <= STALE_REVIEW_MS) return age;
    const value: unknown = readJson(file);
    if (isRecord(value) && positive(value.pid) && isFiniteNumber(value.start) &&
        processState(value.pid, value.start) !== 'gone') return null;
    return age;
  } catch { return null; }
}

/** One writer per project, including the gap before the first review has a session ID. */
export function withReviewWriter<T>(root: string, fn: () => T): T {
  const lock = path.join(reviewParent(root), 'review.lock');
  if (held.has(lock)) return fn();
  return withFileLock(lock, () => {
    held.add(lock);
    try { return fn(); }
    finally { held.delete(lock); }
  }, {
    // Never fall through to an unlocked write. An absent owner leaves a stale file on a hard exit.
    waitMs: 500, staleMs: STALE_REVIEW_MS, age: reviewLockAge,
    content: JSON.stringify({ pid: process.pid, start: performance.timeOrigin, token: randomUUID() }),
    unlocked(why) {
      if (why !== 'timeout') throw unavailable();
      throw fail('The review is busy.', 'targets-review-busy', 'Keep the draft. Check Studio and retry in a moment.');
    },
  });
}

export function withReviewLock<T>(root: string, id: string, fn: () => T): T {
  return withReviewWriter(root, () => readReview(root, id, fn));
}

function readReview<T>(root: string, id: string, fn: () => T): T {
  try {
    directory(root, sessionDir(root, id));
    return fn();
  } catch (e) {
    if (e instanceof CliError) throw e;
    if (errorCode(e) && errorCode(e) !== 'ENOENT') throw unavailable();
    throw damaged();
  }
}

const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const jsonHash = (data: object) => digest(JSON.stringify(data));
const hashValue = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const positive = (v: unknown): v is number => isInt(v) && v > 0 && Number.isSafeInteger(v);
const instant = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));
const sendPath = (root: string, id: string, k: number) => path.join(sendsDir(root, id), String(k));
const picking = (root: string, id: string) => path.join(sendsDir(root, id), 'picking.json');
function present(file: string) {
  try { lstatSync(file); return true; }
  catch (err) { if (errorCode(err) === 'ENOENT') return false; throw damaged(); }
}
function regular(file: string, max = 72 * MB) {
  const info = lstatSync(file);
  checked(info.isFile() && info.nlink === 1 && info.size <= max);
  return info;
}
function bytes(root: string, file: string, max?: number) {
  directory(root, path.dirname(file));
  regular(file, max);
  return readFileSync(file);
}
function record(data: Buffer) {
  const v: unknown = JSON.parse(data.toString('utf8'));
  checked(isRecord(v));
  return v;
}

/** The review lock must cover this check and the action that relies on a per-note delivery marker. */
export function reviewPickupPending(root: string, id: string) {
  return present(picking(root, id));
}

export function assertReviewClaimed(root: string, id: string) {
  if (reviewPickupPending(root, id)) throw fail('A review handover was interrupted.', 'targets-review-busy',
    `Run pixelriver play wait --session ${id} to finish this handover before replying.`);
}

type Seen = { notes: Record<string, number>; looks: Record<string, string> };
export type ReviewSend = { k: number; at: string; note: string; delivered: unknown; seen: Record<string, unknown> | null; request?: string; round?: number; replaces?: number };
type Receipt = ReviewSend & { proof?: string };
type Replaced = { count: number; overalls: number; through: number };
const replacement = (rows: ReviewSend[]): Replaced => ({ count: rows.length, overalls: rows.filter(s => s.note).length, through: rows[rows.length - 1].k });

/** Only the first explicit new approval may supersede outstanding pre-upgrade sends. */
export function legacyPending(sends: ReviewSend[]): Replaced | null {
  const old = sends.filter(s => !s.delivered && s.round === undefined);
  if (!old.length) return null;
  const replaced = replacement(old);
  return sends.some(s => s.k === replaced.through + 1 && s.replaces === replaced.through) ? null : replaced;
}
function legacyError(ended: boolean) {
  return fail('An earlier send has no saved review version.', 'targets-send-legacy', ended
    ? 'Keep the old files. Ask the owner to approve the intended feedback separately on a new review.'
    : 'Ask the owner to review the current feedback in Studio and explicitly replace the old sends. If locked, keep the files and ask again on a new review.');
}

// Bind the entire contiguous group to one final marker. A pickup interrupted after a per-note write
// must resume the very same group, even if another send for that round has arrived since.
const signature = (s: Receipt) => {
  const { delivered, ...sent } = s;
  return sent;
};
function groupClaim(id: string, rows: Receipt[], at: string) {
  const group = { id, from: rows[0].k, through: rows[rows.length - 1].k, at };
  return { ...group, digest: jsonHash([group, rows.map(signature)]) };
}
function validateGroup(id: string, rows: Receipt[], d: Record<string, unknown>) {
  checked(rows.length && instant(d.at));
  const expected = groupClaim(id, rows, d.at);
  checked(d.from === expected.from && d.through === expected.through && d.id === id && d.digest === expected.digest);
}

// Old waiters treat every object in send.json as permission to read the live notes.
const mixed = () => fail('Different Studio versions wrote to this review.', 'targets-send-incomplete',
  'Stop older Studio and wait processes. Keep both versions and ask the owner to confirm the intended feedback separately.');
const legacyGuard = (id: string, s: Receipt) => jsonHash([id, signature(s)]);

/** The public page needs only small receipt headers, including the original per-slot delivery times. */
function receipts(root: string, id: string): Receipt[] {
  const dir = sendsDir(root, id);
  if (!present(dir)) return [];
  const names = readdirSync(directory(root, dir)).filter(n => /^\d+$/.test(n)).sort((a, b) => Number(a) - Number(b));
  checked(names.length <= 9999);
  const result: Receipt[] = [];
  let through = 0;
  let lastRound = 0;
  let reserved = 0;
  for (const [i, name] of names.entries()) {
    const k = i + 1;
    checked(name === String(k));
    const slot = directory(root, sendPath(root, id, k));
    const approval = path.join(slot, 'approval.json');
    const current = present(approval);
    const legacy = path.join(slot, 'send.json');
    if (present(legacy) && (current || lastRound)) throw mixed();
    const s = record(bytes(root, current ? approval : legacy, 2 * MB));
    checked(s.k === k && instant(s.at) && typeof s.note === 'string' && (s.request === undefined || typeof s.request === 'string'));
    const send: Receipt = { k, at: s.at, note: s.note, delivered: null, seen: isRecord(s.seen) ? s.seen : null,
      ...(typeof s.request === 'string' ? { request: s.request } : {}) };
    if (current) {
      checked(s.version === 1 && s.id === id && positive(s.round) && s.round >= lastRound && hashValue(s.proof) && send.seen);
      if (positive(s.replaces)) checked(!lastRound && s.replaces === k - 1 && reserved > 0 && reserved === k - 1 - through);
      else checked(s.replaces === undefined);
      checked(lastRound || through === k - 1 || s.replaces === k - 1);
      lastRound = send.round = s.round;
      if (positive(s.replaces)) send.replaces = s.replaces;
      send.proof = s.proof;
      regular(path.join(slot, 'round.json'));
    } else {
      // A damaged versioned receipt must never silently become an old send, even on session end.
      checked(!lastRound && Object.keys(s).every(key => ['k', 'at', 'note', 'seen', 'request'].includes(key)));
      checked(!present(path.join(slot, 'round.json')) && (s.seen == null || isRecord(s.seen)));
    }
    result.push(send);
    const marker = path.join(slot, 'delivered.json');
    if (!present(marker)) continue;
    const d = record(bytes(root, marker, 4096));
    // Old waiters skip this slot. Only a validated group marker commits its pickup here.
    if (!send.round && d.reserved !== undefined) {
      checked(Object.keys(d).length === 1 && d.reserved === legacyGuard(id, send));
      reserved++;
      continue;
    }
    checked(instant(d.at));
    if (send.round) {
      const group = result.slice(through);
      validateGroup(id, group, d);
      checked(group.every(row => !row.round || row.round === send.round));
      for (const row of group) row.delivered = d.at;
    } else {
      checked(through === i && !('digest' in d));
      send.delivered = d.at;
    }
    through = k;
  }
  // A restored approval header can refer to a different round file. Verify the one
  // the owner sees as sent, without rereading all the attached media on every poll.
  const last = result.at(-1);
  if (last?.round && !last.delivered) manifest(root, id, last);
  return result;
}

/** Preserve the Home and CLI shape. Approval bodies and internal checksums never leave this store. */
export function readSends(root: string, id: string): ReviewSend[] {
  try { return receipts(root, id).map(({ proof, ...s }) => s); }
  catch (e) { if (e instanceof CliError) throw e; throw damaged(); }
}

type Ref = { n: number; rev: number; slot: number; hash: string };
type Picture = { images: ReviewImage[]; hash: string; scope: string };
type Frozen = { round: number; scope: string; pictures: string; looks: Record<string, ReviewLook>; refs: Ref[] };
const markPath = (id: string, slot: number, n: number) => `.pixelriver/play/${id}/sends/${slot}/note-${n}.png`;
const noteFile = (root: string, id: string, n: number) => path.join(sessionDir(root, id), 'notes', String(n));
const noteSlot = (root: string, id: string, ref: Ref) => path.join(sendPath(root, id, ref.slot), `note-${ref.n}.json`);

/** Check both the exact membership of each round and its private copies. Same-size edits also matter. */
function pictures(root: string, session: ReviewSession, round: number, verify = true): Picture {
  const { id, review } = session;
  checked(positive(round) && Array.isArray(review.rounds) && round <= review.rounds.length);
  const dir = sessionDir(root, id);
  regular(path.join(dir, 'images.json'));
  const all = reviewImages(root, id);
  const images: ReviewImage[] = [];
  const hash = createHash('sha256');
  for (const [index, r] of review.rounds.slice(0, round).entries()) {
    checked(r.r === index + 1 && typeof r.scope === 'string' && Array.isArray(r.images) && r.images.length);
    // New imports already established identity. Always verify the bytes before pickup.
    const expected = r.media;
    if (expected !== undefined) checked(hashValue(expected));
    const actual = expected === undefined ? hash : verify ? createHash('sha256') : null;
    for (const n of r.images) {
      const im = all[images.length];
      checked(im && n === images.length + 1 && n <= MAX_REVIEW_IMAGES && im.n === n && im.round === r.r &&
        typeof im.file === 'string' && typeof im.source === 'string' && (im.kind === undefined || typeof im.kind === 'string'));
      const files: string[] = [];
      if (im.anim?.type === 'frames') {
        checked(im.file === 'images/' + n && Array.isArray(im.anim.files) && im.anim.files.length === im.anim.frames &&
          im.anim.files.length > 0 && im.anim.files.length <= MAX_SEQUENCE_FRAMES);
        for (const [i, file] of im.anim.files.entries()) {
          checked(typeof file === 'string' && SEQUENCE_EXTS.some(ext => file === im.file + '/' + String(i + 1).padStart(3, '0') + ext));
          files.push(file);
        }
      } else {
        checked(Object.values(REVIEW_KINDS).some(exts => exts.some(ext => im.file === 'images/' + n + ext)));
        files.push(im.file);
      }
      let total = 0;
      for (const file of files) {
        const filename = path.join(dir, file);
        if (actual) {
          const data = bytes(root, filename, 50 * MB);
          total += data.length;
          actual.update(digest(data));
        } else {
          directory(root, path.dirname(filename));
          total += regular(filename, 50 * MB).size;
        }
      }
      checked(im.bytes === total);
      images.push(im);
    }
    if (expected !== undefined) {
      if (actual) checked(actual.digest('hex') === expected);
      hash.update(expected);
    }
  }
  const scope = review.rounds[round - 1].scope;
  return { images, scope, hash: hash.update(JSON.stringify(images)).digest('hex') };
}

function checkedLooks(raw: unknown, itemCount: number) {
  checked(isRecord(raw));
  const looks: Record<string, ReviewLook> = {};
  for (const [key, value] of Object.entries(raw)) {
    const n = Number(key);
    checked(positive(n) && n <= itemCount && String(n) === key && isRecord(value) && instant(value.at));
    const { mark, keep, at } = value;
    checked((mark === null || mark === 'check' || mark === 'x') && Array.isArray(keep) && (mark === 'x' || !keep.length));
    const ids = keep.filter((v: unknown): v is string => typeof v === 'string' && keepIds.has(v));
    checked(ids.length === keep.length && new Set(ids).size === keep.length);
    looks[key] = { mark, keep: ids, at };
  }
  return looks;
}
function seenState(notes: { n: number; rev: number }[], looks: Record<string, ReviewLook>): Seen {
  return {
    notes: Object.fromEntries(notes.map(n => [n.n, n.rev])),
    looks: Object.fromEntries(Object.entries(looks).map(([n, l]) => [n, lookKey(l)]).filter(([, value]) => value)),
  };
}
function liveState(root: string, session: ReviewSession, verify = true) {
  const { id } = session;
  const round = session.review.rounds.at(-1)?.r;
  checked(positive(round));
  const picture = pictures(root, session, round, verify);
  const dir = sessionDir(root, id);
  const folder = directory(root, path.join(dir, 'notes'));
  const names = readdirSync(folder).filter(n => /^\d+$/.test(n));
  for (const key of names) {
    const n = Number(key);
    checked(positive(n) && n <= 999 && String(n) === key);
    const slot = directory(root, noteFile(root, id, n));
    for (const name of ['thread.json', 'delivered.json']) if (present(path.join(slot, name))) regular(path.join(slot, name));
    const raw = record(bytes(root, path.join(slot, 'note.json')));
    checked(raw.session === id && raw.n === n && positive(raw.rev) && typeof raw.name === 'string' && Array.isArray(raw.items));
  }
  const notes = listNotes(root, id, { deleted: true });
  checked(names.length === notes.length && notes.every((n, i) => n.n === i + 1));
  const file = path.join(dir, 'looks.json');
  const looks = checkedLooks(present(file) ? record(bytes(root, file)) : {}, picture.images.length);
  return { round, ...picture, notes, looks };
}

function pointFrom(value: unknown): PlayNote['items'][number] {
  checked(isRecord(value) && typeof value.text === 'string' && Array.isArray(value.tags));
  const tags = value.tags.filter((v: unknown): v is string => typeof v === 'string');
  checked(tags.length === value.tags.length);
  const point = { tags, text: value.text, ...(typeof value.at === 'string' ? { at: value.at } : {}) };
  if (!value.mark) return point;
  const m = value.mark;
  checked(isRecord(m) && Array.isArray(m.box));
  const parsed = markFrom({ ...m, n: 1, at: m.box.slice(0, 2) }, new Set([1]));
  checked(parsed && parsed.shape === m.shape && parsed.kind === m.kind && JSON.stringify(parsed.box) === JSON.stringify(m.box));
  const { n, note, ...mark } = parsed;
  return { ...point, mark };
}
function subjectFor(images: ReviewImage[], file: unknown, at: unknown) {
  if (file == null) { checked(at == null); return null; }
  const im = images.find(item => item.file === file);
  checked(im && typeof file === 'string');
  const anchor = anchorFrom(im.kind ?? 'image', at);
  checked(at == null || anchor);
  return { file, at: anchor };
}

// The mutable annotated PNG may have been overwritten immediately before an interrupted note.json commit.
// Compare the actual pixels with this version's drawing before keeping a new attachment.
function verifyDrawing(root: string, id: string, note: PlayNote, items: PlayNote['items'], png: Buffer) {
  const file = path.join(noteFile(root, id, note.n), 'frame.png');
  checked(note.frame === toPosix(path.relative(root, file)));
  const marks: Parameters<typeof drawMarks>[1] = [];
  for (const [i, { mark }] of items.entries()) {
    if (!mark) continue;
    const { kind, shape, box, points } = mark;
    checked(typeof kind === 'string');
    if (shape === 'pen') {
      checked(points);
      marks.push({ kind, shape, box, points, label: i + 1 });
    } else {
      checked(shape === 'box' || shape === 'pin');
      marks.push({ kind, shape, box, label: i + 1 });
    }
  }
  checked(marks.length);
  const frame = bytes(root, file, 10 * MB);
  for (const data of [frame, png]) checked(data.length > 32 && data.readUInt32BE(16) <= 4096 && data.readUInt32BE(20) <= 4096);
  try {
    const marked = decodePng(png);
    const drawn = drawMarks(decodePng(frame), marks);
    checked(drawn.width === marked.width && drawn.height === marked.height && Buffer.from(drawn.data).equals(marked.data));
  } catch { throw damaged(); }
}

/** Only the accepted projection and marked bytes leave the editable tree. Reuse a verified unchanged version. */
function freezeNote(root: string, id: string, images: ReviewImage[], stage: string, slot: number, note: PlayNote, old?: Ref): Ref {
  const { n, rev, name } = note;
  const items = note.items.map(pointFrom);
  const subject = subjectFor(images, field(note.subject, 'file'), field(note.subject, 'at'));
  checked(!note.marked || isMarkedFrame(root, id, n, rev, note.marked));
  const png = note.marked ? bytes(root, path.join(root, note.marked)) : null;
  const data = JSON.stringify({ id, n, rev, name, items, subject, mark: png && digest(png) });
  const hash = digest(data);
  if (old && old.rev === rev && old.hash === hash) {
    openNote(root, id, old, images);
    return old;
  }
  if (png) {
    verifyDrawing(root, id, note, items, png);
    writeFileSync(path.join(stage, `note-${n}.png`), png, { flag: 'wx' });
  }
  writeFileSync(path.join(stage, `note-${n}.json`), data, { flag: 'wx' });
  return { n, rev, slot, hash };
}
function openNote(root: string, id: string, ref: Ref, images: ReviewImage[]): PlayNote {
  const raw = bytes(root, noteSlot(root, id, ref));
  checked(digest(raw) === ref.hash);
  const v = record(raw);
  checked(v.id === id && v.n === ref.n && v.rev === ref.rev && typeof v.name === 'string' && Array.isArray(v.items));
  const subject = subjectFor(images, field(v.subject, 'file'), field(v.subject, 'at'));
  const marked = v.mark === null ? null : markPath(id, ref.slot, ref.n);
  if (marked) checked(digest(bytes(root, path.join(root, marked))) === v.mark);
  return { n: ref.n, rev: ref.rev, name: v.name, items: v.items.map(pointFrom), marked, subject,
    status: 'sent', delivered: null, thread: [] };
}

const header = (id: string, s: Omit<ReviewSend, 'delivered'>) =>
  jsonHash([id, s.k, s.at, s.note, s.seen, s.request, s.round, s.replaces]);
function manifest(root: string, id: string, send: Receipt, replacing?: Receipt[]): Frozen {
  const raw = bytes(root, path.join(sendPath(root, id, send.k), 'round.json'));
  checked(send.proof && digest(raw) === send.proof && positive(send.round));
  const data = record(raw);
  checked(data.version === 1 && data.header === header(id, send) && typeof data.scope === 'string' &&
    hashValue(data.pictures) && Array.isArray(data.refs) && data.refs.length <= 999);
  if (replacing) checked(data.replaces === jsonHash(replacing.map(signature)));
  const refs: Ref[] = [];
  let last = 0;
  for (const v of data.refs) {
    checked(isRecord(v) && positive(v.n) && last < v.n && v.n <= 999 && positive(v.rev) &&
      positive(v.slot) && v.slot <= send.k && hashValue(v.hash));
    refs.push({ n: v.n, rev: v.rev, slot: v.slot, hash: v.hash });
    last = v.n;
  }
  const looks = checkedLooks(data.looks, MAX_REVIEW_IMAGES);
  checked(JSON.stringify(seenState(refs, looks)) === JSON.stringify(send.seen));
  return { round: send.round, scope: data.scope, pictures: data.pictures, looks, refs };
}

/** The numbered directory appears only after all its accepted bytes have been written. */
export function writeSend(root: string, id: string, { note = '', now = new Date(), request = '', replaceLegacy = 0, expectedRound = 0 } = {}) {
  return withReviewLock(root, id, () => {
    const session = readSession(root, id);
    if (!isReviewSession(session) || session.ended) throw staleReview();
    const approved = expectedRound || session.review.rounds.at(-1)?.r;
    if (!approved || session.review.rounds.at(-1)?.r !== approved) throw staleReview();
    const dir = sendsDir(root, id);
    if (!present(dir)) mkdirSync(dir);
    directory(root, dir);
    const previous = receipts(root, id);
    const old = legacyPending(previous);
    if ((old?.through ?? 0) !== replaceLegacy) throw legacyError(false);
    checked(!request || !previous.some(s => s.request === request));
    const k = previous.length + 1;
    checked(k <= 9999);
    const { round, scope, images, notes, looks, hash } = liveState(root, session, false);
    const prior = previous.at(-1);
    const refsBefore = prior?.round ? manifest(root, id, prior).refs : [];
    const stage = mkdtempSync(path.join(dir, '.preparing-'));
    try {
      const refs = notes.filter(n => !n.deleted).map(n => freezeNote(root, id, images, stage, k, n, refsBefore.find(ref => ref.n === n.n)));
      const send = { k, at: isoMs(now), note: cleanText(note, MAX_SEND_NOTE).trim(), seen: seenState(refs, looks), round,
        ...(request ? { request } : {}), ...(old ? { replaces: old.through } : {}) };
      const roundFile = JSON.stringify({ version: 1, header: header(id, send), scope, pictures: hash, looks, refs,
        ...(old ? { replaces: jsonHash(previous.slice(-old.count).map(signature)) } : {}) });
      writeFileSync(path.join(stage, 'round.json'), roundFile, { flag: 'wx' });
      writeFileSync(path.join(stage, 'approval.json'), JSON.stringify({ ...send, version: 1, id, proof: digest(roundFile) }) + '\n', { flag: 'wx' });
      const latest = readSession(root, id);
      if (!isReviewSession(latest) || latest.ended || latest.review.rounds.at(-1)?.r !== approved || round !== approved) throw staleReview();
      if (expectedRound) {
        const since = Math.floor(Date.parse(latest.review.rounds[round - 1].at) / 1000) * 1000;
        const targets = readTargets(root);
        if (!targets.ok || targets.data?.locks?.some(l => Date.parse(l.at) >= since)) throw staleReview();
      }
      if (old) {
        // Reserve only pending slots explicitly replaced by the owner. After an interruption
        // the new reader still requires confirmation. Keep original headers at their paths.
        for (const row of previous.slice(-old.count)) {
          const marker = path.join(sendPath(root, id, row.k), 'delivered.json');
          if (!present(marker)) writeJsonAtomic(marker, { reserved: legacyGuard(id, row) });
        }
        if (jsonHash(receipts(root, id)) !== jsonHash(previous)) throw mixed();
      }
      renameWithRetry(stage, sendPath(root, id, k));
      return send;
    } catch (err) {
      if (path.dirname(stage) === dir && present(stage) && directory(root, stage)) rmSync(stage, { recursive: true, force: true });
      throw err;
    }
  });
}

/**
 * Keep a retry from appending a second wiki section if Studio went away between the two writes.
 * A subsequent independent edit to the page must never be replaced by a retry.
 */
export function summaryCommit(root: string, id: string, replyTo: string, text: string) {
  const k = Number(replyTo.split('/')[1]);
  checked(positive(k) && replyTo === id + '/' + k);
  const marker = path.join(directory(root, sendPath(root, id, k)), 'summary.json');
  return (file: string, before: string | null, after: string) => {
    const target = toPosix(path.relative(root, file));
    const current = before === null ? null : digest(before);
    const words = digest(text);
    if (present(marker)) {
      const last = record(bytes(root, marker));
      if (last.target !== target || last.words !== words || !hashValue(last.next)) {
        throw fail('A different answer is already attached to this review.', 'targets-summary-conflict',
          'Check the wiki and Studio before changing the answer.');
      }
      if (current === last.next) return;
      if (current !== last.before) throw fail('The wiki changed while Studio was recording the answer.', 'targets-summary-conflict',
        'Keep your summary file. Check both versions in the wiki before continuing.');
    }
    writeJsonAtomic(marker, { target, words, before: current, next: digest(after) });
    writeFileAtomic(file, after);
  };
}

/** The agent's round summary, shown in the review (the CLI is the only writer). */
export function postSummary(root: string, id: string, { r, text, now = new Date(), replyTo }: { r: number; text: string; now?: Date; replyTo?: string }) {
  const summary = { r, at: isoMs(now), text: cleanText(text, MAX_SUMMARY).trim(), ...(replyTo ? { replyTo, textHash: digest(text) } : {}) };
  writeJsonAtomic(path.join(sessionDir(root, id), 'summaries', `${r}.json`), summary);
  return summary;
}

/** The agent's round summaries, by round. */
export function readSummaries(root: string, id: string) {
  const dir = path.join(sessionDir(root, id), 'summaries');
  let names: string[] = [];
  try {
    names = readdirSync(dir).filter((n) => /^\d{1,4}\.json$/.test(n));
  } catch {
    names = [];
  }
  // the filter keeps exactly the objects whose r is a safe integer; nothing else in a summary is checked
  return (names.map((n) => readJson(path.join(dir, n))).filter((s) => isRecord(s) && Number.isSafeInteger(s.r)) as Array<Record<string, unknown> & { r: number }>).sort((a, b) => a.r - b.r);
}

/** The item a note is about (its subject `images/<n>.<ext>`), or null. */
const imageOf = (note: PlayNote, images: ReviewImage[]) => (typeof field(note?.subject, 'file') === 'string' ? images.find((im) => im.file === field(note.subject, 'file')) ?? null : null);

/** An item's facts for the agent: kind and what the kind has (frames, fps, clips, length, lines, colours). */
function itemFacts(im: ReviewImage) {
  const kind = im.kind ?? 'image';
  const a = im.anim;
  return {
    kind,
    ...(a ? { frames: a.frames, fps: a.fps, ...(a.type ? { from: a.type } : {}), ...(a.clips?.length ? { clips: a.clips.map((c) => ({ name: c.name, frames: c.frames.length })) } : {}), ...(a.atlas ? { atlas: a.atlas } : {}) } : {}),
    ...(Number.isFinite(im.duration) ? { duration: im.duration } : {}),
    ...(Number.isSafeInteger(im.lines) ? { lines: im.lines } : {}),
    ...(Array.isArray(im.palette) ? { colours: im.palette } : {}),
    ...(Array.isArray(im.skipped) && im.skipped.length ? { skipped: im.skipped } : {}),
    ...(im.w && im.h ? { size: [im.w, im.h] } : {}),
  };
}

type Batch = {
  round: number; scope: string; images: ReviewImage[]; looks: Record<string, ReviewLook>; notes: PlayNote[];
  edited: Set<number>; overall: string[]; more?: true; replacedLegacy?: Replaced;
};

function collect(root: string, session: ReviewSession, previous: Receipt | undefined, rows: Receipt[], more: boolean): Batch {
  const { id } = session;
  const old = rows.filter(s => !s.round);
  const current = rows.slice(old.length);
  const round = current[0]?.round;
  checked(positive(round));
  if (old.length) checked(current[0].replaces === old.at(-1)?.k);
  const { images, scope, hash } = pictures(root, session, round);
  const validated = new Map<string, PlayNote>();
  let approved: PlayNote[] = [];
  let looks: Record<string, ReviewLook> = {};
  // Check each accepted snapshot. Only the last one in the group supplies the points and verdicts.
  for (const send of current) {
    const snapshot = manifest(root, id, send, send.replaces ? old : undefined);
    checked(snapshot.round === round && snapshot.scope === scope && snapshot.pictures === hash &&
      Object.keys(snapshot.looks).every(key => Number(key) <= images.length));
    looks = snapshot.looks;
    approved = snapshot.refs.map(ref => {
      const key = jsonHash(ref);
      const note = validated.get(key) ?? openNote(root, id, ref, images);
      validated.set(key, note);
      return note;
    });
  }
  const seen = previous?.seen?.notes;
  const prior = isRecord(seen) ? seen : {};
  const edited = new Set<number>();
  const notes = approved.filter(n => {
    const rev = prior[n.n];
    if (rev === undefined) return true;
    checked(positive(rev) && rev <= n.rev);
    if (rev === n.rev) return false;
    edited.add(n.n);
    return true;
  });
  // A removal belongs to this approval only if a previous pickup actually included that note.
  for (const [key, rev] of Object.entries(prior)) {
    const n = Number(key);
    checked(positive(n) && n <= 999 && String(n) === key && positive(rev));
    if (!approved.some(note => note.n === n)) notes.push({ n, rev, deleted: true, name: '', status: 'deleted', thread: [], items: [], delivered: null });
  }
  return { round, scope, images, looks, notes, edited, overall: current.map(s => s.note).filter(Boolean),
    ...(more ? { more: true } : {}), ...(old.length ? { replacedLegacy: replacement(old) } : {}) };
}

// Only a real session end may flush local drafts. Preserve the selected note numbers and edits during
// a partial acknowledgement so a retry cannot omit a note already stamped by this same attempt.
function remaining(root: string, session: ReviewSession, interrupted: Record<string, unknown> | null, now: Date) {
  const { id } = session;
  checked(isRecord(session.ended) && instant(session.ended.at) && typeof session.ended.by === 'string');
  const { round, scope, images, hash, looks, notes: all } = liveState(root, session);
  const wanted = interrupted?.wanted ?? undeliveredNotes(root, id).map(n => ({ n: n.n, edited: Boolean(n.delivered) && n.rev > 1 }));
  checked(Array.isArray(wanted) && wanted.length <= all.length);
  const edited = new Set<number>();
  const notes = wanted.map((v: unknown) => {
    checked(isRecord(v) && positive(v.n) && typeof v.edited === 'boolean');
    const note = all[v.n - 1];
    checked(note && note.n === v.n);
    if (v.edited) edited.add(note.n);
    if (note.marked) {
      checked(isMarkedFrame(root, id, note.n, note.rev, note.marked));
      verifyDrawing(root, id, note, note.items, bytes(root, path.join(root, note.marked)));
    }
    return note;
  });
  const at = interrupted ? interrupted.at : isoMs(now);
  checked(instant(at));
  const claim = { id, at, ended: true, wanted, digest: jsonHash([id, at, wanted, round, scope, hash, looks,
    notes.map(n => [n.n, n.rev, n.name, n.items, n.subject, n.deleted])]) };
  if (interrupted) checked(interrupted.ended === true && interrupted.id === id && interrupted.digest === claim.digest);
  return { batch: { round, scope, images, looks, notes, edited, overall: [] } satisfies Batch, claim };
}

function resultFor(id: string, batch: Batch, previous: Receipt | undefined, through: number | null, closed = false, superseded = false) {
  const { round, scope, images, looks, notes, edited, overall, more, replacedLegacy } = batch;
  const oldLooks = previous?.seen?.looks;
  const live = notes.filter(n => !n.deleted);
  const shown = images.filter(im => im.round === round || live.some(n => imageOf(n, images)?.n === im.n) ||
    lookKey(looks[im.n]) !== (field(oldLooks, im.n) ?? ''));
  const noteOut = (n: PlayNote) => ({
    n: n.n, name: n.name, items: n.items, marked: n.marked ?? null, status: through ? n.status : 'unsent',
    edited: edited.has(n.n), at: subjectFor(images, field(n.subject, 'file'), field(n.subject, 'at'))?.at ?? null,
  });
  return {
    session: id, state: through ? 'sent' : 'ended', scope, round, overall,
    ...(closed ? { closed: true } : {}),
    ...(superseded ? { superseded: true } : {}),
    ...(through && !closed && !superseded ? { replyTo: id + '/' + through } : {}),
    ...(more ? { more } : {}), ...(replacedLegacy ? { replacedLegacy } : {}),
    images: shown.map(im => ({ n: im.n, round: im.round, state: im.state, title: im.title, source: im.source,
      file: `.pixelriver/play/${id}/${im.file}`, ...itemFacts(im), mark: looks[im.n]?.mark ?? null, keep: looks[im.n]?.keep ?? [],
      notes: live.filter(n => imageOf(n, images)?.n === im.n).map(noteOut) })),
    other: live.filter(n => !imageOf(n, images)).map(noteOut),
    deleted: notes.filter(n => n.deleted).map(n => n.n),
  };
}

/** Acknowledge the exact revisions in one validated batch. Only the final rename commits the group. */
function publishPickup(root: string, id: string, batch: Batch, claim: { at: string }, destination: string, interrupted: boolean) {
  for (const n of batch.notes) {
    const dir = directory(root, noteFile(root, id, n.n));
    regular(path.join(dir, 'note.json'));
    const file = path.join(dir, 'delivered.json');
    if (present(file)) {
      const before = record(bytes(root, file));
      checked((before.rev === undefined || positive(before.rev) && before.rev <= n.rev) && (!before.deleted || n.deleted));
    }
  }
  checked(!present(destination));
  const file = picking(root, id);
  if (!interrupted) writeJsonAtomic(file, claim);
  for (const n of batch.notes) markDelivered(root, id, n, new Date(claim.at), { noReply: true });
  renameWithRetry(file, destination);
}

/** The oldest contiguous approved round wins. A later call can collect the next group or explicitly flush an end. */
export function reviewHandOver(root: string, id: string, { ended = false, now = new Date() }: { ended?: boolean; now?: Date } = {}) {
  if (!isReviewSession(readSession(root, id))) return null;
  if (!ended && !present(sendsDir(root, id))) return null;
  return readReview(root, id, () => {
    const session = readSession(root, id);
    if (!isReviewSession(session)) return null;
    const sends = receipts(root, id);
    const pending = sends.filter(s => !s.delivered);
    const previous = sends[sends.length - pending.length - 1];
    const file = picking(root, id);
    const recovery = () => present(file) ? record(bytes(root, file)) : null;
    if (!pending.length) {
      if (!ended || !session.ended) return null;
      return withReviewWriter(root, () => {
        const interrupted = recovery();
        if (interrupted) checked(interrupted.ended === true);
        const { batch, claim } = remaining(root, session, interrupted, now);
        const data = resultFor(id, batch, previous, null);
        if (batch.notes.length || interrupted) publishPickup(root, id, batch, claim, path.join(sendsDir(root, id), 'ended.json'), Boolean(interrupted));
        return data;
      });
    }
    const interrupted = withReviewWriter(root, recovery);
    if (legacyPending(sends)) throw legacyError(Boolean(session.ended));
    const first = pending.find(s => s.round);
    checked(first);
    const rows: Receipt[] = [];
    if (interrupted) checked(positive(interrupted.through));
    for (const s of pending) {
      if (s.round && s.round !== first.round) break;
      rows.push(s);
      if (s.k === interrupted?.through) break;
    }
    if (interrupted) validateGroup(id, rows, interrupted);
    const claim = groupClaim(id, rows, interrupted && instant(interrupted.at) ? interrupted.at : isoMs(now));
    const batch = collect(root, session, previous, rows, pending.length > rows.length);
    const data = resultFor(id, batch, previous, claim.through, Boolean(session.ended), pending[rows.length]?.round === first.round);
    // Verification reads the immutable media without holding up edits in Studio.
    // While it ran, another waiter could have picked up a larger group, or a newer
    // send could have replaced the answer. Publish only against the same history.
    return withReviewWriter(root, () => {
      const latest = readSession(root, id);
      if (!isReviewSession(latest)) throw staleReview();
      const history = receipts(root, id);
      if (history[claim.through - 1]?.delivered) return null;
      if (jsonHash([session.review, session.ended, sends, interrupted]) !==
          jsonHash([latest.review, latest.ended, history, recovery()])) throw staleReview();
      publishPickup(root, id, batch, claim, path.join(sendPath(root, id, claim.through), 'delivered.json'), Boolean(interrupted));
      return data;
    });
  });
}

const markWords = (m: unknown) => (m === 'check' ? '✓ almost perfect' : m === 'x' ? '✗ not this' : '— between');
const TAG_LABELS = Object.fromEntries(REVIEW_TAGS);
/** 4.25 s reads "0:04.3"; 75 s "1:15.0". */
function clockText(s: unknown) {
  const t = Math.max(0, Math.round(Number(s) * 10) / 10);
  const m = Math.floor(t / 60);
  return `${m}:${(t - m * 60).toFixed(1).padStart(4, '0')}`;
}
const KIND_WORDS: Record<string, string> = { image: 'Image', animation: 'Animation', model: 'Model', audio: 'Audio', video: 'Video', font: 'Font', text: 'Text', palette: 'Palette' };
/** An item as the hand-over names it: what `itemLabel` and `anchorWords` read of it. */
type LabelledItem = { n: number; kind?: string; frames?: number; fps?: number; clips?: { name: string; frames: number }[]; duration?: number | null; lines?: number; colours?: { hex: string; name?: string }[] };
/** Where a note sits in its item: the frame, time, range, view or lines it is about. */
type NoteAnchor = { frame?: number; clip?: string; view?: { yaw: number; pitch: number; dist?: number }; time?: number; t0?: number; t1?: number; lines?: number[] };

/** "Animation 4 (8 frames @12 fps)", "Audio 6 (0:04.2)", "Image 3": an item as the hand-over names it. */
export function itemLabel(im: LabelledItem) {
  const kind = im.kind ?? 'image';
  const word = `${KIND_WORDS[kind] ?? 'Item'} ${im.n}`;
  if (kind === 'animation' && Number.isSafeInteger(im.frames)) return `${word} (${im.frames} frames @${im.fps} fps${im.clips?.length ? `; clips ${im.clips.map((c) => `"${c.name}" (${c.frames})`).join(', ')}` : ''})`;
  if ((kind === 'audio' || kind === 'video') && Number.isFinite(im.duration)) return `${word} (${clockText(im.duration)})`;
  if (kind === 'text' && Number.isSafeInteger(im.lines)) return `${word} (${im.lines} lines)`;
  if (kind === 'palette' && Array.isArray(im.colours)) return `${word} (${im.colours.length} colours: ${im.colours.slice(0, 32).map((c) => `${c.hex}${c.name ? ` ${c.name}` : ''}`).join(', ')}${im.colours.length > 32 ? ', …' : ''})`;
  return word;
}
/** Where a note sits in its item: "at frame 7/12", "at 0:03.2", "0:01.0-0:01.8", "view yaw 30° pitch 15°", "lines 12-14". */
export function anchorWords(at: NoteAnchor | null, im: Pick<LabelledItem, 'frames' | 'clips'> = {}) {
  if (!isRecord(at)) return '';
  if (Number.isSafeInteger(at.frame)) {
    const clip = at.clip ? im.clips?.find((c) => c.name === at.clip) : null;
    const total = clip ? clip.frames : im.frames;
    return `at frame ${at.frame}${total ? `/${total}` : ''}${at.clip ? ` of clip "${at.clip}"` : ''}`;
  }
  if (isRecord(at.view)) return `view yaw ${Math.round(at.view.yaw)}° pitch ${Math.round(at.view.pitch)}°${at.clip ? `, clip "${at.clip}"${Number.isFinite(at.time) ? ` at ${clockText(at.time)}` : ''}` : ''}`;
  if (Number.isFinite(at.time)) return `at ${clockText(at.time)}`;
  if (isFiniteNumber(at.t0) && isFiniteNumber(at.t1)) return at.t1 - at.t0 >= 0.05 ? `${clockText(at.t0)}-${clockText(at.t1)}` : `at ${clockText(at.t0)}`;
  if (Array.isArray(at.lines)) return at.lines[0] === at.lines[1] ? `line ${at.lines[0]}` : `lines ${at.lines[0]}-${at.lines[1]}`;
  return '';
}

/** The hand-over as text: per item its kind, check or X and every point of its notes (with where), then what to do next. */
export function handOverText(data: NonNullable<ReturnType<typeof reviewHandOver>>) {
  const lines = [`Look review (${data.scope}), round ${data.round}: ${data.state === 'sent' ? 'the player sent it' : 'the review ended, including remaining work without another send'}. Session ${data.session}.`];
  if (data.replacedLegacy) lines.push(`The owner replaced ${countOf(data.replacedLegacy.count, 'older send')} including ${countOf(data.replacedLegacy.overalls, 'overall comment')}. Only the fresh approval is included.`);
  for (const o of data.overall) lines.push(`Overall: "${o}"`);
  for (const im of data.images) {
    lines.push(`${itemLabel(im)} (round ${im.round}, ${im.title ?? im.state ?? path.posix.basename(im.source)}): ${markWords(im.mark)}${im.keep.length ? ` · keep: ${im.keep.join(', ')}` : ''}  [${im.file}]`);
    if (im.skipped?.length) lines.push(`  (frames left out, they could not be read: ${im.skipped.join(', ')})`);
    for (const n of im.notes) {
      const where = anchorWords(n.at, im);
      for (const [i, it] of (n.items ?? []).entries()) {
        const spot = it.mark ? it.mark.where ?? (Array.isArray(it.mark.box) ? markWhere(it.mark.box) : null) : null;
        const mark = it.mark ? ` [${it.mark.kind} ${it.mark.shape}${spot ? ` at ${spot}` : ''}]` : '';
        const tags = it.tags?.length ? ` (${it.tags.map((t) => TAG_LABELS[t] ?? t).join(', ')})` : '';
        lines.push(`  note ${n.n}.${i + 1}${where ? ` ${where}` : ''}${n.edited ? ' (edited)' : ''}${tags}${mark}: ${it.text || '(a mark, no words)'}`);
      }
      if (n.marked) lines.push(`  marks drawn on: ${n.marked}`);
    }
  }
  for (const n of data.other) for (const it of n.items ?? []) lines.push(`Note ${n.n} (no item): ${it.text}`);
  if (data.deleted.length) lines.push(`Deleted by the player: note ${data.deleted.join(', ')}.`);
  if (data.state === 'ended') lines.push('Confirm unsent changes with the owner in chat before using them.');
  else if (data.closed) lines.push('This review has ended. Confirm the sent decision with the owner before using it.');
  else {
    if (data.superseded) lines.push('The owner sent this round again. Collect the newer decision before replying.');
    else lines.push(`Answer this round with\npixelriver targets summary <file.md> --reply-to ${data.replyTo}`);
    lines.push(data.more ? `More feedback is waiting. Run pixelriver play wait --session ${data.session} before deciding.` :
      'Check pixelriver targets show for later sends and pixelriver turn for outstanding work before locking a choice.');
  }
  return lines.join('\n');
}

/** The next decision in Studio. Once sent, a change to a mark or note needs another Send. */
export function waitingReview(root: string, session: PlaySession | null | undefined): 'mark' | 'changed' | 'replace' | null {
  if (!isReviewSession(session) || session.ended) return null;
  const latest = session.review.rounds?.at(-1);
  if (!latest) return null;
  const since = Date.parse(latest.at);
  // A lock's time has whole seconds. One in the round's second counts as after it.
  const t = readTargets(root);
  if (t.ok && t.data?.locks?.some((l) => Date.parse(l.at) >= Math.floor(since / 1000) * 1000)) return null;
  const sends = readSends(root, session.id);
  if (legacyPending(sends)) return 'replace';
  const last = sends.at(-1);
  if (!last || (last.round === undefined ? Date.parse(last.at) < since : last.round !== latest.r)) return 'mark';
  const versions = last.seen?.notes;
  const approved = last.seen?.looks;
  if (!isRecord(versions) || !isRecord(approved)) return null;
  const notes = listNotes(root, session.id);
  if (notes.length !== Object.keys(versions).length || notes.some((note) => versions[String(note.n)] !== (note.rev ?? 1))) return 'changed';
  const looks = readLooks(root, session.id);
  for (const n of new Set([...Object.keys(approved), ...Object.keys(looks)])) {
    if (lookKey(looks[n]) !== (approved[n] ?? '')) return 'changed';
  }
  return null;
}

export function roundUnsent(root: string, session: PlaySession | null | undefined) {
  return waitingReview(root, session) !== null;
}
