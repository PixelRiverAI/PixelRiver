// `pixelriver pixel add [--dir tools/pixel-kit] [--force]` and
// `pixelriver pixel stats <picture> [--height <rows>|auto] [--palette <file|hexes>] [--rect x,y,w,h] [--item <name>=<x,y,w,h>[:<lo>-<hi>]]… [--style heavy|light|none|<style id>] [--key <state>|none] [--map <out.png>]`
// (../pixel-tools.mts): the code-drawn pixel-art kit copied into a game (with the dither style it starts in), and a
// picture's ordered dither, edges and value. The picture is a PNG, or a JPEG, WebP or GIF read through Chromium
// (../picture.mts). With no --style and no style recorded for the game nothing is assumed: every dither line is information.
// With no --height, a pixel style's whole-number upscale (a 2x capture) is measured on its art grid all the same.
// `pixelriver pixel sample <picture> (--at [<name>=]x,y | --rect [<name>=]x,y,w,h)… [--radius n]`: the mean hex of each
// named point (a square of 2n+1 pixels) or rect, read from the picture as it is: the palette taken from a target.
// `pixelriver pixel subject <picture.png>`: one subject on a transparent or flat ground, clear of the edge (a concept
// picture checked before anything is spent on it; sprite-frames.mts pictureSubject), and the subject's pose as a fact.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { decodePng } from '../png.mts';
import { pictureSubject } from '../sprite-frames.mts';
import { SAMPLE_RADIUS_MAX, chooseStyle, formatPixelAdd, formatPixelStats, formatSamples, kitStyleDrift, pixelAdd, pixelStats, samplePicture, sampleWindows } from '../pixel-tools.mts';
import { CliError } from '../output.mts';
import { toPosix } from '../paths.mts';
import { heldChromium, openChromium, readPicture } from '../picture.mts';
import type { DecodePage, PictureDeps } from '../picture.mts';
import { samePath } from './compare.mts';
import { parsePalette } from '../sprite.mts';
import { collectRepeated } from '../args.mts';
import type { CommandContext, CommandResult } from './index.mts';

/** The command's context: `env` and `deps` are test seams (the environment Playwright is found in, Chromium itself). */
type Ctx = CommandContext & { env?: Record<string, string | undefined>; deps?: PictureDeps };

const STATS_USAGE = 'usage: pixelriver pixel stats <picture> [--height <rows>|auto] [--palette <file|hexes>] [--rect x,y,w,h] [--item <name>=<x,y,w,h>[:<lo>-<hi>]]… [--style heavy|light|none|<style id>] [--key <state>|none] [--map <out.png>] [--json]';
/** A usage error (exit 2). */
const usage = (message: string): never => {
  throw new CliError(message, 2);
};
const text = (v: string | boolean | undefined, name: string): string | undefined => {
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || !v) usage(`--${name} needs a value`);
  return String(v);
};

const SAMPLE_USAGE = 'usage: pixelriver pixel sample <picture> (--at [<name>=]x,y | --rect [<name>=]x,y,w,h)… [--radius <n>] [--json]';

/** Every value of a repeatable flag in argv order; a bare one is refused. */
function repeated(rawArgv: string[] | undefined, name: string, shape: string): string[] {
  const all = collectRepeated(Array.isArray(rawArgv) ? rawArgv : [], name);
  if (!all.length || all.some((v) => !v)) usage(`--${name} needs ${shape}`);
  return all;
}

/** Every --item value in argv order; a bare --item is refused. */
function itemValues(rawArgv: string[] | undefined): string[] {
  const all = collectRepeated(Array.isArray(rawArgv) ? rawArgv : [], 'item');
  if (!all.length || all.some((v) => !v)) usage('--item needs <name>=<x,y,w,h>[:<lo>-<hi>]');
  return all;
}

export async function run({ argv, flags, cwd, rawArgv, env, deps }: Ctx): Promise<CommandResult> {
  const [sub, ...rest] = argv;
  if (sub === 'add') {
    if (rest.length) usage(`Unexpected argument${rest.length === 1 ? '' : 's'}: ${rest.join(' ')}`);
    const result = pixelAdd(cwd, { dir: text(flags.dir, 'dir'), force: flags.force === true });
    return { data: result, text: formatPixelAdd(result) };
  }
  if (sub === 'stats') {
    const [image, ...extra] = rest;
    if (!image || extra.length) usage(STATS_USAGE);
    const h = text(flags.height, 'height');
    let height: number | 'auto' | null = null;
    if (h === 'auto') height = 'auto';
    else if (h !== undefined) {
      const rows = Number(h);
      if (!Number.isInteger(rows) || rows < 16 || rows > 4320) usage('--height must be auto (the picture\'s own pixel grid) or the art height in rows, a whole number from 16 to 4320 (e.g. 180 for a 320x180 game)');
      height = rows;
    }
    const file = path.resolve(cwd, image);
    const mapFlag = text(flags.map, 'map');
    const map = mapFlag === undefined ? null : path.resolve(cwd, mapFlag);
    if (map && samePath(map, file)) usage('--map must not be the image it measures');
    const pal = text(flags.palette, 'palette');
    let palette = null;
    if (pal !== undefined) {
      try {
        palette = parsePalette(pal, cwd);
      } catch (err) {
        usage(`--palette: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    // the style first: a usage error is said before any browser starts
    const style = chooseStyle(cwd, text(flags.style, 'style'));
    const items = flags.item === undefined ? [] : itemValues(rawArgv);
    // Chromium only for a picture that is no PNG; outside a game the current folder's Playwright is not loaded (game: false)
    const held = heldChromium<DecodePage>(deps?.browser ?? (() => openChromium(cwd, { env: env ?? process.env })));
    let picture;
    try {
      picture = await readPicture(file, held.open, { shown: toPosix(path.relative(cwd, file) || file) });
    } finally {
      await held.close();
    }
    const result = pixelStats(file, { cwd, picture, height, rect: text(flags.rect, 'rect') ?? null, items, style, map, key: text(flags.key, 'key'), palette });
    // a kit copy that does not start in the game's dither style draws another look than the one measured here
    result.warnings.push(...kitStyleDrift(cwd));
    return { data: result, text: formatPixelStats(result) };
  }
  if (sub === 'sample') {
    const [image, ...extra] = rest;
    if (!image || extra.length) usage(SAMPLE_USAGE);
    const at = flags.at === undefined ? [] : repeated(rawArgv, 'at', '[<name>=]x,y');
    const rects = flags.rect === undefined ? [] : repeated(rawArgv, 'rect', '[<name>=]x,y,w,h');
    if (!at.length && !rects.length) usage(`pixelriver pixel sample needs at least one --at or --rect. ${SAMPLE_USAGE}`);
    const r = text(flags.radius, 'radius');
    const radius = r === undefined ? 1 : Number(r);
    if (!/^\d+$/.test(r ?? '1') || radius > SAMPLE_RADIUS_MAX) usage(`--radius must be a whole number from 0 to ${SAMPLE_RADIUS_MAX}: the pixels each side of an --at point (1, the default, reads 3x3; 0 the pixel alone)`);
    const file = path.resolve(cwd, image);
    const shown = toPosix(path.relative(cwd, file) || file);
    const held = heldChromium<DecodePage>(deps?.browser ?? (() => openChromium(cwd, { env: env ?? process.env })));
    let picture;
    try {
      picture = await readPicture(file, held.open, { shown });
    } finally {
      await held.close();
    }
    const samples = samplePicture(picture, sampleWindows(picture, { at, rect: rects, radius }));
    const lossy = picture.lossy ? [`warning: ${shown} is lossy: compression shifts single pixels, so sample a window (--radius 2 or more) or a rect inside one colour`] : [];
    return {
      data: { image: shown, size: { width: picture.width, height: picture.height }, radius, samples },
      text: [formatSamples(shown, picture, samples), ...lossy].join('\n'),
    };
  }
  if (sub === 'subject') {
    const [image, ...extra] = rest;
    if (!image || extra.length) usage('usage: pixelriver pixel subject <picture.png> [--json]');
    for (const name of Object.keys(flags)) if (!['json', 'cwd', 'help'].includes(name)) usage(`pixelriver pixel subject takes no --${name}`);
    const file = path.resolve(cwd, image);
    const shown = toPosix(path.relative(cwd, file) || file);
    if (!existsSync(file)) usage(`${image} does not exist`);
    let img;
    try {
      img = decodePng(readFileSync(file));
    } catch (err) {
      throw new CliError(`${shown} could not be read as a PNG (${err instanceof Error ? err.message : String(err)})`, 1, { error: { code: 'picture-unreadable', fix: 'save the picture as a PNG' } });
    }
    const read = pictureSubject(img);
    const where = read.box ? ` at ${read.box.x},${read.box.y} ${read.box.width}x${read.box.height}` : '';
    const lines = [
      `${shown}: ${read.subjects === 1 ? 'one subject' : `${read.subjects} subjects`}${where}, on ${read.ground === 'transparent' ? 'a transparent ground' : read.ground === 'not flat' ? 'a ground that is not flat' : `a flat ground ${read.ground}`}`,
      // the pose is a fact here, never a finding: the 3D character recipe's check fails on closed
      ...(read.pose ? [`pose: ${read.pose.arms === 'spread' ? 'arms held away from the body' : read.pose.arms === 'closed' ? 'arms against the body or across it' : 'cannot tell'} (${read.pose.why})`] : []),
      ...read.findings.map((f) => `FAIL ${f.code}: ${f.message}`),
      ...(read.findings.length ? ['fix: paint it again: one subject, whole, on a transparent or one flat colour ground with a margin (pixelriver image --transparent), or pick another take'] : []),
    ];
    return { data: { image: shown, size: { width: img.width, height: img.height }, ...read }, text: lines.join('\n'), exitCode: read.findings.length ? 1 : 0 };
  }
  return usage(`pixelriver pixel needs a subcommand: add, stats, sample or subject${sub ? ` (got "${sub}")` : ''}`);
}
