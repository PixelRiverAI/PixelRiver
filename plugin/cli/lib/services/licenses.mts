// `pixelriver services licenses`: what every generated or downloaded asset of the game owes its provider, and the gate that
// stops a game shipping an asset its plan does not clear for commercial use. The facts come from the provenance
// records (`pixelriver/provenance/`, committed, so the answer is the same on any clone): each records the license entry in
// force when the asset was made. A record without one falls back to the provider card, applying the plan on the
// record (or the credential's plan) and, when the plan is unknown, the MOST RESTRICTIVE entry on the card.
//
// "Shipped" is by location: under `public/`, `dist/` or `src/assets/`. A shipped asset that is not cleared for
// commercial use (`commercial === false`) blocks a commercial project (`project.json commercial`, default true).
// `conditional` is listed with its obligations and is not a blocker. The credit lines go to CREDITS.md, in a managed
// block between two comment markers; the rest of the file is the user's and is never touched.
import { lstatSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { BRAND_EXT_RE, officialBrandFile } from '../credit.mts';
import { errorCode, isRecord } from '../guards.mts';
import { CliError } from '../output.mts';
import { isInsideRel, toPosix } from '../paths.mts';
import { findCapability } from './cards.mts';
import type { loadCards } from './cards.mts';
import { renameWithRetry } from './fsutil.mts';
import { projectPaths } from './home.mts';
import { licenseFor } from './http.mts';
import { SHIPPED_DIRS, isScratchAsset, isUnderDirs, readAllAssetMeta } from './provenance.mts';

export const CREDITS_START = '<!-- pixelriver:credits:start -->';
export const CREDITS_END = '<!-- pixelriver:credits:end -->';
const CREDITS_NOTE = '<!-- Managed by `pixelriver services licenses --write`: edit outside this block. -->';
const NO_CREDITS_LINE = '_No attribution is required by the assets used so far._';
const MAX_LINE = 300;

const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : null);

function cliErr(message: string, code: string, fix?: string) {
  return new CliError(message, 1, { error: { code, ...(fix ? { fix } : {}) } });
}

/** One line of plain text: control, format and separator characters become spaces, whitespace collapsed, clipped. */
function oneLineText(value: unknown, max = MAX_LINE) {
  const text = String(value ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * True when a project-relative asset path is under `public/`, `dist/` or `src/assets/` (case-insensitive, forward
 * or back slashes, an optional leading `./`).
 */
export function isShippedAsset(asset: string) {
  return isUnderDirs(asset, SHIPPED_DIRS);
}

/**
 * A file of an npm package (`node_modules/…`): a record of one stands for what the bundler copies of it into the build
 * (a font's files under dist/assets/ with a content hash), so it ships with the game.
 */
export function isPackageAsset(asset: string) {
  return isUnderDirs(asset, ['node_modules']);
}

/** The asset path as the project sees it: relative to the root when it is inside it, forward slashes. */
function relativeAsset(root: string, asset: unknown) {
  const posix = toPosix(String(asset));
  if (path.isAbsolute(posix) || /^[A-Za-z]:\//.test(posix)) {
    const rel = path.relative(root, posix);
    return isInsideRel(rel) ? toPosix(rel) : posix;
  }
  return posix.replace(/^\.\//, '');
}

/** Whether the asset's file is there (only a path inside the project is looked at). */
function assetExists(root: string, asset: string) {
  if (path.isAbsolute(asset) || /^[A-Za-z]:\//.test(asset) || asset.split('/').includes('..')) return false;
  return existsSync(path.join(root, ...asset.split('/')));
}

const COMMERCIAL_VALUES: ReadonlySet<unknown> = new Set([true, false, 'conditional']);

/** The card's license entry for the asset's capability under `plan`, as a licenseOf answer; null when the card has none. */
function cardLicense(meta: Record<string, unknown>, plan: string | null, cards: Parameters<typeof findCapability>[0]) {
  const found = typeof meta.capability === 'string' ? findCapability(cards, meta.capability) : null;
  const lic = found ? licenseFor(found.capability, plan) : null;
  if (!lic || !COMMERCIAL_VALUES.has(lic.commercial)) return null;
  return {
    from: 'card',
    commercial: lic.commercial,
    summary: lic.summary,
    obligations: lic.obligations,
    source: lic.source,
    checked: lic.checked,
    licensePlan: lic.plan,
    planKnown: lic.planKnown,
  };
}

/**
 * What applies to one asset: the license recorded when it was made, else the card's entry for its capability
 * under its plan (the most restrictive entry when the plan is unknown), else nothing. A license recorded while the
 * plan was unknown (`license.planKnown: false`, or no plan on a record that does not say) was the most restrictive
 * entry: when a plan is known now (the credential's), the card's entry for that plan applies instead.
 * @param meta the provenance record
 * @param plan the record's plan, else the credential's current one
 *
 * Also the lookup for one step of a receipt (recipes/shipped.mts): its provider entry (`capability`, `plan`, `license`)
 * stands for the record, so a step's licence is the receipt's, else its card's. `cards` may be a function that loads
 * them: it is called only when the licence must come from a card.
 */
export function licenseOf(meta: Record<string, any>, plan: string | null, cards: Parameters<typeof findCapability>[0] | (() => Parameters<typeof findCapability>[0])) {
  const cardsNow = () => (typeof cards === 'function' ? cards() : cards);
  const rec = isRecord(meta.license) ? meta.license : null;
  if (rec && COMMERCIAL_VALUES.has(rec.commercial)) {
    const recordPlan = str(meta.plan);
    const guessed = typeof rec.planKnown === 'boolean' ? !rec.planKnown : recordPlan === null;
    if (guessed && plan !== null) {
      const now = cardLicense(meta, plan, cardsNow());
      if (now?.planKnown) return now;
    }
    return {
      from: 'recorded',
      commercial: rec.commercial,
      summary: str(rec.summary),
      obligations: Array.isArray(rec.obligations) ? rec.obligations.filter((o) => typeof o === 'string') : [],
      source: str(rec.source),
      checked: str(rec.checked),
      licensePlan: str(rec.plan) ?? (guessed ? null : recordPlan),
      planKnown: !guessed,
    };
  }
  return cardLicense(meta, plan, cardsNow()) ?? { from: 'none', commercial: null, summary: null, obligations: [], source: null, checked: null, licensePlan: plan, planKnown: plan !== null };
}

export type AppliedLicense = ReturnType<typeof licenseOf>;
/** One row of licenseReport's assets (see licenseReport): a provenance record and the license that applies to it. */
export type LicenseAsset = {
  asset: string; provider: string; capability: string | null; credential: string | null; plan: string | null;
  licensePlan: AppliedLicense['licensePlan']; planKnown: boolean; commercial: AppliedLicense['commercial']; obligations: string[];
  summary: AppliedLicense['summary']; source: AppliedLicense['source']; checked: AppliedLicense['checked']; shipped: boolean; exists: boolean; from: string;
};

function blockerReason(row: ReturnType<typeof licenseReport>['assets'][number], cards: Partial<Pick<ReturnType<typeof loadCards>, 'providers'>> | null | undefined) {
  const card = cards?.providers?.get?.(row.provider);
  const who = oneLineText(card?.name ?? row.provider, 80);
  const planText = row.planKnown
    ? `${oneLineText(row.licensePlan ?? row.plan ?? 'any', 60)} plan`
    : `plan unknown, so the most restrictive terms apply${row.licensePlan ? ` (${oneLineText(row.licensePlan, 60)})` : ''}`;
  const parts = [`not cleared for commercial use: ${who}, ${planText}`];
  if (row.summary) parts.push(`- ${oneLineText(row.summary, 200)}`);
  if (row.source) parts.push(`(check ${oneLineText(row.source, 200)}${row.checked ? `, checked ${oneLineText(row.checked, 40)}` : ''})`);
  return parts.join(' ');
}

function warningReason(row: ReturnType<typeof licenseReport>['assets'][number]) {
  if (row.commercial === 'conditional') {
    const what = row.obligations.length ? `conditions: ${row.obligations.map((o) => oneLineText(o, 120)).join('; ')}` : row.summary ? oneLineText(row.summary, 200) : 'check the terms';
    return `commercial use is conditional (${what})${row.source ? `; check ${oneLineText(row.source, 200)}` : ''}`;
  }
  return 'no license was recorded for it and none could be found on a provider card, so commercial use is unknown: check the provider\'s terms';
}

/**
 * The license picture of the project. Every provenance record becomes a row
 * `{ asset, provider, capability, credential, plan, licensePlan, planKnown, commercial, obligations, summary, source, checked, shipped, exists, from }`:
 * `plan` is the plan on the record (or the credential's current plan when the record has none; null when unknown),
 * `licensePlan` the plan whose terms were applied, `commercial` is `true | false | 'conditional' | null` (null: no
 * license information at all), `from` is `recorded | card | none`.
 *
 * `blockers` are shipped assets with `commercial === false` in a project that is commercial (`project.commercial`
 * not `false`). `warnings` are shipped assets that are `conditional` or have no license information. `credits` are
 * the distinct obligation lines of the shipped assets, sorted. Provenance is authoritative: a record whose asset file
 * is gone still counts (`exists: false`; delete the record to drop it). `unrecorded` lists the shipped media with no
 * record (shippedMedia; `mediaScanCut` when that scan stopped at its cap) other than `brand`, the unaltered copies of
 * PixelRiver's credit badge and logo (no record needed: they are the credit), `outsideNotCleared` the recorded files that are
 * not cleared but lie outside the shipped folders (not blockers, so the all-clear is not printed while there are any),
 * and `scratchRecords` the committed records of `.pixelriver/` scratch files.
 */
export function licenseReport({ projectRoot, cards, credentials = {}, project = null }: { projectRoot: string; cards?: any; credentials?: Record<string, any>; project?: Record<string, any> | null }): {
  assets: LicenseAsset[]; credits: string[]; blockers: Array<{ asset: string; reason: string }>; warnings: Array<{ asset: string; reason: string }>;
  unrecorded: string[]; brand: string[]; unrecordedSources: Record<string, string>; fontLicenses: FontLicense[]; mediaScanCut: boolean; outsideNotCleared: string[]; scratchRecords: string[]; commercial: boolean;
} {
  const root = path.resolve(projectRoot);
  const commercialProject = !(isRecord(project) && project.commercial === false);
  const creds = isRecord(credentials) ? credentials : {};
  const rows: LicenseAsset[] = [];
  for (const meta of readAllAssetMeta(root)) {
    if (!isRecord(meta) || typeof meta.asset !== 'string') continue;
    const asset = relativeAsset(root, meta.asset);
    const credential = str(meta.credential);
    const credPlan = credential && Object.hasOwn(creds, credential) && isRecord(creds[credential]) ? str(creds[credential].plan) : null;
    const plan = str(meta.plan) ?? credPlan;
    const lic = licenseOf(meta, plan, cards);
    rows.push({
      asset,
      provider: str(meta.provider) ?? 'unknown',
      capability: str(meta.capability),
      credential,
      plan,
      licensePlan: lic.licensePlan,
      planKnown: lic.planKnown,
      commercial: lic.commercial,
      obligations: lic.obligations.map((o) => oneLineText(o)).filter(Boolean),
      summary: lic.summary,
      source: lic.source,
      checked: lic.checked,
      shipped: isShippedAsset(asset) || isPackageAsset(asset),
      exists: assetExists(root, asset),
      from: lic.from,
    });
  }
  rows.sort((a, b) => (a.asset < b.asset ? -1 : a.asset > b.asset ? 1 : 0));
  const shipped = rows.filter((r) => r.shipped);
  const blockers = commercialProject ? shipped.filter((r) => r.commercial === false).map((r) => ({ asset: r.asset, reason: blockerReason(r, cards) })) : [];
  const warnings = shipped.filter((r) => r.commercial === 'conditional' || r.commercial === null).map((r) => ({ asset: r.asset, reason: warningReason(r) }));
  const credits = [...new Set(shipped.flatMap((r) => r.obligations))].sort();
  // not cleared, and outside every shipped folder: no blocker, but the report says so instead of an all-clear
  const outsideNotCleared = commercialProject ? rows.filter((r) => !r.shipped && r.exists && r.commercial === false && !isScratchAsset(r.asset)).map((r) => r.asset) : [];
  const recorded = new Set(rows.map((r) => r.asset.toLowerCase()));
  // a build file is covered by its source: the same file under public/ or src/assets/ (listed on its own when it has
  // no record), or a record of the same name. A build file is matched by its whole name first (a copy of a public/ file),
  // then without its content hash (so a rebuild keeps the match); a source keeps its whole name.
  const media = shippedMedia(root);
  const sources = new Set(media.filter((f) => !f.startsWith('dist/')).map(baseName));
  // a draft's record covers no build file; a record of a build file also covers the same file under another hash
  const recordedNames = new Set(rows.filter((r) => r.shipped).flatMap((r) => (r.asset.startsWith('dist/') ? [baseName(r.asset), unhashed(r.asset)] : [baseName(r.asset)])));
  const covers = (names: Set<string>, f: string) => names.has(baseName(f)) || names.has(unhashed(f));
  const unaccounted = media.filter((f) => !recorded.has(f.toLowerCase()) && !(f.startsWith('dist/') && (covers(sources, f) || covers(recordedNames, f))));
  // PixelRiver's own credit badge and logo (by content, unaltered): the credit the licence asks for, not an asset to record
  const brand = unaccounted.filter((f) => isBrandCopy(root, f));
  const unrecorded = unaccounted.filter((f) => !brand.includes(f));
  // a build file an npm font package made: the package file it was copied from, the one to record (once, for every build)
  const fonts = packageFontIndex(root);
  const unrecordedSources: Record<string, string> = {};
  for (const f of unrecorded) {
    const src = f.startsWith('dist/') ? (fonts.get(baseName(f)) ?? fonts.get(unhashed(f))) : undefined;
    if (src) unrecordedSources[f] = src;
  }
  // the license each recorded package font ships with, and its credit line
  const fontLicenses = packageFontLicenses(root, rows.filter((r) => isPackageAsset(r.asset)).map((r) => r.asset));
  const allCredits = [...new Set([...credits, ...fontLicenses.map((l) => l.credit)])].sort();
  const scratchRecords = committedScratchRecords(root);
  return { assets: rows, credits: allCredits, blockers, warnings, unrecorded, brand, unrecordedSources, fontLicenses, mediaScanCut: media.length >= MAX_MEDIA_SCAN, outsideNotCleared, scratchRecords, commercial: commercialProject };
}

/** Is the shipped file `rel` an unaltered copy of an official PixelRiver brand file (credit.mts officialBrandFile)? */
export function isBrandCopy(root: string, rel: string): boolean {
  if (!BRAND_EXT_RE.test(rel)) return false;
  try {
    return officialBrandFile(rel, readFileSync(path.join(root, ...rel.split('/')))) !== null;
  } catch {
    return false;
  }
}

/** npm scopes whose packages are fonts with their files under `<package>/files/` (Fontsource). */
const FONT_SCOPES = Object.freeze(['@fontsource', '@fontsource-variable']);
/** At most this many package font files are indexed (a family has a few hundred). */
const MAX_FONT_FILES = 20000;
/** Font licenses whose text must ship with the font, by SPDX id prefix: the SIL Open Font License and Apache. */
const SHIP_LICENSE_RE = /^(OFL|Apache)-/i;
/** A package's license file names, in the order they are looked for. */
const LICENSE_FILES = Object.freeze(['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'OFL.txt']);
/** Where a shipped font's license text goes (served with the build). */
export const LICENSES_DIR = 'public/licenses';

/** The font files of the installed font packages, by lower-case base name: their project-relative paths. */
function packageFontIndex(root: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const scope of FONT_SCOPES) {
    let pkgs: string[];
    try {
      pkgs = readdirSync(path.join(root, 'node_modules', scope)).sort();
    } catch {
      continue;
    }
    for (const pkg of pkgs) {
      let files: string[];
      try {
        files = readdirSync(path.join(root, 'node_modules', scope, pkg, 'files')).sort();
      } catch {
        continue;
      }
      for (const f of files) {
        if (out.size >= MAX_FONT_FILES) return out;
        if (MEDIA_EXT_RE.test(f) && !out.has(f.toLowerCase())) out.set(f.toLowerCase(), `node_modules/${scope}/${pkg}/files/${f}`);
      }
    }
  }
  return out;
}

/**
 * The npm font package file a build file was copied from (`dist/assets/fredoka-latin-400-normal-17JuUzdy.woff2` →
 * `node_modules/@fontsource/fredoka/files/fredoka-latin-400-normal.woff2`), matched by its whole name, then without
 * its content hash; null for a file outside dist/ or with no such source.
 */
export function packageSourceOf(root: string, rel: string): string | null {
  const p = rel.replace(/\\/g, '/');
  if (!isUnderDirs(p, ['dist'])) return null;
  const fonts = packageFontIndex(root);
  return fonts.get(baseName(p)) ?? fonts.get(unhashed(p)) ?? null;
}

/** A package font's license: its package, its SPDX id, the license file to ship and the credit line. */
export type FontLicense = { package: string; license: string; file: string; target: string; credit: string };

/**
 * The licenses of the package fonts recorded (node_modules/@fontsource/<font>/…): one per package whose package.json
 * names an OFL or Apache license and that holds a license file. `target` is where `--write` copies the text
 * (public/licenses/<font>-<license>.txt), and the credit line names the font, its license and that file.
 */
export function packageFontLicenses(root: string, assets: string[]): FontLicense[] {
  const out = new Map<string, FontLicense>();
  for (const a of assets) {
    const m = /^node_modules\/(@[^/]+\/[^/]+|[^@/][^/]*)\//.exec(a.replace(/\\/g, '/'));
    if (!m || out.has(m[1])) continue;
    const dir = path.join(root, 'node_modules', ...m[1].split('/'));
    let license: unknown;
    try {
      const pkg: unknown = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
      license = pkg !== null && typeof pkg === 'object' && 'license' in pkg ? pkg.license : null;
    } catch {
      continue;
    }
    if (typeof license !== 'string' || !SHIP_LICENSE_RE.test(license)) continue;
    const file = LICENSE_FILES.map((f) => path.join(dir, f)).find((f) => existsSync(f));
    if (!file) continue;
    const name = m[1].split('/').pop() ?? m[1];
    const family = name.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
    const id = license.replace(/[^A-Za-z0-9.-]/g, '');
    const target = `${LICENSES_DIR}/${name}-${id}.txt`;
    out.set(m[1], { package: m[1], license, file: toPosix(path.relative(root, file)), target, credit: `${family} font (${m[1]}), ${license} (${target})` });
  }
  return [...out.values()];
}

/**
 * Copy each package font's license file to its `target` under public/licenses/ (made when missing; a file already
 * holding the same text is left alone). Returns the targets written.
 */
export function writeFontLicenses(root: string, licenses: FontLicense[]): string[] {
  const written = [];
  for (const l of licenses) {
    const text = readFileSync(path.join(root, ...l.file.split('/')), 'utf8');
    const target = path.join(root, ...l.target.split('/'));
    try {
      if (readFileSync(target, 'utf8') === text) continue;
    } catch {
      // not there yet
    }
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, text);
    written.push(l.target);
  }
  return written;
}

/**
 * File types that are game media (images and textures, audio and MIDI, video, 3D, fonts): every shipped one needs a
 * provenance record. A glTF's `.bin` buffer counts when the `.gltf` beside it names it (gltfBuffer). JSON, shaders and
 * code never do.
 */
const MEDIA_EXT_RE = /\.(png|jpe?g|webp|gif|avif|bmp|svg|ico|tga|dds|ktx2|basis|hdr|exr|mp3|ogg|oga|wav|m4a|aac|flac|opus|weba|mid|midi|webm|mp4|mov|glb|gltf|fbx|obj|usdz|ttf|otf|woff2?|fnt)$/i;
/**
 * Whether a file name is a glTF buffer: a `.bin` that a `.gltf` beside it (in folder `dir`, holding `siblings`) names
 * among its buffers. A `.gltf` that does not read names none.
 */
function gltfBuffer(dir: string, name: string, siblings: readonly string[]): boolean {
  if (!/\.bin$/i.test(name)) return false;
  for (const g of siblings.filter((n) => /\.gltf$/i.test(n))) {
    let doc: unknown;
    try {
      doc = JSON.parse(readFileSync(path.join(dir, g), 'utf8'));
    } catch {
      continue;
    }
    const buffers = isRecord(doc) && Array.isArray(doc.buffers) ? doc.buffers : [];
    for (const b of buffers) {
      if (!isRecord(b) || typeof b.uri !== 'string' || b.uri.startsWith('data:')) continue;
      let uri: string;
      try {
        uri = decodeURIComponent(b.uri);
      } catch {
        uri = b.uri;
      }
      if (uri.replace(/^\.\//, '').toLowerCase() === name.toLowerCase()) return true;
    }
  }
  return false;
}
const MAX_MEDIA_SCAN = 5000;

/** A file's base name, lower case. */
function baseName(file: string) {
  return path.posix.basename(String(file)).toLowerCase();
}

/**
 * A build file's base name without its content hash (`dist/assets/inter-latin-400-AbC123_x.woff2` →
 * `inter-latin-400.woff2`), lower case. A hash is the last 8 characters after a dash and holds a digit, an upper-case
 * letter or "_" (base64url, hex and base36 hashes do), so `title-portrait.png` keeps its name. A name that only looks
 * hashed (`hero-attack01.png`) is why callers try the whole name first.
 */
function unhashed(file: string) {
  return path.posix.basename(String(file)).replace(/-(?=[A-Za-z0-9_-]{0,7}[A-Z0-9_])[A-Za-z0-9_-]{8}(\.[A-Za-z0-9]+)$/, '$1').toLowerCase();
}

/**
 * The media files under public/, src/assets/ and the dist/ build (project-relative, forward slashes): links are not
 * followed, dot folders are skipped, and at most 5000 files are listed. The build adds what Vite emitted from
 * elsewhere: an npm package's font, a file imported from outside src/assets. `dirs` walks other folders in their place
 * (the game's asset folders, ASSET_DIRS, for the files no record covers).
 */
export function shippedMedia(root: string, dirs: readonly string[] = SHIPPED_DIRS) {
  const out: string[] = [];
  const walk = (rel: string) => {
    if (out.length >= MAX_MEDIA_SCAN) return;
    let entries;
    try {
      entries = readdirSync(path.join(root, ...rel.split('/')), { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const names = entries.map((e) => e.name);
    for (const e of entries) {
      if (out.length >= MAX_MEDIA_SCAN) return;
      if (e.name.startsWith('.')) continue;
      const child = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(child);
      else if (e.isFile() && (MEDIA_EXT_RE.test(e.name) || gltfBuffer(path.join(root, ...rel.split('/')), e.name, names))) out.push(child);
    }
  };
  for (const top of dirs) walk(top); // the source folders first: the build is cut first when the cap is reached
  return out;
}

/**
 * The folders a game's own asset files live in: public/ (served as it is), src/ (what the code imports, which the
 * bundler copies into the build) and a root assets/ where the game has one. The build output (dist/) is left out: it is
 * made from these.
 */
export const ASSET_DIRS = Object.freeze(['public', 'src', 'assets']);
/**
 * Whether a project-relative path is a media file (an image, a sound, a video, a model, a font) in an asset folder; a
 * `.bin` counts when `root` is given and a `.gltf` beside it names it as a buffer.
 */
export function isAssetMedia(rel: string, root: string | null = null): boolean {
  if (!isUnderDirs(rel, ASSET_DIRS)) return false;
  if (MEDIA_EXT_RE.test(rel)) return true;
  if (root === null || !/\.bin$/i.test(rel)) return false;
  try {
    const dir = path.join(root, ...path.posix.dirname(rel).split('/'));
    return gltfBuffer(dir, path.posix.basename(rel), readdirSync(dir));
  } catch {
    return false;
  }
}

/** Committed records (pixelriver/provenance/) for files under .pixelriver/: scratch drafts that never ship; delete them. */
function committedScratchRecords(root: string) {
  const dir = path.join(projectPaths(root).provenanceDir, '.pixelriver');
  const out: string[] = [];
  const walk = (abs: string) => {
    let entries;
    try {
      entries = readdirSync(abs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(abs, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile() && e.name.endsWith('.json')) out.push(toPosix(path.relative(root, full)));
    }
  };
  walk(dir);
  return out.sort();
}

// ----------------------------------------------------------------------------------------- CREDITS.md

/** The lines that may go into the block: one line each, never carrying a marker, a comment or an HTML tag. */
function creditLines(credits: string[] | null | undefined) {
  const out: string[] = [];
  for (const c of credits ?? []) {
    const line = oneLineText(c).replace(/</g, '&lt;').replace(/>/g, '&gt;');
    if (line && !line.includes('pixelriver:credits')) out.push(line);
  }
  return [...new Set(out)];
}

/**
 * Write the credit lines into `CREDITS.md` (at the project root) as a managed block between
 * `<!-- pixelriver:credits:start -->` and `<!-- pixelriver:credits:end -->`. A block that is there is replaced in place;
 * otherwise one is appended (the file is created when missing, and only when there is something to credit).
 * Everything else in the file, its line endings and its byte-order mark are kept, so running it twice changes
 * nothing. An unbalanced or doubled block, or a CREDITS.md that is a link, is refused.
 */
export function writeCredits(projectRoot: string, credits: string[]): { file: string; changed: boolean; created: boolean; lines: number } {
  const file = projectPaths(path.resolve(projectRoot)).creditsFile;
  const lines = creditLines(credits);
  let existing = null;
  try {
    const st = lstatSync(file);
    if (st.isSymbolicLink()) {
      throw cliErr('CREDITS.md is a symbolic link, so nothing is written through it', 'credits-symlink', 'replace it with a normal file, then run the command again');
    }
    if (!st.isFile()) throw cliErr('CREDITS.md is not a regular file', 'credits-unwritable', 'remove or rename it, then run the command again');
    existing = readFileSync(file, 'utf8');
  } catch (err) {
    if (err instanceof CliError) throw err;
    if (errorCode(err) !== 'ENOENT') throw cliErr(`CREDITS.md could not be read (${errorCode(err) || 'error'})`, 'credits-unwritable', `check the permissions of ${file}`);
  }

  const eol = existing !== null && existing.includes('\r\n') ? '\r\n' : '\n';
  const block = [CREDITS_START, CREDITS_NOTE, ...(lines.length ? lines.map((l) => `- ${l}`) : [NO_CREDITS_LINE]), CREDITS_END].join(eol);

  let next;
  if (existing === null) {
    if (lines.length === 0) return { file, changed: false, created: false, lines: 0 };
    next = `# Credits${eol}${eol}${block}${eol}`;
  } else {
    const starts = existing.split(CREDITS_START).length - 1;
    const ends = existing.split(CREDITS_END).length - 1;
    if (starts === 0 && ends === 0) {
      if (lines.length === 0) return { file, changed: false, created: false, lines: 0 };
      next = `${existing.replace(/(\r?\n)*$/, '')}${eol}${eol}${block}${eol}`;
    } else {
      const at = existing.indexOf(CREDITS_START);
      const to = existing.indexOf(CREDITS_END);
      if (starts !== 1 || ends !== 1 || to < at) {
        throw cliErr(
          'CREDITS.md has an unbalanced or repeated pixelriver credits block, so it was not changed',
          'credits-block-invalid',
          `keep exactly one ${CREDITS_START} line followed by one ${CREDITS_END} line, or delete both`,
        );
      }
      next = existing.slice(0, at) + block + existing.slice(to + CREDITS_END.length);
    }
  }
  if (next === existing) return { file, changed: false, created: false, lines: lines.length };

  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, next);
    renameWithRetry(tmp, file);
  } catch (err) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // best effort
    }
    throw cliErr(`CREDITS.md could not be written (${errorCode(err) || 'error'})`, 'credits-unwritable', `check that ${path.dirname(file)} is writable`);
  }
  return { file, changed: true, created: existing === null, lines: lines.length };
}

// --------------------------------------------------------------------------------------------- output

/** Said once, at the end of the text report: what PixelRiver notes of other companies' terms is not their terms. */
export const TERMS_NOTE = "Notes about other companies' terms are a convenience: they may be out of date and are not legal advice. The provider's own terms decide.";

/**
 * The text form of a license report.
 * @param [opts] what `--write` did (null: it was not asked for)
 */
export function renderLicenses(report: ReturnType<typeof licenseReport>, { credits = null, fontsWritten = null }: { credits?: ReturnType<typeof writeCredits> | null; fontsWritten?: string[] | null } = {}) {
  const shipped = report.assets.filter((a) => a.shipped);
  const lines = [];
  if (report.assets.length === 0) {
    lines.push('No generated or downloaded assets are recorded (pixelriver/provenance/ is empty), so there are no license obligations to report.');
  } else {
    lines.push(`${report.assets.length} recorded asset${report.assets.length === 1 ? '' : 's'}, ${shipped.length} shipped (under public/, dist/ or src/assets/, or bundled from node_modules/)${report.commercial ? '' : '; this project is marked commercial: false'}.`);
  }
  if (report.blockers.length) {
    lines.push('', `BLOCKED: ${report.blockers.length} shipped asset${report.blockers.length === 1 ? ' is' : 's are'} not cleared for commercial use in a commercial game:`);
    for (const b of report.blockers) {
      const row = report.assets.find((a) => a.asset === b.asset);
      lines.push(`  ${oneLineText(b.asset, 200)}: ${b.reason}${row && row.exists === false ? ' [the file is missing: delete pixelriver/provenance/' + oneLineText(b.asset, 200) + '.json if it was removed on purpose]' : ''}`);
    }
    lines.push('Replace them with cleared assets, upgrade the plan and regenerate them, or mark the project commercial: false (pixelriver project set commercial=false) if it is not a commercial game.');
  }
  if (report.warnings.length) {
    lines.push('', `Check before shipping (${report.warnings.length}):`);
    for (const w of report.warnings) lines.push(`  ${oneLineText(w.asset, 200)}: ${w.reason}`);
  }
  const unrecorded = report.unrecorded ?? [];
  if (unrecorded.length) {
    lines.push('', `Shipped media with no provenance record (${unrecorded.length}): what each owes its source is unknown:`);
    for (const f of unrecorded.slice(0, 40)) {
      const src = report.unrecordedSources?.[f];
      lines.push(`  ${oneLineText(f, 200)}${src ? ` (built from ${oneLineText(src, 200)}: record that file once, it covers every build)` : ''}`);
    }
    if (unrecorded.length > 40) lines.push(`  … ${unrecorded.length - 40} more (use --json)`);
    lines.push('Generated, then converted or copied: pixelriver provenance derive <source> <file> --processing "<what>". Made in code, by hand, or downloaded: pixelriver provenance add <file…> --source <capability> --how "<how>" (agent.code-2d, agent.procedural-sfx, … for your own code-made work).');
  }
  const brand = report.brand ?? [];
  if (brand.length) {
    lines.push('', `PixelRiver's credit badge or logo, unaltered (${brand.length}; the credit itself, no record needed): ${brand.slice(0, 6).map((f) => oneLineText(f, 200)).join(', ')}${brand.length > 6 ? ', …' : ''}`);
  }
  if (report.mediaScanCut) lines.push('', `The scan for shipped media stopped at ${MAX_MEDIA_SCAN} files (dist/ is scanned last), so files past that were not checked for a record.`);
  const outside = report.outsideNotCleared ?? [];
  if (outside.length) {
    lines.push('', `Not cleared for commercial use, outside ${SHIPPED_DIRS.map((d) => `${d}/`).join(', ')} (${outside.length}): they block nothing only while the game does not ship them:`);
    for (const f of outside.slice(0, 20)) lines.push(`  ${oneLineText(f, 200)}`);
    if (outside.length > 20) lines.push(`  … ${outside.length - 20} more (use --json)`);
    lines.push('If the game loads one from another folder, replace it with a cleared asset (or move it under a shipped folder so the gate checks it).');
  }
  const scratch = report.scratchRecords ?? [];
  if (scratch.length) {
    lines.push('', `Committed records for .pixelriver/ scratch files (${scratch.length}), which never ship: delete them (git rm):`);
    for (const f of scratch.slice(0, 20)) lines.push(`  ${oneLineText(f, 200)}`);
    if (scratch.length > 20) lines.push(`  … ${scratch.length - 20} more`);
  }
  if (report.credits.length) {
    lines.push('', `Credits to show in the game (${report.credits.length}):`);
    for (const c of report.credits) lines.push(`  - ${c}`);
  }
  for (const t of fontsWritten ?? []) lines.push('', `Copied a font's license to ${t} (it ships with the game).`);
  if (credits) {
    lines.push('', credits.created ? 'CREDITS.md created.' : credits.changed ? 'CREDITS.md updated.' : report.credits.length === 0 && !credits.lines ? 'CREDITS.md: nothing to credit, left as it is.' : 'CREDITS.md is up to date (unchanged).');
  } else if (report.credits.length) {
    lines.push('', report.fontLicenses.length
      ? 'Run with --write to update CREDITS.md and copy the font licenses to public/licenses/.'
      : 'Run with --write to put these in CREDITS.md.');
  }
  if (!report.blockers.length && report.assets.length && !outside.length) lines.push('', report.commercial ? 'No shipped asset is blocked for commercial use.' : 'Nothing blocks shipping.');
  lines.push('', TERMS_NOTE);
  // what holds the game back, first: the lists below are long
  const held = [
    report.blockers.length ? `BLOCKED: ${report.blockers.length} shipped, not cleared for commercial use` : null,
    unrecorded.length ? `${unrecorded.length} shipped with no record` : null,
    report.warnings.length ? `${report.warnings.length} to check before shipping` : null,
    outside.length ? `${outside.length} not cleared, outside the shipped folders` : null,
  ].filter((x) => x !== null);
  if (held.length) lines.unshift(`licenses: ${held.join(' · ')}`);
  return lines.join('\n');
}
