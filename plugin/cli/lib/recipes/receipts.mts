// Receipts: the record of one run, every value used in every step of it. A run is a folder under the game's git-ignored
// `.pixelriver/recipes/runs/<run id>/`:
//   header.json                     written once, atomically, never rewritten: what the run is (`schema`: 1 for a
//                                   one-step receipt, 2 for a recipe run, whose log may hold `job` lines; a recipe run
//                                   of format 1 reads as before, and one of a format above this version's is
//                                   `newer-format`: made by a newer PixelRiver, never called damaged)
//   events.jsonl                    append-only, one JSON object per line: `{ n, at, type, …, prev }`
//   steps/<step>/<attempt>/<file>   the kept takes of that attempt
// The run id is the UTC time it was made to the millisecond and six random hex digits, all lower case (it goes into
// ids that allow only [a-z0-9-], such as Home's review ids): 20261204t101502123z-3fa9c1, the folder name, sorted by time. Times in a
// receipt are full ISO times with milliseconds.
//
// The chain: each line's `prev` is the hash of the line before it, line 1's the hash of header.json, so an edit after
// the fact shows. State is computed from the log (readRun), never stored, and only from the lines up to the seal. A run
// is sealed by a `sealed` line, after which nothing is appended (`receipt-sealed`); sealing returns the run's digest, the
// hash of the log through its seal line, which a record outside the run pins. verifyRun recomputes the chain and every
// kept take's hash. The hashes are blind to line ends, because a sealed receipt is later committed as values and may be
// checked out with CRLF: a line's hash is over its bytes without any trailing CR or LF, and the header's hash and the
// digest read CRLF as LF (JSON never holds a raw CR, so nothing is lost). A last line with no line feed is a write that
// was cut (a kill, a full disk): readRun reports it (`cut-tail`) without calling the run damaged, and the next append
// cuts the log back to its last whole line first. A last line that is a whole event continuing the chain is an event
// whose line feed was lost (`no-final-newline`): the next append writes the line feed and never cuts it, so a seal is
// never removed. A whole line that is not an event, a broken chain or a line after the seal is damage: nothing more is
// appended to such a run (`receipt-damaged`).
//
// A step run alone writes a one-step receipt (writeStepReceipt): kind `step`, step id `step`, attempt 1, sealed at once;
// when it fails part-way it removes the run folder it made. What a receipt may hold is guarded where every event is
// written (appendEvent): options, details, notes, the provider, the cost and each output's facts pass provenance's
// guards (recordSummary with the command's redactor, then redactDeep), and the whole event passes redactDeep. An option
// of type `url` goes through provenance's scrubUrl first (no credentials, query or fragment); one of type `path` is kept
// project-relative, or as its base name outside the project; every other option value is kept as given. Paths of inputs
// and outputs are project-relative, or a base name for a file outside the project. Details and notes, text the command
// wrote, lose the machine's part of any path they quote (machinePathScrubber). Nothing is written through a link, by
// the rule writeAssetMeta and appendSpend keep: outside gateway mode `.pixelriver` itself may be a link and nothing
// below it may; in gateway mode (`noLinks`) nothing on the way may (`scratch-link`).
//
// One writer per run: a one-step receipt makes its run and seals it in one call. A run that several processes append to
// (a recipe run's steps) is appended to only by the holder of its lock: every appending function takes a `lock`
// (`{ assert() }`, which throws when the lock is lost), required for a recipe run (`receipt-lock-required`), and calls it
// right before it reads the log and again right before it writes the line.
//
// A recipe run (createRecipeRun; its header: run-header.mts) is bound by the same guard as a one-step receipt: its
// options are typed by the header's pinned contracts, and a step's start and finish go through startStep and
// finishStep, the same pieces writeStepReceipt is built on (the contract checked, the inputs hashed, the outputs
// hashed, measured, held to what their contract promises and kept as takes under `steps/<step>/<attempt>/`). A pick
// goes through recordPick (it must name a candidate) and an approval or a set-aside through recordVerdict (it names the
// result's current take). appendEvent refuses those types raw on a recipe run, and every event of a recipe run follows
// its type's rule, every step and result it names one of the pinned recipe's (run-events.mts). The values that drive
// a recipe run (its recipe's files, inputs and options) are kept exactly, and one that holds a secret is refused.
// readRun adds a recipe run's computed state (run-state.mts).
//
// A receipt behind a file in the game is committed with it as values only (committed.mts:
// `pixelriver/receipts/<run id>/`), when a committed provenance record that names it is written. A run
// is read from `.pixelriver/recipes/runs/` first and from its committed copy otherwise (`committed: true`); a committed
// copy takes no append (`receipt-committed`), and verifyRun checks its chain and digest and counts its takes as not on
// this machine.
//
// An output whose command still holds the bytes it wrote is passed with their hash and size: the kept copy must have
// that hash, or another command wrote the path meanwhile and the receipt is refused (`receipt-output-changed`), so a
// receipt never pairs one command's inputs and options with another command's output.
import { randomBytes } from 'node:crypto';
import { appendFileSync, closeSync, constants as fsConstants, copyFileSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, truncateSync, writeFileSync, writeSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { errorCode, isInt, isRecord } from '../guards.mts';
import { CliError } from '../output.mts';
import { generatedBy, isInsideRel, toPosix } from '../paths.mts';
import { PROJECT_FILE } from '../project-root.mts';
import { projectPaths } from '../services/home.mts';
import { cliErr, ensureScratch, redactDeep, writeJsonAtomic } from '../services/ledger.mts';
import { recordSummary, scrubUrl } from '../services/provenance.mts';
import type { ReceiptLink } from '../services/provenance.mts';
import { makeRedactor } from '../services/redact.mts';
import { chooseSource, factMeets, parseRef, promisedValue } from './check.mts';
import { cardOperations, isJobPort } from './contracts.mts';
import type { OperationLookup } from './contracts.mts';
import { factOf, measureFacts } from './facts.mts';
import type { Facts } from './facts.mts';
import type { Recipe } from './recipe-file.mts';
import { hashFile, lfHash, lineHash } from './hash.mts';
import { bodyOf, contractOf, dict, inputValueFits, LABEL_RE, SUBJECT_RE, own, pinnedCheck, pinnedName, pinnedRecipe, RECEIPT_SCHEMA, recipeHash, recipeHeaderOf, RUN_SCHEMA, typesUsed } from './run-header.mts';
import type { BroughtFile, KeptFile, ParentRef, PinnedSource, RecipeRunHeader, RunHeader, TakeOrigin } from './run-header.mts';
import { VARIANT_WHYS } from './run-header.mts';
import type { SkipBy, VariantWhy } from './run-header.mts';
import { COMMITTED_DIR, committedRunDir, listCommitted } from './committed.mts';
import { CAUSES, eventProblem, FREE_TEXT, HASH_RE, isProjectPath, isRefusalMeasure, outcomeFits, PLAIN_NAME_RE, RUN_ID_RE, SEAL_STATES, STEP_ID_RE, STORE_ONLY_TYPES, WHO } from './run-events.mts';
import type { AttemptKind, Cause, Outcome, RefusalMeasure, RunEvent, RunNames, TakeRef } from './run-events.mts';
export type { TakeRef };
import { runState } from './run-state.mts';
import { candidatesOf, runModel } from './takes.mts';
import type { RunView } from './run-state.mts';
import { STEP_TYPES, stepType } from './step-types.mts';
import type { StepInput, StepOutput, StepType } from './step-types.mts';

export { RECEIPT_SCHEMA, RUN_ID_RE, SEAL_STATES };
export type { RunEvent, RunHeader };

/** Where runs live, below the project root. */
export const RUNS_DIR = path.join('.pixelriver', 'recipes', 'runs');
/** The step id and attempt of a one-step receipt. */
export const ONE_STEP = 'step';
const TAKE_RE = /^steps\/[^/\\]+\/[1-9]\d*\/[^/\\]+$/;
/** A take keeps its output's extension only when it is this short and plain. */
const TAKE_EXT_RE = /^\.[A-Za-z0-9.]{1,15}$/;
/** The most characters of a caller's value echoed in a refusal. */
const MAX_ECHO = 80;

export type Who = 'cli' | 'agent' | 'person';
export type RunKind = 'step' | 'recipe';
/** An input as a receipt names it: a project path, or `outside` with the base name; its content hash and raw size. */
export type FileRef = { name: string; index?: number; path: string | null; outside?: true; file?: string; hash: string; bytes: number };
/** An output as a receipt names it: a FileRef with its kept take (run-relative) and its measured facts. */
export type OutputRef = FileRef & { take: string; facts: Facts };
/** The provider a step called; `license` (a recipe run's) the licence record a provenance record carries. */
export type ProviderRef = { id: string | null; capability: string | null; model: string | null; taskId: string | null; credential: string | null; plan: string | null; license?: unknown };
/** A step's cost as its command's spend line had it; `from: 'task'` when it is the cost of the call that created the job. */
export type CostRef = { usd?: number; credits?: number; estimated?: boolean; usage?: unknown; from?: 'task' };
export type ProblemCode = 'header-changed' | 'header-damaged' | 'newer-format' | 'chain-broken' | 'after-seal' | 'log-damaged' | 'log-unreadable' | 'cut-tail' | 'no-final-newline' | 'take-missing' | 'take-changed' | 'unsealed' | 'input-missing' | 'input-changed';
export type Problem = { code: ProblemCode; message: string; line?: number; take?: string };
/** A take a fork reused, as verifyRun finds it: the step, the run that keeps it and its kept copy there. */
export type ReusedTake = { step: string; run: string; take: string; at: 'sound' | 'not on this machine' };
export type StepAttempt = { attempt: number; started: RunEvent | null; finished: RunEvent | null };
export type StepState = { id: string; attempts: StepAttempt[] };
export type RunState = {
  /** `dir`: the folder it was read from, project-relative; `committed`: its committed copy (no takes, read-only). */
  id: string; dir: string; committed: boolean; header: RunHeader | null;
  /** The events up to and including the seal (lines after it are only problems). */
  events: RunEvent[];
  /** Null when the log could not be read: nothing is claimed. */
  sealed: boolean | null;
  /** The seal's state, `open` without one; null when the log could not be read or the seal names no valid state. */
  state: string | null;
  /** The hash of events.jsonl through its seal line (CRLF read as LF); null without a seal. */
  digest: string | null;
  steps: StepState[]; problems: Problem[];
  /** A recipe run's computed state (run-state.mts); null for a one-step receipt or a header that could not be read. */
  computed: RunView | null;
};
/** The run lock an appending caller holds: `assert` throws when the lock is no longer its own. */
export type RunLock = { assert(): void };
export type WriteOpts = { now?: Date | number | string; noLinks?: boolean };
/** `sync`: the appended line is on the disk before the append returns (a line written before an act that costs money). */
export type ReceiptOpts = WriteOpts & { redact?: (text: string) => string; lock?: RunLock; sync?: boolean };

const runDir = (root: string, id: string) => path.join(root, RUNS_DIR, id);
/** The time part (ms) of the last run id this process issued (createRun). */
let lastIssuedMs = 0;
const runRel = (id: string) => `${toPosix(RUNS_DIR)}/${id}`;
const field = (v: unknown, k: string): unknown => (isRecord(v) ? v[k] : undefined);
const codeText = (err: unknown) => String(errorCode(err) ?? 'error');
/** A caller's value as a refusal may echo it: one line, at most MAX_ECHO characters. */
const echo = (v: unknown) => {
  const s = String(v).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ');
  return s.length > MAX_ECHO ? `${s.slice(0, MAX_ECHO)}…` : s;
};

/** A time as a Date, refused (`receipt-time`) when it is none. */
function timeOf(v: Date | number | string | undefined, what: string): Date {
  const d = v === undefined ? new Date() : v instanceof Date ? new Date(v.getTime()) : new Date(v);
  if (!Number.isFinite(d.getTime())) throw cliErr(`the ${what} given for a receipt is not a time`, 'receipt-time', 'report this as a PixelRiver bug, quoting this line: a command passed its receipt a time that is not one');
  return d;
}

// ---------------------------------------------------------------------------------------------------- links

/**
 * The first link or junction among `.pixelriver/<segments>` (`.pixelriver` itself counted only with `noLinks`), as a
 * forward-slash path from the project root, or null. A part that does not exist ends the walk.
 */
function storeLink(root: string, segments: string[], noLinks: boolean): string | null {
  const walked = ['.pixelriver'];
  const check = (rel: string[]) => {
    try {
      return lstatSync(path.join(root, ...rel)).isSymbolicLink() ? 'link' : 'ok';
    } catch (err) {
      if (errorCode(err) === 'ENOENT' || errorCode(err) === 'ENOTDIR') return 'gone';
      throw cliErr(`${rel.join('/')} could not be inspected (${codeText(err)}), so no receipt is written`, 'scratch-link', 'check the permissions of the .pixelriver folder');
    }
  };
  if (noLinks) {
    const top = check(walked);
    if (top === 'link') return '.pixelriver';
    if (top === 'gone') return null;
  }
  for (const seg of segments) {
    walked.push(seg);
    const at = check(walked);
    if (at === 'link') return walked.join('/');
    if (at === 'gone') return null;
  }
  return null;
}

/** Refuse (`scratch-link`) a write through a link on the way to `.pixelriver/<segments>`. */
function refuseLinks(root: string, segments: string[], noLinks: boolean) {
  const link = storeLink(root, segments, noLinks);
  if (link === null) return;
  throw cliErr(`${link} is a symbolic link or junction, so no receipt is written through it`, 'scratch-link', `make ${link} an ordinary ${/\.jsonl?$/.test(link) ? 'file' : 'folder'} inside the project`);
}

/** What to do when the store cannot be written: the asset was made, so the command is not run again for its receipt. */
const WRITE_FIX = 'check that .pixelriver is writable and that no other program holds its files. The asset itself was made and is untouched, and pixelriver library lists it as recorded without a receipt: do not run the command again only for a receipt (a paid call would be paid again)';

/** Run `fn`, turning a file system error into `file-unwritable` naming `what` (a CliError passes as it is). */
function writing<T>(what: string, fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof CliError) throw err;
    throw cliErr(`${what} could not be written (${codeText(err)})`, 'file-unwritable', WRITE_FIX);
  }
}

/** Whether `id` names a run folder on this machine. */
function isLocalRun(root: string, id: string): boolean {
  try {
    return lstatSync(runDir(root, id)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The run's folder on this machine when `id` names one, else a refusal: `receipt-committed` when only its committed copy
 * is there (it takes no append), `receipt-not-found` otherwise.
 */
function existingRun(root: string, id: unknown): string {
  const fix = 'pixelriver library lists the runs of each asset (a run id looks like 20261204t101502123z-a1b2c3)';
  if (typeof id !== 'string' || !RUN_ID_RE.test(id)) throw cliErr(`"${echo(id)}" is not a run id`, 'receipt-not-found', fix);
  if (isLocalRun(root, id)) return runDir(root, id);
  if (committedRunDir(root, id)) throw cliErr(`run ${id} is here only as its committed copy (${toPosix(COMMITTED_DIR)}/${id}), which is read-only, so nothing is added to it`, 'receipt-committed', 'a committed receipt never changes: start a new run (pixelriver recipe run) on this machine');
  throw cliErr(`there is no run ${id} in ${toPosix(RUNS_DIR)}`, 'receipt-not-found', fix);
}

/**
 * Where a run is read from: this machine's run folder first, else its committed copy in `pixelriver/receipts/` (never
 * through a link); null when it is neither.
 */
function runPlace(root: string, id: string, committedOnly = false): { dir: string; committed: boolean } | null {
  if (!RUN_ID_RE.test(id)) return null;
  if (!committedOnly && isLocalRun(root, id)) return { dir: runDir(root, id), committed: false };
  const dir = committedRunDir(root, id);
  return dir ? { dir, committed: true } : null;
}

/** Every run id this project has a committed copy of and no run folder for, oldest first. */
export function listCommittedOnly(projectRoot: string): string[] {
  const root = path.resolve(projectRoot);
  return listCommitted(root).filter((id) => !isLocalRun(root, id));
}

// ---------------------------------------------------------------------------------------------------- reading

type Read = { bytes: Buffer } | { missing: true } | { error: string };
/** A file's bytes; `missing` only when it is not there, else the read error's code. */
function readFile(file: string): Read {
  try {
    return { bytes: readFileSync(file) };
  } catch (err) {
    return errorCode(err) === 'ENOENT' ? { missing: true } : { error: codeText(err) };
  }
}

/** A log line as an event, or null when it is not one (`{ n, at, type, prev }` at least). */
function eventOf(line: Buffer): RunEvent | null {
  let v: unknown;
  try {
    v = JSON.parse(line.toString('utf8'));
  } catch {
    return null;
  }
  if (!isRecord(v) || !isInt(v.n) || typeof v.at !== 'string' || typeof v.type !== 'string' || typeof v.prev !== 'string') return null;
  return { ...v, n: v.n, at: v.at, type: v.type, prev: v.prev };
}

const str = (v: unknown) => (typeof v === 'string' ? v : null);

type ParsedLog = {
  events: RunEvent[]; seal: RunEvent | null;
  /** The offset just past the seal line (its line feed, or the end of the log when it has none). */
  sealEnd: number | null;
  /** The last line read (without its line feed) and the offset just past it. */
  last: Buffer | null; wholeEnd: number;
  /** `torn`: the log ends in a cut write; `unended`: its last line is a whole event with no line feed. */
  tail: 'torn' | 'unended' | null;
  damaged: boolean; problems: Problem[];
};

/**
 * The log's lines checked against the chain: the events up to the seal, the problems, and whether it is damaged. A last
 * line with no line feed is an event when it is a whole one that continues the chain (`no-final-newline`, not damage),
 * else a cut write (`cut-tail`, not damage either).
 */
function parseLog(headerRaw: Buffer | null, log: Buffer, kind: RunKind | null, names: RunNames | null = null): ParsedLog {
  const out: ParsedLog = { events: [], seal: null, sealEnd: null, last: null, wholeEnd: 0, tail: null, damaged: false, problems: [] };
  const damage = (p: Problem) => {
    out.problems.push(p);
    out.damaged = true;
  };
  /** The checks of one line; false when it is no event (a tail that is no event is a cut write instead). */
  const take = (raw: Buffer, line: number, end: number, tail: boolean): boolean => {
    const prev = out.last;
    const ev = eventOf(raw);
    const expected = prev === null ? (headerRaw ? lfHash(headerRaw) : null) : lineHash(prev);
    if (tail && (!ev || ev.prev !== expected || ev.n !== line || out.seal || eventProblem(ev, kind, names))) return false;
    out.last = raw;
    out.wholeEnd = end;
    if (out.seal) {
      damage({ code: 'after-seal', line, message: `line ${line} comes after the seal` });
      return true;
    }
    if (!ev) {
      damage({ code: 'log-damaged', line, message: `line ${line} is not an event` });
      return true;
    }
    if (ev.prev !== expected) damage(line === 1 ? { code: 'header-changed', line, message: 'header.json is not the one line 1 follows' } : { code: 'chain-broken', line, message: `line ${line} does not follow line ${line - 1}` });
    else if (ev.n !== line) damage({ code: 'chain-broken', line, message: `line ${line} is numbered ${ev.n}` });
    const wrong = eventProblem(ev, kind, names);
    if (wrong) {
      damage({ code: 'log-damaged', line, message: `line ${line}: ${wrong}` });
      return true;
    }
    out.events.push(ev);
    if (ev.type === 'sealed') {
      out.seal = ev;
      out.sealEnd = end;
    }
    return true;
  };
  let start = 0;
  let line = 1;
  for (let i = log.indexOf(0x0a); i !== -1; i = log.indexOf(0x0a, start), line++) {
    take(log.subarray(start, i), line, i + 1, false);
    start = i + 1;
  }
  if (start < log.length) {
    if (take(log.subarray(start), line, log.length, true)) {
      out.tail = 'unended';
      out.problems.push({ code: 'no-final-newline', line, message: `line ${line} has no line feed; the next append writes it` });
    } else {
      out.tail = 'torn';
      out.problems.push({ code: 'cut-tail', message: 'the log ends in a line whose write was cut; the next append removes it' });
    }
  }
  return out;
}

/** The digest of a log with a seal: its bytes through the seal line and the seal line's line feed, CRLF read as LF. */
function digestOf(log: Buffer, sealEnd: number): string {
  const through = log.subarray(0, sealEnd);
  return lfHash(through[through.length - 1] === 0x0a ? through : Buffer.concat([through, Buffer.from('\n')]));
}

/**
 * The header as written, or why it is not a header of this run (each field missing or of the wrong type named), with
 * the run's kind when that much reads. A recipe run's fields are read by run-header.mts (recipeHeaderOf).
 */
function headerOf(raw: Buffer, id: string): { header: RunHeader } | { problem: string; kind: RunKind | null; newer?: true } {
  let v: unknown;
  try {
    v = JSON.parse(raw.toString('utf8'));
  } catch {
    return { problem: 'header.json is not JSON', kind: null };
  }
  if (!isRecord(v)) return { problem: 'header.json is not an object', kind: null };
  const wrong: string[] = [];
  const kind = v.kind === 'step' || v.kind === 'recipe' ? v.kind : null;
  // a format above the newest this version writes for its kind: made by a newer PixelRiver, not damaged
  const newest = kind === 'recipe' ? RUN_SCHEMA : RECEIPT_SCHEMA;
  if (kind !== null && isInt(v.schema) && v.schema > newest) return { problem: `the run is of format ${v.schema}, made by a newer version of PixelRiver than this one (it reads format ${newest} at most): update PixelRiver to read it`, kind, newer: true };
  if (!(v.schema === RECEIPT_SCHEMA || (kind === 'recipe' && v.schema === RUN_SCHEMA))) wrong.push('schema');
  if (v.id !== id) wrong.push('id');
  if (kind === null) wrong.push('kind');
  const createdAt = typeof v.createdAt === 'string' && Number.isFinite(Date.parse(v.createdAt)) ? v.createdAt : null;
  if (createdAt === null) wrong.push('createdAt');
  const by = typeof v.by === 'string' && v.by ? v.by : null;
  if (by === null) wrong.push('by');
  if (kind === 'recipe' && createdAt !== null && by !== null) {
    const read = recipeHeaderOf(v, { id, createdAt, by });
    if ('wrong' in read) wrong.push(...read.wrong);
    if (wrong.length || !('header' in read)) return { problem: `header.json has no valid ${wrong.join(', ')}`, kind };
    return { header: read.header };
  }
  const contract = isRecord(v.step) ? contractOf(v.step.contract) : null;
  const step = contract && isRecord(v.step) && v.step.type === contract.id ? { type: contract.id, contract } : null;
  if (kind === 'step' && step === null) wrong.push('step');
  for (const key of ['recipe', 'inputs', 'parent']) if (!(key in v)) wrong.push(key);
  if (wrong.length || kind !== 'step' || step === null || createdAt === null || by === null) return { problem: `header.json has no valid ${wrong.join(', ')}`, kind };
  return { header: { schema: RECEIPT_SCHEMA, id, kind, createdAt, by, step, recipe: v.recipe, inputs: v.inputs, parent: v.parent } };
}

/** The kind of run a header read names, when that much reads. */
const kindOf = (head: ReturnType<typeof headerOf>): RunKind | null => ('header' in head ? head.header.kind : head.kind);

/**
 * A run as its files say: the header, the events up to the seal, whether it is sealed, its state (the seal's, else
 * `open`), its digest, its steps with their attempts, and the problems its files show (`header-damaged`,
 * `header-changed`, `log-damaged`, `chain-broken`, `after-seal`, `cut-tail`, `log-unreadable`). When the log or the
 * header cannot be read, `sealed` and `state` are null: nothing is claimed. Null when `id` names no run. A run this
 * machine has no folder for is read from its committed copy (`committed: true`), when that is there; with `committed`
 * the committed copy is read even where this machine has the run.
 *
 * What it read is kept for this process (readMemo) while the stats of header.json and events.jsonl are as they were, and
 * each caller is handed its own copy (as a read makes it), so no caller can change what another holds. `fresh` reads past
 * it: every reader whose job is to verify a run (receipt verify and show, library, capture, the records a ship writes) or
 * to decide what a new run reuses (a fork's parent, a take brought by its word, where a reused take's file is) asks for it.
 */
export function readRun(projectRoot: string, id: string, { committed: copy = false, fresh = false }: { committed?: boolean; fresh?: boolean } = {}): RunState | null {
  const root = path.resolve(projectRoot);
  const place = typeof id === 'string' ? runPlace(root, id, copy) : null;
  if (!place) return null;
  if (fresh) return readRunNow(id, place);
  const stamp = runFilesStamp(place.dir);
  const had = stamp === null ? undefined : readMemo.get(place.dir);
  if (had && had.stamp === stamp) {
    // the newest used stays longest
    readMemo.delete(place.dir);
    readMemo.set(place.dir, had);
    return copyRead(had.run);
  }
  const run = readRunNow(id, place);
  // kept only when nothing changed while it was read
  if (stamp !== null && runFilesStamp(place.dir) === stamp) {
    readMemo.delete(place.dir);
    readMemo.set(place.dir, { stamp, run: copyRead(run) });
    while (readMemo.size > READ_MEMO_MAX) {
      const oldest = readMemo.keys().next();
      if (oldest.done) break;
      readMemo.delete(oldest.value);
    }
  }
  return run;
}

/** The most runs readRun keeps (a long-lived process, Home's server, drops the least recently read first). */
const READ_MEMO_MAX = 300;
/** Each run readRun read in this process, by its folder: the stats of its header and log then, and what it read. */
const readMemo = new Map<string, { stamp: string; run: RunState }>();

/**
 * A copy of what a read returned that is exactly what a read makes: structuredClone, with every dictionary a read makes
 * without a prototype (run-header.mts dict: a key read from disk names only itself) kept without one.
 */
function copyRead<T>(value: T): T {
  const copy = structuredClone(value);
  const seen = new Set<object>();
  const walk = (a: unknown, b: unknown) => {
    if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null || seen.has(a)) return;
    seen.add(a);
    if (Object.getPrototypeOf(a) === null) Object.setPrototypeOf(b, null);
    for (const k of Object.keys(a)) walk(Reflect.get(a, k), Reflect.get(b, k));
  };
  walk(value, copy);
  return copy;
}

/**
 * The stats of a run's header.json and events.jsonl (size, times in nanoseconds, the whole file id), or null when one
 * cannot be told (read it fresh). A guard against reading a run this process already read, not against an edit: a
 * file's times can be put back after one. Whatever verifies a run, or decides what a new call reuses, reads fresh.
 */
function runFilesStamp(dir: string): string | null {
  const one = (file: string): string | null => {
    try {
      const st = statSync(file, { bigint: true });
      return `${st.size}:${st.mtimeNs}:${st.ctimeNs}:${st.ino}`;
    } catch (err) {
      return errorCode(err) === 'ENOENT' ? '-' : null;
    }
  };
  const h = one(path.join(dir, 'header.json'));
  const l = one(path.join(dir, 'events.jsonl'));
  return h === null || l === null ? null : `${h}|${l}`;
}

/** Forget what readRun kept of a run: this process wrote to it (or removed it), so a stat it just changed is never trusted. */
function forgetRun(root: string, id: string) {
  readMemo.delete(runDir(root, id));
}

/** readRun, read now from the run's files. */
function readRunNow(id: string, { dir, committed }: { dir: string; committed: boolean }): RunState {
  const rel = committed ? `${toPosix(COMMITTED_DIR)}/${id}` : runRel(id);
  const blank = { id, dir: rel, committed, header: null, events: [], sealed: null, state: null, digest: null, steps: [], computed: null };
  const headerRead = readFile(path.join(dir, 'header.json'));
  if ('error' in headerRead) return { ...blank, problems: [{ code: 'log-unreadable', message: `header.json could not be read (${headerRead.error})` }] };
  const logRead = readFile(path.join(dir, 'events.jsonl'));
  if ('error' in logRead) return { ...blank, problems: [{ code: 'log-unreadable', message: `events.jsonl could not be read (${logRead.error})` }] };
  const problems: Problem[] = [];
  const headerRaw = 'bytes' in headerRead ? headerRead.bytes : null;
  const head = headerRaw ? headerOf(headerRaw, id) : { problem: 'header.json is missing', kind: null };
  // a run of a newer format is said so, and its lines are not held to this version's rules (they may be newer too)
  const newer = 'problem' in head && head.newer === true;
  if ('problem' in head) problems.push({ code: newer ? 'newer-format' : 'header-damaged', message: head.problem });
  const log = 'bytes' in logRead ? logRead.bytes : Buffer.alloc(0);
  const parsed = parseLog(headerRaw, log, newer ? null : kindOf(head), namesOf('header' in head ? head.header : null));
  problems.push(...parsed.problems);
  const sealState = parsed.seal ? str(parsed.seal.state) : null;
  const header = 'header' in head ? head.header : null;
  return {
    id,
    dir: rel,
    committed,
    header,
    computed: header?.kind === 'recipe' ? runState(header, parsed.events) : null,
    events: parsed.events,
    sealed: parsed.seal !== null,
    state: parsed.seal === null ? 'open' : sealState !== null && SEAL_STATES.includes(sealState) ? sealState : null,
    digest: parsed.sealEnd === null ? null : digestOf(log, parsed.sealEnd),
    steps: stepsOf(parsed.events),
    problems,
  };
}

/** The steps a log names, in order, each with its attempts (started and finished events). */
function stepsOf(events: RunEvent[]): StepState[] {
  const steps: StepState[] = [];
  for (const ev of events) {
    if (ev.type !== 'step-started' && ev.type !== 'step-finished') continue;
    const id = field(ev, 'step');
    const attempt = field(ev, 'attempt');
    if (typeof id !== 'string' || !isInt(attempt)) continue;
    let step = steps.find((s) => s.id === id);
    if (!step) steps.push((step = { id, attempts: [] }));
    let at = step.attempts.find((a) => a.attempt === attempt);
    if (!at) step.attempts.push((at = { attempt, started: null, finished: null }));
    if (ev.type === 'step-started') at.started = ev;
    else at.finished = ev;
  }
  return steps;
}

/**
 * The first of `.pixelriver`, `.pixelriver/recipes` and the runs folder that is there and is not a folder (a file in
 * its place), as a project path, or null.
 */
function notAFolder(root: string): string | null {
  const parts = toPosix(RUNS_DIR).split('/');
  for (let i = 1; i <= parts.length; i++) {
    try {
      if (!statSync(path.join(root, ...parts.slice(0, i))).isDirectory()) return parts.slice(0, i).join('/');
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Every run's id in the project, oldest first; none when the runs folder is not there. A runs folder that is there and
 * cannot be read (no permission), or a file where it or a folder above it should be, is refused (`runs-unreadable`),
 * never read as no runs.
 */
export function listRuns(projectRoot: string): string[] {
  const root = path.resolve(projectRoot);
  let entries;
  try {
    entries = readdirSync(path.join(root, RUNS_DIR), { withFileTypes: true });
  } catch (err) {
    // Windows answers ENOENT, not ENOTDIR, for a folder below a file
    const blocked = errorCode(err) === 'ENOENT' || errorCode(err) === 'ENOTDIR' ? notAFolder(root) : null;
    if (errorCode(err) === 'ENOENT' && blocked === null) return [];
    const why = blocked ? `${blocked} is a file, not a folder` : codeText(err);
    throw cliErr(`${toPosix(RUNS_DIR)} could not be read (${why}), so no receipt can be listed`, 'runs-unreadable', `make ${blocked ?? toPosix(RUNS_DIR)} an ordinary folder (move away whatever is in its place), then run the command again`);
  }
  return entries.filter((e) => e.isDirectory() && RUN_ID_RE.test(e.name)).map((e) => e.name).sort();
}

/** Whether a run's log ends with its seal, read from its last line alone (a damaged tail reads as open). */
export function tailSealed(file: string): boolean {
  let fd: number | null = null;
  try {
    fd = openSync(file, 'r');
    const size = statSync(file).size;
    const n = Math.min(size, 4096);
    const buf = Buffer.alloc(n);
    readSync(fd, buf, 0, n, size - n);
    const last = buf.toString('utf8').split('\n').map((l) => l.trim()).filter(Boolean).at(-1);
    const ev: unknown = last ? JSON.parse(last) : null;
    return isRecord(ev) && ev.type === 'sealed';
  } catch {
    return false;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/**
 * Check a run: its header and the chain of its log (readRun's problems), every kept take against the hash its output
 * recorded (`take-missing`, `take-changed`) and, for a one-step run, that it was sealed (`unsealed`). `ok` is true when
 * the only problem is a cut tail (a cut write, not damage). Returns the digest, so a record that pinned it can be
 * compared. A committed copy (values only) is checked for its chain and digest; its takes and kept inputs are not on
 * this machine and are counted in `notHere`, never reported missing (`committed`: check the committed copy even where
 * this machine has the run). A fork's reused takes are kept in the run that made them: each is listed in `reused`,
 * sound when that run's copy is here with its hash, not on this machine (and counted in `notHere`) when it is not, and
 * `take-changed` when it is there with another hash. Null when `id` names no run.
 */
export function verifyRun(projectRoot: string, id: string, { committed: copy = false }: { committed?: boolean } = {}): { id: string; ok: boolean; committed: boolean; notHere: number; reused: ReusedTake[]; sealed: boolean | null; state: string | null; digest: string | null; problems: Problem[] } | null {
  const run = readRun(projectRoot, id, { committed: copy, fresh: true });
  if (!run) return null;
  const dir = path.join(path.resolve(projectRoot), ...run.dir.split('/'));
  const problems = [...run.problems];
  let notHere = 0;
  const reused: ReusedTake[] = [];
  if (run.header?.kind === 'step' && run.sealed === false) problems.push({ code: 'unsealed', message: 'the step\'s command stopped while writing its receipt: it was never sealed' });
  if (run.committed && run.sealed === false) problems.push({ code: 'unsealed', message: 'a committed copy of a run that was never sealed' });
  for (const ev of run.events) {
    if (ev.type !== 'step-finished') continue;
    const outputs = field(ev, 'outputs');
    for (const out of Array.isArray(outputs) ? outputs : []) {
      const take = field(out, 'take');
      if (typeof take !== 'string' || !TAKE_RE.test(take) || take.split('/').some((s) => s === '..' || s === '.')) {
        problems.push({ code: 'log-damaged', line: ev.n, message: `line ${ev.n} names a take that is not in the run's steps folder` });
        continue;
      }
      if (run.committed) {
        notHere++;
        continue;
      }
      const file = path.join(dir, ...take.split('/'));
      let st;
      try {
        st = lstatSync(file);
      } catch {
        problems.push({ code: 'take-missing', take, message: `${take} is missing` });
        continue;
      }
      if (!st.isFile()) {
        problems.push({ code: 'take-changed', take, message: `${take} is no longer an ordinary file` });
        continue;
      }
      // the take is hashed as its output was: by the output's name (a take may have lost a long extension)
      const name = str(field(out, 'path')) ?? str(field(out, 'file')) ?? take;
      let now;
      try {
        now = hashFile(file, name).hash;
      } catch (err) {
        problems.push({ code: 'take-missing', take, message: `${take} could not be read (${codeText(err)})` });
        continue;
      }
      if (now !== field(out, 'hash')) problems.push({ code: 'take-changed', take, message: `${take} no longer has the hash its output recorded` });
    }
  }
  // a fork's reused takes are kept in the run that made them: sound when that run's copy has the hash recorded, not on
  // this machine when it is not there (never missing: this run never held them)
  for (const ev of run.events) {
    if (ev.type !== 'step-reused') continue;
    const outputs = field(ev, 'outputs');
    for (const out of Array.isArray(outputs) ? outputs : []) {
      const take = field(out, 'take');
      const holder = field(out, 'run');
      if (typeof take !== 'string' || !TAKE_RE.test(take) || take.split('/').some((s) => s === '..' || s === '.') || typeof holder !== 'string' || !RUN_ID_RE.test(holder)) {
        problems.push({ code: 'log-damaged', line: ev.n, message: `line ${ev.n} names a reused take that is not in a run's steps folder` });
        continue;
      }
      const step = String(field(ev, 'step'));
      const file = path.join(path.resolve(projectRoot), RUNS_DIR, holder, ...take.split('/'));
      let now: string | null = null;
      try {
        now = run.committed || !lstatSync(file).isFile() ? null : hashFile(file, str(field(out, 'path')) ?? str(field(out, 'file')) ?? take).hash;
      } catch {
        now = null;
      }
      if (now === null) {
        notHere++;
        reused.push({ step, run: holder, take, at: 'not on this machine' });
      } else if (now !== field(out, 'hash')) problems.push({ code: 'take-changed', take: `${holder}/${take}`, message: `${take}, kept in run ${holder} and reused here at step ${step}, no longer has the hash its output recorded` });
      else reused.push({ step, run: holder, take, at: 'sound' });
    }
  }
  // a recipe run's kept inputs and brought files, against the hashes its header pins
  if (run.header?.kind === 'recipe') {
    const kept: KeptFile[] = [...Object.values(run.header.inputs).filter((v): v is KeptFile => isRecord(v) && typeof v.kept === 'string'), ...Object.values(run.header.brought)];
    for (const k of kept) {
      if (run.committed) {
        notHere++;
        continue;
      }
      const file = path.join(dir, ...k.kept.split('/'));
      let now: string | null = null;
      try {
        now = lstatSync(file).isFile() ? hashFile(file, k.path ?? k.file ?? k.kept).hash : null;
      } catch {
        problems.push({ code: 'input-missing', take: k.kept, message: `${k.kept} is missing` });
        continue;
      }
      if (now !== k.hash) problems.push({ code: 'input-changed', take: k.kept, message: `${k.kept} no longer has the hash the run's header pins` });
    }
  }
  return { id, ok: problems.every((p) => p.code === 'cut-tail' || p.code === 'no-final-newline'), committed: run.committed, notHere, reused, sealed: run.sealed, state: run.state, digest: run.digest, problems };
}

// ---------------------------------------------------------------------------------------------------- the guard

/** The `sk-` backstop of provenance's redactor: it runs over every string of every event, with or without a redactor. */
const BACKSTOP = makeRedactor([]).redact;
/** The caller's redactor, then the backstop. */
const redactorOf = (redact: ReceiptOpts['redact']) => (t: string) => BACKSTOP(redact ? String(redact(t)) : t);

/** A value through provenance's guards: recordSummary with the redactor, then redactDeep (the backstop included). */
function guarded(v: unknown, redact: ReceiptOpts['redact']): unknown {
  const summary: unknown = recordSummary(v, { redact });
  return redactDeep(summary, redactorOf(redact));
}

/** A guarded text as text: one recordSummary cut to its size cap (`{ truncated, bytes, text }`) keeps its text, with a visible mark. */
function textOut(v: unknown): string {
  if (typeof v === 'string') return v;
  const text = str(field(v, 'text')) ?? '';
  return `${text}… [cut: ${String(field(v, 'bytes') ?? '?')} bytes in all]`;
}

/** A short text through the same guards, as text. */
function guardedText(s: string, redact: ReceiptOpts['redact']): string {
  return textOut(guarded(s, redact));
}

/** Text with each `http(s)://…` run in it through scrubUrl, in place (no credentials, query or fragment). */
const urlsInText = (s: string) => s.replace(/https?:\/\/[^\s"'<>()[\]{},;]+/gi, (u) => scrubUrl(u) ?? u);

/** A path option's value: project-relative with forward slashes inside the project, its base name outside. */
function pathValue(root: string, v: unknown): unknown {
  if (Array.isArray(v)) return v.map((x) => pathValue(root, x));
  if (typeof v !== 'string' || !v) return v;
  const abs = path.resolve(root, v);
  const rel = path.relative(root, abs);
  return isInsideRel(rel) ? toPosix(rel) : path.basename(abs);
}

/**
 * Option values as a receipt keeps them: each through the guards; first, an option the contract types `url` through
 * scrubUrl and one it types `path` made project-relative (or its base name outside the project). Every other value is
 * kept as given: a prompt, a body or a URL is never rewritten by a path scrub. Without a contract (an event whose step
 * type the header does not pin) every value is only guarded.
 */
export function receiptOptions(projectRoot: string, contract: StepType | null, options: unknown, redact?: ReceiptOpts['redact']): unknown {
  if (!isRecord(options)) return guarded(options, redact);
  const root = path.resolve(projectRoot);
  return Object.fromEntries(Object.entries(options).map(([name, v]) => {
    const type = contract?.options.find((o) => o.name === name)?.type;
    const typed = v === null || v === undefined ? v : type === 'url' ? scrubUrl(v) : type === 'path' ? pathValue(root, v) : v;
    return [name, guarded(typed, redact)];
  }));
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A function that takes the machine's part out of text a command wrote (details, notes): the project root's absolute
 * path becomes project-relative with forward slashes (`.` alone), the home folder `~`. A match starts at the start of
 * the text or after a character that cannot be part of a path or URL (not a letter, digit, `.`, `_`, `-`, `~`, `%`, `/`,
 * `\` or `:`), and ends at the end of the text, a slash, whitespace, a quote, `)`, `,`, `;`, `:`, or a `.` that ends a
 * sentence (followed by whitespace or the end of the text); the rest of a path after
 * the root runs to the next whitespace, quote, `)`, `,` or `;`. Either slash matches either slash; case is ignored on
 * Windows.
 */
export function machinePathScrubber(root: string, home: string = os.homedir(), platform: string = process.platform): (text: string) => string {
  const flags = platform === 'win32' ? 'gi' : 'g';
  const api = platform === 'win32' ? path.win32 : path.posix;
  const body = (p: string) => {
    const parts = p.split(/[\\/]+/);
    return parts.some((s) => s && !/^[A-Za-z]:$/.test(s)) ? parts.map(escapeRe).join('[\\\\/]+') : null;
  };
  const places = [{ p: api.resolve(root), to: '' }, { p: home ? api.resolve(home) : '', to: '~' }]
    .filter((x) => x.p)
    .sort((a, b) => b.p.length - a.p.length)
    .flatMap(({ p, to }) => {
      const b = body(p);
      if (!b) return [];
      const re = new RegExp(`(?<![A-Za-z0-9._~%/\\\\:-])${b}(?:[\\\\/]+([^\\s"'),;]*))?(?=$|[\\\\/\\s"'),;:]|\\.(?:\\s|$))`, flags);
      return [{ re, to }];
    });
  return (text: string) => places.reduce((t, { re, to }) => t.replace(re, (_m: string, rest: string | undefined) => {
    const tail = rest ? rest.replace(/\\/g, '/') : '';
    if (to) return tail ? `${to}/${tail}` : to;
    return tail || '.';
  }), text);
}

/** Every string of a value (keys too) through `fn`. */
function mapStrings(v: unknown, fn: (s: string) => string): unknown {
  if (typeof v === 'string') return fn(v);
  if (Array.isArray(v)) return v.map((x) => mapStrings(x, fn));
  if (isRecord(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [fn(k), mapStrings(x, fn)]));
  return v;
}

/**
 * The provider fields a receipt keeps, exact: a field that is a URL (`http://` or `https://`) loses its credentials,
 * query and fragment; every field passes the redactor; nothing else rewrites them (a model `x#y` or a task id `t?1`
 * stays as it is).
 */
function providerOf(p: unknown, redact: ReceiptOpts['redact']): ProviderRef | null {
  if (!isRecord(p)) return null;
  const red = redactorOf(redact);
  const text = (v: unknown) => {
    const t = str(v);
    if (!t) return null;
    return red(/^https?:\/\//i.test(t) ? (scrubUrl(t) ?? t) : t);
  };
  const license = p.license === undefined ? {} : { license: isRecord(p.license) ? guarded(p.license, redact) : null };
  return { id: text(p.id), capability: text(p.capability), model: text(p.model), taskId: text(p.taskId), credential: text(p.credential), plan: text(p.plan), ...license };
}

/** The cost fields a receipt keeps, or null when none is there. */
function costOf(c: unknown, redact: ReceiptOpts['redact']): CostRef | null {
  if (!isRecord(c)) return null;
  const cost: CostRef = {
    ...(typeof c.usd === 'number' && Number.isFinite(c.usd) ? { usd: c.usd } : {}),
    ...(typeof c.credits === 'number' && Number.isFinite(c.credits) ? { credits: c.credits } : {}),
    ...(c.estimated === true ? { estimated: true } : {}),
    ...(c.usage !== undefined && c.usage !== null ? { usage: guarded(c.usage, redact) } : {}),
    ...(c.from === 'task' ? { from: 'task' as const } : {}),
  };
  return Object.keys(cost).length ? cost : null;
}

/** An output's facts through the guards (read from a file a provider returned): the same shape, its text guarded. */
export function guardFacts(facts: Facts, redact?: ReceiptOpts['redact']): Facts {
  const out: Facts = { ...facts };
  if (out.unmeasured !== undefined) out.unmeasured = guardedText(out.unmeasured, redact);
  if (out.kind === 'mesh' && out.clips) out.clips = out.clips.map((c) => guardedText(c, redact));
  return out;
}

/**
 * An event's structural fields, and those of its inputs and outputs: no guard or redactor rewrites them. A recipe run's
 * events have more, each held to its shape by run-events.mts (a step or result of the recipe, a take, a choice file's
 * name, a project path, a hash) before it is written; a one-step receipt keeps the set it always had.
 */
const STEP_STRUCTURAL: ReadonlySet<string> = new Set(['n', 'at', 'type', 'prev', 'step', 'attempt', 'stepType', 'who', 'outcome', 'state']);
const RECIPE_STRUCTURAL: ReadonlySet<string> = new Set([...STEP_STRUCTURAL, 'cause', 'kind', 'variant', 'by', 'via', 'to', 'result', 'choice', 'take', 'from', 'hash', 'path', 'out', 'replace', 'token', 'stage', 'job', 'operation', 'keptUntil', 'attached']);
const FILE_STRUCTURAL: ReadonlySet<string> = new Set(['name', 'index', 'path', 'file', 'outside', 'take', 'hash', 'bytes']);

/** The redactor over every string of an event but its structural fields. */
function redactEvent(ev: Record<string, unknown>, red: (t: string) => string, structural: ReadonlySet<string>): Record<string, unknown> {
  const file = (e: unknown) => (isRecord(e) ? Object.fromEntries(Object.entries(e).map(([k, v]) => [k, FILE_STRUCTURAL.has(k) ? v : mapStrings(v, red)])) : mapStrings(e, red));
  return Object.fromEntries(Object.entries(ev).map(([k, v]) => {
    if (structural.has(k)) return [k, v];
    if ((k === 'inputs' || k === 'outputs' || k === 'files') && Array.isArray(v)) return [k, v.map(file)];
    return [k, mapStrings(v, red)];
  }));
}

/** The contract that types an event's options: a one-step receipt's own, or a recipe run's pinned one for the step type it names. */
function contractFor(header: RunHeader, stepTypeId: unknown): StepType | null {
  if (typeof stepTypeId !== 'string') return null;
  if (header.kind === 'step') return header.step.type === stepTypeId ? header.step.contract : null;
  return own(header.contracts, stepTypeId) ?? null;
}

/**
 * An event's fields as a receipt keeps them (wherever an event carries them): `options` and `resolved` (receiptOptions,
 * typed by the contract of the step type the attempt names: `stepTypeOf` gives it for a finish); `details`, `call`
 * and `notes` (guarded, each URL in their text through scrubUrl, then without machine paths; a note stays text); the
 * free text `why`, `what`, `rule`, `message` and `error.message` as a note (`error.measured` kept when it is a refusal's measure, numbers only); `provider` (exact, providerOf, its licence guarded);
 * `cost`, `measured` and each output's `facts` (guarded); then the redactor and the `sk-` backstop over every string but
 * the structural fields (each of which the event's rule holds to its shape).
 */
function cleanEvent(root: string, header: RunHeader, event: Record<string, unknown>, redact: ReceiptOpts['redact'], stepTypeOf: unknown = event.stepType): Record<string, unknown> {
  const scrub = machinePathScrubber(root);
  const text = (s: string) => scrub(urlsInText(s));
  const note = (v: unknown) => text(textOut(guarded(String(v), redact)));
  const out: Record<string, unknown> = { ...event };
  const contract = contractFor(header, stepTypeOf);
  if ('options' in out) out.options = receiptOptions(root, contract, out.options, redact);
  if ('resolved' in out && out.resolved !== undefined) out.resolved = receiptOptions(root, contract, out.resolved, redact);
  if ('details' in out) out.details = out.details === null || out.details === undefined ? null : mapStrings(guarded(out.details, redact), text);
  if ('call' in out) out.call = typeof out.call === 'string' ? note(out.call) : mapStrings(guarded(out.call, redact), text);
  if ('notes' in out) out.notes = (Array.isArray(out.notes) ? out.notes : []).map(note);
  for (const k of FREE_TEXT) if (typeof out[k] === 'string') out[k] = note(out[k]);
  if (isRecord(out.error) && typeof out.error.code === 'string' && typeof out.error.message === 'string') out.error = { code: out.error.code, message: note(out.error.message), ...(isRefusalMeasure(out.error.measured) ? { measured: out.error.measured } : {}) };
  if ('provider' in out) out.provider = providerOf(out.provider, redact);
  if ('cost' in out) out.cost = costOf(out.cost, redact);
  // a reused step's records: each attempt's details and cost through the same guards as a finish's
  if (Array.isArray(out.records)) out.records = out.records.map((r) => (isRecord(r) ? { ...r, details: isRecord(r.details) ? mapStrings(guarded(r.details, redact), text) : null, cost: costOf(r.cost, redact), notes: (Array.isArray(r.notes) ? r.notes : []).map(note) } : r));
  if ('measured' in out && out.measured !== undefined) out.measured = guarded(out.measured, redact);
  if (Array.isArray(out.outputs)) out.outputs = out.outputs.map((o) => (isRecord(o) && 'facts' in o ? { ...o, facts: guarded(o.facts, redact) } : o));
  return redactEvent(out, redactorOf(redact), header.kind === 'recipe' ? RECIPE_STRUCTURAL : STEP_STRUCTURAL);
}

/** The steps and results a recipe run's events may name: its pinned recipe's. */
function namesOf(header: RunHeader | null): RunNames | null {
  if (header?.kind !== 'recipe') return null;
  const recipe = pinnedRecipe(header.recipe);
  return recipe ? { steps: new Set(recipe.steps.map((s) => s.id)), results: new Set(recipe.results.map((r) => r.name)) } : null;
}

// ---------------------------------------------------------------------------------------------------- writing

/** The prefix of a run folder being built under a temporary name (a staged run): no reader takes it for a run. */
export const STAGED_PREFIX = '.staging-';
/** How old a staged folder's id must be before another process removes it as left over (a kill mid-build). */
const STAGED_STALE_MS = 10 * 60_000;

/** The time a run id was issued, in ms, or null. */
function idTime(id: string): number | null {
  const m = /^(\d{4})(\d{2})(\d{2})t(\d{2})(\d{2})(\d{2})(\d{3})z-[0-9a-f]{6}$/.exec(id);
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]), Number(m[7])) : null;
}

/**
 * Remove the staged run folders a killed build left in the runs folder (`.staging-<run id>`, its id over ten minutes
 * old: a build in progress is never touched), never through a link. Returns the names removed. A staged folder is never
 * read as a run: listRuns and readRun take only run ids.
 */
export function clearStaged(projectRoot: string, { now = Date.now() }: { now?: number } = {}): string[] {
  const root = path.resolve(projectRoot);
  let names: string[] = [];
  try {
    if (storeLink(root, ['recipes', 'runs'], false)) return [];
    names = readdirSync(path.join(root, RUNS_DIR));
  } catch {
    return [];
  }
  const gone: string[] = [];
  for (const name of names) {
    if (!name.startsWith(STAGED_PREFIX)) continue;
    const t = idTime(name.slice(STAGED_PREFIX.length));
    const dir = path.join(root, RUNS_DIR, name);
    try {
      if (t === null || now - t < STAGED_STALE_MS || !lstatSync(dir).isDirectory()) continue;
      rmSync(dir, { recursive: true, force: true });
      gone.push(name);
    } catch {
      // left for the next one
    }
  }
  return gone;
}

/**
 * Make a run folder with a fresh id, fill it (`fill` may copy files into it and returns the header) and write its
 * header once. The folder made here is removed again when filling or writing fails (never through a link). A staged
 * run (`staged`) is built under `.staging-<id>`, its first lines written by `after`, and renamed to its id as the last
 * step, so it exists only whole.
 */
function makeRun<H>(root: string, at: Date, noLinks: boolean, fill: (id: string, dir: string, folder: string) => H, { staged = false, after }: { staged?: boolean; after?: (dir: string, header: H) => void } = {}): { id: string; dir: string; header: H } {
  return writing(toPosix(RUNS_DIR), () => {
    ensureScratch(root, { noLinks });
    refuseLinks(root, ['recipes', 'runs'], noLinks);
    mkdirSync(path.join(root, RUNS_DIR), { recursive: true });
    if (staged) clearStaged(root);
    // ids of this process sort in the order made: never a time part that is not later than the last one issued
    const ms = at.getTime() > lastIssuedMs ? at.getTime() : lastIssuedMs + 1;
    lastIssuedMs = ms;
    const stamp = new Date(ms).toISOString().replace(/[-:.]/g, '').toLowerCase();
    for (let tries = 0; ; tries++) {
      const id = `${stamp}-${randomBytes(3).toString('hex')}`;
      const folder = staged ? `${STAGED_PREFIX}${id}` : id;
      const dir = path.join(root, RUNS_DIR, folder);
      if (staged && existsSync(runDir(root, id))) continue;
      try {
        mkdirSync(dir);
      } catch (err) {
        if (errorCode(err) === 'EEXIST' && tries < 8) continue;
        throw err;
      }
      try {
        const header = fill(id, dir, folder);
        writeJsonAtomic(path.join(dir, 'header.json'), header, { tmpDir: projectPaths(root).scratch });
        forgetRun(root, id);
        if (!staged) return { id, dir, header };
        after?.(dir, header);
        if (existsSync(runDir(root, id))) throw new Error(`a run ${id} appeared while this one was built`);
        renameSync(dir, runDir(root, id));
        forgetRun(root, id);
        return { id, dir: runDir(root, id), header };
      } catch (err) {
        // a run without its header is no run: the folder made here goes again
        if (staged) {
          try {
            if (lstatSync(dir).isDirectory()) rmSync(dir, { recursive: true, force: true });
          } catch {
            // nothing to remove
          }
        } else removeRun(root, id, noLinks);
        throw err;
      }
    }
  });
}

/**
 * Make a one-step run: its folder and its header.json (written once), which keeps a copy of its step type's contract
 * as it is now. A recipe run is made by createRecipeRun.
 * @param spec `step`: the step type's id
 */
export function createRun(projectRoot: string, spec: { kind: 'step'; step: string }, { now, noLinks = false }: WriteOpts = {}): { id: string; dir: string; header: RunHeader } {
  const root = path.resolve(projectRoot);
  const at = timeOf(now, 'time');
  const type = stepType(spec.step);
  if (spec.kind !== 'step' || !type) throw cliErr(`"${echo(spec.step)}" is not a registered step type, so no receipt is written`, 'receipt-contract', `report this as a PixelRiver bug, quoting this line: a command named a step type PixelRiver does not have (it has ${[...STEP_TYPES.keys()].join(', ')})`);
  const step = { type: type.id, contract: structuredClone(type) };
  return makeRun<RunHeader>(root, at, noLinks, (id) => ({ schema: RECEIPT_SCHEMA, id, kind: 'step', createdAt: at.toISOString(), by: generatedBy(), step, recipe: null, inputs: {}, parent: null }));
}

/** What a recipe run is made of. Steps, inputs, results and variants are named as the recipe names them. */
export type RecipeRunSpec = {
  /** The recipe as loaded: its files' text (recipe.json, every prompt, the preset used) as read. */
  recipe: { id: string; revision: number; source: PinnedSource; files: Readonly<Record<string, string>> };
  /**
   * Each input given: a value of its type, or `{ file }` (absolute or project-relative) for a file input, with
   * `place` when the file is a copy and the run records where the original was (a fork keeps its parent's input anew).
   */
  inputs?: Readonly<Record<string, unknown>>;
  preset?: string | null;
  /** Per step, the option values in force as the recipe writes them (a reference stays a reference). */
  options?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  /** The variant of each step that has variants. */
  variants?: Readonly<Record<string, string>>;
  /** Why each step that has variants runs the one it runs; a step it does not name was asked for (`asked`). */
  chosen?: Readonly<Record<string, VariantWhy>>;
  /** One short line of plain characters each. */
  aspect?: string | null; batch?: string | null; purpose?: 'trial' | 'production' | null;
  /** What the run makes, in a few words (SUBJECT_RE). */
  subject?: string | null;
  entry?: string | null;
  /** The files brought for the entry step's inputs, by port: a path, and the take it was when it was one. */
  brought?: Readonly<Record<string, { file: string; from?: TakeOrigin; place?: Place }>>;
  stopAt?: string | null;
  /** The steps the run is asked to skip (`--skip`), checked by entry.mts checkEntry: the header pins them in recipe order. */
  skip?: readonly string[];
  /** Who asked for the skips (the header's `skipBy`; none given with a skip: the agent on its own). */
  skipBy?: SkipBy;
  /** The takes asked per take-making step where fewer than the recipe's own (the header's `takes`). */
  takes?: Readonly<Record<string, number>>;
  /** Each result's shipped path, project-relative. */
  out?: Readonly<Record<string, string>>;
  parent?: ParentRef | null;
};

/** A refusal of what a caller asked of a recipe run: the stepper's own bug. */
const runContractError = (message: string) => cliErr(message, 'receipt-contract', 'report this as a PixelRiver bug, quoting this line: the stepper asked the receipt store for something the run\'s recipe or its log does not allow');

/** Where a kept file was, as a run records it: a project path, or outside the project with its base name. */
export type Place = { path: string; outside?: undefined; file?: undefined } | { path: null; outside: true; file: string };

/** A place a caller gives for a kept file, checked, or a refusal. */
function placeGiven(v: unknown): Place {
  if (isRecord(v) && isProjectPath(v.path) && v.outside === undefined && v.file === undefined) return { path: v.path };
  if (isRecord(v) && v.path === null && v.outside === true && typeof v.file === 'string' && v.file && !/[\\/]/.test(v.file)) return { path: null, outside: true, file: v.file };
  throw runContractError('a kept file\'s place is { path } (project-relative) or { path: null, outside: true, file }, nothing else');
}

/**
 * Keep a copy of a file in the run (`<folder>/<plain name><ext>`): where it was (`place` when the file given is itself a
 * copy and the run records the original's place), its hash (by its own name) and size.
 */
function keepFile(root: string, dir: string, run: string, folder: 'inputs' | 'brought', name: string, file: string, noLinks: boolean, place?: Place): KeptFile {
  if (!PLAIN_NAME_RE.test(name)) throw runContractError(`"${echo(name)}" is not a plain name, so no file of the run is called by it`);
  const at = regularFile(root, { name, file }, folder === 'inputs' ? 'input' : 'brought file');
  const ext = path.extname(at.abs);
  const kept = `${folder}/${name}${TAKE_EXT_RE.test(ext) ? ext : ''}`;
  refuseLinks(root, ['recipes', 'runs', run, folder], noLinks);
  mkdirSync(path.join(dir, folder), { recursive: true });
  const copy = path.join(dir, ...kept.split('/'));
  copyFileSync(at.abs, copy, fsConstants.COPYFILE_EXCL);
  const { abs, ...where } = at;
  return { ...(place ?? where), ...hashFile(copy, abs), kept };
}

/**
 * Refuse (`receipt-secret`) a value that drives a run when the redactor would change any string in it: the header keeps
 * such values exactly as given (a run resumed from it must use what was asked), so one that holds a secret is not kept.
 */
function exact(v: unknown, what: string, red: (t: string) => string): unknown {
  const strings: string[] = [];
  mapStrings(v, (s) => {
    strings.push(s);
    return s;
  });
  if (strings.some((s) => red(s) !== s)) throw cliErr(`${what} holds what looks like a secret (a key or a token), so no run is made`, 'receipt-secret', 'take the secret out of the value: a key goes in the key store (pixelriver keys add), never into a recipe, an input or an option');
  return v;
}

/**
 * Make a recipe run: check what it is made of against its recipe (the pinned files pass `recipe check` and hold a plain
 * recipe: one with a group or a use step is pinned as ./expand.mts writes it out, by the command that makes the run; every step,
 * variant, option, input, result and port it names is one the recipe has, a brought file's port an input of the entry
 * step; each option declared by its step's type; each input of its declared type; `aspect` and `batch` one short line),
 * pin the recipe's files and the contract of every step type it uses, keep each file input under `inputs/` and each
 * brought file under `brought/`, and write the header once. The values that drive the run (the recipe's files, the
 * inputs, the options) are kept exactly as given: one the redactor would change is refused (`receipt-secret`). What does
 * not fit is refused (`receipt-contract`) and nothing it began is left. The header written is one the reader reads
 * back whole.
 */
export function createRecipeRun(projectRoot: string, spec: RecipeRunSpec, opts: ReceiptOpts & { reuse?: ReadonlyArray<EventFields>; operations?: OperationLookup } = {}): { id: string; dir: string; header: RecipeRunHeader } {
  const root = path.resolve(projectRoot);
  // a service step's operation: from the provider cards (the home's and the game's), pinned whole in the header
  const operations = opts.operations ?? cardOperations({ projectRoot: root });
  const at = timeOf(opts.now, 'time');
  const noLinks = Boolean(opts.noLinks);
  const red = redactorOf(opts.redact);
  const given = spec.recipe;
  if (!isRecord(given) || !isRecord(given.files)) throw runContractError('a recipe run needs its recipe\'s files');
  const names = Object.keys(given.files);
  const bad = names.find((n) => !pinnedName(n) || typeof given.files[n] !== 'string');
  if (bad !== undefined || !names.includes('recipe.json')) throw runContractError(bad !== undefined ? `"${echo(bad)}" is not a file a recipe pins (recipe.json, prompts/<file>, presets/<name>.json, written/<file as written>)` : 'a recipe run pins recipe.json, and none was given');
  for (const n of names) exact(given.files[n], `the recipe's ${n}`, red);
  const files = dict(names.sort().map((n) => [n, given.files[n]] as const));
  const pin = { id: given.id, revision: given.revision, source: given.source, hash: recipeHash(files), files };
  const checked = pinnedCheck(pin, operations);
  const recipe = checked.recipe;
  if (!recipe || recipe.id !== given.id || recipe.revision !== given.revision) throw runContractError(`the recipe's recipe.json does not parse as recipe ${echo(given.id)} revision ${echo(given.revision)}`);
  if (!checked.ok) throw runContractError(`recipe ${recipe.id} does not pass its check (${checked.problems.slice(0, 3).map((p) => `${p.code}: ${p.message}`).join('; ')}), so no run is made of it`);
  const preset = spec.preset ?? null;
  const presetFiles = names.filter((n) => n.startsWith('presets/'));
  if (preset !== null ? presetFiles.join() !== `presets/${preset}.json` : presetFiles.length) throw runContractError(`a recipe run pins the preset it uses and no other (preset ${echo(preset)}, files ${presetFiles.join(', ') || 'none'})`);
  const stepOf = (id: unknown) => recipe.steps.find((s) => s.id === id);
  // the contracts of every type the recipe names (a service step's: its operation with the card's id and approval hash)
  const contracts = dict<StepType>([]);
  for (const t of typesUsed(recipe)) {
    const found = stepType(t) ? null : operations(t);
    const type = stepType(t) ?? (found && 'contract' in found ? found.contract : null);
    if (!type) throw runContractError(found && 'code' in found ? `${found.message}: ${found.fix}` : `the recipe names the step type ${echo(t)}, which PixelRiver does not have`);
    contracts[t] = structuredClone(type);
  }
  // the variant of each step that has variants
  const variants = dict<string>([]);
  for (const [k, v] of Object.entries(spec.variants ?? {})) {
    if (!stepOf(k)?.variants?.some((x) => x.id === v)) throw runContractError(`step ${echo(k)} has no variant ${echo(v)}`);
    variants[k] = v;
  }
  for (const s of recipe.steps) if (s.variants && !own(variants, s.id)) throw runContractError(`step ${s.id} has variants, and the run names none for it`);
  // why each runs it: as given, else asked for (a caller that names a variant asked for it)
  const chosen = dict<VariantWhy>([]);
  for (const [k, why] of Object.entries(spec.chosen ?? {})) {
    if (!stepOf(k)?.variants || !VARIANT_WHYS.includes(why)) throw runContractError(`the run says why step ${echo(k)} runs its variant (${echo(why)}), and it is no step with variants or no reason PixelRiver writes`);
    chosen[k] = why;
  }
  for (const s of recipe.steps) if (s.variants && !own(chosen, s.id)) chosen[s.id] = 'asked';
  // the options in force, as the recipe writes them, exactly
  const options = dict<Record<string, unknown>>([]);
  for (const [k, set] of Object.entries(spec.options ?? {})) {
    const s = stepOf(k);
    const b = s ? bodyOf(s, variants) : null;
    if (!b) throw runContractError(`the run sets options of ${echo(k)}, which is no step of the recipe`);
    const contract = (b.body.kind === 'tool' || b.body.kind === 'check' || b.body.kind === 'service') && b.body.type !== null ? own(contracts, b.body.type) : undefined;
    const keys = Object.keys(set);
    if (!contract) {
      if (keys.length) throw runContractError(`step ${k} is ${b.body.kind === 'agent' ? 'agent work' : 'a choose'}, which takes no options`);
      continue;
    }
    const undeclared = keys.find((name) => !contract.options.some((o) => o.name === name));
    if (undeclared !== undefined) throw runContractError(`option "${echo(undeclared)}" is not in the ${contract.id} step type's contract`);
    options[k] = dict(keys.map((name) => [name, exact(structuredClone(set[name]), `option ${k}.${name}`, red)] as const));
  }
  const step = (v: string | null | undefined, what: string) => {
    if (v !== null && v !== undefined && !stepOf(v)) throw runContractError(`the run's ${what} names ${echo(v)}, which is no step of the recipe`);
    return v ?? null;
  };
  const entry = step(spec.entry, 'entry');
  const stopAt = step(spec.stopAt, 'stop-at step');
  for (const sid of spec.skip ?? []) step(sid, 'skipped step');
  const skip = recipe.steps.map((s) => s.id).filter((sid) => (spec.skip ?? []).includes(sid));
  const entryStep = entry !== null ? stepOf(entry) : undefined;
  const entryBody = entryStep ? bodyOf(entryStep, variants) : null;
  const entryContract = entryBody && entryBody.body.type !== null ? own(contracts, entryBody.body.type) : undefined;
  for (const port of Object.keys(spec.brought ?? {})) {
    const isInput = entryBody !== null && (entryContract ? entryContract.inputs.some((p) => p.name === port) : entryBody.body.kind === 'agent' && Object.hasOwn(entryBody.body.needs, port));
    if (!PLAIN_NAME_RE.test(port) || !isInput) throw runContractError(`a file is brought for ${echo(port)}, which is no input of the run's entry step${entry === null ? ' (it has none)' : ` ${entry}`}`);
    // a job input reads the job an earlier service step made at the provider: no file stands in for it
    if (isJobPort(entryContract?.inputs.find((p) => p.name === port))) throw runContractError(`input ${port} of step ${entry ?? ''} reads the job a service step made at the provider, so no file can be brought for it`);
  }
  const out = dict<string>([]);
  for (const [k, p] of Object.entries(spec.out ?? {})) {
    if (!recipe.results.some((r) => r.name === k)) throw runContractError(`the run names a path for ${echo(k)}, which is no result of the recipe`);
    const rel = typeof p === 'string' && p ? toPosix(path.relative(root, path.resolve(root, p))) : '';
    if (!isProjectPath(rel) || !isInsideRel(rel)) throw runContractError(`the path for result ${k} is not inside the project`);
    out[k] = rel;
  }
  const parent = spec.parent ?? null;
  if (parent !== null && (!RUN_ID_RE.test(parent.run) || !stepOf(parent.step))) throw runContractError('the run\'s parent names no run id and step of the recipe');
  const label = (v: string | null | undefined, what: string) => {
    if (v === null || v === undefined) return null;
    if (typeof v !== 'string' || !LABEL_RE.test(v)) throw runContractError(`the run's ${what} is not one short line of plain characters (letters, digits, space, dot, dash, underscore)`);
    exact(v, `the run's ${what}`, red);
    return v;
  };
  const aspect = label(spec.aspect, 'aspect');
  const batch = label(spec.batch, 'batch');
  const subject = spec.subject ?? null;
  if (subject !== null && (typeof subject !== 'string' || !SUBJECT_RE.test(subject))) throw runContractError('the run\'s name is not a few words of letters, digits, spaces and . \' _ - (at most 60 characters)');
  if (subject !== null) exact(subject, 'the run\'s name', red);
  // a brought file's origin: a take of a run, its step and output plain names, nothing else
  const origin = (f: unknown): TakeOrigin | undefined => {
    if (f === undefined) return undefined;
    if (!isRecord(f) || !Object.keys(f).every((k) => ['run', 'step', 'attempt', 'output', 'index'].includes(k)) || typeof f.run !== 'string' || !RUN_ID_RE.test(f.run)
      || typeof f.step !== 'string' || !STEP_ID_RE.test(f.step) || !isInt(f.attempt) || f.attempt < 1 || typeof f.output !== 'string' || !PLAIN_NAME_RE.test(f.output)
      || (f.index !== undefined && !(isInt(f.index) && f.index >= 1))) throw runContractError('a brought file\'s origin is a take: { run, step, attempt, output, index? }, nothing else');
    return { run: f.run, step: f.step, attempt: f.attempt, output: f.output, ...(isInt(f.index) ? { index: f.index } : {}) };
  };
  const origins = new Map(Object.entries(spec.brought ?? {}).map(([port, b]) => [port, origin(b.from)] as const));
  const reuse = opts.reuse;
  return makeRun<RecipeRunHeader>(root, at, noLinks, (id, dir, folder) => {
    // the inputs: each declared, of its type, kept exactly; a file kept in the run
    const inputs = dict<unknown>([]);
    for (const [k, v] of Object.entries(spec.inputs ?? {})) {
      const input = recipe.inputs.find((i) => i.name === k);
      if (!input) throw runContractError(`"${echo(k)}" is not an input of recipe ${recipe.id}`);
      let value: unknown;
      if (input.type === 'file') {
        if (!isRecord(v) || typeof v.file !== 'string' || !v.file) throw runContractError(`input ${k} is a file, and no file was given for it`);
        value = keepFile(root, dir, folder, 'inputs', k, v.file, noLinks, v.place === undefined ? undefined : placeGiven(v.place));
      } else value = exact(structuredClone(v), `input ${k}`, red);
      if (!inputValueFits(input.type, input.values, value, input.of)) throw runContractError(`input ${k} is not a value of its type (${input.type}${input.of ? ` of ${input.of}` : ''})`);
      inputs[k] = value;
    }
    const brought = dict<BroughtFile>([]);
    for (const [port, b] of Object.entries(spec.brought ?? {})) {
      const from = origins.get(port);
      brought[port] = { ...keepFile(root, dir, folder, 'brought', port, b.file, noLinks, b.place === undefined ? undefined : placeGiven(b.place)), ...(from ? { from } : {}) };
    }
    const header: RecipeRunHeader = {
      schema: RUN_SCHEMA, id, kind: 'recipe', createdAt: at.toISOString(), by: generatedBy(), step: null,
      recipe: pin, contracts, inputs, preset, options, variants, chosen,
      aspect, batch, subject, purpose: spec.purpose ?? null,
      entry, brought, stopAt, ...(skip.length ? { skip, skipBy: spec.skipBy ?? { by: 'agent', why: null } } : {}), ...(spec.takes && Object.keys(spec.takes).length ? { takes: dict(Object.entries(spec.takes)) } : {}), out, parent,
    };
    // the store writes only a header it reads back whole, and the same
    const text = JSON.stringify(header);
    const back: unknown = JSON.parse(text);
    const read = isRecord(back) ? recipeHeaderOf(back, { id, createdAt: header.createdAt, by: header.by }) : { wrong: ['header'] };
    if ('wrong' in read) throw runContractError(`the run's header would not read back (${read.wrong.join(', ')})`);
    if (JSON.stringify(read.header) !== text) throw runContractError('the run\'s header would not read back as written');
    return header;
  }, reuse ? { staged: true, after: (dir, header) => writeFirstLines(root, dir, header, reuse, { ...opts, now: at }) } : {});
}

/** The types a run's first lines may hold when it is made with them (a fork's reuse): nothing a step's work writes. */
const FIRST_LINE_TYPES: readonly string[] = Object.freeze(['step-reused', 'pick-reused']);

/**
 * Write a staged run's first lines (a fork's reuse, before the run exists): each built as appendEvent builds a line
 * (cleanEvent, the chain from the header, its type's rule), only of the types a run may be made with.
 */
function writeFirstLines(root: string, dir: string, header: RecipeRunHeader, events: ReadonlyArray<EventFields>, opts: ReceiptOpts) {
  const headerBytes = readFileSync(path.join(dir, 'header.json'));
  const names = namesOf(header);
  const at = timeOf(opts.now, 'time').toISOString();
  let prev = lfHash(headerBytes);
  let text = '';
  events.forEach((ev, i) => {
    const { type, n: _n, at: _at, prev: _prev, ...fields } = ev;
    if (!FIRST_LINE_TYPES.includes(type)) throw runContractError(`a run is made with ${FIRST_LINE_TYPES.join(' and ')} lines only, not ${echo(type)}`);
    const written: RunEvent = { n: i + 1, at, type, ...cleanEvent(root, header, fields, opts.redact), prev };
    const wrong = eventProblem(written, 'recipe', names);
    if (wrong) throw runContractError(`the ${type} line is not written: ${wrong}`);
    const line = JSON.stringify(written);
    text += `${line}\n`;
    prev = lineHash(Buffer.from(line));
  });
  writeFileSync(path.join(dir, 'events.jsonl'), text, { flag: 'wx' });
}

/** What an appending function is handed: the run's header and events as read under the lock, its folder, and the time. */
type AppendContext = { root: string; header: RunHeader; events: RunEvent[]; dir: string; at: Date };
type EventFields = { type: string; [field: string]: unknown };

/**
 * Append one event built from the run as read: `{ n, at, type, …fields, prev }`. The lock (when given) is asserted
 * before the log is read and again before the line is written; the event passes the receipt's guard (cleanEvent) and
 * its type's rule; a cut tail is removed first and a lost line feed written back. `raw` (appendEvent) refuses a step's
 * start or finish on a recipe run: those go through startStep and finishStep.
 */
function appendWith(projectRoot: string, id: string, build: (ctx: AppendContext) => EventFields, { now, noLinks = false, redact, lock, sync = false }: ReceiptOpts, raw: boolean): RunEvent {
  const root = path.resolve(projectRoot);
  const dir = existingRun(root, id);
  const at = timeOf(now, 'time');
  const eventsFile = path.join(dir, 'events.jsonl');
  const verify = `run pixelriver receipt verify ${id} to see what changed; the asset itself is not touched`;
  // a lost lock's own error reaches the caller as it is (never as a write failure)
  const lost: { set: boolean; err: unknown } = { set: false, err: null };
  const assertLock = () => {
    try {
      lock?.assert();
    } catch (err) {
      lost.set = true;
      lost.err = err;
      throw err;
    }
  };
  try {
    return appendLocked();
  } catch (err) {
    throw lost.set ? lost.err : err;
  } finally {
    forgetRun(root, id);
  }
  function appendLocked(): RunEvent {
    return writing(toPosix(RUNS_DIR), () => {
      assertLock();
      if (noLinks) ensureScratch(root, { noLinks });
      refuseLinks(root, ['recipes', 'runs', id, 'events.jsonl'], noLinks);
      const headerRead = readFile(path.join(dir, 'header.json'));
      if ('error' in headerRead) throw cliErr(`run ${id}'s header.json could not be read (${headerRead.error}), so nothing is added to the run`, 'file-unreadable', `close any program that holds ${runRel(id)}/header.json, then run pixelriver receipt verify ${id}`);
      if ('missing' in headerRead) throw cliErr(`run ${id} has no header.json, so nothing is added to it`, 'receipt-damaged', verify);
      const head = headerOf(headerRead.bytes, id);
      if ('problem' in head) throw cliErr(`run ${id}'s header is damaged (${head.problem}), so nothing is added to it`, 'receipt-damaged', verify);
      const logRead = readFile(eventsFile);
      if ('error' in logRead) throw cliErr(`run ${id}'s log could not be read (${logRead.error}), so nothing is added to it`, 'file-unreadable', `close any program that holds ${runRel(id)}/events.jsonl, then run pixelriver receipt verify ${id}`);
      const names = namesOf(head.header);
      const parsed = parseLog(headerRead.bytes, 'bytes' in logRead ? logRead.bytes : Buffer.alloc(0), head.header.kind, names);
      if (parsed.seal) throw cliErr(`run ${id} is sealed, so nothing is added to it`, 'receipt-sealed', 'a sealed receipt never changes, and the asset itself is not touched');
      if (parsed.damaged) throw cliErr(`run ${id}'s log is damaged (${parsed.problems.filter((p) => p.code !== 'cut-tail' && p.code !== 'no-final-newline').map((p) => p.message).join('; ')}), so nothing is added to it`, 'receipt-damaged', verify);
      // one stepper per recipe run: every append to one is made holding its lock (run-lock.mts)
      if (head.header.kind === 'recipe' && !lock) throw cliErr(`run ${id} is a recipe run, and nothing is added to one without holding its lock`, 'receipt-lock-required', 'report this as a PixelRiver bug, quoting this line: an append to a recipe run must pass the run lock (takeRunLock) as its lock option');
      const event = build({ root, header: head.header, events: parsed.events, dir, at });
      const { type, n: _n, at: _at, prev: _prev, ...fields } = event;
      if (typeof type !== 'string') throw runContractError('an event names no type');
      if (raw && head.header.kind === 'recipe' && STORE_ONLY_TYPES.includes(type)) {
        throw runContractError(`a ${type} event is not appended to recipe run ${id} by hand: startStep, finishStep, recordPick and recordVerdict write those, checking them against the run`);
      }
      // a finish is typed by the step type its start named
      const started = type === 'step-finished' ? parsed.events.find((e) => e.type === 'step-started' && e.step === fields.step && e.attempt === fields.attempt) : undefined;
      const written: RunEvent = { n: parsed.events.length + 1, at: at.toISOString(), type, ...cleanEvent(root, head.header, fields, redact, started ? started.stepType : fields.stepType), prev: parsed.last ? lineHash(parsed.last) : lfHash(headerRead.bytes) };
      // the store writes only what it reads back as an event of its type
      const wrong = eventProblem(written, head.header.kind, names);
      if (wrong) throw cliErr(`the ${echo(type)} event is not written: ${wrong}`, 'receipt-contract', 'report this as a PixelRiver bug, quoting this line: a command wrote an event its receipt store cannot read back');
      assertLock();
      // a cut write is cut back to the last whole line; a whole last event that lost its line feed gets it back
      if (parsed.tail === 'torn') truncateSync(eventsFile, parsed.wholeEnd);
      if (parsed.tail === 'unended') appendFileSync(eventsFile, '\n');
      if (!sync) {
        appendFileSync(eventsFile, `${JSON.stringify(written)}\n`);
        return written;
      }
      // synced: the line is on the disk before the act it comes before (a power cut after it keeps it)
      const fd = openSync(eventsFile, 'a');
      try {
        writeSync(fd, `${JSON.stringify(written)}\n`);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      return written;
    });
  }
}

/**
 * Append one event to an open run: `{ n, at, type, …fields, prev }`, `n` the line's number from 1 and `prev` the hash
 * of the line before it (line 1: of header.json). Its fields pass the receipt's guard (cleanEvent) with `redact`. A cut
 * write at the end of the log is removed first; a whole last event that lost its line feed gets it back (never cut).
 * Refused for a sealed run (`receipt-sealed`), a damaged one (`receipt-damaged`), a log or header that cannot be read
 * (`file-unreadable`), an event the store could not read back (`receipt-contract`: a seal without a valid state, a step
 * event without its fields, a recipe run's event that breaks its type's rule), a step's start or finish on a recipe run
 * (`receipt-contract`: startStep and finishStep write those), a lost lock (the lock's own error) and a link on the way
 * (`scratch-link`).
 * @param event `type` and the type's fields (`n`, `at` and `prev` are the store's)
 */
export function appendEvent(projectRoot: string, id: string, event: EventFields, opts: ReceiptOpts = {}): RunEvent {
  return appendWith(projectRoot, id, () => event, opts, true);
}

/**
 * Seal a run with a `sealed` line (`{ state }`, `done` for a one-step receipt) and return its digest: the hash of events.jsonl up to
 * and including the seal line's line feed, CRLF read as LF.
 */
export function sealRun(projectRoot: string, id: string, { state = 'done' }: { state?: string } = {}, opts: ReceiptOpts = {}): { digest: string; event: RunEvent } {
  const root = path.resolve(projectRoot);
  if (!SEAL_STATES.includes(state)) throw cliErr(`"${echo(state)}" is not a state a run is sealed in`, 'receipt-contract', `report this as a PixelRiver bug, quoting this line: a run is sealed as one of ${SEAL_STATES.join(', ')}`);
  const event = appendEvent(root, id, { type: 'sealed', state }, opts);
  const log = readFile(path.join(runDir(root, id), 'events.jsonl'));
  const parsed = 'bytes' in log ? parseLog(null, log.bytes, null) : null;
  if (!parsed || parsed.sealEnd === null || !('bytes' in log)) throw cliErr(`run ${id}'s seal line could not be read back`, 'receipt-damaged', `run pixelriver receipt verify ${id} to see what changed`);
  return { digest: digestOf(log.bytes, parsed.sealEnd), event };
}

// ------------------------------------------------------------------------------------------- a step's pieces

/** A file a step read or wrote, as a command passes it: absolute, or relative to the project root. */
export type StepFile = {
  name: string; index?: number; file: string;
  /**
   * An input's hash and raw size taken earlier: before the command changed it in place (model mark), from the bytes it
   * sent, or by an earlier call (a job's upload, remembered with its task); else the file is read now. An output's:
   * those of the bytes the command wrote (hashBytes), which its kept copy must have (`receipt-output-changed`); an
   * output written by streaming to disk passes none, and its kept copy is taken as it is.
   */
  hash?: string; bytes?: number;
  /** With `hash`: the input was outside the project, and `file` is its base name (a remembered upload). */
  outside?: true;
};

/** A refusal for a command and its step type that disagree: PixelRiver's own bug. */
const contractError = (type: StepType, message: string) => cliErr(message, 'receipt-contract', `report this as a PixelRiver bug, quoting this line: ${type.command} and its ${type.id} step type disagree; the asset was made, only its receipt is missing`);
type Refuse = (message: string) => CliError;

/**
 * Files of one side (inputs or outputs) against their ports, kept in the order passed: every name declared; a list
 * port's members numbered 1…n in the order passed (or, when any names an index, all of them, exactly 1…n); a single
 * port once and without an index; every port not marked optional there; an earlier hash with its size, a mark of
 * outside only on an input hashed earlier.
 */
function checkFiles(type: StepType, side: 'input' | 'output', files: StepFile[], refuse: Refuse = (m) => contractError(type, m)): Array<StepFile & { index?: number }> {
  // a service step's job input is no file: the job id it sends is in the attempt's record, not among its input files
  const ports: ReadonlyArray<StepInput | StepOutput> = side === 'input' ? type.inputs.filter((p) => !isJobPort(p)) : type.outputs;
  for (const f of files) {
    if (!isRecord(f) || typeof f.name !== 'string' || typeof f.file !== 'string' || !f.file) throw refuse(`each ${side} of a receipt needs a name and a file`);
    if (!ports.some((p) => p.name === f.name)) throw refuse(`${side} "${echo(f.name)}" is not in the ${type.id} step type's contract`);
  }
  // the index of each file, by its position in `files`: set for the members of list ports
  const indexAt: Array<number | undefined> = files.map(() => undefined);
  for (const port of ports) {
    const mine = files.flatMap((f, at) => (f.name === port.name ? [at] : []));
    if (!port.optional && mine.length === 0) throw refuse(`the ${type.id} step type needs its ${side} "${port.name}", and none was passed`);
    if (!port.list) {
      if (mine.length > 1) throw refuse(`${side} "${port.name}" of the ${type.id} step type is one file, and ${mine.length} were passed`);
      if (mine.some((at) => files[at].index !== undefined)) throw refuse(`${side} "${port.name}" of the ${type.id} step type is one file, so it takes no index`);
      continue;
    }
    const numbered = mine.some((at) => files[at].index !== undefined);
    const indexes = mine.map((at, i) => (numbered ? files[at].index : i + 1));
    const sorted = [...indexes].sort((a, b) => Number(a) - Number(b));
    if (!sorted.every((n, i) => n === i + 1)) throw refuse(`the ${side}s "${port.name}" of the ${type.id} step type are numbered ${echo(indexes.join(','))}, not 1 to ${mine.length}`);
    mine.forEach((at, i) => (indexAt[at] = indexes[i]));
  }
  for (const f of files) {
    if ((f.hash === undefined) !== (f.bytes === undefined)) throw refuse(`${side} "${f.name}" needs both its hash and its bytes, or neither`);
    if (f.hash !== undefined && (!HASH_RE.test(f.hash) || !isInt(f.bytes) || f.bytes < 0)) throw refuse(`${side} "${f.name}" has a hash that is not sha256:<64 hex> or a size that is not a whole number`);
    if (side === 'output' && f.outside !== undefined) throw refuse(`output "${f.name}" is placed by its file, so it takes no outside mark`);
    if (side === 'input' && f.outside !== undefined && (f.outside !== true || f.hash === undefined)) throw refuse(`input "${f.name}" is marked outside the project, which only an input hashed earlier can be`);
  }
  return files.map((f, at) => {
    const index = indexAt[at];
    return index === undefined ? f : { ...f, index };
  });
}

/** Options against a contract: every one declared; `whole` also every declared one passed (null where unset). */
function checkOptions(type: StepType, options: unknown, whole: boolean, refuse: Refuse): Record<string, unknown> {
  if (!isRecord(options)) throw refuse(`the ${type.id} step passed no options`);
  for (const name of Object.keys(options)) if (!type.options.some((o) => o.name === name)) throw refuse(`option "${echo(name)}" is not in the ${type.id} step type's contract`);
  if (whole) for (const o of type.options) if (options[o.name] === undefined) throw refuse(`the ${type.id} step passed no value for its option "${o.name}" (null where it is unset)`);
  return options;
}

/** Where a file is, as a receipt names it: its project path, or `outside` with its base name. */
function placeOf(root: string, file: string): { abs: string; path: string | null; outside?: true; file?: string } {
  const abs = path.resolve(root, file);
  const rel = path.relative(root, abs);
  return isInsideRel(rel) ? { abs, path: toPosix(rel) } : { abs, path: null, outside: true, file: path.basename(abs) };
}

/** A regular file's place, or a `file-unreadable` refusal naming the side and name. */
function regularFile(root: string, f: { name: string; file: string }, side: string) {
  const place = placeOf(root, f.file);
  let st;
  try {
    st = statSync(place.abs);
  } catch {
    st = null;
  }
  if (!st || !st.isFile()) throw cliErr(`${side} "${f.name}" (${echo(place.path ?? place.file)}) is not a file, so no receipt is written`, 'file-unreadable', 'the file was moved or removed while the command ran, or the command named the wrong file: run the command again, and if this repeats report it as a PixelRiver bug');
  return place;
}

/** The inputs as a receipt names them: an earlier hash taken as given, else each file read and hashed now. */
function inputRefsOf(root: string, inputs: Array<StepFile & { index?: number }>): FileRef[] {
  return inputs.map((f) => {
    const index = f.index !== undefined ? { index: f.index } : {};
    if (f.hash !== undefined && f.bytes !== undefined) {
      if (f.outside) return { name: f.name, ...index, path: null, outside: true, file: path.basename(f.file), hash: f.hash, bytes: f.bytes };
      const { abs: _abs, ...where } = placeOf(root, f.file);
      return { name: f.name, ...index, ...where, hash: f.hash, bytes: f.bytes };
    }
    const { abs, ...where } = regularFile(root, f, 'input');
    let sum;
    try {
      sum = hashFile(abs);
    } catch (err) {
      throw cliErr(`input "${f.name}" (${echo(where.path ?? where.file)}) could not be read (${codeText(err)}), so no receipt is written`, 'file-unreadable', 'close any program that holds the file, then run the command again');
    }
    return { name: f.name, ...index, ...where, ...sum };
  });
}

/**
 * Keep a take of each output under `steps/<step>/<attempt>/` (`<name>[-<index>]<ext>`), hashed and measured from the
 * take by the output's own name; an output passed with the hash of the bytes its command wrote is refused
 * (`receipt-output-changed`) when its take has another.
 */
function keepTakes(root: string, dir: string, run: string, step: string, attempt: number, outputs: Array<StepFile & { index?: number }>, opts: ReceiptOpts): OutputRef[] {
  const places = outputs.map((f) => ({ f, place: regularFile(root, f, 'output') }));
  return writing('the run\'s kept takes', () => {
    refuseLinks(root, ['recipes', 'runs', run, 'steps', step, String(attempt)], Boolean(opts.noLinks));
    mkdirSync(path.join(dir, 'steps', step, String(attempt)), { recursive: true });
    return places.map(({ f, place }) => {
      const ext = path.extname(place.abs);
      const take = `steps/${step}/${attempt}/${f.name}${f.index !== undefined ? `-${f.index}` : ''}${TAKE_EXT_RE.test(ext) ? ext : ''}`;
      const takeAbs = path.join(dir, ...take.split('/'));
      copyFileSync(place.abs, takeAbs, fsConstants.COPYFILE_EXCL);
      const { abs, ...where } = place;
      // hashed and measured by the output's own name, so a take that lost its extension reads as its output
      const kept = hashFile(takeAbs, abs);
      // the bytes the command wrote, when it passed them: another command that wrote the path since is refused
      if (f.hash !== undefined && (kept.hash !== f.hash || kept.bytes !== f.bytes)) {
        throw cliErr(`the output changed while its receipt was being written: another command wrote ${echo(where.path ?? where.file)}`, 'receipt-output-changed', `pixelriver library ${where.path ?? '<path>'} shows which receipt the file matches now; run one command at a time on one output`);
      }
      return { name: f.name, ...(f.index !== undefined ? { index: f.index } : {}), ...where, take, ...kept, facts: guardFacts(measureFacts(takeAbs, abs), opts.redact) };
    });
  });
}

/** Remove the run folder this call made (never through a link); why it could not be, or null. */
function removeRun(root: string, id: string, noLinks: boolean): string | null {
  try {
    if (storeLink(root, ['recipes', 'runs', id], noLinks)) return 'it is reached through a link';
    forgetRun(root, id);
    rmSync(runDir(root, id), { recursive: true, force: true });
    return null;
  } catch (err) {
    return err instanceof CliError ? err.message : codeText(err);
  }
}

// ------------------------------------------------------------------------------------------- a recipe run's steps

/** The contract of agent work: no options, an input for each port its needs name (one file each, the first that resolves), its declared outputs. */
function agentContract(step: string, needs: Readonly<Record<string, unknown>>, outputs: ReadonlyArray<StepOutput>): StepType {
  return { id: `${step} (agent work)`, kind: 'tool', command: `agent work of step ${step}`, summary: '', inputs: Object.keys(needs).map((name) => ({ name, kind: 'any', optional: true })), options: [], outputs };
}

/** A recipe run's step, its body and the contract that binds it, from the header as read. */
function recipeStep(ctx: AppendContext, step: unknown) {
  const header = ctx.header;
  if (header.kind !== 'recipe') throw runContractError(`run ${header.id} is a one-step receipt, not a recipe run`);
  const recipe = pinnedRecipe(header.recipe);
  const s = recipe?.steps.find((x) => x.id === step);
  const b = s ? bodyOf(s, header.variants) : null;
  if (!s || !b) throw runContractError(`"${echo(step)}" is no step of recipe ${header.recipe.id}`);
  const contract = b.body.kind === 'agent' ? agentContract(s.id, b.body.needs, (b.body.outputs ?? []).map((o) => ({ name: o.name, kind: o.kind, ...(o.list ? { list: true } : {}), ...(o.optional ? { optional: true } : {}), promises: o.promises })))
    : b.body.type !== null ? (own(header.contracts, b.body.type) ?? null) : null;
  return { header, step: s, body: b.body, variant: b.variant, contract };
}

export type StartStepSpec = {
  step: string; cause: Cause; kind: AttemptKind;
  /** The step type the step runs; null for agent work. */
  stepType: string | null;
  /** The variant the step runs, for a step that has variants (the header's). */
  variant?: string | null;
  who?: Who;
  /** The options as asked (references filled in): each one its step type declares. */
  options: Record<string, unknown>;
  inputs?: StepFile[];
  /** The choice file this attempt folds (a re-roll's). */
  choice?: string;
};

/**
 * Start an attempt of a recipe run's step (`step-started`, before it runs): the step is one of the pinned recipe and
 * not a choose; its kind, step type and variant are those the header's recipe gives it; each option is declared by its
 * step type (agent work takes none); its inputs are ports of the type (agent work: ports its needs name) and are hashed
 * now. The attempt is numbered by the store: the next for that step. Refused (`receipt-contract`) when anything does
 * not fit, with nothing written.
 */
export function startStep(projectRoot: string, run: string, spec: StartStepSpec, opts: ReceiptOpts = {}): { attempt: number; event: RunEvent } {
  let attempt = 0;
  const event = appendWith(projectRoot, run, (ctx) => {
    const { step, body, variant, contract } = recipeStep(ctx, spec.step);
    if (body.kind === 'choose') throw runContractError(`step ${step.id} is a choose: it is picked, never started`);
    // a service step's attempt is logged as a tool's: it runs a contract and makes its outputs
    if (spec.kind !== (body.kind === 'service' ? 'tool' : body.kind)) throw runContractError(`step ${step.id} is ${body.kind === 'agent' ? 'agent work' : `a ${body.kind} step`}, not ${spec.kind === 'agent' ? 'agent work' : `a ${spec.kind} step`}`);
    const wantType = body.kind === 'agent' ? null : body.type;
    if (spec.stepType !== wantType) throw runContractError(`step ${step.id} runs ${wantType ?? 'no step type (agent work)'}, not ${echo(spec.stepType)}`);
    if ((spec.variant ?? null) !== variant) throw runContractError(`step ${step.id} runs ${variant === null ? 'no variant' : `variant ${variant}`} in this run, not ${echo(spec.variant ?? null)}`);
    if (!CAUSES.some((c) => c === spec.cause)) throw runContractError(`"${echo(spec.cause)}" is not why an attempt starts (${CAUSES.join(', ')})`);
    const who = spec.who ?? 'cli';
    if (!WHO.includes(who)) throw runContractError(`"${echo(who)}" is not who runs a step (cli, agent or person)`);
    if (!contract) throw runContractError(`the run's header pins no contract for ${echo(wantType)}`);
    const refuse: Refuse = (m) => runContractError(`step ${step.id}: ${m}`);
    const options = checkOptions(contract, spec.options, false, refuse);
    const inputs = inputRefsOf(ctx.root, checkFiles(contract, 'input', Array.isArray(spec.inputs) ? spec.inputs : [], refuse));
    attempt = 1 + Math.max(0, ...ctx.events.filter((e) => e.type === 'step-started' && e.step === step.id).map((e) => Number(e.attempt)));
    return { type: 'step-started', step: step.id, attempt, cause: spec.cause, kind: spec.kind, stepType: wantType, ...(variant !== null ? { variant } : {}), who, options, inputs, ...(spec.choice !== undefined ? { choice: spec.choice } : {}) };
  }, opts, false);
  return { attempt, event };
}

/**
 * What an output misses of its port, measured as `facts`: the declared kind (a picture, a mesh, audio or data whose
 * bytes confirm a format) and each promise (a promise that follows an option reads `used`, the options as the command
 * used them; one that follows a recipe input reads `inputs`, the run's pinned inputs, and holds nothing when that input
 * was not given). Each miss in words; none when the output keeps its contract.
 */
export function outputMisses(contract: StepType, name: string, index: number | undefined, facts: Readonly<Record<string, unknown>>, used: Readonly<Record<string, unknown>>, inputs: Readonly<Record<string, unknown>> = {}): string[] {
  const out: string[] = [];
  const port = contract.outputs.find((p) => p.name === name);
  const label = `${name}${index !== undefined ? ` ${index}` : ''}`;
  if (port && port.kind !== 'any' && port.kind !== 'file' && (facts.kind !== port.kind || facts.format === undefined)) {
    const as = facts.kind === 'file' ? 'a plain file (no image, mesh, audio or data)' : `${/^[aeiou]/.test(String(facts.kind)) ? 'an' : 'a'} ${String(facts.kind)} file`;
    out.push(`${label} is declared ${port.kind} and measures as ${facts.kind === port.kind ? `no readable ${port.kind} (${String(facts.unmeasured ?? 'no format')})` : as}`);
  }
  // only a GLB mesh is measured (its faces, its rig), and nothing unmeasured ships: a .gltf, .fbx or .obj is no mesh a
  // step makes; and a file of no kind of its own that was not read for what it says it is (a .blend whose bytes are not
  // Blender's) is no take
  if (port?.kind === 'mesh' && facts.kind === 'mesh' && facts.format !== undefined && facts.format !== 'glb') out.push(`${label} is a ${String(facts.format)} mesh: only a GLB is measured, and nothing unmeasured is kept`);
  if (facts.kind === 'file' && typeof facts.unmeasured === 'string') out.push(`${label} does not read as what its name says: ${facts.unmeasured}`);
  for (const [fact, v] of Object.entries(port?.promises ?? {})) {
    const need = promisedValue(v, used, inputs);
    if (need === null && isRecord(v) && 'input' in v) continue;
    const have = factOf(facts, fact);
    const ok = need !== null && (typeof have === 'string' || typeof have === 'number' || typeof have === 'boolean') && factMeets(fact, need, have);
    if (!ok) out.push(`${label} promises ${fact} ${JSON.stringify(need)} and measures ${JSON.stringify(have ?? null)}`);
  }
  return out;
}

/** The result whose file or one of whose parts is a step's output (a choose followed to what it picks among), or null. */
function resultNaming(recipe: Recipe, step: string, output: string): string | null {
  const names = (ref: string) => {
    const x = parseRef(ref);
    const at = x?.kind !== 'step' ? null : x.output === null ? chooseSource(recipe, x.step) : { step: x.step, output: x.output };
    return at !== null && at.step === step && at.output === output;
  };
  return recipe.results.find((r) => [...r.refs, ...(r.parts ?? []).map((p) => p.from)].some(names))?.name ?? null;
}

/** An output file measured now (by its own name) against its port: its facts and what it misses. */
export function measureOutput(contract: StepType, file: string, name: string, used: Readonly<Record<string, unknown>>, inputs: Readonly<Record<string, unknown>> = {}): { facts: Facts; misses: string[] } {
  const facts = measureFacts(file, file);
  return { facts, misses: outputMisses(contract, name, undefined, facts, used, inputs) };
}

export type FinishStepSpec = {
  step: string; attempt: number; outcome: Outcome;
  /**
   * A second finish of an attempt that was finished `unclear`: its paid call answered after all and its worker wrote the
   * whole result before it was refused; readers take it in place of the unclear one.
   */
  recovered?: true;
  /** The files made (`done` only): every one an output of the step's type, or of the agent work's declared outputs. */
  outputs?: StepFile[];
  /** The whole option object as the command used it: every option of its type, null where unset. */
  resolved?: Record<string, unknown>;
  /** What a check measured. */
  measured?: Record<string, unknown>;
  provider?: Partial<ProviderRef> | null;
  cost?: CostRef | null;
  details?: Record<string, unknown> | null;
  /** Why it failed, or why its fate is unclear; `measured`, what a refusal measured (run-events.mts RefusalMeasure). */
  error?: { code: string; message: string; measured?: RefusalMeasure };
  notes?: string[];
  /** Default: the time of the attempt's step-started line. */
  startedAt?: Date | number | string;
  /** Default: now. */
  finishedAt?: Date | number | string;
};

/**
 * Finish an attempt of a recipe run's step (`step-finished`): the attempt was started and is not finished; the outcome
 * fits its kind (`done | failed | unclear` for a tool or agent work, `pass | fail | failed` for a check); a `done`
 * attempt passes its outputs (each one its contract declares, none of a check), a finish of another outcome none;
 * `resolved` names every option of its type; then each output is kept as a take under `steps/<step>/<attempt>/`,
 * hashed and measured, and held to its declared kind (a picture, mesh, audio or data file whose bytes confirm a format)
 * and to what its contract promises (`receipt-promise-unmet`, nothing written: the stepper
 * records such an attempt as failed). Refused (`receipt-contract`) when anything does not fit, with nothing written.
 */
export function finishStep(projectRoot: string, run: string, spec: FinishStepSpec, opts: ReceiptOpts = {}): { event: RunEvent; outputs: OutputRef[] } {
  let outputs: OutputRef[] = [];
  const event = appendWith(projectRoot, run, (ctx) => {
    const { step, body, contract } = recipeStep(ctx, spec.step);
    const started = ctx.events.find((e) => e.type === 'step-started' && e.step === step.id && e.attempt === spec.attempt);
    if (!started) throw runContractError(`step ${step.id} has no attempt ${echo(spec.attempt)} to finish`);
    // an attempt is finished once; an `unclear` finish may be followed by one recovered finish (its call answered after all)
    const before = ctx.events.filter((e) => e.type === 'step-finished' && e.step === step.id && e.attempt === spec.attempt);
    if (before.length && !(spec.recovered === true && before.length === 1 && before[0].outcome === 'unclear' && spec.outcome !== 'unclear')) throw runContractError(`attempt ${spec.attempt} of step ${step.id} is already finished`);
    if (!before.length && spec.recovered === true) throw runContractError(`attempt ${spec.attempt} of step ${step.id} was never finished unclear, so it is not recovered`);
    const kind: AttemptKind = body.kind === 'check' ? 'check' : body.kind === 'agent' ? 'agent' : 'tool';
    if (!outcomeFits(kind, spec.outcome)) throw runContractError(`"${echo(spec.outcome)}" is not how ${kind === 'agent' ? 'agent work' : `a ${kind} step`} finishes`);
    if (!contract) throw runContractError(`the run's header pins no contract for step ${step.id}`);
    const refuse: Refuse = (m) => runContractError(`step ${step.id}: ${m}`);
    const files = Array.isArray(spec.outputs) ? spec.outputs : [];
    const done = spec.outcome === 'done';
    if (done && !files.length) throw refuse('a done attempt passes the files it made');
    if (!done && files.length) throw refuse(`an attempt that finished ${spec.outcome} keeps no outputs`);
    if (spec.error !== undefined && (done || spec.outcome === 'pass' || !isRecord(spec.error) || typeof spec.error.code !== 'string' || !spec.error.code || typeof spec.error.message !== 'string')) throw refuse('an error is a { code, message } of an attempt that failed, failed a check or is unclear');
    if (spec.resolved !== undefined && kind !== 'agent') checkOptions(contract, spec.resolved, true, refuse);
    if (spec.resolved !== undefined && kind === 'agent') throw refuse('agent work has no options to resolve');
    // outputs are a done attempt's alone: a failed or unclear finish keeps none, whatever its type must make when done
    const checked = done ? checkFiles(contract, 'output', files, refuse) : [];
    const attemptDir = path.join(ctx.dir, 'steps', step.id, String(spec.attempt));
    // a folder of takes no finish names (a finish refused after its takes were kept) goes before new takes are kept
    refuseLinks(ctx.root, ['recipes', 'runs', run, 'steps', step.id, String(spec.attempt)], Boolean(opts.noLinks));
    if (done) rmSync(attemptDir, { recursive: true, force: true });
    const kept = done ? keepTakes(ctx.root, ctx.dir, run, step.id, spec.attempt, checked, opts) : [];
    const unmet: string[] = [];
    // a promise that follows an option reads the option as the command used it: `resolved`, else the started options
    const used = spec.resolved ?? (isRecord(started.options) ? started.options : {});
    // and one that follows a recipe input reads the run's pinned inputs
    const inputs = ctx.header.kind === 'recipe' ? ctx.header.inputs : {};
    for (const o of kept) unmet.push(...outputMisses(contract, o.name, o.index, o.facts, used, inputs));
    // a Blender file is kept in the run and never shipped: one handed in for an output a result or a part names is refused
    // here, before anything waits on it, rather than after the result is approved
    const pinned = ctx.header.kind === 'recipe' ? pinnedRecipe(ctx.header.recipe) : null;
    for (const o of kept) {
      const shipped = pinned && 'format' in o.facts && o.facts.format === 'blend' ? resultNaming(pinned, step.id, o.name) : null;
      if (shipped) unmet.push(`${o.name} is a Blender file, and result ${shipped} ships what this output makes: hand in the GLB for it (a .blend belongs to an output no result names, which the run keeps)`);
    }
    if (unmet.length) {
      rmSync(attemptDir, { recursive: true, force: true });
      throw cliErr(`step ${step.id}'s attempt ${spec.attempt} is not done: ${unmet.join('; ')}`, 'receipt-promise-unmet', 'record the attempt as failed with this reason: an output that does not have what its step promises never counts as done');
    }
    outputs = kept;
    return {
      type: 'step-finished', step: step.id, attempt: spec.attempt, outcome: spec.outcome, outputs: kept,
      ...(spec.resolved !== undefined ? { resolved: spec.resolved } : {}), ...(spec.measured !== undefined ? { measured: spec.measured } : {}),
      provider: spec.provider ?? null, cost: spec.cost ?? null, details: spec.details ?? null, ...(spec.error !== undefined ? { error: spec.error } : {}),
      startedAt: timeOf(spec.startedAt ?? started.at, 'start time').toISOString(), finishedAt: timeOf(spec.finishedAt ?? ctx.at, 'finish time').toISOString(),
      notes: Array.isArray(spec.notes) ? spec.notes : [],
      ...(spec.recovered === true ? { recovered: true } : {}),
    };
  }, opts, false);
  return { event, outputs };
}

/** A recipe run's state as read under the lock. */
function stateIn(ctx: AppendContext) {
  if (ctx.header.kind !== 'recipe') throw runContractError(`run ${ctx.header.id} is a one-step receipt, not a recipe run`);
  return { header: ctx.header, view: runState(ctx.header, ctx.events), model: runModel(ctx.header, ctx.events) };
}

export type PickSpec = { step: string; take: TakeRef; by: 'person' | 'agent' | 'stand-in' | 'only-take'; why?: string; via: 'home' | 'cli'; choice?: string };

/**
 * Record a pick at a choose (`picked`): the take it names must be one of the choose's candidates now (a take of the
 * output it picks among that is not stale), or it is refused (`receipt-contract`) and nothing is written.
 */
export function recordPick(projectRoot: string, run: string, spec: PickSpec, opts: ReceiptOpts = {}): RunEvent {
  return appendWith(projectRoot, run, (ctx) => {
    const { model } = stateIn(ctx);
    if (!model || model.steps.get(spec.step)?.kind !== 'choose') throw runContractError(`"${echo(spec.step)}" is no choose of the run`);
    const ref = spec.take;
    const hit = candidatesOf(model, spec.step).find((t) => t.step === ref.step && t.attempt === ref.attempt && t.output === ref.output && (t.index ?? null) === (ref.index ?? null) && t.run === (ref.run ?? null));
    if (!hit) throw runContractError(`step ${spec.step} has no candidate ${echo(`${ref.step}:${ref.attempt}:${ref.output}${ref.index !== undefined ? `:${ref.index}` : ''}`)} to pick`);
    const take: TakeRef = { step: hit.step, attempt: hit.attempt, output: hit.output, ...(hit.index !== undefined ? { index: hit.index } : {}), ...(hit.run !== null ? { run: hit.run } : {}) };
    return { type: 'picked', step: spec.step, take, by: spec.by, ...(spec.why !== undefined ? { why: spec.why } : {}), via: spec.via, ...(spec.choice !== undefined ? { choice: spec.choice } : {}) };
  }, opts, false);
}

/**
 * An approval or a set-aside: `take`, when given, the take it was given for (refused when that is no longer the result's
 * current take); `out` the project path an approval ships the result to, and `replace` that it may retire a file there.
 */
export type VerdictSpec = { kind: 'approved' | 'set-aside'; result: string; by: 'person' | 'agent' | 'stand-in'; rule?: string; why?: string; via: 'home' | 'cli'; choice?: string; take?: TakeRef; out?: string; replace?: true };

/**
 * Record an approval or a set-aside of a result, naming the take it is given for: the result's current take, filled in
 * here. Refused (`receipt-contract`) when the run has no such result, the result has no current take yet, or the take
 * the caller names is not it.
 */
export function recordVerdict(projectRoot: string, run: string, spec: VerdictSpec, opts: ReceiptOpts = {}): RunEvent {
  return appendWith(projectRoot, run, (ctx) => {
    const { view } = stateIn(ctx);
    const result = view.results.find((r) => r.name === spec.result);
    if (!result) throw runContractError(`"${echo(spec.result)}" is no result of the run`);
    if (!result.take) throw runContractError(`result ${spec.result} has no take yet, so there is nothing to ${spec.kind === 'approved' ? 'approve' : 'set aside'}`);
    const { hash: _hash, ...take } = result.take;
    const asked = spec.take;
    if (asked && !(asked.step === take.step && asked.attempt === take.attempt && asked.output === take.output && (asked.index ?? null) === (take.index ?? null) && (asked.run ?? null) === (take.run ?? null))) {
      throw runContractError(`the ${spec.kind === 'approved' ? 'approval' : 'set-aside'} names a take of result ${spec.result} that is no longer its current take`);
    }
    if (spec.out !== undefined && (spec.kind !== 'approved' || !isProjectPath(spec.out))) throw runContractError('only an approval names a path, and it is project-relative');
    const where = spec.kind === 'approved' && spec.out !== undefined ? { out: spec.out, ...(spec.replace ? { replace: true } : {}) } : spec.kind === 'approved' && spec.replace ? { replace: true } : {};
    return { type: spec.kind, result: spec.result, take, by: spec.by, ...(spec.rule !== undefined ? { rule: spec.rule } : {}), ...(spec.why !== undefined ? { why: spec.why } : {}), via: spec.via, ...where, ...(spec.choice !== undefined ? { choice: spec.choice } : {}) };
  }, opts, false);
}

// ------------------------------------------------------------------------------------------- one-step receipts

export type StepReceiptSpec = {
  /** The step type's id (step-types.mts). */
  type: string;
  who?: Who;
  /** Every option of the contract, `null` where unset: resolved values. */
  options: Record<string, unknown>;
  /**
   * The options the person gave, directly or not (an `--out x.gif` gives `format`, a `--prompt-file` the prompt): their
   * names, each one of the contract's. Absent when the command does not say (a receipt then reads as one from before).
   */
  asked?: string[];
  inputs?: StepFile[];
  /** The files really written. */
  outputs: StepFile[];
  /** What the command's provenance record names; null for a command that calls nobody. */
  provider?: Partial<ProviderRef> | null;
  /** The fields of the command's own spend line, where it writes one. */
  cost?: CostRef | null;
  /** What the command measured or decided on the way, and how the call was made (run controls). */
  details?: Record<string, unknown> | null;
  notes?: string[];
  /** When the command started its work. */
  startedAt: Date | number | string;
  /** When its outputs existed (default: now). */
  finishedAt?: Date | number | string;
};

/** The contract check of a one-step receipt: the type registered, every option declared and passed, the files declared. */
function checkContract(spec: StepReceiptSpec) {
  const type = stepType(spec?.type);
  if (!type) throw cliErr(`"${echo(spec?.type)}" is not a registered step type, so no receipt is written`, 'receipt-contract', `report this as a PixelRiver bug, quoting this line: a command named a step type PixelRiver does not have (it has ${[...STEP_TYPES.keys()].join(', ')})`);
  const refuse: Refuse = (m) => contractError(type, m);
  checkOptions(type, spec.options, true, refuse);
  const unknownAsked = (spec.asked ?? []).find((a) => !type.options.some((o) => o.name === a));
  if (spec.asked !== undefined && (!Array.isArray(spec.asked) || unknownAsked !== undefined)) throw refuse(`"${echo(unknownAsked ?? spec.asked)}" is not an option of ${type.id} a person can give`);
  const who = spec.who ?? 'cli';
  if (who !== 'cli' && who !== 'agent' && who !== 'person') throw refuse(`"${echo(who)}" is not who runs a step (cli, agent or person)`);
  const inputs = checkFiles(type, 'input', Array.isArray(spec.inputs) ? spec.inputs : []);
  if (!Array.isArray(spec.outputs) || spec.outputs.length === 0) throw refuse(`the ${type.id} step passed no outputs, so there is nothing to receipt`);
  const outputs = checkFiles(type, 'output', spec.outputs);
  return { type, who, inputs, outputs };
}

/**
 * Write a whole one-step receipt for a command that has made its outputs: check the contract (`receipt-contract`), hash
 * the inputs (each a regular file), make the run, append `step-started`, keep a take of each output (hashed and measured
 * from the take; an output passed with the hash of the bytes its command wrote is refused, `receipt-output-changed`,
 * when its take has another), append `step-finished`, seal. The pieces are those a recipe run's startStep and
 * finishStep use; appendEvent guards what each event holds. When a step after the run was made fails, the run folder
 * is removed again and the error is thrown (with `cleanup` in its details when the folder could not be removed).
 * Returns the run id, the step id, the digest, the run's folder (project-relative) and the outputs as recorded, in the
 * order passed.
 */
export function writeStepReceipt(projectRoot: string, spec: StepReceiptSpec, opts: ReceiptOpts = {}): { run: string; step: string; digest: string; dir: string; outputs: OutputRef[] } {
  const root = path.resolve(projectRoot);
  const now = timeOf(opts.now, 'time');
  const { type, who, inputs, outputs } = checkContract(spec);
  const startedAt = timeOf(spec.startedAt, 'start time').toISOString();
  const finishedAt = timeOf(spec.finishedAt ?? now, 'finish time').toISOString();
  const inputRefs = inputRefsOf(root, inputs);
  for (const f of outputs) regularFile(root, f, 'output');
  const options = Object.fromEntries(type.options.map((o) => [o.name, spec.options[o.name]]));
  const withTime = { ...opts, now };
  const { id: run, dir } = createRun(root, { kind: 'step', step: type.id }, withTime);
  try {
    // the options asked, in the contract's order, each once
    const asked = spec.asked === undefined ? null : type.options.map((o) => o.name).filter((n) => spec.asked?.includes(n));
    appendEvent(root, run, { type: 'step-started', step: ONE_STEP, attempt: 1, stepType: type.id, who, options, ...(asked ? { asked } : {}), inputs: inputRefs }, withTime);
    const outputRefs = keepTakes(root, dir, run, ONE_STEP, 1, outputs, opts);
    appendEvent(root, run, {
      type: 'step-finished',
      step: ONE_STEP,
      attempt: 1,
      outcome: 'done',
      outputs: outputRefs,
      provider: spec.provider ?? null,
      cost: spec.cost ?? null,
      details: spec.details ?? null,
      startedAt,
      finishedAt,
      notes: Array.isArray(spec.notes) ? spec.notes : [],
    }, withTime);
    const { digest } = sealRun(root, run, { state: 'done' }, withTime);
    return { run, step: ONE_STEP, digest, dir: runRel(run), outputs: outputRefs };
  } catch (err) {
    const failure = err instanceof CliError ? err : cliErr(`${runRel(run)} could not be written (${codeText(err)})`, 'file-unwritable', WRITE_FIX);
    const left = removeRun(root, run, Boolean(opts.noLinks));
    if (left !== null) {
      const details = failure.details ?? {};
      details.error = { ...details.error, cleanup: `the unfinished run ${runRel(run)} could not be removed (${left}); pixelriver receipt verify ${run} names it unsealed` };
      failure.details = details;
    }
    throw failure;
  }
}

// ------------------------------------------------------------------------------------------- a command's receipt

/**
 * What an asset command keeps of its receipt: the run id (null when none was written), the plain note a failure leaves
 * (`no receipt was written: <reason>`; null otherwise) and, for each output, the link its provenance record names.
 */
export type CommandReceipt = { run: string | null; note: string | null; linkFor: (file: string) => ReceiptLink | null };

const samePlace = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

/**
 * The one-step receipt of an asset command that has made its outputs (writeStepReceipt), by the commands' shared rules:
 * written only in a PixelRiver project (`pixelriver/project.json` at `projectRoot`; elsewhere there is no game to list
 * it in, and nothing is said), and never a reason for the command to fail: the asset stays and its exit code does not
 * change (a paid result must not look like a failed call and be paid for again), so a failure to write it comes back as
 * a note for the command's notes or warnings, never as a throw: `no receipt was written: <the reason>`, then the error's
 * fix. `linkFor(file)` is the `{ run, step, output, index?, digest }` the provenance record of that output names
 * (`index` only for an output of a list port), or null for a file the receipt does not hold, or without a receipt.
 * The receipt is committed only when a committed provenance record that names it is written (writeAssetMeta).
 */
export function commandReceipt(projectRoot: string | null | undefined, spec: StepReceiptSpec, opts: ReceiptOpts = {}): CommandReceipt {
  const none: CommandReceipt = { run: null, note: null, linkFor: () => null };
  if (typeof projectRoot !== 'string' || !projectRoot) return none;
  const root = path.resolve(projectRoot);
  if (!existsSync(path.join(root, PROJECT_FILE))) return none;
  let written: ReturnType<typeof writeStepReceipt>;
  try {
    written = writeStepReceipt(root, spec, opts);
  } catch (err) {
    const said = field(field(err, 'details'), 'error');
    const cleanup = field(said, 'cleanup');
    const fix = field(said, 'fix');
    // the reason once: a refusal that already says no receipt is written loses that clause
    const why = err instanceof CliError ? err.message.replace(/,? so no receipt is written$/, '') : `${toPosix(RUNS_DIR)} could not be written (${codeText(err)})`;
    return { ...none, note: `no receipt was written: ${why}${typeof cleanup === 'string' ? `; ${cleanup}` : ''}${typeof fix === 'string' ? `. Fix: ${fix}` : ''}` };
  }
  const { run, step, digest, outputs } = written;
  // outputs come back in the order passed: each one's file, resolved as the receipt placed it
  const places = spec.outputs.map((f, i) => ({ abs: path.resolve(root, f.file), output: outputs[i] }));
  return {
    run,
    note: null,
    linkFor: (file) => {
      const abs = path.resolve(root, file);
      const hit = places.find((p) => samePlace(p.abs, abs));
      return hit ? { run, step, output: hit.output.name, ...(hit.output.index !== undefined ? { index: hit.output.index } : {}), digest } : null;
    },
  };
}
