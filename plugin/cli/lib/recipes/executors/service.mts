// The service step's executor: one attempt of a step that runs an operation of a provider card (`"kind": "service"`),
// through the card operations runner (services/operations.mts) with the operation the run pinned (the plan's
// `service`: card, approval hash, the operation whole). The runner checks the pin against the approved card before any
// create, holds the options to the operation, sends every request through the broker and writes the files into the
// attempt's work folder; this executor turns what it returns into the step's record.
//
// What it sends: the plan's options (the step's `with`, the run's options, `takes` as the operation's count), its input
// files by port (a list port's in order), each job input's job id (made by an earlier service step), and the attempt's
// idempotency value `<run>:<step>:<attempt>`: another for a new attempt. The attempt's limit is the operation's longest
// seconds (the contract's maxSeconds).
//
// What it logs (a run whose log holds jobs): `create-sent` before each create may go out, and `job` as soon as a
// create answered with a job, before its first poll, each synced to the disk before the act it comes before. The stepper reads them (recipes/service-jobs.mts) when it takes an
// attempt up again: a logged job is polled again through the plan's `resume` and never made again; a create that went
// out with no job logged after it is sent again only under the same idempotency value, where the operation declares an
// idempotency header (the plan's `resend`); with neither it is left unclear. Uploads before a create are sent again
// only while no create of the attempt went out.
//
// What it returns: a done result whose record names the provider (card, capability, model, the job id at the provider as
// `taskId`, the credential and its plan, the licence shipping reads), the cost as the answers said it, every option of
// the operation (the value used, the operation's default, else null), the files sent with the hashes of the bytes sent,
// the outputs, and in `details` the operation, its jobs, what came short, the broker's notices and the candidate mark.
// An error is the runner's: one marked `notSent` spent nothing (the stepper finishes it failed); any other error of a paid
// operation carries every job made (`details.error.jobs`, the one it failed on among them), and the stepper reads the
// log for what it left: a job that ended (failed, expired, stopped) finishes the attempt failed and billed as the
// provider said; a job still open leaves the attempt open for the next advance; a lost create is unclear, never failed
// and free.
import path from 'node:path';
import { field, isRecord } from '../../guards.mts';
import { loadCards } from '../../services/cards.mts';
import type { LoadedCard } from '../../services/cards.mts';
import { credentialForProvider, readCredentials } from '../../services/credentials.mts';
import type { Backends } from '../../services/credentials.mts';
import { pixelriverHome } from '../../services/home.mts';
import { licenseFor } from '../../services/http.mts';
import { commandBackend, envBackend, osBackend } from '../../services/keystore.mts';
import { runOperation } from '../../services/operations.mts';
import type { OperationJob, OperationResult, OperationRun } from '../../services/operations.mts';
import { runNow } from '../choices.mts';
import { appendEvent } from '../receipts.mts';
import { RUN_SCHEMA } from '../run-header.mts';
import { doneResult, relTo } from './common.mts';
import type { Executor, ExecutorContext, StepPlan } from '../executors.mts';
import type { StepFile, StepReceiptSpec } from '../receipts.mts';

/** What the executor reads beside its plan: the environment, and (for tests) the cards, key backends, fetch and clock. */
export type ServiceDeps = {
  env?: Record<string, string | undefined>;
  cards?: { providers: Map<string, LoadedCard> } | null;
  backends?: Backends;
  fetch?: typeof fetch;
  sleep?: (ms: number) => void | Promise<void>;
  now?: () => number;
};

/** The attempt's idempotency value: the same for a resend of this attempt (also after a restart), new for a new attempt. */
export const attemptKey = (plan: Pick<StepPlan, 'run' | 'step'>, attempt: number): string => `${plan.run}:${plan.step}:${attempt}`;

/**
 * Where a job the operation made is taken in, as soon as the runner knows it and before its first poll (the runner
 * awaits it). It is kept for the step's record (`provider.taskId`, `details.jobs`), and in a run whose log holds jobs
 * it is written into the log first (`job`: the stage, the provider's id, the operation, until when its result is
 * kept), so a later worker polls it again and never makes it again. A line that cannot be written throws: the runner
 * stops there (`operation-log`), and the job's id stays in its answer file.
 */
function jobMade(ctx: ExecutorContext, plan: StepPlan, job: OperationJob, kept: OperationJob[], logs: boolean): void {
  if (logs) appendEvent(ctx.root, plan.run, { type: 'job', step: plan.step, attempt: ctx.attempt, stage: job.stage, job: job.job, operation: plan.stepType, keptUntil: job.keptUntil }, { lock: ctx.lock, sync: true });
  kept.push({ ...job });
}

/** Before each create may go out (after its uploads): `create-sent` in the log of a run whose log holds jobs. */
function createSent(ctx: ExecutorContext, plan: StepPlan, stage: string, logs: boolean): void {
  if (logs) appendEvent(ctx.root, plan.run, { type: 'create-sent', step: plan.step, attempt: ctx.attempt, stage }, { lock: ctx.lock, sync: true });
}

/** The files and job ids a plan sends, by the operation's input name. */
function inputsOf(plan: StepPlan): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  const ports = plan.service?.operation.inputs ?? [];
  for (const port of ports) {
    if (port.kind === 'job') {
      const job = plan.jobs && Object.hasOwn(plan.jobs, port.name) ? plan.jobs[port.name] : undefined;
      if (job) out[port.name] = port.list ? [job.job] : job.job;
      continue;
    }
    const files = plan.inputs.filter((i) => i.name === port.name).sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((i) => i.file);
    if (files.length) out[port.name] = port.list ? files : files[0];
  }
  return out;
}

/** The step's record from what the runner returned. */
function recordOf(plan: StepPlan, ctx: ExecutorContext, res: OperationResult, cards: { providers: Map<string, LoadedCard> }, home: string, startedAt: Date): StepReceiptSpec {
  const pin = plan.service;
  if (!pin) throw new Error('a service step is planned with its operation');
  const op = pin.operation;
  // every option of the operation: the value the attempt used, else the operation's default, else null
  const options: Record<string, unknown> = {};
  for (const o of op.options ?? []) options[o.name] = plan.options[o.name] ?? o.default ?? null;
  // each output's files in order: a list output's numbered from 1
  const lists = new Set(op.outputs.filter((o) => o.list).map((o) => o.name));
  const seen = new Map<string, number>();
  const outputs: StepFile[] = res.files.map((f) => {
    const index = (seen.get(f.output) ?? 0) + 1;
    seen.set(f.output, index);
    return { name: f.output, file: f.file, ...(lists.has(f.output) ? { index } : {}) };
  });
  const inputs: StepFile[] = res.uploads.map((u) => ({ name: u.name, file: path.resolve(ctx.root, u.file), hash: u.hash, bytes: u.bytes }));
  // the credential the call used and its plan, which the licence is read by
  const credential = credentialForProvider(ctx.root, pin.card);
  let planName: string | null = null;
  try {
    const p = readCredentials(home)[credential]?.plan;
    planName = typeof p === 'string' ? p : null;
  } catch {
    planName = null;
  }
  const capability = cards.providers.get(pin.card)?.capabilities.find((c) => c.id === pin.capability) ?? null;
  const last = res.jobs.at(-1)?.job ?? null;
  const asked = res.short.reduce((n, s) => n + s.asked, 0);
  const got = res.short.reduce((n, s) => n + s.got, 0);
  return {
    type: plan.stepType,
    options,
    inputs,
    outputs,
    provider: { id: pin.card, capability: pin.capability, model: res.model, taskId: last, credential, plan: planName, license: licenseFor(capability, planName) },
    cost: res.cost ? { ...res.cost } : null,
    details: {
      operation: `${pin.capability}:${pin.name}`,
      jobs: res.jobs,
      sent: res.uploads.map((u) => ({ name: u.name, file: relTo(ctx.root)(path.resolve(ctx.root, u.file)), hash: u.hash, bytes: u.bytes })),
      ...(res.short.length ? { short: { asked, made: got, outputs: res.short } } : {}),
      ...(res.notices.length ? { notices: res.notices } : {}),
      ...(op.status === 'candidate' ? { candidate: true } : {}),
    },
    startedAt,
  };
}

/** The service step's executor, with what it reads (the cards and the key backends of the PixelRiver home by default). */
export function serviceExecutor(deps: ServiceDeps = {}): Executor {
  const run: Executor = async (plan, ctx) => {
    const pin = plan.service;
    if (!pin) throw new Error(`step ${plan.step} is no service step: it names no pinned operation`);
    const env = deps.env ?? process.env;
    const home = pixelriverHome(env);
    const cards = deps.cards ?? loadCards({ home, projectRoot: ctx.root });
    const header = runNow(ctx.root, plan.run)?.header;
    const purpose = header?.purpose ?? undefined;
    const aspect = header?.aspect ?? null;
    // a run of the format that logs jobs (an older run's log cannot hold the lines)
    const logs = header?.schema === RUN_SCHEMA;
    const jobs: OperationJob[] = [];
    const startedAt = new Date();
    const values: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(plan.options)) if (v !== null && v !== undefined) values[k] = v;
    const call: OperationRun = {
      card: pin.card, capability: pin.capability, name: pin.name, operation: pin.operation,
      values, inputs: inputsOf(plan), outDir: ctx.workDir, projectRoot: ctx.root,
      idempotency: attemptKey(plan, ctx.attempt),
      onJob: (job) => jobMade(ctx, plan, job, jobs, logs),
      onCreate: (stage) => createSent(ctx, plan, stage, logs),
      ...(plan.resume ? { resume: plan.resume } : {}),
      ...(plan.resend === true || plan.cause === 'resend' ? { resend: true } : {}),
      ...(purpose ? { purpose } : {}), aspect,
      cards, home, env, signal: ctx.signal,
      // the key backends every paid step reads keys through (the OS key store, the environment, a command), unless a test gives its own
      backends: deps.backends ?? { os: osBackend({ env, home }), env: envBackend({ env }), command: commandBackend({ env, cwd: ctx.root }) },
      ...(deps.fetch ? { fetch: deps.fetch } : {}), ...(deps.sleep ? { sleep: deps.sleep } : {}), ...(deps.now ? { now: deps.now } : {}),
    };
    let res: OperationResult;
    try {
      res = await runOperation(call);
    } catch (err) {
      // every job the operation made goes with its error, the one it failed on among them (the runner's own list holds
      // the jobs it finished following)
      const error = field(field(err, 'details'), 'error');
      if (isRecord(error) && jobs.length) error.jobs = jobs.map((j) => ({ ...j }));
      throw err;
    }
    const done = doneResult(recordOf(plan, ctx, res, cards, home, startedAt), [], ctx.root, plan.inputs.map((i) => i.file));
    return done;
  };
  // the attempt may take the operation's longest seconds (the stepper's limit, from the pinned contract)
  run.limitSeconds = (plan) => plan.service?.operation.seconds.longest ?? null;
  return run;
}

/** The service executor PixelRiver runs with. */
export const serviceStep: Executor = serviceExecutor();
