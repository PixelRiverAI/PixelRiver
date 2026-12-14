// The sprite.frames step: `sprite frames`' own work (spriteFrames) for a recipe run, in-process, on the `source` input
// (a GIF, one PNG strip, or several PNG frames in order), with the `palette` input (else the `colours` option) and the
// plan's options as the command's flags; the sheet and its frame data are written to the attempt's work folder and the
// step record handed to the run's recorder. Its refusals keep their codes and name the ways on in the run, as data
// (`ways`: an option and its value, or a line) and as lines (`waysOn`, kept in the failed attempt's details, which recipe
// status prints; an option the recipe fixes is said to be fixed, never offered as a fork the run refuses): pick another take or paint again (each a fork), bring
// another file, and the option that answers what was found (another count, equal cells, the art pixel's size, a resample
// on purpose), each as a fork. It spends nothing: each of its errors is a failed attempt, a count or size refusal's
// numbers kept with it as data (`measured`: framesMeasure). A clip drawn from the run's
// master (masterOf) is read at the master's art pixel when that lattice holds (the poses matched to the master's
// subject first, then the scale the master was shown at), and keeps a few new colours beside the
// master's when the master is its palette (sprite-frames.mts: MasterCell, keptColours).
import path from 'node:path';
import { spriteFrames } from '../../commands/sprite.mts';
import type { SpriteFlags } from '../../commands/sprite.mts';
import { field, isRecord } from '../../guards.mts';
import { CliError } from '../../output.mts';
import { runNow } from '../choices.mts';
import { keepingRecorder } from '../recorder.mts';
import { candidatesOf, chooseOf } from '../takes.mts';
import type { RunModel } from '../takes.mts';
import type { RefusalMeasure } from '../run-events.mts';
import type { Executor, StepPlan } from '../executors.mts';
import { coloursOf, doneResult, inputOf, inputsOf, paletteOf, relTo, textOption, wayLines } from './common.mts';
import type { WayOn } from './common.mts';

/** The options of sprite.frames and the flags of `sprite frames` they are. */
const FRAMES_FLAGS: ReadonlyArray<[string, string]> = [['count', 'count'], ['size', 'size'], ['fit', 'fit'], ['anchor', 'anchor'], ['cut', 'cut'], ['cell', 'cell'], ['frameMs', 'frame-ms'], ['cols', 'cols']];
/** The refusals about what the source holds, which a fork with another option or another source can answer. */
const SOURCE_REFUSALS: readonly string[] = ['nothing-painted', 'frames-count-mismatch', 'frames-cut-through', 'background-not-flat', 'no-pixel-grid', 'grid-too-coarse', 'native-size-mismatch', 'frames-not-exact', 'frames-empty', 'keep-too-large'];

/**
 * What can be done in the run when the source does not give the frames asked, as data (WayOn): another take, another
 * painting or another file first, then the option that answers what was found (another count, equal cells, the art
 * pixel's size, a resample on purpose, another registration). Running the step again cannot change its outcome (it
 * reads the same source with the same options), so a re-roll is not one.
 */
export function framesWays(root: string, plan: StepPlan, err: unknown): WayOn[] {
  const details = field(err, 'details');
  const code = field(field(details, 'error'), 'code');
  const size = typeof plan.options.size === 'string' ? plan.options.size : '<WxH>';
  const ways: WayOn[] = [];
  const list = field(details, 'found');
  // a strip's poses found (their columns), or the frame count of a GIF or a list of frames, which no cut changes
  const own = typeof list === 'number' ? list : null;
  const poses = Array.isArray(list) ? list.length : own;
  const read = field(field(details, 'cell'), 'size');
  if (code === 'frames-count-mismatch' && poses !== null && poses >= 2) ways.push({ option: 'count', value: String(poses), why: own === null ? `take the ${poses} poses the strip holds` : `take the ${poses} frames it holds` });
  if (code === 'frames-count-mismatch' && own === null && plan.options.cut !== 'cells') ways.push({ option: 'cut', value: 'cells', why: 'cut equal cells (refused where a cell line cuts through a pose)' });
  if (code === 'frames-cut-through') ways.push({ option: 'count', value: '<N>', why: 'give the count of poses the strip holds' }, ...(plan.options.cut === 'cells' ? [{ option: 'cut', value: 'gutters', why: 'cut at the empty columns between the poses' }] : []));
  if (code === 'grid-too-coarse' && typeof read === 'number') ways.push({ option: 'cell', value: String(read), why: 'clean at the art pixel size read, one colour a cell' });
  if (code === 'no-pixel-grid' && field(field(details, 'cell'), 'method') === 'exact' && typeof read === 'number') ways.push({ option: 'cell', value: String(read), why: read > 1 ? `read each ${read}x${read} block as one art pixel: the poses are an exact enlargement` : 'take the poses as they are, one source pixel a cell' });
  if ((code === 'no-pixel-grid' && field(field(details, 'cell'), 'method') !== 'exact') || code === 'grid-too-coarse' || code === 'native-size-mismatch') ways.push({ option: 'cell', value: '<N>', why: 'give the size of the art pixel in source pixels, read with pixelriver zoom' });
  if (code === 'no-pixel-grid' || code === 'grid-too-coarse' || code === 'native-size-mismatch' || code === 'frames-not-exact') ways.push({ option: 'fit', value: size, why: 'resample the poses to the frame size on purpose, which is not true pixel art' });
  if (code === 'keep-too-large') ways.push({ option: 'anchor', value: 'bottom', why: 'place each frame on its own lowest row' }, { option: 'anchor', value: 'centre', why: 'centre each frame' });
  const source = plan.inputs.find((i) => i.name === 'source')?.from;
  if (source && 'take' in source) {
    const model = runNow(root, plan.run)?.model;
    const choose = model ? chooseOf(model, source.take.step, source.take.output) : null;
    // another take only where there is another to pick
    const pick = model && choose && candidatesOf(model, choose).length > 1 ? choose : null;
    // agent work is made again by the agent and spends nothing; only a step that can spend pays again
    const made = model?.steps.get(source.take.step);
    const again = made?.body?.kind === 'agent'
      ? `draw it again: pixelriver recipe fork ${plan.run} --at ${source.take.step} (your agent hands in a new one)`
      : `paint again: pixelriver recipe fork ${plan.run} --at ${source.take.step}${made?.contract?.paid ? ' (a paid painting pays again)' : ''}`;
    return [...(pick ? [{ line: `pick another take: pixelriver recipe fork ${plan.run} --at ${pick}` }] : []), { line: again }, ...ways];
  }
  return [{ line: `bring another file: a new run with --from ${plan.step} --bring source=<file>` }, ...ways];
}

/**
 * What a refusal of the frames step measured, read from its details (never from its sentence): the frames or poses
 * found against those asked (`frames`), the largest pose over the frame in art pixels (`pose`) and the frame it must fit
 * (`frame`). Null where it measured none of them.
 */
export function framesMeasure(details: unknown): RefusalMeasure | null {
  const list = field(details, 'found');
  const found = typeof list === 'number' ? list : Array.isArray(list) ? list.length : null;
  const asked = field(details, 'asked');
  const frames = found !== null && Number.isInteger(found) && typeof asked === 'number' && Number.isInteger(asked) ? { found, asked } : null;
  const pose = wholePair(field(details, 'pose'));
  const frame = wholePair(field(details, 'frame'));
  return frames || pose || frame ? { ...(frames ? { frames } : {}), ...(pose ? { pose } : {}), ...(frame ? { frame } : {}) } : null;
}

/** framesWays as the lines the run prints (wayLines: a fork only for an option on the step's rail). */
export const framesWaysOn = (root: string, plan: StepPlan, err: unknown): string[] => wayLines(root, plan, framesWays(root, plan, err));

/**
 * The master a clip of this run was drawn from: the height in art pixels of the sprite the run's sprite.scale step
 * enlarged (its details' `from`) and its subject's size in art pixels (`art`, null in a record that has none), when the
 * source is a take of a step that reads that enlargement; `keep` when the palette
 * bound is that enlargement (the master's colours), not a palette given. Null otherwise (a brought source, no master).
 */
export function masterOf(root: string, plan: StepPlan): { height: number; art: [number, number] | null; keep: boolean } | null {
  const source = plan.inputs.find((i) => i.name === 'source')?.from;
  if (!source || !('take' in source)) return null;
  const model = runNow(root, plan.run)?.model;
  const m = model ? masterDrawn(model, source.take.step) : null;
  if (!m) return null;
  const palette = plan.inputs.find((i) => i.name === 'palette')?.from;
  return { height: m.height, art: m.art, keep: palette !== undefined && 'take' in palette && palette.take.step === m.scale };
}

/**
 * The master step `drew` of a run was drawn from: the run's sprite.scale step it reads (`scale`), the height in art pixels
 * of the sprite that step enlarged and its subject's size (`art`, null in a record that has none). Null when it reads
 * none, or that step has made nothing.
 */
export function masterDrawn(model: RunModel, drew: string): { scale: string; height: number; art: [number, number] | null } | null {
  const reads = model.statics.get(drew);
  if (!reads) return null;
  const scale = [...reads].find((id) => {
    const body = model.steps.get(id)?.body;
    return body?.kind === 'tool' && body.type === 'sprite.scale';
  });
  const m = scale === undefined ? undefined : model.steps.get(scale);
  if (scale === undefined || !m) return null;
  const records = m.reused?.records;
  const details = m.reused ? (Array.isArray(records) ? records : []).filter(isRecord).at(-1)?.details : m.attempts.filter((a) => !a.stale && a.outcome === 'done').at(-1)?.finished?.details;
  const from = field(details, 'from');
  const height = Array.isArray(from) && from.length === 2 && Number.isInteger(from[1]) && Number(from[1]) > 0 ? Number(from[1]) : null;
  return height === null ? null : { scale, height, art: wholePair(field(details, 'art')) };
}

/**
 * The flags of `sprite frames` a sprite.frames step's options are. A `fit` given is the frame size, so it drops `size`
 * (the recipe sets the size itself, and `sprite frames` takes one or the other): the resample its ways offer runs.
 */
export function framesFlags(options: Readonly<Record<string, unknown>>): SpriteFlags {
  const flags: SpriteFlags = {};
  const fitGiven = typeof options.fit === 'string';
  for (const [option, flag] of FRAMES_FLAGS) {
    const v = options[option];
    if (option === 'size' && fitGiven) continue;
    if (typeof v === 'string' || typeof v === 'number') flags[flag] = String(v);
  }
  return flags;
}

const wholePair = (v: unknown): [number, number] | null => (Array.isArray(v) && v.length === 2 && v.every((x) => Number.isInteger(x) && Number(x) > 0) ? [Number(v[0]), Number(v[1])] : null);

export const spriteFramesStep: Executor = async (plan, ctx) => {
  const sources = inputsOf(plan, 'source').map((i) => i.file);
  if (!sources.length) throw new CliError(`step ${plan.step} has no source to read`, 1, { error: { code: 'input-missing', fix: 'bind its source input in the recipe' } });
  const flags: SpriteFlags = { ...framesFlags(plan.options), out: path.join(ctx.workDir, 'sheet.png') };
  const paletteFile = inputOf(plan, 'palette')?.file;
  const colours = textOption(plan, 'colours');
  const palette = paletteFile !== undefined ? paletteOf(paletteFile, ctx.root) : colours !== undefined ? coloursOf(colours) : undefined;
  const recorder = keepingRecorder();
  const r = await spriteFrames(sources, flags, { rel: relTo(ctx.root), palette, cwd: ctx.root, project: ctx.root, recorder, master: masterOf(ctx.root, plan) }).catch((err: unknown) => {
    const c = field(field(field(err, 'details'), 'error'), 'code');
    if (!(err instanceof CliError) || typeof c !== 'string' || !SOURCE_REFUSALS.includes(c)) throw err;
    const ways = framesWays(ctx.root, plan, err);
    const measured = framesMeasure(err.details);
    throw new CliError(err.message, err.code, { ...(isRecord(err.details) ? err.details : {}), ways, waysOn: wayLines(ctx.root, plan, ways), ...(measured ? { measured } : {}) });
  });
  // what another option would do (a hop on one ground, a frame held at its edge), said as the forks that set it
  const advice = r.data.advice.map((a) => `${a.note}: ${wayLines(ctx.root, plan, a.ways).join('; ')}`);
  return doneResult(recorder.taken(), [...r.data.notes, ...advice], ctx.root, plan.inputs.map((i) => i.file));
};
