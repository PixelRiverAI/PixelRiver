// `pixelriver diff <a.png> <b.png> [more frames…] [--out <strip.png>]`: two or more frames of the same size side by side
// with a difference tile (pink marks every pixel that changes between one frame and the next) and the share of the frame
// that changes: flame flicker, an idle bob or a hit flash read from two captures, as the critic packet's motion strips do.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CliError, usage } from '../output.mts';
import { toPosix } from '../paths.mts';
import { decodePng, encodePng } from '../png.mts';
import { isStill, motionShare } from '../closeups.mts';
import { motionStripImage } from '../critic-packet.mts';
import { findProjectRoot } from '../project.mts';
import type { CommandContext } from './index.mts';

const FLAGS = Object.freeze(['out', 'json', 'cwd', 'help']);
/** The most frames one strip lays out. */
export const MAX_DIFF_FRAMES = 12;
const USAGE = 'pixelriver diff <a.png> <b.png> [more frames…] [--out <strip.png>]';

/** A frame as decodePng gives it. */
type Frame = ReturnType<typeof decodePng>;

/**
 * What changes between frames given in order: the largest share of the frame that changes between one frame and the
 * next (each channel past the motion threshold), whether that is still (nothing moves), and the strip image (the frames,
 * then the difference tile). Frames of another size than the first are refused: a diff of a resized frame marks
 * everything.
 */
export function frameDiff(frames: Frame[], names: string[]): { share: number; still: boolean; image: ReturnType<typeof motionStripImage> } {
  if (frames.length < 2) throw new CliError('pixelriver diff needs at least two frames', 2);
  const [first] = frames;
  frames.forEach((f, i) => {
    if (f.width !== first.width || f.height !== first.height) throw new CliError(`${names[i]} is ${f.width}x${f.height} and ${names[0]} is ${first.width}x${first.height}: frames of one size only (capture both at the same size, or crop the same region of each with pixelriver zoom --rect)`, 2);
  });
  const share = motionShare(frames);
  // each frame labelled with its order (+0, +1, …): the command knows no times, only the order given
  return { share, still: isStill(share), image: motionStripImage(frames, frames.map((_, i) => i), share, 'f') };
}

/** @param ctx */
export async function run({ argv, flags, cwd }: CommandContext) {
  for (const name of Object.keys(flags)) if (!FLAGS.includes(name)) usage(`pixelriver diff does not take --${name}. Usage: ${USAGE}`);
  if (flags.out === true) usage('--out needs the path of the strip: --out <strip.png>');
  if (argv.length < 2) usage(`pixelriver diff needs two frames or more, in order: ${USAGE}`);
  if (argv.length > MAX_DIFF_FRAMES) usage(`pixelriver diff lays out at most ${MAX_DIFF_FRAMES} frames (got ${argv.length})`);
  const files = argv.map((f) => path.resolve(cwd, f));
  for (const [i, f] of files.entries()) {
    if (!existsSync(f)) usage(`no such file ${argv[i]}`);
    if (!/\.png$/i.test(f)) usage(`${argv[i]}: pixelriver diff reads PNG frames (a capture, a screenshot)`);
  }
  const frames = files.map((f, i) => {
    try {
      return decodePng(readFileSync(f));
    } catch (err) {
      throw new CliError(`${argv[i]}: not a PNG it can read (${String(err instanceof Error ? err.message : err).split('\n')[0]})`, 1);
    }
  });
  const d = frameDiff(frames, argv);
  const root = findProjectRoot(cwd);
  const stem = (f: string) => path.basename(f, path.extname(f));
  const out = typeof flags.out === 'string' && flags.out.trim() ? path.resolve(cwd, flags.out.trim()) : path.join(root, '.pixelriver', 'diff', `${stem(files[0])}-vs-${stem(files[files.length - 1])}.png`);
  if (!/\.png$/i.test(out)) usage(`the strip is written as PNG: name it <something>.png (got ${flags.out})`);
  if (files.some((f) => path.resolve(f) === out)) usage('the output is also one of the frames: write the strip somewhere else');
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, new Uint8Array(encodePng(d.image)));
  const rel = toPosix(path.relative(cwd, out)) || out;
  const pct = `${Math.round(d.share * 1000) / 10}%`;
  const verdict = d.still ? 'nothing changes between the frames: still' : `${pct} of the frame changes between one frame and the next at most (pink in the last tile marks where)`;
  return { data: { out, frames: files, share: d.share, still: d.still }, text: `diff: ${rel} (${frames.length} frames, ${frames[0].width}x${frames[0].height}): ${verdict}. Look at the strip for what moves: the share counts every changing pixel (particles, a HUD timer, a character), so it is no verdict by itself` };
}
