// Project-local services bookkeeping under `.pixelriver/`: the spend ledger (`spend.jsonl`) and the state file
// (`services-state.json`: first-use notices and the discovered-model cache). Both are git-ignored working
// state. Nothing here ever holds a secret: callers pass already-redacted summaries, and `opts.redact` is a
// second pass over every string that is written.
import { appendFileSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isoDateTime } from '../dates.mts';
import { errorCode, field, isPlainRecord, isRecord } from '../guards.mts';
import { CliError } from '../output.mts';
import { mainFolder } from '../machine-record.mts';
import { ID_RE } from './pathutil.mts';
import { sleepSync, withFileLock, writeJsonAtomic as writeJsonFile } from './fsutil.mts';
import { projectPaths } from './home.mts';
import { linkBelowScratch } from '../paths.mts';
import { PROJECT_FILE, readProject } from '../project-root.mts';
import type { SpendUnit } from './pricing.mts';

/** Pauses between attempts to read a state file that is momentarily locked (antivirus, indexer). */
const READ_RETRY_DELAYS_MS = [20, 50, 100, 200];
const MAX_REDACT_DEPTH = 20;
/** Largest `usage` or `purpose` a ledger line may carry. */
const SPEND_FIELD_MAX_BYTES = 4096;

// isObj and isPlainObject stay boolean for the modules that import them: as type guards they would narrow those
// callers' untyped values and add about 55 errors there. This file narrows with the guards themselves.
/** An object that is not an array or null (guards.mts isRecord, without the narrowing). */
export const isObj = (v: unknown): boolean => isRecord(v);
/** A plain `{}` object (or a null-prototype one): not a Map, Date, class instance or array (guards.mts isPlainRecord). */
export const isPlainObject = (v: unknown): boolean => isPlainRecord(v);

/** Drop a leading byte-order mark. */
export const stripBom = (text: string) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

export function cliErr(message: string, code: string, fix: string) {
  return new CliError(message, 1, { error: { code, fix } });
}

/** A finite number from a number or a numeric string; otherwise undefined. */
function num(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

/**
 * Run every string in `value` (values and object keys, nested) through `redact`. Without a redactor the
 * value is returned untouched.
 * @template T
 */
export function redactDeep<T>(value: T, redact: ((text: string) => string) | undefined): T {
  if (typeof redact !== 'function') return value;
  const walk = (v: unknown, depth: number): unknown => {
    if (typeof v === 'string') return String(redact(v));
    if (depth >= MAX_REDACT_DEPTH && (Array.isArray(v) || isRecord(v))) return '[too deep]';
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1));
    if (isRecord(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [String(redact(k)), walk(x, depth + 1)]));
    return v;
  };
  // walk keeps the shape of the value (arrays stay arrays, records records, other values as they were) and only
  // replaces strings with strings, which is the T the signature promises; tsc cannot follow that through unknown
  return walk(value, 0) as T;
}

/**
 * Refuse (`scratch-link`) when any existing component of `segments`, walked from `root`, is a symbolic link or
 * junction. Used in gateway mode (`noLinks`) before every write under `.pixelriver/`, so the gateway, which runs
 * outside the agent's sandbox, never writes through a link out of the project. Missing components end the walk.
 * @param root the project root (a real path)
 * @param segments path components below `root`
 */
export function assertNoLinkInChain(root: string, segments: string[]) {
  let current = root;
  const walked: string[] = [];
  for (const seg of segments) {
    current = path.join(current, seg);
    walked.push(seg);
    let st;
    try {
      st = lstatSync(current);
    } catch (err) {
      if (errorCode(err) === 'ENOENT' || errorCode(err) === 'ENOTDIR') return;
      throw cliErr(`${walked.join('/')} could not be inspected (${errorCode(err) || 'error'})`, 'scratch-link', 'check the permissions of the .pixelriver folder');
    }
    if (st.isSymbolicLink()) {
      throw cliErr(`${walked.join('/')} is a symbolic link or junction, so nothing is written through it`, 'scratch-link', 'make .pixelriver an ordinary folder inside the project');
    }
  }
}

/**
 * Create `<root>/.pixelriver/` with its `.gitignore` (`*`, like every other PixelRiver scratch writer). With `noLinks`
 * (gateway mode) `.pixelriver` and `.pixelriver/.gitignore` must not be links.
 */
export function ensureScratch(projectRoot: string, { noLinks = false }: { noLinks?: boolean } = {}) {
  const root = path.resolve(projectRoot);
  const { scratch } = projectPaths(root);
  if (noLinks) assertNoLinkInChain(root, ['.pixelriver', '.gitignore']);
  mkdirSync(scratch, { recursive: true });
  if (noLinks) assertNoLinkInChain(root, ['.pixelriver']);
  try {
    writeFileSync(path.join(scratch, '.gitignore'), '*\n', { flag: 'wx' });
  } catch (err) {
    if (errorCode(err) !== 'EEXIST') throw err;
  }
}

/** What to tell the user when a write failed, by error code. */
function writeHint(code: unknown, dir: string) {
  if (code === 'EXDEV') return 'the .pixelriver folder is on a different drive than the project (a link?): make .pixelriver an ordinary folder inside the project';
  if (code === 'ENOSPC') return 'free some disk space, then run the command again';
  if (code === 'EROFS' || code === 'EACCES' || code === 'EPERM') return `check the permissions of ${dir} (and that no other program has the file open)`;
  return `check that ${dir} is writable and not locked by another program`;
}

/**
 * Write JSON atomically (fsutil.mts writeJsonAtomic: a temp file, then a rename that retries transient Windows locks;
 * `tmpDir` keeps the temp file out of a committed directory, with the staging next to the target when that rename
 * crosses volumes). A failure is a CliError (`file-unwritable`) whose fix fits the error code.
 * @param [opts] `rename` is a test hook
 */
export function writeJsonAtomic(file: string, data: unknown, { tmpDir, rename }: { tmpDir?: string; rename?: typeof import('node:fs').renameSync } = {}) {
  try {
    writeJsonFile(file, data, { tmpDir, rename });
  } catch (err) {
    throw cliErr(`${path.basename(file)} could not be written (${errorCode(err) || 'error'})`, 'file-unwritable', writeHint(errorCode(err), path.dirname(file)));
  }
}

// -------------------------------------------------------------------------------------- the state lock

/** Timings and I/O are injectable for tests only. */
export type StateOpts = { noLinks?: boolean, staleMs?: number, waitMs?: number, sleep?: (ms: number) => void, rename?: typeof import('node:fs').renameSync,
  open?: typeof import('node:fs').openSync, readFile?: typeof readFileSync, retryDelaysMs?: readonly number[], platform?: string };

/**
 * Run `fn` holding an exclusive lock file (fsutil.mts withFileLock with its defaults: stale after 10 s, a 12 s wait).
 * Parallel `pixelriver` calls from an agent would otherwise lose updates or both see a "first" use. The lock holds a
 * random token and is only released while it still holds ours, so a lock that was taken over as stale is never deleted
 * by its old owner. If the lock cannot be had in time, or cannot be made at all (outside Windows: a read-only
 * .pixelriver), `fn` runs anyway (a duplicated notice is better than a failed call; a write `fn` makes there then
 * reports the real error).
 * @template T
 */
export function withLock<T>(lockFile: string, fn: () => T, { staleMs, waitMs, sleep, rename, open, platform }: StateOpts = {}): T {
  return withFileLock(lockFile, fn, { staleMs, waitMs, sleep, rename, open, platform });
}

// ------------------------------------------------------------------------------ services-state.json

/**
 * Read the state file. Only a missing file (ENOENT) or unparseable / non-object content means "no state";
 * any other read error (EBUSY, EPERM, EACCES…) is retried a few times and then thrown, so a transient lock
 * is never mistaken for an empty state that the caller would then write over the real one.
 * @returns `corrupt`: the file exists with content that is not a JSON object
 */
function loadState(stateFile: string, { readFile = readFileSync, sleep = sleepSync, retryDelaysMs = READ_RETRY_DELAYS_MS }: StateOpts = {}): { state: Record<string, any>; corrupt: boolean } {
  let text;
  for (let attempt = 0; ; attempt++) {
    try {
      text = readFile(stateFile, 'utf8');
      break;
    } catch (err) {
      if (errorCode(err) === 'ENOENT') return { state: {}, corrupt: false };
      if (attempt >= retryDelaysMs.length) {
        throw cliErr(`services-state.json could not be read (${errorCode(err) || 'error'})`, 'state-unreadable', 'close whatever has .pixelriver/services-state.json open, then run the command again');
      }
      sleep(retryDelaysMs[attempt]);
    }
  }
  text = stripBom(String(text));
  if (!text.trim()) return { state: {}, corrupt: false };
  try {
    const data = JSON.parse(text);
    if (isRecord(data)) return { state: data, corrupt: false };
  } catch {
    // falls through
  }
  return { state: {}, corrupt: true };
}

/**
 * The project's `.pixelriver/services-state.json`: `{}` when it is missing, unreadable or not a JSON object.
 */
export function readState(projectRoot: string): Record<string, any> {
  try {
    return loadState(projectPaths(path.resolve(projectRoot)).stateFile, { retryDelaysMs: [] }).state;
  } catch {
    return {};
  }
}

/**
 * Read-modify-write the state file under a lock, atomically. `fn` is synchronous: it gets a copy of the
 * current state and returns the new state (a plain object), or mutates the copy and returns nothing. Keys
 * `fn` leaves alone survive, so each user of the file (notices, modelCache, …) only touches its own key.
 * The file is not rewritten when nothing changed. A file whose content cannot be parsed is copied to
 * `services-state.json.corrupt` before it is replaced. `opts` is for tests (timings, injected read).
 * @returns the state after the update
 */
export function updateState(projectRoot: string, fn: (state: Record<string, any>) => Record<string, any> | void, opts: StateOpts = {}): Record<string, any> {
  const root = path.resolve(projectRoot);
  const { stateFile } = projectPaths(root);
  ensureScratch(root, { noLinks: opts.noLinks === true });
  if (opts.noLinks === true) {
    assertNoLinkInChain(root, ['.pixelriver', path.basename(stateFile)]);
    assertNoLinkInChain(root, ['.pixelriver', `${path.basename(stateFile)}.lock`]);
  }
  return withLock(`${stateFile}.lock`, () => {
    const { state: current, corrupt } = loadState(stateFile, opts);
    const draft = structuredClone(current);
    const result = fn(draft);
    if (typeof result?.then === 'function') {
      Promise.resolve(result).catch(() => {}); // nobody will await it
      throw cliErr('the updateState callback must be synchronous: a promise would be mistaken for the new state', 'state-invalid', 'read what you need first, then call updateState with a plain function');
    }
    const next = result === undefined ? draft : result;
    if (!isPlainRecord(next)) throw cliErr('the services state must be a plain JSON object', 'state-invalid', 'return a plain object from the updateState callback');
    let changed;
    try {
      changed = JSON.stringify(next) !== JSON.stringify(current);
    } catch {
      throw cliErr('the services state must be JSON-serializable', 'state-invalid', 'keep only strings, numbers, booleans, arrays and plain objects in the state');
    }
    if (changed) {
      if (corrupt) {
        try {
          copyFileSync(stateFile, `${stateFile}.corrupt`);
        } catch {
          // best effort: the copy is for the user's benefit
        }
      }
      writeJsonAtomic(stateFile, next);
    }
    return next;
  }, opts);
}

/**
 * True exactly once per provider per project (the first call records `notices[providerId]`). Only the
 * `notices` key of the state file is touched.
 * @param [opts] `noLinks` (gateway mode): refuse when `.pixelriver` or the state file is a link
 */
export function firstUse(projectRoot: string, providerId: string, now: Date | number | string = new Date(), { noLinks = false }: { noLinks?: boolean } = {}): boolean {
  if (typeof providerId !== 'string' || !ID_RE.test(providerId)) {
    throw cliErr('firstUse needs a provider id (lowercase letters, digits and dashes)', 'ledger-invalid', 'pass the provider card id, for example `openai`');
  }
  let first = false;
  updateState(projectRoot, (state) => {
    const notices = isRecord(state.notices) ? state.notices : {};
    if (Object.hasOwn(notices, providerId)) return state;
    first = true;
    return { ...state, notices: { ...notices, [providerId]: isoDateTime(new Date(now)) } };
  }, { noLinks });
  return first;
}

// ------------------------------------------------------------------------------------ spend ledger

/**
 * A JSON-serializable copy of `value`, or a CliError when it cannot be serialized or is over the cap.
 */
function boundedJson(name: string, value: unknown): unknown {
  let json;
  try {
    json = JSON.stringify(value);
  } catch {
    throw cliErr(`a spend entry's ${name} must be JSON-serializable`, 'ledger-invalid', `pass plain strings, numbers and objects in ${name}`);
  }
  if (typeof json !== 'string') throw cliErr(`a spend entry's ${name} must be JSON-serializable`, 'ledger-invalid', `pass plain strings, numbers and objects in ${name}`);
  if (Buffer.byteLength(json) > SPEND_FIELD_MAX_BYTES) {
    throw cliErr(`a spend entry's ${name} is larger than ${SPEND_FIELD_MAX_BYTES} bytes`, 'ledger-invalid', `record a short summary in ${name}, not the whole response`);
  }
  return JSON.parse(json);
}

/** One line of the spend ledger as appendSpend builds it. */
type SpendLine = { at: string; provider: string; capability?: string; method?: string; path?: string; status?: number; usage?: unknown;
  credits?: number; usd?: number; estimated?: boolean; basis?: string; purpose?: string; taskId?: string;
  estimate?: { credits?: number; usd?: number }; settled?: { credits?: number; usd?: number };
  replaces?: { taskId?: string; at?: string; why: string }; unclear?: string; refused?: string; resent?: true; call?: CallShape };

/**
 * What fixes a picture call's price beside its tool, path and model (a ledger line's `call`): the size and quality asked,
 * the pictures asked (`asked`), the pictures sent with it (`inputs`) and an animation's frames. Never the prompt.
 */
export type CallShape = { size?: string; quality?: string; asked?: number; inputs?: number; frames?: number };

/** A call's shape as a ledger line keeps it: only its known fields of their types (a size or a quality a short word). */
export function callShape(v: unknown): CallShape | null {
  if (!isRecord(v)) return null;
  const out: CallShape = {};
  for (const k of ['size', 'quality'] as const) {
    const s = v[k];
    if (typeof s === 'string' && /^[A-Za-z0-9._-]{1,32}$/.test(s)) out[k] = s;
  }
  for (const k of ['asked', 'inputs', 'frames'] as const) {
    const n = v[k];
    if (typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 1000) out[k] = n;
  }
  return Object.keys(out).length ? out : null;
}

/** A provider task (job) id on a ledger line: letters, digits and `._:-`, at most 128 characters. */
const LEDGER_TASK_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
/** A `replaces.why` word ("retry", "regenerate", or another short word: a seed, not a closed list). */
const WHY_RE = /^[a-z][a-z-]{0,31}$/;
/** An `unclear` outcome code ("timeout", "network-error", "http-5xx", "answer-lost", …). */
const UNCLEAR_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** A `refused` vendor error code (Rodin's API_INSUFFICIENT_FUNDS, or `body-error`). */
const REFUSED_RE = /^[A-Za-z0-9_.:-]{1,100}$/;

/** `{ credits?, usd? }` with the finite figures of `o` (numeric strings too), or null when it has none. */
function figuresOf(o: unknown): { credits?: number; usd?: number } | null {
  if (!isRecord(o)) return null;
  const out: { credits?: number; usd?: number } = {};
  for (const key of ['credits', 'usd'] as const) {
    const n = num(o[key]);
    if (n !== undefined) out[key] = n;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * The two views of a ledger line's cost: `estimate` (PixelRiver's, from the card's cost note or table) and `settled` (what
 * the vendor reported). A line with one figure and neither view (`pixelriver image` writes these): `estimated: true` makes
 * it the estimate, else it is settled.
 * @param e a ledger line
 */
export function spendFigures(e: Record<string, any>): { estimate: { credits?: number; usd?: number } | null; settled: { credits?: number; usd?: number } | null } {
  let estimate = figuresOf(e?.estimate);
  let settled = figuresOf(e?.settled);
  if (!estimate && !settled) {
    const legacy = figuresOf(e);
    if (legacy && e.estimated === true) estimate = legacy;
    else settled = legacy;
  }
  return { estimate, settled };
}

/**
 * Append one call to `.pixelriver/spend.jsonl`: the game's one ledger, so a call from a linked git worktree of the game
 * counts against the same budget (mainFolder). Only the known fields are kept (never headers or bodies):
 * `{ at, provider, capability, method, path, status, usage?, credits?, usd?, estimated?, basis?, purpose?, taskId?,
 * estimate?, settled?, replaces?, unclear?, refused? }`. `at` defaults to now; `credits` and `usd` accept numeric strings;
 * `estimated: true` (kept only next to a figure) marks them as PixelRiver's estimate, with `basis` saying how it was made.
 * `usage` must be a plain object and `purpose` and `basis` strings, each at most 4 KB when serialized (otherwise a
 * CliError).
 *
 * Further fields: `taskId` is the vendor's task (job) id the call created or read; `estimate` (`{ credits?, usd? }`,
 * PixelRiver's estimate) and `settled` (`{ credits?, usd? }`, the vendor's figure) keep both views, and when they are given
 * `credits` / `usd` hold the settled figure, else the estimate (`estimated: true`); `replaces`
 * (`{ taskId?, at?, why }`) links a retry or a regeneration to the call it replaced (`at`: that call's ledger time);
 * `unclear` names an outcome that leaves open whether the vendor ran (and charged) the call; `refused` is the error
 * code of a 2xx answer that refused the request (the card's limits.bodyError: Rodin's 201 with error); `call` is a
 * picture call's shape (CallShape: what fixes its price beside its path and model). Lines without these fields stay
 * readable (spendFigures).
 * @param [opts] `noLinks` (gateway
 *   mode): refuse when `.pixelriver` or `spend.jsonl` is a symbolic link or junction
 */
export function appendSpend(projectRoot: string, entry: {
    at?: string; provider: string; capability?: string; method?: string; path?: string; status?: number;
    usage?: object; credits?: number | string; usd?: number | string; estimated?: boolean; basis?: string; purpose?: string;
    taskId?: string; estimate?: { credits?: number; usd?: number } | null; settled?: { credits?: number; usd?: number } | null;
    replaces?: { taskId?: string; at?: string; why?: string } | null; unclear?: string; refused?: string; resent?: boolean; call?: CallShape;
  }, { redact, now, noLinks = false }: { redact?: (text: string) => string; now?: Date | number | string; noLinks?: boolean } = {}) {
  if (!isRecord(entry) || typeof entry.provider !== 'string' || !entry.provider.trim()) {
    throw cliErr('a spend entry needs a provider', 'ledger-invalid', 'pass { provider, capability, method, path, status, … }');
  }
  const rec: SpendLine = { at: typeof entry.at === 'string' && entry.at ? entry.at : isoDateTime(now === undefined ? new Date() : new Date(now)), provider: entry.provider.trim() };
  // a card id: the spend summary keys tasks by provider and task id, so a provider can hold no separator
  if (!ID_RE.test(rec.provider)) throw cliErr('a spend entry\'s provider must be a provider card id (lowercase letters, digits and dashes)', 'ledger-invalid', 'pass the card id, for example `openai`');
  for (const key of ['capability', 'method', 'path'] as const) {
    const text = entry[key];
    if (typeof text === 'string' && text) rec[key] = text;
  }
  const status = num(entry.status);
  if (status !== undefined) rec.status = status;
  if (entry.usage !== undefined && entry.usage !== null) {
    if (!isPlainRecord(entry.usage)) throw cliErr('a spend entry\'s usage must be a plain object', 'ledger-invalid', 'pass usage as { inputTokens: 12, … }');
    rec.usage = boundedJson('usage', entry.usage);
  }
  const estimate = figuresOf(entry.estimate);
  const settled = figuresOf(entry.settled);
  const counted = settled ?? estimate;
  for (const key of ['credits', 'usd'] as const) {
    const n = counted ? counted[key] : num(entry[key]);
    if (n !== undefined) rec[key] = n;
  }
  // a PixelRiver estimate (`pixelriver image`: usage × the card's cost note), not a figure the vendor reported
  const isEstimate = (counted ? !settled : entry.estimated === true) && (rec.credits !== undefined || rec.usd !== undefined);
  if (isEstimate) rec.estimated = true;
  // how the estimate was made, also next to a settled figure (the two can then be compared)
  if (isEstimate || estimate) {
    if (typeof entry.basis === 'string' && entry.basis) {
      boundedJson('basis', entry.basis);
      rec.basis = entry.basis;
    }
  }
  if (entry.purpose !== undefined && entry.purpose !== null) {
    if (typeof entry.purpose !== 'string') throw cliErr('a spend entry\'s purpose must be a string', 'ledger-invalid', 'pass purpose as a short text');
    boundedJson('purpose', entry.purpose);
    if (entry.purpose) rec.purpose = entry.purpose;
  }
  if (typeof entry.taskId === 'string' && LEDGER_TASK_RE.test(entry.taskId)) rec.taskId = entry.taskId;
  if (estimate) rec.estimate = estimate;
  if (settled) rec.settled = settled;
  if (isRecord(entry.replaces)) {
    const r = entry.replaces;
    const link: { taskId?: string; at?: string } = {};
    if (typeof r.taskId === 'string' && LEDGER_TASK_RE.test(r.taskId)) link.taskId = r.taskId;
    if (typeof r.at === 'string' && Number.isFinite(Date.parse(r.at))) link.at = r.at;
    if (link.taskId || link.at) rec.replaces = { ...link, why: typeof r.why === 'string' && WHY_RE.test(r.why) ? r.why : 'retry' };
  }
  if (typeof entry.unclear === 'string' && UNCLEAR_RE.test(entry.unclear)) rec.unclear = entry.unclear;
  if (typeof entry.refused === 'string' && REFUSED_RE.test(entry.refused)) rec.refused = entry.refused;
  // a create the vendor dedupes, sent again for a job already on the ledger: no second figure (operations.mts)
  if (entry.resent === true) rec.resent = true;
  const shape = callShape(entry.call);
  if (shape) rec.call = shape;
  const root = ledgerFolder(projectRoot);
  ensureScratch(root, { noLinks });
  if (noLinks) assertNoLinkInChain(root, ['.pixelriver', path.basename(projectPaths(root).ledgerFile)]);
  // every mode: the ledger file itself is never a link (an append would write wherever it points)
  else if (linkBelowScratch(projectPaths(root).ledgerFile)) {
    throw cliErr('.pixelriver/spend.jsonl is a symbolic link or junction, so nothing is written through it', 'scratch-link', 'make it an ordinary file inside .pixelriver');
  }
  appendFileSync(projectPaths(root).ledgerFile, `${JSON.stringify(redactDeep(rec, redact))}\n`);
}

/** The folder whose ledger counts this game's calls: the game in the main work tree, for a linked git worktree of it. */
const ledgerFolder = (projectRoot: string) => mainFolder(projectRoot) ?? path.resolve(projectRoot);

/**
 * Every recorded call of this game, oldest first (ledgerFolder). Blank, partial and non-object lines are skipped.
 */
export function readSpend(projectRoot: string): Array<Record<string, any>> {
  let text;
  try {
    text = readFileSync(projectPaths(ledgerFolder(projectRoot)).ledgerFile, 'utf8');
  } catch {
    return [];
  }
  const out: Array<Record<string, unknown>> = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      if (isRecord(entry)) out.push(entry);
    } catch {
      // a partial write or a hand edit
    }
  }
  return out;
}

/** Round away floating-point noise from summed money. */
const round = (n: number) => Math.round(n * 1e6) / 1e6;

// ------------------------------------------------------------------------------------------ credits for people

const thousands = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/**
 * A credit figure as people read it: whole credits with thousands separators ("17,415", never "17415.0024"); a figure
 * above 0 that rounds to 0 is "<1". The data keeps the exact sum.
 */
export function creditsText(n: number) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return String(n);
  const whole = Math.round(n);
  if (whole === 0 && n > 0) return '<1';
  return whole < 0 ? `-${thousands(-whole)}` : thousands(whole);
}

const PLAN_PRICE_RE = /\b([A-Z][A-Za-z0-9+-]*) \$(\d+(?:\.\d+)?) \((\d+(?:\.\d+)?)\s*([kKmM])?(?: credits)?\)/g;

/**
 * The monthly plan prices a cost note lists, e.g. "plans: Free 10k credits, Starter $6 (30k), Creator $22 (121k)":
 * `[{ plan: 'Starter', usd: 6, credits: 30000 }, …]` (a plan without a dollar price is left out).
 */
export function planPrices(note: unknown) {
  if (typeof note !== 'string') return [];
  const out: Array<{ plan: string; usd: number; credits: number }> = [];
  for (const m of note.matchAll(PLAN_PRICE_RE)) {
    const scale = { k: 1e3, m: 1e6 }[(m[4] ?? '').toLowerCase()] ?? 1;
    const credits = Number(m[3]) * scale;
    const usd = Number(m[2]);
    if (credits > 0 && usd > 0 && !out.some((p) => p.plan === m[1])) out.push({ plan: m[1], usd, credits });
  }
  return out;
}

/** Every plan price a provider card's capability cost notes list (the first listing of a plan wins). */
export function providerPlanPrices(card: unknown) {
  const out: Array<{ plan: string; usd: number; credits: number }> = [];
  const capabilities = field(card, 'capabilities');
  for (const cap of Array.isArray(capabilities) ? capabilities : []) {
    for (const p of planPrices(field(field(cap, 'cost'), 'note'))) if (!out.some((q) => q.plan === p.plan)) out.push(p);
  }
  return out;
}

/**
 * The plan a balance read records: a plan or tier text naming a listed plan, else a credit limit (a field named
 * *Limit or limit) within 2% of one plan's monthly credits (ElevenLabs characterLimit 121000 is Creator).
 * @param extract what the balance request extracted
 */
export function planFromBalance(extract: Record<string, unknown> | null | undefined, plans: Array<{ plan: string; credits: number }>): string | null {
  if (!isRecord(extract) || !plans.length) return null;
  for (const [k, v] of Object.entries(extract)) {
    if (typeof v !== 'string' || !/plan|tier/i.test(k)) continue;
    const hit = plans.find((p) => p.plan.toLowerCase() === v.trim().toLowerCase());
    if (hit) return hit.plan;
  }
  for (const [k, v] of Object.entries(extract)) {
    if (typeof v !== 'number' || !/limit$/i.test(k) || v <= 0) continue;
    const hit = plans.find((p) => Math.abs(p.credits - v) <= p.credits * 0.02);
    if (hit) return hit.plan;
  }
  return null;
}

const dollars = (usd: number) => (usd < 0.01 ? '<$0.01' : `$${usd.toFixed(2)}`);

/**
 * What a credit figure costs in dollars at the card's plan prices: "≈ $3.17 at Creator" for the plan the balance
 * recorded, else the span of the listed plans ("≈ $2.87 at Pro to $3.48 at Starter"). Null without plan prices.
 */
export function creditsUsdText(credits: number, plans: Array<{ plan: string; usd: number; credits: number }>, plan: string | null = null) {
  if (typeof credits !== 'number' || !Number.isFinite(credits) || credits <= 0 || !plans.length) return null;
  const cost = (p: { usd: number; credits: number }) => (credits * p.usd) / p.credits;
  const known = plan ? plans.find((p) => p.plan === plan) : null;
  if (known) return `≈ ${dollars(cost(known))} at ${known.plan}`;
  const sorted = [...plans].sort((a, b) => cost(a) - cost(b));
  const [lo, hi] = [sorted[0], sorted[sorted.length - 1]];
  if (lo === hi || dollars(cost(lo)) === dollars(cost(hi))) return `≈ ${dollars(cost(lo))} at ${lo === hi ? lo.plan : `${lo.plan} to ${hi.plan}`}`;
  return `≈ ${dollars(cost(lo))} at ${lo.plan} to ${dollars(cost(hi))} at ${hi.plan}`;
}

const READ_METHODS = new Set(['GET', 'HEAD']);

/**
 * What a ledger line is: `priced` (it carries a usd or credits figure), `poll` (a GET or HEAD: a job status poll, a
 * download, a model list; not billed), `failed` (the vendor refused or never answered: a non-2xx status, a 2xx
 * that refused the request (`refused`) and charged nothing, no status for a sent request, or a judge session that
 * exited non-zero) or `unpriced` (a successful billable call with no figure: its cost is unknown, never zero).
 */
export function callClass(e: Record<string, any>): 'priced' | 'poll' | 'failed' | 'unpriced' {
  const charged = (num(e.usd) ?? 0) > 0 || (num(e.credits) ?? 0) > 0;
  if (typeof e.refused === 'string' && e.refused && !charged) return 'failed';
  if (num(e.usd) !== undefined || num(e.credits) !== undefined) return 'priced';
  const method = typeof e.method === 'string' ? e.method.toUpperCase() : '';
  if (READ_METHODS.has(method)) return 'poll';
  const status = num(e.status);
  if (method === 'SESSION') return status === 0 ? 'unpriced' : 'failed';
  if (status === undefined) return method ? 'failed' : 'unpriced';
  return status >= 200 && status < 300 ? 'unpriced' : 'failed';
}

/** How much of a counted figure is in credits and in usd. */
export type SpendFigure = { credits?: number; usd?: number };
/** One provider's row of spendSummary (tallySpend): the counts, the figures and how they were reached. */
export type SpendRow = {
  calls: number; paid: number; polls: number; failed: number; priced: number; unpriced: number;
  unclear?: number; credits?: number; usd?: number;
  estimated?: boolean; creditsEstimated?: boolean; usdEstimated?: boolean;
  estimate?: SpendFigure; settled?: SpendFigure; settledTasks?: number;
  replaced?: { tasks: number } & SpendFigure;
  allowance?: unknown;
};

/**
 * Calls and spend per provider, next to each service's allowance from `project.json`.
 * `byProvider[id]` is `{ calls, paid, polls, failed, priced, unpriced, credits?, usd?, estimated?, allowance? }`:
 * `paid` = priced + unpriced (successful billable calls), `polls` the GET/HEAD lines (not billed), `failed` the
 * refused or unanswered calls; `credits`/`usd` only when some call reported them (`estimated: true` when some of that
 * is PixelRiver's estimate). A usd total is a floor whenever `unpriced` is above 0. A provider with an allowance but no
 * calls shows `calls: 0`. `allowance` maps service id to its allowance for every service that has one. `totals` sums
 * the rows.
 * @param [project] the parsed `pixelriver/project.json`
 */
export function spendSummary(projectRoot: string, project: { services?: Record<string, { allowance?: object }> }) {
  const entries = readSpend(projectRoot);
  const rows = tallySpend(entries);
  const row = (id: string) => {
    let r = rows.get(id);
    if (!r) rows.set(id, (r = emptyRow()));
    return r;
  };
  const allowance = new Map();
  const services = isRecord(project?.services) ? project.services : {};
  for (const [id, svc] of Object.entries(services)) {
    if (!isRecord(svc) || svc.allowance === undefined || svc.allowance === null) continue;
    allowance.set(id, svc.allowance);
    row(id).allowance = svc.allowance;
  }
  const totals: { calls: number; paid: number; polls: number; failed: number; priced: number; unpriced: number; usd: number; usdCalls: number; estimated: boolean; unclear?: number; replaced?: number } = { calls: 0, paid: 0, polls: 0, failed: 0, priced: 0, unpriced: 0, usd: 0, usdCalls: 0, estimated: false, unclear: 0, replaced: 0 };
  // the lines whose usd figure is counted: a task's earlier lines give way to its last settled one
  const last = lastSettledLines(entries);
  entries.forEach((e, i) => {
    if (typeof e.provider !== 'string' || !e.provider || num(e.usd) === undefined) return;
    const k = taskKey(e);
    if (!(k && last.has(k) && last.get(k) !== i)) totals.usdCalls += 1;
  });
  for (const r of rows.values()) {
    for (const k of ['calls', 'paid', 'polls', 'failed', 'priced', 'unpriced'] as const) totals[k] += r[k];
    totals.usd += r.usd ?? 0;
    totals.unclear = (totals.unclear ?? 0) + (r.unclear ?? 0);
    totals.replaced = (totals.replaced ?? 0) + (r.replaced?.tasks ?? 0);
    if (r.usdEstimated && r.usd !== undefined) totals.estimated = true;
  }
  totals.usd = round(totals.usd);
  if (!totals.unclear) delete totals.unclear;
  if (!totals.replaced) delete totals.replaced;
  // fromEntries creates own properties, so a hostile id such as "__proto__" stays an ordinary key
  return { byProvider: Object.fromEntries(rows), allowance: Object.fromEntries(allowance), totals };
}

const roundMoney = (n: number) => Math.round(n * 1e6) / 1e6;
/** The currencies a budget allowance can name, in the order they are checked and reported. */
const BUDGET_UNITS = ['credits', 'usd'] as const;

/**
 * A spend figure (a row's, or a call's estimate) in one budget currency: in dollars its credits count too, at
 * `creditUsd` (the dollars one credit costs, where the provider's card states it: pricing.mts creditUsd). A figure that
 * holds both is counted in each, so such a budget refuses early, never late.
 */
function figureIn(figure: SpendFigure, unit: SpendUnit, creditUsd: number | null): number {
  if (unit === 'usd' && creditUsd !== null) return (figure.usd ?? 0) + (figure.credits ?? 0) * creditUsd;
  return figure[unit] ?? 0;
}

/**
 * What is left of a row's budget allowance, per currency it names; undefined when the allowance is not a budget. A
 * dollar budget counts the provider's credits at `creditUsd`, where its card states that price (figureIn).
 */
export function allowanceLeft(row: Pick<SpendRow, 'allowance' | 'credits' | 'usd'>, { creditUsd = null }: { creditUsd?: number | null } = {}): SpendFigure | undefined {
  const a = row.allowance;
  if (!isRecord(a) || a.mode !== 'budget') return undefined;
  const out: SpendFigure = {};
  for (const unit of BUDGET_UNITS) {
    const amount = a[unit];
    if (typeof amount === 'number' && Number.isFinite(amount)) out[unit] = roundMoney(amount - figureIn(row, unit, creditUsd));
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * The budget a paid call would pass (allowanceOver): the currency, the budget, what is used and left, this call's estimate
 * when it was known, how many paid calls have no price (so more may be used), and why: nothing is left (`used-up`), the
 * estimate is more than what is left (`over`), or the ledger would count the call in none of the budget's currencies
 * (`unpriced`: it would not count against the budget; `units` are the budget's, `callUnits` those the call is counted in,
 * none where PixelRiver has no price for it).
 */
export type AllowanceOver = { unit: SpendUnit; budget: number; used: number; left: number; estimate?: number; unpriced: number; why: 'used-up' | 'over' | 'unpriced'; units?: SpendUnit[]; callUnits?: SpendUnit[] };

/**
 * Would a paid call to `provider` pass the game's budget allowance (`services.<provider>.allowance` with mode `budget`
 * and its `credits` and/or `usd`)? What is used is what `pixelriver services spend` counts (the ledger, PixelRiver's
 * estimates included). A budget is passed when nothing is left of it; when the ledger would count this call in none of
 * the currencies the budget names (`counted`: pricing.mts countedIn), since the budget cannot count it (`unpriced`: the
 * callers send it with a warning, http.mts allowanceUncounted; `counted` null: the card does not name the call as one it
 * prices, so nothing is said); or when this
 * call's `estimate`, where it is known before the call, is more than what is left. A call estimated at nothing (a job's
 * status poll or download the card prices at 0) spends nothing and is never refused. A dollar budget counts credits at
 * `creditUsd`, the dollars one costs where the provider's card states it (figureIn). The allowance
 * is read from project.json as written, confirmed on this machine or not: a budget only ever refuses here, it grants
 * nothing (machine-record.mts). Null when the call passes no budget, or there is no project.json; a project.json that
 * cannot be read is a `project-invalid` CliError, since then the budget is not known.
 */
export function allowanceOver(projectRoot: string, provider: string, { estimate = null, counted, creditUsd = null }: { estimate?: SpendFigure | null; counted: readonly SpendUnit[] | null; creditUsd?: number | null }): AllowanceOver | null {
  const figures = estimate ? [estimate.usd, estimate.credits].filter((n) => typeof n === 'number' && Number.isFinite(n)) : [];
  if (figures.length && figures.every((n) => n === 0)) return null;
  let project: Record<string, unknown>;
  try {
    project = readProject(projectRoot);
  } catch (err) {
    if (!existsSync(path.join(projectRoot, PROJECT_FILE))) return null;
    throw new CliError(`${PROJECT_FILE.replace(/\\/g, '/')} cannot be read, so this game's spending allowances are not known and nothing was sent`, 1, {
      error: { code: 'project-invalid', reason: err instanceof Error ? err.message : String(err), fix: 'fix pixelriver/project.json by hand or restore it from git, then send the call again' },
    });
  }
  const allowance = field(field(field(project, 'services'), provider), 'allowance');
  if (!isRecord(allowance) || allowance.mode !== 'budget') return null;
  const row = spendSummary(projectRoot, { services: { [provider]: { allowance } } }).byProvider[provider];
  const left = allowanceLeft(row, { creditUsd });
  if (!left) return null;
  // each currency the budget names, with what is left of it
  const named = BUDGET_UNITS.flatMap((unit) => {
    const remaining = left[unit];
    if (remaining === undefined) return [];
    const budget = allowance[unit] as number; // allowanceLeft names a unit only where the allowance holds a finite number
    return [{ unit, budget, used: roundMoney(figureIn(row, unit, creditUsd)), left: remaining, unpriced: row.unpriced }];
  });
  const spent = named.find((b) => b.left <= 0);
  if (spent) return { ...spent, why: 'used-up' };
  // the currencies the budget counts this call in: dollars count credits too where a credit's price is known
  const counts = (unit: SpendUnit) => counted === null || counted.includes(unit) || (unit === 'usd' && creditUsd !== null && counted.includes('credits'));
  if (counted !== null && named.length && !named.some((b) => counts(b.unit))) return { ...named[0], why: 'unpriced', units: named.map((b) => b.unit), callUnits: [...counted] };
  for (const b of estimate ? named : []) {
    if (!estimate || !counts(b.unit)) continue;
    const cost = roundMoney(figureIn(estimate, b.unit, creditUsd));
    if (Number.isFinite(cost) && cost > b.left) return { ...b, estimate: cost, why: 'over' };
  }
  return null;
}

/** A provider's spend row before any call is counted. */
const emptyRow = (): SpendRow => ({ calls: 0, paid: 0, polls: 0, failed: 0, priced: 0, unpriced: 0 });
/** The task a ledger line names (provider and task id), or null. */
const taskKey = (e: Record<string, unknown>) => (typeof e.taskId === 'string' && e.taskId ? `${e.provider}\n${e.taskId}` : null);

/** Per task, the index of its last line with a settled figure (the figure the task costs). */
function lastSettledLines(entries: Array<Record<string, unknown>>) {
  const last = new Map<string, number>();
  entries.forEach((e, i) => {
    const k = typeof e.provider === 'string' && e.provider ? taskKey(e) : null;
    if (k && spendFigures(e).settled) last.set(k, i);
  });
  return last;
}

/**
 * Per provider, the rows of spendSummary from ledger lines (oldest first). A task (the same provider and `taskId` on
 * several lines: the call that created it, its polls, its download) costs its last settled figure when a line reports
 * one, which then stands in for the estimate on its creating line (the row's `settledTasks`); otherwise each line
 * counts its own figure. Besides the counts and `credits` / `usd` (with `estimated`, `creditsEstimated`,
 * `usdEstimated` when some of it is PixelRiver's estimate), a row has `estimate` and `settled` (`{ credits?, usd? }`: how much
 * of the counted figure is each), `unclear` (calls whose outcome left open whether the vendor ran them) and `replaced`
 * (`{ tasks, credits?, usd? }`: what the calls a later call `replaces` cost: regenerations name a task id, retries the
 * replaced line's `at`; a line with a task id stands for its whole task).
 */
function tallySpend(entries: Array<Record<string, any>>): Map<string, SpendRow> {
  const rows = new Map();
  const row = (id: string) => {
    let r = rows.get(id);
    if (!r) rows.set(id, (r = emptyRow()));
    return r;
  };
  const key = taskKey;
  // the line whose settled figure a task costs (its last), and the tasks a later line replaces
  const lastSettled = lastSettledLines(entries);
  const replaced = new Set<string>();
  // a retry names the call it replaces by that call's ledger time (`replaces.at`): the task of that line, or the line itself
  const byAt = new Map<string, number>();
  const replacedLines = new Set<number>();
  entries.forEach((e, i) => {
    if (typeof e.provider !== 'string' || !e.provider) return;
    if (typeof e.at === 'string' && !byAt.has(`${e.provider}\n${e.at}`)) byAt.set(`${e.provider}\n${e.at}`, i);
    if (!isRecord(e.replaces)) return;
    if (typeof e.replaces.taskId === 'string') replaced.add(`${e.provider}\n${e.replaces.taskId}`);
    else if (typeof e.replaces.at === 'string') {
      const j = byAt.get(`${e.provider}\n${e.replaces.at}`);
      if (j === undefined || j === i) return;
      const target = key(entries[j]);
      if (target) replaced.add(target);
      else replacedLines.add(j);
    }
  });
  const settledFrom = new Set<string>();
  entries.forEach((e, i) => {
    if (typeof e.provider !== 'string' || !e.provider) return;
    const r = row(e.provider);
    r.calls += 1;
    const kind = callClass(e);
    if (kind === 'poll') r.polls += 1;
    else if (kind === 'failed') r.failed += 1;
    else {
      r.paid += 1;
      r[kind] += 1;
    }
    if (typeof e.unclear === 'string' && e.unclear) r.unclear = (r.unclear ?? 0) + 1;
    const k = key(e);
    const { estimate, settled } = spendFigures(e);
    let figure = settled ?? estimate;
    let estimated = !settled && Boolean(estimate);
    if (k && lastSettled.has(k)) {
      // a settled task costs its last settled figure once, however many lines name it
      if (lastSettled.get(k) !== i) {
        if (estimate && !settled) settledFrom.add(k);
        figure = null;
      } else estimated = false;
    }
    if (!figure) return;
    for (const unit of ['credits', 'usd'] as const) {
      if (figure[unit] === undefined) continue;
      r[unit] = (r[unit] ?? 0) + figure[unit];
      const view = estimated ? 'estimate' : 'settled';
      r[view] = { ...(r[view] ?? {}), [unit]: (r[view]?.[unit] ?? 0) + figure[unit] };
      if (estimated) {
        r.estimated = true;
        r[`${unit}Estimated`] = true; // which figure holds the estimate (the spend table marks only that one)
      }
      if ((k && replaced.has(k)) || replacedLines.has(i)) {
        r.replaced = r.replaced ?? { tasks: 0 };
        r.replaced[unit] = (r.replaced[unit] ?? 0) + figure[unit];
      }
    }
  });
  for (const k of settledFrom) row(k.split('\n')[0]).settledTasks = (row(k.split('\n')[0]).settledTasks ?? 0) + 1;
  for (const k of replaced) {
    const [provider, taskId] = k.split('\n');
    if (!entries.some((e) => e.provider === provider && e.taskId === taskId)) continue;
    const r = row(provider);
    r.replaced = r.replaced ?? { tasks: 0 };
    r.replaced.tasks += 1;
  }
  for (const j of replacedLines) {
    const r = row(entries[j].provider);
    r.replaced = r.replaced ?? { tasks: 0 };
    r.replaced.tasks += 1;
  }
  for (const r of rows.values()) {
    // the two views only where they differ: some of the row is settled and some estimated, or a task's estimate settled
    if (!(r.estimate && r.settled) && !r.settledTasks) {
      delete r.estimate;
      delete r.settled;
    }
    for (const unit of ['credits', 'usd'] as const) {
      if (r[unit] !== undefined) r[unit] = round(r[unit]);
      for (const view of ['estimate', 'settled', 'replaced']) if (r[view]?.[unit] !== undefined) r[view][unit] = round(r[view][unit]);
    }
  }
  return rows;
}

/**
 * This project's receipts for one provider since `since` (an ISO time, such as a balance snapshot's): the spend row of
 * the ledger lines at or after it (tallySpend). A line without a readable time is left out.
 */
export function receiptsSince(projectRoot: string, provider: string, since: string): SpendRow {
  const from = Date.parse(since);
  const lines = readSpend(projectRoot).filter((e) => e.provider === provider && Number.isFinite(Date.parse(e.at)) && (!Number.isFinite(from) || Date.parse(e.at) >= from));
  return tallySpend(lines).get(provider) ?? emptyRow();
}

/**
 * What moved an account's balance outside this project: the balance change since the snapshot (`used`, balances.mts
 * balanceUsed) minus this project's receipts since then (credits). The figure compared is the one credit-like name
 * the balance used (credits, balance, characters…); none, or several unrelated ones: null (the difference cannot be
 * told). `unpriced` counts this project's paid calls with no figure since then: their cost is inside `other`. `other`
 * below 0 means the receipts are above the balance change (PixelRiver's estimates ran high, or credits were refunded or are
 * still held).
 * @param receipts receiptsSince's row
 */
export function otherSpend(used: Record<string, number> | null | undefined, receipts: Record<string, any>): { name: string; used: number; receipts: number; other: number; estimated: boolean; unpriced: number } | null {
  const figures: Record<string, number> = isRecord(used) ? used : {};
  const names = Object.keys(figures).filter((k) => typeof figures[k] === 'number' && Number.isFinite(figures[k]));
  const name = names.length === 1 ? names[0] : names.find((k) => /credit|character|balance/i.test(k));
  if (!name) return null;
  const mine = typeof receipts?.credits === 'number' ? receipts.credits : 0;
  return { name, used: figures[name], receipts: round(mine), other: round(figures[name] - mine), estimated: receipts?.creditsEstimated === true, unpriced: receipts?.unpriced ?? 0 };
}
