// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// A 5x7 bitmap font drawn in code, for pixel-art games: no font file, no download, no third-party font licence to carry.
// pixelFontData() builds it as a TrueType font from the glyph table below (every lit pixel a square), and
// usePixelFont() registers it with the page (FontFace), so the game's CSS and any canvas fillText can name it like any
// font: font-family "Pixel 5x7". drawPixelText() plots the same glyphs on a pixel
// canvas as whole pixels (fillText anti-aliases there).
// Crisp sizes are whole multiples of 8 px (one glyph row per 8 px of font-size: 16 px draws every font pixel as 2x2).
// Each glyph is its rows, top to bottom, '#' lit: 7 rows from the cap line down to the baseline, then 2 more for a
// descender (g, j, p, q, y, the comma). A row's length is the glyph's width; one empty column follows every glyph.
// The ten digits share one width (5), so a counter keeps its place as it ticks (tabular figures).
// A character missing here falls back to the next font in the list. Add a glyph by adding its rows.

/** The font-family name the font is registered under. */
export const PIXEL_FONT_FAMILY = 'Pixel 5x7';

const GLYPH_ROWS: Readonly<Record<string, string>> = {
  A: '.###. #...# #...# ##### #...# #...# #...#',
  B: '####. #...# #...# ####. #...# #...# ####.',
  C: '.###. #...# #.... #.... #.... #...# .###.',
  D: '###.. #..#. #...# #...# #...# #..#. ###..',
  E: '##### #.... #.... ####. #.... #.... #####',
  F: '##### #.... #.... ####. #.... #.... #....',
  G: '.###. #...# #.... #.### #...# #...# .####',
  H: '#...# #...# #...# ##### #...# #...# #...#',
  I: '### .#. .#. .#. .#. .#. ###',
  J: '..### ...#. ...#. ...#. ...#. #..#. .##..',
  K: '#...# #..#. #.#.. ##... #.#.. #..#. #...#',
  L: '#.... #.... #.... #.... #.... #.... #####',
  M: '#...# ##.## #.#.# #.#.# #...# #...# #...#',
  N: '#...# #...# ##..# #.#.# #..## #...# #...#',
  O: '.###. #...# #...# #...# #...# #...# .###.',
  P: '####. #...# #...# ####. #.... #.... #....',
  Q: '.###. #...# #...# #...# #.#.# #..#. .##.#',
  R: '####. #...# #...# ####. #.#.. #..#. #...#',
  S: '.#### #.... #.... .###. ....# ....# ####.',
  T: '##### ..#.. ..#.. ..#.. ..#.. ..#.. ..#..',
  U: '#...# #...# #...# #...# #...# #...# .###.',
  V: '#...# #...# #...# #...# #...# .#.#. ..#..',
  W: '#...# #...# #...# #.#.# #.#.# #.#.# .#.#.',
  X: '#...# #...# .#.#. ..#.. .#.#. #...# #...#',
  Y: '#...# #...# .#.#. ..#.. ..#.. ..#.. ..#..',
  Z: '##### ....# ...#. ..#.. .#... #.... #####',
  a: '..... ..... .###. ....# .#### #...# .####',
  b: '#.... #.... #.##. ##..# #...# #...# ####.',
  c: '..... ..... .###. #.... #.... #...# .###.',
  d: '....# ....# .##.# #..## #...# #...# .####',
  e: '..... ..... .###. #...# ##### #.... .###.',
  f: '..## .#.. ###. .#.. .#.. .#.. .#..',
  g: '..... ..... .#### #...# #...# #...# .#### ....# .###.',
  h: '#.... #.... #.##. ##..# #...# #...# #...#',
  i: '.#. ... ##. .#. .#. .#. ###',
  j: '...# .... ..## ...# ...# ...# ...# #..# .##.',
  k: '#... #... #..# #.#. ##.. #.#. #..#',
  l: '##. .#. .#. .#. .#. .#. ###',
  m: '..... ..... ##.#. #.#.# #.#.# #.#.# #.#.#',
  n: '..... ..... #.##. ##..# #...# #...# #...#',
  o: '..... ..... .###. #...# #...# #...# .###.',
  p: '..... ..... ####. #...# #...# #...# ####. #.... #....',
  q: '..... ..... .#### #...# #...# #...# .#### ....# ....#',
  r: '..... ..... #.##. ##..# #.... #.... #....',
  s: '..... ..... .#### #.... .###. ....# ####.',
  t: '.#.. .#.. #### .#.. .#.. .#.. ..##',
  u: '..... ..... #...# #...# #...# #..## .##.#',
  v: '..... ..... #...# #...# #...# .#.#. ..#..',
  w: '..... ..... #...# #...# #.#.# #.#.# .#.#.',
  x: '..... ..... #...# .#.#. ..#.. .#.#. #...#',
  y: '..... ..... #...# #...# #...# #...# .#### ....# .###.',
  z: '..... ..... ##### ...#. ..#.. .#... #####',
  0: '.###. #...# #..## #.#.# ##..# #...# .###.',
  1: '..#.. .##.. ..#.. ..#.. ..#.. ..#.. .###.',
  2: '.###. #...# ....# ...#. ..#.. .#... #####',
  3: '##### ...#. ..#.. ...#. ....# #...# .###.',
  4: '...#. ..##. .#.#. #..#. ##### ...#. ...#.',
  5: '##### #.... ####. ....# ....# #...# .###.',
  6: '..##. .#... #.... ####. #...# #...# .###.',
  7: '##### ....# ...#. ..#.. .#... .#... .#...',
  8: '.###. #...# #...# .###. #...# #...# .###.',
  9: '.###. #...# #...# .#### ....# ...#. .##..',
  ' ': '... ... ... ... ... ... ...',
  '!': '# # # # # . #',
  '"': '#.# #.# ... ... ... ... ...',
  "'": '# # . . . . .',
  '#': '.#.#. .#.#. ##### .#.#. ##### .#.#. .#.#.',
  $: '..#.. .#### #.#.. .###. ..#.# ####. ..#..',
  '%': '##..# ##..# ...#. ..#.. .#... #..## #..##',
  '&': '.##.. #..#. #.#.. .#... #.#.# #..#. .##.#',
  '(': '..# .#. #.. #.. #.. .#. ..#',
  ')': '#.. .#. ..# ..# ..# .#. #..',
  '*': '..... ..#.. #.#.# .###. #.#.# ..#.. .....',
  '+': '..... ..#.. ..#.. ##### ..#.. ..#.. .....',
  ',': '.. .. .. .. .. .# .# #. ..',
  '-': '.... .... .... #### .... .... ....',
  '.': '. . . . . . #',
  '/': '....# ....# ...#. ..#.. .#... #.... #....',
  ':': '. . # . . . #',
  ';': '.. .. .# .. .. .# .# #. ..',
  '<': '...# ..#. .#.. #... .#.. ..#. ...#',
  '=': '..... ..... ##### ..... ##### ..... .....',
  '>': '#... .#.. ..#. ...# ..#. .#.. #...',
  '?': '.###. #...# ....# ...#. ..#.. ..... ..#..',
  '@': '.###. #...# #.### #.#.# #.### #.... .####',
  '[': '### #.. #.. #.. #.. #.. ###',
  '\\': '#.... #.... .#... ..#.. ...#. ....# ....#',
  ']': '### ..# ..# ..# ..# ..# ###',
  '^': '..#.. .#.#. #...# ..... ..... ..... .....',
  _: '..... ..... ..... ..... ..... ..... ..... ##### .....',
  '`': '#. .# .. .. .. .. ..',
  '{': '..## .#.. .#.. #... .#.. .#.. ..##',
  '|': '# # # # # # #',
  '}': '##.. ..#. ..#. ...# ..#. ..#. ##..',
  '~': '..... ..... ..... .##.# #.##. ..... .....',
  // typography the starter's screens use: the tagline's middle dot, dashes, the ellipsis, quotes, the times sign
  '·': '. . . # . . .',
  '–': '.... .... .... #### .... .... ....',
  '—': '...... ...... ...... ###### ...... ...... ......',
  '…': '..... ..... ..... ..... ..... ..... #.#.#',
  '‘': '.# #. .. .. .. .. ..',
  '’': '.# #. .. .. .. .. ..',
  '“': '.#.# #.#. .... .... .... .... ....',
  '”': '.#.# #.#. .... .... .... .... ....',
  '×': '..... ..... #...# .#.#. ..#.. .#.#. #...#',
  // the key and pad hints: arrow keys, the pad's A and B buttons, the d-pad's triangles
  '↑': '..#.. .###. #.#.# ..#.. ..#.. ..#.. ..#..',
  '↓': '..#.. ..#.. ..#.. ..#.. #.#.# .###. ..#..',
  '←': '..#.... .#..... ####### .#..... ..#.... ....... .......',
  '→': '....#.. .....#. ####### .....#. ....#.. ....... .......',
  'Ⓐ': '.#####. ###.### ##.#.## ##...## ##.#.## ##.#.## .#####.',
  'Ⓑ': '.#####. ##..### ##.#.## ##..### ##.#.## ##..### .#####.',
  '▲': '..... ..#.. .###. ##### ..... ..... .....',
  '▼': '..... ##### .###. ..#.. ..... ..... .....',
  '◀': '..# .## ### .## ..# ... ...',
  '▶': '#.. ##. ### ##. #.. ... ...',
};

/** One glyph: its width in font pixels and its lit pixels, row 0 at the cap line, row 6 on the baseline, 7-8 below. */
export interface PixelGlyph {
  width: number;
  rows: readonly string[];
}

/** Rows from the cap line to the baseline, and below it. */
const ABOVE = 7;
const BELOW = 2;

function parseGlyph(ch: string, text: string): PixelGlyph {
  const rows = text.split(' ');
  const width = rows[0].length;
  if ((rows.length !== ABOVE && rows.length !== ABOVE + BELOW) || rows.some((r) => r.length !== width || /[^#.]/.test(r))) {
    throw new Error(`pixel-font: the glyph ${JSON.stringify(ch)} needs ${ABOVE} or ${ABOVE + BELOW} rows of '#' and '.' of one width`);
  }
  return { width, rows };
}

/** Every glyph of the font, by character. */
export const PIXEL_GLYPHS: ReadonlyMap<string, PixelGlyph> = new Map(Object.entries(GLYPH_ROWS).map(([ch, text]) => [ch, parseGlyph(ch, text)]));

/** Font units per font pixel, and the em: 8 font pixels (7 rows of capital plus one above), so 8 px of font-size a row. */
const UNIT = 128;
const UNITS_PER_EM = 8 * UNIT;
const ASCENT = 8 * UNIT;
const DESCENT = BELOW * UNIT;

/** A big-endian byte writer. */
class Bytes {
  private data: number[] = [];
  get length(): number {
    return this.data.length;
  }
  u8(v: number): this {
    this.data.push(v & 0xff);
    return this;
  }
  u16(v: number): this {
    return this.u8(v >> 8).u8(v);
  }
  i16(v: number): this {
    return this.u16(v < 0 ? v + 0x10000 : v);
  }
  u32(v: number): this {
    return this.u16(Math.floor(v / 0x10000) & 0xffff).u16(v & 0xffff);
  }
  bytes(b: Uint8Array): this {
    for (const v of b) this.data.push(v);
    return this;
  }
  pad4(): this {
    while (this.data.length % 4) this.data.push(0);
    return this;
  }
  done(): Uint8Array {
    return Uint8Array.from(this.data);
  }
}

/** A glyph outline: one square-cornered contour per run of lit pixels in a row, clockwise (TrueType's filled side). */
interface Outline {
  contours: [number, number][][];
  advance: number;
}

function outlineOf(glyph: PixelGlyph | null): Outline {
  if (!glyph) {
    // .notdef: an empty box the size of a capital
    const box = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [[x0, y0], [x0, y1], [x1, y1], [x1, y0]];
    const outer = box(0, 0, 5 * UNIT, ABOVE * UNIT);
    const inner: [number, number][] = [[UNIT, UNIT], [4 * UNIT, UNIT], [4 * UNIT, (ABOVE - 1) * UNIT], [UNIT, (ABOVE - 1) * UNIT]];
    return { contours: [outer, inner], advance: 6 * UNIT };
  }
  const contours: [number, number][][] = [];
  glyph.rows.forEach((row, r) => {
    const top = (ABOVE - r) * UNIT;
    for (let c = 0; c < row.length; c++) {
      if (row[c] !== '#') continue;
      let end = c;
      while (row[end + 1] === '#') end++;
      contours.push([[c * UNIT, top - UNIT], [c * UNIT, top], [(end + 1) * UNIT, top], [(end + 1) * UNIT, top - UNIT]]);
      c = end;
    }
  });
  return { contours, advance: (glyph.width + 1) * UNIT };
}

/** The glyf record of an outline (on-curve points, 16-bit deltas, no instructions) and its bounds. */
function glyfRecord(o: Outline): { data: Uint8Array; xMin: number; yMin: number; xMax: number; yMax: number; points: number } {
  if (!o.contours.length) return { data: new Uint8Array(0), xMin: 0, yMin: 0, xMax: 0, yMax: 0, points: 0 };
  const pts = o.contours.flat();
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const box = { xMin: Math.min(...xs), yMin: Math.min(...ys), xMax: Math.max(...xs), yMax: Math.max(...ys) };
  const b = new Bytes().i16(o.contours.length).i16(box.xMin).i16(box.yMin).i16(box.xMax).i16(box.yMax);
  let last = -1;
  for (const c of o.contours) b.u16((last += c.length));
  b.u16(0);
  for (let i = 0; i < pts.length; i++) b.u8(0x01);
  let x = 0;
  for (const p of pts) {
    b.i16(p[0] - x);
    x = p[0];
  }
  let y = 0;
  for (const p of pts) {
    b.i16(p[1] - y);
    y = p[1];
  }
  return { data: b.pad4().done(), ...box, points: pts.length };
}

/** A name table string: UTF-16BE. */
function utf16(s: string): Uint8Array {
  const b = new Bytes();
  for (let i = 0; i < s.length; i++) b.u16(s.charCodeAt(i));
  return b.done();
}

function checksum(data: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) {
    sum = (sum + (((data[i] ?? 0) << 24) >>> 0) + ((data[i + 1] ?? 0) << 16) + ((data[i + 2] ?? 0) << 8) + (data[i + 3] ?? 0)) >>> 0;
  }
  return sum;
}

let built: ArrayBuffer | null = null;

/**
 * The font as TrueType bytes: .notdef, then every glyph of PIXEL_GLYPHS in table order, mapped from its character.
 * Built once; the result is the same each call.
 */
export function pixelFontData(): ArrayBuffer {
  if (built) return built.slice(0);
  const chars = [...PIXEL_GLYPHS.keys()];
  const outlines = [outlineOf(null), ...chars.map((ch) => outlineOf(PIXEL_GLYPHS.get(ch) ?? null))];
  const records = outlines.map(glyfRecord);
  const numGlyphs = outlines.length;
  const xMin = Math.min(...records.map((r) => r.xMin));
  const yMin = Math.min(...records.map((r) => r.yMin));
  const xMax = Math.max(...records.map((r) => r.xMax));
  const yMax = Math.max(...records.map((r) => r.yMax));

  const glyf = new Bytes();
  const loca = new Bytes();
  for (const r of records) {
    loca.u32(glyf.length);
    glyf.bytes(r.data);
  }
  loca.u32(glyf.length);

  const head = new Bytes()
    .u32(0x00010000).u32(0x00010000).u32(0).u32(0x5f0f3cf5).u16(0x000b).u16(UNITS_PER_EM)
    .u32(0).u32(0).u32(0).u32(0)
    .i16(xMin).i16(yMin).i16(xMax).i16(yMax)
    .u16(0).u16(8).i16(2).i16(1).i16(0);

  const advances = outlines.map((o) => o.advance);
  const hhea = new Bytes()
    .u32(0x00010000).i16(ASCENT).i16(-DESCENT).i16(0).u16(Math.max(...advances))
    .i16(0).i16(Math.min(...records.map((r, i) => advances[i] - r.xMax))).i16(xMax)
    .i16(1).i16(0).i16(0).i16(0).i16(0).i16(0).i16(0).i16(0).u16(numGlyphs);

  const hmtx = new Bytes();
  records.forEach((r, i) => hmtx.u16(advances[i]).i16(r.xMin));

  const maxp = new Bytes()
    .u32(0x00010000).u16(numGlyphs)
    .u16(Math.max(...records.map((r) => r.points))).u16(Math.max(...outlines.map((o) => o.contours.length)))
    .u16(0).u16(0).u16(2).u16(0).u16(0).u16(0).u16(0).u16(0).u16(0).u16(0).u16(0);

  // cmap: format 4, one segment per run of consecutive characters with consecutive glyphs
  const codes = chars.map((ch, i) => ({ code: ch.codePointAt(0) ?? 0, glyph: i + 1 })).sort((a, b) => a.code - b.code);
  const segments: { start: number; end: number; delta: number }[] = [];
  for (const { code, glyph } of codes) {
    const last = segments[segments.length - 1];
    if (last && code === last.end + 1 && glyph - code === last.delta) last.end = code;
    else segments.push({ start: code, end: code, delta: glyph - code });
  }
  segments.push({ start: 0xffff, end: 0xffff, delta: 1 });
  const segX2 = segments.length * 2;
  const searchRange = 2 * 2 ** Math.floor(Math.log2(segments.length));
  const sub = new Bytes().u16(4).u16(16 + segments.length * 8).u16(0).u16(segX2).u16(searchRange)
    .u16(Math.log2(searchRange / 2)).u16(segX2 - searchRange);
  for (const s of segments) sub.u16(s.end);
  sub.u16(0);
  for (const s of segments) sub.u16(s.start);
  for (const s of segments) sub.i16(((s.delta + 0x8000) % 0x10000 + 0x10000) % 0x10000 - 0x8000);
  for (let i = 0; i < segments.length; i++) sub.u16(0);
  const cmap = new Bytes().u16(0).u16(2).u16(0).u16(3).u32(20).u16(3).u16(1).u32(20).bytes(sub.done());

  const names: [number, string][] = [[1, PIXEL_FONT_FAMILY], [2, 'Regular'], [3, `${PIXEL_FONT_FAMILY} Regular`], [4, PIXEL_FONT_FAMILY], [5, 'Version 1.0'], [6, PIXEL_FONT_FAMILY.replace(/\s+/g, '')]];
  const strings = names.map(([, s]) => utf16(s));
  const name = new Bytes().u16(0).u16(names.length).u16(6 + names.length * 12);
  let at = 0;
  names.forEach(([id], i) => {
    name.u16(3).u16(1).u16(0x0409).u16(id).u16(strings[i].length).u16(at);
    at += strings[i].length;
  });
  for (const s of strings) name.bytes(s);

  const first = codes[0]?.code ?? 0x20;
  const lastCode = Math.min(0xffff, codes[codes.length - 1]?.code ?? 0x20);
  const os2 = new Bytes()
    .u16(4).i16(Math.round(advances.reduce((a, b) => a + b, 0) / advances.length)).u16(400).u16(5).u16(0)
    .i16(5 * UNIT).i16(UNITS_PER_EM / 2).i16(0).i16(UNIT).i16(5 * UNIT).i16(UNITS_PER_EM / 2).i16(0).i16(4 * UNIT)
    .i16(UNIT).i16(3 * UNIT).i16(0)
    .bytes(new Uint8Array(10))
    .u32(0x00000003).u32(0).u32(0).u32(0)
    .bytes(Uint8Array.from([0x4e, 0x4f, 0x4e, 0x45]))
    .u16(0x0040).u16(first).u16(lastCode)
    .i16(ASCENT).i16(-DESCENT).i16(0).u16(ASCENT).u16(DESCENT)
    .u32(0x00000001).u32(0)
    .i16(5 * UNIT).i16(ABOVE * UNIT).u16(0).u16(0x20).u16(1);

  const post = new Bytes().u32(0x00030000).u32(0).i16(-UNIT).i16(UNIT).u32(0).u32(0).u32(0).u32(0).u32(0);

  const tables: [string, Uint8Array][] = [
    ['OS/2', os2.done()], ['cmap', cmap.done()], ['glyf', glyf.done()], ['head', head.done()], ['hhea', hhea.done()],
    ['hmtx', hmtx.done()], ['loca', loca.done()], ['maxp', maxp.done()], ['name', name.done()], ['post', post.done()],
  ];
  const n = tables.length;
  const range = 16 * 2 ** Math.floor(Math.log2(n));
  const font = new Bytes().u32(0x00010000).u16(n).u16(range).u16(Math.log2(range / 16)).u16(n * 16 - range);
  let offset = 12 + n * 16;
  for (const [tag, data] of tables) {
    for (const ch of tag) font.u8(ch.charCodeAt(0));
    font.u32(checksum(data)).u32(offset).u32(data.length);
    offset += Math.ceil(data.length / 4) * 4;
  }
  for (const [, data] of tables) font.bytes(data).pad4();
  const bytes = font.done();
  // head.checkSumAdjustment: the whole font sums to 0xB1B0AFBA
  const headAt = 12 + n * 16 + tables.slice(0, 3).reduce((sum, [, data]) => sum + Math.ceil(data.length / 4) * 4, 0);
  const adjust = (0xb1b0afba - checksum(bytes) + 0x100000000) % 0x100000000;
  const out = new ArrayBuffer(bytes.length);
  new Uint8Array(out).set(bytes);
  new DataView(out).setUint32(headAt + 8, adjust);
  built = out;
  return built.slice(0);
}

let registered: FontFace | null = null;

/** Register the font with the page, once. Call it before the first text is drawn with it. */
export function usePixelFont(): void {
  if (registered || typeof document === 'undefined' || typeof FontFace === 'undefined') return;
  registered = new FontFace(PIXEL_FONT_FAMILY, pixelFontData());
  document.fonts.add(registered);
}

/** The width of `text` in font pixels (each glyph's width and the column after it; a missing glyph counts as '?'). */
export function pixelTextWidth(text: string): number {
  let w = 0;
  for (const ch of text) w += ((PIXEL_GLYPHS.get(ch) ?? PIXEL_GLYPHS.get('?'))?.width ?? 0) + 1;
  return Math.max(0, w - 1);
}

/** A context that takes words as words, not as squares: a look at what stands on the canvas (game/drawn.ts of a canvas game). */
export interface WordTaker {
  drewWords(text: string, x0: number, y0: number, x1: number, y1: number): void;
}
const takesWords = (ctx: object): ctx is WordTaker => 'drewWords' in ctx;

/**
 * Plot `text` on a pixel canvas as whole pixels: the cap line at (x, y), every font pixel a `scale` x `scale` square in
 * the context's current fillStyle (no anti-aliasing at any scale). A character with no glyph is drawn as '?'.
 * A font-size of 8 px is scale 1: text drawn with fillText at a size off that grid comes out blurred on the pixel canvas.
 */
export function drawPixelText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, scale = 1): void {
  const s = Math.max(1, Math.round(scale));
  let left = Math.round(x);
  const top = Math.round(y);
  if (takesWords(ctx)) return ctx.drewWords(text, left, top, left + pixelTextWidth(text) * s, top + ABOVE * s);
  for (const ch of text) {
    const glyph = PIXEL_GLYPHS.get(ch) ?? PIXEL_GLYPHS.get('?');
    if (!glyph) continue;
    glyph.rows.forEach((row, r) => {
      for (let c = 0; c < row.length; c++) if (row[c] === '#') ctx.fillRect(left + c * s, top + r * s, s, s);
    });
    left += (glyph.width + 1) * s;
  }
}

/**
 * Plot `text` as drawPixelText does, centred on (cx, cy) (its capitals' middle), in the context's fillStyle. With
 * `outline`, a ring one font pixel wide in that colour goes under it first: the pixel canvas's strokeText.
 */
export function drawPixelTextCentered(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, scale = 1, outline: string | null = null): void {
  const s = Math.max(1, Math.round(scale));
  const x = Math.round(cx - (pixelTextWidth(text) * s) / 2);
  const y = Math.round(cy - (ABOVE * s) / 2);
  if (outline) {
    const fill = ctx.fillStyle;
    ctx.fillStyle = outline;
    for (const [dx, dy] of [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]) drawPixelText(ctx, text, x + dx * s, y + dy * s, s);
    ctx.fillStyle = fill;
  }
  drawPixelText(ctx, text, x, y, s);
}
