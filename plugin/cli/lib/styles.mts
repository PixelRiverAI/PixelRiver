// The style atlas: every art style PixelRiver can offer, as the plugin ships it in plugin/styles/atlas.json (built
// from the atlas markdown and gallery.json), and what the user can make of it now. `pixelriver styles` and the Style Browser read the atlas only through this module.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { capabilities, defaultServicesStatus } from './capabilities.mts';
import { CliError } from './output.mts';
import { PLUGIN_ROOT } from './paths.mts';
import { PROJECT_FILE, findProjectRoot } from './project.mts';
import { USABLE_STATES, untrustedRoots } from './services/detect.mts';
import { pixelriverHome } from './services/home.mts';
import type { StyleUI } from './style-ui.mts';
export type { StyleUI } from './style-ui.mts';
export { styleUiSheet } from './style-ui.mts';

/** How PixelRiver makes a style: in code (pixel art, vector, 3D), with an image generator, from 3D models, or a mix. */
export type StyleRoute = 'code-pixel' | 'code-vector' | 'code-3d' | 'mixed' | 'imagegen' | '3d-models';
/** A service a style cannot be made without. */
export type StyleNeed = 'image-gen' | '3d-models';
export type StyleTier = 'core' | 'sub' | 'more';
/**
 * One example picture of a style: `file` is `gallery/<id>/<name>.webp|png` under plugin/styles; `model` and `date`
 * (YYYY-MM-DD) say what made it and when; `quality` is the image model's setting; `effort`, `minutes` and `method`
 * describe an agent-built one; `pixelated` marks a native-resolution pixel picture, shown with hard pixels.
 */
export type StyleExample = { file: string; model: string; date: string; quality?: string; effort?: string; minutes?: number; method?: string; pixelated?: boolean };
/**
 * A style's value key: how dark its frames run and how many colours a code-drawn frame holds. `text` is the atlas's
 * words; `luminance` the band of a frame's mean luminance (Rec. 601, 0-255); `nearBlack` the least (`min`) and the
 * most (`max`) share (0-1) of the frame's pixels whose luminance is under `below`, one or both; `thirds` the most and
 * `thirdsMin` the least mean luminance of the frame's top, middle or bottom third of rows (where the dark sits, not
 * only how much: a frame can be in key with a grey lower half); `colours` the fewest colours a code-drawn frame at its
 * own size holds. A part the atlas does not name is absent.
 */
export type StyleValue = { text: string; luminance?: [number, number]; nearBlack?: { below: number; min?: number; max?: number }; thirds?: ValueThirds; thirdsMin?: ValueThirds; colours?: number };
/** The thirds of a frame's rows a value key may bound: the most (or the least) mean luminance of each one it names. */
export type ValueThirds = { top?: number; middle?: number; bottom?: number };
/** The luminance (0-255) under which a pixel counts as near-black when a value key names no other. */
export const NEAR_BLACK_BELOW = 40;
/** The thirds of a frame's rows, top first. */
export const VALUE_THIRDS = ['top', 'middle', 'bottom'] as const;

/** The atlas technique (axes.technique) of a style drawn on a pixel grid: the only one whose ordered dither can be held to a band. */
export const PIXEL_TECHNIQUE = 'pixel';

/** How light a value key runs: what its hints and the prompt value pass are worded for. */
export type KeyLevel = 'dark' | 'mid' | 'bright';
/** A key whose mean-luminance band has its middle under this (0-255) is dark: the 0.34 cut of style-guess.mts `key`. */
export const KEY_DARK_BELOW = 87;
/** A key whose mean-luminance band has its middle over this (0-255) is bright: the 0.58 cut of style-guess.mts `key`. */
export const KEY_BRIGHT_ABOVE = 148;
/**
 * A value key's level. With a mean-luminance band: its middle under KEY_DARK_BELOW is dark, over KEY_BRIGHT_ABOVE
 * bright, else mid. Without one: dark when it asks for at least half the frame near-black, or names thirds caps that
 * are all under KEY_DARK_BELOW; bright when it names thirds floors that are all over KEY_BRIGHT_ABOVE; else mid.
 */
export function keyLevel(v: StyleValue): KeyLevel {
  if (v.luminance) {
    const middle = (v.luminance[0] + v.luminance[1]) / 2;
    return middle < KEY_DARK_BELOW ? 'dark' : middle > KEY_BRIGHT_ABOVE ? 'bright' : 'mid';
  }
  if (v.nearBlack?.min !== undefined && v.nearBlack.min >= 0.5) return 'dark';
  const named = (t: ValueThirds | undefined) => (t ? VALUE_THIRDS.flatMap((k) => { const c = t[k]; return c === undefined ? [] : [c]; }) : []);
  const caps = named(v.thirds), floors = named(v.thirdsMin);
  if (caps.length > 0 && caps.every((c) => c < KEY_DARK_BELOW)) return 'dark';
  return floors.length > 0 && floors.every((c) => c > KEY_BRIGHT_ABOVE) ? 'bright' : 'mid';
}

/**
 * One style. `genres` are its one or two game-type tags, and `scene` and `hud` say what its example pictures show
 * (`hud` is "none" for a scene without one). `ui` is the matching interface direction and specimen, kept with the
 * gallery entry so it always travels with the art style. The rest comes from the atlas markdown.
 * `tells` are what sets it apart in a picture, `prompt` is the style block for an image prompt and `avoid` its avoid
 * words, `method` is how PixelRiver builds it, `refs` are reference games (for a person to look up, never for a prompt).
 * `value` is its value key, absent for a style that names none. A version of `examples` that was not made is absent.
 * `aka` are its other names, shown beside its own; `search` (absent when it has none) are words a person may say for
 * it that are never shown as a name for it (a studio's or a person's name): styleByWords reads both.
 */
export type StyleEntry = {
  id: string; name: string; family: string; tier: StyleTier; parent: string | null;
  route: StyleRoute; needs: StyleNeed[]; description: string; tells: string[]; cameras: string[]; genres: string[];
  scene: string; hud: string; ui: StyleUI; prompt: string; avoid: string; method: string; defaults: Record<string, unknown>;
  confidence: string; examples: { imagegen?: StyleExample; agent?: StyleExample }; value?: StyleValue;
  subs: string[]; dimension: string; optional: string; aka: string[]; adjectives: string[]; genresAll: string[];
  tones: string[]; axes: Record<string, string>; refs: string[]; neighbours: string; cookoff: string[]; search?: string[];
};
/** What the user can run now: an image generator, a 3D model service, Blender. */
export type Abilities = { image: boolean; models3d: boolean; blender: boolean };

export const STYLE_ROUTES: readonly StyleRoute[] = Object.freeze(['code-pixel', 'code-vector', 'code-3d', 'imagegen', '3d-models', 'mixed']);
export const STYLE_NEEDS: readonly StyleNeed[] = Object.freeze(['image-gen', '3d-models']);
export const STYLE_TIERS: readonly StyleTier[] = Object.freeze(['core', 'sub', 'more']);
/**
 * The game types a style's `genres` tags come from (one or two a style, from gallery.json): the Style Browser's genre
 * filter lists them, so a type is one word for every style that fits it. A style's own, finer genre words are its
 * `genresAll`.
 */
export const STYLE_GENRES: readonly string[] = Object.freeze([
  'Action', 'Adventure', 'Arcade', 'Card', 'Exploration', 'Fighting', 'Horror', 'Metroidvania', 'Mystery', 'Party',
  'Platformer', 'Point-and-click', 'Puzzle', 'Racing', 'Rhythm', 'Roguelike', 'RPG', 'Sandbox', 'Shooter', 'Simulation',
  'Strategy', 'Survival', 'Visual novel',
]);
/** The six families, in the atlas's order: `id` is an entry's `family` (and its file in the atlas), `title` what a person reads. */
export const STYLE_FAMILIES: readonly { id: string; title: string }[] = Object.freeze([
  { id: 'pixel', title: 'Pixel' },
  { id: 'illustrative-2d', title: 'Illustrative 2D' },
  { id: 'graphic-2d', title: 'Graphic 2D' },
  { id: 'stylized-3d', title: 'Stylized 3D' },
  { id: 'realistic-3d', title: 'Realistic 3D' },
  { id: 'hybrid', title: 'Hybrid 2D/3D' },
].map((f) => Object.freeze(f)));

/** The services card of what the agent makes in code itself (plugin/services/providers/agent.json): never a service a style needs. */
const IN_CODE_PROVIDER = 'agent';
const STYLES_ROOT = path.join(PLUGIN_ROOT, 'styles');
const ATLAS_FILE = path.join(STYLES_ROOT, 'atlas.json');
/** The absolute folder of the styles' example pictures: one folder a style, `<id>/` (galleryPath names each picture). */
export const GALLERY_DIR = path.join(STYLES_ROOT, 'gallery');
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EXAMPLE_FILE_RE = /^gallery\/([a-z0-9-]+)\/[a-z0-9][a-z0-9._-]*\.(?:webp|png)$/;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const isTextList = (v: unknown): v is string[] => Array.isArray(v) && v.every(isText);
const isRoute = (v: unknown): v is StyleRoute => STYLE_ROUTES.some((r) => r === v);
const isNeed = (v: unknown): v is StyleNeed => STYLE_NEEDS.some((n) => n === v);
const isTier = (v: unknown): v is StyleTier => STYLE_TIERS.some((t) => t === v);
const isTextMap = (v: unknown): v is Record<string, string> => isObj(v) && Object.values(v).every((x) => typeof x === 'string');

/** Materials, drawings and compositions the UI specimen can show. Every style chooses its own combination. */
export const UI_FRAMES = [
  'bit', 'console', 'crt', 'relic', 'etched', 'scroll', 'lacquer', 'gummy', 'slap', 'edge', 'cutout', 'stitch',
  'wash', 'grid', 'quiet', 'glow', 'window', 'tactical', 'slate', 'wood', 'iron',
] as const;
const UI_LAYOUTS = ['pips', 'counter', 'timer', 'party', 'meters', 'duel', 'bag', 'dialogue', 'command', 'bare',
  'needle', 'dots', 'gauge', 'speed', 'dial', 'compass', 'reticle', 'line', 'clock'];
const UI_MOTIFS = ['heart', 'star', 'bolt', 'leaf', 'shell', 'flame', 'jar', 'letter', 'shield', 'eye', 'gem',
  'gear', 'moon', 'key', 'flower', 'drop', 'sun', 'feather', 'clock', 'pin', 'cube', 'sword', 'wing', 'parcel',
  'mask', 'seed', 'crown', 'note', 'beacon', 'compass', 'fish', 'book', 'ticket', 'skull'];

/** The browser draws only named compositions, shapes and six-digit colours. */
export function uiProblem(v: unknown): string | null {
  if (!isObj(v)) return 'missing interface direction';
  for (const k of ['name', 'direction', 'type', 'title']) {
    if (!isText(v[k])) return `missing ${k}`;
  }
  if (!UI_FRAMES.some((f) => f === v.frame)) return 'unknown frame';
  if (!UI_LAYOUTS.some((l) => l === v.layout)) return 'unknown layout';
  if (!UI_MOTIFS.some((m) => m === v.motif)) return 'unknown motif';
  for (const k of ['plate', 'ink', 'accent', 'signal']) {
    if (!isText(v[k]) || !/^#[\da-f]{6}$/i.test(v[k])) return `${k} must be #RRGGBB`;
  }
  return null;
}

/**
 * What is wrong with `v` as an example picture of style `id`, or null when it is one: a `file` inside that style's
 * gallery folder (never a path that leaves plugin/styles), a `model`, a `date`, and optional fields of the right type.
 */
export function exampleProblem(v: unknown, id: string): string | null {
  if (!isObj(v)) return 'must be an object';
  if (typeof v.file !== 'string' || EXAMPLE_FILE_RE.exec(v.file)?.[1] !== id) return `file must be gallery/${id}/<name>.webp or .png`;
  if (!isText(v.model)) return 'model is missing';
  if (typeof v.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v.date)) return 'date must be YYYY-MM-DD';
  for (const k of ['quality', 'effort', 'method']) if (v[k] !== undefined && !isText(v[k])) return `${k} must be text`;
  if (v.minutes !== undefined && !(typeof v.minutes === 'number' && Number.isFinite(v.minutes) && v.minutes >= 0)) return 'minutes must be a number';
  if (v.pixelated !== undefined && typeof v.pixelated !== 'boolean') return 'pixelated must be true or false';
  return null;
}

const isExample = (v: unknown, id: string): v is StyleExample => exampleProblem(v, id) === null;

/**
 * The parts of a value key, each as its words in the markdown: a dark key's floors and caps and a bright or mid key's
 * alike. A near-black part may leave out "(luminance < <n>)" (NEAR_BLACK_BELOW) and "of pixels".
 */
const VALUE_PARTS = [
  { kind: 'mean', re: /^mean luminance (\d+)-(\d+)$/, words: 'mean luminance <lo>-<hi>' },
  { kind: 'near-least', re: /^near-black(?: \(luminance < (\d+)\))? at least (\d+(?:\.\d+)?)%(?: of pixels)?$/, words: 'near-black (luminance < <n>) at least <p>% of pixels' },
  { kind: 'near-most', re: /^near-black(?: \(luminance < (\d+)\))? at most (\d+(?:\.\d+)?)%(?: of pixels)?$/, words: 'near-black (luminance < <n>) at most <p>% of pixels' },
  { kind: 'third-most', re: /^(top|middle|bottom) third mean luminance at most (\d+)$/, words: '<top|middle|bottom> third mean luminance at most <n>' },
  { kind: 'third-least', re: /^(top|middle|bottom) third mean luminance at least (\d+)$/, words: '<top|middle|bottom> third mean luminance at least <n>' },
  { kind: 'colours', re: /^colours in a code-drawn frame at least (\d+)$/, words: 'colours in a code-drawn frame at least <n>' },
] as const;

/** Every part a value key may hold, in its words, joined as a key line joins them: the grammar a message prints. */
export const VALUE_KEY_GRAMMAR = VALUE_PARTS.map((p) => p.words).join(' · ');

/**
 * A style's value key from its atlas words (`- **value:**`, parts separated by " · ": "mean luminance 18-36",
 * "near-black (luminance < 40) at least 75% of pixels" or "at most 30% of pixels" (one or both, at one luminance),
 * "bottom third mean luminance at most 24" or "at least 90" (top, middle or bottom, each bound once), "colours in a
 * code-drawn frame at least 90"), or the problems that keep it from being one: a part it does not know, a part named
 * twice, a number out of range, a floor over its cap.
 */
export function parseValueKey(text: string): { value: StyleValue | null; problems: string[] } {
  const problems: string[] = [];
  const value: StyleValue = { text };
  const seen = new Set<string>();
  for (const part of text.split(' · ').map((p) => p.trim())) {
    const spec = VALUE_PARTS.find((p) => p.re.test(part));
    const m = spec ? spec.re.exec(part) : null;
    if (!spec || !m) {
      problems.push(`unknown value part "${part}" (the parts: ${VALUE_KEY_GRAMMAR})`);
      continue;
    }
    const third = spec.kind === 'third-most' || spec.kind === 'third-least' ? VALUE_THIRDS.find((t) => t === m[1]) : undefined;
    const id = third ? `${spec.kind}:${third}` : spec.kind;
    if (seen.has(id)) problems.push(`value part named twice: ${part}`);
    seen.add(id);
    if (spec.kind === 'mean') {
      const a = Number(m[1]), b = Number(m[2]);
      if (a > b || b > 255) problems.push(`mean luminance ${a}-${b} must run low to high within 0-255`);
      value.luminance = [a, b];
    } else if (spec.kind === 'near-least' || spec.kind === 'near-most') {
      const below = m[1] === undefined ? NEAR_BLACK_BELOW : Number(m[1]), share = Number(m[2]);
      if (below < 1 || below > 255 || share > 100) problems.push(`near-black needs a luminance of 1-255 and a share of at most 100%: ${part}`);
      if (value.nearBlack && value.nearBlack.below !== below) problems.push(`the near-black parts must name one luminance (${value.nearBlack.below} and ${below}): ${part}`);
      const prev = value.nearBlack ?? { below };
      value.nearBlack = spec.kind === 'near-least' ? { ...prev, min: share / 100 } : { ...prev, max: share / 100 };
    } else if (third) {
      const n = Number(m[2]);
      if (n > 255) problems.push(`a third's mean luminance must be within 0-255: ${part}`);
      if (spec.kind === 'third-most') value.thirds = { ...value.thirds, [third]: n };
      else value.thirdsMin = { ...value.thirdsMin, [third]: n };
    } else {
      const n = Number(m[1]);
      if (n < 1) problems.push(`colours must be at least 1: ${part}`);
      value.colours = n;
    }
  }
  const nb = value.nearBlack;
  // the percents as written: a share times 100 carries float noise (7.000000000000001)
  const percent = (share: number) => Math.round(share * 1e6) / 1e4;
  if (nb?.min !== undefined && nb.max !== undefined && nb.min > nb.max) problems.push(`near-black at least ${percent(nb.min)}% is over its at most ${percent(nb.max)}%`);
  for (const k of VALUE_THIRDS) {
    const lo = value.thirdsMin?.[k], hi = value.thirds?.[k];
    if (lo !== undefined && hi !== undefined && lo > hi) problems.push(`the ${k} third's at least ${lo} is over its at most ${hi}`);
  }
  return problems.length ? { value: null, problems } : { value, problems };
}

/** A `- Value key (<state>): <parts>` line of art/direction.md (the parts in the atlas's words), as `pixel stats` reads it. */
export const VALUE_KEY_LINE = /^[ \t]*[-*][ \t]+Value key \(([^)\n]+)\):[ \t]*(.+?)[ \t]*$/gim;
/** A list item that starts with "Value key" in any shape (bold, no state, no colon). */
const VALUE_KEY_ITEM = /^[ \t]*[-*][ \t]+(?:\*\*|__)?Value key\b/i;
/** A line that ends a list item: blank, another item, a heading, a table row, a fence or a quote. */
const ITEM_END = /^\s*$|^[ \t]*(?:[-*+][ \t]|\d+[.)][ \t]|#|\||`{3,}|~{3,}|>)/;

/**
 * What keeps the value-key lines of an art direction page from reading as `pixel stats` reads them (one line each,
 * `- Value key (<state>): ` and the parts alone): a part it does not know, a line wrapped onto the next one, a "Value
 * key" item in another shape (`pixel stats` would skip it and hold the frame to the style's key). Lines are 1-based;
 * fenced code is skipped.
 */
export function valueKeyLineProblems(text: string): Array<{ line: number; state: string | null; problem: string }> {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out: Array<{ line: number; state: string | null; problem: string }> = [];
  let fence: string | null = null;
  lines.forEach((l, i) => {
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(l);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      return;
    }
    if (f) {
      fence = f[1];
      return;
    }
    if (!VALUE_KEY_ITEM.test(l)) return;
    const m = new RegExp(VALUE_KEY_LINE.source, 'i').exec(l);
    if (!m) {
      out.push({ line: i + 1, state: null, problem: 'is not in the shape "- Value key (<state>): <parts>" (no bold, the state in brackets, then a colon)' });
      return;
    }
    const state = m[1].trim();
    const next = lines[i + 1];
    if (next !== undefined && !ITEM_END.test(next)) out.push({ line: i + 1, state, problem: `wraps onto line ${i + 2}: the parts must sit on this one line` });
    const read = parseValueKey(m[2]);
    if (!read.value) out.push({ line: i + 1, state, problem: `does not read: ${read.problems.join('; ')}` });
  });
  return out;
}

/** What is wrong with `v` as an entry's value key (atlas.json), or null when it is one. */
function valueProblem(v: unknown): string | null {
  if (!isObj(v) || !isText(v.text)) return 'value must be an object with its text';
  const extra = Object.keys(v).filter((k) => !['text', 'luminance', 'nearBlack', 'thirds', 'thirdsMin', 'colours'].includes(k));
  if (extra.length) return `value: unknown ${extra.join(', ')}`;
  const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
  const share = (x: unknown) => x === undefined || (num(x) && x >= 0 && x <= 1);
  const lum = v.luminance;
  if (lum !== undefined && !(Array.isArray(lum) && lum.length === 2 && num(lum[0]) && num(lum[1]) && lum[0] <= lum[1])) return 'value.luminance';
  const nb = v.nearBlack;
  if (nb !== undefined && !(isObj(nb) && num(nb.below) && (nb.min !== undefined || nb.max !== undefined) && share(nb.min) && share(nb.max))) return 'value.nearBlack';
  for (const key of ['thirds', 'thirdsMin'] as const) {
    const th = v[key];
    if (th !== undefined && !(isObj(th) && Object.keys(th).length > 0 && Object.entries(th).every(([k, x]) => VALUE_THIRDS.some((t) => t === k) && num(x) && x >= 0 && x <= 255))) return `value.${key}`;
  }
  if (v.colours !== undefined && !(num(v.colours) && v.colours >= 1)) return 'value.colours';
  return null;
}

/** What is wrong with `v` as a style entry (the field, and for an example why), or null when it is one. */
function entryProblem(v: unknown): string | null {
  if (!isObj(v)) return 'an entry is not an object';
  const id = v.id;
  if (typeof id !== 'string' || !ID_RE.test(id)) return 'an entry has no id';
  for (const k of ['name', 'family', 'description', 'prompt', 'avoid', 'method', 'confidence', 'dimension', 'neighbours']) if (!isText(v[k])) return `${id}: ${k}`;
  for (const k of ['scene', 'hud', 'optional']) if (typeof v[k] !== 'string') return `${id}: ${k}`;
  const problem = uiProblem(v.ui);
  if (problem) return `${id}: ui: ${problem}`;
  for (const k of ['tells', 'cameras', 'genres', 'refs']) {
    const list = v[k];
    if (!isTextList(list) || list.length < 1) return `${id}: ${k}`;
  }
  for (const k of ['subs', 'aka', 'adjectives', 'genresAll', 'tones', 'cookoff']) if (!isTextList(v[k])) return `${id}: ${k}`;
  if (v.search !== undefined && !(isTextList(v.search) && v.search.length > 0)) return `${id}: search`;
  if (!STYLE_FAMILIES.some((f) => f.id === v.family)) return `${id}: family`;
  if (!isTier(v.tier)) return `${id}: tier`;
  if (v.parent !== null && !(typeof v.parent === 'string' && ID_RE.test(v.parent))) return `${id}: parent`;
  if (!isRoute(v.route)) return `${id}: route`;
  if (!Array.isArray(v.needs) || !v.needs.every(isNeed)) return `${id}: needs`;
  if (!isObj(v.defaults)) return `${id}: defaults`;
  if (!isTextMap(v.axes)) return `${id}: axes`;
  if (v.value !== undefined) {
    const why = valueProblem(v.value);
    if (why) return `${id}: ${why}`;
  }
  if (!isObj(v.examples)) return `${id}: examples`;
  for (const k of Object.keys(v.examples)) {
    if (k !== 'imagegen' && k !== 'agent') return `${id}: examples.${k}`;
    const why = exampleProblem(v.examples[k], id);
    if (why) return `${id}: examples.${k}: ${why}`;
  }
  return null;
}

/** The type guard behind the atlas: every field of StyleEntry is checked by entryProblem. */
const isStyleEntry = (v: unknown): v is StyleEntry => entryProblem(v) === null;

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

/** The refusal for an atlas that cannot be used: one sentence, the code `styles-atlas` and what to do. */
function atlasError(why: string): CliError {
  return new CliError(`the style atlas (plugin/styles/atlas.json) cannot be used: ${why}`, 1, {
    error: { code: 'styles-atlas', fix: 'update or reinstall the PixelRiver plugin' },
  });
}

/**
 * The styles of an atlas.json text, each checked field by field (the file is data, so nothing is taken on trust):
 * unique ids, and every parent an entry. Frozen. Throws a CliError with code `styles-atlas` that names the first
 * problem; nothing is returned from a file that has one.
 */
export function parseAtlas(text: string): readonly StyleEntry[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw atlasError(`it is not JSON (${err instanceof Error ? err.message : String(err)})`);
  }
  const list: unknown = isObj(data) ? data.styles : undefined;
  if (!Array.isArray(list) || list.length === 0) throw atlasError('it has no "styles" list');
  const entries: StyleEntry[] = [];
  const ids = new Set<string>();
  for (const item of list) {
    if (!isStyleEntry(item)) throw atlasError(entryProblem(item) ?? 'an entry is malformed');
    if (ids.has(item.id)) throw atlasError(`${item.id} is listed twice`);
    ids.add(item.id);
    entries.push(item);
  }
  for (const e of entries) if (e.parent !== null && !ids.has(e.parent)) throw atlasError(`${e.id}: parent ${e.parent} is not a style`);
  return deepFreeze(entries);
}

let cached: { list: readonly StyleEntry[]; byId: Map<string, StyleEntry> } | null = null;

function atlas(): { list: readonly StyleEntry[]; byId: Map<string, StyleEntry> } {
  if (cached) return cached;
  let text: string;
  try {
    text = readFileSync(ATLAS_FILE, 'utf8');
  } catch (err) {
    throw atlasError(`it cannot be read (${err instanceof Error ? err.message : String(err)})`);
  }
  const list = parseAtlas(text);
  cached = { list, byId: new Map(list.map((e) => [e.id, e])) };
  return cached;
}

/** Every style, in the atlas's order (family, then core styles with their sub-styles, then the rest). Read once. */
export function loadAtlas(): readonly StyleEntry[] {
  return atlas().list;
}

/**
 * The ids styles had before 0.10.0, each with the id the style has now. A game made with an earlier PixelRiver holds
 * the old id (pixelriver/project.json `style`, the style line of art/direction.md, a style review's picks), and a
 * person may still type it: styleById takes either, and what PixelRiver writes names the id of now.
 */
export const RENAMED_STYLE_IDS: ReadonlyMap<string, string> = new Map([
  ['hd-2d', 'pixel-diorama'],
  ['game-boy', 'pocket-4shade'],
  ['master-system', '8bit-plus'],
]);

/** The id a style has now: `id` itself unless it is an id of before (RENAMED_STYLE_IDS). */
export const currentStyleId = (id: string): string => RENAMED_STYLE_IDS.get(id) ?? id;

/** The style with this id, or null. An id a style had before (RENAMED_STYLE_IDS) gives the style under its id of now. */
export function styleById(id: string): StyleEntry | null {
  return atlas().byId.get(currentStyleId(id)) ?? null;
}

/**
 * Words as they are compared: lower case, without an aside in brackets ("super-deformed (SD)") or quotes, and every
 * run of spaces, hyphens or underscores as one space.
 */
const wordsKey = (text: string): string => text.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/["'‘’“”]/g, '').replace(/[\s_-]+/g, ' ').trim();

/**
 * The style of `atlas` a person's words name: its name, one of its other names (`aka`) or one of its search words
 * (`search`, never shown), compared whole and without regard to case, quotes or hyphens ("the supergiant look",
 * "Pixel Diorama"). Null when no style has the words, or when more than one does (the words do not choose).
 */
export function styleByWords(words: string, atlasList: readonly StyleEntry[] = loadAtlas()): StyleEntry | null {
  const key = wordsKey(words);
  if (key === '') return null;
  const hits = atlasList.filter((e) => [e.name, ...e.aka, ...(e.search ?? [])].some((w) => wordsKey(w) === key));
  return hits.length === 1 ? hits[0] : null;
}

/** Whether every service the style needs is one the user can run (a code route needs none). Blender is never a need. */
export function canMakeNow(e: StyleEntry, ab: Abilities): boolean {
  return e.needs.every((need) => (need === 'image-gen' ? ab.image : ab.models3d));
}

/**
 * The absolute file of a style's example picture (`imagegen`: made by an image model; `agent`: built by an agent in
 * code), under the plugin's styles folder, or null when that version was not made. The file is not opened here: a
 * caller that shows it checks that it exists.
 */
export function galleryPath(e: StyleEntry, v: 'imagegen' | 'agent'): string | null {
  const example = e.examples[v];
  if (!example || !isExample(example, e.id)) return null;
  return path.join(STYLES_ROOT, ...example.file.split('/'));
}

/**
 * What the user can run now, for the project (or plain folder) at `root`. Image: `pixelriver image` has a provider
 * (`capabilities().image.preferred`), or a usable services row (ready, free or unverified) of kind `image-gen`. 3D
 * models: a usable row of kind `3d-gen`. Blender: a usable row of the provider `blender`. The rows of the provider
 * `agent` never count: they are what the agent draws or models in code itself, always free, which is what a code
 * route already is, not an image generator or a model service. The services are read once and shared with
 * capabilities(); a services status that fails is thrown, not counted as "nothing".
 * @param [deps] test seams: `status` in place of the services status, `env` in place of the process environment
 */
export async function abilitiesNow(root: string, deps: { status?: typeof defaultServicesStatus; env?: Record<string, string | undefined> } = {}): Promise<Abilities> {
  const env = deps.env ?? process.env;
  const status = deps.status ?? defaultServicesStatus;
  const found = findProjectRoot(root);
  const projectRoot = existsSync(path.join(found, PROJECT_FILE)) ? found : null;
  const reading = Promise.resolve().then(() => status({ home: pixelriverHome(env), projectRoot, env, exclude: untrustedRoots(root) }));
  // only `image.preferred` is read: no ComfyUI probe and no Playwright lookup, which it does not depend on
  const caps = capabilities({ env, cwd: root, servicesStatus: () => reading, probeHttp: async () => false, resolvePlaywright: () => null });
  const [{ image }, { rows }] = await Promise.all([caps, reading]);
  const usable = rows.filter((r) => USABLE_STATES.includes(r.state) && r.provider !== IN_CODE_PROVIDER);
  return {
    image: image.preferred !== null || usable.some((r) => r.kind === 'image-gen'),
    models3d: usable.some((r) => r.kind === '3d-gen'),
    blender: usable.some((r) => r.provider === 'blender'),
  };
}
