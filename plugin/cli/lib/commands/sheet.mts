// `pixelriver sheet <out.png> <images…|folder> [--cols N] [--height H] [--no-labels] [--by-size] [--cover …]`, or `pixelriver sheet <images…>
// --out <out.png>` (with --out every path is an input, so "sheet a.png b.png --out c.png" never writes over a.png). The
// first form never writes over an existing image that this command did not write: four captures passed with no --out
// would otherwise put the sheet over the first one, and a critic packet's, playtest's or scenario report's sheet is
// evidence its report cites (only this command's sheets carry its mark).
import { existsSync } from 'node:fs';
import path from 'node:path';
import { collectRepeated } from '../args.mts';
import { CliError, count, usage } from '../output.mts';
import { toPosix } from '../paths.mts';
import { sameFile } from '../same-file.mts';
import { visibleText } from '../services/pages.mts';
import { expandImages, gridBySize, isSheet, writeSheet } from '../sheet.mts';
import type { Rect } from '../sheet.mts';
import { VIEWPORTS } from '../viewports.mts';
import type { CommandContext } from './index.mts';

const GLOBAL_FLAGS = Object.freeze(['json', 'cwd', 'help']);
const FLAGS = Object.freeze(['out', 'cols', 'height', 'labels', 'by-size', 'cover']);
const USAGE = 'pixelriver sheet <out.png> <images…|folder> [--cols N] [--height H] [--by-size] [--no-labels] [--cover <image>=<x,y,w,h>]…, or pixelriver sheet <images…|folder> --out <out.png> [the same options]';

const intFlag = (flags: CommandContext['flags'], k: string, min: number, max: number) => {
  if (flags[k] === undefined || flags[k] === false) return undefined;
  if (flags[k] === true) usage(`--${k} needs a value: an integer from ${min} to ${max}`);
  const n = Number(flags[k]);
  if (!Number.isInteger(n) || n < min || n > max) usage(`--${k} must be an integer from ${min} to ${max}`);
  return n;
};

/** Each --cover <image>=<x,y,w,h>: the rectangles to paint over, by the image's path. */
function coversOf(ctx: CommandContext, files: readonly string[]) {
  const covers = new Map<string, Rect[]>();
  if (ctx.flags.cover === undefined) return covers;
  for (const v of collectRepeated(ctx.rawArgv ?? [], 'cover')) {
    const m = /^(.+)=(\d+),(\d+),(\d+),(\d+)$/.exec(v);
    const file = m && files.find((f) => sameFile(f, path.resolve(ctx.cwd, m[1])));
    if (!m || !file) usage(`--cover takes <image>=<x,y,w,h>: one of the sheet's images and a rectangle in its own whole pixels (got "${visibleText(v).slice(0, 80)}")`);
    covers.set(file, [...(covers.get(file) ?? []), [Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])]]);
  }
  if (!covers.size) usage('--cover needs <image>=<x,y,w,h>');
  return covers;
}

/** @param ctx */
export async function run(ctx: CommandContext) {
  const { argv, flags, cwd } = ctx;
  for (const name of Object.keys(flags)) if (!GLOBAL_FLAGS.includes(name) && !FLAGS.includes(name)) usage(`pixelriver sheet does not take --${name}. Usage: ${USAGE}`);
  if (flags.labels === true) usage('--no-labels turns the labels off (labels are on by default)');
  if (flags.out === true) usage('--out needs the path of the sheet: --out <out.png>');
  const named = typeof flags.out === 'string' && flags.out.trim() !== '';
  const [out, ...inputs] = named ? [(flags.out as string).trim(), ...argv] : argv;
  if (!out || !inputs.length) usage('pixelriver sheet needs an output PNG and at least one image: pixelriver sheet <out.png> <images…|folder>, or pixelriver sheet <images…> --out <out.png>');
  if (!/\.png$/i.test(out)) usage(`the sheet is written as PNG: name it <something>.png (got ${out})`);
  const cols = intFlag(flags, 'cols', 1, 64);
  const height = intFlag(flags, 'height', 32, 2000);
  const files = expandImages(inputs.map((p) => path.resolve(cwd, p)));
  if (!files.length) usage('no PNG images found in the paths given');
  const abs = path.resolve(cwd, out);
  if (files.some((f) => sameFile(f, abs))) usage(`the output ${out} is also an input: write the sheet somewhere else`);
  if (!named && existsSync(abs) && !isSheet(abs)) usage(`${out} is an existing image that pixelriver sheet did not write, and without --out the first path is where the sheet goes: name the sheet with --out <out.png> (every path is then an input), or give a new file or an earlier sheet first`);
  const covers = coversOf(ctx, files);
  if (covers.size && flags['by-size'] === true) usage('--cover and --by-size do not go together');
  let sheet;
  const layout = flags['by-size'] === true ? gridBySize(files, VIEWPORTS.map((v) => v.id)) : null;
  try {
    // --by-size: captures named <shot>-<size>.png go one row per shot, one column per size.
    sheet = layout
      ? writeSheet({ out: abs, ...layout, height, showLabels: flags.labels !== false, mark: true })
      : writeSheet({ out: abs, files, cols, height, showLabels: flags.labels !== false, mark: true, covers });
  } catch (err) {
    throw new CliError(`sheet: ${(err as Error).message}`, 1); // as Error: not checked; writeSheet throws Error (its own and the PNG reader's) and Node's own fs errors
  }
  const rel = toPosix(path.relative(cwd, sheet.out)) || sheet.out;
  const order = layout ? layout.grid.flat() : files;
  const names = order.map((f, i) => `${i + 1}. ${f ? visibleText(toPosix(path.relative(cwd, f))).replace(/\s+/g, ' ') : 'missing'}`);
  return { data: { ...sheet, files }, text: `sheet: ${rel} (${count(files.length, 'image')}, ${sheet.width}x${sheet.height}, tiles ${sheet.tileHeight} px high)\n${names.join(' · ')}` };
}
