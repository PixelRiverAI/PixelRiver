// The model of a recipe run: its attempts, takes, picks and each step's state, as a pure function of its header and its
// log. Nothing here reads a file, a clock or a lock, and nothing looks a step type up anywhere but the header's pinned
// contracts (an old run reads the same after a type changes); the recipe is the header's pinned copy.
//
// An attempt is one execution of a step, numbered 1, 2, 3 in the order started; its `cause` is a label for people and
// is never read here. A take is one file an attempt made for one output (several for a list output, each with its
// index); a step reused from a parent run has the takes its `step-reused` line carries.
//
// Staleness: an attempt of a step is stale when a step it reads (through the bindings that resolve, transitively) has
// newer work that is not stale itself: an attempt started after it, a pick or a reuse written after it. It only runs
// downstream: a retried step leaves what it reads (the painting, the person's pick) as it was, and makes every step
// that reads it stale, on the way to its check or not (the checker refuses a paid step there: `paid-before-check`).
// A pick is not timed: it counts while the take it names
// is a candidate (a take that is not stale); one that names no candidate is ignored, and said.
//
// Each step's state, in recipe order (the run's summary is run-state.mts):
//   skipped  skipped as asked, by the owner or the agent (the header's `skip`: a step reading it reads its pass-through, throughRef); after
//            the run's stop-at step; listed before its entry step and not run (beforeEntry: an ancestor of the
//            entry, or a step nothing the run runs reads); a choose whose source was skipped; a `when`
//            that does not hold; a required port no reference of which can resolve; in a fork, a step outside the step it
//            was forked at and that step's descendants that was not reused (a fork runs only those, and every check it
//            did not reuse, forkSteps: a skip in its parent stays a skip, and an unfinished step there is never run
//            here; a pick waiting there may be made)
//   done     its latest attempt finished done or pass; a reused step; a choose with a pick (or a reused pick); a step
//            read through a choose that has every take it owes, or at least one take and a latest attempt that failed
//            (the failure is among the problems, and the good takes can still be picked)
//   failed   its latest attempt failed (no retry on that error's code left), a check that finished `fail` with no
//            retry until it left, a step read through a choose that failed with no take at all; agent work only once
//            the store measured and refused MAX_SUBMISSIONS of its submissions in a round (a re-roll opens a new one)
//   unclear  its latest attempt finished unclear     calling  started, `call-started`, no finish     started  started only
//   agent    agent work that is the agent's turn: nothing started, an attempt open, a retry due, takes owed, or a
//            submission refused with submissions left
//   pick     a choose with several candidates and no pick
//   ready    the stepper may run it: everything it reads is done, and it has not run, owes takes, or a retry is due (a
//            choose with one candidate is ready: the stepper picks it without asking, by `only-take`; not one with
//            nothing painted in it)
//   blocked  something it reads is not done; a check whose failure a retry upstream is due to answer; a step that can
//            spend and descends from what a check that failed read (`heldBy`: that check): it waits as the check does,
//            and spends nothing on work the check found wrong
import { isInt, isRecord } from '../guards.mts';
import { parseRef, portRequired, stepReads } from './check.mts';
import { partsOf, resultRefs } from './recipe-file.mts';
import type { BodyKind, Recipe, RecipeResult, RecipeStep, StepBody } from './recipe-file.mts';
import { askedSkips, bodyOf, own, pinnedRecipe, skipAsker, takesInForce } from './run-header.mts';
import type { RecipeRunHeader } from './run-header.mts';
import { isTakeRef } from './run-events.mts';
import type { RunEvent, TakeRef } from './run-events.mts';
import type { StepType } from './step-types.mts';
import { artOf } from './take-art.mts';

/**
 * How many submissions of one agent step the store may measure and refuse in a round before the run waits on it as
 * failed (`recipe reroll` on the step opens a new round).
 */
export const MAX_SUBMISSIONS = 3;
/** The code of a submission the store measured and refused. */
export const REFUSED_CODE = 'receipt-promise-unmet';

/** The submissions of an agent step the store measured and refused in its current round, and how many it has left. */
export function submissionsLeft(model: RunModel, step: string): { refused: number; left: number } {
  const live = (model.steps.get(step)?.attempts ?? []).filter((a) => !a.stale);
  const round = Math.max(0, live.findLastIndex((a) => typeof a.started.choice === 'string'));
  const refused = live.slice(round).filter((a) => a.outcome === 'failed' && field(a.finished?.error, 'code') === REFUSED_CODE).length;
  return { refused, left: Math.max(0, MAX_SUBMISSIONS - refused) };
}
export type StepStateName ='skipped' | 'done' | 'failed' | 'unclear' | 'calling' | 'started' | 'agent' | 'pick' | 'ready' | 'blocked';
/**
 * Why a step is skipped; `owner` and `agent`: the run was asked to skip it (`recipe run --skip`, the header's `skip`), by
 * the person or by the agent on its own (the header's `skipBy`): it never ran, so a check skipped so never passed.
 */
export type SkipReason = 'when' | 'input' | 'entry' | 'stop-at' | 'from' | 'fork' | 'owner' | 'agent';
/** Whether a step was skipped because the run was asked to skip it (`--skip`), whoever asked. */
export const askedSkip = (why: SkipReason | null | undefined): boolean => why === 'owner' || why === 'agent';
/** One attempt of a step: its start and finish, whether a paid call was started, and whether it is stale. */
export type Attempt = {
  step: string; attempt: number; cause: string | null; started: RunEvent; finished: RunEvent | null;
  callStarted: boolean; outcome: string | null; stale: boolean;
  /** The token its `call-started` names (the hash of the secret its worker writes into its result), or null. */
  token: string | null;
  /** Redone because the check its step retries until failed. */
  untilRetry: boolean;
  /** The provider jobs its service call made (its `job` lines, in log order): the job each stage's create answered. */
  jobs: RunEvent[];
  /** Its `create-sent` lines, in log order: each create of its service call that may have gone out. */
  creates: RunEvent[];
  /** Its `job-held` lines, in log order: each time a worker left its logged job open at the provider, and why. */
  held: RunEvent[];
  /** The line number of its newest `call-started` (0 for none): a `job-held` before it is an earlier worker's. */
  callN: number;
};
/** One take: the attempt and output it belongs to (and the run that holds it, null for this one), its kept copy, hash, size and facts. */
export type Take = { step: string; attempt: number; output: string; index?: number; run: string | null; take: string; hash: string; bytes: number; facts: unknown; path: string | null };
export type StepModel = {
  id: string; step: RecipeStep; body: StepBody | null; variant: string | null; kind: BodyKind | null;
  /** The pinned contract of a tool or check body; agent work's declared outputs stand for it. */
  contract: StepType | null;
  /** The steps it reads through the bindings that resolve, and every step those read. */
  reads: Set<string>; ancestors: Set<string>;
  attempts: Attempt[];
  reused: RunEvent | null; pickReused: RunEvent | null;
  /** A choose's picks that name a candidate, oldest first. */
  picks: RunEvent[];
  state: StepStateName; skipped: SkipReason | null; retryDue: boolean;
  /** A check that finished `fail` with no retry left. */
  checkFailed: boolean;
  /** What a blocked step waits for, in words (the steps it reads that are not done, or why). */
  blockedOn: string[];
  /** The check that failed on what this step descends from, when the step can spend and is held from starting; else null. */
  heldBy: string | null;
  /**
   * The references its ports lost (lostInputs): each port and the step it reads that the run's shape cut off (offByRecipe
   * says it is not the recipe's own choice). A step with one waits, blocked, and never runs without it.
   */
  lost: Array<{ port: string; step: string }>;
};
/**
 * `statics`: what each step reads in the recipe as written, transitively (the variants the run runs), whatever ran;
 * `direct`: what each reads itself.
 */
/** A check step named in a sentence: `check <id>`, or `step <id>` where the id says check already (never "check check"). */
export const checkName = (id: string) => (/^check(?:$|[-_.])/i.test(id) ? `step ${id}` : `check ${id}`);

export type RunModel = { header: RecipeRunHeader; recipe: Recipe; events: RunEvent[]; order: string[]; steps: Map<string, StepModel>; problems: string[]; statics: Map<string, Set<string>>; direct: Map<string, string[]> };
/** What each step of a recipe reads, by the variants given: itself (`direct`), and transitively (`statics`). */
export type ReadGraph = { statics: ReadonlyMap<string, ReadonlySet<string>>; direct: ReadonlyMap<string, readonly string[]> };

const strOf = (v: unknown) => (typeof v === 'string' ? v : null);
const sameTake = (a: { step: string; attempt: number; output: string; index?: number; run?: string | null }, b: { step: string; attempt: number; output: string; index?: number; run?: string | null }) =>
  a.step === b.step && a.attempt === b.attempt && a.output === b.output && (a.index ?? null) === (b.index ?? null) && (a.run ?? null) === (b.run ?? null);

/** The outputs a step makes, by name: its pinned contract's, or agent work's declared ones. */
export function madeBy(s: StepModel): string[] {
  if (s.body?.kind === 'agent') return (s.body.outputs ?? []).map((o) => o.name);
  return s.contract ? s.contract.outputs.map((o) => o.name) : [];
}

/** The step and output a choose picks among, by the run's own variants and pinned contracts: `<step>.<output>`, or `<step>` that makes one output. */
export function chooseSource(model: { steps: Map<string, StepModel> }, choose: string): { step: string; output: string } | null {
  const body = model.steps.get(choose)?.body;
  if (body?.kind !== 'choose' || body.from === null) return null;
  const dot = body.from.indexOf('.');
  const step = dot < 0 ? body.from : body.from.slice(0, dot);
  const src = model.steps.get(step);
  if (!src) return null;
  const made = madeBy(src);
  if (dot >= 0) return made.includes(body.from.slice(dot + 1)) ? { step, output: body.from.slice(dot + 1) } : null;
  return made.length === 1 ? { step, output: made[0] } : null;
}

/** The choose that picks among a step's output, or null. */
export function chooseOf(model: { order: string[]; steps: Map<string, StepModel> }, step: string, output: string): string | null {
  for (const id of model.order) {
    const src = chooseSource(model, id);
    if (src && src.step === step && src.output === output) return id;
  }
  return null;
}

/** The takes a reused step's line carries, for one output (each of the attempt that made it, else the line's). */
function reusedTakes(s: StepModel, output: string): Take[] {
  const ev = s.reused;
  const outs = ev?.outputs;
  const from = ev && isRecord(ev.from) ? ev.from : null;
  if (!Array.isArray(outs) || !from || !isInt(from.attempt)) return [];
  const attempt = from.attempt;
  return outs.flatMap((o) => (isRecord(o) && o.name === output && typeof o.take === 'string' && typeof o.hash === 'string' && isInt(o.bytes) && typeof o.run === 'string'
    ? [{ step: s.id, attempt: isInt(o.attempt) ? o.attempt : attempt, output, ...(isInt(o.index) ? { index: o.index } : {}), run: o.run, take: o.take, hash: o.hash, bytes: o.bytes, facts: o.facts, path: strOf(o.path) }] : []));
}

/** The takes of one attempt's finished outputs named `output` (every index), in the order logged. */
function takesOfAttempt(a: Attempt, output: string): Take[] {
  const outs = a.finished?.outputs;
  if (a.outcome !== 'done' || !Array.isArray(outs)) return [];
  return outs.flatMap((o) => (isRecord(o) && o.name === output && typeof o.take === 'string' && typeof o.hash === 'string' && isInt(o.bytes)
    ? [{ step: a.step, attempt: a.attempt, output, ...(isInt(o.index) ? { index: o.index } : {}), run: null, take: o.take, hash: o.hash, bytes: o.bytes, facts: o.facts, path: strOf(o.path) }] : []));
}

/** The attempts of a step that are not stale, in the order started. */
export function liveAttempts(model: RunModel, step: string): Attempt[] {
  return (model.steps.get(step)?.attempts ?? []).filter((a) => !a.stale);
}

/** The latest attempt of a step that is not stale, or null. */
export function latestAttempt(model: RunModel, step: string): Attempt | null {
  return liveAttempts(model, step).at(-1) ?? null;
}

/** Every take of a step's output: across its attempts that are not stale and every index, or those its reuse carries. */
export function takesOf(model: RunModel, step: string, output: string): Take[] {
  const s = model.steps.get(step);
  if (!s) return [];
  if (s.reused) return reusedTakes(s, output);
  return s.attempts.filter((a) => !a.stale).flatMap((a) => takesOfAttempt(a, output));
}

/** The candidates of a choose: every take of the output it picks among (none when the step is no choose). */
export function candidatesOf(model: RunModel, choose: string): Take[] {
  const src = chooseSource(model, choose);
  return src ? takesOf(model, src.step, src.output) : [];
}

/** The take a choose picked: the take its reuse carries, else its latest pick that names a candidate; null without one. */
export function pickedTake(model: RunModel, choose: string): Take | null {
  const s = model.steps.get(choose);
  const reused = s?.pickReused?.take;
  if (isRecord(reused) && typeof reused.step === 'string' && isInt(reused.attempt) && typeof reused.name === 'string' && typeof reused.take === 'string' && typeof reused.hash === 'string' && isInt(reused.bytes)) {
    return { step: reused.step, attempt: reused.attempt, output: reused.name, ...(isInt(reused.index) ? { index: reused.index } : {}), run: strOf(reused.run), take: reused.take, hash: reused.hash, bytes: reused.bytes, facts: reused.facts, path: strOf(reused.path) };
  }
  const pick = s?.picks.at(-1);
  if (!pick || !isTakeRef(pick.take)) return null;
  const ref = pick.take;
  return candidatesOf(model, choose).find((t) => sameTake(t, ref)) ?? null;
}

/**
 * The current take of a step's output: a choose's pick (`$step.<choose id>`, output null); the pick of the choose that
 * reads the output; for another output of a step read through a choose, the take of that output from the attempt the
 * pick came from; else the single take of the step's latest attempt that finished done (or of its reuse). Null for a list
 * with several takes, which only a choose reads, or when there is none.
 */
export function currentTake(model: RunModel, step: string, output: string | null): Take | null {
  const s = model.steps.get(step);
  if (!s) return null;
  if (s.body?.kind === 'choose') return pickedTake(model, step);
  if (output === null) return null;
  const choose = chooseOf(model, step, output);
  if (choose) return pickedTake(model, choose);
  const other = madeBy(s).map((o) => chooseOf(model, step, o)).find((c) => c !== null);
  if (other) {
    const picked = pickedTake(model, other);
    if (!picked) return null;
    const same = takesOf(model, step, output).filter((t) => t.attempt === picked.attempt && t.run === picked.run);
    return same.length === 1 ? same[0] : null;
  }
  if (s.reused) {
    const takes = reusedTakes(s, output);
    return takes.length === 1 ? takes[0] : null;
  }
  const latest = s.attempts.filter((a) => !a.stale && a.finished).at(-1);
  const takes = latest ? takesOfAttempt(latest, output) : [];
  return takes.length === 1 ? takes[0] : null;
}

/** What every step reads in the recipe as written (all bindings, the variants given): itself, and transitively. */
export function readGraph(recipe: Recipe, variants: Readonly<Record<string, string>>): { statics: Map<string, Set<string>>; direct: Map<string, string[]> } {
  const graph = stepReads(recipe);
  const statics = new Map<string, Set<string>>();
  const direct = new Map<string, string[]>();
  for (const s of recipe.steps) {
    const g = graph.get(s.id);
    const variant = s.variants ? (own(variants, s.id) ?? null) : null;
    const reads = g?.variants.get(variant) ?? g?.reads ?? [];
    direct.set(s.id, [...reads]);
    const all = new Set<string>();
    for (const r of reads) {
      all.add(r);
      for (const a of statics.get(r) ?? []) all.add(a);
    }
    statics.set(s.id, all);
  }
  return { statics, direct };
}

/**
 * The steps listed before a run's entry step that the run does not run (it starts in the middle, `--from`): the entry's
 * ancestors (what the entry reads is brought or bound), and every other step there but those a step the run runs from
 * the entry on reads, through what each reads in turn, and the checks there that judge only what the entry reads or such
 * a step. A check is no reader: what it judges is never run for it.
 */
export function beforeEntry(recipe: Recipe, variants: Readonly<Record<string, string>>, g: ReadGraph, entry: string, stopAt: string | null): Set<string> {
  const order = recipe.steps.map((s) => s.id);
  const start = order.indexOf(entry);
  const end = stopAt === null ? order.length - 1 : order.indexOf(stopAt);
  const ancestors = new Set(g.statics.get(entry) ?? []);
  const isCheck = (id: string) => {
    const s = recipe.steps.find((x) => x.id === id);
    return (s ? bodyOf(s, variants)?.body.kind : undefined) === 'check';
  };
  const needed = new Set<string>();
  const queue = order.filter((_, i) => i >= start && i <= end);
  while (queue.length) {
    const id = queue.shift() ?? '';
    // a check listed before the entry reads nothing into the run
    if (order.indexOf(id) < start && isCheck(id)) continue;
    for (const r of g.direct.get(id) ?? []) {
      if (order.indexOf(r) >= start || ancestors.has(r) || needed.has(r)) continue;
      needed.add(r);
      queue.push(r);
    }
  }
  const skipped = new Set<string>();
  for (const id of order.slice(0, Math.max(start, 0))) {
    if (ancestors.has(id)) skipped.add(id);
    else if (needed.has(id)) continue;
    else if (isCheck(id)) {
      const reads = g.direct.get(id) ?? [];
      if (!reads.length || !reads.every((r) => ancestors.has(r) || needed.has(r))) skipped.add(id);
    } else skipped.add(id);
  }
  return skipped;
}

/** Whether a step judges what it reads rather than making something of it: a check, or an evidence step (a placed picture), by the pinned contracts. */
export function readsToJudge(recipe: Recipe, header: Pick<RecipeRunHeader, 'variants' | 'contracts'>, id: string): boolean {
  const s = recipe.steps.find((x) => x.id === id);
  const b = s ? bodyOf(s, header.variants)?.body : undefined;
  return b?.kind === 'check' || (b?.kind === 'tool' && b.type !== null && own(header.contracts, b.type)?.evidence === true);
}

/**
 * A reference as a run whose owner skipped steps (`skipped`) reads it: a reference to an output of a skipped step whose
 * `skip` passes it through is the reference it names instead, followed until it names a step that was not skipped (or
 * one with no pass-through for that output: then that reference, which never resolves). Any other reference as it is.
 */
export function throughRef(recipe: Pick<Recipe, 'steps'>, skipped: readonly string[], ref: string): string {
  let cur = ref;
  const seen = new Set<string>();
  for (;;) {
    const r = parseRef(cur);
    if (r?.kind !== 'step' || r.output === null || seen.has(r.step) || !skipped.includes(r.step)) return cur;
    seen.add(r.step);
    const next = own(recipe.steps.find((x) => x.id === r.step)?.skip ?? {}, r.output);
    if (next === undefined) return cur;
    cur = next;
  }
}

/**
 * The port of a run's entry step a file was brought for that stands for this very reference (the entry binds it there),
 * or null: a check reading that output reads the brought file, so a brought file is checked as a made one is.
 */
export function broughtFor(model: Pick<RunModel, 'header' | 'recipe'>, ref: string): string | null {
  const h = model.header;
  const s = h.entry !== null ? model.recipe.steps.find((x) => x.id === h.entry) : undefined;
  const body = s ? bodyOf(s, h.variants)?.body : undefined;
  if (!body) return null;
  for (const [port, refs] of Object.entries(body.needs)) if (own(h.brought, port) !== undefined && refs.includes(ref)) return port;
  return null;
}

/** A step a reference names, or null. */
const refStep = (ref: string) => {
  const p = parseRef(ref);
  return p?.kind === 'step' ? p.step : null;
};

/**
 * Whether a run works on a result (`refs` its references): when one of the steps it comes from runs in the run, or a
 * step that one descends from, or a check or an evidence step (`reader`) that reads it directly. A tool or agent step that
 * reads it to make something else does not make it the run's; a step the run skips (`made`) makes none of it. The one
 * rule for a run started at a step, a fork, the state and the seal.
 */
export function worksOn(refs: readonly string[], g: ReadGraph, runs: (id: string) => boolean, reader: (id: string) => boolean, made: (id: string) => boolean = () => true): boolean {
  return refs.some((ref) => {
    const step = refStep(ref);
    // a step the run skips (below its entry, an input it never gets) makes nothing here, whatever else runs
    if (step === null || !made(step)) return false;
    return runs(step) || [...(g.statics.get(step) ?? [])].some(runs) || [...g.direct].some(([id, reads]) => reads.includes(step) && reader(id) && runs(id));
  });
}

/**
 * Whether a run works on a result: by its references (worksOn), or, while one of them is made, by the step a part of it
 * from another step comes from (a long part: a run that makes the part again judges and ships the result again with it).
 */
export function worksOnResult(r: Pick<RecipeResult, 'from' | 'refs' | 'parts'>, g: ReadGraph, runs: (id: string) => boolean, reader: (id: string) => boolean, made: (id: string) => boolean = () => true): boolean {
  if (worksOn(r.refs, g, runs, reader, made)) return true;
  const long = partsOf(r).filter((p) => p.suffix !== null).map((p) => p.from);
  return long.length > 0 && r.refs.some((ref) => {
    const st = refStep(ref);
    return st !== null && made(st);
  }) && worksOn(long, g, runs, reader, made);
}

/**
 * Whether a check counts against a result from `step`: it read that step's output directly, or the step descends from
 * what the check read. A check that only sits below the result through other steps (a size's check, below the sprite
 * it was made from) does not.
 */
export function countsAgainst(check: string, step: string, g: ReadGraph): boolean {
  const reads = g.direct.get(check) ?? [];
  return reads.includes(step) || reads.some((x) => g.statics.get(step)?.has(x) === true);
}

/**
 * The steps a fork works from: the step it was forked at and every step that reads it (transitively); at a check, also
 * every step after what the check read that was never made (not `reused`: the steps its failure held, and those after
 * them), so a fork at a check that failed checks again and goes on to the results it stood in front of.
 */
export function forkBase(recipe: Recipe, variants: Readonly<Record<string, string>>, g: ReadGraph, at: string, reused: (step: string) => boolean): Set<string> {
  const range = new Set([at, ...recipe.steps.filter((s) => g.statics.get(s.id)?.has(at) === true).map((s) => s.id)]);
  const atStep = recipe.steps.find((s) => s.id === at);
  if (!atStep || bodyOf(atStep, variants)?.body.kind !== 'check') return range;
  const read = g.direct.get(at) ?? [];
  for (const s of recipe.steps) if (!range.has(s.id) && !reused(s.id) && read.some((r) => g.statics.get(s.id)?.has(r) === true)) range.add(s.id);
  return range;
}

/**
 * The steps a fork runs: the step it was forked at, every step that reads it (transitively, by the fork's variants),
 * and every check outside those that is not reused (`reused`: only a step that finished done in the parent is, so such a
 * check did not pass there) and counts against one of the results the fork works on (worksOn, countsAgainst): a result
 * never loses the check that failed it by being forked, and another item's check is not the fork's work.
 */
export function forkSteps(recipe: Recipe, variants: Readonly<Record<string, string>>, g: ReadGraph, at: string, reused: (step: string) => boolean, reader: (step: string) => boolean): Set<string> {
  const range = forkBase(recipe, variants, g, at, reused);
  const steps = recipe.results.filter((r) => worksOnResult(r, g, (id) => range.has(id), reader)).flatMap((r) => resultRefs(r).flatMap((ref) => {
    const st = refStep(ref);
    return st !== null ? [st] : [];
  }));
  for (const s of recipe.steps) {
    if (range.has(s.id) || reused(s.id) || bodyOf(s, variants)?.body.kind !== 'check') continue;
    if (steps.some((st) => countsAgainst(s.id, st, g))) range.add(s.id);
  }
  return range;
}

/**
 * The check a paid step waits on, or null: a check on what the step descends from (it reads something the step
 * descends from, and does not itself descend from the step) that has not passed: `failed` when it failed for good (the
 * step is held), else it runs first. A check the step's `when` (or the `when` of a step it descends from) names is
 * not one: its failing is why the step runs. By the recipe as written, so a reused step between them counts.
 */
export function checkAbove(model: RunModel, id: string): { check: string; failed: boolean } | null {
  const m = model.steps.get(id);
  if (!m || m.contract?.paid !== true) return null;
  const above = model.statics.get(id) ?? new Set<string>();
  // only a step that answers a check's failure escapes it: `when { step, outcome: fail }` (a pass lifts nothing)
  const answers = new Set([id, ...above].flatMap((a) => {
    const w = model.steps.get(a)?.step.when;
    return w && 'step' in w && w.outcome === 'fail' ? [w.step] : [];
  }));
  let pending: string | null = null;
  for (const cid of model.order) {
    const c = model.steps.get(cid);
    if (!c || c.kind !== 'check' || cid === id || answers.has(cid) || model.statics.get(cid)?.has(id) || c.state === 'skipped') continue;
    if (!(model.direct.get(cid) ?? []).some((x) => above.has(x))) continue;
    if (c.checkFailed) return { check: cid, failed: true };
    if (c.state !== 'done' && pending === null) pending = cid;
  }
  return pending !== null ? { check: pending, failed: false } : null;
}

/**
 * Whether a step's `when` does not hold in this run, as far as it is known: another step's variant, an input given or
 * of a value (the header's), a check's outcome once it has one for good (a check reused from a fork's parent passed
 * there; a skipped check gives none, so the condition does not hold). False for a step with no `when`.
 */
export function whenOff(model: RunModel, step: RecipeStep): boolean {
  const w = step.when;
  const h = model.header;
  if (w === null) return false;
  if ('runs' in w) return !w.as.includes(own(h.variants, w.runs) ?? '');
  if ('given' in w) return (own(h.inputs, w.input) !== undefined) !== w.given;
  if ('is' in w) return JSON.stringify(own(h.inputs, w.input)) !== JSON.stringify(w.is);
  const c = model.steps.get(w.step);
  if (!c) return false;
  if (c.state === 'skipped') return true;
  const outcome = c.reused ? 'pass' : latestAttempt(model, w.step)?.outcome;
  return (c.reused !== null || c.state === 'done' || c.state === 'failed') && (outcome === 'pass' || outcome === 'fail' || outcome === 'failed') && outcome !== w.outcome;
}

/**
 * Whether a skipped step is off by the recipe itself in this run, not cut off by the run's shape: skipped by its `when`
 * or for an input it lacks, a pick whose source is off, or, outside a fork's steps, a step whose `when` does not hold
 * here or that needs a port only optional inputs not given and steps that are off would feed. A step skipped below the
 * run's entry, after its stop-at step, or outside a fork's steps otherwise (in the parent it never ran, or stopped before
 * it) is cut off: a reference to it is lost (settle).
 */
export function offByRecipe(model: RunModel, id: string, seen: Set<string> = new Set()): boolean {
  const m = model.steps.get(id);
  if (m?.state !== 'skipped' || seen.has(id)) return false;
  seen.add(id);
  if (m.skipped === 'when' || m.skipped === 'input') return true;
  if (m.skipped === 'from') {
    const src = chooseSource(model, id);
    return src !== null && offByRecipe(model, src.step, seen);
  }
  if (m.skipped !== 'fork') return false;
  if (whenOff(model, m.step)) return true;
  const body = m.body;
  if (!body) return false;
  return Object.entries(body.needs).some(([port, refs]) => portRequired(model.recipe, body, port, m.contract) && refs.every((ref) => {
    const r = parseRef(ref);
    if (r === null) return true;
    return r.kind === 'input' ? own(model.header.inputs, r.name) === undefined : offByRecipe(model, r.step, seen);
  }));
}

/** Why a step cut off from a run is not there, in words (offByRecipe). */
function lostWords(model: RunModel, step: string): string {
  const m = model.steps.get(step);
  const src = m?.skipped === 'from' ? chooseSource(model, step) : null;
  if (src) return `picks among step ${src.step}'s takes, and ${lostWords(model, src.step)}`;
  if (m?.skipped === 'entry') return `is before step ${model.header.entry ?? ''}, where the run starts, and is not run`;
  if (m?.skipped === 'stop-at') return `comes after step ${model.header.stopAt ?? ''}, where the run stops`;
  if (m?.skipped === 'owner') return 'was skipped by the owner, and has no pass-through for it';
  if (m?.skipped === 'agent') return 'was skipped by the agent on its own, and has no pass-through for it';
  return `is outside the steps the fork at ${model.header.parent?.step ?? ''} runs, and did not run in run ${model.header.parent?.run ?? ''}`;
}

/** The steps of a run that wait on a reference their ports lost (StepModel.lost), in recipe order. */
export function lostInputs(model: RunModel): Array<{ step: string; port: string; from: string }> {
  return model.order.flatMap((id) => {
    const m = model.steps.get(id);
    return m?.state === 'blocked' ? m.lost.map((l) => ({ step: id, port: l.port, from: l.step })) : [];
  });
}

/** Where a reference stands for a step: it resolves now, it never can, or it waits on a step not done yet. */
type Standing = { at: 'resolved' | 'never' | 'pending'; step: string | null };

/**
 * The model of a recipe run from its header and the events up to its seal: per step its body, contract, what it reads,
 * its attempts (each marked stale or not), its picks, and its state; and the problems met (a pick of no candidate, a
 * body that does not parse, a contract the header does not pin, a step read through a choose whose latest attempt
 * failed). Null when the pinned recipe does not parse.
 */
export function runModel(header: RecipeRunHeader, events: readonly RunEvent[]): RunModel | null {
  const recipe = pinnedRecipe(header.recipe);
  if (!recipe) return null;
  const problems: string[] = [];
  const { statics, direct } = readGraph(recipe, header.variants);
  const model: RunModel = { header, recipe, events: [...events], order: recipe.steps.map((s) => s.id), steps: new Map(), problems, statics, direct };
  // the log, per step
  const raw = new Map<string, Attempt[]>();
  const picked = new Map<string, RunEvent[]>();
  const reusedEv = new Map<string, RunEvent>();
  const pickReusedEv = new Map<string, RunEvent>();
  for (const ev of events) {
    const step = strOf(ev.step);
    if (step === null) continue;
    if (ev.type === 'step-started' && isInt(ev.attempt)) {
      raw.set(step, [...(raw.get(step) ?? []), { step, attempt: ev.attempt, cause: strOf(ev.cause), started: ev, finished: null, callStarted: false, token: null, outcome: null, stale: false, untilRetry: false, jobs: [], creates: [], held: [], callN: 0 }]);
    } else if (ev.type === 'job' && isInt(ev.attempt)) {
      raw.get(step)?.find((x) => x.attempt === ev.attempt)?.jobs.push(ev);
    } else if (ev.type === 'create-sent' && isInt(ev.attempt)) {
      raw.get(step)?.find((x) => x.attempt === ev.attempt)?.creates.push(ev);
    } else if (ev.type === 'job-held' && isInt(ev.attempt)) {
      raw.get(step)?.find((x) => x.attempt === ev.attempt)?.held.push(ev);
    } else if ((ev.type === 'step-finished' || ev.type === 'call-started') && isInt(ev.attempt)) {
      const a = raw.get(step)?.find((x) => x.attempt === ev.attempt);
      if (!a) continue;
      if (ev.type === 'call-started') {
        a.callStarted = true;
        a.token = strOf(ev.token);
        a.callN = ev.n;
      }
      else if (!a.finished || ev.recovered === true) {
        // a recovered finish (the call answered after its attempt was finished unclear) takes the unclear one's place
        a.finished = ev;
        a.outcome = strOf(ev.outcome);
      }
    } else if (ev.type === 'picked') picked.set(step, [...(picked.get(step) ?? []), ev]);
    else if (ev.type === 'step-reused') reusedEv.set(step, ev);
    else if (ev.type === 'pick-reused') pickReusedEv.set(step, ev);
  }
  // an attempt redone because the check its step retries until failed after the step's attempt before it started (a
  // resend or a re-run of an interrupted attempt answers no new failure, so it is no retry of its own)
  for (const s of recipe.steps) {
    const b = bodyOf(s, header.variants);
    const until = b?.body.retry?.until ?? null;
    if (until === null) continue;
    const mine = raw.get(s.id) ?? [];
    mine.forEach((a, i) => {
      const before = (raw.get(until) ?? []).filter((c) => c.finished && c.finished.n < a.started.n).at(-1);
      a.untilRetry = i > 0 && before?.outcome === 'fail' && (before.finished?.n ?? 0) > mine[i - 1].started.n;
    });
  }
  const entryAncestors = header.entry !== null ? beforeEntry(recipe, header.variants, { statics, direct }, header.entry, header.stopAt) : new Set<string>();
  const stopAt = header.stopAt === null ? -1 : model.order.indexOf(header.stopAt);
  // a fork runs the step it was forked at, that step's descendants and the checks that did not pass in its parent
  const at = header.parent?.step ?? null;
  const forkRange = at === null ? null : forkSteps(recipe, header.variants, { statics, direct }, at, (id) => reusedEv.has(id) || pickReusedEv.has(id), (id) => readsToJudge(recipe, header, id));
  for (const s of recipe.steps) {
    const b = bodyOf(s, header.variants);
    // a take-making step makes the takes the run asked for (--set <step>.takes), at most the recipe's own
    const asked = b ? takesInForce(b.body, header.takes, s.id) : null;
    const body = b ? (asked !== b.body.takes ? { ...b.body, takes: asked } : b.body) : null;
    const contract = body && (body.kind === 'tool' || body.kind === 'check' || body.kind === 'service') && body.type !== null ? (own(header.contracts, body.type) ?? null) : null;
    const m: StepModel = {
      id: s.id, step: s, body, variant: b?.variant ?? null, kind: body?.kind ?? null, contract, reads: new Set(), ancestors: new Set(),
      attempts: raw.get(s.id) ?? [], reused: reusedEv.get(s.id) ?? null, pickReused: pickReusedEv.get(s.id) ?? null, picks: [],
      state: 'blocked', skipped: null, retryDue: false, checkFailed: false, blockedOn: [], heldBy: null, lost: [],
    };
    model.steps.set(s.id, m);
  }
  // every step's body is known before any is settled: a choose later in the recipe still names its source
  for (const id of model.order) {
    const m = model.steps.get(id);
    if (m) settle(model, m, entryAncestors, stopAt, forkRange);
  }
  // a step that can spend waits for the checks on what it descends from: one not run yet runs first, and one that failed
  // holds it (a fork at what the check read, or a cancel, is the way on)
  for (const id of model.order) {
    const m = model.steps.get(id);
    if (!m || m.state !== 'ready' || m.contract?.paid !== true) continue;
    const above = checkAbove(model, id);
    if (!above) continue;
    m.state = 'blocked';
    m.retryDue = false;
    if (above.failed) m.heldBy = above.check;
    m.blockedOn = [above.failed ? `${checkName(above.check)} failed on what it is made from` : `${checkName(above.check)} first`];
  }
  return model;
}

/** One step's reads, staleness, picks and state, from the steps before it. */
function settle(model: RunModel, m: StepModel, entryAncestors: Set<string>, stopAt: number, forkRange: Set<string> | null) {
  const { header, recipe, problems } = model;
  const id = m.id;
  const body = m.body;
  const skip = (why: SkipReason) => {
    m.state = 'skipped';
    m.skipped = why;
    m.lost = [];
  };
  const block = (why: string[]) => {
    m.state = 'blocked';
    m.blockedOn = why;
  };
  if (!body) {
    problems.push(`step ${id}'s body does not parse in the recipe the run pinned`);
    return block(['its body does not parse']);
  }
  if ((body.kind === 'tool' || body.kind === 'check' || body.kind === 'service') && !m.contract) {
    problems.push(`the run pins no contract for step ${id}'s type ${String(body.type)}`);
    return block([`no pinned contract for ${String(body.type)}`]);
  }
  if (stopAt >= 0 && model.order.indexOf(id) > stopAt) return skip('stop-at');
  if (header.entry !== null && header.entry !== id && entryAncestors.has(id)) return skip('entry');
  // another step's variant, which the run pinned when it started: decided before anything else, so a step a fork reuses
  // from its parent is not run here when the fork's variants turn it off (nor is a pick among its takes asked)
  if (m.step.when !== null && 'runs' in m.step.when && whenOff(model, m.step)) return skip('when');
  // a skip the run was asked for (by the person or the agent): the step never runs here, whatever it would read
  if (askedSkips(header).includes(id)) return skip(skipAsker(header).by === 'person' ? 'owner' : 'agent');
  const stateOf = (step: string) => model.steps.get(step)?.state ?? 'blocked';
  if (m.reused) {
    m.state = 'done';
    return;
  }
  if (forkRange !== null && !forkRange.has(id) && body.kind !== 'choose') return skip('fork');
  const addReads = (step: string) => {
    m.reads.add(step);
    for (const a of model.steps.get(step)?.ancestors ?? []) m.ancestors.add(a);
    m.ancestors.add(step);
  };
  // a choose: its source, its picks
  if (body.kind === 'choose') {
    const src = chooseSource(model, id);
    if (!src) {
      problems.push(`step ${id} picks among an output its source does not make in this run`);
      return block(['its source makes no such output']);
    }
    addReads(src.step);
    if (stateOf(src.step) === 'skipped') return skip('from');
    if (m.pickReused) {
      m.state = 'done';
      return;
    }
    if (stateOf(src.step) !== 'done') return block([src.step]);
    const candidates = candidatesOf(model, id);
    for (const ev of model.events.filter((e) => e.type === 'picked' && e.step === id)) {
      const ref = ev.take;
      if (isTakeRef(ref) && candidates.some((t) => sameTake(t, ref))) m.picks.push(ev);
      else problems.push(`the pick of step ${id} on line ${ev.n} names a take that is not a candidate; it is ignored`);
    }
    // one candidate of a step that still owes takes (its paid call came short, a re-roll failed) is not picked without
    // asking: the pick waits, beside a re-roll that asks for the rest (a reused step owes nothing here)
    const source = model.steps.get(src.step);
    const owes = source !== undefined && !source.reused && source.body?.takes !== null && source.body?.takes !== undefined && candidates.length < source.body.takes;
    // nor is one with nothing painted in it: the pick waits, beside a re-roll
    const empty = candidates.length === 1 && artOf(model, candidates[0])?.code === 'nothing-painted';
    if (m.picks.length) m.state = 'done';
    else if (candidates.length > 1 || (candidates.length === 1 && (owes || empty))) m.state = 'pick';
    else if (candidates.length === 1) m.state = 'ready';
    else {
      problems.push(`step ${id} has no take of ${src.step}'s ${src.output} to pick`);
      block([`no take of ${src.step}'s ${src.output}`]);
    }
    return;
  }
  // the ports: a required one that can never resolve skips the step; one waiting on a step blocks it
  const pending = new Set<string>();
  const standing = (ref: string): Standing => {
    // a step the owner skipped is read through its pass-through
    const through = throughRef(recipe, askedSkips(header), ref);
    if (through !== ref) return standing(through);
    const r = parseRef(ref);
    if (!r) return { at: 'never', step: null };
    if (r.kind === 'input') return { at: own(header.inputs, r.name) !== undefined ? 'resolved' : 'never', step: null };
    const st = stateOf(r.step);
    // a check of what a brought file stands for reads the brought file
    if (st === 'skipped' && body.kind === 'check' && broughtFor(model, ref) !== null) return { at: 'resolved', step: null };
    if (st === 'skipped') return { at: 'never', step: r.step };
    if (st !== 'done') return { at: 'pending', step: r.step };
    const target = model.steps.get(r.step);
    const output = r.output ?? (target?.body?.kind === 'choose' ? null : (target ? (madeBy(target)[0] ?? null) : null));
    return { at: currentTake(model, r.step, output) ? 'resolved' : 'never', step: r.step };
  };
  let skipInput = false;
  // a check judges what it reads and makes nothing of it: one that lacks it is skipped (a check is no reader)
  const judges = body.kind === 'check';
  for (const [port, refs] of Object.entries(body.needs)) {
    const list = m.contract?.inputs.find((p) => p.name === port)?.list === true;
    // at the entry a file brought for a port is what that port reads, whatever its references name; but one file never
    // stands for what several steps make for a list (it is one of them: the rest are lost)
    const several = list && refs.filter((r) => parseRef(r)?.kind === 'step').length > 1;
    if (header.entry === id && own(header.brought, port) !== undefined && !several) continue;
    const each = refs.map((r) => standing(r));
    const used = list ? each.filter((x) => x.at !== 'never') : each.filter((x) => x.at !== 'never').slice(0, 1);
    // a reference the port would read (a list's every one; else those before the one it takes) whose step the run's
    // shape cut off, not the recipe's own choice: lost, so the step waits rather than run on less than it declares
    const taken = each.findIndex((x) => x.at !== 'never');
    for (const [i, x] of each.entries()) {
      if (judges || x.at !== 'never' || x.step === null || (!list && taken >= 0 && i > taken)) continue;
      if (stateOf(x.step) === 'skipped' && !offByRecipe(model, x.step)) m.lost.push({ port, step: x.step });
    }
    for (const u of used) if (u.step !== null) addReads(u.step);
    for (const u of used) if (u.at === 'pending' && u.step !== null) pending.add(u.step);
    if (!used.length && portRequired(recipe, body, port, m.contract)) skipInput = true;
  }
  // a required port with nothing to read skips the step whatever was lost: it never runs, and spends nothing
  if (skipInput) return skip('input');
  // when: an input's, or a check's outcome (blocked until the check has one for good); another step's variant was
  // decided above
  const when = m.step.when;
  if (when) {
    if ('step' in when) {
      addReads(when.step);
      const st = stateOf(when.step);
      // a check reused from a fork's parent passed there (only a step that finished done is reused)
      const outcome = model.steps.get(when.step)?.reused ? 'pass' : latestAttempt(model, when.step)?.outcome;
      if (st === 'skipped') return skip('when');
      if ((st === 'done' || st === 'failed') && (outcome === 'pass' || outcome === 'fail' || outcome === 'failed')) {
        if (outcome !== when.outcome) return skip('when');
      } else pending.add(when.step);
    } else if ('given' in when) {
      if ((own(header.inputs, when.input) !== undefined) !== when.given) return skip('when');
    } else if ('is' in when && JSON.stringify(own(header.inputs, when.input)) !== JSON.stringify(when.is)) return skip('when');
  }
  if (m.lost.length) {
    const words = m.lost.map((l) => `its input ${l.port} reads step ${l.step}, which ${lostWords(model, l.step)}`);
    problems.push(`step ${id} waits and never runs in this run: ${words.join('; ')}, and it does not run without what it declares`);
    return block(words);
  }
  // staleness: newer work, not stale itself, on a step it reads (only downstream: what it reads is never made stale by it)
  const marks: number[] = [];
  for (const d of m.ancestors) {
    const dm = model.steps.get(d);
    if (!dm) continue;
    if (dm.reused) marks.push(dm.reused.n);
    if (dm.pickReused) marks.push(dm.pickReused.n);
    for (const p of dm.picks) marks.push(p.n);
    for (const a of dm.attempts) if (!a.stale) marks.push(a.started.n);
  }
  for (const a of m.attempts) a.stale = marks.some((n) => n > a.started.n);
  const live = m.attempts.filter((a) => !a.stale);
  const latest = live.at(-1) ?? null;
  const isAgent = body.kind === 'agent';
  const turn = (retryDue = false) => {
    m.state = pending.size ? 'blocked' : isAgent ? 'agent' : 'ready';
    m.retryDue = retryDue && !pending.size;
    if (pending.size) m.blockedOn = [...pending];
  };
  // the retries a step has used, both forms in one count against retry.max: an attempt after a finished one that failed
  // with an `on` code, or one answering a failed check it retries until (a resend or a re-run of an interrupted attempt
  // is neither)
  const retry = body.retry;
  const onCode = (a: Attempt | undefined) => a?.finished !== null && a?.finished !== undefined && a.outcome === 'failed' && (retry?.on ?? []).includes(String(field(a.finished.error, 'code')));
  const used = live.filter((a, i) => i > 0 && (onCode(live[i - 1]) || a.untilRetry)).length;
  const leftOn = retry !== null && retry.on !== null && used < retry.max;
  const leftUntil = retry !== null && retry.until !== null && used < retry.max;
  const lastCheck = retry?.until ? (model.steps.get(retry.until)?.attempts ?? []).at(-1) : undefined;
  // a retry never redoes a step above a result (or a part of it) that was approved or shipped: the check's failure then stands
  const judged = model.events.some((e) => (e.type === 'approved' || e.type === 'shipped') && typeof e.result === 'string' && resultRefs(recipe.results.find((r) => r.name === e.result) ?? { refs: [] }).some((ref) => {
    const st = refStep(ref);
    return st !== null && (st === id || model.statics.get(st)?.has(id) === true);
  }));
  const untilDue = !judged && leftUntil && latest !== null && lastCheck !== undefined && lastCheck.started.n > latest.started.n && lastCheck.outcome === 'fail';
  // agent work: a submission refused by measure (`receipt-promise-unmet`) is counted, MAX_SUBMISSIONS in a round (a round
  // begins at the attempt a re-roll of the step opened); any other failed finish (a cut fold) is the agent's turn again
  const agentAgain = isAgent && (field(latest?.finished?.error, 'code') !== REFUSED_CODE || submissionsLeft(model, id).left > 0);
  if (latest && !latest.finished) {
    m.state = isAgent ? 'agent' : latest.callStarted ? 'calling' : 'started';
    return;
  }
  // a step read through a choose: its takes stand, a failed latest attempt included
  const chosen = madeBy(m).find((o) => chooseOf(model, id, o) !== null);
  if (chosen !== undefined) {
    const takes = takesOf(model, id, chosen).length;
    const owed = body.takes ?? 1;
    // a paid call that came short (fewer takes than asked, or some that did not measure) is done with what it kept: the
    // rest is never asked for again by itself, since asking pays again (a re-roll asks). This holds for any done attempt
    // of a paid step that makes its takes in one call (a count option), whatever its executor said
    const short = latest?.outcome === 'done' && (isRecord(field(latest.finished?.details, 'short')) || (m.contract?.paid === true && m.contract.count !== undefined));
    // a step read through a choose is done whenever a take stands and nothing of it runs: an unclear or failed latest
    // attempt (a re-roll whose call never answered) is listed beside the takes, never in their way
    if (takes > 0 && (takes >= owed || latest?.outcome === 'failed' || latest?.outcome === 'unclear' || short)) {
      m.state = 'done';
      // once its takes were picked from, nothing more is asked of the step in this run (a fork at it makes it again)
      const pickedFrom = model.events.some((e) => e.type === 'picked' && e.step === chooseOf(model, id, chosen));
      const fork = `a fork at ${id} makes it again (pixelriver recipe fork ${model.header.id} --at ${id})`;
      if (latest?.outcome === 'unclear') problems.push(`step ${id}'s latest attempt (${latest.attempt}) sent a paid call that may have been billed and never answered: ${takes} take${takes === 1 ? '' : 's'} ${pickedFrom ? `stood and one was picked; ${fork}` : `stand and can be picked; or pixelriver recipe advance ${model.header.id} --resend ${id} --trial|--production sends it once more (a second charge if the first went through)`}`);
      if (short && takes < owed) problems.push(`step ${id}'s paid call came short: ${takes} of the ${owed} takes it owes ${pickedFrom ? `stood and one was picked; ${fork}` : `stand and can be picked, ${owed - takes} missing; pixelriver recipe reroll asks for more, and pays again`}`);
      else if (latest?.outcome === 'failed') problems.push(`step ${id}'s latest attempt (${latest.attempt}) failed (${String(field(latest.finished?.error, 'code'))}): ${takes} of the ${owed} takes it owes ${pickedFrom ? `stood and one was picked; ${fork}` : `stand and can be picked${takes < owed ? `, ${owed - takes} missing` : ''}, or it can be re-rolled`}`);
    } else if (latest?.outcome === 'unclear') m.state = 'unclear';
    else if (latest?.outcome === 'failed') {
      if (leftOn && (retry?.on ?? []).includes(String(field(latest.finished?.error, 'code')))) return turn(true);
      if (agentAgain) return turn();
      m.state = 'failed';
    } else turn();
    return;
  }
  if (!latest) return turn();
  const code = String(field(latest.finished?.error, 'code'));
  switch (latest.outcome) {
    case 'unclear':
      m.state = 'unclear';
      return;
    case 'failed':
      if (leftOn && (retry?.on ?? []).includes(code)) return turn(true);
      if (agentAgain) return turn();
      m.state = 'failed';
      return;
    case 'fail': {
      // a check that failed while a step retrying until it has a retry left: that step runs again first
      const answering = model.order.some((other) => other !== id && model.steps.get(other)?.body?.retry?.until === id && model.steps.get(other)?.retryDue === true);
      if (answering) return block(['a retry of the step before it']);
      m.state = 'failed';
      m.checkFailed = true;
      return;
    }
    default:
      if (untilDue) return turn(true);
      m.state = 'done';
  }
}

/** `value?.[key]` for a value of any type. */
function field(v: unknown, key: string): unknown {
  return isRecord(v) ? v[key] : undefined;
}

export type { TakeRef };
