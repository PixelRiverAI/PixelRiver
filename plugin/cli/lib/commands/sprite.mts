// `pixelriver sprite check <file.png…> [--palette <file|hexes>] [--json]`, and with `--frames <sheet.json> [--count N]
//   [--size WxH]` a clip: its frame data against the sheet and what was asked, its frames' drift and loop seam.
// `pixelriver sprite clean <in.png> --out <out.png> [--size WxH | --fit WxH] [--palette <file|hexes>]
//   [--anchor bottom|centre] [--sample mode|centre] [--merge D] [--cell N|WxH [--offset X,Y]] [--alpha-threshold N]
//   [--near fit|refuse] [--json]`
// `pixelriver sprite frames <in.gif | strip.png | frame.png…> --out <sheet.png> [--count N] [--size WxH | --fit WxH]
//   [--palette …] [--anchor bottom|ground|centre|keep] [--cut gutters|cells] [--cell N] [--frame-ms N] [--cols N]`: an
//   animated GIF, one strip of poses or several frames as one PNG sprite sheet plus <sheet>.json, its frame data (frame
//   size, layout, per-frame durations, loop and the ground point); model output is cleaned on the way (../sprite-frames.mts).
// `pixelriver sprite scale <in.png> --out <out.png> (--by N | --size WxH | --at-least N)`: a whole-number,
//   nearest-neighbour enlargement.
// `pixelriver sprite place <sprite.png> --out <png> [--on <capture.png>] [--scale <n>] [--frames <sheet.json>] [--json]`:
//   the sprite (or a sheet's clip: one cell a frame, with its frame data so it plays) at game scale on a capture of the
//   game (../sprite-place.mts).
// The pixel-art self-check and image-model cleanup of pixelriver-target-art references/pixel-art.md (sections 8 and 9).
// check exits 1 on semi-transparent or off-palette pixels and, in a project, warns about sprites whose provenance
// records no palette snap. clean trims model output to its subject first (a flat background around it turns
// transparent); it refuses (exit 1, nothing written) when the grid gives a native size other than --size (regenerate,
// or --fit: a whole-number cell from the subject, recorded; never a rescale by hand). With --anchor a subject whose
// native size is smaller than --size is placed pixel for pixel on a transparent canvas of that size (bottom centre, or
// centre): nothing is resampled; a larger one is still refused, but for model output larger than --size: a little
// larger (sprite.mts nearSize: an eighth of a side at most) is fitted to it by leaving out whole rows and columns of art
// pixels (shrinkArt), more is resampled at a whole-number cell as --fit does and said so (`resampled`), both unless
// --near refuse; model output a quarter of the size or less is refused. A grid too faint for the plain read is read for
// --size (guidedGrid), and a model's art pixel the colours misread is read from its outline (outlineCell). A picture
// with nothing painted is refused (`nothing-painted`). In a project, clean records the
// output's provenance from the input's: the steps, the --fit factor, a forced cell and the palette (a structured
// field). See ../sprite.mts. clean's work is spriteClean, which a recipe run's sprite.clean step calls too: given the
// run's recorder it hands it the step record and writes no receipt and no provenance record of its own.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { decodeGif } from '../gif.mts';
import { errorCode, errorMessage, field, isRecord } from '../guards.mts';
import { decodePng, encodePng } from '../png.mts';
import { CliError, count as countOf, usage } from '../output.mts';
import { isInsideRel, toPosix } from '../paths.mts';
import { outsideRunNext } from '../recipes/hand-in-words.mts';
import { PROJECT_FILE, findProjectRoot } from '../project.mts';
import { sameFile } from '../same-file.mts';
import { assetRelPath, deriveAssetMeta, readAllAssetMeta } from '../services/provenance.mts';
import type { ReceiptLink } from '../services/provenance.mts';
import { hashBytes } from '../recipes/hash.mts';
import { commandReceipt, RUNS_DIR } from '../recipes/receipts.mts';
import { askedFrom, recordStep } from '../recipes/recorder.mts';
import type { StepRecorder } from '../recipes/recorder.mts';
import { placeSprite } from '../sprite-place.mts';
import { FRAME_ANCHORS, FRAME_CUTS, MAX_CHECK_FRAMES, MAX_FRAMES, MAX_SOURCE_PIXELS, MIN_FRAMES, SCALE_SIDE_MAX, adviceText, buildClip, checkClip, readFrameFile, scaleFactor, scaleUp } from '../sprite-frames.mts';
import type { ClipOptions, ClipSource, FrameAnchor, FrameCut } from '../sprite-frames.mts';
import {
  ALPHA_THRESHOLD, DEFAULT_MERGE, MAX_CELL_RATIO, NEAR_SHARE, checkSprite, cleanSprite, clearBackground, cropFrame, detectGrid, emptyPicture, fitCell, fittedSize, isNoisy, nearSize, outlineCell, padFrame, parsePalette, poseCell, poseGrid, setColours, shrinkArt, subjectBox, summarizeGrid,
} from '../sprite.mts';
import type { GridSummary, SpriteCheck } from '../sprite.mts';
import type { CommandContext } from './index.mts';

const GLOBAL_FLAGS = Object.freeze(['json', 'cwd', 'help']);
/** The flags a subcommand takes with no value. */
const BOOLEAN_FLAGS: readonly string[] = Object.freeze(['no-record']);
const FLAGS = Object.freeze({
  check: ['palette', 'frames', 'count', 'size'],
  clean: ['out', 'size', 'anchor', 'fit', 'palette', 'sample', 'merge', 'cell', 'offset', 'alpha-threshold', 'near'],
  frames: ['out', 'cols', 'count', 'size', 'fit', 'palette', 'anchor', 'cut', 'cell', 'frame-ms', 'no-record'],
  place: ['out', 'on', 'scale', 'frames'],
  scale: ['out', 'by', 'size', 'at-least'],
});
const USAGE = {
  check: 'pixelriver sprite check <file.png…> [--palette <file|hexes>] [--json], or pixelriver sprite check <sheet.png> --frames <sheet.json> [--count N] [--size WxH] [--palette <file|hexes>] [--json]',
  clean: 'pixelriver sprite clean <in.png> --out <out.png> [--size WxH | --fit WxH] [--palette <file|hexes>] [--anchor bottom|centre] [--sample mode|centre] [--merge D] [--cell N|WxH [--offset X,Y]] [--alpha-threshold N] [--near fit|refuse]',
  frames: 'pixelriver sprite frames <in.gif | strip.png | frame.png…> --out <sheet.png> [--count N] [--size WxH | --fit WxH] [--palette <file|hexes>] [--anchor bottom|ground|centre|keep] [--cut gutters|cells] [--cell N] [--frame-ms N] [--cols N] [--no-record]',
  place: 'pixelriver sprite place <sprite.png> --out <png> [--on <capture.png>] [--scale <n>], or pixelriver sprite place <sheet.png> --frames <sheet.json> --out <png> [--on <capture.png>] [--scale <n>]',
  scale: 'pixelriver sprite scale <in.png> --out <out.png> (--by N | --size WxH | --at-least N)',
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
/** Where `--anchor` places a subject smaller than `--size` on a transparent canvas of that size. */
type Anchor = 'bottom' | 'centre';
/** A smaller subject placed on the size's canvas: the canvas, the native size placed, its top-left corner, the anchor. */
type Placed = { size: [number, number]; native: [number, number]; at: [number, number]; anchor: Anchor };
/** The palette as the provenance record keeps it. */
type PaletteField = { source: string; colours: number };
/** A flag that a sprite subcommand takes: each one takes a value. */
type ValueFlag = 'palette' | 'out' | 'size' | 'anchor' | 'fit' | 'sample' | 'merge' | 'cell' | 'offset' | 'alpha-threshold' | 'cols' | 'on' | 'scale' | 'frames' | 'count' | 'cut' | 'frame-ms' | 'by' | 'at-least';
/** ctx.flags once checkFlags has passed them: a value flag that is given is a string. */
export type SpriteFlags = Record<string, string | boolean> & Partial<Record<ValueFlag, string>>;
type Flags = SpriteFlags;
export type Rel = (f: string) => string;
export type Read = (f: string) => { file: string; frame: Frame };
type RecordData = { record: string; from: string; palette: PaletteField | null | undefined; pages: unknown };

const isSub = (s: string | undefined): s is keyof typeof FLAGS => s !== undefined && Object.hasOwn(FLAGS, s);

const n0 = (v: number) => v.toLocaleString('en-US');
const wh = (v: number[]) => v.join('x');

/** @param ctx */
export async function run(ctx: CommandContext) {
  const [sub, ...files] = ctx.argv;
  if (!isSub(sub)) usage(`Usage:\n  ${USAGE.check}\n  ${USAGE.clean}\n  ${USAGE.frames}\n  ${USAGE.place}\n  ${USAGE.scale}`);
  checkFlags(sub, ctx.flags);
  // a path inside the working folder is shown relative to it, any other path in full
  const rel: Rel = (f) => {
    const r = path.relative(ctx.cwd, f);
    return toPosix(r && !r.startsWith('..') && !path.isAbsolute(r) ? r : f);
  };
  const read = pngReader(ctx.cwd);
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
  if (sub === 'frames') return spriteFrames(files, ctx.flags, { rel, palette, cwd: ctx.cwd, project });
  if (sub === 'scale') return spriteScale(files, ctx.flags, { read, rel, cwd: ctx.cwd, project });
  if (sub === 'place') return place(files, ctx.flags, { cwd: ctx.cwd, project });
  if (sub === 'check' && ctx.flags.frames !== undefined) return checkFrames(files, ctx.flags, { read, rel, palette, cwd: ctx.cwd });
  if (sub === 'check' && (ctx.flags.count !== undefined || ctx.flags.size !== undefined)) usage(`--count and --size check a clip: they go with --frames <sheet.json>. Usage: ${USAGE.check}`);
  return sub === 'check' ? check(files, { read, rel, palette, project }) : spriteClean(files, ctx.flags, { read, rel, palette, cwd: ctx.cwd, project });
}

/** A PNG reader for paths relative to `cwd`: the file and its pixels, or a refusal naming it. */
export function pngReader(cwd: string): Read {
  return (f) => {
    const file = path.resolve(cwd, f);
    try {
      return { file, frame: decodePng(readFileSync(file)) };
    } catch (err) {
      throw new CliError(`${f}: ${errorCode(err) === 'ENOENT' ? 'no such file' : errorMessage(err)}`, 1);
    }
  };
}

/** `sprite place`: the sprite at game scale on a capture (sprite-place.mts). */
function place(files: string[], flags: Flags, { cwd, project }: { cwd: string; project: string | null }) {
  if (files.length !== 1 || typeof flags.out !== 'string' || !flags.out.trim()) usage(`Usage: ${USAGE.place}`);
  let scale: number | null = null;
  if (flags.scale !== undefined) {
    scale = /^\d+$/.test(flags.scale) ? Number(flags.scale) : NaN;
    if (!Number.isInteger(scale) || scale < 1) usage('--scale must be a whole number of at least 1');
  }
  const r = placeSprite({ sprite: files[0], out: flags.out, on: flags.on ?? null, scale, frames: flags.frames ?? null, project, cwd });
  const ground = r.ground.kind === 'capture' ? `on ${r.ground.file} (${r.ground.from === 'given' ? 'the capture given' : 'the newest playtest screenshot'})` : `on a plain ground (${r.ground.why})`;
  const what = r.frames ? `${r.frames.placed} of ${r.frames.of} frames of ${r.sprite}, one cell a frame` : r.sprite;
  const lines = [
    `wrote ${r.out}: ${what} at ${r.scale}x (${r.scaleFrom === 'given' ? '--scale' : r.scaleFrom}) ${ground}, at ${r.at.join(',')} of ${r.size.join('x')}`,
    ...(r.clip ? [`wrote ${r.clip}: its frame data (the clip's frame times), so it plays as a sheet`] : []),
    `a picture of the sprite ${r.ground.kind === 'capture' ? 'on a capture of the game' : 'on a plain ground (no capture of the game yet: pixelriver playtest makes one)'}, not the running game: look at it before calling the sprite right`,
    ...(r.receipt ? [`receipt: ${r.receipt}`] : []),
    ...r.notes.map((x) => (x.startsWith('next: ') ? x : `note: ${x}`)),
  ];
  return { data: r, text: lines.join('\n') };
}

/** Refuses a flag the subcommand does not take and a flag given without a value (the global flags are not checked). */
function checkFlags(sub: keyof typeof FLAGS, flags: Record<string, string | boolean>): asserts flags is Flags {
  for (const [name, value] of Object.entries(flags)) {
    if (GLOBAL_FLAGS.includes(name)) continue;
    if (!FLAGS[sub].includes(name)) usage(`pixelriver sprite ${sub} does not take --${name}. Usage: ${USAGE[sub]}`);
    if (BOOLEAN_FLAGS.includes(name)) {
      if (value !== true) usage(`--${name} takes no value`);
      continue;
    }
    if (typeof value !== 'string') usage(`--${name} needs a value`);
  }
}

/** A whole number from a flag, from `min` to `max`, or a usage refusal naming the flag. */
function wholeFlag(name: string, value: string | undefined, min: number, max = Number.MAX_SAFE_INTEGER): number | null {
  if (value === undefined) return null;
  const n = /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(n) || n < min || n > max) usage(`--${name} must be a whole number from ${min}${max < Number.MAX_SAFE_INTEGER ? ` to ${max}` : ' up'}`);
  return n;
}
/** A WxH flag of whole numbers from 1 to 4096, or a usage refusal. */
function sizeFlag(name: string, value: string | undefined): [number, number] | null {
  if (value === undefined) return null;
  const m = /^(\d{1,4})x(\d{1,4})$/i.exec(value);
  const s: [number, number] | null = m ? [Number(m[1]), Number(m[2])] : null;
  if (!s || !s.every((v) => v >= 1 && v <= 4096)) usage(`--${name} must look like 32x48 (whole numbers from 1 to 4096)`);
  return s;
}

/** `sprite frames`' flags, parsed (the frame tools' options; null where not given). */
function parseFrames(flags: Flags): ClipOptions {
  const count = wholeFlag('count', flags.count, MIN_FRAMES, MAX_FRAMES);
  const size = sizeFlag('size', flags.size);
  const fit = sizeFlag('fit', flags.fit);
  if (size && fit) usage('--fit picks its own whole-number cell for that frame size: leave out --size');
  const cell = flags.cell === undefined ? null : Number(flags.cell);
  if (cell !== null && !(Number.isFinite(cell) && cell >= 1 && cell <= 256)) usage('--cell is the art pixel\'s size in source pixels: a number from 1 to 256 (decimals allowed)');
  if (cell !== null && fit) usage('--fit picks its own whole-number cell: leave out --cell');
  const anchor = flags.anchor === 'center' ? 'centre' : flags.anchor;
  const anchorOk = (a: string | undefined): a is FrameAnchor => a !== undefined && (FRAME_ANCHORS as readonly string[]).includes(a);
  if (anchor !== undefined && !anchorOk(anchor)) usage('--anchor must be bottom (each frame on its own lowest row), ground (one ground for the set), centre or keep');
  const cutOk = (c: string | undefined): c is FrameCut => c !== undefined && (FRAME_CUTS as readonly string[]).includes(c);
  if (flags.cut !== undefined && !cutOk(flags.cut)) usage('--cut must be gutters (at the empty columns between poses) or cells (equal cells)');
  return {
    count, size, fit, cell,
    anchor: anchorOk(anchor) ? anchor : null,
    cut: cutOk(flags.cut) ? flags.cut : null,
    frameMs: wholeFlag('frame-ms', flags['frame-ms'], 20, 60_000),
    cols: wholeFlag('cols', flags.cols, 1),
  };
}

/** A PNG's width and height as its header (IHDR, first after the signature) says, or null when it has none. */
function pngHeaderSize(b: Buffer): { pixels: number } | null {
  if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47 || b.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { pixels: b.readUInt32BE(16) * b.readUInt32BE(20) };
}

/**
 * The sources of `sprite frames` read whole: one GIF, or one or more PNGs (a strip, or frames in order). Refused before
 * any is decoded: more than MAX_FRAMES files (`frames-too-many`), PNGs whose headers hold more than MAX_SOURCE_PIXELS
 * together (`frames-too-large`).
 */
function readClipSource(files: string[], cwd: string): { source: ClipSource; files: string[] } {
  // the count and the pixels are held before any picture is decoded
  if (files.length > MAX_FRAMES) throw new CliError(`${files.length} frames given: a clip is cut into at most ${MAX_FRAMES}`, 1, { error: { code: 'frames-too-many', fix: `give at most ${MAX_FRAMES} PNG frames, or one strip with --count` } });
  const abs = files.map((f) => path.resolve(cwd, f));
  const bytes = abs.map((file, i) => {
    try {
      return readFileSync(file);
    } catch (err) {
      throw new CliError(`${files[i]}: ${errorCode(err) === 'ENOENT' ? 'no such file' : errorMessage(err)}`, 1);
    }
  });
  const isGif = bytes.map((b) => /^GIF8[79]a$/.test(b.toString('latin1', 0, 6)));
  if (isGif.some(Boolean) && files.length > 1) usage('a GIF is a source on its own: give one GIF, one PNG strip, or several PNG frames');
  const decode = <T,>(i: number, fn: () => T): T => {
    try {
      return fn();
    } catch (err) {
      throw new CliError(`${files[i]}: ${errorMessage(err)}`, 1);
    }
  };
  if (isGif[0]) return { source: { kind: 'gif', ...decode(0, () => decodeGif(bytes[0])) }, files: abs };
  // each PNG's size from its header (a file with none is refused by its decode)
  const pixels = bytes.reduce((n, b) => n + (pngHeaderSize(b)?.pixels ?? 0), 0);
  if (pixels > MAX_SOURCE_PIXELS) throw new CliError(`the ${files.length === 1 ? 'source holds' : `${files.length} sources hold`} ${pixels.toLocaleString('en-US')} pixels, more than the ${MAX_SOURCE_PIXELS.toLocaleString('en-US')} one clip is made from`, 1, { error: { code: 'frames-too-large', fix: 'give smaller pictures: a strip or frames at the size they were drawn' } });
  const images = bytes.map((b, i) => decode(i, () => decodePng(b)));
  return { source: images.length === 1 ? { kind: 'strip', image: images[0] } : { kind: 'frames', images }, files: abs };
}

/**
 * `sprite frames`: a GIF, one PNG strip of poses (--count) or several PNG frames in order, written as one PNG sheet
 * (left to right, --cols per row, default one row) and <sheet>.json, its frame data (frame size, layout, per-frame
 * durations, loop, the ground point). Exact art is laid out as it is; model output (a GIF, or a strip or frames that
 * are not exact, with --size or --fit) is cut, cleaned on one art-pixel size and registered (buildClip). In a project
 * the sheet's provenance is made from the first source's. With `recorder` (a recipe run's sprite.frames step) the step
 * record goes to it, and no receipt and no provenance record are written; nor with --no-record (a check copy, --out under
 * .pixelriver/ only) or an --out inside a recipe run's own folder. `master` (a run's clip drawn from its master): the
 * master's height in art pixels and whether the palette is the master's (ClipOptions).
 */
export async function spriteFrames(files: string[], flags: Flags, { rel, palette, cwd, project, recorder, master = null }: { rel: Rel; palette: Palette | undefined; cwd: string; project: string | null; recorder?: StepRecorder; master?: ClipOptions['master'] }) {
  const startedAt = new Date();
  if (!files.length) usage(`Usage: ${USAGE.frames}`);
  if (typeof flags.out !== 'string' || !flags.out.trim()) usage(`--out <sheet.png> is required. Usage: ${USAGE.frames}`);
  const outFile = path.resolve(cwd, flags.out);
  if (path.extname(outFile).toLowerCase() !== '.png') usage('--out is the sheet: a .png file');
  // a sheet written as a check (--no-record: a copy under .pixelriver/ only), or into a recipe run's own folder (the run
  // records its steps itself), gets no receipt and no provenance record
  const below = (dir: string) => project !== null && isInsideRel(path.relative(path.join(project, dir), outFile));
  if (flags['no-record'] === true && project !== null && !below('.pixelriver')) usage('--no-record writes a check copy under .pixelriver/ only (a draft folder): a sheet in the game is recorded');
  const noRecord = !recorder && (flags['no-record'] === true || below(RUNS_DIR));
  const opts = parseFrames(flags);
  const read = readClipSource(files, cwd);
  if (read.files.some((f) => sameFile(f, outFile))) usage('--out must not be a source file: keep the original');
  if (read.source.kind === 'gif' && opts.frameMs !== null) usage('--frame-ms is for PNG sources: a GIF\'s own delays are used');
  let clip: ReturnType<typeof buildClip>;
  try {
    clip = buildClip(read.source, { ...opts, palette: palette?.colours, master });
  } catch (err) {
    if (err instanceof CliError) throw new CliError(`${read.files.length === 1 ? `${rel(read.files[0])}: ` : ''}${err.message}`, err.code, err.details);
    throw new CliError(err instanceof Error ? err.message : String(err), 1);
  }
  mkdirSync(path.dirname(outFile), { recursive: true });
  const sheetBytes = encodePng(clip.sheet);
  writeFileSync(outFile, sheetBytes);
  // advice is said with its flags by hand; a run says it as forks (the step's executor)
  const notes = [...clip.notes, ...(recorder ? [] : clip.advice.map(adviceText))];
  const jsonFile = outFile.slice(0, -path.extname(outFile).length) + '.json';
  if (existsSync(jsonFile) && !recorder) notes.push(`${rel(jsonFile)} was there already and was replaced`);
  const jsonBytes = Buffer.from(JSON.stringify(clip.data, null, 2) + '\n');
  writeFileSync(jsonFile, jsonBytes);
  const { data } = clip;
  // a palette file is an input; an inline list is the colours option, as `#rrggbb,…` (the flag's grammar)
  const paletteFile = palette && palette.source !== 'inline' ? path.resolve(cwd, palette.source) : null;
  const asked = [...askedFrom(flags, { count: 'count', size: 'size', fit: 'fit', anchor: 'anchor', cut: 'cut', cell: 'cell', 'frame-ms': 'frameMs', cols: 'cols' }), ...(palette && !paletteFile ? ['colours'] : [])];
  const receipt: ReturnType<typeof recordStep> = noRecord ? { run: null, note: null, linkFor: () => null } : recordStep(project, {
    type: 'sprite.frames',
    asked,
    options: {
      count: clip.resolved.count,
      size: opts.size ? wh(opts.size) : null,
      fit: opts.fit ? wh(opts.fit) : null,
      colours: palette && !paletteFile ? palette.colours.map((c) => `#${c.toString(16).padStart(6, '0')}`).join(',') : null,
      anchor: clip.resolved.anchor,
      cut: clip.resolved.cut,
      cell: opts.cell,
      frameMs: clip.resolved.frameMs,
      cols: clip.resolved.cols,
    },
    inputs: [...read.files.map((file) => ({ name: 'source', file })), ...(paletteFile ? [{ name: 'palette', file: paletteFile }] : [])],
    // the bytes written here: a file another command wrote meanwhile is never receipted as this one's
    outputs: [{ name: 'sheet', file: outFile, hash: hashBytes(sheetBytes, outFile), bytes: sheetBytes.length }, { name: 'frames', file: jsonFile, hash: hashBytes(jsonBytes, jsonFile), bytes: jsonBytes.length }],
    details: { ...clip.details, frameWidth: data.frameWidth, frameHeight: data.frameHeight, frameCount: data.frames, rows: data.rows, durationsMs: data.durationsMs, loop: data.loop, anchor: data.anchor },
    startedAt,
  }, {}, recorder);
  if (receipt.note) notes.push(receipt.note);
  const what = read.source.kind === 'gif' ? `the ${data.frames} frames of ${rel(read.files[0])}` : read.source.kind === 'strip' ? `the ${data.frames} poses of the strip ${rel(read.files[0])}` : `${data.frames} frames (${rel(read.files[0])} and ${read.files.length - 1} more)`;
  const how = clip.cleaned ? `cleaned to ${data.frameWidth}x${data.frameHeight} art pixels (${describeCell(clip.details.cell)}), registered ${clip.resolved.anchor}` : `as drawn${clip.resolved.anchor === 'keep' ? '' : `, registered ${clip.resolved.anchor}`}`;
  const prov = recorder || noRecord ? { data: null, notes: [] } : await record(project, read.files[0], outFile, {
    rel,
    palette: palette ? { source: paletteSource(project, cwd, palette.source), colours: palette.colours.length } : null,
    processing: `pixelriver sprite frames: ${what}, ${how}, laid out as a ${data.cols}x${data.rows} sheet of ${data.frameWidth}x${data.frameHeight} frames`,
    receipt: receipt.linkFor(outFile),
  });
  const total = data.durationsMs.reduce((a, b) => a + b, 0);
  const lines = [
    `${rel(outFile)}: ${data.frames} frames of ${data.frameWidth}x${data.frameHeight} in ${countOf(data.cols, 'column')} x ${countOf(data.rows, 'row')} (${clip.sheet.width}x${clip.sheet.height}); ${total} ms per loop (${[...new Set(data.durationsMs)].join('/')} ms a frame), loop ${data.loop}`,
    `  from ${what}, ${how}; ground point ${data.anchor.x},${data.anchor.y} in a frame`,
    `frame data: ${rel(jsonFile)}`,
    ...(prov.data ? [`provenance: ${prov.data.record} (made from ${prov.data.from})`] : []),
    ...(receipt.run ? [`receipt: ${receipt.run}`] : []),
    ...[...notes, ...prov.notes].map((x) => `note: ${x}`),
    `Check it: pixelriver sprite check ${rel(outFile)} --frames ${rel(jsonFile)}${palette ? ' --palette <the same palette>' : ''}`,
    ...outsideRun(project, receipt.run, outFile),
  ];
  return {
    data: { sheet: toPosix(outFile), json: toPosix(jsonFile), ...data, cleaned: clip.cleaned, details: clip.details, advice: clip.advice, ...(prov.data ? { provenance: prov.data } : {}), receipt: receipt.run, notes: [...notes, ...prov.notes] },
    text: lines.join('\n'),
  };
}

/** The art-pixel cell as the text says it. */
function describeCell(cell: unknown): string {
  const method = field(cell, 'method');
  const size = field(cell, 'size');
  if (method === 'fit') return size === 1 ? '--fit: one source pixel a cell, nothing resampled' : `--fit: ${String(size)}x${String(size)} source pixels a cell, a whole-number downsample`;
  if (method === 'given') return `--cell ${String(size)}`;
  return `the art pixel found at ${String(size)} source pixels across the set`;
}

/**
 * `sprite scale`: a whole-number, nearest-neighbour enlargement (scaleFactor, scaleUp): every pixel a block, nothing
 * blended. In a project the output's provenance is made from the input's. With `recorder` (a recipe run's sprite.scale
 * step) the step record goes to it, and no receipt and no provenance record are written.
 */
/** A sprite's subject size: its opaque pixels' box, else the whole picture. */
function artBox(frame: Frame): [number, number] {
  const b = subjectBox(frame);
  return b.by === 'alpha' ? [b.width, b.height] : [frame.width, frame.height];
}

export async function spriteScale(files: string[], flags: Flags, { read, rel, cwd, project, recorder }: { read: Read; rel: Rel; cwd: string; project: string | null; recorder?: StepRecorder }) {
  const startedAt = new Date();
  if (files.length !== 1 || typeof flags.out !== 'string' || !flags.out.trim()) usage(`Usage: ${USAGE.scale}`);
  const by = wholeFlag('by', flags.by, 1, 64);
  const size = sizeFlag('size', flags.size);
  const atLeast = wholeFlag('at-least', flags['at-least'], 1, SCALE_SIDE_MAX);
  const asked = [by !== null, size !== null, atLeast !== null].filter(Boolean).length;
  if (asked !== 1) usage(`give one of --by N, --size WxH or --at-least N. Usage: ${USAGE.scale}`);
  const { file, frame } = read(files[0]);
  const outFile = path.resolve(cwd, flags.out);
  if (path.extname(outFile).toLowerCase() !== '.png') usage('--out is the enlarged sprite: a .png file');
  if (sameFile(outFile, file)) usage('--out must not be the input file: keep the original');
  const k = scaleFactor(frame.width, frame.height, by !== null ? { by } : size ? { size } : { atLeast: atLeast ?? 1 });
  const out = scaleUp(frame, k);
  mkdirSync(path.dirname(outFile), { recursive: true });
  const written = encodePng(out);
  writeFileSync(outFile, written);
  const receipt = recordStep(project, {
    type: 'sprite.scale',
    asked: askedFrom(flags, { by: 'by', size: 'size', 'at-least': 'atLeast' }),
    options: { by: k, size: size ? wh(size) : null, atLeast },
    inputs: [{ name: 'sprite', file }],
    outputs: [{ name: 'sprite', file: outFile, hash: hashBytes(written, outFile), bytes: written.length }],
    // `art`: the sprite's subject (its opaque pixels' box) in art pixels, the size a clip drawn from it keeps
    details: { from: [frame.width, frame.height], size: [out.width, out.height], factor: k, art: artBox(frame) },
    startedAt,
  }, {}, recorder);
  const notes = receipt.note ? [receipt.note] : [];
  const prov = recorder ? { data: null, notes: [] } : await record(project, file, outFile, { rel, processing: `pixelriver sprite scale: ${frame.width}x${frame.height} enlarged ${k}x, nearest-neighbour (every pixel a ${k}x${k} block), to ${out.width}x${out.height}`, receipt: receipt.linkFor(outFile) });
  const lines = [
    `wrote ${rel(outFile)}: ${rel(file)} (${frame.width}x${frame.height}) at ${k}x, ${out.width}x${out.height}, every pixel a ${k}x${k} block`,
    ...(prov.data ? [`provenance: ${prov.data.record} (made from ${prov.data.from})`] : []),
    ...(receipt.run ? [`receipt: ${receipt.run}`] : []),
    ...[...notes, ...prov.notes].map((x) => `note: ${x}`),
    ...outsideRun(project, receipt.run, outFile),
  ];
  return { data: { in: rel(file), out: rel(outFile), from: [frame.width, frame.height], factor: k, size: [out.width, out.height], ...(prov.data ? { provenance: prov.data } : {}), receipt: receipt.run, notes: [...notes, ...prov.notes] }, text: lines.join('\n') };
}

/** `sprite check <sheet.png> --frames <sheet.json>`: the clip measured (checkClip); exit 1 on a problem. */
function checkFrames(files: string[], flags: Flags, { read, rel, palette, cwd }: { read: Read; rel: Rel; palette: Palette | undefined; cwd: string }) {
  if (files.length !== 1 || typeof flags.frames !== 'string') usage(`Usage: ${USAGE.check}`);
  const count = wholeFlag('count', flags.count, 1, MAX_CHECK_FRAMES);
  const size = sizeFlag('size', flags.size);
  const { file, frame } = read(files[0]);
  const dataFile = path.resolve(cwd, flags.frames);
  const data = readFrameFile(dataFile, rel(dataFile));
  const r = checkClip(frame, data, { count, size, palette: palette?.colours });
  const lines = [
    `${rel(file)}: ${r.frames} frames of ${r.frameSize} (${data.cols} x ${data.rows}), from ${rel(dataFile)}`,
    `  ground drift ${r.drift.ground} ${r.drift.ground === 1 ? 'row' : 'rows'}, body drift ${r.drift.body} px across${r.seam ? `; loop seam ${r.seam.seam} px changed (median step ${r.seam.median})` : ''}`,
    ...(palette ? [`  palette: ${palette.colours.length} colours from ${palette.source}; outside it: ${r.offPalette ?? 0} pixels`] : []),
    ...r.problems.map((p) => `  problem: ${p}`),
    ...r.warnings.map((w) => `  warning: ${w}`),
    r.ok ? 'OK' : 'PROBLEMS: fix them (make the clip again with pixelriver sprite frames)',
  ];
  // the options as the sprite.check step resolves them: what was asked, null where not
  return { data: { file: rel(file), frameData: rel(dataFile), options: { size: size ? `${size[0]}x${size[1]}` : null, count }, ...r }, text: lines.join('\n'), exitCode: r.ok ? 0 : 1 };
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
      // the options as the sprite.check step resolves them: a check of sprites by hand asks no size and no count
      options: { size: null, count: null },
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
  const anchorFlag = flags.anchor === 'center' ? 'centre' : flags.anchor;
  if (anchorFlag !== undefined && anchorFlag !== 'bottom' && anchorFlag !== 'centre') usage('--anchor must be bottom (bottom centre: a sprite that stands on the ground) or centre');
  if (anchorFlag !== undefined && !size) usage('--anchor goes with --size: it places a subject smaller than that size on a transparent canvas of it');
  const anchor: Anchor | null = anchorFlag === 'bottom' || anchorFlag === 'centre' ? anchorFlag : null;
  if (flags.near !== undefined && flags.near !== 'fit' && flags.near !== 'refuse') usage('--near must be fit (a model\'s art larger than --size is fitted to it: by whole art pixels when a little larger, else resampled at a whole-number cell) or refuse');
  const near: 'fit' | 'refuse' = flags.near === 'refuse' ? 'refuse' : 'fit';
  return { out: flags.out, sampleMode, mergeFlag, alphaThreshold, size, fit, cell, offset, anchor, near };
}

/** The grid of a region: --cell (an --offset is read on the input as you see it, so it moves with a trimmed region), else detected. */
function gridOf({ frame, origin }: Region, { cell, offset, noisy }: { cell: [number, number] | null; offset: [number, number] | null; noisy: boolean }) {
  if (!cell) return detectGrid(frame, { approximate: noisy });
  const wrap = (o: number, from: number, size: number) => (((o - from) % size) + size) % size;
  const off: [number, number] | undefined = offset ? [wrap(offset[0], origin[0], cell[0]), wrap(offset[1], origin[1], cell[1])] : undefined;
  return detectGrid(frame, { cell, offset: off });
}

/** A colour read of a model's art pixel this many times the outline's, or a part of it, is not taken (readClean): the
 * painted takes misread at 2.2 px (noise) or 48 px (a harmonic) where the outline read 21 and 16. */
const OUTLINE_APART = 1.5;
/** A model's art at most this share of the size's area is a miss, not a sprite to place: a 64x64 asked that came out 18x17. */
export const FAR_UNDER = 1 / 4;

const sameSize = (native: number[], size: number[]) => native[0] === size[0] && native[1] === size[1];
const fitsIn = (native: number[], size: number[]) => native[0] <= size[0] && native[1] <= size[1];

/** Where a native size goes on the size's canvas at an anchor: centred across, at the bottom or centred down. */
function placeAt(native: [number, number], size: [number, number], anchor: Anchor): Placed {
  const x = Math.floor((size[0] - native[0]) / 2);
  const y = anchor === 'bottom' ? size[1] - native[1] : Math.floor((size[1] - native[1]) / 2);
  return { size, native, at: [x, y], anchor };
}

/**
 * With --anchor, the region a smaller subject is placed from: the subject alone when it has a grid whose native size fits
 * inside the size, else the whole canvas when its does; a noisy region with no grid never (it has no native size). Null
 * when neither fits: the clean is refused.
 */
function smaller({ use, summary, other, alt, subject, noisy }: { use: Region; summary: CleanGrid; other: Region | null; alt: CleanGrid | null; subject: Region | null; noisy: boolean }, size: [number, number]): { region: Region; summary: CleanGrid } | null {
  const tries: Array<{ region: Region; summary: CleanGrid }> = [{ region: use, summary }, ...(other && alt ? [{ region: other, summary: alt }] : [])];
  tries.sort((a, b) => Number(b.region === subject) - Number(a.region === subject));
  const hit = tries.find((t) => (t.summary.method || !noisy) && fitsIn(t.summary.native, size));
  return hit ? { region: hit.region, summary: hit.summary } : null;
}

/**
 * `sprite clean`'s work, for the handler and for a recipe run's sprite.clean step: `files` the one input, `flags` as the
 * command takes them, `palette` parsed. With `recorder` the step record goes to it, and no receipt and no provenance
 * record are written.
 */
export async function spriteClean(files: string[], flags: Flags, { read, rel, palette, cwd, project, recorder }: { read: Read; rel: Rel; palette: Palette | undefined; cwd: string; project: string | null; recorder?: StepRecorder }) {
  const startedAt = new Date();
  const opts = parseClean(files, flags);
  if (palette && opts.mergeFlag !== null) usage('--merge applies without --palette (with one, every colour snaps to the palette)');
  const { sampleMode, alphaThreshold, size, fit, cell, offset, anchor, near } = opts;

  const { file, frame } = read(files[0]);
  const outFile = path.resolve(cwd, opts.out);
  if (sameFile(outFile, file)) usage('--out must not be the input file: keep the original');

  const { noisy, box, cut, matte, subject, use, region, grid, summary, forced, placed, notes, fitted, resampled } = readClean(frame, { size, fit, cell, offset, anchor, alphaThreshold, near }, rel(file));
  // merging is for model jitter: deliberate close colours in native art stay apart unless --merge says otherwise
  const merge = opts.mergeFlag ?? (noisy ? DEFAULT_MERGE : 0);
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
  const { frame: art, report } = cleanSprite(region, grid, { sample: sampleMode, palette: palette?.colours, merge, alphaThreshold });
  // a model's near miss: its art made smaller by whole art pixels to the size fitted, then placed on the size's canvas
  const shrunk = fitted ? shrinkArt(art, fitted.to) : null;
  const native = shrunk?.frame ?? art;
  const fittedRecord = fitted && shrunk ? { from: fitted.from, to: fitted.to, rows: shrunk.rows, cols: shrunk.cols } : null;
  const cleaned = fit ? padFrame(native, fit[0], fit[1], Math.floor((fit[0] - native.width) / 2), fit[1] - native.height) : placed ? padFrame(native, placed.size[0], placed.size[1], placed.at[0], placed.at[1]) : native;
  return finishClean({ startedAt, flags, file, frame, outFile, palette, cwd, project, recorder, rel, opts, merge, box, subject, trimmed, matte, kept, noisy, summary, forced, placed, fitted: fittedRecord, resampled, notes, native, report, cleaned });
}

/** What readClean decided: the region read and its grid, the cell forced, where a smaller subject is placed, a near miss fitted. */
export type CleanRead = {
  noisy: boolean; box: ReturnType<typeof subjectBox>; cut: boolean; matte: ReturnType<typeof clearBackground> | null; subject: Region | null; use: Region;
  /** The pixels the grid is laid on: the region used (padded to whole cells for --fit). */
  region: Frame;
  grid: Grid; summary: CleanGrid; forced: string | null; placed: Placed | null; notes: string[];
  /** A model's art a little larger than the size (nearSize), fitted to it by whole art pixels: its native size, and the size it is made. */
  fitted: { from: [number, number]; to: [number, number] } | null;
  /** A model's art larger than that (on defaults): its size in art pixels, the size it was resampled to at a whole-number cell (`factor`), and the size asked it is placed on. */
  resampled: { from: [number, number]; to: [number, number]; size: [number, number]; factor: number } | null;
};
/** The options readClean takes, as parseClean reads them. */
export type CleanReadOptions = { size: [number, number] | null; fit: [number, number] | null; cell: [number, number] | null; offset: [number, number] | null; anchor: Anchor | null; alphaThreshold: number; near: 'fit' | 'refuse' };

/**
 * How `sprite clean` reads a picture, before it writes anything: the subject, the pixel grid and the native size it
 * gives, and what is done where that is not the size asked (a near approximate grid fitted to it, the other region
 * tried, a smaller subject placed with --anchor, a model's art a little larger fitted by whole art pixels and larger
 * still resampled at a whole-number cell, both unless `near` is refuse), else a refusal (`nothing-painted`,
 * `no-pixel-grid`, `native-size-mismatch`: a model's art a quarter of the size or less among them) whose message starts
 * with `label`. A model's art pixel is read from the subject's outline where its colours misread it (outlineCell). A recipe
 * run measures each painted take with it (measureTake), so a take is marked as the clean will find it.
 */
export function readClean(frame: Frame, { size, fit, cell, offset, anchor, alphaThreshold, near }: CleanReadOptions, label: string): CleanRead {
  if (emptyPicture(frame, { alphaThreshold })) {
    throw new CliError(`${label}: ${frame.width}x${frame.height}: nothing is painted in it (every pixel is transparent, or the flat colour of its border)`, 1, {
      canvas: [frame.width, frame.height],
      error: { code: 'nothing-painted', fix: 'paint it again, or bring another picture' },
    });
  }
  const noisy = isNoisy(frame);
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
  let placed: Placed | null = null;
  let gridNote: string | null = null;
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
  if (!summary.method && noisy && !cell && !fit && size) {
    // the size asked tells how large the art pixel should be: a grid too faint for the plain read is taken when the
    // size of art pixel the picture holds best (poseCell, the read a strip's poses share) gives about that size
    const guided = guidedGrid(use.frame, size);
    if (guided) {
      grid = guided.grid;
      summary = guided.summary;
      gridNote = `the pixel grid is faint (no grid at the plain read): read at ${wh(summary.cell)} px cells, the art pixel that holds best for the ${wh(size)} asked, which gives ${wh(summary.native)}`;
    }
  }
  if (noisy && !cell && !fit && use === subject && box.by === 'alpha') {
    // a painted sprite's silhouette steps by whole art pixels: where its colours read no grid, or a size OUTLINE_APART or
    // more from the outline's (a harmonic of it, or the picture's fine noise), the outline's size is taken
    const outline = outlineCell(use.frame, { alphaThreshold });
    const read = summary.method ? Math.max(...summary.cell) : null;
    if (outline && (read === null || Math.max(read, outline.cell) / Math.min(read, outline.cell) >= OUTLINE_APART)) {
      const colours = summary.method ? `the colours read ${wh(summary.cell)} px cells, ${wh(summary.native)}` : 'the colours read no grid';
      grid = poseGrid(use.frame, outline.cell, { drift: true });
      summary = summarizeGrid(grid);
      gridNote = `the pixel grid was read from the subject's outline, which steps by whole art pixels: ${wh(summary.cell)} px cells, which gives ${wh(summary.native)} (${colours})`;
    }
  }
  if (gridNote) notes.push(gridNote);
  if (!summary.method && noisy && !cell && !fit) {
    const rejected = summary.rejected ? `: its grid estimate (${wh(summary.rejected)} px cells) is not square, so it is repeating content, not pixels` : '';
    throw new CliError(`${label}: ${where(box, frame)}: no pixel grid found in this noisy image (model output?)${rejected}, so there is no native size to write`, 1, {
      grid: summary,
      subject: box,
      canvas: [frame.width, frame.height],
      error: { code: 'no-pixel-grid', fix: `look at it enlarged (pixelriver zoom ${label}): if you can see the pixel cells, pass their size (--cell N, or WxH) and --offset X,Y; to make a sprite of a given size, --fit WxH (a whole-number downsample, recorded); otherwise regenerate stating the art-pixel block size, or use a pixel-art service (pixelriver services suggest --need pixel-art)` },
    });
  }
  let fitted: CleanRead['fitted'] = null;
  let resampled: CleanRead['resampled'] = null;
  if (size && !sameSize(summary.native, size)) {
    // an approximate grid that misses the size by a few cells is fitted to it (the estimate is that rough); else the
    // other region (the whole canvas, or the subject alone) is tried; anything else is a different drawing: never rescale
    const close = summary.method === 'approximate' && summary.native.every((v, i) => Math.abs(v - size[i]) <= Math.max(1, Math.round(size[i] * 0.03)));
    const other = !close && subject ? (use === subject ? canvas : subject) : null;
    const read = other ? gridOf(other, { cell, offset, noisy }) : null;
    const readSummary = read ? summarizeGrid(read) : null;
    // a model's painting read on its subject: the whole canvas is the same painting with its background around it, so
    // it is taken only where it reads the same art pixel; a cell OUTLINE_APART or more from the subject's is a harmonic
    // of the canvas, not the painting's art pixel, and taking it would place a second read with another answer (a
    // painting of 39x43 art pixels placed as 16x16 of 64 px cells)
    const modelRead = noisy && !cell && use === subject && Boolean(summary.method);
    const mean = (c: readonly number[]) => (c[0] + c[1]) / 2;
    const apart = modelRead && readSummary?.method ? Math.max(mean(readSummary.cell), mean(summary.cell)) / Math.min(mean(readSummary.cell), mean(summary.cell)) >= OUTLINE_APART : false;
    const otherGrid = apart ? null : read;
    const alt = apart ? null : readSummary;
    const inside = close ? null : smaller({ use, summary, other, alt, subject, noisy }, size);
    const small = anchor && inside ? { ...inside, anchor } : null;
    // a model's own art read on the subject (not a size given by --cell)
    const model = !close && noisy && !cell && Boolean(summary.method) && use === subject;
    // a model's art a quarter of the size or less is a miss, never placed nor enlarged
    const under = model && !(other && alt?.method && sameSize(alt.native, size)) && summary.native[0] * summary.native[1] <= FAR_UNDER * size[0] * size[1];
    // a model's art a little larger than the size (it draws two or three art pixels over): made smaller by whole art
    // pixels, then placed on the size's canvas (bottom centre unless --anchor says)
    const over = model && !under && !small && near === 'fit' && nearSize(summary.native, size) ? fittedSize(summary.native, size) : null;
    // larger still (on either side): resampled to the size at a whole-number cell, as --fit does, and said so
    const larger = model && !under && !small && !over && near === 'fit' && summary.native.some((v, i) => v > size[i]);
    if (under) {
      const art: [number, number] = [summary.native[0], summary.native[1]];
      throw new CliError(`${label}: ${where(box, frame)}: the subject is ${wh(art)} art pixels (its pixel grid: ${summary.method}, ${wh(summary.cell)} px cells), a quarter of the ${wh(size)} asked or less: a miss, not a sprite to place or enlarge`, 1, {
        grid: summary,
        subject: box,
        subjectNative: art,
        under: true,
        canvas: [frame.width, frame.height],
        error: { code: 'native-size-mismatch', fix: `regenerate (name the size and the art-pixel block size in the prompt); if the grid was misread, pass --cell N and --offset X,Y; a size of ${wh(art)} takes it as it is` },
      });
    }
    if (close) {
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
    } else if (small) {
      // --anchor: a subject whose grid gives a native size inside the size is placed on a transparent canvas of it, pixel
      // for pixel (the subject alone first: it is what stands on the ground); nothing is resampled
      if (small.region !== use && otherGrid) {
        use = small.region;
        region = use.frame;
        grid = otherGrid;
        summary = small.summary;
        if (cell) forced = summarizeGrid(detectGrid(region, { approximate: noisy })).method ? null : noisy ? FORCED_SOFT : FORCED_NATIVE;
      }
      placed = placeAt([summary.native[0], summary.native[1]], size, small.anchor);
      notes.push(`the ${wh(summary.native)} sprite was placed ${small.anchor === 'bottom' ? 'bottom centre' : 'in the centre'} of a transparent ${wh(size)} canvas, at ${placed.at.join(',')}: no pixel was resampled`);
    } else if (over) {
      const native: [number, number] = [summary.native[0], summary.native[1]];
      fitted = { from: native, to: over };
      placed = placeAt(over, size, anchor ?? 'bottom');
      notes.push(`${wh(native)} art pixels fitted to ${wh(size)}: ${wh(over)} by leaving out whole rows and columns of art pixels (the ones most like their neighbours), placed ${placed.anchor === 'bottom' ? 'bottom centre' : 'in the centre'} at ${placed.at.join(',')}; nothing was blended (--near refuse refuses it instead)`);
    } else if (larger) {
      // the subject at one whole-number cell that brings it inside the size, padded to whole cells (bottom-aligned)
      const from: [number, number] = [summary.native[0], summary.native[1]];
      const k = fitCell([use.frame.width, use.frame.height], size);
      const [pw, ph] = [Math.ceil(use.frame.width / k) * k, Math.ceil(use.frame.height / k) * k];
      region = padFrame(use.frame, pw, ph, Math.floor((pw - use.frame.width) / 2), ph - use.frame.height);
      grid = detectGrid(region, { cell: [k, k], offset: [0, 0] });
      summary = { ...summarizeGrid(grid), method: 'fit', factor: k, detected: summary };
      const to: [number, number] = [summary.native[0], summary.native[1]];
      resampled = { from, to, size, factor: k };
      placed = placeAt(to, size, anchor ?? 'bottom');
      notes.push(`${wh(from)} art pixels resampled to ${wh(to)} on ${wh(size)}: the art is over ${wh(size)} by more than a near miss, so the subject was taken at ${k}x${k} px cells (a whole-number downsample, not the art's own pixels), placed ${placed.anchor === 'bottom' ? 'bottom centre' : 'in the centre'} at ${placed.at.join(',')}; check it at 1x beside the original (--near refuse refuses it instead)`);
    } else {
      // the subject's own size in art pixels decides (it is what is placed, or would be): said with the size asked
      const mine = !subject || use === subject ? summary : other === subject ? alt : null;
      const sub = mine?.method ? mine : null;
      const over = sub ? [sub.native[0] > size[0] ? `${sub.native[0] - size[0]} art pixels wider` : '', sub.native[1] > size[1] ? `${sub.native[1] - size[1]} art pixels taller` : ''].filter(Boolean) : [];
      const whole = subject && use === canvas && summary.method ? `; the whole canvas gives ${wh(summary.native)}` : '';
      const what = sub
        ? `the subject is ${wh(sub.native)} art pixels (its pixel grid: ${sub.method}, ${wh(sub.cell)} px cells${whole}), ${over.length ? `larger than the ${wh(size)} you asked for (${over.join(' and ')})` : `not the ${wh(size)} you asked for`}; a size of ${wh(sub.native)} takes it as it is${over.length ? '' : `, and --anchor places it on a ${wh(size)} canvas`}`
        : summary.method ? `its pixel grid (${summary.method}, ${wh(summary.cell)} px cells) gives a native size of ${wh(summary.native)}, not the ${wh(size)} you asked for`
          // no grid of cells larger than 1 px: the picture reads as art pixels already, one a pixel
          : `it reads as ${wh(summary.native)} art pixels, one pixel each (no pixel grid larger than 1 px), not the ${wh(size)} you asked for`;
      // art pixels already: a canvas it fits on, or its own size; this command never enlarges art pixels
      const onePixel = !summary.method && !sub;
      const fix = onePixel
        ? `${inside ? `--anchor bottom (or centre) places its ${wh(inside.summary.native)} on a transparent ${wh(size)} canvas pixel for pixel; or ` : ''}--size ${wh(summary.native)} takes it as it is; ${inside ? `this command does no whole-number enlargement, so a ${wh(size)} sprite of it is drawn again at that size` : `if you can see larger pixel cells in it, pass their size (--cell N, and --offset X,Y), or let --fit ${wh(size)} pick a whole-number cell (recorded in provenance); never rescale by hand`}`
        :`${inside ? `its ${wh(inside.summary.native)} fits inside ${wh(size)}: --anchor bottom (or centre) places it on a transparent ${wh(size)} canvas pixel for pixel; else ` : ''}${sub && noisy && near === 'refuse' && sub.native.some((v, i) => v > size[i]) ? `--near fit (the default) ${nearSize(sub.native, size) ? 'fits it to' : 'resamples it to'} ${wh(size)}${nearSize(sub.native, size) ? ' by whole art pixels' : ' at a whole-number cell'}; or ` : ''}regenerate (name the size and the art-pixel block size in the prompt), or let --fit ${wh(size)} pick a whole-number cell from the subject (recorded in provenance); never rescale by hand. If the grid was misread, pass --cell N and --offset X,Y`;
      throw new CliError(`${label}: ${where(box, frame)}: ${what}; rescaling by hand would blend or drop pixels`, 1, {
        grid: summary,
        subject: box,
        ...(sub ? { subjectNative: sub.native } : {}),
        canvas: [frame.width, frame.height],
        error: { code: 'native-size-mismatch', fix },
      });
    }
  }
  if (forced) notes.push(forced);
  // a sprite already at its size (drawn at 1 px an art pixel) needs no word about its grid
  if (!summary.method && !(size && sameSize(summary.native, size))) notes.push('no pixel grid larger than 1 px: written at its own size (colours and alpha cleaned)');
  if (summary.method === 'approximate' && Math.max(...summary.cell) > 1.15 * Math.min(...summary.cell)) {
    notes.push(`the model drew non-square pixels (${wh(summary.cell)} px; more than ${MAX_CELL_RATIO}x apart is rejected), so the sprite comes out stretched: regenerate, or pass --cell if you can see square cells`);
  }
  return { noisy, box, cut, matte, subject, use, region, grid, summary, forced, placed, notes, fitted, resampled };
}

/** The grid of a faint model grid read for the size asked (readClean), or null when the art pixel it holds best does not give about that size. */
function guidedGrid(frame: Frame, size: [number, number]): { grid: Grid; summary: CleanGrid } | null {
  const found = poseCell([frame]);
  if (!found) return null;
  const grid = poseGrid(frame, found.cell, { drift: true });
  const summary = summarizeGrid(grid);
  // about the size: on it, a near miss, or inside it by no more than the same share
  const about = summary.native.every((v, i) => v <= size[i] + Math.max(1, Math.floor(size[i] * NEAR_SHARE))) && summary.native.some((v, i) => v >= size[i] - Math.max(1, Math.floor(size[i] * NEAR_SHARE)));
  return about ? { grid, summary } : null;
}

/**
 * How the clean will find a painted take, measured when it is painted: `ok` when the clean makes the size asked of it;
 * `grid` whether a pixel grid was read; `art` its size in art pixels as read (null with no grid); `size` the size asked
 * (null when none is); `how` what the clean does to reach it (`as-is`, `placed` on the size's canvas, `fitted` by
 * leaving out whole art pixels, `resampled` at a whole-number cell: by --fit, or art larger than a near miss), null when
 * refused; `code` the refusal's code (`nothing-painted` among them); `text` one line of it ("22x34 art pixels fitted to
 * 32x32", "27x41 art pixels resampled to 22x32 on 32x32"); `reader` is `frames` for a strip or a GIF measured as the
 * frames step cuts it (measureClip), absent for a clean's measure.
 */
export type TakeArt = {
  ok: boolean; grid: boolean; art: [number, number] | null; size: [number, number] | null;
  how: 'as-is' | 'placed' | 'fitted' | 'resampled' | null; code: string | null; text: string; reader?: 'frames';
  /** The art's size once fitted or resampled (on the size's canvas), where the clean does either; not kept with a take's measure. */
  to?: [number, number];
  /**
   * How large one of its art pixels is in the picture's own pixels, as the clean read it (the mean of the cell's width
   * and height, to the hundredth), where a grid of cells over 1 px was read; not kept with a take's measure.
   */
  cell?: number;
};
/** An art pixel's size from a grid's cell, where it is over 1 px (cellOf, TakeArt.cell). */
const cellOf = (c: unknown): number | null => {
  const p = pairOf(c);
  const m = p ? Math.round(((p[0] + p[1]) / 2) * 100) / 100 : null;
  return m !== null && Number.isFinite(m) && m > 1 ? m : null;
};
/** The refusals of readClean a take's measure reports (any other error is no measure). */
const ART_REFUSALS: readonly string[] = ['no-pixel-grid', 'native-size-mismatch', 'nothing-painted'];
const pairOf = (v: unknown): [number, number] | null => (Array.isArray(v) && v.length === 2 && typeof v[0] === 'number' && typeof v[1] === 'number' ? [v[0], v[1]] : null);

/**
 * A painted take measured as `sprite clean` with `flags` (the clean step's, as its executor passes them) would read
 * it (readClean), writing nothing. Null when the flags do not parse or the read fails other than by its refusals.
 */
export function measureTake(frame: Frame, flags: Flags, label: string): TakeArt | null {
  let o: ReturnType<typeof parseClean>;
  try {
    o = parseClean([label], { ...flags, out: `${label}.clean.png` });
  } catch {
    return null;
  }
  const { size, fit, cell, offset, anchor, alphaThreshold, near } = o;
  try {
    const r = readClean(frame, { size, fit, cell, offset, anchor, alphaThreshold, near }, label);
    const method = r.summary.method;
    const grid = (Boolean(method) && method !== 'fit') || cell !== null || r.resampled !== null;
    const art: [number, number] | null = r.fitted?.from ?? r.resampled?.from ?? (grid ? [r.summary.native[0], r.summary.native[1]] : null);
    const target = fit ?? size;
    const how: TakeArt['how'] = fit || r.resampled ? 'resampled' : r.fitted ? 'fitted' : r.placed ? 'placed' : 'as-is';
    const text = !art ? (fit ? `no pixel grid read: resampled to ${wh(fit)}` : `${wh(r.summary.native)} pixels as they are`)
      : r.resampled ? `${wh(art)} art pixels resampled to ${wh(r.resampled.to)} on ${wh(r.resampled.size)}`
        : how === 'fitted' && size ? `${wh(art)} art pixels fitted to ${wh(size)}`
          : how === 'placed' && size ? `${wh(art)} art pixels placed on ${wh(size)}`
            : how === 'resampled' && fit ? `resampled to ${wh(fit)}` : `${wh(art)} art pixels`;
    const to = r.fitted?.to ?? r.resampled?.to;
    // the art's own pixel: the grid read before a resample or a fit to the size
    const read = r.summary.detected ?? r.summary;
    const px = art && read.method ? cellOf(read.cell) : null;
    return { ok: true, grid, art, size: target, how, code: null, text, ...(to ? { to } : {}), ...(px ? { cell: px } : {}) };
  } catch (err) {
    const details = err instanceof CliError && isRecord(err.details) ? err.details : null;
    const code = details && isRecord(details.error) && typeof details.error.code === 'string' ? details.error.code : null;
    if (!details || code === null || !ART_REFUSALS.includes(code)) return null;
    const g = isRecord(details.grid) ? details.grid : null;
    const grid = Boolean(g?.method);
    const art = pairOf(details.subjectNative) ?? (grid ? pairOf(g?.native) : null);
    const text = code === 'nothing-painted' ? 'nothing painted'
      : code === 'no-pixel-grid' ? 'no pixel grid found'
        : art && size && details.under === true ? `${wh(art)} art pixels, far under ${wh(size)}`
          : art && size ? `${wh(art)} art pixels, not ${wh(size)}` : `not ${size ? wh(size) : 'the size asked'}`;
    const px = art && grid ? cellOf(g?.cell) : null;
    return { ok: false, grid, art, size, how: null, code, text, ...(px ? { cell: px } : {}) };
  }
}

/** The refusals of buildClip a take's measure reports as a miss (any other error is no measure). */
const CLIP_REFUSALS: readonly string[] = ['nothing-painted', 'no-pixel-grid', 'grid-too-coarse', 'native-size-mismatch', 'frames-count-mismatch', 'frames-cut-through', 'frames-empty', 'background-not-flat', 'frames-not-exact'];

/**
 * A painted strip or GIF measured as `sprite frames` with `flags` (a sprite.frames step's, as its executor passes them)
 * and the run's `master` would cut it (buildClip), writing nothing: the frames found, the subject's size in art pixels
 * (its widest and tallest frame) against the master's, and whether a near miss was fitted. Null when the flags do not
 * parse, the file does not read, or the cut fails other than by its refusals.
 */
export function measureClip(file: string, flags: Flags, master: ClipOptions['master']): TakeArt | null {
  let o: ReturnType<typeof parseFrames>;
  let src: ClipSource;
  try {
    o = parseFrames(flags);
    src = readClipSource([file], path.dirname(file)).source;
  } catch {
    return null;
  }
  const size = o.fit ?? o.size;
  const against = master?.art ? ` against the master's ${wh(master.art)}` : '';
  try {
    const clip = buildClip(src, { ...o, master });
    const frames = clip.details.frames;
    const art: [number, number] = [Math.max(0, ...frames.map((f) => f.native[0])), Math.max(0, ...frames.map((f) => f.native[1]))];
    const fitted = clip.details.fitted ?? [];
    const how: TakeArt['how'] = o.fit ? 'resampled' : fitted.length ? 'fitted' : 'as-is';
    const text = `${countOf(frames.length, 'frame')} found, ${wh(art)} art pixels at most${against}${fitted.length ? ` (${fitted.length} fitted to ${size ? wh(size) : 'the frame'} by whole art pixels)` : ''}`;
    return { ok: true, grid: clip.cleaned, art, size, how, code: null, text, reader: 'frames' };
  } catch (err) {
    const details = err instanceof CliError && isRecord(err.details) ? err.details : null;
    const code = details && isRecord(details.error) && typeof details.error.code === 'string' ? details.error.code : null;
    if (!details || code === null || !CLIP_REFUSALS.includes(code)) return null;
    const text = code === 'nothing-painted' ? 'nothing painted' : code === 'no-pixel-grid' ? 'no pixel grid found' : err instanceof Error ? err.message.slice(0, 200) : code;
    return { ok: false, grid: code !== 'no-pixel-grid' && code !== 'nothing-painted', art: null, size, how: null, code, text, reader: 'frames' };
  }
}

/** The rest of `sprite clean` once its art is made: the PNG written and checked, the step record, the provenance record, the report. */
async function finishClean({ startedAt, flags, file, frame, outFile, palette, cwd, project, recorder, rel, opts, merge, box, subject, trimmed, matte, kept, noisy, summary, forced, placed, fitted, resampled, notes, native, report, cleaned }: {
  startedAt: Date; flags: Flags; file: string; frame: Frame; outFile: string; palette: Palette | undefined; cwd: string; project: string | null; recorder: StepRecorder | undefined; rel: Rel;
  opts: ReturnType<typeof parseClean>; merge: number; box: ReturnType<typeof subjectBox>; subject: Region | null; trimmed: boolean; matte: ReturnType<typeof clearBackground> | null; kept: string | null; noisy: boolean;
  summary: CleanGrid; forced: string | null; placed: Placed | null; fitted: { from: [number, number]; to: [number, number]; rows: number[]; cols: number[] } | null; resampled: CleanRead['resampled']; notes: string[];
  native: Frame; report: ReturnType<typeof cleanSprite>['report']; cleaned: Frame;
}) {
  const { sampleMode, alphaThreshold, size, fit, cell, offset, anchor, near } = opts;
  mkdirSync(path.dirname(outFile), { recursive: true });
  const written = encodePng(cleaned);
  writeFileSync(outFile, written);
  const after = checkSprite(cleaned, { palette: palette?.colours });
  const paletteField: PaletteField | null = palette ? { source: paletteSource(project, cwd, palette.source), colours: palette.colours.length } : null;
  const processing = processingText({ box, frame, summary, fit, placed, fitted, resampled, forced, palette: paletteField, sampleMode, alphaThreshold, trimmed, matte: trimmed ? matte : null });
  // the receipt first (whether or not the input has a record), then the output's record naming it. A palette file is an
  // input; an inline list is the colours option, as `#rrggbb,…` (the flag's grammar)
  const paletteFile = palette && palette.source !== 'inline' ? path.resolve(cwd, palette.source) : null;
  const asked = [...askedFrom(flags, { size: 'size', anchor: 'anchor', fit: 'fit', cell: 'cell', offset: 'offset', sample: 'sample', merge: 'merge', 'alpha-threshold': 'alphaThreshold', near: 'near' }), ...(palette && !paletteFile ? ['colours'] : [])];
  const receipt = recordStep(project, {
    type: 'sprite.clean',
    asked,
    options: {
      size: size ? wh(size) : null,
      anchor,
      fit: fit ? wh(fit) : null,
      colours: palette && !paletteFile ? palette.colours.map((c) => `#${c.toString(16).padStart(6, '0')}`).join(',') : null,
      cell: cell ? (cell[0] === cell[1] ? String(cell[0]) : wh(cell)) : null,
      offset: offset ? offset.join(',') : null,
      sample: sampleMode,
      // with a palette every colour snaps to it and nothing is merged
      merge: palette ? null : merge,
      alphaThreshold,
      near,
    },
    inputs: [{ name: 'image', file }, ...(paletteFile ? [{ name: 'palette', file: paletteFile }] : [])],
    // the bytes written here: a file another command wrote meanwhile is never receipted as this one's
    outputs: [{ name: 'sprite', file: outFile, hash: hashBytes(written, outFile), bytes: written.length }],
    details: {
      canvas: [frame.width, frame.height], subject: box, trimmed, noisy, grid: summary, forcedCell: forced !== null, placed, fitted, resampled,
      background: trimmed && matte?.cleared ? { colour: matte.background, cleared: true } : kept ? { colour: kept, cleared: false } : null,
      ...(palette ? { paletteColours: palette.colours.length } : {}),
    },
    startedAt,
  }, {}, recorder);
  if (receipt.note) notes.push(receipt.note);
  // in a recipe run the run holds the record: no provenance record of the step's own
  const prov = recorder ? { data: null, notes: [] } : await record(project, file, outFile, { rel, palette: paletteField, processing, receipt: receipt.linkFor(outFile) });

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
    ...(placed ? { placed } : {}),
    ...(fitted ? { fitted } : {}),
    ...(resampled ? { resampled } : {}),
    ...(forced ? { forcedCell: true } : {}),
    ...report,
    ...(palette ? { palette: { source: palette.source, ...report.palette } } : {}),
    check: { colours: after.colours, rare: after.rare.count, semiTransparent: after.pixels.semiTransparent, ...(after.palette ? { offPixels: after.palette.offPixels } : {}) },
    provenance: prov.data,
    receipt: receipt.run,
    notes: [...notes, ...prov.notes],
  };
  const g = summary;
  const lines = [
    `${data.in}: ${frame.width}x${frame.height}${subject ? `, subject ${box.width}x${box.height} at ${box.x},${box.y}` : ''}`,
    `  pixel grid: ${g.method === 'fit' ? `fit, ${g.factor}x${g.factor} px cells` : g.method ? `${g.method}${g.borrowed ? ` (${g.borrowed} borrowed)` : ''}, ${wh(g.cell)} px cells at offset ${g.offset.join(',')}${g.score.some((s) => s !== null) ? ` (score ${g.score.join(', ')})` : ''}` : 'none (1 px)'}`,
    `  native size: ${fitted ? `${wh(fitted.from)} fitted to ${wh(fitted.to)}` : resampled ? `${wh(resampled.from)} art pixels resampled to ${wh(resampled.to)}` : `${native.width}x${native.height}`}${fit ? ` on a ${wh(fit)} canvas` : placed ? ` placed on a ${wh(placed.size)} canvas at ${placed.at.join(',')} (${placed.anchor})` : ''}, one colour per cell (${sampleMode === 'mode' ? 'most common' : 'centre'})`,
    palette && report.palette
      ? `  colours: ${n0(report.colours.sampled)} sampled, snapped to ${palette.colours.length} palette colours from ${palette.source} (${n0(report.palette.cellsChanged)} cells changed, largest move ${report.palette.maxDistance}${report.palette.farCount ? `; ${report.palette.farCount} colours were far from every palette colour, e.g. ${report.palette.far.slice(0, 4).map((f) => `${f.hex}→${f.nearest}`).join(', ')}: is a ramp missing? Add one on art/direction.md` : ''})`
      : `  colours: ${n0(report.colours.sampled)} sampled, ${n0(report.colours.written)} written${merge > 0 ? ` (near-identical merged, OKLab ${merge})` : ''}; no palette snap: pass --palette <ramps> so the set shares one palette (pixel-art.md section 4)`,
    `  alpha: 1-bit at ${alphaThreshold}; ${n0(report.alpha.transparentCells)} transparent cells${report.alpha.semiTransparentIn ? `; the input had ${n0(report.alpha.semiTransparentIn)} semi-transparent pixels` : ''}`,
    ...data.notes.map((x) => `  note: ${x}`),
    `wrote ${data.out}: ${cleaned.width}x${cleaned.height}, ${n0(after.colours)} colours (${n0(after.rare.count)} on only 1-2 pixels)${after.palette ? `, ${n0(after.palette.offPixels)} pixels outside the palette` : ''}`,
    ...(prov.data ? [`provenance: ${prov.data.record} (made from ${prov.data.from}; palette: ${paletteField ? `${paletteField.colours} colours from ${paletteField.source}` : 'none'})`] : []),
    ...(receipt.run ? [`receipt: ${receipt.run}`] : []),
    `Look at it enlarged next to the original (pixelriver zoom ${data.out}; pixel-art.md section 8) and record these steps under Integration on the asset page.`,
    ...outsideRun(project, receipt.run, outFile),
  ];
  return { data, text: lines.join('\n') };
}

/** The `next:` line for a file a command wrote into the game outside a recipe run (hand-in-words.mts outsideRunNext), as a list. */
function outsideRun(project: string | null, receipt: string | null, outFile: string): string[] {
  const next = project && receipt ? outsideRunNext(project, [outFile]) : null;
  return next ? [next] : [];
}

/** A palette file inside the project as its project path (the page or file the ramps came from), else as typed. */
function paletteSource(project: string | null, cwd: string, source: string) {
  if (source === 'inline' || !project) return source;
  return inProject(project, path.resolve(cwd, source)) ?? toPosix(source);
}

/** The processing line the output's provenance record keeps: every step that changed the pixels. */
function processingText({ box, frame, summary, fit, placed, fitted, resampled, forced, palette, sampleMode, alphaThreshold, trimmed, matte }: {
  box: { x: number; y: number; width: number; height: number }; frame: Frame; summary: CleanGrid; fit: number[] | null; placed: Placed | null; fitted: { from: number[]; to: number[] } | null; resampled: CleanRead['resampled']; forced: string | null; palette: PaletteField | null;
  sampleMode: string; alphaThreshold: number; trimmed: boolean; matte: { cleared: number; background: string | null } | null;
}) {
  const steps = [];
  if (trimmed) steps.push(`trimmed to the subject ${box.width}x${box.height} at ${box.x},${box.y} of ${frame.width}x${frame.height}`);
  if (matte?.cleared) steps.push(`flat ${matte.background} background made transparent`);
  if (fit) steps.push(`--fit ${wh(fit)}: ${summary.factor}x${summary.factor} px cells (factor ${summary.factor}), ${wh(summary.native)} bottom-aligned`);
  else if (summary.method) steps.push(`${summary.method} grid, ${wh(summary.cell)} px cells at offset ${summary.offset.join(',')}, native ${wh(summary.native)}`);
  else steps.push('no pixel grid (1 px)');
  if (fitted) steps.push(`${wh(fitted.from)} art pixels fitted to ${wh(fitted.to)} by leaving out whole rows and columns`);
  if (resampled) steps.push(`${wh(resampled.from)} art pixels resampled to ${wh(resampled.to)} at ${resampled.factor}x${resampled.factor} px cells (a whole-number downsample)`);
  if (placed) steps.push(`placed ${placed.anchor === 'bottom' ? 'bottom centre' : 'centred'} on a transparent ${wh(placed.size)} canvas at ${placed.at.join(',')}`);
  if (forced) steps.push(forced.replace(': this is a downsample; check at 1x', ' (a downsample)'));
  steps.push(`${sampleMode === 'mode' ? 'most common' : 'centre'} colour per cell`);
  steps.push(palette ? `snapped to ${palette.colours} colours from ${palette.source}` : 'no palette snap');
  steps.push(`1-bit alpha at ${alphaThreshold}`);
  return `pixelriver sprite clean: ${steps.join('; ')}`;
}

/**
 * In a project, the output's provenance record made from the input's (deriveAssetMeta, with the palette as a field and
 * the receipt the step wrote), then the asset pages' record blocks refreshed. Never fails the clean: a missing source
 * record or an output outside the project becomes a note naming the fix.
 */
async function record(project: string | null, file: string, outFile: string, { rel, palette, processing, receipt }: { rel: Rel; palette?: PaletteField | null; processing: string; receipt: ReceiptLink | null }): Promise<{ data: RecordData | null; notes: string[] }> {
  if (!project) return { data: null, notes: [] };
  let r: ReturnType<typeof deriveAssetMeta>;
  try {
    r = deriveAssetMeta(project, file, outFile, { processing, palette, receipt });
  } catch (err) {
    if (field(field(field(err, 'details'), 'error'), 'code') === 'provenance-missing') {
      return { data: null, notes: [`${rel(file)} has no provenance record, so ${rel(outFile)} got none: record the source (pixelriver provenance add <in.png> --source <capability> --how "<how it was made>"), then run this command again`] };
    }
    return { data: null, notes: [`no provenance record written: ${String(field(err, 'message') ?? err).split('\n')[0]}`] };
  }
  const { refreshAssetBlocks } = await import('../wiki-records.mts');
  const pages = await refreshAssetBlocks(project);
  return { data: { record: toPosix(path.relative(project, r.record)), from: r.from, palette, pages }, notes: [] };
}
