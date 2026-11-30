// The broker's no-credits hold (a circuit breaker). Once a provider answers out of credits to a keyed call (HTTP 402,
// or an OpenAI-style 429/400 billing answer: `isOutOfCredits`, or an answer the card's `limits.noCredits` names, such
// as ElevenLabs' 401 quota_exceeded; `pixelriver image` too), further paid calls (keyed, not GET or HEAD) to that provider
// with that credential are refused with a cached `no-credits` error and no request, so an agent (or several concurrent
// gateway calls) cannot keep paying for refusals; GET and HEAD (the polls and downloads of jobs already paid for) still
// go. The hold is keyed on provider + credential, kept in `<home>/credit-holds.json` (shared by the CLI and the gateway
// processes, which change it under `credit-holds.json.lock`) and ends after NO_CREDITS_HOLD_MS, or earlier on positive
// credit evidence only: a credit figure above 0 extracted by `pixelriver keys test`, `pixelriver services balance` or a
// broker call to the card's balance endpoint (`showsCredit`). "Cannot tell" (no credit figure) never ends it. The
// card's check and balance endpoints are never held (they are how credit is seen again); the broker checks the hold
// right before a request leaves, not at its gate, so calls already past the gate when the 402 arrived are stopped
// too, and so is a call the broker is about to send again after a busy answer. Some vendors answer 402 only for paid
// models (OpenRouter's free models still work): the hold covers the whole provider + credential until it ends.
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { readProject } from '../project.mts';
import { isInt, isRecord } from '../guards.mts';
import { withFileLock, writeJsonAtomic } from './fsutil.mts';
import { homePaths } from './home.mts';
import type { FileLockOpts } from './fsutil.mts';

/** How long an out-of-credits answer holds further paid calls to the provider (with that credential). */
export const NO_CREDITS_HOLD_MS = 10 * 60_000;

/**
 * OpenAI's out-of-credit `error.code` / `error.type` values (https://developers.openai.com/api/docs/guides/error-codes,
 * 2026-10-17: HTTP 429 with type `insufficient_quota` and a billing code; `billing_hard_limit_reached` came as a 400).
 */
const OUT_OF_CREDIT_CODES = new Set([
  'insufficient_quota', 'credit_balance_exhausted', 'organization_spend_limit_exceeded', 'project_spend_limit_exceeded',
  'organization_usage_limit_exceeded', 'billing_hard_limit_reached',
]);
const OUT_OF_CREDIT_CODE_TEXT = new RegExp(`\\b(?:${[...OUT_OF_CREDIT_CODES].join('|')})\\b`, 'i');
/** OpenAI's out-of-credit wording. Gemini says the same for per-minute rate limits, so only the openai card reads it. */
const QUOTA_PHRASE = /exceeded your current quota/i;

/**
 * Is a refusal an out-of-credits answer (`no-credits`), not a rate limit or a bad request? Every HTTP 402; a 429 or
 * 400 whose error says so the way OpenAI does: `error.code` or `error.type` in OUT_OF_CREDIT_CODES (any card), or, for
 * the `openai` card only, "You exceeded your current quota" (in the message, or anywhere in a body that is not JSON or
 * was cut off, which is also searched for the codes). A plain 429 is a rate limit; 401/403 stay `invalid-key` here
 * (a card's `limits.noCredits` names the vendor answers that mean no credits whatever the status, such as ElevenLabs'
 * 401 quota_exceeded: the broker checks those first).
 * @param json the parsed body, if it parsed
 * @param [text] the raw body (possibly cut off)
 * @param [opts] the card id
 */
export function isOutOfCredits(status: number, json: unknown, text: string = '', { provider }: { provider?: string } = {}) {
  if (status === 402) return true;
  if (status !== 429 && status !== 400) return false;
  const phrase = provider === 'openai';
  const error = isRecord(json) && isRecord(json.error) ? json.error : null;
  if (error) {
    return [error.code, error.type].some((v) => typeof v === 'string' && OUT_OF_CREDIT_CODES.has(v.toLowerCase()))
      || (phrase && typeof error.message === 'string' && QUOTA_PHRASE.test(error.message));
  }
  if (isRecord(json)) return false;
  const raw = String(text ?? '');
  return OUT_OF_CREDIT_CODE_TEXT.test(raw) || (phrase && QUOTA_PHRASE.test(raw));
}

/** The project-wide out-of-credits switch in pixelriver/project.json. */
const GLOBAL_OUT_OF_CREDITS_KEY = 'services.onOutOfCredits';
const POLICIES: readonly unknown[] = ['stop', 'fallback'];

/**
 * The project's out-of-credits policy for `provider` and the setting that decided it: the provider's own
 * `services.<id>.onOutOfCredits` in pixelriver/project.json when it is `stop` or `fallback` (an audio provider running
 * dry need not stop the whole build), else `services.onOutOfCredits`: `stop` (stop the build, never fall back), else
 * `fallback` (the default, also with no project or an unreadable project.json). `stop` covers a rejected key
 * (`invalid-key`) too: either way no paid call can succeed until the user acts. The names stay (no alias): they are
 * the documented setting names, and the stop fix names the one that decided.
 * @param [provider] the card id
 */
export function outOfCreditsSetting(projectRoot: string | null | undefined, provider: string): { policy: 'stop' | 'fallback'; key: string } {
  const fallback: { policy: 'stop' | 'fallback'; key: string } = { policy: 'fallback', key: GLOBAL_OUT_OF_CREDITS_KEY };
  if (typeof projectRoot !== 'string' || !projectRoot) return fallback;
  let services;
  try {
    services = readProject(projectRoot)?.services;
  } catch {
    return fallback;
  }
  if (!isRecord(services)) return fallback;
  const own = typeof provider === 'string' && provider && Object.hasOwn(services, provider) && isRecord(services[provider]) ? services[provider].onOutOfCredits : undefined;
  if (POLICIES.includes(own)) return { policy: own as 'stop' | 'fallback', key: `services.${provider}.onOutOfCredits` };
  return services.onOutOfCredits === 'stop' ? { policy: 'stop', key: GLOBAL_OUT_OF_CREDITS_KEY } : fallback;
}

/**
 * The project's out-of-credits policy for `provider` (outOfCreditsSetting): `stop` or `fallback`.
 * @param [provider] the card id (`services.<id>.onOutOfCredits` wins over `services.onOutOfCredits`)
 */
export function outOfCreditsPolicy(projectRoot: string | null | undefined, provider: string): 'stop' | 'fallback' {
  return outOfCreditsSetting(projectRoot, provider).policy;
}

/** The stop a `stop` policy puts first in a fix; `key` is the setting that decided, `also` extends the parenthesis. */
const stopAct = (key = GLOBAL_OUT_OF_CREDITS_KEY, also = '') =>
  `stop the build (pixelriver/project.json ${key} is "stop"${also}): do not retry or fall back; commit only a passing state (else stash only your own unfinished change), log it, notify the user and end your turn`;

/** The named fallback when an audio provider (sound effects, music, speech) runs dry. */
const AUDIO_FALLBACK =
  "do not retry: report it and fall back to code-made audio: synthesize the sounds and music in code (Web Audio API synthesis, jsfxr/ZzFX-style SFX) and render them to audio files in the game's assets, so judges can hear them";

/**
 * What a `no-credits` fix tells the agent to do, by policy; `hold` says how the hold works and ends. `key` names the
 * setting behind a stop; `audio` (an audio provider) names code-made audio as the fallback.
 */
export function noCreditsFix(policy: 'stop' | 'fallback', hold: string, { key, audio = false }: { key?: string; audio?: boolean } = {}) {
  return `${policy === 'stop' ? stopAct(key) : audio ? AUDIO_FALLBACK : 'do not retry: report it and use a named fallback'}; ${hold}`;
}

/**
 * What an `invalid-key` fix tells the agent to do, by policy: `userFix` (what the user runs) as it is, after the stop
 * under `stop` (`key`: the setting behind it).
 */
export function invalidKeyFix(policy: 'stop' | 'fallback', userFix: string, { key }: { key?: string } = {}) {
  return policy === 'stop' ? `${stopAct(key, ', which covers a rejected key too')}; ${userFix}` : userFix;
}

const keyOf = (provider: string, credential: string) => `${provider}/${credential}`;
/** A hold as holdNoCredits writes it to the holds file (and keeps it in memoryOnly). */
export type HoldEntry = { at: string; until: string; status: number };
/** Holds this process could not write to the file (still honored here, until they end). */
const memoryOnly = new Map<string, HoldEntry>();
const memKey = (home: string, key: string) => `${path.resolve(home)}\n${key}`;

function readHolds(home: string): Record<string, unknown> {
  try {
    const data = JSON.parse(readFileSync(homePaths(home).holdsFile, 'utf8'));
    return isRecord(data) ? data : {};
  } catch {
    return {}; // missing or unreadable: no hold (a broken file must not block every call forever)
  }
}

/**
 * Read, change and write the holds file under its lock (`credit-holds.json.lock` next to it; fsutil.mts withFileLock),
 * so the CLI and the gateway processes never drop each other's hold. `change` gets the holds as read under the lock
 * and edits them in place. The file is written atomically, owner-only. When the lock is not had in time `change` still
 * runs (a hold recorded late is better than none). Throws when the home folder or the file cannot be written.
 * @param [lockOpts] the lock's timings and I/O, for tests
 */
function updateHolds(home: string, change: (all: Record<string, unknown>) => void, lockOpts?: FileLockOpts) {
  const file = homePaths(home).holdsFile;
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  withFileLock(`${file}.lock`, () => {
    const all = readHolds(home);
    change(all);
    writeJsonAtomic(file, all, { mode: 0o600 });
  }, lockOpts);
}

/**
 * Start (or restart) the hold for `provider` + `credential` at `nowMs`, under the holds file's lock, so a hold that
 * another process starts at the same moment is kept too. Never throws: when the file cannot be written the hold is
 * kept in this process only.
 * @param [status] the HTTP status of the out-of-credits answer
 * @param [lockOpts] the lock's timings and I/O, for tests
 */
export function holdNoCredits(home: string, provider: string, credential: string, nowMs: number = Date.now(), status: number = 402, lockOpts: FileLockOpts | undefined = undefined) {
  const key = keyOf(provider, credential);
  const entry: HoldEntry = { at: new Date(nowMs).toISOString(), until: new Date(nowMs + NO_CREDITS_HOLD_MS).toISOString(), status };
  try {
    updateHolds(home, (all) => {
      // drop ended holds; the holds file is PixelRiver's own (holdNoCredits writes it): isRecord does not prove `until`
      // is a string, and Date.parse reads any other value as no time (NaN) or a time, as before
      for (const [k, v] of Object.entries(all)) if (!isRecord(v) || !(Date.parse(v.until as string) > nowMs)) delete all[k];
      all[key] = entry;
    }, lockOpts);
    memoryOnly.delete(memKey(home, key));
  } catch {
    memoryOnly.set(memKey(home, key), entry);
  }
}

/**
 * The hold on `provider` + `credential` at `nowMs`, or null (`status`: what the vendor answered, 402 when unknown).
 */
export function noCreditsHold(home: string, provider: string, credential: string, nowMs: number = Date.now()): { at: string; until: string; leftMs: number; status: number } | null {
  const key = keyOf(provider, credential);
  // the holds file is PixelRiver's own (holdNoCredits writes it): the isRecord check below does not prove the fields'
  // types, which the checks after it test (Date.parse of until and at, isInt of status)
  const entry = (readHolds(home)[key] ?? memoryOnly.get(memKey(home, key))) as HoldEntry | undefined;
  if (!isRecord(entry)) return null;
  const until = Date.parse(entry.until);
  const at = Date.parse(entry.at);
  // ended, or not believable (a clock or a file edited to hold forever): no hold
  if (!(until > nowMs) || !(until - at <= NO_CREDITS_HOLD_MS) || at > nowMs + 60_000) return null;
  const status = isInt(entry.status) && entry.status >= 400 && entry.status < 600 ? entry.status : 402;
  return { at: entry.at, until: entry.until, leftMs: until - nowMs, status };
}

/**
 * End the hold on `provider` + `credential` (credit was seen again), under the holds file's lock, so the other holds
 * in the file stay. A file with no such hold is neither locked nor written. Never throws.
 * @param [lockOpts] the lock's timings and I/O, for tests
 * @returns whether a hold was there
 */
export function clearNoCredits(home: string, provider: string, credential: string, lockOpts: FileLockOpts | undefined = undefined): boolean {
  const key = keyOf(provider, credential);
  const hadMemory = memoryOnly.delete(memKey(home, key));
  let hadFile = false;
  try {
    if (Object.hasOwn(readHolds(home), key)) {
      hadFile = true;
      updateHolds(home, (all) => {
        delete all[key];
      }, lockOpts);
    }
  } catch {
    // best effort: the hold still ends on its own
  }
  return hadMemory || hadFile;
}

/**
 * Is this extracted value name a credit figure? Names saying credit, balance or remaining (case, `_` and `-` ignored),
 * but not usage or limit counters (`creditsUsed`, `characterCount`, `characterLimit`, `spent`, …): a limit above 0 says
 * nothing about what is left.
 */
export function isCreditField(name: string) {
  const n = String(name).toLowerCase().replace(/[^a-z0-9]/g, '');
  return /credit|balance|remaining/.test(n) && !/used|usage|count|limit|spent|consumed|total|cost|reset/.test(n);
}

/**
 * Does a key check or balance answer show credit? Only positive evidence counts: an extracted credit figure
 * (`isCreditField`) above 0. A check or balance that extracts no credit figure cannot tell, and never ends a hold.
 */
export function showsCredit(extract: Record<string, unknown> | null | undefined) {
  return Object.entries(isRecord(extract) ? extract : {}).some(([name, v]) => isCreditField(name) && typeof v === 'number' && Number.isFinite(v) && v > 0);
}
