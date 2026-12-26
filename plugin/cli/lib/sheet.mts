// Contact sheets: tile PNG captures into one labelled PNG (rows of images scaled to one height), pure JS through
// png.mts. Used by `pixelriver sheet`, `--sheet` on playtest runs and the critic packet: a critic reads one sheet per
// screen with the sizes side by side instead of a stack of single PNGs.
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { errorCode, errorMessage } from './guards.mts';
import { decodePng, encodePng, pngText } from './png.mts';
// compare.mts draws its sheet with this file's label bar and font, and this file resizes with compare.mts: neither uses
// the other's exports while it loads, only inside functions.
import { resizeToHeight } from './compare.mts';
import { TOKENS } from './ui-kit.mts';

/** A picture to draw into or paste from: RGBA bytes, row by row. */
export type Surface = { width: number; height: number; data: Uint8Array };
/** One tile of a sheet: its picture (null for a missing capture) and its label. */
type Tile = { img: Surface | null; label?: string };

const rgbOf = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** A translucent kit colour (`rgba(r,g,b,a)`) laid over an opaque one, as the solid colour it shows. */
function tintOver(rgba: string, over: number[]) {
  const [r, g, b, a] = rgba.match(/[\d.]+/g)!.map(Number); // rgba: the only caller passes the kit's rej-soft rgba() token (ui-kit.mts:51)
  return [r, g, b].map((v, i) => Math.round(over[i] + (v - over[i]) * a));
}
/**
 * The colours of every sheet, from the kit's night theme (a sheet is a picture, so it has one look in both themes):
 * the ground, the label bar, the label text, the quieter text of a numbers line, and the slot of a missing image (the
 * reject tint over the ground, with the reject ink for its word).
 */
export const SHEET_INK = Object.freeze({
  bg: rgbOf(TOKENS.dark.chrome),
  bar: rgbOf(TOKENS.dark.raised),
  text: rgbOf(TOKENS.dark.text),
  muted: rgbOf(TOKENS.dark.muted),
  missing: tintOver(TOKENS.dark['rej-soft'], rgbOf(TOKENS.dark.chrome)),
  missingText: rgbOf(TOKENS.dark.rej),
});
const BG = SHEET_INK.bg;
const LABEL_BG = SHEET_INK.bar;
const LABEL_FG = SHEET_INK.text;
const SCALE = 2; // the label glyph scale of a sheet up to 2,499 px wide: 5x7 glyphs drawn at 10x14
const MAX_SCALE = 4;
const GLYPH_W = 5;
const GLYPH_H = 7;
/** The space around a sheet and between its tiles. */
export const SHEET_GAP = 8;
/**
 * The label glyph scale of a sheet `width` px wide: 2, then 3 from 2,500 px and 4 from 3,500 px, so a label still
 * reads when a wide sheet is shown at the width of a screen or a chat.
 */
export const sheetScale = (width: number) => Math.max(SCALE, Math.min(MAX_SCALE, Math.round(width / 1000)));
/** The height of a label bar at a glyph scale: the glyphs with `2 x scale + 1` px above and below (24 px at scale 2). */
export const labelBarHeight = (scale = SCALE) => GLYPH_H * scale + 2 * (2 * scale + 1);
/** The height of a label bar at the base scale. */
export const LABEL_H = labelBarHeight(SCALE);
/** A label starts this far from its tile's left edge, and stops as far from the right one: 6 px at scale 2. */
const labelPad = (scale = SCALE) => 3 * scale;
/** Largest sheet written: wider or taller sheets get smaller tiles. */
export const MAX_SHEET_SIDE = 6000;
export const MAX_SHEET_PIXELS = 36_000_000;
export const DEFAULT_TILE_HEIGHT = 360;

// A 5x7 bitmap font (rows top to bottom, 5 bits each, MSB = left): enough for file names, size labels and numbers.
// Lower case is drawn as upper case; anything else as '?'.
const FONT: Record<string, number[]> = {
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11], B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e], C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c], E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f], F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f], H: [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11], I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  J: [0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0c], K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11], L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11], N: [0x11, 0x11, 0x19, 0x15, 0x13, 0x11, 0x11], O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10], Q: [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d], R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e], T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04], U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04], W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x15, 0x0a], X: [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  Y: [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04], Z: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
  0: [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e], 1: [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e], 2: [0x0e, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1f],
  3: [0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e], 4: [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02], 5: [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  6: [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e], 7: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08], 8: [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  9: [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  ' ': [0, 0, 0, 0, 0, 0, 0], '-': [0, 0, 0, 0x1f, 0, 0, 0], _: [0, 0, 0, 0, 0, 0, 0x1f], '.': [0, 0, 0, 0, 0, 0x0c, 0x0c],
  ':': [0, 0x0c, 0x0c, 0, 0x0c, 0x0c, 0], '/': [0, 0x01, 0x02, 0x04, 0x08, 0x10, 0], '(': [0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02],
  ')': [0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08], '@': [0x0e, 0x11, 0x17, 0x15, 0x17, 0x10, 0x0e], '#': [0x0a, 0x0a, 0x1f, 0x0a, 0x1f, 0x0a, 0x0a],
  '+': [0, 0x04, 0x04, 0x1f, 0x04, 0x04, 0], '=': [0, 0, 0x1f, 0, 0x1f, 0, 0], ',': [0, 0, 0, 0, 0x0c, 0x04, 0x08],
  '?': [0x0e, 0x11, 0x01, 0x02, 0x04, 0, 0x04], '%': [0x18, 0x19, 0x02, 0x04, 0x08, 0x13, 0x03],
};

function fill(sheet: Surface, x0: number, y0: number, w: number, h: number, rgb: number[]) {
  for (let y = Math.max(0, y0); y < Math.min(sheet.height, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(sheet.width, x0 + w); x++) {
      const o = (y * sheet.width + x) * 4;
      sheet.data[o] = rgb[0];
      sheet.data[o + 1] = rgb[1];
      sheet.data[o + 2] = rgb[2];
      sheet.data[o + 3] = 255;
    }
  }
}

function paste(sheet: Surface, img: Surface, x0: number, y0: number, maxW = Infinity) {
  for (let y = 0; y < img.height; y++) {
    const sy = y0 + y;
    if (sy < 0 || sy >= sheet.height) continue;
    for (let x = 0; x < Math.min(img.width, maxW); x++) {
      const sx = x0 + x;
      if (sx < 0 || sx >= sheet.width) continue;
      const s = (y * img.width + x) * 4;
      const o = (sy * sheet.width + sx) * 4;
      const a = img.data[s + 3] / 255;
      for (let c = 0; c < 3; c++) sheet.data[o + c] = Math.round(img.data[s + c] * a + sheet.data[o + c] * (1 - a));
      sheet.data[o + 3] = 255;
    }
  }
}

/** How many glyphs fit `maxWidth` at `scale`. */
const glyphsIn = (maxWidth: number, scale: number) => Math.max(0, Math.floor((maxWidth + scale) / ((GLYPH_W + 1) * scale)));
/** The largest glyph scale, from `maxScale` down to 1, at which `text` fits `maxWidth` (1 when it fits at none). */
export function fitScale(text: string, maxWidth: number, maxScale = SCALE) {
  const n = [...String(text)].length;
  for (let s = Math.max(1, Math.round(maxScale)); s > 1; s--) if (n <= glyphsIn(maxWidth, s)) return s;
  return 1;
}
/** The glyph scale `drawLabelBar` draws `text` at on a bar `width` wide of a sheet at `barScale`. */
export const labelScale = (text: string | null | undefined, width: number, barScale = SCALE) => fitScale(text ?? '', width - labelPad(barScale) * 2, barScale);

/**
 * Draw `text` (5x7 font) with its top-left at (x0, y0), clipped to `maxWidth`: at the largest scale up to `maxScale`
 * at which it fits (vertically centred in the line of a text at `boxScale`), and cut with a "." only when it does not
 * fit at the smallest size. A lower `maxScale` keeps it smaller than it would be drawn (labels that must match one
 * another).
 */
export function drawText(sheet: Surface, text: string, x0: number, y0: number, rgb: number[] = LABEL_FG, maxWidth = Infinity, maxScale = SCALE, boxScale = Math.max(SCALE, maxScale)) {
  const chars = [...String(text).toUpperCase()];
  const fits = (s: number) => glyphsIn(maxWidth, s);
  const scale = fitScale(text, maxWidth, maxScale);
  const advance = (GLYPH_W + 1) * scale;
  const fit = fits(scale);
  const top = y0 + Math.floor(((boxScale - scale) * GLYPH_H) / 2);
  const shown = chars.length > fit ? [...chars.slice(0, Math.max(0, fit - 1)), '.'] : chars;
  shown.forEach((ch, i) => {
    const rows = FONT[ch] ?? FONT['?'];
    for (let r = 0; r < GLYPH_H; r++) {
      for (let c = 0; c < GLYPH_W; c++) {
        if (rows[r] & (1 << (GLYPH_W - 1 - c))) fill(sheet, x0 + i * advance + c * scale, top + r * scale, scale, scale, rgb);
      }
    }
  });
}

/**
 * A label bar `width` wide with its top-left at (x, y), as tall as a bar at `barScale` (`labelBarHeight`): the bar,
 * then `text` in capitals, its padding in from the edge and centred in the bar's height, at `maxScale` at most and
 * never above `barScale` (see `labelScale`).
 */
export function drawLabelBar(sheet: Surface, x: number, y: number, width: number, text: string | null | undefined, maxScale = SCALE, barScale = SCALE) {
  const pad = labelPad(barScale);
  fill(sheet, x, y, width, labelBarHeight(barScale), LABEL_BG);
  drawText(sheet, text ?? '', x + pad, y + 2 * barScale + 1, LABEL_FG, width - pad * 2, Math.min(maxScale, barScale), barScale);
}

/**
 * The slot of an image that is missing, `w` by `h` with its top-left at (x, y): the reject tint and the word, at the
 * sheet's label `scale`.
 */
function drawMissing(sheet: Surface, x: number, y: number, w: number, h: number, scale = SCALE) {
  const pad = labelPad(scale);
  fill(sheet, x, y, w, h, SHEET_INK.missing);
  drawText(sheet, 'missing', x + pad, y + pad, SHEET_INK.missingText, w - pad * 2, scale, scale);
}

/** Draw `text` (5x7 font, upper case) at a whole-number `scale`, top-left at (x0, y0), clipped only to the image's edges. */
export function drawGlyphs(img: Surface, text: string, x0: number, y0: number, rgb: number[], scale = SCALE) {
  const s = Math.max(1, Math.round(scale));
  [...String(text).toUpperCase()].forEach((ch, i) => {
    const rows = FONT[ch] ?? FONT['?'];
    for (let r = 0; r < GLYPH_H; r++) {
      for (let c = 0; c < GLYPH_W; c++) if (rows[r] & (1 << (GLYPH_W - 1 - c))) fill(img, x0 + i * (GLYPH_W + 1) * s + c * s, y0 + r * s, s, s, rgb);
    }
  });
}
/** The width and height `drawGlyphs` takes for `text` at `scale`. */
export const glyphsSize = (text: string, scale = SCALE) => ({ width: Math.max(0, [...String(text)].length * (GLYPH_W + 1) - 1) * Math.max(1, Math.round(scale)), height: GLYPH_H * Math.max(1, Math.round(scale)) });

/**
 * Tile images into a sheet: each row's images scaled to one tile height, side by side, a label bar above each, all
 * bars at the sheet's label scale (`sheetScale` of its width). The tile height shrinks when the sheet would pass
 * MAX_SHEET_SIDE or MAX_SHEET_PIXELS.
 *   a null `img` leaves an empty labelled slot (a capture that is missing)
 */
export function composeGrid(rows: Tile[][], { height = DEFAULT_TILE_HEIGHT, gap = SHEET_GAP, labels = true }: { height?: number; gap?: number; labels?: boolean } = {}): { width: number; height: number; data: Uint8Array; tileHeight: number } {
  const live = rows.filter((r) => r.length);
  if (!live.length) throw new Error('a sheet needs at least one image');
  const placeholderAspect = 16 / 9;
  const aspect = (t: Tile) => (t.img ? t.img.width / t.img.height : placeholderAspect);
  const rowWidthAt = (r: Tile[], h: number) => r.reduce((s, t) => s + Math.max(1, Math.round(aspect(t) * h)), 0) + gap * (r.length - 1);
  /** The sheet at tile height `h`: its width, the label scale that width gives, the bar's height and the sheet's. */
  const sizeAt = (h: number) => {
    const width = Math.max(...live.map((r) => rowWidthAt(r, h))) + gap * 2;
    const scale = sheetScale(width);
    const labelH = labels ? labelBarHeight(scale) : 0;
    return { width, scale, labelH, total: live.length * (h + labelH) + gap * (live.length + 1) };
  };
  let h = Math.max(16, Math.round(height));
  for (let i = 0; i < 40; i++) {
    const { width, total } = sizeAt(h);
    if ((width <= MAX_SHEET_SIDE && total <= MAX_SHEET_SIDE && width * total <= MAX_SHEET_PIXELS) || h <= 16) break;
    h = Math.max(16, Math.floor(h * 0.85));
  }
  const { width, scale, labelH, total } = sizeAt(h);
  const sheet = { width, height: total, data: new Uint8Array(width * total * 4), tileHeight: h };
  fill(sheet, 0, 0, width, total, BG);
  let y = gap;
  for (const row of live) {
    let x = gap;
    for (const t of row) {
      const w = Math.max(1, Math.round(aspect(t) * h));
      if (labels) drawLabelBar(sheet, x, y, w, t.label, scale, scale);
      if (t.img) {
        const scaled = t.img.height === h ? t.img : resizeToHeight(t.img, h);
        paste(sheet, scaled, x, y + labelH);
      } else drawMissing(sheet, x, y + labelH, w, h, scale);
      x += w + gap;
    }
    y += h + labelH + gap;
  }
  return sheet;
}

/**
 * `img` with a label bar as wide as the picture added below it, `text` in it: what is true of the whole sheet (the
 * renderer it was drawn on), said where a judge reads the pictures.
 */
export function withNote(img: Surface, text: string): Surface {
  const scale = sheetScale(img.width);
  const bar = labelBarHeight(scale);
  const out = { width: img.width, height: img.height + bar, data: new Uint8Array(img.width * (img.height + bar) * 4) };
  out.data.set(img.data.subarray(0, img.width * img.height * 4));
  drawLabelBar(out, 0, img.height, img.width, text, scale, scale);
  return out;
}

/** The widest sheet composeWrapped writes: a phone or a review pane shows it without a sideways scroll. */
export const WRAP_MAX_WIDTH = 1600;

/**
 * Cells (a crop pair, or any few tiles of one size) packed into rows no wider than `maxWidth`, wrapped like words:
 * each cell is its tiles side by side at one height, at most `height` tall and `maxTileWidth` wide; a cell wider than
 * `stackAspect` (a full-width road strip) stacks its tiles one above the other at up to the sheet's width instead, so
 * no one wide region sets the size of every other one (composeGrid's one tile height made a 5400 px sheet of
 * one 3D scene's regions). The tiles shrink only when the sheet would pass MAX_SHEET_SIDE or MAX_SHEET_PIXELS.
 */
export function composeWrapped(cells: Tile[][], { height = 240, maxWidth = WRAP_MAX_WIDTH, maxTileWidth = 720, gap = SHEET_GAP, stackAspect = 2.2 }: { height?: number; maxWidth?: number; maxTileWidth?: number; gap?: number; stackAspect?: number } = {}): { width: number; height: number; data: Uint8Array; rows: number } {
  const live = cells.filter((c) => c.length);
  if (!live.length) throw new Error('a sheet needs at least one image');
  const labelH = LABEL_H;
  const inner = Math.max(32, maxWidth - gap * 2);
  const aspectOf = (c: Tile[]) => {
    const img = c.find((x) => x.img)?.img;
    return img ? img.width / Math.max(1, img.height) : 16 / 9;
  };
  type Box = { c: Tile[]; stack: boolean; tw: number; th: number; w: number; h: number };
  type Row = { boxes: Box[]; w: number; h: number };
  const layout = (h: number) => {
    const boxes = live.map((c): Box => {
      const a = aspectOf(c);
      const stack = a > stackAspect && c.length > 1;
      if (stack) {
        const w = Math.max(16, Math.min(inner, Math.round(a * h)));
        const th = Math.max(8, Math.round(w / a));
        return { c, stack, tw: w, th, w, h: c.length * (th + labelH) + (c.length - 1) * gap };
      }
      const th = Math.max(8, Math.min(h, Math.round(maxTileWidth / a)));
      const tw = Math.max(8, Math.min(inner, Math.round(a * th)));
      return { c, stack, tw, th, w: Math.min(inner, c.length * tw + (c.length - 1) * gap), h: th + labelH };
    });
    const rows: Row[] = [];
    let row: Row | null = null;
    for (const b of boxes) {
      if (!row || row.w + gap + b.w > inner) {
        row = { boxes: [], w: -gap, h: 0 };
        rows.push(row);
      }
      row.boxes.push(b);
      row.w += gap + b.w;
      row.h = Math.max(row.h, b.h);
    }
    const width = Math.max(...rows.map((r) => r.w)) + gap * 2;
    const total = rows.reduce((s, r) => s + r.h, 0) + gap * (rows.length + 1);
    return { rows, width, total };
  };
  let h = Math.max(16, Math.round(height));
  let L = layout(h);
  for (let i = 0; i < 40 && (L.total > MAX_SHEET_SIDE || L.width * L.total > MAX_SHEET_PIXELS) && h > 16; i++) {
    h = Math.max(16, Math.floor(h * 0.85));
    L = layout(h);
  }
  const sheet = { width: L.width, height: L.total, data: new Uint8Array(L.width * L.total * 4), rows: L.rows.length };
  fill(sheet, 0, 0, sheet.width, sheet.height, BG);
  const drawTile = (t: Tile, x: number, y: number, tw: number, th: number) => {
    drawLabelBar(sheet, x, y, tw, t.label);
    if (t.img) {
      const scaled = t.img.height === th && t.img.width === tw ? t.img : resizeToHeight(t.img, th);
      paste(sheet, scaled, x, y + labelH, tw);
    } else drawMissing(sheet, x, y + labelH, tw, th);
  };
  let y = gap;
  for (const r of L.rows) {
    let x = gap;
    for (const b of r.boxes) {
      b.c.forEach((t, i) => {
        if (b.stack) drawTile(t, x, y + i * (b.th + labelH + gap), b.tw, b.th);
        else drawTile(t, x + i * (b.tw + gap), y, b.tw, b.th);
      });
      x += b.w + gap;
    }
    y += r.h + gap;
  }
  return sheet;
}

/** Tiles in rows of `cols` (default: up to 4 per row). */
export function composeSheet(tiles: Tile[], { cols, ...opts }: { cols?: number; height?: number; gap?: number; labels?: boolean } = {}) {
  const n = tiles.length;
  const perRow = Math.max(1, Math.min(n || 1, cols ?? (n <= 4 ? n : Math.ceil(Math.sqrt(n)))));
  const rows: Tile[][] = [];
  for (let i = 0; i < n; i += perRow) rows.push(tiles.slice(i, i + perRow));
  return composeGrid(rows, opts);
}

/** Read a PNG for a sheet; a clear error names a file that is not one. */
export function readPng(file: string) {
  let buf: Buffer;
  try {
    buf = readFileSync(file);
  } catch (err) {
    throw new Error(`cannot read ${file} (${errorCode(err) ?? errorMessage(err)})`);
  }
  try {
    return decodePng(buf);
  } catch (err) {
    throw new Error(`${file} is not a PNG this decoder reads (${errorMessage(err)})`);
  }
}

/** Expand folders into their PNG files (sorted); files are kept in the order given. */
export function expandImages(paths: string[]) {
  const out: string[] = [];
  for (const p of paths) {
    if (existsSync(p) && statSync(p).isDirectory()) {
      out.push(...readdirSync(p).filter((f) => f.toLowerCase().endsWith('.png')).sort().map((f) => path.join(p, f)));
    } else out.push(p);
  }
  return out;
}

/** The label for a capture file: its name without the extension (the bar draws it in capitals). */
export const labelOf = (file: string) => path.basename(file).replace(/\.png$/i, '');

/** A rectangle in a picture's own pixels: x, y, width, height. */
export type Rect = readonly [x: number, y: number, w: number, h: number];

/** The picture with each rectangle painted one flat grey. */
function covered(img: Surface, rects: readonly Rect[]): Surface {
  for (const [x, y, w, h] of rects) {
    for (let j = Math.max(0, y); j < Math.min(img.height, y + h); j++) {
      for (let i = Math.max(0, x); i < Math.min(img.width, x + w); i++) img.data.set([112, 112, 112, 255], (j * img.width + i) * 4);
    }
  }
  return img;
}

/**
 * Write a sheet of PNG files. `grid` (rows of files, null for a missing one) wins over `files` + `cols`. A tile's
 * label is its file name without the extension unless `labels` names it: one row of labels per grid row, or with
 * `files` one label per file in order (a numbered sheet passes `['1', '2', …]`). Labels are drawn in capitals.
 * `mark`: the `pixelriver sheet` command's own sheet (isSheet), which a later run of that command may write over; the
 * sheets a critic packet, a playtest or a scenario run writes are evidence their reports cite, and stay unmarked.
 * `note`: one line below the whole sheet (withNote), such as the renderer its pictures were drawn on.
 * `covers`: per file of `files`, the rectangles painted over in it, in its own pixels (a name a reader must not see).
 */
export function writeSheet({ out, files = [], grid, labels, cols, height, showLabels = true, mark = false, note, covers }: { out: string; files?: string[]; grid?: Array<Array<string | null>>; labels?: Array<string | number | undefined | Array<string | number>>; cols?: number; height?: number; showLabels?: boolean; mark?: boolean; note?: string | null; covers?: ReadonlyMap<string, readonly Rect[]> }): { out: string; width: number; height: number; tiles: number; tileHeight: number } {
  const named = (label: string | number | null | undefined) => (label === undefined || label === null || label === '' ? null : String(label));
  let rows: Tile[][];
  if (grid) {
    // a grid row's labels: an array of them (or a string, whose characters label the cells)
    const cellLabel = (entry: string | number | Array<string | number> | undefined, ci: number) => (Array.isArray(entry) || typeof entry === 'string' ? entry[ci] : undefined);
    rows = grid.map((r, ri) => r.map((f, ci) => ({ img: f ? readPng(f) : null, label: named(cellLabel(labels?.[ri], ci)) ?? (f ? labelOf(f) : 'missing') })));
  } else {
    const flat = Array.isArray(labels) ? labels.flat() : [];
    const tiles = files.map((f, i) => ({ img: covered(readPng(f), covers?.get(f) ?? []), label: named(flat[i]) ?? labelOf(f) }));
    const perRow = Math.max(1, Math.min(tiles.length || 1, cols ?? (tiles.length <= 4 ? tiles.length : Math.ceil(Math.sqrt(tiles.length)))));
    rows = [];
    for (let i = 0; i < tiles.length; i += perRow) rows.push(tiles.slice(i, i + perRow));
  }
  const tiles = rows.reduce((s, r) => s + r.length, 0);
  if (!tiles) throw new Error('a sheet needs at least one image');
  const grown = composeGrid(rows, { height, labels: showLabels });
  const sheet = note ? withNote(grown, note) : grown;
  mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  writeFileSync(out, encodePng(sheet, mark ? { text: SHEET_MARK } : {}));
  return { out, width: sheet.width, height: sheet.height, tiles, tileHeight: grown.tileHeight };
}

/** The tEXt entry of a sheet the `pixelriver sheet` command wrote, so a later run can tell it from evidence before writing over it. */
const SHEET_MARK = Object.freeze({ Software: 'pixelriver sheet' });

/**
 * Was this PNG written by the `pixelriver sheet` command (its tEXt mark)? False for a capture, a sheet another command
 * wrote (a critic packet's, a playtest's, a scenario report's), any other image and a file that cannot be read.
 */
export function isSheet(file: string): boolean {
  let fd: number | null = null;
  try {
    fd = openSync(file, 'r');
    const head = new Uint8Array(512);
    const n = readSync(fd, head, 0, head.length, 0);
    return pngText(Buffer.from(head.subarray(0, n))).Software === SHEET_MARK.Software;
  } catch {
    return false;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/**
 * Group capture files named `<shot>-<size>.png` into a grid: one row per shot, one column per size (in `sizeIds`
 * order). Files that match no size go in a last row of their own.
 */
export function gridBySize(files: string[], sizeIds: string[]): { grid: Array<Array<string | null>>; labels: string[][] } {
  const rowsByShot = new Map<string, Map<string, string>[]>();
  const loose: string[] = [];
  for (const f of files) {
    const base = labelOf(f);
    const size = sizeIds.find((id) => base.endsWith(`-${id}`));
    if (!size) {
      loose.push(f);
      continue;
    }
    const shot = base.slice(0, -(size.length + 1));
    // Captures from separate folders may have the same name. Keep a row for every occurrence.
    const rows = rowsByShot.get(shot) ?? [];
    let bySize = rows.find(row => !row.has(size));
    if (!bySize) {
      bySize = new Map();
      rows.push(bySize);
      rowsByShot.set(shot, rows);
    }
    bySize.set(size, f);
  }
  const grid: Array<Array<string | null>> = [];
  const labels: string[][] = [];
  for (const [shot, rows] of rowsByShot) {
    for (const bySize of rows) {
      grid.push(sizeIds.map((id) => bySize.get(id) ?? null));
      labels.push(sizeIds.map((id) => `${shot} ${id}`));
    }
  }
  if (loose.length) {
    grid.push(loose);
    labels.push(loose.map(labelOf));
  }
  return { grid, labels };
}
