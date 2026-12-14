// The stepper: it advances a recipe run while something is ready that it can do itself, holding the run's lock
// (run-lock.mts) for every line it appends. `advance` folds the choices first (choices.mts), then, while the computed
// state (run-state.mts) says the run is working:
//   - an attempt left `calling` or `started` by a worker that is gone is finished from its `result.json` when the worker
//     wrote one (its outputs are there: the paid result is kept, nothing is sent); else a paid attempt left `calling`
//     is finished `unclear` (a logged fact), never sent again by itself, and an attempt left `started` (no call was sent) is run
//     again as a new attempt with the same cause;
//   - a paid service attempt of a run whose log holds jobs (service-jobs.mts) is never `unclear` once a job is logged: a
//     gone worker, its time limit or an error that does not end the job leaves it open, and the next advance takes up
//     the same attempt (takeUpAgain): it polls the logged job again through the runner's `resume` and goes on from its
//     stage, never sending a create whose job is logged; a job that ended at the provider (failed, expired, stopped)
//     finishes it failed and billed as the provider said; an attempt that sent no create runs again whole; a create whose
//     answer was lost is sent again only under the same idempotency value where the operation declares an idempotency
//     header (at most MAX_SAME_KEY_SENDS times), and is unclear otherwise, until a job is attached by its id (`recipe
//     advance --attach`: the same attempt is taken up again, its finish replacing the unclear one) or a resend;
//   - a choose with one candidate is picked without asking (`by: 'only-take'`);
//   - a tool or check step that is ready is planned (planStep), started (`step-started` before it runs), its inputs
//     measured against what their ports need (step-inputs.mts: one that misses finishes the attempt `failed` with
//     `input-unfit` and what was measured, before anything is sent), given `call-started` first when its type is paid,
//     run by its executor (executors.mts) and finished through the store (`done` with its outputs, `pass` or `fail` with
//     what was measured, `failed` for an error before anything was sent or an output that does not keep its contract,
//     `unclear` for any other error after `call-started`, and `unclear` or `failed` for an attempt that passes its limit
//     (the executor's own for its plan, else its type's `maxSeconds`): the executor is aborted and waited for, so it ends
//     what it started (its child process) before the advance stops and its worker exits);
//   - a paid step is started only in a run whose header says its purpose (trial or production), whatever made the run;
//     an advance told not to spend (`spend: false`, the worker Home starts) starts neither a paid step nor a service step,
//     nor a step whose registered type is not marked `fromHome` (step-types.mts: local work alone);
//   - a paid call that was answered keeps every output that measures as promised and finishes `done` with those, its
//     `details.short` naming each one dropped and its measure (and what the command said was short: fewer pictures than
//     asked); nothing tops it up by itself (asking again pays again: a re-roll asks). When none measures, the attempt
//     finishes `failed` with `details.billed: true`, and the stop and status say the call was billed;
//   - a step whose retry is due runs again (`cause: 'retry'`): on an error code with the options of `retry.set` in force
//     for that attempt (null unsets one), until a check with the options of its latest attempt that finished done
//     (staleness then makes the steps on to the check ready again); retry.max is one count of extra tries for both
//     forms (takes.mts counts them). An attempt that repeats another (a resend, an interrupted attempt run again) asks
//     what that one asked;
//   - each input is hashed before the step reads it: a kept take or input whose hash is not the recorded one fails the
//     attempt (`take-changed`, naming the file) before anything runs;
//   - agent work that is the agent's turn, and a pick, get `handed` (once per turn) and the advance stops with what the agent
//     must do (agentWork); its files come back as a submit choice (choices.mts), which only the store turns into takes;
//   - a run with a stop-at step whose steps are done is sealed `done`, no approval asked;
//   - an approved result with a path is shipped, and a run whose results are all shipped or set aside is sealed
//     `approved` (or `set-aside`) and finished: its records written and its receipt committed (shipping.mts); a run
//     sealed `approved` whose records or committed receipt a kill left undone is finished at the start of an advance.
//   The work folder `runs/<id>/work/<step>-<n>/` is made before `call-started`. When the executor returns, its whole
//   finish is written to `result.json` there (atomically) before `step-finished`; the folder is removed only once the
//   finish is in the log and no file of it is left unkept (a failed or unclear attempt's files stay, and its finish
//   names the folder). An executor from PIXELRIVER_TEST_EXECUTORS marks every finish `details.testExecutor: true`.
//   A paid attempt's result is tied to the worker that sent its call: before `call-started` the worker makes a random
//   secret it keeps in memory only, and the line names its hash (`token: sha256:<hex>`); the worker writes the secret
//   into `result.json`. A result is used (to finish an attempt, or to recover one finished unclear) only when the hash of
//   its secret is that attempt's token: one with no secret, or another, was not written by that worker and is ignored
//   (lateResults says so, and status shows it); an attempt whose `call-started` names no token is never recovered.
// It stops when nothing is ready, and says why (`stopped`): the run waits on someone (a result that cannot ship yet
// included), is finished, sealed or stuck, or a ready step has no executor. Between steps it folds the choices
// that arrived meanwhile (a re-roll's or a resend's attempt is run as the attempt that folds it), so a cancel asked
// during a paid call takes effect when that call returns. An unclear attempt is sent again only by a resend choice.
//
// planStep is pure: from the header, the run's model and the step, the attempt's resolved inputs (stepInputs) and its
// option values (the recipe's `with` under the header's options in force, then a due retry's `set`; `$input.<name>` an
// input's value; `{ text: prompts/<file> }` the pinned prompt with each `{{name}}` filled from the inputs; the type's
// `count` option from `takes`).
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { field, isRecord } from '../guards.mts';
import { CliError } from '../output.mts';
import { toPosix } from '../paths.mts';
import { writeJsonAtomic } from '../services/ledger.mts';
import { parseRef, promisedValue } from './check.mts';
import { CUSTOM_RECIPE, fillPromptText, inputValue } from './recipe-file.mts';
import { agentPicker, foldChoices, isLockLost, rerollTakes, runNow, runSubmission, submittedFileOf, submittedHow } from './choices.mts';
import { finishShipped, shipAll } from './shipping.mts';
import type { Folded, RunNow } from './choices.mts';
import { isServiceContract } from './contracts.mts';
import { executorKey, isTestExecutor, SERVICE_EXECUTOR } from './executors.mts';
import type { Executor, ExecutorTable, StepPlan } from './executors.mts';
import { appendEvent, finishStep, measureOutput, recordPick, RUNS_DIR, sealRun, startStep } from './receipts.mts';
import type { FinishStepSpec, RunLock, StepFile } from './receipts.mts';
import { ERROR_CODE_RE, HOST_RE, isRefusalMeasure } from './run-events.mts';
import type { Cause, RefusalMeasure } from './run-events.mts';
import { own, pinnedRecipe, RUN_SCHEMA } from './run-header.mts';
import { heldCode, heldMessage, heldOf, heldWords, jobState, MAX_SAME_KEY_SENDS, pinOf, sendsSinceJob } from './service-jobs.mts';
import type { JobResume } from './service-jobs.mts';
import type { RecipeRunHeader } from './run-header.mts';
import type { RunStatus, RunView, WaitsOn } from './run-state.mts';
import { inputsNow, isKept, keptPath, stepInputs, stepJobs, takeRef, unfitInputs, unfitWords } from './step-inputs.mts';
import { stepType } from './step-types.mts';
import type { FactValue } from './step-types.mts';
import type { AgentOutput } from './recipe-file.mts';
import { candidatesOf, checkName, madeBy, MAX_SUBMISSIONS, submissionsLeft, takesOf } from './takes.mts';
import type { Attempt, RunModel, Take } from './takes.mts';

/** Why an advance stopped: the run's own state, or what this version cannot do for it yet. */
export type StopWhy = 'waiting' | 'finished' | 'sealed' | 'cancelled' | 'stuck' | 'no-executor' | 'damaged' | 'limit' | 'timeout' | 'worker-failed' | 'job-open';
export type Stop = { why: StopWhy; step: string | null; message: string };
export type Ran = { step: string; attempt: number; outcome: string; cause: Cause };
export type AdvanceResult = {
  run: string; status: RunStatus | null; waitsOn: WaitsOn; sealed: string | null;
  /**
   * The attempts run, the picks made by the stepper, the attempts a gone worker left finished from their result.json
   * (`recovered`) or as unclear, the choices folded.
   */
  ran: Ran[]; picked: string[]; recovered: Array<{ step: string; attempt: number; outcome: string }>; unclear: Array<{ step: string; attempt: number }>; folded: Folded[];
  /** The agent steps handed to the agent by this advance. */
  handed: string[];
  /** The results shipped by this advance (each with its path), the records written, what shipping said. */
  shipped: Array<{ result: string; path: string }>; records: string[]; notes: string[];
  /** The agent work the run waits on, when it does. */
  agent: AgentWork | null;
  stopped: Stop;
};
export type AdvanceOpts = {
  executors: ExecutorTable; lock: RunLock;
  /** Each line of what happens, for the worker's log. */
  log?: (line: string) => void;
  /** The most attempts one advance runs (a guard against a loop). */
  maxSteps?: number;
  /** The environment the game's pick rule is read with when a choice is folded. */
  env?: Readonly<Record<string, string | undefined>>;
  /**
   * false: no attempt of a step that can spend, of a service step, or of a step whose registered type is not marked
   * `fromHome` (local work alone) is started (the advance stops before it, having sent and logged nothing for it): the
   * worker Home starts (worker.mts homeFinishBlock, which requires the same mark).
   */
  spend?: boolean;
};
/**
 * What the stepper does next: pick a choose's only take, run a step, hand agent work over, seal a stop-at run, ship
 * (approved results, and the seal once every result is shipped or set aside), or stop.
 */
export type NextAction = { kind: 'pick'; step: string; take: Take } | { kind: 'run'; step: string } | { kind: 'hand'; step: string } | { kind: 'seal'; state: 'done' } | { kind: 'ship' } | { kind: 'stop'; stop: Stop };

const runDirOf = (root: string, run: string) => path.join(root, RUNS_DIR, run);

/** What the run waits on, in a sentence. */
export function waitsOnWords(w: WaitsOn): string {
  if (w === null) return 'nothing';
  switch (w.kind) {
    case 'pick': return `a pick among the takes of step ${w.step}`;
    case 'agent': return `agent work at step ${w.step}`;
    case 'unclear': return `a word on step ${w.step}, whose paid call may have been billed and never answered`;
    case 'failed': return w.holds?.length ? `a word on ${checkName(w.step)}, which failed on what step ${w.holds.join(', ')} ${w.holds.length === 1 ? 'is' : 'are'} made from: ${w.holds.length === 1 ? 'it can' : 'they can'} spend, so ${w.holds.length === 1 ? 'it does' : 'they do'} not start while it stands` : `a word on step ${w.step}, which failed`;
    case 'approval': return `approval of result ${w.result}${w.checkFailed ? ` (${checkName(w.check ?? '')} failed on it: only the person may approve it)` : ''}`;
    default: return `a path in the game for result ${w.result}`;
  }
}

/**
 * Whether agent work is owed a `handed` line: none names the step since its turn began (its newest attempt, or the
 * newest work of a step it reads).
 */
export function handOwed(model: RunModel, step: string): boolean {
  const m = model.steps.get(step);
  if (!m) return false;
  let since = 0;
  const mark = (n: number | undefined) => {
    if (n !== undefined && n > since) since = n;
  };
  for (const d of m.ancestors) {
    const dm = model.steps.get(d);
    if (!dm) continue;
    mark(dm.reused?.n);
    mark(dm.pickReused?.n);
    for (const p of dm.picks) mark(p.n);
    for (const a of dm.attempts) mark(a.finished?.n ?? a.started.n);
  }
  for (const a of m.attempts) mark(a.finished?.n ?? a.started.n);
  return !model.events.some((e) => e.type === 'handed' && e.step === step && e.n > since);
}

/**
 * The next thing the stepper does on a run, from its state alone: seal a run whose stop-at step is done, pick a
 * choose's only candidate, run a ready step (a retry due included), hand agent work or a pick over once, or stop and say why. A
 * ready step whose type has no executor, agent work handed and an approval stop it (`no-executor`, `waiting`); an
 * approved result with a path, or a run whose results are all shipped or set aside, is shipping's (`ship`).
 */
export function nextAction(view: RunView, model: RunModel, executors: ExecutorTable): NextAction {
  const stop = (why: StopWhy, step: string | null, message: string): NextAction => ({ kind: 'stop', stop: { why, step, message } });
  if (view.sealed !== null) return stop('sealed', null, `the run is sealed ${view.sealed}`);
  if (view.cancelled || view.status === 'cancelled') return stop('cancelled', null, 'the run was cancelled');
  if (view.status === 'finished' && model.header.stopAt !== null) return { kind: 'seal', state: 'done' };
  for (const id of view.next) {
    const m = model.steps.get(id);
    if (!m) continue;
    if (m.kind === 'choose') {
      const c = candidatesOf(model, id);
      if (c.length === 1) return { kind: 'pick', step: id, take: c[0] };
      continue;
    }
    const type = m.body && (m.body.kind === 'tool' || m.body.kind === 'check' || m.body.kind === 'service') ? m.body.type : null;
    if (type === null) return stop('stuck', id, `step ${id} has no step type to run`);
    if (!Object.hasOwn(executors, m.body?.kind === 'service' ? SERVICE_EXECUTOR : type)) return stop('no-executor', id, `step ${id} runs ${type}, a step type this version of PixelRiver cannot run yet`);
    return { kind: 'run', step: id };
  }
  if (view.ship.length) return { kind: 'ship' };
  if (view.status === 'finished' && model.header.stopAt === null && view.results.length && view.results.every((r) => r.shipped || r.setAside)) return { kind: 'ship' };
  const running = view.steps.find((s) => s.state === 'started' || s.state === 'calling');
  if (running) {
    // a service attempt whose provider job is logged: the job is polled again, never made again
    const a = model.steps.get(running.id)?.attempts.filter((x) => !x.stale).at(-1);
    const st = running.state === 'calling' && a && model.header.schema === RUN_SCHEMA && model.steps.get(running.id)?.body?.kind === 'service' ? jobState(a) : null;
    // the job its last worker left open, and why (its time limit, a card not approved, a host the card does not list)
    const h = st?.at === 'job' && a ? heldOf(a) : null;
    if (h && st?.at === 'job') {
      const words = heldWords(h, pinOf(model, running.id)?.card ?? '', model.header.id, running.id, st.resume.keptUntil, a?.jobs.at(-1)?.attached === true);
      return stop('stuck', running.id, `step ${running.id} waits at the provider: ${words.why}; next: ${words.next}`);
    }
    const how = st?.at === 'job' ? `its job ${st.resume.job} at the provider is polled again and collected, never made again`
      : running.state === 'calling' ? 'a call that never answered is recorded as possibly billed, and never sent again by itself' : 'nothing was sent, so it runs again';
    return stop('stuck', running.id, `step ${running.id} was ${running.state === 'calling' ? 'out on its paid call' : 'running'} and no worker runs it now: pixelriver recipe advance picks it up (${how})`);
  }
  if (view.status === 'waiting' && (view.waitsOn?.kind === 'agent' || view.waitsOn?.kind === 'pick') && handOwed(model, view.waitsOn.step)) return { kind: 'hand', step: view.waitsOn.step };
  if (view.status === 'waiting') {
    const billed = view.waitsOn?.kind === 'failed' ? billedWords(model, view.waitsOn.step) : null;
    return stop('waiting', view.waitsOn && 'step' in view.waitsOn ? view.waitsOn.step : null, `the run waits on ${waitsOnWords(view.waitsOn)}${billed ? ` (${billed})` : ''}`);
  }
  if (view.status === 'finished') return stop('finished', null, 'every step is done');
  const why = view.stuck.map((s) => `${s.step}: ${s.why}`).join('; ');
  return stop('stuck', view.stuck[0]?.step ?? null, `the run cannot go on${why ? ` (${why})` : ''}`);
}

/**
 * When a step's latest attempt was a paid call that was answered and billed but kept nothing (no output measured as
 * promised), the words that say so and what asks again; else null.
 */
export function billedWords(model: RunModel, step: string): string | null {
  const a = model.steps.get(step)?.attempts.filter((x) => !x.stale).at(-1);
  if (field(a?.finished?.details, 'billed') !== true) return null;
  return `its paid call was billed and nothing it made measured as promised: pixelriver recipe reroll asks again, and pays again`;
}

/**
 * A pinned prompt file's text with each `{{name}}` filled from the inputs, an input not given by its default (a file
 * input: nothing); a line whose placeholder names an optional input that was not given and has no default is left out
 * whole. Null when the run pins no such file.
 */
export function fillPrompt(header: RecipeRunHeader, file: string): string | null {
  const text = own(header.recipe.files, file);
  if (text === undefined) return null;
  const recipe = pinnedRecipe(header.recipe);
  const optional = new Set((recipe?.inputs ?? []).filter((i) => i.optional).map((i) => i.name));
  const absent = (name: string) => optional.has(name) && inputValue(recipe, header.inputs, name) === undefined;
  return fillPromptText(text, absent, (name) => {
    const given = inputValue(recipe, header.inputs, name);
    if (given === undefined || isKept(given)) return '';
    return typeof given === 'string' ? given : JSON.stringify(given);
  });
}

/** An option value with its references filled in: an input's value, a prompt file's text with its placeholders; undefined when it names an input not given. */
function optionValue(root: string, header: RecipeRunHeader, v: unknown): unknown {
  if (typeof v === 'string' && v.startsWith('$input.')) {
    const r = parseRef(v);
    const given = r?.kind === 'input' ? inputValue(pinnedRecipe(header.recipe), header.inputs, r.name) : undefined;
    return isKept(given) ? keptPath(root, header.id, given.kept) : given;
  }
  if (isRecord(v) && Object.keys(v).length === 1 && typeof v.text === 'string') return fillPrompt(header, v.text) ?? undefined;
  return v;
}

/**
 * A step's options as the run gives them now: its `with`, the run's own options for it, then `set` (null unsets one),
 * references filled in; an option that comes to nothing is left out.
 */
export function optionsNow(root: string, header: RecipeRunHeader, given: Readonly<Record<string, unknown>> | undefined, step: string, set: Readonly<Record<string, unknown>> | null = null): Record<string, unknown> {
  const written: Record<string, unknown> = { ...given, ...(own(header.options, step) ?? {}), ...(set ?? {}) };
  const fresh: Record<string, unknown> = {};
  for (const [name, v] of Object.entries(written)) {
    const value = optionValue(root, header, v);
    if (value !== undefined && value !== null) fresh[name] = value;
  }
  return fresh;
}

/** The `set` of a step's retry when its attempt now is a retry on an error code (its latest attempt failed with one of `on`), else null. */
export function retrySet(model: RunModel, step: string): Record<string, unknown> | null {
  const m = model.steps.get(step);
  const retry = m?.body?.retry;
  const latest = m?.attempts.filter((a) => !a.stale).at(-1);
  if (!m?.retryDue || !retry?.on || !retry.set || latest?.outcome !== 'failed') return null;
  const code = field(latest.finished?.error, 'code');
  return typeof code === 'string' && retry.on.includes(code) ? retry.set : null;
}

/**
 * The plan of one attempt of a ready tool or check step: its resolved inputs and option values. A problem (a step that
 * is no tool or check, a required port that does not resolve) comes back as one; nothing is read from disk.
 * @param root the project root, absolute
 * @param opts `reroll`: a re-roll asks the type's count option for one take more beside the candidates that stand, or
 * for all it owes when none stands (rerollTakes); `repeat`: the attempt this one repeats (a resend of an unclear
 * attempt, an interrupted attempt run again), whose options as asked it uses, a retry's `set` included. A retry until a
 * check repeats the step's latest attempt that finished done.
 */
export function planStep(root: string, header: RecipeRunHeader, model: RunModel, step: string, cause: Cause, { reroll = false, repeat = null }: { reroll?: boolean; repeat?: number | null } = {}): { plan: StepPlan } | { problem: string } {
  const m = model.steps.get(step);
  const body = m?.body;
  if (!m || !body || (body.kind !== 'tool' && body.kind !== 'check' && body.kind !== 'service') || body.type === null || !m.contract) return { problem: `step ${step} is no tool, check or service step this run can plan` };
  const contract = m.contract;
  // a service step runs the operation its run pinned, and its job inputs send the jobs earlier service steps made
  const service = body.kind === 'service' ? (isServiceContract(contract) ? contract.service : null) : undefined;
  if (service === null) return { problem: `step ${step}'s operation ${body.type} is not pinned whole in the run` };
  const jobs = service ? stepJobs(model, step) : null;
  if (jobs && 'problem' in jobs) return jobs;
  const got = stepInputs(root, header, model, step);
  if ('problem' in got) return got;
  const inputs = got.inputs;
  // the options in force, then a due retry's `set` on an error code (null unsets an option)
  const set = cause === 'retry' ? retrySet(model, step) : null;
  const fresh = optionsNow(root, header, body.with, step, set);
  // an attempt that repeats another asks what that one asked (its started options); a path or URL option, which the
  // receipt keeps project-relative or without its query, is filled in afresh
  const live = m.attempts.filter((a) => !a.stale);
  const base = repeat !== null ? m.attempts.find((a) => a.attempt === repeat)
    : cause === 'retry' && set === null && m.retryDue ? live.filter((a) => a.outcome === 'done' || a.outcome === 'pass' || a.outcome === 'fail').at(-1) : undefined;
  const asked = base && isRecord(base.started.options) ? base.started.options : null;
  const options: Record<string, unknown> = asked ? { ...asked } : fresh;
  if (asked) {
    for (const o of contract.options) {
      if (o.type !== 'path' && o.type !== 'url') continue;
      if (fresh[o.name] === undefined) delete options[o.name];
      else options[o.name] = fresh[o.name];
    }
  }
  if (body.takes !== null && contract.count !== undefined) {
    const have = takesOf(model, step, contract.outputs[0]?.name ?? '').length;
    // a resend asks for what the step still owes, as a further take does
    options[contract.count] = reroll ? rerollTakes(model, step) : Math.max(1, body.takes - (cause === 'take' || cause === 'resend' ? have : 0));
  }
  // a service step's attempt is a tool's to the log (it makes its outputs)
  return { plan: { run: header.id, step, kind: body.kind === 'check' ? 'check' : 'tool', stepType: body.type, variant: m.variant, cause, paid: contract.paid === true, inputs, options, ...(service ? { service, jobs: jobs && 'jobs' in jobs ? jobs.jobs : {} } : {}) } };
}

/** An error's code as a step's finish names it (a CliError's own code, else the error's `code`), within the code pattern. */
function errorCodeOf(err: unknown): string {
  const raw = field(field(field(err, 'details'), 'error'), 'code') ?? field(err, 'code');
  const code = typeof raw === 'string' ? raw.toLowerCase().replace(/[^a-z0-9.-]+/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 64) : '';
  return ERROR_CODE_RE.test(code) ? code : 'step-error';
}
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 2000);

const textList = (v: unknown): string[] | undefined => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? v : undefined);
const recordOr = (v: unknown): Record<string, unknown> | undefined => (isRecord(v) ? v : undefined);

/** An executor's result as the store takes it, or why it is none. */
function resultSpec(r: unknown, kind: 'tool' | 'check'): { spec: Omit<FinishStepSpec, 'step' | 'attempt'> } | { problem: string } {
  if (!isRecord(r)) return { problem: 'the executor returned no result object' };
  const common = { ...(recordOr(r.resolved) ? { resolved: recordOr(r.resolved) } : {}), ...(isRecord(r.details) ? { details: r.details } : {}), ...(textList(r.notes) ? { notes: textList(r.notes) } : {}) };
  if (kind === 'check') {
    if ((r.outcome !== 'pass' && r.outcome !== 'fail') || !isRecord(r.measured)) return { problem: 'a check\'s executor returns pass or fail with what it measured' };
    const error = isRecord(r.error) && typeof r.error.code === 'string' && typeof r.error.message === 'string' && r.outcome === 'fail' ? { error: { code: r.error.code, message: r.error.message } } : {};
    return { spec: { outcome: r.outcome, measured: r.measured, ...common, ...error } };
  }
  if (r.outcome !== 'done' || !Array.isArray(r.outputs)) return { problem: 'a tool\'s executor returns done with the files it made' };
  const outputs: StepFile[] = [];
  for (const o of r.outputs) {
    if (!isRecord(o) || typeof o.name !== 'string' || typeof o.file !== 'string') return { problem: 'each output an executor returns has a name and a file' };
    outputs.push({ name: o.name, file: o.file, ...(typeof o.index === 'number' ? { index: o.index } : {}) });
  }
  const provider = isRecord(r.provider) ? { provider: r.provider } : {};
  const cost = isRecord(r.cost) ? { cost: { ...(typeof r.cost.usd === 'number' ? { usd: r.cost.usd } : {}), ...(typeof r.cost.credits === 'number' ? { credits: r.cost.credits } : {}), ...(r.cost.estimated === true ? { estimated: true } : {}), ...(isRecord(r.cost.usage) ? { usage: r.cost.usage } : {}) } } : {};
  return { spec: { outcome: 'done', outputs, ...common, ...provider, ...cost } };
}

/** A work folder's files (none when it is not there). */
function filesIn(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** A result written to `result.json`, outputs by their place in the work folder (relative when inside it). */
function resultFileOf(spec: Omit<FinishStepSpec, 'step' | 'attempt'>, workDir: string): Record<string, unknown> {
  const outputs = (spec.outputs ?? []).map((o) => {
    const rel = path.relative(workDir, path.resolve(o.file));
    return { ...o, file: rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? toPosix(rel) : o.file };
  });
  return { ...spec, ...(spec.outputs ? { outputs } : {}) };
}

/** The token a paid attempt's `call-started` names for a secret: its SHA-256. */
export const callToken = (secret: string) => `sha256:${createHash('sha256').update(secret, 'utf8').digest('hex')}`;

/** A result file that is there and not used: why. */
type Written = { spec: Omit<FinishStepSpec, 'step' | 'attempt'> } | { ignored: string } | null;

/**
 * The finish the worker that sent an attempt's call wrote to its `result.json`: the spec when it reads whole, every
 * output file is in the work folder, and the hash of its secret is the attempt's `token` (the worker that sent the call
 * wrote it); `ignored` with the reason when a result file is there that was not written by that worker (no secret, or
 * another; or an attempt whose call names no token); null when there is none that reads.
 */
function writtenResult(workDir: string, kind: 'tool' | 'check', token: string | null): Written {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path.join(workDir, 'result.json'), 'utf8'));
  } catch {
    return null;
  }
  if (!isRecord(raw)) return null;
  if (token === null) return { ignored: 'its attempt\'s call names no token of the worker that sent it (a run made before results were tied to their worker), so no result is taken for it' };
  if (typeof raw.secret !== 'string' || callToken(raw.secret) !== token) return { ignored: 'it does not carry the secret of the worker that sent the call, so that worker did not write it' };
  const read = resultSpec(Array.isArray(raw.outputs) ? { ...raw, outputs: raw.outputs.map((o) => (isRecord(o) && typeof o.file === 'string' ? { ...o, file: path.resolve(workDir, o.file) } : o)) } : raw, kind);
  if ('problem' in read) return null;
  // every output a result names lies inside the attempt's own work folder, and is there
  const inside = (file: string) => {
    const rel = path.relative(workDir, file);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  };
  return (read.spec.outputs ?? []).every((o) => inside(o.file) && existsSync(o.file)) ? { spec: read.spec } : null;
}

/** An attempt's work folder. */
const workDirOf = (root: string, run: string, step: string, attempt: number) => path.join(runDirOf(root, run), 'work', `${step}-${attempt}`);
/** The work folder as a finish names it, project-relative. */
const workRel = (root: string, dir: string) => toPosix(path.relative(root, dir));

export type LateResult = { step: string; attempt: number; dir: string; written: Omit<FinishStepSpec, 'step' | 'attempt'> };
export type IgnoredResult = { step: string; attempt: number; dir: string; why: string };

/**
 * The results that lie in the work folders of a run's paid attempts finished `unclear` (the latest attempt of a tool or
 * check step, finished unclear after its `call-started`): `recoverable`, a whole `result.json` of another outcome that
 * the worker which sent the call wrote (its secret's hash is the attempt's token), so its call answered after all; and
 * `ignored`, a result file there that this worker did not write, with the reason.
 */
export function lateResults(projectRoot: string, cur: RunNow): { recoverable: LateResult[]; ignored: IgnoredResult[] } {
  const root = path.resolve(projectRoot);
  const out: { recoverable: LateResult[]; ignored: IgnoredResult[] } = { recoverable: [], ignored: [] };
  if (cur.damaged.length || cur.view.sealed !== null) return out;
  for (const s of cur.view.steps) {
    const m = cur.model.steps.get(s.id);
    const a = m?.attempts.filter((x) => !x.stale).at(-1);
    // a service step's attempt is a tool's
    const kind = m?.body?.kind === 'service' ? 'tool' : m?.body?.kind;
    if (!a?.finished || a.outcome !== 'unclear' || !a.callStarted || (kind !== 'tool' && kind !== 'check')) continue;
    const dir = workDirOf(root, cur.header.id, s.id, a.attempt);
    const written = writtenResult(dir, kind, a.token);
    if (written && 'ignored' in written) out.ignored.push({ step: s.id, attempt: a.attempt, dir, why: written.ignored });
    else if (written && written.spec.outcome !== 'unclear') out.recoverable.push({ step: s.id, attempt: a.attempt, dir, written: written.spec });
  }
  return out;
}

/** The paid attempts of a run finished `unclear` whose call answered after all (lateResults' `recoverable`). */
export function recoverable(projectRoot: string, cur: RunNow): LateResult[] {
  return lateResults(projectRoot, cur).recoverable;
}

/**
 * A service attempt taken up again, the same attempt: its logged job polled again (`resume`), or its creates sent again
 * under the same idempotency value (`resend`), or (nothing of it was sent) run again whole. `recovered` for one that was
 * finished unclear and was given its job by id since: its finish replaces the unclear one.
 */
export type Reattach = { step: string; attempt: number; cause: Cause; resume: JobResume | null; resend: boolean; recovered: boolean };
export type Settled = { recovered: Array<{ step: string; attempt: number; outcome: string }>; unclear: Array<{ step: string; attempt: number }>; interrupted: Array<{ step: string; cause: Cause; attempt: number }>; reattach: Reattach[] };

/** The cause an interrupted or taken-up attempt keeps. */
const causeOf = (a: Attempt): Cause => (a.cause === 'take' || a.cause === 'retry' || a.cause === 'reroll' || a.cause === 'resend' ? a.cause : 'first');

/**
 * Whether a paid service attempt of a run whose log holds jobs is taken up again, and how (service-jobs.mts): a logged
 * job is polled again; an attempt that sent no create runs again whole; a create whose answer was lost is sent again
 * only under the same idempotency value, where the operation declares an idempotency header, at most
 * MAX_SAME_KEY_SENDS times; else null (it is unclear). `recovered`: the attempt was finished unclear, and only a job
 * attached since takes it up.
 */
export function takeUpAgain(model: RunModel, step: string, a: Attempt, recovered = false): Reattach | null {
  const m = model.steps.get(step);
  const op = pinOf(model, step)?.operation;
  if (!op || model.header.schema !== RUN_SCHEMA || m?.body?.kind !== 'service' || !a.callStarted) return null;
  const st = jobState(a);
  const base = { step, attempt: a.attempt, cause: causeOf(a), recovered };
  if (recovered) return st.at === 'job' && a.finished !== null && (a.jobs.at(-1)?.n ?? 0) > a.finished.n ? { ...base, resume: st.resume, resend: false } : null;
  if (st.at === 'job') return { ...base, resume: st.resume, resend: false };
  if (st.at === 'none') return { ...base, resume: null, resend: false };
  return op.idempotency && sendsSinceJob(a) < MAX_SAME_KEY_SENDS ? { ...base, resume: st.resume, resend: true } : null;
}

/**
 * Settle the attempts a gone worker left unfinished (`calling` or `started`), called by a process that has just taken
 * the run's lock: a paid one (`call-started` in the log) with a whole `result.json` whose outputs lie in its work folder
 * is finished from it (nothing is sent again, the paid result is kept; the finish says so in its details); else a
 * `calling` one is finished `unclear` (its finish names its work folder when files were left there), and a
 * `started` one (nothing was sent) is returned as interrupted, its work folder emptied (a `result.json` there is never
 * read), for the stepper to run again with the options it was asked with.
 */
export function settleOrphans(projectRoot: string, run: string, lock: RunLock): Settled {
  const root = path.resolve(projectRoot);
  const out: Settled = { recovered: [], unclear: [], interrupted: [], reattach: [] };
  const now = runNow(root, run);
  if (!now || now.damaged.length || now.view.sealed !== null) return out;
  for (const s of now.view.steps.filter((x) => x.state === 'calling' || x.state === 'started')) {
    const m = now.model.steps.get(s.id);
    const a = m?.attempts.filter((x) => !x.stale).at(-1);
    const kind = m?.body?.kind === 'service' ? 'tool' : m?.body?.kind;
    if (!a || a.finished || (kind !== 'tool' && kind !== 'check')) continue;
    const dir = workDirOf(root, run, s.id, a.attempt);
    const read = a.callStarted ? writtenResult(dir, kind, a.token) : null;
    const written = read && 'spec' in read ? read.spec : null;
    if (written) {
      finishStep(root, run, { step: s.id, attempt: a.attempt, ...written, details: { ...(written.details ?? {}), recovered: 'finished from the result.json its worker wrote before it stopped' } }, { lock });
      rmSync(dir, { recursive: true, force: true });
      out.recovered.push({ step: s.id, attempt: a.attempt, outcome: written.outcome });
      continue;
    }
    if (s.state === 'calling') {
      // a service attempt whose job is logged, or which sent no create, or whose create carries the same idempotency
      // value: taken up again, the same attempt (its work folder stays: the job's answers are there)
      const again = takeUpAgain(now.model, s.id, a);
      if (again) {
        out.reattach.push(again);
        continue;
      }
      const ignored = read && 'ignored' in read ? { ignored: `a result.json in the work folder was not used: ${read.ignored}` } : {};
      const left = filesIn(dir).length ? { details: { workFolder: workRel(root, dir), note: 'files the call left are kept in the work folder', ...ignored } } : {};
      const lost = now.header.schema === RUN_SCHEMA && m?.body?.kind === 'service' ? jobState(a) : null;
      const message = lost?.at === 'lost'
        ? `the worker stopped after the ${lost.stage} create went out and before its answer was logged: it may have made a billed job, which is never sent again by itself (pixelriver recipe status ${run} lists the provider's recent jobs where it can; pixelriver recipe advance ${run} --attach ${s.id}=<job id> collects one)`
        : 'the worker that sent this call stopped before it answered: the call may have been billed';
      finishStep(root, run, { step: s.id, attempt: a.attempt, outcome: 'unclear', error: { code: 'worker-gone', message }, ...left }, { lock });
      out.unclear.push({ step: s.id, attempt: a.attempt });
      continue;
    }
    rmSync(dir, { recursive: true, force: true });
    out.interrupted.push({ step: s.id, cause: causeOf(a), attempt: a.attempt });
  }
  // a service attempt finished unclear that was given its job by id since (recipe advance --attach): taken up again,
  // its job polled and collected, its finish replacing the unclear one
  const attached = runNow(root, run);
  for (const s of attached && !attached.damaged.length ? attached.view.steps : []) {
    const a = attached?.model.steps.get(s.id)?.attempts.filter((x) => !x.stale).at(-1);
    const again = attached && a?.outcome === 'unclear' ? takeUpAgain(attached.model, s.id, a, true) : null;
    if (again) out.reattach.push(again);
  }
  // a paid attempt finished unclear whose call answered after all: its worker (judged gone, or refused its finish) wrote
  // the whole result into the work folder, and it is recovered from there, once, with nothing sent again
  const mid = runNow(root, run);
  for (const { step, attempt, written, dir } of mid ? recoverable(root, mid) : []) {
    finishStep(root, run, { step, attempt, ...written, recovered: true, details: { ...(written.details ?? {}), recovered: 'its paid call answered after the attempt was recorded as unclear: the result arrived, and was taken from the result.json its worker wrote', note: 'its paid call answered after all: the result arrived and was kept' } }, { lock });
    rmSync(dir, { recursive: true, force: true });
    out.recovered.push({ step, attempt, outcome: written.outcome });
  }
  // agent work whose submission was cut short: an attempt started from it and never finished is finished from the files
  // it names; a submission whose attempt never started is recorded now (the store judges it as at any fold)
  const after = runNow(root, run);
  if (!after || after.damaged.length || after.view.sealed !== null) return out;
  for (const s of after.view.steps.filter((x) => x.kind === 'agent')) {
    const m = after.model.steps.get(s.id);
    const latest = m?.attempts.at(-1);
    const subs = after.events.filter((e) => e.type === 'submitted' && e.step === s.id);
    const filesOf = (e: RunNow['events'][number] | undefined) => (Array.isArray(e?.files) ? e.files.map(submittedFileOf).filter((f) => f !== null) : []);
    if (latest && !latest.finished) {
      // an attempt a submission started (its `submitted` is the line just before it), or one a re-roll opened that a
      // later submission was to finish; a re-roll's attempt with no submission yet stays open: the agent's turn
      const mine = subs.find((e) => e.n === latest.started.n - 1) ?? subs.filter((e) => e.n > latest.started.n).at(-1);
      if (!mine) continue;
      const files = filesOf(mine);
      if (files.length) {
        out.recovered.push({ step: s.id, attempt: latest.attempt, outcome: runSubmission(root, run, s.id, files, lock, latest.attempt, submittedHow(root, run, mine.choice)).outcome });
        continue;
      }
      finishStep(root, run, { step: s.id, attempt: latest.attempt, outcome: 'failed', error: { code: 'submission-cut', message: 'the submission this attempt was started for cannot be read: submit the work again' } }, { lock });
      out.recovered.push({ step: s.id, attempt: latest.attempt, outcome: 'failed' });
      continue;
    }
    const last = subs.at(-1);
    const files = filesOf(last);
    if (last && s.state === 'agent' && (!latest || last.n > latest.started.n) && files.length) {
      const r = runSubmission(root, run, s.id, files, lock, null, submittedHow(root, run, last.choice));
      out.recovered.push({ step: s.id, attempt: r.attempt, outcome: r.outcome });
    }
  }
  return out;
}

/**
 * The error codes of a service call that end a logged job for good: the provider failed it, its result is gone, a stage
 * stopped it, or the run's own copy of the operation cannot follow it (a refusal, an answer holding the key). Any other
 * error leaves the job to be polled again: a result link off the card's download hosts among them (nothing is fetched
 * from it; the job, made and billed, waits until the card lists the host).
 */
const JOB_ENDED: ReadonlySet<string> = new Set(['job-failed', 'job-expired', 'job-stopped', 'secret-in-response', 'operation-invalid', 'operation-changed', 'operation-option', 'operation-input', 'operation-idempotency', 'operation-resume']);

/** How long a step told to stop (its limit passed) has to end what it started before the worker goes on without it. */
const ABORT_GRACE_MS = 30_000;
/** The words a choose's pick of its only take is recorded with. */
export const ONE_TAKE_WHY = 'one take: picked without asking';

/** A promise that settles with `p`, or with `timeout` after `ms` (the timer never keeps the process alive). */
function within<T>(p: Promise<T>, ms: number): Promise<{ value: T } | { timeout: true }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve({ timeout: true }), ms);
    timer.unref();
    p.then((value) => {
      clearTimeout(timer);
      resolve({ value });
    }, (err: unknown) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

/**
 * Advance a recipe run as far as the stepper can, holding `lock` (the run lock's handle, asserted on every append).
 * Returns what it ran and why it stopped.
 */
export async function advance(projectRoot: string, run: string, { executors, lock, log = () => {}, maxSteps = 100, env = process.env, spend = true }: AdvanceOpts): Promise<AdvanceResult> {
  const root = path.resolve(projectRoot);
  const result: AdvanceResult = { run, status: null, waitsOn: null, sealed: null, ran: [], picked: [], recovered: [], unclear: [], folded: [], handed: [], shipped: [], records: [], notes: [], agent: null, stopped: { why: 'damaged', step: null, message: '' } };
  const opts = { lock };
  const finish = (stopped: Stop): AdvanceResult => {
    const now = runNow(root, run);
    result.stopped = stopped;
    result.status = now ? now.view.status : null;
    result.waitsOn = now ? now.view.waitsOn : null;
    result.sealed = now ? now.view.sealed : null;
    result.agent = now && now.view.waitsOn?.kind === 'agent' ? agentWork(root, now, now.view.waitsOn.step) : null;
    log(`stopped: ${stopped.message}`);
    return result;
  };
  const damaged = (): Stop => ({ why: 'damaged', step: null, message: `run ${run}'s log is damaged, so nothing more is added to it: pixelriver receipt verify ${run} says what changed` });

  /** Plan, start and run one attempt; its finish is appended unless the lock was lost or the attempt ran past its limit. */
  async function attempt(step: string, cause: Cause, choice?: string, repeat: number | null = null, taken: Reattach | null = null): Promise<Stop | null> {
    const now = runNow(root, run);
    if (!now || now.damaged.length) return damaged();
    // a service attempt taken up again is the same attempt, as its log stands now (a result that arrived meanwhile wins)
    const before = taken ? now.model.steps.get(step)?.attempts.find((x) => x.attempt === taken.attempt) : undefined;
    const again = taken && before && (taken.recovered ? before.outcome === 'unclear' : !before.finished) ? takeUpAgain(now.model, step, before, taken.recovered) : null;
    if (taken && !again) return null;
    const planned = planStep(root, now.header, now.model, step, cause, { reroll: cause === 'reroll' && !again, repeat });
    if ('problem' in planned) return { why: 'stuck', step, message: planned.problem };
    let plan = planned.plan;
    if (again && before) {
      // it asks what it asked (its count as started), and picks up where its log says
      const asked = before.started.options;
      const count = now.model.steps.get(step)?.contract?.count;
      const options = count !== undefined && isRecord(asked) && asked[count] !== undefined ? { ...plan.options, [count]: asked[count] } : plan.options;
      plan = { ...plan, options, resume: again.resume, resend: again.resend };
    }
    // a service step runs with the service executor, whatever operation it runs
    const key = executorKey(plan);
    const exec: Executor | undefined = Object.hasOwn(executors, key) ? executors[key] : undefined;
    if (!exec) return { why: 'no-executor', step, message: `step ${step} runs ${plan.stepType}, a step type this version of PixelRiver cannot run yet` };
    // a worker that may not spend (the one Home starts) starts nothing that can, nor a service step, nor a step whose
    // registered type is not marked as local work (the mark homeFinishBlock requires): before any line
    if (!spend && (plan.paid || plan.service !== undefined || stepType(plan.stepType)?.fromHome !== true)) return { why: 'stuck', step, message: `step ${step} ${plan.paid ? 'can spend money' : plan.service !== undefined ? 'calls a service' : `runs ${plan.stepType}, which does not run from Home`}, and this worker was started from Home, which runs local work alone: pixelriver recipe advance ${run} runs it` };
    // a step that can spend runs only in a run that says what it is (trial or production): whatever made the run
    if (plan.paid && now.header.purpose === null) return { why: 'stuck', step, message: `step ${step} can spend money, and run ${run} does not say whether it is a trial or production run, so it is not started: start the run again with pixelriver recipe run … --trial or --production` };
    const contract = now.model.steps.get(step)?.contract;
    const mark = isTestExecutor(exec) ? { testExecutor: true } : null;
    // each input hashed now: a kept take or input that is gone stops the run with words; one that changed since it was
    // recorded fails the attempt below, before anything reads it
    const seen = inputsNow(root, now.header, now.model, plan.inputs);
    if (seen.missing.length) return { why: 'stuck', step, message: `step ${step} reads ${seen.missing.join(', ')}, which is gone from the run: pixelriver receipt verify ${run} says what changed` };
    const inputs = plan.inputs.map((i, k) => ({ name: i.name, ...(i.index !== undefined ? { index: i.index } : {}), file: i.file, ...(seen.hashes[k] ?? {}) }));
    // an attempt taken up again is not started again: it goes on as the same attempt
    const n = again ? again.attempt : startStep(root, run, { step, cause, kind: plan.kind, stepType: plan.stepType, variant: plan.variant, who: 'cli', options: plan.options, inputs, ...(choice !== undefined ? { choice } : {}) }, opts).attempt;
    if (!again) log(`${step} attempt ${n} (${cause}) started${mark ? ' by a stand-in executor (PIXELRIVER_TEST_EXECUTORS)' : ''}`);
    // the input checks hold for an attempt that sends anything first; a job already made is collected as it was made
    const sentBefore = again !== null && (again.resume !== null || again.resend);
    if (seen.changed.length && !sentBefore) {
      const message = `${seen.changed.join(', ')} changed after the run recorded it (a kept take or input is read-only): pixelriver receipt verify ${run} says what changed`;
      finishStep(root, run, { step, attempt: n, outcome: 'failed', error: { code: 'take-changed', message }, details: { changed: seen.changed } }, opts);
      result.ran.push({ step, attempt: n, outcome: 'failed', cause });
      log(`${step} attempt ${n} failed: ${message}`);
      return null;
    }
    // each input measured against what its port needs, before anything is sent
    const unfit = sentBefore ? [] : unfitInputs(now.model, step, plan.inputs);
    if (unfit.length) {
      finishStep(root, run, { step, attempt: n, outcome: 'failed', error: { code: 'input-unfit', message: unfitWords(unfit) }, details: { unfit } }, opts);
      result.ran.push({ step, attempt: n, outcome: 'failed', cause });
      log(`${step} attempt ${n} failed: ${unfitWords(unfit)}`);
      return null;
    }
    const workDir = workDirOf(root, run, step, n);
    // made before the call is started: a folder that cannot be made leaves an attempt that sent nothing
    mkdirSync(workDir, { recursive: true });
    // the secret that ties this attempt's result to this worker: in memory only, its hash in the log
    const secret = plan.paid ? randomBytes(32).toString('hex') : null;
    const callN = secret !== null ? appendEvent(root, run, { type: 'call-started', step, attempt: n, call: contract?.command ?? plan.stepType, token: callToken(secret) }, opts).n : 0;
    const withMark = (details: Record<string, unknown> | null | undefined) => (mark || details ? { details: { ...(details ?? {}), ...(mark ?? {}) } } : {});
    // the finish of an attempt finished unclear and taken up again by its attached job replaces the unclear one
    const rec = again?.recovered ? { recovered: true as const } : {};
    const kept = (outcome: string) => {
      result.ran.push({ step, attempt: n, outcome, cause });
      log(`${step} attempt ${n} ${outcome}`);
    };
    /** Finish an attempt that kept no takes: its work folder stays when anything is in it, and the finish names it. */
    const finishBare = (outcome: 'failed' | 'unclear', error: { code: string; message: string; measured?: RefusalMeasure }, extra: Record<string, unknown> | null = null) => {
      const left = filesIn(workDir).length ? { workFolder: workRel(root, workDir) } : null;
      finishStep(root, run, { step, attempt: n, outcome, error, ...rec, ...withMark(left || extra ? { ...(left ?? {}), ...(extra ?? {}) } : null) }, opts);
      if (!left) rmSync(workDir, { recursive: true, force: true });
      kept(outcome);
    };
    /**
     * A paid service attempt of a run whose log holds jobs, ended by an error or its limit: what its log says it left at
     * the provider decides (service-jobs.mts). A logged job that ended at the provider (failed, expired, stopped) or that
     * cannot be followed (a refusal of the run's own copy) finishes it failed, billed as the provider said; a job still
     * open leaves the attempt open, so the next advance polls it again; a lost create is sent again only under the same
     * idempotency value (left open), else it is unclear; an attempt that sent no create failed, and nothing was billed.
     * Null when the attempt is no such one.
     */
    const tracked = plan.paid && plan.service !== undefined && now.header.schema === RUN_SCHEMA;
    const settleJob = (code: string, message: string, billed: unknown, extra: Record<string, unknown> | null, timedOut: boolean, notSent: boolean, err: unknown = null): Stop | null | 'untracked' => {
      if (!tracked) return 'untracked';
      const logged = runNow(root, run)?.model.steps.get(step)?.attempts.find((x) => x.attempt === n);
      if (!logged) return 'untracked';
      // an error the runner marks as nothing sent: no create of this call went out, so its own create-sent lines are void
      // (those of an earlier worker stand)
      const a = notSent ? { ...logged, creates: logged.creates.filter((c) => c.n < callN) } : logged;
      const st = jobState(a);
      const open = (why: string): Stop => {
        log(`${step} attempt ${n} stays open: ${why}`);
        return { why: timedOut ? 'timeout' : 'job-open', step, message: `step ${step}'s attempt ${n} stays open: ${why}; pixelriver recipe advance ${run} takes it up again` };
      };
      if (st.at === 'none') {
        finishBare('failed', { code, message }, { ...(extra ?? {}), billed: false });
        return null;
      }
      if (st.at === 'job') {
        if (!timedOut && JOB_ENDED.has(code)) {
          finishBare('failed', { code, message }, { ...(extra ?? {}), ...(typeof billed === 'boolean' ? { billed } : {}) });
          return null;
        }
        // why this worker leaves the job open, in the log: status and the next advance say it, and what goes on; the
        // error's own message with it (short, one line; the store guards it as free text), so a held job can be told
        // apart from its record alone (a key store read that timed out, a store that failed, a refused look)
        const errorCode = ERROR_CODE_RE.test(code) ? code : 'error';
        const given = field(field(field(err, 'details'), 'error'), 'host');
        const host = typeof given === 'string' && HOST_RE.test(given) ? given : undefined;
        const said = heldMessage(message);
        appendEvent(root, run, { type: 'job-held', step, attempt: n, stage: st.resume.stage, job: st.resume.job, code: heldCode(errorCode, field(field(field(err, 'details'), 'error'), 'status'), timedOut), error: errorCode, ...(host ? { host } : {}), ...(said ? { message: said } : {}) }, opts);
        const h = heldOf(runNow(root, run)?.model.steps.get(step)?.attempts.find((x) => x.attempt === n) ?? a);
        const words = h ? heldWords(h, plan.service?.card ?? '', run, step, st.resume.keptUntil, a.jobs.at(-1)?.attached === true) : null;
        if (words) {
          log(`${step} attempt ${n} stays open: ${words.why}`);
          return { why: timedOut ? 'timeout' : 'job-open', step, message: `step ${step}'s attempt ${n} stays open: ${words.why}; next: ${words.next}` };
        }
        return open(`its ${st.resume.stage} job ${st.resume.job} at the provider is logged (${code}: ${message.slice(0, 300)}), so it is polled again, never made again`);
      }
      const op = plan.service?.operation;
      if (op?.idempotency && sendsSinceJob(a) < MAX_SAME_KEY_SENDS) return open(`its ${st.stage} create's answer was lost (${code}), and the operation sends an idempotency value, so it is sent again with the same one and the provider answers the same job`);
      // an attempt finished unclear once is not finished unclear again: it waits as it stands
      if (again?.recovered) return open(`its ${st.stage} create's answer was lost again (${code})`);
      finishBare('unclear', { code, message: `${message} (the ${st.stage} create went out and its answer was never logged: it may have made a billed job, which is never sent again by itself; pixelriver recipe status ${run} lists the provider's recent jobs where it can, and pixelriver recipe advance ${run} --attach ${step}=<job id> collects one)` }, extra);
      return null;
    };
    // the limit the executor states for this plan (a run of several pictures takes longer), else the step type's
    const stated = exec.limitSeconds ? await exec.limitSeconds(plan) : null;
    const limit = typeof stated === 'number' && stated > 0 ? stated : (contract?.maxSeconds ?? 3600);
    const abort = new AbortController();
    let raw: unknown;
    try {
      const running = exec(plan, { root, run, attempt: n, workDir, lock, signal: abort.signal });
      const got = await within(running, limit * 1000);
      if ('timeout' in got) {
        // the executor is told to stop and ends what it started (its child process) before the worker goes on
        abort.abort();
        await within(running.catch(() => null), ABORT_GRACE_MS);
        const message = `the step ran past the ${limit} s it is allowed, and was ended${plan.paid ? ': its call may have been billed' : ''}`;
        // the limit ends the worker, not a logged job: the next advance polls it again
        const job = settleJob('step-timeout', message, null, null, true, false);
        if (job !== 'untracked') return job ?? { why: 'timeout', step, message: `step ${step} ran past its limit of ${limit} s; the worker ends here` };
        finishBare(plan.paid ? 'unclear' : 'failed', { code: 'step-timeout', message });
        return { why: 'timeout', step, message: `step ${step} ran past its limit of ${limit} s; the worker ends here` };
      }
      raw = got.value;
    } catch (err) {
      if (isLockLost(err)) throw err;
      // the ways on an executor names for its error (a picture with no pixel grid: another take, a fork with fit) are
      // kept with the failure, and said in place of a re-roll that could not change it
      const ways = textList(field(field(err, 'details'), 'waysOn'));
      // the jobs a service step's operation made at the provider before it failed stay with the failure
      const jobs = field(field(field(err, 'details'), 'error'), 'jobs');
      const extra = { ...(ways?.length ? { waysOn: ways.slice(0, 8).map((w) => w.slice(0, 400)) } : {}), ...(Array.isArray(jobs) && jobs.length ? { jobs } : {}) };
      const job = settleJob(errorCodeOf(err), messageOf(err), field(field(field(err, 'details'), 'error'), 'billed'), Object.keys(extra).length ? extra : null, false, field(err, 'notSent') === true, err);
      if (job !== 'untracked') return job;
      // what a refusal measured (the art's size against the size asked, the frames found), as data beside its sentence
      const measured = field(field(err, 'details'), 'measured');
      finishBare(plan.paid && field(err, 'notSent') !== true ? 'unclear' : 'failed', { code: errorCodeOf(err), message: messageOf(err), ...(isRefusalMeasure(measured) ? { measured } : {}) }, Object.keys(extra).length ? extra : null);
      return null;
    }
    const read = resultSpec(raw, plan.kind);
    if ('problem' in read) {
      finishBare('failed', { code: 'executor-result', message: read.problem });
      return null;
    }
    let spec = { ...read.spec, ...withMark(read.spec.details) };
    // a paid call that was answered: each output that measures as promised is kept; one that does not is dropped and
    // said (`details.short`); when none measures the attempt failed, and its finish says the call was billed
    if (plan.paid && plan.kind === 'tool' && contract && spec.outputs?.length) {
      const used = spec.resolved ?? plan.options;
      const measured = spec.outputs.map((o) => ({ o, ...measureOutput(contract, o.file, o.name, used) }));
      const bad = measured.filter((x) => x.misses.length);
      if (bad.length) {
        const given = field(spec.details, 'short');
        const prior = isRecord(given) ? given : {};
        const short = { ...prior, asked: typeof prior.asked === 'number' ? prior.asked : spec.outputs.length, dropped: bad.map((x) => ({ output: x.o.name, file: path.basename(x.o.file), why: x.misses, measured: x.facts })) };
        const good = measured.filter((x) => !x.misses.length).map((x) => x.o);
        if (!good.length) {
          finishBare('failed', { code: 'receipt-promise-unmet', message: `the paid call was answered and billed, and nothing it made measured as promised: ${bad.flatMap((x) => x.misses).join('; ')}` }, { billed: true, short });
          return null;
        }
        spec = { ...spec, outputs: good, details: { ...(spec.details ?? {}), short } };
      }
    }
    // a paid call that made fewer takes than its count option asked is short, whatever the executor said: the stepper
    // never makes up the rest by itself (only a re-roll asks for more, and pays again)
    const countOption = plan.paid && plan.kind === 'tool' ? contract?.count : undefined;
    const askedCount = countOption !== undefined ? plan.options[countOption] : undefined;
    const madeCount = spec.outputs?.length ?? 0;
    if (typeof askedCount === 'number' && madeCount > 0 && madeCount < askedCount && !isRecord(field(spec.details, 'short'))) spec = { ...spec, details: { ...(spec.details ?? {}), short: { asked: askedCount, made: madeCount } } };
    // the whole finish is on disk before the log is touched: a worker killed now leaves it for the next one
    try {
      writeJsonAtomic(path.join(workDir, 'result.json'), { ...resultFileOf(spec, workDir), ...(secret !== null ? { secret } : {}) });
    } catch {
      // no result file: a kill before the finish leaves the attempt unclear, as before
    }
    try {
      finishStep(root, run, { step, attempt: n, ...spec, ...rec }, opts);
    } catch (err) {
      if (isLockLost(err) || !(err instanceof CliError)) throw err;
      // an output that does not keep its contract never counts as done: the attempt failed, says why, and keeps its files
      // (a paid call's finish says it was billed)
      finishBare('failed', { code: errorCodeOf(err), message: messageOf(err) }, plan.paid ? { billed: true } : null);
      return null;
    }
    rmSync(workDir, { recursive: true, force: true });
    kept(spec.outcome);
    return null;
  }

  const canRun = (step: string): string | true => {
    const now = runNow(root, run);
    const body = now?.model.steps.get(step)?.body;
    const type = body && (body.kind === 'tool' || body.kind === 'check' || body.kind === 'service') ? body.type : null;
    return type !== null && Object.hasOwn(executors, body?.kind === 'service' ? SERVICE_EXECUTOR : type) ? true : `step ${step} runs ${type ?? 'no step type'}, a step type this version of PixelRiver cannot run yet`;
  };

  try {
    // a run sealed approved whose records or committed receipt a kill left undone is finished first
    if (runNow(root, run)?.view.sealed === 'approved') {
      const done = finishShipped(root, run, { env });
      result.records.push(...done.records);
      result.notes.push(...done.notes);
      for (const r of done.records) log(`${r}: its provenance record written`);
      if (done.committed) log('its receipt committed');
    }
    for (let steps = 0; ; ) {
      const now = runNow(root, run);
      if (!now) return finish({ why: 'damaged', step: null, message: `run ${run} cannot be read whole (pixelriver receipt verify ${run} says why)` });
      if (now.damaged.length) return finish(damaged());
      // what a gone worker left: finished from its result file, unclear, or run again
      const settled = settleOrphans(root, run, lock);
      result.recovered.push(...settled.recovered);
      result.unclear.push(...settled.unclear);
      for (const r of settled.recovered) log(`${r.step} attempt ${r.attempt} ${r.outcome}: finished from the result its worker wrote before it stopped`);
      for (const u of settled.unclear) log(`${u.step} attempt ${u.attempt} unclear: its worker stopped during the call`);
      // the choices that arrived: a cancel first (after it nothing runs); a re-roll that fits is run at once, as the
      // attempt that folds it
      // an approved result ships, and a settled run is sealed, before any other choice is folded
      const due = runNow(root, run);
      if (due && due.view.sealed === null && !due.view.cancelled && nextAction(due.view, due.model, executors).kind === 'ship') {
        const s = shipAll(root, run, { lock, env });
        result.shipped.push(...s.shipped);
        result.records.push(...s.records);
        result.notes.push(...s.notes);
        for (const x of s.shipped) log(`result ${x.result} shipped to ${x.path}`);
        if (s.sealed) log(`the run is sealed ${s.sealed}`);
      }
      const f = foldChoices(root, run, { lock, attempts: 'return', canRun, env });
      result.folded.push(...f.folded);
      for (const x of f.folded) log(`choice ${x.choice} (${x.kind}): ${x.as}${x.why ? `: ${x.why}` : ''}`);
      // a cancel after a result shipped ends the run sealed approved: the records of what shipped are written now
      if (f.folded.some((x) => x.as === 'cancelled') && runNow(root, run)?.view.sealed === 'approved') {
        const done = finishShipped(root, run, { env });
        result.records.push(...done.records);
        result.notes.push(...done.notes);
      }
      if (runNow(root, run)?.view.sealed === null) {
        for (const i of settled.interrupted) {
          if (++steps > maxSteps) return finish({ why: 'limit', step: i.step, message: `one advance runs at most ${maxSteps} attempts` });
          log(`${i.step}: its worker stopped before anything was sent; it runs again with the options it was asked with`);
          const stopped = await attempt(i.step, i.cause, undefined, i.attempt);
          if (stopped) return finish(stopped);
        }
        for (const r of settled.reattach) {
          if (++steps > maxSteps) return finish({ why: 'limit', step: r.step, message: `one advance runs at most ${maxSteps} attempts` });
          log(`${r.step} attempt ${r.attempt}: taken up again (${r.resume ? `its ${r.resume.stage} job ${r.resume.job} is polled again, never made again` : r.resend ? 'its create is sent again under the same idempotency value, so the provider answers the same job' : 'no create of it went out, so it runs again'})`);
          const stopped = await attempt(r.step, r.cause, undefined, r.attempt, r);
          if (stopped) return finish(stopped);
        }
        if (settled.interrupted.length || settled.reattach.length) continue;
      }
      if (f.attempt) {
        if (++steps > maxSteps) return finish({ why: 'limit', step: f.attempt.step, message: `one advance runs at most ${maxSteps} attempts` });
        if (f.attempt.cause === 'resend') log(`${f.attempt.step}: sent again on a resend (its earlier call may have been billed)`);
        const stopped = await attempt(f.attempt.step, f.attempt.cause, f.attempt.choice, f.attempt.repeat);
        if (stopped) return finish(stopped);
        continue;
      }
      const cur = runNow(root, run);
      if (!cur || cur.damaged.length) return finish(damaged());
      if (cur.view.cancelled && cur.view.sealed === null) continue;
      const next = nextAction(cur.view, cur.model, executors);
      if (next.kind === 'stop') return finish(next.stop);
      if (next.kind === 'ship') {
        const s = shipAll(root, run, { lock, env });
        result.shipped.push(...s.shipped);
        result.records.push(...s.records);
        result.notes.push(...s.notes);
        for (const x of s.shipped) log(`result ${x.result} shipped to ${x.path}`);
        if (s.sealed) log(`the run is sealed ${s.sealed}`);
        for (const n of s.notes) log(n);
        if (s.blocked) return finish({ why: 'waiting', step: null, message: s.blocked });
        if (!s.shipped.length && !s.sealed) return finish({ why: 'stuck', step: null, message: 'shipping did nothing, and the run is not sealed' });
        continue;
      }
      if (next.kind === 'seal') {
        sealRun(root, run, { state: next.state }, opts);
        log(`every step up to ${cur.header.stopAt ?? ''} is done: the run is sealed done`);
        continue;
      }
      if (next.kind === 'hand') {
        // agent work goes to the agent; a pick to whoever the game's rule says picks (the person, or the agent)
        const work = cur.model.steps.get(next.step)?.kind === 'agent' ? agentWork(root, cur, next.step) : null;
        const rule = work ? null : agentPicker(root, env);
        const to = work || (rule && 'by' in rule && rule.by !== 'person') ? 'agent' : 'person';
        const what = work ? handedWords(work) : `a pick among ${candidatesOf(cur.model, next.step).length} takes at step ${next.step}: pixelriver recipe status ${run} lists them`;
        appendEvent(root, run, { type: 'handed', step: next.step, to, what }, opts);
        result.handed.push(next.step);
        log(`${next.step}: handed to the ${to}`);
        continue;
      }
      if (next.kind === 'pick') {
        recordPick(root, run, { step: next.step, take: takeRef(next.take), by: 'only-take', why: ONE_TAKE_WHY, via: 'cli' }, opts);
        result.picked.push(next.step);
        log(`${next.step}: its only take picked`);
        continue;
      }
      if (++steps > maxSteps) return finish({ why: 'limit', step: next.step, message: `one advance runs at most ${maxSteps} attempts` });
      const m = cur.model.steps.get(next.step);
      const have = m ? takesOf(cur.model, next.step, madeBy(m)[0] ?? '').length : 0;
      // a retry due, or a step run again because what it read was redone (its attempts all stale), is a retry
      const redo = m !== undefined && (m.retryDue || (m.attempts.length > 0 && m.attempts.every((a) => a.stale)));
      const cause: Cause = redo ? 'retry' : have > 0 && m?.body?.takes !== null && m?.body?.takes !== undefined ? 'take' : 'first';
      const stopped = await attempt(next.step, cause);
      if (stopped) return finish(stopped);
    }
  } catch (err) {
    if (isLockLost(err)) return finish({ why: 'stuck', step: null, message: messageOf(err) });
    throw err;
  }
}

/** One output agent work must hand in: its name, kind, whether it is a list or optional, and the facts it must measure as. */
export type AgentOutputWork = { name: string; kind: string; list: boolean; optional: boolean; promises: Record<string, FactValue> };
/**
 * What the agent must do at an agent step: the step's instructions (its prompt file with the inputs filled in), the
 * files it reads (project-relative), the files to make, the submissions it has left after the store refused some (with
 * the last refusal's reason) and the exact command that hands the work in.
 */
export type AgentWork = {
  run: string; step: string; title: string; attempt: number; instructions: string;
  inputs: Array<{ name: string; file: string }>; outputs: AgentOutputWork[];
  /** How many takes the step asks for (n files for its list output in one submission), or null; how many are kept, and how many still owed. */
  takes: number | null; kept: number; owed: number | null;
  /** Why the last submission was not kept; how many more the store may refuse this round, of `max`. */
  refused: string | null; left: number; max: number; command: string;
};

/** The agent work a run's step waits on, or null when the step is no agent work. */
export function agentWork(projectRoot: string, now: Pick<RunNow, 'header' | 'model'>, step: string): AgentWork | null {
  const root = path.resolve(projectRoot);
  const m = now.model.steps.get(step);
  const body = m?.body;
  if (!m || body?.kind !== 'agent') return null;
  const got = stepInputs(root, now.header, now.model, step);
  const inputs = 'inputs' in got ? got.inputs.map((i) => ({ name: i.name, file: toPosix(path.relative(root, i.file)) })) : [];
  // a promise that follows a recipe input is handed over as the run's value of it (none when the input was not given)
  const promisesNow = (p: AgentOutput['promises']): Record<string, FactValue> => Object.fromEntries(Object.entries(p).flatMap(([k, v]) => {
    const value = promisedValue(v, {}, now.header.inputs);
    return value === null ? [] : [[k, value]];
  }));
  const outputs = (body.outputs ?? []).map((o) => ({ name: o.name, kind: o.kind, list: o.list, optional: o.optional, promises: promisesNow(o.promises) }));
  const live = m.attempts.filter((a) => !a.stale);
  const latest = live.at(-1);
  const error = latest?.outcome === 'failed' ? latest.finished?.error : undefined;
  const refused = isRecord(error) && typeof error.message === 'string' ? error.message : null;
  const files = outputs.filter((o) => !o.optional).map((o) => `--file ${o.name}=<path>${o.list ? ` (one --file ${o.name}=… per file)` : ''}`);
  const listOut = outputs.find((o) => o.list);
  const kept = takesOf(now.model, step, listOut?.name ?? outputs[0]?.name ?? '').length;
  return {
    run: now.header.id, step, title: m.step.title, attempt: m.attempts.length + 1,
    instructions: body.instructions !== null ? (fillPrompt(now.header, body.instructions) ?? '') : '',
    inputs, outputs, takes: body.takes, kept, owed: body.takes !== null ? Math.max(0, body.takes - kept) : null, refused,
    left: submissionsLeft(now.model, step).left, max: MAX_SUBMISSIONS,
    // a custom run's work is said step by step: capture drafts the next recipe from those words
    command: `pixelriver recipe submit ${now.header.id} ${step} ${files.join(' ')}${now.header.recipe.id === CUSTOM_RECIPE ? ' --how "<a step you took: the tool and what you did>"…' : ''}`.trim(),
  };
}

/** A promise in words: "format png, alpha binary". */
export const promiseWords = (p: Readonly<Record<string, FactValue>>) => Object.entries(p).map(([k, v]) => `${k} ${String(v)}`).join(', ');

const ALPHA_WORDS: Readonly<Record<string, string>> = Object.freeze({ binary: 'every pixel fully see-through or fully solid', none: 'no see-through pixel', soft: 'see-through edges allowed' });
const UNITS: Readonly<Record<string, string>> = Object.freeze({ width: ' pixels', height: ' pixels', maxTexture: ' pixels', seconds: ' s', sampleRate: ' Hz' });

/** One promised fact in plain words: "a PNG file", "every pixel fully see-through or fully solid", "width at most 64 pixels". */
export function plainPromise(fact: string, value: FactValue): string {
  if (fact === 'format') return `${value === 'blend' ? 'a Blender' : `a ${String(value).toUpperCase()}`} file (its bytes, not only its name)`;
  if (fact === 'alpha' && typeof value === 'string' && Object.hasOwn(ALPHA_WORDS, value)) return ALPHA_WORDS[value];
  const unit = Object.hasOwn(UNITS, fact) ? UNITS[fact] : '';
  const cmp = typeof value === 'string' ? /^(<=|>=|<|>|=|!=)\s*(.+)$/.exec(value.trim()) : null;
  const OPS: Readonly<Record<string, string>> = { '<=': 'at most', '>=': 'at least', '<': 'under', '>': 'over', '=': 'exactly', '!=': 'not' };
  if (cmp) return `${fact} ${OPS[cmp[1]]} ${cmp[2]}${unit}`;
  if (typeof value === 'boolean') return `${fact}: ${value ? 'yes' : 'no'}`;
  return `${fact} ${String(value)}${unit}`;
}

/** The `what` of a `handed` line: the instructions file and the outputs owed, short. */
function handedWords(w: AgentWork): string {
  return `${w.title}: make ${w.outputs.map((o) => `${o.name} (${o.kind}${o.list ? ', a list' : ''}${Object.keys(o.promises).length ? `; ${promiseWords(o.promises)}` : ''})`).join(', ')}; then ${w.command}`;
}
