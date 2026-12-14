// The sprite.check step: checkSprite on the `image` input, with the `palette` input when one is bound. It passes with
// 1-bit alpha, the file's own width and height the `size` option when one is given (a sprite is at its native size: a
// file twice that size is an upscale, and fails), and no pixel off the palette when one is given. It says what it
// measured either way: the alpha, the semi-transparent pixels, the colours, the width and height, the pixel grid it
// detects (for information: a sprite drawn in blocks is no upscale), the pixels off the palette.
// With the `frames` input (the frame data sprite frames wrote) the image is a sheet and the clip is checked (checkClip):
// `size` is each frame's size and `count` the frames asked; it fails on the clip's problems (a wrong count or size, a
// sheet that does not match its data, an empty frame, a subject on a side edge of its cell, semi-transparent or
// off-palette pixels, and a clip drawn from the run's master not at the master's size: `width`, `height`), and its
// warnings (drift, identical neighbours, a seam hitch) are the attempt's notes, a drift of the lowest row naming the
// anchor option of the run's frames step. A clip drawn from the run's master says
// what it measured against the bounds of its scale, pass or fail (`details.note`, `details.limits.scale`). The colours
// the frame data says the clip kept beside its master's palette are on the palette, and `kept` says how many.
// A fail says each measure it failed on as data too: `details.failed`, one { measure, limit } a reason. Pass or fail,
// `details.limits` holds what each measure it holds to was asked to be (by the measure's key), so a page can show every
// measure beside its limit. Where the subject is, pass or fail: `measured.box` (x, y, width, height in the checked
// picture's own pixels: the sprite's subject; for a clip its tallest frame's, on the sheet, with the frame's number in
// `details.boxFrame`: where, not how much, so no reader of the measures shows it).
// A sprite the run's clean sized itself from a painting is also held to its size by its subject (subjectMiss): a subject
// a quarter of the size's area or less fails (`subject`), said beside what the clean said it placed (`measured.placed`).
import { readFileSync } from 'node:fs';
import { FAR_UNDER } from '../../commands/sprite.mts';
import { field, isRecord } from '../../guards.mts';
import { CliError } from '../../output.mts';
import { decodePng } from '../../png.mts';
import { checkSprite, subjectBox } from '../../sprite.mts';
import { checkClip, readFrameFile } from '../../sprite-frames.mts';
import type { FailedMeasure } from '../../sprite-frames.mts';
import { runNow } from '../choices.mts';
import type { Executor, StepPlan } from '../executors.mts';
import { inputOf, numberOption, paletteOf, relTo, requiredInput, textOption } from './common.mts';

/**
 * The master's subject size in art pixels that the clip of the `frames` input was drawn from (the sprite.frames step's
 * details: `master`), when that input is a take of this run or a parent's; null otherwise.
 */
function masterArt(made: ReturnType<typeof madeWith>): [number, number] | null {
  return wholePair(field(made?.details, 'master'));
}

const wholePair = (v: unknown): [number, number] | null => (Array.isArray(v) && v.length === 2 && v.every((x) => Number.isInteger(x) && Number(x) > 0) ? [Number(v[0]), Number(v[1])] : null);

/**
 * The step and the record of the attempt that made the take bound to input `port` (its type and its details), when that
 * input is a take of this run or a parent's (a reused step's record comes with its reuse line); null otherwise.
 */
function madeWith(root: string, plan: StepPlan, port: string): { step: string; type: string | null; details: unknown } | null {
  const from = plan.inputs.find((i) => i.name === port)?.from;
  if (!from || !('take' in from)) return null;
  const s = runNow(root, plan.run)?.model.steps.get(from.take.step);
  if (!s) return null;
  const records = s.reused?.records;
  const record = s.reused ? (Array.isArray(records) ? records : []).find((r) => isRecord(r) && r.attempt === from.take.attempt) : s.attempts.find((a) => a.attempt === from.take.attempt)?.finished;
  return { step: from.take.step, type: s.body?.kind === 'tool' ? s.body.type : null, details: field(record, 'details') };
}

/**
 * A sprite the run's clean sized itself from a painting (its record: a model's art read on a grid and brought to the
 * size asked, `noisy`) is held to that size by its subject too: a subject a quarter of the size's area or less is a
 * misread or a miss (the bound the clean refuses a painting by: FAR_UNDER), never a sprite. Its sentence says what the
 * clean said it placed beside what the check finds; null when the subject is over that bound, or the clean read no
 * painting (a sprite drawn or brought is as large as it was made).
 */
export function subjectMiss(found: readonly [number, number], size: readonly [number, number], clean: unknown): string | null {
  if (field(clean, 'noisy') !== true || found[0] * found[1] > FAR_UNDER * size[0] * size[1]) return null;
  const placed = wholePair(field(field(clean, 'placed'), 'native'));
  const said = placed ? ` (the clean said it placed ${placed[0]}x${placed[1]})` : '';
  return `its subject is ${found[0]}x${found[1]} pixels${said}, a quarter of the ${size[0]}x${size[1]} asked or less: a painting the run sized itself comes out near the size asked, so this is a misread or a miss, not a sprite`;
}

/**
 * Where a clip's subject is, for a page to draw: the box of its tallest frame's subject (the widest of the tallest), in
 * the sheet's own pixels (`box`: x, y, width, height), and that frame's number from 1 (`boxFrame`). Nothing for a clip
 * whose every frame is empty.
 */
export function clipBox(perFrame: ReadonlyArray<{ box: { x: number; y: number; width: number; height: number } | null }>, cols: number, frameWidth: number, frameHeight: number): { box?: [number, number, number, number]; boxFrame?: number } {
  let at = -1;
  perFrame.forEach((p, i) => {
    const b = p.box;
    const best = at >= 0 ? perFrame[at].box : null;
    if (b && (!best || b.height > best.height || (b.height === best.height && b.width > best.width))) at = i;
  });
  const b = at >= 0 ? perFrame[at].box : null;
  if (!b || cols < 1) return {};
  return { box: [(at % cols) * frameWidth + b.x, Math.floor(at / cols) * frameHeight + b.y, b.width, b.height], boxFrame: at + 1 };
}

export const spriteCheckStep: Executor = async (plan, ctx) => {
  const image = requiredInput(plan, 'image');
  let frame;
  try {
    frame = decodePng(readFileSync(image));
  } catch (err) {
    throw new CliError(`${relTo(ctx.root)(image)} does not read as a PNG: ${err instanceof Error ? err.message : String(err)}`, 1, { error: { code: 'file-unreadable', fix: 'the step before it makes a PNG: look at what it made' } });
  }
  const paletteFile = inputOf(plan, 'palette')?.file;
  const palette = paletteFile !== undefined ? paletteOf(paletteFile, ctx.root) : null;
  const asked = textOption(plan, 'size');
  const size = asked === undefined ? null : asked.toLowerCase();
  const count = numberOption(plan, 'count') ?? null;
  const framesFile = inputOf(plan, 'frames')?.file;
  if (framesFile !== undefined) {
    const data = readFrameFile(framesFile, relTo(ctx.root)(framesFile));
    const wanted = size === null ? null : size.split('x').map(Number);
    const clip = madeWith(ctx.root, plan, 'frames');
    const master = masterArt(clip);
    const r = checkClip(frame, data, { count, size: wanted && wanted.length === 2 ? [wanted[0], wanted[1]] : null, palette: palette?.colours, master });
    const where = clipBox(r.perFrame, data.cols, data.frameWidth, data.frameHeight);
    const measured = {
      alpha: r.semiTransparent === 0 ? 'binary' : 'soft', semiTransparent: r.semiTransparent, width: frame.width, height: frame.height,
      frames: r.frames, frameSize: r.frameSize, drift: r.drift, identical: r.identical.length, seam: r.seam ? r.seam.seam : null, offPalette: r.offPalette,
      ...(palette ? { kept: r.kept } : {}),
      // the widest and the tallest frame's subject, beside the master's size
      ...(master ? { subject: `${Math.max(0, ...r.perFrame.map((p) => p.box?.width ?? 0))}x${Math.max(0, ...r.perFrame.map((p) => p.box?.height ?? 0))}` } : {}),
      ...(where.box ? { box: where.box } : {}),
    };
    const resolved = { size, count };
    // pass or fail, what the clip measured against its master and the bounds of its scale, said on its status line
    // (`note`); its warnings are its notes, which reach whoever approves; the frame its box is of
    const note = { ...(r.scale ? { note: r.scale.line } : {}), ...(where.boxFrame !== undefined ? { boxFrame: where.boxFrame } : {}) };
    // the lowest row's drift names the option of the run's frames step that sets it, for a jump and a hover alike
    const anchorOf = clip?.type === 'sprite.frames' && r.drift.ground > 0 ? `; ${clip.step}.anchor sets it: ground keeps one ground for the set (a jump, a hover), bottom puts each frame on the bottom edge` : '';
    const notes = r.warnings.map((w) => `warning: ${w}${anchorOf && w.startsWith('the lowest row moves') ? anchorOf : ''}`);
    const limits = { ...(count !== null ? { frames: count } : {}), ...(size !== null ? { frameSize: size } : {}), alpha: 'binary', ...(palette ? { offPalette: 0 } : {}), ...(master ? { subject: `${master[0]}x${master[1]}` } : {}), ...(r.scale ? { scale: { height: r.scale.height, width: r.scale.width } } : {}) };
    return r.ok ? { outcome: 'pass', measured, resolved, notes, details: { limits, ...note } } : { outcome: 'fail', measured, resolved, notes, details: { failed: r.failed, limits, ...note }, error: { code: 'sprite-check-failed', message: r.problems.join('; ') } };
  }
  if (count !== null) throw new CliError(`step ${plan.step} asks for ${count} frames but binds no frame data`, 2, { error: { code: 'usage', fix: 'bind its frames input to the frame data sprite frames made, or drop count' } });
  const report = checkSprite(frame, palette ? { palette: palette.colours } : {});
  const own = `${report.width}x${report.height}`;
  const grid = `${report.grid.native[0]}x${report.grid.native[1]}`;
  // where the subject is in the picture: its box, found as the clean finds it (sprite.mts subjectBox)
  const sb = subjectBox(frame);
  const [w, h] = size !== null ? size.split('x').map(Number) : [null, null];
  // the subject against the size asked and what the run's clean said it placed, where that clean sized a painting itself
  const made = w !== null && h !== null ? madeWith(ctx.root, plan, 'image') : null;
  const sized = made?.type === 'sprite.clean' && field(made.details, 'noisy') === true && w !== null && h !== null ? { size: [w, h] as const, details: made.details } : null;
  const miss = sized && sb.width > 0 && sb.height > 0 ? subjectMiss([sb.width, sb.height], sized.size, sized.details) : null;
  const placed = sized ? wholePair(field(field(sized.details, 'placed'), 'native')) : null;
  // the least subject a painting sized by the run may have: over a quarter of the size's area
  const least = sized ? `more than a quarter of ${sized.size[0]}x${sized.size[1]}` : null;
  const measured = {
    alpha: report.pixels.semiTransparent === 0 ? 'binary' : 'soft',
    semiTransparent: report.pixels.semiTransparent,
    colours: report.colours,
    width: report.width,
    height: report.height,
    grid,
    offPalette: report.palette ? report.palette.offPixels : null,
    ...(sb.width > 0 && sb.height > 0 ? { box: [sb.x, sb.y, sb.width, sb.height] } : {}),
    ...(sized ? { subject: `${sb.width}x${sb.height}` } : {}),
    ...(placed ? { placed: `${placed[0]}x${placed[1]}` } : {}),
  };
  const misses: string[] = [];
  const failed: FailedMeasure[] = [];
  if (report.pixels.semiTransparent) {
    misses.push(`${report.pixels.semiTransparent} semi-transparent pixels (a sprite has 1-bit alpha)`);
    failed.push({ measure: 'alpha', limit: 0 });
  }
  if (size !== null && own !== size) {
    misses.push(`it is ${own}, not the ${size} asked for${grid === size ? ' (an upscale of a sprite of that size: clean it to its native size)' : ''}`);
    // one entry a side that differs (the option's pattern holds it to WxH)
    const [w, h] = size.split('x').map(Number);
    if (w !== report.width) failed.push({ measure: 'width', limit: w });
    if (h !== report.height) failed.push({ measure: 'height', limit: h });
  }
  if (report.palette?.offPixels) {
    misses.push(`${report.palette.offPixels} pixels in ${report.palette.offColours} colours are off the palette`);
    failed.push({ measure: 'offPalette', limit: 0 });
  }
  if (miss) {
    misses.push(miss);
    failed.push({ measure: 'subject', limit: least });
  }
  const resolved = { size, count };
  const limits = { ...(w !== null && h !== null ? { width: w, height: h } : {}), alpha: 'binary', ...(report.palette ? { offPalette: 0 } : {}), ...(least !== null ? { subject: least } : {}) };
  return misses.length ? { outcome: 'fail', measured, resolved, details: { failed, limits }, error: { code: 'sprite-check-failed', message: misses.join('; ') } } : { outcome: 'pass', measured, resolved, details: { limits } };
};
