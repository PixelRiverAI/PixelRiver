// `pixelriver pixel add` and `pixelriver pixel stats`: the pixel kit (pixel-kit.mts, pixel-kit-node.mts and png.mts)
// copied into a game, and a picture's ordered dither and edges measured with it.
// `pixel add` keeps `pixelriver kit add`'s manners (an idempotent copy, a hash manifest, an edited copy refused without
// --force) but needs no Vite or package.json: the kit is plain TypeScript that Node 24 or newer runs as it is.
// `pixel add` also writes pixel-kit-style.mts beside the copy: the dither style the game's kit starts in, from the
// game's recorded style (`styles use` rewrites it).
// `pixel stats` measures a decoded picture (picture.mts: a PNG read here, a JPEG, WebP or GIF through Chromium),
// resampled to its art pixels first with --height (`auto` finds a pixel style's grid as styles guess does, a number of
// rows resamples by nearest neighbour; with neither, a pixel style's exact whole-number upscale, such as a 2x capture,
// is measured on its grid all the same, while a picture with detail finer than its grid is measured as it is): the
// kit's ditherStats on the whole frame (a --rect is read out of it with ditherIn, so its borders cut no pattern) and
// rimStats on the frame's edges, where the dither sits (the interior, the rim : interior ratio, the top strip) as well
// as how much. A band gates only where it was measured (ditherBands):
// heavy given as such and moody-pixel are held to the Moody Dithered Pixel targets (MOODY_TARGETS), a pixel style with
// no dither to a cap, and every other style, no style at all and a lossy picture get the numbers as information. It
// also reads the frame's value (mean luminance, the near-black share, the thirds' mean luminance, mean saturation and
// the colour count) and checks it against the value key that applies: the style's, or the game's own line, and the
// accents: the strong-colour share and each reserved signal's share of art/direction.md (information).
// `pixel sample` reads the mean hex of named points or rects of a picture as it is (the target's palette, a prop's
// colour in a capture), with no ffmpeg or image library.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as K from './pixel-kit.mts';
import { CliError } from './output.mts';
import { isRecord } from './guards.mts';
import { getVersion, isInsideRel, PLUGIN_ROOT, toPosix } from './paths.mts';
import { pictureWords } from './picture.mts';
import type { Picture, PictureFormat } from './picture.mts';
import { encodePng } from './png.mts';
import { ACCENT_NEAR, PALE_NOTE, RESERVED_SHAPE, STRONG, accentShares, isSignalColour, isStrong, labOf, lumaPlane, readReservedSignals, repeatingOrdered, rmsContrast } from './compare.mts';
import type { ReservedSignal } from './compare.mts';
import { findProjectRoot, nearestProjectRoot, PROJECT_FILE } from './project.mts';
import { artGridOf, exactArtPixels, measurePicture, upscaleFit } from './style-guess.mts';
import { snapToPalette } from './sprite.mts';
import type { ArtGrid } from './style-guess.mts';
import { KEY_DARK_BELOW, NEAR_BLACK_BELOW, PIXEL_TECHNIQUE, VALUE_KEY_GRAMMAR, VALUE_KEY_LINE, VALUE_THIRDS, keyLevel, parseValueKey, styleById } from './styles.mts';
import { wikiRootFor } from './wiki.mts';
import type { KeyLevel, StyleEntry, StyleValue } from './styles.mts';

/** Where `pixel add` puts the kit by default, relative to the game's folder. */
export const DEFAULT_PIXEL_DIR = 'tools/pixel-kit';
/** The manifest beside the copy: the hash of each file as `pixel add` wrote it. */
export const PIXEL_MANIFEST = 'pixel-kit.json';
/** Where a drawing script lives, relative to the game's folder: the printed imports resolve from there. */
export const PIXEL_SCRIPT_DIR = 'tools';
/** The files a game gets, all from plugin/cli/lib. */
export const PIXEL_FILES: readonly string[] = Object.freeze(['pixel-kit.mts', 'pixel-kit-node.mts', 'png.mts']);
/** The file `pixel add` writes beside them, never copies: the dither style the game's kit starts in (kitStyleSource). */
export const PIXEL_STYLE_FILE = 'pixel-kit-style.mts';
const LIB_ROOT = path.join(PLUGIN_ROOT, 'cli', 'lib');

const contentHash = (text: string) => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
  } catch {
    return null;
  }
}

/** What `pixel add` did; `style` is the dither style it wrote beside the kit (`file`), from the game's recorded style. */
export type PixelAddResult = {
  root: string; dir: string; created: string[]; updated: string[]; overwritten: string[]; unchanged: string[];
  idempotent: boolean; script: string; imports: string[]; next: string[];
  style: KitStyleChoice & { file: string };
};

/**
 * Copy the pixel kit into <root>/<dir> (default tools/pixel-kit) and write the game's dither style beside it
 * (pixel-kit-style.mts, from the game's recorded style). A file that matches is left alone; a file `pixel add` wrote
 * earlier and nobody edited is upgraded; an edited copy is refused unless `force`.
 */
export function pixelAdd(cwd: string, { dir = DEFAULT_PIXEL_DIR, force = false, libRoot = LIB_ROOT }: { dir?: string; force?: boolean; libRoot?: string } = {}): PixelAddResult {
  const root = findProjectRoot(cwd);
  const dest = path.resolve(root, dir);
  const rel = toPosix(path.relative(root, dest)) || '.';
  if (rel !== '.' && !isInsideRel(path.relative(root, dest))) throw new CliError(`--dir must be inside the game's folder (${root})`, 2);
  if (/^(pixelriver|\.pixelriver)(\/|$)/i.test(rel)) throw new CliError('--dir must not be inside pixelriver/ or .pixelriver/ (the kit is game code)', 2);
  const manifestPath = path.join(dest, PIXEL_MANIFEST);
  const manifest = readJson(manifestPath);
  const recorded = isRecord(manifest) && isRecord(manifest.files) ? manifest.files : {};
  const style = kitStyleFor(root);
  const sources = [...PIXEL_FILES.map((name) => ({ name, source: readFileSync(path.join(libRoot, name), 'utf8') })), { name: PIXEL_STYLE_FILE, source: kitStyleSource(style) }];
  const plan = sources.map(({ name, source }) => {
    const target = path.join(dest, name);
    if (!existsSync(target)) return { name, source, action: 'create' };
    const current = readFileSync(target, 'utf8');
    if (contentHash(current) === contentHash(source)) return { name, source, action: 'unchanged' };
    if (recorded[name] === contentHash(current)) return { name, source, action: 'update' };
    return { name, source, action: 'modified' };
  });
  const modified = plan.filter((p) => p.action === 'modified').map((p) => `${rel}/${p.name}`);
  if (modified.length && !force) {
    throw new CliError(
      `refusing to overwrite edited pixel kit file${modified.length === 1 ? '' : 's'}: ${modified.join(', ')} differ${modified.length === 1 ? 's' : ''} from the kit and from what pixelriver pixel add wrote. ` +
        'Re-run with --force to replace them (your edits are lost), or keep them as they are',
      1,
      { modified, error: { code: 'pixel-kit-edited', fix: `pixelriver pixel add${rel === DEFAULT_PIXEL_DIR ? '' : ` --dir ${rel}`} --force (only if the edits may go)` } },
    );
  }
  mkdirSync(dest, { recursive: true });
  const created: string[] = [], updated: string[] = [], overwritten: string[] = [], unchanged: string[] = [];
  for (const p of plan) {
    const out = `${rel}/${p.name}`;
    if (p.action === 'unchanged') {
      unchanged.push(out);
      continue;
    }
    writeFileSync(path.join(dest, p.name), p.source);
    (p.action === 'create' ? created : p.action === 'update' ? updated : overwritten).push(out);
  }
  const files = Object.fromEntries(plan.map((p) => [p.name, contentHash(p.source)]));
  const next = { kit: 'pixel-kit', cliVersion: getVersion(), files };
  const prev = readJson(manifestPath);
  const same = isRecord(prev) && JSON.stringify({ ...prev, cliVersion: null }) === JSON.stringify({ ...next, cliVersion: null });
  if (!same) {
    writeFileSync(manifestPath, JSON.stringify(next, null, 2) + '\n');
    (prev === null ? created : updated).push(`${rel}/${PIXEL_MANIFEST}`);
  }
  // the imports as a script in tools/ writes them: the kit's folder relative to tools/
  const fromScripts = path.posix.relative(PIXEL_SCRIPT_DIR, rel === '.' ? '' : rel);
  const prefix = fromScripts === '' ? '.' : fromScripts.startsWith('..') ? fromScripts : `./${fromScripts}`;
  const script = `${PIXEL_SCRIPT_DIR}/art-<name>.mts`;
  return {
    root, dir: rel, created, updated, overwritten, unchanged,
    idempotent: created.length + updated.length + overwritten.length === 0,
    script,
    style: { ...style, file: `${rel}/${PIXEL_STYLE_FILE}` },
    imports: [`import * as K from '${prefix}/pixel-kit.mts';`, `import { savePng, loadPng } from '${prefix}/pixel-kit-node.mts';`],
    next: [
      `Draw in a script in the game's ${PIXEL_SCRIPT_DIR}/ folder (${script}) with those imports, and run it from the game's folder: node ${script} (Node 24 or newer runs TypeScript as it is: check node --version; an older node first on PATH stops at ERR_UNKNOWN_FILE_EXTENSION ".mts").`,
      'The method: pixelriver guide pixel-kit (palette ramps, masks painted by rules, the sprite finish, dither-first light and air); the style\'s recipe, when it has one: pixelriver guide recipes/<style id>.',
      'Measure each frame you make: pixelriver pixel stats <frame.png> (ordered dither, edges and value, against the style\'s band and value key where it has them).',
      'To import the kit from the game\'s own browser code instead, add "allowImportingTsExtensions": true to the game\'s tsconfig.json (its build type-checks the .mts imports).',
    ],
  };
}

export function formatPixelAdd(r: PixelAddResult): string {
  const lines = [`Pixel kit in ${r.dir}/`];
  if (r.created.length) lines.push(`created: ${r.created.join(', ')}`);
  if (r.updated.length) lines.push(`updated (unedited older copies): ${r.updated.join(', ')}`);
  if (r.overwritten.length) lines.push(`overwrote (--force): ${r.overwritten.join(', ')}`);
  if (r.idempotent) lines.push('already installed and current: nothing changed');
  lines.push(r.style.dither === null
    ? `dither style: not set (${r.style.why}). The kit's light and air helpers stop with an error until it is: record the game's style (pixelriver styles use <id>; the kit copy follows it), or call K.setDitherStyle('heavy' | 'light' | 'none') once before drawing`
    : `dither style: ${r.style.dither}, from ${r.style.why}. The kit starts in it (${r.style.file}): a script needs no K.setDitherStyle call`);
  lines.push('', `Imports (a script in ${PIXEL_SCRIPT_DIR}/, such as ${r.script}):`, ...r.imports.map((l) => `  ${l}`), '', 'next:');
  r.next.forEach((s, i) => lines.push(`  ${i + 1}. ${s}`));
  return lines.join('\n');
}

// ------------------------------------------------------------------------------------- the kit's dither style

/**
 * The dither style a game's kit starts in: the game's atlas style (`id`, `name`), its dither default (null: none to
 * start in), how the kit's verdict reads the dither share for that style (`gate`), and `why` in words.
 */
export type KitStyleChoice = { id: string | null; name: string | null; dither: K.DitherStyleName | null; gate: K.TargetGate; why: string };

/**
 * The dither style for the kit of the game at `cwd`, from its recorded style (recordedStyle): the atlas dither default,
 * for a pixel style or not, and the gate `pixel stats` holds that style to (ditherBands: moody-pixel a band, a
 * no-dither pixel style a cap, every other style information). Without a usable record there is none, and `why` says so.
 */
export function kitStyleFor(cwd: string): KitStyleChoice {
  const unset = (why: string): KitStyleChoice => ({ id: null, name: null, dither: null, gate: 'info', why });
  const r = recordedStyle(cwd);
  if (r.state === 'no-game') return unset('not in a PixelRiver game');
  if (r.state === 'none') return unset('no style recorded for this game');
  if (r.state === 'unknown') return unset(`${shownId(r.id)} is no style of the atlas`);
  if (r.state === 'unreadable') return unset('the style atlas cannot be read');
  const choice = atlasChoice(r.entry, "the game's style");
  if (choice === null || choice.style === null) return unset(`${r.entry.name} (${r.entry.id}) names no dither default`);
  const bands = ditherBands(choice).bands;
  return { id: r.entry.id, name: r.entry.name, dither: choice.style, gate: bands === 'moody' ? 'band' : bands, why: `the game's style, ${r.entry.name} (${r.entry.id})` };
}

/** A value as a TypeScript literal on one line: JSON, with the two line separators JSON leaves raw escaped. */
const literal = (v: string | null) => JSON.stringify(v).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

/**
 * The text of a game's pixel-kit-style.mts: generated, never copied (LF, no date or version, so the same style gives
 * the same bytes). Every string goes through JSON; the `why` line is a comment with every control character and line
 * separator replaced by a space.
 */
export function kitStyleSource(c: KitStyleChoice): string {
  const why = c.why.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ');
  return [
    "// pixel-kit-style.mts - the dither style this game's pixel kit starts in.",
    "// Written by `pixelriver pixel add` from the game's recorded style; `pixelriver styles use <id>` rewrites it.",
    '// Do not edit it. A departure is one call in the module every art script shares: K.setDitherStyle(...).',
    c.dither === null ? `// No dither style: ${why}.` : `// Dither ${c.dither}: ${why}.`,
    "import type { KitStyle } from './pixel-kit.mts';",
    '',
    `export const KIT_STYLE: KitStyle = { id: ${literal(c.id)}, name: ${literal(c.name)}, dither: ${literal(c.dither)}, gate: ${literal(c.gate)} };`,
    '',
  ].join('\n');
}

/** Whether a kit copy's pixel-kit.mts reads its starting style from pixel-kit-style.mts (an older copy starts in heavy). */
const readsStyleFile = (kitText: string) => /^import\s[^;]*['"]\.\/pixel-kit-style\.mts['"]/m.test(kitText);
/** Whether `dir` holds a kit copy `pixel add` wrote: its manifest names the kit. */
function isKitDir(dir: string): boolean {
  const manifest = readJson(path.join(dir, PIXEL_MANIFEST));
  return isRecord(manifest) && manifest.kit === 'pixel-kit';
}
/** Folders a walk for kit copies never enters: dependencies, build output, PixelRiver's own, served files. */
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'out', 'pixelriver', 'public', 'coverage']);

/**
 * The game's kit copies, as absolute folders: tools/pixel-kit first when `pixel add` wrote one there, then every other
 * folder a bounded walk finds with the kit's manifest (a --dir copy), skipping dot folders and SKIP_DIRS. The walk
 * always runs: a game may draw with one copy in Node and import another in the browser.
 */
export function pixelKitDirs(root: string, { maxDepth = 6, maxDirs = 3000 }: { maxDepth?: number; maxDirs?: number } = {}): string[] {
  const usual = path.join(root, ...DEFAULT_PIXEL_DIR.split('/'));
  const found: string[] = isKitDir(usual) ? [usual] : [];
  let seen = 0;
  const walk = (dir: string, depth: number): void => {
    if (seen >= maxDirs) return;
    seen += 1;
    if (isKitDir(dir)) {
      if (dir !== usual) found.push(dir);
      return;
    }
    if (depth >= maxDepth) return;
    let names: string[];
    try {
      names = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIP_DIRS.has(e.name)).map((e) => e.name).sort();
    } catch {
      return; // a folder that cannot be listed holds no kit this command can write to
    }
    for (const name of names) walk(path.join(dir, name), depth + 1);
  };
  walk(root, 0);
  return found;
}

/** What `styles use` did to one kit copy's style file. */
export type KitStyleSync = { dir: string; file: string; action: 'written' | 'unchanged' | 'edited' | 'older-kit'; dither: K.DitherStyleName | null };

/**
 * Make every kit copy of the game at `root` start in the game's recorded style: its pixel-kit-style.mts is written when
 * missing or as `pixel add` left it (the manifest's hash follows, its cliVersion stays), left alone when a hand edited
 * it (`edited`), and not written at all for a copy whose pixel-kit.mts does not read it (`older-kit`: `pixel add`
 * upgrades that copy). The three kit files are never touched.
 */
export function syncKitStyle(root: string): KitStyleSync[] {
  const style = kitStyleFor(root), source = kitStyleSource(style);
  return pixelKitDirs(root).map((dir): KitStyleSync => {
    const rel = toPosix(path.relative(root, dir)) || '.';
    const out = { dir: rel, file: `${rel}/${PIXEL_STYLE_FILE}`, dither: style.dither };
    const kitFile = path.join(dir, 'pixel-kit.mts'), styleFile = path.join(dir, PIXEL_STYLE_FILE), manifestFile = path.join(dir, PIXEL_MANIFEST);
    if (!existsSync(kitFile) || !readsStyleFile(readFileSync(kitFile, 'utf8'))) return { ...out, action: 'older-kit' };
    const manifest = readJson(manifestFile);
    const recorded = isRecord(manifest) && isRecord(manifest.files) ? manifest.files : {};
    const current = existsSync(styleFile) ? contentHash(readFileSync(styleFile, 'utf8')) : null;
    if (current === contentHash(source)) return { ...out, action: 'unchanged' };
    if (current !== null && recorded[PIXEL_STYLE_FILE] !== current) return { ...out, action: 'edited' };
    writeFileSync(styleFile, source);
    if (isRecord(manifest)) writeFileSync(manifestFile, JSON.stringify({ ...manifest, files: { ...recorded, [PIXEL_STYLE_FILE]: contentHash(source) } }, null, 2) + '\n');
    return { ...out, action: 'written' };
  });
}

/**
 * What `pixel stats` warns of when the kit copy in tools/pixel-kit does not start in the game's style: an older copy
 * that starts in heavy, a missing style file, one a hand edited (`pixel add` refuses it, so the way out is named), or
 * one `pixel add` wrote for another style. Only that folder is looked at (no walk on this command). Empty outside a
 * game, with no copy there, or when the copy is current.
 */
export function kitStyleDrift(cwd: string): string[] {
  const root = nearestProjectRoot(cwd);
  if (root === null) return [];
  const dir = path.join(root, ...DEFAULT_PIXEL_DIR.split('/'));
  const kitFile = path.join(dir, 'pixel-kit.mts'), styleFile = path.join(dir, PIXEL_STYLE_FILE);
  if (!existsSync(kitFile)) return [];
  const style = kitStyleFor(root);
  const file = `${DEFAULT_PIXEL_DIR}/${PIXEL_STYLE_FILE}`;
  if (!readsStyleFile(readFileSync(kitFile, 'utf8'))) return [`the pixel kit in ${DEFAULT_PIXEL_DIR} predates ${PIXEL_STYLE_FILE} and starts in heavy whatever the game's style (${style.why}): pixelriver pixel add upgrades it`];
  if (!existsSync(styleFile)) return [`${file} is missing, so scripts that import the kit stop: pixelriver pixel add writes it`];
  const current = contentHash(readFileSync(styleFile, 'utf8'));
  if (current === contentHash(kitStyleSource(style))) return [];
  const manifest = readJson(path.join(dir, PIXEL_MANIFEST));
  const recorded = isRecord(manifest) && isRecord(manifest.files) ? manifest.files[PIXEL_STYLE_FILE] : undefined;
  if (recorded !== current) return [`${file} was edited by hand and does not match the game's style (${style.why}): delete the file and run pixelriver pixel add (or pixelriver pixel add --force, which replaces every edited kit file)`];
  return [`${file} does not match the game's style (${style.why}): pixelriver pixel add rewrites it`];
}

// ------------------------------------------------------------------------------------------------ pixel stats

export const PIXEL_STYLES: readonly K.DitherStyleName[] = Object.freeze(['heavy', 'light', 'none']);
const isStyleName = (v: unknown): v is K.DitherStyleName => PIXEL_STYLES.some((s) => s === v);

/** The atlas style whose bands are MOODY_TARGETS: its vignette is what the rim, corner and strip bands measure. */
export const MOODY_ID = 'moody-pixel';

/** The atlas technique of a style drawn on a pixel grid (styles.mts), under the name the measuring code reads it by. */
export { PIXEL_TECHNIQUE };

/**
 * The style a measurement is held against: the dither style (null: none given and none recorded, so nothing is
 * assumed), where it came from, the atlas style that named it (`id` and `name`; null for a bare heavy, light or
 * none), whether it is the Moody Dithered Pixel style (heavy given as such, or moody-pixel), the atlas style's value key
 * (null for a bare style or one that names none), its atlas technique and whether it is drawn on a pixel grid (a bare
 * name is: it names a pixel dither style).
 */
export type StyleChoice = { style: K.DitherStyleName | null; source: string; id: string | null; name: string | null; moody: boolean; value: StyleValue | null; technique: string | null; pixel: boolean };

/** An atlas style as the style to measure against: its dither default, its value key, its technique. */
function atlasChoice(entry: StyleEntry, source: string): StyleChoice | null {
  const dither = entry.defaults.dither;
  if (!isStyleName(dither)) return null;
  const technique = entry.axes.technique ?? null;
  return { style: dither, source: `${source}, ${entry.name} (${entry.id}): dither ${dither}`, id: entry.id, name: entry.name, moody: entry.id === MOODY_ID, value: entry.value ?? null, technique, pixel: technique === PIXEL_TECHNIQUE };
}

/** The style a game recorded (pixelriver/project.json `style.id`), as far as it reads. */
type RecordedStyle = { state: 'no-game' } | { state: 'none' } | { state: 'unknown'; id: string } | { state: 'unreadable'; id: string } | { state: 'ok'; entry: StyleEntry };

/**
 * The one reader of the game's recorded style, for `pixel stats` and the kit copy alike: no-game outside a PixelRiver
 * game, none without a style id, unknown for an id the atlas lacks, unreadable when the atlas cannot be read. Never throws.
 */
function recordedStyle(cwd: string): RecordedStyle {
  const root = nearestProjectRoot(cwd);
  if (root === null) return { state: 'no-game' };
  const project = readJson(path.join(root, PROJECT_FILE));
  const style = isRecord(project) ? project.style : null;
  const id = isRecord(style) ? style.id : null;
  if (typeof id !== 'string' || !id) return { state: 'none' };
  let entry: StyleEntry | null;
  try {
    entry = styleById(id);
  } catch {
    return { state: 'unreadable', id };
  }
  return entry ? { state: 'ok', entry } : { state: 'unknown', id };
}

/** A recorded style id as a message shows it: 40 characters at most, printable ASCII only (the file is data). */
const shownId = (id: string) => id.slice(0, 40).replace(/[^\x20-\x7e]/g, '?');

/**
 * The game's own dither style: pixelriver/project.json `style.id`, an atlas style whose defaults name its dither
 * (none | light | heavy). Null outside a game, without a style, or with a style that names none. Never throws.
 */
export function gameDitherStyle(cwd: string): StyleChoice | null {
  const r = recordedStyle(cwd);
  return r.state === 'ok' ? atlasChoice(r.entry, "the game's style") : null;
}

/**
 * Whether a game is pixel art, for the advice and rules that hold only for pixel art (zoom's pixel-edge sentence,
 * compare's dither and speckle advice, the palette-hex-shared lint): `pixel` true with the pixel-art trait, a copy of
 * the pixel kit (tools/pixel-kit, or any folder `pixel add --dir` wrote with the kit's manifest), or a recorded style
 * drawn on a pixel grid; false with a recorded style of another technique (vector, ink, paint, 3D) and neither of the
 * others; null when nothing says (outside a game, no style recorded, a style the atlas lacks). `why` says what decided
 * it. `technique` and `dither` are the recorded style's atlas technique and dither default (null without one): some
 * styles not drawn on a pixel grid dither all the same (ps1-horror heavily, pixel-diorama lightly).
 */
export type PixelArtGame = { pixel: boolean | null; why: string; technique: string | null; dither: string | null };

/** pixelArtGame for a game's folder and its project.json (as read; null or anything else when there is none). */
export function pixelArtOf(root: string | null, project: unknown): PixelArtGame {
  const style = isRecord(project) ? project.style : null;
  const id = isRecord(style) ? style.id : null;
  let entry: StyleEntry | null = null;
  let unread: string | null = null;
  if (root !== null && typeof id === 'string' && id) {
    try {
      entry = styleById(id);
      if (!entry) unread = `the game's style "${shownId(id)}" is not in the atlas`;
    } catch {
      unread = 'the style atlas cannot be read';
    }
  }
  const technique = entry?.axes.technique ?? null;
  const dither = typeof entry?.defaults.dither === 'string' ? entry.defaults.dither : null;
  const is = (pixel: boolean | null, why: string): PixelArtGame => ({ pixel, why, technique, dither });
  if (root === null) return is(null, 'not in a PixelRiver game');
  const traits = isRecord(project) && Array.isArray(project.traits) ? project.traits : [];
  if (traits.includes('pixel-art')) return is(true, 'the pixel-art trait');
  if (existsSync(path.join(root, ...DEFAULT_PIXEL_DIR.split('/'), 'pixel-kit.mts'))) return is(true, `the pixel kit in ${DEFAULT_PIXEL_DIR}`);
  const kits = pixelKitDirs(root);
  if (kits.length) return is(true, `the pixel kit in ${toPosix(path.relative(root, kits[0]))}`);
  if (entry === null) return is(null, unread ?? 'no style recorded for this game');
  if (technique === PIXEL_TECHNIQUE) return is(true, `${entry.name} (${entry.id}) is drawn on a pixel grid`);
  return is(false, `${entry.name} (${entry.id}) is ${technique ?? 'a style'} art, not drawn on a pixel grid`);
}

/** Whether the game at `cwd` is pixel art (pixelArtOf). Never throws. */
export function pixelArtGame(cwd: string): PixelArtGame {
  const root = nearestProjectRoot(cwd);
  return pixelArtOf(root, root === null ? null : readJson(path.join(root, PROJECT_FILE)));
}

/**
 * The style to hold a picture against: --style (heavy, light, none, or an atlas style id: its dither default), else the
 * game's recorded style. With neither nothing is assumed: `style` is null and `source` says why there is none.
 */
export function chooseStyle(cwd: string, flag: string | undefined): StyleChoice {
  if (flag !== undefined) {
    if (isStyleName(flag)) return { style: flag, source: '--style', id: null, name: null, moody: flag === 'heavy', value: null, technique: null, pixel: true };
    const entry = /^[a-z0-9][a-z0-9-]*$/.test(flag) ? styleById(flag) : null;
    if (!entry) throw new CliError(`--style must be heavy, light, none or an atlas style id (pixelriver styles list names them; got "${flag.slice(0, 40)}")`, 2, { error: { code: 'style-not-found', fix: 'pixelriver styles list --json gives the ids' } });
    const choice = atlasChoice(entry, '--style');
    if (!choice) throw new CliError(`${entry.name} (${entry.id}) names no dither default (none, light or heavy): give --style heavy, light or none`, 2);
    return choice;
  }
  const r = recordedStyle(cwd);
  const own = r.state === 'ok' ? atlasChoice(r.entry, "the game's style") : null;
  if (own) return own;
  const source = r.state === 'no-game' ? 'not in a PixelRiver game'
    : r.state === 'none' ? 'no style recorded for this game'
    : r.state === 'unknown' ? `the game's style "${shownId(r.id)}" is not in the atlas`
    : r.state === 'unreadable' ? 'the style atlas cannot be read'
    : `${r.entry.name} (${r.entry.id}) names no dither default`;
  return { style: null, source, id: null, name: null, moody: false, value: null, technique: null, pixel: false };
}

const pc = (v: number) => `${(v * 100).toFixed(1)}%`;

/** How a picture's dither lines are held: to the Moody Dithered Pixel bands, to the no-dither cap, or not at all (information). */
export type DitherBands = 'moody' | 'cap' | 'info';
/** The most ordered dither a no-dither pixel style holds: the kit's none target. */
export const NONE_CAP = K.DITHER_STYLES.none.target[1];
/**
 * The kit share the pixel styles' own gallery frames hold, by dither default (heavy: all but moody-pixel). Printed
 * beside a share with no band, never a gate; a test measures the gallery against it.
 */
export const SEEN_SHARES: Readonly<Record<'light' | 'heavy', readonly [number, number]>> = Object.freeze({ light: Object.freeze([0, 0.095] as const), heavy: Object.freeze([0, 0.245] as const) });

/**
 * THE one switch for every dither gate: what a style's dither lines are held to, and why, as the style line says it.
 * A band gates only where it was measured: moody-pixel (and heavy given as such) keeps MOODY_TARGETS, a pixel style
 * with no dither holds the cap, and a light style, another heavy style, a style not drawn on a pixel grid and no style
 * at all get information. `lossy` is the picture's words when its compression loses pixels (picture.mts pictureWords):
 * a band or a cap is information then.
 */
export function ditherBands(s: StyleChoice, lossy: string | null = null): { bands: DitherBands; why: string } {
  const by = bandsOfStyle(s);
  if (lossy === null || by.bands === 'info') return by;
  return { bands: 'info', why: `the dither lines are information (${lossy}: compression changes single pixels, so these shares are not the art's); a PNG of the frame is held to ${by.bands === 'moody' ? 'the Moody Dithered Pixel bands' : `the ${pc(NONE_CAP)} cap`}` };
}
function bandsOfStyle(s: StyleChoice): { bands: DitherBands; why: string } {
  if (s.style === null) return { bands: 'info', why: "every dither line is information, with no band. For a style's bands: --style <atlas id> (pixelriver styles list), or record the game's style (pixelriver styles use <id>)" };
  if (!s.pixel) return { bands: 'info', why: `${s.technique ?? 'this style'} is not drawn on a pixel grid, so the dither lines are information (grain, hatching and texture can read as dither); the value lines still gate when a value key applies` };
  if (s.moody) return { bands: 'moody', why: 'the Moody Dithered Pixel bands (MOODY_TARGETS)' };
  if (s.style === 'none') return { bands: 'cap', why: `ordered dither at most ${pc(NONE_CAP)} of the frame (a share that mostly does not repeat is noise, not dither); the other dither lines are information` };
  if (s.style === 'light') return { bands: 'info', why: `the dither lines are information (no measured band: light styles' own frames hold ${pc(SEEN_SHARES.light[0])}-${pc(SEEN_SHARES.light[1])} ordered, most under ${pc(K.DITHER_STYLES.light.target[1])}; a clean light frame may hold none)` };
  return { bands: 'info', why: `the dither lines are information (no measured band: heavy styles' own frames hold ${pc(SEEN_SHARES.heavy[0])}-${pc(SEEN_SHARES.heavy[1])} ordered; the Moody Dithered Pixel bands are moody-pixel's alone)` };
}

/** A decoded picture as the kit's image (its bytes copied into a Uint8ClampedArray of their own). */
function asImage(f: { width: number; height: number; data: Uint8Array }): K.Image {
  return { width: f.width, height: f.height, data: new Uint8ClampedArray(f.data) };
}

/** Nearest-neighbour resample to `rows` rows (aspect kept): each art pixel is the source pixel at its centre. */
export function nearestRows(img: K.Image, rows: number): K.Image {
  const scale = img.height / rows, width = Math.max(1, Math.round(img.width / scale));
  const out = K.createImage(width, rows);
  for (let y = 0; y < rows; y++) {
    const sy = Math.min(img.height - 1, Math.floor((y + 0.5) * scale));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(img.width - 1, Math.floor((x + 0.5) * scale));
      const s = (sy * img.width + sx) * 4;
      out.data.set(img.data.subarray(s, s + 4), (y * width + x) * 4);
    }
  }
  return out;
}

/** A measured share and where it falls in its band: in, below, above, or information only (no band). */
export type Banded = { value: number; band: [number, number] | null; min: number | null; verdict: 'in' | 'below' | 'above' | 'info' };
const banded = (value: number, band: [number, number] | number | null): Banded => {
  if (band === null) return { value, band: null, min: null, verdict: 'info' };
  if (typeof band === 'number') return { value, band: null, min: band, verdict: value < band ? 'below' : 'in' };
  return { value, band, min: null, verdict: value < band[0] ? 'below' : value > band[1] ? 'above' : 'in' };
};
/** A floor and a cap as banded() takes them: both a band, a cap alone [0, cap], a floor alone the least, neither none. */
const bounds = (floor: number | undefined, cap: number | undefined): [number, number] | number | null =>
  cap !== undefined ? [floor ?? 0, cap] : floor !== undefined ? floor : null;

/** One area's shares: px counted, kit (ordered dither), min, rel (texture-tolerant), cov (dithered surface), sp (speckle). */
export type AreaShares = K.DitherIn;

/** The luminance under which a pixel counts as near-black when the value key names no other. */
export const NEAR_BLACK = NEAR_BLACK_BELOW;
/** The luminance (0-255) from which a pixel counts as bright: the lights and highlights a value key is reached with. */
export const BRIGHT_FROM = 200;
/** The fewest rows a picture has to be a whole frame: a value key is for whole frames, never a sprite or a HUD crop. */
export const FRAME_ROWS = 120;
/** The state a value key is for when none is named: the game's main gameplay frames, which the style's key describes. */
export const GAMEPLAY_KEY = 'gameplay';

/**
 * The value key a picture is held to: the state it is for, where it comes from (the style's value key, or an
 * `- Value key (<state>): …` line under the Palette's Key on art/direction.md), its parts, and the atlas style the
 * picture is measured as (`styleId`; null without one): moody-pixel's dark keys keep its own hint words.
 */
export type ValueKey = { state: string; source: string; value: StyleValue; styleId: string | null };

/** The game's art/direction.md at `cwd`: its text (LF) and its path from the game's root; null outside a game or without the page. */
function directionPage(cwd: string): { text: string; page: string } | null {
  const root = nearestProjectRoot(cwd);
  if (root === null) return null;
  let file: string;
  try {
    // project.json, PixelRiver's own file, as read: wikiRootFor tests its paths.wiki itself; that the file holds an object is not checked
    file = path.join(wikiRootFor(root, readJson(path.join(root, PROJECT_FILE)) as Parameters<typeof wikiRootFor>[1]), 'art', 'direction.md');
  } catch {
    return null; // a paths.wiki outside the game: the wiki commands refuse it and say why
  }
  if (!existsSync(file)) return null;
  return { text: readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), page: toPosix(path.relative(root, file)) };
}

/** The value keys art/direction.md names, by state (lower case), in the game at `cwd`; empty outside a game or without the page. */
export function directionValueKeys(cwd: string): Map<string, { text: string; page: string }> {
  const out = new Map<string, { text: string; page: string }>();
  const dir = directionPage(cwd);
  if (dir === null) return out;
  for (const m of dir.text.matchAll(VALUE_KEY_LINE)) out.set(m[1].trim().toLowerCase(), { text: m[2], page: dir.page });
  return out;
}

/**
 * The reserved signals art/direction.md names under its Reserved signals heading (compare.mts readReservedSignals),
 * with the page's path from the game's root and whether the section is there (a section that gives no hex is said so
 * by those that read it); null outside a game or without the page.
 */
export type DirectionAccents = { signals: ReservedSignal[]; page: string; section: boolean };
export function directionAccents(cwd: string): DirectionAccents | null {
  const dir = directionPage(cwd);
  if (dir === null) return null;
  const r = readReservedSignals(dir.text);
  return { signals: r.signals, page: dir.page, section: r.section };
}

/** The line for a Reserved signals section that gives no #rrggbb (nothing to measure), else null. */
export function noSignalsLine(d: DirectionAccents | null): string | null {
  if (d === null || !d.section || d.signals.length) return null;
  return `reserved accents: ${d.page} has a Reserved signals section with no #rrggbb in it, so no accent is measured: write one line per colour, ${RESERVED_SHAPE}`;
}

/** A `- Light budget: …` line of art/direction.md: the game's own light budget (a style's is its default). */
export const LIGHT_BUDGET_LINE = /^[ \t]*[-*][ \t]+Light budget:[ \t]*(.+?)[ \t]*$/im;
/** A game's light budget: at most `warmSources` warm lights in view and warm-lit pixels at most `warm` (0-1) of the frame. */
export type LightBudgetLine = { warmSources: number | null; warm: number | null; text: string; source: string };
/**
 * The light budget art/direction.md names (`- Light budget: at most <n> warm lights in view · warm-lit at most <p>%
 * of the frame`, either part alone), which replaces the style's default; null without one. A line naming neither
 * part, or a share over 100%, is refused.
 */
export function directionLightBudget(cwd: string): LightBudgetLine | null {
  const dir = directionPage(cwd);
  const m = dir === null ? null : LIGHT_BUDGET_LINE.exec(dir.text);
  if (dir === null || m === null) return null;
  const n = /at most (\d+) warm lights?/i.exec(m[1]), p = /warm-lit at most (\d+(?:\.\d+)?)%/i.exec(m[1]);
  const warm = p ? Number(p[1]) / 100 : null;
  if ((!n && !p) || (warm !== null && warm > 1)) {
    throw new CliError(`${dir.page}: "- Light budget: ${m[1].slice(0, 120)}" does not read`, 1, { error: { code: 'light-budget-invalid', fix: 'write it as - Light budget: at most <n> warm lights in view · warm-lit at most <p>% of the frame (either part alone)' } });
  }
  return { warmSources: n ? Number(n[1]) : null, warm, text: m[1], source: `${dir.page}, Light budget` };
}

/**
 * The value key for --key (default: gameplay): `none` checks nothing; a state art/direction.md's Key names
 * (`- Value key (<state>): …`) is held to that line, which for gameplay replaces the style's (a lit scene, or a
 * target the user chose at its own level); gameplay otherwise takes the style's value key. `why` says why there is
 * none. A --key state the page does not name is refused. A line whose parts do not read holds the frame to no key
 * (never to the style's in its place): the picture is still measured, `why` and `warning` name the line's problem.
 */
export function chooseValueKey(cwd: string, style: StyleChoice, flag: string | undefined): { key: ValueKey | null; why: string; warning?: string } {
  if (flag !== undefined && flag.trim().toLowerCase() === 'none') return { key: null, why: '--key none' };
  const state = (flag ?? GAMEPLAY_KEY).trim().toLowerCase();
  const lines = directionValueKeys(cwd);
  const own = lines.get(state);
  if (own) {
    const read = parseValueKey(own.text);
    if (!read.value) {
      const line = `"- Value key (${state}): ${own.text.slice(0, 120)}"`;
      return {
        key: null,
        why: `not read: ${own.page}: ${line} does not read, so no value gate is applied`,
        warning: `${own.page}: ${line} does not read: ${read.problems.join('; ')}. The picture is measured with no value gate until the page's owner fixes the line (pixelriver wiki lint names it, value-key-invalid): - Value key (${state}): <parts>, the parts: ${VALUE_KEY_GRAMMAR}`,
      };
    }
    return { key: { state, source: `${own.page}, Value key (${state})`, value: read.value, styleId: style.id }, why: '' };
  }
  if (state === GAMEPLAY_KEY && style.id !== null && style.value) return { key: { state, source: `${style.id}'s value key, for its gameplay frames`, value: style.value, styleId: style.id }, why: '' };
  if (flag !== undefined && state !== GAMEPLAY_KEY) {
    const named = [...lines.keys()];
    throw new CliError(`--key ${state.slice(0, 40)}: art/direction.md names no "- Value key (${state.slice(0, 40)}): …" line under its Palette's Key${named.length ? ` (it names: ${named.join(', ')})` : ''}`, 2, { error: { code: 'value-key-not-found', fix: 'add the line under ## Palette, ### Key on art/direction.md, or give --key gameplay or --key none' } });
  }
  if (style.id === null) return { key: null, why: `no atlas style given${style.source === '--style' ? ` (--style ${style.style} is a dither band)` : ''}: --style <id> or the game's style checks its value key (moody-pixel names one)` };
  return { key: null, why: `${style.id} names none, and art/direction.md no "- Value key (${state}): …" line` };
}

/** Whether a picture's colour count is the art's, and why not. */
export type ArtSize = { ok: boolean; why: string | null };

/**
 * A frame's value against its value key (`key` null when there is none, `why` saying why): `luminance` the mean
 * luminance (Rec. 601, 0-255) of the whole frame's opaque pixels, `nearBlack` the share of them under `below`
 * (against the key's least share, most share or both), `bright` the share at BRIGHT_FROM or over (information: with
 * the near-black share and the thirds it shows a frame flattened to mid values to meet a mean),
 * `thirds` the mean luminance of the top, middle and bottom third of its rows (each against the key's cap and floor
 * when it names them: [0, cap], [floor, cap] or a floor as its least),
 * `saturation` their mean saturation (HSV, 0-1; information only), `contrast` their RMS contrast (the standard deviation
 * of luminance 0-1, as pixelriver compare reads it) and `lightness` their CIE L* p10, p90 and the spread between
 * (information), `colours` their count, checked only at the art's own size (`why` when not). `applied` is false for a picture with no opaque pixels or fewer than FRAME_ROWS rows (a
 * sprite or a crop: the key is for whole frames), `note` saying which. `ok` is whether every checked part is in the
 * key (null when none applies), `fails` what is not and `hints` what to do about each, in the direction it is off and
 * in words for the key's `level` (dark, mid or bright; null without a key).
 */
export type ValueStats = {
  key: { state: string; source: string; text: string } | null; why: string; level: KeyLevel | null;
  pixels: number; applied: boolean; note: string | null;
  luminance: Banded; nearBlack: Banded & { below: number }; bright: { value: number; from: number };
  thirds: { top: Banded; middle: Banded; bottom: Banded }; saturation: number;
  contrast: number; lightness: { p10: number; p90: number; spread: number };
  colours: { value: number; min: number | null; verdict: 'in' | 'below' | 'info' | 'not-checked'; why: string | null };
  ok: boolean | null; fails: string[]; hints: string[];
  /** Whether the applied key holds the mean alone (no near-black or thirds part): a frame flattened to mid values meets it too (MEAN_ALONE). */
  meanAlone: boolean;
};

/** What `pixel stats` adds under a key that holds the mean alone. */
export const MEAN_ALONE = "the key holds the mean alone, which a frame flattened to mid values meets too: hold the near-black and bright shares and the thirds to the target's (pixel stats on the target), and write them into the key line (near-black (luminance < <n>) at least <p>% of pixels, at most <p>%, <top|middle|bottom> third mean luminance at least or at most <n>)";

/**
 * What to do about a frame that is too bright, too dark or too few colours, in moody-pixel's own words (a night key):
 * used for a moody-pixel game's dark keys. `colours` is used for every key.
 */
export const VALUE_HINTS = Object.freeze({
  bright: "too bright: a generated target: regenerate it once with the style's night and value words first and stronger; a drawn frame: move it into the darker ramp steps; a lit scene, or a target the user chose at its own level: record its band as \"- Value key (<state>): …\" under the Palette's Key on art/direction.md",
  dark: 'too dark: lift the light pools and their reach, and keep lit edges a step up; a generated target: ask for brighter, larger light pools',
  colours: "too few colours: grow the ramps to their full steps (K.suggestRamps on the target, kept on the anchors) and write every step under the Palette's Ramp steps",
  thirds: "the dark in the wrong place: keep the lower frame near-black (sparse brick ghosts and the wisp's dots, no lit floor band) and light the play band only on cap stones, lights and the hero; a generated target: ask for a dark foreground and the light in the middle band",
});

const KEY_TAIL = 'a target the user chose at its own level: change the band on its "- Value key (<state>): …" line on art/direction.md';
/** How a drawn frame never reaches its key: a tint over whole layers meets the mean by flattening the frame. */
const NO_TINT = 'redraw in the ramps, never a tint over a whole layer (it meets the mean by flattening the frame: compare the near-black and bright shares and the thirds with the target\'s)';
/** What to do about a frame that is too bright or too dark for its key, by the key's level: direction words from the key, never night words. */
export const KEY_HINTS: Readonly<Record<KeyLevel, Readonly<{ bright: string; dark: string }>>> = Object.freeze({
  dark: Object.freeze({
    bright: `too bright for a dark key: a generated target: regenerate it once with the key's value words first and stronger (most of the frame in shadow, every light a small pool); a drawn or rendered frame: move the large areas into darker steps with real shadow masses and keep the lights small; ${NO_TINT}; ${KEY_TAIL}`,
    dark: `too dark for this key: lift the lit areas and their reach, and keep lit edges a step up, so the shadows stay dark; ${NO_TINT}; a generated target: ask for brighter, larger light pools`,
  }),
  mid: Object.freeze({
    bright: `too bright for a mid key: a generated target: regenerate it once with the key's value words first and stronger (large areas in the middle values, the brightest kept for small accents and lights); a drawn or rendered frame: give the large areas (sky, ground, walls) real shadow masses a step down and keep highlights small; ${NO_TINT}; ${KEY_TAIL}`,
    dark: `too dark for a mid key: a generated target: regenerate it once with the key's value words first and stronger (large areas in the middle values, shadows open, no black masses); a drawn or rendered frame: light the large areas (sky, ground, walls) a step up with real lights and open the shadows; ${NO_TINT}; ${KEY_TAIL}`,
  }),
  bright: Object.freeze({
    bright: `too bright for this key: the frame is washing out: a generated target: regenerate it once asking for fuller colour in the large areas and white only in small highlights; a drawn or rendered frame: bring the lightest large areas down a step and keep the dark accents; ${NO_TINT}; ${KEY_TAIL}`,
    dark: `too dark for a bright key: a generated target: regenerate it once with the key's value words first and stronger (daylight, large areas light and clear, shadows short and coloured, no black masses); a drawn or rendered frame: lift the large areas (sky, ground, walls), lighten the shadows and raise the ambient light; ${NO_TINT}; ${KEY_TAIL}`,
  }),
});
/** What to do about a third of the rows over its cap, for every key but moody-pixel's dark ones. */
export const KEY_THIRDS_HINT = 'a third of the rows is brighter than its cap: darken the large areas that fill it (not its small lights) and keep the light in the other thirds; a generated target: ask for that part of the frame darker';
/** What to do about a third of the rows under its floor, for every key. */
export const KEY_THIRDS_DARK_HINT = 'a third of the rows is darker than its floor: light the large areas that fill it (a lit sky, a sunlit ground) with real light and keep its shadows as masses, never a tint over the layer; a generated target: ask for that part of the frame lighter';

/** CIE L* (0-100) of an sRGB colour, cached by colour: a frame holds few colours and many pixels. */
function lightnessCache(): (r: number, g: number, b: number) => number {
  const seen = new Map<number, number>();
  return (r, g, b) => {
    const k = (r << 16) | (g << 8) | b;
    let v = seen.get(k);
    if (v === undefined) {
      v = labOf([r, g, b]).L;
      seen.set(k, v);
    }
    return v;
  };
}

/** The p10 and p90 of the opaque pixels' CIE L* (the value at index floor(p x (n - 1)), in 0.1 steps) and the spread between. */
export function lightnessSpread(img: { width: number; height: number; data: Uint8Array | Uint8ClampedArray }): { p10: number; p90: number; spread: number } {
  const lightness = lightnessCache();
  const hist = new Uint32Array(1001);
  let n = 0;
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i + 3] < 128) continue;
    hist[Math.min(1000, Math.max(0, Math.round(lightness(img.data[i], img.data[i + 1], img.data[i + 2]) * 10)))] += 1;
    n += 1;
  }
  if (!n) return { p10: 0, p90: 0, spread: 0 };
  const at = (f: number) => {
    const want = Math.floor(f * (n - 1));
    let seen = 0;
    for (let v = 0; v < hist.length; v++) {
      seen += hist[v];
      if (seen > want) return v / 10;
    }
    return 100;
  };
  const p10 = at(0.1), p90 = at(0.9);
  return { p10, p90, spread: Math.round((p90 - p10) * 10) / 10 };
}

/** The least L* an item stands apart from what is around it: the value plan's (pixelriver-target-art code-art.md §1). */
export const SEPARATION_MIN = 20;

/**
 * An item's separation: `item` and `ring` their mean L* (null without an opaque pixel), `ringArea` the ring's pixels
 * inside the picture (opaque or not), `value` the item's pixels' mean L* distance from the ring's mean, `apart` the
 * share (0-1) of them SEPARATION_MIN or more from it, and the verdict (information: a gameplay object's least).
 */
export type Separation = { item: number | null; ring: number | null; ringPx: number; ringArea: number; value: number | null; apart: number | null; verdict: 'in' | 'below' | 'info' };

/**
 * One --item's separation: each of its rect's opaque pixels against the mean CIE L* of a ring around the rect (a band a
 * quarter of its shorter side wide, at least 2 px, clipped to the image), pixel by pixel, so a dark outline around a
 * light fill reads as far as each of them stands (a mean of the item against the ring's would meet in the middle).
 * `value` is their mean distance, held to SEPARATION_MIN (null when the item or the ring holds no opaque pixel). A box
 * drawn tight around the item reads it best: what the box holds beside the item counts as the item.
 */
export function itemSeparation(img: { width: number; height: number; data: Uint8Array | Uint8ClampedArray }, r: { x: number; y: number; w: number; h: number }): Separation {
  const lightness = lightnessCache();
  const band = Math.max(2, Math.ceil(Math.min(r.w, r.h) / 4));
  const x0 = Math.max(0, r.x - band), y0 = Math.max(0, r.y - band);
  const x1 = Math.min(img.width, r.x + r.w + band), y1 = Math.min(img.height, r.y + r.h + band);
  const inside = (x: number, y: number) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
  const opaqueL = (x: number, y: number) => {
    const p = (y * img.width + x) * 4;
    return img.data[p + 3] < 128 ? null : lightness(img.data[p], img.data[p + 1], img.data[p + 2]);
  };
  let ringArea = 0, ringN = 0, ringSum = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    if (inside(x, y)) continue;
    ringArea += 1;
    const l = opaqueL(x, y);
    if (l === null) continue;
    ringN += 1;
    ringSum += l;
  }
  const ringMean = ringN ? ringSum / ringN : null;
  let inN = 0, inSum = 0, dist = 0, apart = 0;
  for (let y = Math.max(0, r.y); y < Math.min(img.height, r.y + r.h); y++) for (let x = Math.max(0, r.x); x < Math.min(img.width, r.x + r.w); x++) {
    const l = opaqueL(x, y);
    if (l === null) continue;
    inN += 1;
    inSum += l;
    if (ringMean === null) continue;
    const d = Math.abs(l - ringMean);
    dist += d;
    if (d >= SEPARATION_MIN) apart += 1;
  }
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const base = { item: inN ? r1(inSum / inN) : null, ring: ringMean === null ? null : r1(ringMean), ringPx: band, ringArea };
  if (!inN || ringMean === null) return { ...base, value: null, apart: null, verdict: 'info' };
  const value = r1(dist / inN);
  return { ...base, value, apart: apart / inN, verdict: value >= SEPARATION_MIN ? 'in' : 'below' };
}

/** The value of an image (its opaque pixels) against a value key. */
export function valueStats(img: K.Image, choice: { key: ValueKey | null; why: string }, artSize: ArtSize): ValueStats {
  const key = choice.key;
  const v = key?.value ?? null;
  const below = v?.nearBlack?.below ?? NEAR_BLACK;
  let n = 0, lum = 0, dark = 0, light = 0, sat = 0;
  const colours = new Set<number>(), tSum = [0, 0, 0], tN = [0, 0, 0], third = Math.round(img.height / 3);
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i + 3] < 128) continue;
    const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
    const l = 0.299 * r + 0.587 * g + 0.114 * b, mx = Math.max(r, g, b);
    const y = Math.floor(i / 4 / img.width), t = y < third ? 0 : y < 2 * third ? 1 : 2;
    tSum[t] += l;
    tN[t]++;
    n++;
    lum += l;
    if (l < below) dark++;
    if (l >= BRIGHT_FROM) light++;
    sat += mx ? (mx - Math.min(r, g, b)) / mx : 0;
    colours.add((r << 16) | (g << 8) | b);
  }
  const note = !key ? null
    : n === 0 ? 'no opaque pixels: the value is not measured'
    : img.height < FRAME_ROWS ? `a ${img.width}x${img.height} picture is no whole frame (under ${FRAME_ROWS} rows): the value key is for whole frames, so it is not applied`
    : null;
  const kv = note === null ? v : null;
  const luminance = banded(n ? lum / n : 0, kv?.luminance ?? null);
  const nearBlack = { ...banded(n ? dark / n : 0, bounds(kv?.nearBlack?.min, kv?.nearBlack?.max)), below };
  const meanOf = (t: number) => (tN[t] ? tSum[t] / tN[t] : 0);
  const thirdOf = (k: (typeof VALUE_THIRDS)[number], t: number) => banded(meanOf(t), bounds(kv?.thirdsMin?.[k], kv?.thirds?.[k]));
  const thirds = { top: thirdOf('top', 0), middle: thirdOf('middle', 1), bottom: thirdOf('bottom', 2) };
  const min = kv?.colours ?? null;
  const colourVerdict = min === null ? 'info' : !artSize.ok ? 'not-checked' : colours.size < min ? 'below' : 'in';
  const fails: string[] = [];
  const hints: string[] = [];
  if (luminance.band && (luminance.verdict === 'above' || luminance.verdict === 'below')) fails.push(`mean luminance ${luminance.value.toFixed(1)} ${luminance.verdict} ${luminance.band[0]}-${luminance.band[1]}`);
  const nbFloor = nearBlack.min ?? nearBlack.band?.[0] ?? null, nbCap = nearBlack.band?.[1] ?? null;
  if (nearBlack.verdict === 'below' && nbFloor !== null) fails.push(`near-black (luminance < ${below}) ${pc(nearBlack.value)} under ${pc(nbFloor)}`);
  if (nearBlack.verdict === 'above' && nbCap !== null) fails.push(`near-black (luminance < ${below}) ${pc(nearBlack.value)} over ${pc(nbCap)}`);
  for (const k of VALUE_THIRDS) {
    const t = thirds[k];
    const floor = t.min ?? t.band?.[0] ?? null;
    if (t.verdict === 'above' && t.band) fails.push(`${k} third mean luminance ${t.value.toFixed(1)} above ${t.band[1]}`);
    if (t.verdict === 'below' && floor !== null) fails.push(`${k} third mean luminance ${t.value.toFixed(1)} under ${floor}`);
  }
  if (colourVerdict === 'below' && min !== null) fails.push(`${colours.size} colours under ${min}`);
  // which hint fires is the same for every key; its words follow the key's level (moody-pixel's dark keys keep its own)
  const level = key ? keyLevel(key.value) : null;
  if (key !== null && level !== null) {
    const night = key.styleId === MOODY_ID && level === 'dark';
    if (luminance.verdict === 'above' || nearBlack.verdict === 'below') hints.push(night ? VALUE_HINTS.bright : KEY_HINTS[level].bright);
    if (luminance.verdict === 'below' || nearBlack.verdict === 'above') hints.push(night ? VALUE_HINTS.dark : KEY_HINTS[level].dark);
    if (VALUE_THIRDS.some((k) => thirds[k].verdict === 'above')) hints.push(night ? VALUE_HINTS.thirds : KEY_THIRDS_HINT);
    if (VALUE_THIRDS.some((k) => thirds[k].verdict === 'below')) hints.push(KEY_THIRDS_DARK_HINT);
    if (colourVerdict === 'below') hints.push(VALUE_HINTS.colours);
  }
  return {
    key: key ? { state: key.state, source: key.source, text: key.value.text } : null, why: choice.why, level,
    pixels: n, applied: kv !== null, note,
    luminance, nearBlack, bright: { value: n ? light / n : 0, from: BRIGHT_FROM }, thirds, saturation: n ? sat / n : 0,
    contrast: rmsContrast(lumaPlane(img)), lightness: lightnessSpread(img),
    colours: { value: colours.size, min, verdict: colourVerdict, why: colourVerdict === 'not-checked' ? artSize.why : null },
    ok: kv !== null ? fails.length === 0 : null, fails, hints,
    meanAlone: kv !== null && kv.luminance !== undefined && kv.nearBlack === undefined && kv.thirds === undefined && kv.thirdsMin === undefined,
  };
}
/** What `pixel stats` measures. */
export type PixelStats = {
  image: string; size: { width: number; height: number };
  /** The picture file: its format, whether its compression loses pixels, and what decoded it (picture.mts). */
  source: { format: PictureFormat; lossy: boolean; by: 'node' | 'chromium' };
  /**
   * The image measured: `how` it was resampled (none; rows: --height <rows> by nearest neighbour; grid: an exact pixel
   * grid, each cell's centre; loose: --height auto on a loose grid, by nearest neighbour), the grid found (with
   * --height auto, or with no --height when the picture is an exact whole-number upscale of a pixel style's art:
   * upscaleFit), `gridBy` which found it (`flag`: --height auto; `default`: no --height; null: no grid search, or none
   * used), and `skipped` why --height auto searched none (a style not drawn on a pixel grid).
   */
  measured: { width: number; height: number; resampled: boolean; how: 'none' | 'rows' | 'grid' | 'loose'; grid: ArtGrid | null; gridBy: 'flag' | 'default' | null; skipped: string | null };
  /**
   * The style the picture is held against (null: none given and none recorded), where it came from, its atlas id and
   * technique, whether it is Moody Dithered Pixel, and what its dither lines are held to (`bands`, with `bandsWhy` as
   * the style line says it: ditherBands).
   */
  style: K.DitherStyleName | null; styleSource: string; styleId: string | null; technique: string | null; moody: boolean;
  bands: DitherBands; bandsWhy: string;
  /** `repeat`: the share of the kit's ordered pixels whose pattern repeats (compare's dither axis); noise lines up, it does not repeat. */
  frame: { kit: Banded; rel: Banded; cov: number; min: number; repeat: number; speckle: Banded; pixels: number };
  rect: (AreaShares & { x: number; y: number; w: number; h: number }) | null;
  /**
   * --item: each named item's rect (clipped to the measured image) with its kit share against its own band when one
   * was given (else information), its rel, cov and speckle shares and opaque pixels, and `saturated` its pixels of
   * HSV saturation >= 35% and luminance >= 50 (on the picture's own colours: a hero's accents read without a carried light),
   * and `separation` its L* apart from a ring around it (itemSeparation, on the picture's own colours), in the order
   * given. `share` is its width and height as a share (0-1) of the measured frame's: an element's size in
   * the frame, compared by number (w and h are in the measured image's pixels: art pixels once it is on its art grid).
   */
  items: Array<{ name: string; x: number; y: number; w: number; h: number; share: { width: number; height: number }; kit: Banded; rel: number; cov: number; speckle: number; px: number; saturated: number; separation: Separation }>;
  /**
   * The warm light: `warm` the share of the frame's opaque pixels lit warm (R > B + 30, luminance > 45, on the picture's
   * own colours) against a cap: the game's own (a `- Light budget: …` line on art/direction.md), else the style's
   * default for the moody bands (MOODY_TARGETS.lightBudget.warm); information otherwise and on a picture under
   * FRAME_ROWS rows. `px` their count, `source` where the cap comes from (null without one).
   */
  light: { warm: Banded; px: number; source: string | null };
  /**
   * The accents, on the picture's own colours (information): `strong` the share of opaque pixels of strong colour
   * (HSV saturation and value at least compare.mts STRONG's: an accent at full strength), and each reserved signal of
   * art/direction.md (`source`: the page; null without one or without the section) with `share`, its pixels within
   * ACCENT_NEAR (OKLab) of its hex, and `colour` false for a pale hex (HSV saturation under compare.mts SIGNAL_SAT: its
   * share also counts the background near it). `note` says when the section is there and gives no hex. Held beside the
   * target's numbers, a muted or lost accent shows as a number.
   */
  accents: { strong: number; signals: Array<{ hex: string; name: string; share: number; colour: boolean }>; source: string | null; note: string | null };
  /**
   * The edges and where the dither sits: `interiorKit` the interior's kit share against MOODY_TARGETS.interior,
   * `rimToInterior` the rim zone's kit share over the interior's (null when the interior holds none) against its least
   * ratio; the top strip is held to topStrip, the other strips to edgeStrip (the moody bands; information otherwise).
   */
  rim: {
    rim: { kit: Banded; rel: Banded; px: number }; seam: AreaShares; interior: AreaShares; interiorKit: Banded;
    rimToInterior: { value: number | null; min: number | null; verdict: 'in' | 'below' | 'info' };
    corners: Record<string, Banded>; strips: Record<string, Banded>; ok: boolean | null; fails: string[];
  };
  value: ValueStats;
  /**
   * --palette: the measured image snapped to the game's colours before the dither, rim and map (the value stays the
   * picture's own): the palette's size, where it came from, the share of opaque pixels it moved, and the additive light
   * colours a markdown page named that were left out.
   */
  snapped: { colours: number; source: string; moved: number; additiveLeftOut?: number } | null;
  map: string | null;
  warnings: string[];
};

/** How a generated target is measured as the frame is: at the game's rows, snapped to the game's colours. */
export const TARGET_FORM = "pixelriver pixel stats <target> --height <the game's rows> --palette art/direction.md gives the target's numbers as the frame's grid and colours would draw them (the numbers a frame is compared against)";

/** A resample ratio this close to a whole number is one: every art pixel the same number of picture pixels. */
const WHOLE = 0.01;
/** The least upscaleFit at which `pixel stats` with no --height measures a picture on its exact grid: a true upscale. */
export const UPSCALE_EXACT = 0.999;

/**
 * One --item "<name>=<x,y,w,h>[:<lo>-<hi>]": a name (letters, digits, - and _), its rect in the measured image's pixels
 * (as --rect) and, optionally, its band of the kit's ordered share in percent (8-23 is 8% to 23%).
 */
export function parseItem(value: string, img: Size, picture: Size = img): { name: string; rect: { x: number; y: number; w: number; h: number }; band: [number, number] | null } {
  const m = /^([A-Za-z0-9][\w-]{0,39})=([^:]+)(?::(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?))?$/.exec(String(value).trim());
  if (!m) throw new CliError(`--item ${JSON.stringify(String(value).slice(0, 60))} must be <name>=<x,y,w,h>[:<lo>-<hi>] (a band in percent of the kit's ordered share), e.g. --item sky=0,0,320,60:8-23`, 2);
  let rect;
  try {
    rect = parsePixelRect(m[2], img, picture);
  } catch (err) {
    throw new CliError(`--item ${m[1]}: ${err instanceof Error ? err.message.replace(/^--rect /, 'its rect ') : String(err)}`, 2);
  }
  if (m[3] === undefined || m[4] === undefined) return { name: m[1], rect, band: null };
  const lo = Number(m[3]), hi = Number(m[4]);
  if (lo > hi || hi > 100) throw new CliError(`--item ${m[1]}: the band ${m[3]}-${m[4]} must run low to high within 0-100 (percent)`, 2);
  return { name: m[1], rect, band: [lo / 100, hi / 100] };
}

/** A width and a height in pixels. */
type Size = { width: number; height: number };
/** The measured image as a share of the picture: `the 384x216 art grid of the 1536x864 picture (4x smaller)`. */
const measuredWords = (picture: Size, img: Size) => `the ${img.width}x${img.height} ${img.width === picture.width && img.height === picture.height ? 'picture' : `image the ${picture.width}x${picture.height} picture was resampled to (${scaleWords(picture, img)}x smaller)`}`;
/** How many times smaller the measured image's rows are than the picture's: 4, 2.13. */
const scaleWords = (picture: Size, img: Size) => String(Math.round((picture.height / img.height) * 100) / 100);

/**
 * --rect "x,y,w,h" in whole pixels of the measured image, clipped to it; refused when it starts outside it or is empty.
 * `picture` is the picture's own size: when the measured image was resampled from it, the refusal says so.
 */
export function parsePixelRect(value: string, img: Size, picture: Size = img): { x: number; y: number; w: number; h: number } {
  const parts = value.split(',').map((v) => Number(v.trim()));
  if (parts.length !== 4 || !parts.every((v) => Number.isInteger(v) && v >= 0) || parts[2] < 1 || parts[3] < 1) throw new CliError('--rect must be x,y,w,h in whole pixels of the measured image (after --height), e.g. 0,0,64,36', 2);
  const [x, y, w, h] = parts;
  if (x >= img.width || y >= img.height) {
    const resampled = img.width !== picture.width || img.height !== picture.height;
    throw new CliError(`--rect starts at ${x},${y}, outside the ${img.width}x${img.height} measured image${resampled ? `, the ${picture.width}x${picture.height} picture resampled (${scaleWords(picture, img)}x smaller), and a rect is read in its pixels. Divide the picture's coordinates by ${scaleWords(picture, img)}, or measure at the picture's own size with --height ${picture.height}` : ''}`, 2);
  }
  return { x, y, w: Math.min(w, img.width - x), h: Math.min(h, img.height - y) };
}

/** Saturated pixels in a rect: opaque, HSV saturation >= SATURATED.sat and luminance >= SATURATED.lum. */
export const SATURATED = Object.freeze({ sat: 0.35, lum: 50 });
function saturatedIn(img: K.Image, r: { x: number; y: number; w: number; h: number }): number {
  let n = 0;
  for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
    const p = (y * img.width + x) * 4, red = img.data[p], g = img.data[p + 1], b = img.data[p + 2], mx = Math.max(red, g, b);
    if (img.data[p + 3] >= 128 && mx && (mx - Math.min(red, g, b)) / mx >= SATURATED.sat && 0.299 * red + 0.587 * g + 0.114 * b >= SATURATED.lum) n += 1;
  }
  return n;
}
/** The frame's warm-lit pixels (R > B + 30, luminance > 45) against the light budget's cap (moody bands, whole frames). */
function warmLight(img: K.Image, moody: boolean, own: LightBudgetLine | null): PixelStats['light'] {
  let px = 0, opaque = 0;
  for (let p = 0; p < img.data.length; p += 4) {
    if (img.data[p + 3] < 128) continue;
    opaque += 1;
    const r = img.data[p], g = img.data[p + 1], b = img.data[p + 2];
    if (r > b + 30 && 0.299 * r + 0.587 * g + 0.114 * b > 45) px += 1;
  }
  const whole = img.height >= FRAME_ROWS;
  const cap = !whole ? null : own && own.warm !== null ? own.warm : moody ? K.MOODY_TARGETS.lightBudget.warm : null;
  const source = cap === null ? null : own && own.warm !== null ? own.source : "the style's default (MOODY_TARGETS.lightBudget)";
  return { warm: banded(opaque ? px / opaque : 0, cap === null ? null : [0, cap]), px, source };
}

/** The strong-colour share and each reserved signal's share of an image's opaque pixels (PixelStats `accents`). */
function accentsOf(img: K.Image, direction: DirectionAccents | null): PixelStats['accents'] {
  let strong = 0, opaque = 0;
  for (let p = 0; p < img.data.length; p += 4) {
    if (img.data[p + 3] < 128) continue;
    opaque += 1;
    if (isStrong(img.data[p], img.data[p + 1], img.data[p + 2])) strong += 1;
  }
  const signals = direction?.signals ?? [];
  const shares = accentShares(img, signals.map((s) => s.colour));
  return {
    strong: opaque ? strong / opaque : 0,
    signals: signals.map((s, i) => ({ hex: s.hex, name: s.name, share: shares[i], colour: isSignalColour(s.colour) })),
    source: signals.length && direction ? `${direction.page}, Reserved signals` : null,
    note: noSignalsLine(direction),
  };
}

/**
 * Measure a decoded picture (`picture`, read from `file` by picture.mts readPicture): ordered dither on the whole
 * frame (and in --rect), the rim zone, seam, interior, corners and strips, each against the style's band where it has
 * one (ditherBands). A lossy picture (a JPEG, a lossy WebP) gets every dither line and --item band as information and
 * its colour count unchecked: compression changes single pixels; its value lines and warm-light cap still gate. With
 * `map`, the 4x dither map is written there. The kit's own dither style is neither read nor set.
 */
export function pixelStats(file: string, { cwd, picture, height = null, rect = null, items = [], style, map = null, key, palette = null }: { cwd: string; picture: Picture; height?: number | 'auto' | null; rect?: string | null; items?: string[]; style: StyleChoice; map?: string | null; key?: string; palette?: { colours: number[]; source: string; additive?: number } | null }): PixelStats {
  const valueKey = chooseValueKey(cwd, style, key), ownBudget = directionLightBudget(cwd);
  const shown = toPosix(path.relative(cwd, file) || file);
  const src = asImage(picture);
  const lossy = picture.lossy ? pictureWords(picture) : null;
  const { bands, why: bandsWhy } = ditherBands(style, lossy);
  // a style drawn on a pixel grid, or no style at all: its grid is searched and its dither read as ordered dither
  const gridStyle = style.style === null || style.pixel;
  const warnings: string[] = valueKey.warning ? [valueKey.warning] : [];
  let img = src, how: PixelStats['measured']['how'] = 'none', grid: ArtGrid | null = null, skipped: string | null = null;
  let gridBy: PixelStats['measured']['gridBy'] = height === 'auto' && gridStyle ? 'flag' : null;
  if (height === 'auto' && !gridStyle) {
    skipped = `${style.name} (${style.id}) is not drawn on a pixel grid, so no grid is searched and the picture is measured as it is; a low-resolution render target is measured at its rows: --height <rows>`;
  } else if (height === 'auto') {
    if (src.width < 16 || src.height < 16) throw new CliError(`${shown} is ${src.width}x${src.height}: --height auto needs at least 16x16 pixels`, 1);
    grid = artGridOf(measurePicture(src));
    const exact = exactArtPixels(src, grid);
    if (exact) { img = exact; how = 'grid'; }
    else if (grid.kind === 'loose' && grid.height !== src.height) { img = nearestRows(src, grid.height); how = 'loose'; }
    if (grid.kind === 'loose') warnings.push(`--height auto: a loose grid (${grid.why}), resampled to ${img.width}x${img.height}: the patterns of an image model's pixel art are approximate at its art pixels${style.style === null ? '; a picture that is not pixel art has no such grid: name its style (--style <id>), or leave --height out' : ''}`);
    if (grid.kind === 'none') warnings.push(`--height auto: ${grid.why}, so the picture is measured as it is${palette ? '' : `; an image model's picture with no steady grid is measured at the game's own rows with its colours: ${TARGET_FORM}`}`);
  } else if (height === null && gridStyle && src.width >= 16 && src.height >= 16) {
    // no --height on a pixel style (or none named): a whole-number upscale (a 2x capture) is measured on its art grid,
    // since at the picture's own size every art pixel is a block and no ordered pattern reads. Only a true upscale:
    // most edges on a grid is not enough, since detail finer than the grid (1 px dither) would be sampled away
    const found = artGridOf(measurePicture(src));
    const exact = exactArtPixels(src, found);
    const fit = upscaleFit(src, found);
    if (exact && fit >= UPSCALE_EXACT) {
      img = exact;
      how = 'grid';
      grid = found;
      gridBy = 'default';
    } else if (exact) {
      warnings.push(`measured at its own size, ${src.width}x${src.height}: most of its edges sit on a ${found.scale}x grid (${found.why}), but it is not a whole-number upscale (${pc(fit)} of its pixels are their cell's colour, under ${pc(UPSCALE_EXACT)}), so its finer detail, such as 1 px dither, is kept. --height auto measures it on that grid (about ${found.width}x${found.height}), its finer detail sampled away`);
    } else if (found.kind === 'loose' && style.pixel) {
      warnings.push(`measured at its own size, ${src.width}x${src.height}, though it looks like pixel art on a loose grid (${found.why}): at its own size each art pixel is a block of several pixels and its ordered dither reads as none. Measure it at its art grid: --height auto (about ${found.width}x${found.height})${palette ? '' : `, or as the game would draw it: ${TARGET_FORM}`}`);
    }
  } else if (height !== null) {
    if (height > src.height) throw new CliError(`--height ${height} is more than the picture's ${src.height} rows: --height resamples a large picture down to its art pixels`, 2);
    if (height !== src.height) {
      img = nearestRows(src, height);
      how = 'rows';
      const ratio = src.height / height;
      if (Math.abs(ratio - Math.round(ratio)) > WHOLE) {
        warnings.push(palette
          ? `--height ${height} samples ${src.height} rows by ${ratio.toFixed(2)}x (one picture pixel per frame pixel, at its centre) and --palette snaps it: the picture as the game's grid and colours would draw it, not its own art pixels (a target drawn on a finer grid than the game's reads as density here, not dot size)`
          : !gridStyle ? `--height ${height} resamples ${src.height} rows by ${ratio.toFixed(2)}x, not a whole number: a nearest-neighbour resample at that ratio breaks ordered patterns, so the dither shares are not the art's. Give the render target's own rows (a whole-number ratio), or leave --height out for a picture at its own size`
          : `--height ${height} resamples ${src.height} rows by ${ratio.toFixed(2)}x, not a whole number: a nearest-neighbour resample at that ratio breaks ordered patterns, so the dither shares are not the art's. Use --height auto (the picture's own grid), or leave --height out for a picture at its own size; a generated target with no steady grid: ${TARGET_FORM}`);
      }
    }
  }
  // a rect is read in the measured image's pixels: once it is resampled they are no longer the picture's
  if ((rect !== null || items.length) && (img.width !== src.width || img.height !== src.height)) warnings.push(`--rect and --item are read in the measured image's pixels: ${measuredWords(src, img)}. Divide the picture's coordinates by ${scaleWords(src, img)}, or measure at the picture's own size with --height ${src.height} (an item's share of the frame is the same)`);
  // the value is the picture's own colours; the dither is read on the palette's (a generated picture's colours sit on none)
  const valueImg = img;
  let snapped: PixelStats['snapped'] = null;
  if (palette) {
    const s = snapToPalette(img, palette.colours);
    img = s.image;
    let opaque = 0;
    for (let i = 3; i < img.data.length; i += 4) if (img.data[i] >= 128) opaque += 1;
    snapped = { colours: palette.colours.length, source: palette.source, moved: opaque ? s.moved / opaque : 0, ...(palette.additive ? { additiveLeftOut: palette.additive } : {}) };
  }
  const area = rect !== null ? parsePixelRect(rect, img, src) : null;
  const named = items.map((v) => parseItem(v, img, src));
  const seenNames = new Set<string>();
  for (const it of named) {
    if (seenNames.has(it.name)) throw new CliError(`--item ${it.name} is named twice: give each item its own name`, 2);
    seenNames.add(it.name);
  }
  const st = K.ditherStats(img);
  const rs = K.rimStats(img, { stats: st });
  // MOODY_TARGETS for heavy given as such and moody-pixel alone; every other style's edges are information
  const T = K.MOODY_TARGETS, moodyBands = bands === 'moody';
  // the kit's ordered pixels whose pattern repeats (compare's dither axis): chance alignments in noise do not
  const L = new Float32Array(img.width * img.height);
  for (let p = 0, i = 0; p < L.length; p++, i += 4) L[p] = img.data[i + 3] < 128 ? -1 : (0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2]) / 255;
  const repeating = repeatingOrdered(st.orderedMap, L, img.width, img.height);
  let repeatCount = 0;
  for (let p = 0; p < L.length; p++) if (st.opaqueMap[p]) repeatCount += repeating[p];
  const repeat = st.pixels ? repeatCount / st.pixels : 0;
  if (gridStyle && st.share >= 0.02 && repeat < st.share / 2) warnings.push(`most of the kit's ordered pixels do not repeat (${pc(repeat)} of ${pc(st.share)}): per-pixel noise, grain or texture lining up by chance, not ordered dither. Look at the --map before trusting the kit share${palette ? '' : `; for a generated picture, ${TARGET_FORM}`}`);
  // the frame's share: the moody band, the no-dither cap (a share that mostly does not repeat is noise: information), or information
  const kit: Banded = moodyBands ? banded(st.share, T.frame.kit)
    : bands === 'cap' ? { value: st.share, band: [0, NONE_CAP], min: null, verdict: st.share <= NONE_CAP ? 'in' : repeat < st.share / 2 ? 'info' : 'above' }
    : banded(st.share, null);
  const corners: Record<string, Banded> = {}, strips: Record<string, Banded> = {};
  for (const [k, e] of Object.entries(rs.edges)) {
    if (k.startsWith('corner')) corners[k] = banded(e.kit, moodyBands ? T.corner.kit : null);
    else strips[k] = banded(e.kit, moodyBands ? (k === 'top' ? T.topStrip.kit : T.edgeStrip.kit) : null);
  }
  let mapOut: string | null = null;
  if (map !== null) {
    mkdirSync(path.dirname(map), { recursive: true });
    const m = K.ditherMap(st, 4, img);
    const png = encodePng({ width: m.width, height: m.height, data: new Uint8Array(m.data.buffer, m.data.byteOffset, m.data.length) });
    writeFileSync(map, new Uint8Array(png.buffer, png.byteOffset, png.length));
    mapOut = toPosix(path.relative(cwd, map) || map);
  }
  return {
    image: shown,
    size: { width: src.width, height: src.height },
    source: { format: picture.format, lossy: picture.lossy, by: picture.by },
    measured: { width: img.width, height: img.height, resampled: img !== src, how, grid, gridBy: grid === null ? null : gridBy, skipped },
    style: style.style,
    styleSource: style.source,
    styleId: style.id,
    technique: style.technique,
    moody: style.moody,
    bands,
    bandsWhy,
    frame: {
      kit,
      rel: banded(st.relaxedShare, moodyBands ? T.frame.rel : null),
      cov: st.covShare,
      min: st.minShare,
      repeat,
      speckle: banded(st.speckleShare, null),
      pixels: st.pixels,
    },
    rect: area ? { ...area, ...K.ditherIn(st, area) } : null,
    items: named.map((it) => {
      const d = K.ditherIn(st, it.rect);
      return { name: it.name, ...it.rect, share: { width: it.rect.w / img.width, height: it.rect.h / img.height }, kit: banded(d.kit, lossy === null ? it.band : null), rel: d.rel, cov: d.cov, speckle: d.sp, px: d.px, saturated: saturatedIn(valueImg, it.rect), separation: itemSeparation(valueImg, it.rect) };
    }),
    light: warmLight(valueImg, style.moody, ownBudget),
    accents: accentsOf(valueImg, directionAccents(cwd)),
    rim: {
      rim: { kit: banded(rs.rim.kit, moodyBands ? T.rim.kit : null), rel: banded(rs.rim.rel, moodyBands ? T.rim.rel : null), px: rs.rim.px },
      seam: rs.seam,
      interior: rs.interior,
      interiorKit: banded(rs.interior.kit, moodyBands ? T.interior.kit : null),
      rimToInterior: {
        value: rs.rimToInterior,
        min: moodyBands ? T.rimToInterior : null,
        verdict: !moodyBands ? 'info' : rs.rimToInterior !== null && rs.rimToInterior < T.rimToInterior ? 'below' : 'in',
      },
      corners,
      strips,
      ok: moodyBands ? rs.ok : null,
      fails: moodyBands ? rs.fails : [],
    },
    value: valueStats(valueImg, valueKey, lossy === null ? artSizeOf(src, valueImg, how, grid, gridStyle) : { ok: false, why: "a lossy JPEG or WebP: the count is the compression's, not the art's" }),
    snapped,
    map: mapOut,
    warnings,
  };
}

/** A picture taller than this, measured as it is (no --height), is rarely at its art size. */
const ART_ROWS_MAX = 720;

/**
 * Whether the measured image's colour count is the art's: at its own size (as it is, a native grid, or an exact
 * grid's cells), or resampled by a whole-number --height ratio; never a loose grid or another ratio, nor a large
 * picture measured as it is. `gridStyle` false (a style not drawn on a pixel grid): a picture measured as it is, with no
 * grid searched, is at its own size whatever its rows (a vector or 3D capture).
 */
export function artSizeOf(src: { height: number }, img: { height: number }, how: PixelStats['measured']['how'], grid: ArtGrid | null, gridStyle: boolean): ArtSize {
  if (!gridStyle && how === 'none' && grid === null) return { ok: true, why: null };
  const generated = { ok: false, why: "a generated picture: the count is the art's only at its own size" };
  if (how === 'grid') return { ok: true, why: null };
  if (how === 'loose') return generated;
  const ratio = src.height / img.height;
  if (how === 'rows') return Math.abs(ratio - Math.round(ratio)) <= WHOLE ? { ok: true, why: null } : { ok: false, why: 'a resample by a ratio that is not a whole number: the count is not the art\'s' };
  if (grid !== null) return grid.kind === 'native' ? { ok: true, why: null } : generated;
  return src.height > ART_ROWS_MAX ? { ok: false, why: `a picture over ${ART_ROWS_MAX} rows is rarely at its art size: give --height auto` } : { ok: true, why: null };
}

/** The value lines: the whole frame's measures against the key, then the verdict and what to do about each part. */
function valueLines(v: ValueStats): string[] {
  const lum = v.luminance.band ? `${v.luminance.value.toFixed(1)} (${v.luminance.verdict} band ${v.luminance.band[0]}-${v.luminance.band[1]})` : v.luminance.value.toFixed(1);
  const c = v.colours;
  const colours = c.verdict === 'not-checked' ? `${c.value}, not checked (${c.why})`
    : c.min === null ? String(c.value) : `${c.value} (${c.verdict === 'below' ? `under ${c.min}` : `at least ${c.min}: ok`})`;
  // a cap alone reads "at most", a floor alone "at least", both a band
  const nb = v.nearBlack;
  const nearBlack = nb.band && nb.band[0] === 0 ? `${pc(nb.value)} (${nb.verdict === 'above' ? `over ${pc(nb.band[1])}` : `at most ${pc(nb.band[1])}: ok`})` : line(nb);
  const head = `value (whole frame): mean luminance ${lum}, near-black (luminance < ${nb.below}) ${nearBlack}, bright (luminance >= ${v.bright.from}) ${pc(v.bright.value)} (information), mean saturation ${pc(v.saturation)} (information), colours ${colours}`;
  const third = (k: (typeof VALUE_THIRDS)[number]) => {
    const t = v.thirds[k];
    const where = t.band && t.band[0] === 0 ? ` (${t.verdict === 'above' ? 'above' : 'at most'} ${t.band[1]})`
      : t.band ? ` (${t.verdict === 'in' ? 'in' : t.verdict} ${t.band[0]}-${t.band[1]})`
      : t.min !== null ? ` (${t.verdict === 'below' ? 'under' : 'at least'} ${t.min})` : '';
    return `${k} ${t.value.toFixed(1)}${where}`;
  };
  const rows = `value by thirds of the rows (mean luminance): ${VALUE_THIRDS.map(third).join(', ')}`;
  const spread = `value spread (whole frame, information): RMS contrast ${v.contrast.toFixed(3)} (luminance 0-1, as pixelriver compare reads it), L* p10 ${v.lightness.p10.toFixed(1)}, p90 ${v.lightness.p90.toFixed(1)}, spread ${v.lightness.spread.toFixed(1)}`;
  if (!v.key) return [head, rows, spread, `value key: none (${v.why})`, ...(v.why === '--key none' ? [] : [`  a game's own key: "- Value key (<state>): <parts>" under the Palette's Key on art/direction.md, the parts: ${VALUE_KEY_GRAMMAR}`])];
  const name = `value key ${v.key.state} (${v.key.source}: ${v.key.text})`;
  if (v.note) return [head, rows, spread, `${name}: ${v.note}`];
  const alone = v.meanAlone ? [`  ${MEAN_ALONE}`] : [];
  return v.ok ? [head, rows, spread, `${name}: in key`, ...alone] : [head, rows, spread, `${name}: out of key: ${v.fails.join('; ')}`, ...v.hints.map((h) => `  ${h}`), ...alone];
}
/** An item's separation: `separation 23.4 L* from its 3 px ring (its pixels against the ring's mean 37.8; 80.0% of them 20 or more; at least 20)`. */
function separationWords(s: Separation): string {
  if (s.value === null || s.apart === null || s.ring === null) return `separation not measured (${s.item === null ? 'no opaque pixel in the item' : s.ringArea === 0 ? 'no ring inside the picture' : `no opaque pixel in its ${s.ringPx} px ring`})`;
  return `separation ${s.value.toFixed(1)} L* from its ${s.ringPx} px ring (its pixels against the ring's mean ${s.ring.toFixed(1)}; ${pc(s.apart)} of them ${SEPARATION_MIN} or more; ${s.verdict === 'in' ? `at least ${SEPARATION_MIN}` : `under ${SEPARATION_MIN}, the least for a gameplay object`})`;
}
/** A small share to two decimals: an accent of 0.9% and one of 0.04% read apart. */
const pc2 = (v: number) => `${(v * 100).toFixed(2)}%`;
/** The strong-colour line and, with reserved signals on art/direction.md, the line of each one's share (information). */
export function accentLines(a: PixelStats['accents']): string[] {
  const strong = `strong colour (HSV saturation >= ${Math.round(STRONG.sat * 100)}%, value >= ${Math.round(STRONG.val * 100)}%): ${pc2(a.strong)} of the frame (information: a reserved accent at full strength; hold it to the target's, pixelriver pixel stats <target> or pixelriver compare: a wash, fog or post pass over an accent drops it while saturation and palette still match)`;
  if (!a.source) return a.note ? [strong, a.note] : [strong];
  const pale = a.signals.some((s) => !s.colour) ? `; ${PALE_NOTE}` : '';
  return [strong, `reserved accents (${a.source}; pixels within OKLab ${ACCENT_NEAR} of each hex): ${a.signals.map((s) => `${s.hex}${s.name ? ` ${s.name}` : ''} ${pc2(s.share)}${s.colour ? '' : ' (pale)'}`).join(', ')} (information${pale})`];
}

/** A share with where it falls: `12.7% (in band 9.0%-17.0%)`, `13.2% (under 20.0%)`, `20.3% (at least 12.0%: ok)`. */
const line = (b: Banded) => {
  if (b.band) return `${pc(b.value)} (${b.verdict === 'in' ? 'in' : b.verdict} band ${pc(b.band[0])}-${pc(b.band[1])})`;
  if (b.min !== null) return `${pc(b.value)} (${b.verdict === 'below' ? `under ${pc(b.min)}` : `at least ${pc(b.min)}: ok`})`;
  return pc(b.value);
};

/** The frame's share against the no-dither cap: ok, over it, or over it with a share that mostly does not repeat (noise: information). */
const capLine = (b: Banded, repeat: number) => {
  if (!b.band) return line(b);
  const cap = pc(b.band[1]);
  if (b.verdict === 'in') return `${pc(b.value)} (at most ${cap}: ok)`;
  return b.verdict === 'info' ? `${pc(b.value)} (over ${cap}, but only ${pc(repeat)} repeats: noise or texture, not ordered dither: information)` : `${pc(b.value)} (over ${cap})`;
};

/** The rim : interior ratio with where it falls: `5.8 (at least 3: ok)`, `1.9 (under 3)`, or that the interior holds none. */
const ratioLine = (r: PixelStats['rim']['rimToInterior']) => {
  if (r.value === null) return 'none (no kit dither in the interior)';
  if (r.min === null) return r.value.toFixed(1);
  return `${r.value.toFixed(1)} (${r.verdict === 'below' ? `under ${r.min}` : `at least ${r.min}: ok`})`;
};

/** How the measured image was made, for the first line. */
const HOW_WORDS: Record<PixelStats['measured']['how'], string> = {
  none: '', rows: 'nearest neighbour', grid: 'one sample per cell of its pixel grid', loose: 'nearest neighbour to its loose grid',
};

export function formatPixelStats(r: PixelStats): string {
  const speckleInfo = K.MOODY_TARGETS.speckleInfo.frame;
  const grid = r.measured.grid;
  const lines = [
    `${r.image}: ${r.size.width}x${r.size.height}${r.measured.resampled ? `, measured at ${r.measured.width}x${r.measured.height} (${HOW_WORDS[r.measured.how]}${grid && grid.kind !== 'loose' ? `: ${grid.why}` : ''}${r.measured.gridBy === 'default' ? `; found with no --height: an exact whole-number upscale of a pixel style's art; --height ${r.size.height} measures it at its own size` : ''})` : r.measured.skipped !== null ? ` (--height auto: ${r.measured.skipped})` : grid ? ` (--height auto: ${grid.why}; measured as it is)` : ''}`,
    ...(r.source.format === 'png' ? [] : [`picture: ${pictureWords(r.source)}, decoded by Chromium${r.source.lossy ? ': its dither, edge and speckle shares and its colour count carry the compression (information only); the value and warm-light lines read true. Measure the PNG the frame was saved as when there is one' : ''}`]),
    ...(r.snapped ? [`snapped to ${r.snapped.colours} colours from ${r.snapped.source}${r.snapped.additiveLeftOut ? ` (${r.snapped.additiveLeftOut} additive light colours left out)` : ''}: ${pc(r.snapped.moved)} of the pixels moved; the dither, edges and map below are read on the snapped picture, the value on its own colours`] : []),
    `${r.style === null ? 'style: none' : `style ${r.style}`} (${r.styleSource}): ${r.bandsWhy}`,
    `frame: kit ${r.bands === 'cap' ? capLine(r.frame.kit, r.frame.repeat) : line(r.frame.kit)}, rel ${line(r.frame.rel)}, cov ${pc(r.frame.cov)}, min ${pc(r.frame.min)}, repeating ${pc(r.frame.repeat)}`,
    `speckle ${pc(r.frame.speckle.value)} (information, never a gate${r.bands === 'moody' ? `: this style usually shows ${pc(speckleInfo[0])}-${pc(speckleInfo[1])}` : ''})`,
  ];
  if (r.rect) lines.push(`rect ${r.rect.x},${r.rect.y},${r.rect.w},${r.rect.h}: kit ${pc(r.rect.kit)}, rel ${pc(r.rect.rel)}, cov ${pc(r.rect.cov)}, speckle ${pc(r.rect.sp)} (${r.rect.px} px)`);
  for (const it of r.items) lines.push(`item ${it.name} ${it.x},${it.y},${it.w},${it.h}: ${it.w}x${it.h} px of the ${r.measured.width}x${r.measured.height} ${r.measured.how === 'none' ? 'picture' : r.measured.how === 'rows' ? 'resampled frame' : 'art grid'}, ${pc(it.share.height)} of its height and ${pc(it.share.width)} of its width; kit ${line(it.kit)}, rel ${pc(it.rel)}, cov ${pc(it.cov)}, speckle ${pc(it.speckle)} (${it.px} px), saturated ${it.saturated} px; ${separationWords(it.separation)}`);
  lines.push(
    `rim zone: kit ${line(r.rim.rim.kit)}, rel ${line(r.rim.rim.rel)}; seam kit ${pc(r.rim.seam.kit)}`,
    `interior (inside the rim zone): kit ${line(r.rim.interiorKit)}; rim : interior ${ratioLine(r.rim.rimToInterior)}`,
    `corners: ${Object.entries(r.rim.corners).map(([k, b]) => `${k.replace('corner', '')} ${line(b)}`).join(', ')}`,
    `strips: ${Object.entries(r.rim.strips).map(([k, b]) => `${k} ${line(b)}`).join(', ')}`,
  );
  if (r.rim.ok !== null) lines.push(r.rim.ok ? 'edges and placement: on target' : `edges or placement off: ${r.rim.fails.join('; ')} (an edge short: keep edge content at ramp step >= 2 and dithered, edgeLift, the recipe's edge pass; the interior over its band or the ratio short: thin the mid sky, the fog bands and the core, the heavy dither belongs to the top and side edges)`);
  const w = r.light.warm, cap = w.band ? w.band[1] : null;
  // a warm-lit cap suits a dark key: on a brighter frame the count takes in warm surfaces
  const lum = r.value.luminance.value;
  const daylit = cap !== null && w.verdict === 'above' && lum >= KEY_DARK_BELOW ? ` On a frame this bright (mean luminance ${lum.toFixed(1)}) the count takes in warm surfaces, not only lights: a warm-lit cap suits a dark key` : '';
  lines.push(`warm light: ${r.light.px} px lit warm (R > B + 30, luminance > 45), ${pc(w.value)} of the frame${cap === null ? ' (information: no light budget applies; on a daylit or warm frame this counts warm surfaces, not only lights)' : w.verdict === 'above' ? ` (over ${pc(cap)}: fewer warm lights in view, thinner fields; the light budget wins over every per-light dot target)` : ` (at most ${pc(cap)}: ok)`}${daylit}${r.light.source ? `; the cap: ${r.light.source}` : ''}`);
  lines.push(...valueLines(r.value));
  lines.push(...accentLines(r.accents));
  if (r.map) lines.push(`dither map (4x): ${r.map} (green: ordered dither, teal: texture-tolerant pattern, red: speckle, purple: empty)`);
  lines.push(...r.warnings.map((w) => `warning: ${w}`));
  return lines.join('\n');
}

// ------------------------------------------------------------------------------------------------ pixel sample

/** The largest --radius `pixel sample` takes: a window of 101x101 pixels. */
export const SAMPLE_RADIUS_MAX = 50;
/** A window whose channels spread more than this (standard deviation, 0-255) crosses an edge or a texture. */
export const SAMPLE_MIXED = 24;
/** A window to read: its name, where it is (clipped to the picture), whether a point (--at) or a rect gave it. */
export type SampleWindow = { name: string; x: number; y: number; w: number; h: number; by: 'at' | 'rect'; clipped: boolean };
/**
 * One sampled window: `hex` the mean of its opaque pixels as #rrggbb (null when it has none), `spread` the largest
 * standard deviation of the three channels (0-255: a high one means the window mixes colours), `px` the pixels averaged.
 */
export type Sample = SampleWindow & { hex: string | null; spread: number; px: number };

const SAMPLE_NAME_RE = /^([A-Za-z0-9][\w-]{0,39})=(.*)$/;

/** "[name=]rest": the name given (else null) and the rest. */
function sampleName(value: string): { name: string | null; rest: string } {
  const m = SAMPLE_NAME_RE.exec(value.trim());
  return m ? { name: m[1], rest: m[2] } : { name: null, rest: value.trim() };
}

/** Whole non-negative numbers separated by commas, exactly `count` of them; null otherwise. */
function wholes(text: string, count: number): number[] | null {
  const parts = text.split(',').map((v) => v.trim());
  if (parts.length !== count || !parts.every((v) => /^\d+$/.test(v))) return null;
  return parts.map(Number);
}

/**
 * The windows `pixel sample` reads: each --at "[name=]x,y" a square of 2 * radius + 1 pixels centred on the point, each
 * --rect "[name=]x,y,w,h" that rect, both clipped to the picture. A malformed value, a point or rect that starts
 * outside the picture and a name given twice are refused (exit 2).
 */
export function sampleWindows(size: { width: number; height: number }, { at = [], rect = [], radius = 1 }: { at?: readonly string[]; rect?: readonly string[]; radius?: number }): SampleWindow[] {
  const out: SampleWindow[] = [];
  const outside = (what: string, x: number, y: number) => new CliError(`${what} starts at ${x},${y}, outside the ${size.width}x${size.height} picture (x 0-${size.width - 1}, y 0-${size.height - 1})`, 2);
  for (const v of at) {
    const { name, rest } = sampleName(v);
    const xy = wholes(rest, 2);
    if (!xy) throw new CliError(`--at ${JSON.stringify(v.slice(0, 60))} must be [<name>=]x,y in whole pixels of the picture, e.g. --at umbrella=412,230`, 2);
    const [x, y] = xy;
    if (x >= size.width || y >= size.height) throw outside(`--at ${name ?? rest}`, x, y);
    const x0 = Math.max(0, x - radius), y0 = Math.max(0, y - radius);
    const x1 = Math.min(size.width, x + radius + 1), y1 = Math.min(size.height, y + radius + 1);
    out.push({ name: name ?? `${x},${y}`, x: x0, y: y0, w: x1 - x0, h: y1 - y0, by: 'at', clipped: x1 - x0 < 2 * radius + 1 || y1 - y0 < 2 * radius + 1 });
  }
  for (const v of rect) {
    const { name, rest } = sampleName(v);
    const r = wholes(rest, 4);
    if (!r || r[2] < 1 || r[3] < 1) throw new CliError(`--rect ${JSON.stringify(v.slice(0, 60))} must be [<name>=]x,y,w,h in whole pixels of the picture (w and h at least 1), e.g. --rect water=0,400,320,80`, 2);
    const [x, y, w, h] = r;
    if (x >= size.width || y >= size.height) throw outside(`--rect ${name ?? rest}`, x, y);
    out.push({ name: name ?? `${x},${y},${w},${h}`, x, y, w: Math.min(w, size.width - x), h: Math.min(h, size.height - y), by: 'rect', clipped: x + w > size.width || y + h > size.height });
  }
  const seen = new Set<string>();
  for (const s of out) {
    if (seen.has(s.name)) throw new CliError(`${s.name.slice(0, 60)} is sampled twice: give each point or rect its own name`, 2);
    seen.add(s.name);
  }
  return out;
}

/** The mean colour of each window's opaque pixels (alpha >= 128) and how far they spread, read from the picture as it is. */
export function samplePicture(img: { width: number; height: number; data: Uint8Array | Uint8ClampedArray }, windows: readonly SampleWindow[]): Sample[] {
  return windows.map((w) => {
    const sum = [0, 0, 0], sq = [0, 0, 0];
    let n = 0;
    for (let y = w.y; y < w.y + w.h; y++) {
      for (let x = w.x; x < w.x + w.w; x++) {
        const p = (y * img.width + x) * 4;
        if (img.data[p + 3] < 128) continue;
        n += 1;
        for (let c = 0; c < 3; c++) {
          sum[c] += img.data[p + c];
          sq[c] += img.data[p + c] ** 2;
        }
      }
    }
    if (!n) return { ...w, hex: null, spread: 0, px: 0 };
    const mean = sum.map((s) => s / n);
    const spread = Math.max(...mean.map((m, c) => Math.sqrt(Math.max(0, sq[c] / n - m * m))));
    return { ...w, hex: `#${mean.map((m) => Math.round(m).toString(16).padStart(2, '0')).join('')}`, spread: Math.round(spread * 10) / 10, px: n };
  });
}

/** `pixel sample`'s lines: one per window, then the hexes in order, ready for the palette table. */
export function formatSamples(image: string, size: { width: number; height: number }, samples: readonly Sample[]): string {
  const width = Math.max(0, ...samples.map((s) => s.name.length));
  const lines = [`${image}: ${size.width}x${size.height}, the mean colour of each window's opaque pixels (the picture as it is: no resample, no palette)`];
  for (const s of samples) {
    const where = `${s.x},${s.y} ${s.w}x${s.h}${s.clipped ? ', clipped to the picture' : ''}`;
    if (s.hex === null) {
      lines.push(`  ${s.name.padEnd(width)}  none: the window ${where} holds no opaque pixel`);
      continue;
    }
    const mixed = s.spread > SAMPLE_MIXED ? ' (mixed: the window crosses an edge or a texture; a smaller --radius or a point inside one colour)' : '';
    lines.push(`  ${s.name.padEnd(width)}  ${s.hex}  spread ${s.spread}${mixed}  (${where}, ${s.px} px)`);
  }
  const hexes = samples.flatMap((s) => (s.hex === null ? [] : [s.hex]));
  if (hexes.length) lines.push(`hexes: ${hexes.join(' ')}`);
  return lines.join('\n');
}
