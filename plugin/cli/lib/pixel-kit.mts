// pixel-kit.mts - a zero-dependency kit for drawing finished pixel art in code.
//
// Engine-agnostic: no DOM, no canvas. Everything is drawn on palette-indexed buffers and leaves as
// RGBA arrays ({ width, height, data }) that a game can putImageData, upload as a texture, or save
// as a PNG (pixel-kit-node.mts). Works in the browser and in Node. It imports one file,
// pixel-kit-style.mts beside it: the dither style it starts in.
//
// The method it serves:
//   1. a palette of named, hue-shifted colour ramps (dark -> light), each with a role;
//   2. shapes drawn on indexed buffers (string grids for small detailed parts, procedural parts,
//      masks painted by edge / depth / light rules for big scenery);
//   3. one finishing pass for sprites: key-light rim, warm point-light bounce, outline;
//   4. air and light without alpha: ordered dither between ADJACENT ramp colours, colours stepped
//      along a ramp per band, unbanded additive glows (presets per light type), a drifting fog stack, a dithered
//      dark core, palette-remap shade and a never-ink vignette on all four edges;
//   5. seamless wrap-x layers composed with parallax, and a sprite-sheet packer.
//
// Sections: palette | noise | dither (+ dither style) | grids (PixelBuffer, Mask) | paint | sprite finish |
//           dither and air | light effects | images, layers and output | scenery (profiles, trees, clouds, sky,
//           vines, tufts, fog, shafts, masonry, windows) | particles | dither-first light and air | masonry
//           (blocks) | sway overlays | terrain (level grids) | whole frame (composeFrame, frameLight) | heavy dither
//           (fog stack, dark core, edges) | measurement (ditherStats, ditherIn, ditherMap, rimStats, lightStats, loopHitch)

import { KIT_STYLE } from './pixel-kit-style.mts';

/** A palette colour name ('stone3'), a palette index, or null / '.' / 0 for empty. */
export type Colour = string | number | null;
/** RGBA pixels, 8 bits per channel, on their own ArrayBuffer (what the kit makes: a game can new ImageData(img.data, w, h)). */
export type Image = { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> };
/** RGBA pixels the kit only reads (measurements, sources): any Uint8ClampedArray view, a SharedArrayBuffer's too. */
export type ImageLike = { width: number; height: number; data: Uint8ClampedArray };
/** Palette index -> palette index (identity where a colour does not change). */
export type ColourMap = Uint16Array;
/** A function of the pixel that returns a value for it (undefined: leave the pixel); (u, v) only from ellipse(). */
export type InkFn<V = Colour> = (x: number, y: number, u?: number, v?: number) => V | undefined;
/** A colour, or a function of the pixel that returns one (undefined: leave the pixel). */
export type Ink = Colour | InkFn;
/** Red, green and blue, 0..255 each. */
export type RGB = number[];
/** '#rrggbb' or [r, g, b]. */
export type ColourValue = string | RGB;
/** One colour or ramp name (or index), or a list of them. */
export type ColourSet = Colour | Colour[];
/** A rectangle: top-left (x, y), w x h. */
export type Rect = { x: number; y: number; w: number; h: number };
/** A buffer's or mask's anchor (local (0, 0) is cell (ox, oy)) and wrap in x. */
export type GridOpts = { ox?: number; oy?: number; wrapX?: boolean };
/** A seeded random source: each call returns the next number in [0, 1). */
export type Rnd = () => number;
/**
 * Anything that describes a colour map: a number of ramp steps (+ lighter, - darker), { from: to } colour or ramp
 * names, a ColourMap, or fn(index, name) -> colour (undefined keeps the colour).
 */
export type MapSpec = number | ColourMap | Record<string, Colour> | ((index: number, name: string) => Colour | undefined);

/** A list from one value or many (what [].concat(v) gives for a value or an array). */
function listOf<T>(v: T | T[]): T[] {
  return Array.isArray(v) ? v : [v];
}

// ======================================================================================= palette

function parseHex(h: string | null): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(h));
  if (!m) throw new Error(`pixel-kit: bad hex colour "${h}" (want #rrggbb)`);
  const v = parseInt(m[1], 16);
  return [v >> 16, (v >> 8) & 255, v & 255];
}
const toHex = (r: number, g: number, b: number) => '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
const lumOf = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;
// "redmean" weighted distance: cheap and hue-aware.
function dist2(r: number, g: number, b: number, p: RGB) {
  const dr = r - p[0], dg = g - p[1], db = b - p[2], rm = (r + p[0]) >> 1;
  return (((512 + rm) * dr * dr) >> 8) + 4 * dg * dg + (((767 - rm) * db * db) >> 8);
}
/** '#rrggbb' or [r, g, b] -> [r, g, b]. */
export function toRGB(c: ColourValue): RGB { return Array.isArray(c) ? c : parseHex(c); }

/**
 * One ramp of a palette definition: its colours ('#rrggbb', dark -> light) and optionally a role and the colours one
 * step below its darkest (`shadow`) and above its lightest (`light`).
 */
export type RampSpec = { colors: string[]; role?: string; shadow?: Colour; light?: Colour };
/** A palette definition: ramps by name, each a RampSpec, a list of colours, or one colour. */
export type PaletteDef = Record<string, RampSpec | string[] | string>;
/** Which colours a map leaves alone (skip) or changes alone (only): colour or ramp names. */
export type MapFilter = { skip?: ColourSet; only?: ColourSet };
/**
 * mixMap's options. lift: about that many ramp steps brighter (+) or darker (-); ramps: only land on these ramps;
 * own: land only in each colour's own ramp (and the colours its ends are linked to).
 */
export type MixOpts = MapFilter & { lift?: number; ramps?: ColourSet; own?: boolean };
/** The colour a map mixes toward: a colour name, '#rrggbb' or [r, g, b]. */
export type MixColour = string | RGB;
/** A per-ramp mix target with its own amount and options. */
export type MixRampTarget = MixOpts & { colour: MixColour | null; amount?: number };
/** Per-ramp mix targets ('*' = every ramp not named); null leaves that ramp alone. */
export type MixTargets = Record<string, MixColour | null | MixRampTarget>;

function isMixTargets(c: MixColour | MixTargets): c is MixTargets {
  return !!c && typeof c === 'object' && !Array.isArray(c);
}

/**
 * A palette of named colour ramps. Every ramp runs dark -> light; a ramp `stone` with 5 colours
 * gives the names stone0..stone4, a one-colour ramp `ink` gives `ink`. Index 0 is "empty".
 */
export class Palette {
  /** Colour names by index ('' for 0). */
  names: string[];
  /** '#rrggbb' by index ('' for 0). */
  hexes: string[];
  /** [r, g, b] by index ([0, 0, 0] for 0). */
  rgbs: [number, number, number][];
  /** Ramp name -> its indices, dark -> light. */
  ramps: Record<string, number[]>;
  /** Ramp name -> its role. */
  roles: Record<string, string>;
  /** Things worth a look: a ramp that is not dark -> light, a colour defined twice. */
  warnings: string[];
  _ids: Map<string, number>;
  _rampOf: string[];
  _stepOf: number[];
  /** Number of colours (indices 1..size). */
  size: number;
  _lum: Float32Array;
  _up: Uint16Array;
  _down: Uint16Array;
  /** Index of the darkest colour. */
  darkest: number;
  /** Index of the lightest colour. */
  lightest: number;
  _near: Map<number, number>;
  /**
   * @param def Ramps by name. `shadow` / `light` name the colour one step below the ramp's darkest / above its
   *   lightest: this is how darkening drifts toward the ambient hue and lightening toward the light's hue.
   * @param opts Defaults for ramps that name neither.
   */
  constructor(def: PaletteDef, opts: { shadow?: Colour; light?: Colour } = {}) {
    this.names = ['']; this.hexes = ['']; this.rgbs = [[0, 0, 0]];
    this.ramps = {};
    this.roles = {};
    this.warnings = [];
    this._ids = new Map(); this._rampOf = ['']; this._stepOf = [0];
    const meta: Record<string, RampSpec> = {};
    for (const [ramp, raw] of Object.entries(def)) {
      const d: RampSpec = typeof raw === 'string' ? { colors: [raw] } : Array.isArray(raw) ? { colors: raw } : raw;
      if (!d || !Array.isArray(d.colors) || !d.colors.length) throw new Error(`pixel-kit: ramp "${ramp}" has no colours`);
      const ids: number[] = [];
      d.colors.forEach((hex, i) => {
        const rgb = parseHex(hex), id = this.names.length;
        const name = d.colors.length === 1 ? ramp : ramp + i;
        if (this._ids.has(name)) throw new Error(`pixel-kit: colour name "${name}" is defined twice`);
        this.names.push(name); this.rgbs.push(rgb); this.hexes.push(toHex(...rgb));
        this._rampOf.push(ramp); this._stepOf.push(i);
        this._ids.set(name, id);
        if (d.colors.length === 1) this._ids.set(ramp + '0', id);
        const hx = toHex(...rgb), prev = this._ids.get(hx);
        if (prev !== undefined) this.warnings.push(`${name} repeats ${this.names[prev]} (${hx})`);
        else this._ids.set(hx, id);
        ids.push(id);
      });
      for (let i = 1; i < ids.length; i++) {
        if (lumOf(...this.rgbs[ids[i]]) <= lumOf(...this.rgbs[ids[i - 1]])) this.warnings.push(`ramp ${ramp} is not dark -> light at ${this.names[ids[i]]}`);
      }
      this.ramps[ramp] = ids; this.roles[ramp] = d.role || ''; meta[ramp] = d;
    }
    const n = this.names.length;
    if (n > 65535) throw new Error('pixel-kit: more than 65534 colours');
    this.size = n - 1;
    this._lum = new Float32Array(n);
    for (let i = 1; i < n; i++) this._lum[i] = lumOf(...this.rgbs[i]);
    this._up = new Uint16Array(n); this._down = new Uint16Array(n);
    for (const [ramp, ids] of Object.entries(this.ramps)) {
      const sh = meta[ramp].shadow ?? opts.shadow, li = meta[ramp].light ?? opts.light;
      ids.forEach((id, i) => {
        this._down[id] = i > 0 ? ids[i - 1] : sh != null ? this.id(sh) : id;
        this._up[id] = i < ids.length - 1 ? ids[i + 1] : li != null ? this.id(li) : id;
      });
    }
    let dk = 1, lt = 1;
    for (let i = 2; i < n; i++) { if (this._lum[i] < this._lum[dk]) dk = i; if (this._lum[i] > this._lum[lt]) lt = i; }
    this.darkest = dk; this.lightest = lt;
    this._near = new Map();
  }

  /** Colour name, '#rrggbb' of a palette colour, or index -> index. 0 for null / '.' / ' '. Throws on an unknown colour. */
  id(c: Colour | undefined): number {
    if (typeof c === 'number') {
      if (c >= 0 && c <= this.size && Number.isInteger(c)) return c;
      throw new Error(`pixel-kit: colour index ${c} is outside the palette (0..${this.size})`);
    }
    if (c == null || c === '.' || c === ' ' || c === '') return 0;
    let v = this._ids.get(c);
    if (v === undefined && typeof c === 'string' && c[0] === '#') v = this._ids.get(c.toLowerCase());
    if (v === undefined) throw new Error(`pixel-kit: unknown colour "${c}"`);
    return v;
  }
  /** Index (or name) -> colour name. */
  name(c: Colour): string { return this.names[this.id(c)]; }
  /** Colour -> [r, g, b]. */
  rgb(c: Colour | undefined): [number, number, number] { return this.rgbs[this.id(c)]; }
  /** Colour -> '#rrggbb'. */
  hex(c: Colour): string { return this.hexes[this.id(c)]; }
  /** Colour -> luminance 0..255. */
  lum(c: Colour): number { return this._lum[this.id(c)]; }
  /** Ramp name -> its indices, dark -> light. */
  ramp(name: string): number[] {
    const r = this.ramps[name];
    if (!r) throw new Error(`pixel-kit: unknown ramp "${name}"`);
    return r.slice();
  }
  /** Colour -> { ramp, step, length }. */
  rampOf(c: Colour): { ramp: string; step: number; length: number } { const i = this.id(c); return { ramp: this._rampOf[i], step: this._stepOf[i], length: this.ramps[this._rampOf[i]].length }; }
  /** Colour and ramp names -> a Set of indices (a ramp name adds the whole ramp). */
  ids(list: ColourSet | undefined): Set<number> {
    const s = new Set<number>();
    for (const c of list ? listOf(list) : []) {
      if (typeof c === 'string' && this.ramps[c] && this.ramps[c].length > 1) for (const i of this.ramps[c]) s.add(i);
      else s.add(this.id(c));
    }
    return s;
  }
  /** Walk `steps` ramp steps (+ lighter, - darker), crossing into the ramp's `light` / `shadow` colour at its ends. */
  step(c: Colour, steps: number): number {
    let i = this.id(c);
    const t = steps > 0 ? this._up : this._down;
    for (let k = Math.abs(steps | 0); k > 0 && i; k--) i = t[i];
    return i;
  }
  /** One (or `steps`) ramp steps lighter. */
  lighter(c: Colour, steps = 1): number { return this.step(c, steps); }
  /** One (or `steps`) ramp steps darker. */
  darker(c: Colour, steps = 1): number { return this.step(c, -steps); }

  _mapFrom(fn: (i: number) => number, overrides?: Record<string, Colour> | null, o?: MapFilter): ColourMap {
    const m = new Uint16Array(this.size + 1), skip = o && o.skip ? this.ids(o.skip) : null, only = o && o.only ? this.ids(o.only) : null;
    for (let i = 1; i <= this.size; i++) m[i] = (skip && skip.has(i)) || (only && !only.has(i)) ? i : fn(i);
    return overrides ? this.map(overrides, m) : m;
  }
  /**
   * Map of every colour to the colour `steps` ramp steps lighter. `overrides` ({ from: to }) hand-picks
   * hue shifts (a violet lit by a cool moon -> a lavender grey); opts.skip / opts.only name colours or ramps.
   */
  lightMap(steps = 1, overrides?: Record<string, Colour> | null, opts?: MapFilter): ColourMap { return this._mapFrom((i) => this.step(i, steps), overrides, opts); }
  /** Map of every colour to the colour `steps` ramp steps darker (see lightMap). */
  darkMap(steps = 1, overrides?: Record<string, Colour> | null, opts?: MapFilter): ColourMap { return this._mapFrom((i) => this.step(i, -steps), overrides, opts); }
  /**
   * Identity map with the given changes. Keys and values are colour names; a ramp name on both sides
   * maps the ramp step for step ({ cloth: 'moss' } recolours a sprite variant).
   */
  map(changes?: Record<string, Colour> | null, base?: ColourMap): ColourMap {
    const m = base ? base.slice() : Uint16Array.from({ length: this.size + 1 }, (_, i) => i);
    for (const [from, to] of Object.entries(changes || {})) {
      const rf = this.ramps[from], rt = this.ramps[String(to)];
      if (rf && rt && rf.length > 1 && rt.length > 1) rf.forEach((id, i) => { m[id] = rt[Math.min(rt.length - 1, Math.round(i * (rt.length - 1) / (rf.length - 1)))]; });
      else m[this.id(from)] = this.id(to);
    }
    return m;
  }
  /**
   * Map that pulls every colour toward `colour` (a name, hex or [r,g,b]) by `amount` 0..1 and snaps the
   * result back onto the palette: a warm bounce map (lift 1), an ambient shadow map (lift -1), or a
   * depth palette for a far layer (lift 0: toward the haze colour, contrast drops).
   * opts.lift: about that many ramp steps brighter (+) or darker (-); opts.ramps: only land on these ramps;
   * opts.own: land only in each colour's own ramp (and the colours its ends are linked to): use it, or
   * litMap(), for every key-light / bounce map, so lit stone stays stone; opts.skip / opts.only as in lightMap.
   * `colour` may be an object of per-ramp targets ({ stone: 'moon4', cloth: { colour: 'ember4', amount: 0.5 },
   * '*': 'ember3' }): each ramp is mixed toward its own target, so a warm map never turns stone into skin.
   */
  mixMap(colour: MixColour | MixTargets, amount = 0.4, opts: MixOpts = {}): ColourMap {
    if (isMixTargets(colour)) return this._mixPerRamp(colour, amount, opts);
    const t = typeof colour === 'string' && colour[0] !== '#' ? this.rgb(colour) : toRGB(colour);
    const lift = opts.lift || 0, cand = opts.ramps ? [...this.ids(opts.ramps)] : null, own = !!opts.own;
    return this._mapFrom((i) => {
      const c = this.rgbs[i], L0 = this._lum[i];
      let r = c[0] + (t[0] - c[0]) * amount, g = c[1] + (t[1] - c[1]) * amount, b = c[2] + (t[2] - c[2]) * amount;
      if (lift) {
        const nb = lift > 0 ? this._up[i] : this._down[i], gap = nb !== i ? Math.abs(this._lum[nb] - L0) : 16;
        const L = Math.max(1, L0 + lift * Math.max(6, gap)), k = L / Math.max(1, lumOf(r, g, b));
        r = Math.min(255, r * k); g = Math.min(255, g * k); b = Math.min(255, b * k);
      }
      let best = i, bd = Infinity;
      // own: only the colour's own ramp, plus the colours its ends are linked to (shadow / light)
      const oc = own ? this._ownCands(i) : null, cl = oc || cand;
      const n = cl ? cl.length : this.size;
      for (let q = 0; q < n; q++) {
        const j = cl ? cl[q] : q + 1;
        if (lift > 0 && this._lum[j] <= L0) continue;
        if (lift < 0 && this._lum[j] >= L0) continue;
        const d = dist2(r, g, b, this.rgbs[j]);
        if (d < bd) { bd = d; best = j; }
      }
      return best;
    }, null, opts);
  }
  _ownCands(i: number): number[] {
    const r = this.ramps[this._rampOf[i]], out = r.slice();
    const lo = this._down[r[0]], hi = this._up[r[r.length - 1]];
    if (lo !== r[0]) out.push(lo);
    if (hi !== r[r.length - 1]) out.push(hi);
    return out;
  }
  _mixPerRamp(targets: MixTargets, amount: number, opts: MixOpts): ColourMap {
    const m = Uint16Array.from({ length: this.size + 1 }, (_, i) => i), named = new Set(Object.keys(targets).filter((k) => k !== '*'));
    for (const k of named) if (!this.ramps[k]) throw new Error(`pixel-kit: mixMap target for unknown ramp "${k}"`);
    for (const [ramp, t0] of Object.entries(targets)) {
      const t: MixRampTarget = t0 && typeof t0 === 'object' && !Array.isArray(t0) ? t0 : { colour: t0 };
      if (t.colour == null) continue;                                  // { stone: null }: leave that ramp alone
      const { colour: tc, amount: ta, ...rest } = t;
      const sub = this.mixMap(tc, ta ?? amount, { ...opts, ...rest });
      for (let i = 1; i <= this.size; i++) {
        const rn = this._rampOf[i];
        if (ramp === '*' ? !named.has(rn) : rn === ramp) m[i] = sub[i];
      }
    }
    return m;
  }
  /**
   * The light map to use by default: every colour lifts about `lift` ramp steps (default 1) toward `colour`
   * and STAYS IN ITS OWN RAMP (or crosses only into the colour its ramp is linked to with `light` / `shadow`),
   * so a key-light rim never jumps stone into haze, moon or a ghost, nor a scarf into skin.
   * `colour` may be per ramp: { stone: 'moon4', cloth: { colour: 'ember4', amount: 0.5 }, '*': 'moon4' }
   * ('*' = every ramp not named; a ramp left out of the object, with no '*', is not changed).
   */
  litMap(colour: MixColour | MixTargets, amount = 0.3, opts: MixOpts = {}): ColourMap { return this.mixMap(colour, amount, { lift: 1, ...opts, own: opts.own ?? true }); }
  /**
   * Merge colour maps (any toMap spec): every later map overrides the earlier ones only where it changes a
   * colour. Build a warm map from per-material pieces: pal.mergeMaps(pal.litMap({ '*': 'ember3' }),
   * { stone3: 'stone4' }, pal.mixMap('ember4', 0.5, { lift: 1, only: ['cloth'] })).
   */
  mergeMaps(...maps: (MapSpec | null | undefined)[]): ColourMap {
    const m = Uint16Array.from({ length: this.size + 1 }, (_, i) => i);
    for (const spec of maps) { if (spec == null) continue; const s = this.toMap(spec); for (let i = 1; i <= this.size; i++) if (s[i] !== i) m[i] = s[i]; }
    return m;
  }
  /** Readable list of what a map changes ('stone3 -> stone4'), for checking light maps by eye. */
  describeMap(spec: MapSpec, only?: ColourSet): string[] {
    const m = this.toMap(spec), keep = only ? this.ids(only) : null, out: string[] = [];
    for (let i = 1; i <= this.size; i++) if (m[i] !== i && (!keep || keep.has(i))) out.push(`${this.names[i]} -> ${this.names[m[i]]}`);
    return out;
  }
  /** Anything that describes a map -> a ColourMap: a number of steps (+ lighter, - darker), { from: to }, a ColourMap, or fn(index) -> colour. */
  toMap(spec: MapSpec): ColourMap {
    if (spec instanceof Uint16Array) return spec;
    if (typeof spec === 'number') return spec >= 0 ? this.lightMap(spec) : this.darkMap(-spec);
    if (typeof spec === 'function') return this._mapFrom((i) => this.id(spec(i, this.names[i]) ?? i));
    return this.map(spec);
  }
  /** Nearest palette colour to an RGB value (hue-aware distance). */
  nearest(r: number, g: number, b: number): number {
    const key = (r << 16) | (g << 8) | b;
    let best = this._near.get(key);
    if (best !== undefined) return best;
    let bd = Infinity; best = 1;
    for (let i = 1; i <= this.size; i++) { const d = dist2(r, g, b, this.rgbs[i]); if (d < bd) { bd = d; best = i; } }
    if (this._near.size > 60000) this._near.clear();
    this._near.set(key, best);
    return best;
  }
  /** New empty PixelBuffer on this palette. opts: { ox, oy, wrapX }. */
  buffer(w: number, h: number, opts?: GridOpts): PixelBuffer { return new PixelBuffer(this, w, h, opts); }
  /** RGBA image -> PixelBuffer, every opaque pixel (alpha >= 128) snapped to its nearest palette colour. */
  fromImage(img: Image, opts?: GridOpts): PixelBuffer {
    const b = new PixelBuffer(this, img.width, img.height, opts), d = img.data;
    for (let i = 0, p = 0; i < b.d.length; i++, p += 4) if (d[p + 3] >= 128) b.d[i] = this.nearest(d[p], d[p + 1], d[p + 2]);
    return b;
  }
  /** A swatch sheet: one row per ramp, dark -> light, `cell` px per colour. For the art-direction page and for eyeballing ramps. */
  swatch(cell = 6): PixelBuffer {
    const names = Object.keys(this.ramps), cols = Math.max(...names.map((n) => this.ramps[n].length));
    const b = new PixelBuffer(this, cols * cell, names.length * cell);
    names.forEach((n, r) => this.ramps[n].forEach((id, c) => b.rect(c * cell, r * cell, cell, cell, id)));
    return b;
  }
}
/** Shorthand for new Palette(def, opts). */
export const createPalette = (def: PaletteDef, opts?: { shadow?: Colour; light?: Colour }): Palette => new Palette(def, opts);

/** A suggested ramp: its colours dark -> light and the share of the sampled pixels it holds. */
export type SuggestedRamp = { colors: string[]; share: number };

/**
 * Suggest colour ramps from a reference image (or a list of [r,g,b] samples). Hue peaks are found per
 * REGION (opts.regions = [cols, rows], default 3x3: each region votes equally, so a small moon or lamp gets
 * its own ramp), merged across regions, and every hue cluster splits into a muted and a vivid ramp when it
 * holds both; neutrals split into cool and warm. Each group is cut into `steps` luminance bands, dark -> light.
 * A starting point to edit by hand (merge ramps whose shadows drift across hues, name them by role).
 * @param opts maxRamps default 12
 * @returns Ramps by a hue name, biggest share first.
 */
export function suggestRamps(source: ImageLike | number[][], opts: { maxRamps?: number; steps?: number; minShare?: number; regions?: [number, number] } = {}): Record<string, SuggestedRamp> {
  const maxRamps = opts.maxRamps || 12, steps = opts.steps || 6, minShare = opts.minShare ?? 0.004;
  const [gx, gy] = Array.isArray(source) ? [1, 1] : opts.regions ?? [3, 3];
  const px: number[] = [], reg: number[] = [];
  if (Array.isArray(source)) for (const s of source) { px.push(s[0], s[1], s[2]); reg.push(0); }
  else {
    const d = source.data, W = source.width, H = source.height, n = W * H, stride = Math.max(1, Math.floor(n / 60000));
    for (let i = 0; i < n; i += stride) {
      if (d[i * 4 + 3] < 128) continue;
      const x = i % W, y = (i - x) / W;
      px.push(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
      reg.push(Math.min(gx - 1, Math.floor((x * gx) / W)) + gx * Math.min(gy - 1, Math.floor((y * gy) / H)));
    }
  }
  const N = px.length / 3, NR = gx * gy;
  if (!N) return {};
  const hue = new Float32Array(N), sat = new Float32Array(N), lum = new Float32Array(N), chroma = new Uint8Array(N);
  const bins = Array.from({ length: NR }, () => new Float64Array(36)), regN = new Float64Array(NR);
  for (let i = 0; i < N; i++) {
    const r = px[i * 3], g = px[i * 3 + 1], b = px[i * 3 + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b), c = mx - mn;
    let h = 0;
    if (c > 0) h = mx === r ? ((g - b) / c + 6) % 6 : mx === g ? (b - r) / c + 2 : (r - g) / c + 4;
    hue[i] = h * 60; sat[i] = mx ? c / mx : 0; lum[i] = lumOf(r, g, b);
    regN[reg[i]]++;
    if (sat[i] >= 0.12 && c >= 10) { chroma[i] = 1; bins[reg[i]][Math.floor(hue[i] / 10) % 36] += 1; }
  }
  // hue peaks per region (every region votes with the same weight, so a small moon or lamp is not swamped by a
  // big sky), merged across regions when they lie within 20 degrees
  const peaks: { h: number; w: number }[] = [];
  for (let k = 0; k < NR; k++) {
    const B = bins[k], sm = Array.from(B, (_, i) => B[(i + 35) % 36] * 0.5 + B[i] + B[(i + 1) % 36] * 0.5);
    for (let i = 0; i < 36; i++) {
      if (sm[i] > 0 && sm[i] >= sm[(i + 35) % 36] && sm[i] > sm[(i + 1) % 36] && sm[i] >= 0.006 * regN[k]) peaks.push({ h: i * 10 + 5, w: sm[i] / Math.max(1, regN[k]) });
    }
  }
  peaks.sort((a, b) => b.w - a.w);
  const centres: { h: number; w: number; top: number }[] = [];
  for (const p of peaks) {
    const near = centres.find((c) => Math.abs(((p.h - c.h + 540) % 360) - 180) < 20);
    if (near) { near.w += p.w; near.top = Math.max(near.top, p.w); } else centres.push({ ...p, top: p.w });
  }
  centres.sort((a, b) => b.w - a.w);
  const kept = centres.slice(0, Math.max(1, maxRamps - 2)), hc = kept.map((p) => p.h);
  const groups: number[][] = hc.map(() => []), cool: number[] = [], warm: number[] = [];
  for (let i = 0; i < N; i++) {
    if (!chroma[i] || !hc.length) { (px[i * 3 + 2] >= px[i * 3] ? cool : warm).push(i); continue; }
    let best = 0, bd = 1e9;
    hc.forEach((h, k) => { const d = Math.abs(((hue[i] - h + 540) % 360) - 180); if (d < bd) { bd = d; best = k; } });
    groups[best].push(i);
  }
  const HUES = ['red', 'orange', 'yellow', 'lime', 'green', 'teal', 'cyan', 'azure', 'blue', 'violet', 'magenta', 'rose'];
  const out: { name: string; colors: string[]; share: number }[] = [];
  const add = (name: string, idx: number[], local = 0) => {
    if (idx.length / N < minShare && local < 0.006) return;                // a hue that holds 0.6% of one region stays
    idx.sort((a, b) => lum[a] - lum[b]);
    const lo = lum[idx[Math.floor(idx.length * 0.03)]], hi = lum[idx[Math.min(idx.length - 1, Math.floor(idx.length * 0.97))]];
    const colors: string[] = [];
    for (let s = 0; s < steps; s++) {
      const a = lo + (hi - lo) * (s / steps), b = lo + (hi - lo) * ((s + 1) / steps);
      let r = 0, g = 0, bl = 0, n = 0;
      for (const i of idx) if (lum[i] >= a && (lum[i] < b || s === steps - 1) && lum[i] <= hi) { r += px[i * 3]; g += px[i * 3 + 1]; bl += px[i * 3 + 2]; n++; }
      if (n) { const hx = toHex(Math.round(r / n), Math.round(g / n), Math.round(bl / n)); if (colors[colors.length - 1] !== hx) colors.push(hx); }
    }
    if (colors.length) out.push({ name, colors, share: idx.length / N });
  };
  add('coolNeutral', cool);
  add('warmNeutral', warm);
  // each hue group splits into a muted and a vivid ramp when it holds both (stone and skin share a hue, not a ramp)
  hc.forEach((h, k) => {
    const name = HUES[Math.floor(((h + 15) % 360) / 30)], g = groups[k], loc = kept[k].top;
    const muted = g.filter((i) => sat[i] < 0.42), vivid = g.filter((i) => sat[i] >= 0.42);
    if (muted.length >= g.length * 0.2 && vivid.length >= g.length * 0.2) { add(name + 'Muted', muted, loc); add(name, vivid, loc); }
    else add(muted.length > vivid.length ? name + 'Muted' : name, g, loc);
  });
  out.sort((a, b) => b.share - a.share);
  const res: Record<string, SuggestedRamp> = {};
  for (const o of out.slice(0, maxRamps)) { let n = o.name, k = 2; while (res[n]) n = o.name + k++; res[n] = { colors: o.colors, share: +o.share.toFixed(4) }; }
  return res;
}

const srgbToLin = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const linToSrgb = (v: number) => { const c = Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)); return c < 0 ? 0 : c > 255 ? 255 : c; };
function toOklab([r, g, b]: RGB): [number, number, number] {
  const R = srgbToLin(r), G = srgbToLin(g), B = srgbToLin(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B), m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B), s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromOklab([L, a, b]: number[]): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [linToSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), linToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), linToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
}

/**
 * Grow a ramp from the art direction's anchors (dark -> light '#rrggbb'): every anchor stays exactly as it is, and
 * where two neighbours are more than `maxStep` luminance units apart (default 14: the recipe's 6-14), in-between
 * colours are interpolated in OKLab, so the hue path between anchors is the anchors' own. o.below / o.above: colours
 * that extend the ramp's ends (dark -> light; pick them toward the ambient hue below and the light's hue above), joined
 * to the anchors the same way; o.ins: { gapIndex: count } forces that many in-betweens into a gap (gap 0 lies between
 * the first two colours of below + anchors + above). For a palette whose anchors were sampled from a target, where
 * suggestRamps would find its own bands instead.
 * @returns the grown ramp, dark -> light
 */
export function growRamp(anchors: string[], o: { maxStep?: number; below?: string[]; above?: string[]; ins?: Record<number, number> } = {}): string[] {
  const all = [...(o.below ?? []), ...anchors, ...(o.above ?? [])], maxStep = o.maxStep ?? 14;
  if (!anchors.length) throw new Error('pixel-kit: growRamp needs at least one anchor');
  if (!(maxStep > 0)) throw new Error(`pixel-kit: growRamp maxStep must be above 0 (got ${maxStep})`);
  const rgb = all.map((h) => parseHex(h)), out = [toHex(...rgb[0])];
  for (let i = 1; i < rgb.length; i++) {
    const gap = Math.abs(lumOf(...rgb[i]) - lumOf(...rgb[i - 1])), forced = o.ins ? o.ins[i - 1] : undefined;
    const n = forced != null ? Math.max(0, forced | 0) : Math.max(0, Math.ceil(gap / maxStep) - 1);
    const A = toOklab(rgb[i - 1]), B = toOklab(rgb[i]);
    for (let k = 1; k <= n; k++) { const t = k / (n + 1), c = fromOklab(A.map((v, j) => v + (B[j] - v) * t)), hx = toHex(...c); if (hx !== out[out.length - 1]) out.push(hx); }
    const hx = toHex(...rgb[i]);
    if (hx !== out[out.length - 1]) out.push(hx);
  }
  return out;
}

// ========================================================================================= noise

/** Seeded random number generator (mulberry32): rng(seed)() -> [0, 1). Use it for all procedural art so it draws the same every time. */
export function rng(seed: number): Rnd {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Stable hash of integer coordinates -> [0, 1). Per-pixel or per-tile variation with no state. */
export function hash2(x: number, y: number, seed = 0): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const wrapI = (a: number, n: number) => ((a % n) + n) % n;
/** Smooth 1D value noise in [0, 1); x in lattice cells, repeating every `period` cells (seamless). */
export function noise1(x: number, period: number, seed = 0): number {
  const xi = Math.floor(x), f = x - xi, t = f * f * (3 - 2 * f);
  const a = hash2(wrapI(xi, period), 911, seed), b = hash2(wrapI(xi + 1, period), 911, seed);
  return a + (b - a) * t;
}
/** Smooth 2D value noise in [0, 1); repeats every `periodX` cells in x (and `periodY` in y when given). */
export function noise2(x: number, y: number, periodX: number, seed = 0, periodY = 0): number {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const tx = fx * fx * (3 - 2 * fx), ty = fy * fy * (3 - 2 * fy);
  const x0 = wrapI(xi, periodX), x1 = wrapI(xi + 1, periodX);
  const y0 = periodY ? wrapI(yi, periodY) : yi, y1 = periodY ? wrapI(yi + 1, periodY) : yi + 1;
  const a = hash2(x0, y0, seed), b = hash2(x1, y0, seed), c = hash2(x0, y1, seed), d = hash2(x1, y1, seed);
  return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
}
/** Fractal 1D noise in [0, 1) over x in pixels, seamless over `width` px; `cell` = size in px of the biggest lumps. */
export function fbm1(x: number, width: number, cell = 64, seed = 0, octaves = 3): number {
  let sum = 0, amp = 1, norm = 0, c = cell;
  for (let o = 0; o < octaves && c >= 1; o++) {
    const per = Math.max(1, Math.round(width / c));
    sum += noise1((x * per) / width, per, seed + o * 101) * amp; norm += amp; amp *= 0.5; c /= 2;
  }
  return sum / norm;
}
/** Fractal 2D noise in [0, 1) over pixels, seamless over `width` px in x. */
export function fbm2(x: number, y: number, width: number, cell = 64, seed = 0, octaves = 3): number {
  let sum = 0, amp = 1, norm = 0, c = cell;
  for (let o = 0; o < octaves && c >= 1; o++) {
    const per = Math.max(1, Math.round(width / c));
    sum += noise2((x * per) / width, y / c, per, seed + o * 101) * amp; norm += amp; amp *= 0.5; c /= 2;
  }
  return sum / norm;
}

// ======================================================================================== dither

/** 4x4 ordered (Bayer) matrix, values 0..15. */
export const BAYER4: number[] = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
/** Is pixel (x, y) "on" at dither level 0..16 (level/16 of the pixels)? 4 = a 25% grid, 8 = a checker, 12 = 75%, 16 = solid. */
export const dither = (x: number, y: number, level: number): boolean => BAYER4[((y & 3) << 2) | (x & 3)] < level;
/** Snap a dither level (0..16) to the clean ordered patterns 0 / 4 / 8 / 12 / 16 (no 1-3/16 lone-dot fringes). */
export const cleanLevel = (l: number): number => { const q = Math.round(l / 4) * 4; return q < 0 ? 0 : q > 16 ? 16 : q; };

/**
 * How much of the soft air and light is ordered dither. Helpers read the current style for their defaults (an
 * explicit option always wins).
 * - dither: false makes every soft transition a hard step (no patterns at all).
 * - glowMin: thinnest glow band level kept (4 keeps the 25% grid, 8 starts at the checker).
 * - glowMode / poolMode: default glow() / lightPool() mode; poolMin: thinnest lightPool band level.
 * - shadowReach: px a castShadow() reaches; vrampBlend: vramp() blend rows as a share of each band (0 = hard bands).
 * - vignetteSeam: px of ordered seam on each vignette zone edge.
 * - glowBanded: true makes glow() snap levels to 4/8/12/16 bands and drop the thin fringe (glowLevel); false is
 *   UNBANDED, level = round(core * (1 - d)^falloff) with every level 1..core kept (glowLevelSmooth).
 * - vignetteMode: 'step' steps each pixel down its ramp and may cross into the shadow link (ink); 'guard' never inks,
 *   and never goes further than the lowest same-ramp step around it, so patterns survive.
 * - shadowProfile: castShadow() falloff: 'linear' quarter steps, or the classic 2 steps to ds 3, round((12 - ds) * 1.7)/16
 *   between 1 and 2 steps to ds 6, then 1 step dithered to ds 11.
 * - target: share of the frame's pixels in an ordered pattern (ditherStats().share) this style speaks of.
 * - targetGate: how ditherStats().verdict reads `target`: band, both ends are the aim (heavy: the Moody Dithered Pixel
 *   band); cap, only the upper end; info, no share to reach.
 * - speckle: the speckle share a finished frame in this style usually shows: INFORMATION, never a gate.
 */
/** How a dither style's `target` is read: both ends the aim (band), only the upper end (cap), or no share to reach (info). */
export type TargetGate = 'band' | 'cap' | 'info';
export type DitherStyle = {
  name: string;
  dither: boolean;
  glowMin: number;
  glowMode: 'dither' | 'flat';
  poolMode: 'dither' | 'flat';
  poolMin: number;
  shadowReach: number;
  vrampBlend: number;
  vignetteSeam: number;
  glowBanded: boolean;
  vignetteMode: 'step' | 'guard';
  shadowProfile: 'linear' | 'classic';
  target: [number, number];
  targetGate: TargetGate;
  speckle: [number, number];
};
/** The built-in dither style names. */
export type DitherStyleName = 'none' | 'light' | 'heavy';
export const DITHER_STYLES: Record<DitherStyleName, DitherStyle> = {
  none: { name: 'none', dither: false, glowMin: 4, glowMode: 'flat', glowBanded: true, poolMode: 'flat', poolMin: 4, shadowReach: 6, shadowProfile: 'linear', vrampBlend: 0, vignetteSeam: 0, vignetteMode: 'step', target: [0, 0.02], targetGate: 'cap', speckle: [0, 0.01] },
  light: { name: 'light', dither: true, glowMin: 8, glowMode: 'dither', glowBanded: true, poolMode: 'dither', poolMin: 8, shadowReach: 8, shadowProfile: 'linear', vrampBlend: 0.5, vignetteSeam: 2, vignetteMode: 'step', target: [0, 0.06], targetGate: 'info', speckle: [0, 0.02] },
  heavy: { name: 'heavy', dither: true, glowMin: 4, glowMode: 'dither', glowBanded: false, poolMode: 'dither', poolMin: 4, shadowReach: 11, shadowProfile: 'classic', vrampBlend: 0.8, vignetteSeam: 3, vignetteMode: 'guard', target: [0.09, 0.17], targetGate: 'band', speckle: [0.02, 0.04] },
};
/** The built-in style of that name, or undefined. */
function styleNamed(n: string | undefined): DitherStyle | undefined {
  return n === 'none' || n === 'light' || n === 'heavy' ? DITHER_STYLES[n] : undefined;
}
/**
 * The style a kit starts in, as pixel-kit-style.mts gives it: the game's atlas style (`id`, `name`), its dither default
 * (`dither`; null: none recorded) and how the dither share is read for that style (`gate`).
 */
export type KitStyle = { id: string | null; name: string | null; dither: DitherStyleName | null; gate: TargetGate };
/** The built-in style the kit started in (null: none recorded). */
const START: DitherStyle | null = KIT_STYLE.dither === null ? null : DITHER_STYLES[KIT_STYLE.dither];
let STYLE: DitherStyle | null = START;
// The text names no product: it is thrown by helpers a browser game keeps, so a bundler ships it, and ship-check
// refuses the tool's name in a build.
const NO_STYLE = "pixel-kit: no dither style is set, and this helper follows it. Record the game's style and add the kit again (the CLI's styles use <id>, then pixel add: it writes the style into pixel-kit-style.mts beside the kit). Or call K.setDitherStyle('heavy' | 'light' | 'none') once before drawing";
/** The dither style in force; throws when none is set (nothing falls back to heavy). */
function inStyle(): DitherStyle {
  if (STYLE === null) throw new Error(NO_STYLE);
  return STYLE;
}
/**
 * How a style's target is read. While the kit is in the style it started in: the game's style's own gate. The built-in
 * heavy named in a game whose style holds no band: information (heavy's band is the Moody Dithered Pixel style's alone;
 * a kit with no recorded style keeps it, as a bare heavy always meant). Anything else: the style's own targetGate.
 */
function gateOf(st: DitherStyle): TargetGate {
  if (st === START) return KIT_STYLE.gate;
  if (st === DITHER_STYLES.heavy && KIT_STYLE.id !== null && KIT_STYLE.gate !== 'band') return 'info';
  return st.targetGate;
}
const NOTED = new Set<string>();
/**
 * One console line, once per helper and run, when a helper that draws the heavy look runs in the built-in light or
 * none style (no style, heavy and a custom style are silent). The helper draws what it draws.
 */
function heavyOnly(helper: string, draws: string, own: string): void {
  const st = STYLE;
  if (st === null || (st !== DITHER_STYLES.light && st !== DITHER_STYLES.none) || NOTED.has(helper)) return;
  NOTED.add(helper);
  const game = KIT_STYLE.id !== null && KIT_STYLE.dither === st.name ? ` (the game's style, ${KIT_STYLE.name ?? KIT_STYLE.id})` : '';
  console.warn(`pixel-kit: ${helper} draws the heavy dither look (${draws}) and the dither style is ${st.name}${game}. That style's own: ${own}. A direction that wants it says so once: K.setDitherStyle({ base: '${st.name}', name: '<what departs>' })`);
}
/**
 * The kit starts in the style pixel-kit-style.mts names (the game's own, written by `pixelriver pixel add`): call this
 * only for a departure. 'none' | 'light' | 'heavy', or an object that overrides fields of the style in force (or of the
 * built-in style its `base` names). glow, lightPool, castShadow, distanceFade, mistBands, vramp, ditherField, fogFade,
 * vignette and terrain follow it. Returns the style now in force.
 */
export function setDitherStyle(s: string | (Partial<DitherStyle> & { base?: string })): DitherStyle {
  if (typeof s === 'string') {
    const st = styleNamed(s);
    if (!st) throw new Error(`pixel-kit: unknown dither style "${s}" (none | light | heavy)`);
    STYLE = st;
    return st;
  }
  let base: DitherStyle | null = STYLE;
  if (s.base !== undefined) {
    const named = styleNamed(s.base);
    if (!named) throw new Error(`pixel-kit: unknown dither style base "${s.base}" (none | light | heavy)`);
    base = named;
  }
  if (base === null) throw new Error("pixel-kit: setDitherStyle({...}) overrides the style in force and none is set: give base: 'heavy' | 'light' | 'none'");
  const next: DitherStyle = { ...base, targetGate: gateOf(base), ...s, name: s.name || 'custom' };
  STYLE = next;
  return next;
}
/** The dither style in force (see setDitherStyle); throws when none is set. */
export function ditherStyle(): DitherStyle { return inStyle(); }

// ========================================================================================= grids

type Cells = Uint8Array | Uint16Array;
/** What over() reads from another buffer or mask. */
export type GridCells = { w: number; h: number; ox: number; oy: number; d: Cells };

function isInkFn<V>(c: V | InkFn<V>): c is InkFn<V> { return typeof c === 'function'; }

/** Shared drawing surface of PixelBuffer and Mask: integer cells, optional anchor (ox, oy), optional wrap in x. */
abstract class Grid<D extends Cells, G extends Grid<D, G, V>, V> {
  w: number;
  h: number;
  /** Anchor: local (0, 0) is buffer cell (ox, oy). */
  ox: number;
  oy: number;
  /** x wraps around (a seamless layer); y always clips. */
  wrapX: boolean;
  /** The cells, row by row (0 = empty). */
  d: D;
  constructor(w: number, h: number, Arr: new (n: number) => D, o: GridOpts = {}) {
    this.w = w | 0; this.h = h | 0;
    if (this.w < 1 || this.h < 1) throw new Error(`pixel-kit: bad buffer size ${w}x${h}`);
    this.ox = (o.ox ?? 0) | 0; this.oy = (o.oy ?? 0) | 0;
    this.wrapX = !!o.wrapX;
    this.d = new Arr(this.w * this.h);
  }
  /** A new empty grid of the same kind (and palette) with this size and anchor. */
  abstract _like(w: number, h: number, ox: number, oy: number): G;
  /** A value -> the number stored in a cell. */
  abstract _val(c: V): number;
  _res(c: V | InkFn<V>): number | InkFn<V> { return isInkFn(c) ? c : this._val(c); }
  /** Local (x, y) -> index into .d, or -1 outside. */
  index(x: number, y: number): number {
    x = Math.round(x) + this.ox; y = Math.round(y) + this.oy;
    if (y < 0 || y >= this.h) return -1;
    if (this.wrapX) { x %= this.w; if (x < 0) x += this.w; } else if (x < 0 || x >= this.w) return -1;
    return y * this.w + x;
  }
  _put(x: number, y: number, v: number | InkFn<V>, a?: number, b?: number): void {
    const i = this.index(x, y);
    if (i < 0) return;
    if (typeof v === 'function') { const r = v(Math.round(x), Math.round(y), a, b); if (r !== undefined) this.d[i] = this._val(r); } else this.d[i] = v;
  }
  /** Value at local (x, y); 0 = empty (and outside the buffer). */
  get(x: number, y: number): number { const i = this.index(x, y); return i < 0 ? 0 : this.d[i]; }
  /** Set one cell. */
  set(x: number, y: number, c: V | InkFn<V>): this { this._put(x, y, this._res(c)); return this; }
  /** Empty one cell. */
  clear(x: number, y: number): this { const i = this.index(x, y); if (i >= 0) this.d[i] = 0; return this; }
  /** Fill every cell. */
  fill(c: V | InkFn<V>): this { const v = this._res(c); if (typeof v === 'function') { this.rect(-this.ox, -this.oy, this.w, this.h, v); } else this.d.fill(v); return this; }
  /** Filled rectangle, top-left (x, y). */
  rect(x: number, y: number, w: number, h: number, c: V | InkFn<V>): this {
    const v = this._res(c); x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
    if (this.wrapX && w > this.w) w = this.w;
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) this._put(xx, yy, v);
    return this;
  }
  /** Horizontal run x0..x1 (inclusive) on row y. */
  hline(x0: number, x1: number, y: number, c: V | InkFn<V>): this {
    const v = this._res(c); x0 = Math.round(x0); x1 = Math.round(x1);
    if (x1 < x0) { const t = x0; x0 = x1; x1 = t; }
    if (this.wrapX && x1 - x0 >= this.w) x1 = x0 + this.w - 1;
    for (let x = x0; x <= x1; x++) this._put(x, y, v);
    return this;
  }
  /** Vertical run y0..y1 (inclusive) on column x. */
  vline(x: number, y0: number, y1: number, c: V | InkFn<V>): this {
    const v = this._res(c); y0 = Math.round(y0); y1 = Math.round(y1);
    if (y1 < y0) { const t = y0; y0 = y1; y1 = t; }
    y0 = Math.max(y0, -this.oy); y1 = Math.min(y1, this.h - 1 - this.oy);
    for (let y = y0; y <= y1; y++) this._put(x, y, v);
    return this;
  }
  /** 1px line (Bresenham), both ends included. */
  line(x0: number, y0: number, x1: number, y1: number, c: V | InkFn<V>): this {
    const v = this._res(c);
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (let g = dx - dy + 2; g > 0; g--) {
      this._put(x0, y0, v);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
    return this;
  }
  /** Filled disc; r may be fractional (1 = a plus, 1.5 = 3x3, 2 = a 5px round dot). */
  disc(cx: number, cy: number, r: number, c: V | InkFn<V>): this {
    const v = this._res(c); cx = Math.round(cx); cy = Math.round(cy);
    const rr = r * r + r * 0.8, ri = Math.floor(Math.sqrt(rr));
    for (let dy = -ri; dy <= ri; dy++) {
      const hw = Math.floor(Math.sqrt(rr - dy * dy));
      for (let x = cx - hw; x <= cx + hw; x++) this._put(x, cy + dy, v);
    }
    return this;
  }
  /** Filled ellipse around (cx, cy), which may sit on a half pixel. An ink function also gets (u, v): the pixel's position in the ellipse, -1..1. */
  ellipse(cx: number, cy: number, rx: number, ry: number, c: V | InkFn<V>): this {
    const v = this._res(c);
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const u = (x - cx) / (rx + 0.35), w = (y - cy) / (ry + 0.35);
        if (u * u + w * w <= 1) this._put(x, y, v, u, w);
      }
    }
    return this;
  }
  /** Filled polygon (scanline over pixel centres). pts = [[x, y], ...]. */
  poly(pts: number[][], c: V | InkFn<V>): this {
    const v = this._res(c);
    let y0 = Infinity, y1 = -Infinity;
    for (const q of pts) { if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; }
    for (let y = Math.floor(y0); y <= Math.ceil(y1); y++) {
      const yc = y + 0.5, xs: number[] = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        if ((a[1] <= yc && b[1] > yc) || (b[1] <= yc && a[1] > yc)) xs.push(a[0] + ((yc - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
      xs.sort((m, n) => m - n);
      for (let k = 0; k + 1 < xs.length; k += 2) for (let x = Math.ceil(xs[k] - 0.5); x <= Math.floor(xs[k + 1] - 0.5); x++) this._put(x, y, v);
    }
    return this;
  }
  /** Ordered-dither fill of a rectangle: `c` on level/16 of its pixels (level 0..16). (ox, oy) shift the pattern. */
  dither(x: number, y: number, w: number, h: number, c: V | InkFn<V>, level: number, ox = 0, oy = 0): this {
    if (level <= 0) return this;
    const v = this._res(c); x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
    if (this.wrapX && w > this.w) w = this.w;
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) if (dither(xx + ox, yy + oy, level)) this._put(xx, yy, v);
    return this;
  }
  /** Call fn(x, y, value, index) for every non-empty cell (local coordinates). */
  each(fn: (x: number, y: number, value: number, index: number) => void): this {
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) { const i = y * this.w + x; if (this.d[i]) fn(x - this.ox, y - this.oy, this.d[i], i); }
    return this;
  }
  /** Copy. */
  clone(): G { const b = this._like(this.w, this.h, this.ox, this.oy); b.d.set(this.d); return b; }
  /** Mirrored copy. The mirror line is the pixel boundary at local x = 0, so a sprite anchored between its feet turns in place. */
  flipX(): G {
    const b = this._like(this.w, this.h, this.w - this.ox, this.oy), w = this.w;
    for (let y = 0; y < this.h; y++) for (let x = 0; x < w; x++) b.d[y * w + (w - 1 - x)] = this.d[y * w + x];
    return b;
  }
  /** Bounding box of the non-empty cells in buffer cells ({ x, y, w, h }), or null when empty. */
  bounds(): Rect | null {
    let x0 = this.w, y0 = this.h, x1 = -1, y1 = -1;
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) if (this.d[y * this.w + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }
  /** Copy cropped to the non-empty cells (anchor kept on the same art pixel). An empty buffer gives a 1x1 copy. */
  trim(): G {
    const r = this.bounds() || { x: 0, y: 0, w: 1, h: 1 };
    const b = this._like(r.w, r.h, this.ox - r.x, this.oy - r.y);
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) b.d[y * r.w + x] = this.d[(y + r.y) * this.w + x + r.x];
    return b;
  }
  /** Copy with n empty cells added on every side (room for an outline). */
  pad(n = 1): G {
    const b = this._like(this.w + 2 * n, this.h + 2 * n, this.ox + n, this.oy + n);
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) b.d[(y + n) * b.w + x + n] = this.d[y * this.w + x];
    return b;
  }
  /**
   * Draw the non-empty cells of `src` on top, its anchor at local (dx, dy).
   * opts.flipX mirrors it (see flipX); opts.under draws only where this buffer is empty (behind what is there).
   */
  over(src: GridCells, dx = 0, dy = 0, opts: { flipX?: boolean; under?: boolean } = {}): this {
    if (!dx && !dy && !opts.flipX && src.w === this.w && src.h === this.h && src.ox === this.ox && src.oy === this.oy) {
      const a = this.d, b = src.d;
      if (opts.under) { for (let i = 0; i < a.length; i++) if (!a[i] && b[i]) a[i] = b[i]; } else for (let i = 0; i < a.length; i++) if (b[i]) a[i] = b[i];
      return this;
    }
    for (let y = 0; y < src.h; y++) for (let x = 0; x < src.w; x++) {
      const v = src.d[y * src.w + x];
      if (!v) continue;
      const lx = (opts.flipX ? src.ox - 1 - x : x - src.ox) + dx, i = this.index(lx, y - src.oy + dy);
      if (i >= 0 && !(opts.under && this.d[i])) this.d[i] = v;
    }
    return this;
  }
  /** Draw `src` behind what is already here (only into empty cells). */
  under(src: GridCells, dx = 0, dy = 0): this { return this.over(src, dx, dy, { under: true }); }
}

/** A mask cell value: a material id (0 = empty), or true (1) / false (0). */
export type MaskValue = number | boolean;

/**
 * A mask: small integers per cell (0 = empty, 1.. = material ids). Build silhouettes on masks with the
 * shape calls (draw with 0 to carve), then colour them with paint().
 */
export class Mask extends Grid<Uint8Array, Mask, MaskValue> {
  constructor(w: number, h: number, opts?: GridOpts) { super(w, h, Uint8Array, opts); }
  override _like(w: number, h: number, ox: number, oy: number): Mask { return new Mask(w, h, { ox, oy, wrapX: this.wrapX }); }
  override _val(c: MaskValue): number { return c === true ? 1 : c === false ? 0 : c | 0; }
  /** Mask of a buffer's non-empty cells (value 1), or of the cells whose colour name passes `pred`. */
  static from(buf: PixelBuffer | Mask, pred?: (v: string | number) => boolean): Mask {
    const m = new Mask(buf.w, buf.h, { ox: buf.ox, oy: buf.oy, wrapX: buf.wrapX });
    for (let i = 0; i < m.d.length; i++) if (buf.d[i] && (!pred || pred(buf instanceof PixelBuffer ? buf.pal.names[buf.d[i]] : buf.d[i]))) m.d[i] = 1;
    return m;
  }
}

/** Key-light rim options (PixelBuffer.rim, finish). */
export type RimOpts = {
  /** 'top-left' (default), 'top', 'top-right', 'left', 'right', ... or explicit [[dx, dy], ...]. */
  from?: string | number[][];
  /** A lightMap / { from: to } / steps (default 1 step lighter). */
  map?: MapSpec;
  steps?: number;
  /** Colours or ramps that never take a rim (glowing pixels). */
  skip?: ColourSet;
  filter?: (x: number, y: number, name: string) => boolean;
};
/**
 * An outline picker: the touched colours (indices), the outline cell (local) and the offsets [dx, dy] from the cell to
 * each touched pixel (same order) -> its colour, null / undefined for the default, or '.' / 0 to leave the cell empty.
 */
export type OutlinePick = (neighbours: number[], x: number, y: number, dirs: number[][]) => Colour | undefined;

/** A palette-indexed pixel buffer: every cell is empty (0) or a palette colour. All drawing takes colour names. */
export class PixelBuffer extends Grid<Uint16Array, PixelBuffer, Colour> {
  pal: Palette;
  /**
   * @param opts Anchor (local (0,0) = cell (ox, oy); e.g. bottom-centre for a character) and wrap-x (a seamless
   *   layer; make the width a multiple of 4 so dither wraps cleanly).
   */
  constructor(pal: Palette, w: number, h: number, opts?: GridOpts) { super(w, h, Uint16Array, opts); this.pal = pal; }
  override _like(w: number, h: number, ox: number, oy: number): PixelBuffer { return new PixelBuffer(this.pal, w, h, { ox, oy, wrapX: this.wrapX }); }
  override _val(c: Colour): number { return this.pal.id(c); }
  /** Colour name at local (x, y), or null when empty. */
  at(x: number, y: number): string | null { const v = this.get(x, y); return v ? this.pal.names[v] : null; }
  /** Recolour a cell only if it is already opaque. */
  setIf(x: number, y: number, c: Colour): this { const i = this.index(x, y); if (i >= 0 && this.d[i]) this.d[i] = this.pal.id(c); return this; }
  /** Colour a cell only if it is empty. */
  setEmpty(x: number, y: number, c: Colour): this { const i = this.index(x, y); if (i >= 0 && !this.d[i]) this.d[i] = this.pal.id(c); return this; }
  /**
   * Stamp a string grid: one character per pixel, `map` gives each character its colour; '.' and ' ' are empty.
   * (x, y) = local position of the grid's top-left. opts.flip (or opts true) mirrors the grid.
   */
  stamp(rows: string[], map: Record<string, Colour>, x = 0, y = 0, opts: boolean | { flip?: boolean } = {}): this {
    const flip = opts === true || (typeof opts === 'object' && opts.flip);
    let gw = 0;
    for (const r of rows) if (r.length > gw) gw = r.length;
    const ids: Record<string, number | undefined> = {};
    for (let ry = 0; ry < rows.length; ry++) {
      const row = rows[ry];
      for (let rx = 0; rx < row.length; rx++) {
        const ch = row[rx];
        if (ch === '.' || ch === ' ') continue;
        let id = ids[ch];
        if (id === undefined) {
          if (!(ch in map)) throw new Error(`pixel-kit: stamp has no colour for "${ch}" (row ${ry}: ${row})`);
          id = ids[ch] = this.pal.id(map[ch]);
        }
        const i = this.index(x + (flip ? gw - 1 - rx : rx), y + ry);
        if (i >= 0) this.d[i] = id;
      }
    }
    return this;
  }
  /**
   * Remap colours through a map (see Palette.toMap: steps, { from: to } or a ColourMap). With a region
   * ({ x, y, w, h }, local) only that rectangle changes; region.level (0..16) remaps a dithered share of it.
   */
  recolor(map: MapSpec, region?: Partial<Rect> & { level?: number }): this {
    const m = this.pal.toMap(map);
    if (!region) { for (let i = 0; i < this.d.length; i++) if (this.d[i]) this.d[i] = m[this.d[i]]; return this; }
    const { x = -this.ox, y = -this.oy, w = this.w, h = this.h, level = 16 } = region;
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) {
      const i = this.index(xx, yy);
      if (i >= 0 && this.d[i] && (level >= 16 || dither(xx, yy, level))) this.d[i] = m[this.d[i]];
    }
    return this;
  }
  /** Recolour each opaque pixel with fn(x, y, name) -> colour (undefined keeps it). */
  shade(fn: (x: number, y: number, name: string) => Colour | undefined): this { return this.each((x, y, v, i) => { const r = fn(x, y, this.pal.names[v]); if (r !== undefined) this.d[i] = this.pal.id(r); }); }
  /** Empty mask with this buffer's size, anchor and wrap. */
  mask(): Mask { return new Mask(this.w, this.h, { ox: this.ox, oy: this.oy, wrapX: this.wrapX }); }

  _emptyAt(src: Uint16Array, x: number, y: number): boolean {
    if (y < 0 || y >= this.h) return true;
    if (this.wrapX) x = wrapI(x, this.w); else if (x < 0 || x >= this.w) return true;
    return !src[y * this.w + x];
  }
  /** Key-light rim: every opaque pixel with an empty neighbour on the light's side takes map[colour]. */
  rim(o: RimOpts = {}): this {
    const map = this.pal.toMap(o.map ?? o.steps ?? 1), dirs = lightDirs(o.from ?? 'top-left');
    const skip = o.skip ? this.pal.ids(o.skip) : null, src = this.d.slice(), w = this.w;
    for (let y = 0; y < this.h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, c = src[i];
      if (!c || map[c] === c || (skip && skip.has(c))) continue;
      if (o.filter && !o.filter(x - this.ox, y - this.oy, this.pal.names[c])) continue;
      for (const [dx, dy] of dirs) if (this._emptyAt(src, x + dx, y + dy)) { this.d[i] = map[c]; break; }
    }
    return this;
  }
  /**
   * Warm point-light bounce: opaque pixels within r of the light at local (lx, ly) that face it across an
   * empty neighbour (or sit right beside it) take map[colour] (build the map with Palette.mixMap or by hand).
   * o.depth (default 1): px in from that empty neighbour the band reaches (2: a held lantern lights a 2 px band).
   */
  bounce(lx: number, ly: number, r: number, map: MapSpec, o: { skip?: ColourSet; depth?: number } = {}): this {
    const m = this.pal.toMap(map), skip = o.skip ? this.pal.ids(o.skip) : null, src = this.d.slice(), w = this.w, depth = Math.max(1, (o.depth ?? 1) | 0);
    const cx = lx + this.ox, cy = ly + this.oy;
    for (let y = 0; y < this.h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, c = src[i];
      if (!c || m[c] === c || (skip && skip.has(c))) continue;
      const dx = cx - (x + 0.5), dy = cy - (y + 0.5), dd = dx * dx + dy * dy;
      if (dd > r * r) continue;
      const sx = Math.sign(Math.round(dx)), sy = Math.sign(Math.round(dy));
      let lit = dd <= 5;
      for (let k = 1; k <= depth && !lit; k++) lit = (!!sx && this._emptyAt(src, x + sx * k, y)) || (!!sy && this._emptyAt(src, x, y + sy * k));
      if (lit) this.d[i] = m[c];
    }
    return this;
  }
  /**
   * 1px outline in the empty cells around the art. opts.diagonal also fills corners (a heavier line);
   * opts.pick(neighbourIndices, x, y) may return another colour for a cell (see warmEdge, selfOutline).
   * The art needs a free cell around it: pad() first, or use finish(), which pads when needed.
   */
  outline(c: Colour, opts: { diagonal?: boolean; pick?: OutlinePick | null } = {}): this {
    const col = this.pal.id(c), src = this.d.slice(), w = this.w, h = this.h, pick = opts.pick;
    const N = opts.diagonal ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]] : [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (src[i]) continue;
      let hit: number[] | null = null, dirs: number[][] | null = null;
      for (const [dx, dy] of N) {
        let xx = x + dx; const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        if (this.wrapX) xx = wrapI(xx, w); else if (xx < 0 || xx >= w) continue;
        const s = src[yy * w + xx];
        if (s) { (hit = hit || []).push(s); (dirs = dirs || []).push([dx, dy]); }
      }
      if (hit) { const p = pick ? pick(hit, x - this.ox, y - this.oy, dirs || []) : null; this.d[i] = p != null ? this.pal.id(p) : col; }
    }
    return this;
  }
  /** RGBA image of the buffer; alpha is 255 for a colour and 0 for empty (1-bit alpha). */
  toRGBA(): Image { return toRGBA(this); }
}

function lightDirs(from: string | number[][]): number[][] {
  if (Array.isArray(from)) return from;
  const d: number[][] = [], s = String(from);
  if (s.includes('top')) d.push([0, -1]);
  if (s.includes('bottom')) d.push([0, 1]);
  if (s.includes('left')) d.push([-1, 0]);
  if (s.includes('right')) d.push([1, 0]);
  if (!d.length) throw new Error(`pixel-kit: unknown light direction "${from}"`);
  return d;
}

// ========================================================================================= paint

/** How paint() colours one mask material (light from the upper left by default). */
export type PaintSpec = {
  /** Fill colour. */
  body: Colour;
  /** Top edge (nothing above): the lit rim. */
  rim?: Colour;
  /** Edge facing the light (nothing on the light's side). */
  rimSide?: Colour;
  /** rimSide only on rows above this local y (lower down the edge is in shade or fog). */
  rimSideTo?: number;
  /** Edge away from the light. */
  shade?: Colour;
  /** Underside (nothing below). */
  under?: Colour;
  /** Second row under the top edge, on a 50% dither: a soft lit band. */
  rim2?: Colour;
  /** Texture over the body (courses, cracks, fissures); 0 / undefined keeps the body. */
  tex?: (x: number, y: number, depth: number) => Colour | undefined;
  /** Interior colours by depth under the top surface (grass -> soil -> dark core); use it so big masses sink to dark. */
  core?: Colour[];
  /** Depth in px where core[0] starts (default 2). */
  coreStart?: number;
  /** Rows per core colour (default 6); the last 3 rows of each band dither into the next. */
  coreStep?: number;
  /** Side the key light comes from (default 'left'). */
  light?: 'left' | 'right';
  /**
   * What else counts as open air for this material's edges (rim, rimSide, shade, under): other material ids of the
   * same mask (houses painted in front of a hill: { 2: { ..., against: [1] } } rims the houses' tops where they meet
   * the hill), and/or a Mask of the same size whose non-empty cells count as open.
   */
  against?: number | Mask | (number | Mask)[];
};
/** PaintSpecs by mask value ({ 1: hill, 2: houses }). */
export type PaintSpecs = { [material: number]: PaintSpec; body?: undefined };

type PaintPrep = {
  body: number; rim: number; rimSide: number; shade: number; under: number; rim2: number;
  tex: PaintSpec['tex']; core: number[] | null; coreStart: number; coreStep: number; rimSideTo: number; lx: number;
  ids: Set<number> | null; ms: Mask[] | null;
};

/**
 * Colour a mask into a buffer of the same size by edge, depth and light rules: body, lit top rim, lit side,
 * shaded side, underside, texture and a depth core. `spec` is one PaintSpec, or { maskValue: PaintSpec }.
 * Outside the mask counts as empty, except below the bottom row (ground runs on).
 */
export function paint(buf: PixelBuffer, mask: Mask, spec: PaintSpec | PaintSpecs): PixelBuffer {
  if (buf.w !== mask.w || buf.h !== mask.h) throw new Error('pixel-kit: paint needs a buffer and a mask of the same size');
  const w = mask.w, h = mask.h, md = mask.d, pal = buf.pal, cache = new Map<PaintSpec, PaintPrep>();
  const prep = (o: PaintSpec): PaintPrep => {
    let p = cache.get(o);
    if (!p) {
      const id = (c: Colour | undefined) => (c == null ? 0 : pal.id(c));
      const ag = o.against != null ? listOf(o.against) : [], ids = new Set(ag.filter((a) => typeof a === 'number')), ms = ag.filter((a): a is Mask => a instanceof Grid);
      for (const am of ms) if (am.w !== w || am.h !== h) throw new Error('pixel-kit: paint "against" mask must match the mask size');
      p = { body: id(o.body), rim: id(o.rim), rimSide: id(o.rimSide), shade: id(o.shade), under: id(o.under), rim2: id(o.rim2), tex: o.tex, core: o.core ? o.core.map(id) : null, coreStart: o.coreStart ?? 2, coreStep: o.coreStep || 6, rimSideTo: o.rimSideTo ?? Infinity, lx: o.light === 'right' ? 1 : -1, ids: ids.size ? ids : null, ms: ms.length ? ms : null };
      cache.set(o, p);
    }
    return p;
  };
  const single = spec.body !== undefined ? spec : null;
  const at = (x: number, y: number) => {
    if (y < 0) return 0;
    if (y >= h) return 1;
    if (mask.wrapX) x = wrapI(x, w); else if (x < 0 || x >= w) return 0;
    return md[y * w + x];
  };
  // open(o, x, y): is the cell next to an edge open air for spec o (empty, or a material / mask o lets it rim against)?
  const open = (o: PaintPrep, x: number, y: number) => {
    const v = at(x, y);
    if (!v) return true;
    if (o.ids && o.ids.has(v)) return true;
    if (o.ms && y >= 0 && y < h) { const xx = mask.wrapX ? wrapI(x, w) : x; if (xx >= 0 && xx < w) for (const am of o.ms) if (am.d[y * w + xx]) return true; }
    return false;
  };
  const depth = new Int32Array(w);                       // rows since the top of the current run, per column
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = md[y * w + x];
      if (!v) { depth[x] = 0; continue; }
      const o0: PaintSpec | undefined = single || (spec.body === undefined ? spec[v] : undefined);
      if (o0 && o0.against && y > 0 && md[(y - 1) * w + x] !== v && listOf(o0.against).includes(md[(y - 1) * w + x])) depth[x] = 0;
      const dep = depth[x]++;
      if (!o0) continue;
      const o = prep(o0), ly = y - mask.oy, lxp = x - mask.ox;
      let c = o.body;
      if (o.core && dep >= o.coreStart) {
        const f = (dep - o.coreStart) / o.coreStep, k = Math.min(o.core.length - 1, Math.floor(f));
        c = o.core[k];
        const left = o.coreStep - ((dep - o.coreStart) % o.coreStep);     // rows to the next band
        if (k < o.core.length - 1 && left <= 3 && dither(x, y, 16 - left * 4)) c = o.core[k + 1];
      }
      if (o.tex) { const t = o.tex(lxp, ly, dep); if (t) c = pal.id(t); }
      if (o.rim && open(o, x, y - 1)) c = o.rim;
      else if (o.rimSide && open(o, x + o.lx, y) && ly < o.rimSideTo) c = o.rimSide;
      else if (o.shade && open(o, x - o.lx, y)) c = o.shade;
      else if (o.under && open(o, x, y + 1)) c = o.under;
      else if (o.rim2 && dep === 1 && dither(x, y, 8)) c = o.rim2;
      if (c) buf.d[y * w + x] = c;
    }
  }
  return buf;
}

// ================================================================================= sprite finish

/** Outline picker: the outline turns `color` (a warm dark) where it touches any of the `near` colours or ramps, so light reads through the line. */
export function warmEdge(pal: Palette, near: ColourSet, color: Colour): (hits: number[]) => number | null {
  const set = pal.ids(near), id = pal.id(color);
  return (hits) => { for (const h of hits) if (set.has(h)) return id; return null; };
}
/**
 * Outline picker for a SELECTIVE outline: on the side the key light comes from (o.from, default 'top-left', as rim's
 * `from`) the line is the darkest colour it touches there, o.steps (default 2) ramp steps darker in its own ramp; on the
 * shadow side it is the outline's own colour (finish's outline.color, default the darkest: ink).
 * finish(buf, { outline: { pick: K.selectiveOutline(pal) } }).
 */
export function selectiveOutline(pal: Palette, o: { from?: string | number[][]; steps?: number } = {}): OutlinePick {
  const L = lightDirs(o.from ?? 'top-left'), steps = o.steps ?? 2;
  return (hits, _x, _y, dirs) => {
    let d = 0;
    hits.forEach((h, k) => { const q = dirs[k]; if (q && L.some(([lx, ly]) => lx === -q[0] && ly === -q[1]) && (!d || pal._lum[h] < pal._lum[d])) d = h; });
    return d ? pal.step(d, -steps) : null;
  };
}
/** Outline picker for a coloured outline: each outline pixel is the darkest colour it touches, `steps` ramp steps darker. */
export function selfOutline(pal: Palette, steps = 2): (hits: number[]) => number {
  return (hits) => { let d = hits[0]; for (const h of hits) if (pal._lum[h] < pal._lum[d]) d = h; return pal.step(d, -steps); };
}

/** A warm point light for finish(): its local position, radius and map; depth: px of the lit band (default 1). */
export type BounceSpec = { x: number; y: number; r: number; map: MapSpec; depth?: number };
/** finish() options. */
export type FinishOpts = {
  rim?: false | RimOpts;
  bounce?: BounceSpec | BounceSpec[];
  outline?: false | { color?: Colour; diagonal?: boolean; pick?: OutlinePick | null };
  /** Colours / ramps that give off light: never rimmed or bounced. */
  emissive?: Colour[];
  /** Outline colour next to emissive pixels. */
  warmEdge?: Colour;
  /** Hand-shaded parts (a scarf, a tail) slipped in BEHIND after the rim, same size and anchor. */
  under?: PixelBuffer | PixelBuffer[];
  /** false: never grow the buffer (the outline is clipped at its edge). */
  pad?: boolean;
};

/**
 * The finishing pass every sprite gets, in the order that works: key-light rim, then point-light bounce(s),
 * then the outline. Returns the finished buffer (a padded copy when the art touched the buffer's edge).
 */
export function finish(buf: PixelBuffer, o: FinishOpts = {}): PixelBuffer {
  const pal = buf.pal, em = o.emissive || [];
  const unders = o.under ? listOf(o.under) : [];
  if (o.outline !== false && o.pad !== false) {
    let need = false;
    for (const b of [buf, ...unders]) {
      const r = b.bounds();
      if (r && (r.x === 0 || r.y === 0 || r.x + r.w === b.w || r.y + r.h === b.h)) need = true;
    }
    if (need) buf = buf.pad(1);
  }
  if (o.rim !== false) { const r = o.rim || {}; buf.rim({ ...r, skip: em.concat(r.skip || []) }); }
  for (const u of unders) buf.under(u);
  for (const b of o.bounce ? listOf(o.bounce) : []) buf.bounce(b.x, b.y, b.r, b.map, { skip: em, depth: b.depth });
  if (o.outline !== false) {
    const ol = o.outline || {};
    const pick = ol.pick !== undefined ? ol.pick : o.warmEdge != null && em.length ? warmEdge(pal, em, o.warmEdge) : null;
    buf.outline(ol.color ?? pal.darkest, { diagonal: ol.diagonal, pick });
  }
  return buf;
}

// ================================================================================ dither and air

/** Same as buf.dither(...): `c` on level/16 of a rectangle's pixels (ordered dither). */
export function ditherFill(buf: PixelBuffer, x: number, y: number, w: number, h: number, c: Ink, level: number, ox = 0, oy = 0): PixelBuffer { return buf.dither(x, y, w, h, c, level, ox, oy); }

/**
 * Vertical dithered ramp through `colors` (top -> bottom), each boundary blended over `blend` rows of ordered
 * dither. Give ADJACENT ramp colours (repeat a colour to widen its band); this is the only "gradient" the kit has.
 * blend defaults to the dither style's share of each band (heavy 0.8, light 0.5, none 0 = hard bands).
 */
export function vramp(buf: PixelBuffer, x: number, y: number, w: number, h: number, colors: Colour[], blend?: number | null, ox = 0, oy = 0): PixelBuffer {
  const n = colors.length;
  if (n === 1) return buf.rect(x, y, w, h, colors[0]);
  const band = h / n;
  blend = blend == null ? (inStyle().vrampBlend > 0 ? Math.max(4, Math.round(band * inStyle().vrampBlend)) : 0) : blend;
  for (let i = 0; i < n; i++) {
    const by = Math.round(y + i * band), bh = Math.round(y + (i + 1) * band) - by;
    buf.rect(x, by, w, bh, colors[i]);
  }
  for (let i = 0; i < n - 1; i++) {
    if (colors[i] === colors[i + 1]) continue;
    const edge = Math.round(y + (i + 1) * band), y0 = edge - (blend >> 1);
    for (let r = 0; r < blend; r++) {
      const t = (r + 0.5) / blend, yy = y0 + r;
      if (yy < y || yy >= y + h) continue;
      if (yy < edge) buf.dither(x, yy, w, 1, colors[i + 1], Math.round(t * 16), ox, oy);
      else buf.dither(x, yy, w, 1, colors[i], Math.round((1 - t) * 16), ox, oy);
    }
  }
  return buf;
}

/**
 * A dithered ramp whose seams WANDER: like vramp (top -> bottom through ADJACENT `colors`), but each pixel's position
 * along the ramp is pushed by seamless fbm noise (o.wander bands of amplitude, lumps of o.cell px), so the pattern
 * lies in organic drifts instead of horizontal stripes, at raw levels. o.blend (0..1, default 0.8): the share of each
 * band that is a pattern (0 = hard wandering edges). Use it for a sky (with the top rows at ramp step >= 2: the
 * vignette darkens them), a cloud bank's body, a lit wall's air. Seamless over o.width (default the buffer's width).
 */
export function ditherField(buf: PixelBuffer, x: number, y: number, w: number, h: number, colors: Colour[], o: { wander?: number; cell?: number; seed?: number; blend?: number; width?: number } = {}): PixelBuffer {
  const n = colors.length, ids = colors.map((c) => buf.pal.id(c)), amp = o.wander ?? 0.6, cell = o.cell ?? 64, seed = o.seed ?? 1;
  const S = inStyle(), blend = Math.max(0, Math.min(1, o.blend ?? S.vrampBlend)), WW = o.width ?? buf.w;
  for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) {
    const nz = fbm2(xx, yy, WW, cell, seed, 3) - 0.5;
    const v = Math.max(0, Math.min(n - 1, ((yy - y + 0.5) / h) * n - 0.5 + amp * 2 * nz)), lo = Math.min(n - 2, Math.floor(v)), f = v - lo;
    const g = blend <= 0 ? (f >= 0.5 ? 1 : 0) : Math.max(0, Math.min(1, (f - (1 - blend) / 2) / blend));
    const lvl = S.dither ? Math.round(g * 16) : (g >= 0.5 ? 16 : 0);
    buf.set(xx, yy, ids[n === 1 ? 0 : lvl >= 16 || (lvl > 0 && dither(xx, yy, lvl)) ? lo + 1 : lo]);
  }
  return buf;
}

/**
 * Fade every opaque pixel into `target` between local rows y0 and y1 (solid `target` below y1): a wall's
 * foot melting into mist. Each pixel walks along a ramp ONE adjacent colour at a time, each step over at most
 * opts.maxRows rows (default 5), so the dither never mixes colours more than a step apart.
 * @param opts ramp: the colours to walk through, dark -> light (default: the target's own ramp); pixels of other
 *   ramps join it at the nearest brightness. below: false keeps rows under y1.
 */
export function fogFade(buf: PixelBuffer, y0: number, y1: number, target: Colour, opts: { ramp?: Colour[]; maxRows?: number; below?: boolean } = {}): PixelBuffer {
  const pal = buf.pal, T = pal.id(target);
  const ramp = opts.ramp ? opts.ramp.map((c) => pal.id(c)) : pal.ramp(pal.rampOf(T).ramp);
  const ti = ramp.indexOf(T);
  if (ti < 0) throw new Error('pixel-kit: fogFade target must be one of the ramp colours');
  const lums = ramp.map((id) => pal._lum[id]), idx = new Int16Array(pal.size + 1).fill(-1);
  const idxOf = (c: number) => {
    let v = idx[c];
    if (v < 0) { let bd = Infinity; v = 0; for (let i = 0; i < lums.length; i++) { const d = Math.abs(lums[i] - pal._lum[c]); if (d < bd) { bd = d; v = i; } } idx[c] = v; }
    return v;
  };
  const maxRows = opts.maxRows || 5, r0 = y0 + buf.oy, r1 = y1 + buf.oy, span = Math.max(1, r1 - r0), sty = inStyle();
  for (let y = Math.max(0, r0); y < buf.h; y++) {
    if (y >= r1 && opts.below === false) break;
    for (let x = 0; x < buf.w; x++) {
      const i = y * buf.w + x, src = buf.d[i];
      if (!src || src === T) continue;
      if (y >= r1) { buf.d[i] = T; continue; }
      const s = idxOf(src), n = Math.abs(ti - s);
      if (n === 0) { if (sty.dither ? dither(x, y, Math.round((16 * (y - r0)) / span)) : (y - r0) * 2 >= span) buf.d[i] = T; continue; }
      const S = Math.min(maxRows, span / n), start = r1 - n * S;
      if (y < start) continue;
      const f = s + (ti - s) * ((y - start) / (n * S)), lo = Math.floor(f);
      const pick = !sty.dither ? Math.round(f) : dither(x, y, Math.round((f - lo) * 16)) ? lo + 1 : lo;
      if (pick !== s) buf.d[i] = pick === ti ? T : ramp[pick];
    }
  }
  return buf;
}

/**
 * A static mist stripe baked into a layer between local rows y0..y1: colour `c` dithered over the opaque
 * pixels (opts.all: over empty cells too), TRIANGULAR: level 1 -> `level` -> 1 per row (raw levels, no snapping),
 * densest in the middle rows. Lay one (20-28 rows, peak 5-6/16) on every far and mid layer, over its detail too.
 * opts.map: instead of a colour, each hit pixel steps through this map (one adjacent colour toward the haze, e.g.
 * pal.mixMap('haze2', 0.5)); then `c` may be null. opts.x0 / x1: only these local columns (a stripe at one edge).
 */
export function mist(buf: PixelBuffer, y0: number, y1: number, c: Colour, level: number, opts: { map?: MapSpec | null; all?: boolean; x0?: number; x1?: number } = {}): PixelBuffer {
  const m = opts.map != null ? buf.pal.toMap(opts.map) : null, v = m ? 0 : buf.pal.id(c), r0 = y0 + buf.oy, r1 = y1 + buf.oy;
  const x0 = Math.max(0, (opts.x0 ?? -buf.ox) + buf.ox), x1 = Math.min(buf.w - 1, (opts.x1 ?? buf.w - 1 - buf.ox) + buf.ox);
  for (let y = Math.max(0, r0); y <= Math.min(buf.h - 1, r1); y++) {
    const t = (y - r0) / Math.max(1, r1 - r0), l = Math.round(level * (1 - Math.abs(t * 2 - 1)));
    if (l <= 0) continue;
    for (let x = x0; x <= x1; x++) {
      const i = y * buf.w + x;
      if (!((opts.all && !m) || buf.d[i]) || !dither(x, y, l)) continue;
      buf.d[i] = m ? m[buf.d[i]] : v;
    }
  }
  return buf;
}
/** The triangular mist stripe (same as mist): peak level (default 6) in the middle row of y0..y1. */
export function mistStripe(buf: PixelBuffer, y0: number, y1: number, c: Colour, peak = 6, opts: { map?: MapSpec | null; all?: boolean; x0?: number; x1?: number } = {}): PixelBuffer {
  heavyOnly('mistStripe', 'a triangular stripe of raw levels', 'K.mistBands at clean levels');
  return mist(buf, y0, y1, c, peak, opts);
}

// ================================================================================= light effects

/**
 * Glow density (0..16) at normalised distance d (0 centre .. 1 rim): core * (1 - d)^falloff, quantised to the
 * clean ordered patterns 4 (25% grid) / 8 (checker) / 12 / 16 (solid); anything thinner is dropped, so a glow
 * is a few concentric pattern bands with no fringe of lone dots.
 */
export function glowLevel(core: number, d: number, falloff = 1.6, min = 3): number {
  if (d > 1) return 0;
  const l = Math.round(core * Math.pow(1 - d, falloff));
  if (l < Math.max(3, min - 1)) return 0;
  const q = Math.round(l / 4) * 4;
  return q > 16 ? 16 : q;
}
/**
 * UNBANDED glow density (0..16): round(core * (1 - d)^falloff), every level from 1 to core kept (no snapping, no
 * minimum), so the glow is a smooth density field that thins through a fringe of 1-3/16 dots. The heavy style's default.
 */
export function glowLevelSmooth(core: number, d: number, falloff = 1.4): number {
  if (d >= 1) return 0;
  const l = Math.round(core * Math.pow(1 - d, falloff));
  return l < 0 ? 0 : l > 16 ? 16 : l;
}
function bandLevel(bands: [number, number][], d: number): number { for (const [r, l] of bands) if (d <= r) return l; return 0; }

/**
 * glow() options. core 0..16 (default 12) and falloff (default 1.6); bands: fixed rings [[radiusFraction, level], ...];
 * banded: snap to 4/8/12/16 bands; mode 'dither' or 'flat'; min: thinnest banded level kept; rx / ry: an ellipse;
 * ox / oy: the dot grid's offset; pal + map: a remap glow; hotLevel: levels remapped twice in flat remap mode;
 * levels: the only levels drawn (each snaps to the nearest one listed, the lower on a tie).
 */
export type GlowOpts = {
  core?: number; falloff?: number; bands?: [number, number][]; banded?: boolean; mode?: 'dither' | 'flat'; min?: number;
  rx?: number; ry?: number; ox?: number; oy?: number; pal?: Palette; map?: MapSpec | null; hotLevel?: number; levels?: number[];
};

/**
 * Additive glow on an RGBA image: adds `color` (a DIM colour: the dark end of the light's own additive ramp) on an
 * ordered pattern around (cx, cy). The dither is anchored to the centre, so a flickering radius breathes instead of
 * reshuffling. This is the one sanctioned way pixels leave the palette.
 * - UNBANDED (the heavy style's default, o.banded false): level = round(core * (1 - d)^falloff), every level from 1
 *   to core kept, a smooth density field with a 1-3/16 fringe. Draw it the same over sky, masonry, foliage and fog,
 *   into its own light image with the sprites cut out (composeFrame, frameLight). This is the proven look.
 * - BANDED (o.banded true, or the 'light' / 'none' styles, or any call that passes o.min): levels snap to 4/8/12/16 and
 *   levels under min are dropped, so the glow is 2-4 hard rings with no fringe (a clean, sparse look).
 * - o.bands: fixed rings [[radiusFraction, level], ...] at any levels (a held lantern's 6/16 ring), either way.
 * Stacked ADDITIVE layers of one light (a halo, a middle, a heart) must not share the grid, or their dots coincide and
 * the inner layers add nothing: give each its own o.ox / o.oy (lightGlows does: 0,0 / 1,2 / 2,1 / 3,3 ...). Stacked
 * REMAP layers are the other way round: on one grid each inner layer steps the outer layer's dots once more (a clean
 * ordered union); on offset grids they interleave into 2 px dashes (lightGlows with maps keeps them on one grid).
 * o.levels: in a remap glow 12-15/16 light whole columns of the 4x4 pattern (vertical streaks) and 8/16 is a checker:
 * levels [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 16] leave the streaking ones out.
 * @param color '#rrggbb' or [r, g, b] (pal.rgb('ember0')); null with o.map.
 * @param o core 0..16 (default 12) and falloff (default 1.6). rx / ry: an ellipse (a floor pool) instead of the circle r.
 *   mode 'dither' (default) adds the full colour on level/16 of the pixels; 'flat' adds level/16 of the colour to
 *   every pixel (a flat lift: no pattern; not part of the heavy look). min: thinnest banded level kept (4 default).
 *   o.pal + o.map: REMAP instead of add - each lit pixel snaps to the palette and steps through the map (a warm
 *   litMap): the light stays on the palette. 'flat' remaps every pixel once (levels >= o.hotLevel twice).
 *   Defaults for mode, banded and min come from the dither style (setDitherStyle).
 */
export function glow(img: Image, cx: number, cy: number, r: number, color: ColourValue, o?: GlowOpts): Image;
export function glow(img: Image, cx: number, cy: number, r: number, color: null, o: GlowOpts & { pal: Palette; map: MapSpec }): Image;
export function glow(img: Image, cx: number, cy: number, r: number, color: ColourValue | null, o: GlowOpts = {}): Image {
  const gp = o.pal, remap = o.map != null ? (gp ? gp.toMap(o.map) : null) : null;
  if (o.map != null && !remap) throw new Error('pixel-kit: glow with a map needs opts.pal');
  const rgb = remap ? [0, 0, 0] : Array.isArray(color) ? color : parseHex(color), core = o.core ?? 12, falloff = o.falloff ?? 1.6, flat = (o.mode ?? inStyle().glowMode) === 'flat', min = o.min ?? inStyle().glowMin;
  const banded = o.banded ?? (o.min != null ? true : inStyle().glowBanded), hotL = o.hotLevel ?? 17, gx = (o.ox ?? 0) | 0, gy = (o.oy ?? 0) | 0;
  const levels = o.levels && o.levels.length ? o.levels : null;
  cx = Math.round(cx); cy = Math.round(cy); r = Math.max(1, Math.round(r));
  const rx = Math.max(1, Math.round(o.rx ?? r)), ry = Math.max(1, Math.round(o.ry ?? r));
  const d = img.data, W = img.width, H = img.height;
  for (let y = Math.max(0, cy - ry); y <= Math.min(H - 1, cy + ry); y++) {
    for (let x = Math.max(0, cx - rx); x <= Math.min(W - 1, cx + rx); x++) {
      const dd = Math.hypot((x - cx) / rx, (y - cy) / ry);
      let lvl = o.bands ? bandLevel(o.bands, dd) : banded ? glowLevel(core, dd, falloff, min) : glowLevelSmooth(core, dd, falloff);
      if (!lvl) continue;
      if (levels) { let best = levels[0]; for (const q of levels) if (Math.abs(q - lvl) < Math.abs(best - lvl) || (Math.abs(q - lvl) === Math.abs(best - lvl) && q < best)) best = q; lvl = best; if (!lvl) continue; }
      const p = (y * W + x) * 4, on = dither(x - cx + gx, y - cy + gy, lvl);
      if (remap && gp) {
        if (d[p + 3] < 128 || !(flat || lvl >= 16 || on)) continue;
        const k0 = remap[gp.nearest(d[p], d[p + 1], d[p + 2])], c = gp.rgbs[flat && lvl >= hotL ? remap[k0] : k0];
        d[p] = c[0]; d[p + 1] = c[1]; d[p + 2] = c[2];
      } else if (flat) { d[p] = Math.min(255, d[p] + ((rgb[0] * lvl) >> 4)); d[p + 1] = Math.min(255, d[p + 1] + ((rgb[1] * lvl) >> 4)); d[p + 2] = Math.min(255, d[p + 2] + ((rgb[2] * lvl) >> 4)); }
      else if (on) { d[p] = Math.min(255, d[p] + rgb[0]); d[p + 1] = Math.min(255, d[p + 1] + rgb[1]); d[p + 2] = Math.min(255, d[p + 2] + rgb[2]); }
    }
  }
  return img;
}

/** Grid offsets for stacked layers of one light: layer k gets GLOW_OFFSETS[k], so no two layers share their dots. */
export const GLOW_OFFSETS: [number, number][] = [[0, 0], [1, 2], [2, 1], [3, 3], [2, 3], [3, 1]];

/**
 * One layer of a light preset: r, core, falloff (or fixed bands), `tone` = index into the light's additive colours
 * [dim, mid, hot], flicker = px the radius may breathe; rx / ry: an ellipse; pool: on the floor under the light;
 * field: a faint outer field.
 */
export type LightLayer = { r: number; rx?: number; ry?: number; core?: number; falloff?: number; bands?: [number, number][]; tone: number; flicker?: number; pool?: boolean; field?: boolean };

const BEACON: LightLayer[] = [{ r: 136, core: 3, falloff: 0.9, tone: 0, flicker: 2, field: true }, { r: 62, core: 8, falloff: 1.5, tone: 1, flicker: 1 }, { r: 8, core: 12, falloff: 1.2, tone: 2 }];
/**
 * Light presets by light type: unbanded additive layers, outermost first (the proven numbers at 320x180; scale r by
 * 2 at 640x360). Each layer: r, core, falloff (or fixed bands), `tone` = index into the light's additive colours
 * [dim, mid, hot] (dim first: the dark end, e.g. #3d160c for fire), flicker = px the radius may breathe.
 * lantern's `pool` layer is an ellipse on the floor under it; its `field` layer is a faint outer field that lets
 * the lantern reach r 20-26 over dark air. Targets (dots = lit pixels on the light layer, the light ALONE: nothing cut
 * out of it; a lit body cut out takes its own area off): lamp >= 380 within r 26 (ring shares about 45-55% at r <= 6,
 * 30% at 8-12, 20% at 12-16, 14-17% at 16-20, 5-9% at 20-26); fireLarge and fireSmall >= 120 (fireLarge reaching
 * r >= 17; fireSmall's dots end near r 15.7); lantern >= 170 within r 26. The presets alone give lamp 457, fireLarge
 * 274, fireSmall 153, candle 48, lantern 331, cold 113; with a 9 x 7 body cut out (a carved pumpkin, cut: true)
 * 400 / 228 / 110 / 25 / 278 / 75. beacon (a light over 60 px): about 2,900 dots within r 60, r98 about 115.
 */
export const LIGHTS: Record<string, LightLayer[]> = {
  /** a post lamp, a street light, a hanging lantern on a bracket */
  lamp: [{ r: 30, core: 9, falloff: 1.4, tone: 0, flicker: 1.5 }, { r: 14, core: 8, falloff: 1.6, tone: 1, flicker: 1 }, { r: 5, core: 9, falloff: 1.4, tone: 2 }],
  /** a big fire: a brazier, a hearth, a bonfire, a big glowing carved lamp */
  fireLarge: [{ r: 24, core: 9, falloff: 1.4, tone: 0, flicker: 1 }, { r: 9, core: 8, falloff: 1.6, tone: 1 }],
  /** a small fire: a torch, a small carved lamp, a glowing pot */
  fireSmall: [{ r: 18, core: 9, falloff: 1.4, tone: 0, flicker: 1 }, { r: 7, core: 8, falloff: 1.6, tone: 1 }],
  /** a candle, a wall sconce, a match */
  candle: [{ r: 12, core: 7, falloff: 1.6, tone: 1, flicker: 1 }, { r: 3, core: 12, falloff: 1.2, tone: 2 }],
  /** a lantern a character carries: a fixed 6/16 ring, a hot core, a floor pool and a faint outer field */
  lantern: [{ r: 30, core: 6, falloff: 1.4, tone: 0, field: true }, { r: 9, bands: [[0.5, 6], [1, 3]], tone: 1 }, { r: 4, bands: [[0.6, 16], [1, 8]], tone: 2 },
    { r: 13, rx: 13, ry: 3, bands: [[0.5, 6], [1, 3]], tone: 0, pool: true }],
  /** a cold light: a spirit, a crystal, a magic orb, a cold window (cool additive colours) */
  cold: [{ r: 15, core: 9, falloff: 1.4, tone: 0, flicker: 0.5 }, { r: 6, core: 8, falloff: 1.5, tone: 1 }],
  /** a big mechanic light that reveals the level around it (a reveal lantern, a lighthouse, a big spell): dense to r 60, dots to r 120 */
  beacon: BEACON,
};
/** Suggested additive colours [dim, mid, hot] per light family (add them, never place them as palette colours). */
export const ADDITIVE: { fire: string[]; cold: string[] } = { fire: ['#3d160c', '#5c280e', '#8c5a1e'], cold: ['#141838', '#242856', '#38407a'] };

/** lightGlows() options. */
export type LightGlowOpts = {
  /** -1..1 this frame: each layer's radius moves by its `flicker` px. */
  flicker?: number;
  /** The floor row under a carried lantern (its pool; default y + 7). */
  floorY?: number;
  /** For frameLight({ only }) and lightStats. */
  name?: string;
  /**
   * The REMAP light model instead of additive colours: one map per tone [dim, mid, hot] (warm litMaps; the last one
   * serves the higher tones): each layer remaps the pixels under its dots and the light stays on the palette.
   * Remap layers default to one grid (grid 'one').
   */
  maps?: MapSpec[];
  /** 'offset' (additive default): each layer on its own GLOW_OFFSETS grid; 'one' (remap default): every layer on one grid. */
  grid?: 'offset' | 'one';
  /**
   * World point the dots are anchored to instead of the light's centre: a carried light that sways 1 px keeps its
   * dots still (anchor = its rest point) while the field's shape follows it.
   */
  anchor?: [number, number];
  /** The only dither levels drawn (glow's o.levels). */
  levels?: number[];
};
/**
 * composeFrame glow entries (FrameGlow[]) for one light from a LIGHTS preset: unbanded, centred at (x, y), each additive
 * layer on its own grid offset. colors: the light's additive colours [dim, mid, hot] ('#hex', [r, g, b] or palette
 * names), or null with o.maps (the remap model: one grid, the light stays on the palette).
 * o.flicker: -1..1 this frame (each layer's radius moves by its `flicker` px; vary it on cycles that divide the loop,
 * never reshuffle the pattern); o.floorY: the floor row under a carried lantern (its pool; default y + 7); o.name;
 * o.anchor: [x, y] the dots stay anchored to (a swaying light's rest point); o.grid; o.levels.
 * @param type a LIGHTS preset name, or layers of your own
 */
export function lightGlows(type: string | LightLayer[], x: number, y: number, colors: Colour | (Colour | RGB)[], o: LightGlowOpts = {}): FrameGlow[] {
  heavyOnly('lightGlows', 'unbanded light: every level from 1 to core, a 1-3/16 fringe', 'banded light, K.glow(img, x, y, r, colour, { bands: K.GLOW_BANDS.candle }) or a scene glow { x, y, r, color, bands }');
  const layers: LightLayer[] | undefined = typeof type === 'string' ? LIGHTS[type] : type;
  if (!layers) throw new Error(`pixel-kit: unknown light preset "${type}" (${Object.keys(LIGHTS).join(' | ')})`);
  const maps = o.maps && o.maps.length ? o.maps : null;
  if (o.maps && !maps) throw new Error('pixel-kit: lightGlows maps needs at least one map');
  const f = o.flicker || 0, cols = listOf<Colour | RGB>(colors), one = (o.grid ?? (maps ? 'one' : 'offset')) === 'one';
  return layers.map((L, k) => {
    const tone = L.tone ?? k, gy = L.pool ? (o.floorY ?? y + 7) : y;
    let [ox, oy] = one ? [0, 0] : GLOW_OFFSETS[k % GLOW_OFFSETS.length];
    if (o.anchor) { ox += Math.round(x - o.anchor[0]); oy += Math.round(gy - o.anchor[1]); }
    const r = L.r + (L.flicker || 0) * f;
    const g: FrameGlow = maps ? { name: o.name, x, y: gy, r, map: maps[Math.min(maps.length - 1, tone)], ox, oy, banded: false }
      : { name: o.name, x, y: gy, r, color: cols[Math.min(cols.length - 1, tone)], ox, oy, banded: false };
    if (L.bands) g.bands = L.bands; else { g.core = L.core; g.falloff = L.falloff; }
    if (L.rx) { g.rx = L.rx; g.ry = L.ry; }
    if (o.levels) g.levels = o.levels;
    return g;
  });
}

/**
 * A pool of light baked into an indexed buffer (stays on the palette): opaque pixels around local (cx, cy)
 * are remapped through `map` (a warm mixMap, or steps) in the same banded pattern as glow(); pixels within
 * opts.hot (fraction of r, default 0.3) are remapped twice. Light spilling from a window or a lamp onto a wall.
 * opts.min: thinnest dither level kept (default: the dither style's poolMin, heavy 4). Give it an OWN-RAMP map
 * (pal.litMap): then the 25% grid is lifted stone over stone, the ordered light the style wants; a map that
 * jumps hue (stone -> orange) is what turns it into stray dots.
 * opts.mode: 'dither' (the style's default) or 'flat': every pixel of a band is remapped once (the hot core twice);
 * use flat over detailed masonry, where a checker reads as a hard grid over the joints.
 */
export function lightPool(buf: PixelBuffer, cx: number, cy: number, r: number, map: MapSpec, o: { core?: number; falloff?: number; hot?: number; min?: number; skip?: ColourSet; mode?: 'dither' | 'flat' } = {}): PixelBuffer {
  const m = buf.pal.toMap(map), skip = o.skip ? buf.pal.ids(o.skip) : null, core = o.core ?? 16, falloff = o.falloff ?? 1.3, hot = o.hot ?? 0.3;
  const flat = (o.mode ?? inStyle().poolMode) === 'flat', min = o.min ?? inStyle().poolMin;
  cx = Math.round(cx); cy = Math.round(cy);
  for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
    const i = buf.index(x, y);
    if (i < 0 || !buf.d[i] || (skip && skip.has(buf.d[i]))) continue;
    const dd = Math.hypot(x - cx, y - cy) / r, lvl = glowLevel(core, dd, falloff, min);
    if (!lvl || !(flat || dither(x - cx, y - cy, lvl))) continue;
    buf.d[i] = dd <= hot ? m[m[buf.d[i]]] : m[buf.d[i]];
  }
  return buf;
}

/**
 * Brighten (+steps) or darken (-steps) a region of an RGBA image by palette ramp steps: every opaque pixel is
 * snapped to its nearest palette colour first (so additive glows come back on-palette), then stepped. A pause
 * dim, a damage flash, a shadow: shapes stay whole, nothing blends.
 */
export function shadeImage(img: Image, pal: Palette, steps = -1, rect: Partial<Rect> = {}): Image {
  const x0 = Math.max(0, (rect.x ?? 0) | 0), y0 = Math.max(0, (rect.y ?? 0) | 0);
  const x1 = Math.min(img.width, x0 + (rect.w ?? img.width)), y1 = Math.min(img.height, y0 + (rect.h ?? img.height)), d = img.data;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const p = (y * img.width + x) * 4;
    if (d[p + 3] < 128) continue;
    const c = pal.rgbs[pal.step(pal.nearest(d[p], d[p + 1], d[p + 2]), steps)];
    d[p] = c[0]; d[p + 1] = c[1]; d[p + 2] = c[2];
  }
  return img;
}

/** The vignette's geometry: zones (0 / 1 / 2 ramp steps per pixel), rim (1 where zones > 0) and seam (1 on the seam bands). */
export type VignetteMasks = { zones: Uint8Array; rim: Uint8Array; seam: Uint8Array };
const vigCache = new Map<string, VignetteMasks>();
/**
 * The vignette's geometry for a w x h frame (cached): zones = 0 / 1 / 2 ramp steps per pixel (rim 1, corners 2: the
 * ellipse t1 0.86, t2 1.00, A 0.8, B 0.9 at strength 1), each zone edge softened by an ordered seam (seam px at
 * 12 / 8 / 4 of 16); rim = 1 where zones > 0 (the rim zone measured by rimStats); seamMask = 1 on the seam bands.
 */
export function vignetteMasks(w: number, h: number, strength = 1, seam = 3): VignetteMasks {
  const key = w + 'x' + h + '|' + strength + '|' + seam;
  let m = vigCache.get(key);
  if (m) return m;
  const z = new Uint8Array(w * h), sm = new Uint8Array(w * h);
  const t1 = 1 - 0.14 * strength, t2 = t1 + 0.14, A = 0.8, B = 0.9, cx = w / 2, cy = h / 2;
  const SEAM = seam >= 3 ? [12, 8, 4].concat(new Array<number>(Math.max(0, seam - 3)).fill(4)) : seam === 2 ? [12, 4] : seam === 1 ? [8] : [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = (x + 0.5 - cx) / cx, dy = (y + 0.5 - cy) / cy, d = Math.sqrt(dx * dx * A + dy * dy * B) || 1e-6;
    let s = d > t2 ? 2 : d > t1 ? 1 : 0;
    if (s < 2) {
      const gx = (A * dx) / (d * cx), gy = (B * dy) / (d * cy);
      const pxd = ((s === 0 ? t1 : t2) - d) / (Math.sqrt(gx * gx + gy * gy) || 1e-6);
      if (pxd >= 0 && pxd < SEAM.length) { sm[y * w + x] = 1; if (dither(x, y, SEAM[pxd | 0])) s++; }
    }
    z[y * w + x] = s;
  }
  m = { zones: z, rim: z.map((v) => (v > 0 ? 1 : 0)), seam: sm };
  vigCache.set(key, m);
  return m;
}
/** Zones of the vignette for a w x h frame: Uint8Array of 0 / 1 / 2 ramp steps per pixel, the zone edges softened by a 3px ordered seam. */
export function vignetteZones(w: number, h: number, strength = 1, seam = 3): Uint8Array { return vignetteMasks(w, h, strength, seam).zones; }
/**
 * vignette() options. strength 1 = default, 2 = starts much nearer the centre; pal: needed for an RGBA image; seam:
 * px of ordered seam; mode 'guard' or 'step'; keep: pixels to leave alone; skip: colours or ramps to leave.
 */
export type VignetteOpts = { strength?: number; pal?: Palette; seam?: number; mode?: 'guard' | 'step'; keep?: Uint8Array; skip?: ColourSet };
/**
 * Vignette by palette remap, on ALL FOUR EDGES and over everything (masonry, light, fog): the frame's rim sinks one
 * ramp step and its corners two (no dark overlay, so a moon or a sprite near the edge stays whole, just darker), each
 * zone edge softened by an ordered seam (o.seam px, default from the dither style: heavy 3, light 2, none 0).
 * `target` is a PixelBuffer, or an RGBA image with opts.pal (each pixel snaps to the palette first). Draw it last.
 * o.mode (default from the style: heavy 'guard'):
 * - 'guard': NEVER INK and PATTERN-SAFE. A pixel steps down inside its own ramp only (never across the shadow link
 *   into ink; ink and one-colour ramps stay), and never further than the lowest step of the same-ramp pixels in its
 *   3x3 neighbourhood. A two-colour pattern on steps s / s+1 therefore drops by min(zone, s) on both colours and stays
 *   two colours; content drawn at ramp steps >= 2 keeps its full darkening (see edgeLift and rimStats().atRisk).
 * - 'step': every pixel steps `zone` times along pal.step, crossing into the ramp's shadow link (ink) at the dark end;
 *   a pattern between a ramp's two darkest colours collapses into one flat colour in the corners.
 * o.keep: Uint8Array (w * h) of pixels to leave alone (sprite masks, if anything); o.skip: colours or ramps to leave.
 */
export function vignette(target: PixelBuffer, o?: VignetteOpts): PixelBuffer;
export function vignette(target: Image, o?: VignetteOpts): Image;
export function vignette(target: PixelBuffer | Image, o: VignetteOpts = {}): PixelBuffer | Image {
  const strength = o.strength ?? 1, seam = o.seam ?? inStyle().vignetteSeam, mode = o.mode ?? inStyle().vignetteMode;
  if (!(strength > 0)) return target;
  const buf = target instanceof PixelBuffer ? target : null, im = target instanceof PixelBuffer ? null : target;
  const pal = buf ? buf.pal : o.pal;
  if (!pal) throw new Error('pixel-kit: vignette on an RGBA image needs opts.pal');
  const W = buf ? buf.w : im ? im.width : 0, H = buf ? buf.h : im ? im.height : 0, N = W * H;
  const z = vignetteZones(W, H, strength, seam), keep = o.keep, skip = o.skip ? pal.ids(o.skip) : null;
  const ids = new Uint16Array(N);
  for (let i = 0; i < N; i++) {
    if (buf) ids[i] = buf.d[i];
    else if (im && im.data[i * 4 + 3] >= 128 && (mode === 'guard' || z[i])) ids[i] = pal.nearest(im.data[i * 4], im.data[i * 4 + 1], im.data[i * 4 + 2]);
  }
  const put = (i: number, c: number) => { if (buf) buf.d[i] = c; else if (im) { const q = pal.rgbs[c]; im.data[i * 4] = q[0]; im.data[i * 4 + 1] = q[1]; im.data[i * 4 + 2] = q[2]; } };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, c = ids[i];
    if (!z[i] || !c || (keep && keep[i]) || (skip && skip.has(c))) continue;
    if (mode !== 'guard') { put(i, pal.step(c, -z[i])); continue; }
    const rn = pal._rampOf[c], ramp = pal.ramps[rn];
    if (ramp.length < 2) continue;
    let zz = Math.min(z[i], pal._stepOf[c]);
    for (let dy = -1; dy <= 1 && zz; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
      const n = ids[yy * W + xx];
      if (n && pal._rampOf[n] === rn && pal._stepOf[n] < zz) zz = pal._stepOf[n];
    }
    if (zz) put(i, ramp[pal._stepOf[c] - zz]);
  }
  return target;
}

// ================================================================== images, layers and output

/** New RGBA image; transparent, or filled opaque with `fill` ('#rrggbb' or [r, g, b]; [0,0,0] makes a light buffer to add glows into). */
export function createImage(width: number, height: number, fill?: ColourValue | null): Image {
  const img = { width, height, data: new Uint8ClampedArray(width * height * 4) };
  if (fill) { const c = toRGB(fill), d = img.data; for (let p = 0; p < d.length; p += 4) { d[p] = c[0]; d[p + 1] = c[1]; d[p + 2] = c[2]; d[p + 3] = 255; } }
  return img;
}
/** PixelBuffer -> RGBA image with 1-bit alpha (0 or 255). */
export function toRGBA(buf: PixelBuffer): Image {
  const img = createImage(buf.w, buf.h), d = img.data, rgbs = buf.pal.rgbs, s = buf.d;
  for (let i = 0, p = 0; i < s.length; i++, p += 4) {
    const v = s[i];
    if (!v) continue;
    const c = rgbs[v];
    d[p] = c[0]; d[p + 1] = c[1]; d[p + 2] = c[2]; d[p + 3] = 255;
  }
  return img;
}
/**
 * Draw a PixelBuffer onto an RGBA image with its anchor at (x, y). opts.flipX mirrors it;
 * opts.erase writes black instead of the sprite's colours (cut a sprite's silhouette out of a light buffer, so glows never speckle it).
 */
export function blit(img: Image, buf: PixelBuffer, x = 0, y = 0, opts: { flipX?: boolean; erase?: boolean } = {}): Image {
  const d = img.data, rgbs = buf.pal.rgbs;
  x = Math.round(x); y = Math.round(y);
  for (let sy = 0; sy < buf.h; sy++) {
    const ty = y + sy - buf.oy;
    if (ty < 0 || ty >= img.height) continue;
    for (let sx = 0; sx < buf.w; sx++) {
      const v = buf.d[sy * buf.w + sx];
      if (!v) continue;
      const tx = x + (opts.flipX ? buf.ox - 1 - sx : sx - buf.ox);
      if (tx < 0 || tx >= img.width) continue;
      const p = (ty * img.width + tx) * 4, c = opts.erase ? [0, 0, 0] : rgbs[v];
      d[p] = c[0]; d[p + 1] = c[1]; d[p + 2] = c[2]; d[p + 3] = 255;
    }
  }
  return img;
}
/** Add the RGB of `src` onto `dst` (same size or offset by dx, dy): the light pass. Alpha of dst is kept. */
export function addImage(dst: Image, src: ImageLike, dx = 0, dy = 0): Image {
  for (let y = 0; y < src.height; y++) {
    const ty = y + dy;
    if (ty < 0 || ty >= dst.height) continue;
    for (let x = 0; x < src.width; x++) {
      const tx = x + dx;
      if (tx < 0 || tx >= dst.width) continue;
      const s = (y * src.width + x) * 4, p = (ty * dst.width + tx) * 4;
      dst.data[p] += src.data[s]; dst.data[p + 1] += src.data[s + 1]; dst.data[p + 2] += src.data[s + 2];
    }
  }
  return dst;
}
/** Nearest-neighbour enlargement by a whole number (viewing copies; never resample pixel art any other way). */
export function upscale(img: ImageLike, n: number): Image {
  n = Math.max(1, n | 0);
  const out = createImage(img.width * n, img.height * n), W = out.width;
  for (let y = 0; y < out.height; y++) for (let x = 0; x < W; x++) {
    const s = (Math.floor(y / n) * img.width + Math.floor(x / n)) * 4, p = (y * W + x) * 4;
    out.data[p] = img.data[s]; out.data[p + 1] = img.data[s + 1]; out.data[p + 2] = img.data[s + 2]; out.data[p + 3] = img.data[s + 3];
  }
  return out;
}

/** A compose() layer. */
export type Layer = {
  /** The layer's art; a wrapX buffer tiles horizontally. */
  buf: PixelBuffer;
  /** Horizontal parallax factor (0 = fixed sky .. 1 = moves with the camera; default 1). */
  px?: number;
  /** Vertical parallax factor (default 0). */
  py?: number;
  /** Screen x of the layer's left edge at camera 0 (default 0). */
  x?: number;
  /** Screen y of the layer's top row at camera 0 (default 0). */
  y?: number;
  /** Pixels per second it drifts left on its own (clouds, fog; needs `time`). */
  drift?: number;
};
/** The camera and clock a layer is drawn with. */
export type ViewState = { width?: number; height?: number; camX?: number; camY?: number; time?: number };
/** A layer that draws straight onto the image between layers (a glow, a sprite). */
export type LayerFn = (img: Image, view: ViewState) => void;
/** What compose() and composeFrame() take as a layer: a Layer, a bare PixelBuffer (px 1), or a function. */
export type LayerItem = Layer | PixelBuffer | LayerFn;

/**
 * Compose layers back to front into an RGBA image, with parallax and seamless wrap.
 * A layer is a Layer, a bare PixelBuffer (px 1), or a function (img, view) that draws straight onto the image
 * between layers (a glow, a sprite: glow(img, ...), blit(img, ...)).
 */
export function compose(layers: LayerItem[], view: { width: number; height: number; camX?: number; camY?: number; time?: number; background?: ColourValue | null }): Image {
  const W = view.width, H = view.height, camX = view.camX || 0, camY = view.camY || 0, t = view.time || 0;
  const img = createImage(W, H, view.background);
  for (const L0 of layers) drawLayer(img, L0, { ...view, camX, camY, time: t });
  return img;
}
/** Draw one Layer (or bare buffer, or function) onto an RGBA image with the view's camera (see compose). */
export function drawLayer(img: Image, L0: LayerItem, view: ViewState = {}): Image {
  if (typeof L0 === 'function') { L0(img, view); return img; }
  const W = img.width, H = img.height, d = img.data, camX = view.camX || 0, camY = view.camY || 0, t = view.time || 0;
  const L: Layer = L0 instanceof PixelBuffer ? { buf: L0 } : L0, b = L.buf, bw = b.w, rgbs = b.pal.rgbs;
  const ox = Math.round(camX * (L.px ?? 1) - t * (L.drift || 0)) - Math.round(L.x || 0);
  const sy0 = Math.round((L.y || 0) - camY * (L.py || 0));
  for (let sy = Math.max(0, sy0); sy < Math.min(H, sy0 + b.h); sy++) {
    const row = (sy - sy0) * bw;
    for (let sx = 0; sx < W; sx++) {
      let bx = sx + ox;
      if (b.wrapX) bx = wrapI(bx, bw); else if (bx < 0 || bx >= bw) continue;
      const v = b.d[row + bx];
      if (!v) continue;
      const c = rgbs[v], p = (sy * W + sx) * 4;
      d[p] = c[0]; d[p + 1] = c[1]; d[p + 2] = c[2]; d[p + 3] = 255;
    }
  }
  return img;
}

/** Named points of one frame (an attach point: a held lantern's flame), [dx, dy] from the frame's anchor. */
export type SheetPoints = Record<string, [number, number]>;
/** A sheet cell: its rect in the sheet, the anchor inside it, and the frame's points when the animation gave them. */
export type SheetFrame = { x: number; y: number; w: number; h: number; ox: number; oy: number; points?: SheetPoints };
/** An animation in a sheet: its frame names, frame rate, cell size and anchor. */
export type SheetAnimation = { frames: string[]; fps: number; w: number; h: number; ox: number; oy: number };
/** The sheet's description: json.frames['run_3'] = { x, y, w, h, ox, oy }; json.animations.run = { frames, fps, w, h, ox, oy }. */
export type SheetJson = { meta: { width: number; height: number; pad: number; format: string }; frames: Record<string, SheetFrame>; animations: Record<string, SheetAnimation> };

/**
 * Pack animations into one sprite sheet. Each animation is a row of equal cells; every frame sits in its cell
 * with its anchor on the same spot, so frames of different sizes line up when played.
 * Frames are trimmed to their art first (opts.trim, default true; the anchor stays on the same art pixel), so frames
 * drawn on roomy canvases pack tight, and every frame of an animation still shares one cell size and anchor.
 * An EMPTY frame throws (naming the animation and frame): drawing calls take LOCAL coordinates, (0, 0) is the
 * anchor, so a part drawn in buffer coordinates on a bottom-anchored buffer lands outside it and draws nothing.
 * opts.allowEmpty packs empty frames on purpose (a blink-out).
 * Attach points: give an animation `points` (one { name: [dx, dy] } per frame, from the frame's anchor) and each frame
 * carries them in json.frames[key].points (a lantern's flame per frame, for the light that follows it).
 * @param opts pad: empty pixels between cells (default 1); fps: default frame rate (8).
 * @returns The sheet image and its json: json.frames['run_3'] = { x, y, w, h, ox, oy, points? } (cell rect and the
 *   anchor inside it); json.animations.run = { frames: [...names], fps, w, h, ox, oy }.
 */
export function packSheet(anims: Record<string, PixelBuffer[] | { frames: PixelBuffer[]; fps?: number; points?: SheetPoints[] }>, opts: { pad?: number; fps?: number; trim?: boolean; allowEmpty?: boolean } = {}): Image & { json: SheetJson } {
  const pad = opts.pad ?? 1, rows: { name: string; frames: PixelBuffer[]; fps: number; cw: number; ch: number; ox: number; oy: number; y: number; points?: SheetPoints[] }[] = [];
  let W = pad, y = pad;
  for (const [name, a0] of Object.entries(anims)) {
    const a: { frames: PixelBuffer[]; fps?: number; points?: SheetPoints[] } = Array.isArray(a0) ? { frames: a0 } : { ...a0 };
    if (!a.frames || !a.frames.length) throw new Error(`pixel-kit: animation "${name}" has no frames`);
    if (a.points && a.points.length !== a.frames.length) throw new Error(`pixel-kit: animation "${name}" has ${a.frames.length} frames and ${a.points.length} points entries (one per frame)`);
    if (!opts.allowEmpty) a.frames.forEach((f, i) => { if (!f.bounds()) throw new Error(`pixel-kit: frame ${i} of animation "${name}" is empty (${f.w}x${f.h}, anchor ${f.ox},${f.oy}): drawing takes local coordinates, (0, 0) is the anchor, so art drawn from the buffer's top-left on a bottom-anchored buffer falls outside it (opts.allowEmpty packs an empty frame on purpose)`); });
    if (opts.trim !== false) a.frames = a.frames.map((f) => (f.bounds() ? f.trim() : f));
    let l = 0, tp = 0, r = 1, bt = 1;
    for (const f of a.frames) { l = Math.max(l, f.ox); tp = Math.max(tp, f.oy); r = Math.max(r, f.w - f.ox); bt = Math.max(bt, f.h - f.oy); }
    const cw = l + r, ch = tp + bt;
    rows.push({ name, frames: a.frames, fps: a.fps ?? opts.fps ?? 8, cw, ch, ox: l, oy: tp, y, points: a.points });
    W = Math.max(W, pad + a.frames.length * (cw + pad));
    y += ch + pad;
  }
  const img = createImage(W, y), json: SheetJson = { meta: { width: W, height: y, pad, format: 'RGBA8888' }, frames: {}, animations: {} };
  for (const row of rows) {
    const names: string[] = [];
    row.frames.forEach((f, i) => {
      const x = pad + i * (row.cw + pad), key = `${row.name}_${i}`;
      blit(img, f, x + row.ox, row.y + row.oy);
      json.frames[key] = { x, y: row.y, w: row.cw, h: row.ch, ox: row.ox, oy: row.oy };
      if (row.points) json.frames[key].points = row.points[i];
      names.push(key);
    });
    json.animations[row.name] = { frames: names, fps: row.fps, w: row.cw, h: row.ch, ox: row.ox, oy: row.oy };
  }
  return { width: img.width, height: img.height, data: img.data, json };
}

/** auditImage() counts. */
export type ImageAudit = { pixels: number; opaque: number; semiTransparent: number; offPalette: number; colours: number };
/**
 * Check an RGBA image against a palette: counts of opaque, semi-transparent (alpha not 0 / 255) and off-palette
 * pixels, and the number of distinct colours. Finished sprites and baked layers want 0 / 0.
 */
export function auditImage(img: ImageLike, pal: Palette): ImageAudit {
  const d = img.data, seen = new Set<number>(), on = new Set(pal.hexes.slice(1).map((h) => parseInt(h.slice(1), 16)));
  let opaque = 0, semi = 0, off = 0;
  for (let p = 0; p < d.length; p += 4) {
    const a = d[p + 3];
    if (a === 0) continue;
    if (a !== 255) { semi++; continue; }
    opaque++;
    const k = (d[p] << 16) | (d[p + 1] << 8) | d[p + 2];
    seen.add(k);
    if (!on.has(k)) off++;
  }
  return { pixels: d.length >> 2, opaque, semiTransparent: semi, offPalette: off, colours: seen.size };
}

// ======================================================================================= scenery
// Big scenery is built as MASKS (silhouettes, material ids) and coloured with paint(); the helpers below
// draw the shapes that are hard to get right by hand. All take a seeded rng (rng(seed)) so they redraw
// the same every time, and all wrap on a wrapX buffer / mask, so layers stay seamless.

/**
 * Seamless profile of a skyline or ground: the top row y of every buffer column of a `width`-px layer.
 * base +- amp px of fbm lumps (cell = lump size in px), minus `peak` px of ridged noise (mountains; sharp: craggier).
 */
export function heightline(width: number, o: { base?: number; amp?: number; cell?: number; peak?: number; sharp?: boolean; seed?: number; octaves?: number } = {}): Int16Array {
  const { base = 100, amp = 10, cell = 64, peak = 0, sharp = false, seed = 1, octaves = 3 } = o, ys = new Int16Array(width);
  for (let x = 0; x < width; x++) {
    const n = fbm1(x, width, cell, seed, octaves);
    let ridge = peak ? 1 - Math.abs(fbm1(x, width, Math.max(2, cell / 2), seed + 7, 3) * 2 - 1) : 0;
    if (peak && sharp) ridge = Math.pow(ridge, 2.2) + 0.25 * (1 - Math.abs(fbm1(x, width, Math.max(2, cell / 8), seed + 9, 2) * 2 - 1));
    ys[x] = Math.round(base - (n - 0.5) * amp * 2 - ridge * peak);
  }
  return ys;
}
/** Fill a mask with material `v` from each buffer column's y in `ys` (a heightline) down to the bottom row. */
export function fillBelow(mask: Mask, ys: ArrayLike<number>, v = 1): Mask {
  for (let x = 0; x < mask.w; x++) for (let y = Math.max(0, ys[x % ys.length]); y < mask.h; y++) mask.d[y * mask.w + x] = v;
  return mask;
}

/** Conifer silhouette on a mask: tiered sawtooth sides, 1px trunk; foot at local (x, gy), h px tall. */
export function pineMask(m: Mask, x: number, gy: number, h: number, rnd: Rnd, v = 1): Mask {
  h = Math.max(5, Math.round(h));
  const w = Math.max(3, Math.round(h * (0.36 + rnd() * 0.12))), tiers = Math.max(2, Math.round(h / 6));
  m.rect(x, gy - 2, 1, 3, v);
  for (let yy = 0; yy < h - 1; yy++) {
    const t = yy / (h - 1), tt = (t * tiers) % 1;
    const hw = Math.round((0.12 + 0.88 * t) * (0.5 + 0.5 * tt) * w * 0.5 + (rnd() < 0.15 ? 1 : 0));
    m.hline(x - hw, x + hw, gy - h + yy, v);
  }
  return m.set(x, gy - h - 1, v);
}
/** Broadleaf tree silhouette: a trunk under 4-7 overlapping canopy discs (a clumpy crown, not a lollipop). */
export function roundTreeMask(m: Mask, x: number, gy: number, h: number, rnd: Rnd, v = 1): Mask {
  const r0 = Math.max(1.5, h * 0.3), cy = gy - h + r0;
  m.rect(x, Math.round(cy), h > 18 ? 2 : 1, gy - Math.round(cy) + 1, v);
  const n = 3 + ((rnd() * 4) | 0);
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI * 2, d = (0.35 + rnd() * 0.55) * r0;
    m.disc(x + Math.cos(a) * d * 1.3, cy + Math.sin(a) * d * 0.7 + r0 * 0.15, r0 * (0.5 + rnd() * 0.4), v);
  }
  return m.disc(x, cy, r0 * 0.9, v);
}
const angTo = (a: number, b: number) => { const d = b - a; return Math.atan2(Math.sin(d), Math.cos(d)); };
/** Branch options: tips collects the branch ends; spread widens the forks; pull > 0 curls limbs up, < 0 lets them sag. */
export type BranchOpts = { tips?: number[][]; spread?: number; pull?: number };
/**
 * Recursive branch on a mask from (x, y) at angle `ang` (radians, -PI/2 = up), `len` px, `th` px thick, `depth` forks.
 * opts.pull > 0 curls limbs toward the sky (trees), < 0 lets them sag (overhanging boughs; default 0.04);
 * opts.spread widens the forks; opts.tips (an array) collects the branch ends (for leaf clusters).
 * @returns the tips
 */
export function branchMask(m: Mask, x: number, y: number, ang: number, len: number, th: number, depth: number, rnd: Rnd, v = 1, opts: BranchOpts = {}): number[][] {
  const tips = opts.tips || [], spr = opts.spread || 1, pull = opts.pull ?? 0.04;
  const target = pull >= 0 ? -Math.PI / 2 : Math.PI / 2, pk = Math.abs(pull), n = Math.max(2, Math.round(len));
  let cx = x, cy = y;
  for (let i = 0; i < n; i++) {
    ang += (rnd() - 0.5) * 0.42; ang += angTo(ang, target) * pk;
    cx += Math.cos(ang); cy += Math.sin(ang);
    const t = Math.max(1, Math.round(th * (1 - (0.45 * i) / n)));
    if (t <= 1) m.set(cx, cy, v); else m.rect(Math.round(cx - (t - 1) / 2), Math.round(cy), t, 1, v);
  }
  if (depth <= 0 || len < 3) { tips.push([Math.round(cx), Math.round(cy)]); return tips; }
  const kids = 2 + (rnd() < 0.35 ? 1 : 0);
  for (let q = 0; q < kids; q++) {
    const s = (q - (kids - 1) / 2) * (0.55 + rnd() * 0.55) * spr;
    branchMask(m, cx, cy, ang + s + (rnd() - 0.5) * 0.3, len * (0.5 + rnd() * 0.22), Math.max(1, th * 0.62), depth - 1, rnd, v, { tips, spread: Math.max(1, spr * 0.8), pull });
  }
  return tips;
}
/** Bare (leafless or gnarled) tree: root flare plus a branchMask trunk. Returns the branch tips. */
export function bareTreeMask(m: Mask, x: number, gy: number, h: number, rnd: Rnd, v = 1, opts: BranchOpts = {}): number[][] {
  const th = Math.max(1, Math.round(h / 11));
  if (th > 1) { m.rect(x - th, gy - 1, th * 2 + 1, 2, v); m.set(x - th - 1, gy, v); m.set(x + th + 1, gy, v); }
  return branchMask(m, x, gy, -Math.PI / 2 + (rnd() - 0.5) * 0.3, h * 0.42, th, h > 26 ? 4 : 3, rnd, v, { tips: opts.tips, spread: opts.spread || (h > 50 ? 1.6 : 1.15), pull: opts.pull });
}
/**
 * A row of trees standing on a profile `ys` (from heightline): every step[0]..step[1] px a tree of a kind picked by
 * weight from o.kinds ({ pine, round, bare }), o.hmin..o.hmax px tall, sunk o.sink px (default 1) into the ground.
 * @returns branch tips of the bare trees
 */
export function forest(m: Mask, ys: ArrayLike<number>, rnd: Rnd, o: { kinds?: Record<string, number>; v?: number; step?: [number, number]; hmin?: number; hmax?: number; sink?: number } = {}): number[][] {
  const kinds = o.kinds || { pine: 1, round: 1 }, v = o.v ?? 1, step = o.step || [4, 10], hmin = o.hmin ?? 6, hmax = o.hmax ?? 14, tips: number[][] = [];
  const total = Object.values(kinds).reduce((a, b) => a + b, 0);
  for (let x = rnd() * step[0]; x < m.w; x += step[0] + rnd() * (step[1] - step[0])) {
    const xi = Math.round(x), gy = ys[wrapI(xi, ys.length)] + (o.sink ?? 1) - m.oy, h = hmin + rnd() * (hmax - hmin), lx = xi - m.ox;
    let r = rnd() * total, kind = 'pine';
    for (const [k, wgt] of Object.entries(kinds)) { r -= wgt; if (r <= 0) { kind = k; break; } }
    if (kind === 'round') roundTreeMask(m, lx, gy, h, rnd, v);
    else if (kind === 'bare') bareTreeMask(m, lx, gy, h, rnd, v, { tips });
    else pineMask(m, lx, gy, h, rnd, v);
  }
  return tips;
}

/**
 * A cloud bank on a mask: a row of overlapping puffs (biggest in the middle) with crown puffs, a soft base with
 * rounded ends and a wandering underside, narrow slots closed, and optional thin trailing wisps. len = bank
 * width, r0 = puff radius (px). Colour it with shadeClouds.
 * r0 is raised to opts.minR (default 8): at 320x180, puffs of 4-6 px shade into thin dithered strips (the rim, the
 * lite band and the dithered underside leave no body). For a small far bank, lower minR on purpose and check it at 4x.
 */
export function cloudMask(m: Mask, cx: number, cy: number, len: number, r0: number, rnd: Rnd, opts: { minR?: number; wisps?: boolean } = {}): Mask {
  r0 = Math.max(r0, opts.minR ?? 8);
  const n = Math.max(3, Math.round(len / (r0 * 0.8)));
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n, x = cx - len / 2 + u * len + (rnd() - 0.5) * r0 * 0.5;
    const r = Math.max(1.5, r0 * (0.28 + 0.72 * Math.pow(Math.sin(Math.PI * u), 0.8)) * (0.7 + rnd() * 0.6));
    m.disc(x, cy - r * 0.6, r, 1);
    if (r > 3 && rnd() < 0.5) m.disc(x + r * 0.5, cy - r * 1.05, r * 0.55, 1);
  }
  const hb = len * (0.3 + rnd() * 0.14), sd = Math.round(rnd() * 1000);
  for (let x = Math.round(cx - hb); x <= cx + hb; x++) {
    const u = (x - cx) / hb, e = Math.sqrt(Math.max(0, 1 - u * u));
    m.vline(x, Math.round(cy - 2 - r0 * 0.5 * e), cy - 3 + Math.round(e * (2.5 + r0 * 0.2) + (noise1(x / 11, 1 << 20, sd) - 0.5) * 5 * e), 1);
  }
  const fillL: number[] = [];
  for (let y = Math.round(cy - r0 * 0.4); y <= cy + 5; y++) for (let x = Math.round(cx - len / 2 - r0); x <= cx + len / 2 + r0; x++) {
    if (m.get(x, y)) continue;
    if ((m.get(x - 1, y) || m.get(x - 2, y)) && (m.get(x + 1, y) || m.get(x + 2, y)) && (m.get(x, y - 1) || m.get(x, y - 2))) fillL.push(x, y);
  }
  for (let i = 0; i < fillL.length; i += 2) m.set(fillL[i], fillL[i + 1], 1);
  if (opts.wisps) for (let i = 0; i < 2; i++) {
    const wy = Math.round(cy + 2 + i * 2 + rnd() * 2), wl = len * (0.3 + rnd() * 0.5), wx = cx - len * 0.5 + rnd() * len * 0.5;
    m.hline(wx, wx + wl, wy, 1);
    if (rnd() < 0.6) m.hline(wx + wl * 0.2, wx + wl * 0.7, wy - 1, 1);
  }
  return m;
}
/**
 * Colour a cloud mask: lit `rim` on top, a `lite` crown band that dithers into the `body`, a lit left edge, an
 * optional `dark` belly, and a see-through dithered underside (no hard bottom line). Use colours a step or two
 * above the sky behind them. opts.fade = rows of dithered underside (default 3).
 */
export function shadeClouds(buf: PixelBuffer, m: Mask, o: { rim: Colour; lite: Colour; body: Colour; dark?: Colour; fade?: number }): PixelBuffer {
  const w = m.w, h = m.h, fr = o.fade || 3, pal = buf.pal;
  const rim = pal.id(o.rim), lite = pal.id(o.lite), body = pal.id(o.body), dark = o.dark ? pal.id(o.dark) : 0;
  const md = (x: number, y: number) => (y < 0 || y >= h ? 0 : m.d[y * w + wrapI(x, w)]);
  for (let x = 0; x < w; x++) {
    let y = 0;
    while (y < h) {
      if (!m.d[y * w + x]) { y++; continue; }
      const ys = y; while (y < h && m.d[y * w + x]) y++;
      const ye = y - 1, run = ye - ys + 1;
      for (let yy = ys; yy <= ye; yy++) {
        const dt = yy - ys, db = ye - yy;
        if (run > 2 && db < fr && !dither(x, yy, Math.round(((db + 1) * 16) / (fr + 1)))) continue;
        if (run <= 2 && !dither(x, yy, 9)) continue;
        let c = body;
        if (dt === 0) c = run <= 2 ? lite : rim;
        else if (dt === 1) c = lite;
        else if (dt === 2) c = dither(x, yy, 8) ? lite : body;
        else if (dt === 3) c = dither(x, yy, 3) ? lite : body;
        else if (!md(x - 1, yy)) c = lite;
        if (dark && db < fr + 2 && dt > 3 && dither(x, yy, 8)) c = dark;
        buf.d[yy * w + x] = c;
      }
    }
  }
  return buf;
}

/** A star stars() drew: its position, kind (0 dim .. 2 bright) and twinkle phase. */
export type Star = { x: number; y: number; kind: number; phase: number };
/**
 * Scatter stars over the top of a buffer (densest high up): most are 1px `colors[0]`, some `colors[1]`, a few
 * bright `colors[2]` with a dim plus around them. Returns them ({ x, y, kind 0..2, phase }) for twinkling per frame.
 * @param o yMax: fraction of the height (0.6)
 */
export function stars(buf: PixelBuffer, n: number, seed: number, o: { colors: Colour[]; yMax?: number; bright?: number; mid?: number }): Star[] {
  const r = rng(seed), out: Star[] = [], c = o.colors.map((k) => buf.pal.id(k)), yMax = o.yMax ?? 0.6, br = o.bright ?? 0.06, mid = o.mid ?? 0.32;
  for (let i = 0; i < n; i++) {
    const roll = r(), x = Math.floor(r() * buf.w) - buf.ox, y = Math.round(Math.pow(r(), 1.4) * buf.h * yMax) - buf.oy;
    const kind = roll < br ? 2 : roll < br + mid ? 1 : 0;
    buf.set(x, y, c[Math.min(kind, c.length - 1)]);
    if (kind === 2 && c.length > 1) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) buf.setIf(x + dx, y + dy, c[0]);
    out.push({ x, y, kind, phase: r() * 100 });
  }
  return out;
}

/**
 * A lit sphere (moon, sun, planet) centred on local (cx, cy), radius r, shaded along `ramp` (dark -> light) by a
 * light direction, with crisp-edged darker patches (maria), craters with lit inner rims, a bright limb crescent
 * and an optional dithered halo. Values snap to whole ramp colours with a narrow checker between bands.
 * @param ramp 5-7 colours, dark -> light; the darkest should sit a step above the sky.
 * @param o light: [x, y, z] toward the light (default upper left); patches: noise threshold, 1 = none (default 0.56);
 *   halo: [inner, outer] colours (one or two steps above the sky); haloR: halo width in px (default r * 0.55).
 */
export function orb(buf: PixelBuffer, cx: number, cy: number, r: number, ramp: Colour[], o: { light?: number[]; seed?: number; patches?: number; craters?: number; halo?: Colour[]; haloR?: number } = {}): PixelBuffer {
  const ids = ramp.map((c) => buf.pal.id(c)), seed = o.seed ?? 1, rr = rng(seed);
  const L0 = o.light || [-0.62, -0.42, 0.66], ln = Math.hypot(...L0), L = L0.map((v) => v / ln);
  if (o.halo) {
    const pad = o.haloR ?? Math.round(r * 0.55) + 4, [h1, h2] = o.halo.map((c) => buf.pal.id(c));
    for (let y = Math.floor(cy - r - pad); y <= cy + r + pad; y++) for (let x = Math.floor(cx - r - pad); x <= cx + r + pad; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d <= r + 0.5 || d >= r + pad) continue;
      const t = (d - r) / pad;
      if (h2 && t < 0.18 && dither(x, y, Math.round(10 * (1 - t / 0.18)))) buf.set(x, y, h2);
      else if (dither(x, y, Math.round(13 * Math.pow(1 - t, 1.6)))) buf.set(x, y, h1);
    }
  }
  const craters: { x: number; y: number; r: number }[] = [], nc = o.craters ?? 4 + Math.round(r / 6);
  for (let i = 0; i < nc; i++) { const a = rr() * Math.PI * 2, q = Math.sqrt(rr()) * r * 0.72; craters.push({ x: cx + Math.cos(a) * q, y: cy + Math.sin(a) * q, r: 1.3 + rr() * r * 0.13 }); }
  const top = ids.length - 1, mid = top * 0.46, span = top * 0.26, patch = o.patches ?? 0.56;
  for (let y = Math.floor(cy - r - 1); y <= cy + r + 1; y++) for (let x = Math.floor(cx - r - 1); x <= cx + r + 1; x++) {
    const d = Math.hypot(x - cx, y - cy);
    if (d > r + 0.4) continue;
    const nx = (x - cx) / r, ny = (y - cy) / r, nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)), l = nx * L[0] + ny * L[1] + nz * L[2];
    let v = mid + span * l;
    const n = noise2(x / (r * 0.42), y / (r * 0.42), 1 << 20, seed) * 0.7 + noise2(x / (r * 0.2), y / (r * 0.2), 1 << 20, seed + 3) * 0.3;
    if (n > patch) v -= top * 0.15;
    for (const c of craters) {
      const dd = Math.hypot(x - c.x, y - c.y);
      if (dd < c.r + 0.4) { v -= top * 0.1; if (dd > c.r - 1) v += (x - c.x) * L[0] + (y - c.y) * L[1] < 0 ? top * 0.17 : -top * 0.03; }
    }
    if (d > r - 1.2 && l > 0.25) v = Math.max(v, top * 0.77 + (l > 0.6 ? top * 0.13 : 0));
    else if (d > r - 2.2 && l > 0.45) v += top * 0.08;
    if (d > r - 0.7 && l < 0) v -= top * 0.08;
    v = Math.min(top - 0.001, Math.max(0, v));
    const i = Math.floor(v), f = v - i;
    buf.set(x, y, ids[Math.min(top, f > 0.58 || (f > 0.45 && ((x + y) & 1) === 0) ? i + 1 : i)]);
  }
  return buf;
}

/** A vine's colours: stem, leaf body, lit leaf top, and the darker pair for its lower half. */
export type VineColours = { stem: Colour; leaf: Colour; hi: Colour; deep?: Colour; deepHi?: Colour };
/**
 * A hanging vine from local (x, y) down `len` px: a gently wavy 1px stem with leaf clusters alternating left /
 * right every 2-3 px, darker leaves on the lower half, a tuft at the top. Each cluster is a 3-5 px two-tone
 * shape (LEAF_CLUSTERS: a lit top over a darker body; on the side away from the light both tones drop a step),
 * so the vine reads as foliage, not a bare stem. opts.leaves 'small' draws the old 1-2 px leaves.
 * opts.on(x, y) limits growth (e.g. only over stone: (x, y) => mask.get(x, y) === 2). opts.light: 'left' (default) | 'right'.
 */
export function vine(buf: PixelBuffer, x: number, y: number, len: number, rnd: Rnd, cols: VineColours, opts: { on?: (x: number, y: number) => boolean; leaves?: string; light?: 'left' | 'right' } = {}): PixelBuffer {
  const on = opts.on || (() => true), L = Math.round(len), ph = rnd() * 6;
  let side = rnd() < 0.5 ? -1 : 1, next = 1 + Math.round(rnd() * 2);
  if (opts.leaves !== 'small') {
    const lit = opts.light === 'right' ? 1 : -1;
    for (let j = 0; j < L; j++) {
      const sx = x + Math.round(Math.sin(j / 4.5 + ph) * 0.9), yy = y + j;
      if (!on(sx, yy)) break;
      buf.set(sx, yy, cols.stem);
      if (j !== next) continue;
      const deep = j > L * 0.55, shapes = deep ? LEAF_CLUSTERS.slice(2) : LEAF_CLUSTERS, shp = shapes[Math.floor(rnd() * shapes.length)];
      const away = side !== lit;                                          // the side away from the light: one step darker
      const hiC = deep ? cols.deepHi ?? cols.leaf : cols.hi, loC = deep ? cols.deep ?? cols.leaf : cols.leaf;
      const top = away ? loC : hiC, body = away ? cols.deep ?? loC : loC;
      for (const [dx, dy, tone] of shp) { const px = sx + dx * side, py = yy + dy; if (on(px, py)) buf.set(px, py, tone ? top : body); }
      side = rnd() < 0.85 ? -side : side; next = j + 2 + (rnd() < 0.4 ? 1 : 0);
    }
    buf.set(x, y, cols.leaf);
    if (on(x + 1, y)) buf.set(x + 1, y, cols.hi);
    if (on(x - 1, y)) buf.set(x - 1, y, cols.leaf);
    return buf;
  }
  for (let j = 0; j < L; j++) {
    const sx = x + Math.round(Math.sin(j / 4.5 + ph) * 0.9), yy = y + j;
    if (!on(sx, yy)) break;
    const deep = j > L * 0.55, body = deep ? cols.deep ?? cols.leaf : cols.leaf, hi = deep ? cols.deepHi ?? cols.leaf : cols.hi;
    buf.set(sx, yy, cols.stem);
    if (j === next) {
      if (on(sx + side, yy)) buf.set(sx + side, yy, body);
      if (on(sx + side * 2, yy) && rnd() < 0.7) buf.set(sx + side * 2, yy, body);
      if (on(sx + side, yy - 1)) buf.set(sx + side, yy - 1, side < 0 ? hi : body);
      if (side > 0 && on(sx, yy - 1)) buf.set(sx, yy - 1, hi);
      side = -side; next = j + 3 + (rnd() < 0.5 ? 1 : 0);
    }
  }
  buf.set(x, y, cols.leaf);
  if (on(x + 1, y)) buf.set(x + 1, y, cols.hi);
  return buf;
}
/** Leaf clusters for vine(), right of the stem (mirrored on the left): [dx, dy, tone], tone 1 = lit top, 0 = body. 3-5 px each. */
export const LEAF_CLUSTERS: [number, number, number][][] = [
  [[1, -1, 1], [2, -1, 1], [1, 0, 0], [2, 0, 0], [3, 0, 0]],   // broad (5)
  [[1, 0, 1], [2, -1, 1], [2, 0, 0], [1, 1, 0], [2, 1, 0]],    // mid (5)
  [[1, -1, 1], [1, 0, 0], [2, 0, 0], [2, 1, 0]],               // small (4)
  [[1, 0, 1], [2, 0, 1], [2, 1, 0], [3, 1, 0]],                // droopy (4)
  [[1, 0, 1], [1, 1, 0], [2, 1, 0]],                           // bud (3)
];
/**
 * Hang `n` vines from the top edge of mask material `mv` (only where the edge is at least 3px wide), each
 * opts.len = [min, max] px long and growing only over that material. opts.yMin / yMax bound where they start.
 */
export function hangVines(buf: PixelBuffer, mask: Mask, mv: number, n: number, rnd: Rnd, cols: VineColours, opts: { len?: [number, number]; yMin?: number; yMax?: number } = {}): PixelBuffer {
  const [lo, hi] = opts.len || [6, 16], yMin = opts.yMin ?? -mask.oy, yMax = opts.yMax ?? mask.h - mask.oy;
  const on = (x: number, y: number) => mask.get(x, y) === mv;
  for (let i = 0, tries = 0; i < n && tries < n * 12; tries++) {
    const vx = Math.floor(rnd() * mask.w) - mask.ox;
    let y = yMin;
    while (y < yMax && !on(vx, y)) y++;
    if (y >= yMax || on(vx, y - 1) || !on(vx - 1, y) || !on(vx + 1, y)) continue;
    vine(buf, vx, y, lo + rnd() * (hi - lo), rnd, cols, { on }); i++;
  }
  return buf;
}

/**
 * A grass tuft whose roots sit on local (x, y): 3-6 blades fanning out, each springing from a dark root and ending
 * in a bright tip (tall blades lean). Grow tufts in patches along lit top edges, not evenly sprinkled.
 * @param opts h: tallest blade (default 4)
 */
export function tuft(buf: PixelBuffer, x: number, y: number, rnd: Rnd, cols: { root: Colour; blade: Colour; tip: Colour }, opts: { h?: number; blades?: number } = {}): PixelBuffer {
  const hmax = opts.h ?? 4, n = opts.blades ?? 3 + Math.floor(rnd() * 3);
  for (let b = 0; b < n; b++) {
    const off = Math.round((b - (n - 1) / 2) * 0.9), h = Math.max(2, Math.round(hmax * (0.55 + rnd() * 0.45) * (1 - Math.abs(off) * 0.15)));
    const lean = off === 0 ? (rnd() < 0.5 ? -1 : 1) * (rnd() < 0.5 ? 1 : 0) : Math.sign(off);
    for (let j = 0; j < h; j++) {
      const bx = x + off + (j >= h * 0.55 ? lean : 0);
      buf.set(bx, y - j, j === 0 ? cols.root : j === h - 1 ? cols.tip : cols.blade);
    }
  }
  return buf;
}

/**
 * A drifting fog band: `color` dithered (level 0..16 at its thickest) over rows y..y+h of a (usually its own,
 * wrapX) buffer, lumpy along x (fbm with lumps of opts.cell px, default 64) and densest in its middle rows.
 * opts.color2 / level2: a denser core in a second colour. Draw it on its own layer to let it drift.
 */
export function fogBand(buf: PixelBuffer, y: number, h: number, color: Colour, level: number, opts: { color2?: Colour; level2?: number; seed?: number; cell?: number } = {}): PixelBuffer {
  const c = buf.pal.id(color), c2 = opts.color2 ? buf.pal.id(opts.color2) : 0, seed = opts.seed ?? 1, cell = opts.cell || 64;
  for (let x = 0; x < buf.w; x++) {
    const thick = Math.min(1.2, Math.max(0, (fbm1(x, buf.w, cell, seed, 3) - 0.28) * 1.9));
    for (let r = 0; r < h; r++) {
      const p = Math.sin((Math.PI * (r + 0.5)) / h), yy = y + r + buf.oy;
      if (yy < 0 || yy >= buf.h) continue;
      if (c2 && opts.level2 && dither(x, yy, Math.round(opts.level2 * Math.pow(p, 3) * thick * thick))) buf.d[yy * buf.w + x] = c2;
      else { const lv = Math.round(level * Math.pow(p, 1.5) * thick); if (lv > 0 && dither(x, yy, lv)) buf.d[yy * buf.w + x] = c; }
    }
  }
  return buf;
}

/** A light shaft: x at the top row, w px wide, slope = px sideways per row, len rows long. */
export type Beam = { x: number; w: number; slope: number; len: number };
/**
 * Light shafts (moon or sun beams): slanted bands of `color` dithered at most `level`, thinning toward their edges
 * and their far end. beams = [{ x, w, slope, len }] (x at the top row, slope = px sideways per row).
 * opts.ox / oy shift the dither (pass a frame offset to make them shimmer); opts.rampIn: rows over which a shaft
 * fades in from the top (default 44).
 */
export function shafts(buf: PixelBuffer, beams: Beam[], color: Colour, level: number, opts: { ox?: number; oy?: number; rampIn?: number } = {}): PixelBuffer {
  const c = buf.pal.id(color), ox = opts.ox || 0, oy = opts.oy || 0, ramp = opts.rampIn ?? 44;
  for (const bm of beams) for (let y = 0; y < buf.h; y++) {
    const fy = Math.max(0, 1 - y / bm.len) * Math.min(1, y / ramp);
    if (fy <= 0) continue;
    const x0 = bm.x + y * bm.slope;
    for (let x = Math.floor(x0); x < x0 + bm.w; x++) {
      const lv = Math.round(level * fy * Math.min(1, Math.min(x - x0, x0 + bm.w - x) / 4));
      if (lv > 0 && dither(x + ox, y + oy, lv)) buf.set(x - buf.ox, y - buf.oy, c);
    }
  }
  return buf;
}

/**
 * Masonry texture for paint()'s `tex`: mortar `alt` on every opts.rowH-th row (default 4, dithered at
 * opts.mortar/16, default 10) and on staggered head joints every opts.brick px (default 6, about half of them).
 */
export function courses(alt: Colour, opts: { rowH?: number; brick?: number; seed?: number; mortar?: number } = {}): (x: number, y: number) => Colour {
  const rowH = opts.rowH || 4, brick = opts.brick || 6, seed = opts.seed ?? 1, mortar = opts.mortar ?? 10, half = brick >> 1;
  return (x, y) => {
    const row = Math.floor(y / rowH), ry = wrapI(y, rowH);
    if (ry === 0) return dither(x, y, mortar) ? alt : 0;
    return wrapI(x + (row & 1) * half, brick) === 0 && hash2(Math.floor((x + (row & 1) * half) / brick), row, seed) < 0.5 ? alt : 0;
  };
}

/**
 * A lit window at local (x, y), w x h: glass in the light's ramp (a darker top row, a bright candle pixel at the
 * bottom-left), an optional frame cross, and warm spill on the wall row below.
 * @param o lit false draws the dark (off) glass; arch rounds the top corners into `wall`.
 */
export function litWindow(buf: PixelBuffer, x: number, y: number, w: number, h: number, cols: { glass: Colour; top?: Colour; candle?: Colour; frame?: Colour; spill?: Colour; off?: Colour }, o: { lit?: boolean; arch?: boolean; wall?: Colour } = {}): PixelBuffer {
  if (o.lit === false) buf.rect(x, y, w, h, cols.off ?? cols.frame ?? null);
  else {
    if (cols.spill) for (let xx = x; xx < x + w; xx++) buf.setIf(xx, y + h, cols.spill);
    buf.rect(x, y, w, h, cols.glass);
    if (cols.top && h >= 3) buf.hline(x, x + w - 1, y, cols.top);
    if (cols.candle) buf.set(x, y + h - 1, cols.candle);
    if (cols.frame && w >= 3 && h >= 4) { buf.vline(x + (w >> 1), y, y + h - 1, cols.frame); buf.hline(x, x + w - 1, y + (h >> 1), cols.frame); }
  }
  if (o.arch && o.wall != null && w >= 2 && h >= 3) { buf.set(x, y, o.wall); buf.set(x + w - 1, y, o.wall); }
  return buf;
}

/**
 * Frame index of an animation at time t (seconds): floor(t * fps) mod n. Pixel art changes pose at 6-12 fps even in a 60 Hz loop.
 * o.mode 'pingpong' plays frames 0 to n - 1 and back (0 1 2 1 0 1 ...: 2n - 2 steps per cycle). o.clip: the length in seconds of
 * a looping clip the animation must close in: the fps is nudged to the nearest whole number of cycles in it (at least
 * one), so frameAt(clip, ...) equals frameAt(0, ...) (8 fps x 3 frames in a 2 s clip runs 5 cycles at 7.5 fps).
 */
export function frameAt(t: number, fps: number, n: number, o: { mode?: 'loop' | 'pingpong'; clip?: number } = {}): number {
  if (!(n >= 1)) throw new Error(`pixel-kit: frameAt needs at least one frame (n = ${n})`);
  const len = o.mode === 'pingpong' && n > 1 ? 2 * n - 2 : n;
  let f = fps, eps = 0;
  if (o.clip != null) {
    if (!(o.clip > 0)) throw new Error(`pixel-kit: frameAt clip must be a length above 0 seconds (got ${o.clip})`);
    f = (Math.max(1, Math.round((o.clip * fps) / len)) * len) / o.clip;
    eps = 1e-9;                                                          // t = k / fps sampled in floating point
  }
  const k = wrapI(Math.floor(t * f + eps), len);
  return k < n ? k : len - k;
}

// ===================================================================================== particles

/**
 * Frames of a particle that ages by stepping DOWN a colour ramp (never by alpha): frame k uses the k-th colour,
 * shapes shrink as they cool, and the last frames thin out through an ordered dither. Anchor = the centre.
 * @param o colors: light -> dark, e.g. ['ember7', 'ember6', 'ember5', 'ember4', 'ember3']; size: px of a 'square' at birth.
 */
export function particleFrames(pal: Palette, o: { colors: Colour[]; shape?: 'dot' | 'square' | 'plus' | 'star'; size?: number; frames?: number }): PixelBuffer[] {
  const cols = o.colors, n = o.frames || cols.length, shape = o.shape || 'dot', size = o.size || (shape === 'square' ? 3 : 1), out: PixelBuffer[] = [];
  for (let f = 0; f < n; f++) {
    const k = f / n, c = cols[Math.min(cols.length - 1, Math.floor(k * cols.length))];
    const c2 = cols[Math.min(cols.length - 1, 1 + Math.floor(k * cols.length))];
    const R = Math.max(2, Math.ceil(size / 2)), b = new PixelBuffer(pal, 2 * R + 1, 2 * R + 1, { ox: R, oy: R });
    if (shape === 'square') {
      const s = Math.max(1, Math.round(size * (1 - k * 0.7))), h = s >> 1;
      for (let y = -h; y < s - h; y++) for (let x = -h; x < s - h; x++) if (k < 0.7 || s === 1 || dither(x, y, 8)) b.set(x, y, c);
    } else if (shape === 'star' || shape === 'plus') {
      if (k < 0.55 || shape === 'plus') { for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { if (k < 0.75) b.set(dx, dy, c2); if (shape === 'star' && k < 0.2) b.set(dx * 2, dy * 2, c2); } }
      b.set(0, 0, c);
    } else b.set(0, 0, c);
    out.push(b);
  }
  return out;
}
/** Colour of a live particle at age k = t / life (0..1) on a light -> dark ramp of colours. */
export function particleColor<C>(colors: C[], k: number): C {
  if (!colors.length) throw new Error('pixel-kit: particleColor needs at least one colour');
  return colors[Math.min(colors.length - 1, Math.max(0, Math.floor(k * colors.length)))];
}
/** Should a particle still be drawn at age k? After `from` (default 0.7) it drops out pixel by pixel on an ordered dither instead of fading. */
export function particleAlive(k: number, x: number, y: number, from = 0.7): boolean { return k < from ? true : k >= 1 ? false : dither(x, y, Math.round(16 * (1 - (k - from) / (1 - from)))); }

// ========================================================================= dither-first light and air
// Every soft transition is an ordered pattern between ADJACENT ramp colours at clean levels (4 / 8 / 12 of 16).
// The dither style (setDitherStyle) sets how far each pattern reaches; 'none' turns them into hard steps.

/**
 * The classic dithered cast-shadow profile at distance ds (px from the caster) for a shadow of `reach` px (11 at
 * 320x180; ds is rescaled for other reaches): 2 steps out to ds 3; then 1 step plus a second on an ordered pattern at
 * round((12 - ds) * 1.7)/16 out to ds 6; then 1 step on that pattern alone out to ds 11.
 * @returns [whole steps, level 0..16 of one more step]
 */
export function shadowLevel(ds: number, reach = 11): [number, number] {
  const u = (ds * 11) / Math.max(1, reach);
  if (u > 11) return [0, 0];
  const l = Math.max(0, Math.min(16, Math.round((12 - u) * 1.7)));
  return u <= 3 ? [2, 0] : u <= 6 ? [1, l] : [0, l];
}
/**
 * castShadow() options. map: the one-step-darker map (default pal.darkMap(1), which follows each ramp's `shadow`
 * link); receive: only darken where this mask (same size) is non-empty, e.g. the back wall; core: px of full shadow
 * (linear; default 30% of reach).
 */
export type ShadowOpts = { reach?: number; steps?: number; core?: number; light?: 'left' | 'right'; map?: MapSpec; receive?: Mask; profile?: 'classic' | 'linear' };
/**
 * Dithered cast shadow: opaque pixels of `buf` below a caster (straight down) or down-and-away from the light
 * (down-right for a light on the left) step darker along their ramps. o.profile (default from the style):
 * 'classic' (heavy) = shadowLevel(): 2 steps to ds 3, a 1-2 step pattern to ds 6, a 0-1 step pattern to ds 11;
 * 'linear' (light, none) = `steps` (default 2) right under the caster, then quarter steps (2 -> 1.75 -> ... -> 0.25)
 * out to the reach (heavy 11 px, light 8, none 6 in hard steps). Casters are never darkened.
 * @param casters same size as buf; its non-empty cells throw the shadow.
 */
export function castShadow(buf: PixelBuffer, casters: Mask, o: ShadowOpts = {}): PixelBuffer {
  if (casters.w !== buf.w || casters.h !== buf.h) throw new Error('pixel-kit: castShadow needs a caster mask of the buffer size');
  const S = inStyle(), W = buf.w, H = buf.h, reach = o.reach ?? S.shadowReach, maxS = o.steps ?? 2, dk = buf.pal.toMap(o.map ?? -1);
  const dir = o.light === 'right' ? -1 : 1, core = o.core ?? Math.max(1, Math.round(reach * 0.3)), cm = casters.d, rv = o.receive ? o.receive.d : null;
  const classic = (o.profile ?? S.shadowProfile) === 'classic', tbl: [number, number][] = [];
  for (let ds = 0; ds <= reach; ds++) {
    if (classic) { const [s, l] = shadowLevel(ds, reach); tbl.push(S.dither ? [s, l] : [s + (l >= 8 ? 1 : 0), 0]); continue; }
    const f = ds <= core ? 1 : Math.max(0, (reach + 1 - ds) / (reach + 1 - core)), dark = maxS * f;
    if (!S.dither) { tbl.push([Math.round(dark), 0]); continue; }
    const q = Math.round(dark * 4) / 4, s = Math.floor(q);
    tbl.push([s, Math.round((q - s) * 16)]);
  }
  let pu = new Uint16Array(W).fill(999), pd = new Uint16Array(W).fill(999);
  for (let y = 0; y < H; y++) {
    const cu = new Uint16Array(W), cd = new Uint16Array(W);
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let a = 999, b = 999;
      if (y > 0) {
        a = cm[i - W] ? 1 : Math.min(999, pu[x] + 1);
        let xs = x - dir;
        if (buf.wrapX) xs = wrapI(xs, W);
        if (xs >= 0 && xs < W) b = cm[(y - 1) * W + xs] ? 1 : Math.min(999, pd[xs] + 1);
      }
      cu[x] = a; cd[x] = b;
      if (cm[i] || !buf.d[i] || (rv && !rv[i])) continue;
      const ds = Math.min(a, b + 1);
      if (ds > reach) continue;
      const [s, l] = tbl[ds], n = s + (l && dither(x, y, l) ? 1 : 0);
      let c = buf.d[i];
      for (let k = 0; k < n; k++) c = dk[c];
      buf.d[i] = c;
    }
    pu = cu; pd = cd;
  }
  return buf;
}

/**
 * Dithered distance fade: push a far layer `amount` applications of `map` toward the haze (a depth map such as
 * pal.mixMap('haze1', 0.5), or a number of steps). The fractional part is an ordered pattern at a clean level, so
 * 1.5 = one full application plus every other pixel a second. Grade it down the layer with o.y0 / o.y1 / o.to
 * (`amount` at local row y0, o.to at y1 and below: a ridge fading into the haze at its foot). Style 'none' rounds.
 */
export function distanceFade(buf: PixelBuffer, map: MapSpec, amount = 1, o: { y0?: number; y1?: number; to?: number; skip?: ColourSet } = {}): PixelBuffer {
  const m = buf.pal.toMap(map), skip = o.skip ? buf.pal.ids(o.skip) : null, graded = o.y1 != null, y0 = o.y0 ?? 0, y1 = o.y1 ?? 0, to = o.to ?? amount, S = inStyle();
  for (let y = 0; y < buf.h; y++) {
    const ly = y - buf.oy, t = graded ? Math.max(0, Math.min(1, (ly - y0) / Math.max(1, y1 - y0))) : 0, a = amount + (to - amount) * t;
    const k = Math.floor(a), lvl = S.dither ? cleanLevel((a - k) * 16) : (a - k >= 0.5 ? 16 : 0);
    for (let x = 0; x < buf.w; x++) {
      const i = y * buf.w + x;
      if (!buf.d[i] || (skip && skip.has(buf.d[i]))) continue;
      const n = k + (lvl && (lvl >= 16 || dither(x, y, lvl)) ? 1 : 0);
      let c = buf.d[i];
      for (let q = 0; q < n; q++) c = m[c];
      buf.d[i] = c;
    }
  }
  return buf;
}

/** A mist band for mistBands(): rows y..y+h, its colour and peak level; all: over empty cells too. */
export type MistBand = { y: number; h: number; color: Colour; level?: number; all?: boolean };
/**
 * Mist bands baked into a layer, dither-first: each band { y, h, color, level, all } lays `color` over the layer's
 * opaque pixels (all: over empty cells too) on an ordered pattern at clean levels: `level` (default 8) in its middle
 * third and half of it (snapped to 4 / 8 / 12) in the outer thirds, so it has crisp pattern steps and no stray dots.
 * Use a colour one ramp step from what it covers. Style 'none' draws only the middle third, solid, when level >= 8.
 */
export function mistBands(buf: PixelBuffer, bands: MistBand | MistBand[]): PixelBuffer {
  const S = inStyle();
  for (const b of listOf(bands)) {
    const c = buf.pal.id(b.color), L = cleanLevel(b.level ?? 8), Lh = cleanLevel(L / 2), h = Math.max(1, b.h | 0);
    for (let r = 0; r < h; r++) {
      const third = r * 3 < h ? 0 : r * 3 < 2 * h ? 1 : 2, l = third === 1 ? L : Lh, yy = b.y + r + buf.oy;
      if (yy < 0 || yy >= buf.h || !l) continue;
      if (!S.dither && (third !== 1 || L < 8)) continue;
      for (let x = 0; x < buf.w; x++) {
        const i = yy * buf.w + x;
        if ((b.all || buf.d[i]) && (!S.dither || l >= 16 || dither(x, yy, l))) buf.d[i] = c;
      }
    }
  }
  return buf;
}

/** Clean band presets for glow({ bands }): 25 / 50 / 75 / 100% rings, densest in the middle. */
export const GLOW_BANDS: Record<string, [number, number][]> = {
  /** a lamp: solid heart, then 75 / 50 / 25% rings */
  lamp: [[0.25, 16], [0.5, 12], [0.75, 8], [1, 4]],
  /** a soft halo: 50 / 25% rings only */
  halo: [[0.5, 8], [1, 4]],
  /** a candle: small solid heart and one 50% ring (the 'light' style's lamp) */
  candle: [[0.4, 16], [1, 8]],
};

// ======================================================================================= masonry

/**
 * blocks() options. ramp: dark -> light (at least 3 colours); face: ramp index of an average face (default the
 * middle); noise: spread of face indices (default 1); chip / proud / sunk / missing / pits: shares of blocks
 * (0.35 / 0.08 / 0.1 / 0.04 / 0.25); v: with a mask area, the cells equal to it (default any non-empty cell);
 * blockIds: a Uint16Array or Uint32Array of the buffer's size (w * h, buffer cells) that gets each block's number
 * (1, 2, ...) on its face pixels and 0 on joints, chips, gaps and the backing: the layout, for per-block shading.
 */
export type BlocksOpts = {
  ramp: Colour[]; joint?: Colour; backing?: Colour; face?: number; noise?: number; courseH?: [number, number];
  blockW?: [number, number]; seed?: number; chip?: number; proud?: number; sunk?: number; missing?: number; pits?: number;
  light?: 'left' | 'right'; v?: number; blockIds?: Uint16Array | Uint32Array;
};
/**
 * Masonry blocks over a region: irregular courses (heights from o.courseH, widths from o.blockW, a running bond
 * that changes every course), each block a face colour from `ramp` (dark -> light) with a lit top row and lit side
 * (one step up), a darker bottom row and shaded side, chipped corners (the top-left chip keeps a highlight), some
 * blocks proud (a step lighter, their joints in deep shadow) or sunk (a step darker, top in shadow), some missing
 * over the dark `backing`, and 1 px joints.
 * @param area a local rectangle, or a mask of the buffer's size (cells equal to o.v, or any non-empty cell); the
 *   courses start at the area's top row (a mask's first row with a cell in it), so they line up with a cap line there.
 */
export function blocks(buf: PixelBuffer, area: Rect | Mask, o: BlocksOpts): PixelBuffer {
  const pal = buf.pal, R = o.ramp.map((c) => pal.id(c)), n = R.length, W = buf.w, H = buf.h;
  if (n < 3) throw new Error('pixel-kit: blocks needs a ramp of at least 3 colours');
  const joint = o.joint != null ? pal.id(o.joint) : R[0], backing = o.backing != null ? pal.id(o.backing) : pal.darker(joint);
  const seed = o.seed ?? 1, [chMin, chMax] = o.courseH || [4, 6], [bwMin, bwMax] = o.blockW || [6, 11];
  const face0 = o.face ?? Math.floor((n - 1) / 2), noise = o.noise ?? 1, litR = o.light === 'right';
  const pChip = o.chip ?? 0.35, pProud = o.proud ?? 0.08, pSunk = o.sunk ?? 0.1, pMiss = o.missing ?? 0.04, pPit = o.pits ?? 0.25;
  let inA: (x: number, y: number) => boolean, X0: number, Y0: number, X1: number, Y1: number;
  if (area instanceof Grid) {
    if (area.w !== W || area.h !== H) throw new Error('pixel-kit: blocks mask must match the buffer size');
    const v = o.v;
    inA = (x, y) => { const m = area.d[y * W + x]; return v == null ? m !== 0 : m === v; };
    X0 = 0; Y0 = 0; X1 = W; Y1 = H;
    top: for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inA(x, y)) { Y0 = y; break top; }
  } else {
    X0 = Math.max(0, Math.round(area.x) + buf.ox); Y0 = Math.max(0, Math.round(area.y) + buf.oy);
    X1 = Math.min(W, X0 + Math.round(area.w)); Y1 = Math.min(H, Y0 + Math.round(area.h));
    inA = () => true;
  }
  const ids = o.blockIds ?? null;
  if (ids && ids.length !== W * H) throw new Error(`pixel-kit: blocks blockIds must hold the buffer's ${W * H} cells (got ${ids.length})`);
  let bid = 0;
  const put = (x: number, y: number, c: number, id = 0) => { if (x >= X0 && y >= Y0 && x < X1 && y < Y1 && inA(x, y)) { buf.d[y * W + x] = c; if (ids) ids[y * W + x] = id; } };
  const rc = (k: number) => R[Math.max(0, Math.min(n - 1, k))];
  for (let cy = Y0, row = 0; cy < Y1; row++) {
    const ch = chMin + Math.floor(hash2(row, 7, seed) * (chMax - chMin + 1));
    let bx = X0 - Math.floor(hash2(row, 3, seed) * bwMax), col = 0;
    while (bx < X1) {
      const bw = bwMin + Math.floor(hash2(col * 13 + 1, row * 7 + 2, seed + 3) * (bwMax - bwMin + 1));
      const h = (k: number) => hash2(bx * 3 + k * 101, cy * 5 + k * 37, seed + 11 + k);
      const iw = bw - 1, ih = ch - 1;                                                   // face size; joints on the right and bottom
      for (let x = bx; x < bx + bw; x++) put(x, cy + ih, joint);
      for (let y = cy; y < cy + ih; y++) put(bx + iw, y, joint);
      if (h(1) < pMiss) {
        for (let y = cy; y < cy + ih; y++) for (let x = bx; x < bx + iw; x++) put(x, y, backing);
        for (let x = bx; x < bx + iw; x++) put(x, cy, pal.darker(backing));         // the gap's top edge in shadow
      } else {
        bid++;
        const proud = h(2) < pProud, sunk = !proud && h(2) > 1 - pSunk;
        const lv = Math.max(1, Math.min(n - 2, face0 + Math.round((h(3) - 0.5) * 2 * noise) + (proud ? 1 : sunk ? -1 : 0)));
        const face = R[lv], hi = rc(lv + 1), lo = rc(lv - 1), lo2 = rc(lv - 2);
        const cut = (k: number) => (h(4 + k) < pChip ? (h(8 + k) < pChip * 0.3 ? 2 : 1) : 0);
        const cTL = cut(0), cTR = cut(1), cBL = cut(2), cBR = cut(3);
        for (let ly = 0; ly < ih; ly++) for (let lx = 0; lx < iw; lx++) {
          const rx = iw - 1 - lx, by = ih - 1 - ly, x = bx + lx, y = cy + ly;
          if (lx + ly < cTL || rx + ly < cTR || lx + by < cBL || rx + by < cBR) { put(x, y, joint); continue; }
          const litSide = litR ? rx === 0 : lx === 0, shadeSide = litR ? lx === 0 : rx === 0;
          let c = face;
          if (ly === 0) c = sunk ? lo2 : hi;
          else if (litSide) c = sunk ? face : hi;
          if (by === 0 && ly > 0) c = lo;
          else if (shadeSide && ly > 0) c = lo;
          if (cTL && lx + ly === cTL && !sunk && !litR) c = hi;                        // the chipped corner keeps the light
          if (cTR && rx + ly === cTR && !sunk && litR) c = hi;
          put(x, y, c, bid);
        }
        if (proud) { for (let x = bx; x < bx + bw; x++) put(x, cy + ih, backing); for (let y = cy; y < cy + ih; y++) put(litR ? bx - 1 : bx + iw, y, backing); }
        if (!sunk && iw >= 5 && ih >= 4 && h(12) < pPit) {                              // a pit: dark dot, lit lip below
          const px = bx + 1 + Math.floor(h(13) * (iw - 3)), py = cy + 1 + Math.floor(h(14) * (ih - 3));
          put(px, py, lo, bid); put(px, py + 1, hi, bid);
        }
      }
      bx += bw; col++;
    }
    cy += ch;
  }
  return buf;
}

/** A masonry unit: course heights, unit face widths, rounded corners (bricks) and the share of chipped corners (cut stone). */
export type MasonryUnit = { courseH: [number, number]; unitW: [number, number]; round: boolean; chip: number };
/** masonry() unit presets: brick (small rounded units), stone (cut stone, chipped corners), block (big square blocks). */
export const MASONRY_UNITS: Record<'brick' | 'stone' | 'block', MasonryUnit> = {
  brick: { courseH: [5, 6], unitW: [7, 11], round: true, chip: 0 },
  stone: { courseH: [6, 8], unitW: [8, 15], round: false, chip: 0.35 },
  block: { courseH: [8, 11], unitW: [12, 20], round: false, chip: 0.1 },
};
/**
 * masonry() options. ramp: dark -> light, at least 5 colours (6 with a cap): ramp[0] is the deepest units, their ghosts
 * and the joints near the light; with a cap its three lightest are the cap course (shadow row, face, lit top row) and
 * the units use the rest. backing: behind the deepest units (default the colour one step under ramp[0]: its shadow
 * link, so a guard vignette never takes a deep unit into it; null leaves those pixels empty, over what lies behind).
 * unit: 'brick' | 'stone' | 'block' (MASONRY_UNITS; courseH, unitW, round and chip override it); bond: 'random' (each
 * course its own offset and widths), 'running' (fixed widths, every other course half a unit over) or 'stack'.
 * cap (true): a course of lit cap stones on the area's top row (capH 6 rows with its joint, capW [9, 14]).
 * depth(x, y): px of depth at a local pixel (default: from the area's nearest exposed face above, left or right,
 * under the cap, as terrain's dissolve measures it). crisp (2): px at the lit step; fade (6): px over which the faces
 * sink to ramp[0]; ghost: from `start` px (42) the units thin out over `rows` (26) until `floor` (0.5) of them are
 * left, `checker` (0.4) of those drawn by then as ordered 8/16 ghosts over the backing (false: every unit stays);
 * keep (0.15): share of units held one step lighter; light: the lit side; v: with a mask area, the cells equal to it;
 * seed; blockIds as blocks().
 */
export type MasonryOpts = {
  ramp: Colour[]; backing?: Colour; unit?: keyof typeof MASONRY_UNITS; courseH?: [number, number]; unitW?: [number, number]; round?: boolean; chip?: number;
  bond?: 'random' | 'running' | 'stack'; cap?: boolean; capH?: number; capW?: [number, number]; crisp?: number; fade?: number;
  ghost?: false | { start?: number; rows?: number; floor?: number; checker?: number }; keep?: number; depth?: (x: number, y: number) => number;
  light?: 'left' | 'right'; v?: number; seed?: number; blockIds?: Uint16Array | Uint32Array;
};
/**
 * What masonry() returns: capY the cap's top row (null without a cap), top the first row under it (local rows), the
 * units drawn (cap stones included) and masonryBands() of the area's columns below the cap.
 */
export type MasonryFill = { capY: number | null; top: number; units: number; masonry: MasonryBands };
/**
 * Masonry that thins into the dark core unit by unit: a wall, a floor mass, a cliff, a building. Courses of whole units
 * (bricks, cut stone or blocks) under an optional course of lit cap stones; each unit takes ONE step of the ramp on
 * one ordered threshold by its depth from the exposed faces (never a per-pixel lattice), so the faces sink step by step
 * into ramp[0], a few kept a step lighter; the joints fade from ramp[0] into the backing; deeper still, units thin out
 * into ordered ghosts and gaps that carry on to the area's edge. Every unit keeps its shape: rounded or chipped
 * corners, a lit top row and a darker bottom row while lit. The heavy style's dark core, as whole units.
 * @param area a local rectangle, or a mask of the buffer's size (cells equal to o.v, or any non-empty cell); the
 *   courses start at its top row, so they line up with a cap line there.
 * @returns masonry: masonryBands() under the cap, against MOODY_TARGETS.masonry.
 */
export function masonry(buf: PixelBuffer, area: Rect | Mask, o: MasonryOpts): MasonryFill {
  const pal = buf.pal, R = o.ramp.map((c) => pal.id(c)), n = R.length, W = buf.w, H = buf.h, cap = o.cap !== false;
  if (n < (cap ? 6 : 5)) throw new Error(`pixel-kit: masonry needs a ramp of at least ${cap ? 6 : 5} colours${cap ? ' (3 of them the cap)' : ''}`);
  const backing = o.backing !== undefined ? pal.id(o.backing) : pal.darker(R[0]);
  const unit = o.unit ?? 'brick', U = MASONRY_UNITS[unit];
  if (!U) throw new Error(`pixel-kit: unknown masonry unit "${unit}" (${Object.keys(MASONRY_UNITS).join(' | ')})`);
  const inA = new Uint8Array(W * H);
  if (area instanceof Grid) {
    if (area.w !== W || area.h !== H) throw new Error('pixel-kit: masonry mask must match the buffer size');
    for (let i = 0; i < W * H; i++) if (o.v == null ? area.d[i] !== 0 : area.d[i] === o.v) inA[i] = 1;
  } else {
    const ax = Math.round(area.x) + buf.ox, ay = Math.round(area.y) + buf.oy;
    for (let y = Math.max(0, ay); y < Math.min(H, ay + Math.round(area.h)); y++) for (let x = Math.max(0, ax); x < Math.min(W, ax + Math.round(area.w)); x++) inA[y * W + x] = 1;
  }
  let X0 = W, X1 = 0, Y0 = H, Y1 = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inA[y * W + x]) { if (x < X0) X0 = x; if (x >= X1) X1 = x + 1; if (y < Y0) Y0 = y; if (y >= Y1) Y1 = y + 1; }
  const seed = o.seed ?? 1, capH = Math.max(3, o.capH ?? 6), [cwMin, cwMax] = o.capW || [9, 14], [chMin, chMax] = o.courseH || U.courseH;
  const [bwMin, bwMax] = o.unitW || U.unitW, rounded = o.round ?? U.round, chip = o.chip ?? U.chip, bond = o.bond ?? 'random';
  const crisp = o.crisp ?? 2, fade = Math.max(1, o.fade ?? 6), keep = o.keep ?? 0.15, litR = o.light === 'right';
  const gh = o.ghost === false ? null : { start: o.ghost?.start ?? 42, rows: Math.max(1, o.ghost?.rows ?? 26), floor: o.ghost?.floor ?? 0.5, checker: o.ghost?.checker ?? 0.4 };
  const ids = o.blockIds ?? null;
  if (ids && ids.length !== W * H) throw new Error(`pixel-kit: masonry blockIds must hold the buffer's ${W * H} cells (got ${ids.length})`);
  const top = cap ? Y0 + capH : Y0, lit = cap ? n - 4 : n - 2;                   // the lit step of the first course
  // depth: px from the nearest exposed face (air above, left or right of the area; above the buffer is air, past its
  // sides the mass runs on), measured under the cap
  const userDepth = o.depth, padded = new Uint8Array(W * (H + 1));
  padded.set(inA, W);
  const F = userDepth ? null : exposure(padded, W, H + 1);
  const depth = (x: number, y: number): number => {
    if (userDepth) return userDepth(x - buf.ox, y - buf.oy);
    const i = Math.max(0, Math.min(H - 1, y)) * W + Math.max(0, Math.min(W - 1, x));
    return F && inA[i] ? F.dE[i + W] / 10 - 1 - (cap ? capH : 0) : 0;
  };
  const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const put = (x: number, y: number, c: number, id = 0) => { if (x >= 0 && y >= 0 && x < W && y < H && inA[y * W + x]) { buf.d[y * W + x] = c; if (ids) ids[y * W + x] = id; } };
  let uid = 0;
  // ---- the cap course: lit stones with rounded top corners (left empty: what lies behind shows), a shadow row, 1 px joints
  if (cap) {
    let bx = X0 - Math.floor(hash2(1, 9, seed) * cwMax), col = 0;
    while (bx < X1) {
      const sw = cwMin + Math.floor(hash2(col * 7 + 3, 41, seed + 5) * (cwMax - cwMin + 1)), h = (k: number) => hash2(bx * 3 + k * 53, 17 + k, seed + 21);
      const sunk = h(1) < 0.2, face = R[h(2) < 0.25 ? n - 3 : n - 2];
      uid++;
      for (let x = bx; x < bx + sw; x++) for (let ly = 0; ly < capH; ly++) {
        const lx = x - bx, y = Y0 + ly;
        if (lx === sw - 1 || ly === capH - 1) { put(x, y, R[0]); continue; }      // the head joint and the joint row
        if ((ly === 0 || (sunk && ly === 1)) && (lx === 0 || lx === sw - 2)) continue;  // rounded top corners
        if (sunk && ly === 0) continue;                                          // a sunk stone: its top a row lower
        if (ly === capH - 2 && (lx === 0 || lx === sw - 2)) { put(x, y, R[0]); continue; }
        put(x, y, ly === (sunk ? 1 : 0) ? R[n - 1] : ly === capH - 2 ? R[n - 3] : face, uid);
      }
      bx += sw; col++;
    }
  }
  // ---- the courses: each unit one step on one ordered threshold, its joints one colour, then kept, ghosted or gone
  const fixedW = Math.round((bwMin + bwMax) / 2), midX = X0 + ((X1 - X0) >> 1);
  for (let cy = top, row = 0; cy < Y1; row++) {
    const ch = chMin + Math.floor(hash2(row, 7, seed) * (chMax - chMin + 1)), fh = Math.max(2, ch - (depth(midX, cy) < crisp + fade / 2 ? 1 : 2));
    let bx = bond === 'random' ? X0 - Math.floor(hash2(row, 3, seed) * bwMax) : X0 - (bond === 'running' && row & 1 ? fixedW >> 1 : 0), col = 0;
    while (bx < X1) {
      const bw = bond === 'random' ? bwMin + Math.floor(hash2(col * 13 + 1, row * 7 + 2, seed + 3) * (bwMax - bwMin + 1)) : fixedW, fw = bw - 1;
      const h = (k: number) => hash2(bx * 3 + k * 101, cy * 5 + k * 37, seed + 11 + k);
      const mx = bx + (fw >> 1), my = cy + (fh >> 1), d = depth(mx, my), tx = Math.floor(mx / 8), ty = Math.floor(my / 5);
      // the joints: ramp[0] near the light, the backing deeper, one colour per unit on the same ordered threshold
      const joint = dither(tx + 1, ty + 3, Math.round(16 * (1 - clamp01((d - crisp - fade) / (fade / 2))))) ? R[0] : backing;
      for (let y = cy + fh; y < cy + ch; y++) for (let x = bx; x < bx + bw; x++) put(x, y, joint);
      for (let y = cy; y < cy + fh; y++) put(bx + fw, y, joint);
      let v = Math.max(0, Math.min(lit, lit * (1 - clamp01((d - crisp) / fade)) + (h(7) - 0.5) * 1.2));
      if (h(1) < keep && v < lit - 1) v += 1;
      const lo = Math.floor(v), q = Math.min(lit, lo + (dither(tx, ty, Math.round((v - lo) * 16)) ? 1 : 0));
      // deep in the mass the units thin out: kept whole, an 8/16 ghost, or gone
      let g = 16;
      if (gh) {
        const k = clamp01((d - gh.start) / gh.rows), p = 1 - (1 - gh.floor) * k, u = h(5);
        g = u < p * (1 - gh.checker * k) ? 16 : u < p ? 8 : 0;
      }
      uid++;
      const litTop = q >= 2 && h(6) < 0.35, cut = [0, 1, 2, 3].map((k) => h(8 + k) < chip);
      for (let ly = 0; ly < fh; ly++) for (let lx = 0; lx < fw; lx++) {
        const x = bx + lx, y = cy + ly, left = lx === 0, right = lx === fw - 1, topRow = ly === 0, bottom = ly === fh - 1;
        // rounded corners (the top row's ends, the bottom row's on a face of 4 rows or more), or chipped ones
        const corner = rounded && fw >= 4 && fh >= 3 && (topRow || (bottom && fh >= 4)) && (left || right);
        const chipped = (topRow && left && cut[0]) || (topRow && right && cut[1]) || (bottom && left && cut[2]) || (bottom && right && cut[3]);
        if (corner || chipped) { put(x, y, joint); continue; }
        if (g < 16 && !dither(x, y, g)) { put(x, y, backing); continue; }
        let c = q;
        if (q >= 2) { if ((topRow && litTop) || (litTop && ly === 1 && ly < fh - 1 && (litR ? lx === fw - 2 : lx === 1))) c = q + 1; else if (bottom) c = q - 1; }
        put(x, y, R[Math.max(0, Math.min(n - 1, c))], uid);
      }
      bx += bw; col++;
    }
    cy += ch;
  }
  const sx = X0 - buf.ox, sy = top - buf.oy;
  return { capY: cap ? Y0 - buf.oy : null, top: sy, units: uid, masonry: masonryBands(buf, { x: sx, y: sy, w: Math.max(0, X1 - X0), h: Math.max(0, Y1 - top) }) };
}

// ================================================================================== sway overlays

/**
 * Three sway frames (-1, 0, +1 px) of an overlay sprite: the rows from local y `split` down ('below': hanging vines)
 * or above it ('above': grass blade tips) shift sideways; frame 1 is the original. Play them with swayIndex.
 */
export function swayFrames(buf: PixelBuffer, split: number, part: 'below' | 'above' = 'below'): PixelBuffer[] {
  const s = Math.round(split) + buf.oy;
  return [-1, 0, 1].map((dx) => {
    const b = buf._like(buf.w, buf.h, buf.ox, buf.oy);
    for (let y = 0; y < buf.h; y++) {
      const mv = part === 'below' ? y >= s : y < s, sh = mv ? dx : 0;
      for (let x = 0; x < buf.w; x++) { const v = buf.d[y * buf.w + x], tx = x + sh; if (v && tx >= 0 && tx < buf.w) b.d[y * buf.w + tx] = v; }
    }
    return b;
  });
}
/**
 * Which of the three sway frames to show at time t (seconds) for an item with phase ph: a slow, uneven 1 px sway.
 * period (seconds, optional): make the sway repeat exactly every `period` s, for a looping clip (its two waves snap
 * to whole cycles in it: in a 2 s clip one sway and a faster second wave, so t = 2 shows what t = 0 shows).
 */
export function swayIndex(t: number, ph = 0, period?: number): number {
  let w1 = 1.15, w2 = 2.7;
  if (period != null) {
    if (!(period > 0)) throw new Error(`pixel-kit: swayIndex period must be above 0 seconds (got ${period})`);
    const k1 = Math.max(1, Math.round((w1 * period) / (2 * Math.PI))), k2 = Math.max(k1 + 1, Math.round((w2 * period) / (2 * Math.PI)));
    w1 = (2 * Math.PI * k1) / period; w2 = (2 * Math.PI * k2) / period;
  }
  const s = Math.sin(t * w1 + ph) + 0.35 * Math.sin(t * w2 + ph * 1.7);
  return s > 0.6 ? 2 : s < -0.6 ? 0 : 1;
}

// ======================================================================================= terrain
// A level painter for tile grids: rows of characters, '#' solid, 'B' back wall, '=' ledge, anything else empty,
// 16 px tiles. Everything is themed through palette ramps; nothing here names a colour.

/** Grass tuft blade shapes (control points from the root at y 0 up to the tip, x from the tuft's centre). */
const TUFT_SHAPES: number[][][][] = [
  [[[-1, 0], [-3, -2], [-5, -3]], [[1, 0], [3, -2], [5, -4]], [[-1, 0], [-2, -3], [-3, -6]], [[1, 0], [2, -4], [3, -7]], [[0, 0], [-1, -4], [-1, -8]], [[0, 0], [0, -5], [1, -10]]],
  [[[-1, 0], [-3, -2], [-4, -4]], [[1, 0], [2, -3], [4, -5]], [[0, 0], [-1, -3], [-1, -6]], [[0, 0], [1, -4], [2, -9]], [[1, 0], [4, -1], [5, -2]]],
  [[[-1, 0], [-3, -1], [-5, -2]], [[-1, 0], [-2, -2], [-2, -4]], [[0, 0], [0, -3], [-1, -6]], [[1, 0], [2, -2], [3, -5]], [[1, 0], [3, -1], [5, -3]]],
  [[[0, 0], [-1, -3], [-2, -5]], [[0, 0], [0, -4], [1, -8]], [[1, 0], [2, -2], [3, -4]]],
  [[[-1, 0], [-2, -1], [-3, -3]], [[0, 0], [0, -2], [0, -5]], [[1, 0], [2, -2], [3, -3]]],
  [[[-1, 0], [-3, -2], [-5, -3]], [[-1, 0], [-2, -4], [-4, -8]], [[0, 0], [-1, -5], [-1, -10]], [[0, 0], [1, -3], [2, -6]], [[1, 0], [3, -2], [4, -4]]],
];
/**
 * A fanned grass tuft as 3 sway frames (11 x 11 buffers, anchor at the root): blades spring from one dark root and
 * curl out, coloured root -> base -> body -> upper -> tip; the upper part of every blade sways 1 px.
 * @param cols [root, base, body, upper, tip], dark -> light
 * @param shape index into the built-in blade shapes (0..5)
 */
export function grassTuftFrames(pal: Palette, cols: Colour[], shape = 0, mirror = false): PixelBuffer[] {
  const def = TUFT_SHAPES[wrapI(shape | 0, TUFT_SHAPES.length)], c = cols.map((k) => pal.id(k)), m = mirror ? -1 : 1;
  let Hh = 1;
  for (const bl of def) for (const p of bl) Hh = Math.max(Hh, -p[1]);
  const order = def.slice().sort((p, q) => Math.abs(q[q.length - 1][0]) - Math.abs(p[p.length - 1][0]));   // outer blades behind
  return [-1, 0, 1].map((sw0) => {
    const b = new PixelBuffer(pal, 11, 11, { ox: 5, oy: 10 }), sw = sw0 * m;
    for (const bl of order) {
      const pts: number[][] = [];
      for (let i = 0; i + 1 < bl.length; i++) {
        const p = bl[i], q = bl[i + 1], sp = -p[1] > Hh * 0.45 ? sw : 0, sq = -q[1] > Hh * 0.45 ? sw : 0;
        let x0 = (p[0] + sp) * m, y0 = p[1];
        const x1 = (q[0] + sq) * m, y1 = q[1];
        const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
        let err = dx + dy;
        for (let g = 0; g < 64; g++) {
          if (!pts.length || pts[pts.length - 1][0] !== x0 || pts[pts.length - 1][1] !== y0) pts.push([x0, y0]);
          if (x0 === x1 && y0 === y1) break;
          const e2 = 2 * err;
          if (e2 >= dy) { err += dy; x0 += sx; }
          if (e2 <= dx) { err += dx; y0 += sy; }
        }
      }
      const N = pts.length;
      pts.forEach(([x, y], i) => { const t = N > 1 ? i / (N - 1) : 1; b.set(x, y, i === N - 1 ? c[4] : t < 0.3 ? c[1] : t < 0.72 ? c[2] : c[3]); });
    }
    for (let dx = -1; dx <= 1; dx++) b.set(dx, 0, c[0]);
    return b;
  });
}

/** Masonry of one terrain layer (solid or back wall). */
export type TerrainLayerTheme = {
  /**
   * dark -> light, 7-10 colours; the solid ramp should start at ink / a near-black so deep bricks sink into a core
   * darker than any sky; the back ramp should be hazier and bluer (recession).
   */
  ramp: Colour[];
  /** Ramp index of the darkest lit brick face (default: solid 22%, back 45% of the ramp). */
  bMin?: number;
  /** Ramp index of the brightest brick face (solid 56%, back 67%). */
  bMax?: number;
  /** Cap stone face (n - 3). */
  cFace?: number;
  /** Cap's second row (solid n - 2, back n - 3). */
  cRim2?: number;
  /** The moonlit cap edge (solid n - 1, back n - 2). */
  cRim?: number;
  /** Joint colours [deep, mid, lit] (default the ramp's darkest steps). */
  mortar?: Colour[];
  /** Face level spread (solid 1.1, back 0.9). */
  noise?: number;
  /** Brick width range (6-10). */
  brickW?: [number, number];
  /** Cap stone widths (solid 8-13). */
  capW?: [number, number];
  /** 0 clean .. 1 ruined corners and proud edge bricks (solid 1, back 0.8). */
  rough?: number;
  /** Share of cap stones sunk or raised 1 px (0.24). */
  capDip?: number;
  /** Underside bricks hanging 1-3 px (0.34). */
  hang?: number;
  /** Underside bricks snapped off (0.13). */
  broken?: number;
  /** Lit bricks with a pit (0.4). */
  pits?: number;
  /** Edge bricks set back (0.3). */
  recess?: number;
  /** Drips under undersides (0.4). */
  drips?: number;
};
/** A terrain theme. */
export type TerrainTheme = {
  /** '#' masonry (ledges use it too). */
  solid: TerrainLayerTheme;
  /** 'B' back walls (default: the solid ramp two steps darker). */
  back?: TerrainLayerTheme;
  seed?: number;
  /** [top, height] per course in a 16 px tile, cap course first (default [[0,6],[6,5],[11,5]]). */
  courses?: [number, number][];
  /** Ruined, jagged back-wall tops (default true). */
  ruin?: boolean;
  /** Round arches over openings in back walls (default true). */
  arches?: boolean;
  /** Cast shadow of the solid terrain on the back walls (down and away from the light). */
  shadow?: false | { reach?: number; steps?: number };
  /** Tufts on walkable tops: [root, base, body, upper, tip]; density 0..1 (0.75). */
  grass?: false | { colors: Colour[]; density?: number };
  /** Hanging vines (density 0.8). */
  vines?: false | { cols: VineColours; density?: number };
  /** Seconds after which the overlay's sway repeats exactly (a looping clip's length: swayIndex's period); default free-running. */
  swayPeriod?: number;
  /**
   * The dark core: deep masonry dissolves toward the ramp's bottom on an ordered pattern (darkCore), away from every
   * exposed face: start (px in from the nearest exposed face, 8), rows (to full, 12), max (steps, 1.5), floor (the
   * deepest ramp position, 0.25); bricks: true dissolves whole bricks (darkCore's bricks: each brick steps down whole,
   * so the core thins brick by brick into near-black instead of a per-pixel lattice); false = off. Default on when the
   * dither style dithers.
   */
  dissolve?: false | { start?: number; rows?: number; max?: number; floor?: number; bricks?: boolean };
  /**
   * The same dissolve on the back walls ('B'), in the back ramp, away from their exposed faces: start 4, rows 10,
   * max 1.5, floor 1.75 (a 75% pattern of the back ramp's steps 1-2 deep in the wall, never ink); false = off.
   * Default on when the dither style dithers: without it a back wall holds almost no ordered dither (moody-pixel's wall
   * band is 8-23%). bricks: true dissolves whole bricks, as in dissolve.
   */
  backDissolve?: false | { start?: number; rows?: number; max?: number; floor?: number; bricks?: boolean };
};
/** An item of a terrain's swaying overlay: a grass tuft or a vine, its three sway frames and phase. */
export type TerrainOverlayItem = { kind: string; x: number; y: number; frames: PixelBuffer[]; ph: number };
/** What terrain() returns. */
export type Terrain = {
  buf: PixelBuffer; x: number; y: number; w: number; h: number; tile: number; solid: Mask; back: Mask;
  /**
   * Where the buffer sits in the terrain's own coordinates (its overlay's): kept when a scene spreads the terrain and
   * moves it (`{ ...t, y: 68 }`), so composeFrame moves the overlay with it.
   */
  origin: { x: number; y: number };
  arches: { a: number; b: number; ty: number }[]; overlay: TerrainOverlayItem[];
  cell: (tx: number, ty: number) => string;
  /** The baked terrain as a compose() Layer that moves with the camera. */
  layer: () => Layer;
  /** Draw the swaying overlay (tufts, vines) at time t onto an RGBA image (or a PixelBuffer in world coordinates). */
  drawOverlay: (target: Image | PixelBuffer, camX?: number, camY?: number, t?: number) => Image | PixelBuffer;
};

type Exposure = { dE: Uint16Array; dT: Uint8Array; dB: Uint8Array };
/** Exposure fields of a pixel mask: dE (x10) distance to open air above / left / right, dT run from the top, dB run to the bottom. */
function exposure(mask: Uint8Array, BW: number, BH: number): Exposure {
  const n = BW * BH, dE = new Uint16Array(n), dT = new Uint8Array(n), dB = new Uint8Array(n);
  for (let y = 0; y < BH; y++) {
    const r = y * BW;
    for (let x = 0; x < BW; x++) {
      const i = r + x;
      if (!mask[i]) continue;
      let v = 65000;
      if (y > 0) {
        const u = i - BW;
        v = dE[u] + 10;
        if (x > 0 && dE[u - 1] + 14 < v) v = dE[u - 1] + 14;
        if (x < BW - 1 && dE[u + 1] + 14 < v) v = dE[u + 1] + 14;
        dT[i] = dT[u] < 255 ? dT[u] + 1 : 255;
      } else dT[i] = 1;
      if (x > 0 && dE[i - 1] + 10 < v) v = dE[i - 1] + 10;
      dE[i] = v > 65000 ? 65000 : v;
    }
    for (let x = BW - 2; x >= 0; x--) { const i = r + x; if (dE[i + 1] + 10 < dE[i]) dE[i] = dE[i + 1] + 10; }
  }
  for (let y = BH - 1; y >= 0; y--) for (let x = 0; x < BW; x++) { const i = y * BW + x; dB[i] = mask[i] ? (y < BH - 1 ? (dB[i + BW] < 255 ? dB[i + BW] + 1 : 255) : 255) : 0; }
  return { dE, dT, dB };
}

type TerrainCfg = {
  bMin: number; bMax: number; cFace: number; cRim2: number; cRim: number; noise: number; brickW: [number, number]; capW: [number, number];
  mo: number[]; pits: number; recess: number; drips: number; rough: number; capDip: number; hang: number; broken: number;
  ramp: Colour[]; mortar?: Colour[]; R: number[]; Mo: number[];
};
function terrainCfg(pal: Palette, src: TerrainLayerTheme, solid: boolean): TerrainCfg {
  const R = src.ramp.map((c) => pal.id(c)), n = R.length;
  if (n < 6) throw new Error('pixel-kit: a terrain ramp needs at least 6 colours (7-10 is best)');
  const d: Omit<TerrainCfg, 'ramp' | 'mortar' | 'R' | 'Mo'> = solid
    ? { bMin: Math.max(1, Math.round(n * 0.22)), bMax: Math.round(n * 0.56), cFace: n - 3, cRim2: n - 2, cRim: n - 1, noise: 1.1, brickW: [6, 10], capW: [8, 13], mo: [0, 1, 1], pits: 0.4, recess: 0.3, drips: 0.4, rough: 1, capDip: 0.24, hang: 0.34, broken: 0.13 }
    : { bMin: Math.round(n * 0.45), bMax: Math.round(n * 0.67), cFace: n - 3, cRim2: n - 3, cRim: n - 2, noise: 0.9, brickW: [6, 10], capW: [6, 10], mo: [2, 2, 1], pits: 0.2, recess: 0.2, rough: 0.8, capDip: 0, hang: 0, broken: 0, drips: 0 };
  return { ...d, ...src, R, Mo: src.mortar ? src.mortar.map((k) => pal.id(k)) : d.mo.map((i) => R[Math.min(i, n - 1)]) };
}

/** How paintLayer() paints one terrain layer (the solid masonry or the back walls). */
type TerrainPainter = {
  solid: boolean; salt: number; cfg: TerrainCfg; F: Exposure; ruin: boolean;
  inT: (tx: number, ty: number) => boolean; airAbove: (tx: number, ty: number) => boolean;
  exposed: (tx: number, ty: number) => boolean; below: (tx: number, ty: number) => boolean;
  lum: (p: number, dE: number, dT: number, dB: number) => number;
  holeP?: (lum: number, dE: number) => number;
};

/**
 * Paint a level grid into one world-space buffer, the way a hand-built ruin reads:
 * - back walls ('B', and solid cells touching them): recessed masonry in the back ramp, ruined jagged tops,
 *   auto-detected round arches over 1-6 tile openings walled in on both sides, and the solid terrain's dithered
 *   cast shadow thrown down and away from the light (castShadow);
 * - solid ('#'): irregular brick courses laid per contiguous run (narrow stacks read as built pillars), lit by an
 *   exposure field (the course under a cap and the first brick in from an exposed side are lit, deeper bricks sink
 *   to the ink core), moonlit cap stones (some proud or sunk, notched joints, a 1-2 px overhang on pillars, a loose
 *   corner stone), per-brick corner cuts with top-left highlights, proud / recessed / missing edge bricks, ragged
 *   undersides with hanging or snapped bricks and drips;
 * - ledges ('='): thin 6 px slabs with stepped, shadowed corbels where they meet the wall;
 * - an animated overlay: grass tufts on walkable tops (in patches) and hanging vines, each swaying 1 px.
 * The light comes from the upper left. Rows are strings; row 0 is the top; out-of-range columns repeat the edge,
 * and a bottom row of '#' runs on below the level.
 * @returns buf is anchored so local (0, 0) is the level's top-left (it has a 16 px margin for overhangs); x / y = where
 *   its top-left cell sits in world px (-16). Draw it with compose / composeFrame (terrain: result) or blit(img, buf, -camX, -camY).
 */
export function terrain(pal: Palette, rows: string[] | string, theme: TerrainTheme): Terrain {
  const grid = typeof rows === 'string' ? rows.split('\n').filter((r) => r.length) : rows;
  const T = 16, M = 16, gh = grid.length, gw = Math.max(1, ...grid.map((r) => r.length));
  const E_ = 0, S_ = 1, B_ = 2, L_ = 3, CODE: Record<string, number> = { '#': S_, B: B_, '=': L_ };
  const PW = gw * T, PH = gh * T, BW = PW + 2 * M, BH = PH + 2 * M, SEED = ((theme.seed ?? 11) * 7919) | 0;
  const courses = theme.courses || [[0, 6], [6, 5], [11, 5]], nC = courses.length;
  const hash = (x: number, y: number, s: number) => hash2(x, y, s);
  const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
  const chr = (x: number, y: number) => (grid[y] && grid[y][x]) || '.';
  // ---- cells with a 2-tile margin
  const MT = 2, CW = gw + 2 * MT, CHT = gh + 2 * MT, cells = new Uint8Array(CW * CHT);
  for (let ty = -MT; ty < gh + MT; ty++) for (let tx = -MT; tx < gw + MT; tx++) {
    let ch = '.';
    if (ty >= 0) { const cx = clamp(tx, 0, gw - 1); ch = ty >= gh ? (chr(cx, gh - 1) === '#' ? '#' : '.') : chr(cx, ty); }
    cells[(ty + MT) * CW + tx + MT] = CODE[ch] || E_;
  }
  const cidx = (tx: number, ty: number) => { tx = clamp(tx + MT, 0, CW - 1); ty += MT; if (ty >= CHT) ty = CHT - 1; return ty < 0 ? -1 : ty * CW + tx; };
  const cell = (tx: number, ty: number) => { const i = cidx(tx, ty); return i < 0 ? E_ : cells[i]; };
  const isSolid = (tx: number, ty: number) => cell(tx, ty) === S_;
  // ---- back-wall layer: 'B' plus solid cells touching a 'B' (so notches in the solid silhouette show wall, not sky)
  const backC = new Uint8Array(CW * CHT);
  for (let ty = -MT; ty < gh + MT; ty++) for (let tx = -MT; tx < gw + MT; tx++) {
    const sy = ty >= gh ? gh - 1 : ty, nb = (x: number, y: number) => (y >= 0 && y < gh ? cell(x, y) === B_ : false);
    let v = 0;
    if (ty >= 0) {
      const c = cell(tx, sy);
      if (c === B_) v = 1;
      else if (c === S_) v = nb(tx - 1, sy) || nb(tx + 1, sy) || nb(tx, sy - 1) || nb(tx, sy + 1) ? 1 : 0;
      else if (c !== E_) v = (nb(tx - 1, sy) && nb(tx + 1, sy)) || nb(tx, sy - 1) ? 1 : 0;
    }
    backC[(ty + MT) * CW + tx + MT] = v;
  }
  const isBack = (tx: number, ty: number) => { const i = cidx(tx, ty); return i < 0 ? false : backC[i] === 1; };
  // ---- arches: open runs inside a back wall (wall or rock left and right, wall above) get a round head
  const archC = new Uint8Array(CW * CHT), arches: { a: number; b: number; ty: number }[] = [];
  if (theme.arches !== false) for (let ty = 1; ty < gh; ty++) {
    let tx = 0;
    const open = (x: number) => cell(x, ty) === E_ && !isBack(x, ty);
    while (tx < gw) {
      if (!open(tx)) { tx++; continue; }
      const a = tx;
      while (tx < gw && open(tx)) tx++;
      const b = tx - 1, wl = isBack(a - 1, ty) || isSolid(a - 1, ty), wr = isBack(b + 1, ty) || isSolid(b + 1, ty);
      let roof = true;
      for (let x = a; x <= b; x++) if (!isBack(x, ty - 1)) { roof = false; break; }
      if (wl && wr && roof && b - a < 6 && (isBack(a - 1, ty) || isBack(b + 1, ty))) { for (let x = a; x <= b; x++) archC[cidx(x, ty)] = 1; arches.push({ a, b, ty }); }
    }
  }
  const inBackLayer = (tx: number, ty: number) => { const i = cidx(tx, ty); return i < 0 ? false : backC[i] === 1 || archC[i] === 1; };

  // ---- pixel buffer (16 px margin) and masks
  const out = new PixelBuffer(pal, BW, BH, { ox: M, oy: M }), buf = out.d;
  const P = (x: number, y: number) => (y + M) * BW + (x + M);
  const inb = (x: number, y: number) => x >= -M && y >= -M && x < PW + M && y < PH + M;
  // brick numbers per cell, kept only for a brick-shaped dissolve (theme.dissolve / backDissolve bricks: true)
  const dzOn: TerrainTheme['dissolve'] = theme.dissolve ?? (inStyle().dither ? {} : false), bzOn: TerrainTheme['backDissolve'] = theme.backDissolve ?? (inStyle().dither ? {} : false);
  const bid = (dzOn && dzOn.bricks) || (bzOn && bzOn.bricks) ? new Uint32Array(BW * BH) : null;
  let brickNo = 0;
  const put = (x: number, y: number, c: number) => { if (c && inb(x, y)) { buf[P(x, y)] = c; if (bid) bid[P(x, y)] = 0; } };
  const putId = (x: number, y: number, c: number, id: number) => { put(x, y, c); if (bid && c && inb(x, y)) bid[P(x, y)] = id; };
  const solidM = new Mask(BW, BH, { ox: M, oy: M }), backM = new Mask(BW, BH, { ox: M, oy: M }), sol = solidM.d, bkm = backM.d;
  for (let ty = -1; ty <= gh; ty++) for (let tx = -1; tx <= gw; tx++) {
    const s = isSolid(tx, ty), bk = inBackLayer(tx, ty);
    if (!s && !bk) continue;
    for (let y = ty * T; y < ty * T + T; y++) { if (!inb(tx * T, y)) continue; const r = P(tx * T, y); for (let x = 0; x < T; x++) { if (s) sol[r + x] = 1; if (bk) bkm[r + x] = 1; } }
  }
  const solidF = exposure(sol, BW, BH), backF = exposure(bkm, BW, BH);
  const sT = theme.solid; if (!sT || !sT.ramp) throw new Error('pixel-kit: terrain theme needs solid.ramp');
  const cfgS = terrainCfg(pal, sT, true);
  const cfgB = terrainCfg(pal, theme.back || { ramp: [sT.ramp[0], ...sT.ramp.slice(0, -2)] }, false);
  const voidS = cfgS.R[1], voidB = cfgB.R[0];

  const LS: TerrainPainter = {
    solid: true, salt: 0, cfg: cfgS, F: solidF, ruin: false, inT: isSolid,
    airAbove: (tx, ty) => !isSolid(tx, ty - 1), exposed: (tx, ty) => !isSolid(tx, ty), below: (tx, ty) => isSolid(tx, ty + 1),
    lum(_p, dE, dT, dB) { let l = 1 - Math.max(0, dE - 3) / 10; if (l < 0) l = 0; l *= 1 - Math.min(0.45, Math.max(0, dT - 20) / 140); if (dB <= 5) l -= 0.3; return l; },
    holeP(lum, dE) { return (0.62 - lum) * 1.35 + Math.max(0, dE - 11) / 22; },
  };
  const LB: TerrainPainter = {
    solid: false, salt: 500, cfg: cfgB, F: backF, ruin: theme.ruin !== false, inT: inBackLayer,
    airAbove: (tx, ty) => !inBackLayer(tx, ty - 1) && !isSolid(tx, ty - 1), exposed: (tx, ty) => !inBackLayer(tx, ty) && !isSolid(tx, ty),
    below: (tx, ty) => ty + 1 >= gh || inBackLayer(tx, ty + 1) || isSolid(tx, ty + 1),
    lum(_p, dE, dT) { let l = 1 - Math.max(0, dE - 2) / 26; if (l < 0) l = 0; l *= 1 - Math.min(0.4, Math.max(0, dT - 30) / 160); return l; },
  };
  function layBricks(x0: number, x1: number, s1: number, s2: number, wMin: number, wMax: number, half: boolean): number[] {
    const o: number[] = [];
    let x = x0, i = 0;
    while (x < x1) {
      const w = i === 0 && half ? Math.max(3, Math.round((wMin + wMax) / 4 + hash(s1, s2, SEED + 5) * 2)) : wMin + Math.floor(hash(s1 * 3 + i, s2 * 7 + i * 13, SEED + 3) * (wMax - wMin + 1));
      let e = x + w;
      if (x1 - e < Math.max(3, wMin >> 1)) e = x1;
      o.push(x, e); x = e; i++;
    }
    return o;
  }
  const post: (() => void)[] = [];
  function paintRun(Lr: TerrainPainter, a: number, b: number, ty: number, k: number, isCap: boolean) {
    const c = Lr.cfg, R = c.R, nR = R.length, rough = c.rough || 0, VOID = Lr.solid ? voidS : voidB;
    const cy0 = ty * T + courses[k][0], chh = courses[k][1], fy0 = cy0, fy1 = cy0 + chh - 1;
    const x0 = a * T, x1 = (b + 1) * T, exL = Lr.exposed(a - 1, ty), exR = Lr.exposed(b + 1, ty), lastK = k === nC - 1;
    const pillar = Lr.solid && exL && exR && b - a < 3, gi = (ty + 8) * nC + k, wr = isCap ? c.capW : c.brickW;
    const br = layBricks(x0, x1, gi, a + (Lr.solid ? 1000 : 3000), wr[0], wr[1], (gi & 1) === 1);
    const F = Lr.F, S0 = SEED + Lr.salt, capSolid = isCap && Lr.solid;
    const notchAt = (x: number) => capSolid && hash(x, cy0, S0 + 11) < 0.12 + rough * 0.14;
    const cutOuter = (hh: number) => (hh < 0.12 * (1 - rough) ? 0 : hh > 1 - rough * 0.32 ? 2 : 1), cutInner = (hh: number) => (hh < 0.7 ? 1 : 0);
    for (let j = 0; j < br.length; j += 2) {
      const bx0 = br[j], e = br[j + 1], first = bx0 === x0, last = e === x1, outL = first && exL, outR = last && exR;
      let fx0 = bx0, fx1 = outR ? x1 : e - 1;
      const h1 = hash(bx0 + 7, cy0, S0), h2 = hash(bx0, cy0 + 3, S0 + 1), h3 = hash(bx0 + 3, cy0 + 5, S0 + 2);
      const h4 = hash(bx0 + 13, cy0 + 7, S0 + 4), h5 = hash(bx0 + 5, cy0 + 13, S0 + 5), h6 = hash(bx0 + 19, cy0 + 2, S0 + 6);
      const cxm = (fx0 + fx1 - 1) >> 1, cym = (fy0 + fy1 - 1) >> 1;
      if (!inb(cxm, cym)) continue;
      const pc = P(cxm, cym), dEc = F.dE[pc] * 0.1;
      let lum = Lr.lum(pc, dEc, F.dT[pc], F.dB[pc]);
      if (pillar && !isCap && cxm > ((x0 + x1) >> 1)) lum -= 0.22;                 // pillars: the right half sinks
      const underB = lastK && !Lr.below(cxm >> 4, ty), under = underB && Lr.solid;
      let lv = c.bMin + Math.round(lum * (c.bMax - c.bMin) + (h1 - 0.5) * c.noise);
      if (outR && !outL && !isCap && Lr.solid) lv -= 1;                                // light upper-left: right faces a shade darker
      lv = clamp(lv, c.bMin - 1, c.bMax);
      if (under) lv = clamp(lv + 1, c.bMin, c.bMin + 1);                             // undersides dark but legible
      const hole = !isCap && !under && hash(bx0 + 11, cy0 + 1, S0 + 3) < (Lr.holeP ? Lr.holeP(lum, dEc) : (0.62 - lum) * 1.35);
      if (hole) lv = c.bMin - 1;
      else if (Lr.holeP && !isCap && !under && lum <= 0 && dEc > 14 && lv > c.bMin) lv = c.bMin;
      const faceC = R[lv], hiC = hole ? R[lv] : R[Math.min(nR - 1, lv + 1)], loC = R[Math.max(0, lv - 1)], lo2C = R[Math.max(0, lv - 2)];
      const mort = lum > 0.5 ? c.Mo[2] : lum > 0.18 ? c.Mo[1] : c.Mo[0];
      const cs = isCap && h1 < 0.28 ? -1 : 0;
      const rimC = R[c.cRim + cs], rim2C = R[c.cRim2 + cs], capC = R[c.cFace + cs], capLo = R[c.cFace - 1 + cs];
      if (Lr.ruin) { if (isCap) { if (h2 < 0.16) continue; } else if ((outL || outR) && h2 < 0.12) continue; }
      let ftop = fy0, fbot = fy1, broken = false;
      if (capSolid && !outL && !outR && c.capDip) {
        if (h4 < c.capDip) ftop = fy0 + 1;                                             // a sunken cap stone
        else if (h4 > 1 - c.capDip * 0.45) ftop = fy0 - 1;                             // a proud one
      }
      if (!isCap) {
        let recL = 0, recR = 0;
        if (outL) recL = pillar && k === 1 && Lr.airAbove(a, ty) ? 1 : h3 < c.recess ? 1 : 0;
        if (outR) recR = pillar && k === 1 && Lr.airAbove(b, ty) ? 1 : h2 > 1 - c.recess ? 1 : 0;
        if (Lr.ruin && (outL || outR) && h3 > 0.7) { recL += outL ? 1 : 0; recR += outR ? 1 : 0; }
        if (Lr.solid && rough > 0 && !(pillar && k === 1)) {
          if (outL && !recL && h5 < rough * 0.16) recL = -1;                           // edge bricks standing proud
          if (outR && !recR && h5 > 1 - rough * 0.16) recR = -1;
          if (rough >= 0.8 && !under) { if (outL && recL === 1 && h4 > 0.8) recL = 2; if (outR && recR === 1 && h4 < 0.2) recR = 2; }   // a missing chunk
        }
        fx0 += recL; fx1 -= recR;
        if (under) { if (!outL && !outR && h4 < c.broken) broken = true; else if (h4 > 1 - c.hang) fbot = fy1 + 1 + Math.floor(h5 * 2.99); }
      }
      const bw = fx1 - fx0, bh = fbot - ftop;
      if (bw <= 0) continue;
      const no = ++brickNo;
      // corner cuts: 0 square, 1 rounded, 2 chipped (silhouette corners become holes, inner corners mortar)
      let sTL = outL ? cutOuter(hash(bx0, cy0, S0 + 7)) : cutInner(hash(bx0, cy0, S0 + 7));
      let sTR = outR ? cutOuter(hash(bx0 + 1, cy0, S0 + 8)) : cutInner(hash(bx0 + 1, cy0, S0 + 8));
      let sBL = outL ? cutOuter(hash(bx0 + 2, cy0, S0 + 9)) : cutInner(hash(bx0 + 2, cy0, S0 + 9));
      let sBR = outR ? cutOuter(hash(bx0 + 3, cy0, S0 + 10)) : cutInner(hash(bx0 + 3, cy0, S0 + 10));
      let hTL = outL, hTR = outR;
      const hBL = outL || underB, hBR = outR || underB;
      if (under && outL) sBL = Math.max(sBL, 2 + (h2 > 0.55 ? 1 : 0));
      if (under && outR) sBR = Math.max(sBR, 2 + (h2 < 0.45 ? 1 : 0));
      if (fbot > fy1) { sBL = Math.max(sBL, 1); sBR = Math.max(sBR, 1); }
      const notchL = !first && notchAt(bx0), notchR = !last && notchAt(e);
      if (capSolid) { if (outL) sTL = 0; if (outR) sTR = 0; if (notchL) { sTL = 2; hTL = true; } if (notchR) { sTR = 2; hTR = true; } }
      const stubH = (x: number) => 1 + Math.floor(hash(x, cy0, S0 + 12) * 2.2);
      if (!outR) for (let y = Math.max(ftop, fy0) + (notchR ? 1 : 0); y <= fy1; y++) put(e - 1, y, y === fy1 && under ? VOID : mort);
      for (let x = fx0; x < fx1; x++) {
        if ((x === fx0 && outL) || (x === fx1 - 1 && outR)) continue;
        const ub = lastK && !Lr.below(x >> 4, ty);
        if (ub && (!Lr.solid || broken)) continue;
        const lx = x - fx0, rx = fx1 - 1 - x;
        if (ub && (lx < sBL || rx < sBR)) continue;
        put(x, ub ? fbot : fy1, ub ? VOID : mort);
      }
      const hiW = Math.max(2, Math.round(bw * (0.4 + h5 * 0.35)));
      for (let y = ftop; y < fbot; y++) {
        const ry = y - ftop, byy = fbot - 1 - y, top = ry === 0, bot = byy === 0;
        for (let x = fx0; x < fx1; x++) {
          const lx = x - fx0, rx = fx1 - 1 - x;
          let sh = 0;
          if (broken) { sh = stubH(x); if (ry >= sh) continue; }
          let cut = 0;
          if (lx + ry < sTL) cut = hTL ? 2 : 1;
          else if (rx + ry < sTR) cut = hTR ? 2 : 1;
          else if (!broken && lx + byy < sBL) cut = hBL ? 2 : 1;
          else if (!broken && rx + byy < sBR) cut = hBR ? 2 : 1;
          if (cut === 2) continue;
          let col;
          if (cut === 1) col = mort;
          else if (isCap) {
            col = ry === 0 ? (Lr.solid && rx < 2 && !outR ? rim2C : rimC) : ry === 1 ? rim2C : bot ? capLo : capC;
            if (rx === 0 && ry > 1) col = capLo;                                     // each stone's shaded right end
          } else {
            col = bot ? loC : top && lv > c.bMin && lx < hiW ? hiC : faceC;          // highlight top-left only
            if (lx === 0 && outL && !bot) col = hiC;                                  // lit silhouette edge
            if (rx === 0 && outR && !top) col = loC;                                  // shadow side
            if (y >= fy1) col = bot ? loC : faceC;                                    // hanging part
            if (broken && ry === sh - 1) col = lo2C;
          }
          putId(x, y, col, cut === 1 ? 0 : no);
        }
      }
      if (broken) for (let x = fx0; x < fx1; x++) put(x, ftop + stubH(x), VOID);
      if (!isCap && !broken && bw >= 5 && bh >= 4 && lv >= c.bMin + 1 && h3 > 1 - c.pits) {   // a pit with a lit lip
        const qx = fx0 + 1 + Math.floor(h1 * (bw - 3)), qy = ftop + 1 + Math.floor(h2 * (bh - 3));
        putId(qx, qy, loC, no); putId(qx, qy + 1, hiC, no);
        if (h1 > 0.6) putId(qx + 1, qy, loC, no);
      }
      if (capSolid && bw >= 7 && h3 > 0.72 && !outL && !outR) { const qx = fx0 + 2 + Math.floor(h2 * (bw - 5)); put(qx, ftop + 2, capLo); put(qx + 1, ftop + 2, capLo); }
      if (capSolid && (outL || outR)) {                                               // cap overhang, 2 px on pillars
        const ov = pillar ? 2 : 1, dir = outL ? -1 : 1, ex = outL ? x0 : x1 - 1;
        for (let q = 1; q <= ov; q++) {
          const ox = ex + dir * q, outer = q === ov && ov > 1, yA = fy0 + (outer ? 1 : 0), yB = fy1 - (outer ? 2 : 1);
          for (let y = yA; y < yB; y++) { let col = y === yA ? rim2C : outL ? capC : capLo; if (y === yB - 1 && y > yA + 1) col = capLo; put(ox, y, col); }
        }
        put(ex, fy1 - 1, capLo);
        if (pillar && (outL ? h6 < 0.5 : h6 > 0.62)) {                                // a loose corner stone under a pillar cap
          const sx = outL ? x0 - 1 : x1 - 2, sy = fy1 + 1, cA = R[c.cFace - 1], cB = R[c.cFace - 2], cC = R[Math.max(0, c.cFace - 3)], cL = R[c.cFace];
          post.push(() => {
            const rr = [[0, 3], [0, 3], [outL ? 0 : 1, 2], [outL ? 0 : 2, 1]];
            for (let r = 0; r < rr.length; r++) for (let q = 0; q < rr[r][1]; q++) {
              const xx = sx + rr[r][0] + q;
              let col = r === 0 ? cA : r === rr.length - 1 ? cC : cB;
              if (r < 2 && outL && xx === sx) col = r === 0 ? cL : cA;
              put(xx, sy + r, col);
            }
          });
        }
      }
      if (under && !broken && h6 < c.drips && bw >= 4) {                              // drips and loose fragments under undersides
        const dx = fx0 + 1 + Math.floor(h2 * (bw - 2)), yb = fbot + 1;
        if (h1 > 0.7 && bw >= 6) {
          const cw = 3 + Math.floor(h2 * 2), cx0 = Math.min(dx, fx1 - cw);
          for (let q = 0; q < cw; q++) { const edge = q === 0 || q === cw - 1; put(cx0 + q, yb, edge ? loC : faceC); if (!edge) put(cx0 + q, yb + 1, loC); }
        } else {
          const len = 1 + Math.floor(h1 * 3.5);
          for (let q = 0; q < len; q++) put(dx, yb + q, q === 0 ? faceC : loC);
          if (len >= 3 && h1 > 0.55) put(dx + 1, yb, loC);
        }
      }
    }
  }
  function paintLayer(Lr: TerrainPainter) {
    for (let ty = -1; ty <= gh; ty++) for (let k = 0; k < nC; k++) {
      let tx = -1;
      while (tx <= gw) {
        if (!Lr.inT(tx, ty)) { tx++; continue; }
        const a = tx, capA = k === 0 && Lr.airAbove(a, ty);
        while (tx + 1 <= gw && Lr.inT(tx + 1, ty) && (k !== 0 || Lr.airAbove(tx + 1, ty) === capA)) tx++;
        const b = tx; tx++;
        paintRun(Lr, a, b, ty, k, capA);
      }
    }
  }

  // ================================================================ back walls
  paintLayer(LB);
  for (const A of arches) {                                                         // carve the opening, ring it with voussoirs
    const ox0 = A.a * T, ox1 = (A.b + 1) * T, Wd = ox1 - ox0, rx = Wd / 2, ry = Math.min(rx, 15), cx = ox0 + Wd / 2 - 0.5, top = A.ty * T, cy = top + ry;
    const ring = Wd >= 32 ? 5 : 4, rxo = rx + ring, ryo = ry + ring, nv = Math.max(5, Math.round((Math.PI * (rx + ring * 0.5)) / 5)), R = cfgB.R;
    for (let y = top - ring - 1; y < top + T; y++) for (let x = ox0 - ring - 1; x < ox1 + ring + 1; x++) {
      if (!inb(x, y)) continue;
      const dx = x - cx, dy = y - cy, inOpen = x >= ox0 && x < ox1 && y >= top;
      const e = y >= cy ? (Math.abs(dx) <= rx ? 0 : 9) : (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry), p = P(x, y);
      if (inOpen && e <= 1) { buf[p] = 0; continue; }
      if (y >= cy + 0.5) continue;
      const eo = (dx * dx) / (rxo * rxo) + (dy * dy) / (ryo * ryo);
      if (e > 1 && eo <= 1 && buf[p]) {
        const fr = (((Math.atan2(-dy, dx) / Math.PI) * nv) % 1 + 1) % 1, inner = e < 1 + 2.6 / Math.max(rx, ry), outerEdge = eo > 1 - 2.2 / Math.max(rxo, ryo);
        buf[p] = fr < 0.14 && !inner ? R[2] : inner ? (dx > 0 ? R[Math.min(R.length - 1, cfgB.cRim + 1)] : R[cfgB.cRim]) : outerEdge ? R[cfgB.cFace - 1] : R[cfgB.cFace];
      }
    }
    for (let x = ox0; x < ox1; x++) for (let y = top; y < top + T; y++) if (inb(x, y) && !buf[P(x, y)]) bkm[P(x, y)] = 0;
  }
  if (LB.ruin) {                                                                    // ruined, stepped tops with lit broken edges
    const R = cfgB.R, rimC = R[cfgB.cRim], rim2C = R[cfgB.cFace];
    for (let ty = 0; ty < gh; ty++) {
      let tx = -1;
      const ok = (x: number) => inBackLayer(x, ty) && !isSolid(x, ty) && LB.airAbove(x, ty);
      while (tx <= gw) {
        if (!ok(tx)) { tx++; continue; }
        const a = tx;
        while (tx + 1 <= gw && ok(tx + 1)) tx++;
        const b = tx; tx++;
        const x0 = a * T, x1 = (b + 1) * T, y0 = ty * T, edgeL = LB.exposed(a - 1, ty), edgeR = LB.exposed(b + 1, ty);
        let x = x0, prevD = 0;
        while (x < x1) {
          const hs = hash(x, ty, SEED + 201), segW = 3 + Math.floor(hash(x, ty, SEED + 202) * 6);
          let d = hs < 0.3 ? 0 : hs < 0.62 ? 2 + Math.floor(hash(x, ty, SEED + 203) * 3) : hs < 0.9 ? 5 + Math.floor(hash(x, ty, SEED + 204) * 4) : 9 + Math.floor(hash(x, ty, SEED + 205) * 4);
          if ((edgeL && x - x0 < 8) || (edgeR && x1 - x < 8)) d = Math.max(d, 3 + Math.floor(hs * 6));
          for (let q = 0; q < segW && x < x1; q++, x++) {
            for (let y = y0; y < y0 + d; y++) if (inb(x, y)) { buf[P(x, y)] = 0; bkm[P(x, y)] = 0; }
            if (!inb(x, y0 + d)) continue;
            const p = P(x, y0 + d);
            if (buf[p]) buf[p] = rimC;
            if (q === 0 && d < prevD) for (let y = y0 + d; y < y0 + prevD; y++) { if (!inb(x, y + 1)) continue; const pp = P(x, y + 1); if (buf[pp]) buf[pp] = rim2C; }
          }
          prevD = d;
        }
      }
    }
  }
  // shadows thrown by the solid terrain and the ledges onto the back walls
  if (theme.shadow !== false) {
    const caster = new Mask(BW, BH, { ox: M, oy: M });
    caster.d.set(sol);
    for (let ty = 0; ty < gh; ty++) for (let tx = -1; tx <= gw; tx++) if (cell(tx, ty) === L_) for (let y = ty * T; y < ty * T + 6; y++) for (let x = tx * T; x < tx * T + T; x++) if (inb(x, y)) caster.d[P(x, y)] = 1;
    const dk = Uint16Array.from({ length: pal.size + 1 }, (_, i) => pal.step(i, -1));
    for (const Rr of [cfgS.R, cfgB.R]) for (let i = 0; i < Rr.length; i++) dk[Rr[i]] = Rr[Math.max(0, i - 1)];
    const sh: { reach?: number; steps?: number } = theme.shadow || {};
    castShadow(out, caster, { map: dk, reach: sh.reach, steps: sh.steps });
  }

  // the back walls' own dissolve (theme.backDissolve), before the solid terrain covers what it covers
  const bz = bzOn;
  if (bz) {
    const bStart = bz.start ?? 4, bRows = bz.rows ?? 10, bMax = bz.max ?? 1.5;
    darkCore(out, (x, y) => {
      const p = P(x, y);
      if (!inb(x, y) || !bkm[p] || sol[p]) return 0;
      return Math.max(0, Math.min(1, (backF.dE[p] / 10 - bStart) / bRows)) * bMax;
    }, { ramp: cfgB.R, floor: bz.floor ?? 1.75, ...(bz.bricks && bid ? { bricks: bid } : {}) });
  }

  // ================================================================ solid
  paintLayer(LS);
  for (const fn of post) fn();
  // the dark core: deep masonry dissolves toward the ramp's bottom on an ordered pattern (darkCore), away from every
  // exposed face; theme.dissolve { start, rows, max, floor } (px in from the nearest exposed face, rows to full, max
  // steps, the deepest ramp position: floor 0.25 keeps the core a sparse 25% pattern of the ramp's two darkest colours, not flat ink), false = off
  const dz = dzOn;
  if (dz) {
    const dStart = dz.start ?? 8, dRows = dz.rows ?? 12, dMax = dz.max ?? 1.5;
    darkCore(out, (x, y) => {
      const p = P(x, y);
      if (!inb(x, y) || !sol[p]) return 0;
      return Math.max(0, Math.min(1, (solidF.dE[p] / 10 - dStart) / dRows)) * dMax;
    }, { ramp: cfgS.R, floor: dz.floor ?? 0.25, ...(dz.bricks && bid ? { bricks: bid } : {}) });
  }

  // ================================================================ ledges
  const capRamp = cfgS.R;
  function paintLedgeRun(a: number, b: number, ty: number) {
    const x0 = a * T, x1 = (b + 1) * T, y0 = ty * T, attL = isSolid(a - 1, ty), attR = isSolid(b + 1, ty), R = capRamp;
    const br = layBricks(x0, x1, ty * 5 + 77, a, 9, 15, false);
    for (let j = 0; j < br.length; j += 2) {
      const s0 = br[j], e = br[j + 1], last = e === x1, cs = hash(s0, ty, SEED + 83) < 0.3 ? -1 : 0;
      const rim = R[cfgS.cRim + cs], rim2 = R[cfgS.cRim2 + cs], face = R[cfgS.cFace + cs], lo = R[cfgS.cFace - 1 + cs], lo2 = R[cfgS.cFace - 2 + cs];
      for (let x = s0; x < e; x++) {
        const joint = x === e - 1 && !last, endL = x === x0 && !attL, endR = x === x1 - 1 && !attR;
        for (let yy = 0; yy < 6; yy++) {
          let col = joint ? (yy < 5 ? voidS : 0) : yy === 0 ? rim : yy === 1 ? rim2 : yy === 4 ? lo2 : yy === 5 ? voidS : yy === 3 ? lo : face;
          if (endL || endR) { if (yy === 0) col = rim2; if (yy >= 4) col = 0; }
          if (col) put(x, y0 + yy, col);
        }
      }
    }
    const corbel = (xw: number, dir: number) => {                                   // stepped bracket in the slab's shadow
      const rr = [6, 5, 4, 3, 2, 1];
      for (let r = 0; r < rr.length; r++) {
        const y = y0 + 6 + r;
        for (let i = 0; i < rr[r]; i++) {
          let col = r === 0 ? R[cfgS.cFace - 1] : i === rr[r] - 1 ? R[cfgS.cFace - 3] : R[cfgS.cFace - 2];
          if (r > 0 && i === 0) col = R[cfgS.cFace - 3];
          put(xw + dir * i, y, col);
        }
        put(xw + dir * rr[r], y, voidS);
      }
      put(xw, y0 + 6 + rr.length, voidS);
    };
    if (attL) corbel(x0, 1);
    if (attR) corbel(x1 - 1, -1);
  }
  for (let ty = 0; ty < gh; ty++) {
    let tx = -1;
    while (tx <= gw) {
      if (cell(tx, ty) !== L_) { tx++; continue; }
      const a = tx;
      while (tx + 1 <= gw && cell(tx + 1, ty) === L_) tx++;
      const b = tx; tx++;
      paintLedgeRun(a, b, ty);
    }
  }

  // ================================================================ overlay: grass tufts and vines (1 px sway)
  const overlay: TerrainOverlayItem[] = [], used = new Set<string>();
  const freeBelow = (tx: number, ty: number) => { let n = 0; while (n < 6 && ty + 1 + n < gh + 2) { const c = cell(tx, ty + 1 + n); if (c === S_ || c === L_) break; n++; } return n; };
  const vt = theme.vines, gt = theme.grass;
  function addVine(x: number, y: number, len: number) {
    len = Math.round(len);
    if (!vt || len < 5) return;
    const key = (x >> 2) + ',' + (y >> 3);
    if (used.has(key)) return;
    used.add(key);
    const vb = new PixelBuffer(pal, 11, len + 5, { ox: 5, oy: 0 });
    vine(vb, 0, 0, len, rng((hash(x, y, SEED + 101) * 1e9) | 0), vt.cols);
    overlay.push({ kind: 'vine', x: x - 5, y, frames: swayFrames(vb, Math.max(2, Math.floor(len * 0.4)), 'below'), ph: x * 0.045 + hash(x, y, 7) * 0.8 });
  }
  const tuftLib = gt ? Array.from({ length: TUFT_SHAPES.length * 2 }, (_, i) => grassTuftFrames(pal, gt.colors, i >> 1, (i & 1) === 1)) : null;
  const dens = vt ? vt.density ?? 0.8 : 0, tdens = gt ? gt.density ?? 0.75 : 0;
  for (let ty = 0; ty < gh; ty++) for (let tx = 0; tx < gw; tx++) {
    const c = cell(tx, ty), hA = hash(tx, ty, SEED + 111), hB = hash(tx, ty, SEED + 112), hC = hash(tx, ty, SEED + 113);
    if (vt && c === S_) {
      const bc = cell(tx, ty + 1);
      if ((bc === E_ || bc === B_) && hA < dens * 0.32) addVine(tx * T + 2 + Math.floor(hB * 12), ty * T + T, Math.min(freeBelow(tx, ty) * T - 6, 8 + hC * 26));
      if (!isSolid(tx, ty - 1)) {
        if (hB < dens * 0.2) { let depth = 0; while (depth < 4 && isSolid(tx, ty + depth)) depth++; addVine(tx * T + 3 + Math.floor(hC * 10), ty * T + 1, Math.min(10 + hA * 30, depth * T + freeBelow(tx, ty + depth - 1) * T - 6)); }
        const eL = !isSolid(tx - 1, ty) && cell(tx - 1, ty) !== L_, eR = !isSolid(tx + 1, ty) && cell(tx + 1, ty) !== L_;
        const pS = dens * ((eL || eR) && (!isSolid(tx - 2, ty) || !isSolid(tx + 2, ty)) ? 0.7 : 0.4);
        if (eL && hash(tx, ty, SEED + 114) < pS) addVine(tx * T + 1, ty * T + 2, 12 + hash(tx, ty, SEED + 115) * 30);
        if (eR && hash(tx, ty, SEED + 116) < pS) addVine(tx * T + 14, ty * T + 2, 12 + hash(tx, ty, SEED + 117) * 30);
      }
    } else if (vt && c === L_ && hA < dens * 0.3) addVine(tx * T + 3 + Math.floor(hB * 10), ty * T + 6, Math.min(freeBelow(tx, ty) * T + 6, 8 + hC * 18));
    const topOK = c === S_ && !isSolid(tx, ty - 1) && cell(tx, ty - 1) !== L_, ledgeOK = c === L_;
    if (tuftLib && (topOK || ledgeOK)) {
      const nx = tx / 5, n0 = Math.floor(nx), nf = nx - n0, ns = nf * nf * (3 - 2 * nf);       // patches along x
      const patch = hash(n0, ty >> 2, SEED + 131) * (1 - ns) + hash(n0 + 1, ty >> 2, SEED + 131) * ns;
      const p = (ledgeOK ? tdens * 0.35 : tdens) * (0.2 + 1.6 * patch);
      for (let q = 0; q < 2; q++) {
        if (hash(tx * 2 + q, ty, SEED + 121) > p * (q ? 0.55 : 1)) continue;
        const fr = tuftLib[Math.floor(hash(tx * 2 + q, ty, SEED + 123) * tuftLib.length)], x = tx * T + 1 + Math.floor(hash(tx * 2 + q, ty, SEED + 124) * 14);
        overlay.push({ kind: 'tuft', x: x - 5, y: ty * T - 10 + 1, frames: fr, ph: x * 0.045 });
      }
    }
  }
  overlay.sort((p, q) => p.x - q.x);
  const res: Terrain = {
    buf: out, x: -M, y: -M, origin: { x: -M, y: -M }, w: PW, h: PH, tile: T, solid: solidM, back: backM, arches, overlay,
    cell: (tx, ty) => ['.', '#', 'B', '='][cell(tx, ty)],
    layer() { return { buf: out, px: 1, py: 1, x: -M, y: -M }; },
    drawOverlay(target, camX = 0, camY = 0, t = 0) {
      for (const o of overlay) {
        const f = o.frames[swayIndex(t, o.ph, theme.swayPeriod)];
        if (target instanceof PixelBuffer) target.over(f, o.x + f.ox, o.y + f.oy);
        else blit(target, f, Math.round(o.x - camX) + f.ox, Math.round(o.y - camY) + f.oy);
      }
      return target;
    },
  };
  return res;
}

// ==================================================================================== whole frame

/** A finished sprite in world coordinates: its anchor goes at (x, y). */
export type FrameSprite = {
  buf: PixelBuffer;
  x: number;
  y: number;
  flipX?: boolean;
  /** Cut out of the additive light so glows never speckle it (default true for sprites, false for props). */
  cut?: boolean;
};
/** A light in world coordinates (see glow()). */
export type FrameGlow = {
  x: number;
  y: number;
  r: number;
  /** A palette colour (a DIM one: the dark end of the light's ramp) or [r, g, b]: additive, drawn after the sprites. */
  color?: Colour | RGB;
  /** A remap glow instead (a warm litMap): baked over the scenery BEFORE props and sprites, stays on the palette. */
  map?: MapSpec | null;
  bands?: [number, number][];
  core?: number;
  falloff?: number;
  mode?: 'dither' | 'flat';
  min?: number;
  /** false: unbanded (the heavy default); true: snapped 4/8/12/16 bands. */
  banded?: boolean;
  /** An ellipse (rx, ry) instead of the circle r. */
  rx?: number;
  ry?: number;
  /** Grid offset of this layer's dots (stacked additive layers of one light each take their own). */
  ox?: number;
  oy?: number;
  /** The only dither levels drawn (see glow's o.levels). */
  levels?: number[];
  /** For frameLight({ only }) and lightStats. */
  name?: string;
};
/** A particle in world coordinates: a single pixel of a colour, or a baked particle frame. */
export type FrameParticle = { x: number; y: number; color: Colour; buf?: undefined } | { x: number; y: number; buf: PixelBuffer; color?: Colour };
/** composeFrame()'s vignette: a strength, or options (keepSprites: leave the sprites' pixels alone). */
export type FrameVignette = number | { strength?: number; seam?: number; mode?: 'guard' | 'step'; keepSprites?: boolean };
/** A whole gameplay frame for composeFrame() and frameLight(). */
export type FrameScene = {
  pal: Palette;
  width?: number;
  height?: number;
  camY?: number;
  background?: Colour | RGB | null;
  layers?: LayerItem[];
  terrain?: { buf: PixelBuffer; x?: number; y?: number; origin?: { x: number; y: number }; drawOverlay?: (target: Image, camX: number, camY: number, t: number) => unknown };
  props?: FrameSprite[];
  sprites?: FrameSprite[];
  particles?: FrameParticle[];
  glows?: FrameGlow[];
  light?: ((lightImg: Image, view: ViewState) => void)[];
  /**
   * Hooks (img, view) run on the frame right after the terrain and its overlay, before the remap glows: snapshot the
   * unlit scenery (to take light back out near the hero, or for a cast shadow), or draw terrain extras.
   */
  afterTerrain?: LayerFn[];
  /** Hooks (img, view) run after the particles, before the additive light: a terrain's front pass (front grass, a railing). */
  afterParticles?: LayerFn[];
  front?: LayerItem[];
  vignette?: false | FrameVignette | null;
};
/**
 * Compose a whole gameplay frame in the draw order that keeps a scene readable:
 *   1. layers   sky to the farthest and nearer backdrop layers (Layer[], parallax, see compose)
 *   2. terrain  the play terrain from terrain(): back walls, then solid masonry and ledges (one baked buffer), then
 *               its swaying overlay (grass, vines) at time t; then the scene.afterTerrain hooks (img, view)
 *   3. remap glows (glows with a map): light baked onto the scenery, still on the palette
 *   4. props    finished prop sprites (lamps, crates, signs)
 *   5. sprites  characters, enemies, pickups
 *   6. particles { x, y, color } single pixels, or { x, y, buf } baked particle frames; then the scene.afterParticles hooks
 *   7. additive glows (and scene.light hooks), drawn into one light image with every sprite (cut: true) cut out,
 *      then added (frameLight returns that image for measuring)
 *   8. front    the front fog wisp, then foreground silhouettes (Layer[], parallax > 1)
 *   9. vignette { strength, seam, mode, keepSprites } (or a number): the rim one ramp step darker, the corners two,
 *               on all four edges and over everything ('guard' in the heavy style: never ink, patterns survive)
 * Everything takes world coordinates; camX (and scene.camY) move the camera, t is the time in seconds.
 */
export function composeFrame(scene: FrameScene, camX = 0, t = 0): Image {
  const pal = scene.pal;
  if (!pal) throw new Error('pixel-kit: composeFrame needs scene.pal');
  const W = scene.width ?? 320, H = scene.height ?? 180, camY = scene.camY || 0;
  const view = { width: W, height: H, camX, camY, time: t };
  const img = sceneBase(scene, camX, t);
  const glows = scene.glows || [];
  for (const g of glows) if (g.map != null) glow(img, g.x - camX, g.y - camY, g.r, null, { ...g, pal, map: g.map });
  const sx = (s: { x: number }) => Math.round(s.x - camX), sy = (s: { y: number }) => Math.round(s.y - camY);
  for (const s of scene.props || []) blit(img, s.buf, sx(s), sy(s), { flipX: s.flipX });
  for (const s of scene.sprites || []) blit(img, s.buf, sx(s), sy(s), { flipX: s.flipX });
  for (const p of scene.particles || []) {
    if (p.buf) { blit(img, p.buf, sx(p), sy(p)); continue; }
    const x = sx(p), y = sy(p);
    if (x < 0 || y < 0 || x >= W || y >= H) continue;
    const c = pal.rgb(p.color), q = (y * W + x) * 4;
    img.data[q] = c[0]; img.data[q + 1] = c[1]; img.data[q + 2] = c[2]; img.data[q + 3] = 255;
  }
  for (const fn of scene.afterParticles || []) fn(img, view);
  const light = frameLight(scene, camX, t);
  if (light) addImage(img, light);
  for (const L of scene.front || []) drawLayer(img, L, view);
  const v = scene.vignette;
  if (v !== false && v != null) {
    const vo: VignetteOpts & { keepSprites?: boolean } = typeof v === 'number' ? { strength: v } : { ...v };
    if (vo.keepSprites) { vo.keep = spriteMask(scene, camX, W, H); delete vo.keepSprites; }
    vignette(img, { pal, ...vo });
  }
  return img;
}
/** Steps 1-2 of composeFrame: the background, the layers, the terrain and its overlay, then the afterTerrain hooks. */
function sceneBase(scene: FrameScene, camX: number, t: number): Image {
  const pal = scene.pal, W = scene.width ?? 320, H = scene.height ?? 180, camY = scene.camY || 0;
  const view = { width: W, height: H, camX, camY, time: t };
  const bg = scene.background == null ? pal.rgb(pal.darkest) : Array.isArray(scene.background) ? scene.background : pal.rgb(scene.background);
  const img = createImage(W, H, bg);
  for (const L of scene.layers || []) drawLayer(img, L, view);
  const tr = scene.terrain;
  if (tr) {
    const x = tr.x ?? 0, y = tr.y ?? 0;
    drawLayer(img, { buf: tr.buf, px: 1, py: 1, x, y }, view);
    // the overlay is in the terrain's own coordinates: a terrain moved from its origin moves its tufts and vines too
    if (tr.drawOverlay) tr.drawOverlay(img, camX - (x - (tr.origin?.x ?? x)), camY - (y - (tr.origin?.y ?? y)), t);
  }
  for (const fn of scene.afterTerrain || []) fn(img, view);
  return img;
}
/** A FrameGlow's colour (lightGlows' entries: a palette name or index, '#rrggbb' or [r, g, b]) as [r, g, b] for glow(). */
export function glowRGB(pal: Palette, c: Colour | RGB | undefined): RGB {
  if (Array.isArray(c)) return c;
  if (typeof c === 'string' && c[0] === '#') { try { return pal.rgb(c); } catch { return parseHex(c); } }
  return pal.rgb(c);
}
function spriteMask(scene: FrameScene, camX: number, W: number, H: number): Uint8Array {
  const im = createImage(W, H), camY = scene.camY || 0, m = new Uint8Array(W * H);
  for (const s of scene.sprites || []) blit(im, s.buf, Math.round(s.x - camX), Math.round(s.y - camY), { flipX: s.flipX });
  for (let i = 0; i < W * H; i++) m[i] = im.data[i * 4 + 3] ? 1 : 0;
  return m;
}
/**
 * The scene's additive light on black, as composeFrame adds it: every glow without a `map` (FrameGlow, lightGlows),
 * then scene.light hooks ((lightImg, view) => draw custom shapes into it), then every sprite (cut !== false) and cut
 * prop erased from it. null when the scene has no additive light. MEASURE LIGHT HERE (lightStats): on its own layer
 * the pattern is pure, while over masonry the metric cannot see it. o.only: draw only glows whose `name` is listed.
 * o.remap: the REMAP glows instead (glows with a `map`, the remap light model): every pixel they change on the
 * scenery, in its lit colour, on black (the frame with the light minus the frame without it), sprites and cut props
 * erased the same way; null when the scene has none. lightStats reads it as it reads the additive layer.
 * @param scene as composeFrame
 */
export function frameLight(scene: FrameScene, camX = 0, t = 0, o: { only?: string[]; remap?: boolean } = {}): Image | null {
  const pal = scene.pal, W = scene.width ?? 320, H = scene.height ?? 180, camY = scene.camY || 0;
  let add = (scene.glows || []).filter((g) => (o.remap ? g.map != null : g.map == null));
  const only = o.only;
  if (only) add = add.filter((g) => g.name !== undefined && only.includes(g.name));
  const hooks = o.only || o.remap ? [] : scene.light || [];
  if (!add.length && !hooks.length) return null;
  const light = createImage(W, H, [0, 0, 0]), view = { width: W, height: H, camX, camY, time: t };
  if (o.remap) {
    const base = sceneBase(scene, camX, t), lit = createImage(W, H);
    lit.data.set(base.data);
    for (const g of add) if (g.map != null) glow(lit, g.x - camX, g.y - camY, g.r, null, { ...g, pal, map: g.map });
    for (let p = 0; p < lit.data.length; p += 4) {
      if (lit.data[p] === base.data[p] && lit.data[p + 1] === base.data[p + 1] && lit.data[p + 2] === base.data[p + 2]) continue;
      light.data[p] = lit.data[p]; light.data[p + 1] = lit.data[p + 1]; light.data[p + 2] = lit.data[p + 2];
    }
  } else for (const g of add) glow(light, g.x - camX, g.y - camY, g.r, glowRGB(pal, g.color), g);
  for (const fn of hooks) fn(light, view);
  const sx = (s: FrameSprite) => Math.round(s.x - camX), sy = (s: FrameSprite) => Math.round(s.y - camY);
  for (const s of scene.sprites || []) if (s.cut !== false) blit(light, s.buf, sx(s), sy(s), { flipX: s.flipX, erase: true });
  for (const s of scene.props || []) if (s.cut) blit(light, s.buf, sx(s), sy(s), { flipX: s.flipX, erase: true });
  return light;
}

// ============================================================== heavy dither: fog stack, dark core, edges
// The proven Moody Dithered Pixel techniques: drifting raw-level fog, a front wisp over the play band, foot fades that
// never go flat, masonry dissolving into a dithered dark core, and edge content kept at ramp step >= 2 so the
// vignette's corners keep their patterns.

/**
 * fogLayer() options. color (required) one ramp step above what it lies over; w (640: twice a 320 view), h (16-18
 * behind the terrain, 20-22 for a wisp), max (3-4); y, px, py, drift become the returned Layer's.
 */
export type FogLayerOpts = {
  w?: number; h?: number; color?: Colour; max?: number; cell?: number; seed?: number; floor?: number; profile?: 'band' | 'foot';
  y?: number; px?: number; py?: number; drift?: number; name?: string;
};
/** A fog layer: a compose Layer with its name. */
export type FogLayer = { name: string; buf: PixelBuffer; px: number; py: number; x: number; y: number; drift: number };
/**
 * A drifting fog layer (the classic generator): a full-width wrapX band whose thickness along x is fbm noise
 * (lumps of o.cell px) and whose level per row is round(max * p^1.5 * thick) with RAW levels 1..max/16 kept (no
 * snapping: 1-2/16 put lone dots on alternating rows, and that is the look). p is the row profile: 'band' (sin,
 * densest in the middle row) or 'foot' (rising to full at 60% of the height and holding to the bottom row: a wisp
 * that touches the frame's bottom edge). o.floor: minimum thickness (0..1.2) so the band never breaks.
 * Fog lies over everything it passes (masonry, detail, dithered seams): never filter it to flat runs, never despeckle it.
 * @returns a compose Layer
 */
export function fogLayer(pal: Palette, o: FogLayerOpts = {}): FogLayer {
  heavyOnly('fogLayer', 'drifting fog at raw levels 1-4/16, lone dots; frontWisp and fogStack are made of it', 'banded air, K.mistBands or K.fogBand');
  if (o.color == null) throw new Error('pixel-kit: fogLayer needs o.color');
  const w = o.w ?? 640, h = o.h ?? 18, max = o.max ?? 4, cell = o.cell ?? 64, seed = o.seed ?? 1, floor = o.floor ?? 0, foot = o.profile === 'foot';
  const b = new PixelBuffer(pal, w, h, { wrapX: true }), c = pal.id(o.color);
  for (let x = 0; x < w; x++) {
    const thick = Math.max(floor, Math.min(1.2, Math.max(0, (fbm1(x, w, cell, seed, 3) - 0.28) * 1.9)));
    for (let y = 0; y < h; y++) {
      const p = foot ? Math.sin((Math.PI / 2) * Math.min(1, (y + 0.5) / (h * 0.6))) : Math.sin((Math.PI * (y + 0.5)) / h);
      const l = Math.min(16, Math.round(max * Math.pow(p, 1.5) * thick));
      if (l > 0 && dither(x, y, l)) b.d[y * w + x] = c;
    }
  }
  return { name: o.name ?? 'fog', buf: b, px: o.px ?? 0.18, py: o.py ?? 0, x: 0, y: o.y ?? 0, drift: o.drift ?? 3 };
}

/**
 * The front wisp: a fog layer over the bottom of the play band, drawn in composeFrame's `front` list (after the
 * sprites and the light) so it lies over the terrain and the pits. h 22, max 4/16, parallax 1.15, drift 8, the 'foot'
 * profile so it reaches the frame's bottom edge. Keep its dots below the characters' feet.
 * @param o viewH and color, plus any fogLayer option
 */
export function frontWisp(pal: Palette, o: FogLayerOpts & { viewH?: number } = {}): FogLayer {
  const h = o.h ?? 22;
  return fogLayer(pal, { h, max: 4, px: 1.15, drift: 8, profile: 'foot', name: 'fog-wisp', seed: 7, y: (o.viewH ?? 180) - h, ...o });
}

/**
 * The fog stack in one call: two drifting fog layers behind the terrain (h 18 / 16, max 4 / 3, parallax 0.18 / 0.32,
 * drift 3 / 5, at 62% and 78% of the view height) and the front wisp. Put `back` in the scene's layers (after the
 * layer each one lies over), `front` first in its front list. Measure them alone with ditherStats(layer.buf, { layer: true })
 * and count their dots in view (aim >= 900 px per 320 px of width, the mist stripes on top of that).
 */
export function fogStack(pal: Palette, o: { color?: Colour; color2?: Colour; wispColor?: Colour; viewH?: number; w?: number; seed?: number } = {}): { back: FogLayer[]; front: FogLayer } {
  const H = o.viewH ?? 180, w = o.w ?? 640, s = o.seed ?? 1, k = H / 180;
  return {
    back: [
      fogLayer(pal, { w, h: Math.round(18 * k), max: 4, color: o.color, px: 0.18, drift: 3, y: Math.round(112 * k), seed: s, name: 'fog-1' }),
      fogLayer(pal, { w, h: Math.round(16 * k), max: 3, color: o.color2 ?? o.color, px: 0.32, drift: 5, y: Math.round(140 * k), seed: s + 1, name: 'fog-2' }),
    ],
    front: frontWisp(pal, { w, h: Math.round(22 * k), color: o.wispColor ?? o.color, viewH: H, seed: s + 2 }),
  };
}

/**
 * A layer's foot fading into `target` through ALL 16 dither levels and never going flat: between local rows y0 and y1
 * (inclusive) every opaque pixel walks along `ramp` one adjacent colour at a time (raw levels, anchored to the buffer),
 * its last row still at 15/16; rows below y1 are not touched. 20-26 rows at the foot of every far and mid layer.
 * Unlike fogFade (whose rows below y1 turn solid target), the foot stays a pattern to the layer's edge.
 * @param opts ramp: dark -> light colours to walk (default: the target's ramp); maxRows: at most this many rows per
 *   ramp step (default: the steps share the rows evenly).
 */
export function footFade(buf: PixelBuffer, y0: number, y1: number, target: Colour, opts: { ramp?: Colour[]; maxRows?: number } = {}): PixelBuffer {
  heavyOnly('footFade', 'a foot through all 16 raw levels that never goes flat', 'K.fogFade, which follows the style');
  const pal = buf.pal, T = pal.id(target);
  const ramp = opts.ramp ? opts.ramp.map((c) => pal.id(c)) : pal.ramp(pal.rampOf(T).ramp), ti = ramp.indexOf(T);
  if (ti < 0) throw new Error('pixel-kit: footFade target must be one of the ramp colours');
  const lums = ramp.map((id) => pal._lum[id]), idx = new Int16Array(pal.size + 1).fill(-1);
  const idxOf = (c: number) => {
    let v = idx[c];
    if (v < 0) { v = ramp.indexOf(c); if (v < 0) { let bd = Infinity; v = 0; for (let i = 0; i < lums.length; i++) { const d = Math.abs(lums[i] - pal._lum[c]); if (d < bd) { bd = d; v = i; } } } idx[c] = v; }
    return v;
  };
  const r0 = y0 + buf.oy, r1 = y1 + buf.oy, span = Math.max(1, r1 - r0 + 1);
  for (let y = Math.max(0, r0); y <= Math.min(buf.h - 1, r1); y++) {
    for (let x = 0; x < buf.w; x++) {
      const i = y * buf.w + x, src = buf.d[i];
      if (!src || src === T) continue;
      const s = idxOf(src), n = Math.max(1, Math.abs(ti - s));
      const S = opts.maxRows ? Math.min(opts.maxRows, span / n) : span / n, total = n * S, start = r1 + 1 - total;
      if (y < start) continue;
      const g = (y - start + 1) / (total + 1);
      if (s === ti) { if (dither(x, y, Math.round(g * 16))) buf.d[i] = T; continue; }    // another ramp joining at the target's brightness
      const f = s + (ti - s) * g, lo = Math.floor(f);
      const pick = dither(x, y, Math.round((f - lo) * 16)) ? lo + 1 : lo;
      if (pick !== s) buf.d[i] = pick === ti ? T : ramp[pick];
    }
  }
  return buf;
}

/** darkCore() gradients: `to` steps at row y1 and below, rising from 0 at y0; `toX` likewise from x0 to x1; the two add up. */
export type DarkGradient = { y0?: number; y1?: number; to?: number; x0?: number; x1?: number; toX?: number };
/**
 * darkCore() options. ramp: walk this list (dark -> light) for its colours instead of each colour's own ramp; floor:
 * the deepest (fractional) ramp position a face reaches; minStep: the same as a whole step; faceMin: leave pixels
 * under this step alone; skip / only: colours or ramps; mask: only where this mask is non-empty; ox / oy: shift the pattern;
 * bricks: dissolve whole bricks (each cell's brick number, as blocks() writes blockIds; 0 = a joint, left alone).
 */
export type DarkCoreOpts = { ramp?: Colour[]; floor?: number; minStep?: number; faceMin?: number; skip?: ColourSet; only?: ColourSet; mask?: Mask; ox?: number; oy?: number; bricks?: Uint16Array | Uint32Array };
/**
 * Masonry dissolving into a DITHERED DARK CORE: every opaque pixel steps `amount` ramp steps darker, the whole steps
 * everywhere and the fraction on an ordered pattern (raw levels, anchored to the buffer), so faces sink toward the
 * ramp's bottom (and across its shadow link into ink) in 25 / 50 / 75% and finer patterns instead of flat bands.
 * Use it below the second course and inward from exposed faces, on pillar shafts away from the light and on wall feet.
 * @param amount steps per pixel (local coordinates): a number, a function, or gradients (`to` steps at row y1 and
 *   below, rising from 0 at y0; `toX` likewise from x0 to x1; the two add up).
 * @param o ramp: walk this list (dark -> light) for its colours instead of each colour's own ramp (a terrain theme ramp);
 *   floor: the deepest ramp position a face reaches, which may be FRACTIONAL: 0.5 makes the deepest core a 50% pattern
 *   of steps 0 and 1 instead of flat ink (pixels already below it stay); minStep: the same as a whole step (2 inside
 *   the frame's rim zone, so the vignette keeps the pattern). Default: no floor, down through the ramp's shadow link
 *   into ink. faceMin: leave pixels under this step alone (mortar, voids); skip / only: colours or ramps (rims);
 *   mask: only where this mask is non-empty; ox / oy: shift the pattern.
 *   bricks: a BRICK-SHAPED dissolve: a Uint16Array or Uint32Array of the buffer's size holding each cell's brick number
 *   (blocks() writes it as blockIds; terrain's dissolve: { bricks: true } keeps its own). Each brick takes its mean
 *   amount and ONE threshold of the ordered pattern (from its centre, on an 8 x 5 px grid), so a brick steps down whole
 *   and the core thins brick by brick into near-black, keeping every brick's shape; joints (0) are left alone.
 */
export function darkCore(buf: PixelBuffer, amount: number | ((x: number, y: number) => number) | DarkGradient, o: DarkCoreOpts = {}): PixelBuffer {
  const pal = buf.pal, R = o.ramp ? o.ramp.map((c) => pal.id(c)) : null, pos = R ? new Int16Array(pal.size + 1).fill(-1) : null;
  if (R && pos) R.forEach((id, i) => { pos[id] = i; });
  const skip = o.skip ? pal.ids(o.skip) : null, only = o.only ? pal.ids(o.only) : null, faceMin = o.faceMin ?? 0;
  const fl = o.floor ?? o.minStep ?? null;
  const ox = (o.ox ?? 0) | 0, oy = (o.oy ?? 0) | 0, clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
  let amt: (x: number, y: number) => number;
  if (typeof amount === 'function') amt = amount;
  else if (typeof amount === 'number') { const a = amount; amt = () => a; }
  else {
    const g = amount;
    amt = (x, y) => (g.to ? g.to * clamp01((y - (g.y0 ?? 0)) / Math.max(1, (g.y1 ?? buf.h) - (g.y0 ?? 0))) : 0)
      + (g.toX ? g.toX * clamp01((x - (g.x0 ?? 0)) / Math.max(1, (g.x1 ?? buf.w) - (g.x0 ?? 0))) : 0);
  }
  const B = o.bricks ?? null;
  if (B && B.length !== buf.w * buf.h) throw new Error(`pixel-kit: darkCore bricks must hold the buffer's ${buf.w * buf.h} cells (got ${B.length})`);
  // a brick-shaped dissolve: per brick its mean amount and one threshold cell (its centre on an 8 x 5 grid)
  let bAmt: Float64Array | null = null, bCx: Int32Array | null = null, bCy: Int32Array | null = null;
  if (B) {
    const ids = new Map<number, number>();
    for (let i = 0; i < B.length; i++) if (B[i] && buf.d[i] && !ids.has(B[i])) ids.set(B[i], ids.size);
    const n = ids.size, sum = new Float64Array(n), sx = new Float64Array(n), sy = new Float64Array(n), cnt = new Float64Array(n);
    for (let y = 0; y < buf.h; y++) for (let x = 0; x < buf.w; x++) {
      const i = y * buf.w + x, k = B[i] ? ids.get(B[i]) : undefined;
      if (k === undefined || !buf.d[i]) continue;
      const a = amt(x - buf.ox, y - buf.oy);
      sum[k] += a > 0 ? a : 0; sx[k] += x; sy[k] += y; cnt[k]++;
    }
    bAmt = new Float64Array(B.length); bCx = new Int32Array(B.length); bCy = new Int32Array(B.length);
    for (let i = 0; i < B.length; i++) {
      const k = B[i] ? ids.get(B[i]) : undefined;
      if (k === undefined) continue;
      bAmt[i] = sum[k] / cnt[k]; bCx[i] = Math.floor(sx[k] / cnt[k] / 8); bCy[i] = Math.floor(sy[k] / cnt[k] / 5);
    }
  }
  for (let y = 0; y < buf.h; y++) for (let x = 0; x < buf.w; x++) {
    const i = y * buf.w + x, c = buf.d[i];
    if (!c || (skip && skip.has(c)) || (only && !only.has(c)) || (o.mask && !o.mask.d[i])) continue;
    if (B && !B[i]) continue;
    const a = bAmt ? bAmt[i] : amt(x - buf.ox, y - buf.oy);
    if (!(a > 0)) continue;
    const p = R && pos ? pos[c] : -1, inR = p >= 0, ramp = R && inR ? R : pal.ramps[pal._rampOf[c]], s = inR ? p : pal._stepOf[c];
    if (s < faceMin && ramp.length > 1) continue;
    let v = s - a;
    if (fl != null) v = Math.max(Math.min(s, fl), v);
    const lo = Math.floor(v), lv = Math.round((v - lo) * 16);
    const q = lo + ((bCx && bCy ? dither(bCx[i] + ox, bCy[i] + oy, lv) : dither(x + ox, y + oy, lv)) ? 1 : 0);
    if (q >= s) continue;
    buf.d[i] = q >= 0 ? ramp[q] : R && inR ? R[0] : pal.step(ramp[0], q);
  }
  return buf;
}

/**
 * The edge rule as a helper: content in the vignette's rim zone that is dithered between a ramp's lowest steps would
 * lose its pattern (step mode) or its darkening (guard mode) when the vignette drops it 1-2 steps. edgeLift raises every
 * PATTERN pixel in the rim zone (one whose 3x3 neighbourhood holds another step of its ramp) so the pattern's lower step
 * is at least o.minStep (default 2); both colours move up together, so the pattern keeps its shape. Flat runs (a real
 * near-black silhouette) are left alone. Run it on each layer that reaches the frame edge, before composing.
 * @param o width / height: the frame (320 x 180); at: the frame position of the buffer's local (0, 0) (default 0, 0: a
 *   frame-sized buffer); zones: a custom zone map (default vignetteZones(width, height)).
 * @returns pixels lifted
 */
export function edgeLift(buf: PixelBuffer, o: { width?: number; height?: number; at?: { x: number; y: number }; minStep?: number; zones?: Uint8Array; skip?: ColourSet } = {}): number {
  const pal = buf.pal, FW = o.width ?? 320, FH = o.height ?? 180, z = o.zones ?? vignetteZones(FW, FH, 1, 3), minStep = o.minStep ?? 2;
  const ax = o.at ? o.at.x : 0, ay = o.at ? o.at.y : 0, skip = o.skip ? pal.ids(o.skip) : null, src = buf.d.slice();
  let n = 0;
  for (let y = 0; y < buf.h; y++) for (let x = 0; x < buf.w; x++) {
    const sx = x - buf.ox + ax, sy = y - buf.oy + ay;
    if (sx < 0 || sy < 0 || sx >= FW || sy >= FH || !z[sy * FW + sx]) continue;
    const i = y * buf.w + x, c = src[i];
    if (!c || (skip && skip.has(c))) continue;
    const rn = pal._rampOf[c], ramp = pal.ramps[rn], s = pal._stepOf[c];
    if (ramp.length < minStep + 2) continue;
    let lo = s, hi = s;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= buf.w || yy >= buf.h) continue;
      const q = src[yy * buf.w + xx];
      if (q && pal._rampOf[q] === rn) { const t = pal._stepOf[q]; if (t < lo) lo = t; if (t > hi) hi = t; }
    }
    if (hi === lo || lo >= minStep) continue;
    buf.d[i] = ramp[Math.min(ramp.length - 1, s + (minStep - lo))];
    n++;
  }
  return n;
}

// ================================================================================== measurement
// Tools for reviewers and artists: numbers to back claims ("7% of the frame is ordered dither", "the eye is ink0").

/** What the measurements read: an RGBA image, a PixelBuffer or a Mask. */
export type Measurable = ImageLike | PixelBuffer | Mask;

const EMPTY = 1 << 24;
function keysOf(src: Measurable, region: Partial<Rect> | undefined, layer: boolean) {
  const W = src instanceof Grid ? src.w : src.width, H = src instanceof Grid ? src.h : src.height;
  const r = region || {}, x0 = Math.max(0, (r.x ?? 0) | 0), y0 = Math.max(0, (r.y ?? 0) | 0);
  const w = Math.max(0, Math.min(W - x0, r.w ?? W)), h = Math.max(0, Math.min(H - y0, r.h ?? H)), k = new Int32Array(w * h), lum = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (src instanceof Grid) {
      const v = src.d[(y + y0) * W + x + x0];
      k[i] = v ? v : layer ? EMPTY : -1;
      lum[i] = v ? (src instanceof PixelBuffer ? src.pal._lum[v] : v) : -1;
    } else {
      const p = ((y + y0) * W + x + x0) * 4, d = src.data;
      if (d[p + 3] < 128) { k[i] = layer ? EMPTY : -1; lum[i] = -1; continue; }
      k[i] = (d[p] << 16) | (d[p + 1] << 8) | d[p + 2];
      lum[i] = lumOf(d[p], d[p + 1], d[p + 2]);
    }
  }
  return { k, lum, w, h, x0, y0 };
}
const LATTICE: number[][][] = [[[1, 1], [1, -1]], [[2, 0], [0, 2]], [[2, 2], [2, -2]], [[4, 0], [0, 4]]];

/** ditherStats() options: pal (pixels off it never count as speckle) and layer (measure a dot layer over transparency). */
export type DitherStatsOpts = { pal?: Palette; layer?: boolean };
/** What ditherStats() measures (see ditherStats for each count). */
export type DitherStats = {
  pixels: number; ordered: number; share: number; min: number; minShare: number; relaxed: number; relaxedShare: number;
  cov: number; covShare: number; exact: number; exactShare: number; area: number; areaShare: number; speckle: number;
  speckleShare: number; offPalette: number; levels: Record<number, number>; target: [number, number] | null; style: string | null; verdict: string;
  orderedMap: Uint8Array; minMap: Uint8Array; relaxedMap: Uint8Array; covMap: Uint8Array; speckleMap: Uint8Array;
  opaqueMap: Uint8Array; w: number; h: number; x0: number; y0: number; layer: boolean;
};

/**
 * How much of an image is ORDERED dither (deliberate style) and how much is RANDOM speckle.
 * A pixel counts as ordered (`ordered`, `share`: the "kit" number) when it is a pattern pixel of
 *   (a) a 4x4 window holding exactly two colours, each at least twice, laid out as a Bayer threshold set at some
 *       shift (any level 2..14): the minority colour's pixels (both at 50%); or
 *   (b) a lattice of local extremes: a pixel brighter (or darker) than all 4 neighbours whose partners on the same
 *       ordered lattice (both diagonals, both axes at 2 px, both diagonals at 2 px, or both axes at 4 px) are too.
 * Three more counts, because the kit number alone punished the proven look:
 *   min (`minShare`): the kit count with a 50/50 checker counted ONCE (only its lighter colour), so checker stripes are
 *       not double-weighted against sparse 25% / 1-3/16 patterns;
 *   relaxed (`relaxedShare`, "rel"): TEXTURE-TOLERANT - the kit count plus extremes against >= 3 of 4 neighbours (by
 *       more than 2 luminance) on an ordered lattice: an ordered glow, fog or dissolve laid over masonry, which the kit
 *       count cannot see (an unbanded lamp over brick reads 19% "speckle" to it, 0% over a flat fill);
 *   cov (`covShare`): the dithered SURFACE - pixels in aligned 4x4 cells holding >= 2 relaxed pattern pixels, so a 25%
 *       grid counts the same as a checker.
 * Speckle (`speckle`) is a lone pixel (no 8-neighbour of its colour) in no ordered pattern. It is INFORMATION: a
 * finished heavy-dither frame shows about 2-4% of it (glow fringes and fog over texture) and that is the look.
 * opts.pal: pixels off that palette (additive light) never count as speckle (`offPalette` counts them).
 * opts.layer: measure a DOT LAYER over transparency (a fog layer, a light buffer): empty cells take part in the
 *   pattern tests as a background colour, and only the layer's own pixels are counted. Without it, a fog layer alone
 *   reads 0% ordered, because every window with an empty cell is skipped.
 * @param img for a 4x capture, downsample(img, 4) first.
 * @param region { x, y, w, h }; the options may also be passed here when there is no region
 * @returns share: ordered pattern pixels / all counted pixels (the number a dither style's target speaks of); exact:
 *   (a) only; area: every pixel of a matching (a) window; levels: matching windows by minority count. Use
 *   ditherIn(stats, rect) to read any rect or mask out of ONE full-frame measurement (borders then do not cut patterns).
 */
export function ditherStats(img: Measurable, region?: (Partial<Rect> & DitherStatsOpts) | null, opts?: DitherStatsOpts): DitherStats {
  if (!opts && region && (region.pal || region.layer != null)) { opts = region; region = undefined; }
  opts = opts || {};
  const layer = !!opts.layer, { k, lum, w, h, x0, y0 } = keysOf(img, region || undefined, layer), N = w * h;
  const ordered = new Uint8Array(N), area = new Uint8Array(N), exact = new Uint8Array(N), levels: Record<number, number> = {};
  for (let wy = 0; wy + 4 <= h; wy++) for (let wx = 0; wx + 4 <= w; wx++) {
    const a = k[wy * w + wx];
    if (a < 0) continue;
    let b = -2, na = 0, nb = 0, ok = true;
    for (let y = 0; y < 4 && ok; y++) for (let x = 0; x < 4; x++) {
      const v = k[(wy + y) * w + wx + x];
      if (v === a) na++; else if (v >= 0 && (b === -2 || v === b)) { b = v; nb++; } else { ok = false; break; }
    }
    if (!ok || b === -2 || na < 2 || nb < 2) continue;
    let match = false;
    for (let s = 0; s < 16 && !match; s++) {
      const sx = s & 3, sy = s >> 2;
      let maxA = -1, minA = 99, maxB = -1, minB = 99;
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
        const bv = BAYER4[(((y + sy) & 3) << 2) | ((x + sx) & 3)];
        if (k[(wy + y) * w + wx + x] === a) { if (bv > maxA) maxA = bv; if (bv < minA) minA = bv; } else { if (bv > maxB) maxB = bv; if (bv < minB) minB = bv; }
      }
      if (maxA < minB || maxB < minA) match = true;
    }
    if (!match) continue;
    const mn = Math.min(na, nb);
    levels[mn] = (levels[mn] || 0) + 1;
    const mc = na < nb ? a : nb < na ? b : null;
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { const i = (wy + y) * w + wx + x; area[i] = 1; if (mc === null || k[i] === mc) exact[i] = ordered[i] = 1; }
  }
  // local extremes: all 4 neighbours (kit) and >= 3 of 4 by more than 2 luminance (texture-tolerant)
  const ext = new Int8Array(N), ext3 = new Int8Array(N);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    if (k[i] < 0) continue;
    const l = lum[i];
    let up = 0, dn = 0, up3 = 0, dn3 = 0;
    for (const j of [i - 1, i + 1, i - w, i + w]) {
      if (k[j] < 0) continue;
      if (lum[j] < l) up++; else if (lum[j] > l) dn++;
      if (lum[j] < l - 2) up3++; else if (lum[j] > l + 2) dn3++;
    }
    ext[i] = up === 4 ? 1 : dn === 4 ? -1 : 0;
    ext3[i] = up3 >= 3 ? 1 : dn3 >= 3 ? -1 : 0;
  }
  const hitIn = (E: Int8Array, x: number, y: number, dx: number, dy: number, e: number) => { for (const s of [1, -1]) { const xx = x + dx * s, yy = y + dy * s; if (xx >= 0 && yy >= 0 && xx < w && yy < h && E[yy * w + xx] === e) return true; } return false; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, e = ext[i];
    if (!e || ordered[i]) continue;
    if (LATTICE.some(([p, q]) => hitIn(ext, x, y, p[0], p[1], e) && hitIn(ext, x, y, q[0], q[1], e))) ordered[i] = 1;
  }
  const relaxed = new Uint8Array(N);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (k[i] < 0) continue;
    if (ordered[i]) { relaxed[i] = 1; continue; }
    const e = ext3[i];
    if (e && LATTICE.some(([p, q]) => hitIn(ext3, x, y, p[0], p[1], e) && hitIn(ext3, x, y, q[0], q[1], e))) relaxed[i] = 1;
  }
  // checker minority: an ordered pixel whose 4 neighbours are all ordered and all brighter is a checker's darker half
  const minM = new Uint8Array(N);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!ordered[i]) continue;
    let darkHalf = x > 0 && y > 0 && x < w - 1 && y < h - 1;
    if (darkHalf) for (const j of [i - 1, i + 1, i - w, i + w]) if (!ordered[j] || !(lum[j] > lum[i])) { darkHalf = false; break; }
    if (!darkHalf) minM[i] = 1;
  }
  // coverage: aligned 4x4 cells with >= 2 relaxed pattern pixels
  const cov = new Uint8Array(N);
  for (let cy = 0; cy < h; cy += 4) for (let cx = 0; cx < w; cx += 4) {
    let n = 0;
    for (let y = cy; y < Math.min(h, cy + 4); y++) for (let x = cx; x < Math.min(w, cx + 4); x++) n += relaxed[y * w + x];
    if (n >= 2) for (let y = cy; y < Math.min(h, cy + 4); y++) for (let x = cx; x < Math.min(w, cx + 4); x++) if (k[y * w + x] >= 0) cov[y * w + x] = 1;
  }
  let onPal: Set<number> | null = null;
  if (opts.pal && !(img instanceof Grid)) onPal = new Set(opts.pal.rgbs.slice(1).map((c) => (c[0] << 16) | (c[1] << 8) | c[2]));
  const speckle = new Uint8Array(N), opaqueMap = new Uint8Array(N);
  let nOrd = 0, nEx = 0, nArea = 0, nSp = 0, nMin = 0, nRel = 0, nCov = 0, nOff = 0, opaque = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, c = k[i];
    if (c < 0 || c === EMPTY) { ordered[i] = minM[i] = relaxed[i] = cov[i] = 0; continue; }
    opaque++; opaqueMap[i] = 1; nOrd += ordered[i]; nEx += exact[i]; nArea += area[i]; nMin += minM[i]; nRel += relaxed[i]; nCov += cov[i];
    if (onPal && !onPal.has(c)) { nOff++; continue; }
    if (ordered[i] || area[i] || x === 0 || y === 0 || x === w - 1 || y === h - 1) continue;
    let lone = true;
    for (let dy = -1; dy <= 1 && lone; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && k[i + dy * w + dx] === c) { lone = false; break; }
    if (lone) { speckle[i] = 1; nSp++; }
  }
  const D = Math.max(1, opaque), share = nOrd / D, tg = STYLE ? STYLE.target : null, gate = STYLE ? gateOf(STYLE) : null;
  const pct = (v: number) => (v * 100).toFixed(1) + '%';
  const verdict = `${pct(share)} ordered dither (rel ${pct(nRel / D)}, cov ${pct(nCov / D)}), ${pct(nSp / D)} speckle (information)` + (STYLE === null || tg === null ? '; no dither style is set, so no target'
    : gate === 'band' ? `; the '${STYLE.name}' style aims for ${pct(tg[0])}-${pct(tg[1])}` + (share < tg[0] ? ' (too little dither)' : share > tg[1] ? ' (more dither than the style)' : ' (on target)')
    : gate === 'cap' ? `; the '${STYLE.name}' style holds at most ${pct(tg[1])}` + (share > tg[1] ? ' (more dither than the style)' : ' (on target)')
    : `; the '${STYLE.name}' style has no dither share to reach (information)`);
  return { pixels: opaque, ordered: nOrd, share, min: nMin, minShare: nMin / D, relaxed: nRel, relaxedShare: nRel / D, cov: nCov, covShare: nCov / D,
    exact: nEx, exactShare: nEx / D, area: nArea, areaShare: nArea / D, speckle: nSp, speckleShare: nSp / D, offPalette: nOff,
    levels, target: tg, style: STYLE ? STYLE.name : null, verdict, orderedMap: ordered, minMap: minM, relaxedMap: relaxed, covMap: cov, speckleMap: speckle, opaqueMap, w, h, x0, y0, layer };
}

/** One rect's or mask's share of a ditherStats result: px counted and the kit, min, rel, cov and speckle shares 0..1. */
export type DitherIn = { px: number; kit: number; min: number; rel: number; cov: number; sp: number };
/**
 * Read one rect ({ x, y, w, h } in the measured image's pixels) or mask (Uint8Array of w * h) out of a ditherStats
 * result: { px, kit, min, rel, cov, sp } as shares 0..1. Measure the whole frame once, then read items from it.
 */
export function ditherIn(st: DitherStats, area?: Partial<Rect> | Uint8Array | null): DitherIn {
  let n = 0, o = 0, mi = 0, re = 0, co = 0, sp = 0;
  const W = st.w, H = st.h, mask = area instanceof Uint8Array ? area : null, rect = area instanceof Uint8Array || !area ? null : area;
  const x0 = rect ? Math.max(0, ((rect.x ?? 0) | 0) - st.x0) : 0, y0 = rect ? Math.max(0, ((rect.y ?? 0) | 0) - st.y0) : 0;
  const x1 = rect ? Math.min(W, ((rect.x ?? 0) | 0) - st.x0 + (rect.w ?? W)) : W, y1 = rect ? Math.min(H, ((rect.y ?? 0) | 0) - st.y0 + (rect.h ?? H)) : H;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = y * W + x;
    if (!st.opaqueMap[i] || (mask && !mask[i])) continue;
    n++; o += st.orderedMap[i]; mi += st.minMap[i]; re += st.relaxedMap[i]; co += st.covMap[i]; sp += st.speckleMap[i];
  }
  const f = (v: number) => (n ? v / n : 0);
  return { px: n, kit: f(o), min: f(mi), rel: f(re), cov: f(co), sp: f(sp) };
}

/**
 * The dither map of a ditherStats result, enlarged `scale` times: kit-ordered pixels green, texture-tolerant-only
 * pattern pixels teal, speckle red, empty purple, everything else the image's own luminance dimmed (pass `img`) or
 * dark grey. Put it beside the style reference's map in every review pack: WHERE the dither sits (edges, fog drifts,
 * over the masonry) matters as much as how much there is.
 */
export function ditherMap(st: DitherStats, scale = 4, img?: Image | PixelBuffer): Image {
  const W = st.w, H = st.h, m = createImage(W, H);
  for (let i = 0; i < W * H; i++) {
    let c: number[];
    if (!st.opaqueMap[i]) c = [40, 0, 60];
    else if (st.orderedMap[i]) c = [40, 235, 90];
    else if (st.relaxedMap[i]) c = [40, 170, 170];
    else if (st.speckleMap[i]) c = [255, 40, 40];
    else {
      let l = 40;
      if (img) { const x = (i % W) + st.x0, y = ((i / W) | 0) + st.y0; if (img instanceof PixelBuffer) l = img.pal._lum[img.d[y * img.w + x]] || 0; else { const p = (y * img.width + x) * 4; l = lumOf(img.data[p], img.data[p + 1], img.data[p + 2]); } }
      const g = Math.round(18 + l * 0.35); c = [g, g, g];
    }
    m.data.set([c[0], c[1], c[2], 255], i * 4);
  }
  return upscale(m, scale);
}

type Band = [number, number];
/** The Moody Dithered Pixel targets (see MOODY_TARGETS). */
export type MoodyTargets = {
  frame: { kit: Band; rel: Band }; openSky: { kit: Band }; orb: { kit: Band; rel: Band }; clouds: { kit: Band; rel: Band };
  fogBand: { kit: number; rel: number }; farLayer: { kit: Band; rel: Band }; wall: { kit: Band; rel: Band };
  terrainBody: { kit: Band; rel: Band }; lightBox: { kit: Band; rel: Band }; rim: { kit: number; rel: number };
  interior: { kit: Band }; rimToInterior: number; corner: { kit: number }; edgeStrip: { kit: number }; topStrip: { kit: number };
  lights: { lamp: { dots: number; within: number }; fireLarge: { dots: number; reach: number }; fireSmall: { dots: number; reach: number }; lantern: { dots: number; within: number }; beacon: { dots: number; within: number; reach: number } };
  fogPxPer320: number;
  speckleInfo: { frame: Band; lightBox: Band };
  /** masonryBands: the share of brick pixels per 10-row band below a wall's cap: the first band, rows 10-39, rows 40 on. */
  masonry: { first: number; mid: Band; deep: Band };
  /** lightBudget: at most `warmSources` warm lights in view, warm-lit pixels at most `warm` of the frame, halos round. */
  lightBudget: { warmSources: number; warm: number; halfLevel: number };
};
/**
 * The proven targets of the Moody Dithered Pixel style (heavy dither), as shares 0..1, measured with ditherStats /
 * ditherIn on the composed 320x180 frame (kit = share, rel = relaxedShare). Ranges are [low, high]; one number is a
 * minimum. Speckle is information only (about 0.02-0.04 per frame, 0.08-0.10 inside a light box).
 * Placement, not only the total: the interior (inside the vignette's rim zone) holds 3-8% kit and the rim zone at
 * least rimToInterior times the interior's share; the top strip (where the sky meets the rim) at least topStrip; the
 * bottom strip only the edgeStrip floor, so it may sit over near-black. openSky caps an open-sky rect inside the rim
 * zone (an item measured with ditherIn): the sky's heavy dither belongs to the top strip, not to the mid sky.
 * masonry (masonryBands): masonry under a lit cap keeps whole units as it sinks into the dark core: at least 80% unit
 * pixels in the first 10 rows under the cap, 45-72% per band in rows 10-39, 15-50% from row 40 on (the style's
 * reference frames: 81-96%, 48-68%, 16-47%). lightBudget, the style's default (a game's art direction may set its
 * own): at most 4 warm lights in view (the reference frames show 2-3), warm-lit pixels (R > B + 30, luminance > 45) at
 * most 2.6% of the frame (the reference 1.5-2.4%), and no halo denser than 3/16 at half its radius. The budget wins
 * over every per-light dot target.
 */
export const MOODY_TARGETS: MoodyTargets = {
  frame: { kit: [0.09, 0.17], rel: [0.17, 0.29] },
  openSky: { kit: [0, 0.10] },
  orb: { kit: [0.15, 0.25], rel: [0.25, 0.36] },
  clouds: { kit: [0.05, 0.09], rel: [0.08, 0.13] },
  fogBand: { kit: 0.10, rel: 0.20 },
  farLayer: { kit: [0.08, 0.09], rel: [0.16, 0.18] },
  wall: { kit: [0.08, 0.23], rel: [0.19, 0.33] },
  terrainBody: { kit: [0, 0.15], rel: [0, 0.23] },
  lightBox: { kit: [0.08, 0.10], rel: [0.17, 0.23] },
  rim: { kit: 0.20, rel: 0.35 },
  interior: { kit: [0.03, 0.08] },
  rimToInterior: 3,
  corner: { kit: 0.12 },
  edgeStrip: { kit: 0.09 },
  topStrip: { kit: 0.18 },
  lights: { lamp: { dots: 380, within: 26 }, fireLarge: { dots: 120, reach: 17 }, fireSmall: { dots: 120, reach: 15 }, lantern: { dots: 170, within: 26 }, beacon: { dots: 2600, within: 60, reach: 110 } },
  fogPxPer320: 900,
  speckleInfo: { frame: [0.02, 0.04], lightBox: [0.08, 0.10] },
  masonry: { first: 0.8, mid: [0.45, 0.72], deep: [0.15, 0.5] },
  lightBudget: { warmSources: 4, warm: 0.026, halfLevel: 3 },
};

/** The eight edge rects rimStats measures: four corners and four strips. */
export type RimRects = { cornerTL: Rect; cornerTR: Rect; cornerBL: Rect; cornerBR: Rect; top: Rect; bottom: Rect; left: Rect; right: Rect };
/** What rimStats() measures. */
export type RimStats = {
  rim: DitherIn; seam: DitherIn; interior: DitherIn; edges: Record<string, DitherIn & { rect: Rect }>; rects: RimRects;
  /** The rim zone's kit share over the interior's (null when the interior holds none). */
  rimToInterior: number | null;
  /** The four corners alone (cornerTL cornerTR cornerBL cornerBR), as `pixelriver pixel stats --json` names them. */
  corners: Record<string, DitherIn & { rect: Rect }>;
  /** The four strips alone (top bottom left right), as `pixelriver pixel stats --json` names them. */
  strips: Record<string, DitherIn & { rect: Rect }>;
  /**
   * With o.pal: rim pixels in a pattern whose lower step is under o.minStep; short = how many of them are on a ramp
   * shorter than minStep + 2 steps, which edgeLift cannot lift (give that ramp more steps, or bake the edge step into it).
   */
  atRisk?: { px: number; share: number; short: number };
  fails: string[]; ok: boolean;
};
/**
 * The rim-zone and edge-strip measure: how much ordered dither the frame's edges hold, where the vignette works.
 * rim = the vignette rim zone (vignetteMasks().rim, strength 1, seam 3: a third of a 320x180 frame); seam = its 3 px
 * seam bands; interior = inside the rim; edges = the four corners (15% x 20% of the frame) and the four strips (top and
 * bottom 20/180 of the height, left and right 24/320 of the width), each { px, kit, min, rel, cov, sp }.
 * corners / strips: the same eight split as `pixelriver pixel stats --json` splits them.
 * With o.pal: atRisk = rim pixels in a pattern between two steps of one ramp whose lower step is under o.minStep
 * (default 2): the content the edge rule (edgeLift) is about; atRisk.short = those on ramps too short for edgeLift.
 * Read atRisk on a layer, or on the frame composed with vignette: false: on a vignetted frame it also counts what the
 * vignette itself stepped down. rimToInterior = rim.kit / interior.kit (null when the interior holds no kit dither).
 * ok / fails check MOODY_TARGETS: rim, interior, rimToInterior, corner, topStrip for the top strip and edgeStrip for
 * the others (where the dither sits, not only how much).
 * @param img the composed frame
 */
export function rimStats(img: ImageLike | PixelBuffer, o: { pal?: Palette; stats?: DitherStats; strength?: number; seam?: number; minStep?: number } = {}): RimStats {
  const W = img instanceof Grid ? img.w : img.width, H = img instanceof Grid ? img.h : img.height;
  const st = o.stats || ditherStats(img, undefined, { pal: o.pal }), vm = vignetteMasks(W, H, o.strength ?? 1, o.seam ?? 3);
  const cw = Math.round(W * 0.15), ch = Math.round(H * 0.2), sh = Math.round((H * 20) / 180), sw = Math.round((W * 24) / 320);
  const rects: RimRects = {
    cornerTL: { x: 0, y: 0, w: cw, h: ch }, cornerTR: { x: W - cw, y: 0, w: cw, h: ch }, cornerBL: { x: 0, y: H - ch, w: cw, h: ch }, cornerBR: { x: W - cw, y: H - ch, w: cw, h: ch },
    top: { x: 0, y: 0, w: W, h: sh }, bottom: { x: 0, y: H - sh, w: W, h: sh }, left: { x: 0, y: sh, w: sw, h: H - 2 * sh }, right: { x: W - sw, y: sh, w: sw, h: H - 2 * sh },
  };
  const edges: Record<string, DitherIn & { rect: Rect }> = {}, corners: Record<string, DitherIn & { rect: Rect }> = {}, strips: Record<string, DitherIn & { rect: Rect }> = {};
  for (const [k, r] of Object.entries(rects)) { edges[k] = { ...ditherIn(st, r), rect: r }; (k.startsWith('corner') ? corners : strips)[k] = edges[k]; }
  const rim = ditherIn(st, vm.rim), seam = ditherIn(st, vm.seam), interior = ditherIn(st, vm.rim.map((v) => 1 - v));
  let atRisk: { px: number; share: number; short: number } | null = null;
  if (o.pal) {
    const pal = o.pal, minStep = o.minStep ?? 2, ids = new Uint16Array(W * H);
    for (let i = 0; i < W * H; i++) {
      if (img instanceof Grid) ids[i] = img.d[i];
      else if (img.data[i * 4 + 3] >= 128 && vm.rim[i]) ids[i] = pal.nearest(img.data[i * 4], img.data[i * 4 + 1], img.data[i * 4 + 2]);
    }
    let risk = 0, n = 0, short = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, c = ids[i];
      if (!vm.rim[i] || !c) continue;
      n++;
      const rn = pal._rampOf[c], s = pal._stepOf[c];
      let lo = s, hi = s;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const q = ids[yy * W + xx];
        if (q && pal._rampOf[q] === rn) { const t = pal._stepOf[q]; if (t < lo) lo = t; if (t > hi) hi = t; }
      }
      if (hi > lo && lo < minStep) { risk++; if (pal.ramps[rn].length < minStep + 2) short++; }
    }
    atRisk = { px: risk, share: n ? risk / n : 0, short };
  }
  const T = MOODY_TARGETS, fails: string[] = [];
  if (rim.kit < T.rim.kit) fails.push(`rim kit ${(rim.kit * 100).toFixed(1)}% < ${T.rim.kit * 100}%`);
  if (rim.rel < T.rim.rel) fails.push(`rim rel ${(rim.rel * 100).toFixed(1)}% < ${T.rim.rel * 100}%`);
  const [iLo, iHi] = T.interior.kit, rimToInterior = interior.kit > 0 ? rim.kit / interior.kit : null;
  if (interior.kit > iHi) fails.push(`interior kit ${(interior.kit * 100).toFixed(1)}% > ${iHi * 100}%`);
  if (interior.kit < iLo) fails.push(`interior kit ${(interior.kit * 100).toFixed(1)}% < ${iLo * 100}%`);
  if (rimToInterior !== null && rimToInterior < T.rimToInterior) fails.push(`rim : interior ${rimToInterior.toFixed(1)} < ${T.rimToInterior}`);
  for (const [k, e] of Object.entries(edges)) {
    const min = k.startsWith('corner') ? T.corner.kit : k === 'top' ? T.topStrip.kit : T.edgeStrip.kit;
    if (e.kit < min) fails.push(`${k} kit ${(e.kit * 100).toFixed(1)}% < ${min * 100}%`);
  }
  return { rim, seam, interior, rimToInterior, edges, corners, strips, rects, ...(atRisk ? { atRisk } : {}), fails, ok: !fails.length };
}

/**
 * A light lightStats() counts: its centre, the box radius to count in, a second radius (within), its name, and
 * optionally one side of it only (side: the half right of, left of, above or below the centre: a light whose other
 * half is cut by a wall or crowded by another light).
 */
export type LightProbe = { name?: string; x: number; y: number; r: number; within?: number; side?: 'left' | 'right' | 'top' | 'bottom' };
/** lightStats() per light: dots, dots within `within`, reach (r90 / r98), ordered share and the ring profile. */
export type LightStat = { dots: number; dotsWithin: number; r90: number; r98: number; ordered: number; profile: number[] };
/**
 * The light-layer measure: dots and reach per light, on the additive light image alone (frameLight, or a light
 * buffer you drew on black), where the pattern is pure. Lit = a non-black opaque pixel.
 * lights: [{ name, x, y, r, within? }] in the image's pixels (x, y = the light's centre; r = the box to count in;
 * within = a second radius to count dots inside, e.g. 26 for a lamp). Per light: dots (lit px within r), dotsWithin,
 * r90 / r98 (radius holding 90% / 98% of those dots: the reach), ordered (share of them in an ordered pattern, layer
 * mode) and profile (lit share per 2 px ring from the centre; o.ring sets the ring width). Overlapping lights count
 * each other's dots: render one light alone (frameLight(scene, camX, t, { only: [name] })) for a clean count, or count
 * one side (side: 'right'). A remap light: frameLight(scene, camX, t, { remap: true, only: [name] }).
 */
export function lightStats(light: ImageLike, lights: LightProbe[] = [], o: { ring?: number } = {}): { lit: number; ordered: number; lights: Record<string, LightStat> } {
  const W = light.width, H = light.height, d = light.data, lit = new Uint8Array(W * H), layer = createImage(W, H);
  let total = 0;
  for (let i = 0; i < W * H; i++) {
    const p = i * 4;
    if (d[p + 3] >= 128 && (d[p] | d[p + 1] | d[p + 2])) { lit[i] = 1; total++; layer.data[p] = d[p]; layer.data[p + 1] = d[p + 1]; layer.data[p + 2] = d[p + 2]; layer.data[p + 3] = 255; }
  }
  const st = ditherStats(layer, undefined, { layer: true }), out: Record<string, LightStat> = {};
  for (const L of lights) {
    const r = L.r, within = L.within ?? r, step = o.ring ?? 2, ds: number[] = [], rings: number[][] = [];
    let ord = 0, inW = 0;
    for (let y = Math.max(0, Math.floor(L.y - r)); y <= Math.min(H - 1, Math.ceil(L.y + r)); y++) for (let x = Math.max(0, Math.floor(L.x - r)); x <= Math.min(W - 1, Math.ceil(L.x + r)); x++) {
      const dist = Math.hypot(x - L.x, y - L.y);
      if (dist > r) continue;
      if (L.side && (L.side === 'right' ? x < L.x : L.side === 'left' ? x > L.x : L.side === 'bottom' ? y < L.y : y > L.y)) continue;
      const ri = Math.floor(dist / step);
      rings[ri] = rings[ri] || [0, 0]; rings[ri][1]++;
      const i = y * W + x;
      if (!lit[i]) continue;
      rings[ri][0]++; ds.push(dist); ord += st.orderedMap[i]; if (dist <= within) inW++;
    }
    ds.sort((a, b) => a - b);
    const q = (f: number) => (ds.length ? +ds[Math.min(ds.length - 1, Math.floor(ds.length * f))].toFixed(1) : 0);
    out[L.name ?? `${L.x},${L.y}`] = { dots: ds.length, dotsWithin: inW, r90: q(0.9), r98: q(0.98), ordered: ds.length ? ord / ds.length : 0,
      profile: Array.from(rings, (v) => (v && v[1] ? +(v[0] / v[1]).toFixed(3) : 0)) };
  }
  return { lit: total, ordered: st.share, lights: out };
}

/** What masonryBands() measures: per 10-row band the share of masonry pixels (luminance over `floor`), and the checks. */
export type MasonryBands = { floor: number; bands: { y: number; h: number; share: number }[]; fails: string[]; ok: boolean };
/**
 * How much masonry survives with depth: the share of pixels brighter than the backing (luminance over o.floor; default
 * the rect's darkest opaque luminance + 2) per o.band rows (10) from the rect's top, which is the first row under the
 * masonry's cap. ok / fails check MOODY_TARGETS.masonry: the first band, the bands in rows 10-39, the bands from row 40 on
 * (a last band under 5 rows is information). Measure a composed frame over the masonry's columns, or its own buffer.
 * @param rect in the image's pixels (a buffer's local pixels)
 */
export function masonryBands(img: ImageLike | PixelBuffer, rect: Rect, o: { floor?: number; band?: number } = {}): MasonryBands {
  const buf = img instanceof PixelBuffer ? img : null, rgba = img instanceof PixelBuffer ? null : img;
  const W = buf ? buf.w : rgba ? rgba.width : 0, H = buf ? buf.h : rgba ? rgba.height : 0;
  const ox = buf ? buf.ox : 0, oy = buf ? buf.oy : 0, step = Math.max(1, Math.round(o.band ?? 10));
  const x0 = Math.max(0, Math.round(rect.x) + ox), y0 = Math.max(0, Math.round(rect.y) + oy);
  const x1 = Math.min(W, Math.round(rect.x) + ox + Math.round(rect.w)), y1 = Math.min(H, Math.round(rect.y) + oy + Math.round(rect.h));
  const lum = (x: number, y: number): number => {
    const i = y * W + x;
    if (buf) return buf.d[i] ? buf.pal._lum[buf.d[i]] : -1;
    if (!rgba) return -1;
    const d = rgba.data, p = i * 4;
    return d[p + 3] < 128 ? -1 : 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
  };
  let dark = Infinity;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const l = lum(x, y); if (l >= 0 && l < dark) dark = l; }
  const floor = o.floor ?? (dark === Infinity ? 0 : dark + 2), bands: MasonryBands['bands'] = [];
  for (let b = y0; b < y1; b += step) {
    let n = 0, hit = 0;
    const e = Math.min(y1, b + step);
    for (let y = b; y < e; y++) for (let x = x0; x < x1; x++) { n++; if (lum(x, y) > floor) hit++; }
    bands.push({ y: b - oy, h: e - b, share: n ? hit / n : 0 });
  }
  const T = MOODY_TARGETS.masonry, fails: string[] = [], pc = (v: number) => `${(v * 100).toFixed(0)}%`;
  bands.forEach((bd, k) => {
    const from = k * step, rows = `rows ${from}-${from + bd.h - 1}`;
    if (bd.h < Math.min(5, step)) return;
    const band = from === 0 ? [T.first, 1] : from < 40 ? T.mid : T.deep;
    if (bd.share < band[0]) fails.push(`${rows}: masonry ${pc(bd.share)} < ${pc(band[0])}`);
    else if (bd.share > band[1]) fails.push(`${rows}: masonry ${pc(bd.share)} > ${pc(band[1])}`);
  });
  return { floor, bands, fails, ok: !fails.length };
}

/** One light source lightBudget() found: its name, centre, reach and whether it is warm and in view. */
export type BudgetSource = { name: string; x: number; y: number; r: number; warm: boolean; inView: boolean; halfLevel: number };
/** What lightBudget() measures. */
export type LightBudget = {
  sources: BudgetSource[]; warmSources: number; warm: { px: number; share: number }; layer: { px: number; share: number };
  boxy: string[]; fails: string[]; ok: boolean;
};
/**
 * The light budget of a gameplay frame: how many warm lights are in view, how much of the frame is warm-lit and
 * whether every halo is round. A light is the glows sharing a `name` (lightGlows gives every layer of one light its
 * name; an unnamed glow is a light of its own); it is warm when its additive colour has more red than blue (a remap
 * glow: when its map moves colours toward red), in view when its widest layer reaches the frame. Warm-lit pixels are
 * read on the composed frame (o.frame, or composeFrame(scene, camX, t)): R > B + 30 and luminance > 45, sprites and
 * props included; layer: the additive light layer's lit pixels (frameLight), information. boxy: lights whose widest
 * unbanded layer of r >= 6 is denser than halfLevel/16 at half its radius: a field that dense ends in a visible edge,
 * and on the 2 px dot grid a small one reads as a box (lower its core, or widen it with a lower core).
 * ok / fails check the style's default, MOODY_TARGETS.lightBudget; o.warmSources, o.warm and o.halfLevel take the
 * game's own (its art direction's light budget). The budget wins over every per-light dot target: merge or drop
 * lights, or thin them, before raising any one of them.
 */
export function lightBudget(scene: FrameScene, camX = 0, t = 0, o: { frame?: ImageLike; warmSources?: number; warm?: number; halfLevel?: number } = {}): LightBudget {
  const pal = scene.pal, W = scene.width ?? 320, H = scene.height ?? 180, camY = scene.camY || 0, T = MOODY_TARGETS.lightBudget;
  const maxSources = o.warmSources ?? T.warmSources, maxWarm = o.warm ?? T.warm, maxHalf = o.halfLevel ?? T.halfLevel;
  const groups = new Map<string, FrameGlow[]>();
  for (const g of scene.glows || []) { const k = g.name ?? `${g.x},${g.y}`; const l = groups.get(k); if (l) l.push(g); else groups.set(k, [g]); }
  const warmMap = (m: MapSpec): boolean => {
    const mp = pal.toMap(m);
    let s = 0;
    for (let i = 1; i <= pal.size; i++) if (mp[i] !== i) { const a = pal.rgbs[i], b = pal.rgbs[mp[i]]; s += (b[0] - b[2]) - (a[0] - a[2]); }
    return s > 0;
  };
  const sources: BudgetSource[] = [], boxy: string[] = [];
  for (const [name, gs] of groups) {
    const reach = (g: FrameGlow) => Math.max(g.r, g.rx ?? 0, g.ry ?? 0);
    const wide = gs.reduce((a, g) => (reach(g) > reach(a) ? g : a)), r = reach(wide), x = wide.x - camX, y = wide.y - camY;
    const warm = gs.some((g) => { if (g.map != null) return warmMap(g.map); const c = glowRGB(pal, g.color); return c[0] > c[2]; });
    const banded = wide.banded ?? (wide.min != null ? true : inStyle().glowBanded);
    const half = wide.bands ? bandLevel(wide.bands, 0.5) : banded ? glowLevel(wide.core ?? 12, 0.5, wide.falloff ?? 1.6, wide.min ?? inStyle().glowMin) : glowLevelSmooth(wide.core ?? 12, 0.5, wide.falloff ?? 1.6);
    const inView = x + r >= 0 && x - r < W && y + r >= 0 && y - r < H;
    sources.push({ name, x: wide.x, y: wide.y, r, warm, inView, halfLevel: half });
    if (inView && !wide.bands && wide.r >= 6 && half > maxHalf) boxy.push(name);
  }
  const frame = o.frame ?? composeFrame(scene, camX, t), fd = frame.data, light = frameLight(scene, camX, t);
  let warmPx = 0, opaque = 0, lit = 0;
  for (let p = 0; p < fd.length; p += 4) {
    if (fd[p + 3] < 128) continue;
    opaque++;
    if (fd[p] > fd[p + 2] + 30 && 0.299 * fd[p] + 0.587 * fd[p + 1] + 0.114 * fd[p + 2] > 45) warmPx++;
  }
  if (light) for (let p = 0; p < light.data.length; p += 4) if (light.data[p] | light.data[p + 1] | light.data[p + 2]) lit++;
  const warmSources = sources.filter((s) => s.warm && s.inView).length, share = opaque ? warmPx / opaque : 0, fails: string[] = [];
  if (warmSources > maxSources) fails.push(`${warmSources} warm lights in view > ${maxSources}: merge or drop the rest`);
  if (share > maxWarm) fails.push(`warm-lit ${(share * 100).toFixed(1)}% of the frame > ${(maxWarm * 100).toFixed(1)}%: fewer or thinner warm lights`);
  for (const b of boxy) fails.push(`${b}: its halo is ${sources.find((s) => s.name === b)?.halfLevel}/16 at half its radius (over ${maxHalf}/16): a dotted box; lower its core`);
  return { sources, warmSources, warm: { px: warmPx, share }, layer: { px: lit, share: lit / (W * H) }, boxy, fails, ok: !fails.length };
}

/** What loopHitch() finds. */
export type LoopHitch = { steps: number[]; median: number; max: number; ratio: number; seam: number | null; hardMax: number; hitches: number[]; endMatches: boolean | null; ok: boolean };
/**
 * The loop hitch test for an animated clip: pixels changed per frame step (and the seam from the last frame back to
 * the first). Dotted fog and light change many pixels every step by nature, so the test is for HITCHES, not a fixed
 * cap: no step above o.maxOverMedian (1.5) x the median step, and none above o.hardMax (3,500 px at 320x180, scaled by
 * the frame's area). o.end: the frame at t = loop length, which must equal frames[0] (endMatches).
 */
export function loopHitch(frames: ImageLike[], o: { maxOverMedian?: number; hardMax?: number; wrap?: boolean; end?: ImageLike } = {}): LoopHitch {
  if (!frames || frames.length < 2) throw new Error('pixel-kit: loopHitch needs at least 2 frames');
  const diff = (a: ImageLike, b: ImageLike) => { let n = 0; for (let p = 0; p < a.data.length; p += 4) if (a.data[p] !== b.data[p] || a.data[p + 1] !== b.data[p + 1] || a.data[p + 2] !== b.data[p + 2] || a.data[p + 3] !== b.data[p + 3]) n++; return n; };
  const steps: number[] = [];
  for (let i = 1; i < frames.length; i++) steps.push(diff(frames[i - 1], frames[i]));
  const seam = o.wrap === false ? null : diff(frames[frames.length - 1], frames[0]);
  if (seam != null) steps.push(seam);
  const sorted = steps.slice().sort((a, b) => a - b), median = sorted[sorted.length >> 1], max = sorted[sorted.length - 1];
  const mom = o.maxOverMedian ?? 1.5, hardMax = o.hardMax ?? Math.round((3500 * frames[0].width * frames[0].height) / 57600);
  const hitches: number[] = [];
  steps.forEach((s, i) => { if (s > hardMax || (median > 0 && s > mom * median)) hitches.push(i); });
  const endMatches = o.end ? diff(o.end, frames[0]) === 0 : null;
  return { steps, median, max, ratio: median ? max / median : 0, seam, hardMax, hitches, endMatches, ok: !hitches.length && endMatches !== false };
}

/** Nearest-neighbour SAMPLE of an enlarged capture back to art pixels: every n-th pixel at offset `offset` (default n / 2, the cell centre). */
export function downsample(img: ImageLike, n: number, offset = n >> 1): Image {
  const w = Math.floor(img.width / n), h = Math.floor(img.height / n), out = createImage(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = ((y * n + offset) * img.width + x * n + offset) * 4, p = (y * w + x) * 4;
    out.data[p] = img.data[s]; out.data[p + 1] = img.data[s + 1]; out.data[p + 2] = img.data[s + 2]; out.data[p + 3] = img.data[s + 3];
  }
  return out;
}

/**
 * Palette names per pixel of a rectangle, for claims like "the eye is ink0". A PixelBuffer is read in LOCAL
 * coordinates (its anchor); an RGBA image in pixels, each opaque pixel named by its exact palette colour, or
 * '~name' (the nearest) when it is off the palette. Empty / transparent pixels are '.'.
 * @param pal needed for an RGBA image
 * @returns text: one line per row, names padded to one width.
 */
export function dumpRegion(src: PixelBuffer | ImageLike, rect: Rect, pal?: Palette): { rows: string[][]; text: string } {
  const rows: string[][] = [];
  const P = src instanceof PixelBuffer ? src.pal : pal, exact = new Map<string, string>();
  if (!P) throw new Error('pixel-kit: dumpRegion on an RGBA image needs the palette');
  if (!(src instanceof PixelBuffer)) for (let i = 1; i <= P.size; i++) exact.set(P.rgbs[i].join(), P.names[i]);
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    const row: string[] = [];
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      if (src instanceof PixelBuffer) { const v = src.get(x, y); row.push(v ? P.names[v] : '.'); continue; }
      if (x < 0 || y < 0 || x >= src.width || y >= src.height) { row.push('.'); continue; }
      const p = (y * src.width + x) * 4, d = src.data;
      if (d[p + 3] < 128) { row.push('.'); continue; }
      const nm = exact.get(`${d[p]},${d[p + 1]},${d[p + 2]}`);
      row.push(nm || '~' + P.names[P.nearest(d[p], d[p + 1], d[p + 2])]);
    }
    rows.push(row);
  }
  const cw = Math.max(1, ...rows.flat().map((s) => s.length));
  return { rows, text: rows.map((r) => r.map((s) => s.padEnd(cw)).join(' ').trimEnd()).join('\n') };
}

/** What frameDiff() counts. share = silhouette / union (0 = the same outline). */
export type FrameDiff = { added: number; removed: number; silhouette: number; recoloured: number; union: number; share: number };
/**
 * What changed between two frames: silhouette pixels (opaque in one, empty in the other) and recoloured pixels.
 * PixelBuffers line up on their anchors (frames of one animation); RGBA images on their top-left corners.
 * @returns share = silhouette / union (0 = the same outline; a run cycle wants 0.1-0.4 between neighbouring frames).
 */
export function frameDiff(a: PixelBuffer | Mask, b: PixelBuffer | Mask): FrameDiff;
export function frameDiff(a: ImageLike, b: ImageLike): FrameDiff;
export function frameDiff(a: Measurable, b: Measurable): FrameDiff {
  let added = 0, removed = 0, rec = 0, union = 0;
  if (a instanceof Grid && b instanceof Grid) {
    const x0 = -Math.max(a.ox, b.ox), y0 = -Math.max(a.oy, b.oy), x1 = Math.max(a.w - a.ox, b.w - b.ox), y1 = Math.max(a.h - a.oy, b.h - b.oy);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const p = a.get(x, y), q = b.get(x, y);
      if (p || q) union++;
      if (p && !q) removed++; else if (!p && q) added++; else if (p && q && p !== q) rec++;
    }
  } else {
    if (a instanceof Grid || b instanceof Grid) throw new Error('pixel-kit: frameDiff compares two buffers or two RGBA images, not one of each');
    const W = Math.max(a.width, b.width), H = Math.max(a.height, b.height);
    const px = (im: ImageLike, x: number, y: number) => (x < im.width && y < im.height ? (y * im.width + x) * 4 : -1);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = px(a, x, y), j = px(b, x, y), p = i >= 0 && a.data[i + 3] >= 128, q = j >= 0 && b.data[j + 3] >= 128;
      if (p || q) union++;
      if (p && !q) removed++; else if (!p && q) added++;
      else if (p && q && (a.data[i] !== b.data[j] || a.data[i + 1] !== b.data[j + 1] || a.data[i + 2] !== b.data[j + 2])) rec++;
    }
  }
  return { added, removed, silhouette: added + removed, recoloured: rec, union, share: union ? (added + removed) / union : 0 };
}

/** One colour of colourCounts(): its name (null off the palette, then `nearest`), hex, count and share. */
export type ColourCount = { name: string | null; hex: string; count: number; share: number; nearest?: string };
/**
 * Pixels per colour, most used first: [{ name, hex, count, share }]. Off-palette colours of an RGBA image have
 * name null and `nearest` set (the closest palette colour). Accepts a PixelBuffer too (its own palette by default).
 */
export function colourCounts(img: ImageLike | PixelBuffer, pal?: Palette): ColourCount[] {
  const counts = new Map<number, number>();
  let total = 0;
  if (img instanceof PixelBuffer) {
    const p = pal || img.pal;
    for (const v of img.d) if (v) { counts.set(v, (counts.get(v) || 0) + 1); total++; }
    return [...counts].sort((m, q) => q[1] - m[1]).map(([v, n]) => ({ name: p.names[v], hex: p.hexes[v], count: n, share: n / total }));
  }
  if (!pal) throw new Error('pixel-kit: colourCounts on an RGBA image needs the palette');
  const d = img.data;
  for (let p = 0; p < d.length; p += 4) { if (d[p + 3] < 128) continue; const k = (d[p] << 16) | (d[p + 1] << 8) | d[p + 2]; counts.set(k, (counts.get(k) || 0) + 1); total++; }
  const byHex = new Map<number, number>();
  for (let i = 1; i <= pal.size; i++) byHex.set(parseInt(pal.hexes[i].slice(1), 16), i);
  return [...counts].sort((p, q) => q[1] - p[1]).map(([k, n]) => {
    const i = byHex.get(k), hex = toHex(k >> 16, (k >> 8) & 255, k & 255);
    return i ? { name: pal.names[i], hex, count: n, share: n / total } : { name: null, hex, count: n, share: n / total, nearest: pal.names[pal.nearest(k >> 16, (k >> 8) & 255, k & 255)] };
  });
}
