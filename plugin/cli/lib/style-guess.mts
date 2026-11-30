// `pixelriver styles guess`: the numbers half of matching a creator's picture to an atlas style. It measures the picture
// (its pixel grid and logical size, colour count, ordered-dither share with the pixel kit's ditherStats, dark lines,
// key, temperature, aspect and a pixel / flat / glow / banded / smooth read) and ranks a shortlist of atlas styles
// across the families those numbers allow, each with a reason line. The numbers only shortlist: the agent decides by
// looking at the picture and the comparison sheet, checking each candidate's tells (commands/styles.mts `guess` says so
// and writes the sheet).
// Pure: no file access, no clock.
import { ditherStats } from './pixel-kit.mts';
import type { StyleEntry } from './styles.mts';

/** An RGBA picture, as png.mts decodes one. */
export type Rgba = { width: number; height: number; data: Uint8Array | Uint8ClampedArray };
/**
 * How the picture reads to the numbers: pixel art on a grid, flat colour fields, glow on black (bright lines with soft
 * halos over a mostly black frame), cel banding (dark outlines, shading in hard steps rather than ramps) or smooth
 * shading (painted or 3D).
 */
export type GuessRead = 'pixel' | 'flat' | 'glow' | 'banded' | 'smooth';
export type DitherBand = 'heavy' | 'light' | 'none';
/** What styles guess measures of a picture. */
export type GuessMeasure = {
  width: number; height: number; aspect: string;
  /** The pixel grid: one art pixel is `scale` picture pixels, starting at `offset`; `fit` is how much of the picture's edges fall on it (0-1). */
  grid: { scale: number; offset: [number, number]; fit: number };
  /**
   * How much the picture looks like pixel art (0-1): 1 on an exact grid; else from a repeating edge spacing
   * (`period`: picture pixels, as an image model draws pixel art on a loose grid; `prominence`: how strongly it
   * repeats) and the share of strong edges that run along the axes (`axis`), raised to PIXEL_POSSIBLE when the loose
   * test (`loose`, measured when there is no exact grid and no art at its own size) finds possible pixel art.
   */
  pixel: { likelihood: number; period: number | null; prominence: number; axis: number; loose: LooseTest | null };
  /** The picture at one sample per art pixel. */
  logical: { width: number; height: number };
  /** Distinct colours of the logical picture, and how many of the commonest cover 95% of it (5 bits a channel). */
  colours: number; colours95: number;
  /**
   * Ordered dither (pixel kit ditherStats on the logical picture): the kit share, the dithered surface and its band;
   * `approx` on a loose grid (each cell's middle averaged, 4 bits a channel); null when the picture is no pixel art.
   */
  dither: { share: number; cover: number; speckle: number; band: DitherBand; approx: boolean } | null;
  /** Dark lines: the share of edge pixels that are a dark line between brighter sides (outlines, ink). */
  lines: { share: number; dark: boolean };
  /**
   * Glow on black: the share of the picture that is black (no channel above 24), the shares that are bright (a channel
   * at 160 or more) and bright and strongly coloured (`vivid`), and of the lit pixels touching black, the share that
   * are dim (`soft`: a halo fading into the black, where a hard-edged shape on black meets it at full colour).
   */
  glow: { black: number; bright: number; vivid: number; soft: number };
  /**
   * Cel banding: of the shading changes (the picture's luma blurred over 3x3, then its slope), the share that are hard
   * steps rather than gentle ramps (`hard`), and the share of the picture in flat bands (`plateau`: connected areas of
   * one colour, each at least PLATEAU_MIN_AREA of the picture). Hatching, halftone dots and pixel art an image model
   * drew step hard too, but in specks and strokes too small to hold a band.
   */
  bands: { hard: number; plateau: number };
  luma: number; key: 'dark' | 'mid' | 'bright';
  temperature: 'warm' | 'cool' | 'neutral' | 'mono';
  read: GuessRead; readWhy: string;
};
/**
 * The loose test for pixel art an image model drew (soft cell edges, cells that drift and vary in size, so no exact or
 * steady grid): `stairs`, the share of the edges that run diagonally at a coarse scale yet along an axis pixel by pixel
 * (staircases); `blocks`, how much better cells of 3-8 picture pixels fit the picture at their best local offset than
 * at the others (block uniformity, each 48-pixel stretch of a row or column on its own, so the grid may drift); `cell`,
 * the cell size whose best offset gains most over the whole picture. `possible` when both pass.
 */
export type LooseTest = { cell: number; stairs: number; blocks: number; possible: boolean };

/**
 * One style of the shortlist: its score (the sum of the parts), how well its technique fits the picture's read (`fit`:
 * 4 or 3 a good fit, 1.5 near, below 0 a misfit; ties on the score go to the better fit), what matches and what differs.
 */
export type GuessCandidate = { id: string; name: string; family: string; route: string; score: number; fit: number; matches: string[]; differs: string[]; reason: string };

/** How many styles a shortlist holds by default, and at most. */
export const GUESS_TOP = 6;
export const GUESS_TOP_MAX = 12;
/** The kit share from which ordered dither reads heavy (the moody band starts at 9%) and light. */
const DITHER_HEAVY = 0.07;
const DITHER_LIGHT = 0.015;
const GRID_MAX = 16;
/** A picture pixel step that counts as an edge (luma, 0-255). */
const EDGE = 16;

const lumaAt = (d: Uint8Array | Uint8ClampedArray, i: number) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
const pct = (v: number) => `${Math.round(v * 100)}%`;

/** "16:9", "4:3", or the ratio to two places. */
export function aspectName(w: number, h: number): string {
  const r = w / h;
  for (const [name, v] of [['16:9', 16 / 9], ['4:3', 4 / 3], ['3:2', 3 / 2], ['1:1', 1], ['21:9', 21 / 9], ['9:16', 9 / 16], ['3:4', 3 / 4], ['2:1', 2]] as const) {
    if (Math.abs(r - v) / v < 0.02) return name;
  }
  const g = gcd(w, h);
  return w / g <= 32 ? `${w / g}:${h / g}` : r.toFixed(2);
}

/**
 * The pixel grid along one axis: for each scale 2..16 and offset, the share of edges (a step of EDGE or more between
 * neighbours) that fall on that scale's block boundaries. The largest scale whose best offset holds 85% or more wins;
 * else 1.
 */
function gridAxis(img: Rgba, horizontal: boolean): { scale: number; offset: number; fit: number } {
  const { width: W, height: H, data } = img;
  const n = horizontal ? W : H;
  const counts = new Float64Array(n);
  let total = 0;
  const step = Math.max(1, Math.floor((horizontal ? H : W) / 400));
  for (let a = 0; a < (horizontal ? H : W); a += step) {
    for (let b = 1; b < n; b++) {
      const i = horizontal ? (a * W + b) * 4 : (b * W + a) * 4;
      const j = horizontal ? i - 4 : i - W * 4;
      if (Math.abs(lumaAt(data, i) - lumaAt(data, j)) >= EDGE || Math.abs(data[i] - data[j]) >= EDGE * 2 || Math.abs(data[i + 2] - data[j + 2]) >= EDGE * 2) {
        counts[b] += 1;
        total += 1;
      }
    }
  }
  if (total < 50) return { scale: 1, offset: 0, fit: 0 };
  for (let s = Math.min(GRID_MAX, Math.floor(n / 24)); s >= 2; s--) {
    let best = 0;
    let at = 0;
    for (let o = 0; o < s; o++) {
      let on = 0;
      for (let b = o; b < n; b += s) on += counts[b];
      if (on > best) { best = on; at = o; }
    }
    const fit = best / total;
    if (fit >= 0.85) return { scale: s, offset: at, fit };
  }
  return { scale: 1, offset: 0, fit: 1 };
}

/**
 * A loose pixel grid along one axis: the edge-strength profile's autocorrelation, and its most prominent peak at a lag
 * of 3-24 picture pixels (the peak's height over the mean of its two neighbours). An image model's pixel art repeats
 * its pixel size without an exact grid; a painting or a render has no such peak.
 */
function periodAxis(img: Rgba, horizontal: boolean): { lag: number; prominence: number } {
  const { width: W, height: H, data } = img;
  const n = horizontal ? W : H;
  const m = horizontal ? H : W;
  const p = new Float64Array(n);
  const step = Math.max(1, Math.floor(m / 400));
  for (let a = 0; a < m; a += step) {
    for (let b = 1; b < n; b++) {
      const i = horizontal ? (a * W + b) * 4 : (b * W + a) * 4;
      const j = horizontal ? i - 4 : i - W * 4;
      p[b] += Math.abs(lumaAt(data, i) - lumaAt(data, j));
    }
  }
  let mean = 0;
  for (const v of p) mean += v;
  mean /= n;
  const q = p.map((v) => v - mean);
  const r = (lag: number) => {
    let sum = 0;
    for (let i = 0; i + lag < n; i++) sum += q[i] * q[i + lag];
    return sum / (n - lag);
  };
  const r0 = r(0);
  if (!(r0 > 0)) return { lag: 0, prominence: 0 };
  const rs = new Float64Array(26);
  for (let lag = 1; lag <= 25; lag++) rs[lag] = r(lag) / r0;
  let best = 0;
  let at = 0;
  for (let lag = 3; lag <= 24; lag++) {
    const prom = rs[lag] - (rs[lag - 1] + rs[lag + 1]) / 2;
    if (prom > best) {
      best = prom;
      at = lag;
    }
  }
  return { lag: at, prominence: best };
}

/** Of the strong edges (a luma step of 40 or more across a pixel), the share that run along an axis: pixel art's staircases do. */
function axisShare(img: Rgba): number {
  const { width: W, height: H, data } = img;
  const L = (x: number, y: number) => lumaAt(data, (y * W + x) * 4);
  let strong = 0;
  let axis = 0;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const gx = L(x + 1, y) - L(x - 1, y);
      const gy = L(x, y + 1) - L(x, y - 1);
      const big = Math.max(Math.abs(gx), Math.abs(gy));
      if (big <= 40) continue;
      strong += 1;
      if (Math.min(Math.abs(gx), Math.abs(gy)) < 0.15 * big) axis += 1;
    }
  }
  return strong ? axis / strong : 0;
}

/** The loose test's thresholds: the staircase share and the block uniformity from which a picture may be pixel art. */
const LOOSE_STAIRS = 0.42;
const LOOSE_BLOCKS = 0.64;
/** The largest side of the part of the picture the loose test reads (its middle): plenty of cells, bounded work. */
const LOOSE_SIDE = 1600;
/** The stretch of a row or column the block test fits cells to, and the cell sizes it tries (picture pixels). */
const LOOSE_SEG = 48;
const LOOSE_CELLS: readonly number[] = Array.from({ length: 21 }, (_, i) => 3 + i * 0.25);

/** The luma of the picture's middle, at most LOOSE_SIDE a side. */
function lumaRegion(img: Rgba): { w: number; h: number; L: Float32Array } {
  const w = Math.min(img.width, LOOSE_SIDE);
  const h = Math.min(img.height, LOOSE_SIDE);
  const x0 = (img.width - w) >> 1;
  const y0 = (img.height - h) >> 1;
  const L = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) L[y * w + x] = lumaAt(img.data, ((y0 + y) * img.width + x0 + x) * 4);
  return { w, h, L };
}

/** `L` blurred by a (2r+1)-square box (an integral image; clipped at the edges). */
function boxBlur(L: Float32Array, w: number, h: number, r: number): Float32Array {
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += L[y * w + x];
      I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w, x + r + 1);
      out[y * w + x] = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}

/** The Sobel gradient of `L` at index `i` (not on the border). */
function sobel(L: Float32Array, w: number, i: number): [number, number] {
  return [
    L[i - w + 1] + 2 * L[i + 1] + L[i + w + 1] - (L[i - w - 1] + 2 * L[i - 1] + L[i + w - 1]),
    L[i + w - 1] + 2 * L[i + w] + L[i + w + 1] - (L[i - w - 1] + 2 * L[i - w] + L[i - w + 1]),
  ];
}

/**
 * Of the edges (a Sobel step of 48 or more) that run diagonally at a coarse scale (the picture blurred over 9x9), the
 * share that run along an axis pixel by pixel: pixel art draws a slope as a staircase; paint, vector and 3D draw it as
 * a slope. 0 when fewer than 200 such edges.
 */
function staircaseShare(L: Float32Array, w: number, h: number): number {
  const R = 4;
  const B = boxBlur(L, w, h, R);
  let diagonal = 0;
  let stairs = 0;
  for (let y = R + 1; y < h - R - 1; y++) {
    for (let x = R + 1; x < w - R - 1; x++) {
      const i = y * w + x;
      const [fx, fy] = sobel(L, w, i);
      const fine = Math.max(Math.abs(fx), Math.abs(fy));
      if (fine < 48) continue;
      const [cx, cy] = sobel(B, w, i);
      const coarse = Math.max(Math.abs(cx), Math.abs(cy));
      if (coarse === 0 || Math.min(Math.abs(cx), Math.abs(cy)) < 0.5 * coarse) continue;
      diagonal += 1;
      if (Math.min(Math.abs(fx), Math.abs(fy)) < 0.25 * fine) stairs += 1;
    }
  }
  return diagonal >= 200 ? stairs / diagonal : 0;
}

/**
 * Block uniformity along rows and columns: each 48-pixel stretch with some contrast is cut into cells of each size in
 * LOOSE_CELLS at every whole offset; a cell's error is its luma variance. Per stretch, the best size's gain (how much
 * less error its best offset leaves than its offsets on average, 0-1), averaged with the stretches' contrast as weight:
 * `blocks`. Over all stretches, the size whose best offsets gain most: `cell`.
 */
function blockUniformity(L: Float32Array, w: number, h: number): { blocks: number; cell: number } {
  const S = LOOSE_SEG;
  const pre = new Float64Array(S + 1);
  const pre2 = new Float64Array(S + 1);
  const sse = (lo: number, hi: number) => {
    const n = hi - lo;
    if (n <= 0) return 0;
    const s = pre[hi] - pre[lo];
    return pre2[hi] - pre2[lo] - (s * s) / n;
  };
  const gainAt = new Float64Array(LOOSE_CELLS.length);
  const meanAt = new Float64Array(LOOSE_CELLS.length);
  let weight = 0;
  let local = 0;
  for (const horizontal of [true, false]) {
    const along = horizontal ? w : h;
    const across = horizontal ? h : w;
    const step = Math.max(1, Math.floor(across / 200));
    for (let a = 0; a < across; a += step) {
      for (let s0 = 0; s0 + S <= along; s0 += S) {
        for (let t = 0; t < S; t++) {
          const v = L[horizontal ? a * w + s0 + t : (s0 + t) * w + a];
          pre[t + 1] = pre[t] + v;
          pre2[t + 1] = pre2[t] + v * v;
        }
        const total = pre2[S] - (pre[S] * pre[S]) / S;
        // a stretch with no contrast (a luma deviation under 4) says nothing
        if (total < S * 16) continue;
        let best = 0;
        for (let k = 0; k < LOOSE_CELLS.length; k++) {
          const c = LOOSE_CELLS[k];
          let min = Infinity;
          let sum = 0;
          let n = 0;
          for (let o = 0; o < c; o++) {
            let err = 0;
            let lo = 0;
            for (let b = o; lo < S; b += c) {
              const hi = Math.min(S, Math.round(b));
              if (hi > lo) err += sse(lo, hi);
              lo = Math.max(lo, hi);
            }
            if (err < min) min = err;
            sum += err;
            n += 1;
          }
          const mean = sum / n;
          gainAt[k] += mean - min;
          meanAt[k] += mean;
          if (mean > 0) best = Math.max(best, (mean - min) / mean);
        }
        weight += total;
        local += total * best;
      }
    }
  }
  let at = 0;
  for (let k = 0; k < LOOSE_CELLS.length; k++) {
    const g = meanAt[k] > 0 ? gainAt[k] / meanAt[k] : 0;
    const bestSoFar = meanAt[at] > 0 ? gainAt[at] / meanAt[at] : 0;
    if (g > bestSoFar) at = k;
  }
  return { blocks: weight ? local / weight : 0, cell: LOOSE_CELLS[at] };
}

/** The loose test (LooseTest) on the picture's middle. */
export function looseTest(img: Rgba): LooseTest {
  const { w, h, L } = lumaRegion(img);
  const stairs = staircaseShare(L, w, h);
  const { blocks, cell } = blockUniformity(L, w, h);
  return { cell, stairs, blocks, possible: stairs >= LOOSE_STAIRS && blocks >= LOOSE_BLOCKS };
}

/** The picture at one sample per art pixel: the centre of each grid cell (opaque: alpha set to 255). */
function logicalOf(img: Rgba, s: number, ox: number, oy: number): { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> } {
  const w = Math.max(1, Math.floor((img.width - ox) / s));
  const h = Math.max(1, Math.floor((img.height - oy) / s));
  const out = new Uint8ClampedArray(w * h * 4);
  const c = s >> 1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sx = Math.min(img.width - 1, ox + x * s + c);
      const sy = Math.min(img.height - 1, oy + y * s + c);
      const i = (sy * img.width + sx) * 4;
      const o = (y * w + x) * 4;
      out[o] = img.data[i];
      out[o + 1] = img.data[i + 1];
      out[o + 2] = img.data[i + 2];
      out[o + 3] = 255;
    }
  }
  return { width: w, height: h, data: out };
}

/** A loose grid's cells as one pixel each: the mean of each cell's middle half, 4 bits a channel (what lossy noise leaves of an art pixel). */
function boxResample(img: Rgba, s: number): { width: number; height: number; data: Uint8ClampedArray } {
  const w = Math.floor(img.width / s);
  const h = Math.floor(img.height / s);
  const out = new Uint8ClampedArray(w * h * 4);
  const c0 = Math.floor(s / 4);
  const c1 = Math.max(c0 + 1, Math.ceil((s * 3) / 4));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let yy = y * s + c0; yy < y * s + c1; yy++) {
        for (let xx = x * s + c0; xx < x * s + c1; xx++) {
          const i = (yy * img.width + xx) * 4;
          r += img.data[i];
          g += img.data[i + 1];
          b += img.data[i + 2];
          n += 1;
        }
      }
      const o = (y * w + x) * 4;
      out[o] = (r / n) & 0xf0;
      out[o + 1] = (g / n) & 0xf0;
      out[o + 2] = (b / n) & 0xf0;
      out[o + 3] = 255;
    }
  }
  return { width: w, height: h, data: out };
}

/** A smaller copy for the colour and line counts of a large smooth picture: every k-th pixel. */
function thinned(img: Rgba, maxSide: number): Rgba {
  const k = Math.max(1, Math.ceil(Math.max(img.width, img.height) / maxSide));
  return k === 1 ? img : logicalOf(img, k, 0, 0);
}

/** Distinct colours, and how many of the commonest (5 bits a channel) cover 95% of the pixels; `flat`: neighbours equal. */
function colourCounts(img: Rgba): { exact: number; cover95: number; flat: number; gentle: number } {
  const exact = new Set<number>();
  const coarse = new Map<number, number>();
  const { width: W, height: H, data } = img;
  let flat = 0;
  let gentle = 0;
  let pairs = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      exact.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
      const k = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
      coarse.set(k, (coarse.get(k) ?? 0) + 1);
      if (x > 0) {
        const d = Math.abs(lumaAt(data, i) - lumaAt(data, i - 4)) + Math.abs(data[i] - data[i - 4]) + Math.abs(data[i + 2] - data[i - 2]);
        pairs += 1;
        if (d < 3) flat += 1;
        else if (d < 24) gentle += 1;
      }
    }
  }
  const sorted = [...coarse.values()].sort((a, b) => b - a);
  let seen = 0;
  let cover95 = 0;
  for (const n of sorted) {
    seen += n;
    cover95 += 1;
    if (seen >= 0.95 * W * H) break;
  }
  return { exact: exact.size, cover95, flat: pairs ? flat / pairs : 0, gentle: pairs ? gentle / pairs : 0 };
}

/** Dark lines: of the edge pixels, the share that are darker than the pixels on both sides along a row or a column. */
function darkLines(img: Rgba): { share: number; dark: boolean } {
  const { width: W, height: H, data } = img;
  let edges = 0;
  let lines = 0;
  const L = (x: number, y: number) => lumaAt(data, (y * W + x) * 4);
  for (let y = 2; y < H - 2; y++) {
    for (let x = 2; x < W - 2; x++) {
      const p = L(x, y);
      const right = L(x + 1, y);
      const down = L(x, y + 1);
      if (Math.abs(p - right) < 40 && Math.abs(p - down) < 40) continue;
      edges += 1;
      if (p > 70) continue;
      const across = (a: number, b: number) => a - p > 40 && b - p > 40;
      if (across(Math.max(L(x - 1, y), L(x - 2, y)), Math.max(L(x + 1, y), L(x + 2, y))) || across(Math.max(L(x, y - 1), L(x, y - 2)), Math.max(L(x, y + 1), L(x, y + 2)))) lines += 1;
    }
  }
  const share = edges ? lines / edges : 0;
  return { share, dark: share >= 0.12 };
}

/** The brightest channel below which a pixel counts as black for the glow read. */
const GLOW_BLACK = 24;

/** Mean luma (0-1) and the colour temperature of the picture's coloured pixels. */
function tone(img: Rgba): { luma: number; temperature: GuessMeasure['temperature'] } {
  const { width: W, height: H, data } = img;
  let sum = 0;
  let sat = 0;
  let warm = 0;
  let coloured = 0;
  for (let i = 0; i < W * H * 4; i += 4) {
    const r = data[i] / 255;
    const g = data[i + 1] / 255;
    const b = data[i + 2] / 255;
    sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const s = Math.max(r, g, b) - Math.min(r, g, b);
    sat += s;
    if (s > 0.12) {
      coloured += 1;
      warm += r - b;
    }
  }
  const n = W * H;
  const meanSat = sat / n;
  const lean = coloured ? warm / coloured : 0;
  const temperature = meanSat < 0.05 || coloured < n * 0.05 ? 'mono' : lean > 0.08 ? 'warm' : lean < -0.08 ? 'cool' : 'neutral';
  return { luma: sum / n, temperature };
}

/** The glow-on-black numbers (GuessMeasure `glow`). */
function glowOf(img: Rgba): GuessMeasure['glow'] {
  const { width: W, height: H, data } = img;
  const mx = new Uint8Array(W * H);
  for (let p = 0; p < W * H; p++) mx[p] = Math.max(data[p * 4], data[p * 4 + 1], data[p * 4 + 2]);
  let black = 0;
  let bright = 0;
  let vivid = 0;
  let edge = 0;
  let soft = 0;
  let n = 0;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const p = y * W + x;
      const v = mx[p];
      n += 1;
      if (v < GLOW_BLACK) {
        black += 1;
        continue;
      }
      if (v >= 160) {
        bright += 1;
        const min = Math.min(data[p * 4], data[p * 4 + 1], data[p * 4 + 2]);
        if ((v - min) / v >= 0.45) vivid += 1;
      }
      if (mx[p - 1] < GLOW_BLACK || mx[p + 1] < GLOW_BLACK || mx[p - W] < GLOW_BLACK || mx[p + W] < GLOW_BLACK) {
        edge += 1;
        if (v < 96) soft += 1;
      }
    }
  }
  return { black: n ? black / n : 0, bright: n ? bright / n : 0, vivid: n ? vivid / n : 0, soft: edge ? soft / edge : 0 };
}

/**
 * A flat band: a pixel is flat when each 4-neighbour is within PLATEAU_STEP of it on every channel (compression noise,
 * not shading); flat pixels join one area while each is within PLATEAU_DRIFT of the area's first pixel on every
 * channel (a slow ramp does not chain into one band); an area counts from PLATEAU_MIN_AREA of the picture.
 */
const PLATEAU_STEP = 6;
const PLATEAU_DRIFT = 14;
const PLATEAU_MIN_AREA = 0.0005;

/** The share of the picture in flat bands (GuessMeasure `bands.plateau`). */
function plateauOf(img: Rgba): number {
  const { width: W, height: H, data } = img;
  const n = W * H;
  const near = (p: number, q: number, tol: number) => Math.abs(data[p * 4] - data[q * 4]) <= tol && Math.abs(data[p * 4 + 1] - data[q * 4 + 1]) <= tol && Math.abs(data[p * 4 + 2] - data[q * 4 + 2]) <= tol;
  const flat = new Uint8Array(n);
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const p = y * W + x;
      if (near(p, p - 1, PLATEAU_STEP) && near(p, p + 1, PLATEAU_STEP) && near(p, p - W, PLATEAU_STEP) && near(p, p + W, PLATEAU_STEP)) flat[p] = 1;
    }
  }
  const seen = new Uint8Array(n);
  const stack: number[] = [];
  let banded = 0;
  for (let s = 0; s < n; s++) {
    if (!flat[s] || seen[s]) continue;
    seen[s] = 1;
    stack.push(s);
    let size = 0;
    while (stack.length) {
      const p = stack.pop() as number;
      size += 1;
      const x = p % W;
      for (const q of [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, p - W, p + W]) {
        if (q < 0 || q >= n || !flat[q] || seen[q] || !near(q, s, PLATEAU_DRIFT)) continue;
        seen[q] = 1;
        stack.push(q);
      }
    }
    if (size >= n * PLATEAU_MIN_AREA) banded += size;
  }
  return n ? banded / n : 0;
}

/** The cel-banding numbers (GuessMeasure `bands`): hard steps against gentle ramps in the 3x3-blurred luma, and the flat bands. */
function bandsOf(img: Rgba): GuessMeasure['bands'] {
  const { width: W, height: H, data } = img;
  if (W < 5 || H < 5) return { hard: 0, plateau: 0 };
  const L = new Float32Array(W * H);
  for (let p = 0; p < W * H; p++) L[p] = lumaAt(data, p * 4);
  const B = boxBlur(L, W, H, 1);
  let gentle = 0;
  let hard = 0;
  for (let y = 2; y < H - 2; y++) {
    for (let x = 2; x < W - 2; x++) {
      const p = y * W + x;
      const g = Math.max(Math.abs(B[p + 1] - B[p - 1]), Math.abs(B[p + W] - B[p - W])) / 2;
      if (g >= 12) hard += 1;
      else if (g >= 1.5 && g < 6) gentle += 1;
    }
  }
  return { hard: gentle + hard ? hard / (gentle + hard) : 0, plateau: plateauOf(img) };
}

/** The glow read's thresholds: mostly black, some bright lights, and their edges fading into the black. */
const GLOW_MIN_BLACK = 0.4;
const GLOW_MIN_BRIGHT = 0.01;
/** Of the lit (not black) pixels, the share that must be bright: lights, not a dim scene in the dark. */
const GLOW_MIN_BRIGHT_OF_LIT = 0.15;
const GLOW_MIN_SOFT = 0.9;
/**
 * The banded read's thresholds: dark outlines (a share of edges, below the `dark` mark), mostly hard steps, and enough
 * of the picture in flat bands (hatching, halftone and an image model's pixel art have the steps and outlines, not the
 * bands).
 */
const BANDED_MIN_LINES = 0.08;
const BANDED_MIN_HARD = 0.48;
const BANDED_MIN_PLATEAU = 0.1;

/** Measure a picture for styles guess. */
export function measurePicture(img: Rgba): GuessMeasure {
  if (img.width < 16 || img.height < 16) throw new RangeError(`the picture is ${img.width}x${img.height}: styles guess needs at least 16x16 pixels`);
  const gx = gridAxis(img, true);
  const gy = gridAxis(img, false);
  const scale = gx.scale === gy.scale ? gx.scale : 1;
  const fit = scale > 1 ? Math.min(gx.fit, gy.fit) : 0;
  const logical = scale > 1 ? logicalOf(img, scale, gx.offset, gy.offset) : null;
  const counted = logical ?? thinned(img, 640);
  const colours = colourCounts(counted);
  // small and few colours at native size is pixel art too (a game's own 320x180 frame)
  const native = scale === 1 && img.width <= 640 && img.height <= 640 && (colours.exact <= 128 || colours.flat >= 0.4);
  const glow = glowOf(counted);
  const bands = bandsOf(counted);
  const lines = darkLines(counted);
  const glowing = glow.black >= GLOW_MIN_BLACK && glow.bright >= GLOW_MIN_BRIGHT && glow.bright >= (1 - glow.black) * GLOW_MIN_BRIGHT_OF_LIT && glow.soft >= GLOW_MIN_SOFT;
  let read: GuessRead;
  let readWhy: string;
  if (scale > 1) {
    read = 'pixel';
    readWhy = `a ${scale}x pixel grid (${pct(fit)} of the edges on it)`;
  } else if (native) {
    read = 'pixel';
    readWhy = `${img.width}x${img.height} with ${colours.exact} colours and ${pct(colours.flat)} of neighbours the same colour (art at its own size)`;
  } else if (glowing) {
    read = 'glow';
    readWhy = `${pct(glow.black)} of it is black, ${pct(glow.bright)} is bright light (${pct(glow.vivid)} strongly coloured), and ${pct(glow.soft)} of the lit edges fade into the black (glow on black: bright lines with soft halos, as bloom draws them)`;
  } else if (colours.cover95 <= 48 && colours.flat >= 0.55) {
    read = 'flat';
    readWhy = `${colours.cover95} colours cover 95% and ${pct(colours.flat)} of neighbours are the same colour (flat fields, no pixel grid)`;
  } else if (lines.share >= BANDED_MIN_LINES && bands.hard >= BANDED_MIN_HARD && bands.plateau >= BANDED_MIN_PLATEAU) {
    read = 'banded';
    readWhy = `dark outlines on ${pct(lines.share)} of the edges, ${pct(bands.hard)} of its shading changes are hard steps, not ramps, and ${pct(bands.plateau)} of it lies in flat bands (cel banding: toon shading in 3D, cel-painted 2D or an inked cartoon)`;
  } else {
    read = 'smooth';
    readWhy = `no pixel grid; ${colours.cover95} colours cover 95%, ${pct(colours.gentle)} of neighbours shade gently (painted or rendered: the numbers cannot tell 2D paint from 3D)`;
  }
  const art = logical ?? (native ? counted : null);
  let dither: GuessMeasure['dither'] = null;
  // a loose grid (an image model's pixel art) when there is no exact one: the period and the edges' directions
  let pixel: GuessMeasure['pixel'];
  if (art) pixel = { likelihood: 1, period: scale > 1 ? scale : 1, prominence: 1, axis: 1, loose: null };
  else {
    const big = thinned(img, 1400);
    const ph = periodAxis(big, true);
    const pv = periodAxis(big, false);
    const prominence = Math.min(ph.prominence, pv.prominence);
    const agree = ph.lag > 0 && pv.lag > 0 && Math.abs(ph.lag - pv.lag) <= Math.max(1, Math.min(ph.lag, pv.lag) * 0.25);
    const axis = axisShare(thinned(img, 800));
    const steady = clamp01(clamp01((prominence - 0.06) / 0.2) * (agree ? 0.65 : 0.3) + clamp01((axis - 0.45) / 0.3) * 0.35);
    // no steady grid: the loose test (staircases, blocky cells on a drifting grid) may still find pixel art
    const loose = steady < PIXEL_POSSIBLE ? looseTest(img) : null;
    const raised = loose !== null && loose.possible;
    const likelihood = raised ? PIXEL_POSSIBLE : steady;
    // the steady grid's period where it was trusted, else the loose test's cell
    const period = raised && steady < PIXEL_MAYBE ? loose.cell : agree ? (ph.lag + pv.lag) / 2 : null;
    pixel = { likelihood, period, prominence, axis, loose };
    // a loose grid's dither, measured on its cells: approximate, and only where pixel art is plausible and its grid
    // steady (cells that drift, as the loose test finds them, put no cell under its art pixel: no pattern reads)
    if (pixel.period !== null && pixel.period <= 12 && steady >= PIXEL_MAYBE) {
      const st = ditherStats(boxResample(img, Math.round(pixel.period)));
      const band: DitherBand = st.share >= DITHER_HEAVY ? 'heavy' : st.share >= DITHER_LIGHT ? 'light' : 'none';
      dither = { share: st.share, cover: st.covShare, speckle: st.speckleShare, band, approx: true };
    }
    if (likelihood >= 0.5) {
      read = 'pixel';
      readWhy = `no exact pixel grid, but its edges repeat every ${pixel.period === null ? 'few' : Math.round(pixel.period)} pixels and ${pct(axis)} of them run along the axes (pixel art drawn on a loose grid, as an image model draws it: ${pct(likelihood)} likely)`;
    } else if (raised) {
      readWhy += `; yet it may be pixel art an image model drew (no steady grid, soft cell edges): ${pct(loose.stairs)} of its slopes are staircases and cells of about ${loose.cell} pixels fit it (block uniformity ${pct(loose.blocks)}), so pixel styles stay in play beside the others`;
    }
  }
  if (art) {
    const st = ditherStats({ width: art.width, height: art.height, data: Uint8ClampedArray.from(art.data) });
    const band: DitherBand = st.share >= DITHER_HEAVY ? 'heavy' : st.share >= DITHER_LIGHT ? 'light' : 'none';
    dither = { share: st.share, cover: st.covShare, speckle: st.speckleShare, band, approx: false };
  }
  const t = tone(counted);
  return {
    width: img.width, height: img.height, aspect: aspectName(img.width, img.height),
    grid: { scale, offset: scale > 1 ? [gx.offset, gy.offset] : [0, 0], fit },
    pixel,
    logical: logical ? { width: logical.width, height: logical.height } : pixel.period !== null && pixel.period > 1 && !art ? { width: Math.round(img.width / pixel.period), height: Math.round(img.height / pixel.period) } : { width: img.width, height: img.height },
    colours: colours.exact, colours95: colours.cover95,
    dither,
    lines,
    glow, bands,
    luma: t.luma, key: t.luma < 0.34 ? 'dark' : t.luma > 0.58 ? 'bright' : 'mid',
    temperature: t.temperature,
    read, readWhy,
  };
}

/**
 * The picture's art-pixel grid, as styles guess finds it: `exact` (every art pixel a `scale` x `scale` block from
 * `offset`), `loose` (an image model's pixel art: its edges repeat every `scale` picture pixels, no exact grid), `native`
 * (pixel art at its own size) or `none` (no grid the numbers can find). `width` x `height` is the art's own size.
 */
export type ArtGrid = { kind: 'exact' | 'loose' | 'native' | 'none'; scale: number; offset: [number, number]; width: number; height: number; why: string };

/** The art-pixel grid of a measured picture (measurePicture): the guess's own grid, period and native reads. */
export function artGridOf(m: GuessMeasure): ArtGrid {
  if (m.grid.scale > 1) return { kind: 'exact', scale: m.grid.scale, offset: m.grid.offset, width: m.logical.width, height: m.logical.height, why: `a ${m.grid.scale}x pixel grid (${pct(m.grid.fit)} of the edges on it)` };
  if (m.read === 'pixel' && m.pixel.period === 1) return { kind: 'native', scale: 1, offset: [0, 0], width: m.width, height: m.height, why: 'pixel art at its own size' };
  // the loose grid the guess measures dither on: a period it trusts on a picture that may be pixel art
  const p = m.pixel.period;
  if (p !== null && p > 1 && p <= 12 && m.pixel.likelihood >= PIXEL_MAYBE) {
    const loose = m.pixel.loose;
    const why = loose !== null && loose.possible && loose.cell === p
      ? `no exact or steady grid; blocky cells of about ${p} pixels with staircase slopes (pixel art an image model drew, its cells drifting: ${pct(m.pixel.likelihood)} likely)`
      : `no exact grid; its edges repeat every ${Math.round(p * 10) / 10} pixels (pixel art on a loose grid, ${pct(m.pixel.likelihood)} likely)`;
    return { kind: 'loose', scale: p, offset: [0, 0], width: Math.max(1, Math.round(m.width / p)), height: Math.max(1, Math.round(m.height / p)), why };
  }
  return { kind: 'none', scale: 1, offset: [0, 0], width: m.width, height: m.height, why: 'no pixel grid the numbers can find' };
}

/** The picture at one sample per art pixel of its grid: an exact grid's cell centres, else the picture as it is (a loose grid is the caller's resample). */
export function exactArtPixels(img: Rgba, grid: ArtGrid): { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> } | null {
  return grid.kind === 'exact' ? logicalOf(img, grid.scale, grid.offset[0], grid.offset[1]) : null;
}

/**
 * How exactly the picture is its art pixels scaled up: the share (0-1) of the picture's pixels inside the grid's whole
 * cells whose colour is their cell's sample (exactArtPixels), each channel within 2. A whole-number upscale (a 2x
 * capture) is 1; art with real detail finer than its grid (1 px dither over chunky 2 px blocks) is less, though most of
 * its edges sit on the grid. 0 for a grid that is not exact.
 */
export function upscaleFit(img: Rgba, grid: ArtGrid): number {
  if (grid.kind !== 'exact') return 0;
  const s = grid.scale, [ox, oy] = grid.offset;
  const w = Math.floor((img.width - ox) / s), h = Math.floor((img.height - oy) / s), c = s >> 1;
  let same = 0, all = 0;
  for (let cy = 0; cy < h; cy++) {
    for (let cx = 0; cx < w; cx++) {
      const k = ((oy + cy * s + c) * img.width + ox + cx * s + c) * 4;
      for (let y = oy + cy * s; y < oy + (cy + 1) * s; y++) {
        for (let x = ox + cx * s; x < ox + (cx + 1) * s; x++) {
          const i = (y * img.width + x) * 4;
          all += 1;
          if (Math.abs(img.data[i] - img.data[k]) <= 2 && Math.abs(img.data[i + 1] - img.data[k + 1]) <= 2 && Math.abs(img.data[i + 2] - img.data[k + 2]) <= 2) same += 1;
        }
      }
    }
  }
  return all ? same / all : 0;
}

/** A PNG's width and height from its IHDR (the first 24 bytes), or null when the bytes are no PNG. */
export function pngSize(bytes: ArrayLike<number>): { width: number; height: number } | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || !sig.every((b, i) => bytes[i] === b)) return null;
  const u32 = (o: number) => ((bytes[o] << 24) >>> 0) + (bytes[o + 1] << 16) + (bytes[o + 2] << 8) + bytes[o + 3];
  return { width: u32(16), height: u32(20) };
}

/** The techniques each read fits, and how well: the first list best. */
const READ_FIT: Record<GuessRead, { good: string[]; near: string[]; far: string[] }> = {
  pixel: { good: ['pixel'], near: ['sprite-3d', 'retro-3d', 'glyph'], far: [] },
  flat: { good: ['vector-flat', 'silhouette', 'glow-vector', 'glyph', 'craft', 'ink-cartoon'], near: ['anime-2d', 'low-poly', 'toon-3d', 'painted-2d'], far: ['pixel'] },
  glow: { good: ['glow-vector'], near: ['glyph', 'vector-flat', 'silhouette'], far: ['pixel'] },
  banded: { good: ['toon-3d', 'anime-2d'], near: ['ink-cartoon', 'vector-flat', 'media-2d', 'painted-2d', 'painted-3d', 'low-poly', 'craft', 'sprite-3d'], far: ['pixel', 'glyph'] },
  smooth: { good: ['painted-2d', 'media-2d', 'anime-2d', 'toon-3d', 'pbr-3d', 'painted-3d', 'captured', 'low-poly', 'voxel', 'retro-3d', 'ink-cartoon', 'craft', 'sprite-3d'], near: ['vector-flat', 'glow-vector', 'silhouette'], far: ['pixel', 'glyph'] },
};
const READ_WORDS: Record<GuessRead, string> = { pixel: 'pixel art', flat: 'flat colour', glow: 'glow on black', banded: 'cel banding', smooth: 'smooth shading' };

/** The pixel-art likelihood from which the pixel styles alone fit, and from which they fit beside the other read's. */
const PIXEL_SURE = 0.5;
const PIXEL_MAYBE = 0.2;
/** The likelihood the loose test gives a picture it finds may be pixel art: both reads stay in play. */
const PIXEL_POSSIBLE = 0.35;

/** How well a technique fits a read: 4 (pixel) or 3 for a good fit, 1.5 near, -4 far, else -2. */
function fitOf(read: GuessRead, technique: string): number {
  const fit = READ_FIT[read];
  if (fit.good.includes(technique)) return read === 'pixel' ? 4 : 3;
  if (fit.near.includes(technique)) return 1.5;
  return fit.far.includes(technique) ? -4 : -2;
}
const DITHER_ORDER: DitherBand[] = ['none', 'light', 'heavy'];

/** A style's default resolution, the first "WxH" of its `defaults.resolution`, or null. */
function resolutionOf(e: StyleEntry): [number, number] | null {
  const v = e.defaults.resolution;
  const m = typeof v === 'string' ? /(\d{2,4})\s*x\s*(\d{2,4})/.exec(v) : null;
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/**
 * A style's palette size from its `defaults.palette` ("8-24 base colours", "exactly 4 shades", "16 colours"), or null.
 * A range of colours wins over a range of something else ("16-24 dark named ramps … (about 100-150 colours in a frame)").
 */
function paletteOf(e: StyleEntry): [number, number] | null {
  const v = e.defaults.palette;
  if (typeof v !== 'string') return null;
  const range = /(\d{1,3})\s*[-–]\s*(\d{1,3})\s+(?:base\s+)?(?:colours|colors|shades)\b/i.exec(v) ?? /(\d{1,3})\s*[-–]\s*(\d{1,3})\b/.exec(v);
  if (range) return [Number(range[1]), Number(range[2])];
  const one = /(?:exactly\s+)?(\d{1,3})\s+(?:base\s+)?(?:colours|colors|shades)/i.exec(v);
  return one ? [Number(one[1]), Number(one[1])] : null;
}

/** One style scored against the measurements: the parts, each with what it says. */
export function scoreStyle(e: StyleEntry, m: GuessMeasure): GuessCandidate {
  let score = 0;
  const matches: string[] = [];
  const differs: string[] = [];
  const technique = e.axes.technique;
  // how well the technique fits the read the score took (fitOf)
  let fit = 0;
  if (technique === undefined) {
    differs.push('the atlas names no technique for it');
  } else {
    // pixel art against the other read, weighted by how likely the picture is pixel art: a loose grid keeps both in play
    const other: GuessRead = m.read === 'pixel' ? (m.colours95 <= 48 ? 'flat' : 'smooth') : m.read;
    const p = m.pixel.likelihood;
    const pixelFit = fitOf('pixel', technique);
    const otherFit = fitOf(other, technique);
    // likely pixel art: pixel styles; unlikely: the other read's; between: both, each at half its fit (a misfit costs nothing)
    const both = p >= PIXEL_SURE ? null : p >= PIXEL_MAYBE ? (Math.max(0, pixelFit) + Math.max(0, otherFit)) / 2 : null;
    score += both ?? (p >= PIXEL_SURE ? pixelFit : otherFit);
    const [read, f] = p >= PIXEL_SURE || (both !== null && pixelFit >= otherFit) ? ['pixel', pixelFit] as const : [other, otherFit] as const;
    fit = f;
    if (f >= 3) matches.push(`${READ_WORDS[read]} (${technique})`);
    else if (f > 0) matches.push(`close to ${READ_WORDS[read]} (${technique})`);
    else differs.push(`${technique}, not ${READ_WORDS[m.read]}`);
  }
  const key = e.axes.key;
  if (key === m.key) {
    score += 1;
    matches.push(`${m.key} key`);
  } else if ((key === 'dark' && m.key === 'bright') || (key === 'bright' && m.key === 'dark')) {
    score -= 1;
    differs.push(`${key} key, the picture is ${m.key}`);
  }
  const temp = e.axes.temperature;
  if (temp === undefined) {
    // no temperature in the atlas: nothing to compare
  } else if (temp === m.temperature) {
    score += temp === 'mono' ? 1 : 0.5;
    matches.push(temp === 'mono' ? 'monochrome' : `${temp} colour`);
  } else if ((temp === 'warm' && m.temperature === 'cool') || (temp === 'cool' && m.temperature === 'warm') || (temp === 'mono') !== (m.temperature === 'mono')) {
    if (temp !== 'varies' && temp !== 'split') {
      score -= 0.5;
      differs.push(`${temp} colour, the picture is ${m.temperature}`);
    }
  }
  if (m.dither) {
    const want = DITHER_ORDER.find((b) => b === e.defaults.dither);
    const at = want === undefined ? -1 : DITHER_ORDER.indexOf(want);
    const got = DITHER_ORDER.indexOf(m.dither.band);
    if (want !== undefined) {
      if (at === got) {
        score += want === 'none' ? 0.5 : 2;
        matches.push(want === 'none' ? 'no ordered dither' : `${want} ordered dither (${pct(m.dither.share)})`);
      } else if (Math.abs(at - got) === 1) {
        score += 0.25;
        differs.push(`${want} dither, the picture's is ${m.dither.band} (${pct(m.dither.share)})`);
      } else {
        score -= 1.5;
        differs.push(`${want} dither, the picture's is ${m.dither.band} (${pct(m.dither.share)})`);
      }
    }
    const res = m.dither.approx ? null : resolutionOf(e);
    if (res) {
      const off = Math.abs(Math.log2(m.logical.height / res[1]));
      if (off <= 0.15) {
        score += 1.5;
        matches.push(`its ${res[0]}x${res[1]} (the picture's art is ${m.logical.width}x${m.logical.height})`);
      } else if (off <= 0.6) {
        score += 0.5;
        matches.push(`near its ${res[0]}x${res[1]}`);
      } else {
        score -= 0.5;
        differs.push(`its ${res[0]}x${res[1]}, the picture's art is ${m.logical.width}x${m.logical.height}`);
      }
    }
  }
  // a colour count says something only of pixel art and flat fields (glow, banding and shading blend thousands)
  if ((m.read === 'pixel' || m.read === 'flat') && !m.dither?.approx && (m.read !== 'pixel' || m.grid.scale > 1 || m.pixel.likelihood === 1)) {
    const pal = paletteOf(e);
    if (pal) {
      if (m.colours >= pal[0] * 0.6 && m.colours <= pal[1] * 1.6) {
        score += 0.75;
        matches.push(`${m.colours} colours (its ${pal[0] === pal[1] ? pal[0] : `${pal[0]}-${pal[1]}`})`);
      } else if (m.colours > pal[1] * 3 || m.colours < pal[0] * 0.3) {
        score -= 0.5;
        differs.push(`${pal[0] === pal[1] ? pal[0] : `${pal[0]}-${pal[1]}`} colours, the picture has ${m.colours}`);
      }
    }
  }
  const line = e.axes.lineshade;
  const outlined = line !== undefined && /^outline|ink/.test(line);
  // the banded read takes dark outlines (from BANDED_MIN_LINES of the edges) as part of it
  const dark = m.lines.dark || m.read === 'banded';
  if (dark && outlined) {
    score += 1;
    matches.push('dark outlines');
  } else if (!dark && (line === 'none-flat' || line === 'soft-painted' || line === 'lit-smooth' || line === 'dither')) {
    score += 0.5;
    matches.push('no dark outlines');
  } else if (dark && !outlined && line !== 'glow') {
    score -= 0.25;
    differs.push('it draws no outlines, the picture has dark lines');
  }
  if (e.tier === 'core') score += 0.2;
  const round = Math.round(score * 100) / 100;
  const reason = [matches.length ? `matches: ${matches.join(', ')}` : null, differs.length ? `differs: ${differs.join('; ')}` : null].filter((s) => s !== null).join(' · ');
  return { id: e.id, name: e.name, family: e.family, route: e.route, score: round, fit, matches, differs, reason: reason || 'nothing measured speaks for or against it' };
}

/** Best first: the higher score, then the better technique fit, then the id (so equal styles keep one order). */
const byScore = (a: GuessCandidate, b: GuessCandidate) => b.score - a.score || b.fit - a.fit || (a.id < b.id ? -1 : 1);

/**
 * The shortlist: every style scored, best first, at most two thirds of `top` (rounded up) from one family while
 * others are left, so a shortlist spans the families the numbers allow. On a picture that may or may not be pixel art
 * (a likelihood between PIXEL_MAYBE and PIXEL_SURE), the best-fitting pixel-art styles stand beside the others: at
 * least a third of `top` (rounded down, at least one) and at most half (rounded up) while others are left. Styles on
 * the same score go by technique fit before name (byScore).
 */
export function shortlist(atlas: readonly StyleEntry[], m: GuessMeasure, top: number = GUESS_TOP): GuessCandidate[] {
  const all = atlas.map((e) => scoreStyle(e, m)).sort(byScore);
  const cap = Math.ceil((top * 2) / 3);
  const both = m.pixel.likelihood >= PIXEL_MAYBE && m.pixel.likelihood < PIXEL_SURE;
  const pixelCap = both ? Math.ceil(top / 2) : top;
  const isPixel = new Set(atlas.filter((e) => e.axes.technique === 'pixel').map((e) => e.id));
  const out: GuessCandidate[] = [];
  const per = new Map<string, number>();
  let pixels = 0;
  // the pixel styles' own places first, on a picture that may be pixel art
  for (const c of both ? all.filter((s) => isPixel.has(s.id)).slice(0, Math.max(1, Math.floor(top / 3))) : []) {
    out.push(c);
    per.set(c.family, (per.get(c.family) ?? 0) + 1);
    pixels += 1;
  }
  for (const c of all) {
    if (out.includes(c)) continue;
    if (out.length >= top) break;
    if ((per.get(c.family) ?? 0) >= cap) continue;
    if (isPixel.has(c.id) && pixels >= pixelCap) continue;
    out.push(c);
    per.set(c.family, (per.get(c.family) ?? 0) + 1);
    if (isPixel.has(c.id)) pixels += 1;
  }
  for (const c of all) {
    if (out.length >= top) break;
    if (!out.includes(c)) out.push(c);
  }
  return out.sort(byScore);
}

/** The measurements in one line: "4x pixel grid -> 320x180 art (16:9) · 23 colours · heavy ordered dither 12% · …". */
export function measureLine(m: GuessMeasure): string {
  const parts = [
    m.read === 'pixel' && m.grid.scale > 1 ? `${m.grid.scale}x pixel grid -> ${m.logical.width}x${m.logical.height} art` : `${m.width}x${m.height}`,
    m.aspect,
    m.read === 'pixel' || m.read === 'flat' ? `${m.colours} colours` : `${m.colours95} colours cover 95%`,
    m.dither ? `${m.dither.approx ? 'about ' : ''}${m.dither.band === 'none' ? 'no' : m.dither.band} ordered dither (${pct(m.dither.share)} of the art, ${pct(m.dither.cover)} dithered surface)` : null,
    m.lines.dark || m.read === 'banded' ? `dark outlines (${pct(m.lines.share)} of edges)` : 'no dark outlines',
    `${m.key} key`,
    m.temperature === 'mono' ? 'monochrome' : `${m.temperature} colour`,
    `reads as ${READ_WORDS[m.read]}: ${m.readWhy}`,
  ];
  return parts.filter((p) => p !== null).join(' · ');
}

/**
 * The line `styles guess` prints when the picture is pixel art on a grid it measured (exact, loose or at its own
 * size): the art's own size, and that a game taking the picture draws at it, over a style's default resolution, with the
 * scaffold command when its short side is in `range` (what scaffold --short takes). Null when no grid was found.
 */
export function gridLine(m: GuessMeasure, range: { min: number; max: number }): string | null {
  const g = artGridOf(m);
  if (g.kind === 'none') return null;
  const short = Math.min(g.width, g.height);
  const size = `${g.kind === 'loose' ? 'about ' : ''}${g.width}x${g.height}`;
  const where = g.kind === 'native' ? 'at its own size' : `${g.kind === 'loose' ? 'cells of about' : 'blocks of'} ${Math.round(g.scale * 10) / 10} picture pixels`;
  const how = short >= range.min && short <= range.max
    ? `pixelriver scaffold --pixel-art --short ${short}`
    : `its short side, ${short}, is outside what pixelriver scaffold --pixel-art --short takes (${range.min}-${range.max}): a crop or a sprite, not a whole frame`;
  return `art grid: ${size} (${where}): a game that takes this picture draws at its grid, and the grid and sizes measured from the creator's picture win over a style's default resolution: ${how}`;
}

/** A picture on the sheet: its data URI, and whether it is drawn with hard pixels. */
export type SheetPicture = { src: string; pixelated: boolean; label: string; width?: number };
/** A candidate on the sheet: its rank, name, id, and its gallery pictures. */
export type SheetCandidate = { rank: number; name: string; id: string; pictures: SheetPicture[] };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const imgTag = (p: SheetPicture, cls: string) => `<figure class="${cls}"><img src="${esc(p.src)}" alt=""${p.pixelated ? ' class="px"' : ''}${p.width ? ` style="width:${Math.round(p.width)}px"` : ''}><figcaption>${esc(p.label)}</figcaption></figure>`;

/** How wide the creator's picture is drawn on the sheet: pixel art at the largest whole scale that fits 1000 px, else at most 1000 px. */
export const sheetWidth = (width: number, pixelated: boolean) => (pixelated ? width * Math.max(1, Math.floor(1000 / width)) : Math.min(width, 1000));

/**
 * The comparison sheet as one HTML page (drawn by Chromium into guess-<n>.png): the creator's picture across the top,
 * then a card a candidate with its rank, name and id over its gallery pictures; `chosen` when the agent chose the
 * styles (--compare, --family) rather than the numbers. Self-contained: every picture is a data URI and nothing is
 * fetched.
 */
export function sheetHtml({ title, picture, candidates, chosen = false }: { title: string; picture: SheetPicture; candidates: readonly SheetCandidate[]; chosen?: boolean }): string {
  const lead = chosen ? 'The styles you chose to compare.' : 'The numbers shortlisted these.';
  const cards = candidates.map((c) => `<section class="card"><h2><b>${c.rank}</b> ${esc(c.name)} <code>${esc(c.id)}</code></h2><div class="pics">${c.pictures.length ? c.pictures.map((p) => imgTag(p, 'pic')).join('') : '<p class="none">no example picture</p>'}</div></section>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}
body{width:1640px;padding:24px;background:#0f0b1e;color:#ece9f7;font:16px/1.35 system-ui,'Segoe UI',sans-serif}
header{display:flex;align-items:baseline;gap:16px;margin-bottom:16px;border-bottom:3px solid;border-image:linear-gradient(90deg,#6d28d9,#4f46e5,#38bdf8) 1;padding-bottom:10px}
header h1{font-size:24px}header p{color:#a8a3c4}
.yours{display:flex;gap:16px;align-items:flex-start;margin-bottom:20px}
.yours figure{flex:0 0 auto}.yours img{max-width:1000px;display:block;border-radius:6px;border:2px solid #38bdf8}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}
.card{background:#1a1530;border:1px solid #3b3263;border-radius:10px;padding:12px}
.card h2{font-size:17px;margin-bottom:8px}.card h2 b{display:inline-grid;place-items:center;width:28px;height:28px;border-radius:50%;background:#6d28d9;margin-right:6px}
code{font:14px ui-monospace,Consolas,monospace;color:#7dd3fc}
.pics{display:flex;gap:8px}.pic{flex:1 1 0;min-width:0}.pic img{width:100%;display:block;border-radius:4px}
figcaption{font-size:13px;color:#a8a3c4;margin-top:4px}
img.px{image-rendering:pixelated}.none{color:#a8a3c4}
</style></head><body><header><h1>${esc(title)}</h1><p>${lead} You decide by looking: check each one's tells against the picture.</p></header>
<div class="yours">${imgTag(picture, 'mine')}</div><div class="grid">${cards}</div></body></html>`;
}
