// The Style Browser: the kind of review (./review-page.mts) in which the owner picks the art styles of their game from
// the style atlas (./styles.mts). Its place in the Home page is `#/review/styles`; `pixelriver styles browse` opens it
// (./styles-review.mts holds its state, `.pixelriver/styles/review.json`).
//
// The page gets every style of the atlas in a compact form (name, family, genre tags, a short description, three
// tells, and each example picture the plugin ships: its address and what made it), what the owner can run now and
// the picks so far. The pictures are the page's files STYLE_FILE_BASE to STYLE_FILE_END, two a style in the atlas's
// order (image gen, then agent-built); a version that was not made, or whose file is not on disk, is left out, never
// labelled. A send is `action=send` with the picks (sendPicks), or `action=setup` with the service the owner asks for
// (requestSetup); the page never handles a key and never names a key page.
//
// Test seam: `ctx.deps.styles = { atlas, gallery }` stands in for the plugin's atlas and its gallery folder (the folder
// that holds `<style id>/<file>`), so a test or the UI gallery can point the page at pictures of its own.
import { statSync } from 'node:fs';
import path from 'node:path';
import { MAX_NOTE_ITEMS, MAX_NOTE_NAME, MAX_NOTE_TEXT } from './play.mts';
import { MARK_INK, REVIEW_TAGS, SAMPLE_GROUNDS } from './play-review.mts';
import { PLUGIN_ROOT } from './paths.mts';
import { readProject } from './project.mts';
import { registerReviewKind } from './review-page.mts';
import { STYLES_CSS, stylesView } from './review-styles-view.mts';
import { styleUiButton } from './game-brief.page.mjs';
import { MAX_REASON } from './services/bakeoff.mts';
import { STYLE_FAMILIES, exampleProblem, loadAtlas, styleUiSheet } from './styles.mts';
import type { Abilities, StyleEntry, StyleExample, StyleNeed, StyleRoute, StyleTier } from './styles.mts';
import { SETUP_SERVICES, readStylesReview, requestSetup, sendPicks } from './styles-review.mts';
import type { SetupService } from './styles-review.mts';
import { MAX_PEN_POINTS } from './targets.mts';

/** The Style Browser's pictures are the page's files STYLE_FILE_BASE to STYLE_FILE_END: two a style, in the atlas's order. */
export const STYLE_FILE_BASE = 9700;
export const STYLE_FILE_END = 9999;
/** The review's id: its place is `#/review/styles`. */
export const STYLES_REVIEW_ID = 'styles';
/** The two versions of a style's example, in the order of their files. */
const VERSIONS = ['imagegen', 'agent'] as const;
type Version = (typeof VERSIONS)[number];
const DESCRIPTION_MAX = 160;
const TELL_MAX = 120;
const TELLS_SHOWN = 3;
const GENRES_SHOWN = 2;
/** How long a look at the gallery folder serves the page's polls and file requests. */
const INDEX_TTL_MS = 3000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** One example picture as the page gets it: its address, what made it and the line that says so. */
export type PageExample = {
  src: string; model: string; effort: string | null; date: string; minutes: number | null; method: string | null; pixelated: boolean; line: string;
};
/** One style as the page gets it. */
export type PageStyle = {
  id: string; name: string; family: string; tier: StyleTier; parent: string | null; route: StyleRoute; needs: StyleNeed[];
  genres: string[]; description: string; tells: string[]; examples: { imagegen?: PageExample; agent?: PageExample };
};
/** The review as the page gets it (beside the shell's fields): see `data`. */
export type StylesPageData = {
  customStyle?: boolean;
  status: 'pending' | 'sent'; max: number; note: string; draft: string[]; picks: string[]; suggested: string[]; abilities: Abilities;
  asked: SetupService[]; game: { name: string }; families: { id: string; title: string; n: number }[];
  genres: { name: string; n: number }[]; styles: PageStyle[]; review: string; locked: string | null; where: string;
};
/** Where the atlas and its pictures come from: the plugin's own, or a test's (`ctx.deps.styles`). */
type Source = { atlas: readonly StyleEntry[]; gallery: string };
type Answer = { json: { ok: true; picks?: string[]; asked?: SetupService } | { ok: false; error: string } };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isAtlas = (v: unknown): v is readonly StyleEntry[] => Array.isArray(v) && v.every((e) => isObj(e) && typeof e.id === 'string' && isObj(e.examples) && Array.isArray(e.needs));
/** What the shell's note editor reads from every review's data (the Style Browser takes no notes). */
const SHELL = Object.freeze({ tags: REVIEW_TAGS, ink: MARK_INK, grounds: SAMPLE_GROUNDS, base: { note: 0, item: 0 }, images: [], notes: [], limits: { text: MAX_NOTE_TEXT, name: MAX_NOTE_NAME, items: MAX_NOTE_ITEMS, penPoints: MAX_PEN_POINTS, reason: MAX_REASON } });
const PLUGIN_GALLERY = path.join(PLUGIN_ROOT, 'styles', 'gallery');

/** The atlas and gallery folder this page reads: the test seam's when it is one, else the plugin's. */
function sourceOf(ctx: unknown): Source {
  const deps = isObj(ctx) && isObj(ctx.deps) ? ctx.deps : null;
  const seam = deps && isObj(deps.styles) ? deps.styles : null;
  if (seam && isAtlas(seam.atlas) && typeof seam.gallery === 'string') return { atlas: seam.atlas, gallery: seam.gallery };
  return { atlas: loadAtlas(), gallery: PLUGIN_GALLERY };
}

/** Text cut to `max` characters at a word, with an ellipsis when it was cut. */
function cut(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  const head = t.slice(0, max - 1);
  const at = head.lastIndexOf(' ');
  return `${(at > max / 2 ? head.slice(0, at) : head).replace(/[\s,;:.]+$/, '')}…`;
}
/** A tell as the page shows it: without its aside in brackets, at most TELL_MAX characters. */
const tellOf = (text: string) => cut(text.replace(/\s*\([^)]*\)/g, '').replace(/\s{2,}/g, ' '), TELL_MAX);
/** "claude-fable-5-2" reads "Fable 5.2"; any other model as it is named. */
export function modelName(model: string): string {
  const m = /^claude-([a-z]+)-(\d+)-(\d+)$/.exec(model);
  return m ? `${m[1].charAt(0).toUpperCase()}${m[1].slice(1)} ${m[2]}.${m[3]}` : model;
}
/** "2026-11-15" reads "15 Nov 2026". */
function dateWords(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && month ? `${Number(m[3])} ${month} ${m[1]}` : date;
}

/** The example files of an atlas on disk: the page's files by index, and each style's versions with their index and stamp. */
type Index = { list: string[]; found: Map<string, Partial<Record<Version, { n: number; v: string }>>> };
let indexCache: { atlas: readonly StyleEntry[]; gallery: string; at: number; value: Index } | null = null;

/** The absolute file of a style's example under `gallery`, or null when the atlas names no such picture. */
function exampleFile(gallery: string, e: StyleEntry, ex: StyleExample | undefined): string | null {
  if (!ex || exampleProblem(ex, e.id) !== null) return null;
  // `gallery/<id>/<name>`: the gallery folder holds `<id>/<name>`
  return path.join(gallery, ...ex.file.split('/').slice(1));
}

function indexOf(src: Source): Index {
  const now = Date.now();
  if (indexCache && indexCache.atlas === src.atlas && indexCache.gallery === src.gallery && now - indexCache.at < INDEX_TTL_MS) return indexCache.value;
  const list: string[] = [];
  const found: Index['found'] = new Map();
  src.atlas.forEach((e, i) => {
    const got: Partial<Record<Version, { n: number; v: string }>> = {};
    VERSIONS.forEach((version, k) => {
      const n = STYLE_FILE_BASE + 2 * i + k;
      const file = exampleFile(src.gallery, e, e.examples[version]);
      if (!file || n > STYLE_FILE_END) return;
      let mtime = 0;
      try {
        const st = statSync(file);
        if (!st.isFile()) return;
        mtime = st.mtimeMs;
      } catch {
        return; // a listed picture missing on disk: that version is left out
      }
      list[n] = file;
      got[version] = { n, v: Math.round(mtime).toString(36) };
    });
    found.set(e.id, got);
  });
  const value = { list, found };
  indexCache = { atlas: src.atlas, gallery: src.gallery, at: now, value };
  return value;
}

function pageExample(ex: StyleExample, at: { n: number; v: string }): PageExample {
  const effort = ex.effort ?? ex.quality ?? null;
  return {
    src: `f/${at.n}?v=${at.v}`, model: ex.model, effort, date: ex.date, minutes: ex.minutes ?? null, method: ex.method ?? null, pixelated: ex.pixelated === true,
    line: [modelName(ex.model), effort, dateWords(ex.date)].filter(Boolean).join(' · '),
  };
}

function pageStyle(e: StyleEntry, at: Partial<Record<Version, { n: number; v: string }>> | undefined): PageStyle {
  const examples: PageStyle['examples'] = {};
  for (const version of VERSIONS) {
    const ex = e.examples[version];
    const where = at?.[version];
    if (ex && where) examples[version] = pageExample(ex, where);
  }
  return {
    id: e.id, name: e.name, family: e.family, tier: e.tier, parent: e.parent, route: e.route, needs: [...e.needs],
    genres: e.genres.slice(0, GENRES_SHOWN), description: cut(e.description, DESCRIPTION_MAX), tells: e.tells.slice(0, TELLS_SHOWN).map(tellOf), examples,
  };
}

/** The planning gallery reuses the Style Browser's checked, installed files. No style review or pick is created. */
export function briefLooks(ctx: unknown) {
  const src = sourceOf(ctx);
  const index = indexOf(src);
  const pictures = src.atlas.flatMap((s) => {
    const { examples } = pageStyle(s, index.found.get(s.id));
    const picture = examples.imagegen ?? examples.agent;
    return picture ? [{ id: s.id, name: s.name, tags: s.genres.join(' '), src: picture.src, pixelated: picture.pixelated,
      ui: { name: s.ui.name, direction: s.ui.direction } }] : [];
  });
  return { pictures, files: index.list };
}

/** Render just the requested style's interface, without opening a review or generating an asset. */
export function previewStyleUi(ctx: unknown, id: string | null) {
  const style = sourceOf(ctx).atlas.find(s => s.id === id);
  if (!style) return { missing: true };
  const { name, direction, type } = style.ui;
  return { name, direction, type, sheet: styleUiSheet(style.ui) };
}

/** The game's name for the top bar, or '' when project.json cannot be read. */
function gameName(root: string): string {
  try {
    const title: unknown = readProject(root).title;
    return typeof title === 'string' ? title : '';
  } catch {
    return '';
  }
}

/**
 * The review `styles` as the page gets it, or null for another id or a game with no style review (a file that is no
 * review reads as none: the page goes back to Home, and `pixelriver styles` names the problem). Beside the shell's
 * fields: the review's state, what the owner can run now and the services they asked for that are still missing
 * (`asked`), the families and genres with how many styles each has, and every style (see `pageStyle`).
 */
export function data(root: string, id: string, ctx?: unknown): (StylesPageData & typeof SHELL) | null {
  if (id !== STYLES_REVIEW_ID) return null;
  const review = readStylesReview(root);
  if (!review) return null;
  const src = sourceOf(ctx);
  const index = indexOf(src);
  const styles = src.atlas.map((e) => pageStyle(e, index.found.get(e.id)));
  const genres = new Map<string, number>();
  for (const s of styles) for (const g of s.genres) genres.set(g, (genres.get(g) ?? 0) + 1);
  const asked = SETUP_SERVICES.filter((s) => !review.abilities[s] && review.setup.some((r) => r.service === s));
  return {
    ...SHELL,
    where: 'Pick your look',
    review: review.id,
    locked: review.status === 'sent' ? 'Sent. Your agent has your picks.' : null,
    status: review.status, max: review.max, note: review.note, draft: [...review.draft], picks: [...review.picks], suggested: [...review.suggested],
    abilities: { ...review.abilities }, asked,
    game: { name: gameName(root) },
    families: STYLE_FAMILIES.map((f) => ({ id: f.id, title: f.title, n: styles.filter((s) => s.family === f.id).length })),
    genres: [...genres].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || (a.name < b.name ? -1 : 1)),
    styles,
  };
}

/**
 * The style pictures by index (see `indexOf`): a sparse list from STYLE_FILE_BASE; a missing file has no entry. Only
 * while the game has a style review: with none the page shows no style, so it serves no picture. Home lists every
 * kind's files in one go, so an atlas that cannot be read gives no picture here instead of taking the other kinds'
 * files down with it; the page's `data` and every `pixelriver styles` command still name the problem.
 */
export function files(root: string, ctx?: unknown): string[] {
  if (!readStylesReview(root)) return [];
  try {
    return indexOf(sourceOf(ctx)).list;
  } catch {
    return [];
  }
}

/** What the page sent as a JSON list, or the text itself when it is no JSON (sendPicks and requestSetup refuse it). */
function jsonField(form: FormData | URLSearchParams, name: string): unknown {
  const raw = form.get(name);
  if (typeof raw !== 'string') return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/** A send of the page: `action=send` with `picks` (a JSON list of style ids), or `action=setup` with `service` and `draft`. */
export function onSubmit(form: FormData | URLSearchParams, root: string): Answer {
  const refuse = (error: string): Answer => ({ json: { ok: false, error } });
  if (form.get('review') !== STYLES_REVIEW_ID) return refuse('This is not the Style Browser. Go back to Home.');
  const action = form.get('action');
  if (action === 'send') {
    const out = sendPicks(root, jsonField(form, 'picks'));
    if (!out.ok) return refuse(out.error);
    indexCache = null;
    return { json: { ok: true, picks: out.review.picks } };
  }
  if (action === 'setup') {
    const service = form.get('service');
    const out = requestSetup(root, service, form.has('draft') ? jsonField(form, 'draft') : undefined);
    if (!out.ok) return refuse(out.error);
    const asked = SETUP_SERVICES.find((s) => s === service);
    return { json: asked ? { ok: true, asked } : { ok: true } };
  }
  return refuse('Unknown action.');
}

registerReviewKind('styles', { data, files, render: stylesView, uses: { styleUiButton }, onSubmit, css: STYLES_CSS });
