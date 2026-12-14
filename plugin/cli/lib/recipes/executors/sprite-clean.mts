// The sprite.clean step: `sprite clean`'s own work (spriteClean) for a recipe run, in-process, on the `image` input, with
// the `palette` input (else the `colours` option) and the plan's options as the command's flags; its sprite is written
// to the attempt's work folder and its step record handed to the run's recorder. A `fit` given (a resample to that
// size, asked for on purpose) takes the place of `size` and `anchor`, as the command takes one or the other. `anchor`
// places a subject smaller than the size on a transparent canvas of it, pixel for pixel (the step's details say where:
// `placed`); a model's art larger than the size is fitted or resampled to it unless `near` is refuse (`fitted`,
// `resampled`). Its refusals keep their
// codes (`no-pixel-grid`, `native-size-mismatch`, `nothing-painted`) and name the ways on in the run (`waysOn`, kept in the failed attempt's
// details, which recipe status prints in place of a re-roll that could not change the outcome): pick another take or
// paint again (each a fork), bring another file, or resample on purpose with `fit` (not true pixel art). The
// cleaner's notes (a fit's resample among them) are the attempt's notes. It spends nothing: each of its errors is a
// failed attempt; a size refusal's numbers travel with it as data (`measured`: cleanMeasure). measureTakes reads a painting step's takes as this step will (for the painting's details), so each
// take shows before the pick whether the clean makes the size from it.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { measureClip, measureTake, pngReader, spriteClean } from '../../commands/sprite.mts';
import type { SpriteFlags, TakeArt } from '../../commands/sprite.mts';
import { emptyPicture } from '../../sprite.mts';
import { field, isRecord } from '../../guards.mts';
import { CliError } from '../../output.mts';
import { decodePng } from '../../png.mts';
import { runNow } from '../choices.mts';
import { keepingRecorder } from '../recorder.mts';
import { optionsNow } from '../stepper.mts';
import type { TakeArtEntry } from '../take-art.mts';
import { candidatesOf, chooseOf } from '../takes.mts';
import type { RunModel } from '../takes.mts';
import type { RefusalMeasure } from '../run-events.mts';
import type { Executor, StepPlan } from '../executors.mts';
import { coloursOf, doneResult, inputOf, paletteOf, relTo, requiredInput, textOption, wayLines } from './common.mts';
import type { WayOn } from './common.mts';
import { framesFlags, masterDrawn } from './sprite-frames.mts';

/** The options of sprite.clean and the flags of `sprite clean` they are. */
const CLEAN_FLAGS: ReadonlyArray<[string, string]> = [['size', 'size'], ['anchor', 'anchor'], ['near', 'near'], ['fit', 'fit'], ['cell', 'cell'], ['offset', 'offset'], ['sample', 'sample'], ['merge', 'merge'], ['alphaThreshold', 'alpha-threshold']];
/** The refusals that say the picture has no pixel grid of the size asked, or nothing painted. */
const GRID_REFUSALS: readonly string[] = ['no-pixel-grid', 'native-size-mismatch', 'nothing-painted'];

/**
 * What can be done in the run when the cleaner finds no grid of the size asked, one way a line with its command. Running
 * the clean again cannot change its outcome (it reads the same picture with the same options), so a re-roll is not one.
 */
function cleanWays(root: string, plan: StepPlan, code: string): WayOn[] {
  const image = plan.inputs.find((i) => i.name === 'image');
  const from = image?.from;
  const run = plan.run;
  const size = typeof plan.options.size === 'string' ? plan.options.size : '<WxH>';
  // nothing painted: no resample makes a sprite of it
  const fit: WayOn[] = code === 'nothing-painted' ? [] : [{ option: 'fit', value: size, why: 'resample it to the size on purpose, which is not true pixel art' }];
  if (from && 'take' in from) {
    const model = runNow(root, run)?.model;
    const choose = model ? chooseOf(model, from.take.step, from.take.output) : null;
    // another take only where there is another to pick
    const pick = model && choose && candidatesOf(model, choose).length > 1 ? choose : null;
    return [...(pick ? [{ line: `pick another take: pixelriver recipe fork ${run} --at ${pick}` }] : []), { line: `paint again: pixelriver recipe fork ${run} --at ${from.take.step} (a paid painting pays again)` }, ...fit];
  }
  return [{ line: `bring another file: a new run with --from ${plan.step} --bring image=<file>` }, ...fit];
}

const pairOf = (v: unknown): [number, number] | null => (Array.isArray(v) && v.length === 2 && v.every((x) => Number.isInteger(x) && Number(x) >= 0) ? [Number(v[0]), Number(v[1])] : null);
const sizeOf = (v: unknown): [number, number] | null => {
  const m = typeof v === 'string' ? /^(\d+)x(\d+)$/i.exec(v) : null;
  return m ? [Number(m[1]), Number(m[2])] : null;
};

/**
 * What a refusal of the clean measured, read from its details (never from its sentence): the subject's size in art pixels
 * where a grid was read (`art`), the size asked (`asked`, the `fit` given or else `size`) and the picture's own size
 * (`canvas`). Null where it measured nothing (a refusal with no art and no canvas says the size asked alone).
 */
export function cleanMeasure(details: unknown, options: Readonly<Record<string, unknown>>): RefusalMeasure | null {
  const grid = field(details, 'grid');
  const art = pairOf(field(details, 'subjectNative')) ?? (field(grid, 'method') ? pairOf(field(grid, 'native')) : null);
  const canvas = pairOf(field(details, 'canvas'));
  const asked = sizeOf(options.fit) ?? sizeOf(options.size);
  if (!art && !canvas) return null;
  return { ...(art ? { art } : {}), ...(asked ? { asked } : {}), ...(canvas ? { canvas } : {}) };
}

/** The flags of `sprite clean` a sprite.clean step's options are (a `fit` given drops `size`, `anchor` and `near`). */
export function cleanFlags(options: Readonly<Record<string, unknown>>): SpriteFlags {
  const flags: SpriteFlags = {};
  const fitGiven = typeof options.fit === 'string';
  for (const [option, flag] of CLEAN_FLAGS) {
    const v = options[option];
    if ((option === 'size' || option === 'anchor' || option === 'near') && fitGiven) continue;
    if (typeof v === 'string' || typeof v === 'number') flags[flag] = String(v);
  }
  return flags;
}

/** The first step of the run of tool `type` that reads what `step` makes (directly or through a pick), or null. */
export function readingStep(model: RunModel, step: string, type: string): string | null {
  return model.order.find((id) => {
    const body = model.steps.get(id)?.body;
    return body?.kind === 'tool' && body.type === type && model.statics.get(id)?.has(step) === true;
  }) ?? null;
}

/** A take with nothing painted in it (sprite.mts emptyPicture): a miss whatever reads it. */
const NOTHING_PAINTED: TakeArt = { ok: false, grid: false, art: null, size: null, how: null, code: 'nothing-painted', text: 'nothing painted' };

/**
 * The art measure of each PNG output of an attempt of `step`, as the run's sprite.clean step that reads it will find it
 * (measureTake, with that step's options as the run gives them now), for the attempt's details (take-art.mts reads them
 * back). A strip or a GIF that a sprite.frames step cuts instead is measured as that step will cut it (measureClip: the
 * frames found, the subject against the master's). Where no such step reads it, only a take with nothing painted has an
 * entry (a miss). A take that does not
 * decode, or whose read fails other than by the clean's refusals, has no entry.
 */
export function measureTakes(root: string, run: string, step: string, outputs: ReadonlyArray<{ name: string; file: string; index?: number }>): TakeArtEntry[] {
  const now = runNow(root, run);
  const clean = now ? readingStep(now.model, step, 'sprite.clean') : null;
  const body = now && clean ? now.model.steps.get(clean)?.body : null;
  const flags = now && clean && body?.kind === 'tool' ? cleanFlags(optionsNow(root, now.header, body.with, clean)) : null;
  // a strip or a GIF a sprite.frames step cuts (and no clean reads): measured as that step will cut it, with the run's
  // master (measureClip)
  const frames = now && !clean ? readingStep(now.model, step, 'sprite.frames') : null;
  const fbody = now && frames ? now.model.steps.get(frames)?.body : null;
  const clip = now && frames && fbody?.kind === 'tool' ? { flags: framesFlags(optionsNow(root, now.header, fbody.with, frames)), master: masterDrawn(now.model, step) } : null;
  const art: TakeArtEntry[] = [];
  // the members of a list are numbered by their place among the outputs of their name, as the store numbers them
  const place = (o: (typeof outputs)[number]) => {
    const mine = outputs.filter((x) => x.name === o.name);
    return o.index ?? (mine.length > 1 ? mine.indexOf(o) + 1 : null);
  };
  for (const o of outputs) {
    const file = path.resolve(root, o.file);
    if (clip && /^\.(png|gif)$/i.test(path.extname(file))) {
      const m = measureClip(file, clip.flags, clip.master ? { height: clip.master.height, art: clip.master.art, keep: false } : null);
      if (m) art.push({ ...m, output: o.name, index: place(o) });
      continue;
    }
    if (path.extname(file).toLowerCase() !== '.png') continue;
    let frame;
    try {
      frame = decodePng(readFileSync(file));
    } catch {
      continue;
    }
    const m = flags ? measureTake(frame, flags, path.basename(file)) : emptyPicture(frame) ? NOTHING_PAINTED : null;
    // the art pixel's size is for a picture brought, not kept with a take's measure
    if (m) {
      const { cell: _cell, ...kept } = m;
      art.push({ ...kept, output: o.name, index: place(o) });
    }
  }
  return art;
}

export const spriteCleanStep: Executor = async (plan, ctx) => {
  const image = requiredInput(plan, 'image');
  const flags: SpriteFlags = { ...cleanFlags(plan.options), out: path.join(ctx.workDir, 'sprite.png') };
  const paletteFile = inputOf(plan, 'palette')?.file;
  const colours = textOption(plan, 'colours');
  const palette = paletteFile !== undefined ? paletteOf(paletteFile, ctx.root) : colours !== undefined ? coloursOf(colours) : undefined;
  const recorder = keepingRecorder();
  const r = await spriteClean([image], flags, { read: pngReader(ctx.root), rel: relTo(ctx.root), palette, cwd: ctx.root, project: ctx.root, recorder }).catch((err: unknown) => {
    const code = field(field(err, 'details'), 'error');
    const c = field(code, 'code');
    if (!(err instanceof CliError) || typeof c !== 'string' || !GRID_REFUSALS.includes(c)) throw err;
    const ways = cleanWays(ctx.root, plan, c);
    const measured = cleanMeasure(err.details, plan.options);
    throw new CliError(err.message, err.code, { ...(isRecord(err.details) ? err.details : {}), ways, waysOn: wayLines(ctx.root, plan, ways), ...(measured ? { measured } : {}) });
  });
  return doneResult(recorder.taken(), r.data.notes, ctx.root, plan.inputs.map((i) => i.file));
};
