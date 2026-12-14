// `sprite place`: a sprite seen at game scale. The sprite, scaled by a whole number with nearest-neighbour, is drawn in
// the middle of a capture of the game: the one given (--on), else the newest playtest run's screenshot (found as Home
// finds it), else a plain ground. With --frames (a sheet's frame data) the picture is itself a sheet that plays: one cell
// a frame, each the same piece of the ground with that frame drawn on it at the scale, and its frame data written beside
// it (`<out>.json`, the step's `clip` output: the frame times and loop of the clip), so a page plays the clip on its
// ground at the clip's own frame times. All the frames, unless the sheet would pass the SCALE_SIDE_MAX a side a placed
// picture may have (the notes say how many of how many). On a plain ground the picture says so in words above the ground
// ("no capture of the game yet", "plain ground at x<k>"), and the notes say how to give it a capture. What it makes is a
// picture of the sprite on a capture, not the running game; its data and its receipt say which ground it was. On a
// capture, where the game's scale may draw the sprite small, it also writes an inset (`<out>.inset.png`, the step's
// `inset` output): the sprite with a margin of its own size around it, enlarged by a whole number (nearest neighbour) to
// about INSET_ACROSS pixels across; for a clip the same piece of every cell as a sheet with its own frame data
// (`<out>.inset.json`, `insetClip`), which plays as the picture does. The scale, when not given, is the capture's short
// side over the game's pixel short side (pixelShortOf), rounded; 1 for a game with no pixel view; with no capture, a preview scale that draws the
// sprite about 128 pixels across (said so in its note: the game's scale is not known).
//
// Run alone it writes its one-step receipt (the step type sprite.place) as the other asset commands do; in a recipe run
// it hands its step record to the run's recorder instead. A placed picture is for review, not an asset of the game: it
// gets no provenance record, its step type is evidence (the Library leaves it out), and it never writes over the sprite
// or the capture.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pixelShortOf } from './compare.mts';
import { errorCode, errorMessage } from './guards.mts';
import { newestRunShot } from './home-data.mts';
import { CliError } from './output.mts';
import { toPosix } from './paths.mts';
import { decodePng, encodePng } from './png.mts';
import { hashBytes } from './recipes/hash.mts';
import { recordStep } from './recipes/recorder.mts';
import { sameFile } from './same-file.mts';
import { drawLabelBar, labelBarHeight } from './sheet.mts';
import { SCALE_SIDE_MAX, framesOf, readFrameFile } from './sprite-frames.mts';
import type { FrameData } from './sprite-frames.mts';
import type { StepRecorder } from './recipes/recorder.mts';
import type { StepFile } from './recipes/receipts.mts';

type Frame = { width: number; height: number; data: Uint8Array };
/** What the sprite was placed on. */
export type Ground = { kind: 'capture'; file: string; from: 'given' | 'newest playtest' } | { kind: 'plain'; why: string };

/** The plain ground's colour (a mid grey a sprite of any palette reads on) and how many sprite widths it is across. */
export const PLAIN_GROUND = Object.freeze({ rgb: [128, 128, 128], across: 3, min: 64 });
/** The largest whole-number scale (a capture of 4K over a pixel short side of 60). */
export const MAX_SCALE = 64;
/** With no capture, a sprite is drawn about this many pixels across, as the review pages preview it: large enough to judge. */
export const PREVIEW_ACROSS = 128;

/**
 * The scale a sprite is placed at when none is given: the capture's short side over the game's pixel short side, rounded
 * (at least 1), with where it came from; 1 when there is a capture and no pixel view. With no capture (a plain ground)
 * the game's scale is not known: a preview scale, the whole number that draws `art` (one frame of a clip, `across` its
 * row's width, held to the side a placed picture may have) about PREVIEW_ACROSS pixels across, so a small sprite reads.
 */
export function defaultScale(capture: { width: number; height: number } | null, pixelShort: number | null, art: { width: number; height: number; across?: number } | null = null): { scale: number; from: string } {
  if (!capture) {
    if (!art || art.width < 1 || art.height < 1) return { scale: 1, from: 'no capture, so 1' };
    const preview = Math.max(1, Math.floor(PREVIEW_ACROSS / Math.max(art.width, art.height)));
    const scale = Math.max(1, Math.min(preview, MAX_SCALE, Math.floor(SCALE_SIDE_MAX / Math.max(art.across ?? art.width, art.height))));
    return { scale, from: `no capture, so a preview scale: ${art.width}x${art.height} drawn about ${PREVIEW_ACROSS} pixels across (the game's scale is not known)` };
  }
  if (pixelShort === null || pixelShort <= 0) return { scale: 1, from: 'the game declares no pixel view, so 1' };
  const scale = Math.min(MAX_SCALE, Math.max(1, Math.round(Math.min(capture.width, capture.height) / pixelShort)));
  return { scale, from: `the capture's short side ${Math.min(capture.width, capture.height)} over the game's pixel short side ${pixelShort}` };
}

/**
 * A plain ground for a sprite at this scale: PLAIN_GROUND's grey, three scaled sprites across and down (at least 64 px),
 * no more than SCALE_SIDE_MAX a side unless the scaled sprite itself is larger; or of the `size` given.
 */
export function plainGround(sprite: { width: number; height: number }, scale: number, size: [number, number] | null = null): Frame {
  const side = (n: number) => Math.max(PLAIN_GROUND.min, Math.min(n * scale * PLAIN_GROUND.across, Math.max(n * scale, SCALE_SIDE_MAX)));
  const width = size ? size[0] : side(sprite.width);
  const height = size ? size[1] : side(sprite.height);
  const data = new Uint8Array(width * height * 4);
  const [r, g, b] = PLAIN_GROUND.rgb;
  for (let o = 0; o < data.length; o += 4) data.set([r, g, b, 255], o);
  return { width, height, data };
}

/**
 * The sprite scaled by `scale` (nearest-neighbour) drawn over the middle of `ground` (alpha over; the ground's own
 * pixels elsewhere): the picture, where the sprite's top left landed, and whether any of it fell outside.
 */
export function placeOn(sprite: Frame, ground: Frame, scale: number): { frame: Frame; at: [number, number]; clipped: boolean } {
  const data = new Uint8Array(ground.data);
  const sw = sprite.width * scale;
  const sh = sprite.height * scale;
  const x0 = Math.floor((ground.width - sw) / 2);
  const y0 = Math.floor((ground.height - sh) / 2);
  let clipped = false;
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const gx = x0 + x;
      const gy = y0 + y;
      const s = (Math.floor(y / scale) * sprite.width + Math.floor(x / scale)) * 4;
      const a = sprite.data[s + 3];
      if (gx < 0 || gy < 0 || gx >= ground.width || gy >= ground.height) {
        if (a > 0) clipped = true;
        continue;
      }
      if (a === 0) continue;
      const g = (gy * ground.width + gx) * 4;
      const ga = data[g + 3] / 255;
      const sa = a / 255;
      const outA = sa + ga * (1 - sa);
      for (let c = 0; c < 3; c++) data[g + c] = Math.round((sprite.data[s + c] * sa + data[g + c] * ga * (1 - sa)) / outA);
      data[g + 3] = Math.round(outA * 255);
    }
  }
  return { frame: { width: ground.width, height: ground.height, data }, at: [x0, y0], clipped };
}

/** The words a picture on a plain ground carries above it, and the scale of their bars. */
export const PLAIN_WORDS = Object.freeze({ first: 'no capture of the game yet', scale: 2 });
/** The words a plain ground carries at `scale`: the lines drawn, and the sentence the measures and notes say. */
export function plainWords(scale: number): { lines: string[]; phrase: string } {
  return { lines: [PLAIN_WORDS.first, `plain ground at x${scale}`], phrase: `${PLAIN_WORDS.first}: shown on a plain ground at x${scale}` };
}
/** The width the words' bars need for their longest line, whole at PLAIN_WORDS.scale. */
const wordsWidth = (lines: readonly string[]) => Math.max(...lines.map((l) => l.length)) * 6 * PLAIN_WORDS.scale + 6 * PLAIN_WORDS.scale;
/** The height the words' bars take above the ground. */
const wordsHeight = (lines: readonly string[]) => lines.length * labelBarHeight(PLAIN_WORDS.scale);

/** A picture with `lines` in label bars above it (the picture moved down, nothing of it covered); the same when there are none. */
export function wordsOver(frame: Frame, lines: readonly string[]): Frame {
  if (!lines.length) return frame;
  const top = wordsHeight(lines);
  const width = Math.max(frame.width, wordsWidth(lines));
  const out: Frame = { width, height: frame.height + top, data: new Uint8Array(width * (frame.height + top) * 4) };
  const [r, g, b] = PLAIN_GROUND.rgb;
  for (let o = 0; o < out.data.length; o += 4) out.data.set([r, g, b, 255], o);
  const x0 = Math.floor((width - frame.width) / 2);
  for (let y = 0; y < frame.height; y++) out.data.set(frame.data.subarray(y * frame.width * 4, (y + 1) * frame.width * 4), ((y + top) * width + x0) * 4);
  lines.forEach((line, i) => drawLabelBar(out, 0, i * labelBarHeight(PLAIN_WORDS.scale), width, line, PLAIN_WORDS.scale, PLAIN_WORDS.scale));
  return out;
}

/**
 * A clip as a sheet that plays on its ground: each frame (scaled by `scale`) on the same cell of the ground: the middle
 * of the capture, or a plain ground, some three frames across and down when that fits (less, down to the frame itself,
 * when the sheet would pass SCALE_SIDE_MAX a side), with `lines` above each cell on a plain ground. As many frames as fit
 * the side (at least one). Gives the sheet, its cell, its columns and rows, the frames placed, where a frame's top left
 * lands in its cell, and whether any frame fell outside its cell.
 */
export function clipOnGround(frames: readonly Frame[], capture: Frame | null, scale: number, lines: readonly string[]) {
  const fw = frames[0].width * scale;
  const fh = frames[0].height * scale;
  const top = wordsHeight(lines);
  const minW = lines.length ? wordsWidth(lines) : 1;
  const sizeAt = (k: number): [number, number] => capture
    ? [Math.min(capture.width, Math.max(fw, Math.round(fw * k))), Math.min(capture.height, Math.max(fh, Math.round(fh * k)))]
    : [Math.max(PLAIN_GROUND.min, Math.round(fw * k)), Math.max(PLAIN_GROUND.min, Math.round(fh * k))];
  const layout = (cw: number, ch: number, n: number) => {
    const cols = Math.min(n, Math.floor(SCALE_SIDE_MAX / cw));
    return cols >= 1 && Math.ceil(n / cols) * ch <= SCALE_SIDE_MAX ? { cols, rows: Math.ceil(n / cols) } : null;
  };
  let shown = frames.length;
  let size = sizeAt(1);
  let grid = null;
  for (const k of [3, 2, 1.5, 1]) {
    size = sizeAt(k);
    grid = layout(Math.max(size[0], minW), size[1] + top, shown);
    if (grid) break;
  }
  while (!grid && shown > 1) grid = layout(Math.max(size[0], minW), size[1] + top, --shown);
  const [gw, gh] = size;
  const piece: Frame = capture ? cropMiddle(capture, gw, gh) : plainGround({ width: 1, height: 1 }, 1, [gw, gh]);
  const cellW = Math.max(gw, minW);
  const cellH = gh + top;
  const { cols, rows } = grid ?? { cols: 1, rows: 1 };
  const sheet: Frame = { width: cols * cellW, height: rows * cellH, data: new Uint8Array(cols * cellW * rows * cellH * 4) };
  let at: [number, number] = [0, 0];
  let clipped = false;
  for (let i = 0; i < shown; i++) {
    const placed = placeOn(frames[i], piece, scale);
    clipped ||= placed.clipped;
    const cell = wordsOver(placed.frame, lines);
    at = [placed.at[0] + Math.floor((cell.width - placed.frame.width) / 2), placed.at[1] + top];
    const x0 = (i % cols) * cellW;
    const y0 = Math.floor(i / cols) * cellH;
    for (let y = 0; y < cell.height; y++) sheet.data.set(cell.data.subarray(y * cell.width * 4, (y + 1) * cell.width * 4), ((y0 + y) * sheet.width + x0) * 4);
  }
  return { sheet, cell: { width: cellW, height: cellH }, cols, rows, shown, at, clipped };
}

/** The middle `w` x `h` of a picture (both at most its own). */
function cropMiddle(f: Frame, w: number, h: number): Frame {
  const x0 = Math.floor((f.width - w) / 2);
  const y0 = Math.floor((f.height - h) / 2);
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) data.set(f.data.subarray(((y0 + y) * f.width + x0) * 4, ((y0 + y) * f.width + x0 + w) * 4), y * w * 4);
  return { width: w, height: h, data };
}

/** About how many pixels across an inset is drawn: large enough to judge a sprite a capture shows small. */
export const INSET_ACROSS = 480;

/**
 * The piece of a picture around a box (a sprite, or one frame, where it was drawn): the box with a margin of its own size
 * on each side, held to the picture; and the whole number that enlarges that piece to about INSET_ACROSS pixels across
 * (never less than 1, and held to SCALE_SIDE_MAX a side once `across` pieces sit side by side).
 */
export function insetBox(picture: { width: number; height: number }, at: readonly [number, number], size: readonly [number, number], across = 1): { box: [number, number, number, number]; k: number } {
  const [w, h] = size;
  const x0 = Math.max(0, at[0] - w);
  const y0 = Math.max(0, at[1] - h);
  const x1 = Math.min(picture.width, at[0] + 2 * w);
  const y1 = Math.min(picture.height, at[1] + 2 * h);
  const bw = Math.max(1, x1 - x0);
  const bh = Math.max(1, y1 - y0);
  const k = Math.max(1, Math.min(Math.round(INSET_ACROSS / Math.max(bw, bh)), Math.floor(SCALE_SIDE_MAX / Math.max(bw * across, bh))));
  return { box: [x0, y0, bw, bh], k };
}

/** A piece of a picture (x, y, width, height) enlarged by a whole number, nearest neighbour. */
export function enlargedPiece(f: Frame, [x0, y0, w, h]: readonly [number, number, number, number], k: number): Frame {
  const out: Frame = { width: w * k, height: h * k, data: new Uint8Array(w * k * h * k * 4) };
  for (let y = 0; y < h * k; y++) {
    for (let x = 0; x < w * k; x++) {
      const s = ((y0 + Math.floor(y / k)) * f.width + x0 + Math.floor(x / k)) * 4;
      out.data.set(f.data.subarray(s, s + 4), (y * out.width + x) * 4);
    }
  }
  return out;
}

/**
 * The inset of a placed picture: the sprite with a margin of its own size around it, enlarged by a whole number to
 * about INSET_ACROSS pixels across (insetBox), so a sprite a capture shows small can be judged where it stands. For a
 * clip, the same piece of every cell as a sheet (its first cell the first frame) with its own frame data (`data`), which
 * plays as the placed picture does. `scale` the whole number it was enlarged by; `box` the piece (of one cell, for a
 * clip) it shows.
 */
export function insetOf(picture: Frame, at: readonly [number, number], size: readonly [number, number], clip: FrameData | null): { frame: Frame; scale: number; box: [number, number, number, number]; data: FrameData | null } {
  if (!clip) {
    const { box, k } = insetBox(picture, at, size);
    return { frame: enlargedPiece(picture, box, k), scale: k, box, data: null };
  }
  const cell = { width: clip.frameWidth, height: clip.frameHeight };
  const { box, k } = insetBox(cell, at, size, Math.min(clip.frames, clip.cols));
  const [, , bw, bh] = box;
  const cols = Math.max(1, Math.min(clip.frames, Math.floor(SCALE_SIDE_MAX / (bw * k))));
  const rows = Math.ceil(clip.frames / cols);
  const sheet: Frame = { width: cols * bw * k, height: rows * bh * k, data: new Uint8Array(cols * bw * k * rows * bh * k * 4) };
  for (let i = 0; i < clip.frames; i++) {
    const cx = (i % clip.cols) * cell.width;
    const cy = Math.floor(i / clip.cols) * cell.height;
    const piece = enlargedPiece(picture, [cx + box[0], cy + box[1], bw, bh], k);
    const x0 = (i % cols) * piece.width;
    const y0 = Math.floor(i / cols) * piece.height;
    for (let y = 0; y < piece.height; y++) sheet.data.set(piece.data.subarray(y * piece.width * 4, (y + 1) * piece.width * 4), ((y0 + y) * sheet.width + x0) * 4);
  }
  const data: FrameData = { frameWidth: bw * k, frameHeight: bh * k, frames: clip.frames, cols, rows, durationsMs: [...clip.durationsMs], loop: clip.loop, anchor: { x: (clip.anchor.x - box[0]) * k, y: (clip.anchor.y - box[1]) * k } };
  return { frame: sheet, scale: k, box, data };
}

/** A PNG read whole, or a refusal naming it. */
function readPng(file: string, shown: string): Frame {
  try {
    return decodePng(readFileSync(file));
  } catch (err) {
    throw new CliError(`${shown}: ${errorCode(err) === 'ENOENT' ? 'no such file' : errorMessage(err)}`, 1, { error: { code: 'file-unreadable', fix: 'name a PNG file that is there' } });
  }
}

/** The line that says how to give a placed picture a capture, run alone (a recipe run passes its own). */
export const PLACE_NEXT = 'next: run the game once with pixelriver playtest for a capture (placed on the newest), or pass --on <capture.png>';

/**
 * Place a sprite and write the picture (`out`, a PNG): on `on` when given, else on the newest playtest screenshot of the
 * project, else on a plain ground. `scale` (a whole number from 1 to 64) or the default scale. With `frames`, the
 * picture is a sheet of the clip on its ground and its frame data is written beside it (`<out>.json`). Records its step
 * (its receipt, or the run's recorder) and returns what it did. `project` is the game's root, or null outside a project;
 * `next`: the line that says how to give it a capture, said when it has none.
 */
export function placeSprite({ sprite, out, on = null, scale = null, frames = null, project, cwd, recorder, next = PLACE_NEXT, inset = true }: { sprite: string; out: string; on?: string | null; scale?: number | null; frames?: string | null; project: string | null; cwd: string; recorder?: StepRecorder; next?: string; inset?: boolean }) {
  const startedAt = new Date();
  const rel = (f: string) => {
    const r = path.relative(cwd, f);
    return toPosix(r && !r.startsWith('..') && !path.isAbsolute(r) ? r : f);
  };
  if (scale !== null && (!Number.isInteger(scale) || scale < 1 || scale > MAX_SCALE)) throw new CliError(`--scale must be a whole number from 1 to ${MAX_SCALE}`, 2);
  const spriteFile = path.resolve(cwd, sprite);
  const outFile = path.resolve(cwd, out);
  if (path.extname(outFile).toLowerCase() !== '.png') throw new CliError('--out is the placed picture: a .png file', 2);
  if (sameFile(outFile, spriteFile)) throw new CliError('--out must not be the sprite: keep the original', 2);
  const framesFile = frames !== null ? path.resolve(cwd, frames) : null;
  if (framesFile !== null && sameFile(outFile, framesFile)) throw new CliError('--out must not be the frame data: name a new file', 2);
  // a clip's frame data beside the picture: never the sprite's own frame data
  const clipFile = framesFile !== null ? outFile.replace(/\.png$/i, '.json') : null;
  if (clipFile !== null && framesFile !== null && sameFile(clipFile, framesFile)) throw new CliError(`--out writes its frame data to ${rel(clipFile)}, which is the clip's own frame data: name another --out`, 2);
  const drawn = readPng(spriteFile, rel(spriteFile));
  const clip = framesFile !== null ? clipFrames(drawn, readFrameFile(framesFile, rel(framesFile)), rel(spriteFile)) : null;
  // the ground: the capture given, else the newest playtest screenshot, else a plain one
  const newest = on === null && project !== null ? newestRunShot(project) : null;
  const captureFile = on !== null ? path.resolve(cwd, on) : newest && project !== null ? path.join(project, newest.file) : null;
  // the capture is evidence of the game as it ran: never written over
  if (captureFile !== null && sameFile(outFile, captureFile)) throw new CliError(`--out must not be the capture it is placed on (${rel(captureFile)}): name a new file`, 2);
  const capture = captureFile !== null ? readPng(captureFile, rel(captureFile)) : null;
  const short = capture && project !== null ? (pixelShortOf(project)?.short ?? null) : null;
  // with no capture, the preview scale is worked out from the sprite (a clip's one frame)
  const art0 = clip ? { width: clip.frames[0].width, height: clip.frames[0].height } : { width: drawn.width, height: drawn.height };
  const chosen = scale !== null ? { scale, from: 'given' } : defaultScale(capture, short, art0);
  const ground: Ground = captureFile !== null ? { kind: 'capture', file: rel(captureFile), from: on !== null ? 'given' : 'newest playtest' } : { kind: 'plain', why: project === null ? 'not in a game project, so no playtest capture to read' : 'the game has no playtest screenshot yet (pixelriver playtest makes one)' };
  // the sprite or one frame at the scale is held to the side a scale may write, before any of it is drawn
  const across = clip ? clip.frames[0].width : drawn.width;
  const down = clip ? clip.frames[0].height : drawn.height;
  if (Math.max(across, down) * chosen.scale > SCALE_SIDE_MAX) throw new CliError(`${clip ? 'one frame' : 'the sprite'} (${across}x${down}) at ${chosen.scale}x is ${across * chosen.scale}x${down * chosen.scale}, more than the ${SCALE_SIDE_MAX} pixels a side a placed picture may be`, 1, { error: { code: 'scale-too-large', fix: 'a smaller --scale' } });
  // a plain ground says so on the picture, above the ground
  const words = ground.kind === 'plain' ? plainWords(chosen.scale) : null;
  const lines = words ? words.lines : [];
  let picture: Frame;
  let at: [number, number];
  let clipped: boolean;
  let shown = 0;
  let clipText: string | null = null;
  let clipData: FrameData | null = null;
  if (clip) {
    const c = clipOnGround(clip.frames, capture, chosen.scale, lines);
    picture = c.sheet;
    at = c.at;
    clipped = c.clipped;
    shown = c.shown;
    // the sheet's own frame data: its cells, the clip's frame times and loop, and the anchor where it lands in a cell
    const data: FrameData = { frameWidth: c.cell.width, frameHeight: c.cell.height, frames: c.shown, cols: c.cols, rows: c.rows, durationsMs: clip.data.durationsMs.slice(0, c.shown), loop: clip.data.loop, anchor: { x: c.at[0] + clip.data.anchor.x * chosen.scale, y: c.at[1] + clip.data.anchor.y * chosen.scale } };
    clipData = data;
    clipText = `${JSON.stringify(data, null, 2)}\n`;
  } else {
    const placed = placeOn(drawn, capture ?? plainGround(drawn, chosen.scale), chosen.scale);
    picture = wordsOver(placed.frame, lines);
    at = [placed.at[0] + Math.floor((picture.width - placed.frame.width) / 2), placed.at[1] + (picture.height - placed.frame.height)];
    clipped = placed.clipped;
  }
  // on a capture a sprite is drawn at the game's scale and may be small in it: an inset beside the picture shows it
  // enlarged where it stands (a clip's every frame, as a sheet that plays)
  const close = inset && ground.kind === 'capture' ? insetOf(picture, at, [across * chosen.scale, down * chosen.scale], clipData) : null;
  const insetFile = close ? outFile.replace(/\.png$/i, '.inset.png') : null;
  const insetClipFile = close?.data ? outFile.replace(/\.png$/i, '.inset.json') : null;
  for (const f of [insetFile, insetClipFile]) {
    if (f !== null && (sameFile(f, spriteFile) || (framesFile !== null && sameFile(f, framesFile)) || (captureFile !== null && sameFile(f, captureFile)))) throw new CliError(`--out writes its inset to ${rel(f)}, which is one of the files it reads: name another --out`, 2);
  }
  mkdirSync(path.dirname(outFile), { recursive: true });
  const written = encodePng(picture);
  writeFileSync(outFile, written);
  if (clipFile !== null && clipText !== null) writeFileSync(clipFile, clipText);
  const insetBytes = close && insetFile !== null ? encodePng(close.frame) : null;
  if (insetBytes && insetFile !== null) writeFileSync(insetFile, insetBytes);
  const insetText = close?.data ? `${JSON.stringify(close.data, null, 2)}\n` : null;
  if (insetText !== null && insetClipFile !== null) writeFileSync(insetClipFile, insetText);
  // what it was placed on, said where the picture is shown (the run's notes and the step's details)
  const what = clip ? `the clip, ${shown} of its ${clip.frames.length} frames as a sheet that plays at its frame times` : 'the sprite';
  const groundNote = ground.kind === 'capture'
    ? `a picture of ${what} at ${chosen.scale}x on a capture of the game (${ground.file}), not the running game`
    : `a picture of ${what} (${clip ? `each ${clip.frames[0].width}x${clip.frames[0].height}` : `${drawn.width}x${drawn.height}`} at its true size) at ${chosen.scale}x on a plain ground${scale === null && chosen.scale > 1 ? ' (a preview scale: the game\'s scale is not known)' : ''}, not on the game: ${ground.why}`;
  const notes: string[] = [...(words ? [words.phrase] : []), groundNote];
  if (clip && shown < clip.frames.length) notes.push(`${shown} of ${clip.frames.length} frames fit the ${SCALE_SIDE_MAX} pixels a side a placed picture may have at ${chosen.scale}x: the rest are left out${chosen.scale > 1 ? ' (a smaller --scale shows more)' : ''}`);
  if (clipped) notes.push(`the ${clip ? 'frame' : 'sprite'} at ${chosen.scale}x is larger than the capture, so part of it fell outside: pass a smaller --scale`);
  if (close) notes.push(`an inset beside it (${insetFile !== null ? rel(insetFile) : 'inset'}): the ${clip ? 'frames' : 'sprite'} with a margin of ${clip ? 'their' : 'its'} own size around, enlarged ${close.scale}x${clip ? ', a sheet that plays as the picture does' : ''}, so a small sprite can be judged where it stands`);
  if (words) notes.push(next);
  const inputs: StepFile[] = [{ name: 'sprite', file: spriteFile }, ...(captureFile !== null ? [{ name: 'capture', file: captureFile }] : []), ...(framesFile !== null ? [{ name: 'frames', file: framesFile }] : [])];
  const frameInfo = clip ? { placed: shown, of: clip.frames.length } : null;
  const receipt = recordStep(project, {
    type: 'sprite.place',
    options: { scale: chosen.scale },
    asked: scale !== null ? ['scale'] : [],
    inputs,
    outputs: [
      { name: 'placed', file: outFile, hash: hashBytes(written, outFile), bytes: written.length },
      ...(clipFile !== null && clipText !== null ? [{ name: 'clip', file: clipFile, hash: hashBytes(Buffer.from(clipText), clipFile), bytes: Buffer.byteLength(clipText) }] : []),
      ...(insetBytes && insetFile !== null ? [{ name: 'inset', file: insetFile, hash: hashBytes(insetBytes, insetFile), bytes: insetBytes.length }] : []),
      ...(insetText !== null && insetClipFile !== null ? [{ name: 'insetClip', file: insetClipFile, hash: hashBytes(Buffer.from(insetText), insetClipFile), bytes: Buffer.byteLength(insetText) }] : []),
    ],
    details: {
      ground, scaleFrom: chosen.from, at, size: [picture.width, picture.height], sprite: [across, down], clipped, note: groundNote, ...(frameInfo ? { frames: frameInfo } : {}),
      // the inset: the whole number it enlarges by and the piece of the picture (of one cell, for a clip) it shows
      ...(close ? { inset: { scale: close.scale, box: close.box } } : {}),
      // the words the Workshop shows with the picture, and the way to a capture
      ...(words ? { labels: { placed: words.phrase }, next } : close ? { labels: { inset: `close up ×${close.scale}` } } : {}),
    },
    startedAt,
  }, {}, recorder);
  if (receipt.note) notes.push(receipt.note);
  return { sprite: rel(spriteFile), out: rel(outFile), clip: clipFile !== null && clipText !== null ? rel(clipFile) : null, inset: insetBytes && insetFile !== null ? rel(insetFile) : null, ground, scale: chosen.scale, scaleFrom: chosen.from, at, size: [picture.width, picture.height], clipped, frames: frameInfo, words: words ? words.phrase : null, receipt: receipt.run, notes };
}

/** A sheet's frames by its frame data, with the data. Refused when the sheet is not the size its data says. */
export function clipFrames(sheet: Frame, data: FrameData, shown: string): { frames: Frame[]; data: FrameData } {
  const rows = Math.ceil(data.frames / data.cols);
  const frames = sheet.width === data.cols * data.frameWidth && sheet.height === rows * data.frameHeight && data.rows === rows ? framesOf(sheet, data) : null;
  if (!frames) throw new CliError(`${shown} is ${sheet.width}x${sheet.height}, and its frame data says ${data.frames} frames of ${data.frameWidth}x${data.frameHeight} in ${data.cols} x ${data.rows} cells (${data.cols * data.frameWidth}x${data.rows * data.frameHeight}): they do not match`, 1, { error: { code: 'frame-data-invalid', fix: 'name the sheet and the frame data pixelriver sprite frames wrote together' } });
  return { frames, data };
}
