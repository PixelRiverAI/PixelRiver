// Forks: a new recipe run started from a step of an earlier run (its parent), which may change the options of that step
// and of the steps downstream of it. Its header names the parent and the step (`parent: { run, step }`) and pins the
// parent's own recipe files (from the parent's header, never from the folder: the recipe may have changed since), with
// the options, the preset and the variants in force after the fork's changes. Then, before anything runs:
//   - the fork step and its descendants (every step its outputs lead to, through references and `when`) run again, and
//     so does every check that did not pass in the parent (a check costs nothing, and a result never loses the check
//     that failed it by being forked); nothing else runs (takes.mts forkSteps; every other step that is not reused is
//     skipped): a fork at a choose picks again among the
//     same candidates; a fork at a paid step whose call is unclear in the parent sends it again only with `--resend`
//     (its earlier call may have been billed); a step the fork's steps or its results need that did not finish in the
//     parent (unclear, failed, running) is refused: settle it there, or fork at it. A pick still waiting there may be
//     made in the fork;
//   - every other step that finished in the parent is reused: `step-reused` names the run that really ran it (through a
//     parent that was itself a fork, the original `from` is copied, never chained) and carries its outputs, each with the
//     run that holds its kept copy and the attempt that made it; a pick comes over as `pick-reused`; a skip stays a skip
//     (an input change that would make a step outside the fork's steps run is refused);
//   - a change is taken only where it cannot reach a reused step: `--set` only for an option on a rail of the fork step
//     or a descendant; a preset or a variant only where it changes those steps alone; an `--input` only when a step the
//     fork runs reads it and no reused step runs on it (through `needs`, `with`, the options in force, `when` or a
//     retry's `set`): a reused step that only wrote it into its prompt is reused as made, and the fork says so. Anything
//     else is refused, naming the step that would have to run again and the step to fork at;
//   - each take a step of the fork reads from a reused step (and a result's take that ships as it is) must be on this
//     machine: the kept copy in the run that holds it, else a file in the game with its hash (take-files.mts: the
//     shipped result on a clone), whichever has the hash recorded. Else the fork is refused before the run is made, naming
//     the step ("not on this machine", or changed). Takes nothing reads may be elsewhere: they are listed, never refused;
//   - each reuse line carries the provider (with its licence) the reused step's takes were made by, so a result shipped
//     from a reused take keeps its record on a clone where the run that made it cannot be read; and the reused step's own
//     record, so the fork's receipt is whole in itself: `records`, one per attempt whose takes it carries (its options as
//     asked and as resolved, who ran it, its cost, details, notes and times), and on a reused pick who picked, how and why
//     (through a parent that was itself a fork, copied from its reuse line);
//   - a recipe input that is a file, and a brought file the entry step reads again, is kept anew from the parent's copy,
//     else from its project path when that file still has the hash recorded.
// The parent may be open or sealed, read from this machine or from its committed copy, or damaged: the chain vouches for a
// line only through the line after it, so a damaged log is read up to, and not including, the line before the first line
// the chain refuses. It is never written to. The run is made whole or not at all (the store builds it under a temporary
// name with its reuse lines, and renames it into place last). A fork passes the door every run passes (spend.mts spendDoor, counting only
// what the fork can run), which the command calls, as it calls the art approval rule's check.
import { lstatSync } from 'node:fs';
import path from 'node:path';
import { isRecord } from '../guards.mts';
import { CliError } from '../output.mts';
import { checkRecipe, chooseSource, givenOfOne, literalFits, numberMisfit, parseRef, placeholders, typeWords } from './check.mts';
import { hashFile } from './hash.mts';
import { loadRecipe, partsOf, personalRecipesDir } from './recipe-file.mts';
import type { Recipe, RecipeFolder, RecipeResult, RecipeStep, StepBody } from './recipe-file.mts';
import { createRecipeRun, listCommittedOnly, listRuns, readRun } from './receipts.mts';
import type { Place, RecipeRunSpec, RunEvent, RunState } from './receipts.mts';
import { RUN_ID_RE } from './run-events.mts';
import { askedSkips, bodyOf, dict, namesTakes, own, pinnedCheck, recipeHash, skipAsker, skipWho, takesValue } from './run-header.mts';
import type { BroughtFile, KeptFile, RecipeRunHeader, TakeOrigin } from './run-header.mts';
import type { SkipBy, VariantWhy } from './run-header.mts';
import { partsCut, resultTake, runsResult, runState } from './run-state.mts';
import { firstModel, startModel } from './spend.mts';
import type { StepType } from './step-types.mts';
import { contractOf, isJobPort, opOptionOf, pinnedOperations } from './contracts.mts';
import type { OperationLookup } from './contracts.mts';
import { optionValueProblem } from '../services/cards.mts';
import { presetUnknown } from '../commands/recipe.mts';
import { expandRecipe, itemsOf, presetOut } from './expand.mts';
import type { Instance } from './expand.mts';
import { isKept, jobOf } from './step-inputs.mts';
import { checkInputs, optionFromText } from './input-values.mts';
import { stepProvider } from './shipping.mts';
import { heldTakeChanged, heldTakeFile, lineageOf } from './take-files.mts';
import { skipNeedsOwner } from './entry.mts';
import { candidatesOf, currentTake, forkBase, forkSteps, lostInputs, madeBy, offByRecipe, pickedTake, readGraph, readsToJudge, runModel, takesOf, throughRef, worksOn, worksOnResult } from './takes.mts';
import type { RunModel, Take } from './takes.mts';

/** What a fork asks for: the parent and the step, and its changes. Values are typed as the command parsed them (a file input `{ file }`). */
export type ForkAsk = {
  parent: string; at: string;
  /** `<step>.<option>` and its value, in the order given. */
  set?: ReadonlyArray<readonly [string, unknown]>;
  /** `<step>.<option>` cleared: the step runs as though the option were never given (the recipe's own value is cleared too). */
  unset?: readonly string[];
  preset?: string | null;
  variants?: ReadonlyArray<readonly [string, string]>;
  inputs?: Readonly<Record<string, unknown>>;
  /** Undefined: the parent's. */
  aspect?: string | null; batch?: string | null; subject?: string | null;
  purpose?: 'trial' | 'production' | null;
  /** Each result's shipped path, over the parent's. */
  out?: Readonly<Record<string, string>>;
  /** Send the fork step's unclear paid call again (its earlier call in the parent may have been billed). */
  resend?: boolean;
  /** Steps the parent was asked to skip (--skip) that the fork runs after all; every other skip of the parent stays a skip. */
  unskip?: readonly string[];
  /** The environment a changed preset's recipe is found in (the person's recipes: personalRecipesDir); this process's when not given. */
  env?: Readonly<Record<string, string | undefined>>;
};
/** An event a fork appends before anything runs: a reused step or a reused pick. */
export type ReuseEvent = { type: 'step-reused' | 'pick-reused'; [field: string]: unknown };
/** A take of a reused step that is not on this machine (nothing the fork runs reads it). */
export type AwayTake = { step: string; run: string; take: string };
/** A fork, planned: the run it makes, the steps it reuses and runs again, its reuse lines, and the takes not here. */
export type ForkPlan = {
  parent: string; at: string; spec: RecipeRunSpec;
  /** Reused (a step-reused or pick-reused line each), and run again (the fork step, its descendants and the checks that did not pass), in recipe order. */
  reused: string[]; rerun: string[];
  events: ReuseEvent[];
  notHere: AwayTake[];
  /** Every step the fork does not run again: reused, skipped, or a pick still waiting (`pending`). */
  outside: string[]; pending: string[];
  /** The parent was read from its committed copy; where its damaged log was cut (the lines kept, and why), or null. */
  committed: boolean; cut: { kept: number; why: string } | null;
  /** The fork step's paid call is sent again (`--resend`): its earlier call in the parent may have been billed. */
  resend: boolean;
  /** The preset, when the fork changed it: the parent's and the fork's. */
  preset: { from: string | null; to: string } | null;
  notes: string[];
  /** The parent's results the fork does not work on: none of the steps they come from or that read them runs again. */
  outsideResults: string[];
  /**
   * The steps the parent was asked to skip that stay skipped in the fork, and those it runs after all (--unskip), in
   * recipe order; who asked for the skips (the parent's: a fork keeps them as they were asked).
   */
  skip: string[]; unskipped: string[]; skipBy: SkipBy;
};

const refuse = (message: string, code: string, fix: string) => new CliError(message, 1, { error: { code, fix } });
const forkCmd = (parent: string, step: string) => `pixelriver recipe fork ${parent} --at ${step}`;

/** JSON with sorted keys: two values with the same content compare equal whatever their key order. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (isRecord(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}

/** A preset's variants and option values as its file's text holds them (a pinned file passes the checker, so it reads). */
function presetParts(text: string | undefined): { variants: Record<string, string>; set: Record<string, unknown> } {
  let v: unknown = null;
  try {
    v = text === undefined ? null : JSON.parse(text);
  } catch {
    v = null;
  }
  const variants = dict<string>(isRecord(v) && isRecord(v.variants) ? Object.entries(v.variants).flatMap(([k, x]) => (typeof x === 'string' ? [[k, x] as const] : [])) : []);
  const set = dict<unknown>(isRecord(v) && isRecord(v.set) ? Object.entries(v.set) : []);
  return { variants, set };
}

/** A preset's summary as its file's text holds it ('' when it has none). */
function presetSummary(text: string): string {
  try {
    const v: unknown = JSON.parse(text);
    return isRecord(v) && typeof v.summary === 'string' ? v.summary : '';
  } catch {
    return '';
  }
}

/** A recipe folder made of pinned files under `prefix` (`written/`, `written/use/<step>/`), as the loader hands one to the checker. */
function pinnedFolder(files: Readonly<Record<string, string>>, prefix: string, id: string): RecipeFolder | null {
  const text = own(files, `${prefix}recipe.json`);
  if (text === undefined) return null;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const mine = Object.entries(files).filter(([k]) => k.startsWith(prefix) && !k.slice(prefix.length).startsWith('use/')).map(([k, v]) => [k.slice(prefix.length), v] as const);
  return {
    id, source: 'game', dir: '', shown: `recipe ${id}`, hasRecipe: true, json, shadows: false, problems: [], overlayProblems: [],
    prompts: new Map(mine.filter(([k]) => k.startsWith('prompts/'))), presets: new Map(), files: dict(mine),
  };
}

/**
 * The steps a group step of a written-out recipe became, by its written id: the expander's own answer for the files as
 * written that the run pinned and the run's lists (the used recipes read from the pin too). Empty for a recipe with no
 * group, or whose pinned files as written do not read.
 */
export function groupsOf(files: Readonly<Record<string, string>>, inputs: Readonly<Record<string, unknown>>, id: string, contracts: Readonly<Record<string, StepType>>): Map<string, Instance[]> {
  const folder = pinnedFolder(files, 'written/', id);
  if (!folder) return new Map();
  // each used recipe by its id, from the pinned copy of the first use step that names it
  const byRecipe = new Map<string, string>();
  const steps = isRecord(folder.json) && Array.isArray(folder.json.steps) ? folder.json.steps : [];
  for (const s of steps) if (isRecord(s) && s.kind === 'use' && typeof s.recipe === 'string' && typeof s.id === 'string' && !byRecipe.has(s.recipe)) byRecipe.set(s.recipe, s.id);
  const find = (rid: string) => {
    const use = byRecipe.get(rid);
    return use !== undefined ? pinnedFolder(files, `written/use/${use}/`, rid) : null;
  };
  // a service step's operation as the run pinned it
  const checked = checkRecipe(folder, { find, operations: pinnedOperations(contracts) });
  return checked.recipe ? expandRecipe(checked.recipe, folder.prompts, checked.used, itemsOf(checked.recipe, inputs)).groups : new Map();
}


/**
 * How a step (its body as the run runs it, its options in force) uses a recipe input: `value` where the input is a value
 * the step runs on (bound in `needs`, an option, `when`, a retry's `set`, a fact its outputs promise), `text` where it is
 * only written into a prompt's text (a placeholder of a prompt file or of an agent step's instructions), else `none`.
 */
export function inputUse(files: Readonly<Record<string, string>>, s: RecipeStep, body: StepBody, options: Readonly<Record<string, unknown>>, name: string): 'value' | 'text' | 'none' {
  const ref = `$input.${name}`;
  const values = [...Object.values(body.with), ...Object.values(options), ...Object.values(body.retry?.set ?? {})];
  const promised = (body.outputs ?? []).some((o) => Object.values(o.promises).some((p) => isRecord(p) && p.input === name));
  if (Object.values(body.needs).flat().includes(ref) || values.includes(ref) || promised || (s.when !== null && 'input' in s.when && s.when.input === name)) return 'value';
  const inText = (file: unknown) => typeof file === 'string' && placeholders(own(files, file) ?? '').includes(name);
  return values.some((v) => isRecord(v) && inText(v.text)) || inText(body.instructions) ? 'text' : 'none';
}

/** Whether a step uses a recipe input at all (inputUse). */
function usesInput(files: Readonly<Record<string, string>>, s: RecipeStep, body: StepBody, options: Readonly<Record<string, unknown>>, name: string): boolean {
  return inputUse(files, s, body, options, name) !== 'none';
}

/** A recipe input's value as the parent's header holds it, in words. */
function inputWords(v: unknown): string {
  if (isKept(v)) return `the file ${v.path ?? v.file ?? v.kept}`;
  return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v).slice(0, 60) : 'its value there';
}

/** A file's hash read by `name`'s extension when it is an ordinary file, else null. */
function hashIfFile(file: string, name: string): string | null {
  try {
    return lstatSync(file).isFile() ? hashFile(file, name).hash : null;
  } catch {
    return null;
  }
}

/** A file the parent kept (an input, a brought file): its copy in the parent's folder, else its project path, whichever still has its hash. */
function keptSource(root: string, dir: string, k: KeptFile): string | null {
  const name = k.path ?? k.file ?? k.kept;
  const copy = path.join(root, ...dir.split('/'), ...k.kept.split('/'));
  if (hashIfFile(copy, name) === k.hash) return copy;
  if (k.path !== null) {
    const there = path.join(root, ...k.path.split('/'));
    if (hashIfFile(there, k.path) === k.hash) return there;
  }
  return null;
}

/** Where a kept file was, as the parent recorded it. */
function placeOf(k: KeptFile): Place {
  return k.path !== null ? { path: k.path } : { path: null, outside: true, file: k.file ?? path.basename(k.kept) };
}

/** The raw output entry a take came from: its attempt's finish in the run read, or the reuse line that carries it. */
function outputEntry(model: RunModel, t: Take): Record<string, unknown> | null {
  const s = model.steps.get(t.step);
  const same = (o: unknown): o is Record<string, unknown> => isRecord(o) && o.name === t.output && (o.index ?? null) === (t.index ?? null);
  if (s?.reused) {
    const outs = s.reused.outputs;
    return (Array.isArray(outs) ? outs : []).find((o) => same(o) && o.take === t.take && o.run === t.run) ?? null;
  }
  const outs = s?.attempts.find((a) => a.attempt === t.attempt)?.finished?.outputs;
  return (Array.isArray(outs) ? outs : []).find((o) => same(o) && o.take === t.take) ?? null;
}

/** A take as a reuse line carries it: its output entry, the run that holds it and the attempt that made it there. */
function carried(model: RunModel, parent: string, t: Take): Record<string, unknown> | null {
  const raw = outputEntry(model, t);
  if (!raw) return null;
  const { step: _s, ...entry } = raw;
  return { ...entry, run: t.run ?? parent, attempt: t.attempt };
}

/** The takes a reused step carries: every take of an output a choose reads (and the other outputs of those attempts), else its latest done attempt's. */
function carriedTakes(model: RunModel, step: string): Take[] {
  const m = model.steps.get(step);
  if (!m) return [];
  const outs = madeBy(m);
  const all = outs.flatMap((o) => takesOf(model, step, o));
  const chosen = outs.some((o) => model.order.some((id) => {
    const src = chooseSource(model.recipe, id, { header: model.header });
    return src !== null && src.step === step && src.output === o;
  }));
  if (chosen) return all;
  const latest = m.attempts.filter((a) => !a.stale && (a.outcome === 'done' || a.outcome === 'pass')).at(-1);
  return latest ? all.filter((t) => t.attempt === latest.attempt) : [];
}

/**
 * One attempt's record as a reuse line carries it: its number, who ran it, its options as asked and as resolved, its
 * outcome, cost, details, notes and times (the attempt's own lines, as its run logged them).
 */
function attemptRecord(started: RunEvent, finished: RunEvent | null): Record<string, unknown> {
  const f = finished;
  return {
    attempt: started.attempt, who: started.who, options: isRecord(started.options) ? started.options : {},
    ...(isRecord(f?.resolved) ? { resolved: f.resolved } : {}),
    // what ran the attempt itself: its provider, null for a step that called none (the line's own provider is the one
    // its takes were made by, walked back)
    provider: isRecord(f?.provider) ? f.provider : null,
    outcome: f?.outcome ?? null, cost: isRecord(f?.cost) ? f.cost : null, details: isRecord(f?.details) ? f.details : null,
    notes: Array.isArray(f?.notes) ? f.notes.filter((n) => typeof n === 'string') : [],
    startedAt: typeof f?.startedAt === 'string' ? f.startedAt : started.at, finishedAt: typeof f?.finishedAt === 'string' ? f.finishedAt : null,
  };
}

/** The parent as a fork reads it: its header, its events up to its last good line, its model. */
function readParent(root: string, id: string): { header: RecipeRunHeader; events: RunEvent[]; model: RunModel; run: RunState; dir: string; committed: boolean; cut: { kept: number; why: string } | null } {
  const fix = 'pixelriver recipe status lists the open runs and pixelriver library the runs of each asset (a run id looks like 20261204t101502123z-a1b2c3)';
  if (!RUN_ID_RE.test(id)) throw refuse(`"${id.slice(0, 60)}" is not a run id`, 'receipt-not-found', fix);
  // as its files are now: what a fork reuses is decided here, and the new run appends nothing to the parent
  const r = readRun(root, id, { fresh: true });
  if (!r) throw refuse(`there is no run ${id} on this machine or in pixelriver/receipts`, 'receipt-not-found', fix);
  if (r.header?.kind !== 'recipe') throw refuse(`run ${id} is ${r.header ? 'one command\'s receipt' : 'a run whose header cannot be read'}, not a recipe run, so it is not forked`, 'not-a-recipe-run', `pixelriver receipt verify ${id} says what it holds`);
  // a damaged log: the chain vouches for a line only through the line after it, so the line before the first line it
  // refuses is not vouched for either: the log is read up to, and not including, that line
  const bad = r.problems.filter((p) => p.line !== undefined && p.code !== 'no-final-newline' && p.code !== 'cut-tail').sort((a, b) => Number(a.line) - Number(b.line))[0];
  const keep = bad?.line !== undefined ? Math.max(0, bad.line - 2) : Infinity;
  const events = r.events.filter((e) => e.n <= keep);
  const model = runModel(r.header, events);
  if (!model) throw refuse(`run ${id}'s pinned recipe does not read, so it is not forked`, 'receipt-damaged', `pixelriver receipt verify ${id} says why`);
  // the run as cut, for walking back to the provider of a reused step
  const steps = r.steps.map((st) => ({ ...st, attempts: st.attempts.filter((a) => (a.started?.n ?? Infinity) <= keep).map((a) => ({ ...a, finished: a.finished && a.finished.n <= keep ? a.finished : null })) }));
  const cut = bad && Number.isFinite(keep) ? { kept: keep, why: `${bad.message}: the chain vouches for a line only through the line after it` } : null;
  return { header: r.header, events, model, run: { ...r, events, steps }, dir: r.dir, committed: r.committed, cut };
}

/**
 * Plan a fork of a recipe run at a step, with its changes: the run spec it makes (pinning the parent's recipe files),
 * the steps it reuses and runs again, the reuse lines, the takes not on this machine. Refuses (a CliError with its code
 * and fix) a change that reaches a reused step, a step to fork at that did not run (or whose steps before it did not
 * finish), and a take the fork reads that is not on this machine. Reads only: nothing is written.
 */
/**
 * The results a fork would not make, by name (the fork is refused for them): those its first state skips every step of,
 * as a new run's are found, but a result a step the fork runs again makes is the fork's, and one a step it reuses made
 * stays its parent's, whatever the first state of a run started at the parent's entry with nothing brought says (a run
 * that went on from a take or a file forks as a whole run does). None for a fork that stops at a step.
 */
export function forkLostResults(plan: ForkPlan): string[] {
  const spec = plan.spec;
  if (spec.stopAt) return [];
  const model = firstModel(spec);
  if (!model) return [];
  // a step the owner skipped hands on what its pass-through names (takes.mts throughRef)
  const made = (refs: readonly string[]) => refs.some((ref) => {
    const p = parseRef(throughRef(model.recipe, plan.skip, ref));
    return p?.kind === 'step' && model.steps.get(p.step)?.state !== 'skipped';
  });
  let lost = model.recipe.results.filter((r) => !made(r.refs));
  // a run started at a step: the one rule the run's state and its seal follow (run-state.mts runsResult)
  if (model.header.entry !== null && model.recipe.results.some((r) => runsResult(model, r))) lost = [];
  const kept = new Set([...plan.rerun, ...plan.reused]);
  // a result the fork makes whose part from another step it neither runs nor reuses: it could never ship
  const cut = model.recipe.results.filter((r) => !lost.includes(r) && partsCut(model, r).some((c) => !kept.has(c.step)));
  return [...lost.filter((r) => !r.refs.some((ref) => {
    const p = parseRef(ref);
    return p?.kind === 'step' && kept.has(p.step);
  })), ...cut].map((r) => r.name);
}

export function planFork(projectRoot: string, ask: ForkAsk): ForkPlan {
  const root = path.resolve(projectRoot);
  const parent = readParent(root, ask.parent);
  const { header, model } = parent;
  const pin = header.recipe;
  const recipe = model.recipe;
  const P = header.id;
  const notes: string[] = [];
  const stepOf = (id: string) => recipe.steps.find((s) => s.id === id);
  const at = stepOf(ask.at);
  if (!at) throw refuse(`recipe ${recipe.id} has no step ${ask.at.slice(0, 40)} to fork at`, 'recipe-fork-at', `its steps: ${recipe.steps.map((s) => s.id).join(', ')}`);
  // the preset: the parent's pinned file, or another of the recipe's read now (the recipe's own files stay the parent's)
  const oldParts = presetParts(header.preset !== null ? own(pin.files, `presets/${header.preset}.json`) : undefined);
  let files: Record<string, string> = dict(Object.entries(pin.files));
  let preset = header.preset;
  let newParts = oldParts;
  // a recipe the parent pinned written out: its group steps by their written ids, from what it pinned
  const groups = groupsOf(pin.files, header.inputs, pin.id, header.contracts);
  const presetChanged = ask.preset !== undefined && ask.preset !== null && ask.preset !== header.preset;
  if (presetChanged && ask.preset) {
    const folder = loadRecipe(pin.id, { root, personal: personalRecipesDir(ask.env) });
    const asWritten = folder?.files ? own(folder.files, `presets/${ask.preset}.json`) : undefined;
    // a presets-only folder of the game that is not read (over the person's own recipe) is named first, with its fix
    if (asWritten === undefined) throw folder ? presetUnknown(folder, ask.preset, [...folder.presets.keys()], `recipe ${pin.id} has no presets`) : refuse(`recipe ${pin.id} has no preset called ${ask.preset.slice(0, 60)}`, 'preset-unknown', `pixelriver recipe show ${pin.id} lists its presets`);
    // a preset of a written-out recipe is written out as its run's was: a group step's keys for each of its steps
    const writtenOut = own(pin.files, 'written/recipe.json') !== undefined;
    const given = presetParts(asWritten);
    const out = presetOut({ name: ask.preset, title: null, summary: presetSummary(asWritten), variants: given.variants, set: given.set, source: 'game', file: '' }, groups);
    const text = writtenOut ? `${JSON.stringify({ name: out.name, summary: out.summary, variants: { ...out.variants }, set: { ...out.set } }, null, 2)}\n` : asWritten;
    files = dict([...Object.entries(pin.files).filter(([n]) => !n.startsWith('presets/') && !n.startsWith('written/presets/')), [`presets/${ask.preset}.json`, text] as const, ...(writtenOut ? [[`written/presets/${ask.preset}.json`, asWritten] as const] : [])]);
    const checked = pinnedCheck({ ...pin, hash: recipeHash(files), files }, pinnedOperations(header.contracts));
    if (!checked.ok) throw refuse(`preset ${ask.preset} does not fit the recipe run ${P} pinned (${checked.problems.slice(0, 2).map((p) => `${p.code}: ${p.message}`).join('; ')})`, 'recipe-preset', `the recipe changed since run ${P}: start a new run (pixelriver recipe run ${pin.id} --preset ${ask.preset})`);
    newParts = presetParts(text);
    preset = ask.preset;
  }
  // the variants: the parent's, a new preset's, then each --variant
  const variants = dict(Object.entries(header.variants));
  if (presetChanged) for (const s of recipe.steps) if (s.variants && own(newParts.variants, s.id) !== undefined) variants[s.id] = String(own(newParts.variants, s.id));
  // a group step's written id names each step it became; those come first, so one naming a single step wins
  const named = (step: string) => (stepOf(step) ? [step] : (groups.get(step)?.map((x) => x.id) ?? []));
  const groupFirst = <T,>(list: ReadonlyArray<readonly [string, T]>, stepOfKey: (k: string) => string) => [...list.filter(([k]) => groups.has(stepOfKey(k))), ...list.filter(([k]) => !groups.has(stepOfKey(k)))];
  for (const [step, v] of groupFirst(ask.variants ?? [], (k) => k)) {
    const ids = named(step);
    // the variants the run pinned are named: the recipe as it is now (what recipe show lists) may have more
    const pinnedIds = ids.length ? (stepOf(ids[0])?.variants ?? []).map((x) => x.id) : [];
    if (!ids.length || !ids.every((id) => stepOf(id)?.variants?.some((x) => x.id === v))) throw refuse(`step ${step.slice(0, 40)} of recipe ${recipe.id} as run ${P} pinned it (revision ${pin.revision}) has no variant ${v.slice(0, 40)}`, 'recipe-variant', pinnedIds.length ? `its variants there: ${pinnedIds.join(', ')}; a variant the recipe has gained since needs a new run (pixelriver recipe run ${recipe.id} --variant ${step.slice(0, 40)}=${v.slice(0, 40)})` : `pixelriver recipe show ${recipe.id} lists each step's variants`);
    for (const id of ids) variants[id] = v;
  }
  // why each runs it: the parent's reason, `preset` where a new preset gave it, `asked` where --variant named it; a
  // variant inherited from a parent made before the why was recorded is `not-recorded`
  const chosen = dict<VariantWhy>(Object.entries(header.chosen ?? {}));
  for (const s of recipe.steps) if (s.variants && own(chosen, s.id) === undefined) chosen[s.id] = 'not-recorded';
  if (presetChanged) for (const s of recipe.steps) if (s.variants && own(newParts.variants, s.id) !== undefined) chosen[s.id] = 'preset';
  for (const [step] of ask.variants ?? []) for (const id of named(step)) chosen[id] = 'asked';
  // a fork at or before the parent's stop-at step keeps that stop (stopAt below), and recipe fork takes no --stop-at: a
  // step after the stop that only such a fork would run is reached by a new run alone, which makes the steps before it
  // again (the paid ones paid again); the fix lines that would name such a fork name that run instead
  const order = (id: string) => recipe.steps.findIndex((s) => s.id === id);
  const stop = header.stopAt;
  const keptStop = (from: string, reach: readonly string[]) => (stop !== null && order(from) <= order(stop) && reach.some((id) => order(id) > order(stop)) ? stop : null);
  const newRunFix = (reach: readonly string[], kept: string) => {
    const first = Math.min(...reach.map(order));
    const again = recipe.steps.filter((s) => order(s.id) < first && model.steps.get(s.id)?.state === 'done');
    const paid = again.filter((s) => model.steps.get(s.id)?.contract?.paid === true).map((s) => s.id);
    // the variants the run was asked for, by the ids recipe run takes (a written-out group step's own id)
    const groupOf = (id: string) => [...groups].find(([, xs]) => xs.some((x) => x.id === id))?.[0] ?? id;
    const asked = [...new Set(recipe.steps.flatMap((s) => {
      const v = own(variants, s.id);
      return s.variants && v !== undefined && own(chosen, s.id) === 'asked' ? [` --variant ${groupOf(s.id)}=${v}`] : [];
    }))];
    const cost = again.length ? `, which runs ${again.map((s) => s.id).join(', ')} again${paid.length ? ` and pays for ${paid.join(', ')} again` : ''}` : '';
    return `no fork of run ${P} runs ${reach.join(', ')}: a fork at ${kept} or before keeps the run's stop at ${kept}, and a fork takes no --stop-at. Start a new run${cost}: pixelriver recipe run ${recipe.id}${preset !== null ? ` --preset ${preset}` : ''}${asked.join('')} …`;
  };
  // what runs again: the fork step, every step its outputs lead to (by the fork's variants), and every check that did not
  // pass in the parent (takes.mts forkSteps: only a step done there is reused, and a check costs nothing)
  const graph = readGraph(recipe, variants);
  const anc = graph.statics;
  const judges = (id: string) => readsToJudge(recipe, { variants, contracts: header.contracts }, id);
  const rerun = forkSteps(recipe, variants, graph, at.id, (id) => model.steps.get(id)?.state === 'done', judges);
  // the asked skips stay skips (and who asked): a step the parent skipped by --skip runs in the fork only with --unskip, and only when
  // the fork runs it (the step forked at, a step after it, a check that counts against a result the fork works on)
  const parentSkip = askedSkips(header);
  const unskipped: string[] = [];
  for (const asked of ask.unskip ?? []) {
    const ids = named(asked);
    if (!ids.length) throw refuse(`recipe ${recipe.id} has no step ${asked.slice(0, 40)} to unskip`, 'recipe-fork-unskip', `the steps run ${P} was asked to skip: ${parentSkip.join(', ') || 'none'}`);
    for (const id of ids) {
      if (!parentSkip.includes(id)) throw refuse(`step ${id} was not skipped by --skip in run ${P}, so there is nothing to unskip`, 'recipe-fork-unskip', parentSkip.length ? `the steps it was asked to skip: ${parentSkip.join(', ')}` : `run ${P} skipped no step by --skip: leave out --unskip`);
      if (!rerun.has(id)) throw refuse(`step ${id} is neither step ${at.id} nor after it, so a fork at ${at.id} does not run it`, 'recipe-fork-unskip', `fork at ${id} (or an earlier step) to run it: ${forkCmd(P, id)} --unskip ${id}`);
      if (!unskipped.includes(id)) unskipped.push(id);
    }
  }
  if (parentSkip.includes(at.id) && !unskipped.includes(at.id)) throw refuse(`step ${at.id} was ${skipWho(skipAsker(header))} in run ${P} (--skip), and a fork keeps the run's skips`, 'recipe-fork-unskip', `add --unskip ${at.id} to run it in the fork: ${forkCmd(P, at.id)} --unskip ${at.id}`);
  const skip = recipe.steps.map((s) => s.id).filter((id) => parentSkip.includes(id) && !unskipped.includes(id));
  // a check is skipped only on the owner's word: a check the agent skipped on its own in the parent (a run from before
  // that rule) is not kept where the fork would run it
  const agentChecks = skipAsker(header).by === 'person' ? [] : skip.filter((id) => rerun.has(id) && skipNeedsOwner(recipe, variants, id));
  if (agentChecks.length) throw refuse(`step ${agentChecks.join(', ')} ${agentChecks.length === 1 ? 'is a check' : 'are checks'} the agent skipped on its own in run ${P}, and a check is skipped only on the owner's word`, 'recipe-skip-check', `run it in the fork: ${forkCmd(P, at.id)} ${agentChecks.map((id) => `--unskip ${id}`).join(' ')}; or, when the owner asks for the skip, a new run relays their words (pixelriver recipe run ${recipe.id} … --skip ${agentChecks[0]} --by person --why "<their words>")`);
  // a kept skip runs nothing in the fork
  for (const id of skip) rerun.delete(id);
  // the fork step must have run (or be able to run) on what the parent finished
  const atModel = model.steps.get(at.id);
  if (atModel?.state === 'skipped' && atModel.skipped === 'entry') throw refuse(`step ${at.id} never ran in run ${P}: that run started at step ${header.entry ?? ''}, with a file brought for it`, 'recipe-fork-at', `fork at ${header.entry ?? 'its entry step'} or a later step, or start a new run (pixelriver recipe run ${recipe.id})`);
  // a fork at a paid step whose call is out or unclear in the parent: sending it again is a resend, with its warning
  const atPaid = atModel?.contract?.paid === true;
  if (atModel?.state === 'calling') throw refuse(`step ${at.id}'s paid call is out in run ${P} now (or its worker stopped during it), so a fork does not send it again`, 'recipe-fork-resend', `pixelriver recipe advance ${P} settles it: a call that never answers is recorded as possibly billed`);
  const resend = atPaid && atModel?.state === 'unclear';
  if (resend && ask.resend !== true) throw refuse(`step ${at.id}'s paid call in run ${P} may have been billed and never answered (it is unclear): a fork at ${at.id} sends it again`, 'recipe-fork-resend', `check the provider's own record of that call first; then add --resend ${at.id} to send it again in the fork (a second charge if the first went through), or settle it in run ${P}: pixelriver recipe advance ${P} --resend ${at.id}`);
  // what the fork's steps and its results read outside them must have finished there (a pick may still wait)
  const settled = (id: string) => {
    const st = model.steps.get(id);
    return st?.state === 'done' || st?.state === 'skipped' || (st?.kind === 'choose' && st.state === 'pick');
  };
  const needs = new Map<string, string>();
  // a result is the fork's by the one rule (takes.mts worksOn); the others stay the parent's
  const made = (id: string) => rerun.has(id) || model.steps.get(id)?.state === 'done';
  // which results the fork works on comes from the step it is at and what descends from it alone (a check run again
  // because it did not pass in the parent adds none)
  const based = forkBase(recipe, variants, graph, at.id, (id) => model.steps.get(id)?.state === 'done');
  const base = (id: string) => based.has(id);
  const forksResult = (step: string) => worksOn([`$step.${step}`], graph, base, judges, made);
  // a result with a part from another step is also the fork's when the fork makes that part again (one reference then)
  const byPart = (r: RecipeResult) => partsOf(r).some((p) => p.suffix !== null) && worksOnResult(r, graph, base, judges, made);
  const outsideResults = recipe.results.filter((r) => !worksOnResult(r, graph, base, judges, made)).map((r) => r.name);
  for (const s of recipe.steps.filter((x) => rerun.has(x.id))) for (const a of anc.get(s.id) ?? []) if (!rerun.has(a) && !needs.has(a)) needs.set(a, `step ${s.id} reads it`);
  for (const r of recipe.results) {
    const first = r.refs.map((ref) => parseRef(throughRef(recipe, skip, ref))).find((x) => x?.kind === 'step' && model.steps.get(x.step)?.state !== 'skipped');
    // only a result the fork works on (a step it comes from, descends from or that reads it runs again) is the fork's
    if (first?.kind === 'step' && (forksResult(first.step) || byPart(r)) && !rerun.has(first.step) && !needs.has(first.step)) needs.set(first.step, `result ${r.name} comes from it`);
    if (first?.kind === 'step' && (forksResult(first.step) || byPart(r))) for (const p of partsOf(r)) if (p.suffix !== null && !rerun.has(p.step) && !needs.has(p.step)) needs.set(p.step, `result ${r.name}'s part ${p.name} comes from it`);
  }
  for (const id of recipe.steps.map((x) => x.id).filter((x) => needs.has(x))) {
    if (settled(id)) continue;
    const st = model.steps.get(id);
    const state = st?.state === 'unclear' ? 'unclear: its paid call may have been billed' : (st?.state ?? 'unreadable');
    throw refuse(`step ${id} has not finished in run ${P} (it is ${state}), and ${needs.get(id) ?? 'the fork needs it'}: a fork runs only step ${at.id} and the steps after it`, 'recipe-fork-at', `settle it in run ${P} first (pixelriver recipe status ${P} says how), or fork at ${id}: ${forkCmd(P, id)}`);
  }
  // a step whose `when` names another step's variants that the fork does not run, or a pick among its takes: the fork
  // runs none of it, reuses none of it and asks no pick of it
  const offInFork = (id: string): boolean => {
    const w = stepOf(id)?.when ?? null;
    if (w !== null && 'runs' in w && !w.as.includes(own(variants, w.runs) ?? '')) return true;
    const src = model.steps.get(id)?.kind === 'choose' ? chooseSource(recipe, id, { header }) : null;
    return src !== null && src.step !== id && offInFork(src.step);
  };
  // reused: every step that finished in the parent, outside the fork step and its descendants
  const reused = recipe.steps.filter((s) => !rerun.has(s.id) && model.steps.get(s.id)?.state === 'done' && !offInFork(s.id)).map((s) => s.id);
  const reusedSet = new Set(reused);
  const outside = recipe.steps.filter((s) => !rerun.has(s.id)).map((s) => s.id);
  const pending = outside.filter((id) => !reusedSet.has(id) && model.steps.get(id)?.kind === 'choose' && model.steps.get(id)?.state === 'pick' && !offInFork(id));
  const reusedWords = (step: string, what: string) => refuse(`${what}, and step ${step} is reused from run ${P} in a fork at ${at.id}: what is reused is never changed`, 'recipe-fork-reused', `fork at ${step} (or an earlier step) to change it: ${forkCmd(P, step)} …`);
  for (const s of recipe.steps) if (own(variants, s.id) !== own(header.variants, s.id) && !rerun.has(s.id)) {
    if (reusedSet.has(s.id)) throw reusedWords(s.id, `the variant of step ${s.id} would change`);
    throw refuse(`the variant of step ${s.id} would change, and step ${s.id} is neither step ${at.id} nor after it`, 'recipe-fork-set', `fork at ${s.id}: ${forkCmd(P, s.id)} …`);
  }
  // a skip outside the fork's steps stays a skip: a variant change that a step's `when` would run it for is refused,
  // naming the last step it is made from (a fork there runs it)
  for (const s of recipe.steps) {
    const w = s.when;
    if (w === null || !('runs' in w) || rerun.has(s.id) || model.steps.get(s.id)?.state !== 'skipped') continue;
    if (!w.as.includes(own(variants, w.runs) ?? '') || w.as.includes(own(header.variants, w.runs) ?? '')) continue;
    const from = recipe.steps.filter((x) => anc.get(s.id)?.has(x.id) === true && model.steps.get(x.id)?.skipped !== 'entry').at(-1)?.id;
    const kept = from !== undefined ? keptStop(from, [s.id]) : null;
    throw refuse(`step ${s.id} runs only when step ${w.runs} runs ${w.as.join(' or ')}: it was skipped in run ${P} and stays skipped in a fork at ${at.id}`, 'recipe-fork-reused', kept !== null ? newRunFix([s.id], kept) : from !== undefined ? `fork at ${from} (or an earlier step) to run it: ${forkCmd(P, from)} --variant ${w.runs}=${own(variants, w.runs) ?? ''}` : `start a new run: pixelriver recipe run ${recipe.id} --variant ${w.runs}=${own(variants, w.runs) ?? ''}`);
  }
  // the options in force: the parent's, a new preset's changes, then each --set (an option on a rail, of its type)
  const options = dict<Record<string, unknown>>([]);
  for (const s of recipe.steps) {
    const b = bodyOf(s, variants);
    if (!b || (b.body.kind !== 'tool' && b.body.kind !== 'check' && b.body.kind !== 'service')) continue;
    const mine = (k: string) => k.startsWith(`${s.id}.`);
    const before = own(header.options, s.id);
    let set: Record<string, unknown>;
    if (own(variants, s.id) !== own(header.variants, s.id)) {
      set = { ...b.body.with };
      for (const [k, v] of Object.entries(newParts.set)) if (mine(k)) set[k.slice(s.id.length + 1)] = v;
    } else {
      // a run made with no options for a step ran it with the recipe's own (planStep: `with`, then the options in force)
      if (before === undefined && !presetChanged) continue;
      set = { ...(before ?? b.body.with) };
      if (presetChanged) {
        for (const k of Object.keys(oldParts.set).filter(mine)) {
          if (Object.hasOwn(newParts.set, k)) continue;
          const name = k.slice(s.id.length + 1);
          if (Object.hasOwn(b.body.with, name)) set[name] = b.body.with[name];
          else delete set[name];
        }
        for (const [k, v] of Object.entries(newParts.set)) if (mine(k)) set[k.slice(s.id.length + 1)] = v;
      }
    }
    options[s.id] = set;
  }
  const sets = groupFirst(ask.set ?? [], (k) => k.slice(0, Math.max(0, k.indexOf('.')))).flatMap(([key, value]) => {
    const dot = key.indexOf('.');
    const ids = dot > 0 ? named(key.slice(0, dot)) : [];
    return ids.length > 0 && !stepOf(key.slice(0, dot)) ? ids.map((id) => [`${id}${key.slice(dot)}`, value] as const) : [[key, value] as const];
  });
  // the takes asked per take-making step: the parent's (where the step still makes takes in the fork's variants), then --set
  const takes = dict<number>(Object.entries(header.takes ?? {}).filter(([id, n]) => {
    const st = stepOf(id);
    const tb = st ? bodyOf(st, variants) : null;
    return tb !== null && tb.body.takes !== null && n < tb.body.takes;
  }));
  for (const [key, value] of sets) {
    const dot = key.indexOf('.');
    const step = dot > 0 ? key.slice(0, dot) : key;
    const name = key.slice(dot + 1);
    const s = stepOf(step);
    const b = s ? bodyOf(s, variants) : null;
    // a service step's options are its pinned operation's
    const type = b ? contractOf(b.body, b.body.kind === 'service' ? { header } : {}) : null;
    const opt = type?.options.find((o) => o.name === name);
    // how many takes a take-making step makes: from 1 to the recipe's own, on a step the fork runs
    if (dot > 0 && b && namesTakes(b.body, name, type?.count)) {
      const n = takesValue(b.body, value);
      if (typeof n === 'string') throw refuse(`--set ${key.slice(0, 60)}: ${JSON.stringify(value)?.slice(0, 60) ?? ''} is not ${n}`, 'recipe-option', `give ${n}`);
      if (!rerun.has(step)) {
        if (reusedSet.has(step)) throw reusedWords(step, `--set ${key} changes step ${step}`);
        throw refuse(`--set ${key} changes step ${step}, which is neither step ${at.id} nor after it`, 'recipe-fork-set', `a fork changes only the step it is forked at and the steps after it: fork at ${step} (${forkCmd(P, step)} …)`);
      }
      if (b.body.takes !== null && n < b.body.takes) takes[step] = n;
      else delete takes[step];
      continue;
    }
    if (dot < 1 || !b || !opt) throw refuse(`--set ${key.slice(0, 60)} names no option of a step of recipe ${recipe.id}`, 'recipe-option', `--set <step>.<option>=<value>; pixelriver recipe show ${recipe.id} lists each step's options`);
    if (![...b.body.rail.basic, ...b.body.rail.advanced].includes(name)) throw refuse(`option ${name} of step ${step} is fixed by recipe ${recipe.id} (on no rail), so a fork does not change it`, 'recipe-option', `pixelriver recipe show ${recipe.id} lists what you can change`);
    // an empty value would be a value: clearing an option is --unset
    if (value === '') throw refuse(`--set ${key} gives no value`, 'recipe-option', `to clear the option ${name} the step has, --unset ${key}; else give its value: --set ${key}=<value>`);
    const typed = typeof value === 'string' ? optionFromText(opt, value) : value;
    const op = opOptionOf(opt);
    const rule = literalFits(opt, typed) ? (numberMisfit(opt, typed) ?? (op ? optionValueProblem(op, typed) : null)) : typeWords(opt);
    if (rule !== null) throw refuse(`--set ${key}: ${JSON.stringify(typed)?.slice(0, 60) ?? ''} is not ${rule}`, 'recipe-option', `give ${rule}`);
    if (!rerun.has(step)) {
      if (reusedSet.has(step)) throw reusedWords(step, `--set ${key} changes step ${step}`);
      throw refuse(`--set ${key} changes step ${step}, which is neither step ${at.id} nor after it`, 'recipe-fork-set', `a fork changes only the step it is forked at and the steps after it: fork at ${step} (${forkCmd(P, step)} …)`);
    }
    options[step] = { ...(own(options, step) ?? b.body.with), [name]: typed };
    // an option this one takes the place of (the step's command takes one or the other) goes, where the fork inherits it
    // and does not set it itself: said in the fork's notes
    for (const gone of type?.replaces?.[name] ?? []) {
      const inForce = own({ ...b.body.with, ...options[step] }, gone);
      if (inForce === undefined || inForce === null || sets.some(([k]) => k === `${step}.${gone}`)) continue;
      options[step] = { ...options[step], [gone]: null };
      notes.push(`--set ${key} takes the place of option ${gone} of step ${step} (${JSON.stringify(inForce)?.slice(0, 40) ?? ''} in run ${P}), so the fork leaves ${gone} out`);
    }
    // a step type that takes exactly one of a set of options: the --set gives one beside the one the step gives already
    const given = givenOfOne(type, options[step], (n) => Object.hasOwn(ask.inputs ?? {}, n) || own(header.inputs, n) !== undefined);
    if (type && given.length > 1) throw refuse(`--set ${key} gives step ${step} ${given.join(' and ')}, and ${type.id} takes exactly one of ${(type.oneRequired ?? []).join(', ')}`, 'option-conflict', `set the one the step gives instead (${given.map((g) => `--set ${step}.${g}=<value>`).join(' or ')})`);
  }
  // each --unset: an option on a rail of a step the fork runs, cleared (the step runs as though it were never given, the
  // recipe's own value cleared too); a group step's written id clears it on each step it became
  const unsets = (ask.unset ?? []).flatMap((key) => {
    const dot = key.indexOf('.');
    const ids = dot > 0 ? named(key.slice(0, dot)) : [];
    return ids.length > 0 && !stepOf(key.slice(0, dot)) ? ids.map((id) => `${id}${key.slice(dot)}`) : [key];
  });
  for (const key of unsets) {
    const dot = key.indexOf('.');
    const step = dot > 0 ? key.slice(0, dot) : key;
    const name = key.slice(dot + 1);
    const s = stepOf(step);
    const b = s ? bodyOf(s, variants) : null;
    const type = b ? contractOf(b.body, b.body.kind === 'service' ? { header } : {}) : null;
    if (dot < 1 || !b || !type?.options.some((o) => o.name === name)) throw refuse(`--unset ${key.slice(0, 60)} names no option of a step of recipe ${recipe.id}`, 'recipe-option', `--unset <step>.<option>; pixelriver recipe show ${recipe.id} lists each step's options`);
    if (![...b.body.rail.basic, ...b.body.rail.advanced].includes(name)) throw refuse(`option ${name} of step ${step} is fixed by recipe ${recipe.id} (on no rail), so a fork does not clear it`, 'recipe-option', `pixelriver recipe show ${recipe.id} lists what you can change`);
    if (sets.some(([k]) => k === key)) throw refuse(`--unset ${key} clears the option --set ${key} gives`, 'recipe-option', `give one of them: --set ${key}=<value> or --unset ${key}`);
    if (!rerun.has(step)) {
      if (reusedSet.has(step)) throw reusedWords(step, `--unset ${key} changes step ${step}`);
      throw refuse(`--unset ${key} changes step ${step}, which is neither step ${at.id} nor after it`, 'recipe-fork-set', `a fork changes only the step it is forked at and the steps after it: fork at ${step} (${forkCmd(P, step)} …)`);
    }
    const before = own({ ...b.body.with, ...(own(options, step) ?? {}) }, name);
    if (before === undefined || before === null) throw refuse(`--unset ${key}: step ${step} has no option ${name} in run ${P}, so there is nothing to clear`, 'recipe-option', 'leave out --unset');
    options[step] = { ...(own(options, step) ?? b.body.with), [name]: null };
    notes.push(`--unset ${key}: step ${step} runs without option ${name} (${JSON.stringify(before)?.slice(0, 40) ?? ''} in run ${P})`);
    // the exactly-one rule still holds: clearing the one the step gives leaves it none
    if (type.oneRequired?.length && !givenOfOne(type, { ...b.body.with, ...options[step] }, (n) => Object.hasOwn(ask.inputs ?? {}, n) || own(header.inputs, n) !== undefined).length) throw refuse(`--unset ${key} leaves step ${step} none of ${type.oneRequired.join(', ')}, and ${type.id} needs one of them`, 'option-missing', `set another: ${type.oneRequired.filter((o) => o !== name).map((o) => `--set ${step}.${o}=<value>`).join(' or ')}`);
  }
  // a reused step's options as it runs them (the recipe's `with`, then the options in force) are the parent's
  for (const id of reused) {
    const st = stepOf(id);
    const b = st ? bodyOf(st, variants) : null;
    const base = b ? b.body.with : {};
    if (canonical({ ...base, ...(own(options, id) ?? {}) }) !== canonical({ ...base, ...(own(header.options, id) ?? {}) })) throw reusedWords(id, `preset ${preset ?? ''} changes the options of step ${id}`);
  }
  // the inputs: the parent's (a file kept anew), then each --input no reused step uses
  // what runs in the fork: its steps, and a pick still waiting outside them
  const runsHere = recipe.steps.filter((s) => rerun.has(s.id) || pending.includes(s.id));
  const usersOf = (name: string, steps: readonly RecipeStep[], opts: Readonly<Record<string, Readonly<Record<string, unknown>>>>, vars: Readonly<Record<string, string>>) => steps.filter((s) => {
    const b = bodyOf(s, vars);
    return b !== null && usesInput(files, s, b.body, own(opts, s.id) ?? {}, name);
  }).map((s) => s.id);
  const inputs: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(ask.inputs ?? {})) {
    const declared = recipe.inputs.find((i) => i.name === name);
    if (!declared) throw refuse(`recipe ${recipe.id} has no input ${name.slice(0, 40)}`, 'recipe-input', `its inputs: ${recipe.inputs.map((i) => i.name).join(', ') || 'none'}`);
    // a list decided which steps the parent's recipe was written out into, and a fork keeps that recipe as pinned
    if (declared.type === 'list') {
      if (canonical(value) === canonical(own(header.inputs, name))) continue;
      throw refuse(`input ${name} is a list, and a fork keeps the steps run ${P} was made of: it cannot change a list`, 'recipe-fork-input', `start a new run with the new list: pixelriver recipe run ${recipe.id} --input "${name}=<items, joined by commas>"`);
    }
    // a reused step that runs on the input refuses the change; one that only wrote it into its prompt is reused as it was
    // made, and the fork says so: only the steps it runs use the new value
    const reusedSteps = recipe.steps.filter((s) => reusedSet.has(s.id));
    const useOf = (s: RecipeStep) => {
      const b = bodyOf(s, header.variants);
      return b === null ? 'none' : inputUse(files, s, b.body, own(header.options, s.id) ?? {}, name);
    };
    const users = reusedSteps.filter((s) => useOf(s) === 'value').map((s) => s.id);
    if (users.length) throw reusedWords(users[0], `input ${name} is used by step ${users.join(', ')}`);
    const written = reusedSteps.filter((s) => useOf(s) === 'text').map((s) => s.id);
    // a skip outside the fork's steps stays a skip: an input whose change would make one of them run (its `when` reads it,
    // a required port it lacked reads it, or a skip the parent carried from its own parent) is not changed. A step skipped
    // whatever the inputs say (before the run's entry, after its stop-at step) reads nothing, and refuses nothing
    const decides = (s: RecipeStep) => {
      const why = model.steps.get(s.id)?.skipped;
      const b = bodyOf(s, header.variants);
      if (why === 'when') return s.when !== null && 'input' in s.when && s.when.input === name;
      if (why === 'input') return b !== null && Object.values(b.body.needs).flat().includes(`$input.${name}`);
      return why === 'fork' && b !== null && usesInput(files, s, b.body, own(header.options, s.id) ?? {}, name);
    };
    const skipped = recipe.steps.filter((s) => !rerun.has(s.id) && model.steps.get(s.id)?.state === 'skipped' && decides(s)).map((s) => s.id);
    if (skipped.length) throw refuse(`input ${name} is read by step ${skipped.join(', ')}, which was skipped in run ${P} and stays skipped in a fork at ${at.id}`, 'recipe-fork-reused', `fork at ${skipped[0]} (or an earlier step) to run it: ${forkCmd(P, skipped[0])} …`);
    // a change no step the fork runs reads would change nothing it makes: refused, naming where to fork
    const readers = usersOf(name, recipe.steps.filter((s) => rerun.has(s.id)), options, variants);
    if (!readers.length) {
      // a step to fork at is one a fork can be at: never one the parent skipped below its entry (it never ran there)
      const forkable = (id: string) => model.steps.get(id)?.skipped !== 'entry';
      const where = written.find(forkable) ?? usersOf(name, recipe.steps, header.options, header.variants).find(forkable) ?? null;
      throw refuse(`input ${name} is read by no step a fork at ${at.id} runs (${[...rerun].join(', ')})${written.length ? `: only step ${written.join(', ')}, which the fork reuses as made, used it` : ''}, so changing it would change nothing the fork makes`, 'recipe-fork-input', where !== null ? `fork at ${where} to make it again with the new ${name}: ${forkCmd(P, where)} --input ${name}=<value>` : `no step of recipe ${recipe.id} reads ${name} in this run: start a new run (pixelriver recipe run ${recipe.id} --input ${name}=<value>)`);
    }
    if (written.length) notes.push(`step ${written.join(', ')} ${written.length === 1 ? 'was' : 'were'} made in run ${P} from a prompt that says ${name} ${inputWords(own(header.inputs, name))}, and ${written.length === 1 ? 'it is' : 'they are'} reused as made: only step ${readers.join(', ')}, which the fork runs, ${readers.length === 1 ? 'uses' : 'use'} the new ${name}`);
    inputs[name] = value;
  }
  for (const [name, v] of Object.entries(header.inputs)) {
    if (Object.hasOwn(inputs, name)) continue;
    if (!isKept(v)) {
      inputs[name] = structuredClone(v);
      continue;
    }
    const file = keptSource(root, parent.dir, v);
    const users = usersOf(name, runsHere, options, variants);
    if (file !== null) inputs[name] = { file, place: placeOf(v) };
    else if (users.length) throw refuse(`input ${name} (${v.path ?? v.file ?? v.kept}), which step ${users[0]} reads in the fork, is not on this machine with the hash run ${P} recorded`, 'recipe-fork-not-here', `give it again: --input ${name}=<file>, or fork where it is (the machine that made run ${P})`);
    else notes.push(`input ${name} is not on this machine and no step of the fork reads it: the fork's header leaves it out`);
  }
  // the entry and its brought files (kept anew only when the entry runs again), the stop-at step, the paths
  checkInputs(recipe, variants, options, inputs, rerun, { header }, files);
  const brought: Record<string, { file: string; from?: TakeOrigin; place?: Place }> = {};
  if (header.entry !== null && rerun.has(header.entry)) {
    for (const [port, b] of Object.entries(header.brought) as Array<[string, BroughtFile]>) {
      const file = keptSource(root, parent.dir, b);
      if (file === null) throw refuse(`the file brought for step ${header.entry}'s input ${port} in run ${P} is not on this machine`, 'recipe-fork-not-here', `fork at a step after ${header.entry}, or start a new run that brings the file (pixelriver recipe run ${recipe.id} --from ${header.entry} --bring ${port}=<file>)`);
      brought[port] = { file, place: placeOf(b), ...(b.from ? { from: b.from } : {}) };
    }
  }
  const stopAt = header.stopAt !== null && order(at.id) <= order(header.stopAt) ? header.stopAt : null;
  // the reuse lines, in recipe order
  const events: ReuseEvent[] = [];
  for (const id of reused) {
    const m = model.steps.get(id);
    if (!m) continue;
    if (m.kind === 'choose') {
      if (m.pickReused) {
        const r = m.pickReused;
        events.push({ type: 'pick-reused', step: id, take: r.take, from: r.from, ...(typeof r.by === 'string' ? { by: r.by } : {}), ...(typeof r.via === 'string' ? { via: r.via } : {}), ...(typeof r.why === 'string' ? { why: r.why } : {}) });
        continue;
      }
      const t = pickedTake(model, id);
      const take = t ? carried(model, P, t) : null;
      if (!t || !take) throw refuse(`the pick of step ${id} in run ${P} cannot be read whole, so it is not reused`, 'receipt-damaged', `fork at ${id} to pick again: ${forkCmd(P, id)}`);
      const pick = m.picks.at(-1);
      const who = pick ? { ...(typeof pick.by === 'string' ? { by: pick.by } : {}), ...(typeof pick.via === 'string' ? { via: pick.via } : {}), ...(typeof pick.why === 'string' ? { why: pick.why } : {}) } : {};
      events.push({ type: 'pick-reused', step: id, take: { ...take, step: t.step, attempt: t.attempt }, from: { run: P, step: id }, ...who });
      continue;
    }
    if (m.reused) {
      const from = isRecord(m.reused.from) ? m.reused.from : {};
      const provider = isRecord(m.reused.provider) ? m.reused.provider : typeof from.attempt === 'number' ? stepProvider(root, parent.run, id, from.attempt) : null;
      events.push({ type: 'step-reused', step: id, from: m.reused.from, outputs: m.reused.outputs, ...(provider ? { provider } : {}), ...(Array.isArray(m.reused.records) ? { records: m.reused.records } : {}) });
      continue;
    }
    const latest = m.attempts.filter((a) => !a.stale && (a.outcome === 'done' || a.outcome === 'pass')).at(-1);
    const takes = carriedTakes(model, id);
    const outputs = takes.map((t) => carried(model, P, t));
    if (!latest || outputs.some((o) => o === null)) throw refuse(`step ${id}'s takes in run ${P} cannot be read whole, so it is not reused`, 'receipt-damaged', `fork at ${id} to make it again: ${forkCmd(P, id)}`);
    const provider = stepProvider(root, parent.run, id, latest.attempt);
    // the step's own record, one per attempt whose takes the line carries (the latest done one when it carries none)
    const numbers = new Set([...takes.map((t) => t.attempt), latest.attempt]);
    const records = m.attempts.filter((a) => numbers.has(a.attempt) && a.finished).map((a) => attemptRecord(a.started, a.finished));
    events.push({ type: 'step-reused', step: id, from: { run: P, step: id, attempt: latest.attempt }, outputs, ...(provider ? { provider } : {}), records });
  }
  // each take a step of the fork reads from a reused step, and a result's take that ships as it is, must be here
  const lineage = [P, ...lineageOf(root, header)];
  const here = (t: Take) => heldTakeFile(root, { run: t.run ?? P, take: t.take, hash: t.hash, path: t.path }, lineage) !== null;
  const takeWords = (t: Take) => `${t.output}${t.index !== undefined ? ` ${t.index}` : ''} of attempt ${t.attempt} of step ${t.step}, kept in run ${t.run ?? P}`;
  const needed: Array<{ by: string; take: Take }> = [];
  for (const s of runsHere) {
    const b = bodyOf(s, variants);
    if (!b) continue;
    if (b.body.kind === 'choose') {
      const src = chooseSource(recipe, s.id, { header });
      if (src && reusedSet.has(src.step)) for (const t of candidatesOf(model, s.id)) needed.push({ by: s.id, take: t });
      continue;
    }
    for (const ref of Object.values(b.body.needs).flat()) {
      const r = parseRef(ref);
      if (r?.kind !== 'step' || !reusedSet.has(r.step)) continue;
      const target = model.steps.get(r.step);
      const output = r.output ?? (target?.kind === 'choose' ? null : (target ? (madeBy(target)[0] ?? null) : null));
      const t = currentTake(model, r.step, output);
      if (t) needed.push({ by: s.id, take: t });
    }
  }
  for (const r of recipe.results) {
    const { step, take } = resultTake(model, r.refs);
    const mine = step !== null && (forksResult(step) || byPart(r));
    if (step !== null && take && reusedSet.has(step) && mine) needed.push({ by: `result ${r.name}`, take });
    // a part from another step that the fork reuses ships as it is too
    for (const p of mine ? partsOf(r) : []) {
      const t = p.suffix !== null && reusedSet.has(p.step) ? currentTake(model, p.step, p.output) : null;
      if (t) needed.push({ by: `result ${r.name}`, take: t });
    }
  }
  // a job a step of the fork sends (a service step's job input) must still be kept at the provider
  const nowMs = Date.now();
  for (const s of runsHere) {
    const b = bodyOf(s, variants);
    const c = b?.body.kind === 'service' ? contractOf(b.body, { header }) : null;
    for (const port of c?.inputs.filter(isJobPort) ?? []) {
      for (const ref of b && Object.hasOwn(b.body.needs, port.name) ? b.body.needs[port.name] : []) {
        const r = parseRef(ref);
        const j = r?.kind === 'step' && reusedSet.has(r.step) ? jobOf(model, ref) : null;
        if (j?.keptUntil && Date.parse(j.keptUntil) <= nowMs) throw refuse(`step ${s.id} sends the job step ${j.step} made in run ${P} (${j.job}), and the provider kept it only until ${j.keptUntil}`, 'recipe-fork-job-gone', `fork at ${j.step} to make the job again: ${forkCmd(P, j.step)}`);
      }
    }
  }
  for (const n of needed) {
    if (here(n.take)) continue;
    const who = n.by.startsWith('result ') ? `${n.by} ships ${takeWords(n.take)}` : `step ${n.by} reads ${takeWords(n.take)}`;
    const changed = heldTakeChanged(root, { run: n.take.run ?? P, take: n.take.take, hash: n.take.hash, path: n.take.path });
    throw refuse(`${who}, which ${changed ? 'was changed on disk since it was recorded' : 'is not on this machine'}, and no file in the game has its hash`, 'recipe-fork-not-here', `fork at step ${n.take.step} (or an earlier one) to make it again: ${forkCmd(P, n.take.step)} …`);
  }
  // the takes nothing the fork runs reads, and that are elsewhere: listed, never refused
  const notHere: AwayTake[] = [];
  for (const ev of events) {
    const outs = ev.type === 'step-reused' && Array.isArray(ev.outputs) ? ev.outputs : [];
    for (const o of outs) {
      if (!isRecord(o) || typeof o.run !== 'string' || typeof o.take !== 'string' || typeof o.hash !== 'string') continue;
      if (heldTakeFile(root, { run: o.run, take: o.take, hash: o.hash, path: typeof o.path === 'string' ? o.path : null }, lineage) === null) notHere.push({ step: String(ev.step), run: o.run, take: o.take });
    }
  }
  // each result's path in force in the parent (its header's, or one given later: an `out` line, an approval's), then --out
  const inForce = runState(header, parent.events).results.flatMap((r) => (r.out !== null ? [[r.name, r.out] as const] : []));
  const out = dict<string>([...Object.entries(header.out), ...inForce, ...Object.entries(ask.out ?? {})]);
  const spec: RecipeRunSpec = {
    recipe: { id: pin.id, revision: pin.revision, source: pin.source, files },
    inputs, preset, options, variants, chosen,
    aspect: ask.aspect !== undefined ? ask.aspect : header.aspect,
    batch: ask.batch !== undefined ? ask.batch : header.batch,
    subject: ask.subject !== undefined ? ask.subject : header.subject,
    purpose: ask.purpose ?? null,
    entry: header.entry, brought, stopAt, out,
    ...(skip.length ? { skip, skipBy: skipAsker(header) } : {}),
    ...(Object.keys(takes).length ? { takes } : {}),
    parent: { run: P, step: at.id },
  };
  // a step the fork runs never runs on less than it declares: a reference it reads to a step the fork does not run and
  // the parent never made (it stopped before it, started after it) is lost there (takes.mts lostInputs), so the fork is
  // refused, naming the latest step a fork runs every such step from
  const start = startModel(spec, { reuse: events, operations: pinnedOperations(header.contracts) });
  const lost = start ? lostInputs(start) : [];
  if (lost.length) {
    const readers = [...new Set(lost.map((l) => l.step))];
    const cut = new Set([...lost.map((l) => l.from), ...readers.flatMap((r) => [...(anc.get(r) ?? [])]).filter((y) => model.steps.get(y)?.state === 'skipped' && !offByRecipe(model, y))]);
    const from = recipe.steps.filter((x) => [...cut].every((y) => y === x.id || anc.get(y)?.has(x.id) === true) && model.steps.get(x.id)?.skipped !== 'entry').at(-1)?.id;
    const why = readers.map((r) => `step ${r}: ${start?.steps.get(r)?.blockedOn.join('; ') ?? ''}`).join('; ');
    const kept = from !== undefined ? keptStop(from, readers) : null;
    throw refuse(`a fork of run ${P} at ${at.id} would run ${readers.length === 1 ? 'a step' : 'steps'} without what ${readers.length === 1 ? 'it reads' : 'they read'} (${why}), and a step never runs on less than it declares`, 'recipe-fork-at', kept !== null ? newRunFix(readers, kept) : from !== undefined ? `fork at ${from} (or an earlier step), which runs ${[...cut].join(', ')} too: ${forkCmd(P, from)} …` : `start a new run: pixelriver recipe run ${recipe.id}`);
  }
  return {
    parent: P, at: at.id, spec, reused, rerun: recipe.steps.filter((s) => rerun.has(s.id)).map((s) => s.id), events, notHere, outside, pending,
    committed: parent.committed, cut: parent.cut, resend, preset: presetChanged && preset !== null ? { from: header.preset, to: preset } : null, notes, outsideResults,
    skip, unskipped, skipBy: skipAsker(header),
  };
}

/**
 * Make the run a fork plan describes, whole or not at all: the store builds it under a temporary name with its header and
 * its reuse lines, and renames it into place last (createRecipeRun with `reuse`), so no process ever sees a fork without
 * the steps it reuses. `operations`: the cards the command reads (its own environment's home), as `recipe run` passes
 * them. Returns the new run's id.
 */
export function makeFork(projectRoot: string, plan: ForkPlan, operations?: OperationLookup): string {
  return createRecipeRun(path.resolve(projectRoot), plan.spec, { reuse: plan.events, ...(operations ? { operations } : {}) }).id;
}

/** The forks of a run on this machine and in the committed receipts: each fork's id and the step it was forked at, oldest first. */
export function forksOf(projectRoot: string, run: string): Array<{ run: string; step: string }> {
  const root = path.resolve(projectRoot);
  let ids: string[] = [];
  try {
    ids = [...listRuns(root), ...listCommittedOnly(root)];
  } catch {
    ids = listCommittedOnly(root);
  }
  return ids.sort().flatMap((id) => {
    if (id <= run) return [];
    const h = readRun(root, id)?.header;
    return h?.kind === 'recipe' && h.parent?.run === run ? [{ run: id, step: h.parent.step }] : [];
  });
}
