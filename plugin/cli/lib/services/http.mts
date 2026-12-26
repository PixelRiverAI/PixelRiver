// The broker behind `pixelriver http`: the agent names a credential (or a provider) and a request; PixelRiver reads the
// key in this process, renders the card's auth headers and sends the request, so the key never enters the
// agent's chat, argv, environment or files. Everything vendor-specific is card data; this module is generic.
//
// Enforced here whatever the card file, the project or the caller says:
//   - a card that takes an API key must be approved (`review` is computed by loadCards, never read from the
//     file); the credential must belong to the card being called (`expectProvider`), so a cloned
//     project.json cannot route one provider's key to another provider's hosts;
//   - https only (plain http only for loopback hosts); auth headers go only to `auth.apiHosts`; a host in
//     `auth.downloadHosts` gets no auth headers at all (static ones included); any other host is refused;
//   - a card's `auth.denyParams` (parameters that would make the vendor send data to an address the caller picks,
//     such as webhooks) are refused anywhere in a request, and with `auth.pathAllow` a request to an apiHost must
//     match one of its endpoints; both before the key is read;
//   - redirects are followed by hand, at most 5, only to download hosts, never with auth;
//   - the caller cannot set (or override) a header named in `auth.headers`;
//   - every output (JSON, text, text written to --out, error messages, the ledger, provenance) passes a
//     redactor built from the resolved values (plus the `sk-` backstop);
//   - response bodies are streamed to --out and capped at 1 GiB.
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, createWriteStream, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AUDIO_KINDS, IMAGE_KIND_RE } from '../aspect-names.mts';
import { isoDateTime } from '../dates.mts';
import { errorCode, errorMessage, field, isRecord } from '../guards.mts';
import { CliError, count as countOf } from '../output.mts';
import { isInsideRel, toPosix } from '../paths.mts';
import { ANSWER_FORM_HEADERS, RESERVED_HEADERS, hostAllowed, isLoopbackUrl, pathAllowed } from './cards.mts';
import type { CardCapability, LoadedCard } from './cards.mts';
import { credentialForProvider, readCredentials, resolveCredentialWithReason, setCredentialMeta } from './credentials.mts';
import type { Backends, CredentialMeta, ResolvedCredential } from './credentials.mts';
import { renameWithRetry } from './fsutil.mts';
import { NO_CREDITS_HOLD_MS, clearNoCredits, holdNoCredits, invalidKeyFix, isOutOfCredits, noCreditsFix, noCreditsHold, outOfCreditsSetting, showsCredit } from './credit-hold.mts';
import { pixelriverHome } from './home.mts';
import { allowanceOver, appendSpend, assertNoLinkInChain, creditsText, firstUse, readSpend } from './ledger.mts';
import type { AllowanceOver } from './ledger.mts';
import { parseDuration, visibleText } from './pages.mts';
import { canBill, paidCallError, paidWordsFor } from './paid-words.mts';
import { testKeystoreFile } from './keystore.mts';
import { balanceCard, noteKeyUse, snapshotBalanceOnce } from './balances.mts';
import { acquireSlots, matchRule, rangeProblems, slotPools, vendorConcurrency } from './limits.mts';
import { costsNothing, countedIn, creditUsd, priceCall, tableNames, tablePrice, usageFields } from './pricing.mts';
import type { SpendUnit } from './pricing.mts';
import { modelOf, readAssetMeta, recallTask, rememberTask, taskCandidates, taskCost, taskForRecord, taskIdOf, taskUploads, writeAssetMeta } from './provenance.mts';
import type { TaskUpload } from './provenance.mts';
import { hashBytes } from '../recipes/hash.mts';
import { commandReceipt } from '../recipes/receipts.mts';
import type { CostRef, StepFile } from '../recipes/receipts.mts';
import { extractPath, readCapped, renderHeaders, runCheck, safeRequestUrl, staticHeaders } from './card-requests.mts';
import { MIN_SECRET_LEN, encodings, makeRedactor } from './redact.mts';
import { RELAY_WHERE, approveRelay, keysAddRelay, ownerApproves, ownerPastesKey, relayOr } from './relay.mts';
import type { RelayContext } from './relay.mts';
import { clearUnclear, inFlightJobs, listPath, markUnclear, notRunRules, patternMatches, requestFingerprint, taskListing, unclearMark, unclearOutcome } from './retry-guard.mts';
import { errorCodes, networkBlocked } from './sandbox.mts';

type Env = Record<string, string | undefined>;
type Redact = (text: string) => string;

const DEFAULT_EVERY_MS = 5000;
export const DEFAULT_TIMEOUT_MS = 600_000;
const MIN_EVERY_MS = 250;
const MAX_EVERY_MS = 10 * 60_000;
const MIN_TIMEOUT_MS = 1000;
const MAX_TIMEOUT_MS = 24 * 3_600_000;
const MAX_REDIRECTS = 5;
/** Largest response body written to --out (and largest file uploaded). */
export const MAX_BYTES = 1024 ** 3;
/** Largest JSON or text response returned inline (bigger ones need --out). */
const MAX_INLINE_BYTES = 32 * 1024 ** 2;
const MAX_ERROR_BYTES = 64 * 1024;
const MAX_SNIPPET = 2000;
const MAX_JSON_DEPTH = 200;
const MAX_PURPOSE = 500;
const MAX_USAGE_STRING = 200;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const NO_BODY = new Set([204, 205, 304]);
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const METHOD_RE = /^[A-Z]{1,16}$/;
/** An HTTP header name (RFC 9110 token). */
const TOKEN_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
/** The path segments a gateway write never lands in (a VCS or a host's config folder); an operation's runner holds its writes to them too. */
export const GATEWAY_DENY_OUT_SEGMENTS = Object.freeze(['.git', '.codex', '.agents', '.claude', '.vscode', '.husky']);
/** Content codings fetch decodes; any other coding arrives as the vendor sent it, and is refused on a keyed answer. */
const DECODED_CODINGS = new Set(['identity', 'gzip', 'x-gzip', 'deflate', 'br']);
/** In a header value: any control character except horizontal tab. */
const HEADER_VALUE_UNSAFE_RE = /[\u0000-\u0008\u000a-\u001f\u007f]/;
/** Control, format (bidi, zero-width) and separator characters: never in a one-line message. */
const INVISIBLE_RE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
/** In text output: controls except tab and newline, and format characters (bidi, zero-width). */
const TEXT_UNSAFE_RE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\p{Cf}\p{Zl}\p{Zp}]/gu;
const COMMERCIAL_TEXT: Record<string, string> = { true: 'yes', false: 'no', conditional: 'conditional' };
const MIME: Record<string, string> = {
  '.json': 'application/json', '.txt': 'text/plain', '.csv': 'text/csv', '.md': 'text/markdown', '.html': 'text/html', '.xml': 'application/xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.bmp': 'image/bmp',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.obj': 'model/obj', '.stl': 'model/stl',
  '.zip': 'application/zip', '.pdf': 'application/pdf',
};

const isNonEmpty = (v: unknown): v is string => typeof v === 'string' && v !== '';
const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/**
 * One AbortSignal that aborts when any input does, built by hand so it works on Node 18.0+ (AbortSignal.any
 * arrived in 20.3). Nulls are ignored; a single signal is returned as is; if any is already aborted the result
 * is an immediately-aborted signal.
 */
function mergeSignals(...signals: unknown[]) {
  const list = signals.filter((s): s is AbortSignal => s instanceof AbortSignal);
  if (list.length <= 1) return list[0];
  const controller = new AbortController();
  const abort = (reason: unknown) => controller.abort(reason);
  for (const s of list) {
    if (s.aborted) {
      abort(s.reason);
      return controller.signal;
    }
    s.addEventListener('abort', () => abort(s.reason), { once: true });
  }
  return controller.signal;
}

/**
 * Wait `ms` with a timer CLEARED as soon as `signal` aborts, so a cancelled poll stops at once and leaves no
 * timer keeping the event loop alive. Resolves immediately when already aborted.
 */
function timedWait(ms: number, signal: AbortSignal | null | undefined) {
  return new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

/**
 * The polling wait, resolving early on abort so a cancelled poll does not sit out the whole `every` interval.
 * A caller-injected `sleep` (tests, where it is instant) is raced against the abort; otherwise a timer cleared on
 * abort is used (no leaked timer that would keep a one-shot `pixelriver http --until` process alive). `injected` picks.
 */
async function waitStep(ms: number, sleep: (ms: number) => unknown, signal: AbortSignal | null | undefined, injected: boolean) {
  if (signal?.aborted) return;
  if (!injected) return void (await timedWait(ms, signal));
  if (!signal) return void (await sleep(ms));
  // the Promise executor below runs at once, so onAbort is set before the finally block reads it
  let onAbort!: () => void;
  const aborted = new Promise<void>((resolve) => {
    onAbort = resolve;
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    await Promise.race([Promise.resolve(sleep(ms)), aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}
const is2xx = (status: number) => status >= 200 && status < 300;
/**
 * Vendor or card text in a one-line message: every invisible character REPLACED by a space (never deleted:
 * deleting would rejoin a key split by one, after redaction had already missed it), whitespace collapsed.
 * Callers normalize first, then redact.
 */
const oneLine = (text: unknown) => String(text ?? '').replace(INVISIBLE_RE, ' ').replace(/\s+/g, ' ').trim();
/**
 * Vendor text returned as text: CR/CRLF become LF; controls (except tab and newline) and format characters
 * become U+FFFD (never deleted, for the same reason). Callers normalize first, then redact.
 */
export const normalizeText = (text: string) => String(text ?? '').replace(/\r\n?/g, '\n').replace(TEXT_UNSAFE_RE, '\uFFFD');

/**
 * A broker failure: `CliError(message, exit, { error: { code, message, status?, fix?, … } })`. Exit 1 unless
 * `exit` says otherwise (2 for usage errors).
 */
function brokerError(code: string, message: string, { exit = 1, status, owner, fix, ...extra }: { exit?: number; status?: number; owner?: string; fix?: string; [key: string]: unknown } = {}) {
  const error = { code, message, ...(status !== undefined ? { status } : {}), ...(owner ? { owner } : {}), ...(fix ? { fix } : {}), ...extra };
  return new CliError(message, exit, { error });
}
const usageError = (code: string, message: string, fix?: string) => brokerError(code, message, { exit: 2, fix });

// ------------------------------------------------------------------------------------------ inputs

/**
 * `<dot.path>=<v1>[|<v2>…]` (for --until and --fail-on) to `{ path, values }`; absent gives null. Anything
 * else is a usage error.
 * @param flag the flag name for messages
 */
export function parseConditions(spec: string | undefined | null, flag: string): { path: string; values: string[] } | null {
  if (spec === undefined || spec === null) return null;
  const eq = typeof spec === 'string' ? spec.indexOf('=') : -1;
  const dotPath = eq > 0 ? spec.slice(0, eq).trim() : '';
  const values = eq > 0 ? spec.slice(eq + 1).split('|') : [];
  if (!dotPath || values.length === 0 || values.some((v) => v === '')) {
    throw usageError('condition-invalid', `${flag} takes <dot.path>=<value>[|<value>…], for example status=SUCCEEDED or task.state=done|ready`);
  }
  return { path: dotPath, values };
}

/** The value at a condition's path when it is one of the listed values (compared as text), else undefined. */
function conditionHit(cond: { path: string; values: string[] } | null, json: unknown) {
  if (!cond) return undefined;
  const v = extractPath(json, cond.path);
  if (v === undefined || v === null || typeof v === 'object') return undefined;
  return cond.values.includes(String(v)) ? String(v) : undefined;
}

/**
 * Milliseconds (or a duration string such as `5s`, parsed like page durations) rounded up and clamped to
 * [lo, hi]; anything that is not a positive number gives the default.
 */
function clampMs(value: unknown, lo: number, hi: number, fallback: number) {
  if (typeof value === 'string') value = parseDuration(value);
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(Math.max(Math.ceil(value), lo), hi);
}

/** `k=v` entries (an array of strings, or an object) to `[k, v]` pairs; a missing `=` or key is a usage error. */
function pairs(input: unknown, flag: string) {
  if (input === undefined || input === null) return [];
  if (isRecord(input)) return Object.entries(input).map(([k, v]) => [k, String(v)]);
  const list = Array.isArray(input) ? input : [input];
  return list.map((item) => {
    const s = String(item);
    const eq = s.indexOf('=');
    if (eq <= 0) throw usageError('argument-invalid', `${flag} takes key=value`);
    return [s.slice(0, eq), s.slice(eq + 1)];
  });
}

function mimeFor(file: string) {
  return MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * The card and the credential name a target means: a provider id (the project's choice of credential) or a credential
 * name; `target` is the target as checked (a receipt names it).
 */
function resolveTarget({ target, cards, home, projectRoot }: { target: unknown; cards: { providers: Map<string, LoadedCard> }; home: string; projectRoot: string | null | undefined }) {
  if (typeof target !== 'string' || !NAME_RE.test(target)) {
    throw usageError('target-invalid', 'the target is a provider id or a credential name (lowercase letters, digits and dashes)', 'for example `pixelriver http <provider> GET https://<api host>/<path>`');
  }
  const providers = cards?.providers instanceof Map ? cards.providers : new Map();
  if (providers.has(target)) return { card: providers.get(target), credential: credentialForProvider(projectRoot, target), target };
  const all = readCredentials(home);
  if (Object.hasOwn(all, target)) {
    const provider = isNonEmpty(all[target].provider) ? all[target].provider : target;
    if (providers.has(provider)) return { card: providers.get(provider), credential: target, target };
    throw brokerError('unknown-provider', `credential "${target}" belongs to provider "${oneLine(provider)}", which has no card here`, {
      fix: 'add the provider card (pixelriver services add) or remove the credential (pixelriver keys rm)',
    });
  }
  throw brokerError('unknown-provider', `no provider card or credential named "${target}"`, {
    fix: 'pass a provider card id (pixelriver services status) or a credential name (pixelriver keys list)',
  });
}

/**
 * A command the user runs, absolute (relay.mts), or a second note saying why it cannot be shown (the error
 * stays the real one). `relay` is `{ home, env, projectRoot, where?, workspaces?, refuse? }` (relay.mts); without
 * it, the home of this process's env.
 */
function relayed(build: (ctx: RelayContext) => string, relay: RelayContext | undefined) {
  const ctx = relay ?? { home: pixelriverHome(process.env), env: process.env, projectRoot: null };
  return relayOr(() => build(ctx));
}
/** Where the user runs it: the gateway says "outside Codex", the CLI "outside the agent's session". */
const whereOf = (relay: RelayContext | undefined) => relay?.where ?? RELAY_WHERE;
/** A credential name as shown in a message: it may come from an untrusted pixelriver/project.json (invisible characters escaped). */
const shownName = (name: unknown) => visibleText(String(name ?? ''));

function unreviewed(card: LoadedCard, relay: RelayContext | undefined) {
  const approve = relayed((ctx) => approveRelay(card.id, ctx), relay);
  return brokerError('unreviewed-card', `provider card "${card.id}" is not reviewed, so no key is sent to its hosts`, {
    owner: ownerApproves(card),
    fix: `ask the user to approve the card (the page shows what it may do) by running this ${whereOf(relay)}: ${approve}`,
    relay: true,
  });
}

/** Is this request the card's own key check or balance request (never held: it is how credit is seen again)? */
function cardRequestEndpoint(card: LoadedCard, method: string, url: URL) {
  return [card.auth?.check, card.auth?.balance].some((request) => cardRequestMatches(request, method, url));
}

/** Does `method url` hit this request's endpoint (same method, origin and path)? */
function cardRequestMatches(request: unknown, method: string, url: URL) {
  if (!isRecord(request) || !isNonEmpty(request.url) || (isNonEmpty(request.method) ? request.method : 'GET') !== method) return false;
  try {
    const r = new URL(request.url);
    return r.origin === url.origin && r.pathname === url.pathname;
  } catch {
    return false;
  }
}

/**
 * After a 2xx keyed answer: end a no-credits hold on positive credit evidence only: an answer from the card's
 * balance endpoint whose balance `extract` shows a credit figure above 0 (`showsCredit`). Nothing else ends it early
 * (a paid call is refused while the hold lasts, and a free read says nothing about credit).
 */
function creditEvidence({ home, card, cred, method, url, json, now }: { home: string; card: LoadedCard; cred: ResolvedCredential; method: string; url: URL; json: unknown; now: () => number }) {
  const balance = card.auth?.balance;
  if (!cardRequestMatches(balance, method, url) || !isRecord(balance.extract) || json === undefined) return;
  if (!noCreditsHold(home, card.id, cred.name, now())) return;
  const extract: Record<string, unknown> = {};
  for (const [name, dotPath] of Object.entries(balance.extract)) if (typeof dotPath === 'string') extract[name] = extractPath(json, dotPath);
  if (showsCredit(extract)) clearNoCredits(home, card.id, cred.name);
}

/**
 * The out-of-credits policy for a call to `card` (credit-hold.mts `outOfCreditsSetting`: the provider's own
 * services.<id>.onOutOfCredits wins over services.onOutOfCredits), with what the fix needs: `key`, the setting that
 * decided, and `audio`, whether a fallback should be code-made audio (every capability of the card makes audio, or
 * this call's capability does).
 */
function creditPolicy(projectRoot: string | null | undefined, card: LoadedCard, cap: Record<string, unknown> | null = null): { policy: 'stop' | 'fallback'; key: string; audio: boolean } {
  const caps = Array.isArray(card?.capabilities) ? card.capabilities.filter(isRecord) : [];
  const audioKind = (c: Record<string, unknown> | null) => (AUDIO_KINDS as readonly unknown[]).includes(field(c, 'kind'));
  return { ...outOfCreditsSetting(projectRoot, card?.id), audio: audioKind(cap) || (caps.length > 0 && caps.every(audioKind)) };
}

/**
 * The cached refusal while a no-credits hold is on (see credit-hold.mts): nothing is sent. Also used by `pixelriver image`.
 * With `resent`, the call had already been answered busy and the hold began while it waited to send it again:
 * it is not sent again.
 * @param hold noCreditsHold's answer
 * @param [policy] the project's out-of-credits policy for this provider
 * @param [opts] `key`: the setting behind a stop; `audio`: an
 *   audio provider (the fallback is code-made audio)
 */
export function heldNoCredits(card: { id: string }, credential: string, hold: { at: string; until: string; leftMs: number; status?: number }, nowMs: number, policy: 'stop' | 'fallback' = 'fallback', { key, audio = false, resent = false }: { key?: string; audio?: boolean; resent?: boolean } = {}) {
  const ago = Math.max(0, Math.round((nowMs - Date.parse(hold.at)) / 1000));
  const left = Math.max(1, Math.ceil(hold.leftMs / 60_000));
  const status = hold.status ?? 402;
  const tail = resent ? 'PixelRiver stopped sending this busy request again' : 'nothing was sent';
  return brokerError(
    'no-credits',
    `${card.id} answered HTTP ${status} (no credits) ${ago} s ago for credential "${credential}", so PixelRiver holds paid calls to it for up to ${NO_CREDITS_HOLD_MS / 60_000} minutes (about ${left} min left); ${tail}`,
    {
      status,
      cached: true,
      holdUntil: hold.until,
      fix: noCreditsFix(policy, `the hold lasts ${NO_CREDITS_HOLD_MS / 60_000} minutes; a card whose balance check reports a credit figure can end it early with \`pixelriver services balance ${credential}\` (after the user adds credits)`, { key, audio }),
      ...(policy === 'stop' ? { onOutOfCredits: 'stop' } : {}),
    },
  );
}

/**
 * The vendor said the account is out of credits (HTTP 402, `isOutOfCredits`, or an answer the card's
 * `limits.noCredits` names): the hold has started. Also used by `pixelriver image`.
 * @param said `: <redacted vendor snippet>` or ''
 * @param [policy] the project's out-of-credits policy for this provider
 * @param [opts] as for heldNoCredits; `held: false` when no hold
 *   started (no stored key was sent: a download host or a keyless card)
 */
export function noCreditsFailure(card: { id: string }, credential: string, status: number, said: string, policy: 'stop' | 'fallback' = 'fallback', { key, audio = false, held = true }: { key?: string; audio?: boolean; held?: boolean } = {}) {
  const hold = held
    ? `PixelRiver now holds paid calls to ${card.id} with this credential: the hold lasts ${NO_CREDITS_HOLD_MS / 60_000} minutes; a card whose balance check reports a credit figure can end it early with \`pixelriver services balance ${credential}\` (after the user adds credits)`
    : 'no stored key was sent, so PixelRiver holds nothing: the account behind this host has to be topped up';
  return brokerError('no-credits', `${card.id} says the account has no credits left (HTTP ${status})${said}`, {
    status,
    fix: noCreditsFix(policy, hold, { key, audio }),
    ...(policy === 'stop' ? { onOutOfCredits: 'stop' } : {}),
  });
}

/**
 * A paid call refused before it was sent because it would pass the game's budget allowance for `provider`
 * (ledger.mts allowanceOver: nothing is left, or its estimate is more than what is left), as `allowance-used`. Also used
 * by `pixelriver image`, whose `alternative` names a way that spends nothing. A call the budget could not count
 * (`unpriced`) is not refused: it is sent with allowanceUncounted's warning.
 */
export function allowanceFailure(provider: string, over: AllowanceOver, { alternative = null }: { alternative?: string | null; capability?: string | null } = {}) {
  const more = alternative ? `; ${alternative}` : '';
  const amount = (n: number) => (over.unit === 'credits' ? `${creditsText(n)} credits` : `$${n}`);
  const why = over.why === 'over' && over.estimate !== undefined
    ? `; this call is estimated at ${amount(over.estimate)}, more than the ${amount(over.left)} left`
    : ', so none is left';
  const unpriced = over.unpriced ? ` (${over.unpriced} paid call${over.unpriced === 1 ? '' : 's'} had no price, so more may be used)` : '';
  return brokerError('allowance-used', `${provider}: this game's spending allowance is ${amount(over.budget)} and ${amount(over.used)} of it is used${unpriced}${why}, so nothing was sent`, {
    provider, unit: over.unit, budget: over.budget, used: over.used, left: over.left, ...(over.estimate !== undefined ? { estimate: over.estimate } : {}),
    fix: `do not retry, and do not get round it with another paid service: tell the user what is used (pixelriver services spend) and ask whether to raise the allowance; with their yes, pixelriver project set services.${provider}.allowance.${over.unit}=<the new total> --user-approved "<their words>". Keep building with free sources and code meanwhile${more}`,
  });
}

/**
 * The warning a paid call carries when the game's budget for `provider` could not count it (allowanceOver's `unpriced`:
 * no price in the budget's currency for the call to `capability`): it is sent all the same, and the user is told. Where
 * the call has a price in another currency (a dollar budget on a credits service whose card states no dollar price of a
 * credit) it names the budget to set instead. `unlisted` (`<method> <path>`): the call went to an address none of the
 * card's capabilities lists, so PixelRiver may have no price for it. Also used by `pixelriver image`.
 */
export function allowanceUncounted(provider: string, over: AllowanceOver, { capability = null, unlisted = null }: { capability?: string | null; unlisted?: string | null } = {}): string {
  if (unlisted) return `${provider}: this game has a spending budget for it, and ${provider}'s card does not list ${unlisted}, so PixelRiver may have no price for it and the budget may not count it. It was sent: tell the user`;
  const word = (u: SpendUnit) => (u === 'credits' ? 'credits' : 'dollars');
  const units = (over.units ?? [over.unit]).map(word).join(' or ');
  const called = over.callUnits ?? [];
  const what = `this call${capability ? ` (${capability})` : ''}`;
  if (called.length) {
    // a price in a currency the budget does not name: the budget to set instead, in the call's own currency
    const noRate = (over.units ?? [over.unit]).includes('usd') && called.includes('credits') ? ' and its card states no dollar price of a credit' : '';
    return `${provider}: this game's budget for it is in ${units}, and ${provider} prices ${what} in ${called.map(word).join(' or ')}${noRate}, so the budget did not count it. It was sent, and the budget will not stop calls like it: tell the user, and ask whether to set the budget in ${word(called[0])} (pixelriver project set services.${provider}.allowance.${called[0]}=<the amount> --user-approved "<their words>")`;
  }
  return `${provider}: this game has a spending budget for it, and PixelRiver has no price in ${units} for ${what}, so the budget did not count it. It was sent, and pixelriver services spend counts it among the unpriced calls: tell the user; where the card prices calls like it by something the request can say (pixelriver services show ${provider}: the cost note, such as a length asked for), send the next one with that`;
}

/**
 * The vendor refused the key (HTTP 401/403); the caller marks a stored credential invalid. Also used by `pixelriver image`.
 * With `resent`, another call got the refusal while this one waited to send a busy request again: it is not
 * sent again, and `status` is null.
 * @param said `: <redacted vendor snippet>` or ''
 * @param [policy] the project's out-of-credits policy for this provider (`stop` covers a rejected key)
 * @param [opts] `key`: the setting behind a stop
 */
export function invalidKeyFailure(card: { id: string }, cred: { name: string; implicit?: boolean }, status: number | null, said: string, relay: { home: string; env?: Record<string, string | undefined>; projectRoot?: string | null } | undefined, policy: 'stop' | 'fallback' = 'fallback', { key, resent = false }: { key?: string; resent?: boolean } = {}) {
  const add = relayed((ctx) => keysAddRelay(cred.name, card.id, ctx), relay);
  const message = resent
    ? `${card.id} refused the key in another call (credential "${cred.name}" is now marked invalid), so PixelRiver stopped sending this busy request again${said}`
    : `${card.id} refused the key (HTTP ${status})${said}`;
  return brokerError('invalid-key', message, {
    ...(status !== null && status !== undefined ? { status } : {}),
    fix: invalidKeyFix(policy, cred.implicit
      ? `the key in the environment was refused: ask the user to fix it, or to store a working key by running this ${whereOf(relay)}: ${add}`
      : `the credential is now marked invalid: ask the user to paste a working key by running this ${whereOf(relay)}: ${add}`, { key }),
    relay: true,
    ...(policy === 'stop' ? { onOutOfCredits: 'stop' } : {}),
  });
}

/** The capability `capId` names (an unknown id is a usage error). */
function pickCapability(card: LoadedCard, capId: unknown) {
  return chooseCapability(card, capId).cap;
}

const MAX_MARK_NODES = 20_000;

/** Does a JSON body hold one of `marks` as an object key or as a `type` value? Bounded walk; never throws. */
function bodyHasMark(json: unknown, marks: unknown) {
  if (!Array.isArray(marks) || !marks.length || json === null || typeof json !== 'object') return false;
  const want = new Set(marks.filter((m) => typeof m === 'string'));
  const stack = [json];
  let seen = 0;
  while (stack.length && seen++ < MAX_MARK_NODES) {
    const v = stack.pop();
    if (Array.isArray(v)) {
      for (const x of v) if (x !== null && typeof x === 'object') stack.push(x);
    } else if (isRecord(v)) {
      for (const [k, x] of Object.entries(v)) {
        if (want.has(k) || (k === 'type' && typeof x === 'string' && want.has(x))) return true;
        if (x !== null && typeof x === 'object') stack.push(x);
      }
    }
  }
  return false;
}

/**
 * The capability a call is logged, priced and licensed as: `{ cap, retagged? }`.
 *   - Without --capability: of the capabilities whose `endpoints` name the request, the one whose `bodyMarks` the JSON
 *     body holds (`input_audio` on Chat Completions is audio understanding, not text), else the first without
 *     bodyMarks, else the first that matches; with none, the card's first capability (for its license; a GET/HEAD
 *     that matches none is never priced as it: `unpricedRead`).
 *   - With --capability: that one (an unknown id is a usage error), unless its own `endpoints` do not name the request
 *     while another capability's do: then that one, and `retagged` says so (a transcription sent as
 *     `--capability openai.audio-understanding` is priced as a transcription).
 */
function chooseCapability(card: LoadedCard, capId: unknown, { method, url, json }: { method?: string; url?: URL; json?: unknown } = {}) {
  const caps = Array.isArray(card.capabilities) ? card.capabilities.filter(isRecord) : [];
  const matching = method && url ? caps.filter((c) => endpointMatches(c.endpoints, method, url.pathname)) : [];
  const byRequest = () => {
    if (!matching.length) return null;
    const marked = matching.find((c) => bodyHasMark(json, c.bodyMarks));
    return marked ?? matching.find((c) => !Array.isArray(c.bodyMarks) || !c.bodyMarks.length) ?? matching[0];
  };
  if (capId === undefined || capId === null || capId === '') return { cap: byRequest() ?? caps[0] ?? null };
  const found = caps.find((c) => c.id === capId);
  if (!found) {
    throw usageError('unknown-capability', `provider "${card.id}" has no capability "${oneLine(capId).slice(0, 80)}"`, `use one of: ${caps.map((c) => oneLine(c.id)).join(', ') || '(none)'}`);
  }
  if (method && url && Array.isArray(found.endpoints) && found.endpoints.length && !endpointMatches(found.endpoints, method, url.pathname) && matching.length) {
    const other = byRequest();
    return { cap: other, retagged: { from: found.id, to: other!.id } }; // matching.length above: byRequest gives a capability
  }
  return { cap: found };
}

/**
 * Does a capability's `endpoints` list (`"POST /v1/images/edits"`, `"POST /v1/text-to-speech/*"`: a trailing `*`
 * matches the rest of the path) name this request? `chooseCapability` uses it to pick what a call is logged, priced and
 * licensed as.
 */
export function endpointMatches(endpoints: unknown, method: string, pathname: string) {
  return Array.isArray(endpoints) && endpoints.some((e) => patternMatches(e, method, pathname));
}

/**
 * Is this call a read the ledger never prices? A GET or HEAD whose capability's own `endpoints` do not name it:
 * the capability then came from the card's first one (or a --capability given for a download), and its cost note is
 * a generation's price, not a read's. A capability that lists the GET endpoint keeps its price. A call that stops or
 * removes a job (stopsJob) is never priced either.
 */
function unpricedRead(cap: any, method: string, url: URL) {
  return ((method === 'GET' || method === 'HEAD') && !endpointMatches(cap?.endpoints, method, url.pathname)) || stopsJob(method, url);
}

/**
 * Does this call stop or remove something rather than make it: a DELETE, or a request to a path that ends in `cancel`
 * (Replicate's `POST /v1/predictions/<id>/cancel`)? It spends nothing: never priced, and never held to a budget.
 */
function stopsJob(method: string, url: URL) {
  return method === 'DELETE' || /\/cancel\/?$/i.test(url.pathname);
}

/** The request URL: a path resolves against apiHosts[0] (https; http for a loopback host). Query pairs are appended. */
function requestUrl(card: LoadedCard, raw: unknown, query: unknown) {
  if (typeof raw !== 'string' || raw.trim() === '') throw usageError('url-invalid', 'pass a path (/<path>) or a full https URL');
  let href = raw;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    const base = Array.isArray(card.auth?.apiHosts) ? card.auth.apiHosts[0] : undefined;
    if (!isNonEmpty(base)) {
      throw brokerError('host-not-allowed', `provider card "${card.id}" lists no apiHosts, so a path cannot be resolved`, { fix: 'pass a full URL on one of the card hosts' });
    }
    const scheme = isLoopbackUrl(`http://${base}/`) ? 'http' : 'https';
    try {
      href = new URL(raw, `${scheme}://${base}/`).href;
    } catch {
      throw usageError('url-invalid', 'the path is not a valid URL path');
    }
  }
  let url: URL;
  try {
    url = safeRequestUrl(href, 'the request URL');
  } catch (err) {
    // safeRequestUrl throws only its CliError refusals (card-requests.mts:142)
    if (field(field(err, 'details'), 'rule') === 'https') throw brokerError('host-not-allowed', (err as Error).message, { fix: 'use the https URL of a host on the card' });
    throw usageError('url-invalid', (err as Error).message, 'pass a path (/<path>) or a full https URL with no credentials in it');
  }
  for (const [k, v] of pairs(query, '--query')) url.searchParams.append(k, v);
  return url;
}

function hostList(hosts: unknown) {
  return Array.isArray(hosts) && hosts.length ? hosts.map((h) => oneLine(h)).join(', ') : 'none';
}

/**
 * `api` (auth headers go) or `download` (no auth); anything else is refused. A download host is fetched only
 * (GET or HEAD, so never with a body): a signed asset URL needs nothing else, and any other method there would be
 * a way to send data to a host the card lists only for downloads.
 */
function hostRole(card: LoadedCard, url: URL, method: string) {
  const auth = isRecord(card.auth) ? card.auth : {};
  if (hostAllowed(url, auth.apiHosts)) return 'api';
  if (hostAllowed(url, auth.downloadHosts)) {
    if (method !== 'GET' && method !== 'HEAD') {
      throw brokerError('host-not-allowed', `host "${url.host}" is one of provider card "${card.id}"'s downloadHosts, which are only fetched (GET or HEAD), so a ${method} request is not sent there`, {
        fix: `fetch the file with GET (pixelriver http ${card.id} GET <the full https URL> --out <file>); requests that send data go only to the card's apiHosts (${hostList(auth.apiHosts)})`,
      });
    }
    return 'download';
  }
  throw brokerError('host-not-allowed', `host "${url.host}" is not on provider card "${card.id}"`, {
    fix: `keyed requests go only to the card's apiHosts (${hostList(auth.apiHosts)}) and unauthenticated downloads to its downloadHosts (${hostList(auth.downloadHosts)}); another host needs a card change, approved again`,
  });
}

/**
 * User headers (`K:V` strings, or an object): never an auth header of the card, never a framing header, and on a
 * request that carries the key (`keyed`: the card's auth is an API key and the host is an apiHost) never one that
 * changes the form of the answer (ANSWER_FORM_HEADERS).
 */
function userHeaders(input: unknown, authTemplate: unknown, keyed: boolean) {
  const entries = isRecord(input)
    ? Object.entries(input).map(([k, v]) => [k, String(v)])
    : (Array.isArray(input) ? input : input === undefined || input === null ? [] : [input]).map((item) => {
        const s = String(item);
        const colon = s.indexOf(':');
        if (colon <= 0) throw usageError('header-invalid', '--header takes Name:value');
        return [s.slice(0, colon).trim(), s.slice(colon + 1).trim()];
      });
  const authNames = new Set(Object.keys(isRecord(authTemplate) ? authTemplate : {}).map((n) => n.toLowerCase()));
  for (const [name, value] of entries) {
    if (!TOKEN_RE.test(name)) throw usageError('header-invalid', 'a --header name must be an HTTP token (letters, digits and !#$%&\'*+.^_`|~-)');
    if (authNames.has(name.toLowerCase())) {
      throw usageError('header-not-allowed', `--header ${name}: PixelRiver sets that header from the stored key (it is in the card's auth.headers), so it cannot be overridden`, 'drop the header');
    }
    if (RESERVED_HEADERS.has(name.toLowerCase())) throw usageError('header-not-allowed', `--header ${name}: that header is set by the HTTP client`, 'drop the header');
    if (keyed && ANSWER_FORM_HEADERS.has(name.toLowerCase())) {
      throw usageError('header-not-allowed', `--header ${name}: on a keyed request PixelRiver needs the whole answer in a form it can check for the key, so that header is not sent`, 'drop the header (fetch already asks for gzip, deflate and br, and decodes them)');
    }
    if (HEADER_VALUE_UNSAFE_RE.test(value)) throw usageError('header-invalid', `--header ${name}: the value holds a line break or control character`);
  }
  return entries;
}

/**
 * Read a local file to upload, bounded by `maxBytes` (the caller passes what is left of the per-call cap, so a
 * file over it is refused from its size alone, never read whole); `guard` decides whether it may be read at all.
 * Uploads are held in memory (and copied once into the Blob), bounded by that cap.
 */
function readUpload(file: string, maxBytes: number, guard: ReturnType<typeof pathGuard>, readFile: typeof readFileSync = readFileSync) {
  const real = guard.read(file);
  let size;
  try {
    size = statSync(real).size;
  } catch (err) {
    throw brokerError('file-unreadable', `${file} could not be read (${errorCode(err) || 'error'})`, { fix: 'check the path (relative paths resolve against the current directory)' });
  }
  if (size > maxBytes) throw brokerError('too-large', `${file} is larger than ${formatBytes(maxBytes)} (what this call may still upload)`, { fix: 'upload a smaller file' });
  let bytes;
  try {
    bytes = readFile(real);
  } catch (err) {
    throw brokerError('file-unreadable', `${file} could not be read (${errorCode(err) || 'error'})`, { fix: 'check the path and its permissions' });
  }
  if (bytes.length > maxBytes) throw brokerError('too-large', `${file} grew past ${formatBytes(maxBytes)} while it was read`, { fix: 'upload a smaller file' });
  return bytes;
}

/** Largest `--data-file` read as JSON for its record (bigger ones are sent as they are, recorded by size). */
const MAX_JSON_DATA_FILE = 64 * 1024 * 1024;

/** A `--data-file` body as JSON (an application/json or +json type; a leading BOM is dropped), else undefined. */
function jsonDataFile(type: unknown, bytes: Buffer) {
  const t = String(type ?? '').split(';')[0].trim().toLowerCase();
  if (!(t === 'application/json' || t.endsWith('+json')) || bytes.length > MAX_JSON_DATA_FILE) return undefined;
  try {
    return JSON.parse(stripBom(bytes.toString('utf8')));
  } catch {
    return undefined;
  }
}
const stripBom = (text: string) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

type FormPart = { name: string; filename?: string; value?: string; bytes?: Buffer };
/**
 * The request body: `body` (JSON text, or a value to serialize), `dataFile` (raw bytes) or `form` (multipart;
 * `k=@path` uploads a file). At most one; never with GET or HEAD.
 */
function requestBody({ method, body, bodyFiles = null, dataFile, contentType, form, cwd, maxBytes, maxUploadBytes = maxBytes, guard, userHeaderNames, readFile }: { method: string; body: unknown; bodyFiles?: BodyFile[] | null; dataFile: unknown; contentType: unknown; form: unknown; cwd: string; maxBytes: number; maxUploadBytes?: number; guard: PathGuard; userHeaderNames: ReadonlySet<string>; readFile: typeof readFileSync }): { body?: any; contentType?: string; json?: any; summary?: any; model?: string; formParts?: FormPart[]; fingerprint?: unknown; uploads?: Upload[] } {
  let uploaded = 0;
  // Each file is capped at maxBytes and the sum of all uploads in one call at maxUploadBytes (the gateway sets a
  // tight per-call limit and keeps a budget across concurrent calls). Each read is bounded by what is LEFT of the
  // per-call cap, so a file over it is refused from its size, never read whole first.
  const upload = (file: string) => {
    const left = Math.max(0, Math.min(maxBytes, maxUploadBytes - uploaded));
    const bytes = readUpload(file, left, guard, readFile);
    uploaded += bytes.length;
    return bytes;
  };
  const hasBody = body !== undefined && body !== null;
  const hasFile = isNonEmpty(dataFile);
  if (bodyFiles !== undefined && bodyFiles !== null) {
    const ok = Array.isArray(bodyFiles) && bodyFiles.every((bf) => isRecord(bf) && Array.isArray(bf.at) && isNonEmpty(bf.file) && (bf.as === 'base64' || bf.as === 'data-uri'));
    if (!ok) throw usageError('body-invalid', 'each body file is { at, file, as: base64 or data-uri }');
    if (bodyFiles.length && (!hasBody || typeof body === 'string')) throw usageError('body-invalid', 'files inside a body need the body as a JSON value');
  }
  const formPairs = pairs(form, '--form');
  const given = [hasBody, hasFile, formPairs.length > 0].filter(Boolean).length;
  if (given === 0) {
    if (contentType !== undefined && contentType !== null) throw usageError('body-invalid', '--content-type goes with --data-file (or --body)');
    return {};
  }
  if (given > 1) throw usageError('body-invalid', 'pass only one of --body, --data-file and --form');
  if (method === 'GET' || method === 'HEAD') throw usageError('body-invalid', `a ${method} request has no body`, 'use POST (or the method the API documents)');
  if (contentType !== undefined && contentType !== null && (typeof contentType !== 'string' || HEADER_VALUE_UNSAFE_RE.test(contentType) || !contentType.trim())) {
    throw usageError('header-invalid', '--content-type takes a media type such as image/png');
  }

  if (hasBody) {
    let text: unknown = body;
    let json;
    if (typeof body === 'string') {
      try {
        json = JSON.parse(body);
      } catch {
        // JSON that lost its inner double quotes on the way here was unquoted by the shell, not written wrong
        if (/^s*[{[]/.test(body) && !body.includes('"')) {
          throw usageError('body-invalid', '--body must be JSON: it starts like JSON but holds no double quote, so the shell (PowerShell, or a .cmd shim) dropped the inner quotes', 'write the body to a file and pass --data-file <file>');
        }
        throw usageError('body-invalid', '--body must be JSON', 'send other content with --data-file <file> --content-type <type>');
      }
    } else {
      // files inside the body (bodyFiles): each read like an upload (inside the project, within the upload cap), put at
      // its place as base64 or a data URI, and recorded as an upload by its hash
      const sent: Upload[] = [];
      let value = body;
      if (bodyFiles?.length) {
        try {
          value = structuredClone(body);
        } catch {
          throw usageError('body-invalid', 'the body must be JSON-serializable');
        }
        for (const bf of bodyFiles) {
          const file = path.resolve(cwd, bf.file);
          const bytes = upload(file);
          const encoded = bytes.toString('base64');
          placeBodyFile(value, bf.at, bf.as === 'data-uri' ? `data:${mimeFor(file)};base64,${encoded}` : encoded);
          sent.push({ name: 'upload', file, hash: hashBytes(bytes, file), bytes: bytes.length });
        }
      }
      try {
        text = JSON.stringify(value);
      } catch {
        text = undefined;
      }
      if (typeof text !== 'string') throw usageError('body-invalid', 'the body must be JSON-serializable');
      json = value;
      // the whole body goes to the provenance record, which makes it safe to commit (provenance.mts recordSummary keeps
      // a base64 or data: field as its size and sha256)
      if (sent.length) return { body: text, contentType: contentType || 'application/json', json, model: modelOf(json), summary: { body: json }, uploads: sent };
    }
    // the whole body goes to the provenance record, which makes it safe to commit (provenance.mts recordSummary)
    return { body: text, contentType: contentType || 'application/json', json, model: modelOf(json), summary: { body: json } };
  }

  if (hasFile) {
    const file = path.resolve(cwd, dataFile);
    const bytes = upload(file);
    const type = contentType || mimeFor(file);
    const summary = { file: path.basename(file), bytes: bytes.length };
    // A JSON data file (the way a long body gets past the command line) is recorded like --body: its whole body (the
    // record keeps a base64 or data: field as its size and sha256), its model and, for pricing, the text it sends.
    const json = jsonDataFile(type, bytes);
    // the retry fingerprint also has the upload's sha256 (another file of the same name and size is another request);
    // the summary the ledger and the provenance record keep does not
    const fingerprint = { ...summary, sha256: sha256Of(bytes) };
    // the file a receipt lists as the call's input, hashed from the bytes sent
    const uploads: Upload[] = [{ name: 'dataFile', file, hash: hashBytes(bytes, file), bytes: bytes.length }];
    if (json !== undefined) return { body: bytes, contentType: type, json, model: modelOf(json), summary: { ...summary, body: json }, fingerprint: { ...fingerprint, body: json }, uploads };
    return { body: bytes, contentType: type, summary, fingerprint, uploads };
  }

  if (contentType || userHeaderNames.has('content-type')) throw usageError('body-invalid', '--form sets its own multipart content type', 'drop --content-type / the content-type header');
  const fd = new FormData();
  const fields: Record<string, string> = {};
  const texts: Record<string, string> = {};
  const formParts = []; // every part in order: its field name and, for an upload, its file name
  const sent: Upload[] = []; // the files a receipt lists as the call's inputs, in order
  for (const [k, v] of formPairs) {
    if (v.startsWith('@')) {
      const file = path.resolve(cwd, v.slice(1));
      const bytes = upload(file);
      fd.append(k, new Blob([bytes], { type: mimeFor(file) }), path.basename(file));
      fields[k] = `@${path.basename(file)}`;
      formParts.push({ name: k, filename: path.basename(file), bytes });
      sent.push({ name: 'upload', file, hash: hashBytes(bytes, file), bytes: bytes.length });
    } else {
      fd.append(k, v);
      // every text field whole (the prompt is what makes an asset again); the record makes it safe to commit
      fields[k] = v;
      if (!Object.hasOwn(texts, k)) texts[k] = v;
      formParts.push({ name: k, value: v });
    }
  }
  const uploads = formParts.filter((p) => p.bytes).map((p) => ({ name: p.name, file: p.filename, bytes: p.bytes!.length, sha256: sha256Of(p.bytes!) })); // the filter keeps parts with bytes
  return { body: fd, summary: { form: fields }, model: modelOf(texts), formParts, fingerprint: { form: fields, uploads }, uploads: sent };
}

/** A file a call uploaded (`--data-file`, `--form k=@file`, a body file): the receipt's input name, its path, content hash and raw size. */
type Upload = { name: 'dataFile' | 'upload'; file: string; hash: string; bytes: number };
/**
 * A file inside a JSON body (an operation's image as base64 or a data URI): its place in the body (object keys and
 * array indexes; the place holds null until the file is read), the file, and how its bytes are written there.
 */
export type BodyFile = { at: Array<string | number>; file: string; as: 'base64' | 'data-uri' };

/** Put a body file's text at its place: the place must exist in the body and hold null (the caller's placeholder). */
function placeBodyFile(body: unknown, at: Array<string | number>, text: string) {
  const bad = () => usageError('body-invalid', 'a body file\'s place is not a null value in the body');
  if (!at.length) throw bad();
  let cur: unknown = body;
  for (const key of at.slice(0, -1)) {
    cur = Array.isArray(cur) && typeof key === 'number' ? cur[key] : isRecord(cur) && typeof key === 'string' && Object.hasOwn(cur, key) ? cur[key] : undefined;
    if (cur === undefined) throw bad();
  }
  const last = at[at.length - 1];
  if (Array.isArray(cur) && typeof last === 'number' && last >= 0 && last < cur.length && cur[last] === null) cur[last] = text;
  else if (isRecord(cur) && typeof last === 'string' && Object.hasOwn(cur, last) && cur[last] === null) cur[last] = text;
  else throw bad();
}
type Payload = ReturnType<typeof requestBody>;
type PathGuard = ReturnType<typeof pathGuard>;
type OutFile = { file: string; real: string; inside: boolean };
type HostOk = (host: string, port: string | null, secure: boolean) => boolean;
type UrlRefusal = { host: string; text?: undefined } | { text: string; host?: undefined };
type ParsedJson = { complex?: boolean; value?: unknown } | null;
type ReadableBody = { kind: 'none' | 'parts' | 'media' } | { kind: 'json' | 'form'; text: string; parseJson: () => ParsedJson; complex: () => CliError };

/** An upload's content hash, for the retry fingerprint (retry-guard.mts requestFingerprint). */
const sha256Of = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

// ------------------------------------------------------------------------------- card endpoint restrictions

/**
 * For a card with `auth.denyParams` the broker sends only bodies whose every parameter name it can see: JSON, form
 * encoding, the multipart it builds itself from `--form`, or a media file whose first bytes match its declared type.
 * Anything else is refused.
 */
const DENY_JSON_MAX = 64 * 1024 * 1024;
const DENY_FORM_MAX = 8 * 1024 * 1024;
/** Deepest JSON nesting, and most structural tokens (`{ [ , :` outside strings), a checked JSON body may have. */
const DENY_JSON_DEPTH = 512;
const DENY_JSON_TOKENS = 1_000_000;
/** A form, query or `--form` name: these characters only (no `%`, space, `;`, `=`, quote, `*` or control character). */
const PLAIN_NAME_RE = /^[A-Za-z0-9_.\-[\]]+$/;
/** A control character, refused in JSON keys. */
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f]/;
/** An upload's file name may not hold what a multipart parser could read as another parameter. */
const BAD_FILENAME_RE = /[\u0000-\u001f\u007f-\u009f";\\=%]/;
const UTF8 = new TextDecoder('utf-8', { fatal: true });

const ascii = (s: string) => Buffer.from(s, 'latin1');
const at = (bytes: Buffer, offset: number, sig: Buffer) => bytes.length >= offset + sig.length && bytes.subarray(offset, offset + sig.length).equals(sig);
/** Known media signatures: a body sent unparsed must start like its declared type (or, as octet-stream, like any of them). */
const MAGIC: Readonly<Record<string, (b: Buffer) => boolean>> = Object.freeze({
  png: (b: Buffer) => at(b, 0, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  jpeg: (b: Buffer) => at(b, 0, Buffer.from([0xff, 0xd8, 0xff])),
  gif: (b: Buffer) => at(b, 0, ascii('GIF87a')) || at(b, 0, ascii('GIF89a')),
  webp: (b: Buffer) => at(b, 0, ascii('RIFF')) && at(b, 8, ascii('WEBP')),
  wav: (b: Buffer) => at(b, 0, ascii('RIFF')) && at(b, 8, ascii('WAVE')),
  // ID3, or an MPEG audio Layer III frame sync (11 bits set, layer bits 01): never FF FE, the UTF-16LE byte order mark
  mp3: (b: Buffer) => at(b, 0, ascii('ID3')) || (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) === 0x02),
  ogg: (b: Buffer) => at(b, 0, ascii('OggS')),
  flac: (b: Buffer) => at(b, 0, ascii('fLaC')),
  // an ftyp box first: a small big-endian size (its top two bytes 0, so no text such as `["abftyp"…` matches), then ftyp
  mp4: (b: Buffer) => at(b, 0, Buffer.from([0, 0])) && at(b, 4, ascii('ftyp')),
  glb: (b: Buffer) => at(b, 0, ascii('glTF')),
  zip: (b: Buffer) => at(b, 0, Buffer.from([0x50, 0x4b, 0x03, 0x04])),
});
/** The signatures each media type may carry. */
const MEDIA_MAGIC: Readonly<Record<string, string[]>> = Object.freeze({
  'image/png': ['png'],
  'image/apng': ['png'],
  'image/jpeg': ['jpeg'],
  'image/jpg': ['jpeg'],
  'image/pjpeg': ['jpeg'],
  'image/gif': ['gif'],
  'image/webp': ['webp'],
  'audio/wav': ['wav'],
  'audio/wave': ['wav'],
  'audio/x-wav': ['wav'],
  'audio/vnd.wave': ['wav'],
  'audio/mpeg': ['mp3'],
  'audio/mp3': ['mp3'],
  'audio/ogg': ['ogg'],
  'video/ogg': ['ogg'],
  'application/ogg': ['ogg'],
  'audio/flac': ['flac'],
  'audio/x-flac': ['flac'],
  'video/mp4': ['mp4'],
  'audio/mp4': ['mp4'],
  'audio/m4a': ['mp4'],
  'audio/x-m4a': ['mp4'],
  'video/quicktime': ['mp4'],
  'model/gltf-binary': ['glb'],
  'application/zip': ['zip'],
  'application/x-zip-compressed': ['zip'],
  'application/octet-stream': Object.keys(MAGIC),
});

const paramCheckFailed = (id: string, why: string, fix: string) => brokerError('param-check-failed', `provider card "${id}" forbids some request parameters, and ${why}, so nothing was sent`, { fix });

/**
 * A name reduced to what parsers agree on: lower-case, letters and digits only (`Web-Hook`, `web_hook`, `webHook`: webhook).
 * No NFKC or full case folding (dotless ı, long ſ, fullwidth letters): no known vendor normalizes key names that way.
 */
const canon = (s: unknown) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

/** The denied name a key is, or has as a segment split at brackets and dots, compared in canonical form; or null. */
function deniedName(key: unknown, names: ReadonlySet<string>) {
  const k = String(key);
  for (const part of /[[\].]/.test(k) ? [k, ...k.split(/[[\].]/).filter(Boolean)] : [k]) if (names.has(canon(part))) return part;
  return null;
}

/** Percent-decoding the way form parsers do it: `+` is a space, `%XX` runs are UTF-8 (invalid bytes become U+FFFD). */
function formDecode(s: string) {
  return s.replace(/\+/g, ' ').replace(/(?:%[0-9A-Fa-f]{2})+/g, (run: string) => Buffer.from(run.replace(/%/g, ''), 'hex').toString('utf8'));
}

/**
 * Each key of form-encoded text, lazily (no list is built), split at `&` and, as some parsers also do, at `;`: calls
 * `visit(decodedKey)` and stops at the first truthy return, which it returns.
 */
function eachFormKey(text: string, visit: (key: string) => unknown) {
  let start = 0;
  while (start <= text.length) {
    let end = start;
    while (end < text.length && text[end] !== '&' && text[end] !== ';') end++;
    const seg = text.slice(start, end);
    if (seg) {
      const eq = seg.indexOf('=');
      const hit = visit(formDecode(eq < 0 ? seg : seg.slice(0, eq)));
      if (hit) return hit;
    }
    start = end + 1;
  }
  return null;
}

/**
 * One linear scan of a JSON text (outside strings): the deepest nesting and the number of structural tokens
 * (`{ [ , :`). Stops as soon as either passes its limit.
 */
function jsonShape(text: string) {
  let depth = 0;
  let maxDepth = 0;
  let tokens = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (c === 92) i++; // backslash: skip the escaped character
      else if (c === 34) inString = false;
    } else if (c === 34) inString = true;
    else if (c === 123 || c === 91) {
      tokens++;
      if (++depth > maxDepth) maxDepth = depth;
    } else if (c === 125 || c === 93) depth--;
    else if (c === 44 || c === 58) tokens++;
    if (maxDepth > DENY_JSON_DEPTH || tokens > DENY_JSON_TOKENS) break;
  }
  return { maxDepth, tokens };
}

/**
 * The first key of a parsed JSON value (any depth, through arrays) that is a denied name, checked as it is reached;
 * a key holding a control character is refused (`onBadKey`).
 */
function deniedJsonKey(value: unknown, names: ReadonlySet<string>, onBadKey: (key: string) => void) {
  const stack = [value];
  while (stack.length) {
    const v = stack.pop();
    if (Array.isArray(v)) {
      for (const x of v) if (x && typeof x === 'object') stack.push(x);
    } else if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) {
        const hit = deniedName(k, names);
        if (hit !== null) return hit;
        if (CONTROL_RE.test(k)) onBadKey(k);
        const x = (v as Record<string, unknown>)[k]; // an object (tested above), read by its own key
        if (x && typeof x === 'object') stack.push(x);
      }
    }
  }
  return null;
}

/** `{ type, charsets }` of a Content-Type value (`type` lower-cased `type/subtype`, or null when malformed). */
function parseContentType(value: unknown) {
  const [head, ...params] = String(value).split(';');
  const type = head.trim().toLowerCase();
  const charsets = [];
  for (const p of params) {
    const m = /^\s*charset\s*=\s*"?([^";]*)"?\s*$/i.exec(p);
    if (m) charsets.push(m[1].trim().toLowerCase());
  }
  return { type: /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(type) ? type : null, charsets };
}

/** Strict UTF-8 text of a body (no BOM, no NUL), or null. */
function strictUtf8(bytes: Buffer) {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return null;
  if (bytes.includes(0)) return null;
  try {
    return UTF8.decode(bytes);
  } catch {
    return null;
  }
}

/**
 * `auth.denyParams`: the parameter names a card forbids. A denied name is refused (`param-denied`) as a query key, a
 * header name, a `--form` field or a body key, also as a bracket or dot segment (`input[webhook]`, `input.webhook`), and
 * compared in canonical form (lower-case letters and digits: `Web_Hook` is `webhook`). A request the broker cannot
 * fully read is refused (`param-check-failed`). A body needs a non-empty Content-Type (the broker sets one from the body
 * when none is given), and only these go:
 *   - JSON (`application/json` or any `+json`): strict UTF-8 (no BOM, no NUL), at most 64 MiB, 512 levels and 1,000,000
 *     structural tokens, strict JSON; every key at any depth is checked, and a key with a control character is refused;
 *   - `application/x-www-form-urlencoded`: strict UTF-8, at most 8 MiB; every key, and the JSON keys too when the text
 *     is also strict JSON;
 *   - multipart only as PixelRiver builds it from `--form` (field names and upload file names are checked);
 *   - a media file (`image/*`, `audio/*`, `video/*`, `model/*`, zip, octet-stream) whose first bytes match a known
 *     signature for its type (PNG, JPEG, GIF, WebP, WAV, MP3, OGG, FLAC, MP4/MOV/M4A, GLB, ZIP), sent unparsed.
 * A `Content-Encoding` header, a charset other than utf-8 and any other type are refused. Form, query and `--form` names
 * must be plain (`[A-Za-z0-9_.-[]]`): no `%` left after decoding, no space, `;`, `=`, quote, `*` or control character.
 */
function denyParamsGate(card: LoadedCard, names: ReadonlySet<string>, { url, extra, payload }: { url: URL; extra: string[][]; payload: Payload }) {
  const id = oneLine(card.id);
  const refuse = (name: unknown, where: string) =>
    brokerError('param-denied', `provider card "${id}" forbids the parameter "${oneLine(name).slice(0, 100)}" (${where}), so nothing was sent`, {
      fix: 'drop that parameter: the card forbids it because it could make the vendor send data to an arbitrary address (such as a webhook or callback URL); poll for the result instead',
    });
  const notPlain = (where: string) => paramCheckFailed(id, `a name ${where} is not a plain parameter name`, 'use names made of letters, digits, _ . - [ and ] only');
  /** Check names in order: a denied one is refused at once; a name that is not plain is refused after all are seen. */
  const checkNames = (each: (visit: (key: string) => void) => unknown, where: string) => {
    let bad = false;
    each((k) => {
      const hit = deniedName(k, names);
      if (hit !== null) throw refuse(hit, where);
      if (!PLAIN_NAME_RE.test(k)) bad = true;
    });
    return bad;
  };

  // query keys and header names
  if (checkNames((visit) => eachFormKey(url.search.slice(1), (k) => void visit(k)), 'in the query')) throw notPlain('in the query');
  for (const [k] of extra) {
    const hit = deniedName(k, names);
    if (hit !== null) throw refuse(hit, 'as a header');
  }
  const body = readableBody({ extra, payload }, (why: string, fix: string) => paramCheckFailed(id, why, fix));

  // the body: --form multipart, built by PixelRiver
  if (body.kind === 'parts') {
    // readableBody gives kind 'parts' only when payload.formParts is an array
    if (checkNames((visit) => payload.formParts!.forEach((p) => visit(p.name)), 'as a form field')) throw notPlain('as a form field');
    const file = payload.formParts!.find((p) => typeof p.filename === 'string' && BAD_FILENAME_RE.test(p.filename));
    if (file) throw paramCheckFailed(id, `the upload file name ${JSON.stringify(oneLine(file.filename).slice(0, 80))} holds a quote, ;, =, %, \\ or a control character`, 'rename the file to letters, digits, spaces, _ . and -');
    return;
  }
  if (body.kind !== 'json' && body.kind !== 'form') return; // no body, or a real media file sent as it is
  const badKey = (k: string) => {
    throw paramCheckFailed(id, `a JSON key holds a control character (${JSON.stringify(oneLine(k).slice(0, 60))})`, 'use plain JSON keys');
  };
  if (body.kind === 'json') {
    const parsed = body.parseJson();
    if (!parsed) throw paramCheckFailed(id, 'its JSON body does not parse as strict JSON', 'send valid JSON');
    if (parsed.complex) throw body.complex();
    const hit = deniedJsonKey(parsed.value, names, badKey);
    if (hit !== null) throw refuse(hit, 'in the JSON body');
    return;
  }
  const notPlainForm = checkNames((visit) => eachFormKey(body.text, (k) => void visit(k)), 'in the form-encoded body');
  const asJson = body.parseJson();
  if (asJson?.complex) throw body.complex();
  if (asJson) {
    const hit = deniedJsonKey(asJson.value, names, badKey);
    if (hit !== null) throw refuse(hit, 'in the form-encoded body read as JSON');
  }
  if (notPlainForm) throw notPlain('in the form-encoded body');
}

/**
 * The request body as the broker can fully read it, or a refusal built by `fail(why, fix)`. The shapes that go:
 *   - `{ kind: 'none' }`: no body;
 *   - `{ kind: 'parts' }`: multipart built by PixelRiver from `--form` (`payload.formParts`);
 *   - `{ kind: 'media' }`: a media file whose first bytes match a known signature for its declared type, sent unparsed;
 *   - `{ kind: 'json' | 'form', text, parseJson, complex }`: strict UTF-8 JSON (`application/json`, `+json`; 64 MiB) or
 *     form encoding (8 MiB); `parseJson()` gives `{ value }`, `{ complex: true }` (deeper than 512 levels or more than
 *     1,000,000 structural tokens) or null (not JSON), and `complex()` the refusal for a body too complex to check.
 * Refused: a Content-Encoding header, an empty or malformed Content-Type (a user header wins, as on the wire), a charset
 * other than utf-8, raw multipart, any other type, an oversized body, and a body that is not strict UTF-8.
 */
function readableBody({ extra, payload }: { extra: string[][]; payload: Payload }, fail: (why: string, fix: string) => CliError): ReadableBody {
  if (extra.some(([k]) => k.toLowerCase() === 'content-encoding')) {
    throw fail('the request sets Content-Encoding (a compressed body cannot be checked)', 'drop the Content-Encoding header and send the body uncompressed');
  }
  if (Array.isArray(payload.formParts)) return { kind: 'parts' };
  if (payload.body === undefined || payload.body === null) return { kind: 'none' };

  // its Content-Type: a user header wins (as on the wire); it must be present and not empty
  const userTypes = extra.filter(([k]) => k.toLowerCase() === 'content-type').map(([, v]) => v);
  const declared = userTypes.length ? userTypes.at(-1) : payload.contentType;
  if (typeof declared !== 'string' || !declared.trim()) {
    throw fail('the body has no Content-Type (some servers read such a body as form data)', 'send the body with a plain Content-Type such as application/json');
  }
  const { type, charsets } = parseContentType(declared);
  if (!type) throw fail('its Content-Type is not a valid media type', 'send a JSON, form-encoded or media body with a plain Content-Type');
  if (charsets.some((c) => c !== 'utf-8')) {
    throw fail(`the body declares charset=${oneLine(charsets.find((c) => c !== 'utf-8')).slice(0, 40)}`, 'send the body as UTF-8 (drop the charset parameter or use charset=utf-8)');
  }
  const bytes = Buffer.isBuffer(payload.body) ? payload.body : Buffer.from(String(payload.body), 'utf8');
  const isJson = type === 'application/json' || type.endsWith('+json');
  const isForm = type === 'application/x-www-form-urlencoded';
  if (!isJson && !isForm) {
    const [major] = type.split('/');
    const media = Object.hasOwn(MEDIA_MAGIC, type) ? MEDIA_MAGIC[type] : null;
    if (media && media.some((sig) => MAGIC[sig](bytes))) return { kind: 'media' }; // a real media file: sent as it is
    if (media || ['image', 'audio', 'video', 'model'].includes(major)) {
      throw fail(`its ${oneLine(type).slice(0, 80)} body does not start like a ${type === 'application/octet-stream' ? 'known media file' : 'file of that type'}`, 'send a real PNG, JPEG, GIF, WebP, WAV, MP3, OGG, FLAC, MP4/MOV/M4A, GLB or ZIP file with its own type, or send JSON as application/json');
    }
    const fix = type.startsWith('multipart/')
      ? 'pass the fields with --form (PixelRiver builds the multipart body and checks its field names)'
      : 'send JSON, form encoding, --form fields, or a media file (PNG, JPEG, GIF, WebP, WAV, MP3, OGG, FLAC, MP4, GLB or ZIP)';
    throw fail(`its body type ${oneLine(type).slice(0, 80)} cannot be checked`, fix);
  }
  const max = isForm ? DENY_FORM_MAX : DENY_JSON_MAX;
  if (bytes.length > max) {
    throw fail(`its ${isForm ? 'form-encoded' : 'JSON'} body is larger than ${formatBytes(max)}`, 'send a smaller body, or a large file as its media type');
  }
  const text = strictUtf8(bytes);
  if (text === null) throw fail('its body is not strict UTF-8 (a BOM, a NUL byte or an invalid sequence)', 'send the body as plain UTF-8 without a byte order mark');
  /** The parsed JSON of `text`, `{ complex }` when it is too deep or too large to check, or null when it is not JSON. */
  const parseJson = () => {
    const shape = jsonShape(text);
    if (shape.maxDepth > DENY_JSON_DEPTH || shape.tokens > DENY_JSON_TOKENS) return { complex: true };
    try {
      return { value: JSON.parse(text) };
    } catch {
      return null;
    }
  };
  const complex = () => fail(`its JSON is nested deeper than ${DENY_JSON_DEPTH} levels or has more than ${DENY_JSON_TOKENS.toLocaleString('en-US')} structural tokens`, 'body too complex to check: send a smaller, flatter body');
  return { kind: isJson ? 'json' : 'form', text, parseJson, complex };
}

// ------------------------------------------------------------------------- gateway: outside URLs in a request

/** What the gateway says when a request names an outside address. */
const URL_FIX = 'send media inline as a base64 data URL; the gateway does not let vendors fetch outside addresses';
/**
 * Hosts whose URLs are identifiers, never fetched for the caller and never attacker-controlled: JSON Schema `$schema`
 * values (as in OpenAI structured outputs) and XML and SVG namespaces (`xmlns`). Matched exactly; the gateway lets them
 * through on every card. Fixed in code: a card cannot add to it. (Not purl.org: anyone can register a PURL there, and
 * it redirects.)
 */
const IDENTIFIER_HOSTS = Object.freeze(new Set(['json-schema.org', 'www.w3.org', 'w3.org']));
/** The other way on when the gateway cannot read a body: the same call outside the sandbox. */
const GATEWAY_OUTSIDE_FIX = 'or run the command outside the sandbox (pixelriver http from a shell with network access, with the approval of the user), where the gateway does not check bodies';
const urlCheckFailed = (id: string, why: string, fix: string) => brokerError('url-check-failed', `the PixelRiver gateway checks requests to provider card "${id}" for outside URLs, and ${why}, so nothing was sent`, { fix });
/** At most this many decoding passes (percent-encoding inside percent-encoding) per string. */
const MAX_DECODE_PASSES = 3;
/** A character that may stand right before a URL's scheme: anything but a scheme character (`xhttps:` starts no URL). */
const SCHEME_CHAR_RE = /[A-Za-z0-9+.-]/;
/** The only characters a plain URL's host may have (ASCII letters, digits, dots and hyphens). */
const PLAIN_HOST_CHAR_RE = /[A-Za-z0-9.-]/;
const MAX_HOST_CHARS = 253;
const MAX_PORT_DIGITS = 5;
/**
 * What may end a plain URL's host (or port): an ASCII space, `/`, `?`, `#`, or the end of the string. Not tab, line
 * feed or carriage return: URL parsers delete those, which would glue the next text onto the host.
 */
const PLAIN_URL_END_RE = /[ /?#]/;
/** Ignored between a scheme's letters for detection only (so `h\tttps:` is still a scheme): tab, LF, CR, format characters. */
const IGNORED_IN_SCHEME_RE = /^[\t\n\r\p{Cf}]$/u;
/** A base64 data URL up to its comma (bounded parts, so a match attempt is short): its payload may hold `//`. */
const DATA_URL_RE = /data:[a-z0-9!#$&^_.+-]{1,127}\/[a-z0-9!#$&^_.+-]{1,127}(?:;[a-z0-9!#$&^_.+-]{1,127}=[a-z0-9!#$&^_.+-]{1,127}){0,8};base64,/iy;
const BASE64_CHAR_RE = /[A-Za-z0-9+/=]/;
/** A whole value that is base64 (raw image data, as some APIs take it): it may hold `//` and is no URL. */
const WHOLE_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/** Percent-decoding, leniently: `%XX` runs as UTF-8 (invalid bytes become U+FFFD); `+` is left alone. */
const percentDecode = (s: string) => s.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run: string) => Buffer.from(run.replace(/%/g, ''), 'hex').toString('utf8'));
/** JavaScript-style escapes a later parser could decode (`h`, `\u{68}`, `\x68`). */
const unescapeJs = (s: string) =>
  s.replace(/\\u\{([0-9A-Fa-f]{1,6})\}|\\u([0-9A-Fa-f]{4})|\\x([0-9A-Fa-f]{2})/g, (m: string, cp: string | undefined, u: string | undefined, x: string) => {
    const n = parseInt(cp ?? u ?? x, 16);
    return n <= 0x10ffff ? String.fromCodePoint(n) : m;
  });

/** The forms of a string a vendor might read a URL in: as it is, percent-decoded (repeatedly), and with escapes decoded. */
function urlReadings(s: string) {
  const out = new Set([s]);
  for (const start of [s, /\\[ux]/i.test(s) ? unescapeJs(s) : null]) {
    if (start === null) continue;
    out.add(start);
    let cur = start;
    for (let i = 0; i < MAX_DECODE_PASSES && /%[0-9A-Fa-f]{2}/.test(cur); i++) {
      cur = percentDecode(cur);
      out.add(cur);
    }
  }
  return out;
}

/** The UTF-16 length of an ignored-in-scheme character at `j`, or 0. */
function ignoredAt(s: string, j: number) {
  const cp = s.codePointAt(j);
  if (cp === undefined) return 0;
  const ch = String.fromCodePoint(cp);
  return IGNORED_IN_SCHEME_RE.test(ch) ? ch.length : 0;
}

/**
 * `{ colon, inserted, secure }` when `http:` or `https:` (any case) starts at `i`, or null. For detection, tab, LF, CR
 * and format characters between the letters and before the colon are skipped; `inserted` says some were.
 */
function schemeAt(s: string, i: number) {
  let j = i + 1;
  let inserted = false;
  const skip = () => {
    for (let k = ignoredAt(s, j); k > 0; k = ignoredAt(s, j)) {
      j += k;
      inserted = true;
    }
  };
  for (const want of 'ttp') {
    skip();
    if ((s[j] ?? '').toLowerCase() !== want) return null;
    j++;
  }
  skip();
  let secure = false;
  if (s[j] === 's' || s[j] === 'S') {
    secure = true;
    j++;
    skip();
  }
  return s[j] === ':' ? { colon: j, inserted, secure } : null;
}

/** A refusal for URL-like text at `i` that is not written as a plain URL. */
const notPlainAt = (s: string, i: number): UrlRefusal => ({ text: oneLine(s.slice(i, i + 80)) });

/**
 * Is the scheme at `i` the start of a plain URL to an allowed host? Plain: nothing before it but a non-scheme character,
 * exactly `http://` or `https://` (any case, nothing inserted), a host of `[A-Za-z0-9.-]{1,253}`, an optional `:port`, and
 * then the end, `/`, `?`, `#`, or an ASCII space with no `@` after it before the next `/ ? # \` (a parser would read the
 * text before such an `@` as user info). Returns null (allowed), `{ host }` (plain, outside host) or `{ text }` (not plain).
 * Each check is bounded (253 host characters, 5 port digits); the `@` look-ahead stops at the next URL's `//`.
 */
function plainUrlAt(s: string, i: number, scheme: NonNullable<ReturnType<typeof schemeAt>>, hostOk: HostOk): UrlRefusal | null {
  const n = s.length;
  if (scheme.inserted || (i > 0 && SCHEME_CHAR_RE.test(s[i - 1]))) return notPlainAt(s, i);
  let j = scheme.colon + 1;
  if (s[j] !== '/' || s[j + 1] !== '/') return notPlainAt(s, i);
  j += 2;
  const hostStart = j;
  while (j < n && j - hostStart <= MAX_HOST_CHARS && PLAIN_HOST_CHAR_RE.test(s[j])) j++;
  const host = s.slice(hostStart, j);
  if (host === '' || host.length > MAX_HOST_CHARS) return notPlainAt(s, i);
  let port = null;
  if (s[j] === ':') {
    const portStart = ++j;
    while (j < n && j - portStart <= MAX_PORT_DIGITS && s[j] >= '0' && s[j] <= '9') j++;
    port = s.slice(portStart, j);
    if (port === '' || port.length > MAX_PORT_DIGITS || Number(port) > 65535) return notPlainAt(s, i);
  }
  if (j < n && !PLAIN_URL_END_RE.test(s[j])) return notPlainAt(s, i);
  if (s[j] === ' ') {
    for (let k = j + 1; k < n && !/[/?#\\]/.test(s[k]); k++) if (s[k] === '@') return notPlainAt(s, i);
  }
  return hostOk(host, port, scheme.secure) ? null : { host: `${host}${port === null ? '' : `:${port}`}` };
}

/**
 * The first URL-like spot in `s` that is not a plain URL to an allowed host, or null. One linear pass: the candidates
 * are every `//`, `\\`, `/\` and `\/`, and every `http:` / `https:` (any case; tab, LF, CR and format characters between
 * the letters still count). A scheme must start a plain URL (`plainUrlAt`) to an allowed host, and a slash pair passes
 * only as the `//` of such a URL. The base64 payload of a `data:...;base64,` URL, and a whole value that is base64, are
 * not candidates. Returns `{ host }` (a plain URL to an outside host) or `{ text }` (URL-like text that is not plain).
 */
function plainUrlRefusal(s: unknown, hostOk: HostOk) {
  if (typeof s !== 'string' || s === '') return null;
  if (WHOLE_BASE64_RE.test(s) && !s.startsWith('//')) return null;
  const n = s.length;
  let covered = -1; // where the `//` of the last allowed plain URL sits
  for (let i = 0; i < n; i++) {
    const c = s[i];
    if (c === 'd' || c === 'D') {
      DATA_URL_RE.lastIndex = i;
      const m = DATA_URL_RE.exec(s);
      if (m) {
        let j = i + m[0].length;
        while (j < n && BASE64_CHAR_RE.test(s[j])) j++;
        // a scheme glued to the end of the payload (`...;base64,QUFhttps:`) is still checked
        i = s[j] === ':' ? Math.max(i + m[0].length, j - 5) - 1 : j - 1;
      }
    } else if (c === 'h' || c === 'H') {
      const scheme = schemeAt(s, i);
      if (scheme) {
        const bad = plainUrlAt(s, i, scheme, hostOk);
        if (bad !== null) return bad;
        covered = scheme.colon + 1;
        i = scheme.colon;
      }
    } else if ((c === '/' || c === '\\') && (s[i + 1] === '/' || s[i + 1] === '\\')) {
      if (i !== covered) return notPlainAt(s, i);
      i++;
    }
  }
  return null;
}

/** The first refusal (`plainUrlRefusal`) in any reading of `s` (`urlReadings`), or null. */
function urlRefusal(s: unknown, hostOk: HostOk) {
  if (typeof s !== 'string' || s === '') return null;
  for (const reading of urlReadings(s)) {
    const bad = plainUrlRefusal(reading, hostOk);
    if (bad !== null) return bad;
  }
  return null;
}

/**
 * `(host, port, secure) => boolean` for a card: the host (lower-cased, one trailing dot dropped) and port must equal one
 * of the card's `apiHosts` or `downloadHosts`, or an identifier host. An entry with a port matches that port only; one
 * without matches the scheme's default port (443 or 80).
 */
function plainHostMatcher(card: Record<string, unknown>): HostOk {
  const auth: Record<string, unknown> = isRecord(card.auth) ? card.auth : {};
  const entries = [...(Array.isArray(auth.apiHosts) ? auth.apiHosts : []), ...(Array.isArray(auth.downloadHosts) ? auth.downloadHosts : []), ...IDENTIFIER_HOSTS]
    .filter((e) => typeof e === 'string')
    .map((e) => {
      const m = /^(.*?)(?::(\d{1,5}))?$/.exec(e.toLowerCase());
      // it matches any entry without a line terminator: a loaded card's host entries pass HOST_ENTRY_RE
      // (cards.mts:56, checked at cards.mts:425), and IDENTIFIER_HOSTS (http.mts:1019) hold none
      return { host: m![1], port: m![2] === undefined ? null : Number(m![2]) };
    });
  return (host: string, port: string | null, secure: boolean) => {
    const h = host.toLowerCase().replace(/\.$/, '');
    const def = secure ? 443 : 80;
    const p = port === null ? def : Number(port);
    return entries.some((e) => e.host === h && (e.port ?? def) === p);
  };
}

/**
 * For tests: the gateway's verdict on one string for a card: null (it may go), `{ host }` (a plain URL to an outside
 * host) or `{ text }` (URL-like text that is not a plain URL).
 */
export function gatewayUrlRefusal(text: string, card: Record<string, any>) {
  return urlRefusal(text, plainHostMatcher(card));
}

/** Each key and value of form-encoded text (split at `&` and `;`, form-decoded), lazily: stops at a truthy return. */
function eachFormPair(text: string, visit: (s: string) => unknown) {
  let start = 0;
  while (start <= text.length) {
    let end = start;
    while (end < text.length && text[end] !== '&' && text[end] !== ';') end++;
    const seg = text.slice(start, end);
    if (seg) {
      const eq = seg.indexOf('=');
      const hit = visit(formDecode(eq < 0 ? seg : seg.slice(0, eq))) || (eq >= 0 && visit(formDecode(seg.slice(eq + 1))));
      if (hit) return hit;
    }
    start = end + 1;
  }
  return null;
}

/** Calls `visit(string)` on every key and string value of a parsed JSON value (any depth). */
function eachJsonString(value: unknown, visit: (s: string) => void) {
  const stack = [value];
  while (stack.length) {
    const v = stack.pop();
    if (typeof v === 'string') visit(v);
    else if (Array.isArray(v)) {
      for (const x of v) stack.push(x);
    } else if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) {
        visit(k);
        stack.push((v as Record<string, unknown>)[k]); // an object (tested above), read by its own key
      }
    }
  }
}


/** Does `bytes` start like any known media file (the signatures `MAGIC` knows)? */
const isKnownMedia = (bytes: Buffer) => Object.values(MAGIC).some((sig) => sig(bytes));

/**
 * Gateway mode only (`requireApproved`, set by the MCP gateway): a vendor must not be asked to fetch an outside
 * address, which would carry data out of the agent's sandbox. The request path, every query key and value, every key
 * and string value of a JSON or form-encoded body (any depth; the form text read as JSON too), and the text fields and
 * uploads of `--form` are scanned (`urlRefusal`). It is a positive allowlist: every URL-like spot must be a plain
 * `http(s)://host[:port]` URL whose host is one of the card's `apiHosts` or `downloadHosts`, or a fixed identifier host
 * (`IDENTIFIER_HOSTS`); anything else URL-like is refused (`url-not-allowed`). The scan is linear in the text. A body the
 * broker cannot fully read (see `readableBody`) is refused (`url-check-failed`, whose fix says what goes and that the
 * same call can run outside the sandbox); a media file whose first bytes match its type goes unscanned, and an upload
 * that is not a known media file must be UTF-8 text (its JSON or JSON Lines values are scanned, else the text). Header
 * values are not read.
 */
function outsideUrlGate(card: LoadedCard, { url, extra, payload }: { url: URL; extra: string[][]; payload: Payload }) {
  const id = oneLine(card.id);
  const hostOk = plainHostMatcher(card);
  const refuse = (bad: UrlRefusal, where: string) =>
    bad.host !== undefined
      ? brokerError('url-not-allowed', `the request names the outside address ${oneLine(bad.host).slice(0, 100)} (${where}), which is not a host of provider card "${id}"; through the PixelRiver gateway a vendor may not fetch outside addresses, so nothing was sent`, { fix: URL_FIX })
      : brokerError('url-not-allowed', `the request holds URL-like text ${JSON.stringify(bad.text)} (${where}) that is not a plain http(s)://host URL to a host of provider card "${id}"; through the PixelRiver gateway only plain URLs to the card's hosts may appear, so nothing was sent`, { fix: URL_FIX });
  const check = (s: unknown, where: string) => {
    const bad = urlRefusal(s, hostOk);
    if (bad !== null) throw refuse(bad, where);
  };
  /** A text upload: the values of a JSON document or of JSON Lines (escaped slashes decode first), else the text. */
  const checkText = (text: string, where: string) => {
    const parse = (t: string) => {
      try {
        return jsonShape(t).maxDepth <= DENY_JSON_DEPTH ? { value: JSON.parse(t) } : null;
      } catch {
        return null;
      }
    };
    const whole = parse(text);
    if (whole) return eachJsonString(whole.value, (s) => check(s, where));
    const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
    const docs = lines.length > 1 ? lines.map(parse) : [];
    if (docs.length > 0 && docs.every(Boolean)) return docs.forEach((d) => eachJsonString(d!.value, (s) => check(s, where))); // every(Boolean): no null doc
    return check(text, where);
  };
  check(percentDecode(url.pathname), 'in the request path');
  eachFormPair(url.search.slice(1), (s) => void check(s, 'in the query'));

  const body = readableBody({ extra, payload }, (why: string, fix: string) => urlCheckFailed(id, why, `${fix}; ${GATEWAY_OUTSIDE_FIX}`));
  if (body.kind === 'parts') {
    // readableBody gives kind 'parts' only when payload.formParts is an array
    for (const part of payload.formParts!) {
      check(part.name, 'as a form field name');
      if (typeof part.value === 'string') check(part.value, `in the form field ${oneLine(part.name).slice(0, 60)}`);
      if (!Buffer.isBuffer(part.bytes) || isKnownMedia(part.bytes)) continue; // a real media file goes as it is
      const text = strictUtf8(part.bytes);
      const where = `in the upload ${oneLine(part.filename ?? part.name).slice(0, 80)}`;
      if (text === null) throw urlCheckFailed(id, `the upload ${oneLine(part.filename ?? part.name).slice(0, 80)} is neither a known media file nor UTF-8 text`, `send JSON, or use --form with a media file (PNG, JPEG, GIF, WebP, WAV, MP3, OGG, FLAC, MP4, GLB or ZIP) or UTF-8 text; ${GATEWAY_OUTSIDE_FIX}`);
      checkText(text, where);
    }
    return;
  }
  if (body.kind !== 'json' && body.kind !== 'form') return;
  const parsed = body.parseJson();
  if (parsed?.complex) throw body.complex();
  if (body.kind === 'json') {
    if (!parsed) throw urlCheckFailed(id, 'its JSON body does not parse as strict JSON', 'send valid JSON');
    eachJsonString(parsed.value, (s) => check(s, 'in the JSON body'));
    return;
  }
  eachFormPair(body.text, (s) => void check(s, 'in the form-encoded body'));
  if (parsed) eachJsonString(parsed.value, (s) => check(s, 'in the form-encoded body read as JSON'));
}

/**
 * The card's endpoint restrictions, checked before the key is read: `auth.denyParams` (`denyParamsGate`) and
 * `auth.pathAllow`: a request to an apiHost (and, when the call polls, the poll's GET) must match an entry
 * (`endpoint-not-allowed`). Downloads from downloadHosts are not restricted.
 */
function endpointGate(card: LoadedCard, { method, url, role, extra, payload, polls }: { method: string; url: URL; role: string; extra: string[][]; payload: Payload; polls: boolean }) {
  const auth: Record<string, unknown> = isRecord(card.auth) ? card.auth : {};
  const id = oneLine(card.id);
  if (Array.isArray(auth.denyParams) && auth.denyParams.length) {
    const names = new Set(auth.denyParams.filter(isNonEmpty).map(canon).filter(Boolean));
    denyParamsGate(card, names, { url, extra, payload });
  }
  if (role === 'api' && Array.isArray(auth.pathAllow)) {
    const checks = [method, ...(polls ? [method === 'HEAD' ? 'HEAD' : 'GET'] : [])];
    for (const m of new Set(checks)) {
      if (!pathAllowed(auth.pathAllow, m, url.pathname)) {
        throw brokerError('endpoint-not-allowed', `provider card "${id}" does not allow ${m} ${oneLine(url.pathname).slice(0, 200)}${m !== method ? ' (the poll of this call)' : ''}, so nothing was sent`, {
          fix: `the card allows only these endpoints: ${auth.pathAllow.map((e) => oneLine(e)).join(', ')}; another endpoint needs a card change, approved again`,
        });
      }
    }
  }
}

// ------------------------------------------------------------------------------------------ redaction

/** Parsed JSON with every string (keys too) passed through `redact`. Keys stay own properties (`__proto__` included). */
function redactJson(value: unknown, redact: Redact, depth: number = 0): unknown {
  if (typeof value === 'string') return redact(value);
  if (value === null || typeof value !== 'object') return value;
  if (depth >= MAX_JSON_DEPTH) return '[too deep]';
  if (Array.isArray(value)) return value.map((v) => redactJson(v, redact, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [redact(k), redactJson(v, redact, depth + 1)]));
}

/**
 * What the call's redactor masks (with the sk- backstop): the called credential's values, and the base64 forms of the
 * rendered headers that carry them (`keyHeaders`: base64 of `Bearer <key>` does not hold base64 of the key). Another
 * stored key is not masked in the answer: a vendor can only echo a key it was sent, and the broker sends only this
 * credential.
 */
function secretsFor(cred: { name: string; values: Record<string, string> } | null, keyHeaders: string[] = []): Array<{ name: string; value: string; forms?: string[] }> {
  if (!cred) return [];
  const fields = Object.keys(cred.values);
  const out: Array<{ name: string; value: string; forms?: string[] }> = fields.map((f) => ({ name: fields.length === 1 ? cred.name : `${cred.name}.${f}`, value: cred.values[f] }));
  for (const value of new Set(keyHeaders)) {
    if (fields.some((f) => cred.values[f] === value)) continue; // the header is the bare value: already covered
    const bytes = Buffer.from(value, 'utf8');
    out.push({ name: cred.name, value, forms: [bytes.toString('base64'), bytes.toString('base64url')] });
  }
  return out;
}

/**
 * A vendor body for an error message, ≤ 2000 chars on one line. JSON is redacted on the parsed value first
 * (so escaped forms are caught); then the text is normalized (invisible characters replaced, never deleted)
 * and only then redacted again, so a key split by an invisible character can never be rejoined after redaction.
 */
function errorSnippet(text: unknown, contentType: string | null | undefined, redact: Redact) {
  let s = String(text ?? '');
  if (/json/i.test(contentType ?? '')) {
    try {
      s = JSON.stringify(redactJson(JSON.parse(s), redact));
    } catch {
      // not JSON after all: plain text below
    }
  }
  return redact(oneLine(redact(s))).slice(0, MAX_SNIPPET);
}

// ------------------------------------------------------------------------------------------ files

/** The real path (symlinks and junctions resolved), or null when it cannot be resolved (missing). */
function realOrNull(p: string) {
  try {
    return realpathSync.native(p);
  } catch {
    try {
      return realpathSync(p);
    } catch {
      return null;
    }
  }
}
const caseFold = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
/** True when `child` is `parent` or lies under it (both absolute; case-insensitive on Windows). */
function within(child: string, parent: string) {
  const rel = path.relative(caseFold(parent), caseFold(child));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/**
 * On win32, a UNC path (`\\server\share`, `//server/share`) or a device path (`\\?\…`, `\\.\…`). These must
 * never reach an fs call from a path a caller supplied: `existsSync`/`realpathSync` on `\\server\share` opens
 * an SMB connection, so the containment check has to refuse them lexically, before any fs call.
 */
function isUncOrDevice(p: unknown) {
  if (process.platform !== 'win32') return false;
  return /^[\\/]{2}/.test(String(p));
}

/**
 * Where the broker may read uploads (`--data-file`, `--form k=@path`) and write `--out` files:
 *   - a LEXICAL check first, before any fs call: on win32 a UNC or device path is refused (so an fs call never
 *     opens a network share), and, unless `allowOutside`, a path that lexically escapes the project is refused;
 *   - then by REAL path (symlinks and junctions resolved, so a linked directory cannot lead elsewhere): never
 *     inside the PixelRiver home (credentials, approvals, cards), never the test keystore file, and, unless
 *     `allowOutside`, only inside the project root;
 *   - `denyOutSegments` (any path segment, folded on win32) are refused for `write` on both the lexical and the
 *     real path, so a write can never land in `.git`, `.codex`, a host config dir, etc. (the gateway sets them).
 * `read(file)` needs an existing file. `write(file)` checks the file's real path when it exists and the real
 * path of its nearest existing ancestor plus the rest. Both take an absolute path and return the real path, or
 * throw `path-not-allowed` (or `file-unreadable` for a missing upload).
 */
export function pathGuard({ projectRoot, home, env = process.env, allowOutside = false, denyOutSegments = [], platform = process.platform }: { projectRoot?: string | null; home?: string; env?: Record<string, string | undefined>; allowOutside?: boolean; denyOutSegments?: readonly string[]; platform?: string }) {
  const homeReal = isNonEmpty(home) ? (realOrNull(home) ?? path.resolve(home)) : null;
  let keystore = null;
  try {
    keystore = testKeystoreFile(env);
  } catch {
    keystore = null; // a malformed test spec fails in the keystore itself
  }
  const keystoreReal = keystore ? (realOrNull(keystore) ?? path.resolve(keystore)) : null;
  const rootReal = isNonEmpty(projectRoot) ? (realOrNull(projectRoot) ?? path.resolve(projectRoot)) : null;
  const rootLex = isNonEmpty(projectRoot) ? path.resolve(projectRoot) : null;
  // Denied segments are matched case-insensitively on win32 AND darwin (both default to case-insensitive file
  // systems, so `.GIT` and `.git` are the same directory there).
  const foldSeg = platform === 'win32' || platform === 'darwin' ? (s: string) => s.toLowerCase() : (s: string) => s;
  const deny = new Set((Array.isArray(denyOutSegments) ? denyOutSegments : []).map((s) => foldSeg(String(s))));
  const deniedSegment = (p: unknown) => (deny.size ? String(p).split(/[\\/]+/).filter(Boolean).map(foldSeg).find((s) => deny.has(s)) : undefined);

  /**
   * Refuse before touching the filesystem (so no fs call ever opens a network share): a UNC or device path on
   * win32, a path that lexically escapes the project when not `allowOutside`, and a denied segment for a write.
   * The authoritative PixelRiver-home and realpath checks still run afterwards in `check`.
   */
  const lexicalCheck = (file: string, shown: string, verb: string) => {
    if (isUncOrDevice(file)) {
      throw brokerError('path-not-allowed', `${shown} is a UNC or device path, which pixelriver http does not ${verb}`, { fix: 'use a path inside the project (a normal drive path)' });
    }
    const lex = path.resolve(file);
    if (!allowOutside && !(rootLex && within(lex, rootLex))) {
      throw brokerError('path-not-allowed', rootLex ? `${shown} is outside the project, so pixelriver http does not ${verb} it` : `not in a PixelRiver project, so pixelriver http does not ${verb} ${shown}`, {
        fix: rootLex ? 'use a path inside the project, or pass --allow-outside' : 'run it inside a PixelRiver project (pixelriver init), or pass --allow-outside',
      });
    }
    if (verb === 'write') {
      const seg = deniedSegment(lex);
      if (seg) throw brokerError('path-not-allowed', `${shown} is in a "${seg}" directory, which pixelriver http must not write to`, { fix: 'write to an asset path, not a tooling or VCS directory' });
    }
  };

  /**
   * On win32, walk the project-relative components of `file` from the real project root and refuse before
   * `realpathSync` touches it if any existing component is a symbolic link whose target is UNC/device (realpath
   * would then open the share). Only the components below the project root are inspected; the root itself was
   * resolved when the guard was built.
   */
  const assertNoUncLink = (file: string, shown: string, verb: string) => {
    if (process.platform !== 'win32' || !rootLex) return;
    const rel = path.relative(rootLex, path.resolve(file));
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return; // not below the project (allowOutside): leave to realpath
    let current = rootReal ?? rootLex;
    for (const seg of rel.split(path.sep).filter(Boolean)) {
      current = path.join(current, seg);
      let st;
      try {
        st = lstatSync(current);
      } catch (err) {
        if (errorCode(err) === 'ENOENT' || errorCode(err) === 'ENOTDIR') return; // the rest does not exist yet
        throw brokerError('path-not-allowed', `${shown} could not be inspected (${errorCode(err) || 'error'})`, { fix: 'check the path and its permissions' });
      }
      if (st.isSymbolicLink()) {
        let target = '';
        try {
          target = readlinkSync(current);
        } catch {
          target = '';
        }
        if (isUncOrDevice(target)) {
          throw brokerError('path-not-allowed', `${shown} goes through a link to a UNC or device path, which pixelriver http does not ${verb}`, { fix: 'use a path inside the project (no links to network shares)' });
        }
      }
    }
  };

  const check = (real: string, shown: string, verb: string) => {
    if ((homeReal && within(real, homeReal)) || (keystoreReal && caseFold(real) === caseFold(keystoreReal))) {
      throw brokerError('path-not-allowed', `${shown} is in the PixelRiver home, where credentials live, so pixelriver http does not ${verb} it`, { fix: 'use a file inside the project' });
    }
    if (!allowOutside && !(rootReal && within(real, rootReal))) {
      throw brokerError('path-not-allowed', rootReal ? `${shown} is outside the project (symlinks and junctions resolved), so pixelriver http does not ${verb} it` : `not in a PixelRiver project, so pixelriver http does not ${verb} ${shown}`, {
        fix: rootReal ? 'use a path inside the project, or pass --allow-outside' : 'run it inside a PixelRiver project (pixelriver init), or pass --allow-outside',
      });
    }
    if (verb === 'write') {
      const seg = deniedSegment(real);
      if (seg) throw brokerError('path-not-allowed', `${shown} resolves into a "${seg}" directory, which pixelriver http must not write to`, { fix: 'write to an asset path, not a tooling or VCS directory' });
    }
    return real;
  };
  return {
    rootReal,
    read(file: string) {
      const shown = oneLine(file);
      lexicalCheck(file, shown, 'read'); // before any fs call
      assertNoUncLink(file, shown, 'read'); // before realpath, so it never resolves through a link to a share
      const real = realOrNull(file);
      if (!real) throw brokerError('file-unreadable', `${shown} could not be read (not found)`, { fix: 'check the path (relative paths resolve against the current directory)' });
      return check(real, shown, 'read');
    },
    write(file: string) {
      const shown = oneLine(file);
      lexicalCheck(file, shown, 'write'); // before any fs call (existsSync on a UNC path opens a share)
      assertNoUncLink(file, shown, 'write'); // before realpath/existsSync walk through a link to a share
      const own = realOrNull(file); // an existing file, or the target of an existing link
      if (own) check(own, shown, 'write');
      let dir = path.dirname(file);
      const rest = [path.basename(file)];
      while (!existsSync(dir)) {
        const up = path.dirname(dir);
        if (up === dir) break;
        rest.unshift(path.basename(dir));
        dir = up;
      }
      return check(path.join(realOrNull(dir) ?? path.resolve(dir), ...rest), shown, 'write');
    },
  };
}

// ------------------------------------------------------------------------------------------ transport

async function discard(res: Response) {
  try {
    await res?.body?.cancel?.();
  } catch {
    // nothing to free
  }
}

/** The call stopped because the caller's own signal aborted (the gateway's notifications/cancelled), not its deadline. */
const cancelled = () => brokerError('aborted', 'the call was cancelled', { fix: 'start the request again if you still need it' });

/**
 * A failed request or body read as a broker error: aborted (the caller's `cancel` signal aborted), network-blocked
 * (Codex sandbox), timeout, or network-error.
 */
function transportError(err: unknown, { url, env, ms, redact, cancel = null }: { url?: URL; env: Env; ms: number; redact: Redact; cancel?: AbortSignal | null }) {
  if (err instanceof CliError) return err;
  if (cancel?.aborted) return cancelled();
  const blocked = networkBlocked(err, env, { url });
  if (blocked) return brokerError('network-blocked', redact(blocked.message), { fix: blocked.fix });
  if (field(err, 'name') === 'TimeoutError' || field(err, 'name') === 'AbortError') {
    return brokerError('timeout', `the call timed out after ${ms} ms (--timeout covers the whole call: redirects, polls and the body)`, {
      fix: 'pass a longer --timeout, or start the job and poll it with --until',
    });
  }
  const code = errorCodes(err)[0];
  const message = typeof errorMessage(err) === 'string' && errorMessage(err) ? errorMessage(err) : 'request failed';
  return brokerError('network-error', redact(oneLine(`network error reaching ${url?.host ?? 'the vendor'}: ${message}${code ? ` (${code})` : ''}`)).slice(0, MAX_SNIPPET), {
    fix: 'check the URL and the connection (pixelriver services status)',
    ...(code ? { errno: String(code).slice(0, 60) } : {}),
  });
}

/**
 * Send one request and follow redirects by hand: at most 5, only to download hosts, as bodiless GETs (HEAD
 * stays HEAD) without auth. Every hop uses the call's one `signal` (one deadline for the whole call), and
 * `onStatus` hears every status the vendor sent (so a refused redirect is still recorded). Returns the final
 * response and whether it carried the key.
 */
async function exchange({ fetchImpl, url, method, body, role, headersFor, downloadHosts, signal, cancel = null, timeoutMs, env, redact, onStatus }: { fetchImpl: typeof fetch; url: URL; method: string; body: BodyInit | undefined; role: string; headersFor: (hop: string, withBody?: boolean) => Headers; downloadHosts: unknown; signal: AbortSignal | undefined; cancel?: AbortSignal | null; timeoutMs: number; env: Env; redact: Redact; onStatus: (status: number) => void }) {
  let current = url;
  let hopMethod = method;
  let hopBody = body;
  let hop = role === 'api' ? 'api' : 'download';
  for (let redirects = 0; ; redirects++) {
    let res;
    try {
      res = await fetchImpl(current.href, { method: hopMethod, headers: headersFor(hop, hopBody !== undefined), body: hopBody, redirect: 'manual', signal });
    } catch (err) {
      throw transportError(err, { url: current, env, ms: timeoutMs, redact, cancel });
    }
    onStatus(res.status);
    const location = REDIRECTS.has(res.status) ? res.headers.get('location') : null;
    if (!location) return { res, url: current, keyed: hop === 'api' };
    await discard(res);
    if (redirects >= MAX_REDIRECTS) {
      throw brokerError('http-error', `stopped after ${MAX_REDIRECTS} redirects`, { status: res.status, fix: 'request the final URL directly' });
    }
    let next;
    try {
      next = safeRequestUrl(new URL(location, current).href, 'the redirect target');
    } catch {
      throw brokerError('host-not-allowed', 'the response redirected to a URL that is not https (or not valid), so it was not followed', { status: res.status, fix: 'redirects are followed only to the card\'s downloadHosts over https' });
    }
    if (!hostAllowed(next, downloadHosts) && next.origin === current.origin) {
      const target = redact(oneLine(`${next.pathname}${next.search}`)).slice(0, 300);
      throw brokerError('host-not-allowed', `the response redirected to ${target} on the same host, and redirects are followed only to the card's downloadHosts, so it was not followed`, {
        status: res.status,
        fix: `request ${target} directly`,
      });
    }
    if (!hostAllowed(next, downloadHosts)) {
      throw brokerError('host-not-allowed', redact(`the response redirected to host "${next.host}", which is not in the card's downloadHosts, so it was not followed`), {
        status: res.status,
        fix: `redirects are followed only to downloadHosts (${hostList(downloadHosts)}), never with auth; another host needs a card change, approved again`,
      });
    }
    current = next;
    hopMethod = method === 'HEAD' ? 'HEAD' : 'GET';
    hopBody = undefined;
    hop = 'redirect';
  }
}

/** Seconds from a Retry-After header (delta seconds or an HTTP date), else null. */
function retryAfterSeconds(value: unknown, nowMs: number) {
  if (!isNonEmpty(value)) return null;
  const v = value.trim();
  if (/^\d+$/.test(v)) return Number(v);
  const at = Date.parse(v);
  return Number.isNaN(at) ? null : Math.max(0, Math.ceil((at - nowMs) / 1000));
}

// ------------------------------------------------------------------------------------------ output

const contentTypeOf = (res: Response) => String(res.headers.get('content-type') ?? '').toLowerCase().trim();
/** The first content coding of an answer that fetch leaves encoded (one not in DECODED_CODINGS), else null. */
function undecodedCoding(res: Response) {
  const codings = String(res.headers.get('content-encoding') ?? '').toLowerCase().split(',').map((c) => c.trim());
  return codings.find((c) => c && !DECODED_CODINGS.has(c)) ?? null;
}
const isJsonType = (ct: string) => /^[a-z0-9.+-]+\/([a-z0-9.+-]+\+)?json(\s*;|$)/.test(ct);
const isTextual = (ct: string) => isJsonType(ct) || ct.startsWith('text/') || /^[a-z0-9.+-]+\/([a-z0-9.+-]+\+)?xml(\s*;|$)/.test(ct);

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}

const tooLarge = (maxBytes: number) => brokerError('too-large', `the response is larger than ${formatBytes(maxBytes)}, so nothing was written`, { fix: 'ask the API for a smaller result' });
const tooLargeInline = () => brokerError('too-large', `the response is larger than ${formatBytes(MAX_INLINE_BYTES)}`, { exit: 2, fix: 'pass --out <file> to stream it to a file' });

/**
 * The byte forms of the credential (`secretsFor`: raw value and every encoding the redactor knows), labelled by
 * credential. A value shorter than the redactor's minimum is skipped, as the redactor skips it (an encoding of a
 * short value, such as its base64, is long enough to match by chance and would refuse innocent files).
 */
function needlesFor(secrets: ReturnType<typeof secretsFor>) {
  return secrets.flatMap(({ name, value, forms }) => {
    if (typeof value !== 'string' || value.length < MIN_SECRET_LEN) return [];
    return (forms ?? encodings(value)).filter((form) => form.length >= MIN_SECRET_LEN).map((form) => ({ bytes: Buffer.from(form, 'utf8'), label: name }));
  });
}

/** The label of the first needle found in `buf`, else null. */
function findNeedle(buf: Buffer, needles: ReturnType<typeof needlesFor>) {
  for (const n of needles) if (buf.indexOf(n.bytes) !== -1) return n.label;
  return null;
}

type InlineOpts = { sniffJson?: boolean; url: URL; env: Env; ms: number; redact: Redact; cancel?: AbortSignal | null };
function readInline(res: Response, opts: InlineOpts & { sniffJson?: false }): Promise<string>;
function readInline(res: Response, opts: InlineOpts): Promise<string | null>;
/**
 * Read a JSON or text body inline, bounded (a bigger one needs --out). With `sniffJson` (no content type) a
 * body whose first non-blank character is not `{` or `[` is not read further: null.
 */
async function readInline(res: Response, { sniffJson = false, url, env, ms, redact, cancel = null }: InlineOpts): Promise<string | null> {
  try {
    if (!sniffJson) {
      const read = await readCapped(res, MAX_INLINE_BYTES);
      if (read.over) throw tooLargeInline();
      return read.text;
    }
    const reader = res.body?.getReader?.();
    if (!reader) return '';
    const decoder = new TextDecoder();
    let text = '';
    let bytes = 0;
    let decided = false;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_INLINE_BYTES) {
        await reader.cancel().catch(() => {});
        throw tooLargeInline();
      }
      text += decoder.decode(value, { stream: true });
      if (!decided) {
        const start = text.trimStart();
        if (start || bytes > 4096) {
          decided = true;
          if (start[0] !== '{' && start[0] !== '[') {
            await reader.cancel().catch(() => {});
            return null;
          }
        }
      }
    }
    return text + decoder.decode();
  } catch (err) {
    throw transportError(err, { url, env, ms, redact, cancel });
  }
}

/**
 * Write a response body to `file` (a temp file next to it, then a rename), capped at `maxBytes`. The raw
 * bytes are scanned for every form of the credential (raw value and encodings) as they stream. Then:
 *   - nothing found and nothing to fix: the body lands byte for byte;
 *   - a JSON body (any or no content type, up to 32 MiB) holding a credential form, or an escaped form only
 *     visible on the parsed value: the JSON redacted by `redactBody` (the credential's forms only, no `sk-`
 *     backstop, so a value such as a font id `sk-modernist` stays as the vendor sent it) is written instead;
 *   - a credential form in anything else: nothing is written (`secret-in-response`, naming the credential).
 * `redact` (with the backstop) is for messages.
 *
 * The request may have taken minutes, so `guard` is asked again right before the directory is made, right
 * before the temp file is created and right before the result is moved into place; the temp file's real
 * directory must be the one the guard just approved. A directory swapped for a link (to the PixelRiver home, say)
 * during the call is therefore refused (`path-not-allowed`) and nothing is written through it. `inspect(tmpFile,
 * { json })` (the PIXELRIVER_IMAGE_SCOPE check, `scopeInspector`) runs on the whole body before anything is moved into place;
 * when it throws, nothing is written.
 * @returns `json`: the parsed body (unredacted) when it was JSON
 */
async function writeOut(res: Response, file: string, { ct, needles, redact, redactBody = redact, maxBytes, url, env, ms, cancel = null, guard, inspect = null, shown = file }: { ct: string; needles: ReturnType<typeof needlesFor>; redact: Redact; redactBody?: Redact; maxBytes: number; url: URL; env: Env; ms: number; cancel?: AbortSignal | null; guard: PathGuard; inspect?: ((tmpFile: string, opts: { json: unknown }) => void) | null; shown?: string }): Promise<{ bytes: number; json: any }> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await discard(res);
    throw tooLarge(maxBytes);
  }
  // `shown` is the --out the user named, when `file` is the answer staged beside it (`stagedAnswer`)
  const unwritable = (err: unknown) => brokerError('file-unwritable', `${oneLine(shown)} could not be written (${errorCode(err) || 'error'})`, { fix: 'pass an --out path in a writable directory' });
  const dir = path.dirname(file);
  const tmpFile = path.join(dir, `.${path.basename(file)}.${randomBytes(4).toString('hex')}.part`);
  const removeTmp = () => {
    try {
      rmSync(tmpFile, { force: true });
    } catch {
      // best effort
    }
  };
  let fd: number | undefined;
  let approved: string;
  try {
    guard.write(file);
    mkdirSync(dir, { recursive: true });
    approved = path.dirname(guard.write(file));
    fd = openSync(tmpFile, 'wx');
    const actual = realOrNull(tmpFile);
    if (!actual || caseFold(path.dirname(actual)) !== caseFold(approved)) {
      closeSync(fd);
      fd = undefined;
      removeTmp();
      throw brokerError('path-not-allowed', `the --out directory changed during the call (${oneLine(dir)} no longer leads where it did), so nothing was written`, {
        fix: 'do not move or relink the output directory while pixelriver http runs',
      });
    }
  } catch (err) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // already closed
      }
      removeTmp();
    }
    await discard(res);
    if (err instanceof CliError) throw err;
    throw unwritable(err);
  }
  const edge = needles.length ? Math.max(...needles.map((n) => n.bytes.length)) - 1 : 0;
  let received = 0;
  let tail = Buffer.alloc(0);
  let hit: string | null = null;
  const scanner = new Transform({
    transform(chunk, _encoding, done) {
      received += chunk.length;
      if (received > maxBytes) return done(tooLarge(maxBytes));
      if (!hit && edge > 0) {
        // whole needles inside this chunk, then needles across the boundary with the previous chunk
        hit = findNeedle(chunk, needles) ?? (tail.length ? findNeedle(Buffer.concat([tail, chunk.subarray(0, edge)]), needles) : null);
        const joined = chunk.length >= edge ? chunk : Buffer.concat([tail, chunk]);
        tail = Buffer.from(joined.subarray(Math.max(0, joined.length - edge)));
      }
      done(null, chunk);
    },
  });
  let source;
  try {
    // Node's fetch and Response bodies are node:stream/web ReadableStreams; the DOM lib types them as its own
    source = res.body ? Readable.fromWeb(res.body as import('node:stream/web').ReadableStream) : Readable.from([]);
  } catch (err) {
    // Not a readable body (Readable.fromWeb throws at once, e.g. for a locked stream): nothing owns the
    // descriptor yet, so close it here, or it leaks for the life of a long-running process (the gateway).
    try {
      closeSync(fd);
    } catch {
      // already closed
    }
    removeTmp();
    await discard(res);
    throw transportError(err, { url, env, ms, redact, cancel });
  }
  try {
    // The stream writes through the descriptor opened (and checked) above, never by path again; from here the
    // write stream owns it (autoClose: it is closed when the pipeline ends or fails).
    await pipeline(source, scanner, createWriteStream(tmpFile, { fd }));
  } catch (err) {
    removeTmp();
    if (err instanceof CliError) throw err;
    if (err && (field(err, 'syscall') || field(err, 'path'))) throw unwritable(err);
    throw transportError(err, { url, env, ms, redact, cancel });
  }
  try {
    let json;
    let parsed = false;
    if ((hit || isJsonType(ct) || !ct) && received <= MAX_INLINE_BYTES) {
      try {
        json = JSON.parse(readFileSync(tmpFile, 'utf8'));
        parsed = true;
      } catch {
        parsed = false;
      }
    }
    const refuse = (label: string) =>
      brokerError('secret-in-response', `the response holds the ${label} credential (in some encoding) and is not JSON that can be redacted, so nothing was written`, {
        fix: 'do not ask the API to echo the key; repeat the request without that',
      });
    /** Right before anything is moved into place: still allowed, and still the directory the temp file is in. */
    const recheck = () => {
      const allowed = path.dirname(guard.write(file));
      const here = realOrNull(dir);
      if (caseFold(allowed) !== caseFold(approved) || !here || caseFold(here) !== caseFold(approved)) {
        throw brokerError('path-not-allowed', `the --out directory changed during the call (${oneLine(dir)} no longer leads where it did), so nothing was written`, {
          fix: 'do not move or relink the output directory while pixelriver http runs',
        });
      }
    };
    if (inspect) inspect(tmpFile, { json: parsed ? json : undefined });
    if (hit && !parsed) throw refuse(hit);
    if (parsed) {
      const clean = redactJson(json, redactBody);
      const text = JSON.stringify(clean, null, 2) + '\n';
      if (hit || `${JSON.stringify(json, null, 2)}\n` !== text) {
        const left = findNeedle(Buffer.from(text, 'utf8'), needles);
        if (left) throw refuse(left);
        // Rewrite the already-verified temp file (in the approved directory) with the redacted JSON and rename
        // THAT into place, instead of re-resolving `file` by name through writeJsonAtomic (which could create a
        // temp in a directory swapped during the call).
        writeFileSync(tmpFile, text);
        recheck();
        renameWithRetry(tmpFile, file);
        return { bytes: statSync(file).size, json };
      }
    }
    recheck();
    renameWithRetry(tmpFile, file);
    return { bytes: statSync(file).size, json: parsed ? json : undefined };
  } catch (err) {
    removeTmp();
    if (err instanceof CliError) throw err;
    throw unwritable(err);
  }
}

/** An --out path for an image: the answer lands beside it and moves in only as an image, decoded from JSON when one holds it (`settleImageOut`). */
const IMAGE_OUT_RE = /\.(png|webp|jpe?g|gif)$/i;

/** PIXELRIVER_IMAGE_SCOPE=targets: only target frames and drafts may be generated (`pixelriver image` reads the same variable). */
const imageScopeTargets = (env: Env | undefined) => String(env?.PIXELRIVER_IMAGE_SCOPE ?? '').trim().toLowerCase() === 'targets';

/**
 * A target frame or a draft: under the project's `.pixelriver/` or `pixelriver/wiki/art/targets/`. The folder names
 * are matched case-insensitively only where the file system is (win32, darwin): on Linux `.PixelRiver/` is another folder.
 */
export function targetOrDraft(file: string, projectRoot: string | null | undefined, platform: string = process.platform) {
  if (!isNonEmpty(projectRoot)) return false;
  const fold = platform === 'win32' || platform === 'darwin' ? (s: string) => s.toLowerCase() : (s: string) => s;
  const rel = fold(path.relative(path.resolve(projectRoot), path.resolve(file)).split(path.sep).join('/'));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false;
  return rel.startsWith('.pixelriver/') || rel.startsWith('pixelriver/wiki/art/targets/');
}

/**
 * An --out that is a target frame or a draft by the path as given AND by its real path (`out.real`, against the
 * project's real root): a junction or link under .pixelriver/ that leads into public/ is not a draft.
 */
function outTargetOrDraft(out: OutFile | null, projectRoot: string | null | undefined, rootReal: string | null | undefined) {
  if (!out || !targetOrDraft(out.file, projectRoot)) return false;
  return !isNonEmpty(out.real) || targetOrDraft(out.real, rootReal ?? projectRoot);
}

/**
 * A request path as a server may route it, for the image-scope gate: percent-escapes decoded, lowercase, empty and
 * `.` segments dropped, `..` applied (`/V1//images/generation%73/` → `/v1/images/generations`).
 */
function scopePath(pathname: unknown) {
  const out: string[] = [];
  for (const raw of String(pathname).split('/')) {
    let seg = raw;
    try {
      seg = decodeURIComponent(raw);
    } catch {
      // a bad escape stays as it is
    }
    for (const s of seg.toLowerCase().split('/')) {
      if (s === '' || s === '.') continue;
      if (s === '..') out.pop();
      else out.push(s);
    }
  }
  return `/${out.join('/')}`;
}

/**
 * The image-scope gate's endpoint match: like `endpointMatches`, but on normalized paths (`scopePath`) and by prefix,
 * so a trailing slash, another case, a percent-escape or a sub-path of an image endpoint is still that endpoint.
 */
function scopeEndpointMatches(endpoints: unknown, method: string, pathname: string) {
  if (!Array.isArray(endpoints)) return false;
  const p = scopePath(pathname);
  return endpoints.some((e) => {
    const m = typeof e === 'string' ? /^([A-Z]+)\s+(\/\S*)$/.exec(e.trim()) : null;
    if (!m || m[1] !== method) return false;
    const base = scopePath(m[2].endsWith('*') ? m[2].slice(0, -1) : m[2]);
    return p === base || p.startsWith(base === '/' ? '/' : base);
  });
}

/** Kinds of a card that only hands out existing assets (never makes one). */
const LIBRARY_KINDS = new Set(['asset-library', 'font-icon']);
/**
 * A library card: shipped or approved by the user, and every capability hands out existing assets (Kenney, Poly Haven,
 * ambientCG, Iconify…). Under PIXELRIVER_IMAGE_SCOPE=targets a plain GET/HEAD download from it may write an image into the
 * game; any other card (a generator, a model API, a 3D or audio vendor, an unreviewed card) may not.
 */
function libraryCard(card: LoadedCard) {
  const caps = (Array.isArray(card?.capabilities) ? card.capabilities : []).filter(isRecord);
  return card?.review === 'approved' && caps.length > 0 && caps.every((c) => LIBRARY_KINDS.has(String(c.kind ?? '')));
}

/**
 * Does a JSON request ask for an image as output: an `image_generation` tool, `partial_images`, or an IMAGE response
 * modality (`responseModalities`, `response_modalities`, `modalities`)? Images sent as input are not counted.
 */
export function namesImageOutput(value: unknown, depth: number = 0, seen: { n: number } = { n: 0 }): boolean {
  if (depth > 32 || ++seen.n > 50_000) return false;
  if (Array.isArray(value)) return value.some((v) => namesImageOutput(v, depth + 1, seen));
  if (!isRecord(value)) return false;
  for (const [k, v] of Object.entries(value)) {
    const key = k.toLowerCase();
    if (key === 'type' && v === 'image_generation') return true;
    if (key === 'partial_images' || key === 'partialimages') return true;
    if ((key === 'responsemodalities' || key === 'response_modalities' || key === 'modalities') && Array.isArray(v) && v.some((m) => typeof m === 'string' && m.toLowerCase() === 'image')) return true;
    if (namesImageOutput(v, depth + 1, seen)) return true;
  }
  return false;
}

/** A streamed answer was asked for: `"stream": true` in a JSON body, Gemini's `alt=sse` or `:streamGenerateContent`. */
function streamedRequest(payload: Payload, url: URL) {
  const json = payload?.json;
  if (isRecord(json) && (json.stream === true || json.stream === 'true')) return true;
  return url.searchParams.get('alt')?.toLowerCase() === 'sse' || /:streamgeneratecontent$/i.test(scopePath(url.pathname));
}

/**
 * Image data inside text (an event stream, plain text, JSON too large to parse, any vendor's shape): a `data:image/`
 * URL with base64, or a base64 run that starts at a word boundary like a PNG (`iVBORw0KGgo`), JPEG (`/9j/`), GIF
 * (`R0lGOD`) or WebP (`UklGR…WEBP`) and decodes to that format's first bytes. JSON's `\/` is read as `/`.
 */
export function textHoldsImage(text: unknown, { sse = true }: { sse?: boolean } = {}): boolean {
  if (typeof text !== 'string' || text.length < 32) return false;
  // JSON text: `\/` is `/`, and an escape such as `\n` before a base64 run is a boundary (base64 never holds a `\`)
  const t = text.includes('\\') ? text.replace(/\\\//g, '/').replace(/\\(?:[nrtbf"\\]|u[0-9a-fA-F]{4})/g, ' ') : text;
  if (/data:image\/[a-z0-9.+-]+;base64,\s*[A-Za-z0-9+/_-]{32}/i.test(t)) return true;
  const re = /(?<![A-Za-z0-9+/=_-])(?:iVBORw0KGgo|\/9j\/|_9j_|R0lGOD|UklGR)[A-Za-z0-9+/_-]{40}/g;
  for (let m = re.exec(t); m; m = re.exec(t)) {
    if (imageMagic(Buffer.from(m[0].slice(0, 16).replace(/-/g, '+').replace(/_/g, '/'), 'base64'))) return true;
  }
  // an event stream: each `data:` line is JSON in any vendor's shape (an inlineData part with an image mime type)
  if (sse && /(?:^|\n)data:/.test(t)) {
    for (const line of t.split(/\r?\n/)) {
      const m = /^data:\s?(.+)$/.exec(line);
      if (!m || m[1].length < 64) continue;
      try {
        if (holdsImage(JSON.parse(m[1]))) return true;
      } catch {
        // not JSON (or cut at a chunk boundary): the base64 scan above covers it
      }
    }
  }
  return false;
}

/** The first bytes of a file (up to `n`), or an empty buffer. */
function headOf(file: string, n: number) {
  let fd;
  try {
    fd = openSync(file, 'r');
    const buf = Buffer.alloc(n);
    return buf.subarray(0, readSync(fd, buf, 0, n, 0));
  } catch {
    return Buffer.alloc(0);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** `textHoldsImage` over a whole file, read in chunks (a body may be up to 1 GiB), each with the end of the last. */
function fileHoldsImageText(file: string) {
  const CHUNK = 4 * 1024 ** 2;
  const KEEP = 256;
  let fd;
  try {
    fd = openSync(file, 'r');
    const buf = Buffer.alloc(CHUNK);
    let carry = '';
    for (let pos = 0; ; ) {
      const n = readSync(fd, buf, 0, CHUNK, pos);
      if (n <= 0) return false;
      pos += n;
      const text = carry + buf.toString('latin1', 0, n);
      if (textHoldsImage(text)) return true;
      carry = text.slice(-KEEP);
    }
  } catch {
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/**
 * PIXELRIVER_IMAGE_SCOPE=targets, a body about to be written outside .pixelriver/ and pixelriver/wiki/art/targets/ (`writeOut`'s
 * `inspect`, before the file is moved into place): refused when it holds an image. A parsed JSON answer that holds one
 * (`holdsImage`) is refused from any card, as is an image/* body from a card that makes images. Unless the call is a
 * plain library download (GET/HEAD on a `libraryCard`), also refused: a body whose bytes start like a PNG, JPEG, GIF
 * or WebP or whose type is image/* (whatever the card, the content type or the --out name), and a text body (no NUL in
 * its first 4 KiB: an event stream, plain text, JSON too large to parse) that holds image data (`textHoldsImage`).
 */
function scopeInspector({ card, method, ct }: { card: LoadedCard; method: string; ct: string | null | undefined }) {
  const library = (method === 'GET' || method === 'HEAD') && libraryCard(card);
  const makesImages = (Array.isArray(card.capabilities) ? card.capabilities : []).some((c) => IMAGE_KIND_RE.test(String(c?.kind ?? '')));
  const imageType = /^image\//i.test(ct ?? '');
  return (tmpFile: string, { json }: { json: unknown }) => {
    if ((json !== undefined && holdsImage(json)) || (makesImages && imageType)) throw imageScopeError();
    if (library) return;
    const head = headOf(tmpFile, 4096);
    if (imageType || imageMagic(head)) throw imageScopeError();
    if (!head.includes(0) && fileHoldsImageText(tmpFile)) throw imageScopeError();
  };
}

/**
 * The first bytes of the image formats a generator returns: PNG, JPEG, GIF, WebP (RIFF…WEBP). Looser than MAGIC on
 * purpose (a 4-byte PNG start, any `GIF8`): the image-scope gate sees only a prefix (the first 18 bytes of a base64 run)
 * and refuses on doubt, where MAGIC decides what a body may be sent as.
 */
function imageMagic(bytes: Buffer) {
  const b = bytes;
  if (b.length >= 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return true;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return true;
  if (b.length >= 4 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return true;
  return b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP';
}

/**
 * Each string of a JSON answer, in document order, with the image mime type of the part it is the data of (an
 * `inlineData`/`inline_data` part: `mimeType`, `mime_type`, `media_type` or `contentType` image/*), until `visit` returns
 * true; a key `skip` names is not entered. The one walk `holdsImage` (the image-scope gate, which enters every key) and
 * `jsonImages` (--out, which skips the request an answer echoes) read an answer by.
 */
function someJsonString(value: unknown, visit: (s: string, mime: string | null) => boolean, skip: RegExp | null = null, depth: number = 0, seen: { n: number } = { n: 0 }): boolean {
  if (depth > 32 || ++seen.n > 200_000) return false;
  if (typeof value === 'string') return visit(value, null);
  if (Array.isArray(value)) return value.some((v) => someJsonString(v, visit, skip, depth + 1, seen));
  if (!isRecord(value)) return false;
  const mime = value.mimeType ?? value.mime_type ?? value.media_type ?? value.contentType;
  const data = value.data;
  const part = typeof mime === 'string' && /^image\//i.test(mime) && typeof data === 'string' && data.length > 64 ? { mime, data } : null;
  if (part && visit(part.data, part.mime)) return true;
  return Object.entries(value).some(([k, v]) => !(part && k === 'data') && !skip?.test(k) && someJsonString(v, visit, skip, depth + 1, seen));
}

/**
 * The keys under which an answer echoes the request it was made from (a Replicate prediction's and a Meshy task's
 * `input`, others' `inputs`, `request`, `params`, `parameters`): the input image is there, as a data URL or a link, and
 * is not what the call made.
 */
const ECHO_KEY_RE = /^(?:input|inputs|request|params|parameters)$/i;

/**
 * Does a JSON answer hold an image itself (not a link to one): a `data:image/` URL, an `inlineData`/`inline_data` part
 * with an image mime type, or a base64 string whose bytes start like a PNG, JPEG, GIF or WebP (also after a prefix such
 * as whitespace, `data: ` or another data URL type: `textHoldsImage`)? Any vendor's shape.
 */
function holdsImage(value: unknown): boolean {
  return someJsonString(value, (s, mime) => {
    if (mime !== null || /^\s*data:image\//i.test(s)) return true;
    if (s.length < 64) return false;
    if (/^[A-Za-z0-9+/_-]{24}/.test(s) && imageMagic(Buffer.from(s.slice(0, 24).replace(/-/g, '+').replace(/_/g, '/'), 'base64'))) return true;
    return textHoldsImage(s, { sse: false });
  });
}

/** Base64 (either alphabet, padded or not) as bytes, or null when the text is not base64. Whitespace is dropped. */
function base64Bytes(text: string) {
  const t = text.replace(/\s+/g, '');
  return t.length >= 8 && /^[A-Za-z0-9+/_-]+={0,2}$/.test(t) ? Buffer.from(t, 'base64') : null;
}

/** A base64 data URL anywhere in a string: its declared type and its payload. */
const IMAGE_DATA_URL_RE = /data:([a-z0-9.+-]+\/[a-z0-9.+-]+)?(?:;[^;,\s]*)*?;base64,\s*([A-Za-z0-9+/_=-]+)/i;
/** A base64 run that starts like a PNG, JPEG, GIF or WebP at a word boundary (as `textHoldsImage` finds one). */
const B64_IMAGE_RUN_RE = /(?<![A-Za-z0-9+/=_-])(?:iVBORw0KGgo|\/9j\/|_9j_|R0lGOD|UklGR)[A-Za-z0-9+/_-]{40,}={0,2}/;

/**
 * The image one string of a JSON answer holds, read as `holdsImage` reads it: the data of an image part (its declared
 * type), the whole string as base64, a data URL, or a base64 run that starts like an image; decoded, with the type it
 * declares (null when nothing declares one). Null when the string holds none of these.
 */
function imageInString(s: string, mime: string | null): { bytes: Buffer; declared: string | null } | null {
  const url = IMAGE_DATA_URL_RE.exec(s);
  if (mime !== null) {
    const bytes = base64Bytes(url ? url[2] : s);
    return bytes ? { bytes, declared: mime.toLowerCase() } : null;
  }
  if (s.length < 32) return null;
  const whole = base64Bytes(s);
  if (whole && imageMagic(whole)) return { bytes: whole, declared: null };
  const urlBytes = url ? base64Bytes(url[2]) : null;
  if (url && urlBytes) return { bytes: urlBytes, declared: url[1] ? url[1].toLowerCase() : null };
  const run = B64_IMAGE_RUN_RE.exec(s);
  const runBytes = run ? base64Bytes(run[0]) : null;
  return runBytes && imageMagic(runBytes) ? { bytes: runBytes, declared: null } : null;
}

/**
 * The images a JSON answer holds itself, in any vendor's shape (`holdsImage`'s reading: Gemini's inlineData parts,
 * OpenAI's data[].b64_json or a Responses result, a data URL, a bare base64 field), in order, outside the request it
 * echoes (ECHO_KEY_RE): `images` are the PNG, JPEG, WebP and GIF ones (by their bytes), `other` the declared types of
 * image data that is none of those.
 */
function jsonImages(json: unknown): { images: Array<{ bytes: Buffer; type: ImageType }>; other: string[] } {
  const images: Array<{ bytes: Buffer; type: ImageType }> = [];
  const other: string[] = [];
  someJsonString(json, (s, mime) => {
    const found = imageInString(s, mime);
    const type = found ? imageType(found.bytes) : null;
    // a data URL that is not base64 (`data:image/svg+xml,<svg…`) still names its type
    const declared = found ? found.declared : (/^\s*data:(image\/[a-z0-9.+-]+)/i.exec(s)?.[1]?.toLowerCase() ?? null);
    if (found && type) images.push({ bytes: found.bytes, type });
    else if (declared?.startsWith('image/')) other.push(declared);
    return false;
  }, ECHO_KEY_RE);
  return { images, other: [...new Set(other)] };
}

/**
 * The http(s) URLs in a JSON answer whose path ends like an image file (`…/out-0.webp?sig=…`), in order, outside the
 * request it echoes (ECHO_KEY_RE: an input image's link is not the result).
 */
function imageLinks(json: unknown): string[] {
  const links: string[] = [];
  someJsonString(json, (s) => {
    if (/^https?:\/\/\S+$/i.test(s)) {
      try {
        if (IMAGE_OUT_RE.test(new URL(s).pathname)) links.push(s);
      } catch {
        // not a URL after all
      }
    }
    return false;
  }, ECHO_KEY_RE);
  return links;
}

function imageScopeError({ why = '', fix }: { why?: string; fix?: string } = {}) {
  return brokerError('image-scope', `Asset generation is disabled in this environment (PIXELRIVER_IMAGE_SCOPE=targets): a generated image may go only to .pixelriver/ (drafts) or pixelriver/wiki/art/targets/, never into the game${why}. Build in-game art in code instead.`, {
    fix: fix ?? 'write the image to .pixelriver/drafts/images/ for a target frame (--out), or draw the game art in code; a call that makes no image names its capability with --capability',
  });
}
/** The image types an --out named as an image may hold: each with its MAGIC signature and the extension a file of it gets. */
const IMAGE_TYPES = Object.freeze([
  { type: 'image/png', magic: 'png', ext: '.png' },
  { type: 'image/jpeg', magic: 'jpeg', ext: '.jpg' },
  { type: 'image/webp', magic: 'webp', ext: '.webp' },
  { type: 'image/gif', magic: 'gif', ext: '.gif' },
] as const);
type ImageType = (typeof IMAGE_TYPES)[number];

/** The image type of some bytes by their signature (MAGIC: PNG, JPEG, WebP, GIF), or null. */
function imageType(b: Buffer): ImageType | null {
  return IMAGE_TYPES.find((t) => MAGIC[t.magic](b)) ?? null;
}

/** An SVG answer's type and the extension its file gets (it has no signature: its content type and an `<svg` element say it). */
const SVG_TYPE = Object.freeze({ type: 'image/svg+xml', ext: '.svg' });

/** `file` when its extension names the image type, else the same name with that type's extension (x.png → x.webp). */
function namedFor(file: string, type: { type: string; ext: string }) {
  if (mimeFor(file) === type.type) return file;
  const ext = path.extname(file);
  return `${file.slice(0, file.length - ext.length)}${type.ext}`;
}

/** Is anything (a file, a folder, a link, a dangling one too) at this path? */
function occupied(real: string) {
  try {
    lstatSync(real);
    return true;
  } catch {
    return false; // nothing there, or a folder that cannot be read: the rename then fails and says so
  }
}

/**
 * Where an image of `type` goes for the name `asked`: `asked` itself when its extension names the type; else the name
 * of its type (x.png → x.webp) while nothing is there, and when something is, `asked` with the type's extension added
 * (x.png.webp, then x.png.2.webp…). A file the user did not name is never replaced: `left` is the one that was there.
 */
function placeImage(asked: string, type: { type: string; ext: string }, guard: PathGuard): { file: string; left: string | null } {
  const named = namedFor(asked, type);
  if (named === asked) return { file: named, left: null };
  // a sibling is looked at in the approved directory of the asked name, never guarded as a write target itself: a link
  // there (to a share, or outside the project) is a name in the way, taken like any other file, not a refused call
  const dir = path.dirname(guard.write(asked));
  const taken = (name: string) => occupied(path.join(dir, path.basename(name)));
  if (!taken(named)) return { file: named, left: null };
  for (let n = 1; ; n += 1) {
    const file = `${asked}${n === 1 ? '' : `.${n}`}${type.ext}`;
    if (!taken(file)) return { file, left: named };
  }
}

/**
 * Where the answer to an image --out is written first: a hidden file beside it (`.x.png.<random>.answer`), moved into
 * place only once it holds an image (`settleImageOut`), so an answer with none never replaces a file already there.
 */
function stagedAnswer(file: string) {
  return path.join(path.dirname(file), `.${path.basename(file)}.${randomBytes(4).toString('hex')}.answer`);
}

/** out.png for one image; out-1.png, out-2.png… for several (as pixelriver image names them). */
function decodedNames(file: string, count: number) {
  if (count === 1) return [file];
  const ext = path.extname(file);
  const base = file.slice(0, -ext.length);
  return Array.from({ length: count }, (_, i) => `${base}-${i + 1}${ext}`);
}

/**
 * Write each decoded image as `file` names it (a temp file in the approved directory, then a rename), after the guard
 * approves its path again and its bytes hold no credential form: out.png, or out-1.png, out-2.png… for several, each
 * under its own type's extension when the name says another, never over a file already there (`placeImage`).
 * @returns the image files, in order: the name written, the name asked for, the image's type and the file left as it was
 */
function writeDecodedImages(file: string, images: Array<{ bytes: Buffer; type: ImageType }>, { guard, needles }: { guard: PathGuard; needles: ReturnType<typeof needlesFor> }) {
  const names = decodedNames(file, images.length);
  const written: Array<{ file: string; asked: string; type: ImageType; left: string | null }> = [];
  for (const [i, { bytes, type }] of images.entries()) {
    const hit = findNeedle(bytes, needles);
    if (hit) {
      throw brokerError('secret-in-response', `a decoded image holds the ${hit} credential (in some encoding), so it was not written`, { fix: 'do not ask the API to echo the key; repeat the request without that' });
    }
    const { file: target, left } = placeImage(names[i], type, guard);
    const real = guard.write(target);
    const tmp = path.join(path.dirname(real), `.${path.basename(target)}.${randomBytes(4).toString('hex')}.part`);
    try {
      writeFileSync(tmp, bytes, { flag: 'wx' });
      renameWithRetry(tmp, real);
    } catch (err) {
      try {
        rmSync(tmp, { force: true });
      } catch {
        // best effort
      }
      throw brokerError('file-unwritable', `${oneLine(target)} could not be written (${errorCode(err) || 'error'})`, { fix: 'pass an --out path in a writable directory' });
    }
    written.push({ file: target, asked: names[i], type, left });
  }
  return written;
}

/**
 * An --out named as an image (IMAGE_OUT_RE) holds an image, whatever the vendor answered. `staged` holds the answer as
 * `writeOut` wrote it (`stagedAnswer`: beside `file`, never at it), `json` the answer parsed (undefined when it was not
 * JSON or too large to parse). The staged answer is always moved or removed:
 *   - A JSON answer's own images (`jsonImages`: any vendor's shape, outside the request it echoes) are decoded into
 *     `file` (`writeDecodedImages`); image data of another type (an SVG data URL) is refused.
 *   - A binary image body is moved to `file`, under its own type's extension when the name says another (x.png →
 *     x.webp); an SVG body (its content type, an `<svg` element) to x.svg. A file already at that other name is left
 *     as it was, and the image goes beside `file` instead (x.png.webp: `placeImage`).
 *   - A binary body of no type PixelRiver reads by its bytes is moved to `file` as the vendor sent it when its content
 *     type says an image PixelRiver has no signature for (AVIF, BMP), with a warning naming that type; one that says
 *     PNG, JPEG, WebP or GIF without its signature is refused below (its type is false).
 *   - An answer that holds no image (a link to one, a job, an error, a page, a stream, bytes that say no image type) is
 *     kept beside `file` (x.png.json, x.png.txt, x.png.bin) and a `no-image` refusal is returned, for the caller to
 *     throw once the call is booked: a file already at `file` stays as it was. An empty answer is refused, nothing kept.
 * A file written under another name than asked, and a file left as it was, are said in `warnings`.
 */
function settleImageOut({ file, staged, json, ct, bytes, guard, needles, redact, scoped, cardId, status, warnings }: {
  file: string; staged: string; json: unknown; ct: string; bytes: number; guard: PathGuard; needles: ReturnType<typeof needlesFor>; redact: Redact;
  scoped: boolean; cardId: string; status: number; warnings: string[];
}): { files: string[]; type: string | null; decoded: number; refusal: CliError | null } {
  // set once the staged answer is moved into place or kept beside; until then it is removed on the way out
  let placed = false;
  /** Move the staged answer to `to`, through the guard. */
  const move = (to: string) => {
    try {
      renameWithRetry(guard.write(staged), guard.write(to));
    } catch (err) {
      if (err instanceof CliError) throw err;
      placed = true; // the paid answer stays where it is, and the error names it
      throw brokerError('file-unwritable', `${oneLine(to)} could not be written (${errorCode(err) || 'error'}), so the answer is still at ${oneLine(staged)}`, { fix: 'pass an --out path in a writable directory' });
    }
    placed = true;
    return to;
  };
  const renamed = (moved: Array<{ file: string; asked: string; type: { type: string; ext: string }; left: string | null }>) => {
    const other = moved.filter((m) => m.file !== m.asked);
    if (!other.length) return;
    const types = [...new Set(other.map((m) => m.type.type))].join(' and ');
    warnings.push(`the image${other.length === 1 ? ' is' : 's are'} ${types}, not ${mimeFor(file)}, so ${other.length === 1 ? 'it was' : 'they were'} written as ${other.map((m) => path.basename(m.file)).join(', ')}`);
    const left = other.flatMap((m) => (m.left ? [path.basename(m.left)] : []));
    if (!left.length) return;
    // the --out that writes over them: the asked name with their type's extension
    const outs = [...new Set(other.flatMap((m) => (m.left ? [path.basename(namedFor(file, m.type))] : [])))].join(' or ');
    warnings.push(`${left.join(', ')} ${left.length === 1 ? 'was already there and is left as it was' : 'were already there and are left as they were'} (an --out named ${outs} writes over ${left.length === 1 ? 'it' : 'them'})`);
  };
  const refusal = (why: string, fix: string, kept: string | null) => ({
    files: [],
    type: null,
    decoded: 0,
    refusal: brokerError('no-image', `${why}, so nothing was written to ${oneLine(file)}${kept ? `; the answer is kept at ${oneLine(kept)}` : ''}`, { status, fix, ...(kept ? { kept } : {}) }),
  });
  const shown = redact(oneLine(ct.split(';')[0].trim())).slice(0, 100);
  try {
    if (json !== undefined) {
      const { images, other } = jsonImages(json);
      if (images.length) {
        // whatever the capability, a decoded image answer under PIXELRIVER_IMAGE_SCOPE=targets is a target or a draft only
        if (scoped) throw imageScopeError();
        const written = writeDecodedImages(file, images, { guard, needles });
        renamed(written);
        return { files: written.map((w) => w.file), type: written[0].type.type, decoded: written.length, refusal: null };
      }
      const link = imageLinks(json)[0];
      const kept = move(`${file}.json`);
      if (link) {
        const url = oneLine(link).slice(0, 2000);
        return refusal(`the answer links the image (${url}) instead of holding it`, `fetch the image itself: pixelriver http ${cardId} GET "${url}" --out "${oneLine(file)}"`, kept);
      }
      if (other.length) {
        return refusal(`the answer holds image data that is not a PNG, JPEG, WebP or GIF (${other.join(', ')})`, `ask the API for PNG, JPEG, WebP or GIF output (its output format option), or read the answer at ${oneLine(kept)}`, kept);
      }
      return refusal('the answer is JSON that holds no image', `read ${oneLine(kept)}: when it names a job, poll it with --until and fetch the result with --out ${oneLine(file)}; a JSON answer goes to an --out ending in .json`, kept);
    }
    const type = imageType(headOf(staged, 16));
    if (type) {
      const { file: to, left } = placeImage(file, type, guard);
      renamed([{ file: move(to), asked: file, type, left }]);
      return { files: [to], type: type.type, decoded: 0, refusal: null };
    }
    if (bytes === 0) return refusal('the answer is empty', 'repeat the request; when it stays empty, check it against the API docs', null);
    if (shown.toLowerCase() === SVG_TYPE.type && /<svg[\s>]/i.test(headOf(staged, 16_384).toString('utf8'))) {
      const { file: to, left } = placeImage(file, SVG_TYPE, guard);
      renamed([{ file: move(to), asked: file, type: SVG_TYPE, left }]);
      return { files: [to], type: SVG_TYPE.type, decoded: 0, refusal: null };
    }
    if (isTextual(ct)) {
      const isJson = isJsonType(ct);
      const kept = move(`${file}${isJson ? '.json' : '.txt'}`);
      if (isJson && bytes > MAX_INLINE_BYTES) {
        return refusal(`the answer is JSON too large to read here (over ${Math.round(MAX_INLINE_BYTES / 1024 ** 2)} MiB)`, 'ask for fewer or smaller images (n, size), or pass an --out ending in .json', kept);
      }
      const why = isJson ? 'the answer says JSON but does not parse' : `the answer is ${shown}, not ${/^image\//i.test(shown) ? 'a PNG, JPEG, WebP or GIF' : 'an image'}`;
      return refusal(why, `read ${oneLine(kept)} for what the vendor sent (an error page or a stream: drop "stream": true); an answer that is not a PNG, JPEG, WebP or GIF goes to an --out named after its type`, kept);
    }
    // bytes that start like no image PixelRiver reads: an image only when the answer says so (AVIF, BMP, TIFF), else
    // an error page or an archive sent untyped, which must not replace a good image
    if (!/^image\//i.test(shown)) {
      const kept = move(`${file}.bin`);
      return refusal(`the answer does not start like a PNG, JPEG, WebP or GIF and ${shown ? `its content-type is ${shown}` : 'has no content-type'}`, `read ${oneLine(kept)} for what the vendor sent (an error page, an archive); an image of another type goes to an --out named after its type`, kept);
    }
    // a type PixelRiver reads by its signature, which these bytes lack: the declared type is false (an error page sent
    // as image/png), so it must not replace a good image either
    if (IMAGE_TYPES.some((t) => t.type === shown.toLowerCase())) {
      const kept = move(`${file}.bin`);
      return refusal(`the answer says ${shown} but does not start like one`, `read ${oneLine(kept)} for what the vendor sent (an error page sent as an image)`, kept);
    }
    move(file);
    warnings.push(`${path.basename(file)} does not start like a PNG, JPEG, WebP or GIF (the answer's content-type is ${shown}): look at what it holds before using it; an image of another type goes to an --out named after its type`);
    return { files: [file], type: null, decoded: 0, refusal: null };
  } finally {
    if (!placed) {
      try {
        rmSync(staged, { force: true });
      } catch {
        // best effort: a hidden file beside the --out
      }
    }
  }
}

/**
 * The task a call's file comes from: the id the answer names (provenance.mts TASK_ID_PATHS), else a remembered task
 * (rememberTask) whose id is a segment of the request path (a result download such as `…/tasks/<id>/output/model.glb`).
 * A GET or HEAD (a poll or a download) also gets the remembered request that created the task (`task`), so its record
 * carries that prompt and model, and for its receipt the files the remembered chain uploaded (`uploads`) and what the
 * creating call cost (`cost`). Bookkeeping: never throws.
 */
function taskOrigin({ json, url, card, projectRoot, method }: { json: unknown; url: URL; card: LoadedCard; projectRoot: string | null | undefined; method: string }) {
  const answered = taskIdOf(json);
  let task: ReturnType<typeof recallTask> = null;
  if (isNonEmpty(projectRoot) && (method === 'GET' || method === 'HEAD')) {
    try {
      task = recallTask(projectRoot, card.id, answered ? [answered] : taskCandidates(url));
    } catch {
      task = null;
    }
  }
  return { taskId: answered ?? task?.id, task: task ? taskForRecord(task) : null, uploads: taskUploads(task), cost: taskCost(task) };
}

/**
 * The uploads of a task-creating call as its remembered task keeps them (TaskUpload): a project path, or the base name
 * of a file outside the project, with the hash and size of the bytes sent.
 */
function uploadsForTask(projectRoot: string, uploads: Upload[] | undefined): TaskUpload[] {
  const root = path.resolve(projectRoot);
  return (uploads ?? []).map((u) => {
    const rel = path.relative(root, u.file);
    return isInsideRel(rel) ? { name: u.name, path: toPosix(rel), hash: u.hash, bytes: u.bytes } : { name: u.name, path: null, outside: true, file: path.basename(u.file), hash: u.hash, bytes: u.bytes };
  });
}

/**
 * Remember a task-creating call (a body sent to an apiHost, answered with a task id) in `.pixelriver/tasks/`, so the
 * download of its result is recorded with its prompt and model. Bookkeeping: a failure is a warning.
 */
function noteTask({ json, payload, method, url, card, cap, purpose, projectRoot, redact, now, scratchNoLinks, warnings, cost, id: named }: { json: unknown; payload: Payload; method: string; url: URL; card: LoadedCard; cap: CardCapability | null; purpose: unknown; projectRoot: string | null | undefined; redact: Redact; now: () => number; scratchNoLinks: boolean; warnings: string[]; cost: CostRef | null; id?: string }) {
  if (!isNonEmpty(projectRoot) || json === undefined || !payload.summary || method === 'GET' || method === 'HEAD') return;
  if (!hostAllowed(url, card.auth?.apiHosts)) return;
  const id = named ?? taskIdOf(json);
  if (!id) return;
  try {
    rememberTask(projectRoot, card.id, {
      id,
      capability: cap?.id,
      model: modelOf(json) ?? payload.model,
      method,
      url: url.href,
      summary: { ...(isNonEmpty(purpose) ? { purpose: purpose.slice(0, MAX_PURPOSE) } : {}), ...payload.summary },
      inputs: uploadsForTask(projectRoot, payload.uploads),
      cost,
    }, { redact, now: new Date(now()), noLinks: scratchNoLinks });
  } catch (err) {
    warnings.push(`the task was not remembered for the provenance of its download (${field(field(field(err, 'details'), 'error'), 'code') ?? errorCode(err) ?? 'error'})`);
  }
}

/** A task id given to --replaces. */
const TASK_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
/** How long the task-listing check after an unclear call may take. */
const LIST_TIMEOUT_MS = 15_000;

/**
 * Before a paid request that repeats one which ended without a clear answer (`earlier`, retry-guard.mts): look for the
 * job that call may have made, through the provider's task listing the capability's card data names (`tasks[]`). Returns
 * when the listing shows no such job (the request is sent again, with a warning). Throws, with nothing sent:
 * `in-flight` naming the job when one matches the request (it is remembered, so its download gets provenance), or
 * `unclear-retry` when PixelRiver cannot tell (no listing on the card, the listing failed, jobs it cannot match). The listing
 * GET is logged in the spend ledger like any call the vendor answered.
 */
async function unclearGuard({ earlier, card, cap, method, url, payload, purpose, projectRoot, headersFor, fetchImpl, env, redact, now, scratchNoLinks, warnings }: { earlier: NonNullable<ReturnType<typeof unclearMark>>; card: LoadedCard; cap: CardCapability | null; method: string; url: URL; payload: Payload; purpose: unknown; projectRoot: string; headersFor: (hop: string, withBody?: boolean) => Headers; fetchImpl: typeof fetch; env: Env; redact: Redact; now: () => number; scratchNoLinks: boolean; warnings: string[] }) {
  const when = `${earlier.code === 'http-5xx' && earlier.status ? `HTTP ${earlier.status}` : earlier.code} at ${earlier.at}`;
  const head = `an identical ${method} ${redact(url.pathname)} to ${card.id} ended without a clear answer (${when}), so the vendor may have run it and charged for it`;
  const resendFix = `if you are sure no job was made (the user checked the ${card.id} dashboard or history), send it again with --resend`;
  const since = earlier.sentAt ?? earlier.at;
  const listing = taskListing(cap, method, url.pathname);
  if (!listing) {
    throw brokerError('unclear-retry', `${head}; the ${card.id} card names no task listing for this request, so PixelRiver cannot check, and nothing was sent`, {
      unclearAt: earlier.at,
      fix: `ask the user to look in the ${card.id} dashboard or history for a job made after ${since}: if one is there, poll or download it instead of sending again; ${resendFix}`,
    });
  }
  let status: number | null = null;
  let listUrl: URL | null = null;
  const logList = () => {
    if (status === null || !listUrl) return;
    try {
      appendSpend(projectRoot, { provider: card.id, capability: cap?.id, method: 'GET', path: redact(listUrl.pathname), status, purpose: 'the task listing, checked after an unclear paid call' }, { redact, noLinks: scratchNoLinks });
    } catch {
      // bookkeeping only
    }
  };
  let json: unknown;
  try {
    listUrl = requestUrl(card, listPath(listing), []);
    if (hostRole(card, listUrl, 'GET') !== 'api') throw new Error('the listing is not on an apiHost');
    endpointGate(card, { method: 'GET', url: listUrl, role: 'api', extra: [], payload: {}, polls: false });
    const signal = AbortSignal.timeout(LIST_TIMEOUT_MS);
    const { res } = await exchange({ fetchImpl, url: listUrl, method: 'GET', body: undefined, role: 'api', headersFor, downloadHosts: [], signal, timeoutMs: LIST_TIMEOUT_MS, env, redact, onStatus: (s) => void (status = s) });
    if (!is2xx(res.status)) {
      await discard(res);
      throw new Error(`HTTP ${res.status}`);
    }
    json = JSON.parse((await readCapped(res, MAX_INLINE_BYTES)).text);
  } catch (err) {
    logList();
    const why = redact(oneLine(field(field(field(err, 'details'), 'error'), 'code') ?? errorMessage(err) ?? 'error')).slice(0, 200);
    throw brokerError('unclear-retry', `${head}; the ${card.id} task listing could not be read (${why}), so PixelRiver cannot tell, and nothing was sent`, {
      unclearAt: earlier.at,
      fix: `try again in a minute (the listing is checked first every time); ${resendFix}`,
    });
  }
  logList();
  const known = (id: string) => {
    try {
      return Boolean(recallTask(projectRoot, card.id, [id]));
    } catch {
      return false;
    }
  };
  // sentAt and at are the ISO times markUnclear writes (retry-guard.mts:104); unclearMark checks only that at is a string
  const found = inFlightJobs({ listing, json, body: payload.json, sentAtMs: Date.parse(since as string), known, at: extractPath });
  if (!found.ok) {
    throw brokerError('unclear-retry', `${head}; the ${card.id} task listing holds no list of jobs${listing.items ? ` at ${listing.items}` : ''}, so PixelRiver cannot tell, and nothing was sent`, { unclearAt: earlier.at, fix: `fix the card's tasks entry (items: where the jobs are); ${resendFix}` });
  }
  if (!found.jobs.length) {
    warnings.push(`checked the ${card.id} task listing after the earlier unclear call (${when}): no job for this request was made, so it was sent again`);
    return;
  }
  // Job ids are vendor text read with the key: shown redacted on one line, and handed on (tasks, taskId, the task
  // record) only when they look like a task id.
  const shown = found.jobs.slice(0, 5).map((j) => ({ ...j, shown: redact(oneLine(j.id)).slice(0, 128) }));
  const usable = shown.filter((j) => j.shown === j.id && TASK_REF_RE.test(j.id));
  const ids = shown.map((j) => `${j.shown}${j.createdAt ? ` (made ${j.createdAt})` : ''}`).join(', ');
  if (!found.matched) {
    throw brokerError('unclear-retry', `${head}; the ${card.id} task listing shows ${countOf(found.jobs.length, 'job')} made since then that PixelRiver cannot match to this request (${ids}), so nothing was sent`, {
      unclearAt: earlier.at,
      tasks: usable.map((j) => j.id),
      fix: `check whether one of them is this request (poll it and look at its input): if so, download its result; ${resendFix}`,
    });
  }
  for (const job of usable) {
    try {
      rememberTask(projectRoot, card.id, { id: job.id, capability: cap?.id, model: payload.model, method, url: url.href, summary: { ...(isNonEmpty(purpose) ? { purpose: purpose.slice(0, MAX_PURPOSE) } : {}), ...(payload.summary ?? {}) }, inputs: uploadsForTask(projectRoot, payload.uploads) }, { redact, now: new Date(now()), noLinks: scratchNoLinks });
    } catch {
      // bookkeeping: the refusal still names the job
    }
  }
  throw brokerError('in-flight', `${head}; ${card.id} already has a job for this request: task ${ids}, so it was not sent again`, {
    ...(usable.length ? { taskId: usable[0].id } : {}),
    unclearAt: earlier.at,
    fix: `poll that task and download its result (the card's ${oneLine(cap?.id ?? card.id)} notes say how; its download is recorded with this request's prompt); to make a second job anyway, send it again with --resend`,
  });
}

/**
 * A call's cost as its spend line records it (the `record` of brokerCall), for its receipt: the vendor's own figures
 * when it reported any, else PixelRiver's estimate (marked estimated), each with the usage; null when there is none.
 */
function spendCost(usage: Record<string, unknown> | undefined, estimate: Estimate): CostRef | null {
  const figures = (v: { usd?: unknown; credits?: unknown }) => ({ ...(typeof v.usd === 'number' ? { usd: v.usd } : {}), ...(typeof v.credits === 'number' ? { credits: v.credits } : {}) });
  const used = usage ? { usage } : {};
  if (usage && (typeof usage.usd === 'number' || typeof usage.credits === 'number')) return { ...figures(usage), ...used };
  if (estimate && (typeof estimate.usd === 'number' || typeof estimate.credits === 'number')) return { ...figures(estimate), estimated: true, ...used };
  return usage ? used : null;
}

/** Values named by the card's `auth.usage.extract` (name to dot path): numbers, booleans and short redacted strings. */
function extractUsage(card: LoadedCard, json: unknown, redact: Redact) {
  const map = card.auth?.usage?.extract;
  if (!isRecord(map) || json === undefined) return undefined;
  const out: Record<string, number | boolean | string> = {};
  for (const [name, dotPath] of Object.entries(map)) {
    if (name === '__proto__' || typeof dotPath !== 'string') continue;
    const v = extractPath(json, dotPath);
    if (typeof v === 'number' && Number.isFinite(v)) out[name] = v;
    else if (typeof v === 'boolean') out[name] = v;
    else if (typeof v === 'string') out[name] = redact(v).slice(0, MAX_USAGE_STRING);
  }
  return Object.keys(out).length ? out : undefined;
}

// ------------------------------------------------------------------------------------------ licenses

const restrictiveness = (entry: Record<string, unknown>) => (entry.commercial === false ? 0 : entry.commercial === true ? 2 : 1);
const obligationsOf = (entry: Record<string, unknown>) => (Array.isArray(entry.obligations) ? entry.obligations.filter((o) => typeof o === 'string') : []);

/**
 * The license entry that applies to a capability under a plan: the plan's own entry, else `*`. When the plan
 * is unknown (or has no entry) the most restrictive entry applies (not commercial, then conditional, then
 * the most obligations), and `planKnown` is false unless `*` is the only entry.
 */
export function licenseFor(capability: CardCapability | null | undefined, plan: unknown): { capability: string; plan: string; planKnown: boolean; commercial: any; summary: string | null; obligations: string[]; source: string | null; checked: string | null } | null {
  const lic = isRecord(capability?.license) ? capability.license : null;
  const entries = isRecord(lic?.byPlan) ? Object.entries(lic.byPlan).filter(([, e]) => isRecord(e)) : [];
  if (entries.length === 0) return null;
  let chosen = plan ? (entries.find(([id]) => id === plan) ?? entries.find(([id]) => id === '*')) : undefined;
  let planKnown = chosen !== undefined;
  if (!chosen) {
    chosen = entries.reduce((best, cur) => {
      const [b, c] = [restrictiveness(best[1]), restrictiveness(cur[1])];
      return c < b || (c === b && obligationsOf(cur[1]).length > obligationsOf(best[1]).length) ? cur : best;
    });
    planKnown = chosen[0] === '*' && entries.length === 1;
  }
  const [planId, entry] = chosen;
  // entries is non-empty, so lic (and the capability that holds it) is a record
  return {
    capability: String(capability!.id ?? ''),
    plan: planId,
    planKnown,
    commercial: entry.commercial ?? null,
    summary: typeof entry.summary === 'string' ? entry.summary : null,
    obligations: obligationsOf(entry),
    source: typeof lic!.source === 'string' ? lic!.source : null,
    checked: typeof lic!.checked === 'string' ? lic!.checked : null,
  };
}

function planLabel(card: LoadedCard, planId: string) {
  const plan = (Array.isArray(card.plans) ? card.plans : []).find((p) => isRecord(p) && p.id === planId);
  return plan && isNonEmpty(plan.label) ? plan.label : String(planId);
}

/** The first-use license line, card text made visible (no control or bidi characters). */
export function licenseNotice(card: LoadedCard, license: ReturnType<typeof licenseFor>) {
  const name = isNonEmpty(card.name) ? card.name : card.id;
  if (!license) return visibleText(`${name}: this card lists no license terms; check the provider's terms before you ship anything made with it.`);
  const label = planLabel(card, license.plan);
  const planText = license.planKnown ? (license.plan === '*' ? 'any plan' : `plan ${label}`) : `plan unknown, so the most restrictive terms apply (${license.plan === '*' ? 'any plan' : label})`;
  const parts = [`${name} license for ${license.capability} (${planText}): ${license.summary || 'no summary on the card'}`, `commercial use: ${COMMERCIAL_TEXT[String(license.commercial)] ?? 'unknown'}`];
  if (license.obligations.length) parts.push(`credit required: ${license.obligations.join('; ')}`);
  let text = `${parts.join('; ')}.`;
  const freeOrUnknown = !license.planKnown || /\bfree\b/i.test(`${license.plan} ${label}`);
  if (license.commercial !== true && freeOrUnknown) text += ` ${license.planKnown ? 'Free plan' : 'Plan unknown'}: output may not be usable in a commercial game.`;
  text += license.source ? ` Check ${license.source}${license.checked ? ` (checked ${license.checked})` : ''}.` : ' Check the provider\'s terms.';
  // Card text, no secrets: whitespace collapsed, invisible characters shown as \u{…} escapes.
  return visibleText(text.replace(/[\r\n\t ]+/g, ' ').trim());
}

// ------------------------------------------------------------------------------------------ the broker

/** The job id at a dot path of an answer: text, or a whole number a JSON number holds exactly; else undefined. */
function jobIdAt(json: unknown, at: string): string | undefined {
  const v: unknown = extractPath(json, at);
  const text = typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? String(v) : v;
  return typeof text === 'string' && TASK_REF_RE.test(text) ? text : undefined;
}

/** Is a job already on this project's spend ledger (a line of this provider naming it)? Bookkeeping: false on doubt. */
function onLedger(projectRoot: string, provider: string, taskId: string) {
  try {
    return readSpend(projectRoot).some((l) => l.provider === provider && l.taskId === taskId);
  } catch {
    return false;
  }
}

/**
 * Keep a refused answer's own JSON on the failure, redacted and non-enumerable (`answer`), so a caller can read its
 * error field (an operation's rules match their word there) while no output shows it.
 */
function withAnswer(failure: CliError, text: string | null, redact: Redact) {
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  if (json !== undefined) Object.defineProperty(failure, 'answer', { value: redactJson(json, redact), enumerable: false, configurable: true });
}

/**
 * For a caller that reads what a provider answered itself (an operation's runner reads an answer file and decodes
 * inline images): the broker's own key checks for that provider's credential, never the key itself. `holdsKey` is
 * true when bytes or text hold any form of the key (the scan `--out` makes); `redact` takes them out of text. A card
 * without a key holds none (`redact` still takes out what looks like a key). The credential is resolved as a call
 * resolves it (`credentialFailure` when it cannot be).
 */
export async function answerGuard({ target, cards, home, env = process.env, backends = {}, projectRoot = null }: { target: string; cards: BrokerOptions['cards']; home: string; env?: Env; backends?: Backends; projectRoot?: string | null }): Promise<{ holdsKey: (bytes: Buffer | string) => boolean; redact: Redact }> {
  const { card, credential } = resolveTarget({ target, cards, home, projectRoot });
  const auth = isRecord(card.auth) ? card.auth : {};
  if (auth.kind !== 'api-key') return { holdsKey: () => false, redact: makeRedactor([]).redact };
  const res = await resolveCredentialWithReason({ name: credential, cards, home, env, backends, expectProvider: card.id });
  if (!res.resolved) throw credentialFailure(card, credential, res, Object.hasOwn(readCredentials(home), credential), { home, env, projectRoot });
  const cred = res.resolved;
  const rendered = renderHeaders(auth.headers, cred.values);
  const staticNames = new Set(Object.keys(staticHeaders(auth.headers)));
  const secrets = secretsFor(cred, Object.entries(rendered).filter(([n]) => !staticNames.has(n)).map(([, v]) => v));
  const needles = needlesFor(secrets);
  return { holdsKey: (b) => findNeedle(Buffer.isBuffer(b) ? b : Buffer.from(b, 'utf8'), needles) !== null, redact: makeRedactor(secrets).redact };
}

/**
 * Call a provider's HTTP API with a stored credential that is kept out of the caller's output, files and logs.
 *
 * `target` is a provider id (the project's credential for it, `pixelriver/project.json services.<id>.credential`,
 * default the id) or a credential name. `url` is a path (resolved against `https://<apiHosts[0]>`, plain http
 * only for a loopback host) or a full URL. `body` is JSON text (or a value to serialize); `dataFile` raw bytes
 * (content type from the extension unless `contentType`); `form` multipart `k=v` / `k=@file` entries. `query`
 * (`k=v`) and `headers` (`K:V`) are arrays of strings or objects. Relative paths resolve against `cwd`
 * (default the project root, else the process cwd).
 *
 * Files: uploads and `out` must lie inside the project root by real path, and never in the PixelRiver home or the
 * test keystore file (`path-not-allowed`); a UNC or device path (win32) and a lexical escape are refused before
 * any filesystem call. `allowOutside` (the CLI's --allow-outside) lifts only the project rule, and an `out`
 * outside the project then gets a warning and no provenance record. `requireApproved` (set by the gateway)
 * refuses any card whose review is not `approved`, whatever its auth kind, and any request that names an outside address
 * a vendor could fetch (`outsideUrlGate`). `denyOutSegments` (set by the gateway,
 * e.g. `.git`, `.codex`) are path segments an `out` path (and its provenance sidecar) may never contain.
 * `maxUploadBytes` caps the sum of upload bytes in one call. `signal` is an AbortSignal the caller may abort to
 * stop the call (merged with the timeout deadline).
 *
 * With `until` (`dot.path=v1|v2`) the same URL is re-fetched with GET every `every` ms (or a duration string such
 * as `5s`; clamped to 250 ms - 10 min, `timeout` to 1 s - 24 h) until the JSON matches, `failOn` matches
 * (`http-error` carrying `state`) or the deadline passes (`timeout`); `failOn` alone checks the one response.
 * `timeout` is the whole call: every hop, poll and body read shares one deadline. `sleep(ms)` and `now()` are
 * injectable.
 *
 * For callers in code (an operation's runner, services/operations.mts): `bodyFiles` puts files inside a JSON `body`
 * (each read like an upload: inside the project, within the upload cap, recorded by its hash), at a place that holds
 * null, as base64 or a data URI. `callerRecords` leaves the one-step receipt and the provenance record of an `out` file
 * to the caller (the ledger line, the task note, redaction and the size and key guards stay) and returns `uploads`
 * with their hashes. `look` (with `until`) makes one look of a job poll: an answer that does not meet `until` comes
 * back at once as `{ status, open: true, json, retryAfter? }` and writes no ledger line; the answer that meets it is
 * handled as any other, so a job's poll writes one line however many looks it took.
 *
 * Returns `{ status, json?, text?, file?, files?, bytes?, meta?, metas?, decoded?, contentType?, notice?, usage?, credits?,
 * polled?, warning? }` (`meta` is the provenance sidecar path; `files`, `metas` and `decoded` when a JSON image answer was
 * decoded into image files; `file` names another extension than `out` when the image is of another type, x.png → x.webp
 * or x.svg, or x.png.webp when a file is at x.webp already).
 * Throws `CliError(message, 1|2, { error: { code, message, status?, fix?, … } })` with code `not-connected`,
 * `unreviewed-card`, `provider-mismatch`, `invalid-key`, `no-credits`, `plan-limit`, `prompt-refused`, `rate-limited` (`retryAfter` seconds), `busy`, `network-blocked`, `network-error`, `timeout`,
 * `aborted` (the caller's `signal`), `host-not-allowed`, `http-error`, `too-large`, `secret-in-response`,
 * `undecoded-response`, `binary-response`, `no-image` (an image `out` the answer held no image for: a file already at
 * `out` stays as it was, and the answer is kept beside it, `kept`, unless it was empty), `path-not-allowed`,
 * `image-scope`, `unclear-retry`, `in-flight`, the card
 * restrictions' `param-denied`, `param-check-failed` and `endpoint-not-allowed`, the gateway's `url-not-allowed` and
 * `url-check-failed`, or a usage code (exit 2, `out-of-range` among them). Every call the vendor
 * answered is in the spend ledger, with the last status it sent; the result (or the thrown error) then carries a
 * non-enumerable `spendLogged: true` (absent when no line was written), so callers can tell without reading the ledger.
 * An error thrown before any request was sent (a refusal: card gate, URL, host, headers, files, body, credential; or,
 * with no response yet, `network-blocked` or `header-invalid`) carries a non-enumerable `notSent: true`.
 * A call that can be charged is refused before it is sent (`paid-call-unapproved`) where nobody's words let the service
 * be paid and nobody is there to ask: the game is free only, unattended, hands-off or ordered (paid-words.mts).
 * `aspect` names the aspect the call is for, where the caller knows it (null: it is for none).
 * After a `no-credits` answer the provider + credential is held (credit-hold.mts): paid calls (keyed, to its apiHosts,
 * not GET or HEAD, not its check or balance endpoint) are refused with a cached `no-credits` (`cached: true`,
 * `holdUntil`) and `notSent`, checked right before the request would leave, and a busy paid call is not sent again (nor
 * any busy call once the key was refused). GET and HEAD (job polls, downloads, listings) still go.
 */
export async function brokerHttp(opts: BrokerOptions = {} as BrokerOptions): Promise<Record<string, any> & { metas?: string[] }> {
  // the empty default reaches only resolveTarget's target check, which throws before cards or home is read (http.mts:240)
  const stage = { sending: false };
  try {
    return await brokerCall(opts, stage);
  } catch (err) {
    // refused before any request left the machine (card gate, URL, host, headers, files, body, credential)
    if (!stage.sending && err && typeof err === 'object') Object.defineProperty(err, 'notSent', { value: true, enumerable: false, configurable: true });
    throw err;
  }
}

type BrokerOptions = {
  target?: unknown; method?: unknown; url?: unknown; body?: unknown; dataFile?: unknown; contentType?: unknown; form?: unknown;
  query?: unknown; headers?: unknown; out?: unknown; until?: string | null; failOn?: string | null;
  every?: unknown; timeout?: unknown; capability?: unknown; purpose?: unknown; projectRoot?: string | null;
  cards: { providers: Map<string, LoadedCard>; seeds?: Map<string, LoadedCard> }; home: string; env?: Env;
  backends?: Backends; fetch?: typeof fetch; sleep?: (ms: number) => void | Promise<void>; now?: () => number; cwd?: string;
  maxBytes?: number; maxUploadBytes?: number; allowOutside?: boolean; requireApproved?: boolean; denyOutSegments?: readonly string[];
  scratchNoLinks?: boolean; signal?: unknown; readFile?: typeof readFileSync; relayOptions?: Partial<RelayContext>;
  snapshotBalance?: boolean; resend?: boolean; replaces?: unknown;
  bodyFiles?: BodyFile[] | null; callerRecords?: boolean; look?: boolean; ledger?: LedgerHint | null; retry?: RetryHint | null;
  aspect?: string | null;
};
/**
 * What an operation's runner knows of a create for the retry guard: `tag`, the attempt and stage it belongs to (the
 * guard remembers the create by it, not by its body, so an upload's new token cannot hide a repeat, and holds the same
 * attempt again as unclear: nothing is sent, unless `resend`); `nothingRan`, the operation's own word on a failure (any
 * other failure after it was sent, a 5xx included, is remembered whether or not the card has a task listing).
 */
export type RetryHint = { tag?: string | null; nothingRan: (err: unknown) => boolean };
/**
 * What the caller knows of a call's ledger line (an operation's runner): the job it is about (`taskId`, or `taskAt`,
 * where its answer names the job), so a job's create, polls and downloads are one task and it is counted once;
 * `deduped`, a create the vendor dedupes by its idempotency header, so a resend of a job already on the ledger carries
 * no second estimate and is marked `resent`; `upload`, a file upload: never a paid call (no hold, no slot, no unclear
 * mark), priced only by the card's price table.
 */
export type LedgerHint = { taskId?: string; taskAt?: string; deduped?: boolean; upload?: boolean };
type Estimate = ReturnType<typeof priceCall>;
type SpendExtra = { taskId?: string; replaces?: { taskId?: string; at?: string; why?: string } | null; unclear?: string; refused?: string; resent?: boolean };
type SpendRecorder = (status: number | null | undefined, usage?: Record<string, unknown>, estimate?: Estimate, extra?: SpendExtra) => void;
type Condition = { path: string; values: string[] } | null;
type CallState = { status: number | null; flipped: boolean };

/** The body of `brokerHttp`; `stage.sending` turns true just before the first request is sent. */
async function brokerCall({
  target, method: rawMethod, url: rawUrl, body, dataFile, contentType, form, query, headers, out: outPath, until, failOn,
  every = DEFAULT_EVERY_MS, timeout = DEFAULT_TIMEOUT_MS, capability, purpose, projectRoot = null, cards, home, env = process.env,
  backends = {}, fetch: fetchImpl = globalThis.fetch, sleep = defaultSleep, now = Date.now, cwd, maxBytes = MAX_BYTES, maxUploadBytes = MAX_BYTES,
  allowOutside = false, requireApproved = false, denyOutSegments = [], scratchNoLinks = false, signal: extSignal = null,
  readFile = readFileSync, relayOptions = {}, snapshotBalance = false, resend = false, replaces = null,
  bodyFiles = null, callerRecords = false, look = false, ledger: hint = null, retry = null, aspect,
}: BrokerOptions, stage: { sending: boolean } = { sending: false }) {
  // a receipt's start time: when this call's work starts
  const startedAt = new Date();
  const injectedSleep = sleep !== defaultSleep;
  // the caller's own signal (the gateway aborts it on notifications/cancelled), told apart from the deadline
  const cancel = extSignal instanceof AbortSignal ? extSignal : null;
  const baseDir = cwd ?? projectRoot ?? process.cwd();

  // 1. Provider and card gate: nothing about the key is read for an unreviewed card, and the gateway
  //    (`requireApproved`) refuses ANY card the user has not approved, whatever its auth kind — a keyless
  //    card the agent planted in the project layer must not reach the network.
  const { card, credential: credentialName, target: targetName } = resolveTarget({ target, cards, home, projectRoot });
  const auth = isRecord(card.auth) ? card.auth : {};
  const keyed = auth.kind === 'api-key';
  // what a command relayed to the user is built from (the gateway adds its wording, workspaces and refusal)
  const relay = { home, env, projectRoot, ...relayOptions };
  if ((keyed || requireApproved) && card.review !== 'approved') throw unreviewed(card, relay);
  if (capability !== undefined && capability !== null && capability !== '') pickCapability(card, capability); // an unknown id is refused first

  // 2-4. Method, URL, host, headers, files and body: all checked before the key is read.
  const method = typeof rawMethod === 'string' ? rawMethod.toUpperCase() : '';
  if (!METHOD_RE.test(method)) throw usageError('method-invalid', 'METHOD is an HTTP method such as GET or POST');
  const url = requestUrl(card, rawUrl, query);
  const role = hostRole(card, url, method);
  const extra = userHeaders(headers, auth.headers, keyed && role === 'api');
  const guard = pathGuard({ projectRoot, home, env, allowOutside: allowOutside === true, denyOutSegments });
  const payload = requestBody({ method, body, bodyFiles, dataFile, contentType, form, cwd: baseDir, maxBytes, maxUploadBytes, guard, userHeaderNames: new Set(extra.map(([n]) => n.toLowerCase())), readFile });
  // what the call is logged, priced and licensed as: its endpoint (and body) decide over a --capability that does not
  // name this endpoint
  const chosen = chooseCapability(card, capability, { method, url, json: payload.json });
  const cap = chosen.cap;
  const warnings = [];
  if (chosen.retagged) warnings.push(`logged and priced as ${chosen.retagged.to}, not --capability ${chosen.retagged.from}: its endpoints name ${method} ${url.pathname}`);
  // the vendor's documented bounds (the capability's limits.ranges): a value outside them is refused before anything is sent
  if (method !== 'GET' && method !== 'HEAD') {
    const bad = rangeProblems(cap, payload.json);
    // a problem is found only in the ranges of a capability, so cap is set here
    if (bad.length) {
      const list = bad.slice(0, 5).map((b) => `${oneLine(b.field).slice(0, 80)} is ${b.value} (allowed ${b.min} to ${b.max})`).join('; ');
      throw usageError('out-of-range', `${oneLine(cap!.id)}: ${list}, so nothing was sent`, `use a value inside the range the card gives (pixelriver services show ${card.id} --json: capabilities[].limits.ranges, from the vendor's API reference)`);
    }
  }
  // --replaces: the task this call regenerates (the spend ledger links them, so each final asset's cost shows)
  if (replaces !== undefined && replaces !== null && (typeof replaces !== 'string' || !TASK_REF_RE.test(replaces))) {
    throw usageError('argument-invalid', '--replaces takes the task id of the call this one regenerates (letters, digits and ._:-)');
  }
  const untilCond = parseConditions(until, '--until');
  const failCond = parseConditions(failOn, '--fail-on');
  if (look === true && (!untilCond || method !== 'GET')) throw usageError('argument-invalid', 'one look of a poll is a GET with the states that end it (until)');
  if (hint !== null && !(isRecord(hint) && (hint.taskId === undefined || (typeof hint.taskId === 'string' && TASK_REF_RE.test(hint.taskId))) && (hint.taskAt === undefined || isNonEmpty(hint.taskAt)))) {
    throw usageError('argument-invalid', 'the ledger hint takes a task id (letters, digits and ._:-) or the path of one');
  }
  endpointGate(card, { method, url, role, extra, payload, polls: Boolean(untilCond || failCond) });
  // the gateway is the agent's only way out of its sandbox: no vendor may be sent to fetch an outside address
  if (requireApproved === true) outsideUrlGate(card, { url, extra, payload });
  const everyMs = clampMs(every, MIN_EVERY_MS, MAX_EVERY_MS, DEFAULT_EVERY_MS);
  const timeoutMs = clampMs(timeout, MIN_TIMEOUT_MS, MAX_TIMEOUT_MS, DEFAULT_TIMEOUT_MS);
  // what a receipt of a file this call writes holds beside the request: the target as given, the names of the query
  // fields and extra headers (never their values: a provenance record holds none of them, and a token may be one), and
  // the run controls (how the call was made or awaited, never what it makes)
  // what the caller gave (the CLI's flags, a gateway call's fields): the target, method and URL always; a body (or a data
  // file), a form, query fields (the URL's own or --query's), extra headers and a content type when given. A task is
  // found, never given.
  const given = (v: unknown) => v !== undefined && v !== null && v !== '';
  const step: StepCtx = {
    asked: ['target', 'method', 'url', ...(given(body) || given(dataFile) ? ['body'] : []), ...(given(form) ? ['form'] : []), ...(url.searchParams.size ? ['query'] : []), ...(extra.length ? ['header'] : []), ...(given(contentType) ? ['contentType'] : [])],
    target: targetName,
    // the names of the URL's own query fields and of --query's (appended to it), each once
    query: [...new Set(url.searchParams.keys())],
    headers: extra.map(([n]) => n),
    // --capability names what the call is logged and priced as (the provider's capability is the one it was logged as)
    controls: {
      capability: isNonEmpty(capability) ? capability : null, purpose: isNonEmpty(purpose) ? purpose.slice(0, MAX_PURPOSE) : null, replaces: isNonEmpty(replaces) ? replaces : null, resend: resend === true,
      allowOutside: allowOutside === true, every: everyMs, timeout: timeoutMs, until: until ?? null, failOn: failOn ?? null,
    },
    startedAt,
  };
  if (outPath !== undefined && outPath !== null && !isNonEmpty(outPath)) throw usageError('argument-invalid', '--out takes a file path');
  let out: OutFile | null = null;
  if (isNonEmpty(outPath)) {
    const file = path.resolve(baseDir, outPath);
    const real = guard.write(file);
    out = { file, real, inside: guard.rootReal !== null && within(real, guard.rootReal) };
  }
  // PIXELRIVER_IMAGE_SCOPE=targets (an image-fairness rule): a generated image may be a target frame or a draft, never
  // a game asset, the same rule as `pixelriver image --purpose asset`. Refused before anything is sent, unless --out is a
  // draft or target path by name AND by real path (no --out: an image answer would be printed):
  //   - a request to an image-generating capability (by --capability, or by its endpoints whatever --capability says,
  //     matched on the normalized path and by prefix; on a card that makes images, any path with an `images` segment)
  //     that is not a GET/HEAD poll;
  //   - a request that asks for an image as output (an image_generation tool, partial_images, an IMAGE modality), and a
  //     streamed request (`"stream": true`, alt=sse) on a card that makes images: a stream is not checked as one answer;
  //   - an image --out on any card but a plain GET/HEAD library download (Kenney, Poly Haven, …: `libraryCard`).
  if (imageScopeTargets(env) && !outTargetOrDraft(out, projectRoot, guard.rootReal)) {
    const caps = (Array.isArray(card.capabilities) ? card.capabilities : []).filter(isRecord);
    const imageCap = (c: unknown) => IMAGE_KIND_RE.test(String(field(c, 'kind') ?? ''));
    const makesImages = caps.some(imageCap);
    const reading = method === 'GET' || method === 'HEAD';
    const generates = imageCap(cap) || caps.some((c: Record<string, unknown>) => imageCap(c) && scopeEndpointMatches(c.endpoints, method, url.pathname)) || (makesImages && scopePath(url.pathname).split('/').includes('images'));
    if (generates && !reading) throw imageScopeError();
    if (!reading && namesImageOutput(payload.json)) throw imageScopeError({ why: ' (this request asks for an image as output)', fix: 'ask for the image with --out .pixelriver/drafts/images/<name>.png (a draft or a target frame), or draw the game art in code' });
    if (!reading && makesImages && streamedRequest(payload, url)) {
      throw imageScopeError({ why: ` (a streamed answer from ${card.id}, which can make images, is not checked as one answer)`, fix: 'drop "stream": true (or alt=sse): pixelriver http returns the whole answer anyway' });
    }
    if (out && IMAGE_OUT_RE.test(out.file) && !(reading && libraryCard(card))) throw imageScopeError();
  }

  // Gateway mode: the ledger, state and provenance temp all live under <project>/.pixelriver. Refuse up front, before
  // the network request, when .pixelriver (or a component to it) is a symlink/junction, so the gateway — which runs
  // outside the agent's sandbox — never writes through a link out of the project. Defense in depth: the ledger
  // and provenance writers re-check per write (noLinks) too.
  if (scratchNoLinks === true && isNonEmpty(projectRoot)) {
    assertNoLinkInChain(path.resolve(projectRoot), ['.pixelriver']);
  }

  // 5. The credential, for this card only.
  let cred: ResolvedCredential | null = null;
  if (keyed) {
    const res = await resolveCredentialWithReason({ name: credentialName, cards, home, env, backends, expectProvider: card.id });
    if (!res.resolved) throw credentialFailure(card, credentialName, res, Object.hasOwn(readCredentials(home), credentialName), relay);
    cred = res.resolved;
  }
  const authHeaders = cred ? renderHeaders(auth.headers, cred.values) : renderHeaders(staticHeaders(auth.headers), {});
  const staticNames = new Set(Object.keys(staticHeaders(auth.headers)));
  // the rendered values of the headers that carry the key (`Bearer <key>`): their encodings are secret forms too
  const keyHeaders = cred ? Object.entries(authHeaders).filter(([n]) => !staticNames.has(n)).map(([, v]) => v) : [];
  const secrets = secretsFor(cred, keyHeaders);
  const redactor = makeRedactor(secrets);
  const redact = redactor.redact;

  /** The headers of one hop; `withBody`: the hop sends a body (its content type goes with it). */
  const headersFor = (hop: string, withBody: boolean = true) => {
    const h = new Headers();
    const put = (k: string, v: string, invalid: () => CliError) => {
      try {
        h.set(k, v);
      } catch {
        throw invalid();
      }
    };
    for (const [k, v] of extra) put(k, v, () => usageError('header-invalid', `--header ${k}: the value holds a character that cannot go in an HTTP header (HTTP header values are Latin-1 text)`, 'drop the header or retype its value'));
    if (hop === 'api') {
      for (const [k, v] of Object.entries(authHeaders)) {
        put(k, v, () => brokerError('header-invalid', `the ${k} header PixelRiver builds from ${cred ? `credential "${shownName(cred.name)}"` : `provider card "${card.id}"`} holds a character that cannot go in an HTTP header, so nothing was sent`, {
          fix: cred && !staticNames.has(k) ? 'the stored key holds a character an HTTP header cannot carry (often a pasted quote mark or non-breaking space): ask the user to store the key again' : 'the card\'s auth.headers need fixing',
        }));
      }
    }
    if (withBody && hop !== 'redirect' && payload.contentType && !h.has('content-type')) put('content-type', payload.contentType, () => usageError('header-invalid', '--content-type holds a character that cannot go in an HTTP header', 'pass a media type such as image/png'));
    return h;
  };

  // Bookkeeping, once per call, for every call the vendor answered (with the last status it sent).
  const pathOnly = redact(url.pathname);
  let recorded = false;
  let spendLogged = false;
  // the time on this call's ledger line: an unclear call's retry mark holds the same one, so the resend's
  // `replaces.at` names the line
  let loggedAt: string | null = null;
  // the call this one replaces: --replaces (a regeneration), or the unclear call it resends (a retry)
  let link: { taskId?: string; at?: string; why?: string } | null = isNonEmpty(replaces) ? { taskId: replaces, why: 'regenerate' } : null;
  const record: SpendRecorder = (status, usage, estimate = null, extra = {}) => {
    if (recorded || !projectRoot) return;
    recorded = true;
    loggedAt = isoDateTime(new Date(now()));
    // a figure the vendor reported wins (settled); otherwise PixelRiver's estimate from the card's cost note (marked estimated):
    // dollars, or credits for a credit provider (ElevenLabs credits per second of sound or per character of speech).
    // Both are kept, so the ledger shows the estimate next to what the vendor charged.
    const reported = typeof usage?.usd === 'number' || typeof usage?.credits === 'number';
    const settled = reported ? { ...(typeof usage.credits === 'number' ? { credits: usage.credits } : {}), ...(typeof usage.usd === 'number' ? { usd: usage.usd } : {}) } : null;
    const est = estimate && (typeof estimate.usd === 'number' || typeof estimate.credits === 'number') ? estimate : null;
    try {
      appendSpend(
        projectRoot,
        {
          provider: card.id,
          capability: cap?.id,
          method,
          path: pathOnly,
          ...(typeof status === 'number' ? { status } : {}),
          usage,
          ...(settled ? { settled } : {}),
          ...(est ? { estimate: { credits: est.credits, usd: est.usd }, basis: est.basis.slice(0, 1000) } : {}),
          purpose: isNonEmpty(purpose) ? purpose.slice(0, MAX_PURPOSE) : undefined,
          taskId: extra.taskId,
          replaces: extra.replaces ?? link ?? undefined,
          unclear: extra.unclear,
          refused: extra.refused,
          ...(extra.resent ? { resent: true } : {}),
          at: loggedAt,
        },
        { redact, noLinks: scratchNoLinks === true },
      );
      spendLogged = true;
    } catch (err) {
      warnings.push(`the spend ledger was not written (${field(field(field(err, 'details'), 'error'), 'code') ?? errorCode(err) ?? 'error'})`);
    }
  };
  const markState = (state: CredentialMeta['state']) => {
    if (!cred || cred.implicit) return;
    try {
      setCredentialMeta(home, cred.name, { state, checkedAt: isoDateTime(new Date(now())) }, { knownValues: Object.values(cred.values) });
    } catch {
      // the state is bookkeeping: the call's result stands
    }
  };

  // The card's balance request (or the shipped card's, borrowed by a user card that replaced it: balances.mts).
  const bcard = balanceCard(card, cards) ?? card;
  // an upload the caller marks (`ledger.upload`) is free: no hold, no slot and no unclear mark
  const paid = cred && role === 'api' && method !== 'GET' && method !== 'HEAD' && !cardRequestEndpoint(bcard, method, url) && hint?.upload !== true;
  // The game's budget allowance for this provider (services.<id>.allowance): a paid call that would pass it is refused
  // before anything is sent or waited for, so keeping to the user's budget does not rest on the agent alone, and checked
  // again right before the request leaves (budgetHold), since the calls ahead of it in the slot queue spend meanwhile. The
  // polls and downloads of jobs already paid for still go. The estimate is the one the ledger will record, where the
  // request alone gives it (a price table row, a per-call rate, the seconds or characters asked for); a call the ledger
  // would count in none of the budget's currencies is sent with a warning (allowanceUncounted), since the budget could not
  // see it (countedIn), where the card names the call as one it prices: a capability that lists no endpoints names every call sent under it, one
  // that lists them names those and its price table's rows. A call to an endpoint its capability's list leaves out (the
  // broker gave it the card's first capability) is sent with a warning too, as it may have no price. A call that spends nothing (free:
  // one that stops or removes a job, or one the card prices at nothing, such as a job's status poll or download sent as a
  // POST) is never held to the budget, nor by the no-credits hold below.
  let estimate: Estimate = null;
  if (paid) {
    try {
      estimate = priceCall({ capability: cap, payload, method, path: url.pathname });
    } catch {
      estimate = null; // no estimate: the call is counted only where its tokens are priced from the answer
    }
  }
  const free = stopsJob(method, url) || costsNothing(estimate);
  const listed: unknown = cap?.endpoints;
  const named = !(Array.isArray(listed) && listed.length) || endpointMatches(listed, method, url.pathname) || tableNames(field(field(cap, 'cost'), 'table'), { method, path: url.pathname });
  // The owner's words (paid-words.mts), checked with the budget and again before the request leaves: a call the card names
  // is what its capability costs, and one it does not name is free only where all the card offers is. A price of nothing
  // counts as the shipped card gives it: a user or project card's price is outside its approval, as its tier is (canBill).
  let shipped: Estimate = card.layer === 'seed' ? estimate : null;
  if (paid && card.layer !== 'seed' && costsNothing(estimate)) {
    try {
      shipped = priceCall({ capability: cards.seeds?.get(card.id)?.capabilities.find((c) => c.id === cap?.id), payload, method, path: url.pathname });
    } catch {
      shipped = null;
    }
  }
  const bills = paid && !stopsJob(method, url) && !costsNothing(shipped) && (named ? [cap] : card.capabilities).some((c: CardCapability | null) => canBill(card, c, { plan: cred!.plan, seeds: cards.seeds }));
  const wordsHold = () => {
    if (!bills) return;
    const root = isNonEmpty(projectRoot) ? projectRoot : null;
    const said = paidWordsFor(root, card.id, { env, home }, { kind: named ? cap?.kind ?? null : null, aspect });
    if (said.words === 'no') throw paidCallError(card, said, { subject: `this ${oneLine(card.name ?? card.id)} call would be paid from the owner's account`, root });
  };
  wordsHold();
  let budgetHold: (() => void) | null = null;
  if (paid && !free && isNonEmpty(projectRoot)) {
    const root = projectRoot;
    const counted = named ? countedIn(cap, estimate) : null;
    // a dollar budget counts this provider's credits at the dollar price of one its card states, where it states one
    const rate = creditUsd(card);
    // the warning of a call the budget could not count is said once: the check runs again before the call leaves
    let warned = false;
    budgetHold = () => {
      const over = allowanceOver(root, card.id, { estimate, counted, creditUsd: rate });
      if (over && over.why !== 'unpriced') throw allowanceFailure(card.id, over, { capability: cap?.id ?? null });
      // a call to an address the card's capabilities leave out may have no price either, where the budget has room
      const unseen = over ?? (named ? null : allowanceOver(root, card.id, { counted: [] }));
      if (unseen && !warned) warnings.push(allowanceUncounted(card.id, unseen, { capability: cap?.id ?? null, unlisted: named ? null : `${method} ${url.pathname}` }));
      if (unseen) warned = true;
    };
    budgetHold();
  }
  // A credit provider's balance before the project's first paid call (`pixelriver services spend` reports the difference).
  // It runs before the call's own deadline starts, so it never eats into --timeout, and never while a hold is on.
  // paid is true only with a cred (it starts with `cred &&`)
  if (snapshotBalance === true && paid && !noCreditsHold(home, card.id, cred!.name, now())) {
    await snapshotBalanceOnce({ projectRoot, card: bcard, cred, fetch: fetchImpl, now, noLinks: scratchNoLinks === true });
  }

  // The card's concurrency limit (limits.concurrent, per capability and per provider): a paid call waits for a free
  // slot shared by every process on this machine, before its own deadline starts. No slot is taken while a hold is on.
  let slots: Awaited<ReturnType<typeof acquireSlots>> | null = null;
  const pools = paid ? slotPools(card, cap) : [];
  // pools are taken only for a paid call, which has a cred
  if (pools.length && !noCreditsHold(home, card.id, cred!.name, now())) {
    try {
      slots = await acquireSlots({ home, pools, deadline: now() + timeoutMs, now, sleep, signal: cancel, info: { provider: card.id, capability: cap?.id ?? null } });
    } catch (err) {
      if (errorCode(err) === 'aborted') throw brokerError('aborted', 'the call was cancelled while it waited for a free slot', { fix: 'start the request again if you still need it' });
      if (errorCode(err) === 'slots-busy') {
        const limit = field(field(err, 'pool'), 'limit') ?? pools[0].limit;
        throw brokerError('busy', `${oneLine(errorMessage(err))}, so nothing was sent`, {
          retryAfter: 30,
          fix: `not a stop and not a rate limit: other builds on this machine may share the account; retry in a minute and run at most ${limit} ${card.id} call${limit === 1 ? '' : 's'} at once`,
        });
      }
      throw err;
    }
    if (slots.waitedMs >= 1000) warnings.push(`waited ${Math.round(slots.waitedMs / 1000)} s for a free ${card.id} slot (at most ${pools.map((p) => `${p.limit} ${p.scope === 'capability' ? `${p.key} call` : `${card.id} call`}${p.limit === 1 ? '' : 's'}`).join(' and ')} at once on this machine: the card's limits.concurrent)`);
  }
  try {
    // the projects that use each key: a balance line names the others (balances.mts)
    // paid is true only with a cred
    if (paid && isNonEmpty(projectRoot) && !cred!.implicit) noteKeyUse(home, cred!.name, projectRoot, now());

    // One deadline for the whole call: every hop, poll and body read shares this signal. An external `signal`
    // (the gateway aborts it on notifications/cancelled) is merged in, so a cancelled call stops at once.
    const state: CallState = { status: null, flipped: false };
    const deadline = now() + timeoutMs;
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = mergeSignals(timeoutSignal, cancel);
    const send = (m: string, b: BodyInit | undefined) =>
      exchange({ fetchImpl, url, method: m, body: b, role, headersFor, downloadHosts: auth.downloadHosts, signal, cancel, timeoutMs, env, redact, onStatus: (s) => void (state.status = s) });
    // After a keyed 403 from another endpoint: the card's own key check (a free GET) tells a refused key from a request
    // the key may not make (a model, feature or region the account lacks). Its state, or null when it could not run.
    const checkKey = cred && isRecord(auth.check) && !cardRequestMatches(auth.check, method, url)
      ? async () => {
          try {
            const left = Math.max(MIN_TIMEOUT_MS, Math.min(LIST_TIMEOUT_MS, deadline - now()));
            return (await runCheck({ provider: card, values: cred.values, fetch: fetchImpl, timeoutMs: left })).state;
          } catch {
            return null;
          }
        }
      : null;

    // 6-8 run in `respond`; a call the vendor answered is always recorded, also when it fails afterwards.
    // `spendLogged` (non-enumerable, so no output changes) tells a caller whether this call wrote its ledger line.
    const flag = <T,>(target: T): T => {
      if (spendLogged && target && typeof target === 'object') Object.defineProperty(target, 'spendLogged', { value: true, enumerable: false, configurable: true });
      return target;
    };
    // The no-credits hold, checked right before the first request leaves rather than at the gate: a call that
    // passed the gate (or was still reading its key) while another call got the 402 is stopped here too.
    const onNoCredits = cred && role === 'api' ? (status: number) => holdNoCredits(home, card.id, cred.name, now(), status) : null;
    const sentAt = now();
    const onKeyedSuccess = cred && role === 'api' ? (json: unknown) => creditEvidence({ home, card: bcard, cred, method, url, json, now }) : null;
    // Only a request that can cost money is held (`paid`: not a GET or HEAD, not the check or balance endpoint, and not
    // `free`): the status polls and downloads of jobs already paid for still go, and so does a cancel.
    if (paid && !free) {
      // paid is true only with a cred
      const hold = noCreditsHold(home, card.id, cred!.name, now());
      if (hold) {
        const credit = creditPolicy(projectRoot, card, cap);
        throw heldNoCredits(card, cred!.name, hold, now(), credit.policy, credit);
      }
    }
    // the owner's words and the budget again: what the calls ahead of this one in the slot queue spent while it waited counts
    wordsHold();
    budgetHold?.();
    // a call answered busy is not sent again on a key that died meanwhile: another call started the no-credits
    // hold (for a paid call), or got the key refused (the stored credential turned invalid after this call read it).
    // Null: send again.
    const deadKey = cred && role === 'api' && !cardRequestEndpoint(bcard, method, url)
      ? () => {
          const hold = paid ? noCreditsHold(home, card.id, cred.name, now()) : null;
          if (hold) {
            const credit = creditPolicy(projectRoot, card, cap);
            return heldNoCredits(card, cred.name, hold, now(), credit.policy, { ...credit, resent: true });
          }
          if (cred.implicit || cred.state === 'invalid') return null;
          let stored;
          try {
            stored = readCredentials(home)[cred.name];
          } catch {
            return null;
          }
          if (!isRecord(stored) || stored.state !== 'invalid') return null;
          const credit = creditPolicy(projectRoot, card, cap);
          return invalidKeyFailure(card, cred, null, '', relay, credit.policy, { key: credit.key, resent: true });
        }
      : null;
    // No blind paid retries: this request repeats a paid call that ended without a clear answer (it may have been run
    // and charged). Look for its job before sending again; refuse when unsure (retry-guard.mts). --resend is the
    // explicit "checked: send it again". An operation's create is remembered by its attempt's tag instead of its body.
    const tag = isNonEmpty(retry?.tag) ? retry.tag : null;
    const fp = paid && isNonEmpty(projectRoot) ? requestFingerprint({ provider: card.id, method, url, summary: tag !== null ? { attempt: tag } : payload.fingerprint ?? payload.summary ?? null }) : null;
    // fp is set only when projectRoot is a non-empty string (isNonEmpty above), and earlier only when fp is
    const earlier = fp ? unclearMark(projectRoot!, card.id, fp, now()) : null;
    if (earlier) {
      if (resend === true) warnings.push(`sent again on --resend: an identical call (${earlier.code} at ${earlier.at}) may also have been charged`);
      else if (tag !== null) {
        // the same attempt again: its job may exist and be billed, and the vendor does not dedupe it
        const when = `${earlier.code === 'http-5xx' && typeof earlier.status === 'number' ? `HTTP ${earlier.status}` : earlier.code} at ${earlier.at}`;
        throw brokerError('unclear-retry', `the create of attempt ${tag} to ${card.id} was sent and got no clear answer (${when}), so the provider may have made the job and charged for it; it is held, and nothing was sent`, {
          unclearAt: earlier.at, tag,
          fix: `ask the user to look in the ${card.id} dashboard or history for a job tagged ${tag} made after ${earlier.sentAt ?? earlier.at}: if one is there, poll or download it; if none is, start a new attempt`,
        });
      } else await unclearGuard({ earlier, card, cap, method, url, payload, purpose, projectRoot: projectRoot!, headersFor, fetchImpl, env, redact, now, scratchNoLinks: scratchNoLinks === true, warnings });
      clearUnclear(projectRoot!, card.id, fp!, { noLinks: scratchNoLinks === true });
      link = link ?? { at: earlier.at, why: 'retry' };
    }
    // which failures leave it open whether the vendor ran (and charged) this paid call
    // (an operation's create: every failure but the ones its card says ran nothing, a 5xx with or without a task listing)
    const text = (v: unknown) => (typeof v === 'string' ? v : undefined);
    const unclearFor = fp ? (err: unknown, status: number | null) => (retry && retry.nothingRan(err) ? null : unclearOutcome({
      code: text(field(field(field(err, 'details'), 'error'), 'code')), status, errno: text(field(field(field(err, 'details'), 'error'), 'errno')), message: text(errorMessage(err)),
      notRun: notRunRules(cap, method, url.pathname), jobs: retry !== null || taskListing(cap, method, url.pathname) !== null,
    })) : null;
    stage.sending = true;
    try {
      const done = flag(await respond({ look: look === true, callerRecords: callerRecords === true, hint, step, unclearFor, relay, onNoCredits, onKeyedSuccess, deadKey, checkKey, send, state, method, payload, untilCond, failCond, everyMs, timeoutMs, deadline, now, sleep, out, guard, maxBytes, card, cap, cred, purpose, projectRoot, url, record, markState, redactor, secrets, warnings, env, scratchNoLinks: scratchNoLinks === true, signal, cancel, injectedSleep, slotLimit: pools.length ? Math.min(...pools.map((p) => p.limit)) : null }));
      return done;
    } catch (err) {
      const code = field(field(field(err, 'details'), 'error'), 'code');
      // a paid call that may have been run without a clear answer: remembered by its fingerprint (the next identical
      // call checks for its job first), and logged even when no status ever came
      const unclear = unclearFor ? unclearFor(err, state.status) : null;
      if (unclear) {
        // the ledger line first (a no-op when `respond` already logged the call; `fp` is set only with a project, so
        // a line was written or tried either way): the mark takes that line's time
        record(state.status, { outcome: unclear, durationMs: Math.max(0, now() - sentAt) }, null, { unclear, ...(hint?.taskId ? { taskId: hint.taskId } : {}) });
        // unclear is set only by unclearFor, which exists only with fp: projectRoot and fp are set
        // record (http.mts:2613) sets loggedAt whenever projectRoot is set, as it is here
        markUnclear(projectRoot!, card.id, fp!, { at: loggedAt!, sentAt, code: unclear, capability: cap?.id, method, path: pathOnly, status: state.status }, { noLinks: scratchNoLinks === true });
      } else if (state.status !== null) record(state.status, undefined, null, hint?.taskId ? { taskId: hint.taskId } : {});
      // nothing left the machine when no response ever came and the failure was a sandbox refusing the connection
      // (EACCES/EPERM before any byte was sent) or a header that could not be built
      if (state.status === null && (code === 'network-blocked' || code === 'header-invalid')) stage.sending = false;
      throw flag(err);
    }
  } finally {
    slots?.release();
  }
}

/** The files an --out call wrote and the root their records are named under (inside the project), or the project root. */
type Wrote = { inside: true; root: string; files: string[] } | { inside: false; root: string | null; files: string[] };
/** What a receipt of a call's file takes from the broker's arguments (brokerCall). */
type StepCtx = { target: string; query: string[]; headers: string[]; controls: Record<string, unknown>; startedAt: Date; asked: string[] };
type RespondCtx = {
  step: StepCtx;
  send: (method: string, body: BodyInit | undefined) => ReturnType<typeof exchange>;
  state: CallState; method: string; payload: Payload; untilCond: Condition; failCond: Condition; everyMs: number; timeoutMs: number;
  deadline: number; now: () => number; sleep: (ms: number) => void | Promise<void>; out: OutFile | null; guard: PathGuard; maxBytes: number;
  card: LoadedCard; cap: CardCapability | null; cred: ResolvedCredential | null; purpose: unknown; projectRoot: string | null;
  url: URL; record: SpendRecorder; markState: (state: CredentialMeta['state']) => void; redactor: ReturnType<typeof makeRedactor>; secrets: ReturnType<typeof secretsFor>;
  warnings: string[]; env: Env; scratchNoLinks: boolean; signal: AbortSignal | undefined; cancel?: AbortSignal | null; injectedSleep: boolean;
  onNoCredits: ((status: number) => void) | null; onKeyedSuccess: ((json: unknown) => void) | null; deadKey?: (() => CliError | null) | null;
  checkKey?: (() => Promise<string | null>) | null; relay: RelayContext | undefined; slotLimit?: number | null;
  unclearFor?: ((err: unknown, status: number | null) => string | null) | null;
  look?: boolean; callerRecords?: boolean; hint?: LedgerHint | null;
};

/** Steps 6-8 of brokerHttp: send (and poll), produce the output, do the bookkeeping. */
async function respond(ctx: RespondCtx) {
  const { step, send, state, method, payload, untilCond, failCond, everyMs, timeoutMs, deadline, now, sleep, out, guard, maxBytes, card, cap, cred, purpose, projectRoot, url, record, markState, redactor, secrets, warnings, env, scratchNoLinks, signal, cancel = null, injectedSleep, onNoCredits, onKeyedSuccess, deadKey = null, checkKey = null, relay, slotLimit = null, unclearFor = null, look = false, callerRecords = false, hint = null } = ctx;
  const redact = redactor.redact;
  const io = { env, redact, ms: timeoutMs, cancel };
  // called only after the poll loop's `if (!untilCond || …) break` (http.mts:2898), so untilCond is set there
  const pollTimeout = (json: unknown) => {
    const last = extractPath(json, untilCond!.path);
    const lastText = typeof last === 'object' ? (JSON.stringify(last) ?? 'none') : String(last);
    return brokerError('timeout', redact(oneLine(`timed out after ${timeoutMs} ms waiting for ${untilCond!.path}=${untilCond!.values.join('|')} (last: ${lastText})`)).slice(0, MAX_SNIPPET), {
      fix: 'poll again with a longer --timeout (the job may still finish)',
    });
  };

  // 6. Send, and poll while asked to.
  let { res, keyed: sentKey, url: finalUrl } = await send(method, payload.body);
  // The vendor is busy (the card's limits.busy: too many requests in flight on the account, as when other builds share
  // the key): not a rate limit and not a stop. The request was not run, so it is sent again after a wait, a few times,
  // but never on a key that died meanwhile (`deadKey`, checked before the wait and again right before each send).
  let errorText: string | null = null;
  const busyRules = isRecord(card.limits) && Array.isArray(card.limits.busy) ? card.limits.busy : null;
  const busy = { tries: 0, waitedMs: 0 };
  const stopIfDead = () => {
    const dead = sentKey && deadKey ? deadKey() : null;
    if (dead) throw dead;
  };
  if (busyRules) {
    while (!is2xx(res.status) && busy.tries < BUSY_RETRIES) {
      errorText = await readErrorText(res);
      if (!matchRule(busyRules, res.status, errorText)) break;
      stopIfDead();
      const waitMs = busyWaitMs(busy.tries, res.headers.get('retry-after'), now());
      if (now() + waitMs >= deadline) break;
      await waitStep(waitMs, sleep, signal, injectedSleep);
      if (cancel?.aborted) throw cancelled();
      if (signal?.aborted) break; // the deadline: the busy answer stands
      stopIfDead();
      busy.tries += 1;
      busy.waitedMs += waitMs;
      ({ res, keyed: sentKey, url: finalUrl } = await send(method, payload.body));
      errorText = null;
    }
    if (busy.tries && is2xx(res.status)) warnings.push(`${card.id} was busy (too many requests in flight on the account): PixelRiver waited ${Math.round(busy.waitedMs / 1000)} s and sent the request again (${busy.tries} time${busy.tries === 1 ? '' : 's'})`);
  }
  let polled = 0;
  let inline: { text: string | null; json: unknown } | null = null; // { text, json } once a body has been read for polling
  for (;;) {
    if (!is2xx(res.status)) {
      let failure: CliError | null = null;
      try {
        // hold further paid calls at once, before the body is read (concurrent calls check right before they send);
        // an out-of-credit 429/400 is known only from its body
        if (res.status === 402 && sentKey && onNoCredits) onNoCredits(402);
        errorText = errorText ?? (await readErrorText(res));
        failure = await statusFailure(res, { card, cred, sentKey, redact, now, markState, relay, projectRoot, text: errorText, busy, slotLimit, cap, checkKey });
        withAnswer(failure, errorText, redact);
      } finally {
        // logged with the outcome: a 5xx that leaves open whether the job was made is marked unclear
        const unclear = failure && unclearFor ? unclearFor(failure, res.status) : null;
        record(res.status, undefined, null, { ...(unclear ? { unclear } : {}), ...(hint?.taskId ? { taskId: hint.taskId } : {}) });
      }
      if (res.status !== 402 && failure.details?.error?.code === 'no-credits' && sentKey && onNoCredits) onNoCredits(res.status);
      // a busy answer on a key that died meanwhile is that death, never "wait and retry"
      if (failure.details?.error?.code === 'busy') stopIfDead();
      throw failure;
    }
    // a keyed 2xx: the vendor accepted the key (an earlier refusal marked invalid is over too)
    if (sentKey && cred && (cred.state === 'unverified' || cred.state === 'invalid') && !state.flipped) {
      state.flipped = true;
      markState('valid');
    }
    // a card whose vendor answers a refused request with a 2xx and the error in the body (limits.bodyError): a JSON
    // answer is read here so that error is never taken for a success
    const errorAt = bodyErrorPath(card);
    const checkBody = errorAt !== null && method !== 'HEAD' && !NO_BODY.has(res.status) && isJsonType(contentTypeOf(res)) && !undecodedCoding(res);
    if (!untilCond && !failCond && !checkBody) break;
    const text = await readInline(res, { url: finalUrl, ...io });
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      if (untilCond || failCond) throw brokerError('http-error', 'the response is not JSON, so --until / --fail-on cannot be checked', { status: res.status, fix: 'poll a JSON status endpoint' });
      // read only for the body check: the answer goes on as it came (its text, its status and headers)
      res = new Response(text, { status: res.status, headers: res.headers });
      break;
    }
    inline = { text, json };
    const refused = errorAt !== null && checkBody ? bodyErrorOf(json, errorAt) : null;
    if (errorAt !== null && refused !== null) {
      const failure = await statusFailure(res, { card, cred, sentKey, redact, now, markState, relay, projectRoot, text, slotLimit, cap, checkKey, bodyError: { path: errorAt, value: refused } });
      withAnswer(failure, text, redact);
      record(res.status, extractUsage(card, json, redact), null, { refused: REFUSED_CODE_RE.test(refused) ? refused : 'body-error' });
      if (failure.details?.error?.code === 'no-credits' && sentKey && onNoCredits) onNoCredits(res.status);
      throw failure;
    }
    if (!untilCond && !failCond) break;
    const failed = conditionHit(failCond, json);
    // conditionHit finds nothing without a condition, so failCond is set here
    if (failed !== undefined) {
      record(res.status, extractUsage(card, json, redact));
      throw brokerError('http-error', redact(oneLine(`the job reached ${failCond!.path}=${failed} (--fail-on): ${errorSnippet(text, 'application/json', redact)}`)).slice(0, MAX_SNIPPET + 200), {
        status: res.status,
        state: redact(oneLine(failed)),
        fix: 'read the vendor error above; fix the request and start a new job',
      });
    }
    if (!untilCond || conditionHit(untilCond, json) !== undefined) break;
    if (look) {
      // one look of a job poll (`look`): the job is still open, so the answer comes back as it is, with the wait the
      // vendor asks for, and no ledger line (the look that ends the job writes the poll's one line)
      const open: Record<string, unknown> = { status: res.status, open: true, json: redactJson(json, redact) };
      const retryAfter = retryAfterSeconds(res.headers.get('retry-after'), now());
      if (retryAfter !== null) open.retryAfter = retryAfter;
      if (warnings.length) open.warning = warnings.join('; ');
      return open;
    }
    if (now() >= deadline) {
      record(res.status, extractUsage(card, json, redact));
      throw pollTimeout(json);
    }
    await waitStep(Math.min(everyMs, Math.max(0, deadline - now())), sleep, signal, injectedSleep);
    if (cancel?.aborted) {
      // cancelled by the caller during the interval: stop polling at once (no further request), nothing is written
      record(res.status, extractUsage(card, json, redact));
      throw cancelled();
    }
    if (signal?.aborted || now() >= deadline) {
      // the call has one deadline (its timer may fire a moment before the clock reads it): no request starts after it
      record(res.status, extractUsage(card, json, redact));
      throw pollTimeout(json);
    }
    polled += 1;
    ({ res, keyed: sentKey, url: finalUrl } = await send(method === 'HEAD' ? 'HEAD' : 'GET', undefined));
    inline = null;
    errorText = null;
  }

  // 7. Output.
  // A keyed answer in a coding fetch did not decode cannot be checked for the key (an echoed key would pass the scan
  // compressed): nothing of it is written or returned.
  const coding = sentKey && cred && !inline && method !== 'HEAD' && !NO_BODY.has(res.status) ? undecodedCoding(res) : null;
  if (coding) {
    await discard(res);
    throw brokerError('undecoded-response', `the answer is encoded as "${redact(oneLine(coding)).slice(0, 40)}", which PixelRiver does not decode, so it cannot be checked for the key and nothing was ${out ? 'written' : 'returned'}`, {
      status: res.status,
      fix: 'ask the API for an uncompressed answer (gzip, deflate and br are decoded); send no Accept-Encoding header',
    });
  }
  let regenerates: { taskId?: string; why?: string } | null = null;
  // set when an image --out got no image (`settleImageOut`): thrown after the bookkeeping below
  let refusal: CliError | null = null;
  // the files an --out call wrote (its receipt's outputs), with the root their records are named under: set in step 7
  let wrote: Wrote | null = null;
  const ct = contentTypeOf(res);
  const result: Record<string, unknown> = { status: res.status };
  if (untilCond) result.polled = polled;
  let json: unknown;
  let usage: Record<string, unknown> | undefined;
  const binary = () =>
    brokerError('binary-response', `binary response: pass --out <file> (content-type ${redact(oneLine(ct || 'unknown')).slice(0, 100)})`, { exit: 2, status: res.status, fix: 'repeat the request with --out <file>' });
  if ((method === 'HEAD' || NO_BODY.has(res.status)) && !inline) {
    await discard(res);
    if (out) warnings.push('the response has no body, so nothing was written');
  } else if (out) {
    const source = inline ? new Response(inline.text) : res;
    // PIXELRIVER_IMAGE_SCOPE=targets: whatever the vendor's shape, the card or the content type, an image answer may only go to
    // a draft or target path (by name and by real path); checked before the file is moved into place (`scopeInspector`)
    const scoped = imageScopeTargets(env) && !outTargetOrDraft(out, projectRoot, guard.rootReal);
    const inspect = scoped ? scopeInspector({ card, method, ct: inline ? ct || 'application/json' : ct }) : null;
    // the credential's forms only, no sk- backstop: what writeOut writes, and what images are decoded from (a base64url
    // image may hold `sk-…`)
    const redactBody = makeRedactor(secrets, { backstop: false }).redact;
    // An --out named as an image gets the answer beside it (`stagedAnswer`), and holds it only once it is an image
    // (`settleImageOut`): an answer with none never replaces a file already there.
    const imageOut = IMAGE_OUT_RE.test(out.file);
    const dest = imageOut ? stagedAnswer(out.file) : out.file;
    const written = await writeOut(source, dest, { ct: inline ? ct || 'application/json' : ct, needles: needlesFor(secrets), redact, redactBody, maxBytes, url: finalUrl, env, ms: timeoutMs, cancel, guard, inspect, shown: out.file });
    result.file = out.file;
    result.bytes = written.bytes;
    if (ct) result.contentType = redact(oneLine(ct)).slice(0, 200);
    json = inline ? inline.json : written.json;
    usage = extractUsage(card, json, redact);
    // the same rule once more on what was written (defense in depth: the inspector already refused these)
    if (scoped) {
      const makesImages = (Array.isArray(card.capabilities) ? card.capabilities : []).some((c: unknown) => IMAGE_KIND_RE.test(String(field(c, 'kind') ?? '')));
      if ((isRecord(json) || Array.isArray(json) ? holdsImage(json) : false) || (makesImages && /^image\//i.test(ct ?? ''))) {
        rmSync(dest, { force: true });
        throw imageScopeError();
      }
    }
    // An image --out: a JSON answer's own images, in any vendor's shape, are decoded into it (out.png, or out-1.png,
    // out-2.png… for several) and recorded, not the JSON; an answer that holds none is kept beside it and refused once
    // the call is booked.
    let files = [out.file];
    if (imageOut) {
      const settled = settleImageOut({
        file: out.file, staged: dest, json: json === undefined ? undefined : redactJson(json, redactBody), ct, bytes: written.bytes, guard, needles: needlesFor(secrets),
        redact, scoped, cardId: card.id, status: res.status, warnings,
      });
      files = settled.files;
      refusal = settled.refusal;
      if (files.length) {
        result.file = files[0];
        result.bytes = statSync(files[0]).size;
        if (settled.type) result.contentType = settled.type;
      }
      if (files.length > 1) result.files = files;
      if (settled.decoded) result.decoded = settled.decoded;
    }
    // a refused answer wrote no image: nothing to record; the receipt and the records are written in step 8, once the
    // call's cost is known (the receipt first, then the records that name it)
    result.receipt = null;
    if (!refusal && files.length) {
      // Name the record by the paths as given when they agree (8.3 short names, /var vs /private/var), else by real path;
      // outside the project the files as written
      const realRoot = out.inside ? guard.rootReal : null;
      const lexicalRoot = isNonEmpty(projectRoot) && within(out.file, path.resolve(projectRoot)) ? projectRoot : null;
      const real = out.real;
      if (realRoot === null) wrote = { inside: false, root: projectRoot, files };
      else if (lexicalRoot !== null) wrote = { inside: true, root: lexicalRoot, files };
      else wrote = { inside: true, root: realRoot, files: files.map((f) => path.join(path.dirname(real), path.basename(f))) };
    }
    if (!refusal && out.inside) {
      // a file another task made before: this call regenerates it (the ledger links the two, for the final asset's cost)
      try {
        const before = isNonEmpty(projectRoot) ? readAssetMeta(projectRoot, files[0]) : null;
        const madeBy = taskOrigin({ json, url, card, projectRoot, method }).taskId;
        if (before && before.provider === card.id && isNonEmpty(before.taskId) && madeBy && before.taskId !== madeBy) regenerates = { taskId: before.taskId, why: 'regenerate' };
      } catch {
        regenerates = null; // bookkeeping only
      }
    } else if (!refusal) {
      warnings.push('the file is outside the project, so no provenance record was written');
    }
  } else {
    // A typed binary body is refused without being read. An untyped body is accepted only as JSON: it is read
    // on only when it starts like JSON, and refused when it then does not parse.
    if (!inline && ct && !isTextual(ct)) {
      await discard(res);
      throw binary();
    }
    const text = inline ? inline.text : await readInline(res, { sniffJson: !ct, url: finalUrl, ...io });
    if (text === null) throw binary();
    if (inline) {
      json = inline.json;
      result.json = redactJson(json, redact);
    } else if (text !== '') {
      let parsed;
      let isJson = false;
      if (isJsonType(ct) || !ct) {
        try {
          parsed = JSON.parse(text);
          isJson = true;
        } catch {
          isJson = false;
        }
      }
      if (isJson) {
        json = parsed;
        result.json = redactJson(parsed, redact);
      } else if (!ct) {
        throw binary();
      } else {
        result.text = redact(normalizeText(text));
      }
    }
    usage = extractUsage(card, json, redact);
    // PIXELRIVER_IMAGE_SCOPE=targets: an image answer is not printed (it could be decoded into the game by hand): JSON that
    // holds one, or (unless a plain library download) any text that holds image data (an event stream's data: lines,
    // plain text, a base64 run or data URL anywhere in the JSON text)
    if (imageScopeTargets(env)) {
      const library = (method === 'GET' || method === 'HEAD') && libraryCard(card);
      if ((json !== undefined && holdsImage(json)) || (!library && textHoldsImage(text))) throw imageScopeError();
    }
  }

  // 8. Bookkeeping: the vendor's own figures, else an estimate from the card's cost note and the answer's usage. A read
  // (GET/HEAD) is priced only when its capability's own endpoints name it: one that matches none (a voice list, the
  // balance endpoint, a job poll) is logged as a free read, never at the first capability's rate.
  let estimate: Estimate = null;
  if (!unpricedRead(cap, method, url)) {
    try {
      const counted = usageFields({ json, payload, capability: cap });
      if (Object.keys(counted).length) usage = { ...(usage ?? {}), ...counted };
      // an upload (the caller's ledger hint) is priced only where the card's table names it
      const table = field(field(cap, 'cost'), 'table');
      estimate = hint?.upload === true ? tablePrice(table, { method, path: url.pathname, json: payload.json }) : priceCall({ capability: cap, json, payload, method, path: url.pathname });
    } catch {
      estimate = null; // a price is bookkeeping: the call's result stands
    }
  }
  const traced = taskOrigin({ json, url, card, projectRoot, method });
  // the job the caller names (its id, or where the answer holds it) wins over the broker's guess at a task id
  const hinted = hint?.taskId ?? (hint?.taskAt ? jobIdAt(json, hint.taskAt) : undefined);
  const taskId = hinted ?? traced.taskId;
  // a resend the vendor dedupes (the same idempotency value) of a job already on the ledger: no second estimate
  const resent = hint?.deduped === true && isNonEmpty(taskId) && isNonEmpty(projectRoot) && onLedger(projectRoot, card.id, taskId);
  record(res.status, usage, resent ? null : estimate, { taskId, ...(resent ? { resent: true } : {}), ...(regenerates ? { replaces: regenerates } : {}) });
  noteTask({ json, payload, method, url, card, cap, purpose, projectRoot, redact, now, scratchNoLinks, warnings, cost: spendCost(usage, estimate), id: hinted });
  if (sentKey && onKeyedSuccess) {
    try {
      onKeyedSuccess(json); // positive credit evidence may end a no-credits hold (credit-hold.mts)
    } catch {
      // bookkeeping only
    }
  }
  // `callerRecords`: the caller writes the receipt and the provenance of what it makes (a recipe step's runner), and
  // gets the uploads' hashes for them
  if (callerRecords) result.uploads = (payload.uploads ?? []).map((u) => ({ name: u.name, file: u.file, hash: u.hash, bytes: u.bytes }));
  // the receipt after the spend line (written above, once: a record write that throws below finds the call logged, and
  // brokerCall's catch writes no second line), then the provenance records that name it
  if (wrote && !callerRecords) {
    // the task this file comes from (the answer's task id, or a remembered task its URL names): its id, and for a
    // poll or a download the request that created it (prompt, model) and the files that request uploaded
    const origin = taskOrigin({ json, url, card, projectRoot, method });
    // a remembered task's model is the text rememberTask writes (provenance.mts rememberTask); recallTask checks only id and provider
    const taskModel = origin.task?.model;
    const model = modelOf(json) ?? payload.model ?? (typeof taskModel === 'string' ? taskModel : undefined);
    const files = wrote.files;
    // the call's own cost; a download of a job paid for by the call that created it shows that call's cost (from: task)
    const own = spendCost(usage, estimate);
    const receipt = commandReceipt(wrote.root, {
      type: 'http',
      asked: step.asked,
      inputs: [
        ...(payload.uploads ?? []).map((u): StepFile => ({ name: u.name, file: u.file, hash: u.hash, bytes: u.bytes })),
        ...origin.uploads.map((u): StepFile => (u.path === null ? { name: 'taskUpload', file: u.file, outside: true, hash: u.hash, bytes: u.bytes } : { name: 'taskUpload', file: u.path, hash: u.hash, bytes: u.bytes })),
      ],
      options: {
        target: step.target, method, url: url.href, body: payload.json ?? null, form: isRecord(payload.summary) && isRecord(payload.summary.form) ? payload.summary.form : null,
        task: origin.task ?? null, query: step.query.length ? step.query : null, header: step.headers.length ? step.headers : null,
        contentType: payload.contentType ?? null,
      },
      outputs: files.map((f) => ({ name: 'file', file: f })),
      provider: { id: card.id, capability: cap?.id ?? null, model: model ?? null, taskId: origin.taskId ?? null, credential: cred?.name ?? null, plan: cred?.plan ?? null },
      cost: own && (own.usd !== undefined || own.credits !== undefined) ? own : origin.cost ? { ...origin.cost, from: 'task' } : own,
      details: { ...step.controls, status: res.status, ...(untilCond ? { polled } : {}), ...(result.decoded ? { decoded: result.decoded } : {}) },
      startedAt: step.startedAt,
    }, { redact, noLinks: scratchNoLinks === true });
    result.receipt = receipt.run;
    if (cap) result.capability = cap.id;
    if (receipt.note) warnings.push(receipt.note);
    if (wrote.inside) {
      const license = licenseFor(cap, cred?.plan ?? null);
      const root = wrote.root;
      const metas = files.map((f) =>
        writeAssetMeta(
          root,
          f,
          {
            provider: card.id,
            capability: cap?.id,
            credential: cred?.name,
            plan: cred?.plan ?? undefined,
            license: license ? { commercial: license.commercial, summary: license.summary, obligations: license.obligations, source: license.source, checked: license.checked, plan: license.plan, planKnown: license.planKnown } : undefined,
            model,
            taskId: origin.taskId,
            request: {
              method,
              url: url.href,
              // the whole body and prompt: writeAssetMeta makes them safe to commit (provenance.mts recordSummary)
              summary: { ...(isNonEmpty(purpose) ? { purpose: purpose.slice(0, MAX_PURPOSE) } : {}), ...(payload.summary ?? {}), ...(origin.task ? { task: origin.task } : {}) },
            },
            createdAt: isoDateTime(new Date(now())),
            receipt: receipt.linkFor(f),
          },
          { redact, noLinks: scratchNoLinks === true },
        ),
      );
      result.meta = metas[0];
      if (metas.length > 1) result.metas = metas;
    }
  }
  // an image --out the answer held no image for: refused now that the call is in the ledger (and its task remembered)
  if (refusal) throw refusal;
  if (usage) {
    result.usage = usage;
    if (typeof usage.credits === 'number') result.credits = usage.credits;
  }
  let first = true;
  if (projectRoot) {
    try {
      first = firstUse(projectRoot, card.id, new Date(now()), { noLinks: scratchNoLinks === true });
    } catch {
      first = true; // better a repeated notice than a missed one
    }
  }
  if (first) result.notice = licenseNotice(card, licenseFor(cap, cred?.plan ?? null));
  if (warnings.length) result.warning = warnings.join('; ');
  return result;
}

/**
 * The credential could not be resolved: say why, and what the user does about it (also used by `pixelriver run`).
 * @param card the provider card the credential is for
 * @param name the credential name
 * @param res resolveCredentialWithReason's answer
 * @param recorded whether keys.json has an entry named `name`
 * @param [relay] what the user's
 *   absolute `keys add` command is built from (relay.mts)
 */
export function credentialFailure(card: LoadedCard, name: string, res: { reason?: string; field?: string; backend?: string; message?: string; fix?: string }, recorded: boolean, relay?: { home: string; env?: Record<string, string | undefined>; projectRoot?: string | null }): CliError {
  const add = relayed((ctx) => keysAddRelay(name, card.id, ctx), relay);
  const howTo = `ask the user to run this ${whereOf(relay)} (they paste the key into a local page, so it stays out of your chat and commands): ${add}`;
  const named = name !== card.id ? ` (credential "${shownName(name)}")` : '';
  if (!recorded && (res.reason === 'not-found' || res.reason === 'value-missing')) {
    const vars = (Array.isArray(card.auth?.fields) ? card.auth.fields : []).map((f: unknown) => field(f, 'env')).filter(isNonEmpty);
    const envNote = vars.length ? ` (no stored key, and ${vars.map((v: string) => oneLine(v)).join(', ')} ${vars.length === 1 ? 'is' : 'are'} not set)` : ' (no stored key)';
    return brokerError('not-connected', `no credential for ${card.id}${named}${envNote}`, { owner: ownerPastesKey(card), fix: howTo, relay: true });
  }
  switch (res.reason) {
    case 'provider-mismatch':
      return brokerError('provider-mismatch', res.message ?? `credential "${shownName(name)}" is not a ${card.id} credential`, { fix: res.fix });
    case 'unreviewed-card':
      return unreviewed(card, relay);
    case 'not-found':
      return brokerError('not-connected', `no credential for ${card.id}${named}`, { owner: ownerPastesKey(card), fix: howTo, relay: true });
    case 'value-missing':
      return brokerError('not-connected', `credential "${shownName(name)}" has no value${res.field ? ` for field "${shownName(res.field)}"` : ''}${res.backend === 'env' ? ' (its environment variable is not set)' : ''}`, { owner: ownerPastesKey(card), fix: howTo, relay: true });
    default:
      return brokerError('credential-unavailable', `credential "${shownName(name)}" could not be read${res.message ? `: ${oneLine(res.message)}` : ''}`, { fix: res.fix ?? 'run `pixelriver keys doctor`' });
  }
}

/** How many times a busy answer (the card's limits.busy) is sent again, and the waits before each (jittered). */
const BUSY_RETRIES = 3;
const BUSY_WAITS_MS = [10_000, 20_000, 30_000];
const MAX_BUSY_WAIT_MS = 60_000;

/** The wait before sending a busy request again: the schedule, or the vendor's Retry-After when longer (at most 60 s). */
function busyWaitMs(tries: number, retryAfter: unknown, nowMs: number) {
  const base = BUSY_WAITS_MS[Math.min(tries, BUSY_WAITS_MS.length - 1)];
  const jittered = Math.round(base * (0.85 + Math.random() * 0.3));
  const said = retryAfterSeconds(retryAfter, nowMs);
  return Math.min(MAX_BUSY_WAIT_MS, Math.max(jittered, said !== null ? said * 1000 : 0));
}

/** An error answer's body (capped), or '' when it cannot be read. */
/** A vendor error code as a ledger line's `refused` keeps it (else `body-error`). */
const REFUSED_CODE_RE = /^[A-Za-z0-9_.:-]{1,100}$/;

/** The card's `limits.bodyError`: where a 2xx JSON answer holds the error of a request the vendor refused, or null. */
function bodyErrorPath(card: LoadedCard) {
  const at = isRecord(card.limits) ? card.limits.bodyError : undefined;
  return typeof at === 'string' && at !== '' ? at : null;
}

/**
 * The error a 2xx answer holds at `at` (Rodin's 201 `{ "error": "API_INSUFFICIENT_FUNDS", "message": … }`), as text,
 * or null when that field is absent, null, false or empty (a success).
 */
function bodyErrorOf(json: unknown, at: string) {
  const v = extractPath(json, at);
  if (v === undefined || v === null || v === false || v === '') return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || v === true) return String(v);
  if (isRecord(v)) {
    if (!Object.keys(v).length) return null;
    for (const key of ['code', 'type', 'message']) if (typeof v[key] === 'string' && v[key]) return v[key];
    return 'error';
  }
  if (Array.isArray(v)) return v.length ? 'error' : null;
  return null;
}

async function readErrorText(res: Response) {
  try {
    return (await readCapped(res, MAX_ERROR_BYTES)).text;
  } catch {
    return '';
  }
}

/**
 * The vendor's own words in an error answer, short: `detail` (a string, `{ message }` or FastAPI's `[{ loc, msg }]`),
 * `error` (a string or `{ message }`) or `message`. Null when the body says nothing readable.
 */
function vendorDetail(json: unknown) {
  const fromList = (list: unknown[]) => list.filter(isRecord).slice(0, 3).map((d) => `${Array.isArray(d.loc) ? `${d.loc.filter((x) => typeof x === 'string' || typeof x === 'number').join('.')}: ` : ''}${typeof d.msg === 'string' ? d.msg : typeof d.message === 'string' ? d.message : ''}`).filter((s) => s.trim()).join('; ');
  const pick = (v: unknown): string | null => {
    if (typeof v === 'string') return v;
    if (Array.isArray(v)) return fromList(v);
    if (isRecord(v)) return typeof v.message === 'string' ? v.message : typeof v.msg === 'string' ? v.msg : null;
    return null;
  };
  if (!isRecord(json)) return null;
  for (const key of ['detail', 'error', 'message', 'errors']) {
    const said = pick(json[key]);
    if (typeof said === 'string' && said.trim()) return said;
  }
  return null;
}

/** The longest vendor-suggested rewrite quoted in a prompt-refused fix. */
const MAX_SUGGESTION = 400;

/**
 * A refusal the card's `limits.refused` names (ElevenLabs' 400 bad_prompt: a music prompt naming an artist, band or
 * show) as `prompt-refused`: the rule's `fix` says how to reword, followed by the vendor's own suggested rewrite when
 * the error body holds one at the rule's `suggestion` path (one line, redacted, capped). The key stays valid and
 * nothing says stop: the same request sent again is refused again.
 */
function promptRefused(card: LoadedCard, status: number, rule: Record<string, unknown>, text: string, said: string, redact: Redact) {
  let suggested = null;
  if (typeof rule.suggestion === 'string') {
    try {
      const value = extractPath(JSON.parse(text), rule.suggestion);
      if (typeof value === 'string' && value.trim()) suggested = visibleText(redact(oneLine(normalizeText(value)))).slice(0, MAX_SUGGESTION);
    } catch {
      // not JSON: no suggestion to quote
    }
  }
  const how = typeof rule.fix === 'string' && rule.fix.trim() ? visibleText(oneLine(rule.fix)).slice(0, 600) : 'reword the request as the vendor message says';
  return brokerError('prompt-refused', `${card.id} refused what the request asks for (HTTP ${status} ${oneLine(rule.match)}); the key is fine and stays valid${said}`, {
    status,
    ...(suggested ? { suggestion: suggested } : {}),
    fix: `${how}${suggested ? `; ${card.id} suggests: "${suggested}"` : ''}; change the request and send it again (the same request is refused again; not a stop and not a bad key)`,
  });
}

/**
 * A non-2xx final response as a broker error (401/403 also mark a stored credential invalid; a 403 not when the card's
 * key check, run then through `checkKey`, accepts the key: that is `http-error`, a request the key may not make). A refusal the card's
 * `limits.planLimit` names (ElevenLabs' 403 subscription_required: a format or feature above the plan) is `plan-limit`:
 * the key stays valid and nothing says stop. A refusal its `limits.refused` names (ElevenLabs' 400 bad_prompt) is
 * `prompt-refused` (`promptRefused`). An answer the card's `limits.noCredits` names (ElevenLabs' 401
 * quota_exceeded, checked before the 401/403 refused-key rule), a 402, or a 429/400 whose body says the account
 * is out of credits (OpenAI's insufficient_quota: `isOutOfCredits`) is `no-credits` and leaves the key valid; an answer
 * the card's `limits.busy` names (too many requests in flight) is `busy`, after the broker already sent it again; any
 * other 429 is `rate-limited`. Under a "stop" policy (services.<id>.onOutOfCredits, else services.onOutOfCredits) both
 * no-credits and invalid-key say stop. `text` is the body when already read.
 */
async function statusFailure(res: Response, { card, cred, sentKey, redact, now, markState, relay, projectRoot, text: given = null, busy = null, slotLimit = null, cap = null, checkKey = null, bodyError = null }: { card: LoadedCard; cred: ResolvedCredential | null; sentKey: boolean; redact: Redact; now: () => number; markState: (state: CredentialMeta['state']) => void; relay: RelayContext | undefined; projectRoot: string | null | undefined; text?: string | null; busy?: { tries: number; waitedMs: number } | null; slotLimit?: number | null; cap?: Record<string, unknown> | null; checkKey?: (() => Promise<string | null>) | null; bodyError?: { path: string; value: string } | null }) {
  const status = res.status;
  const text = typeof given === 'string' ? given : await readErrorText(res);
  const snippet = errorSnippet(text, contentTypeOf(res), redact);
  const said = snippet ? `: ${snippet}` : '';
  const limits = isRecord(card.limits) ? card.limits : {};
  const planRule = sentKey && cred ? matchRule(limits.planLimit, status, text) : null;
  if (planRule) {
    const fix = typeof planRule.fix === 'string' && planRule.fix.trim() ? visibleText(oneLine(planRule.fix)).slice(0, 600) : "use a feature or output format the plan includes (the card's notes say which need a higher tier)";
    return brokerError('plan-limit', `${card.id} refused the request: the account's plan does not include it (HTTP ${status} ${oneLine(planRule.match)}); the key is fine and stays valid${said}`, {
      status,
      fix: `${fix}; not a stop and not a bad key: change the request, or ask the user about a higher plan`,
    });
  }
  const refusedRule = matchRule(limits.refused, status, text);
  if (refusedRule) return promptRefused(card, status, refusedRule, text, said, redact);
  // out of credits whatever the status (ElevenLabs answers 401 quota_exceeded): the key is fine, the hold starts
  if (sentKey && cred && matchRule(limits.noCredits, status, text)) {
    const credit = creditPolicy(projectRoot, card, cap);
    return noCreditsFailure(card, cred.name, status, said, credit.policy, credit);
  }
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  const docs = isNonEmpty(cap?.docs) ? ` (${oneLine(cap.docs).slice(0, 200)})` : '';
  const detail = vendorDetail(json);
  const vendorSays = detail ? `the vendor says: ${redact(oneLine(normalizeText(detail))).slice(0, 300)}; ` : '';
  if ((status === 401 || status === 403) && sentKey && cred) {
    // A 403 can also be a request the key may not make: the card's key check accepting the key says so
    if (status === 403 && checkKey && (await checkKey()) === 'valid') {
      // the same evidence `keys test` accepts: a key stored as invalid or unverified is valid again
      if (cred.state !== 'valid') markState('valid');
      return brokerError('http-error', `${card.id} refused this request (HTTP 403), but its key check accepts the key, so the key stays valid${said}`, {
        status,
        fix: `${vendorSays}the key or account may not have access to this model, feature or region: use one the account includes (check the request against the API docs${docs}), or ask the user about access`,
      });
    }
    markState('invalid');
    const credit = creditPolicy(projectRoot, card, cap);
    return invalidKeyFailure(card, cred, status, said, relay, credit.policy, credit);
  }
  if (isOutOfCredits(status, json, text, { provider: card.id })) {
    const credit = creditPolicy(projectRoot, card, cap);
    return noCreditsFailure(card, cred?.name ?? card.id, status, said, credit.policy, { ...credit, held: Boolean(sentKey && cred) });
  }
  const retryAfter = status === 429 || status === 503 ? retryAfterSeconds(res.headers.get('retry-after'), now()) : null;
  const busyRule = matchRule(limits.busy, status, text);
  if (busyRule) {
    const plan = vendorConcurrency(text);
    const atOnce = slotLimit ?? plan;
    const again = busy?.tries ? `PixelRiver already waited ${Math.round((busy.waitedMs ?? 0) / 1000)} s and sent it again ${busy.tries} time${busy.tries === 1 ? '' : 's'}; ` : '';
    return brokerError('busy', `${card.id} is busy: too many requests in flight on the account (HTTP ${status} ${oneLine(busyRule.match)})${said}`, {
      status,
      retryAfter: retryAfter ?? 30,
      fix: `not a rate-limit stop: ${again}wait 20-30 s and retry${atOnce ? `, running at most ${atOnce} ${card.id} call${atOnce === 1 ? '' : 's'} at once` : ''}${plan ? ` (the plan allows ${plan}, shared by every project on the key)` : ''}`,
    });
  }
  if (status === 429) {
    return brokerError('rate-limited', `${card.id} is rate limiting (HTTP 429)${retryAfter !== null ? `, retry after ${retryAfter} s` : ''}${said}`, {
      status,
      ...(retryAfter !== null ? { retryAfter } : {}),
      fix: 'wait, then retry; poll less often (--every)',
    });
  }
  if (bodyError) {
    const named = redact(oneLine(normalizeText(bodyError.value))).slice(0, 100);
    return brokerError('http-error', `${card.id} refused the request: its answer is HTTP ${status}, but ${bodyError.path} says ${named}${said}`, {
      status,
      fix: `${vendorSays}not a success: fix the request against the API docs${docs}, or ask the user about the account; the same request is refused again`,
    });
  }
  const what = status >= 300 && status < 400 ? ' (a redirect without a Location)' : '';
  const fix = detail ? `${vendorSays}fix the request against the API docs${docs}` : `read the vendor message; check the request against the API docs${docs}`;
  return brokerError('http-error', `${card.id} returned HTTP ${status}${what}${said}`, { status, fix });
}
