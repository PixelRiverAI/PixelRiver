// `pixelriver services setup` (and the gateway's `services_status` with `setup: true`): everything the agent needs for the
// setup conversation in one read-only call. It is built from the status rows (`servicesStatus`) and the ranking of
// `suggest`, so it knows no product: every name, price tier, plan, license and "common account" mark comes from the
// cards.
//   - found: what is usable now (ready, free, unverified), grouped by where it comes from: API keys (credential names
//     only, never values), CLIs, apps, local servers, MCP servers already set up in a host (Claude Code, Codex, Copilot
//     CLI, Cursor, VS Code), the host's own tools, free sources, and the agent's own code-made work;
//   - askAbout: per need, the services the user may already have (an account, a login, an app that is installed
//     somewhere detection did not look; never a local server that is not answering: that is a local/offline
//     suggestion, not an account). The cards' common accounts (`commonAccount`) come first and always, then the
//     trait-ranked ones: MAX_ASK, or ASK_OVERFLOW more after the common accounts so the trait-ranked ones still show.
//     Each carries its price tier (from `cost.tier`, verified on a seed card only: tiers are outside the approval hash;
//     read from the wording when a card has none; unverified prices never rank as cheap), cost, free tier, the license
//     on the plan it would be used on and how to connect it;
//   - checklist: at most MAX_CHECKLIST lines for ONE question: the general AI accounts (common accounts with text or
//     decision models) ranked by how widely they are held (`commonAccount: <rank>`), then the need-specific common
//     accounts, then the rest of askAbout; generalAccounts lists the general AI accounts not connected yet;
//   - suggest: per need, by setup effort: the agent's code-made option (ready now), then at most MAX_SUGGEST services
//     that need only a key or a login (free tiers first), then at most one that needs an install or a start, labelled
//     as the local/offline option;
//   - attention: a rejected key, a stale card, a card waiting for the user's approval.
// Commands are marked by who runs them: "you run" (the agent), "the user …" (a login, a start, an approval). Two
// things shape the wording and are kept apart: `host`, the host family the session runs in (which host an MCP connect
// command names), and `gateway`, whether the caller is the MCP gateway (a key goes through its keys_add tool, and
// every command for the user is the absolute relay the gateway adds, never a bare `pixelriver`). A Codex session
// always works through the gateway.
// Needs come from --need, else from the game's traits (TRAIT_NEEDS: asset kinds only), else every asset kind.
import { PROJECT_FILE, readProject } from '../project.mts';
import { isRecord } from '../guards.mts';
import { grantedView, grants } from '../machine-record.mts';
import { programNameList } from './apppaths.mts';
import { COST_TIERS, findCapability, isSignInRoute } from './cards.mts';
import type { LoadedCard } from './cards.mts';
import { USABLE_STATES, rowLicense } from './detect.mts';
import type { Row } from './detect.mts';
import { ID_RE, keyAddCommand } from './pathutil.mts';
import { AGENT_PROVIDER, suggestResult } from './suggest.mts';

/** Every asset kind setup asks about when the game has no traits yet. */
export const ASSET_NEEDS = Object.freeze(['image-gen', '3d-gen', 'sfx-gen', 'music-gen', 'voice-tts', 'text', 'decision']);
/** Needs every game with traits has: art and UI images, sound effects, music. */
export const BASE_NEEDS = Object.freeze(['image-gen', 'sfx-gen', 'music-gen']);
/** The extra asset needs a game trait implies (traits the new-game interview records; others add nothing). */
export const TRAIT_NEEDS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  '3d': ['3d-gen'],
  '3d-lowpoly': ['3d-gen'],
  '3d-realistic': ['3d-gen'],
  voice: ['voice-tts'],
  narrative: ['text'],
});
/** The states of a service the user may already have, but that is not connected here yet. */
export const ASK_STATES = Object.freeze(['needs-key', 'needs-login', 'logged-out', 'not-running', 'not-installed']);
/** States that need the user's attention before the service can be used at all. */
export const ATTENTION_STATES = Object.freeze(['invalid-key', 'stale', 'unreviewed']);
export const MAX_ASK = 4;
/** With common accounts in the list, askAbout may run this many over MAX_ASK so the trait-ranked ones still show. */
export const ASK_OVERFLOW = 2;
export const MAX_SUGGEST = 2;
export const MAX_CHECKLIST = 8;
export const MAX_GENERAL = 5;
/** Kinds that make a common account a general AI account: a key for them helps later (dialogue, decisions). */
const GENERAL_KINDS = new Set(['text', 'decision']);
/** Where a found service comes from, in the order setup lists them. */
export const FOUND_GROUPS: Readonly<Record<string, string>> = Object.freeze({
  keys: 'API keys',
  clis: 'CLIs',
  apps: 'Apps',
  localServers: 'Local servers',
  mcpServers: 'MCP servers (set up in a host)',
  host: 'Built into this host',
  free: 'Free sources',
  codeMade: 'Code-made by your agent',
});
/** Price tiers, cheapest first; `unknown` (no tier and nothing in the wording) last. */
export const PRICE_ORDER = Object.freeze([...COST_TIERS, 'unknown']);
/** The hosts `pixelriver services connect` registers an MCP server with. */
export const CONNECT_HOSTS = Object.freeze(['claude', 'codex']);

const LIST_ITEM_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const MAX_LIST_ITEMS = 16;
const USABLE = new Set(USABLE_STATES);
const ASK = new Set(ASK_STATES);
const MCP_SURFACES = new Set(['mcp-remote', 'mcp-stdio']);
const LICENSE_RANK = (commercial: unknown) => (commercial === true ? 0 : commercial === 'conditional' ? 1 : commercial === false ? 3 : 2);

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const norm = (s: unknown) => String(s).trim().toLowerCase();
const uniq = <T,>(list: Iterable<T>) => [...new Set(list)];

/** One entry of the errors a setup reports: a file and what is wrong with it. */
type SetupError = { source: string; message: string };
/** The cards setup reads: what findCapability takes. */
type Cards = Parameters<typeof findCapability>[0];
/** One capability of a card, as findCapability returns it. */
type CardCapability = NonNullable<ReturnType<typeof findCapability>>['capability'];

// ------------------------------------------------------------------------------------------------ needs

/** The traits in pixelriver/project.json (id-shaped strings only); a project file that does not parse is reported, not fatal. */
export function projectTraits(projectRoot: string | null | undefined, errors: SetupError[] = []) {
  if (!projectRoot) return [];
  try {
    const traits = readProject(projectRoot).traits;
    return Array.isArray(traits) ? uniq(traits.filter((t) => typeof t === 'string' && LIST_ITEM_RE.test(t.trim())).map((t) => t.trim())).slice(0, MAX_LIST_ITEMS) : [];
  } catch {
    errors.push({ source: PROJECT_FILE.replace(/\\/g, '/'), message: 'is not valid JSON; traits ignored' });
    return [];
  }
}

const PAID_MODES = Object.freeze(['approved', 'ask', 'free-only']);

/**
 * What pixelriver/project.json records about paid calls, as the user's yes on this machine stands (machine-record.mts
 * grantedView): `{ mode, budgets }`. `mode` is `services.paid` (`approved`: the user or the first request said yes to
 * paid services for this project; `ask`; `free-only`) or null when unset; `budgets` the services with a budget
 * allowance with a sum (`services.<id>.allowance`, a yes up to that amount, but none in a free-only game). An `approved` or a budget that a
 * cloned or copied project.json carries, and nobody confirmed on this machine (`pixelriver project set`), is unset here
 * and named in `unconfirmed` (only when there is one). Null with no project or an unreadable project.json.
 * @param [opts] the PixelRiver home (default: the one `env` names) that holds the confirmations
 */
export function paidApproval(projectRoot: string | null, { env = process.env, home }: { env?: Record<string, string | undefined>; home?: string } = {}): { mode: string | null; budgets: string[]; unconfirmed?: string[] } | null {
  if (!projectRoot) return null;
  let project;
  try {
    project = readProject(projectRoot);
  } catch {
    return null;
  }
  const granted = grantedView(projectRoot, project, { env, ...(home ? { home } : {}) });
  const services: Record<string, unknown> = isRecord(granted.project.services) ? granted.project.services : {};
  const paid = services.paid;
  const mode = typeof paid === 'string' && PAID_MODES.includes(paid) ? paid : null;
  const budgets = Object.entries(services)
    .filter(([id, s]) => LIST_ITEM_RE.test(id) && isRecord(s) && grants(`services.${id}.allowance`, s.allowance))
    .map(([id]) => id)
    .sort();
  const unconfirmed = granted.unconfirmed.filter((k) => k.startsWith('services.'));
  return unconfirmed.length ? { mode, budgets, unconfirmed } : { mode, budgets };
}

/**
 * The hands-off lines about paid calls, by what pixelriver/project.json records as the user's yes on this machine
 * stands (`paidApproval`): a go-ahead nobody confirmed here gets a line that says so, and counts as none.
 */
function handsOffPaidLines(handsOff: string, paid: ReturnType<typeof paidApproval> | undefined) {
  const lines = paidLines(handsOff, paid);
  if (!paid?.unconfirmed?.length) return lines;
  // before the report line: every other line is a sentence of its own
  return [
    ...lines.slice(0, -1),
    `  pixelriver/project.json also names a paid go-ahead the user has not given on this machine (${paid.unconfirmed.join(', ')}:`,
    '  a cloned or copied project carries it), so it approves nothing here.',
    ...lines.slice(-1),
  ];
}

function paidLines(handsOff: string, paid: ReturnType<typeof paidApproval> | undefined) {
  const head = `Hands-off (${handsOff}): ask the user nothing.`;
  const report = '  The services below are for your final report (what a key would add), not a question.';
  if (paid?.mode === 'approved') {
    return [
      `${head} Paid services are approved for this project (pixelriver/project.json services.paid): use the usable ones the`,
      '  game needs, within each allowance, and follow the stop rules (services.onOutOfCredits). Free sources and code still count.',
      report,
    ];
  }
  if (paid?.mode === 'free-only') {
    return [`${head} Build with what is usable now, free sources and code; no paid call (services.paid is free-only).`, report];
  }
  if (paid?.budgets?.length) {
    return [
      `${head} Paid calls are approved within the budgets of ${paid.budgets.join(', ')} (services.<id>.allowance); any`,
      "  other paid call needs the user's yes. Build the rest with what is usable now, free sources and code.",
      report,
    ];
  }
  return [
    `${head} Build with what is usable now, free sources and code; no paid call`,
    "  without the user's yes (when the user's request says paid services are fine: pixelriver project set services.paid=approved --user-approved \"<their words>\").",
    report,
  ];
}

/** The asset needs `traits` imply: the base needs plus each trait's extras, in ASSET_NEEDS order. */
export function needsForTraits(traits: unknown) {
  const wanted = new Set(BASE_NEEDS);
  for (const t of Array.isArray(traits) ? traits : []) for (const n of TRAIT_NEEDS[norm(t)] ?? []) wanted.add(n);
  return ASSET_NEEDS.filter((n) => wanted.has(n));
}

/**
 * The needs setup covers and where they came from: `--need` (`flag`), else the traits' asset needs (`traits`), else
 * every asset kind (`default`).
 */
export function resolveNeeds({ need = null, traits = [] }: { need?: string[] | null; traits?: string[] } = {}): { needs: string[]; needsFrom: 'flag' | 'traits' | 'default' } {
  if (Array.isArray(need) && need.length) return { needs: uniq(need), needsFrom: 'flag' };
  if (Array.isArray(traits) && traits.length) return { needs: needsForTraits(traits), needsFrom: 'traits' };
  return { needs: [...ASSET_NEEDS], needsFrom: 'default' };
}

// --------------------------------------------------------------------------------------- card facts

const providersOf = (cards: unknown) => (cards instanceof Map ? cards : isRecord(cards) && cards.providers instanceof Map ? cards.providers : new Map((Array.isArray(cards) ? cards : []).filter((c) => isRecord(c) && isText(c.id)).map((c) => [c.id, c])));
const authKind = (card: LoadedCard | undefined) => (isRecord(card?.auth) && isText(card.auth.kind) ? card.auth.kind : 'none');
const isFreePlan = (p: Record<string, unknown>) => p.id === 'free' || (isText(p.label) && /\bfree\b/i.test(p.label));
/** A common account's rank: its `commonAccount` number (1 = the most widely held), `true` after every ranked one. */
const commonRank = (card: LoadedCard | undefined) => (Number.isInteger(card?.commonAccount) && card!.commonAccount >= 1 ? card!.commonAccount : card?.commonAccount === true ? 10_000 : null);
/** A local server detection did not find answering: a local/offline suggestion, never an account to ask about. */
const undetectedServer = (r: Row) => r.surface === 'local-server' && (r.state === 'not-running' || r.state === 'not-installed');
const planLabel = (p: { id: string; label?: unknown }) => (isText(p.label) ? clip(p.label.trim(), 80) : p.id);
const capabilityOf = (cards: Cards, row: Row) => findCapability(cards, row.capability)?.capability ?? null;

/** The card's plans this capability has license terms for (`license.byPlan` keys), as `{ id, label, api }`. */
function licensedPlans(card: LoadedCard | undefined, capability: CardCapability | null) {
  const byPlan = isRecord(capability?.license?.byPlan) ? capability.license.byPlan : null;
  const plans = Array.isArray(card?.plans) ? card.plans.filter((p) => isRecord(p) && isText(p.id)) : [];
  return byPlan ? plans.filter((p) => Object.hasOwn(byPlan, p.id)) : [];
}

/**
 * The card's free plan, when it can be used for this capability: not marked `api: false` (a sign-in route works on it
 * all the same: no key is involved), and (when the capability has per-plan license terms) one they cover.
 */
function freePlanFor(card: LoadedCard | undefined, capability: CardCapability | null) {
  const plans = Array.isArray(card?.plans) ? card.plans.filter((p) => isRecord(p) && isText(p.id)) : [];
  const plan = plans.find((p) => p.id === 'free') ?? plans.find(isFreePlan);
  if (!plan || (plan.api === false && !isSignInRoute(card, capability))) return null;
  const byPlan = isRecord(capability?.license?.byPlan) ? capability.license.byPlan : null;
  if (byPlan && Object.keys(byPlan).some((k) => k !== '*') && !Object.hasOwn(byPlan, plan.id)) return null;
  return plan;
}

/**
 * What using it costs: the card's `cost.tier` (`free`, `free-tier`, `paid`, `subscription`). It counts as verified
 * only on a seed card: the tier is outside the approval hash, so a user or project card can change it after the user
 * approved the card (and a user copy of a seed card is approved by its security hash alone). A card without one is
 * read from its wording and marked `verified: false`: a cost note that
 * starts with "free" (alone: `free`, else `free-tier`), a usable free plan (`free-tier`), a program or library with no
 * key, no cost note and a license that allows commercial use (`free`), a price in the note (`paid`), else `unknown`.
 */
export function priceOf(row: Row, card: LoadedCard | undefined, cards: Cards): { price: string; verified: boolean } {
  if (COST_TIERS.includes(row.costTier)) return { price: row.costTier!, verified: card?.layer === 'seed' }; // COST_TIERS holds no undefined
  const note = isText(row.cost) ? row.cost.trim() : '';
  let price = 'unknown';
  if (/^free\s*(?:[:;,.(]|$)/i.test(note)) price = 'free';
  else if (/^free\b/i.test(note)) price = 'free-tier';
  else if (freePlanFor(card, capabilityOf(cards, row))) price = 'free-tier';
  else if (!note && authKind(card) === 'none' && (row.license?.commercial === true || row.license?.commercial === 'conditional')) price = 'free';
  else if (/\$\s?\d/.test(note)) price = 'paid';
  return { price, verified: false };
}

function licenseFlag(commercial: unknown) {
  if (commercial === true) return 'commercial use ok';
  if (commercial === 'conditional') return 'commercial use conditional';
  if (commercial === false) return 'not cleared for commercial games';
  return 'license unknown';
}

/**
 * One line: the license on the plan the user would use it on. A free tier: the free plan's terms. Otherwise, of the
 * plans the capability has terms for, those that can make its calls (not `api: false`; not the free plan when the
 * tier says it costs money), the most restrictive. Else the row's terms (most restrictive when the plan is unknown).
 */
function licenseCaveat(row: Row, card: LoadedCard | undefined, cards: Cards, price: string) {
  const capability = capabilityOf(cards, row);
  let chosen = null;
  if (price === 'free-tier') chosen = freePlanFor(card, capability);
  if (!chosen) {
    const costs = price === 'paid' || price === 'subscription';
    const usable = licensedPlans(card, capability).filter((p) => (p.api !== false || isSignInRoute(card, capability)) && !(costs && isFreePlan(p)));
    if (usable.length && usable.length < licensedPlans(card, capability).length) {
      // usable is not empty, so licensedPlans found capability.license.byPlan an object
      chosen = usable.map((p) => ({ p, rank: LICENSE_RANK(capability!.license!.byPlan[p.id]?.commercial) })).sort((a, b) => b.rank - a.rank)[0].p;
    }
  }
  const lic = chosen && capability ? rowLicense(capability, chosen.id) : isRecord(row.license) ? row.license : { commercial: null, summary: 'no license terms on the card' };
  const summary = lic.summary ?? 'no license terms on the card';
  const label = chosen ? planLabel(chosen) : null;
  // "Free plan: Free plan: …" never: the plan is named once, by the summary when it already starts with it
  const named = label && norm(summary).startsWith(norm(label).split(/[\s(]/)[0]);
  return clip(`${label && !named ? `${label} plan: ` : ''}${licenseFlag(lic.commercial)}: ${summary}`, 220);
}

function freeTierOf(row: Row, card: LoadedCard | undefined, cards: Cards, price: string) {
  if (price === 'free') return 'free';
  if (price !== 'free-tier') return null;
  const plan = freePlanFor(card, capabilityOf(cards, row));
  if (plan) return planLabel(plan);
  return isText(row.cost) ? clip(row.cost.trim(), 100) : 'yes';
}

/**
 * How it is connected. `command` is always a shell command the agent runs; prose goes to `hint`. Through the gateway a
 * key has no `command`: `tool: 'keys_add'` with its `args`, then `keys_wait`. An MCP server gets the command for `host`
 * (`claude` or `codex`), and `hosts` holds both; under another host (copilot, cursor, …), which connect cannot register
 * with, it is `via: 'mcp-by-hand'`: the user adds the server entry `pixelriver services show <id>` prints.
 */
function connectOf(row: Row, card: LoadedCard | undefined, host: string | null, gateway: boolean) {
  const id = row.provider;
  const mcpConnect = () => {
    const hosts = Object.fromEntries(CONNECT_HOSTS.map((h) => [h, `pixelriver services connect ${id} --host ${h}`]));
    if (isText(host) && !CONNECT_HOSTS.includes(host)) return { via: 'mcp-by-hand' as const, command: `pixelriver services show ${id}`, host, hosts };
    return { via: 'mcp-connect' as const, command: hosts[host ?? 'claude'], hosts };
  };
  switch (row.state) {
    case 'needs-key': {
      const credential = isText(row.credential) ? row.credential : id;
      // through the gateway a key goes to its tool, never a shell command (under Codex: no network, a read-only key store)
      if (gateway) return { via: 'keys-add' as const, tool: 'keys_add', args: { name: credential, provider: id }, then: 'keys_wait', credential, provider: id };
      return { via: 'keys-add' as const, command: keyAddCommand(credential, id), then: `pixelriver keys wait ${credential}`, credential, provider: id };
    }
    case 'needs-login':
      return mcpConnect();
    case 'logged-out':
      return { via: 'login' as const, command: `pixelriver services show ${id}`, hint: row.how };
    case 'not-running':
      return { via: 'start' as const, command: `pixelriver services show ${id}`, hint: row.how };
    default: {
      if (MCP_SURFACES.has(row.surface)) return mcpConnect();
      const names = programNameList(card);
      if (names.length) return { via: 'app-path' as const, command: `pixelriver services app-path ${id} "<full path to ${names[0]}>"`, programs: names, install: `pixelriver services show ${id}` };
      return { via: 'install' as const, command: `pixelriver services show ${id}` };
    }
  }
}

/**
 * Setup effort: 0 usable now; 1 a key or a login (an account: a hosted service, a CLI to log in, an MCP server to
 * register); 2 an install or a start (a local server, an app, a local MCP program).
 */
function effortOf(row: Row) {
  if (USABLE.has(row.state)) return 0;
  if (row.state === 'needs-key' || row.state === 'needs-login' || row.state === 'logged-out') return 1;
  if (row.state === 'not-installed' && row.surface === 'mcp-remote') return 1;
  return 2;
}

/** The requested traits a row matches (its traits or provides; `any` never counts). */
function traitFit(row: Row, traits: string[]) {
  const tags = new Set([...(Array.isArray(row.provides) ? row.provides : []), ...(Array.isArray(row.traits) ? row.traits : [])].filter(isText).map(norm));
  return traits.filter((t) => t !== 'any' && tags.has(t)).length;
}

// ------------------------------------------------------------------------------------------------ found

function groupOf(row: Row) {
  if (row.provider === AGENT_PROVIDER) return 'codeMade';
  if (isRecord(row.mcp)) return 'mcpServers';
  if (isText(row.credential)) return 'keys';
  if (row.surface === 'local-server') return 'localServers';
  if (row.surface === 'app') return 'apps';
  if (row.surface === 'cli') return 'clis';
  if (row.surface === 'host-native') return row.state === 'free' ? 'free' : 'host';
  if (row.state === 'free') return 'free';
  return isText(row.path) ? 'apps' : 'host';
}

/** Where a stored credential's value comes from: the OS key store, an env var or a command (metadata only). */
function keySource(credentials: unknown, name: string) {
  const meta = isRecord(credentials) && Object.hasOwn(credentials, name) && isRecord(credentials[name]) ? credentials[name] : null;
  if (!meta) return 'env';
  const backends = uniq(Object.values(isRecord(meta.fields) ? meta.fields : {}).filter(isRecord).map((f) => f.backend));
  if (backends.includes('env')) return 'env';
  if (backends.includes('command')) return 'command';
  return 'key store';
}

/** One entry of a found group: a provider (under keys: a credential), its capabilities and what was found for it. */
type FoundEntry = {
  provider: string; name: string; capabilities: string[]; credential?: string; source?: string; state?: string; plan?: string; credits?: number | string;
  servers?: Array<NonNullable<Row['mcp']>>; path?: string; version?: string; userPath?: true; over?: { path: string; version: string }; detail?: string; [key: string]: unknown;
};

function foundGroups(rows: Row[], credentials: unknown) {
  const groups = Object.fromEntries(Object.keys(FOUND_GROUPS).map((g) => [g, new Map<string | undefined, FoundEntry>()]));
  for (const row of rows) {
    if (!USABLE.has(row.state) || row.review !== 'approved') continue;
    const group = groupOf(row);
    const map = groups[group];
    const key = group === 'keys' ? row.credential : row.provider;
    const entry: FoundEntry = map.get(key) ?? { provider: row.provider, name: row.name ?? row.provider, capabilities: [] };
    entry.capabilities.push(row.capability);
    if (group === 'keys') {
      Object.assign(entry, { credential: row.credential, source: keySource(credentials, row.credential!) }); // groupOf gives 'keys' only when isText(row.credential)
      if (!entry.state || row.state === 'ready') entry.state = row.state;
      if (isText(row.plan)) entry.plan = row.plan;
      if (row.credits !== undefined) entry.credits = row.credits;
    } else if (group === 'mcpServers') {
      // each text is JSON.stringify of row.mcp (a record: groupOf) or of a server kept before; the parse checks no field
      entry.servers = uniq([...(entry.servers ?? []).map((s: unknown) => JSON.stringify(s)), JSON.stringify(row.mcp)]).map((s) => JSON.parse(s) as NonNullable<Row['mcp']>);
    } else if (group !== 'free' && group !== 'codeMade') {
      if (!entry.state || row.state === 'ready') entry.state = row.state;
      if (isText(row.path) && !entry.path) entry.path = row.path;
      if (isText(row.version) && !entry.version) entry.version = row.version;
      if (row.userPath === true) entry.userPath = true;
      // a newer install taken over an older copy first on PATH (detect.mts overMark)
      if (isRecord(row.over) && isText(row.over.path) && isText(row.over.version) && !entry.over) entry.over = { path: row.over.path, version: row.over.version };
      if (isText(row.detail) && !entry.detail && row.state !== 'ready') entry.detail = row.detail;
    }
    map.set(key, entry);
  }
  // A provider found both as a CLI and as an app is listed once, as an app (its CLI mode comes with it).
  for (const [id, cli] of groups.clis) {
    const app = groups.apps.get(id);
    if (!app) continue;
    app.capabilities.push(...cli.capabilities);
    for (const k of ['path', 'version', 'userPath', 'over']) if (app[k] === undefined && cli[k] !== undefined) app[k] = cli[k];
    groups.clis.delete(id);
  }
  return Object.fromEntries(Object.entries(groups).map(([g, map]) => [g, [...map.values()].map((e) => ({ ...e, capabilities: uniq(e.capabilities) }))]));
}

// ------------------------------------------------------------------------------------- ask and suggest

function candidateBase(row: Row, card: LoadedCard | undefined, cards: Cards, host: string | null, gateway: boolean) {
  const { price, verified } = priceOf(row, card, cards);
  return {
    provider: row.provider,
    name: row.name ?? row.provider,
    capability: row.capability,
    state: row.state,
    effort: effortOf(row) === 1 ? 'account' : 'install',
    price,
    priceVerified: verified,
    cost: isText(row.cost) ? row.cost : null,
    freeTier: freeTierOf(row, card, cards, price),
    license: licenseCaveat(row, card, cards, price),
    connect: connectOf(row, card, host, gateway),
    ...(commonRank(card) !== null ? { common: true } : {}),
  };
}

/** A provider's sign-in route offered beside its asked-about row: no key, the plan the account has (Free included). */
type SignInRoute = Pick<ReturnType<typeof candidateBase>, 'capability' | 'state' | 'price' | 'priceVerified' | 'cost' | 'freeTier' | 'license' | 'connect'>;
type Candidate = ReturnType<typeof candidateBase> & { signIn?: SignInRoute };
const candidateOf = (row: Row, card: LoadedCard | undefined, cards: Cards, host: string | null, gateway: boolean): Candidate => candidateBase(row, card, cards, host, gateway);

/** Where a price ranks: an unverified one (from a card's wording, or a non-seed card's own claim) ranks as unknown. */
function priceRank(row: Row, card: LoadedCard | undefined, cards: Cards) {
  const { price, verified } = priceOf(row, card, cards);
  return PRICE_ORDER.indexOf(verified ? price : 'unknown');
}

/** One row per provider, the first (best) one kept. */
function bestPerProvider<T extends Record<string, unknown>>(rows: T[]) {
  const seen = new Set();
  return rows.filter((r) => (seen.has(r.provider) ? false : (seen.add(r.provider), true)));
}

/**
 * One row per provider, in the rows' order, a key route ahead of the same provider's sign-in route (`isSignInRoute`:
 * its hosted MCP server signs in with the vendor account, no key); `signIn` maps a provider whose kept row is not its
 * sign-in route to the best sign-in row it also has, offered beside it.
 */
function routesPerProvider<T extends Record<string, unknown>>(rows: T[], signsIn: (r: T) => boolean) {
  const keep = new Map<unknown, T>();
  const signIn = new Map<unknown, T>();
  for (const r of rows) {
    const kept = keep.get(r.provider);
    if (!kept) keep.set(r.provider, r);
    else if (signsIn(kept) && !signsIn(r)) keep.set(r.provider, r);
  }
  for (const r of rows) if (signsIn(r) && keep.get(r.provider) !== r && !signIn.has(r.provider)) signIn.set(r.provider, r);
  return { pool: rows.filter((r) => keep.get(r.provider) === r), signIn };
}

type SuggestRow = ReturnType<typeof suggestResult>['rows'][number];
/** The agent's own code-made option for a need (nothing to connect). */
type CodeMadeOption = Pick<SuggestRow, 'provider' | 'name' | 'capability' | 'state' | 'why'> & { codeMade: true; price: string; cost: string | null; fallback?: true; local?: undefined };
/** A service suggested for a need: its candidate entry with suggest's why, and `local` on the local/offline one. */
type ServiceOption = ReturnType<typeof candidateOf> & { why: unknown; local?: boolean; codeMade?: undefined };

/**
 * The setup view of a status (see the module comment). `rows`/`errors`: a `servicesStatus` result; `cards`: the cards
 * behind it (tiers, plans, licenses, common accounts, program names); `credentials`: the credential metadata
 * (`readCredentials`; never values), to say where a key comes from; `host`: the session's host family when known
 * (`claude`, `codex`, or another such as `copilot` or `cursor`), for the MCP connect steps; `gateway`: the caller is
 * the MCP gateway, whatever the host (default: true under Codex, whose sessions always work through it), so a key is
 * the keys_add tool and a command for the user is the relay the gateway lists.
 */
export function setupResult({ rows, errors = [], cards, credentials = {}, needs, needsFrom = 'flag', traits = [], traitsFrom = 'none', host = null, gateway = host === 'codex' }: {
    rows: Row[]; errors?: SetupError[]; cards: Cards; credentials?: Record<string, unknown>; needs: string[]; needsFrom?: string;
    traits?: string[]; traitsFrom?: string; host?: string | null; gateway?: boolean;
  }) {
  const list = (Array.isArray(rows) ? rows : []).filter((r) => isRecord(r) && isText(r.provider) && isText(r.capability));
  const providers = providersOf(cards);
  const wantTraits = uniq((Array.isArray(traits) ? traits : []).filter(isText).map(norm));
  const rankOf = (r: Row) => commonRank(providers.get(r.provider));
  const isCommon = (r: Row) => rankOf(r) !== null;
  const signsIn = (r: Row) => isSignInRoute(providers.get(r.provider), capabilityOf(cards, r));
  // suggest's one-line why names the CLI's key step; through the gateway a key goes to its tool instead
  const whyFor = (why: unknown) => (gateway && typeof why === 'string' ? why.replace(/\(pixelriver keys add [^)]*\)/g, '(keys_add, then keys_wait)') : why);
  const askAbout = [];
  const suggestions: Array<{ need: string; options: Array<CodeMadeOption | ServiceOption> }> = [];
  const notes = [];
  const fitOf = new Map(); // provider -> its best trait fit among the rows asked about

  for (const need of needs) {
    const ranked = suggestResult({ rows: list, needs: [need], traits: wantTraits, cards });
    for (const n of ranked.notes) notes.push(n);
    const have = new Set(ranked.rows.filter((r) => USABLE.has(r.state) && r.review === 'approved').map((r) => r.provider));
    const routes = routesPerProvider(
      ranked.rows.filter((r) => !r.keyIssue && ASK.has(r.state) && r.review === 'approved' && r.provider !== AGENT_PROVIDER && r.surface !== 'host-native' && !have.has(r.provider) && providers.has(r.provider)),
      signsIn,
    );
    const pool = routes.pool;
    /** A candidate, with its provider's sign-in route beside it (no key; the plan the account has, Free included). */
    const candidate = (r: Row) => {
      const c = candidateOf(r, providers.get(r.provider), cards, host, gateway);
      const alt = routes.signIn.get(r.provider);
      if (!alt || alt === r) return c;
      const s = candidateOf(alt, providers.get(alt.provider), cards, host, gateway);
      return { ...c, signIn: { capability: s.capability, state: s.state, price: s.price, priceVerified: s.priceVerified, cost: s.cost, freeTier: s.freeTier, license: s.license, connect: s.connect } };
    };

    // Common accounts first and always (up to MAX_ASK + ASK_OVERFLOW of them), then the trait-ranked ones; the list
    // may run ASK_OVERFLOW past the common accounts so that the best fits for this game still show. A local server
    // that is not answering is no account: it stays a local/offline suggestion (below).
    const askPool = pool.filter((r) => !undetectedServer(r));
    const commons = askPool.filter(isCommon).slice(0, MAX_ASK + ASK_OVERFLOW);
    const limit = Math.max(MAX_ASK, commons.length + ASK_OVERFLOW);
    const asks = [...commons, ...askPool.filter((r) => !isCommon(r))].slice(0, limit);
    askAbout.push({ need, candidates: asks.map(candidate) });
    for (const r of asks) fitOf.set(r.provider, Math.max(fitOf.get(r.provider) ?? 0, traitFit(r, wantTraits)));

    // Suggestions by setup effort: an account (key or login), free tiers first, then trait fit, license and rank;
    // at most one install-or-start option (the local/offline one).
    const keyOf = (r: ReturnType<typeof suggestResult>['rows'][number]) => ({ r, price: priceRank(r, providers.get(r.provider), cards), fit: traitFit(r, wantTraits), lic: LICENSE_RANK(r.license?.commercial) });
    const order = (a: ReturnType<typeof keyOf>, b: ReturnType<typeof keyOf>) => a.price - b.price || b.fit - a.fit || a.lic - b.lic || b.r.score - a.r.score;
    const accounts = pool.filter((r) => effortOf(r) === 1).map(keyOf).sort(order).slice(0, MAX_SUGGEST);
    const local = pool.filter((r) => effortOf(r) === 2).map(keyOf).sort((a, b) => b.fit - a.fit || a.price - b.price || a.lic - b.lic || b.r.score - a.r.score)[0];
    const codeMade = ranked.rows
      .filter((r) => r.provider === AGENT_PROVIDER && r.review === 'approved')
      .map((r): CodeMadeOption => ({ provider: r.provider, name: r.name ?? r.provider, capability: r.capability, state: r.state, codeMade: true, price: 'free', cost: isText(r.cost) ? r.cost : null, why: r.why, ...(r.fallback ? { fallback: true } : {}) }));
    suggestions.push({
      need,
      options: [...codeMade, ...accounts.map(({ r }) => ({ ...candidate(r), why: whyFor(r.why) })), ...(local ? [{ ...candidate(local.r), why: whyFor(local.r.why), local: true }] : [])],
    });
  }

  // General AI accounts: common accounts with text or decision capabilities the user has not connected yet, whatever
  // the needs (a key for them helps later, for dialogue and decisions), the most widely held first.
  const generalRows = list.filter((r) => isCommon(r) && GENERAL_KINDS.has(r.kind) && r.review === 'approved');
  const usableGeneral = new Set(generalRows.filter((r) => USABLE.has(r.state)).map((r) => r.provider));
  const general = bestPerProvider(generalRows.filter((r) => !r.keyIssue && ASK.has(r.state) && !usableGeneral.has(r.provider)))
    .sort((a, b) => rankOf(a) - rankOf(b) || (a.provider < b.provider ? -1 : 1))
    .slice(0, MAX_GENERAL);

  // One checklist for one question, each provider once: the ranked general AI accounts lead (by how widely they are
  // held, not by needs covered), then the need-specific common accounts, then the rest of askAbout, then any other
  // general account; at most MAX_CHECKLIST lines.
  const byProvider = new Map();
  for (const { need, candidates } of askAbout) {
    for (const c of candidates) {
      const item = byProvider.get(c.provider) ?? { provider: c.provider, name: c.name, needs: [], state: c.state, connect: c.connect, ...(c.common ? { common: true } : {}) };
      item.needs.push(need);
      byProvider.set(c.provider, item);
    }
  }
  const generalIds = new Set(general.map((r) => r.provider));
  const generalItem = (r: Row) => byProvider.get(r.provider) ?? { provider: r.provider, name: r.name ?? r.provider, needs: [], state: r.state, connect: connectOf(r, providers.get(r.provider), host, gateway), common: true };
  const ranked = general.filter((r) => rankOf(r) < 10_000).map((r) => ({ ...generalItem(r), general: true }));
  // the rest: common accounts first, then those that fit the game's traits at all (a 3D vendor before a pixel-art tool
  // in a 3D game, even one that also makes sound), then the most needs covered, then the best fit, then the order they
  // were asked about in
  const rest = [...byProvider.values()]
    .map((item, i) => ({ item: generalIds.has(item.provider) ? { ...item, general: true } : item, i, fit: fitOf.get(item.provider) ?? 0 }))
    .sort((a, b) => (b.item.common ? 1 : 0) - (a.item.common ? 1 : 0) || (b.fit > 0 ? 1 : 0) - (a.fit > 0 ? 1 : 0) || b.item.needs.length - a.item.needs.length || b.fit - a.fit || a.i - b.i)
    .map(({ item }) => item);
  const unranked = general.filter((r) => rankOf(r) >= 10_000).map((r) => ({ ...generalItem(r), general: true }));
  const allItems = bestPerProvider([...ranked, ...rest, ...unranked]);
  const checklist = allItems.slice(0, MAX_CHECKLIST);
  const hidden = allItems.slice(MAX_CHECKLIST);
  const listed = new Set(checklist.map((c) => c.provider));
  const generalAccounts = general.map((r) => ({ provider: r.provider, name: r.name ?? r.provider, state: r.state, connect: connectOf(r, providers.get(r.provider), host, gateway), inChecklist: listed.has(r.provider) }));

  const attention = bestPerProvider(list.filter((r) => r.keyIssue || ATTENTION_STATES.includes(r.state))).map((r) => ({
    provider: r.provider,
    name: r.name ?? r.provider,
    state: r.state,
    ...(r.keyIssue ? { keyIssue: r.keyIssue, detail: r.detail } : {}),
    // through the gateway the fix for a rejected key is its tool, and an approval is the user's (the gateway lists the
    // absolute command): never a shell `pixelriver keys add` or `pixelriver services approve`
    how: gateway && r.state === 'invalid-key' && isText(r.credential) ? `keys_add (name "${r.credential}", provider "${r.provider}"), then keys_wait` : gateway && r.state === 'unreviewed' ? 'the user approves it with the absolute command the gateway lists (userRelays)' : r.how,
    ...(r.state === 'invalid-key' && isText(r.credential) ? { credential: r.credential, ...(gateway ? { tool: 'keys_add', args: { name: r.credential, provider: r.provider } } : {}) } : {}),
  }));

  return {
    needs: [...needs],
    needsFrom,
    traits: wantTraits,
    traitsFrom,
    host,
    ...(gateway ? { gateway: true } : {}),
    found: foundGroups(list, credentials),
    askAbout,
    checklist,
    ...(hidden.length ? { checklistMore: hidden.length } : {}),
    ...(hidden.some((i) => !i.needs.length) ? { checklistMoreGeneral: hidden.filter((i) => !i.needs.length).map((i) => i.name) } : {}),
    generalAccounts,
    suggest: suggestions,
    attention,
    notes: uniq(notes),
    errors: Array.isArray(errors) ? errors : [],
  };
}

// ------------------------------------------------------------------------------------------- rendering

const STATE_PHRASE: Readonly<Record<string, string>> = Object.freeze({
  'needs-key': 'needs a key',
  'needs-login': 'needs a login',
  'logged-out': 'installed, logged out',
  'not-running': 'no server answering (not running, or not installed)',
  'not-installed': 'not found here',
});
const PRICE_PHRASE: Readonly<Record<string, string>> = Object.freeze({ free: 'free', 'free-tier': 'free tier', paid: 'paid', subscription: 'paid plan needed', unknown: 'cost unknown' });
/** Longest line the text view aims for; longer card text is clipped (the JSON has it whole). */
const LINE = 110;

const priceText = (o: Pick<ReturnType<typeof candidateOf>, 'price' | 'priceVerified'>) => `${PRICE_PHRASE[o.price] ?? o.price}${o.priceVerified === false && o.price !== 'unknown' ? ' (unverified)' : ''}`;
/** A free tier worth its own words: a plan's label, not the cost note again. */
const freeTierText = (o: Pick<ReturnType<typeof candidateOf>, 'freeTier' | 'cost'>) => (o.freeTier && o.freeTier !== 'free' && o.freeTier !== 'yes' && !(o.cost && o.cost.startsWith(o.freeTier.replace(/…$/, ''))) ? o.freeTier : null);

/** `label: a · b · c`, wrapped at LINE characters under the label. */
function wrapList(indent: string, label: string, items: string[], sep = ' · ') {
  const lines = [];
  let line = `${indent}${label}: `;
  const pad = ' '.repeat(line.length);
  items.forEach((item, i) => {
    const piece = `${i ? sep : ''}${item}`;
    if (i && line.length + piece.length > LINE) {
      lines.push(line.trimEnd());
      line = pad + item;
    } else line += piece;
  });
  lines.push(line);
  return lines;
}

/** Key setup and replacement use the same account on both steps. Keep commands free of prose. */
function keySteps(name: string | undefined, provider: string, gateway: boolean, standalone = false) {
  if (!name || !ID_RE.test(name) || !ID_RE.test(provider)) return gateway ? 'check the project with services_status' : 'check the project with pixelriver services status';
  const intro = standalone ? '' : gateway ? 'call in order\n' : 'run in order\n';
  return intro + (gateway
    ? `      keys_add (name "${name}", provider "${provider}")\n      keys_wait (name "${name}")`
    : `      ${keyAddCommand(name, provider)}\n      pixelriver keys wait ${name}`);
}

function accountLabel(name: string, provider: string, account?: string) {
  if (!account || account === provider) return name;
  return `${name}${norm(name) === provider ? '' : ` (${provider})`} · account ${account}`;
}

/** The connect step, marked by who does it: "you run" (the agent), "you call" (a gateway tool), "the user …". */
function connectText(c: ReturnType<typeof connectOf>, host: string | null) {
  if (!isRecord(c)) return '';
  switch (c.via) {
    case 'keys-add':
      return keySteps(c.credential, c.provider, Boolean(c.tool));
    case 'mcp-by-hand':
      return `the user adds it to ${c.host}'s MCP config by hand (you run ${c.command} for the server entry; pixelriver services connect registers only with Claude Code or Codex)`;
    case 'mcp-connect':
      return host ? `dry run first. Use --apply only with approval.\n      ${c.command}` : `you run ${c.hosts.claude} (Claude Code) or --host codex (Codex): dry run, then --apply on a yes`;
    case 'login':
    case 'start':
      return `the user: ${c.hint}`;
    case 'app-path':
      return `if it is installed somewhere else, you run ${c.command}${host === 'codex' ? ' (with an escalation the user approves)' : ''}`;
    default:
      return `the user installs it (you run ${c.command} for how)`;
  }
}

function attentionText(a: ReturnType<typeof setupResult>['attention'][number], gateway: boolean) {
  if (a.state === 'invalid-key') return keySteps(a.credential, a.provider, gateway);
  if (a.state === 'unreviewed') {
    return gateway ? 'the user approves it: relay the absolute command listed below, exactly' : `you run pixelriver services approve ${a.provider}: the user approves it on the page`;
  }
  return a.how;
}

function foundItems(group: string, entries: ReturnType<typeof foundGroups>[string]) {
  return entries.map((e) => {
    const extras = [];
    if (group === 'keys') {
      extras.push(e.source, e.state);
      if (e.plan) extras.push(`plan ${e.plan}`);
      if (e.credits !== undefined) extras.push(`credits ${e.credits}`);
      return `${e.credential}${e.credential !== e.provider ? ` (${e.provider})` : ''} (${extras.join(', ')})`;
    }
    if (group === 'mcpServers') return `${e.name} (${(e.servers ?? []).map((s) => `${s.host}: ${s.name}`).join(', ')})`;
    if (group === 'codeMade') return e.capabilities.join(' · ');
    if (e.version) extras.push(e.version);
    if (e.userPath) extras.push('user path');
    if (e.over) extras.push(`newer than the ${e.over.version} first on PATH`);
    if (e.state && e.state !== 'ready' && e.state !== 'free') extras.push(e.state);
    return `${e.name}${extras.length ? ` (${extras.join(', ')})` : ''}`;
  });
}

/** Preserve plan conditions and amounts, including the alternative without a key. */
function routeTerms(o: SignInRoute) {
  const tier = freeTierText(o);
  const plan = tier && norm(tier) !== 'free' ? tier : null;
  return uniq([priceText(o), o.cost, plan].filter(isText)).join(' · ');
}

type DetailBlock = {
  o: Candidate;
  needs: string[];
  lines: Map<string, string>;
  licenses: Map<string, string>;
  local: boolean;
  signIns: Map<string, SignInRoute>;
};

/** Combine needs sharing a destination and method. Keep sign-in alternatives specific to their task. */
function detailBlocks(data: SetupResult) {
  const blocks = new Map<string, DetailBlock>();
  const add = (need: string, o: Candidate & { local?: boolean }) => {
    const key = JSON.stringify([o.provider, o.state, o.connect]);
    const b: DetailBlock = blocks.get(key) ?? { o, needs: [], lines: new Map(), licenses: new Map(), signIns: new Map(), local: false };
    if (o.signIn) b.signIns.set(need, o.signIn);
    if (!b.needs.includes(need)) b.needs.push(need);
    b.lines.set(need, routeTerms(o));
    b.licenses.set(need, o.license);
    if (o.local) b.local = true;
    blocks.set(key, b);
  };
  for (const { need, candidates } of data.askAbout) for (const c of candidates) add(need, c);
  for (const { need, options } of data.suggest) for (const o of options) if (!o.codeMade) add(need, o);
  // the checklist's order first (the most important), then what only the suggestions name
  const order = new Map(data.checklist.map((c, i) => [c.provider, i]));
  return [...blocks.values()].map((b, i) => ({ b, i })).sort((x, y) => (order.get(x.b.o.provider) ?? 1e6 + x.i) - (order.get(y.b.o.provider) ?? 1e6 + y.i)).map(({ b }) => b);
}

/** The state of a service in its detail block, short. */
const BLOCK_STATE: Readonly<Record<string, string>> = Object.freeze({ 'not-running': 'not running here', 'not-installed': 'not found here' });

/** A setup view as the callers pass it on: setupResult's, with the hands-off mark and the paid go-ahead they add. */
export type SetupResult = ReturnType<typeof setupResult> & { handsOff?: string; paid?: ReturnType<typeof paidApproval> };

/** The user chooses a connection separately from allowing paid work. Show key instructions only when relevant. */
function guidance(data: SetupResult, blocks: DetailBlock[], gateway: boolean) {
  const keys = blocks.some((b) => b.o.connect.via === 'keys-add') || data.attention.some((a) => !a.keyIssue && a.state === 'invalid-key' && a.credential);
  if (data.handsOff || (!blocks.length && !keys && !data.attention.some((a) => a.state === 'unreviewed'))) return [];
  const lines = [blocks.length ? 'Connect only with permission. Ask separately before spending.' : 'Check cost and license first. Ask separately before spending.'];
  if (blocks.length > 1) lines.push('Connect one service at a time.');
  if (keys) {
    lines.push('The user enters the key on the page. Never ask for it in chat.');
    if (gateway) lines.push('Relay any command for the user exactly. Wait once the page opens.');
  }
  return lines;
}

function signInLabel(tasks: string[], total: number) {
  return tasks.length === total ? 'key or sign-in' : `key required except for ${tasks.join(', ')} (sign-in available)`;
}

/** Keep one service's limits close to its action, including any alternative account plan. */
function serviceLines(b: DetailBlock, host: string | null, beforeAction: string[], handsOff: boolean) {
  const c = b.o.connect;
  const label = handsOff ? b.o.name : accountLabel(b.o.name, b.o.provider, c.via === 'keys-add' ? c.credential : undefined);
  const state = b.signIns.size && c.via === 'keys-add' ? signInLabel([...b.signIns.keys()], b.needs.length) : BLOCK_STATE[b.o.state] ?? STATE_PHRASE[b.o.state] ?? b.o.state;
  const pair = c.via === 'keys-add' && !beforeAction.length && b.signIns.size === 0;
  const header = `  ${label} · ${b.local ? 'local · ' : ''}${state}`;
  const lines = [header];
  const licenses = uniq(b.licenses.values());
  for (const need of b.needs) {
    const price = `    ${need}: ${b.lines.get(need)}`;
    const license = b.licenses.get(need);
    if (license && (b.needs.length === 1 || licenses.length > 1)) {
      const together = `${price} · ${license}`;
      if (together.length <= 80) lines.push(together);
      else lines.push(price, `      ${license}`);
    } else lines.push(price);
  }
  if (b.needs.length > 1 && licenses.length === 1) lines.push(`    ${licenses[0]}`);
  const alternatives = new Map([...b.signIns.values()].map((alt) => [alt.capability, alt]));
  for (const alt of alternatives.values()) {
    lines.push(`    Sign-in option for ${alt.capability} · ${routeTerms(alt)}`);
    if (licenses.length > 1 || alt.license !== licenses[0]) lines.push(`      ${alt.license}`);
  }
  if (handsOff) return lines;
  if (pair) lines.push(keySteps(c.credential, c.provider, Boolean(c.tool), true));
  else lines.push(...beforeAction, `    ${alternatives.size && c.via === 'keys-add' ? 'with a key' : 'connect'}: ${connectText(c, host)}`);
  for (const alt of alternatives.values()) lines.push(`    or sign in${alternatives.size > 1 ? ' for ' + alt.capability : ''}: ${connectText(alt.connect, host)}`);
  return lines;
}

/**
 * The setup view as text a person reads and an agent turns into one checklist question: what is usable, the one
 * question, the suggestions by name, then one block per service with the details. `--json` carries everything whole.
 * @param [opts] default to `data.host` and `data.gateway`; `gateway`: keys
 *   through the gateway's keys_add
 */
export function renderSetup(data: SetupResult, { host = data.host ?? null, gateway = data.gateway === true }: { host?: string | null; gateway?: boolean } = {}) {
  const lines = [];
  const from = data.needsFrom === 'traits' ? ` (from traits ${data.traits.join(', ')})` : data.needsFrom === 'default' ? ' (every asset kind: no traits recorded yet)' : '';
  lines.push(`PixelRiver services setup for ${data.needs.join(', ')}${from}. Read-only.`);

  const all = detailBlocks(data);
  // The default spans every asset kind. A focused read uses the same ranking and shows all terms and steps.
  const overview = !data.handsOff && data.needsFrom === 'default' && all.length > MAX_CHECKLIST;
  const named = (b: DetailBlock) => b.o.connect.via === 'keys-add' && b.o.connect.credential !== b.o.provider;
  const blocks = data.handsOff ? all : overview ? all.filter(named) : [...all.filter(named), ...all.filter((b) => !named(b))];
  const tips = guidance(data, all, gateway);
  if (tips.length) lines.push(...tips);
  const attention = data.handsOff ? data.attention : data.attention.filter((a) => !a.keyIssue);
  const repair = !data.handsOff && !blocks.length && !data.checklist.length && attention.length === 1 && attention[0].state === 'invalid-key';
  // A single keyed service can carry its question, terms and action together.
  const solo = !data.handsOff && data.checklist.length === 1 && !data.checklistMore && !data.attention.length &&
    blocks.length === 1 && blocks[0].o.provider === data.checklist[0].provider && blocks[0].o.connect.via === 'keys-add' &&
    !data.suggest.some((s) => s.options.some((o) => o.codeMade));
  const groups = Object.keys(FOUND_GROUPS).filter((g) => data.found[g]?.length);
  const noBuiltIn = !groups.length && !data.handsOff && data.notes.length === 1;
  if (groups.length || data.handsOff) {
    lines.push('', 'Usable now:');
    if (!groups.length) lines.push('  nothing yet');
    for (const g of groups) lines.push(...wrapList('  ', FOUND_GROUPS[g], foundItems(g, data.found[g])));
  } else lines.push(noBuiltIn ? `Nothing usable yet · ${data.notes[0]}` : 'Nothing usable yet.');

  // A selected account can be blocked even when several other services are available.
  if (!data.handsOff) {
    for (const a of data.attention) {
      if (a.keyIssue) lines.push(`  ${a.name}${a.detail ? ` · ${a.detail}` : ''}`, `    ${a.how}`);
    }
  }
  if (data.handsOff) {
    lines.push('', ...handsOffPaidLines(data.handsOff, data.paid));
    if (data.checklist.length) lines.push(...wrapList('  ', 'Could add later', data.checklist.map((c) => c.name)));
  } else if (data.checklist.length && !solo) {
    lines.push('', 'Ask the user ONE question: which of these do they already have?', '  Default: "none for now: free sources and code".', '  Skip answered questions.');
    for (const c of data.checklist) {
      const kind = c.general ? 'general AI account' : c.common ? 'common account' : null;
      const what = c.needs.length ? c.needs.join(', ') : 'text and decisions later';
      const label = accountLabel(c.name, c.provider, c.connect.via === 'keys-add' ? c.connect.credential : undefined);
      const signed = all.filter((b) => b.o.provider === c.provider).flatMap((b) => [...b.signIns.keys()]);
      const state = signed.length ? signInLabel(signed, c.needs.length) : STATE_PHRASE[c.state] ?? c.state;
      lines.push(`  [ ] ${label}: ${[kind, what, state].filter(Boolean).join(' · ')}`);
    }
    // what did not fit: those with a need have a block under Details; a general account with no need here has none
    const moreGeneral = data.checklistMoreGeneral ?? [];
    const moreDetailed = (data.checklistMore ?? 0) - moreGeneral.length;
    if (moreDetailed > 0) lines.push(`  Not listed: ${moreDetailed} more under Details.`);
    if (moreGeneral.length) lines.push(`  Not listed: the general AI account${moreGeneral.length === 1 ? '' : 's'} ${moreGeneral.join(', ')}.`);
  }

  if (!solo && (data.suggest.some((s) => s.options.length) || (data.handsOff && !data.attention.length))) {
    lines.push('', data.handsOff ? 'Services a key would add (for the final report; do not ask):' : all.length ? 'Suggest a few only if new to the user. Keep them optional.' : 'Code options');
    for (const { need, options } of data.suggest) {
      if (!data.handsOff && !options.length) continue;
      const names = options.map((o) => (o.codeMade ? `${!data.handsOff && o.fallback ? 'stand-in' : 'code-made'} (${o.capability})` : o.local ? `local/offline: ${o.name}` : o.name));
      lines.push(...wrapList('  ', need, names.length ? names : ['none']));
    }
  }

  if (overview) {
    lines.push('', 'Details by task', 'Check price, license and steps before offering a service.');
    for (const need of data.needs) {
      const matches = all.filter((b) => b.lines.has(need));
      if (!matches.length || !ASSET_NEEDS.includes(need)) continue;
      const choices = matches.map((b) => accountLabel(b.o.name, b.o.provider, b.o.connect.via === 'keys-add' ? b.o.connect.credential : undefined));
      lines.push(...wrapList('  ', need, choices));
      lines.push(gateway ? `    services_status (setup true, need "${need}")` : `    pixelriver services setup --need ${need}`);
    }
  }
  if (blocks.length) {
    if (!solo) lines.push('', data.handsOff ? 'Details (price · cost · license · how to connect):' : overview ? 'Project accounts' : 'Details');
    if (data.handsOff) lines.push('  Services not connected: a stop rule decides. Report them without connecting.');
    for (const b of blocks) {
      const prompt = solo ? ['', 'Ask once if they have this account. Default to free sources and code.'] : [];
      lines.push(...serviceLines(b, host, prompt, Boolean(data.handsOff)));
    }
  }
  if (attention.length) {
    if (!repair) lines.push('', data.handsOff ? 'Needs attention (for the final report; do not act on it now):' : 'Needs attention:');
    for (const a of attention) {
      const label = accountLabel(a.name, a.provider, a.credential);
      if (data.handsOff) lines.push(`  ${a.name}: ${a.state} (not fixed now: a stop rule decides; name it in the final report)`);
      else if (a.state === 'invalid-key') {
        lines.push(`  ${label}: key rejected`);
        lines.push(`    To replace it with permission, ${attentionText(a, gateway)}`);
      } else lines.push(`  ${label}: ${a.state} → ${attentionText(a, gateway)}`);
    }
  }
  if (data.notes.length && !noBuiltIn) lines.push('', ...data.notes.map((n) => `note: ${n}`));
  if (data.handsOff) lines.push('', 'Next: record your choices (pixelriver project set sourcing.default=decide sourcing.reviewer=agent: no pick is ever asked in Home) and build; connect nothing that needs the user.');
  else if (data.checklist.length || tips.length) lines.push('Record the choices with pixelriver-services.');
  for (const e of data.errors) lines.push(`warning: ${e.source}: ${e.message}`);
  return lines.join('\n');
}
