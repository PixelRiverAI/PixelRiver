// The frame tools behind `pixelriver sprite frames`, `sprite scale`, `sprite check --frames` and `sprite place --frames`:
// cutting a strip of poses into frames, cleaning model output on one shared art-pixel size, registering the frames on
// one ground, packing them as a sheet with its frame data, checking a clip, and whole-number enlargement. Pure functions
// on decoded RGBA frames (see png.mts), and the reader of a frame-data file; a refusal is a CliError that says what was
// found and names the flags that are the ways on.
import { readFileSync } from 'node:fs';
import { sheetFromFrames } from './gif.mts';
import { errorCode } from './guards.mts';
import { CliError } from './output.mts';
import {
  ALPHA_THRESHOLD, DEFAULT_MERGE, checkSprite, emptyPicture, isNoisy, cleanSprite, cropFrame, detectGrid, fitCell, hex, mergeAcross, nearSize, shrinkArt, oklab, padFrame, poseCell, poseGrid, snapToPalette, subjectBox,
} from './sprite.mts';
import { armsPose } from './subject-pose.mts';
import type { PoseRead } from './subject-pose.mts';

export type Rgba = { width: number; height: number; data: Uint8Array };
export type Box = { x: number; y: number; width: number; height: number };
/** How frames are registered in their cells: each on its own feet, one ground for the set, centred, or as drawn. */
export type FrameAnchor = 'bottom' | 'ground' | 'centre' | 'keep';
export const FRAME_ANCHORS: readonly FrameAnchor[] = ['bottom', 'ground', 'centre', 'keep'];
/** How a strip of poses is cut: at the empty columns between them, or into equal cells. */
export type FrameCut = 'gutters' | 'cells';
export const FRAME_CUTS: readonly FrameCut[] = ['gutters', 'cells'];
/** The most frames a strip or a list of frames is cut into, and the fewest. */
export const MIN_FRAMES = 2;
export const MAX_FRAMES = 64;
/** The longest side `sprite scale` writes, and the longest side `sprite place` scales a sprite or a row of frames to. */
export const SCALE_SIDE_MAX = 4096;
/** The most frames `sprite check --count` may ask for, and so the most frame data may hold. */
export const MAX_CHECK_FRAMES = 4096;
/** The most pixels the sources of one clip may hold together, read from their headers before any is decoded. */
export const MAX_SOURCE_PIXELS = 100_000_000;

/** A refusal with its code and the ways on. */
const refuse = (message: string, code: string, fix: string, extra: Record<string, unknown> = {}) => new CliError(message, 1, { ...extra, error: { code, fix } });
const wh = (v: readonly number[]) => v.join('x');
/** The largest and the smallest of a list, read one by one (a spread of a long list overflows the call stack). */
const maxOf = (xs: readonly number[]) => xs.reduce((a, b) => (b > a ? b : a), Number.NEGATIVE_INFINITY);
const minOf = (xs: readonly number[]) => xs.reduce((a, b) => (b < a ? b : a), Number.POSITIVE_INFINITY);
const isOpaque = (d: Uint8Array, o: number) => d[o + 3] >= ALPHA_THRESHOLD;

// --- the background --------------------------------------------------------------------------------------------------

/** How near a pixel must be to the matte's colour to be cleared (as clearBackground's tolerance). */
const MATTE_TOLERANCE = 48;
/** The share of the opaque border pixels within MATTE_TOLERANCE of one colour for that colour to be a matte. */
const MATTE_SHARE = 0.98;
/** The share of the border ring that must be opaque for its colour to count. */
const MATTE_MIN_RING = 0.05;

/**
 * The strip with its matte made transparent: a flat colour behind the poses, opaque (a plain background) or a soft
 * haze over a transparent canvas, read from the opaque pixels of the border ring (2% of the short side, at least 2 px)
 * when at least MATTE_MIN_RING of the ring is opaque, on two opposite sides (a pose touching one edge is no matte), and
 * MATTE_SHARE of it lies within MATTE_TOLERANCE of its mean colour (twice that for a semi-transparent pixel: a haze).
 * Every pixel near that colour joined to the edge through such pixels or transparent ones is cleared; what the poses
 * enclose stays. `background` is the colour as a hex, null when there is no matte. `colour`: the matte's colour found
 * otherwise (pixel subject's main border colour): cleared the same way, from the edge.
 */
export function clearMatte(frame: Rgba, { colour = null }: { colour?: readonly number[] | null } = {}): { frame: Rgba; background: string | null; cleared: number } {
  const { width, height, data } = frame;
  const none = { frame, background: null, cleared: 0 };
  if (colour) return floodMatte(frame, colour);
  if (Math.min(width, height) < 4) return none;
  const t = Math.max(2, Math.round(Math.min(width, height) * 0.02));
  const ring: number[] = [];
  const sum = [0, 0, 0];
  const sides = { left: false, right: false, top: false, bottom: false };
  let total = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x >= t && x < width - t && y >= t && y < height - t) continue;
      total += 1;
      const o = (y * width + x) * 4;
      if (!isOpaque(data, o)) continue;
      ring.push(o);
      for (let c = 0; c < 3; c++) sum[c] += data[o + c];
      if (x < t) sides.left = true;
      if (x >= width - t) sides.right = true;
      if (y < t) sides.top = true;
      if (y >= height - t) sides.bottom = true;
    }
  }
  if (ring.length < Math.max(16, MATTE_MIN_RING * total) || !((sides.left && sides.right) || (sides.top && sides.bottom))) return none;
  const bg = sum.map((s) => s / ring.length);
  // a haze is soft: its semi-transparent pixels may stray twice as far from its mean colour (one model strip's white
  // haze ran from #e1e1e1 to #fbfbfb); a pose's own opaque pixels are held to the flat tolerance
  const near = (o: number) => Math.abs(data[o] - bg[0]) + Math.abs(data[o + 1] - bg[1]) + Math.abs(data[o + 2] - bg[2]) <= (data[o + 3] === 255 ? MATTE_TOLERANCE : 2 * MATTE_TOLERANCE);
  if (ring.filter(near).length < MATTE_SHARE * ring.length) return none;
  return floodMatte(frame, bg);
}

/** The pixels near the matte colour `bg` (clearMatte's tolerances) joined to the edge, cleared. */
function floodMatte(frame: Rgba, bg: readonly number[]): { frame: Rgba; background: string; cleared: number } {
  const { width, height, data } = frame;
  const near = (o: number) => Math.abs(data[o] - bg[0]) + Math.abs(data[o + 1] - bg[1]) + Math.abs(data[o + 2] - bg[2]) <= (data[o + 3] === 255 ? MATTE_TOLERANCE : 2 * MATTE_TOLERANCE);
  const N = width * height;
  const out = new Uint8Array(data);
  const seen = new Uint8Array(N);
  const stack: number[] = [];
  const push = (p: number) => {
    const o = p * 4;
    if (seen[p] || (isOpaque(data, o) && !near(o))) return;
    seen[p] = 1;
    stack.push(p);
  };
  for (let x = 0; x < width; x++) {
    push(x);
    push(N - width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    push(y * width);
    push(y * width + width - 1);
  }
  let cleared = 0;
  while (stack.length) {
    const p = stack.pop()!;
    if (out[p * 4 + 3] !== 0) {
      out.fill(0, p * 4, p * 4 + 4);
      if (isOpaque(data, p * 4)) cleared += 1;
    }
    const x = p % width;
    if (x > 0) push(p - 1);
    if (x + 1 < width) push(p + 1);
    if (p >= width) push(p - width);
    if (p + width < N) push(p + width);
  }
  return { frame: { width, height, data: out }, background: hex((Math.round(bg[0]) << 16) | (Math.round(bg[1]) << 8) | Math.round(bg[2])), cleared };
}

// --- cutting a strip -------------------------------------------------------------------------------------------------

/** A span of columns of a strip: where it starts and how wide it is. */
export type Span = { x: number; width: number };
/** A run of columns that hold opaque pixels, and how many opaque pixels it holds. */
type Run = Span & { mass: number };
/** A pose whose opaque pixels are under this share of the heaviest run's is a part (a spark, a hat), not a pose. */
const PART_SHARE = 0.2;

/** The runs of columns with an opaque pixel, left to right. */
export function opaqueRuns(strip: Rgba): Run[] {
  const { width, height, data } = strip;
  const mass = new Array<number>(width).fill(0);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (isOpaque(data, (y * width + x) * 4)) mass[x] += 1;
  const runs: Run[] = [];
  let start = -1;
  let sum = 0;
  for (let x = 0; x <= width; x++) {
    const on = x < width && mass[x] > 0;
    if (on && start < 0) {
      start = x;
      sum = 0;
    }
    if (on) sum += mass[x];
    if (!on && start >= 0) {
      runs.push({ x: start, width: x - start, mass: sum });
      start = -1;
    }
  }
  return runs;
}

const spanText = (s: Span) => `${s.x}-${s.x + s.width - 1}`;

/**
 * The poses of a strip by the empty columns between them: the runs of columns that hold opaque pixels, a run under
 * PART_SHARE of the heaviest one's pixels being a part (a spark, a dropped hat) joined to the nearest pose. Refused
 * (`frames-count-mismatch`) when it does not find exactly `count` poses, saying how many it found and where.
 */
export function cutGutters(strip: Rgba, count: number): { poses: Span[]; parts: Span[] } {
  const runs = opaqueRuns(strip);
  const heaviest = Math.max(0, ...runs.map((r) => r.mass));
  const whole = runs.filter((r) => r.mass >= PART_SHARE * heaviest);
  const parts = runs.filter((r) => r.mass < PART_SHARE * heaviest);
  if (whole.length !== count) {
    const found = whole.length;
    const where = found ? ` (columns ${whole.map(spanText).join(', ')})` : '';
    const joined = found === 1 && count > 1 ? '; something joins them across the gaps: a ground line, a shadow, a haze or a limb reaching into the next pose' : '';
    const ways = [
      ...(found >= MIN_FRAMES && found <= MAX_FRAMES ? [`if the strip holds ${found} poses, --count ${found}`] : []),
      `--cut cells cuts ${count} equal cells (right only when each pose sits in its own equal cell)`,
      'or pick another take, or paint again',
    ];
    throw refuse(`found ${found} ${found === 1 ? 'pose' : 'poses'} between empty columns${where}${parts.length ? ` and ${parts.length} small ${parts.length === 1 ? 'part' : 'parts'}` : ''}, not the ${count} asked${joined}`, 'frames-count-mismatch', ways.join('; '), { found: whole.map(({ x, width }) => ({ x, width })), asked: count });
  }
  const poses: Span[] = whole.map(({ x, width }) => ({ x, width }));
  for (const p of parts) {
    // the pose whose columns lie nearest the part
    let at = 0;
    let gap = Infinity;
    poses.forEach((s, i) => {
      const d = p.x >= s.x + s.width ? p.x - (s.x + s.width) : s.x - (p.x + p.width);
      if (d < gap) {
        gap = d;
        at = i;
      }
    });
    const s = poses[at];
    const x0 = Math.min(s.x, p.x);
    poses[at] = { x: x0, width: Math.max(s.x + s.width, p.x + p.width) - x0 };
  }
  return { poses, parts: parts.map(({ x, width }) => ({ x, width })) };
}

/** The cut lines (between cell i and i+1, numbered from 1) that have the subject on both sides in one row. */
export function cutThrough(strip: Rgba, spans: readonly Span[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < spans.length; i++) {
    const x = spans[i].x;
    if (x <= 0 || x >= strip.width) continue;
    for (let y = 0; y < strip.height; y++) {
      if (isOpaque(strip.data, (y * strip.width + x - 1) * 4) && isOpaque(strip.data, (y * strip.width + x) * 4)) {
        out.push(i);
        break;
      }
    }
  }
  return out;
}

/** The share of the border ring that is opaque, over which a background that is not flat is refused. */
const OPAQUE_RING = 0.5;
/**
 * Refuse (`background-not-flat`) a source whose border is mostly opaque and is no one colour (clearMatte found no matte):
 * a gradient, a scene or a noisy ground behind the poses, which nothing here takes away.
 */
function notFlat(img: Rgba, what: string) {
  const { width, height, data } = img;
  const t = Math.max(2, Math.round(Math.min(width, height) * 0.02));
  let ring = 0;
  let opaque = 0;
  const sum = [0, 0, 0];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x >= t && x < width - t && y >= t && y < height - t) continue;
      ring += 1;
      const o = (y * width + x) * 4;
      if (!isOpaque(data, o)) continue;
      opaque += 1;
      for (let c = 0; c < 3; c++) sum[c] += data[o + c];
    }
  }
  if (!ring || opaque < OPAQUE_RING * ring) return;
  const mean = sum.map((v) => v / opaque);
  let near = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (x >= t && x < width - t && y >= t && y < height - t) continue;
    const o = (y * width + x) * 4;
    if (isOpaque(data, o) && Math.abs(data[o] - mean[0]) + Math.abs(data[o + 1] - mean[1]) + Math.abs(data[o + 2] - mean[2]) <= MATTE_TOLERANCE) near += 1;
  }
  throw refuse(`${what} has an opaque background that is not one colour: ${Math.round((opaque / ring) * 100)}% of its border is opaque, and ${Math.round((near / opaque) * 100)}% of that is near its mean colour (a flat background is ${Math.round(MATTE_SHARE * 100)}%), so the poses cannot be told from it`, 'background-not-flat', 'paint it again on a transparent or one flat colour background (pixelriver image --transparent), or pick another take');
}

/** A subject check's finding: its code and what was found. */
export type SubjectFinding = { code: 'subject-none' | 'subject-several' | 'ground-not-flat' | 'subject-cut'; message: string; count?: number; edges?: string[] };
/**
 * Where the subject was found: its box in the picture, and the ground it stands on; `pose`, how its arms are held
 * (subject-pose.mts armsPose), read when there is one subject, else null.
 */
export type SubjectRead = { subjects: number; box: Box | null; ground: 'transparent' | string; findings: SubjectFinding[]; pose: PoseRead | null };

/** The share of the border's opaque pixels near its main colour for that colour to be the picture's ground. */
const GROUND_SHARE = 0.5;

/**
 * The main colour of a picture's opaque border (the frame tools' ring: 2% of the short side, at least 2 px) and the share
 * of the opaque border near it (MATTE_TOLERANCE); null when under OPAQUE_RING of the ring is opaque (a transparent
 * ground). The ground is judged where the subject is not: a subject that reaches into the border only lowers the share.
 */
function borderColour(img: Rgba): { colour: number[]; share: number } | null {
  const { width, height, data } = img;
  const t = Math.max(2, Math.round(Math.min(width, height) * 0.02));
  const ring: number[] = [];
  let total = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x >= t && x < width - t && y >= t && y < height - t) continue;
      total += 1;
      const o = (y * width + x) * 4;
      if (isOpaque(data, o)) ring.push(o);
    }
  }
  // a border mostly transparent is a transparent ground (a subject crossing the edge makes part of it opaque)
  if (!ring.length || ring.length < OPAQUE_RING * total) return null;
  // the most common colour, by buckets of 16 levels a channel, then the mean of the ring near that bucket's own mean
  const buckets = new Map<number, number[]>();
  for (const o of ring) {
    const key = ((data[o] >> 4) << 8) | ((data[o + 1] >> 4) << 4) | (data[o + 2] >> 4);
    const b = buckets.get(key) ?? [0, 0, 0, 0];
    for (let c = 0; c < 3; c++) b[c] += data[o + c];
    b[3] += 1;
    buckets.set(key, b);
  }
  const top = [...buckets.values()].reduce((a, b) => (b[3] > a[3] ? b : a));
  const centre = [top[0] / top[3], top[1] / top[3], top[2] / top[3]];
  const isNear = (o: number, c: readonly number[]) => Math.abs(data[o] - c[0]) + Math.abs(data[o + 1] - c[1]) + Math.abs(data[o + 2] - c[2]) <= MATTE_TOLERANCE;
  const near = ring.filter((o) => isNear(o, centre));
  const colour = [0, 1, 2].map((c) => near.reduce((s, o) => s + data[o + c], 0) / near.length);
  // and the band just inside the ring (as wide again, twice): a frame drawn round the picture is no ground
  let band = 0;
  let bandNear = 0;
  for (let y = t; y < height - t; y++) {
    for (let x = t; x < width - t; x++) {
      if (x >= 3 * t && x < width - 3 * t && y >= 3 * t && y < height - 3 * t) continue;
      band += 1;
      if (isNear((y * width + x) * 4, colour)) bandNear += 1;
    }
  }
  return { colour, share: Math.min(near.length / ring.length, band ? bandNear / band : 1) };
}

/** The subject's box: the opaque pixels of the columns of its runs, in the rows of its runs (a speck away from it is left out). */
function subjectBoxOf(f: Rgba, spans: readonly Span[]): Box | null {
  const { width, height, data } = f;
  const inCols = (x: number) => spans.some((s) => x >= s.x && x < s.x + s.width);
  const rows = new Array<number>(height).fill(0);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (inCols(x) && isOpaque(data, (y * width + x) * 4)) rows[y] += 1;
  // the runs of rows, a run under PART_SHARE of the heaviest left out as a speck
  const runs: Array<{ y: number; h: number; mass: number }> = [];
  for (let y = 0, start = -1, mass = 0; y <= height; y++) {
    const on = y < height && rows[y] > 0;
    if (on && start < 0) [start, mass] = [y, 0];
    if (on) mass += rows[y];
    if (!on && start >= 0) {
      runs.push({ y: start, h: y - start, mass });
      start = -1;
    }
  }
  const heaviest = Math.max(0, ...runs.map((r) => r.mass));
  const whole = runs.filter((r) => r.mass >= PART_SHARE * heaviest);
  if (!whole.length || !spans.length) return null;
  const x0 = Math.min(...spans.map((s) => s.x));
  const y0 = whole[0].y;
  return { x: x0, y: y0, width: Math.max(...spans.map((s) => s.x + s.width)) - x0, height: whole[whole.length - 1].y + whole[whole.length - 1].h - y0 };
}

/**
 * Is there exactly one subject in a picture, on a transparent or a flat ground, not touching its edge? The ground is the
 * main colour of its border (borderColour, at least GROUND_SHARE of it), cleared from the edge as clearMatte clears a
 * matte; a transparent picture's haze is cleared by clearMatte itself; no main colour is ground-not-flat. The subjects
 * are the runs of columns cutGutters would cut (a run under its share of the heaviest is a part, not a subject of its
 * own). subject-none: nothing is left; subject-several: more than one run, with how many; subject-cut: the subject's
 * box (its runs' columns and rows, specks left out) reaches the picture's edge, naming each edge. With one subject, its
 * pose (armsPose) is read on its box: a fact, never a finding here (the image.subject step fails on it when asked).
 */
export function pictureSubject(img: Rgba): SubjectRead {
  const border = borderColour(img);
  if (border && border.share < GROUND_SHARE) {
    return { subjects: 0, box: null, ground: 'not flat', findings: [{ code: 'ground-not-flat', message: `its border is no one colour: ${Math.round(border.share * 100)}% of it is near its main colour (a flat ground is at least ${Math.round(GROUND_SHARE * 100)}%), so the subject cannot be told from it` }], pose: null };
  }
  const matte = border ? clearMatte(img, { colour: border.colour }) : clearMatte(img);
  const ground = matte.background ?? 'transparent';
  const runs = opaqueRuns(matte.frame);
  const heaviest = Math.max(0, ...runs.map((r) => r.mass));
  const whole = runs.filter((r) => r.mass >= PART_SHARE * heaviest);
  const subjects = whole.length;
  if (!subjects) return { subjects: 0, box: null, ground, findings: [{ code: 'subject-none', message: `nothing stands out from its ${ground === 'transparent' ? 'transparent ground' : `flat ground ${ground}`}` }], pose: null };
  const box = subjectBoxOf(matte.frame, whole);
  const findings: SubjectFinding[] = [];
  if (subjects > 1) findings.push({ code: 'subject-several', count: subjects, message: `${subjects} subjects side by side, between empty columns: one is wanted` });
  if (box) {
    const edges = [box.x === 0 ? 'left' : null, box.y === 0 ? 'top' : null, box.x + box.width === img.width ? 'right' : null, box.y + box.height === img.height ? 'bottom' : null].filter((e): e is string => e !== null);
    // what is left on all four edges is the ground itself (a vignette, a scene), not a subject cut off
    if (edges.length === 4) return { subjects: 0, box: null, ground: 'not flat', findings: [{ code: 'ground-not-flat', message: `what is left after its ground ${ground} reaches all four edges: the ground is not one colour, so the subject cannot be told from it` }], pose: null };
    if (edges.length) findings.push({ code: 'subject-cut', edges, message: `the subject reaches the picture's ${edges.join(', ')} edge${edges.length === 1 ? '' : 's'}: part of it may be cut off` });
  }
  return { subjects, box, ground, findings, pose: subjects === 1 && box ? armsPose(matte.frame, box) : null };
}

/** `count` equal cells across `width` columns. */
export function cutCells(width: number, count: number): Span[] {
  return Array.from({ length: count }, (_, i) => {
    const x = Math.round((i * width) / count);
    return { x, width: Math.round(((i + 1) * width) / count) - x };
  });
}

// --- cleaning model output on one art-pixel size ---------------------------------------------------------------------

/** One pose as cut from its source: its pixels (its own box), where that box lies on the source, and its nominal cell. */
export type Pose = { frame: Rgba; box: Box; cell: Box };
/**
 * How the art pixel's size was settled: found for the set, given, or a whole-number --fit. A found size whose lattices
 * every pose was cut on span one whole number of source pixels is that number, with the spectra's `estimate` beside it.
 */
export type CellRead = { method: 'found' | 'given' | 'fit' | 'master'; size: number; estimate?: number; score?: number; spread?: number; halved?: number; readFrom?: number };
/**
 * The art pixel a clip drawn from a master of the run should have: `cell` (source pixels: the frames' canvas height over
 * the master's height in art pixels, the scale the master was shown at) and `why`, the sentence that says so.
 */
export type MasterCell = { cell: number; why: string };
/**
 * New colours a clip drawn from its master may keep beside the master's (the action's own: a splash, a spark), when the
 * master is the palette: at most KEEP_MAX, each farther than KEEP_DISTANCE (OKLab) from every master colour and on at
 * least KEEP_MIN_PIXELS pixels of the set; any other colour snaps to the master's. A palette given on purpose keeps none.
 */
export const KEEP_MAX = 4;
const KEEP_DISTANCE = 0.08;
const KEEP_MIN_PIXELS = 2;
const NO_GRID_FIX = 'look at a pose enlarged (pixelriver zoom): if you can see the pixel cells, pass their size (--cell N, in source pixels; --cell 1 when they are art pixels already); to make frames of a given size, --fit WxH (a whole-number downsample, recorded); else pick another take, or paint again naming the art-pixel block size';
/** A cleaned pose: its native pixels trimmed to its subject, and where that subject lies on the source (source pixels). */
export type CleanedPose = { image: Rgba; source: Box; cell: number };
/** A pose a near miss over the frame, fitted to it by whole art pixels (cleanPoses): its number (from 1), its size before and after. */
export type FittedPose = { pose: number; from: [number, number]; to: [number, number] };

/**
 * Model output cleaned on one art-pixel size: `fit` (a whole-number cell from the largest pose, bottom-aligned, as
 * `sprite clean --fit`; with a `master`, the first of its art pixels, rounded, at which the poses fit the frame or miss
 * it by a near miss), else `cell` (given) or the size found for the whole set (poseCell). `canvas` (a GIF's frames,
 * drawn on one canvas): one lattice, read from the frame with the most opaque pixels; otherwise each pose's offset is
 * fitted to its own edges. Each pose: one colour per cell, colours snapped to `palette` or merged across the set, 1-bit
 * alpha, trimmed to its subject. Refused: no grid found (`no-pixel-grid`), a found size that still shows detail when
 * halved down to 3 source pixels (`grid-too-coarse`: settleCell), a pose larger than the frame by more than a near miss
 * (`native-size-mismatch`; a near miss is fitted to it by whole art pixels: `fitted`),
 * a pose that cleans to nothing (`frames-empty`). `master` (a clip drawn from its master): with no cell given, the
 * first of its ways of reading the master's art pixel whose lattice holds on the poses (latticeSpread) is taken, before
 * any read of the spectra.
 * `keep` (the palette is the master's): new colours kept beside it (keptColours), returned as `kept`.
 */
export function cleanPoses(poses: readonly Pose[], { size, fit, cell: asked, palette, canvas = false, master = [], keep = false }: { size: [number, number] | null; fit: [number, number] | null; cell: number | null; palette?: number[]; canvas?: boolean; master?: readonly MasterCell[]; keep?: boolean }): { poses: CleanedPose[]; read: CellRead; colours: number; said: string[]; kept: number[]; fitted: FittedPose[] } {
  const frame = fit ?? size;
  const moves: string[] = [];
  if (!frame) throw new Error('cleanPoses needs a size or a fit');
  // the master's art pixel stands for a given cell when its lattice holds on the poses: each way of reading it in turn
  let cell = asked;
  let masterSpread: number | null = null;
  for (const m of !fit && asked === null ? master : []) {
    if (m.cell < 1) continue;
    const spread = meanOf(poses.map((p) => latticeSpread(p.frame, poseGrid(p.frame, m.cell, { drift: true }))));
    if (spread === null || spread <= LATTICE_MAX_SPREAD) {
      cell = r2(m.cell);
      masterSpread = spread;
      moves.push(`${m.why}: read at ${cell} source pixels${spread !== null ? `, whose lattice holds on the ${canvas ? 'frames' : 'poses'} (spread ${r2(spread)})` : ''}`);
      break;
    }
    moves.push(`${m.why}, but a lattice of ${r2(m.cell)} source pixels does not hold on the ${canvas ? 'frames' : 'poses'} (spread ${r2(spread)})${m === master.at(-1) ? ': the art pixel was read from them instead' : ''}`);
  }
  const byMaster = cell !== null && asked === null;
  let read: CellRead;
  let grids: Array<{ region: Rgba; origin: [number, number]; grid: ReturnType<typeof detectGrid> }>;
  if (fit) {
    const largest: [number, number] = [maxOf(poses.map((p) => p.frame.width)), maxOf(poses.map((p) => p.frame.height))];
    const least = fitCell(largest, fit);
    // a clip drawn from its master keeps the master's art pixel, whole, where the poses at it fit the frame or miss it by
    // a near miss (fitted below): the least cell that fits them would draw them smaller than the master, and the check
    // holds a clip to the master's height
    const at = (k: number): [number, number] => [Math.ceil(largest[0] / k), Math.ceil(largest[1] / k)];
    const holds = (k: number) => k >= 1 && (at(k).every((v, i) => v <= fit[i]) || nearSize(at(k), fit));
    const m = master.find((x) => holds(Math.round(x.cell))) ?? null;
    const k = m ? Math.round(m.cell) : least;
    if (m && k !== least) moves.push(`${m.why}: the fit reads the ${canvas ? 'frames' : 'poses'} at ${k} source pixels a cell, the master's art pixel made whole, not ${least} (the least that fits them in ${wh(fit)}), so the frames keep the master's height`);
    read = { method: 'fit', size: k };
    grids = poses.map((p) => {
      const [pw, ph] = [Math.ceil(p.frame.width / k) * k, Math.ceil(p.frame.height / k) * k];
      const left = Math.floor((pw - p.frame.width) / 2);
      const top = ph - p.frame.height;
      const region = padFrame(p.frame, pw, ph, left, top);
      return { region, origin: [p.box.x - left, p.box.y - top], grid: detectGrid(region, { cell: [k, k], offset: [0, 0] }) };
    });
  } else {
    const found = cell === null ? poseCell(poses.map((p) => p.frame)) : null;
    // hard-edged art of few colours is art pixels already, one a source pixel: not model output
    const artAlready = poses.every((p) => !isNoisy(p.frame));
    if (cell === null && !found) {
      // an exact enlargement (every art pixel a k x k block) is said with its k: --cell 1 would keep the blocks
      const k = artAlready ? poses.reduce((g, p) => gcd(g, blockOf(p.frame)), 0) : 0;
      if (artAlready && k > 1) throw refuse(`the ${poses.length} ${canvas ? 'frames' : 'poses'} are an exact ${k}x enlargement (hard edges, every art pixel a ${k}x${k} block of one colour), not the frame size asked`, 'no-pixel-grid', `--cell ${k} reads each ${k}x${k} block as one art pixel, exactly (nothing merged); or give the size the frames are with --size`, { cell: { method: 'exact', size: k } });
      // hard edges with no whole block size: art pixels already, or an enlargement by a fraction the spectra missed
      if (artAlready) throw refuse(`the ${poses.length} ${canvas ? 'frames' : 'poses'} have hard edges and few colours but no pixel grid that could be read, and are not the frame size asked`, 'no-pixel-grid', 'look at a pose enlarged (pixelriver zoom): if each source pixel is an art pixel, --cell 1 takes them as they are (each pose placed on the frame); if you see larger cells, --cell N with their size in source pixels; or give the size they are drawn at with --size');
      throw refuse(`no pixel grid found across the ${poses.length} ${canvas ? 'frames' : 'poses'} (model output with no art-pixel size it holds to), so there is no native size to write`, 'no-pixel-grid', NO_GRID_FIX);
    }
    // a found size is proven by halving (and a whole fraction of a coarser size that holds is that size)
    const settled = found ? settleCell(poses.map((p) => p.frame), found, { drift: !canvas }) : null;
    if (settled && !settled.settled) {
      throw refuse(`the art pixel read at ${found!.cell} source pixels still shows detail when halved, down to ${settled.cell}: no size of it holds one colour a cell, so there is no native size to write`, 'grid-too-coarse',
        `look at a pose enlarged (pixelriver zoom) and give the art pixel's size: --cell ${found!.cell} cleans at the size read (each cell one colour, merging what it holds), --cell ${settled.cell} at the finest tried; or --fit WxH resamples the poses to the frame on purpose (not true pixel art, recorded); or paint again naming the art-pixel size`, { cell: { method: 'found', size: found!.cell, detail: settled.detail } });
    }
    const size0 = cell ?? settled?.cell ?? found!.cell;
    if (settled?.said.length) moves.push(...settled.said);
    if (canvas) {
      // one lattice for frames drawn on one canvas, read where the most is drawn
      let at = 0;
      let most = -1;
      poses.forEach((p, i) => {
        let n = 0;
        for (let o = 3; o < p.frame.data.length; o += 4) if (p.frame.data[o] >= ALPHA_THRESHOLD) n += 1;
        if (n > most) {
          most = n;
          at = i;
        }
      });
      const grid = poseGrid(poses[at].frame, size0, { drift: cell === null || byMaster });
      read = { method: byMaster ? 'master' : cell === null ? 'found' : 'given', size: size0, ...(found ? { score: found.score } : {}), ...(byMaster && masterSpread !== null ? { spread: r2(masterSpread) } : {}), ...(settled && settled.detail !== null ? { halved: r2(settled.detail) } : {}), readFrom: at + 1 };
      grids = poses.map((p) => ({ region: p.frame, origin: [p.box.x, p.box.y], grid }));
    } else {
      read = { method: byMaster ? 'master' : cell === null ? 'found' : 'given', size: size0, ...(found ? { score: found.score } : {}), ...(byMaster && masterSpread !== null ? { spread: r2(masterSpread) } : {}), ...(settled && settled.detail !== null ? { halved: r2(settled.detail) } : {}) };
      grids = poses.map((p) => ({ region: p.frame, origin: [p.box.x, p.box.y], grid: poseGrid(p.frame, size0, { drift: cell === null || byMaster }) }));
    }
    if (found) {
      // a size the spectra favour is a pixel grid only when its cells hold one colour each
      const spreads = grids.flatMap((g) => {
        const v = latticeSpread(g.region, g.grid);
        return v === null ? [] : [v];
      });
      // poses of one colour (a silhouette) leave a lattice nothing to tell apart: no measure, so no refusal on it
      const mean = spreads.length ? spreads.reduce((a, b) => a + b, 0) / spreads.length : null;
      if (mean !== null) read = { ...read, spread: Math.round(mean * 100) / 100 };
      if (mean !== null && mean > LATTICE_MAX_SPREAD) {
        throw refuse(`no pixel grid found across the ${poses.length} ${canvas ? 'frames' : 'poses'}: the best lattice (${size0} source pixels) leaves its cells as mixed as a lattice moved half a cell (${Math.round(mean * 100) / 100}), so there is no native size to write`, 'no-pixel-grid', NO_GRID_FIX);
      }
      // the lattices moved onto the poses' edges cut every cell one whole number wide: that number is the art pixel
      const whole = wholeCell(grids.map((g) => g.grid));
      if (whole !== null && whole !== size0 && Math.abs(whole - size0) < 0.5) read = { ...read, size: whole, estimate: size0 };
    }
  }
  // with colours to keep, each cell keeps its own colour until the set's new colours are chosen
  const keeping = keep && palette !== undefined && palette.length > 0;
  const cleaned = grids.map(({ region, origin, grid }, i) => {
    const { frame: native } = cleanSprite(region, grid, { sample: 'mode', palette: keeping ? undefined : palette, merge: 0 });
    const box = subjectBox(native);
    if (box.by !== 'alpha' && !hasOpaque(native)) throw refuse(`${canvas ? 'frame' : 'pose'} ${i + 1} cleans to nothing: no cell of it is mostly opaque`, 'frames-empty', 'pick another take, or paint again');
    const by = box.by === 'alpha' ? box : { x: 0, y: 0, width: native.width, height: native.height };
    const x0 = origin[0] + grid.cols[by.x][0];
    const y0 = origin[1] + grid.rows[by.y][0];
    const source = { x: x0, y: y0, width: origin[0] + grid.cols[by.x + by.width - 1][1] - x0, height: origin[1] + grid.rows[by.y + by.height - 1][1] - y0 };
    return { image: cropFrame(native, by), source, cell: grid.y.cell };
  });
  let kept: number[] = [];
  let merged: { frames: Rgba[]; colours: number };
  if (keeping) {
    const own = mergeAcross(cleaned.map((c) => c.image), DEFAULT_MERGE).frames;
    kept = keptColours(own, palette);
    merged = { frames: snapFrames(own, [...palette, ...kept]), colours: palette.length + kept.length };
    if (kept.length) moves.push(`${kept.length} new ${kept.length === 1 ? 'colour' : 'colours'} of the ${canvas ? 'frames' : 'poses'} kept beside the master's ${palette.length} (${kept.map(hex).join(', ')}): each far from every master colour; the rest snapped to the master's`);
  } else merged = palette ? { frames: cleaned.map((c) => c.image), colours: palette.length } : mergeAcross(cleaned.map((c) => c.image), DEFAULT_MERGE);
  const out = cleaned.map((c, i) => ({ ...c, image: merged.frames[i] }));
  const [W, H] = frame;
  const over = out.map((p, i) => ({ i, w: p.image.width, h: p.image.height })).filter((p) => p.w > W || p.h > H);
  // a pose over the frame by a near miss (sprite.mts nearSize: an eighth of a side at most, as a painted sprite's), as a
  // body that bobs or reaches a row higher than the master that fills the frame: fitted to the frame by leaving out whole
  // rows or columns of its art pixels on the side that is over (shrinkArt: nothing blended), and said so
  const fitted: FittedPose[] = [];
  if (over.length && over.every((p) => nearSize([p.w, p.h], frame))) {
    for (const p of over) {
      const to: [number, number] = [Math.min(p.w, W), Math.min(p.h, H)];
      out[p.i] = { ...out[p.i], image: shrinkArt(out[p.i].image, to).frame };
      fitted.push({ pose: p.i + 1, from: [p.w, p.h], to });
    }
    const list = fitted.map((f) => `${f.pose} (${wh(f.from)} to ${wh(f.to)})`).join(', ');
    const one = fitted.length === 1;
    moves.push(`${canvas ? (one ? 'frame' : 'frames') : one ? 'pose' : 'poses'} ${list} ${one ? 'was' : 'were'} a near miss over the ${wh(frame)} frame at ${read.size} source pixels a cell (a body that bobs or reaches past a master that fills the frame): fitted to it by leaving out whole rows or columns of art pixels (the ones most like their neighbours), nothing blended; --cell N reads the art pixel larger instead`);
  } else if (over.length) {
    const list = over.slice(0, 6).map((p) => `${p.i + 1} (${p.w}x${p.h})`).join(', ');
    throw refuse(`${over.length === 1 ? 'pose' : 'poses'} ${list} ${over.length === 1 ? 'is' : 'are'} larger than the ${wh(frame)} frame in art pixels at ${read.size} source pixels a cell`, 'native-size-mismatch',
      `--fit ${wh(frame)} resamples the poses to the frame by one whole-number cell on purpose (not true pixel art, recorded); or a --size the poses fit; if the grid was read too fine, pass the art pixel's size with --cell N; or paint again naming the size`, { cell: read, pose: [maxOf(over.map((p) => p.w)), maxOf(over.map((p) => p.h))], frame: [W, H] });
  }
  return { poses: out, read, colours: merged.colours, said: moves, kept, fitted };
}

/**
 * The new colours a set of frames keeps beside its master's palette: those farther than KEEP_DISTANCE (OKLab) from
 * every palette colour, on at least KEEP_MIN_PIXELS opaque pixels of the set, the most used first, at most KEEP_MAX.
 */
export function keptColours(frames: readonly Rgba[], palette: readonly number[]): number[] {
  const counts = new Map<number, number>();
  for (const f of frames) {
    for (let o = 0; o < f.data.length; o += 4) {
      if (f.data[o + 3] < ALPHA_THRESHOLD) continue;
      const c = (f.data[o] << 16) | (f.data[o + 1] << 8) | f.data[o + 2];
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
  }
  const labs = palette.map(oklab);
  const far = (c: number) => {
    const l = oklab(c);
    return labs.every((p) => Math.hypot(l[0] - p[0], l[1] - p[1], l[2] - p[2]) > KEEP_DISTANCE);
  };
  return [...counts].filter(([c, n]) => n >= KEEP_MIN_PIXELS && far(c)).sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, KEEP_MAX).map(([c]) => c);
}

/**
 * The whole number of source pixels every cell of these grids spans on both axes (each axis's first and last cell, which
 * the pose's edge may cut, left out), or null when they differ or there is no inner cell.
 */
export function wholeCell(grids: ReadonlyArray<ReturnType<typeof detectGrid>>): number | null {
  let k: number | null = null;
  for (const g of grids) {
    for (const spans of [g.cols, g.rows]) {
      for (const [a, b] of spans.slice(1, -1)) {
        if (k === null) k = b - a;
        else if (b - a !== k) return null;
      }
    }
  }
  return k !== null && Number.isInteger(k) && k > 0 ? k : null;
}

/** The most a found lattice's cells may vary inside, against a lattice moved half a cell (latticeSpread), for it to be
 * a pixel grid: model strips measured 0.56 to 0.72 over a set (0.41 to 0.88 a pose), soft blobs with no grid 0.99 to 1. */
const LATTICE_MAX_SPREAD = 0.85;

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
/**
 * The largest k for which a picture is an exact k-times enlargement: every run of equal pixels along a row or a column
 * is a whole number of k long, so each k x k block from the top left is one colour (1 when it is not one).
 */
export function blockOf(f: Rgba): number {
  let g = 0;
  const same = (a: number, b: number) => f.data[a] === f.data[b] && f.data[a + 1] === f.data[b + 1] && f.data[a + 2] === f.data[b + 2] && f.data[a + 3] === f.data[b + 3];
  const runs = (n: number, m: number, at: (i: number, j: number) => number) => {
    for (let j = 0; j < m && g !== 1; j++) {
      let run = 1;
      for (let i = 1; i <= n; i++) {
        if (i < n && same(at(i, j), at(i - 1, j))) run += 1;
        else {
          g = gcd(g, run);
          run = 1;
        }
      }
    }
  };
  runs(f.width, f.height, (x, y) => (y * f.width + x) * 4);
  runs(f.height, f.width, (y, x) => (y * f.width + x) * 4);
  return g || 1;
}

/**
 * How much the opaque pixels vary inside the cells of a grid (the mean squared distance from their cell's mean colour),
 * against the same lattice moved half a cell: well under 1 when each cell holds one colour (a pixel grid), about 1 when
 * the lattice explains nothing (a soft picture, noise). Null when the pose has too few pixels to tell.
 */
export function latticeSpread(f: Rgba, grid: ReturnType<typeof detectGrid>): number | null {
  const xs = [0, ...(grid.x.lines ?? []), f.width];
  const ys = [0, ...(grid.y.lines ?? []), f.height];
  const half = (lines: number[], cell: number, n: number) => [0, ...lines.map((l) => l + Math.round(cell / 2)).filter((l) => l < n), n];
  const spread = (bx: number[], by: number[]) => {
    let sum = 0;
    let n = 0;
    for (let j = 0; j + 1 < by.length; j++) {
      for (let i = 0; i + 1 < bx.length; i++) {
        const px: number[] = [];
        for (let y = by[j]; y < by[j + 1]; y++) for (let x = bx[i]; x < bx[i + 1]; x++) if (isOpaque(f.data, (y * f.width + x) * 4)) px.push((y * f.width + x) * 4);
        if (px.length < 2) continue;
        const m = [0, 1, 2].map((c) => px.reduce((t, o) => t + f.data[o + c], 0) / px.length);
        for (const o of px) sum += (f.data[o] - m[0]) ** 2 + (f.data[o + 1] - m[1]) ** 2 + (f.data[o + 2] - m[2]) ** 2;
        n += px.length;
      }
    }
    return n ? sum / n : 0;
  };
  const moved = spread(half(grid.x.lines ?? [], grid.x.cell, f.width), half(grid.y.lines ?? [], grid.y.cell, f.height));
  return moved > 0 ? spread(xs, ys) / moved : null;
}

/** Two cleaned cells differ: one opaque and the other not, or their colours this far apart (sum of RGB steps). */
const HALF_DIFFER = 60;
/**
 * When halving a read shows it too coarse: the half cells differ from the cell they sit in this often (real model strips
 * read at their art pixel: 0.12 to 0.28; at twice it: 0.38 to 0.48), or at least HALF_SOME of them do while halving the
 * half shows under a HALF_RATIO-th of that (the source's own unevenness taken out: soft flat art read at twice its pixel
 * 0.10 to 0.21 against 0.00 to 0.01; real strips at their pixel at most 1.8 times what the next halving shows).
 */
const HALF_TOO_COARSE = 0.33;
const HALF_SOME = 0.08;
const HALF_RATIO = 3;
/** A coarser size holds one colour per cell at the finer read's resolution when its finer cells differ this rarely. */
const COARSER_HOLDS = 0.1;

/**
 * What a finer lattice adds to a grid: the pose cleaned at the grid's cell and at `fine` (that lattice laid from the
 * grid's own offset), and the share of the fine cells whose colour differs from the cell of the grid they sit in. A
 * read at the art pixel's true size adds nothing when halved (each half lies inside one art pixel); a read at twice it
 * adds the detail it had merged. Null when there is no fine cell to compare (a lattice under a source pixel).
 */
export function subDetail(pose: Rgba, grid: ReturnType<typeof detectGrid>, fine: number): number | null {
  if (fine < 1) return null;
  const sub = poseGrid(pose, fine, { offset: [grid.x.offset % fine, grid.y.offset % fine] });
  const coarse = cleanSprite(pose, grid, { sample: 'mode', merge: 0 }).frame;
  const small = cleanSprite(pose, sub, { sample: 'mode', merge: 0 }).frame;
  const parent = (spans: Array<[number, number]>, at: number) => spans.findIndex(([a, b]) => at >= a && at < b);
  const px = sub.cols.map(([a, b]) => parent(grid.cols, (a + b) / 2));
  const py = sub.rows.map(([a, b]) => parent(grid.rows, (a + b) / 2));
  let seen = 0;
  let differ = 0;
  for (let y = 0; y < small.height; y++) {
    if (py[y] < 0) continue;
    for (let x = 0; x < small.width; x++) {
      if (px[x] < 0) continue;
      const f = (y * small.width + x) * 4;
      const c = (py[y] * coarse.width + px[x]) * 4;
      const fo = small.data[f + 3] >= ALPHA_THRESHOLD;
      const co = coarse.data[c + 3] >= ALPHA_THRESHOLD;
      if (!fo && !co) continue;
      seen += 1;
      if (fo !== co || Math.abs(small.data[f] - coarse.data[c]) + Math.abs(small.data[f + 1] - coarse.data[c + 1]) + Math.abs(small.data[f + 2] - coarse.data[c + 2]) > HALF_DIFFER) differ += 1;
    }
  }
  return seen ? differ / seen : null;
}

/** The mean of a measure over the poses that give one, or null. */
function meanOf(values: Array<number | null>): number | null {
  const v = values.filter((x): x is number => x !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}
const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * The art pixel's size proven by halving, from the size the spectra favour (poseCell): a read is accepted only when
 * halving it adds no detail (HALF_TOO_COARSE, HALF_SOME, HALF_RATIO); one that does is halved again, down to the floor of 3 source
 * pixels (`settled: false` when even that adds detail). A read that is a whole fraction of a coarser size the spectra
 * also favour, whose cells hold one colour at the finer read's resolution (COARSER_HOLDS), is that coarser size: noise
 * makes a finer lattice score well, and a finer lattice over flat art merges nothing. `said` says each move.
 */
export function settleCell(poses: readonly Rgba[], found: { cell: number; peaks: Array<{ cell: number; score: number }> }, { drift = true }: { drift?: boolean } = {}): { cell: number; settled: boolean; said: string[]; detail: number | null } {
  const said: string[] = [];
  const grids = (c: number) => poses.map((p) => poseGrid(p, c, { drift }));
  const detail = (c: number, fine: number) => {
    const g = grids(c);
    return meanOf(poses.map((p, i) => subDetail(p, g[i], fine)));
  };
  let cell = found.cell;
  // coarser sizes the spectra favour whose cells hold one colour at this read's resolution
  for (const peak of found.peaks) {
    if (peak.cell <= cell * 1.5) continue;
    const k = Math.round(peak.cell / cell);
    if (Math.abs(peak.cell - k * cell) > 0.03 * peak.cell) continue;
    const d = detail(peak.cell, cell);
    if (d !== null && d <= COARSER_HOLDS) {
      said.push(`the art pixel read at ${cell} source pixels is a ${k === 2 ? 'half' : k === 3 ? 'third' : `1/${k}`} of ${peak.cell}, whose cells hold one colour at ${cell} (${Math.round(d * 100)}% differ): read at ${peak.cell}`);
      cell = peak.cell;
      break;
    }
  }
  // halve while halving adds detail
  let last: number | null = null;
  for (;;) {
    const d = detail(cell, cell / 2);
    last = d;
    if (d === null) return { cell, settled: true, said, detail: d };
    const deeper = cell / 4 >= 1 ? detail(cell / 2, cell / 4) : null;
    const coarse = d > HALF_TOO_COARSE || (deeper !== null && d >= HALF_SOME && deeper * HALF_RATIO <= d);
    if (!coarse) return { cell, settled: true, said, detail: d };
    if (cell / 2 < 3) return { cell, settled: false, said, detail: last };
    said.push(`the art pixel read at ${cell} source pixels was halved to ${r2(cell / 2)}: halving it showed ${Math.round(d * 100)}% of its cells holding more than one colour${deeper !== null ? ` (${Math.round(deeper * 100)}% one step finer)` : ''}`);
    cell = r2(cell / 2);
  }
}

const hasOpaque = (f: Rgba) => {
  for (let o = 3; o < f.data.length; o += 4) if (f.data[o] >= ALPHA_THRESHOLD) return true;
  return false;
};

// --- registration and packing ----------------------------------------------------------------------------------------

/** One frame to register: its subject, and (for `ground`) how many art pixels its lowest row stands above the set's
 * ground, (for `keep`) where its subject sits in its cell. */
export type RegisterIn = { image: Rgba; lift?: number; at?: [number, number] };
/** A frame placed in its cell: its pixels (the cell's size), where its subject's top left landed, and how far short of
 * its registered place the cell's edge held it (`held`, [x, y] pixels; [0, 0] when it sits where registration put it). */
export type Registered = { frame: Rgba; at: [number, number]; moved: boolean; held: [number, number] };

/**
 * The opaque span of the lowest rows of a subject (its feet): the bottom eighth of its height, at least one row. Returns
 * the span's middle across, in the subject's own pixels, and its row count.
 */
export function feetOf(img: Rgba): { mid: number; rows: number } {
  const rows = Math.max(1, Math.round(img.height / 8));
  let x0 = img.width;
  let x1 = -1;
  for (let y = img.height - rows; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (!isOpaque(img.data, (y * img.width + x) * 4)) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
    }
  }
  return { mid: x1 < 0 ? img.width / 2 : (x0 + x1 + 1) / 2, rows };
}

/**
 * Each frame's subject placed on a transparent cell of `size`: `bottom` its own lowest row on the bottom edge, `ground`
 * its lowest row `lift` rows above the bottom edge (one ground for the set), both centred across by the subject's body
 * (bodyOf: the trimmed mean of its rows' centres, which a weapon or a limb reaching out on a few rows does not pull:
 * on 23 real strips the upper body moved 1.70 art pixels on average under it, 1.84 under the centre of mass, 1.79
 * under the median column, 1.76 under a trimmed mean of the columns; on an attack clip 0, 6, 2 and 4); `centre` its
 * box centred; `keep` every frame at `at`,
 * the set moved as one (the box around every frame's subject placed once) so the frames keep where they were drawn
 * against each other. A frame is never pushed past its cell's edge: its shift stops there and `held` says by how much.
 * Refused (`keep-too-large`): a keep whose box around every subject is larger than the cell. `anchor` is the ground
 * point in a cell: the middle of the bottom edge for bottom and ground, the cell's centre for centre, and for keep the
 * middle of the frames' feet on the lowest row any frame reaches.
 */
export function registerFrames(frames: readonly RegisterIn[], size: [number, number], anchor: FrameAnchor): { frames: Registered[]; anchor: { x: number; y: number } } {
  const [W, H] = size;
  // keep: one place for the whole set
  let set: [number, number] = [0, 0];
  if (anchor === 'keep') {
    const ats = frames.map((f) => f.at ?? [0, 0]);
    const x0 = minOf(ats.map((a) => a[0]));
    const y0 = minOf(ats.map((a) => a[1]));
    const x1 = maxOf(frames.map((f, i) => ats[i][0] + f.image.width));
    const y1 = maxOf(frames.map((f, i) => ats[i][1] + f.image.height));
    if (x1 - x0 > W || y1 - y0 > H) throw refuse(`kept as drawn, the frames' subjects together cover ${x1 - x0}x${y1 - y0}, more than the ${wh(size)} frame`, 'keep-too-large', `give a --size of at least ${Math.max(W, x1 - x0)}x${Math.max(H, y1 - y0)}, or --anchor bottom, ground or centre (each frame placed on its own)`);
    set = [Math.min(Math.max(0, x0), W - (x1 - x0)) - x0, Math.min(Math.max(0, y0), H - (y1 - y0)) - y0];
  }
  const placed = frames.map(({ image, lift = 0, at }) => {
    let x: number;
    let y: number;
    if (anchor === 'centre') [x, y] = [Math.floor((W - image.width) / 2), Math.floor((H - image.height) / 2)];
    else if (anchor === 'keep') [x, y] = [(at ?? [0, 0])[0] + set[0], (at ?? [0, 0])[1] + set[1]];
    else [x, y] = [Math.round(W / 2 - bodyOf(image)), H - image.height - (anchor === 'ground' ? lift : 0)];
    const cx = Math.min(Math.max(0, x), Math.max(0, W - image.width));
    const cy = Math.min(Math.max(0, y), Math.max(0, H - image.height));
    return { frame: padFrame(image, W, H, cx, cy), at: [cx, cy] as [number, number], moved: cx !== x || cy !== y, held: [x - cx, y - cy] as [number, number], feet: cx + feetOf(image).mid, bottom: cy + image.height };
  });
  let point = { x: W / 2, y: H };
  if (anchor === 'centre') point = { x: W / 2, y: H / 2 };
  if (anchor === 'keep') {
    const mids = placed.map((p) => p.feet).sort((a, b) => a - b);
    point = { x: Math.round(mids[mids.length >> 1] * 2) / 2, y: maxOf(placed.map((p) => p.bottom)) };
  }
  return { frames: placed.map(({ frame, at, moved, held }) => ({ frame, at, moved, held })), anchor: point };
}

/**
 * Whether the poses' lowest rows rise and fall smoothly through the clip (`lifts`: each pose's rows above the lowest), as
 * a flyer's bob or a jump does: at least 3 poses, more than 2 rows of rise, one climb and one fall read round the loop,
 * and no step between neighbours over half the rise. A planted foot that jitters from pose to pose is no bob.
 */
export function smoothRise(lifts: readonly number[]): boolean {
  const n = lifts.length;
  const rise = Math.max(0, ...lifts) - Math.min(...lifts);
  if (n < 3 || rise <= 2) return false;
  const steps = lifts.map((l, i) => lifts[(i + 1) % n] - l);
  if (steps.some((s) => Math.abs(s) > Math.ceil(rise / 2))) return false;
  const signs = steps.filter((s) => s !== 0).map(Math.sign);
  return signs.filter((s, i) => s !== signs[(i + 1) % signs.length]).length === 2;
}

/** The centre across of each row of a subject that holds opaque pixels, in rows [r0, r1), sorted. */
function rowCentres(img: Rgba, rows: [number, number]): number[] {
  const out: number[] = [];
  for (let y = rows[0]; y < rows[1]; y++) {
    let sum = 0;
    let n = 0;
    for (let x = 0; x < img.width; x++) if (isOpaque(img.data, (y * img.width + x) * 4)) {
      sum += x + 0.5;
      n += 1;
    }
    if (n) out.push(sum / n);
  }
  return out.sort((a, b) => a - b);
}

/**
 * Where a subject's body is across, in its own pixels: the mean of its rows' centres with the outer quarter at each side
 * left out, so the few rows a weapon, a flung arm or a trailing scarf pull are not counted; its middle when it has none.
 */
export function bodyOf(img: Rgba): number {
  const c = rowCentres(img, [0, img.height]);
  if (!c.length) return img.width / 2;
  const k = Math.floor(c.length / 4);
  const mid = c.slice(k, c.length - k);
  return mid.reduce((a, b) => a + b, 0) / mid.length;
}

/** Where a subject's torso is across, as the eye follows it: the median of the centres of the rows of its upper half. */
export function torsoOf(img: Rgba, box: Box): number {
  const c = rowCentres(img, [box.y, box.y + Math.ceil(box.height / 2)]);
  return c.length ? c[c.length >> 1] : box.x + box.width / 2;
}

/** The frame data a sheet is played from (written beside it as <sheet>.json). */
export type FrameData = {
  frameWidth: number; frameHeight: number; frames: number; cols: number; rows: number; durationsMs: number[];
  loop: 'forever' | 'once' | number; anchor: { x: number; y: number };
  /** Colours the clip kept beside its master's palette (#rrggbb, keptColours): the clip check allows them. Absent when none was kept. */
  kept?: string[];
};

/** Frame data read from a file's JSON, or what is wrong with it. */
export function readFrameData(v: unknown): { data: FrameData } | { problem: string } {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return { problem: 'it is not an object of frame data' };
  const get = (k: string): unknown => Reflect.get(v, k);
  const whole = (k: string, min: number) => {
    const n = get(k);
    return typeof n === 'number' && Number.isSafeInteger(n) && n >= min ? n : null;
  };
  const [frameWidth, frameHeight, frames, cols, rows] = [whole('frameWidth', 1), whole('frameHeight', 1), whole('frames', 1), whole('cols', 1), whole('rows', 1)];
  if (frameWidth === null || frameHeight === null || frames === null || cols === null || rows === null) return { problem: 'it needs frameWidth, frameHeight, frames, cols and rows as whole numbers of at least 1' };
  if (frames > MAX_CHECK_FRAMES) return { problem: `its frames is ${frames}, more than the ${MAX_CHECK_FRAMES} a clip may have` };
  const d = get('durationsMs');
  const durationsMs = Array.isArray(d) && d.length === frames && d.every((x) => typeof x === 'number' && Number.isFinite(x) && x > 0) ? d.map(Number) : null;
  if (!durationsMs) return { problem: `its durationsMs is not ${frames} positive numbers (one a frame)` };
  const l = get('loop');
  const loop = l === 'forever' || l === 'once' ? l : typeof l === 'number' && Number.isSafeInteger(l) && l > 0 ? l : null;
  if (loop === null) return { problem: 'its loop is not "forever", "once" or a count' };
  const a = get('anchor');
  const ax = typeof a === 'object' && a !== null ? Reflect.get(a, 'x') : undefined;
  const ay = typeof a === 'object' && a !== null ? Reflect.get(a, 'y') : undefined;
  if (a === undefined) return { problem: 'it has no anchor (the ground point in a cell): frame data written before anchors were' };
  if (typeof ax !== 'number' || typeof ay !== 'number' || !Number.isFinite(ax) || !Number.isFinite(ay)) return { problem: 'its anchor is not { x, y } (the ground point in a cell)' };
  const k = get('kept');
  if (k !== undefined && !(Array.isArray(k) && k.length <= KEEP_MAX && k.every((x) => typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x)))) return { problem: `its kept is not a list of at most ${KEEP_MAX} #rrggbb colours` };
  return { data: { frameWidth, frameHeight, frames, cols, rows, durationsMs, loop, anchor: { x: ax, y: ay }, ...(Array.isArray(k) && k.length ? { kept: k.map(String) } : {}) } };
}

/** A frame-data file read and checked (readFrameData), or a refusal naming it. */
export function readFrameFile(file: string, shown: string): FrameData {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new CliError(`${shown}: ${errorCode(err) === 'ENOENT' ? 'no such file' : 'not JSON'}`, 1, { error: { code: 'file-unreadable', fix: 'name the frame data pixelriver sprite frames wrote beside the sheet (<sheet>.json)' } });
  }
  const r = readFrameData(value);
  if ('problem' in r) throw new CliError(`${shown}: ${r.problem}`, 1, { error: { code: 'frame-data-invalid', fix: /before anchors/.test(r.problem) ? 'make the sheet again with pixelriver sprite frames: it writes the frame data with its anchor' : 'name the frame data pixelriver sprite frames wrote beside the sheet (<sheet>.json)' } });
  return r.data;
}

/** The frames of a sheet as its data lays them out (left to right, top to bottom), or null when the sheet is too small. */
export function framesOf(sheet: Rgba, data: Pick<FrameData, 'frameWidth' | 'frameHeight' | 'frames' | 'cols'>): Rgba[] | null {
  const rowsNeeded = Math.ceil(data.frames / data.cols);
  if (sheet.width < data.cols * data.frameWidth || sheet.height < rowsNeeded * data.frameHeight) return null;
  return Array.from({ length: data.frames }, (_, i) => cropFrame(sheet, { x: (i % data.cols) * data.frameWidth, y: Math.floor(i / data.cols) * data.frameHeight, width: data.frameWidth, height: data.frameHeight }));
}

// --- the clip check --------------------------------------------------------------------------------------------------

/** What checkClip measures of each frame: its subject box in the cell (null when empty), its lowest row and its body
 * (torsoOf, in the cell). */
export type ClipFrame = { box: Box | null; ground: number | null; body: number | null; edge: boolean };
/** The torso may move this many pixels across a clip (from its leftmost frame to its rightmost) before it is said: a
 * fighter held still while its weapon swings measured 0, the same clip sliding 6 (and a thin sword's slide 2), the real
 * strips under the default registration 0 to 2.5 but for four poses of changing shape (4.0 to 5.8, one 16.9). */
const BODY_DRIFT = 3;
/** How far a clip's tallest frame may fall short of its master's height, in art pixels: a GIF cleaned at too
 * coarse an art pixel lost two rows (29 against the master's 31) and one column, and a strip read at the canvas's scale a
 * third of its size (14x22 against 21x31). */
const MASTER_SLACK = 1;
/** A frame this share taller than the master is a clip cleaned at too fine an art pixel. */
const MASTER_TALLER = 1.25;
/** The share of the master's width a clip's widest frame may narrow to: walks of real painted goblins at the master's
 * height measured 19 to 21 columns against a 22-column stance (0.86 to 0.95), a strip read at the canvas's scale 14
 * against 21 (0.67, its height 22 against 31 off too); a quarter under is a scale no pose explains. */
const MASTER_NARROWEST = 0.75;
/** A clip held to its master's scale (checkClip): what it measured, the bounds it held them to, and the line saying so. */
export type ClipScale = { tallest: number; widest: number; height: [number, number]; width: number; line: string };
/**
 * A measure a sprite or clip check failed on, as data beside its sentence: `limit` is the value asked where there is one
 * (a size, a count, 0 for half-clear and off-palette pixels), else null.
 */
export const FAILED_MEASURES = ['alpha', 'width', 'height', 'offPalette', 'frames', 'frameSize', 'edge', 'emptyFrame', 'sheetData', 'subject'] as const;
export type FailedMeasure = { measure: (typeof FAILED_MEASURES)[number]; limit: number | string | null };
export type ClipCheck = {
  frames: number; frameSize: string; perFrame: ClipFrame[];
  drift: { ground: number; body: number }; identical: Array<[number, number]>; seam: { steps: number[]; seam: number | null; median: number; hitch: boolean } | null;
  semiTransparent: number; offPalette: number | null; problems: string[]; failed: FailedMeasure[]; warnings: string[]; ok: boolean;
  /** The colours its frame data says it kept beside its master's palette (allowed with the palette); 0 when none. */
  kept: number;
  /** With a master: the clip held to its scale (its tallest and widest frame, the bounds, the line); null without one. */
  scale: ClipScale | null;
};

/**
 * A clip measured against its frame data and what was asked: the frame count and size against `count` and `size` and
 * against the sheet's pixels, empty frames, a subject touching a side edge of its cell, the ground's drift between
 * frames (rows), the body's movement across (pixels: torsoOf, the median of the upper half's row centres, which is what
 * a viewer follows and which neither registration nor a weapon sets), identical neighbours and the loop seam (the pixels changed from the
 * last frame back to the first against the median step; a clip that plays once has none). Problems: a wrong count or
 * size, a sheet that does not match its data, an empty frame, a subject on a side edge, semi-transparent or
 * off-palette pixels (the colours the frame data says it kept beside its master's are on it), and with `master` (the
 * master's subject size, a clip drawn from it) a clip not at its scale (`height`, its witness; `width` only a quarter
 * under: `scale` says what was measured against which bounds). Warnings: drift, identical
 * neighbours, a seam hitch.
 */
export function checkClip(sheet: Rgba, data: FrameData, { count, size, palette, master }: { count?: number | null; size?: [number, number] | null; palette?: number[]; master?: [number, number] | null } = {}): ClipCheck {
  const problems: string[] = [];
  const failed: FailedMeasure[] = [];
  const fail = (sentence: string, measure: FailedMeasure['measure'], limit: FailedMeasure['limit']) => {
    problems.push(sentence);
    failed.push({ measure, limit });
  };
  const warnings: string[] = [];
  const frameSize = `${data.frameWidth}x${data.frameHeight}`;
  if (count != null && count !== data.frames) fail(`${data.frames} frames, not the ${count} asked`, 'frames', count);
  if (size && (size[0] !== data.frameWidth || size[1] !== data.frameHeight)) fail(`frames of ${frameSize}, not the ${wh(size)} asked`, 'frameSize', wh(size));
  const cells = data.cols * data.rows;
  const lay = data.frames > cells || data.frames <= cells - data.cols || sheet.width !== data.cols * data.frameWidth || sheet.height !== data.rows * data.frameHeight;
  if (lay) fail(`the sheet is ${sheet.width}x${sheet.height}, and its data says ${data.frames} frames of ${frameSize} in ${data.cols} x ${data.rows} cells (${data.cols * data.frameWidth}x${data.rows * data.frameHeight}): they do not match`, 'sheetData', null);
  const kept = (data.kept ?? []).map((k) => parseInt(k.slice(1), 16));
  const report = checkSprite(sheet, palette ? { palette: [...palette, ...kept] } : {});
  if (report.pixels.semiTransparent) fail(`${report.pixels.semiTransparent} semi-transparent pixels: frames need 1-bit alpha`, 'alpha', 0);
  if (report.palette?.offPixels) fail(`${report.palette.offPixels} pixels in ${report.palette.offColours} colours outside the palette`, 'offPalette', 0);
  const frames = framesOf(sheet, data) ?? [];
  const perFrame: ClipFrame[] = frames.map((f) => {
    const b = subjectBox(f);
    if (b.by !== 'alpha' && !hasOpaque(f)) return { box: null, ground: null, body: null, edge: false };
    const box = b.by === 'alpha' ? { x: b.x, y: b.y, width: b.width, height: b.height } : { x: 0, y: 0, width: f.width, height: f.height };
    const body = Math.round(torsoOf(f, box) * 10) / 10;
    return { box, ground: box.y + box.height, body, edge: box.x === 0 || box.x + box.width === f.width };
  });
  const empty = perFrame.map((p, i) => (p.box ? 0 : i + 1)).filter(Boolean);
  if (empty.length) fail(`${empty.length === 1 ? 'frame' : 'frames'} ${empty.join(', ')} ${empty.length === 1 ? 'is' : 'are'} empty`, 'emptyFrame', null);
  const edge = perFrame.map((p, i) => (p.edge ? i + 1 : 0)).filter(Boolean);
  if (edge.length) fail(`the subject touches a side edge of its cell in ${edge.length === 1 ? 'frame' : 'frames'} ${edge.join(', ')}: a pose cut through, or one that does not fit the frame`, 'edge', null);
  const boxes = perFrame.flatMap((p) => (p.box ? [p.box] : []));
  let scale: ClipScale | null = null;
  if (master && boxes.length) {
    // a clip drawn from its master keeps the master's scale, and its height is the witness: its tallest frame the
    // master's height within MASTER_SLACK and no frame a quarter taller (a clip cleaned at too coarse or too fine an art
    // pixel is smaller or larger as a whole). A width changes with the pose (a walk is narrower than a stance with its
    // arms out), so it fails only where it is so far under the master's that the scale must be wrong (MASTER_NARROWEST)
    const [tall, wide] = [maxOf(boxes.map((b) => b.height)), maxOf(boxes.map((b) => b.width))];
    const height: [number, number] = [master[1] - MASTER_SLACK, Math.floor(master[1] * MASTER_TALLER)];
    const width = Math.ceil(master[0] * MASTER_NARROWEST);
    const fits = { height: tall >= height[0] && tall <= height[1], width: wide >= width };
    const line = `the clip against its master's ${wh(master)}: its tallest frame ${tall} rows (${height[0]} to ${height[1]} holds the master's scale), its widest ${wide} columns (at least ${width}: a pose may be narrower than the master's stance, not by a quarter)`;
    scale = { tallest: tall, widest: wide, height, width, line };
    if (!fits.height) fail(`its tallest frame is ${tall} pixels tall and the master ${master[1]}, outside ${height[0]} to ${height[1]}: the clip is not at the master's scale (the art pixel was misread)`, 'height', `${height[0]}-${height[1]}`);
    if (!fits.width) fail(`its widest frame is ${wide} pixels wide and the master ${master[0]}, under the ${width} a pose may narrow to: the clip is not at the master's scale (the art pixel was misread)`, 'width', width);
  }
  const grounds = perFrame.flatMap((p) => (p.ground === null ? [] : [p.ground]));
  const bodies = perFrame.flatMap((p) => (p.body === null ? [] : [p.body]));
  const drift = { ground: grounds.length ? maxOf(grounds) - minOf(grounds) : 0, body: bodies.length ? Math.round((maxOf(bodies) - minOf(bodies)) * 10) / 10 : 0 };
  if (drift.ground > 0) warnings.push(`the lowest row moves ${drift.ground} ${drift.ground === 1 ? 'row' : 'rows'} between frames: right for a jump or a hover (a bob), a hop on the spot for a walk or a run`);
  if (drift.body > BODY_DRIFT) warnings.push(`the body moves ${drift.body} pixels across between frames (the middle of each subject's upper half): the clip slides as it plays`);
  const same = (a: Rgba, b: Rgba) => Buffer.from(a.data).equals(Buffer.from(b.data));
  const identical: Array<[number, number]> = [];
  for (let i = 1; i < frames.length; i++) if (same(frames[i - 1], frames[i])) identical.push([i, i + 1]);
  if (identical.length) warnings.push(`identical neighbours: frames ${identical.map(([a, b]) => `${a} and ${b}`).join(', ')}`);
  let seam: ClipCheck['seam'] = null;
  if (frames.length >= 3 && data.loop !== 'once') {
    const diff = (a: Rgba, b: Rgba) => {
      let n = 0;
      for (let o = 0; o < a.data.length; o += 4) if (a.data[o] !== b.data[o] || a.data[o + 1] !== b.data[o + 1] || a.data[o + 2] !== b.data[o + 2] || a.data[o + 3] !== b.data[o + 3]) n += 1;
      return n;
    };
    const steps: number[] = [];
    for (let i = 1; i < frames.length; i++) steps.push(diff(frames[i - 1], frames[i]));
    const s = diff(frames[frames.length - 1], frames[0]);
    const median = [...steps].sort((a, b) => a - b)[steps.length >> 1];
    const hitch = median > 0 && s > 1.5 * median;
    seam = { steps, seam: s, median, hitch };
    if (hitch) warnings.push(`the loop seam (last frame back to the first) changes ${s} pixels, more than 1.5 times the median step (${median}): a hitch where the clip repeats`);
  }
  return {
    frames: data.frames, frameSize, perFrame, drift, identical, seam,
    semiTransparent: report.pixels.semiTransparent, offPalette: report.palette ? report.palette.offPixels : null,
    problems, failed, warnings, ok: problems.length === 0, kept: kept.length, scale,
  };
}

// --- whole-number enlargement ----------------------------------------------------------------------------------------

/** What `sprite scale` is asked: a factor, a size that must be a whole multiple, or a short side to reach. */
export type ScaleAsk = { by: number } | { size: [number, number] } | { atLeast: number };

/**
 * The whole-number factor of an enlargement of a w x h sprite: `by` as given; `size` the same whole multiple on both axes
 * (else refused, `scale-not-whole`, with the two factors); `atLeast` the smallest factor whose short side reaches it.
 * Refused (`scale-too-large`) past SCALE_SIDE_MAX a side.
 */
export function scaleFactor(w: number, h: number, ask: ScaleAsk): number {
  let k: number;
  if ('by' in ask) k = ask.by;
  else if ('size' in ask) {
    const [fx, fy] = [ask.size[0] / w, ask.size[1] / h];
    if (!Number.isInteger(fx) || !Number.isInteger(fy) || fx !== fy || fx < 1) {
      const f = (v: number) => (Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000));
      throw refuse(`${wh(ask.size)} is ${f(fx)} times ${w} across and ${f(fy)} times ${h} down: not one whole multiple of the ${w}x${h} sprite on both axes`, 'scale-not-whole',
        `ask a size that is the same whole multiple on both axes (${[2, 3, 4].map((m) => `${w * m}x${h * m}`).join(', ')}), or --by N; a size that is not a whole multiple is a new drawing, not an enlargement`, { factors: [fx, fy] });
    }
    k = fx;
  } else k = Math.max(1, Math.ceil(ask.atLeast / Math.min(w, h)));
  if (Math.max(w, h) * k > SCALE_SIDE_MAX) throw refuse(`${w}x${h} at ${k}x is ${w * k}x${h * k}, more than the ${SCALE_SIDE_MAX} pixels a side written`, 'scale-too-large', 'ask a smaller factor or size');
  return k;
}

/** A sprite enlarged by a whole number, nearest-neighbour: every pixel a k x k block, alpha kept. */
export function scaleUp(f: Rgba, k: number): Rgba {
  const W = f.width * k;
  const H = f.height * k;
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    const sy = Math.floor(y / k);
    for (let x = 0; x < W; x++) {
      const s = (sy * f.width + Math.floor(x / k)) * 4;
      data.set(f.data.subarray(s, s + 4), (y * W + x) * 4);
    }
  }
  return { width: W, height: H, data };
}

/** Colours of exact frames snapped to a palette (snapToPalette), each frame on its own. */
export const snapFrames = (frames: readonly Rgba[], palette: number[]): Rgba[] => frames.map((f) => snapToPalette(f, palette).image);

// --- a clip from its source ------------------------------------------------------------------------------------------

/** What `sprite frames` reads: an animated GIF (decoded), one PNG strip of poses, or several PNG frames in order. */
export type ClipSource =
  | { kind: 'gif'; width: number; height: number; loop: number | null; frames: Array<{ data: Uint8Array; delayMs: number }> }
  | { kind: 'strip'; image: Rgba }
  | { kind: 'frames'; images: Rgba[] };
/** The choices `sprite frames` takes, parsed (null where not given). */
export type ClipOptions = {
  count: number | null; size: [number, number] | null; fit: [number, number] | null; cell: number | null; palette?: number[];
  anchor: FrameAnchor | null; cut: FrameCut | null; frameMs: number | null; cols: number | null;
  /**
   * A clip drawn from a master of the run: its canvas height in art pixels (the art pixel it gives at the scale it was
   * shown, MasterCell), its subject's size in art pixels (`art`: the art pixel the poses give when matched to it, tried
   * first), and keep when the palette is the master's (new colours kept: keptColours).
   */
  master?: { height: number; art?: [number, number] | null; keep: boolean } | null;
};
/** One frame as the details record it: its subject's box on the source, its size in art pixels, where it sits in its cell. */
export type FrameDetail = { box: [number, number, number, number]; native: [number, number]; at: [number, number]; moved: boolean; held: [number, number] };
/** What a clip's details record: the source, whether it was cleaned, the cut, the matte cleared, the art-pixel cell,
 * the colours of the set (cleaned), and each frame. */
export type ClipDetails = {
  source: ClipSource['kind']; cleaned: boolean; cut?: { mode: FrameCut; columns: Array<[number, number]>; parts?: Array<[number, number]> };
  background?: { colour: string; cleared: number }; cell?: CellRead; paletteColours?: number; frames: FrameDetail[];
  /** The new colours kept beside the master's palette (keptColours), as #rrggbb; none when no colour was kept. */
  kept?: string[];
  /** The master's subject size in art pixels, for a clip drawn from a master of the run: the clip check holds it to it. */
  master?: [number, number];
  /** The poses a near miss over the frame, fitted to it by whole art pixels (cleanPoses); none when every pose fits. */
  fitted?: FittedPose[];
};
export type Clip = {
  sheet: Rgba & { cols: number; rows: number }; data: FrameData; cleaned: boolean;
  /** The options as used: the count, the registration, the cut (a cleaned strip only), the frame time (PNG sources only), the columns. */
  resolved: { count: number; anchor: FrameAnchor; cut: FrameCut | null; frameMs: number | null; cols: number };
  details: ClipDetails; notes: string[];
  /** What was done that another option would do otherwise (a hop put on one line, a frame held at its edge): each a note and its ways, as options. */
  advice: Advice[];
};
/** A note with the options that would answer it: said with their flags by hand, as forks in a run. */
export type Advice = { note: string; ways: Array<{ option: string; value: string; why: string }> };
/** Advice as the hand command says it: the note, then each way with its flag. */
export const adviceText = (a: Advice) => `${a.note}: ${a.ways.map((w) => `${w.why}, --${w.option === 'frameMs' ? 'frame-ms' : w.option} ${w.value}`).join('; ')}`;

/** A usage refusal (exit 2): a choice that does not go with this source. */
const usageError = (message: string) => new CliError(message, 2);

/** The subject box of a frame by its opaque pixels, or null when it has none. */
function opaqueBox(f: Rgba): Box | null {
  if (!hasOpaque(f)) return null;
  const b = subjectBox(f);
  return b.by === 'alpha' ? { x: b.x, y: b.y, width: b.width, height: b.height } : { x: 0, y: 0, width: f.width, height: f.height };
}

/**
 * A sprite sheet and its frame data from a GIF, a strip of poses or a list of frames. Exact art (a GIF with neither
 * `size` nor `fit`, a strip exactly `count` times the frame wide, frames of one size) is laid out as it is, registered
 * `keep` unless asked otherwise, its colours snapped to a palette when one is given. Model output (a GIF, or a strip or
 * frames that are not exact, given `size` or `fit`) is cut (a strip: `gutters` by default, or `cells`), its matte
 * cleared, cleaned on one art-pixel size (cleanPoses) and registered `bottom` unless asked otherwise, or `ground` where
 * the poses' lowest rows bob (smoothRise) and the frame has room to keep each that high (said, with bottom as its way). Never a silent
 * switch between the two: what does not fit the source is refused with the flag that would.
 */
export function buildClip(src: ClipSource, o: ClipOptions): Clip {
  const notes: string[] = [];
  const n = src.kind === 'gif' ? src.frames.length : src.kind === 'frames' ? src.images.length : o.count;
  if (n === null) throw usageError('a strip of poses needs --count N: how many poses it holds');
  // nothing painted (every pixel clear, or the flat colour of its border), read as a painted take's measure reads it: no
  // count or cut finds poses that are not there
  const pictures = src.kind === 'gif' ? src.frames.map((f) => ({ width: src.width, height: src.height, data: f.data })) : src.kind === 'frames' ? src.images : [src.image];
  if (pictures.every((p) => emptyPicture(p))) {
    const [w, h] = src.kind === 'gif' ? [src.width, src.height] : [pictures[0].width, pictures[0].height];
    throw refuse(`${w}x${h}: nothing is painted in ${src.kind === 'gif' ? 'any frame of the GIF' : src.kind === 'frames' ? 'any of the frames' : 'it'} (every pixel is transparent, or the flat colour of its border)`, 'nothing-painted', 'paint it again, or bring another picture', { canvas: [w, h] });
  }
  if (src.kind !== 'strip' && o.count !== null && o.count !== n) {
    throw refuse(`the ${src.kind === 'gif' ? 'GIF has' : 'list has'} ${n} frames, not the ${o.count} asked`, 'frames-count-mismatch', `--count ${n}, or leave --count out`, { found: n, asked: o.count });
  }
  const dims = src.kind === 'gif' ? [[src.width, src.height]] : src.kind === 'frames' ? src.images.map((i) => [i.width, i.height]) : [[src.image.width, src.image.height]];
  const oneSize = dims.every(([w, h]) => w === dims[0][0] && h === dims[0][1]);
  let exact: boolean;
  let frameSize: [number, number];
  if (src.kind === 'gif') {
    exact = !o.size && !o.fit;
    frameSize = o.fit ?? o.size ?? [src.width, src.height];
  } else if (src.kind === 'strip') {
    const { width: W, height: H } = src.image;
    if (o.size) {
      exact = W === n * o.size[0] && H === o.size[1];
      // exact art a whole number of frames of the size asked wide, but not the count asked: the count it holds is said
      const holds = H === o.size[1] && W % o.size[0] === 0 ? W / o.size[0] : null;
      if (holds !== null && holds !== n) throw refuse(`the strip is ${W}x${H}: ${holds} frames of the ${wh(o.size)} asked, not ${n}`, 'frames-count-mismatch', `${holds >= MIN_FRAMES && holds <= MAX_FRAMES ? `--count ${holds}` : `a strip of ${MIN_FRAMES} to ${MAX_FRAMES} frames`}, or the frame size it is drawn at with --size`, { found: holds, asked: n });
    } else if (o.fit) exact = false;
    else {
      if (W % n) throw refuse(`the strip is ${W} pixels wide, not a whole multiple of the ${n} poses asked, so it is not ${n} frames of exact art`, 'frames-not-exact', `give the frame size in art pixels, --size WxH, to clean model output (or --fit WxH to resample it to that size on purpose); or a --count that divides it`);
      exact = true;
    }
    frameSize = o.fit ?? o.size ?? [W / n, H];
  } else {
    if (o.size) exact = oneSize && dims[0][0] === o.size[0] && dims[0][1] === o.size[1];
    else if (o.fit) exact = false;
    else {
      if (!oneSize) throw refuse(`the frames are not one size (${[...new Set(dims.map(wh))].slice(0, 4).join(', ')}), so they are not frames of exact art`, 'frames-not-exact', 'give the frame size in art pixels, --size WxH, to clean model output (or --fit WxH to resample it on purpose)');
      exact = true;
    }
    frameSize = o.fit ?? o.size ?? [dims[0][0], dims[0][1]];
  }
  if (exact && o.cut) throw usageError('--cut is for model output: this source is exact art, cut on its cells');
  if (exact && o.cell !== null) throw usageError('--cell is for model output: this source is exact art, one pixel a cell');
  if (o.cut && src.kind !== 'strip') throw usageError('--cut is for a strip of poses');
  const [W, H] = frameSize;
  let anchor: FrameAnchor;
  let placed: ReturnType<typeof registerFrames>;
  const details: Omit<ClipDetails, 'frames'> = { source: src.kind, cleaned: !exact, ...(o.master?.art ? { master: o.master.art } : {}) };
  let frameDetails: FrameDetail[];
  /** How many rows each frame's lowest row stood above the set's lowest in the source (art pixels). */
  let lifts: number[] = [];
  /** A bob read with no anchor asked (smoothRise): kept on one ground, or put on the bottom edge for want of room. */
  let bob: 'kept' | 'no room' | null = null;
  if (exact) {
    anchor = o.anchor ?? 'keep';
    let frames: Rgba[] = src.kind === 'gif' ? src.frames.map((f) => ({ width: src.width, height: src.height, data: f.data })) : src.kind === 'frames' ? [...src.images] : cutCells(src.image.width, n).map((s) => cropFrame(src.image, { x: s.x, y: 0, width: s.width, height: H }));
    if (o.palette) frames = snapFrames(frames, o.palette);
    const boxes = frames.map(opaqueBox);
    const groundRow = Math.max(0, ...boxes.map((b) => (b ? b.y + b.height : 0)));
    if (anchor === 'keep') {
      const point = registerFrames(frames.map((f, i) => ({ image: boxes[i] ? cropFrame(f, boxes[i]) : f, at: boxes[i] ? [boxes[i].x, boxes[i].y] : [0, 0] })), [W, H], 'keep').anchor;
      placed = { frames: frames.map((frame) => ({ frame, at: [0, 0], moved: false, held: [0, 0] })), anchor: point };
    } else {
      placed = registerFrames(frames.map((f, i) => {
        const b = boxes[i] ?? { x: 0, y: 0, width: f.width, height: f.height };
        return { image: cropFrame(f, b), lift: groundRow - (b.y + b.height), at: [b.x, b.y] };
      }), [W, H], anchor);
    }
    frameDetails = frames.map((f, i) => {
      const b = boxes[i] ?? { x: 0, y: 0, width: 0, height: 0 };
      return { box: [b.x, b.y, b.width, b.height], native: [b.width, b.height], at: anchor === 'keep' ? [b.x, b.y] : placed.frames[i].at, moved: placed.frames[i].moved, held: placed.frames[i].held };
    });
    lifts = boxes.map((b) => (b ? groundRow - (b.y + b.height) : 0));
    if (src.kind === 'strip') {
      const spans = cutCells(src.image.width, n);
      details.cut = { mode: 'cells', columns: spans.map((s) => [s.x, s.width]) };
      // a count that does not fit the strip (no size given: the frame's width came from the count): a cut through a
      // pose, or more poses apart than frames asked. A strip exactly N times the size given is a sheet as it is.
      const through = o.size ? [] : cutThrough(src.image, spans);
      if (through.length) throw refuse(`cut into ${n} frames of ${wh([W, H])}, the strip is cut through a pose at ${through.map((t) => `the line between frames ${t} and ${t + 1}`).join(', ')}`, 'frames-cut-through', `count the frames the strip holds and pass that --count (it is ${src.image.width} pixels wide), or the frame size with --size WxH`);
      const apart = opaqueRuns(src.image);
      const heaviest = Math.max(0, ...apart.map((r) => r.mass));
      const whole = apart.filter((r) => r.mass >= PART_SHARE * heaviest).length;
      if (!o.size && whole > n) throw refuse(`the strip holds ${whole} poses apart from each other, and ${n} frames were asked: each frame would hold several`, 'frames-count-mismatch', `--count ${whole}${whole <= MAX_FRAMES ? '' : ' is more than a strip may hold'}, or the frame size with --size WxH`, { found: whole, asked: n });
    }
  } else {
    anchor = o.anchor ?? 'bottom';
    let poses: Pose[];
    /** Each pose's own opaque height on the source (a GIF frame's, not the box the frames share). */
    let subjectHeights: number[];
    let partsNote = '';
    if (src.kind === 'strip') {
      const { width: SW, height: SH } = src.image;
      const matte = clearMatte(src.image);
      if (matte.background) {
        details.background = { colour: matte.background, cleared: matte.cleared };
        notes.push(`the flat ${matte.background} background behind the poses was made transparent before cutting`);
      } else notFlat(src.image, 'the strip');
      const cut = o.cut ?? 'gutters';
      const nominal = cutCells(SW, n);
      const gutters = cut === 'gutters' ? cutGutters(matte.frame, n) : null;
      const spans = gutters ? gutters.poses : nominal;
      if (gutters?.parts.length) notes.push(`${gutters.parts.length} small ${gutters.parts.length === 1 ? 'part' : 'parts'} (columns ${gutters.parts.map(spanText).join(', ')}) joined to the nearest pose`);
      details.cut = { mode: cut, columns: spans.map((s) => [s.x, s.width]), ...(gutters ? { parts: gutters.parts.map((s) => [s.x, s.width]) } : {}) };
      if (cut === 'cells') {
        const through = cutThrough(matte.frame, spans);
        if (through.length) throw refuse(`cut into ${n} equal cells, the strip is cut through a pose at ${through.map((t) => `the line between cells ${t} and ${t + 1}`).join(', ')}`, 'frames-cut-through', `count the poses and pass that --count (--cut gutters finds them at the empty columns between them); or pick another take, or paint again with the poses apart`);
      }
      poses = spans.map((s, i) => {
        const column = cropFrame(matte.frame, { x: s.x, y: 0, width: s.width, height: SH });
        const b = opaqueBox(column);
        if (!b) throw refuse(`cell ${i + 1} of ${n} (columns ${spanText(s)}) is empty`, 'frames-count-mismatch', `count the poses in the strip and pass that --count; or pick another take`, { asked: n });
        return { frame: cropFrame(column, b), box: { x: s.x + b.x, y: b.y, width: b.width, height: b.height }, cell: { x: nominal[i].x, y: 0, width: nominal[i].width, height: SH } };
      });
      subjectHeights = poses.map((p) => p.frame.height);
      partsNote = gutters?.parts.length ?` (${gutters.parts.length} small ${gutters.parts.length === 1 ? 'part' : 'parts'} at columns ${gutters.parts.map(spanText).join(', ')} ${gutters.parts.length === 1 ? 'was' : 'were'} joined to the nearest pose)` : '';
    } else {
      const images = src.kind === 'gif' ? src.frames.map((f) => ({ width: src.width, height: src.height, data: f.data })) : src.images;
      const cleared = images.map((img, i) => {
        const c = clearMatte(img);
        if (!c.background) notFlat(img, src.kind === 'gif' ? `frame ${i + 1} of the GIF` : `frame ${i + 1}`);
        return c;
      });
      const bg = cleared.find((c) => c.background)?.background;
      if (bg) {
        details.background = { colour: bg, cleared: cleared.reduce((t, c) => t + c.cleared, 0) };
        notes.push(`the flat ${bg} background was made transparent`);
      }
      const boxes = cleared.map((c, i) => {
        const b = opaqueBox(c.frame);
        if (!b) throw refuse(`frame ${i + 1} is empty`, 'frames-empty', 'pick another take, or paint again');
        return b;
      });
      subjectHeights = boxes.map((b) => b.height);
      if (src.kind === 'gif') {
        // the frames share a canvas: one box over them all, so one lattice holds for every frame
        const x0 = minOf(boxes.map((b) => b.x));
        const y0 = minOf(boxes.map((b) => b.y));
        const union = { x: x0, y: y0, width: maxOf(boxes.map((b) => b.x + b.width)) - x0, height: maxOf(boxes.map((b) => b.y + b.height)) - y0 };
        poses = cleared.map((c) => ({ frame: cropFrame(c.frame, union), box: union, cell: { x: 0, y: 0, width: src.width, height: src.height } }));
      } else {
        poses = cleared.map((c, i) => ({ frame: cropFrame(c.frame, boxes[i]), box: boxes[i], cell: { x: 0, y: 0, width: c.frame.width, height: c.frame.height } }));
      }
    }
    let cleaned: ReturnType<typeof cleanPoses>;
    try {
      // a clip drawn from the run's master: the master's art pixel at the scale it was shown (the frames' canvas height
      // over the master's height in art pixels)
      const canvasH = poses[0]?.cell.height ?? 0;
      const masters: MasterCell[] = [];
      // the poses matched to the master's subject: the median pose's height over the master's height in art pixels
      // (heights hold through an action better than widths, which a stride or a swing changes)
      const art = o.master?.art;
      const tall = subjectHeights.length ? [...subjectHeights].sort((a, b) => a - b)[subjectHeights.length >> 1] : 0;
      if (art && tall > 0 && art[1] > 0) masters.push({ cell: tall / art[1], why: `the clip was drawn from the run's master, ${wh(art)} art pixels, and its ${src.kind === 'gif' ? 'frames are' : 'poses are'} ${tall} source pixels tall (the median)` });
      if (o.master && canvasH > 0) masters.push({ cell: canvasH / o.master.height, why: `the clip was drawn from the run's master, ${o.master.height} art pixels tall, shown at the ${canvasH} source pixels the ${src.kind === 'gif' ? 'frames are' : src.kind === 'strip' ? 'strip is' : 'frames are'} tall` });
      cleaned = cleanPoses(poses, { size: o.size, fit: o.fit, cell: o.cell, palette: o.palette, canvas: src.kind === 'gif', master: masters, keep: o.master?.keep === true });
    } catch (err) {
      // a part joined to a pose is said where the pose is refused
      if (err instanceof CliError && partsNote) throw new CliError(`${err.message}${partsNote}`, err.code, err.details);
      throw err;
    }
    details.cell = cleaned.read;
    if (cleaned.fitted.length) details.fitted = cleaned.fitted;
    if (cleaned.kept.length) details.kept = cleaned.kept.map(hex);
    notes.push(...cleaned.said);
    if (cleaned.read.readFrom) notes.push(`the art pixel (${cleaned.read.size} source pixels) was read on frame ${cleaned.read.readFrom}, where the most is drawn, and holds for every frame (one canvas)`);
    details.paletteColours = cleaned.colours;
    const bottoms = cleaned.poses.map((p) => p.source.y + p.source.height);
    const ground = maxOf(bottoms);
    lifts = cleaned.poses.map((p, i) => Math.round((ground - bottoms[i]) / p.cell));
    // a bob with no anchor asked (a flyer's hover, a jump: smoothRise): each pose kept its height above the lowest, on
    // one ground, where the frame has room for every pose that high; else bottom, and the advice says so
    if (o.anchor === null && smoothRise(lifts)) {
      bob = cleaned.poses.every((p, i) => p.image.height + lifts[i] <= H) ? 'kept' : 'no room';
      if (bob === 'kept') anchor = 'ground';
    }
    placed = registerFrames(cleaned.poses.map((p, i) => ({
      image: p.image,
      lift: Math.round((ground - bottoms[i]) / p.cell),
      at: [Math.round((p.source.x - poses[i].cell.x) / p.cell), Math.round((p.source.y - poses[i].cell.y) / p.cell)],
    })), [W, H], anchor);
    frameDetails = cleaned.poses.map((p, i) => ({ box: [p.source.x, p.source.y, p.source.width, p.source.height], native: [p.image.width, p.image.height], at: placed.frames[i].at, moved: placed.frames[i].moved, held: placed.frames[i].held }));
  }
  // frames whose lowest rows stood apart in the source, all put on one line by bottom: a jump or a hover flattened
  // unless said; a bob kept on one ground by default says that anchor and the way back to bottom
  const rise = Math.max(0, ...lifts);
  const advice: Advice[] = [];
  const heights = lifts.map((l, i) => `frame ${i + 1}: ${l}`).join(', ');
  if (bob === 'kept') advice.push({ note: `the frames' lowest rows rise and fall smoothly in the source, a bob as in a hover or a jump (rows above the lowest: ${heights}), so with no anchor asked ground kept each that high on one ground for the set`, ways: [{ option: 'anchor', value: 'bottom', why: 'each frame on the bottom edge, the bob left out' }] });
  else if (anchor === 'bottom' && rise > 2) {
    const room = bob === 'no room' ? `, as the ${wh([W, H])} frame has no room to keep each that high` : '';
    advice.push({ note: `the frames' lowest rows stood up to ${rise} rows apart in the source (${lifts.map((l, i) => (l > 2 ? `frame ${i + 1}: ${l}` : '')).filter(Boolean).join(', ')}), and bottom put each on the bottom edge${room}`, ways: [{ option: 'anchor', value: 'ground', why: 'for a jump, a hop or a hover (a bob), one ground for the set' }, ...(room ? [{ option: 'size', value: '<WxH>', why: 'a taller frame, with room for the bob' }] : [])] });
  }
  const moved = frameDetails.map((f, i) => (f.moved ? i + 1 : 0)).filter(Boolean);
  if (moved.length) {
    const it = moved.length === 1 ? 'it' : 'them';
    advice.push({
      note: `${moved.length === 1 ? 'frame' : 'frames'} ${moved.join(', ')} ${moved.length === 1 ? 'was' : 'were'} held at the edge of ${moved.length === 1 ? 'its' : 'their'} ${wh([W, H])} cell, short of where ${anchor} registration puts ${it} (${moved.map((i) => `${i}: ${frameDetails[i - 1].held.join(',')} px`).join('; ')}), so the body moves there as the clip plays`,
      ways: [
        ...(anchor === 'centre' ? [] : [{ option: 'anchor', value: 'centre', why: `place ${it} whole, centred` }]),
        ...(anchor === 'keep' ? [] : [{ option: 'anchor', value: 'keep', why: `place ${it} whole, as drawn` }]),
        { option: 'size', value: '<WxH>', why: 'a larger frame' },
      ],
    });
  }
  const sheet = sheetFromFrames(placed.frames.map((p) => p.frame), W, H, { cols: o.cols ?? undefined });
  let durationsMs: number[];
  let loop: FrameData['loop'];
  if (src.kind === 'gif') {
    // a delay under 20 ms (0 or 10) is played at 100 ms by browsers: the sheet's durations say what the GIF looked like
    durationsMs = src.frames.map((f) => (f.delayMs < 20 ? 100 : f.delayMs));
    const fast = src.frames.filter((f) => f.delayMs < 20).length;
    if (fast) notes.push(`${fast} ${fast === 1 ? 'frame has' : 'frames have'} a delay under 20 ms, which browsers play at 100 ms: written as 100 ms`);
    loop = src.loop === 0 ? 'forever' : src.loop === null ? 'once' : src.loop;
  } else {
    durationsMs = Array.from({ length: n }, () => o.frameMs ?? 100);
    loop = 'forever';
  }
  const data: FrameData = { frameWidth: W, frameHeight: H, frames: n, cols: sheet.cols, rows: sheet.rows, durationsMs, loop, anchor: placed.anchor, ...(details.kept ? { kept: details.kept } : {}) };
  const cut = !exact && src.kind === 'strip' ? (o.cut ?? 'gutters') : null;
  return {
    sheet, data, cleaned: !exact, notes, advice, details: { ...details, frames: frameDetails },
    resolved: { count: n, anchor, cut, frameMs: src.kind === 'gif' ? null : (o.frameMs ?? 100), cols: sheet.cols },
  };
}
