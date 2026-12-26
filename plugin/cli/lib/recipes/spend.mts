// What a recipe run can spend, said before it starts, and the gate a run that spends passes.
//   - The worst case per paid step (a step whose type can spend, in the variant in force, that the run can run: its
//     first state, firstModel, says which it skips, and before a run a `when` on variants not in force skips one too): its takes times its tries (1 + its retry's max). A type that makes
//     several takes in one call (its `count` option) makes them in one call per try; any other makes one call per take;
//     Codex runs once per picture, on the person's Codex plan, and spends no money. A re-roll is the agent's own later
//     choice and is not in it.
//   - An image step is an edit (a reference image sent with the prompt) only when its `ref` input has a reference that
//     resolves in the run's first state (a recipe input given, a step that runs, a file brought for it); else it is a
//     generation. Before a run (the dry run) a `ref` bound only to optional recipe inputs depends on them: priced as a
//     generation, with what a reference would change said.
//   - What a picture costs comes from the card of the provider that will be used, in the provider's own units, where the
//     capability has a cost table that prices it (times the pictures); else the words say the number of calls and that
//     the cost is not known in advance. A figure is never invented.
//   - A service step is priced by its card's cost table on its creates as the run renders them (recipes/pricing.mts),
//     in the provider's units; its provider's balance is read by the commands that make or plan a run, never here.
//   - spendDoor is the one door every maker of a run passes (`recipe run`, a fork); the stepper refuses on its own to
//     start a paid step of a run whose header has no purpose.
//   - A run or an attempt that would pay for something the owner's words do not allow (services/paid-words.mts, the rule
//     every paid call follows) is refused before it starts, a trial included (paidRefusal).
//   - A run with a paid step says what it is: a trial (a trial piece, a bake-off candidate, an aspect's first
//     representative) or production. A production run is refused while the core-loop gate is not open, read as
//     `pixelriver gates` reads it (gateStates: a hands-off build the owner did not grant on this machine opens nothing).
//     A run with no paid step is never gated.
import { gateStates } from '../gates.mts';
import { accountImageProvider } from '../image-choice.mts';
import { codexBillsKey, codexStatus, DEFAULT_IMAGE_SIZE, gameImageProvider, imageChoiceError, paidPicture, paidPictureError, pictureMaker, projectImageProvider, unnamedImageProvider } from '../image.mts';
import { CliError, count } from '../output.mts';
import { findCapability, loadCards } from '../services/cards.mts';
import { credentialForProvider, readCredentials } from '../services/credentials.mts';
import { pixelriverHome } from '../services/home.mts';
import { canBill, CODEX, paidCallError, paidWordsFor } from '../services/paid-words.mts';
import { resolveSource } from '../commands/provenance.mts';
import { noteRates, tablePrice } from '../services/pricing.mts';
import { callShape, readSpend } from '../services/ledger.mts';
import type { CallShape } from '../services/ledger.mts';
import { field, isRecord } from '../guards.mts';
import { agentToolOf, askedSkips, bodyOf, dict, own, pinnedRecipe, RECEIPT_SCHEMA, recipeHash, takesInForce, typesUsed } from './run-header.mts';
import type { RecipeRunHeader } from './run-header.mts';
import type { Preset, Recipe, RecipeStep } from './recipe-file.mts';
import type { RecipeRunSpec } from './receipts.mts';
import { stepType } from './step-types.mts';
import { cardOperations, contractOf, isServiceContract, serviceOf } from './contracts.mts';
import type { ContractSource, OperationLookup } from './contracts.mts';
import { LATER, quoteOperation, quoteWords } from './pricing.mts';
import type { StepQuote } from './pricing.mts';
import { findRecipes, parseRef, personalRecipesDir, resultRefs } from './recipe-file.mts';
import { chooseSource, runModel, throughRef } from './takes.mts';
import type { RunModel } from './takes.mts';
import type { ReuseEvent } from './forks.mts';

/** What one picture of a paid step costs by its provider's card, in its own units, with where the figure comes from. */
export type CallPrice = { credits?: number; usd?: number; basis: string };
/** A paid step's worst case. */
export type PaidStep = {
  step: string; stepType: string; command: string;
  /**
   * The takes asked for, the tries (1 + the retry's max), the calls they come to at most (a type that makes several
   * takes in one call: one a try; Codex: one run a picture), the pictures (takes times tries).
   */
  takes: number; tries: number; calls: number; pictures: number;
  /** What a call is: a paid request, or a Codex run (on the person's Codex plan: it spends no money). */
  unit: 'call' | 'codex run';
  /**
   * A Codex run only because no OpenAI key is usable here and nothing names a provider: with a usable key the same step
   * is a paid OpenAI call, so it can spend (runCost).
   */
  untilKey?: true;
  /** The provider that will be used, when the options or the project say; null when it is decided at the call. */
  provider: string | null; capability: string | null;
  /** One picture's price from the provider's card, and the worst case it comes to (times the pictures); null when the card prices nothing in advance. */
  price: CallPrice | null;
  total: { credits?: number; usd?: number } | null;
  /** Why there is no price, when there is none. */
  unpriced: string | null;
  /** Why the step cannot be sent at all as things stand (an edit with no usable OpenAI key), when it cannot. */
  blocked?: string;
  /**
   * A painting that names no provider while an OpenAI key and Codex can both paint and the user has not chosen which
   * (unnamed `ask`): priced as the paid one; the spend door refuses the run until they choose (image-provider-unset).
   */
  choose?: true;
  /** With `choose`: Codex is signed in with an API key, so it is paid too. */
  codexKey?: true;
  /** A picture only the owner's OpenAI key can make, with no words of theirs that let it pay: the spend door refuses the run (paid-picture-unapproved). */
  unpaid?: true;
  /** A service step's price from its card's cost table on the create as the run renders it (recipes/pricing.mts), with its provider's balance once read. */
  quote?: StepQuote;
  /**
   * Agent work whose tool can spend (toolSteps): the tool as the run names it. The run starts no paid step for it; the
   * spend door still holds the run to the refusals of a run that can spend (spendRefusal), and each call the tool makes
   * is priced where it is made.
   */
  tool?: string;
  /** Agent work whose tool makes 3D models (its capability is a 3d-gen or provides 3d-model): the art-trial gate counts it as a mesh. */
  mesh?: true;
  /**
   * Where the card prices a picture only by the token (so the cost is not known in advance): what one picture of a call
   * like it last cost, else of the nearest with what differs, from the game's spend ledger (lastCharged), said beside "not
   * known in advance", never as a bound.
   */
  lastTime?: LastCharged;
  /** The call that figure is read for (askedCall): its key, said with it. */
  asked?: CallAsked;
  /** A step priced in credits whose card states no one price of a credit for every plan: why (its `cost.creditMoney`), said once a provider. */
  creditMoney?: string;
};
/**
 * What one picture of a call last cost by the spend ledger: its dollars (the line's figure over its pictures), when, the
 * model the call named; `same` when it is a call like the one asked (its key: the provider, generation or edit, the model
 * where the step names one, and its shape: CallShape), else the nearest one and what differs (`differs`, in words).
 */
export type LastCharged = { usd: number; at: string; model: string | null; estimated: boolean; same: boolean; differs: string[] };
/** A picture call as a step will send it: an edit or a generation, the model it names (null: the provider picks), and its shape (a field left out where it is not known before the run). */
export type CallAsked = { edit: boolean; model: string | null; shape: CallShape };

/** A shape's fields in words, in one order: "1536x512, quality high, 2 asked, 1 input picture, 6 frames". */
const SHAPE_WORDS: ReadonlyArray<[keyof CallShape, (v: string | number) => string]> = [
  ['size', (v) => String(v)], ['quality', (v) => `quality ${v}`], ['asked', (v) => `${v} asked`],
  ['inputs', (v) => count(Number(v), 'input picture')], ['frames', (v) => count(Number(v), 'frame')],
];
/** A shape field a call did not give, in words ("no frames"). */
const NONE_WORDS: Readonly<Record<keyof CallShape, string>> = { size: 'size', quality: 'quality', asked: 'count asked', inputs: 'input pictures', frames: 'frames' };
/** A call in words: an edit or a generation, then its shape. */
export const callWords = (edit: boolean, shape: CallShape): string => [edit ? 'an edit' : 'a generation', ...SHAPE_WORDS.flatMap(([k, say]) => (shape[k] !== undefined && !(k === 'inputs' && shape[k] === 0) ? [say(shape[k])] : []))].join(', ');

/**
 * What one picture of a call like `asked` last cost, from the game's spend ledger (`.pixelriver/spend.jsonl`): the newest
 * line of the provider's picture calls (generations and edits) that answered and was charged whose key is the asked one
 * (`same`): generation or edit, the model where the step names one, and every field of its shape; a line written before
 * calls kept their shape is never the same. With none, the nearest: the line with the fewest differences (the newest of
 * those), and each difference in words. Its dollars are over the pictures it made (its usage's `count`, else one). Null
 * when the ledger has no charged picture call of the provider.
 */
export function lastCharged(root: string, provider: string, asked: CallAsked): LastCharged | null {
  const paths = new Map([['/v1/images/generations', false], ['/v1/images/edits', true]]);
  const rows = readSpend(root).filter((r) => r.provider === provider && typeof r.path === 'string' && paths.has(r.path) && typeof r.status === 'number' && r.status >= 200 && r.status < 300 && typeof r.usd === 'number' && r.usd > 0);
  if (!rows.length) return null;
  const scored = rows.map((row, i) => {
    const usage: unknown = row.usage;
    const model = isRecord(usage) && typeof usage.model === 'string' ? usage.model : null;
    const shape = callShape(row.call);
    const edit = paths.get(String(row.path)) === true;
    const differs: string[] = [];
    if (edit !== asked.edit) differs.push(edit ? 'an edit, not a generation' : 'a generation, not an edit');
    if (asked.model !== null && model !== asked.model) differs.push(`model ${model ?? 'not recorded'}`);
    if (!shape) differs.push('its size and pictures not recorded');
    else for (const [k, say] of SHAPE_WORDS) {
      const a = asked.shape[k];
      const b = shape[k];
      if (a !== b) differs.push(b === undefined ? `no ${NONE_WORDS[k]}` : k === 'size' ? `size ${b}` : say(b));
    }
    return { row, i, model, differs };
  });
  const best = scored.reduce((a, b) => (b.differs.length < a.differs.length || (b.differs.length === a.differs.length && b.i > a.i) ? b : a));
  const usage: unknown = best.row.usage;
  const n = isRecord(usage) && typeof usage.count === 'number' && usage.count >= 1 ? usage.count : 1;
  return { usd: round(Number(best.row.usd) / n), at: typeof best.row.at === 'string' ? best.row.at : '', model: best.model, estimated: best.row.estimated === true, same: best.differs.length === 0, differs: best.differs };
}

/**
 * The options in force, from the recipe and a preset (what a run pins before --set), in the variants decided
 * (recipes/variants.mts chooseVariants).
 */
export function optionsInForce(recipe: Recipe, preset: Preset | null, variants: Readonly<Record<string, string>>): { variants: Readonly<Record<string, string>>; options: Record<string, Record<string, unknown>> } {
  const options: Record<string, Record<string, unknown>> = {};
  for (const s of recipe.steps) {
    const b = bodyOf(s, variants);
    if (!b || (b.body.kind !== 'tool' && b.body.kind !== 'check' && b.body.kind !== 'service')) continue;
    const set: Record<string, unknown> = { ...b.body.with };
    for (const [k, v] of Object.entries(preset?.set ?? {})) if (k.startsWith(`${s.id}.`)) set[k.slice(s.id.length + 1)] = v;
    options[s.id] = set;
  }
  return { variants, options };
}

/**
 * The paid steps of a run, in recipe order, each with its worst case: the steps `runs` keeps (all, by default) whose
 * type in the variant in force can spend (a service step: its paid operation, read where `contracts` says, through its
 * card). Provider and price are left for priceSteps.
 */
export function paidSteps(recipe: Recipe, { variants, options, runs = () => true, contracts = {}, takes: asked }: { variants: Readonly<Record<string, string>>; options: Readonly<Record<string, Readonly<Record<string, unknown>>>>; runs?: (step: RecipeStep) => boolean; contracts?: ContractSource; takes?: Readonly<Record<string, number>> }): PaidStep[] {
  const out: PaidStep[] = [];
  for (const s of recipe.steps) {
    const b = bodyOf(s, variants);
    const type = b ? contractOf(b.body, contracts) : null;
    // a step whose `when` names variants of another step that are not in force never runs in these variants
    const off = s.when !== null && 'runs' in s.when && !s.when.as.includes(own(variants, s.when.runs) ?? '');
    if (!b || !type?.paid || off || !runs(s)) continue;
    const service = isServiceContract(type) ? type.service : null;
    const takes = takesInForce(b.body, asked, s.id) ?? 1;
    const tries = 1 + (b.body.retry?.max ?? 0);
    const calls = tries * (type.count !== undefined ? 1 : takes);
    const opts = own(options, s.id) ?? {};
    // a provider named by a literal option (a reference is known only when the run starts)
    const named = type.id === 'image' ? opts.provider : opts.target;
    out.push({ step: s.id, stepType: type.id, command: type.command, takes, tries, calls, pictures: takes * tries, unit: 'call', provider: service ? service.card : typeof named === 'string' && !named.startsWith('$') ? named : null, capability: service ? service.capability : null, price: null, total: null, unpriced: null });
  }
  return out;
}

/** The provider cards a price is read from (loadCards's, or a test's). */
type Cards = Pick<ReturnType<typeof loadCards>, 'providers'>;

/**
 * What a command looks up before a run that paints, for the paid image steps of the recipe in the variants and options in
 * force: whether Codex bills an API key (asked where a step may go to it), and the provider a generation that names none
 * would use now (image.mts unnamedImageProvider), only when a step names none or OpenAI and the project names none.
 */
export async function paintLookup(root: string, recipe: Recipe, { variants, options, env, home, aspect }: { variants: Readonly<Record<string, string>>; options: Readonly<Record<string, Readonly<Record<string, unknown>>>>; env: Record<string, string | undefined>; home: string; aspect?: string | null }): Promise<Painting> {
  const paints = paidSteps(recipe, { variants, options }).filter((p) => p.stepType === 'image');
  if (!paints.length) return {};
  const codexKey = paints.some((p) => p.provider !== 'openai') && codexStatus({ env, cwd: root }).usable && await codexBillsKey({ env, cwd: root });
  const key = codexKey ? { codexKey: true as const } : {};
  try {
    if (!paints.some((p) => p.provider !== 'codex') || gameImageProvider(root, { env, home }) !== undefined) return key;
  } catch {
    return key;
  }
  return { ...key, unnamed: await unnamedImageProvider({ root, home, env, codexKey, aspect }) };
}
/** What a command looked up about painting (paintLookup): `unnamed`, and whether Codex bills an API key for each picture (`codexKey`). */
export type Painting = { unnamed?: UnnamedImage; codexKey?: boolean };
/**
 * The provider a generation that names none would use now: `openai`, `codex`, `ask` (both can, and the user has not
 * chosen), `account` (the user chose Codex for every game: priced as if the project named it), `codex-unpaid` and
 * `unpaid` (a key is usable and the owner's words do not let it pay: Codex makes it, or nothing can), null (neither can
 * be told), undefined (not looked up). image.mts pictureMaker is the rule.
 */
export type UnnamedImage = 'openai' | 'codex' | 'account' | 'ask' | 'codex-unpaid' | 'unpaid' | null | undefined;
/**
 * The same (paintLookup), for a page that looks nothing up: what is usable read from the image facts kept (variants.mts
 * ReadyFacts), what the game, the user and the owner's words say read now, by the rule a run follows (pictureMaker).
 */
export function paintKept(root: string, facts: { at: string | null; image: { openai: boolean; codex: boolean; codexKey?: boolean } | null }, env: Readonly<Record<string, string | undefined>> = process.env): Painting {
  const account = { env: { ...env } };
  const image = facts.at === null ? null : facts.image;
  const key = image?.codexKey ? { codexKey: true as const } : {};
  try {
    if (gameImageProvider(root, account) !== undefined) return key;
    if (accountImageProvider(account) === 'codex') return { ...key, unnamed: 'account' };
    if (!image) return {};
    const maker = pictureMaker(root, image, account);
    return { ...key, unnamed: maker === 'codex' && image.openai ? 'codex-unpaid' : maker };
  } catch {
    // a choice that cannot be read: the picture refuses it itself
    return key;
  }
}

/**
 * Whether an image step sends a reference, read before a run from what its `ref` is bound to: `edit` when a binding does
 * not hang on optional recipe inputs alone, `maybe` when only optional inputs would give one, `none` when nothing is
 * bound. An edit goes to OpenAI: Codex takes no reference image.
 */
export function imageRef(needs: Readonly<Record<string, readonly string[]>>, recipe: { inputs: ReadonlyArray<{ name: string; optional?: boolean }> }): { kind: 'edit' | 'maybe' | 'none'; bound: readonly string[] } {
  const bound = Object.hasOwn(needs, 'ref') ? needs.ref : [];
  if (!bound.length) return { kind: 'none', bound };
  const optionalOnly = bound.every((r) => r.startsWith('$input.') && recipe.inputs.find((i) => `$input.${i.name}` === r)?.optional === true);
  return { kind: optionalOnly ? 'maybe' : 'edit', bound };
}

/**
 * Each paid step with the provider that will be used and one call's price from that provider's card: for `image`, the
 * provider the options name, else the project's services.imageProvider, else (`unnamed`, looked up before the call) the
 * one a generation would use now: OpenAI with a usable key, else Codex; an edit always goes to OpenAI. Where it cannot be
 * told, OpenAI or Codex. Codex runs once per picture and spends no money, so a Codex step counts its runs and is never
 * priced; signed in with an API key (`codexKey`) each run is a paid call. The price is one picture's (the capability's
 * cost table on the call's path, with a body asking for one), times the pictures, when the table has a row for it. A
 * service step (its operation read where `contracts` says) is priced by its card's cost table on its creates as the run
 * renders them (recipes/pricing.mts), an option bound to a recipe input by `inputs` where given. Any other paid type is
 * priced at the call.
 */
export function priceSteps(root: string, steps: PaidStep[], recipe: Recipe, { variants, options, cards, refs, unnamed, codexKey = false, contracts, inputs = {} }: { variants: Readonly<Record<string, string>>; options: Readonly<Record<string, Readonly<Record<string, unknown>>>>; cards: () => Cards | null; refs?: (step: string) => boolean; contracts?: ContractSource; inputs?: Readonly<Record<string, unknown>> } & Painting): PaidStep[] {
  let loaded: Cards | null | undefined;
  const cardsNow = () => (loaded === undefined ? (loaded = cards()) : loaded);
  return steps.map((p) => {
    if (p.stepType !== 'image') {
      const s = recipe.steps.find((x) => x.id === p.step);
      const b = s ? bodyOf(s, variants) : null;
      const svc = b && contracts ? serviceOf(b.body, contracts) : null;
      if (!svc) return { ...p, unpriced: 'its provider is known only when the call is made' };
      const c = cardsNow();
      const found = c ? findCapability(c, svc.service.capability) : null;
      const quote = quoteOperation({
        provider: svc.service.card, operation: svc.service.operation, cost: field(found?.capability, 'cost') ?? null,
        values: valuesInForce(own(options, p.step) ?? {}, inputs), takes: p.takes, tries: p.tries,
        ...(c ? {} : { unread: 'the provider cards could not be read' }),
      });
      const cost = found?.capability.cost ?? null;
      if (!quote.known || quote.units === undefined || quote.perCall === undefined || quote.amount === undefined) return { ...p, unpriced: `${quote.why ?? 'the card does not price it'}${ceilingWords(cost)}`, quote };
      // credits with no one price for every plan: said without dollars, and why (once a provider: spendLines)
      const money = quote.units === 'credits' && quote.money === undefined && typeof cost?.creditMoney === 'string' ? { creditMoney: cost.creditMoney } : {};
      return { ...p, price: { [quote.units]: quote.perCall, basis: quote.basis ?? '' }, total: { [quote.units]: quote.amount }, unpriced: null, quote, ...money };
    }
    let provider = p.provider;
    if (provider === null) {
      try {
        // looked up only where the game names none, or a key that may not pay (gameImageProvider)
        provider = unnamed === undefined ? projectImageProvider(root) ?? null : unnamed === 'account' ? 'codex' : null;
      } catch {
        provider = null;
      }
    }
    const s = recipe.steps.find((x) => x.id === p.step);
    const b = s ? bodyOf(s, variants) : null;
    // an edit when a reference resolves (the run's first state says), else a generation; before a run, a `ref` bound only
    // to optional recipe inputs depends on them (`maybe`)
    const sent = imageRef(b ? b.body.needs : {}, recipe);
    const bound = sent.bound;
    const edit = refs ? refs(p.step) : sent.kind === 'edit';
    const maybe = !refs && sent.kind === 'maybe';
    // no provider named: an edit goes to OpenAI, which needs a key: where none is usable here (a generation would go to
    // Codex), the step cannot be sent and the run would stop there
    if (provider === null && edit && unnamed === 'codex') return { ...p, provider: null, capability: 'openai.image-edit', unpriced: null, blocked: 'it is an edit (a reference image is sent), which needs an OpenAI key, and no OpenAI key is usable here: the run would stop at this step, after what the steps before it spent' };
    // only a key can make it, and the owner's words do not let it pay: the spend door refuses the run
    const keyOnly = provider === 'openai' || (provider === null && (edit || unnamed === 'unpaid'));
    if (keyOnly && (unnamed === 'unpaid' || unnamed === 'codex-unpaid')) {
      const byCodex = codexKey && provider === null && !edit;
      return { ...p, provider: byCodex ? 'codex' : 'openai', capability: byCodex ? 'codex-native-image.cli' : edit ? 'openai.image-edit' : 'openai.image-gen', unpriced: null, unpaid: true, blocked: `it would be paid with ${byCodex ? 'the API key Codex is signed in with' : "the owner's OpenAI key"}, and no words of theirs on record allow that: the run is refused` };
    }
    // a generation goes to the one it would use now, where that was told; one the user has still to choose (`ask`, the
    // run is refused until they do) is priced as the paid one
    const told = provider === null ? (edit || unnamed === 'ask' || unnamed === 'openai' ? 'openai' : unnamed === 'codex' || unnamed === 'codex-unpaid' ? 'codex' : null) : null;
    // that painting waits for the user's choice: the spend door refuses the run until they make it
    const step: PaidStep = provider === null && unnamed === 'ask' ? { ...p, choose: true, ...(codexKey ? { codexKey: true as const } : {}) } : p;
    if (told !== null) provider = told;
    const codex = provider === 'codex';
    const capability = codex ? 'codex-native-image.cli' : edit ? 'openai.image-edit' : 'openai.image-gen';
    const card = codex ? 'codex-native-image' : 'openai';
    const shown = provider ?? 'openai (or codex when no OpenAI key is usable)';
    const ifRef = maybe ? `; given a reference image (${bound.map((r) => r.slice(7)).join(' or ')}), ${codex && told === null ? 'Codex takes none, so the step is refused before anything is sent' : codex ? 'it is an openai.image-edit call instead, which needs a usable OpenAI key' : 'it is an openai.image-edit call instead'}` : '';
    const why = told === 'codex' ? `${unnamed === 'codex-unpaid' ? 'the owner\'s words do not let the OpenAI key pay' : 'no OpenAI key is usable here'} and no provider is named, so Codex's built-in images paint: ` : '';
    if (codex && codexKey && !edit) return { ...step, provider: shown, capability, calls: p.pictures, unpriced: `Codex is signed in with an API key, which pays for each picture${ifRef}` };
    if (codex) return { ...step, provider: shown, capability, unit: 'codex run' as const, calls: p.pictures, ...(told === 'codex' ? { untilKey: true as const } : {}), unpriced:edit ? 'Codex takes no reference image, so this step is refused before anything is sent' : `${why}Codex runs on your Codex plan and spends no money${ifRef}` };
    const c = cardsNow();
    if (!c) return { ...step, provider: shown, capability, unpriced: `the provider cards could not be read` };
    const found = findCapability(c, capability);
    const table = field(field(found?.capability, 'cost'), 'table');
    if (found && !Array.isArray(table)) {
      const noted = notedPrice(field(field(found.capability, 'cost'), 'note'), card, capability);
      if ('usd' in noted) return { ...step, provider: shown, capability, price: { usd: noted.usd, basis: noted.basis }, total: { usd: round(noted.usd * p.pictures) } };
      // priced by the token: what the provider publishes of the most a call can cost (or that it publishes none), and
      // what the same call last cost here, said beside it (never a bound)
      const asked = askedCall(edit, b ? b.body.needs : {}, own(options, p.step) ?? {}, inputs, p.takes);
      const last = lastCharged(root, card, asked);
      return { ...step, provider: shown, capability, unpriced: `${noted.why}${ceilingWords(found.capability.cost)}${ifRef}`, ...(last ? { lastTime: last, asked } : {}) };
    }
    if (!found || !Array.isArray(table)) return { ...step, provider: shown, capability, unpriced: `${card}'s card has no cost table for ${capability}${ifRef}` };
    const opts = own(options, p.step) ?? {};
    const literal = (k: string) => (typeof opts[k] === 'string' && !String(opts[k]).startsWith('$') ? opts[k] : undefined);
    const json = { n: 1, ...(literal('size') !== undefined ? { size: literal('size') } : {}), ...(literal('quality') !== undefined ? { quality: literal('quality') } : {}), ...(literal('model') !== undefined ? { model: literal('model') } : {}) };
    const priced = tablePrice(table, { method: 'POST', path: edit ? '/v1/images/edits' : '/v1/images/generations', json });
    if (!priced || (priced.credits === undefined && priced.usd === undefined)) return { ...step, provider: shown, capability, unpriced: `${card}'s cost table has no row for this call${ifRef}` };
    const total = { ...(priced.credits !== undefined ? { credits: priced.credits * p.pictures } : {}), ...(priced.usd !== undefined ? { usd: priced.usd * p.pictures } : {}) };
    return { ...step, provider: shown, capability, price: priced, total };
  });
}

const round = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * A picture step's call as it will be sent, as far as it is known before the run (the key lastCharged reads): edit or
 * generation, the model a literal option names, the size (the command's own when none is given), the quality and frames
 * given, the pictures asked (its takes, one call), and the pictures sent with it (each `ref` and `markup` binding that
 * resolves: a step's output, a recipe input given). A value bound to a recipe input not given is left out.
 */
export function askedCall(edit: boolean, needs: Readonly<Record<string, readonly string[]>>, opts: Readonly<Record<string, unknown>>, inputs: Readonly<Record<string, unknown>>, takes: number): CallAsked {
  const value = (v: unknown): unknown => {
    const r = typeof v === 'string' && v.startsWith('$') ? parseRef(v) : null;
    return r ? (r.kind === 'input' ? own(inputs, r.name) : undefined) : v;
  };
  const text = (v: unknown) => (typeof v === 'string' ? v : undefined);
  const whole = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : undefined);
  const sent = ['ref', 'markup'].flatMap((port) => (Object.hasOwn(needs, port) ? needs[port] : [])).filter((ref) => {
    const r = parseRef(ref);
    return r?.kind === 'input' ? own(inputs, r.name) !== undefined : r !== null;
  }).length;
  const size = Object.hasOwn(opts, 'size') ? text(value(opts.size)) : DEFAULT_IMAGE_SIZE;
  const quality = text(value(opts.quality));
  const frames = whole(value(opts.frames));
  const shape: CallShape = { ...(size !== undefined ? { size } : {}), ...(quality !== undefined ? { quality } : {}), asked: takes, inputs: edit ? sent : 0, ...(frames !== undefined ? { frames } : {}) };
  return { edit, model: text(value(opts.model)) ?? null, shape };
}

/** A card's `cost.ceiling` as words said after why a cost is not known in advance ("; <its words>"), or nothing. */
const ceilingWords = (cost: unknown): string => {
  const c = field(cost, 'ceiling');
  return typeof c === 'string' && c.trim() ? `; ${c.trim()}` : '';
};

/**
 * What a capability with no cost table costs a picture by its card's cost note (services/pricing.mts noteRates): the
 * most of its dollar rates per image, the worst case; else why that is not known in advance, with the rates the note
 * does give (a note that prices by the token: how many tokens a picture takes is known only from the call's answer).
 */
export function notedPrice(note: unknown, card: string, capability: string): { usd: number; basis: string } | { why: string } {
  const rates = noteRates(note);
  const perImage = rates.flatMap((r) => (r.unit === 'image' && r.usd !== undefined && r.per > 0 ? [r.usd / r.per] : []));
  if (perImage.length) return { usd: Math.max(...perImage), basis: `the most a picture costs by ${card}'s cost note for ${capability}` };
  const tokens = [...new Set(rates.flatMap((r) => (r.unit === 'tokens' && r.usd !== undefined ? [`${[r.modality, r.kind].filter(Boolean).join(' ')} $${r.usd} per ${r.per >= 1e6 ? `${r.per / 1e6}M` : r.per} tokens`.trim()] : [])))];
  if (tokens.length) return { why: `${card}'s card prices ${capability} by the token (${tokens.join(', ')}), and how many tokens a picture takes is known only from the call's answer` };
  return { why: `${card}'s card has no cost table for ${capability}` };
}

/**
 * A service step's option values as the run will send them, as far as they are known before it starts: a literal as
 * written, a recipe input's value where `inputs` gives it (a file, given or kept, is known only when sent); an input not
 * given, or a prompt file's text, is known only when the run starts (LATER).
 */
function valuesInForce(opts: Readonly<Record<string, unknown>>, inputs: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, v] of Object.entries(opts)) {
    if (typeof v === 'string' && v.startsWith('$')) {
      const r = parseRef(v);
      const given = r?.kind === 'input' ? own(inputs, r.name) : undefined;
      out[name] = given === undefined || (isRecord(given) && ('file' in given || 'kept' in given)) ? LATER : given;
    } else if (isRecord(v) && typeof v.text === 'string' && Object.keys(v).length === 1) out[name] = LATER;
    else out[name] = v;
  }
  return out;
}

/** A figure in the provider's units: "12 credits", "$0.40". */
const units = (credits: number | undefined, usd: number | undefined) => (credits !== undefined ? count(credits, 'credit') : `$${Number(usd ?? 0).toFixed(2)}`);

/** Agent work whose tool can spend, in words (toolSteps). */
const toolWords = (p: PaidStep) => `its tool ${p.capability ?? p.tool} (step ${p.step}, agent work) can spend, and each call it makes is priced where it is made`;

/** One paid step's worst case in words. */
export function paidWords(p: PaidStep): string {
  if (p.tool !== undefined) return toolWords(p);
  const what = `${p.takes > 1 ? `${p.takes} takes` : '1 take'} × ${count(p.tries, 'try', 'tries')}`;
  if (p.blocked) return `${p.step} (${p.command}): ${p.blocked}`;
  if (p.unit === 'codex run') return `${p.step} (${p.command}): at most ${count(p.calls, 'Codex run')} (${what}, one run a picture): ${p.unpriced ?? 'Codex spends no money'}`;
  const through = p.provider !== null ? ` through ${p.provider}` : '';
  const head = `${p.step} (${p.command}): at most ${count(p.calls, 'paid call')}${through} (${what})`;
  // a service step: its card's price for the request as the run renders it, or why it is not known in advance
  if (p.quote) return `${head}: ${p.quote.known && p.quote.best === undefined ? 'at most ' : ''}${quoteWords(p.quote)}`;
  if (p.price && p.total) return `${head}: at most ${units(p.total.credits, p.total.usd)}, ${units(p.price.credits, p.price.usd)} a picture by its card's cost table`;
  // what a call like it last cost; with none, the nearest and what differs, never said to be the same call
  const t = p.lastTime;
  const when = t ? `${t.at.slice(0, 10)}${t.model !== null ? `, model ${t.model}` : ''}${t.estimated ? ', as PixelRiver estimated it from the call\'s usage' : ''}` : '';
  const like = p.asked ? callWords(p.asked.edit, p.asked.shape) : '';
  const last = !t ? '' : t.same
    ? `; last time: $${t.usd.toFixed(4)} a picture for a call like it (${like ? `${like}; ` : ''}${when}), by the spend ledger`
    : `; no call like it yet${like ? ` (${like})` : ''}; the nearest: $${t.usd.toFixed(4)} a picture (${when}; it differs: ${t.differs.join(', ')}), by the spend ledger`;
  return `${head}: the cost is not known in advance (${p.unpriced ?? 'no cost table prices it'})${last}`;
}

/**
 * The spend lines of a run: one per paid step; one per agent step whose tool can spend, said as that (a run with no paid
 * step of its own starts none itself); or one that says the run spends nothing.
 */
export function spendLines(paid: readonly PaidStep[]): string[] {
  const calls = paid.filter((p) => p.tool === undefined);
  const tools = paid.filter((p) => p.tool !== undefined);
  if (!paid.length) return ['spends nothing: no step of this run can spend money'];
  // credits said without dollars: why, once a provider
  const noMoney = new Map<string, string>();
  for (const p of calls) if (p.creditMoney !== undefined && p.quote && !noMoney.has(p.quote.provider)) noMoney.set(p.quote.provider, p.creditMoney);
  return [
    ...calls.map((p) => `can spend: ${paidWords(p)}`),
    ...[...noMoney].map(([provider, why]) => `${provider} credits are said without dollars: ${why}`),
    ...tools.map((p) => `${calls.length ? '' : 'starts no paid step itself; '}${toolWords(p)}`),
  ];
}

/**
 * The agent steps a run runs (`runs`) whose tool (agentToolOf) names a capability whose card's cost tier can spend
 * (paid; free-tier: a free allowance, then paid; subscription on a keyed card: plan credits each call uses up), each as
 * a paid step marked with its tool (and `mesh` when the tool makes 3D models) and priced nowhere: the run
 * starts no paid step for it, and each call the tool makes is priced where it is made. A tool in words, or one that
 * spends nothing, gives none.
 */
export function toolSteps(root: string, recipe: Recipe, options: AgentOptions): PaidStep[] {
  return agentEstimate(root, recipe, options).paid;
}

type AgentOptions = { variants: Readonly<Record<string, string>>; inputs: Readonly<Record<string, unknown>>; runs?: (step: RecipeStep) => boolean; env: Readonly<Record<string, string | undefined>>; cardsRead?: () => ReturnType<typeof loadCards> };

/**
 * Whether a call of a capability can spend by its card's cost tier. A subscription spends per call where a key pays for
 * it (Meshy's and ElevenLabs' plan credits), not where the plan is flat and keyless (a desktop app, Codex on the
 * person's plan).
 */
function canSpend({ provider, capability }: ReturnType<typeof resolveSource>): boolean {
  const tier = capability.cost?.tier;
  return tier === 'paid' || tier === 'free-tier' || (tier === 'subscription' && field(provider.auth, 'kind') === 'api-key');
}

/** Only a resolved, non-metered card can establish a free estimate. Unpriced names do not affect the spend gate. */
function agentEstimate(root: string, recipe: Recipe, { variants, inputs, runs = () => true, env, cardsRead }: AgentOptions) {
  const unpriced: string[] = [];
  let free = false;
  const out: PaidStep[] = [];
  // the provider cards, read when a step names a tool (once for a caller that reads them for several recipes)
  let cards: ReturnType<typeof loadCards> | undefined;
  for (const s of recipe.steps) {
    const tool = runs(s) ? agentToolOf(recipe, inputs, variants, s.id) : null;
    if (tool === null) continue;
    cards ??= cardsRead ? cardsRead() : loadCards({ home: pixelriverHome({ ...env }), projectRoot: root });
    // Resolve the card only. A price does not need the account plan or its licence.
    let hit: ReturnType<typeof resolveSource>;
    try { hit = resolveSource(cards, tool); }
    catch { unpriced.push(s.id); continue; }
    const cap = hit.capability;
    if (cap.cost?.tier === 'free' && hit.provider.layer === 'seed' && hit.provider.review === 'approved' &&
      hit.provider.status !== 'dead' && cap.status !== 'dead') { free = true; continue; }
    if (!canSpend(hit)) { unpriced.push(s.id); continue; }
    const provides = Array.isArray(cap?.provides) ? cap.provides : [];
    const mesh = cap?.kind === '3d-gen' || provides.includes('3d-model');
    out.push({ step: s.id, stepType: 'agent', command: 'agent work', takes: 1, tries: 1, calls: 0, pictures: 0, unit: 'call', provider: hit.provider.id, capability: cap.id, price: null, total: null, unpriced: 'each call is priced where it is made', tool, ...(mesh ? { mesh: true as const } : {}) });
  }
  return { paid: out, unpriced, free };
}

const refuse = (message: string, code: string, fix: string) => new CliError(message, 1, { error: { code, fix } });

/**
 * Why a run may not start as asked, or null: a run with a paid step and no purpose, or a production run while the
 * core-loop gate is not open (with the gate's own reason). A run with no paid step is never refused here. `run`: what
 * the run makes and the aspect it says it is of: a production run of a recipe that makes a mesh needs an aspect, and is
 * refused while the art trial covering that aspect is not accepted (the gates' art-trial rule for a 3D family).
 */
export function spendRefusal(root: string, recipeId: string, paid: readonly PaidStep[], purpose: 'trial' | 'production' | null, env: Record<string, string | undefined>, run: ArtTrialRun = {}): CliError | null {
  if (!paid.length) return null;
  const steps = paid.map((p) => p.step).join(', ');
  if (purpose === null) return refuse(`recipe ${recipeId} can spend money (${steps}), so the run says what it is: --trial or --production`, 'recipe-purpose', `--trial for a trial piece, a bake-off candidate or an aspect's first representative; --production for the rest, once the core-loop gate is open (pixelriver gates)`);
  if (purpose !== 'production') return null;
  const gate = gateStates(root, { env }).coreLoop;
  if (gate.state !== 'open') return refuse(`a production run of recipe ${recipeId} is refused while the core-loop gate is ${gate.state}: ${gate.why}`, 'gate-shut', 'run it as --trial (a trial piece, a bake-off candidate or an aspect\'s first representative), or wait until pixelriver gates says the core loop is open');
  return artTrialRefusal(root, recipeId, run, env, paid);
}

/**
 * What the art-trial gate reads of a run: what its recipe says it makes, the run's model (a result that is a mesh makes a
 * 3D model, whatever `makes` says), and the aspect the run says it is of.
 */
export type ArtTrialRun = { makes?: { kind: string } | null; model?: RunModel | null; aspect?: string | null };

/** A step's outputs as a run reads them: its pinned contract's, or agent work's declared ones. */
const outputsOf = (model: RunModel, step: string) => {
  const s = model.steps.get(step);
  return s?.body?.kind === 'agent' ? (s.body.outputs ?? []) : (s?.contract?.outputs ?? []);
};

/**
 * Whether a result of a run's recipe, or a part shipped beside one, is a mesh: a step's output of kind mesh (its pinned
 * contract's, or agent work's declared one, a choose followed to the output it picks among), or a file input of kind
 * mesh.
 */
function meshResult(model: RunModel): boolean {
  return model.recipe.results.some((r) => resultRefs(r).some((ref) => {
    const x = parseRef(ref);
    if (x?.kind === 'input') return model.recipe.inputs.find((i) => i.name === x.name)?.kind === 'mesh';
    if (x?.kind !== 'step') return false;
    const at = x.output === null ? chooseSource(model, x.step) : { step: x.step, output: x.output };
    if (!at || !model.steps.has(at.step)) return false;
    return outputsOf(model, at.step).some((o) => o.name === at.output && o.kind === 'mesh');
  }));
}

/**
 * Whether a paid step the run can run makes a mesh, shipped or not (an output of kind mesh, or agent work whose tool
 * makes 3D models): the money is a 3D model's either way.
 */
const paidMesh = (model: RunModel, paid: readonly PaidStep[]) => paid.some((p) => p.mesh === true || outputsOf(model, p.step).some((o) => o.kind === 'mesh'));

/**
 * The art-trial gate of a production run that can spend: a run that makes a mesh (its recipe says so, a result or a
 * part of one is one, or a paid step it runs makes one) says the aspect it is of (`recipe-aspect`), and that aspect's
 * art trial is accepted (`art-trial-open`, with the gate's own reason and the commands that settle it). Null for a run
 * that makes anything else.
 */
function artTrialRefusal(root: string, recipeId: string, run: ArtTrialRun, env: Record<string, string | undefined>, paid: readonly PaidStep[]): CliError | null {
  if (run.makes?.kind !== 'mesh' && !(run.model && (meshResult(run.model) || paidMesh(run.model, paid)))) return null;
  const aspect = run.aspect?.trim() || null;
  if (aspect === null) return refuse(`a production run of recipe ${recipeId} makes a 3D model, so it says the aspect it is of: the art trial of that aspect must be accepted before production`, 'recipe-aspect', 'name the aspect when the run is made: --aspect <the family its art trial covers> (pixelriver gates lists the art trials); a run made without one goes on as a fork that names it (pixelriver recipe fork <run> --at <step> --aspect <family>); or run it as --trial to make the aspect\'s representative');
  const family = gateStates(root, { env, families: [{ name: aspect, method: '3D model' }] }).families[0];
  if (family?.go === 'yes') return null;
  return refuse(
    `a production run of recipe ${recipeId} for aspect ${aspect} is refused: ${family?.why ?? 'its art trial cannot be read'}`,
    'art-trial-open',
    `make the aspect's representative with a --trial run and show it to the owner in the game; on their yes record their words (pixelriver wiki verdict "<their words>" --on art-trial --verdict accepted) and "- accepted: <the strip>, owner:art-trial" under "### ${aspect}" in art/direction.md's "## Art trial"; pixelriver gates --family "${aspect}=3D model" says when it goes`,
  );
}

/** The input of the custom recipe that says why no recipe on the shelf fits (standInRefusal reads it). */
export const WHY_INPUT = 'why';

/** Every service step operation a recipe.json names (`<capability>:<operation>`), across its steps and their variants. */
function operationsIn(value: unknown, depth: number = 0): string[] {
  if (depth > 12) return [];
  if (Array.isArray(value)) return value.flatMap((v) => operationsIn(v, depth + 1));
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([k, v]) => (k === 'operation' && typeof v === 'string' ? [v] : operationsIn(v, depth + 1)));
}

/**
 * What a painting (a step of type `image`) calls where it is paid: pixelriver image's OpenAI generation, or its edit when
 * a reference is sent. Codex paints on the person's plan and spends nothing, so no paid tool stands in for it; and
 * pixelriver image paints with OpenAI or Codex only (image.mts PROVIDERS), so another provider's image generator (fal,
 * PixelLab, Leonardo) is no tool a painting could use.
 */
const PAINT_CAPABILITIES: readonly string[] = ['openai.image-gen', 'openai.image-edit'];

/**
 * The capabilities a recipe.json calls to make what it makes, each with whether a capability of its kind can stand in
 * for it (`kind`): those of its service step operations (a service step can be pointed at another card's operation of
 * the same kind), and where it makes a picture (`makes.kind` image) and paints (a step, or a variant of one, of type
 * `image`), what a painting calls (PAINT_CAPABILITIES), for itself alone. A painting in a recipe that makes something
 * else (the concept of a 3D model) is a means, not what the recipe makes.
 */
function capabilitiesIn(json: unknown): Array<{ capability: string; kind: boolean }> {
  const steps = field(json, 'steps');
  const bodies = Array.isArray(steps)
    ? steps.flatMap((s) => {
      const variants = field(s, 'variants');
      return [s, ...(Array.isArray(variants) ? variants : [])];
    })
    : [];
  const paints = field(field(json, 'makes'), 'kind') === 'image' && bodies.some((b) => field(b, 'type') === 'image');
  return [
    ...operationsIn(json).map((op) => ({ capability: op.split(':')[0], kind: true })),
    ...(paints ? PAINT_CAPABILITIES.map((capability) => ({ capability, kind: false })) : []),
  ];
}

/**
 * The recipes on the shelf (the game's, the person's and the shipped ones, as a run would find them) other than
 * `custom` that call `capability` to make what they make (capabilitiesIn: a service step, or the painting of a recipe
 * that makes a picture), or in a service step a capability of its kind on the cards, each with its title and the
 * capabilities it calls that way (`via`): the recipes a custom run with that tool stands in for. Meshy's MCP server,
 * Rodin or fal stand in for the Meshy and Tripo calls of a 3D recipe as well as those do; only OpenAI's image
 * generation for the painting of a sprite recipe.
 */
export function recipesCalling(root: string, capability: string, env: Readonly<Record<string, string | undefined>>, cards: Cards | null): Array<{ id: string; title: string; via: string[] }> {
  let recipes: ReturnType<typeof findRecipes>['recipes'];
  try {
    recipes = findRecipes({ root, personal: personalRecipesDir(env) }).recipes;
  } catch {
    return [];
  }
  const kindOf = (id: string) => {
    const kind = cards ? findCapability(cards, id)?.capability.kind : undefined;
    return typeof kind === 'string' && kind ? kind : null;
  };
  const kind = kindOf(capability);
  const calls = (c: { capability: string; kind: boolean }) => c.capability === capability || (c.kind && kind !== null && kindOf(c.capability) === kind);
  return recipes.flatMap((r) => {
    if (r.id === 'custom' || !r.hasRecipe) return [];
    const via = [...new Set(capabilitiesIn(r.json).filter(calls).map((c) => c.capability))];
    if (!via.length) return [];
    const title = field(r.json, 'title');
    return [{ id: r.id, title: typeof title === 'string' && title.trim() ? title.trim() : r.id, via }];
  });
}

/**
 * A run of the shipped custom recipe whose tool can spend (toolSteps) and is one another recipe on the shelf calls to
 * make what it makes (recipesCalling): refused (`recipe-fits`), naming those recipes, unless the run says why none of
 * them fits (its `why` input, which the run's record keeps for the owner to read). So a paid model or picture is made
 * through the recipe that carries its checks (the concept the owner picks, the fit, the views; the clean, the size), or
 * the owner is told why not. `handed`: the work is made and paid for already, so the way on is to say why, never to make
 * it again.
 */
export function standInRefusal(root: string, spec: Pick<RecipeRunSpec, 'recipe' | 'inputs'>, tools: readonly PaidStep[], env: Readonly<Record<string, string | undefined>>, handed: boolean = false): CliError | null {
  if (spec.recipe.id !== 'custom' || spec.recipe.source !== 'shipped') return null;
  const why = spec.inputs?.[WHY_INPUT];
  if (typeof why === 'string' && why.trim()) return null;
  let cards: Cards | null | undefined;
  for (const t of tools) {
    if (t.capability === null) continue;
    cards ??= cardsOf(root, pixelriverHome({ ...env }))();
    const fits = recipesCalling(root, t.capability, env, cards);
    if (!fits.length) continue;
    const names = fits.map((f) => `${f.id} (${f.title})`).join(', ');
    // what they call: this tool itself, else others of its kind
    const capability = t.capability;
    const via = [...new Set(fits.flatMap((f) => f.via))];
    const how = via.includes(capability) ? 'with it' : `the same kind of thing with ${via.join(' or ')}`;
    const why = `--input ${WHY_INPUT}="<the recipe you read and what it lacks>" (the owner reads it in the run)`;
    const instead = `${fits.map((f) => f.id).join(' or ')} instead (pixelriver recipe show <id>)`;
    return refuse(
      `a custom run with tool ${capability} is refused: ${fits.length === 1 ? 'recipe' : 'recipes'} ${names} ${fits.length === 1 ? 'makes' : 'make'} ${how} and ${fits.length === 1 ? 'carries' : 'carry'} the checks its work needs`,
      'recipe-fits',
      handed ? `these files are made, so do not pay for them again: run the same command with --trial or --production, and ${why}. For the next one, run ${instead} where it fits`
        : `run ${instead}; when none fits what you make, tell the owner why before it spends, and say it in the run: ${why}`,
    );
  }
  return null;
}

/**
 * The flags `pixelriver recipe run custom --file …` needs beside its own for work this capability made, each with a space
 * before it, so the command a direct command prints is one the spend door takes: where the capability can spend, the
 * aspect the owner's words may be for and what the run is; where another recipe calls it, why that one was not run
 * (standInRefusal). None for a capability that spends nothing, or for none.
 */
export function handInNeeds(root: string, capability: string | null, env: Readonly<Record<string, string | undefined>>): string {
  const cards = capability === null ? null : cardsOf(root, pixelriverHome({ ...env }))();
  const hit = cards && capability !== null ? findCapability(cards, capability) : null;
  if (!hit || capability === null || !canSpend(hit)) return '';
  return ` --aspect <aspect> --trial|--production${recipesCalling(root, capability, env, cards).length ? ` --input ${WHY_INPUT}="<the recipe you read and what it lacks>"` : ''}`;
}

/** The cards a run's prices are read from, or null when they do not load (the words then say so). */
export function cardsOf(root: string | null, home: string): () => Cards | null {
  return () => {
    try {
      return loadCards({ home, projectRoot: root });
    } catch {
      return null;
    }
  };
}

/** A run's spend as `--json` gives it: each paid step with its words. */
export const spendData = (paid: readonly PaidStep[]) => paid.map((p) => ({ ...p, words: paidWords(p) }));

/**
 * Whether a priced step (priceSteps, toolSteps) can spend money: a paid call (priced or not, blocked or not), agent work
 * whose tool can spend, and a Codex run that is one only because no OpenAI key is usable here (with one it is a paid
 * call). Only a Codex run the options or the project name spends nothing whatever the machine has.
 */
export const stepCanSpend = (p: PaidStep): boolean => p.unit === 'call' || p.untilKey === true;

/**
 * What a run can spend, in one word, from its priced steps (the dry run's and the Workshop's, by the same priceSteps and
 * toolSteps): `can-spend` where a step makes a paid call as things stand; `own-tool` where none does and a step paints
 * with the agent's own image tool (Codex), which spends no money; `free` where no step of it can spend. `paid`: whether
 * a step can spend at all (stepCanSpend: a painting sent to Codex only for want of an OpenAI key counts, so a key added
 * later never turns a free run into a paid one); `services`: the providers whose paid calls it makes, by card id, in
 * order.
 */
export type CostState = 'free' | 'can-spend' | 'own-tool';
export type RunCost = { cost: CostState; paid: boolean; services: string[] };
export function runCost(paid: readonly PaidStep[]): RunCost {
  const services: string[] = [];
  for (const p of paid) {
    if (p.unit !== 'call') continue;
    const cap = p.capability;
    const id = cap === null ? p.provider : cap.includes('.') ? cap.slice(0, cap.indexOf('.')) : cap;
    if (id && /^[a-z0-9][a-z0-9-]*$/.test(id) && !services.includes(id)) services.push(id);
  }
  const calls = paid.some((p) => p.unit === 'call');
  return { cost: calls ? 'can-spend' : paid.length ? 'own-tool' : 'free', paid: paid.some(stepCanSpend), services };
}

const PROVIDERS: Readonly<Record<string, string>> = Object.freeze({ openai: 'OpenAI', codex: 'Codex', 'codex-native-image': 'Codex', elevenlabs: 'ElevenLabs', meshy: 'Meshy', replicate: 'Replicate', fal: 'fal', gemini: 'Gemini', google: 'Google' });
/** A provider's name as a person reads it: `OpenAI` for openai. */
export const providerName = (id: string) => (Object.hasOwn(PROVIDERS, id) ? PROVIDERS[id] : id.charAt(0).toUpperCase() + id.slice(1));

/**
 * The words of a plan's cost, one set for every place that says it (the dry run's text and --json, the shelf, the
 * create bench, a run's Details): `free`, `own tool` (the agent's own image tool paints and spends no money), `can spend`
 * (followed by the providers it pays: "can spend: OpenAI").
 */
export const COST_WORDS: Readonly<Record<CostState, string>> = Object.freeze({ free: 'free', 'own-tool': 'own tool', 'can-spend': 'can spend' });
/**
 * A plan's cost as every place shows it: runCost's state, whether a step can spend at all (`paid`) and the providers
 * it pays; their names; the steps that can spend or paint with the agent's own tool, by step id (`steps`); its short
 * words (COST_WORDS, with the providers: "can spend: OpenAI") and its sentence (`long`).
 */
export type PlanCost = RunCost & { names: string[]; steps: Record<string, Exclude<CostState, 'free'>>; words: string; long: string };
export function planCostOf(paid: readonly PaidStep[]): PlanCost {
  const c = runCost(paid);
  const names = c.services.map(providerName);
  const byStep = new Map<string, Exclude<CostState, 'free'>>();
  for (const p of paid) byStep.set(p.step, p.unit === 'call' ? 'can-spend' : (byStep.get(p.step) ?? 'own-tool'));
  // a plain object of own entries (fromEntries defines each key, a step named like a prototype key included)
  const steps: Record<string, Exclude<CostState, 'free'>> = Object.fromEntries(byStep);
  const words = c.cost === 'can-spend' && names.length ? `${COST_WORDS[c.cost]}: ${names.join(', ')}` : COST_WORDS[c.cost];
  const keyed = paid.some((p) => p.untilKey === true);
  const long = c.cost === 'free' ? 'Free: no step of it can spend money'
    : c.cost === 'own-tool' ? `Own tool: your agent's own image tool (Codex) paints it and spends no money${keyed ? '; with an OpenAI key that painting would be a paid OpenAI call' : ''}`
      : `Can spend: ${names.length ? `a paid call to your ${names.join(' or ')} account` : 'a paid call'}, said with its price before the run starts`;
  return { ...c, names, steps, words, long };
}

/**
 * The steps of a run model that can spend or paint with the agent's own tool, priced as the spend door prices them: the
 * paid steps of the steps it runs (`runs`: by default every step its state does not skip: before its entry, after its
 * stop, skipped by the owner or the agent, a `when` that does not hold), then agent work whose tool can spend.
 * `unnamed`, `codexKey`: where a painting that names no provider goes and whether Codex is paid (Painting); `cards` the
 * provider cards a figure is read from (none: no figure is read). `env` null leaves agent work out (no provider card is read for its tool).
 */
export function modelPaid(root: string, model: RunModel, { unnamed, codexKey, env, cards = () => null, runs = (s) => model.steps.get(s.id)?.state !== 'skipped', cardsRead }: { env: Readonly<Record<string, string | undefined>> | null; cards?: () => Cards | null; runs?: (step: RecipeStep) => boolean; cardsRead?: () => ReturnType<typeof loadCards> } & Painting): PaidStep[] {
  const variants = model.header.variants;
  const options = model.header.options;
  const contracts = { header: model.header };
  const priced = priceSteps(root, paidSteps(model.recipe, { variants, options, runs, contracts, takes: model.header.takes ?? undefined }), model.recipe, { variants, options, cards, refs: (step) => refResolves(model, step, 'ref'), unnamed, codexKey, contracts, inputs: model.header.inputs });
  return env === null ? priced : [...priced, ...toolSteps(root, model.recipe, { variants, inputs: model.header.inputs, runs, env, ...(cardsRead ? { cardsRead } : {}) })];
}

type PlanOptions = { home: string; env: Readonly<Record<string, string | undefined>>; operations: OperationLookup; reused?: readonly string[]; reuse?: ReadonlyArray<ReuseEvent>; cardsRead?: () => ReturnType<typeof loadCards> } & Painting;

/** Page estimates and dry runs must agree on effective steps, including reuse and work handed to the agent. */
export function planEstimate(root: string, spec: RecipeRunSpec, { home, env, unnamed, codexKey, operations, reused = [], reuse, cardsRead }: PlanOptions) {
  const { paid, model } = spendOf(root, spec, { home, reused, reuse, unnamed, codexKey, operations });
  if (!model) return null;
  const runs = (s: RecipeStep) => !reused.includes(s.id) && model.steps.get(s.id)?.state !== 'skipped';
  const tools = agentEstimate(root, model.recipe, { variants: spec.variants ?? {}, inputs: spec.inputs ?? {}, runs, env, cardsRead });
  return { ...tools, paid: [...paid, ...tools.paid] };
}

/**
 * The first state of a run made of `spec`, before anything runs: the model (runModel, pure) of the header it would
 * write. A file stands in for itself by its place alone, since the first state reads only whether an input or a port is
 * given. Null when the recipe's files do not read. A service step's contract is its operation from `operations` (the
 * cards); without them it has none, and the first state holds it blocked.
 */
export function firstModel(spec: RecipeRunSpec, operations?: OperationLookup): RunModel | null {
  const header = firstHeader(spec, operations);
  return header ? runModel(header, []) : null;
}

/**
 * The header a run made of `spec` would write, as firstModel reads it (a file stands in by its place; a service step's
 * contract from `operations`); null when the recipe's files do not read.
 */
export function firstHeader(spec: RecipeRunSpec, operations?: OperationLookup): RecipeRunHeader | null {
  const files = dict(Object.entries(spec.recipe.files));
  const pin = { id: spec.recipe.id, revision: spec.recipe.revision, source: spec.recipe.source, hash: recipeHash(files), files };
  const recipe = pinnedRecipe(pin);
  if (!recipe) return null;
  const contracts = dict(typesUsed(recipe).flatMap((t) => {
    const found = stepType(t) || !operations ? null : operations(t);
    const c = stepType(t) ?? (found && 'contract' in found ? found.contract : null);
    return c ? [[t, c] as const] : [];
  }));
  const kept = (folder: 'inputs' | 'brought', name: string) => ({ path: name, hash: `sha256:${'0'.repeat(64)}`, bytes: 0, kept: `${folder}/${name}` });
  const header: RecipeRunHeader = {
    schema: RECEIPT_SCHEMA, id: '', kind: 'recipe', createdAt: '', by: '', step: null, recipe: pin, contracts,
    inputs: dict(Object.entries(spec.inputs ?? {}).map(([k, v]) => [k, isRecord(v) && typeof v.file === 'string' ? kept('inputs', k) : v] as const)),
    preset: spec.preset ?? null, options: dict(Object.entries(spec.options ?? {}).map(([k, v]) => [k, { ...v }] as const)), variants: dict(Object.entries(spec.variants ?? {})),
    chosen: dict(Object.entries(spec.chosen ?? {})),
    aspect: null, batch: null, subject: null, purpose: null, entry: spec.entry ?? null, brought: dict(Object.keys(spec.brought ?? {}).map((p) => [p, kept('brought', p)] as const)),
    stopAt: spec.stopAt ?? null, ...(spec.skip?.length ? { skip: [...spec.skip], skipBy: spec.skipBy ?? { by: 'agent', why: null } } : {}), ...(spec.takes && Object.keys(spec.takes).length ? { takes: dict(Object.entries(spec.takes)) } : {}), out: dict([]), parent: null,
  };
  return header;
}

/**
 * The state a run made of `spec` starts in: firstModel's, and for a fork its parent and its reuse lines (`reuse`, the
 * plan's events) in the model too, so a step it reuses stands done with the takes it made. Null when the recipe's files
 * do not read.
 */
export function startModel(spec: RecipeRunSpec, { reuse, operations }: { reuse?: ReadonlyArray<ReuseEvent>; operations?: OperationLookup }): RunModel | null {
  const header = firstHeader(spec, operations);
  if (!header) return null;
  // the reuse lines as the fork's log will hold them, after its header (line 1)
  return reuse ? runModel({ ...header, parent: spec.parent ?? null }, reuse.map((ev, i) => ({ ...ev, n: i + 2, at: '', prev: '' }))) : runModel(header, []);
}

/**
 * Whether a step's port has a reference that resolves in a run's first state: a recipe input given, a step that is not
 * skipped, or a file brought for it at the entry.
 */
export function refResolves(model: RunModel, step: string, port: string): boolean {
  const m = model.steps.get(step);
  if (!m?.body || !Object.hasOwn(m.body.needs, port)) return false;
  const h = model.header;
  if (h.entry === step && own(h.brought, port) !== undefined) return true;
  return m.body.needs[port].map((ref) => throughRef(model.recipe, askedSkips(h), ref)).some((ref) => {
    if (ref.startsWith('$input.')) return own(h.inputs, ref.slice(7)) !== undefined;
    if (ref.startsWith('$step.')) return model.steps.get(ref.slice(6).split('.')[0])?.state !== 'skipped';
    return false;
  });
}

/**
 * The owner's words, asked before a run or one more attempt of it is made (`paid`: what it can spend, priceSteps and
 * toolSteps), for the aspect it is of: a painting whose provider is theirs to choose waits for that choice; one, a
 * service step or agent work with a paid tool that may not be paid is refused (services/paid-words.mts), whatever the
 * purpose. Every call is held to the same rule again right before it is sent. Null where it may go.
 */
export function paidRefusal(root: string, paid: readonly PaidStep[], { env, home, aspect }: { env: Record<string, string | undefined>; home: string; aspect: string | null }): CliError | null {
  const account = { env, home };
  const open = paid.find((p) => p.choose === true);
  if (open) return imageChoiceError(open.codexKey === true);
  const byCodex = (p: PaidStep) => p.capability?.startsWith(`${CODEX}.`) === true;
  const picture = paid.find((p) => p.stepType === 'image' && p.unit === 'call' && (p.unpaid === true || (p.blocked === undefined && (p.provider === 'openai' || byCodex(p)) && paidPicture(root, account, { codex: byCodex(p), aspect }).words === 'no')));
  if (picture) return paidPictureError(root, account, { codexKey: byCodex(picture), aspect });
  const calls = paid.filter((p) => p.stepType !== 'image' && p.unit === 'call' && p.provider !== null);
  if (!calls.length) return null;
  const cards = loadCards({ home, projectRoot: root });
  const creds = readCredentials(home);
  for (const p of calls) {
    const card = cards.providers.get(p.provider ?? '');
    if (!card) continue; // the call itself is refused where no card names its provider
    const capability = card.capabilities.find((c) => c.id === p.capability) ?? null;
    const plan = creds[credentialForProvider(root, card.id)]?.plan;
    if (!canBill(card, capability, { plan: typeof plan === 'string' ? plan : null, seeds: cards.seeds })) continue;
    const said = paidWordsFor(root, card.id, account, { kind: capability?.kind ?? null, aspect });
    if (said.words !== 'no') continue;
    return paidCallError(card, said, {
      subject: `step ${p.step} (${p.capability ?? card.id}) would be paid from the owner's account`, root, done: 'nothing was started',
      instead: 'take a way that costs nothing: another variant of the step, another recipe, free sources or code',
    });
  }
  return null;
}

/**
 * The door every maker of a recipe run passes before the run is made (`recipe run`, and a fork): the paid steps the
 * run can run, from its first state (a step it skips, by its `when`, an input not given, the entry or --stop-at, cannot
 * spend; a `when` on a check's outcome is not known yet and is counted), each priced; then the refusal of one the
 * owner's words do not let be paid (paidRefusal); then of a run with a paid step and no purpose, and of a production run
 * while the core-loop gate is not open (or, of a recipe that makes a mesh, with no aspect or one whose art trial is not
 * accepted). Agent work whose tool can spend (toolSteps) counts for those refusals as a paid step does (a tool that makes
 * 3D models as a mesh), and a custom run whose paid tool another recipe calls says why none fits (standInRefusal). Returns
 * the paid steps, then those agent steps; throws the refusal. The stepper refuses on its own to start a paid step of a run
 * whose header has no purpose. A fork names the steps it reuses from its parent (`reused`): they run nothing, so they count
 * for nothing. `unnamed`, `codexKey`: what the command looked up about painting before it (paintLookup). A service step's
 * operation comes from `operations` (by default the provider cards of the home and the game, as the run will pin them).
 * `handed`: the files of its agent work are given as it starts (`--file`), which only changes a refusal's way on.
 */
export function spendDoor(root: string, spec: RecipeRunSpec, { env, home, reused = [], reuse, unnamed, codexKey, handed = false, operations = cardOperations({ home, projectRoot: root, env }) }: { env: Record<string, string | undefined>; home: string; reused?: readonly string[]; reuse?: ReadonlyArray<ReuseEvent>; handed?: boolean; operations?: OperationLookup } & Painting): PaidStep[] {
  const { paid, model } = spendOf(root, spec, { home, reused, reuse, unnamed, codexKey, operations });
  if (!model) return [];
  // agent work whose tool can spend: said after the paid steps; the run starts no call for it, but it spends through the
  // run all the same, so it is held to the same refusals
  const runs = (s: RecipeStep) => !reused.includes(s.id) && model.steps.get(s.id)?.state !== 'skipped';
  const tools = toolSteps(root, model.recipe, { variants: spec.variants ?? {}, inputs: spec.inputs ?? {}, runs, env });
  const refused = paidRefusal(root, [...paid, ...tools], { env, home, aspect: spec.aspect ?? null }) ?? standInRefusal(root, spec, tools, env, handed) ?? spendRefusal(root, model.recipe.id, [...paid, ...tools], spec.purpose ?? null, env, { makes: model.recipe.makes, model, aspect: spec.aspect ?? null });
  if (refused) throw refused;
  return [...paid, ...tools];
}

/**
 * What a run made of `spec` can spend, as the spend door counts and prices it (no refusal, no balance): the paid steps
 * of its first state, a fork's reused steps left out. A fork's first state is the one its run starts in: its parent and
 * its reuse lines (`reuse`, the plan's events) in the model, so a step it reuses stands done, with the takes it made,
 * and the steps the fork runs after it are counted (never skipped for an input or a brought file only the parent had).
 * A run request uses it too, on the page, where nothing is looked up.
 */
export function spendOf(root: string, spec: RecipeRunSpec, { home, reused = [], reuse, unnamed, codexKey, operations }: { home: string; reused?: readonly string[]; reuse?: ReadonlyArray<ReuseEvent>; operations: OperationLookup } & Painting): { paid: PaidStep[]; model: RunModel | null } {
  const model = startModel(spec, { reuse, operations });
  if (!model) return { paid: [], model };
  const variants = spec.variants ?? {};
  const options = spec.options ?? {};
  const runs = (s: RecipeStep) => !reused.includes(s.id) && model.steps.get(s.id)?.state !== 'skipped';
  const contracts = { header: model.header };
  const cards = cardsOf(root, home);
  const priced = priceSteps(root, paidSteps(model.recipe, { variants, options, runs, contracts, takes: spec.takes }), model.recipe, { variants, options, cards, refs: (step) => refResolves(model, step, 'ref'), unnamed, codexKey, contracts, inputs: spec.inputs ?? {} });
  return { paid: priced, model };
}

