// The header of a run, as the store reads it back: a one-step receipt's (kind `step`: its step type's contract) and a
// recipe run's (kind `recipe`). A recipe run's header pins everything a reader needs, so an old run reads after the
// recipe or a step type changes: `recipe` (its id, revision, source, every file as text: recipe.json, each prompt, the
// preset used; `hash` over those files in name order; for a recipe with a group or a use step, recipe.json is the plain
// recipe ./expand.mts wrote out of it, with the prompts it reads and the preset written out, and the files as written
// are pinned beside it under `written/`, a used recipe's under `written/use/<use step>/`), `contracts` (a copy of every
// step type the recipe uses; a service step's, under its operation's reference, is the operation whole with the card's id
// and its approval hash, `service`: ./contracts.mts),
// `inputs` (a value, or a kept file: hashed and copied under the run's `inputs/`), `preset`, `options` (per step, as the
// recipe writes them: a reference stays a reference), `variants` (the variant of each step that has some), `chosen`
// (why each of those steps runs it: VARIANT_WHYS), `aspect`,
// `batch`, `subject` (what the run makes, in a few words: the name rows, pages, status and the Library call it by),
// `purpose`, `entry`, `brought` (files kept under `brought/`), `stopAt`, `skip` (the steps the owner skipped: written
// only when there is one), `out` (each result's shipped path) and `parent` (a fork's run and step). Every other key is
// written, null or empty when not given. `aspect` and `batch` are one
// short line of plain characters; every name a file of the run is called by (an input, a brought file's port) is a
// plain name, so a kept copy is always a file directly in the run's `inputs/` or `brought/`.
//
// The reader keeps every field, and refuses (`header-damaged`) any that is missing, unknown or of the wrong type:
// nothing is defaulted and nothing is dropped (`chosen` alone may be missing, in a run made before it was written: null). Keyed collections are read into null-prototype objects (a header on disk
// is untrusted: a key `constructor` must name nothing but itself), and a pinned recipe must parse (pinnedCheck gives
// the checker's whole verdict, which a run must pass when it is made).
import { isInt, isRecord } from '../guards.mts';
import { checkRecipe } from './check.mts';
import { isServiceContract, pinnedOperations } from './contracts.mts';
import type { OperationLookup } from './contracts.mts';
import { needsExpansion } from './expand.mts';
import { rawHash } from './hash.mts';
import { inputValue, maxItems, MAX_WORD, RECIPE_ID_RE, TOOL_INPUT, WORD_RE } from './recipe-file.mts';
import type { PresetFile, Recipe, RecipeProblem, RecipeSource, RecipeStep, StepBody } from './recipe-file.mts';
import { HASH_RE, isProjectPath, PLAIN_NAME_RE, RUN_ID_RE, STEP_ID_RE } from './run-events.mts';
import type { FactValue, PortKind, PromiseValue, StepInput, StepOption, StepOutput, StepType } from './step-types.mts';

/** The format of a one-step receipt's header and log. */
export const RECEIPT_SCHEMA = 1;
/**
 * The format a recipe run is written in: 2 since its log holds `job` lines (a job a service step made at the provider);
 * a run of format 1 is read as before. A run of a format above this one was made by a newer PixelRiver: the reader says
 * so (`newer-format`) and never calls it damaged.
 */
export const RUN_SCHEMA = 2;
export type RunSchema = 1 | typeof RUN_SCHEMA;

/** A file the run keeps a copy of: where it was (a project path, or `outside` with its base name), its hash and raw size, and the copy (run-relative). */
export type KeptFile = { path: string | null; outside?: true; file?: string; hash: string; bytes: number; kept: string };
/** Where a brought file came from when it was a take of another run. */
export type TakeOrigin = { run: string; step: string; attempt: number; output: string; index?: number };
export type BroughtFile = KeptFile & { from?: TakeOrigin };
export type ParentRef = { run: string; step: string };
/** Where a run's recipe was read: shipped with PixelRiver, the game's own, or the person's own (in their home). */
export const PINNED_SOURCES = Object.freeze(['shipped', 'game', 'personal'] as const);
export type PinnedSource = (typeof PINNED_SOURCES)[number];
/** The source a run pins for a recipe read from `source`: a folder named by its path is read as the game's. */
export const pinnedSource = (source: RecipeSource): PinnedSource => (source === 'folder' ? 'game' : source);
export type PinnedRecipe = { id: string; revision: number; source: PinnedSource; hash: string; files: Record<string, string> };
export type StepRunHeader = {
  schema: typeof RECEIPT_SCHEMA; id: string; kind: 'step'; createdAt: string; by: string;
  step: { type: string; contract: StepType };
  /** Kept as read (a one-step receipt writes null, {}, null). */
  recipe: unknown; inputs: unknown; parent: unknown;
};
export type RecipeRunHeader = {
  schema: RunSchema; id: string; kind: 'recipe'; createdAt: string; by: string; step: null;
  recipe: PinnedRecipe;
  contracts: Record<string, StepType>;
  /** A value of the input's type, or a KeptFile for a file input. */
  inputs: Record<string, unknown>;
  preset: string | null;
  options: Record<string, Record<string, unknown>>;
  variants: Record<string, string>;
  /**
   * Why each step that has variants runs the one it runs (recipes/variants.mts VARIANT_WHYS); null in a run made before
   * the why was recorded (the key is missing there: every run made since writes it).
   */
  chosen: Record<string, VariantWhy> | null;
  aspect: string | null; batch: string | null;
  /** What the run makes, in a few words (`brass lantern`): given with --name, else from the shipped path or the brief. */
  subject: string | null;
  purpose: 'trial' | 'production' | null;
  entry: string | null; brought: Record<string, BroughtFile>; stopAt: string | null;
  /**
   * The steps the run was asked to skip (`recipe run --skip`), in recipe order: never run, and a step that reads one
   * reads its pass-through instead. Written only when there is one: a run that skips nothing has no such key.
   */
  skip?: string[];
  /**
   * Who asked for the skips (written with `skip`, never without): the person (`--by person` with their words, or a run
   * request the owner sent from the Workshop) or the agent on its own (a bare `--skip`).
   */
  skipBy?: SkipBy;
  /**
   * How many takes a take-making step makes in this run, where the run asked for fewer than the recipe's own `takes`
   * (`--set <step>.takes=<n>`, 1 up to the recipe's number). Written only when there is one.
   */
  takes?: Record<string, number>;
  out: Record<string, string>; parent: ParentRef | null;
};
/** Who asked a run to skip its steps, and the words that say so (the person's own, relayed; the agent's reason, if any). */
export type SkipBy = { by: 'person' | 'agent'; why: string | null };
/** The steps a run was asked to skip, whoever asked (none when the header names none). */
export const askedSkips = (h: Pick<RecipeRunHeader, 'skip'>): readonly string[] => h.skip ?? [];
/** Who asked a run's skips: the header's, else (none recorded) the agent, so a record never says more than is known. */
export const skipAsker = (h: Pick<RecipeRunHeader, 'skipBy'>): SkipBy => h.skipBy ?? { by: 'agent', why: null };
/** "skipped by the owner" (with their words, quoted, when given) or "skipped by the agent on its own". */
export const skipWho = (b: SkipBy): string => (b.by === 'person' ? `skipped by the owner${b.why !== null ? ` ("${b.why}")` : ''}` : 'skipped by the agent on its own');
/** The option `--set` gives a take-making step for how many takes it makes (its step type's count option names it too). */
export const TAKES_OPTION = 'takes';
/** How many takes a step makes in a run: the number the run asked for, else the recipe's own (null: the step makes no takes). */
export function takesInForce(body: Pick<StepBody, 'takes'>, asked: Readonly<Record<string, number>> | undefined, step: string): number | null {
  if (body.takes === null) return null;
  const n = asked ? own(asked, step) : undefined;
  return n !== undefined && isInt(n) && n >= 1 && n <= body.takes ? n : body.takes;
}
/** Whether `--set <step>.<name>` names how many takes a take-making step makes: `takes`, or its step type's count option. */
export const namesTakes = (body: Pick<StepBody, 'takes'>, name: string, count: string | undefined): boolean => body.takes !== null && (name === TAKES_OPTION || (count !== undefined && name === count));
/** A number of takes as `--set` gives it (text or a number), or the rule it breaks: a whole number from 1 to the recipe's. */
export function takesValue(body: Pick<StepBody, 'takes'>, value: unknown): number | string {
  const n = typeof value === 'string' && /^\d{1,3}$/.test(value.trim()) ? Number(value.trim()) : value;
  const most = body.takes ?? 1;
  return isInt(n) && n >= 1 && n <= most ? n : `a whole number of takes from 1 to ${most} (the recipe makes at most ${most})`;
}
export type RunHeader = StepRunHeader | RecipeRunHeader;

/**
 * Why a step runs the variant it runs: its preset's, asked for (`--variant`, a request), the first listed that is ready,
 * the only one that is ready, or not reached by the run (the first listed then, which runs nothing); `not-recorded`: a
 * fork's variant inherited from a run made before the why was recorded.
 */
export const VARIANT_WHYS = Object.freeze(['preset', 'asked', 'first-ready', 'only-ready', 'not-reached', 'not-recorded'] as const);
export type VariantWhy = typeof VARIANT_WHYS[number];
const isVariantWhy = (v: unknown): v is VariantWhy => VARIANT_WHYS.some((w) => w === v);

/** The keys of a recipe run's header, in the order written. */
export const RECIPE_HEADER_KEYS: readonly string[] = Object.freeze(['schema', 'id', 'kind', 'createdAt', 'by', 'step', 'recipe', 'contracts', 'inputs', 'preset', 'options', 'variants', 'chosen', 'aspect', 'batch', 'subject', 'purpose', 'entry', 'brought', 'stopAt', 'skip', 'skipBy', 'takes', 'out', 'parent']);
/** A prompt a run pins: `prompts/<file>`, or a copy the expander wrote (`prompts/use/<step>/<file>`, `prompts/each/<step>/<file>`). */
const PROMPT_FILE_RE = /^prompts\/(?:(?:use|each)\/[a-z][a-z0-9-]{0,31}\/)?[^/\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,120}$/u;
const PRESET_FILE_RE = /^presets\/([a-z][a-z0-9-]*)\.json$/;
/** A file of a recipe as written, pinned beside the plain one: its own (the preset used too) or a used recipe's. */
const WRITTEN_FILE_RE = /^written\/(?:(?:use\/[a-z][a-z0-9-]{0,31}\/)?(?:recipe\.json|prompts\/[^/\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,120})|presets\/[a-z][a-z0-9-]*\.json)$/u;
/** A kept file's copy: `inputs/<name>[ext]` or `brought/<port>[ext]`, a plain name. */
export const KEPT_RE = /^(inputs|brought)\/[a-z][A-Za-z0-9-]{0,39}(\.[A-Za-z0-9.]{1,15})?$/;
/** An aspect or a batch: one short line of plain characters. */
export const LABEL_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}$/;
const SIZE_RE = /^[1-9][0-9]*x[1-9][0-9]*$/;
/** A run's subject: a few words of letters, digits, spaces and . ' _ -, at most 60 characters. */
export const SUBJECT_RE = /^[\p{L}\p{N}][\p{L}\p{N} '._-]{0,59}$/u;

/**
 * What a run makes, in a few words, when no name is given: the base name of the path its result ships to (`lantern` for
 * art/lantern.png), else the first words before any comma of the text that describes it (the recipe's first required
 * text input: `brass lantern` for a brief "a brass lantern, lit"), without a leading article; null when neither gives
 * words.
 */
export function subjectOf(brief: unknown, out: string | null): string | null {
  const clean = (s: string) => s.replace(/[^\p{L}\p{N} '._-]+/gu, ' ').replace(/\s+/g, ' ').trim();
  let words: string[] = [];
  if (out !== null) words = clean((out.split('/').at(-1) ?? '').replace(/\.[^.]*$/, '').replace(/[-_.]+/g, ' ')).split(' ');
  else if (typeof brief === 'string') words = clean(brief.split(/[,;:!?\n()]|\.\s/)[0] ?? '').split(' ');
  words = words.filter(Boolean);
  if (words.length > 1 && /^(a|an|the)$/i.test(words[0])) words = words.slice(1);
  let s = '';
  for (const w of words.slice(0, 6)) {
    if (`${s} ${w}`.trim().length > 60) break;
    s = `${s} ${w}`.trim();
  }
  return SUBJECT_RE.test(s) ? s : null;
}

/** A record with no prototype, so a key read from disk names only itself. */
export function dict<T>(entries: Iterable<readonly [string, T]> = []): Record<string, T> {
  const out: Record<string, T> = Object.create(null);
  for (const [k, v] of entries) out[k] = v;
  return out;
}
/** A record's own value at `key`, never an inherited one. */
export const own = <T,>(rec: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(rec, key) ? rec[key] : undefined);

// ------------------------------------------------------------------------------------------------- contracts

const OPTION_TYPES: readonly string[] = ['text', 'number', 'boolean', 'choice', 'size', 'url', 'path', 'json'];
const portKind = (v: unknown): PortKind | null => (v === 'image' || v === 'mesh' || v === 'audio' || v === 'data' || v === 'file' || v === 'any' ? v : null);
const optionalFlag = (v: unknown) => v === undefined || typeof v === 'boolean';
const isFactValue = (v: unknown): v is FactValue => typeof v === 'boolean' || typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v));
/** A map of fact to required value as an input's `needs` holds it, or null. */
function needsOf(v: unknown): Record<string, FactValue> | null {
  if (!isRecord(v)) return null;
  const out = dict<FactValue>([]);
  for (const [k, x] of Object.entries(v)) {
    if (!isFactValue(x)) return null;
    out[k] = x;
  }
  return out;
}

/** A map of fact to promised value as an output's `promises` holds it (a value, `{ option, default }` or `{ input }`), or null. */
function promisesOf(v: unknown): Record<string, PromiseValue> | null {
  if (!isRecord(v)) return null;
  const out = dict<PromiseValue>([]);
  for (const [k, x] of Object.entries(v)) {
    if (isFactValue(x)) out[k] = x;
    else if (isRecord(x) && typeof x.option === 'string' && isFactValue(x.default) && Object.keys(x).length === 2) out[k] = { option: x.option, default: x.default };
    else if (isRecord(x) && typeof x.input === 'string' && Object.keys(x).length === 1) out[k] = { input: x.input };
    else return null;
  }
  return out;
}

/** A port (input or output) of a contract as read, every field kept; null when a field is missing or of the wrong type. */
function portOf(p: unknown, output: boolean): (StepInput & StepOutput) | null {
  if (!isRecord(p) || typeof p.name !== 'string' || !optionalFlag(p.list) || !optionalFlag(p.optional)) return null;
  const kind = portKind(p.kind);
  if (kind === null || (output && p.needs !== undefined) || (!output && p.promises !== undefined)) return null;
  const needs = p.needs === undefined ? undefined : needsOf(p.needs);
  const promises = p.promises === undefined ? undefined : promisesOf(p.promises);
  if (needs === null || promises === null) return null;
  return { ...p, name: p.name, kind, ...(p.list === true ? { list: true } : {}), ...(p.optional === true ? { optional: true } : {}), ...(needs ? { needs } : {}), ...(promises ? { promises } : {}) };
}

/** An option of a contract as read, every field kept; null when a field is missing or of the wrong type. */
function optionOf(o: unknown): StepOption | null {
  if (!isRecord(o) || typeof o.name !== 'string' || typeof o.summary !== 'string' || (o.rail !== 'basic' && o.rail !== 'advanced')) return null;
  const type = OPTION_TYPES.includes(String(o.type)) ? o.type : null;
  if (type !== 'text' && type !== 'number' && type !== 'boolean' && type !== 'choice' && type !== 'size' && type !== 'url' && type !== 'path' && type !== 'json') return null;
  if ((o.flag !== undefined && typeof o.flag !== 'string') || (o.pattern !== undefined && typeof o.pattern !== 'string')) return null;
  if (o.values !== undefined && !(Array.isArray(o.values) && o.values.every((x) => typeof x === 'string'))) return null;
  const values: string[] | null = Array.isArray(o.values) ? o.values.filter((x) => typeof x === 'string') : null;
  return { ...o, name: o.name, ...(typeof o.flag === 'string' ? { flag: o.flag } : {}), type, ...(values ? { values } : {}), ...(typeof o.pattern === 'string' ? { pattern: o.pattern } : {}), rail: o.rail, summary: o.summary };
}

/**
 * A step type contract as a header keeps it, rebuilt from what was read with every field kept (the facts each input
 * needs and each output promises, `count`, `paid`, `usualSeconds`, `maxSeconds`, and any field a later registry
 * adds); null when it is not one.
 */
export function contractOf(v: unknown): StepType | null {
  if (!isRecord(v) || !Array.isArray(v.inputs) || !Array.isArray(v.options) || !Array.isArray(v.outputs)) return null;
  const { id, command, summary, kind } = v;
  if (typeof id !== 'string' || typeof command !== 'string' || typeof summary !== 'string' || (kind !== 'tool' && kind !== 'service' && kind !== 'check')) return null;
  if ((v.count !== undefined && typeof v.count !== 'string') || (v.paid !== undefined && v.paid !== true)) return null;
  const seconds = (x: unknown) => x === undefined || (typeof x === 'number' && Number.isFinite(x) && x > 0);
  if (!seconds(v.usualSeconds) || !seconds(v.maxSeconds)) return null;
  const inputs = v.inputs.map((p) => portOf(p, false));
  const outputs = v.outputs.map((p) => portOf(p, true));
  const options = v.options.map(optionOf);
  if (inputs.includes(null) || outputs.includes(null) || options.includes(null)) return null;
  return {
    ...v, id, kind, command, summary,
    inputs: inputs.filter((p) => p !== null), options: options.filter((o) => o !== null), outputs: outputs.filter((p) => p !== null),
    ...(typeof v.count === 'string' ? { count: v.count } : {}), ...(v.paid === true ? { paid: true } : {}),
    ...(typeof v.usualSeconds === 'number' ? { usualSeconds: v.usualSeconds } : {}), ...(typeof v.maxSeconds === 'number' ? { maxSeconds: v.maxSeconds } : {}),
  };
}

// ------------------------------------------------------------------------------------------------- the pinned recipe

/** The content hash of a recipe's pinned files: each name and text (CRLF read as LF), in name order. */
export function recipeHash(files: Readonly<Record<string, string>>): string {
  const names = Object.keys(files).sort();
  return rawHash(JSON.stringify(names.map((n) => [n, String(files[n]).replace(/\r\n/g, '\n')])));
}

/** Whether a pinned file's name is one a recipe has: recipe.json, a prompt, a preset, a file as written (`written/…`). */
export const pinnedName = (name: string) => name === 'recipe.json' || PROMPT_FILE_RE.test(name) || PRESET_FILE_RE.test(name) || WRITTEN_FILE_RE.test(name);

type Checked = { ok: boolean; recipe: Recipe | null; problems: RecipeProblem[] };
const checked = new WeakMap<object, Checked>();
/**
 * The pinned recipe as the checker reads it from the text the header keeps (never the folder it came from): whether it
 * passes, the recipe parsed (null when recipe.json does not parse), and its problems. A run is made only of a recipe
 * that passes; a reader takes the recipe whatever the checker now says of its wiring (a step type may have changed
 * since: the run pinned what it ran). A service step's operation is read from `operations` (the cards or the pins of a
 * run being made); a reader gives none, and the cards are never read for it.
 */
export function pinnedCheck(pin: PinnedRecipe, operations?: OperationLookup): Checked {
  const known = operations ? undefined : checked.get(pin);
  if (known !== undefined) return known;
  const files = pin.files;
  let json: unknown;
  try {
    json = JSON.parse(own(files, 'recipe.json') ?? '');
  } catch {
    const none = { ok: false, recipe: null, problems: [{ code: 'json-invalid', where: { file: 'recipe.json' }, message: 'recipe.json is not JSON', fix: 'pin the recipe as loaded' }] };
    if (!operations) checked.set(pin, none);
    return none;
  }
  const prompts = new Map(Object.keys(files).filter((n) => PROMPT_FILE_RE.test(n)).map((n) => [n, files[n]]));
  const presets = new Map<string, PresetFile>();
  for (const n of Object.keys(files)) {
    const m = PRESET_FILE_RE.exec(n);
    if (!m) continue;
    let pj: unknown;
    try {
      pj = JSON.parse(files[n]);
    } catch {
      pj = null;
    }
    presets.set(m[1], { name: m[1], json: pj, source: pin.source, file: n });
  }
  const { ok, recipe, problems } = checkRecipe({ id: pin.id, source: pin.source, dir: '', shown: `recipe ${pin.id}`, hasRecipe: true, json, prompts, presets, shadows: false, problems: [], files }, { operations: operations ?? pinnedOperations(dict<StepType>([])) });
  // a run pins a plain recipe: one with a group or a use step is written out before it is pinned
  const plain = recipe === null || !needsExpansion(recipe);
  const result = plain ? { ok, recipe, problems } : { ok: false, recipe, problems: [...problems, { code: 'recipe-not-plain', where: { file: 'recipe.json' }, message: 'the pinned recipe.json has a step that runs for each item of a list or is another recipe', fix: 'pin the recipe as expand.mts writes it out' }] };
  if (!operations) checked.set(pin, result);
  return result;
}

/** The recipe its pinned files hold (pinnedCheck's), or null when recipe.json does not parse. */
export function pinnedRecipe(pin: PinnedRecipe): Recipe | null {
  return pinnedCheck(pin).recipe;
}

/** The body a step runs in a run: its own, or the variant the header names (null for a step whose body did not parse). */
export function bodyOf(step: RecipeStep, variants: Readonly<Record<string, string>>): { body: StepBody; variant: string | null } | null {
  if (step.body) return { body: step.body, variant: null };
  const id = own(variants, step.id);
  const v = step.variants?.find((x) => x.id === id);
  return v ? { body: v, variant: v.id } : null;
}

/**
 * The tool an agent step is given in a run: the recipe's `tool` input (as given, else its default) where the recipe
 * declares one (the custom recipe, one captured from a custom run), else the tool the step's own body names
 * (`blender.mcp`); null for a step that is not agent work, or names none.
 */
export function agentToolOf(recipe: Recipe, inputs: Readonly<Record<string, unknown>>, variants: Readonly<Record<string, string>>, step: string): string | null {
  const s = recipe.steps.find((x) => x.id === step);
  const b = s ? bodyOf(s, variants) : null;
  if (b?.body.kind !== 'agent') return null;
  if (recipe.inputs.some((i) => i.name === TOOL_INPUT)) {
    const v = inputValue(recipe, inputs, TOOL_INPUT);
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return typeof b.body.tool === 'string' ? b.body.tool : null;
}

/** Every step type a recipe names (a service step's: its operation's reference), across all variants of every step. */
export function typesUsed(recipe: Recipe): string[] {
  const out = new Set<string>();
  for (const s of recipe.steps) for (const b of s.body ? [s.body] : (s.variants ?? [])) if ((b.kind === 'tool' || b.kind === 'check' || b.kind === 'service') && b.type !== null) out.add(b.type);
  return [...out].sort();
}

/** Whether a value is a reference as a recipe's `with` writes one: `"$input.<name>"` or `{ "text": "prompts/<file>" }`. */
export function isOptionReference(v: unknown): boolean {
  return (typeof v === 'string' && v.startsWith('$')) || (isRecord(v) && Object.keys(v).length === 1 && typeof v.text === 'string');
}

/** The longest text input a run takes, in characters. */
export const MAX_TEXT_INPUT = 2000;
/** A character a text input may not hold: a control character other than a line feed. */
const TEXT_CONTROL_RE = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/;

/** Why a text input's value is refused (too long, a control character), or null. */
export function textInputProblem(v: string): string | null {
  if (v.length > MAX_TEXT_INPUT) return `it is ${v.length} characters, more than the ${MAX_TEXT_INPUT} a text input may have`;
  if (TEXT_CONTROL_RE.test(v)) return 'it holds a control character (only line feeds may break it)';
  return null;
}

/** Whether a value is an item of a list of `of`: a size, or a word (WORD_RE, at most MAX_WORD characters). */
export const listItemFits = (of: string | undefined, v: unknown): v is string => typeof v === 'string' && (of === 'size' ? SIZE_RE.test(v) : of === 'word' && WORD_RE.test(v) && v.length <= MAX_WORD);

/**
 * Whether a value is one of an input type: an option type's literal (a text within MAX_TEXT_INPUT, no control character
 * but a line feed), (file) a kept file, or (list, of `of`) 1 to maxItems items, none twice.
 */
export function inputValueFits(type: string, values: readonly string[] | null, v: unknown, of?: string): boolean {
  switch (type) {
    case 'list': return Array.isArray(v) && v.length >= 1 && v.length <= maxItems(of) && v.every((x) => listItemFits(of, x)) && new Set(v).size === v.length;
    case 'text': return typeof v === 'string' && textInputProblem(v) === null;
    case 'url': case 'path': return typeof v === 'string';
    case 'number': return typeof v === 'number' && Number.isFinite(v);
    case 'boolean': return typeof v === 'boolean';
    case 'choice': return typeof v === 'string' && (values ?? []).includes(v);
    case 'size': return typeof v === 'string' && SIZE_RE.test(v);
    case 'json': return isRecord(v) || Array.isArray(v);
    case 'file': return keptFileOf(v, false) !== null;
    default: return false;
  }
}

/** Each run's results that are one item of a result of its recipe as written, by the files it pinned (read once each). */
const groupResults = new WeakMap<object, Map<string, string>>();
/**
 * The result of the recipe as written that a run's result is one item of (`part` for `part-crate`): the parts of one
 * piece of work, which wait for one answer together; null for a result of its own.
 */
export function groupResultOf(h: Pick<RecipeRunHeader, 'recipe' | 'inputs'>, result: string): string | null {
  let known = groupResults.get(h.recipe.files);
  if (!known) {
    known = new Map();
    const text = own(h.recipe.files, 'written/recipe.json');
    let v: unknown = null;
    try {
      if (text !== undefined) v = JSON.parse(text);
    } catch {
      // a pinned recipe that does not read groups nothing: the run's own problems say so
    }
    const steps = isRecord(v) && Array.isArray(v.steps) ? v.steps : [];
    for (const r of isRecord(v) && Array.isArray(v.results) ? v.results : []) {
      if (!isRecord(r) || typeof r.name !== 'string' || typeof r.from !== 'string') continue;
      const from = /^\$step\.([a-z0-9-]+)/.exec(r.from)?.[1];
      const step = steps.find((s) => isRecord(s) && s.id === from);
      const items = isRecord(step) && typeof step.each === 'string' ? own(h.inputs, step.each.slice('$input.'.length)) : undefined;
      for (const item of Array.isArray(items) ? items : []) known.set(`${r.name}-${String(item)}`, r.name);
    }
    groupResults.set(h.recipe.files, known);
  }
  return known.get(result) ?? null;
}

/** A kept file as read, or null; `brought` allows a take origin. */
export function keptFileOf(v: unknown, brought: boolean): BroughtFile | null {
  if (!isRecord(v) || typeof v.hash !== 'string' || !HASH_RE.test(v.hash) || !isInt(v.bytes) || v.bytes < 0 || typeof v.kept !== 'string' || !KEPT_RE.test(v.kept)) return null;
  const allowed = ['path', 'outside', 'file', 'hash', 'bytes', 'kept', ...(brought ? ['from'] : [])];
  if (Object.keys(v).some((k) => !allowed.includes(k))) return null;
  const where = typeof v.path === 'string' && v.path && v.outside === undefined && v.file === undefined ? { path: v.path }
    : v.path === null && v.outside === true && typeof v.file === 'string' && v.file ? { path: null, outside: true as const, file: v.file } : null;
  if (!where) return null;
  let from: TakeOrigin | undefined;
  if (v.from !== undefined) {
    const f = v.from;
    if (!isRecord(f) || Object.keys(f).some((k) => !['run', 'step', 'attempt', 'output', 'index'].includes(k)) || typeof f.run !== 'string' || !RUN_ID_RE.test(f.run)
      || typeof f.step !== 'string' || !STEP_ID_RE.test(f.step) || !isInt(f.attempt) || f.attempt < 1 || typeof f.output !== 'string' || !PLAIN_NAME_RE.test(f.output)
      || (f.index !== undefined && !(isInt(f.index) && f.index >= 1))) return null;
    from = { run: f.run, step: f.step, attempt: f.attempt, output: f.output, ...(isInt(f.index) ? { index: f.index } : {}) };
  }
  return { ...where, hash: v.hash, bytes: v.bytes, kept: v.kept, ...(from ? { from } : {}) };
}

const nullOrText = (v: unknown): v is string | null => v === null || (typeof v === 'string' && v.length > 0);

/**
 * A recipe run's header fields as read from header.json (already checked: schema, id, kind, createdAt, by), or the
 * names of the fields that are missing or of the wrong type.
 */
export function recipeHeaderOf(v: Record<string, unknown>, base: { id: string; createdAt: string; by: string }): { header: RecipeRunHeader } | { wrong: string[] } {
  const wrong: string[] = [];
  for (const k of Object.keys(v)) if (!RECIPE_HEADER_KEYS.includes(k)) wrong.push(`${k.slice(0, 40)} (not a field of a recipe run's header)`);
  // `chosen` may be missing: a run made before the why was recorded (every run made since writes it); `skip` and
  // `skipBy` are written only by a run that skips a step, `takes` only by one that asks a step for fewer takes
  for (const k of RECIPE_HEADER_KEYS) if (!(k in v) && k !== 'chosen' && k !== 'skip' && k !== 'skipBy' && k !== 'takes') wrong.push(k);
  if (wrong.length) return { wrong };
  if (v.step !== null) wrong.push('step');
  // the recipe: its files, its hash over them, and a recipe.json that parses with the id and revision named
  const r = v.recipe;
  let pin: PinnedRecipe | null = null;
  if (isRecord(r) && typeof r.id === 'string' && RECIPE_ID_RE.test(r.id) && isInt(r.revision) && r.revision >= 1
    && typeof r.hash === 'string' && isRecord(r.files) && Object.keys(r).length === 5) {
    const files = r.files;
    const names = Object.keys(files);
    const source = PINNED_SOURCES.find((s) => s === r.source);
    if (source !== undefined && names.includes('recipe.json') && names.every((n) => pinnedName(n) && typeof files[n] === 'string')) {
      const kept = dict(names.map((n) => [n, String(files[n])] as const));
      if (recipeHash(kept) === r.hash) pin = { id: r.id, revision: r.revision, source, hash: r.hash, files: kept };
    }
  }
  const recipe = pin ? pinnedRecipe(pin) : null;
  if (!pin || !recipe || recipe.id !== pin.id || recipe.revision !== pin.revision) wrong.push('recipe');
  if (!pin || !recipe) return { wrong };
  // the contracts: every type the recipe names, each under its own id
  const contracts = dict<StepType>([]);
  if (!isRecord(v.contracts)) wrong.push('contracts');
  else {
    for (const [k, c] of Object.entries(v.contracts)) {
      const contract = contractOf(c);
      // a service step's contract carries its pin: the card, its approval hash and the operation whole
      if (!contract || contract.id !== k || (contract.kind === 'service' && !isServiceContract(contract))) wrong.push(`contracts.${k.slice(0, 40)}`);
      else contracts[k] = contract;
    }
    for (const t of typesUsed(recipe)) if (!own(contracts, t)) wrong.push(`contracts.${t}`);
  }
  // the variant of each step that has some, and only those
  const variants = dict<string>([]);
  if (!isRecord(v.variants)) wrong.push('variants');
  else {
    for (const [k, id] of Object.entries(v.variants)) {
      const s = recipe.steps.find((x) => x.id === k);
      if (!s || !s.variants || typeof id !== 'string' || !s.variants.some((x) => x.id === id)) wrong.push(`variants.${k.slice(0, 40)}`);
      else variants[k] = id;
    }
    for (const s of recipe.steps) if (s.variants && !own(variants, s.id)) wrong.push(`variants.${s.id}`);
  }
  // why each of those steps runs its variant, and only those; null in a run made before the why was recorded
  let chosen: Record<string, VariantWhy> | null = null;
  if ('chosen' in v) {
    const whys = dict<VariantWhy>([]);
    chosen = whys;
    if (!isRecord(v.chosen)) wrong.push('chosen');
    else {
      for (const [k, why] of Object.entries(v.chosen)) {
        if (!recipe.steps.find((x) => x.id === k)?.variants || !isVariantWhy(why)) wrong.push(`chosen.${k.slice(0, 40)}`);
        else whys[k] = why;
      }
      for (const s of recipe.steps) if (s.variants && !own(whys, s.id)) wrong.push(`chosen.${s.id}`);
    }
  }
  // the inputs, each of its declared type
  const inputs = dict<unknown>([]);
  if (!isRecord(v.inputs)) wrong.push('inputs');
  else {
    for (const [k, x] of Object.entries(v.inputs)) {
      const input = recipe.inputs.find((i) => i.name === k);
      if (!input || !inputValueFits(input.type, input.values, x, input.of)) wrong.push(`inputs.${k.slice(0, 40)}`);
      else inputs[k] = input.type === 'file' ? keptFileOf(x, false) : x;
    }
  }
  // the options in force, per step: only options the step's type declares; agent work and a choose have none
  const options = dict<Record<string, unknown>>([]);
  if (!isRecord(v.options)) wrong.push('options');
  else {
    for (const [k, o] of Object.entries(v.options)) {
      const s = recipe.steps.find((x) => x.id === k);
      const b = s ? bodyOf(s, variants) : null;
      const contract = b && b.body.type !== null && (b.body.kind === 'tool' || b.body.kind === 'check' || b.body.kind === 'service') ? own(contracts, b.body.type) : undefined;
      if (!isRecord(o) || !contract || Object.keys(o).some((name) => !contract.options.some((x) => x.name === name))) wrong.push(`options.${k.slice(0, 40)}`);
      else options[k] = dict(Object.entries(o));
    }
  }
  const stepId = (x: unknown) => x === null || (typeof x === 'string' && recipe.steps.some((s) => s.id === x));
  if (!nullOrText(v.preset) || (typeof v.preset === 'string' && !own(pin.files, `presets/${v.preset}.json`))) wrong.push('preset');
  if (Object.keys(pin.files).filter((n) => PRESET_FILE_RE.test(n)).length > (typeof v.preset === 'string' ? 1 : 0)) wrong.push('recipe (a preset file beside the preset used)');
  // the files as written: recipe.json among them when there are any, and no preset but the one used
  const writtenNames = Object.keys(pin.files).filter((n) => n.startsWith('written/'));
  if (writtenNames.length && (!writtenNames.includes('written/recipe.json') || writtenNames.some((n) => n.startsWith('written/presets/') && n !== `written/presets/${String(v.preset)}.json`))) wrong.push('recipe (the files as written)');
  if (v.aspect !== null && !(typeof v.aspect === 'string' && LABEL_RE.test(v.aspect))) wrong.push('aspect');
  if (v.batch !== null && !(typeof v.batch === 'string' && LABEL_RE.test(v.batch))) wrong.push('batch');
  if (v.subject !== null && !(typeof v.subject === 'string' && SUBJECT_RE.test(v.subject))) wrong.push('subject');
  if (v.purpose !== null && v.purpose !== 'trial' && v.purpose !== 'production') wrong.push('purpose');
  if (!stepId(v.entry)) wrong.push('entry');
  if (!stepId(v.stopAt)) wrong.push('stopAt');
  // the steps the run was asked to skip: steps of the recipe, each once, in its order, never empty when written; who
  // asked comes with them (the person or the agent, with words or none), never alone
  const order = (id: string) => recipe.steps.findIndex((s) => s.id === id);
  const skip = v.skip === undefined ? null : Array.isArray(v.skip) && v.skip.length > 0 && v.skip.every((x, i, all) => typeof x === 'string' && order(x) >= 0 && (i === 0 || order(x) > order(String(all[i - 1])))) ? v.skip.map(String) : undefined;
  if (skip === undefined) wrong.push('skip');
  const sb = v.skipBy;
  const skipBy: SkipBy | null | undefined = sb === undefined ? null
    : isRecord(sb) && Object.keys(sb).length === 2 && (sb.by === 'person' || sb.by === 'agent') && (sb.why === null || (typeof sb.why === 'string' && sb.why.length > 0)) ? { by: sb.by, why: typeof sb.why === 'string' ? sb.why : null } : undefined;
  if (skipBy === undefined || (skipBy !== null && skip === null)) wrong.push('skipBy');
  // the takes asked per step: a take-making step's, fewer than the recipe's own, never empty when written
  let takes: Record<string, number> | null = null;
  if (v.takes !== undefined) {
    const t = v.takes;
    if (!isRecord(t) || !Object.keys(t).length) wrong.push('takes');
    else {
      takes = dict<number>([]);
      for (const [k, n] of Object.entries(t)) {
        const s = recipe.steps.find((x) => x.id === k);
        const b = s ? bodyOf(s, variants) : null;
        if (!b || b.body.takes === null || !isInt(n) || n < 1 || n >= b.body.takes) wrong.push(`takes.${k.slice(0, 40)}`);
        else takes[k] = n;
      }
    }
  }
  const brought = dict<BroughtFile>([]);
  if (!isRecord(v.brought)) wrong.push('brought');
  else {
    for (const [k, f] of Object.entries(v.brought)) {
      const kept = keptFileOf(f, true);
      if (!kept || !PLAIN_NAME_RE.test(k) || typeof v.entry !== 'string') wrong.push(`brought.${k.slice(0, 40)}`);
      else brought[k] = kept;
    }
  }
  const out = dict<string>([]);
  if (!isRecord(v.out)) wrong.push('out');
  else {
    for (const [k, p] of Object.entries(v.out)) {
      if (!recipe.results.some((x) => x.name === k) || !isProjectPath(p)) wrong.push(`out.${k.slice(0, 40)}`);
      else out[k] = p;
    }
  }
  let parent: ParentRef | null = null;
  if (v.parent !== null) {
    const p = v.parent;
    if (isRecord(p) && typeof p.run === 'string' && RUN_ID_RE.test(p.run) && typeof p.step === 'string' && recipe.steps.some((s) => s.id === p.step) && Object.keys(p).length === 2) parent = { run: p.run, step: p.step };
    else wrong.push('parent');
  }
  const preset = typeof v.preset === 'string' ? v.preset : null;
  const purpose = v.purpose === 'trial' || v.purpose === 'production' ? v.purpose : null;
  const text = (x: unknown) => (typeof x === 'string' ? x : null);
  if (wrong.length) return { wrong };
  return {
    header: {
      schema: v.schema === 1 ? 1 : RUN_SCHEMA, id: base.id, kind: 'recipe', createdAt: base.createdAt, by: base.by, step: null,
      recipe: pin, contracts, inputs, preset, options, variants, chosen,
      aspect: text(v.aspect), batch: text(v.batch), subject: text(v.subject), purpose, entry: text(v.entry), brought, stopAt: text(v.stopAt), ...(skip ? { skip } : {}), ...(skipBy ? { skipBy } : {}), ...(takes ? { takes } : {}), out, parent,
    },
  };
}
