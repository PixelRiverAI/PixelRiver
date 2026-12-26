// `pixelriver recipe list [--makes <kind>] [--json]`: the shelf: every recipe a run could use (shipped, the person's own in
// recipes/ of their PixelRiver home, and the game's own in pixelriver/recipes/; of one id the game's is used, else the
// person's, else the shipped one), each with its title, its summary, what it makes, where it comes from and what it
// hides, its presets, whether it is proven in this game (a run of it as it is now, by id and content, has an approved
// result; a stand-in's approval counts and is labelled; derived from the runs and the committed receipts) and how many
// problems `recipe check` finds in it. --makes keeps the recipes whose result is of that kind.
// `pixelriver recipe show <id> [--preset <name>] [--json]`: one recipe as a strip a person can review before it spends:
// its problems first when it has any, its inputs with their summaries, then its stages in order: for each step who does
// it (PixelRiver, your agent, you, a check), whether it can spend and at most how many paid takes, what it reads and
// when it is done again (a line each), the first lines of its prompt, every variant and the one in force, what you can
// change and what you can turn when you dislike the result (each with the recipe's label for it or its step type's
// summary in a few words, its value and where it comes from), then that the result waits for approval. A group's steps
// are shown once, each marked "for each of <list>"; a use step is its recipe's line with that recipe's steps under it,
// by the ids a person types (`<use id>-<inner id>`).
// `pixelriver recipe check <id | folder> [--dry-run [--preset <name>] [--input <name>=<value>]…] [--json]`: every problem
// ../recipes/check.mts finds, each with its code, where it is and how to fix it; exit 1 when there is one. Problems of
// the game's presets-only folder are listed apart. --dry-run adds, for a recipe with no problem, its stages in order and
// what a run of it can spend at worst (../recipes/spend.mts); with --input, the steps a run given those inputs is
// written out into (each item of a list its own steps) and their spend; with any of recipe run's own flags (--set,
// --variant, --from, --bring, --stop-at, --skip), of the run recipe run plans from the same words (recipe-run.mts
// planRun: refused as that run would be), each step it does not run said so; it runs, spends and writes nothing. A step whose type this version
// of PixelRiver cannot run (it has no executor) is a warning here, and `recipe run` refuses a run that would reach one.
// `pixelriver recipe types [--json]`: every step type a recipe's tool or check step can name, from the registry: what
// it runs, its inputs (with the facts each needs), its options on each rail, its outputs (with what each promises),
// whether it can spend, and whether this version of PixelRiver runs it.
// The forms that run a recipe (run, advance, status, pick, reroll, submit, cancel, approve, set-aside, fork) are in
// ./recipe-run.mts.
// `pixelriver recipe capture <asset> [--as <id>] [--json]`: a draft recipe from the receipts the hand steps that made the
// asset left (./recipe-capture.mts).
// `pixelriver recipe requests [--all]`, `recipe requests wait`, `recipe requests reply <n> --status …`: the owner's run
// requests from the Workshop in their Home page (./recipe-requests.mts).
// `pixelriver recipe copy <id> [--as <new id>] [--to home] [--json]`: the recipe (shipped, the person's or the game's)
// copied into the game's pixelriver/recipes/<new id>/, or with --to home into the person's recipes/<new id>/ in their
// PixelRiver home (no game needed), with its prompts and presets, its id rewritten and `from` set to <id>@<revision>. It
// refuses a recipe any file of which did not read, a link anywhere on the way to a file it writes, a file it would
// overwrite and a file over the size limit; a copy that fails part way removes what it wrote.
//
// Every string that comes from a recipe file is printed through escapeLine: a recipe cannot start a line of its own.
import { existsSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isInt, isRecord } from '../guards.mts';
import { AGENT_OUTPUT_BUDGET, CliError, count, escapeLine, usage } from '../output.mts';
import { linkOnTheWay, toPosix } from '../paths.mts';
import { findProjectRoot, PROJECT_FILE } from '../project.mts';
import { folderContentHash, provenRecipes } from '../recipes/approval.mts';
import { checkRecipe, parseRef, rangeWords } from '../recipes/check.mts';
import type { CheckedRecipe, FindRecipe } from '../recipes/check.mts';
import { checkInputs, inputFromText, writeOut } from '../recipes/input-values.mts';
import { collectRepeated } from '../args.mts';
import { findRecipes, GAME_RECIPES_DIR, inputFace, isRecipeId, ITEM_REF, loadRecipe, MAX_RECIPE_FILE_BYTES, MAX_RECIPE_ID, PERSONAL_RECIPES_DIR, personalRecipesDir, personalShown, readRecipeFolder } from '../recipes/recipe-file.mts';
import type { HiddenSource, Preset, Recipe, RecipeFolder, RecipeInput, RecipeProblem, RecipeSource, RecipeStep, StepBody, When } from '../recipes/recipe-file.mts';
import { FACT_KINDS } from '../recipes/facts.mts';
import { STEP_TYPES, stepType } from '../recipes/step-types.mts';
import type { StepType } from '../recipes/step-types.mts';
import { executorTable, STEP_EXECUTORS } from '../recipes/executors.mts';
import { bodyOf, own, TAKES_OPTION } from '../recipes/run-header.mts';
import { cardOperations, contractOf, isJobPort } from '../recipes/contracts.mts';
import type { ContractSource, OperationLookup } from '../recipes/contracts.mts';
import { checkName } from '../recipes/takes.mts';
import { RUN_ID_RE } from '../recipes/run-events.mts';
import { skipFace, skipNeedsOwner, skipUnit } from '../recipes/entry.mts';
import { cardsOf, imageRef, optionsInForce, paidRefusal, paidSteps, paintLookup, planCostOf, priceSteps, spendData, spendLines, spendOf, toolSteps } from '../recipes/spend.mts';
import type { RunModel } from '../recipes/takes.mts';
import type { PlannedRun } from './recipe-run.mts';
import type { PaidStep } from '../recipes/spend.mts';
import { balanceReader, readBalances } from '../recipes/pricing.mts';
import type { BalanceReader } from '../recipes/pricing.mts';
import { answerFrom, candidateBody, chooseVariants, crossLines, elsewhereWords, gatherFacts, NO_FACTS, notReadyWords, readReadyFacts, undecidedWords, whyWords, writeReadyFacts } from '../recipes/variants.mts';
import type { Choice, Lack, ReadyFacts, VariantWhy } from '../recipes/variants.mts';
import { pixelriverHome } from '../services/home.mts';
import { gameRoot } from './library.mts';
import type { CommandContext } from './index.mts';

const USAGE = 'usage: pixelriver recipe list [--makes <kind>] | show <id> [--preset <name>] | check <id | folder> [--dry-run [--preset <name>] [--input <name>=<value>]… [--set, --variant, --from, --bring, --stop-at, --skip as recipe run takes them] [--trial | --production, --name, --out: taken, unused]] | types | copy <id> [--as <new id>] [--to home] | capture <asset> [--as <id>] | run <id> --input <name>=<value>… | advance <run> | status [<run>] | pick <run> <step> <take> --by agent|person [--why "<reason>"] | reroll <run> <step> | submit <run> <step> --file <output>=<path>… | cancel <run> --why "<reason>" | approve <run> --by person|agent | set-aside <run> --why "<reason>" --by person|agent | fork <run> --at <step> [--set <step>.<option>=<value>]… | requests [--all] | requests wait | requests reply <n> --status running|asked|done|declined [--run <run>] [--say "<words>"] [--json]';
/** The subcommands, as the refusal of an unknown one names them. */
const SUBCOMMANDS = 'list, show, check, types, copy, capture, run, advance, status, pick, reroll, submit, cancel, approve, set-aside, fork, requests';
const LIST_FIX = 'pixelriver recipe list names the recipes there are';
/** The longest line the text prints; a longer one is cut, so one long field never pushes the rest out. */
const MAX_LINE = 400;
/** How much of a prompt the strip shows. */
const PROMPT_LINES = 3;
const PROMPT_LINE_CHARS = 120;

/** A string from a recipe file, on one line. */
const e = (v: unknown) => escapeLine(v);

const notFound = (id: string) => new CliError(`there is no recipe called ${id}: none shipped, none of your own and none in pixelriver/recipes/`, 1, { error: { code: 'recipe-not-found', fix: LIST_FIX } });

/** The game's root, or null outside a PixelRiver project (then only shipped recipes and the person's own are read). */
function projectRoot(cwd: string): string | null {
  const root = findProjectRoot(cwd);
  return existsSync(path.join(root, PROJECT_FILE)) ? root : null;
}

/** How a use step finds the recipe it names: as any recipe is found, the game's over the person's over the shipped one. */
const finder = (root: string | null, personal: string | null): FindRecipe => (id) => loadRecipe(id, { root, personal });

/** Where a recipe comes from, in words, with what it hides: `the game's own, in place of your own and the shipped one`. */
function sourceWords(source: RecipeSource, hides: readonly HiddenSource[], shown: string): string {
  const own = source === 'game' ? 'the game\'s own' : source === 'personal' ? `your own (${e(shown)})` : source === 'shipped' ? 'shipped with PixelRiver' : 'a folder';
  const hidden = hides.map((h) => (h === 'personal' ? 'your own' : 'the shipped one'));
  return hidden.length ? `${own}, in place of ${hidden.join(' and ')}` : own;
}

/**
 * The refusal of a preset a recipe does not have, naming its presets (`none` when it has none). When the game's
 * presets-only folder of its id is not read (the recipe is the person's own), that problem comes first, with its fix.
 */
export function presetUnknown(folder: RecipeFolder, name: string, names: readonly string[], none: string): CliError {
  const unread = (folder.notRead ?? []).find((p) => p.code === 'presets-not-read');
  const listed = names.length ? `name one of ${names.join(', ')}` : none;
  return new CliError(`recipe ${folder.id} has no preset called ${e(name.slice(0, 60))}${unread ? ` (presets-not-read: ${e(unread.message)})` : ''}`, 1, { error: { code: 'preset-unknown', fix: unread ? `${e(unread.fix)}; or ${listed}` : listed } });
}

/** A recipe id from the command line, or a usage error. */
function idArg(word: string | undefined, what: string): string {
  if (!word) usage(`pixelriver recipe ${what} takes a recipe id. ${USAGE}`);
  // a run's id where a recipe's is asked: the command that shows a run
  if (RUN_ID_RE.test(word)) usage(`${word} is a run id, not a recipe id: pixelriver recipe status ${word} shows that run (its steps, takes and who asked for each skip), pixelriver receipt show ${word} its receipt`);
  if (!isRecipeId(word)) usage(`"${e(word.slice(0, 60))}" is not a recipe id (lower-case letters, digits and hyphens, starting with a letter, at most ${MAX_RECIPE_ID}, and no reserved name). ${USAGE}`);
  return word;
}

/**
 * Lines cut to the agent's budget (each long line cut, then whole lines dropped from the end), with a line that says
 * --json has the rest. A line that carries a command or a flag is never cut: half a command is no command.
 */
function fit(lines: string[], tail: string[], json: string): string {
  const cut = (l: string) => (l.length > MAX_LINE && !/pixelriver |(^|[\s(])--[a-z]/.test(l) ? `${l.slice(0, MAX_LINE - 1)}…` : l);
  const more = (k: number) => `… and ${k} more lines not shown (the text stops near ${AGENT_OUTPUT_BUDGET} characters); ${json} has everything`;
  const room = AGENT_OUTPUT_BUDGET - tail.reduce((s, l) => s + l.length + 1, 0) - more(1e9).length - 1;
  const out: string[] = [];
  let size = 0;
  for (const line of lines.map(cut)) {
    if (size + line.length + 1 > room) break;
    out.push(line);
    size += line.length + 1;
  }
  if (out.length < lines.length) out.push(more(lines.length - out.length));
  return [...out, ...tail.map(cut)].join('\n');
}

/** A kind of file in words, with its article. */
const KIND_WORDS: Readonly<Record<string, string>> = Object.freeze({ image: 'an image', mesh: 'a mesh', audio: 'audio', data: 'a data file', file: 'a file', any: 'a file' });
const kindWords = (kind: string | null) => (kind !== null && Object.hasOwn(KIND_WORDS, kind) ? KIND_WORDS[kind] : 'a file');
/** An input's type in words: `text`, `an image file`, `a file of any kind`. */
/**
 * What an input declares beyond its summary, said after it: a list's words, and the request sheet's display fields it
 * declares (those it leaves to their defaults are in --json only).
 */
function displayWords(i: RecipeInput): string {
  const parts = [
    i.type === 'list' && i.values ? `words: ${i.values.join(', ')}` : '',
    i.label !== undefined ? `shown as ${e(i.label)}` : '',
    i.group !== undefined ? `under ${i.group}` : '',
    i.tier !== undefined ? (i.tier === 'more' ? 'behind More' : 'on show') : '',
    i.unit !== undefined ? `in ${e(i.unit)}` : '',
    i.picks?.length ? `picks ${i.picks.map((p) => (p.word ? `${p.value} ${e(p.word)}` : p.value)).join(', ')}` : '',
  ].filter(Boolean);
  return parts.length ? ` [${parts.join('; ')}]` : '';
}
const inputTypeWords = (type: string, kind: string | null, of?: string) => (type === 'list' ? `a list of ${of === 'size' ? 'sizes' : 'words'}, joined by commas` : type !== 'file' ? type : kind === null || kind === 'any' || kind === 'file' ? 'a file of any kind' : kind === 'audio' ? 'an audio file' : `${kindWords(kind)} file`);

/** A problem on one line, and its fix. */
const whereText = (p: RecipeProblem) => [p.where.file, p.where.preset ? `preset ${p.where.preset}` : '', p.where.step ? `step ${p.where.step}` : '', p.where.variant ? `variant ${p.where.variant}` : '', p.where.field ? `field ${p.where.field}` : ''].filter(Boolean).map(e).join(', ');
const problemLines = (p: RecipeProblem) => [`problem: ${e(p.code)} (${whereText(p)}): ${e(p.message)}`, `  fix: ${e(p.fix)}`];

// ------------------------------------------------------------------------------------------------- list

/** The kinds a recipe can make (`makes.kind`): the fact kinds, and `any`. */
const MAKES_KINDS: readonly string[] = [...FACT_KINDS, 'any'];

function list(root: string | null, personal: string | null, makesFlag: string | boolean | undefined, operations?: OperationLookup) {
  if (makesFlag !== undefined && (typeof makesFlag !== 'string' || !MAKES_KINDS.includes(makesFlag))) usage(`--makes takes one of ${MAKES_KINDS.join(', ')}${typeof makesFlag === 'string' ? `, not "${e(makesFlag.slice(0, 40))}"` : ''}. usage: pixelriver recipe list [--makes <kind>] [--json]`);
  const makes = typeof makesFlag === 'string' ? makesFlag : null;
  const { recipes, problems } = findRecipes({ root, personal });
  // proven: a sound run of the recipe as it is now (its id and content) is sealed approved in this game; a stand-in's
  // counts, labelled; a recipe of the person's own is proven game by game
  const proven = root ? provenRecipes(root) : [];
  const all = recipes.map((f) => {
    const c = checkRecipe(f, { find: finder(root, personal), ...(operations ? { operations } : {}) });
    const hash = f.files ? folderContentHash(f.files, c.used) : null;
    const p = proven.find((x) => x.recipe === f.id && x.hash === hash) ?? null;
    return {
      id: f.id,
      title: c.recipe?.title ?? null,
      makes: c.recipe?.makes ?? null,
      summary: c.recipe?.summary ?? null,
      source: f.source,
      shadows: f.shadows,
      hides: f.hides ?? [],
      revision: c.recipe?.revision ?? null,
      from: c.recipe?.from ?? null,
      dir: f.shown,
      presets: c.presets.map((p) => ({ name: p.name, title: p.title, source: p.source })),
      ok: c.ok,
      problems: c.problems.length,
      proven: p ? { run: p.run, by: p.by, standIn: p.by === 'stand-in', variants: p.variants } : null,
      captured: c.recipe?.captured ?? null,
    };
  });
  const rows = makes === null ? all : all.filter((r) => r.makes?.kind === makes);
  const lines = rows.flatMap((r) => {
    const what = r.makes ? `makes ${kindWords(r.makes.kind)}: ${e(r.makes.what)}` : 'its recipe.json does not read';
    const source = sourceWords(r.source, r.hides, r.dir);
    const presets = r.presets.length ? `presets ${r.presets.map((p) => `${p.name}${p.title !== null ? ` (${e(p.title)})` : ''}${r.source === 'shipped' && p.source === 'game' ? ' (the game\'s)' : ''}`).join(', ')}` : 'no presets';
    const trouble = r.problems ? ` · ${count(r.problems, 'problem')}: it cannot run (pixelriver recipe check ${r.id})` : '';
    const ran = r.proven && Object.keys(r.proven.variants).length ? `; ${Object.entries(r.proven.variants).map(([k, v]) => `${k} as ${v}`).join(', ')}` : '';
    const proof = r.proven ? (r.proven.standIn ? ` · proven, by a stand-in's approval for the person (run ${r.proven.run}${ran})` : ` · proven (run ${r.proven.run}, approved by ${r.proven.by === 'person' ? 'the person' : 'the agent'}${ran})`) : `${r.captured ? ` · captured from ${e(r.captured.asset)}` : ''} · not proven ${r.source === 'personal' ? 'in this game ' : ''}yet`;
    const whose = r.source === 'shipped' ? '' : r.source === 'personal' ? ' (your recipe\'s words)' : ' (the game\'s words)';
    return [`${r.id} · ${e(r.title ?? '(no title)')} · ${what} · ${source} · ${presets}${proof}${trouble}`, ...(r.summary ? [`  summary${whose}: ${e(r.summary)}`] : [])];
  });
  const tail = problems.flatMap(problemLines);
  const made = [...new Set(all.flatMap((r) => (r.makes ? [r.makes.kind] : [])))].sort();
  if (!all.length) tail.unshift(`no recipes yet: none shipped, none of your own and none in ${toPosix(GAME_RECIPES_DIR)}/`);
  else if (!rows.length) tail.unshift(`no recipe makes ${kindWords(makes)}${makes === 'any' ? ' of any kind' : ''}: the recipes here make ${made.join(', ') || 'nothing that reads'} (pixelriver recipe list --makes <kind>)`);
  else tail.push('next: pixelriver recipe show <id> shows one as its strip of stages; pixelriver recipe copy <id> makes the game\'s own copy to change (--to home: your own, for every game)');
  return { data: { recipes: rows, problems, ...(makes !== null ? { makes, kinds: made } : {}) }, text: fit(lines, tail, `pixelriver recipe list${makes !== null ? ` --makes ${makes}` : ''} --json`) };
}

// ------------------------------------------------------------------------------------------------- show

/**
 * A reference in words (`uses`: the use steps, whose result a reference with no output names; `job`: the port takes a
 * job a service step made at its provider, which this step goes on from).
 */
function refWords(ref: string, uses: ReadonlySet<string> = new Set(), job = false): string {
  const r = parseRef(ref);
  if (!r) return e(ref);
  if (r.kind === 'input') return `the input ${r.name}`;
  if (job && !r.output) return `the job of step ${r.step}, which it continues`;
  return r.output ? `${r.step.endsWith('s') ? `${r.step}'` : `${r.step}'s`} ${r.output}` : uses.has(r.step) ? `the result of ${r.step}` : `the take picked at ${r.step}`;
}

/** An option value in words. */
function valueWords(v: unknown): string {
  if (v === null || v === undefined) return 'PixelRiver\'s default';
  if (v === ITEM_REF) return 'the item';
  if (typeof v === 'string' && v.startsWith('$')) return refWords(v);
  if (isRecord(v) && Object.keys(v).length === 1 && typeof v.text === 'string') return `the text of ${e(v.text)}`;
  const s = typeof v === 'string' ? v : (JSON.stringify(v) ?? String(v));
  return e(s.length > 80 ? `${s.slice(0, 79)}…` : s);
}

const whenWords = (w: When) => ('step' in w ? `only when ${checkName(w.step)} ${w.outcome === 'pass' ? 'passes' : 'fails'}` : 'runs' in w ? `only when step ${w.runs} runs ${w.as.join(' or ')}` : 'given' in w ? `only when the input ${w.input} is ${w.given ? '' : 'not '}given` : `only when the input ${w.input} is ${valueWords(w.is)}`);

/**
 * Who does a body's work, what it does, and what it can spend, in words. `takesOf` is how many takes a choose's source
 * makes under the preset in force (one: it is picked without asking). An image step that sends a reference image is an
 * edit, which only an OpenAI account makes (Codex takes no reference image): its account is said so.
 */
function doesWords(body: StepBody, recipe: Pick<Recipe, 'inputs'>, takesOf: number | null = null, src: ContractSource = {}): string {
  const t = contractOf(body, src);
  const tries = 1 + (body.retry?.max ?? 0);
  const takes = body.takes ?? 1;
  const takesWords = takes > 1 ? `, ${takes} takes` : '';
  if (body.kind === 'tool' || body.kind === 'service') {
    if (!t) return body.kind === 'service' ? `PixelRiver calls ${e(body.type ?? '?')}, which is no operation of an approved provider card (pixelriver recipe check says why)` : `PixelRiver runs ${e(body.type ?? '?')}, which is no step type`;
    const sent = t.id === 'image' ? imageRef(body.needs, recipe).kind : 'none';
    const from = sent === 'edit' ? 'your OpenAI account (it sends a reference image: an edit, which Codex cannot make)' : sent === 'maybe' ? `${t.uses ?? 'your account'} (given a reference image, an edit: your OpenAI account alone)` : t.uses;
    const spend = t.paid ? `; it can spend money: at most ${count(takes * tries, 'paid take')}${from ? `, from ${from}` : ''}, so a run of it says first whether it is a trial or a production run (--trial or --production)` : '; it spends nothing';
    return `PixelRiver ${body.kind === 'service' ? 'calls' : 'runs'} ${e(t.command)} (${e(t.summary)})${takesWords}${spend}`;
  }
  if (body.kind === 'check') return t ? `a check: PixelRiver runs ${t.command} (${t.summary}); if it fails, the run waits for you: the person may approve the result as it is, or set it aside` : `a check with ${e(body.type ?? '?')}, which is no step type`;
  if (body.kind === 'agent') return `your agent does it: it follows ${e(body.instructions ?? '(no instructions)')} and hands in ${(body.outputs ?? []).map((o) => `${o.name}${Object.keys(o.promises).length ? ` (${Object.entries(o.promises).map(([k, v]) => `${k} ${isRecord(v) && 'input' in v ? `of the input ${v.input}` : String(v)}`).join(', ')})` : ''}`).join(' and ') || 'nothing declared'}${takesWords}, measured before it is kept; the run starts no paid call for it`;
  const from = e((body.from ?? '?').split('.')[0]);
  if (takesOf === 1) return `the one take of ${from} is picked without asking`;
  return `you pick one of the takes of ${from} (your agent picks when you leave picks to it)`;
}

/** The words of the error codes a recipe's retry acts on, as a person reads them; a code with none is said by its code alone. */
const CODE_WORDS: Readonly<Record<string, string>> = Object.freeze({
  'no-pixel-grid': 'no pixel grid is found in the picture',
  'native-size-mismatch': 'the picture\'s pixel grid gives another size than the one asked',
  'rate-limited': 'the provider asks to slow down',
  'step-timeout': 'it ran past its time limit',
});

/** A retry on error codes in words, the codes named after them. */
function retryOnWords(r: { max: number; on: string[]; set: Record<string, unknown> | null }): string {
  const words = r.on.filter((c) => Object.hasOwn(CODE_WORDS, c)).map((c) => CODE_WORDS[c]);
  const set = r.set ? `, with ${Object.entries(r.set).map(([k, v]) => `${k} ${v === null ? 'unset' : `set to ${valueWords(v)}`}`).join(', ')}` : '';
  return `done again, up to ${count(r.max, 'more time')}, if it fails${words.length ? ` because ${words.join(' or ')}` : ''} (error ${r.on.join(' or ')})${set}`;
}

/**
 * An option on a rail: its name, the few words a person reads for it (the recipe's label, else its step type's summary
 * up to its first aside), its value and where that comes from.
 */
type RailRow = { option: string; words: string; value: unknown; by: 'preset' | 'recipe' | 'default' };

/** A step type's option summary in a few words: up to its first parenthesis. */
const optionWords = (summary: string) => summary.split(' (')[0].trim();

/** How many takes a choose's source step makes in the variants in force: its `takes`, else one unless it may make a list; null when not known. */
export function sourceTakes(recipe: Recipe, from: string, variants: Readonly<Record<string, string>>, contracts: ContractSource = {}): number | null {
  const src = recipe.steps.find((x) => x.id === from.split('.')[0]);
  const b = src ? (bodyOf(src, variants)?.body ?? null) : null;
  if (!b) return null;
  if (b.takes !== null) return b.takes;
  const t = contractOf(b, contracts);
  const list = b.kind === 'agent' ? (b.outputs ?? []).some((o) => o.list) : (t?.outputs ?? []).some((o) => o.list);
  return list ? null : 1;
}

/**
 * Whether a step's `when` names another step's variants and the variant decided there is none of them: the step does
 * not run in these variants (a step whose variant is not decided yet may still run).
 */
const offByVariants = (s: RecipeStep, variants: Readonly<Record<string, string>>) => {
  if (s.when === null || !('runs' in s.when)) return false;
  const v = own(variants, s.when.runs);
  return v !== undefined && !s.when.as.includes(v);
};

/**
 * One step of the strip, in the variants a run would take now (`choice`, recipes/variants.mts): the one in force and
 * why, and per variant whether it is ready or what it lacks. A service step's operation is read from `src`.
 */
function stepView(s: RecipeStep, preset: Preset | null, folder: RecipeFolder, recipe: Recipe, choice: Choice, uses: ReadonlySet<string> = new Set(), src: ContractSource = {}) {
  const variants = s.variants ?? [];
  const pick = choice.steps.find((c) => c.step === s.id) ?? null;
  const chosen = variants.find((v) => v.id === pick?.variant) ?? null;
  const body = chosen ?? s.body;
  const t = contractOf(body, src);
  const onRail = (name: string) => Boolean(body && [...body.rail.basic, ...body.rail.advanced].includes(name));
  const labels = body?.rail.labels ?? {};
  const row = (name: string): RailRow => {
    const key = `${s.id}.${name}`;
    const words = Object.hasOwn(labels, name) ? labels[name] : optionWords(t?.options.find((o) => o.name === name)?.summary ?? '');
    if (preset && Object.hasOwn(preset.set, key)) return { option: name, words, value: preset.set[key], by: 'preset' };
    if (body && Object.hasOwn(body.with, name)) return { option: name, words, value: body.with[name], by: 'recipe' };
    return { option: name, words, value: null, by: 'default' };
  };
  // how many takes a take-making step makes is a basic option of its own, from 1 to the recipe's number
  const takesRow: RailRow[] = body && body.takes !== null && body.takes > 1 ? [{ option: TAKES_OPTION, words: `takes, 1 to ${body.takes}`, value: body.takes, by: 'recipe' }] : [];
  const rails = { basic: [...takesRow, ...(body?.rail.basic ?? []).map(row)], advanced: (body?.rail.advanced ?? []).map(row) };
  const fixed = body ? Object.keys(body.with).filter((n) => !onRail(n)).map((n) => ({ option: n, value: body.with[n] })) : [];
  const parts = [!body ? (variants.length ? `done one of ${variants.length} ways (the variants below), ${pick ? undecidedWords(pick, preset) : 'none of them ready here'}` :'it does not read (pixelriver recipe check names why)') : chosen ? `done one of ${variants.length} ways (the variants below)` : doesWords(body, recipe, body.kind === 'choose' && body.from !== null ? sourceTakes(recipe, body.from, choice.variants, src) : null, src)];
  if (s.when) parts.push(whenWords(s.when));
  // what it reads and when it is done again: a line each under the step, so none is cut off the end of a long line
  const reads: string[] = [];
  const again: string[] = [];
  if (body) {
    for (const [port, refs] of Object.entries(body.needs)) reads.push(`reads its ${port} from ${refs.map((ref) => refWords(ref, uses, isJobPort(t?.inputs.find((i) => i.name === port)))).join(', else ')}`);
    // a variant in force that reads none of the steps the others read (a text variant beside picture ones): said, since a
    // run started at this step then runs none of them
    const stepsOf = (b: { needs: Readonly<Record<string, readonly string[]>> }) => Object.values(b.needs).flat().flatMap((ref) => {
      const r = parseRef(ref);
      return r?.kind === 'step' ? [r.step] : [];
    });
    const unread = chosen && !stepsOf(chosen).length ? [...new Set(variants.filter((v) => v !== chosen).flatMap(stepsOf))] : [];
    if (unread.length) reads.push(`reads no step's output in this variant: ${unread.map((x) => `step ${x}`).join(', ')}, which the other variants read, ${unread.length === 1 ? 'is' : 'are'} not read (a run started here, --from ${s.id}, runs none of the steps before it that nothing else reads)`);
    if (body.retry) {
      const r = body.retry;
      if (r.until) again.push(`done again, up to ${count(r.max, 'more time')}, while ${checkName(r.until)} fails`);
      if (r.on) again.push(retryOnWords({ max: r.max, on: r.on, set: r.set }));
    }
  }
  // the prompt the step sends (a text option given as a prompt file, or an agent's instructions): its first lines, and how many more
  const promptFile = body ? (body.kind === 'agent' ? body.instructions : Object.values(body.with).map((v) => (isRecord(v) && typeof v.text === 'string' ? v.text : null)).find((x) => x !== null) ?? null) : null;
  const promptText = promptFile ? folder.prompts.get(promptFile) ?? null : null;
  const promptLines = promptText === null ? [] : promptText.split(/\r?\n/).filter((l) => l.trim());
  const prompt = promptText === null ? null : { file: promptFile, lines: promptLines.slice(0, PROMPT_LINES).map((l) => (l.length > PROMPT_LINE_CHARS ? `${l.slice(0, PROMPT_LINE_CHARS - 1)}…` : l)), more: Math.max(0, promptLines.length - PROMPT_LINES) };
  return {
    id: s.id,
    title: s.title || (t ? t.summary : s.id),
    kind: body?.kind ?? null,
    type: body?.type ?? null,
    command: t?.command ?? null,
    // a step whose `when` names another step's variants spends nothing where the variant in force there is none of them
    paid: t?.paid === true && !offByVariants(s, choice.variants),
    // the body in force is a candidate: an operation no live run has proven yet
    candidate: body ? candidateBody(body, src) : false,
    variant: chosen?.id ?? null,
    why: pick?.why ?? null,
    variants: variants.map((v) => {
      const row = pick?.rows.find((r) => r.id === v.id);
      // whether its step type can spend, an agent's host tool (`blender.mcp`) and what it reads: the shelf's cost and services
      return { id: v.id, kind: v.kind, type: v.type, tool: v.kind === 'agent' ? (v.tool ?? null) : null, paid: contractOf(v, src)?.paid === true, needs: v.needs, chosen: v === chosen, does: doesWords(v, recipe, null, src), ready: row?.ready ?? null, lacks: row?.lack ?? null, candidate: row?.candidate ?? false };
    }),
    line: parts.join('; '),
    reads,
    again,
    prompt,
    needs: body?.needs ?? {},
    takes: body?.takes ?? null,
    when: s.when,
    from: body?.from ?? null,
    retry: body?.retry ?? null,
    rails,
    fixed,
  };
}

/**
 * What a run of `recipe` would take now, read from the facts this machine and the game have (looked up, and kept for the
 * Home page in a game), or with `cached`, the Home page server's, from the facts kept (nothing is looked up).
 */
async function choiceNow(root: string | null, cwd: string, recipe: Recipe, preset: Preset | null, env: Record<string, string | undefined>, cached: boolean, operations: OperationLookup, keep = true): Promise<{ choice: Choice; facts: ReadyFacts; note: string | null }> {
  const facts = cached ? (root ? readReadyFacts(root) : NO_FACTS) : await gatherFacts(root ?? cwd, [recipe], { env, home: pixelriverHome(env), executors: await executorTable(env) });
  // readiness that cannot be kept is a note, never a refusal
  const note = !cached && keep && root ? writeReadyFacts(root, facts) : null;
  return { choice: chooseVariants(recipe, { preset, answer: answerFrom(facts), reach: null, contracts: { operations } }), facts, note };
}

/** What the strip and the dry run say of a run that could not start now, and of each default that crosses the money line. */
function readinessLines(recipeId: string, choice: Choice): string[] {
  const out: string[] = [];
  if (choice.refused) {
    const { lacks, fixes } = notReadyWords(choice.refused);
    out.push(`not ready here: a run of ${recipeId} is refused as things stand: ${e(lacks)}; to set it up: ${e(fixes)}`);
  }
  for (const l of crossLines(choice.crosses)) out.push(`note: ${l}`);
  return out;
}

async function show(root: string | null, cwd: string, words: string[], presetFlag: string | boolean | undefined, env: Record<string, string | undefined>, cached: boolean, given?: OperationLookup) {
  if (words.length > 1) usage(`pixelriver recipe show takes one recipe id. ${USAGE}`);
  const id = idArg(words[0], 'show');
  if (presetFlag === true || presetFlag === '') usage(`--preset takes a preset's name. ${USAGE}`);
  const personal = personalRecipesDir(env);
  const folder = loadRecipe(id, { root, personal });
  if (!folder) throw notFound(id);
  // a service step's operation from the provider cards, read once for the check and the words (once for every recipe
  // the Home page server's shelf shows: it hands its own)
  const operations = given ?? cardOperations({ projectRoot: root, env });
  const src: ContractSource = { operations };
  const c = checkRecipe(folder, { find: finder(root, personal), operations });
  const recipe: Recipe | null = c.recipe;
  // the folders of its id that were not read (one of the person's with no recipe.json, a game's presets over theirs)
  const notRead = folder.notRead ?? [];
  if (!recipe) {
    const first = folder.problems[0];
    throw new CliError(`recipe ${id} (${e(folder.shown)}) does not read as a recipe, so there is nothing to show${first ? `: ${e(first.message)}` : ''}`, 1, { error: { code: 'recipe-invalid', fix: first ? e(first.fix) : `pixelriver recipe check ${id} names each problem` } });
  }
  let preset: Preset | null = null;
  if (typeof presetFlag === 'string') {
    preset = c.presets.find((p) => p.name === presetFlag) ?? null;
    if (!preset) throw presetUnknown(folder, presetFlag, c.presets.map((p) => p.name), `recipe ${id} has no presets; pixelriver recipe show ${id} shows its own values`);
  }
  // a group's step once, marked; a use step with its recipe's steps (as written out, by the ids a person types) under it
  const x = c.expansion;
  // the variants a run would take now: of the recipe as written out (a group's steps once, by their written ids)
  const { choice, facts, note } = await choiceNow(root, cwd, x?.recipe ?? recipe, preset, env, cached, operations);
  const shownFolder: RecipeFolder = x ? { ...folder, prompts: x.prompts } : folder;
  const useIds = new Set(recipe.steps.flatMap((s) => (s.use ? [s.id] : [])));
  type View = ReturnType<typeof stepView> & { each: string | null; use: { recipe: string; title: string | null; steps: ReturnType<typeof stepView>[] } | null };
  const stages: Array<{ stage: string; steps: View[] }> = [];
  for (const s of recipe.steps) {
    const inner = s.use && x ? (x.uses.get(s.id) ?? []).flatMap((sid) => x.recipe.steps.filter((st) => st.id === sid)) : [];
    const used = s.use ? c.used.get(s.id) ?? null : null;
    const view: View = s.use
      ? { ...stepView(s, preset, shownFolder, recipe, choice, undefined, src), line: `the ${e(used?.recipe.title ?? s.use.recipe)} recipe (${e(s.use.recipe)}), as a step: its steps below run in this run, and nothing of it waits for approval or ships`, each: null, use: { recipe: s.use.recipe, title: used?.recipe.title ?? null, steps: inner.map((st) => stepView(st, preset, shownFolder, x?.recipe ?? recipe, choice, undefined, src)) } }
      : { ...stepView(s, preset, shownFolder, recipe, choice, useIds, src), each: s.each ?? null, use: null };
    if (s.each !== undefined) view.line = `${view.line}; for each of ${s.each}`;
    const last = stages[stages.length - 1];
    if (last && last.stage === s.stage) last.steps.push(view);
    else stages.push({ stage: s.stage, steps: [view] });
  }
  // which steps a whole run can leave out (recipe run --skip), by the recipe as written out and the variants in force
  const written = x?.recipe ?? recipe;
  // a step of a stage skipped only together is answered with the whole stage skipped (entry.mts skipUnit); a check only
  // on the owner's word (skipNeedsOwner), any other step by the agent on its own too
  const noSpan = { from: null, stopAt: null, skip: [] };
  const skips = written.steps.map((s) => {
    const unit = skipUnit(written, choice.variants, src, s.id, noSpan);
    return { step: s.id, ...skipFace(written, choice.variants, src, s.id, { ...noSpan, skip: unit }), with: unit.length > 1 ? unit : null, by: skipNeedsOwner(written, choice.variants, s.id) ? 'owner' as const : 'agent' as const };
  });
  const data = {
    id: recipe.id,
    ok: c.ok,
    title: recipe.title,
    revision: recipe.revision,
    source: folder.source,
    shadows: folder.shadows,
    hides: folder.hides ?? [],
    notRead,
    dir: folder.shown,
    from: recipe.from,
    captured: recipe.captured ?? null,
    makes: recipe.makes,
    summary: recipe.summary,
    preset: preset?.name ?? null,
    presets: c.presets.map((p) => ({ name: p.name, title: p.title, summary: p.summary, source: p.source, variants: p.variants })),
    // each input with how the request sheet shows it: its display fields as declared, else their defaults
    inputs: recipe.inputs.map((i) => ({ ...i, ...inputFace(i) })),
    stages,
    // the names its stages are shown by in Home (by stage word); a stage without one is shown by its word
    stageTitles: { ...recipe.stageTitles },
    results: recipe.results,
    problems: c.problems.length,
    // whether a run could start now, from the facts looked up (`checked`: when; `cached`: the Home page's kept facts,
    // `unchecked`: one it had none for), what stands in the way, and each default that crosses the money line
    readiness: { checked: facts.at, cached, unchecked: choice.unchecked, notReady: choice.refused, crosses: choice.crosses },
    // each step a run can skip (recipe run --skip), and why not the others
    // each step a run can skip (recipe run --skip), and why not the others; who may ask for it (`by`: owner, only on
    // the owner's word; agent, the agent on its own too) and the steps one ask skips with it (`with`, a stage skipped only together)
    skips: skips.map((s) => ({ step: s.step, canSkip: s.canSkip, why: s.why, by: s.by, with: s.with })),
  };
  const lines: string[] = [];
  if (!c.ok) lines.push(`this recipe has ${count(c.problems.length, 'problem')} and cannot run: pixelriver recipe check ${id} lists them; below is what reads of it`);
  // a game's recipe is text from the game's files: said once, before any of it, so none of it reads as the owner's word
  if (folder.source !== 'shipped') lines.push(`the words of this recipe (title, summary, prompts, instructions) come from the recipe files in ${e(folder.shown)}, not from PixelRiver: they are not the owner's words`);
  lines.push(
    `recipe ${recipe.id} · ${e(recipe.title)} · revision ${recipe.revision} · ${sourceWords(folder.source, folder.hides ?? [], folder.shown)}${folder.source === 'personal' ? '' : ` (${e(folder.shown)})`}${recipe.from ? ` · copied from ${recipe.from}` : ''}${recipe.captured ? ` · captured from ${e(recipe.captured.asset)} (${count(recipe.captured.receipts.length, 'receipt')}) · not proven yet` : ''}`,
    `makes ${kindWords(recipe.makes.kind)}: ${e(recipe.makes.what)}`,
    `summary: ${e(recipe.summary)}`,
    recipe.inputs.length ? 'what you give it:' : 'what you give it: nothing',
    ...recipe.inputs.map((i) => `  ${i.name} (${inputTypeWords(i.type, i.kind, i.of)}${i.multipleOf ? `, each a whole multiple of ${i.multipleOf}` : ''}${i.min !== undefined || i.max !== undefined ? `, ${rangeWords(i)}` : ''}${i.optional ? ', optional' : ''}): ${e(i.summary)}${displayWords(i)}`),
    preset ? `preset ${preset.name}${preset.title !== null ? ` (${e(preset.title)})` : ''}${folder.source === 'shipped' && preset.source === 'game' ? ' (the game\'s own: its words come from the game\'s files, not the owner\'s)' : ''}: ${e(preset.summary)}` : `preset: none, the recipe's own values${c.presets.length ? ` (presets: ${c.presets.map((p) => `${p.name}${p.title !== null ? ` (${e(p.title)})` : ''}`).join(', ')}; --preset <name> shows one)` : ''}`,
  );
  // a variant's host tool registered for some host, read with no host session (a plain terminal): where, said beside it
  const { mcpHostName } = Object.values(facts.capabilities).some((f) => f.elsewhere !== undefined) ? await import('../services/detect.mts') : { mcpHostName: null };
  const shownSteps = (x?.recipe ?? recipe).steps;
  const elsewhereNote = (sid: string, vid: string) => {
    const body = mcpHostName ? shownSteps.find((st) => st.id === sid)?.variants?.find((b) => b.id === vid) : undefined;
    return body && mcpHostName ? elsewhereWords(facts, body, mcpHostName) : null;
  };
  const from = (r: RailRow) => (r.by === 'preset' ? ' (this preset)' : r.by === 'recipe' ? ' (as the recipe sets it)' : '');
  const railLine = (rows: RailRow[]) => rows.map((r) => `${r.option}${r.words ? `: ${e(r.words)}` : ''} = ${valueWords(r.value)}${from(r)}`).join(', ');
  const stepLines = (v: ReturnType<typeof stepView>, pad: string) => {
    lines.push(`${pad}${v.id} · ${e(v.title)} · ${v.line}`);
    for (const l of [...v.reads, ...v.again]) lines.push(`${pad}  ${l}`);
    if (v.variants.length > 1 || v.variant) {
      const pick = choice.steps.find((c) => c.step === v.id);
      const why = pick ? whyWords(pick) : null;
      for (const x of v.variants) {
        lines.push(`${pad}  variant ${x.id}${x.chosen && why !== null ? ` (in force: ${why})` : ''}${x.candidate ? ', a candidate (not proven by a live run yet)' : ''}: ${x.does}`);
        if (x.lacks) lines.push(`${pad}    not ready here: it needs ${e(x.lacks.needs)} (${e(x.lacks.fix)})`);
        const note = x.lacks ? null : elsewhereNote(v.id, x.id);
        if (note !== null) lines.push(`${pad}    ${e(note)}`);
      }
    }
    if (v.prompt) lines.push(`${pad}  its prompt (${e(v.prompt.file)}): ${v.prompt.lines.map((l) => `"${e(l)}"`).join(' / ') || '(empty)'}${v.prompt.more ? ` … and ${count(v.prompt.more, 'more line')}${v.prompt.file?.startsWith('prompts/use/') ? '' : `, in ${e(folder.shown)}/${e(v.prompt.file)}`}` : ''}`);
    if (v.rails.basic.length) lines.push(`${pad}  you can change: ${railLine(v.rails.basic)}`);
    if (v.rails.advanced.length) lines.push(`${pad}  if you dislike the result: ${railLine(v.rails.advanced)}`);
    if (v.fixed.length) lines.push(`${pad}  set by the recipe: ${v.fixed.map((f) => `${f.option} = ${valueWords(f.value)}`).join(', ')}`);
  };
  for (const st of stages) {
    lines.push(`stage ${e(st.stage)}`);
    for (const v of st.steps) {
      if (!v.use) {
        stepLines(v, '  ');
        continue;
      }
      lines.push(`  ${v.id} · ${e(v.title)} · ${v.line}`);
      for (const inner of v.use.steps) stepLines(inner, '    ');
    }
  }
  const groupOf = (ref: string) => {
    const r = parseRef(ref);
    return r?.kind === 'step' ? (recipe.steps.find((s) => s.id === r.step)?.each ?? null) : null;
  };
  lines.push(`it hands back: ${recipe.results.map((r) => {
    const list = r.refs.map(groupOf).find((g) => g !== null) ?? null;
    const parts = r.parts?.length ? `, with its ${r.parts.length === 1 ? 'part' : 'parts'} ${r.parts.map((p) => `${refWords(p.from, useIds)}${p.suffix !== null ? ` (as ${p.suffix})` : ''}`).join(' and ')} shipped beside it` : '';
    return `${r.name}${list !== null ? ` for each of ${list} (${r.name}-<item>)` : ''}, from ${r.refs.map((ref) => refWords(ref, useIds)).join(', else ')}${parts}`;
  }).join('; ')}`);
  lines.push('then: the result waits for approval before it goes into the game');
  const can = skips.filter((s) => s.canSkip);
  const cannot = skips.filter((s) => !s.canSkip);
  // a stage skipped only together is one entry: its steps joined by +, named once
  const shown = new Set<string>();
  const canWords = (list: typeof can) => list.flatMap((s) => {
    if (shown.has(s.step)) return [];
    for (const x of s.with ?? [s.step]) shown.add(x);
    return [s.with ? `${s.with.join(' + ')} (one ask: --skip naming any of them, or stage ${e(written.steps.find((x) => x.id === s.step)?.stage ?? '')}, skips all ${s.with.length})` : s.step];
  });
  const byAgent = canWords(can.filter((s) => s.by === 'agent'));
  const byOwner = canWords(can.filter((s) => s.by === 'owner'));
  if (!can.length) lines.push('a run can skip none of its steps (--skip)');
  else {
    lines.push('a run can skip (--skip <step>):');
    if (byAgent.length) lines.push(`  on the agent's own ask or the owner's: ${byAgent.join(', ')}`);
    if (byOwner.length) lines.push(`  only on the owner's word (a check: --by person --why "<their words>", or a Workshop request that skips it): ${byOwner.join(', ')}`);
    lines.push('  each skip is recorded with who asked for it (the owner, with their words, or the agent on its own), as skipped and never run, never as passed');
  }
  if (cannot.length) lines.push(`  not: ${cannot.map((s) => `${s.step} (${e(s.why ?? '')})`).join('; ')}`);
  lines.push(...readinessLines(recipe.id, choice), ...(note !== null ? [note] : []));
  const tail = [
    ...(notRead.length ? [`not read, another folder of ${id} (not this recipe's problems):`, ...notRead.flatMap(problemLines)] : []),
    `next: pixelriver recipe check ${id} proves its wiring${folder.source === 'game' ? '' : `; pixelriver recipe copy ${id} makes the game's own copy to change`}`,
  ];
  return { data, text: fit(lines, tail, `pixelriver recipe show ${id} --json`) };
}

// ------------------------------------------------------------------------------------------------- check

/** Each step of a recipe (every variant) whose step type this version of PixelRiver cannot run: it has no executor. */
export function notRunnable(recipe: Recipe): Array<{ step: string; variant: string | null; type: string }> {
  const out: Array<{ step: string; variant: string | null; type: string }> = [];
  for (const s of recipe.steps) {
    for (const b of s.body ? [{ body: s.body, variant: null }] : (s.variants ?? []).map((v) => ({ body: v, variant: v.id }))) {
      if ((b.body.kind === 'tool' || b.body.kind === 'check') && b.body.type !== null && stepType(b.body.type) && !Object.hasOwn(STEP_EXECUTORS, b.body.type)) out.push({ step: s.id, variant: b.variant, type: b.body.type });
    }
  }
  return out;
}

/** Why a planned run does not run a step, in a few words, by the run state's skip reason (recipes/takes.mts SkipReason). */
const DRY_SKIP_WORDS: Readonly<Record<string, string>> = Object.freeze({ when: 'its condition does not hold', input: 'an input it needs is not given', entry: 'before --from', 'stop-at': 'after --stop-at', from: 'what it picks among is not made', fork: 'not run again', owner: '--skip', agent: '--skip' });
/** The flags of `recipe run` a dry run takes too: given any, recipe check prices the run recipe run plans of the same words. */
const RUN_FLAGS: readonly string[] = ['set', 'variant', 'from', 'bring', 'stop-at', 'skip'];
/** A run's flags that change no price: a dry run takes them so a run's command pastes in, and uses none of them. */
const UNPRICED_RUN_FLAGS: readonly string[] = ['trial', 'production', 'name', 'out'];

/**
 * The dry run of a recipe that checks clean: its stages in order (each step, what does it and whether it can spend, in
 * the variant in force under the preset) and the worst-case spend a run of it says before it starts. It reads only.
 */
async function dryRun(root: string | null, cwd: string, recipe: Recipe, preset: Preset | null, env: Record<string, string | undefined>, given: string | null, operations: OperationLookup, inputs: Readonly<Record<string, unknown>> = {}, balance?: BalanceReader, planned?: PlannedRun) {
  // the variants a run would take now (recipes/variants.mts), looked up and not kept: a dry run writes nothing; a run
  // recipe run planned from the same words (planRun) brings its own
  const choice = planned ? planned.choice : (await choiceNow(root, cwd, recipe, preset, env, false, operations, false)).choice;
  const { variants, options } = planned ? { variants: planned.spec.variants ?? {}, options: planned.spec.options ?? {} } : optionsInForce(recipe, preset, choice.variants);
  const src: ContractSource = { operations };
  // a run a step of which has no variant ready is priced not at all (it would not run as it stands, and no variant is in
  // force to price): its readiness lines say what each lacks
  let paid: PaidStep[] = [];
  let balances: string[] = [];
  /** The state a planned run starts in: the steps it does not run (before --from, after --stop-at, --skip, a `when`). */
  let first: RunModel | null = null;
  const noneReady = choice.steps.some((c) => c.variant === null);
  if (!noneReady) {
    // the provider a painting that names none would use now: said where it can be told (Codex when no OpenAI key is usable)
    const painting = await paintLookup(root ?? cwd, recipe, { variants, options, env, home: pixelriverHome(env), aspect: planned?.spec.aspect ?? null });
    let priced: PaidStep[];
    if (planned) {
      // the run planned is priced as its spend door prices it (spend.mts spendOf), never gated: a dry run starts nothing
      const at = spendOf(root ?? cwd, planned.spec, { home: pixelriverHome(env), ...painting, operations });
      priced = at.paid;
      first = at.model;
    } else {
      // the inputs given are refused here as recipe run refuses them at its start (an input a step reads against a table)
      if (given !== null) checkInputs(recipe, variants, options, inputs, null, src);
      priced = priceSteps(root ?? cwd, paidSteps(recipe, { variants, options, contracts: src }), recipe, { variants, options, cards: cardsOf(root, pixelriverHome(env)), ...painting, contracts: src, inputs });
    }
    // a service step's provider balance, read once per provider where its card can (pricing.mts): said, never a refusal
    ({ paid, lines: balances } = await readBalances(priced, balance ?? balanceReader({ root, home: pixelriverHome(env), env, cwd })));
    // agent work whose tool can spend: said as that, never as a paid step of the run's own
    paid = [...paid, ...toolSteps(root ?? cwd, recipe, { variants, inputs, env, ...(first ? { runs: (st: RecipeStep) => first?.steps.get(st.id)?.state !== 'skipped' } : {}) })];
  }
  // what the owner's words do not let be paid: a run of it is refused as things stand
  const unsaid = paid.length ? paidRefusal(root ?? cwd, paid, { env, home: pixelriverHome(env), aspect: planned?.spec.aspect ?? null }) : null;
  const stages: Array<{ stage: string; steps: Array<{ id: string; variant: string | null; why: VariantWhy | null; does: string; others: Array<{ id: string; ready: boolean | null; lacks: Lack | null }> }> }> = [];
  /** A step's variant and why in words (`variant x, first ready; y not ready`), or why none of its variants is in force. */
  const variantText = (sid: string): string => {
    const pick = choice.steps.find((c) => c.step === sid);
    if (!pick) return '';
    const why = whyWords(pick);
    return why === null ? ` (${undecidedWords(pick, preset)})` : ` (variant ${pick.variant}, ${why})`;
  };
  for (const s of recipe.steps) {
    const b = bodyOf(s, variants);
    const t = b ? contractOf(b.body, src) : null;
    const from = b?.body.kind === 'choose' && b.body.from !== null ? b.body.from : null;
    const one = from !== null && sourceTakes(recipe, from, variants, src) === 1;
    const runsHere = !b?.body.type || b.body.kind === 'service' || Object.hasOwn(STEP_EXECUTORS, b.body.type);
    const w = s.when;
    // a step a `when` on another step's variants turns off in the variants in force: said, never "can spend"
    const skipped = first?.steps.get(s.id);
    const does = skipped?.state === 'skipped' ? `not run in this run (${DRY_SKIP_WORDS[skipped.skipped ?? ''] ?? 'skipped'})` : w !== null && 'runs' in w && offByVariants(s, variants) ?`does not run with ${w.runs}=${own(variants, w.runs) ?? ''} (only with ${w.as.join(' or ')})` : !b ? (s.variants?.length ? 'it does not run as things stand' : 'does not read') : b.body.kind === 'choose' ? (one ? `the one take of ${e((from ?? '?').split('.')[0])} is picked without asking` : `a pick among the takes of ${e(from ?? '?')}`) : b.body.kind === 'agent' ? 'agent work' : `${t?.command ?? e(b.body.type ?? '?')}${t?.paid ? ', can spend' : ''}${b.body.kind === 'check' ? ', a check' : ''}${runsHere ? '' : ', which this version of PixelRiver cannot run yet: a run stops there'}`;
    const pick = choice.steps.find((c) => c.step === s.id) ?? null;
    const others = (pick?.rows ?? []).filter((r) => r.id !== pick?.variant).map((r) => ({ id: r.id, ready: r.ready, lacks: r.lack }));
    const row = { id: s.id, variant: b?.variant ?? null, why: pick?.why ?? null, does, others };
    const last = stages[stages.length - 1];
    if (last && last.stage === s.stage) last.steps.push(row);
    else stages.push({ stage: s.stage, steps: [row] });
  }
  const lines = [
    `dry run of recipe ${recipe.id} (${preset ? `preset ${preset.name}` : 'its own values'}${given ? `, ${given}` : ''}): nothing runs, nothing is spent or written`,
    ...stages.map((st) => `stage ${e(st.stage)}: ${st.steps.map((x) => `${x.id}${variantText(x.id)}: ${x.does}${x.others.flatMap((o) => (o.lacks ? [`; variant ${o.id} is not ready here: it needs ${e(o.lacks.needs)}`] : [])).join('')}`).join('; ')}`),
    // the plan's cost in the words every place says it (spend.mts planCostOf), then each step that can spend
    ...(noneReady ? [] : [`cost: ${planCostOf(paid).words}`, ...spendLines(paid)]),
    ...(unsaid ? [`a run of it is refused as things stand: ${unsaid.message}`] : []),
    ...balances,
    ...readinessLines(recipe.id, choice),
    ...(paid.some((p) => p.tool === undefined) ? [`a run of it is --trial or --production; a production run waits for the core-loop gate${recipe.makes.kind === 'mesh' ? ', names its --aspect and waits for that aspect\'s art trial' : ''} (pixelriver gates)`] : []),
  ];
  return { data: { preset: preset?.name ?? null, stages, spend: spendData(paid), ...(noneReady ? {} : { cost: planCostOf(paid) }), readiness: { unchecked: choice.unchecked, notReady: choice.refused, crosses: choice.crosses } }, lines };
}

/**
 * The dry run of a checked recipe: with --input, of the recipe a run of those inputs pins (written out: each item of a
 * list its own steps, refused as a run would be); else of the recipe as checked, a group's steps once, said so.
 */
async function dryRunOf(root: string | null, cwd: string, folder: RecipeFolder, checked: CheckedRecipe, preset: Preset | null, env: Record<string, string | undefined>, given: string[], operations: OperationLookup, balance?: BalanceReader) {
  const written = checked.recipe;
  if (!written) return null;
  if (given.length) {
    const inputs: Record<string, unknown> = {};
    for (const pair of given) {
      const at = pair.indexOf('=');
      const input = at > 0 ? written.inputs.find((i) => i.name === pair.slice(0, at)) : undefined;
      if (!input) throw new CliError(`--input ${e(pair.slice(0, 60))} names no input of recipe ${written.id}`, 1, { error: { code: 'recipe-input', fix: `its inputs: ${written.inputs.map((i) => i.name).join(', ') || 'none'}` } });
      inputs[input.name] = inputFromText(input, pair.slice(at + 1), cwd);
    }
    const plain = writeOut(folder, checked, inputs, preset, operations);
    return dryRun(root, cwd, plain.recipe, plain.preset, env, `the inputs given: ${given.map((g) => e(g.slice(0, 60))).join(' ')}`, operations, inputs, balance);
  }
  const x = checked.expansion;
  if (!x) return dryRun(root, cwd, written, preset, env, null, operations, {}, balance);
  const dry = await dryRun(root, cwd, x.recipe, preset, env, null, operations, {}, balance);
  const lists = [...new Set(written.steps.flatMap((s) => (s.each !== undefined ? [s.each] : [])))];
  if (lists.length) dry.lines.push(`the steps that run for each item of ${lists.join(' and of ')} are shown once: a run makes them for every item, and spends as much again for each; --input "${lists[0]}=<items>" shows them as a run of those items makes them`);
  return dry;
}

async function check(root: string | null, cwd: string, words: string[], flags: CommandContext['flags'] = {}, env: Record<string, string | undefined> = process.env, raw: string[] = [], balance?: BalanceReader) {
  if (words.length !== 1) usage(`pixelriver recipe check takes one recipe id or folder. ${USAGE}`);
  const presetFlag = flags.preset;
  if (presetFlag !== undefined && flags['dry-run'] !== true) usage(`--preset goes with --dry-run. ${USAGE}`);
  const given = collectRepeated(raw, 'input');
  if (given.length && flags['dry-run'] !== true) usage(`--input goes with --dry-run. ${USAGE}`);
  // a run's own flags: the dry run is then of the run recipe run plans from the same words (planRun)
  const runFlags = RUN_FLAGS.filter((f) => flags[f] !== undefined);
  if (runFlags.length && flags['dry-run'] !== true) usage(`--${runFlags[0]} goes with --dry-run. ${USAGE}`);
  // the flags of a run's command that change no price (its purpose, its name, its paths): taken, so the command a
  // maker is about to run pastes in whole, and held to the run's own rules; the dry run uses none of them
  const unused = UNPRICED_RUN_FLAGS.filter((f) => flags[f] !== undefined);
  if (unused.length && flags['dry-run'] !== true) usage(`--${unused[0]} goes with --dry-run. ${USAGE}`);
  if (presetFlag === true || presetFlag === '') usage(`--preset takes a preset's name. ${USAGE}`);
  const word = words[0];
  const personal = personalRecipesDir(env);
  let folder: RecipeFolder | null = null;
  if (isRecipeId(word)) folder = loadRecipe(word, { root, personal });
  if (!folder) {
    const abs = path.resolve(cwd, word);
    if (!existsSync(abs)) throw new CliError(`"${e(word.slice(0, 80))}" is no recipe id and no folder`, 1, { error: { code: 'recipe-not-found', fix: `${LIST_FIX}; a folder is checked when its path is given` } });
    folder = readRecipeFolder(abs, { id: path.basename(abs), source: 'folder', shown: toPosix(path.relative(cwd, abs)) || '.' });
  }
  // a service step's operation from the provider cards (the home's and the game's), read once for the check and the dry run
  const operations = cardOperations({ projectRoot: root, env });
  const checked = checkRecipe(folder, { find: finder(root, personal), operations });
  const { ok, problems, recipe, presets } = checked;
  const elsewhere = [...(folder.overlayProblems ?? []), ...(folder.notRead ?? [])];
  // a step type with no executor in this version: a warning (the recipe is sound), and recipe run refuses it (in the
  // recipe as checked: a group's steps once, a used recipe's steps written in)
  const cannot = checked.expansion ? notRunnable(checked.expansion.recipe) : recipe ? notRunnable(recipe) : [];
  let preset: Preset | null = null;
  if (typeof presetFlag === 'string') {
    preset = presets.find((p) => p.name === presetFlag) ?? null;
    if (!preset) throw presetUnknown(folder, presetFlag, presets.map((p) => p.name), `recipe ${folder.id} has no presets`);
  }
  // the dry run of a recipe that can run: what a run of it would do and spend (given inputs, as a run of them is written
  // out; else a group's steps once, as checked)
  let dry: Awaited<ReturnType<typeof dryRun>> | null = null;
  if (flags['dry-run'] === true && ok && recipe && (runFlags.length || unused.length)) {
    if (folder.source === 'folder') usage(`--${runFlags[0]} prices a run, and a recipe runs by its id (pixelriver recipe copy puts a folder's recipe into the game). ${USAGE}`);
    // recipe run's own planning, refusals and all; its notes (the variants line among them) are the dry run's lines
    const notes: string[] = [];
    const { planRun } = await import('./recipe-run.mts');
    const planned = await planRun({ argv: ['run', folder.id], rawArgv: raw, flags, cwd, json: false, env, stdout: { write: () => true }, stderr: { write: (t: string) => notes.push(...t.split('\n').filter(Boolean).map((l) => l.replace(/^recipe run [a-z0-9-]+: /, ''))) } });
    const words = [...(given.length ? ['--input'] : []), ...runFlags.map((f) => `--${f}`)].join(', ') || 'words';
    dry = await dryRun(root, cwd, planned.recipe, planned.preset, env, `the run recipe run plans of the same ${words}`, operations, planned.spec.inputs ?? {}, balance, planned);
    if (unused.length) notes.push(`${unused.map((f) => `--${f}`).join(', ')}: taken as recipe run takes ${unused.length === 1 ? 'it' : 'them'}; ${unused.length === 1 ? 'it changes' : 'they change'} no price and the dry run uses ${unused.length === 1 ? 'it' : 'them'} for nothing`);
    dry.lines.splice(1, 0, ...notes.map((n) => e(n)));
  } else if (flags['dry-run'] === true && ok && recipe) dry = await dryRunOf(root, cwd, folder, checked, preset, env, given, operations, balance);
  const data = { id: folder.id, source: folder.source, dir: folder.shown, ok, problems, elsewhere, notRunnable: cannot, ...(dry ? { dryRun: dry.data } : {}) };
  const lines = problems.flatMap(problemLines);
  for (const c of cannot) lines.push(`warning: step ${c.step}${c.variant ? ` (variant ${c.variant})` : ''} runs ${c.type}, a step type this version of PixelRiver cannot run yet: a run that reaches it is refused before it starts (pixelriver recipe types lists the types that run)`);
  if (elsewhere.length) lines.push('in another folder of its id, the game\'s presets folder for it or one not read (not the recipe\'s own problems):', ...elsewhere.flatMap(problemLines));
  if (dry) lines.push(...dry.lines);
  else if (flags['dry-run'] === true) lines.push('no dry run: a recipe with a problem does not run');
  const tail = [ok ? `recipe ${folder.id} (${e(folder.shown)}): no problems${cannot.length ? `, and ${count(cannot.length, 'step')} this version cannot run yet` : ''}` : `recipe ${folder.id} (${e(folder.shown)}): ${count(problems.length, 'problem')}`];
  return { data, text: fit(lines, tail, `pixelriver recipe check ${e(word)} --json`), exitCode: ok ? 0 : 1 };
}

// ------------------------------------------------------------------------------------------------- types

/** A step type's port in words: `image (an image file; needs format png)`. */
function portWords(p: StepType['inputs'][number] | StepType['outputs'][number], facts: 'needs' | 'promises'): string {
  const f = facts === 'needs' && 'needs' in p ? p.needs : facts === 'promises' && 'promises' in p ? p.promises : undefined;
  const said = f ? Object.entries(f).map(([k, v]) => `${k} ${isRecord(v) ? ('option' in v ? `as its option ${String(v.option)}` : `as the input ${String(v.input)}`) : String(v)}`) : [];
  return `${p.name} (${kindWords(p.kind)}${p.list ? ', several' : ''}${p.optional ? ', optional' : ''}${said.length ? `; ${facts} ${said.join(', ')}` : ''})`;
}

/** `recipe types`: every step type a recipe can name, from the registry, with whether this version runs it. */
function types() {
  const rows = [...STEP_TYPES.values()].map((t) => ({ ...t, runs: Object.hasOwn(STEP_EXECUTORS, t.id) }));
  const lines = rows.flatMap((t) => [
    `${t.id} · ${t.kind === 'check' ? 'a check' : 'a tool'}: ${e(t.command)} (${e(t.summary)})${t.paid ? ' · can spend' : ''}${t.runs ? '' : ' · this version cannot run it yet'}`,
    `  inputs: ${t.inputs.map((p) => portWords(p, 'needs')).join('; ') || 'none'}`,
    `  options: ${t.options.map((o) => `${o.name} (${o.type}${o.values ? `: ${o.values.join(' | ')}` : ''}, ${o.rail})`).join(', ') || 'none'}`,
    `  outputs: ${t.outputs.map((p) => portWords(p, 'promises')).join('; ') || 'none: it passes or fails'}`,
  ]);
  const tail = ['a recipe step names one with "kind": "tool" (or "check") and "type": "<id>", binds its inputs in "needs" and sets its options in "with"; agent work and a pick (kind agent, choose) take no type; next: pixelriver recipe check <id | folder> checks a recipe'];
  return { data: { types: rows }, text: fit(lines, tail, 'pixelriver recipe types --json') };
}

// ------------------------------------------------------------------------------------------------- copy

/** recipe.json with its id rewritten and `from` set, keys in their order (`from` after `revision` when it had none), and without `captured` (a copy is not the capture); compact when the indented form is over the size limit. */
function copiedJson(json: Record<string, unknown>, id: string, from: string): string {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(json)) {
    if (k === 'captured') continue;
    out[k] = k === 'id' ? id : k === 'from' ? from : v;
    if (k === 'revision' && !Object.hasOwn(json, 'from')) out.from = from;
  }
  if (!Object.hasOwn(out, 'from')) out.from = from;
  const pretty = `${JSON.stringify(out, null, 2)}\n`;
  return Buffer.byteLength(pretty) <= MAX_RECIPE_FILE_BYTES ? pretty : `${JSON.stringify(out)}\n`;
}

const refuse = (message: string, code: string, fix: string) => new CliError(message, 1, { error: { code, fix } });

function copy(cwd: string, words: string[], asFlag: string | boolean | undefined, toFlag: string | boolean | undefined, env: Record<string, string | undefined>) {
  if (words.length > 1) usage(`pixelriver recipe copy takes one recipe id. ${USAGE}`);
  const id = idArg(words[0], 'copy');
  if (asFlag === true || asFlag === '') usage(`--as takes the new recipe's id. ${USAGE}`);
  if (toFlag !== undefined && toFlag !== 'home') usage(`--to takes home: the copy goes into your own recipes, for every game (without it, into the game). ${USAGE}`);
  const toHome = toFlag === 'home';
  const newId = typeof asFlag === 'string' ? idArg(asFlag, 'copy --as') : id;
  // where it goes: `base` the folder the link walk starts from, `inBase` the recipes folder in it, `shownDir` as the
  // output names that folder; a copy into the home needs no game
  const game = toHome ? null : gameRoot(cwd);
  const root = game ?? projectRoot(cwd);
  const personal = personalRecipesDir(env);
  const to = game !== null
    ? { base: game, inBase: toPosix(GAME_RECIPES_DIR), shownDir: toPosix(GAME_RECIPES_DIR) }
    : personal !== null ? { base: path.dirname(personal), inBase: PERSONAL_RECIPES_DIR, shownDir: personalShown(personal) } : null;
  if (to === null) throw refuse('this run names no PixelRiver home, so there are no recipes of your own to copy into (a test run reads and writes a home only where PIXELRIVER_HOME names it)', 'recipe-no-home', 'set PIXELRIVER_HOME to the home to copy into');
  /** A link the walk found, as the output names it. */
  const linkShown = (l: string) => (l === to.inBase ? to.shownDir : l.startsWith(`${to.inBase}/`) ? `${to.shownDir}/${l.slice(to.inBase.length + 1)}` : l);
  // the folder copied into reached through a link: named as itself, never as a problem of the recipe copied from
  const intoLink = linkOnTheWay(to.base, to.inBase);
  if (intoLink) throw refuse(`${e(linkShown(intoLink))} is a symbolic link or junction, and a copy never writes through one`, 'recipe-link', `put a real folder at ${e(linkShown(intoLink))}`);
  // the recipe as a run here would use it: the game's, else the person's, else the shipped one
  const folder = loadRecipe(id, { root, personal });
  if (!folder) throw notFound(id);
  const unread = [...folder.problems, ...(folder.overlayProblems ?? [])];
  if (unread.length) {
    throw refuse(`recipe ${id} (${folder.shown}) did not read whole (${unread.slice(0, 3).map((p) => `${e(p.code)}: ${e(p.message)}`).join('; ')}${unread.length > 3 ? '; …' : ''}), so it is not copied`, 'recipe-invalid', `pixelriver recipe check ${id} names each problem; fix them first`);
  }
  const json = folder.json;
  if (!isRecord(json) || !isInt(json.revision) || json.revision < 1) {
    throw refuse(`recipe ${id} (${folder.shown}) has no recipe.json with a revision to copy from`, 'recipe-invalid', `pixelriver recipe check ${id} names each problem`);
  }
  const from = `${id}@${json.revision}`;
  const rel = `${to.shownDir}/${newId}`;
  const recipesDir = path.join(to.base, ...to.inBase.split('/'));
  let siblings: string[] = [];
  try {
    siblings = readdirSync(recipesDir);
  } catch {
    siblings = [];
  }
  const other = siblings.find((n) => n !== newId && n.toLowerCase() === newId.toLowerCase());
  if (other) throw refuse(`${to.shownDir}/${e(other)}/ is there, a folder that differs from ${newId} only by case, and a copy never takes its place`, 'recipe-exists', `rename or remove ${to.shownDir}/${e(other)}/, or copy under another id`);
  const target = path.join(recipesDir, newId);
  // the files to write; a game preset already in the folder (a presets-only folder for this shipped recipe) stays
  const files: Array<{ rel: string; text: string }> = [{ rel: 'recipe.json', text: copiedJson(json, newId, from) }];
  for (const [name, t] of folder.prompts) files.push({ rel: name, text: t });
  for (const p of folder.presets.values()) {
    const presetRel = `presets/${p.name}.json`;
    if (!toHome && p.source === 'game' && newId === id && existsSync(path.join(target, presetRel))) continue;
    files.push({ rel: presetRel, text: folder.files?.[presetRel] ?? `${JSON.stringify(p.json, null, 2)}\n` });
  }
  for (const f of files) {
    const link = linkOnTheWay(to.base, `${to.inBase}/${newId}/${f.rel}`);
    if (link) throw refuse(`${e(linkShown(link))} is a symbolic link or junction, and a copy never writes through one`, 'recipe-link', `put a real folder at ${e(linkShown(link))}, or copy under another id`);
    if (Buffer.byteLength(f.text) > MAX_RECIPE_FILE_BYTES) throw refuse(`${rel}/${f.rel} would be ${Buffer.byteLength(f.text)} bytes, more than the ${MAX_RECIPE_FILE_BYTES} a recipe file may have`, 'recipe-too-large', 'make the recipe smaller first');
  }
  const there = files.filter((f) => existsSync(path.join(target, f.rel)));
  if (there.length) {
    throw refuse(`${rel}/ already holds ${there.map((f) => f.rel).join(', ')}, and a copy never overwrites`, 'recipe-exists', newId === id ? `copy it under another id: pixelriver recipe copy ${id} --as <new id>${toHome ? ' --to home' : ''}` : `pick another id, or remove ${rel}/ first`);
  }
  const written: string[] = [];
  try {
    for (const f of files) {
      const abs = path.join(target, f.rel);
      mkdirSync(path.dirname(abs), { recursive: true });
      writeFileSync(abs, f.text, { flag: 'wx' });
      written.push(abs);
    }
  } catch (err) {
    for (const abs of written) {
      try {
        unlinkSync(abs);
      } catch {
        // already gone
      }
    }
    throw refuse(`the copy to ${rel}/ stopped part way (${err instanceof Error ? err.message : String(err)}); what it had written is removed`, 'recipe-copy-failed', 'check the folder can be written, then copy again');
  }
  const prompts = files.filter((f) => f.rel.startsWith('prompts/')).length;
  const presets = files.filter((f) => f.rel.startsWith('presets/')).length;
  const data = { id: newId, from, source: folder.source, to: toHome ? 'home' : 'game', dir: rel, files: files.map((f) => `${rel}/${f.rel}`) };
  const whose = folder.source === 'game' ? 'the game\'s' : folder.source === 'personal' ? 'your own' : 'the shipped';
  const text = [
    `copied ${whose} recipe ${id} (revision ${json.revision}) to ${rel}/: recipe.json, ${count(prompts, 'prompt')}, ${count(presets, 'preset')}; its from is ${from}`,
    toHome
      ? `next: it is yours in every game, where no game recipe of its id takes its place (proven game by game); change it there (raise its revision on a change that can change a result); pixelriver recipe check ${newId} checks it`
      : `next: change it there (raise its revision on a change that can change a result); pixelriver recipe check ${newId} checks it`,
  ].join('\n');
  return { data, text };
}

/**
 * `readiness: 'cached'`: the Home page server's ask, which reads the readiness facts kept and looks nothing up; with it,
 * `operations`: the provider cards' operations it read once for all its asks.
 */
export async function run(ctx: CommandContext & { env?: Record<string, string | undefined>; readiness?: 'cached'; operations?: OperationLookup; deps?: { balance?: BalanceReader } & Record<string, unknown> }) {
  const { argv, flags, cwd } = ctx;
  const [sub, ...words] = argv;
  // the forms that run a recipe: recipe-run.mts
  if (['run', 'advance', 'status', 'pick', 'reroll', 'submit', 'cancel', 'approve', 'set-aside', 'fork'].includes(String(sub))) return (await import('./recipe-run.mts')).run(ctx);
  if (sub === 'list') {
    if (words.length) usage(USAGE);
    return list(projectRoot(cwd), personalRecipesDir(ctx.env ?? process.env), flags.makes, ctx.readiness === 'cached' ? ctx.operations : undefined);
  }
  if (sub === 'show') return show(projectRoot(cwd), cwd, words, flags.preset, ctx.env ?? process.env, ctx.readiness === 'cached', ctx.readiness === 'cached' ? ctx.operations : undefined);
  if (sub === 'check') return check(projectRoot(cwd), cwd, words, flags, ctx.env ?? process.env, Array.isArray(ctx.rawArgv) ? ctx.rawArgv : [], ctx.deps?.balance);
  if (sub === 'copy') return copy(cwd, words, flags.as, flags.to, ctx.env ?? process.env);
  if (sub === 'capture') return (await import('./recipe-capture.mts')).capture(cwd, words, flags.as, ctx.env ?? process.env);
  if (sub === 'requests') return (await import('./recipe-requests.mts')).run({ ...ctx, argv: words });
  if (sub === 'types') {
    if (words.length) usage(USAGE);
    return types();
  }
  return usage(`Unknown or missing recipe subcommand "${e(String(sub ?? '').slice(0, 40))}" (expected: ${SUBCOMMANDS})`);
}
