// A card's call limits, applied by the broker (`pixelriver http`, the gateway and the bake-off judges all go through it):
//   - `limits.concurrent` (card) and `capabilities[].limits.concurrent`: how many keyed POSTs may be in flight at once.
//     The queue is a set of slot files under `<PIXELRIVER_HOME>/slots/<provider or capability id>/`, so every process on the
//     machine (several game builds sharing one key, the CLI and the gateway) waits its turn. A slot file is refreshed
//     every few seconds while its call runs; one whose holder died (no such process, or not refreshed for
//     SLOT_STALE_MS) is taken over, so a crashed call never blocks the queue for long.
//   - `limits.busy` (card): answers that mean "too many requests in flight right now" (ElevenLabs'
//     429 concurrent_limit_exceeded): not a rate limit and not a stop. The broker waits and sends again.
//   - `limits.planLimit` (card): refusals that mean "your plan does not include this" (ElevenLabs' 403
//     subscription_required): the key is fine and is not marked invalid.
//   - `limits.noCredits` (card): answers that mean "the account is out of credits" whatever their status (ElevenLabs'
//     401 quota_exceeded): no-credits, the hold starts and the key is not marked invalid.
//   - `limits.refused` (card): refusals of what the request asks for (ElevenLabs' 400 bad_prompt, a music prompt naming an
//     artist): prompt-refused (http.mts promptRefused) with the rule's fix and the vendor's suggested rewrite; the key is
//     not marked invalid and nothing says stop.
//   - `limits.bodyError` (card): where a 2xx JSON answer holds the error of a request the vendor refused (Rodin's 201
//     with error): http.mts fails such an answer, matching these rules with its 2xx status.
//   - `capabilities[].limits.ranges`: numeric request fields the vendor bounds (`duration_seconds: [0.5, 30]`), checked
//     before anything is sent.
// Nothing here reads or holds a key.
import { randomBytes } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeSync } from 'node:fs';
import path from 'node:path';
import { errorCode, field, isInt, isRecord } from '../guards.mts';

/** A slot not refreshed for this long belongs to a call that died (a live call refreshes it every SLOT_BEAT_MS). */
const SLOT_STALE_MS = 45_000;
const SLOT_BEAT_MS = 5_000;
/** The most slots a card may ask for, and the longest a matcher's text may be. */
const MAX_CONCURRENT = 100;
const MATCH_RE = /^[A-Za-z0-9_.:-]{1,100}$/;
const KEY_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/;

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** A whole number of slots from a `limits` object, or null. */
function concurrentOf(limits: unknown) {
  const n = isRecord(limits) ? limits.concurrent : undefined;
  return isInt(n) && n >= 1 && n <= MAX_CONCURRENT ? n : null;
}

/**
 * The slot pools a call takes, in the order they are taken (capability first, then the provider, the same order for
 * every caller, so two calls never wait on each other's pools): `[{ key, limit, scope }]`.
 */
export function slotPools(card: unknown, cap: unknown) {
  const out: Array<{ key: string; limit: number; scope: string }> = [];
  const capLimit = concurrentOf(field(cap, 'limits'));
  const capId = field(cap, 'id');
  if (capLimit && typeof capId === 'string' && KEY_RE.test(capId)) out.push({ key: capId, limit: capLimit, scope: 'capability' });
  const cardLimit = concurrentOf(field(card, 'limits'));
  const cardId = field(card, 'id');
  if (cardLimit && typeof cardId === 'string' && KEY_RE.test(cardId)) out.push({ key: cardId, limit: cardLimit, scope: 'provider' });
  return out;
}

/** The first rule of a card's `limits.busy` / `limits.planLimit` / `limits.noCredits` / `limits.refused` list this answer matches, or null. */
export function matchRule(rules: unknown, status: unknown, text: unknown) {
  if (!Array.isArray(rules)) return null;
  const body = String(text ?? '');
  for (const rule of rules) {
    if (!isRecord(rule) || typeof rule.match !== 'string' || !MATCH_RE.test(rule.match)) continue;
    const statuses = Array.isArray(rule.status) ? rule.status : [rule.status];
    if (!statuses.includes(status)) continue;
    const word = rule.match.replace(/[.:-]/g, (c) => `\\${c}`);
    if (new RegExp(`(^|[^A-Za-z0-9_])${word}([^A-Za-z0-9_]|$)`, 'i').test(body)) return rule;
  }
  return null;
}

/** "maximum of 5 concurrent requests" in a vendor's busy answer: the plan's own limit, or null. */
export function vendorConcurrency(text: unknown) {
  const m = /maximum of (\d{1,4}) concurrent/i.exec(String(text ?? ''));
  return m ? Number(m[1]) : null;
}

/** Every value at a dot path (a `[]` segment visits each item of an array). */
function valuesAt(json: unknown, dotPath: string) {
  const out: Array<{ at: string; value: unknown }> = [];
  const walk = (v: unknown, segs: string[], at: string): void => {
    if (!segs.length) return void out.push({ at, value: v });
    const [seg, ...rest] = segs;
    const each = seg.endsWith('[]');
    const key = each ? seg.slice(0, -2) : seg;
    const next = key ? (isRecord(v) && Object.hasOwn(v, key) ? v[key] : undefined) : v;
    const here = key ? (at ? `${at}.${key}` : key) : at;
    if (next === undefined) return;
    if (!each) return walk(next, rest, here);
    if (Array.isArray(next)) next.slice(0, 1000).forEach((item, i) => walk(item, rest, `${here}[${i}]`));
  };
  walk(json, dotPath.split('.'), '');
  return out;
}

/**
 * The fields of a JSON request body outside the capability's `limits.ranges` (`{ "duration_seconds": [0.5, 30] }`):
 * `[{ field, value, min, max }]`. A field that is absent, null or not a number is not checked (the vendor decides).
 */
export function rangeProblems(cap: unknown, json: unknown) {
  const limits = field(cap, 'limits');
  const ranges = isRecord(limits) && isRecord(limits.ranges) ? limits.ranges : null;
  if (!ranges || !isRecord(json)) return [];
  const out: Array<{ field: string; value: number; min: number; max: number }> = [];
  for (const [dotPath, range] of Object.entries(ranges)) {
    if (!Array.isArray(range) || range.length !== 2 || !range.every((n) => typeof n === 'number' && Number.isFinite(n))) continue;
    const [min, max] = range;
    for (const { at, value } of valuesAt(json, dotPath)) {
      const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
      if (typeof n !== 'number' || !Number.isFinite(n)) continue;
      if (n < min || n > max) out.push({ field: at, value: n, min, max });
    }
  }
  return out;
}

// -------------------------------------------------------------------------------------------- the slot queue

/** Is a process with this pid running? (A pid Windows reused looks alive: the refresh time then decides.) */
function alive(pid: unknown) {
  if (!isInt(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return errorCode(err) === 'EPERM';
  }
}

function readHolder(file: string) {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    return isRecord(data) ? data : null;
  } catch {
    return null;
  }
}

/**
 * Take over a slot whose holder died: the rename is atomic, so of several waiters only one moves the file. A slot
 * released and taken again between the stat and the rename is moved away from its new holder (one call over the limit).
 */
function freeIfStale(file: string, nowMs: number, staleMs: number, token: string) {
  let st;
  try {
    st = statSync(file);
  } catch (err) {
    return errorCode(err) === 'ENOENT'; // released just now (a delete still pending on Windows is not free yet)
  }
  const holder = readHolder(file);
  const fresh = nowMs - st.mtimeMs <= staleMs;
  // a holder this process started is never judged by its pid (it is alive): only by its refresh time
  const holderAlive = holder && Number.isInteger(holder.pid) ? alive(holder.pid) : true;
  if (fresh && holderAlive) return false;
  const moved = `${file}.stale.${token}`;
  try {
    renameSync(file, moved);
  } catch {
    return false; // another waiter won, or the holder released it: the next pass tells
  }
  try {
    rmSync(moved, { force: true });
  } catch {
    // a leftover is clutter only
  }
  return true;
}

/**
 * Can a new file be made in `dir`? A probe file with a fresh name, removed at once: tells a slot file held (or still
 * being deleted, which Windows answers EPERM) from a folder that refuses new files (a sandbox, another owner).
 */
function canCreateIn(dir: string, token: string, open = openSync) {
  const probe = path.join(dir, `.probe.${token}.${randomBytes(4).toString('hex')}`);
  let fd;
  try {
    fd = open(probe, 'wx');
  } catch {
    return false;
  }
  closeSync(fd);
  try {
    rmSync(probe, { force: true });
  } catch {
    // a leftover probe is clutter only
  }
  return true;
}

/**
 * Take slot `file`: true when taken, false when it is held. Throws when the folder refuses new files, so the caller
 * goes on unqueued.
 */
function tryTake(file: string, token: string, info: Record<string, unknown>, open = openSync) {
  let fd;
  try {
    fd = open(file, 'wx');
  } catch (err) {
    if (errorCode(err) === 'EEXIST' || errorCode(err) === 'EBUSY') return false;
    if (errorCode(err) === 'EPERM' || errorCode(err) === 'EACCES') {
      if (canCreateIn(path.dirname(file), token, open)) return false; // the slot file is there (or going): held
      throw err;
    }
    throw err;
  }
  try {
    writeSync(fd, JSON.stringify({ token, ...info }));
  } catch {
    // an empty slot file still holds the slot; it is judged by its refresh time
  } finally {
    closeSync(fd);
  }
  return true;
}

/**
 * Wait for a free slot in every pool (`slotPools`), in order, and hold them until `release()`. Waits while all slots
 * of a pool are held by live calls, up to `deadline` (ms since the epoch) or until `signal` aborts; then throws a
 * `busy`-style Error whose `code` is `slots-busy` (or `aborted`), after releasing what it took. A pool whose directory
 * cannot be made, or refuses new files, is skipped (better an unqueued call than a failed one). `open` (openSync) is
 * the call that creates a slot file.
 */
export async function acquireSlots({ home, pools, deadline, now = Date.now, sleep = defaultSleep, signal = null, staleMs = SLOT_STALE_MS, beatMs = SLOT_BEAT_MS, info = {}, open = openSync }: {
    home: string; pools: Array<{ key: string; limit: number }>; deadline: number; now?: () => number;
    sleep?: (ms: number) => Promise<void> | void; signal?: AbortSignal | null; staleMs?: number; beatMs?: number;
    info?: Record<string, unknown>; open?: typeof openSync;
  }): Promise<{ release: () => void; waitedMs: number; held: Array<{ key: string; limit: number; slot: number }> }> {
  const token = randomBytes(8).toString('hex');
  const held: Array<{ key: string; limit: number; file: string; slot: number; timer: ReturnType<typeof setInterval> }> = [];
  const started = now();
  const release = () => {
    for (const h of held.splice(0)) {
      if (h.timer) clearInterval(h.timer);
      try {
        if (readHolder(h.file)?.token === token) rmSync(h.file, { force: true });
      } catch {
        // a slot that cannot be removed goes stale and is taken over
      }
    }
  };
  try {
    for (const pool of pools) {
      const dir = path.join(home, 'slots', pool.key);
      try {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
      } catch {
        continue;
      }
      let waits = 0;
      let freedRun = 0; // passes in a row that freed a stale slot and still took none
      for (;;) {
        let took = null;
        for (let i = 0; i < pool.limit && took === null; i++) {
          const file = path.join(dir, `${i}.lock`);
          try {
            if (tryTake(file, token, { pid: process.pid, at: new Date(now()).toISOString(), ...info }, open)) took = { file, slot: i };
          } catch {
            took = { file: null, slot: i }; // the folder is not writable: go on unqueued
          }
        }
        if (took) {
          if (took.file) {
            const timer = setInterval(() => {
              try {
                const t = new Date();
                utimesSync(took.file, t, t);
              } catch {
                // gone (taken over as stale, or released): nothing to refresh
              }
            }, beatMs);
            timer.unref?.();
            held.push({ ...pool, ...took, timer });
          }
          break;
        }
        let freed = false;
        for (let i = 0; i < pool.limit; i++) if (freeIfStale(path.join(dir, `${i}.lock`), Date.now(), staleMs, token)) freed = true;
        // a freed slot is tried again at once, but not twice in a row without taking one (another waiter won it, or the
        // file system answers oddly): then the pass waits like any other, so the deadline and the signal still apply
        if (freed && freedRun < 1) {
          freedRun += 1;
          continue;
        }
        freedRun = 0;
        if (signal?.aborted) throw Object.assign(new Error('the call was cancelled while it waited for a free slot'), { code: 'aborted' });
        if (now() >= deadline) {
          throw Object.assign(new Error(`${pool.limit} call${pool.limit === 1 ? '' : 's'} to ${pool.key} ${pool.limit === 1 ? 'was' : 'were'} already in flight on this machine (the card's limit: ${pool.limit} at once), and none ended in time`), { code: 'slots-busy', pool });
        }
        waits += 1;
        // short at first (a call ends in seconds), then up to 2 s, with jitter so waiters do not move in step
        const base = Math.min(2000, 150 * 2 ** Math.min(waits, 4));
        await sleep(Math.max(1, Math.min(base + Math.floor(Math.random() * base * 0.5), Math.max(1, deadline - now()))));
      }
    }
  } catch (err) {
    release();
    throw err;
  }
  return { release, waitedMs: Math.max(0, now() - started), held: held.map(({ key, limit, slot }) => ({ key, limit, slot })) };
}
