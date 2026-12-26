// A recipe is a folder: `recipe.json` (its inputs, its steps in order, its results), `prompts/` (text files its steps
// use) and `presets/` (one JSON file per named bag of option values). Shipped recipes live in the plugin's `recipes/<id>/`
// (none yet is no error); a game's own, committed, in `pixelriver/recipes/<id>/`; the person's own, across their games,
// in `recipes/<id>/` of their PixelRiver home (personalRecipesDir; a caller that passes no folder reads none). Of one id
// the game's is used, else the person's, else the shipped one, and the one used says what it hides. A game folder that
// holds only `presets/` adds its presets to the shipped recipe (a game preset shadows a shipped one of the same name),
// never to the person's; a folder in the home with no recipe.json is not read, and is named as a problem with its fix.
// Ids match RECIPE_ID_RE, at most MAX_RECIPE_ID characters (a step's, MAX_STEP_ID), and are not a reserved name
// (reservedName: a Windows device name, or a name JavaScript objects already have).
//
// This module has the types of a recipe as the checker hands them on (./check.mts parses `recipe.json`, which is
// untrusted JSON a person or an agent wrote, into them) and the loader. Names are matched exactly as the folder lists
// them, on every platform: a folder `Sprite` is not the recipe `sprite`, and `Prompts/` is not `prompts/`. The loader
// never reads through a symbolic link or junction and never throws for a file: each one it cannot read, that is too
// large, nested too deep or is not JSON is a problem with its path, and the rest is read. It keeps each file's text as
// read (`files`), since a run pins and hashes the files that were checked.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { errorCode, isRecord } from '../guards.mts';
import { recordWritable } from '../machine-record.mts';
import { linkOnTheWay, PLUGIN_ROOT, toPosix } from '../paths.mts';
import { pixelriverHome } from '../services/home.mts';
import type { FactValue, InputFact, OptionType, PortKind } from './step-types.mts';

/** The shipped recipes' folder. */
export const SHIPPED_RECIPES_DIR = path.join(PLUGIN_ROOT, 'recipes');
/** A game's own recipes, from its root. */
export const GAME_RECIPES_DIR = path.join('pixelriver', 'recipes');
/** The person's own recipes, from their PixelRiver home. */
export const PERSONAL_RECIPES_DIR = 'recipes';
/**
 * The shipped recipe for an asset no other recipe fits: one agent step that makes the file with any tool and says how
 * (`recipe submit --how`). `recipe capture` drafts a game's own recipe from a run of it.
 */
export const CUSTOM_RECIPE = 'custom';
/**
 * The input that names the tool of a recipe's agent work, where a recipe declares it (the custom recipe, one captured
 * from a custom run): the record of what that work made reads its licence from it (shipping.mts agentMaker).
 */
export const TOOL_INPUT = 'tool';

/**
 * The person's recipes folder (`recipes/` in their PixelRiver home), or null in a test run that names no
 * PIXELRIVER_HOME: the machine record's rule (recordWritable, asked with the environment alone, never with a home, which
 * it would always allow), so no test ever reads the real ~/.pixelriver. Every finder that reads the person's recipes
 * gets its folder from here.
 */
export function personalRecipesDir(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  return recordWritable({ env: { ...env } }) ? path.join(pixelriverHome({ ...env }), PERSONAL_RECIPES_DIR) : null;
}

/** The person's recipes folder as output names it: `~/.pixelriver/recipes` for the default home, else its path. */
export function personalShown(dir: string): string {
  return path.resolve(dir) === path.join(os.homedir(), '.pixelriver', PERSONAL_RECIPES_DIR) ? `~/.pixelriver/${PERSONAL_RECIPES_DIR}` : toPosix(path.resolve(dir));
}
/** A recipe id and a step id (and not a reserved name: isRecipeId). */
export const RECIPE_ID_RE = /^[a-z][a-z0-9-]*$/;
export const MAX_RECIPE_ID = 40;
export const MAX_STEP_ID = 32;
/** The largest recipe file read: recipe.json, a prompt, a preset. */
export const MAX_RECIPE_FILE_BYTES = 256 * 1024;
/** The deepest nesting of arrays and objects read in a recipe file. */
export const MAX_RECIPE_DEPTH = 32;
/** Names JavaScript objects already have: never an id, a name or a key a recipe supplies. */
export const RESERVED_KEYS: readonly string[] = Object.freeze(['__proto__', 'prototype', 'constructor', 'toString', 'valueOf', 'hasOwnProperty']);
/** Windows device names, reserved with any extension: no file or folder can be called that on Windows. */
const DEVICE_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** Why a name a recipe supplies is reserved, or null. */
export function reservedName(name: string): string | null {
  if (RESERVED_KEYS.includes(name)) return `${name} is a name JavaScript objects already have`;
  if (DEVICE_RE.test(name)) return `${name} is a Windows device name, which no file or folder can have`;
  return null;
}

/** Whether a word is a recipe id (or, with `max`, a step id): the pattern, the length, not reserved. */
export function isRecipeId(word: string, max: number = MAX_RECIPE_ID): boolean {
  return RECIPE_ID_RE.test(word) && word.length <= max && reservedName(word) === null;
}

/** A `{{name}}` in a prompt file: the name is the first group. */
export const PLACEHOLDER_RE = /\{\{\s*([^{}]*?)\s*\}\}/g;
/**
 * A prompt's text filled in, the one way a run and the checks before it fill it: a line whose placeholder names a value
 * `absent` says was not given is left out whole, and every other `{{name}}` becomes `value(name)`.
 */
export function fillPromptText(text: string, absent: (name: string) => boolean, value: (name: string) => string): string {
  const kept = text.split('\n').filter((l) => ![...l.matchAll(PLACEHOLDER_RE)].some((m) => absent(m[1]))).join('\n');
  return kept.replace(PLACEHOLDER_RE, (_m: string, name: string) => value(name));
}

/** The names a prompt's text fills in, each once, in order. */
export function placeholders(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER_RE)].map((m) => m[1]))];
}

/** A reference as parsed: a recipe input, or a step's output (or a choose's pick, `output` null). */
export type Ref = { kind: 'input'; name: string } | { kind: 'step'; step: string; output: string | null };
const INPUT_REF_RE = /^\$input\.([a-z][A-Za-z0-9-]*)$/;
const STEP_REF_RE = /^\$step\.([a-z][a-z0-9-]*)(?:\.([a-z][A-Za-z0-9-]*))?$/;
/** `$input.<name>`, `$step.<id>.<output>` or `$step.<choose id>`, or null when the text is none of them. */
export function parseRef(ref: string): Ref | null {
  const im = INPUT_REF_RE.exec(ref);
  if (im) return { kind: 'input', name: im[1] };
  const sm = STEP_REF_RE.exec(ref);
  return sm ? { kind: 'step', step: sm[1], output: sm[2] ?? null } : null;
}
/** The item of a group's list, as a step of the group writes it in its `with` (and a prompt as `{{item}}`). */
export const ITEM_REF = '$item';
/** A word a list of words holds: lower-case letters and digits joined by single hyphens, at most MAX_WORD characters. */
export const WORD_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const MAX_WORD = 24;
/** The most items a list input holds: sizes are made one by one, words may name the parts of one piece of work. */
export const maxItems = (of: string | undefined): number => (of === 'word' ? 40 : 12);
/**
 * A prompt file a step names: `prompts/<file>` in the recipe's folder; in a recipe a run pins after expanding it, also
 * `prompts/use/<use step>/<file>` (a used recipe's prompt) and `prompts/each/<step>/<file>` (a group's prompt with its
 * item written in).
 */
export const PROMPT_NAME_RE = /^prompts\/(?:(?:use|each)\/[a-z][a-z0-9-]{0,31}\/)?[^/\\]+$/;

/** Where a recipe was read: shipped with PixelRiver, the game's own, the person's own (in their home), or a folder named by its path. */
export type RecipeSource = 'shipped' | 'game' | 'personal' | 'folder';
/** What a recipe in use hides: the person's and the shipped recipe of its id it takes the place of, in that order. */
export type HiddenSource = 'personal' | 'shipped';

/** Where a problem is: the file (as shown), the preset, the step and its variant, the field. */
export type ProblemWhere = { file?: string; preset?: string; step?: string; variant?: string; field?: string };
/** One problem with a recipe: a code, where it is, what is wrong and how to fix it. */
export type RecipeProblem = { code: string; where: ProblemWhere; message: string; fix: string };

/** An input's type: an option type, `file` (with a fact kind), or `list` (of sizes or words: what a group runs for each of). */
export type RecipeInputType = OptionType | 'file' | 'list';
/** What a list input holds: sizes (`32x32`) or words (lower-case letters and digits joined by single hyphens). */
export type ListOf = 'size' | 'word';
/**
 * A recipe input. A list has `of` (and, for sizes, may name in `multipleOf` a size input every item is a whole multiple
 * of, on both axes); every other input has neither. A number may declare its range (`min`, `max`, both inclusive), read
 * as a step option's range is (check.mts numberMisfit).
 */
export type RecipeInput = {
  name: string; type: RecipeInputType; summary: string; optional: boolean; kind: PortKind | null;
  /** A choice's values; a list of words may declare them too (a word outside them is refused before a run starts). */
  values: string[] | null;
  of?: ListOf; multipleOf?: string | null; min?: number; max?: number;
  /** An optional text input's value where a run gives none (inputValue). */
  default?: string;
} & InputDisplay;

/** The value a run's input has: as given, else the input's declared default; undefined when neither. */
export function inputValue(recipe: Pick<Recipe, 'inputs'> | null, inputs: Readonly<Record<string, unknown>>, name: string): unknown {
  const given = Object.hasOwn(inputs, name) ? inputs[name] : undefined;
  return given !== undefined ? given : recipe?.inputs.find((i) => i.name === name)?.default;
}
/** Where the request sheet shows an input: on show (`main`) or behind More (`more`). */
export type InputTier = 'main' | 'more';
/** The group the request sheet shows an input in. */
export type InputGroup = 'subject' | 'size' | 'look';
/** A quick value of a number or a size input (a size's as WxH), with a word said beside it (null: the value alone). */
export type InputPick = { value: string; word: string | null };
/**
 * How the request sheet shows an input, each optional as declared: its label (one to three words), tier, group, unit,
 * hover hint, placeholder example and quick picks. They change nothing a run does: the proof hash leaves them out
 * (approval.mts wordless), and inputFace gives each its default.
 */
export type InputDisplay = { label?: string; tier?: InputTier; group?: InputGroup; unit?: string; hint?: string; example?: string; picks?: InputPick[] };
/** Every display field of an input, as declared or by its default (inputFace). */
export type InputFace = Required<InputDisplay>;

/** The longest hover hint of an input, in characters. */
export const INPUT_HINT_MAX = 60;
/**
 * An input as the request sheet shows it, each display field as declared, else by its default: the label is its name
 * in words; a required input is on show and an optional one behind More; a size, a number or a list of sizes is in the
 * Size group, an optional text or file in Look, the rest in Subject; a size's unit is px; the hint is its summary up to
 * its first colon, semicolon or bracket, at most eight whole words and INPUT_HINT_MAX characters; a size's example is
 * its pattern; no picks.
 */
export function inputFace(i: RecipeInput): InputFace {
  const sized = i.type === 'size' || i.type === 'number' || (i.type === 'list' && i.of === 'size');
  let hint = '';
  for (const w of i.summary.split(/[:;(,]/)[0].trim().split(/\s+/).slice(0, 8)) {
    if (`${hint} ${w}`.trim().length > INPUT_HINT_MAX) break;
    hint = `${hint} ${w}`.trim();
  }
  hint = hint.replace(/[,.\s]+$/, '').replace(/^./, (c) => c.toUpperCase());
  return {
    label: i.label ?? i.name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/-+/g, ' ').replace(/^./, (c) => c.toUpperCase()),
    tier: i.tier ?? (i.optional ? 'more' : 'main'),
    group: i.group ?? (sized ? 'size' : i.optional && (i.type === 'text' || i.type === 'file') ? 'look' : 'subject'),
    unit: i.unit ?? (i.type === 'size' || (i.type === 'list' && i.of === 'size') ? 'px' : ''),
    hint: i.hint ?? hint,
    example: i.example ?? (i.type === 'size' ? 'WxH' : ''),
    picks: i.picks ?? [],
  };
}
/**
 * What a step does: run a step type (`tool`), measure (`check`), hand work to the agent (`agent`), pick a take
 * (`choose`), or run an operation of a provider card (`service`: its body's `type` holds the operation's reference,
 * `<capability id>:<operation name>`, which recipe.json writes as `operation`).
 */
export type BodyKind = 'tool' | 'check' | 'agent' | 'choose' | 'service';
/**
 * A step that is another recipe (`"kind": "use"`): the recipe's id and what each of its inputs is bound to (a value
 * input: `"$input.<outer input>"` or a literal; a file input: a reference or a list of them), as written.
 */
export type UseSpec = { recipe: string; inputs: Record<string, unknown> };
/** An agent step's declared output: what it hands in, and the facts each file promises. */
export type AgentOutput = { name: string; kind: PortKind; list: boolean; optional: boolean; promises: Record<string, FactValue | InputFact> };
/** Redo a step while a check fails (`until`) or when it failed with one of the codes `on`, with `set` changed. */
export type Retry = { max: number; until: string | null; on: string[] | null; set: Record<string, unknown> | null };
/**
 * When a step runs: an input given or not, an input of a value, a check's outcome, or (`runs`, `as`) another step
 * running one of the listed variants (a stage only some variants need: decided when the run starts, by its variants).
 */
export type When = { input: string; given: boolean } | { input: string; is: unknown } | { step: string; outcome: 'pass' | 'fail' } | { runs: string; as: string[] };
/**
 * What a step or one of its variants runs. `needs` binds each input to its references (`$input.<name>`,
 * `$step.<id>.<output>`, `$step.<choose id>`): a list input takes every one that resolves, any other input the
 * first; `with` gives option values (a literal, `$input.<name>`, or `{ "text": "prompts/<file>" }`); `rail` names the
 * options a preset and a fork may change (with `labels`, the short words a person reads for an option, where the recipe
 * gives them). A choose's `from` is `<step>.<output>`, or `<step>` when that step makes one
 * output (check.mts chooseSource). `needs` and `with` have no prototype.
 */
export type StepBody = {
  kind: BodyKind;
  type: string | null;
  instructions: string | null;
  outputs: AgentOutput[] | null;
  from: string | null;
  needs: Record<string, string[]>;
  with: Record<string, unknown>;
  rail: { basic: string[]; advanced: string[]; labels?: Record<string, string> };
  takes: number | null;
  retry: Retry | null;
  /** Agent work: the host tool it needs, a capability id (`blender.mcp`): ready only when the host has it registered. */
  tool?: string;
  /** A variant the recipe marks as not proven by a live run yet (`"candidate": true`; only a variant takes it). */
  candidate?: true;
};
export type Variant = StepBody & { id: string };
/**
 * A step: its own body, or variants (alternatives) in its place; `body` and `variants` are null when they did not parse.
 * As written, a step may also run for each item of a list input (`each`: the list's name) or be another recipe (`use`:
 * its body and variants are then null). A recipe a run pins has neither: expand.mts writes them out into plain steps.
 * `skip`: how a run the owner skips the step in passes through it (`recipe run --skip`): each output it makes, bound to
 * a reference to an earlier output or recipe input of the same kind that the steps reading it read instead (a step that
 * only improves what it is given: an optimiser, a texture shrink, an enlarge). No prototype.
 */
export type RecipeStep = { id: string; stage: string; title: string; when: When | null; body: StepBody | null; variants: Variant[] | null; each?: string; use?: UseSpec; skip?: Record<string, string> };
/**
 * A result: `refs` its references, the first that resolves used; `from` the first of them. `parts`: files shipped beside
 * it and judged with it (then `from` is one reference), each written short, another output of the same step
 * (`$step.<id>.<output>`, `suffix` null: it ships with its own extension), or long, `{ from, suffix }`: an output of any
 * step, shipped at the result's path with the result's extension replaced by `suffix` (`.anim.json`).
 */
export type RecipeResult = { name: string; from: string; refs: string[]; parts?: ResultPart[] };
export type ResultPart = { from: string; suffix: string | null };
/** A part of a result as a run reads it: its name, the step and output it is, and its suffix (null: the short form). */
export type PartOf = { name: string; from: string; step: string; output: string; suffix: string | null };

/**
 * A result's parts, each with its name: its output's, but for a long part whose output's name the result already uses
 * (its own output, a short part, a long part before it), which is `<step>.<output>`. A part that names no step's output
 * is left out (the checker refuses it).
 */
export function partsOf(r: Pick<RecipeResult, 'from' | 'parts'>): PartOf[] {
  const main = parseRef(r.from);
  const read = (r.parts ?? []).flatMap((p) => {
    const x = parseRef(p.from);
    return x?.kind === 'step' && x.output !== null ? [{ from: p.from, suffix: p.suffix, step: x.step, output: x.output }] : [];
  });
  const taken = new Set([...(main?.kind === 'step' && main.output !== null ? [main.output] : []), ...read.filter((p) => p.suffix === null).map((p) => p.output)]);
  return read.map((p) => {
    const name = p.suffix === null || !taken.has(p.output) ? p.output : `${p.step}.${p.output}`;
    taken.add(name);
    return { name, ...p };
  });
}

/** The steps a result's files come from: its references' and its parts' (a part from another step is judged and shipped with it). */
export function resultRefs(r: Pick<RecipeResult, 'refs' | 'parts'>): string[] {
  return [...r.refs, ...(r.parts ?? []).map((p) => p.from).filter((ref) => !r.refs.includes(ref))];
}
export type Recipe = {
  schema: 1;
  id: string;
  revision: number;
  title: string;
  makes: { kind: PortKind; what: string };
  summary: string;
  from: string | null;
  inputs: RecipeInput[];
  steps: RecipeStep[];
  results: RecipeResult[];
  /** The names its stages are shown by, by stage word (no prototype); a stage without one is shown by its word. */
  stageTitles?: Record<string, string>;
  /** A recipe `recipe capture` drafted: the asset it was captured from (a project path) and the receipts walked. */
  captured?: RecipeCaptured;
};
export type RecipeCaptured = { asset: string; receipts: string[] };
/**
 * A preset: the variant it picks per step and the option values it sets (`<step>.<option>`); both have no prototype.
 * `title`: its short name where a page or a list names it (one to three words that say how it makes the asset, such
 * as Painted or Meshy), null when the preset gives none.
 */
export type Preset = { name: string; title: string | null; summary: string; variants: Record<string, string>; set: Record<string, unknown>; source: RecipeSource; file: string };

/** A preset file as read. */
export type PresetFile = { name: string; json: unknown; source: RecipeSource; file: string };
/**
 * A recipe's folder as read: recipe.json parsed (undefined when it is missing or did not read), its prompts and presets,
 * each file's text as read (`files`, by path in the folder: `recipe.json`, `prompts/<name>`, `presets/<name>.json`; a
 * game preset in place of a shipped one), the problems of reading it, and (`overlayProblems`) those of the game's
 * presets-only folder for a shipped recipe, which are that folder's and do not make the recipe fail. The loader always
 * sets both; they are optional only so a folder built elsewhere (a pinned run) need not. `shadows`: it takes the place of
 * another recipe of its id, `hides` which (the loader sets it); `notRead`: the problems of the other folders of its id
 * that were not read at all (one in the person's home with no recipe.json, a game presets-only folder over the person's
 * recipe): named, never part of the recipe.
 */
export type RecipeFolder = {
  id: string;
  source: RecipeSource;
  dir: string;
  shown: string;
  hasRecipe: boolean;
  json: unknown;
  prompts: Map<string, string>;
  presets: Map<string, PresetFile>;
  shadows: boolean;
  hides?: HiddenSource[];
  problems: RecipeProblem[];
  files?: Record<string, string>;
  overlayProblems?: RecipeProblem[];
  notRead?: RecipeProblem[];
};

type Entry = 'file' | 'dir' | 'link' | 'missing' | 'other';

/** What is at a path, without following a link. */
function entryOf(abs: string): Entry {
  try {
    const st = lstatSync(abs);
    if (st.isSymbolicLink()) return 'link';
    return st.isFile() ? 'file' : st.isDirectory() ? 'dir' : 'other';
  } catch (err) {
    return errorCode(err) === 'ENOENT' || errorCode(err) === 'ENOTDIR' ? 'missing' : 'other';
  }
}

const linkProblem = (shown: string): RecipeProblem => ({
  code: 'link',
  where: { file: shown },
  message: `${shown} is a symbolic link or junction, and a recipe is never read through one`,
  fix: 'put the real file or folder there in place of the link',
});

/** The deepest nesting of arrays and objects in a parsed value, counted without recursion; stops past `max`. */
export function depthOf(value: unknown, max: number = MAX_RECIPE_DEPTH): number {
  let deepest = 0;
  const todo: Array<[unknown, number]> = [[value, 0]];
  while (todo.length) {
    const next = todo.pop();
    if (!next) break;
    const [v, d] = next;
    if (typeof v !== 'object' || v === null) continue;
    deepest = Math.max(deepest, d + 1);
    if (deepest > max) return deepest;
    for (const child of Array.isArray(v) ? v : isRecord(v) ? Object.values(v) : []) todo.push([child, d + 1]);
  }
  return deepest;
}

/** A file's text, or null with its problem pushed: a link, not a file, unreadable or too large. */
function readText(abs: string, shown: string, problems: RecipeProblem[]): string | null {
  const entry = entryOf(abs);
  if (entry === 'link') {
    problems.push(linkProblem(shown));
    return null;
  }
  if (entry !== 'file') {
    problems.push({ code: 'file-unreadable', where: { file: shown }, message: `${shown} is not a file`, fix: 'make it a plain text file' });
    return null;
  }
  try {
    const size = lstatSync(abs).size;
    if (size > MAX_RECIPE_FILE_BYTES) {
      problems.push({ code: 'file-too-large', where: { file: shown }, message: `${shown} is ${size} bytes, more than the ${MAX_RECIPE_FILE_BYTES} a recipe file may have`, fix: 'make it shorter' });
      return null;
    }
    return readFileSync(abs, 'utf8').replace(/^\uFEFF/, '');
  } catch (err) {
    problems.push({ code: 'file-unreadable', where: { file: shown }, message: `${shown} could not be read (${String(errorCode(err) ?? err)})`, fix: 'check the file can be read' });
    return null;
  }
}

/** A file's text and JSON, or null with its problem pushed. */
function readJson(abs: string, shown: string, problems: RecipeProblem[]): { text: string; json: unknown } | null {
  const text = readText(abs, shown, problems);
  if (text === null) return null;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    problems.push({ code: 'json-invalid', where: { file: shown }, message: `${shown} is not JSON (${err instanceof Error ? err.message : String(err)})`, fix: 'fix the JSON: every key in double quotes, no trailing comma, no comment' });
    return null;
  }
  if (depthOf(json) > MAX_RECIPE_DEPTH) {
    problems.push({ code: 'too-deep', where: { file: shown }, message: `${shown} nests objects and lists more than ${MAX_RECIPE_DEPTH} deep`, fix: 'flatten it: a recipe needs a few levels' });
    return null;
  }
  return { text, json };
}

/** The entries of a folder, links and all, sorted; none when it cannot be listed (pushed as a problem). */
function listFolder(abs: string, shown: string, problems: RecipeProblem[]): string[] {
  try {
    return readdirSync(abs).sort();
  } catch (err) {
    problems.push({ code: 'file-unreadable', where: { file: shown }, message: `${shown} could not be listed (${String(errorCode(err) ?? err)})`, fix: 'check the folder can be read' });
    return [];
  }
}

/** Whether a folder lists an entry of exactly this name (a case-insensitive file system answers for other cases too). */
function hasExactly(dir: string, name: string): boolean {
  try {
    return readdirSync(dir).includes(name);
  } catch {
    return false;
  }
}

const PRESET_FILE_RE = /^([a-z][a-z0-9-]*)\.json$/;
const FOLDER_NAMES = ['recipe.json', 'prompts', 'presets'];

/**
 * One recipe folder as it is: recipe.json, every file directly in prompts/ (as `prompts/<name>`), every preset in
 * presets/. Names are matched exactly; nothing is read through a link; every file that does not read is a problem with
 * its path.
 * @param shown the folder as the output names it (`plugin/recipes/sprite`, `pixelriver/recipes/sprite`)
 */
export function readRecipeFolder(dir: string, opts: { id: string; source: RecipeSource; shown: string }): RecipeFolder {
  const { id, source, shown } = opts;
  const files: Record<string, string> = Object.create(null);
  const out: RecipeFolder = { id, source, dir, shown, hasRecipe: false, json: undefined, prompts: new Map(), presets: new Map(), shadows: false, hides: [], problems: [], files, overlayProblems: [], notRead: [] };
  const top = entryOf(dir);
  if (top === 'link') {
    out.problems.push(linkProblem(shown));
    return out;
  }
  if (top !== 'dir') {
    out.problems.push({ code: 'recipe-missing', where: { file: shown }, message: `${shown} is not a folder`, fix: 'a recipe is a folder holding recipe.json' });
    return out;
  }
  const names = listFolder(dir, shown, out.problems);
  for (const name of names) {
    const meant = FOLDER_NAMES.find((n) => n.toLowerCase() === name.toLowerCase() && n !== name);
    if (meant) out.problems.push({ code: 'name-case', where: { file: `${shown}/${name}` }, message: `${shown}/${name} is not read: the name is ${meant}, in lower case`, fix: `rename it ${meant}` });
  }
  if (names.includes('recipe.json')) {
    out.hasRecipe = true;
    const read = readJson(path.join(dir, 'recipe.json'), `${shown}/recipe.json`, out.problems);
    if (read) {
      out.json = read.json;
      files['recipe.json'] = read.text;
    }
  }
  const promptsDir = path.join(dir, 'prompts');
  const promptsEntry = names.includes('prompts') ? entryOf(promptsDir) : 'missing';
  if (promptsEntry === 'link') out.problems.push(linkProblem(`${shown}/prompts`));
  else if (promptsEntry === 'dir') {
    for (const name of listFolder(promptsDir, `${shown}/prompts`, out.problems)) {
      const abs = path.join(promptsDir, name);
      const file = `${shown}/prompts/${name}`;
      if (entryOf(abs) === 'dir') continue;
      const why = reservedName(name);
      if (why) {
        out.problems.push({ code: 'name-reserved', where: { file }, message: `${file} is not read: ${why}`, fix: 'rename the file' });
        continue;
      }
      const text = readText(abs, file, out.problems);
      if (text !== null) {
        out.prompts.set(`prompts/${name}`, text);
        files[`prompts/${name}`] = text;
      }
    }
  }
  const presetsDir = path.join(dir, 'presets');
  const presetsEntry = names.includes('presets') ? entryOf(presetsDir) : 'missing';
  if (presetsEntry === 'link') out.problems.push(linkProblem(`${shown}/presets`));
  else if (presetsEntry === 'dir') {
    for (const name of listFolder(presetsDir, `${shown}/presets`, out.problems)) {
      const abs = path.join(presetsDir, name);
      const file = `${shown}/presets/${name}`;
      if (entryOf(abs) === 'dir') continue;
      const m = PRESET_FILE_RE.exec(name);
      if (!m || m[1].length > MAX_RECIPE_ID) {
        out.problems.push({ code: 'preset-name', where: { file }, message: `${file} is not named <name>.json with a name of lower-case letters, digits and hyphens (at most ${MAX_RECIPE_ID})`, fix: 'rename it, for example presets/default.json' });
        continue;
      }
      const why = reservedName(m[1]);
      if (why) {
        out.problems.push({ code: 'name-reserved', where: { file }, message: `${file} is not read: ${why}`, fix: 'rename the preset' });
        continue;
      }
      const read = readJson(abs, file, out.problems);
      if (read) {
        out.presets.set(m[1], { name: m[1], json: read.json, source, file });
        files[`presets/${name}`] = read.text;
      }
    }
  }
  return out;
}

/**
 * Where recipes are found: the game's root (null: no game), the shipped folder (the plugin's by default) and the
 * person's folder (`personal`: personalRecipesDir's answer; not given or null: none is read).
 */
export type FindOpts = { root: string | null; shippedDir?: string; personal?: string | null };

/** The game folder of recipes, or null with a problem when it cannot be read safely. */
function gameRecipesDir(root: string | null, problems: RecipeProblem[]): string | null {
  if (root === null) return null;
  const rel = toPosix(GAME_RECIPES_DIR);
  const link = linkOnTheWay(root, rel);
  if (link) {
    problems.push(linkProblem(link));
    return null;
  }
  return path.join(root, GAME_RECIPES_DIR);
}

/** The person's folder of recipes and how output names it, or null (none given, or a link: its problem pushed). */
type PersonalDir = { dir: string; shown: string };
function personalDirOf(dir: string | null | undefined, problems: RecipeProblem[]): PersonalDir | null {
  if (dir === null || dir === undefined) return null;
  const shown = personalShown(dir);
  if (entryOf(dir) === 'link') {
    problems.push(linkProblem(shown));
    return null;
  }
  return { dir, shown };
}

/**
 * The recipe with this id as a run would use it: the game's when its folder holds recipe.json, else the person's
 * when theirs does, else the shipped one with the game's presets for it added; null when no folder of the id exists.
 * The one used says what it hides (`shadows`, `hides`). A game folder with no recipe.json and no shipped or personal
 * recipe of its id, or a personal folder with no recipe.json and no other of its id, comes back with its problem. The
 * folder's name must be the id exactly.
 */
export function loadRecipe(id: string, opts: FindOpts): RecipeFolder | null {
  const outer: RecipeProblem[] = [];
  const found = loadFrom(id, opts.shippedDir ?? SHIPPED_RECIPES_DIR, gameRecipesDir(opts.root, outer), personalDirOf(opts.personal, outer));
  found?.problems.unshift(...outer);
  return found;
}

/** Why a folder of the person's with no recipe.json is not read: its own link or read problems, else that it holds none. */
function personalUnread(mine: RecipeFolder, id: string): RecipeProblem[] {
  if (mine.problems.some((p) => p.code === 'link')) return mine.problems;
  if (hasExactly(mine.dir, 'presets')) {
    return [{ code: 'personal-presets-only', where: { file: mine.shown }, message: `${mine.shown} holds presets and no recipe.json, so it is not read: presets in your own recipes add to no other recipe`, fix: `to add presets to a recipe in one game, put them in that game's pixelriver/recipes/${id}/presets/; to keep a recipe of your own, move this folder away and copy the whole recipe there (pixelriver recipe copy ${id} --to home), then put the presets back in its presets/` }];
  }
  return [{ code: 'recipe-missing', where: { file: mine.shown }, message: `${mine.shown} has no recipe.json, so it is not read`, fix: `a recipe is a folder holding recipe.json; pixelriver recipe copy <id> --to home puts one there from an existing recipe` }];
}

function loadFrom(id: string, shippedDir: string, gameDir: string | null, personal: PersonalDir | null = null): RecipeFolder | null {
  const shipped = hasExactly(shippedDir, id) ? readRecipeFolder(path.join(shippedDir, id), { id, source: 'shipped', shown: `plugin/recipes/${id}` }) : null;
  const game = gameDir !== null && hasExactly(gameDir, id) ? readRecipeFolder(path.join(gameDir, id), { id, source: 'game', shown: `pixelriver/recipes/${id}` }) : null;
  const read = personal !== null && hasExactly(personal.dir, id) ? readRecipeFolder(path.join(personal.dir, id), { id, source: 'personal', shown: `${personal.shown}/${id}` }) : null;
  // the person's folder is read only when it holds recipe.json; any other is named, not read, and hides nothing
  const mine = read?.hasRecipe ? read : null;
  const unread = read && !mine ? personalUnread(read, id) : [];
  /** The recipe used, with what it hides and the folders of its id not read. */
  const using = (r: RecipeFolder, hides: HiddenSource[], notRead: RecipeProblem[] = []) => {
    r.hides = hides;
    r.shadows = hides.length > 0;
    (r.notRead ??= []).push(...notRead);
    return r;
  };
  if (game && game.hasRecipe) {
    return using(game, [...(mine ? ['personal' as const] : []), ...(shipped?.hasRecipe ? ['shipped' as const] : [])], unread);
  }
  if (mine) {
    // a game's presets-only folder adds presets to a shipped recipe alone: over the person's it is not read
    const over: RecipeProblem[] = game ? [{ code: 'presets-not-read', where: { file: game.shown }, message: `${game.shown} has no recipe.json, and its presets add only to a recipe shipped with PixelRiver; recipe ${id} here is your own (${mine.shown}), so the folder is not read`, fix: `move the presets into ${mine.shown}/presets/ (they are then yours in every game), or remove ${game.shown}` }] : [];
    return using(mine, shipped?.hasRecipe ? ['shipped'] : [], over);
  }
  if (shipped && shipped.hasRecipe) {
    using(shipped, [], unread);
    if (game) {
      // the game's presets-only folder: its presets join, its problems are its own
      const overlay = (shipped.overlayProblems ??= []);
      const files = (shipped.files ??= Object.create(null));
      overlay.push(...game.problems);
      for (const [name, p] of game.presets) {
        shipped.presets.set(name, p);
        const text = game.files?.[`presets/${name}.json`];
        if (text !== undefined) files[`presets/${name}.json`] = text;
      }
      const stray = listFolder(game.dir, game.shown, []).filter((n) => n !== 'presets');
      if (stray.length) {
        overlay.push({ code: 'recipe-missing', where: { file: game.shown }, message: `${game.shown} has no recipe.json, so only its presets/ are read (they add presets to the shipped recipe); ${stray.join(', ')} ${stray.length > 1 ? 'are' : 'is'} not read`, fix: `to change the recipe itself, pixelriver recipe copy ${id} makes the game's own copy; else remove ${stray.join(', ')}` });
      }
    }
    return shipped;
  }
  // no folder of the id holds a recipe: the game's, else the person's, else the shipped one comes back with its problem
  const lone = game ?? read ?? shipped;
  if (lone === read && read) {
    // the person's folder with no recipe.json: nothing of it is read, it is named
    read.prompts = new Map();
    read.presets = new Map();
    read.files = Object.create(null);
    if (!read.problems.some((p) => p.code === 'link')) read.problems.push(...unread);
    return read;
  }
  if (lone === game && game) using(game, [], unread);
  if (!lone || lone.problems.some((p) => p.code === 'link')) return lone;
  if (lone === game && hasExactly(game.dir, 'presets')) {
    lone.problems.push({ code: 'presets-without-recipe', where: { file: game.shown }, message: `${game.shown} holds presets and no recipe.json, and no shipped recipe is called ${id}`, fix: 'add recipe.json, or move the presets to the folder of the recipe they are for' });
  } else if (!lone.problems.some((p) => p.code === 'recipe-missing')) {
    lone.problems.push({ code: 'recipe-missing', where: { file: lone.shown }, message: `${lone.shown} has no recipe.json`, fix: 'a recipe is a folder holding recipe.json; pixelriver recipe copy <id> starts one from an existing recipe' });
  }
  return lone;
}

/** The ids of the folders in a recipes folder; a link, a name that is no id, or a reserved name is a problem and shadows nothing. */
function idsIn(dir: string | null, shownDir: string, problems: RecipeProblem[]): string[] {
  if (dir === null) return [];
  const entry = entryOf(dir);
  if (entry === 'missing') return [];
  if (entry === 'link') {
    problems.push(linkProblem(shownDir));
    return [];
  }
  if (entry !== 'dir') return [];
  const ids: string[] = [];
  for (const name of listFolder(dir, shownDir, problems)) {
    const kind = entryOf(path.join(dir, name));
    if (kind === 'link') problems.push(linkProblem(`${shownDir}/${name}`));
    if (kind !== 'dir') continue;
    const why = reservedName(name);
    if (why) {
      problems.push({ code: 'name-reserved', where: { file: `${shownDir}/${name}` }, message: `${shownDir}/${name} is no recipe: ${why}`, fix: 'rename the folder' });
      continue;
    }
    if (!isRecipeId(name)) {
      problems.push({ code: 'id-invalid', where: { file: `${shownDir}/${name}` }, message: `${shownDir}/${name} is not a recipe id: lower-case letters, digits and hyphens, starting with a letter, at most ${MAX_RECIPE_ID}; it is not read and takes the place of no recipe`, fix: 'rename the folder' });
      continue;
    }
    ids.push(name);
  }
  return ids;
}

/**
 * Every recipe a run could use (shipped, the person's and the game's; of one id the game's, else the person's, else
 * the shipped one), by id, and the problems no one recipe owns (a game presets-only folder's and the folders of the
 * person's not read among them).
 */
export function findRecipes(opts: FindOpts): { recipes: RecipeFolder[]; problems: RecipeProblem[] } {
  const problems: RecipeProblem[] = [];
  const shippedDir = opts.shippedDir ?? SHIPPED_RECIPES_DIR;
  const shipped = idsIn(shippedDir, 'plugin/recipes', problems);
  const gameDir = gameRecipesDir(opts.root, problems);
  const game = idsIn(gameDir, toPosix(GAME_RECIPES_DIR), problems);
  const personal = personalDirOf(opts.personal, problems);
  const mine = idsIn(personal?.dir ?? null, personal?.shown ?? '', problems);
  const ids = [...new Set([...shipped, ...game, ...mine])].sort();
  const recipes: RecipeFolder[] = [];
  for (const id of ids) {
    const r = loadFrom(id, shippedDir, gameDir, personal);
    if (!r) continue;
    recipes.push(r);
    problems.push(...(r.overlayProblems ?? []), ...(r.notRead ?? []));
  }
  return { recipes, problems };
}
