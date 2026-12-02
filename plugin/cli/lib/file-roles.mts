// What each file of a playtest build is in the game, for the Files tab: its family, the wiki's asset page whose Files
// section names it (pixelriver/wiki/assets/<page>.md: a "Files", "Shipped" or "Production files" heading, or the whole
// page when it has none), and its role (player, enemies, bosses, world, music...): the family page's, from its aspect,
// title and file name, then its tags, then its description; else the file's own, from its path and kind. A reader: it
// stores nothing, and reads nothing outside the game's wiki.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseFrontmatter } from './frontmatter.mts';
import { readProject } from './project.mts';
import { ASSET_DIR, assetRangeNames, expandBraces, pageTitle, wikiRootFor } from './wiki.mts';

/** The roles a file can have, in the order the Files tab shows them: the player and the enemies lead. */
export const FILE_ROLES = Object.freeze(['player', 'enemies', 'bosses', 'characters', 'world', 'effects', 'ui', 'music', 'sound', 'other'] as const);
export type FileRole = (typeof FILE_ROLES)[number];

/**
 * The words that name a role, in the order they are tried: a boss is an enemy too, so it is tried first, and music is
 * tried before the world (a "stage music" page is music).
 */
const ROLE_WORDS: ReadonlyArray<readonly [FileRole, RegExp]> = [
  ['player', /\b(?:players?|heroe?s?|protagonists?|playable|avatars?)\b/],
  ['bosses', /\b(?:boss|bosses)\b/],
  ['enemies', /\b(?:enem(?:y|ies)|foes?|monsters?|mobs?|baddies|hostiles?|creeps?)\b/],
  ['characters', /\b(?:npcs?|characters?|allies|ally|companions?|villagers?)\b/],
  ['ui', /\b(?:ui|hud|icons?|menus?|buttons?|fonts?|logos?|cursors?|badges?|made with pixelriver)\b/],
  ['music', /\b(?:music|soundtracks?|songs?|bgm)\b/],
  ['sound', /\b(?:sfx|sounds?|audio|voices?|footsteps?)\b/],
  ['effects', /\b(?:vfx|fx|effects?|particles?|explosions?|lighting|glows?|shaders?|projectiles?|bullets?)\b/],
  ['world', /\b(?:backgrounds?|backdrops?|bgs?|parallax|tiles?|tilesets?|levels?|maps?|environments?|terrain|props?|scenery|sky|skies|buildings?|gates?|stages?|worlds?)\b/],
];

/** Text as words: camelCase, letters and digits ("boss1"), and every run of other characters split; lower case. */
const words = (text: unknown) => String(text ?? '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2').trim();
/** Words that name a role in a title but mean something else as often in a sentence (a normal map, a loudness level). */
const LOOSE_WORDS = /\b(?:maps?|levels?|stages?|gates?|sky|skies|props?|themes?|lighting|lights?)\b/g;

/** The first role whose words `text` holds, or null. */
function roleIn(text: string): FileRole | null {
  const w = words(text);
  if (!w) return null;
  return ROLE_WORDS.find(([, re]) => re.test(w))?.[0] ?? null;
}

const listOf = (v: unknown) => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? [v] : []);

/**
 * An asset page's role: its aspect(s), title and file name first, then its tags (bar `asset` and `bake-off`), then its
 * description (without the words that mean something else as often there); null when none names one. A word in the
 * description never outweighs the title.
 */
export function pageRole(data: Record<string, unknown>, file: string): FileRole | null {
  const strong = [...listOf(data.aspect), ...listOf(data.aspects), typeof data.title === 'string' ? data.title : '', path.posix.basename(file, '.md')].join(' ');
  const tags = listOf(data.tags).filter((t) => !/^(?:asset|bake-?off)$/i.test(t)).join(' ');
  return roleIn(strong) ?? roleIn(tags) ?? roleIn(words(typeof data.description === 'string' ? data.description : '').replace(LOOSE_WORDS, ' '));
}

/** A file's role from its own path, then its kind (audio is sound, a font is UI); `other` when neither says. */
export function fileRoleOf(file: string, kind: string): FileRole {
  return roleIn(file) ?? (kind === 'audio' ? 'sound' : kind === 'font' ? 'ui' : 'other');
}

/** A heading that names a page's files: "Files", "Files and records", "Production files", "Shipped as". */
const FILES_HEADING = /\b(?:files?|shipped|production)\b/i;

/**
 * The part of an asset page's body that lists its files, as assetCovered reads it (lower case, forward slashes,
 * TODO(pixelriver) hints left out): every section under a heading that names files, up to the next heading; the whole
 * body when no heading does.
 */
export function filesSection(body: string) {
  const kept: string[] = [];
  let inFiles = false;
  let any = false;
  const lines = body.split('\n');
  for (const line of lines) {
    const head = /^#{1,6}\s+(.*)$/.exec(line);
    if (head) {
      inFiles = FILES_HEADING.test(head[1]);
      any ||= inFiles;
      continue;
    }
    if (inFiles) kept.push(line);
  }
  return (any ? kept : lines).filter((l) => !/TODO\(pixelriver\)/.test(l)).join('\n').replace(/\\/g, '/').toLowerCase();
}

/** A glob, brace list or <placeholder> token (as wiki.mts assetCovered reads them): `public/sfx/*.mp3`, `<look>-{a,b}.png`. */
const PATTERN_TOKEN = /[\w./@{},<>*-]*[*{<][\w./@{},<>*-]*/g;
/** A path or file name as a page writes it (`public/a/b.png`, `voss.json`), or a folder (`public/assets/robots/`). */
const PATH_TOKEN = /[\w./@-]+/g;
const FILE_EXT = /\.[a-z][a-z0-9]{0,7}$/;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * What a page's files text names, read once per page: the paths it writes (and the last folder and name of each, so
 * `assets/sprites/voss/voss-base.png` names `public/assets/sprites/voss/voss-base.png`), the file names it writes on
 * their own, the folders it names as folders (`public/assets/robots/`, `public/assets/robots/*`), its globs (a glob with
 * no folder matches a file's name when the text names that file's folder too, as assetCovered reads it) and the files
 * its ranges write out (`sky-2.png` … `sky-5.png`). Markdown's `**bold**` is no glob.
 */
export function pageIndex(text: string) {
  const tails = new Set<string>();
  const bare = new Set<string>();
  const folders = new Set<string>();
  const globs: { re: RegExp; name: boolean }[] = [];
  // `next`: the character after the token; a folder is one only before a space, a quote, a bracket, `*` or the end
  const addName = (raw: string, next = '') => {
    const t = raw.replace(/^\.\//, '').replace(/\.+$/, '');
    if (t.endsWith('/')) {
      if (t.length > 1 && /^(?:$|[\s`'")\]|,;*])/.test(next)) folders.add(t.replace(/\/+$/, ''));
      return;
    }
    // a name with a stem: `*.png` leaves `.png`, which names nothing
    if (!/[\w@-]\.[a-z][a-z0-9]{0,7}$/.test(t) || /(?:^|\/)\./.test(t)) return;
    const parts = t.split('/').filter(Boolean);
    if (parts.length === 1) bare.add(parts[0]);
    else tails.add(parts.slice(-2).join('/'));
  };
  for (const m of text.matchAll(PATH_TOKEN)) addName(m[0], text.charAt(m.index + m[0].length));
  for (const name of assetRangeNames(text)) addName(name.toLowerCase());
  for (const m of text.matchAll(PATTERN_TOKEN)) {
    const token = m[0];
    if (!token.includes('/') && !FILE_EXT.test(token)) continue;
    // a run of stars is one `**`; a <placeholder> is a `*`
    for (const glob of expandBraces(token.replace(/<[^<>/]*>/g, '*').replace(/\*{2,}/g, '**'))) {
      const name = !glob.includes('/');
      // a glob with no folder needs a name part of its own (`*.png` alone names no file)
      if (name && glob.replace(/\.[a-z0-9]+$/, '').replace(/[*{},]/g, '').length < 3) continue;
      globs.push({ re: new RegExp(`^${glob.split('**').map((part) => part.split('*').map(escapeRe).join('[^/]*')).join('.*')}$`), name });
    }
  }
  return { tails, bare, folders, globs };
}

/** One asset page as the Files tab reads it. */
type FamilyPage = { page: string; title: string; role: FileRole | null; text: string; index: ReturnType<typeof pageIndex> };

/** The game's asset pages (not index.md, _template.md or other pages starting with "_"), by file name; none without a wiki. */
export function familyPages(root: string): FamilyPage[] {
  let dir: string;
  try {
    let project: Record<string, unknown> | null = null;
    try {
      project = readProject(root);
    } catch {
      project = null; // an unreadable project file: the default wiki folder
    }
    dir = path.join(wikiRootFor(root, project), ASSET_DIR);
  } catch {
    return []; // a wiki path outside the project: nothing is read
  }
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n.toLowerCase().endsWith('.md') && n !== 'index.md' && !n.startsWith('_') && !n.startsWith('.')).sort();
  } catch {
    return [];
  }
  const pages: FamilyPage[] = [];
  for (const name of names) {
    let raw: string;
    try {
      raw = readFileSync(path.join(dir, name), 'utf8');
    } catch {
      continue;
    }
    const { data, body } = parseFrontmatter(raw);
    const rel = `${ASSET_DIR}/${name}`;
    const text = filesSection(body);
    pages.push({ page: rel, title: pageTitle({ path: rel, data, body, error: null, bodyLine: 0, text: raw }), role: pageRole(data, name), text, index: pageIndex(text) });
  }
  return pages;
}

/**
 * Does a page's files text name this project file (lower case, forward slashes)? Its whole path; its name on its own;
 * its last folder and name (a shorter path to it); its folder as a folder; or a glob or range that matches it. A path
 * of another folder that ends in the same name names another file: `public/sprites/player/idle.png` names no
 * `public/sprites/slime/idle.png`.
 */
function names(p: FamilyPage, file: string) {
  if (p.text.includes(file)) return true;
  const { tails, bare, folders, globs } = p.index;
  const base = path.posix.basename(file);
  const dir = path.posix.dirname(file);
  if (bare.has(base)) return true;
  if (dir === '.') return globs.some((g) => g.re.test(file));
  if (tails.has(`${path.posix.basename(dir)}/${base}`) || folders.has(dir)) return true;
  const dirNamed = p.text.includes(`${dir}/`);
  return globs.some((g) => (g.name ? dirNamed && g.re.test(base) : g.re.test(file)));
}

/** A file of a build as buildFiles lists it, with what this module adds. */
export type RoledFile<F> = F & { role: FileRole; family?: { title: string; page: string } };

/**
 * Each file with its role and family. A file several pages name goes to the page that names the most files of its
 * folder (the family it belongs to; a page that mentions it in passing names fewer), then to one that names its whole
 * path, then to the first by file name. A file no page names joins its folder's family when every named file of that
 * folder has the same one (a page that lists three of twelve backgrounds holds the twelve).
 */
export function filesWithRoles<F extends { path: string; source?: string; kind: string }>(root: string, files: F[]): RoledFile<F>[] {
  const pages = familyPages(root);
  const project = files.map((f) => (f.source ?? `public/${f.path}`).replace(/\\/g, '/').toLowerCase());
  const named = pages.map((p) => project.map((file) => names(p, file)));
  const folderOf = project.map((file) => path.posix.dirname(file));
  // per page: how many files of each folder it names
  const perFolder = named.map((row) => {
    const m = new Map<string, number>();
    row.forEach((hit, j) => {
      if (hit) m.set(folderOf[j], (m.get(folderOf[j]) ?? 0) + 1);
    });
    return m;
  });
  const chosen = files.map((f, i) => {
    let best = -1;
    let bestScore = -1;
    let bestWhole = false;
    for (let k = 0; k < pages.length; k++) {
      if (!named[k][i]) continue;
      const score = perFolder[k].get(folderOf[i]) ?? 0;
      const whole = pages[k].text.includes(project[i]);
      if (score > bestScore || (score === bestScore && whole && !bestWhole)) {
        best = k;
        bestScore = score;
        bestWhole = whole;
      }
    }
    return best;
  });
  // the one family of each folder whose named files all share it
  const folderFamily = new Map<string, number>();
  chosen.forEach((k, i) => {
    if (k < 0) return;
    const had = folderFamily.get(folderOf[i]);
    folderFamily.set(folderOf[i], had === undefined || had === k ? k : -1);
  });
  return files.map((f, i) => {
    const k = chosen[i] >= 0 ? chosen[i] : folderFamily.get(folderOf[i]) ?? -1;
    const page = k >= 0 ? pages[k] : null;
    const role = page?.role ?? fileRoleOf(f.source ?? f.path, f.kind);
    return { ...f, role, ...(page ? { family: { title: page.title, page: page.page } } : {}) };
  });
}
