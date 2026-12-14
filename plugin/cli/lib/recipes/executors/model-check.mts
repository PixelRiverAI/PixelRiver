// The model.check and anim.check steps: `model check`'s own work (checkModels) for a recipe run, in-process, on the
// `model` input. The game's wiki is not read: the step's options are what the model is held to.
//
// model.check fails on every error, on each expectation its options give that the model misses (height: height-off;
// grounded: not-grounded; faces: faces-over; style or heads: proportion-off; clips: clips-missing; holds: no-finger-bones,
// held-markers-missing, held-scale-off; speeds: clip-speed-off, speeds-unreadable; rigged: a skin, or none), on each
// expectation it asks that could not be measured (a model with no bounds, proportions on a model with no head joint or
// no skin, clips on a model with no skin, speeds on clips whose keys could not be read), and on the further warning
// codes `failOn` lists, also when the clips they read could not be sampled. Grounding is measured from the bounds of any
// model, rigged or not, a height given or not. In a step the model checked is the held thing `holds` names (a take is
// named for its output, never for what it is), and `holds` gives its kind; with no `clips` option no clip list is asked.
// anim.check is `model check --states`: the states file against the model, the bands' speeds held to the clips data when
// it is bound (another step's take, never a file beside the model); it fails on every error, on the warning codes
// `failOn` lists (anim-band-speed also when the clips could not be sampled), on clips data bound that does not read, and
// when the model's rig could not be read (nothing was checked).
// Either way the step says what it measured (the faces, the height and lowest point, the rig, each finding with its
// value and limit) and, on a fail, each measure it failed on as data (`details.failed`, one { measure, value, limit } a
// reason: a finding's figures where it has them); pass or fail, what each measure it holds to was asked to be
// (`details.limits`, by the measure's key).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseSpeeds } from '../../glb-clips.mts';
import { parseGlb, rigOf } from '../../glb.mts';
import { FACES_TOLERANCE, HEIGHT_FACTOR, MODEL_WARNINGS, boundsFindings, checkModels, failOnUnmeasured, parseHeads, parseProportions, speedGroups, styleHeads } from '../../model.mts';
import { errorMessage } from '../../guards.mts';
import type { Executor, StepPlan } from '../executors.mts';
import { booleanOption, inputOf, numberOption, optionRefused, requiredInput, textOption } from './common.mts';

type Expect = NonNullable<NonNullable<Parameters<typeof checkModels>[1]>['expect']>;
type Checked = ReturnType<typeof checkModels>;
type Finding = Checked['findings'][number];
type Row = Checked['models'][number];
/** One measure a check failed on, and what it was held to. */
type Failed = { measure: string; value: number | boolean | null; limit: string | number | null };

/** The warning codes each expectation of model.check fails on. */
const EXPECTATION_CODES: ReadonlyArray<[string, readonly string[]]> = [
  ['height', ['height-off']], ['grounded', ['not-grounded']], ['faces', ['faces-over']], ['style', ['proportion-off']], ['heads', ['proportion-off']],
  ['clips', ['clips-missing']], ['holds', ['no-finger-bones', 'held-markers-missing', 'held-scale-off']], ['speeds', ['clip-speed-off', 'speeds-unreadable']],
];
/** The warning codes only a states file gives: model.check, which checks none, never gives them. */
const STATES_CODES: readonly string[] = ['anim-band-speed', 'clips-scale-stale', 'clips-file-invalid'];

/** The failOn option: warning codes of model check, each once (option-value for one that is none). */
function failOnOf(plan: StepPlan, never: readonly string[] = []): string[] {
  const text = textOption(plan, 'failOn');
  if (text === undefined) return [];
  const codes = [...new Set(text.split(',').map((c) => c.trim()).filter(Boolean))];
  const unknown = codes.filter((c) => !MODEL_WARNINGS.includes(c) || never.includes(c));
  if (unknown.length) throw optionRefused(plan, `failOn names ${unknown.map((c) => `"${c}"`).join(', ')}, which ${unknown.length === 1 ? 'is no warning code' : 'are no warning codes'} this check gives (an error fails the step by itself)`, 'option-value', `name warning codes of model check this step gives (${MODEL_WARNINGS.filter((c) => !never.includes(c)).join(', ')})`);
  return codes;
}

/** The expectations model.check's options give, held to what `model check`'s flags take. */
function expectOf(plan: StepPlan): Expect {
  const out: Expect = {};
  const height = numberOption(plan, 'height');
  if (height !== undefined) out.height = height;
  const faces = numberOption(plan, 'faces');
  if (faces !== undefined) out.faces = faces;
  const tolerance = numberOption(plan, 'facesTolerance');
  if (tolerance !== undefined) {
    if (faces === undefined) throw optionRefused(plan, 'facesTolerance is a share of the face budget, and faces is not set', 'option-missing', 'set faces (the budget) beside it, or drop facesTolerance');
    out.facesTolerance = tolerance;
  }
  const heads = textOption(plan, 'heads');
  if (heads !== undefined) {
    const h = parseHeads(heads);
    if (!h) throw optionRefused(plan, `heads ${JSON.stringify(heads.slice(0, 40))} is no head count`, 'option-value', 'give the head count the style wants, e.g. 2-3 or 7');
    out.heads = h;
  }
  const style = textOption(plan, 'style');
  if (style !== undefined && style.trim()) {
    out.style = style.trim();
    // a head count alone ("3") is one, as the step's option says; a named style reads its range
    const h = out.heads === undefined ? styleHeads(style) : null;
    if (h) out.heads = h;
  }
  // the step's options are the whole contract: with no clips option, no clip list is asked
  const clips = textOption(plan, 'clips');
  out.clips = clips !== undefined && clips.trim() ? clips.trim() : 'none';
  const holds = textOption(plan, 'holds');
  if (holds !== undefined && holds.trim()) Object.assign(out, { holds: holds.trim(), held: true });
  const speeds = textOption(plan, 'speeds');
  if (speeds !== undefined && speeds.trim()) {
    const groups = speedGroups(speeds);
    for (const g of groups.length ? groups : [{ file: null, text: '' }]) {
      const sp = parseSpeeds(g.text);
      if (sp.error) throw optionRefused(plan, `speeds does not read: ${g.file ? `${g.file}: ` : ''}${sp.error}`, 'option-value', 'give each clip the game plays and the body speeds it plays it at, in m/s ("stalk 1.5-2.7, run 6")');
    }
    out.speeds = speeds.trim();
  }
  return out;
}

/** A finding as the step's measures keep it: its code and level, and its value and limit where it has them. */
const findingData = (f: Finding) => ({ code: f.code, level: f.level, ...(f.measured !== undefined ? { measured: f.measured } : {}), ...(f.limit !== undefined ? { limit: f.limit } : {}) });

/** What one model measured, as a check's `measured`: its faces, height and lowest point, its rig, every finding. */
function measuredOf(row: Row | null, findings: readonly Finding[]): Record<string, unknown> {
  return {
    faces: row?.faces ?? null,
    height: row?.height ?? null,
    lowest: row?.lowest ?? null,
    rigged: row?.rig ? row.rig.skins > 0 : null,
    joints: row?.rig?.joints ?? null,
    clips: row?.rig ? row.rig.clips.length : null,
    errors: findings.filter((f) => f.level === 'error').length,
    warnings: findings.filter((f) => f.level === 'warning').length,
    findings: findings.map(findingData),
  };
}

/** The measure a finding failed on and its limit: the height's range, the ground's tolerance, the face budget, else its code. */
function failedOf(f: Finding, heads: [number, number] | null): Failed {
  const range = (v: Finding['limit']) => (Array.isArray(v) ? `${v[0]}-${v[1]}` : v ?? null);
  const value = f.measured ?? null;
  if (f.code === 'height-off') return { measure: 'height', value, limit: range(f.limit) };
  if (f.code === 'not-grounded') return { measure: 'lowest', value, limit: range(f.limit) };
  if (f.code === 'faces-over') return { measure: 'faces', value, limit: range(f.limit) };
  if (f.code === 'proportion-off') return { measure: 'heads', value, limit: f.limit !== undefined ? range(f.limit) : heads ? `${heads[0]}-${heads[1]}` : null };
  return { measure: f.code, value, limit: range(f.limit) };
}

/** The finish of a check from its findings: the ones it fails on, then what it could not measure, each as a reason. */
function verdict(row: Row | null, findings: readonly Finding[], failing: readonly Finding[], more: ReadonlyArray<{ failed: Failed; why: string }>, heads: [number, number] | null, resolved: Record<string, unknown>, code: string, limits: Record<string, string | number> = {}) {
  const measured = measuredOf(row, findings);
  const failingSet = new Set(failing);
  // a check's notes reach whoever approves as its warnings: the warnings it did not fail on alone; the row's notes (what
  // was measured, what was skipped) stay in its details
  const notes = findings.filter((f) => f.level === 'warning' && !failingSet.has(f)).map((f) => `warning ${f.code}: ${f.message}`);
  const said = (row?.notes ?? []).map((n) => `${n.code}: ${n.message}`);
  const reasons = [...failing.map((f) => `${f.code}: ${f.message}`), ...more.map((m) => m.why)];
  if (!reasons.length) return { outcome: 'pass' as const, measured, resolved, notes, details: { notes: said, limits } };
  const failed = [...failing.map((f) => failedOf(f, heads)), ...more.map((m) => m.failed)];
  return { outcome: 'fail' as const, measured, resolved, notes, details: { failed, notes: said, limits }, error: { code, message: reasons.join('; ') } };
}

/**
 * What each measure model.check holds to was asked to be, by the measure's key (a page shows it beside the measure): the
 * height's range, the face budget with its tolerance, how far off the ground its lowest point may be, a skin or none.
 */
function limitsOf(expect: Expect, grounded: boolean | null, rigged: boolean | null, row: Row | null): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
  if (expect.height !== undefined) out.height = `${r4(expect.height / HEIGHT_FACTOR)}-${r4(expect.height * HEIGHT_FACTOR)}`;
  if (expect.faces !== undefined) out.faces = Math.floor(Math.round(expect.faces * (100 + (expect.facesTolerance ?? FACES_TOLERANCE)) * 1e6) / 1e8);
  if (grounded === true && row?.height != null) out.lowest = r4(Math.max(0.02, row.height * 0.05));
  if (rigged !== null) out.rigged = rigged ? 'rigged' : 'not rigged';
  return out;
}

/** A folder that is no wiki: checkModels reads the game's wiki lines from it, so a step follows its options alone. */
const noWiki = (workDir: string) => path.join(workDir, 'no-wiki');

export const modelCheckStep: Executor = async (plan, ctx) => {
  const failOn = failOnOf(plan, STATES_CODES);
  const expect = expectOf(plan);
  const grounded = booleanOption(plan, 'grounded') ?? null;
  const rigged = booleanOption(plan, 'rigged') ?? null;
  const model = requiredInput(plan, 'model');
  const r = checkModels(ctx.root, { files: [model], expect, wikiRoot: noWiki(ctx.workDir) });
  const row = r.models[0] ?? null;
  const findings = [...r.findings];
  const more: Array<{ failed: Failed; why: string }> = [];
  const noteOf = (code: string) => row?.notes.find((n) => n.code === code) ?? null;
  // grounding from the bounds of any model: model check measures it only on a rig, or with a height
  if (grounded === true && row && !findings.some((f) => f.code === 'not-grounded')) {
    let bounds: ReturnType<typeof boundsFindings> | null = null;
    try {
      const parsed = parseGlb(readFileSync(model));
      bounds = boundsFindings(rigOf(parsed.gltf, parsed.bin), {});
    } catch (err) {
      more.push({ failed: { measure: 'grounded', value: null, limit: null }, why: `grounded was asked and could not be measured: its shape did not read (${String(errorMessage(err) ?? err)})` });
    }
    const off = bounds?.find((f) => f.code === 'not-grounded');
    if (off) findings.push({ level: 'warning', code: off.code, file: row.file, message: off.message, ...(off.measured !== undefined ? { measured: off.measured } : {}), ...(off.limit !== undefined ? { limit: off.limit } : {}) });
    const unknown = bounds?.find((f) => f.code === 'bounds-unknown');
    if (unknown) more.push({ failed: { measure: 'grounded', value: null, limit: null }, why: `grounded was asked and could not be measured: ${unknown.message}` });
  }
  const asked = (name: string) => plan.options[name] !== undefined && plan.options[name] !== null && plan.options[name] !== false && plan.options[name] !== '';
  const failCodes = new Set([...failOn, ...EXPECTATION_CODES.filter(([name]) => asked(name)).flatMap(([, codes]) => codes)]);
  const failing = findings.filter((f) => f.level === 'error' || (f.level === 'warning' && failCodes.has(f.code)));
  if (row) {
    const unmeasured = (measure: string, why: string) => more.push({ failed: { measure, value: null, limit: null }, why: `${measure} was asked and could not be measured: ${why}` });
    const bounds = noteOf('bounds-unknown');
    if (expect.height !== undefined && (row.height === null || bounds)) unmeasured('height', bounds?.message ?? 'it has no bounds');
    const proportions = noteOf('proportions-unchecked') ?? (row.rig?.skins ? null : noteOf('rig-skipped'));
    if ((expect.style !== undefined || expect.heads !== undefined) && (proportions || bounds)) unmeasured('heads', (proportions ?? bounds)?.message ?? 'no rig to measure');
    if (asked('clips') && !row.rig?.skins) unmeasured('clips', row.rig ? 'it has no skin, so its clips are not a rig\'s' : 'its rig could not be read');
    if (rigged !== null && !row.rig) unmeasured('rigged', noteOf('rig-unreadable')?.message ?? 'its rig could not be read');
    // what a clip check could not sample it cannot have found: a speeds asked, or a failOn code read from the clips, fails
    const unsampled = noteOf('clip-unsampled') ?? noteOf('clips-unreadable');
    if (unsampled && asked('speeds')) unmeasured('speeds', unsampled.message);
    for (const u of failOnUnmeasured(row.notes, failOn)) unmeasured(u.code, u.why);
    if (rigged === true && row.rig && !row.rig.skins) more.push({ failed: { measure: 'rigged', value: false, limit: 'rigged' }, why: 'rigged: it has no skin, and the step asks for a rigged model' });
    if (rigged === false && row.rig && row.rig.skins) more.push({ failed: { measure: 'rigged', value: true, limit: 'not rigged' }, why: `rigged: it has ${row.rig.skins} skin${row.rig.skins === 1 ? '' : 's'}, and the step asks for a model with none` });
  }
  const heads = expect.heads ?? (expect.style !== undefined ? parseProportions(expect.style).heads : null);
  const tolerance = expect.faces !== undefined ? expect.facesTolerance ?? FACES_TOLERANCE : null;
  const resolved = {
    height: expect.height ?? null, grounded, faces: expect.faces ?? null, facesTolerance: tolerance, rigged, style: expect.style ?? null,
    heads: textOption(plan, 'heads') ?? null, clips: asked('clips') ? expect.clips ?? null : null, holds: expect.holds ?? null, speeds: expect.speeds ?? null, failOn: failOn.length ? failOn.join(',') : null,
  };
  return verdict(row, findings, failing, more, heads, resolved, 'model-check-failed', limitsOf(expect, grounded, rigged, row));
};

export const animCheckStep: Executor = async (plan, ctx) => {
  const failOn = failOnOf(plan);
  const model = requiredInput(plan, 'model');
  const states = requiredInput(plan, 'states');
  const clipsFile = inputOf(plan, 'clips')?.file;
  // the clips the states play are the states check's: the default clip list of a rig is not asked here
  const r = checkModels(ctx.root, { files: [model], expect: { states, clips: 'none', ...(clipsFile !== undefined ? { clipsFile } : {}) }, wikiRoot: noWiki(ctx.workDir) });
  const row = r.models[0] ?? null;
  // clips data bound that does not read holds the bands to nothing it was given
  const failCodes = new Set([...failOn, ...(clipsFile !== undefined ? ['clips-file-invalid'] : [])]);
  const failing = r.findings.filter((f) => f.level === 'error' || (f.level === 'warning' && failCodes.has(f.code)));
  const noteOf = (code: string) => row?.notes.find((n) => n.code === code) ?? null;
  const more: Array<{ failed: Failed; why: string }> = row && !row.rig ? [{ failed: { measure: 'states', value: null, limit: null }, why: `its states were not checked: ${noteOf('rig-unreadable')?.message ?? 'its rig could not be read'}` }] : [];
  // a band's speed the clips could not give was not checked: failOn anim-band-speed fails on it
  for (const u of row ? failOnUnmeasured(row.notes, failOn) : []) more.push({ failed: { measure: u.code, value: null, limit: null }, why: `${u.code} was asked and could not be measured: ${u.why}` });
  return verdict(row, r.findings, failing, more, null, { failOn: failOn.length ? failOn.join(',') : null }, 'anim-check-failed');
};
