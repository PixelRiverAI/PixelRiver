// What a service step can cost, said before a run starts, and what its provider's balance says of it.
//   - A service step's price comes from its provider card's cost table (`cost.table`, services/pricing.mts tablePrice)
//     applied to each stage's create as the run will send it: the options in force (the step's `with`, a preset's and
//     the run's values, each option's default, a mapped option as the ids it sends, `takes` as the operation's count),
//     in the provider's own units. A multi-stage operation costs the sum of its stages (Tripo's free rig check, then the
//     rig). A value known only when the run starts (an input not given yet, a prompt file's text, a file, a job) prices
//     nothing unless the table reads it; where the table reads it, or has no row for the create, or the card has no
//     table, the cost is not known in advance and only the number of calls is said. A card keeps a price it cannot
//     confirm out of its table (an `unless` on the row), so such a create has no row and its cost is not known.
//   - Money: only where the card's cost note states one credit's price ("1 credit = $0.01"); a rate is never invented.
//   - The worst case is every try of every take; the best one try of each take, said only where the two differ.
//   - The balance is read only by the commands that make or plan a run (`recipe run`, `recipe fork`, `recipe check
//     --dry-run`), once per provider of a service step whose card has a balance request, with the balance request's own
//     short timeout. A read that fails is said and refuses nothing; a worst case above the balance is said, not
//     refused. Nothing the page server calls takes a balance reader: a run request made on a page is priced without one
//     and says "balance not read".
import { field, isRecord } from '../guards.mts';
import { count } from '../output.mts';
import { optionSentValue, optionValueProblem } from '../services/cards.mts';
import type { CardOperation, LoadedCard } from '../services/cards.mts';
import { creditRate, tablePrice } from '../services/pricing.mts';
import { UNSET, optionVars, renderTemplate, renderUrl, settleMarks } from '../services/templates.mts';
import { STEP_ID_RE } from './run-events.mts';
import type { PaidStep } from './spend.mts';

/** What a provider's balance said for a run: the credits left and this run's worst case there, or why it was not read. */
export type BalanceNote = { read: true; left: number; worst: number; short: boolean } | { read: false; why: string };

/**
 * A service step's price: in the provider's units (`units`), the worst case (`amount`), the best where it differs, one
 * call's (`perCall`) and each stage's; `money` in dollars where the card states a credit's price. `known: false` when
 * the card does not price the request in advance (`why`); `calls` either way. `balance` once a command read it.
 */
export type StepQuote = {
  provider: string; known: boolean; calls: number;
  units?: 'credits' | 'usd'; amount?: number; best?: number; perCall?: number;
  stages?: Array<{ stage: string; amount: number }>;
  money?: { usd: number; best?: number; rate: number };
  basis?: string; why?: string;
  balance?: BalanceNote;
};

/** A value known only when the run starts, as it stands in a create rendered for pricing: it names the option or input. */
const later = (name: string) => `\u0000pixelriver-later:${name}\u0000`;
const LATER_RE = /\u0000pixelriver-later:([^\u0000]+)\u0000/;
/** An option value the run fills in only when it starts (an input not given yet, a prompt file's text). */
export const LATER: unique symbol = Symbol('known when the run starts');

const round = (n: number) => Math.round(n * 1e6) / 1e6;

/** Each dot path of a rendered body that holds a value known only later, with the name it stands for. */
function laterPaths(v: unknown, at: string, out: Array<{ path: string; name: string }>): void {
  if (typeof v === 'string') {
    const m = LATER_RE.exec(v);
    if (m) out.push({ path: at, name: m[1] });
  } else if (Array.isArray(v)) {
    // a list's item that is known only later makes the list's own field unknown (its length is a perItem count)
    for (const x of v) laterPaths(x, at, out);
  } else if (isRecord(v)) {
    for (const [k, x] of Object.entries(v)) laterPaths(x, at ? `${at}.${k}` : k, out);
  }
}

/** The body paths a row of a cost table reads: its `when`, its `unless` and its `perItem`. */
const rowReads = (row: Record<string, unknown>) => [...(isRecord(row.when) ? Object.keys(row.when) : []), ...(isRecord(row.unless) ? Object.keys(row.unless) : []), ...(typeof row.perItem === 'string' ? [row.perItem] : [])];
const overlaps = (a: string, b: string) => a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);
const pathOf = (url: string) => {
  try {
    return new URL(url, 'https://host.invalid').pathname.replace(/\/+$/, '') || '/';
  } catch {
    return null;
  }
};

/**
 * One call's price of an operation by a cost table, a pure function of the operation as pinned, the option values in
 * force (`LATER` for one the run fills in when it starts) and the takes one call makes (the operation's `count`): each
 * stage's create rendered as the run will send it and priced, the stages summed. `{ why }` when it is not known.
 */
export function callPrice(operation: CardOperation, table: unknown, values: Readonly<Record<string, unknown>>, takes = 1): { units: 'credits' | 'usd'; amount: number; stages: Array<{ stage: string; amount: number }>; basis: string } | { why: string } {
  if (!Array.isArray(table)) return { why: 'the card has no cost table' };
  const vars: Record<string, unknown> = {};
  for (const o of operation.options ?? []) {
    const raw = operation.count === o.name ? takes : Object.hasOwn(values, o.name) ? values[o.name] : undefined;
    if (raw === LATER) {
      Object.assign(vars, { [o.name]: later(o.name) }, o.type === 'size' ? { [`${o.name}.width`]: later(o.name), [`${o.name}.height`]: later(o.name) } : {});
      continue;
    }
    const given = raw ?? o.default;
    if (given === undefined || given === null) {
      // left unset: a body field that holds only it is left out; a required one the run asks for (and refuses without)
      const v = o.optional ? UNSET : later(o.name);
      Object.assign(vars, { [o.name]: v }, o.type === 'size' ? { [`${o.name}.width`]: v, [`${o.name}.height`]: v } : {});
      continue;
    }
    const problem = optionValueProblem(o, given);
    if (problem) return { why: problem };
    Object.assign(vars, optionVars(o.name, o.type, optionSentValue(o, given)));
  }
  // files, jobs, the attempt's value and the earlier stages' jobs are known only when the run sends them
  for (const i of operation.inputs ?? []) Object.assign(vars, { [i.name]: later(i.name), [`${i.name}.type`]: later(i.name) });
  for (const word of ['tag', 'idempotency', 'job']) vars[word] = later(word);
  for (const s of operation.stages) vars[`${s.name}.job`] = later(`${s.name}.job`);
  const fail = (message: string) => new Error(message);
  const stages: Array<{ stage: string; amount: number }> = [];
  const bases: string[] = [];
  let units: 'credits' | 'usd' | null = null;
  for (const stage of operation.stages) {
    const { method, url, body } = stage.create;
    let path: string | null;
    let json: unknown;
    try {
      path = pathOf(url.includes('{{') ? renderUrl(url, vars, fail) : url);
      json = body === undefined ? {} : settleMarks(renderTemplate(body, vars, fail), fail).body;
    } catch (err) {
      return { why: `its ${stage.name} request does not render (${err instanceof Error ? err.message : String(err)})` };
    }
    if (path === null) return { why: `its ${stage.name} request has no path` };
    // a value known only later, read by a row of the table for this create: the price waits for it
    const unknown: Array<{ path: string; name: string }> = [];
    laterPaths(json, '', unknown);
    const rows = table.filter((r): r is Record<string, unknown> => isRecord(r) && typeof r.method === 'string' && r.method.toUpperCase() === method.toUpperCase() && typeof r.path === 'string' && (r.path.replace(/\/+$/, '') || '/') === path);
    const read = unknown.find((u) => rows.some((r) => rowReads(r).some((k) => overlaps(k, u.path))));
    if (read) return { why: `its price depends on ${read.name}, which is known only when the run starts` };
    const priced = tablePrice(table, { method, path, json });
    if (!priced || (priced.credits === undefined && priced.usd === undefined)) return { why: `the card's cost table has no row for ${method} ${path}` };
    if (priced.credits !== undefined && priced.usd !== undefined) return { why: `the card's cost table prices ${method} ${path} in both credits and dollars` };
    const unit = priced.credits !== undefined ? 'credits' : 'usd';
    if (units !== null && units !== unit) return { why: 'the card prices its stages in different units' };
    units = unit;
    stages.push({ stage: stage.name, amount: priced.credits ?? priced.usd ?? 0 });
    bases.push(priced.basis);
  }
  if (units === null) return { why: 'it has no stage to price' };
  return { units, amount: round(stages.reduce((n, s) => n + s.amount, 0)), stages, basis: bases.join('; ') };
}

/**
 * A service step's quote: one call's price (callPrice) times its calls. `takes` and `tries` as the spend door counts
 * them: an operation with a `count` makes its takes in one call a try, any other one call a take; the worst case is
 * every try, the best one try. `cost`: the capability's cost on the card (its table and note), or null when the card
 * cannot be read (`unread` says why).
 */
export function quoteOperation({ provider, operation, cost, values, takes, tries, unread }: { provider: string; operation: CardOperation; cost: unknown; values: Readonly<Record<string, unknown>>; takes: number; tries: number; unread?: string }): StepQuote {
  const perTry = operation.count !== undefined ? 1 : takes;
  const calls = perTry * tries;
  if (unread) return { provider, known: false, calls, why: unread };
  const one = callPrice(operation, field(cost, 'table'), values, operation.count !== undefined ? takes : 1);
  if ('why' in one) return { provider, known: false, calls, why: one.why };
  const amount = round(one.amount * calls);
  const best = round(one.amount * perTry);
  const rate = one.units === 'credits' ? creditRate(field(cost, 'note')) : null;
  return {
    provider, known: true, calls, units: one.units, amount, ...(best !== amount ? { best } : {}), perCall: one.amount, stages: one.stages,
    ...(rate !== null ? { money: { usd: round(amount * rate), ...(best !== amount ? { best: round(best * rate) } : {}), rate } } : {}),
    basis: one.basis,
  };
}

/** A figure in its units: "15 credits", "15 to 30 credits", "$0.40", "$0.40 to $1.20". */
function figure(units: 'credits' | 'usd', amount: number, best?: number): string {
  if (units === 'usd') return best !== undefined ? `$${best.toFixed(2)} to $${amount.toFixed(2)}` : `$${amount.toFixed(2)}`;
  return best !== undefined ? `${best} to ${count(amount, 'credit')}` : count(amount, 'credit');
}

/** A known quote in words, numbers first: "25 credits (check 0 + rig 25)", "40 credits ($0.40)". */
export function quoteWords(q: StepQuote): string {
  if (!q.known || q.units === undefined || q.amount === undefined) return `the cost is not known in advance (${q.why ?? 'the card does not price it'})`;
  const money = q.money ? ` (${figure('usd', q.money.usd, q.money.best)})` : '';
  const stages = q.stages && q.stages.length > 1 ? ` (${q.stages.map((s) => `${s.stage} ${s.amount}`).join(' + ')} a call)` : '';
  return `${figure(q.units, q.amount, q.best)}${money}${stages}`;
}

/** A provider's balance as a reader gives it: the credits left, why it was not read, or null when the card has no balance request. */
export type BalanceRead = { ok: true; left: number } | { ok: false; why: string } | null;
/** Reads one provider's balance (the default reads the card's balance request with the stored key; tests stand one in). */
export type BalanceReader = (provider: string) => Promise<BalanceRead>;

/**
 * The balances of the providers of a run's priced service steps, read once each, with the lines that say them: each
 * quote of a provider gets the note; a read that fails, or a worst case above the balance, is said and refuses nothing.
 */
export async function readBalances(paid: readonly PaidStep[], reader: BalanceReader): Promise<{ paid: PaidStep[]; lines: string[] }> {
  const providers = [...new Set(paid.flatMap((p) => (p.quote ? [p.quote.provider] : [])))];
  const notes = new Map<string, BalanceNote>();
  const lines: string[] = [];
  for (const provider of providers) {
    let read: BalanceRead;
    try {
      read = await reader(provider);
    } catch (err) {
      read = { ok: false, why: err instanceof Error ? err.message : String(err) };
    }
    if (read === null) continue;
    const mine = paid.flatMap((p) => (p.quote?.provider === provider ? [p.quote] : []));
    const known = mine.filter((q) => q.known && q.units === 'credits');
    const worst = round(known.reduce((n, q) => n + (q.amount ?? 0), 0));
    const unknown = mine.length - known.length;
    const rest = unknown ? `, and ${count(unknown, 'step')} whose cost is not known in advance` : '';
    if (!read.ok) {
      notes.set(provider, { read: false, why: read.why });
      lines.push(`balance: ${provider} not read (${read.why}); nothing is refused for it`);
      continue;
    }
    const short = worst > read.left;
    notes.set(provider, { read: true, left: read.left, worst, short });
    lines.push(short
      ? `balance: ${provider} ${count(read.left, 'credit')} left, under this run's worst case of ${count(worst, 'credit')}${rest}: the run can stop part way when they run out (pixelriver services balance ${provider}); nothing is refused for it`
      : `balance: ${provider} ${count(read.left, 'credit')} left; this run at most ${count(worst, 'credit')}${rest}`);
  }
  return { paid: paid.map((p) => (p.quote && notes.has(p.quote.provider) ? { ...p, quote: { ...p.quote, balance: notes.get(p.quote.provider) } } : p)), lines };
}

/**
 * The balance reader the commands use: the provider's card (the home's and the game's), its balance request (a user card
 * that replaced a shipped one borrows the shipped request on its own hosts), the game's credential for it, one read with
 * the balance request's timeout. It writes nothing. Null for a card with no balance request. A run whose steps are
 * stand-ins (`PIXELRIVER_TEST_EXECUTORS`) spends nothing, so nothing is read for it.
 */
export function balanceReader({ root, home, env, cwd }: { root: string | null; home: string; env: Record<string, string | undefined>; cwd: string }): BalanceReader {
  if (env.PIXELRIVER_TEST_EXECUTORS) return async () => ({ ok: false, why: 'the steps run as stand-ins (PIXELRIVER_TEST_EXECUTORS), which spend nothing' });
  let cards: { providers: Map<string, LoadedCard>; seeds?: Map<string, LoadedCard> } | null = null;
  return async (provider) => {
    const [{ loadCards }, { balanceCard, creditsLeft, BALANCE_TIMEOUT_MS }, { credentialForProvider, resolveCredentialWithReason }, { runBalance }, { commandBackend, envBackend, osBackend }] = await Promise.all([
      import('../services/cards.mts'),
      import('../services/balances.mts'),
      import('../services/credentials.mts'),
      import('../services/card-requests.mts'),
      import('../services/keystore.mts'),
    ]);
    cards ??= loadCards({ home, projectRoot: root });
    const card = cards.providers.get(provider);
    if (!card) return { ok: false, why: `no ${provider} card here` };
    const request = balanceCard(card, cards);
    if (!request) return null;
    if (card.review !== 'approved') return { ok: false, why: `the ${provider} card is not approved` };
    const name = credentialForProvider(root, provider);
    const backends = { os: osBackend({ env, home }), env: envBackend({ env }), command: commandBackend({ env, cwd }) };
    const res = await resolveCredentialWithReason({ name, cards, home, env, backends, expectProvider: provider });
    if (!res.resolved) return { ok: false, why: `no ${name} key could be read${res.reason ? ` (${res.reason})` : ''}: pixelriver keys add ${provider}` };
    const r = await runBalance({ provider: request, values: res.resolved.values, timeoutMs: BALANCE_TIMEOUT_MS });
    if (!r.ok) return { ok: false, why: r.error ?? `HTTP ${r.status}` };
    const left = creditsLeft(r.extract);
    return left ? { ok: true, left: left.left } : { ok: false, why: 'the balance answer holds no credit figure' };
  };
}

/**
 * Why a paid step has no figure by the readiness facts kept: its variant in force needs a key, is not ready for another
 * reason, or was not looked up (the facts hold no answer for it).
 */
export type PriceLack = 'needs-key' | 'not-ready' | 'unchecked';
const PRICE_LACKS: readonly string[] = ['needs-key', 'not-ready', 'unchecked'];
/** Each lack in the words its label says. */
const LACK_LABEL: Readonly<Record<PriceLack, string>> = Object.freeze({ 'needs-key': 'needs key', 'not-ready': 'not ready', unchecked: 'not known' });
/** A paid step's price as a run request keeps it for the page: numbers and a label of a few words, or what it lacks. */
export type PagePriceStep = { step: string; provider: string | null; calls: number; known: boolean; units?: 'credits' | 'usd'; amount?: number; best?: number; usd?: number; label: string; lack?: PriceLack };
/**
 * A request keeps the readiness lookup time in `at`. A null time supplies no price. Only
 * `noCharge` records a plan proven to need no money independently of those facts. Views of
 * that plan and requests from before the lookup time was kept omit the time.
 */
export type PagePrice = { steps: PagePriceStep[]; balance: 'not read'; at?: string | null; freeTool?: true; noCharge?: true };
const CODEX_PLAN = 'Codex plan';

/** The page's label of a figure: "15 credits", "15–30 credits", "$0.40", "40 credits · $0.40". */
const pageLabel = (units: 'credits' | 'usd', amount: number, best?: number, usd?: number) =>
  `${units === 'usd' ? (best !== undefined ? `$${best.toFixed(2)}–$${amount.toFixed(2)}` : `$${amount.toFixed(2)}`) : `${best !== undefined ? `${best}–` : ''}${amount} credits`}${usd !== undefined ? ` · $${usd.toFixed(2)}` : ''}`;

/**
 * The price a run request keeps (made where no balance is read: it says so). With `facts`, priced by the readiness facts
 * kept: none kept (`at` null) prices no step; a step `lacks` names is said by its lack, never by a figure of a variant
 * that would not run.
 */
export function pagePrice(paid: readonly PaidStep[], facts?: { at: string | null; lacks: Readonly<Record<string, PriceLack>> }): PagePrice {
  if (facts && facts.at === null) return { steps: [], balance: 'not read', at: null };
  const steps = paid.map((p): PagePriceStep => {
    const base = { step: p.step, provider: p.provider, calls: p.calls };
    const lack = facts && Object.hasOwn(facts.lacks, p.step) ? facts.lacks[p.step] : undefined;
    if (lack !== undefined) return { ...base, known: false, label: LACK_LABEL[lack], lack };
    const q = p.quote;
    if (q) {
      if (!q.known || q.units === undefined || q.amount === undefined) return { ...base, known: false, label: 'cost unknown' };
      const usd = q.money?.usd;
      return { ...base, known: true, units: q.units, amount: q.amount, ...(q.best !== undefined ? { best: q.best } : {}), ...(usd !== undefined ? { usd } : {}), label: pageLabel(q.units, q.amount, q.best, usd) };
    }
    if (p.unit === 'codex run') return { ...base, known: false, label: CODEX_PLAN };
    const credits = p.total?.credits;
    const usd = p.total?.usd;
    if (credits !== undefined) return { ...base, known: true, units: 'credits', amount: credits, ...(usd !== undefined ? { usd } : {}), label: pageLabel('credits', credits, undefined, usd) };
    if (usd !== undefined) return { ...base, known: true, units: 'usd', amount: usd, label: pageLabel('usd', usd) };
    return { ...base, known: false, label: 'cost unknown' };
  });
  return { steps, balance: 'not read', ...(facts ? { at: facts.at } : {}) };
}

const MAX_PRICE_STEPS = 200;
/** A provider as a paid step names it: a card id, or the words for one decided at the call ("openai (or codex when…)"). */
const PROVIDER_RE = /^[a-z0-9][a-z0-9 ().,-]{0,79}$/i;
const LABEL_RE = /^[A-Za-z0-9 .,$–·()-]{1,40}$/;
const amountOk = (v: unknown) => v === undefined || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e9);

/**
 * A run request's price as request.json holds it, checked: the price, null when the request has none (one written
 * before requests were priced, a re-roll's), undefined when it does not check out (changed by hand).
 */
export function pagePriceOf(v: unknown): PagePrice | null | undefined {
  if (v === null || v === undefined) return null;
  if (!isRecord(v) || v.balance !== 'not read' || !Array.isArray(v.steps) || v.steps.length > MAX_PRICE_STEPS) return undefined;
  if (!(v.at === undefined || v.at === null || (typeof v.at === 'string' && AT_RE.test(v.at)))) return undefined;
  const at = v.at === undefined ? {} : { at: v.at };
  const steps: PagePriceStep[] = [];
  for (const s of v.steps) {
    if (!isRecord(s)) return undefined;
    const { step, provider, calls, known, units, amount, best, usd, label, lack } = s;
    if (!(lack === undefined || (typeof lack === 'string' && PRICE_LACKS.includes(lack)))) return undefined;
    if (typeof step !== 'string' || !STEP_ID_RE.test(step) || !(provider === null || (typeof provider === 'string' && PROVIDER_RE.test(provider)))) return undefined;
    if (typeof calls !== 'number' || !Number.isSafeInteger(calls) || calls < 0 || typeof known !== 'boolean' || typeof label !== 'string' || !LABEL_RE.test(label)) return undefined;
    if (!(units === undefined || units === 'credits' || units === 'usd') || ![amount, best, usd].every(amountOk) || (known && (units === undefined || amount === undefined))) return undefined;
    steps.push({ step, provider, calls, known, ...(units !== undefined ? { units } : {}), ...(typeof amount === 'number' ? { amount } : {}), ...(typeof best === 'number' ? { best } : {}), ...(typeof usd === 'number' ? { usd } : {}), label, ...(typeof lack === 'string' && isPriceLack(lack) ? { lack } : {}) });
  }
  // A dated empty estimate used to omit agent tools. Only a checked free tool earns this distinction.
  if (v.freeTool !== undefined && (v.freeTool !== true || steps.length || typeof v.at !== 'string')) return undefined;
  if (v.noCharge !== undefined) {
    if (v.noCharge !== true || v.at !== null || steps.some(s => s.provider !== 'codex' || s.label !== CODEX_PLAN ||
      s.calls < 1 || s.known || s.lack !== undefined || s.units !== undefined || s.amount !== undefined ||
      s.best !== undefined || s.usd !== undefined)) return undefined;
    return { steps, balance: 'not read', at: null, noCharge: true };
  }
  return { steps, balance: 'not read', ...at, ...(v.freeTool ? { freeTool: true } : {}) };
}

const isPriceLack = (v: string): v is PriceLack => PRICE_LACKS.includes(v);
/** The time readiness facts were looked up, as toISOString writes it. */
const AT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
