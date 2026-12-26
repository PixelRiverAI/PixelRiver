// The PixelRiver credit and the Game Code notices. The PixelRiver License 1.1 (section 5) asks every public release of a
// game made with PixelRiver to show the PixelRiver logo and the words "Made with PixelRiver" on the game's credits page:
// the screen, whatever it is called (an about or help screen counts), that names the people, tools or assets behind it
// and opens from the main or pause menu. A game with no such screen adds one; only a project with no screens of its own
// gives the credit on its store or download page. It is asked for nowhere else (a title screen is not the place). It
// links to https://pixelriver.ai where links work, and the words alone serve where no image can be shown. The official
// files are plugin/brand/ (BRAND.md); the scaffold copies its badges into a game unaltered
// (GAME_BRAND_DIR), and creditBadge() of the starters' toolkit puts one on the credits page the game makes.
// The files PixelRiver writes or copies into a game (the starters' source, the playtest kit, scenarios, wiki pages) are
// Game Code: used inside the game, never on their own. Each starter source file opens with SOURCE_NOTICE_LINE (an ordinary
// comment, so a bundler drops it), the kit's kit.json carries KIT_NOTICE_FIELDS, and NOTICE_FILE beside the kit says it in
// words (noticeText).
// `pixelriver ship-check` reads the build for the credit (creditScan in shipcheck.mts): the official files by content hash
// (officialBrandFile), whatever name or folder they were copied to; a file or path that carries an official file's name
// without its content is one that was changed or converted (officialNameIn).
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PLUGIN_ROOT } from './paths.mts';

/** The credit's words, exactly. */
export const CREDIT_TEXT = 'Made with PixelRiver';
/** Where the credit links. */
export const CREDIT_URL = 'https://pixelriver.ai';
export const LICENSE_NAME = 'PixelRiver License';
export const LICENSE_VERSION = '1.1';
export const LICENSE_TITLE = `${LICENSE_NAME} ${LICENSE_VERSION}`;
export const COPYRIGHT_HOLDER = 'Pixel River Inc.';

/** The official brand files (plugin/brand/): never edited, copied as they are. */
export const BRAND_ROOT = path.join(PLUGIN_ROOT, 'brand');
/** Where `pixelriver scaffold` copies the badges in a game: Vite serves public/ at the site root and copies it into the build. */
export const GAME_BRAND_DIR = 'public/pixelriver';
/**
 * The badges a starter holds for the game's credits page: the dark one for a dark background, the light one for a light one
 * (creditBadge() of the toolkit's credit.ts takes which). The PNGs hold no font, so no font licence travels with them; shown at 256 x 48.
 */
export const STARTER_BADGES = Object.freeze({ dark: 'made-with-pixelriver-dark@2x.png', light: 'made-with-pixelriver-light@2x.png' });
/** The notice file beside the playtest kit (or in src/ of a starter with no kit). */
export const NOTICE_FILE = 'PIXELRIVER-NOTICE.md';
/**
 * The first line of every starter source file PixelRiver copies: an ordinary comment (not /*! or @license), so a
 * minified production build drops it; where a build keeps it (one made without minifying, a source map), ship-check's
 * rule against "pixelriver" in a build allows it.
 */
export const SOURCE_NOTICE_LINE = `// Part of PixelRiver (Pixel River Inc.), ${LICENSE_TITLE}: use inside your game; credit required. ${CREDIT_URL}`;
/** What kit.json says of the kit beside the file hashes. */
export const KIT_NOTICE_FIELDS = Object.freeze({ name: 'PixelRiver playtest kit', copyright: COPYRIGHT_HOLDER, license: LICENSE_TITLE, url: CREDIT_URL, notice: NOTICE_FILE });

/**
 * The sentence a game's README carries when its source is published (LICENSE section 3): it holds PixelRiver Game Code,
 * and on what terms others may use it.
 */
export const README_GAME_CODE_LINE = `This project holds PixelRiver Game Code (the files its ${NOTICE_FILE} lists) under the ${LICENSE_TITLE}, copyright ${COPYRIGHT_HOLDER}: anyone who gets it may use that code only as part of this project, or of one built on it, on the same terms, the PixelRiver credit included.`;

/** pixelriver/project.json `license`: the licence the project was told about, and when. */
export type LicenseRecord = { name: string; version: string; noticeShown: string };

/**
 * The note `pixelriver init` prints once per project (and again when the licence version changes): three lines.
 */
export function licenseNoteLines(): string[] {
  return [
    `PixelRiver is free to use under the ${LICENSE_TITLE}.`,
    `A released game shows the PixelRiver logo and "${CREDIT_TEXT}" on its credits page (a starter holds the badge for it).`,
    `Full terms: the LICENSE file that comes with PixelRiver, and ${CREDIT_URL}`,
  ];
}

/**
 * Whether pixelriver/project.json already records that the project was shown this licence version's note. A project.json
 * without the field (made before it, or by hand) has not.
 */
export function licenseNoticeRecorded(project: Record<string, unknown> | null): boolean {
  const lic = project?.license;
  if (!lic || typeof lic !== 'object' || Array.isArray(lic)) return false;
  const rec: Record<string, unknown> = { ...lic };
  return rec.version === LICENSE_VERSION && typeof rec.noticeShown === 'string' && rec.noticeShown.trim() !== '';
}

/** The `license` record for pixelriver/project.json, the note shown at `at` (an ISO date-time). */
export function licenseRecord(at: string): LicenseRecord {
  return { name: LICENSE_NAME, version: LICENSE_VERSION, noticeShown: at };
}

/**
 * PIXELRIVER-NOTICE.md. `place` is where it is written: `kit` beside the playtest kit (src/playtest/), `starter` in src/
 * of a starter that has no kit.
 */
export function noticeText(place: 'kit' | 'starter'): string {
  const what =
    place === 'kit'
      ? ['- the playtest kit in this folder (kit.json lists its files);', "- in a game made from a PixelRiver starter, the starter's source files under src/ (each .ts file opens with a line naming PixelRiver)."]
      : ["- the starter's source files in this folder and below (each .ts file opens with a line naming PixelRiver)."];
  return [
    '# PixelRiver notice',
    '',
    `PixelRiver (${CREDIT_URL}) wrote or copied these files into this game:`,
    '',
    ...what,
    '',
    `They are Game Code under the ${LICENSE_TITLE}, copyright ${COPYRIGHT_HOLDER}:`,
    '',
    '- Use them inside this game: change them, build them and ship them as part of it, in source or built form.',
    '- Never offer them on their own, or as a template, starter, kit or tool for making other projects.',
    '- Keep this file, and the notice at the top of each of these files, with the source wherever it goes (a built copy needs none).',
    `- Where you publish the source, say in its README that it holds PixelRiver Game Code, for example: "${README_GAME_CODE_LINE}"`,
    `- Every public release of the game shows the PixelRiver credit on its credits page: the PixelRiver logo and the words`,
    `  "${CREDIT_TEXT}", linked to ${CREDIT_URL} where links work (the words alone where no image can be shown).`,
    `  A starter brings the badge for it, ${GAME_BRAND_DIR}/${STARTER_BADGES.dark} (${STARTER_BADGES.light} on a`,
    '  light background), copied unaltered from PixelRiver.',
    `- Full terms: the LICENSE file that comes with PixelRiver, and ${CREDIT_URL}.`,
    '',
  ].join('\n');
}

// ------------------------------------------------------------------------------------------- the official files

/** An official file as the build may hold it: its name in plugin/brand and what it is. */
export type BrandFile = { name: string; kind: 'badge' | 'logo' };

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
/** An SVG's bytes with CRLF line ends made LF (git may rewrite them on checkout). */
const lfBytes = (bytes: Uint8Array): Uint8Array => Buffer.from(Buffer.from(bytes).toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
const SVG_RE = /\.svg$/i;
/** The file types the official files come in. */
export const BRAND_EXT_RE = /\.(?:svg|png)$/i;

let official: Map<string, BrandFile> | null = null;

/** The official brand files by content hash (an SVG also by its LF form). Empty when plugin/brand cannot be read. */
export function officialBrandHashes(root: string = BRAND_ROOT): Map<string, BrandFile> {
  if (root === BRAND_ROOT && official) return official;
  const out = new Map<string, BrandFile>();
  let names: string[] = [];
  try {
    names = readdirSync(root).filter((n) => BRAND_EXT_RE.test(n));
  } catch {
    names = [];
  }
  for (const name of names.sort()) {
    const bytes = readFileSync(path.join(root, name));
    const file: BrandFile = { name, kind: name.startsWith('made-with-') ? 'badge' : 'logo' };
    out.set(sha256(bytes), file);
    if (SVG_RE.test(name)) out.set(sha256(lfBytes(bytes)), file);
  }
  if (root === BRAND_ROOT) official = out;
  return out;
}

/**
 * The official brand file whose content `bytes` are (whatever the file is called or wherever it sits), or null. Only an
 * .svg or .png is looked at; an SVG counts with CRLF or LF line ends.
 */
export function officialBrandFile(rel: string, bytes: Uint8Array, hashes: Map<string, BrandFile> = officialBrandHashes()): BrandFile | null {
  if (!BRAND_EXT_RE.test(rel)) return null;
  const raw = hashes.get(sha256(bytes));
  if (raw) return raw;
  return SVG_RE.test(rel) ? (hashes.get(sha256(lfBytes(bytes))) ?? null) : null;
}

// ------------------------------------------------------------------------------------------- credit forms in text

/** "Made with PixelRiver" as an attribute value: any case, any run of spaces, nothing else. */
const CREDIT_VALUE_RE = /^\s*made\s+with\s+pixelriver\s*$/i;
/** An alt, aria-label or title attribute and its quoted or bare value: the value is group 2, 3 or 4. */
const LABEL_ATTR_RE = /(?<![\w-])(alt|aria-label|title)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;

/**
 * The alt, aria-label and title attribute values in `text` (a tag, or script text that writes one: alt="…" in markup it
 * builds, img.alt = "…"), which starts at `at` in the file: each value and its [start, end).
 */
export function labelValues(text: string, at = 0): Array<{ value: string; range: [number, number] }> {
  const out: Array<{ value: string; range: [number, number] }> = [];
  for (const m of text.matchAll(LABEL_ATTR_RE)) {
    const value = m[2] ?? m[3] ?? m[4] ?? '';
    const start = at + m.index + m[0].lastIndexOf(value);
    out.push({ value, range: [start, start + value.length] });
  }
  return out;
}

/** [start, end) of the values of the alt, aria-label and title attributes in a tag's text that are the credit. */
export function creditAttributeRanges(tag: string, tagAt: number): Array<[number, number]> {
  return labelValues(tag, tagAt).filter((v) => CREDIT_VALUE_RE.test(v.value)).map((v) => v.range);
}

/** A character a file path or URL path is written with (a query, a fragment, quotes and brackets end it). */
const PATH_CHAR_RE = /[\w@%+~.:/-]/;

/** [start, end) of the path token (PATH_CHAR_RE characters) around `at` in `text`. */
export function pathTokenRange(text: string, at: number): [number, number] {
  let start = at;
  while (start > 0 && PATH_CHAR_RE.test(text[start - 1] ?? '')) start -= 1;
  let end = at;
  while (end < text.length && PATH_CHAR_RE.test(text[end] ?? '')) end += 1;
  return [start, end];
}

/**
 * The path token around `at` in `text` when it names one of `brandPaths` (build-relative paths of official files in the
 * build): the token, without a leading ./ or / or an origin, is that path or ends with "/" and it (a path from the page
 * or the site root); or, read from the folder of `from` (the build-relative path of the file that holds it), it is that
 * path (a CSS url(./badge.png), a bundler's new URL("badge-Ab12.png", import.meta.url)). Its [start, end) and the path
 * it names, or null.
 */
export function brandPathRange(text: string, at: number, brandPaths: readonly string[], from = ''): { range: [number, number]; path: string } | null {
  if (!brandPaths.length) return null;
  const [start, end] = pathTokenRange(text, at);
  let token = text.slice(start, end);
  try {
    token = decodeURIComponent(token);
  } catch {
    // a lone % is no escape: the token as written
  }
  const lower = token.toLowerCase();
  // relative to the file that holds it: never a path from the site root or one with an origin
  const relative = !lower.startsWith('/') && !lower.includes(':') ? path.posix.normalize(path.posix.join(path.posix.dirname(from.toLowerCase() || '.'), lower)) : null;
  for (const p of brandPaths) {
    const want = p.toLowerCase();
    if (lower === want || lower.endsWith(`/${want}`) || relative === want) return { range: [start, end], path: p };
  }
  return null;
}

/**
 * The official brand file whose name the last part of `token` (a path or a file name) carries: the name without its
 * extension, then nothing or a bundler's hash ("-B1x2aQ9z"), then any extension (made-with-pixelriver-dark@2x-B1x2aQ9z.webp
 * names made-with-pixelriver-dark@2x.png). The longest name that fits, or null.
 */
export function officialNameIn(token: string, hashes: Map<string, BrandFile> = officialBrandHashes()): string | null {
  const base = (token.split(/[\\/]/).pop() ?? '').toLowerCase().replace(/\.[a-z0-9]+$/, '');
  const names = [...new Set([...hashes.values()].map((f) => f.name))].sort((a, b) => b.length - a.length);
  for (const name of names) {
    const stem = name.toLowerCase().replace(/\.[a-z0-9]+$/, '');
    if (base === stem || (base.startsWith(stem) && /^[-._][\w-]{4,}$/.test(base.slice(stem.length)))) return name;
  }
  return null;
}
