// No blind paid retries. A paid call that ended without a clear answer (a timeout, a dropped
// connection, a 5xx the card does not say means "not run", or a 2xx whose answer was lost) may have been run and charged
// by the vendor. The broker remembers it by the request's fingerprint in `.pixelriver/services-state.json` (`unclear`), and
// before it sends the same request again it looks for the job that call may have made: through the provider's task
// listing when the capability's card data says how (`capabilities[].tasks`), never by vendor name. When it finds one it
// refuses and names it (poll that task); when the listing shows none it sends again; when it cannot tell (no listing on
// the card, the listing failed, a job it cannot match to the request) it refuses with a plain message, and `--resend`
// is the user's or agent's explicit "I checked: send it again". A mark lasts UNCLEAR_TTL_MS: after that a job the call made
// would long be done, and the same request is a new one. Nothing here holds a key: the request summary the fingerprint
// hashes is what the caller wrote (the body, form fields, an upload's size and sha256), never the auth headers, and only
// the hash is kept.
//
// Card data, per capability (extra capability keys are allowed; nothing here is part of the approval):
//   "tasks": [{ "create": "POST /openapi/v2/text-to-3d",            the request that makes a job (a trailing * matches the rest)
//               "list": "GET /openapi/v2/text-to-3d?sort_by=-created_at&page_size=20",   a GET on an apiHost (free)
//               "items": "",                                       dot path to the array of jobs ("" or absent: the answer itself)
//               "id": "id", "created": "created_at",               dot paths in a job (created: unix s or ms, or ISO)
//               "match": { "prompt": "prompt" },                   job path -> request body path: equal values = the same request
//               "notRun": [{ "status": 503, "match": "overloaded" }] ]   5xx answers that mean the job was not made
import { createHash } from 'node:crypto';
import { isoDateTime } from '../dates.mts';
import { field, isRecord } from '../guards.mts';
import { readState, updateState } from './ledger.mts';
import { matchRule } from './limits.mts';

/** Most unclear calls remembered per provider; the oldest are dropped. */
const MAX_UNCLEAR = 50;
/** How long an unclear call is remembered (a day): an identical request after that is sent as a new one. */
const UNCLEAR_TTL_MS = 24 * 3_600_000;
/** Is a mark still in force at `nowMs`? (A mark dated in the future, past a minute of clock skew, is not believed.) */
const inForce = (mark: unknown, nowMs: number) => {
  const at = Date.parse(field(mark, 'at') as string); // a mark markUnclear wrote: at is not checked to be a string (Date.parse reads any other value as text)
  return Number.isFinite(at) && nowMs - at < UNCLEAR_TTL_MS && at <= nowMs + 60_000;
};
/** A job the listing shows counts when it was made at most this long before the unclear call was sent (clock skew). */
export const CREATED_SLACK_MS = 120_000;
/**
 * Network errors that mean the request never reached the vendor (no connection was made, including a connect-phase
 * timeout). ETIMEDOUT is not one: it can come after the request was sent.
 */
const NOT_SENT_ERRNO = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'ENETDOWN', 'UND_ERR_CONNECT_TIMEOUT', 'ERR_INVALID_URL', 'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'ERR_TLS_CERT_ALTNAME_INVALID', 'SELF_SIGNED_CERT_IN_CHAIN']);
const LIST_RE = /^GET\s+(\/\S*)$/;
const CREATE_RE = /^([A-Z]+)\s+(\/\S*)$/;
const PATH_RE = /^[A-Za-z0-9_.[\]-]{0,200}$/;

/**
 * The request's fingerprint: a hash of the provider, method, path, query and the request summary (the body, form
 * fields, an upload's size and sha256). The same request made again has the same one.
 */
export function requestFingerprint({ provider, method, url, summary }: { provider: string; method: string; url: URL; summary: any }) {
  let body;
  try {
    body = JSON.stringify(summary ?? null);
  } catch {
    body = 'unserializable';
  }
  return createHash('sha256').update(JSON.stringify([provider, method, url.pathname, url.search, body])).digest('hex').slice(0, 32);
}

/**
 * The outcome code when a failed paid call may still have been run and charged, else null:
 * - no answer at all: `timeout`, `aborted`, or `network-error` unless the connection was never made (refused, unknown host);
 * - a 2xx whose body or job id never arrived (a timeout or a drop after the status): `answer-lost`;
 * - a 5xx `http-error` on a request that makes a job (the capability's `tasks[]` names it), unless its `notRun` names
 *   the answer: `http-5xx`. A 5xx from a request that makes no job (a chat, a judge call: the answer is the result) is a
 *   clear failure; so is a `busy` answer (the card says it was not run).
 */
export function unclearOutcome({ code, status, errno, message = '', notRun, jobs = false }: { code?: string; status: number | null; errno?: string; message?: string; notRun?: any[]; jobs?: boolean }): string | null {
  const transport = code === 'timeout' || code === 'aborted' || code === 'network-error';
  if (status === null || status === undefined) {
    if (!transport) return null;
    if (code === 'network-error' && NOT_SENT_ERRNO.has(String(errno ?? ''))) return null;
    return code;
  }
  if (status >= 200 && status < 300) return transport ? 'answer-lost' : null;
  if (status >= 500 && jobs && code === 'http-error' && !matchRule(notRun, status, message)) return 'http-5xx';
  return null;
}

/** The provider's remembered unclear calls: `{ [fingerprint]: { at, sentAt, code, capability, method, path, status? } }`. */
function unclearOf(state: Record<string, unknown>, provider: string): Record<string, unknown> {
  const all = isRecord(state.unclear) ? state.unclear : {};
  return isRecord(all[provider]) ? all[provider] : {};
}

/** A remembered unclear call as unclearMark returns it: its `at` is checked there, the rest is as the state file has it. */
export type UnclearMark = { at: string; [key: string]: unknown };

/** The unclear call this request repeats, still in force at `nowMs` (UNCLEAR_TTL_MS), or null. */
export function unclearMark(projectRoot: string, provider: string, fp: string, nowMs = Date.now()): UnclearMark | null {
  const mark = unclearOf(readState(projectRoot), provider)[fp];
  return isRecord(mark) && typeof mark.at === 'string' && inForce(mark, nowMs) ? (mark as UnclearMark) : null;
}

/**
 * Remember an unclear paid call (newest MAX_UNCLEAR per provider). Best effort: never throws.
 */
export function markUnclear(projectRoot: string, provider: string, fp: string, mark: { at?: string; sentAt: number; code: string; capability?: string; method: string; path: string; status?: number | null }, { noLinks = false }: { noLinks?: boolean } = {}) {
  try {
    updateState(projectRoot, (state) => {
      const all = isRecord(state.unclear) ? { ...state.unclear } : {};
      const mine = { ...unclearOf(state, provider) };
      mine[fp] = {
        at: mark.at ?? isoDateTime(new Date(mark.sentAt)),
        sentAt: isoDateTime(new Date(mark.sentAt)),
        code: mark.code,
        ...(mark.capability ? { capability: mark.capability } : {}),
        method: mark.method,
        path: mark.path,
        ...(typeof mark.status === 'number' ? { status: mark.status } : {}),
      };
      // pruned at the new mark's own time (when the call ended), which can be long after it was sent
      // mine[fp] is the mark just written above, whose at is a string
      const endedAt = Date.parse((mine[fp] as { at: string }).at);
      const pruneAt = Number.isFinite(endedAt) ? Math.max(mark.sentAt, endedAt) : mark.sentAt;
      const kept = Object.entries(mine).filter(([, m]) => inForce(m, pruneAt)).sort((a, b) => Date.parse(field(b[1], 'at') as string) - Date.parse(field(a[1], 'at') as string)).slice(0, MAX_UNCLEAR); // marks markUnclear wrote: at is not checked to be a string
      all[provider] = Object.fromEntries(kept);
      return { ...state, unclear: all };
    }, { noLinks });
  } catch {
    // bookkeeping: the call's own error stands
  }
}

/** Forget an unclear call (it was answered, resent on purpose, or its job was found). Best effort. */
export function clearUnclear(projectRoot: string, provider: string, fp: string, { noLinks = false }: { noLinks?: boolean } = {}) {
  try {
    if (!isRecord(unclearOf(readState(projectRoot), provider)[fp])) return;
    updateState(projectRoot, (state) => {
      const all = isRecord(state.unclear) ? { ...state.unclear } : {};
      const mine = { ...unclearOf(state, provider) };
      delete mine[fp];
      all[provider] = mine;
      return { ...state, unclear: all };
    }, { noLinks });
  } catch {
    // bookkeeping only
  }
}

/** Does a `"METHOD /path"` pattern (a trailing * matches the rest) name this request? (http.mts `endpointMatches` too.) */
export function patternMatches(pattern: unknown, method: string, pathname: string) {
  const m = typeof pattern === 'string' ? CREATE_RE.exec(pattern.trim()) : null;
  if (!m || m[1] !== method) return false;
  return m[2].endsWith('*') ? pathname.startsWith(m[2].slice(0, -1)) : pathname === m[2];
}

/**
 * The capability's task-listing entry for a request that makes a job (`tasks[]` whose `create` names it), checked for
 * shape; null when the card names none (or only malformed ones: a listing PixelRiver cannot read is no listing).
 */
export function taskListing(cap: any, method: string, pathname: string): { create: string; list: string; items: string; id: string; created: string | null; match: Record<string, string>; notRun: any[] } | null {
  const entries = Array.isArray(cap?.tasks) ? cap.tasks : [];
  for (const t of entries) {
    if (!isRecord(t) || !patternMatches(t.create, method, pathname) || typeof t.list !== 'string' || !LIST_RE.test(t.list.trim())) continue;
    const okPath = (p: unknown): p is string => typeof p === 'string' && PATH_RE.test(p);
    const match = isRecord(t.match) ? Object.fromEntries(Object.entries(t.match).filter(([k, v]) => okPath(k) && k && okPath(v) && v)) as Record<string, string> : {};
    // patternMatches above is false for a create that is not a string
    return {
      create: (t.create as string).trim(),
      list: t.list.trim(),
      items: okPath(t.items) ? t.items : '',
      id: okPath(t.id) && t.id ? t.id : 'id',
      created: okPath(t.created) && t.created ? t.created : null,
      match,
      notRun: Array.isArray(t.notRun) ? t.notRun : [],
    };
  }
  return null;
}

/** The `notRun` rules of the capability's listing entry for this request (none: []). */
export function notRunRules(cap: unknown, method: string, pathname: string) {
  return taskListing(cap, method, pathname)?.notRun ?? [];
}

/** The path of the listing request (`GET <path>`). */
export const listPath = (listing: NonNullable<ReturnType<typeof taskListing>>) => LIST_RE.exec(listing.list)![1]; // taskListing keeps only a list that LIST_RE matches

/** A time figure as epoch ms: unix seconds or ms, or an ISO string; NaN when it is none. */
function timeMs(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v < 1e11 ? v * 1000 : v;
  if (typeof v === 'string' && v.trim()) {
    if (/^\d+$/.test(v.trim())) return timeMs(Number(v.trim()));
    return Date.parse(v);
  }
  return NaN;
}

/**
 * The jobs in a listing answer that may be the one an unclear call made: made at or after the call was sent (less
 * CREATED_SLACK_MS; a job without a time counts), not a job this project already knows (`known(id)`), and, when the
 * listing entry names `match` fields the request holds, equal on every one of them. `matched` says whether such a
 * comparison was made; without one a job is only "possibly" the call's.
 * @param o `at`: card-requests.mts extractPath
 */
export function inFlightJobs({ listing, json, body, sentAtMs, known, at }: {
    listing: NonNullable<ReturnType<typeof taskListing>>; json: any; body: any; sentAtMs: number; known: (id: string) => boolean;
    at: (obj: any, dotPath: string) => any;
  }): { ok: boolean; jobs: Array<{ id: string; createdAt: string | null }>; matched: boolean } {
  const items = listing.items ? at(json, listing.items) : json;
  if (!Array.isArray(items)) return { ok: false, jobs: [], matched: false };
  const compared = Object.entries(listing.match).map(([jobPath, bodyPath]) => [jobPath, at(body, bodyPath)]).filter(([, v]) => v !== undefined && v !== null && typeof v !== 'object');
  const jobs = [];
  for (const item of items.slice(0, 200)) {
    if (!isRecord(item)) continue;
    const raw = at(item, listing.id);
    const id = typeof raw === 'number' && Number.isSafeInteger(raw) ? String(raw) : raw;
    if (typeof id !== 'string' || !id || id.length > 128 || known(id)) continue;
    const created = listing.created ? timeMs(at(item, listing.created)) : NaN;
    if (Number.isFinite(created) && created < sentAtMs - CREATED_SLACK_MS) continue;
    if (compared.some(([jobPath, v]) => String(at(item, jobPath) ?? '').trim() !== String(v).trim())) continue;
    jobs.push({ id, createdAt: Number.isFinite(created) ? isoDateTime(new Date(created)) : null });
  }
  return { ok: true, jobs, matched: compared.length > 0 };
}
