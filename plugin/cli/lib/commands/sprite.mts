// `pixelriver sprite check <file.png…> [--palette <file|hexes>] [--json]`
// `pixelriver sprite clean <in.png> --out <out.png> [--size WxH | --fit WxH] [--palette <file|hexes>] [--sample mode|centre]
//   [--merge D] [--cell N|WxH [--offset X,Y]] [--alpha-threshold N] [--json]`
// `pixelriver sprite frames <in.gif> --out <sheet.png> [--cols N] [--json]`: an animated GIF (pixelriver image --out x.gif)
//   as one PNG sprite sheet plus <sheet>.json with the frame size, layout and per-frame durations.
// The pixel-art self-check and image-model cleanup of pixelriver-target-art references/pixel-art.md (sections 8 and 9).
// check exits 1 on semi-transparent or off-palette pixels and, in a project, warns about sprites whose provenance
// records no palette snap. clean trims model output to its subject first (a flat background around it turns
// transparent); it refuses (exit 1, nothing written) when the grid gives a native size other than --size (regenerate,
// or --fit: a whole-number cell from the subject, recorded; never a rescale by hand). In a project, clean records the
// output's provenance from the input's: the steps, the --fit factor, a forced cell and the palette (a structured
// field). See ../sprite.mts.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { decodeGif, sheetFromFrames } from '../gif.mts';
import { errorCode, errorMessage, field } from '../guards.mts';
import { decodePng, encodePng } from '../png.mts';
import { CliError, count as countOf, usage } from '../output.mts';
import { toPosix } from '../paths.mts';
import { PROJECT_FILE, findProjectRoot } from '../project.mts';
import { sameFile } from '../same-file.mts';
import { assetRelPath, deriveAssetMeta, readAllAssetMeta } from '../services/provenance.mts';
import {
  ALPHA_THRESHOLD, DEFAULT_MERGE, MAX_CELL_RATIO, checkSprite, cleanSprite, clearBackground, cropFrame, detectGrid, fitCell, isNoisy, padFrame, parsePalette, setColours, subjectBox, summarizeGrid,
} from '../sprite.mts';
import type { GridSummary, SpriteCheck } from '../sprite.mts';
import type { CommandContext } from './index.mts';

const GLOBAL_FLAGS = Object.freeze(['json', 'cwd', 'help']);
const FLAGS = Object.freeze({
  check: ['palette'],
  clean: ['out', 'size', 'fit', 'palette', 'sample', 'merge', 'cell', 'offset', 'alpha-threshold'],
  frames: ['out', 'cols'],
});
const USAGE = {
  check: 'pixelriver sprite check <file.png…> [--palette <file|hexes>] [--json]',
  clean: 'pixelriver sprite clean <in.png> --out <out.png> [--size WxH | --fit WxH] [--palette <file|hexes>] [--sample mode|centre] [--merge D] [--cell N|WxH [--offset X,Y]] [--alpha-threshold N]',
  frames: 'pixelriver sprite frames <in.gif> --out <sheet.png> [--cols N]',
};
export const FORCED_SOFT = 'forced cell on a soft image: this is a downsample; check at 1x';
export const FORCED_NATIVE = 'forced cell on an image with no pixel grid of its own: this is a downsample; check at 1x';

type Frame = { width: number; height: number; data: Uint8Array };
type Palette = ReturnType<typeof parsePalette>;
type Grid = ReturnType<typeof detectGrid>;
/** The grid a clean reports: summarizeGrid's, plus what clean adds (the --fit factor, and the grid it overrode). */
type CleanGrid = GridSummary & { factor?: number; detected?: CleanGrid };
/** The part of the frame a grid is read on, and where that part lies on the input. */
type Region = { frame: Frame; origin: number[] };
/** The palette as the provenance record keeps it. */
type PaletteField = { source: string; colours: number };
/** A flag that a sprite subcommand takes: each one takes a value. */
type ValueFlag = 'palette' | 'out' | 'size' | 'fit' | 'sample' | 'merge' | 'cell' | 'offset' | 'alpha-threshold' | 'cols';
/** ctx.flags once checkFlags has passed them: a value flag that is given is a string. */
type Flags = Record<string, string | boolean> & Partial<Record<ValueFlag, string>>;
type Rel = (f: string) => string;
type Read = (f: string) => { file: string; frame: Frame };
type RecordData = { record: string; from: string; palette: PaletteField | null | undefined; pages: unknown };

const isSub = (s: string | undefined): s is keyof typeof FLAGS => s !== undefined && Object.hasOwn(FLAGS, s);

const n0 = (v: number) => v.toLocaleString('en-US');
const wh = (v: number[]) => v.join('x');

/** @param ctx */
export async function run(ctx: CommandContext) {
  const [sub, ...files] = ctx.argv;
  if (!isSub(sub)) usage(`Usage:\n  ${USAGE.check}\n  ${USAGE.clean}\n  ${USAGE.frames}`);
  checkFlags(sub, ctx.flags);
  // a path inside the working folder is shown relative to it, any other path in full
  const rel: Rel = (f) => {
    const r = path.relative(ctx.cwd, f);
    return toPosix(r && !r.startsWith('..') && !path.isAbsolute(r) ? r : f);
  };
  const read: Read = (f) => {
    const file = path.resolve(ctx.cwd, f);
    try {
      return { file, frame: decodePng(readFileSync(file)) };
    } catch (err) {
      throw new CliError(`${f}: ${errorCode(err) === 'ENOENT' ? 'no such file' : errorMessage(err)}`, 1);
    }
  };
  let palette: Palette | undefined;
  if (typeof ctx.flags.palette === 'string') {
    try {
      palette = parsePalette(ctx.flags.palette, ctx.cwd);
    } catch (err) {
      usage(err instanceof Error ? err.message : String(err));
    }
  }
  const root = findProjectRoot(ctx.cwd);
  const project = existsSync(path.join(root, PROJECT_FILE)) ? root : null;
  if (sub === 'frames') return frames(files, ctx.flags, { rel, cwd: ctx.cwd, project });
  return sub === 'check' ? check(files, { read, rel, palette, project }) : clean(files, ctx.flags, { read, rel, palette, cwd: ctx.cwd, project });
}

/** Refuses a flag the subcommand does not take and a flag given without a value (the global flags are not checked). */
function checkFlags(sub: keyof typeof FLAGS, flags: Record<string, string | boolean>): asserts flags is Flags {
  for (const [name, value] of Object.entries(flags)) {
    if (GLOBAL_FLAGS.includes(name)) continue;
    if (!FLAGS[sub].includes(name)) usage(`pixelriver sprite ${sub} does not take --${name}. Usage: ${USAGE[sub]}`);
    if (typeof value !== 'string') usage(`--${name} needs a value`);
  }
}

/**
 * `sprite frames`: decode an animated GIF and write its frames as one PNG sheet (left to right, --cols per row, default
 * one row) and <sheet>.json (frame size, layout, per-frame durations, loop). In a project the sheet's provenance is
 * made from the GIF's (pixelriver image recorded it).
 */
async function frames(files: string[], flags: Flags, { rel, cwd, project }: { rel: Rel; cwd: string; project: string | null }) {
  if (files.length !== 1) usage(`Usage: ${USAGE.frames}`);
  if (typeof flags.out !== 'string' || !flags.out.trim()) usage(`--out <sheet.png> is required. Usage: ${USAGE.frames}`);
  const outFile = path.resolve(cwd, flags.out);
  if (path.extname(outFile).toLowerCase() !== '.png') usage('--out is the sheet: a .png file');
  let cols: number | undefined;
  if (flags.cols !== undefined) {
    cols = Number(flags.cols);
    if (!Number.isInteger(cols) || cols < 1) usage('--cols must be a whole number of at least 1');
  }
  const file = path.resolve(cwd, files[0]);
  let gif: ReturnType<typeof decodeGif>;
  try {
    gif = decodeGif(readFileSync(file));
  } catch (err) {
    throw new CliError(`${files[0]}: ${errorCode(err) === 'ENOENT' ? 'no such file' : errorMessage(err)}`, 1);
  }
  let sheet: ReturnType<typeof sheetFromFrames>;
  try {
    sheet = sheetFromFrames(gif.frames, gif.width, gif.height, { cols });
  } catch (err) {
    throw new CliError(err instanceof Error ? err.message : String(err), 1);
  }
  mkdirSync(path.dirname(outFile), { recursive: true });
  writeFileSync(outFile, encodePng(sheet));
  // a delay under 20 ms (0 or 10) is played at 100 ms by browsers: the sheet's durations say what the GIF looked like
  const durationsMs = gif.frames.map((f) => (f.delayMs < 20 ? 100 : f.delayMs));
  const notes = [];
  if (gif.frames.some((f) => f.delayMs < 20)) notes.push(`${countOf(gif.frames.filter((f) => f.delayMs < 20).length, 'frame')} ${gif.frames.filter((f) => f.delayMs < 20).length === 1 ? 'has' : 'have'} a delay under 20 ms, which browsers play at 100 ms: written as 100 ms`);
  const info = {
    image: path.basename(outFile),
    from: path.basename(file),
    frameWidth: gif.width,
    frameHeight: gif.height,
    frames: gif.frames.length,
    cols: sheet.cols,
    rows: sheet.rows,
    durationsMs,
    loop: gif.loop === 0 ? 'forever' : gif.loop === null ? 'once' : gif.loop,
  };
  const jsonFile = outFile.slice(0, -path.extname(outFile).length) + '.json';
  if (existsSync(jsonFile)) notes.push(`${rel(jsonFile)} was there already and was replaced`);
  writeFileSync(jsonFile, JSON.stringify(info, null, 2) + '\n');
  const prov = await record(project, file, outFile, {
    rel,
    processing: `pixelriver sprite frames: the ${gif.frames.length} frames of ${rel(file)} (${gif.width}x${gif.height} each) laid out as a ${sheet.cols}x${sheet.rows} sheet`,
  });
  const total = durationsMs.reduce((a, b) => a + b, 0);
  const lines = [
    `${rel(outFile)}: ${gif.frames.length} frames of ${gif.width}x${gif.height} in ${countOf(sheet.cols, 'column')} x ${countOf(sheet.rows, 'row')} (${sheet.width}x${sheet.height}); ${total} ms per loop (${[...new Set(durationsMs)].join('/')} ms a frame), loop ${info.loop}`,
    `frame data: ${rel(jsonFile)}`,
    ...(prov.data ? [`provenance: ${prov.data.record} (made from ${prov.data.from})`] : []),
    ...[...notes, ...prov.notes].map((x) => `note: ${x}`),
  ];
  return { data: { sheet: toPosix(outFile), json: toPosix(jsonFile), ...info, ...(prov.data ? { provenance: prov.data } : {}), notes: [...notes, ...prov.notes] }, text: lines.join('\n') };
}

/** The project path of a file inside the project, else null. */
function inProject(root: string, file: string) {
  try {
    return assetRelPath(root, file);
  } catch {
    return null;
  }
}

// --- check --------------------------------------------------------------------------------------------------------

/**
 * Which checked sprites record no palette snap in provenance: a record without a `palette` field or with
 * `palette: null`, or no record at all. Code-made art (an `agent.*` capability) is drawn from the ramps and needs no
 * snap. Only files inside the project count; null when there are none.
 */
function paletteRecords(project: string | null, files: string[]) {
  if (!project) return null;
  const inside = files.map((f) => inProject(project, f)).filter((f): f is string => Boolean(f));
  if (!inside.length) return null;
  const records = new Map(readAllAssetMeta(project).map((r) => [r.asset, r]));
  const noPalette = [];
  const noRecord = [];
  for (const asset of inside) {
    const rec = records.get(asset);
    if (!rec) noRecord.push(asset);
    else if (!rec.palette && !String(rec.capability ?? '').startsWith('agent.')) noPalette.push(asset);
  }
  return { checked: inside.length, noPalette, noRecord };
}

function check(files: string[], { read, rel, palette, project }: { read: Read; rel: Rel; palette: Palette | undefined; project: string | null }) {
  if (!files.length) usage(`Usage: ${USAGE.check}`);
  const sprites = files.map((f) => {
    const { file, frame } = read(f);
    return { file, frame, report: checkSprite(frame, { palette: palette?.colours }) };
  });
  const results = sprites.map(({ file, report }) => ({ file: rel(file), ...report }));
  const ok = results.every((r) => r.ok);
  const lines = results.flatMap(renderCheck);
  let set;
  if (sprites.length > 1) {
    set = setColours(sprites.map((s) => s.frame));
    lines.push(`set: ${n0(set)} colours across ${sprites.length} sprites`);
  }
  if (palette) lines.push(`palette: ${palette.colours.length} colours from ${palette.source}${palette.additive ? ` (${palette.additive} additive light colours left out: they are added to a frame, never placed)` : ''}`);
  const prov = paletteRecords(project, sprites.map((s) => s.file));
  if (prov && (prov.noPalette.length || prov.noRecord.length)) {
    const list = (l: string[]) => l.slice(0, 6).join(', ') + (l.length > 6 ? ', …' : '');
    const parts = [...(prov.noPalette.length ? [list(prov.noPalette)] : []), ...(prov.noRecord.length ? [`no provenance record: ${list(prov.noRecord)}`] : [])];
    lines.push(`warning: ${prov.noPalette.length + prov.noRecord.length} of ${countOf(prov.checked, 'sprite')} record no palette snap in provenance (${parts.join('; ')}): clean each with pixelriver sprite clean --palette <its subset of the art/direction.md ramps>, which records the snap (pixel-art.md section 4; a record from before PixelRiver 0.3.0 says it only in prose)`);
  }
  lines.push(ok ? 'OK' : 'PROBLEMS: fix them (pixel-art.md section 3: hard sprite edges, colours from the ramps)');
  return {
    data: {
      ok,
      files: results,
      ...(set !== undefined ? { setColours: set } : {}),
      ...(palette ? { palette: { colours: palette.colours.length, source: palette.source, ...(palette.additive ? { additiveLeftOut: palette.additive } : {}) } } : {}),
      ...(prov ? { provenance: prov } : {}),
    },
    text: lines.join('\n'),
    exitCode: ok ? 0 : 1,
  };
}

const sample = (list: Array<{ hex: string; pixels: number; at: number[] }>, key: 'pixels') => list.slice(0, 8).map((c) => `${c.hex} ×${c[key]} at ${c.at.join(',')}`).join(', ') + (list.length > 8 ? ', …' : '');

function renderCheck(r: SpriteCheck & { file: string }) {
  const lines = [`${r.file}: ${r.width}x${r.height}, ${n0(r.pixels.visible)} visible pixels, ${n0(r.pixels.transparent)} transparent`];
  lines.push(`  colours: ${n0(r.colours)}; on only 1-2 pixels: ${n0(r.rare.count)}${r.rare.count ? ` (${sample(r.rare.list, 'pixels')})` : ''}`);
  lines.push(`  semi-transparent pixels: ${n0(r.pixels.semiTransparent)}${r.pixels.semiTransparent ? ' (should be 0)' : ''}`);
  if (r.palette) lines.push(`  outside the palette: ${n0(r.palette.offPixels)} pixels in ${n0(r.palette.offColours)} colours${r.palette.offColours ? ` (${r.palette.list.slice(0, 8).map((c) => `${c.hex} ×${c.pixels} at ${c.at.join(',')}, nearest ${c.nearest}`).join('; ')}${r.palette.offColours > 8 ? '; …' : ''})` : ''}`);
  lines.push(`  pixel grid: ${r.grid.method === 'exact' ? `${r.grid.cell.join('x')} px blocks (native ${r.grid.native.join('x')})` : '1 px (no exact upscale found)'}`);
  for (const p of r.problems) lines.push(`  problem: ${p}`);
  for (const w of r.warnings) lines.push(`  warning: ${w}`);
  return lines;
}

// --- clean --------------------------------------------------------------------------------------------------------

/** "4", "4.8" or "4x5.5" → [w, h]. */
function pair(name: string, value: string, sep: string): [number, number] {
  const parts = value.split(sep === 'x' ? /x/i : sep).map(Number);
  if (parts.length === 1) parts.push(parts[0]);
  if (parts.length !== 2 || !parts.every((v) => Number.isFinite(v) && v >= 0)) usage(`--${name} must look like ${sep === 'x' ? 'N or WxH' : 'X,Y'}`);
  const [w, h] = parts;
  return [w, h];
}

/** How the subject sits on the canvas, for messages: "subject 88x88 on a 1024x1024 canvas", or "88x88" when it fills it. */
const where = (box: { width: number; height: number }, frame: Frame) => (box.width !== frame.width || box.height !== frame.height ? `subject ${box.width}x${box.height} on a ${frame.width}x${frame.height} canvas` : `${frame.width}x${frame.height}`);

function parseClean(files: string[], flags: Flags) {
  if (files.length !== 1 || typeof flags.out !== 'string') usage(`Usage: ${USAGE.clean}`);
  const asked = flags.sample === undefined ? 'mode' : flags.sample === 'center' ? 'centre' : flags.sample;
  if (asked !== 'mode' && asked !== 'centre') usage('--sample must be mode (the most common colour of each cell) or centre');
  const sampleMode: 'mode' | 'centre' = asked === 'mode' ? 'mode' : 'centre';
  const mergeFlag = flags.merge === undefined ? null : Number(flags.merge);
  if (mergeFlag !== null && (!Number.isFinite(mergeFlag) || mergeFlag < 0 || mergeFlag > 1)) usage('--merge must be an OKLab distance from 0 (off) to 1, e.g. 0.03');
  const alphaThreshold = flags['alpha-threshold'] === undefined ? ALPHA_THRESHOLD : Number(flags['alpha-threshold']);
  if (!Number.isInteger(alphaThreshold) || alphaThreshold < 1 || alphaThreshold > 255) usage('--alpha-threshold must be an integer from 1 to 255');
  const size = flags.size === undefined ? null : pair('size', flags.size, 'x');
  if (size && !size.every((v) => Number.isInteger(v) && v >= 1)) usage('--size must look like 32x48');
  const fit = flags.fit === undefined ? null : pair('fit', flags.fit, 'x');
  if (fit && !fit.every((v) => Number.isInteger(v) && v >= 1 && v <= 4096)) usage('--fit must look like 18x24 (the sprite size in pixels)');
  const cell = flags.cell === undefined ? null : pair('cell', flags.cell, 'x');
  if (cell && !cell.every((v) => v >= 1)) usage('--cell must be at least 1 pixel');
  if (flags.offset !== undefined && !cell) usage('--offset goes with --cell');
  if (fit && (size || cell)) usage('--fit picks its own whole-number cell for that size: leave out --size and --cell');
  const offset = flags.offset === undefined ? null : pair('offset', flags.offset, ',');
  return { out: flags.out, sampleMode, mergeFlag, alphaThreshold, size, fit, cell, offset };
}

/** The grid of a region: --cell (an --offset is read on the input as you see it, so it moves with a trimmed region), else detected. */
function gridOf({ frame, origin }: Region, { cell, offset, noisy }: { cell: [number, number] | null; offset: [number, number] | null; noisy: boolean }) {
  if (!cell) return detectGrid(frame, { approximate: noisy });
  const wrap = (o: number, from: number, size: number) => (((o - from) % size) + size) % size;
  const off: [number, number] | undefined = offset ? [wrap(offset[0], origin[0], cell[0]), wrap(offset[1], origin[1], cell[1])] : undefined;
  return detectGrid(frame, { cell, offset: off });
}

const sameSize = (native: number[], size: number[]) => native[0] === size[0] && native[1] === size[1];

async function clean(files: string[], flags: Flags, { read, rel, palette, cwd, project }: { read: Read; rel: Rel; palette: Palette | undefined; cwd: string; project: string | null }) {
  const opts = parseClean(files, flags);
  if (palette && opts.mergeFlag !== null) usage('--merge applies without --palette (with one, every colour snaps to the palette)');
  const { sampleMode, alphaThreshold, size, fit, cell, offset } = opts;

  const { file, frame } = read(files[0]);
  const outFile = path.resolve(cwd, opts.out);
  if (sameFile(outFile, file)) usage('--out must not be the input file: keep the original');

  const noisy = isNoisy(frame);
  // merging is for model jitter: deliberate close colours in native art stay apart unless --merge says otherwise
  const merge = opts.mergeFlag ?? (noisy ? DEFAULT_MERGE : 0);
  // model output (noisy) and --fit are about the subject, not the canvas it was drawn on; a clean or native image
  // keeps its canvas (animation frames share one) unless only the subject gives the --size asked for
  const box = subjectBox(frame, { alphaThreshold });
  const cut = box.width !== frame.width || box.height !== frame.height;
  // a subject found against a flat background loses that background, so no opaque matte is cropped with it (on the
  // whole canvas the background stays, and the clean says so)
  const matte = box.by === 'background' ? clearBackground(frame) : null;
  const subject: Region | null = cut ? { frame: cropFrame(matte?.frame ?? frame, box), origin: [box.x, box.y] } : null;
  const canvas: Region = { frame, origin: [0, 0] };
  let use: Region = subject && (noisy || fit) ? subject : canvas;
  let region = use.frame;
  const notes = [];
  let grid: Grid;
  let summary: CleanGrid;
  let forced: string | null = null;
  if (fit) {
    // --fit WxH: one whole-number cell from subject/target, the subject padded to whole cells (bottom-aligned)
    const k = fitCell([region.width, region.height], fit);
    const [pw, ph] = [Math.ceil(region.width / k) * k, Math.ceil(region.height / k) * k];
    region = padFrame(region, pw, ph, Math.floor((pw - region.width) / 2), ph - region.height);
    grid = detectGrid(region, { cell: [k, k], offset: [0, 0] });
    summary = { ...summarizeGrid(grid), method: 'fit', factor: k };
    notes.push(`--fit ${wh(fit)}: ${where(box, frame)} at ${k}x${k} px cells (factor ${k}), ${wh(summary.native)} bottom-aligned on ${wh(fit)}: a whole-number downsample; check it at 1x beside the original`);
  } else {
    grid = gridOf(use, { cell, offset, noisy });
    summary = summarizeGrid(grid);
    // a forced cell where detection finds no grid is a downsample, not a grid read
    if (cell && !summarizeGrid(detectGrid(region, { approximate: noisy })).method) forced = noisy ? FORCED_SOFT : FORCED_NATIVE;
  }
  if (!summary.method && noisy && !cell && !fit) {
    const rejected = summary.rejected ? `: its grid estimate (${wh(summary.rejected)} px cells) is not square, so it is repeating content, not pixels` : '';
    throw new CliError(`${rel(file)}: ${where(box, frame)}: no pixel grid found in this noisy image (model output?)${rejected}, so there is no native size to write`, 1, {
      grid: summary,
      subject: box,
      canvas: [frame.width, frame.height],
      error: { code: 'no-pixel-grid', fix: `look at it enlarged (pixelriver zoom ${rel(file)}): if you can see the pixel cells, pass their size (--cell N, or WxH) and --offset X,Y; to make a sprite of a given size, --fit WxH (a whole-number downsample, recorded); otherwise regenerate stating the art-pixel block size, or use a pixel-art service (pixelriver services suggest --need pixel-art)` },
    });
  }
  if (size && !sameSize(summary.native, size)) {
    // an approximate grid that misses the size by a few cells is fitted to it (the estimate is that rough); else the
    // other region (the whole canvas, or the subject alone) is tried; anything else is a different drawing: never rescale
    const near = summary.method === 'approximate' && summary.native.every((v, i) => Math.abs(v - size[i]) <= Math.max(1, Math.round(size[i] * 0.03)));
    const other = !near && subject ? (use === subject ? canvas : subject) : null;
    const otherGrid = other ? gridOf(other, { cell, offset, noisy }) : null;
    const alt = otherGrid ? summarizeGrid(otherGrid) : null;
    if (near) {
      notes.push(`the approximate grid gave ${wh(summary.native)}; fitted to the ${wh(size)} you asked for`);
      grid = detectGrid(region, { count: size });
      summary = { ...summarizeGrid(grid), detected: summary };
    } else if (other && otherGrid && alt?.method && sameSize(alt.native, size)) {
      notes.push(`the ${use === subject ? 'subject' : 'canvas'}'s grid gives ${wh(summary.native)}; the ${other === subject ? 'subject alone' : 'whole canvas'} gives the ${wh(size)} you asked for, so that was cleaned`);
      use = other;
      region = other.frame;
      grid = otherGrid;
      summary = alt;
      if (cell) forced = summarizeGrid(detectGrid(region, { approximate: noisy })).method ? null : noisy ? FORCED_SOFT : FORCED_NATIVE;
    } else {
      const what = summary.method ? `its pixel grid (${summary.method}, ${wh(summary.cell)} px cells) gives a native size of ${wh(summary.native)}` : 'it has no pixel grid';
      throw new CliError(`${rel(file)}: ${where(box, frame)}: ${what}, not the ${wh(size)} you asked for; rescaling by hand would blend or drop pixels`, 1, {
        grid: summary,
        subject: box,
        canvas: [frame.width, frame.height],
        error: { code: 'native-size-mismatch', fix: `regenerate (name the size and the art-pixel block size in the prompt), or let --fit ${wh(size)} pick a whole-number cell from the subject (recorded in provenance); never rescale by hand. If the grid was misread, pass --cell N and --offset X,Y` },
      });
    }
  }
  if (forced) notes.push(forced);
  if (!summary.method) notes.push('no pixel grid larger than 1 px: written at its own size (colours and alpha cleaned)');
  if (summary.method === 'approximate' && Math.max(...summary.cell) > 1.15 * Math.min(...summary.cell)) {
    notes.push(`the model drew non-square pixels (${wh(summary.cell)} px; more than ${MAX_CELL_RATIO}x apart is rejected), so the sprite comes out stretched: regenerate, or pass --cell if you can see square cells`);
  }
  const trimmed = use === subject;
  if (trimmed && !fit) notes.push(`trimmed to the subject (${box.by === 'alpha' ? 'its opaque pixels' : 'unlike the flat background'}) before the grid and the size check`);
  if (trimmed && matte?.cleared) notes.push(`the flat ${matte.background} background around the subject was made transparent; check its outline at 1x, and generate sprites with a transparent background where the tool can (pixelriver image --transparent)`);
  // the whole canvas was cleaned, so its flat background is in the output, opaque (right for a tile or a backdrop)
  const kept = !trimmed && matte?.background ? matte.background : null;
  // --fit trims to the subject and clears the background, but goes without --size and --cell, and --offset goes with
  // --cell (parseClean): the step drops each one given
  const drop = [size ? '--size' : '', cell ? '--cell' : '', offset ? '--offset' : ''].filter(Boolean);
  const dropped = drop.length > 1 ? `${drop.slice(0, -1).join(', ')} and ${drop[drop.length - 1]}` : drop.join('');
  const fitStep = cut ? `${dropped ? `drop ${dropped}, then pass` : 'pass'} --fit ${size ? wh(size) : 'WxH'} (the sprite size: trims to the subject and clears the background), or ` : '';
  if (kept) notes.push(`the flat ${kept} background was kept (opaque): a clean image keeps its whole canvas. If this is a sprite (not a tile or a backdrop), it needs a transparent background: ${fitStep}export or generate it with a transparent background (pixelriver image --transparent) and clean again`);
  const { frame: native, report } = cleanSprite(region, grid, { sample: sampleMode, palette: palette?.colours, merge, alphaThreshold });
  const cleaned = fit ? padFrame(native, fit[0], fit[1], Math.floor((fit[0] - native.width) / 2), fit[1] - native.height) : native;
  mkdirSync(path.dirname(outFile), { recursive: true });
  writeFileSync(outFile, encodePng(cleaned));
  const after = checkSprite(cleaned, { palette: palette?.colours });
  const paletteField: PaletteField | null = palette ? { source: paletteSource(project, cwd, palette.source), colours: palette.colours.length } : null;
  const processing = processingText({ box, frame, summary, fit, forced, palette: paletteField, sampleMode, alphaThreshold, trimmed, matte: trimmed ? matte : null });
  const prov = await record(project, file, outFile, { rel, palette: paletteField, processing });

  const data = {
    in: rel(file),
    out: rel(outFile),
    from: [frame.width, frame.height],
    subject: box,
    trimmed,
    ...(trimmed && matte?.cleared ? { background: { colour: matte.background, cleared: true } } : kept ? { background: { colour: kept, cleared: false } } : {}),
    size: [cleaned.width, cleaned.height],
    grid: summary,
    ...(fit ? { fit: { size: fit, factor: summary.factor, native: summary.native } } : {}),
    ...(forced ? { forcedCell: true } : {}),
    ...report,
    ...(palette ? { palette: { source: palette.source, ...report.palette } } : {}),
    check: { colours: after.colours, rare: after.rare.count, semiTransparent: after.pixels.semiTransparent, ...(after.palette ? { offPixels: after.palette.offPixels } : {}) },
    provenance: prov.data,
    notes: [...notes, ...prov.notes],
  };
  const g = summary;
  const lines = [
    `${data.in}: ${frame.width}x${frame.height}${subject ? `, subject ${box.width}x${box.height} at ${box.x},${box.y}` : ''}`,
    `  pixel grid: ${g.method === 'fit' ? `fit, ${g.factor}x${g.factor} px cells` : g.method ? `${g.method}${g.borrowed ? ` (${g.borrowed} borrowed)` : ''}, ${wh(g.cell)} px cells at offset ${g.offset.join(',')}${g.score.some((s) => s !== null) ? ` (score ${g.score.join(', ')})` : ''}` : 'none (1 px)'}`,
    `  native size: ${native.width}x${native.height}${fit ? ` on a ${wh(fit)} canvas` : ''}, one colour per cell (${sampleMode === 'mode' ? 'most common' : 'centre'})`,
    palette && report.palette
      ? `  colours: ${n0(report.colours.sampled)} sampled, snapped to ${palette.colours.length} palette colours from ${palette.source} (${n0(report.palette.cellsChanged)} cells changed, largest move ${report.palette.maxDistance}${report.palette.farCount ? `; ${report.palette.farCount} colours were far from every palette colour, e.g. ${report.palette.far.slice(0, 4).map((f) => `${f.hex}→${f.nearest}`).join(', ')}: is a ramp missing? Add one on art/direction.md` : ''})`
      : `  colours: ${n0(report.colours.sampled)} sampled, ${n0(report.colours.written)} written${merge > 0 ? ` (near-identical merged, OKLab ${merge})` : ''}; no palette snap: pass --palette <ramps> so the set shares one palette (pixel-art.md section 4)`,
    `  alpha: 1-bit at ${alphaThreshold}; ${n0(report.alpha.transparentCells)} transparent cells${report.alpha.semiTransparentIn ? `; the input had ${n0(report.alpha.semiTransparentIn)} semi-transparent pixels` : ''}`,
    ...data.notes.map((x) => `  note: ${x}`),
    `wrote ${data.out}: ${cleaned.width}x${cleaned.height}, ${n0(after.colours)} colours (${n0(after.rare.count)} on only 1-2 pixels)${after.palette ? `, ${n0(after.palette.offPixels)} pixels outside the palette` : ''}`,
    ...(prov.data ? [`provenance: ${prov.data.record} (made from ${prov.data.from}; palette: ${paletteField ? `${paletteField.colours} colours from ${paletteField.source}` : 'none'})`] : []),
    `Look at it enlarged next to the original (pixelriver zoom ${data.out}; pixel-art.md section 8) and record these steps under Integration on the asset page.`,
  ];
  return { data, text: lines.join('\n') };
}

/** A palette file inside the project as its project path (the page or file the ramps came from), else as typed. */
function paletteSource(project: string | null, cwd: string, source: string) {
  if (source === 'inline' || !project) return source;
  return inProject(project, path.resolve(cwd, source)) ?? toPosix(source);
}

/** The processing line the output's provenance record keeps: every step that changed the pixels. */
function processingText({ box, frame, summary, fit, forced, palette, sampleMode, alphaThreshold, trimmed, matte }: {
  box: { x: number; y: number; width: number; height: number }; frame: Frame; summary: CleanGrid; fit: number[] | null; forced: string | null; palette: PaletteField | null;
  sampleMode: string; alphaThreshold: number; trimmed: boolean; matte: { cleared: number; background: string | null } | null;
}) {
  const steps = [];
  if (trimmed) steps.push(`trimmed to the subject ${box.width}x${box.height} at ${box.x},${box.y} of ${frame.width}x${frame.height}`);
  if (matte?.cleared) steps.push(`flat ${matte.background} background made transparent`);
  if (fit) steps.push(`--fit ${wh(fit)}: ${summary.factor}x${summary.factor} px cells (factor ${summary.factor}), ${wh(summary.native)} bottom-aligned`);
  else if (summary.method) steps.push(`${summary.method} grid, ${wh(summary.cell)} px cells at offset ${summary.offset.join(',')}, native ${wh(summary.native)}`);
  else steps.push('no pixel grid (1 px)');
  if (forced) steps.push(forced.replace(': this is a downsample; check at 1x', ' (a downsample)'));
  steps.push(`${sampleMode === 'mode' ? 'most common' : 'centre'} colour per cell`);
  steps.push(palette ? `snapped to ${palette.colours} colours from ${palette.source}` : 'no palette snap');
  steps.push(`1-bit alpha at ${alphaThreshold}`);
  return `pixelriver sprite clean: ${steps.join('; ')}`;
}

/**
 * In a project, the output's provenance record made from the input's (deriveAssetMeta, with the palette as a field),
 * then the asset pages' record blocks refreshed. Never fails the clean: a missing source record or an output outside
 * the project becomes a note naming the fix.
 */
async function record(project: string | null, file: string, outFile: string, { rel, palette, processing }: { rel: Rel; palette?: PaletteField | null; processing: string }): Promise<{ data: RecordData | null; notes: string[] }> {
  if (!project) return { data: null, notes: [] };
  let r: ReturnType<typeof deriveAssetMeta>;
  try {
    r = deriveAssetMeta(project, file, outFile, { processing, palette });
  } catch (err) {
    if (field(field(field(err, 'details'), 'error'), 'code') === 'provenance-missing') {
      return { data: null, notes: [`${rel(file)} has no provenance record, so ${rel(outFile)} got none: record the source (pixelriver provenance add <in.png> --source <capability> --how "<how it was made>"), then run this clean again`] };
    }
    return { data: null, notes: [`no provenance record written: ${String(field(err, 'message') ?? err).split('\n')[0]}`] };
  }
  const { refreshAssetBlocks } = await import('../wiki-records.mts');
  const pages = await refreshAssetBlocks(project);
  return { data: { record: toPosix(path.relative(project, r.record)), from: r.from, palette, pages }, notes: [] };
}
