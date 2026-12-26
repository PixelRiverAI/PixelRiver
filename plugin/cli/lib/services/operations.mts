// Card operations: run one operation of a capability (`capabilities[].operations.<name>` on a provider card, checked
// by cards.mts) as a chain of broker calls. The broker stays the one door: every request goes through `brokerHttp`
// with `requireApproved: true` and the operation's own capability, so the card's hosts, key, refusals, spend ledger
// and guards hold for each one.
//
// A run, in order: the option values, the input files and what each stage's templates read are held to the contract
// before anything is sent; each input sent as an upload is uploaded when a create first needs it (its answer's token
// fills the template); then each stage: its create, only while the pin equals the approved card (an answer that means
// nothing ran is thrown with `notSent`; a busy answer the operation names is waited out and sent again), and for a job
// its id (with the end of its keeping) handed to `onJob` BEFORE anything else is decided about it, then looks at the
// job until a done, failed or expired state (one ledger line however many looks); a `stop` ends the attempt on a word
// of the stage's answer; then each output is taken from the last answer: a link fetched from a download host, or inline
// base64 written as a file once the broker's key check passed it. The caller writes the step's receipt and provenance
// (`callerRecords`): the runner returns the files, the uploads' hashes, the cost and the model the answers name, each
// stage's job, the broker's notices, and what came short of what was asked.
//
// `notSent` means nothing of this attempt was billed: it is set only while no create of this call was answered, and
// never in a resume. From the first answered create on, every error carries the jobs made, the cost read, the uploads
// sent and where the answers are kept (`details.error.jobs`, `cost`, `uploads`, `answers`).
//
// The caller pins the operation (a run's header holds it) and passes it whole: polls and downloads of a logged job go
// by the pin, so a paid job can be collected after the card changed; a new create goes only by a pin the approved card
// still holds. `resume` (a stage and its job) skips what comes before it and polls that job again (past its keeping, a 404 or
// 410 is `job-expired`, billed: the vendor says it, never the clock alone). `onCreate` is awaited before each create goes out, so the caller can log that
// it may be out; `resend` skips the broker's check of an earlier unclear identical request (the caller sends again
// knowing it can pay again). No retry loop of its own beyond the operation's `notRun.busy`.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isoDateTime } from '../dates.mts';
import { field, isRecord } from '../guards.mts';
import { CliError } from '../output.mts';
import { OP_KIND_EXTS, hostAllowed, operationProblems, optionSentValue, optionValueProblem, pinMatchesCard } from './cards.mts';
import type { CardOperation, LoadedCard, OpRequest, OpRule, OpStage } from './cards.mts';
import { extractPath } from './card-requests.mts';
import { readOnce } from './credentials.mts';
import type { Backends } from './credentials.mts';
import { GATEWAY_DENY_OUT_SEGMENTS, answerGuard, brokerHttp, pathGuard } from './http.mts';
import type { BodyFile } from './http.mts';
import { UNSET, fileMark, markedFile, optionVars, placeholdersOf, renderTemplate, renderUrl, settleMarks } from './templates.mts';

/** A job a stage made: its stage, the provider's id for it, and until when its result is kept (ISO time, or null). */
export type OperationJob = { stage: string; job: string; keptUntil: string | null };
export type OperationFile = { output: string; file: string; bytes: number };
export type OperationUpload = { name: string; file: string; hash: string; bytes: number };
export type OperationCost = { credits?: number; usd?: number };
export type OperationResult = {
  /** The files written into `outDir`, by output, in order. */
  files: OperationFile[];
  /** What the answers say the run cost, in the provider's unit (each job once), or null when none says. */
  cost: OperationCost | null;
  model: string | null;
  jobs: OperationJob[];
  /** Every file sent (in a body, a form or an upload), with the hash of the bytes sent. */
  uploads: OperationUpload[];
  /** The broker's notices and warnings (the first-use licence note, a resend, a ledger not written), each once. */
  notices: string[];
  /** Outputs that came with fewer files than asked (the operation's `count`). */
  short: Array<{ output: string; asked: number; got: number }>;
  /** Where the provider's answers are kept. */
  answers: string;
};
type BrokerCards = NonNullable<Parameters<typeof brokerHttp>[0]>['cards'];
export type OperationRun = {
  /** The provider card's id, the capability that holds the operation and the operation's name. */
  card: string;
  capability: string;
  name: string;
  /** The operation as the caller pinned it. */
  operation: CardOperation;
  /** Option values by name (an option left out takes its default; an optional one with none stays unset). */
  values?: Record<string, unknown>;
  /** Input files by name (a path, or several for a list input; relative to the project), or a job's id for a job input. */
  inputs?: Record<string, string | string[]>;
  /** Where the files go: an absolute folder inside the project; the provider's answers are kept in its `.answers` folder. */
  outDir: string;
  projectRoot: string;
  /**
   * The attempt's value (the same for a resend of the same attempt, also after a restart): each stage sends it with the
   * stage's name, in the operation's idempotency header and as `{{tag}}`. Needed when either is used.
   */
  idempotency?: string | null;
  /** Poll a job already made: its stage and id, until when it is kept, and the earlier stages' jobs a later template reads. */
  resume?: { stage: string; job: string; keptUntil?: string | null; jobs?: Record<string, string> } | null;
  /** Awaited when a stage's job is known, before anything else is decided about it (the caller logs it); it must not throw. */
  onJob?: (job: OperationJob) => void | Promise<void>;
  /**
   * Awaited before each create is sent (after its uploads), with the stage's name (the caller logs that a create may be
   * out); when it throws nothing of that create is sent.
   */
  onCreate?: (stage: string) => void | Promise<void>;
  /**
   * The caller sends again, knowing a call that ended unclear may have made a job (a resend the person or agent asked
   * for): the broker's check of an earlier unclear identical request is skipped. Without it only an operation with an
   * idempotency header is sent again after an unclear answer.
   */
  resend?: boolean;
  /** The aspect the files are for (null: none), which the owner may have chosen this provider for (paid-words.mts). */
  aspect?: string | null;
  purpose?: string;
  cards: BrokerCards;
  home: string;
  env?: Record<string, string | undefined>;
  backends?: Backends;
  fetch?: typeof fetch;
  sleep?: (ms: number) => void | Promise<void>;
  now?: () => number;
  signal?: AbortSignal | null;
};

/** A provider's job id as a run may give or log it. */
const JOB_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
/** An attempt's value: 1 to 200 visible ASCII characters (with a stage's name it stays within what vendors take). */
const ATTEMPT_RE = /^[\x21-\x7e]{1,200}$/;
/** How long one look at a job may take (the answer that ends it may carry the images). */
const LOOK_TIMEOUT_MS = 120_000;
/** The longest wait between looks a Retry-After may ask for. */
const MAX_WAIT_S = 600;
/** The most files one list output takes when the operation names no count. */
const MAX_LIST_FILES = 64;
const DAY_MS = 86_400_000;
/**
 * The most characters `{{tag}}` holds (a vendor field that takes it may be short: Tripo's external_task_id takes 64),
 * and the only characters it holds (letters, digits and `_.:-`, what such a field takes). An attempt value with its
 * stage's name that is longer or holds another character is cleaned (each other character as `_`), cut, and ends with
 * a hash of the whole value, so two values never share a tag and one value has the same tag on every send.
 */
const TAG_MAX = 64;
const TAG_CUT = 40;
const tagOf = (value: string) => {
  const clean = value.replace(/[^A-Za-z0-9_.:-]/g, '_');
  if (clean === value && value.length <= TAG_MAX) return value;
  return `${clean.slice(0, TAG_CUT)}.${createHash('sha256').update(value).digest('hex').slice(0, TAG_MAX - TAG_CUT - 1)}`;
};
const INVISIBLE_RE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/** The media type of a file an input sends, by its extension (the input's kind holds the extension to its list). */
const MEDIA_TYPES: Readonly<Record<string, string>> = Object.freeze({
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  glb: 'model/gltf-binary', gltf: 'model/gltf+json', fbx: 'application/octet-stream', obj: 'model/obj',
  json: 'application/json', zip: 'application/zip', txt: 'text/plain', csv: 'text/csv', bin: 'application/octet-stream',
});
/** The first bytes inline output of a kind must start with: PNG, GIF, WebP, JPEG for a picture; glTF binary for a mesh. */
const MAGIC: Readonly<Record<string, ReadonlyArray<(b: Buffer) => boolean>>> = Object.freeze({
  image: [
    (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    (b) => b.subarray(0, 4).toString('latin1') === 'GIF8',
    (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
    (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  ],
  mesh: [(b) => b.subarray(0, 4).toString('latin1') === 'glTF'],
});

/** An operation's failure: `CliError(message, 1, { error: { code, … } })`; `notSent` (non-enumerable) when nothing ran. */
function opError(code: string, message: string, extra: Record<string, unknown> = {}, notSent = false) {
  const err = new CliError(message, 1, { error: { code, ...extra } });
  if (notSent) markNotSent(err);
  return err;
}
function markNotSent(err: unknown) {
  if (err && typeof err === 'object') Object.defineProperty(err, 'notSent', { value: true, enumerable: false, configurable: true });
}
const errorField = (err: unknown, key: string) => field(field(field(err, 'details'), 'error'), key);
/** The host (and port) a link names, or null when it names none a person could add to a card. */
function hostOf(link: string): string | null {
  try {
    const host = new URL(link).host;
    return /^[A-Za-z0-9.-]{1,253}(?::\d{1,5})?$/.test(host) ? host : null;
  } catch {
    return null;
  }
}
/** Text from an answer, made safe to show: redacted, invisible characters as spaces, one line, clipped. */
const cleanText = (v: unknown, redact: (t: string) => string, max: number) => redact(String(v ?? '')).replace(INVISIBLE_RE, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** The text of an answer's error field: a word, a number, or an object's JSON; '' when there is none. */
function errorFieldText(answer: unknown, at: string | undefined) {
  if (!at) return '';
  const v: unknown = extractPath(answer, at);
  return v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
}

/**
 * Does an answer rule name this answer: its status, and its vendor code as a whole word in the answer's error field
 * (the rule's `path`, else the operation's `notRun.body`), never anywhere else?
 */
function ruleHit(rules: OpRule[] | undefined, status: unknown, answer: unknown, body: string | undefined) {
  return (rules ?? []).some((r) => {
    const statuses = Array.isArray(r.status) ? r.status : [r.status];
    if (!statuses.includes(Number(status))) return false;
    if (r.match === undefined) return true;
    const word = r.match.replace(/[.:-]/g, (c) => `\\${c}`);
    return new RegExp(`(^|[^A-Za-z0-9_])${word}([^A-Za-z0-9_]|$)`, 'i').test(errorFieldText(answer, r.path ?? body));
  });
}

/** The broker's codes for an answer it read as a refusal of a request (its status failures). */
const REFUSAL_CODES = new Set(['http-error', 'no-credits', 'plan-limit', 'prompt-refused', 'invalid-key', 'rate-limited', 'busy']);

/**
 * Did nothing run? A 4xx refusal of a create, unless `notRun.except` names it, and the answers `notRun.also` names. A
 * 2xx the card's `limits.bodyError` turned into a refusal is not the operation's word (the card's limits are outside
 * its approval): it may have been billed. A failure with no status (a lost answer) never, nor one the broker could
 * not read (too large, encoded, holding the key): the vendor may have made the job.
 */
function nothingRan(op: CardOperation, err: unknown) {
  const status = errorField(err, 'status');
  if (typeof status !== 'number' || !REFUSAL_CODES.has(String(errorField(err, 'code')))) return false;
  const answer = field(err, 'answer');
  const body = op.notRun?.body;
  if (ruleHit(op.notRun?.also, status, answer, body)) return true;
  return status >= 400 && status < 500 && !ruleHit(op.notRun?.except, status, answer, body);
}

/** The values at a download's `from` in an answer: `[]` takes each item, and a list found at the end is spread. */
function pathValues(json: unknown, from: string): unknown[] {
  let cur: unknown[] = [json];
  for (const seg of from.split('.')) {
    const each = seg.endsWith('[]');
    const key = each ? seg.slice(0, -2) : seg;
    cur = cur.flatMap((v) => {
      const x: unknown = extractPath(v, key);
      if (x === undefined) return [];
      return each ? (Array.isArray(x) ? x : []) : [x];
    });
  }
  return cur.flatMap((v) => (Array.isArray(v) ? v : [v])).filter((v) => v !== null && v !== undefined);
}

/** A time an answer gives (ISO text, or epoch seconds or milliseconds) as ISO, or null for anything no date can hold. */
function timeOf(v: unknown): string | null {
  const ms = typeof v === 'number' && Number.isFinite(v) && v > 0 ? (v > 1e12 ? v : v * 1000) : typeof v === 'string' ? Date.parse(v) : NaN;
  if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) return null;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : isoDateTime(d);
}

/** A job id an answer gives: text, or a whole number a JSON number holds exactly; else null. */
function jobIdOf(v: unknown): string | null {
  const text = typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? String(v) : v;
  return typeof text === 'string' && JOB_ID_RE.test(text) ? text : null;
}

/** A cost an answer says: a number of 0 or more; anything else is not said. */
const costOf = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

const DATA_URI_RE = /^data:[A-Za-z0-9.+-]+\/[A-Za-z0-9.+-]+(?:;[A-Za-z0-9=._-]+)*;base64,([A-Za-z0-9+/=\s]+)$/;
const BASE64_RE = /^[A-Za-z0-9+/=\s]+$/;

/** Inline base64 from an answer as bytes: bare base64, or a `data:<type>;base64,` URI, as the download declares. */
function decodeInline(value: unknown, as: 'base64' | 'data-uri'): Buffer | null {
  if (typeof value !== 'string') return null;
  const text = as === 'data-uri' ? DATA_URI_RE.exec(value)?.[1] : BASE64_RE.test(value) ? value : undefined;
  if (!text) return null;
  const bytes = Buffer.from(text.replace(/\s+/g, ''), 'base64');
  return bytes.length ? bytes : null;
}

const defaultSleep = (ms: number, signal: AbortSignal | null) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal?.removeEventListener('abort', done);
      resolve();
    }
    signal?.addEventListener('abort', done, { once: true });
  });

/**
 * Run one operation of a capability and return the files it wrote, the uploads' hashes, the cost and the model the
 * answers name, each stage's job, the broker's notices and what came short. Error codes: refusals before anything is
 * sent (`operation-invalid`, `operation-option`, `operation-input`, `operation-idempotency`, `operation-resume`,
 * `operation-changed`, and the broker's own: `path-not-allowed`, `not-connected`, `unreviewed-card`…), a create
 * answered with what means nothing ran (the broker's code), `operation-refused` (a 2xx whose error field the operation
 * names), `operation-log` (`onJob` threw; or `onCreate` threw, and that create was not sent), `job-failed` (the
 * provider's words, and `billed` where the answer tells), `job-expired` (the vendor says the result is gone, or answers
 * 404 or 410 once its keeping passed), `job-running` (still running past `seconds.longest`, with the last
 * state: resume it), `job-stopped` (a stage's `stop`), `operation-answer` (an answer without what the operation reads),
 * `secret-in-response` (an answer holding the key: nothing written), `host-not-allowed` (a link off the download
 * hosts, never fetched: the host it names, and the job, billed), `aborted`, and a lost answer as the broker's own unclear error. Only an error before the first answered create
 * of a call that is not a resume may carry `notSent`.
 */
export async function runOperation(run: OperationRun): Promise<OperationResult> {
  const { operation: op, projectRoot, cards, home, env, signal = null } = run;
  const now = run.now ?? Date.now;
  const sleep = run.sleep ?? ((ms: number) => defaultSleep(ms, signal));
  const label = `${run.capability}:${run.name}`;
  const answersDir = path.join(run.outDir, '.answers');
  // the key is read once for the whole operation, however many looks its job takes, and again once the provider refused it
  const key = readOnce(run.backends);
  // what is known so far: every error leaves with it, and once a create was answered (or in a resume) none is notSent
  const resume = run.resume ?? null;
  let committed = resume !== null;
  // a create is with the broker: until it ends as "nothing ran", an error may follow a billed job
  let creating = false;
  const jobs: OperationJob[] = [];
  const costs = new Map<string, number>();
  const uploads: OperationUpload[] = [];
  const notices: string[] = [];
  const unit = op.answer?.cost?.unit;
  const costNow = (): OperationCost | null => (costs.size && unit ? { [unit]: [...costs.values()].reduce((a, b) => a + b, 0) } : null);

  /** An error as it leaves the runner: a CliError, never notSent once committed, with what is known so far. */
  const settle = (err: unknown) => {
    const e = err instanceof CliError ? err : opError('operation-error', `${label}: ${cleanText(field(err, 'message') ?? err, (t) => t, 300)}`);
    if (committed) Reflect.deleteProperty(e, 'notSent');
    // before any create of this call (validation, the path guard, the key, an upload, the pin) nothing was billed
    else if (!creating) markNotSent(e);
    const error = field(e.details, 'error');
    if (isRecord(error)) Object.assign(error, { jobs: [...jobs], cost: costNow(), uploads: [...uploads], answers: answersDir });
    return e;
  };
  try {
    return await steps();
  } catch (err) {
    throw settle(err);
  }

  async function steps(): Promise<OperationResult> {
    const refuse = (code: string, message: string, fix?: string) => opError(code, `${label}: ${message}`, fix ? { fix } : {}, true);
    const fail = (message: string) => refuse('operation-invalid', message, "fix the card's operation (pixelriver services show <provider> --json)");

    // 1. The pin, the values, the inputs and what every stage's templates read, before anything is sent.
    const card: LoadedCard | undefined = cards.providers.get(run.card);
    if (!card) throw refuse('operation-invalid', `no provider card "${run.card}" is loaded`, 'pixelriver services list shows the loaded cards');
    if (!card.capabilities.some((c) => c.id === run.capability)) throw refuse('operation-invalid', `card "${card.id}" has no capability "${run.capability}"`);
    const problems = operationProblems(op, card);
    if (problems.length) throw fail(`the operation cannot run: ${problems.slice(0, 5).join('; ')}`);
    if (!path.isAbsolute(run.outDir)) throw refuse('operation-invalid', 'the output folder must be an absolute path');
    if (signal?.aborted) throw refuse('aborted', 'the run was cancelled before anything was sent');
    // every file the runner or the broker writes stays in the project, out of the folders a gateway write never touches
    const guard = pathGuard({ projectRoot, home, env, denyOutSegments: GATEWAY_DENY_OUT_SEGMENTS });
    guard.write(path.join(answersDir, 'probe.json'));

    const vars: Record<string, unknown> = {};
    const values = run.values ?? {};
    const options = op.options ?? [];
    for (const k of Object.keys(values)) if (!options.some((o) => o.name === k)) throw refuse('operation-option', `"${k}" is not one of its options (${options.map((o) => o.name).join(', ') || 'none'})`);
    // each option's value as the run gives it or by default: a number's range may follow another option's (rangeBy)
    const chosen: Record<string, unknown> = Object.fromEntries(options.map((o) => [o.name, values[o.name] ?? o.default]));
    for (const o of options) {
      const given = values[o.name] ?? o.default;
      if (given === undefined || given === null) {
        if (!o.optional) throw refuse('operation-option', `${o.name} needs a value`);
        Object.assign(vars, { [o.name]: UNSET }, o.type === 'size' ? { [`${o.name}.width`]: UNSET, [`${o.name}.height`]: UNSET } : {});
        continue;
      }
      const problem = optionValueProblem(o, given, chosen);
      if (problem) throw refuse('operation-option', problem);
      // a mapped option sends its words' values (a clip's role as the provider's clip id)
      Object.assign(vars, optionVars(o.name, o.type, optionSentValue(o, given)));
    }

    const inputs = run.inputs ?? {};
    const declared = op.inputs ?? [];
    for (const k of Object.keys(inputs)) if (!declared.some((i) => i.name === k)) throw refuse('operation-input', `"${k}" is not one of its inputs (${declared.map((i) => i.name).join(', ') || 'none'})`);
    // the files sent inside a body or a form, by mark number; the inputs sent as uploads wait for the create that needs them
    const sendFiles: Array<{ file: string; send: 'data-uri' | 'base64' | 'form' }> = [];
    const pendingUploads = new Map<string, string[]>();
    for (const input of declared) {
      const raw = inputs[input.name];
      const list = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
      if (!list.length) {
        if (!input.optional) throw refuse('operation-input', `${input.name} needs ${input.kind === 'job' ? 'a job id' : 'a file'}`);
        vars[input.name] = UNSET;
        if (input.kind !== 'job') vars[`${input.name}.type`] = UNSET;
        continue;
      }
      if (list.length > 1 && !input.list) throw refuse('operation-input', `${input.name} takes one ${input.kind === 'job' ? 'job' : 'file'}`);
      if (input.kind === 'job') {
        if (!list.every((id) => typeof id === 'string' && JOB_ID_RE.test(id))) throw refuse('operation-input', `${input.name} takes a job id (letters, digits and ._:-)`);
        vars[input.name] = input.list ? list : list[0];
        continue;
      }
      if (!list.every((f) => typeof f === 'string' && f !== '')) throw refuse('operation-input', `${input.name} takes a file path`);
      const files = list.map((f) => path.resolve(projectRoot, f));
      // a file is of its input's kind by its extension (the caller holds its facts to the input's needs)
      const exts = OP_KIND_EXTS[input.kind] ?? [];
      const bad = files.find((f) => !exts.includes(path.extname(f).slice(1).toLowerCase()));
      if (bad) throw refuse('operation-input', `${input.name} takes a ${input.kind} file (${exts.join(', ')}), not ${path.basename(bad)}`);
      // the formats and the count the provider takes
      const formats = input.formats;
      const other = formats ? files.find((f) => !formats.includes(path.extname(f).slice(1).toLowerCase())) : undefined;
      if (formats && other) throw refuse('operation-input', `${input.name} takes ${formats.join(', ')} files, not ${path.basename(other)}`);
      if (input.max !== undefined && files.length > input.max) throw refuse('operation-input', `${input.name} takes at most ${input.max} files, not ${files.length}`);
      const types = files.map((f) => MEDIA_TYPES[path.extname(f).slice(1).toLowerCase()] ?? 'application/octet-stream');
      vars[`${input.name}.type`] = input.list ? types : types[0];
      if (input.send === 'upload') {
        pendingUploads.set(input.name, files);
        continue;
      }
      // validateOperation holds every file input to a send
      const send = input.send === 'form' ? 'form' : input.send === 'base64' ? 'base64' : 'data-uri';
      const marks = files.map((file) => {
        sendFiles.push({ file, send });
        return fileMark(sendFiles.length - 1);
      });
      vars[input.name] = input.list ? marks : marks[0];
    }
    const attempt = run.idempotency;
    const usesTag = op.stages.some((s) => placeholdersOf({ create: s.create, poll: s.poll?.url }).has('tag')) || Object.values(op.uploads ?? {}).some((u) => placeholdersOf(u).has('tag'));
    if ((op.idempotency || usesTag) && (typeof attempt !== 'string' || !ATTEMPT_RE.test(attempt))) {
      throw refuse('operation-idempotency', `it sends the attempt's value (${op.idempotency ? `the ${op.idempotency} header` : '{{tag}}'}), so the run needs one (1 to 200 visible ASCII characters)`);
    }
    let start = 0;
    if (resume) {
      start = op.stages.findIndex((s) => s.name === resume.stage);
      if (start < 0 || !op.stages[start].poll) throw refuse('operation-resume', `"${resume.stage}" is not a stage with a job to poll (${op.stages.filter((s) => s.poll).map((s) => s.name).join(', ') || 'none'})`);
      if (!JOB_ID_RE.test(resume.job)) throw refuse('operation-resume', 'the job id to resume holds letters, digits and ._:- only');
      for (const earlier of op.stages.slice(0, start)) {
        const id = resume.jobs?.[earlier.name];
        if (typeof id === 'string' && JOB_ID_RE.test(id)) vars[`${earlier.name}.job`] = id;
      }
    }
    // what the stages this call runs read of the stages it skips: there before the first request
    for (const [i, stage] of op.stages.entries()) {
      if (i < start) continue;
      const read = placeholdersOf(i === start && resume ? stage.poll?.url : { create: stage.create, poll: stage.poll?.url });
      for (const word of read) {
        const m = /^(\w+)\.job$/.exec(word);
        const from = m ? op.stages.findIndex((s) => s.name === m[1]) : -1;
        if (from >= 0 && from < start && vars[word] === undefined) throw refuse('operation-resume', `stage ${stage.name} reads the job of stage ${m![1]}, which the resume does not give (resume.jobs)`);
      }
    }
    // the broker's own key checks for what the runner reads itself (answer files, inline images)
    let keys: Awaited<ReturnType<typeof answerGuard>>;
    try {
      keys = await answerGuard({ target: card.id, cards, home, env, backends: key.backends, projectRoot });
    } catch (err) {
      markNotSent(err); // nothing was sent: the key could not be read
      throw err;
    }

    // 2. The broker, always as the gateway calls it, with this operation's capability; the step's records are the caller's.
    const longestMs = op.seconds.longest * 1000;
    const broker = async (opts: Record<string, unknown>) => {
      const res = await brokerHttp({
        target: card.id, capability: run.capability, requireApproved: true, callerRecords: true, denyOutSegments: GATEWAY_DENY_OUT_SEGMENTS, projectRoot, cwd: projectRoot,
        cards, home, env, backends: key.backends, fetch: run.fetch, sleep: run.sleep, now: run.now, signal, purpose: run.purpose, aspect: run.aspect, ...opts,
      }).catch((err: unknown) => {
        if ([401, 403].includes(Number(errorField(err, 'status')))) key.drop();
        throw err;
      });
      for (const note of [res.notice, res.warning]) if (typeof note === 'string' && note && !notices.includes(note)) notices.push(note);
      for (const u of Array.isArray(res.uploads) ? res.uploads : []) {
        if (isRecord(u) && typeof u.file === 'string' && typeof u.hash === 'string' && typeof u.bytes === 'number') uploads.push({ name: String(u.name), file: u.file, hash: u.hash, bytes: u.bytes });
      }
      return res;
    };
    /** An answer file read for the runner: refused when it holds the key, else its JSON (strings from it are redacted where shown). */
    const readAnswer = (file: unknown, what: string): unknown => {
      if (typeof file !== 'string') return undefined;
      const bytes = readFileSync(file);
      if (keys.holdsKey(bytes)) {
        rmSync(file, { force: true });
        throw opError('secret-in-response', `${label}: the ${what} answer holds the key, so it was not kept or read`, { fix: "the provider echoed the key: ask the user to rotate it and report it to the provider" });
      }
      try {
        return JSON.parse(bytes.toString('utf8'));
      } catch {
        throw opError('operation-answer', `${label}: the ${what} answer is not JSON`, { fix: "check the card's operation against the provider's API reference" });
      }
    };
    const answerFile = (name: string) => path.join(answersDir, name);
    const stageValue = (stage: OpStage) => (typeof attempt === 'string' ? `${attempt}:${stage.name}` : undefined);

    /** A multipart form from its template: text fields, and a file input sent as a form field (`k=@path`). */
    const formOf = (template: Record<string, unknown>, scope: Record<string, unknown>) => {
      const pairs: string[] = [];
      for (const [k, v] of Object.entries(renderTemplate(template, scope, (m) => fail(m)) as Record<string, unknown>)) {
        for (const item of Array.isArray(v) ? v : [v]) {
          if (item === UNSET) continue;
          const n = markedFile(item);
          if (n !== null) {
            const f = sendFiles[n];
            if (!f || f.send !== 'form') throw fail(`form field ${k} holds a file that is not sent as a form field`);
            pairs.push(`${k}=@${f.file}`);
            continue;
          }
          const text = typeof item === 'string' ? item : JSON.stringify(item);
          if (text.includes('\u0000')) throw fail(`form field ${k}: a file or an unset value stands only as a whole field`);
          // the broker reads a value starting with @ as a file to upload: a typed value never may
          if (text.startsWith('@')) throw refuse('operation-option', `form field ${k} would start with @, which a form reads as a file`);
          pairs.push(`${k}=${text}`);
        }
      }
      return pairs;
    };

    /** Send each upload a request needs and has not sent yet; its token fills the input's template word. */
    const uploadFor = async (request: unknown, scope: Record<string, unknown>) => {
      for (const word of placeholdersOf(request)) {
        const files = pendingUploads.get(word);
        if (!files) continue;
        pendingUploads.delete(word);
        // validateOperation holds every input sent as an upload to its uploads entry
        const spec = op.uploads![word];
        const tokens: string[] = [];
        for (const file of files) {
          // an upload is free: refused, failed or lost, nothing of the attempt was billed by it
          try {
            const form = [`${spec.field}=@${file}`, ...formOf(spec.form ?? {}, scope)];
            const res = await broker({ method: 'POST', url: renderUrl(spec.url, scope, (m) => fail(m)), form, headers: spec.headers, timeout: longestMs, ledger: { upload: true } });
            const token: unknown = extractPath(res.json, spec.token);
            if (typeof token !== 'string' || !token || token.includes('\u0000')) throw opError('operation-answer', `${label}: the upload of ${word} answered without its token at ${spec.token}`, { fix: "check the card's uploads against the provider's API reference" });
            tokens.push(token);
          } catch (err) {
            markNotSent(err);
            throw err;
          }
        }
        const input = (op.inputs ?? []).find((i) => i.name === word);
        vars[word] = input?.list ? tokens : tokens[0];
      }
    };

    /** Hand a job to the caller before anything else is decided about it; a failure there is the log's, never "not sent". */
    const handOver = async (job: OperationJob, file: string) => {
      try {
        await run.onJob?.(job);
      } catch (err) {
        throw opError('operation-log', `${label}: the ${job.stage} job ${job.job} could not be handed over (${cleanText(field(err, 'message') ?? err, (t) => t, 200)})`, { stage: job.stage, job: job.job, keptUntil: job.keptUntil, answer: file, fix: `the job runs at the provider: its id is in ${file}; resume it, never send it again` });
      }
    };

    /** One create, only while the pin equals the approved card: rendered, sent (a busy answer waited out), its answer read. */
    const create = async (stage: OpStage) => {
      if (!pinMatchesCard(card, run.capability, run.name, op)) {
        throw refuse('operation-changed', `the run's copy of the operation is not the one the approved card ${card.id} holds now, so no new job was started`, `start the run again from the card as it is, or ask the user to approve the card (pixelriver services approve ${card.id})`);
      }
      const request: OpRequest = stage.create;
      const value = stageValue(stage);
      const scope = { ...vars, ...(value !== undefined ? { tag: tagOf(value), ...(op.idempotency ? { idempotency: value } : {}) } : {}) };
      await uploadFor(request, scope);
      Object.assign(scope, vars);
      const url = renderUrl(request.url, scope, (m) => fail(m));
      let body: unknown;
      let bodyFiles: BodyFile[] | null = null;
      if (request.body !== undefined) {
        const settled = settleMarks(renderTemplate(request.body, scope, (m) => fail(m)), (m) => fail(m));
        body = settled.body;
        bodyFiles = settled.files.map(({ at, file }) => {
          const f = sendFiles[file];
          if (!f || f.send === 'form') throw fail('a body holds a file that is not sent inside a body');
          return { at, file: f.file, as: f.send };
        });
      }
      const form = request.form ? formOf(request.form, scope) : undefined;
      const headers = { ...(request.headers ?? {}), ...(op.idempotency && value !== undefined ? { [op.idempotency]: value } : {}) };
      const file = answerFile(`${stage.name}-create.json`);
      // the caller knows a create may be out before it is: a failure here sends nothing of it
      try {
        await run.onCreate?.(stage.name);
      } catch (err) {
        throw refuse('operation-log', `the ${stage.name} create was not sent: it could not be logged first (${cleanText(field(err, 'message') ?? err, (t) => t, 200)})`, 'nothing was sent for it: advance the run again');
      }
      for (let tries = 0; ; tries += 1) {
        let res;
        creating = true;
        try {
          res = await broker({
            method: request.method, url, body, bodyFiles, form, headers, out: file, timeout: longestMs,
            // with an idempotency header the vendor dedupes a resend of the same attempt: a lost answer may be sent again
            // (or the caller asked for the resend, knowing it can pay again)
            resend: Boolean(op.idempotency) || run.resend === true,
            ledger: { ...(stage.job ? { taskAt: stage.job } : {}), deduped: Boolean(op.idempotency) },
            // the retry guard remembers this create by the attempt's tag: sent with no clear answer, the same attempt is held
            retry: { tag: value !== undefined ? tagOf(value) : null, nothingRan: (e: unknown) => nothingRan(op, e) },
          });
        } catch (err) {
          if (field(err, 'notSent') === true) {
            creating = false;
            throw err;
          }
          const busy = op.notRun?.busy;
          if (busy && tries < busy.tries && ruleHit(busy.answers, errorField(err, 'status'), field(err, 'answer'), op.notRun?.body)) {
            const asked = errorField(err, 'retryAfter');
            creating = false;
            await sleep(Math.min(MAX_WAIT_S, typeof asked === 'number' && asked > 0 ? asked : busy.wait) * 1000);
            if (signal?.aborted) throw refuse('aborted', `the run was cancelled while ${stage.name} waited out a busy answer`);
            continue;
          }
          if (nothingRan(op, err)) {
            markNotSent(err);
            creating = false;
          } else {
            committed = true;
            // sent with no clear answer: the tag is how the person finds the job the provider may have made
            const error = field(field(err, 'details'), 'error');
            if (value !== undefined && isRecord(error)) Object.assign(error, { tag: tagOf(value) });
          }
          throw err;
        }
        const answer = readAnswer(res.file, `${stage.name} create`);
        const job = stage.job ? jobIdOf(extractPath(answer, stage.job)) : null;
        const said = errorFieldText(answer, op.notRun?.body);
        if (job) {
          // a job id the answer holds is the caller's first, whatever else the answer says
          committed = true;
          const keptUntil = (op.answer?.keptUntil ? timeOf(extractPath(answer, op.answer.keptUntil)) : null) ?? (op.keptDays ? timeOf(now() + op.keptDays * DAY_MS) : null);
          await handOver({ stage: stage.name, job, keptUntil }, file);
          if (said) throw opError('operation-refused', `${label}: the ${stage.name} create made job ${job} and answered with an error: ${cleanText(said, keys.redact, 300)}`, { stage: stage.name, job, billed: null, fix: 'the job may be billed: resume it to see how it ends, never send it again' });
          return { answer, job, keptUntil, file };
        }
        if (said) {
          // a 2xx the operation itself reads as a refusal: nothing ran, unless its except names the answer
          const ran = ruleHit(op.notRun?.except, res.status, answer, op.notRun?.body);
          if (ran) committed = true;
          else creating = false;
          throw opError('operation-refused', `${label}: the ${stage.name} create was refused: ${cleanText(said, keys.redact, 300)}`, { stage: stage.name, status: res.status, billed: ran ? null : false }, !ran);
        }
        committed = true;
        return { answer, job: null, keptUntil: null, file };
      }
    };

    /** Look at a job until it reaches a done, failed or expired state; the answer that ends it. */
    const poll = async (stage: OpStage, job: string, keptUntil: string | null) => {
      // only a stage with a poll is polled
      const p = stage.poll!;
      const at = { stage: stage.name, job, keptUntil };
      const expired = (why: string) => opError('job-expired', `${label}: the ${stage.name} job ${job} ${why}, so its result is gone`, { ...at, billed: true, fix: 'start the step again: a new job is a new charge' });
      const past = () => keptUntil !== null && Date.parse(keptUntil) <= now();
      const value = stageValue(stage);
      const url = renderUrl(p.url, { ...vars, ...(value !== undefined ? { tag: tagOf(value) } : {}), job }, (m) => fail(m));
      const until = `${p.state}=${[...p.done, ...p.failed, ...(p.expired ?? [])].join('|')}`;
      const file = answerFile(`${stage.name}-poll.json`);
      const deadline = now() + longestMs;
      let last: string | null = null;
      for (;;) {
        let res;
        try {
          res = await broker({ method: 'GET', url, until, look: true, out: file, headers: p.headers, timeout: LOOK_TIMEOUT_MS, ledger: { taskId: job } });
        } catch (err) {
          const status = errorField(err, 'status');
          // gone at the vendor once its keeping passed; before that a 404 is an error to read, never "expired"
          if ((status === 404 || status === 410) && past()) throw expired(`was kept until ${keptUntil}, and the provider no longer has it (HTTP ${status})`);
          // an answer too large to read in one look (its inline images): fetched whole into the file, the broker's scan on it
          if (errorField(err, 'code') !== 'too-large') throw err;
          res = await broker({ method: 'GET', url, out: file, headers: p.headers, timeout: longestMs, ledger: { taskId: job } });
        }
        const answer = res.open === true ? res.json : readAnswer(res.file, `${stage.name} poll`);
        const state: unknown = extractPath(answer, p.state);
        if (typeof state !== 'string') {
          throw opError('operation-answer', `${label}: the ${stage.name} job ${job}'s answer has no state at ${p.state}`, { ...at, fix: "check the card's poll.state against the provider's API reference; the job may still run: resume it" });
        }
        last = cleanText(state, keys.redact, 64);
        if (p.done.includes(state)) {
          const gone: unknown = p.gone ? extractPath(answer, p.gone) : undefined;
          if (gone !== undefined && gone !== null && gone !== false && gone !== '') throw expired(`is done, but the provider says its files are gone (${p.gone})`);
          return answer;
        }
        if (p.expired?.includes(state)) throw expired(`is ${last}`);
        if (p.failed.includes(state)) {
          const said = p.error ? cleanText(errorFieldText(answer, p.error), keys.redact, 300) : '';
          const cost = op.answer?.cost ? costOf(extractPath(answer, op.answer.cost.path)) : null;
          const billed = cost === null ? null : cost > 0;
          if (cost !== null) costs.set(job, cost);
          throw opError('job-failed', `${label}: the ${stage.name} job ${job} ended ${last}${said ? `: ${said}` : ''}`, {
            ...at, state: last, said: said || null, billed,
            fix: billed === false ? 'nothing was charged: fix the request or the input, and start the step again' : 'read what the provider said; a new job is a new charge',
          });
        }
        // any other word is still open (the vendors' rule)
        const asked = p.retryAfter && typeof res.retryAfter === 'number' && res.retryAfter > 0 ? Math.min(MAX_WAIT_S, res.retryAfter) : p.every;
        if (now() + asked * 1000 > deadline) {
          throw opError('job-running', `${label}: the ${stage.name} job ${job} is still running after ${op.seconds.longest} s (last state ${last})`, { ...at, state: last, fix: 'resume it later (the same stage and job): it is not sent again' });
        }
        await sleep(asked * 1000);
        if (signal?.aborted) throw opError('aborted', `${label}: the run was cancelled while the ${stage.name} job ${job} was running`, { ...at, fix: 'resume it (the same stage and job): it is not sent again' });
      }
    };

    // 3. The stages.
    let model: string | null = null;
    let last: unknown;
    let lastJob: string | null = null;
    for (let i = start; i < op.stages.length; i += 1) {
      const stage = op.stages[i];
      let answer: unknown;
      let job: string | null = null;
      if (stage.poll) {
        let keptUntil: string | null;
        if (resume && i === start) {
          job = resume.job;
          keptUntil = timeOf(resume.keptUntil ?? undefined);
        } else {
          const created = await create(stage);
          if (!created.job) {
            throw opError('operation-answer', `${label}: the ${stage.name} create answered without a job id at ${stage.job}, so the job cannot be followed`, { stage: stage.name, answer: created.file, fix: "ask the user to look in the provider's dashboard for the job before sending again" });
          }
          job = created.job;
          keptUntil = created.keptUntil;
        }
        answer = await poll(stage, job, keptUntil);
        keptUntil = (op.answer?.keptUntil ? timeOf(extractPath(answer, op.answer.keptUntil)) : null) ?? keptUntil;
        jobs.push({ stage: stage.name, job, keptUntil });
        vars[`${stage.name}.job`] = job;
        lastJob = job;
      } else {
        answer = (await create(stage)).answer;
      }
      const cost = op.answer?.cost ? costOf(extractPath(answer, op.answer.cost.path)) : null;
      // each job's cost once (an immediate stage counts as its own)
      if (cost !== null) costs.set(job ?? `stage:${stage.name}`, cost);
      const named: unknown = op.answer?.model ? extractPath(answer, op.answer.model) : undefined;
      if (typeof named === 'string' && named) model = cleanText(named, keys.redact, 200);
      if (stage.stop) {
        const stop = stage.stop;
        // on a word at one path, or unless every path holds exactly its value (a missing field ends it too)
        let why: string | null = null;
        if (stop.needs) {
          for (const [at, want] of Object.entries(stop.needs)) {
            const said: unknown = extractPath(answer, at);
            if (said === want) continue;
            why = `${at} is ${said === undefined || said === null ? 'missing' : cleanText(typeof said === 'object' ? JSON.stringify(said) : String(said), keys.redact, 64)}, not ${String(want)}`;
            break;
          }
        } else if (stop.path && stop.values) {
          const said: unknown = extractPath(answer, stop.path);
          if (said !== undefined && said !== null && stop.values.includes(String(said))) why = `${stop.path} is ${cleanText(String(said), keys.redact, 64)}`;
        }
        if (why !== null) {
          throw opError('job-stopped', `${label}: ${stop.words} (the ${stage.name} stage's ${why}), so the next stage was not started`, {
            stage: stage.name, job, billed: cost === null ? null : cost > 0, fix: 'the attempt ends here: change the input and start again',
          });
        }
      }
      last = answer;
    }

    // 4. The outputs, from the last answer: never more than asked.
    const files: OperationFile[] = [];
    const short: OperationResult['short'] = [];
    for (const output of op.outputs) {
      const counted = op.count && output.list ? values[op.count] ?? options.find((o) => o.name === op.count)?.default : undefined;
      const asked = typeof counted === 'number' && Number.isInteger(counted) && counted > 0 ? counted : null;
      const most = output.list ? (asked ?? MAX_LIST_FILES) : 1;
      const found = op.download.filter((d) => d.output === output.name).flatMap((d) => pathValues(last, d.from).map((value) => ({ d, value })));
      if (!found.length) {
        if (output.optional) continue;
        throw opError('operation-answer', `${label}: the last answer holds no ${output.name} at ${op.download.filter((d) => d.output === output.name).map((d) => d.from).join(' or ')}`, { fix: "check the card's download against the provider's API reference; the job's result may still be there" });
      }
      if (found.length > most) notices.push(`the answer held ${found.length} ${output.name} files; ${found.length - most} more than asked were not fetched`);
      if (asked !== null && found.length < asked) short.push({ output: output.name, asked, got: found.length });
      const taken = found.slice(0, most);
      for (const [n, { d, value }] of taken.entries()) {
        const file = path.join(run.outDir, `${output.name}${output.list ? `-${n + 1}` : ''}.${d.ext}`);
        if (d.as === 'url') {
          // a link is fetched only from the card's download hosts (no key goes there): never an API host
          if (typeof value !== 'string' || !hostAllowed(value, card.auth?.downloadHosts)) {
            // the host the link names (where a link names one), said so the card can be given it; the job was made and billed
            const host = typeof value === 'string' ? hostOf(value) : null;
            throw opError('host-not-allowed', `${label}: the answer's ${output.name} link is ${host !== null ? `on ${host}, which is ` : ''}not on the card's download hosts, so it was not fetched`, { fix: `the card needs the host in auth.downloadHosts (an approval covers it)`, ...(host !== null ? { host } : {}), ...(lastJob ? { job: lastJob, billed: true } : {}) });
          }
          const res = await broker({ method: 'GET', url: value, out: file, timeout: longestMs, ...(lastJob ? { ledger: { taskId: lastJob } } : {}) });
          const got = typeof res.file === 'string' ? res.file : file;
          files.push({ output: output.name, file: got, bytes: statSync(got).size });
          continue;
        }
        const bytes = decodeInline(value, d.as);
        if (!bytes) throw opError('operation-answer', `${label}: the answer's ${output.name} at ${d.from} is not ${d.as === 'base64' ? 'bare base64' : 'a base64 data URI'}`);
        if (keys.holdsKey(bytes)) throw opError('secret-in-response', `${label}: the answer's ${output.name} holds the key, so nothing was written`, { fix: "the provider echoed the key: ask the user to rotate it and report it to the provider" });
        const magic = MAGIC[output.kind];
        if (magic && !magic.some((is) => is(bytes))) throw opError('operation-answer', `${label}: the answer's ${output.name} is not a ${output.kind} file by its first bytes`);
        // written beside, then renamed into place: a half-written or refused file never stands at the name
        guard.write(file);
        mkdirSync(path.dirname(file), { recursive: true });
        const part = `${file}.part`;
        writeFileSync(part, bytes);
        renameSync(part, file);
        files.push({ output: output.name, file, bytes: bytes.length });
      }
    }
    return { files, cost: costNow(), model, jobs, uploads, notices, short, answers: answersDir };
  }
}
