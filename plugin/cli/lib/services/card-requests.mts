// Card requests: how a provider card says to validate a key (and read a balance), run generically.
// A card request is card data (`auth.check`, `auth.balance`); this module is the only code that runs it.
//
// Safety, enforced again here at runtime even though `validateCard` already checks it:
//   - only GET/HEAD unless the request says `"safe": true`;
//   - no `{field}` placeholder in a URL, no credentials embedded in a URL;
//   - https, except loopback hosts (127.0.0.1, localhost, [::1]);
//   - the host must be in the card's `auth.apiHosts` (exact host and port);
//   - redirects are never followed, so a credential cannot be bounced to another host;
//   - every message we return is scrubbed of all known credential values.
import { errorCode, errorMessage, field, isRecord } from '../guards.mts';
import { CliError } from '../output.mts';
import { HEADER_NAME_RE, PLACEHOLDER_RE as CARD_PLACEHOLDER_RE, hostAllowed, isLoopbackUrl, isStatusList, cardRequestMethod } from './cards.mts';
import { makeRedactor } from './redact.mts';

type Redactor = ReturnType<typeof makeRedactor>;

const DEFAULT_TIMEOUT_MS = 10_000;
/** Most of a response body we keep: a check or balance answer is small. */
const MAX_BODY_BYTES = 1024 * 1024;
/** Most vendor text that goes into an error message. */
const MAX_SNIPPET = 200;
const DEFAULT_VALID = Object.freeze([200]);
const DEFAULT_INVALID = Object.freeze([401, 403]);

/** `{name}` as used by card header templates (the card validator's own pattern). */
const PLACEHOLDER_SOURCE = CARD_PLACEHOLDER_RE.source;
const HEADER_PLACEHOLDER_RE = new RegExp(PLACEHOLDER_SOURCE, 'g');
const PLACEHOLDER_RE = new RegExp(PLACEHOLDER_SOURCE);
/** CR, LF and NUL would let a template or a value smuggle in another header. */
const HEADER_UNSAFE_RE = /[\r\n\0]/;
/** Largest delay a timer takes (2^31-1 ms, about 24.8 days); a bigger one fires at once. */
const MAX_TIMER_MS = 2 ** 31 - 1;
const ARRAY_INDEX_RE = /^(0|[1-9][0-9]*)$/;

const missing = (v: unknown) => v === undefined || v === null;

/** @param rule @param message */
function refuse(rule: string, message: string) {
  return new CliError(message, 1, { rule });
}

// ---------------------------------------------------------------------------------------------
// headers and extraction

/**
 * Fill `{name}` placeholders in a header template from credential field values. A placeholder whose
 * value is missing or empty throws `missing credential field "<name>"`. The whole rendered value
 * (template text plus substituted values) is refused if it holds CR, LF or NUL, and a header name
 * that is not a token is refused; those messages name only the header (never a value), and not at
 * all for a bad name.
 * @param values credential field name to value
 */
export function renderHeaders(template: Record<string, string>, values: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, tpl] of Object.entries(isRecord(template) ? template : {})) {
    if (!HEADER_NAME_RE.test(name)) throw refuse('header', 'a header name is not valid');
    // A function replacer keeps `$&` and friends in a value literal; one pass means a value that
    // looks like a placeholder is never expanded again.
    const rendered = String(tpl).replace(HEADER_PLACEHOLDER_RE, (_match, field) => {
      const value = isRecord(values) && Object.hasOwn(values, field) ? values[field] : undefined;
      if (typeof value !== 'string' || value === '') throw new CliError(`missing credential field "${field}"`);
      return value;
    });
    if (HEADER_UNSAFE_RE.test(rendered)) throw refuse('header', `header "${name}" holds a line break or NUL, which cannot go in a header`);
    out[name] = rendered;
  }
  return out;
}

/**
 * The auth header entries that reference no credential field (API-version headers and the like). They are
 * not credential headers: the negative control keeps them, and they still never go to a download host.
 */
export function staticHeaders(template: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(isRecord(template) ? template : {}).filter(([, tpl]) => !PLACEHOLDER_RE.test(String(tpl))));
}

/**
 * Read `a.b.0.c` from parsed JSON: object keys by own property, array elements by index. Anything
 * missing (or an empty segment, or an inherited name such as `constructor`) gives `undefined`.
 */
export function extractPath(obj: any, dotPath: unknown): any {
  if (typeof dotPath !== 'string' || dotPath === '') return undefined;
  let cur = obj;
  for (const seg of dotPath.split('.')) {
    if (Array.isArray(cur)) {
      if (!ARRAY_INDEX_RE.test(seg)) return undefined;
      cur = cur[Number(seg)];
    } else if (isRecord(cur) && seg !== '' && Object.hasOwn(cur, seg)) {
      cur = cur[seg];
    } else {
      return undefined;
    }
  }
  return cur;
}

/**
 * Apply a request `extract` map (name to dot path) to a JSON text. Only strings, numbers and
 * booleans are kept; strings are scrubbed. Missing paths, objects and nulls are skipped.
 * Known limitations (messages only): a HEAD request with an extract map gets `{}` rather than "not JSON", and a body
 * over the read cap is reported as "not JSON" rather than "too large". The `valid`/`invalid` status lists of a
 * request are checked by `validateCard` and again at runtime (`assertCardRequestSafe`).
 */
function extractFrom(map: unknown, text: string, redactor: Redactor): { json: boolean; extract: Record<string, string | number | boolean> } {
  const extract: Record<string, string | number | boolean> = {};
  if (!isRecord(map) || Object.keys(map).length === 0) return { json: true, extract };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { json: false, extract };
  }
  for (const [name, dotPath] of Object.entries(map)) {
    if (name === '__proto__') continue;
    const value = extractPath(parsed, dotPath);
    if (typeof value === 'string') extract[name] = redactor.redact(value);
    else if (typeof value === 'number' || typeof value === 'boolean') extract[name] = value;
  }
  return { json: true, extract };
}

// ---------------------------------------------------------------------------------------------
// safety

function statusList(value: unknown, which: string): readonly number[] {
  if (missing(value)) return which === 'valid' ? DEFAULT_VALID : DEFAULT_INVALID;
  if (!isStatusList(value)) {
    throw refuse('status', `card request "${which}" must be a non-empty array of HTTP status codes`);
  }
  return value as number[];
}

/**
 * The URL rules every request that may carry a credential obeys (card requests and the broker): a valid absolute
 * URL, no `{field}` placeholder (credentials go in headers only), no embedded credentials, and https (http
 * only for 127.0.0.1, localhost or [::1]). Host membership is the caller's check. Throws a `CliError` whose
 * `details.rule` is `placeholder`, `url` or `https`; messages never echo the URL.
 * @param [what] how messages name the URL
 */
export function safeRequestUrl(value: string, what: string = 'request URL'): URL {
  if (typeof value !== 'string' || value === '') throw refuse('url', `${what} is missing`);
  if (PLACEHOLDER_RE.test(value)) throw refuse('placeholder', `${what} must not contain {field} placeholders`);
  let url;
  try {
    url = new URL(value);
  } catch {
    throw refuse('url', `${what} is not a valid URL`);
  }
  if (url.username || url.password) throw refuse('url', `${what} must not embed credentials`);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopbackUrl(url.href))) {
    throw refuse('https', `${what} must use https (http is allowed only for 127.0.0.1, localhost or [::1])`);
  }
  return url;
}

/**
 * Check a card request against its provider card before any HTTP request is built. Throws a `CliError` whose
 * `details.rule` names the rule (`card-request`, `method`, `url`, `placeholder`, `https`, `host`,
 * `status`). Messages never echo the URL. The returned `invalid` list always includes 401 and 403
 * (a vendor refusing the key is `invalid` whatever the card request lists); `valid` defaults to `[200]`.
 * @param request an `auth.check` or `auth.balance` object
 * @param provider the provider card
 */
export function assertCardRequestSafe(request: any, provider: any): { method: string; url: URL; valid: readonly number[]; invalid: readonly number[] } {
  if (!isRecord(request)) throw refuse('card-request', 'the provider card has no such request');
  const auth = isRecord(provider) && isRecord(provider.auth) ? provider.auth : null;
  if (!auth) throw refuse('card-request', 'the provider card has no auth section');

  const method = cardRequestMethod(request);
  if (method === null) throw refuse('method', 'card request method must be GET or HEAD (anything else needs "safe": true)');

  if (typeof request.url !== 'string' || request.url === '') throw refuse('url', 'card request has no url');
  const url = safeRequestUrl(request.url, 'card request URL');
  if (!hostAllowed(url, auth.apiHosts)) throw refuse('host', `card request URL host "${url.host}" is not in the card's apiHosts`);

  const invalid = [...new Set([...statusList(request.invalid, 'invalid'), ...DEFAULT_INVALID])];
  return { method, url, valid: statusList(request.valid, 'valid'), invalid };
}

// ---------------------------------------------------------------------------------------------
// sending

/** Every credential field value, as `makeRedactor` wants it. */
function redactorFor(values: unknown) {
  const secrets = Object.entries(isRecord(values) ? values : {})
    .filter(([, value]) => typeof value === 'string')
    .map(([name, value]) => ({ name, value }) as { name: string; value: string }); // the typeof filter above proves it
  return makeRedactor(secrets);
}

/**
 * The text of a response, reading at most about `max` bytes: once more than `max` bytes have arrived the
 * body is cancelled and `over` is true (`text` then holds what was read, possibly a little over `max`).
 */
export async function readCapped(res: Response, max: number = MAX_BODY_BYTES): Promise<{ text: string; over: boolean }> {
  if (res && res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let bytes = 0;
    let over = false;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      text += decoder.decode(value, { stream: true });
      if (bytes > max) {
        over = true;
        await reader.cancel().catch(() => {});
        break;
      }
    }
    return { text: text + decoder.decode(), over };
  }
  if (res && typeof res.text === 'function') {
    const text = String(await res.text());
    return { text: text.slice(0, max), over: text.length > max };
  }
  return { text: '', over: false };
}

/** Collapse whitespace (line breaks included) to single spaces and bound the length. */
const oneLine = (text: unknown) => String(text).replace(/\s+/g, ' ').trim().slice(0, MAX_SNIPPET);

/** A short, scrubbed, single-line description of a failed request. */
function describeFailure(err: unknown, timeoutMs: number, redactor: Redactor) {
  if (err && (field(err, 'name') === 'TimeoutError' || field(err, 'name') === 'AbortError')) return `request timed out after ${timeoutMs} ms`;
  const errMessage = errorMessage(err);
  const message = err && typeof errMessage === 'string' && errMessage ? errMessage : 'request failed';
  const code = err && (field(field(err, 'cause'), 'code') ?? errorCode(err));
  return oneLine(redactor.redact(`network error: ${message}${typeof code === 'string' ? ` (${code})` : ''}`));
}

/** `<what> returned HTTP <status>`, plus a scrubbed, bounded snippet of what the vendor said. */
function statusError(what: string, status: number, text: string, redactor: Redactor) {
  const note = status >= 300 && status < 400 ? ' (redirects are not followed)' : '';
  const snippet = oneLine(redactor.redact(text ?? ''));
  return `${what} returned HTTP ${status}${note}${snippet ? `: ${snippet}` : ''}`;
}

/**
 * One request, never throwing: `{ status, text }` or `{ error }` (scrubbed).
 */
async function attempt({ fetchImpl, target, headers, timeoutMs, redactor }: { fetchImpl: typeof fetch; target: ReturnType<typeof assertCardRequestSafe>; headers: Record<string, string>; timeoutMs: number; redactor: Redactor }): Promise<{ status: number; text: string } | { error: string }> {
  try {
    const res = await fetchImpl(target.url.href, {
      method: target.method,
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = target.method === 'HEAD' ? '' : (await readCapped(res)).text;
    return { status: res.status, text };
  } catch (err) {
    return { error: describeFailure(err, timeoutMs, redactor) };
  }
}

/** Request headers common to the keyed request and the negative control; the card's auth headers win. */
function requestHeaders(authHeaders: Record<string, string>) {
  const headers = { ...authHeaders };
  if (!Object.keys(headers).some((h) => h.toLowerCase() === 'accept')) headers.accept = 'application/json';
  return headers;
}

/**
 * A usable timeout: a positive number rounded up to a whole millisecond and clamped to [1, 2^31-1]
 * (`AbortSignal.timeout` rejects a fraction, and a larger value would fire at once). Anything else
 * (NaN, zero, negative, not a number) falls back to the default.
 */
function timeoutOf(ms: unknown) {
  if (typeof ms !== 'number' || Number.isNaN(ms) || ms <= 0) return DEFAULT_TIMEOUT_MS;
  return Math.min(Math.max(Math.ceil(ms), 1), MAX_TIMER_MS);
}
const is2xx = (status: number) => status >= 200 && status < 300;
/**
 * The control differs from the keyed request only in the credential headers, so a 4xx refusal it
 * gets (400, 404, 422, ...) is the vendor saying "not without the key". Not 408 (request timeout)
 * or 429 (rate limit): those say nothing about the key.
 */
const isDeterministicRefusal = (status: number) => status >= 400 && status < 500 && status !== 408 && status !== 429;

// ---------------------------------------------------------------------------------------------
// check and balance

export type CheckState = 'valid'|'invalid'|'non-discriminating'|'unverified';
export type CheckResult = { state: CheckState, status: number|null, negativeStatus: number|null, extract: Record<string, string|number|boolean>, error: string|null };

/**
 * Run a provider's `auth.check` request: send it with the rendered auth headers, then (only when that
 * was accepted) again as a negative control: the same request without the key, that is with only the
 * auth headers that reference no credential field (static ones such as an API version).
 *
 * | keyed status                  | negative control                                    | state                |
 * |-------------------------------|-----------------------------------------------------|----------------------|
 * | in `invalid` (401/403 always) | not sent                                            | `invalid`            |
 * | in `valid`                    | 2xx or in `valid`                                   | `non-discriminating` |
 * | in `valid`                    | in `invalid`, or any 4xx except 408 and 429         | `valid`              |
 * | in `valid`                    | 3xx, 408, 429, 5xx, network error or timeout        | `unverified`         |
 * | network error, timeout, 5xx, or any other status | not sent                         | `unverified`         |
 *
 * `valid` defaults to `[200]`; `invalid` is whatever the request lists plus 401 and 403. `valid` means
 * the vendor accepted the key, not that it has credit. `unverified` carries a scrubbed one-line
 * `error`. Throws `CliError` for an unsafe request or a missing credential field.
 */
export async function runCheck({ provider, values, fetch: fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS }: { provider: any; values: Record<string, string>; fetch?: typeof fetch; timeoutMs?: number }): Promise<CheckResult> {
  const request = provider?.auth?.check;
  if (!isRecord(request)) throw new CliError('the provider card has no check request');
  const target = assertCardRequestSafe(request, provider);
  const keyedHeaders = requestHeaders(renderHeaders(provider.auth.headers, values));
  // The control is the same request minus the key: static auth headers (API version and the like)
  // stay, every entry that references a credential field goes.
  const controlHeaders = requestHeaders(renderHeaders(staticHeaders(provider.auth.headers), {}));
  const redactor = redactorFor(values);
  const ms = timeoutOf(timeoutMs);
  const result = (state: CheckState, status: number | null = null, negativeStatus: number | null = null, error: string | null = null, extract: Record<string, string | number | boolean> = {}): CheckResult => ({ state, status, negativeStatus, extract, error });

  const keyed = await attempt({ fetchImpl, target, headers: keyedHeaders, timeoutMs: ms, redactor });
  if ('error' in keyed) return result('unverified', null, null, keyed.error);
  const status = keyed.status;
  if (target.invalid.includes(status)) return result('invalid', status);
  if (status >= 500) return result('unverified', status, null, statusError('the check request', status, keyed.text, redactor));
  if (!target.valid.includes(status)) return result('unverified', status, null, statusError('the check request', status, keyed.text, redactor));

  // The key was accepted. Would the vendor have said the same to nobody?
  const bare = await attempt({ fetchImpl, target, headers: controlHeaders, timeoutMs: ms, redactor });
  if ('error' in bare) return result('unverified', status, null, `negative control (no key) failed: ${bare.error}`);
  const negativeStatus = bare.status;
  if (is2xx(negativeStatus) || target.valid.includes(negativeStatus)) return result('non-discriminating', status, negativeStatus);
  if (target.invalid.includes(negativeStatus) || isDeterministicRefusal(negativeStatus)) {
    return result('valid', status, negativeStatus, null, extractFrom(request.extract, keyed.text, redactor).extract);
  }
  return result('unverified', status, negativeStatus, statusError('the negative control (no key)', negativeStatus, bare.text, redactor));
}

/**
 * Run a provider's `auth.balance` request and pull the values named in its `extract` map (name to
 * dot path) out of the JSON response. `ok` is true when the vendor answered with a `valid` status
 * (default 200) and, if extraction was asked for, the body was JSON. Transport problems and bad
 * statuses give `ok: false` with a scrubbed `error`; an unsafe request or a missing credential field
 * throws `CliError`.
 */
export async function runBalance({ provider, values, fetch: fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS }: { provider: any; values: Record<string, string>; fetch?: typeof fetch; timeoutMs?: number }): Promise<{ ok: boolean; status: number | null; extract: Record<string, string | number | boolean>; error: string | null }> {
  const request = provider?.auth?.balance;
  if (!isRecord(request)) return { ok: false, status: null, extract: {}, error: 'the provider card has no balance request' };
  const target = assertCardRequestSafe(request, provider);
  const headers = requestHeaders(renderHeaders(provider.auth.headers, values));
  const redactor = redactorFor(values);

  const res = await attempt({ fetchImpl, target, headers, timeoutMs: timeoutOf(timeoutMs), redactor });
  if ('error' in res) return { ok: false, status: null, extract: {}, error: res.error };
  if (!target.valid.includes(res.status)) {
    return { ok: false, status: res.status, extract: {}, error: statusError('the balance request', res.status, res.text, redactor) };
  }
  const { json, extract } = extractFrom(request.extract, res.text, redactor);
  if (!json) return { ok: false, status: res.status, extract: {}, error: 'the balance response was not JSON' };
  return { ok: true, status: res.status, extract, error: null };
}
