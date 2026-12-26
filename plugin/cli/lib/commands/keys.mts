// `pixelriver keys add|wait|source|list|test|rm|doctor|import`: the key vault. The user pastes a key into a local
// page (or a script pipes it in), so it never enters the agent's chat, argv or files; PixelRiver checks it with the
// provider and stores it in the OS key store. No subcommand prints a value and none takes one as an argument.
// The page is a consent gate against untrusted cards, not a wall against a malicious local process (see the
// threat model in services/pages.mts). This module also registers the `key` page kind.
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import util from 'node:util';
import { isoDateTime } from '../dates.mts';
import { errorCode, isRecord } from '../guards.mts';
import { CliError, count, usage } from '../output.mts';
import { projectPageName } from '../play.mts';
import { PROJECT_FILE, findProjectRoot } from '../project.mts';
import { approveCard, loadCards, securityHash } from '../services/cards.mts';
import type { LoadedCard } from '../services/cards.mts';
import { renderDeclinedPage } from '../services/connect-page.mts';
import { clearNoCredits, showsCredit } from '../services/credit-hold.mts';
import { DECLINED_MESSAGE, STALE_TICK_ERROR, changedCardPage, relayParts, stoppedPage } from '../services/extend.mts';
import { pathLookup, untrustedRoots } from '../services/detect.mts';
import type { Backends, CredentialMeta, FieldMeta } from '../services/credentials.mts';
import { fingerprint, readCredentials, removeCredentialMeta, resolveCredentialWithReason, setCredentialMeta } from '../services/credentials.mts';
import { pixelriverHome } from '../services/home.mts';
import { commandBackend, defaultRun, envBackend, keystoreDoctor, osBackend, targetName, windowsPowerShellPath } from '../services/keystore.mts';
import {
  AGENT_REOPENED_MESSAGE,
  DEFAULT_PAGE_TIMEOUT_MS,
  KEY_SAVED_MESSAGE,
  REOPENED_MESSAGE,
  createTicket,
  licenseRows,
  openBrowser,
  parseDuration,
  readTicket,
  readTicketResult,
  registerPageKind,
  reopenedCount,
  reopenedNote,
  renderConnectedPage,
  renderKeyPage,
  replacementContext,
  runPage,
  startDetachedPage,
  startedByAgent,
} from '../services/pages.mts';
import type { PageKindCtx, PagePrepareCtx } from '../services/pages.mts';
import { keyAddCommand } from '../services/pathutil.mts';
import { runCheck } from '../services/card-requests.mts';
import type { CheckResult } from '../services/card-requests.mts';
import { RELAY_WHERE, assertRelayablePaths, keysAddRelay, relayOr } from '../services/relay.mts';
import { makeRedactor } from '../services/redact.mts';
import { readStale, staleMarkFor } from '../services/stale.mts';
import type { CommandContext } from './index.mts';

type Env = Record<string, string | undefined>;
type Flags = CommandContext['flags'];
type OsStore = ReturnType<typeof osBackend>;
/** What the commands take from their `deps` (tests inject them). */
type KeysDeps = {
  os?: OsStore;
  fetch?: typeof fetch;
  backends?: Backends;
  stdin?: typeof process.stdin;
  readTicketResult?: typeof readTicketResult;
  pluginRoot?: string;
};
/** The context of one keys subcommand: the command's own, with the environment and PixelRiver home resolved. */
type SubCtx = CommandContext & { env: Env; home: string; deps?: KeysDeps };
/** A field of a provider card's `auth.fields`. */
type CardField = Record<string, unknown> & { name: string };
/** What a finished key page reports: the check's state, the plan, what it extracted, or that the owner declined. */
type KeyResult = { state?: string; plan?: string | null; extract?: object; declined?: boolean };
/** A key page's own record while it serves (the page server keeps it for the page's life). */
type KeyPageState = { providerId: string; pin: string; plan: string | null; os: OsStore; fetch: typeof fetch; approvedOnly: boolean; doneMessage?: object };

const REFUSE_MESSAGE = 'never pass a key on the command line; use the page or --stdin';
/** How a key page is opened again under Codex (in hints): the gateway's keys_add, which opens it itself on Windows for an approved card. */
const CODEX_KEYS_ADD = "under Codex call the gateway's keys_add with the same name and provider. On Windows, for an approved card, it opens the page itself, else relay the absolute command it gives";
const CHECK_ACCOUNT = 'Check the account with pixelriver services status before opening another key page';
/** Flags that would carry a value on argv: refused for every keys subcommand. */
const VALUE_FLAGS = ['key', 'value', 'secret', 'token', 'password', 'api-key', 'apikey'];
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const ENV_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** One `--map` entry: `VAR=credential`. */
const MAP_ENTRY_RE = new RegExp(`^(${ENV_RE.source.slice(1, -1)})=(${NAME_RE.source.slice(1, -1)})$`);
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const MAX_VALUE_CHARS = 16 * 1024;
const MAX_INPUT_BYTES = 64 * 1024;
const MAX_ENV_FILE_BYTES = 1024 * 1024;
const DEFAULT_WAIT_MS = 10 * 60 * 1000;
const WAIT_POLL_MS = 250;
/** A page that passed its `expiresAt` by this much without a final state is treated as timed out (its process died). */
const STALE_GRACE_MS = 10_000;
const CLIPBOARD_TIMEOUT_MS = 15_000;
const CLIPBOARD_PS = "$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $c = Get-Clipboard -Raw; if ($c) { [Console]::Out.Write($c) }";

const hasOwn = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Card text printed to a terminal: no control characters (no escape-sequence injection). */
const plain = (s: unknown) => String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '');

// --------------------------------------------------------------------------------------- helpers

/** Exit 2 with the fixed refusal; `why` (never containing argv text) is appended. */
function refuseValue(why?: string) {
  throw new CliError(why ? `${REFUSE_MESSAGE} (${why})` : REFUSE_MESSAGE, 2, {
    error: { code: 'keys-value-in-argv', fix: 'run `pixelriver keys add <name>` and paste the key into the page, or pipe it: `… | pixelriver keys add <name> --stdin`' },
  });
}

/** Does any argv element hold `value`? (A value of 6+ characters as a substring, a shorter one only whole.) */
function argvHolds(argv: unknown, value: unknown) {
  if (typeof value !== 'string' || value === '' || !Array.isArray(argv)) return false;
  return argv.some((a) => typeof a === 'string' && (value.length >= 6 ? a.includes(value) : a === value));
}

function requireName(value: unknown, usageLine: string) {
  if (value === undefined) usage(`missing the credential name: pixelriver ${usageLine}. Use an account alias such as openai-work. Enter the key only on the protected setup page. Keep keys out of chat and command arguments.`);
  if (typeof value !== 'string' || !NAME_RE.test(value)) {
    throw new CliError('a credential name is lowercase letters, digits and dashes (up to 63 characters), like a provider id', 2, {
      error: { code: 'credentials-invalid-name', fix: 'for example `openai` or `openai-work`' },
    });
  }
  return value;
}

function stringFlag(flags: Readonly<Record<string, unknown>>, name: string, { required = false } = {}) {
  const v = flags[name];
  if (v === undefined || v === false) {
    if (required) usage(`--${name} <value> is required`);
    return undefined;
  }
  if (typeof v !== 'string' || v === '') usage(`--${name} needs a value`);
  return v;
}

function providerFlag(flags: Readonly<Record<string, unknown>>, fallback: string | undefined, { required = false } = {}) {
  const id = stringFlag(flags, 'provider', { required }) ?? fallback;
  if (typeof id !== 'string' || !NAME_RE.test(id)) usage('--provider takes a provider card id (lowercase letters, digits and dashes)');
  return id;
}

function cardFields(card: LoadedCard | null | undefined): CardField[] {
  return Array.isArray(card?.auth?.fields) ? card.auth.fields.filter((f: unknown) => isRecord(f) && typeof f.name === 'string') : [];
}

const fieldLabel = (f: CardField) => (typeof f.label === 'string' && f.label ? f.label : f.name);

/** Cards from the seed, user and (when cwd is inside a PixelRiver project) project layers. */
function loadAllCards({ home, cwd, pluginRoot }: { home: string; cwd?: string; pluginRoot?: string }) {
  const root = findProjectRoot(cwd ?? process.cwd());
  const projectRoot = existsSync(path.join(root, PROJECT_FILE)) ? root : null;
  return loadCards({ home, projectRoot, ...(pluginRoot ? { pluginRoot } : {}) });
}

/** The provider card for a key: it must exist and take an API key. `cards` (the gateway's own view) skips the load. */
function loadKeyCard({ home, cwd, providerId, pluginRoot, cards: given }: { home: string; cwd?: string; providerId: string; pluginRoot?: string; cards?: { providers: Map<string, LoadedCard>; seeds?: Map<string, LoadedCard> } }) {
  const cards = given ?? loadAllCards({ home, cwd, pluginRoot });
  const card = cards.providers.get(providerId);
  if (!card) {
    throw new CliError(`no provider card "${providerId}"`, 1, {
      error: { code: 'unknown-provider', fix: 'pass --provider <id> with the id of an existing provider card (seed, ~/.pixelriver/providers or pixelriver/providers)' },
    });
  }
  if (card.auth?.kind !== 'api-key' || cardFields(card).length === 0) {
    throw new CliError(`provider "${providerId}" does not take an API key (auth.kind ${plain(card.auth?.kind)})`, 1, {
      error: { code: 'not-an-api-key-provider', fix: 'only api-key providers have keys to store' },
    });
  }
  return { card, cards };
}

/** Refuse to reuse a credential name that belongs to another provider (its value would go to the wrong hosts). */
function assertSameProvider(home: string, name: string, providerId: string) {
  const all = readCredentials(home);
  const meta = hasOwn(all, name) ? all[name] : null;
  const owner = meta && typeof meta.provider === 'string' && meta.provider ? meta.provider : meta ? name : null;
  if (owner && owner !== providerId) {
    throw new CliError(`credential "${name}" belongs to provider "${owner}", not "${providerId}"`, 1, {
      error: { code: 'provider-mismatch', fix: `choose a unique account name for ${providerId} (pixelriver/project.json services.${providerId}.credential)` },
    });
  }
}

/**
 * Refuse a credential name that is the id of ANOTHER loaded card (`keys add openai --provider meshy`): a name that is
 * a card id means that card's credential to the broker, `pixelriver run` and `services connect`, so such a credential could
 * never be used for its own provider, and the tools would disagree about whose it is.
 */
function assertNotOtherCard(cards: { providers: Map<string, LoadedCard> } | undefined, name: string, providerId: string) {
  if (name !== providerId && cards?.providers instanceof Map && cards.providers.has(name)) {
    throw new CliError(`"${name}" is the id of another provider card, so it cannot name a ${providerId} credential`, 1, {
      error: { code: 'provider-mismatch', fix: `choose a unique account name for ${providerId} (pixelriver/project.json services.${providerId}.credential)` },
    });
  }
}

async function assertOsUsable(os: OsStore) {
  let status;
  try {
    status = await os.available();
  } catch (err) {
    status = { ok: false, reason: err instanceof CliError ? err.message : 'the OS key store could not be probed' };
  }
  if (!status.ok) {
    throw new CliError(`no usable OS key store: ${String(status.reason ?? 'unknown reason').replace(/\.$/, '')}`, 1, {
      error: {
        code: 'keystore-unavailable',
        fix: 'run `pixelriver keys doctor`; or keep the key in an env var or a secret manager and register it with `pixelriver keys source <name> --provider <id> --env VAR` or `--command <argv…>`',
      },
    });
  }
}

function cleanValue(raw: unknown, label: string) {
  const v = typeof raw === 'string' ? raw.trim() : '';
  if (!v) throw new CliError(`missing a value for ${plain(label)}`, 1);
  if (v.length > MAX_VALUE_CHARS) throw new CliError(`the value for ${plain(label)} is too long for a key (over ${MAX_VALUE_CHARS} characters)`, 1);
  if (CONTROL_RE.test(v)) throw new CliError(`the value for ${plain(label)} contains a line break or control character; give only the key`, 1);
  return v;
}

/** The plan a user picked: a card plan id, or null for "Not sure" / none. */
function pickPlan(card: LoadedCard | null | undefined, raw: unknown) {
  if (raw === undefined || raw === null || raw === '' || raw === 'unsure') return null;
  const plans = Array.isArray(card?.plans) ? card.plans.filter((p) => isRecord(p) && typeof p.id === 'string') : [];
  if (typeof raw === 'string' && plans.some((p) => p.id === raw)) return raw;
  throw new CliError(plans.length ? `choose one of the plans: ${plans.map((p) => p.id).join(', ')} (or leave it unset)` : 'this provider card lists no plans', 1);
}

/** Text with every given value (and its encodings) masked. */
function scrub(text: unknown, values: Record<string, string> | null | undefined) {
  return makeRedactor(Object.entries(values ?? {}).map(([name, value]) => ({ name, value }))).redact(String(text));
}

const errorText = (err: unknown) => (err instanceof CliError ? err.message : 'an unexpected error happened');

/** Run the card's check request; never throws for a card request problem (that is `unverified` with a reason). */
async function safeCheck(card: LoadedCard, values: Record<string, string>, fetchImpl?: typeof fetch, timeoutMs?: number) {
  const none = (error: string): CheckResult => ({ state: 'unverified', status: null, negativeStatus: null, extract: {}, error });
  if (!isRecord(card?.auth?.check)) return none('the provider card has no check request');
  try {
    return await runCheck({ provider: card, values, fetch: fetchImpl ?? globalThis.fetch, timeoutMs });
  } catch (err) {
    if (err instanceof CliError) return none(scrub(err.message, values));
    throw err;
  }
}

function fingerprintSummary(values: Record<string, string>) {
  const names = Object.keys(values);
  if (names.length === 1) return fingerprint(values[names[0]]);
  return names.map((n) => `${n}:${fingerprint(values[n])}`).join(',');
}

// -------------------------------------------------------------------------------- check and store

/**
 * Check a key with the provider, then (only when it is valid, or the caller confirms an unverified or
 * non-discriminating result) store every field in the OS key store and record the metadata (backend `os`,
 * fingerprints, state, plan, extract, checkedAt; never a value). With `approve`, an unreviewed card is
 * approved through `approveCard` (the card file is never edited): only a page submit passes it, because
 * pasting a key on a page that showed what the card may do is the user's approval. The approval is the
 * last step, after the values and the metadata were written; if any step fails, the touched fields go
 * back to their previous values, the previous metadata is restored and the card stays unapproved, so an
 * already-stored key is never lost half-way and a failed save approves nothing.
 */
export async function checkAndStore({ home, card, name, values, plan = null, allowUnverified = false, approve = false, pin, os, fetch: fetchImpl, timeoutMs }: {
    home: string; card: any; name: string; values: Record<string, string>; plan?: string | null;
    allowUnverified?: boolean; approve?: boolean; pin?: string; os: { get: Function; set: Function; delete: Function };
    fetch?: typeof fetch; timeoutMs?: number;
  }): Promise<{
  stored: boolean; state: string; status: number | null; negativeStatus: number | null; error: string | null;
  extract: object; plan: string | null; fingerprint?: string; approved?: boolean;
}> {
  // `pin` (a page's pinned securityHash): the card must still be the one the page was opened for, before the key is
  // sent to its check; an approval then records exactly that hash.
  if (pin !== undefined && securityHash(card) !== pin) throw new CliError(cardChanged(card?.id), 1, { error: { code: 'card-changed', fix: CHECK_ACCOUNT } });
  const check = await safeCheck(card, values, fetchImpl, timeoutMs);
  const base = { state: check.state, status: check.status, negativeStatus: check.negativeStatus, error: check.error, extract: check.extract ?? {}, plan };
  if (check.state === 'invalid') return { stored: false, ...base };
  if (check.state !== 'valid' && !allowUnverified) return { stored: false, ...base };

  assertSameProvider(home, name, card.id);
  let approved = false;
  const fields = Object.keys(values);
  const previous: Record<string, string | null | undefined> = {};
  for (const f of fields) {
    try {
      previous[f] = await os.get(targetName(name, f));
    } catch {
      previous[f] = undefined; // unknown: a rollback leaves this field alone
    }
  }
  const touched: string[] = [];
  const rollback = async () => {
    for (const f of touched) {
      try {
        if (typeof previous[f] === 'string') await os.set(targetName(name, f), previous[f]);
        else if (previous[f] === null) await os.delete(targetName(name, f));
      } catch {
        // best effort
      }
    }
  };
  const all = readCredentials(home);
  const existing = hasOwn(all, name) ? all[name] : null;
  const stale = existing && isRecord(existing.fields) ? Object.entries(existing.fields).filter(([f]) => !fields.includes(f)) : [];
  let metaTouched = false;
  try {
    for (const f of fields) {
      await os.set(targetName(name, f), values[f]);
      touched.push(f);
    }
    metaTouched = true;
    if (stale.length) removeCredentialMeta(home, name); // the new fields replace the old set whole
    setCredentialMeta(
      home,
      name,
      {
        provider: card.id,
        fields: Object.fromEntries(fields.map((f) => [f, { backend: 'os', fingerprint: fingerprint(values[f]) }])),
        state: check.state,
        checkedAt: isoDateTime(),
        plan: plan ?? null,
        extract: check.extract ?? {},
      },
      { knownValues: Object.values(values) },
    );
    // Last: approve only once the key and its metadata are safely written.
    if (approve && card.review !== 'approved') {
      approveCard(home, card);
      approved = true;
    }
  } catch (err) {
    await rollback();
    if (metaTouched) {
      try {
        removeCredentialMeta(home, name);
        if (existing) setCredentialMeta(home, name, existing);
      } catch {
        // best effort: the values are back; `pixelriver keys add` records them again
      }
    }
    throw err;
  }
  for (const [f, rec] of stale) {
    if (rec?.backend !== 'os') continue;
    try {
      await os.delete(targetName(name, f));
    } catch {
      // best effort: an orphaned entry holds no live credential (its metadata is gone)
    }
  }
  return { stored: true, ...base, fingerprint: fingerprintSummary(values), approved };
}

/** Why a key was not stored. Card and vendor text pass through `plain` (it is printed to terminals too). */
function refusalText(card: LoadedCard | null | undefined, r: { state: string; status: number | null; negativeStatus?: number | null; error?: string | null }) {
  const name = plain(typeof card?.name === 'string' && card.name ? card.name : card?.id);
  if (r.state === 'invalid') return `${name} refused this key (HTTP ${r.status}). Check that you copied the whole key. Nothing was saved.`;
  if (r.state === 'non-discriminating') {
    return `${name}'s check also succeeds without any key (HTTP ${r.status} with the key, HTTP ${r.negativeStatus} without), so PixelRiver cannot tell whether this key works. Nothing was saved.`;
  }
  return `PixelRiver could not check this key: ${plain(r.error ?? 'no answer from the provider')}. Nothing was saved.`;
}

/** The host a card's key check goes to, or null. */
function checkHost(card: LoadedCard | null | undefined) {
  try {
    return new URL(String(card?.auth?.check?.url)).host || null;
  } catch {
    return null;
  }
}

const capital = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/**
 * Why a key was not stored, for the key page: `summary` is a sentence a person can act on, `detail` the raw fact
 * under it (the HTTP status and the host that gave it, or the error). Card and vendor text pass through `plain`.
 * @param r a check result that stored nothing
 */
export function checkSummary(card: any, r: { state: string; status: number | null; negativeStatus?: number | null; error?: string | null }): { summary: string; detail: string | null } {
  const name = plain(typeof card?.name === 'string' && card.name ? card.name : card?.id);
  const host = checkHost(card);
  const http = r.status == null ? null : `HTTP ${r.status}${host ? ` from ${plain(host)}` : ''}`;
  if (r.state === 'non-discriminating') {
    return { summary: `${name} answers this check without a key, so the check proves nothing.`, detail: `HTTP ${r.status} with the key, HTTP ${r.negativeStatus} without` };
  }
  if (r.state === 'invalid' || r.status === 401 || r.status === 403) return { summary: `${name} did not accept this key.`, detail: http };
  if (r.status === 402) return { summary: `${name} accepted the key, but the account has no credit.`, detail: http };
  if (r.status === 429) return { summary: `${name} is limiting requests right now. Try again in a minute.`, detail: http };
  if (r.status !== null && r.status >= 500 && r.status <= 599) return { summary: `${name} could not answer right now.`, detail: http };
  const error = plain(r.error ?? 'no answer from the provider');
  // no answer at all: a timeout or a network error (card-requests.mts words both)
  if (r.status == null && /^(request timed out|network error)/.test(error)) return { summary: `PixelRiver could not reach ${plain(host ?? name)}.`, detail: capital(error) };
  return { summary: `PixelRiver could not check this key: ${error}.`, detail: http };
}

// ------------------------------------------------------------------------------------- key page

/**
 * The card the page is about as the loader sees it now, what it replaces (a shipped card of the same id) and its
 * out-of-date record when one applies; null when the card is gone.
 */
function currentView(ctx: PageKindCtx<KeyPageState>) {
  try {
    // a key page's deps are the keys command's own KeysDeps (runPage at keys.mts:770) or none (page-server.mts:73)
    const { card, cards } = loadKeyCard({ home: ctx.home, cwd: ctx.cwd, providerId: ctx.state.providerId, pluginRoot: (ctx.deps as KeysDeps | undefined)?.pluginRoot });
    return { card, cards, replaces: replacementContext({ home: ctx.home, card, seeds: cards.seeds }), stale: staleMarkFor(readStale(ctx.home), card) };
  } catch {
    return null;
  }
}

function formValues(form: URLSearchParams, card: LoadedCard) {
  const values: Record<string, string> = {};
  for (const f of cardFields(card)) values[f.name] = cleanValue(form.get(`f.${f.name}`), fieldLabel(f));
  return values;
}

/**
 * The absolute command that opens this key page again, for the page itself (so never a bare pixelriver): one
 * `{ label, text }` per shell, and the relay's warning as a sentence or null.
 */
export const pageKeysAddParts = (ctx: { name: string; home: string; env?: Record<string, string | undefined>; cwd?: string; state: { providerId: string } }): { commands: Array<{ label: string; text: string }>; warning: string | null } =>
  relayParts(['keys', 'add', ctx.name, '--provider', ctx.state.providerId, ...(ctx.cwd ? ['--cwd', ctx.cwd] : [])], { home: ctx.home, env: ctx.env, projectRoot: ctx.cwd });

const goneCard = (ctx: PageKindCtx<KeyPageState>) =>
  stoppedPage(pageKeysAddParts(ctx), { title: 'This service is no longer available', lead: `The service "${ctx.state.providerId}" is gone or no longer valid. Nothing was sent or saved.`, tone: 'error', intro: 'To try again, run this:' });

/** A securityHash (SHA-256, hex): the card a page was opened for, pinned in the page server's argv. */
const CARD_PIN_RE = /^[0-9a-f]{64}$/;

/**
 * The error a page with a pinned card gives once the card on disk no longer has that security hash: nothing is checked,
 * sent, stored or approved, and the page ends `failed` with this message (code `card-changed`).
 */
const cardChanged = (id: unknown) =>
  `card-changed: the provider card "${id}" changed after this page was opened (its hosts, headers, check or detection differ), so nothing was sent, stored or approved`;

const changedCard = (ctx: PageKindCtx<KeyPageState>) => changedCardPage(pageKeysAddParts(ctx));

/**
 * The page option of a key page your agent opened (the Codex gateway): `--approved-only=1` in the page server's argv,
 * which an agent cannot write. Such a page serves only an approved card, and a paste there never approves anything.
 */
export const APPROVED_ONLY_FLAG = 'approved-only';
const approvedOnly = (flags: Readonly<Record<string, unknown>> | undefined) => flags?.[APPROVED_ONLY_FLAG] === '1' || flags?.[APPROVED_ONLY_FLAG] === true;
/** The error of an approved-only page whose card is not (or no longer) approved: nothing is sent, stored or approved. */
const notApproved = (id: unknown) => `the provider card "${id}" is not approved, and a key page your agent opened never approves a card, so nothing was sent, stored or approved`;
const NOT_APPROVED_FIX = 'the user approves the card first (services_status gives the command to relay), then call keys_add again';
const unapprovedCard = (ctx: PageKindCtx<KeyPageState>) =>
  stoppedPage(pageKeysAddParts(ctx), {
    title: 'This service is not approved',
    lead: 'A key page your agent opened never approves a card. Nothing was sent, stored or approved.',
    intro: 'To approve it and add the key at once, run this:',
  });

export { DECLINED_MESSAGE };

/**
 * The `key` page kind: shows the card, takes the key, checks it, stores it.
 *
 * The page is pinned to the card it was opened for: the command that starts it passes `--card=<securityHash>` in the
 * page server's argv (which an agent cannot write), and the page refuses to start, render the form or act on a submit
 * unless the card as it loads now has that hash (`card-changed`). The card file may be in the project, which a
 * sandboxed agent can rewrite while the page is open; without the pin, a forged submit could send bytes to the new
 * card's check host and approve it.
 *
 * A page the Codex gateway opened (Windows) also has `--approved-only=1`: it starts, shows its form and stores a key only
 * while the card is approved, and a paste there never approves anything (an unreviewed card's key page is opened by
 * the user's own `pixelriver keys add`, never by the agent).
 *
 * A card that is not approved yet and is out of date (the record of `pixelriver services check`) is approved, and its
 * key checked and stored, only with its tick box (`acceptStale=1`).
 *
 * `Not now` (a post with `decline=1`) checks, stores and approves nothing: the page ends `done` with the result
 * `{ declined: true }`, so the command that waits hears the answer.
 */
export const keyPageKind = Object.freeze({
  // a consent gate: the owner's send stores a key and may approve a card
  consent: true,
  // A page your agent opened (the gateway's keys_add, or a keys add it ran) has no command of the user's to run again.
  reopenedMessage: (ctx: PagePrepareCtx<KeyPageState>) => (approvedOnly(ctx.flags) || startedByAgent(ctx.env) ? AGENT_REOPENED_MESSAGE : REOPENED_MESSAGE),
  // The page server keeps this object for the page's life; a decline rewrites it, since no key was saved then.
  doneMessage: (ctx: PagePrepareCtx<KeyPageState>) => {
    const message = { title: 'Key saved', text: KEY_SAVED_MESSAGE };
    if (isRecord(ctx?.state)) ctx.state.doneMessage = message;
    return message;
  },
  prepare(ctx: PagePrepareCtx<KeyPageState>) {
    const name = requireName(ctx.name, 'keys add <name>');
    const providerId = providerFlag(ctx.flags ?? {}, name);
    const pin = ctx.flags?.card;
    if (typeof pin !== 'string' || !CARD_PIN_RE.test(pin)) {
      throw new CliError('this key page was started without the card it is for (--card=<securityHash>)', 1, {
        error: { code: 'card-pin-missing', fix: CHECK_ACCOUNT },
      });
    }
    // a key page's deps are the keys command's own KeysDeps (runPage at keys.mts:770) or none (page-server.mts:73)
    const { card, cards } = loadKeyCard({ home: ctx.home, cwd: ctx.cwd, providerId, pluginRoot: (ctx.deps as KeysDeps | undefined)?.pluginRoot });
    if (securityHash(card) !== pin) throw new CliError(cardChanged(card.id), 1, { error: { code: 'card-changed', fix: CHECK_ACCOUNT } });
    ctx.state.approvedOnly = approvedOnly(ctx.flags);
    if (ctx.state.approvedOnly && card.review !== 'approved') throw new CliError(notApproved(card.id), 1, { error: { code: 'unreviewed-card', fix: NOT_APPROVED_FIX } });
    assertNotOtherCard(cards, name, card.id);
    assertSameProvider(ctx.home, name, card.id);
    ctx.state.providerId = card.id;
    ctx.state.pin = pin;
    ctx.state.plan = pickPlan(card, typeof ctx.flags?.plan === 'string' ? ctx.flags.plan : undefined); // --plan pre-selects
    ctx.state.os = (ctx.deps as KeysDeps | undefined)?.os ?? osBackend({ env: ctx.env, home: ctx.home, cwd: ctx.cwd });
    ctx.state.fetch = (ctx.deps as KeysDeps | undefined)?.fetch ?? globalThis.fetch;
  },
  render(ctx: PageKindCtx<KeyPageState>) {
    const current = currentView(ctx);
    if (!current) return goneCard(ctx);
    if (securityHash(current.card) !== ctx.state.pin) return changedCard(ctx);
    if (ctx.state.approvedOnly && current.card.review !== 'approved') return unapprovedCard(ctx);
    return renderKeyPage({ provider: current.card, credentialName: ctx.name, token: ctx.token, plan: ctx.state.plan ?? null, replaces: current.replaces, stale: current.stale, expiresAt: ctx.expiresAt, fromStudio: ctx.flags['from-studio'] === '1' });
  },
  async onSubmit(form: URLSearchParams, ctx: PageKindCtx<KeyPageState>) {
    const current = currentView(ctx);
    // `Not now`: an answer, whatever became of the card; nothing else is read from the form
    if (form.get('decline') === '1') {
      if (isRecord(ctx.state.doneMessage)) Object.assign(ctx.state.doneMessage, DECLINED_MESSAGE);
      return { html: renderDeclinedPage({ provider: current?.card ?? { id: ctx.state.providerId }, fromStudio: ctx.flags['from-studio'] === '1' }), done: true, result: { declined: true } };
    }
    if (!current) return { html: goneCard(ctx), done: false };
    // The pin, before anything is read from the form: a card swapped after the page opened ends the page.
    if (securityHash(current.card) !== ctx.state.pin) return { html: changedCard(ctx), fail: cardChanged(current.card.id) };
    if (ctx.state.approvedOnly && current.card.review !== 'approved') return { html: unapprovedCard(ctx), fail: notApproved(current.card.id) };
    const { card, replaces, stale } = current;
    const view = (extra: Partial<Parameters<typeof renderKeyPage>[0]>) => renderKeyPage({ provider: card, credentialName: ctx.name, token: ctx.token, plan: ctx.state.plan ?? null, replaces, stale, expiresAt: ctx.expiresAt, fromStudio: ctx.flags['from-studio'] === '1', ...extra });
    if (form.get('card') !== securityHash(card)) {
      return { html: view({ error: 'The provider card changed while this page was open. Check the hosts on this page again, then paste the key again. Nothing was sent.' }), done: false };
    }
    // saving a key here approves the card: one that is out of date needs its tick, before anything is checked or sent
    if (card.review !== 'approved' && typeof stale?.reason === 'string' && stale.reason && form.get('acceptStale') !== '1') {
      const plan = form.get('plan');
      return { html: view({ error: STALE_TICK_ERROR, plan }), done: false };
    }
    let plan = null;
    let values;
    try {
      // Another provider may have claimed the account name without changing this page's pinned card.
      assertNotOtherCard(current.cards, ctx.name, card.id);
      assertSameProvider(ctx.home, ctx.name, card.id);
      plan = pickPlan(card, form.get('plan'));
      values = formValues(form, card);
    } catch (err) {
      if (err instanceof CliError && err.details?.error?.code === 'provider-mismatch') {
        const lead = `Choose a different account in Agent Chat for ${card.id}. Nothing was sent or saved.`;
        const html = stoppedPage({ commands: [], warning: null }, { title: 'This account name is already in use', lead, tone: 'error' });
        return { html, fail: `provider-mismatch: ${lead}` };
      }
      return { html: view({ error: errorText(err), plan }), done: false };
    }
    let r;
    try {
      r = await checkAndStore({
        home: ctx.home,
        card,
        name: ctx.name,
        values,
        plan,
        allowUnverified: form.get('storeUnverified') === '1',
        approve: !ctx.state.approvedOnly, // a page your agent opened never approves
        pin: ctx.state.pin,
        os: ctx.state.os,
        fetch: ctx.state.fetch,
      });
    } catch (err) {
      return { html: view({ error: scrub(`${errorText(err)}. Nothing was saved.`, values), plan }), done: false };
    }
    if (!r.stored) {
      const why = checkSummary(card, r);
      return { html: view({ error: { summary: scrub(why.summary, values), detail: why.detail ? scrub(why.detail, values) : null }, unverified: r.state !== 'invalid', plan }), done: false };
    }
    // The fingerprint is shown to the user on the page only: the result is written to the page ticket, a file an
    // agent can read.
    const result = { state: r.state, plan: r.plan, extract: r.extract };
    return { html: renderConnectedPage({ provider: card, credentialName: ctx.name, result: { ...result, fingerprint: r.fingerprint } }), done: true, result };
  },
});

registerPageKind('key', keyPageKind);

// ------------------------------------------------------------------------------------- CLI text

function extractText(extract: unknown) {
  return Object.entries(isRecord(extract) ? extract : {})
    .map(([k, v]) => `${plain(v)} ${plain(k)}`)
    .join(' · ');
}

function licenseText(card: LoadedCard | null | undefined, plan: string | null) {
  const summaries = [...new Set((card ? licenseRows(card, plan) : []).map((r) => plain(r.summary)).filter(Boolean))];
  return summaries.length > 3 ? `${summaries.slice(0, 3).join('; ')}; …` : summaries.join('; ');
}

/** `meshy: stored · valid · 100 credits · plan free (CC BY 4.0: credit required)` */
function storedLine(name: string, card: LoadedCard | null | undefined, r: KeyResult) {
  const parts = [`${name}: stored`, r.state];
  const ex = extractText(r.extract);
  if (ex) parts.push(ex);
  const lic = licenseText(card, r.plan ?? null);
  if (r.plan) parts.push(`plan ${plain(r.plan)}${lic ? ` (${lic})` : ''}`);
  else if (lic) parts.push(`license: ${lic}`);
  return parts.join(' · ');
}

const providerName = (card: { name?: unknown; id?: unknown } | null | undefined) => plain(typeof card?.name === 'string' && card.name ? card.name : card?.id);

/**
 * `Opened <url>: paste your <provider> key there.` (or how to open it when no browser opened), plus
 * `Then: pixelriver keys wait <name>` unless `wait`.
 * @param browser openBrowser's answer
 */
export function openedLine(url: string, card: Record<string, any>, name: string, browser: { ok?: boolean; skipped?: boolean; error?: string }, { wait = false }: { wait?: boolean } = {}) {
  const what = `paste your ${providerName(card)} key there.`;
  const head = browser.ok ? `Opened ${url}: ${what}` : browser.skipped ? `Open ${url} in your browser: ${what}` : `Could not open a browser (${browser.error}). Open ${url} yourself: ${what}`;
  return wait ? head : `${head} Then: pixelriver keys wait ${name}`;
}

function formatDuration(ms: number) {
  if (ms % 3_600_000 === 0) return `${ms / 3_600_000}h`;
  if (ms % 60_000 === 0) return `${ms / 60_000}m`;
  if (ms % 1000 === 0) return `${ms / 1000}s`;
  return `${ms}ms`;
}

// ---------------------------------------------------------------------------------------- input

async function readStdin(stream: typeof process.stdin) {
  if (stream.isTTY) {
    throw new CliError('--stdin needs the key piped in (for example from a secret manager); in a terminal, use the page instead: pixelriver keys add <name>', 2);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buf.length;
    if (size > MAX_INPUT_BYTES) throw new CliError('stdin is too large for a key (over 64 KB); nothing was stored', 1);
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Read the clipboard without putting anything secret in argv (the output is the secret): Windows PowerShell
 * 5.1 by absolute path running `Get-Clipboard`, macOS `/usr/bin/pbpaste`, Linux `wl-paste` or `xclip` found on
 * PATH outside the project holding `cwd` (a project's node_modules/.bin on PATH never gets to answer). Errors never
 * include what the tool printed.
 * @param [opts] `which`: tests
 */
export async function readClipboard({ platform = process.platform, env = process.env, run = defaultRun, which, cwd = process.cwd() }: { platform?: string; env?: Record<string, string | undefined>; run?: typeof defaultRun; which?: (name: string, opts: object) => string | null; cwd?: string } = {}): Promise<string> {
  // An unattended run (CI, automation) has no user to have put a key on the clipboard: whatever is there is not
  // meant for this run, so it is never read.
  const unattended = env.PIXELRIVER_UNATTENDED === '1' ? 'PIXELRIVER_UNATTENDED=1' : env.CI === 'true' ? 'CI=true' : null;
  if (unattended) {
    throw new CliError(`an unattended run (${unattended}) never reads the clipboard`, 1, {
      error: { code: 'unattended', fix: 'record a key source instead (pixelriver keys source <name> --provider <id> --env VAR), or pipe the key with --stdin' },
    });
  }
  let cmd;
  let args: string[];
  if (platform === 'win32') {
    cmd = windowsPowerShellPath(env);
    args = ['-NoProfile', '-NonInteractive', '-Command', CLIPBOARD_PS];
  } else if (platform === 'darwin') {
    cmd = '/usr/bin/pbpaste';
    args = [];
  } else {
    const find = which ? (name: string) => which(name, { env, platform }) : pathLookup({ env, platform, exclude: untrustedRoots(cwd) });
    const wl = find('wl-paste');
    const xclip = find('xclip');
    if (wl && (env.WAYLAND_DISPLAY || !xclip)) {
      cmd = wl;
      args = ['--no-newline'];
    } else if (xclip) {
      cmd = xclip;
      args = ['-o', '-selection', 'clipboard'];
    } else {
      throw new CliError('no clipboard tool found on PATH outside the project: install wl-clipboard (wl-paste) or xclip, or pipe the key with --stdin', 1, {
        error: { code: 'clipboard-unavailable', fix: 'use the page (pixelriver keys add <name>) or --stdin' },
      });
    }
  }
  let result;
  try {
    result = await run({ cmd, args, timeoutMs: CLIPBOARD_TIMEOUT_MS, env });
  } catch (err) {
    throw new CliError(`could not read the clipboard (${errorCode(err) || 'error'})`, 1, { error: { code: 'clipboard-failed', fix: 'use the page or --stdin' } });
  }
  if (result.code !== 0) throw new CliError(`could not read the clipboard (exit ${result.code})`, 1, { error: { code: 'clipboard-failed', fix: 'use the page or --stdin' } });
  return String(result.stdout ?? '').replace(/^\uFEFF/, '');
}

/**
 * The field values in piped or clipboard text: one line for a one-field provider, or a JSON object
 * `{ field: value }` (required for several fields). Messages never quote the input.
 */
function parseInput(raw: unknown, card: LoadedCard, source: string) {
  const fields = cardFields(card);
  const names = fields.map((f) => f.name);
  const text = String(raw).replace(/^\uFEFF/, '').trim();
  if (!text) throw new CliError(`${source} is empty; nothing was stored`, 1);
  if (text.startsWith('{')) {
    let obj;
    try {
      obj = JSON.parse(text);
    } catch {
      obj = undefined; // never echo the parser message: it quotes the input
    }
    if (isRecord(obj)) {
      const extra = Object.keys(obj).filter((k) => !names.includes(k)).length;
      if (extra) throw new CliError(`${source} has ${count(extra, 'field')} this provider does not take; expected: ${names.join(', ')}`, 1);
      return Object.fromEntries(fields.map((f) => [f.name, cleanValue(obj[f.name], fieldLabel(f))]));
    }
    if (fields.length > 1) throw new CliError(`${source} is not a JSON object of ${names.join(', ')}`, 1);
  }
  if (fields.length > 1) throw new CliError(`this provider needs ${fields.length} values: give JSON {${names.map((n) => `"${n}": "…"`).join(', ')}} on ${source}`, 1);
  if (/[\r\n]/.test(text)) throw new CliError(`${source} must hold exactly one line (the key)`, 1);
  return { [fields[0].name]: cleanValue(text, fieldLabel(fields[0])) };
}

// ------------------------------------------------------------------------------------------- add

/**
 * The checks `pixelriver keys add <name> [--provider <id>] [--plan <id>]` makes before it opens the page or reads
 * input: the card must exist (seed, user or the project layer of `cwd`) and take an API key, the name must not
 * belong to another provider, the plan must be one of the card's, and the OS key store must work. `os` is a backend
 * or a function that makes one (called last, so a broken key store config is reported after the card problems).
 * `cards` (the Codex gateway) is the card set to use instead of loading the layers of `cwd`.
 */
export async function prepareKeyAdd({ home, cwd, name, providerId, plan: rawPlan, os: osOrMake, pluginRoot, cards: given }: { home: string; cwd?: string; name: string; providerId: string; plan?: string; os: any; pluginRoot?: string; cards?: { providers: Map<string, any> } }): Promise<{ card: LoadedCard; plan: string | null; os: any; pageFlags: Record<string, string> }> {
  const { card, cards } = loadKeyCard({ home, cwd, providerId, pluginRoot, cards: given });
  assertNotOtherCard(cards, name, card.id);
  assertSameProvider(home, name, card.id);
  const plan = pickPlan(card, rawPlan); // the page pre-selects it; scripts record it
  const os = typeof osOrMake === 'function' ? osOrMake() : osOrMake;
  await assertOsUsable(os);
  // the page is pinned to this card (argv, which an agent cannot write)
  const pageFlags = { provider: card.id, card: securityHash(card), ...(plan ? { plan } : {}) };
  return { card, plan, os, pageFlags };
}

/** The key page's options as `--name=value` tokens: one per flag, so a card plan id that starts with `--` can never be read as a flag. */
export const keyPageArgs = (pageFlags: Record<string, string>) => Object.entries(pageFlags).map(([k, v]) => `--${k}=${v}`);

/**
 * The `game` field of a key or approval page's ticket payload: the hash in this game's page names (play.mts
 * `projectPageName`), so what waits on the owner can be listed by game. Not a secret. Empty outside a project.
 */
export function ticketGame(cwd: string = process.cwd()): { game?: string } {
  const root = findProjectRoot(cwd);
  if (!existsSync(path.join(root, PROJECT_FILE))) return {};
  return { game: projectPageName('game', root).slice('game-'.length) };
}

/** A credential name for `keys add` (the gateway's `keys_add` checks it too): lowercase letters, digits and dashes. */
export const checkKeyName = (value: unknown) => requireName(value, 'keys add <name> [--provider <id>]');

async function runAdd(ctx: SubCtx) {
  const { argv, flags, env, home, cwd } = ctx;
  if (argv.length > 1) refuseValue();
  const name = checkKeyName(argv[0]);
  const providerId = providerFlag(flags, name);
  const viaStdin = flags.stdin === true;
  const viaClipboard = flags['from-clipboard'] === true;
  if (viaStdin && viaClipboard) usage('pick one of --stdin and --from-clipboard');
  const timeoutMs = flags.timeout === undefined ? DEFAULT_PAGE_TIMEOUT_MS : parseDuration(stringFlag(flags, 'timeout'));
  const { card, plan, os, pageFlags } = await prepareKeyAdd({ home, cwd, name, providerId, plan: stringFlag(flags, 'plan'), os: () => ctx.deps?.os ?? osBackend({ env, home, cwd }) });

  if (viaStdin || viaClipboard) return addFromInput({ ...ctx, name, card, os, plan, source: viaStdin ? 'stdin' : 'the clipboard' });

  const browserFor = async (url: string): Promise<Parameters<typeof openedLine>[3]> => (flags.browser === false ? { ok: false, skipped: true } : openBrowser(url, { env, cwd }));
  if (flags.wait === true) {
    const ticket = createTicket({ home, kind: 'key', name, payload: { provider: card.id, card: pageFlags.card, ...ticketGame(cwd) } });
    const page = await runPage({ home, kind: 'key', name, ticketId: ticket.id, token: ticket.token, flags: pageFlags, cwd, env, deps: ctx.deps, timeoutMs });
    const browser = await browserFor(page.url);
    ctx.stderr.write(`${openedLine(page.url, card, name, browser, { wait: true })} Waiting up to ${formatDuration(timeoutMs)}…\n`);
    const outcome = await page.done;
    // the page's final ticket says whether something else loaded it (first-load binding): `reopened`
    const final = readTicket(home, 'key', name);
    return waitResult({ name, card, state: outcome.state, result: outcome.result, error: outcome.error, ticket: final?.id === ticket.id ? final : null });
  }

  const { url } = await startDetachedPage({ home, kind: 'key', name, args: keyPageArgs(pageFlags), payload: { provider: card.id, card: pageFlags.card, ...ticketGame(cwd) }, cwd, env, timeoutMs });
  const browser = await browserFor(url);
  return {
    data: { url, pending: true, name, provider: card.id, browser: browser.ok ? 'opened' : browser.skipped ? 'skipped' : 'failed' },
    text: openedLine(url, card, name, browser),
  };
}

async function addFromInput({ flags, home, env, cwd, name, card, os, plan, source, deps }: SubCtx & { name: string; card: LoadedCard; os: OsStore; plan: string | null; source: string }) {
  // --stdin and --from-clipboard never approve a card: only a page that showed the user what the card may do
  // does. This closes the easy path; it is not a defense against a local process that forges a page POST.
  if (card.review !== 'approved') {
    throw new CliError(`provider card "${card.id}" is not reviewed yet: --stdin and --from-clipboard do not send keys to an unreviewed card's hosts`, 1, {
      error: {
        code: 'unreviewed-card',
        fix: `run \`${keyAddCommand(name, card.id)}\` without --stdin/--from-clipboard: the page shows what the card may do, and pasting there approves it`,
      },
    });
  }
  const raw = source === 'stdin' ? await readStdin(deps?.stdin ?? process.stdin) : await readClipboard({ env, cwd });
  const values = parseInput(raw, card, source);
  const r = await checkAndStore({ home, card, name, values, plan, allowUnverified: flags['allow-unverified'] === true, os, fetch: deps?.fetch });
  if (!r.stored) {
    const fix = r.state === 'invalid' ? 'check that the whole key was given' : 'retry later, or pass --allow-unverified to store it anyway';
    throw new CliError(scrub(refusalText(card, r), values), 1, { error: { code: `key-${r.state}`, fix }, check: { state: r.state, status: r.status } });
  }
  return {
    data: { name, provider: card.id, stored: true, credential: { state: r.state, plan: r.plan, fingerprint: r.fingerprint, extract: r.extract } },
    text: storedLine(name, card, r),
  };
}

// ------------------------------------------------------------------------------------------ wait

/** What a wait says after `Not now` (after the name and `declined.`). */
export const DECLINED_TEXT = 'The owner chose "Not now" on the page: no key was stored and nothing was approved. Go on without it; open the page again only if they ask.';

function waitResult({ name, card, state, result, error, url, ticket }: { name: string; card?: LoadedCard | null; state: string; result?: KeyResult | null; error?: unknown; url?: string | null; ticket?: Record<string, unknown> | null }) {
  const credential = result ?? null;
  const data: { name: string; state: string; credential: KeyResult | null; opened?: boolean; reopened?: number; declined?: boolean; error?: string; url?: string } = { name, state, credential };
  // first-load binding: whether the user's browser opened the page, and whether something else tried to
  if (isRecord(ticket)) {
    data.opened = typeof ticket.openedAt === 'string';
    if (reopenedCount(ticket)) data.reopened = reopenedCount(ticket);
  }
  const note = data.reopened ? ` Note: ${reopenedNote(data.reopened, 'key page', { done: state === 'done' })}.` : '';
  // `Not now` on the page: the page is done, and its answer is that nothing was stored
  if (state === 'done' && isRecord(result) && result.declined === true) {
    return { data: { ...data, declined: true, credential: null }, text: `${name}: declined. ${DECLINED_TEXT}${note}`, exitCode: 0 };
  }
  if (state === 'done') return { data, text: `${storedLine(name, card, credential ?? {})}${note}`, exitCode: 0 };
  // Only keys add --wait still has the card that passed preflight for this page.
  const again = state === 'timeout' && card ? `Open it again with ${keyAddCommand(name, card.id)} (${CODEX_KEYS_ADD})` : CHECK_ACCOUNT;
  const texts: Record<string, string> = {
    timeout: `${name}: the key page timed out; nothing was stored. ${again}.`,
    superseded: `${name}: this key page was replaced by a newer one. Run pixelriver keys wait ${name} to wait for that one.`,
    failed: `${name}: the key page failed: ${plain(error ?? 'unknown error')}`,
    pending: `${name}: still waiting for the key to be pasted${url ? ` at ${url}` : ' on the page in the browser'}. Run pixelriver keys wait ${name} again.`,
  };
  if (error) data.error = plain(error);
  if (url) data.url = url;
  return { data, text: `${texts[state] ?? `${name}: ${state}`}${note}`, exitCode: 1 };
}

function cardForTicket(home: string, cwd: string | undefined, ticket: { payload?: unknown } | null | undefined, name: string) {
  const id = isRecord(ticket?.payload) && typeof ticket.payload.provider === 'string' ? ticket.payload.provider : name;
  try {
    return loadAllCards({ home, cwd }).providers.get(id) ?? null;
  } catch {
    return null;
  }
}

/**
 * `keys wait <name>`: block until the key page's ticket reaches a final state. Reads retry a transient failure
 * (`readTicketResult`): an EBUSY while a scanner holds the ticket is "not known yet", never "replaced" (which would
 * send the agent to run keys add again and supersede the page the user has open). `deps.readTicketResult` (tests).
 */
async function runWait({ argv, flags, home, cwd, deps }: SubCtx) {
  if (argv.length > 1) refuseValue();
  const name = requireName(argv[0], 'keys wait <name>');
  const timeoutMs = flags.timeout === undefined ? DEFAULT_WAIT_MS : parseDuration(stringFlag(flags, 'timeout'));
  return waitForKeyPage({ home, cwd, name, timeoutMs, readResult: deps?.readTicketResult });
}

/**
 * Wait up to `timeoutMs` for the key page of credential `name` to end: `{ data: { name, state, credential, opened?,
 * reopened?, error?, url? }, text, exitCode }` with state `done` (exit 0), `timeout`, `superseded`, `failed` or, when
 * the wait ran out first, `pending`. `includeUrl: false` (the Codex gateway) never reports the page address, even
 * from a test run's ticket. `signal` ends the wait early (as `pending`).
 */
export async function waitForKeyPage({ home, cwd, name, timeoutMs = DEFAULT_WAIT_MS, readResult = readTicketResult, includeUrl = true, signal }: { home: string; cwd?: string; name: string; timeoutMs?: number; readResult?: typeof readTicketResult; includeUrl?: boolean; signal?: AbortSignal }) {
  requireName(name, 'keys wait <name>');
  const firstRead = readResult(home, 'key', name);
  if (firstRead.error) {
    throw new CliError(`the key page for "${name}" could not be read (${plain(firstRead.error)})`, 1, { error: { code: 'keys-page-unreadable', fix: `run pixelriver keys wait ${name} again in a moment` } });
  }
  const first = firstRead.ticket;
  if (!first) throw new CliError(`no key page for "${name}"`, 1, { error: { code: 'keys-no-page', fix: CHECK_ACCOUNT } });
  // Aliases are account-wide. A wait resumed in another project cannot inherit
  // the first project's answer or invite the owner to open its pending page.
  const game = cwd && ticketGame(cwd).game;
  const from = isRecord(first.payload) && first.payload.game;
  if (game && typeof from === 'string' && from !== game && !from.endsWith('-' + game)) {
    throw new CliError(`the key page for "${name}" belongs to another project`, 1, { error: { code: 'keys-page-project', fix: 'return to the original project and check the account with pixelriver services status' } });
  }
  const id = first.id as string; // the ticket's id: createTicket writes it (pages.mts); readTicketResult does not check it
  const deadline = Date.now() + timeoutMs;
  let last = first;
  for (;;) {
    const r = readResult(home, 'key', name);
    const t = r.ticket ?? null;
    let state: string | null = null;
    if (r.missing || (t && t.id !== id)) state = 'superseded';
    else if (t && t.state !== 'pending') state = t.state as string; // the page server writes the ticket's state (pages.mts); not checked to be a string
    else if (t && typeof t.expiresAt === 'string' && Date.parse(t.expiresAt) + STALE_GRACE_MS < Date.now()) state = 'timeout';
    // r.error: still unreadable after the short retries; the state is unknown, so keep waiting
    if (t && t.id === id) last = t;
    // a ticket's result and url: the page server writes them (pages.mts); not checked here (waitResult checks result's declined)
    if (state) return waitResult({ name, card: state === 'done' ? cardForTicket(home, cwd, last, name) : null, state, result: t?.id === id ? t.result as KeyResult | null | undefined : undefined, error: t?.id === id ? t.error : undefined, ticket: last });
    const left = deadline - Date.now();
    if (left <= 0 || signal?.aborted) return waitResult({ name, state: 'pending', url: includeUrl ? (last.url as string | undefined) ?? null : null, ticket: last });
    await sleep(Math.min(WAIT_POLL_MS, left));
  }
}

// ---------------------------------------------------------------------------------------- source

function pickField(card: LoadedCard, flags: Flags) {
  const fields = cardFields(card);
  const wanted = stringFlag(flags, 'field');
  if (wanted !== undefined) {
    if (!fields.some((f) => f.name === wanted)) usage(`provider "${card.id}" has no field "${plain(wanted)}" (fields: ${fields.map((f) => f.name).join(', ')})`);
    return wanted;
  }
  if (fields.length === 1) return fields[0].name;
  return usage(`provider "${card.id}" has several fields (${fields.map((f) => f.name).join(', ')}); pass --field <name> and run keys source once per field`);
}

function sourceBackends(env: Env, home: string, cwd: string) {
  return { os: osBackend({ env, home, cwd }), env: envBackend({ env }), command: commandBackend({ env, cwd }) };
}

async function runSource({ argv, flags, env, home, cwd, deps }: SubCtx) {
  const hasCommand = flags.command !== undefined && flags.command !== false;
  if (!hasCommand && argv.length > 1) refuseValue();
  const name = requireName(argv[0], 'keys source <name> --provider <id> (--env VAR | --command <argv…>) [--plan <id>]');
  const hasEnv = flags.env !== undefined && flags.env !== false;
  if (hasEnv === hasCommand) usage('keys source needs exactly one of --env VAR and --command <argv…>');
  const providerId = providerFlag(flags, undefined, { required: true });
  let rec: FieldMeta & ({ backend: 'env'; envVar: string } | { backend: 'command'; command: string[] });
  if (hasEnv) {
    // hasEnv: --env is given and not false, so stringFlag returns its value or refuses
    const envVar = stringFlag(flags, 'env')!;
    if (!ENV_RE.test(envVar)) usage('--env takes an environment variable name (for example MESHY_API_KEY)');
    rec = { backend: 'env', envVar };
  } else {
    const command = argv.slice(1); // --command is valueless: the argv is every positional after the name
    if (command.length === 0 || command.some((a) => typeof a !== 'string' || a === '')) usage('--command needs the argv of a command that prints the key, for example: --command op read op://Private/Meshy/credential');
    rec = { backend: 'command', command };
  }
  const { card, cards } = loadKeyCard({ home, cwd, providerId });
  const field = pickField(card, flags);
  assertNotOtherCard(cards, name, card.id);
  assertSameProvider(home, name, card.id);
  // the account's plan decides the license terms, as keys add --plan records it; --plan unsure (not known) clears one
  // recorded before, as keys add does; left out, it stays
  const planFlag = stringFlag(flags, 'plan');
  const plan = pickPlan(card, planFlag);

  // A secret manager command prints the key; an argv that already holds it would put the key in
  // keys.json. Run the command before the first write (its result is cached for this process).
  let known: string[] = [];
  if (rec.backend === 'command') {
    let value = null;
    try {
      value = await (deps?.backends?.command ?? commandBackend({ env, cwd })).get(rec.command);
    } catch {
      value = null; // cannot run now: recorded below and reported as unverified
    }
    if (argvHolds(rec.command, value)) refuseValue('the --command argv contains the key it prints; nothing was recorded');
    if (typeof value === 'string') known = [value];
  }

  const existing = readCredentials(home)[name];
  let orphaned: string[] = [];
  if (isRecord(existing?.fields?.[field]) && existing.fields[field].backend === 'os') {
    if (flags.force !== true) {
      throw new CliError(`credential "${name}" keeps its ${field} in the OS key store`, 1, {
        error: { code: 'keys-source-replaces-stored', fix: `pass --force to replace it with this source (the stored value is deleted), or use another name` },
      });
    }
    ({ orphaned } = await deleteStoredFields(deps?.os ?? osBackend({ env, home, cwd }), name, [field], { force: true }));
  }
  const stored = setCredentialMeta(home, name, { provider: card.id, fields: { [field]: rec }, state: 'unverified', checkedAt: null, extract: null, ...(planFlag !== undefined ? { plan } : {}) }, { knownValues: known });

  const data: { name: string; provider: string; field: string; backend: string; state: string; checked: boolean; plan: string | null; orphaned?: string[]; note?: string } = { name, provider: card.id, field, backend: rec.backend, state: 'unverified', checked: false, plan: typeof stored.plan === 'string' ? stored.plan : null, ...(orphaned.length ? { orphaned } : {}) };
  const orphanText = orphaned.length ? ` · ${orphanNote(orphaned)}` : '';
  const where = (rec.backend === 'env' ? `env ${rec.envVar}` : `command ${plain(path.basename(rec.command[0]))}`) + (data.plan ? `, plan ${plain(data.plan)}` : '');
  if (card.review !== 'approved') {
    data.note = 'the provider card is not reviewed, so the key was not checked or sent anywhere';
    return { data, text: `${name}: recorded (${where}) · unverified · not checked: provider card "${card.id}" is not reviewed. Approve it, then run pixelriver keys test ${name}.${orphanText}` };
  }
  const res = await resolveCredentialWithReason({ name, cards, home, env, backends: deps?.backends ?? sourceBackends(env, home, cwd), expectProvider: card.id });
  if (!res.resolved) {
    const why = plain(res.reason === 'value-missing' && rec.backend === 'env' ? `${rec.envVar} is not set here` : `${res.reason}${res.message ? `: ${res.message}` : ''}`);
    data.note = `could not read the value (${why})`;
    return { data, text: `${name}: recorded (${where}) · unverified · could not read the value (${why}).${orphanText}` };
  }
  const values = res.resolved.values;
  if (rec.backend === 'command' && argvHolds(rec.command, values[field])) {
    removeCredentialMeta(home, name);
    refuseValue('the --command argv contains the key it prints; the record was removed');
  }
  const check = await safeCheck(card, values, deps?.fetch);
  const checkedAt = isoDateTime();
  setCredentialMeta(
    home,
    name,
    {
      fields: { [field]: { ...rec, ...(typeof values[field] === 'string' ? { fingerprint: fingerprint(values[field]) } : {}) } },
      state: check.state,
      checkedAt,
      extract: check.state === 'valid' ? check.extract : null,
    },
    { knownValues: Object.values(values) },
  );
  Object.assign(data, { state: check.state, checked: true, status: check.status, checkedAt, ...(check.error ? { error: check.error } : {}) });
  const tail = check.state === 'invalid' ? ` (HTTP ${check.status})` : check.error ? ` (${plain(check.error)})` : '';
  return { data, text: `${name}: recorded (${where}) · ${check.state}${tail}${orphanText}`, exitCode: check.state === 'invalid' ? 1 : 0 };
}

// ------------------------------------------------------------------------------------- list / test / rm

function listRow(name: string, meta: CredentialMeta) {
  const fields = isRecord(meta.fields) ? Object.entries(meta.fields).filter(([, r]) => isRecord(r)) : [];
  const backends = [...new Set(fields.map(([, r]) => r.backend).filter((b) => typeof b === 'string'))];
  const fps = fields.filter(([, r]) => typeof r.fingerprint === 'string');
  return {
    name,
    provider: typeof meta.provider === 'string' ? meta.provider : name,
    backend: backends.join(',') || null,
    state: typeof meta.state === 'string' ? meta.state : 'unverified',
    plan: typeof meta.plan === 'string' ? meta.plan : null,
    fingerprint: fps.length === 0 ? null : fields.length === 1 ? fps[0][1].fingerprint : fps.map(([f, r]) => `${f}:${r.fingerprint}`).join(','),
    checkedAt: typeof meta.checkedAt === 'string' ? meta.checkedAt : null,
  };
}

function runList({ argv, home }: SubCtx) {
  if (argv.length > 0) refuseValue();
  const rows = Object.entries(readCredentials(home)).map(([name, meta]) => listRow(name, meta));
  if (rows.length === 0) return { data: { credentials: [] }, text: 'No credentials yet. Add one with: pixelriver keys add <provider>' };
  const cols: Array<keyof ReturnType<typeof listRow>> = ['name', 'provider', 'backend', 'state', 'plan', 'fingerprint', 'checkedAt'];
  const cells = [cols, ...rows.map((r) => cols.map((c) => plain(r[c] ?? '-')))];
  const widths = cols.map((_, i) => Math.max(...cells.map((row) => String(row[i]).length)));
  const text = cells.map((row) => row.map((v, i) => String(v).padEnd(widths[i])).join('  ').trimEnd()).join('\n');
  return { data: { credentials: rows }, text };
}

async function runTest({ argv, env, home, cwd, deps }: SubCtx) {
  if (argv.length > 1) refuseValue();
  const name = requireName(argv[0], 'keys test <name>');
  const all = readCredentials(home);
  const meta = hasOwn(all, name) ? all[name] : null;
  const providerId = meta && typeof meta.provider === 'string' && meta.provider ? meta.provider : name;
  const { card, cards } = loadKeyCard({ home, cwd, providerId });
  if (card.review !== 'approved') {
    throw new CliError(`provider card "${card.id}" is not reviewed, so PixelRiver will not send the key to its hosts`, 1, {
      error: { code: 'unreviewed-card', fix: `the user approves the card by pasting the key on the page; they run this ${RELAY_WHERE}: ${relayOr(() => keysAddRelay(name, card.id, { home, env, projectRoot: cwd }))}`, relay: true },
    });
  }
  const res = await resolveCredentialWithReason({ name, cards, home, env, backends: deps?.backends ?? sourceBackends(env, home, cwd), expectProvider: card.id });
  if (!res.resolved) {
    throw new CliError(plain(`credential "${name}" could not be read (${res.reason})${res.message ? `: ${res.message}` : ''}`), 1, {
      error: { code: res.reason ?? 'not-found', fix: res.fix ?? (name !== card.id && cards.providers.has(name) ? CHECK_ACCOUNT : keyAddCommand(name, card.id)) },
    });
  }
  const values = res.resolved.values;
  const leaked = meta && isRecord(meta.fields) && Object.entries(meta.fields).some(([f, r]) => isRecord(r) && r.backend === 'command' && argvHolds(r.command, values[f]));
  if (leaked) {
    removeCredentialMeta(home, name); // the key must not stay in keys.json
    refuseValue('the recorded command argv contains the key it prints; the record was removed');
  }
  const check = await safeCheck(card, values, deps?.fetch);
  const checkedAt = isoDateTime();
  if (meta) setCredentialMeta(home, name, { state: check.state, checkedAt, ...(check.state === 'valid' ? { extract: check.extract } : {}) }, { knownValues: Object.values(values) });
  // A valid key check that shows credit ends the broker's no-credits hold on this provider + credential.
  const holdCleared = check.state === 'valid' && showsCredit(check.extract) ? clearNoCredits(home, card.id, name) : false;
  const data = { name, provider: card.id, state: check.state, status: check.status, negativeStatus: check.negativeStatus, error: check.error, extract: check.extract, checkedAt, implicit: res.resolved.implicit, holdCleared };
  const detail = check.state === 'invalid' ? ` (HTTP ${check.status})` : check.error ? ` (${plain(check.error)})` : '';
  const ex = check.state === 'valid' ? extractText(check.extract) : '';
  return { data, text: `${name}: ${check.state}${detail}${ex ? ` · ${ex}` : ''}${holdCleared ? ' · no-credits hold ended' : ''}`, exitCode: check.state === 'valid' ? 0 : 1 };
}

/**
 * Delete stored fields of credential `name` from the OS key store. A store that fails (locked, unreachable) stops
 * the command unless `force`, and the error names the fields deleted before it (the caller keeps the metadata, so a
 * retry finishes the removal). With `force` the entry names it could not delete are returned as `orphaned`, so the
 * caller can drop the metadata and say what is left in the store.
 */
async function deleteStoredFields(os: OsStore, name: string, fields: string[], { force, retry = '' }: { force?: boolean; retry?: string }): Promise<{ deleted: string[]; orphaned: string[] }> {
  const deleted: string[] = [];
  const orphaned: string[] = [];
  for (const f of fields) {
    try {
      await os.delete(targetName(name, f));
      deleted.push(f);
    } catch (err) {
      if (!(err instanceof CliError)) throw err;
      const entry = targetName(name, f, os.namespace ?? null);
      if (!force) {
        const state = deleted.length ? `${deleted.join(', ')} ${deleted.length === 1 ? 'was' : 'were'} already deleted from the OS key store and the record is kept` : 'nothing was changed';
        const again = deleted.length ? `run \`pixelriver keys doctor\`, then ${retry} again to finish, or add --force` : `run \`pixelriver keys doctor\`, or ${retry} --force`;
        throw new CliError(`${err.message.replace(/\.$/, '')} (deleting ${entry}); ${state}`, 1, {
          error: { code: err.details?.error?.code ?? 'keystore-failed', fix: `${again} to go on anyway (the entry stays in the OS key store; delete it there yourself)` },
        });
      }
      orphaned.push(entry);
    }
  }
  return { deleted, orphaned };
}

const orphanNote = (orphaned: string[]) => `could not delete ${orphaned.join(', ')} from the OS key store; delete ${orphaned.length === 1 ? 'it' : 'them'} there yourself`;

async function runRm({ argv, flags, env, home, cwd, deps }: SubCtx) {
  if (argv.length > 1) refuseValue();
  const name = requireName(argv[0], 'keys rm <name>');
  const all = readCredentials(home);
  if (!hasOwn(all, name)) throw new CliError(`no credential named "${name}"`, 1, { error: { code: 'not-found', fix: 'pixelriver keys list' } });
  const meta = all[name];
  const osFields = Object.entries(isRecord(meta.fields) ? meta.fields : {})
    .filter(([, r]) => isRecord(r) && r.backend === 'os')
    .map(([f]) => f);
  let deleted: string[] = [];
  let orphaned: string[] = [];
  if (osFields.length) {
    const os = deps?.os ?? osBackend({ env, home, cwd });
    ({ deleted, orphaned } = await deleteStoredFields(os, name, osFields, { force: flags.force === true, retry: `run pixelriver keys rm ${name}` }));
  }
  removeCredentialMeta(home, name);
  const parts = [];
  if (deleted.length) parts.push(`deleted ${deleted.join(', ')} from the OS key store`);
  if (orphaned.length) parts.push(orphanNote(orphaned));
  if (!osFields.length) parts.push('metadata only; env and command sources are untouched');
  return { data: { name, removed: true, deleted, ...(orphaned.length ? { orphaned } : {}) }, text: `${name}: removed (${parts.join('; ')})` };
}

async function runDoctor({ argv, env, home, cwd }: SubCtx) {
  if (argv.length > 0) refuseValue();
  const d = await keystoreDoctor({ env, home, cwd });
  const lines = [
    `os: ${d.os.ok ? 'ok' : 'unavailable'}${d.os.reason ? ` (${d.os.reason})` : ''}`,
    'env: ok (read-only: pixelriver keys source <name> --provider <id> --env VAR)',
    'command: ok (read-only: pixelriver keys source <name> --provider <id> --command <argv…>)',
    ...d.advice,
  ];
  return { data: d, text: lines.join('\n') };
}

// ---------------------------------------------------------------------------------------- import

function closingQuote(body: string, quote: string) {
  for (let j = 0; j < body.length; j++) {
    if (quote === '"' && body[j] === '\\') {
      j += 1;
      continue;
    }
    if (body[j] === quote) return j;
  }
  return -1;
}

/**
 * A small dotenv parser for Node versions without `util.parseEnv`: `KEY=VALUE`, an optional `export`
 * prefix, `#` comments (whole lines, and after an unquoted value), single, double and backtick quotes
 * (double quotes expand `\n`; quoted values may span lines). Lines that are not assignments are skipped.
 */
export function parseDotenvFallback(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const lines = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    const key = m[1];
    const rest = m[2];
    const quote = rest[0];
    if (quote === '"' || quote === "'" || quote === '`') {
      const start = i;
      let body = rest.slice(1);
      let close = closingQuote(body, quote);
      while (close === -1 && i + 1 < lines.length) {
        i += 1;
        body += `\n${lines[i]}`;
        close = closingQuote(body, quote);
      }
      if (close !== -1) {
        let value = body.slice(0, close);
        if (quote === '"') value = value.replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\"/g, '"');
        out[key] = value;
        continue;
      }
      i = start; // unterminated: read it as an unquoted value
    }
    const hash = rest.indexOf('#');
    out[key] = (hash === -1 ? rest : rest.slice(0, hash)).trim();
  }
  return out;
}

/**
 * Parse a dotenv file: `util.parseEnv` when this Node has it, else `parseDotenvFallback`.
 */
export function parseDotenv(text: string, { native = util.parseEnv }: { native?: ((text: string) => Record<string, string | undefined>) | null } = {}) {
  const src = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (typeof native === 'function') {
    try {
      return { ...native(src) };
    } catch {
      // fall through to the fallback parser
    }
  }
  return parseDotenvFallback(src);
}

function parseMaps(flag: Flags[string] | undefined) {
  const maps = new Map<string, string>();
  if (flag === undefined) return maps;
  if (typeof flag !== 'string' || !flag) usage('--map takes VAR=credential[,VAR2=credential2…]');
  flag.split(',').forEach((entry, i) => {
    const m = MAP_ENTRY_RE.exec(entry.trim());
    if (!m) usage(`--map entry ${i + 1} must be VAR=credential (a credential name is lowercase letters, digits and dashes)`);
    maps.set(m[1], m[2]);
  });
  return maps;
}

const usesEnv = (card: LoadedCard, envVar: string) => card?.auth?.kind === 'api-key' && cardFields(card).some((f) => f.env === envVar);

/** Where one dotenv var goes; a `skip` reason is a sentence (never empty), so a truthy `skip` tells the two apart. */
type ImportTarget =
  | { skip: `${string} ${string}`; credential?: undefined; provider?: undefined; field?: undefined; review?: undefined }
  | { skip?: undefined; credential: string; provider: string; field: string; review: unknown };
/** One line of the import report. */
type ImportedRow = { var: string; credential: string; provider: string; field: string; fingerprint: string; note?: string };
type ImportRow = { var: string; status: 'skipped'; reason: string } | (ImportedRow & { status: 'stored' }) | (ImportedRow & { status: 'replaced' }) | (ImportedRow & { status: 'unchanged' });

/** Where one dotenv var goes: `{ credential, provider, field, review }`, `{ skip }`, or null (not a key PixelRiver knows). */
function importTarget(envVar: string, maps: Map<string, string>, providers: Map<string, LoadedCard>, creds: Record<string, CredentialMeta>): ImportTarget | null {
  let credential: string;
  let card: LoadedCard | null = null;
  if (maps.has(envVar)) {
    credential = maps.get(envVar)!;
    const owner = hasOwn(creds, credential) && typeof creds[credential].provider === 'string' ? creds[credential].provider : null;
    if (owner) card = providers.get(owner) ?? null;
    else if (providers.has(credential)) card = providers.get(credential)!;
    else {
      const matches = [...providers.values()].filter((c) => c.review === 'approved' && usesEnv(c, envVar));
      if (matches.length === 1) card = matches[0];
    }
    if (!card) return { skip: `no provider card for credential "${credential}"` };
  } else {
    const matches = [...providers.values()].filter((c) => c.review === 'approved' && usesEnv(c, envVar));
    if (matches.length === 0) return null;
    if (matches.length > 1) return { skip: `several provider cards use ${envVar} (${matches.map((c) => c.id).join(', ')}); pass --map ${envVar}=<credential>` };
    card = matches[0];
    credential = card.id;
  }
  if (card.auth?.kind !== 'api-key') return { skip: `provider "${card.id}" does not take an API key` };
  const fields = cardFields(card);
  const field = fields.find((f) => f.env === envVar)?.name ?? (fields.length === 1 ? fields[0].name : null);
  if (!field) return { skip: `provider "${card.id}" has several fields and none reads ${envVar}` };
  const owner = hasOwn(creds, credential) ? (typeof creds[credential].provider === 'string' ? creds[credential].provider : credential) : null;
  if (owner && owner !== card.id) return { skip: `credential "${credential}" belongs to provider "${owner}"` };
  return { credential, provider: card.id, field, review: card.review };
}

async function runImport({ argv, flags, env, home, cwd, deps }: SubCtx) {
  if (argv.length === 0) usage('missing the file: pixelriver keys import <file.env> [--map VAR=credential,…] [--force]');
  if (argv.length > 1) refuseValue();
  // before anything is stored: a key for an unreviewed card ends with a command for the user, which must be showable
  assertRelayablePaths({ home, projectRoot: cwd });
  const shown = argv[0];
  const file = path.resolve(cwd, shown);
  let st;
  try {
    st = statSync(file);
  } catch {
    throw new CliError(`cannot read ${shown}`, 1, { error: { code: 'import-unreadable', fix: 'check the path' } });
  }
  if (!st.isFile()) throw new CliError(`${shown} is not a file`, 1);
  if (st.size > MAX_ENV_FILE_BYTES) throw new CliError(`${shown} is too large for a dotenv file (over 1 MB)`, 1);
  const maps = parseMaps(flags.map);
  const force = flags.force === true;
  const entries = parseDotenv(readFileSync(file, 'utf8'));
  const { providers } = loadAllCards({ home, cwd });
  const os = deps?.os ?? osBackend({ env, home, cwd });
  await assertOsUsable(os);

  const creds = { ...readCredentials(home) };
  const rows: ImportRow[] = [];
  const ignored: string[] = [];
  for (const [envVar, rawValue] of Object.entries(entries)) {
    const target = importTarget(envVar, maps, providers, creds);
    if (target === null) {
      ignored.push(envVar);
      continue;
    }
    if (target.skip) {
      rows.push({ var: envVar, status: 'skipped', reason: target.skip });
      continue;
    }
    const value = typeof rawValue === 'string' ? rawValue.trim() : '';
    if (!value || value.length > MAX_VALUE_CHARS || CONTROL_RE.test(value)) {
      rows.push({ var: envVar, status: 'skipped', reason: !value ? 'empty value' : 'not a single-line key' });
      continue;
    }
    const fp = fingerprint(value);
    // A field already recorded keeps its value and state unless --force: the same key, still in the store, is
    // `unchanged`; a recorded key the store no longer holds is stored again; any other (a different key, or an env or
    // command source) is skipped, so a stale .env never silently replaces a working key. --force always writes.
    const priorFields: Record<string, FieldMeta> = hasOwn(creds, target.credential) && isRecord(creds[target.credential].fields) ? creds[target.credential].fields : {};
    const prior = isRecord(priorFields[target.field]) ? priorFields[target.field] : null;
    const row = { var: envVar, credential: target.credential, provider: target.provider, field: target.field };
    const priorStored = prior && prior.backend === 'os';
    const inStore = priorStored && !force ? await os.get(targetName(target.credential, target.field)) : null;
    if (priorStored && !force && inStore === value) {
      rows.push({ ...row, status: 'unchanged', fingerprint: fp });
      continue;
    }
    const lost = priorStored && !force && inStore === null;
    if (prior && !force && !lost) {
      const held = prior.backend === 'os' ? 'a different stored key' : prior.backend === 'env' ? 'an env source' : 'a command source';
      rows.push({ var: envVar, status: 'skipped', reason: `credential "${target.credential}" already has ${held} for ${target.field}; pass --force to replace it` });
      continue;
    }
    await os.set(targetName(target.credential, target.field), value);
    setCredentialMeta(
      home,
      target.credential,
      { provider: target.provider, fields: { [target.field]: { backend: 'os', fingerprint: fp } }, state: 'unverified', checkedAt: null, extract: null },
      { knownValues: [value] },
    );
    creds[target.credential] = { ...(creds[target.credential] ?? {}), provider: target.provider, fields: { ...priorFields, [target.field]: { backend: 'os', fingerprint: fp } } };
    rows.push({ ...row, status: prior && !lost ? 'replaced' : 'stored', fingerprint: fp, ...(target.review !== 'approved' ? { note: 'provider card not reviewed yet' } : {}) });
  }
  for (const v of maps.keys()) if (!hasOwn(entries, v)) rows.push({ var: v, status: 'skipped', reason: 'not in the file' });

  const n = rows.filter((r) => r.status === 'stored' || r.status === 'replaced').length;
  const lines = [`Imported ${n} key${n === 1 ? '' : 's'}; delete ${shown} yourself when ready`];
  for (const r of rows) {
    if (r.status === 'stored' || r.status === 'replaced') {
      // an unreviewed card cannot be checked (`keys test` refuses it): the page approves it and stores the key
      const next = r.note ? `the user approves the card on the page, running this ${RELAY_WHERE}: ${relayOr(() => keysAddRelay(r.credential, r.provider, { home, env, projectRoot: cwd }))}` : `check it with: pixelriver keys test ${r.credential}`;
      const what = r.status === 'replaced' ? ' · replaced the recorded key' : '';
      lines.push(`  ${r.var} -> ${r.credential} (${r.provider}.${r.field})${what} · unverified${r.note ? ` · ${r.note}` : ''}; ${next}`);
    } else if (r.status === 'unchanged') lines.push(`  ${r.var} -> ${r.credential} (${r.provider}.${r.field}) · unchanged (this key is already stored)`);
    else lines.push(`  skipped ${r.var}: ${plain(r.reason)}`);
  }
  return { data: { file: shown, imported: n, rows, ignored }, text: lines.join('\n') };
}

// ------------------------------------------------------------------------------------------- run

const SUBCOMMANDS = { add: runAdd, wait: runWait, source: runSource, list: runList, test: runTest, rm: runRm, doctor: runDoctor, import: runImport };

/** Options each subcommand takes (besides the global --json, --cwd and --help). Anything else is refused. */
const SUB_FLAGS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  add: ['provider', 'browser', 'wait', 'timeout', 'stdin', 'from-clipboard', 'plan', 'allow-unverified'],
  wait: ['timeout'],
  source: ['provider', 'env', 'command', 'plan', 'field', 'force'],
  list: [],
  test: [],
  rm: ['force'],
  doctor: [],
  import: ['map', 'force'],
});
const GLOBAL_FLAGS = ['json', 'cwd', 'help'];
/** Flags that never take a value: `--stdin=<something>` is a slipped value, not an option. */
const VALUELESS_FLAGS = new Set(['wait', 'stdin', 'from-clipboard', 'browser', 'allow-unverified', 'command', 'force', 'json', 'help']);

/**
 * Refuse anything on argv that could be a key: a value-carrying flag (`--key`), an option the subcommand
 * does not take (`--sk-proj-…` parses as a flag), or a value attached to a boolean flag (`--stdin=sk-…`).
 * Neither the flag name nor its value is echoed.
 */
function refuseArgvSlips(sub: string, flags: Flags) {
  if (VALUE_FLAGS.some((f) => flags[f] !== undefined)) refuseValue();
  const own = SUB_FLAGS[sub] ?? [];
  const allowed = new Set([...GLOBAL_FLAGS, ...own]);
  for (const [flag, value] of Object.entries(flags)) {
    if (!allowed.has(flag)) unknownOption(sub, own);
    if (VALUELESS_FLAGS.has(flag) && typeof value === 'string') refuseValue(`--${flag} takes no value`);
  }
}

/** Exit 2 for an option the subcommand does not take: the flag is not echoed (a key pasted as `--sk-…` parses as one). */
function unknownOption(sub: string, own: readonly string[]) {
  const takes = own.length ? `it takes ${own.map((f) => `--${f}`).join(', ')}, plus --json and --cwd` : 'it takes only --json and --cwd';
  const hint = own.includes('command') ? '; put -- before a --command argv that has its own flags' : '';
  throw new CliError(`${REFUSE_MESSAGE} (keys ${sub} does not take that option, which is not shown in case it is a key; ${takes}${hint})`, 2, {
    error: { code: 'keys-unknown-option', fix: 'see `pixelriver keys --help` for the options of each keys subcommand' },
  });
}

/** @param ctx */
export async function run(ctx: CommandContext & { env?: Record<string, string | undefined>; deps?: Record<string, any> }) {
  if (VALUE_FLAGS.some((f) => ctx.flags[f] !== undefined)) refuseValue();
  const [sub, ...rest] = ctx.argv;
  const fn = typeof sub === 'string' && Object.hasOwn(SUBCOMMANDS, sub) ? SUBCOMMANDS[sub as keyof typeof SUBCOMMANDS] : null;
  if (!fn) usage(`Unknown or missing keys subcommand "${plain(sub ?? '')}" (expected: ${Object.keys(SUBCOMMANDS).join(', ')})`);
  refuseArgvSlips(sub, ctx.flags);
  const env = ctx.env ?? process.env;
  return fn({ ...ctx, argv: rest, env, home: pixelriverHome(env) });
}
