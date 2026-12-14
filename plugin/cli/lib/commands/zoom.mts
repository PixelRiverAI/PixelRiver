// `pixelriver zoom <file> [--rect x,y,w,h] [--scale N] [--match <other>] [--out zoom.png]`: a crop and enlargement of
// a picture (a PNG through png.mts: zero dependencies, no Python or image library; a JPEG, WebP or GIF through
// Chromium: ../picture.mts), written as a PNG, to look at pixels up close. A whole-number
// --scale copies every pixel into a block: one pixel size everywhere, hard edges, a cleaned sprite at 1x beside its
// source (pixel-art.md section 8). A decimal --scale, or --match, resamples (a box filter when shrinking, nearest-neighbour
// when enlarging). --match <capture.png> takes --rect in that image's pixels and crops the same region of this one at
// the size that image's crop gets: the short sides fitted, the long side centred (the scaffolds' scale.ts and pixelriver
// compare's one height), so a 1536-wide target crop lines up with a 1280- or 1920-wide capture crop. The default output
// goes to .pixelriver/zoom/<name>-<x>-<y>-<w>x<h>-<N>x[-match-<other>].png (git-ignored). A file written with --out in a
// project, from a file with a provenance record, gets a record made from it (derivedFrom: the source, its hash, the zoom),
// so a resized or cropped asset still leads back to the call that made its first bytes.
// A --rect on a locked lead (zoomed, or as the --match image) ends with the `pixelriver scene regions --add` line that keeps
// the crop as a named region, in the lead's pixels.
// The pixel-art sentences (one pixel size everywhere, pixel-art.md section 8) are said only where the game is pixel art
// (pixel-tools.mts pixelArtGame); a vector, ink, paint or 3D game gets plain words, and outside a game they are
// said as advice for pixel art.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fitMap, resampleRect, zoomFrame } from '../compare.mts';
import { field } from '../guards.mts';
import { CliError, usage } from '../output.mts';
import { toPosix } from '../paths.mts';
import { nearestProjectRoot } from '../project-root.mts';
import { deriveAssetMeta } from '../services/provenance.mts';
import { heldChromium, openChromium, readPicture } from '../picture.mts';
import { pixelArtGame } from '../pixel-tools.mts';
import type { PixelArtGame } from '../pixel-tools.mts';
import type { DecodePage, Picture, PictureDeps } from '../picture.mts';
import { encodePng } from '../png.mts';
import { findProjectRoot } from '../project.mts';
import { sceneOfLead } from '../scene-store.mts';
import { ensureScratch } from '../services/ledger.mts';
import { samePath } from './compare.mts';
import type { CommandContext } from './index.mts';

/** The command's context: `env` and `deps` are test seams (the environment Playwright is found in, Chromium itself). */
type Ctx = CommandContext & { env?: Record<string, string | undefined>; deps?: PictureDeps };

/** A zoom result as `keepPointer` may add to it. */
type Zoomed = { data: Record<string, unknown>; text: string };

const USAGE = 'usage: pixelriver zoom <file> [--rect x,y,w,h] [--scale N] [--match <other>] [--out <zoom.png>]';
/** Largest scale accepted, and the largest image written (the contact sheet's cap). */
const MAX_SCALE = 64;
export const MAX_ZOOM_PIXELS = 36_000_000;
/** The default scale aims at about this many pixels on the long side, between 2x and 8x. */
const DEFAULT_LONG_SIDE = 1024;
/** Slack for the fitted mapping's edges, in pixels of the --match image. */
const EDGE = 1e-6;

/** --rect "x,y,w,h" clipped to `bounds` (the image, or the --match image); refused when it starts outside it or is empty. */
function parseRect(value: unknown, bounds: { width: number; height: number }) {
  const parts = String(value).split(',').map((v) => Number(v.trim()));
  if (parts.length !== 4 || !parts.every((v) => Number.isInteger(v) && v >= 0) || parts[2] < 1 || parts[3] < 1) usage('--rect must be x,y,w,h in whole pixels, e.g. 120,40,64,48 (w and h at least 1)');
  const [x, y, w, h] = parts;
  if (x >= bounds.width || y >= bounds.height) usage(`--rect starts at ${x},${y}, outside the ${bounds.width}x${bounds.height} image`);
  return { x, y, width: Math.min(w, bounds.width - x), height: Math.min(h, bounds.height - y), clipped: x + w > bounds.width || y + h > bounds.height };
}

/** --scale: a number above 0 and at most 64, written plainly (2, 1.5, 0.5). */
function parseScale(value: unknown) {
  const scale = Number(value);
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(String(value).trim()) || !(scale > 0) || scale > MAX_SCALE) {
    usage(`--scale must be a number above 0 and at most ${MAX_SCALE}, e.g. 2 or 1.5 (a whole number keeps one pixel size everywhere)`);
  }
  return scale;
}

/** The pixel-art reading of a whole-number zoom (pixel-art.md section 8). */
const PIXEL_OPEN = 'one pixel size everywhere, hard edges, no blur (pixel-art.md section 8)';
/** The sentence that ends a whole-number zoom: pixel-art words for a pixel-art game, plain words for another, both when unknown. */
function openWords(art: PixelArtGame): string {
  if (art.pixel === true) return `Open it: ${PIXEL_OPEN}.`;
  const plain = 'Open it and compare shapes, lines, edges and colours up close';
  return art.pixel === false ? `${plain}.` : `${plain}; for pixel art: ${PIXEL_OPEN}.`;
}
/** What a resampled zoom says of edges: where pixel edges can be judged, or that the resample softens lines. */
function edgeWords(art: PixelArtGame): string {
  const pixel = 'judge pixel edges only at a whole-number --scale without --match (pixel-art.md section 8)';
  if (art.pixel === true) return pixel;
  return art.pixel === false ? 'a resample softens fine lines and edges, so judge line weight at a whole-number --scale without --match' : `for pixel art, ${pixel}`;
}

const orientation = (img: { width: number; height: number }) => (img.width > img.height ? 'landscape' : img.width < img.height ? 'portrait' : 'square');
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const fmt = (n: number, digits = 3) => String(+n.toFixed(digits));

/**
 * How the --match image's pixels map onto this frame: the short sides fitted (heights for landscape or square images,
 * widths for portrait ones), the long side centred. `offset` is where this frame's top-left falls in the match image's
 * pixels, `cover` the part of the match image this frame shows (it may reach past its edges).
 */
function fitMatch(frame: Picture, other: Picture, names: { file: string; match: string }) {
  const [a, b] = [orientation(frame), orientation(other)];
  if ((a === 'landscape' && b === 'portrait') || (a === 'portrait' && b === 'landscape')) {
    throw new CliError(`${names.file} is ${a} (${frame.width}x${frame.height}) and ${names.match} ${b} (${other.width}x${other.height}): zoom each with a rect in its own pixels`, 2);
  }
  // compare.mts fitMap: this frame onto the match image (the fit `pixelriver scene regions` uses for a lead and a capture)
  const fit = fitMap(frame, other);
  const s = fit.inverse;
  const offset = [fit.dx, fit.dy];
  const cover = { x0: offset[0], y0: offset[1], x1: offset[0] + frame.width / s, y1: offset[1] + frame.height / s };
  return { axis: fit.axis, s, offset, cover };
}

/** The rect (in the match image's pixels) cut to the whole pixels this frame shows; refused when nothing is left. */
function clipToCover(rect: { x: number; y: number; width: number; height: number; clipped: boolean }, fit: ReturnType<typeof fitMatch>, names: { file: string; match: string }) {
  const { cover } = fit;
  const x0 = Math.max(rect.x, Math.ceil(cover.x0 - EDGE));
  const y0 = Math.max(rect.y, Math.ceil(cover.y0 - EDGE));
  const x1 = Math.min(rect.x + rect.width, Math.floor(cover.x1 + EDGE));
  const y1 = Math.min(rect.y + rect.height, Math.floor(cover.y1 + EDGE));
  const shows = fit.axis === 'height' ? `x ${fmt(Math.max(0, cover.x0), 1)}-${fmt(cover.x1, 1)}` : `y ${fmt(Math.max(0, cover.y0), 1)}-${fmt(cover.y1, 1)}`;
  if (x1 <= x0 || y1 <= y0) {
    throw new CliError(`--rect ${rect.x},${rect.y},${rect.width},${rect.height} of ${names.match} lies outside the part of it ${names.file} shows (${shows}; the ${fit.axis}s fitted, centred): pick a rect inside it, or zoom each image with a rect in its own pixels`, 2);
  }
  const cut = x0 !== rect.x || y0 !== rect.y || x1 !== rect.x + rect.width || y1 !== rect.y + rect.height;
  return { rect: { x: x0, y: y0, width: x1 - x0, height: y1 - y0, clipped: rect.clipped }, cut, shows };
}

export async function run({ argv, flags, cwd, env, deps }: Ctx) {
  for (const [k, v] of Object.entries(flags)) {
    if (['json', 'cwd', 'help'].includes(k)) continue;
    if (!['rect', 'scale', 'match', 'out'].includes(k)) usage(`pixelriver zoom takes --rect, --scale, --match, --out and --json. ${USAGE}`);
    if (typeof v !== 'string') usage(`--${k} needs a value. ${USAGE}`);
  }
  const [file, ...extra] = argv;
  if (!file || extra.length) usage(USAGE);
  const abs = path.resolve(cwd, file);
  const matchAbs = typeof flags.match === 'string' ? path.resolve(cwd, flags.match) : null;
  // one Chromium for the file and the --match image, started only for one that is no PNG, closed before anything is written
  const held = heldChromium<DecodePage>(deps?.browser ?? (() => openChromium(cwd, { env: env ?? process.env })));
  let frame, other;
  try {
    frame = await readPicture(abs, held.open, { shown: toPosix(file) });
    other = matchAbs !== null && typeof flags.match === 'string' ? await readPicture(matchAbs, held.open, { shown: toPosix(flags.match) }) : null;
  } finally {
    await held.close();
  }
  const names = { file: path.basename(file), match: other ? path.basename(String(flags.match)) : '' };
  const bounds = other ?? frame;
  let rect = flags.rect === undefined ? { x: 0, y: 0, width: bounds.width, height: bounds.height, clipped: false } : parseRect(flags.rect, bounds);
  // The default scale comes from the rect in the --match image's pixels, so both crops get the same one.
  const scale = flags.scale === undefined ? Math.min(8, Math.max(2, Math.floor(DEFAULT_LONG_SIDE / Math.max(rect.width, rect.height)))) : parseScale(flags.scale);
  const fit = other ? fitMatch(frame, other, names) : null;
  let cover = null;
  if (fit) {
    cover = clipToCover(rect, fit, names);
    rect = cover.rect;
  }
  const resampled = Boolean(fit) || !Number.isInteger(scale);
  const size = resampled ? [Math.round(rect.width * scale), Math.round(rect.height * scale)] : [rect.width * scale, rect.height * scale];
  if (size[0] < 1 || size[1] < 1) usage(`--scale ${fmt(scale)} makes the ${rect.width}x${rect.height} region ${size[0]}x${size[1]}: pick a larger --scale`);
  if (size[0] * size[1] > MAX_ZOOM_PIXELS) {
    throw new CliError(`the zoom would be ${size[0]}x${size[1]}, above ${MAX_ZOOM_PIXELS.toLocaleString('en-US')} pixels: pick a smaller --rect or --scale`, 2);
  }
  const label = `${fmt(scale)}x`;
  let out;
  if (typeof flags.out === 'string') out = path.resolve(cwd, flags.out);
  else {
    const root = findProjectRoot(cwd);
    ensureScratch(root);
    const stem = (p: string) => path.basename(p, path.extname(p)).replace(/[^\w.-]+/g, '-');
    out = path.join(root, '.pixelriver', 'zoom', `${stem(file)}-${rect.x}-${rect.y}-${rect.width}x${rect.height}-${label}${other ? `-match-${stem(String(flags.match))}` : ''}.png`);
  }
  if (samePath(out, abs)) usage('--out must not be the input file');
  if (matchAbs && samePath(out, matchAbs)) usage('--out must not be the --match file');
  const source = fit
    ? { x: (rect.x - fit.offset[0]) * fit.s, y: (rect.y - fit.offset[1]) * fit.s, width: rect.width * fit.s, height: rect.height * fit.s }
    : { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, encodePng(resampled ? resampleRect(frame, source, size[0], size[1]) : zoomFrame(frame, rect, scale)));
  const shown = toPosix(path.relative(cwd, out)) || toPosix(out);
  const data = { out: shown, from: [frame.width, frame.height], rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, scale, size };
  const clip = rect.clipped ? ' (clipped to the image)' : '';
  // a file written where it was asked (--out) records the file it was made from, so what made its first bytes stays known
  const derived = typeof flags.out === 'string'
    ? recordSource(cwd, abs, out, `pixelriver zoom${flags.rect !== undefined ? ` --rect ${rect.x},${rect.y},${rect.width},${rect.height}` : ''} --scale ${fmt(scale)}${other ? ` --match ${toPosix(String(flags.match))}` : ''}: ${rect.width}x${rect.height} at ${rect.x},${rect.y} of the ${frame.width}x${frame.height} image to ${size[0]}x${size[1]}, ${resampled ? 'resampled' : 'nearest-neighbour'}`)
    : null;
  // a crop of a locked lead (zoomed, or the --match image): offer to keep it as a named region, in the lead's pixels
  const pointer = flags.rect === undefined ? (r: Zoomed) => r : keepPointer(cwd, abs, matchAbs, fit ? source : null, rect);
  const keep = (r: Zoomed): Zoomed => {
    const res = pointer(r);
    if (!derived) return res;
    return { data: { ...res.data, ...(derived.record ? { record: derived.record } : {}) }, text: `${res.text}\n${derived.line}` };
  };
  const art = pixelArtGame(cwd);
  if (!resampled) {
    return keep({
      data,
      text: `wrote ${shown}: ${rect.width}x${rect.height} at ${rect.x},${rect.y}${clip} of the ${frame.width}x${frame.height} image, ${scale}x nearest-neighbour (${size[0]}x${size[1]}). ${openWords(art)}`,
    });
  }
  const edges = edgeWords(art);
  if (!fit) {
    return keep({
      data: { ...data, resampled: true },
      text: `wrote ${shown}: ${rect.width}x${rect.height} at ${rect.x},${rect.y}${clip} of the ${frame.width}x${frame.height} image, ${label} resampled (${size[0]}x${size[1]}). Compare regions, shapes and colours; ${edges}.`,
    });
  }
  // fit is set only when other is (fitMatch above), and cover is set whenever fit is: both are non-null from here
  const len = fit.axis === 'height' ? other!.width : other!.height;
  const [c0, c1] = fit.axis === 'height' ? [fit.cover.x0, fit.cover.x1] : [fit.cover.y0, fit.cover.y1];
  const sides = fit.axis === 'height' ? 'at the sides' : 'above and below';
  const shape = Math.abs(c0) < 0.5 && Math.abs(c1 - len) < 0.5
    ? 'the same shape'
    : c0 < 0
      ? `its ${fit.axis} fitted and centred; this image shows more ${sides}`
      : `its ${fit.axis} fitted and centred; this image shows ${cover!.shows} of it`;
  const cut = cover!.cut ? ` (clipped to the part this image shows: ${cover!.shows})` : clip ? ` (clipped to ${names.match})` : '';
  // clipped to the strip this image shows: the given rect's crop of the match image is another region and size, so name
  // the rect (and scale, as the default comes from the given rect) that crops it to match
  const pair = cover!.cut
    ? `. This image does not show the rest of the rect you gave: crop ${names.match} with --rect ${rect.x},${rect.y},${rect.width},${rect.height} --scale ${fmt(scale)} to match`
    : `, the size ${names.match}'s ${label} crop gets`;
  return keep({
    data: {
      ...data,
      resampled: true,
      match: {
        file: toPosix(String(flags.match)),
        from: [other!.width, other!.height],
        fit: 'short-side',
        axis: fit.axis,
        factor: [round3(fit.s), round3(fit.s)],
        offset: fit.offset.map(round3),
        source: { x: round3(source.x), y: round3(source.y), width: round3(source.width), height: round3(source.height) },
        ...(cover!.cut ? { clipped: true } : {}),
      },
    },
    text:
      `wrote ${shown}: the ${rect.width}x${rect.height} region at ${rect.x},${rect.y} of ${names.match}'s ${other!.width}x${other!.height} pixels${cut}, ` +
      `taken from this ${frame.width}x${frame.height} image at ${fmt(fit.s)}x (${shape}) and resampled to ${size[0]}x${size[1]}${pair}. ` +
      `Compare regions, shapes and colours with that crop; ${edges}. HUD panels anchored to the window's corners move with its shape: crop them with their own rects.`,
  });
}

/**
 * The provenance record of a file zoom wrote with --out inside a project, made from its source's (provenance.mts
 * deriveAssetMeta: the source's record with `derivedFrom` naming it, its hash and `processing`), and the line that says
 * so. Null outside a project, for a file outside it, and for a source with no record (a zoom of a capture to look at:
 * the audit names an asset no record covers); a record that could not be written is a line naming why.
 */
function recordSource(cwd: string, abs: string, out: string, processing: string): { record: string | null; line: string } | null {
  const root = nearestProjectRoot(cwd);
  const rel = (p: string) => (root ? toPosix(path.relative(root, p)) : '');
  const inside = (p: string) => root !== null && rel(p) !== '' && !rel(p).startsWith('../') && !path.isAbsolute(rel(p));
  if (!root || !inside(abs) || !inside(out)) return null;
  try {
    const r = deriveAssetMeta(root, abs, out, { processing });
    return { record: toPosix(path.relative(root, r.record)), line: `provenance: ${toPosix(path.relative(root, r.record))} (made from ${r.from})` };
  } catch (err) {
    if (field(field(field(err, 'details'), 'error'), 'code') === 'provenance-missing') return null;
    return { record: null, line: `no provenance record written for ${rel(out)}: ${String(field(err, 'message') ?? err).split('\n')[0]}` };
  }
}

/**
 * The "keep this crop as a named region" line for a --rect on a locked lead, as a function of the result (the result
 * unchanged when neither image is one). The rect goes out in the lead's pixels: with --match it is in the match image's
 * pixels, so a zoomed lead's crop is the fitted source rect, rounded to whole pixels, and a --match lead's is the rect.
 * @param abs the zoomed file
 * @param source the zoomed file's region under --match
 */
function keepPointer(cwd: string, abs: string, matchAbs: string | null, source: { x: number; y: number; width: number; height: number } | null, rect: { x: number; y: number; width: number; height: number }) {
  let lead = null;
  let r = null;
  try {
    const root = findProjectRoot(cwd);
    lead = sceneOfLead(root, abs);
    if (lead) {
      if (source) {
        const [x0, y0] = [Math.round(source.x), Math.round(source.y)];
        r = { x: x0, y: y0, width: Math.round(source.x + source.width) - x0, height: Math.round(source.y + source.height) - y0 };
      } else r = rect;
    } else if (matchAbs) {
      lead = sceneOfLead(root, matchAbs);
      r = rect;
    }
  } catch {
    lead = null;
  }
  if (!lead || !r || r.width < 1 || r.height < 1) return (res: Zoomed) => res;
  const add = `pixelriver scene regions ${lead.id} --add <name>=${r.x},${r.y},${r.width},${r.height} --px`;
  return (res: Zoomed) => ({
    data: { ...res.data, scene: { id: lead.id, keep: add } },
    text: `${res.text}\nkeep this crop as a named region of ${lead.id} (in the lead's pixels), measured against every capture at matched scale with crop pairs: ${add}`,
  });
}
