// The model.pack and model.states steps: `model pack` and `model states`' own work for a recipe run, in-process.
// model.pack reads its `models` input whole, in order (the first gives the mesh and the skeleton, each further one its
// clips), names the clips by `names` (a list of role words, - leaving a clip out: a recipe binds it to its list of
// roles), takes the travel out of each clip that loops when `inPlace` asks, after measuring its speed, and fits the
// packed model to `height` and the ground; it writes the packed model and its clips data (each clip's name, length,
// speed and how it was measured) to the attempt's work folder. model.states drafts the animation states file from the
// packed model and that clips data (draftStates: a role decides its state), and refuses clips data measured at another
// height than the model stands (clips-scale-stale: the bands would play the clips at the wrong speeds). Their refusals
// (pack-*, states-*, mark-*, clips-scale-stale) are failed attempts with their codes; neither spends anything. Clips with
// no idle (states-no-idle) name the step's other variants as the ways on (`waysOn`).
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseGlb, rigOf } from '../../glb.mts';
import { CLIP_NAME, clipsData, packGlb, readClipsData } from '../../glb-pack.mts';
import { errorMessage, field, isRecord } from '../../guards.mts';
import { draftStates } from '../../model-states.mts';
import { CLIPS_SCALE_TOLERANCE } from '../../model.mts';
import { CliError } from '../../output.mts';
import { runNow } from '../choices.mts';
import { own, pinnedRecipe } from '../run-header.mts';
import type { Executor, StepPlan } from '../executors.mts';
import { booleanOption, doneResult, inputsOf, numberOption, optionRefused, relTo, requiredInput, wayLines } from './common.mts';

const refuse = (message: string, code: string, fix: string) => new CliError(message, 1, { error: { code, fix } });

export const modelPackStep: Executor = async (plan, ctx) => {
  const startedAt = new Date();
  const names = plan.options.names;
  if (names === undefined || names === null) throw optionRefused(plan, 'model.pack names no clips: names is not set', 'option-missing', 'set names to the clips\' role words in order (["idle", "walk", "run"]; - leaves a clip out)');
  if (!Array.isArray(names) || !names.length || !names.every((n): n is string => typeof n === 'string')) throw optionRefused(plan, `names ${(JSON.stringify(names) ?? String(names)).slice(0, 60)} is not a list of clip names`, 'option-value', 'give names as a list of role words in order (["idle", "walk", "run"]; - leaves a clip out)');
  const files = inputsOf(plan, 'models').map((i) => i.file);
  if (!files.length) throw new CliError(`step ${plan.step} has no models to read`, 1, { error: { code: 'input-missing', fix: 'bind its models input in the recipe' } });
  const inPlace = booleanOption(plan, 'inPlace') ?? false;
  const height = numberOption(plan, 'height') ?? null;
  const ground = booleanOption(plan, 'ground') ?? false;
  const shown = relTo(ctx.root);
  const r = packGlb(files.map((f) => ({ file: shown(f), bytes: readFileSync(f) })), { names, inPlace, fit: height !== null || ground ? { height, ground } : null });
  const out = path.join(ctx.workDir, 'model.glb');
  const clipsFile = path.join(ctx.workDir, 'clips.json');
  writeFileSync(out, r.bytes);
  writeFileSync(clipsFile, `${JSON.stringify(clipsData(path.basename(out), r.height, r.clips), null, 2)}\n`);
  const notes = [
    ...r.clips.map((c) => `${c.name}: ${c.seconds} s, ${c.speed === null ? 'no speed (it does not move along the ground)' : `${c.speed.toFixed(2)} m/s ${c.measuredBy === 'root' ? 'by the root' : 'by the feet'}`}${c.inPlace ? ', its travel taken out' : c.travelled && inPlace ? ', keeps its travel: it does not loop' : ''} (${c.from.file} "${c.from.clip}")`),
    ...(r.left.length ? [`left out: ${r.left.map((c) => `${c.file} "${c.clip}"`).join(', ')}`] : []),
  ];
  return doneResult({
    type: 'model.pack',
    options: { names, inPlace, height, ground },
    inputs: files.map((file) => ({ name: 'models', file })),
    outputs: [{ name: 'model', file: out }, { name: 'clips', file: clipsFile }],
    details: { clips: r.clips, left: r.left, height: r.height },
    startedAt,
  }, notes, ctx.root, plan.inputs.map((i) => i.file));
};

/**
 * Draft, naming the ways on in the run when the clips have no idle to stand on (`waysOn`): drafting again from the same
 * clips cannot change it, and each other variant of the step (states written by hand) can.
 */
function noIdleWays<T>(root: string, plan: StepPlan, draft: () => T): T {
  try {
    return draft();
  } catch (err) {
    if (!(err instanceof CliError) || field(field(err.details, 'error'), 'code') !== 'states-no-idle') throw err;
    const cur = runNow(root, plan.run);
    const step = cur ? pinnedRecipe(cur.header.recipe)?.steps.find((s) => s.id === plan.step) : undefined;
    const now = cur ? own(cur.header.variants, plan.step) : undefined;
    const ways = (step?.variants ?? []).filter((v) => v.id !== now).map((v) => ({ line: `run it as ${v.id}: pixelriver recipe fork ${plan.run} --at ${plan.step} --variant ${plan.step}=${v.id}` }));
    if (!ways.length) throw err;
    throw new CliError(err.message, err.code, { ...(isRecord(err.details) ? err.details : {}), waysOn: wayLines(root, plan, ways) });
  }
}

export const modelStatesStep: Executor = async (plan, ctx) => {
  const startedAt = new Date();
  const model = requiredInput(plan, 'model');
  const clipsFile = requiredInput(plan, 'clips');
  const shown = relTo(ctx.root);
  let modelClips: string[];
  let height: number | null;
  try {
    const { gltf, bin } = parseGlb(readFileSync(model));
    const rig = rigOf(gltf, bin);
    modelClips = rig.animations.map((a) => a.name);
    height = rig.height;
  } catch (err) {
    throw refuse(`${shown(model)} could not be read as a .glb (${errorMessage(err)})`, 'states-model-unreadable', 'bind the packed model model.pack made');
  }
  let read: ReturnType<typeof readClipsData>;
  try {
    read = readClipsData(JSON.parse(readFileSync(clipsFile, 'utf8')));
  } catch (err) {
    read = { problem: `it is not JSON (${errorMessage(err)})` };
  }
  if ('problem' in read) throw refuse(`${shown(clipsFile)} could not be read: ${read.problem}`, 'states-clips-invalid', 'bind the clips data model.pack made with the model');
  // the bands' speeds are the clips data's: measured at another size (a fit after the pack), they would slide the feet
  const was = read.data.height;
  if (was !== null && was > 0 && height !== null && height > 0 && Math.abs(height / was - 1) > CLIPS_SCALE_TOLERANCE) throw refuse(`${shown(clipsFile)} was measured with the model ${was} m tall, and it stands ${height} m now: states drafted from it would play the clips at the wrong speeds`, 'clips-scale-stale', 'give the step that packs it (model.pack) its height and ground, so the clips data is measured at the size the model ships, and fit nothing after the pack');
  // the clips file names its model by its own file name; a take is named for its output, so the clips are held to the
  // model by their names: draftStates and its check refuse a state whose clip the model lacks
  const bad = read.data.clips.filter((c) => !CLIP_NAME.test(c.name)).map((c) => c.name);
  if (bad.length) throw refuse(`${bad.map((n) => `"${n}"`).join(', ')} ${bad.length === 1 ? 'is no role name' : 'are no role names'}: the states are drafted from clips named by role`, 'states-clips-invalid', 'pack the clips with role names (model.pack names: idle, walk, run, attack, hit, die)');
  const draft = noIdleWays(ctx.root, plan, () => draftStates(read.data, modelClips));
  const out = path.join(ctx.workDir, 'states.anim.json');
  writeFileSync(out, `${JSON.stringify(draft.states, null, 2)}\n`);
  return doneResult({
    type: 'model.states',
    options: {},
    inputs: [{ name: 'model', file: model }, { name: 'clips', file: clipsFile }],
    outputs: [{ name: 'states', file: out }],
    details: { default: draft.states.default, states: Object.keys(draft.states.states), triggers: draft.states.transitions.map((t) => t.on) },
    startedAt,
  }, [...draft.lines, ...draft.notes.map((n) => `note: ${n}`)], ctx.root, plan.inputs.map((i) => i.file));
};
