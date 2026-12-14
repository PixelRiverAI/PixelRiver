// The image.subject step: `pixel subject`'s own measure (pictureSubject) on the `image` input, before anything is
// spent on the picture: it passes with one subject, whole (clear of the picture's edges), on a transparent or flat
// ground. It says what it measured either way (the subjects, the ground, the subject's box, the picture's size), and on
// a fail each measure it failed on as data (`details.failed`, its value and its limit): the subjects (one wanted), the
// edges the subject reaches (none), the ground (flat or transparent). With its `pose` option true (a figure to rig) it
// also records the subject's arms (subject-pose.mts: spread, closed or unclear, with the numbers they were judged on;
// "not read" when there is no one subject) and fails on closed alone, with a line that says what was measured, what to
// bring, and the fork that checks again with the measure off and goes on (at the step the failure holds); unclear
// passes, its reason among the notes.
import { readFileSync } from 'node:fs';
import { CliError } from '../../output.mts';
import { decodePng } from '../../png.mts';
import { pictureSubject } from '../../sprite-frames.mts';
import { runNow } from '../choices.mts';
import type { Executor, StepPlan } from '../executors.mts';
import { readsToJudge } from '../takes.mts';
import { booleanOption, relTo, requiredInput } from './common.mts';

/**
 * The step a failure of this check stands before: the first this run runs that is made from what the check read (the
 * model, after the character's subject check), whoever makes it: a provider, or the agent in Blender. A fork there runs
 * it, and this check again before it, as a check that did not pass; a fork at the check alone would run nothing after
 * it. A step the run skips and another check or evidence step (they make nothing of it) are passed over. Null when no
 * such step is found.
 */
function heldStep(root: string, plan: StepPlan): string | null {
  const model = runNow(root, plan.run)?.model;
  if (!model) return null;
  const read = model.direct.get(plan.step) ?? [];
  return model.order.find((id) => id !== plan.step && model.steps.get(id)?.state !== 'skipped' && !readsToJudge(model.recipe, model.header, id) && read.some((x) => model.statics.get(id)?.has(x) === true)) ?? null;
}

export const imageSubjectStep: Executor = async (plan, ctx) => {
  const image = requiredInput(plan, 'image');
  const pose = booleanOption(plan, 'pose') ?? null;
  let img;
  try {
    img = decodePng(readFileSync(image));
  } catch (err) {
    throw new CliError(`${relTo(ctx.root)(image)} does not read as a PNG: ${err instanceof Error ? err.message : String(err)}`, 1, { error: { code: 'file-unreadable', fix: 'bring the picture as a PNG, or look at what the step before it made' } });
  }
  const read = pictureSubject(img);
  const box = read.box ? `${read.box.x},${read.box.y} ${read.box.width}x${read.box.height}` : null;
  const edges = read.findings.flatMap((f) => f.edges ?? []);
  // the pose is measured only when the step asks for it, with the numbers it was judged on; a picture with no one
  // subject has none to read, and says so
  const arms = pose === true ? read.pose?.arms ?? null : null;
  const posed = pose !== true ? {} : read.pose ? { pose: read.pose.arms, poseRows: read.pose.rows, poseApart: read.pose.apart, poseReach: read.pose.reach, poseFlare: read.pose.flare } : { pose: 'not read' };
  const measured = { subjects: read.subjects, ground: read.ground, box, edges: edges.length ? edges.join(',') : null, width: img.width, height: img.height, ...posed };
  const resolved = { pose };
  const notes = arms === 'unclear' ? [`pose not judged: ${read.pose?.why ?? ''}; the model step runs, and the rig check judges the rig`] : [];
  const failed = read.findings.map((f) => (f.code === 'subject-cut' ? { measure: 'edges', value: (f.edges ?? []).length, limit: 0 } : f.code === 'ground-not-flat' ? { measure: 'ground', value: read.ground, limit: 'flat or transparent' } : { measure: 'subjects', value: read.subjects, limit: 1 }));
  const reasons = read.findings.map((f) => `${f.code}: ${f.message}`);
  if (arms === 'closed') {
    failed.push({ measure: 'pose', value: 'closed', limit: 'apart from the body' });
    // one reason with no "; " in it: the run's status and the Workshop list a failure's reasons split on "; "
    reasons.push(`pose-closed: the arms read as against the body or across it (${read.pose?.why ?? ''}), and a rig needs them apart. Bring a front view of the figure with its arms held away from the body (an A-pose or a T-pose), or, where the measure reads this figure wrongly (its arms are apart, or it is no humanoid), check it again with the measure off and go on: pixelriver recipe fork ${plan.run} --at ${heldStep(ctx.root, plan) ?? plan.step} --set ${plan.step}.pose=false`);
  }
  if (!failed.length) return { outcome: 'pass', measured, resolved, ...(notes.length ? { notes } : {}) };
  return { outcome: 'fail', measured, resolved, ...(notes.length ? { notes } : {}), details: { failed }, error: { code: 'subject-check-failed', message: reasons.join('; ') } };
};
