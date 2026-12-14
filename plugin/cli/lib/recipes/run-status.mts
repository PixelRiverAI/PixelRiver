// What `pixelriver recipe status <run> --json` says of one run, as data: the computed view, the damage, the lock, the
// step that runs now with its time against the usual, the choices not folded yet, the takes of a pick that waits (with
// their kept files, project-relative), the agent work that waits, the runs forked from it, the fork that replaced it
// and where `provenance move` or `retire` took what it shipped, why each check that failed failed (and why the step it
// waits on failed, with the numbers its refusal measured), and the provider jobs
// of its service steps (when each last answered, until when its result is kept), and the last approval or set-aside of
// a result that still waits that was ignored, with why. The status command (commands/recipe-run.mts) and the
// Workshop's dock in Home (./workshop-data.mts) both build it here, so they never disagree.
// It reads the run's choices, its lock, the moves log and (for the agent work) its kept inputs; the forks and the step
// that runs now are handed in, since each caller has its own cheapest way to know them.
import path from 'node:path';
import { isRecord } from '../guards.mts';
import { toPosix } from '../paths.mts';
import { readChoices, unfoldedChoices } from './choices.mts';
import type { RunNow } from './choices.mts';
import { movedTo } from './moves.mts';
import { readRun, RUNS_DIR } from './receipts.mts';
import { isRefusalMeasure } from './run-events.mts';
import type { RefusalMeasure } from './run-events.mts';
import type { LockState } from './run-lock.mts';
import type { RunView } from './run-state.mts';
import { serviceJobsOf } from './service-jobs.mts';
import type { StepJobs } from './service-jobs.mts';
import { agentWork } from './stepper.mts';
import type { AgentWork } from './stepper.mts';
import { artOf } from './take-art.mts';
import type { TakeArt } from './take-art.mts';
import { candidatesOf } from './takes.mts';
import type { Running } from './worker.mts';

/** One run's status as data (what `recipe status <run> --json` answers, without the Home link it adds). */
export type RunStatusData = {
  run: string; computed: RunView; damaged: string[]; lock: LockState; running: Running | null;
  unfolded: Array<{ name: string; kind: string | null }>;
  /** A pick's candidates: each take, its kept file, and how the run's clean will find it (take-art.mts; null when not measured). */
  candidates: Candidate[];
  agent: AgentWork | null;
  forks: Array<{ run: string; step: string }>;
  /** The fork of this open run that shipped its result (so nothing here is needed), or null. */
  replacedBy: string | null;
  moved: Array<{ result: string; from: string; path: string; retired: boolean }>;
  /** Each check of the run whose latest attempt failed: why, as it recorded it. */
  failedChecks: FailedCheck[];
  /** The step (not a check) the run waits on because it failed or is unclear: its latest attempt's error, or null. */
  failure: StepFailure | null;
  /**
   * The provider jobs of each service step's latest attempt (service-jobs.mts): each job, until when its result is kept,
   * when the provider last answered, and a create whose answer was lost.
   */
  jobs: StepJobs[];
  /** The last approval or set-aside the fold ignored of each result that still waits, with why (ignoredVerdicts). */
  ignored: IgnoredVerdict[];
};

/** An approval or a set-aside of a result the fold ignored: its choice file, and why as the log says it. */
export type IgnoredVerdict = { result: string; choice: string; kind: 'approve' | 'set-aside'; why: string };

/**
 * A check whose latest attempt failed: its error code, the problems it named (its error's message, one per `; `-part,
 * as Home's approval page and the Workshop's dock read them) and what it measured (its plain values).
 */
export type FailedCheck = { step: string; attempt: number; code: string | null; problems: string[]; measured: Record<string, string | number | boolean> };

/** Every check of a run whose latest attempt (not made stale) failed, in the run's order, with why. */
export function failedChecksOf(cur: RunNow): FailedCheck[] {
  return cur.view.steps.flatMap((s) => {
    const m = cur.model.steps.get(s.id);
    if (m?.kind !== 'check' || s.state === 'skipped') return [];
    const a = m.attempts.filter((x) => !x.stale && x.finished).at(-1);
    const f = a?.finished;
    if (!a || !f || f.outcome !== 'fail') return [];
    const err = isRecord(f.error) ? f.error : null;
    const measured: Record<string, string | number | boolean> = {};
    if (isRecord(f.measured)) for (const [k, v] of Object.entries(f.measured)) if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') measured[k] = v;
    const problems = (typeof err?.message === 'string' ? err.message : '').split('; ').map((x) => x.trim()).filter(Boolean);
    return [{ step: s.id, attempt: a.attempt, code: typeof err?.code === 'string' ? err.code : null, problems, measured }];
  });
}

/** Why the step a run waits on failed or is unclear: its latest attempt's error code and message, and the numbers its refusal measured. */
export type StepFailure = { step: string; attempt: number; code: string; message: string; measured: RefusalMeasure | null };

/** The step (not a check: failedChecksOf says those) a run waits on because it failed or is unclear, with its latest attempt's error; else null. */
export function failureOf(cur: RunNow): StepFailure | null {
  const w = cur.view.waitsOn;
  if (w === null || (w.kind !== 'failed' && w.kind !== 'unclear')) return null;
  const m = cur.model.steps.get(w.step);
  if (!m || m.kind === 'check') return null;
  const a = m.attempts.filter((x) => !x.stale).at(-1);
  const err = a?.finished?.error;
  if (!a || !isRecord(err) || typeof err.code !== 'string' || typeof err.message !== 'string') return null;
  return { step: w.step, attempt: a.attempt, code: err.code, message: err.message, measured: isRefusalMeasure(err.measured) ? err.measured : null };
}

/** A take written as the commands take it: `<attempt>` or `<attempt>:<index>`. */
export const takeWord = (t: { attempt: number; index?: number }) => `${t.attempt}${t.index !== undefined ? `:${t.index}` : ''}`;

/** A candidate of a pick: the take as the commands take it, its kept file (project-relative), its art measure or null. */
export type Candidate = { take: string; file: string; art: TakeArt | null };

/** The candidates of a choose as `<attempt>:<index>` with their kept files, project-relative, and each take's art measure. */
export function candidateLines(cur: RunNow, run: string, step: string): Candidate[] {
  return candidatesOf(cur.model, step).map((t) => ({ take: takeWord(t), file: `${toPosix(RUNS_DIR)}/${t.run ?? run}/${t.take}`, art: artOf(cur.model, t) }));
}

/** Each shipped result of a run whose file `provenance move` or `retire` moved since it shipped: where it is now. */
export function shippedNow(root: string, cur: RunNow): Array<{ result: string; from: string; path: string; retired: boolean }> {
  return cur.view.results.flatMap((r) => {
    if (!r.shipped) return [];
    const at = cur.events.findLast((x) => x.type === 'shipped' && x.result === r.name)?.at;
    const moved = typeof at === 'string' ? movedTo(root, r.shipped.path, r.shipped.hash, at) : null;
    return moved ? [{ result: r.name, from: r.shipped.path, ...moved }] : [];
  });
}

/**
 * The step of a run that is started or calling, with its elapsed time and the usual time for its type (`usual` says
 * it: worker.mts usualSeconds reads the newest runs, a caller that has them read already passes its own).
 */
export function runningOf(cur: RunNow, now: number, usual: (stepType: string) => Running['usual']): Running | null {
  const s = cur.view.steps.find((x) => x.state === 'started' || x.state === 'calling');
  if (!s || (s.state !== 'started' && s.state !== 'calling')) return null;
  const a = cur.model.steps.get(s.id)?.attempts.filter((x) => !x.stale).at(-1);
  const at = a ? Date.parse(a.started.at) : NaN;
  return { step: s.id, stepType: s.stepType, attempt: a?.attempt ?? 0, state: s.state, seconds: Number.isFinite(at) ? Math.max(0, Math.round((now - at) / 1000)) : 0, usual: s.stepType ? usual(s.stepType) : null };
}

/**
 * One run's status as data. `forks` are the runs forked from it (forks.mts forksOf, or a caller's own reading of the
 * headers); `stateOf` says a fork's seal state (by default its log read again); `running` the step that runs now.
 */
export function runStatusData(projectRoot: string, cur: RunNow, { lock, forks, running, stateOf }: { lock: LockState; forks: ReadonlyArray<{ run: string; step: string }>; running: Running | null; stateOf?: (run: string) => string | null }): RunStatusData {
  const root = path.resolve(projectRoot);
  const run = cur.header.id;
  const state = stateOf ?? ((id: string) => readRun(root, id)?.state ?? null);
  const unfolded = unfoldedChoices(root, run, cur.events).map((c) => ({ name: c.name, kind: c.choice?.kind ?? null }));
  const w = cur.view.waitsOn;
  const candidates = w?.kind === 'pick' && !cur.damaged.length ? candidateLines(cur, run, w.step) : [];
  const agent = w?.kind === 'agent' && !cur.damaged.length ? agentWork(root, cur, w.step) : null;
  // an open run a fork of which shipped its result: the fork replaced it, and a cancel closes it
  const replacedBy = cur.view.sealed === null && !cur.view.cancelled ? forks.find((f) => state(f.run) === 'approved') : undefined;
  return { run, computed: cur.view, damaged: cur.damaged, lock, running, unfolded, candidates, agent, forks: [...forks], replacedBy: replacedBy?.run ?? null, moved: shippedNow(root, cur), failedChecks: failedChecksOf(cur), failure: failureOf(cur), jobs: cur.damaged.length ? [] : serviceJobsOf(root, cur), ignored: ignoredVerdicts(root, cur) };
}

/**
 * The last approval or set-aside of each result that still waits (neither approved nor set aside) that the fold ignored,
 * with why: the choice file read again for its result, since the log's line names only the file.
 */
export function ignoredVerdicts(projectRoot: string, cur: RunNow): IgnoredVerdict[] {
  if (cur.view.sealed !== null || cur.view.cancelled) return [];
  const lines = cur.events.flatMap((ev) => (ev.type === 'choice-ignored' && typeof ev.choice === 'string' ? [{ choice: ev.choice, why: String(ev.why) }] : []));
  if (!lines.length) return [];
  const byName = new Map(readChoices(projectRoot, cur.header.id).map((c) => [c.name, c.choice]));
  const out = new Map<string, IgnoredVerdict>();
  for (const l of lines) {
    const c = byName.get(l.choice);
    if (!c || (c.kind !== 'approve' && c.kind !== 'set-aside') || c.result === null) continue;
    const r = cur.view.results.find((x) => x.name === c.result);
    if (r && r.approved === null && r.setAside === null) out.set(r.name, { result: r.name, choice: l.choice, kind: c.kind, why: l.why });
  }
  return [...out.values()];
}
