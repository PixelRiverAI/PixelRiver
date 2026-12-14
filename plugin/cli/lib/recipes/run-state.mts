// The computed state of a recipe run: a pure function of its header and its log, with no clock, no lock and no file
// read. Each step's state comes from the run model (takes.mts); this module sums the run up:
//   status    `working` (a step is ready, started or calling, or an approved result has its path and waits to be
//             shipped), `waiting` (on someone: `waitsOn` says on what), `finished` (nothing left but the seal: every
//             result approved and shipped or set aside, or the step the run stops at done), `cancelled`, or `stuck`
//             (none of these: `stuck` says which steps are blocked on what)
//   next      the steps the stepper may run now (none once the run is cancelled)
//   waitsOn   the first step in recipe order that waits on someone (`agent`, `pick`, `unclear`, `failed`), else a result
//             that waits for approval (`checkFailed` and the check when a check of it failed: then only an approval by
//             the person counts), else an approved result with no path in the game (`path`). A run with a stop-at step
//             asks no approval: it is finished once every step up to it is done, and a check that failed waits as failed
// A result's path in the game is the header's, or the newest given since (an `out` line, an approval's `out`).
// The results of a run started at a step (`--from`) or forked are the ones it works on: a result is the run's when its
// own step, a step that step descends from, or a step that reads it (a check, a placed picture) runs in it (is neither
// skipped nor reused); the others (`outside`) wait for no approval, ship nothing and are not counted by the seal.
// A check that failed counts against each result that descends from what it read (or that it descends from): such a
// result is the person's alone, with the check named. A result with parts (other outputs of its step, or of another
// step with a suffix of their own, shipped beside it) is shipped once its main file's `shipped` line and each part's are
// logged; parts are shipped first. A part from another step is judged with the result: a check that counts against its
// step counts against the result, the result is ready once that step's chain is settled too, and a run that makes the
// part again works on the result (while its own step is made).
// A result's take is its current take. An approval or a set-aside names the take it was given for and counts only
// while that take is still the result's current take; the newest that counts decides. An approval also counts only when
// it came after the current take of each part from another step (a part made again since was never judged). Whether a
// started or calling step is running now is not state: the lock's heartbeat says that.
import { isRecord } from '../guards.mts';
import { parseRef } from './check.mts';
import { partsOf } from './recipe-file.mts';
import type { RecipeResult } from './recipe-file.mts';
import { askedSkips, own, skipAsker } from './run-header.mts';
import type { RecipeRunHeader } from './run-header.mts';
import { isTakeRef } from './run-events.mts';
import type { RunEvent, TakeRef } from './run-events.mts';
import { askedSkip, checkName, chooseSource, countsAgainst, currentTake, forkBase, madeBy, readsToJudge, runModel, throughRef, worksOnResult } from './takes.mts';
import type { RunModel, SkipReason, StepStateName, Take } from './takes.mts';

export type { SkipReason, StepStateName };
export type StepView = {
  id: string; stage: string; title: string; kind: string | null; variant: string | null; stepType: string | null;
  state: StepStateName; skipped: SkipReason | null;
  /** Every attempt's number, and those that are not stale. */
  attempts: number[]; live: number[];
  /** Ready (or the agent's turn) again because a retry is due. */
  retryDue: boolean;
  /** Reused from a parent run. */
  reused: boolean;
};
export type Verdict = { by: string; rule: string | null; why: string | null; via: string; at: string; take: TakeRef };
/** A part of a result: its name, the step it comes from, its current take, and its `shipped` line. */
export type PartView = { name: string; step: string; take: (TakeRef & { hash: string }) | null; shipped: { path: string; hash: string } | null };
export type ResultView = {
  name: string;
  /** The step the result comes from, and its current take (null: none yet). */
  step: string | null; take: (TakeRef & { hash: string }) | null;
  approved: Verdict | null; setAside: Verdict | null;
  /** The checks of it that failed: only an approval by the person counts then. */
  failedChecks: string[];
  /** The checks that would judge it that the run was asked to skip (header skipBy says who): they never ran, so passed nothing. */
  skippedChecks: string[];
  /**
   * The path it ships to (the newest given: an `out` line or an approval's, else the header's) and whether a file there
   * may be retired; its main file's `shipped` line once every part's is logged too (else null).
   */
  out: string | null; replace: boolean; shipped: { path: string; hash: string } | null;
  /** Its parts, each shipped beside the main file with its own extension. */
  parts: PartView[];
  /** The notes of the attempt that made its current take in this run (a cleaner's resample among them), for whoever approves it. */
  notes: string[];
  /** The checks that read it (or what it is made from), and their warnings, each `check <id>: <warning>`. */
  checks: string[]; warnings: string[];
  /**
   * Its own chain is settled: its step, the steps that step descends from, the checks and evidence that read it and the
   * checks that count against it are each done, failed or skipped, whatever other results are doing: it may be judged.
   */
  ready: boolean;
  /** Left unmade when the run was cancelled after another result shipped (the run is sealed approved without it). */
  dropped: boolean;
};
export type WaitsOn = null
  | { kind: 'agent' | 'pick' | 'unclear'; step: string }
  /** A failed step; for a check, `holds` the steps that can spend it keeps from starting and `read` what it read (when it holds any). */
  | { kind: 'failed'; step: string; holds?: string[]; read?: string[] }
  | { kind: 'approval'; result: string; checkFailed: boolean; check: string | null }
  | { kind: 'path'; result: string };
export type RunStatus = 'working' | 'waiting' | 'finished' | 'cancelled' | 'stuck';
export type RunView = {
  status: RunStatus;
  /** The seal's state, or null while the run is open. */
  sealed: string | null;
  cancelled: boolean;
  /** The fork whose approved result closed this run (cancelled as superseded by it, never as failed); absent otherwise. */
  supersededBy?: string;
  /** Every step done or skipped (a check that failed counts as settled once its result waits for approval). */
  finished: boolean;
  next: string[];
  /** Approved results with a path, not shipped yet: the stepper ships them. */
  ship: string[];
  waitsOn: WaitsOn;
  /** Why a stuck run cannot go on: each blocked step and what it waits for. */
  stuck: Array<{ step: string; why: string }>;
  /** The results this run works on (all of them, but in a run started at a step or forked: see the head). */
  steps: StepView[]; results: ResultView[];
  /** The recipe's results this run does not work on (a run started at a step, or a fork): nothing of them waits or ships. */
  outside: string[];
  problems: string[];
};

const str = (v: unknown) => (typeof v === 'string' ? v : null);
const refOf = (t: Take): TakeRef & { hash: string } => ({ step: t.step, attempt: t.attempt, output: t.output, ...(t.index !== undefined ? { index: t.index } : {}), ...(t.run !== null ? { run: t.run } : {}), hash: t.hash });
const sameRef = (a: TakeRef, b: TakeRef) => a.step === b.step && a.attempt === b.attempt && a.output === b.output && (a.index ?? null) === (b.index ?? null) && (a.run ?? null) === (b.run ?? null);

/**
 * A result's current take and the step it comes from: the first of its references whose step was not skipped (one the
 * owner skipped read through its pass-through, takes.mts throughRef).
 */
export function resultTake(model: RunModel, refs: readonly string[]): { step: string | null; take: Take | null } {
  for (const given of refs) {
    const ref = throughRef(model.recipe, askedSkips(model.header), given);
    const p = parseRef(ref);
    if (p?.kind !== 'step') continue;
    const s = model.steps.get(p.step);
    if (!s || s.state === 'skipped') continue;
    const output = p.output ?? (s.body?.kind === 'choose' ? null : (madeBy(s)[0] ?? null));
    return { step: p.step, take: currentTake(model, p.step, output) };
  }
  return { step: null, take: null };
}


/**
 * Whether a result is one the run works on: always in a run from the first step; in a run started at a step or a fork,
 * when one of the steps it comes from, a step that one descends from, or a step that reads it runs in it (neither skipped
 * nor reused), or such a step of a part from another step while the result's own step is made (takes.mts worksOnResult).
 * By the recipe as written (`statics`), so a reused step's reads count.
 */
export function runsResult(model: RunModel, r: Pick<RecipeResult, 'from' | 'refs' | 'parts'>): boolean {
  if (model.header.entry === null && model.header.parent === null) return true;
  // a fork's results come from the step it is at and what descends from it (at a check, also the steps after what it
  // read that it held and were never made: takes.mts forkBase): a check it runs again because it did not pass in the
  // parent adds none
  const at = model.header.parent?.step ?? null;
  const base = at === null ? null : forkBase(model.recipe, model.header.variants, model, at, (id) => {
    const m = model.steps.get(id);
    return m !== undefined && (m.reused !== null || m.pickReused !== null);
  });
  const runs = (id: string) => {
    const m = model.steps.get(id);
    if (base !== null && !base.has(id)) return false;
    return m !== undefined && m.state !== 'skipped' && m.reused === null && m.pickReused === null;
  };
  return worksOnResult(throughResult(model, r), model, runs, (id) => readsToJudge(model.recipe, model.header, id), (id) => model.steps.get(id)?.state !== 'skipped');
}

/**
 * The checks that would judge a result and never ran because the run was asked to skip them, with who asked (`owner`: the
 * person, `agent`: the agent on its own) and the words a page shows ("Not checked: step check, skipped by the agent on its
 * own"); null when none was skipped. A page, the receipt and the CLI say it beside the approval it waits for.
 */
export type NotChecked = { checks: string[]; by: 'owner' | 'agent'; say: string };
export function notCheckedOf(header: Pick<RecipeRunHeader, 'skipBy'>, r: Pick<ResultView, 'skippedChecks'>): NotChecked | null {
  if (!r.skippedChecks.length) return null;
  const by = skipAsker(header).by === 'person' ? 'owner' : 'agent';
  return { checks: [...r.skippedChecks], by, say: `Not checked: ${r.skippedChecks.map(checkName).join(', ')}, skipped by ${by === 'owner' ? 'the owner' : 'the agent on its own'}` };
}

/** A result with its references and parts read through the pass-throughs of the steps the owner skipped (takes.mts throughRef). */
export function throughResult<R extends Pick<RecipeResult, 'from' | 'refs' | 'parts'>>(model: Pick<RunModel, 'recipe' | 'header'>, r: R): R {
  const skipped = askedSkips(model.header);
  if (!skipped.length) return r;
  const t = (ref: string) => throughRef(model.recipe, skipped, ref);
  return { ...r, from: t(r.from), refs: r.refs.map(t), ...(r.parts ? { parts: r.parts.map((p) => ({ ...p, from: t(p.from) })) } : {}) };
}

/**
 * The parts from another step a run cannot make for a result it makes (in its first state the part's step is skipped
 * while the result's own step is not), each with the step a run starts at to make both: the latest step both are, or
 * descend from (null when none is: then the first step).
 */
export function partsCut(model: RunModel, r: Pick<RecipeResult, 'from' | 'refs' | 'parts'>): Array<{ part: string; step: string; start: string | null }> {
  const { step } = resultTake(model, r.refs);
  if (step === null) return [];
  const under = (a: string, b: string) => a === b || model.statics.get(b)?.has(a) === true;
  return partsOf(r).flatMap((p) => {
    if (p.suffix === null || p.step === step || model.steps.get(p.step)?.state !== 'skipped') return [];
    return [{ part: p.name, step: p.step, start: model.order.findLast((x) => under(x, p.step) && under(x, step)) ?? null }];
  });
}

/**
 * The log line from which a take is its step's current one: its attempt's finish, or the newest pick of a choose over
 * its step when that came later. 0 for a take carried from another run (a fork's reuse), which the run holds from its start.
 */
function currentSince(model: RunModel, t: Take): number {
  if (t.run !== null) return 0;
  const finished = model.events.findLast((e) => e.type === 'step-finished' && e.step === t.step && e.attempt === t.attempt)?.n ?? 0;
  const picked = model.events.findLast((e) => e.type === 'picked' && typeof e.step === 'string' && chooseSource(model, e.step)?.step === t.step)?.n ?? 0;
  return Math.max(finished, picked);
}

/** The computed state of a recipe run from its header and the events up to its seal. */
export function runState(header: RecipeRunHeader, events: readonly RunEvent[]): RunView {
  const seal = events.find((e) => e.type === 'sealed');
  // a run cancelled after a result shipped is sealed approved, the results still unmade dropped: it is not cancelled
  const cancelled = seal ? seal.state === 'cancelled' : events.some((e) => e.type === 'cancelled');
  const ended = events.some((e) => e.type === 'cancelled') && seal?.state === 'approved';
  const by = events.find((e) => e.type === 'cancelled')?.supersededBy;
  const superseded = typeof by === 'string' ? { supersededBy: by } : {};
  const model = runModel(header, events);
  const empty = { next: [], ship: [], waitsOn: null, stuck: [], steps: [], results: [], outside: [] };
  if (!model) return { ...empty, status: seal ? (cancelled ? 'cancelled' : 'finished') : 'stuck', sealed: seal ? String(seal.state) : null, cancelled, ...superseded, finished: false, problems: ['the recipe the run pinned does not parse'] };
  const steps: StepView[] = model.order.flatMap((id) => {
    const m = model.steps.get(id);
    if (!m) return [];
    const state: StepStateName = cancelled && m.state === 'ready' ? 'blocked' : m.state;
    return [{
      id, stage: m.step.stage, title: m.step.title, kind: m.kind, variant: m.variant, stepType: m.body && (m.body.kind === 'tool' || m.body.kind === 'check') ? m.body.type : null,
      state, skipped: m.skipped, attempts: m.attempts.map((a) => a.attempt), live: m.attempts.filter((a) => !a.stale).map((a) => a.attempt),
      retryDue: m.retryDue && !cancelled, reused: m.reused !== null || m.pickReused !== null,
    }];
  });
  // the results this run works on: the current take, the checks of it that failed, the verdict that counts
  const mine = model.recipe.results.filter((r) => runsResult(model, r));
  const outside = model.recipe.results.filter((r) => !mine.includes(r)).map((r) => r.name);
  const results: ResultView[] = mine.map((r) => {
    const { step, take } = resultTake(model, r.refs);
    // each part's current take: a short part's from the result's own attempt, a long part's from its own step (none
    // while that step is skipped)
    const specs = partsOf(r);
    const partTakes = specs.map((p) => {
      if (p.suffix === null) return step === p.step ? currentTake(model, p.step, p.output) : null;
      return model.steps.get(p.step)?.state === 'skipped' ? null : currentTake(model, p.step, p.output);
    });
    // the steps the result's files come from: its own, and each long part's
    const from = step === null ? [] : [step, ...specs.filter((p) => p.suffix !== null && p.step !== step).map((p) => p.step)];
    // a check counts against the result when it read the output of a step its files come from, or what such a step
    // descends from (takes.mts countsAgainst); one that only sits below it through other steps does not
    const reading = (m: { id: string }) => from.some((st) => countsAgainst(m.id, st, model));
    // an approval counts only when it came after each long part's current take
    const partsSince = Math.max(0, ...specs.flatMap((p, i) => {
      const t = partTakes[i];
      return p.suffix !== null && t ? [currentSince(model, t)] : [];
    }));
    const failedChecks = step === null ? [] : model.order.filter((id) => {
      const m = model.steps.get(id);
      return m?.checkFailed === true && reading(m);
    });
    // the checks that would judge it, skipped as asked (by the owner or the agent): never run, never passed
    const skippedChecks = step === null ? [] : model.order.filter((id) => {
      const m = model.steps.get(id);
      return m?.kind === 'check' && askedSkip(m.skipped) && reading(m);
    });
    // the checks that read it, and their warnings from each one's latest attempt that finished
    const checks = step === null ? [] : model.order.filter((id) => {
      const m = model.steps.get(id);
      return m?.kind === 'check' && reading(m);
    });
    const warnings = checks.flatMap((id) => {
      const m = model.steps.get(id);
      if (!m) return [];
      const notes = m.attempts.filter((a) => !a.stale && a.finished).at(-1)?.finished?.notes;
      return Array.isArray(notes) ? notes.filter((n): n is string => typeof n === 'string').map((n) => `check ${id}: ${n}`) : [];
    });
    const verdicts = model.events.filter((e) => (e.type === 'approved' || e.type === 'set-aside') && e.result === r.name);
    const counting = verdicts.filter((e) => take !== null && isTakeRef(e.take) && sameRef(e.take, refOf(take)) && (e.type === 'set-aside' || ((!failedChecks.length || e.by === 'person') && e.n > partsSince)));
    const last = counting.at(-1);
    const verdict = (e: RunEvent): Verdict | null => (isTakeRef(e.take) ? { by: String(e.by), rule: str(e.rule), why: str(e.why), via: String(e.via), at: e.at, take: e.take } : null);
    // the main file's shipped line and each part's (a line with `part` is a part's)
    const lineOf = (part: string | null) => model.events.filter((e) => e.type === 'shipped' && e.result === r.name && (e.part ?? null) === part).at(-1);
    const shippedOf = (e: RunEvent | undefined) => (e && typeof e.path === 'string' && typeof e.hash === 'string' ? { path: e.path, hash: e.hash } : null);
    const parts: PartView[] = specs.map((p, i) => {
      const t = partTakes[i];
      return { name: p.name, step: p.step, take: t ? refOf(t) : null, shipped: shippedOf(lineOf(p.name)) };
    });
    const main = shippedOf(lineOf(null));
    // the notes of the attempt that made it: this run's line, or the record a fork's reused step keeps of it (a fork of a
    // fork too), so a resample's note travels with the result whatever run made it
    const made = take && take.run === null ? model.events.findLast((e) => e.type === 'step-finished' && e.step === take.step && e.attempt === take.attempt) : undefined;
    const records = take && take.run !== null ? model.steps.get(take.step)?.reused?.records : undefined;
    const kept = take && Array.isArray(records) ? records.find((x) => isRecord(x) && x.attempt === take.attempt) : undefined;
    const madeNotes = made ? made.notes : isRecord(kept) ? kept.notes : undefined;
    const notes = Array.isArray(madeNotes) ? madeNotes.filter((n): n is string => typeof n === 'string') : [];
    // the path in force: the header's, then each path given after (an `out` line, an approval's `out`), the newest last
    let out = own(header.out, r.name) ?? null;
    let replace = false;
    for (const e of model.events) {
      // an approval's path counts only while the approval does (its take is still the result's)
      if ((e.type !== 'out' && (e.type !== 'approved' || !counting.includes(e))) || e.result !== r.name) continue;
      const given = e.type === 'out' ? e.path : e.out;
      if (typeof given === 'string') {
        out = given;
        replace = e.replace === true;
      } else if (e.replace === true) replace = true;
    }
    // its own chain: the steps its files come from, what those descend from, the checks and evidence that read them, the
    // checks that count against it
    const chain = from.flatMap((st) => [st, ...(model.statics.get(st) ?? []), ...model.order.filter((id) => (readsToJudge(model.recipe, header, id) && (model.direct.get(id) ?? []).includes(st)) || (model.steps.get(id)?.kind === 'check' && reading({ id })))]);
    const settledState = (id: string) => ['done', 'failed', 'skipped'].includes(model.steps.get(id)?.state ?? '');
    const shipped = main && parts.every((x) => x.shipped !== null) ? main : null;
    const approved = last?.type === 'approved' ? verdict(last) : null;
    const setAside = last?.type === 'set-aside' ? verdict(last) : null;
    return {
      name: r.name, step, take: take ? refOf(take) : null, approved, setAside,
      failedChecks, skippedChecks, out, replace, notes, checks, warnings, parts, shipped,
      // a part with no take (its step failed, or was skipped) leaves nothing to judge: the result is not ready
      ready: step !== null && chain.every(settledState) && parts.every((x) => x.take !== null), dropped: ended && !shipped && !setAside,
    };
  });
  const sealed = seal ? String(seal.state) : null;
  const base = { sealed, cancelled, ...superseded, steps, results, outside, problems: model.problems };
  // a run that stops at a step asks no approval, so a check of it that failed waits as a failed step does; so does one
  // that holds a step that can spend from starting
  const holding = new Map<string, string[]>();
  for (const id of model.order) {
    const by = model.steps.get(id)?.heldBy;
    if (by) holding.set(by, [...(holding.get(by) ?? []), id]);
  }
  const settledChecks = new Set(header.stopAt !== null ? [] : results.filter((r) => r.take !== null).flatMap((r) => r.failedChecks).filter((c) => !holding.has(c)));
  const finished = steps.every((v) => v.state === 'done' || v.state === 'skipped' || settledChecks.has(v.id));
  if (sealed !== null) return { ...base, ...empty, steps, results, outside, finished, status: cancelled ? 'cancelled' : 'finished' };
  if (cancelled) return { ...base, ...empty, steps, results, outside, finished, status: 'cancelled' };
  const running = steps.some((v) => v.state === 'started' || v.state === 'calling');
  // every result shipped or set aside: nothing is left to make, whatever steps have not run (the run seals)
  if (header.stopAt === null && results.length && results.every((r) => r.setAside || r.shipped) && !running) return { ...base, ...empty, steps, results, outside, finished, status: 'finished' };
  const next = steps.filter((v) => v.state === 'ready').map((v) => v.id);
  const ship = results.filter((r) => r.approved && !r.shipped && r.out !== null).map((r) => r.name);
  const now = { ...base, finished, next, ship, stuck: [] };
  if (next.length || ship.length || running) return { ...now, status: 'working', waitsOn: null };
  const waiting = steps.find((v) => (v.state === 'agent' || v.state === 'pick' || v.state === 'unclear' || v.state === 'failed') && !settledChecks.has(v.id));
  if (waiting?.state === 'failed') {
    const holds = holding.get(waiting.id);
    return { ...now, status: 'waiting', waitsOn: holds ? { kind: 'failed', step: waiting.id, holds, read: [...(model.steps.get(waiting.id)?.reads ?? [])] } : { kind: 'failed', step: waiting.id } };
  }
  if (waiting && (waiting.state === 'agent' || waiting.state === 'pick' || waiting.state === 'unclear')) return { ...now, status: 'waiting', waitsOn: { kind: waiting.state, step: waiting.id } };
  if (finished && header.stopAt !== null) return { ...now, status: 'finished', waitsOn: null };
  // a result whose own chain is settled waits for approval, whatever other results are doing
  if (header.stopAt === null) {
    const unapproved = results.find((r) => r.ready && r.take !== null && !r.approved && !r.setAside);
    if (unapproved) return { ...now, status: 'waiting', waitsOn: { kind: 'approval', result: unapproved.name, checkFailed: unapproved.failedChecks.length > 0, check: unapproved.failedChecks[0] ?? null } };
    const pathless = results.find((r) => r.approved && !r.shipped && r.out === null);
    if (pathless) return { ...now, status: 'waiting', waitsOn: { kind: 'path', result: pathless.name } };
  }
  // nothing to do and nobody to wait on: say why
  const stuck = model.order.flatMap((id) => {
    const m = model.steps.get(id);
    return m && m.state === 'blocked' ? [{ step: id, why: m.blockedOn.length ? `it waits on ${m.blockedOn.join(', ')}` : 'it waits on nothing that can come' }] : [];
  });
  if (!mine.length) stuck.push({ step: header.entry ?? header.parent?.step ?? model.order[0] ?? '', why: 'the run makes none of the results of its recipe' });
  for (const r of mine) {
    const v = results.find((x) => x.name === r.name);
    const missing = v?.take ? v.parts.find((x) => x.take === null) : undefined;
    if (missing) stuck.push({ step: missing.step, why: `result ${r.name} has no take of its part ${missing.name}: step ${missing.step} made none` });
    if (v?.take !== null) continue;
    const first = r.refs.map((ref) => parseRef(ref)).find((p) => p?.kind === 'step');
    stuck.push({ step: first?.kind === 'step' ? first.step : r.name, why: `result ${r.name} has no take` });
  }
  return { ...now, status: 'stuck', waitsOn: null, stuck };
}
