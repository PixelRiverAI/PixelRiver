// What the executors share: the record a command handed its recorder, as the stepper's finish takes it; an error with
// the outcome it stands for; a plan's inputs and options read by name.
import path from 'node:path';
import { field } from '../../guards.mts';
import { CliError } from '../../output.mts';
import { toPosix } from '../../paths.mts';
import { parsePalette } from '../../sprite.mts';
import { runNow } from '../choices.mts';
import { bodyOf, pinnedRecipe } from '../run-header.mts';
import { hashFile } from '../hash.mts';
import { literalFits, typeWords } from '../check.mts';
import { numberMisfit } from '../input-values.mts';
import { COLOURS_PATTERN, stepType } from '../step-types.mts';
import type { ExecutorResult, PlanInput, StepPlan } from '../executors.mts';
import type { StepReceiptSpec } from '../receipts.mts';

/**
 * A tool step's result from the record its command handed the recorder: its outputs (in the attempt's work folder), the
 * whole option object as the command used it, the provider (with its licence), the cost with its usage, the details and
 * the notes. An input the command found and recorded itself (not one of `planned`, the files the stepper handed it:
 * the capture sprite.place found) is kept in `details.inputsFound`, by its project path (else its base name) and hash.
 */
export function doneResult(spec: StepReceiptSpec | null, notes: readonly string[] = [], root: string | null = null, planned: readonly string[] = []): ExecutorResult {
  if (!spec) throw new CliError('the command finished without handing its step record to the run, so nothing is kept', 1, { error: { code: 'no-record', fix: 'report this as a PixelRiver bug: the command and its step disagree' } });
  const handed = new Set(planned.map((f) => path.resolve(f)));
  const found = root === null ? [] : (spec.inputs ?? []).filter((i) => !handed.has(path.resolve(root, i.file))).map((i) => {
    const abs = path.resolve(root, i.file);
    const rel = path.relative(root, abs);
    const sum = i.hash !== undefined && i.bytes !== undefined ? { hash: i.hash, bytes: i.bytes } : hashFile(abs, abs);
    return { name: i.name, file: rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? toPosix(rel) : path.basename(abs), hash: sum.hash, bytes: sum.bytes };
  });
  return {
    outcome: 'done',
    outputs: spec.outputs.map((o) => ({ name: o.name, file: o.file, ...(o.index !== undefined ? { index: o.index } : {}) })),
    resolved: spec.options,
    provider: spec.provider ?? null,
    cost: spec.cost ?? null,
    details: spec.details || found.length ? { ...(spec.details ?? {}), ...(found.length ? { inputsFound: found } : {}) } : null,
    // a command's notes go both into its record and into what it returns: each is said once
    notes: [...new Set([...(spec.notes ?? []), ...notes])],
  };
}

/** The outcome an error of a step stands for: `failed` (known not to have spent) or `unclear` (it may have), with its code. */
export type ErrorOutcome = { outcome: 'failed' | 'unclear'; code: string };

/**
 * The error a step's executor throws for the stepper: the command's message, the code it stands for, and, for a
 * `failed` outcome, `notSent` (the stepper's mark of an error that spent nothing: never unclear). `waysOn` (lines) are
 * the ways on the failure names, said in place of a re-roll that would send the same request again.
 */
export function outcomeError(err: unknown, { outcome, code }: ErrorOutcome, waysOn: readonly string[] = []): CliError {
  const message = err instanceof Error ? err.message : String(err);
  const fix = field(field(field(err, 'details'), 'error'), 'fix');
  const out = new CliError(message, 1, { error: { code, ...(typeof fix === 'string' ? { fix } : {}) }, ...(waysOn.length ? { waysOn: [...waysOn] } : {}) });
  if (outcome === 'failed') Object.defineProperty(out, 'notSent', { value: true, enumerable: false });
  return out;
}

/** A command's own error code (its details' code), or null. */
export function ownCode(err: unknown): string | null {
  const code = field(field(field(err, 'details'), 'error'), 'code');
  return typeof code === 'string' && code ? code : null;
}

/**
 * A plan's options held to its step type before the work starts, as `recipe check` and a run's inputs are: a number
 * option to its whole-number rule and range, and exactly one of the options the type needs one of (`oneRequired`). Refused in
 * the step's words (`option-value`, `option-conflict`, `option-missing`), marked as sent nothing: a paid step's call never started.
 */
export function checkStepOptions(plan: StepPlan): void {
  const type = stepType(plan.stepType);
  if (!type) return;
  const refused = (message: string, code: string, fix: string) => {
    const err = new CliError(message, 2, { error: { code, fix } });
    Object.defineProperty(err, 'notSent', { value: true, enumerable: false });
    return err;
  };
  for (const opt of type.options) {
    const v = plan.options[opt.name];
    const misfit = numberMisfit(opt, v);
    if (misfit !== null) throw refused(`step ${plan.step}: ${opt.name} ${String(v)} does not fit ${type.id}, whose option ${opt.name} takes ${misfit}`, 'option-value', `set ${opt.name} to ${misfit}: in the step's with, or in a fork (pixelriver recipe fork ${plan.run} --at ${plan.step} --set ${plan.step}.${opt.name}=<value>); running it again cannot change this`);
    // an option its type holds to a pattern, in the option's own type (a colour list is never a path, nor a number)
    if (opt.pattern !== undefined && v !== undefined && v !== null && !literalFits(opt, v)) {
      throw refused(`step ${plan.step}: ${opt.name} ${(JSON.stringify(v) ?? String(v)).slice(0, 60)} does not fit ${type.id}, whose option ${opt.name} takes ${typeWords(opt)}`, 'option-value', `set ${opt.name} to ${typeWords(opt)} in the step's with, or in a fork (pixelriver recipe fork ${plan.run} --at ${plan.step} --set ${plan.step}.${opt.name}=<value>); running it again cannot change this`);
    }
  }
  const one = type.oneRequired ?? [];
  const given = (name: string) => plan.options[name] !== undefined && plan.options[name] !== null;
  const both = one.filter(given);
  if (both.length > 1) throw refused(`step ${plan.step} sets ${both.join(' and ')}, and ${type.id} takes exactly one of ${one.join(', ')}`, 'option-conflict', `keep one of them in the step's with in the recipe: running it again cannot change this`);
  if (one.length && !one.some(given)) throw refused(`step ${plan.step} sets none of ${one.join(', ')}, and ${type.id} needs one of them`, 'option-missing', `set one in the step's with in the recipe (${one.map((o) => `"${o}"`).join(', ')}): running it again cannot change this`);
}

/** The inputs of a port, in index order. */
export const inputsOf = (plan: StepPlan, name: string): PlanInput[] => plan.inputs.filter((i) => i.name === name).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
/** The one input of a port, or null. */
export const inputOf = (plan: StepPlan, name: string): PlanInput | null => inputsOf(plan, name)[0] ?? null;
/** An option's value when it is text (else undefined). */
export function textOption(plan: StepPlan, name: string): string | undefined {
  const v = plan.options[name];
  return typeof v === 'string' ? v : undefined;
}
/** An option's value when it is a number (else undefined). */
export function numberOption(plan: StepPlan, name: string): number | undefined {
  const v = plan.options[name];
  return typeof v === 'number' ? v : undefined;
}
/** An option's value when it is true or false (else undefined). */
export function booleanOption(plan: StepPlan, name: string): boolean | undefined {
  const v = plan.options[name];
  return typeof v === 'boolean' ? v : undefined;
}
/** Paths shown relative to the project when inside it. */
export const relTo = (root: string) => (f: string) => {
  const r = path.relative(root, f);
  return toPosix(r && !r.startsWith('..') && !path.isAbsolute(r) ? r : f);
};

/** The one input a port must have, or a refusal (the plan bound nothing to it). */
export function requiredInput(plan: StepPlan, name: string): string {
  const i = inputOf(plan, name);
  if (!i) throw new CliError(`step ${plan.step} has no ${name} to read`, 1, { error: { code: 'input-missing', fix: `bind its ${name} input in the recipe` } });
  return i.file;
}

/**
 * A way on from a refused step, as data: an option of the step set to a value (`why` says what it does), or a line that
 * sets nothing (pick another take, paint again, bring another file). The step's error details carry the list as `ways`.
 */
export type WayOn = { option: string; value: string; why: string } | { line: string };

/**
 * The ways on as lines a person can take in the run: an option the run's recipe has on a rail of the step is a fork
 * that sets it; one the recipe fixes (on no rail) cannot be set by a fork, so its line says so and that a copy of the
 * recipe can put it on a rail. Read from the run's pinned recipe; outside a recipe run each option is a fork line.
 */
export function wayLines(root: string, plan: StepPlan, ways: readonly WayOn[]): string[] {
  const cur = runNow(root, plan.run);
  const recipe = cur ? pinnedRecipe(cur.header.recipe) : null;
  const step = recipe?.steps.find((s) => s.id === plan.step) ?? null;
  const body = step && cur ? bodyOf(step, cur.header.variants) : null;
  const railed = body ? new Set([...body.body.rail.basic, ...body.body.rail.advanced]) : null;
  return ways.map((w) => {
    if ('line' in w) return w.line;
    if (!railed || railed.has(w.option)) return `${w.why}: pixelriver recipe fork ${plan.run} --at ${plan.step} --set ${plan.step}.${w.option}=${w.value}`;
    return `${w.why} (${w.option} ${w.value}): recipe ${recipe?.id ?? '?'} fixes ${w.option} of step ${plan.step} (it is on no rail), so a fork cannot set it; a copy of the recipe can put it on a rail (pixelriver recipe copy ${recipe?.id ?? '<id>'} --as <new id>)`;
  });
}

/**
 * The `colours` option of a step: an inline list of #rrggbb colours only, never read as a path (a palette file comes
 * through the step's palette input, held to the game); refused (`option-value`) when it is anything else.
 */
export function coloursOf(value: string): { colours: number[]; source: string } {
  if (!new RegExp(COLOURS_PATTERN).test(value)) throw new CliError(`colours ${JSON.stringify(value.slice(0, 60))} is not a list of #rrggbb colours, and a recipe step's colours option is read as nothing else`, 2, { error: { code: 'option-value', fix: 'give the colours inline (#rrggbb joined by commas), or bind a palette file to the step\'s palette input' } });
  return { colours: [...new Set(value.split(/[ ,;]+/).map((p) => parseInt(p.replace('#', ''), 16)))], source: 'inline' };
}

/** A palette file or an inline list, parsed as `--palette` takes it (a usage error when it does not read). */
export function paletteOf(value: string, cwd: string) {
  try {
    return parsePalette(value, cwd);
  } catch (err) {
    throw new CliError(err instanceof Error ? err.message : String(err), 2, { error: { code: 'palette-unreadable', fix: 'give a palette PNG, a .gpl, a .hex or a page of #rrggbb colours' } });
  }
}

/**
 * A step's option refused by the work itself (a value the type's grammar lets through and the command does not take, an
 * option that needs another): marked as sent nothing, as checkStepOptions marks its own refusals.
 */
export function optionRefused(plan: StepPlan, message: string, code: string, fix: string): CliError {
  const err = new CliError(`step ${plan.step}: ${message}`, 2, { error: { code, fix: `${fix}, in the step's with in the recipe or in a fork: running it again cannot change this` } });
  Object.defineProperty(err, 'notSent', { value: true, enumerable: false });
  return err;
}
