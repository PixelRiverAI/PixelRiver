// The sprite.scale step: `sprite scale`'s own work (spriteScale) for a recipe run, in-process, on the `sprite` input with
// the plan's options as the command's flags (one of `by`, `size`, `atLeast`, which the step type requires); the
// enlarged sprite is written to the attempt's work folder and its step record handed to the run's recorder. It spends
// nothing: each of its errors is a failed attempt.
import path from 'node:path';
import { pngReader, spriteScale } from '../../commands/sprite.mts';
import type { SpriteFlags } from '../../commands/sprite.mts';
import { keepingRecorder } from '../recorder.mts';
import type { Executor } from '../executors.mts';
import { doneResult, relTo, requiredInput } from './common.mts';

/** The options of sprite.scale and the flags of `sprite scale` they are. */
const SCALE_FLAGS: ReadonlyArray<[string, string]> = [['by', 'by'], ['size', 'size'], ['atLeast', 'at-least']];

export const spriteScaleStep: Executor = async (plan, ctx) => {
  const sprite = requiredInput(plan, 'sprite');
  const flags: SpriteFlags = { out: path.join(ctx.workDir, 'sprite.png') };
  for (const [option, flag] of SCALE_FLAGS) {
    const v = plan.options[option];
    if (typeof v === 'string' || typeof v === 'number') flags[flag] = String(v);
  }
  const recorder = keepingRecorder();
  const r = await spriteScale([sprite], flags, { read: pngReader(ctx.root), rel: relTo(ctx.root), cwd: ctx.root, project: ctx.root, recorder });
  return doneResult(recorder.taken(), r.data.notes, ctx.root, plan.inputs.map((i) => i.file));
};
