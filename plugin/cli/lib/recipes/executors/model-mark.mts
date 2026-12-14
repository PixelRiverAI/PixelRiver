// The model.mark step: `model mark`'s own work (markGlb) for a recipe run, in-process, on the `model` input, written as a
// new file in the attempt's work folder (never in place, so no original is retired and no provenance record is made: the
// run keeps the take). Its options are the command's flags: grip and muzzle points, `estimate` (the markers estimated
// from its shape: the grip alone, or the grip and the muzzle; the step decides, never the take's file name), a scale, a
// standing height and the ground. A step that asks for none of them, and reads no front, is refused before anything is
// read: it would copy the model through unchanged. A model that already has what was asked (its markers, its height,
// its ground) is written unchanged, and its note says so. The refusals of markGlb (mark-*) are failed attempts with
// their codes.
//
// With the `front` input bound, the model is turned a quarter turn about its vertical axis so its front faces forward.
// `front` is the answer of a step that looked at its four sides (model.shot): the view that shows its front, as JSON
// { "front": "front" | "right" | "back" | "left" | null, "why": "..." }; the turn is that view's (model-stage.mts
// STAGE_VIEWS). An answer naming no view hands the model on as it came, its front not confirmed: said in its notes and
// recorded (details.front), and the shot after it says so on its pictures.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { markGlb, parsePoint } from '../../glb-mark.mts';
import { field, isRecord } from '../../guards.mts';
import { STAGE_VIEWS } from '../../model-stage.mts';
import { CliError } from '../../output.mts';
import type { Executor, StepPlan } from '../executors.mts';
import { doneResult, booleanOption, inputOf, numberOption, optionRefused, requiredInput, textOption } from './common.mts';

/** The options of model.mark that say what to write. */
const WRITES: readonly string[] = ['grip', 'muzzle', 'estimate', 'scale', 'height', 'ground'];

/** What the `front` input named: the view showing the model's front (null: none) and why. */
export type FrontAnswer = { named: string | null; why: string | null };

/** Read the front answer (JSON { front, why }) of the `front` input; null with none bound; refused as `front-unreadable` when it is not one. */
export function readFront(plan: StepPlan): FrontAnswer | null {
  const input = inputOf(plan, 'front');
  if (!input) return null;
  const bad = (why: string) => new CliError(`step ${plan.step}: its front answer ${why}`, 1, { error: { code: 'front-unreadable', fix: `answer with JSON { "front": ${STAGE_VIEWS.map((v) => `"${v.name}"`).join(' | ')} | null, "why": "<what shows it>" }` } });
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(input.file, 'utf8'));
  } catch {
    throw bad('is not JSON');
  }
  if (!isRecord(data)) throw bad('is not a JSON object');
  const named = field(data, 'front');
  if (named !== null && !STAGE_VIEWS.some((v) => v.name === named)) throw bad(`names ${JSON.stringify(named)?.slice(0, 40) ?? 'nothing'}, not one of the four views`);
  const why = field(data, 'why');
  return { named: typeof named === 'string' ? named : null, why: typeof why === 'string' ? why.slice(0, 300) : null };
}

export const modelMarkStep: Executor = async (plan, ctx) => {
  const startedAt = new Date();
  const given = (name: string) => plan.options[name] !== undefined && plan.options[name] !== null && plan.options[name] !== false;
  const reads = inputOf(plan, 'front') !== null;
  if (!WRITES.some(given) && !reads) throw optionRefused(plan, `model.mark has nothing to write: none of ${WRITES.join(', ')} is set and no front is read, and a mark that writes nothing would hand the model on unchanged`, 'option-missing', 'set what to write: height and ground to fit it to a standing height on the ground, estimate (grip, or grip-muzzle) for the markers from its shape, grip or muzzle points, or a scale; or bind its front input to turn it to its front');
  const point = (name: string) => {
    const v = textOption(plan, name);
    if (v === undefined) return null;
    const p = parsePoint(v);
    if (!p) throw optionRefused(plan, `${name} ${JSON.stringify(v.slice(0, 40))} is no point`, 'option-value', `give ${name} as x,y,z in the file's own units (as pixelriver model check prints it)`);
    return p;
  };
  const grip = point('grip');
  const muzzle = point('muzzle');
  const estimate = textOption(plan, 'estimate') ?? null;
  const scale = numberOption(plan, 'scale') ?? null;
  const height = numberOption(plan, 'height') ?? null;
  const ground = booleanOption(plan, 'ground') ?? false;
  if (scale === 1) throw optionRefused(plan, 'scale 1 writes no scale', 'option-value', 'give a factor other than 1, or drop scale');
  if (scale !== null && height !== null) throw optionRefused(plan, 'scale and height both set its size', 'option-conflict', 'keep one: height scales it to a standing height in metres, scale by a factor');
  const front = readFront(plan);
  const frontView = STAGE_VIEWS.find((v) => v.name === front?.named) ?? null;
  // the turn written: the named view's; null when no front is read, or the answer named none
  const turn = frontView?.turn ?? null;
  const unconfirmed = front !== null && frontView === null;
  const model = requiredInput(plan, 'model');
  const r = markGlb(readFileSync(model), { name: 'model.glb', grip, muzzle, fromEstimate: estimate !== null, estimateMuzzle: estimate === null ? null : estimate === 'grip-muzzle', scale, height, ground, turn });
  const out = path.join(ctx.workDir, 'model.glb');
  // nothing to change: what was asked is there already, so the model is handed on as it is, and said
  const bytes = r.bytes ?? readFileSync(model);
  writeFileSync(out, bytes);
  const pointOf = (kind: string) => r.written.find((w) => w.kind === kind)?.at.join(',') ?? null;
  const onlyFront = !WRITES.some(given);
  const notes = [
    ...(unconfirmed ? [`front not confirmed: the answer named no view${front?.why ? ` (${front.why})` : ''}, so it is handed on as it came`] : []),
    ...(frontView ? [turn ? `front: turned ${turn}° (named in the ${frontView.name} view)` : `front: forward as it came (named in the ${frontView.name} view), no turn`] : []),
    ...(r.bytes || onlyFront ? [] : ['written unchanged: it has every marker asked for, and stands at the height and on the ground asked for already']),
    ...r.kept.map((k) => `kept: its ${k.kind} marker "${k.node}" at ${k.at.join(',')}`),
    ...r.skipped.map((s) => `no ${s.kind} marker: ${s.why}`),
    // the grip against the handle its shape has (none: its grip is not known; a grip off it), as model check warns
    ...r.held.map((f) => `warning ${f.code}: ${f.message}`),
  ];
  return doneResult({
    type: 'model.mark',
    options: { grip: pointOf('grip'), muzzle: pointOf('muzzle'), estimate, scale, height, ground },
    inputs: [{ name: 'model', file: model }, ...plan.inputs.filter((i) => i.name === 'front').map((i) => ({ name: 'front', file: i.file }))],
    outputs: [{ name: 'model', file: out }],
    details: {
      estimated: r.written.filter((w) => w.from === 'estimate').map((w) => w.kind), kept: r.kept, skipped: r.skipped, parent: r.parent || null,
      bytes: r.size, length: r.length, lengthAfter: r.lengthAfter, factor: r.scale, fit: r.fit, unchanged: r.bytes === null, held: r.held.map((f) => f.code),
      ...(front ? { turn, front: { named: front.named, turn, confirmed: !unconfirmed, why: front.why } } : {}),
    },
    startedAt,
  }, notes, ctx.root, plan.inputs.map((i) => i.file));
};
