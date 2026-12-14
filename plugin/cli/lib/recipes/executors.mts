// The step executors: the code that runs one attempt of a tool or check step for the stepper, by step type. An executor
// is `(plan, ctx) => Promise<result>`: it is handed the planned attempt (its resolved inputs and options) and a work
// folder of the run, makes its outputs there (or measures, for a check) and returns what happened. Its result is
// untrusted until the stepper has checked it (stepper.mts), and every output still goes through the store's own
// take-keeping (finishStep), which holds it to its contract.
//
// An error the executor throws is the attempt's outcome: one known to come before anything was sent (an error object
// with `notSent: true`, as the key broker marks its own) is `failed`; any other error of a paid step after its
// `call-started` is `unclear`, and is never sent again by itself (a service step's attempt is read from the jobs its log
// holds instead: stepper.mts); an unpaid step's error is `failed`.
//
// PixelRiver's executors (executors/*.mts) run the commands' own work in-process, with a recorder (recorder.mts) in place
// of each command's own receipt: image, sprite.clean, sprite.check, sprite.place, sprite.frames and sprite.scale; the
// model steps build their step record from the command's library work (model.check, anim.check, image.subject,
// model.mark, model.pack, model.states, model.optimize); on the model stage, model.shot and rig.check
// (model-stage.mts); and `service` (executors/service.mts) runs a service step's pinned operation, whatever the
// operation. Each is loaded when it first runs. A
// run whose ready step has none stops there and says so. Tests hand the stepper's worker a table of stand-ins through
// PIXELRIVER_TEST_EXECUTORS (an absolute path to a module exporting `executors`), read by the rule the test key store
// keeps: only when PIXELRIVER_TEST=1, and refused for the default PixelRiver home (~/.pixelriver). That table is the whole
// table, so a test never reaches a provider through a step it did not stand in for (its `service` stands in for every
// service step); it may hold PixelRiver's own
// executors of the types that spend nothing beside its stand-ins (STEP_EXECUTORS, imported from this module), and is
// refused when it lists one of a type that can spend. Every finish of an attempt a stand-in ran
// carries `details.testExecutor: true`, so a run made by stand-ins says so.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isRecord } from '../guards.mts';
import { pixelriverHome } from '../services/home.mts';
import { homeTag } from '../services/keystore.mts';
import { cliErr } from '../services/ledger.mts';
import { stepType } from './step-types.mts';
import type { ServicePin } from './contracts.mts';
import type { CostRef, ProviderRef, RunLock, StepFile } from './receipts.mts';
import type { JobRef } from './step-inputs.mts';
import type { Cause } from './run-events.mts';
import type { TakeRef } from './run-events.mts';

/** One input file of a planned attempt: its port, its index in a list port, the file (absolute) and where it came from. */
export type PlanInput = { name: string; index?: number; file: string; from: { take: TakeRef } | { input: string } | { brought: string } };
/** One attempt of a tool or check step as the stepper planned it. */
export type StepPlan = {
  run: string; step: string; kind: 'tool' | 'check'; stepType: string; variant: string | null; cause: Cause;
  /** The type can spend money: `call-started` is in the log before the executor is called. */
  paid: boolean;
  inputs: PlanInput[];
  /** Every option the recipe, the preset and the run give, references filled in (a prompt file's text, an input's value). */
  options: Record<string, unknown>;
  /** A service step's: the operation the run pinned (its card, approval hash and the operation whole). */
  service?: ServicePin;
  /** A service step's job inputs: the job each one sends, made by an earlier service step at the provider. */
  jobs?: Record<string, JobRef>;
  /**
   * A service attempt taken up again (its worker gone, its time limit passed): the job its log names to poll again (its
   * stage, id and end of keeping, and the earlier stages' jobs), or null to send its creates again under the same
   * idempotency value (an operation with an idempotency header, or one whose create never went out).
   */
  resume?: { stage: string; job: string; keptUntil: string | null; jobs: Record<string, string> } | null;
  /** The service call is sent again knowing an earlier unclear one may have made a job (a resend, or the same idempotency value). */
  resend?: boolean;
};
/** What an executor is handed beside its plan. */
export type ExecutorContext = {
  root: string; run: string; attempt: number;
  /** An empty folder of the run (`runs/<id>/work/<step>-<attempt>/`), emptied once the takes are kept. */
  workDir: string;
  lock: RunLock;
  /**
   * Aborted when the attempt passes its limit: the executor ends what it started (a child process, through the child's
   * own handle) and settles; the worker waits for that before it goes on.
   */
  signal: AbortSignal;
};
/**
 * What an executor returns: a tool's files made (`done`), or a check's outcome with what it measured. Every field but
 * the outcome and the outputs (or `measured`) is optional; `resolved` is the whole option object as the work used it.
 */
export type ExecutorResult =
  | { outcome: 'done'; outputs: StepFile[]; resolved?: Record<string, unknown>; provider?: Partial<ProviderRef> | null; cost?: CostRef | null; details?: Record<string, unknown> | null; notes?: string[] }
  | { outcome: 'pass' | 'fail'; measured: Record<string, unknown>; resolved?: Record<string, unknown>; details?: Record<string, unknown> | null; notes?: string[]; error?: { code: string; message: string } };
/**
 * An executor: its result is checked by the stepper, so it is typed as what it is to the stepper, unknown. `limitSeconds`,
 * when it has one, states how long an attempt of this plan may take (several pictures, each a program run, take longer
 * than the step type's `maxSeconds`).
 */
export type Executor = ((plan: StepPlan, ctx: ExecutorContext) => Promise<unknown>) & { limitSeconds?: (plan: StepPlan) => number | null | Promise<number | null> };
export type ExecutorTable = Readonly<Record<string, Executor>>;

/** An executor loaded from its module when it first runs (a command that never runs a step never loads its work). */
function loaded(load: () => Promise<Executor>): Executor {
  // the options are held to the step type before the work starts (executors/common.mts)
  const run: Executor = async (plan, ctx) => {
    const [exec, common] = await Promise.all([load(), import('./executors/common.mts')]);
    common.checkStepOptions(plan);
    return exec(plan, ctx);
  };
  run.limitSeconds = async (plan) => {
    const exec = await load();
    return exec.limitSeconds ? exec.limitSeconds(plan) : null;
  };
  return run;
}

/** The key of the executor every service step runs with (no step type has it: a type's id has no such name). */
export const SERVICE_EXECUTOR = 'service';

/** The key of the executor a step runs with: a service step's is SERVICE_EXECUTOR, any other's its step type. */
export const executorKey = (plan: Pick<StepPlan, 'stepType' | 'service'>): string => (plan.service ? SERVICE_EXECUTOR : plan.stepType);

/**
 * The executors PixelRiver has, by step type, and `service` (SERVICE_EXECUTOR): the one the stepper picks for every
 * service step, whatever operation it runs. The runner holds a service step's options to its operation itself.
 */
export const STEP_EXECUTORS: ExecutorTable = Object.freeze(executorsByType({
  [SERVICE_EXECUTOR]: async (plan, ctx) => (await import('./executors/service.mts')).serviceStep(plan, ctx),
  image: loaded(async () => (await import('./executors/image.mts')).imageExecutor()),
  'sprite.clean': loaded(async () => (await import('./executors/sprite-clean.mts')).spriteCleanStep),
  'sprite.check': loaded(async () => (await import('./executors/sprite-check.mts')).spriteCheckStep),
  'sprite.place': loaded(async () => (await import('./executors/sprite-place.mts')).spritePlaceStep),
  'sprite.frames': loaded(async () => (await import('./executors/sprite-frames.mts')).spriteFramesStep),
  'sprite.scale': loaded(async () => (await import('./executors/sprite-scale.mts')).spriteScaleStep),
  'model.check': loaded(async () => (await import('./executors/model-check.mts')).modelCheckStep),
  'anim.check': loaded(async () => (await import('./executors/model-check.mts')).animCheckStep),
  'image.subject': loaded(async () => (await import('./executors/image-subject.mts')).imageSubjectStep),
  'model.mark': loaded(async () => (await import('./executors/model-mark.mts')).modelMarkStep),
  'model.pack': loaded(async () => (await import('./executors/model-pack.mts')).modelPackStep),
  'model.states': loaded(async () => (await import('./executors/model-pack.mts')).modelStatesStep),
  'model.optimize': loaded(async () => (await import('./executors/model-optimize.mts')).modelOptimizeExecutor()),
  'model.shot': loaded(async () => (await import('./executors/model-shot.mts')).modelShotStep),
  'rig.check': loaded(async () => (await import('./executors/rig-check.mts')).rigCheckStep),
}));

/** A table of executors with no prototype (a step type is never read from Object.prototype). */
function executorsByType(given: Readonly<Record<string, Executor>>): Record<string, Executor> {
  const table: Record<string, Executor> = Object.create(null);
  for (const [k, v] of Object.entries(given)) table[k] = v;
  return table;
}
/** The test-only switch naming a module of stand-in executors. */
export const TEST_EXECUTORS_ENV = 'PIXELRIVER_TEST_EXECUTORS';
/** The executors a test switch put in a table: their attempts are marked. */
const STAND_INS = new WeakSet<Executor>();
/** Whether an executor is a stand-in from PIXELRIVER_TEST_EXECUTORS. */
export const isTestExecutor = (fn: Executor) => STAND_INS.has(fn);

/**
 * The executors a stepper runs with: PixelRiver's own; under a test run (PIXELRIVER_TEST=1) with PIXELRIVER_TEST_EXECUTORS
 * set to an absolute path and a PixelRiver home other than the default one, that module's `executors` (an object of
 * functions by step type) and nothing else: a stand-in is marked, one of PixelRiver's own (from STEP_EXECUTORS) is not.
 * Refused (`test-executors`) for the default home, when that module does not load or holds no such object, and when it
 * lists one of PixelRiver's own executors of a type that can spend.
 */
export async function executorTable(env: Readonly<Record<string, string | undefined>> = process.env): Promise<ExecutorTable> {
  const file = env.PIXELRIVER_TEST === '1' ? env[TEST_EXECUTORS_ENV] : undefined;
  if (!file) return STEP_EXECUTORS;
  const fix = `${TEST_EXECUTORS_ENV} names an absolute path to a module that exports executors: { '<step type>': async (plan, ctx) => result }`;
  if (!path.isAbsolute(file)) throw cliErr(`${TEST_EXECUTORS_ENV} is not an absolute path`, 'test-executors', fix);
  if (homeTag(pixelriverHome({ ...env })) === null) throw cliErr(`${TEST_EXECUTORS_ENV} loads code in place of PixelRiver's own steps, so it is refused for the default PixelRiver home (~/.pixelriver)`, 'test-executors', `set PIXELRIVER_HOME to a test folder, or unset PIXELRIVER_TEST and ${TEST_EXECUTORS_ENV}`);
  let mod: unknown;
  try {
    mod = await import(pathToFileURL(file).href);
  } catch (err) {
    throw cliErr(`the stand-in executors in ${TEST_EXECUTORS_ENV} did not load (${err instanceof Error ? err.message : String(err)})`, 'test-executors', fix);
  }
  const given = isRecord(mod) ? mod.executors : undefined;
  if (!isRecord(given)) throw cliErr(`the module in ${TEST_EXECUTORS_ENV} exports no executors object`, 'test-executors', fix);
  const table: Record<string, Executor> = Object.create(null);
  for (const [k, fn] of Object.entries(given)) {
    if (typeof fn !== 'function') throw cliErr(`the stand-in executor for ${k} is not a function`, 'test-executors', fix);
    // PixelRiver's own executor of a type that can spend never runs under the switch: a test reaches no provider by it
    const own = Object.entries(STEP_EXECUTORS).find(([, e]) => e === fn);
    // (the service executor runs a provider card's operations, which can spend)
    if (own && (own[0] === SERVICE_EXECUTOR || stepType(own[0])?.paid)) throw cliErr(`the module in ${TEST_EXECUTORS_ENV} lists PixelRiver's own ${own[0]} step, which can spend money, so it is refused`, 'test-executors', `stand in for ${own[0]} with a function of the test's own`);
    if (own && own[0] === k) {
      table[k] = own[1];
      continue;
    }
    const stand: Executor = async (plan, ctx) => Reflect.apply(fn, undefined, [plan, ctx]);
    STAND_INS.add(stand);
    table[k] = stand;
  }
  return Object.freeze(table);
}
