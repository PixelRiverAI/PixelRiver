// The sprite.place step: `sprite place`'s own work (placeSprite) for a recipe run, on the `sprite` input, on the
// `capture` input when one is bound, else the newest playtest screenshot, else a plain ground (its details say which);
// the picture is written to the attempt's work folder and its step record handed to the run's recorder. With the
// `frames` input the sprite is a sheet: the picture is the clip on its ground, one cell a frame, with its frame data
// (`clip`), so the Workshop plays it at the clip's frame times. On a capture it adds the inset (`inset`, and for a clip
// its frame data `insetClip`), where the run's pinned contract lists that output. On a plain ground its next line names the way to a
// capture in this run: a playtest, then this step made again in a fork.
import path from 'node:path';
import { placeSprite } from '../../sprite-place.mts';
import { readRun } from '../receipts.mts';
import { keepingRecorder } from '../recorder.mts';
import { own } from '../run-header.mts';
import type { Executor } from '../executors.mts';
import { doneResult, inputOf, numberOption, requiredInput } from './common.mts';

export const spritePlaceStep: Executor = async (plan, ctx) => {
  const sprite = requiredInput(plan, 'sprite');
  const recorder = keepingRecorder();
  const next = `next: run the game once with pixelriver playtest for a capture, then place it again on it: pixelriver recipe fork ${plan.run} --at ${plan.step}`;
  // the inset only where the run's pinned contract has its output: a run pinned before it keeps the outputs it promised
  const header = readRun(ctx.root, plan.run)?.header ?? null;
  const pinned = header && header.kind !== 'step' ? (own(header.contracts, plan.stepType) ?? null) : null;
  const inset = pinned?.outputs.some((o) => o.name === 'inset') ?? false;
  const r = placeSprite({ sprite, out: path.join(ctx.workDir, 'placed.png'), on: inputOf(plan, 'capture')?.file ?? null, scale: numberOption(plan, 'scale') ?? null, frames: inputOf(plan, 'frames')?.file ?? null, project: ctx.root, cwd: ctx.root, recorder, next, inset });
  return doneResult(recorder.taken(), r.notes, ctx.root, plan.inputs.map((i) => i.file));
};
