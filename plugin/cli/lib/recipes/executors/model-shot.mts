// The model.shot step: `model shot`'s own work (shootModel) for a recipe run, on the `model` input: its four sides, its
// three-quarter view (and a small model's close view) and a strip of each clip drawn on PixelRiver's neutral stage into the attempt's work
// folder, its step record handed to the run's recorder. The browser it starts is closed when the attempt is aborted.
//
// When a step before it in the run turned the model to face forward (model.mark reading a front), the pictures say what
// was found: the turn applied and the view the front was named in, or that its front was not confirmed.
import path from 'node:path';
import { field, isRecord } from '../../guards.mts';
import { parseShotSize, shootModel } from '../../model-stage.mts';
import type { ShotFront } from '../../model-stage.mts';
import { CliError } from '../../output.mts';
import { runNow } from '../choices.mts';
import { keepingRecorder } from '../recorder.mts';
import type { StepModel } from '../takes.mts';
import type { Executor, StepPlan } from '../executors.mts';
import { doneResult, numberOption, requiredInput, textOption } from './common.mts';

/** The details a step's work recorded: its latest done attempt's, or those its reused record carries. */
function detailsOf(m: StepModel): unknown {
  const done = m.attempts.filter((a) => !a.stale && a.outcome === 'done').at(-1);
  if (done) return field(done.finished, 'details');
  const records = m.reused?.records;
  return Array.isArray(records) ? field(records.at(-1), 'details') : null;
}

/**
 * The front a step this one reads from recorded (the nearest in the run's order), or null when none did; a skipped
 * step that would have turned it to the front stands for a front not confirmed.
 */
export function frontBefore(root: string, plan: StepPlan): ShotFront | null {
  const cur = runNow(root, plan.run);
  // what it reads in the recipe as written: a step skipped (read through its pass-through) is still among them
  const reads = cur?.model.statics.get(plan.step);
  if (!cur || !reads) return null;
  for (const id of [...cur.model.order].reverse()) {
    const m = reads.has(id) ? cur.model.steps.get(id) : undefined;
    if (!m) continue;
    // a turn to the front that never ran (skipped): the model came on as it was made
    if (m.state === 'skipped' && m.body?.type === 'model.mark' && m.body.needs.front !== undefined) return { named: null, turn: null };
    if (m.state !== 'done') continue;
    const front = field(detailsOf(m), 'front');
    if (!isRecord(front)) continue;
    const turn = front.turn;
    return { named: typeof front.named === 'string' ? front.named : null, turn: typeof turn === 'number' ? turn : null };
  }
  return null;
}

export const modelShotStep: Executor = async (plan, ctx) => {
  const model = requiredInput(plan, 'model');
  const asked = textOption(plan, 'size');
  const size = asked === undefined ? undefined : parseShotSize(asked);
  if (size && 'problem' in size) throw new CliError(`step ${plan.step}: ${size.problem.replace(/^--size/, 'size')}`, 2, { error: { code: 'option-value', fix: 'set size to WxH, each side 256 to 4096' } });
  const clip = textOption(plan, 'clip') ?? null;
  const recorder = keepingRecorder();
  const r = await shootModel({
    file: model,
    out: path.join(ctx.workDir, 'shot.png'),
    cwd: ctx.root,
    project: ctx.root,
    ...(size ? { size } : {}),
    clip,
    at: clip === null ? null : (numberOption(plan, 'at') ?? 0),
    front: frontBefore(ctx.root, plan),
    recorder,
    signal: ctx.signal,
  });
  return doneResult(recorder.taken(), r.notes, ctx.root, plan.inputs.map((i) => i.file));
};
