// The rig.check step: the clip check of the model stage (model-stage.mts checkClips) on the `model` input, with the
// `states` input when one is bound. It plays every state of the states file through the kit's animation runtime (every
// clip when there is none) and measures the rig: it fails when nothing was measured, when a state was never entered,
// and on the rig codes `failOn` lists; the other findings are the attempt's notes. `measured` gives each finding with
// its state, value and limit, and a fail says each reason as data too (`details.failed`).
import { checkClips } from '../../model-stage.mts';
import type { Executor } from '../executors.mts';
import { inputOf, requiredInput, textOption } from './common.mts';

export const rigCheckStep: Executor = async (plan, ctx) => {
  const model = requiredInput(plan, 'model');
  const failOn = (textOption(plan, 'failOn') ?? '').split(/[\s,]+/).filter(Boolean);
  return checkClips({ file: model, states: inputOf(plan, 'states')?.file ?? null, failOn, cwd: ctx.root, project: ctx.root, signal: ctx.signal });
};
