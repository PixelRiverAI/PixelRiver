// The events of a run's log and their rules, as data the store checks before it writes a line and again when it reads
// one back (a line that does not fit its type's rules is `log-damaged`). Every line carries `{ n, at, type, prev }`
// (receipts.mts writes them); the rest is the type's own fields, each held to its shape.
//
// A one-step receipt (kind `step`) holds `step-started` (its resolved options, and `asked`: the names of those the
// person gave, absent on a receipt from before), `step-finished` and `sealed { state: 'done' }`, and nothing else.
//
// A recipe run (kind `recipe`) holds only the types below, each with exactly the fields its rule names; every step and
// result it names is one of the pinned recipe's:
//   step-started   { step, attempt, cause, kind, stepType, variant?, who, options, inputs, choice? }: appended before
//                  the step runs, the options as asked; `stepType` is null for agent work and only for it; `cause` is a
//                  label for people, never read for state; `choice` the choice file a re-roll's attempt folds
//   step-finished  { step, attempt, outcome, outputs, resolved?, measured?, provider, cost, details, error?, startedAt,
//                  finishedAt, notes }: `resolved` the whole option object as the command used it (a reader takes it,
//                  else the started options); `error` { code, message, measured? }, `measured` what a refusal
//                  measured (RefusalMeasure); outcomes `done | failed | unclear` (tool, agent) and `pass | fail |
//                  failed` (check)
//   call-started   { step, attempt, call, token? }: before a paid attempt sends anything; `token` the hash of the
//                  secret its worker keeps in memory and writes into the attempt's result (stepper.mts); a worker
//                  that takes up a service attempt's job again writes one more, with its own token
//   job            { step, attempt, stage, job, operation, keptUntil, attached? }: a job a service step's operation
//                  made at the provider, written as soon as its create answered and before its first poll (the line's
//                  `at` is when it was made): the stage, the provider's id for it, the operation's reference and until
//                  when the provider keeps its result (ISO time, or null); `attached` when a person or an agent
//                  named it by its id for an attempt whose create answer was lost (recipe advance --attach)
//   create-sent    { step, attempt, stage }: a service step's create may be out (written before it is sent, after its
//                  uploads): one with no `job` line after it was sent and its answer never logged; a service attempt
//                  with neither line sent no create, so it may run again
//   handed         { step, to: 'agent' | 'person', what }
//   picked         { step, take: { step, attempt, output, index?, run? }, by, why?, via, choice? }
//   approved       { result, take, by, rule?, why?, via, out?, replace?, choice? }
//   set-aside      { result, take, by, rule?, why?, via, choice? }: `take` the result's current take when the verdict
//                  was given, so it counts only while that take is still the result's; an approval's `out` the project
//                  path it ships to and `replace` (true) that a file there may be retired
//   out            { result, path, replace?, choice? }: the path a result ships to, given after the run was made
//   choice-ignored { choice, why }
//   step-reused    { step, from: { run, step, attempt }, outputs }: each output as a step-finished output plus `run`,
//                  the run that holds its kept copy, and `attempt`, the attempt that made it there (else from.attempt);
//                  `provider` (with its licence) of the step that made its takes, or of the step they were made from;
//                  `records` the reused step's own record, one per attempt whose takes it carries: { attempt, who,
//                  options, resolved?, provider?, outcome, cost, details, notes, startedAt, finishedAt } (`provider`: what
//                  ran that attempt itself, null when it called no service), so the line is whole in itself
//   pick-reused    { step, take, from: { run, step }, by?, via?, why? }: the take as picked there, a step-finished output
//                  plus `step`, `attempt` and `run`; who picked it there, how and why
//   submitted      { step, files: [{ name, index?, path, hash, bytes }], choice? }
//   shipped        { result, part?, path, hash }: `path` project-relative; `part` the output of a result's part
//                  (shipped before the result's main file, whose line has no part)
//   cancelled      { why, choice?, supersededBy? }               sealed { state }: `supersededBy` the fork whose
//                  approved result closed it (a parent closed as superseded, never as failed)
import { isInt, isRecord } from '../guards.mts';

/** A run id: `<UTC yyyymmddthhmmssmmmz>-<6 hex>`, all lower case. */
export const RUN_ID_RE = /^\d{8}t\d{9}z-[0-9a-f]{6}$/;
/** A content hash. */
export const HASH_RE = /^sha256:[0-9a-f]{64}$/;
/** A name a recipe gives an input, an output, a result or a port, and a file of the run is named by. */
export const PLAIN_NAME_RE = /^[a-z][A-Za-z0-9-]{0,39}$/;
/** A step id. */
export const STEP_ID_RE = /^[a-z][a-z0-9-]{0,31}$/;
/** An error code a step's finish names. */
export const ERROR_CODE_RE = /^[a-z0-9][a-z0-9.-]{0,63}$/;
/** A choice file's name. */
export const CHOICE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
/** The states a seal may name: a one-step receipt is sealed `done`; a recipe run `approved`, `set-aside`, `done` (ended by its stop-at step) or `cancelled`. */
export const SEAL_STATES: readonly string[] = Object.freeze(['done', 'approved', 'set-aside', 'cancelled']);
/** Who ran a step. */
export const WHO: readonly string[] = Object.freeze(['cli', 'agent', 'person']);
/** Why an attempt was started: a label for people. */
export const CAUSES = Object.freeze(['first', 'take', 'retry', 'reroll', 'resend'] as const);
export type Cause = (typeof CAUSES)[number];
/** What a step attempt ran: a step type (`tool`, `check`) or the agent's work. */
export type AttemptKind = 'tool' | 'check' | 'agent';
export const OUTCOMES = Object.freeze(['done', 'failed', 'unclear', 'pass', 'fail'] as const);
export type Outcome = (typeof OUTCOMES)[number];
/** Who picks a take, and who approves or sets aside a result. */
export const PICKERS: readonly string[] = Object.freeze(['person', 'agent', 'stand-in', 'only-take']);
export const APPROVERS: readonly string[] = Object.freeze(['person', 'agent', 'stand-in']);
export const VIA: readonly string[] = Object.freeze(['home', 'cli']);
/** Every type a recipe run's log may hold. */
export const RECIPE_EVENT_TYPES: readonly string[] = Object.freeze([
  'step-started', 'step-finished', 'call-started', 'handed', 'picked', 'approved', 'set-aside', 'choice-ignored',
  'step-reused', 'pick-reused', 'submitted', 'shipped', 'cancelled', 'sealed', 'out', 'job', 'create-sent', 'job-held',
]);
/**
 * Why a worker left a logged provider job open (`job-held`): its time limit passed, the card is not approved now, the
 * result link is on a host the card does not list, the provider does not know the job (now), or a look at it failed.
 */
export const JOB_HELD_CODES: readonly string[] = Object.freeze(['time-limit', 'card-not-approved', 'host-not-listed', 'job-unknown', 'look-failed']);
/** A host name as a result link names it. */
export const HOST_RE = /^[A-Za-z0-9.-]{1,253}(?::\d{1,5})?$/;
/** A provider's job id as a run logs it (services/operations.mts takes no other). */
export const JOB_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
/** A stage of an operation, by its name on the card. */
const STAGE_RE = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
/** An operation's reference: `<capability id>:<operation name>`. */
const OPERATION_RE = /^[a-z0-9][a-z0-9-]{0,62}\.[a-z0-9][a-z0-9._-]*:[a-z][a-z0-9-]{0,40}$/;
/** The types only a store function writes to a recipe run (each checks it against the run): never appended raw. */
export const STORE_ONLY_TYPES: readonly string[] = Object.freeze(['step-started', 'step-finished', 'picked', 'approved', 'set-aside']);
/**
 * The fields of free text an event may carry: they pass the store's guard as details and notes do (`message`: what the
 * error that held a job said, a `job-held` line's).
 */
export const FREE_TEXT: readonly string[] = Object.freeze(['why', 'what', 'rule', 'message']);

/** One take: the file an attempt made for one output (`index` for a member of a list output; `run` when another run holds it). */
export type TakeRef = { step: string; attempt: number; output: string; index?: number; run?: string };
/** One line of events.jsonl: its number, time, type, the type's fields and the hash of the line before. */
export type RunEvent = { n: number; at: string; type: string; prev: string; [field: string]: unknown };
/** The names a recipe run's events may use: the pinned recipe's steps and results. */
export type RunNames = { steps: ReadonlySet<string>; results: ReadonlySet<string> };

const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isCount = (v: unknown) => isInt(v) && v >= 0;
const isAttempt = (v: unknown) => isInt(v) && v >= 1;
const oneOf = (list: readonly string[], v: unknown) => typeof v === 'string' && list.includes(v);
const optionalStr = (v: unknown) => v === undefined || typeof v === 'string';
const onlyKeys = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).every((k) => keys.includes(k));
/**
 * What a refusal measured, as data beside its sentence (a step-finished `error.measured`): the clean's size refusals say
 * the art's size in art pixels (`art`), the size asked (`asked`) and the picture's own size (`canvas`); the frames step's
 * say the frames found against those asked (`frames`), the largest pose in art pixels (`pose`) and the frame it must fit
 * (`frame`). Each a pair of whole numbers (width, height) or counts; only what was measured is there.
 */
export type RefusalMeasure = { art?: [number, number]; asked?: [number, number]; canvas?: [number, number]; frames?: { found: number; asked: number }; pose?: [number, number]; frame?: [number, number] };
const REFUSAL_PAIRS: readonly string[] = ['art', 'asked', 'canvas', 'pose', 'frame'];
const isPair = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every((x) => isInt(x) && x >= 0);
/** Whether a value is a refusal's measure (RefusalMeasure): at least one known field, each of its shape, and no other. */
export function isRefusalMeasure(v: unknown): v is RefusalMeasure {
  if (!isRecord(v) || !Object.keys(v).length || !onlyKeys(v, [...REFUSAL_PAIRS, 'frames'])) return false;
  const f = v.frames;
  return REFUSAL_PAIRS.every((k) => v[k] === undefined || isPair(v[k])) && (f === undefined || (isRecord(f) && onlyKeys(f, ['found', 'asked']) && isCount(f.found) && isCount(f.asked)));
}

/** A refusal's measure in words, numbers first: "art 26x37, asked 32x32, canvas 1024x1024", "frames 4 found of 6 asked". */
export function refusalWords(m: RefusalMeasure): string {
  const p = (v: readonly number[]) => `${v[0]}x${v[1]}`;
  return [m.art && `art ${p(m.art)}`, m.pose && `largest pose ${p(m.pose)}`, m.asked && `asked ${p(m.asked)}`, m.frame && `frame ${p(m.frame)}`, m.canvas && `canvas ${p(m.canvas)}`, m.frames && `frames ${m.frames.found} found of ${m.frames.asked} asked`].filter(Boolean).join(', ');
}

/** A path as a receipt names a file in the game: project-relative, forward slashes, no `.` or `..` part. */
export function isProjectPath(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && !v.includes('\\') && !v.startsWith('/') && !/^[A-Za-z]:/.test(v) && v.split('/').every((s) => s !== '' && s !== '.' && s !== '..');
}

/** A take named by an event: its step, attempt, output and index, and the run that holds it when another one does. */
export function isTakeRef(v: unknown, names: RunNames | null = null): v is TakeRef {
  return isRecord(v) && onlyKeys(v, ['step', 'attempt', 'output', 'index', 'run']) && typeof v.step === 'string' && STEP_ID_RE.test(v.step) && (!names || names.steps.has(v.step))
    && isAttempt(v.attempt) && typeof v.output === 'string' && PLAIN_NAME_RE.test(v.output) && (v.index === undefined || isAttempt(v.index))
    && (v.run === undefined || (typeof v.run === 'string' && RUN_ID_RE.test(v.run)));
}

/** An input or output entry of a step event: its structural fields of the right types. */
export function isFileEntry(e: unknown, output: boolean): boolean {
  return isRecord(e) && typeof e.name === 'string' && (e.index === undefined || (isInt(e.index) && e.index >= 1))
    && (typeof e.path === 'string' || (e.path === null && e.outside === true && typeof e.file === 'string')) && typeof e.hash === 'string' && isCount(e.bytes)
    && (!output || (typeof e.take === 'string' && isRecord(e.facts)));
}

/**
 * A step-finished output another run holds: the output and `run` (and, for a picked one, its `step` and `attempt`; a
 * reused step's output may name the `attempt` that made it there, when its takes come from several attempts).
 */
function isReusedOutput(e: unknown, picked: boolean, names: RunNames | null): boolean {
  if (!isRecord(e) || !isFileEntry(e, true) || typeof e.run !== 'string' || !RUN_ID_RE.test(e.run) || typeof e.hash !== 'string' || !HASH_RE.test(e.hash)) return false;
  if (!picked) return e.step === undefined && (e.attempt === undefined || isAttempt(e.attempt));
  return typeof e.step === 'string' && (!names || names.steps.has(e.step)) && isAttempt(e.attempt);
}

/** One attempt's record as a reuse line carries it: its number, who ran it, its options, outcome, cost, details, notes and times. */
function isAttemptRecord(r: unknown): boolean {
  // `provider`: what ran the attempt itself (null: it called no service; absent in a record written before it was kept)
  const provider = isRecord(r) && (r.provider === undefined || r.provider === null || (isRecord(r.provider) && (r.provider.license === undefined || r.provider.license === null || isRecord(r.provider.license))));
  return isRecord(r) && onlyKeys(r, ['attempt', 'who', 'options', 'resolved', 'provider', 'outcome', 'cost', 'details', 'notes', 'startedAt', 'finishedAt']) && isAttempt(r.attempt) && oneOf(WHO, r.who) && provider
    && isRecord(r.options) && (r.resolved === undefined || isRecord(r.resolved)) && (r.outcome === null || oneOf(OUTCOMES, r.outcome)) && (r.cost === null || isRecord(r.cost))
    && (r.details === null || isRecord(r.details)) && Array.isArray(r.notes) && r.notes.every((n) => typeof n === 'string') && typeof r.startedAt === 'string' && (r.finishedAt === null || typeof r.finishedAt === 'string');
}

/** A one-step receipt's events: a step's start and finish with their fields, a seal with a valid state, nothing else. */
function oneStepProblem(ev: Record<string, unknown>): string | null {
  if (ev.type === 'sealed') return oneOf(SEAL_STATES, ev.state) ? null : 'a seal names no valid state';
  if (ev.type !== 'step-started' && ev.type !== 'step-finished') return `a one-step receipt holds no ${String(ev.type).slice(0, 40)} event`;
  if (typeof ev.step !== 'string' || !isAttempt(ev.attempt)) return `a ${ev.type} event names no step or attempt`;
  if (ev.type === 'step-started') {
    const ok = typeof ev.stepType === 'string' && oneOf(WHO, ev.who) && isRecord(ev.options) && Array.isArray(ev.inputs) && ev.inputs.every((e) => isFileEntry(e, false));
    const asked = ev.asked === undefined || (Array.isArray(ev.asked) && ev.asked.every((a) => typeof a === 'string' && isRecord(ev.options) && Object.hasOwn(ev.options, a)));
    return ok && asked ? null : 'a step-started event lacks its step type, who, options or inputs, or names an option asked that it does not hold';
  }
  const ok = typeof ev.outcome === 'string' && Array.isArray(ev.outputs) && ev.outputs.every((e) => isFileEntry(e, true))
    && (ev.provider === null || isRecord(ev.provider)) && (ev.cost === null || isRecord(ev.cost)) && (ev.details === null || isRecord(ev.details))
    && Array.isArray(ev.notes) && typeof ev.startedAt === 'string' && typeof ev.finishedAt === 'string';
  return ok ? null : 'a step-finished event lacks its outcome, outputs, provider, cost, details, notes or times';
}

/** The fields each type of a recipe run allows beyond `n`, `at`, `type` and `prev`. */
const FIELDS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'step-started': ['step', 'attempt', 'cause', 'kind', 'stepType', 'variant', 'who', 'options', 'inputs', 'choice'],
  'step-finished': ['step', 'attempt', 'outcome', 'outputs', 'resolved', 'measured', 'provider', 'cost', 'details', 'error', 'startedAt', 'finishedAt', 'notes', 'recovered'],
  'call-started': ['step', 'attempt', 'call', 'token'],
  job: ['step', 'attempt', 'stage', 'job', 'operation', 'keptUntil', 'attached'],
  'create-sent': ['step', 'attempt', 'stage'],
  'job-held': ['step', 'attempt', 'stage', 'job', 'code', 'error', 'host', 'message'],
  handed: ['step', 'to', 'what'],
  picked: ['step', 'take', 'by', 'why', 'via', 'choice'],
  approved: ['result', 'take', 'by', 'rule', 'why', 'via', 'out', 'replace', 'choice'],
  'set-aside': ['result', 'take', 'by', 'rule', 'why', 'via', 'choice'],
  'choice-ignored': ['choice', 'why'],
  'step-reused': ['step', 'from', 'outputs', 'provider', 'records'],
  'pick-reused': ['step', 'take', 'from', 'by', 'via', 'why'],
  submitted: ['step', 'files', 'choice'],
  shipped: ['result', 'part', 'path', 'hash'],
  out: ['result', 'path', 'replace', 'choice'],
  cancelled: ['why', 'choice', 'supersededBy'],
  sealed: ['state'],
});

/** Whether a step-finished outcome fits the kind of step that ran. */
export function outcomeFits(kind: AttemptKind, outcome: unknown): outcome is Outcome {
  if (kind === 'check') return outcome === 'pass' || outcome === 'fail' || outcome === 'failed';
  return outcome === 'done' || outcome === 'failed' || outcome === 'unclear';
}

/** What is wrong with a recipe run's event, by its type's rule, or null. */
function recipeProblem(ev: Record<string, unknown>, names: RunNames | null): string | null {
  const type = String(ev.type);
  const allowed = Object.hasOwn(FIELDS, type) ? FIELDS[type] : null;
  if (!allowed) return `a recipe run holds no ${type.slice(0, 40)} event`;
  const extra = Object.keys(ev).filter((k) => !['n', 'at', 'type', 'prev'].includes(k) && !allowed.includes(k));
  if (extra.length) return `a ${type} event has no field ${extra.slice(0, 3).map((k) => k.slice(0, 40)).join(', ')}`;
  const bad = (what: string) => `a ${type} event ${what}`;
  const step = typeof ev.step === 'string' && STEP_ID_RE.test(ev.step) && (!names || names.steps.has(ev.step));
  const stepAttempt = step && isAttempt(ev.attempt);
  const result = typeof ev.result === 'string' && PLAIN_NAME_RE.test(ev.result) && (!names || names.results.has(ev.result));
  const choice = ev.choice === undefined || (typeof ev.choice === 'string' && CHOICE_RE.test(ev.choice));
  const verdict = result && isTakeRef(ev.take, names) && oneOf(APPROVERS, ev.by) && optionalStr(ev.rule) && optionalStr(ev.why) && oneOf(VIA, ev.via) && choice;
  switch (type) {
    case 'step-started': {
      const kind = ev.kind === 'tool' || ev.kind === 'check' || ev.kind === 'agent' ? ev.kind : null;
      const ok = stepAttempt && kind !== null && oneOf(CAUSES, ev.cause) && (kind === 'agent' ? ev.stepType === null : isStr(ev.stepType))
        && optionalStr(ev.variant) && oneOf(WHO, ev.who) && isRecord(ev.options) && Array.isArray(ev.inputs) && ev.inputs.every((e) => isFileEntry(e, false)) && choice;
      return ok ? null : bad('lacks its step, attempt, cause, kind, step type (null only for agent work), who, options or inputs');
    }
    case 'step-finished': {
      const provider = ev.provider === null || (isRecord(ev.provider) && (ev.provider.license === undefined || ev.provider.license === null || isRecord(ev.provider.license)));
      // `measured`: what a refusal measured (RefusalMeasure); a finish written before it was kept has none
      const error = ev.error === undefined || (isRecord(ev.error) && onlyKeys(ev.error, ['code', 'message', 'measured']) && typeof ev.error.code === 'string' && ERROR_CODE_RE.test(ev.error.code) && typeof ev.error.message === 'string' && (ev.error.measured === undefined || isRefusalMeasure(ev.error.measured)));
      const ok = stepAttempt && oneOf(OUTCOMES, ev.outcome) && Array.isArray(ev.outputs) && ev.outputs.every((e) => isFileEntry(e, true))
        && (ev.resolved === undefined || isRecord(ev.resolved)) && (ev.measured === undefined || isRecord(ev.measured)) && provider
        && (ev.cost === null || isRecord(ev.cost)) && (ev.details === null || isRecord(ev.details)) && error
        && typeof ev.startedAt === 'string' && typeof ev.finishedAt === 'string' && Array.isArray(ev.notes) && ev.notes.every((x) => typeof x === 'string') && (ev.recovered === undefined || ev.recovered === true);
      return ok ? null : bad('lacks its step, attempt, outcome, outputs, provider, cost, details, notes or times, or holds one of the wrong type');
    }
    case 'call-started':
      return stepAttempt && (isStr(ev.call) || isRecord(ev.call)) && (ev.token === undefined || (typeof ev.token === 'string' && HASH_RE.test(ev.token))) ? null : bad('lacks its step, attempt or call, or names a token that is no hash');
    case 'job': {
      const kept = ev.keptUntil === null || (typeof ev.keptUntil === 'string' && Number.isFinite(Date.parse(ev.keptUntil)));
      const ok = stepAttempt && typeof ev.stage === 'string' && STAGE_RE.test(ev.stage) && typeof ev.job === 'string' && JOB_ID_RE.test(ev.job)
        && typeof ev.operation === 'string' && OPERATION_RE.test(ev.operation) && kept && (ev.attached === undefined || ev.attached === true);
      return ok ? null : bad('lacks its step, attempt, stage, job id, operation or end of keeping, or holds one of the wrong shape');
    }
    case 'create-sent':
      return stepAttempt && typeof ev.stage === 'string' && STAGE_RE.test(ev.stage) ? null : bad('lacks its step, attempt or stage');
    case 'job-held': {
      const ok = stepAttempt && typeof ev.stage === 'string' && STAGE_RE.test(ev.stage) && typeof ev.job === 'string' && JOB_ID_RE.test(ev.job) && oneOf(JOB_HELD_CODES, ev.code)
        && typeof ev.error === 'string' && ERROR_CODE_RE.test(ev.error) && (ev.host === undefined || (typeof ev.host === 'string' && HOST_RE.test(ev.host))) && optionalStr(ev.message);
      return ok ? null : bad('lacks its step, attempt, stage, job id, code or error code, or holds one of the wrong shape');
    }
    case 'handed':
      return step && (ev.to === 'agent' || ev.to === 'person') && typeof ev.what === 'string' ? null : bad('lacks its step, to or what');
    case 'picked':
      return step && isTakeRef(ev.take, names) && oneOf(PICKERS, ev.by) && optionalStr(ev.why) && oneOf(VIA, ev.via) && choice ? null : bad('lacks its step, take, by or via');
    case 'approved':
      return verdict && (ev.out === undefined || isProjectPath(ev.out)) && (ev.replace === undefined || ev.replace === true) ? null : bad('lacks its result, take, by or via, or names a path that is not project-relative');
    case 'set-aside':
      return verdict ? null : bad('lacks its result, take, by or via');
    case 'out':
      return result && isProjectPath(ev.path) && (ev.replace === undefined || ev.replace === true) && choice ? null : bad('lacks its result or a project-relative path');
    case 'choice-ignored':
      return typeof ev.choice === 'string' && CHOICE_RE.test(ev.choice) && typeof ev.why === 'string' ? null : bad('lacks its choice or why');
    case 'step-reused': {
      const f = ev.from;
      const from = isRecord(f) && onlyKeys(f, ['run', 'step', 'attempt']) && typeof f.run === 'string' && RUN_ID_RE.test(f.run) && typeof f.step === 'string' && (!names || names.steps.has(f.step)) && isAttempt(f.attempt);
      const provider = ev.provider === undefined || ev.provider === null || (isRecord(ev.provider) && (ev.provider.license === undefined || ev.provider.license === null || isRecord(ev.provider.license)));
      const records = ev.records === undefined || (Array.isArray(ev.records) && ev.records.every(isAttemptRecord));
      return step && from && provider && records && Array.isArray(ev.outputs) && ev.outputs.every((o) => isReusedOutput(o, false, names)) ? null : bad('lacks its step, the run, step and attempt it reuses, or their outputs, or holds a provider or a record of the wrong type');
    }
    case 'pick-reused': {
      const f = ev.from;
      const from = isRecord(f) && onlyKeys(f, ['run', 'step']) && typeof f.run === 'string' && RUN_ID_RE.test(f.run) && typeof f.step === 'string' && (!names || names.steps.has(f.step));
      const who = (ev.by === undefined || oneOf(PICKERS, ev.by)) && (ev.via === undefined || oneOf(VIA, ev.via)) && optionalStr(ev.why);
      return step && from && who && isReusedOutput(ev.take, true, names) ? null : bad('lacks its step, the take as picked, or the run and step it reuses, or names who picked of the wrong type');
    }
    case 'submitted': {
      const file = (e: unknown) => isRecord(e) && onlyKeys(e, ['name', 'index', 'path', 'hash', 'bytes']) && typeof e.name === 'string' && PLAIN_NAME_RE.test(e.name) && (e.index === undefined || isAttempt(e.index))
        && isProjectPath(e.path) && typeof e.hash === 'string' && HASH_RE.test(e.hash) && isCount(e.bytes);
      return step && Array.isArray(ev.files) && ev.files.every(file) && choice ? null : bad('lacks its step or files');
    }
    case 'shipped':
      return result && isProjectPath(ev.path) && typeof ev.hash === 'string' && HASH_RE.test(ev.hash) && (ev.part === undefined || (typeof ev.part === 'string' && PLAIN_NAME_RE.test(ev.part))) ? null : bad('lacks its result, a project-relative path or the hash, or names a part that is no plain name');
    case 'cancelled':
      return typeof ev.why === 'string' && choice && (ev.supersededBy === undefined || (typeof ev.supersededBy === 'string' && RUN_ID_RE.test(ev.supersededBy))) ? null : bad('lacks its why, or names no run it was superseded by');
    default:
      return oneOf(SEAL_STATES, ev.state) ? null : 'a seal names no valid state';
  }
}

/**
 * What is wrong with an event's own fields, or null. A recipe run's events follow their type's rule exactly (an unknown
 * type or field is wrong, and with `names` every step and result is the pinned recipe's); a one-step receipt's are its
 * step's start and finish and its seal; with the run's kind unknown (a damaged header) only a seal is checked.
 */
export function eventProblem(ev: Record<string, unknown>, kind: 'step' | 'recipe' | null, names: RunNames | null = null): string | null {
  if (typeof ev.type !== 'string') return 'an event names no type';
  if (kind === 'recipe') return recipeProblem(ev, names);
  if (kind === 'step') return oneStepProblem(ev);
  if (ev.type === 'sealed') return oneOf(SEAL_STATES, ev.state) ? null : 'a seal names no valid state';
  return null;
}
