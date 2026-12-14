// `pixelriver _recipe-worker <run> [--no-spend]` (hidden): a recipe run's worker. `recipe run`, `recipe advance` and
// `recipe reroll` start it detached (recipes/worker.mts startWorker) with no stdio of theirs; Home starts it with
// `--no-spend` after the person's approval or pick (recipes/worker.mts homeFinishBlock): it then starts no step that can
// spend, calls a service or is not local work (a type marked `fromHome`). It writes its own log, the run's
// stepper.log: everything this process prints (its own lines, and whatever an executor prints) passes the receipt
// store's redaction backstop and the machine-path scrub first, and the file keeps its newest MAX_LOG_BYTES. It takes
// the run's lock (or leaves at once when a live worker holds it), advances the run with the executor table
// (recipes/executors.mts), writing a line as each thing happens, releases the lock and exits; after an attempt that ran
// past its step type's limit it exits at once, so the work still pending in it dies with it.
import { appendFileSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { usage } from '../output.mts';
import { executorTable, TEST_EXECUTORS_ENV } from '../recipes/executors.mts';
import { machinePathScrubber, RUNS_DIR } from '../recipes/receipts.mts';
import { RUN_ID_RE } from '../recipes/run-events.mts';
import { takeRunLock } from '../recipes/run-lock.mts';
import { advance } from '../recipes/stepper.mts';
import { STEPPER_LOG } from '../recipes/worker.mts';
import { makeRedactor } from '../services/redact.mts';
import type { CommandContext, CommandResult } from './index.mts';
import { gameRoot } from './library.mts';

/** The most a run's stepper.log keeps: its newest bytes. */
export const MAX_LOG_BYTES = 1024 * 1024;

/**
 * Send everything this process writes to stdout and stderr to `file`, each line redacted (the `sk-` backstop) and without
 * the machine's part of its paths, and keep the file to its newest MAX_LOG_BYTES (cut at a line).
 */
function logTo(file: string, root: string): void {
  const redact = makeRedactor([]).redact;
  const scrub = machinePathScrubber(root);
  let size = 0;
  try {
    size = statSync(file).size;
  } catch {
    size = 0;
  }
  const write = (chunk: unknown): boolean => {
    const text = typeof chunk === 'string' ? chunk : Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
    const clean = text.split('\n').map((l) => scrub(redact(l))).join('\n');
    try {
      appendFileSync(file, clean);
      size += Buffer.byteLength(clean);
      if (size > MAX_LOG_BYTES + MAX_LOG_BYTES / 8) {
        const bytes = readFileSync(file);
        const from = bytes.indexOf(0x0a, bytes.length - MAX_LOG_BYTES);
        const kept = from < 0 ? bytes.subarray(bytes.length - MAX_LOG_BYTES) : bytes.subarray(from + 1);
        writeFileSync(file, kept);
        size = kept.length;
      }
    } catch {
      // a log line that cannot be written is lost; the run's own log is the record
    }
    return true;
  };
  for (const stream of [process.stdout, process.stderr]) Object.defineProperty(stream, 'write', { value: write, configurable: true, writable: true });
}

export async function run(ctx: CommandContext & { env?: Record<string, string | undefined> }): Promise<CommandResult> {
  const [run, ...rest] = ctx.argv;
  if (!run || rest.length || !RUN_ID_RE.test(run)) usage('pixelriver _recipe-worker takes one run id');
  // --no-spend (the worker Home starts): no step that can spend, nor a service step, is started
  const spend = ctx.flags.spend !== false;
  const root = gameRoot(ctx.cwd);
  const env = ctx.env ?? process.env;
  // only the process the CLI started writes its own log (a test calling main in-process keeps its streams)
  if (ctx.stdout === process.stdout) logTo(path.join(root, RUNS_DIR, run, STEPPER_LOG), root);
  const say = (line: string) => ctx.stdout.write(`${new Date().toISOString()} ${line}\n`);
  const taken = takeRunLock(root, run, { command: 'recipe worker' });
  if ('held' in taken) {
    say(`run ${run} is held by another worker (pid ${taken.held.pid}, last seen ${taken.held.ageSec} s ago): this one leaves it`);
    return { data: { run, held: taken.held }, silent: true };
  }
  say(`worker ${process.pid} holds run ${run}${spend ? '' : ' (started from Home: it runs local work alone, nothing that can spend)'}`);
  let timedOut = false;
  try {
    const executors = await executorTable(env);
    if (env.PIXELRIVER_TEST === '1' && env[TEST_EXECUTORS_ENV]) say(`stand-in executors from ${TEST_EXECUTORS_ENV} run this run's steps (a test)`);
    const result = await advance(root, run, { executors, lock: taken.lock, log: say, env, spend });
    timedOut = result.stopped.why === 'timeout';
    return { data: result, silent: true };
  } finally {
    taken.lock.release();
    say(`worker ${process.pid} released run ${run}`);
    // an attempt past its limit is still running in this process: it ends with it
    if (timedOut) process.exit(3);
  }
}
