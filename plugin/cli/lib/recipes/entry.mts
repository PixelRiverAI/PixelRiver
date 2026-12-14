// Starting a run part way (`recipe run --from <step> --bring <input>=<path | take>`), checked before the run is made:
// the entry, each brought file measured against what the entry's input wants, every input of the entry bound, and no
// step the run runs left without what it reads. `pixelriver recipe run` (../commands/recipe-run.mts) and a run request
// that starts at a step (./requests.mts) are held to this one rule; entryAsks says, for a page, what each step asks to
// be brought when a run starts there, by the same rules.
import { statSync } from 'node:fs';
import path from 'node:path';
import { isInt, isRecord } from '../guards.mts';
import { CliError, escapeLine, usage } from '../output.mts';
import { toPosix } from '../paths.mts';
import { parseRef, placeholders, portRequired } from './check.mts';
import { contractOf, isJobPort } from './contracts.mts';
import type { ContractSource, OperationLookup } from './contracts.mts';
import type { Recipe, RecipeStep } from './recipe-file.mts';
import { readRun, RUNS_DIR } from './receipts.mts';
import type { RecipeRunSpec } from './receipts.mts';
import { bodyOf, own } from './run-header.mts';
import type { TakeOrigin } from './run-header.mts';
import { firstModel } from './spend.mts';
import { plainPromise, promiseWords } from './stepper.mts';
import type { PortKind } from './step-types.mts';
import { resolveTakeWord, TAKE_WORD_RE, wantsMissed } from './take-files.mts';
import type { InputWants } from './take-files.mts';
import { beforeEntry, lostInputs, readGraph, throughRef } from './takes.mts';

const e = (v: unknown) => escapeLine(v);
const refuse = (message: string, code: string, fix: string) => new CliError(message, 1, { error: { code, fix } });

const BRING_FIX = 'a take is written <run>:<step>[.<output>][:<attempt>[:<index>]] (pixelriver recipe status <run> lists a run\'s takes); anything else is a path to a file';

/**
 * The take a path names when it is a kept take of a run on this machine (`.pixelriver/recipes/runs/<run>/steps/<step>/
 * <attempt>/<file>`, recorded by that run's finish of the attempt): its word `<run>:<step>.<output>:<attempt>[:<index>]`; else null.
 */
function takeWordOf(root: string, abs: string): string | null {
  const rel = toPosix(path.relative(path.join(root, RUNS_DIR), abs));
  const m = /^(\d{8}t\d{9}z-[0-9a-f]{6})\/(steps\/([a-z][a-z0-9-]{0,31})\/([1-9]\d{0,5})\/[^/]+)$/.exec(rel);
  if (!m) return null;
  const [, run, take, step, attempt] = m;
  const fin = readRun(root, run, { fresh: true })?.events.find((ev) => ev.type === 'step-finished' && ev.step === step && ev.attempt === Number(attempt) && ev.outcome === 'done' && Array.isArray(ev.outputs) && ev.outputs.some((o) => isRecord(o) && o.take === take));
  const out = (Array.isArray(fin?.outputs) ? fin.outputs : []).find((o) => isRecord(o) && o.take === take);
  if (!isRecord(out)) return null;
  return `${run}:${step}${typeof out.name === 'string' ? `.${out.name}` : ''}:${attempt}${isInt(out.index) ? `:${out.index}` : ''}`;
}

/**
 * A take of another run brought into this one, read against what the input wants (resolveTakeWord). Refused
 * (`recipe-bring`, or `recipe-bring-unfit` when it is not what the input takes) when there is no such take, it changed,
 * or it does not fit.
 */
function broughtTake(root: string, word: string, wants: InputWants): { file: string; name: string; from: TakeOrigin } {
  const got = resolveTakeWord(root, word, wants);
  if ('refused' in got) throw refuse(`--bring ${e(word.slice(0, 80))}: ${got.refused.why}`, got.refused.code === 'unfit' ? 'recipe-bring-unfit' : 'recipe-bring', got.refused.code === 'word' ? BRING_FIX : got.refused.fix);
  return { file: got.take.file, name: got.take.name, from: got.take.from };
}

/**
 * Starting in the middle (--from, --bring) and stopping early (--stop-at), checked before the run is made: the entry
 * and the stop-at step are steps of the recipe, the stop-at step not before the entry; each brought file binds an input
 * of the entry, whatever that input's references name, is a file, and measures as that input needs; every input the entry needs has
 * something bound (a result that only skipped steps make is refused by skippedResults). A step whose `when` names another
 * step's variants is no entry (`recipe-from-lost`; a step the run runs that would lose what a step before the entry makes
 * is refused by lostDoor, with the same code), and a list input that binds what several steps make takes no brought
 * file (`recipe-bring-list`: one file each). `uses(name)` says whether a step
 * the run runs uses a recipe input (every input counts when the run starts at the beginning and runs to the end).
 */
export function checkEntry(root: string, cwd: string, recipe: Recipe, files: Readonly<Record<string, string>>, variants: Readonly<Record<string, string>>, options: Readonly<Record<string, Readonly<Record<string, unknown>>>>, inputs: Readonly<Record<string, unknown>>, from: string | null, bring: Array<[string, string]>, stopAt: string | null, contracts: ContractSource, asked: { skip?: readonly string[] } = {}): { from: string | null; stopAt: string | null; brought: Record<string, { file: string; from?: TakeOrigin }>; uses: (input: string) => boolean; runs: ReadonlySet<string> | null; skip: string[]; notes: string[] } {
  const at = (sid: string) => recipe.steps.findIndex((s) => s.id === sid);
  const ids = recipe.steps.map((s) => s.id).join(', ');
  if (from !== null && at(from) < 0) throw refuse(`recipe ${recipe.id} has no step ${e(from.slice(0, 40))} to start at`, 'recipe-from', `its steps: ${ids}`);
  if (stopAt !== null && at(stopAt) < 0) throw refuse(`recipe ${recipe.id} has no step ${e(stopAt.slice(0, 40))} to stop at`, 'recipe-stop-at', `its steps: ${ids}`);
  if (from !== null && stopAt !== null && at(stopAt) < at(from)) throw refuse(`--stop-at ${stopAt} comes before the step the run starts at (${from})`, 'recipe-stop-at', `stop at ${from} or a step after it`);
  if (bring.length && from === null) usage('--bring binds an input of the step the run starts at: give --from <step> too');
  // the steps the entry reads, back to the first
  const graph = readGraph(recipe, variants);
  const ancestors = from !== null ? (graph.statics.get(from) ?? new Set<string>()) : new Set<string>();
  // the steps listed before the entry that the run does not run, as the run's model skips them (takes.mts beforeEntry)
  const notRun = from !== null ? beforeEntry(recipe, variants, graph, from, stopAt) : new Set<string>();
  const inSpan = (s: RecipeStep) => !notRun.has(s.id) && (stopAt === null || at(s.id) <= at(stopAt));
  // the owner's skips: a step outside the run's span needs none (said, not pinned); each one inside is held to skipFace
  const notes: string[] = [];
  // each ask: a step, a stage's name, or a step of a stage skipped only together (skipUnit: every step of it)
  const named = [...new Set(asked.skip ?? [])];
  const unitSpan = { from, stopAt, skip: named.filter((n) => at(n) >= 0), inputs };
  const units = new Set(named.flatMap((n) => skipUnit(recipe, variants, contracts, n, unitSpan)));
  const skipAsked = [...recipe.steps.map((s) => s.id).filter((sid) => units.has(sid)), ...[...units].filter((n) => at(n) < 0)];
  for (const sid of skipAsked) if (at(sid) < 0) throw refuse(`recipe ${recipe.id} has no step ${e(sid.slice(0, 40))} to skip`, 'recipe-skip', `its steps: ${ids}; its stages: ${[...new Set(recipe.steps.map((s) => s.stage))].join(', ')}`);
  for (const n of named) {
    const unit = skipUnit(recipe, variants, contracts, n, unitSpan);
    if (unit.length > 1) notes.push(`${at(n) >= 0 ? `step ${n} is of stage ${recipe.steps[at(n)].stage}, whose steps are skipped only together` : `stage ${n}`}: --skip ${n} skips ${unit.join(', ')}`);
  }
  const skip = recipe.steps.filter((s) => skipAsked.includes(s.id) && inSpan(s)).map((s) => s.id);
  for (const s of recipe.steps.filter((x) => skipAsked.includes(x.id) && !inSpan(x))) {
    notes.push(`step ${s.id} ${stopAt !== null && at(s.id) > at(stopAt) ? `comes after step ${stopAt}, where the run stops` : `is before step ${from ?? ''}, where the run starts`}: it does not run, so it needs no --skip`);
  }
  for (const sid of skip) {
    const face = skipFace(recipe, variants, contracts, sid, { from, stopAt, skip, inputs });
    if (!face.canSkip) throw refuse(`step ${sid} cannot be skipped: ${face.why ?? ''}`, 'recipe-skip', face.fix ?? 'run it');
  }
  const runs = (s: RecipeStep) => inSpan(s) && !skip.includes(s.id);
  const uses = (name: string) => {
    if (from === null && stopAt === null && !skip.length) return true;
    const ref = `$input.${name}`;
    const valueUses = (v: unknown) => v === ref || (isRecord(v) && typeof v.text === 'string' && placeholders(own(files, v.text) ?? '').includes(name));
    return recipe.steps.some((s) => {
      const b = bodyOf(s, variants);
      if (!runs(s) || !b) return false;
      // at the entry a port with a brought file reads that file, whatever else its list names
      const needs = Object.entries(b.body.needs).filter(([port]) => !(s.id === from && Object.hasOwn(brought, port))).flatMap(([, refs]) => refs);
      return needs.includes(ref) || [...Object.values(b.body.with), ...Object.values(own(options, s.id) ?? {}), ...Object.values(b.body.retry?.set ?? {})].some(valueUses)
        || (s.when !== null && 'input' in s.when && s.when.input === name) || (b.body.instructions !== null && placeholders(own(files, b.body.instructions) ?? '').includes(name));
    });
  };
  const brought: Record<string, { file: string; from?: TakeOrigin }> = {};
  // the steps the run runs (null: every one)
  const ran = from === null && stopAt === null && !skip.length ? null : new Set(recipe.steps.filter(runs).map((x) => x.id));
  if (from === null) return { from, stopAt, brought, uses, runs: ran, skip, notes };
  const s = recipe.steps[at(from)];
  const b = bodyOf(s, variants);
  if (!b || b.body.kind === 'choose') throw refuse(`step ${from} is ${b ? 'a pick' : 'not readable'}, and a run starts at a step that runs`, 'recipe-from', 'start at the step after the pick, with --bring for what it reads');
  // a step that runs only as part of another step's variants feeds that step with the steps before it: a run that
  // started there would run it alone (or skip it) and the step it feeds on less than it declares
  if (s.when !== null && 'runs' in s.when) {
    const runs = own(variants, s.when.runs);
    throw refuse(`step ${from} runs only when step ${s.when.runs} runs ${s.when.as.join(' or ')} (here it runs ${runs ?? 'no variant'}): it is made from the steps before it for that step, so a run does not start at it`, 'recipe-from-lost', entryFix(recipe, variants, graph, contracts, [from], s.when.runs));
  }
  const type = contractOf(b.body, contracts);
  // a job is no file: a step the run runs that reads the job of a step the run does not run cannot be sent
  for (const x of recipe.steps.filter(runs)) {
    const xb = bodyOf(x, variants);
    const xt = xb ? contractOf(xb.body, contracts) : null;
    for (const p of (xt?.inputs ?? []).filter(isJobPort)) {
      const gone = (own(xb?.body.needs ?? {}, p.name) ?? []).map((ref) => parseRef(ref)).find((r) => r?.kind === 'step' && ancestors.has(r.step));
      if (gone?.kind === 'step') throw refuse(`step ${x.id}'s input ${p.name} reads the job step ${gone.step} makes at its provider, and a run that starts at ${from} does not run ${gone.step}`, 'recipe-from', `start at ${gone.step} (--from ${gone.step}) or before it`);
    }
  }
  const ports = b.body.needs;
  for (const [port, word] of bring) {
    if (!Object.hasOwn(ports, port)) throw refuse(`step ${from} has no input ${e(port.slice(0, 40))} to bring a file for`, 'recipe-bring', `its inputs: ${Object.keys(ports).join(', ') || 'none'}`);
    if (Object.hasOwn(brought, port)) usage(`--bring ${port} is given twice`);
    // what the entry's input wants: its kind and the facts it needs (agent work's: anything)
    const spec = type?.inputs.find((p) => p.name === port);    const wants: InputWants = { kind: spec?.kind ?? 'any', needs: spec?.needs ?? {} };
    // a list input that binds what several steps make takes one file of each: one brought file would stand for them all
    const steps = stepsOf(own(ports, port) ?? []);
    if (spec?.list === true && steps.length > 1) throw refuse(`--bring ${port}: step ${from}'s input ${port} takes what ${steps.length} steps make (${steps.join(', ')}), one file each, and one brought file would stand for all of them`, 'recipe-bring-list', entryFix(recipe, variants, graph, contracts, steps, null));
    // a path that is a kept take of a run here is that take (its origin and provider go with it), as its name is
    const asTake = TAKE_WORD_RE.test(word) ? word : takeWordOf(root, path.resolve(cwd, word));
    const got = asTake !== null ? broughtTake(root, asTake, wants) : { file: path.resolve(cwd, word), name: path.resolve(cwd, word) };
    let isFile = false;
    try {
      isFile = statSync(got.file).isFile();
    } catch {
      isFile = false;
    }
    if (!isFile) throw refuse(`--bring ${port}: ${e(word.slice(0, 80))} is not a file`, 'recipe-bring', BRING_FIX);
    // measured against what the entry's input wants before anything is made
    const missed = wantsMissed(wants, got.file, got.name);
    if (missed.length) throw refuse(`the file brought for ${from}'s input ${port} does not fit it: it needs ${missed.join('; ')}`, 'recipe-bring-unfit', `bring a file that is ${wants.kind === 'any' ? 'any file' : `a ${wants.kind} file`}${Object.keys(wants.needs).length ? ` with ${promiseWords(wants.needs)}` : ''}`);
    brought[port] = { file: got.file, ...('from' in got ? { from: got.from } : {}) };
  }
  // every input the entry needs has something bound
  for (const [port, refs] of Object.entries(ports)) {
    const bound = refs.some((ref) => {
      const r = parseRef(ref);
      return r?.kind === 'input' && Object.hasOwn(inputs, r.name);
    }) || Object.hasOwn(brought, port);
    if (bound || !portRequired(recipe, b.body, port, type)) continue;
    const given = refs.flatMap((ref) => {
      const r = parseRef(ref);
      return r?.kind === 'input' ? [`--input ${r.name}=<value>`] : [];
    });
    // a list input that binds what several steps make cannot be brought (one file each): start where they are made
    const several = type?.inputs.find((p) => p.name === port)?.list === true && stepsOf(refs).length > 1;
    const fix = several ? entryFix(recipe, variants, graph, contracts, stepsOf(refs), null) : `--bring ${port}=<file | <run id>:<step>[.<output>][:<attempt>[:<index>]]>${given.length ? `, or ${given.join(' or ')}` : ''}`;
    throw refuse(`step ${from}'s input ${port} has nothing to read in a run that starts there`, 'recipe-from-input', fix);
  }
  return { from, stopAt, brought, uses, runs: ran, skip, notes };
}

/** An input of a step a run started there asks to be brought: its name, what kind of file, the facts it needs (in words), and whether a recipe input may stand in for it. */
export type EntryAsk = { input: string; kind: PortKind; needs: string; optional: boolean };
/** Whether a run can start at a step (`why` not, in the owner's words) and what it asks to be brought there. */
export type EntryFace = { canStart: boolean; why: string | null; asks: EntryAsk[] };

/**
 * What a step asks for when a run starts there, by checkEntry's rules, for a page that offers a start part way: no
 * start at a pick or at a step made only for another step's variants, none where a step the run runs would read the
 * job of a step it skips or where the run would make none of the recipe's results; an ask for each input of the step
 * that reads what another step makes (a list of what several steps make cannot be brought: no start there).
 * `optional`: the step does not need it, or a recipe input it also reads can stand in. The step that starts the recipe
 * asks for nothing. Whether a file fits an ask is wantsMissed's; the run request is held to checkEntry itself.
 */
export function entryAsks(recipe: Recipe, variants: Readonly<Record<string, string>>, contracts: ContractSource, from: string): EntryFace {
  const no = (why: string): EntryFace => ({ canStart: false, why, asks: [] });
  const s = recipe.steps.find((x) => x.id === from);
  const b = s ? bodyOf(s, variants) : null;
  if (!s || !b) return no('No such step.');
  if (b.body.kind === 'choose') return no('A pick: start at the step after it.');
  if (s.when !== null && 'runs' in s.when) return no(`Made only for step ${s.when.runs}: start there.`);
  const graph = readGraph(recipe, variants);
  const ancestors = graph.statics.get(from) ?? new Set<string>();
  const notRun = beforeEntry(recipe, variants, graph, from, null);
  for (const x of recipe.steps.filter((y) => !notRun.has(y.id))) {
    const xb = bodyOf(x, variants);
    const xt = xb ? contractOf(xb.body, contracts) : null;
    for (const p of (xt?.inputs ?? []).filter(isJobPort)) {
      const gone = (own(xb?.body.needs ?? {}, p.name) ?? []).map((ref) => parseRef(ref)).find((r) => r?.kind === 'step' && ancestors.has(r.step));
      if (gone?.kind === 'step') return no(`Step ${x.id} reads the job step ${gone.step} makes: start at ${gone.step}.`);
    }
  }
  // a result whose every source is a step the run skips is never made
  const made = recipe.results.some((r) => r.refs.some((ref) => {
    const p = parseRef(ref);
    return p?.kind === 'step' && !notRun.has(p.step);
  }));
  if (recipe.results.length && !made) return no('Started there, the run makes nothing.');
  const type = contractOf(b.body, contracts);
  const asks: EntryAsk[] = [];
  for (const [port, refs] of Object.entries(b.body.needs)) {
    const steps = stepsOf(refs);
    if (!steps.length) continue;
    const spec = type?.inputs.find((p) => p.name === port);
    const required = portRequired(recipe, b.body, port, type);
    if (spec?.list === true && steps.length > 1) {
      if (required) return no(`Its ${port} takes what ${steps.length} steps make, one file each.`);
      continue;
    }
    const byInput = refs.some((ref) => parseRef(ref)?.kind === 'input');
    asks.push({ input: port, kind: spec?.kind ?? 'any', needs: Object.entries(spec?.needs ?? {}).map(([k, v]) => plainPromise(k, v)).join('; '), optional: !required || byInput });
  }
  return { canStart: true, why: null, asks };
}

/** Whether a step can be skipped (`recipe run --skip`), why not in the owner's words, and what can be done instead. */
export type SkipFace = { canSkip: boolean; why: string | null; fix: string | null };

/**
 * The steps of a stage that are skipped only together, or null: a stage of two or more steps, one of which cannot be
 * skipped alone, all of which can be skipped at once (the Front stage: its four sides feed the agent's answer, which
 * feeds the turn, and the turn alone hands its model on). Naming any of its steps, or the stage, skips every one.
 */
export function wholeStage(recipe: Recipe, variants: Readonly<Record<string, string>>, contracts: ContractSource, stage: string, span: { from: string | null; stopAt: string | null; skip: readonly string[]; inputs?: Readonly<Record<string, unknown>> }): string[] | null {
  const members = recipe.steps.filter((s) => s.stage === stage).map((s) => s.id);
  if (members.length < 2) return null;
  const all = [...new Set([...span.skip, ...members])];
  if (!members.every((m) => skipFace(recipe, variants, contracts, m, { ...span, skip: all }).canSkip)) return null;
  return members.some((m) => !skipFace(recipe, variants, contracts, m, { ...span, skip: [...new Set([...span.skip, m])] }).canSkip) ? members : null;
}

/**
 * The steps one ask to skip `name` skips, in recipe order: a step of a stage skipped only together (wholeStage) brings
 * every step of it, as does the stage's own name (where it is no step's id); any other step is itself alone. A name
 * that is neither is returned as it is (checkEntry refuses it).
 */
export function skipUnit(recipe: Recipe, variants: Readonly<Record<string, string>>, contracts: ContractSource, name: string, span: { from: string | null; stopAt: string | null; skip: readonly string[]; inputs?: Readonly<Record<string, unknown>> }): string[] {
  const s = recipe.steps.find((x) => x.id === name);
  if (!s) {
    const members = recipe.steps.filter((x) => x.stage === name).map((x) => x.id);
    return members.length ? members : [name];
  }
  return wholeStage(recipe, variants, contracts, s.stage, span) ?? [name];
}

/**
 * Who may skip a step: a check only on the owner's word (`--by person --why "<their words>"`, or a Workshop request
 * that carries the skip): a check the agent skipped on its own could be followed by the agent approving its unchecked
 * result. Every other step the agent may skip on its own, recorded as its own.
 */
export const skipNeedsOwner = (recipe: Recipe, variants: Readonly<Record<string, string>>, step: string): boolean => {
  const s = recipe.steps.find((x) => x.id === step);
  return (s ? bodyOf(s, variants)?.body.kind : undefined) === 'check';
};

/**
 * Whether the owner can skip a step in a run that starts at `from`, stops at `stopAt` and skips `skip` (the step among
 * them): the run still makes its results without it. It can when nothing the run runs reads an output of it (a check,
 * a placed picture), or when what is read the step passes through (its `skip`, read through takes.mts throughRef) to a
 * recipe input given (`inputs`; any one, for a page that has none yet) or a step the run runs. A pick, the step the run
 * starts at, a step a result (or a part of one) comes from with no pass-through, and a step whose output, job or check
 * outcome (`when` … pass) a step the run runs reads with no pass-through cannot: `why` says which, `fix` what to do
 * instead (skip those readers too when they only judge it, end the run before them, start later, one take, an input
 * left out).
 */
export function skipFace(recipe: Recipe, variants: Readonly<Record<string, string>>, contracts: ContractSource, step: string, span: { from: string | null; stopAt: string | null; skip: readonly string[]; inputs?: Readonly<Record<string, unknown>> }): SkipFace {
  const no = (why: string, fix: string): SkipFace => ({ canSkip: false, why, fix });
  const at = (sid: string) => recipe.steps.findIndex((s) => s.id === sid);
  const s = recipe.steps.find((x) => x.id === step);
  const b = s ? bodyOf(s, variants) : null;
  if (!s || !b) return no('No such step.', `its steps: ${recipe.steps.map((x) => x.id).join(', ')}`);
  if (b.body.kind === 'choose') {
    const src = b.body.from?.split('.')[0] ?? null;
    return no('A pick: it decides which take goes on.', `a pick of one take is made without asking (a preset or --set that asks step ${src ?? 'its source'} for one take); or start after it (--from <a later step> --bring …)`);
  }
  if (span.from === step) return no('The run starts at it.', 'start at the step after it, with what that reads brought (--from <step> --bring …)');
  const graph = readGraph(recipe, variants);
  const notRun = span.from !== null ? beforeEntry(recipe, variants, graph, span.from, span.stopAt) : new Set<string>();
  const runs = (id: string) => !notRun.has(id) && (span.stopAt === null || at(id) <= at(span.stopAt)) && !span.skip.includes(id) && id !== step;
  const skipped = [...new Set([...span.skip, step])];
  // a pass-through the run can read: a recipe input given (any, before inputs are known), or a step the run runs
  const passes = (output: string | null): boolean => {
    if (output === null) return false;
    const ref = throughRef(recipe, skipped, `$step.${step}.${output}`);
    const r = parseRef(ref);
    if (r?.kind === 'input') return span.inputs === undefined || Object.hasOwn(span.inputs, r.name);
    return r?.kind === 'step' && r.step !== step && runs(r.step);
  };
  const names = (ref: string) => {
    const r = parseRef(ref);
    return r?.kind === 'step' && r.step === step ? r : null;
  };
  // the input that turns the step on, when its `when` is on an input given: leaving it out leaves the step out
  const byInput = s.when !== null && 'input' in s.when && 'given' in s.when && s.when.given ? s.when.input : null;
  const prev = recipe.steps.slice(0, Math.max(0, at(step))).filter((x) => runs(x.id)).at(-1)?.id ?? null;
  const instead = byInput !== null ? `leave out --input ${byInput}, which turns it on` : `start at it with what it reads already done (--from ${step} --bring …)${prev !== null ? `, or end the run before it (--stop-at ${prev}: no result is made)` : ''}`;
  // the results: each reference and part that names an output of it needs a pass-through
  for (const r of recipe.results) {
    const refs = [...r.refs, ...(r.parts ?? []).map((p) => p.from)];
    const hit = refs.map(names).find((x) => x !== null && !passes(x.output));
    if (hit) return no(`Result ${r.name} comes from it.`, instead);
  }
  // the steps the run runs that read it: a check or a placed picture can be skipped with it; anything else cannot run
  const readers: Array<{ id: string; judges: boolean }> = [];
  for (const t of recipe.steps) {
    if (!runs(t.id)) continue;
    const tb = bodyOf(t, variants);
    if (!tb) continue;
    const type = contractOf(tb.body, contracts);
    const reads = Object.entries(tb.body.needs).some(([port, refs]) => refs.some((ref) => {
      const r = names(ref);
      return r !== null && (isJobPort(type?.inputs.find((p) => p.name === port)) || !passes(r.output));
    })) || (tb.body.kind === 'choose' && tb.body.from?.split('.')[0] === step) || (t.when !== null && 'step' in t.when && t.when.step === step && t.when.outcome === 'pass');
    if (reads) readers.push({ id: t.id, judges: tb.body.kind === 'check' || type?.evidence === true });
  }
  if (!readers.length) return { canSkip: true, why: null, fix: null };
  const first = readers[0].id;
  const words = readers.length === 1 ? `Step ${first} reads it.` : `Steps ${readers.map((x) => x.id).join(', ')} read it.`;
  const before = recipe.steps.slice(0, Math.max(0, at(first))).filter((x) => runs(x.id) || x.id === step).filter((x) => x.id !== step).at(-1)?.id ?? null;
  // a run starts at a step that runs, never at a pick
  const later = recipe.steps.slice(at(step) + 1).find((x) => bodyOf(x, variants)?.body.kind !== 'choose')?.id ?? null;
  const fix = readers.every((x) => x.judges)
    ? `skip ${readers.length === 1 ? 'it' : 'them'} too (${readers.map((x) => `--skip ${x.id}`).join(' ')})`
    : `${before !== null ? `end the run before step ${first} (--stop-at ${before})` : later !== null ? `start after it, with what the run reads from it brought (--from ${later} --bring …)` : 'run it'}${readers.some((x) => x.judges) ? `; a check or picture of it is skipped with --skip <step>` : ''}`;
  return no(words, fix);
}

/**
 * Where a run can start instead of an entry that would lose what steps before it make (`cut`, the steps it would lose):
 * the latest step that runs, has no `when` on another step's variants, and is one of those steps or a step each of them
 * is made from (the first step: no --from); or (`reader`) the step that reads them, with a file brought for each input
 * of it that reads a step, where each such input takes one file.
 */
function entryFix(recipe: Recipe, variants: Readonly<Record<string, string>>, graph: { statics: ReadonlyMap<string, ReadonlySet<string>> }, contracts: ContractSource, cut: readonly string[], reader: string | null): string {
  const index = (sid: string) => recipe.steps.findIndex((x) => x.id === sid);
  const start = recipe.steps.filter((x) => {
    const xb = bodyOf(x, variants);
    return xb !== null && xb.body.kind !== 'choose' && !(x.when !== null && 'runs' in x.when) && cut.every((y) => y === x.id || graph.statics.get(y)?.has(x.id) === true);
  }).at(-1)?.id;
  const first = start === undefined || index(start) === 0 ? 'start at the first step (leave out --from)' : `start at step ${start} (--from ${start}, with --bring for what it reads)`;
  // a step that runs only for another step's variants is no entry (checkEntry): the step it is made for is offered instead
  const named = reader !== null ? recipe.steps.find((x) => x.id === reader) : undefined;
  const madeFor = named !== undefined && named.when !== null && 'runs' in named.when ? named.when.runs : null;
  const rs = madeFor !== null ? recipe.steps.find((x) => x.id === madeFor) : named;
  const rb = rs && !(rs.when !== null && 'runs' in rs.when) ? bodyOf(rs, variants) : null;
  if (!rs || !rb) return first;
  const type = contractOf(rb.body, contracts);
  const ports = Object.entries(rb.body.needs).filter(([, refs]) => stepsOf(refs).length > 0);
  const one = ports.length > 0 && ports.every(([port, refs]) => stepsOf(refs).length === 1 || type?.inputs.find((p) => p.name === port)?.list !== true);
  return one ? `${first}; or start at step ${rs.id} with a file brought for each input of it: --from ${rs.id} ${ports.map(([port]) => `--bring ${port}=<file>`).join(' ')}` : first;
}

/** The steps references name, in their order. */
const stepsOf = (refs: readonly string[]) => refs.flatMap((ref) => {
  const r = parseRef(ref);
  return r?.kind === 'step' ? [r.step] : [];
});

/**
 * Refuse a run started at a step (--from) in which a step it runs would lose what it reads (`recipe-from-lost`): a
 * reference to a step before the entry that the run does not run, whose step is not the recipe's own choice to skip
 * (takes.mts lostInputs, on the run's first state with the service steps' operations). Such a step would never run, or
 * run on less than it declares; the refusal names it and where to start instead.
 */
export function lostDoor(recipe: Recipe, spec: RecipeRunSpec, contracts: ContractSource, operations: OperationLookup): void {
  if (spec.entry === null || spec.entry === undefined) return;
  const model = firstModel(spec, operations);
  const lost = model ? lostInputs(model) : [];
  if (!model || !lost.length) return;
  const variants = spec.variants ?? {};
  const readers = [...new Set(lost.map((l) => l.step))];
  const why = readers.map((r) => `step ${r}: ${model.steps.get(r)?.blockedOn.join('; ') ?? ''}`).join('; ');
  // a lost reference whose port also reads a recipe input: giving that input keeps the start (each such port, one input)
  const inputsOf = (l: { step: string; port: string }) => {
    const s = recipe.steps.find((x) => x.id === l.step);
    const b = s ? bodyOf(s, variants) : null;
    return (own(b?.body.needs ?? {}, l.port) ?? []).flatMap((ref) => {
      const r = parseRef(ref);
      return r?.kind === 'input' ? [r.name] : [];
    });
  };
  const byInput = lost.map(inputsOf);
  const names = byInput.every((n) => n.length > 0) ? [...new Set(byInput.map((n) => n[0]))] : [];
  const keep = names.length ? `; or keep this start and give ${names.map((n) => `--input ${n}=<${recipe.inputs.find((i) => i.name === n)?.type === 'file' ? 'file' : 'value'}>`).join(' ')}` : '';
  throw refuse(`a run that starts at ${spec.entry} would run ${readers.length === 1 ? 'a step' : 'steps'} without what ${readers.length === 1 ? 'it reads' : 'they read'} (${why}), and a step never runs on less than it declares`, 'recipe-from-lost', `${entryFix(recipe, variants, readGraph(recipe, variants), contracts, lost.map((l) => l.from), readers.at(-1) ?? null)}${keep}`);
}
