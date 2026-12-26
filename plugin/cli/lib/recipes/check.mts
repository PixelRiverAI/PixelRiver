// `recipe check`'s checker: a recipe folder as ./recipe-file.mts read it, parsed into a Recipe and checked, every problem
// returned as data `{ code, where, message, fix }`, one per cause, each naming where (the file, the preset, the step and
// variant, the field). Nothing is thrown for what a recipe holds: recipe.json and its presets are untrusted JSON.
//
// What it proves: the shape (each field present and of its type, no unknown field, one-line text fields without control
// characters and within their length, no reserved name); every reference names something that exists and comes earlier
// (no forward reference, no cycle); each step's options exist on its step type and hold a legal value, and a preset sets
// only options on a rail; the kinds (tool and check name a registered type of that kind, an agent has its instructions
// and declared outputs, a choose its `from`); prompt files exist and fill only text-like recipe inputs; variants make
// every output that is used; no promise contradicts a need (factMeets; a fact nothing promises is measured before the
// step runs); takes (an output that can have several takes is read only through one choose, and `takes` goes with
// neither `retry` nor the type's own count option); retry and when; a result that every run could make, and its parts (a
// short part another output of the result's step; a long part, `{ from, suffix }`, one file of any step that every run
// making the result makes, with a suffix that fits its kind and format and no other file of the result has). A service
// step's contract is its operation's (./contracts.mts: from the provider cards, or from a run's pins when the run's own
// recipe is read back), held by the same rules, and a `job` input reads a service step. What PixelRiver does not support
// yet is refused by its own code: `app`.
//
// A recipe whose steps run for each item of a list (`each`) or are another recipe (`use`) is checked as written first
// (checkWritten: the groups, `$item`, the use steps' recipes and bindings), then written out by ./expand.mts with a
// stand-in item for each list and the recipe it uses found by `find`, and the plain recipe that makes is wired as any
// other (its group steps keep their written ids; a used recipe's steps are `<use id>-<inner id>`).
//
// It also exports what later code shares with it: the reference parser (parseRef), the placeholder pattern, the output
// a choose picks among (chooseSource) and the steps each step reads (stepReads).
import { isInt, isRecord } from '../guards.mts';
import { FACT_FIELDS, FACT_KINDS, factKindOf, formatOfFile } from './facts.mts';
import type { FactField } from './facts.mts';
import { expandRecipe, needsExpansion, tooManySteps } from './expand.mts';
import type { Expansion, UsedRecipe } from './expand.mts';
import { INPUT_HINT_MAX, isRecipeId, MAX_WORD, WORD_RE, ITEM_REF, MAX_RECIPE_ID, MAX_STEP_ID, parseRef, partsOf, placeholders, PROMPT_NAME_RE, reservedName } from './recipe-file.mts';
import type { InputDisplay, InputPick, AgentOutput, BodyKind, ListOf, Preset, ProblemWhere, Recipe, RecipeFolder, RecipeInput, RecipeInputType, RecipeProblem, RecipeResult, RecipeStep, ResultPart, Retry, StepBody, UseSpec, Variant, When } from './recipe-file.mts';
import { isProjectPath, RUN_ID_RE } from './run-events.mts';
import { COLOURS_PATTERN, STEP_TYPES, stepType } from './step-types.mts';
import { cardOperations, contractOf, isJobPort, isServiceContract, opOptionOf } from './contracts.mts';
import type { ContractSource, OperationLookup } from './contracts.mts';
import { optionValueProblem } from '../services/cards.mts';
import { nearestProjectRoot } from '../project-root.mts';
import type { FactValue, InputFact, OptionType, PortKind, PromiseValue, StepOption, StepType } from './step-types.mts';

const OPTION_TYPES: readonly OptionType[] = ['text', 'number', 'boolean', 'choice', 'size', 'url', 'path', 'json'];
const INPUT_TYPES: readonly RecipeInputType[] = [...OPTION_TYPES, 'file', 'list'];
const PORT_KINDS: readonly PortKind[] = [...FACT_KINDS, 'any'];
const BODY_KINDS: readonly BodyKind[] = ['tool', 'check', 'agent', 'choose', 'service'];
/** Kinds PixelRiver does not support yet, each refused by its own code. */
const LATER_KINDS: Readonly<Record<string, string>> = Object.freeze({ app: 'app-unsupported' });
/** Input types a prompt's `{{name}}` may fill in: a file, a path, an address or JSON is no text to put in a prompt. */
const TEXT_LIKE: readonly RecipeInputType[] = ['text', 'number', 'size', 'choice', 'boolean'];
/** An input's, an output's, a result's and an agent input's name. */
const NAME_RE = /^[a-z][A-Za-z0-9-]*$/;
const MAX_NAME = 40;
const FROM_RE = /^[a-z][a-z0-9-]*@[1-9][0-9]*$/;
const SIZE_RE = /^[1-9][0-9]*x[1-9][0-9]*$/;
/** A host tool agent work names: a capability id, `<provider>.<name>` (services/cards.mts). */
const TOOL_RE = /^[a-z0-9][a-z0-9-]{0,62}\.[a-z0-9][a-z0-9._-]{0,63}$/;
const CODE_RE = /^[a-z][a-z0-9-]*$/;
const MAX_CODE = 60;
const COMPARISON_RE = /^(<=|>=|<|>|=|!=)\s*(-?[0-9]+(?:\.[0-9]+)?)$/;
/** A character a one-line field may not hold: a control, format or line or paragraph separator character. */
const CONTROL_RE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
/** `takes` and `retry.max`: the most a recipe may ask for. */
export const MAX_TAKES = 10;
export const MAX_RETRIES = 5;
/** The longest one-line fields, in characters. */
export const LINE_LIMITS = Object.freeze({ title: 80, stage: 24, summary: 200, what: 120, label: 80, hint: INPUT_HINT_MAX, unit: 8, example: 60, pick: 12 });
/** An input's label on the request sheet: at most this many words, and its quick picks at most this many. */
const INPUT_LABEL_WORDS = 3;
const MAX_PICKS = 8;

// the reference parser and the placeholder pattern live with the recipe's types (./expand.mts reads them too)
export { parseRef, PLACEHOLDER_RE, placeholders } from './recipe-file.mts';
export type { Ref } from './recipe-file.mts';

/** A body with the variant it is (null for a step's own). */
type BodyOf = { body: StepBody; variant: string | null };
const bodiesOf = (s: RecipeStep): BodyOf[] => (s.body ? [{ body: s.body, variant: null }] : (s.variants ?? []).map((v) => ({ body: v, variant: v.id })));

/**
 * The outputs a body makes, by name and kind: a tool's type's, a service step's operation's (read where `src` says: a
 * run's pins or the cards; none without it), an agent's declared ones.
 */
function outputsOf(body: StepBody, src?: ContractSource): ReadonlyArray<{ name: string; kind: PortKind; list?: boolean; promises?: Readonly<Record<string, PromiseValue>> }> {
  if (body.kind === 'agent') return body.outputs ?? [];
  if (body.kind === 'service') return src ? (contractOf(body, src)?.outputs ?? []) : [];
  if (body.kind !== 'tool' || body.type === null) return [];
  const t = stepType(body.type);
  return t && t.kind === 'tool' ? t.outputs : [];
}

/**
 * The output a choose picks among: its `from`, `<step>.<output>`, or `<step>` when every variant of that step makes
 * exactly one output and of one name. Null when the step is not a choose or its `from` names no such output. A service
 * step's outputs are read where `contracts` says (a run's header, or the operations of the cards).
 */
export function chooseSource(recipe: Recipe, chooseId: string, contracts?: ContractSource): { step: string; output: string } | null {
  const c = recipe.steps.find((s) => s.id === chooseId);
  const from = c?.body?.kind === 'choose' ? c.body.from : null;
  if (from === null) return null;
  const dot = from.indexOf('.');
  const stepId = dot < 0 ? from : from.slice(0, dot);
  const src = recipe.steps.find((s) => s.id === stepId);
  if (!src) return null;
  const bodies = bodiesOf(src);
  if (!bodies.length) return null;
  if (dot >= 0) {
    const output = from.slice(dot + 1);
    return bodies.some(({ body }) => outputsOf(body, contracts).some((o) => o.name === output)) ? { step: stepId, output } : null;
  }
  const names = new Set(bodies.flatMap(({ body }) => outputsOf(body, contracts).map((o) => o.name)));
  const single = bodies.every(({ body }) => outputsOf(body, contracts).length === 1);
  return single && names.size === 1 ? { step: stepId, output: [...names][0] } : null;
}

/**
 * Whether a step must have a file for one of its ports, or is skipped when none can come: a tool's or a check's port as
 * its type declares it; agent work's (which declares no ports) unless every reference bound to it names an optional
 * recipe input. One rule for the checker and for a run's state.
 * @param type the step type of a tool or check body (null for agent work)
 */
export function portRequired(recipe: Recipe, body: StepBody, port: string, type: StepType | null): boolean {
  if (type) return type.inputs.some((i) => i.name === port && !i.optional);
  if (body.kind !== 'agent') return false;
  const refs = Object.hasOwn(body.needs, port) ? body.needs[port] : [];
  return !refs.every((ref) => {
    const r = parseRef(ref);
    return r?.kind === 'input' && recipe.inputs.find((i) => i.name === r.name)?.optional === true;
  });
}

/** The steps a step reads: through its references, a choose's `from` and its `when`; for each variant (null: its own body). */
export type StepReads = { reads: string[]; variants: Map<string | null, string[]> };

/** For each step of a recipe, in order, the steps it reads (all of them, and per variant). */
export function stepReads(recipe: Recipe): Map<string, StepReads> {
  const out = new Map<string, StepReads>();
  for (const s of recipe.steps) {
    const shared: string[] = s.when && 'step' in s.when ? [s.when.step] : [];
    const variants = new Map<string | null, string[]>();
    for (const { body, variant } of bodiesOf(s)) {
      const reads = new Set(shared);
      for (const refs of Object.values(body.needs)) {
        for (const ref of refs) {
          const r = parseRef(ref);
          if (r?.kind === 'step') reads.add(r.step);
        }
      }
      if (body.kind === 'choose' && body.from !== null) reads.add(body.from.split('.')[0]);
      variants.set(variant, [...reads]);
    }
    if (!variants.size) variants.set(null, shared);
    out.set(s.id, { reads: [...new Set([...variants.values()].flat())], variants });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------- problems

/** A value on one line, short, for a message. */
function echo(v: unknown): string {
  const s = JSON.stringify(v) ?? String(v);
  return s.length > 60 ? `${s.slice(0, 59)}…` : s;
}

class Problems {
  list: RecipeProblem[] = [];
  add(code: string, where: ProblemWhere, message: string, fix: string) {
    this.list.push({ code, where, message, fix });
  }
}

/** Where, with a field added. */
const at = (where: ProblemWhere, field: string): ProblemWhere => ({ ...where, field: where.field ? `${where.field}.${field}` : field });
/** Where in words, for a message: "step clean (variant image)", "preset drawn". */
const whereWords = (w: ProblemWhere) => [w.preset ? `preset ${w.preset}` : '', w.step ? `step ${w.step}` : '', w.variant ? `variant ${w.variant}` : ''].filter(Boolean).join(', ') || 'the recipe';

/** False, with `name-reserved`, when a name the recipe supplies is reserved. */
function free(name: string, where: ProblemWhere, p: Problems): boolean {
  const why = reservedName(name);
  if (why) p.add('name-reserved', where, `${whereWords(where)}: ${why}, so it cannot name anything in a recipe`, 'choose another name');
  return why === null;
}

/** Each key of `obj` that `allowed` does not hold, as `field-unknown`. */
function unknownFields(obj: Record<string, unknown>, allowed: readonly string[], where: ProblemWhere, what: string, p: Problems) {
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k)) p.add('field-unknown', at(where, echo(k).slice(1, -1)), `${what} has no field ${echo(k)}`, `remove it; ${what} takes ${allowed.join(', ')}`);
  }
}

const missing = (p: Problems, where: ProblemWhere, field: string, what: string) => p.add('field-missing', at(where, field), `${whereWords(where)} has no ${field}`, `add "${field}": ${what}`);
const invalid = (p: Problems, where: ProblemWhere, field: string, got: unknown, what: string) => p.add('field-invalid', at(where, field), `${whereWords(where)}: ${field} is ${echo(got)}, not ${what}`, `make ${field} ${what}`);

/** A required non-empty string field, or null with its problem. */
function text(o: Record<string, unknown>, key: string, where: ProblemWhere, p: Problems): string | null {
  const v = o[key];
  if (v === undefined) {
    missing(p, where, key, 'a short text');
    return null;
  }
  if (typeof v !== 'string' || !v.trim()) {
    invalid(p, where, key, v, 'a non-empty text');
    return null;
  }
  return v;
}

/** A required one-line text a person reads (a title, a stage, a summary): no control character or line break, at most `max` characters. */
function line(o: Record<string, unknown>, key: string, where: ProblemWhere, p: Problems, max: number): string | null {
  const v = text(o, key, where, p);
  if (v === null) return null;
  if (CONTROL_RE.test(v)) {
    p.add('field-control', at(where, key), `${whereWords(where)}: ${key} holds a line break or a control character`, `write ${key} as one line of plain text`);
    return null;
  }
  if (v.length > max) {
    p.add('field-too-long', at(where, key), `${whereWords(where)}: ${key} is ${v.length} characters, more than ${max}`, `shorten ${key} to ${max} characters at most`);
    return null;
  }
  return v;
}

/** An optional boolean field (absent is false), or null with its problem. */
function flag(o: Record<string, unknown>, key: string, where: ProblemWhere, p: Problems): boolean | null {
  const v = o[key];
  if (v === undefined) return false;
  if (typeof v === 'boolean') return v;
  invalid(p, where, key, v, 'true or false');
  return null;
}

/** A name a recipe supplies (an input, an output, a result, an agent's input): the pattern and not reserved. */
function nameOk(name: string, where: ProblemWhere, field: string, p: Problems): boolean {
  if (!free(name, at(where, field), p)) return false;
  if (NAME_RE.test(name) && name.length <= MAX_NAME) return true;
  invalid(p, where, field, name, `a name of letters, digits and hyphens starting with a lower-case letter (at most ${MAX_NAME})`);
  return false;
}

const portKindOf = (v: unknown): PortKind | null => PORT_KINDS.find((k) => k === v) ?? null;
/** An object with no prototype, for keys a recipe supplies. */
const bare = <T,>(): Record<string, T> => Object.create(null);

// ------------------------------------------------------------------------------------------------- facts

/** A comparison as text, `"<= 20000"`, or null. */
function comparison(v: unknown): { op: string; n: number } | null {
  if (typeof v !== 'string') return null;
  const m = COMPARISON_RE.exec(v.trim());
  return m ? { op: m[1], n: Number(m[2]) } : null;
}

/** Whether a fact's required value is one its field takes: a number or a comparison for a number, a listed word, true or false. */
export function factValueValid(field: FactField, v: unknown): v is FactValue {
  if (field === 'number') return (typeof v === 'number' && Number.isFinite(v)) || comparison(v) !== null;
  if (field === 'boolean') return typeof v === 'boolean';
  if (field === 'size') return typeof v === 'string' && SIZE_RE.test(v);
  return typeof v === 'string' && field.includes(v);
}

/** A word another word meets: an image whose alpha is `none` (no clear pixel) has 1-bit alpha too. */
const WORD_MEETS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = Object.freeze({ alpha: { binary: ['binary', 'none'] } });

/** Whether `n` meets a comparison. */
function holds(c: { op: string; n: number }, n: number): boolean {
  switch (c.op) {
    case '<=': return n <= c.n;
    case '<': return n < c.n;
    case '>=': return n >= c.n;
    case '>': return n > c.n;
    case '=': return n === c.n;
    default: return n !== c.n;
  }
}

/** Whether every number a promise `have` allows meets the comparison `need`. */
function implies(have: { op: string; n: number }, need: { op: string; n: number }): boolean {
  const { op, n } = have;
  if (op === '=') return holds(need, n);
  if (need.op === '!=') return (op === '<' && n <= need.n) || (op === '<=' && n < need.n) || (op === '>' && n >= need.n) || (op === '>=' && n > need.n) || (op === '!=' && n === need.n);
  if (need.op === '<=') return (op === '<=' || op === '<') && n <= need.n;
  if (need.op === '<') return (op === '<' && n <= need.n) || (op === '<=' && n < need.n);
  if (need.op === '>=') return (op === '>=' || op === '>') && n >= need.n;
  if (need.op === '>') return (op === '>' && n >= need.n) || (op === '>=' && n > need.n);
  return false;
}

/**
 * Whether what a file has (a measured value, or what an output promises) meets what an input needs, for one fact:
 * numbers and comparisons (`"<= 20000"`: a promise meets it when every value it allows does), words (`alpha: binary` is
 * met by `none` too; a need of words separated by `|` is met by any of them), true and false.
 */
export function factMeets(fact: string, need: FactValue, have: FactValue): boolean {
  const needCmp = comparison(need);
  const haveCmp = comparison(have);
  if (typeof need === 'number' || needCmp) {
    const want = needCmp ?? { op: '=', n: Number(need) };
    if (typeof have === 'number') return holds(want, have);
    return haveCmp ? implies(haveCmp, want) : false;
  }
  // a word a contract needs may name alternatives: "png|gif"
  if (typeof need === 'string' && typeof have === 'string') return need.split('|').some((n) => (WORD_MEETS[fact]?.[n] ?? [n]).includes(have));
  return need === have;
}

/**
 * What a promise says for one step: a literal as it is; `{ option, default }` from the step's `with` when that holds a
 * literal, else the default when the option is not given; `{ input }` the run's value of that recipe input (`inputs`,
 * the run's pinned inputs: a file input or one not given says nothing), and with `across` that size as many times wide
 * as the number input it names (a strip of frames); null when it cannot be told here (an input or a preset sets it, or no
 * run's inputs are at hand: at check time a promise that follows an input is neither met nor contradicted, it is
 * measured when the file is).
 */
export function promisedValue(v: PromiseValue, withValues: Readonly<Record<string, unknown>>, inputs: Readonly<Record<string, unknown>> = {}): FactValue | null {
  if (!isRecord(v)) return v;
  if ('input' in v) {
    const given = Object.hasOwn(inputs, v.input) ? inputs[v.input] : undefined;
    if (v.across !== undefined) {
      const n = Object.hasOwn(inputs, v.across) ? inputs[v.across] : undefined;
      const m = typeof given === 'string' ? /^(\d+)x(\d+)$/.exec(given) : null;
      return m && typeof n === 'number' && Number.isInteger(n) && n >= 1 ? `${Number(m[1]) * n}x${m[2]}` : null;
    }
    return typeof given === 'string' || typeof given === 'boolean' || (typeof given === 'number' && Number.isFinite(given)) ? given : null;
  }
  const given = Object.hasOwn(withValues, v.option) ? withValues[v.option] : undefined;
  if (given === undefined || given === null) return v.default;
  if (typeof given === 'number' || typeof given === 'boolean' || (typeof given === 'string' && !given.startsWith('$'))) return given;
  return null;
}

/** A promise that follows a recipe input: `{ "input": "<name>" }`, or with `"across": "<number input>"`, nothing else. */
export const isInputFact = (v: unknown): v is InputFact => isRecord(v) && typeof v.input === 'string'
  && (Object.keys(v).length === 1 || (Object.keys(v).length === 2 && typeof v.across === 'string'));

/**
 * A map of facts for a port of `kind`, checked: each fact its kind has, each value its field takes or `{ input }` (whose
 * input the wiring checks: checkInputFacts).
 */
function factMap(v: unknown, kind: PortKind, where: ProblemWhere, p: Problems): Record<string, FactValue | InputFact> {
  const out = bare<FactValue | InputFact>();
  if (v === undefined) return out;
  if (!isRecord(v)) {
    invalid(p, where, 'promises', v, 'an object of fact to value');
    return out;
  }
  const fields: Readonly<Record<string, FactField>> = kind === 'any' ? {} : FACT_FIELDS[kind];
  for (const [fact, value] of Object.entries(v)) {
    const field = Object.hasOwn(fields, fact) ? fields[fact] : undefined;
    if (field === undefined) {
      const names = Object.keys(fields);
      p.add('fact-invalid', at(where, echo(fact).slice(1, -1)), `${whereWords(where)}: a file of kind ${kind} has no fact ${echo(fact)}`, names.length ? `name one of ${names.join(', ')}` : `a file of kind ${kind} promises no fact: remove it, or give the output a kind`);
    } else if (isInputFact(value)) out[fact] = { input: value.input, ...(value.across !== undefined ? { across: value.across } : {}) };
    else if (!factValueValid(field, value)) {
      const one = field === 'number' ? 'give a number or a comparison as text, such as "<= 20000"' : field === 'boolean' ? 'give true or false' : field === 'size' ? 'give a size as WxH, such as "32x32"' : `give one of ${field.join(', ')}`;
      p.add('fact-invalid', at(where, fact), `${whereWords(where)}: ${echo(value)} is not a value of ${fact}`, `${one}, or { "input": "<name>" } to follow a recipe input`);
    } else out[fact] = value;
  }
  return out;
}

// ------------------------------------------------------------------------------------------------- parse

const RECIPE_FIELDS = ['schema', 'id', 'revision', 'title', 'makes', 'summary', 'from', 'inputs', 'steps', 'results', 'stageTitles', 'captured'];
const INPUT_FIELDS = ['name', 'type', 'summary', 'optional', 'kind', 'values', 'of', 'multipleOf', 'min', 'max', 'default', 'label', 'tier', 'group', 'unit', 'hint', 'example', 'picks'];
const STEP_FIELDS = ['id', 'stage', 'title', 'when', 'variants', 'each', 'skip'];
const BODY_FIELDS = ['kind', 'type', 'operation', 'instructions', 'outputs', 'from', 'needs', 'with', 'rail', 'takes', 'retry', 'recipe', 'inputs', 'tool'];
/** The fields of a use step's body: the recipe it runs and what each of its inputs is bound to. */
const USE_FIELDS = ['kind', 'recipe', 'inputs'];
const KIND_FIELDS: Readonly<Record<BodyKind, readonly string[]>> = Object.freeze({
  tool: ['kind', 'type', 'needs', 'with', 'rail', 'takes', 'retry'],
  check: ['kind', 'type', 'needs', 'with', 'rail'],
  agent: ['kind', 'instructions', 'outputs', 'needs', 'takes', 'retry', 'tool'],
  choose: ['kind', 'from'],
  service: ['kind', 'operation', 'needs', 'with', 'rail', 'takes', 'retry'],
});
const OUTPUT_FIELDS = ['name', 'kind', 'list', 'optional', 'promises'];
const RETRY_FIELDS = ['max', 'until', 'on', 'set'];
const RESULT_FIELDS = ['name', 'from', 'parts'];
const PRESET_FIELDS = ['name', 'title', 'summary', 'variants', 'set'];

/** What parsing learned beside the recipe: names that exist but did not parse, so their uses report nothing more. */
type Known = { brokenInputs: Set<string>; brokenSteps: Set<string>; variantIds: Map<string, string[]> };

function parseInputs(v: unknown, p: Problems, known: Known): RecipeInput[] {
  if (v === undefined) {
    missing(p, {}, 'inputs', 'a list of the inputs a run is given (it may be empty)');
    return [];
  }
  if (!Array.isArray(v)) {
    invalid(p, {}, 'inputs', v, 'a list');
    return [];
  }
  const out: RecipeInput[] = [];
  const seen = new Set<string>();
  v.forEach((raw, i) => {
    const label = isRecord(raw) && typeof raw.name === 'string' && NAME_RE.test(raw.name) ? raw.name : String(i + 1);
    const where: ProblemWhere = { field: `inputs.${label}` };
    if (!isRecord(raw)) return invalid(p, {}, `inputs.${i + 1}`, raw, 'an object');
    unknownFields(raw, INPUT_FIELDS, where, 'an input', p);
    const name = text(raw, 'name', where, p);
    if (name !== null && !nameOk(name, where, 'name', p)) return;
    if (name !== null && seen.has(name)) return p.add('input-duplicate', where, `two inputs are called ${name}`, 'give each input its own name');
    if (name !== null) seen.add(name);
    const typeRaw = raw.type;
    const type = INPUT_TYPES.find((t) => t === typeRaw) ?? null;
    if (typeRaw === undefined) missing(p, where, 'type', `one of ${INPUT_TYPES.join(', ')}`);
    else if (type === null) invalid(p, where, 'type', typeRaw, `one of ${INPUT_TYPES.join(', ')}`);
    const summary = line(raw, 'summary', where, p, LINE_LIMITS.summary);
    const optional = flag(raw, 'optional', where, p);
    let kind: PortKind | null = null;
    if (type === 'file') {
      kind = portKindOf(raw.kind);
      if (raw.kind === undefined) missing(p, where, 'kind', `the kind of file: one of ${PORT_KINDS.join(', ')}`);
      else if (kind === null) invalid(p, where, 'kind', raw.kind, `one of ${PORT_KINDS.join(', ')}`);
    } else if (raw.kind !== undefined && type !== null) p.add('field-not-allowed', at(where, 'kind'), `input ${label} is not a file, so it has no kind`, 'remove kind, or make its type file');
    // a list: of sizes or words; a list of sizes may name the size input each item is a whole multiple of
    let of: ListOf | null = null;
    let multipleOf: string | null = null;
    if (type === 'list') {
      if (raw.of === 'size' || raw.of === 'word') of = raw.of;
      else if (raw.of === undefined) missing(p, where, 'of', '"size" or "word": what each item is');
      else invalid(p, where, 'of', raw.of, '"size" or "word"');
    }
    // a choice's values, and the words a list of words may hold (optional there: a word outside them is refused before
    // a run starts, as a choice's value is)
    let values: string[] | null = null;
    const words = (v: unknown, each: (x: string) => boolean) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string' && each(x)) && new Set(v).size === v.length;
    if (type === 'choice') {
      if (words(raw.values, (x) => x.length > 0)) values = Array.isArray(raw.values) ? raw.values.filter((x) => typeof x === 'string') : null;
      else if (raw.values === undefined) missing(p, where, 'values', 'the words it may take, as a list');
      else invalid(p, where, 'values', raw.values, 'a list of words');
    } else if (type === 'list' && of === 'word' && raw.values !== undefined) {
      if (words(raw.values, (x) => WORD_RE.test(x) && x.length <= MAX_WORD)) values = Array.isArray(raw.values) ? raw.values.filter((x) => typeof x === 'string') : null;
      else invalid(p, where, 'values', raw.values, 'a list of different words, each of lower-case letters and digits joined by single hyphens');
    } else if (raw.values !== undefined && type !== null && !(type === 'list' && of === null)) p.add('field-not-allowed', at(where, 'values'), `input ${label} is not a choice or a list of words, so it has no values`, 'remove values, or make its type choice');
    if (type === 'list') {
      if (raw.multipleOf !== undefined) {
        if (typeof raw.multipleOf !== 'string' || !raw.multipleOf) invalid(p, where, 'multipleOf', raw.multipleOf, 'the name of a size input');
        else if (of !== 'size') p.add('field-not-allowed', at(where, 'multipleOf'), `input ${label} is not a list of sizes, so it has no multipleOf`, 'remove multipleOf, or make it a list of sizes');
        else multipleOf = raw.multipleOf;
      }
    } else if (type !== null) {
      for (const k of ['of', 'multipleOf']) if (raw[k] !== undefined) p.add('field-not-allowed', at(where, k), `input ${label} is not a list, so it has no ${k}`, `remove ${k}, or make its type list`);
    }
    // a number may declare its range, both ends inclusive, read as a step option's range (numberMisfit)
    const range: { min?: number; max?: number } = {};
    for (const k of ['min', 'max'] as const) {
      const bound = raw[k];
      if (bound === undefined || type === null) continue;
      if (type !== 'number') p.add('field-not-allowed', at(where, k), `input ${label} is not a number, so it has no ${k}`, `remove ${k}, or make its type number`);
      else if (typeof bound !== 'number' || !Number.isFinite(bound)) invalid(p, where, k, bound, 'a finite number');
      else range[k] = bound;
    }
    if (range.min !== undefined && range.max !== undefined && range.min > range.max) p.add('field-invalid', at(where, 'min'), `input ${label}: min ${range.min} is above max ${range.max}`, 'make min at most max');
    // an optional text input may say the value a run takes where none is given (a captured recipe's tool)
    let dflt: { default: string } | null = null;
    if (raw.default !== undefined && type !== null) {
      if (type !== 'text' || optional !== true) p.add('field-not-allowed', at(where, 'default'), `input ${label} is not an optional text input, so it has no default`, 'remove default, or make it an optional text input');
      else {
        const d = line(raw, 'default', where, p, LINE_LIMITS.summary);
        if (d !== null && !d.trim()) invalid(p, where, 'default', d, 'the text a run takes where none is given');
        else if (d !== null) dflt = { default: d };
      }
    }
    const display = type === null ? {} : parseDisplay(raw, where, label, type, range, p);
    if (name === null) return;
    if (type === null || summary === null || optional === null || (type === 'file' && kind === null) || (type === 'choice' && values === null) || (type === 'list' && of === null)) {
      known.brokenInputs.add(name);
      return;
    }
    out.push({ name, type, summary, optional, kind, values, ...(of !== null ? { of, multipleOf } : {}), ...range, ...(dflt ?? {}), ...display });
  });
  // the size input a list of sizes is a multiple of
  for (const input of out) {
    if (!input.multipleOf) continue;
    const base = out.find((i) => i.name === input.multipleOf);
    if (base?.type !== 'size' && !known.brokenInputs.has(input.multipleOf)) invalid(p, { field: `inputs.${input.name}` }, 'multipleOf', input.multipleOf, 'the name of a size input of the recipe');
  }
  return out;
}

/**
 * An input's display fields (recipe-file.mts InputDisplay), each optional: how the request sheet shows it, never what a
 * run does. A label is one line of one to three words; a tier `main` or `more`; a group `subject`, `size` or `look`; a
 * unit, a hint and an example one short line each; picks (a number's or a size's only) a list of quick values, each a
 * value or `{ "value", "word" }`, a number within the input's range, a size as WxH or one whole number for a square.
 */
function parseDisplay(raw: Record<string, unknown>, where: ProblemWhere, label: string, type: RecipeInputType, range: { min?: number; max?: number }, p: Problems): InputDisplay {
  const out: InputDisplay = {};
  const said = (k: 'label' | 'unit' | 'hint' | 'example', max: number) => (raw[k] === undefined ? undefined : line(raw, k, where, p, max) ?? undefined);
  const shown = said('label', LINE_LIMITS.label);
  if (shown !== undefined && (!shown.trim() || shown.trim().split(/\s+/).length > INPUT_LABEL_WORDS)) invalid(p, where, 'label', shown, `one to ${INPUT_LABEL_WORDS} words`);
  else if (shown !== undefined) out.label = shown.trim();
  for (const [k, one] of [['tier', ['main', 'more']], ['group', ['subject', 'size', 'look']]] as const) {
    const v = raw[k];
    if (v === undefined) continue;
    if (typeof v !== 'string' || !one.some((x) => x === v)) invalid(p, where, k, v, `one of ${one.join(', ')}`);
    else if (k === 'tier') out.tier = v === 'main' ? 'main' : 'more';
    else out.group = v === 'size' ? 'size' : v === 'look' ? 'look' : 'subject';
  }
  const unit = said('unit', LINE_LIMITS.unit);
  if (unit !== undefined) out.unit = unit;
  const hint = said('hint', LINE_LIMITS.hint);
  if (hint !== undefined) out.hint = hint;
  const example = said('example', LINE_LIMITS.example);
  if (example !== undefined) out.example = example;
  if (raw.picks === undefined) return out;
  if (type !== 'number' && type !== 'size') {
    p.add('field-not-allowed', at(where, 'picks'), `input ${label} is not a number or a size, so it has no picks`, 'remove picks, or make its type number or size');
    return out;
  }
  if (!Array.isArray(raw.picks) || !raw.picks.length || raw.picks.length > MAX_PICKS) {
    invalid(p, where, 'picks', raw.picks, `a list of one to ${MAX_PICKS} quick values`);
    return out;
  }
  const picks: InputPick[] = [];
  for (const item of raw.picks) {
    const v: unknown = isRecord(item) ? item.value : item;
    const word: unknown = isRecord(item) ? item.word : undefined;
    const value = type === 'number' ? (typeof v === 'number' && Number.isFinite(v) && numberMisfit({ type, ...range }, v) === null ? String(v) : null)
      : typeof v === 'number' && Number.isInteger(v) && v > 0 ? `${v}x${v}` : typeof v === 'string' && SIZE_RE.test(v) ? v : null;
    const wordOk = word === undefined || (typeof word === 'string' && word.trim() !== '' && word.length <= LINE_LIMITS.pick && !CONTROL_RE.test(word));
    if (value === null || !wordOk || (isRecord(item) && Object.keys(item).some((k) => k !== 'value' && k !== 'word'))) {
      invalid(p, where, 'picks', item, type === 'number' ? `a number${range.min !== undefined || range.max !== undefined ? ' in its range' : ''}, or { "value", "word" } with a word of at most ${LINE_LIMITS.pick} characters` : `a size as WxH or a whole number, or { "value", "word" } with a word of at most ${LINE_LIMITS.pick} characters`);
      return out;
    }
    picks.push({ value, word: typeof word === 'string' ? word.trim() : null });
  }
  out.picks = picks;
  return out;
}

function parseNeeds(v: unknown, where: ProblemWhere, p: Problems, agent: boolean): Record<string, string[]> {
  const out = bare<string[]>();
  if (v === undefined) return out;
  if (!isRecord(v)) {
    invalid(p, where, 'needs', v, 'an object of input to reference');
    return out;
  }
  for (const [port, refs] of Object.entries(v)) {
    if (!free(port, at(where, 'needs'), p)) continue;
    if (agent && !(NAME_RE.test(port) && port.length <= MAX_NAME)) {
      invalid(p, at(where, 'needs'), echo(port).slice(1, -1), port, 'a name of letters, digits and hyphens starting with a lower-case letter: what the agent is handed');
      continue;
    }
    if (typeof refs === 'string') out[port] = [refs];
    else if (Array.isArray(refs) && refs.length && refs.every((r) => typeof r === 'string')) out[port] = refs.filter((r) => typeof r === 'string');
    else invalid(p, at(where, 'needs'), port, refs, 'a reference, or a list of references');
  }
  return out;
}

/**
 * A step's rails: each a list of option names, an entry of which may be `{ "option", "label" }` instead: the option with
 * the short words a person reads for it (one line, at most LINE_LIMITS.label characters).
 */
function parseRail(v: unknown, where: ProblemWhere, p: Problems): { basic: string[]; advanced: string[]; labels?: Record<string, string> } {
  const basic: string[] = [];
  const advanced: string[] = [];
  const labels = bare<string>();
  const out: { basic: string[]; advanced: string[]; labels?: Record<string, string> } = { basic, advanced };
  if (v === undefined) return out;
  if (!isRecord(v)) {
    invalid(p, where, 'rail', v, 'an object with basic and advanced lists');
    return out;
  }
  const rw = at(where, 'rail');
  unknownFields(v, ['basic', 'advanced'], rw, 'a rail', p);
  for (const side of ['basic', 'advanced'] as const) {
    const list = v[side];
    if (list === undefined) continue;
    const entry = (x: unknown) => typeof x === 'string' || (isRecord(x) && typeof x.option === 'string' && typeof x.label === 'string' && Object.keys(x).length === 2);
    if (!Array.isArray(list) || !list.every(entry)) {
      invalid(p, rw, side, list, 'a list of option names, each a name or { "option": <name>, "label": <a few words> }');
      continue;
    }
    for (const x of list) {
      const name = typeof x === 'string' ? x : isRecord(x) && typeof x.option === 'string' ? x.option : null;
      if (name !== null && out[side].includes(name)) {
        p.add('rail-duplicate', rw, `${whereWords(where)}: option ${name} is named twice on the ${side} rail`, 'name it once');
        continue;
      }
      if (typeof x === 'string') {
        if (free(x, rw, p)) out[side].push(x);
      } else if (isRecord(x) && typeof x.option === 'string' && free(x.option, rw, p)) {
        out[side].push(x.option);
        const label = line(x, 'label', at(rw, `${side}.${x.option}`), p, LINE_LIMITS.label);
        if (label !== null) labels[x.option] = label;
      }
    }
  }
  if (Object.keys(labels).length) out.labels = labels;
  for (const name of basic.filter((n) => advanced.includes(n))) p.add('rail-duplicate', at(where, 'rail'), `${whereWords(where)}: option ${name} is on both rails`, 'put it on one rail');
  return out;
}

function parseRetry(v: unknown, where: ProblemWhere, p: Problems): Retry | null {
  if (!isRecord(v)) {
    invalid(p, where, 'retry', v, 'an object: { "max": N, "until": "<check step>" } or { "max": N, "on": [<error codes>], "set": {…} }');
    return null;
  }
  const w = at(where, 'retry');
  unknownFields(v, RETRY_FIELDS, w, 'a retry', p);
  let ok = true;
  if (!isInt(v.max) || v.max < 1 || v.max > MAX_RETRIES) {
    ok = false;
    if (v.max === undefined) missing(p, w, 'max', `how many more times at most (1 to ${MAX_RETRIES})`);
    else invalid(p, w, 'max', v.max, `a whole number from 1 to ${MAX_RETRIES}`);
  }
  const until = v.until === undefined ? null : typeof v.until === 'string' ? v.until : null;
  if (v.until !== undefined && until === null) {
    ok = false;
    invalid(p, w, 'until', v.until, 'the id of a check step');
  }
  let on: string[] | null = null;
  if (v.on !== undefined) {
    if (Array.isArray(v.on) && v.on.length && v.on.every((x) => typeof x === 'string' && CODE_RE.test(x) && x.length <= MAX_CODE)) on = v.on.filter((x) => typeof x === 'string');
    else {
      ok = false;
      invalid(p, w, 'on', v.on, 'a list of error codes (lower-case words joined by hyphens, as a command\'s error.code)');
    }
  }
  if (v.until === undefined && v.on === undefined) {
    ok = false;
    p.add('field-missing', w, `${whereWords(where)}: a retry needs until (a check step) or on (error codes)`, 'add "until": "<check step id>", or "on": [<error codes>]');
  }
  let set: Record<string, unknown> | null = null;
  if (v.set !== undefined) {
    if (!isRecord(v.set)) {
      ok = false;
      invalid(p, w, 'set', v.set, 'an object of option to value');
    } else if (v.on === undefined) {
      ok = false;
      p.add('field-not-allowed', at(w, 'set'), `${whereWords(where)}: set changes options for a retry on error codes, and this retry has no on`, 'add "on": [<error codes>], or remove set');
    } else {
      const s = bare<unknown>();
      for (const [k, x] of Object.entries(v.set)) if (free(k, at(w, 'set'), p)) s[k] = x;
      set = s;
    }
  }
  return ok && isInt(v.max) ? { max: v.max, until, on, set } : null;
}

function parseWhen(v: unknown, where: ProblemWhere, p: Problems): When | null {
  if (isRecord(v)) {
    const keys = Object.keys(v).sort().join(',');
    if (keys === 'given,input' && typeof v.input === 'string' && typeof v.given === 'boolean') return { input: v.input, given: v.given };
    if (keys === 'input,is' && typeof v.input === 'string') return { input: v.input, is: v.is };
    if (keys === 'outcome,step' && typeof v.step === 'string' && (v.outcome === 'pass' || v.outcome === 'fail')) return { step: v.step, outcome: v.outcome };
    const as = Array.isArray(v.as) ? v.as.filter((x): x is string => typeof x === 'string') : [];
    if (keys === 'as,runs' && typeof v.runs === 'string' && Array.isArray(v.as) && as.length > 0 && as.length === v.as.length) return { runs: v.runs, as };
  }
  invalid(p, where, 'when', v, '{ "input": <name>, "given": true | false }, { "input": <name>, "is": <value> }, { "step": <check id>, "outcome": "pass" | "fail" } or { "runs": <step with variants>, "as": [<variant ids>] }');
  return null;
}

function parseOutputs(v: unknown, where: ProblemWhere, p: Problems): AgentOutput[] | null {
  if (v === undefined || (Array.isArray(v) && v.length === 0)) {
    p.add('outputs-missing', at(where, 'outputs'), `${whereWords(where)} is agent work and declares no outputs`, 'add "outputs": [{ "name": "image", "kind": "image", "promises": { … } }]: what the agent hands in');
    return null;
  }
  if (!Array.isArray(v)) {
    invalid(p, where, 'outputs', v, 'a list of outputs');
    return null;
  }
  const out: AgentOutput[] = [];
  let ok = true;
  v.forEach((raw, i) => {
    const label = isRecord(raw) && typeof raw.name === 'string' && NAME_RE.test(raw.name) ? raw.name : String(i + 1);
    const w = at(where, `outputs.${label}`);
    if (!isRecord(raw)) {
      ok = false;
      return invalid(p, where, `outputs.${i + 1}`, raw, 'an object');
    }
    unknownFields(raw, OUTPUT_FIELDS, w, 'an output', p);
    const name = text(raw, 'name', w, p);
    const kind = portKindOf(raw.kind);
    if (raw.kind === undefined) missing(p, w, 'kind', `one of ${PORT_KINDS.join(', ')}`);
    else if (kind === null) invalid(p, w, 'kind', raw.kind, `one of ${PORT_KINDS.join(', ')}`);
    const list = flag(raw, 'list', w, p);
    const optional = flag(raw, 'optional', w, p);
    if (name !== null && !nameOk(name, w, 'name', p)) {
      ok = false;
      return;
    }
    if (name !== null && out.some((o) => o.name === name)) {
      ok = false;
      return p.add('field-invalid', w, `${whereWords(where)} declares two outputs called ${name}`, 'give each output its own name');
    }
    if (name === null || kind === null || list === null || optional === null) {
      ok = false;
      return;
    }
    out.push({ name, kind, list, optional, promises: factMap(raw.promises, kind, w, p) });
  });
  return ok ? out : null;
}

/** A step's or a variant's body: what it runs. Null when its kind is missing, unknown or not supported yet. */
function parseBody(raw: Record<string, unknown>, where: ProblemWhere, p: Problems, variantOnly: boolean): StepBody | null {
  const kindRaw = raw.kind;
  if (kindRaw === undefined) {
    missing(p, where, 'kind', `one of ${BODY_KINDS.join(', ')}`);
    return null;
  }
  if (kindRaw === 'use') {
    p.add('field-invalid', at(where, 'kind'), `${whereWords(where)}: a variant is a tool or agent step, not a use step`, 'make the use step a step of its own');
    return null;
  }
  if (typeof kindRaw === 'string' && Object.hasOwn(LATER_KINDS, kindRaw)) {
    p.add(LATER_KINDS[kindRaw], at(where, 'kind'), `${whereWords(where)} is a ${kindRaw} step (a step that runs a desktop app), which recipes do not support yet`, 'do the work with tool, check, service, agent and choose steps for now');
    return null;
  }
  const kind = BODY_KINDS.find((k) => k === kindRaw) ?? null;
  if (kind === null) {
    invalid(p, where, 'kind', kindRaw, `one of ${BODY_KINDS.join(', ')}`);
    return null;
  }
  if (variantOnly && kind !== 'tool' && kind !== 'agent' && kind !== 'service') {
    p.add('field-invalid', at(where, 'kind'), `${whereWords(where)}: a variant is a tool, service or agent step, not a ${kind}`, `make the ${kind} a step of its own`);
    return null;
  }
  const allowed = KIND_FIELDS[kind];
  for (const k of Object.keys(raw)) {
    if (BODY_FIELDS.includes(k) && !allowed.includes(k)) p.add('field-not-allowed', at(where, k), `${whereWords(where)} is a ${kind} step, which has no ${k}`, `remove ${k}; a ${kind} step takes ${allowed.filter((f) => f !== 'kind').join(', ')}`);
  }
  const body: StepBody = { kind, type: null, instructions: null, outputs: null, from: null, needs: bare<string[]>(), with: bare<unknown>(), rail: { basic: [], advanced: [] }, takes: null, retry: null };
  if (allowed.includes('type')) body.type = text(raw, 'type', where, p);
  // a service step's operation reference is kept where a tool's type is (contracts.mts)
  if (kind === 'service') body.type = text(raw, 'operation', where, p);
  if (kind === 'agent') {
    const ins = raw.instructions;
    if (typeof ins === 'string' && ins) body.instructions = ins;
    else p.add('instructions-missing', at(where, 'instructions'), `${whereWords(where)} is agent work and names no instructions`, 'add "instructions": "prompts/<file>": the text the agent follows');
    body.outputs = parseOutputs(raw.outputs, where, p);
    // the host tool agent work needs: a capability id, ready only when the host has it registered (recipes/variants.mts)
    if (raw.tool !== undefined) {
      if (typeof raw.tool === 'string' && TOOL_RE.test(raw.tool)) body.tool = raw.tool;
      else invalid(p, where, 'tool', raw.tool, 'a capability id, <provider>.<name> (blender.mcp)');
    }
  }
  if (kind === 'choose') body.from = text(raw, 'from', where, p);
  if (allowed.includes('needs')) body.needs = parseNeeds(raw.needs, where, p, kind === 'agent');
  if (allowed.includes('with')) {
    if (raw.with !== undefined && !isRecord(raw.with)) invalid(p, where, 'with', raw.with, 'an object of option to value');
    else if (isRecord(raw.with)) for (const [k, x] of Object.entries(raw.with)) if (free(k, at(where, 'with'), p)) body.with[k] = x;
  }
  if (allowed.includes('rail')) body.rail = parseRail(raw.rail, where, p);
  if (allowed.includes('takes') && raw.takes !== undefined) {
    if (isInt(raw.takes) && raw.takes >= 1 && raw.takes <= MAX_TAKES) body.takes = raw.takes;
    else invalid(p, where, 'takes', raw.takes, `a whole number from 1 to ${MAX_TAKES}`);
  }
  if (allowed.includes('retry') && raw.retry !== undefined) body.retry = parseRetry(raw.retry, where, p);
  return body;
}

/** A use step's recipe and bindings as written (each binding is checked against the recipe it uses by checkWritten). */
function parseUse(raw: Record<string, unknown>, where: ProblemWhere, p: Problems): UseSpec | null {
  const id = raw.recipe;
  if (id === undefined) {
    missing(p, where, 'recipe', 'the id of the recipe the step runs');
    return null;
  }
  if (typeof id !== 'string' || !isRecipeId(id)) {
    invalid(p, where, 'recipe', id, 'a recipe id');
    return null;
  }
  const inputs = bare<unknown>();
  if (raw.inputs !== undefined && !isRecord(raw.inputs)) {
    invalid(p, where, 'inputs', raw.inputs, 'an object of the recipe\'s input to what it is bound to');
    return null;
  }
  if (isRecord(raw.inputs)) for (const [k, v] of Object.entries(raw.inputs)) if (free(k, at(where, 'inputs'), p)) inputs[k] = v;
  return { recipe: id, inputs };
}

function parseStep(raw: unknown, i: number, ids: Set<string>, p: Problems, known: Known): RecipeStep | null {
  if (!isRecord(raw)) {
    invalid(p, {}, `steps.${i + 1}`, raw, 'an object');
    return null;
  }
  const idRaw = raw.id;
  if (typeof idRaw !== 'string') {
    if (idRaw === undefined) missing(p, { field: `steps.${i + 1}` }, 'id', 'the step\'s id');
    else invalid(p, { field: `steps.${i + 1}` }, 'id', idRaw, 'a step id');
    return null;
  }
  if (reservedName(idRaw)) {
    free(idRaw, { field: `steps.${i + 1}.id` }, p);
    return null;
  }
  if (!isRecipeId(idRaw, MAX_STEP_ID)) {
    p.add('id-invalid', { field: `steps.${i + 1}.id` }, `${echo(idRaw)} is not a step id: lower-case letters, digits and hyphens, starting with a letter, at most ${MAX_STEP_ID}`, 'rename the step');
    return null;
  }
  const where: ProblemWhere = { step: idRaw };
  if (ids.has(idRaw)) {
    p.add('step-duplicate', at(where, 'id'), `two steps are called ${idRaw}`, 'give each step its own id');
    return null;
  }
  ids.add(idRaw);
  unknownFields(raw, [...STEP_FIELDS, ...BODY_FIELDS], where, 'a step', p);
  const stage = line(raw, 'stage', where, p, LINE_LIMITS.stage) ?? '';
  const title = line(raw, 'title', where, p, LINE_LIMITS.title) ?? '';
  const step: RecipeStep = { id: idRaw, stage, title, when: null, body: null, variants: null };
  // each: the list input whose every item the step runs for (its group: the steps of that list, standing together)
  if (raw.each !== undefined) {
    const m = typeof raw.each === 'string' ? /^\$input\.([a-z][A-Za-z0-9-]*)$/.exec(raw.each) : null;
    if (m) step.each = m[1];
    else p.add('each-not-list', at(where, 'each'), `step ${idRaw}: each is ${echo(raw.each)}, and a step runs for each item of a list input only`, 'write "each": "$input.<list input>"; each over a step\'s output is not supported yet');
  }
  // a use step: another recipe, its inputs bound here (checkWritten finds and checks the recipe)
  // skip: how a run that skips the step passes through it, each output to a reference (checkWiring checks them)
  if (raw.skip !== undefined) {
    if (!isRecord(raw.skip) || !Object.keys(raw.skip).length || Object.values(raw.skip).some((v) => typeof v !== 'string')) invalid(p, where, 'skip', raw.skip, 'an object of each output the step makes to the reference read in its place: { "<output>": "$step.<id>.<output>" | "$input.<name>" }');
    else {
      const pass = bare<string>();
      for (const [k, v] of Object.entries(raw.skip)) if (free(k, at(where, 'skip'), p) && typeof v === 'string') pass[k] = v;
      step.skip = pass;
    }
  }
  if (raw.kind === 'use' && raw.variants === undefined) {
    for (const k of BODY_FIELDS) if (raw[k] !== undefined && !USE_FIELDS.includes(k)) p.add('field-not-allowed', at(where, k), `step ${idRaw} is a use step, which has no ${k}`, `remove ${k}; a use step takes recipe and inputs`);
    if (raw.when !== undefined) p.add('use-when', at(where, 'when'), `step ${idRaw} is a use step, and a use step has no when: its recipe's steps decide what runs`, 'remove when; put the condition on the steps of the recipe it uses');
    if (raw.skip !== undefined) p.add('field-not-allowed', at(where, 'skip'), `step ${idRaw} is a use step, which has no skip: its recipe's steps say how a run passes through them`, 'remove skip; put it on the steps of the recipe it uses');
    const use = parseUse(raw, where, p);
    if (use) step.use = use;
    else known.brokenSteps.add(idRaw);
    return step;
  }
  step.when = raw.when === undefined ? null : parseWhen(raw.when, where, p);
  if (raw.variants === undefined) {
    step.body = parseBody(raw, where, p, false);
    if (!step.body) known.brokenSteps.add(idRaw);
    return step;
  }
  for (const k of BODY_FIELDS) {
    if (raw[k] !== undefined) p.add('field-not-allowed', at(where, k), `step ${idRaw} has variants, so ${k} goes in each variant`, `move ${k} into the variants`);
  }
  if (!Array.isArray(raw.variants) || raw.variants.length === 0) {
    invalid(p, where, 'variants', raw.variants, 'a list of at least one variant');
    known.brokenSteps.add(idRaw);
    return step;
  }
  const variants: Variant[] = [];
  const ids2: string[] = [];
  raw.variants.forEach((v, j) => {
    if (!isRecord(v)) return invalid(p, where, `variants.${j + 1}`, v, 'an object');
    if (typeof v.id === 'string' && reservedName(v.id)) return free(v.id, at(where, `variants.${j + 1}.id`), p);
    if (typeof v.id !== 'string' || !isRecipeId(v.id, MAX_STEP_ID)) return p.add('id-invalid', at(where, `variants.${j + 1}.id`), `step ${idRaw}: variant ${j + 1} has no id of lower-case letters, digits and hyphens (at most ${MAX_STEP_ID})`, 'give the variant an id, such as "image" or "drawn"');
    const vw: ProblemWhere = { step: idRaw, variant: v.id };
    if (ids2.includes(v.id)) return p.add('variant-duplicate', vw, `step ${idRaw} has two variants called ${v.id}`, 'give each variant its own id');
    ids2.push(v.id);
    unknownFields(v, ['id', 'candidate', ...BODY_FIELDS], vw, 'a variant', p);
    const body = parseBody(v, vw, p, true);
    // a variant the recipe marks as not proven by a live run yet (recipes/variants.mts candidateBody); a step has no such field
    if (body && v.candidate !== undefined) {
      if (v.candidate === true) body.candidate = true;
      else invalid(p, vw, 'candidate', v.candidate, 'true, or leave it out');
    }
    if (body) variants.push({ ...body, id: v.id });
  });
  known.variantIds.set(idRaw, ids2);
  if (variants.length === raw.variants.length) step.variants = variants;
  else known.brokenSteps.add(idRaw);
  return step;
}

/**
 * A part's suffix: one or more extensions, each a dot and lower-case letters, digits, `_` or `-` (no path separator, no
 * `..`, no name of its own: the result's path gives the name), at most MAX_SUFFIX characters. Lower case, so two suffixes
 * that a file system which folds case reads as one are one.
 */
const SUFFIX_RE = /^(\.[a-z0-9][a-z0-9_-]*)+$/;
const MAX_SUFFIX = 32;

/** One entry of a result's `parts`: a reference (the short form), `{ from, suffix }` (the long form); `shape` when it is neither, `refused` when its problem was said. */
function partOfJson(x: unknown, label: string, where: ProblemWhere, p: Problems): ResultPart | 'shape' | 'refused' {
  if (typeof x === 'string') return x ? { from: x, suffix: null } : 'shape';
  if (!isRecord(x) || typeof x.from !== 'string' || !x.from) return 'shape';
  const before = p.list.length;
  unknownFields(x, ['from', 'suffix'], where, 'a part', p);
  const s = x.suffix;
  if (s === undefined) p.add('field-missing', where, `result ${label}: part ${x.from} is written long and has no suffix`, 'add "suffix": ".<ext>", the end its file ships with in place of the result\'s extension (".anim.json"), or write the part as its reference alone');
  else if (typeof s !== 'string' || s.length > MAX_SUFFIX || !SUFFIX_RE.test(s)) p.add('part-suffix', at(where, 'suffix'), `result ${label}: part ${x.from} has the suffix ${echo(s)}, and a suffix is one or more extensions of lower-case letters, digits, _ or -, each after a dot (at most ${MAX_SUFFIX} characters)`, 'give a suffix such as ".anim.json": it replaces the result\'s extension, beside the result');
  return p.list.length === before && typeof s === 'string' ? { from: x.from, suffix: s } : 'refused';
}

function parseResults(v: unknown, p: Problems): RecipeResult[] {
  if (!Array.isArray(v) || v.length === 0) {
    if (v === undefined || Array.isArray(v)) p.add('results-missing', { field: 'results' }, 'the recipe names no result', 'add "results": [{ "name": "sprite", "from": "$step.<id>.<output>" }]: what a run hands back');
    else invalid(p, {}, 'results', v, 'a list of results');
    return [];
  }
  const out: RecipeResult[] = [];
  v.forEach((raw, i) => {
    const label = isRecord(raw) && typeof raw.name === 'string' && NAME_RE.test(raw.name) ? raw.name : String(i + 1);
    const where: ProblemWhere = { field: `results.${label}` };
    if (!isRecord(raw)) return invalid(p, {}, `results.${i + 1}`, raw, 'an object');
    unknownFields(raw, RESULT_FIELDS, where, 'a result', p);
    const name = text(raw, 'name', where, p);
    if (name !== null && !nameOk(name, where, 'name', p)) return;
    if (name !== null && out.some((r) => r.name === name)) return p.add('result-duplicate', where, `two results are called ${name}`, 'give each result its own name');
    const f = raw.from;
    let refs: string[] | null = null;
    if (typeof f === 'string' && f) refs = [f];
    else if (Array.isArray(f) && f.length && f.every((x) => typeof x === 'string' && x)) refs = f.filter((x) => typeof x === 'string');
    else if (f === undefined) missing(p, where, 'from', '"$step.<id>.<output>", or a list of them (the first that resolves)');
    else invalid(p, where, 'from', f, 'a reference, or a list of references');
    // parts: other outputs of the same step, shipped beside it; `from` is then one reference. A part written long,
    // { from, suffix }, is an output of any step, shipped with the suffix in place of the result's extension
    let parts: ResultPart[] | undefined;
    if (raw.parts !== undefined) {
      const read = Array.isArray(raw.parts) && raw.parts.length ? raw.parts.map((x) => partOfJson(x, label, at(where, 'parts'), p)) : null;
      if (read === null || read.includes('shape')) invalid(p, where, 'parts', raw.parts, 'a list of references to other outputs of the step the result comes from, or of { "from": "$step.<id>.<output>", "suffix": ".<ext>" }');
      else if (refs !== null && refs.length !== 1) p.add('part-invalid', at(where, 'parts'), `result ${label} has parts, and comes from ${refs.length} references: a result with parts comes from one step`, 'give from one reference, "$step.<id>.<output>"');
      else if (!read.includes('refused')) parts = read.flatMap((x) => (typeof x === 'string' ? [] : [x]));
    }
    if (name !== null && refs !== null) out.push({ name, from: refs[0], refs, ...(parts ? { parts } : {}) });
  });
  return out;
}

/** recipe.json as a Recipe, or null when it is not one at all (its problems pushed). */
function parseRecipe(folder: RecipeFolder, p: Problems, known: Known): Recipe | null {
  const v = folder.json;
  if (v === undefined) return null;
  const file = `${folder.shown}/recipe.json`;
  const before = p.list.length;
  if (!isRecord(v)) {
    p.add('field-invalid', { file }, 'recipe.json is not an object', 'write the recipe as one JSON object: { "schema": 1, "id": …, "steps": […] }');
    return null;
  }
  unknownFields(v, RECIPE_FIELDS, {}, 'a recipe', p);
  if (v.schema !== 1) {
    if (v.schema === undefined) missing(p, {}, 'schema', '1');
    else invalid(p, {}, 'schema', v.schema, '1 (the only recipe schema there is)');
  }
  const id = text(v, 'id', {}, p);
  if (id !== null && reservedName(id)) free(id, { field: 'id' }, p);
  else if (id !== null && !isRecipeId(id)) p.add('id-invalid', { field: 'id' }, `${echo(id)} is not a recipe id: lower-case letters, digits and hyphens, starting with a letter, at most ${MAX_RECIPE_ID}`, 'change the id (and its folder\'s name)');
  else if (id !== null && id !== folder.id) p.add('id-folder', { field: 'id' }, `the recipe's id is ${id}, and its folder is called ${echo(folder.id)}`, 'make them one: the id is the folder\'s name');
  const revision = isInt(v.revision) && v.revision >= 1 ? v.revision : null;
  if (revision === null) {
    if (v.revision === undefined) missing(p, {}, 'revision', '1 (a whole number you raise on a change that can change a result)');
    else invalid(p, {}, 'revision', v.revision, 'a whole number of at least 1');
  }
  const title = line(v, 'title', {}, p, LINE_LIMITS.title);
  const summary = line(v, 'summary', {}, p, LINE_LIMITS.summary);
  let makes: Recipe['makes'] | null = null;
  if (isRecord(v.makes)) {
    unknownFields(v.makes, ['kind', 'what'], { field: 'makes' }, 'makes', p);
    const kind = portKindOf(v.makes.kind);
    const what = line(v.makes, 'what', { field: 'makes' }, p, LINE_LIMITS.what);
    if (kind === null) invalid(p, { field: 'makes' }, 'kind', v.makes.kind, `one of ${PORT_KINDS.join(', ')}`);
    if (kind !== null && what !== null) makes = { kind, what };
  } else if (v.makes === undefined) missing(p, {}, 'makes', '{ "kind": "image", "what": "<what it makes, in words>" }');
  else invalid(p, {}, 'makes', v.makes, '{ "kind", "what" }');
  let from: string | null = null;
  if (v.from !== undefined && v.from !== null) {
    if (typeof v.from === 'string' && FROM_RE.test(v.from)) from = v.from;
    else invalid(p, {}, 'from', v.from, 'null, or the recipe and revision it was copied from ("sprite@1")');
  }
  // what recipe capture drafted it from: the asset (a project path) and the receipts it walked (run ids)
  let captured: Recipe['captured'];
  if (v.captured !== undefined) {
    const c = v.captured;
    if (isRecord(c) && Object.keys(c).every((k) => k === 'asset' || k === 'receipts') && isProjectPath(c.asset) && c.asset.length <= 400 && Array.isArray(c.receipts) && c.receipts.length <= 64 && c.receipts.every((r) => typeof r === 'string' && RUN_ID_RE.test(r))) captured = { asset: c.asset, receipts: c.receipts.map(String) };
    else invalid(p, {}, 'captured', c, '{ "asset": "<the project path it was captured from>", "receipts": ["<run id>", …] }, as recipe capture writes it');
  }
  const inputs = parseInputs(v.inputs, p, known);
  const steps: RecipeStep[] = [];
  if (!Array.isArray(v.steps) || v.steps.length === 0) {
    if (v.steps === undefined || Array.isArray(v.steps)) missing(p, {}, 'steps', 'the list of its steps, in order');
    else invalid(p, {}, 'steps', v.steps, 'a list of steps');
  } else {
    const ids = new Set<string>();
    v.steps.forEach((raw, i) => {
      const s = parseStep(raw, i, ids, p, known);
      if (s) steps.push(s);
    });
  }
  const results = parseResults(v.results, p);
  const stageTitles = parseStageTitles(v.stageTitles, steps, p);
  for (const q of p.list.slice(before)) q.where = { file, ...q.where };
  if (id === null || revision === null || title === null || summary === null || makes === null) return null;
  return { schema: 1, id, revision, title, makes, summary, from, inputs, steps, results, ...(stageTitles ? { stageTitles } : {}), ...(captured ? { captured } : {}) };
}

/**
 * The names the recipe's stages are shown by (`stageTitles`: a stage's word to its title, a line as short as a stage),
 * or undefined with none. Each names a stage a step of the recipe has: runs, receipts and the river still match stages
 * by their word, and a title only changes what a person reads.
 */
function parseStageTitles(v: unknown, steps: readonly RecipeStep[], p: Problems): Record<string, string> | undefined {
  if (v === undefined) return undefined;
  if (!isRecord(v)) {
    invalid(p, {}, 'stageTitles', v, '{ "<stage>": "<the name it is shown by>" }');
    return undefined;
  }
  const stages = new Set(steps.map((s) => s.stage));
  const out = bare<string>();
  for (const word of Object.keys(v)) {
    const where = { field: 'stageTitles' };
    const title = line(v, word, where, p, LINE_LIMITS.stage);
    if (!stages.has(word)) p.add('stage-unknown', at(where, echo(word).slice(1, -1)), `stageTitles names stage ${echo(word)}, and no step of the recipe is in it`, `name one of its stages: ${[...stages].join(', ')}`);
    else if (title !== null) out[word] = title;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * A recipe.json as read, not checked (a page showing the recipe found now): its stage words and the titles it gives
 * them, each a line as short as a stage for a stage a step has (anything else left out); null for no steps.
 */
export function stageTitlesRead(v: unknown): { stages: Set<string>; titles: Map<string, string> } | null {
  if (!isRecord(v) || !Array.isArray(v.steps)) return null;
  const stages = new Set(v.steps.flatMap((s) => (isRecord(s) && typeof s.stage === 'string' ? [s.stage] : [])));
  const titles = new Map<string, string>();
  if (isRecord(v.stageTitles)) {
    for (const [word, t] of Object.entries(v.stageTitles)) {
      if (stages.has(word) && typeof t === 'string' && t.trim() && t.length <= LINE_LIMITS.stage && !CONTROL_RE.test(t)) titles.set(word, t);
    }
  }
  return { stages, titles };
}

function parsePresets(folder: RecipeFolder, p: Problems): Preset[] {
  const out: Preset[] = [];
  for (const f of folder.presets.values()) {
    const where: ProblemWhere = { file: f.file, preset: f.name };
    if (!isRecord(f.json)) {
      p.add('field-invalid', where, `preset ${f.name} is not an object`, 'write the preset as { "name", "summary", "variants": {…}, "set": {…} }');
      continue;
    }
    unknownFields(f.json, PRESET_FIELDS, where, 'a preset', p);
    const name = text(f.json, 'name', where, p);
    if (name !== null && name !== f.name) p.add('preset-name-mismatch', at(where, 'name'), `preset ${f.name} calls itself ${echo(name)}, and its file is ${f.name}.json`, `make them one: "name": "${f.name}"`);
    const summary = line(f.json, 'summary', where, p, LINE_LIMITS.summary) ?? '';
    // its short name, optional: one line of one to three words, as an input's label
    const named = f.json.title === undefined ? null : line(f.json, 'title', where, p, LINE_LIMITS.label);
    let title: string | null = null;
    if (named !== null && (!named.trim() || named.trim().split(/\s+/).length > INPUT_LABEL_WORDS)) invalid(p, where, 'title', named, `one to ${INPUT_LABEL_WORDS} words`);
    else if (named !== null) title = named.trim();
    const variants = bare<string>();
    if (f.json.variants !== undefined) {
      if (isRecord(f.json.variants) && Object.values(f.json.variants).every((x) => typeof x === 'string')) {
        for (const [k, x] of Object.entries(f.json.variants)) if (typeof x === 'string' && free(k, at(where, 'variants'), p)) variants[k] = x;
      } else invalid(p, where, 'variants', f.json.variants, 'an object of step to variant id');
    }
    const set = bare<unknown>();
    if (f.json.set !== undefined) {
      if (isRecord(f.json.set)) {
        for (const [k, x] of Object.entries(f.json.set)) if (k.split('.').every((part) => free(part, at(where, 'set'), p))) set[k] = x;
      } else invalid(p, where, 'set', f.json.set, 'an object of "<step>.<option>" to value');
    }
    out.push({ name: f.name, title, summary, variants, set, source: f.source, file: f.file });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// ------------------------------------------------------------------------------------------------- wiring

/** A file an output makes, for kinds and facts: the type's output or the agent's declared one. */
type Made = { name: string; kind: PortKind; list?: boolean; promises?: Readonly<Record<string, PromiseValue>> };
/** What a reference resolves to: a recipe input, a brought file, or the outputs (one per variant) of a step. */
type Source = { kind: 'input'; input: RecipeInput } | { kind: 'made'; step: string; made: Array<{ variant: string | null; out: Made; with: Readonly<Record<string, unknown>> }> };
type Edge = { from: string; to: string; field: string };

class Wiring {
  recipe: Recipe;
  folder: RecipeFolder;
  p: Problems;
  known: Known;
  order = new Map<string, number>();
  steps = new Map<string, RecipeStep>();
  inputs = new Map<string, RecipeInput>();
  edges: Edge[] = [];
  /** Outputs used by a reference, a choose or a result, per step: each variant must make them. */
  used = new Map<string, Set<string>>();
  /** Direct reads of a step's output (not through a choose): `<step>.<output>` to where each one is. */
  direct = new Map<string, ProblemWhere[]>();
  checkedPrompts = new Set<string>();
  /** The operations a service step names (the cards, or a run's pins), each looked up once. */
  operations: OperationLookup;

  constructor(recipe: Recipe, folder: RecipeFolder, p: Problems, known: Known, operations: OperationLookup) {
    this.recipe = recipe;
    this.folder = folder;
    this.p = p;
    this.known = known;
    const seen = new Map<string, ReturnType<OperationLookup>>();
    this.operations = (ref) => {
      const hit = seen.get(ref) ?? operations(ref);
      seen.set(ref, hit);
      return hit;
    };
    recipe.steps.forEach((s, i) => {
      this.order.set(s.id, i);
      this.steps.set(s.id, s);
    });
    for (const input of recipe.inputs) this.inputs.set(input.name, input);
  }

  /** The registered type of a tool or check body, a service step's operation, or null (its problem pushed once, by checkBody). */
  typeOf(body: StepBody): StepType | null {
    if (body.kind === 'service') return contractOf(body, { operations: this.operations });
    const t = body.type === null ? null : stepType(body.type);
    if (!t) return null;
    return (body.kind === 'tool' && t.kind === 'tool') || (body.kind === 'check' && t.kind === 'check') ? t : null;
  }

  madeBy(body: StepBody): readonly Made[] {
    return outputsOf(body, { operations: this.operations });
  }

  /** Whether every body of a step parsed, so a missing output is a real absence. */
  whole(s: RecipeStep): boolean {
    const bodies = bodiesOf(s);
    return bodies.length > 0 && bodies.every(({ body }) => ((body.kind !== 'tool' && body.kind !== 'service') || this.typeOf(body) !== null) && (body.kind !== 'agent' || body.outputs !== null));
  }

  use(step: string, output: string) {
    const set = this.used.get(step) ?? new Set<string>();
    set.add(output);
    this.used.set(step, set);
  }

  /** The outputs of a step named `name`, one per variant that makes it, with the options that variant gives. */
  made(s: RecipeStep, name: string): Array<{ variant: string | null; out: Made; with: Readonly<Record<string, unknown>> }> {
    return bodiesOf(s).flatMap(({ body, variant }) => this.madeBy(body).filter((m) => m.name === name).map((out) => ({ variant, out, with: body.with })));
  }

  /** A reference that names an input, a step or an output with nothing more to say (it did not parse). */
  quiet(ref: string): boolean {
    const r = parseRef(ref);
    if (r?.kind === 'input') return this.known.brokenInputs.has(r.name);
    if (r?.kind === 'step') return this.known.brokenSteps.has(r.step);
    return false;
  }

  /**
   * A reference resolved, or null with its problem. `from` is the step it is in (null for a result); `where` the field.
   * A step it names becomes an edge.
   */
  resolve(ref: string, from: string | null, where: ProblemWhere): Source | null {
    const p = this.p;
    const r = parseRef(ref);
    if (!r) {
      p.add('ref-invalid', where, `${echo(ref)} is not a reference`, 'write "$input.<name>", "$step.<id>.<output>" or "$step.<choose id>"');
      return null;
    }
    if (r.kind === 'input') {
      if (from === null) {
        p.add('ref-invalid', where, `a result cannot be a recipe input (${ref})`, 'name the step output the result is: "$step.<id>.<output>"');
        return null;
      }
      const input = this.inputs.get(r.name);
      if (!input) {
        if (!this.quiet(ref)) p.add('input-unknown', where, `${ref} names no input of the recipe`, this.recipe.inputs.length ? `name one of ${this.recipe.inputs.map((i) => i.name).join(', ')}, or add the input` : 'add the input to "inputs"');
        return null;
      }
      return { kind: 'input', input };
    }
    const target = this.steps.get(r.step);
    if (!target) {
      if (!this.quiet(ref)) p.add('step-unknown', where, `${ref} names no step of the recipe`, `name one of ${this.recipe.steps.map((s) => s.id).join(', ')}`);
      return null;
    }
    if (from !== null) this.edges.push({ from, to: r.step, field: where.field ?? '' });
    if (r.output === null) {
      if (!bodiesOf(target).length) return null;
      if (target.body?.kind !== 'choose') {
        p.add('ref-not-choose', where, `${ref} names step ${r.step} without an output, and only a choose step is named that way (it is the take it picked)`, `write "$step.${r.step}.<output>"${this.makesList(target)}`);
        return null;
      }
      const cs = chooseSource(this.recipe, target.id, { operations: this.operations });
      const src = cs ? this.steps.get(cs.step) : undefined;
      if (!cs || !src || !this.whole(src)) return null;
      return { kind: 'made', step: src.id, made: this.made(src, cs.output) };
    }
    if (!this.whole(target)) return null;
    const made = this.made(target, r.output);
    if (!made.length) {
      const kind = target.body?.kind;
      const why = kind === 'choose' ? `step ${r.step} is a choose: "$step.${r.step}" is the take it picked` : kind === 'check' ? `step ${r.step} is a check, which makes no output` : `step ${r.step} makes no output called ${r.output}`;
      p.add('output-unknown', where, `${ref}: ${why}`, kind === 'choose' ? `write "$step.${r.step}"` : `name an output it makes${this.makesList(target)}`);
      return null;
    }
    this.use(r.step, r.output);
    const key = `${r.step}.${r.output}`;
    this.direct.set(key, [...(this.direct.get(key) ?? []), where]);
    return { kind: 'made', step: r.step, made };
  }

  makesList(s: RecipeStep): string {
    const names = [...new Set(bodiesOf(s).flatMap(({ body }) => this.madeBy(body).map((m) => m.name)))];
    return names.length ? ` (it makes ${names.join(', ')})` : '';
  }

  /** A prompt file named by `{ "text": … }` or an agent's instructions: it exists, and fills only text-like recipe inputs. */
  prompt(file: string, where: ProblemWhere, code: 'prompt-missing' | 'instructions-missing') {
    const textOf = PROMPT_NAME_RE.test(file) ? this.folder.prompts.get(file) : undefined;
    if (textOf === undefined) {
      const have = [...this.folder.prompts.keys()];
      this.p.add(code, where, `${whereWords(where)}: ${echo(file)} is not a file in the recipe's prompts/ folder`, have.length ? `name one of ${have.join(', ')}, or add the file` : `add the file to ${this.folder.shown}/prompts/`);
      return;
    }
    if (this.checkedPrompts.has(file)) return;
    this.checkedPrompts.add(file);
    const pw: ProblemWhere = { file: `${this.folder.shown}/${file}` };
    for (const name of placeholders(textOf)) {
      const input = this.inputs.get(name);
      if (this.known.brokenInputs.has(name)) continue;
      if (!input) this.p.add('placeholder-unknown', pw, `${file} fills in {{${echo(name).slice(1, -1)}}}, which is no input of the recipe`, `name one of ${this.recipe.inputs.map((i) => i.name).join(', ') || '(no inputs)'}, or add the input`);
      else if (!TEXT_LIKE.includes(input.type)) this.p.add('placeholder-not-text', pw, `${file} fills in {{${name}}}, and input ${name} is ${input.type === 'file' ? 'a file' : input.type}, which is no text to put in a prompt`, `name an input of type ${TEXT_LIKE.join(', ')}; a file reaches a step through its needs`);
    }
  }

  /** An option's value: a literal of its type, null (the type's default), `$input.<name>` of a fitting type, or a prompt file for a text option. */
  value(opt: { name: string; type: OptionType | RecipeInputType; values?: readonly string[]; pattern?: string }, v: unknown, where: ProblemWhere) {
    const p = this.p;
    if (v === null) return;
    // a group's item is written in before the wiring is checked: one left is outside every group
    if (v === ITEM_REF) {
      p.add('item-outside', where, `${whereWords(where)}: ${ITEM_REF} is the item of a group's list, and step ${where.step ?? ''} runs for no list`, 'give the value itself or "$input.<name>", or make the step run for each item of a list ("each": "$input.<list>")');
      return;
    }
    if (typeof v === 'string' && v.startsWith('$')) {
      const r = parseRef(v);
      if (r?.kind !== 'input') {
        p.add('ref-invalid', where, `${echo(v)}: an option takes a value or "$input.<name>"`, 'give the value itself, or "$input.<name>"');
        return;
      }
      const input = this.inputs.get(r.name);
      if (!input) {
        if (!this.known.brokenInputs.has(r.name)) p.add('input-unknown', where, `${v} names no input of the recipe`, this.recipe.inputs.length ? `name one of ${this.recipe.inputs.map((i) => i.name).join(', ')}, or add the input` : 'add the input to "inputs"');
        return;
      }
      // a list of words reaches a json option whole (model.pack's clip names from the roles a recipe is given; a service
      // step's list option is json too, and the operation's own rule holds its items)
      const fits = input.type === opt.type || (input.type === 'choice' && opt.type === 'text') || (input.type === 'list' && opt.type === 'json');
      if (!fits) p.add('ref-type-mismatch', where, `${whereWords(where)}: option ${opt.name} is ${opt.type}, and input ${input.name} is ${input.type}`, input.type === 'file' ? 'a file reaches a step through its needs, not an option' : `bind an input of type ${opt.type}, or give the value itself`);
      else if (input.type === 'choice' && opt.type === 'choice') {
        const extra = (input.values ?? []).filter((x) => !(opt.values ?? []).includes(x));
        if (extra.length) p.add('ref-type-mismatch', where, `${whereWords(where)}: input ${input.name} may be ${extra.join(', ')}, which option ${opt.name} does not take`, `offer only ${(opt.values ?? []).join(', ')}`);
      }
      return;
    }
    if (isRecord(v) && opt.type === 'text') {
      if (Object.keys(v).length === 1 && typeof v.text === 'string') this.prompt(v.text, where, 'prompt-missing');
      else p.add('option-value', where, `${whereWords(where)}: ${echo(v)} is not a value of option ${opt.name}`, 'give text, or { "text": "prompts/<file>" } for a prompt file');
      return;
    }
    if (!literalFits(opt, v)) p.add('option-value', where, `${whereWords(where)}: ${echo(v)} is not a value of option ${opt.name} (${typeWords(opt)})`, `give ${typeWords(opt)}`);
    // a number held to the option's own rule (whole numbers, a range), as a run holds an input to it
    else {
      const rule = numberMisfit(opt, v);
      // a service step's option is held to its operation's own rule too: a list's items, a size's side range
      const op = opOptionOf(opt);
      const own = rule === null && op ? optionValueProblem(op, v) : null;
      if (rule !== null) p.add('option-value', where, `${whereWords(where)}: ${echo(v)} is not a value of option ${opt.name} (${rule})`, `give ${rule}`);
      else if (own !== null) p.add('option-value', where, `${whereWords(where)}: ${echo(v)} is not a value of option ${opt.name} (${own})`, 'give a value the operation takes (pixelriver services show <capability id> lists its options)');
    }
  }
}

/** A literal of an option type (and of its pattern, when it declares one). */
export function literalFits(opt: { type: OptionType | RecipeInputType; values?: readonly string[]; pattern?: string }, v: unknown): boolean {
  // a pattern holds the option's own type: a text option takes text only (a number is never turned into its digits)
  if (opt.pattern !== undefined && opt.type !== 'json') return (typeof v === 'string' || (typeof v === 'number' && opt.type === 'number')) && new RegExp(opt.pattern).test(String(v));
  switch (opt.type) {
    case 'text': return typeof v === 'string';
    case 'number': return typeof v === 'number' && Number.isFinite(v);
    case 'boolean': return typeof v === 'boolean';
    case 'choice': return typeof v === 'string' && (opt.values ?? []).includes(v);
    case 'size': return typeof v === 'string' && SIZE_RE.test(v);
    case 'url': return typeof v === 'string' && /^https?:\/\/\S+$/.test(v);
    case 'path': return typeof v === 'string' && v.length > 0;
    case 'json': return isRecord(v) || Array.isArray(v);
    default: return false;
  }
}

/**
 * The options of the set a step type takes exactly one of (`oneRequired`) that some options give (not null); an option
 * bound to an input (`$input.<name>`) counts only where `inputGiven` says that input is given (by default it is).
 */
export function givenOfOne(type: { oneRequired?: readonly string[] } | null, options: Readonly<Record<string, unknown>>, inputGiven: (name: string) => boolean = () => true): string[] {
  return (type?.oneRequired ?? []).filter((name) => {
    if (!Object.hasOwn(options, name)) return false;
    const v = options[name];
    if (v === null || v === undefined) return false;
    const ref = typeof v === 'string' ? parseRef(v) : null;
    return ref?.kind !== 'input' || inputGiven(ref.name);
  });
}

/**
 * Why a number does not fit a number option's own rule, in words of what it takes, or null: the option may declare
 * `integer` (whole numbers only) and a range (`min`, `max`), as its step type gives them.
 */
export function numberMisfit(opt: object & { type: string }, v: unknown): string | null {
  if (opt.type !== 'number' || typeof v !== 'number') return null;
  const integer = 'integer' in opt && opt.integer === true;
  const min = 'min' in opt && typeof opt.min === 'number' ? opt.min : null;
  const max = 'max' in opt && typeof opt.max === 'number' ? opt.max : null;
  if ((!integer || Number.isInteger(v)) && (min === null || v >= min) && (max === null || v <= max)) return null;
  const range = min !== null && max !== null ? ` from ${min} to ${max}` : min !== null ? ` of at least ${min}` : max !== null ? ` of at most ${max}` : '';
  return `${integer ? 'a whole number' : 'a number'}${range}`;
}

/** A number input's range in words: "from 2 to 16", "at least 2", "at most 16", or "any number". */
export const rangeWords = (r: { min?: number; max?: number }) => (r.min !== undefined && r.max !== undefined ? `from ${r.min} to ${r.max}` : r.min !== undefined ? `at least ${r.min}` : r.max !== undefined ? `at most ${r.max}` : 'any number');

export const typeWords = (opt: { type: OptionType | RecipeInputType; values?: readonly string[]; pattern?: string }) =>
  opt.pattern === COLOURS_PATTERN ? 'an inline list of #rrggbb colours joined by commas (a palette file comes through the step\'s palette input)' : opt.pattern !== undefined ? `a value matching ${opt.pattern}` : opt.type === 'choice' ? `one of ${(opt.values ?? []).join(', ')}` : opt.type === 'size' ? 'a size as WxH' : opt.type === 'json' ? 'an object or a list' : opt.type === 'url' ? 'an http(s) address' : `a ${opt.type}`;

/** The strongly connected groups of a graph with more than one member, or one with an edge to itself. */
function cycles(nodes: string[], edges: Edge[]): string[][] {
  const next = new Map<string, string[]>(nodes.map((n) => [n, []]));
  for (const e of edges) next.get(e.from)?.push(e.to);
  let index = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const on = new Set<string>();
  const out: string[][] = [];
  const visit = (v: string) => {
    idx.set(v, index);
    low.set(v, index++);
    stack.push(v);
    on.add(v);
    for (const w of next.get(v) ?? []) {
      if (!idx.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v) ?? 0, low.get(w) ?? 0));
      } else if (on.has(w)) low.set(v, Math.min(low.get(v) ?? 0, idx.get(w) ?? 0));
    }
    if (low.get(v) === idx.get(v)) {
      const group: string[] = [];
      for (;;) {
        const w = stack.pop();
        if (w === undefined) break;
        on.delete(w);
        group.push(w);
        if (w === v) break;
      }
      if (group.length > 1 || (next.get(v) ?? []).includes(v)) out.push(group);
    }
  };
  for (const n of nodes) if (!idx.has(n)) visit(n);
  return out;
}

/** Whether a body can make several takes of its output `name`: `takes` above 1, or a list output (a type's count option counts only when it may be above 1). */
function manyTakes(w: Wiring, body: StepBody, name: string): boolean {
  const out = w.madeBy(body).find((m) => m.name === name);
  if (!out) return false;
  if (body.takes !== null && body.takes > 1) return true;
  if (!out.list) return false;
  if (body.kind !== 'tool' && body.kind !== 'service') return true;
  const t = w.typeOf(body);
  if (!t?.count) return true;
  if (body.takes !== null) return false;
  const n = Object.hasOwn(body.with, t.count) ? body.with[t.count] : undefined;
  return [...body.rail.basic, ...body.rail.advanced].includes(t.count) || (n !== undefined && n !== null && !(typeof n === 'number' && n <= 1));
}

function checkBody(w: Wiring, s: RecipeStep, { body, variant }: BodyOf) {
  const p = w.p;
  const where: ProblemWhere = variant ? { step: s.id, variant } : { step: s.id };
  let type: StepType | null = null;
  if ((body.kind === 'tool' || body.kind === 'check') && body.type !== null) {
    const t = stepType(body.type);
    const ofKind = (k: string) => [...STEP_TYPES.values()].filter((x) => x.kind === k).map((x) => x.id).join(', ');
    if (!t) p.add('type-unknown', at(where, 'type'), `${whereWords(where)}: ${echo(body.type)} is not a step type`, `name one of ${ofKind(body.kind)}`);
    else if (t.kind === 'service') p.add('service-unsupported', at(where, 'type'), `${whereWords(where)}: ${t.id} is the record of a call made by hand, which a recipe does not run`, 'call a provider with a service step: "kind": "service", "operation": "<capability id>:<operation name>" (pixelriver services show <provider> lists its operations)');
    else if (t.kind !== body.kind) p.add('type-kind', at(where, 'type'), `${whereWords(where)}: ${t.id} is a ${t.kind} step type, and this is a ${body.kind} step`, `make the step's kind ${t.kind}, or name one of ${ofKind(body.kind)}`);
    else type = t;
  }
  // a service step: the operation its reference names, on a card a recipe may use (contracts.mts)
  if (body.kind === 'service' && body.type !== null) {
    const found = w.operations(body.type);
    if ('contract' in found) type = found.contract;
    else p.add(found.code, at(where, 'operation'), `${whereWords(where)}: ${found.message}`, found.fix);
  }
  // inputs: each bound input exists, each reference resolves, its kind fits and no promise contradicts a need
  for (const [port, refs] of Object.entries(body.needs)) {
    const pw = at(where, `needs.${port}`);
    const portSpec = type ? type.inputs.find((i) => i.name === port) ?? null : null;
    if (type && !portSpec) {
      p.add('port-unknown', pw, `${whereWords(where)}: ${type.id} has no input called ${echo(port)}`, type.inputs.length ? `bind one of ${type.inputs.map((i) => i.name).join(', ')}` : `${type.id} reads no file`);
      continue;
    }
    if (isJobPort(portSpec)) {
      checkJobPort(w, s, port, refs, where);
      continue;
    }
    for (const ref of refs) {
      const src = w.resolve(ref, s.id, pw);
      if (!src || !portSpec) continue;
      if (src.kind === 'input') {
        const k = src.input.kind;
        if (src.input.type !== 'file') p.add('kind-mismatch', pw, `${whereWords(where)}: input ${port} reads a file, and ${ref} is ${src.input.type}`, 'bind a recipe input of type file, or a step output');
        else if (portSpec.kind !== 'any' && k !== portSpec.kind) p.add('kind-mismatch', pw, `${whereWords(where)}: input ${port} reads ${portSpec.kind}, and ${ref} is ${k === 'any' ? 'a file of any kind' : k}`, `make input ${src.input.name} a file of kind ${portSpec.kind}`);
        continue;
      }
      if (src.kind !== 'made') continue;
      for (const { variant: v, out, with: given } of src.made) {
        const from = `${ref}${v ? ` (variant ${v})` : ''}`;
        if (portSpec.kind !== 'any' && out.kind !== portSpec.kind) {
          p.add('kind-mismatch', pw, `${whereWords(where)}: input ${port} reads ${portSpec.kind}, and ${from} makes ${out.kind === 'any' ? 'a file of any kind' : out.kind}`, `bind an output of kind ${portSpec.kind}`);
          continue;
        }
        for (const [fact, need] of Object.entries(portSpec.needs ?? {})) {
          const promised = out.promises && Object.hasOwn(out.promises, fact) ? out.promises[fact] : undefined;
          const have = promised === undefined ? null : promisedValue(promised, given);
          if (have !== null && !factMeets(fact, need, have)) p.add('fact-unmet', pw, `${whereWords(where)}: input ${port} needs ${fact} ${echo(need)}, and ${from} makes ${echo(have)}`, `make ${from} a file whose ${fact} meets ${echo(need)}${isRecord(promised) && 'option' in promised ? ` (its option ${promised.option})` : ''}`);
        }
      }
    }
  }
  if (type) {
    for (const port of type.inputs) {
      if (!port.optional && !Object.hasOwn(body.needs, port.name)) p.add('input-unbound', at(where, `needs.${port.name}`), `${whereWords(where)}: ${type.id} needs its input ${port.name}, and nothing is bound to it`, `add "needs": { "${port.name}": "<reference>" } ("$step.<id>.<output>", "$step.<choose id>" or "$input.<name>")`);
    }
  }
  // options: each one the type has, each value legal; the rails name options the type has
  const optionOf = (name: string): StepOption | null => type?.options.find((o) => o.name === name) ?? null;
  const unknownOption = (name: string, ow: ProblemWhere) => {
    if (!type) return;
    p.add('option-unknown', ow, `${whereWords(where)}: ${type.id} has no option called ${echo(name)}`, `name one of ${type.options.map((o) => o.name).join(', ')}`);
  };
  for (const [name, v] of Object.entries(body.with)) {
    const opt = optionOf(name);
    if (!opt) unknownOption(name, at(where, `with.${name}`));
    else w.value(opt, v, at(where, `with.${name}`));
  }
  for (const name of [...body.rail.basic, ...body.rail.advanced]) if (!optionOf(name)) unknownOption(name, at(where, 'rail'));
  // an operation's option that has no default and that it cannot go without (its count is what takes sets)
  if (body.kind === 'service' && type) {
    for (const o of type.options) {
      const op = opOptionOf(o);
      if (!op || op.optional === true || op.default !== undefined || Object.hasOwn(body.with, o.name) || (o.name === type.count && body.takes !== null)) continue;
      p.add('option-missing', at(where, `with.${o.name}`), `${whereWords(where)}: ${type.id} needs its option ${o.name}, and the step gives none`, `give it in with: "${o.name}": <a value, or "$input.<name>">`);
    }
  }
  // a step type may need one of a set of its options (`oneRequired`): a step that gives none of them cannot run
  const oneOf = type && 'oneRequired' in type && Array.isArray(type.oneRequired) ? type.oneRequired.filter((x): x is string => typeof x === 'string') : [];
  const givenOne = oneOf.filter((name) => Object.hasOwn(body.with, name) && body.with[name] !== null);
  // one fed by an optional input is given only in a run that has the input: settled when the run's inputs are known
  // (input-values.mts checkInputs), so here it is "maybe"
  const maybe = (name: string) => {
    const v = body.with[name];
    const r = typeof v === 'string' ? parseRef(v) : null;
    return r?.kind === 'input' && w.inputs.get(r.name)?.optional === true;
  };
  const certain = givenOne.filter((name) => !maybe(name));
  // and exactly one: two of them given for certain is a step that fails when it runs
  if (type && certain.length > 1) p.add('option-conflict', at(where, 'with'), `${whereWords(where)}: ${type.id} takes exactly one of its options ${oneOf.join(', ')}, and the step gives ${certain.join(' and ')}`, `keep one of ${certain.join(', ')} in with`);
  if (type && oneOf.length && !givenOne.length) p.add('option-missing', at(where, 'with'), `${whereWords(where)}: ${type.id} needs one of its options ${oneOf.join(', ')}, and the step gives none`, `give one in with: ${oneOf.map((o) => `"${o}"`).join(', or ')}`);
  // takes and retry
  if (body.takes !== null && body.retry !== null) p.add('takes-with-retry', at(where, 'takes'), `${whereWords(where)} asks for ${body.takes} takes and also retries`, 'keep one: takes make alternatives to pick from, a retry redoes the step until it is right');
  if (body.takes !== null && type?.count && (Object.hasOwn(body.with, type.count) || [...body.rail.basic, ...body.rail.advanced].includes(type.count))) {
    p.add('takes-count-set', at(where, 'takes'), `${whereWords(where)}: takes sets ${type.id}'s ${type.count}, and ${type.count} is also given`, `remove ${type.count} from with and the rails: takes is how many`);
  }
  if (body.retry) {
    const r = body.retry;
    if (r.until !== null) {
      const c = w.steps.get(r.until);
      if (!c) p.add('step-unknown', at(where, 'retry.until'), `${whereWords(where)}: retry until names no step (${echo(r.until)})`, `name a check step after ${s.id}`);
      else if (c.body?.kind !== 'check') p.add('retry-until-not-check', at(where, 'retry.until'), `${whereWords(where)}: retry until names ${r.until}, which is not a check step`, 'name a check step: the retry redoes the steps up to it while it fails');
    }
    for (const [name, v] of Object.entries(r.set ?? {})) {
      const opt = optionOf(name);
      if (!opt) {
        if (type) unknownOption(name, at(where, `retry.set.${name}`));
        else if (body.kind === 'agent') p.add('option-unknown', at(where, `retry.set.${name}`), `${whereWords(where)} is agent work, which has no options to set`, 'remove set');
      } else w.value(opt, v, at(where, `retry.set.${name}`));
    }
    const both = givenOfOne(type, { ...body.with, ...(r.set ?? {}) });
    if (type && givenOne.length < 2 && both.length > 1) p.add('option-conflict', at(where, 'retry.set'), `${whereWords(where)}: its retry sets ${both.filter((x) => !givenOne.includes(x)).join(', ')} beside ${givenOne.join(', ')}, and ${type.id} takes exactly one of ${(type.oneRequired ?? []).join(', ')}`, `set ${givenOne.join(', ')} in the retry instead, or give it in with and not there`);
  }
  if (body.kind === 'agent' && body.instructions !== null) w.prompt(body.instructions, at(where, 'instructions'), 'instructions-missing');
  if (body.kind === 'agent') checkInputFacts(w, body, where);
  if (body.kind === 'choose' && body.from !== null) checkChoose(w, s, body.from, where);
}

/**
 * A `job` input of a service step: it reads `$step.<id>` of a service step before it whose operation makes a job at the
 * provider (that attempt's job id is what is sent); never a recipe input, a brought file or an output (`job-source`).
 */
function checkJobPort(w: Wiring, s: RecipeStep, port: string, refs: readonly string[], where: ProblemWhere) {
  const pw = at(where, `needs.${port}`);
  const refuse = (ref: string, why: string) => w.p.add('job-source', pw, `${whereWords(where)}: input ${port} reads the job a service step made at the provider, and ${ref} ${why}`, 'bind "$step.<id>" of a service step before it whose operation makes a job');
  for (const ref of refs) {
    const r = parseRef(ref);
    if (!r) {
      w.p.add('ref-invalid', pw, `${echo(ref)} is not a reference`, 'write "$step.<id>" of a service step');
      continue;
    }
    if (r.kind === 'input') {
      refuse(ref, 'is a recipe input: a job is never brought');
      continue;
    }
    const target = w.steps.get(r.step);
    if (!target) {
      if (!w.quiet(ref)) w.p.add('step-unknown', pw, `${ref} names no step of the recipe`, `name one of ${w.recipe.steps.map((x) => x.id).join(', ')}`);
      continue;
    }
    w.edges.push({ from: s.id, to: r.step, field: pw.field ?? '' });
    if (r.output !== null) {
      refuse(ref, `names an output: the job is the step's own ("$step.${r.step}")`);
      continue;
    }
    // a job means something only to the card that made it: the step read has a service step of the reader's card (its
    // own body, or at least one variant); which variant is in force is readiness's answer (recipes/variants.mts)
    const cardOf = (b: StepBody | null | undefined) => (b?.kind === 'service' && b.type !== null ? b.type.slice(0, b.type.indexOf('.')) : null);
    const card = cardOf(bodiesOf(s).find((b) => b.variant === (where.variant ?? null))?.body);
    const bodies = bodiesOf(target).filter(({ body }) => card !== null && cardOf(body) === card);
    if (!bodies.length) {
      refuse(ref, `${target.variants ? 'has no variant that is' : 'is not'} a service step of the ${card ?? 'same'} card, and a job goes only to the card that made it`);
      continue;
    }
    for (const { body, variant } of bodies) {
      const c = w.typeOf(body);
      if (isServiceContract(c) && !c.service.operation.stages.some((x) => typeof x.job === 'string')) refuse(`${ref}${variant ? ` (variant ${variant})` : ''}`, `runs ${c.id}, which makes no job`);
    }
  }
}

/** The fact field an input of this type gives a value of (a choice: words), or null when none. */
const INPUT_FIELD: Readonly<Record<string, string>> = Object.freeze({ number: 'number', boolean: 'boolean', size: 'size', choice: 'words' });

/**
 * Each promise of agent work's outputs that follows a recipe input (`{ input }`): the input exists and gives a value the
 * fact can be compared with (a size for a size, a number for a number, true or false; for a fact of words, a choice
 * whose every value is one of its words: free text could name none, and no file would ever meet it). What it then
 * promises is measured at run time against the run's value of the input.
 */
function checkInputFacts(w: Wiring, body: StepBody, where: ProblemWhere) {
  for (const o of body.outputs ?? []) {
    for (const [fact, v] of Object.entries(o.promises)) {
      if (!isInputFact(v)) continue;
      const fw = at(where, `outputs.${o.name}.${fact}`);
      const input = w.inputs.get(v.input);
      if (!input) {
        if (!w.known.brokenInputs.has(v.input)) w.p.add('input-unknown', fw, `${whereWords(where)}: output ${o.name} promises ${fact} as the input ${echo(v.input)}, which the recipe does not have`, w.recipe.inputs.length ? `name one of ${w.recipe.inputs.map((i) => i.name).join(', ')}, or add the input` : 'add the input to "inputs"');
        continue;
      }
      const field = o.kind === 'any' ? undefined : FACT_FIELDS[o.kind][fact];
      const wants = field === undefined ? null : Array.isArray(field) ? 'words' : field;
      const stray = Array.isArray(field) ? (input.values ?? []).filter((x) => !field.includes(x)) : [];
      if (wants !== (Object.hasOwn(INPUT_FIELD, input.type) ? INPUT_FIELD[input.type] : null) || stray.length) {
        w.p.add('fact-input-type', fw, `${whereWords(where)}: output ${o.name} promises ${fact} as the input ${input.name}, and ${input.name} is ${input.type}, which is no value of ${fact}`, `name an input whose type gives a value of ${fact}, or promise a value`);
      }
      // a size side by side: as many as a number input says
      const across = v.across === undefined ? null : w.inputs.get(v.across);
      if (v.across !== undefined && (wants !== 'size' || across?.type !== 'number')) {
        w.p.add('fact-input-type', fw, `${whereWords(where)}: output ${o.name} promises ${fact} as ${input.name} across ${echo(v.across)}, which takes a size and a number input`, `"across" names a number input of the recipe (a strip of frames: "across": "frames"), on a size`);
      }
    }
  }
}

/** A choose's `from`: `<step>.<output>`, or `<step>` when that step makes one output; a tool or agent step before it. */
function checkChoose(w: Wiring, s: RecipeStep, from: string, where: ProblemWhere) {
  const p = w.p;
  const fw = at(where, 'from');
  const m = /^([a-z][a-z0-9-]*)(?:\.([a-z][A-Za-z0-9-]*))?$/.exec(from);
  if (!m) {
    p.add('field-invalid', fw, `${whereWords(where)}: from is ${echo(from)}, not "<step>" or "<step>.<output>"`, 'name the step and the output it picks among: "paint.image"');
    return;
  }
  const src = w.steps.get(m[1]);
  if (!src) {
    if (!w.known.brokenSteps.has(m[1])) p.add('step-unknown', fw, `${whereWords(where)}: from names no step (${m[1]})`, 'name the step whose takes it picks among');
    return;
  }
  w.edges.push({ from: s.id, to: src.id, field: 'from' });
  const kinds = bodiesOf(src).map((b) => b.body.kind);
  if (kinds.includes('choose') || kinds.includes('check')) {
    p.add('choose-from', fw, `${whereWords(where)}: from names ${src.id}, a ${kinds.includes('check') ? 'check' : 'choose'}, which makes no takes`, 'name a tool or agent step');
    return;
  }
  if (!w.whole(src)) return;
  const cs = chooseSource(w.recipe, s.id, { operations: w.operations });
  if (!cs) {
    if (m[2] !== undefined) p.add('output-unknown', fw, `${whereWords(where)}: step ${src.id} makes no output called ${m[2]}`, `name an output it makes${w.makesList(src)}`);
    else p.add('choose-output', fw, `${whereWords(where)}: step ${src.id} makes more than one output${w.makesList(src)}, so from must name the one it picks among`, `write "from": "${src.id}.<output>"`);
    return;
  }
  w.use(cs.step, cs.output);
}

/**
 * The facts under a preset: each promise that follows an option the preset sets (on a rail of the variant the preset
 * picks) is read with the preset's value in force, and a need it then contradicts is the preset's `fact-unmet`, once per
 * option it sets. A contradiction the recipe's own values already make is the recipe's problem, not repeated here.
 */
function presetFacts(w: Wiring, preset: Preset, pw: ProblemWhere) {
  const seen = new Set<string>();
  const picks = (stepId: string, variant: string | null) => variant === null || !Object.hasOwn(preset.variants, stepId) || preset.variants[stepId] === variant;
  for (const s of w.recipe.steps) {
    for (const { body, variant } of bodiesOf(s)) {
      if (!picks(s.id, variant)) continue;
      const type = w.typeOf(body);
      for (const [port, refs] of Object.entries(body.needs)) {
        const spec = type?.inputs.find((i) => i.name === port);
        if (!spec?.needs) continue;
        for (const ref of refs) {
          const r = parseRef(ref);
          if (r?.kind !== 'step') continue;
          const cs = r.output === null ? chooseSource(w.recipe, r.step, { operations: w.operations }) : { step: r.step, output: r.output };
          const src = cs ? w.steps.get(cs.step) : undefined;
          if (!cs || !src || !w.whole(src)) continue;
          for (const { body: made, variant: mv } of bodiesOf(src)) {
            if (!picks(src.id, mv)) continue;
            const out = w.madeBy(made).find((m) => m.name === cs.output);
            if (!out?.promises) continue;
            const rails = [...made.rail.basic, ...made.rail.advanced];
            const given: Record<string, unknown> = { ...made.with };
            for (const name of rails) if (Object.hasOwn(preset.set, `${src.id}.${name}`)) given[name] = preset.set[`${src.id}.${name}`];
            for (const [fact, need] of Object.entries(spec.needs)) {
              const promised = Object.hasOwn(out.promises, fact) ? out.promises[fact] : undefined;
              if (!isRecord(promised) || !('option' in promised) || !Object.hasOwn(preset.set, `${src.id}.${promised.option}`) || !rails.includes(promised.option)) continue;
              const have = promisedValue(promised, given);
              const own = promisedValue(promised, made.with);
              const key = `${src.id}.${promised.option}`;
              if (have === null || seen.has(key) || factMeets(fact, need, have) || (own !== null && !factMeets(fact, need, own))) continue;
              seen.add(key);
              w.p.add('fact-unmet', at(pw, `set.${key}`), `preset ${preset.name} sets ${key} to ${echo(have)}, so ${src.id} makes ${fact} ${echo(have)}, and step ${s.id} needs its ${port} with ${fact} ${echo(need)}`, `set ${key} to a value whose ${fact} meets ${echo(need)}, or remove it from the preset`);
            }
          }
        }
      }
    }
  }
}

/**
 * Whether a file of this kind and format (null: not promised) may end in `suffix` when the suffix is one extension: then
 * a part with that suffix could ship to that file's own path. A file of kind `any` or `file` tells no extension here
 * (the path is held when it ships).
 */
function mayEndIn(kind: PortKind, format: unknown, suffix: string): boolean {
  if (suffix.lastIndexOf('.') !== 0 || kind === 'any' || kind === 'file') return false;
  return factKindOf(`x${suffix}`) === kind && (typeof format !== 'string' || formatOfFile(`x${suffix}`) === format);
}

/** A kind of file in words: `an image file`, `a data file`, `a file of no kind PixelRiver measures` (kind file). */
const kindWords = (kind: string) => (kind === 'file' ? 'a file of no kind PixelRiver measures' : `${/^[aeiou]/.test(kind) ? 'an' : 'a'} ${kind} file`);

/**
 * The long parts of a result (`{ from, suffix }`): each an output of a step that every variant of that step makes (one
 * file, not a list), named once, not the result's own file nor a short part; its suffix fits the output's kind and the
 * format it promises (a data file's `.anim.json`), no two parts share one, and none is the extension of another file of
 * the result (`files`: the result's step and the outputs it ships from it). Whether a run can skip the part's step is
 * checked with the results (part-may-be-skipped).
 */
function longParts(w: Wiring, r: RecipeResult, files: { step: string; outputs: readonly string[] }, pw: ProblemWhere) {
  const seen = new Set<string>();
  const suffixes = new Set<string>();
  const own = w.steps.get(files.step);
  for (const part of r.parts ?? []) {
    const suffix = part.suffix;
    if (suffix === null) continue;
    const x = parseRef(part.from);
    if (x?.kind !== 'step' || x.output === null || part.from === r.from || seen.has(part.from) || (x.step === files.step && files.outputs.includes(x.output))) {
      w.p.add('part-invalid', pw, `result ${r.name}: part ${echo(part.from)} is not one more file of a step's output: the result ships it already, or it names no output`, 'name an output the result does not ship yet: { "from": "$step.<id>.<output>", "suffix": ".<ext>" }');
      continue;
    }
    seen.add(part.from);
    if (suffixes.has(suffix)) w.p.add('part-suffix', pw, `result ${r.name}: two parts have the suffix ${suffix}, and both would ship to one path`, 'give each part its own suffix');
    suffixes.add(suffix);
    // a list is said before the output is resolved (resolving it reads it, and a list is read only through a choose)
    const target = w.steps.get(x.step);
    if (target && w.made(target, x.output).some((m) => m.out.list)) {
      w.p.add('part-invalid', pw, `result ${r.name}: part ${part.from} is a list, and a part is one file`, 'name an output that is one file, or ship the list as a result of its own');
      continue;
    }
    const src = w.resolve(part.from, null, pw);
    if (src?.kind !== 'made') continue;
    for (const m of src.made) {
      const format = m.out.promises && Object.hasOwn(m.out.promises, 'format') ? promisedValue(m.out.promises.format, m.with) : null;
      const kind = factKindOf(`x${suffix}`);
      const named = formatOfFile(`x${suffix}`);
      const of = m.variant ? ` (variant ${m.variant})` : '';
      if (m.out.kind !== 'any' && kind !== m.out.kind) w.p.add('part-suffix', pw, `result ${r.name}: part ${part.from}${of} is ${kindWords(m.out.kind)}, and the suffix ${suffix} names ${kindWords(kind)}`, `end the suffix with an extension of ${kindWords(m.out.kind)}`);
      else if (typeof format === 'string' && named !== format) w.p.add('part-suffix', pw, `result ${r.name}: part ${part.from}${of} is a ${format} file, and the suffix ${suffix} ends in ${suffix.slice(suffix.lastIndexOf('.'))}`, `end the suffix with the extension of a ${format} file`);
      else continue;
      break;
    }
    // never the extension of the result's own file or of a short part: the part would ship to its path
    const clash = own ? files.outputs.find((o) => w.made(own, o).some((m) => mayEndIn(m.out.kind, m.out.promises && Object.hasOwn(m.out.promises, 'format') ? promisedValue(m.out.promises.format, m.with) : null, suffix))) : undefined;
    if (clash !== undefined) w.p.add('part-suffix', pw, `result ${r.name}: the suffix ${suffix} of part ${part.from} can be the extension of ${clash === files.outputs[0] ? 'the result\'s own file' : `its part ${clash}`}, and both would ship to one path`, 'give a suffix of more than one extension (".anim.json"), or one of another kind of file');
  }
}

/**
 * A step's `skip` (how a run that skips it passes through it): the step makes things a run can pass through (no check, no
 * pick), each key an output every body of it makes (one file, not a list), each reference a recipe input or an output
 * of a step before it (a pick's take: `$step.<choose>`), of the same kind as the output it stands for.
 */
function checkSkip(w: Wiring, s: RecipeStep, pass: Readonly<Record<string, string>>) {
  const sw: ProblemWhere = { step: s.id, field: 'skip' };
  const bodies = bodiesOf(s);
  if (!bodies.length) return;
  if (bodies.some(({ body }) => body.kind === 'choose' || body.kind === 'check')) {
    w.p.add('skip-invalid', sw, `step ${s.id} is a ${bodies[0].body.kind === 'check' ? 'check, which makes nothing to pass through' : 'pick, which a run never passes through'}`, 'remove skip: a check nothing reads can be skipped without it, and a pick cannot be skipped');
    return;
  }
  if (!w.whole(s)) return;
  for (const [output, ref] of Object.entries(pass)) {
    const ow = at(sw, output);
    const made = w.made(s, output);
    if (made.length < bodies.length) {
      w.p.add('skip-output', ow, `step ${s.id}: skip names ${output}, which ${made.length ? 'not every variant of it makes' : 'it does not make'}`, `name an output it makes${w.makesList(s)}`);
      continue;
    }
    const kind = made[0].out.kind;
    if (made.some((m) => m.out.list)) {
      w.p.add('skip-output', ow, `step ${s.id}: its ${output} is a list, and a pass-through stands for one file`, 'remove it from skip');
      continue;
    }
    const r = parseRef(ref);
    if (r?.kind === 'input') {
      const input = w.inputs.get(r.name);
      if (!input) {
        if (!w.quiet(ref)) w.p.add('input-unknown', ow, `step ${s.id}: skip ${output} reads ${ref}, which names no input of the recipe`, `name one of ${w.recipe.inputs.map((i) => i.name).join(', ') || '(no inputs)'}`);
      } else if (input.type !== 'file') w.p.add('skip-kind', ow, `step ${s.id}: skip ${output} reads input ${r.name}, which is ${input.type === 'list' ? 'a list' : `a ${input.type}`}, not a file`, `name a file input, or an output of a step before ${s.id}`);
      else if (kind !== 'any' && input.kind !== null && input.kind !== kind) w.p.add('skip-kind', ow, `step ${s.id}: skip ${output} is ${kindWords(kind)}, and input ${r.name} is ${kindWords(input.kind)}`, `name ${kindWords(kind)} made before ${s.id}`);
      continue;
    }
    if (r?.kind === 'step' && r.step === s.id) {
      w.p.add('skip-forward', ow, `step ${s.id}: skip ${output} reads the step itself`, `name an output of a step before ${s.id}`);
      continue;
    }
    if (r?.kind === 'step' && (w.order.get(r.step) ?? -1) > (w.order.get(s.id) ?? -1)) {
      w.p.add('skip-forward', ow, `step ${s.id}: skip ${output} reads step ${r.step}, which comes after it`, `name an output of a step before ${s.id}`);
      continue;
    }
    const src = w.resolve(ref, null, ow);
    if (src?.kind !== 'made') continue;
    const other = src.made.find((m) => m.out.kind !== kind && kind !== 'any' && m.out.kind !== 'any');
    if (other) w.p.add('skip-kind', ow, `step ${s.id}: skip ${output} is ${kindWords(kind)}, and ${ref} is ${kindWords(other.out.kind)}`, `name ${kindWords(kind)} made before ${s.id}`);
    else if (src.made.some((m) => m.out.list)) w.p.add('skip-output', ow, `step ${s.id}: skip ${output} reads ${ref}, a list, and a pass-through stands for one file`, 'name one file: a pick of the list ("$step.<choose id>"), or another output');
  }
}

/** Every problem with the wiring of a parsed recipe and its presets. */
function checkWiring(recipe: Recipe, presets: Preset[], folder: RecipeFolder, p: Problems, known: Known, operations: OperationLookup) {
  const w = new Wiring(recipe, folder, p, known, operations);
  for (const s of recipe.steps) {
    if (s.when) {
      const ww: ProblemWhere = { step: s.id, field: 'when' };
      if ('input' in s.when) {
        const input = w.inputs.get(s.when.input);
        if (!input) {
          if (!known.brokenInputs.has(s.when.input)) p.add('input-unknown', ww, `step ${s.id}: when names no input of the recipe (${echo(s.when.input)})`, `name one of ${recipe.inputs.map((i) => i.name).join(', ') || '(no inputs)'}`);
        } else if ('is' in s.when) {
          const spec = { type: input.type, values: input.values ?? undefined };
          if (input.type === 'file') p.add('field-invalid', ww, `step ${s.id}: when compares input ${input.name}, a file, with a value`, 'use { "input": <name>, "given": true | false } for a file');
          else if (!literalFits(spec, s.when.is)) p.add('field-invalid', ww, `step ${s.id}: when compares input ${input.name} with ${echo(s.when.is)}, not ${typeWords(spec)}`, `give ${typeWords(spec)}`);
        }
      } else if ('runs' in s.when) {
        // another step's variant, decided when the run starts: no read, so the step named may come before or after it
        const c = w.steps.get(s.when.runs);
        const ids = c?.variants?.map((v) => v.id);
        if (!c) {
          if (!known.brokenSteps.has(s.when.runs)) p.add('step-unknown', ww, `step ${s.id}: when names no step (${echo(s.when.runs)})`, 'name a step that has variants');
        } else if (c.id === s.id || ids === undefined) p.add('when-step-no-variants', ww, `step ${s.id}: when names ${c.id}, which ${c.id === s.id ? 'is the step itself' : 'has no variants'}`, 'name another step that has variants: when reads the variant it runs');
        else for (const v of s.when.as.filter((x) => !ids.includes(x))) p.add('variant-unknown', ww, `step ${s.id}: when names variant ${echo(v)} of ${c.id}, which it does not have`, `name one of ${ids.join(', ')}`);
      } else {
        const c = w.steps.get(s.when.step);
        if (!c) {
          if (!known.brokenSteps.has(s.when.step)) p.add('step-unknown', ww, `step ${s.id}: when names no step (${echo(s.when.step)})`, 'name a check step before it');
        } else {
          w.edges.push({ from: s.id, to: c.id, field: 'when' });
          if (c.body?.kind !== 'check') p.add('when-step-not-check', ww, `step ${s.id}: when names ${c.id}, which is not a check step`, 'name a check step: when reads its pass or fail');
        }
      }
    }
    for (const b of bodiesOf(s)) checkBody(w, s, b);
    if (s.skip) checkSkip(w, s, s.skip);
  }
  // results, and their parts: short ones other outputs of the same step, none two of one format (each ships with its own
  // extension); long ones (longParts) an output of any step with a suffix of their own
  for (const r of recipe.results) {
    const sources = r.refs.map((ref) => w.resolve(ref, null, { field: `results.${r.name}` }));
    const main = r.parts ? parseRef(r.from) : null;
    const first = sources[0];
    if (!r.parts || main?.kind !== 'step' || first?.kind !== 'made') continue;
    const pw: ProblemWhere = { field: `results.${r.name}.parts` };
    // a result that is a pick's take (`$step.<choose>`): its file is an output of the step picked from; its long parts are
    // held to the same rules
    if (main.output === null) {
      const cs = chooseSource(recipe, main.step, { operations });
      longParts(w, r, { step: first.step, outputs: cs ? [cs.output] : [] }, pw);
      continue;
    }
    const outputs = [main.output];
    for (const ref of r.parts.filter((x) => x.suffix === null).map((x) => x.from)) {
      const x = parseRef(ref);
      if (x?.kind !== 'step' || x.step !== main.step || x.output === null || outputs.includes(x.output)) {
        p.add('part-invalid', pw, `result ${r.name}: part ${echo(ref)} is not another output of step ${main.step}, which the result comes from`, `name another output of ${main.step}: "$step.${main.step}.<output>"`);
        continue;
      }
      if (w.resolve(ref, null, pw)) outputs.push(x.output);
    }
    const src = w.steps.get(main.step);
    for (const { body } of src ? bodiesOf(src) : []) {
      const formats = outputs.flatMap((o) => {
        const out = w.madeBy(body).find((m) => m.name === o);
        const promised = out?.promises && Object.hasOwn(out.promises, 'format') ? out.promises.format : undefined;
        const f = promised === undefined ? null : promisedValue(promised, body.with);
        return f === null ? [] : [[o, String(f)] as const];
      });
      const twice = formats.find(([, f], i) => formats.findIndex(([, g]) => g === f) !== i);
      if (twice) {
        p.add('part-extension', pw, `result ${r.name}: ${formats.filter(([, f]) => f === twice[1]).map(([o]) => o).join(' and ')} are both ${twice[1]} files, and each part ships beside the result with its own extension`, 'make each part a file of another format, or ship it as a result of its own');
        break;
      }
    }
    longParts(w, r, { step: main.step, outputs }, pw);
  }
  // a Blender file a step makes (an output that promises format blend) is kept in the run and never shipped: no result
  // and no part names it (a part as a reference, or as { "from": <reference> })
  for (const r of recipe.results) {
    const parts: readonly unknown[] = Array.isArray(r.parts) ? r.parts : [];
    const refs = [...r.refs, ...parts.map((x) => (typeof x === 'string' ? x : isRecord(x) && typeof x.from === 'string' ? x.from : null))];
    for (const ref of refs) {
      const x = ref === null ? null : parseRef(ref);
      if (x?.kind !== 'step') continue;
      const at = x.output === null ? chooseSource(recipe, x.step) : { step: x.step, output: x.output };
      const s = at ? w.steps.get(at.step) : undefined;
      if (!at || !s || !w.made(s, at.output).some((m) => m.out.promises?.format === 'blend')) continue;
      p.add('result-blend', { field: `results.${r.name}` }, `result ${r.name} names ${ref}, a Blender file: a run keeps it, hashed, and never ships it`, 'ship the GLB the step makes beside it as the result, and leave the .blend in the run');
    }
  }
  // what a recipe says it makes is what the money door reads (a 3D model waits for its art trial): a result that is a
  // mesh, or ships one as a part, makes a mesh, whatever else the recipe says
  if (recipe.makes.kind !== 'mesh') {
    const parts = (r: (typeof recipe.results)[number]): string[] => (Array.isArray(r.parts) ? r.parts : []).flatMap((x: unknown) => (typeof x === 'string' ? [x] : isRecord(x) && typeof x.from === 'string' ? [x.from] : []));
    const mesh = recipe.results.find((r) => [...r.refs, ...parts(r)].some((ref) => {
      const x = parseRef(ref);
      if (x?.kind === 'input') return recipe.inputs.find((i) => i.name === x.name)?.kind === 'mesh';
      const at = x?.kind !== 'step' ? null : x.output === null ? chooseSource(recipe, x.step, { operations }) : { step: x.step, output: x.output };
      const s = at ? w.steps.get(at.step) : undefined;
      return Boolean(at && s && w.made(s, at.output).some((m) => m.out.kind === 'mesh'));
    }));
    if (mesh) p.add('makes-kind', { field: 'makes.kind' }, `makes.kind is ${recipe.makes.kind}, and result ${mesh.name} is a mesh or ships one: a recipe that makes a 3D model says so, and its production runs wait for the aspect's art trial`, 'write "makes": { "kind": "mesh", … }');
  }
  // cycles, then each reference to a step that comes later
  const groups = cycles(recipe.steps.map((s) => s.id), w.edges);
  const inCycle = new Map<string, number>();
  groups.forEach((g, i) => g.forEach((id) => inCycle.set(id, i)));
  for (const g of groups) {
    const names = [...g].sort((a, b) => (w.order.get(a) ?? 0) - (w.order.get(b) ?? 0));
    if (names.length === 1) p.add('cycle', { step: names[0] }, `step ${names[0]} reads itself, so it can never run`, 'a step may only read steps before it');
    else p.add('cycle', { step: names[0] }, `steps ${names.join(', ')} wait on each other, so none can run`, 'break the loop: a step may only read steps before it');
  }
  const seen = new Set<string>();
  for (const e of w.edges) {
    const a = w.order.get(e.from) ?? 0;
    const b = w.order.get(e.to) ?? 0;
    const same = inCycle.has(e.from) && inCycle.get(e.from) === inCycle.get(e.to);
    const key = `${e.from}>${e.to}>${e.field}`;
    if (b >= a && !same && !seen.has(key)) {
      seen.add(key);
      p.add('forward-reference', { step: e.from, field: e.field }, `step ${e.from} reads step ${e.to}, which comes after it`, `move ${e.to} before ${e.from}`);
    }
  }
  // variants make every output that is used, of one kind
  for (const s of recipe.steps) {
    if (!s.variants) continue;
    for (const name of w.used.get(s.id) ?? []) {
      const kinds = new Set(s.variants.flatMap((v) => w.madeBy(v).filter((m) => m.name === name).map((m) => m.kind)));
      for (const v of s.variants) {
        if (!w.madeBy(v).some((x) => x.name === name)) p.add('variant-output-missing', { step: s.id, variant: v.id }, `step ${s.id}: variant ${v.id} makes no ${name}, which is used`, `make each variant make ${name}, with the same kind`);
      }
      if (kinds.size > 1) p.add('variant-output-missing', { step: s.id, field: name }, `step ${s.id}: the variants make ${name} of different kinds (${[...kinds].join(', ')})`, `make ${name} one kind in every variant`);
    }
  }
  // an output that can have several takes is read through one choose and never directly; one choose per output
  const choosers = new Map<string, string[]>();
  for (const s of recipe.steps) {
    const cs = s.body?.kind === 'choose' ? chooseSource(recipe, s.id, { operations: w.operations }) : null;
    if (cs) choosers.set(`${cs.step}.${cs.output}`, [...(choosers.get(`${cs.step}.${cs.output}`) ?? []), s.id]);
  }
  for (const [key, ids] of choosers) {
    for (const extra of ids.slice(1)) p.add('choose-duplicate', { step: extra, field: 'from' }, `steps ${ids[0]} and ${extra} both pick among ${key}`, `keep one choose of ${key}, and read "$step.${ids[0]}" wherever the pick is needed`);
  }
  for (const [key, readers] of w.direct) {
    const [stepId, name] = key.split('.');
    const s = w.steps.get(stepId);
    if (!s || !bodiesOf(s).some((b) => manyTakes(w, b.body, name))) continue;
    const pick = choosers.get(key)?.[0];
    for (const where of readers) {
      p.add('takes-unchosen', where, `${whereWords(where)}: $step.${key} can have several takes, and it is read with no choose to pick one`, pick ? `read "$step.${pick}", the take it picks` : `add a choose step ("kind": "choose", "from": "${key}") and read "$step.<its id>"`);
    }
  }
  // a retry until a check: the check comes after the step, and its range holds no choose
  const walk = (id: string, up: boolean): Set<string> => {
    const out = new Set<string>();
    const todo = [id];
    while (todo.length) {
      const cur = todo.pop() ?? '';
      for (const e of w.edges) {
        const [a, b] = up ? [e.from, e.to] : [e.to, e.from];
        if (a === cur && !out.has(b)) {
          out.add(b);
          todo.push(b);
        }
      }
    }
    return out;
  };
  for (const s of recipe.steps) {
    for (const { body, variant } of bodiesOf(s)) {
      const until = body.retry?.until ?? null;
      if (until === null || w.steps.get(until)?.body?.kind !== 'check') continue;
      const where: ProblemWhere = variant ? { step: s.id, variant, field: 'retry.until' } : { step: s.id, field: 'retry.until' };
      const after = walk(s.id, false);
      if (!after.has(until)) {
        p.add('retry-until-unreachable', where, `${whereWords(where)}: retry until names ${until}, which does not read ${s.id}'s work`, `name a check that reads ${s.id}'s output, directly or through later steps`);
        continue;
      }
      const upstream = walk(until, true);
      const range = [...after].filter((x) => x === until || upstream.has(x));
      const choose = range.find((x) => w.steps.get(x)?.body?.kind === 'choose');
      if (choose) p.add('retry-range-choose', where, `${whereWords(where)}: the retry would redo ${range.join(', ')}, and ${choose} is a choose (a pick is never redone by itself)`, 'retry on a step after the choose, or move the check before it');
      // a result made in the retry's range that the check does not judge: once it is approved or shipped, the retry may not
      // redo its step, so the check would fail with no way to retry
      const direct = w.edges.filter((e) => e.from === until).map((e) => e.to);
      for (const r of recipe.results) {
        const st = parseRef(r.from);
        if (st?.kind !== 'step' || (st.step !== s.id && !range.includes(st.step))) continue;
        const above = walk(st.step, true);
        if (direct.includes(st.step) || direct.some((x) => above.has(x))) continue;
        p.add('retry-above-result', where, `${whereWords(where)}: the retry until ${until} would redo ${st.step}, which result ${r.name} comes from, and ${until} does not check that result: once it is approved or shipped, ${s.id} is not made again`, `retry until a check that reads ${st.step}'s output, or make the result come from a step after ${until}`);
      }
      // a paid step that reads the retried step and runs before the check is paid again on work the check may throw away
      const order = (id: string) => recipe.steps.findIndex((x) => x.id === id);
      for (const reader of [...after].filter((x) => x !== until && order(x) < order(until)).sort((a, b) => order(a) - order(b))) {
        const r = w.steps.get(reader);
        if (r && bodiesOf(r).some(({ body: b }) => (b.kind === 'tool' || b.kind === 'service') && w.typeOf(b)?.paid === true)) {
          p.add('paid-before-check', { step: reader }, `step ${reader} can spend and reads ${s.id}'s work before ${until} checks it: a retry of ${s.id} would pay for it again on work the check may still throw away`, `move ${reader} after ${until}`);
        }
      }
    }
  }
  // a result every reference of which a run can skip
  // (`as`: the variant a step with variants runs as, when the step asked about is read by that variant: a step whose when
  // runs only for some variants of it is never skipped where one of those variants reads it, so a model made from a
  // picture by one variant and from the brief by another always has its result)
  const memo = new Map<string, boolean>();
  const skippable = (id: string, path: Set<string>, as: { runs: string; as: string } | null = null): boolean => {
    const key = as ? `${id} ${as.runs}=${as.as}` : id;
    const memoed = memo.get(key);
    if (memoed !== undefined) return memoed;
    const s = w.steps.get(id);
    if (!s || path.has(id)) return false;
    const next = new Set([...path, id]);
    let out = s.when !== null && !(as !== null && 'runs' in s.when && s.when.runs === as.runs && s.when.as.includes(as.as));
    for (const { body, variant } of bodiesOf(s)) {
      if (out) break;
      const mine = variant !== null ? { runs: s.id, as: variant } : as;
      const refSkippable = (ref: string): boolean => {
        const r = parseRef(ref);
        if (!r) return false;
        if (r.kind === 'input') return w.inputs.get(r.name)?.optional ?? false;
        return skippable(r.step, next, mine);
      };
      if (body.kind === 'choose') {
        out = body.from !== null && skippable(body.from.split('.')[0], next, mine);
        continue;
      }
      const t = w.typeOf(body);
      for (const [port, refs] of Object.entries(body.needs)) {
        if (portRequired(recipe, body, port, t) && refs.every(refSkippable)) out = true;
      }
    }
    memo.set(key, out);
    return out;
  };
  for (const r of recipe.results) {
    const steps = r.refs.map((ref) => parseRef(ref)).filter((x): x is { kind: 'step'; step: string; output: string | null } => x?.kind === 'step' && w.steps.has(x.step));
    if (steps.length === r.refs.length && steps.every((x) => skippable(x.step, new Set()))) {
      p.add('result-may-be-skipped', { field: `results.${r.name}` }, `result ${r.name} comes from ${steps.map((x) => x.step).join(', else ')}, which a run can skip (a when, an optional input or a brought file it waits on), and then it has no result`, 'add a reference the run always makes to its from, as a list: the first that resolves is used');
      continue;
    }
    // a part is never optional, as a short part is made with the result: a long part's step a run can skip while it
    // makes the result would leave the result unshipped
    for (const part of partsOf(r)) {
      if (part.suffix === null || !w.steps.has(part.step) || !skippable(part.step, new Set())) continue;
      p.add('part-may-be-skipped', { field: `results.${r.name}.parts` }, `result ${r.name}: its part ${part.from} comes from step ${part.step}, which a run can skip (a when, an optional input or a brought file it waits on) while it makes the result, and a result ships only with every part`, `make ${part.step} run whenever ${r.from} is made, or ship ${part.from} as a result of its own`);
    }
  }
  // presets: each step and variant exists, each option it sets is on a rail and holds a legal value
  for (const preset of presets) {
    const pw: ProblemWhere = { file: preset.file, preset: preset.name };
    presetFacts(w, preset, pw);
    for (const [stepId, vid] of Object.entries(preset.variants)) {
      const s = w.steps.get(stepId);
      const ids = known.variantIds.get(stepId) ?? s?.variants?.map((v) => v.id);
      if (!s && !known.brokenSteps.has(stepId)) p.add('step-unknown', at(pw, `variants.${stepId}`), `preset ${preset.name} picks a variant of ${echo(stepId)}, which is no step of the recipe`, `name one of ${recipe.steps.filter((x) => x.variants).map((x) => x.id).join(', ') || '(no step has variants)'}`);
      else if (s && ids === undefined) p.add('variant-unknown', at(pw, `variants.${stepId}`), `preset ${preset.name} picks a variant of ${stepId}, which has no variants`, 'remove it');
      else if (ids !== undefined && !ids.includes(vid)) p.add('variant-unknown', at(pw, `variants.${stepId}`), `preset ${preset.name} picks variant ${echo(vid)} of ${stepId}, which it does not have`, `name one of ${ids.join(', ')}`);
    }
    for (const [key, v] of Object.entries(preset.set)) {
      const sw = at(pw, `set.${key}`);
      const dot = key.indexOf('.');
      if (dot < 1) {
        p.add('field-invalid', sw, `preset ${preset.name} sets ${echo(key)}, not "<step>.<option>"`, 'name the step and the option: "paint.size"');
        continue;
      }
      const [stepId, name] = [key.slice(0, dot), key.slice(dot + 1)];
      const s = w.steps.get(stepId);
      if (!s) {
        if (!known.brokenSteps.has(stepId)) p.add('step-unknown', sw, `preset ${preset.name} sets an option of ${echo(stepId)}, which is no step of the recipe`, `name one of ${recipe.steps.map((x) => x.id).join(', ')}`);
        continue;
      }
      const vid = Object.hasOwn(preset.variants, stepId) ? preset.variants[stepId] : undefined;
      // an option only some variants of the step take is that variant's own: the preset names the variant it is for, or a
      // run in which another variant is in force refuses it
      if (s.variants?.length && vid === undefined) {
        const owners = s.variants.filter((x) => [...x.rail.basic, ...x.rail.advanced].includes(name) || (w.typeOf(x)?.options.some((o) => o.name === name) ?? false)).map((x) => x.id);
        if (owners.length && owners.length < s.variants.length) {
          p.add('preset-variant-unnamed', sw, `preset ${preset.name} sets ${key}, an option only variant ${owners.join(' or ')} of step ${stepId} takes, and names no variant of ${stepId}`, `name the variant it is for: "variants": { "${stepId}": "${owners[0]}" }`);
          continue;
        }
      }
      const b = s.body ?? s.variants?.find((x) => x.id === vid) ?? s.variants?.[0] ?? null;
      if (!b) continue;
      const type = w.typeOf(b);
      if (!type) {
        if (b.kind === 'agent' || b.kind === 'choose') p.add('option-unknown', sw, `preset ${preset.name} sets ${key}, and step ${stepId} is ${b.kind === 'agent' ? 'agent work' : 'a choose'}, which has no options`, 'remove it');
        continue;
      }
      const opt = type.options.find((o) => o.name === name);
      if (!opt) p.add('option-unknown', sw, `preset ${preset.name} sets ${key}, and ${type.id} has no option called ${echo(name)}`, `name one of ${type.options.map((o) => o.name).join(', ')}`);
      else if (![...b.rail.basic, ...b.rail.advanced].includes(name)) p.add('option-not-on-rail', sw, `preset ${preset.name} sets ${key}, which the recipe fixes (it is on neither rail)`, `put ${name} on a rail of step ${stepId}, or remove it from the preset`);
      else w.value(opt, v, sw);
    }
    // a preset that sets one of the options a step type takes exactly one of, beside the one the step gives
    for (const stepId of new Set(Object.keys(preset.set).flatMap((k) => (k.indexOf('.') > 0 ? [k.slice(0, k.indexOf('.'))] : [])))) {
      const s = w.steps.get(stepId);
      const vid = Object.hasOwn(preset.variants, stepId) ? preset.variants[stepId] : undefined;
      const b = s?.body ?? s?.variants?.find((x) => x.id === vid) ?? s?.variants?.[0] ?? null;
      const type = b ? w.typeOf(b) : null;
      if (!b || !type) continue;
      const set = Object.fromEntries(Object.entries(preset.set).flatMap(([k, v]) => (k.startsWith(`${stepId}.`) ? [[k.slice(stepId.length + 1), v]] : [])));
      const mine = givenOfOne(type, b.with);
      const both = givenOfOne(type, { ...b.with, ...set });
      if (mine.length < 2 && both.length > 1) p.add('option-conflict', at(pw, 'set'), `preset ${preset.name} sets ${both.filter((x) => Object.hasOwn(set, x)).map((x) => `${stepId}.${x}`).join(', ')}, and step ${stepId} then gives ${both.join(' and ')}: ${type.id} takes exactly one of ${(type.oneRequired ?? []).join(', ')}`, `set only one of ${both.join(', ')} for step ${stepId}`);
    }
  }
}

/** Finds a recipe a use step names, as any recipe is found (the game's shadowing the shipped one), or null. */
export type FindRecipe = (id: string) => RecipeFolder | null;

/**
 * The rules a recipe with groups or use steps passes as written, before it is written out: each `each` names a list
 * input, the steps of one list stand together and none is a use step; no step reads into a group from outside it or from
 * another group (a result may read a group); `$item` only in a group's step, in an option that takes the item; each use
 * step's recipe is found, is not this one, passes its own check and has no use step of its own; each binding names an
 * input of it and fits that input; every input it requires is bound, and none of its lists is; and a reference to a use
 * step names one of its recipe's results. The recipes used, by use step, or null when a rule failed (nothing is written
 * out then).
 */
function checkWritten(recipe: Recipe, p: Problems, known: Known, find: FindRecipe | null, operations: OperationLookup): Map<string, UsedRecipe> | null {
  const before = p.list.length;
  const inputs = new Map(recipe.inputs.map((i) => [i.name, i] as const));
  const byId = new Map(recipe.steps.map((s) => [s.id, s] as const));
  // the groups: each names a list input; the steps of one list stand together; a use step is in none
  let prev: string | null = null;
  const closed = new Set<string>();
  for (const s of recipe.steps) {
    const list = s.each ?? null;
    if (prev !== null && prev !== list) closed.add(prev);
    prev = list;
    if (list === null) continue;
    const w: ProblemWhere = { step: s.id, field: 'each' };
    const input = inputs.get(list);
    if (!input) {
      if (!known.brokenInputs.has(list)) p.add('each-not-list', w, `step ${s.id} runs for each item of ${list}, which is no input of the recipe`, `name a list input: "each": "$input.<name>"${recipe.inputs.some((i) => i.type === 'list') ? ` (${recipe.inputs.filter((i) => i.type === 'list').map((i) => i.name).join(', ')})` : ''}`);
    } else if (input.type !== 'list') p.add('each-not-list', w, `step ${s.id} runs for each item of input ${list}, which is ${input.type}, not a list`, `make ${list} a list ("type": "list", "of": "size" or "word"), or name a list input`);
    if (s.use) p.add('each-use', w, `step ${s.id} is a use step, and a use step does not run for each item of a list yet`, 'run that recipe in a run of its own for each item, or write its steps into the group');
    if (closed.has(list)) p.add('each-apart', w, `the steps that run for each item of ${list} do not stand together: step ${s.id} comes after other steps`, `move ${s.id} beside the other steps that run for each item of ${list}`);
    // the shortest item of the list's type must fit after the id: `<id>-<item>` within a step id's length
    const shortest = input?.type === 'list' ? (input.of === 'size' ? 3 : 1) : 0;
    if (shortest && s.id.length + 1 + shortest > MAX_STEP_ID) p.add('expanded-id-too-long', { step: s.id, field: 'id' }, `step ${s.id} runs for each item of ${list}, and ${s.id}-<item> is longer than the ${MAX_STEP_ID} characters a step id may have for every item`, `shorten the id to ${MAX_STEP_ID - 1 - shortest} characters at most`);
    // a pick in a group among a step outside it would pick among the same takes once for each item
    const from = s.body?.kind === 'choose' && s.body.from !== null ? s.body.from.split('.')[0] : null;
    if (from !== null && recipe.steps.find((x) => x.id === from)?.each !== list) p.add('each-choose-outside', { step: s.id, field: 'from' }, `step ${s.id} picks for each item of ${list} among the takes of ${from}, which does not run for each item: it would pick among the same takes once for each item`, `move the pick out of the group, or make ${from} run for each item of ${list} too`);
  }
  const groupOf = (id: string): string | null => byId.get(id)?.each ?? null;
  /** A read across a group's edge: into a group from outside it, or from another group. */
  const crossing = (from: RecipeStep, to: string, where: ProblemWhere) => {
    const g = groupOf(to);
    const mine = groupOf(from.id);
    if (g === null || g === mine) return;
    if (mine === null) p.add('each-read-outside', where, `step ${from.id} reads step ${to}, which runs for each item of ${g}, so a step outside that group cannot tell which item's it reads`, `read ${to} from a step of the same group (each: "$input.${g}"), or make it a result`);
    else p.add('each-read-other', where, `step ${from.id} runs for each item of ${mine} and reads step ${to}, which runs for each item of ${g}`, 'a step of a group reads the steps of its own group and steps outside any group');
  };
  for (const s of recipe.steps) {
    if (s.when && 'step' in s.when) crossing(s, s.when.step, { step: s.id, field: 'when' });
    // a step named for its variant is named as the run writes it out: outside its group it has an id per item
    else if (s.when && 'runs' in s.when) crossing(s, s.when.runs, { step: s.id, field: 'when' });
    if (s.use) {
      for (const [name, b] of Object.entries(s.use.inputs)) {
        for (const ref of Array.isArray(b) ? b : [b]) {
          const r = typeof ref === 'string' ? parseRef(ref) : null;
          if (r?.kind === 'step') crossing(s, r.step, { step: s.id, field: `inputs.${name}` });
        }
      }
    }
    for (const { body, variant } of bodiesOf(s)) {
      const w: ProblemWhere = variant ? { step: s.id, variant } : { step: s.id };
      for (const [port, refs] of Object.entries(body.needs)) {
        for (const ref of refs) {
          const r = parseRef(ref);
          if (r?.kind === 'step') crossing(s, r.step, at(w, `needs.${port}`));
        }
      }
      if (body.kind === 'choose' && body.from !== null) crossing(s, body.from.split('.')[0], at(w, 'from'));
      if (body.retry?.until) crossing(s, body.retry.until, at(w, 'retry.until'));
      // $item: in a group's step, in an option that takes an item of its list
      const type = contractOf(body, { operations });
      const list = groupOf(s.id);
      const of = list !== null ? inputs.get(list)?.of : undefined;
      for (const [field, values] of [['with', body.with], ['retry.set', body.retry?.set ?? {}]] as const) {
        for (const [name, v] of Object.entries(values)) {
          if (v !== ITEM_REF) continue;
          const iw = at(w, `${field}.${name}`);
          if (list === null) {
            p.add('item-outside', iw, `${whereWords(w)}: ${ITEM_REF} is the item of a group's list, and step ${s.id} runs for no list`, `give the value itself or "$input.<name>", or make ${s.id} run for each item of a list ("each": "$input.<list>")`);
            continue;
          }
          const opt = type?.options.find((o) => o.name === name);
          if (opt && opt.type !== 'text' && !(opt.type === 'size' && of === 'size')) p.add('item-type', iw, `${whereWords(w)}: option ${name} is ${opt.type}, and an item of ${list} is a ${of ?? 'value'}`, of === 'size' ? 'give $item to a size or a text option' : 'give $item to a text option');
        }
      }
    }
  }
  for (const r of recipe.results) {
    const groups = [...new Set(r.refs.flatMap((ref) => {
      const x = parseRef(ref);
      const g = x?.kind === 'step' ? groupOf(x.step) : null;
      return g !== null ? [g] : [];
    }))];
    if (groups.length > 1) p.add('each-read-other', { field: `results.${r.name}` }, `result ${r.name} comes from steps that run for each item of ${groups.join(' and of ')}, and a result comes from one group`, 'make one result for each group');
    // a long part ships beside each item's result, so it comes from the result's own group (or from none when the result does)
    const mainRef = parseRef(r.from);
    const own = mainRef?.kind === 'step' ? groupOf(mainRef.step) : null;
    for (const part of partsOf(r)) {
      const g = groupOf(part.step);
      if (part.suffix !== null && g !== own) p.add('each-read-other', { field: `results.${r.name}.parts` }, `result ${r.name}: its part ${part.from} comes from a step that runs ${g !== null ? `for each item of ${g}` : 'once'}, and the result ${own !== null ? `is one for each item of ${own}` : 'is one'}`, 'make the part come from a step of the result\'s own group, or ship it as a result of its own');
    }
  }
  // the use steps: their recipes, found and checked, and their bindings
  const used = new Map<string, UsedRecipe>();
  for (const s of recipe.steps) {
    if (!s.use) continue;
    const w: ProblemWhere = { step: s.id };
    const id = s.use.recipe;
    if (id === recipe.id) {
      p.add('use-self', at(w, 'recipe'), `step ${s.id} uses recipe ${id}, which is this recipe`, 'a recipe cannot use itself: write the steps out');
      continue;
    }
    const folder = find ? find(id) : null;
    if (!folder || !folder.hasRecipe) {
      p.add('use-unknown', at(w, 'recipe'), `step ${s.id} uses recipe ${id}, and there is no recipe called ${id}`, 'pixelriver recipe list names the recipes there are');
      continue;
    }
    const c = checkRecipe(folder, { operations });
    if (c.recipe?.steps.some((x) => x.use)) {
      p.add('use-nested', at(w, 'recipe'), `step ${s.id} uses recipe ${id}, which has a use step of its own, and a used recipe may not use another yet`, `use a recipe with no use step, or write ${id}'s steps out`);
      continue;
    }
    if (!c.ok || !c.recipe) {
      p.add('use-invalid', at(w, 'recipe'), `step ${s.id} uses recipe ${id}, which does not pass its own check (${c.problems.slice(0, 2).map((x) => `${x.code}: ${x.message}`).join('; ')})`, `pixelriver recipe check ${id} names each problem`);
      continue;
    }
    const inner = c.recipe;
    for (const [name, b] of Object.entries(s.use.inputs)) {
      const bw = at(w, `inputs.${name}`);
      const input = inner.inputs.find((i) => i.name === name);
      if (!input) p.add('use-input-unknown', bw, `step ${s.id} binds ${name}, which is no input of recipe ${id}`, `bind one of ${inner.inputs.map((i) => i.name).join(', ') || '(it has none)'}`);
      else if (input.type === 'list') p.add('use-each-bound', bw, `step ${s.id} binds recipe ${id}'s list ${name}, and the steps a used recipe runs for each item of a list do not run yet`, `leave ${name} unbound: the steps that run for each of its items are left out`);
      else bindingFits(recipe, inputs, known, s.id, input, b, bw, p);
    }
    for (const input of inner.inputs) {
      if (!input.optional && !Object.hasOwn(s.use.inputs, input.name)) p.add('use-input-unbound', at(w, `inputs.${input.name}`), `step ${s.id} leaves recipe ${id}'s input ${input.name} unbound, and that recipe needs it`, `bind it in inputs: "${input.name}": "$input.<an input of this recipe>" or a value`);
    }
    used.set(s.id, { recipe: inner, folder });
  }
  // a reference to a use step names one of its recipe's results
  const names = (u: string) => used.get(u)?.recipe.results.map((r) => r.name) ?? null;
  const resultRef = (stepId: string, output: string | null, where: ProblemWhere, ref: string) => {
    const have = names(stepId);
    if (have === null || (output !== null ? have.includes(output) : have.length === 1)) return;
    p.add('output-unknown', where, `${ref}: step ${stepId} is recipe ${byId.get(stepId)?.use?.recipe ?? ''}, which hands back ${have.join(', ') || 'nothing'}${output === null ? ', so the reference names one of them' : ''}`, `name one of its results: "$step.${stepId}.<result>"`);
  };
  for (const s of recipe.steps) {
    for (const { body, variant } of bodiesOf(s)) {
      const w: ProblemWhere = variant ? { step: s.id, variant } : { step: s.id };
      for (const [port, refs] of Object.entries(body.needs)) {
        for (const ref of refs) {
          const r = parseRef(ref);
          if (r?.kind === 'step') resultRef(r.step, r.output, at(w, `needs.${port}`), ref);
        }
      }
      if (body.kind === 'choose' && body.from !== null) {
        const [src, out] = body.from.split('.');
        resultRef(src, out ?? null, at(w, 'from'), body.from);
      }
    }
  }
  for (const r of recipe.results) {
    for (const ref of r.refs) {
      const x = parseRef(ref);
      if (x?.kind === 'step') resultRef(x.step, x.output, { field: `results.${r.name}` }, ref);
    }
  }
  return p.list.length === before ? used : null;
}

/** One binding of a use step: a file input to a reference (or a list of them), a value input to an outer input of its type or a literal of it. */
function bindingFits(recipe: Recipe, inputs: ReadonlyMap<string, RecipeInput>, known: Known, stepId: string, input: RecipeInput, b: unknown, where: ProblemWhere, p: Problems) {
  const bad = (what: string, fix: string) => p.add('use-binding', where, `step ${stepId} binds ${input.name} (${input.type === 'file' ? 'a file' : input.type}) to ${echo(b)}, ${what}`, fix);
  if (b === ITEM_REF || (Array.isArray(b) && b.includes(ITEM_REF))) {
    p.add('item-outside', where, `step ${stepId}: ${ITEM_REF} is the item of a group's list, and a use step runs for no list`, 'bind an input of this recipe, a step\'s output or a value');
    return;
  }
  if (input.type === 'file') {
    const refs = Array.isArray(b) ? b : [b];
    if (!refs.length || !refs.every((x) => typeof x === 'string' && parseRef(x) !== null)) return bad('and a file is bound to a reference', 'write "$input.<file input>", "$step.<id>.<output>", or a list of them');
    for (const ref of refs) {
      const r = typeof ref === 'string' ? parseRef(ref) : null;
      if (r?.kind !== 'input') continue;
      const outer = inputs.get(r.name);
      if (!outer) {
        if (!known.brokenInputs.has(r.name)) p.add('input-unknown', where, `${ref} names no input of the recipe`, recipe.inputs.length ? `name one of ${recipe.inputs.map((i) => i.name).join(', ')}, or add the input` : 'add the input to "inputs"');
      } else if (outer.type !== 'file') bad(`and input ${outer.name} is ${outer.type}, not a file`, 'bind a file input, or a step\'s output');
    }
    return;
  }
  if (typeof b === 'string' && b.startsWith('$')) {
    const r = parseRef(b);
    if (r?.kind !== 'input') return bad('and a value is bound to "$input.<name>" or given as it is', 'bind an input of this recipe, or give the value');
    const outer = inputs.get(r.name);
    if (!outer) {
      if (!known.brokenInputs.has(r.name)) p.add('input-unknown', where, `${b} names no input of the recipe`, recipe.inputs.length ? `name one of ${recipe.inputs.map((i) => i.name).join(', ')}, or add the input` : 'add the input to "inputs"');
      return;
    }
    const fits = outer.type === input.type || (outer.type === 'choice' && input.type === 'text');
    if (!fits) return bad(`and input ${outer.name} is ${outer.type}`, `bind an input of type ${input.type}, or give the value`);
    const extra = outer.type === 'choice' && input.type === 'choice' ? (outer.values ?? []).filter((x) => !(input.values ?? []).includes(x)) : [];
    if (extra.length) bad(`and ${outer.name} may be ${extra.join(', ')}, which ${input.name} does not take`, `offer only ${(input.values ?? []).join(', ')}`);
    // a number in a range is bound only to a number held within it
    const wider = input.type === 'number' && ((input.min !== undefined && (outer.min === undefined || outer.min < input.min)) || (input.max !== undefined && (outer.max === undefined || outer.max > input.max)));
    if (wider) bad(`and ${outer.name} may be ${rangeWords(outer)}, where ${input.name} takes ${rangeWords(input)}`, `give ${outer.name} a min and max within ${rangeWords(input)}`);
    return;
  }
  if (!literalFits({ type: input.type, values: input.values ?? undefined }, b)) return bad(`which is not ${typeWords({ type: input.type, values: input.values ?? undefined })}`, `give ${typeWords({ type: input.type, values: input.values ?? undefined })}, or "$input.<name>"`);
  const outOfRange = numberMisfit(input, b);
  if (outOfRange !== null) return bad(`which is not ${outOfRange}`, `give ${outOfRange}, or "$input.<name>"`);
  if (typeof b === 'string' && /\{\{|\}\}/.test(b)) bad('and a value written into a prompt may not hold {{ or }}', 'take the braces out');
}

/** A recipe's check: whether it passes, the recipe as written, its presets, every problem, and (with a group or a use step) the plain recipe it was checked as and the recipes it uses. */
export type CheckedRecipe = { ok: boolean; recipe: Recipe | null; presets: Preset[]; problems: RecipeProblem[]; expansion: Expansion | null; used: Map<string, UsedRecipe> };

/**
 * A recipe folder checked: `ok` when it has no problem, the recipe as parsed (null when recipe.json is not one; when not
 * `ok` it must not run), its presets, and every problem. The problems of a game's presets-only folder are not among
 * them: they are `folder.overlayProblems`, that folder's own. A recipe with a group or a use step is checked as written
 * (checkWritten), then written out with a stand-in item for each list (`expansion`, which `find` gives the recipes its
 * use steps name: `used`) and that plain recipe wired as any other. A service step's operation is looked up in
 * `operations`: by default the provider cards of the PixelRiver home and of the game the folder is in, read when the
 * first service step asks; a run's recipe read back passes its pins.
 */
export function checkRecipe(folder: RecipeFolder, { find = null, operations = cardOperations({ projectRoot: folder.dir ? nearestProjectRoot(folder.dir) : null }) }: { find?: FindRecipe | null; operations?: OperationLookup } = {}): CheckedRecipe {
  const p = new Problems();
  p.list.push(...folder.problems);
  const known: Known = { brokenInputs: new Set(), brokenSteps: new Set(), variantIds: new Map() };
  const recipe = parseRecipe(folder, p, known);
  const presets = parsePresets(folder, p);
  let expansion: Expansion | null = null;
  let used = new Map<string, UsedRecipe>();
  if (recipe) {
    const before = p.list.length;
    if (needsExpansion(recipe)) {
      const found = checkWritten(recipe, p, known, find, operations);
      if (found) {
        used = found;
        expansion = expandRecipe(recipe, folder.prompts, found, 'stand-in');
        p.list.push(...expansion.problems);
        if (!expansion.problems.length) checkWiring(expansion.recipe, presets, { ...folder, prompts: expansion.prompts }, p, known, operations);
      }
    } else {
      const many = tooManySteps(recipe, recipe.steps.length);
      if (many) p.list.push(many);
      else checkWiring(recipe, presets, folder, p, known, operations);
    }
    for (const q of p.list.slice(before)) if (!q.where.file) q.where = { file: `${folder.shown}/recipe.json`, ...q.where };
  }
  return { ok: p.list.length === 0 && recipe !== null, recipe, presets, problems: p.list, expansion, used };
}
