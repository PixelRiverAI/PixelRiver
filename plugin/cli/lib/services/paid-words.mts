// The one rule on paying: whether the owner's words for a paid call are on record (paidWordsFor), whether a call can be
// charged at all (canBill), and the refusal where nobody said yes (paidCallError). Every door money can leave by asks it:
// the broker right before a request (http.mts: `pixelriver http`, the gateway, a recipe's service steps, the model
// judges), a key handed to a program (run.mts), a picture (../image.mts) and a recipe run or attempt before it starts
// (../recipes/spend.mts). Reads, polls, downloads, balance checks and what costs nothing never come here.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { IMAGE_KIND_RE } from '../aspect-names.mts';
import { field, isRecord } from '../guards.mts';
import { accountImageShown } from '../image-choice.mts';
import type { Account } from '../image-choice.mts';
import { grantedView, grants, mainFolder, picksHere, recordPick } from '../machine-record.mts';
import { CliError } from '../output.mts';
import { PROJECT_FILE, controlOf, orderOf, readProject } from '../project.mts';
import { unattendedReason } from '../unattended.mts';
import type { CardCapability, LoadedCard } from './cards.mts';
import { pricesInCredits } from './pricing.mts';

/** Why nobody's words let a service be paid here. */
export type UnpaidWhy = 'free-only' | 'unattended' | 'hands-off' | 'ordered';
/**
 * `yes`: their words are on record. `ask`: none are, and they are there to be asked (an attended build). `no`: they said
 * free only, or there are none and nobody to ask; `unconfirmed` names the yes project.json carries that nobody gave on
 * this machine, and `stops` the settings that stand in the way of one: the game's `services.paid` (free only), the
 * service's own allowance (free only, `ask`, or no budget with a sum).
 */
export type PaidWords = { words: 'yes' | 'ask' } | { words: 'no'; why: UnpaidWhy; unconfirmed: string[]; stops: ReadonlyArray<'game' | 'service'> };

/** Who decided an aspect where the owner did: in Home, relayed for them, or beside an agent's verdict. */
export const OWNER_DECIDED: readonly unknown[] = Object.freeze(['human', 'both:agreed', 'both:overridden']);

/** What the owner picked for one aspect, as this machine keeps it (machine-record.mts recordPick): the source, whose it is and the kind of thing it makes. */
type AspectPick = { source: string; provider: string; kind: string };
const aspectKey = (aspect: string) => `aspects.${aspect}`;
/** The project.json key, and this machine's record of it, of what makes the game's pictures. */
export const PICTURES_KEY = 'services.imageProvider';

/** Keep the owner's pick for `aspect` on this machine: with it on record the pick lets that service be paid for that kind of thing. */
export const recordAspectPick = (root: string, aspect: string, pick: AspectPick, opts: Account & { now?: Date }): boolean => recordPick(root, aspectKey(aspect), pick, opts);

/** The same kind of thing: one capability kind, or a picture of any sort. */
const sameKind = (a: unknown, b: string) => a === b || (typeof a === 'string' && IMAGE_KIND_RE.test(a) && IMAGE_KIND_RE.test(b));

/** Why a build waits for no answer, so that a paid call needs the owner's words on record, or null in one they answer in. */
export function goesUnasked(project: Record<string, unknown> | null, env: Record<string, string | undefined> | undefined): Exclude<UnpaidWhy, 'free-only'> | null {
  if (unattendedReason(env)) return 'unattended';
  if (controlOf(project) === 'hands-off') return 'hands-off';
  return orderOf(project) ? 'ordered' : null;
}

/** The project.json of `root`, or null: one that cannot be read says nothing here (resolving the key refuses it). */
function projectAt(root: string | null): Record<string, unknown> | null {
  try {
    return root !== null && existsSync(path.join(root, PROJECT_FILE)) ? readProject(root) : null;
  } catch {
    return null;
  }
}

/**
 * Whether the owner's words let `provider` (a card id) be paid in this game. In this order:
 * 1. They said free only, for the game or for this service: no, whatever else is on record.
 * 2. The service has an allowance: a budget with a sum above zero is their yes, and any other holds it (`ask` means before
 *    every call) even where paid services are approved.
 * 3. Paid services are approved.
 * 4. They picked it for the kind of thing the call makes: for the aspect being made, for this game's pictures
 *    (`services.imageProvider`), or their OpenAI key for the pictures of every game (image-choice.mts).
 * Each yes counts only as recorded on this machine (machine-record.mts). With none: `no` in an unattended run, a
 * hands-off build (confirmed here or not) and a build they ordered, since an order is no yes to spending; else `ask`.
 *
 * `kind`: the capability kind the call makes; null where it cannot be told, and then no pick covers it. `aspect`: the one
 * being made; null says none, and undefined that the caller cannot tell (a bare request), where a pick for any aspect
 * covers its kind.
 */
export function paidWordsFor(root: string | null, provider: string, account: Account = {}, { kind = null, aspect }: { kind?: string | null; aspect?: string | null | undefined } = {}): PaidWords {
  const read = projectAt(root);
  const { project, unconfirmed } = read ? grantedView(root, read, account) : { project: null, unconfirmed: [] };
  const services = field(project, 'services');
  const allowance = field(field(services, provider), 'allowance') ?? null;
  const picks = root !== null && read ? picksHere(root, account) : new Map<string, unknown>();
  const picture = kind !== null && IMAGE_KIND_RE.test(kind);
  // what they chose for this game's pictures, where it names this service
  const named = picture && field(services, 'imageProvider') === (provider === CODEX ? 'codex' : provider);
  const namedHere = named && picks.get(PICTURES_KEY) === field(services, 'imageProvider');
  // in a linked worktree what the game itself says holds too, a no above all: the worktree's file may be older
  const game = projectAt(root === null ? null : mainFolder(root));
  const said = [read, game].map((p) => field(p, 'services'));
  const freeGame = said.some((s) => field(s, 'paid') === 'free-only');
  const freeService = said.some((s) => field(field(field(s, provider), 'allowance'), 'mode') === 'free-only');
  const budget = grants(`services.${provider}.allowance`, allowance);
  const no = (why: UnpaidWhy): PaidWords => ({
    words: 'no', why, stops: [...(freeGame ? ['game' as const] : []), ...(freeService || (allowance !== null && !budget) ? ['service' as const] : [])],
    unconfirmed: [...unconfirmed.filter((k) => k === 'services.paid' || k === `services.${provider}.allowance`), ...(named && !namedHere ? [PICTURES_KEY] : [])],
  });
  if (freeGame || freeService) return no('free-only');
  if (budget) return { words: 'yes' };
  if (allowance === null) {
    if (field(services, 'paid') === 'approved' || namedHere) return { words: 'yes' };
    const aspects = field(project, 'aspects');
    const made = !isRecord(aspects) || kind === null ? [] : aspect === undefined ? Object.keys(aspects) : aspect !== null && Object.hasOwn(aspects, aspect) ? [aspect] : [];
    const theirs = made.some((a) => {
      const pick = picks.get(aspectKey(a));
      return OWNER_DECIDED.includes(field(field(aspects, a), 'decidedBy')) && field(pick, 'source') === field(field(aspects, a), 'source') && field(pick, 'provider') === provider && sameKind(field(pick, 'kind'), kind!); // kind!: made is empty where it is null
    });
    if (theirs || (provider === 'openai' && picture && accountImageShown(account) === 'openai')) return { words: 'yes' };
  }
  const why = goesUnasked(read, account.env) ?? goesUnasked(game, account.env);
  return why ? no(why) : { words: 'ask' };
}

/** Codex's card: free on a ChatGPT plan, billed per picture where it is signed in with an API key (image.mts codexBillsKey). */
export const CODEX = 'codex-native-image';

/** Why the owner's words do not let it be paid, said after a clause that names the owner. `what`: `call`, `picture`. */
export function unpaidWhy(said: PaidWords, what: string): string {
  const none = `no words of theirs on record allow a paid ${what}`;
  if (said.words !== 'no') return none;
  const why = said.why === 'free-only' ? `they said no paid calls ${said.stops.includes('game') ? 'in this game' : 'to this service'}`
    : said.why === 'unattended' ? `${none} in this unattended run`
      : said.why === 'hands-off' ? `${none} in this hands-off build`
        : 'their order to build is by itself no yes to spending';
  const held = said.why !== 'free-only' && said.stops.includes('service') ? ' (its allowance in pixelriver/project.json is no budget with a sum)' : '';
  return said.unconfirmed.length ? `${why} (pixelriver/project.json names ${said.unconfirmed.join(' and ')}, which nobody confirmed on this machine)` : why + held;
}

/**
 * When the words may be recorded: on the owner's, never on the agent's reading of an order, and without asking again
 * where they said it already. `names`: what naming the service and a sum sounds like.
 */
export function whenSaid(said: PaidWords, names: string): string {
  const why = said.words === 'no' ? said.why : null;
  const allows = `(paid services are fine, or ${names})`;
  return why === 'free-only' ? 'only if they changed their mind'
    : why === 'ordered' ? `if the order itself allows it ${allows}, take its words and ask nothing, else ask them once; on that yes`
      : `if their request already allows it ${allows}`;
}

/**
 * The assignments that record their yes to a service, each with what it covers, and the flag that quotes them: only those
 * that would let it be paid, by the settings that stand in the way (PaidWords `stops`). `pick`: their choice of it for
 * this game's pictures, where that is one.
 */
export function recordYes(said: PaidWords, { id, name, unit, pick }: { id: string; name: string; unit: 'usd' | 'credits'; pick?: string }): string {
  const stops = said.words === 'no' ? said.stops : [];
  const ways = [
    ...(pick && !stops.length ? [`${PICTURES_KEY}=${pick} (this game's pictures)`] : []),
    `${stops.includes('game') ? 'services.paid=ask ' : ''}services.${id}.allowance.mode=budget services.${id}.allowance.${unit}=<sum> (${name} up to a sum)`,
    ...(stops.includes('service') ? [] : ['services.paid=approved (every paid service)']),
  ];
  return `${ways.join(' or ')}, and --user-approved "<their words>"`;
}

type Billed = Pick<LoadedCard, 'id' | 'layer' | 'capabilities'> & { auth?: unknown };

/**
 * Can a call to `capability` of `card` be charged to the account behind it, by the card's `cost.tier`? Never where the
 * card has no key or sign-in (a program or a server on this machine), nor where the tier is `free`: the shipped card's
 * word, since a user or project card's tier is outside its approval. On an account recorded as on the free plan
 * (`plan`: the user names it on the key page) only pay-per-use can: the plan's allowance ends in a refusal, not in a bill.
 * A subscription with no key is flat. Anything else can, a card that does not say included.
 */
export function canBill(card: Billed, capability: Pick<CardCapability, 'id' | 'cost'> | null, { plan = null, seeds }: { plan?: string | null; seeds?: ReadonlyMap<string, LoadedCard> } = {}): boolean {
  const kind = field(card.auth, 'kind');
  if (kind === undefined || kind === 'none') return false;
  const shipped = card.layer === 'seed' ? card : seeds?.get(card.id);
  if (capability && shipped?.capabilities.some((c) => c.id === capability.id && c.cost?.tier === 'free')) return false;
  const tier = capability?.cost?.tier;
  if (tier === 'subscription' && kind !== 'api-key') return false;
  return plan !== 'free' || (tier !== 'free-tier' && tier !== 'subscription');
}

/**
 * Nothing was sent (`paid-call-unapproved`): `subject` would be paid from the owner's account with `card`, and their
 * words do not allow it. The way on is theirs to give and the agent's only to record; `instead`: another way on.
 */
export function paidCallError(card: Billed & { name?: unknown }, said: PaidWords, { subject, root, done = 'nothing was sent', instead }: { subject: string; root: string | null; done?: string; instead?: string }): CliError {
  const name = typeof card.name === 'string' && card.name.trim() ? card.name.trim() : card.id;
  const message = `${done}: ${subject}, and ${unpaidWhy(said, 'call')}`;
  const record = root !== null && existsSync(path.join(root, PROJECT_FILE))
    ? `record it and run the same command again: pixelriver project set with ${recordYes(said, { id: card.id, name, unit: pricesInCredits(card) ? 'credits' : 'usd' })}`
    : 'record it in the game (this folder has none: pixelriver init makes one) and run the command there';
  return new CliError(message, 1, {
    error: {
      code: 'paid-call-unapproved',
      message,
      provider: card.id,
      fix: `${whenSaid(said, `${name} with a sum`)} ${record}. Never record words they did not say, and do not get round it with another paid service. Else ${instead ?? 'make it with what costs nothing (free sources, code)'}`,
    },
  });
}
