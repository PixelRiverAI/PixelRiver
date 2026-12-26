// `pixelriver compare <capture> <target> [--at <name>=x,y,w,h[/x,y,w,h]]… [--out sheet.png] [--height N] [--palette <file|hexes>]`: a
// capture-vs-target sheet for the gradeable axes (see ../compare.mts). The sheet and the first line name each axis over
// its limit (overLimits), and both end by saying that the numbers measure colour, not quality. `--at` compares one thing
// in both pictures: its box in pixels of the capture and, after a slash, of the target where it sits elsewhere there. Each
// box gets its median and bright-end colours and its two crops, enlarged, on the sheet (../compare.mts measureBox). Both pictures may be PNG, JPEG, WebP or GIF (../picture.mts: the last three through Chromium). The default sheet goes to .pixelriver/compare/<capture>-vs-<target>.png (git-ignored).
// The numbers are measured at the game's logical height: --height, else a pixel-art game's own (src/core/constants.ts
// VIEW, or art/direction.md "Resolution and on-screen sizes", where a fixed framing also cuts off the letterbox bars).
// The dither and speckle advice is pixel art's only in a pixel-art game or a style that dithers (pixel-tools.mts
// pixelArtGame); the strong-colour share and art/direction.md's reserved signals are measured in both pictures, an
// accent the target holds and the capture has lost (near zero) is called out with advice for the game's technique, and
// one under half the target's is said as lower (fewer on screen, or muted). Saturation and the palette distance are the
// lit pixels' (a near-black background is its own axis), and two frames mostly near-black are said to be so. The
// --height hint and the box-filter warning are pixel art's: a game whose style is drawn on no pixel grid (and dithers
// nothing) gets neither.
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { collectRepeated } from '../args.mts';
import { ACCENT_NEAR, NEAR_BLACK, PALE_NOTE, SHEET_LAST, STRONG, accentChecks, backgroundNote, comparePictures, labOf, measureBox, sheetWithFindings } from '../compare.mts';
import type { Box, NamedBox } from '../compare.mts';
import { encodePng } from '../png.mts';
import { directionAccents, noSignalsLine, pixelArtGame } from '../pixel-tools.mts';
import type { DirectionAccents, PixelArtGame } from '../pixel-tools.mts';
import { CliError, usage } from '../output.mts';
import { toPosix } from '../paths.mts';
import { heldChromium, openChromium, pictureWords, readPicture } from '../picture.mts';
import type { DecodePage, Picture, PictureDeps } from '../picture.mts';
import { findProjectRoot } from '../project.mts';
import { heroRegions, readScenes, sceneOfLead } from '../scene-store.mts';
import { parsePalette } from '../sprite.mts';
import { ensureScratch } from '../services/ledger.mts';
import type { CommandContext } from './index.mts';

/** The command's context: `env` and `deps` are test seams (the environment Playwright is found in, Chromium itself). */
type Ctx = CommandContext & { env?: Record<string, string | undefined>; deps?: PictureDeps };

const USAGE = 'usage: pixelriver compare <capture> <target> [--at <name>=x,y,w,h[/x,y,w,h]]… [--out <sheet.png>] [--height <logical height>] [--palette <file|hexes>] (PNG; a JPEG, WebP or GIF is read by Chromium)';

/** One line for a lossy capture or target: which numbers carry some of the compression, and which read true. */
function lossyLines(pictures: { capture: Picture; target: Picture }): string[] {
  return (['capture', 'target'] as const).filter((side) => pictures[side].lossy).map((side) => `the ${side} is ${pictureWords(pictures[side])}: compression changes single pixels, so its dither, speckle and density numbers carry some of it; brightness, contrast, saturation and the colours read true. A PNG of it, when there is one, measures the look itself`);
}

const f3 = (n: number) => n.toFixed(3);
const signedPct = (rel: number) => `${rel >= 0 ? '+' : ''}${Math.round(rel * 100)}%`;
const pct = (rel: number | null) => (rel === null ? '' : ` (${signedPct(rel)})`);

/** The 3x3 region readout as three lines: capture/target density per region, `!` where the capture is empty and the target busy. */
function regionLines(regions: ReturnType<typeof comparePictures>['regions']) {
  const lines = [];
  for (let row = 0; row < 3; row++) {
    lines.push(`  ${regions.cells.slice(row * 3, row * 3 + 3).map((c) => `${`${c.name} ${f3(c.capture)}/${f3(c.target)}${c.empty ? ' !' : ''}`.padEnd(28)}`).join('').trimEnd()}`);
  }
  return lines;
}

/** Capture speckle this far above the target's is called out: noise added in the game, not detail. */
const SPECKLE_GAP = 0.02;

/**
 * The callout when the capture has clearly more speckle than the target, else nothing: pixel art's words (pixel-art.md)
 * in a pixel-art game, plain ones in a game that is not, and both, said as such, in a game whose kind nothing says.
 */
function speckleLine(capture: number, target: number, art: PixelArtGame) {
  if (capture - target < SPECKLE_GAP) return [];
  const head = `speckle: the capture has ${f3(capture)} against the target's ${f3(target)}`;
  if (art.pixel === false) return [`${head}: more fine grain, noise or per-pixel colour jitter than the look. Take out what the target does not have; objects and materials raise density, noise does not`];
  if (art.pixel === null) return [`${head}: random dots, per-pixel colour jitter or dither over sprites (for pixel art: pixel-art.md section 1, "Detail without noise"; in a style not drawn on a pixel grid, fine grain or noise the look does not have). Take it out where the target has none; objects and materials raise density, noise does not`];
  return [`${head}: random dots, per-pixel colour jitter or dither over sprites. Take it out (pixel-art.md section 1, "Detail without noise"); objects and materials raise density, noise does not`];
}

/**
 * Atlas techniques drawn under a wash, fog, grade or other post pass that can mute an accent: their "accent lost"
 * advice names the post pass. A flat, ink or pixel-art frame mutes nothing that way.
 */
const WASH_TECHNIQUES: ReadonlySet<string> = new Set(['painted-2d', 'media-2d', 'craft', 'retro-3d', 'low-poly', 'voxel', 'toon-3d', 'painted-3d', 'pbr-3d', 'captured', 'sprite-3d']);
const pc2 = (v: number) => `${(v * 100).toFixed(2)}%`;
const signalShown = (a: { hex: string; name: string }) => `${a.hex}${a.name ? ` (${a.name})` : ''}`;
/** What a frame that does not show the thing reads like: the first check before any change. */
const NOT_SHOWN = 'A frame that does not show the thing it marks (a title, no pickup in view) reads the same: check the sheet first';

/** The advice for an accent gone from the capture, by the game's technique (WASH_TECHNIQUES, else plain, else both). */
function goneAdvice(art: PixelArtGame): string {
  const draw = 'where the thing it marks is on screen, draw it in its reserved hex at full saturation and value';
  if (art.technique !== null && WASH_TECHNIQUES.has(art.technique)) return `The look's accent is gone while saturation and palette distance can still match: keep reserved accents out of the wash, fog and desaturation (mask them in the post pass or draw them after it), give them their full saturation and value, and check them edge-on and in shadow. ${NOT_SHOWN}`;
  if (art.technique !== null || art.pixel !== null) return `The look's accent is gone from the frame: ${draw}. ${NOT_SHOWN}`;
  return `The look's accent is gone from the frame: ${draw} (in a painted or 3D game, also keep it out of the post pass's wash, fog and desaturation). ${NOT_SHOWN}`;
}

/**
 * The strong-colour line and, with reserved signals on art/direction.md, their shares (capture/target); a section that
 * gives no hex is said so. "accent lost" calls out a colour signal whose share is near zero against the target's, or a
 * strong-colour share that has collapsed (compare.mts accentVerdict `gone`), with advice for the game's technique; a
 * colour signal under half the target's is "lower" (fewer on screen, or muted: information). A pale hex is information
 * only (PALE_NOTE).
 */
function accentLines(r: Parameters<typeof accentChecks>[0], direction: DirectionAccents | null, art: PixelArtGame): string[] {
  const a = accentChecks(r);
  const lines = [`strong colour (HSV saturation >= ${Math.round(STRONG.sat * 100)}%, value >= ${Math.round(STRONG.val * 100)}%): capture ${pc2(a.strong.capture)}, target ${pc2(a.strong.target)}`];
  if (direction && a.signals.length) {
    const pale = a.signals.some((s) => !s.colour) ? ` (${PALE_NOTE})` : '';
    lines.push(`reserved accents (${direction.page}, Reserved signals; pixels within OKLab ${ACCENT_NEAR} of each hex, capture/target): ${a.signals.map((s) => `${s.hex}${s.name ? ` ${s.name}` : ''} ${pc2(s.capture)}/${pc2(s.target)}${s.colour ? '' : ' pale'}`).join(', ')}${pale}`);
  } else {
    const note = noSignalsLine(direction);
    if (note) lines.push(note);
  }
  const gone = a.signals.filter((s) => s.verdict === 'gone');
  if (a.strong.verdict === 'gone' || gone.length) {
    const what = [a.strong.verdict === 'gone' ? `strong colour ${pc2(a.strong.capture)} against ${pc2(a.strong.target)}` : null, ...gone.map((s) => `${signalShown(s)} ${pc2(s.capture)} against ${pc2(s.target)}`)].filter((s) => s !== null).join('; ');
    lines.push(`accent lost: ${what}. ${goneAdvice(art)}`);
  }
  const lower = a.signals.filter((s) => s.verdict === 'lower');
  if (lower.length) lines.push(`accent lower than the target's: ${lower.map((s) => `${signalShown(s)} ${pc2(s.capture)} against ${pc2(s.target)}`).join('; ')}: fewer of them on screen, or muted (information: compare them on the sheet)`);
  return lines;
}

/** Brightness, contrast or saturation this far from the target's (of 0 to 1) is a different light at a glance. */
const LIGHT_LIMIT = 0.1;
const LIGHT_AXES = ['brightness', 'contrast', 'saturation'] as const;
/** Density this far from the target's, as a share of it, is over the limit (pixelriver-target-art, Grading the game against the target). */
const DENSITY_LIMIT = 0.3;
/** Above this palette distance the palettes visibly differ. */
const PALETTE_LIMIT = 0.15;
const signed3 = (gap: number) => `${gap >= 0 ? '+' : ''}${f3(gap)}`;

/**
 * Each axis over its limit, in a few words with the limit: the ones the text calls out one by one, so a sheet or a log
 * line cannot show the axes that match and leave out the ones that do not. Dither and speckle count only where they are
 * the look's to match (`patterns`: not in a lossy picture, dither not in a game whose style dithers nothing).
 */
function overLimits(r: ReturnType<typeof comparePictures>, patterns: { dither: boolean; speckle: boolean }): string[] {
  const axis = (name: string) => r.axes.find((a) => a.axis === name) ?? { gap: 0, rel: null };
  const density = axis('density');
  const accents = accentChecks(r);
  return [
    ...LIGHT_AXES.filter((name) => Math.abs(axis(name).gap) > LIGHT_LIMIT).map((name) => `${name} ${signed3(axis(name).gap)} (limit ${LIGHT_LIMIT})`),
    // under a hundredth of the frame there is nothing on either side to compare
    ...(density.rel !== null && Math.abs(density.rel) > DENSITY_LIMIT && Math.abs(density.gap) >= 0.01 ? [`density ${signedPct(density.rel)} (limit ${DENSITY_LIMIT * 100}%)`] : []),
    ...(r.paletteDistance > PALETTE_LIMIT ? [`palette distance ${f3(r.paletteDistance)} (limit ${PALETTE_LIMIT})`] : []),
    ...(patterns.dither && Math.abs(axis('dither').gap) >= DITHER_GAP ? [`dither ${signed3(axis('dither').gap)} (limit ${DITHER_GAP})`] : []),
    ...(patterns.speckle && axis('speckle').gap >= SPECKLE_GAP ? [`speckle ${signed3(axis('speckle').gap)} (limit ${SPECKLE_GAP})`] : []),
    ...(r.regions.flagged.length ? [`empty where the target is busy: ${r.regions.flagged.join(', ')}`] : []),
    ...(accents.strong.verdict === 'gone' || accents.signals.some((s) => s.verdict === 'gone') ? ['accent colour lost'] : []),
  ];
}

/** The most boxes one call compares: more do not fit a sheet a person reads. */
const MAX_BOXES = 12;

/** A `--at` value: `<name>=x,y,w,h` in pixels of the capture, and after a slash the box in the target where it differs. */
function parseBox(value: string, i: number): NamedBox {
  const m = /^(?:([\w-]{1,24})=)?([\d,\s]+)(?:\/([\d,\s]+))?$/.exec(value.trim());
  const box = (text: string | undefined): Box | null => {
    const n = (text ?? '').split(',').map((s) => (s.trim() === '' ? NaN : Number(s)));
    return n.length === 4 && n.every(Number.isInteger) && n[2] > 0 && n[3] > 0 ? { x: n[0], y: n[1], width: n[2], height: n[3] } : null;
  };
  const capture = m ? box(m[2]) : null;
  const target = m && m[3] !== undefined ? box(m[3]) : null;
  if (!m || !capture || (m[3] !== undefined && !target)) usage(`--at takes <name>=x,y,w,h in pixels of the capture, and /x,y,w,h after it in pixels of the target where the thing sits elsewhere there: --at shirt=560,200,100,60/600,160,80,60 (got "${value.slice(0, 60)}")`);
  return { name: m[1] ?? `box-${i + 1}`, capture, target };
}

/** The named boxes measured, each refused with its picture's size when it does not lie in it. */
function measureBoxes(boxes: readonly NamedBox[], pictures: { capture: Picture; target: Picture }) {
  return boxes.map((b) => {
    for (const side of ['capture', 'target'] as const) {
      const box = b[side];
      const p = pictures[side];
      if (box && (box.x + box.width > p.width || box.y + box.height > p.height)) usage(`--at ${b.name}: ${box.x},${box.y},${box.width},${box.height} is not inside the ${side}, which is ${p.width}x${p.height}`);
    }
    const m = measureBox(pictures.target, pictures.capture, b);
    return m ?? usage(`--at ${b.name}: the target does not show that place: give its box there after a slash (${b.name}=x,y,w,h/x,y,w,h)`);
  });
}

/** How far a colour of the capture is from the target's, in CIE L* and chroma: a sign and a whole number each. */
function apart(capture: string, target: string): string {
  const lab = (hex: string) => labOf([1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));
  const [c, t] = [lab(capture), lab(target)];
  const sign = (v: number) => `${v >= 0 ? '+' : ''}${Math.round(v)}`;
  return `lightness ${sign(c.L - t.L)}, chroma ${sign(c.C - t.C)}`;
}

/** A line per box: both colours in the capture and the target, and where each box lies. */
function boxLines(boxes: ReturnType<typeof measureBoxes>): string[] {
  const at = (b: Box) => `${b.x},${b.y},${b.width},${b.height}`;
  return boxes.length ? ['boxes, capture | target (bright end: the brightest tenth of the box):', ...boxes.map((b) => `  ${b.name}: median ${b.colours.capture.median} | ${b.colours.target.median} (${apart(b.colours.capture.median, b.colours.target.median)}); bright end ${b.colours.capture.bright} | ${b.colours.target.bright} (${apart(b.colours.capture.bright, b.colours.target.bright)}); at ${at(b.captureRect)} | ${at(b.targetRect)}`)] : [];
}

/** A resample ratio this close to a whole number is one. */
const WHOLE = 0.01;

/**
 * How the target's numbers were read: snapped to the game's colours (--palette), or, for a target box-filtered by a
 * ratio that is not a whole number, a warning that its dither axis counts the blend (a generated target's numbers come
 * with --palette). A game whose style is drawn on no pixel grid and dithers nothing gets no warning: it has no dots
 * or grid for a blend to hide.
 */
function targetLines(m: { target: string; targetRatio: number }, palette: { colours: number[]; source: string; additive?: number } | null, art: PixelArtGame): string[] {
  if (palette) return [`the target measured as the frame would draw it: nearest neighbour at that height, snapped to ${palette.colours.length} colours from ${palette.source}${palette.additive ? ` (${palette.additive} additive light colours left out)` : ''}; the sheet shows it as it is`];
  const ratio = m.targetRatio;
  if (ratio <= 1 || Math.abs(ratio - Math.round(ratio)) <= WHOLE) return [];
  if (art.pixel === false && (art.dither === null || art.dither === 'none')) return [];
  return [`warning: the target is box-filtered by ${ratio.toFixed(2)}x, not a whole number: its dither and speckle axes count the blend, not the look's dots. A generated target (its colours on no palette): --palette art/direction.md measures it as the frame's grid and colours would draw it`];
}

/** Ordered dither this far apart between the capture and the target is called out: the look's patterns differ. */
const DITHER_GAP = 0.03;

/**
 * The callout when the capture's ordered-dither share is clearly off the target's, else nothing. Ordered dither is a
 * pixel-art choice and some other styles' (ps1-horror, pixel-diorama): a game whose style is not drawn on a pixel grid and
 * dithers nothing by default gets the numbers as information (grain, hatching and texture read as ordered patterns);
 * one whose style dithers gets the advice with its default; one whose kind nothing says gets it as pixel art's.
 */
function ditherLine(capture: number, target: number, art: PixelArtGame) {
  if (Math.abs(capture - target) < DITHER_GAP) return [];
  if (art.pixel === false && (art.dither === null || art.dither === 'none')) return [`dither: the capture has ${f3(capture)} ordered patterns against the target's ${f3(target)}: information (${art.why}, with no dither by default: grain, hatching and texture read as ordered patterns here, so there is no dither to match; judge them on the sheet)`];
  const more = capture > target;
  const why = art.pixel === true ? '' : art.pixel === false ? ` (${art.why}, and dithers ${art.dither} by default: its ordered patterns are the look's)` : ' (for pixel art; in a style not drawn on a pixel grid grain, hatching and texture read as ordered patterns, and this is information)';
  return [`dither: the capture has ${f3(capture)} ordered dither against the target's ${f3(target)}: ${more ? 'more patterns than the look (a checker or grid where the target is flat or banded)' : 'flatter than the look (the target lays its gradients, fog and light as ordered patterns)'}. Match the patterns where the target has them (pixelriver pixel stats shows where a frame's dither sits, against its style's band where it has one)${why}`];
}

/**
 * One line when the target is a locked lead: whole-frame numbers can match while its parts miss, so point at the
 * scene's named regions (`pixelriver scene regions`). Null otherwise; never throws.
 */
export function scenePointer(root: string, target: string, capture: string) {
  try {
    const s = sceneOfLead(root, target);
    if (!s) return null;
    const cap = /\s/.test(capture) ? `"${capture}"` : capture;
    let heroes: unknown[] = [];
    try {
      const read = s.exists ? readScenes(root) : null;
      const sc = read ? (read.ok ? read.data : undefined)?.scenes?.[s.id] : null;
      heroes = sc ? heroRegions(sc).map((r) => r.name) : [];
    } catch {
      heroes = [];
    }
    const hero = heroes.length ? `; hero elements ${heroes.join(', ')}: render fidelity is a gap there, judged per technique in the packet's close-up strips` : '';
    const record = s.exists ? `; a review round: pixelriver scene packet ${s.id} (then its workflow.js and pixelriver scene record ${s.id} <packet folder>; a hand review of this capture: pixelriver scene record ${s.id} <review.json> --capture ${cap})` : '';
    return s.regions.length
      ? `named regions of ${s.id} (${s.regions.join(', ')}): pixelriver scene regions ${s.id} --capture ${cap} measures each against the lead (luma, colour, detail, closeness 0-100) and writes crop pairs${hero}${record}`
      : `whole-frame numbers can match while parts miss: name the parts of ${s.id} that matter and measure them at matched scale, pixelriver scene regions ${s.id} --add <name>=x,y,w,h --px --capture ${cap}${record}`;
  } catch {
    return null;
  }
}

/**
 * Two paths name one file: resolved, and without case on Windows and macOS, whose file systems ignore it by default
 * (shared with `pixelriver zoom`).
 */
export function samePath(a: string, b: string) {
  const fold = (p: string) => (process.platform === 'win32' || process.platform === 'darwin' ? path.resolve(p).toLowerCase() : path.resolve(p));
  return fold(a) === fold(b);
}

/** A picture's format, whether its compression loses pixels, and what decoded it. */
const sourceOf = (p: Picture) => ({ format: p.format, lossy: p.lossy, by: p.by });

export async function run({ argv, rawArgv, flags, cwd, env, deps }: Ctx) {
  for (const k of Object.keys(flags)) if (!['at', 'out', 'height', 'palette', 'json', 'cwd', 'help'].includes(k)) usage(`pixelriver compare does not take --${String(k).slice(0, 40)}: it takes --at <name>=x,y,w,h[/x,y,w,h], --out <sheet.png>, --height <logical height>, --palette <file|hexes> and --json`);
  const [capture, target, ...extra] = argv;
  if (!capture || !target || extra.length) usage(USAGE);
  if (flags.out !== undefined && typeof flags.out !== 'string') usage('--out needs a file path');
  let height = null;
  if (flags.height !== undefined) {
    height = Number(flags.height);
    if (!Number.isInteger(height) || height < 60 || height > 2160) usage('--height must be the game\'s logical height in pixels, a whole number from 60 to 2160 (e.g. 360)');
  }
  const given = collectRepeated(rawArgv ?? [], 'at');
  if (flags.at !== undefined && !given.length) usage('--at needs a box: --at <name>=x,y,w,h[/x,y,w,h]');
  if (given.length > MAX_BOXES) usage(`--at: at most ${MAX_BOXES} boxes a call`);
  const boxes = given.map(parseBox);
  let palette = null;
  if (flags.palette !== undefined) {
    const value = flags.palette;
    if (typeof value !== 'string' || !value) usage('--palette needs a file (art/direction.md) or a list of #rrggbb colours');
    else {
      try {
        palette = parsePalette(value, cwd);
      } catch (err) {
        usage(`--palette: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  const root = findProjectRoot(cwd);
  const stem = (f: string) => path.basename(f, path.extname(f)).replace(/[^\w.-]+/g, '-');
  let out;
  if (typeof flags.out === 'string') out = path.resolve(cwd, flags.out);
  else {
    ensureScratch(root);
    out = path.join(root, '.pixelriver', 'compare', `${stem(capture)}-vs-${stem(target)}.png`);
  }
  // the sheet never replaces an image it reads (a locked lead under pixelriver/wiki/art/targets/ is the bar)
  if (samePath(out, path.resolve(cwd, capture))) usage('--out must not be the capture file');
  if (samePath(out, path.resolve(cwd, target))) usage('--out must not be the target file');
  for (const f of [capture, target]) {
    let dir = false;
    try {
      dir = statSync(path.resolve(cwd, f)).isDirectory();
    } catch {
      dir = false; // a missing file is named below
    }
    if (dir) usage(`${toPosix(f)} is a folder: give a picture file`);
  }
  // one Chromium for both pictures, started only for one that is no PNG
  const held = heldChromium<DecodePage>(deps?.browser ?? (() => openChromium(cwd, { env: env ?? process.env })));
  let pictures: { capture: Picture; target: Picture };
  try {
    pictures = {
      capture: await readPicture(path.resolve(cwd, capture), held.open, { shown: toPosix(capture) }),
      target: await readPicture(path.resolve(cwd, target), held.open, { shown: toPosix(target) }),
    };
  } finally {
    await held.close();
  }
  // the comparison's own refusals (a sheet too large to draw) are the user's to read, not a crash
  // the game's reserved signals (art/direction.md) are measured in both; pixel-art advice only for a pixel-art game
  const direction = directionAccents(cwd);
  const accents = direction?.signals ?? [];
  const art = pixelArtGame(cwd);
  const measured = measureBoxes(boxes, pictures);
  const r = (() => {
    try {
      return comparePictures(pictures.capture, pictures.target, { height, root, palette: palette?.colours ?? null, accents });
    } catch (err) {
      if (err instanceof CliError) throw err;
      throw new CliError(err instanceof Error ? err.message : String(err), 1);
    }
  })();
  const lossy = pictures.capture.lossy || pictures.target.lossy;
  const over = overLimits(r, { dither: !lossy && !(art.pixel === false && (art.dither === null || art.dither === 'none')), speckle: !lossy });
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, encodePng(sheetWithFindings(r.sheet, over, measured)));
  const shown = toPosix(path.relative(cwd, out)) || out;
  const m = r.measuredAt;
  const background = backgroundNote(r.capture, r.target);
  const lines = [
    over.length ? `over the limit: ${over.join('; ')}` : `no axis is over its limit (${r.axes.filter((a) => LIGHT_AXES.some((n) => n === a.axis)).map((a) => `${a.axis} ${signed3(a.gap)}`).join(', ')}): the colours are close, which says nothing of the quality`,
    `wrote ${shown}: the capture left, the target right, each with its 8 most common colours below${measured.length ? ', then the crops of each box' : ''}. Open it and list the most visible things the target has and the capture lacks: those come first, the numbers after.`,
    ...boxLines(measured),
    m.source
      ? `measured at ${m.height} px high, the game's logical height (${m.source}): the capture sampled nearest-neighbour, the target box-filtered`
      : `measured at ${m.height} px high (no logical size found${art.pixel === false ? '' : '; for a pixel-art game pass --height <its logical height>, e.g. 360'})`,
    ...targetLines(m, palette, art),
    ...lossyLines(pictures),
    'axis        capture  target   gap',
    ...r.axes.map((a) => `${a.axis.padEnd(11)} ${f3(a.capture)}    ${f3(a.target)}    ${a.gap >= 0 ? '+' : ''}${f3(a.gap)}${a.axis === 'density' ? pct(a.rel) : ''}`),
    `saturation is the lit pixels' (HSV value ${NEAR_BLACK} or more); near-black is the share below that, left out of saturation and the palette distance`,
    `palette distance ${f3(r.paletteDistance)} over the lit colours (0 = the same colours; above 0.15 the palettes visibly differ)`,
    ...(background ? [background] : []),
    'density by region (capture/target; ! = empty here, busy in the target):',
    ...regionLines(r.regions),
    ...(r.regions.flagged.length ? [`empty here, busy in the target: ${r.regions.flagged.join(', ')}: add the objects and materials the target has there (composition)`] : []),
    `capture colours: ${r.capture.palette.map((c) => c.hex).join(' ')}`,
    `target colours:  ${r.target.palette.map((c) => c.hex).join(' ')}`,
    // a near-black background fills the colour lines above: the lit colours are what the palette distance compares
    ...(background ? [`capture lit colours: ${r.capture.litPalette.map((c) => c.hex).join(' ') || 'none'}`, `target lit colours:  ${r.target.litPalette.map((c) => c.hex).join(' ') || 'none'}`] : []),
    // compression alone moves the dither axis by about the callout's own threshold, and it is speckle itself (a lossy
    // capture reads as noisy, a lossy target hides a noisy capture): no callout of either for a lossy picture
    ...(lossy ? [] : [...ditherLine(r.capture.dither, r.target.dither, art), ...speckleLine(r.capture.speckle, r.target.speckle, art)]),
    ...accentLines(r, direction, art),
    "Density counts edges between runs of 2+ pixels: objects and materials. Dither is the share of pixels in an ordered pattern that repeats (the pixel kit's ditherStats where the pattern repeats: a checker, a 25% grid, a Bayer ramp; noise never does): a style's choice, its own axis. Speckle (single pixels, random dots, per-pixel colour jitter that no ordered pattern holds) is noise. An edge beside either does not count, so neither raises density.",
    'Write the gaps that matter to art/direction.md ## Target match (Axis | Gap | Game change); silhouette, composition, lighting direction and UI legibility are judged on the sheet. Matching an offline render pixel for pixel is not the goal, but bare surfaces, flat light, missing contact shadows, repeated textures, empty distance and still scenery are gaps. A hero element (water, fire, smoke, hair: pixelriver scene regions <scene> --hero <region>) is judged technique by technique in its close-up.',
  ];
  const pointer = scenePointer(root, path.resolve(cwd, target), capture);
  if (pointer) lines.push(pointer);
  lines.push(`${SHEET_LAST}: the pictures decide.`);
  return {
    data: {
      sheet: shown, over, measuredAt: m, axes: r.axes, paletteDistance: r.paletteDistance, background, regions: r.regions, capture: r.capture, target: r.target, accents: r.accents, accentChecks: accentChecks(r), pixelArt: art,
      boxes: measured.map(({ name, colours, captureRect, targetRect, capture: c, target: t, closeness }) => ({ name, colours, captureRect, targetRect, capture: c, target: t, closeness })),
      pictures: { capture: sourceOf(pictures.capture), target: sourceOf(pictures.target) },
    },
    text: lines.join('\n'),
  };
}
