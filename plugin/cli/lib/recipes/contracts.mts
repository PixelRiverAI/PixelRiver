// The contract of a step's body, from one place: a tool or a check runs a step type (step-types.mts), and a service step
// (`"kind": "service", "operation": "<capability id>:<operation name>"`) runs one operation of a provider card
// (services/operations.mts), whose contract is the operation's own: its inputs (a `job` input reads the job an earlier
// service step made at the provider), its options with their ranges, its outputs with their promises, `paid`, `count`,
// its usual and longest seconds. A service step's body keeps the operation's reference in `type`, so a run's log, its
// header and its receipt name the step's type as `<capability id>:<operation name>`.
//
// Where the contract comes from: a run reads it from its header (`contracts`, which pins every type the recipe uses:
// a service step's entry carries the whole operation with the card's id and approval hash, `service`), so a run reads the
// same after the card changes; a check or a plan made before a run reads it from the provider cards. Only a shipped card
// or a card the owner approved gives operations to a recipe: an unapproved card, a user's or a project's copy of a
// shipped card (it hides the shipped one: the refusal names the copy's path), an unknown capability or operation are
// each refused with what to do.
import { isRecord } from '../guards.mts';
import { loadCards, securityHash } from '../services/cards.mts';
import type { CardOperation, LoadedCard, OpOption } from '../services/cards.mts';
import { pixelriverHome } from '../services/home.mts';
import type { StepBody } from './recipe-file.mts';
import { stepType } from './step-types.mts';
import type { OptionType, StepInput, StepOption, StepOutput, StepType } from './step-types.mts';

/** What a run pins of a service step's operation: the card, its approval hash then, the capability, the name and the operation whole. */
export type ServicePin = { card: string; cardHash: string; capability: string; name: string; operation: CardOperation };
/** A service step's contract: a step type made from the operation, with its pin. */
export type ServiceContract = StepType & { kind: 'service'; service: ServicePin };
/** An option of a service step: the step type's form of it, with the operation's own option (its list, its size's side range). */
export type ServiceOption = StepOption & { op: OpOption };
/** An input of a service step that reads the job an earlier service step made, not a file. */
export type JobInput = StepInput & { job: true };
/** Why a reference names no operation a recipe may use: a refusal code, the words and the fix. */
export type OperationRefusal = { code: string; message: string; fix: string };
/** The operation of a reference, or why it is refused. */
export type OperationLookup = (ref: string) => { contract: ServiceContract } | OperationRefusal;
/** Where a body's contract is read: a run's header (its pins), else the operations a lookup gives (the cards, by default). */
export type ContractSource = { header?: { contracts: Readonly<Record<string, StepType>> } | null; operations?: OperationLookup | null };

/** `<capability id>:<operation name>`: a card id, a dot and the capability's name, a colon, the operation's name. */
export const OPERATION_REF_RE = /^([a-z0-9][a-z0-9-]{0,62})\.[a-z0-9][a-z0-9._-]*:[a-z][a-z0-9-]{0,40}$/;

const refusal = (code: string, message: string, fix: string): OperationRefusal => ({ code, message, fix });

/** The option types of a step type an operation's options become (a list is a JSON value; the operation's own rule still holds it). */
const OPTION_TYPE: Readonly<Record<OpOption['type'], OptionType>> = Object.freeze({ text: 'text', number: 'number', boolean: 'boolean', choice: 'choice', size: 'size', list: 'json' });

/** The step type an operation is, with its pin. */
export function operationContract(ref: string, card: LoadedCard, capability: string, name: string, op: CardOperation): ServiceContract {
  const inputs: StepInput[] = (op.inputs ?? []).map((i) => {
    const port: StepInput = { name: i.name, kind: i.kind === 'job' ? 'any' : i.kind, ...(i.list ? { list: true } : {}), ...(i.optional ? { optional: true } : {}), ...(i.needs && Object.keys(i.needs).length ? { needs: { ...i.needs } } : {}) };
    return i.kind === 'job' ? { ...port, job: true } : port;
  });
  const options: ServiceOption[] = (op.options ?? []).map((o) => ({
    name: o.name, type: OPTION_TYPE[o.type], ...(o.type === 'choice' && o.values ? { values: [...o.values] } : {}),
    ...(o.type === 'number' && o.integer ? { integer: true as const } : {}), ...(o.type === 'number' && o.min !== undefined ? { min: o.min } : {}), ...(o.type === 'number' && o.max !== undefined ? { max: o.max } : {}),
    rail: o.rail, summary: o.label, op: structuredClone(o),
  }));
  const outputs: StepOutput[] = op.outputs.map((o) => ({ name: o.name, kind: o.kind, ...(o.list ? { list: true } : {}), ...(o.optional ? { optional: true } : {}), ...(o.promises && Object.keys(o.promises).length ? { promises: { ...o.promises } } : {}) }));
  return {
    id: ref, kind: 'service', command: `${ref} (card ${card.id})`, summary: op.title,
    inputs, options, outputs, ...(op.count !== undefined ? { count: op.count } : {}), ...(op.paid ? { paid: true as const, uses: `your ${typeof card.name === 'string' ? card.name : card.id} account` } : {}),
    usualSeconds: op.seconds.usual, maxSeconds: op.seconds.longest,
    service: { card: card.id, cardHash: securityHash(card), capability, name, operation: structuredClone(op) },
  };
}

/**
 * The operation a reference names on the cards, or why a recipe may not use it: `operation-ref` (not
 * `<capability id>:<operation name>`), `operation-unknown` (no card has the capability, or the capability has no such
 * operation: the refusal names what it has), `operation-card-copy` (a user's or a project's copy of a shipped card that
 * the owner did not approve itself hides the shipped one: named by its path; an approved copy gives its operations,
 * pinned by its own hash), `operation-unapproved` (the card is not approved: the owner approves it).
 */
export function operationOnCards(ref: string, cards: { providers: ReadonlyMap<string, LoadedCard>; seeds?: ReadonlyMap<string, LoadedCard> }): { contract: ServiceContract } | OperationRefusal {
  const m = OPERATION_REF_RE.exec(ref);
  if (!m) return refusal('operation-ref', `"${ref.slice(0, 80)}" is not an operation's reference`, 'write "operation": "<capability id>:<operation name>" (pixelriver services show <provider> lists its operations)');
  const colon = ref.lastIndexOf(':');
  const capability = ref.slice(0, colon);
  const name = ref.slice(colon + 1);
  const card = cards.providers.get(m[1]);
  const cap = card?.capabilities.find((c) => c.id === capability);
  if (!card || !cap) return refusal('operation-unknown', `no provider card has the capability ${capability}`, `name a capability of a card (pixelriver services list; pixelriver services show ${m[1]})`);
  // a copy of a shipped card gives its operations only once the owner approved the copy itself: one that only shares the
  // shipped card's security hash rides an approval given to another file, and gives none
  if (card.layer !== 'seed' && cards.seeds?.has(card.id) && card.approvedBy !== 'approval') {
    return refusal('operation-card-copy', `the card ${card.id} a recipe would use is a copy at ${card.file}, which hides the shipped ${card.id} card and was not approved by the owner itself, so its operations are not used`, `ask the owner to review and approve the copy (pixelriver services approve ${card.id}), or remove or rename it to use the shipped card`);
  }
  const ops = isRecord(cap.operations) ? cap.operations : {};
  const names = Object.keys(ops);
  const op = Object.hasOwn(ops, name) ? ops[name] : undefined;
  if (!isRecord(op)) return refusal('operation-unknown', `${capability} has no operation ${name}${names.length ? ` (it has ${names.join(', ')})` : ' (it has none)'}`, names.length ? `name one of ${names.map((n) => `${capability}:${n}`).join(', ')}` : `pixelriver services show ${card.id} lists what its capabilities run`);
  if (card.review !== 'approved') return refusal('operation-unapproved', `the card ${card.id} is not approved, so a recipe does not use its operations`, `ask the owner to review and approve it: pixelriver services approve ${card.id}`);
  // a loaded card passed validateCard, which holds each operation to CardOperation
  return { contract: operationContract(ref, card, capability, name, op as CardOperation) };
}

/**
 * The operations on the provider cards a check or a plan made before a run reads (the cards of the PixelRiver home
 * and, with `projectRoot`, the game's): loaded once, when the first service step asks.
 */
export function cardOperations({ home, projectRoot = null, env = process.env, pluginRoot }: { home?: string; projectRoot?: string | null; env?: Record<string, string | undefined>; pluginRoot?: string } = {}): OperationLookup {
  let cards: ReturnType<typeof loadCards> | null = null;
  return (ref) => {
    cards ??= loadCards({ home: home ?? pixelriverHome(env), projectRoot, ...(pluginRoot ? { pluginRoot } : {}) });
    return operationOnCards(ref, cards);
  };
}

/** The operations a run pinned: each service contract of its header (an operation it does not pin is refused). */
export function pinnedOperations(contracts: Readonly<Record<string, StepType>>): OperationLookup {
  return (ref) => {
    const c = Object.hasOwn(contracts, ref) ? contracts[ref] : undefined;
    return isServiceContract(c) ? { contract: c } : refusal('operation-unpinned', `the run pins no operation ${ref.slice(0, 80)}`, 'start the run again: its header pins every operation its recipe uses');
  };
}

/** A service step's pin as a header holds it, checked for its shape (the runner checks the operation itself again), or null. */
export function servicePinOf(v: unknown): ServicePin | null {
  if (!isRecord(v)) return null;
  const { card, cardHash, capability, name, operation } = v;
  if (typeof card !== 'string' || typeof cardHash !== 'string' || !/^[0-9a-f]{64}$/.test(cardHash) || typeof capability !== 'string' || typeof name !== 'string' || !isRecord(operation)) return null;
  if (!OPERATION_REF_RE.test(`${capability}:${name}`) || !capability.startsWith(`${card}.`)) return null;
  if (!Array.isArray(operation.stages) || !Array.isArray(operation.outputs) || !Array.isArray(operation.download) || !isRecord(operation.seconds)) return null;
  // the runner holds the pinned operation to the card's rules before anything is sent (operationProblems)
  return { card, cardHash, capability, name, operation: operation as CardOperation };
}

/** Whether a contract is a service step's, with a pin of the right shape. */
export function isServiceContract(t: StepType | null | undefined): t is ServiceContract {
  return t?.kind === 'service' && servicePinOf((t as StepType & { service?: unknown }).service) !== null;
}

/** Whether an input port of a contract reads a job, not a file. */
export const isJobPort = (p: StepInput | null | undefined): p is JobInput => p !== null && p !== undefined && (p as StepInput & { job?: unknown }).job === true;

/** The operation's own option behind a service step's option, or null for a step type's option. */
export function opOptionOf(o: object | null | undefined): OpOption | null {
  const op: unknown = o && 'op' in o ? o.op : undefined;
  return isRecord(op) && typeof op.name === 'string' && typeof op.type === 'string' ? (op as OpOption) : null;
}

/**
 * The contract of a body: a tool's or a check's step type, a service step's operation, null for agent work and a choose
 * (and for a type or an operation that is not there). From a run's header when one is given (its pins), else a tool's
 * or a check's from the step types and a service step's from the operations given (none given: null, so no caller
 * reads the cards without saying so).
 */
export function contractOf(body: StepBody | null | undefined, src: ContractSource = {}): StepType | null {
  if (!body || body.type === null || (body.kind !== 'tool' && body.kind !== 'check' && body.kind !== 'service')) return null;
  if (src.header) {
    const c = Object.hasOwn(src.header.contracts, body.type) ? src.header.contracts[body.type] : undefined;
    return c && c.kind === body.kind && (body.kind !== 'service' || isServiceContract(c)) ? c : null;
  }
  if (body.kind !== 'service') {
    const t = stepType(body.type);
    return t && t.kind === body.kind ? t : null;
  }
  if (!src.operations) return null;
  const found = src.operations(body.type);
  return 'contract' in found ? found.contract : null;
}

/** A service step's contract with its pin, or null: for code that must tell a service step from a tool. */
export function serviceOf(body: StepBody | null | undefined, src: ContractSource): ServiceContract | null {
  const c = body?.kind === 'service' ? contractOf(body, src) : null;
  return isServiceContract(c) ? c : null;
}
