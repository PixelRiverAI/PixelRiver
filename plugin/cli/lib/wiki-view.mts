// The wiki in the Home page, the server half: what the viewer (./wiki-view.page.mjs) reads and sends. Home
// (./home-page.mts) answers four GET routes with it, read-only:
//   api/wiki?v=           the index: every page's facts, the folders, the newest log entries, the owner's edit requests
//   api/wiki-page?path=&v= one page: its frontmatter, its body as the AST ./wiki-markdown.mts makes, its contents,
//                          the pages that link to it, the media it shows and its edit requests
//   api/wiki-search?q=    the pages wiki.mts search() ranks, each with a window of its text around the first hit
//   api/picture?path=     one picture of the game for Home's picture page (`#/picture/<path>`, gamePicture)
// and three checked POSTs of Home's own form: `wiki-edit` (a new request, ./wiki-edits.mts), `wiki-edit-withdraw` and
// `wiki-edit-answer`. The browser never gets a path it could load: every file a page shows is a media file inside the
// game's folder, served by Home's `f/<n>` route from an append-only registry kept for the server's life (indices from
// WIKI_FILES_FROM), so an index once given keeps its meaning and a page's data agrees with its later file requests.
// A page is read only when the index lists it (loadBundle's names: exact case, no link followed, no index.md), and
// shown only up to MAX_PAGE_BYTES (a bigger one is listed with its size, and its page says it is too large). A media
// file is given an index only after its real path proved to be inside the game's real folder, with an extension Home
// serves and a size it serves, and the route serves it only while that still holds (servedFile: a link swapped in
// since leads nowhere).
// A big PNG picture also gets a thumbnail (MediaRef.thumb): a small PNG made once, kept in THUMBS_DIR and served by the
// same registry, so a strip, a chip or a Wall cover never downloads the full picture.
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { Stats } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import zlib from 'node:zlib';
import { evidenceIndex, refsIn, resolveRef } from './evidence.mts';
import { normalizeText } from './frontmatter.mts';
import { ROUNDS_PAGE_REL, TARGETS_PAGE_REL } from './game-targets.mts';
import { isRecord } from './guards.mts';
import { MAX_NOTE_ITEMS, MAX_NOTE_NAME, MAX_NOTE_TEXT } from './play.mts';
import { MARK_INK, SAMPLE_GROUNDS } from './play-review.mts';
import { CliError } from './output.mts';
import { isInsideRel, linkBelowScratch, toPosix } from './paths.mts';
import { pictureInfo } from './picture.mts';
import type { PictureInfo } from './picture.mts';
import { decodePng } from './png.mts';
import { PROJECT_FILE } from './project.mts';
import { ensureScratch } from './services/ledger.mts';
import { readShown } from './shown-pictures.mts';
import { MAX_PEN_POINTS } from './targets.mts';
import { VERDICTS_PAGE } from './verdicts.mts';
import { expandBraces, listDirs, loadBundle, pageTitle, prettify, search } from './wiki.mts';
import type { BundlePage } from './wiki.mts';
import { answerEditRequest, editIdentity, editRequestView, editsStamp, listEditRequests, parseEditRequestForm, readEditRequest, withdrawEditRequest, writeEditRequest } from './wiki-edits.mts';
import type { EditRecord, EditRequestView, SUBJECT_KINDS } from './wiki-edits.mts';
import { parseWikiMarkdown, plainText } from './wiki-markdown.mts';
import type { Block, Inline, ParseOpts, TocEntry } from './wiki-markdown.mts';
import { CACHE_DIR, wikiContext, wikiFingerprint } from './wiki-owners.mts';
import type { WikiIndexView, WikiPageView, WikiSearchResultView } from './wiki-view.page.mjs';

/** The first `f/<n>` index of the wiki's media (Home's own files and the reviews' sit below it). */
export const WIKI_FILES_FROM = 10_000;
/** The most media files the registry gives an index for the server's life; a page past that shows them as missing. */
export const WIKI_FILES_MAX = 20_000;
/**
 * The largest media file served (Home's own limit, services/pages.mts) and the largest page shown: a bigger page is
 * listed (`large`, with its size) with no words, links or media counted, and its page answer says it is too large
 * instead of its body; a bigger log gives its newest entries from its first MAX_PAGE_BYTES.
 */
const MAX_MEDIA_BYTES = 256 * 1024 * 1024;
export const MAX_PAGE_BYTES = 4 * 1024 * 1024;
/**
 * A page's size as Home says it ("6.0 MB"), a no-break space keeping it with its unit where a line wraps: what a page
 * too large to show says of itself (tooLargeText) and the size the index gives it for the nav, its folder and a link's
 * peek, so the two never differ.
 */
const pageSize = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)}\u00a0MB`;
/**
 * A folder of media shows this many of its files (a playlist, a gallery: every one a game's asset folder holds, so the
 * count its chip gives is the count it shows), read from at most FOLDER_SCAN entries, two folders deep.
 */
const FOLDER_SHOWN = 240;
const FOLDER_SCAN = 2000;
const FOLDER_DEPTH = 2;
/** The index's newest log entries, its requests (newest first; `more` counts the rest) and the search's results. */
const RECENT = 8;
const REQUESTS_SHOWN = 50;
const SEARCH_LIMIT = 20;
/** About how much of a page's text a search result shows around its first hit. */
const SNIPPET = 160;
/** An image this small on both sides may be pixel art, drawn crisp at a whole-number scale, when its pixels say so (isPixelArt). */
const PIXEL_SIDE = 512;
/**
 * Pixel art has at most this many colours, and at most this many levels of part transparency (a flat shadow, a glow):
 * a painted sprite has thousands of colours and its soft edges dozens of levels.
 */
const PIXEL_COLOURS = 256;
const PIXEL_ALPHAS = 8;
/**
 * The largest PNG whose pixels are read to tell pixel art or an opaque picture: its file's bytes and its pixels (a
 * store screenshot of 1920×1080 saved with an alpha channel is read; a 512×512 sprite is far smaller). Each is read
 * once for the server's life (the registry's `looks`).
 */
const PNG_READ_BYTES = 16 * 1024 * 1024;
const PNG_READ_PIXELS = 2048 * 2048;
/** How many pictures' facts (size, pixel art) the registry keeps by file, size and time. */
const LOOKS_KEPT = 4096;
/**
 * The long side of a picture's thumbnail (MediaRef.thumb), in pixels: enough for a film strip's 88 px box, a chip and
 * a Wall cover's tile at twice their size. A PNG picture gets one when its long side is more than twice this and its
 * file is over THUMB_MIN_BYTES (a smaller one is light already); one of more than THUMB_MAX_PIXELS pixels or
 * THUMB_READ_BYTES bytes is not read. A thumbnail is kept only when it is at most half its picture's bytes.
 */
export const THUMB_SIDE = 320;
const THUMB_MIN_BYTES = 96 * 1024;
const THUMB_MAX_PIXELS = 4096 * 4096;
const THUMB_READ_BYTES = 64 * 1024 * 1024;
/**
 * How long one page's answer may spend reading pictures' pixels (whether one is pixel art or opaque: lookOf) and
 * making thumbnails (a big picture takes about a tenth of a second for each): the pictures past it get their facts and
 * thumbnails in a later answer, and a page's version leaves those out, so that answer redraws nothing.
 */
export const THUMB_BUDGET_MS = 1500;
/** Where the thumbnails are kept in the game's folder, and how many of them (the oldest no page was given go first). */
export const THUMBS_DIR = path.join(CACHE_DIR, 'wiki-thumbs');
export const THUMBS_KEPT = 800;
/** A thumbnail's file name: a hash of its picture's path, size and time, and of how it was made (THUMB_FORMAT). */
const THUMB_FILE = /^[0-9a-f]{24}\.png$/;
const THUMB_FORMAT = 1;
/** A brace set names at most this many files or folders (`{music,sfx,voice}`); a longer one stays code. */
const MAX_BRACED = 12;
/** A page's answer serves while the wiki, the requests and its media are unchanged, and at most this long (its evidence references read .pixelriver/). */
const PAGE_MAX_AGE_MS = 30_000;
/** The longest page path, search and quote the viewer may send. */
const MAX_PATH = 300;
/**
 * What the viewer's note kit and media views need from the review shell (`shell` of the index): the marks' inks, the
 * grounds a sample is drawn on and a note's limits, the same values a review's shell gives.
 */
const NOTE_SHELL = Object.freeze({ ink: MARK_INK, grounds: SAMPLE_GROUNDS, limits: Object.freeze({ text: MAX_NOTE_TEXT, name: MAX_NOTE_NAME, items: MAX_NOTE_ITEMS, penPoints: MAX_PEN_POINTS }) });
const MAX_QUERY = 200;

/** What a media file is drawn as, by its extension (the extensions Home's file route serves). */
export type MediaKind = 'image' | 'audio' | 'video' | 'model' | 'font';
const MEDIA_KINDS: Readonly<Record<string, MediaKind>> = Object.freeze({
  '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.webp': 'image', '.gif': 'image', '.svg': 'image',
  '.wav': 'audio', '.mp3': 'audio', '.ogg': 'audio', '.m4a': 'audio', '.flac': 'audio',
  '.mp4': 'video', '.webm': 'video',
  '.glb': 'model', '.gltf': 'model',
  '.ttf': 'font', '.otf': 'font', '.woff': 'font', '.woff2': 'font',
});
const kindOfFile = (name: string): MediaKind | null => (Object.hasOwn(MEDIA_KINDS, path.extname(name).toLowerCase()) ? MEDIA_KINDS[path.extname(name).toLowerCase()] : null);
/** Raster pictures whose header gives a size (and that may be pixel art: isPixelArt). */
const SIZED = new Set(['.png', '.gif', '.webp', '.jpg', '.jpeg']);

/** A picture's thumbnail: its address (served like the picture, `f/<n>?v=`) and its size in pixels. */
export type MediaThumb = { url: string; w: number; h: number };
/**
 * One media item a page shows (wiki-view.page.d.mts MediaRef): `id` indexes the page's `media`; `label` is the file's path
 * in the game's folder (an evidence reference's media: the reference as written), the same on every page that shows it;
 * `opaque` marks a picture whose file says no pixel of it is see-through (opaqueOf); `thumb` is a big picture's
 * thumbnail (THUMB_SIDE), for every place that shows it small (the full file stays at `url`).
 */
export type MediaRef = { id: number; url: string; kind: MediaKind; name: string; label: string; bytes: number; w?: number; h?: number; pixel?: boolean; opaque?: boolean; thumb?: MediaThumb };
/** Who keeps a page PixelRiver writes itself: the owner changes it by request only. */
export type Kept = null | 'log' | 'generated';
/**
 * A page as the index lists it; `large` marks one of more than MAX_PAGE_BYTES (its words and media are not counted),
 * and `size` is then its size as its page says it (pageSize).
 */
export type WikiPageEntry = {
  path: string;
  title: string;
  type: string | null;
  status: 'draft' | 'stable' | 'deprecated';
  description: string;
  tags: string[];
  updated: string;
  by: string | null;
  verified: boolean;
  kept: Kept;
  words: number;
  media: number;
  requests: number;
} & ({ large?: undefined; size?: undefined } | { large: true; size: string });
/** What `api/wiki` answers with (wiki-view.page.d.mts WikiIndexView). */
export type WikiIndex = {
  version: string;
  game: { title: string };
  front: string | null;
  pages: WikiPageEntry[];
  dirs: Array<{ path: string; title: string; pages: number }>;
  recent: Array<{ date: string; kind: string; text: string }>;
  requests: EditRequestView[];
  more: number;
  shell: typeof NOTE_SHELL;
};
/**
 * What `api/wiki-page` answers with (wiki-view.page.d.mts WikiPageView); `large` marks a page of more than
 * MAX_PAGE_BYTES, whose blocks are one paragraph that says so in place of its body.
 */
export type WikiPage = {
  path: string;
  version: string;
  title: string;
  type: string | null;
  status: WikiPageEntry['status'];
  description: string;
  tags: string[];
  updated: string;
  by: string | null;
  generated: { by: string; at: string } | null;
  verified: Array<{ by: string; at: string }>;
  sources: Array<{ id: string; title: string; label: string }>;
  kept: Kept;
  blocks: Block[];
  toc: TocEntry[];
  backlinks: Array<{ path: string; title: string }>;
  media: MediaRef[];
  assets: number[];
  requests: EditRequestView[];
  large?: true;
};
/** One result of `api/wiki-search`. */
export type WikiSearchResult = { path: string; title: string; type: string | null; description: string; snippet: Array<{ text: string; hit?: true }> };

/** What the server answers is what the viewer reads (wiki-view.page.d.mts): checks that erase. */
type Pin<T extends true> = T;
type _Index = Pin<WikiIndex extends WikiIndexView ? true : false>;
type _Page = Pin<WikiPage extends WikiPageView ? true : false>;
type _Search = Pin<WikiSearchResult extends WikiSearchResultView ? true : false>;
/** A request's picture may be of any kind of media a page shows, and of no other (wiki-edits.mts SUBJECT_KINDS). */
type _Kinds = Pin<[MediaKind] extends [(typeof SUBJECT_KINDS)[number]] ? ([(typeof SUBJECT_KINDS)[number]] extends [MediaKind] ? true : false) : false>;

/** A picture's facts as its page gives them: its size, whether it is pixel art, and whether its file says it is opaque. */
type Look = { w: number; h: number; pixel: boolean; opaque: boolean };
/**
 * The media files given an index, for the server's life: a path once given keeps its index. `rootOf` is the game's real
 * folder each was found inside (the route serves it only while it still is: servedFile). `looks` keeps the facts of
 * the pictures read (by real path, size and time; at most LOOKS_KEPT), so a page built again reads no picture twice;
 * `thumbless` the pictures (the same keys) that were read for a thumbnail and get none (not a PNG this reads, or no
 * thumbnail small enough), so none is read twice; `thumbFrom` each thumbnail given an index (by its real path), with
 * what it was made from, so Home's file route makes it again when its file is gone (servedFile, thumbAgain).
 */
type Registry = { readonly byPath: Map<string, number>; readonly files: string[]; readonly rootOf: Map<string, string>; readonly looks: Map<string, Look | null>; readonly thumbless: Set<string>; readonly thumbFrom: Map<string, ThumbFrom> };
/** A page of the bundle with when it was written, its size, and whether it is too large to show (MAX_PAGE_BYTES: its body and text are then empty). */
type Page = BundlePage & { mtimeMs: number; bytes: number; large: boolean };
/** What the index reads of a page's body (bodyFacts), kept by its path while its size and time are unchanged. */
type BodyFacts = { stamp: string; links: string[]; media: number };
/** The index as built for one state of the wiki (`key`), with what the page and search answers read from it. */
type Built = {
  key: string;
  root: string;
  rootReal: string;
  wikiRoot: string;
  wikiRel: string;
  index: WikiIndex;
  pages: Map<string, Page>;
  dirs: Set<string>;
  /** A wiki path (a page, or one that is missing) → the pages that link to it. */
  links: Map<string, Set<string>>;
};
type PageEntry = { key: string; files: string[]; stamp: string; at: number; value: WikiPage };
/**
 * The evidence the pages' references resolve against (evidence.mts), shared by the pages built within PAGE_MAX_AGE_MS
 * of `at`: a game with thousands of captures takes a good part of a second to list them, once rather than per page.
 */
type SharedEvidence = { at: number; index: ReturnType<typeof evidenceIndex> };
/**
 * The game's media files by their paths in its folder ('/'-separated), listed at `at` for the game at `root`: where a
 * file a page names at a wrong path is (elsewhereOf). Shared like the evidence, by the pages built within PAGE_MAX_AGE_MS.
 */
type GameFiles = { at: number; root: string; files: string[] };
/**
 * What the wiki keeps in Home's state: the registry (never dropped), the index, the pages answered and what they read,
 * each page's body facts (by its size and time), and how long one page's answer may spend reading pictures and making
 * thumbnails (THUMB_BUDGET_MS).
 */
export type WikiCache = { registry: Registry; built: Built | null; pages: Map<string, PageEntry>; facts: Map<string, BodyFacts>; evidence: SharedEvidence | null; gameFiles: GameFiles | null; thumbMs: number };
/** Home's state as the wiki reads it. */
export type WikiHolder = { wiki?: WikiCache | null };
/** Why there is no wiki to show. */
export type WikiTrouble = 'no-wiki' | 'cannot-read';

const safe = <T, F>(f: () => T, fallback: F): T | F => {
  try {
    return f();
  } catch {
    return fallback;
  }
};
const hashOf = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
const strOf = (v: unknown) => (typeof v === 'string' ? v : '');

/** The wiki's part of Home's state, made on first use. */
export function wikiCache(state: WikiHolder): WikiCache {
  if (!state.wiki) state.wiki = { registry: { byPath: new Map(), files: [], rootOf: new Map(), looks: new Map(), thumbless: new Set(), thumbFrom: new Map() }, built: null, pages: new Map(), facts: new Map(), evidence: null, gameFiles: null, thumbMs: THUMB_BUDGET_MS };
  return state.wiki;
}

/** Forget the index, the pages answered and what they read (after a send): the next answer reads the wiki again. The registry stays. */
export function dropWikiCache(state: WikiHolder) {
  if (!state.wiki) return;
  state.wiki.built = null;
  state.wiki.pages.clear();
  state.wiki.evidence = null;
  state.wiki.gameFiles = null;
}

/** The evidence a page built now resolves its references against: the shared one while it is young enough, else a new one. */
function sharedEvidence(cache: WikiCache, root: string): SharedEvidence {
  const had = cache.evidence;
  if (had && had.index.root === root && Date.now() - had.at <= PAGE_MAX_AGE_MS) return had;
  cache.evidence = { at: Date.now(), index: evidenceIndex(root) };
  return cache.evidence;
}

/** The game's media files a page built now looks in: the shared listing while it is young enough, else a new one. */
function sharedGameFiles(cache: WikiCache, root: string): GameFiles {
  const had = cache.gameFiles;
  if (had && had.root === root && Date.now() - had.at <= PAGE_MAX_AGE_MS) return had;
  cache.gameFiles = { at: Date.now(), root, files: gameMediaFiles(root) };
  return cache.gameFiles;
}

/** Put the registry's files into Home's file list at their indices, each as an entry the route reads (servedFile). */
export function addWikiFiles(list: unknown[], state: WikiHolder) {
  const reg = state.wiki?.registry;
  if (!reg) return list;
  for (let i = 0; i < reg.files.length; i++) list[WIKI_FILES_FROM + i] = servedFile(reg, reg.files[i]);
  return list;
}

/**
 * A registered file as Home's file list gives it: `file` is its real path while it still is that real path (no link
 * swapped in on its way since it was given an index) inside the game's real folder it was found in, and null otherwise,
 * which the route answers as no file. A thumbnail whose file is gone (the cache folder cleared while Home runs) is made
 * again first, from its picture as it was (thumbAgain); when it cannot be, `file` is null too, so the page learns the
 * truth (its next answer gives the changed picture's thumbnail). Home makes the list for each file asked for: this is
 * read only for the index asked for, and at most once.
 */
function servedFile(reg: Registry, abs: string) {
  const from = reg.thumbFrom.get(abs);
  const rootReal = reg.rootOf.get(abs);
  let file: string | null | undefined;
  return {
    get file() {
      if (file === undefined) {
        const there = from ? thumbAgain(abs, from) : abs;
        const real = there && rootReal ? safe(() => realpathSync(there), null) : null;
        file = real !== null && real === abs && rootReal !== undefined && isInsideRel(path.relative(rootReal, real)) ? abs : null;
      }
      return file;
    },
  };
}

/** The index a file (its real path, found inside the game's real folder `rootReal`) has in the registry (given now when it has none), or null once the registry is full. */
function register(reg: Registry, abs: string, rootReal: string): number | null {
  const had = reg.byPath.get(abs);
  if (had !== undefined) return had;
  if (reg.files.length >= WIKI_FILES_MAX) return null;
  const n = WIKI_FILES_FROM + reg.files.length;
  reg.files.push(abs);
  reg.byPath.set(abs, n);
  reg.rootOf.set(abs, rootReal);
  return n;
}

// ----------------------------------------------------------------------------------------------------- paths

/** A page's file name ends .md in any case, as loadBundle reads the wiki's pages (`Notes.MD` is a page). */
const IS_PAGE = /\.md$/i;
/** A page path without its .md (in any case): its name as words come from it. */
const pageStem = (p: string) => path.posix.basename(p).replace(IS_PAGE, '');

/**
 * A wiki page path as the browser may name one: '/'-separated, relative, ending .md (in any case), no empty, `.` or
 * `..` segment, no segment starting with a dot, no template file (`_*.md`), no index.md (a folder shows as an
 * overview), log.md only at the root. Null for anything else.
 */
export function wikiPagePath(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const p = value.trim();
  if (!p || p.length > MAX_PATH || !IS_PAGE.test(p) || p.startsWith('/') || /[\0-\x1f\\:*?"<>|]/.test(p)) return null;
  const parts = p.split('/');
  if (parts.some((s) => !s || s.startsWith('.'))) return null;
  const base = parts[parts.length - 1];
  if (base.startsWith('_') || base === 'index.md' || (base === 'log.md' && parts.length > 1)) return null;
  return p;
}

/** A found media file: its real path (the path served), its stat, its kind and its path in the game's folder as found ('/'-separated). */
type Found = { abs: string; st: Stats; kind: MediaKind; rel: string };

/**
 * A media file inside the game's folder by its project-relative path: the extension Home serves, a real path inside
 * the folder's real path (no link leads out), a file, at most MAX_MEDIA_BYTES. Null for anything else.
 */
function projectMedia(root: string, rootReal: string, rel: string): Found | null {
  if (!rel || rel.includes('\0') || /^[a-z][a-z0-9+.-]*:/i.test(rel) || path.isAbsolute(rel) || /^[\\/]/.test(rel)) return null;
  if (!kindOfFile(rel)) return null;
  const abs = path.resolve(root, rel);
  if (!isInsideRel(path.relative(root, abs))) return null;
  const real = safe(() => realpathSync(abs), null);
  if (!real || !isInsideRel(path.relative(rootReal, real))) return null;
  const kind = kindOfFile(real);
  const st = safe(() => statSync(real), null);
  if (!kind || !st || !st.isFile() || st.size > MAX_MEDIA_BYTES) return null;
  return { abs: real, st, kind, rel: toPosix(path.relative(root, abs)) };
}

/** The most entries the game's listing reads (gameMediaFiles), and how many folders deep. */
const GAME_SCAN = 20_000;
const GAME_DEPTH = 12;
/** Folders that hold no file of the game's own: dependencies anywhere, and the build's copies at the top. */
const NOT_THE_GAMES = new Set(['node_modules']);
const NOT_THE_GAMES_TOP = new Set(['dist', 'build']);

/**
 * The game's media files by their paths in its folder ('/'-separated), at most GAME_SCAN entries read, GAME_DEPTH
 * folders deep: no hidden file or folder, no link followed, nothing under node_modules or the top's dist and build.
 */
function gameMediaFiles(root: string) {
  const out: string[] = [];
  let seen = 0;
  const visit = (dir: string, rel: string, depth: number) => {
    for (const e of safe(() => readdirSync(dir, { withFileTypes: true }), [])) {
      if (++seen > GAME_SCAN) return;
      if (e.name.startsWith('.')) continue;
      const at = rel ? `${rel}/${e.name}` : e.name;
      if (e.isFile() && kindOfFile(e.name)) out.push(at);
      else if (e.isDirectory() && depth < GAME_DEPTH && !NOT_THE_GAMES.has(e.name) && !(depth === 1 && NOT_THE_GAMES_TOP.has(e.name))) visit(path.join(dir, e.name), at, depth + 1);
    }
  };
  visit(root, '', 1);
  return out;
}

/** A folder inside the game's folder by its project-relative path (its real path inside the real folder), or null. */
function projectDir(root: string, rootReal: string, rel: string): string | null {
  const clean = rel.replace(/\/+$/, '');
  if (!clean || clean.includes('\0') || /^[a-z][a-z0-9+.-]*:/i.test(clean) || path.isAbsolute(clean) || /^[\\/]/.test(clean)) return null;
  const abs = path.resolve(root, clean);
  if (!isInsideRel(path.relative(root, abs))) return null;
  const real = safe(() => realpathSync(abs), null);
  if (!real || !isInsideRel(path.relative(rootReal, real))) return null;
  return safe(() => statSync(real).isDirectory(), false) ? real : null;
}

/** The media files in a folder (real path), `deep` folders deep, in natural name order; no link is followed. */
function folderFiles(dir: string, deep = FOLDER_DEPTH) {
  const out: string[] = [];
  let seen = 0;
  const visit = (d: string, depth: number) => {
    const entries = safe(() => readdirSync(d, { withFileTypes: true }), []).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
    for (const e of entries) {
      if (++seen > FOLDER_SCAN) return;
      if (e.name.startsWith('.')) continue;
      if (e.isFile() && kindOfFile(e.name)) out.push(path.join(d, e.name));
      else if (e.isDirectory() && depth < deep) visit(path.join(d, e.name), depth + 1);
    }
  };
  visit(dir, 1);
  return out;
}

/** A file name pattern (`*.mp3`, `vo-*`, `step-?.wav`) as a test of a name, ignoring case. */
function namePattern(glob: string) {
  const esc = (s: string) => s.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${glob.split('*').map((part) => part.split('?').map(esc).join('[^/]')).join('[^/]*')}$`, 'i');
}

/**
 * Whether a small picture (its file's bytes, or at least its first 64 KB for a WebP) is pixel art: a PNG of at most
 * PIXEL_COLOURS colours whose see-through edges have at most PIXEL_ALPHAS levels; a lossless WebP drawn from a palette
 * (its first transform is the colour index, which a picture of more than 256 colours cannot have); a GIF (a palette
 * format with hard edges). A JPEG, a lossy WebP, an animated WebP, a PNG cut short or interlaced, and a painted
 * picture's thousands of colours and soft edges are not.
 */
export function isPixelArt(bytes: Buffer): boolean {
  const info = pictureInfo(bytes);
  if (!info || info.width <= 0 || info.height <= 0 || info.width > PIXEL_SIDE || info.height > PIXEL_SIDE) return false;
  if (info.format === 'gif') return true;
  if (info.format === 'webp') return !info.lossy && webpPalette(bytes);
  if (info.format !== 'png') return false;
  const img = safe(() => decodePng(bytes), null);
  return img !== null && pixelArtPixels(img.data);
}

/** Whether RGBA pixels are pixel art's: at most PIXEL_COLOURS colours, at most PIXEL_ALPHAS levels of part transparency, and some pixel not clear. */
function pixelArtPixels(d: Uint8Array) {
  const colours = new Set<number>();
  const alphas = new Set<number>();
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (a === 0) continue;
    if (a !== 255 && alphas.add(a).size > PIXEL_ALPHAS) return false;
    if (colours.add(((d[i] << 24) | (d[i + 1] << 16) | (d[i + 2] << 8) | a) >>> 0).size > PIXEL_COLOURS) return false;
  }
  return colours.size > 0;
}

/** Whether a lossless WebP's image is drawn from a palette: its VP8L bitstream's first transform is the colour index. */
function webpPalette(bytes: Buffer) {
  let at = 12;
  while (at + 8 <= bytes.length) {
    const id = bytes.toString('latin1', at, at + 4);
    const size = bytes.readUInt32LE(at + 4);
    const data = at + 8;
    // VP8X: an animation (its flag) is no still picture
    if (id === 'VP8X') {
      if (data >= bytes.length || bytes[data] & 0x02) return false;
    } else if (id === 'VP8L') {
      // the signature, 14 bits of width, 14 of height, the alpha bit and 3 of version; then a transform's
      // present bit and its 2-bit type, read from the low bit up (3: the colour index)
      if (data + 6 > bytes.length || bytes[data] !== 0x2f) return false;
      const next = bytes[data + 5];
      return (next & 1) === 1 && ((next >> 1) & 3) === 3;
    } else if (id === 'VP8 ' || id === 'ALPH' || id === 'ANIM' || id === 'ANMF') return false;
    at = data + size + (size & 1);
  }
  return false;
}

/**
 * Whether a PNG may hold see-through pixels, from its first bytes: an alpha channel (colour types 4 and 6), or a tRNS
 * chunk before its pixels (a see-through palette entry or colour); also when those bytes end before its pixels start.
 */
function pngMayBeClear(head: Buffer) {
  if (head.length < 33 || head[25] === 4 || head[25] === 6) return true;
  for (let at = 8; at + 8 <= head.length;) {
    const type = head.toString('latin1', at + 4, at + 8);
    if (type === 'tRNS') return true;
    if (type === 'IDAT' || type === 'IEND') return false;
    at += 12 + head.readUInt32BE(at);
  }
  return true;
}

/**
 * Whether a picture's first bytes say no pixel of it is see-through: a JPEG; a WebP whose header has no alpha (a plain
 * lossy one, a lossless one without its alpha bit, an extended one without its alpha flag). A GIF may always hold a
 * see-through colour, and a PNG tells by pngMayBeClear and its pixels (lookOf).
 */
function headOpaque(head: Buffer, format: PictureInfo['format']) {
  if (format === 'jpeg') return true;
  if (format !== 'webp' || head.length < 30) return false;
  const chunk = head.toString('latin1', 12, 16);
  if (chunk === 'VP8 ') return true;
  if (chunk === 'VP8L') return head[20] === 0x2f && ((head.readUInt32LE(21) >>> 28) & 1) === 0;
  return chunk === 'VP8X' && (head[20] & 0x10) === 0;
}

/** How long one page's answer may spend reading pictures' pixels and making thumbnails (THUMB_BUDGET_MS), and how long it has spent. */
type Budget = { ms: number; spent: number };
const budgetLeft = (b: Budget) => b.spent < b.ms;

/**
 * A picture's facts: its size from its header; pixel art when it is small and its pixels say so; opaque when its
 * header says so (headOpaque), or for a PNG when it may hold no see-through pixel (pngMayBeClear) or every pixel it
 * holds is solid. A PNG's pixels are read when they tell (it is small, or may be see-through) and it is at most
 * PNG_READ_BYTES and PNG_READ_PIXELS, while the answer's `budget` lasts (the time is counted against it); a bigger one
 * that may be see-through is not marked opaque. Past the budget, a PNG whose pixels would tell is `whole: false`: its
 * size and what its header says, pixel art and opaque unknown (false), to be read by a later answer. Null when its
 * header gives no size. `img` is the PNG's pixels when they were read (its thumbnail is made from them, not read again).
 */
function lookOf(file: string, size: number, budget: Budget): { look: Look; img: Rgba | null; whole: boolean } | null {
  const head = headOf(file, 64 * 1024);
  const info: PictureInfo | null = head ? pictureInfo(head) : null;
  if (!head || !info || info.width <= 0 || info.height <= 0) return null;
  const small = info.width <= PIXEL_SIDE && info.height <= PIXEL_SIDE;
  const look = { w: info.width, h: info.height };
  // a WebP or a GIF tells from its header
  if (info.format !== 'png') return { look: { ...look, pixel: small && isPixelArt(head), opaque: headOpaque(head, info.format) }, img: null, whole: true };
  const mayBeClear = pngMayBeClear(head);
  const read = (small || mayBeClear) && size <= PNG_READ_BYTES && info.width * info.height <= PNG_READ_PIXELS;
  if (read && !budgetLeft(budget)) return { look: { ...look, pixel: false, opaque: !mayBeClear }, img: null, whole: false };
  const t0 = performance.now();
  const bytes = !read ? null : size <= head.length ? head : safe(() => readFileSync(file), null);
  const img = bytes ? safe(() => decodePng(bytes), null) : null;
  if (read) budget.spent += performance.now() - t0;
  return { look: { ...look, pixel: small && img !== null && pixelArtPixels(img.data), opaque: !mayBeClear || (img !== null && solid(img.data)) }, img, whole: true };
}

/** Whether every one of RGBA pixels is solid (alpha 255). */
function solid(d: Uint8Array) {
  for (let i = 3; i < d.length; i += 4) if (d[i] !== 255) return false;
  return true;
}

/** The first bytes of a file (a picture's header), or null. */
function headOf(file: string, n: number) {
  let fd: number | undefined;
  try {
    fd = openSync(file, 'r');
    const buf = Buffer.alloc(n);
    return buf.subarray(0, readSync(fd, buf, 0, n, 0));
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** The address of a registered file: its index, and when it was written (the browser keeps a file an hour). */
const fileUrl = (n: number, st: Stats) => `f/${n}?v=${Math.floor(st.mtimeMs).toString(36)}`;

// ----------------------------------------------------------------------------------------------------- thumbnails

/** RGBA pixels, 8 bits per channel. */
type Rgba = { width: number; height: number; data: Uint8Array };

/** The size of a picture's thumbnail: its long side THUMB_SIDE, its short side in proportion (at least 1). */
export function thumbSize(w: number, h: number) {
  const s = THUMB_SIDE / Math.max(w, h);
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

/**
 * RGBA pixels made smaller (`w`×`h`, each side at most the picture's): each new pixel is the mean of the pixels it
 * covers, weighted by how much of each it covers and by its alpha, so a see-through pixel's colour never bleeds into
 * an edge. Across first, then down, so a big picture needs only one more buffer of its height × `w`.
 */
export function shrinkRgba(img: Rgba, w: number, h: number): Uint8Array {
  const { width: sw, height: sh, data: src } = img;
  /** For each new index: the first old index it covers and the share of each old one it covers (they add up to 1). */
  const spans = (from: number, to: number) => Array.from({ length: to }, (_, o) => {
    const r = from / to;
    const a = o * r;
    const b = Math.min(from, (o + 1) * r);
    const at = Math.floor(a);
    const shares = new Float64Array(Math.max(1, Math.min(from, Math.ceil(b)) - at));
    for (let i = 0; i < shares.length; i++) shares[i] = (Math.min(b, at + i + 1) - Math.max(a, at + i)) / r;
    return { at, shares };
  });
  const xs = spans(sw, w);
  const ys = spans(sh, h);
  // across: each row of the picture as `w` pixels, colours multiplied by alpha
  const mid = new Float32Array(w * sh * 4);
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < w; x++) {
      const { at, shares } = xs[x];
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = 0; k < shares.length; k++) {
        const i = (y * sw + at + k) * 4;
        const wa = src[i + 3] * shares[k];
        r += src[i] * wa;
        g += src[i + 1] * wa;
        b += src[i + 2] * wa;
        a += wa;
      }
      const o = (y * w + x) * 4;
      mid[o] = r;
      mid[o + 1] = g;
      mid[o + 2] = b;
      mid[o + 3] = a;
    }
  }
  // down, and the colours divided by alpha again
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const { at, shares } = ys[y];
    for (let x = 0; x < w; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = 0; k < shares.length; k++) {
        const i = ((at + k) * w + x) * 4;
        r += mid[i] * shares[k];
        g += mid[i + 1] * shares[k];
        b += mid[i + 2] * shares[k];
        a += mid[i + 3] * shares[k];
      }
      const o = (y * w + x) * 4;
      out[o + 3] = Math.min(255, Math.round(a));
      if (a > 0) {
        out[o] = Math.min(255, Math.round(r / a));
        out[o + 1] = Math.min(255, Math.round(g / a));
        out[o + 2] = Math.min(255, Math.round(b / a));
      }
    }
  }
  return out;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** One PNG chunk: its length, its type, its data and the CRC of type and data. */
function pngChunk(type: string, data: Buffer) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(data, zlib.crc32(head.subarray(4))), 0);
  return Buffer.concat([head, data, crc]);
}

/**
 * A small PNG of RGBA pixels: RGB when every pixel is solid, each row filtered by the filter whose bytes add up
 * smallest as signed values (the PNG specification's suggestion for a picture of many colours), deflated at zlib's
 * highest level. (png.mts encodePng writes unfiltered RGBA, which suits flat pixel art; a painted thumbnail filtered
 * so is about a third smaller.)
 */
export function thumbPng(width: number, height: number, rgba: Uint8Array): Buffer {
  let allSolid = true;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) {
    allSolid = false;
    break;
  }
  const ch = allSolid ? 3 : 4;
  const stride = width * ch;
  const rows = new Uint8Array(height * stride);
  for (let i = 0, o = 0; i < width * height; i++) {
    rows[o++] = rgba[i * 4];
    rows[o++] = rgba[i * 4 + 1];
    rows[o++] = rgba[i * 4 + 2];
    if (ch === 4) rows[o++] = rgba[i * 4 + 3];
  }
  const raw = Buffer.alloc(height * (stride + 1));
  const tries = Array.from({ length: 5 }, () => new Uint8Array(stride));
  const none = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const cur = rows.subarray(y * stride, (y + 1) * stride);
    const up = y ? rows.subarray((y - 1) * stride, y * stride) : none;
    let best = 0;
    let bestSum = Infinity;
    for (let f = 0; f < 5; f++) {
      const t = tries[f];
      let sum = 0;
      for (let i = 0; i < stride; i++) {
        const a = i >= ch ? cur[i - ch] : 0;
        const b = up[i];
        const c = i >= ch ? up[i - ch] : 0;
        let p = 0;
        if (f === 1) p = a;
        else if (f === 2) p = b;
        else if (f === 3) p = (a + b) >> 1;
        else if (f === 4) {
          const q = a + b - c;
          const pa = Math.abs(q - a);
          const pb = Math.abs(q - b);
          const pc = Math.abs(q - c);
          p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        }
        const v = (cur[i] - p) & 0xff;
        t[i] = v;
        sum += v < 128 ? v : 256 - v;
      }
      if (sum < bestSum) {
        bestSum = sum;
        best = f;
      }
    }
    raw[y * (stride + 1)] = best;
    raw.set(tries[best], y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = ch === 3 ? 2 : 6;
  return Buffer.concat([PNG_SIGNATURE, pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })), pngChunk('IEND', Buffer.alloc(0))]);
}

/** A thumbnail's file name in THUMBS_DIR: a hash of how thumbnails are made and of its picture's path in the game's real folder, size and time. */
const thumbName = (rootReal: string, found: Found) => `${createHash('sha256').update([THUMB_FORMAT, THUMB_SIDE, toPosix(path.relative(rootReal, found.abs)), found.st.size, Math.floor(found.st.mtimeMs)].join('\0')).digest('hex').slice(0, 24)}.png`;

/**
 * Whether a picture gets a thumbnail (MediaRef.thumb), by its file's name and bytes and its facts: a PNG whose long
 * side is more than twice THUMB_SIDE, of more than THUMB_MIN_BYTES and at most THUMB_MAX_PIXELS pixels, that is no
 * pixel art. Pixel art is drawn from its own pixels wherever it shows, crisp (a thumbnail is smoothed): today no picture
 * is both, since pixel art is at most PIXEL_SIDE on each side (lookOf), and this keeps it so whatever the sizes become.
 */
export function wantsThumb(name: string, bytes: number, look: Look) {
  return !look.pixel && path.extname(name).toLowerCase() === '.png' && Math.max(look.w, look.h) > 2 * THUMB_SIDE && bytes > THUMB_MIN_BYTES && look.w * look.h <= THUMB_MAX_PIXELS;
}

/** What a thumbnail given an index was made from: the game's folder (as given, and its real path), its picture (its real path, bytes and time) and its size. */
type ThumbFrom = { root: string; rootReal: string; pic: string; bytes: number; mtimeMs: number; w: number; h: number };

/**
 * The thumbnails' folder in the game's folder, made now (with .pixelriver's own .gitignore), when it is an ordinary
 * folder inside the game's real folder; else null. Nothing is made through a link: .pixelriver itself (ensureScratch
 * noLinks refuses before it writes), or a folder below it (linkBelowScratch).
 */
function thumbFolder(root: string, rootReal: string): string | null {
  const abs = path.join(root, THUMBS_DIR);
  return safe(() => {
    if (linkBelowScratch(abs)) return null;
    ensureScratch(root, { noLinks: true });
    mkdirSync(abs, { recursive: true });
    return !linkBelowScratch(abs) && isInsideRel(path.relative(rootReal, realpathSync(abs))) ? abs : null;
  }, null);
}

/**
 * A thumbnail's PNG of `size` made from a picture (`pic`, its real path, of `bytes`; `img` its pixels when they were
 * read), or null when its file does not read as a PNG of at most THUMB_MAX_PIXELS pixels and THUMB_READ_BYTES bytes,
 * or no thumbnail is at most half its bytes.
 */
function makeThumb(pic: string, bytes: number, size: { w: number; h: number }, img: Rgba | null) {
  const px = img ?? (bytes <= THUMB_READ_BYTES ? safe(() => decodePng(readFileSync(pic)), null) : null);
  if (!px || px.width * px.height > THUMB_MAX_PIXELS) return null;
  const png = thumbPng(size.w, size.h, shrinkRgba(px, size.w, size.h));
  return png.length * 2 <= bytes ? png : null;
}

/**
 * A thumbnail's real path once its file is there: made again from its unchanged picture when it is gone, the same bytes
 * at the same path (its name says the picture, size and time it was made from); null when it cannot be (the picture
 * changed or went, the folder takes no file).
 */
function thumbAgain(abs: string, from: ThumbFrom): string | null {
  if (safe(() => statSync(abs).isFile(), false)) return abs;
  const st = safe(() => statSync(from.pic), null);
  if (!st || !st.isFile() || st.size !== from.bytes || st.mtimeMs !== from.mtimeMs) return null;
  const dir = thumbFolder(from.root, from.rootReal);
  const png = dir ? makeThumb(from.pic, from.bytes, { w: from.w, h: from.h }, null) : null;
  if (!dir || !png || !writeThumb(path.join(dir, path.basename(abs)), png)) return null;
  // served only where it was registered: the file written is that one
  return safe(() => realpathSync(path.join(dir, path.basename(abs))), null) === abs ? abs : null;
}

/**
 * The thumbnails one page's answer gives (MediaRef.thumb). A picture that wants one (wantsThumb) gets a thumbnail kept
 * in THUMBS_DIR from an earlier answer (by this server or another: its name says which picture, size and time it was
 * made from), else one made now from the pixels the picture's facts read (lookOf) or from its file, while this answer's
 * `budget` lasts (shared with lookOf's reads). Each is served by the registry like a media file, after the same checks
 * (its real path inside the game's real folder), and made again when its file is gone (servedFile, thumbAgain).
 * Nothing is written through a link (linkBelowScratch), or when the folder's real path leads out of the game. `files`
 * collects the thumbnails' real paths (the page's answer serves while they are unchanged); `finish()` trims the folder
 * to THUMBS_KEPT after an answer that wrote one.
 */
function thumbMaker(reg: Registry, root: string, rootReal: string, budget: Budget) {
  let wrote = false;
  const files: string[] = [];
  let dir: string | null | undefined;
  /** The thumbnails' folder (thumbFolder), looked for once per answer. */
  const folder = () => {
    if (dir === undefined) dir = thumbFolder(root, rootReal);
    return dir;
  };
  return {
    files,
    of(found: Found, look: Look, img: Rgba | null): MediaThumb | null {
      if (!wantsThumb(found.abs, found.st.size, look)) return null;
      const key = `${found.abs}\0${found.st.size}\0${found.st.mtimeMs}`;
      if (reg.thumbless.has(key)) return null;
      const size = thumbSize(look.w, look.h);
      const name = thumbName(rootReal, found);
      const rel = toPosix(path.join(THUMBS_DIR, name));
      let kept = projectMedia(root, rootReal, rel);
      const where = kept || !budgetLeft(budget) ? null : folder();
      if (where) {
        const t0 = performance.now();
        const png = makeThumb(found.abs, found.st.size, size, img);
        if (png && writeThumb(path.join(where, name), png)) wrote = true;
        // a folder that takes no file: this answer makes no more
        else if (png) dir = null;
        budget.spent += performance.now() - t0;
        if (!png) {
          // read once: a picture that changes is a new key (the oldest keys go first)
          if (reg.thumbless.size >= LOOKS_KEPT) for (const old of reg.thumbless) {
            reg.thumbless.delete(old);
            break;
          }
          reg.thumbless.add(key);
          return null;
        }
        kept = projectMedia(root, rootReal, rel);
      }
      const n = kept ? register(reg, kept.abs, rootReal) : null;
      if (!kept || n === null) return null;
      if (!files.includes(kept.abs)) files.push(kept.abs);
      // what the route makes it again from, should its file go
      reg.thumbFrom.set(kept.abs, { root, rootReal, pic: found.abs, bytes: found.st.size, mtimeMs: found.st.mtimeMs, w: size.w, h: size.h });
      return { url: fileUrl(n, kept.st), w: size.w, h: size.h };
    },
    finish() {
      const d = dir;
      if (wrote && d) safe(() => pruneThumbs(d, reg), null);
    },
  };
}

/** Write a thumbnail through a temp file and a rename; false when it could not be (a link on the way, a read-only folder): nothing is left behind. */
function writeThumb(file: string, png: Buffer) {
  const tmp = `${file}.${process.pid}.tmp`;
  if (linkBelowScratch(file) || linkBelowScratch(tmp)) return false;
  try {
    writeFileSync(tmp, png);
    renameSync(tmp, file);
    return true;
  } catch {
    safe(() => rmSync(tmp, { force: true }), null);
    return false;
  }
}

/**
 * Trim the thumbnails' folder to THUMBS_KEPT: the oldest thumbnails no page was given in this server's life go first.
 * Only thumbnails' names are touched, and nothing below a link.
 */
function pruneThumbs(dir: string, reg: Registry) {
  if (linkBelowScratch(dir)) return;
  const names = readdirSync(dir).filter((n) => THUMB_FILE.test(n));
  let over = names.length - THUMBS_KEPT;
  if (over <= 0) return;
  const real = realpathSync(dir);
  const aged = names
    .map((n) => ({ n, st: safe(() => lstatSync(path.join(dir, n)), null) }))
    .filter((e): e is { n: string; st: Stats } => Boolean(e.st?.isFile()))
    .sort((a, b) => a.st.mtimeMs - b.st.mtimeMs);
  for (const e of aged) {
    if (over <= 0) break;
    if (reg.byPath.has(path.join(real, e.n))) continue;
    try {
      rmSync(path.join(dir, e.n), { force: true });
      over--;
    } catch {
      // held open (a picture being served): kept for now
    }
  }
}

/** A stamp of files' sizes and times: equal stamps, the same files. */
const filesStamp = (files: readonly string[]) => files.map((f) => safe(() => {
  const st = statSync(f);
  return `${st.size}:${st.mtimeMs}`;
}, '-')).join('|');

/**
 * The media a page shows, in reading order: a file shown twice is one item. A picture's facts are read within the
 * answer's `budget` (lookOf; facts read whole are kept in the registry, the others read by a later answer), and a big
 * picture gets its thumbnail from `thumbs` once its facts are whole.
 */
function pageMedia(reg: Registry, thumbs: ReturnType<typeof thumbMaker>, rootReal: string, budget: Budget) {
  const list: MediaRef[] = [];
  const byPath = new Map<string, number>();
  return {
    list,
    /** The page's id for a found file with its label (the first one given for it on this page); null once the registry is full. */
    add(found: Found, label: string): number | null {
      const had = byPath.get(found.abs);
      if (had !== undefined) return had;
      const n = register(reg, found.abs, rootReal);
      if (n === null) return null;
      const ext = path.extname(found.abs).toLowerCase();
      const item: MediaRef = { id: list.length, url: fileUrl(n, found.st), kind: found.kind, name: path.basename(found.abs), label, bytes: found.st.size };
      if (SIZED.has(ext)) {
        const key = `${found.abs}\0${found.st.size}\0${found.st.mtimeMs}`;
        let look = reg.looks.get(key);
        // the pixels read for the facts, when they are read now: the thumbnail is made from them
        let img: Rgba | null = null;
        let whole = true;
        if (look === undefined) {
          const read = lookOf(found.abs, found.st.size, budget);
          look = read?.look ?? null;
          img = read?.img ?? null;
          whole = read === null || read.whole;
          // the oldest facts go first; facts the budget cut short are not kept
          if (whole && reg.looks.size >= LOOKS_KEPT) for (const old of reg.looks.keys()) {
            reg.looks.delete(old);
            break;
          }
          if (whole) reg.looks.set(key, look);
        }
        if (look) {
          item.w = look.w;
          item.h = look.h;
          if (look.pixel) item.pixel = true;
          if (look.opaque) item.opaque = true;
          // a picture not known to be pixel art or not gets no thumbnail yet (pixel art is drawn from its own pixels)
          const thumb = whole ? thumbs.of(found, look, img) : null;
          if (thumb) item.thumb = thumb;
        }
      }
      byPath.set(found.abs, item.id);
      list.push(item);
      return item.id;
    },
  };
}

// ----------------------------------------------------------------------------------------------------- the index

/** Status as a page states it (absent or unknown: stable, as OKF reads it). */
const statusOf = (v: unknown): WikiPageEntry['status'] => (v === 'draft' || v === 'deprecated' ? v : 'stable');
const tagsOf = (v: unknown) => (Array.isArray(v) ? v : typeof v === 'string' && v ? [v] : []).filter((t): t is string | number => typeof t === 'string' || typeof t === 'number').map(String);
const generatedOf = (v: unknown) => (isRecord(v) && typeof v.by === 'string' ? { by: v.by, at: strOf(v.at) } : null);
const verifiedOf = (v: unknown) => (Array.isArray(v) ? v : v ? [v] : []).filter(isRecord).filter((e) => typeof e.by === 'string').map((e) => ({ by: String(e.by), at: strOf(e.at) }));
const OWNER = 'human:project-owner';
/** The pages PixelRiver writes itself (the log, the targets page, the look-review rounds, the verdicts record). */
const keptOf = (rel: string): Kept => (rel === 'log.md' ? 'log' : rel === TARGETS_PAGE_REL || rel === ROUNDS_PAGE_REL || rel === VERDICTS_PAGE ? 'generated' : null);
const wordsOf = (body: string) => body.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const MEDIA_EXT = /\.(?:png|jpe?g|webp|gif|svg|wav|mp3|ogg|m4a|flac|mp4|webm|glb|gltf|ttf|otf|woff2?)$/i;
/**
 * What the index reads of a page's body, from the same parse its page answer makes (./wiki-markdown.mts, which reads
 * any line in time linear in its length): the targets of the links it shows, and about how many media references it
 * holds (pictures and backticked media paths), without reading any file. A glob or a brace set names files only a
 * folder's listing counts (like a folder): it counts none here.
 */
function bodyFacts(body: string): { links: string[]; media: number } {
  const links: string[] = [];
  let media = 0;
  parseWikiMarkdown(body, {
    link(href) {
      links.push(href);
      return { file: href };
    },
    image(src) {
      media++;
      return { missing: src };
    },
    code(text) {
      const t = text.trim();
      if (MEDIA_EXT.test(t) && !/[*?{}]/.test(t)) media++;
      return null;
    },
  });
  return { links, media };
}

/** A page's body facts (bodyFacts): the ones kept for it while its size and time are unchanged, else read now and kept. */
function factsOf(cache: WikiCache, p: Page): BodyFacts {
  const stamp = `${p.bytes}:${p.mtimeMs}:${p.large}`;
  const had = cache.facts.get(p.path);
  if (had && had.stamp === stamp) return had;
  const facts = { stamp, ...(p.large ? { links: [], media: 0 } : bodyFacts(p.body)) };
  cache.facts.set(p.path, facts);
  return facts;
}

/** A link's target split: the path (decoded, no query) and the heading after `#`. */
function splitTarget(raw: string) {
  const t = raw.trim().replace(/^<|>$/g, '').trim();
  const hash = t.indexOf('#');
  let target = (hash < 0 ? t : t.slice(0, hash)).split('?')[0];
  const anchor = hash < 0 ? '' : t.slice(hash + 1);
  try {
    target = decodeURI(target);
  } catch {
    // kept as written
  }
  return { target, anchor: safe(() => decodeURIComponent(anchor), anchor) };
}

/**
 * Where a page's relative or bundle-absolute target lands: `{ wiki }` (a wiki path, '' the root) or `{ project }` (a
 * project path, for a target that leaves the wiki), or null when it leaves the game's folder.
 */
function landing(pageRel: string, target: string, wikiRel: string): { wiki: string; project?: undefined } | { project: string; wiki?: undefined } | null {
  const joined = target.startsWith('/') ? path.posix.normalize(target.slice(1) || '.') : path.posix.normalize(path.posix.join(path.posix.dirname(pageRel), target));
  const clean = joined.replace(/\/+$/, '');
  if (clean !== '..' && !clean.startsWith('../')) return { wiki: clean === '.' ? '' : clean };
  const project = path.posix.normalize(path.posix.join(wikiRel === '.' ? '' : wikiRel, clean));
  return project === '..' || project.startsWith('../') || path.posix.isAbsolute(project) ? null : { project };
}

/** The newest log entries: `## <date>` then `* **Kind**: text`. */
function recentEntries(text: string, n: number) {
  const out: WikiIndex['recent'] = [];
  let day = '';
  for (const l of text.split('\n')) {
    const h = /^##\s+(\d{4}-\d{2}-\d{2})\b/.exec(l);
    if (h) {
      day = h[1];
      continue;
    }
    const e = /^\s*[-*+]\s+(?:\*\*(.+?)\*\*:\s*)?(.*\S)\s*$/.exec(l);
    if (!e || !day) continue;
    out.push({ date: day, kind: e[1] ?? '', text: e[2] });
    if (out.length >= n) break;
  }
  return out;
}

/**
 * A file of the wiki read as text: a file (no link) inside the wiki's real folder; else null. One of more than
 * MAX_PAGE_BYTES is `large`, and its text is its first MAX_PAGE_BYTES, up to the last whole line in them.
 */
function readInside(wikiReal: string, file: string): { text: string; st: Stats; large: boolean } | null {
  const real = safe(() => realpathSync(file), null);
  if (!real || !isInsideRel(path.relative(wikiReal, real))) return null;
  const st = safe(() => statSync(real), null);
  if (!st || !st.isFile()) return null;
  const large = st.size > MAX_PAGE_BYTES;
  const head = large ? headOf(real, MAX_PAGE_BYTES) : null;
  const text = large ? (head ? normalizeText(head.toString('utf8')).replace(/\n[^\n]*$/, '') : null) : safe(() => normalizeText(readFileSync(real, 'utf8')), null);
  return text === null ? null : { text, st, large };
}

/** The requests as the page shows them, newest first, each picture registered. */
function requestViews(recs: readonly EditRecord[], root: string, rootReal: string, reg: Registry): EditRequestView[] {
  return [...recs].reverse().map((rec) => {
    const rel = rec.marked ?? rec.frame;
    const found = rel ? projectMedia(root, rootReal, rel) : null;
    const n = found ? register(reg, found.abs, rootReal) : null;
    return { ...editRequestView(rec, found && n !== null ? fileUrl(n, found.st) : null), identity: editIdentity(root, rec) };
  });
}
const OPEN = (r: { status: string }) => r.status !== 'fixed' && r.status !== 'wontfix' && r.status !== 'withdrawn';

/** Where the game's wiki is: its folder, its real folder inside the game's real folder, and its project-relative path. */
function locate(root: string): { wikiRoot: string; wikiRel: string; rootReal: string; wikiReal: string; title: string | null } | { trouble: WikiTrouble } {
  let ctx;
  try {
    ctx = wikiContext(root);
  } catch {
    return { trouble: 'cannot-read' };
  }
  const st = safe(() => statSync(ctx.wikiRoot), null);
  if (!st) return { trouble: 'no-wiki' };
  const rootReal = safe(() => realpathSync(root), null);
  const wikiReal = safe(() => realpathSync(ctx.wikiRoot), null);
  if (!st.isDirectory() || !rootReal || !wikiReal || (wikiReal !== rootReal && !isInsideRel(path.relative(rootReal, wikiReal)))) return { trouble: 'cannot-read' };
  const title = ctx.project && typeof ctx.project.title === 'string' && ctx.project.title.trim() ? ctx.project.title.trim() : null;
  return { wikiRoot: ctx.wikiRoot, wikiRel: ctx.wikiRel, rootReal, wikiReal, title };
}

/** The index for the wiki as it is now: the one kept while the wiki, the requests and project.json are unchanged. */
function built(root: string, cache: WikiCache): Built | { trouble: WikiTrouble } {
  const where = locate(root);
  if ('trouble' in where) return where;
  const key = [wikiFingerprint(where.wikiRoot), editsStamp(root), filesStamp([path.join(root, PROJECT_FILE)]), where.wikiRoot].join('\n');
  if (cache.built && cache.built.key === key) return cache.built;
  let bundle: BundlePage[];
  try {
    bundle = loadBundle(where.wikiRoot);
  } catch {
    return { trouble: 'cannot-read' };
  }
  const pages = new Map<string, Page>();
  for (const p of bundle) {
    const st = safe(() => statSync(path.join(where.wikiRoot, ...p.path.split('/'))), null);
    if (!st) continue;
    // a page too large to show keeps its frontmatter (its title, its facts); its body is never parsed or sent
    const large = st.size > MAX_PAGE_BYTES;
    pages.set(p.path, { ...p, ...(large ? { body: '', text: '' } : {}), mtimeMs: st.mtimeMs, bytes: st.size, large });
  }
  const log = readInside(where.wikiReal, path.join(where.wikiRoot, 'log.md'));
  if (log) pages.set('log.md', { path: 'log.md', data: {}, body: log.large ? '' : log.text, error: null, bodyLine: 1, text: log.large ? '' : log.text, mtimeMs: log.st.mtimeMs, bytes: log.st.size, large: log.large });
  const sorted = [...pages.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const kept of cache.facts.keys()) if (!pages.has(kept)) cache.facts.delete(kept);
  const titleOf = (p: Page) => (p.path === 'log.md' ? 'Log' : pageTitle(p));
  const recs = listEditRequests(root, { withdrawn: true });
  const open = new Map<string, number>();
  for (const r of recs) if (OPEN(r) && r.page) open.set(r.page, (open.get(r.page) ?? 0) + 1);
  const links = new Map<string, Set<string>>();
  for (const p of sorted) {
    for (const raw of factsOf(cache, p).links) {
      const { target } = splitTarget(raw);
      if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//')) continue;
      const at = landing(p.path, target, where.wikiRel);
      if (!at || at.wiki === undefined || !IS_PAGE.test(at.wiki) || at.wiki === p.path) continue;
      if (!links.has(at.wiki)) links.set(at.wiki, new Set());
      links.get(at.wiki)!.add(p.path); // set on the line above
    }
  }
  // a large page's size enters the version like its other facts: one that grows or shrinks is news for the nav
  const sized = (p: Page) => (p.large ? { large: true as const, size: pageSize(p.bytes) } : {});
  const entries: WikiPageEntry[] = sorted.map((p) => ({
    path: p.path,
    title: titleOf(p),
    type: typeof p.data?.type === 'string' ? p.data.type : null,
    status: statusOf(p.data?.status),
    description: typeof p.data?.description === 'string' ? p.data.description : '',
    tags: tagsOf(p.data?.tags),
    updated: new Date(p.mtimeMs).toISOString(),
    by: generatedOf(p.data?.generated)?.by ?? null,
    verified: verifiedOf(p.data?.verified).some((v) => v.by === OWNER),
    kept: keptOf(p.path),
    words: wordsOf(p.body),
    media: factsOf(cache, p).media + (Array.isArray(p.data?.pixelriver_files) ? p.data.pixelriver_files.length : 0),
    requests: open.get(p.path) ?? 0,
    ...sized(p),
  }));
  const dirList = listDirs(where.wikiRoot);
  const game = pages.get('game.md');
  const gameTitle = where.title ?? (game ? pageTitle(game) : path.basename(root));
  const dirs = dirList
    .map((d) => ({ path: d, title: d ? prettify(path.posix.basename(d)) : gameTitle, pages: sorted.filter((p) => !d || p.path.startsWith(`${d}/`)).length }))
    .filter((d) => !d.path || d.pages > 0);
  const views = requestViews(recs, root, where.rootReal, cache.registry);
  const body: Omit<WikiIndex, 'version'> = {
    game: { title: gameTitle },
    front: game ? 'game.md' : null,
    pages: entries,
    dirs,
    recent: log ? recentEntries(log.text, RECENT) : [],
    requests: views.slice(0, REQUESTS_SHOWN),
    more: Math.max(0, views.length - REQUESTS_SHOWN),
    shell: NOTE_SHELL,
  };
  cache.built = {
    key,
    root,
    rootReal: where.rootReal,
    wikiRoot: where.wikiRoot,
    wikiRel: where.wikiRel,
    index: { version: hashOf(body), ...body },
    pages,
    dirs: new Set(dirList),
    links,
  };
  cache.pages.clear();
  return cache.built;
}

// ----------------------------------------------------------------------------------------------------- a page

/** A heading that names an asset page's files ("Files", "Files and records", "Production files", "Shipped as"), as the Play window's Files tab reads one (file-roles.mts). */
const FILES_HEADING = /\b(?:files?|shipped|production)\b/i;

/**
 * The media an asset page's Files section shows, in reading order, each once: what every heading that names files
 * holds, down to the next heading as high (pictures, galleries, media and folders, in lists, quotes and tables too; no
 * evidence). Empty when no heading names files.
 */
function filesSectionMedia(blocks: readonly Block[]): number[] {
  const out: number[] = [];
  const add = (id: number) => {
    if (!out.includes(id)) out.push(id);
  };
  const inlines = (c: readonly Inline[]) => {
    for (const x of c) {
      if (typeof x === 'string') continue;
      if (x.t === 'media') add(x.media);
      else if (x.t === 'folder') x.media.forEach((id) => add(id));
      else if (x.t === 'img' && 'media' in x) add(x.media);
      else if (x.t === 'b' || x.t === 'i' || x.t === 's' || x.t === 'link') inlines(x.c);
    }
  };
  const walk = (bl: Block) => {
    if (bl.t === 'media') bl.items.forEach((id) => add(id));
    else if (bl.t === 'p' || bl.t === 'h') inlines(bl.c);
    else if (bl.t === 'list') for (const it of bl.items) it.c.forEach(walk);
    else if (bl.t === 'quote' || bl.t === 'managed') bl.c.forEach(walk);
    else if (bl.t === 'table') for (const row of [bl.head, ...bl.rows]) row.forEach(inlines);
  };
  // the level of the heading that names files while under one, else 0
  let level = 0;
  for (const bl of blocks) {
    if (bl.t === 'h' && (!level || bl.level <= level)) level = FILES_HEADING.test(plainText(bl.c)) ? bl.level : 0;
    else if (level) walk(bl);
  }
  return out;
}

/**
 * What a page too large to show (MAX_PAGE_BYTES) says in place of its body: its size as the index gives it (pageSize)
 * and Home's limit, a no-break space keeping each with its unit where the line wraps.
 */
const tooLargeText = (bytes: number) => `This page is too large to show here: ${pageSize(bytes)}, and Home shows pages up to ${MAX_PAGE_BYTES / 1024 / 1024}\u00a0MB. Request smaller pages in Agent Chat.`;

/**
 * Build one page's answer: the parser gets resolvers that do the file system's part (links to pages, folders and
 * files; pictures; backticked media paths and folders; evidence references), each media item registered.
 */
function buildPage(b: Built, cache: WikiCache, rel: string, page: Page): PageEntry {
  const budget: Budget = { ms: cache.thumbMs, spent: 0 };
  const thumbs = thumbMaker(cache.registry, b.root, b.rootReal, budget);
  const media = pageMedia(cache.registry, thumbs, b.rootReal, budget);
  const files: string[] = [];
  /** A found file's id on this page, labelled by its path in the game's folder (an evidence reference's: the reference). */
  const addFound = (found: Found | null, label = found?.rel ?? '') => {
    if (!found) return null;
    const id = media.add(found, label);
    if (id !== null && !files.includes(found.abs)) files.push(found.abs);
    return id;
  };
  // what this page read that other pages share (set by the resolvers, inside closures): the evidence, the game's files
  const read: { evidence: SharedEvidence | null; game: GameFiles | null } = { evidence: null, game: null };
  /**
   * A path as the page wrote it, as paths in the game's folder to try, in order: a code span's from the game's folder,
   * then the wiki's root, then the page's folder; a picture's (`pageFirst`) from the page's folder first, as Markdown
   * reads it, then as a code span's. A leading slash names the wiki's root before the game's folder. None leaves the game.
   */
  const candidates = (written: string, pageFirst = false) => {
    const out: string[] = [];
    const add = (at: string | null) => {
      const p = at === null ? '' : at.replace(/\/+$/, '');
      if (p && p !== '.' && p !== '..' && !p.startsWith('../') && !out.includes(p)) out.push(p);
    };
    const inGame = (at: ReturnType<typeof landing>) => (!at ? null : at.wiki !== undefined ? path.posix.join(b.wikiRel === '.' ? '' : b.wikiRel, at.wiki) : at.project);
    const bare = written.replace(/^\/+/, '');
    const fromGame = path.posix.normalize(bare);
    const fromWiki = inGame(landing('', bare, b.wikiRel));
    const fromPage = inGame(landing(rel, written, b.wikiRel));
    if (pageFirst) add(fromPage);
    if (!written.startsWith('/')) add(fromGame);
    add(fromWiki);
    add(fromPage);
    add(fromGame);
    return out;
  };
  const mediaAt = (written: string, pageFirst = false) => {
    for (const p of candidates(written, pageFirst)) {
      const found = projectMedia(b.root, b.rootReal, p);
      if (found) return found;
    }
    return null;
  };
  /**
   * Where the one media file of the game is that a path the page wrote names at a wrong place: the file whose path in
   * the game's folder ends with the written path (its `..` and leading slash dropped; whole names), when exactly one
   * does and it is none of the places tried. Null when none or several do: nothing is guessed, the page's path is shown
   * missing as written, and this only says where such a file is.
   */
  const elsewhereOf = (written: string, tried: readonly string[]) => {
    const tail = path.posix.normalize(written.replace(/^\/+/, '')).split('/').filter((s) => s && s !== '.' && s !== '..').join('/');
    if (!tail || !kindOfFile(tail)) return null;
    const game = (read.game ??= sharedGameFiles(cache, b.root));
    const hits = game.files.filter((f) => (f === tail || f.endsWith(`/${tail}`)) && !tried.includes(f));
    return hits.length === 1 && projectMedia(b.root, b.rootReal, hits[0]) ? hits[0] : null;
  };
  /**
   * A missing file's answer: the page's words as written, and where a file of that name is when exactly one is
   * (elsewhereOf; `target` is the path in those words, none when it leads out of the game's folder).
   */
  const missingOf = (written: string, target: string, pageFirst = false) => {
    const tried = candidates(target, pageFirst);
    const elsewhere = tried.length ? elsewhereOf(target, tried) : null;
    return { missing: written, ...(elsewhere ? { elsewhere } : {}) };
  };
  /**
   * The media files of a folder as the page wrote it, at most FOLDER_SHOWN (`more` counts the rest): `only` keeps the
   * names a glob's last part matches, `deep` is how many folders deep it reads.
   */
  const folderAt = (written: string, only: RegExp | null = null, deep = FOLDER_DEPTH) => {
    for (const p of candidates(written)) {
      const dir = projectDir(b.root, b.rootReal, p);
      if (!dir) continue;
      const all = folderFiles(dir, deep).filter((f) => !only || only.test(path.basename(f)));
      if (!all.length) return null;
      const ids: number[] = [];
      for (const f of all.slice(0, FOLDER_SHOWN)) {
        // each file by its path in the game's folder: the folder's as found, then the file's below it
        const at = `${p}/${toPosix(path.relative(dir, f))}`;
        const id = addFound(projectMedia(b.root, b.rootReal, at));
        if (id !== null && !ids.includes(id)) ids.push(id);
      }
      return { media: ids, more: Math.max(0, all.length - FOLDER_SHOWN) };
    }
    return null;
  };
  /**
   * A glob as the page wrote it, its pattern in its last part (`src/sfx/*.mp3`, `src/voice/vo-*.mp3`, `step-?.wav`;
   * `src/art/**\/*.png` reads two folders deep): the folder it reads, as written, and the files it matches.
   */
  const globAt = (written: string) => {
    const cut = written.lastIndexOf('/');
    const name = written.slice(cut + 1);
    let dir = written.slice(0, cut + 1);
    const deep = /(?:^|\/)\*\*\/$/.test(dir);
    if (deep) dir = dir.slice(0, -3);
    if (cut < 0 || !name || !dir || /[*?]/.test(dir)) return null;
    const got = folderAt(dir, namePattern(name), deep ? FOLDER_DEPTH : 1);
    return got && got.media.length ? { dir, ...got } : null;
  };
  /**
   * A media file the page names as a path in the game's folder (a folder in it; no address, home folder or drive) that
   * is not there, or that the registry has no room for: its missing card, as a missing picture gets (missingOf).
   */
  const missingAt = (written: string): Inline | null => {
    const pathLike = written.includes('/') && !written.startsWith('//') && !written.startsWith('~') && !written.includes('\\') && !/^[a-z][a-z0-9+.-]*:/i.test(written);
    return pathLike && candidates(written).length ? { t: 'img', alt: '', ...missingOf(written, written) } : null;
  };
  /** What one name in a code span is: a glob's files (as a folder), a media file (or its missing card), a folder of media; else null. */
  const named = (t: string): Inline | null => {
    if (/[*?]/.test(t)) {
      const got = globAt(t);
      return got ? { t: 'folder', v: got.dir, glob: t, media: got.media, more: got.more } : null;
    }
    if (MEDIA_EXT.test(t)) {
      const id = addFound(mediaAt(t));
      return id !== null ? { t: 'media', media: id, v: t } : missingAt(t);
    }
    if (!t.includes('/') || path.posix.extname(t.replace(/\/+$/, ''))) return null;
    const folder = folderAt(t);
    return folder && folder.media.length ? { t: 'folder', v: t, media: folder.media, more: folder.more } : null;
  };
  /**
   * A brace set (`src/audio/{music,sfx,voice}/`, `sky-{1,2}.webp`): each entry as its own item, comma separated (an
   * entry that names nothing stays code); null when none names a file that is there, or for more than MAX_BRACED.
   */
  const bracedAt = (written: string): Inline[] | null => {
    const each = expandBraces(written, MAX_BRACED + 1);
    if (each.length < 2 || each.length > MAX_BRACED || each.some((e) => /[{}]/.test(e))) return null;
    const out: Inline[] = [];
    let any = false;
    for (const e of each) {
      const x = named(e);
      if (out.length) out.push(', ');
      if (x && typeof x !== 'string' && x.t !== 'img') any = true;
      out.push(x ?? { t: 'code', v: e });
    }
    return any ? out : null;
  };
  const idsIn = (list: ReadonlyArray<Inline | null>) => list.flatMap((x) => (x && typeof x !== 'string' ? (x.t === 'media' ? [x.media] : x.t === 'folder' ? x.media : []) : []));
  // the asset page's own files first: the gallery it opens with (its files list; else, after the body is read, the
  // media its Files section shows)
  const assets: number[] = [];
  const listed = Array.isArray(page.data?.pixelriver_files) ? page.data.pixelriver_files : [];
  for (const entry of listed) {
    if (typeof entry !== 'string' || !entry.trim()) continue;
    const written = entry.trim();
    let ids: number[];
    if (/[{}*?]/.test(written)) ids = idsIn(/[{}]/.test(written) ? bracedAt(written) ?? [] : [named(written)]);
    else {
      const one = MEDIA_EXT.test(written) ? addFound(mediaAt(written)) : null;
      ids = one !== null ? [one] : folderAt(written)?.media ?? [];
    }
    for (const id of ids) if (!assets.includes(id)) assets.push(id);
  }
  const refInline = (raw: string): Inline | null => {
    const ref = refsIn(raw)[0];
    if (!ref) return null;
    const evidence = (read.evidence ??= sharedEvidence(cache, b.root));
    const got = safe(() => resolveRef(evidence.index, ref), null);
    const id = got?.ok && got.file ? addFound(projectMedia(b.root, b.rootReal, toPosix(got.file)), ref.raw) : null;
    return { t: 'ref', v: raw, kind: ref.kind, ...(id !== null ? { media: id } : {}), ok: Boolean(got?.ok) };
  };
  const resolve: ParseOpts = {
    link(href: string) {
      const raw = href.trim().replace(/^<|>$/g, '').trim();
      if (raw.startsWith('#')) return { anchor: safe(() => decodeURIComponent(raw.slice(1)), raw.slice(1)) };
      if (/^https?:\/\/[^\s]+$/i.test(raw)) return { url: raw };
      if (!raw || /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('//')) return { file: raw };
      const { target, anchor } = splitTarget(raw);
      const at = landing(rel, target, b.wikiRel);
      if (!at) return { file: raw };
      if (at.project !== undefined) return { file: raw };
      const w = at.wiki;
      if (IS_PAGE.test(w)) {
        if (path.posix.basename(w) === 'index.md') {
          const dir = path.posix.dirname(w) === '.' ? '' : path.posix.dirname(w);
          return b.dirs.has(dir) ? { dir } : { missing: w };
        }
        if (b.pages.has(w)) return { page: w, ...(anchor ? { anchor } : {}) };
        return { missing: w };
      }
      if (b.dirs.has(w)) return { dir: w };
      return { file: raw };
    },
    image(src: string) {
      const raw = src.trim().replace(/^<|>$/g, '').trim();
      if (!raw || /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('//')) return { missing: raw };
      const { target } = splitTarget(raw);
      // from the page's folder as Markdown reads it, then where a code span's path is (the game's folder, the wiki's root)
      const id = target ? addFound(mediaAt(target, true)) : null;
      return id !== null ? { media: id } : missingOf(raw, target, true);
    },
    code(text: string) {
      const t = text.trim();
      if (!t || t.length > MAX_PATH || /[\s<>|"]/.test(t) || /^[a-z][a-z0-9+.-]*:\/\//i.test(t)) return null;
      const whole = refsIn(t)[0];
      if (whole && whole.raw === t) return refInline(t);
      return /[{}]/.test(t) ? bracedAt(t) : named(t);
    },
    ref: refInline,
  };
  // a page too large to show: one paragraph that says so, in place of its body (never read: built() dropped it)
  const { blocks, toc } = page.large ? parseWikiMarkdown(tooLargeText(page.bytes)) : parseWikiMarkdown(page.body, resolve);
  // an asset page written without a files list opens with what its Files section shows
  if (!assets.length && typeof page.data?.type === 'string' && page.data.type.trim().toLowerCase() === 'asset') assets.push(...filesSectionMedia(blocks));
  const linkedFrom = [...(b.links.get(rel) ?? [])].sort();
  const titleOf = (p: string) => b.index.pages.find((e) => e.path === p)?.title ?? prettify(pageStem(p));
  const entry = b.index.pages.find((e) => e.path === rel)!; // the index lists every page of `pages`
  const recs = listEditRequests(b.root, { withdrawn: true }).filter((r) => r.page === rel);
  const body: Omit<WikiPage, 'version'> = {
    path: rel,
    title: entry.title,
    type: entry.type,
    status: entry.status,
    description: entry.description,
    tags: entry.tags,
    updated: entry.updated,
    by: entry.by,
    generated: generatedOf(page.data?.generated),
    verified: verifiedOf(page.data?.verified),
    sources: (Array.isArray(page.data?.sources) ? page.data.sources : []).filter(isRecord).map((s: Record<string, unknown>) => ({ id: strOf(s.id), title: strOf(s.title), label: strOf(s.resource) })),
    kept: entry.kept,
    blocks,
    toc,
    backlinks: linkedFrom.map((p) => ({ path: p, title: titleOf(p) })).sort((x, y) => x.title.localeCompare(y.title)),
    media: media.list,
    assets,
    requests: requestViews(recs, b.root, b.rootReal, cache.registry),
    ...(page.large ? { large: true as const } : {}),
  };
  thumbs.finish();
  // the answer serves while the thumbnails it gives are there too
  for (const f of thumbs.files) if (!files.includes(f)) files.push(f);
  // the version leaves out what a later answer may add within its budget (THUMB_BUDGET_MS): the thumbnails, and the
  // facts read from a picture's pixels (pixel art, opaque); a browser holding this answer redraws nothing for them
  const version = hashOf({ ...body, media: body.media.map((m) => ({ ...m, thumb: undefined, pixel: undefined, opaque: undefined })) });
  // a page that read the shared evidence or the game's files is as old as they are: what it shows of them is at most PAGE_MAX_AGE_MS old
  return { key: b.key, files, stamp: filesStamp(files), at: Math.min(read.evidence?.at ?? Infinity, read.game?.at ?? Infinity, Date.now()), value: { ...body, version } };
}

// ----------------------------------------------------------------------------------------------------- search

/**
 * A body with its HTML comments as a space each; an unclosed one stays text, as the page shows it. Linear: once no
 * comment closes, none after it does either.
 */
function withoutComments(body: string) {
  let out = '';
  let at = 0;
  for (;;) {
    const open = body.indexOf('<!--', at);
    const close = open < 0 ? -1 : body.indexOf('-->', open + 4);
    if (close < 0) break;
    out += `${body.slice(at, open)} `;
    at = close + 3;
  }
  return out + body.slice(at);
}

/**
 * The plain text of a body, for a search result's window: no markup, no comments, one line. Each pattern stops at the
 * next place another match could start (a label at the next bracket, an address at the next parenthesis), so a line of
 * thousands of open brackets takes time linear in its length.
 */
function plainOf(body: string) {
  return withoutComments(body)
    .replace(/^\s{0,3}(?:`{3,}|~{3,}).*$/gm, ' ')
    .replace(/!\[([^[\]\n]*)\]\([^()\n]*\)/g, '$1')
    // a footnote's mark goes; its note keeps its words
    .replace(/^\s{0,3}\[\^[^[\]\s]+\]:\s*/gm, '')
    .replace(/\[\^[^[\]\s]+\]/g, '')
    .replace(/\[([^[\]\n]*)\]\([^()\n]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX~/-]\]\s+)?|\d+[.)]\s+)/gm, '')
    .replace(/[`*_|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** About SNIPPET characters of a page's text around the first hit of the query's words, each hit marked. */
export function snippetOf(body: string, query: string): WikiSearchResult['snippet'] {
  const text = plainOf(body);
  const terms = [...new Set(String(query).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length >= 2))].sort((a, b) => b.length - a.length);
  const low = text.toLowerCase();
  const first = Math.min(...terms.map((t) => low.indexOf(t)).filter((i) => i >= 0));
  let start = Number.isFinite(first) ? Math.max(0, first - Math.floor(SNIPPET / 3)) : 0;
  if (start > 0) {
    const space = text.indexOf(' ', start);
    if (space >= 0 && space < first) start = space + 1;
  }
  let end = Math.min(text.length, start + SNIPPET);
  if (end < text.length) {
    const space = text.lastIndexOf(' ', end);
    if (space > start + SNIPPET / 2) end = space;
  }
  const window = text.slice(start, end);
  const out: WikiSearchResult['snippet'] = [];
  const push = (s: string, hit = false) => {
    if (s) out.push(hit ? { text: s, hit: true } : { text: s });
  };
  if (start > 0) push('…');
  const wl = window.toLowerCase();
  let at = 0;
  while (at < window.length) {
    let next = -1;
    let len = 0;
    for (const t of terms) {
      const i = wl.indexOf(t, at);
      if (i >= 0 && (next < 0 || i < next)) {
        next = i;
        len = t.length;
      }
    }
    if (next < 0) {
      push(window.slice(at));
      break;
    }
    push(window.slice(at, next));
    push(window.slice(next, next + len), true);
    at = next + len;
  }
  if (end < text.length) push('…');
  // a run of plain parts reads as one
  return out.reduce<WikiSearchResult['snippet']>((acc, s) => {
    const last = acc[acc.length - 1];
    if (last && !last.hit && !s.hit) last.text += s.text;
    else acc.push({ ...s });
    return acc;
  }, []);
}

// ----------------------------------------------------------------------------------------------------- the routes

/**
 * Home's wiki routes: `wiki`, `wiki-page`, `wiki-search` and `picture` (see the top of this file); undefined for any
 * other name.
 * `root` is the game's folder (null when Home has none), `state` Home's state, `now` Home's clock.
 */
export function wikiApi(root: string | null, name: string, query: URLSearchParams, state: WikiHolder, now: Date) {
  if (name !== 'wiki' && name !== 'wiki-page' && name !== 'wiki-search' && name !== 'picture') return undefined;
  const at = now.toISOString();
  if (!root) return { trouble: 'cannot-read' as const, now: at };
  // one picture of the game, for Home's picture page: it needs no wiki
  if (name === 'picture') return { ...gamePicture(root, query.get('path') ?? '', state), now: at };
  const cache = wikiCache(state);
  const b = built(root, cache);
  if ('trouble' in b) return { trouble: b.trouble, now: at };
  if (name === 'wiki') return query.get('v') && query.get('v') === b.index.version ? { same: true as const, now: at } : { wiki: b.index, now: at };
  if (name === 'wiki-search') {
    const q = String(query.get('q') ?? '').slice(0, MAX_QUERY);
    let ranked: ReturnType<typeof search>;
    try {
      ranked = search(b.wikiRoot, q, { limit: SEARCH_LIMIT });
    } catch {
      // a page that could not be read as the search ran: the search did not run, which is not "nothing matches"
      return { trouble: 'cannot-read' as const, now: at };
    }
    const results: WikiSearchResult[] = [];
    for (const r of ranked) {
      const entry = b.index.pages.find((e) => e.path === r.path);
      const page = b.pages.get(r.path);
      if (!entry || !page) continue;
      results.push({ path: r.path, title: entry.title, type: entry.type, description: entry.description, snippet: snippetOf(page.body, q) });
    }
    return { results, now: at };
  }
  const raw = query.get('path') ?? '';
  const rel = wikiPagePath(raw);
  const page = rel ? b.pages.get(rel) : undefined;
  if (!rel || !page) {
    const shown = rel ?? String(raw).slice(0, MAX_PATH);
    const from = rel ? [...(b.links.get(rel) ?? [])].sort() : [];
    return {
      missing: {
        path: shown,
        title: prettify(pageStem(shown)) || 'This page',
        linkedFrom: from.map((p) => ({ path: p, title: b.index.pages.find((e) => e.path === p)?.title ?? p })),
      },
      now: at,
    };
  }
  let hit = cache.pages.get(rel);
  if (!hit || hit.key !== b.key || Date.now() - hit.at > PAGE_MAX_AGE_MS || filesStamp(hit.files) !== hit.stamp) {
    hit = buildPage(b, cache, rel, page);
    cache.pages.set(rel, hit);
  }
  return query.get('v') && query.get('v') === hit.value.version ? { same: true as const, now: at } : { page: hit.value, now: at };
}

/** A picture of the game as Home's picture page shows it (`#/picture/<rel>`): `at` is when the file was written, `note` what the agent said this very file shows (shown-pictures.mts). */
export type GamePicture = { name: string; rel: string; url: string; bytes: number; at: string; note?: string; w?: number; h?: number; pixel?: boolean };

/**
 * One picture of the game by its project-relative path (`.pixelriver/playtest/<run>/sheet.png`), for Home's picture
 * page: a picture projectMedia finds (inside the game's real folder, no link leading out, an extension Home serves,
 * within the size it serves), given an index in the wiki's registry so Home's `f/<n>` route serves it. Anything else
 * is `missing`, the path as asked (cut to MAX_PATH).
 */
export function gamePicture(root: string, raw: string, state: WikiHolder): { picture: GamePicture } | { missing: { path: string } } {
  const rel = String(raw).replace(/\\/g, '/');
  const hit = findPicture(root, rel);
  const n = hit ? register(wikiCache(state).registry, hit.found.abs, hit.rootReal) : null;
  if (!hit || n === null) return { missing: { path: rel.slice(0, MAX_PATH) } };
  const { found } = hit;
  const look = SIZED.has(path.extname(found.abs).toLowerCase()) ? lookOf(found.abs, found.st.size, { ms: PICTURE_LOOK_MS, spent: 0 })?.look : null;
  // words said of an older file at this path are not this picture's
  const note = readShown(root).find((p) => p.rel === found.rel && p.v === Math.floor(found.st.mtimeMs))?.note;
  return {
    picture: {
      name: path.posix.basename(found.rel),
      rel: found.rel,
      url: fileUrl(n, found.st),
      bytes: found.st.size,
      at: found.st.mtime.toISOString(),
      ...(note ? { note } : {}),
      ...(look ? { w: look.w, h: look.h, pixel: look.pixel } : {}),
    },
  };
}
/** How long the picture page's answer may spend reading a picture's pixels to tell pixel art. */
const PICTURE_LOOK_MS = 200;

/** A picture projectMedia finds at a project-relative path, with the game's real folder; null for anything else. */
function findPicture(root: string, rel: string) {
  const rootReal = rel.length <= MAX_PATH ? safe(() => realpathSync(root), null) : null;
  const found = rootReal ? projectMedia(root, rootReal, rel) : null;
  return rootReal && found?.kind === 'image' ? { found, rootReal } : null;
}

/** Whether a file's name is one of a picture Home shows (PNG, JPEG, WebP, GIF, SVG). */
export const isPictureName = (name: string) => kindOfFile(name) === 'image';

/**
 * The project-relative path ('/'-separated) Home's picture page shows the picture at `rel` by (gamePicture), or null
 * when it would answer missing: no such file, a link leading out of the game, a file too large or not a picture.
 */
export function gamePictureRel(root: string, rel: string): string | null {
  return findPicture(root, rel.replace(/\\/g, '/'))?.found.rel ?? null;
}

/** What a refused wiki send says to the owner, by the store's error code. */
function sendError(err: unknown) {
  const code = err instanceof CliError ? strOf(err.details?.error?.code) : '';
  if (code === 'wiki-edit-missing') return 'That request is not here any more.';
  if (code === 'wiki-edit-delivered') return 'Your agent already has this request. Answer it or send a new one instead.';
  if (code === 'wiki-edit-changed') return 'The original request has changed. Check Requests before sending. Your edits are kept here.';
  if (code === 'wiki-edit-replaced') return 'That request was already taken back or replaced. Check Requests before sending a new change. Your edits are kept here.';
  if (code === 'wiki-edit-unconfirmed') return 'Could not confirm delivery. Check Requests before trying again.';
  if (code === 'wiki-edit-answer-empty') return 'Write your answer first.';
  if (code === 'wiki-edit-full') return 'This request holds all the answers it can. Send a new request instead.';
  if (code === 'wiki-edits-full') return 'This game holds all the wiki requests it can. Tell your agent.';
  if (code === 'wiki-edits-link' || code === 'scratch-link') return 'Home could not save that: the game\'s .pixelriver folder leads somewhere else through a link, and Home never writes through one. Tell your agent.';
  return 'Home could not save that. Tell your agent.';
}

/** A request number as the form sends it, or null. */
const numberOf = (v: unknown) => (typeof v === 'string' && /^[1-9]\d{0,3}$/.test(v) ? Number(v) : null);

/**
 * Home's wiki sends (`action`): `wiki-edit` saves a request on a page of the wiki ('' the wiki as a whole);
 * `wiki-edit-withdraw` takes one back while no hand-over gave it to the agent (one a hand-over gave as it was taken
 * back comes back `late`: wiki-edits.mts withdrawEditRequest); `wiki-edit-answer` answers the agent's
 * question. `{ json: { ok: true, request } }` or `{ json: { ok: false, error } }` (never a throw); null for another
 * action. A send drops the wiki's kept answers (Home drops its own).
 */
export function wikiSubmit(form: URLSearchParams, root: string | null, state: WikiHolder, now: Date): { json: { ok: true; request: EditRequestView; withdrawn?: EditRequestView } | { ok: false; error: string } } | null {
  const action = form.get('action');
  if (action !== 'wiki-edit' && action !== 'wiki-edit-withdraw' && action !== 'wiki-edit-answer') return null;
  if (!root) return { json: { ok: false, error: 'Home cannot read the game folder. Your agent has the detail. Nothing was lost.' } };
  const cache = wikiCache(state);
  const b = built(root, cache);
  // with no wiki yet the requests still have their store: the owner can ask for the wiki to be started
  const rootReal = 'trouble' in b ? (b.trouble === 'no-wiki' ? safe(() => realpathSync(root), null) : null) : b.rootReal;
  if (!rootReal) return { json: { ok: false, error: 'trouble' in b && b.trouble === 'no-wiki' ? 'This game has no wiki yet.' : 'Home cannot read the wiki. Your agent has the detail.' } };
  const view = (rec: EditRecord) => requestViews([rec], root, rootReal, cache.registry)[0];
  try {
    if (action === 'wiki-edit') {
      const parsed = parseEditRequestForm(form);
      if (parsed.error !== undefined) return { json: { ok: false, error: parsed.error } };
      const { input } = parsed;
      if ('trouble' in b && input.page) return { json: { ok: false, error: 'This game has no wiki yet.' } };
      const entry = input.page && !('trouble' in b) ? b.index.pages.find((e) => e.path === input.page) : null;
      // a page not written yet takes one request: to write it (its title from its file name, as its view shows it)
      const toWrite = Boolean(input.page && !entry && input.kind === 'add' && wikiPagePath(input.page));
      if (input.page && !entry && !toWrite) return { json: { ok: false, error: 'That page is not in the wiki.' } };
      const pageTitle = entry ? entry.title : toWrite ? prettify(pageStem(input.page)) : 'The wiki';
      const replaces = form.has('replaces') ? numberOf(form.get('replaces')) : undefined;
      if (replaces === null) return { json: { ok: false, error: 'That request is not here any more.' } };
      const identity = form.get('identity');
      if (replaces !== undefined && !identity) return { json: { ok: false, error: 'Reopen the original request to check this change.' } };
      const rec = writeEditRequest(root, { ...input, pageTitle, ...(replaces !== undefined && identity ? { replaces: { n: replaces, identity } } : {}) }, now);
      if (replaces !== undefined) {
        const prior = readEditRequest(root, replaces);
        if (!prior?.withdrawnAt) return { json: { ok: false, error: 'Check Requests before trying again. Could not confirm the change.' } };
        return { json: { ok: true, request: view(rec), withdrawn: view(prior) } };
      }
      return { json: { ok: true, request: view(rec) } };
    }
    const n = numberOf(form.get('n'));
    if (n === null) return { json: { ok: false, error: 'That request is not here any more.' } };
    const rec = action === 'wiki-edit-withdraw' ? withdrawEditRequest(root, n, now) : answerEditRequest(root, n, form.get('words'), now);
    return { json: { ok: true, request: view(rec) } };
  } catch (err) {
    return { json: { ok: false, error: sendError(err) } };
  } finally {
    dropWikiCache(state);
  }
}
