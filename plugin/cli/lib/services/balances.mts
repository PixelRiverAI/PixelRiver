// Balance snapshots for credit providers (ElevenLabs characters, Meshy and Tripo credits): many of their calls report no
// cost, so `pixelriver services spend` measures them by their balance instead. The broker runs the card's balance request
// right before the FIRST paid call of a project (a keyed call that is not a GET/HEAD and not the check or balance
// endpoint) and keeps what it extracts in `.pixelriver/services-state.json` under `balances.<provider>.start`; `spend` reads
// the balance again and reports the difference. Only a card with an `auth.balance` request takes part (a user card that
// replaces a shipped one and has none borrows the shipped request when its host is one the user card allows:
// `balanceCard`). A balance is account-wide: every project (and every other use) of the same key moves it, so the
// broker also notes which projects use each credential (`noteKeyUse`, under `<PIXELRIVER_HOME>/key-use/`) and `spend` names
// the others that used it since the snapshot. Nothing here holds a key: the request gets the resolved values from the
// caller and the state keeps only the extracted figures.
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isoDateTime } from '../dates.mts';
import { field, isRecord } from '../guards.mts';
import { ID_RE, hostAllowed, pathAllowed } from './cards.mts';
import { isCreditField } from './credit-hold.mts';
import { isObj, readState, updateState } from './ledger.mts';
import { runBalance } from './card-requests.mts';

/** How long one balance read may take (the snapshot before a first paid call, and the spend door's read before a run). */
export const BALANCE_TIMEOUT_MS = 10_000;
/** After a balance read that failed, the next paid calls do not try again for this long. */
export const BALANCE_RETRY_MS = 10 * 60_000;
const MAX_KEY_USERS = 200;

/** The numeric figures of a balance answer (the only ones a difference can be made of). */
const numbers = (extract: unknown) => Object.fromEntries(Object.entries(isRecord(extract) ? extract : {}).filter(([k, v]) => k !== '__proto__' && typeof v === 'number' && Number.isFinite(v))) as Record<string, number>; // the typeof filter proves the values

/**
 * The card to run a balance request from: the card itself when it has one; else, for a user or project card that
 * replaces a shipped card of the same id and has no request, a copy carrying the shipped card's request, but only when
 * the request's URL is on the replacing card's `apiHosts` (and its `pathAllow`, if any), so the key goes nowhere the
 * approved card does not already send it. Null when there is none. The copy is never stored or hashed.
 * @param cards a loadCards() result
 */
export function balanceCard(card: any, cards: { seeds?: Map<string, any> } | null | undefined) {
  if (!isObj(card) || !isObj(card.auth)) return null;
  if (isObj(card.auth.balance)) return card;
  const seed = cards?.seeds instanceof Map ? cards.seeds.get(card.id) : null;
  const request = seed && seed !== card && isObj(seed.auth) && isObj(seed.auth.balance) ? seed.auth.balance : null;
  if (!request || typeof request.url !== 'string') return null;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return null;
  }
  const method = typeof request.method === 'string' ? request.method : 'GET';
  if (method !== 'GET' && method !== 'HEAD') return null;
  if (!hostAllowed(url, card.auth.apiHosts)) return null;
  if (Array.isArray(card.auth.pathAllow) && !pathAllowed(card.auth.pathAllow, method, url.pathname)) return null;
  return { ...card, auth: { ...card.auth, balance: request }, balanceFrom: 'seed' };
}

/** The recorded starting balance of a provider: `{ at, credential, extract }`, or null. */
export function balanceStart(projectRoot: string, providerId: string) {
  const entry = readState(projectRoot).balances?.[providerId];
  return isObj(entry) && isObj(entry.start) && isObj(entry.start.extract) ? entry.start : null;
}

/** Did a balance read for this provider fail less than BALANCE_RETRY_MS ago? */
function failedRecently(projectRoot: string, providerId: string, nowMs: number) {
  const at = Date.parse(readState(projectRoot).balances?.[providerId]?.failedAt ?? '');
  return Number.isFinite(at) && nowMs - at >= 0 && nowMs - at < BALANCE_RETRY_MS;
}

/**
 * Before the first paid call to a provider with a balance request: read the balance and keep it as the project's
 * starting point. Never throws and never blocks the call. A failed read is tried again at a later paid call, but not
 * within BALANCE_RETRY_MS (a card whose balance endpoint is gone must not add a slow request to every call).
 * @returns true when a snapshot was taken now
 */
export async function snapshotBalanceOnce({ projectRoot, card, cred, fetch, now = Date.now, noLinks = false }: {
    projectRoot: string | null; card: any; cred: { name: string; values: Record<string, string> } | null;
    fetch?: typeof globalThis.fetch; now?: () => number; noLinks?: boolean;
  }): Promise<boolean> {
  try {
    if (!projectRoot || !cred || !isObj(card?.auth?.balance) || balanceStart(projectRoot, card.id)) return false;
    if (failedRecently(projectRoot, card.id, now())) return false;
    const r = await runBalance({ provider: card, values: cred.values, ...(fetch ? { fetch } : {}), timeoutMs: BALANCE_TIMEOUT_MS });
    const extract = numbers(r.extract);
    if (!r.ok || !Object.keys(extract).length) {
      updateState(projectRoot, (state) => {
        const all = isObj(state.balances) ? { ...state.balances } : {};
        all[card.id] = { ...(isObj(all[card.id]) ? all[card.id] : {}), failedAt: isoDateTime(new Date(now())) };
        return { ...state, balances: all };
      }, { noLinks });
      return false;
    }
    let taken = false;
    updateState(projectRoot, (state) => {
      const all = isObj(state.balances) ? { ...state.balances } : {};
      if (isObj(all[card.id]?.start)) return state;
      const { failedAt, ...rest } = isObj(all[card.id]) ? all[card.id] : {};
      all[card.id] = { ...rest, start: { at: isoDateTime(new Date(now())), credential: cred.name, extract } };
      taken = true;
      return { ...state, balances: all };
    }, { noLinks });
    return taken;
  } catch {
    return false;
  }
}

/**
 * What a provider used between two balance answers, by the figure's name: usage counters (count, used, usage, spent,
 * consumed) went up by what was used; credit figures (credits, balance, remaining, left) went down by it, matched as whole words of the name (a one-word lowercase name by substring);
 * limits and totals are not usage (a change is noted: a plan change or a period reset). A figure that moved the wrong
 * way (a monthly reset, a top-up) gives no number, only a note.
 */
export function balanceUsed(start: Record<string, unknown>, current: Record<string, unknown>): { used: Record<string, number>; notes: string[] } {
  const used: Record<string, number> = {};
  const notes: string[] = [];
  const a = numbers(start);
  const b = numbers(current);
  for (const [name, v0] of Object.entries(a)) {
    if (!Object.hasOwn(b, name)) continue;
    const v1 = b[name];
    // whole words of the name (camelCase, snake_case, kebab-case), so "accountBalance" is a balance, not a count
    const words = new Set(name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
    let has: (...w: string[]) => boolean = (...w) => w.some((x) => words.has(x));
    if (words.size === 1) {
      // one lowercase compound ("charactercount", "usedcredits", "accountbalance"): by substring, usage words first,
      // and "count" last so "accountbalance" stays a balance
      const n = [...words][0];
      const kind = /used|usage|spent|consumed/.test(n) ? 'count' : /limit|total|max|quota/.test(n) ? 'limit' : /credit|balance|remaining|left/.test(n) ? 'credit' : /count/.test(n) ? 'count' : null;
      has = (...w: (string | null)[]) => w.includes(kind);
    }
    const round = (x: number) => Math.round(x * 1e6) / 1e6;
    if (has('limit', 'limits', 'total', 'max', 'maximum', 'quota')) {
      if (v0 !== v1) notes.push(`${name} changed from ${v0} to ${v1} (a plan change or a new period)`);
    } else if (has('frozen', 'held', 'reserved', 'pending')) {
      // credits held for running tasks (Tripo's data.frozen): not used yet, and released or charged later
      if (v0 !== v1) notes.push(`${name} changed from ${v0} to ${v1} (credits held for running tasks)`);
    } else if (has('count', 'used', 'usage', 'spent', 'consumed')) {
      if (v1 >= v0) used[name] = round(v1 - v0);
      else notes.push(`${name} went down (${v0} → ${v1}): the usage period reset, so what was used is unknown`);
    } else if (has('credit', 'credits', 'balance', 'remaining', 'left')) {
      if (v1 <= v0) used[name] = round(v0 - v1);
      else notes.push(`${name} went up (${v0} → ${v1}): credits were added or renewed, so what was used is unknown`);
    }
  }
  return { used, notes };
}

/** The words of a figure's name (camelCase, snake_case, kebab-case), lowercase. */
const nameWords = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const USAGE_WORDS = ['count', 'used', 'usage', 'spent', 'consumed'];
const LIMIT_WORDS = ['limit', 'quota', 'max', 'maximum', 'total'];
/** A word in the singular, roughly (characters, character): so creditsUsed pairs with creditLimit. */
const singular = (w: string) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
/** What a counter or a limit counts: its name without the usage and limit words (characterCount, characterLimit: "character"). */
const stemOf = (name: string) => nameWords(name).filter((w) => !USAGE_WORDS.includes(w) && !LIMIT_WORDS.includes(w)).map(singular).join(' ');
/** The stems that name what a plan's credits count, preferred when a balance pairs several counters with limits. */
const CREDIT_STEM = /\b(character|credit)\b/;

/** A reset time figure (unix seconds, unix ms or an ISO string) as an ISO UTC time, or null (also for a time no Date can hold). */
function resetIso(v: unknown) {
  let ms = NaN;
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) ms = v < 1e11 ? v * 1000 : v;
  else if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) ms = Date.parse(v);
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : isoDateTime(d);
}

/**
 * The credits left in a balance answer, or null when it cannot tell: a credit figure (`isCreditField`: credits,
 * balance, remaining; not a usage or limit counter) as it is, else a usage counter and the limit of the same name
 * stem (ElevenLabs' characterCount and characterLimit) as limit minus count, at least 0. Different stems never pair;
 * when several pairs exist the one counting characters or credits is used, else it cannot tell. `resetAt` is the
 * time a figure with the word "reset" in its name gives (unix seconds or ms, or ISO), as an ISO UTC time. Never throws.
 * @param extract a balance request's extracted figures
 */
export function creditsLeft(extract: Record<string, unknown> | null | undefined): { left: number; from: 'credit' | 'limit'; name?: string; count?: string; limit?: string; resetAt?: string } | null {
  const all = Object.entries(isRecord(extract) ? extract : {}).filter(([k]) => k !== '__proto__');
  const isReset = (k: string) => nameWords(k).includes('reset');
  const figures = all.filter(([k, v]) => typeof v === 'number' && Number.isFinite(v) && !isReset(k)) as [string, number][]; // the typeof test proves the values
  const reset = all.find(([k]) => isReset(k));
  const resetAt = reset ? resetIso(reset[1]) : null;
  const withReset = <T extends object>(o: T) => (resetAt ? { ...o, resetAt } : o);
  const credit = figures.find(([k]) => isCreditField(k));
  if (credit) return withReset({ left: credit[1], from: 'credit' as const, name: credit[0] });
  const has = (k: string, words: string[]) => nameWords(k).some((w) => words.includes(w));
  const limits = figures.filter(([k]) => has(k, LIMIT_WORDS));
  const counts = figures.filter(([k]) => has(k, USAGE_WORDS) && !has(k, LIMIT_WORDS));
  const pairs = counts.flatMap((c) => limits.filter((l) => stemOf(l[0]) === stemOf(c[0])).map((l): [typeof c, typeof l] => [c, l]));
  const preferred = pairs.length > 1 ? pairs.filter(([c]) => CREDIT_STEM.test(stemOf(c[0]))) : pairs;
  if (preferred.length !== 1) return null;
  const [[c, used], [lim, cap]] = preferred[0];
  return withReset({ left: Math.max(0, Math.round((cap - used) * 1e6) / 1e6), from: 'limit' as const, count: c, limit: lim });
}

// ------------------------------------------------------------------------------------- who uses a key

/**
 * The name of a project's key-use note: a hash of its path, lower-cased only where paths are case-insensitive (Windows,
 * macOS), so two Linux folders that differ in case stay two projects.
 */
export function projectKey(projectRoot: string, platform: string = process.platform) {
  const p = path.resolve(projectRoot);
  return createHash('sha256').update(platform === 'win32' || platform === 'darwin' ? p.toLowerCase() : p).digest('hex').slice(0, 24);
}

/** The `.json` notes of a key-use folder, newest first (by modification time). */
function notesNewestFirst(dir: string) {
  return readdirSync(dir)
    .filter((n) => n.endsWith('.json'))
    .map((n): [string, number] => {
      try {
        return [n, statSync(path.join(dir, n)).mtimeMs];
      } catch {
        return [n, 0];
      }
    })
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([n]) => n);
}

/** A key-use note as noteKeyUse writes it: the project's resolved path and the ISO time of its paid call. */
export type KeyUseNote = { project: string; at: string };

/**
 * Note that `projectRoot` made a paid call with credential `credential` at `nowMs`: one small file per project and
 * credential under `<home>/key-use/<credential>/`, so parallel builds never write the same file. Only the newest
 * MAX_KEY_USERS notes of a credential are kept. Never throws.
 */
export function noteKeyUse(home: string, credential: string, projectRoot: string, nowMs: number = Date.now()) {
  try {
    if (typeof credential !== 'string' || !ID_RE.test(credential) || typeof projectRoot !== 'string' || !projectRoot) return;
    const dir = path.join(home, 'key-use', credential);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, `${projectKey(projectRoot)}.json`), `${JSON.stringify({ project: path.resolve(projectRoot), at: new Date(nowMs).toISOString() })}\n`);
    for (const old of notesNewestFirst(dir).slice(MAX_KEY_USERS)) rmSync(path.join(dir, old), { force: true });
  } catch {
    // bookkeeping only
  }
}

/** Has `projectRoot` noted its own use of `credential` (so the record of who used the key covers its calls)? */
export function keyUseNoted(home: string, credential: string, projectRoot: string) {
  try {
    if (typeof credential !== 'string' || !ID_RE.test(credential) || typeof projectRoot !== 'string' || !projectRoot) return false;
    return isObj(JSON.parse(readFileSync(path.join(home, 'key-use', credential, `${projectKey(projectRoot)}.json`), 'utf8')));
  } catch {
    return false;
  }
}

/**
 * The other projects on this machine that made a paid call with `credential` at or after `since` (an ISO time):
 * `[{ project, name, at }]`, newest first. Empty when there are none or the notes cannot be read.
 * @param projectRoot this project (left out)
 */
export function otherKeyUsers(home: string, credential: string, projectRoot: string, since: string) {
  const out: { project: string; name: string; at: KeyUseNote['at'] }[] = [];
  try {
    if (typeof credential !== 'string' || !ID_RE.test(credential)) return out;
    const sinceMs = Date.parse(since);
    const mine = projectKey(projectRoot);
    const dir = path.join(home, 'key-use', credential);
    for (const name of notesNewestFirst(dir).slice(0, MAX_KEY_USERS)) {
      if (name === `${mine}.json`) continue;
      try {
        const rec: unknown = JSON.parse(readFileSync(path.join(dir, name), 'utf8'));
        const at = Date.parse(field(rec, 'at') as KeyUseNote['at']); // a note noteKeyUse wrote: at is not checked to be a string (Date.parse coerces another value)
        if (!isRecord(rec) || typeof rec.project !== 'string' || !Number.isFinite(at)) continue;
        if (Number.isFinite(sinceMs) && at < sinceMs) continue;
        out.push({ project: rec.project, name: path.basename(rec.project), at: rec.at as KeyUseNote['at'] }); // the check above proves only that Date.parse reads it, not that it is a string
      } catch {
        // a partial write: skipped
      }
    }
  } catch {
    return out;
  }
  return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
