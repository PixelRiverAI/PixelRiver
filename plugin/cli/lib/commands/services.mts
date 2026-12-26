// `pixelriver services <status|suggest|setup|app-path|list|show|schema|add|check|approve|wait|connect|disconnect|licenses|balance|spend>`:
// what the agent can use right now, what could make what the game needs, everything for the setup conversation with
// the user (setup), where an app lives when detection misses it (app-path), the provider cards behind it, how the agent
// adds, refreshes and (with the user) approves a card, how an approved card's MCP server is registered with Claude
// Code / Codex, what the generated assets owe their providers (and the shipping gate), and what the keys have cost.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { CliError, count as countOf, fail, usage } from '../output.mts';
import { errorMessage, field, isRecord } from '../guards.mts';
import { PROJECT_FILE, findProjectRoot, readProject } from '../project.mts';
import { grantedView } from '../machine-record.mts';
import { formatHookOutput } from '../hooks/index.mts';
import { detectHostCard } from '../host.mts';
import { COMPACT_LINE, STATUS_DEPS, compactLine, hookBrief, stageAt } from '../hooks/session-start.mts';
import { ID_RE, cardJsonSchema, findCapability, hiddenShipped, loadCards, securityHash } from '../services/cards.mts';
import { cardText, licenseWord } from '../services/card-view.mts';
import { GATEWAY_ID, HOSTS, SCOPES, hostCommand } from '../services/connect.mts';
import { checkAppPath, programNameList, readAppPathsFile, removeAppPath, setAppPath } from '../services/apppaths.mts';
import { USABLE_STATES, insideAnyOf, renderBrief, servicesStatus, untrustedRoots } from '../services/detect.mts';
import { addCard, checkCards, projectRootOf, renderAdded, renderChecks } from '../services/extend.mts';
import { pixelriverHome } from '../services/home.mts';
import { DEFAULT_PAGE_TIMEOUT_MS, createTicket, openBrowser, parseDuration, readTicket, reopenedCount, reopenedNote, runPage, startDetachedPage, visibleText } from '../services/pages.mts';
import { RELAY_WHERE, approveRelay, assertRelayablePaths, keysAddRelay, ownerApproves, relayOr } from '../services/relay.mts';
import { inCodex } from '../services/sandbox.mts';
import { ticketGame } from './keys.mts';
import { paidApproval, projectTraits, renderSetup, resolveNeeds, setupResult } from '../services/setup.mts';
import type { SetupResult } from '../services/setup.mts';
import { renderSuggest, suggestResult } from '../services/suggest.mts';
import type { otherSpend, SpendFigure, SpendRow } from '../services/ledger.mts';
import type { LoadedCard } from '../services/cards.mts';
import type { CommandContext, CommandResult } from './index.mts';
import type { Backends } from '../services/credentials.mts';

/**
 * What the subcommands take from their `deps` (tests inject them); the probes for status (STATUS_DEPS) and connect
 * (HOST_DEPS) are passed on by name.
 */
type ServicesDeps = Record<string, unknown> & {
  cards?: ReturnType<typeof loadCards>;
  fetch?: typeof fetch;
  pluginRoot?: string;
  backends?: Backends;
  platform?: string;
  appPathOpts?: Parameters<typeof checkAppPath>[2];
};
/** The context of one services subcommand: the command's own, with the environment and the injected deps. */
type SubCtx = CommandContext & { env?: Record<string, string | undefined>; deps?: ServicesDeps };

/** Flags that never take a value (registered in commands/index.mts). */
export const SERVICES_BOOLEANS = Object.freeze(['deep', 'brief', 'hook', 'compact', 'wait', 'browser', 'apply', 'write', 'list', 'no-questions']);
const STATUS_BOOLEANS = Object.freeze(['deep', 'brief', 'hook', 'compact', 'all'] as const);
const GLOBAL_FLAGS = Object.freeze(['json', 'cwd', 'help']);

const plain = (s: unknown, max = 80) => visibleText(String(s ?? '').replace(/\s+/g, ' ')).slice(0, max);
/** A non-empty env var (case-insensitive name on Windows). */
const isSet = (env: Record<string, string | undefined> | undefined, name: string) => Object.entries(env ?? {}).some(([k, v]) => (process.platform === 'win32' ? k.toUpperCase() === name : k === name) && typeof v === 'string' && v.trim() !== '');

// past checkFlags, each flag of `values` it was given is a string and each of `booleans` a boolean (or absent)
/** Refuse options a subcommand does not take; the option itself is never echoed beyond its name. */
function checkFlags<V extends string = never, B extends string = never>(flags: CommandContext['flags'], { values = [], booleans = [] }: { values?: readonly V[] & readonly string[]; booleans?: readonly B[] & readonly string[] }, sub: string): asserts flags is CommandContext['flags'] & (string extends V | B ? unknown : { [K in V]?: string } & { [K in B]?: boolean }) {
  for (const [name, value] of Object.entries(flags)) {
    if (GLOBAL_FLAGS.includes(name)) continue;
    if (booleans.includes(name)) {
      if (typeof value !== 'boolean') usage(`--${name} takes no value`);
      continue;
    }
    if (values.includes(name)) {
      if (typeof value !== 'string' || value === '') usage(`--${name} needs a value`);
      continue;
    }
    const allowed = [...values, ...booleans].map((f) => `--${f}`);
    usage(`pixelriver services ${sub} does not take --${plain(name)}${allowed.length ? ` (it takes ${allowed.join(', ')} and --json)` : ' (only --json)'}`);
  }
}

const cardErrors = (loaded: ReturnType<typeof loadCards>) => (loaded.errors ?? []).map((e) => ({ source: e.file, message: (e.errors ?? []).join('; ') }));

/** The cards status reads (tests inject them through `ctx.deps.cards`). */
const statusCards = (ctx: SubCtx, projectRoot: string | null) => ctx.deps?.cards ?? loadCards({ home: pixelriverHome(ctx.env ?? process.env), projectRoot });

/** Status for the loaded cards (tests inject cards and probes through `ctx.deps`). */
async function gatherStatus(ctx: SubCtx, projectRoot: string | null, { need, deep = false, hook = false, cards = statusCards(ctx, projectRoot) }: { need?: unknown; deep?: boolean; hook?: boolean; cards?: ReturnType<typeof statusCards> } = {}) {
  const env = ctx.env ?? process.env;
  const deps = ctx.deps ?? {};
  const home = pixelriverHome(env);
  const injected = Object.fromEntries(STATUS_DEPS.filter((k) => deps[k] !== undefined).map((k) => [k, deps[k]]));
  const result = await servicesStatus({ cards, home, projectRoot, exclude: untrustedRoots(ctx.cwd), env, need, deep, hook, host: sessionHost(env), ...injected });
  return result;
}

/** What the session-start hook says first after a compaction; defined with the SessionStart handler. */
export { COMPACT_LINE };

/** `--format` for `status --hook`: the hook text as is, or wrapped for the host that reads it. */
const HOOK_FORMATS: readonly unknown[] = Object.freeze(['plain', 'claude', 'copilot']);

/**
 * The hook text in `format`: plain text, Claude Code's (and Codex's) `hookSpecificOutput.additionalContext`, or
 * Copilot's one JSON object `{"additionalContext": …}`.
 */
function hookText(text: string, format: string) {
  if (format === 'plain') return text;
  return formatHookOutput({ host: format, event: 'SessionStart', result: { context: text } }).stdout.trimEnd();
}

/** How a state is counted in the last line of the status text: `42 need a key`. */
const STATE_SUM: Readonly<Record<string, (n: number) => string>> = Object.freeze({
  'needs-key': (n: number) => `${n} ${n === 1 ? 'needs' : 'need'} a key`,
  'invalid-key': (n: number) => `${n} with a refused key`,
  'needs-login': (n: number) => `${n} ${n === 1 ? 'needs' : 'need'} a login`,
});
/** The order the states are summed in: usable first. */
const STATE_SUM_ORDER = Object.freeze(['ready', 'free', 'unverified', 'needs-key', 'invalid-key', 'needs-login', 'not-running', 'not-installed', 'unreviewed', 'stale']);

/**
 * The HOW cell of a status row as text a person or an agent can use as it stands: a command that can be pasted, or a
 * sentence. A usage that ends in `…` (a request or a program that needs its own arguments) becomes the command that
 * prints the service's requests, or the program with a sentence about its arguments.
 */
function howCell(row: { provider?: unknown; how?: unknown }) {
  const how = String(row.how ?? '');
  if (!how.endsWith('…')) return how;
  const head = how.slice(0, -1).trimEnd();
  if (head.startsWith('pixelriver http ')) return `pixelriver services show ${row.provider}`;
  return `${head.replace(/ --$/, '')}, then ${head.endsWith(' --') ? '-- and ' : ''}the program's own arguments`;
}

/** The states the short status lists: usable now, or something the user set up that only they can put right. */
const SHORT_STATES: readonly unknown[] = Object.freeze([...USABLE_STATES, 'invalid-key', 'unreviewed']);
/** A row's detail in the short status, in characters. */
const SHORT_DETAIL = 100;

/**
 * The status as text: the counts of the states, then one line per capability (state, capability, how, then version,
 * plan, credits, the license word and the detail, joined by ` · `), the capability column as wide as the longest id.
 * Rows keep their order. With `all` false it lists only what is usable now or waits on the user (SHORT_STATES), its
 * details cut, and its second line says how to see the others.
 */
export function statusText({ rows: every, errors }: { rows: Array<Record<string, any>>; errors: Array<{ source: string; message: string }> }, { all = true }: { all?: boolean } = {}): string {
  const lines = [];
  const rows = all ? every : every.filter((r) => SHORT_STATES.includes(r.state));
  if (every.length === 0) lines.push('No capabilities match (cards: pixelriver services list).');
  else {
    const sw = Math.max('STATE'.length, ...rows.map((r) => r.state.length)) + 2;
    const cw = Math.max('CAPABILITY'.length, ...rows.map((r) => r.capability.length)) + 2;
    lines.push(`${'STATE'.padEnd(sw)}${'CAPABILITY'.padEnd(cw)}HOW`);
    for (const r of rows) {
      const facts = [howCell(r)];
      if (r.version) facts.push(`version ${r.version}`);
      if (r.plan) facts.push(`plan ${r.plan}`);
      if (r.credits !== undefined) facts.push(`credits ${r.credits}`);
      facts.push(licenseWord(r.license));
      if (r.detected) facts.push(`detected: ${r.detected}`);
      if (r.detail) facts.push(all || r.detail.length <= SHORT_DETAIL ? r.detail : `${r.detail.slice(0, SHORT_DETAIL)}…`);
      lines.push(`${r.state.padEnd(sw)}${r.capability.padEnd(cw)}${facts.join(' · ')}`);
    }
    const states = [...STATE_SUM_ORDER, ...new Set(every.map((r) => r.state).filter((st) => !STATE_SUM_ORDER.includes(st)))];
    const sum = states
      .map((st) => [st, every.filter((r) => r.state === st).length])
      .filter(([, n]) => n > 0)
      .map(([st, n]) => (STATE_SUM[st] ? STATE_SUM[st](n) : `${n} ${st.replace(/-/g, ' ')}`));
    const guide = [
      sum.join(' · '),
      all
        ? 'Filter with --need <kind>. Use --deep for version and login checks.'
        : `Listed: the ${rows.length} usable now or waiting on the user. The other ${every.length - rows.length}: --need <kind> lists every service of a kind, --all lists them all.`,
      'Capabilities are separate from permission. Check unverified connections and confirm paid work first.',
    ];
    if (rows.some((row) => row.kind === 'image-gen' || row.capability.endsWith('.image-gen'))) {
      guide.push('The image command supports --provider openai or codex. Other image services use their listed commands.');
    }
    lines.unshift(...guide, '');
  }
  for (const e of errors) lines.push(`warning: ${plain(e.source, 200)}: ${plain(e.message, 300)}`);
  return lines.join('\n');
}

async function status(ctx: SubCtx) {
  checkFlags(ctx.flags, { values: ['need', 'format'], booleans: STATUS_BOOLEANS }, 'status');
  if (ctx.argv.length) usage('pixelriver services status takes no arguments (filter with --need <kind>)');
  const hook = ctx.flags.hook === true;
  if (ctx.flags.compact === true && !hook) usage('--compact goes with --hook (the session-start hook after a compaction)');
  const format = ctx.flags.format ?? 'plain';
  if (ctx.flags.format !== undefined && !hook) usage(`--format goes with --hook (the session-start hook): --format ${HOOK_FORMATS.join('|')}`);
  if (!HOOK_FORMATS.includes(format)) usage(`--format takes ${HOOK_FORMATS.join(', ')} (for example pixelriver services status --hook --format copilot)`);
  const projectRoot = projectRootOf(ctx.cwd);
  // The session-start hook: silent outside a PixelRiver project, and silent on any failure (it must never break a session).
  if (hook && !projectRoot) return { data: null, text: '', silent: true };
  const compact = hook && ctx.flags.compact === true;
  try {
    const cards = statusCards(ctx, projectRoot);
    const result = await gatherStatus(ctx, projectRoot, { need: ctx.flags.need, deep: ctx.flags.deep === true && !hook, hook, cards });
    // --hook always prints the brief text (at most 1600 characters in all), even with --json; after a compaction the
    // reload line comes first and the services brief gets what is left. A project with a time budget gets its clock as
    // the last line, so every resume and compaction sees the time left.
    // with --hook, projectRoot is set (the hook returned above without one)
    if (hook) return { data: result, text: hookText(hookBrief(result, { root: projectRoot!, compact }), format), textOnly: true };
    // a user's or project's copy of a shipped card hides the shipped one: said, with the copy's path
    const hides = hiddenShipped(cards);
    const hidden = hides.map((h) => `note: ${h.id}: your ${h.layer} copy at ${visibleText(h.file)} hides the shipped card`);
    return { data: { ...result, hides }, text: [ctx.flags.brief === true ? renderBrief(result) : statusText(result, { all: ctx.flags.all === true || ctx.flags.need !== undefined }), ...hidden].join('\n') };
  } catch (err) {
    // the reload line for the stage, in the words that hold on any host
    if (compact && projectRoot) return { data: null, text: hookText(compactLine(stageAt(projectRoot)), format), textOnly: true };
    if (hook) return { data: null, text: '', silent: true };
    throw err;
  }
}

const LIST_ITEM_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const MAX_LIST_ITEMS = 16;

/** `--need a,b` / `--traits x,y`: distinct id-shaped items; anything else is a usage error that does not echo it. */
function listFlag(value: unknown, name: string) {
  const items = [...new Set(String(value).split(',').map((s) => s.trim()).filter(Boolean))];
  if (items.length === 0 || items.length > MAX_LIST_ITEMS || !items.every((s) => LIST_ITEM_RE.test(s))) {
    usage(`--${name} takes up to ${MAX_LIST_ITEMS} comma-separated names made of letters, digits, '.', '_' and '-' (for example --${name} ${name === 'need' ? '3d-model,sfx-gen' : 'lowpoly,retro-audio'})`);
  }
  return items;
}

async function suggestCommand(ctx: SubCtx) {
  checkFlags(ctx.flags, { values: ['need', 'traits'] }, 'suggest');
  if (ctx.argv.length) usage('pixelriver services suggest takes no arguments (use --need <kind>[,<kind>…] and --traits <trait>[,<trait>…])');
  const needs = ctx.flags.need === undefined ? [] : listFlag(ctx.flags.need, 'need');
  const projectRoot = projectRootOf(ctx.cwd);
  const errors: NonNullable<Parameters<typeof projectTraits>[1]> = [];
  const fromFlag = ctx.flags.traits !== undefined;
  const traits = fromFlag ? listFlag(ctx.flags.traits, 'traits') : projectTraits(projectRoot, errors);
  const result = await gatherStatus(ctx, projectRoot);
  const { rows, notes } = suggestResult({ rows: result.rows, needs, traits });
  const data = { needs, traits, traitsFrom: fromFlag ? 'flag' : traits.length ? 'project' : 'none', rows, notes, errors: [...result.errors, ...errors] };
  return { data, text: renderSuggest(data) };
}

/**
 * The family of the host this session runs in, or null (a plain terminal). Claude Code sets CLAUDECODE; Codex sets one
 * of the variables in services/sandbox.mts CODEX_SESSION_ENV for its commands (inCodex: a user-set CODEX_HOME is not
 * one); another host (Copilot, Cursor, …) is known by its host card's strong markers.
 */
export function sessionHost(env: Record<string, string | undefined>) {
  if (isSet(env, 'CLAUDECODE')) return 'claude';
  if (inCodex(env)) return 'codex';
  const family = detectHostCard({ env, strongOnly: true })?.family ?? null;
  return typeof family === 'string' && !['claude', 'codex', 'unknown'].includes(family) ? family : null;
}

/**
 * `setup`: the read-only view the setup conversation is built from (services/setup.mts): what was found, what to ask
 * the user about per need, and what to suggest. Needs: --need, else the asset needs of the traits (--traits, else
 * pixelriver/project.json), else every asset kind.
 */
async function setup(ctx: SubCtx) {
  // `--no-questions` reaches here as `no-questions: true` (a declared boolean keeps its name in the parser)
  // setup never opens a page: --no-browser (or --browser) is accepted and does nothing
  const { browser, 'no-browser': noBrowser, ...setupFlags } = ctx.flags;
  checkFlags(setupFlags, { values: ['need', 'traits'], booleans: ['deep', 'no-questions'] }, 'setup');
  if (ctx.argv.length) usage('pixelriver services setup takes no arguments (use --need <kind>[,<kind>…] and --traits <trait>[,<trait>…])');
  const projectRoot = projectRootOf(ctx.cwd);
  const errors: NonNullable<Parameters<typeof projectTraits>[1]> = [];
  const fromFlag = ctx.flags.traits !== undefined;
  const traits = fromFlag ? listFlag(ctx.flags.traits, 'traits') : projectTraits(projectRoot, errors);
  const { needs, needsFrom } = resolveNeeds({ need: ctx.flags.need === undefined ? null : listFlag(ctx.flags.need, 'need'), traits });
  const cards = statusCards(ctx, projectRoot);
  const result = await gatherStatus(ctx, projectRoot, { deep: ctx.flags.deep === true, cards });
  let credentials = {};
  try {
    const { readCredentials } = await import('../services/credentials.mts');
    credentials = readCredentials(pixelriverHome(ctx.env ?? process.env)); // names and metadata only, never values
  } catch {
    // status already reported an unreadable keys.json
  }
  // The host the connect steps are for (sessionHost): under one that is neither Claude Code nor Codex an MCP server is
  // added by hand; with none known, both connect commands are given.
  const host = sessionHost(ctx.env ?? process.env);
  const data: SetupResult = setupResult({
    rows: result.rows,
    errors: [...result.errors, ...errors],
    cards,
    credentials,
    needs,
    needsFrom,
    traits,
    traitsFrom: fromFlag ? 'flag' : traits.length ? 'project' : 'none',
    host,
  });
  // hands-off: the user refused questions. Only the flag turns it on: an unattended run (CI, automation) may still
  // have a simulated user who answers the one question.
  if (ctx.flags['no-questions'] === true) data.handsOff = '--no-questions';
  // the user's go-ahead for paid calls, as pixelriver/project.json records it and this machine confirms it (no key
  // without a project)
  const paid = paidApproval(projectRoot, { env: ctx.env ?? process.env });
  if (paid) data.paid = paid;
  return { data, text: renderSetup(data) };
}

/**
 * `app-path <provider-id> <path> | --remove <provider-id> | --list`: where an app lives when detection misses it,
 * kept per user in $PIXELRIVER_HOME/app-paths.json (services/apppaths.mts). Not exposed through the gateway. Tests may
 * inject `deps.platform`; a path is only ever recorded on this machine's own platform (its file system is checked).
 */
function appPath(ctx: SubCtx) {
  checkFlags(ctx.flags, { values: ['remove'], booleans: ['list'] }, 'app-path');
  const form = 'usage: pixelriver services app-path <provider-id> <path> | --remove <provider-id> | --list';
  const home = pixelriverHome(ctx.env ?? process.env);
  const platform = ctx.deps?.platform ?? process.platform;
  const checks = { ...(ctx.deps?.appPathOpts ?? {}), platform, excluded: insideAnyOf(untrustedRoots(ctx.cwd), platform) };
  const kept = (copy: string | null | undefined) => (copy ? ` app-paths.json was not valid (or held entries that are not app paths): a copy of it was kept at ${visibleText(copy)}.` : '');
  if (ctx.flags.list === true) {
    if (ctx.argv.length || ctx.flags.remove !== undefined) usage(form);
    const providers = (ctx.deps?.cards ?? loaded(ctx)).providers;
    const file = readAppPathsFile(home);
    const apps = Object.entries(file.records)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([id, rec]) => {
        const card = providers.get(id);
        let problem = null;
        if (!card) problem = 'no card with this id is loaded';
        else if (!(card.layer === 'seed' || card.review === 'approved')) problem = 'the card is not approved, so the path is not used';
        else {
          const checked = checkAppPath(card, rec.path, checks);
          if (!checked.ok) problem = `${checked.message} (${checked.fix})`;
        }
        return { id, path: rec.path, at: rec.at, ok: problem === null, ...(problem ? { problem } : {}) };
      });
    const warnings = [
      ...(file.error ? [`warning: ${file.error}`] : []),
      ...(file.dropped ? [`warning: app-paths.json has ${file.dropped} entr${file.dropped === 1 ? 'y' : 'ies'} that are not app paths (ignored)`] : []),
    ];
    const lines = apps.length
      ? apps.map((a) => `${a.id.padEnd(22)} ${visibleText(a.path)}${a.ok ? '' : `  · not used: ${visibleText(a.problem)}`}`)
      : ['No app paths recorded (pixelriver services app-path <provider-id> <path> records one).'];
    return { data: { apps, ...(file.error ? { error: file.error } : {}), ...(file.dropped ? { dropped: file.dropped } : {}) }, text: [...warnings, ...lines].join('\n') };
  }
  if (ctx.flags.remove !== undefined) {
    const id = ctx.flags.remove;
    if (ctx.argv.length) usage(form);
    if (!ID_RE.test(id)) usage('a provider id is lowercase letters, digits and dashes (pixelriver services list shows them)');
    const { removed, keptCopy, error } = removeAppPath(home, id);
    const text = removed
      ? `${id}: the recorded app path was removed; detection looks in the usual places again.${kept(keptCopy)}`
      : `${id}: no app path was recorded.${error ? ` warning: ${error}` : ''}`;
    return { data: { id, removed, ...(keptCopy ? { keptCopy } : {}), ...(error ? { error } : {}) }, text };
  }
  const [id, file, ...extra] = ctx.argv;
  if (!id || file === undefined || extra.length) usage(form);
  if (!ID_RE.test(id)) usage('a provider id is lowercase letters, digits and dashes (pixelriver services list shows them)');
  const card = (ctx.deps?.cards ?? loaded(ctx)).providers.get(id);
  if (!card) fail(`No provider card "${plain(id)}"`, 1, { error: { code: 'unknown-provider', fix: 'pixelriver services list shows the loaded cards' } });
  if (!(card.layer === 'seed' || card.review === 'approved')) {
    fail(`the card "${id}" is not approved, so PixelRiver does not look up or start the program it names`, 1, {
      error: { code: 'unreviewed-card', fix: `the user approves the card first (pixelriver services approve ${id} opens the page that shows what it may do), then record the path` },
    });
  }
  if (platform !== process.platform) fail(`app paths are checked on this machine's file system (${process.platform})`, 1, { error: { code: 'path-invalid', fix: 'record the path on the machine where the app is installed' } });
  const checked = checkAppPath(card, file, checks);
  if (!checked.ok) fail(checked.message, 1, { error: { code: checked.code, fix: checked.fix } });
  const { keptCopy } = setAppPath(home, id, checked.path);
  const runs = (Array.isArray(card.capabilities) ? card.capabilities : []).some((c) => c?.surface === 'app' || c?.surface === 'cli');
  return {
    data: { id, path: checked.path, folder: path.dirname(checked.path), recorded: true, programs: programNameList(card, platform), ...(keptCopy ? { keptCopy } : {}) },
    text: `Recorded ${providerName(card)}: ${visibleText(checked.path)} (in ${visibleText(path.dirname(checked.path))}). pixelriver services status now finds it there (user path).${runs ? ` Start it with: pixelriver run --app ${id} -- <args>` : ''}${kept(keptCopy)}`,
  };
}

function loaded(ctx: SubCtx) {
  const env = ctx.env ?? process.env;
  return loadCards({ ...(ctx.deps?.pluginRoot ? { pluginRoot: ctx.deps.pluginRoot } : {}), home: pixelriverHome(env), projectRoot: projectRootOf(ctx.cwd) });
}

function list(ctx: SubCtx) {
  checkFlags(ctx.flags, {}, 'list');
  if (ctx.argv.length) usage('pixelriver services list takes no arguments');
  const cards = loaded(ctx);
  const providers = [...cards.providers.values()]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((c) => ({
      id: c.id,
      name: plain(c.name),
      layer: c.layer,
      origin: c.origin,
      review: c.review,
      status: c.status,
      capabilities: (Array.isArray(c.capabilities) ? c.capabilities : []).map((cap) => ({ id: cap.id, kind: cap.kind, surface: cap.surface ?? null })),
    }));
  const errors = cardErrors(cards);
  const lines = providers.length
    ? providers.map((p) => `${p.id.padEnd(22)} ${`${p.layer}/${p.review}`.padEnd(18)} ${p.name}: ${p.capabilities.map((c) => c.id).join(', ')}`)
    : ['No provider cards loaded (seed: plugin/services/providers, user: $PIXELRIVER_HOME/providers, project: pixelriver/providers).'];
  for (const e of errors) lines.push(`warning: ${plain(e.source)}: skipped (${visibleText(e.message).slice(0, 200)})`);
  return { data: { providers, errors }, text: lines.join('\n') };
}

function show(ctx: SubCtx) {
  checkFlags(ctx.flags, {}, 'show');
  const [id, ...extra] = ctx.argv;
  if (!id || extra.length) usage('usage: pixelriver services show <provider-id|capability-id>');
  const cards = loaded(ctx);
  const provider = cards.providers.get(id);
  const card = provider ?? findCapability(cards, id)?.provider;
  if (!card) fail(`No provider card or capability "${plain(id)}"`, 1, { error: { code: 'not-found', fix: 'pixelriver services list shows the loaded cards' } });
  const hides = card.layer !== 'seed' && cards.seeds.has(card.id) ? `note: your ${card.layer} copy at ${visibleText(card.file)} hides the shipped card ${card.id}\n` : '';
  // --json is the whole card: direction and other invisible characters in its text shown as escapes, as the text shows them
  return { data: visibleStrings(card), text: `${hides}${cardText(card, { capability: provider ? null : id })}` };
}

/** A JSON value with every string's invisible characters (direction marks included) shown as escapes (visibleText). */
function visibleStrings(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return visibleText(value);
  if (depth > 64) return value;
  if (Array.isArray(value)) return value.map((v) => visibleStrings(v, depth + 1));
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [visibleText(k), visibleStrings(v, depth + 1)]));
  return value;
}

function schema(ctx: SubCtx) {
  checkFlags(ctx.flags, {}, 'schema');
  if (ctx.argv.length) usage('pixelriver services schema takes no arguments');
  const s = cardJsonSchema();
  return { data: s, text: JSON.stringify(s, null, 2) };
}

// ------------------------------------------------------------------------------ add, check, approve

async function add(ctx: SubCtx) {
  checkFlags(ctx.flags, { values: ['scope'], booleans: ['force'] }, 'add');
  const [file, ...extra] = ctx.argv;
  if (!file || extra.length) usage('usage: pixelriver services add <card.json> [--scope user|project] [--force]');
  const scope = ctx.flags.scope ?? 'user';
  if (scope !== 'user' && scope !== 'project') usage('--scope takes user or project');
  const env = ctx.env ?? process.env;
  const home = pixelriverHome(env);
  const projectRoot = projectRootOf(ctx.cwd);
  assertRelayablePaths({ home, projectRoot }); // before anything is written: the commands for the user must be showable
  const result = await addCard({
    file: path.resolve(ctx.cwd, file),
    scope,
    home,
    projectRoot,
    fetch: ctx.deps?.fetch,
    force: ctx.flags.force === true,
    ...(ctx.deps?.pluginRoot ? { pluginRoot: ctx.deps.pluginRoot } : {}),
  });
  // An unreviewed card: the absolute commands the user runs to approve it (never a bare pixelriver).
  if (result.review !== 'approved') {
    const relay = { home, env, projectRoot };
    result.userCommands = { approve: approveRelay(result.id, relay), ...(result.authKind === 'api-key' ? { keysAdd: keysAddRelay(result.id, result.id, relay) } : {}) };
  }
  return { data: result, text: renderAdded(result) };
}

async function check(ctx: SubCtx) {
  checkFlags(ctx.flags, { booleans: ['all'] }, 'check');
  const [id, ...extra] = ctx.argv;
  const all = ctx.flags.all === true;
  if (extra.length || (id && all) || (!id && !all)) usage('usage: pixelriver services check <provider-id> | --all');
  if (id && !ID_RE.test(id)) usage('a provider id is lowercase letters, digits and dashes (pixelriver services list shows them)');
  const cards = loaded(ctx);
  const rows = await checkCards({
    ...(id ? { ids: [id] } : { all: true }),
    cards,
    fetch: ctx.deps?.fetch,
    home: pixelriverHome(ctx.env ?? process.env),
  });
  const count = (state: string) => rows.filter((r) => r.state === state).length;
  const errors = cardErrors(cards);
  const data = { rows, checked: rows.length - count('skipped'), skipped: count('skipped'), stale: count('stale'), inconclusive: count('inconclusive'), errors };
  const skipped = errors.map((e) => `warning: ${plain(e.source)}: skipped (${visibleText(e.message).slice(0, 200)})`);
  return { data, text: [renderChecks(rows), ...skipped].join('\n') };
}

const providerName = (card: LoadedCard | undefined) => plain(typeof card?.name === 'string' && card.name ? card.name : card?.id);

function formatDuration(ms: number) {
  if (ms % 3_600_000 === 0) return `${ms / 3_600_000}h`;
  if (ms % 60_000 === 0) return `${ms / 60_000}m`;
  if (ms % 1000 === 0) return `${ms / 1000}s`;
  return `${ms}ms`;
}

async function approve(ctx: SubCtx) {
  checkFlags(ctx.flags, { values: ['timeout'], booleans: ['wait', 'browser'] }, 'approve');
  const [id, ...extra] = ctx.argv;
  if (!id || extra.length) usage('usage: pixelriver services approve <provider-id> [--wait] [--no-browser] [--timeout 15m]');
  if (!ID_RE.test(id)) usage('a provider id is lowercase letters, digits and dashes (pixelriver services list shows them)');
  const timeoutMs = ctx.flags.timeout === undefined ? DEFAULT_PAGE_TIMEOUT_MS : parseDuration(ctx.flags.timeout);
  const env = ctx.env ?? process.env;
  const home = pixelriverHome(env);
  const card = loaded(ctx).providers.get(id);
  if (!card) fail(`No provider card "${plain(id)}"`, 1, { error: { code: 'not-found', fix: 'pixelriver services list shows the loaded cards' } });
  if (card.review === 'approved') {
    return { data: { id, review: 'approved', already: true }, text: `${id} is already approved${card.layer === 'seed' ? ' (cards shipped with PixelRiver always are)' : ''}.` };
  }
  // The page is pinned to the card shown here (argv): a card swapped in the project after it opens is never approved.
  const pin = securityHash(card);

  const browserFor = async (url: string) => (ctx.flags.browser === false ? ({ ok: false, skipped: true } as const) : openBrowser(url, { env, cwd: ctx.cwd ?? process.cwd() }));
  const where = (url: string, browser: Awaited<ReturnType<typeof browserFor>>) =>
    browser.ok ? `Opened ${url}` : browser.skipped ? `Open ${url} in your browser` : `Could not open a browser (${plain(browser.error)}). Open ${url} yourself`;
  const what = `review ${providerName(card)} there and approve it, or press "Not now".`;

  if (ctx.flags.wait === true) {
    const ticket = createTicket({ home, kind: 'approve', name: id, payload: { provider: id, card: pin, ...ticketGame(ctx.cwd) } });
    const page = await runPage({ home, kind: 'approve', name: id, ticketId: ticket.id, token: ticket.token, flags: { card: pin }, cwd: ctx.cwd, env, deps: ctx.deps, timeoutMs });
    const browser = await browserFor(page.url);
    ctx.stderr.write(`${where(page.url, browser)}: ${what} Waiting up to ${formatDuration(timeoutMs)}…\n`);
    const outcome = await page.done;
    const review = loaded(ctx).providers.get(id)?.review ?? 'unreviewed';
    // first-load binding: whether something else loaded the page (its final ticket counts it as `reopened`)
    const final = readTicket(home, 'approve', id);
    const reopened = final?.id === ticket.id ? reopenedCount(final) : 0;
    const note = reopened ? ` Note: ${reopenedNote(reopened, 'approval page', { done: outcome.state === 'done' })}.` : '';
    const declined = outcome.state === 'done' && outcome.result?.declined === true;
    const texts = {
      done: declined ? `${id}: declined. ${APPROVE_DECLINED_TEXT}` : `${id}: approved.`,
      timeout: `${id}: the approval page timed out; nothing was approved. Open it again with pixelriver services approve ${id} (under Codex the user runs the command services_status gives).`,
      superseded: `${id}: this approval page was replaced by a newer one; nothing was approved here.`,
      failed: `${id}: the approval page failed: ${plain(outcome.error ?? 'unknown error')}`,
    };
    return { data: { id, state: outcome.state, review, ...(declined ? { declined: true } : {}), ...(outcome.error ? { error: plain(outcome.error) } : {}), ...(reopened ? { reopened } : {}) }, text: `${texts[outcome.state] ?? `${id}: ${outcome.state}`}${note}`, exitCode: outcome.state === 'done' ? 0 : 1 };
  }

  const { url } = await startDetachedPage({ home, kind: 'approve', name: id, args: [`--card=${pin}`], payload: { provider: id, card: pin, ...ticketGame(ctx.cwd) }, cwd: ctx.cwd, env, timeoutMs });
  const browser = await browserFor(url);
  const next = `pixelriver services wait ${id} (blocks until the user answers; after an approval the review reads approved: pixelriver services show ${id})`;
  return {
    data: { id, url, pending: true, browser: browser.ok ? 'opened' : browser.skipped ? 'skipped' : 'failed', next },
    text: `${where(url, browser)}: ${what} Then: ${next}`,
  };
}

const WAIT_DEFAULT_MS = 10 * 60 * 1000;
const WAIT_POLL_MS = 250;
/** A page that passed its `expiresAt` by this much without a final state is treated as timed out (its process died). */
const PAGE_GRACE_MS = 10_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** What a wait says after `Not now` on an approval page (after the id and `declined.`). */
const APPROVE_DECLINED_TEXT = 'The owner chose "Not now" on the page: nothing was approved. Go on without it; open the page again only if they ask.';

/** `wait <id>`: block until the approval page of a card is done, like `pixelriver keys wait`. */
async function wait(ctx: SubCtx) {
  checkFlags(ctx.flags, { values: ['timeout'] }, 'wait');
  const [id, ...extra] = ctx.argv;
  if (!id || extra.length) usage('usage: pixelriver services wait <provider-id> [--timeout 10m]');
  if (!ID_RE.test(id)) usage('a provider id is lowercase letters, digits and dashes (pixelriver services list shows them)');
  const timeoutMs = ctx.flags.timeout === undefined ? WAIT_DEFAULT_MS : parseDuration(ctx.flags.timeout);
  const home = pixelriverHome(ctx.env ?? process.env);
  return waitForApprovePage({ home, id, timeoutMs, review: () => loaded(ctx).providers.get(id)?.review ?? 'unreviewed' });
}

/**
 * Wait up to `timeoutMs` for the approval page of card `id` to end: `{ data: { id, state, review, declined?, url?,
 * error?, reopened? }, text, exitCode }` with state `done` (exit 0: approved, or `declined` after `Not now`),
 * `timeout`, `superseded`, `failed` or, when the wait ran out first, `pending`. `review` gives the card's review as
 * it loads once the wait ends.
 */
export async function waitForApprovePage({ home, id, timeoutMs = WAIT_DEFAULT_MS, review: reviewOf = () => 'unreviewed' }: { home: string; id: string; timeoutMs?: number; review?: () => string }) {
  const first = readTicket(home, 'approve', id);
  if (!first) fail(`No approval page for "${plain(id)}"`, 1, { error: { code: 'approve-no-page', fix: `pixelriver services approve ${id}` } });
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const t = readTicket(home, 'approve', id);
    let state = null;
    if (!t || t.id !== first.id) state = 'superseded';
    else if (t.state !== 'pending') state = t.state as string; // the ticket's state: a text field pages.mts createTicket/updateTicket write, not checked to be a string here
    else if (typeof t.expiresAt === 'string' && Date.parse(t.expiresAt) + PAGE_GRACE_MS < Date.now()) state = 'timeout';
    if (state || Date.now() >= deadline) {
      state ??= 'pending';
      const review = reviewOf();
      // first-load binding: a second load of this page (or a request without its session) is counted in its ticket
      const reopened = t?.id === first.id ? reopenedCount(t) : 0;
      // `Not now` on the page: the page is done, and its answer is that nothing was approved
      const declined = state === 'done' && field(t?.result, 'declined') === true;
      const data = { id, state, review, ...(declined ? { declined: true } : {}), ...(state === 'pending' && t?.url ? { url: t.url } : {}), ...(state === 'failed' && t?.error ? { error: plain(t.error) } : {}), ...(reopened ? { reopened } : {}) };
      const texts: Record<string, string> = {
        done: declined ? `${id}: declined. ${APPROVE_DECLINED_TEXT}` : `${id}: approved.`,
        timeout: `${id}: the approval page timed out; nothing was approved. Open it again with pixelriver services approve ${id} (under Codex the user runs the command services_status gives).`,
        superseded: `${id}: this approval page was replaced by a newer one; run pixelriver services wait ${id} to wait for that one.`,
        failed: `${id}: the approval page failed: ${plain(t?.error ?? 'unknown error')}`,
        pending: `${id}: still waiting for the user to answer${t?.url ? ` at ${t.url}` : ' on the page in their browser'}. Run pixelriver services wait ${id} again.`,
      };
      return { data, text: `${texts[state] ?? `${id}: ${state}`}${reopened ? ` Note: ${reopenedNote(reopened, 'approval page', { done: state === 'done' })}.` : ''}`, exitCode: state === 'done' ? 0 : 1 };
    }
    await sleep(Math.min(WAIT_POLL_MS, deadline - Date.now()));
  }
}

// ------------------------------------------------------------------------------ connect, disconnect

/** What tests may inject into connect/disconnect: the PATH lookup, the process runner, the launcher writer. */
const HOST_DEPS = Object.freeze(['lookup', 'run', 'ensureLauncher', 'platform', 'userHome', 'timeoutMs', 'exclude']);

/** `connect` / `disconnect`: print the host's own commands; run them only with --apply. */
async function hostRegistration(ctx: SubCtx, action: 'connect' | 'disconnect') {
  checkFlags(ctx.flags, { values: ['host', 'scope'], booleans: ['apply'] }, action);
  const form = `pixelriver services ${action} <provider-id|${GATEWAY_ID}> --host claude|codex|both [--scope local|project|user] [--apply]`;
  const [id, ...extra] = ctx.argv;
  if (!id || extra.length) usage(`usage: ${form}`);
  if (!ID_RE.test(id)) usage('a provider id is lowercase letters, digits and dashes (pixelriver services list shows them)');
  const { host, scope } = ctx.flags;
  if (host === undefined) usage(`--host is required (claude, codex or both): ${form}`);
  if (host !== 'both' && !HOSTS.includes(host)) usage('--host takes claude, codex or both');
  if (scope !== undefined && !SCOPES.includes(scope)) usage(`--scope takes ${SCOPES.join(', ')}`);
  const env = ctx.env ?? process.env;
  const deps = ctx.deps ?? {};
  const projectRoot = projectRootOf(ctx.cwd);
  return hostCommand({
    action,
    id,
    host: host as Parameters<typeof hostCommand>[0]['host'], // the --host check above (usage throws) leaves only both, claude or codex
    scope,
    apply: ctx.flags.apply === true,
    cards: deps.cards ?? loaded(ctx),
    home: pixelriverHome(env),
    env,
    cwd: ctx.cwd,
    projectRoot,
    deps: Object.fromEntries(HOST_DEPS.filter((k) => deps[k] !== undefined).map((k) => [k, deps[k]])),
  });
}

const connect = (ctx: SubCtx) => hostRegistration(ctx, 'connect');
const disconnect = (ctx: SubCtx) => hostRegistration(ctx, 'disconnect');

// ------------------------------------------------------------------------------ licenses, balance, spend

/** `licenses`: what the assets owe their providers; exit 1 when a shipped asset is not cleared for a commercial game. */
async function licenses(ctx: SubCtx) {
  checkFlags(ctx.flags, { booleans: ['write'] }, 'licenses');
  if (ctx.argv.length) usage('pixelriver services licenses takes no arguments (--write puts the credit lines in CREDITS.md)');
  const [{ licenseReport, renderLicenses, writeCredits, writeFontLicenses }, { readCredentials }] = await Promise.all([import('../services/licenses.mts'), import('../services/credentials.mts')]);
  const projectRoot = findProjectRoot(ctx.cwd);
  const inProject = existsSync(path.join(projectRoot, PROJECT_FILE));
  // CREDITS.md belongs to a game: outside a PixelRiver project there is no game folder to write it into
  if (ctx.flags.write === true && !inProject) {
    fail(`this folder is not inside a PixelRiver project (no ${PROJECT_FILE.replace(/\\/g, '/')} here or above), so there is no game to write CREDITS.md for`, 1, {
      error: { code: 'no-project', fix: 'run it in the game folder (or pass --cwd <game folder>)' },
    });
  }
  let project = null;
  if (inProject) {
    try {
      project = readProject(projectRoot);
    } catch {
      throw new CliError(`${PROJECT_FILE.replace(/\\/g, '/')} is not valid JSON, so it is not known whether this is a commercial game`, 1, { error: { code: 'project-invalid', fix: 'fix it by hand or restore it from git' } });
    }
  }
  let credentials = {};
  try {
    credentials = readCredentials(pixelriverHome(ctx.env ?? process.env));
  } catch {
    // the plan on a credential is only a fallback; without it an unknown plan means the most restrictive terms
  }
  const report = licenseReport({ projectRoot, cards: ctx.deps?.cards ?? loaded(ctx), credentials, project });
  // a recorded OFL or Apache font ships its license text: --write copies it under public/licenses/ beside the credit line
  const fontsWritten = ctx.flags.write === true ? writeFontLicenses(projectRoot, report.fontLicenses) : null;
  const written = ctx.flags.write === true ? writeCredits(projectRoot, report.credits) : null;
  const data = { ok: report.blockers.length === 0, ...report, ...(written ? { written: { file: path.relative(projectRoot, written.file).replace(/\\/g, '/'), changed: written.changed, created: written.created } } : {}), ...(fontsWritten ? { fontsWritten } : {}) };
  return { data, text: renderLicenses(report, { credits: written, fontsWritten }), exitCode: report.blockers.length ? 1 : 0 };
}

const hasOwn = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** `pixelriver services balance --need`: the credits left are below what the caller needs (0 ok, 1 no balance, 2 usage). */
const BALANCE_SHORT_EXIT = 3;

/**
 * `balance <credential|provider> [--need <credits>]`: run the card's balance request with the stored key (the key is
 * never shown); with a usage counter and a limit (ElevenLabs), also the credits left and the reset date. `--need`
 * exits BALANCE_SHORT_EXIT when fewer credits are left (1 when it cannot tell). A balance read is never in the ledger.
 */
async function balance(ctx: SubCtx) {
  checkFlags(ctx.flags, { values: ['need'] }, 'balance');
  const [name, ...extra] = ctx.argv;
  if (!name || extra.length) usage('usage: pixelriver services balance <credential|provider> [--need <credits>]');
  if (!ID_RE.test(name)) usage('a credential or provider name is lowercase letters, digits and dashes (pixelriver keys list shows the credentials)');
  const need = ctx.flags.need === undefined ? null : Number(ctx.flags.need);
  if (need !== null && !(Number.isFinite(need) && need >= 0)) usage('--need takes the credits the next calls need, a number (pixelriver services balance elevenlabs --need 1600)');
  const [{ credentialForProvider, readCredentials, resolveCredentialWithReason, setCredentialMeta }, { credentialFailure }, { runBalance }, { commandBackend, envBackend, osBackend }, { clearNoCredits, showsCredit }, { balanceCard, creditsLeft }, { matchRule }] = await Promise.all([
    import('../services/credentials.mts'),
    import('../services/http.mts'),
    import('../services/card-requests.mts'),
    import('../services/keystore.mts'),
    import('../services/credit-hold.mts'),
    import('../services/balances.mts'),
    import('../services/limits.mts'),
  ]);
  const env = ctx.env ?? process.env;
  const home = pixelriverHome(env);
  const cards = ctx.deps?.cards ?? loaded(ctx);
  const projectRoot = projectRootOf(ctx.cwd);
  const all = readCredentials(home);

  // Like the broker: a provider id means the project's credential for it; otherwise a credential name means its provider.
  let card;
  let credName;
  if (cards.providers.has(name)) {
    card = cards.providers.get(name)!;
    credName = credentialForProvider(projectRoot, name);
  } else if (hasOwn(all, name)) {
    const provider = typeof all[name].provider === 'string' && all[name].provider ? all[name].provider : name;
    card = cards.providers.get(provider);
    credName = name;
    if (!card) fail(`credential "${plain(name)}" belongs to provider "${plain(provider)}", which has no card here`, 1, { error: { code: 'unknown-provider', fix: 'add the provider card (pixelriver services add) or remove the credential (pixelriver keys rm)' } });
  } else {
    fail(`no provider card or credential named "${plain(name)}"`, 1, { error: { code: 'not-found', fix: 'pixelriver services list shows the cards; pixelriver keys list the credentials' } });
  }
  if (card.review !== 'approved') {
    fail(`provider card "${card.id}" is not reviewed, so PixelRiver will not send the key to its hosts`, 1, {
      error: { code: 'unreviewed-card', owner: ownerApproves(card), fix: `ask the user to approve the card (the page shows what it may do) by running this ${RELAY_WHERE}: ${relayOr(() => approveRelay(card.id, { home, env, projectRoot }))}`, relay: true },
    });
  }
  const backends = ctx.deps?.backends ?? { os: osBackend({ env, home }), env: envBackend({ env }), command: commandBackend({ env, cwd: ctx.cwd ?? process.cwd() }) };
  const res = await resolveCredentialWithReason({ name: credName, cards, home, env, backends, expectProvider: card.id });
  if (!res.resolved) throw credentialFailure(card, credName, res, hasOwn(all, credName), { home, env, projectRoot });
  const values = res.resolved.values;

  // a user card that replaced a shipped one without a balance request borrows the shipped request (on its own hosts only)
  const result = await runBalance({ provider: balanceCard(card, cards) ?? card, values, ...(ctx.deps?.fetch ? { fetch: ctx.deps.fetch } : {}) });

  // Like every broker call: a refused key marks a stored credential invalid (not an answer the card's limits.noCredits
  // names: out of credits, the key is fine); an accepted one settles `unverified`.
  const noCredits = !result.ok && matchRule(card.limits?.noCredits, result.status, result.error);
  if (hasOwn(all, credName)) {
    const patch: Record<string, unknown> = {};
    if ((result.status === 401 || result.status === 403) && !noCredits) patch.state = 'invalid';
    else if (result.ok) {
      if (res.resolved.state === 'unverified') patch.state = 'valid';
      if (Object.keys(result.extract).length) patch.extract = { ...(typeof all[credName].extract === 'object' && all[credName].extract ? all[credName].extract : {}), ...result.extract };
    }
    if (Object.keys(patch).length) setCredentialMeta(home, credName, patch, { knownValues: Object.values(values) });
  }

  // A balance that shows credit ends the broker's no-credits hold on this provider + credential (credit-hold.mts).
  const holdCleared = result.ok && showsCredit(result.extract) ? clearNoCredits(home, card.id, credName) : false;

  const shown = Object.entries(result.extract).map(([k, v]) => `${plain(k)} ${plain(v)}`).join(', ');
  // the forecast: credits left from a credit figure, or from a usage counter and its limit, and the reset date
  const forecast = result.ok ? creditsLeft(result.extract) : null;
  const data: Record<string, unknown> & { left?: unknown; resetAt?: unknown; noCredits?: boolean; need?: number; short?: number | null } = { name: credName, provider: card.id, ok: result.ok, status: result.status, extract: result.extract, error: result.error, holdCleared };
  if (forecast) {
    data.left = forecast.left;
    if (forecast.resetAt) data.resetAt = forecast.resetAt;
  }
  if (noCredits) data.noCredits = true;
  const lines = [];
  if (result.ok) {
    const left = forecast?.from === 'limit' ? ` · credits left ${forecast.left} (${plain(forecast.limit)} - ${plain(forecast.count)})` : '';
    const reset = forecast?.resetAt ? `${left ? ',' : ' ·'} resets ${forecast.resetAt}` : '';
    lines.push(`${credName}: ${shown || 'the balance request succeeded, but the card extracts no values'}${left}${reset}${holdCleared ? ' · no-credits hold ended' : ''}`);
  } else {
    lines.push(`${credName}: balance not available (${plain(result.error ?? `HTTP ${result.status}`)})${noCredits ? ' · out of credits (the key is fine)' : ''}`);
  }
  let exitCode = result.ok ? 0 : 1;
  if (need !== null && result.ok) {
    data.need = need;
    if (!forecast) {
      data.short = null;
      lines.push(`credits left cannot be told from this balance (no credit figure, and no one usage counter with the limit of the same name), so --need ${need} is not met`);
      exitCode = 1;
    } else {
      data.short = Math.max(0, Math.round((need - forecast.left) * 1e6) / 1e6);
      if (data.short > 0) {
        lines.push(`warning: ${card.id} has ${forecast.left} credits left, ${data.short} short of the ${need} needed (--need): do not start those calls; use a fallback or ask the user to add credits${forecast.resetAt ? ` (the plan resets ${forecast.resetAt})` : ''}`);
        exitCode = BALANCE_SHORT_EXIT;
      }
    }
  }
  return { data, text: lines.join('\n'), exitCode };
}

function allowanceText(a: unknown, remaining: SpendFigure | undefined, creditsText: (n: number) => string = String) {
  if (!isRecord(a)) return '-';
  if (a.mode === 'budget') {
    const amount = (u: string, n: number) => (u === 'credits' ? creditsText(n) : n); // whole credits, as in the spend line
    const budget = ['credits', 'usd'].filter((u) => typeof a[u] === 'number').map((u) => `${amount(u, a[u] as number)} ${u}`).join(' + '); // a[u]: the filter on this line
    const left = remaining ? ` (${(['credits', 'usd'] as const).flatMap((u) => { const n = remaining[u]; return n === undefined ? [] : [`${amount(u, n)} ${u} left`]; }).join(', ')})` : '';
    return `budget ${budget || '(no amount)'}${left}`;
  }
  return plain(a.mode ?? '-');
}

/**
 * One provider's entry of balancesSince: the snapshot it starts from (as balances.mts balanceStart reads it from the
 * state file, not checked here), who else used the key, and the balance now with what was used since, or why not.
 */
type BalanceEntry = {
  since: unknown; start: unknown; shared?: boolean; otherProjects?: string[]; usersKnown?: boolean; error?: string;
  now?: Record<string, unknown>; used?: Record<string, number>; notes?: string[];
  other?: NonNullable<ReturnType<typeof otherSpend>> & { usdText?: string };
};

/**
 * The current balance of every provider that has a starting snapshot (taken by the broker before the project's first
 * paid call): runs each card's balance request with its stored key (never shown) and reports what was used since.
 * A provider whose card, key or balance cannot be read gets an `error` instead.
 */
async function balancesSince(ctx: SubCtx, projectRoot: string, ids: string[]) {
  const [{ balanceCard, balanceStart, balanceUsed, keyUseNoted, otherKeyUsers }, { credentialForProvider, resolveCredentialWithReason }, { runBalance }, { commandBackend, envBackend, osBackend }] = await Promise.all([
    import('../services/balances.mts'),
    import('../services/credentials.mts'),
    import('../services/card-requests.mts'),
    import('../services/keystore.mts'),
  ]);
  const env = ctx.env ?? process.env;
  const home = pixelriverHome(env);
  const out: Record<string, BalanceEntry> = {};
  const starts = ids.map((id) => [id, balanceStart(projectRoot, id)]).filter(([, s]) => s);
  if (!starts.length) return out;
  const cards = ctx.deps?.cards ?? loaded(ctx);
  const backends = ctx.deps?.backends ?? { os: osBackend({ env, home }), env: envBackend({ env }), command: commandBackend({ env, cwd: ctx.cwd ?? process.cwd() }) };
  for (const [id, start] of starts) {
    const entry: BalanceEntry = { since: start.at, start: start.extract };
    out[id] = entry;
    const credName = typeof start.credential === 'string' && start.credential ? start.credential : credentialForProvider(projectRoot, id);
    // a balance is account-wide: name the other projects on this machine that used the same key since the snapshot
    const others = otherKeyUsers(home, credName, projectRoot, start.at);
    entry.shared = others.length > 0;
    if (others.length) entry.otherProjects = others.map((o) => o.name);
    // the record of who used the key exists for this period only when this project's own use was noted
    else entry.usersKnown = keyUseNoted(home, credName, projectRoot);
    if (ctx.flags.balance === false) {
      entry.error = 'not read (--no-balance)';
      continue;
    }
    const card = cards.providers.get(id);
    if (!card || card.review !== 'approved') {
      entry.error = 'no approved card';
      continue;
    }
    try {
      const res = await resolveCredentialWithReason({ name: credName, cards, home, env, backends, expectProvider: id });
      if (!res.resolved) {
        entry.error = `the key could not be read (${res.reason ?? 'unavailable'})`;
        continue;
      }
      const r = await runBalance({ provider: balanceCard(card, cards) ?? card, values: res.resolved.values, ...(ctx.deps?.fetch ? { fetch: ctx.deps.fetch } : {}) });
      if (!r.ok) {
        entry.error = `balance not available (${plain(r.error ?? `HTTP ${r.status}`, 200)})`;
        continue;
      }
      entry.now = Object.fromEntries(Object.entries(r.extract).filter(([, v]) => typeof v === 'number'));
      Object.assign(entry, balanceUsed(start.extract, entry.now));
    } catch (err) {
      entry.error = plain(errorMessage(err) ?? 'error');
    }
  }
  return out;
}

/**
 * `spend`: per provider, the calls from the ledger split into paid (priced and unpriced), polls (GET/HEAD, not billed)
 * and failed, the usd and credits recorded (`~`: includes PixelRiver's estimates), what credit providers' balances say was
 * used since the first paid call, and each service's allowance. A usd figure is never printed without the number of
 * paid calls it leaves out (unpriced). A balance's `Other (outside this project)` line is that balance change minus this
 * project's receipts since the snapshot (the owner's own use, other projects on the key); retries and regenerations
 * and unclear calls (a timeout, a drop, a 5xx: maybe charged) get a line each.
 */
async function spend(ctx: SubCtx) {
  checkFlags(ctx.flags, { booleans: ['balance'] }, 'spend');
  if (ctx.argv.length) usage('pixelriver services spend takes no arguments');
  const projectRoot = projectRootOf(ctx.cwd);
  if (!projectRoot) fail('this is not a PixelRiver project (no pixelriver/project.json), so there is no spend ledger or allowance to report', 1, { error: { code: 'not-a-project', fix: 'run it inside the game project (pixelriver init creates pixelriver/project.json)' } });
  const { allowanceLeft, creditsText, creditsUsdText, otherSpend, planFromBalance, providerPlanPrices, receiptsSince, spendSummary } = await import('../services/ledger.mts');
  const { creditUsd } = await import('../services/pricing.mts');
  let project;
  try {
    project = readProject(projectRoot);
  } catch {
    throw new CliError(`${PROJECT_FILE.replace(/\\/g, '/')} is not valid JSON, so the allowances are not known`, 1, { error: { code: 'project-invalid', fix: 'fix it by hand or restore it from git' } });
  }
  // the allowances as the user's yes on this machine stands: a budget a cloned or copied project.json carries, and
  // nobody confirmed here, allows nothing (machine-record.mts) and gets a line that says so
  const granted = grantedView(projectRoot, project, { env: ctx.env ?? process.env });
  const summary = spendSummary(projectRoot, granted.project);
  // the provider cards, loaded once when first needed (a credit's dollar price, the plan prices); false when they do not load
  let cards: ReturnType<typeof loaded> | false | null = null;
  const cardOf = (id: string) => {
    if (cards === null) {
      try {
        cards = ctx.deps?.cards ?? loaded(ctx);
      } catch {
        cards = false; // no cards: credits are shown without dollars
      }
    }
    return cards ? cards.providers?.get(id) ?? null : null;
  };
  const byProvider: Record<string, SpendRow & { remaining?: SpendFigure; balance?: BalanceEntry }> = Object.fromEntries(Object.entries(summary.byProvider).map(([id, row]) => {
    // a dollar budget counts the provider's credits at the dollar price of one its card states, as the refusal does
    const dollarBudget = isRecord(row.allowance) && typeof row.allowance.usd === 'number' && row.credits !== undefined;
    const remaining = allowanceLeft(row, { creditUsd: dollarBudget ? creditUsd(cardOf(id)) : null });
    return [id, { ...row, ...(remaining ? { remaining } : {}) }];
  }));
  const ids = Object.keys(byProvider).sort();
  const balances = await balancesSince(ctx, projectRoot, ids);
  for (const [id, b] of Object.entries(balances)) byProvider[id].balance = b;
  const lines = ids.length
    ? [
        ['provider', 'calls', 'paid', 'polls', 'failed', 'usd', 'credits', 'unpriced', 'allowance'],
        ...ids.map((id) => {
          const r = byProvider[id];
          const figure = (v: unknown, est: unknown) => (v === undefined ? '-' : `${est ? '~' : ''}${v}`); // ~: includes PixelRiver's estimate
          const credits = r.credits === undefined ? undefined : creditsText(r.credits);
          return [plain(id), String(r.calls), String(r.paid), String(r.polls), String(r.failed), figure(r.usd, r.usdEstimated), figure(credits, r.creditsEstimated), String(r.unpriced), allowanceText(r.allowance, r.remaining, creditsText)];
        }),
      ]
    : [];
  const widths = lines.length ? lines[0].map((_, i) => Math.max(...lines.map((row) => row[i].length))) : [];
  const out = lines.length ? lines.map((row) => row.map((c, i) => c.padEnd(widths[i])).join('  ').trimEnd()) : ['No calls are recorded yet (.pixelriver/spend.jsonl) and no service has an allowance in pixelriver/project.json.'];
  for (const id of Object.keys(balances).sort()) {
    const b = balances[id];
    const used = Object.entries(b.used ?? {}).map(([k, v]) => `${plain(k)} ${v}`).join(', ');
    // a balance is the whole account's: say so, and name the other projects on this machine that used the key
    const scope = b.shared
      ? `shared account: includes other projects (${(b.otherProjects ?? []).slice(0, 5).map((n: unknown) => plain(n, 60)).join(', ')}${(b.otherProjects ?? []).length > 5 ? ', …' : ''} used this key since then)`
      : b.usersKnown
        ? 'account-wide: no other PixelRiver project on this machine used this key since then'
        : 'account-wide: includes any other project using this key; no record of other projects for this period';
    out.push(`${plain(id)} balance since ${plain(b.since)} (${scope}): ${b.error ? plain(b.error, 200) : used ? `used ${used}` : 'no change'}${(b.notes ?? []).length ? ` (${b.notes!.map((n: unknown) => plain(n, 160)).join('; ')})` : ''}`); // b.notes: the length test on this line
  }
  // credits in dollars at the card's plan prices: the plan the balance records, else the span of the listed plans
  const usdOf = (id: string, credits: number) => {
    const plans = providerPlanPrices(cardOf(id));
    const b = balances[id];
    return creditsUsdText(credits, plans, planFromBalance(b?.now, plans) ?? planFromBalance(b?.start as Parameters<typeof planFromBalance>[0], plans)); // b.start: the snapshot's extract, an object by balanceStart's check (balances.mts:58)
  };
  // Other (outside this project): the balance change minus this project's receipts since the snapshot (owner's own use
  // elsewhere, other projects on the key), in dollars only as "≈ … at <plan>", never as an exact figure
  for (const id of Object.keys(balances).sort()) {
    const b = balances[id];
    if (b.error || !b.used) continue;
    const o = otherSpend(b.used, receiptsSince(projectRoot, id, b.since as string)); // b.since: the snapshot's time balances.mts:95 writes into the state file, not checked to be a string here
    if (!o) continue;
    const usd = o.other > 0 ? usdOf(id, o.other) : null;
    b.other = { ...o, ...(usd ? { usdText: usd } : {}) };
    out.push(otherLine(id, b, o, { creditsText, usd }));
  }
  const t = summary.totals;
  if (t.paid || t.usd) out.push(totalLine(t, ids.map((id) => [id, byProvider[id]]), balances, { creditsText, usdOf }));
  const replaced = ids.filter((id) => byProvider[id].replaced?.tasks);
  if (replaced.length) {
    const part = (id: string) => {
      // part runs only on the ids of replaced, whose rows have replaced (the filter above)
      const r = byProvider[id].replaced!;
      const cost = [r.credits !== undefined ? `${creditsText(r.credits)} credits` : null, r.usd !== undefined ? `$${r.usd}` : null].filter(Boolean).join(' + ');
      return `${plain(id)} ${countOf(r.tasks, 'task')}${cost ? `, ${cost}` : ''}`;
    };
    out.push(`replaced by a retry or a regeneration: ${replaced.map(part).join('; ')} (in the totals above: what the final assets cost includes them)`);
  }
  if (t.unclear) out.push(`unclear: ${countOf(t.unclear, 'call')} ended without a clear answer (a timeout, a dropped connection, a 5xx): the vendor may have run and charged them; pixelriver http checks before sending the same request again`);
  const notHere = granted.unconfirmed.filter((k) => k.startsWith('services.'));
  if (notHere.length) out.push(`not confirmed on this machine: ${notHere.map((k) => plain(k)).join(', ')} in pixelriver/project.json (a cloned or copied project carries it), so it allows no paid call here: ask the user, then record their yes with pixelriver project set and --user-approved "<their words>"`);
  return { data: { byProvider, allowance: summary.allowance, totals: summary.totals, ...(notHere.length ? { notConfirmed: notHere } : {}) }, text: out.join('\n') };
}

/**
 * The `Other (outside this project)` line of a balance: what the account used that this project's receipts do not
 * hold. Above 0 it is plain other use (the owner's own, other projects on the key), with dollars only as an
 * approximation at the card's plan prices; at 0 none; below 0 the receipts are above the change (estimates high).
 * @param b balancesSince's entry
 */
function otherLine(id: string, b: Record<string, any>, o: NonNullable<ReturnType<typeof otherSpend>>, { creditsText, usd }: { creditsText: (n: number) => string; usd: string | null }) {
  const unit = /character/i.test(o.name) ? 'characters' : 'credits';
  const mine = `${o.estimated ? '~' : ''}${creditsText(o.receipts)}`;
  const head = `${plain(id)} Other (outside this project)`;
  if (o.other < 0) return `${head}: none; this project's receipts (${mine} ${unit}) are ${creditsText(-o.other)} above the balance change (${creditsText(o.used)}): PixelRiver's estimates ran high, or credits were refunded or are still held`;
  if (o.other === 0) return `${head}: none (the balance change, ${creditsText(o.used)} ${unit}, matches this project's receipts)`;
  const who = b.shared
    ? `it includes other PixelRiver projects on this machine that used the key (${(b.otherProjects ?? []).slice(0, 5).map((n: unknown) => plain(n, 60)).join(', ')})`
    : b.usersKnown
      ? 'no other PixelRiver project on this machine used the key since then, so it is use elsewhere (the vendor\'s website, another machine or tool)'
      : 'use elsewhere: the vendor\'s website, another tool, or another project on this key';
  const unpriced = o.unpriced ? `; it also holds this project's ${countOf(o.unpriced, 'unpriced call')}, whose cost the ledger does not know` : '';
  return `${head}: ${creditsText(o.other)} ${unit}${usd ? ` (${usd})` : ''} = balance change ${creditsText(o.used)} − this project's receipts ${mine} since ${plain(b.since)}; ${who}${unpriced}${o.estimated ? " (~: the receipts include PixelRiver's estimates)" : ''}`;
}

/**
 * The spend headline: what the priced calls cost (dollars, then credits per provider, `~` where PixelRiver estimated it from
 * a card's cost note), then the unpriced paid calls, which always make the real spend higher, with where to look for
 * them: a balance line, or no measure at all.
 * @param t spendSummary totals
 * @param rows per provider
 * @param balances balancesSince's answer
 * @param show whole
 *   credits, and "≈ $X at <plan>" where the card lists plan prices
 */
function totalLine(t: Record<string, any>, rows: Array<[string, Record<string, any>]>, balances: Record<string, any>, { creditsText, usdOf }: { creditsText: (n: number) => string; usdOf: (id: string, credits: number) => string | null }) {
  const credits = rows.filter(([, r]) => r.credits !== undefined).map(([id, r]) => {
    const usd = usdOf(id, r.credits);
    return `${plain(id)} ${r.creditsEstimated ? '~' : ''}${creditsText(r.credits)} credits${usd ? ` (${usd})` : ''}`;
  });
  const usd = `${t.estimated ? '~' : ''}$${t.usd} from ${countOf(t.usdCalls, 'call')} with a usd figure`;
  const priced = t.usdCalls ? `${usd}${credits.length ? ` + ${credits.join(', ')}` : ''}` : credits.length ? `${credits.join(', ')} (no call with a usd figure)` : usd;
  const unpricedRows = rows.filter(([, r]) => r.unpriced);
  let unpriced = `unpriced: ${t.unpriced ? `${t.unpriced} of ${t.paid}` : `none of ${t.paid}`} paid ${t.paid === 1 ? 'call' : 'calls'}`;
  if (unpricedRows.length) {
    unpriced += ` (${unpricedRows.map(([id, r]) => `${plain(id)} ${r.unpriced}`).join(', ')}), so the real spend is higher`;
    const measured = unpricedRows.filter(([id]) => balances[id]).map(([id]) => plain(id));
    const none = unpricedRows.filter(([id]) => !balances[id]).map(([id]) => plain(id));
    const where = [];
    if (measured.length) where.push(`see the ${measured.join(', ')} balance line${measured.length === 1 ? '' : 's'}`);
    if (none.length) where.push(`${none.join(', ')}: no balance measure`);
    unpriced += ` (${where.join('; ')})`;
  }
  return `total: ${priced}; ${unpriced}. ${countOf(t.polls, 'poll')} and ${countOf(t.failed, 'failed call')} are not counted as paid.${t.estimated || credits.some((c) => c.includes('~')) ? " ~ = PixelRiver's estimate from the cards' cost notes." : ''}`;
}

const SUBCOMMANDS = { status, suggest: suggestCommand, setup, 'app-path': appPath, list, show, schema, add, check, approve, wait, connect, disconnect, licenses, balance, spend };
/** What run gives for `pixelriver services <name>`: that subcommand's result. */
export type ServicesResult<K extends keyof typeof SUBCOMMANDS> = Awaited<ReturnType<(typeof SUBCOMMANDS)[K]>>;

/** @param ctx */
export async function run(ctx: CommandContext & { env?: Record<string, string | undefined>; deps?: Record<string, unknown> }): Promise<CommandResult & { text: string }> {
  const [sub, ...rest] = ctx.argv;
  const fn = Object.hasOwn(SUBCOMMANDS, sub ?? '') ? SUBCOMMANDS[sub as keyof typeof SUBCOMMANDS] : null;
  if (!fn) usage(`Unknown or missing services subcommand "${plain(sub ?? '')}" (expected: ${Object.keys(SUBCOMMANDS).join(', ')})`);
  return fn({ ...ctx, argv: rest });
}
