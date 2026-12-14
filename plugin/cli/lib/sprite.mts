// Pixel-art sprite tools behind `pixelriver sprite check|clean` (pixel-art.md sections 8 and 9): colour and alpha audits of an
// exported sprite, and the cleanup of image-model "pixel art" (trim to the subject, clearing a flat background, find
// the model's pixel grid or fit a whole-number cell to a size, one colour per cell, snap to a palette, 1-bit alpha) at
// the sprite's native size. Pure functions on decoded RGBA frames (see png.mts).
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { decodePng } from './png.mts';
import type { FrameRegion, RgbaFrame } from './png.mts';

/** A decoded sprite frame whose pixels can be sliced and copied. */
type Frame = { width: number; height: number; data: Uint8Array };

/** Colours on this many pixels or fewer are "rare": many of them mean blending, scaling or jitter. */
export const RARE_PIXELS = 2;
/** Alpha at or above this is opaque when alpha is made 1-bit. */
export const ALPHA_THRESHOLD = 128;
/** OKLab distance under which near-identical colours (model jitter) are merged in noisy input when no palette is given. */
export const DEFAULT_MERGE = 0.03;
/** An exact grid (a nearest-neighbour upscale) scores 1 - 1/cell; native art stays under about 0.15 on both axes. */
const EXACT_MIN_SCORE = 0.3;
/** An approximate grid's harmonics must stand this far above the median of the edge spectrum: pure noise reached 3.34
 * (40 seeds), sample gpt-image frames 4.07 and 5.44, blurred and noisy upscales 7 and more. */
const APPROX_MIN_SCORE = 3.5;
/** The smallest art pixel an approximate grid is searched at, in source pixels: under 3 px a picture's fine noise makes a
 * false peak (2.0 to 2.2 px in three of eleven painted takes, which read a 26x40 bottle as 260x401), and no model draws
 * pixel art that fine at its picture sizes. */
const APPROX_CELL_MIN = 3;
/** Only a noisy image is searched for an approximate grid: model output jitters into thousands of colours, most of
 * them on a pixel or two (about 65% in sample gpt-image frames), while native pixel art, even rich art with
 * hundreds of colours, uses most of its colours on several pixels (at most 27% rare, 390 colours, in sample art). */
const NOISY_MIN_COLOURS = 512;
const NOISY_RARE_SHARE = 0.4;
const NOISY_ANY_COLOURS = 4096;
/** Pixels are square: an approximate grid whose cells differ more than this between the axes (48.05x7.76 px in one
 * run) is repeating content, not a pixel grid, and is rejected. Up to it the clean notes the stretch. */
export const MAX_CELL_RATIO = 1.5;
/** A flat background fills the border ring when this share of its pixels is within BACKGROUND_TOLERANCE of one colour. */
const BACKGROUND_SHARE = 0.98;
const BACKGROUND_TOLERANCE = 48;

const LIST_LIMIT = 50;

export const hex = (k: number) => '#' + k.toString(16).padStart(6, '0');
const rgbKey = (d: ArrayLike<number>, o: number) => (d[o] << 16) | (d[o + 1] << 8) | d[o + 2];
const round3 = (v: number) => Math.round(v * 1000) / 1000;
const n0 = (v: number) => v.toLocaleString('en-US');

// --- palettes ---------------------------------------------------------------------------------------------------

/** A Ramp families row or Ramp steps label whose ramp is additive light ("fire+ (additive)", "- cold+: …"). */
const ADDITIVE_WORD = /\badditive\b/i;
const additiveRamp = (label: string): boolean => ADDITIVE_WORD.test(label) || /\+\s*(?:\(|$)/.test(label.replace(/[`*_]/g, '').trim());

/**
 * The placed colours of a markdown page such as art/direction.md: every #rrggbb in it except those named only on the
 * page's additive light lines (added to the frame, never placed, so a sprite that places one is off-palette): a table
 * row whose first two cells (Family, Ramp) say additive or name a ramp ending in "+", a `- <ramp>: …` line whose
 * label does, and any other line that says "additive". A hex also named on a placed line stays. `additive` counts
 * the colours left out.
 */
export function markdownPalette(text: string): { colours: number[]; additive: number } {
  const placed = new Set<number>();
  const added = new Set<number>();
  for (const line of String(text).split(/\r\n|\r|\n/)) {
    const hexes = [...line.matchAll(/#([0-9a-f]{6})\b/gi)].map((m) => parseInt(m[1], 16));
    if (!hexes.length) continue;
    const t = line.trim();
    const cells = t.startsWith('|') ? t.slice(1).split('|') : null;
    const item = cells ? null : /^[-*+][ \t]+([^:]{1,60}):/.exec(t);
    const additive = cells ? cells.slice(0, 2).some(additiveRamp) : (item !== null && additiveRamp(item[1])) || ADDITIVE_WORD.test(t);
    for (const h of hexes) (additive ? added : placed).add(h);
  }
  const all = [...String(text).matchAll(/#([0-9a-f]{6})\b/gi)].map((m) => parseInt(m[1], 16));
  return { colours: [...new Set(all)].filter((h) => placed.has(h)), additive: [...added].filter((h) => !placed.has(h)).length };
}

/**
 * The hexes art/direction.md gives to more than one placed ramp, within its Ramp families rows (the Ramp cell) or within
 * its Ramp steps (`- <ramp>: …` lines or table rows), each section on its own (the steps may split or rename a family's
 * ramp), additive ramps left out. A nearest-colour snap files such a pixel under one ramp only, so a frame drawn on the
 * other ramp is read as the first. Each with the ramps that name it, in page order.
 */
export function sharedRampHexes(text: string): Array<{ hex: string; ramps: string[] }> {
  const seen = { 'ramp families': new Map<string, string[]>(), 'ramp steps': new Map<string, string[]>() };
  let section = '';
  for (const line of String(text).split(/\r\n|\r|\n/)) {
    const h = /^#{1,6}\s+(.+?)\s*$/.exec(line);
    if (h) {
      section = h[1].toLowerCase();
      continue;
    }
    const t = line.trim();
    let ramp: string | null = null;
    if (section === 'ramp families' && t.startsWith('|')) {
      // a row with no step count (a UI row that picks its colours from the ramps) borrows them: no ramp of its own
      const cells = t.slice(1).split('|');
      if (cells.length >= 4 && !cells.slice(0, 2).some(additiveRamp) && (cells.length < 6 || /\d/.test(cells[4]))) ramp = cells[1].replace(/[`*_]/g, '').trim();
    } else if (section === 'ramp steps' && t.startsWith('|')) {
      const cells = t.slice(1).split('|');
      if (cells.length >= 2 && !additiveRamp(cells[0])) ramp = cells[0].replace(/[`*_]/g, '').trim();
    } else if (section === 'ramp steps') {
      const m = /^[-*+][ \t]+([^:]{1,60}):/.exec(t);
      if (m && !additiveRamp(m[1])) ramp = m[1].replace(/[`*_]/g, '').trim();
    }
    if (!ramp || (section !== 'ramp families' && section !== 'ramp steps')) continue;
    const byHex = seen[section];
    const key = ramp.toLowerCase();
    for (const m of t.matchAll(/#([0-9a-f]{6})\b/gi)) {
      const hex = `#${m[1].toLowerCase()}`;
      const list = byHex.get(hex) ?? [];
      if (!list.some((r) => r.toLowerCase() === key)) list.push(ramp);
      byHex.set(hex, list);
    }
  }
  const out = new Map<string, string[]>();
  for (const byHex of Object.values(seen)) for (const [hex, ramps] of byHex) if (ramps.length > 1) out.set(hex, [...new Set([...(out.get(hex) ?? []), ...ramps])]);
  return [...out].map(([hex, ramps]) => ({ hex, ramps }));
}

/**
 * Colours from a palette argument: a file (.png: its opaque colours; .gpl: GIMP "R G B name" rows; .hex: one
 * rrggbb per line; .md, such as art/direction.md: its placed colours, markdownPalette; anything else: every #rrggbb in
 * it), or an inline list of hexes. `additive`: the additive light colours a markdown page names, left out.
 */
export function parsePalette(value: string, cwd: string): { colours: number[]; source: string; additive?: number } {
  const file = path.resolve(cwd, value);
  let colours: number[] = [];
  let additive = 0;
  let source = 'inline';
  if (existsSync(file) && statSync(file).isFile()) {
    source = value;
    const ext = path.extname(file).toLowerCase();
    if (ext === '.png') {
      const { data } = decodePng(readFileSync(file));
      const set = new Set<number>();
      for (let o = 0; o < data.length; o += 4) if (data[o + 3] >= ALPHA_THRESHOLD) set.add(rgbKey(data, o));
      colours = [...set];
    } else {
      const text = readFileSync(file, 'utf8');
      if (ext === '.gpl') {
        for (const m of text.matchAll(/^\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})\b/gm)) {
          const [r, g, b] = [+m[1], +m[2], +m[3]];
          if (r > 255 || g > 255 || b > 255) throw new Error(`--palette ${value}: "${m[0].trim()}" has a channel over 255`);
          colours.push((r << 16) | (g << 8) | b);
        }
      } else if (ext === '.md') {
        ({ colours, additive } = markdownPalette(text));
      } else {
        colours = [...text.matchAll(/#([0-9a-f]{6})\b/gi)].map((m) => parseInt(m[1], 16));
        if (!colours.length && ext !== '.md') colours = [...text.matchAll(/^\s*([0-9a-f]{6})\s*$/gim)].map((m) => parseInt(m[1], 16));
      }
    }
  } else {
    const parts = value.split(/[\s,;]+/).filter(Boolean);
    if (!parts.length || !parts.every((p) => /^#?[0-9a-f]{6}$/i.test(p))) {
      throw new Error(`--palette ${JSON.stringify(value)} is neither a file nor a list of #rrggbb colours`);
    }
    colours = parts.map((p) => parseInt(p.replace('#', ''), 16));
  }
  colours = [...new Set(colours)];
  if (!colours.length) throw new Error(`no colours found in --palette ${value}${additive ? ` (only ${additive} additive light colours, which are never placed)` : ''}`);
  return additive ? { colours, source, additive } : { colours, source };
}

// --- colour distance (OKLab: perceptual, so snapping picks the colour that looks nearest) -------------------------

const LINEAR = Float64Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

export type Lab = [number, number, number];

/** @returns OKLab of a 0xRRGGBB colour */
export function oklab(k: number): Lab {
  const r = LINEAR[(k >> 16) & 255];
  const g = LINEAR[(k >> 8) & 255];
  const b = LINEAR[k & 255];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const dist = (a: Lab, b: Lab) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The nearest of `centres` ([colour, lab] pairs) to a lab colour: [colour, distance]. */
function nearest(centres: Array<[number, Lab]>, lab: Lab): [number, number] {
  let best = -1;
  let bd = Infinity;
  for (const [k, l] of centres) {
    const d = dist(lab, l);
    if (d < bd) {
      bd = d;
      best = k;
    }
  }
  return [best, bd];
}

const withLab = (colours: readonly number[]): Array<[number, Lab]> => colours.map((k) => [k, oklab(k)]);

/**
 * A copy of an RGBA image with each opaque pixel (alpha >= ALPHA_THRESHOLD) moved to its nearest palette colour in
 * OKLab, alpha kept: a generated picture as the game's palette would draw it, so a colour a few steps off a ramp is that
 * ramp step and not a lone dot. `moved`: the opaque pixels whose colour changed.
 */
export function snapToPalette<T extends { width: number; height: number; data: Uint8Array | Uint8ClampedArray }>(img: T, colours: readonly number[]): { image: T; moved: number } {
  const centres = withLab([...colours]);
  const memo = new Map<number, number>();
  const data = img.data.slice();
  let moved = 0;
  for (let o = 0; o < data.length; o += 4) {
    if (data[o + 3] < ALPHA_THRESHOLD) continue;
    const k = rgbKey(data, o);
    let to = memo.get(k);
    if (to === undefined) {
      to = nearest(centres, oklab(k))[0];
      memo.set(k, to);
    }
    if (to === k) continue;
    data[o] = (to >> 16) & 255;
    data[o + 1] = (to >> 8) & 255;
    data[o + 2] = to & 255;
    moved += 1;
  }
  return { image: { ...img, data }, moved };
}

// --- check --------------------------------------------------------------------------------------------------------

/** Distinct visible colours, with pixel counts and the first pixel index of each. */
function colourCounts({ width, height, data }: RgbaFrame) {
  const counts = new Map();
  const first = new Map();
  let transparent = 0;
  let semi = 0;
  for (let i = 0, o = 0; i < width * height; i++, o += 4) {
    const a = data[o + 3];
    if (a === 0) {
      transparent += 1;
      continue;
    }
    if (a < 255) semi += 1;
    const k = rgbKey(data, o);
    const n = counts.get(k);
    if (n === undefined) {
      counts.set(k, 1);
      first.set(k, i);
    } else counts.set(k, n + 1);
  }
  return { counts, first, transparent, semi };
}

/** What summarizeGrid says about a detected grid. */
export type GridSummary = {
  method: string | null; cell: number[]; offset: number[]; score: Array<number | null>; borrowed?: string; native: number[]; rejected?: number[];
};
/** A colour that a report lists: its hex, how many pixels have it, and the first one. */
type ColourRow = { hex: string; pixels: number; at: number[] };
/** What checkSprite reports; `palette` only when it was given one. */
export type SpriteCheck = {
  width: number; height: number; pixels: { visible: number; transparent: number; semiTransparent: number }; colours: number;
  rare: { count: number; list: ColourRow[] }; grid: GridSummary;
  palette?: { colours: number; offPixels: number; offColours: number; list: Array<ColourRow & { nearest: string }> };
  problems: string[]; warnings: string[]; ok: boolean;
};
/** What cleanSprite reports: the sampling, the palette snap (with a palette) or the merge (without), and the alpha. */
export type SpriteCleanReport = {
  sample: 'mode' | 'centre'; colours: { sampled: number; written: number };
  palette?: { colours: number; cellsChanged: number; maxDistance: number; farCount: number; far: Array<{ hex: string; cells: number; nearest: string; distance: number }> };
  merge?: { distance: number };
  alpha: { threshold: number; semiTransparentIn: number; transparentCells: number };
};
/**
 * Audit an exported sprite: size, colours, rare colours (1-2 pixels), semi-transparent pixels, off-palette pixels,
 * and whether it is an exact upscale (a pixel grid larger than 1 on both axes).
 */
export function checkSprite(frame: { width: number; height: number; data: Uint8Array }, { palette }: { palette?: number[] } = {}): SpriteCheck {
  const { width, height } = frame;
  const { counts, first, transparent, semi } = colourCounts(frame);
  const at = (k: number) => [first.get(k) % width, Math.floor(first.get(k) / width)];
  const row = (k: number) => ({ hex: hex(k), pixels: counts.get(k), at: at(k) });
  const rare = [...counts.keys()].filter((k) => counts.get(k) <= RARE_PIXELS);
  const grid = summarizeGrid(detectGrid(frame));
  // the verdict (problems, warnings, ok) is added last, after the palette, so the keys keep this order
  const report: Omit<SpriteCheck, 'problems' | 'warnings' | 'ok'> = {
    width,
    height,
    pixels: { visible: width * height - transparent, transparent, semiTransparent: semi },
    colours: counts.size,
    rare: { count: rare.length, list: rare.slice(0, LIST_LIMIT).map(row) },
    grid,
  };
  if (palette) {
    const set = new Set(palette);
    const labs = withLab(palette);
    const off = [...counts.keys()].filter((k) => !set.has(k)).sort((a, b) => counts.get(b) - counts.get(a));
    report.palette = {
      colours: palette.length,
      offPixels: off.reduce((s, k) => s + counts.get(k), 0),
      offColours: off.length,
      list: off.slice(0, LIST_LIMIT).map((k) => ({ ...row(k), nearest: hex(nearest(labs, oklab(k))[0]) })),
    };
  }
  const scaled = grid.method === 'exact' && grid.cell.some((c) => c >= 1.5);
  const problems = [
    ...(semi ? [`${n0(semi)} semi-transparent ${semi === 1 ? 'pixel' : 'pixels'}: sprites need 1-bit alpha (fully opaque or fully transparent)`] : []),
    ...(report.palette?.offPixels ? [`${n0(report.palette.offPixels)} ${report.palette.offPixels === 1 ? 'pixel' : 'pixels'} in ${n0(report.palette.offColours)} ${report.palette.offColours === 1 ? 'colour' : 'colours'} outside the palette`] : []),
  ];
  const warnings = [
    ...(rare.length >= Math.max(4, counts.size * 0.1)
      ? [`${n0(rare.length)} of ${n0(counts.size)} colours appear on only 1-${RARE_PIXELS} pixels: blending, scaling or jitter (deliberate single-pixel accents are fine)`]
      : []),
    ...(scaled ? [`scaled up: every pixel is a ${grid.cell.join('x')} block; export the sprite at its native size ${grid.native.join('x')} (pixelriver sprite clean writes it)`] : []),
  ];
  return Object.assign(report, { problems, warnings, ok: problems.length === 0 });
}

/**
 * The colours shared by a set of sprites: one world needs shared ramps.
 */
export function setColours(frames: { width: number; height: number; data: Uint8Array }[]) {
  const all = new Set();
  for (const f of frames) for (const k of colourCounts(f).counts.keys()) all.add(k);
  return all.size;
}

// --- the pixel grid -----------------------------------------------------------------------------------------------

/** Colour distance between two pixels; fully transparent pixels count as one colour whatever their RGB. */
function pixelDiff(d: ArrayLike<number>, a: number, b: number) {
  const aa = d[a + 3];
  const ba = d[b + 3];
  if (aa === 0 && ba === 0) return 0;
  if (aa === 0 || ba === 0) return 255 + Math.abs(aa - ba);
  return Math.abs(d[a] - d[b]) + Math.abs(d[a + 1] - d[b + 1]) + Math.abs(d[a + 2] - d[b + 2]) + Math.abs(aa - ba);
}

const MAX_PAIR_DISTANCE = 256;

/**
 * Where the colour changes along one axis. Boundary i lies between pixel i-1 and i. An edge is a step of more than
 * `threshold` that is larger than at the neighbouring boundaries (a soft edge counts once, at its strongest point).
 * @returns C[i]: rows (or columns) with an edge at i; G[i]: the
 *   summed colour step at i; H[d]: pairs of edges d apart in the same row (d up to MAX_PAIR_DISTANCE)
 */
function axisEdges({ width, height, data }: RgbaFrame, axis: 'x' | 'y', threshold = 16): { C: Float64Array; G: Float64Array; H: Float64Array } {
  const n = axis === 'x' ? width : height;
  const m = axis === 'x' ? height : width;
  const step = axis === 'x' ? 4 : width * 4;
  const D = Math.min(MAX_PAIR_DISTANCE, n);
  const C = new Float64Array(n);
  const G = new Float64Array(n);
  const H = new Float64Array(D + 1);
  const g = new Float64Array(n + 1);
  const at = new Int32Array(n);
  for (let j = 0; j < m; j++) {
    const base = axis === 'x' ? j * width * 4 : j * 4;
    for (let i = 1; i < n; i++) {
      const a = base + i * step;
      g[i] = pixelDiff(data, a, a - step);
      G[i] += g[i];
    }
    let count = 0;
    for (let i = 1; i < n; i++) {
      if (!(g[i] > threshold && g[i] >= g[i - 1] && g[i] > g[i + 1])) continue;
      C[i] += 1;
      for (let e = count - 1; e >= 0 && i - at[e] <= D; e--) H[i - at[e]] += 1;
      at[count++] = i;
    }
  }
  return { C, G, H };
}

/**
 * How well cell size p explains the edge spacing: the share of same-row edge pairs whose distance lies on a multiple
 * of p (weighted 1 on it, falling to 0 a pixel away), minus the share a random spacing would get (1/p). An exact
 * upscale scores 1 - 1/p; a divisor or a multiple of the true cell scores lower; spacing that repeats only because the
 * content does (dither, tiles, sprite-sheet frames) leaves many edges off the grid and scores low.
 */
function periodScore(H: Float64Array, p: number) {
  const D = Math.min(H.length - 1, Math.max(16, Math.ceil(6 * p)));
  let on = 0;
  let all = 0;
  for (let d = 1; d <= D; d++) {
    all += H[d];
    const k = Math.round(d / p);
    if (k >= 1) on += H[d] * Math.max(0, 1 - Math.abs(d - k * p));
  }
  return all ? on / all - 1 / p : 0;
}

/**
 * The exact grid along an axis (a nearest-neighbour upscale, integer or not). Pair spacing alone is not enough: a flat
 * shape has one or two edge distances, which many cell sizes fit, and a disc's even chords fit 2 px. So the candidate
 * sizes (peaks of periodScore, best first) must also put the edges themselves on one lattice: at least 90% of them on
 * its lines, and edges on at least 4 distinct lines. Without that evidence the axis is native.
 * @returns score: the best periodScore (for reports)
 */
function exactAxis({ C, H }: { C: Float64Array; H: Float64Array }, n: number): { score: number; fit: ReturnType<typeof fitLines> | null } {
  const scores: Array<[number, number]> = [];
  for (let i = 200; i / 100 <= Math.min(128, n / 4); i++) scores.push([i / 100, periodScore(H, i / 100)]);
  const best = Math.max(0, ...scores.map(([, s]) => s));
  const peaks = scores
    .filter(([, s], i) => s >= EXACT_MIN_SCORE && s >= (scores[i - 1]?.[1] ?? -1) && s > (scores[i + 1]?.[1] ?? -1))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);
  let total = 0;
  for (let i = 1; i < n; i++) total += C[i];
  for (const [p, score] of peaks) {
    const fit = fitLines(C, p, 0.02);
    let on = 0;
    let lines = 0;
    for (let t = fit.offset; t < n; t += fit.cell) {
      const i = Math.round(t);
      if (i <= 0 || i >= n || !C[i]) continue;
      on += C[i];
      lines += 1;
    }
    if (on >= 0.9 * total && lines >= 4) return { score: round3(score), fit };
  }
  return { score: round3(best), fit: null };
}

/**
 * Scores for the cell size of a soft, uneven model grid along an axis: how strong the harmonics 1/p, 2/p, … of the
 * summed colour-step profile are against the median of its spectrum. The best score finds the scale the model drew at;
 * it cannot tell that scale from repeating content, so it is only used on noisy (many-colour) images.
 */
function harmonicScorer(G: Float64Array, n: number): { pMax: number; score: (p: number) => number } | null {
  const pMax = Math.min(64, n / 8);
  if (pMax < 2) return null;
  let mean = 0;
  for (let i = 1; i < n; i++) mean += G[i];
  mean /= n - 1;
  const v = Float64Array.from(G, (x, i) => (i ? x - mean : 0));
  const magnitude = (f: number) => {
    let re = 0;
    let im = 0;
    const w = 2 * Math.PI * f;
    for (let i = 1; i < n; i++) {
      re += v[i] * Math.cos(w * i);
      im -= v[i] * Math.sin(w * i);
    }
    return Math.hypot(re, im);
  };
  const spectrum = [];
  for (let k = 1; k <= n / 2; k++) spectrum.push(magnitude(k / n));
  spectrum.sort((a, b) => a - b);
  const median = spectrum[spectrum.length >> 1];
  if (!(median > 0)) return null;
  const score = (p: number) => {
    let s = 0;
    let k = 0;
    for (let f = 1 / p; k < 6 && (f <= 0.5 + 1e-9 || k < 2); f += 1 / p, k++) s += magnitude(f);
    return s / k / median;
  };
  return { pMax, score };
}

/** The approximate cell size on each axis. Pixels are meant to be square: the weaker axis takes the stronger axis's
 * cell when that scores at least 60% of its own best there (a frame generated without a guide: 4.0 px, not 3.7). */
function approximateCells(G: Record<string, Float64Array>) {
  const best: Record<string, { p: number; score: number; square?: boolean }> = {};
  const scorer: Record<string, ReturnType<typeof harmonicScorer>> = {};
  for (const a of ['x', 'y']) {
    scorer[a] = harmonicScorer(G[a], G[a].length);
    best[a] = { p: 1, score: 0 };
    if (!scorer[a]) continue;
    for (let i = APPROX_CELL_MIN * 50; i / 50 <= scorer[a].pMax; i++) {
      const p = i / 50;
      const score = scorer[a].score(p);
      if (score > best[a].score) best[a] = { p, score };
    }
  }
  const [strong, weak] = best.x.score >= best.y.score ? ['x', 'y'] : ['y', 'x'];
  const p = best[strong].p;
  if (best[strong].score >= APPROX_MIN_SCORE && scorer[weak] && p <= scorer[weak].pMax && best[weak].p !== p) {
    let s = 0;
    for (const q of [p - 0.04, p - 0.02, p, p + 0.02, p + 0.04]) s = Math.max(s, scorer[weak].score(q));
    if (s >= 0.6 * best[weak].score && s >= 1.5) best[weak] = { p, score: s, square: true };
  }
  return best;
}

/**
 * Grid lines for cell size ≈ p: the size (within ±dp) and offset whose lines o + k·p sit on the most of profile P across
 * the whole axis, each line then moved to the strongest point of P within a quarter cell (models draw an uneven grid).
 * Sizes are tried outward from p0 in steps of 0.001, so a tie keeps the size nearest p0.
 */
function fitLines(P: ArrayLike<number>, p0: number, dp: number) {
  const n = P.length;
  let fit = { p: p0, o: 0, s: -1 };
  const sizes = [p0];
  for (let i = 1; i <= Math.round(dp * 1000); i++) sizes.push(p0 + i / 1000, p0 - i / 1000);
  for (const p of sizes.filter((q) => q >= 2)) {
    for (let j = 0; j * 0.05 < p; j++) {
      const o = j * 0.05;
      let s = 0;
      let c = 0;
      for (let t = o; t < n; t += p) {
        const i = Math.round(t);
        if (i > 0 && i < n) {
          s += P[i];
          c += 1;
        }
      }
      if (c && s / c > fit.s) fit = { p, o, s: s / c };
    }
  }
  return { cell: round3(fit.p), offset: round3(fit.o), lines: placeLines(n, fit.p, fit.o, P) };
}

/** Lines o + k·p inside (0, n); with a profile, each moves to the profile's maximum within a quarter cell. */
function placeLines(n: number, p: number, o: number, P: ArrayLike<number> | null = null) {
  const r = P ? Math.floor(p / 4) : 0;
  const lines = [];
  for (let t = o; t < n; t += p) {
    const nominal = Math.round(t);
    if (nominal <= 0 || nominal >= n) continue;
    let at = nominal;
    // r is 0 without a profile, so this loop runs only with P
    for (let d = 1; d <= r; d++) {
      for (const i of [nominal - d, nominal + d]) if (i > 0 && i < n && P![i] > P![at]) at = i;
    }
    if (at > (lines.at(-1) ?? 0)) lines.push(at);
  }
  return lines;
}

/** Cells [start, end) from grid lines; a sliver under half a cell at either edge is cropped. */
function cellsFrom(lines: number[], n: number, p: number) {
  const bounds = [0, ...lines, n];
  const cells: Array<[number, number]> = [];
  for (let i = 0; i + 1 < bounds.length; i++) cells.push([bounds[i], bounds[i + 1]]);
  if (cells.length > 1 && cells[0][1] - cells[0][0] < p / 2) cells.shift();
  if (cells.length > 1 && cells.at(-1)![1] - cells.at(-1)![0] < p / 2) cells.pop();
  return cells;
}

/** The sizes poseCell tries, in source pixels: from POSE_CELL_MIN up in steps of POSE_CELL_STEP. */
const POSE_CELL_STEP = 0.02;
/** Under 3 px antialiasing and noise make a false peak (near 2.2 px in three of seven model strips tried), and no
 * model draws pixel art that fine at its picture sizes. */
const POSE_CELL_MIN = 3;
/** Each pose may drift this share of the size from the others (separately drawn poses: 7.9 to 8.0 px in one strip). */
const POSE_CELL_DRIFT = 0.02;
/** The averaged score a shared size must reach: sets of soft blobs or pure noise reached 2.14 (20 sets), the model
 * strips tried 2.27 to 4.13. */
const POSE_CELL_MIN_SCORE = 2.2;

/**
 * The art pixel's size shared by several poses a model drew apart (the poses of one strip, the frames of one GIF): each
 * pose's harmonic scores on both axes (pixels are square), each taken at its best within POSE_CELL_DRIFT of the size,
 * averaged over every pose and axis that can hold the size; the best size is taken. The poses share the size, so a pose
 * too small or too flat to show it alone is carried by the others. Null when no size reaches POSE_CELL_MIN_SCORE (a
 * source with no pixel grid). `score` is that average; `poses` how many poses had a profile to read.
 */
export function poseCell(poses: readonly RgbaFrame[]): { cell: number; score: number; poses: number; peaks: Array<{ cell: number; score: number }> } | null {
  const scorers: Array<NonNullable<ReturnType<typeof harmonicScorer>>> = [];
  let read = 0;
  for (const pose of poses) {
    let any = false;
    for (const a of ['x', 'y'] as const) {
      const s = harmonicScorer(axisEdges(pose, a).G, a === 'x' ? pose.width : pose.height);
      if (s) {
        scorers.push(s);
        any = true;
      }
    }
    if (any) read += 1;
  }
  if (!scorers.length) return null;
  const top = Math.max(...scorers.map((s) => s.pMax));
  const sizes: number[] = [];
  for (let i = 0; POSE_CELL_MIN + i * POSE_CELL_STEP <= top + 1e-9; i++) sizes.push(round3(POSE_CELL_MIN + i * POSE_CELL_STEP));
  // every scorer's curve once (NaN where the size is more than its profile can hold)
  const curves = scorers.map((s) => sizes.map((p) => (p <= s.pMax ? s.score(p) : NaN)));
  let best = { p: 0, score: 0 };
  const curve: number[] = [];
  for (let i = 0; i < sizes.length; i++) {
    const reach = Math.round((sizes[i] * POSE_CELL_DRIFT) / POSE_CELL_STEP);
    let sum = 0;
    let able = 0;
    for (const c of curves) {
      if (Number.isNaN(c[i])) continue;
      let m = 0;
      for (let j = Math.max(0, i - reach); j <= Math.min(sizes.length - 1, i + reach); j++) if (c[j] > m) m = c[j];
      sum += m;
      able += 1;
    }
    // a size only a few small profiles can hold is not the set's: at least half of them must be able to
    if (able * 2 < curves.length) break;
    curve.push(sum / able);
    if (sum / able > best.score) best = { p: sizes[i], score: sum / able };
  }
  if (best.score < POSE_CELL_MIN_SCORE) return null;
  // every size the set favours (a peak of the curve over the floor score), largest first: a read too coarse or too fine
  // is settled among them by what their cells hold (sprite-frames.mts settleCell)
  const peaks: Array<{ cell: number; score: number }> = [];
  for (let i = 0; i < curve.length; i++) {
    const w = Math.max(1, Math.round((sizes[i] * 0.1) / POSE_CELL_STEP));
    let top = true;
    for (let j = Math.max(0, i - w); j <= Math.min(curve.length - 1, i + w) && top; j++) if (curve[j] > curve[i] || (curve[j] === curve[i] && j < i)) top = false;
    if (top && curve[i] >= POSE_CELL_MIN_SCORE) peaks.push({ cell: sizes[i], score: round3(curve[i]) });
  }
  return { cell: best.p, score: round3(best.score), poses: read, peaks: peaks.sort((a, b) => b.cell - a.cell) };
}

/**
 * The grid of one pose at a cell size found for the set (poseCell) or given: the offset fitted to this pose's own edges
 * on each axis (a model keeps no lattice between separate poses), each line then moved to the strongest edge within a
 * quarter cell, as an approximate grid's are. With `drift` the size may move POSE_CELL_DRIFT of itself for this pose
 * (a found size: separately drawn poses differ that much); without, it is kept (a size given). `offset` fixes the
 * offset instead (one lattice for frames drawn on one canvas).
 */
export function poseGrid(pose: RgbaFrame, cell: number, { offset, drift = false }: { offset?: [number, number]; drift?: boolean } = {}): ReturnType<typeof detectGrid> {
  const axes: Record<'x' | 'y', AxisGrid> = { x: { method: null, cell: 1, offset: 0, score: null, lines: null }, y: { method: null, cell: 1, offset: 0, score: null, lines: null } };
  for (const [i, a] of [[0, 'x'], [1, 'y']] as const) {
    const n = a === 'x' ? pose.width : pose.height;
    const { G } = axisEdges(pose, a);
    const fit = offset ? { cell, offset: offset[i], lines: placeLines(n, cell, offset[i], G) } : fitLines(G, cell, drift ? round3(cell * POSE_CELL_DRIFT) : 0);
    axes[a] = { method: 'approximate', score: null, ...fit };
  }
  const cols = axes.x.lines ? cellsFrom(axes.x.lines, pose.width, cell) : null;
  const rows = axes.y.lines ? cellsFrom(axes.y.lines, pose.height, cell) : null;
  return {
    x: axes.x,
    y: axes.y,
    cols: cols ?? [[0, pose.width]],
    rows: rows ?? [[0, pose.height]],
  };
}

/** Steps of the outline under this many source pixels are a drawn edge's wiggle, not an art pixel's step. */
const OUTLINE_WIGGLE = 2;
/** The fewest outline steps a size is read from: fewer is a smooth or tiny shape. */
const OUTLINE_MIN_STEPS = 24;
/** The averaged closeness a size must reach: twelve painted takes scored 0.37 to 0.66, smooth blobs and wobbly shapes
 * 0.07 to 0.10 (above OUTLINE_CELL_MIN). */
const OUTLINE_MIN_SCORE = 0.3;
/** The smallest size outlineCell tries, in source pixels: a smooth outline steps by about one wiggle over the next, so
 * every smooth shape scores 0.58 to 0.63 near 3 px and 0.2 near 4; the painted takes' art pixels were 12 to 31. */
const OUTLINE_CELL_MIN = 6;
/** The sizes outlineCell tries, from OUTLINE_CELL_MIN up in steps of this. */
const OUTLINE_STEP = 0.05;

/** One outline profile's step runs and jumps, wiggles merged; the runs at either end meet the subject's edge, not a step. */
function outlineSteps(p: readonly number[]): number[] {
  const out: number[] = [];
  const runs: number[] = [];
  let start = 0;
  let val = p[0];
  for (let i = 1; i <= p.length; i++) {
    if (i < p.length && (p[i] < 0 || Math.abs(p[i] - val) <= OUTLINE_WIGGLE)) continue;
    if (val >= 0) runs.push(i - start);
    if (i < p.length) {
      out.push(Math.abs(p[i] - val));
      start = i;
      val = p[i];
    }
  }
  out.push(...runs.slice(1, -1));
  return out.filter((v) => v > OUTLINE_WIGGLE);
}

/**
 * The art pixel's size read from a subject's silhouette alone: a painted sprite's outline steps by whole art pixels, so
 * its four outline profiles (each row's first and last opaque x, each column's first and last opaque y) step in runs
 * and jumps that are whole multiples of the size, whatever the colours inside do. Each size from OUTLINE_CELL_MIN is scored
 * by how close each step is to a whole multiple of it (within a quarter size, a multiple of k counting 1/k), averaged;
 * the best is taken. This reads the art pixel where the colour edges are too soft or too noisy for detectGrid (a painted
 * fox read no grid, another a three-pixel harmonic). Null when the outline has under OUTLINE_MIN_STEPS steps or no size
 * reaches OUTLINE_MIN_SCORE (a smooth shape: soft blobs and smooth wobbly shapes score under it). Reads alpha only.
 */
export function outlineCell(frame: RgbaFrame, { alphaThreshold = ALPHA_THRESHOLD }: { alphaThreshold?: number } = {}): { cell: number; score: number; steps: number } | null {
  const { width, height, data } = frame;
  const on = (x: number, y: number) => data[(y * width + x) * 4 + 3] >= alphaThreshold;
  const left: number[] = [];
  const right: number[] = [];
  const top: number[] = [];
  const bottom: number[] = [];
  for (let y = 0; y < height; y++) {
    let a = -1;
    let b = -1;
    for (let x = 0; x < width; x++) if (on(x, y)) {
      if (a < 0) a = x;
      b = x;
    }
    left.push(a);
    right.push(b);
  }
  for (let x = 0; x < width; x++) {
    let a = -1;
    let b = -1;
    for (let y = 0; y < height; y++) if (on(x, y)) {
      if (a < 0) a = y;
      b = y;
    }
    top.push(a);
    bottom.push(b);
  }
  const steps = [left, right, top, bottom].flatMap(outlineSteps);
  if (steps.length < OUTLINE_MIN_STEPS) return null;
  let best = { cell: 0, score: 0 };
  const most = Math.min(width, height) / 4;
  for (let i = 0; OUTLINE_CELL_MIN + i * OUTLINE_STEP <= most; i++) {
    const c = OUTLINE_CELL_MIN + i * OUTLINE_STEP;
    let s = 0;
    for (const r of steps) {
      const k = Math.max(1, Math.round(r / c));
      s += Math.max(0, 1 - Math.abs(r - k * c) / (0.25 * c)) / k;
    }
    if (s / steps.length > best.score) best = { cell: round3(c), score: s / steps.length };
  }
  return best.score >= OUTLINE_MIN_SCORE ? { cell: best.cell, score: round3(best.score), steps: steps.length } : null;
}

/**
 * Colours of several cleaned frames merged across the whole set, as cleanSprite merges one image's: the most used
 * colour of the set first, every colour within `distance` (OKLab) of one already kept moved to it. Alpha is untouched.
 * Returns the frames and how many colours the set has after.
 */
export function mergeAcross<T extends RgbaFrame & { data: Uint8Array }>(frames: readonly T[], distance: number): { frames: T[]; colours: number } {
  const counts = new Map<number, number>();
  for (const f of frames) for (let o = 0; o < f.data.length; o += 4) if (f.data[o + 3] >= ALPHA_THRESHOLD) counts.set(rgbKey(f.data, o), (counts.get(rgbKey(f.data, o)) ?? 0) + 1);
  const mapping = new Map<number, number>();
  const centres: Array<[number, Lab]> = [];
  for (const k of [...counts.keys()].sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a - b)) {
    const lab = oklab(k);
    const [to, d] = nearest(centres, lab);
    if (distance > 0 && d <= distance) mapping.set(k, to);
    else centres.push([k, lab]);
  }
  const out = frames.map((f) => {
    const data = f.data.slice();
    for (let o = 0; o < data.length; o += 4) {
      if (data[o + 3] < ALPHA_THRESHOLD) continue;
      const to = mapping.get(rgbKey(data, o));
      if (to === undefined) continue;
      data[o] = (to >> 16) & 255;
      data[o + 1] = (to >> 8) & 255;
      data[o + 2] = to & 255;
    }
    return { ...f, data };
  });
  return { frames: out, colours: centres.length };
}

/** True when the image has the many jittered colours of model output (thousands, or hundreds that are mostly rare). */
export function isNoisy(frame: RgbaFrame) {
  const { counts } = colourCounts(frame);
  if (counts.size >= NOISY_ANY_COLOURS) return true;
  if (counts.size < NOISY_MIN_COLOURS) return false;
  let rare = 0;
  for (const n of counts.values()) if (n <= RARE_PIXELS) rare += 1;
  return rare >= NOISY_RARE_SHARE * counts.size;
}

/** One axis of a detected grid: how it was found, its cell size and offset, and its grid lines (null: none). */
type AxisGrid = { method: string | null; cell: number; offset: number; score: number | null; lines: number[] | null; borrowed?: boolean; square?: boolean };
/**
 * The pixel grid of a frame, per axis: exact (a nearest-neighbour upscale), approximate (the uneven grid of model
 * output; only with `approximate`), or given. An axis without a grid of its own borrows the other axis's cell size.
 *   cell/offset: use this grid; count: lay exactly this many cells across each axis (fitting a near miss to a size)
 */
export function detectGrid(frame: { width: number; height: number; data: Uint8Array }, { cell, offset, approximate = false, count }: { cell?: [number, number]; offset?: [number, number]; approximate?: boolean; count?: [number, number] } = {}) {
  const dims: Record<string, number> = { x: frame.width, y: frame.height };
  const axes: Record<string, AxisGrid> = {};
  let rejected: [number, number] | null = null;
  if (count) {
    for (const [i, a] of [[0, 'x'], [1, 'y']] as const) {
      const p = dims[a] / count[i];
      axes[a] = { method: 'fitted', cell: round3(p), offset: 0, score: null, lines: p > 1 ? placeLines(dims[a], p, 0) : null };
    }
  } else if (cell) {
    for (const [i, a] of [[0, 'x'], [1, 'y']] as const) {
      axes[a] = { method: 'given', cell: cell[i], offset: offset?.[i] ?? 0, score: null, lines: cell[i] > 1 ? placeLines(dims[a], cell[i], offset?.[i] ?? 0) : null };
    }
  } else {
    const data: Record<string, ReturnType<typeof axisEdges>> = { x: axisEdges(frame, 'x'), y: axisEdges(frame, 'y') };
    const exact: Record<string, ReturnType<typeof exactAxis>> = { x: exactAxis(data.x, dims.x), y: exactAxis(data.y, dims.y) };
    // an upscale is exact on both axes; one axis alone is content that repeats (a dither, stripes)
    const both = exact.x.fit && exact.y.fit;
    for (const a of ['x', 'y']) {
      const { score, fit } = exact[a];
      // both is exact.x.fit && exact.y.fit, so fit is set on both axes there
      axes[a] = both ? { method: 'exact', score, ...fit! } : { method: null, cell: 1, offset: 0, score, lines: null };
    }
    if (approximate && !axes.x.lines && !axes.y.lines) {
      const cells = approximateCells({ x: data.x.G, y: data.y.G });
      for (const a of ['x', 'y']) {
        const { p, score, square } = cells[a];
        if (score >= APPROX_MIN_SCORE || square) axes[a] = { method: 'approximate', score: round3(score), ...(square ? { square: true } : {}), ...fitLines(data[a].G, p, square ? 0.04 : 0.1) };
      }
      // two very different cell sizes are content that repeats on one axis, not a model's (square) pixel grid
      const [cx, cy] = [axes.x.cell, axes.y.cell];
      if (axes.x.method === 'approximate' && axes.y.method === 'approximate' && Math.max(cx, cy) > MAX_CELL_RATIO * Math.min(cx, cy)) {
        rejected = [cx, cy];
        for (const a of ['x', 'y']) axes[a] = { method: null, cell: 1, offset: 0, score: axes[a].score, lines: null };
      }
    }
    // a found axis lends its cell to one without (stripes, or too few edges), with an offset fitted to that axis
    for (const [a, other] of [['x', 'y'], ['y', 'x']] as const) {
      if (axes[a].lines || !axes[other].lines) continue;
      const P = axes[other].method === 'exact' ? data[a].C : data[a].G;
      axes[a] = { method: axes[other].method, borrowed: true, score: axes[a].score, ...fitLines(P, axes[other].cell, 0) };
    }
  }
  const cols = axes.x.lines ? cellsFrom(axes.x.lines, frame.width, axes.x.cell) : null;
  const rows = axes.y.lines ? cellsFrom(axes.y.lines, frame.height, axes.y.cell) : null;
  return {
    x: axes.x,
    y: axes.y,
    cols: cols ?? Array.from({ length: frame.width }, (_, i): [number, number] => [i, i + 1]),
    rows: rows ?? Array.from({ length: frame.height }, (_, i): [number, number] => [i, i + 1]),
    ...(rejected ? { rejected } : {}),
  };
}

/**
 * What a report says about a grid: method (exact|approximate|given|fitted, or null: none), cell, offset, native size,
 * and `rejected` (the cell sizes of a non-square estimate that was thrown away) when there was one.
 */
export function summarizeGrid(grid: ReturnType<typeof detectGrid>): GridSummary {
  const methods = [grid.x.method, grid.y.method];
  const method = methods.find(Boolean) ?? null;
  return {
    method,
    cell: [grid.x.cell, grid.y.cell],
    offset: [grid.x.offset, grid.y.offset],
    score: [grid.x.score, grid.y.score],
    ...(grid.x.borrowed || grid.y.borrowed ? { borrowed: grid.x.borrowed ? 'x' : 'y' } : {}),
    native: [grid.cols.length, grid.rows.length],
    ...(grid.rejected ? { rejected: grid.rejected } : {}),
  };
}

// --- the subject ---------------------------------------------------------------------------------------------------

/** The colour of a flat background that fills the border ring (2% of the short side, at least 2 px), else null. */
function flatBorder({ width, height, data }: RgbaFrame) {
  if (Math.min(width, height) < 16) return null;
  const t = Math.max(2, Math.round(Math.min(width, height) * 0.02));
  const buckets = new Map();
  const ring = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x >= t && x < width - t && y >= t && y < height - t) continue;
      const o = (y * width + x) * 4;
      ring.push(o);
      const b = ((data[o] >> 4) << 8) | ((data[o + 1] >> 4) << 4) | (data[o + 2] >> 4);
      const e = buckets.get(b);
      if (e) {
        e[0] += 1;
        for (let c = 0; c < 3; c++) e[c + 1] += data[o + c];
      } else buckets.set(b, [1, data[o], data[o + 1], data[o + 2]]);
    }
  }
  let top = null;
  for (const e of buckets.values()) if (!top || e[0] > top[0]) top = e;
  const bg = [top[1] / top[0], top[2] / top[0], top[3] / top[0]];
  const near = ring.filter((o) => Math.abs(data[o] - bg[0]) + Math.abs(data[o + 1] - bg[1]) + Math.abs(data[o + 2] - bg[2]) <= BACKGROUND_TOLERANCE).length;
  return near >= BACKGROUND_SHARE * ring.length ? bg : null;
}

/**
 * Where the subject of a sprite image lies: the bounding box of its opaque pixels when the image has transparent ones
 * (`by: 'alpha'`), else of the pixels unlike a flat background that fills its border (`by: 'background'`), else the
 * whole canvas (`by: null`).
 */
export function subjectBox(frame: { width: number; height: number; data: Uint8Array }, { alphaThreshold = ALPHA_THRESHOLD }: { alphaThreshold?: number } = {}): { x: number; y: number; width: number; height: number; by: 'alpha' | 'background' | null } {
  const { width, height, data } = frame;
  const whole = { x: 0, y: 0, width, height, by: null };
  let transparent = false;
  for (let o = 3; o < data.length && !transparent; o += 4) transparent = data[o] < alphaThreshold;
  let inside: (o: number) => boolean;
  let by: 'alpha' | 'background';
  if (transparent) {
    inside = (o: number) => data[o + 3] >= alphaThreshold;
    by = 'alpha';
  } else {
    const bg = flatBorder(frame);
    if (!bg) return whole;
    inside = (o: number) => Math.abs(data[o] - bg[0]) + Math.abs(data[o + 1] - bg[1]) + Math.abs(data[o + 2] - bg[2]) > BACKGROUND_TOLERANCE;
    by = 'background';
  }
  let [x0, y0, x1, y1] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!inside((y * width + x) * 4)) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? whole : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1, by };
}

/**
 * True when nothing is painted: no pixel at or over the alpha threshold, or (an opaque picture) every pixel near the flat
 * colour that fills its border. A model sometimes returns such a take.
 */
export function emptyPicture(frame: { width: number; height: number; data: Uint8Array }, { alphaThreshold = ALPHA_THRESHOLD }: { alphaThreshold?: number } = {}): boolean {
  const { data } = frame;
  let opaque = false;
  let transparent = false;
  for (let o = 3; o < data.length && !(opaque && transparent); o += 4) {
    if (data[o] >= alphaThreshold) opaque = true;
    else transparent = true;
  }
  if (!opaque) return true;
  if (transparent) return false;
  const bg = flatBorder(frame);
  if (!bg) return false;
  for (let o = 0; o < data.length; o += 4) if (Math.abs(data[o] - bg[0]) + Math.abs(data[o + 1] - bg[1]) + Math.abs(data[o + 2] - bg[2]) > BACKGROUND_TOLERANCE) return false;
  return true;
}

/**
 * The frame with its flat background made transparent: every pixel within BACKGROUND_TOLERANCE of the colour
 * that fills the border ring and joined to the edge through such pixels (4-neighbours). Background-coloured pixels the
 * subject encloses (the white of an eye) stay. `background` is that colour as a hex, null (nothing cleared) without a
 * flat border; `cleared` counts the pixels made transparent.
 */
export function clearBackground(frame: { width: number; height: number; data: Uint8Array }): { frame: { width: number; height: number; data: Uint8Array }; background: string | null; cleared: number } {
  const bg = flatBorder(frame);
  if (!bg) return { frame, background: null, cleared: 0 };
  const { width, height, data } = frame;
  const N = width * height;
  const out = new Uint8Array(data);
  const seen = new Uint8Array(N);
  const stack: number[] = [];
  const push = (p: number) => {
    const o = p * 4;
    if (seen[p] || Math.abs(data[o] - bg[0]) + Math.abs(data[o + 1] - bg[1]) + Math.abs(data[o + 2] - bg[2]) > BACKGROUND_TOLERANCE) return;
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
    out.fill(0, p * 4, p * 4 + 4);
    cleared += 1;
    const x = p % width;
    if (x > 0) push(p - 1);
    if (x + 1 < width) push(p + 1);
    if (p >= width) push(p - width);
    if (p + width < N) push(p + width);
  }
  return { frame: { width, height, data: out }, background: hex((Math.round(bg[0]) << 16) | (Math.round(bg[1]) << 8) | Math.round(bg[2])), cleared };
}

/** A copy of the region `box` of a frame. */
export function cropFrame(frame: Frame, { x, y, width, height }: FrameRegion) {
  const data = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) data.set(frame.data.subarray(((y + row) * frame.width + x) * 4, ((y + row) * frame.width + x + width) * 4), row * width * 4);
  return { width, height, data };
}

/** The frame on a transparent canvas of width x height, its top-left corner at (left, top). */
export function padFrame(frame: Frame, width: number, height: number, left: number, top: number) {
  const data = new Uint8Array(width * height * 4);
  for (let row = 0; row < frame.height; row++) data.set(frame.data.subarray(row * frame.width * 4, (row + 1) * frame.width * 4), ((top + row) * width + left) * 4);
  return { width, height, data };
}

/**
 * The whole-number cell `sprite clean --fit WxH` uses: the smallest k at which the subject (w x h image pixels), one
 * colour per k x k cell, fits in the target size.
 */
export function fitCell([w, h]: [number, number], [W, H]: [number, number]) {
  return Math.max(1, Math.ceil(Math.max(w / W, h / H) - 1e-9));
}

// --- a near miss fitted ---------------------------------------------------------------------------------------------

/**
 * How far past the size asked an image model's art may land and still be fitted to it by default: an eighth of each
 * side (at least one art pixel). Asked for 32x32, gpt-image painted 24x34 and 22x34 (two rows over, 6%): the eighth
 * covers twice that drift, and leaving out one row or column in eight keeps a shape whole.
 */
export const NEAR_SHARE = 1 / 8;

/** True when a native size is larger than `size` on a side, and no side passes it by more than NEAR_SHARE of itself. */
export function nearSize(native: readonly number[], size: readonly number[]): boolean {
  const over = native.some((v, i) => v > size[i]);
  return over && native.every((v, i) => v <= size[i] + Math.max(1, Math.floor(size[i] * NEAR_SHARE)));
}

/** The size a native size is fitted down to inside `size`, its proportions kept (each side at least 1). */
export function fittedSize(native: readonly number[], size: readonly number[]): [number, number] {
  const s = Math.min(1, size[0] / native[0], size[1] / native[1]);
  return [Math.max(1, Math.min(size[0], Math.round(native[0] * s))), Math.max(1, Math.min(size[1], Math.round(native[1] * s)))];
}

/**
 * Native art made smaller by whole art pixels: rows, then columns, left out one at a time until it is `to`, each time the
 * one that loses least (the fewest pixels that differ from the neighbour it is most like: a row inside a flat fill loses
 * nothing, an outline row loses its whole line). On a tie the one nearest the middle goes, so the ends (the outline, the
 * feet) stay. Nothing is blended: every pixel kept is one of the art's. Returns the art and the rows and columns left out
 * (in the art's own numbering).
 */
export function shrinkArt(frame: Frame, to: readonly [number, number]): { frame: Frame; rows: number[]; cols: number[] } {
  const same = (a: number, b: number) => frame.data[a] === frame.data[b] && frame.data[a + 1] === frame.data[b + 1] && frame.data[a + 2] === frame.data[b + 2] && frame.data[a + 3] === frame.data[b + 3];
  const pick = (keep: number[], other: number[], at: (i: number, j: number) => number): number => {
    let best = -1;
    let cost = Infinity;
    const mid = (keep.length - 1) / 2;
    for (let k = 0; k < keep.length; k++) {
      // the pixels this line holds that its nearer-alike neighbour does not
      const differ = (n: number) => other.reduce((t, j) => t + (same(at(keep[k], j), at(keep[n], j)) ? 0 : 1), 0);
      const c = Math.min(k > 0 ? differ(k - 1) : Infinity, k + 1 < keep.length ? differ(k + 1) : Infinity);
      if (c < cost || (c === cost && Math.abs(k - mid) < Math.abs(best - mid))) {
        cost = c;
        best = k;
      }
    }
    return best;
  };
  const rows = Array.from({ length: frame.height }, (_, i) => i);
  const cols = Array.from({ length: frame.width }, (_, i) => i);
  const gone: { rows: number[]; cols: number[] } = { rows: [], cols: [] };
  const px = (y: number, x: number) => (y * frame.width + x) * 4;
  while (rows.length > Math.max(1, to[1])) gone.rows.push(...rows.splice(pick(rows, cols, (y, x) => px(y, x)), 1));
  while (cols.length > Math.max(1, to[0])) gone.cols.push(...cols.splice(pick(cols, rows, (x, y) => px(y, x)), 1));
  const out = new Uint8Array(cols.length * rows.length * 4);
  rows.forEach((y, j) => cols.forEach((x, i) => out.set(frame.data.subarray(px(y, x), px(y, x) + 4), (j * cols.length + i) * 4)));
  return { frame: { width: cols.length, height: rows.length, data: out }, rows: gone.rows.sort((a, b) => a - b), cols: gone.cols.sort((a, b) => a - b) };
}

// --- clean --------------------------------------------------------------------------------------------------------

/**
 * One colour per grid cell, merged or snapped colours, 1-bit alpha: the sprite at its native size.
 */
export function cleanSprite(frame: { width: number; height: number; data: Uint8Array }, grid: ReturnType<typeof detectGrid>, { sample = 'mode', palette, merge = palette ? 0 : DEFAULT_MERGE, alphaThreshold = ALPHA_THRESHOLD }: { sample?: 'mode' | 'centre'; palette?: number[]; merge?: number; alphaThreshold?: number } = {}): { frame: { width: number; height: number; data: Uint8Array }; report: SpriteCleanReport } {
  const { width, data } = frame;
  const W = grid.cols.length;
  const H = grid.rows.length;
  const keys = new Int32Array(W * H).fill(-1);
  let semiIn = 0;
  for (let o = 3; o < data.length; o += 4) if (data[o] > 0 && data[o] < 255) semiIn += 1;
  // a cell's inner part: its soft or misplaced border pixels are left out
  const inner = ([a, b]: [number, number]) => {
    const s = b - a >= 4 ? Math.max(1, Math.round((b - a) * 0.2)) : 0;
    return [a + s, b - s];
  };
  for (let cy = 0; cy < H; cy++) {
    const [y0, y1] = inner(grid.rows[cy]);
    for (let cx = 0; cx < W; cx++) {
      const [x0, x1] = inner(grid.cols[cx]);
      let key = -1;
      if (sample === 'centre') {
        const o = (Math.floor((y0 + y1 - 1) / 2) * width + Math.floor((x0 + x1 - 1) / 2)) * 4;
        if (data[o + 3] >= alphaThreshold) key = rgbKey(data, o);
      } else {
        // the most common colour, counted in 5-bit buckets (model output jitters), then the mean of that bucket
        const buckets = new Map();
        let opaque = 0;
        let total = 0;
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const o = (y * width + x) * 4;
            total += 1;
            if (data[o + 3] < alphaThreshold) continue;
            opaque += 1;
            const b = ((data[o] >> 3) << 10) | ((data[o + 1] >> 3) << 5) | (data[o + 2] >> 3);
            const e = buckets.get(b);
            if (e) {
              e[0] += 1;
              e[1] += data[o];
              e[2] += data[o + 1];
              e[3] += data[o + 2];
            } else buckets.set(b, [1, data[o], data[o + 1], data[o + 2]]);
          }
        }
        if (opaque * 2 > total) {
          let top = null;
          for (const e of buckets.values()) if (!top || e[0] > top[0]) top = e;
          key = (Math.round(top[1] / top[0]) << 16) | (Math.round(top[2] / top[0]) << 8) | Math.round(top[3] / top[0]);
        }
      }
      keys[cy * W + cx] = key;
    }
  }
  const sampled = new Map();
  for (const k of keys) if (k >= 0) sampled.set(k, (sampled.get(k) ?? 0) + 1);
  // snap every colour to the palette, or merge near-identical colours into the most used one
  const mapping = new Map();
  let colourReport: Pick<SpriteCleanReport, 'palette' | 'merge'> | undefined;
  if (palette) {
    const labs = withLab(palette);
    let changed = 0;
    let max = 0;
    const far = [];
    for (const [k, cells] of sampled) {
      const [to, d] = nearest(labs, oklab(k));
      mapping.set(k, to);
      if (k !== to) changed += cells;
      max = Math.max(max, d);
      if (d > 0.1) far.push({ hex: hex(k), cells, nearest: hex(to), distance: round3(d) });
    }
    far.sort((a, b) => b.cells - a.cells);
    colourReport = { palette: { colours: palette.length, cellsChanged: changed, maxDistance: round3(max), farCount: far.length, far: far.slice(0, LIST_LIMIT) } };
  } else if (merge > 0) {
    const centres: Array<[number, Lab]> = [];
    for (const k of [...sampled.keys()].sort((a, b) => sampled.get(b) - sampled.get(a))) {
      const lab = oklab(k);
      const [to, d] = nearest(centres, lab);
      if (d <= merge) mapping.set(k, to);
      else centres.push([k, lab]);
    }
    colourReport = { merge: { distance: merge } };
  }
  const out = new Uint8Array(W * H * 4);
  const written = new Set();
  let transparentCells = 0;
  for (let i = 0; i < keys.length; i++) {
    if (keys[i] < 0) {
      transparentCells += 1;
      continue;
    }
    const k = mapping.get(keys[i]) ?? keys[i];
    written.add(k);
    out.set([(k >> 16) & 255, (k >> 8) & 255, k & 255, 255], i * 4);
  }
  return {
    frame: { width: W, height: H, data: out },
    report: {
      sample,
      colours: { sampled: sampled.size, written: written.size },
      ...colourReport,
      alpha: { threshold: alphaThreshold, semiTransparentIn: semiIn, transparentCells },
    },
  };
}
