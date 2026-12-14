// Probes: the plain GET requests `pixelriver services add` and `check` use to see whether a card still matches the
// vendor's docs. A card is untrusted input, so probes are untrusted-content operations:
//   - GET only (HEAD for a HEAD check), https, or http on loopback; never a credential (the check URL gets only
//     the headers that name no credential, such as an API version);
//   - public hosts only: a URL whose host is a private, link-local, CGNAT, ULA, unspecified or IPv4-mapped IP
//     literal is refused, and loopback (127/8, ::1, localhost, *.localhost, [::ffff:127.0.0.1]) is probed only
//     when the caller says so (a card the user approved, or the card `add` is adding);
//   - one time budget per probe (10 s) and per card (30 s: probes not started in time are reported as skipped);
//   - redirects are followed by hand and only inside the origin they started at; one that leaves it is
//     reported ("redirects to another host") and never followed;
//   - at most 1 MB of a body is read, and only for llms.txt; a report holds status numbers and short fixed
//     phrases, never a byte of a response body, and shows a URL without its query.
// A failed probe is a warning in the result; it is never an error. The DNS name of a public host can still
// resolve to a private address; probes carry no credential and show no body, which is what bounds that.
import { field, isRecord } from '../guards.mts';
import { CliError } from '../output.mts';
import { visibleText } from './pages.mts';
import { assertCardRequestSafe, readCapped, renderHeaders, safeRequestUrl, staticHeaders } from './card-requests.mts';

export const PROBE_TIMEOUT_MS = 10_000;
/** Time budget per card: probes still waiting when it is spent are reported as skipped. */
export const CARD_BUDGET_MS = 30_000;
/** Most of an llms.txt body that is read. Other pages are not read at all. */
export const PROBE_MAX_BODY = 1024 * 1024;
const PROBE_MAX_REDIRECTS = 3;
/** Page URLs fetched per card; the rest are listed as skipped. The check URL is probed on top of these. */
export const MAX_PAGE_PROBES = 30;
const PROBE_CONCURRENCY = 4;
const LLMS_PATH_RE = /\/llms(-full)?\.txt$/i;
const USER_AGENT = 'pixelriver-services-probe';

const isText = (v: unknown): v is string => typeof v === 'string' && v !== '';

/** What a probe is about: its card field, its kind and the URL as shown. */
type ProbeBase = { ref: string; kind: 'llms' | 'docs' | 'check'; url: string };
/** The record of one probe: `ok: null` is not probed, `stale: true` a definite mismatch. */
export type Probe = ProbeBase & { ok: boolean | null; status: number | null; stale: boolean; problem?: string };
/** What one request saw: the status, and for a redirect where it leads. */
type ProbeResponse = { status: number; contentType?: string; text?: string; redirect?: { host: string; scheme: string; sameHost: boolean }; tooManyRedirects?: boolean; badRedirect?: boolean };
/** The settings of one card's run. */
type ProbeRun = { fetchImpl: typeof fetch; timeoutMs: number; allowLoopback: boolean; deadline: number };

/** One line of text for a terminal or a report: whitespace collapsed, control and bidi characters made visible. */
export function oneLine(value: unknown, max = 200) {
  return visibleText(String(value ?? '').replace(/\s+/g, ' ').trim()).slice(0, max);
}

// ------------------------------------------------------------------------------------------- addresses

function parseIPv4(text: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((n) => n <= 255) ? parts : null;
}

/** Eight 16-bit groups, or null. Accepts `::` compression and an embedded dotted IPv4 tail. */
function parseIPv6(input: string): number[] | null {
  let s = input.toLowerCase();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  if (!s.includes(':') || !/^[0-9a-f:.]+$/.test(s)) return null;
  if (s.includes('.')) {
    const cut = s.lastIndexOf(':');
    const v4 = parseIPv4(s.slice(cut + 1));
    if (!v4) return null;
    s = `${s.slice(0, cut + 1)}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] === '' ? [] : halves[0].split(':');
  let groups = head;
  if (halves.length === 2) {
    const tail = halves[1] === '' ? [] : halves[1].split(':');
    const fill = 8 - head.length - tail.length;
    if (fill < 1) return null;
    groups = [...head, ...Array(fill).fill('0'), ...tail];
  }
  if (groups.length !== 8) return null;
  const nums = groups.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : Number.NaN));
  return nums.some(Number.isNaN) ? null : nums;
}

function classifyV4([a, b, c]: number[]) {
  if (a === 127) return 'loopback';
  if (a === 0 || a === 10 || a >= 224) return 'blocked'; // "this network", private, multicast and reserved (incl. broadcast)
  if (a === 100 && b >= 64 && b <= 127) return 'blocked'; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return 'blocked'; // link-local
  if (a === 172 && b >= 16 && b <= 31) return 'blocked';
  if (a === 192 && b === 168) return 'blocked';
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return 'blocked'; // IETF protocol and documentation blocks
  if (a === 198 && (b === 18 || b === 19)) return 'blocked'; // benchmarking
  if ((a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)) return 'blocked'; // documentation
  return 'public';
}

function classifyV6(g: number[]) {
  if (g.every((n) => n === 0)) return 'blocked'; // ::
  if (g.slice(0, 7).every((n) => n === 0) && g[7] === 1) return 'loopback'; // ::1
  if (g.slice(0, 5).every((n) => n === 0) && g[5] === 0xffff) {
    // IPv4-mapped: only 127.0.0.1 is loopback; any other mapped address is refused (it names an IPv4 host by a side door)
    return g[6] === 0x7f00 && g[7] === 1 ? 'loopback' : 'blocked';
  }
  if (g.slice(0, 4).every((n) => n === 0) && g[4] === 0xffff && g[5] === 0) return 'blocked'; // IPv4-translated ::ffff:0:a.b.c.d
  if (g.slice(0, 6).every((n) => n === 0)) return 'blocked'; // IPv4-compatible ::a.b.c.d
  if ((g[0] & 0xfe00) === 0xfc00) return 'blocked'; // ULA fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80) return 'blocked'; // link-local fe80::/10
  if ((g[0] & 0xffc0) === 0xfec0) return 'blocked'; // site-local fec0::/10 (deprecated, still routed on some networks)
  if ((g[0] & 0xff00) === 0xff00) return 'blocked'; // multicast
  if (g[0] === 0x64 && g[1] === 0xff9b) return 'blocked'; // NAT64 (reaches IPv4 hosts)
  if (g[0] === 0x2002) return 'blocked'; // 6to4
  if (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0xdb8)) return 'blocked'; // Teredo, documentation
  return 'public';
}

/** `text` without its trailing dots: one scan back from the end (a regex for this backtracks quadratically on long runs of dots). */
function stripTrailingDots(text: string) {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 46) end -= 1;
  return text.slice(0, end);
}

/**
 * What a URL's host is for a probe: `loopback` (127/8, ::1, `localhost`, `*.localhost`, [::ffff:127.0.0.1]),
 * `blocked` (a private, link-local, CGNAT, ULA, unspecified, multicast/reserved or IPv4-mapped IP literal, or a
 * host written as an IP number in some odd way) or `public` (any other name or address).
 * @param hostname a URL's hostname (an IPv6 literal with or without brackets)
 */
export function classifyHost(hostname: string): 'loopback' | 'blocked' | 'public' {
  let host = stripTrailingDots(String(hostname ?? '').toLowerCase());
  if (host === 'localhost' || host.endsWith('.localhost')) return 'loopback';
  if (host === '') return 'blocked';
  if (/^[0-9a-fx.]+$/.test(host) && /\d/.test(host) && !host.includes(':')) {
    // a number-like host (2130706433, 0x7f.1, 017700000001): the URL parser's dotted form is what a request would use
    try {
      host = new URL(`http://${host}`).hostname;
    } catch {
      return 'blocked';
    }
  }
  const v4 = parseIPv4(host);
  if (v4) return classifyV4(v4);
  if (host.includes(':') || host.startsWith('[')) {
    const v6 = parseIPv6(host);
    return v6 ? classifyV6(v6) : 'blocked';
  }
  return /^[0-9.]+$/.test(host) ? 'blocked' : 'public';
}

// ---------------------------------------------------------------------------------------- requests

/** A probe the address rules refuse: `blocked` is a failure worth a warning, `loopback` only "not probed". */
class ProbeRefused extends Error {
  kind: 'blocked' | 'loopback';
  constructor(kind: 'blocked' | 'loopback', message: string) {
    super(message);
    this.kind = kind;
  }
}

function gateUrl(url: URL, allowLoopback: boolean) {
  const where = classifyHost(url.hostname);
  if (where === 'blocked') {
    throw new ProbeRefused('blocked', 'not probed: the host is a private, link-local or otherwise reserved network address (probes reach public hosts only)');
  }
  if (where === 'loopback' && !allowLoopback) {
    throw new ProbeRefused('loopback', 'not probed: a loopback address named by a card the user has not approved');
  }
}

/** The URL as shown in a report: origin and path only (a query string can hold a secret). */
function shownUrl(value: string) {
  try {
    const u = new URL(value);
    return oneLine(`${u.origin}${u.pathname}`, 160);
  } catch {
    return oneLine(String(value).split(/[?#]/)[0], 120);
  }
}

async function discard(res: Response) {
  try {
    await res.body?.cancel();
  } catch {
    // nothing to release
  }
}

/** A content type reduced to `type/subtype` in lower case; '' when absent or not well formed. */
function contentTypeOf(res: Response) {
  const raw = String(res.headers?.get?.('content-type') ?? '').split(';')[0].trim().toLowerCase();
  return /^[a-z0-9][a-z0-9.+-]{0,40}\/[a-z0-9][a-z0-9.+-]{0,60}$/.test(raw) ? raw : '';
}

/**
 * One probe request. Redirects are followed by hand and only inside the origin they started at (one that
 * leaves it is reported, not followed). `wantBody` reads at most PROBE_MAX_BODY bytes; otherwise the body is
 * dropped unread. Throws ProbeRefused for an address the rules refuse, and on a transport failure.
 */
async function fetchProbe({ fetchImpl, url, method = 'GET', headers, timeoutMs, wantBody = false, allowLoopback }: { fetchImpl: typeof fetch; url: string; method?: string; headers: Record<string, string>; timeoutMs: number; wantBody?: boolean; allowLoopback: boolean }): Promise<ProbeResponse> {
  const signal = AbortSignal.timeout(timeoutMs);
  let target = safeRequestUrl(url, 'probe URL');
  gateUrl(target, allowLoopback);
  for (let hop = 0; ; hop++) {
    const res = await fetchImpl(target.href, { method, headers, redirect: 'manual', signal });
    const status = res.status;
    if (status >= 300 && status < 400) {
      await discard(res);
      let next = null;
      try {
        const location = res.headers?.get?.('location');
        next = location ? new URL(location, target) : null;
      } catch {
        next = null;
      }
      if (!next) return { status, badRedirect: true };
      if (next.origin !== target.origin) {
        return { status, redirect: { host: next.host, scheme: next.protocol.replace(':', ''), sameHost: next.hostname === target.hostname } };
      }
      if (hop >= PROBE_MAX_REDIRECTS) return { status, tooManyRedirects: true };
      target = safeRequestUrl(next.href, 'probe URL');
      continue;
    }
    const contentType = contentTypeOf(res);
    if (!wantBody || method === 'HEAD') {
      await discard(res);
      return { status, contentType, text: '' };
    }
    const { text } = await readCapped(res, PROBE_MAX_BODY);
    return { status, contentType, text };
  }
}

/** A short, fixed-vocabulary description of a transport failure (never the exception text, which can quote the response). */
function failureText(err: unknown, timeoutMs: number) {
  if (field(err, 'name') === 'TimeoutError' || field(err, 'name') === 'AbortError') return `request timed out after ${timeoutMs} ms`;
  if (err instanceof CliError) return `not probed: ${oneLine(err.message, 120)}`;
  const code = field(field(err, 'cause'), 'code') ?? field(err, 'code');
  return `network error${typeof code === 'string' && /^[A-Z0-9_]{2,40}$/.test(code) ? ` (${code})` : ''}`;
}

/** The probe record for something that could not be fetched at all. */
function unreachable(base: ProbeBase, err: unknown, timeoutMs: number): Probe {
  if (err instanceof ProbeRefused) {
    return { ...base, ok: err.kind === 'loopback' ? null : false, status: null, stale: false, problem: err.message };
  }
  return { ...base, ok: false, status: null, stale: false, problem: failureText(err, timeoutMs) };
}

/** What a redirect that leaves the origin says. It is inconclusive: sites move between www and bare names and back. */
function redirectText(redirect: { host: string; scheme: string; sameHost: boolean }) {
  return redirect.sameHost
    ? `redirects to ${redirect.scheme}://${oneLine(redirect.host, 80)} (another scheme or port on the same host); it was not followed`
    : `redirects to another host (${oneLine(redirect.host, 80)}); it was not followed`;
}

// ------------------------------------------------------------------------------------------ targets

/**
 * The page URLs of a card worth fetching: every string `docs.*` (not the MCP endpoint `docsMcp`, which is not a
 * page, and not object entries such as `docs.models`) and every `capabilities[].docs`. Each URL once.
 */
function pageTargets(card: Record<string, unknown>): Array<{ ref: string; kind: 'llms' | 'docs'; url: string }> {
  const out: Array<{ ref: string; kind: 'llms' | 'docs'; url: string }> = [];
  const seen = new Set<string>();
  const add = (ref: string, kind: 'llms' | 'docs', url: unknown) => {
    if (!isText(url)) return;
    const key = url.split('#')[0];
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ ref: oneLine(ref, 80), kind, url });
  };
  if (isRecord(card.docs)) {
    for (const [key, value] of Object.entries(card.docs)) {
      if (typeof value !== 'string' || key === 'docsMcp') continue;
      let pathname = '';
      try {
        pathname = new URL(value).pathname;
      } catch {
        // an unparsable URL is reported by the probe
      }
      add(`docs.${key}`, key === 'llmsTxt' || LLMS_PATH_RE.test(pathname) ? 'llms' : 'docs', value);
    }
  }
  (Array.isArray(card.capabilities) ? card.capabilities : []).forEach((cap, i) => {
    if (isRecord(cap)) add(`capabilities[${i}].docs`, 'docs', cap.docs);
  });
  return out;
}

/** Why a 200 answer is not an llms.txt (text or markdown), or null when it is one. */
function llmsProblem({ contentType = '', text = '' }: { contentType?: string; text?: string }) {
  const body = text.replace(/^\uFEFF/, '').trimStart();
  if (body === '') return 'answered HTTP 200 with an empty body, not llms.txt';
  if (body.startsWith('#')) return null;
  const shown = contentType || 'no content type';
  // anything that starts with a tag is a page, whatever the content type claims
  if (body.startsWith('<') || contentType === 'text/html' || contentType === 'application/xhtml+xml') {
    return `answered HTTP 200 with an HTML page (${shown}), not llms.txt (text or markdown)`;
  }
  if (contentType === 'text/plain' || contentType === 'text/markdown') return null;
  return `answered HTTP 200 as ${shown}, not llms.txt (text/plain or text/markdown, or a body that starts with #)`;
}

const budgetSkipped = (base: ProbeBase): Probe => ({ ...base, ok: null, status: null, stale: false, problem: 'not probed: the time budget for this card ran out' });

async function probePage(target: { ref: string; kind: 'llms' | 'docs'; url: string }, run: ProbeRun): Promise<Probe> {
  const base = { ref: target.ref, kind: target.kind, url: shownUrl(target.url) };
  const left = run.deadline - Date.now();
  if (left <= 0) return budgetSkipped(base);
  const timeoutMs = Math.min(run.timeoutMs, left);
  const accept = target.kind === 'llms' ? 'text/plain, text/markdown, */*;q=0.1' : 'text/html, */*;q=0.1';
  let r: ProbeResponse;
  try {
    r = await fetchProbe({ fetchImpl: run.fetchImpl, url: target.url, headers: { accept, 'user-agent': USER_AGENT }, timeoutMs, wantBody: target.kind === 'llms', allowLoopback: run.allowLoopback });
  } catch (err) {
    return unreachable(base, err, timeoutMs);
  }
  // `stale: true` is a definite mismatch (the page is gone, llms.txt is not llms.txt); anything else proves nothing
  const fail = (problem: string, stale = false): Probe => ({ ...base, ok: false, status: r.status, stale, problem });
  if (r.redirect) return fail(redirectText(r.redirect));
  if (r.tooManyRedirects) return fail(`more than ${PROBE_MAX_REDIRECTS} redirects`);
  if (r.badRedirect) return fail('a redirect without a usable Location');
  if (r.status === 404 || r.status === 410) return fail(`HTTP ${r.status}: the page is gone`, true);
  if (r.status !== 200) return fail(`answered HTTP ${r.status}`);
  if (target.kind === 'llms') {
    const bad = llmsProblem(r);
    if (bad) return fail(bad, true);
  }
  return { ...base, ok: true, status: 200, stale: false };
}

/**
 * The `auth.check` card request, sent with no credential at all: a vendor check that works must say 401 or 403, or one of the
 * statuses the card request declares in `noKeyStatus` (a vendor that answers a missing key with 400 or 422).
 */
async function probeCheck(card: Record<string, unknown>, run: ProbeRun): Promise<Probe | null> {
  const request = field(card.auth, 'check');
  if (!isRecord(request) || !isText(request.url)) return null;
  const base: ProbeBase = { ref: 'auth.check', kind: 'check', url: shownUrl(request.url) };
  const skip = (problem: string): Probe => ({ ...base, ok: null, status: null, stale: false, problem });
  const method = request.method ?? 'GET';
  if (method !== 'GET' && method !== 'HEAD') return skip(`not probed: the check uses ${oneLine(method, 12)}; only GET and HEAD checks are probed`);
  const left = run.deadline - Date.now();
  if (left <= 0) return budgetSkipped(base);
  const timeoutMs = Math.min(run.timeoutMs, left);
  let headers;
  try {
    assertCardRequestSafe(request, card);
    // headers that name no credential (an API version) stay: without them some vendors answer 400 to everything
    headers = { accept: 'application/json, */*;q=0.1', 'user-agent': USER_AGENT, ...renderHeaders(staticHeaders(field(card.auth, 'headers')), {}) };
  } catch (err) {
    return skip(`not probed: ${oneLine(err instanceof CliError ? err.message : 'the request is not usable', 120)}`);
  }
  let r: ProbeResponse;
  try {
    r = await fetchProbe({ fetchImpl: run.fetchImpl, url: request.url, method, headers, timeoutMs, allowLoopback: run.allowLoopback });
  } catch (err) {
    return unreachable(base, err, timeoutMs);
  }
  const noKey = Array.isArray(request.noKeyStatus) ? request.noKeyStatus : [];
  if (r.status === 401 || r.status === 403 || noKey.includes(r.status)) return { ...base, ok: true, status: r.status, stale: false };
  const fail = (problem: string, stale = false): Probe => ({ ...base, ok: false, status: r.status, stale, problem });
  if (r.redirect) return fail(`the check URL ${redirectText(r.redirect)}; the check may not discriminate`);
  if (r.tooManyRedirects || r.badRedirect) return fail('the check URL redirects somewhere PixelRiver will not follow; the check may not discriminate');
  // definite: it answers without a key (it proves nothing), or the endpoint is gone
  const definite = (r.status >= 200 && r.status < 300) || r.status === 404 || r.status === 410;
  return fail(`answered HTTP ${r.status} without a key (expected ${noKey.length ? `401, 403, ${noKey.join(', ')}` : '401 or 403'}): the check may not discriminate`, definite);
}

/** `fn` over `items`, at most `limit` at a time, results in order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => R): Promise<Array<Awaited<R>>> {
  const out: Array<Awaited<R>> = new Array(items.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

const positive = (ms: unknown, fallback: number) => (typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? Math.min(Math.ceil(ms), 2 ** 31 - 1) : fallback);

/**
 * Probe a card: its docs pages (llms.txt must be text or markdown, not an HTML shell or an empty file), its
 * capability docs pages and its `auth.check` with no key. Never throws; every result is a record
 * `{ ref, kind: 'llms'|'docs'|'check', url, ok: true|false|null, status, stale, problem? }`: `ok: null` means
 * not probed; on a failure `stale: true` marks a definite mismatch (a gone page, a wrong llms.txt, a check that
 * answers without a key) and `stale: false` means the probe proves nothing (a server error, a timeout, a
 * redirect to another host, a refused address).
 *   `allowLoopback` (default false) lets loopback URLs be probed: for a card the user approved, or the card being added.
 */
export async function runProbes(card: Record<string, any>, { fetch: fetchImpl = globalThis.fetch, timeoutMs, budgetMs, allowLoopback = false }: { fetch?: typeof fetch; timeoutMs?: number; budgetMs?: number; allowLoopback?: boolean } = {}): Promise<Probe[]> {
  const run: ProbeRun = { fetchImpl, timeoutMs: positive(timeoutMs, PROBE_TIMEOUT_MS), allowLoopback, deadline: Date.now() + positive(budgetMs, CARD_BUDGET_MS) };
  const targets = pageTargets(card);
  const [pages, check] = await Promise.all([
    mapLimit(targets.slice(0, MAX_PAGE_PROBES), PROBE_CONCURRENCY, (t) => probePage(t, run)),
    probeCheck(card, run),
  ]);
  const skipped = targets.slice(MAX_PAGE_PROBES).map((t) => ({
    ref: t.ref,
    kind: t.kind,
    url: shownUrl(t.url),
    ok: null,
    status: null,
    stale: false,
    problem: `not probed: over the limit of ${MAX_PAGE_PROBES} page URLs per card`,
  }));
  return [...pages, ...skipped, ...(check ? [check] : [])];
}

/** `ref (url): problem` for a failed probe, on one line and free of braces (a stale reason is card text). */
export const describeProbe = (p: { ref: string; url: string; problem?: string }) => oneLine(`${p.ref} (${p.url}): ${p.problem}`, 260).replace(/[{}]/g, '');
