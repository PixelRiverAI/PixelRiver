// `pixelriver compare <capture> <target>`: a capture-vs-target sheet (the capture left, the target right, each under a
// label bar, with its dominant colours as swatches below, darkest first, and a line of its brightness, contrast and
// saturation; under the capture's, how far each is from the target's) plus numbers on the gradeable axes that pixels
// can tell: brightness, contrast,
// saturation (of the lit pixels), the near-black share, colourfulness of the palette, visual density (edges between runs of 2+ pixels, none beside speckle or
// dither), the ordered-dither share (the pixel kit's ditherStats where the pattern repeats: a style's patterns, its own axis), the speckle share
// (random dots and per-pixel jitter that no ordered pattern holds: noise, not detail), a 3x3 region density readout and how close
// the two palettes' lit colours are, both ways (a near-black background left out), plus the strong-colour share (HSV S >= 0.6 and V >= 0.7) and, given art/direction.md's reserved
// signals, each one's share of the frame (pixels within OKLab 0.1 of its hex), so an accent a wash has muted reads as a
// number while saturation and palette distance still match. With the game's logical height the numbers are measured there: the capture sampled
// nearest-neighbour (its pixels are the game's pixels), the target box-filtered. Zero dependencies: PNG in and out
// through png.mts. The numbers are cues for the agent's own look at the sheet, never a verdict: the techniques behind
// the look are judged per discipline (pixelriver-target-art scene-review.md), and silhouette, composition, lighting direction and UI legibility are judged by eye on the sheet.
// Named regions (`pixelriver scene regions`, and `pixelriver compare --at`): fitMap, resampleRect and zoomFrame (shared with
// `pixelriver zoom`), mapRect, regionStats, closeness, measureRegion and measureMoved further down.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ditherStats } from './pixel-kit.mts';
import { decodePng, encodePng } from './png.mts';
// sheet.mts resizes with this file, and this file draws with sheet.mts's label bar, font and colours: neither uses the
// other's exports while it loads, only inside functions.
import { SHEET_GAP, SHEET_INK, composeWrapped, drawGlyphs, drawLabelBar, drawText, fitScale, glyphsSize, labelBarHeight, labelScale, sheetScale } from './sheet.mts';
import { cropFrame, oklab, snapToPalette } from './sprite.mts';

const MAX_HEIGHT = 720;
/**
 * A pixel is strong colour from this HSV saturation and value (0-1 each): a reserved accent at full strength (a red
 * umbrella), not one a wash, fog or post pass has muted. Saturation and palette distance read a frame as matched while
 * its accent is gone; the share of strong pixels does not.
 */
export const STRONG = Object.freeze({ sat: 0.6, val: 0.7 });
/** A pixel counts as a reserved accent's colour within this OKLab distance of its hex: the hex, lit or shaded a little. */
export const ACCENT_NEAR = 0.1;
/** The largest sheet drawn, in pixels (the cap `pixelriver zoom` puts on its output too). */
export const MAX_SHEET_PIXELS = 36_000_000;
const SWATCHES = 8;
/** A luminance step above this between neighbours is an edge (and the neighbours are not alike). */
const EDGE_STEP = 0.1;
/** A region is busy in the target from this density, and empty in the capture below this share of the target's. */
const BUSY_DENSITY = 0.05;
const EMPTY_SHARE = 0.5;
export const REGION_NAMES = Object.freeze(['top-left', 'top', 'top-right', 'left', 'centre', 'right', 'bottom-left', 'bottom', 'bottom-right']);
/** The logical short side a pixel-art view keeps within, for the default short side of 360; other shorts scale. */
const SHORT_BAND = [300, 450];

/** Box-downscale or nearest-upscale RGBA to `height` (keeping the aspect ratio). */
export function resizeToHeight(img: Frame, height: number): Frame {
  const scale = height / img.height;
  const width = Math.max(1, Math.round(img.width * scale));
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y / scale);
    const y1 = Math.max(y0 + 1, Math.min(img.height, Math.floor((y + 1) / scale)));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x / scale);
      const x1 = Math.max(x0 + 1, Math.min(img.width, Math.floor((x + 1) / scale)));
      const acc = [0, 0, 0, 0];
      let n = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const i = (sy * img.width + sx) * 4;
          for (let c = 0; c < 4; c++) acc[c] += img.data[i + c];
          n += 1;
        }
      }
      const o = (y * width + x) * 4;
      for (let c = 0; c < 4; c++) out[o + c] = Math.round(acc[c] / n);
    }
  }
  return { width, height, data: out };
}

/** Nearest-neighbour resample of RGBA to `height` (keeping the aspect ratio): each output pixel is the source pixel at its centre. */
export function nearestToHeight(img: Frame, height: number): Frame {
  const scale = img.height / height;
  const width = Math.max(1, Math.round(img.width / scale));
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(img.height - 1, Math.floor((y + 0.5) * scale));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(img.width - 1, Math.floor((x + 0.5) * scale));
      const s = (sy * img.width + sx) * 4;
      out.set(img.data.subarray(s, s + 4), (y * width + x) * 4);
    }
  }
  return { width, height, data: out };
}

const lum = (r: number, g: number, b: number) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/** Each pixel's luminance (0-1, Rec. 709 weights on the sRGB values) of an RGBA image, -1 where it is transparent (alpha under 128). */
export function lumaPlane({ width, height, data }: { width: number; height: number; data: Uint8Array | Uint8ClampedArray }): Float32Array {
  const N = width * height;
  const L = new Float32Array(N);
  for (let p = 0, i = 0; p < N; p++, i += 4) L[p] = data[i + 3] < 128 ? -1 : lum(data[i], data[i + 1], data[i + 2]);
  return L;
}

/** RMS contrast: the standard deviation of the opaque pixels' luminance in a lumaPlane (0-1), 0 with none. */
export function rmsContrast(L: Float32Array): number {
  let n = 0;
  let sum = 0;
  for (const v of L) if (v >= 0) { n += 1; sum += v; }
  if (!n) return 0;
  const mean = sum / n;
  let varL = 0;
  for (const v of L) if (v >= 0) varL += (v - mean) ** 2;
  return Math.sqrt(varL / n);
}

/**
 * Runs of alike pixels (opaque, luminance within EDGE_STEP of the neighbour) along the direction (dx, dy), dy >= 0:
 * `len` is each pixel's run length; `sum(mark)` gives, per pixel, how many pixels of its run `mark` holds.
 * @param L luminance, -1 when transparent
 */
function runsAlong(L: Float32Array, width: number, height: number, dx: number, dy: number) {
  const N = width * height;
  const step = dy * width + dx;
  // link[p]: p and the pixel before it on this line are alike neighbours
  const link = new Uint8Array(N);
  for (let p = 0; p < N; p++) {
    const x = p % width;
    const px = x - dx;
    if (px < 0 || px >= width || p - step < 0 || L[p] < 0 || L[p - step] < 0) continue;
    link[p] = Math.abs(L[p] - L[p - step]) <= EDGE_STEP ? 1 : 0;
  }
  const sum = (mark: ArrayLike<number>) => {
    const fwd = new Int32Array(N);
    const bwd = new Int32Array(N);
    for (let p = 0; p < N; p++) fwd[p] = mark[p] + (link[p] ? fwd[p - step] : 0);
    for (let p = N - 1; p >= 0; p--) bwd[p] = mark[p] + (p + step < N && link[p + step] ? bwd[p + step] : 0);
    return fwd.map((f, p) => f + bwd[p] - mark[p]);
  };
  return { len: sum(new Uint8Array(N).fill(1)), sum };
}

/**
 * Per pixel: luminance (-1 when transparent), whether it is speckle and whether it sits on a counted edge.
 * Structure is a pixel in runs of 2+ both ways, on a 1-px line (a run of 3+ along it, at least half of that run 1 px
 * thin across) or on a 1:1 diagonal line (3+ alike pixels on one diagonal, none on the other). Every other opaque pixel
 * is speckle: isolated or touching random dots, per-pixel colour jitter, checkerboard dither. An edge is a luminance step
 * above EDGE_STEP to the right or lower neighbour between two pixels with no speckle in the 3x3 block around either, so
 * noise never adds density.
 */
function edgeMap({ width, height, data }: Frame) {
  const N = width * height;
  const L = lumaPlane({ width, height, data });
  const H = runsAlong(L, width, height, 1, 0);
  const V = runsAlong(L, width, height, 0, 1);
  const D1 = runsAlong(L, width, height, 1, 1).len;
  const D2 = runsAlong(L, width, height, -1, 1).len;
  const thinInRow = H.sum(V.len.map((v) => (v === 1 ? 1 : 0)));
  const thinInColumn = V.sum(H.len.map((h) => (h === 1 ? 1 : 0)));
  const speckle = new Uint8Array(N);
  for (let p = 0; p < N; p++) {
    if (L[p] < 0) continue;
    const h = H.len[p];
    const v = V.len[p];
    const thick = h >= 2 && v >= 2;
    const line = (v === 1 && h >= 3 && 2 * thinInRow[p] >= h) || (h === 1 && v >= 3 && 2 * thinInColumn[p] >= v);
    const diagonal = h === 1 && v === 1 && Math.min(D1[p], D2[p]) === 1 && Math.max(D1[p], D2[p]) >= 3;
    if (!thick && !line && !diagonal) speckle[p] = 1;
  }
  // near[p]: speckle in the 3x3 block around p (a row pass, then a column pass)
  const row = new Uint8Array(N);
  for (let p = 0; p < N; p++) {
    const x = p % width;
    row[p] = speckle[p] || (x > 0 && speckle[p - 1]) || (x + 1 < width && speckle[p + 1]) ? 1 : 0;
  }
  const near = new Uint8Array(N);
  for (let p = 0; p < N; p++) near[p] = row[p] || (p >= width && row[p - width]) || (p + width < N && row[p + width]) ? 1 : 0;
  const edge = new Uint8Array(N);
  for (let p = 0; p < N; p++) {
    if (L[p] < 0 || near[p]) continue;
    const step = (q: number) => L[q] >= 0 && !near[q] && Math.abs(L[p] - L[q]) > EDGE_STEP;
    if ((p % width + 1 < width && step(p + 1)) || (p + width < N && step(p + width))) edge[p] = 1;
  }
  return { L, speckle, edge };
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** A pixel whose 9x9 block (PATTERN_REACH each way) holds this many ordered pixels is part of a pattern (a 1/16 grid holds 9). */
const PATTERN_REACH = 4;
const PATTERN_MIN = 8;
/**
 * The lattice pairs an ordered pattern repeats along: every Bayer level repeats at (4, 0) and (0, 4), a 25% grid also at
 * (2, 0) and (0, 2), a checker also along both diagonals. A pattern repeats along both shifts of a pair.
 */
const LATTICE_PAIRS: ReadonlyArray<readonly [readonly [number, number], readonly [number, number]]> = [
  [[2, 0], [0, 2]], [[1, 1], [1, -1]], [[4, 0], [0, 4]], [[2, 2], [2, -2]],
];
/**
 * How alike a block's detail must be with itself one lattice shift away (both shifts of a pair) for its pixels to be an
 * ordered pattern: the agreement of the signs of the detail (luminance minus its 3x3 mean) at the two ends of each shift,
 * -1..1. Random noise stays near 0 (under 0.15 in 9 of 10 blocks), a Bayer ramp or checker near 1, a drawn dithered frame
 * 0.5 in its median pattern pixel.
 */
const REPEAT_MIN = 0.25;
/** Detail smaller than this (about one 8-bit grey level of luminance) has no sign: flat pixels do not vote. */
const DETAIL_MIN = 0.004;

/**
 * The kit's ordered pixels that sit in a pattern that really repeats: ditherStats' orderedMap kept only where the 9x9
 * block around the pixel repeats along a lattice pair (REPEAT_MIN). The kit's lattice test marks local extremes that
 * line up, and per-pixel jitter or a noise texture lines up by chance at about one pixel in six; a dither pattern
 * repeats, chance does not. Transparent pixels (L below 0) are never counted.
 */
export function repeatingOrdered(ordered: Uint8Array, L: Float32Array, width: number, height: number): Uint8Array {
  const N = width * height;
  // the detail's sign: luminance against the mean of its opaque 3x3 block
  const sign = new Int8Array(N);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (L[p] < 0) continue;
      let s = 0, n = 0;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(height - 1, y + 1); yy++) {
        for (let xx = Math.max(0, x - 1); xx <= Math.min(width - 1, x + 1); xx++) {
          const q = yy * width + xx;
          if (L[q] >= 0) { s += L[q]; n += 1; }
        }
      }
      const d = L[p] - s / n;
      sign[p] = d > DETAIL_MIN ? 1 : d < -DETAIL_MIN ? -1 : 0;
    }
  }
  const W1 = width + 1;
  /** Summed-area table of the sign agreement along (dx, dy) and of the pairs that vote, read per 9x9 block. */
  const agreement = (dx: number, dy: number) => {
    const agree = new Int32Array(W1 * (height + 1)), votes = new Int32Array(W1 * (height + 1));
    for (let y = 0; y < height; y++) {
      let rowA = 0, rowV = 0;
      for (let x = 0; x < width; x++) {
        const x2 = x + dx, y2 = y + dy;
        if (x2 >= 0 && y2 >= 0 && x2 < width && y2 < height) {
          const a = sign[y * width + x], b = sign[y2 * width + x2];
          if (a && b) { rowA += a * b; rowV += 1; }
        }
        agree[(y + 1) * W1 + x + 1] = agree[y * W1 + x + 1] + rowA;
        votes[(y + 1) * W1 + x + 1] = votes[y * W1 + x + 1] + rowV;
      }
    }
    return (x: number, y: number) => {
      const x0 = Math.max(0, x - PATTERN_REACH), y0 = Math.max(0, y - PATTERN_REACH);
      const x1 = Math.min(width, x + PATTERN_REACH + 1), y1 = Math.min(height, y + PATTERN_REACH + 1);
      const box = (t: Int32Array) => t[y1 * W1 + x1] - t[y0 * W1 + x1] - t[y1 * W1 + x0] + t[y0 * W1 + x0];
      const v = box(votes);
      return v ? box(agree) / v : 0;
    };
  };
  const pairs = LATTICE_PAIRS.map(([a, b]) => [agreement(a[0], a[1]), agreement(b[0], b[1])] as const);
  const out = new Uint8Array(N);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (!ordered[p] || L[p] < 0) continue;
      if (pairs.some(([a, b]) => Math.min(a(x, y), b(x, y)) >= REPEAT_MIN)) out[p] = 1;
    }
  }
  return out;
}

/**
 * The pixels of the ordered patterns: every pixel with at least PATTERN_MIN of the repeating ordered pixels
 * (repeatingOrdered) in its 9x9 block, both colours of the pattern (the kit marks only the fewer colour of a 25% or 75%
 * level). A checker, a grid, a Bayer ramp and a fog layer are covered; random dots and per-pixel jitter, where the kit's
 * lattice test finds chance alignments that do not repeat, are not, so they stay speckle.
 */
function patternMap(ordered: Uint8Array, width: number, height: number): Uint8Array {
  const W1 = width + 1, sum = new Int32Array(W1 * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += ordered[y * width + x];
      sum[(y + 1) * W1 + x + 1] = sum[y * W1 + x + 1] + row;
    }
  }
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - PATTERN_REACH), y1 = Math.min(height, y + PATTERN_REACH + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - PATTERN_REACH), x1 = Math.min(width, x + PATTERN_REACH + 1);
      if (sum[y1 * W1 + x1] - sum[y0 * W1 + x1] - sum[y1 * W1 + x0] + sum[y0 * W1 + x0] >= PATTERN_MIN) out[y * width + x] = 1;
    }
  }
  return out;
}

/** Edge density per 3x3 region (REGION_NAMES order): edge pixels over opaque pixels in each third of the frame. */
function regionDensity({ width, height }: { width: number; height: number }, { L, edge }: { L: Float32Array; edge: Uint8Array }) {
  const out: number[] = [];
  for (let ry = 0; ry < 3; ry++) {
    for (let rx = 0; rx < 3; rx++) {
      let n = 0;
      let e = 0;
      for (let y = Math.floor((ry * height) / 3); y < Math.floor(((ry + 1) * height) / 3); y++) {
        for (let x = Math.floor((rx * width) / 3); x < Math.floor(((rx + 1) * width) / 3); x++) {
          const p = y * width + x;
          if (L[p] < 0) continue;
          n += 1;
          e += edge[p];
        }
      }
      out.push(n ? r3(e / n) : 0);
    }
  }
  return out;
}

/**
 * A pixel is near-black below this HSV value (0-1): a glow-on-black frame's background, whose faint tints (#110000,
 * #220000) are fully saturated by HSV's measure yet show no colour. Saturation and the palette distance leave these
 * pixels out; their share is its own axis (`near-black`).
 */
export const NEAR_BLACK = 0.15;
/** Both frames this much near-black: the palette distance is said to be over their lit colours, the background left out. */
export const BACKGROUND_DOMINATED = 0.7;
const isNearBlack = (max: number) => max < NEAR_BLACK * 255;

/**
 * Pixel statistics of an RGBA image: mean luminance, RMS contrast, mean saturation of the lit pixels (near-black ones
 * left out: NEAR_BLACK), the near-black share, edge density (share of pixels on a
 * luminance step above 0.1 to the right or lower neighbour, counted only between runs of 2+ pixels with no speckle
 * beside them), the ordered-dither share (the pixel kit's ditherStats ordered pixels, in a Bayer pattern of two colours
 * or on an ordered lattice, kept where the pattern repeats: repeatingOrdered), the speckle share (edgeMap's speckle outside the ordered patterns, patternMap: random dots
 * and per-pixel jitter, so a well-dithered frame is not scored as noise), the edge density of each 3x3 region and the
 * dominant colours (12-bit buckets, most frequent first, with their share), the dominant lit colours (`litPalette`: the
 * same with the near-black buckets left out, each share of the lit pixels) and the strong-colour share (HSV saturation
 * and value at least STRONG's, to four decimals). Transparent pixels are skipped. Ordered
 * dither is a style's choice, never density: an edge beside it does not count, as beside speckle.
 */
export function imageStats(img: Frame, { colors = SWATCHES } = {}) {
  const { width, height, data } = img;
  const map = edgeMap(img);
  const { L } = map;
  const dither = ditherStats({ width, height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length) });
  const repeating = repeatingOrdered(dither.orderedMap, L, width, height);
  const pattern = patternMap(repeating, width, height);
  let n = 0;
  let sumL = 0;
  let sumS = 0;
  let edges = 0;
  let specks = 0;
  let ordered = 0;
  let strong = 0;
  let lit = 0;
  const buckets = new Map<number, number>();
  const litBuckets = new Map<number, number>();
  for (let i = 0, p = 0; p < width * height; p++, i += 4) {
    if (L[p] < 0) continue;
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    sumL += L[p];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    if (!isNearBlack(max)) {
      lit += 1;
      sumS += (max - min) / max;
      litBuckets.set(key, (litBuckets.get(key) ?? 0) + 1);
    }
    if (isStrong(r, g, b)) strong += 1;
    buckets.set(key, (buckets.get(key) ?? 0) + 1);
    edges += map.edge[p];
    if (map.speckle[p] && !pattern[p]) specks += 1;
    ordered += repeating[p];
    n += 1;
  }
  if (!n) return { brightness: 0, contrast: 0, saturation: 0, 'near-black': 0, density: 0, dither: 0, speckle: 0, regions: REGION_NAMES.map(() => 0), palette: [], litPalette: [], strong: 0 };
  const mean = sumL / n;
  const top = (counts: Map<number, number>, of: number) => [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, colors)
    .map(([key, count]) => {
      const rgb = [(key >> 8) & 15, (key >> 4) & 15, key & 15].map((v) => v * 17);
      return { hex: `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`, rgb, share: r3(count / of) };
    });
  return {
    brightness: r3(mean),
    contrast: r3(rmsContrast(L)),
    saturation: r3(lit ? sumS / lit : 0),
    'near-black': r3(1 - lit / n),
    density: r3(edges / n),
    dither: r3(ordered / n),
    speckle: r3(specks / n),
    regions: regionDensity(img, map),
    palette: top(buckets, n),
    litPalette: top(litBuckets, lit),
    strong: r4(strong / n),
  };
}

const r4 = (v: number) => Math.round(v * 10000) / 10000;

/** Whether a pixel is strong colour: HSV saturation and value at least STRONG's. */
export function isStrong(r: number, g: number, b: number): boolean {
  const max = Math.max(r, g, b);
  return max >= STRONG.val * 255 && (max - Math.min(r, g, b)) / max >= STRONG.sat;
}

/** A reserved signal of art/direction.md: its hex, as a number, and the words before its colon without the hexes. */
export type ReservedSignal = { hex: string; colour: number; name: string };

/** The shape a Reserved signals line is read in, as the advice for a section that gives no hex says it. */
export const RESERVED_SHAPE = '- #RRGGBB name: what it means';

/**
 * The hexes under the `Reserved signals` heading of an art/direction.md text (any level, up to the next heading of its
 * level or above), and whether the section is there at all. Every line of the section is read: a list item (`-`, `*`,
 * `+`, `1.`), a table row (the first cell with a hex is the label, the next cell its name) or a plain paragraph line.
 * A line's label is its text before the first colon (the whole line without one): every hex in the label counts
 * (`#FAF5E6 charm paper with #A33A2A cord: ...` holds two); a label with no hex takes the first hex after the colon
 * only (`Danger: #B0201C, never beside #224466` is #b0201c). The name is the label's words without the hexes, else the
 * words after the colon ("lightning and danger telegraphs only"). Each hex once, in order.
 */
export function readReservedSignals(text: string): { section: boolean; signals: ReservedSignal[] } {
  const out: ReservedSignal[] = [];
  let level = 0;
  let section = false;
  let fence = false;
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s{0,3}(`{3,}|~{3,})/.test(line)) fence = !fence;
    if (fence) continue;
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) {
      if (level && h[1].length <= level) level = 0;
      if (/^reserved signals\b/i.test(h[2].replace(/[*_`]/g, '').trim())) {
        level = h[1].length;
        section = true;
      }
      continue;
    }
    if (!level) continue;
    const item = signalLine(line);
    if (item === null) continue;
    const colon = item.indexOf(':');
    const label = colon >= 0 ? item.slice(0, colon) : item;
    const rest = colon >= 0 ? item.slice(colon + 1) : '';
    const inLabel = hexesIn(label);
    const hexes = inLabel.length ? inLabel : hexesIn(rest).slice(0, 1);
    const name = words(label) || words(rest);
    for (const hex of hexes) if (!out.some((s) => s.hex === hex)) out.push({ hex, colour: parseInt(hex.slice(1), 16), name });
  }
  return { section, signals: out };
}

/** The signals of readReservedSignals alone: empty without the section or without a hex in it. */
export function reservedSignals(text: string): ReservedSignal[] {
  return readReservedSignals(text).signals;
}

const HEX_RE = /#([0-9a-f]{6})\b/i;
const hexesIn = (text: string) => [...text.matchAll(new RegExp(HEX_RE.source, 'gi'))].map((m) => `#${m[1].toLowerCase()}`);
/** A label's or a rest's words for a name: no hexes, footnotes, emphasis or edge punctuation; up to 40 characters. */
const words = (text: string) =>
  text.replace(new RegExp(`\`?${HEX_RE.source}\`?`, 'gi'), ' ').replace(/\[\^[^\]]*\]/g, '').replace(/[`*_]/g, '').replace(/\s+/g, ' ')
    .replace(/^[\s\-–—:;,.()]+|[\s\-–—:;,.()]+$/g, '').slice(0, 40).trim();

/**
 * One line of the Reserved signals section as a "label: rest" text, or null for a blank line or a table's header
 * divider: a list item without its marker, a table row as its first cell holding a hex and the next other cell, any
 * other line as it is.
 */
function signalLine(line: string): string | null {
  const t = line.trim();
  if (!t) return null;
  if (t.startsWith('|')) {
    const cells = t.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    if (cells.every((c) => /^:?-{2,}:?$/.test(c) || !c)) return null;
    const at = cells.findIndex((c) => HEX_RE.test(c));
    if (at < 0) return null;
    const other = cells.find((c, i) => i !== at && c !== '') ?? '';
    return `${cells[at].replace(/:/g, ' ')}: ${other}`;
  }
  return t.replace(/^(?:>\s*)?(?:[-*+]|\d{1,3}[.)])\s+/, '');
}

/** Each colour's share of the opaque pixels within ACCENT_NEAR (OKLab) of it, in order; a pixel near two counts for both. */
export function accentShares(img: { width: number; height: number; data: Uint8Array | Uint8ClampedArray }, colours: readonly number[]): number[] {
  if (!colours.length) return [];
  const labs = colours.map((c) => oklab(c));
  const counts = colours.map(() => 0);
  const near = new Map<number, number[]>();
  let n = 0;
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i + 3] < 128) continue;
    n += 1;
    const k = (img.data[i] << 16) | (img.data[i + 1] << 8) | img.data[i + 2];
    let hits = near.get(k);
    if (hits === undefined) {
      const p = oklab(k);
      hits = labs.flatMap((l, j) => (Math.hypot(p[0] - l[0], p[1] - l[1], p[2] - l[2]) <= ACCENT_NEAR ? [j] : []));
      near.set(k, hits);
    }
    for (const j of hits) counts[j] += 1;
  }
  return counts.map((c) => (n ? r4(c / n) : 0));
}

/** A target holds an accent (or strong colour) from this share of its pixels; under it there is nothing to lose. */
export const ACCENT_SEEN = 0.001;
/** A capture share under this fraction of the target's is near zero: the accent is gone from the frame. */
export const ACCENT_GONE = 0.15;
/** A capture share under this fraction of the target's (and not gone) is lower: fewer on screen, or muted. */
export const ACCENT_LOW = 0.5;
/**
 * A signal hex is a colour from this HSV saturation: its share counts the signal. A paler hex (a white guide arrow, a
 * cream glow) also counts the background, panels and highlights near it, so its share is information only.
 */
export const SIGNAL_SAT = 0.4;

/** What a pale signal's share is: the line that lists one says so. */
export const PALE_NOTE = `a pale hex (HSV saturation under ${Math.round(SIGNAL_SAT * 100)}%) also counts the background, panels and highlights near it, so its share is information`;

/** Whether a signal's hex is a colour whose share means the signal (HSV saturation at least SIGNAL_SAT). */
export function isSignalColour(colour: number): boolean {
  const r = (colour >> 16) & 255, g = (colour >> 8) & 255, b = colour & 255;
  const max = Math.max(r, g, b);
  return max > 0 && (max - Math.min(r, g, b)) / max >= SIGNAL_SAT;
}

/** How a capture's share of an accent stands against the target's: gone (near zero), lower (under half), else null. */
export function accentVerdict(capture: number, target: number): 'gone' | 'lower' | null {
  if (target < ACCENT_SEEN) return null;
  if (capture < target * ACCENT_GONE) return 'gone';
  return capture < target * ACCENT_LOW ? 'lower' : null;
}

/** One reserved signal held against the target: its shares, whether its hex is a colour, and its verdict (a colour's only). */
export type AccentCheck = { hex: string; name: string; capture: number; target: number; colour: boolean; verdict: 'gone' | 'lower' | null };
/** The strong-colour share and the reserved signals of a comparison, each with its verdict (accentVerdict). */
export type AccentChecks = { strong: { capture: number; target: number; verdict: 'gone' | 'lower' | null }; signals: AccentCheck[] };

/** The accent checks of a comparison (compareImages' `capture.strong`, `target.strong` and `accents`). */
export function accentChecks(r: { capture: { strong: number }; target: { strong: number }; accents: ReadonlyArray<ReservedSignal & { capture: number; target: number }> }): AccentChecks {
  return {
    strong: { capture: r.capture.strong, target: r.target.strong, verdict: accentVerdict(r.capture.strong, r.target.strong) },
    signals: r.accents.map((a) => {
      const colour = isSignalColour(a.colour);
      return { hex: a.hex, name: a.name, capture: a.capture, target: a.target, colour, verdict: colour ? accentVerdict(a.capture, a.target) : null };
    }),
  };
}

const pc2 = (v: number) => `${(v * 100).toFixed(2)}%`;
const signalName = (a: AccentCheck) => `${a.hex}${a.name ? ` (${a.name})` : ''}`;

/**
 * The accents of a comparison in one line for a packet's brief: the strong-colour share against the target's, and
 * each reserved colour signal the capture has lost (gone) or holds less of (lower), else that they are held.
 */
export function accentBrief(a: AccentChecks): string {
  const gone = a.signals.filter((s) => s.verdict === 'gone');
  const lower = a.signals.filter((s) => s.verdict === 'lower');
  const strong = `strong colour ${pc2(a.strong.capture)} against the target's ${pc2(a.strong.target)}${a.strong.verdict === 'gone' ? ' (gone)' : ''}`;
  if (!gone.length && !lower.length && a.strong.verdict !== 'gone') return a.signals.length ? `${strong}; reserved accents held` : strong;
  return [
    strong,
    gone.length ? `reserved accents gone: ${gone.map((s) => `${signalName(s)} ${pc2(s.capture)} against ${pc2(s.target)}`).join(', ')}` : null,
    lower.length ? `lower than the target's (fewer on screen, or muted): ${lower.map((s) => `${signalName(s)} ${pc2(s.capture)} against ${pc2(s.target)}`).join(', ')}` : null,
  ].filter((s) => s !== null).join('; ');
}

/** A palette colour as paletteDistance reads it: its RGB and its share. */
type PaletteColour = { rgb: readonly number[]; share: number };

/**
 * How far apart two palettes are (0..1), both ways: the share-weighted mean distance from each colour of one to its
 * nearest colour of the other, the larger of the two directions. One way alone misses a colour only the other holds:
 * a capture that lost one of the target's hues has every colour near a target colour, and only the target's lost hue
 * finds nothing near it in the capture. Two empty palettes (two frames with no lit colour) are the same; one empty one
 * is as far as can be.
 */
export function paletteDistance(a: readonly PaletteColour[], b: readonly PaletteColour[]): number {
  if (!a.length && !b.length) return 0;
  if (!a.length || !b.length) return 1;
  const d = (x: PaletteColour, y: PaletteColour) => Math.sqrt(x.rgb.reduce((s, v, i) => s + (v - y.rgb[i]) ** 2, 0)) / (255 * Math.sqrt(3));
  const oneWay = (from: readonly PaletteColour[], to: readonly PaletteColour[]) => {
    const total = from.reduce((s, c) => s + c.share, 0) || 1;
    return from.reduce((s, c) => s + c.share * Math.min(...to.map((t) => d(c, t))), 0) / total;
  };
  return r3(Math.max(oneWay(a, b), oneWay(b, a)));
}

/**
 * The 3x3 region readout: each region's density in the capture and the target; `empty` marks a region that is busy in
 * the target (density at least 0.05) and holds under half of that in the capture.
 */
export function regionReadout(capture: number[], target: number[]) {
  const cells = REGION_NAMES.map((name, i) => ({ name, capture: capture[i], target: target[i], empty: target[i] >= BUSY_DENSITY && capture[i] < EMPTY_SHARE * target[i] }));
  return { cells, flagged: cells.filter((c) => c.empty).map((c) => c.name) };
}

/**
 * The capture a target lead is compared with, by the lead's state (its file name without the extension): a title-*
 * lead with the title capture (null without one), a lead named like a captured key state with that state's capture
 * (its name as is, or with the characters a file name cannot hold as `_`), any other lead with the play capture.
 * @template T
 */
export function leadCapture<T>(lead: string, { title = null, play = null, states = [] }: { title?: T | null; play?: T | null; states?: Array<[string, T]> } = {}): T | null {
  if (/^title/i.test(lead)) return title ?? null;
  const hit = states.find(([name]) => name === lead || String(name ?? '').replace(/[^A-Za-z0-9._-]/g, '_') === lead);
  return hit ? hit[1] : play ?? null;
}

/** Paste `img` into `sheet` at (x, y). */
function paste(sheet: Frame, img: Frame, x0: number, y0: number) {
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const s = (y * img.width + x) * 4;
      const o = ((y0 + y) * sheet.width + (x0 + x)) * 4;
      const a = img.data[s + 3] / 255;
      for (let c = 0; c < 3; c++) sheet.data[o + c] = Math.round(img.data[s + c] * a + sheet.data[o + c] * (1 - a));
      sheet.data[o + 3] = 255;
    }
  }
}

function fill(sheet: Frame, x0: number, y0: number, w: number, h: number, rgb: readonly number[]) {
  for (let y = y0; y < Math.min(sheet.height, y0 + h); y++) {
    for (let x = x0; x < Math.min(sheet.width, x0 + w); x++) {
      const o = (y * sheet.width + x) * 4;
      sheet.data[o] = rgb[0];
      sheet.data[o + 1] = rgb[1];
      sheet.data[o + 2] = rgb[2];
      sheet.data[o + 3] = 255;
    }
  }
}

const AXES = ['brightness', 'contrast', 'saturation', 'density', 'dither', 'speckle', 'near-black'] as const;

/** The distance from one stacked numbers line to the next: the small glyphs and 3 px. */
const STACK_PITCH = 10;
/** The three axes a sheet prints under each side: the stats key, its word and its first letter. */
type Numbers3 = { brightness: number; contrast: number; saturation: number };
const SHEET_AXES: ReadonlyArray<readonly [keyof Numbers3, string, string]> = [['brightness', 'BRIGHTNESS', 'B'], ['contrast', 'CONTRAST', 'C'], ['saturation', 'SATURATION', 'S']];
const n3 = (v: number) => v.toFixed(3);
/** One side's numbers on one line with the words in full: each axis is a field of its word, a space and its number. */
const fullFields = (stats: Numbers3) => SHEET_AXES.map(([key, word]) => `${word} ${n3(stats[key])}`);
const fullLine = (stats: Numbers3) => fullFields(stats).join('  ');

/**
 * One side's numbers as the lines under its swatches, with three decimals as `pixelriver compare` prints them, never
 * cut: one line with the words in full where it fits `width` (at the font's small size at least), else one line with
 * their first letters, else the three numbers one above the other, else (a side narrower than one number) nothing.
 */
function statsLines(stats: Numbers3, width: number) {
  const fits = (...lines: string[]) => lines.every((l) => glyphsSize(l, 1).width <= width);
  const full = fullLine(stats);
  if (fits(full)) return [full];
  const short = SHEET_AXES.map(([key, , letter]) => `${letter} ${n3(stats[key])}`);
  if (fits(short.join(' '))) return [short.join(' ')];
  return fits(...short) ? short : [];
}

/** How far a capture's number is from the target's, as it is printed: a sign and three decimals (`+0.144`, ` 0.000`). */
const signed = (gap: number) => `${gap > 0 ? '+' : gap < 0 ? '-' : ' '}${n3(Math.abs(gap))}`;
/** The words that open the line of differences under the capture's numbers. */
const GAP_WORDS = 'VS TGT';
/**
 * The line of differences under the capture's full numbers line: each signed gap (capture minus target) ends under
 * the last digit of the number it belongs to, so the two lines read as columns.
 */
const gapLine = (capture: Numbers3, target: Numbers3) => SHEET_AXES.map(([key, word, letter]) => `${letter} ${signed(r3(capture[key] - target[key]))}`.padStart(word.length + 6)).join('  ');
/** The same under the capture's one-line short form (`B 0.529 C 0.196 S 0.636`): each signed gap ends under its number. */
const shortGapLine = (capture: Numbers3, target: Numbers3) => SHEET_AXES.map(([key, , letter]) => `${letter}${signed(r3(capture[key] - target[key]))}`).join(' ');

/**
 * Where everything on a sheet goes, from the two images' widths at the sheet's `height`: the sheet's size and label
 * scale (`sheetScale` of its width), the height of a text line at that scale, the form each side's numbers take and
 * the tops of the images, the swatches and the numbers. The margin is a contact sheet's; the gutter between the
 * capture's column and the target's is twice that, so the two palettes read apart. The capture's numbers on one line
 * have the line of differences under them (`gaps`: 'full' under the words in full, a line lower; 'short' under the
 * first-letter form, at the small size and the stacked pitch; null for a capture that stacks its numbers or has
 * none); a narrow side that stacks its numbers makes the block as tall as its three small lines.
 */
function sheetLayout(captureWidth: number, targetWidth: number, height: number) {
  const gutter = SHEET_GAP * 2;
  const width = SHEET_GAP + captureWidth + gutter + targetWidth + SHEET_GAP;
  const scale = sheetScale(width);
  const line = glyphsSize('0', scale).height;
  const lead = 4 * scale;
  const flat = { brightness: 0, contrast: 0, saturation: 0 };
  // the form of the numbers depends on a side's width alone (every number is drawn with three decimals)
  const forms = [captureWidth, targetWidth].map((w) => {
    const lines = statsLines(flat, w);
    return { lines: lines.length, full: lines.length === 1 && lines[0] === fullLine(flat) };
  });
  const gaps = forms[0].full ? 'full' : forms[0].lines === 1 ? 'short' : null;
  const small = glyphsSize('0', 1).height;
  const stacked = STACK_PITCH * 2 + small;
  // a small line is centred in the height of a line at the sheet's scale; the short differences sit one pitch under it
  const shortGapTop = Math.floor((line - small) / 2) + STACK_PITCH;
  const statsH = Math.max(gaps === 'full' ? line * 2 + lead : gaps === 'short' ? shortGapTop + small : line, forms.some((f) => f.lines > 1) ? stacked : 0);
  const imageTop = SHEET_GAP + labelBarHeight(scale);
  const swatchTop = imageTop + height + SHEET_GAP;
  const swatch = 16 * scale;
  const statsTop = swatchTop + swatch + SHEET_GAP;
  // both sides' numbers in full are drawn at one size: the largest at which the line fits the narrower of them
  const textScale = Math.min(...forms.map((f, i) => (f.full ? fitScale(fullLine(flat), [captureWidth, targetWidth][i], scale) : scale)));
  return { width, height: statsTop + statsH + SHEET_GAP, scale, line, lead, gutter, gaps, shortGapTop, imageTop, swatchTop, swatch, statsTop, textScale };
}

/**
 * The sheet and the numbers for one capture and one target (decoded RGBA images). With `height` (the game's logical
 * height) the numbers are measured at that height, the capture sampled nearest-neighbour and the target box-filtered;
 * without it both are box-filtered to the sheet's height (at most 720). The sheet itself is drawn at that sheet height:
 * each side under its label bar (CAPTURE, TARGET), then its dominant colours from dark to light (so the two rows read
 * pair by pair) and a line of its brightness, contrast and saturation; under the capture's line, how far each number
 * is from the target's (capture minus target; after `VS TARGET` where the words are in full), so nobody subtracts by eye.
 * `palette` (the game's colours): the target is measured as the frame's grid and colours would draw it, nearest-neighbour
 * and snapped to them (a generated target's colours sit on no palette, so a box filter or its own off-ramp colours
 * read as patterns and lone dots that are not the look's); the sheet still shows it as it is.
 */
export function compareImages(capture: { width: number; height: number; data: Uint8Array }, target: { width: number; height: number; data: Uint8Array }, { height: logical = null, palette = null, accents = [] }: { height?: number | null; palette?: readonly number[] | null; accents?: readonly ReservedSignal[] } = {}): {
  sheet: { width: number; height: number; data: Uint8Array }; capture: ReturnType<typeof imageStats>; target: ReturnType<typeof imageStats>;
  /** The gradeable axes; `paletteDistance` is over the lit colours (near-black left out: NEAR_BLACK). */
  axes: Array<{ axis: string; capture: number; target: number; gap: number; rel: number | null }>; paletteDistance: number;
  measuredAt: { height: number; capture: 'nearest' | 'box'; target: 'box' | 'palette' }; regions: ReturnType<typeof regionReadout>;
  accents: Array<ReservedSignal & { capture: number; target: number }>;
} {
  const height = Math.min(MAX_HEIGHT, Math.max(capture.height, target.height));
  // both images go to one height: a long thin strip beside a frame would make a sheet of hundreds of megabytes
  const widthAt = (img: Frame) => Math.max(1, Math.round((img.width * height) / img.height));
  const L = sheetLayout(widthAt(capture), widthAt(target), height);
  if (L.width * L.height > MAX_SHEET_PIXELS) {
    throw new Error(`the sheet would be ${L.width}x${L.height} pixels (the ${capture.width}x${capture.height} capture and the ${target.width}x${target.height} target at one height), above ${MAX_SHEET_PIXELS.toLocaleString('en-US')}: compare images of similar shape (crop the strip, or pixelriver zoom both with a rect)`);
  }
  const a = resizeToHeight(capture, height);
  const b = resizeToHeight(target, height);
  const at = logical ?? height;
  const measured: { height: number; capture: 'nearest' | 'box'; target: 'box' | 'palette' } = { height: at, capture: logical ? 'nearest' : 'box', target: palette ? 'palette' : 'box' };
  const ma = logical ? nearestToHeight(capture, logical) : a;
  const mb = palette ? snapToPalette(nearestToHeight(target, at), palette).image : logical ? resizeToHeight(target, logical) : b;
  const sa = imageStats(ma);
  const sb = imageStats(mb);
  // each reserved signal's share in both, as measured: a lost accent shows as a number
  const shareA = accentShares(ma, accents.map((s) => s.colour)), shareB = accentShares(mb, accents.map((s) => s.colour));
  const accentRows = accents.map((s, i) => ({ ...s, capture: shareA[i], target: shareB[i] }));
  const sheet = { width: L.width, height: L.height, data: new Uint8Array(L.width * L.height * 4) };
  fill(sheet, 0, 0, sheet.width, sheet.height, SHEET_INK.bg);
  // both names at the size the longer one fits on its side, so one is never drawn larger than the other
  const nameScale = Math.min(labelScale('CAPTURE', a.width, L.scale), labelScale('TARGET', b.width, L.scale));
  /** One line of text in the numbers block, `row` lines down, centred in the height of a line at the sheet's scale. */
  const text = (line: string, x0: number, row: number, rgb: number[], scale: number) => drawGlyphs(sheet, line, x0, L.statsTop + row * (L.line + L.lead) + Math.floor((L.line - glyphsSize('0', scale).height) / 2), rgb, scale);
  const side = (label: string, img: Frame, stats: ReturnType<typeof imageStats>, x0: number) => {
    drawLabelBar(sheet, x0, SHEET_GAP, img.width, label, nameScale, L.scale);
    paste(sheet, img, x0, L.imageTop);
    // dark to light, so the two rows can be read pair by pair (the palette itself stays most frequent first)
    const byLuma = [...stats.palette].sort((p, q) => lum(p.rgb[0], p.rgb[1], p.rgb[2]) - lum(q.rgb[0], q.rgb[1], q.rgb[2]));
    const w = Math.max(4, Math.floor(img.width / SWATCHES));
    byLuma.forEach((c, i) => fill(sheet, x0 + i * w, L.swatchTop, w - 2, L.swatch, c.rgb));
    const lines = statsLines(stats, img.width);
    if (lines.length > 1) lines.forEach((l, i) => drawGlyphs(sheet, l, x0, L.statsTop + i * STACK_PITCH, SHEET_INK.muted, 1));
    else if (lines.length) text(lines[0], x0, 0, SHEET_INK.muted, lines[0] === fullLine(stats) ? L.textScale : 1);
  };
  side('CAPTURE', a, sa, SHEET_GAP);
  side('TARGET', b, sb, SHEET_GAP + a.width + L.gutter);
  if (L.gaps === 'full') {
    // the words in the quiet ink of the numbers, the differences in the ink of the names: they are what the line is for
    text(GAP_WORDS, SHEET_GAP, 1, SHEET_INK.muted, L.textScale);
    text(gapLine(sa, sb), SHEET_GAP, 1, SHEET_INK.text, L.textScale);
  } else if (L.gaps === 'short') {
    // no room for the words: the signed differences alone, in the ink of the names
    drawGlyphs(sheet, shortGapLine(sa, sb), SHEET_GAP, L.statsTop + L.shortGapTop, SHEET_INK.text, 1);
  }
  const axes = AXES.map((axis) => ({ axis, capture: sa[axis], target: sb[axis], gap: r3(sa[axis] - sb[axis]), rel: sb[axis] > 0 ? r3((sa[axis] - sb[axis]) / sb[axis]) : null }));
  // over the lit colours: a near-black background (its own axis) would otherwise make any two dark frames the same
  return { sheet, capture: sa, target: sb, axes, paletteDistance: paletteDistance(sa.litPalette, sb.litPalette), measuredAt: measured, regions: regionReadout(sa.regions, sb.regions), accents: accentRows };
}

/**
 * The note on a palette distance when both frames are mostly near-black (BACKGROUND_DOMINATED): the distance is over the
 * lit colours, the background left out, so it is not read as the frames' whole palette. Null otherwise.
 */
export function backgroundNote(capture: { 'near-black': number }, target: { 'near-black': number }): string | null {
  const [c, t] = [capture['near-black'], target['near-black']];
  if (c < BACKGROUND_DOMINATED || t < BACKGROUND_DOMINATED) return null;
  return `both frames are dominated by the near-black background (${Math.round(c * 100)}% of the capture, ${Math.round(t * 100)}% of the target): the palette distance is over the lit colours alone, and the near-black axis compares the background`;
}

// ------------------------------------------------------------------------------------------- logical height

/**
 * The whole-number scale a pixel-art view uses on a device short side: k = round(device short / short), moved
 * so the logical short side stays within 300-450 for a short of 360 (in proportion for another short).
 */
export function pixelScale(deviceShort: number, short: number) {
  const [lo, hi] = SHORT_BAND.map((v) => (v * short) / 360);
  let k = Math.max(1, Math.round(deviceShort / short));
  while (k > 1 && deviceShort / k < lo) k -= 1;
  while (deviceShort / k > hi) k += 1;
  return k;
}

function readText(file: string) {
  try {
    return existsSync(file) ? readFileSync(file, 'utf8') : null;
  } catch {
    return null;
  }
}

/**
 * The logical view of a pixel-art game. A fixed framing recorded under art/direction.md "## Resolution and on-screen
 * sizes" (a WxH there with "fixed framing", "fixed view" or "letterbox") comes first: `fixed: [W, H]`. Else `VIEW.pixelShort` in
 * src/core/constants.ts when `VIEW.pixelArt` is true, else the short side of the first WxH in that section when the
 * game is pixel art (the pixel-art trait, or that section says pixel art or whole-number scaling). Null for any other
 * game.
 */
export function pixelShortOf(root: string): { short: number; source: string; fixed?: [number, number] } | null {
  const direction = readText(path.join(root, 'pixelriver', 'wiki', 'art', 'direction.md'));
  const section = (direction?.split(/^## Resolution and on-screen sizes[ \t]*$/m)[1]?.split(/^## /m)[0] ?? '').replace(/TODO\(pixelriver\)[^\n]*/g, '');
  let traits: unknown = [];
  try {
    traits = JSON.parse(readText(path.join(root, 'pixelriver', 'project.json'))?.replace(/^\uFEFF/, '') ?? '{}').traits ?? [];
  } catch {
    traits = [];
  }
  const pixel = (Array.isArray(traits) && traits.includes('pixel-art')) || /pixel[- ]art|whole[- ]number/i.test(section);
  const m = pixel ? /\b(\d{2,4})\s*[x\u00d7]\s*(\d{2,4})\b/.exec(section) : null;
  const size: [number, number] | null = m ? [Number(m[1]), Number(m[2])] : null;
  const inRange = (v: number) => v >= 60 && v <= 2160;
  if (size && size.every(inRange) && /\bfixed[- ](?:framing|view)|(?<!\bno[ -])\bletterbox/i.test(section)) {
    return { short: Math.min(...size), source: `art/direction.md (${size.join('x')}, fixed framing)`, fixed: size };
  }
  const constants = readText(path.join(root, 'src', 'core', 'constants.ts'));
  // a property with or without its trailing comma (the last one of VIEW has none)
  if (constants && /^\s*pixelArt:\s*true\s*(?:,|$)/m.test(constants)) {
    const short = Number(/^\s*pixelShort:\s*(\d+)\s*(?:,|$)/m.exec(constants)?.[1] ?? 360);
    if (inRange(short)) return { short, source: `src/core/constants.ts (VIEW.pixelShort ${short})` };
  }
  if (!size) return null;
  const short = Math.min(...size);
  return inRange(short) ? { short, source: `art/direction.md (${size.join('x')})` } : null;
}

/** The pixels at the edge just outside `box` (where it leaves room) are one flat colour: letterbox bars. */
function barsAround({ width, height, data }: Frame, box: { x: number; y: number; width: number; height: number }) {
  const ring: number[] = [];
  for (let x = box.x; x < box.x + box.width; x++) {
    if (box.y > 0) ring.push((box.y - 1) * width + x);
    if (box.y + box.height < height) ring.push((box.y + box.height) * width + x);
  }
  for (let y = box.y; y < box.y + box.height; y++) {
    if (box.x > 0) ring.push(y * width + box.x - 1);
    if (box.x + box.width < width) ring.push(y * width + box.x + box.width);
  }
  if (!ring.length) return true;
  const o = ring[0] * 4;
  return ring.every((p) => [0, 1, 2].every((c) => Math.abs(data[p * 4 + c] - data[o + c]) <= 8));
}

/**
 * Where a fixed W x H view sits on a capture: letterboxed at the largest whole-number scale that fits, or, when
 * the capture shows game pixels instead of bars around that, at the fractional scale that fills it.
 */
export function fixedView(capture: { width: number; height: number; data: Uint8Array }, [W, H]: [number, number]): { box: { x: number; y: number; width: number; height: number }; scale: number } {
  const fill = Math.min(capture.width / W, capture.height / H);
  const at = (s: number) => {
    const [w, h] = [Math.min(capture.width, Math.round(W * s)), Math.min(capture.height, Math.round(H * s))];
    return { x: Math.floor((capture.width - w) / 2), y: Math.floor((capture.height - h) / 2), width: w, height: h };
  };
  const k = Math.floor(fill);
  if (k >= 1 && barsAround(capture, at(k))) return { box: at(k), scale: k };
  return { box: at(fill), scale: Math.round(fill * 100) / 100 };
}

/**
 * The height to measure a capture at: `height` when given, else the logical height of a pixel-art game: its logical
 * short side at the capture's whole-number scale (pixelScale), or a fixed framing's height with `crop`, the part of the
 * capture the view fills (fixedView). Null when neither is known.
 */
export function logicalHeight(root: string | null, capture: { width: number; height: number; data?: Uint8Array }, { height = null }: { height?: number | null } = {}): { height: number; source: string; crop?: { x: number; y: number; width: number; height: number } } | null {
  if (height) return { height, source: '--height' };
  const px = root ? pixelShortOf(root) : null;
  if (!px) return null;
  const { data } = capture;
  if (px.fixed && data) {
    const { box, scale } = fixedView({ width: capture.width, height: capture.height, data }, px.fixed);
    const how = Number.isInteger(scale) ? `${scale}x on this capture, letterboxed` : `a fractional ${scale}x fill on this capture`;
    return { height: px.fixed[1], source: `${px.source}, ${how}`, crop: box };
  }
  const k = pixelScale(Math.min(capture.width, capture.height), px.short);
  return { height: Math.max(1, Math.round(capture.height / k)), source: `${px.source}, ${k}x on this capture` };
}

// ------------------------------------------------------------------------------------------- named regions
// The per-region numbers reviewers and leads measured by hand with ffmpeg (luma percentiles of a crop, its mean colour)
// for `pixelriver scene regions`: one fit from target to capture, one set of statistics, one closeness that runs 0-100 with
// higher meaning closer. The numbers are cues for the crop pairs, never a score.

/** Luma 0-255 of an sRGB pixel: BT.601 weights at full range, what `ffmpeg -vf format=gray` gives. */
export const luma601 = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

/** Aspects that differ by more than this share are named: the fit then crops or pads one side. */
export const ASPECT_TOLERANCE = 0.02;

/**
 * How a target image maps onto a capture of another size (the one fit of `pixelriver scene regions` and `pixelriver zoom --match`):
 * the short sides fitted (heights for landscape or square images, widths when either is portrait), the long side
 * centred. A game camera keeps its vertical field of view, so a wider capture shows more at the sides, never a taller
 * frame. `capture = target * scale + (dx, dy)` and `target = (capture - (dx, dy)) * inverse`, each a single division
 * of whole numbers so whole-pixel edges stay exact; `clipped` when part of the target falls outside the capture.
 */
export function fitMap(target: { width: number; height: number }, capture: { width: number; height: number }): { axis: 'width' | 'height'; scale: number; inverse: number; dx: number; dy: number; aspectDiff: number; clipped: boolean } {
  const axis = target.width < target.height || capture.width < capture.height ? 'width' : 'height';
  const [tl, cl] = axis === 'width' ? [target.width, capture.width] : [target.height, capture.height];
  const dx = axis === 'width' ? 0 : (capture.width * tl - target.width * cl) / (2 * tl);
  const dy = axis === 'width' ? (capture.height * tl - target.height * cl) / (2 * tl) : 0;
  const aspectDiff = Math.abs(target.width / target.height - capture.width / capture.height) / (target.width / target.height);
  return { axis, scale: cl / tl, inverse: tl / cl, dx, dy, aspectDiff: Math.round(aspectDiff * 1000) / 1000, clipped: dx < -0.5 || dy < -0.5 };
}

type Size = { width: number; height: number };
/** The captures of a screen by how near the shape of each is to the target's, the nearest first (equal ones as given). */
export const byShape = <T,>(target: Size, list: readonly T[], sizeOf: (x: T) => Size): T[] => [...list].sort((a, b) => fitMap(target, sizeOf(a)).aspectDiff - fitMap(target, sizeOf(b)).aspectDiff);
/** What a compare sheet says of a capture that has not its target's shape, so nobody scores the difference as a gap; null within ASPECT_TOLERANCE. */
export function shapeNote(target: Size, capture: Size): string | null {
  const { aspectDiff } = fitMap(target, capture);
  if (!(aspectDiff > ASPECT_TOLERANCE)) return null;
  const wider = capture.width * target.height > target.width * capture.height;
  return `the capture is ${Math.round(aspectDiff * 100)}% ${wider ? 'wider' : 'narrower'} in shape than the target: ${wider ? 'more shows at the sides, and everything takes less of the width' : 'less shows at the sides, and everything takes more of the width'}: no gap`;
}

/**
 * Per output pixel along one axis, the source pixels [from, to) it averages: those whose centres its footprint covers,
 * else the one under its centre; clamped to the frame.
 */
function spans(start: number, length: number, count: number, size: number) {
  const out = new Int32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const a = start + (i * length) / count;
    const b = start + ((i + 1) * length) / count;
    let from = Math.ceil(a - 0.5);
    let to = Math.ceil(b - 0.5);
    if (to <= from) {
      from = Math.floor((a + b) / 2);
      to = from + 1;
    }
    from = Math.min(size - 1, Math.max(0, from));
    out[i * 2] = from;
    out[i * 2 + 1] = Math.min(size, Math.max(from + 1, to));
  }
  return out;
}

/**
 * The region `src` of a frame (fractional pixels allowed) resampled to width x height: each output pixel is the mean of
 * the source pixels whose centres its footprint covers, or the pixel under its centre when it covers none, so a box
 * filter when shrinking and nearest-neighbour when enlarging (resizeToHeight's rule, for a region). A whole-pixel
 * region at a whole-number factor gives `pixelriver zoom`'s zoomFrame bytes. The one resampler of `pixelriver zoom --match` and
 * `pixelriver scene regions`.
 */
export function resampleRect(frame: { width: number; height: number; data: Uint8Array }, src: { x: number; y: number; width: number; height: number }, width: number, height: number) {
  const cols = spans(src.x, src.width, width, frame.width);
  const rows = spans(src.y, src.height, height, frame.height);
  const data = new Uint8Array(width * height * 4);
  const px = frame.data;
  for (let y = 0; y < height; y++) {
    const y0 = rows[y * 2];
    const y1 = rows[y * 2 + 1];
    for (let x = 0; x < width; x++) {
      const x0 = cols[x * 2];
      const x1 = cols[x * 2 + 1];
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let i = (sy * frame.width + x0) * 4, end = (sy * frame.width + x1) * 4; i < end; i += 4) {
          r += px[i];
          g += px[i + 1];
          b += px[i + 2];
          a += px[i + 3];
        }
      }
      const n = (y1 - y0) * (x1 - x0);
      const o = (y * width + x) * 4;
      data[o] = Math.round(r / n);
      data[o + 1] = Math.round(g / n);
      data[o + 2] = Math.round(b / n);
      data[o + 3] = Math.round(a / n);
    }
  }
  return { width, height, data };
}

/**
 * The region `rect` of a frame enlarged `scale` times, nearest-neighbour (every source pixel becomes a scale x scale
 * block): `pixelriver zoom` at a whole-number --scale and the critic packet's pixel-art crop.
 * @param rect inside the frame
 * @param scale a whole number (anything else goes through resampleRect)
 */
export function zoomFrame(frame: { width: number; height: number; data: Uint8Array }, rect: { x: number; y: number; width: number; height: number }, scale: number) {
  const width = rect.width * scale;
  const height = rect.height * scale;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = rect.y + Math.floor(y / scale);
    for (let x = 0; x < width; x++) {
      const s = (sy * frame.width + rect.x + Math.floor(x / scale)) * 4;
      data.set(frame.data.subarray(s, s + 4), (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

/**
 * A rect given as fractions of the target ([x, y, w, h], 0-1) in whole pixels of an image `size`: its edges rounded,
 * through `fit` when the image is the capture (null: the target itself), clipped to the image.
 * @param [target] the target's size (with `fit`)
 */
export function mapRect(frac: readonly number[], size: { width: number; height: number }, fit: { scale: number; dx: number; dy: number } | null = null, target: { width: number; height: number } = size): { x: number; y: number; width: number; height: number; clipped: boolean } {
  const [fx, fy, fw, fh] = frac;
  const k = fit ? fit.scale : 1;
  const ox = fit ? fit.dx : 0;
  const oy = fit ? fit.dy : 0;
  const edges = [fx * target.width * k + ox, fy * target.height * k + oy, (fx + fw) * target.width * k + ox, (fy + fh) * target.height * k + oy].map((v) => Math.round(v));
  const x0 = Math.max(0, Math.min(size.width, edges[0]));
  const y0 = Math.max(0, Math.min(size.height, edges[1]));
  const x1 = Math.max(x0, Math.min(size.width, edges[2]));
  const y1 = Math.max(y0, Math.min(size.height, edges[3]));
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0, clipped: x0 !== edges[0] || y0 !== edges[1] || x1 !== edges[2] || y1 !== edges[3] };
}

const toLinear = (c: number) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const labF = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);

/** CIE L*a*b* (D65) of an sRGB colour, with its chroma C*ab and hue angle h (degrees, 0-360). */
export function labOf([r, g, b]: readonly number[]) {
  const [R, G, B] = [r, g, b].map(toLinear);
  const X = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047;
  const Y = 0.2126729 * R + 0.7151522 * G + 0.072175 * B;
  const Z = (0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883;
  const [fx, fy, fz] = [X, Y, Z].map(labF);
  const L = 116 * fy - 16;
  const a = 500 * (fx - fy);
  const bb = 200 * (fy - fz);
  const C = Math.hypot(a, bb);
  // a neutral colour has no hue: 0 below a twentieth of a chroma step
  const h = C < 0.05 ? 0 : ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360;
  return { L, a, b: bb, C, h };
}

const r1 = (v: number) => Math.round(v * 10) / 10;

/**
 * The numbers of one region of an RGBA image: luma (luma601) mean and p10/p50/p90/p99 (the value at index
 * floor(p x (n - 1)) of the sorted lumas, as the hand scripts took it), the mean colour in code space (an area
 * average) with its L*, chroma C*ab and hue, and detail: the mean luma step between neighbouring pixels (0-255), which
 * a flat or blurred surface lowers. Detail depends on scale: compare it only between crops of the same size.
 * @param [rect] default the whole image
 */
export function regionStats(img: { width: number; height: number; data: Uint8Array }, rect: { x: number; y: number; width: number; height: number } = { x: 0, y: 0, width: img.width, height: img.height }) {
  const hist = new Uint32Array(256);
  const Y = new Float32Array(rect.width * rect.height);
  let n = 0;
  let sumY = 0;
  const sum = [0, 0, 0];
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      const o = (y * img.width + x) * 4;
      const v = luma601(img.data[o], img.data[o + 1], img.data[o + 2]);
      Y[n] = v;
      hist[Math.min(255, Math.round(v))] += 1;
      sumY += Math.round(v);
      for (let c = 0; c < 3; c++) sum[c] += img.data[o + c];
      n += 1;
    }
  }
  if (!n) return { pixels: 0, mean: 0, p10: 0, p50: 0, p90: 0, p99: 0, hex: '#000000', L: 0, chroma: 0, hue: 0, detail: 0 };
  const at = (f: number) => {
    const want = Math.floor(f * (n - 1));
    let seen = 0;
    for (let v = 0; v < 256; v++) {
      seen += hist[v];
      if (seen > want) return v;
    }
    return 255;
  };
  let steps = 0;
  let pairs = 0;
  for (let y = 0; y < rect.height; y++) {
    for (let x = 0; x < rect.width; x++) {
      const p = y * rect.width + x;
      if (x + 1 < rect.width) {
        steps += Math.abs(Y[p + 1] - Y[p]);
        pairs += 1;
      }
      if (y + 1 < rect.height) {
        steps += Math.abs(Y[p + rect.width] - Y[p]);
        pairs += 1;
      }
    }
  }
  const rgb = sum.map((s) => Math.round(s / n));
  const lab = labOf(rgb);
  return {
    pixels: n,
    mean: r1(sumY / n),
    p10: at(0.1),
    p50: at(0.5),
    p90: at(0.9),
    p99: at(0.99),
    hex: `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`,
    L: r1(lab.L),
    chroma: r1(lab.C),
    hue: Math.round(lab.h) % 360,
    detail: pairs ? Math.round((steps / pairs) * 100) / 100 : 0,
  };
}

/** Below this detail (mean luma step) a target region counts as flat: the detail term is left out. */
export const FLAT_DETAIL = 0.5;

/**
 * How close a capture region is to the same target region, 0-100 (100: the same numbers): 100 - 3 x (tone + colour
 * + detail), floored at 0, where tone is the mean |difference| of luma p10, p50 and p90 in points of 100 (luma x
 * 100/255), colour the distance between the mean colours in the a*b* plane (chroma and hue together), and detail
 * min(10, 10 x |ln(capture detail / target detail)|), 0 when the target region is flat. Measure both at one size.
 * @param t target
 * @param c capture
 */
export function closeness(t: ReturnType<typeof regionStats>, c: ReturnType<typeof regionStats>): { closeness: number; tone: number; colour: number; detail: number } {
  const tone = ((Math.abs(c.p10 - t.p10) + Math.abs(c.p50 - t.p50) + Math.abs(c.p90 - t.p90)) / 3) * (100 / 255);
  const la = labOf(hexRgb(t.hex));
  const lb = labOf(hexRgb(c.hex));
  const colour = Math.hypot(la.a - lb.a, la.b - lb.b);
  const detail = t.detail < FLAT_DETAIL ? 0 : Math.min(10, 10 * Math.abs(Math.log(Math.max(c.detail, 0.01) / t.detail)));
  return { closeness: Math.max(0, Math.round(100 - 3 * (tone + colour + detail))), tone: r1(tone), colour: r1(colour), detail: r1(detail) };
}

const hexRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(String(hex).slice(i, i + 2), 16) || 0);

/**
 * One named region of a target and a capture: the region's whole pixels in the capture (clipped to it), the same part
 * of the target found back through the fit and resampled to that size (resampleRect), both measured there
 * (regionStats), the closeness, and the two same-size crops (for crop pairs). A region the capture clips (a target
 * wider than the capture) is compared over the part the capture shows, on both sides.
 * @param frac [x, y, w, h] as fractions of the target
 */
export function measureRegion(target: { width: number; height: number; data: Uint8Array }, capture: { width: number; height: number; data: Uint8Array }, frac: readonly number[]) {
  const fit = fitMap(target, capture);
  const cr = mapRect(frac, capture, fit, target);
  if (!cr.width || !cr.height) return null;
  // the capture rect's part of the target: target = (capture - offset) * inverse
  const src = { x: (cr.x - fit.dx) * fit.inverse, y: (cr.y - fit.dy) * fit.inverse, width: cr.width * fit.inverse, height: cr.height * fit.inverse };
  const tx0 = Math.max(0, Math.round(src.x));
  const ty0 = Math.max(0, Math.round(src.y));
  const tx1 = Math.min(target.width, Math.round(src.x + src.width));
  const ty1 = Math.min(target.height, Math.round(src.y + src.height));
  const targetRect = { x: tx0, y: ty0, width: Math.max(0, tx1 - tx0), height: Math.max(0, ty1 - ty0), clipped: cr.clipped };
  if (!targetRect.width || !targetRect.height) return null;
  const cCrop = cropFrame(capture, cr);
  const tCrop = resampleRect(target, src, cr.width, cr.height);
  const t = regionStats(tCrop);
  const c = regionStats(cCrop);
  return { targetRect, captureRect: cr, fit, target: t, capture: c, ...closeness(t, c), crops: { target: tCrop, capture: cCrop } };
}

/**
 * measureRegion for a region the game shows elsewhere (`gameRect`, fractions of the capture): the capture's crop at
 * the game rect, the target's at its own `rect` resampled to the capture's scale (the fit), so detail compares like for
 * like even when the two crops differ in size.
 */
export function measureMoved(target: Frame, capture: Frame, rect: readonly number[], gameRect: readonly number[]) {
  const fit = fitMap(target, capture);
  const cr = mapRect(gameRect, capture);
  const tr = mapRect(rect, target);
  if (!cr.width || !cr.height || !tr.width || !tr.height) return null;
  const tCrop = resampleRect(target, tr, Math.max(1, Math.round(tr.width * fit.scale)), Math.max(1, Math.round(tr.height * fit.scale)));
  const cCrop = cropFrame(capture, cr);
  const t = regionStats(tCrop);
  const c = regionStats(cCrop);
  return { targetRect: tr, captureRect: cr, fit, target: t, capture: c, ...closeness(t, c), crops: { target: tCrop, capture: cCrop } };
}

/** A box in whole pixels of a picture. */
export type Box = { x: number; y: number; width: number; height: number };
/** Where to compare the same thing in both pictures: its box in the capture and, where the target shows it elsewhere, in the target. */
export type NamedBox = { name: string; capture: Box; target: Box | null };

const hexOf = (rgb: readonly number[]) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/** A crop's median colour (each channel's median) and its bright end: the mean colour of its brightest tenth. */
export function cropColours(img: Frame): { median: string; bright: string } {
  const n = img.width * img.height;
  const channel = [0, 1, 2].map(() => new Uint32Array(256));
  const byLuma = new Uint32Array(256);
  const at = (i: number) => Math.min(255, Math.round(luma601(img.data[i], img.data[i + 1], img.data[i + 2])));
  for (let i = 0; i < n * 4; i += 4) {
    for (let c = 0; c < 3; c++) channel[c][img.data[i + c]] += 1;
    byLuma[at(i)] += 1;
  }
  const quantile = (hist: Uint32Array, share: number) => {
    const want = Math.floor(share * (n - 1));
    let seen = 0;
    for (let v = 0; v < 256; v++) {
      seen += hist[v];
      if (seen > want) return v;
    }
    return 255;
  };
  const from = quantile(byLuma, 0.9);
  const sum = [0, 0, 0];
  let bright = 0;
  for (let i = 0; i < n * 4; i += 4) {
    if (at(i) < from) continue;
    bright += 1;
    for (let c = 0; c < 3; c++) sum[c] += img.data[i + c];
  }
  return { median: hexOf(channel.map((h) => quantile(h, 0.5))), bright: hexOf(sum.map((s) => s / Math.max(1, bright))) };
}

/**
 * One named box of the capture against the target: `measureRegion`'s numbers and same-size crops, and both crops'
 * colours. Without a target box the same place is found through the fit (fitMap). Null when that place is outside the
 * target.
 */
export function measureBox(target: Frame, capture: Frame, box: NamedBox) {
  const share = (b: Box, of: Frame) => [b.x / of.width, b.y / of.height, b.width / of.width, b.height / of.height];
  const { capture: b } = box;
  const { dx, dy, inverse } = fitMap(target, capture);
  const m = box.target
    ? measureMoved(target, capture, share(box.target, target), share(b, capture))
    : measureRegion(target, capture, share({ x: (b.x - dx) * inverse, y: (b.y - dy) * inverse, width: b.width * inverse, height: b.height * inverse }, target));
  return m ? { name: box.name, ...m, colours: { capture: cropColours(m.crops.capture), target: cropColours(m.crops.target) } } : null;
}

/** What the compare sheet says last: its numbers must never be read as a verdict on the look. */
export const SHEET_LAST = 'These numbers measure colour, not quality';

/**
 * A compare sheet with what `pixelriver compare` adds under it: a line for each axis over its limit (`over`, in the
 * reject ink), the crops of each named box enlarged side by side (the capture's left, as above) with their median
 * colours, and SHEET_LAST.
 */
export function sheetWithFindings(sheet: Frame, over: readonly string[], boxes: readonly NonNullable<ReturnType<typeof measureBox>>[]): Frame {
  const pairs = boxes.length ? composeWrapped(boxes.map((b) => [{ img: b.crops.capture, label: `${b.name} ${b.colours.capture.median}` }, { img: b.crops.target, label: `target ${b.colours.target.median}` }]), { height: 300, maxWidth: Math.max(640, sheet.width) }) : null;
  const width = Math.max(sheet.width, pairs?.width ?? 0);
  const scale = sheetScale(width);
  const pitch = glyphsSize('0', scale).height + 4 * scale;
  const out = { width, height: sheet.height + (pairs?.height ?? 0) + (over.length + 1) * pitch + SHEET_GAP, data: new Uint8Array(0) };
  out.data = new Uint8Array(out.width * out.height * 4);
  fill(out, 0, 0, out.width, out.height, SHEET_INK.bg);
  paste(out, sheet, 0, 0);
  let y = sheet.height;
  const line = (text: string, rgb: number[]) => {
    drawText(out, text, SHEET_GAP, y, rgb, width - 2 * SHEET_GAP, scale);
    y += pitch;
  };
  for (const text of over) line(`Over the limit: ${text}`, SHEET_INK.missingText);
  if (pairs) {
    paste(out, pairs, 0, y);
    y += pairs.height;
  }
  line(SHEET_LAST, SHEET_INK.text);
  return out;
}

/** A decoded picture as the comparison reads it: RGBA, 8 bits a channel. */
type Frame = { width: number; height: number; data: Uint8Array };

/**
 * Compare two decoded pictures; `png` is the sheet encoded, when it is read. `height` measures at that height; `root` (the
 * project) lets a pixel-art game's logical height be found (logicalHeight); a fixed framing's letterbox bars are cut
 * off the capture first.
 */
export function comparePictures(capture: Frame, target: Frame, { height = null, root = null, palette = null, accents = [] }: { height?: number | null; root?: string | null; palette?: readonly number[] | null; accents?: readonly ReservedSignal[] } = {}) {
  const logical = logicalHeight(root, capture, { height });
  const result = compareImages(logical?.crop ? cropFrame(capture, logical.crop) : capture, target, { height: logical?.height ?? null, palette, accents });
  return { ...result, measuredAt: { ...result.measuredAt, source: logical?.source ?? null, targetRatio: target.height / result.measuredAt.height }, get png() { return encodePng(result.sheet); } };
}

/**
 * Read two PNG files and compare them (comparePictures): the packets' path, which reads PNG only and needs no browser.
 * `pixelriver compare` reads its pictures through picture.mts and calls comparePictures itself.
 */
export function compareFiles(captureFile: string, targetFile: string, options: { height?: number | null; root?: string | null; palette?: readonly number[] | null; accents?: readonly ReservedSignal[] } = {}) {
  const read = (f: string, what: string): Frame => {
    const buf = readFileSync(f);
    try {
      return decodePng(buf);
    } catch (err) {
      throw new Error(`the ${what} is not a PNG this decoder reads (${err instanceof Error ? err.message : String(err)}): capture with pixelriver playtest, or convert it to PNG`);
    }
  };
  return comparePictures(read(captureFile, 'capture'), read(targetFile, 'target'), options);
}
