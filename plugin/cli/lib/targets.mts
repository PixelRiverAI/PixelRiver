// What the look review (pixelriver targets review, ./play-review.mts) and the playtest window's notes (./play.mts) share of
// the target images: the drafts a review can show (`findFrames`), the state an image is for, the marks a note puts on
// an image (box, pen or pin; change this or keep this) normalised to 0-1 and drawn on a PNG, the "but keep its" aspects
// of an X'd image, and typed text cleaned.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { field } from './guards.mts';
import { CliError } from './output.mts';
import { isInsideRel, toPosix } from './paths.mts';
import { drawGlyphs, glyphsSize } from './sheet.mts';
import type { Surface } from './sheet.mts';

/** One mark, as markFrom keeps it (coordinates 0-1 of the frame); `label` is the number a review shows instead of its place in the list. */
type Mark = { n?: number; kind: string; box: number[]; note?: string; where?: string; label?: unknown } & ({ shape: 'pen'; points: number[][] } | { shape: 'box' | 'pin'; points?: number[][] });

export const DRAFTS_DIR = path.join('.pixelriver', 'drafts', 'images');
/** Image files a review shows (raster images a browser draws). */
export const FRAME_EXTS = Object.freeze(['.png', '.jpg', '.jpeg', '.webp']);
/** Images in one look-review round. */
export const MAX_FRAMES = 60;
export const MAX_PEN_POINTS = 400;
export const MAX_MARK_NOTE = 500;
/** "But keep its …": what the user still wants from an image they X'd (id, words). */
export const KEEP_ASPECTS = Object.freeze([
  ['palette', 'palette'],
  ['layout', 'layout and composition'],
  ['camera', 'camera and framing'],
  ['characters', 'characters and creatures'],
  ['hud', 'HUD and UI'],
  ['lighting', 'lighting'],
  ['mood', 'mood'],
]);
/** Mark kinds (id, words) and the colours they are drawn in. */
export const MARK_KINDS = Object.freeze([
  ['change', 'change this'],
  ['keep', 'keep this'],
]);
const MARK_RGB: Readonly<Record<string, number[]>> = Object.freeze({ change: [255, 69, 58], keep: [48, 209, 88] });
const MARK_SHAPES: readonly unknown[] = Object.freeze(['box', 'pen', 'pin']);
const fail = (message: string, code: string, fix?: string) => new CliError(message, 1, { error: { code, ...(fix ? { fix } : {}) } });

/** The path `pixelriver image` keys a sidecar output by: project-relative with forward slashes inside the project, else absolute. */
function shownPath(root: string, file: string) {
  const rel = path.relative(root, file);
  return isInsideRel(rel) ? toPosix(rel) : toPosix(path.resolve(file));
}

/** The state a frame file is for: its name without trailing `-<n>` numbers (`core-gameplay-2.png` is core-gameplay). */
export function stateOf(file: unknown) {
  const stem = path.parse(String(file)).name.toLowerCase();
  const state = stem.replace(/(?:[-_]\d+)+$/, '').replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  return state || 'frames';
}
/** `core-gameplay` reads "Core gameplay". */
export function stateTitle(state: unknown) {
  const t = String(state).replace(/[-_]+/g, ' ').trim();
  return t ? t[0].toUpperCase() + t.slice(1) : 'Frames';
}

/**
 * An emoji tag sequence (a subdivision flag: the black flag, tag characters, the cancel tag), captured so it is kept
 * whole, or one control, format or separator character.
 */
const CLEAN_RE = /(\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F})|[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
/** Kept among the control and format characters: new line, tab, and the joiners ZWNJ and ZWJ. */
const KEPT = new Set(['\n', '\t', '\u200C', '\u200D']);

/**
 * Text the user typed: control and format characters out, \r\n as \n, trimmed, at most `max` characters. Kept: new
 * lines and tabs, the joiners that Persian, Indic scripts and emoji sequences need, and tag characters inside an emoji
 * tag sequence. Tag characters anywhere else are invisible and spell ASCII, so they go.
 */
export function cleanText(value: unknown, max: number) {
  const s = String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(CLEAN_RE, (c: string, sequence: string | undefined) => sequence ?? (KEPT.has(c) ? c : ''))
    .trim();
  return s.length > max ? s.slice(0, max) : s;
}

/**
 * Sidecars of `pixelriver image` (.pixelriver/images-meta/*.json) by the project-relative path of each output: prompt, purpose, model.
 * A file made again under the same name has several sidecars (`<name>.json`, `<name>-2.json`…): the newest made wins.
 */
export function sidecarsByOutput(root: string) {
  const dir = path.join(root, '.pixelriver', 'images-meta');
  const out = new Map<string, { prompt: string | null; purpose: string | null; model: string | null }>();
  let names: string[] = [];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {
    return out;
  }
  const records: Array<{ rec: unknown; at: number }> = [];
  for (const name of names) {
    try {
      const rec = JSON.parse(readFileSync(path.join(dir, name), 'utf8'));
      const at = Date.parse((field(rec, 'created') ?? '') as string); // a sidecar pixelriver image wrote: created is not checked to be a string (Date.parse reads any other value as text)
      records.push({ rec, at: Number.isFinite(at) ? at : statSync(path.join(dir, name)).mtimeMs });
    } catch {
      // an unreadable sidecar names nothing
    }
  }
  for (const { rec } of records.sort((a, b) => a.at - b.at)) {
    const outputs = field(rec, 'outputs');
    const prompt = field(rec, 'prompt');
    const purpose = field(rec, 'purpose');
    const model = field(rec, 'model');
    for (const o of Array.isArray(outputs) ? outputs : []) {
      if (typeof o?.path === 'string') out.set(o.path, { prompt: typeof prompt === 'string' ? prompt : null, purpose: typeof purpose === 'string' ? purpose : null, model: typeof model === 'string' ? model : null });
    }
  }
  return out;
}

/**
 * The images a review round shows with `all`: every image in .pixelriver/drafts/images/ that is not an asset draft (its
 * sidecar's purpose). Without `all`: none.
 */
export function findFrames(root: string, { all = false } = {}): Array<{ file: string; state: string }> {
  const picked: Array<{ file: string; state: string }> = [];
  if (all) {
    const dir = path.join(root, DRAFTS_DIR);
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      names = [];
    }
    const meta = sidecarsByOutput(root);
    // numbers in names sort as numbers (core-gameplay-2 before core-gameplay-10)
    for (const name of names.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
      const file = path.join(dir, name);
      if (!FRAME_EXTS.includes(path.extname(name).toLowerCase())) continue;
      try {
        if (!statSync(file).isFile()) continue;
      } catch {
        continue;
      }
      if (meta.get(shownPath(root, file))?.purpose === 'asset') continue;
      picked.push({ file, state: stateOf(name) });
    }
    if (!picked.length) throw fail(`no target drafts in ${toPosix(DRAFTS_DIR)}/`, 'targets-none', 'name the images: pixelriver targets review <file…>');
  }
  const seen = new Set<string>();
  const unique = picked.filter((p) => (seen.has(p.file) ? false : seen.add(p.file)));
  if (unique.length > MAX_FRAMES) throw fail(`${unique.length} images is more than one round shows (${MAX_FRAMES})`, 'targets-too-many', 'show the strongest, or split them into rounds');
  return unique;
}

// ------------------------------------------------------------------------------------------------- marks

const clamp01 = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(1, Math.max(0, v)) * 10000) / 10000 : null);
const point = (p: unknown) => (Array.isArray(p) && p.length === 2 && clamp01(p[0]) !== null && clamp01(p[1]) !== null ? ([clamp01(p[0]), clamp01(p[1])] as number[]) : null);

/** Where a mark sits, in words: "top-left", "centre", …, and how much of the frame it covers. */
export function markWhere(box: number[]) {
  const [x0, y0, x1, y1] = box;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const col = cx < 1 / 3 ? 'left' : cx > 2 / 3 ? 'right' : '';
  const row = cy < 1 / 3 ? 'top' : cy > 2 / 3 ? 'bottom' : '';
  const at = row && col ? `${row}-${col}` : row || col || 'centre';
  const area = Math.round((x1 - x0) * (y1 - y0) * 100);
  return x1 - x0 < 0.005 && y1 - y0 < 0.005 ? `a point ${at === 'centre' ? 'in the centre' : `at the ${at}`}` : `${at}, ${Math.max(area, 1)}% of the frame`;
}

/** One mark from the page's JSON (an object whose members are not checked yet), checked and normalised (coordinates 0-1 of the frame), or null. */
export function markFrom(raw: Record<string, unknown>, frameNumbers: Set<number>) {
  if (!raw || typeof raw !== 'object') return null;
  const n = Number(raw.n);
  if (!frameNumbers.has(n)) return null;
  const kind = MARK_KINDS.some(([k]) => k === raw.kind) ? raw.kind : 'change';
  if (!MARK_SHAPES.includes(raw.shape)) return null;
  let box = null;
  let points;
  if (raw.shape === 'box') {
    const b = Array.isArray(raw.box) && raw.box.length === 4 ? raw.box.map(clamp01) : null;
    if (!b || b.includes(null)) return null;
    // b holds no null: the line above returned on one
    box = [Math.min(b[0]!, b[2]!), Math.min(b[1]!, b[3]!), Math.max(b[0]!, b[2]!), Math.max(b[1]!, b[3]!)];
  } else if (raw.shape === 'pen') {
    // filter(Boolean) drops the nulls point returns, and leaves its number pairs
    points = (Array.isArray(raw.points) ? raw.points.slice(0, MAX_PEN_POINTS) : []).map(point).filter(Boolean) as number[][];
    if (points.length < 2) return null;
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  } else {
    const p = point(raw.at);
    if (!p) return null;
    box = [p[0], p[1], p[0], p[1]];
  }
  return { n, kind, shape: raw.shape, box, ...(points ? { points } : {}), note: cleanText(raw.note, MAX_MARK_NOTE), where: markWhere(box) };
}

const HALO = [16, 16, 20];
const WHITE = [255, 255, 255];
function disc(img: Surface, cx: number, cy: number, r: number, rgb: number[]) {
  const r2 = r * r;
  for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(img.height - 1, Math.ceil(cy + r)); y++) {
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(img.width - 1, Math.ceil(cx + r)); x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= r2) {
        const o = (y * img.width + x) * 4;
        img.data[o] = rgb[0];
        img.data[o + 1] = rgb[1];
        img.data[o + 2] = rgb[2];
        img.data[o + 3] = 255;
      }
    }
  }
}

function line(img: Surface, x0: number, y0: number, x1: number, y1: number, width: number, rgb: number[]) {
  const r = width / 2;
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / Math.max(1, r / 2)));
  for (let i = 0; i <= steps; i++) disc(img, x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, r, rgb);
}

/** Draw `marks` (normalised, as parseAnswers keeps them) on an RGBA image: outlined in their kind's colour, numbered 1… */
export function drawMarks(img: Surface, marks: Mark[]) {
  const side = Math.max(img.width, img.height);
  const w = Math.max(3, Math.round(side / 320));
  const radius = Math.max(12, Math.round(side / 64));
  const px = (p: number[]): [number, number] => [p[0] * (img.width - 1), p[1] * (img.height - 1)];
  const stroke = (pts: Array<[number, number]>, rgb: number[]) => {
    for (const [width, colour] of [[w + 4, HALO], [w, rgb]] satisfies Array<[number, number[]]>) for (let i = 1; i < pts.length; i++) line(img, ...pts[i - 1], ...pts[i], width, colour);
  };
  marks.forEach((m, i) => {
    const rgb = MARK_RGB[m.kind] ?? MARK_RGB.change;
    let at: number[];
    if (m.shape === 'box') {
      const [x0, y0] = px([m.box[0], m.box[1]]);
      const [x1, y1] = px([m.box[2], m.box[3]]);
      stroke([[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]], rgb);
      at = [x0, y0];
    } else if (m.shape === 'pen') {
      const pts = m.points.map(px);
      stroke(pts, rgb);
      at = pts[0];
    } else {
      at = px([m.box[0], m.box[1]]);
    }
    const cx = Math.min(img.width - radius - 2, Math.max(radius + 2, at[0]));
    const cy = Math.min(img.height - radius - 2, Math.max(radius + 2, at[1]));
    disc(img, cx, cy, radius + 2, HALO);
    disc(img, cx, cy, radius, rgb);
    const label = String(Number.isSafeInteger(m.label) && typeof m.label === 'number' && m.label > 0 ? m.label : i + 1);
    const scale = Math.max(1, Math.floor((radius * 1.1) / 7));
    const size = glyphsSize(label, scale);
    drawGlyphs(img, label, Math.round(cx - size.width / 2), Math.round(cy - size.height / 2), WHITE, scale);
  });
  return img;
}
