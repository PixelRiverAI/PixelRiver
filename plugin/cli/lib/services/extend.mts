// The extender: how the user's agent adds a service PixelRiver has never heard of, and keeps it current. The agent
// researches the vendor's docs, writes a provider card, and `pixelriver services add` validates it, probes the
// docs and the check URL (probe.mts), and writes it as an UNREVIEWED agent card; the user approves it on a
// local page (`pixelriver services approve`). `pixelriver services check` re-probes cards and records which ones no
// longer match the vendor's docs (stale.mts: `$PIXELRIVER_HOME/stale.json`, never a card file), so the agent can
// refresh them. All product knowledge lives in cards: nothing here names a vendor.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { isoDateTime } from '../dates.mts';
import { field, isRecord } from '../guards.mts';
import { CliError } from '../output.mts';
import { PLUGIN_ROOT } from '../paths.mts';
import { PROJECT_FILE, findProjectRoot } from '../project.mts';
import { approveCard, cardContentHash, loadCards, securityHash, validateCard } from './cards.mts';
import type { LoadedCard } from './cards.mts';
import { renderConnectStoppedPage, renderDeclinedPage } from './connect-page.mts';
import { homePaths, projectPaths } from './home.mts';
import { writeJsonAtomic } from './ledger.mts';
import { AGENT_REOPENED_MESSAGE, CARD_APPROVED_MESSAGE, REOPENED_MESSAGE, registerPageKind, renderApprovePage, renderApprovedPage, replacementContext, startedByAgent } from './pages.mts';
import type { PageKindCtx, PagePrepareCtx } from './pages.mts';
import { describeProbe, mapLimit, oneLine, runProbes } from './probe.mts';
import type { Probe } from './probe.mts';
import { HOME_INSIDE_FIX, RELAY_WHERE, approveRelay, homeInside, relayOr, userCommand } from './relay.mts';
import { clearStale, readStale, recordStale, refreshAdvice, staleMarkFor } from './stale.mts';
import { AGENT_PROVIDER } from './suggest.mts';

const CHECK_CONCURRENCY = 3;
const MAX_CARD_BYTES = 1024 * 1024;
/** Longest stale reason PixelRiver records. */
const MAX_REASON = 300;
const RESERVED_IDS = new Set([AGENT_PROVIDER]);
/** The origins a card may be added with: written by the agent, or by the user. (`seed` is for cards PixelRiver ships.) */
const ADD_ORIGINS = Object.freeze(['agent', 'user']);
/** Windows opens these as devices whatever the extension, so `<id>.json` cannot be a file. */
const DEVICE_NAME_RE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/;
const LAYER_RANK = Object.freeze({ seed: 0, user: 1, project: 2 });

/** An approval page's `state`: it lasts for the page's life. */
type ApproveState = Record<string, unknown>;
/** What an approval page's `ctx` carries (the page server fills it; `state` lasts for the page's life). */
type ApproveCtx = PagePrepareCtx<ApproveState> | PageKindCtx<ApproveState>;

/** One row of `pixelriver services check`. */
type CheckRow = {
  id: string; layer: string; review: string; state: 'ok' | 'stale' | 'inconclusive' | 'nothing-to-check' | 'skipped';
  action: 'unchanged' | 'marked' | 'cleared' | 'failed'; reason?: string; path?: string; note?: string;
  problems: string[]; probes: Probe[];
};

/**
 * What addCard returns; `userCommands` (the commands the user runs to approve an unreviewed card) is added by
 * `pixelriver services add`, never by addCard.
 */
export type AddResult = {
  id: string; path: string; scope: string; review: 'approved' | 'unreviewed'; origin: string; authKind: string;
  replaces: string | null; shadowedBy: string | null; probes: Probe[]; warnings: string[];
  userCommands?: { approve?: string; keysAdd?: string };
};

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 3)}...` : s);

/** The project root for a working directory (the nearest folder holding pixelriver/project.json), or null. */
export function projectRootOf(cwd: string) {
  const root = findProjectRoot(cwd);
  return existsSync(path.join(root, PROJECT_FILE)) ? root : null;
}

function refuse(message: string, code: string, fix?: string, extra: Record<string, unknown> = {}) {
  return new CliError(message, 1, { error: { code, ...(fix ? { fix } : {}) }, ...extra });
}

/** JSON with sorted keys: two cards are the same card when this is equal. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (isRecord(value)) return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
const sameCard = (a: unknown, b: unknown) => stable(a) === stable(b);

// -------------------------------------------------------------------------------------------- add

function readCardFile(file: string) {
  const shown = oneLine(file, 120);
  let st;
  try {
    st = statSync(file);
  } catch {
    throw refuse(`cannot read ${shown}`, 'card-unreadable', 'check the path of the card file');
  }
  if (!st.isFile()) throw refuse(`${shown} is not a file`, 'card-unreadable', 'pass the path of a JSON card file');
  if (st.size > MAX_CARD_BYTES) throw refuse(`${shown} is too large for a provider card (over 1 MB)`, 'card-too-large', 'a card holds structured fields only; leave documentation out');
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    throw refuse(`cannot read ${shown}`, 'card-unreadable', 'check the path and permissions');
  }
  try {
    return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch (err) {
    throw refuse(`${shown} is not valid JSON (${oneLine(field(err, 'message'), 120)})`, 'card-not-json', 'fix the JSON syntax; `pixelriver services schema` prints the card format');
  }
}

/** A card file's parsed JSON, `null` when it is not an object, `undefined` when it cannot be read. */
function readCardJson(file: string): Record<string, unknown> | null | undefined {
  try {
    const text = readFileSync(file, 'utf8');
    const value = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
    return isRecord(value) ? value : null;
  } catch {
    return undefined;
  }
}

/** Do two paths name one existing file (same device and inode)? */
function sameFile(a: string, b: string) {
  try {
    const x = statSync(a, { bigint: true });
    const y = statSync(b, { bigint: true });
    return x.dev === y.dev && x.ino === y.ino;
  } catch {
    return false;
  }
}

/** Another `*.json` in the layer directory that defines `id`: the loader would skip the file we are about to write. */
function otherFileWithId(dir: string, id: string, target: string) {
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {
    return null;
  }
  const own = path.basename(target);
  // a name that differs only in case is the target itself on a case-insensitive volume (Windows, macOS by default):
  // the same file, not another one
  const sameName = (n: string) => n === own || (n.toLowerCase() === own.toLowerCase() && sameFile(path.join(dir, n), target));
  for (const name of names.sort()) {
    if (sameName(name)) continue;
    const card = readCardJson(path.join(dir, name));
    if (isRecord(card) && card.id === id) return name;
  }
  return null;
}

/**
 * Refuse to write when the target is taken: another file of the layer defines the id, or a different card is
 * already at the path (unless `force`). Run before the probes and again right before the write, because the
 * probes take seconds and something else may have written a card meanwhile.
 */
function guardTarget({ dir, id, target, scope, card, force }: { dir: string; id: string; target: string; scope: string; card: unknown; force: boolean }) {
  const other = otherFileWithId(dir, id, target);
  if (other) {
    throw refuse(`the id "${id}" is already defined by ${other} in the ${scope} layer, so a new ${id}.json would be skipped`, 'duplicate-id', `remove or rename ${other} first, or give the new card another id`);
  }
  if (existsSync(target) && !force) {
    const existing = readCardJson(target);
    if (!isRecord(existing) || !sameCard(existing, card)) {
      throw refuse(`a different card already exists at ${target}`, 'card-exists', 'pass --force to replace it');
    }
  }
}

/** What addCard takes. */
type AddCardOptions = {
  file: string; scope?: 'user' | 'project'; home: string; projectRoot?: string | null; fetch?: typeof fetch;
  origin?: 'agent' | 'user'; force?: boolean; pluginRoot?: string; timeoutMs?: number; budgetMs?: number;
};

/**
 * Add a provider card written by the agent. The card is validated (every error is reported), forced to
 * `origin` (default `agent`, or `user`; a `review` field in the file is dropped, because review is computed by
 * `loadCards`), probed, and written as `<id>.json` into the layer directory. A different card already at that
 * path is refused unless `force`. A card may shadow a seed id: it is `unreviewed` (no key goes through it until
 * the user approves it), with one exception: a USER-layer card (the default scope) whose `securityHash` equals
 * the seed's inherits the shipped approval, because the hashed fields (hosts, headers, check and balance requests,
 * key link, MCP server, detection) are what decide where keys go and what runs. A `project` card never inherits.
 */
export async function addCard({ file, scope = 'user', home, projectRoot = null, fetch: fetchImpl = globalThis.fetch, origin = 'agent', force = false, pluginRoot = PLUGIN_ROOT, timeoutMs, budgetMs }: AddCardOptions = {} as AddCardOptions): Promise<AddResult> { // as: the default has no file or home; every caller passes both (commands/services.mts:419, the tests)
  if (scope !== 'user' && scope !== 'project') throw new CliError('--scope takes user or project', 2);
  if (!ADD_ORIGINS.includes(origin)) throw new CliError(`origin must be one of ${ADD_ORIGINS.join(', ')}`, 2);
  if (scope === 'project' && !projectRoot) {
    throw refuse('--scope project needs a PixelRiver project (a folder with pixelriver/project.json)', 'no-project', 'run `pixelriver init` in the game folder, or add the card to the user layer (the default)');
  }
  // projectRoot!: project scope has one, the check right above refused it without one
  const dir = scope === 'user' ? homePaths(home).providersDir : projectPaths(projectRoot!).providersDir;

  const raw = readCardFile(file);
  const checked = validateCard(raw);
  if (!checked.ok) {
    throw refuse(`the card is not valid (${checked.errors.length} problem${checked.errors.length === 1 ? '' : 's'}):\n${checked.errors.map((e) => `  - ${e}`).join('\n')}`, 'card-invalid', 'fix every problem listed, then run the command again; `pixelriver services schema` prints the card format', { errors: checked.errors });
  }
  const id = raw.id;
  if (RESERVED_IDS.has(id)) throw refuse(`the id "${id}" is reserved for PixelRiver's own pseudo-provider`, 'reserved-id', 'pick another id');
  if (DEVICE_NAME_RE.test(id)) throw refuse(`the id "${id}" is a reserved device name on Windows, so it cannot be a file name`, 'reserved-id', 'pick another id');

  const card = { ...raw, origin };
  delete card.review;
  const target = path.join(dir, `${id}.json`);
  const guard = () => guardTarget({ dir, id, target, scope, card, force });
  guard();

  const current = loadCards({ pluginRoot, home, projectRoot }).providers.get(id);
  const layerOf = current && current.file !== target ? current.layer : null;
  const replaces = layerOf && LAYER_RANK[layerOf] < LAYER_RANK[scope] ? layerOf : null;
  const shadowedBy = layerOf && LAYER_RANK[layerOf] > LAYER_RANK[scope] ? layerOf : null;

  // The card being added may point at a local server (a loopback docs URL), so loopback is allowed here; the
  // private-network rules are not lifted.
  const probes = await runProbes(card, { fetch: fetchImpl, timeoutMs, budgetMs, allowLoopback: true });
  guard(); // the probes took time: check again, right before the write (a narrow window remains, as for any file write)
  // projectRoot!: project scope has one (the no-project check at the top of addCard refused it without one)
  writeJsonAtomic(target, card, scope === 'project' ? { tmpDir: projectPaths(projectRoot!).scratch } : undefined);
  if (!shadowedBy) {
    // A refreshed card ends the record of the old one (it would not apply to it anyway). Not when a project card of the
    // same id is the effective one: the record is about that card.
    try {
      clearStale(home, id);
    } catch {
      // the record is bookkeeping: it stops applying when the card's content changes
    }
  }

  // The review as the loader computes it for the file just written (the project layer left out for a user card,
  // which a project card of the same id would shadow).
  const loaded = loadCards({ pluginRoot, home, projectRoot: scope === 'project' ? projectRoot : null }).providers.get(id);
  const review = loaded && loaded.file === target ? loaded.review : 'unreviewed';

  const warnings = probes.filter((p) => p.ok === false).map(describeProbe);
  if (shadowedBy) warnings.push(`a ${shadowedBy} card with the id "${id}" takes precedence over this one while it exists`);
  return { id, path: target, scope, review, origin, authKind: card.auth.kind, replaces, shadowedBy, probes, warnings };
}

/** The text `pixelriver services add` prints. */
export function renderAdded(result: AddResult & { userCommands?: { approve?: string; keysAdd?: string } }) {
  const lines = [`Added "${oneLine(result.id, 63)}" to the ${result.scope} layer: ${oneLine(result.path, 240)}`];
  if (result.review === 'approved') {
    lines.push('Review: approved (the fields that decide where a key can go are the same as in a card you approved or PixelRiver ships).');
  } else {
    lines.push('Review: unreviewed. Nothing is sent to its hosts and nothing it names runs until the user approves it.');
    const cmds = result.userCommands;
    if (cmds?.approve) {
      lines.push(`To approve it, the user runs this ${RELAY_WHERE}: ${cmds.approve}${cmds.keysAdd ? `; or, to approve it and add a key at once (pasting the key on the page approves it): ${cmds.keysAdd}` : ''}`);
    }
  }
  if (result.replaces) lines.push(`It replaces the ${result.replaces} card with the same id.`);
  const ok = result.probes.filter((p) => p.ok === true).length;
  const failed = result.probes.filter((p) => p.ok === false).length;
  const skipped = result.probes.filter((p) => p.ok === null).length;
  if (result.probes.length) lines.push(`Probes: ${ok} ok, ${failed} failed, ${skipped} not probed (a failed probe is a warning, not an error).`);
  for (const w of result.warnings) lines.push(`warning: ${w}`);
  return lines.join('\n');
}

// ------------------------------------------------------------------------------------------- check

/**
 * The probes that made a card stale and did not run and pass in this run, as names: [] when all did (the record may
 * go). Every probe the record names must be in this run with `ok: true`; one skipped for the budget, the page cap or a
 * loopback rule proves nothing. A record that names none (written by hand) needs every probe of the run to have
 * passed, and otherwise says only that some were not checked (null).
 */
function unconfirmed(record: { refs?: string[] }, probes: Probe[]): string[] | null {
  if (Array.isArray(record.refs) && record.refs.length) return record.refs.filter((ref) => !probes.some((p) => p.ref === ref && p.ok === true));
  return probes.length > 0 && probes.every((p) => p.ok === true) ? [] : null;
}

/** The note on a row whose record stays because its probes were not run this time. */
function keptNote(missing: string[] | null) {
  if (missing === null || missing.length === 0) return 'still marked stale: some probes were not checked this run';
  const names = missing.map((m) => oneLine(m, 80));
  return `still marked stale: ${names.join(', ')} ${names.length === 1 ? 'was' : 'were'} not checked this run`;
}

async function checkOne(card: LoadedCard, { fetchImpl, home, now, timeoutMs, budgetMs }: { fetchImpl: typeof fetch; home: string; now: () => Date; timeoutMs?: number; budgetMs?: number }): Promise<CheckRow> {
  // Loopback is probed only for a shipped card or one the user explicitly approved (approvals.json): not for an
  // unreviewed card, and not for one that is approved only because it matches a shipped card's security fields.
  const probes = await runProbes(card, { fetch: fetchImpl, timeoutMs, budgetMs, allowLoopback: card.approvedBy === 'seed' || card.approvedBy === 'approval' });
  const failed = probes.filter((p) => p.ok === false);
  const definite = failed.filter((p) => p.stale);
  const probed = probes.filter((p) => p.ok !== null);
  const state = definite.length ? 'stale' : failed.length ? 'inconclusive' : probed.length === 0 ? 'nothing-to-check' : 'ok';
  const row: CheckRow = { id: card.id, layer: card.layer, review: card.review, state, action: 'unchanged', probes, problems: failed.map(describeProbe) };
  try {
    // The record of this id: it applies only while the card's content is what was probed.
    const record = readStale(home)[card.id];
    const applies = record !== undefined && record.contentHash === cardContentHash(card);
    if (state === 'stale') {
      row.reason = clip(definite.slice(0, 3).map(describeProbe).join('; '), MAX_REASON);
      if (!(applies && record.reason === row.reason)) {
        recordStale(home, card, { reason: row.reason, at: isoDateTime(now()), refs: definite.map((p) => p.ref) });
        row.action = 'marked';
        row.path = homePaths(home).staleFile;
      }
    } else if (record !== undefined) {
      if (!applies) {
        clearStale(home, card.id); // the record belongs to a card that has since changed
      } else if (state === 'ok') {
        const missing = unconfirmed(record, probes);
        if (missing !== null && missing.length === 0) {
          clearStale(home, card.id);
          row.action = 'cleared';
          row.path = homePaths(home).staleFile;
        } else {
          row.note = keptNote(missing); // nothing failed, but the probe that made the card stale did not run
        }
      }
    }
  } catch (err) {
    row.action = 'failed';
    row.note = `could not record the result: ${oneLine(field(err, 'message'), 160)}`;
  }
  return row;
}

/** What checkCards takes. */
type CheckCardsOptions = {
  ids?: string[]; all?: boolean; cards: { providers: Map<string, LoadedCard> } | Map<string, LoadedCard>; fetch?: typeof fetch;
  home: string; now?: () => Date; timeoutMs?: number; budgetMs?: number;
};

/**
 * Re-run the probes of cards and record what they found in `$PIXELRIVER_HOME/stale.json` (never in a card file, never a
 * copy of a card in any layer). A definite mismatch (a gone docs page, an llms.txt that is an HTML page or empty,
 * a check URL that answers without a key or is gone) marks the card stale until the card changes; passing probes
 * clear the mark. Probes that prove nothing (server errors, timeouts, a site that refuses bots, a redirect to
 * another host) change nothing. `all` checks the cards the user approved and seed cards, and skips the others:
 * an unreviewed card is probed only when named in `ids`, and then never at a loopback address.
 */
export async function checkCards({ ids, all = false, cards, fetch: fetchImpl = globalThis.fetch, home, now = () => new Date(), timeoutMs, budgetMs }: CheckCardsOptions = {} as CheckCardsOptions): Promise<CheckRow[]> { // as: the default has no cards or home; every caller passes both (commands/services.mts:443, the tests)
  const providers = cards instanceof Map ? cards : cards?.providers instanceof Map ? cards.providers : new Map();
  let targets: LoadedCard[];
  if (all) targets = [...providers.values()];
  else {
    const list = [...new Set(Array.isArray(ids) ? ids : [])];
    if (list.length === 0) throw new CliError('name a provider id, or pass --all', 2);
    targets = list.map((id) => {
      const card = providers.get(id);
      if (!card) throw refuse(`No provider card "${oneLine(id, 63)}"`, 'not-found', 'pixelriver services list shows the loaded cards');
      return card;
    });
  }
  return mapLimit(targets, CHECK_CONCURRENCY, (card): CheckRow | Promise<CheckRow> => {
    if (all && card.review !== 'approved') {
      return {
        id: card.id,
        layer: card.layer,
        review: card.review,
        state: 'skipped',
        action: 'unchanged',
        probes: [],
        problems: [],
        note: `not checked: the user has not approved this card; name it to check it: pixelriver services check ${card.id}`,
      };
    }
    return checkOne(card, { fetchImpl, home, now, timeoutMs, budgetMs });
  });
}

/** The text `pixelriver services check` prints. */
export function renderChecks(rows: CheckRow[]) {
  if (rows.length === 0) return 'No provider cards to check.';
  const lines: string[] = [];
  const didByAction: Partial<Record<CheckRow['action'], string>> = { marked: ' · marked stale', cleared: ' · stale mark cleared', failed: ' · not recorded' };
  const width = Math.min(30, Math.max(...rows.map((r) => r.id.length)));
  for (const r of rows) {
    const probed = r.probes.filter((p) => p.ok !== null);
    const okCount = probed.filter((p) => p.ok).length;
    const tally = r.state === 'skipped' ? '' : probed.length ? `${okCount} of ${probed.length} probes ok` : 'no URLs to probe';
    const did = didByAction[r.action] ?? '';
    lines.push(`${oneLine(r.id, 63).padEnd(width)}  ${r.state.padEnd(16)} ${tally}${did}`.trimEnd());
    for (const p of r.problems) lines.push(`    ${p}`);
    if (r.state === 'stale') lines.push(`    next: ${refreshAdvice(r)}`);
    if (r.note) lines.push(`    ${r.note}`);
  }
  return lines.join('\n');
}

// ------------------------------------------------------------------------------------------ approve

/** The card the page is about as the loader sees it now, with what it replaces; null when it is gone. */
function currentView(ctx: ApproveCtx) {
  try {
    // as string | undefined: the approve page's deps are the services command's (ServicesDeps, pluginRoot?: string),
    // passed at commands/services.mts:488; the page server (commands/page-server.mts:73) passes none
    const cards = loadCards({ pluginRoot: (ctx.deps?.pluginRoot as string | undefined) ?? PLUGIN_ROOT, home: ctx.home, projectRoot: projectRootOf(ctx.cwd ?? process.cwd()) });
    const card = cards.providers.get(ctx.name);
    if (!card) return null;
    return { card, replaces: replacementContext({ home: ctx.home, card, seeds: cards.seeds }), stale: staleMarkFor(readStale(ctx.home), card) };
  } catch {
    return null;
  }
}

/** The absolute command that opens this approval page again, as one text (for an error's fix line). */
const pageApprove = (ctx: ApproveCtx) => relayOr(() => approveRelay(ctx.name, { home: ctx.home, env: ctx.env, projectRoot: ctx.cwd }));

/**
 * A command the user runs in their own terminal, for a page: the absolute command alone, one `{ label, text }` per
 * shell (`PowerShell`, `Command Prompt`, or `Terminal`), and the relay's warning as a sentence (null without one).
 * When the command cannot be built there are no commands and the warning says why.
 * @param args the pixelriver arguments, e.g. `['services', 'approve', 'demo', '--cwd', root]`
 */
export function relayParts(args: string[], relay: { home: string; env?: Record<string, string | undefined>; projectRoot?: string | null }): { commands: Array<{ label: string; text: string }>; warning: string | null } {
  try {
    const cmd = userCommand(args, relay);
    const inside = homeInside(relay.home, [relay.projectRoot]);
    return {
      commands: cmd.lines.map((l) => ({ label: l.shell === 'sh' ? 'Terminal' : l.shell, text: l.command })),
      warning: inside ? `PIXELRIVER_HOME is inside the project, so an agent could change the launcher this command runs. To be safe, ${HOME_INSIDE_FIX}.` : null,
    };
  } catch (err) {
    const fix = field(field(field(err, 'details'), 'error'), 'fix');
    return { commands: [], warning: `PixelRiver could not show the command: ${oneLine(field(err, 'message') ?? err, 200)}${fix ? ` (${oneLine(fix, 200)})` : ''}` };
  }
}

/** The absolute command that opens this approval page again, for the page itself: one block per shell. */
const pageApproveParts = (ctx: ApproveCtx) => relayParts(['services', 'approve', ctx.name, ...(ctx.cwd ? ['--cwd', ctx.cwd] : [])], { home: ctx.home, env: ctx.env, projectRoot: ctx.cwd });

/**
 * A closing screen of a Connect page that cannot go on, with the command that opens a new one.
 * @param parts from `relayParts`
 */
export function stoppedPage(parts: { commands: Array<{ label: string; text: string }>; warning: string | null }, page: { title: string; lead: string; tone?: 'warn' | 'error'; code?: string; intro?: string }): string {
  return renderConnectStoppedPage({ ...page, commands: parts.commands, note: parts.warning });
}

/** The closing screen of a page whose card no longer has the security hash the page was opened for. */
export const changedCardPage = (parts: { commands: Array<{ label: string; text: string }>; warning: string | null }) =>
  stoppedPage(parts, { title: 'This service changed while the page was open', lead: 'Nothing was sent, stored or approved.', code: 'card-changed', intro: 'Ask your agent why, then run this:' });

const goneCard = (ctx: ApproveCtx) =>
  stoppedPage(pageApproveParts(ctx), { title: 'This service is no longer available', lead: `The service "${ctx.name}" is gone or no longer valid. Nothing was approved.`, tone: 'error', intro: 'To try again, run this:' });

const APPROVE_PIN_RE = /^[0-9a-f]{64}$/;
const approveChanged = (id: string) =>
  `card-changed: the provider card "${id}" changed after this approval page was opened (its hosts, headers, check, programs or detection differ), so nothing was approved`;
const changedCard = (ctx: ApproveCtx) => changedCardPage(pageApproveParts(ctx));

/** What a Connect page that ended with `Not now` says to any later load, on the neutral closing screen. */
export const DECLINED_MESSAGE = Object.freeze({ title: 'Nothing was approved', text: 'You chose "Not now" on this page.', tone: 'closed' });
/** What the page says when a card that is out of date is sent without its tick box. */
export const STALE_TICK_ERROR = 'Tick the box to approve an out-of-date card.';

/**
 * The `approve` page kind: shows what the approval covers, and on confirm records the approval through
 * `approveCard`. The card file is never edited. The page is pinned to the card it was opened for: the command that
 * starts it passes `--card=<securityHash>` in the page server's argv (an agent cannot write argv), and the page refuses
 * to start, show the form or approve unless the card as it loads now has that hash (`card-changed`), so the approval
 * records exactly the pinned hash. A card swapped in the project after the page opened is never approved. The form
 * also carries the hash, so a card that changed after the page was drawn is not approved either. A card that is out
 * of date (the record of `pixelriver services check`) is approved only with its tick box (`acceptStale=1`).
 *
 * `Not now` (a post with `decline=1`) approves nothing: the page ends `done` with the result `{ declined: true }`,
 * so the command that waits hears the answer.
 */
export const approvePageKind = Object.freeze({
  // a consent gate: the owner's send approves a card
  consent: true,
  // an approval page your agent opened has no command of the user's to run again
  reopenedMessage: (ctx: ApproveCtx) => (startedByAgent(ctx.env) ? AGENT_REOPENED_MESSAGE : REOPENED_MESSAGE),
  // The page server keeps this object for the page's life; a decline rewrites it, since nothing was approved then.
  doneMessage: (ctx: ApproveCtx) => {
    const message = { title: 'Card approved', text: CARD_APPROVED_MESSAGE };
    if (isRecord(ctx?.state)) ctx.state.doneMessage = message;
    return message;
  },
  prepare(ctx: ApproveCtx) {
    const pin = ctx.flags?.card;
    if (typeof pin !== 'string' || !APPROVE_PIN_RE.test(pin)) throw refuse('this approval page was started without the card it is for (--card=<securityHash>)', 'card-pin-missing', `open the approval page again: run this ${RELAY_WHERE}: ${pageApprove(ctx)}`);
    const view = currentView(ctx);
    if (!view) throw refuse(`no provider card "${ctx.name}"`, 'not-found', 'pixelriver services list shows the loaded cards');
    if (securityHash(view.card) !== pin) throw refuse(approveChanged(ctx.name), 'card-changed', `open the approval page again: run this ${RELAY_WHERE}: ${pageApprove(ctx)}`);
    if (view.card.review === 'approved') throw refuse(`provider card "${ctx.name}" is already approved`, 'already-approved');
    ctx.state.pin = pin;
  },
  render(ctx: PageKindCtx<ApproveState>) {
    const view = currentView(ctx);
    if (!view) return goneCard(ctx);
    if (securityHash(view.card) !== ctx.state.pin) return changedCard(ctx);
    return renderApprovePage({ provider: view.card, token: ctx.token, replaces: view.replaces, stale: view.stale, expiresAt: ctx.expiresAt });
  },
  async onSubmit(form: URLSearchParams, ctx: PageKindCtx<ApproveState>) {
    const view = currentView(ctx);
    // `Not now`: an answer, whatever became of the card; nothing else is read from the form
    if (form.get('decline') === '1') {
      if (isRecord(ctx.state.doneMessage)) Object.assign(ctx.state.doneMessage, DECLINED_MESSAGE);
      return { html: renderDeclinedPage({ provider: view?.card ?? { id: ctx.name } }), done: true, result: { declined: true } };
    }
    if (!view) return { html: goneCard(ctx), done: false };
    if (securityHash(view.card) !== ctx.state.pin) return { html: changedCard(ctx), fail: approveChanged(ctx.name) };
    const { card, replaces, stale } = view;
    const again = (error: string) => ({ html: renderApprovePage({ provider: card, token: ctx.token, replaces, stale, expiresAt: ctx.expiresAt, error }), done: false });
    if (form.get('card') !== securityHash(card)) return again('The provider card changed while this page was open. Check what it allows again, then decide. Nothing was approved.');
    // an out-of-date card (the page shows the notice and the tick box for a record with a reason) needs the tick
    if (typeof stale?.reason === 'string' && stale.reason && form.get('acceptStale') !== '1') return again(STALE_TICK_ERROR);
    if (card.review !== 'approved') {
      try {
        approveCard(ctx.home, card);
      } catch (err) {
        return again(`The approval could not be saved (${oneLine(field(err, 'code') ?? field(err, 'message'), 80)}). Nothing was approved.`);
      }
    }
    return { html: renderApprovedPage({ provider: card }), done: true, result: { approved: true, id: card.id } };
  },
});

registerPageKind('approve', approvePageKind);
