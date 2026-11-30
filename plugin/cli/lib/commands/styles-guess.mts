// `pixelriver styles guess <picture> [--top <n> | --compare <id>[,<id>…] | --family <family>]`: the CLI's half of
// matching a creator's own picture to an atlas style. It measures the picture and shortlists the closest styles
// (../style-guess.mts), or takes the styles the agent chose (--compare, --family), writes `.pixelriver/styles/guess-<n>.json`
// (the measurements, each candidate's tells and defaults, the paths of its gallery pictures, the whole catalogue by
// family and the gallery folder) and the comparison sheets `guess-<n>.png` (then `guess-<n>-2.png`, … past
// SHEET_STYLES styles: the picture beside each candidate's gallery pictures, drawn by Playwright's Chromium), and says
// plainly that the shortlist is a starting point and the agent decides by looking. The picture is read by picture.mts
// (a PNG here; a JPEG, WebP or GIF by Chromium; the format from the file's bytes). No copy of it is written: pixelriver
// zoom and pixel stats read the picture itself.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CliError } from '../output.mts';
import { toPosix } from '../paths.mts';
import { PIXEL_SHORT_MAX, PIXEL_SHORT_MIN } from '../scaffold.mts';
import { PICTURE_MIME, heldChromium, openChromium, readPicture } from '../picture.mts';
import type { OpenChromium } from '../picture.mts';
import { GUESS_TOP, GUESS_TOP_MAX, gridLine, measureLine, measurePicture, scoreStyle, sheetHtml, sheetWidth, shortlist } from '../style-guess.mts';
import type { GuessCandidate, GuessMeasure, SheetCandidate, SheetPicture } from '../style-guess.mts';
import { GALLERY_DIR, STYLE_FAMILIES, galleryPath, loadAtlas, styleById } from '../styles.mts';
import type { StyleEntry } from '../styles.mts';
import type { CommandContext, CommandResult } from './index.mts';

/** What a test gives in place of Chromium: a page, or none (with why). */
export type GuessDeps = { browser?: OpenChromium };
type Ctx = CommandContext & { env?: Record<string, string | undefined>; deps?: GuessDeps };

/** How long the sheet's pictures may take to load before the sheet is given up (a warning, never an error). */
const SHEET_LOAD_MS = 20_000;
/** The most styles one comparison sheet holds (three rows of three); more go on further sheets. */
export const SHEET_STYLES = 9;
/** A path as a command line takes it: quoted when it holds a space or a shell character. */
export const shellPath = (p: string) => (/[\s"'&|<>^%!;()$`]/.test(p) ? `"${p.replace(/"/g, '\\"')}"` : p);
/** What the agent does with the shortlist: the numbers shortlist, its own look decides. */
export const YOU_DECIDE = "you decide: these numbers only shortlist. Look at the sheet and at the picture up close, check each candidate's tells against the picture (pass or fail, tell by tell), and choose one style, or the closest with its departures named (e.g. moody-pixel with lighter dither). A style outside the shortlist is fine when it fits better (pixelriver styles show <id> lists its tells).";

/** What context the agent brings in: its own call, until it is confident. */
export const CONTEXT = 'the shortlist is a starting point, not the answer: bring in what you need to be confident (the whole list, a family\'s or any styles\' examples side by side with --compare or --family, each candidate\'s tells, zooms of the picture), then decide';

const usage = (message: string): never => {
  throw new CliError(message, 2);
};

/** In the page: whether every picture finished loading. */
type LoadedProbe = () => boolean;
const allLoaded: LoadedProbe = () => Array.from(document.images).every((i) => i.complete);

/** The next free guess number in `.pixelriver/styles/`: one past the highest guess-<n>.json there. */
function nextGuess(dir: string): number {
  const used = existsSync(dir) ? readdirSync(dir).map((n) => /^guess-(\d+)\.json$/.exec(n)?.[1]).filter((n) => n !== undefined).map(Number) : [];
  return Math.max(0, ...used) + 1;
}

/** A candidate's gallery pictures on disk, by version. */
function picturesOf(e: StyleEntry): { imagegen?: string; agent?: string } {
  const out: { imagegen?: string; agent?: string } = {};
  for (const v of ['imagegen', 'agent'] as const) {
    const file = galleryPath(e, v);
    if (file && existsSync(file)) out[v] = file;
  }
  return out;
}

/** A gallery picture (a .png or .webp: the atlas allows no other) as a data URI. */
const dataUri = (file: string) => `data:${path.extname(file).toLowerCase() === '.png' ? 'image/png' : 'image/webp'};base64,${readFileSync(file).toString('base64')}`;

/** `--top <n>`, when given: 1 to GUESS_TOP_MAX. */
function topFlag(flags: Ctx['flags']): number {
  const v = flags.top;
  if (v === undefined) return GUESS_TOP;
  const n = typeof v === 'string' && /^[0-9]+$/.test(v) ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > GUESS_TOP_MAX) usage(`--top takes a whole number from 1 to ${GUESS_TOP_MAX}: how many styles the shortlist holds (default ${GUESS_TOP})`);
  return n;
}

/** How the styles on the sheet were chosen: by the numbers, named one by one, or a whole family. */
type GuessMode = 'shortlist' | 'compare' | 'family';

/**
 * The styles the agent chose, when it did: `--compare <id>[,<id>…]` (different styles of the atlas, in the order
 * given; an unknown id is style-not-found) or `--family <family>` (every style of it). Neither: null (the shortlist).
 * Either with the other or with --top is a usage error.
 */
function chosenStyles(flags: Ctx['flags']): { mode: GuessMode; ids: string[] } | null {
  const { compare, family } = flags;
  if (compare !== undefined && family !== undefined) usage('--compare and --family each choose the styles to compare: give one of them');
  if ((compare !== undefined || family !== undefined) && flags.top !== undefined) usage('--top sizes the shortlist, which --compare and --family replace: leave it out');
  if (compare !== undefined) {
    const given = typeof compare === 'string' ? compare.split(',').map((s) => s.trim()).filter((s) => s !== '') : [];
    if (!given.length) usage('--compare needs style ids, comma-separated: --compare moody-pixel,noir-pixel (pixelriver styles list prints them)');
    // each style under its id of now (an id of before names the same style)
    const ids = given.map((id) => {
      const e = styleById(id);
      if (!e) throw new CliError(`no style has the id "${id.slice(0, 64)}"`, 2, { error: { code: 'style-not-found', fix: 'pixelriver styles list prints every style with its id' } });
      return e.id;
    });
    if (new Set(ids).size !== ids.length) usage('--compare names a style twice');
    return { mode: 'compare', ids };
  }
  if (family !== undefined) {
    const known = STYLE_FAMILIES.map((f) => f.id);
    if (typeof family !== 'string' || !known.includes(family)) usage(`--family takes one of: ${known.join(', ')}`);
    return { mode: 'family', ids: loadAtlas().filter((e) => e.family === family).map((e) => e.id) };
  }
  return null;
}

/** Every style id of the atlas by family, in the atlas's order: the whole catalogue a shortlist is cut from. */
function catalogue(atlas: readonly StyleEntry[]): Record<string, string[]> {
  return Object.fromEntries(STYLE_FAMILIES.map((f) => [f.id, atlas.filter((e) => e.family === f.id).map((e) => e.id)]));
}

/** `pixelriver styles guess <picture> [--top <n> | --compare <id>[,<id>…] | --family <family>]` in the game at `root`. */
export async function guess(ctx: Ctx, rest: string[], root: string): Promise<CommandResult> {
  const [given, ...extra] = rest;
  if (given === undefined || extra.length) usage('usage: pixelriver styles guess <picture> [--top <n> | --compare <id>[,<id>…] | --family <family>] (the creator\'s own picture: PNG; a JPEG, WebP or GIF is read by Chromium)');
  const chosen = chosenStyles(ctx.flags);
  const top = topFlag(ctx.flags);
  const file = path.resolve(ctx.cwd, given);
  const env = ctx.env ?? process.env;
  // Chromium, started on first need (a format to read, the sheet) and closed at the end
  const held = heldChromium(ctx.deps?.browser ?? (() => openChromium(root, { env, game: true })));
  try {
    const picture = await readPicture(file, held.open, { shown: given, code: 'styles-guess-picture' });
    let measured: GuessMeasure;
    try {
      measured = measurePicture(picture);
    } catch (err) {
      throw new CliError(err instanceof Error ? err.message : String(err), 1, { error: { code: 'styles-guess-picture' } });
    }
    const atlas = loadAtlas();
    const mode: GuessMode = chosen?.mode ?? 'shortlist';
    // the chosen styles, each scored as the shortlist would (its matches and differences): a family closest first
    const scored = chosen ? chosen.ids.flatMap((id) => { const e = styleById(id); return e ? [scoreStyle(e, measured)] : []; }) : [];
    const list: GuessCandidate[] = mode === 'shortlist' ? shortlist(atlas, measured, top) : mode === 'family' ? scored.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1)) : scored;
    const dir = path.join(root, '.pixelriver', 'styles');
    mkdirSync(dir, { recursive: true });
    const n = nextGuess(dir);
    const rel = (f: string) => toPosix(path.relative(root, f));
    const sheetFileAt = (k: number) => path.join(dir, k === 0 ? `guess-${n}.png` : `guess-${n}-${k + 1}.png`);
    const jsonFile = path.join(dir, `guess-${n}.json`);
    const candidates = list.map((c, i) => {
      const e = styleById(c.id);
      const pictures = e ? picturesOf(e) : {};
      return { rank: i + 1, ...c, tells: e ? [...e.tells] : [], defaults: e ? { ...e.defaults } : {}, pictures };
    });
    // the sheets: the picture beside each candidate's gallery pictures, SHEET_STYLES a sheet, drawn by Chromium
    const sheets: string[] = [];
    let sheetWhy: string | null = null;
    const b = await held.open();
    if ('why' in b) sheetWhy = b.why;
    else {
      // the sheet shows the file's own bytes, in the format readPicture read them as
      const mine: SheetPicture = { src: `data:${PICTURE_MIME[picture.format]};base64,${readFileSync(file).toString('base64')}`, pixelated: measured.read === 'pixel', width: sheetWidth(measured.width, measured.read === 'pixel'), label: `the creator's picture: ${path.basename(file)} (${measured.width}x${measured.height})` };
      const cards: SheetCandidate[] = candidates.map((c) => ({
        rank: c.rank, name: c.name, id: c.id,
        pictures: (['imagegen', 'agent'] as const).flatMap((v) => {
          const f = c.pictures[v];
          const ex = styleById(c.id)?.examples[v];
          return f ? [{ src: dataUri(f), pixelated: ex?.pixelated === true, label: v === 'imagegen' ? 'image-generated' : 'agent-built' }] : [];
        }),
      }));
      const count = Math.max(1, Math.ceil(cards.length / SHEET_STYLES));
      await b.page.setViewportSize({ width: 1688, height: 900 });
      for (let k = 0; k < count; k++) {
        const title = `Style guess ${n}: ${path.basename(file)}${count > 1 ? ` (sheet ${k + 1} of ${count})` : ''}`;
        await b.page.setContent(sheetHtml({ title, picture: mine, candidates: cards.slice(k * SHEET_STYLES, (k + 1) * SHEET_STYLES), chosen: mode !== 'shortlist' }));
        try {
          await b.page.waitForFunction(allLoaded, undefined, { timeout: SHEET_LOAD_MS });
          await b.page.screenshot({ path: sheetFileAt(k), fullPage: true });
          sheets.push(sheetFileAt(k));
        } catch (err) {
          sheetWhy = `the sheet's pictures did not load in ${SHEET_LOAD_MS / 1000} s (${err instanceof Error ? err.message.split('\n')[0] : String(err)})`;
          break;
        }
      }
    }
    const sheet = sheets.length ? sheets[0] : null;
    // all the sheets drawn: none missing, so no candidate's pictures need their paths printed
    const drawn = sheetWhy === null;
    // what zoom and pixel stats read: the picture itself, whatever its format
    const shown = shellPath(given);
    const catalog = catalogue(atlas);
    const data = {
      n, picture: file, mode, measured, decide: YOU_DECIDE, context: CONTEXT,
      sheet: sheet ? rel(sheet) : null, sheets: sheets.map(rel), ...(sheetWhy ? { sheetWhy } : {}),
      candidates: candidates.map((c) => ({ ...c, pictures: { ...(c.pictures.imagegen ? { imagegen: c.pictures.imagegen } : {}), ...(c.pictures.agent ? { agent: c.pictures.agent } : {}) } })),
      catalog, galleryDir: GALLERY_DIR,
    };
    writeFileSync(jsonFile, `${JSON.stringify(data, null, 2)}\n`);
    const familyCounts = STYLE_FAMILIES.map((f) => `${f.id} ${catalog[f.id]?.length ?? 0}`).join(', ');
    const lines = [
      mode === 'shortlist'
        ? `style guess ${n} for ${given}: a shortlist from the numbers, a starting point; you decide by looking`
        : `style guess ${n} for ${given}: the styles you chose (${mode === 'compare' ? '--compare' : `--family ${String(ctx.flags.family)}`}); you decide by looking`,
      `measured: ${measureLine(measured)}`,
      gridLine(measured, { min: PIXEL_SHORT_MIN, max: PIXEL_SHORT_MAX }),
      mode === 'shortlist' ? 'shortlist (closest numbers first):' : mode === 'compare' ? 'compared (in the order given; each against the numbers):' : `the ${String(ctx.flags.family)} family (closest numbers first):`,
      ...candidates.flatMap((c) => [`  ${c.rank}. ${c.name} (${c.id}) · ${c.family} · ${c.route} · ${c.reason}`, ...(drawn ? [] : Object.values(c.pictures).map((f) => `       ${f}`))]),
      sheets.length > 1 ? `sheets: ${sheets.map(rel).join(', ')} (the picture beside each candidate's gallery pictures, ${SHEET_STYLES} a sheet)` : sheet ? `sheet: ${rel(sheet)} (the picture beside each candidate's gallery pictures)` : null,
      drawn ? null : `warning: ${sheets.length ? 'not every sheet was drawn' : 'no sheet was drawn'}: ${sheetWhy}; look at each candidate's pictures by the paths above`,
      `data: ${rel(jsonFile)} (each candidate's tells and defaults, the measurements, the whole catalogue by family)`,
      `the whole atlas: ${atlas.length} styles in ${STYLE_FAMILIES.length} families (${familyCounts}): pixelriver styles list [--family <family>] names them`,
      `example pictures: ${GALLERY_DIR} (a folder a style, by its id; pixelriver styles show <id> prints each picture's path and the style's tells)`,
      `compare any styles side by side: pixelriver styles guess ${shown} --compare <id>,<id>… or --family <family> (a sheet of them beside the picture, ${SHEET_STYLES} a sheet)`,
      CONTEXT,
      YOU_DECIDE,
      `next: pixelriver zoom ${shown} --scale 4 (the picture up close; --rect x,y,w,h for a part)`,
      'next: pixelriver styles show <id> (a candidate\'s tells in full)',
      `next: pixelriver pixel stats ${shown} --height auto --style <id> (the picture against the style you choose: a pixel style's ordered dither at its own art pixels; for any other style --height auto is skipped and the picture is measured as it is)`,
      'next: tell the user your pick, why, how confident you are and what you compared, in a line; pixelriver styles browse --max 1 --suggest <id> (--max 2 --suggest <id>,<an alternative> to offer a second) lets them see it in the Style Browser and change it',
      'next: pixelriver styles use <id> --from picture --why "<your reasons, and how the game departs from the style>"',
    ].filter((l) => l !== null);
    return { data, text: lines.join('\n') };
  } finally {
    await held.close();
  }
}

