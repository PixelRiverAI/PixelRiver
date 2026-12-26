// Values a person types for a recipe's inputs (`--input <name>=<value>`) and its options (`--set <step>.<option>=<value>`),
// read by the type each one declares, and the checks a run's inputs pass before the run exists: a required text input
// is not empty, a number lies in the range its input declares, an input a step's option reads fits that option as the
// step type bounds it (a size, a pattern, a choice), and a list of sizes holds only whole multiples of the size input it names. A value that does not fit is the
// person's mistake: a plain refusal (`recipe-input`, `recipe-option`) that says what is accepted. A list is typed as
// items joined by commas, no spaces (`--input "sizes=32x32,64x64"`, quoted: PowerShell reads a bare comma as a list).
import path from 'node:path';
import { CliError } from '../output.mts';
import { givenOfOne, literalFits, numberMisfit, typeWords } from './check.mts';
import type { CheckedRecipe } from './check.mts';
import { itemsOf, needsExpansion, presetOut, runFiles } from './expand.mts';
import type { Expansion } from './expand.mts';
import { fillPromptText, inputValue, maxItems, MAX_WORD, parseRef, placeholders } from './recipe-file.mts';
import { standingProblem } from '../model-states.mts';
import { parseHeads, STYLE_VALUES, styleHeads } from '../model.mts';
import { isRecord } from '../guards.mts';
import type { Preset, Recipe, RecipeFolder, RecipeInput } from './recipe-file.mts';
import { bodyOf, listItemFits, own, pinnedCheck, pinnedSource, recipeHash } from './run-header.mts';
import { SPRITE_SIDE_MAX, SPRITE_SIZE } from './step-types.mts';
import { cardOperations, contractOf, opOptionOf } from './contracts.mts';
import type { ContractSource, OperationLookup } from './contracts.mts';
import { optionValueProblem } from '../services/cards.mts';
import { nearestProjectRoot } from '../project-root.mts';
import type { StepOption } from './step-types.mts';

const refuse = (message: string, code: string, fix: string) => new CliError(message, 1, { error: { code, fix } });
const SIZE_RE = /^[1-9][0-9]*x[1-9][0-9]*$/;
/** A value on one line, short, for a refusal. */
const shown = (v: unknown) => {
  const t = (typeof v === 'string' ? v : JSON.stringify(v) ?? String(v)).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ');
  return t.length > 60 ? `${t.slice(0, 59)}…` : t;
};

/** The prompt file an option's value names (`{ "text": "prompts/x.md" }`), or null. */
const promptFileOf = (v: unknown): string | null => (isRecord(v) && typeof v.text === 'string' && Object.keys(v).length === 1 ? v.text : null);

/**
 * A prompt file's text as a run made with these inputs fills it (stepper.mts fillPrompt: a file input fills nothing, a
 * line of an optional input not given and with no default is left out); undefined when the recipe's files hold no such file.
 */
function promptNow(recipe: Recipe, prompts: Readonly<Record<string, string>>, file: string, inputs: Readonly<Record<string, unknown>>): string | undefined {
  const text = own(prompts, file);
  if (text === undefined) return undefined;
  const optional = new Set(recipe.inputs.filter((i) => i.optional).map((i) => i.name));
  return fillPromptText(text, (name) => optional.has(name) && inputValue(recipe, inputs, name) === undefined, (name) => {
    const given = inputValue(recipe, inputs, name);
    if (given === undefined || (isRecord(given) && ('file' in given || 'kept' in given))) return '';
    return typeof given === 'string' ? given : JSON.stringify(given);
  });
}

/** A size as typed: spaces around it dropped, `X` read as `x` ("16X16" is 16x16). */
const sizeText = (raw: string) => raw.trim().toLowerCase();

/** A number as a person types one: plain decimal digits, a minus and a point allowed (no 0x10, 1e3, +5, " 5" or 5.). */
export const DECIMAL_RE = /^-?\d+(\.\d+)?$/;

/**
 * An option's value from the text a person typed, by the option's type: a `text`, `url`, `path` or `choice` option
 * takes the text as it is (`--set clean.cell=57` is the text "57"), a `size` option the size, a `number` option a number,
 * a `boolean` option true or false, a `json` option JSON. Text that is none of these is passed on as text for the
 * option's own check to refuse with what it expects.
 */
export function optionFromText(opt: Pick<StepOption, 'type'>, raw: string): unknown {
  switch (opt.type) {
    case 'number': return DECIMAL_RE.test(raw) ? Number(raw) : raw;
    case 'boolean': return raw === 'true' ? true : raw === 'false' ? false : raw;
    case 'json':
      try {
        return JSON.parse(raw);
      } catch {
        return raw;
      }
    case 'size': return SIZE_RE.test(sizeText(raw)) ? sizeText(raw) : raw;
    default: return raw;
  }
}

/** A recipe input's value from the text a person typed, by its type; a value that is not one is refused (`recipe-input`), saying what is accepted. */
export function inputFromText(input: RecipeInput, raw: string, cwd: string): unknown {
  const no = (what: string) => refuse(`--input ${input.name}=${shown(raw)} is not ${what}`, 'recipe-input', `give --input ${input.name}=<${what}>`);
  switch (input.type) {
    case 'file': return { file: path.resolve(cwd, raw) };
    case 'number': {
      if (!DECIMAL_RE.test(raw)) throw no('a number');
      const outOfRange = numberMisfit(input, Number(raw));
      if (outOfRange !== null) throw no(outOfRange);
      return Number(raw);
    }
    case 'boolean':
      if (raw !== 'true' && raw !== 'false') throw no('true or false');
      return raw === 'true';
    case 'json':
      try {
        return JSON.parse(raw);
      } catch {
        throw no('JSON (an object or a list)');
      }
    case 'size':
      if (!SIZE_RE.test(sizeText(raw))) throw no('a size: width x height in whole numbers, such as 16x16');
      return sizeText(raw);
    case 'choice':
      if (!(input.values ?? []).includes(raw)) throw no(`one of ${(input.values ?? []).join(', ')}`);
      return raw;
    case 'list': {
      const what = input.of === 'size' ? 'sizes such as 32x32,64x64' : `words of lower-case letters and digits joined by single hyphens, at most ${MAX_WORD} characters each, such as walk,run`;
      const items = raw.split(',').map((x) => (input.of === 'size' ? sizeText(x) : x));
      if (!raw || /\s/.test(raw) || items.some((x) => !listItemFits(input.of, x))) throw no(`a list of ${what}, joined by commas with no spaces`);
      if (items.length > maxItems(input.of)) throw no(`a list of at most ${maxItems(input.of)} items`);
      // a list of words that declares its words holds only those, as a choice holds only its values
      if (input.values && items.some((x) => !(input.values ?? []).includes(x))) throw no(`a list of ${(input.values ?? []).join(', ')}, joined by commas with no spaces`);
      const twice = items.find((x, i) => items.indexOf(x) !== i);
      if (twice !== undefined) throw refuse(`--input ${input.name} names ${twice} twice`, 'recipe-input', `give each item of ${input.name} once`);
      return items;
    }
    default: return raw;
  }
}

/**
 * Refuse, as the inputs are typed and before anything is written out: a list of sizes an item of which is not the same
 * whole multiple, on both axes, of the size input it names (`multipleOf`; nothing is said when that input is not given).
 */
export function checkLists(recipe: Recipe, inputs: Readonly<Record<string, unknown>>): void {
  for (const input of recipe.inputs) {
    const items = own(inputs, input.name);
    const base = input.multipleOf ? own(inputs, input.multipleOf) : undefined;
    if (input.type !== 'list' || !Array.isArray(items) || typeof base !== 'string' || !SIZE_RE.test(base)) continue;
    const [bw, bh] = base.split('x').map(Number);
    for (const item of items) {
      const [w, h] = String(item).split('x').map(Number);
      if (w % bw === 0 && h % bh === 0 && w / bw === h / bh) continue;
      throw refuse(`--input ${input.name}: ${shown(item)} is not a whole multiple of ${input.multipleOf} (${base}) on both axes by one factor`, 'recipe-input', `give sizes that are ${base} times a whole number, such as ${bw * 2}x${bh * 2} or ${bw * 4}x${bh * 4}`);
    }
  }
}

// the number rule of an option lives with the checker, which holds a recipe's own values to it too
export { numberMisfit };

/**
 * A step type's rule on what reaches it from the step it reads, held before a run exists: given an option in force of
 * the step one of its inputs reads (that option's value as the run will have it, undefined when not known before the
 * run), why the step will fail, or null. Each rule is its command's own (one source).
 */
type FedRule = (fed: (input: string, option: string) => unknown) => string | null;
const FED_RULES: Readonly<Record<string, FedRule>> = Object.freeze({
  // the states are drafted from the roles the clips data was packed under (model-states.mts)
  'model.states': (fed) => {
    const names = fed('clips', 'names');
    return Array.isArray(names) && names.every((n): n is string => typeof n === 'string') ? standingProblem(names) : null;
  },
});


/**
 * A step type's option that its step reads against a table when it runs (model.check's style: a named style's head
 * count): given the value a run would send, the values it takes (in words) when it is none of them, else null. A value
 * the table cannot read fails only at the check, after what it checks was made and paid for, so it is refused at start.
 */
type OptionTable = (v: unknown) => string | null;
export const OPTION_TABLES: Readonly<Record<string, Readonly<Record<string, OptionTable>>>> = Object.freeze({
  'model.check': Object.freeze({
    style: (v: unknown) => (typeof v === 'string' && v.trim() && styleHeads(v) === null ? STYLE_VALUES : null),
    heads: (v: unknown) => (typeof v === 'string' && v.trim() && parseHeads(v) === null ? 'a head count, such as 3 or 2-3' : null),
  }),
});

/** The input a step's option reads against a table that does not hold its value (OPTION_TABLES), with the values it takes; null when none. */
export function tableMisfit(recipe: Recipe, variants: Readonly<Record<string, string>>, options: Readonly<Record<string, Readonly<Record<string, unknown>>>>, inputs: Readonly<Record<string, unknown>>, step: string, contracts: ContractSource = {}): { input: string; value: unknown; option: string; takes: string } | null {
  const s = recipe.steps.find((x) => x.id === step);
  const b = s ? bodyOf(s, variants) : null;
  const type = b ? contractOf(b.body, contracts) : null;
  const table = type ? own(OPTION_TABLES, type.id) : undefined;
  if (!b || !table) return null;
  for (const [name, ref] of Object.entries({ ...b.body.with, ...(own(options, step) ?? {}) })) {
    const rule = own(table, name);
    if (!rule || typeof ref !== 'string' || !ref.startsWith('$input.')) continue;
    const input = ref.slice('$input.'.length);
    const v = own(inputs, input);
    const takes = v === undefined ? null : rule(v);
    if (takes !== null) return { input, value: v, option: name, takes };
  }
  return null;
}

/**
 * Refuse, before a run exists, inputs a run would only fail on later or pay for in vain: a required text input given
 * empty, and an input a step's option reads (`"$input.<name>"` in its `with`, the options in force or a retry's `set`)
 * that does not fit that option as its step type bounds it. `steps` limits the steps looked at (a fork: the ones it
 * runs); by default every step. A service step's options are its operation's, read where `contracts` says (the cards
 * before a run, a run's pins for a fork); with none given its inputs are left to the operation's own check. A service
 * step's option is held to its operation's rule with the step's other options in force (each one's value or default: a
 * number's range by another option's word), and, where `prompts` (the recipe's files as the run pins them) is given, a
 * prompt file it sends is filled from the inputs as the run will fill it and held to that option (a text's length). A
 * step type with a rule on what reaches it (FED_RULES: drafted states need an idle among the roles packed) is held to it
 * where the step it reads has the option in force.
 */
export function checkInputs(recipe: Recipe, variants: Readonly<Record<string, string>>, options: Readonly<Record<string, Readonly<Record<string, unknown>>>>, inputs: Readonly<Record<string, unknown>>, steps: ReadonlySet<string> | null = null, contracts: ContractSource = {}, prompts: Readonly<Record<string, string>> | null = null): void {
  for (const input of recipe.inputs) {
    const v = own(inputs, input.name);
    if (input.type === 'text' && !input.optional && typeof v === 'string' && !v.trim()) throw refuse(`--input ${input.name} is empty, and recipe ${recipe.id} needs it`, 'recipe-input', `give --input ${input.name}="<${input.summary}>"`);
    // a number held to the range its input declares, as an option's number is to its own
    const outOfRange = input.type === 'number' && v !== undefined ? numberMisfit(input, v) : null;
    if (outOfRange !== null) throw refuse(`--input ${input.name}=${shown(v)} does not fit recipe ${recipe.id}, whose input ${input.name} takes ${outOfRange}`, 'recipe-input', `give --input ${input.name}=<${outOfRange}>`);
  }
  for (const s of recipe.steps) {
    if (steps !== null && !steps.has(s.id)) continue;
    const b = bodyOf(s, variants);
    const type = b ? contractOf(b.body, contracts) : null;
    if (!b || !type) continue;
    // a step type that takes exactly one of a set of options: with these inputs, the step gives one (a step an input's
    // `when` skips gives none and runs not, nor does one a `when` on another step's variants turns off)
    const skipped = s.when !== null && ('runs' in s.when ? !s.when.as.includes(own(variants, s.when.runs) ?? '') : 'input' in s.when && ('given' in s.when ? (own(inputs, s.when.input) !== undefined) !== s.when.given : JSON.stringify(own(inputs, s.when.input)) !== JSON.stringify(s.when.is)));
    const oneOf = type.oneRequired ?? [];
    if (oneOf.length && !skipped) {
      const given = givenOfOne(type, { ...b.body.with, ...(own(options, s.id) ?? {}) }, (n) => own(inputs, n) !== undefined);
      const fed = oneOf.flatMap((o) => {
        const v = own({ ...b.body.with, ...(own(options, s.id) ?? {}) }, o);
        return typeof v === 'string' && v.startsWith('$input.') ? [`--input ${v.slice('$input.'.length)}=<value>`] : [];
      });
      if (given.length > 1) throw refuse(`with these inputs step ${s.id} gives ${given.join(' and ')}, and ${type.id} takes exactly one of ${oneOf.join(', ')}`, 'option-conflict', `leave out the input that gives one of them (${fed.join(' or ')})`);
      if (!given.length) throw refuse(`with these inputs step ${s.id} gives none of ${oneOf.join(', ')}, and ${type.id} needs one of them`, 'option-missing', fed.length ? `give ${fed.join(' or ')}` : `set one: ${oneOf.map((o) => `--set ${s.id}.${o}=<value>`).join(' or ')}`);
    }
    const fedRule = own(FED_RULES, type.id);
    if (fedRule && !skipped) {
      // an option in force of the step an input reads (its first step reference), with the input it reads resolved
      const read: string[] = [];
      const fed = (input: string, option: string) => {
        const ref = (own(b.body.needs, input) ?? []).map(parseRef).find((r) => r?.kind === 'step');
        const from = ref?.kind === 'step' ? recipe.steps.find((x) => x.id === ref.step) : undefined;
        const fb = from ? bodyOf(from, variants) : null;
        if (!from || !fb) return undefined;
        const v = own({ ...fb.body.with, ...(own(options, from.id) ?? {}) }, option);
        if (typeof v !== 'string' || !v.startsWith('$input.')) return v;
        read.push(v.slice('$input.'.length));
        return own(inputs, v.slice('$input.'.length));
      };
      const problem = fedRule(fed);
      const others = (s.variants ?? []).filter((x) => x.id !== b.variant).map((x) => `--variant ${s.id}=${x.id}`);
      if (problem !== null) throw refuse(`${read.length ? read.map((i) => `--input ${i}=${shown(own(inputs, i))}`).join(', ') : 'these inputs'}: step ${s.id} (${type.id}) would fail on it: ${problem}`, 'recipe-input', `${read.length ? `give ${read.map((i) => `--input ${i}`).join(', ')} that fits` : 'change what the step reads'}${others.length ? `, or run the step another way: ${others.join(' or ')}` : ''}`);
    }
    const inForce: Record<string, unknown> = { ...b.body.with, ...(own(options, s.id) ?? {}) };
    // a service step's options as the run will send them, each one's value or its default: a number's range may follow
    // another option's word (rangeBy), and a prompt file's text is held to its option's longest length
    const chosen: Record<string, unknown> = {};
    for (const o of type.options) {
      const op = opOptionOf(o);
      if (!op) continue;
      const v = own(inForce, o.name);
      const text = promptFileOf(v);
      const value = typeof v === 'string' && v.startsWith('$input.') ? own(inputs, v.slice('$input.'.length)) : text !== null ? (prompts ? promptNow(recipe, prompts, text, inputs) : undefined) : v;
      chosen[op.name] = value ?? op.default;
    }
    for (const [name, ref] of Object.entries(inForce)) {
      const op = opOptionOf(type.options.find((o) => o.name === name));
      const text = promptFileOf(ref);
      const filled = op && text !== null && prompts ? promptNow(recipe, prompts, text, inputs) : undefined;
      const problem = op && filled !== undefined ? optionValueProblem(op, filled, chosen) : null;
      if (problem === null || text === null) continue;
      const fed = placeholders(own(prompts ?? {}, text) ?? '').filter((p) => recipe.inputs.some((i) => i.name === p && i.type === 'text' && own(inputs, p) !== undefined));
      throw refuse(`step ${s.id} sends ${text} as its ${name}, filled from ${fed.length ? fed.map((f) => `--input ${f}`).join(', ') : 'the inputs'}, and it does not fit: ${problem}`, 'recipe-input', fed.length ? `give a shorter ${fed.map((f) => `--input ${f}`).join(' or ')}` : `pixelriver recipe show ${recipe.id} names the step's options`);
    }
    // an option its step reads against a table (a named style's head count): a value the table lacks fails only there
    const misfit = skipped ? null : tableMisfit(recipe, variants, options, inputs, s.id, contracts);
    if (misfit) throw refuse(`--input ${misfit.input}=${shown(misfit.value)} does not fit step ${s.id} (${type.id}), which reads its ${misfit.option} against a table: it takes ${misfit.takes}`, 'recipe-input', `give --input ${misfit.input}=<${misfit.takes}>`);
    const written = [...Object.entries(b.body.with), ...Object.entries(own(options, s.id) ?? {}), ...Object.entries(b.body.retry?.set ?? {})];
    for (const [name, ref] of written) {
      if (typeof ref !== 'string' || !ref.startsWith('$input.')) continue;
      const input = ref.slice('$input.'.length);
      const v = own(inputs, input);
      const opt = type.options.find((o) => o.name === name);
      // a number held to the option's whole-number rule and range, before anything is made or paid
      const outOfRange = opt && v !== undefined ? numberMisfit(opt, v) : null;
      if (outOfRange !== null) throw refuse(`--input ${input}=${shown(v)} does not fit step ${s.id}, whose option ${name} takes ${outOfRange}`, 'recipe-input', `give --input ${input}=<${outOfRange}>`);
      // a service step's option is held to its operation's own rule (a list's items, a size's side range)
      const op = opOptionOf(opt);
      const opProblem = op && v !== undefined ? optionValueProblem(op, v, chosen) : null;
      if (opProblem !== null) throw refuse(`--input ${input}=${shown(v)} does not fit step ${s.id}: ${opProblem}`, 'recipe-input', `give --input ${input}=<a value that fits>`);
      if (v === undefined || !opt || literalFits(opt, v)) continue;
      const words = opt.pattern === SPRITE_SIZE ? `a size as WxH, at most ${SPRITE_SIDE_MAX} a side` : typeWords(opt);
      throw refuse(`--input ${input}=${shown(v)} does not fit step ${s.id}, whose option ${name} takes ${words}`, 'recipe-input', `give --input ${input}=<${words}>`);
    }
  }
}

/**
 * The largest value a size input of `recipe` takes, as WxH: SPRITE_SIDE_MAX a side where a step (in any of its ways)
 * writes it into an option held to a sprite's size, as checkInputs holds it; null where nothing in the recipe bounds it.
 */
export function sizeInputMost(recipe: Recipe, input: string, contracts: ContractSource = {}): string | null {
  const ref = `$input.${input}`;
  for (const body of recipe.steps.flatMap((s) => (s.body ? [s.body] : (s.variants ?? [])))) {
    const type = contractOf(body, contracts);
    if (type && Object.entries(body.with).some(([name, v]) => v === ref && type.options.some((o) => o.name === name && o.pattern === SPRITE_SIZE))) return `${SPRITE_SIDE_MAX}x${SPRITE_SIDE_MAX}`;
  }
  return null;
}

/**
 * The recipe a run of a checked recipe pins, for its typed inputs: written out (expand.mts runFiles: each list's items,
 * the recipes its use steps name) and checked as the run will read it (pinnedCheck), with the preset written out. A
 * recipe with no group and no use step comes back as it is. Refused before anything is made: a required list not given
 * (its items decide the steps), a list of sizes that is no whole multiple of its size (checkLists), a written-out id or
 * name over its limit or taken (that problem's own code), and a plain recipe that does not check (`recipe-invalid`).
 */
export function writeOut(folder: RecipeFolder, checked: CheckedRecipe, inputs: Readonly<Record<string, unknown>>, preset: Preset | null, operations: OperationLookup = cardOperations({ projectRoot: folder.dir ? nearestProjectRoot(folder.dir) : null })): { recipe: Recipe; files: Record<string, string>; expansion: Expansion; preset: Preset | null } {
  const written = checked.recipe;
  if (!written) throw refuse(`recipe ${folder.id} does not read`, 'recipe-invalid', `pixelriver recipe check ${folder.id} names each problem`);
  checkLists(written, inputs);
  if (needsExpansion(written)) {
    const lists = written.inputs.filter((i) => i.type === 'list' && !i.optional && own(inputs, i.name) === undefined);
    if (lists.length) throw refuse(`recipe ${written.id} needs ${lists.map((i) => `--input "${i.name}=<items, joined by commas>"`).join(' ')}: its items decide the steps a run is made of`, 'recipe-input-missing', lists.map((i) => `${i.name}: ${i.summary}`).join('; '));
  }
  const { files, expansion } = runFiles(folder, written, checked.used, itemsOf(written, inputs), preset);
  const first = expansion.problems[0];
  if (first) throw refuse(`recipe ${written.id} written out for these inputs: ${first.message}`, first.code, first.fix);
  // every result comes from steps for each item of a list given no items: there is nothing to make, even up to a step
  if (written.results.length && !expansion.recipe.results.length) {
    const lists = [...new Set(written.steps.flatMap((s) => (s.each !== undefined ? [s.each] : [])))];
    throw refuse(`recipe ${written.id} given these inputs makes nothing: its results come only from the steps for each item of ${lists.join(' or ')}, which ${lists.length === 1 ? 'has' : 'have'} no items`, 'recipe-nothing-to-make', `give the items: ${lists.map((l) => `--input ${l}=<items, joined by commas>`).join(' ')}`);
  }
  const pinned = pinnedCheck({ id: written.id, revision: written.revision, source: pinnedSource(folder.source), hash: recipeHash(files), files }, operations);
  if (!pinned.ok || !pinned.recipe) throw refuse(`recipe ${written.id} written out for these inputs has ${pinned.problems.length === 1 ? 'a problem' : `${pinned.problems.length} problems`} (${pinned.problems.slice(0, 2).map((p) => `${p.code}: ${shown(p.message)}`).join('; ')}), so it does not run`, 'recipe-invalid', `pixelriver recipe check ${written.id} --dry-run --input … shows what it is written out into`);
  return { recipe: pinned.recipe, files, expansion, preset: preset && needsExpansion(written) ? presetOut(preset, expansion.groups) : preset };
}
