// The Workshop's data: everything a game has had made, grouped by the thing it is, how each thing came to be, and what
// waits on whom. Home's Workshop pages draw it; this module reads only, and never runs, spends or writes anything.
//
// A thing is the runs that made one asset (groupThings decides it, over what the store reads): runs are one thing when
// one is forked from the other, continues from a take of the other or was entered with the file the other shipped, its
// bytes as shipped (both runs of one recipe: a size added later), when they ship to (or name as their path) the same
// path in the game, or when they are runs of the same recipe with the same name (the run's subject, compared without
// case, leading and trailing space, and with each run of white space as one space). A run of another recipe made from
// a file another thing's run made or shipped is its own thing, its lane naming where the file came from. A file made by hand (a one-step receipt, or a provenance record
// that names no recipe run) is a thing with no runs. A thing's id is its oldest run's (`r-<run>`), or for a thing with
// no runs its path's (`f-<hash>`), so it stays while that run does. What the game loads follows the provenance record
// at each path and the moves log (a file moved since it shipped is still the thing's); a file whose bytes are not the
// ones shipped is `changed`.
//
// What each view gets is data: states, numbers, ids and the values of options, never sentences (the pages say them).
// A picture is named by its address on the page (recipe-home.mts pictureSrc: an index handed out for a kept take of a
// run of this game or a result shipped into it, never a path), a run by its id, a take by its key (recipe-home.mts
// takeKey: `<attempt>[.<index>][@<run that keeps it>]`).
//
// Cost: every run is read once per change. Each run is read into a small summary (its digest), kept by the run's stamp
// (its log and choices: recipe-home.mts RunMemo, the cache Home's rows keep), so a poll that finds nothing changed reads
// no run at all: it stats each run's log and choices, the provenance records, the moves log and the shipped files, and
// asks each open run's lock as `recipe status` does. A shipped file is hashed when its stat changes (to tell a file
// edited by hand); no take is verified to draw a page; the shelf's "proven" (which verifies the runs it counts) is read
// only for the shelf, and kept by the same stamps. The requests handed in key only the views made from them.
//
// A run that does not read (a damaged log, a header that is not one) is said as data (`damaged`), never thrown; a run
// that is here only as its committed receipt (a clone) has no takes on this machine: its takes have no picture.
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { field, isFiniteNumber, isInt, isRecord } from '../guards.mts';
import { foldCase, linkOnTheWay } from '../paths.mts';
import { blindAspectOf, fileHashNow, groundOf, pictureFile, pictureSrc, providerName, RunMemo, scanRuns, takeKey, togetherWith } from '../recipe-home.mts';
import { readFrameData } from '../sprite-frames.mts';
import type { FrameData } from '../sprite-frames.mts';
import type { ClipData } from '../review-result.page.mjs';
import type { WsClean } from '../workshop.page.mjs';
import { textSrc } from '../recipe-home.mts';
import type { HomeWait, PictureRef } from '../recipe-home.mts';
import { bakeoffStamp, rulesStamp, runStamp, statOf, treeStamp } from '../recipe-rows.mts';
import { liveCandidateRuns, undecidedAspects } from '../bakeoff-live.mts';
import { pixelriverHome, projectPaths } from '../services/home.mts';
import { readAllAssetMeta } from '../services/provenance.mts';
import { lateSetAsides, runNow, setAsideFit, unfoldedChoices } from './choices.mts';
import { pathHolds } from './shipping.mts';
import type { RunNow } from './choices.mts';
import { committedRunDir } from './committed.mts';
import { factKindOf } from './facts.mts';
import { outsideWork, receiptLinkOf } from './library.mts';
import type { OutsideWork } from './outside-work.mts';
import { MOVES_FILE, readMoves } from './moves.mts';
import type { MoveEntry } from './moves.mts';
import { listCommittedOnly, listRuns, readRun, RUNS_DIR } from './receipts.mts';
import { inputFace, loadRecipe, parseRef, personalRecipesDir } from './recipe-file.mts';
import { checkRecipe, stageTitlesRead } from './check.mts';
import type { HiddenSource, Preset, Recipe, RecipeSource, RecipeStep } from './recipe-file.mts';
import { workshopLogic } from '../workshop-logic.page.mjs';
import { runRequestRefusal } from './requests.mts';
import { inputUse, planFork } from './forks.mts';
import type { RunRequestAsk } from './requests.mts';
import type { RunState } from './receipts.mts';
import { isRefusalMeasure } from './run-events.mts';
import type { RefusalMeasure, RunEvent } from './run-events.mts';
import { bodyOf, groupResultOf, own } from './run-header.mts';
import type { RecipeRunHeader } from './run-header.mts';
import { lockState } from './run-lock.mts';
import type { NotChecked, RunStatus, RunView, SkipReason, StepStateName, WaitsOn } from './run-state.mts';
import { notCheckedOf } from './run-state.mts';
import { runningOf, runStatusData } from './run-status.mts';
import { attemptJobOf } from './service-jobs.mts';
import type { AttemptJob } from './service-jobs.mts';
import type { RunStatusData } from './run-status.mts';
import { stepType } from './step-types.mts';
import { crossWords, readReadyFacts, readyStamp } from './variants.mts';
import type { ReadyFacts } from './variants.mts';
import { cardOperations, isServiceContract, opOptionOf } from './contracts.mts';
import { sizeInputMost } from './input-values.mts';
import { loadCards } from '../services/cards.mts';
import type { OperationLookup } from './contracts.mts';
import { imageRef, modelPaid, optionsInForce, paidSteps, paintKept, planCostOf, priceSteps, toolSteps } from './spend.mts';
import type { CostState, PaidStep, PlanCost, UnnamedImage } from './spend.mts';
import { gameImageProvider } from '../image.mts';
import { artOf } from './take-art.mts';
import type { TakeArt } from './take-art.mts';
import { withPreviewHashes } from './take-files.mts';
import { currentTake, madeBy, pickedTake, runModel, takesOf } from './takes.mts';
import type { RunModel, StepModel, Take } from './takes.mts';

type Env = Readonly<Record<string, string | undefined>>;

// ------------------------------------------------------------------------------------------------- what a run gives

/** A take as a run's summary keeps it: its key, step, attempt and index, the run that keeps it, its file, hash, size and measured facts. */
export type TakeLite = {
  key: string; step: string; attempt: number; output: string; index: number | null;
  /** The run that keeps its file (a take a fork reused is kept in the run that made it). */
  holder: string; take: string; hash: string; bytes: number;
  facts: Measured | null;
  /** The whole number its step drew the thing at on a ground (a picture an evidence step placed: its resolved `scale`), else null. */
  scale: number | null;
  /**
   * The words its step gave the picture (its record's `details.labels`, keyed by output, or `output.index` in a list: a
   * shot's "three-quarter from above", a clip strip's "walk: 6 poses over 1 s", a place on no capture), else null.
   */
  label: string | null;
  /** A painted take's art measure: how the run's clean will find it (take-art.mts), else null. */
  art: TakeArt | null;
  /** A picture its step resampled (a sprite clean's `details.resampled`): its art's size before and after, else null. */
  resampled: Resampled | null;
  /** Only a sprite.clean take with a recorded grid. */
  clean?: WsClean;
};
/**
 * A resample a clean made: the art's size in art pixels as read and as made (`27x41`, `22x32`), and in words beside the
 * size ("resampled 27×41 → 22×32"): the clean's notes tell the agent to say it to whoever approves.
 */
export type Resampled = { from: string; to: string; words: string };
/** What a picture measured: its size, colours, frames and transparency (each null when not measured). */
export type Measured = { kind: string | null; w: number | null; h: number | null; colours: number | null; frames: number | null; alpha: string | null; faces?: number };
/** An attempt's error: its code and message, and what a refusal measured (run-events.mts RefusalMeasure), where it did. */
export type AttemptError = { code: string; message: string; measured?: RefusalMeasure };
export type AttemptLite = {
  n: number; cause: string | null; outcome: string | null; startedAt: string; seconds: number | null; error: AttemptError | null; paidCall: boolean; stale: boolean;
  /** A service attempt's provider job: its newest job, until when its result is kept, when it last answered, a lost create (null: none sent). */
  job: AttemptJob | null;
  /** Agent work (agentWaited): `true` for an attempt of it, and the seconds the run waited for it (null where its events do not say). */
  agent?: true; waited?: number | null;
};
export type StepDigest = {
  id: string; stage: string; title: string; kind: string | null; stepType: string | null; variant: string | null; paid: boolean;
  /** `skipped` with the reason `sealed`: not run, its run sealed after it shipped something (what the seal dropped). */
  state: StepStateName; skipped: Skip | null; retryDue: boolean;
  /** The run that made what this step holds, when this run reused it (a fork's reused step or pick); else null. */
  madeIn: string | null;
  /** The steps it reads itself, and the inputs its bindings, options and condition name (`$input.<name>`). */
  reads: string[]; inputs: string[];
  /** The item of the list it runs for, when it is a step of a group (`sized-32x32`: `32x32`); else null. */
  item: string | null;
  attempts: AttemptLite[];
  /** Every take of its outputs (none for a pick), and the current take of its first output (a pick's: the picked take). */
  takes: TakeLite[]; current: string | null;
  /** A pick's latest pick (or the one its reuse carries): who, how, why and when. */
  pick: { take: string | null; by: string | null; via: string | null; why: string | null; at: string | null } | null;
  /**
   * A check's latest outcome: pass or fail, its error code, the misses it named, what it measured (plain values), and on
   * a fail each measure that failed with the value asked (`details.failed` of its finish; none from a check that does
   * not say), and what each measure it holds to was asked to be, pass or fail (`details.limits`; none from a check that
   * does not say).
   */
  check: { outcome: string; code: string | null; misses: string[]; measured: Record<string, string | number | boolean>; failed: FailedMeasure[]; limits: Record<string, string | number>;
    /** Where its subject is in the checked picture (x, y, width, height), and for a clip the frame it is of (from 1); null where the check said none. */
    box: [number, number, number, number] | null; boxFrame: number | null } | null;
  /** What its newest finished attempt ran with (its resolved options, else those it started with), as plain values; none before one finished. */
  used: Record<string, unknown>;
};
/** Why a step reads as skipped: the run state's reasons, and `sealed` (not run: its run sealed after it shipped something). */
export type Skip = SkipReason | 'sealed';
/** One measure a check failed on, and the value asked of it (null when none was). */
export type FailedMeasure = { measure: string; limit: string | number | null; frames?: number[] };
/**
 * What failed, wherever a cell, a wait or a dock's status carries a failure: the check step that failed (null for a step
 * that failed with an error), its code, the measures it failed on (keys of the check's `measured`), and the value asked of
 * the first of them, when one was.
 */
export type Failed = { check: string | null; code: string | null; measures: string[]; limit?: string | number; frames?: Record<string, number[]> };
export type ResultDigest = {
  /**
   * `group`: the result of the recipe as written that it is one item of (a part of one piece of work), else null. `take`:
   * its take's key, and `of` the step and output that take is of (`clean.sprite`): for a pick's, the step picked from.
   */
  name: string; group: string | null; step: string | null; take: string | null; of: string | null;
  approved: { by: string; rule: string | null; via: string; at: string } | null;
  setAside: { by: string; why: string | null; via: string; at: string } | null;
  failedChecks: string[]; out: string | null;
  /** The checks of it that never ran because the run was asked to skip them, and who asked; null when none was. */
  notChecked: NotChecked | null;
  shipped: { path: string; hash: string } | null;
  parts: Array<{ name: string; shipped: { path: string; hash: string } | null }>;
  /** Its own chain is settled, so it may be judged whatever the run's other results are doing; left unmade by a cancel after another result shipped. */
  ready: boolean; dropped: boolean;
};
/** A file a run's `shipped` line put into the game (a result or a part of it), with the size of the take it was. */
export type ShippedLite = { result: string; part: string | null; path: string; hash: string; bytes: number | null; at: string };
/** A file a one-step receipt wrote into the game. */
export type HandOutput = { path: string; hash: string; bytes: number; at: string; made: MadeWords };
/** What made a file no recipe run made, for a card (one or two words) and in full: as its receipt or record says, never more. */
export type MadeWords = { word: string; long: string };
/**
 * One run as the Workshop keeps it between reads: what its header says, its state, its steps, takes and results, the
 * files it shipped, and why it does not read (`damaged`). `kind` is `step` for a one-step receipt (its files are made by
 * hand), `unreadable` for a run whose header or log does not read as a recipe run's.
 */
export type RunDigest = {
  id: string; kind: 'recipe' | 'step' | 'unreadable'; committed: boolean; damaged: string[];
  createdAt: string | null; by: string | null;
  /** Its recipe as the run pinned it, with the names that copy gives its stages (by stage word). */
  recipe: { id: string; title: string; revision: number; hash: string; makes: string | null; stageTitles: Record<string, string> } | null;
  subject: string | null; aspect: string | null; preset: string | null; purpose: string | null;
  /** The value of the recipe's first required text input (its brief), or null. */
  brief: string | null;
  parent: { run: string; step: string } | null; entry: string | null; stopAt: string | null;
  /**
   * Each file it was entered with: its port, its project path (null for a file from outside), its hash as brought, and the
   * take it was; its copy in the run's folder (`kept`, run-relative, and its size); the step whose output it stands for
   * (`stands`: the step the entry step reads at that port), or null where the recipe does not say.
   */
  brought: Array<{ port: string; path: string | null; hash: string; from: { run: string; step: string; attempt: number; output: string; index: number | null } | null; kept: string | null; bytes: number | null; stands: string | null }>;
  options: Record<string, Record<string, unknown>>; variants: Record<string, string>;
  /** What its preset sets (`<step>.<option>`) and which variant it picks per step (none without a preset). */
  presetSet: Record<string, unknown>; presetVariants: Record<string, string>;
  /** Each input's value (a file input as its project path or base name, and its hash). */
  inputs: Record<string, unknown>;
  /** The size input's value (`WxH`), the first input of type size, or null. */
  size: string | null;
  /** Every path its results name in the game (their paths in force, the header's, the shipped files). */
  paths: string[];
  /** `supersededBy`: the fork whose approved result closed it (only then). */
  status: RunStatus | null; sealed: string | null; cancelled: { why: string | null; at: string; supersededBy?: string } | null;
  waitsOn: WaitsOn; finished: boolean;
  /** The newest line of its log, and of each step's finished attempts (when a wait began). */
  last: string | null; stepAt: Record<string, string>;
  steps: StepDigest[]; results: ResultDigest[]; outside: string[];
  shipped: ShippedLite[];
  /** Results the person set aside after the run was sealed approved, not handed to the agent yet. */
  lateAsides: string[];
  /** Every set-aside of the person after the run was sealed approved (choices.mts lateSetAsides), handed to the agent or not. */
  setAsideLater: Array<{ result: string; why: string | null; at: string; handled: boolean; remake: string | null }>;
  /** A one-step receipt's files in the game. */
  outputs: HandOutput[];
  /** The paid services its own attempts called, and those of the steps it reused, by name (`OpenAI`). */
  accounts: string[]; reusedAccounts: string[];
  /** Finished attempts' seconds by step type (a test's stand-in and a recovered result left out), for the usual time. */
  timings: Array<[string, number]>;
  takes: number;
  /** Each stage that another recipe made (a `use` step's): the step that recipe's result comes from (usesOf). */
  faces: Record<string, string>;
  /**
   * The choices written and not folded yet, whoever wrote them: a cancel, and the results an approval or set-aside answers;
   * `aside`: the results the person set aside.
   */
  unfolded: { cancel: boolean; answered: string[]; aside: string[] };
  /** The batch its header names (`recipe run --batch`), or null. */
  batch: string | null;
  /** Its results whose newest approval was the agent's or a stand-in's (agentApprovalsOf). */
  agentApproved: AgentApprovalLite[];
};
/**
 * A result whose newest approval in its run's log is the agent's or a stand-in's: who, the part of the person's rule it
 * named (the agent's) or its reason (a stand-in's), when, and when the person set it aside since, before it shipped
 * (null: they did not; their word after it shipped is the run's `setAsideLater`).
 */
export type AgentApprovalLite = { result: string; by: 'agent' | 'stand-in'; rule: string | null; why: string | null; at: string; asideAt: string | null };

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
/** A title as a word inside a line: its first letter lower case where it only starts a word ("Flask sprite", not "3D"). */
const lowerHead = (title: string) => title.replace(/^[A-Z](?=[a-z]|\s|$)/, (c) => c.toLowerCase());
const safe = <T,>(f: () => T, fallback: T): T => {
  try {
    return f();
  } catch {
    return fallback;
  }
};
/** A path as the Workshop compares paths: forward slashes, no leading `./`, case folded where the file system ignores case. */
const pathKey = (p: string) => foldCase(p.replace(/\\/g, '/').replace(/^(\.\/)+/, ''));
/** A run's name as runs are joined by it: without case and leading or trailing space, each run of white space one space (`tile 1` is not `tile1`). */
export const nameKey = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const shortHash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);
/** The same opaque key joins an object's public view to a manually recorded file in Assets. */
export const workshopFileId = (file: string) => `f-${shortHash(pathKey(file)).slice(0, 12)}`;

/** What the Workshop shows of a file's measured facts (facts.mts): its kind, size, colours, frames and alpha, each null where not measured. */
export function measuredOf(facts: unknown): Measured | null {
  if (!isRecord(facts)) return null;
  const n = (v: unknown) => (isInt(v) ? v : null);
  const faces = facts.kind === 'mesh' ? n(facts.faces) : null;
  return { kind: str(facts.kind), w: n(facts.width), h: n(facts.height), colours: n(facts.colours), frames: n(facts.frames), alpha: str(facts.alpha), ...(faces !== null ? { faces } : {}) };
}
/** Read only the attempt that produced the take, including the record a fork carries with a reused take. */
function liteOf(t: Take, run: string, scale: number | null, art: TakeArt | null, m: StepModel): TakeLite {
  const records = field(m.reused, 'records');
  const record: unknown = t.run === null ? m.attempts.find((a) => a.attempt === t.attempt)?.finished : Array.isArray(records) ? records.find((r) => field(r, 'attempt') === t.attempt) : null;
  const details = field(record, 'details');
  const clean = m.body?.type === 'sprite.clean' ? cleanOf(details, field(record, 'resolved')) : null;
  return { key: takeKey(t), step: t.step, attempt: t.attempt, output: t.output, index: t.index ?? null, holder: t.run ?? run, take: t.take, hash: t.hash, bytes: t.bytes, facts: measuredOf(t.facts), scale, art, label: labelOf(details, t), resampled: resampledOf(details), ...(clean ? { clean } : {}) };
}
/** The actual grid and settings of the clean. Older receipts may have no grid and a fitted cell may be fractional. */
function cleanOf(details: unknown, resolved: unknown): WsClean | null {
  const pair = (v: unknown, valid: (n: unknown) => n is number): [number, number] | null =>
    Array.isArray(v) && v.length === 2 && valid(v[0]) && v[0] > 0 && valid(v[1]) && v[1] > 0 ? [v[0], v[1]] : null;
  if (!isRecord(details) || !isRecord(details.grid)) return null;
  const canvas = pair(details.canvas, isInt);
  const cell = pair(details.grid.cell, isFiniteNumber);
  const native = pair(details.grid.native, isInt);
  if (!canvas || !cell || !native || typeof details.forcedCell !== 'boolean' || typeof details.trimmed !== 'boolean') return null;
  const method = str(details.grid.method);
  const cleared = field(details.background, 'cleared');
  const sample = field(resolved, 'sample');
  const merge = field(resolved, 'merge');
  const alpha = field(resolved, 'alphaThreshold');
  return {
    canvas, cell, native, method: method && ['exact', 'approximate', 'given', 'fit', 'fitted'].includes(method) ? method : null,
    forcedCell: details.forcedCell, trimmed: details.trimmed, cleared: typeof cleared === 'boolean' ? cleared : null,
    fitted: isRecord(details.fitted), placed: isRecord(details.placed),
    sample: sample === 'mode' || sample === 'centre' ? sample : null, merge: isFiniteNumber(merge) ? merge : null,
    alphaThreshold: isInt(alpha) ? alpha : null, paletteColours: isInt(details.paletteColours) ? details.paletteColours : null,
  };
}
/** The resample of the attempt that made a take, else null. */
function resampledOf(details: unknown): Resampled | null {
  const r = field(details, 'resampled');
  const pair = (v: unknown) => (Array.isArray(v) && v.length === 2 && v.every((n) => isInt(n) && n > 0) ? `${v[0]}x${v[1]}` : null);
  const from = pair(field(r, 'from'));
  const to = pair(field(r, 'to'));
  return from && to ? { from, to, words: `resampled ${timesSizes(from)} → ${timesSizes(to)}` } : null;
}
/** A sentence the page shows with its sizes as the page says them: "260x401 art pixels, not 32x32" is "260×401 …, not 32×32". */
const timesSizes = (s: string): string => s.replace(/(\d)x(\d)/g, '$1×$2');
/** A take's words from the details of the attempt that made it (its own, or the record a fork's reuse carries). */
function labelOf(details: unknown, t: Take): string | null {
  const fit = field(details, 'fit');
  const front = field(details, 'front');
  if (t.output === 'model' && isRecord(fit) && isFiniteNumber(fit.height) && isFiniteNumber(fit.heightAfter)) {
    return fit.height + ' m → ' + fit.heightAfter + ' m' + (fit.lowestAfter === 0 ? ' · Grounded' : '');
  }
  if (t.output === 'model' && isRecord(front) && isFiniteNumber(front.turn)) {
    return front.confirmed === true ? 'Rotated ' + front.turn + '°' : 'Front unconfirmed';
  }
  const before = field(field(details, 'before'), 'bytes');
  const after = field(field(details, 'after'), 'bytes');
  if (t.output === 'model' && isInt(before) && isInt(after)) return Math.round(before / 1024) + ' KiB → ' + Math.round(after / 1024) + ' KiB';
  const label = field(field(details, 'labels'), t.index !== undefined ? `${t.output}.${t.index}` : t.output);
  return typeof label === 'string' ? label.slice(0, 200) : null;
}
const blank = (id: string, kind: RunDigest['kind'], damaged: string[], committed = false): RunDigest => ({
  id, kind, committed, damaged, createdAt: null, by: null, recipe: null, subject: null, aspect: null, preset: null, purpose: null, brief: null,
  parent: null, entry: null, stopAt: null, brought: [], options: {}, variants: {}, presetSet: {}, presetVariants: {}, inputs: {}, size: null, paths: [], status: null, sealed: null,
  cancelled: null, waitsOn: null, finished: false, last: null, stepAt: {}, steps: [], results: [], outside: [], shipped: [], lateAsides: [], setAsideLater: [], outputs: [],
  accounts: [], reusedAccounts: [], timings: [], takes: 0, faces: {}, unfolded: { cancel: false, answered: [], aside: [] },
  batch: null, agentApproved: [],
});
const DAMAGE_SKIP = new Set(['cut-tail', 'no-final-newline']);

/** A one-step receipt's files in the game (an evidence step's pictures are no files of the game). */
function handOutputs(r: RunState): HandOutput[] {
  const h = r.header;
  if (h?.kind !== 'step') return [];
  const pinned = isRecord(h.step.contract) ? h.step.contract.evidence : undefined;
  if (pinned === true || (pinned === undefined && stepType(h.step.type)?.evidence === true)) return [];
  return r.steps.flatMap((s) => s.attempts.flatMap((a) => {
    const done = a.finished;
    const made = madeWords(outsideWork(h.step.type, a.started?.who, done?.details), h.step.type, field(done?.provider, 'id'));
    const outs = done && Array.isArray(done.outputs) ? done.outputs : [];
    return outs.flatMap((o): HandOutput[] => (isRecord(o) && typeof o.path === 'string' && o.path && typeof o.hash === 'string' && isInt(o.bytes) ? [{ path: o.path.replace(/\\/g, '/'), hash: o.hash, bytes: o.bytes, at: str(done?.finishedAt) ?? done?.at ?? '', made }] : []));
  }));
}

/** The words of a file no run made: from its `pixelriver made` receipt, else the command that wrote it, else its record's provider alone. */
function madeWords(work: OutsideWork | null, type: string | null, provider: unknown): MadeWords {
  if (work?.brought || (type === null && provider === 'brought')) return { word: 'Brought in', long: 'In the game before it was tracked' };
  if (work) return { word: work.script !== null ? 'By script' : work.by === 'person' ? 'By hand' : 'By tool', long: [work.script, work.tool].filter(Boolean).join(' · ') };
  if (type !== null) return { word: 'By command', long: `pixelriver ${type.replace(/\./g, ' ')}` };
  return provider === 'agent' ? { word: 'In code', long: 'Made in code by your agent' } : provider === 'person' ? { word: 'By hand', long: 'Made by a person' } : typeof provider === 'string' ? { word: 'By tool', long: provider } : { word: 'No receipt', long: 'How it was made is not known' };
}

/** A run's summary, read from its files; a run that does not read is said so. */
export function readDigest(projectRoot: string, id: string): RunDigest {
  const root = path.resolve(projectRoot);
  const r = safe(() => readRun(root, id), null);
  if (!r) return blank(id, 'unreadable', ['the run could not be read']);
  const damaged = r.problems.filter((p) => !DAMAGE_SKIP.has(p.code)).map((p) => p.message);
  if (r.header?.kind === 'step') return { ...blank(id, 'step', damaged, r.committed), createdAt: r.header.createdAt, by: r.header.by, outputs: handOutputs(r), sealed: r.state };
  const h = r.header;
  if (h?.kind !== 'recipe' || r.sealed === null) return blank(id, 'unreadable', damaged.length ? damaged : ['the run\'s header or log does not read'], r.committed);
  const model = runModel(h, r.events);
  const view = r.computed;
  const base = headerPart(h, r.committed, damaged);
  if (!model || !view) return { ...base, kind: 'unreadable', damaged: [...damaged, 'the recipe the run pinned does not parse'] };
  return { ...base, brought: base.brought.map((b) => ({ ...b, stands: standsFor(h, model.recipe, b.port) })), ...stepsPart(root, id, model, view, r) };
}

/**
 * The step whose output a file brought at `port` stands for: the step the run's entry step reads there (its first
 * `$step.<id>` binding of that port, in the variant the run picked), or null where it names none.
 */
function standsFor(h: RecipeRunHeader, recipe: Recipe, port: string): string | null {
  const entry = h.entry !== null ? recipe.steps.find((s) => s.id === h.entry) : undefined;
  const refs = entry ? own(bodyOf(entry, h.variants)?.body.needs ?? {}, port) ?? [] : [];
  for (const ref of refs) {
    const r = parseRef(ref);
    if (r?.kind === 'step') return r.step;
  }
  return null;
}

/** What a recipe run's header says. */
function headerPart(h: RecipeRunHeader, committed: boolean, damaged: string[]): RunDigest {
  const inputs: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(h.inputs)) inputs[k] = isRecord(v) && typeof v.hash === 'string' ? { file: str(v.path) ?? str(v.file) ?? null, hash: v.hash } : v;
  return {
    ...blank(h.id, 'recipe', damaged, committed),
    createdAt: h.createdAt, by: h.by,
    subject: h.subject, aspect: h.aspect, preset: h.preset, purpose: h.purpose,
    parent: h.parent ? { run: h.parent.run, step: h.parent.step } : null, entry: h.entry, stopAt: h.stopAt,
    brought: Object.entries(h.brought).map(([port, b]) => ({ port, path: b.path, hash: b.hash, from: b.from ? { run: b.from.run, step: b.from.step, attempt: b.from.attempt, output: b.from.output, index: b.from.index ?? null } : null, kept: b.kept, bytes: b.bytes, stands: null })),
    options: h.options, variants: h.variants, inputs, ...presetOf(h),
    batch: h.batch,
  };
}

/**
 * The results of a run whose newest approval is the agent's or a stand-in's, from its log (AgentApprovalLite): the
 * owner's set-aside marks one set aside; a set-aside by anyone else takes the approval back, so nothing of it is listed.
 */
export function agentApprovalsOf(events: readonly RunEvent[]): AgentApprovalLite[] {
  const out = new Map<string, AgentApprovalLite>();
  for (const e of events) {
    if (typeof e.result !== 'string') continue;
    const by = e.by;
    if (e.type === 'approved') {
      if (by === 'agent' || by === 'stand-in') out.set(e.result, { result: e.result, by, rule: str(e.rule), why: str(e.why), at: e.at, asideAt: null });
      else out.delete(e.result);
    } else if (e.type === 'set-aside' && by === 'person') {
      const had = out.get(e.result);
      if (had && had.asideAt === null) out.set(e.result, { ...had, asideAt: e.at });
    } else if (e.type === 'set-aside') out.delete(e.result);
  }
  return [...out.values()];
}

/** A box as a check measured it: four whole numbers, x and y at least 0, width and height at least 1; else null. */
const boxOf = (v: unknown): [number, number, number, number] | null => (Array.isArray(v) && v.length === 4 && v.every((x, i) => isInt(x) && x >= (i < 2 ? 0 : 1)) ? [Number(v[0]), Number(v[1]), Number(v[2]), Number(v[3])] : null);

/** What a run's pinned preset sets and which variants it picks. */
function presetOf(h: RecipeRunHeader): { presetSet: Record<string, unknown>; presetVariants: Record<string, string> } {
  const text = h.preset ? own(h.recipe.files, `presets/${h.preset}.json`) : undefined;
  const v: unknown = text ? safe<unknown>(() => JSON.parse(text), null) : null;
  const variants: Record<string, string> = {};
  if (isRecord(v) && isRecord(v.variants)) for (const [k, x] of Object.entries(v.variants)) if (typeof x === 'string') variants[k] = x;
  return { presetSet: isRecord(v) && isRecord(v.set) ? { ...v.set } : {}, presetVariants: variants };
}

/** The steps of a run's recipe as written that run for each item of a list (`each`): their ids, the written-out steps' prefix. */
function groupsOf(h: RecipeRunHeader): string[] {
  const text = own(h.recipe.files, 'written/recipe.json');
  const v: unknown = text ? safe<unknown>(() => JSON.parse(text), null) : null;
  return isRecord(v) && Array.isArray(v.steps) ? v.steps.flatMap((s) => (isRecord(s) && typeof s.id === 'string' && typeof s.each === 'string' ? [s.id] : [])) : [];
}

/**
 * For each step of a run's recipe as written that is another recipe (`use`): its stage, and the step that recipe's first
 * result comes from as the run has it (`<use id>-<inner id>`), read from the recipes the run pinned.
 */
function usesOf(h: RecipeRunHeader): Record<string, string> {
  const json = (file: string): unknown => {
    const text = own(h.recipe.files, file);
    return text ? safe<unknown>(() => JSON.parse(text), null) : null;
  };
  const v = json('written/recipe.json');
  const out: Record<string, string> = {};
  for (const s of isRecord(v) && Array.isArray(v.steps) ? v.steps : []) {
    if (!isRecord(s) || typeof s.id !== 'string' || typeof s.stage !== 'string' || s.kind !== 'use') continue;
    const inner = json(`written/use/${s.id}/recipe.json`);
    const first = isRecord(inner) && Array.isArray(inner.results) ? inner.results[0] : undefined;
    const ref = isRecord(first) && typeof first.from === 'string' ? parseRef(first.from) : null;
    if (ref?.kind === 'step') out[s.stage] = `${s.id}-${ref.step}`;
  }
  return out;
}

/** The person's set-asides after the seal, as read once: those not handed to the agent yet, and every one. */
function latePart(root: string, id: string, read: boolean): Pick<RunDigest, 'lateAsides' | 'setAsideLater'> {
  const late = read ? safe(() => lateSetAsides(root, id), [] as ReturnType<typeof lateSetAsides>) : [];
  return { lateAsides: late.filter((l) => !l.handled).map((l) => l.result), setAsideLater: late.map((l) => ({ result: l.result, why: l.why, at: l.at, handled: l.handled, remake: l.remake?.run ?? null })) };
}

/**
 * Whether the run that makes a set-aside result again (choices.mts takeUpSetAsides) answers it now: it is at work, or it
 * shipped the result (its own or to the same path). Read from the remake's own summary, which is read again when it
 * moves (the set-aside's run is not).
 */
function remakeAnswers(m: Model, r: RunDigest, l: RunDigest['setAsideLater'][number]): boolean {
  const d = l.remake !== null ? m.runs.get(l.remake) : undefined;
  if (!d) return false;
  const at = r.shipped.find((x) => x.result === l.result && x.part === null)?.path;
  return (d.sealed === null && !d.cancelled) || d.shipped.some((x) => x.part === null && (x.result === l.result || (at !== undefined && pathKey(x.path) === pathKey(at))));
}

/**
 * Whether a run makes again a result the owner set aside: a fork made after the owner set aside its parent's result, or
 * the run that takes up a set-aside after it shipped (choices.mts takeUpSetAsides names it).
 */
const remakeOf = (m: Model, run: string): boolean => {
  const r = m.runs.get(run);
  const p = r?.parent ? m.runs.get(r.parent.run) : undefined;
  const made = r?.createdAt ?? null;
  if (p && made !== null && p.results.some((x) => x.setAside !== null && x.setAside.by === 'person' && x.setAside.at <= made)) return true;
  return [...m.runs.values()].some((x) => x.setAsideLater.some((l) => l.remake === run));
};

/**
 * The set-asides after the seal that still wait on the agent to make the result again: not where another run's file
 * replaced it, and not one a remake answers (remakeAnswers): the remake's own waits stand for it then, so the thing
 * shows one card with the agent, not two; a remake set aside or cancelled without shipping leaves it waiting again.
 */
const owedAsides = (m: Model, r: RunDigest) => r.setAsideLater.filter((l) => !replacedAt(m, r, l.result) && !remakeAnswers(m, r, l));

/** The inputs a step of a run names in its bindings, its options in force and its condition (`$input.<name>`). */
function inputsNamed(model: RunModel, id: string): string[] {
  const step = model.recipe.steps.find((s) => s.id === id);
  const b = step ? bodyOf(step, model.header.variants)?.body : undefined;
  if (!step || !b) return [];
  const text = JSON.stringify([b.needs, b.with, own(model.header.options, id) ?? {}, step.when]);
  return [...new Set([...text.matchAll(/\$input\.([A-Za-z][A-Za-z0-9_-]*)/g)].map((x) => x[1]))];
}

/**
 * How long a run waited for an attempt of agent work, in seconds: from the step's newest `handed` event to the agent
 * before the attempt began (and after the step's attempt before it ended) to when the work was handed in (its finish).
 * Agent work starts its attempt only when it is handed in, so the attempt's own times say nothing of the wait; null
 * where the events do not say (no hand-over among them, an attempt not finished, a time that does not read).
 */
export function agentWaited(events: readonly RunEvent[], step: string, a: { started: RunEvent; finished: RunEvent | null }, before: { started: RunEvent; finished: RunEvent | null } | null): number | null {
  const f = a.finished;
  if (!f) return null;
  const after = before ? (before.finished ?? before.started).n : 0;
  const handed = events.filter((e) => e.type === 'handed' && e.step === step && e.to === 'agent' && e.n > after && e.n < a.started.n).at(-1);
  if (!handed) return null;
  const s = (Date.parse(str(f.finishedAt) ?? f.at) - Date.parse(handed.at)) / 1000;
  return Number.isFinite(s) && s >= 0 ? s : null;
}

/** The provider of Codex's own pictures (image.mts): it runs on the person's Codex plan and spends no money, so it is no paid account. */
const CODEX_IMAGES = 'codex-native-image';

/** What a recipe run's log says: its recipe, state, steps, takes, results and shipped files. */
function stepsPart(root: string, id: string, model: RunModel, view: RunView, r: RunState): Partial<RunDigest> {
  const h = model.header;
  const recipe = model.recipe;
  const briefInput = recipe.inputs.find((i) => i.type === 'text' && !i.optional);
  const sizeInput = recipe.inputs.find((i) => i.type === 'size');
  const accounts = new Set<string>();
  const reusedAccounts = new Set<string>();
  const timings: Array<[string, number]> = [];
  const stepAt: Record<string, string> = {};
  let takes = 0;
  const groups = groupsOf(h);
  const itemOf = (id: string) => {
    const g = groups.filter((x) => id.startsWith(`${x}-`)).sort((a, b) => b.length - a.length)[0];
    return g ? id.slice(g.length + 1) : null;
  };
  // a run sealed after it shipped something: a step it never ran is not run (what the seal dropped), as recipe status says
  const sealedAfterShip = view.sealed !== null && r.events.some((e) => e.type === 'shipped');
  const steps: StepDigest[] = view.steps.map((s) => {
    const m = model.steps.get(s.id);
    const dropped = sealedAfterShip && !['done', 'skipped', 'failed', 'unclear'].includes(s.state);
    const madeIn = m?.reused && isRecord(m.reused.from) ? str(m.reused.from.run) : m?.pickReused && isRecord(m.pickReused.from) ? str(m.pickReused.from.run) : null;
    const attempts: AttemptLite[] = (m?.attempts ?? []).map((a, i, all) => {
      const f = a.finished;
      const startedAt = str(f?.startedAt) ?? a.started.at;
      const finishedAt = str(f?.finishedAt);
      const seconds = finishedAt ? (Date.parse(finishedAt) - Date.parse(startedAt)) / 1000 : null;
      // what a refusal measured travels with its error (a brought file's art size beside the size asked)
      const err = f && isRecord(f.error) && typeof f.error.code === 'string' ? { code: f.error.code, message: str(f.error.message) ?? '', ...(isRefusalMeasure(f.error.measured) ? { measured: f.error.measured } : {}) } : null;
      // agent work starts its attempt when it is handed in: its time is the wait, from when the step was handed over
      const agent = a.started.kind === 'agent' ? { agent: true as const, waited: agentWaited(model.events, s.id, a, all[i - 1] ?? null) } : {};
      return { n: a.attempt, cause: a.cause, outcome: a.outcome, startedAt, seconds: seconds !== null && Number.isFinite(seconds) && seconds >= 0 ? seconds : null, error: err, paidCall: a.callStarted, stale: a.stale, job: attemptJobOf(root, id, a), ...agent };
    });
    for (const a of m?.attempts ?? []) {
      const f = a.finished;
      // a service call not finished whose create went out (at the provider, or its answer lost) used the provider's account
      if (!f && m?.contract?.paid === true && a.creates.length && isServiceContract(m.contract)) accounts.add(providerName(m.contract.service.card));
      if (!f) continue;
      stepAt[s.id] = f.at;
      const p = f.provider;
      if (m?.contract?.paid === true && isRecord(p) && typeof p.id === 'string' && p.id !== CODEX_IMAGES) accounts.add(providerName(p.id));
      const done = a.outcome === 'done' || a.outcome === 'pass' || a.outcome === 'fail';
      const sec = attempts.find((x) => x.n === a.attempt)?.seconds ?? null;
      if (done && s.stepType && sec !== null && f.recovered !== true && !(isRecord(f.details) && f.details.testExecutor === true)) timings.push([s.stepType, sec]);
    }
    const rp = m?.reused?.provider;
    if (m?.contract?.paid === true && isRecord(rp) && typeof rp.id === 'string' && rp.id !== CODEX_IMAGES) reusedAccounts.add(providerName(rp.id));
    const outs = m && m.kind !== 'choose' ? madeBy(m) : [];
    // a picture placed on a ground: the scale its attempt drew the thing at, so a page can frame the thing on it
    const evidence = s.stepType !== null && stepType(s.stepType)?.evidence === true;
    // (an inset drew it larger again, by the whole number its details name)
    const scaleOf = (t: Take) => {
      const fin = evidence ? m?.attempts.find((a) => a.attempt === t.attempt)?.finished : undefined;
      const used = fin?.resolved;
      const scale = isRecord(used) && isInt(used.scale) && used.scale >= 1 ? used.scale : null;
      if (scale === null || t.output !== 'inset') return scale;
      const k = field(field(fin?.details, 'inset'), 'scale');
      return isInt(k) && k >= 1 ? scale * k : null;
    };
    const mine = m ? outs.flatMap((o) => takesOf(model, s.id, o)).map((t) => liteOf(t, id, t.run === null ? scaleOf(t) : null, artOf(model, t), m)) : [];
    takes += mine.filter((t) => t.holder === id).length;
    const cur = m ? (m.kind === 'choose' ? pickedTake(model, s.id) : outs.length ? currentTake(model, s.id, outs[0]) : null) : null;
    const pickEv = m?.kind === 'choose' ? (m.pickReused ?? m.picks.at(-1) ?? null) : null;
    const latest = m?.kind === 'check' ? m.attempts.filter((a) => !a.stale && a.finished).at(-1)?.finished ?? null : null;
    const measured: Record<string, string | number | boolean> = {};
    // the subject's box is said apart (the check's `box`, a clip's frame in its details), never as a measure
    if (latest && isRecord(latest.measured)) for (const [k, v] of Object.entries(latest.measured)) if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') measured[k] = v;
    const box = boxOf(field(latest?.measured, 'box'));
    const boxFrame = field(latest?.details, 'boxFrame');
    const checkErr = latest && isRecord(latest.error) ? latest.error : null;
    const said = latest && isRecord(latest.details) && Array.isArray(latest.details.failed) ? latest.details.failed : [];
    const named = said.flatMap((x): FailedMeasure[] => {
      if (!isRecord(x) || typeof x.measure !== 'string') return [];
      const frames = framesOfFailure(x, str(checkErr?.message) ?? '');
      return [{ measure: x.measure, limit: typeof x.limit === 'string' || typeof x.limit === 'number' ? x.limit : null, ...(frames.length ? { frames } : {}) }];
    });
    // a failed measure the check measured only in its failure (a model's heads): its value beside the others, so its row has one
    for (const x of said) if (isRecord(x) && typeof x.measure === 'string' && !(x.measure in measured) && (typeof x.value === 'number' || typeof x.value === 'string')) measured[x.measure] = x.value;
    // a check that named none (made before checks named them): what can be read from its measures against what was asked
    const failed = named.length || !latest ? named : pageLogic().measuresFrom(latest.measured, latest.resolved);
    const limits: Record<string, string | number> = {};
    if (latest && isRecord(latest.details) && isRecord(latest.details.limits)) for (const [k, v] of Object.entries(latest.details.limits)) if (typeof v === 'string' || typeof v === 'number') limits[k] = v;
    // a clip check's subject measures by their own names, beside the sheet's size (clipCheckRead)
    const read = latest ? clipCheckRead(measured, limits, failed, field(field(latest.details, 'limits'), 'scale')) : null;
    // what the newest finished attempt ran with: the options it resolved, else those it started with
    const ran = (m?.attempts ?? []).filter((a) => !a.stale && a.finished !== null).at(-1);
    const used: Record<string, unknown> = isRecord(ran?.finished?.resolved) ? { ...ran.finished.resolved } : isRecord(ran?.started.options) ? { ...ran.started.options } : {};
    return {
      id: s.id, stage: s.stage, title: s.title, kind: s.kind, stepType: s.stepType, variant: s.variant, paid: m?.contract?.paid === true,
      state: dropped ? 'skipped' : s.state, skipped: dropped ? 'sealed' : s.skipped, retryDue: dropped ? false : s.retryDue, madeIn, reads: [...(model.direct.get(s.id) ?? [])], inputs: inputsNamed(model, s.id), item: itemOf(s.id), attempts,
      takes: mine, current: cur ? takeKey(cur) : null,
      pick: pickEv ? { take: isRecord(pickEv.take) && isInt(pickEv.take.attempt) ? takeKey({ attempt: pickEv.take.attempt, ...(isInt(pickEv.take.index) ? { index: pickEv.take.index } : {}), run: str(pickEv.take.run) }) : null, by: str(pickEv.by), via: str(pickEv.via), why: str(pickEv.why), at: pickEv.at } : null,
      check: latest && read ? { outcome: String(latest.outcome), code: str(checkErr?.code), misses: (str(checkErr?.message) ?? '').split('; ').filter(Boolean).map(timesSizes), measured: read.measured, failed: latest.outcome === 'fail' ? read.failed : [], limits: read.limits, box, boxFrame: box && isInt(boxFrame) && boxFrame >= 1 ? boxFrame : null } : null,
      used,
    };
  });
  const allTakes = steps.flatMap((s) => s.takes);
  const bytesOf = (hash: string) => allTakes.find((t) => t.hash === hash)?.bytes ?? null;
  const shippedFiles = new Map<string, ShippedLite>();
  for (const e of r.events) {
    if (e.type !== 'shipped' || typeof e.result !== 'string' || typeof e.path !== 'string' || typeof e.hash !== 'string') continue;
    const part = str(e.part);
    shippedFiles.set(`${e.result}\u0000${part ?? ''}`, { result: e.result, part, path: e.path, hash: e.hash, bytes: bytesOf(e.hash), at: e.at });
  }
  const results: ResultDigest[] = view.results.map((x) => ({
    name: x.name, group: groupResultOf(h, x.name), step: x.step, take: x.take ? takeKey({ attempt: x.take.attempt, ...(x.take.index !== undefined ? { index: x.take.index } : {}), run: x.take.run ?? null }) : null, of: x.take ? `${x.take.step}.${x.take.output}` : null,
    approved: x.approved ? { by: x.approved.by, rule: x.approved.rule, via: x.approved.via, at: x.approved.at } : null,
    setAside: x.setAside ? { by: x.setAside.by, why: x.setAside.why, via: x.setAside.via, at: x.setAside.at } : null,
    failedChecks: x.failedChecks, notChecked: notCheckedOf(h, x), out: x.out, shipped: x.shipped, parts: x.parts.map((p) => ({ name: p.name, shipped: p.shipped })),
    ready: x.ready, dropped: x.dropped,
  }));
  const paths = new Set<string>([...Object.values(h.out), ...results.flatMap((x) => (x.out ? [x.out] : [])), ...[...shippedFiles.values()].map((s) => s.path)]);
  const cancelEv = r.events.find((e) => e.type === 'cancelled');
  const brief = briefInput ? own(h.inputs, briefInput.name) : undefined;
  const size = sizeInput ? own(h.inputs, sizeInput.name) : undefined;
  return {
    recipe: { id: h.recipe.id, title: recipe.captured ? (shelfTitle(recipe.title, true).title ?? recipe.title) : recipe.title, revision: h.recipe.revision, hash: h.recipe.hash, makes: recipe.makes.kind, stageTitles: { ...recipe.stageTitles } },
    brief: typeof brief === 'string' ? brief : null, size: typeof size === 'string' ? size : null,
    paths: [...paths], status: view.status, sealed: view.sealed, cancelled: view.cancelled ? { why: str(cancelEv?.why), at: cancelEv?.at ?? r.events.at(-1)?.at ?? '', ...(view.supersededBy ? { supersededBy: view.supersededBy } : {}) } : null,
    waitsOn: view.waitsOn, finished: view.finished, last: r.events.at(-1)?.at ?? null, stepAt, steps, results, outside: view.outside,
    shipped: [...shippedFiles.values()],
    // a sealed approved run's, and an open run's whose result shipped (choices.mts lateSetAsides)
    ...latePart(root, id, (view.sealed === 'approved' || view.sealed === null) && !r.committed),
    accounts: [...accounts], reusedAccounts: [...reusedAccounts], timings, takes, faces: usesOf(h),
    unfolded: unfoldedPart(root, id, r.events),
    agentApproved: agentApprovalsOf(r.events),
  };
}

/** The choices of a run written and not folded yet (the digest's `unfolded`); a choice file that does not read is none. */
function unfoldedPart(root: string, id: string, events: RunState['events']): RunDigest['unfolded'] {
  const waiting = safe(() => unfoldedChoices(root, id, events), [] as ReturnType<typeof unfoldedChoices>).flatMap((c) => (c.choice ? [c.choice] : []));
  return {
    cancel: waiting.some((c) => c.kind === 'cancel'),
    answered: [...new Set(waiting.flatMap((c) => ((c.kind === 'approve' || c.kind === 'set-aside') && typeof c.result === 'string' ? [c.result] : [])))],
    aside: [...new Set(waiting.flatMap((c) => (c.kind === 'set-aside' && c.by === 'person' && typeof c.result === 'string' ? [c.result] : [])))],
  };
}

// ------------------------------------------------------------------------------------------------- which runs are one thing

/** A file of the game no recipe run made: written by a one-step command, or recorded by hand. */
export type HandFile = {
  path: string;
  /** The run its record names (a recipe run's: the file belongs to that run's thing), or null. */
  run: string | null;
  /** The one-step receipts that wrote it, newest last; whether a provenance record names it. */
  receipts: string[]; record: boolean;
  /** The newest receipt's output (its hash and size), so its picture can be served. */
  output: HandOutput | null;
  /** What made it: the newest receipt's words, else its record's. */
  made: MadeWords;
};
/** The runs and the files of one thing. */
export type ThingGroup = { id: string; runs: string[]; files: string[] };

/**
 * Which runs are one thing, and the things with no runs: recipe runs are joined when one is forked from the other, when
 * one brought a take of the other or the file the other shipped with the bytes it shipped and both are runs of one
 * recipe, when their paths in the game meet (case folded where
 * the file system ignores case), and when they are runs of the same recipe with the same name (nameKey); a run that does not read is a thing of its own; a
 * file of the game no recipe run made is a thing with no runs, unless its path or its record joins it to a run's thing.
 * Runs oldest first; things by their newest run (or file), newest first. A shipped file is found where it shipped to and
 * where the moves log (`moves`) has it now.
 */
export function groupThings(runs: readonly RunDigest[], files: readonly HandFile[], moves: readonly MoveEntry[] = []): ThingGroup[] {
  const ids = runs.filter((r) => r.kind !== 'step').map((r) => r.id).sort();
  const up = new Map<string, string>(ids.map((id) => [id, id]));
  const find = (x: string): string => {
    let at = x;
    for (let next = up.get(at); next !== undefined && next !== at; next = up.get(at)) at = next;
    up.set(x, at);
    return at;
  };
  const join = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) up.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  };
  const byPath = new Map<string, string>();
  const byName = new Map<string, string>();
  const byId = new Map(runs.map((r) => [r.id, r]));
  // each file a recipe run shipped (a result or a part of one), by the path it shipped to: the recipe and the bytes shipped
  const shippedAt = new Map<string, Array<{ run: string; recipe: string; hash: string }>>();
  for (const r of runs) {
    if (r.kind !== 'recipe' || !r.recipe) continue;
    // where it shipped to, and where the moves log has it now (a file brought from there after it moved)
    for (const s of r.shipped) {
      for (const k of new Set([pathKey(s.path), pathKey(placeOf(moves, s).path)])) shippedAt.set(k, [...(shippedAt.get(k) ?? []), { run: r.id, recipe: r.recipe.id, hash: s.hash }]);
    }
  }
  for (const r of runs) {
    if (r.kind !== 'recipe') continue;
    if (r.parent && up.has(r.parent.run)) join(r.id, r.parent.run);
    // a run that brought a take of a run of the same recipe (a continue from that take) is that run's thing too
    for (const b of r.brought) if (b.from && up.has(b.from.run) && byId.get(b.from.run)?.recipe?.id === r.recipe?.id) join(r.id, b.from.run);
    // and a run that brought the file a run of the same recipe shipped, its bytes as shipped (a size added later): the
    // path first, then the bytes (a file changed by hand since it shipped is no longer that run's result)
    for (const b of r.brought) {
      if (b.from || b.path === null || !r.recipe) continue;
      for (const s of shippedAt.get(pathKey(b.path)) ?? []) if (s.run !== r.id && s.recipe === r.recipe.id && s.hash === b.hash) join(r.id, s.run);
    }
    for (const p of r.paths) {
      const k = pathKey(p);
      const had = byPath.get(k);
      if (had) join(r.id, had);
      else byPath.set(k, r.id);
    }
    if (r.recipe && r.subject !== null) {
      const k = `${r.recipe.id}\u0000${nameKey(r.subject)}`;
      const had = byName.get(k);
      if (had) join(r.id, had);
      else byName.set(k, r.id);
    }
  }
  const groups = new Map<string, ThingGroup>();
  for (const id of ids) {
    const root = find(id);
    const g = groups.get(root) ?? { id: `r-${root}`, runs: [], files: [] };
    g.runs.push(id);
    groups.set(root, g);
  }
  const hand: ThingGroup[] = [];
  for (const f of files) {
    const runOf = byPath.get(pathKey(f.path)) ?? (f.run !== null && up.has(f.run) ? f.run : null);
    if (runOf !== null) groups.get(find(runOf))?.files.push(f.path);
    else hand.push({ id: workshopFileId(f.path), runs: [], files: [f.path] });
  }
  const created = new Map(runs.map((r) => [r.id, r.createdAt ?? '']));
  const newest = (g: ThingGroup) => (g.runs.length ? g.runs.map((id) => created.get(id) ?? '').sort().at(-1) ?? '' : (files.find((f) => f.path === g.files[0])?.output?.at ?? ''));
  return [...groups.values(), ...hand].sort((a, b) => (newest(a) === newest(b) ? (a.id < b.id ? -1 : 1) : newest(a) < newest(b) ? 1 : -1));
}

// ------------------------------------------------------------------------------------------------- requests

/**
 * A run request as the Workshop takes it from the request store: its number, kind (`run`, `reroll`, `fork`,
 * `continue`), state (`sent`, `seen`, `running`, `done`, `declined`, `withdrawn`), the run and step it is about, the run
 * it started (`started`), for a new run the recipe and the name asked, when it was sent and the owner's note.
 */
export type WorkshopRequest = { n: number; kind: string; state: string; run?: string | null; step?: string | null; started?: string | null; recipe?: string | null; name?: string | null; at?: string | null; note?: string | null };
/** A request the agent has not carried out yet (sent, handed over, or `asked`: the agent asked the owner in chat, so it waits on them), or one it works on now. */
const OPEN_REQUEST: ReadonlySet<string> = new Set(['sent', 'seen', 'asked', 'running']);

// ------------------------------------------------------------------------------------------------- the model of the game

/** Who a wait is on: the owner, the agent, or a worker at it now. */
export type WaitWho = 'owner' | 'agent' | 'running';
/**
 * One thing that waits: on whom, what (`pick`, `approval`, `unclear` (a paid call that may have been billed), `path`,
 * `agent` (agent work), `answered` (the owner answered in Home, the agent folds it), `failed`, `stuck`, `aside` (set
 * aside after approval: to be made again), `request`, `advance` (work no worker is at: the agent's advance goes on),
 * `working` (a worker is at it)), the run, step, result and request it is about, since
 * when, and the Home review that answers it (`take-<run>-<step>`, `result-<run>[-<name>]`).
 */
export type WaitItem = {
  who: WaitWho; what: string; run: string | null; step: string | null; result: string | null; request: number | null; since: string | null; review: string | null;
  /** The step it waits at by the name the pages give it (its recipe's title, short), never its id; null with no step. */
  stepTitle: string | null;
  /** What failed: the check that failed under a result that waits for approval, a failed step's error (`check` null); else null. */
  failed: Failed | null;
  /** Under a result that waits for approval: the checks that never ran because the run was asked to skip them; else null. */
  notChecked: NotChecked | null;
  /** The pictures it is about (at most three): a pick's takes, the result that waits for approval. */
  pictures: string[];
  /** A wait about meshes (a pick among mesh takes, a mesh result): how many takes it is about; null for any other. */
  mesh: { takes: number } | null;
  /** How many results wait here for one answer together (the parts of one piece of work: recipe-home.mts togetherWith), more than one; else null. */
  parts: number | null;
};
/** What the game loads at a path: the run whose result is there (its record names it), the result and part, and whether the file is there. */
export type Loaded = {
  path: string; run: string | null; result: string | null; part: string | null;
  /** `changed`: a file is there and its bytes are not the ones the run recorded (edited by hand since). */
  file: 'there' | 'missing' | 'changed';
  /** Where the file was shipped to, when `provenance move` moved it since (the moves log): `path` is where it is now. */
  movedFrom: string | null;
};
/**
 * A file of the game as read now: whether it is there, and its content hash and size (by its stat: read again only when
 * it changed); `link` when its path goes through a symbolic link or junction (never followed: it reads as changed).
 */
type FileNow = { there: boolean; hash: string | null; bytes: number | null; link: boolean };

type Model = {
  key: string; root: string;
  runs: Map<string, RunDigest>;
  groups: ThingGroup[];
  thingOf: Map<string, string>;
  hand: Map<string, HandFile>;
  /** Each path's record: the run it names. */
  records: Map<string, { run: string | null; asset: string }>;
  fileThere: Map<string, boolean>;
  /** Each shipped or hand-made file of the game now, by its path's key. */
  files: Map<string, FileNow>;
  /** The moves log (`provenance move` and `retire`). */
  moves: MoveEntry[];
  /** The views the model was asked for under each list of requests handed in (the base read of the game is shared). */
  asks: Map<string, Model>;
  homeWaits: HomeWait[];
  /** The aspects whose bake-off is undecided: a trial run of one asks no approval (recipe-home.mts blindAspectOf). */
  undecided: ReadonlySet<string>;
  held: Set<string>;
  requests: WorkshopRequest[];
  /** Each thing's head, made once per state of the game (it reads no request), and the docks' `can` (canOf). */
  heads: Map<string, ThingHead>; cans: Map<string, { steps: StepCan[]; again: boolean; newRun: NewRunAsk | null }>;
  /** The views computed for this state of the game. */
  library: LibraryView | null; histories: Map<string, ThingHistory>; compares: Map<string, CompareView>;
  /** The person's recipes folder (null: none, as in a test run that names no home), and each recipe's stages as found now (diskStagesOf). */
  personal: string | null; disk: Map<string, DiskStages | null>;
};
/** A recipe's stage words as the recipe found now has them, and the names it shows them by. */
type DiskStages = { stages: Set<string>; titles: Map<string, string> };

// the page's logic (its text ships into the page), made on first use: the one reading of a check's measures
let logic: ReturnType<typeof workshopLogic> | null = null;
const pageLogic = () => (logic ??= workshopLogic());
// made on first use: recipe-home.mts imports this module too, so nothing of it is touched while the modules load
let digests: RunMemo<RunDigest> | null = null;
const digestMemo = () => (digests ??= new RunMemo<RunDigest>());
let model: Model | null = null;
/** The moves log as last read, by its stat. */
let movesKept: { root: string; stamp: string; moves: MoveEntry[] } | null = null;

/**
 * Where a file shipped to a path is now, by the moves log (moves.mts movedTo: each move after it shipped, from where it
 * was then, of its hash or of an unknown one): the path, and where it was shipped to when it moved. A file retired out
 * of the game stays at the path it had (it is missing there).
 */
function placeOf(moves: readonly MoveEntry[], s: { path: string; hash: string; at: string }): { path: string; movedFrom: string | null } {
  let at = s.path;
  let retired = false;
  for (const mv of moves) {
    if (mv.at < s.at || mv.from !== at || (mv.hash !== null && mv.hash !== s.hash)) continue;
    at = mv.to;
    retired = mv.retired === true;
  }
  return at === s.path || retired ? { path: s.path, movedFrom: null } : { path: at, movedFrom: s.path };
}

/** A file as read now (its hash by fileHashNow: read again only when its stat changed); a path through a link is never followed. */
function fileNow(root: string, rel: string): FileNow {
  const abs = path.join(root, ...rel.split('/'));
  if (linkOnTheWay(root, rel.replace(/\\/g, '/')) !== null) return { there: true, hash: null, bytes: null, link: true };
  const st = safe(() => statSync(abs), null);
  if (!st || !st.isFile()) return { there: false, hash: null, bytes: null, link: false };
  return { there: true, hash: fileHashNow(abs, rel), bytes: st.size, link: false };
}

/** Whether the file at a path is there with the bytes recorded (`hash`), there with other bytes, or missing. */
function fileState(m: Model, rel: string, hash: string | null): Loaded['file'] {
  const f = m.files.get(pathKey(rel));
  if (!f?.there) return 'missing';
  if (f.link) return 'changed';
  return hash !== null && f.hash !== null && f.hash !== hash ? 'changed' : 'there';
}

/**
 * The run whose result the game loads at a path: the one its provenance record names; with no record there yet (a run
 * still open writes its records when it is sealed), the newest run that shipped the bytes that are there.
 */
function runAt(m: Model, rel: string): string | null {
  const k = pathKey(rel);
  const rec = m.records.get(k);
  if (rec) return rec.run;
  const hash = m.files.get(k)?.hash ?? null;
  if (hash === null) return null;
  return [...m.runs.values()].filter((r) => r.shipped.some((s) => s.hash === hash && pathKey(placeOf(m.moves, s).path) === k)).map((r) => r.id).sort().at(-1) ?? null;
}

/** The shipped files of these runs that are in the game as shipped (at the path they are at now), by hash: a take's picture when its run's copy is gone. */
function shippedHere(m: Model, runs: readonly RunDigest[]): Map<string, ShippedLite> {
  const out = new Map<string, ShippedLite>();
  for (const r of runs) {
    for (const s of r.shipped) {
      const now = placeOf(m.moves, s).path;
      if (fileState(m, now, s.hash) === 'there') out.set(s.hash, { ...s, path: now });
    }
  }
  return out;
}

/** Forget what was read (a send wrote something: the next read sees it). */
export function dropWorkshop() {
  model = null;
  placesKept = null;
}

/** The stamp of a run only its committed receipt holds. */
const committedStamp = (root: string, id: string) => {
  const dir = committedRunDir(root, id);
  return dir ? `c:${statOf(path.join(dir, 'header.json'))}:${statOf(path.join(dir, 'events.jsonl'))}` : 'c:-';
};

/** Every run's summary on this machine and in the committed receipts (each read again only when its stamp moved), with the stamps. */
function readDigests(root: string): { runs: Map<string, RunDigest>; stamps: string[] } {
  const local = safe(() => listRuns(root), [] as string[]);
  const away = safe(() => listCommittedOnly(root), [] as string[]);
  const runs = new Map<string, RunDigest>();
  const stamps: string[] = [];
  for (const [id, stampOf] of [...local.map((id) => [id, () => runStamp(root, id)] as const), ...away.map((id) => [id, () => committedStamp(root, id)] as const)]) {
    const s = stampOf();
    stamps.push(`${id}:${s}`);
    const had = digestMemo().had(root, id, s, '');
    runs.set(id, had ? had.value : digestMemo().set(root, id, s, '', readDigest(root, id)));
  }
  digestMemo().keepOnly(root, new Set(runs.keys()));
  return { runs, stamps };
}

/** The moves log now (read again only when its stat moved), and its stamp. */
function movesNow(root: string): { moves: MoveEntry[]; stamp: string } {
  const stamp = statOf(path.join(root, MOVES_FILE));
  if (!movesKept || movesKept.root !== root || movesKept.stamp !== stamp) movesKept = { root, stamp, moves: safe(() => readMoves(root).moves, [] as MoveEntry[]) };
  return { moves: movesKept.moves, stamp };
}

/** The game read now: every run's summary (each read again only when its stamp moved), the things, what waits. */
function readModel(projectRoot: string, env: Env, requests: readonly WorkshopRequest[]): Model {
  const root = path.resolve(projectRoot);
  const { runs, stamps } = readDigests(root);
  // the records (by hand, and what the game loads), the shipped files there, the open runs' workers, the rules
  const { provenanceDir, scratchAssetsMetaDir, imagesMetaDir } = projectPaths(root);
  const { moves, stamp: movesStamp } = movesNow(root);
  // each shipped file at the path it is at now (the moves log followed), and the files one-step commands wrote
  const shippedPaths = new Set<string>();
  for (const r of runs.values()) for (const s of r.shipped) shippedPaths.add(placeOf(moves, s).path);
  for (const r of runs.values()) for (const o of r.outputs) shippedPaths.add(o.path);
  const held = new Set<string>();
  // a worker is at a run as `recipe status` judges it (run-lock.mts lockState)
  for (const r of runs.values()) if (r.kind === 'recipe' && r.sealed === null && !r.committed && safe(() => lockState(root, r.id).held, false)) held.add(r.id);
  // the recipes found now (the game's and the person's): what a stage is shown by follows the recipe as it is
  const personal = personalRecipesDir(env);
  const key = [
    ...stamps, rulesStamp(root, env), statOf(path.join(root, '.pixelriver', 'playtest')),
    treeStamp(path.join(root, 'pixelriver', 'recipes')), personal === null ? 'personal:none' : `personal:${treeStamp(personal)}`,
    treeStamp(provenanceDir), treeStamp(scratchAssetsMetaDir), treeStamp(imagesMetaDir), movesStamp,
    ...[...shippedPaths].sort().map((p) => `${p}:${statOf(path.join(root, ...p.split('/')))}`),
    `held:${[...held].sort().join(',')}`,
    // the bake-offs: a run added as a candidate, or a bake-off decided, changes no run, and moves what waits
    bakeoffStamp(root),
  ].join('\n');
  if (!model || model.root !== root || model.key !== key) model = readBase(root, env, key, runs, moves, held);
  // the views asked for under this list of requests: computed once per state of the game and list
  const askKey = JSON.stringify(requests);
  const had = model.asks.get(askKey);
  if (had) return had;
  const asked: Model = { ...model, requests: [...requests], library: null, histories: new Map(), compares: new Map() };
  if (model.asks.size >= 8) model.asks.clear();
  model.asks.set(askKey, asked);
  return asked;
}

/** The game read after a change: the records, the files made by hand, the files there now, the things, the waits in Home. */
function readBase(root: string, env: Env, key: string, runs: Map<string, RunDigest>, moves: MoveEntry[], held: Set<string>): Model {
  const { records, hand } = recordsAndHand(root, runs);
  const fileThere = new Map<string, boolean>();
  const files = new Map<string, FileNow>();
  const shippedPaths = new Set<string>();
  for (const r of runs.values()) for (const s of r.shipped) shippedPaths.add(placeOf(moves, s).path);
  for (const p of [...shippedPaths, ...[...hand.values()].map((f) => f.path)]) {
    const f = fileNow(root, p);
    files.set(pathKey(p), f);
    fileThere.set(pathKey(p), f.there);
  }
  const groups = groupThings([...runs.values()], [...hand.values()], moves);
  const thingOf = new Map<string, string>();
  for (const g of groups) for (const id of g.runs) thingOf.set(id, g.id);
  const homeWaits = safe(() => scanRuns(root, env).waits, [] as HomeWait[]);
  const undecided = new Set(safe(() => undecidedAspects(root), [] as string[]));
  return { key, root, runs, groups, thingOf, hand, records, fileThere, files, moves, asks: new Map(), heads: new Map(), cans: new Map(), homeWaits, undecided, held, requests: [], library: null, histories: new Map(), compares: new Map(), personal: personalRecipesDir(env), disk: new Map() };
}

/** The records of the game's files (what the game loads: the run each names) and the files made by hand (a record of no recipe run, a one-step receipt's output). */
function recordsAndHand(root: string, runs: ReadonlyMap<string, RunDigest>): { records: Model['records']; hand: Model['hand'] } {
  // what the game loads: each record names the run whose result is at its path
  const records = new Map<string, { run: string | null; asset: string }>();
  const hand = new Map<string, HandFile>();
  for (const rec of safe(() => readAllAssetMeta(root), [] as Array<Record<string, unknown>>)) {
    const asset = str(rec.asset);
    if (!asset || asset.split('/')[0].toLowerCase() === '.pixelriver') continue;
    const link = receiptLinkOf(rec.receipt);
    records.set(pathKey(asset), { run: link?.run ?? null, asset });
    const named = link ? runs.get(link.run) : undefined;
    if (named?.kind === 'recipe') continue;
    hand.set(pathKey(asset), { path: asset, run: link?.run ?? null, receipts: [], record: true, output: null, made: madeWords(null, null, rec.provider) });
  }
  for (const r of [...runs.values()].filter((x) => x.kind === 'step').sort((a, b) => (a.id < b.id ? -1 : 1))) {
    for (const o of r.outputs) {
      if (o.path.split('/')[0].toLowerCase() === '.pixelriver') continue;
      const k = pathKey(o.path);
      const f = hand.get(k) ?? { path: o.path, run: null, receipts: [], record: false, output: null, made: o.made };
      f.receipts.push(r.id);
      f.output = o;
      f.made = o.made;
      hand.set(k, f);
    }
  }
  return { records, hand };
}

/** A view computed once per state of the game, kept in `map` under `key`. */
function kept<T>(map: Map<string, T>, key: string, make: () => T): T {
  const had = map.get(key);
  if (had !== undefined) return had;
  const v = make();
  map.set(key, v);
  return v;
}

/** A view with its version: a hash of its data, so a page that has it can be told nothing changed. */
const versioned = <T extends object>(v: T): T & { version: string } => ({ ...v, version: shortHash(JSON.stringify(v)) });

/** What the game loads at each of a thing's paths (its runs' shipped files and its files by hand). */
function loadsOf(m: Model, g: ThingGroup): Loaded[] {
  const out: Loaded[] = [];
  const seen = new Set<string>();
  for (const id of g.runs) {
    for (const s of m.runs.get(id)?.shipped ?? []) {
      // the file where it is now (moved since it shipped), and the run whose result the record there names
      const place = placeOf(m.moves, s);
      const k = pathKey(place.path);
      if (seen.has(k)) continue;
      seen.add(k);
      const run = runAt(m, place.path);
      const holder = run !== null ? m.runs.get(run) : undefined;
      const line = holder?.shipped.filter((x) => pathKey(placeOf(m.moves, x).path) === k).at(-1);
      out.push({ path: place.path, run, result: line?.result ?? null, part: line?.part ?? null, file: fileState(m, place.path, line?.hash ?? (run === null ? null : s.hash)), movedFrom: place.movedFrom });
    }
  }
  for (const p of g.files) {
    const k = pathKey(p);
    if (seen.has(k)) continue;
    seen.add(k);
    const made = m.hand.get(k)?.output;
    out.push({ path: p, run: m.records.get(k)?.run ?? null, result: null, part: null, file: fileState(m, p, made && pathKey(made.path) === k ? made.hash : null), movedFrom: null });
  }
  // a result's own file before its parts
  return out.sort((a, b) => Number(a.part !== null) - Number(b.part !== null));
}

/** Whether another run's file is what the game loads now at every path a run shipped a result to. */
function replacedAt(m: Model, r: RunDigest, result: string): boolean {
  const lines = r.shipped.filter((x) => x.result === result && x.part === null);
  return lines.length > 0 && lines.every((x) => {
    const at = runAt(m, placeOf(m.moves, x).path);
    return at !== null && at !== r.id;
  });
}

/** A check step's failure as the pages carry it (its measures as the check said them), or null when it did not fail. */
function failedOfCheck(s: StepDigest | undefined): Failed | null {
  if (!s?.check || s.check.outcome !== 'fail') return null;
  const first = s.check.failed[0];
  // the frames a measure failed in (a subject on its cell's edge, an empty frame), by measure
  const frames = Object.fromEntries(s.check.failed.flatMap((f) => (f.frames?.length ? [[f.measure, f.frames]] : [])));
  return { check: s.id, code: s.check.code, measures: [...new Set(s.check.failed.map((f) => f.measure))], ...(first && first.limit !== null ? { limit: first.limit } : {}), ...(Object.keys(frames).length ? { frames } : {}) };
}

/**
 * A check's measures, limits and failed measures as the pages show them, one row a measure. A clip check drawn from its
 * master (sprite.check with frames: `measured.subject`, the widest and the tallest frame's subject) names those `width`
 * and `height` where it fails them, while `measured.width` and `height` are the sheet's own size, which no limit holds:
 * here the subject's are `widest` and `tallest` (px), each with the bounds of the master's scale where the check kept
 * them (`details.limits.scale`: `tallest` a range, `widest` the narrowest a pose may be, as `>=N`), the failures moved to
 * them, and the master's size a fact (`master`), never a limit. A record is read as it was recorded: one made under
 * other bounds keeps the limit its failure named. Any other check is as it is. Either way a failed measure's limit is
 * among the limits where the check kept none for it (a clip's widest frame held to the master's width), so its row says
 * what was asked wherever the failure is not beside it.
 */
export function clipCheckRead(measured: Readonly<Record<string, string | number | boolean>>, limits: Readonly<Record<string, string | number>>, failed: readonly FailedMeasure[], scale: unknown): { measured: Record<string, string | number | boolean>; limits: Record<string, string | number>; failed: FailedMeasure[] } {
  const size = typeof measured.subject === 'string' ? /^(\d+)x(\d+)$/.exec(measured.subject) : null;
  const withFailed = (kept: Record<string, string | number>, fs: FailedMeasure[]): Record<string, string | number> => ({ ...Object.fromEntries(fs.flatMap((f) => (f.limit !== null && !Object.hasOwn(kept, f.measure) ? [[f.measure, f.limit] as const] : []))), ...kept });
  if (measured.frames === undefined || !size) return { measured: { ...measured }, limits: withFailed({ ...limits }, failed.map((f) => ({ ...f }))), failed: failed.map((f) => ({ ...f })) };
  const { subject: _subject, ...rest } = measured;
  const { subject: master, ...kept } = limits;
  const out = { ...rest, widest: Number(size[1]), tallest: Number(size[2]), ...(typeof master === 'string' ? { master } : {}) };
  const tall = field(scale, 'height');
  const wide = field(scale, 'width');
  const bounds = {
    ...(Array.isArray(tall) && tall.length === 2 && tall.every(isInt) ? { tallest: `${tall[0]}-${tall[1]}` } : {}),
    ...(isInt(wide) ? { widest: `>=${wide}` } : {}),
  };
  // a failure moved to its measure, with the bound kept beside it where the check kept one (its own limit is the bound's
  // number alone: the narrowest width, or the master's size under older bounds)
  const to = (f: FailedMeasure, measure: 'widest' | 'tallest'): FailedMeasure => ({ ...f, measure, limit: bounds[measure] ?? f.limit });
  const moved = failed.map((f) => (f.measure === 'width' ? to(f, 'widest') : f.measure === 'height' ? to(f, 'tallest') : { ...f }));
  return { measured: out, limits: withFailed({ ...kept, ...bounds }, moved), failed: moved };
}

/**
 * The frames a clip check's failed measure names (1 first): its own `frames`, else, for a subject on its cell's edge or
 * an empty frame recorded before the check named them as data, the frames its sentence names (sprite-frames.mts
 * checkClip writes "in frame 1", "frames 2, 3 are empty").
 */
function framesOfFailure(x: Readonly<Record<string, unknown>>, message: string): number[] {
  if (Array.isArray(x.frames)) return x.frames.filter((n): n is number => isInt(n) && n >= 1);
  const said = x.measure === 'edge' ? /touches a side edge of its cell in frames? ([\d, ]+)/.exec(message) : x.measure === 'emptyFrame' ? /frames? ([\d, ]+) (?:is|are) empty/.exec(message) : null;
  return said ? said[1].split(',').map((n) => Number(n.trim())).filter((n) => Number.isInteger(n) && n >= 1) : [];
}

/** What failed at a step: its check's failure, or the error of its latest attempt (no check, no measures); null when nothing did. */
function failedOfStep(s: StepDigest | undefined): Failed | null {
  const check = failedOfCheck(s);
  if (check) return check;
  const code = s?.attempts.filter((a) => !a.stale).at(-1)?.error?.code ?? null;
  return code !== null ? { check: null, code, measures: [] } : null;
}

/** What waits in one run, and on whom (the Home waits on the owner decide the picks and approvals that are theirs). */
function waitsOfRun(m: Model, r: RunDigest): WaitItem[] {
  const w = (who: WaitWho, what: string, extra: Partial<WaitItem> = {}): WaitItem => {
    const item: WaitItem = { who, what, run: r.id, step: null, stepTitle: null, result: null, request: null, since: r.last ?? r.createdAt, review: null, failed: null, notChecked: null, pictures: [], mesh: null, parts: null, ...extra };
    const s = item.step === null ? undefined : r.steps.find((x) => x.id === item.step);
    return { ...item, stepTitle: s ? pageLogic().titleHead(s.title, s.id) : null };
  };
  const src = (t: TakeLite | undefined) => (t ? takeSrc(m.root, t, new Map()) : null);
  const srcs = (ts: readonly TakeLite[]) => ts.slice(0, 3).map(src).filter((x): x is string => x !== null);
  // a pick's takes: those of the step it picks among; a result's: its current take, and the check that failed under it
  const pickTakes = (step: string | null) => r.steps.find((s) => s.id === r.steps.find((x) => x.id === step)?.reads[0])?.takes ?? [];
  const pickMesh = (step: string | null) => {
    const ts = pickTakes(step);
    return ts.length && ts.every(isMeshTake) ? { takes: ts.length } : null;
  };
  const resultTake = (name: string | null) => {
    return takeOfResult(r, r.results.find((x) => x.name === name));
  };
  const resultPictures = (name: string | null) => {
    const t = resultTake(name);
    // a mesh result: its run's shot
    const pic = t ? pictureOfTake(m.root, r, t) : null;
    return pic ? [pic] : [];
  };
  const resultMesh = (name: string | null) => {
    const t = resultTake(name);
    return t && isMeshTake(t) ? { takes: 1 } : null;
  };
  // the check that failed under a result: the first its result names
  const failedCheck = (name: string | null) => failedOfCheck(r.steps.find((s) => s.id === r.results.find((x) => x.name === name)?.failedChecks[0]));
  // the checks under a result that never ran: the run was asked to skip them
  const notCheckedOfResult = (name: string | null) => r.results.find((x) => x.name === name)?.notChecked ?? null;
  if (r.kind !== 'recipe' || r.damaged.length) return [];
  // a result the person set aside after the seal: the agent makes it again, until another run's file replaces it (told or not)
  if (r.sealed !== null) return owedAsides(m, r).map((l) => w('agent', 'aside', { result: l.result, since: l.at }));
  if (r.cancelled) return [];
  // a cancel written and not folded yet (a lost bake-off's) ends the run at its next advance: only that waits
  if (r.unfolded.cancel) return [w('agent', 'advance')];
  const out: WaitItem[] = owedAsides(m, r).map((l) => w('agent', 'aside', { result: l.result, since: l.at }));
  const home = m.homeWaits.filter((x) => x.run === r.id);
  // the parts of one piece of work that wait for the same answer (or gave it) are one item, its pictures the first three
  const asOne = (them: readonly (string | null)[]) => (them.length > 1 ? { parts: them.length, pictures: them.slice(0, 3).flatMap(resultPictures) } : {});
  const groupOf = (name: string | null) => r.results.find((x) => x.name === name && !x.failedChecks.length && x.notChecked === null)?.group ?? null;
  const beside = <T,>(all: readonly T[], x: T, nameOf: (y: T) => string | null) => {
    const g = groupOf(nameOf(x));
    return g === null ? [x] : all.filter((y) => groupOf(nameOf(y)) === g);
  };
  for (const hw of home) {
    const same = hw.kind === 'result' ? beside(home.filter((x) => x.kind === 'result' && x.state === hw.state), hw, (x) => (x.kind === 'result' ? x.result : null)) : [hw];
    if (same[0] !== hw) continue;
    const where = hw.kind === 'take' ? { step: hw.step, pictures: srcs(pickTakes(hw.step)), mesh: pickMesh(hw.step) } : { result: hw.result, pictures: resultPictures(hw.result), failed: failedCheck(hw.result), notChecked: notCheckedOfResult(hw.result), mesh: resultMesh(hw.result) };
    if (hw.state === 'wait') out.push(w('owner', hw.kind === 'take' ? 'pick' : 'approval', { ...where, ...asOne(same.map((x) => (x.kind === 'result' ? x.result : null))), since: hw.since, review: hw.review }));
    else if (hw.state === 'sent') out.push(w('agent', 'answered', { ...where, since: hw.choice?.choice?.at ?? hw.since, review: hw.review }));
  }
  // every result whose own chain is settled and that has no verdict waits for approval, whatever the run's other steps
  // are doing: the owner's when Home has its review, else the agent's; none in a trial run of an aspect whose bake-off
  // is undecided (its pick decides)
  if (r.stopAt === null && blindAspectOf(r, m.undecided) === null) {
    const open = r.results.filter((res) => res.ready && res.take && !res.approved && !res.setAside && !home.some((x) => x.kind === 'result' && x.result === res.name));
    for (const res of open) {
      const same = beside(open.filter((x) => r.unfolded.answered.includes(x.name) === r.unfolded.answered.includes(res.name)), res, (x) => x.name);
      if (same[0] !== res) continue;
      // an approval or set-aside written and not folded yet answers it: the agent's advance folds it
      out.push(w('agent', r.unfolded.answered.includes(res.name) ? 'answered' : 'approval', { result: res.name, pictures: resultPictures(res.name), failed: failedCheck(res.name), notChecked: notCheckedOfResult(res.name), mesh: resultMesh(res.name), ...asOne(same.map((x) => x.name)) }));
    }
  }
  // a worker at it; else work that no worker is at waits for the agent's advance
  if (m.held.has(r.id)) return [...out, w('running', 'working', { step: r.steps.find((s) => s.state === 'started' || s.state === 'calling')?.id ?? null })];
  if (r.status === 'working') return [...out, w('agent', 'advance')];
  const on = r.waitsOn;
  if (!on) return r.status === 'stuck' ? [...out, w('agent', 'stuck')] : out;
  if (on.kind === 'approval') return out;
  // an approved result with no path in the game: the agent gives it one (`recipe advance <run> --out`); not one the owner
  // set aside meanwhile (its set-aside, not folded yet, waits above as answered: one result, one card)
  if (on.kind === 'path') return r.unfolded.aside.includes(on.result) ? out : [...out, w('agent', 'path', { result: on.result })];
  if (on.kind === 'pick' && home.some((x) => x.kind === 'take' && x.step === on.step)) return out;
  const who: WaitWho = on.kind === 'unclear' ? 'owner' : 'agent';
  const error = on.kind === 'failed' ? failedOfStep(r.steps.find((s) => s.id === on.step)) : null;
  return [...out, w(who, on.kind, { step: on.step, since: r.stepAt[on.step] ?? r.last, failed: error, ...(on.kind === 'pick' ? { pictures: srcs(pickTakes(on.step)), mesh: pickMesh(on.step) } : {}) })];
}

/** The requests about a thing: about one of its runs, a run one started, or a new run of its recipe under its name. */
function requestsOf(m: Model, g: ThingGroup): WorkshopRequest[] {
  const newest = g.runs.length ? m.runs.get(g.runs[g.runs.length - 1]) : undefined;
  return m.requests.filter((q) => (q.run != null && g.runs.includes(q.run)) || (q.started != null && g.runs.includes(q.started)) || (q.run == null && q.started == null && newest?.recipe != null && newest.subject !== null && q.recipe === newest.recipe.id && typeof q.name === 'string' && nameKey(q.name) === nameKey(newest.subject)));
}

const requestWaits = (qs: readonly WorkshopRequest[]): WaitItem[] => qs.filter((q) => OPEN_REQUEST.has(q.state) && !(q.state === 'running' && q.started)).map((q) => ({ who: q.state === 'running' ? 'running' : q.state === 'asked' ? 'owner' : 'agent', what: 'request', run: q.run ?? null, step: q.step ?? null, stepTitle: null, result: null, request: q.n, since: q.at ?? null, review: null, failed: null, notChecked: null, pictures: [], mesh: null, parts: null }));

// ------------------------------------------------------------------------------------------------- a run's standing

/**
 * Where a run stands: `in the game` (a file of it is what the game loads), `replaced` (a later run's file is there now;
 * `replacedBy`), `approved` (not shipped yet, or its file is gone), `set aside` (also by the person after the seal, until
 * another run's file replaces it: `inGame` says whether its file is still loaded), `finished` (it stopped at a step),
 * `cancelled`, `waiting` (on `who`), `running`, `working`, `stuck`, `damaged`; who approved or set it aside and under
 * what part of the owner's words, and the review that answers it when it waits on the owner.
 */
export type Standing = {
  state: 'in the game' | 'replaced' | 'approved' | 'set aside' | 'finished' | 'cancelled' | 'waiting' | 'running' | 'working' | 'stuck' | 'damaged';
  who: WaitWho | null; what: string | null; by: string | null; rule: string | null; at: string | null;
  replacedBy: string | null; review: string | null;
  /** The owner set a result aside after the run was approved: it is to be made again. */
  asideAfter: boolean;
  /** A file of it is what the game loads now, with the bytes it shipped (also while other results of it are still made). */
  inGame: boolean;
  /** Cancelled because its fork's approved result replaced it: that fork (only then). */
  supersededBy?: string;
};

function standingOf(m: Model, r: RunDigest, waits: readonly WaitItem[]): Standing {
  // its own files where they are now: what the game loads is one of them when the record there names it and the bytes are its
  const mine = r.shipped.filter((x) => x.part === null).map((x) => ({ x, at: placeOf(m.moves, x).path }));
  const loads = mine.map(({ at }) => ({ run: runAt(m, at) }));
  const inGame = mine.some(({ x, at }, i) => loads[i].run === r.id && fileState(m, at, x.hash) === 'there');
  const s = (state: Standing['state'], extra: Partial<Standing> = {}): Standing => ({ state, who: null, what: null, by: null, rule: null, at: null, replacedBy: null, review: null, asideAfter: r.setAsideLater.length > 0, inGame, ...extra });
  if (r.kind !== 'recipe' || r.damaged.length) return s('damaged');
  const approved = r.results.find((x) => x.approved)?.approved ?? null;
  if (r.sealed === 'approved') {
    const other = loads.find((l) => l.run !== null && l.run !== r.id)?.run ?? null;
    const by = { by: approved?.by ?? null, rule: approved?.rule ?? null, at: approved?.at ?? null };
    // set aside by the person after the seal: so it reads until another run's file replaces it
    const late = r.setAsideLater.find((l) => !replacedAt(m, r, l.result));
    if (late) return s('set aside', { by: 'person', at: late.at });
    if (inGame) return s('in the game', by);
    if (other !== null) return s('replaced', { ...by, replacedBy: other });
    return s('approved', by);
  }
  if (r.sealed === 'set-aside') {
    const aside = r.results.find((x) => x.setAside)?.setAside ?? null;
    return s('set aside', { by: aside?.by ?? null, at: aside?.at ?? null });
  }
  if (r.sealed === 'cancelled' || r.cancelled) return s('cancelled', { at: r.cancelled?.at ?? null, ...(r.cancelled?.supersededBy ? { supersededBy: r.cancelled.supersededBy } : {}) });
  if (r.sealed !== null) return s('finished');
  const owner = waits.find((x) => x.who === 'owner');
  // a result that shipped while the run is open, set aside by the person since: set aside, whatever else waits
  const lateOpen = r.setAsideLater.find((l) => !replacedAt(m, r, l.result));
  if (lateOpen) return s('set aside', { by: 'person', at: lateOpen.at, who: owner ? 'owner' : null, what: owner?.what ?? null, review: owner?.review ?? null });
  if (owner) return s('waiting', { who: 'owner', what: owner.what, review: owner.review, at: owner.since });
  const running = waits.find((x) => x.who === 'running');
  if (running) return s('running', { who: 'running', what: running.what });
  const agent = waits.find((x) => x.who === 'agent');
  if (agent) return s('waiting', { who: 'agent', what: agent.what, review: agent.review, at: agent.since });
  if (r.status === 'stuck') return s('stuck');
  return s('working');
}

// ------------------------------------------------------------------------------------------------- a thing's history

/** A placed picture's inset as a page shows it (TakeCell's `inset`). */
export type TakeInset = { src: string; w: number | null; h: number | null; scale: number | null; clip: ClipData | null };
/** A take as a page shows it: its key, step, attempt and index, the run that keeps it, its picture, what it measured, and whether it is the one the run goes on with. */
export type TakeCell = {
  key: string; step: string; attempt: number; index: number | null; holder: string; src: string | null; measured: Measured | null; current: boolean;
  /** The name of the step output it is. */
  output: string;
  /** The item of the list its step runs for (a size set's size, `48x48`), or null: its caption in a stage of several. */
  item: string | null;
  /** On the stream: what the game loads was made through this take (the take a cell on the stream passes on: its pick, a brought take, the result). */
  stream: boolean;
  /** A mesh take (by what it measured, else its name): `src` is then null and the page shows `shot`, or the mesh mark. */
  mesh: boolean;
  /** A mesh take's address for the model viewer (a .glb, served as a mesh), else null. */
  model: string | null;
  /** A picture its step placed on a ground: the whole number the thing was drawn at there (TakeLite's), else null. */
  scale: number | null;
  /** The picture that stands for a mesh take: its run's shot (shotOf), for the take the run goes on with; else null. */
  shot: string | null;
  /** A sound take's address (played on the stage), else null. */
  sound: string | null;
  /** A take that is no picture and no mesh: the number its text is asked by (`api/workshop-text?n=`), else null. */
  text: number | null;
  /** A sheet whose step wrote its frame data beside it: the clip it plays, else null. */
  clip: ClipData | null;
  /**
   * A placed picture's inset (sprite.place's `inset` output of the same attempt): its picture and size, the whole number
   * it enlarges the placed picture by (null where the placed scale is not known), and for a clip the sheet's own clip.
   */
  inset: TakeInset | null;
  /** The words its step gave the picture (TakeLite's), else null. */
  label: string | null;
  /** A painted take's art measure (TakeLite's): its grid, its size in art pixels, whether the clean makes the size asked of it. */
  art: TakeArt | null;
  /** A picture its step resampled (TakeLite's): shown beside its size ("resampled 27×41 → 22×32"), else null. */
  resampled: Resampled | null;
  clean?: WsClean;
  /**
   * A file that is no picture, written beside a picture or a mesh of its attempt (a drawn picture's script, a sheet's
   * frame data): the output of that picture. It is that take's file, never a take of its own (not counted, numbered or
   * picked); null for a take.
   */
  beside: string | null;
};
/**
 * One run's steps of one stage: their most pressing state, whether they were reused (`madeIn`: drawn in that run's
 * lane), why skipped, the takes (with the current one), the pick (who, how, when), what the current take measured, the
 * check's outcome with its misses, how many attempts, and the latest error.
 */
export type Cell = {
  stage: string; steps: string[]; state: StepStateName; skipped: Skip | null; madeIn: string | null;
  takes: TakeCell[]; current: string | null;
  /**
   * The picture that stands for a stage another recipe made (a `use` step's steps, as an animated sprite's master): the
   * current take of the step that recipe's result comes from; null for any other stage, or before it is made.
   */
  face: TakeCell | null;
  /** The stage's failed check (the one `check` names), or null. */
  failed: Failed | null;
  pick: { take: string | null; by: string | null; via: string | null; at: string | null } | null;
  measured: Measured | null;
  /** The check of the stage: its own, or for several the first that failed (`step` says which), else that all passed; with what each measure was asked to be (`limits`). */
  check: { outcome: string; code: string | null; misses: string[]; measured: Record<string, string | number | boolean>; limits: Record<string, string | number>; step: string | null } | null;
  /** The newest error of its steps while it failed or is unclear: its code, message and what a refusal measured (`measured`, absent where it measured nothing). */
  attempts: number; paidCalls: number; error: AttemptError | null;
  /**
   * Where the subject of its check is (the stage's check, as `check` names it): x, y, width, height in the checked
   * picture's own pixels, and for a clip the frame it is of (`boxFrame`, from 1); null where none was said.
   */
  box: [number, number, number, number] | null; boxFrame: number | null;
  /** The provider job of its service step's newest attempt (the last of its steps that has one), or null. */
  job: AttemptJob | null;
  /**
   * Each step of the stage when it holds more than one (a size set's sizes and their checks, a used recipe's steps under
   * one word): the step, the item of the list it runs for, its state, takes, current take, what that measured, its
   * check. The cell's own fields are then the summary: the worst state, the takes of all, no one step's current take or
   * measures, the check that failed (with which).
   */
  parts: CellPart[];
  /** Its steps make evidence only (a picture placed on a capture of the game): what they measured says nothing of the thing made. */
  evidence: boolean;
};
/** One step of a stage that holds several. */
export type CellPart = {
  step: string; item: string | null; state: StepStateName; skipped: Skip | null;
  takes: TakeCell[]; current: string | null; measured: Measured | null;
  check: { outcome: string; code: string | null; misses: string[]; measured: Record<string, string | number | boolean>; limits: Record<string, string | number> } | null;
  failed: Failed | null;
};
/**
 * What a fork changed against its parent: an option, a variant, an input or the preset, its old and new value (an option
 * the parent left unset: what its step ran with), in the stage it applies to, with the unit its step type declares (a
 * size input's px; null for none).
 */
export type Change = { stage: string | null; step: string | null; what: 'option' | 'variant' | 'input' | 'preset'; name: string; from: string | null; to: string | null; unit: string | null;
  /** A brought file's short hashes, was and now (its name alone is `from` and `to`): for a tip, never shown on a chip. */
  hashes?: [string | null, string | null];
  /**
   * A way or a preset changed, as its recipe names it (worded): the title of the preset (or of the preset that picks that
   * way), was and now; null where none does. `from` and `to` keep the raw values, for a tip.
   */
  words?: { from: string | null; to: string | null } };
/**
 * One run's lane: its number in the thing, when and by whom it was made, how it came (`first`, `fork` of a run of the
 * thing, `again`: another run of it), its parent, entry and brought files, where it stops, its preset, whether only its
 * committed receipt is here, its damage, its standing, its cells (one per stage of the thing, null where it has no
 * step of that stage), what it changed against its parent, and the requests about it.
 */
export type Lane = {
  run: string; n: number; createdAt: string | null; by: string | null;
  rel: 'first' | 'fork' | 'again';
  parent: { run: string; step: string; stage: string | null } | null;
  /** Where it was entered and what was brought (BroughtFrom each). */
  entry: { step: string; stage: string | null; brought: BroughtFrom[] } | null;
  /** The brief its run was made from (briefOf: its own brief input, else that of the run whose take it went on from, else its parent's), or null. */
  brief: string | null;
  stopAt: string | null; preset: string | null;
  /** The preset by the title its recipe gives it (presetTitleOf), null where it has none. */
  presetTitle: string | null;
  committed: boolean; damaged: string[];
  standing: Standing; cells: Array<Cell | null>; changes: Change[]; requests: number[];
  /** It makes again a result the owner set aside after it shipped (remakeOf). */
  remake: boolean;
  /**
   * The result its Result shows (laneResult): its name, the step and stage it comes from, whether it was approved, set
   * aside or neither yet (`open`); null for a run that stops at a step, or whose results name no step of it.
   */
  result: { name: string; step: string; stage: string; state: 'approved' | 'set aside' | 'open' } | null;
  /** Every result the run works on, in the recipe's order (LaneResult): what its Result shows and is answered by. */
  results: LaneResult[];
};
/**
 * A result of a run as the bench shows it: its name, and `item`, its part's, where it is one of several parts of one
 * piece of work; the step it names; how it was answered (saidOf); the review that asks the owner for it while it waits on
 * them (`review`: one for the parts that wait together); and its very take, whatever made it (its own step, a pick, the
 * run a fork kept it from), by its key in the run that made it: null before there is one.
 */
export type LaneResult = { name: string; item: string | null; step: string | null; state: 'open' | 'approved' | 'set aside'; review: string | null; take: TakeCell | null };
/**
 * A file a run was entered with: its port; for a take, the take it was (`from`, the run and its number in its thing `n`,
 * `take` its key in that run's cells) and no path; for a file, its project path (null from outside the game) and, when a
 * run of this game shipped the file there, that run and its number. `thing`: the thing it came from (a file made by hand
 * is a thing too), with its name; null when none is known.
 */
export type BroughtFrom = {
  port: string; from: { run: string; step: string } | null; path: string | null;
  run: string | null; n: number | null; take: string | null;
  thing: { id: string; name: string } | null;
  /** The stage of the step whose output it stands for in the run it was brought into (null where the recipe does not say). */
  stage: string | null;
  /** Its picture: the copy the run it was brought into keeps (null for a file that is no picture, or not kept). */
  src: string | null;
};
/**
 * An end of a line: a cell of a lane (with `take`, the key of the take of it the line carries: a brought take, the
 * result the game loads), the brief, a file brought into a lane (with the run and thing it came from, and its path), what
 * the game loads at a path.
 */
export type End = { lane: string; stage: string; take?: string } | { node: 'brief' } | { node: 'brought'; lane: string; run: string | null; thing: string | null; path: string | null } | { node: 'game'; path: string };
/**
 * A line of the river: along a lane (`lane`), from a parent's lane into a fork at its step (`fork`), from the brief to a
 * lane's first stage (`brief`), from a brought file or the take of another lane it continues from (`brought`), to what
 * the game loads (`loads`); `state`: what its far end is (`made`, waits on the `owner` or the `agent`, `running`, not made yet: `unmade`).
 */
export type Line = {
  kind: 'lane' | 'fork' | 'brief' | 'brought' | 'loads'; from: End; to: End; state: 'made' | 'owner' | 'agent' | 'running' | 'unmade';
  /** On the stream: the line is on the way back from what the game loads (a `loads` line that is made) to the brief. */
  stream: boolean;
};
export type ThingHead = {
  id: string; name: string; kind: string | null; aspect: string | null; recipe: { id: string; title: string } | null;
  /** The word for what it is: its newest run's recipe's title in lower case ("sprite", "animated sprite"); null with no run. */
  kindWord: string | null;
  /** The box the Library puts it in: the art aspect its runs name (the newest that names one), else its recipe's title. */
  group: string | null;
  /** The brief (briefOf) of the run whose result the game loads, else the oldest run's: a newer run never changes it. */
  brief: string | null;
  paths: string[]; loads: Loaded[];
  /** No recipe run made it. */
  byHand: boolean;
  /** What made it, where no recipe run did; else null. */
  made: MadeWords | null;
};
export type ThingHistory = ThingHead & {
  stages: Array<{ word: string; steps: string[] }>;
  /** The names its stages are shown by, by stage word (stageTitlesOf: only those with one; any other shows its word). */
  stageTitles: Record<string, string>;
  lanes: Lane[]; lines: Line[];
  /** The runs the head names, in order: the run in the game first, then those that wait on the owner, then the rest that wait, run or are stuck (each in lane order). */
  pills: string[];
  /** The Brief dock: each distinct brief with the runs that have it (oldest first), the paths in the game, its role (the art aspect). */
  briefDock: { briefs: Array<{ brief: string; runs: string[] }>; paths: string[]; role: string | null };
  requests: WorkshopRequest[];
  /** A thing with no runs: its files, with the receipts that wrote each and its picture. */
  files: Array<{ path: string; receipts: string[]; record: boolean; made: MadeWords; src: string | null }>;
  version: string;
};

/** The most pressing state of several steps: the owner's, a failure, work going on, work to come, done, skipped. */
const RANK: Readonly<Record<StepStateName, number>> = Object.freeze({ pick: 9, unclear: 8, failed: 7, agent: 6, calling: 5, started: 4, ready: 3, blocked: 2, done: 1, skipped: 0 });

/** A recipe's stages as the recipe found now (the game's, the person's or the shipped one) has them; null with none found. */
function diskStagesOf(m: Model, id: string): DiskStages | null {
  return kept(m.disk, id, () => stageTitlesRead(safe(() => loadRecipe(id, { root: m.root, personal: m.personal })?.json, undefined)));
}

/**
 * The names the stages of these runs are shown by, by stage word (only those that have one): the recipe found now names
 * its own stages (a stage of it with no title keeps its word), and a stage only an older copy of the recipe has is named
 * as the newest run of that copy names it. Runs, receipts and the river match stages by their word alone.
 */
function stageTitlesOf(m: Model, runs: readonly RunDigest[]): Record<string, string> {
  const named = new Map<string, string>();
  const decided = new Set<string>();
  for (const id of new Set(runs.flatMap((r) => (r.recipe ? [r.recipe.id] : [])))) {
    const disk = diskStagesOf(m, id);
    for (const word of disk?.stages ?? []) {
      if (decided.has(word)) continue;
      decided.add(word);
      const title = disk?.titles.get(word);
      if (title !== undefined) named.set(word, title);
    }
  }
  for (const r of [...runs].reverse()) {
    for (const [word, title] of Object.entries(r.recipe?.stageTitles ?? {})) {
      if (decided.has(word)) continue;
      decided.add(word);
      named.set(word, title);
    }
  }
  return Object.fromEntries(named);
}

/** The stage words of a run in order (steps sharing a word in a row are one). */
const stagesOfRun = (r: RunDigest) => r.steps.reduce<string[]>((acc, s) => (acc.at(-1) === s.stage ? acc : [...acc, s.stage]), []);

/** The stages of several runs merged, in recipe order: each run's words where they fall among the words seen so far. */
export function mergeStages(lists: ReadonlyArray<readonly string[]>): string[] {
  const merged: string[] = [];
  for (const list of lists) {
    let at = -1;
    for (const word of list) {
      const i = merged.indexOf(word);
      if (i >= 0) at = Math.max(at, i);
      else merged.splice(++at, 0, word);
    }
  }
  return merged;
}

/** The value of an option, a variant or an input as data: one short line, or null. */
function valueOf(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const line = (s: string) => {
    const one = s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim();
    return one.length > 120 ? `${one.slice(0, 119)}…` : one;
  };
  // a brought file by its name alone: its hash is for a tip (hashOf), never the words a chip shows
  if (isRecord(v) && 'hash' in v) return str(v.file)?.split('/').at(-1) ?? 'file';
  // a structure as display text, never as JSON: a prompt file by its name, a list by its items, else name and value
  if (Array.isArray(v)) return line(v.map((x) => valueOf(x) ?? '').join(', '));
  if (isRecord(v)) return line(Object.keys(v).length === 1 && typeof v.text === 'string' ? v.text : Object.entries(v).map(([k, x]) => `${k} ${valueOf(x) ?? ''}`.trim()).join(', '));
  return line(String(v));
}

/** A brought file's short hash (the first 8 of its sha256), else null. */
const hashOf = (v: unknown): string | null => (isRecord(v) && 'hash' in v ? String(v.hash).replace(/^sha256:/, '').slice(0, 8) : null);

/** What a value of a step compares by: one its run's preset gives counts as the preset's (a change of preset is said once, as the preset). */
const tokenOf = (given: unknown, v: unknown) => (given !== undefined && JSON.stringify(given) === JSON.stringify(v ?? null) ? '\u0000preset' : JSON.stringify(v ?? null));

/**
 * Where the options in force of some runs differ, for `steps`: a variant (unless each run's preset gives its own), and
 * the options of a step done the same way in every run (a step done another way has that way's options: they are not
 * a change), each value counted as the preset's when its run's preset gives it; with each run's value.
 */
function optionDifferences(runs: readonly RunDigest[], steps: Iterable<string>): Array<{ what: 'option' | 'variant'; step: string; name: string; values: unknown[] }> {
  const out: Array<{ what: 'option' | 'variant'; step: string; name: string; values: unknown[] }> = [];
  for (const step of [...new Set(steps)].sort()) {
    const variants = runs.map((r) => own(r.variants, step));
    if (new Set(runs.map((r, i) => tokenOf(own(r.presetVariants, step), variants[i]))).size > 1) out.push({ what: 'variant', step, name: step, values: variants });
    if (new Set(variants.map((v) => v ?? null)).size > 1) continue;
    const names = new Set(runs.flatMap((r) => Object.keys(own(r.options, step) ?? {})));
    for (const name of [...names].sort()) {
      const values = runs.map((r) => own(own(r.options, step) ?? {}, name));
      if (new Set(runs.map((r, i) => tokenOf(own(r.presetSet, `${step}.${name}`), values[i]))).size > 1) out.push({ what: 'option', step, name, values });
    }
  }
  return out;
}

/**
 * What a fork changed against its parent: options, variants, inputs and the preset (the difference of the two
 * headers), each in the stage of the step it applies to (an input: the first step the fork runs that names it; else,
 * like the preset, the step the fork was made at).
 */
export function changesOf(child: RunDigest, parent: RunDigest): Change[] {
  const stageOf = (step: string | null) => (step ? (child.steps.find((s) => s.id === step)?.stage ?? null) : null);
  const forkStage = child.parent ? stageOf(child.parent.step) : null;
  const unitOf = (step: string, name: string) => {
    const type = child.steps.find((s) => s.id === step)?.stepType;
    return (type ? stepType(type)?.options.find((o) => o.name === name)?.unit : undefined) ?? null;
  };
  // the options in force: a variant or a preset changed is that one change, an option only where its value in force
  // differs; with the preset changed, an option or a way either preset gives is the preset's change, said once as it
  const presetChanged = child.preset !== parent.preset;
  const steps = [...Object.keys(child.options), ...Object.keys(parent.options), ...Object.keys(child.variants), ...Object.keys(parent.variants)];
  const out: Change[] = optionDifferences([parent, child], steps).filter((d) => {
    if (!presetChanged) return true;
    const given = (r: RunDigest, v: unknown) => tokenOf(d.what === 'variant' ? own(r.presetVariants, d.step) : own(r.presetSet, `${d.step}.${d.name}`), v) === '\u0000preset';
    return !given(parent, d.values[0]) && !given(child, d.values[1]);
  }).map((d) => {
    // an option the parent left unset: what its step ran with there
    const from = d.what === 'option' && d.values[0] === undefined ? valueOf(own(parent.steps.find((s) => s.id === d.step)?.used ?? {}, d.name)) : valueOf(d.values[0]);
    return { stage: stageOf(d.step), step: d.step, what: d.what, name: d.name, from, to: valueOf(d.values[1]), unit: d.what === 'option' ? unitOf(d.step, d.name) : null };
  });
  for (const name of [...new Set([...Object.keys(child.inputs), ...Object.keys(parent.inputs)])].sort()) {
    const a = own(parent.inputs, name);
    const b = own(child.inputs, name);
    if (JSON.stringify(a ?? null) === JSON.stringify(b ?? null)) continue;
    const reader = child.steps.find((s) => s.madeIn === null && s.state !== 'skipped' && s.inputs.includes(name)) ?? null;
    const sized = /^\d+x\d+$/.test(valueOf(b) ?? valueOf(a) ?? '');
    const hashes: [string | null, string | null] = [hashOf(a), hashOf(b)];
    out.push({ stage: reader?.stage ?? forkStage, step: reader?.id ?? child.parent?.step ?? null, what: 'input', name, from: valueOf(a), to: valueOf(b), unit: sized ? 'px' : null, ...(hashes[0] ?? hashes[1] ? { hashes } : {}) });
  }
  if (presetChanged) out.push({ stage: forkStage, step: child.parent?.step ?? null, what: 'preset', name: 'preset', from: parent.preset, to: child.preset, unit: null });
  return out;
}

/**
 * A run's changes with the words its recipe gives a way or a preset (Change `words`): a preset by its title, a way by the
 * title of the preset that picks it at that step; the rest as they are.
 */
function worded(m: Model, r: RunDigest, changes: Change[]): Change[] {
  if (!r.recipe || !changes.some((c) => c.what === 'variant' || c.what === 'preset')) return changes;
  const id = r.recipe.id;
  const folder = safe(() => loadRecipe(id, { root: m.root, personal: m.personal }), null);
  const presets = folder ? [...folder.presets.values()].map((p) => ({ name: p.name, title: str(field(p.json, 'title')), variants: field(p.json, 'variants') })) : [];
  const titleOf = (c: Change, v: string | null): string | null => {
    if (v === null) return null;
    if (c.what === 'preset') return presets.find((p) => p.name === v)?.title ?? null;
    return c.step === null ? null : presets.find((p) => p.title !== null && isRecord(p.variants) && p.variants[c.step ?? ''] === v)?.title ?? null;
  };
  return changes.map((c) => (c.what === 'variant' || c.what === 'preset' ? { ...c, words: { from: titleOf(c, c.from), to: titleOf(c, c.to) } } : c));
}

/** Each recipe's preset titles by preset name, read once per model (presetTitleOf). */
const PRESET_TITLES = new WeakMap<Model, Map<string, Map<string, string | null>>>();

/** A run's preset by the title its recipe gives it ("Animated, drawn"), null where it has no preset or the preset no title. */
function presetTitleOf(m: Model, r: Pick<RunDigest, 'recipe' | 'preset'>): string | null {
  if (!r.recipe || r.preset === null) return null;
  let byRecipe = PRESET_TITLES.get(m);
  if (!byRecipe) PRESET_TITLES.set(m, (byRecipe = new Map()));
  const id = r.recipe.id;
  let titles = byRecipe.get(id);
  if (!titles) {
    const folder = safe(() => loadRecipe(id, { root: m.root, personal: m.personal }), null);
    titles = new Map(folder ? [...folder.presets.values()].map((p) => [p.name, str(field(p.json, 'title'))] as const) : []);
    byRecipe.set(id, titles);
  }
  return titles.get(r.preset) ?? null;
}

/**
 * A result's take: the one with the key its result names, of the step and output it names (a key names an attempt and an
 * index, the same in every step and every output of it).
 */
export function takeOfResult(r: { readonly steps: ReadonlyArray<Pick<StepDigest, 'takes'>> }, res: Pick<ResultDigest, 'take' | 'of'> | undefined): TakeLite | undefined {
  return res?.take ? r.steps.flatMap((s) => s.takes).find((t) => t.key === res.take && `${t.step}.${t.output}` === res.of) : undefined;
}

/** A take's picture: its kept copy in the run that keeps it, or the file the game has with its hash. */
function takeSrc(root: string, t: TakeLite, shippedByHash: ReadonlyMap<string, ShippedLite>): string | null {
  const kept = pictureSrc(root, { kind: 'take', run: t.holder, take: t.take, hash: t.hash, bytes: t.bytes });
  if (kept) return kept;
  const s = shippedByHash.get(t.hash);
  return s ? pictureSrc(root, { kind: 'shipped', path: s.path, hash: s.hash, bytes: t.bytes }) : null;
}

// ------------------------------------------------------------------------------------------------- a mesh's pictures

/** What kind of file a take is: by what it measured, else by its name. */
const takeKindOf = (t: TakeLite): string => t.facts?.kind ?? factKindOf(t.take);
/** A take that is a mesh. */
const isMeshTake = (t: TakeLite): boolean => takeKindOf(t) === 'mesh';

/** The address of a take that is no picture (a mesh for the model viewer, a sound): its kept copy, or the file the game has with its hash; null for a type recipe-home does not serve. */
function takeServed(root: string, t: TakeLite, shippedByHash: ReadonlyMap<string, ShippedLite>, as: 'mesh' | 'sound'): string | null {
  if (takeKindOf(t) !== (as === 'mesh' ? 'mesh' : 'audio')) return null;
  const kept = pictureSrc(root, { kind: 'take', run: t.holder, take: t.take, hash: t.hash, bytes: t.bytes }, as);
  if (kept) return kept;
  const s = shippedByHash.get(t.hash);
  return s ? pictureSrc(root, { kind: 'shipped', path: s.path, hash: s.hash, bytes: t.bytes }, as) : null;
}

/**
 * A run's shot, the picture that stands for a mesh it made everywhere the Workshop shows a picture: the current take of
 * the newest step of the run whose type makes evidence (the rule a cell's `evidence` reads), when that take is a
 * picture; null before one is made.
 */
function shotOf(root: string, r: RunDigest): string | null {
  for (const s of [...r.steps].reverse()) {
    if (s.madeIn !== null || s.stepType === null || stepType(s.stepType)?.evidence !== true) continue;
    const t = s.takes.find((x) => x.key === s.current);
    const src = t ? takeSrc(root, t, new Map()) : null;
    if (src) return src;
  }
  return null;
}

/** The take that stands for a run in a list: the take of its first result that has one, else the newest take of the last step that made one. */
function listTake(r: RunDigest): TakeLite | undefined {
  const last = [...r.steps].reverse().find((s) => s.madeIn === null && s.takes.length && !(s.stepType !== null && stepType(s.stepType)?.evidence === true));
  return takeOfResult(r, r.results.find((x) => x.take)) ?? last?.takes.at(-1);
}

/** What kind of file a run makes: its recipe's word, or for a recipe that makes any kind what the take in its list row is; null before one is made. */
function kindOfRun(r: RunDigest): string | null {
  const makes = r.recipe?.makes ?? null;
  if (makes !== 'any') return makes;
  const take = listTake(r);
  return take ? takeKindOf(take) : null;
}

/** The picture that stands for a take of a run: its own, or for a mesh its run's shot. */
const pictureOfTake = (root: string, r: RunDigest, t: TakeLite): string | null => (isMeshTake(t) ? shotOf(root, r) : takeSrc(root, t, new Map()));

/** A take of a step as a page shows it; `shot`: its run's shot (shotOf), shown for a mesh take the run goes on with. */
const takeCell = (root: string, s: StepDigest, t: TakeLite, shippedByHash: ReadonlyMap<string, ShippedLite>, shot: string | null): TakeCell => {
  const mesh = isMeshTake(t);
  const src = takeSrc(root, t, shippedByHash);
  return { key: t.key, step: s.id, attempt: t.attempt, index: t.index, holder: t.holder, src, measured: t.facts, current: t.key === s.current, output: t.output, item: s.item, stream: false, mesh, model: takeServed(root, t, shippedByHash, 'mesh'), sound: takeServed(root, t, shippedByHash, 'sound'), shot: mesh && t.key === s.current ? shot : null, scale: t.scale, text: mesh || src ? null : takeText(root, t), clip: src && !mesh ? takeClip(root, s, t) : null, inset: t.output === 'placed' ? takeInset(root, s, t, shippedByHash) : null, art: t.art, label: t.label, resampled: t.resampled, ...(t.clean ? { clean: t.clean } : {}), beside: null };
};

/**
 * A step's takes as a stage counts them: a file that is no picture, mesh or sound, written beside one of these of the
 * same attempt (a drawn picture's script, a sheet's frame data), is that take's file, never a take of its own: it names
 * the output it was written beside (`beside`) and is never the current take; it stays in the list, so its text can be
 * opened.
 */
export function besideFiles(cells: TakeCell[]): TakeCell[] {
  const shown = (c: TakeCell) => c.src !== null || c.mesh || c.sound !== null;
  return cells.map((c) => {
    const o = shown(c) ? undefined : cells.find((x) => shown(x) && x.holder === c.holder && x.attempt === c.attempt);
    return o ? { ...c, beside: o.output, current: false } : { ...c, beside: null };
  });
}

/** A placed take's inset: the `inset` take of the same attempt and index, when its picture is there; else null. */
function takeInset(root: string, s: StepDigest, t: TakeLite, shippedByHash: ReadonlyMap<string, ShippedLite>): TakeInset | null {
  const x = s.takes.find((o) => o.output === 'inset' && o.holder === t.holder && o.attempt === t.attempt && o.index === t.index);
  const src = x ? takeSrc(root, x, shippedByHash) : null;
  if (!x || !src) return null;
  const k = x.scale !== null && t.scale !== null && x.scale % t.scale === 0 ? x.scale / t.scale : null;
  return { src, w: x.facts?.w ?? null, h: x.facts?.h ?? null, scale: k, clip: takeClip(root, s, x) };
}

/**
 * A clip as a page plays it (review-result.page.mjs clipPlayer): its frame data when its frames fit its sheet (`sheet`:
 * the sheet's size) and each has its duration, the whole number it plays at (`known`: the game's scale, else a preview
 * scale) and its caption; else null. The approval's clip (review-result-facts.mts clipOf) and a take's in the Workshop.
 */
export function clipFromFrames(d: FrameData, sheet: { w: number; h: number }, scale: number, known: boolean): ClipData | null {
  if (d.cols * d.frameWidth > sheet.w || d.rows * d.frameHeight > sheet.h || d.durationsMs.length !== d.frames) return null;
  const ms = d.durationsMs.reduce((a, x) => a + Math.max(1, x), 0);
  const plays = d.loop === 'forever' ? '' : d.loop === 'once' || d.loop === 1 ? ', played once' : `, played ${d.loop} times`;
  return {
    frameWidth: d.frameWidth, frameHeight: d.frameHeight, frames: d.frames, cols: d.cols, rows: d.rows, durationsMs: [...d.durationsMs], loop: d.loop, scale, anchor: d.anchor,
    // the stage says the scale it is shown at
    caption: `${d.frames} frames · ${ms} ms${d.loop === 'forever' ? '' : d.loop === 'once' || d.loop === 1 ? ' · once' : ` · ×${d.loop}`}`,
    long: `the clip playing, ×${scale}${known ? ', the game\'s scale' : ', a preview'}: ${d.frames} frames, ${ms} ms a loop${plays}`,
  };
}

/** The largest frame data read to play a take's clip. */
const MAX_FRAME_DATA_BYTES = 256 * 1024;
/**
 * A sheet take's clip: the frame data its step wrote beside it in the same attempt (a .json take that reads as frame data,
 * sprite-frames.mts) whose frames fit the sheet, at scale 1 (the stage fits it); null for a take with none. Of several
 * (a placed clip and its inset's), the one whose frames fill the sheet exactly, else the first that fits.
 */
function takeClip(root: string, s: StepDigest, t: TakeLite): ClipData | null {
  const w = t.facts?.w ?? null;
  const h = t.facts?.h ?? null;
  if (w === null || h === null) return null;
  let fits: ClipData | null = null;
  for (const x of s.takes) {
    if (x === t || x.holder !== t.holder || x.attempt !== t.attempt || x.index !== t.index || !/\.json$/i.test(x.take) || x.bytes > MAX_FRAME_DATA_BYTES) continue;
    const got = pictureFile(root, { kind: 'take', run: x.holder, take: x.take, hash: x.hash, bytes: x.bytes }, 'text');
    if (!('file' in got)) continue;
    let value: unknown;
    try {
      value = JSON.parse(readFileSync(got.file, 'utf8'));
    } catch {
      continue;
    }
    const read = readFrameData(value);
    const clip: ClipData | null = 'problem' in read ? null : clipFromFrames(read.data, { w, h }, 1, false);
    if (clip && clip.cols * clip.frameWidth === w && clip.rows * clip.frameHeight === h) return clip;
    fits ??= clip;
  }
  return fits;
}

/** A take that is no picture and no mesh (a script, a data file): the number its text is asked by, its kept copy's (recipe-home.mts textSrc), or null. */
const takeText = (root: string, t: TakeLite): number | null => textSrc(root, { kind: 'take', run: t.holder, take: t.take, hash: t.hash, bytes: t.bytes });

function cellOf(root: string, r: RunDigest, stage: string, shippedByHash: ReadonlyMap<string, ShippedLite>): Cell | null {
  const steps = r.steps.filter((s) => s.stage === stage);
  if (!steps.length) return null;
  const top = steps.reduce((a, b) => (RANK[b.state] > RANK[a.state] ? b : a));
  const reusedAll = steps.every((s) => s.madeIn !== null);
  const makers = steps.filter((s) => s.kind !== 'choose' && s.takes.length);
  const one = makers.length === 1 ? makers[0] : null;
  const shot = shotOf(root, r);
  const cellsOf = (s: StepDigest): TakeCell[] => (s.madeIn !== null ? [] : besideFiles(s.takes.map((t) => takeCell(root, s, t, shippedByHash, shot))));
  const takes: TakeCell[] = reusedAll ? [] : makers.flatMap(cellsOf);
  const pickStep = steps.find((s) => s.kind === 'choose' && s.pick);
  // the stage's check: its own; of several, the first that failed (which one said), else that all passed; a check the
  // run was asked to skip (by the owner or the agent) never reads as passed: with none failed, the stage's check is `skipped`
  const checks = steps.filter((s) => s.check);
  const failedOne = checks.find((s) => s.check?.outcome === 'fail');
  const ownerSkip = steps.find((s) => s.kind === 'check' && (s.skipped === 'owner' || s.skipped === 'agent'));
  const sum = failedOne ?? (checks.length === 1 && !ownerSkip ? checks[0] : null);
  const check = sum?.check ? { outcome: sum.check.outcome, code: sum.check.code, misses: sum.check.misses, measured: sum.check.measured, limits: sum.check.limits, step: sum.id } : checks.length ? { outcome: ownerSkip ? 'skipped' : 'pass', code: null, misses: [], measured: {}, limits: {}, step: ownerSkip ? ownerSkip.id : null } : null;
  const lastAttempt = steps.flatMap((s) => s.attempts.filter((a) => !a.stale)).filter((a) => a.error).at(-1);
  const facts = (s: StepDigest) => s.takes.find((t) => t.key === s.current)?.facts ?? null;
  const parts: CellPart[] = steps.length < 2 ? [] : steps.map((s) => ({ step: s.id, item: s.item, state: s.state, skipped: s.skipped, takes: s.kind === 'choose' ? [] : cellsOf(s), current: s.current, measured: s.kind === 'choose' ? null : facts(s), check: s.check ? { outcome: s.check.outcome, code: s.check.code, misses: s.check.misses, measured: s.check.measured, limits: s.check.limits } : null, failed: failedOfCheck(s) }));
  // a stage another recipe made: the current take of the step its result comes from
  const faceStep = steps.find((s) => s.id === r.faces[stage]);
  const faceTake = faceStep?.takes.find((t) => t.key === faceStep.current);
  return {
    stage, steps: steps.map((s) => s.id), state: top.state, skipped: steps.every((s) => s.state === 'skipped') ? top.skipped ?? steps[0].skipped : null,
    madeIn: reusedAll ? steps[0].madeIn : null, takes, current: one?.current ?? null,
    face: faceStep && faceTake ? takeCell(root, faceStep, faceTake, shippedByHash, shot) : null,
    failed: failedOfCheck(failedOne),
    pick: pickStep?.pick ? { take: pickStep.pick.take, by: pickStep.pick.by, via: pickStep.pick.via, at: pickStep.pick.at } : null,
    measured: one ? facts(one) : null, check, parts,
    evidence: steps.every((s) => s.stepType !== null && stepType(s.stepType)?.evidence === true),
    attempts: steps.reduce((n, s) => n + s.attempts.filter((a) => !a.stale).length, 0),
    paidCalls: steps.reduce((n, s) => n + s.attempts.filter((a) => a.paidCall).length, 0),
    error: lastAttempt?.error && (top.state === 'failed' || top.state === 'unclear') ? lastAttempt.error : null,
    box: sum?.check?.box ?? null, boxFrame: sum?.check?.box ? sum.check.boxFrame : null,
    // the provider job of the last of its steps whose newest attempt has one
    job: steps.map((s) => s.attempts.filter((a) => !a.stale).at(-1)?.job ?? null).filter((j) => j !== null).at(-1) ?? null,
  };
}

/**
 * The far end's state of a line into a cell: a step that ran is made whatever its outcome (a failed check or step too);
 * what waits is the owner's or the agent's; what runs, running; the rest is not made yet.
 */
function endState(c: Cell, standing: Standing): Line['state'] {
  if (c.state === 'done' || c.state === 'skipped' || c.state === 'failed') return 'made';
  if (c.state === 'pick' || c.state === 'unclear') return standing.who === 'owner' ? 'owner' : 'agent';
  if (c.state === 'agent') return 'agent';
  // a step left started by a worker that is gone waits on the agent
  if (c.state === 'started' || c.state === 'calling') return standing.state === 'running' ? 'running' : 'agent';
  return 'unmade';
}

/**
 * The brief a run was made from: its own brief input; for a run that went on from a take with none of its own, the
 * brief of the run that take came from; for a fork with none, its parent's (each followed up to 32 runs).
 */
function briefOf(m: Model, r: RunDigest, depth = 0): string | null {
  if (r.brief !== null || depth >= 32) return r.brief;
  const take = r.brought.find((b) => b.from !== null)?.from;
  const up = take ? m.runs.get(take.run) : r.parent ? m.runs.get(r.parent.run) : undefined;
  return up ? briefOf(m, up, depth + 1) : null;
}

/** A thing's head (its name, kind, brief, paths, what the game loads), made once per state of the game. */
const headOf = (m: Model, g: ThingGroup): ThingHead => kept(m.heads, g.id, () => headNow(m, g));

function headNow(m: Model, g: ThingGroup): ThingHead {
  const runs = g.runs.map((id) => m.runs.get(id)).filter((r): r is RunDigest => r !== undefined);
  // the name its oldest named run gave it: a later run's other spelling is that run's own (its dock says it)
  const named = runs.find((r) => r.subject !== null);
  const newest = runs.at(-1) ?? null;
  const loads = loadsOf(m, g);
  const paths = [...new Set([...runs.flatMap((r) => r.paths), ...g.files])];
  const base = (p: string | undefined) => (p ? (p.split('/').at(-1) ?? p).replace(/\.[^.]*$/, '') : null);
  const name = named?.subject ?? base(loads[0]?.path ?? paths[0]) ?? newest?.recipe?.title ?? newest?.id ?? g.id;
  // a recipe that makes any kind of file (custom) says none: then the kind of what its newest run with a take made
  const kind = [...runs].reverse().map(kindOfRun).find((k) => k !== null) ?? (g.files[0] ? factKindOf(g.files[0]) : null);
  const aspect = [...runs].reverse().find((r) => r.aspect !== null)?.aspect ?? null;
  // the brief of the run the game loads, else the oldest run's that has one (a new run never changes it)
  const inGame = loads.find((l) => l.part === null && l.file === 'there' && l.run !== null && g.runs.includes(l.run));
  const shown = inGame?.run ? m.runs.get(inGame.run) : undefined;
  const brief = (shown ? briefOf(m, shown) : null) ?? runs.map((r) => briefOf(m, r)).find((b) => b !== null) ?? null;
  const recipe = newest?.recipe ? { id: newest.recipe.id, title: newest.recipe.title } : null;
  return { id: g.id, name, kind, kindWord: recipe ? lowerHead(recipe.title) : null, group: aspect ?? recipe?.title ?? null, aspect, recipe, brief, paths, loads, byHand: !g.runs.length, made: g.runs.length || !g.files[0] ? null : (m.hand.get(pathKey(g.files[0]))?.made ?? null) };
}

/** The picture of a file of the game as it is now (the bytes there: a file changed by hand shows what it holds), or null. */
function filePicture(m: Model, rel: string): string | null {
  const f = m.files.get(pathKey(rel));
  return f?.there && !f.link && f.hash !== null && f.bytes !== null ? pictureSrc(m.root, { kind: 'shipped', path: rel, hash: f.hash, bytes: f.bytes }) : null;
}

/**
 * Where a brought file came from: the run whose take it was, else the run whose file the game has at its path (the
 * record there, else a run's shipped line), and that run's thing (or the thing a file made by hand is); with its path.
 */
function sourceOf(m: Model, r: RunDigest | null, b: RunDigest['brought'][number]): BroughtFrom {
  const named = (id: string | null | undefined) => {
    const g = id ? m.groups.find((x) => x.id === id) : undefined;
    return g ? { id: g.id, name: headOf(m, g).name } : null;
  };
  const nOf = (run: string) => {
    const g = m.groups.find((x) => x.id === m.thingOf.get(run));
    return g ? g.runs.indexOf(run) + 1 : null;
  };
  // where it shows in the run it was brought into: the stage whose output it stands for, and the copy that run keeps
  const stage = r && b.stands !== null ? (r.steps.find((s) => s.id === b.stands)?.stage ?? null) : null;
  const src = r && b.kept !== null && b.bytes !== null ? pictureSrc(m.root, { kind: 'kept', path: `${RUNS_DIR.split(path.sep).join('/')}/${r.id}/${b.kept}`, hash: b.hash, bytes: b.bytes }) : null;
  const base = { port: b.port, from: b.from ? { run: b.from.run, step: b.from.step } : null, stage, src };
  // a take: the run that made it and its key in that run's cells (no path: it is a file of that run's folder)
  if (b.from) return { ...base, path: null, run: b.from.run, n: nOf(b.from.run), take: takeKeyOf(b.from), thing: named(m.thingOf.get(b.from.run)) };
  if (b.path === null) return { ...base, path: null, run: null, n: null, take: null, thing: null };
  const k = pathKey(b.path);
  const recorded = m.records.get(k)?.run ?? null;
  const run = recorded !== null && m.runs.has(recorded) ? recorded : ([...m.runs.values()].filter((r) => r.shipped.some((s) => pathKey(placeOf(m.moves, s).path) === k || pathKey(s.path) === k)).at(-1)?.id ?? null);
  const thing = run !== null ? m.thingOf.get(run) : m.groups.find((g) => g.files.some((p) => pathKey(p) === k))?.id;
  return { ...base, path: b.path, run, n: run !== null ? nOf(run) : null, take: null, thing: named(thing) };
}

/** A take's key in the cells of the run that made it (`<attempt>[.<index>]`). */
const takeKeyOf = (t: { attempt: number; index: number | null }) => `${t.attempt}${t.index !== null ? `.${t.index}` : ''}`;

/** The key of a line's end, as the stream joins one line's start to the line that ends there. */
const endKey = (e: End) => ('stage' in e ? `c:${e.lane}:${e.stage}` : e.node === 'brief' ? 'brief' : e.node === 'brought' ? `b:${e.lane}` : `g:${e.path}`);

/**
 * The stream through a thing's river: the lines back from each `loads` line that is made to the brief, each marked, and on
 * each lane cell they leave the take it passes on marked too (TakeCell.stream): the take a line names (a brought take,
 * the result the game loads), a pick's picked take, else the cell's current take (not for takes a pick of the run
 * chooses among: the pick marks the one it took).
 */
function streamOf(m: Model, lanes: readonly Lane[], stageWords: readonly string[], lines: ReadonlyArray<Omit<Line, 'stream'>>): Line[] {
  const into = new Map<string, number[]>();
  lines.forEach((l, i) => into.set(endKey(l.to), [...(into.get(endKey(l.to)) ?? []), i]));
  const on = new Set<number>();
  const queue = lines.flatMap((l, i) => (l.kind === 'loads' && l.state === 'made' ? [i] : []));
  while (queue.length) {
    const i = queue.pop();
    if (i === undefined || on.has(i)) continue;
    on.add(i);
    queue.push(...(into.get(endKey(lines[i].from)) ?? []));
  }
  const mark = (lane: Lane, stage: string, key: string, steps: readonly string[] | null) => {
    const c = lane.cells[stageWords.indexOf(stage)];
    if (!c) return;
    for (const t of [...c.takes, ...c.parts.flatMap((p) => p.takes), ...(c.face ? [c.face] : [])]) if (t.key.replace(/@.*$/, '') === key && (steps === null || steps.includes(t.step))) t.stream = true;
  };
  for (const i of on) {
    const from = lines[i].from;
    if (!('stage' in from)) continue;
    const lane = lanes.find((l) => l.run === from.lane);
    const r = m.runs.get(from.lane);
    const c = lane?.cells[stageWords.indexOf(from.stage)];
    if (!lane || !r || !c) continue;
    if (from.take !== undefined) {
      mark(lane, from.stage, from.take, null);
      continue;
    }
    // a pick passes on the take it took, in the cell of the step it chose among
    const pick = r.steps.find((s) => s.stage === from.stage && s.kind === 'choose' && s.pick?.take);
    if (pick?.pick?.take) {
      const key = pick.pick.take.replace(/@.*$/, '');
      for (const s of r.steps.filter((x) => pick.reads.includes(x.id))) mark(lane, s.stage, key, [s.id]);
      continue;
    }
    const chosen = r.steps.some((s) => s.kind === 'choose' && s.reads.some((x) => c.steps.includes(x)));
    if (!chosen && c.current !== null) mark(lane, from.stage, c.current.replace(/@.*$/, ''), null);
  }
  return lines.map((l, i) => ({ ...l, stream: on.has(i) }));
}

/**
 * The result a run's Result shows (Lane.result): the one approved last, else the one set aside last, else its first
 * result whose step the run did not skip; none for a run that stops at a step (it makes no result) or whose results
 * name no step of it.
 */
function laneResult(r: RunDigest): Lane['result'] {
  if (r.stopAt !== null) return null;
  const at = (x: ResultDigest) => x.approved?.at ?? x.setAside?.at ?? '';
  const decided = r.results.filter((x) => x.approved !== null || x.setAside !== null).sort((a, b) => (at(a) < at(b) ? 1 : at(a) > at(b) ? -1 : 0));
  const pick = [...decided, ...r.results.filter((x) => x.step !== null && r.steps.find((s) => s.id === x.step)?.state !== 'skipped')];
  for (const x of pick) {
    const s = x.step !== null ? r.steps.find((y) => y.id === x.step) : undefined;
    if (s) return { name: x.name, step: s.id, stage: s.stage, state: x.approved !== null ? 'approved' : x.setAside !== null ? 'set aside' : 'open' };
  }
  return null;
}

/** Each result of a run with its very take (LaneResult); a model kept from another run is shown by that run's shot where this one took none. */
function resultsOf(m: Model, r: RunDigest, shippedByHash: ReadonlyMap<string, ShippedLite>): LaneResult[] {
  return r.results.map((x) => {
    const t = takeOfResult(r, x);
    const by = t ? r.steps.find((s) => s.id === t.step) : undefined;
    const maker = t ? m.runs.get(t.holder) : undefined;
    const cell = t && by ? takeCell(m.root, by, t, shippedByHash, shotOf(m.root, r) ?? (maker ? shotOf(m.root, maker) : null)) : null;
    const asks = m.homeWaits.find((w) => w.kind === 'result' && w.run === r.id && w.result === x.name && w.state === 'wait');
    return {
      name: x.name, item: x.group === null ? null : x.name.slice(x.group.length + 1), step: x.step, state: saidOf(m, r, x),
      review: asks?.kind === 'result' ? togetherWith(asks, m.homeWaits)[0].review : null,
      take: cell ? { ...cell, key: takeKeyOf(cell) } : null,
    };
  });
}

/** How a result was answered: by its verdict, by an answer written in Home and not folded yet, or by the owner's word after it shipped (until another run's file replaces it). */
function saidOf(m: Model, r: RunDigest, x: ResultDigest): 'open' | 'approved' | 'set aside' {
  if (x.setAside || r.unfolded.aside.includes(x.name) || r.setAsideLater.some((l) => l.result === x.name && !replacedAt(m, r, l.result))) return 'set aside';
  return x.approved || r.unfolded.answered.includes(x.name) ? 'approved' : 'open';
}

/** A thing's history: its stages, its lanes and their cells, the lines between them, and what each fork changed. */
function historyOf(m: Model, g: ThingGroup): ThingHistory {
  const root = m.root;
  const head = headOf(m, g);
  const runs = g.runs.map((id) => m.runs.get(id)).filter((r): r is RunDigest => r !== undefined);
  const stageWords = mergeStages(runs.map(stagesOfRun));
  const stages = stageWords.map((word) => ({ word, steps: [...new Set(runs.flatMap((r) => r.steps.filter((s) => s.stage === word).map((s) => s.id)))] }));
  const shippedByHash = shippedHere(m, runs);
  const requests = requestsOf(m, g);
  const lanes: Lane[] = runs.map((r, i) => {
    const waits = waitsOfRun(m, r);
    const standing = standingOf(m, r, waits);
    const parent = r.parent ? m.runs.get(r.parent.run) : undefined;
    const inThing = r.parent !== null && g.runs.includes(r.parent.run);
    const stageOf = (step: string) => r.steps.find((s) => s.id === step)?.stage ?? null;
    return {
      run: r.id, n: i + 1, createdAt: r.createdAt, by: r.by,
      rel: i === 0 ? 'first' : inThing ? 'fork' : 'again',
      parent: r.parent ? { run: r.parent.run, step: r.parent.step, stage: stageOf(r.parent.step) } : null,
      entry: r.entry ? { step: r.entry, stage: stageOf(r.entry), brought: r.brought.map((b) => sourceOf(m, r, b)) } : null,
      brief: briefOf(m, r),
      stopAt: r.stopAt, preset: r.preset, presetTitle: presetTitleOf(m, r), committed: r.committed, damaged: r.damaged, standing,
      cells: stageWords.map((word) => cellOf(root, r, word, shippedByHash)),
      changes: parent && parent.kind === 'recipe' ? worded(m, r, changesOf(r, parent)) : [],
      requests: requests.filter((q) => q.run === r.id || q.started === r.id).map((q) => q.n),
      remake: remakeOf(m, r.id),
      result: laneResult(r), results: resultsOf(m, r, shippedByHash),
    };
  });
  const lines: Array<Omit<Line, 'stream'>> = [];
  const laneOf = (run: string) => lanes.find((l) => l.run === run);
  /** The cell of this thing that holds a take of a run's step (a reused step's: where it was made), with the take's key there. */
  const cellEnd = (run: string, step: string, key: string | null): End | null => {
    const s = m.runs.get(run)?.steps.find((x) => x.id === step);
    const at = s ? (s.madeIn ?? run) : null;
    if (!s || at === null || !laneOf(at)) return null;
    return { lane: at, stage: s.stage, ...(key !== null ? { take: key.replace(/@.*$/, '') } : {}) };
  };
  /**
   * Where a brought file comes from on this river: the take's cell (a continue), or the cell of the result of a run of
   * this thing that shipped the file; else the brought node of the lane it was brought into.
   */
  const broughtEnd = (into: string, b: RunDigest['brought'][number]): End => {
    const src = sourceOf(m, m.runs.get(into) ?? null, b);
    if (b.from) {
      const end = cellEnd(b.from.run, b.from.step, src.take);
      if (end) return end;
    } else if (src.run !== null && src.path !== null && laneOf(src.run)) {
      const made = m.runs.get(src.run);
      const k = pathKey(src.path);
      const line = made?.shipped.find((s) => s.part === null && (pathKey(s.path) === k || pathKey(placeOf(m.moves, s).path) === k));
      const res = made?.results.find((x) => x.name === line?.result);
      const end = res?.step ? cellEnd(src.run, res.step, res.take) : null;
      if (end) return end;
    }
    return { node: 'brought', lane: into, run: src.run, thing: src.thing?.id ?? null, path: src.path };
  };
  /**
   * Where what a run's step reads was made: the lane that made the step it reads (a reused step's: where it was made);
   * when this run did not run that step (it was entered with a file), its parent's own cell of the step (a fork at the
   * step its parent was entered at), else its own brought file; else the same step's reads in its parent, up the forks;
   * the brief only for a step that reads no other step (the first).
   */
  const feedOf = (r: RunDigest, stepId: string, into: string, depth = 0): End => {
    const step = r.steps.find((s) => s.id === stepId);
    if (step && !step.reads.length) return { node: 'brief' };
    const read = step ? r.steps.filter((s) => step.reads.includes(s.id) && s.state !== 'skipped').at(-1) : undefined;
    // a step the fork itself did not make is its parent's; up the forks, a step a run ran itself is that run's
    const maker = read ? (read.madeIn ?? (depth === 0 ? (r.parent?.run ?? r.id) : r.id)) : null;
    if (read && maker !== null && laneOf(maker)) return { lane: maker, stage: read.stage };
    // a fork at the step its parent was entered at (with a take or a file brought): it leaves its parent there, from the
    // parent's own cell of that step, which read the same file (the parent's entry line runs on to where it came from)
    const atParent = r.parent ? m.runs.get(r.parent.run)?.steps.find((s) => s.id === stepId) : undefined;
    if (r.brought.length && r.parent && laneOf(r.parent.run) && atParent && atParent.madeIn === null && atParent.state !== 'skipped') return { lane: r.parent.run, stage: atParent.stage };
    if (r.brought.length) return broughtEnd(into, r.brought[0]);
    const up = r.parent ? m.runs.get(r.parent.run) : undefined;
    if (up && depth < 32) return feedOf(up, stepId, into, depth + 1);
    const parentLane = r.parent ? laneOf(r.parent.run) : undefined;
    if (r.parent && parentLane) return { lane: parentLane.run, stage: step?.stage ?? r.parent.step };
    return { node: 'brought', lane: into, run: r.parent?.run ?? null, thing: r.parent ? (m.thingOf.get(r.parent.run) ?? null) : null, path: null };
  };
  for (const lane of lanes) {
    const r = m.runs.get(lane.run);
    if (!r) continue;
    // the cells this run made itself (neither reused nor skipped), left to right
    const own = lane.cells.flatMap((c, i) => (c && c.madeIn === null && c.state !== 'skipped' ? [{ c, i }] : []));
    for (let k = 1; k < own.length; k++) lines.push({ kind: 'lane', from: { lane: lane.run, stage: stageWords[own[k - 1].i] }, to: { lane: lane.run, stage: stageWords[own[k].i] }, state: endState(own[k].c, lane.standing) });
    const first = own[0];
    if (!first) continue;
    const into: End = { lane: lane.run, stage: stageWords[first.i] };
    const state = endState(first.c, lane.standing);
    // a fork drops in from the lane that made what its first step reads (reused steps are drawn once, where made)
    if (r.parent) lines.push({ kind: 'fork', from: feedOf(r, r.parent.step, lane.run), to: into, state });
    else if (r.entry) for (const b of r.brought) lines.push({ kind: 'brought', from: broughtEnd(lane.run, b), to: into, state });
    else lines.push({ kind: 'brief', from: { node: 'brief' }, to: into, state });
  }
  for (const l of head.loads) {
    const lane = l.run ? laneOf(l.run) : undefined;
    const r = lane ? m.runs.get(lane.run) : undefined;
    const res = r?.results.find((x) => x.name === l.result);
    const stage = res?.step ? (r?.steps.find((s) => s.id === res.step)?.stage ?? null) : null;
    const take = res?.take ? { take: res.take.replace(/@.*$/, '') } : {};
    if (lane && stage && l.part === null) lines.push({ kind: 'loads', from: { lane: lane.run, stage, ...take }, to: { node: 'game', path: l.path }, state: l.file === 'there' ? 'made' : 'unmade' });
  }
  const files = g.files.flatMap((p) => {
    const f = m.hand.get(pathKey(p));
    return f ? [{ path: f.path, receipts: f.receipts, record: f.record, made: f.made, src: filePicture(m, p) }] : [];
  });
  // the head's runs: what the game loads first, then what waits on the owner, then what waits on the agent, runs or is stuck
  const matters = lanes.filter((l) => ['in the game', 'waiting', 'running', 'stuck'].includes(l.standing.state) || (l.standing.state === 'set aside' && l.standing.inGame));
  const inGame = matters.filter((l) => l.standing.state === 'in the game' || l.standing.inGame);
  const owner = matters.filter((l) => !inGame.includes(l) && l.standing.who === 'owner');
  const pills = [...inGame, ...owner, ...matters.filter((l) => !inGame.includes(l) && !owner.includes(l))].map((l) => l.run);
  const briefs: Array<{ brief: string; runs: string[] }> = [];
  for (const l of lanes) {
    if (l.brief === null) continue;
    const had = briefs.find((b) => b.brief === l.brief);
    if (had) had.runs.push(l.run);
    else briefs.push({ brief: l.brief, runs: [l.run] });
  }
  const loaded = head.loads.filter((l) => l.part === null).map((l) => l.path);
  const briefDock = { briefs, paths: loaded.length ? loaded : head.paths, role: head.aspect };
  return versioned({ ...head, stages, stageTitles: stageTitlesOf(m, runs), lanes, lines: streamOf(m, lanes, stageWords, lines), pills, briefDock, requests, files });
}

// ------------------------------------------------------------------------------------------------- the Library

/**
 * A small drawing of a thing's lanes: how many stages, and each lane's first and last stage of its own (reused stages
 * are its parent's), the last it made (-1: none), its parent lane and its standing.
 */
export type Mini = { stages: number; lanes: Array<{ from: number; to: number; made: number; parent: number | null; state: Standing['state'] }> };
/** A thing as the Library shows it. */
export type ThingCard = ThingHead & {
  runs: string[];
  /** The thing's standing for the filters: something of it is in the game, something waits on the owner, its newest settled run was set aside. */
  inGame: boolean; waiting: boolean; setAside: boolean;
  /** Its newest run's standing. */
  standing: Standing | null;
  waits: WaitItem[];
  /**
   * The file the game loads, and the newest result that waits (each its picture's address, or null); for a mesh each is
   * its run's shot (shotOf), and `mesh` says the thing is a mesh, so a missing picture shows the mesh mark.
   */
  pictures: { shipped: string | null; waiting: string | null; latest: string | null; mesh: boolean;
    /** Each preview's own run. An edited file on disk no longer represents the run that shipped it. */
    shippedRun?: string; waitingRun?: string; latestRun?: string;
    /** Sheet previews, keyed by picture so an older run's dimensions never crop a new version. */
    frames?: Record<string, ThumbnailFrame> };
  mini: Mini;
  counts: { runs: number; takes: number };
  /** When it last changed. */
  at: string | null;
};
export type LibraryView = {
  things: ThingCard[];
  /** What waits on the owner and on the agent (each with its thing), newest last. */
  owner: Array<WaitItem & { thing: string }>; agent: Array<WaitItem & { thing: string }>;
  counts: { things: number; runs: number; takes: number };
  /** Requests for a new thing that no thing holds yet. */
  requests: WorkshopRequest[];
  /**
   * Every request handed in, by its number: the thing it belongs to (by the run it is about, the run it became, or its
   * recipe and name), or null when it belongs to none yet (a new run of a thing not made yet).
   */
  requestThings: Record<string, string | null>;
  /**
   * Every request handed in, by its number: the run it became (the agent's reply named it), or null for none yet. With
   * requestThings, a page that sent a request finds its run once the request is done and no longer open (a run that
   * ended between two reads is never seen running).
   */
  requestRuns: Record<string, string | null>;
  /** The runs that do not read, with why. */
  damaged: Array<{ run: string; why: string }>;
  /** What the agent or a stand-in approved, grouped by batch (approvalsOf). */
  approvals: { groups: ApprovalGroup[]; count: number };
  version: string;
};

function cardOf(m: Model, g: ThingGroup): ThingCard {
  const root = m.root;
  const head = headOf(m, g);
  const runs = g.runs.map((id) => m.runs.get(id)).filter((r): r is RunDigest => r !== undefined);
  const qs = requestsOf(m, g);
  const ofRun = runs.map((r) => waitsOfRun(m, r));
  const waits = [...ofRun.flat(), ...requestWaits(qs)];
  const standings = runs.map((r, i) => standingOf(m, r, ofRun[i]));
  // the picture of what the game loads (a run's shipped file, or one made by hand): the bytes there now
  const main = head.loads.find((l) => l.part === null && l.file === 'there' && (l.run === null || g.runs.includes(l.run)))
    ?? head.loads.find((l) => l.part === null && l.file !== 'missing');
  const shippedRun = main?.file === 'there' && main.run && g.runs.includes(main.run) ? main.run : null;
  // a mesh the game loads: the shot of the run that shipped it
  const mainMesh = main !== undefined && factKindOf(main.path) === 'mesh';
  const shipRun = shippedRun ? m.runs.get(shippedRun) : undefined;
  const shipped = main ? (mainMesh ? (shipRun ? shotOf(root, shipRun) : null) : filePicture(m, main.path)) : null;
  const frames: Record<string, ThumbnailFrame> = {};
  const preview = (src: string | null, r: RunDigest, t: TakeLite | undefined) => {
    if (src && t && !frames[src]) {
      const frame = frameOf(root, r, t, true);
      if (frame) frames[src] = frame;
    }
  };
  if (shipRun && !mainMesh) preview(shipped, shipRun, takeOfResult(shipRun, shipRun.results.find((x) => x.name === main?.result)));
  // the newest result that waits: the current take of a result of an open run
  let waiting: string | null = null;
  let waitingRun: string | null = null;
  let meshes = mainMesh;
  for (const r of [...runs].reverse()) {
    if (r.sealed !== null || r.cancelled || waiting) continue;
    const res = r.results.find((x) => x.take && !x.approved && !x.setAside);
    const t = takeOfResult(r, res);
    if (t) {
      waiting = pictureOfTake(root, r, t);
      if (waiting) waitingRun = r.id;
      preview(waiting, r, t);
    }
  }
  // the newest result any run of it made (a set-aside thing's last try, drawn faded)
  let latest: string | null = null;
  let latestRun: string | null = null;
  for (const r of [...runs].reverse()) {
    const res = r.results.find((x) => x.take);
    const t = takeOfResult(r, res);
    if (t && isMeshTake(t)) meshes = true;
    if (t && (latest = pictureOfTake(root, r, t))) {
      latestRun = r.id;
      preview(latest, r, t);
      break;
    }
    // A mesh with no shot can still be linked from the Library by its mesh icon.
    if (!latestRun && t && isMeshTake(t)) latestRun = r.id;
  }
  const stageWords = mergeStages(runs.map(stagesOfRun));
  const mini: Mini = {
    stages: stageWords.length,
    lanes: runs.map((r, i) => {
      const ran = r.steps.filter((s) => s.madeIn === null && s.state !== 'skipped').map((s) => stageWords.indexOf(s.stage));
      const made = r.steps.filter((s) => s.madeIn === null && s.state === 'done').map((s) => stageWords.indexOf(s.stage));
      return { from: ran.length ? Math.min(...ran) : 0, to: ran.length ? Math.max(...ran) : 0, made: made.length ? Math.max(...made) : -1, parent: r.parent ? (() => { const p = g.runs.indexOf(r.parent.run); return p >= 0 ? p : null; })() : null, state: standings[i].state };
    }),
  };
  const newestSettled = [...standings].reverse().find((s) => s.state === 'in the game' || s.state === 'replaced' || s.state === 'approved' || s.state === 'set aside');
  // a file no recipe run made is the game's as it stands: the receipt its record names is no run of this thing
  const inGame = head.loads.some((l) => l.file === 'there' && (!g.runs.length || l.run === null || g.runs.includes(l.run)));
  return {
    ...head, runs: g.runs, inGame, waiting: waits.some((w) => w.who === 'owner'), setAside: (!inGame && newestSettled?.state === 'set aside') || standings.some((st) => st.state === 'set aside' && st.inGame),
    standing: standings.at(-1) ?? null, waits, mini,
    pictures: {
      shipped, waiting, latest, mesh: meshes || head.kind === 'mesh', ...(Object.keys(frames).length ? { frames } : {}),
      ...(shippedRun ? { shippedRun } : {}), ...(waitingRun ? { waitingRun } : {}), ...(latestRun ? { latestRun } : {}),
    },
    counts: { runs: runs.length, takes: runs.reduce((n, r) => n + r.takes, 0) },
    at: runs.map((r) => r.last ?? r.createdAt ?? '').sort().at(-1) ?? (g.files.map((p) => m.hand.get(pathKey(p))?.output?.at ?? '').sort().at(-1) || null),
  };
}

// ------------------------------------------------------------------------------------------------- the agent's approvals

/**
 * A result the agent or a stand-in for the owner approved, as the Library's list and a run's dock show it: its thing (id
 * and name), its run and the run's number there, the result, who approved and under what (the part of the owner's rule
 * the agent named, or the stand-in's reason), when, the run's batch, its picture (a mesh's: its run's shot), where it
 * stands now (`set aside` once the owner set it aside, before or after it shipped), and whether the owner may set it
 * aside from the Workshop now (choices.mts setAsideFit, as the person; a run here only as its committed receipt takes
 * no choice on this machine).
 */
export type ApprovalItem = {
  thing: string; name: string; run: string; n: number; result: string;
  by: 'agent' | 'stand-in'; rule: string | null; why: string | null; at: string; batch: string | null;
  picture: string | null; mesh: boolean;
  state: 'in the game' | 'replaced' | 'approved' | 'set aside';
  canSetAside: boolean;
};
/** One group of the list: a batch (its label), or the approvals of one day (`YYYY-MM-DD` on this machine's clock) of runs with no batch. */
export type ApprovalGroup = { batch: string | null; day: string | null; items: ApprovalItem[] };

/** A time's day on this machine's clock, `YYYY-MM-DD`. */
function localDay(at: string): string {
  const d = new Date(at);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/**
 * The list grouped: by the run's batch, and the results of runs with no batch by the day they were approved; groups by
 * their newest approval, newest first, and each group's items newest first.
 */
export function groupApprovals(items: readonly ApprovalItem[]): ApprovalGroup[] {
  const groups = new Map<string, ApprovalGroup>();
  const sorted = [...items].sort((a, b) => (a.at !== b.at ? (a.at < b.at ? 1 : -1) : a.run !== b.run ? (a.run < b.run ? 1 : -1) : a.result < b.result ? -1 : 1));
  for (const it of sorted) {
    const day = it.batch === null ? localDay(it.at) : null;
    const key = it.batch !== null ? `b:${it.batch}` : `d:${day}`;
    const g = groups.get(key) ?? { batch: it.batch, day, items: [] };
    g.items.push(it);
    groups.set(key, g);
  }
  return [...groups.values()];
}

/** A run as read now, kept by its stamp (the dock's memo). */
function runNowOf(root: string, id: string): RunNow | null {
  const s = runStamp(root, id);
  return nowMemo().had(root, id, s, '')?.value ?? nowMemo().set(root, id, s, '', safe(() => runNow(root, id), null));
}

/** A run's results the agent or a stand-in approved, as the list shows them (ApprovalItem); `candidates`: the live bake-offs' runs. */
function approvalItemsOf(m: Model, r: RunDigest, candidates: ReadonlyMap<string, string>): ApprovalItem[] {
  if (r.kind !== 'recipe' || !r.agentApproved.length) return [];
  const g = m.groups.find((x) => x.runs.includes(r.id));
  if (!g) return [];
  const name = headOf(m, g).name;
  const cur = r.committed ? null : runNowOf(m.root, r.id);
  const shippedByHash = shippedHere(m, [r]);
  return r.agentApproved.map((a): ApprovalItem => {
    const res = r.results.find((x) => x.name === a.result);
    const t = takeOfResult(r, res);
    const mesh = t !== undefined && isMeshTake(t);
    const picture = t ? (mesh ? shotOf(m.root, r) : takeSrc(m.root, t, shippedByHash)) : null;
    // in the game: a file of the result where it is now, the record there naming this run, with the bytes it shipped
    const loaded = r.shipped.some((x) => {
      if (x.result !== a.result || x.part !== null) return false;
      const at = placeOf(m.moves, x).path;
      return runAt(m, at) === r.id && fileState(m, at, x.hash) === 'there';
    });
    // the person's set-aside: folded, said after it shipped, or written and not folded yet (the agent folds it next)
    const aside = a.asideAt !== null || r.setAsideLater.some((l) => l.result === a.result) || r.unfolded.aside.includes(a.result);
    const state: ApprovalItem['state'] = aside ? 'set aside' : loaded ? 'in the game' : replacedAt(m, r, a.result) ? 'replaced' : 'approved';
    // a word on it already written and not folded yet (or a cancel of the run) is answered: no second one from here
    const answered = r.unfolded.cancel || r.unfolded.answered.includes(a.result);
    const fit = cur && !answered ? safe(() => setAsideFit(m.root, cur, a.result, 'person', { candidates }), null) : null;
    return {
      thing: g.id, name, run: r.id, n: g.runs.indexOf(r.id) + 1, result: a.result,
      by: a.by, rule: a.rule, why: a.why, at: a.at, batch: r.batch,
      picture, mesh, state, canSetAside: fit !== null && 'fit' in fit,
    };
  });
}

/** What the agent or a stand-in approved in the game, grouped (groupApprovals), and how many. */
function approvalsOf(m: Model): LibraryView['approvals'] {
  const candidates = liveCandidateRuns(m.root);
  const items = [...m.runs.values()].flatMap((r) => approvalItemsOf(m, r, candidates));
  return { groups: groupApprovals(items), count: items.length };
}

/** Options for each view: the environment (the game's rules as this machine grants them) and the run requests. */
export type WorkshopOpts = { env?: Env; requests?: readonly WorkshopRequest[] };

/** The Library: every thing, what waits on the owner and on the agent, the counts, and the runs that do not read. */
export function workshopLibrary(root: string, { env = process.env, requests = [] }: WorkshopOpts = {}): LibraryView {
  const m = readModel(root, env, requests);
  if (m.library) return m.library;
  m.library = (() => {
    const things = m.groups.map((g) => cardOf(m, g));
    const by = (who: WaitWho) => things.flatMap((t) => t.waits.filter((w) => w.who === who).map((w) => ({ ...w, thing: t.id }))).sort((a, b) => ((a.since ?? '') < (b.since ?? '') ? -1 : 1));
    // each request's thing: the first that holds it
    const requestThings: Record<string, string | null> = {};
    for (const t of things) for (const q of requestsOf(m, m.groups.find((g) => g.id === t.id) ?? { id: '', runs: [], files: [] })) if (!Object.hasOwn(requestThings, String(q.n))) requestThings[String(q.n)] = t.id;
    const loose = m.requests.filter((q) => !Object.hasOwn(requestThings, String(q.n)));
    for (const q of loose) requestThings[String(q.n)] = null;
    // a request with no thing yet waits where any request waits: on the owner once the agent asked them (asked)
    const looseWaits = requestWaits(loose).map((w) => ({ ...w, thing: '' }));
    const owner = [...by('owner'), ...looseWaits.filter((w) => w.who === 'owner')];
    const agent = [...by('agent'), ...by('running'), ...looseWaits.filter((w) => w.who !== 'owner')];
    const recipeRuns = [...m.runs.values()].filter((r) => r.kind !== 'step');
    return versioned({
      things, owner, agent,
      counts: { things: things.length, runs: recipeRuns.length, takes: recipeRuns.reduce((n, r) => n + r.takes, 0) },
      requests: loose,
      requestThings,
      requestRuns: Object.fromEntries(m.requests.map((q) => [String(q.n), q.started ?? null])),
      damaged: recipeRuns.filter((r) => r.damaged.length || r.kind === 'unreadable').map((r) => ({ run: r.id, why: r.damaged[0] ?? 'the run does not read' })),
      approvals: approvalsOf(m),
    });
  })();
  return m.library;
}

/** One thing's history, or null when the game has no such thing. */
export function workshopThing(root: string, id: string, { env = process.env, requests = [] }: WorkshopOpts = {}): ThingHistory | null {
  const m = readModel(root, env, requests);
  const g = m.groups.find((x) => x.id === id);
  return g ? kept(m.histories, id, () => historyOf(m, g)) : null;
}

/** The id of the thing a run belongs to, or null. */
export function thingOfRun(root: string, run: string, { env = process.env, requests = [] }: WorkshopOpts = {}): string | null {
  return readModel(root, env, requests).thingOf.get(run) ?? null;
}

/** A run's name as every page says it ("Run N" of its thing): its thing's name and its number there (its lane's `n`); null for a run the game does not have. */
export function runTag(root: string, run: string, _opts: { env?: Env } = {}): { thing: string; n: number } | null {
  const p = runPlaces(root)(run);
  return p ? { thing: p.name, n: p.n } : null;
}

/** A run's place: its thing's id and name, and its number there (runTag). */
export type RunPlace = { thing: string; name: string; n: number };
/**
 * What a run's name needs, read without the rest of the game's model (no wait read, no file hashed but those a thing's
 * name can follow): every run's summary, the moves log, the records and the files made by hand, and the things they
 * make; kept while their stamps hold.
 */
type Places = { root: string; key: string; runs: Map<string, RunDigest>; moves: MoveEntry[]; records: Model['records']; hand: Model['hand']; groups: ThingGroup[]; thingOf: Map<string, string> };
let placesKept: Places | null = null;

function readPlaces(root: string): Places {
  const { runs, stamps } = readDigests(root);
  const { moves, stamp: movesStamp } = movesNow(root);
  const { provenanceDir, scratchAssetsMetaDir, imagesMetaDir } = projectPaths(root);
  const key = [...stamps, movesStamp, treeStamp(provenanceDir), treeStamp(scratchAssetsMetaDir), treeStamp(imagesMetaDir)].join('\n');
  if (placesKept && placesKept.root === root && placesKept.key === key) return placesKept;
  const { records, hand } = recordsAndHand(root, runs);
  const groups = groupThings([...runs.values()], [...hand.values()], moves);
  const thingOf = new Map<string, string>();
  for (const g of groups) for (const id of g.runs) thingOf.set(id, g.id);
  placesKept = { root, key, runs, moves, records, hand, groups, thingOf };
  return placesKept;
}

/**
 * The place of each run asked (runTag, Home's rows), the game read once for all of them: a caller that names one run reads
 * neither the waits nor the files of the whole game. A thing's name is its head's (headNow), on the files its runs shipped.
 */
export function runPlaces(projectRoot: string): (run: string) => RunPlace | null {
  const root = path.resolve(projectRoot);
  const p = readPlaces(root);
  const names = new Map<string, string>();
  return (run) => {
    const id = p.thingOf.get(run);
    const g = id !== undefined ? p.groups.find((x) => x.id === id) : undefined;
    if (!g) return null;
    const name = names.get(g.id) ?? headNow(placesModel(root, p, g), g).name;
    names.set(g.id, name);
    return { thing: g.id, name, n: g.runs.indexOf(run) + 1 };
  };
}

/** The model a thing's head reads (headNow), with the files its runs shipped read now and nothing else of the game's state. */
function placesModel(root: string, p: Places, g: ThingGroup): Model {
  const files = new Map<string, FileNow>();
  for (const id of g.runs) {
    for (const s of p.runs.get(id)?.shipped ?? []) {
      const at = placeOf(p.moves, s).path;
      files.set(pathKey(at), fileNow(root, at));
    }
  }
  return { key: p.key, root, runs: p.runs, groups: p.groups, thingOf: p.thingOf, hand: p.hand, records: p.records, fileThere: new Map(), files, moves: p.moves, asks: new Map(), heads: new Map(), cans: new Map(), homeWaits: [], undecided: new Set(), held: new Set(), requests: [], library: null, histories: new Map(), compares: new Map(), personal: null, disk: new Map() };
}

// ------------------------------------------------------------------------------------------------- a run's dock

/**
 * An option on a rail as a run has it: its name, its label (the recipe's, else its step type's summary in a few words),
 * its value in force and where that comes from, and its type as the step type declares it (a size, a choice of `values`,
 * a number, a word: what a page's control for it takes), null when the step type does not declare the option.
 * `used`: the value the step's newest finished attempt ran with (what its command resolved, else what it was started
 * with), so a value the run did not set still shows what was in force: the command's own default as it applied it
 * (a step type's contract declares none); null before an attempt finished, or where the command left it unset.
 * What the contract declares for a page: its `unit`, the `default` its command uses when none is given (a value, or
 * `auto` with a short `note`), a `hint` and a number's range (`min`, `max`); each null where it declares none. `was`:
 * the value its parent ran with (in force, else used) where this run's differs, for a fork; else null. `preset`: the
 * preset's name where the preset set it (`by` preset), else null.
 */
export type RailValue = {
  option: string; label: string; value: string | null; by: 'run' | 'preset' | 'recipe' | 'default'; type: string | null; values: string[] | null; used: string | null;
  unit: string | null; default: string | null; note: string | null; hint: string | null; min: number | null; max: number | null; was: string | null; preset: string | null;
};
/**
 * A recipe input a step reads, as its rail row shows it (a redo there can change it): its name, type, the value the
 * run was made with as text, a choice's values, its unit (a size's px), and its parent's value where it differs (`was`).
 * Only an input a request carries as text and a step's option can take: a size, a number or a choice. `from`: the step a
 * redo that changes it starts at, the first step of the run that runs on it as a value (forks.mts inputUse: a fork
 * reuses every step before it, and a reused step that runs on the input refuses the change); null where none does.
 */
export type RailInput = { name: string; label: string; type: string; value: string | null; values: string[] | null; unit: string | null; min: number | null; max: number | null; was: string | null; from: string | null };
/**
 * One run, opened: its status as `recipe status --json` has it (without files: a page names a take by its key), its
 * steps with their attempts, the two rails of each step with the values in force, what it waits on, the requests about
 * it and the owner's note of the one that asked for it, the Home reviews that answer it, and whose paid accounts it
 * uses (names, never a figure).
 */
export type DockView = {
  run: string; thing: string | null;
  /** The name this run was given, when it is not its thing's (the thing keeps its oldest run's). */
  subject: string | null;
  status: Omit<RunStatusData, 'lock' | 'candidates' | 'agent'> & {
    /** What failed where the run waits: the check that failed under the result that waits for approval, or the failed step's error. */
    failed: Failed | null;
    worker: { held: boolean; stopped: boolean; ageSec: number | null };
    candidates: string[];
    agent: { step: string; title: string; attempt: number; outputs: string[]; takes: number | null; kept: number; owed: number | null; refused: string | null; left: number; max: number } | null;
  } | null;
  /**
   * Each step, with where a new run would start to go on from one of its takes (`continue`: the step after it that reads
   * it or the pick among its takes, and that step's input the take is brought for; null for a step whose takes nothing
   * reads, and for a pick).
   */
  steps: Array<{ id: string; stage: string; title: string; kind: string | null; stepType: string | null; variant: string | null; paid: boolean; cost?: CostState; state: StepStateName; skipped: Skip | null; madeIn: string | null; attempts: AttemptLite[]; takes: number; current: string | null; continue: { step: string; input: string } | null; can: StepCan;
    /** Direct dependencies after resolving the run's ports, and the recipe input names used by the step. */
    reads: string[]; inputs: string[];
    /** A pick this run made without asking (its source made one take), or the step whose one take it picked: the way makes one. */
    alone: boolean }>;
  /** The names its stages are shown by, by stage word (stageTitlesOf: only those with one; any other shows its word). */
  stageTitles: Record<string, string>;
  /** A run again of it would be taken now: a whole run (from its first step, nothing brought, no fork) whose inputs a request carries. */
  again: boolean;
  /** The new run of its recipe the dock offers, where the store would take it now; null where none would be. */
  newRun: NewRunAsk | null;
  /** The recipe input that holds the brief (its first required text input, as a run's brief is read); null where it has none. */
  briefInput: string | null;
  /** File inputs can be read by several stages and are not editable on a step's rails. */
  inputFiles: Record<string, string>;
  /** What it was entered with (a fork's is null: its lane names its parent): a continue's take (`run`, `n`, `take`, `thing`) or a brought file (`path`, `thing`, and `run`, `n` when a run of this game shipped it); null for a run that brought nothing. */
  from: BroughtFrom | null;
  /** Each step's two rails with the values in force, and the recipe inputs it reads that a redo there can change (`inputs`). */
  rails: Array<{ step: string; basic: RailValue[]; advanced: RailValue[]; inputs: RailInput[] }>;
  /**
   * What the run was made with, as its summary says it: its brief, its size (and its parent's where a fork changed it),
   * its look words, its preset, and whether a step of it can spend (`paid`); how it made the art (`way`, wayOf), whether
   * it is over, and the paid services its own steps called (`spent`).
   */
  facts: { brief: string | null; action?: string; size: string | null; sizeWas: string | null; look: string | null; preset: string | null; paid: boolean; cost: PlanCost | null; labels: { size: string; look: string }; sizeUnit: string | null; way: string | null; over: boolean; spent: string[] };
  standing: Standing; waits: WaitItem[];
  requests: WorkshopRequest[];
  /** The owner's note of the request that started this run. */
  asked: string | null;
  reviews: { pick: string | null; approval: string | null };
  accounts: string[]; reusedAccounts: string[];
  damaged: string[];
  /** Its results the agent or a stand-in approved (the Library's list, this run's part), each with whether the owner may set it aside now. */
  agentApprovals: ApprovalItem[];
  /** Each result's name, with the step that made it (a fork there makes it again). */
  resultSteps: Record<string, string | null>;
  /** The owner's reason for setting a result of it aside after it shipped, while that word stands; else null. */
  asideWhy: string | null;
  version: string;
};

/**
 * What the store would take now about one step of a run (requests.mts runRequestRefusal, the one rule the requests use):
 * a re-roll of it, a fork at it (a pick's too), a continue from its current take (at the step `continue` names), and a
 * continue from each take the dock shows (`takes`, by take key: its newest eight and its current one; none for a step
 * no later step reads).
 */
export type StepCan = {
  reroll: boolean; fork: boolean; continue: boolean; takes: Record<string, boolean>;
  /**
   * The steps a fork at it makes again (it, the steps its outputs lead to and the checks that did not pass), in recipe
   * order, by the store's own plan (forks.mts planFork); every other step is kept. Null where no fork would be taken.
   */
  remake: string[] | null;
};

/**
 * The new run the dock offers, as the request sheet sends it (`fields`) with the inputs it fills in (`inputs`, each
 * changeable): a whole run asks for that run again (`run` named: what a field leaves empty, its preset, variants and
 * changed options are carried); a run that started part way (a fork, a continue, a file brought) asks for a new run of
 * its recipe with its preset, the variants it took and the options it changed, whose fields name them.
 */
export type NewRunAsk = {
  fields: Record<string, string>; inputs: Record<string, string>;
  /** The options the run set that are not its recipe's or preset's, carried into the new run unless the sheet drops one. */
  kept: KeptOption[];
  /** Where each result the run has a path for goes in the game, and whether a file is there now (approved, it is replaced). */
  goes: Array<{ result: string; path: string; replaces: boolean }>;
};
/** An option a run set, as the request sheet carries it: `<step>.<option>`, its label and its value as text. */
export type KeptOption = { key: string; label: string; value: string };

/** The options a run set that are not its recipe's or preset's (the rails' `run` values), as a new run of it carries them. */
function keptOf(cur: RunNow): KeptOption[] {
  const out: KeptOption[] = [];
  for (const rail of railsOf(cur)) for (const rv of [...rail.basic, ...rail.advanced]) if (rv.by === 'run' && rv.value !== null) out.push({ key: `${rail.step}.${rv.option}`, label: rv.label, value: rv.value });
  return out;
}

/** Where a new run of a run goes in the game: each result's path in force in it, and whether a file is there now. */
function goesOf(root: string, cur: RunNow): NewRunAsk['goes'] {
  return cur.view.results.flatMap((r) => (r.out === null ? [] : [{ result: r.name, path: r.out, replaces: safe(() => pathHolds(root, r.out ?? '').at === 'file', false) }]));
}

/** A run's inputs a request carries, as text: none of a file or JSON (those are given in chat). */
function textInputsOf(cur: RunNow): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of cur.model.recipe.inputs) {
    if (i.type === 'file' || i.type === 'json') continue;
    const v = own(cur.header.inputs, i.name);
    const t = typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : Array.isArray(v) && v.every((x) => typeof x === 'string') ? v.join(',') : null;
    if (t !== null) out[i.name] = t;
  }
  return out;
}

/**
 * A new run of a run that started part way, as a request asks it: its recipe and preset, the variant each step it reached
 * took, and each option it ran with that is not its recipe's or preset's (the rails' `run` values).
 */
function partWayAsk(cur: RunNow, recipe: string): { fields: Record<string, string>; ask: RunRequestAsk } {
  const h = cur.header;
  const set: Record<string, string> = {};
  for (const k of keptOf(cur)) set[k.key] = k.value;
  const variants: Record<string, string> = {};
  for (const s of cur.model.recipe.steps) {
    const v = own(h.variants, s.id);
    if (s.variants?.length && v !== undefined && (!h.chosen || own(h.chosen, s.id) !== 'not-reached')) variants[s.id] = v;
  }
  const fields: Record<string, string> = { action: 'workshop-request', kind: 'run', recipe, ...(h.preset !== null ? { preset: h.preset } : {}) };
  for (const [k, v] of Object.entries(set)) fields[`set.${k}`] = v;
  for (const [k, v] of Object.entries(variants)) fields[`variant.${k}`] = v;
  // the run it is asked from, so the new run goes where this thing is in the game (requests.mts placesOf)
  fields.of = h.id;
  return { fields, ask: { kind: 'run', recipe, preset: h.preset, inputs: textInputsOf(cur), set, variants, of: h.id } };
}

/**
 * The dock's `can` per step, `again` and the new run it offers for a run, asked of the request store's own checks (with
 * the Workshop's `env`, where the person's recipes are found); kept per state of the game, of the game's recipes folder
 * and of the person's, so a dock polled with nothing changed asks nothing again.
 */
function cansOf(m: Model, r: RunDigest, cur: RunNow | null, env: Env): { steps: StepCan[]; again: boolean; newRun: NewRunAsk | null } {
  const personal = personalRecipesDir(env);
  const key = `${r.id}\u0000${treeStamp(path.join(m.root, 'pixelriver', 'recipes'))}\u0000${personal === null ? 'personal:none' : `personal:${treeStamp(personal)}`}`;
  return kept(m.cans, key, () => withPreviewHashes(() => {
    if (m.cans.size >= 32) m.cans.clear();
    if (r.kind !== 'recipe' || r.damaged.length) return { steps: r.steps.map(() => ({ reroll: false, fork: false, continue: false, takes: {}, remake: null })), again: false, newRun: null };
    // one read of the provider cards for every ask of this run (each would read them again: seconds for a 3D run)
    const operations = cardOperations({ projectRoot: m.root, env: { ...env } });
    const takes = (ask: RunRequestAsk) => safe(() => runRequestRefusal(m.root, ask, env, null, operations) === null, false);
    const steps = r.steps.map((s): StepCan => {
      const at = cur && s.takes.length ? continueAt(cur, s.id) : null;
      // a continue from each take the dock shows: the newest eight, and the current one
      const shown = at === null ? [] : [...new Set([...s.takes.slice(-8), ...s.takes.filter((x) => x.key === s.current)])];
      const each: Record<string, boolean> = {};
      for (const t of shown) each[t.key] = at !== null && takes({ kind: 'continue', take: `${t.holder}:${s.id}.${t.output}:${t.attempt}${t.index !== null ? `:${t.index}` : ''}`, step: at.step, input: at.input });
      const fork = takes({ kind: 'fork', run: r.id, step: s.id });
      return {
        reroll: takes({ kind: 'reroll', run: r.id, step: s.id }),
        fork,
        continue: s.current !== null && each[s.current] === true,
        takes: each,
        // what the fork the store takes would make again: its own plan (it reads only)
        remake: fork ? safe(() => planFork(m.root, { parent: r.id, at: s.id, env: { ...env } }).rerun, null) : null,
      };
    });
    const again = r.recipe !== null && takes({ kind: 'run', run: r.id, recipe: r.recipe.id });
    let newRun: NewRunAsk | null = null;
    if (r.recipe !== null && cur) {
      const inputs = textInputsOf(cur);
      const carried = { inputs, kept: keptOf(cur), goes: goesOf(m.root, cur) };
      if (again) newRun = { fields: { action: 'workshop-request', kind: 'run', recipe: r.recipe.id, run: r.id, ...(cur.header.preset !== null ? { preset: cur.header.preset } : {}) }, ...carried };
      else {
        const part = partWayAsk(cur, r.recipe.id);
        if (takes(part.ask)) newRun = { fields: part.fields, ...carried };
      }
    }
    return { steps, again, newRun };
  }));
}

/** The usual seconds of a step type: the median of the finished attempts of that type in the newest runs read, else its declared figure. */
function usualFrom(m: Model, skip: string): (type: string) => { seconds: number; from: 'here' | 'declared' } | null {
  return (type) => {
    const secs = [...m.runs.values()].filter((r) => r.id !== skip).slice(-200).flatMap((r) => r.timings.filter(([t]) => t === type).map(([, s]) => s)).sort((a, b) => a - b);
    if (!secs.length) {
      const declared = stepType(type)?.usualSeconds;
      return typeof declared === 'number' ? { seconds: declared, from: 'declared' } : null;
    }
    const mid = Math.floor(secs.length / 2);
    return { seconds: secs.length % 2 ? secs[mid] : (secs[mid - 1] + secs[mid]) / 2, from: 'here' };
  };
}

/** The input types a rail row of a step offers to change on a redo: those a request carries as text and a control holds. */
const RAIL_INPUT_TYPES: ReadonlySet<string> = new Set(['size', 'number', 'choice']);

/**
 * The rails of each step of a run with the values in force: the run's own (`--set`, a fork), the preset's, the recipe's,
 * or the default; what each option's contract declares for a page (its unit, default, hint, range); and, for a fork,
 * its parent's value where this run's differs (`parent`: the parent's summary). Each step also lists the recipe inputs it
 * reads (any step but a pick), that a redo changes (RailInput, with the step such a redo starts at). A step with neither
 * is left out.
 */
function railsOf(cur: RunNow, parent: RunDigest | null = null, steps: readonly StepDigest[] = []): DockView['rails'] {
  const h = cur.header;
  const presetText = h.preset ? own(h.recipe.files, `presets/${h.preset}.json`) : undefined;
  const presetSet: unknown = presetText ? safe(() => JSON.parse(presetText), null) : null;
  const set = isRecord(presetSet) && isRecord(presetSet.set) ? presetSet.set : {};
  const recipe = cur.model.recipe;
  // each input a rail row offers, at every step that reads it (a pick reads none of its own)
  const readBy = new Map<string, string[]>();
  for (const sd of steps) if (sd.kind !== 'choose') readBy.set(sd.id, sd.inputs);
  // where a redo that changes an input starts: the first step that runs on it as a value, one a fork can be at (never a
  // step skipped below the run's entry: it never ran here)
  const startOf = (name: string): string | null => recipe.steps.find((s) => {
    const b = bodyOf(s, h.variants)?.body;
    return b !== undefined && cur.model.steps.get(s.id)?.skipped !== 'entry' && inputUse(h.recipe.files, s, b, own(h.options, s.id) ?? {}, name) === 'value';
  })?.id ?? null;
  const text = (v: unknown) => (v === undefined ? null : valueOf(v));
  return recipe.steps.flatMap((s) => {
    const b = bodyOf(s, h.variants)?.body;
    const inputs: RailInput[] = recipe.inputs.filter((i) => (readBy.get(s.id) ?? []).includes(i.name) && RAIL_INPUT_TYPES.has(i.type)).map((i) => {
      const value = text(own(h.inputs, i.name));
      const before = parent ? text(own(parent.inputs, i.name)) : null;
      const face = inputFace(i);
      return { name: i.name, label: face.label, type: i.type, value, values: i.values ? [...i.values] : null, unit: face.unit || null, min: i.min ?? null, max: i.max ?? null, was: parent && before !== value ? before : null, from: startOf(i.name) };
    });
    if (!b || (!b.rail.basic.length && !b.rail.advanced.length && !inputs.length)) return [];
    const contract = b.type ? (own(h.contracts, b.type) ?? stepType(b.type)) : null;
    const inForce = own(h.options, s.id) ?? {};
    // what the newest finished attempt ran with: its resolved options, else those it started with
    const last = (cur.model.steps.get(s.id)?.attempts ?? []).filter((a) => !a.stale && a.finished !== null).at(-1);
    const ran = isRecord(last?.finished?.resolved) ? last.finished.resolved : isRecord(last?.started.options) ? last.started.options : null;
    const parentStep = parent?.steps.find((x) => x.id === s.id) ?? null;
    const row = (option: string): RailValue => {
      const labels = b.rail.labels ?? {};
      const declared = contract?.options.find((o) => o.name === option);
      // a service step's option: the card's own (its default, unit and hint)
      const op = opOptionOf(declared);
      const summary = declared?.summary ?? '';
      const label = own(labels, option) ?? (summary.split(' (')[0].trim() || option);
      const v = own(inForce, option);
      const fromPreset = own(set, `${s.id}.${option}`);
      const fromRecipe = own(b.with, option);
      const by: RailValue['by'] = v === undefined ? 'default' : fromPreset !== undefined && JSON.stringify(fromPreset) === JSON.stringify(v) ? 'preset' : fromRecipe !== undefined && JSON.stringify(fromRecipe) === JSON.stringify(v) ? 'recipe' : 'run';
      const used = ran ? valueOf(own(ran, option)) : null;
      // the parent's value as it ran: in force, else what its step used
      const before = parent ? (text(own(own(parent.options, s.id) ?? {}, option)) ?? text(own(parentStep?.used ?? {}, option))) : null;
      const now = valueOf(v) ?? used;
      const dflt = declared?.default ?? op?.default;
      const unit = declared?.unit ?? op?.unit;
      const hint = declared?.hint ?? op?.hint;
      return {
        option, label, value: valueOf(v), by, type: declared?.type ?? null, values: declared?.values ? [...declared.values] : null, used,
        unit: unit ?? null, default: dflt === undefined ? null : valueOf(dflt), note: declared?.note ?? null, hint: hint ?? null,
        min: typeof declared?.min === 'number' ? declared.min : null, max: typeof declared?.max === 'number' ? declared.max : null,
        was: parent && before !== null && before !== now ? before : null, preset: by === 'preset' ? h.preset : null,
      };
    };
    return [{ step: s.id, basic: b.rail.basic.map(row), advanced: b.rail.advanced.map(row), inputs }];
  });
}

/**
 * Where a new run goes on from a take of `step` (a request's `continue`): the first step after it, never a pick, whose
 * input reads it or a pick among its takes, and that input; null when no step reads it so.
 */
function continueAt(cur: RunNow, step: string): { step: string; input: string } | null {
  const steps = cur.model.recipe.steps;
  const at = steps.findIndex((s) => s.id === step);
  if (at < 0) return null;
  const body = (id: string) => bodyOf(steps.find((s) => s.id === id) ?? steps[at], cur.header.variants)?.body ?? null;
  if (body(step)?.kind === 'choose') return null;
  const picks = new Set(steps.filter((s) => {
    const b = body(s.id);
    return b?.kind === 'choose' && typeof b.from === 'string' && b.from.split('.')[0] === step;
  }).map((s) => s.id));
  for (const s of steps.slice(at + 1)) {
    const b = body(s.id);
    if (!b || b.kind === 'choose') continue;
    for (const [port, refs] of Object.entries(b.needs)) {
      if (refs.some((ref) => {
        const r = parseRef(ref);
        return r?.kind === 'step' && (r.step === step || picks.has(r.step));
      })) return { step: s.id, input: port };
    }
  }
  return null;
}

// made on first use, as digestMemo
let runsNow: RunMemo<RunNow | null> | null = null;
const nowMemo = () => (runsNow ??= new RunMemo<RunNow | null>());

/**
 * How a run made its art, as the recipe's presets name it (one to three words, "Painted", "Drawn"): `Brought` for a run
 * entered with a picture brought in, else its preset's title, else the title of the recipe's preset that picks every way
 * the run ran; null where none says.
 */
function wayOf(m: Model, r: RunDigest): string | null {
  if (!r.recipe) return null;
  // a run entered past its way's steps with a picture brought in made none: its art was brought (a file, or a run's
  // take); an animation entered at its master's enlarging still draws its own
  const wayRan = Object.keys(r.variants).some((k) => r.steps.some((s) => s.id === k && s.madeIn === null && s.attempts.length > 0));
  if (r.entry !== null && r.brought.length && !wayRan) return 'Brought';
  const id = r.recipe.id;
  const folder = safe(() => loadRecipe(id, { root: m.root, personal: m.personal }), null);
  if (!folder) return null;
  const titled = [...folder.presets.values()].map((p) => ({ name: p.name, title: str(field(p.json, 'title')), variants: field(p.json, 'variants') }));
  const named = r.preset !== null ? titled.find((p) => p.name === r.preset) : undefined;
  if (named) return named.title;
  const ran = Object.entries(r.variants);
  const fits = (v: unknown) => isRecord(v) && ran.length > 0 && ran.every(([k, x]) => v[k] === x);
  return titled.find((p) => p.title !== null && fits(p.variants))?.title ?? null;
}

/** A run opened in the dock, or null when the game has no such run. */
export function workshopDock(projectRoot: string, run: string, { env = process.env, requests = [], now = Date.now() }: WorkshopOpts & { now?: number } = {}): DockView | null {
  const root = path.resolve(projectRoot);
  const m = readModel(root, env, requests);
  const r = m.runs.get(run);
  if (!r) return null;
  const g = m.groups.find((x) => x.runs.includes(run));
  const s = r.committed ? committedStamp(root, run) : runStamp(root, run);
  const cur = r.kind === 'recipe' ? (nowMemo().had(root, run, s, '')?.value ?? nowMemo().set(root, run, s, '', safe(() => runNow(root, run), null))) : null;
  const waits = [...waitsOfRun(m, r), ...requestWaits(m.requests.filter((q) => q.run === run && q.started == null))];
  const standing = standingOf(m, r, waits);
  let status: DockView['status'] = null;
  if (cur) {
    const lock = safe(() => lockState(root, run, { ask: true }), { held: false, holder: null });
    const forks = [...m.runs.values()].filter((x) => x.parent?.run === run).map((x) => ({ run: x.id, step: x.parent?.step ?? '' })).sort((a, b) => (a.run < b.run ? -1 : 1));
    const running = runningOf(cur, now, usualFrom(m, run));
    const data = safe(() => runStatusData(root, cur, { lock, forks, running, stateOf: (id) => m.runs.get(id)?.sealed ?? (m.runs.has(id) ? 'open' : null) }), null);
    if (data) {
      const { lock: l, candidates, agent, ...rest } = data;
      // what failed where it waits: the check under the result that waits for approval, else a failed step's error
      const on = rest.computed.waitsOn;
      const failed = on?.kind === 'approval' && on.check !== null ? failedOfCheck(r.steps.find((x) => x.id === on.check)) : on?.kind === 'failed' ? failedOfStep(r.steps.find((x) => x.id === on.step)) : null;
      status = {
        ...rest,
        failed,
        worker: { held: l.held, stopped: l.stopped === true, ageSec: l.holder?.ageSec ?? null },
        candidates: candidates.map((c) => c.take),
        agent: agent ? { step: agent.step, title: agent.title, attempt: agent.attempt, outputs: agent.outputs.map((o) => o.name), takes: agent.takes, kept: agent.kept, owed: agent.owed, refused: agent.refused, left: agent.left, max: agent.max } : null,
      };
    }
  }
  const qs = m.requests.filter((q) => q.run === run || q.started === run);
  const can = cansOf(m, r, cur, env);
  // what each step can spend by the readiness facts kept (spendingSteps), as the Runs list says it
  const spending = cur ? safe(() => spendingSteps(root, cur, readReadyFacts(root), { env }), null) : null;
  // the run's plan, as a dry run of it reckons it: the steps it runs of its own (a reused step was paid for in its parent)
  const ownSteps = new Set(r.steps.filter((x) => !x.madeIn).map((x) => x.id));
  const planned = spending ? planCostOf(spending.paid.filter((p) => ownSteps.has(p.step))) : null;
  const stepCost = (id: string): CostState => (spending?.steps.has(id) ? 'can-spend' : spending?.own.has(id) ? 'own-tool' : 'free');
  const parentDigest = r.parent ? (m.runs.get(r.parent.run) ?? null) : null;
  const look = own(r.inputs, 'look');
  // the size and look inputs as the request sheet names them (recipe-file.mts inputFace)
  const sizeFace = cur ? cur.model.recipe.inputs.find((i) => i.type === 'size') : undefined;
  const lookFace = cur ? cur.model.recipe.inputs.find((i) => i.name === 'look') : undefined;
  // the picks made without asking (one take to pick from), and the steps whose takes they picked among: the way makes one
  const alonePicks = r.steps.filter((x) => x.kind === 'choose' && x.pick?.by === 'only-take');
  const alone = (x: StepDigest) => alonePicks.includes(x) || alonePicks.some((p) => p.reads.includes(x.id));
  // A brought file or a skipped step's pass-through changes the source. A reused step no longer binds its ports here.
  const readsOf = (x: StepDigest) => {
    const step = cur?.model.steps.get(x.id);
    return step && !step.reused ? [...step.reads] : x.reads;
  };
  const view = {
    run, thing: g?.id ?? null, status,
    subject: r.subject !== null && g && headOf(m, g).name !== r.subject ? r.subject : null,
    steps: r.steps.map((x, i) => ({ id: x.id, stage: x.stage, title: x.title, kind: x.kind, stepType: x.stepType, variant: x.variant, reads: readsOf(x), inputs: x.inputs, paid: spending ? spending.steps.has(x.id) : x.paid, ...(spending ? { cost: stepCost(x.id) } : {}), state: x.state, skipped: x.skipped, madeIn: x.madeIn, attempts: x.attempts, takes: x.takes.length, current: x.current, continue: cur && x.takes.length ? continueAt(cur, x.id) : null, can: can.steps[i], alone: alone(x) })),
    stageTitles: stageTitlesOf(m, [r]),
    again: can.again,
    newRun: can.newRun,
    // the brief dock sends a new run with this input changed
    briefInput: cur?.model.recipe.inputs.find((i) => i.type === 'text' && !i.optional)?.name ?? null,
    inputFiles: Object.fromEntries(Object.entries(r.inputs).flatMap(([name, v]) =>
      isRecord(v) && typeof v.hash === 'string' && typeof v.file === 'string' ? [[name, v.file]] : [])),
    // a fork says its parent (its lane's), though it carries its parent's brought file on
    from: r.parent === null && r.brought.length ? sourceOf(m, r, r.brought[0]) : null,
    rails: cur ? railsOf(cur, parentDigest, r.steps) : [],
    facts: {
      brief: r.brief, size: r.size, sizeWas: parentDigest && parentDigest.size !== r.size ? parentDigest.size : null,
      ...(typeof r.inputs.action === 'string' ? { action: r.inputs.action } : {}),
      look: typeof look === 'string' && look.trim() ? look.trim() : null, preset: r.preset,
      presetTitle: presetTitleOf(m, r),
      paid: planned ? planned.cost === 'can-spend' : r.steps.some((x) => x.paid && !x.madeIn && x.state !== 'skipped'),
      // the plan's cost in the words every place says it (spend.mts planCostOf); null where the run does not read now
      cost: planned,
      labels: { size: sizeFace ? inputFace(sizeFace).label : 'Size', look: lookFace ? inputFace(lookFace).label : 'Look' },
      sizeUnit: sizeFace ? inputFace(sizeFace).unit || null : 'px',
      way: wayOf(m, r),
      // a run that is over says what it spent (the paid services its own steps called), never what it can still spend
      over: r.sealed !== null || r.committed || r.cancelled !== null,
      spent: [...r.accounts],
    },
    standing, waits, requests: qs,
    asked: qs.find((q) => q.started === run)?.note ?? null,
    reviews: { pick: waits.find((w) => w.what === 'pick' && w.review)?.review ?? null, approval: waits.find((w) => w.what === 'approval' && w.review)?.review ?? null },
    accounts: r.accounts, reusedAccounts: r.reusedAccounts, damaged: r.damaged,
    agentApprovals: approvalItemsOf(m, r, liveCandidateRuns(root)),
    resultSteps: Object.fromEntries(r.results.map((x) => [x.name, x.step])),
    asideWhy: standing.state === 'set aside' ? (r.setAsideLater.find((l) => !replacedAt(m, r, l.result))?.why ?? null) : null,
  };
  return versioned(view);
}

// ------------------------------------------------------------------------------------------------- compare

/**
 * One stage down a thing's runs: each run's current take of that stage (its picture, what it measured) and its size in
 * the game, the game's scale (from its newest capture, `known` false when it has none), and only the options, variants,
 * inputs and presets that differ between the runs (each value in the runs' order: an option a run left unset is what its
 * step ran with there, marked in `defaults`; with the unit its step type declares), and those the same in every run (`same`:
 * each option some run sets, each input, the preset).
 */
export type CompareView = {
  thing: string; stage: string;
  /** The names its stages are shown by, by stage word (stageTitlesOf: only those with one; any other shows its word). */
  stageTitles: Record<string, string>;
  scale: { k: number; known: boolean };
  runs: Array<{ run: string; n: number; take: TakeCell | null; game: { w: number; h: number } | null }>;
  differs: Array<{ what: 'option' | 'variant' | 'input' | 'preset'; step: string | null; name: string; values: Array<string | null>; unit: string | null; defaults: boolean[] }>;
  same: Array<{ what: 'option' | 'input' | 'preset'; step: string | null; name: string; value: string | null; unit: string | null }>;
  version: string;
};

export function workshopCompare(projectRoot: string, id: string, stage: string, { env = process.env, requests = [] }: WorkshopOpts = {}): CompareView | null {
  const root = path.resolve(projectRoot);
  const m = readModel(root, env, requests);
  const g = m.groups.find((x) => x.id === id);
  if (!g) return null;
  const runs = g.runs.map((x) => m.runs.get(x)).filter((r): r is RunDigest => r !== undefined && r.kind === 'recipe');
  const words = mergeStages(runs.map(stagesOfRun));
  const at = words.indexOf(stage);
  if (at < 0) return null;
  return kept(m.compares, `${id}\u0000${stage}`, () => {
    const ground = groundOf(root);
    const shippedByHash = shippedHere(m, runs);
    // a run's current take of the stage: of its last step there that makes takes (a reused one's: kept in the run that made it)
    const takeOf = (r: RunDigest): TakeCell | null => {
      const s = r.steps.filter((x) => x.stage === stage && x.kind !== 'choose' && x.takes.length).at(-1);
      const t = s?.takes.find((x) => x.key === s.current);
      return s && t ? { ...takeCell(root, s, t, shippedByHash, shotOf(root, r)), current: true } : null;
    };
    const sizeOf = (v: string | null) => {
      const x = v ? /^([1-9]\d*)x([1-9]\d*)$/.exec(v) : null;
      return x ? { w: Number(x[1]), h: Number(x[2]) } : null;
    };
    // what differs: the options and variants of the steps at or before the stage, the inputs, the preset
    const before = new Set(runs.flatMap((r) => r.steps.filter((s) => words.indexOf(s.stage) <= at).map((s) => s.id)));
    const differs: CompareView['differs'] = [];
    const add = (what: CompareView['differs'][number]['what'], step: string | null, name: string, raw: unknown[]) => {
      const keys = raw.map((v) => JSON.stringify(v ?? null));
      const values = raw.map(valueOf);
      if (new Set(keys).size > 1) differs.push({ what, step, name, values, unit: what === 'input' && values.some((v) => v !== null && /^\d+x\d+$/.test(v)) ? 'px' : null, defaults: raw.map(() => false) });
    };
    const unitOf = (step: string, name: string) => {
      const type = runs.flatMap((r) => r.steps.filter((s) => s.id === step).map((s) => s.stepType)).find((t) => t !== null);
      return (type ? stepType(type)?.options.find((o) => o.name === name)?.unit : undefined) ?? null;
    };
    // an option a run left unset reads as what its step ran with there, marked as the default
    const usedOf = (r: RunDigest, step: string, name: string) => valueOf(own(r.steps.find((s) => s.id === step)?.used ?? {}, name));
    for (const d of optionDifferences(runs, before)) {
      const unset = d.values.map((v) => d.what === 'option' && v === undefined);
      differs.push({ what: d.what, step: d.step, name: d.name, values: d.values.map((v, i) => (unset[i] ? usedOf(runs[i], d.step, d.name) : valueOf(v))), unit: d.what === 'option' ? unitOf(d.step, d.name) : null, defaults: unset });
    }
    for (const name of [...new Set(runs.flatMap((r) => Object.keys(r.inputs)))].sort()) add('input', null, name, runs.map((r) => own(r.inputs, name)));
    add('preset', null, 'preset', runs.map((r) => r.preset));
    // what is the same in every run: each option some run sets, each input, the preset
    const differ = new Set(differs.map((x) => `${x.what}\u0000${x.step ?? ''}\u0000${x.name}`));
    const same: CompareView['same'] = [];
    for (const step of [...before].sort()) {
      for (const name of [...new Set(runs.flatMap((r) => Object.keys(own(r.options, step) ?? {})))].sort()) {
        if (!differ.has(`option\u0000${step}\u0000${name}`)) same.push({ what: 'option', step, name, value: valueOf(own(own(runs[0].options, step) ?? {}, name)) ?? usedOf(runs[0], step, name), unit: unitOf(step, name) });
      }
    }
    for (const name of [...new Set(runs.flatMap((r) => Object.keys(r.inputs)))].sort()) {
      const v = valueOf(own(runs[0].inputs, name));
      if (!differ.has(`input\u0000\u0000${name}`) && v !== null) same.push({ what: 'input', step: null, name, value: v, unit: /^\d+x\d+$/.test(v) ? 'px' : null });
    }
    if (!differ.has('preset\u0000\u0000preset') && runs[0]?.preset) same.push({ what: 'preset', step: null, name: 'preset', value: runs[0].preset, unit: null });
    return versioned({
      thing: id, stage, stageTitles: stageTitlesOf(m, runs), scale: { k: ground.scale, known: ground.capture !== null },
      runs: runs.map((r) => ({ run: r.id, n: g.runs.indexOf(r.id) + 1, take: takeOf(r), game: sizeOf(r.size) })),
      differs, same,
    });
  });
}

// ------------------------------------------------------------------------------------------------- the shelf

/**
 * One recipe on the shelf: what `recipe list --json` says of it (where it was read, `source`, and the recipes of its id
 * it takes the place of, `hides`), its strip and its inputs (the stages and inputs of `recipe show --json`), and how many
 * things and runs of this game it made.
 */
export type ShelfRecipe = Record<string, unknown> & {
  id: string; source: RecipeSource; hides: HiddenSource[]; strip: unknown; inputs: unknown[]; things: number; runs: number; crosses: ShelfCross[];
  /** Its stages as a run of its own values would take them here (ShelfStage), the services its ways use, and each preset's. */
  stages: ShelfStage[]; uses: ShelfService[]; presets: ShelfPreset[];
  /** The names its stages are shown by, by stage word (`recipe show --json`'s stageTitles). */
  stageTitles: Record<string, string>;
  /** When the readiness facts its ways were judged by were looked up; null when none are kept (every way not checked). */
  checked: string | null;
  here: ShelfHere;
  /**
   * What a run of its own values can spend (spend.mts runCost, as `recipe check --dry-run` reckons it: `free`,
   * `can-spend` or `own-tool`, whether it can spend at all, the providers it pays); null when it does not check.
   */
  cost: ShelfCost | null;
  /** Where it came from: `captured` from a game's work (its title then without "(captured)"), else `written`. */
  origin: 'captured' | 'written';
};
/** What a run can spend, as every place says it (spend.mts PlanCost: its state, the providers it pays, its words). */
export type ShelfCost = PlanCost;
/**
 * A service a recipe's ways use: its id (a provider card's, `codex`, `openai`) and name, whether it is ready here, missing
 * (with the command that sets it up, when there is one) or not checked, and whether a way that uses it can spend.
 */
export type ShelfService = { service: string; name: string; state: 'ready' | 'missing' | 'unchecked'; fix: string | null; paid: boolean };
/**
 * One way a step can be done (a variant): its id, kind, the service it uses (null for PixelRiver's own and the agent's
 * with no tool), whether it can spend, ready (null: not checked) and the command that sets it up, a candidate (no live
 * run proved it yet), and whether it is the way a run takes here (only where that is known: its readiness was looked up,
 * or the preset names it).
 */
export type ShelfWay = { id: string; kind: string | null; service: string | null; name: string | null; paid: boolean; cost: CostState; ready: boolean | null; fix: string | null; candidate: boolean; here: boolean };
/**
 * One step of a stage as the shelf shows it: its id, title, kind and step type, the service it uses itself (a painting:
 * Codex or OpenAI by the facts kept), whether it can spend (by the way it takes here; with that not known, by any of its
 * ways), a candidate, optional (it runs only when its `when` holds, or for each of a list that may be empty), its ways
 * and the one taken here (null: none, or not known), the recipe it is (a `use` step: its steps under it), the options a
 * run may change (both rails, each by its label, with the unit its step type declares; the values the recipe fixes are
 * not shown). `ready` and `fix`: its own service's (a painting's), null for none.
 */
export type ShelfStep = {
  id: string; title: string; kind: string | null; type: string | null; service: string | null; name: string | null; ready: boolean | null; fix: string | null;
  paid: boolean; candidate: boolean; optional: boolean;
  /** What it can spend in the way taken here (COST_WORDS' states; `paid` is `can-spend`); not known, by its costliest way. */
  cost: CostState;
  /** It does not run in the ways taken here (a `when` on another step's way that is not taken). */
  off: boolean;
  ways: ShelfWay[]; here: string | null;
  use: { recipe: string; title: string | null; steps: ShelfStep[] } | null;
  options: Array<{ option: string; label: string; value: unknown; unit: string | null }>;
};
export type ShelfStage = { stage: string; steps: ShelfStep[] };
/** A preset: its name, where it was read, its summary, the ways it names, whether a run of it can spend, its stages and services. */
/** A preset on the shelf: its stages and services, and what a run of it asks of the person (its takes, its picks, the paid services it can use). */
export type ShelfPreset = {
  /** Options of other variants that the preset explicitly rules out, even if the chosen one is not ready. */
  excludedOptions?: string[];
  name: string; source: string; summary: string | null; variants: Record<string, string>; paid: boolean; crosses: ShelfCross[]; stages: ShelfStage[]; uses: ShelfService[];
  /**
   * Whether a run of it can start here by the readiness facts kept: every step has a way that is ready (false: a step's
   * way it names is not; null: not looked up). Create opens on a recipe's first ready preset (workshop-logic presetFirst).
   */
  ready: boolean | null;
  /**
   * What a run of it can spend, as `recipe check --dry-run --preset` reckons it (spend.mts runCost; `paid` is its
   * `paid`); null when the recipe does not check (then `paid` is its strip's step types').
   */
  cost: ShelfCost | null;
  /** Its short name (one to three words: how it makes the asset), null when the preset gives none. */
  title: string | null;
  takes: number | null; picks: number | null; services: string[];
};
/**
 * What a recipe made in this game: its things, those the game loads now, up to three pictures of them (the game's first,
 * newest first; a mesh's is its shot, `mesh` with none), the newest picture the game loads (null: none), how many waits
 * on the owner its things have, the open requests for a new run of it (newest first), and its newest run's time.
 */
export type ShelfHere = { things: number; inGame: number; pictures: Array<{ src: string | null; mesh: boolean }>; example: string | null; yours: number; asked: number[]; last: string | null };
const SOURCES: readonly string[] = ['shipped', 'game', 'personal', 'folder'] satisfies RecipeSource[];
const isSource = (v: unknown): v is RecipeSource => typeof v === 'string' && SOURCES.includes(v);
const isHidden = (v: unknown): v is HiddenSource => v === 'personal' || v === 'shipped';
/**
 * A default that crosses the money line (recipes/variants.mts Cross: by what was ready, the step runs a variant that can
 * spend where the first listed spends nothing, or the reverse), with its sentence for a tip.
 */
export type ShelfCross = { step: string; variant: string; first: string; spends: boolean; long: string };

/** The crosses `recipe show --json` gives under `readiness` (read from the facts kept), each with its sentence. */
function crossesShown(shown: unknown): ShelfCross[] {
  const list: unknown = isRecord(shown) && isRecord(shown.readiness) ? shown.readiness.crosses : null;
  if (!Array.isArray(list)) return [];
  return list.flatMap((x: unknown) => {
    if (!isRecord(x) || typeof x.step !== 'string' || typeof x.variant !== 'string' || typeof x.first !== 'string' || typeof x.spends !== 'boolean') return [];
    const c = { step: x.step, variant: x.variant, first: x.first, spends: x.spends };
    return [{ ...c, long: crossWords(c) }];
  });
}
export type ShelfView = { recipes: ShelfRecipe[]; problems: unknown; version: string };

/**
 * Whether a painting step, as `recipe show --json` gives it, goes to Codex (which spends no money): its `provider`
 * option, else the project's (`project`), else where a painting that names none goes by the facts kept (`unnamed`).
 * Never an edit (a reference image a run always sends goes to OpenAI), nor a provider bound to an input.
 */
export function codexPaints(step: Readonly<Record<string, unknown>>, inputs: unknown, project: UnnamedImage, unnamed: UnnamedImage): boolean {
  if (step.type !== 'image') return false;
  const rails = isRecord(step.rails) ? step.rails : {};
  const rows = [rails.basic, rails.advanced, step.fixed].flatMap((l) => (Array.isArray(l) ? l.filter(isRecord) : []));
  const value = rows.find((o) => o.option === 'provider')?.value;
  if (value !== undefined && value !== null && (typeof value !== 'string' || value.startsWith('$'))) return false;
  const needs: Record<string, string[]> = {};
  for (const [port, refs] of Object.entries(isRecord(step.needs) ? step.needs : {})) if (Array.isArray(refs)) needs[port] = refs.filter((r) => typeof r === 'string');
  const given = Array.isArray(inputs) ? inputs.filter(isRecord).flatMap((i) => (typeof i.name === 'string' ? [{ name: i.name, optional: i.optional === true }] : [])) : [];
  if (imageRef(needs, { inputs: given }).kind === 'edit') return false;
  const to = typeof value === 'string' ? value : (project ?? unnamed);
  return to === 'codex' || to === 'codex-unpaid';
}

/**
 * The variant each step runs under a preset, as `recipe show --json` gives it (the steps of a recipe it uses too); a step
 * none of whose variants is ready here is held to its preset's (`presetVariants`), as a request holds it.
 */
function shownVariants(shown: unknown, presetVariants: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = { ...presetVariants };
  const walk = (steps: unknown) => {
    for (const s of Array.isArray(steps) ? steps.filter(isRecord) : []) {
      if (typeof s.id === 'string' && typeof s.variant === 'string') out[s.id] = s.variant;
      if (isRecord(s.use)) walk(s.use.steps);
    }
  };
  for (const g of isRecord(shown) && Array.isArray(shown.stages) ? shown.stages.filter(isRecord) : []) walk(g.steps);
  return out;
}

/** The takes a choose step's source makes in these variants (commands/recipe.mts sourceTakes: null when not known). */
type SourceTakes = (recipe: Recipe, from: string, variants: Readonly<Record<string, string>>) => number | null;

/**
 * What a run with a preset asks of the person along the way, from the recipe's steps in the variants in force: the takes
 * its own first pick picks from (`takes`: 1 for a drawing in code, 3 for a painting of three; null with no pick or where
 * not known), and how many picks wait for the person (`picks`: those whose source makes more than one take, or a number
 * not known; a pick of one take is made without asking), a recipe it uses counted in (`expanded`). A step a `when` on
 * another step's variant turns off is not counted.
 */
export function presetAsks(written: Recipe, expanded: Recipe, variants: Readonly<Record<string, string>>, sourceTakes: SourceTakes): { takes: number | null; picks: number } {
  const picksOf = (recipe: Recipe) => {
    const off = new Set(recipe.steps.filter((s) => s.when !== null && 'runs' in s.when && own(variants, s.when.runs) !== undefined && !s.when.as.includes(own(variants, s.when.runs) ?? '')).map((s) => s.id));
    return recipe.steps.flatMap((s) => {
      const b = bodyOf(s, variants)?.body;
      // a pick of a step that does not run does not run either
      return b && b.kind === 'choose' && b.from !== null && !off.has(s.id) && !off.has(b.from.split('.')[0]) ? [sourceTakes(recipe, b.from, variants)] : [];
    });
  };
  const mine = picksOf(written);
  return { takes: mine.length ? mine[0] : null, picks: picksOf(expanded).filter((n) => n !== 1).length };
}

/** The services a strip's paid steps use, by name (an image painting OpenAI's, a service step its provider's), in order. */
function paidServices(stages: unknown): string[] {
  const names: string[] = [];
  const add = (s: Record<string, unknown>) => {
    if (s.paid !== true || typeof s.type !== 'string') return;
    const name = s.type === 'image' ? providerName('openai') : s.type.includes(':') ? providerName(s.type.split(/[.:]/)[0]) : null;
    if (name !== null && !names.includes(name)) names.push(name);
  };
  for (const g of Array.isArray(stages) ? stages.filter(isRecord) : []) {
    for (const s of Array.isArray(g.steps) ? g.steps.filter(isRecord) : []) {
      add(s);
      if (isRecord(s.use) && Array.isArray(s.use.steps)) s.use.steps.filter(isRecord).forEach(add);
    }
  }
  return names;
}

let shelf: { key: string; view: ShelfView } | null = null;

/**
 * The shelf: every recipe a run could use, as `recipe list --json` and `recipe show <id> --json` give them (one
 * computation for the command and the page; "proven" verifies the runs it counts, so the shelf is kept until a run, a
 * record or a recipe changes), with how many things and runs of this game each made.
 */
export async function workshopShelf(projectRoot: string, { env = process.env, requests = [] }: WorkshopOpts = {}): Promise<ShelfView> {
  const root = path.resolve(projectRoot);
  const m = readModel(root, env, requests);
  // the variants in force come from the readiness facts kept (recipes/variants.mts): read, never looked up here; the
  // person's recipes are read from their home (none in a test run that names no home), so a change there shows too
  const personal = personalRecipesDir(env);
  // the requests handed in too: a request for a new run of a recipe shows on its card
  const key = [m.key, treeStamp(path.join(root, 'pixelriver', 'recipes')), readyStamp(root, env),
    personal === null ? 'personal:none' : `personal:${treeStamp(personal)}`, JSON.stringify(m.requests)].join('\n');
  if (shelf && shelf.key === key) return shelf.view;
  const { run, sourceTakes } = await import('../commands/recipe.mts');
  const quiet = { write: () => true };

  // a painting that names no provider goes where the facts kept say (Codex spends no money), as a request is priced
  const facts = readReadyFacts(root);
  let project: UnnamedImage;
  try {
    const named = gameImageProvider(root, { env: { ...env } });
    project = named === 'openai' || named === 'codex' ? named : undefined;
  } catch {
    project = undefined;
  }
  const { unnamed, codexKey } = paintKept(root, facts, env);
  if (unnamed === 'account') project ??= 'codex';
  /** Where a painting goes by the facts kept (codexPaints), and whether that service is ready (null: not looked up). */
  const painting = (step: Readonly<Record<string, unknown>>, inputs: unknown): ShelfPainting => {
    const codex = codexPaints({ ...step, type: 'image' }, inputs, project, unnamed);
    const ready = facts.image === null ? null : codex ? facts.image.codex : facts.image.openai;
    return codex ? { service: 'codex', ready } : { service: 'openai', ready };
  };
  /**
   * Each step of a strip as it can spend: only a painting its own options or the project send to Codex spends nothing
   * (a step of a recipe it uses too); one that goes to Codex only for want of an OpenAI key here can spend once a key
   * is added (spend.mts stepCanSpend), so it stays paid.
   */
  const freeIfCodex = (s: unknown, inputs: unknown): unknown => (isRecord(s) && s.paid === true && codexPaints(s, inputs, project, undefined) ? { ...s, paid: false } : s);
  const operations = cardOperations({ projectRoot: root, env: { ...env } });
  // each recipe's show reads the provider cards these operations read once
  const ask = async (argv: string[], flags: Record<string, string> = {}) => (await run({ argv, flags: { json: true, ...flags }, cwd: root, json: true, stdout: quiet, stderr: quiet, env: { ...env }, readiness: 'cached', operations })).data;
  // the provider cards an agent step's tool is priced by, read once for the whole shelf
  let cards: ReturnType<typeof loadCards> | undefined;
  const cardsRead = () => (cards ??= loadCards({ home: pixelriverHome({ ...env }), projectRoot: root }));
  const costOf = (recipe: Recipe, preset: Preset | null, variants: Readonly<Record<string, string>>) => recipeCost(root, recipe, preset, variants, { facts, env, operations, cardsRead });
  const byFacts = (stages: unknown, inputs: unknown) => (Array.isArray(stages) ? stages.map((g) => (isRecord(g) && Array.isArray(g.steps) ? {
    ...g,
    steps: g.steps.map((s) => {
      const own = freeIfCodex(s, inputs);
      return isRecord(own) && isRecord(own.use) && Array.isArray(own.use.steps) ? { ...own, use: { ...own.use, steps: own.use.steps.map((x) => freeIfCodex(x, inputs)) } } : own;
    }),
  } : g)) : stages);
  const listed: unknown = await ask(['list']);
  const rows = isRecord(listed) && Array.isArray(listed.recipes) ? listed.recipes.filter(isRecord) : [];
  const library = workshopLibrary(root, { env, requests });
  const recipes: ShelfRecipe[] = [];
  for (const row of rows) {
    const id = str(row.id);
    const source = row.source;
    if (!id || !isSource(source)) continue;
    const hides = Array.isArray(row.hides) ? row.hides.filter(isHidden) : [];
    const shown: unknown = await ask(['show', id]).catch(() => null);
    const things = m.groups.filter((g) => g.runs.some((x) => m.runs.get(x)?.recipe?.id === id)).length;
    const ofRecipe = [...m.runs.values()].filter((r) => r.recipe?.id === id);
    const { dir: _dir, ...plain } = row;
    const stagesOf = (v: unknown, pinned: Readonly<Record<string, string>>) => (isRecord(v) ? shelfStages(byFacts(v.stages, v.inputs), (s) => painting(s, v.inputs), pinned) : []);
    const stagesRaw = stagesOf(shown, {});
    // each preset: its summary, the ways it names, its stages and services, and whether a run of it can spend
    const summaries = isRecord(shown) && Array.isArray(shown.presets) ? shown.presets.filter(isRecord) : [];
    const presets: ShelfPreset[] = [];
    // the recipe as a run reads it, for what each preset asks of the person (its takes and picks); none when it does not check
    const folder = safe(() => loadRecipe(id, { root, personal }), null);
    const read = folder ? safe(() => checkRecipe(folder, { find: (x) => loadRecipe(x, { root, personal }), operations }), null) : null;
    const written = read?.ok ? read.recipe : null;
    // the recipe as a run of it pins it (a used recipe's steps written in), as the dry run prices it
    const priced = written ? (read?.expansion?.recipe ?? written) : null;
    /** What a run of it can spend with a preset (its variants in force as `recipe show` gave them), or with its own values; null when it does not check. */
    const costWith = (preset: Preset | null, shownIt: unknown): ShelfCost | null =>
      priced ? safe(() => costOf(priced, preset, shownVariants(shownIt, preset?.variants ?? {})), null) : null;
    for (const p of Array.isArray(row.presets) ? row.presets.filter(isRecord) : []) {
      const name = str(p.name);
      if (!name) continue;
      const withIt: unknown = await ask(['show', id], { preset: name }).catch(() => null);
      const said = summaries.find((x) => x.name === name);
      const variants: Record<string, string> = {};
      for (const [k, x] of Object.entries(isRecord(said?.variants) ? said.variants : {})) if (typeof x === 'string') variants[k] = x;
      const psRaw = stagesOf(withIt, variants);
      // the request sheet's line for the preset: the takes it makes, the picks it asks for, what it can spend with
      const preset = read?.presets.find((x) => x.name === name) ?? null;
      const asks = written ? safe(() => presetAsks(written, read?.expansion?.recipe ?? written, shownVariants(withIt, preset?.variants ?? {}), sourceTakes), null) : null;
      // what it can spend: the dry run's reckoning; a recipe that does not check (it cannot run) by its strip's step types
      const cost = costWith(preset, withIt);
      const ps = stagesCosted(psRaw, cost);
      // A missing service can leave the visible rail empty. Use the checked recipe, including nested steps.
      // Only a fixed variant can rule out a sibling's option. Keep shared options and automatic choices.
      const excluded = new Set<string>();
      if (priced && preset) for (const step of priced.steps) {
        const fixed = step.variants?.find(v => v.id === own(preset.variants, step.id));
        if (!fixed) continue;
        const kept = new Set([...fixed.rail.basic, ...fixed.rail.advanced]);
        for (const v of step.variants ?? []) for (const option of [...v.rail.basic, ...v.rail.advanced]) {
          if (!kept.has(option)) excluded.add(step.id + '.' + option);
        }
      }
      presets.push({
        ...(excluded.size ? { excludedOptions: [...excluded] } : {}),
        name, source: str(p.source) ?? 'shipped', title: str(said?.title) ?? null, summary: str(said?.summary) ?? null, variants, paid: cost ? cost.cost === 'can-spend' : stagesPay(ps), cost, ready: readyOf(withIt), crosses: crossesShown(withIt), stages: ps, uses: shelfUses(ps),
        takes: asks ? asks.takes : null, picks: asks ? asks.picks : null, services: cost ? cost.names : isRecord(withIt) ? paidServices(byFacts(withIt.stages, withIt.inputs)) : [],
      });
    }
    const checked = isRecord(shown) && isRecord(shown.readiness) ? str(shown.readiness.checked) : null;
    const cost = costWith(null, shown);
    const stages = stagesCosted(stagesRaw, cost);
    // a size input's bound where a step holds it to one (`max`, WxH): the create form refuses a larger size as the run would
    const inputs = isRecord(shown) && Array.isArray(shown.inputs) ? shown.inputs.map((i: unknown) => {
      const most = priced && isRecord(i) && i.type === 'size' && typeof i.name === 'string' ? sizeInputMost(priced, i.name, { operations }) : null;
      return most && isRecord(i) ? { ...i, max: most } : i;
    }) : [];
    recipes.push({
      ...plain, ...shelfTitle(plain.title, folder !== null && isRecord(folder.json) && isRecord(folder.json.captured)), id, source, hides, presets, stages, uses: shelfUses(stages), checked, cost,
      stageTitles: isRecord(shown) && isRecord(shown.stageTitles) ? Object.fromEntries(Object.entries(shown.stageTitles).filter((e): e is [string, string] => typeof e[1] === 'string')) : {},
      strip: isRecord(shown) ? (byFacts(shown.stages, shown.inputs) ?? null) : null, inputs,
      things, runs: ofRecipe.length, crosses: crossesShown(shown),
      here: hereOf(library, id, ofRecipe.map((r) => r.id), m.requests, ofRecipe.map((r) => r.createdAt ?? '').sort().at(-1) || null),
    });
  }
  const view = versioned({ recipes, problems: isRecord(listed) ? (listed.problems ?? []) : [] });
  shelf = { key, view };
  return view;
}

/**
 * A recipe's title on the shelf and where it came from (`origin`): a recipe captured from a game's work is `captured`,
 * its title without the "(captured)" its capture wrote; any other is `written`, its title as it is.
 */
function shelfTitle(title: unknown, captured: boolean): { title?: string; origin: 'captured' | 'written' } {
  if (!captured) return { origin: 'written' };
  return { origin: 'captured', ...(typeof title === 'string' ? { title: title.replace(/\s*\(captured\)\s*$/i, '') } : {}) };
}

/**
 * What a run of `recipe` (as a run pins it: a used recipe's steps written in) can spend with `preset` in `variants`,
 * reckoned as `recipe check --dry-run` reckons it (spend.mts: priceSteps over its paid steps, then agent work whose tool
 * can spend, runCost), the readiness facts kept standing in for the look-up a dry run makes (a painting that names no
 * provider goes where they say, unless the project names one), with the providers it pays by name. Nothing is looked up
 * or read beyond the provider cards.
 */
export function recipeCost(root: string, recipe: Recipe, preset: Preset | null, variants: Readonly<Record<string, string>>, { facts, env, operations, cardsRead }: { facts: ReadyFacts; env: Env; operations: OperationLookup; cardsRead?: () => ReturnType<typeof loadCards> }): ShelfCost {
  const contracts = { operations };
  const { options } = optionsInForce(recipe, preset, variants);
  const priced = priceSteps(root, paidSteps(recipe, { variants, options, contracts }), recipe, { variants, options, cards: () => null, ...paintKept(root, facts, env), contracts });
  return planCostOf([...priced, ...toolSteps(root, recipe, { variants, inputs: {}, env, ...(cardsRead ? { cardsRead } : {}) })]);
}

/** Where a painting goes, and whether that service is ready here (null: not looked up). */
export type ShelfPainting = { service: 'codex' | 'openai'; ready: boolean | null };
/** What sets up a service a painting goes to, when it is missing. */
const PAINTING_FIX: Readonly<Record<ShelfPainting['service'], string | null>> = { openai: 'pixelriver keys add openai', codex: null };
/** The service a variant row uses: a service step's provider card, an agent's host tool (`blender.mcp`: `blender`); else null. */
const serviceOfRow = (v: Readonly<Record<string, unknown>>): string | null => {
  const t = v.kind === 'service' ? str(v.type) : v.kind === 'agent' ? str(v.tool) : null;
  return t && t.includes('.') ? t.slice(0, t.indexOf('.')) : null;
};

/**
 * The stages of `recipe show --json` (after the facts kept freed its Codex paintings) as the shelf shows them (ShelfStage):
 * each step's ways, the one taken here only where it is known (the preset names it, `pinned`, even where it is not
 * ready; or its readiness was looked up), whether it can spend (by that way; not known, by any way), the service a
 * painting goes to (`painting`), and the steps that do not run in the ways taken here (`off`: a `when` on another
 * step's way that is not taken).
 */
export function shelfStages(stages: unknown, painting: (step: Readonly<Record<string, unknown>>) => ShelfPainting, pinned: Readonly<Record<string, string>> = {}): ShelfStage[] {
  const stepOf = (s: Readonly<Record<string, unknown>>): ShelfStep => {
    const rows = Array.isArray(s.variants) ? s.variants.filter(isRecord) : [];
    const why = str(s.why);
    const named = why === 'preset' || why === 'asked';
    const pin = typeof s.id === 'string' && Object.hasOwn(pinned, s.id) ? pinned[s.id] : null;
    // a painting: the step's own body, or a way of it (one not in force by what it reads alone: an edit goes to OpenAI)
    const paint = (row: Readonly<Record<string, unknown>> | null) => (row === null ? (s.type === 'image' ? painting(s) : null) : row.type !== 'image' ? null : painting(row.chosen === true ? s : { type: 'image', needs: row.needs }));
    const ways: ShelfWay[] = rows.flatMap((v): ShelfWay[] => {
      const id = str(v.id);
      if (!id) return [];
      const p = paint(v);
      const lacks = isRecord(v.lacks) ? v.lacks : null;
      const ready = p ? p.ready : typeof v.ready === 'boolean' ? v.ready : null;
      const service = p ? p.service : serviceOfRow(v);
      // a painting way in force spends as the step does (Codex frees it); another way as its step type can
      // a painting way: Codex paints with the agent's own tool (own tool), OpenAI makes a paid call; another as its type can
      const cost: CostState = p ? (p.service === 'codex' ? 'own-tool' : v.paid === true || (v.chosen === true && s.paid === true) ? 'can-spend' : 'free') : v.paid === true ? 'can-spend' : 'free';
      return [{ id, kind: str(v.kind), service, name: service ? providerName(service) : null, paid: cost === 'can-spend', cost, ready, fix: ready === false ? (p ? PAINTING_FIX[p.service] : str(lacks?.fix)) : null, candidate: v.candidate === true, here: pin !== null ? pin === id : v.chosen === true && (named || ready !== null) }];
    });
    const here = ways.find((w) => w.here)?.id ?? null;
    const own = rows.length ? null : paint(null);
    const use = isRecord(s.use) ? s.use : null;
    // the options a run may change, as the dock names them: the rail's label, the unit its step type declares
    const declared = typeof s.type === 'string' ? stepType(s.type) : undefined;
    const rail = (list: unknown) => (Array.isArray(list) ? list.filter(isRecord).flatMap((o) => (typeof o.option === 'string' ? [{ option: o.option, label: str(o.words) ?? o.option, value: o.value, unit: declared?.options.find((x) => x.name === o.option)?.unit ?? null }] : [])) : []);
    const rails = isRecord(s.rails) ? s.rails : {};
    return {
      id: str(s.id) ?? '', title: str(s.title) ?? '', kind: str(s.kind), type: str(s.type),
      service: own ? own.service : null, name: own ? providerName(own.service) : null, ready: own ? own.ready : null, fix: own && own.ready === false ? PAINTING_FIX[own.service] : null,
      ...costOfStep(ways, here, own, s.paid === true),
      candidate: s.candidate === true || ways.some((w) => (here === null || w.here) && w.candidate),
      optional: (s.when !== null && s.when !== undefined) || (s.each !== null && s.each !== undefined), off: false,
      ways, here,
      use: use ? { recipe: str(use.recipe) ?? '', title: str(use.title), steps: Array.isArray(use.steps) ? use.steps.filter(isRecord).map(stepOf) : [] } : null,
      options: [...rail(rails.basic), ...rail(rails.advanced)],
    };
  };
  const raw = (Array.isArray(stages) ? stages.filter(isRecord) : []).map((g) => (Array.isArray(g.steps) ? g.steps.filter(isRecord) : []));
  const out = (Array.isArray(stages) ? stages.filter(isRecord) : []).map((g, i) => ({ stage: str(g.stage) ?? '', steps: raw[i].map(stepOf) }));
  // a step that runs only with another step's ways (`when: { runs, as }`) is off where the way taken there is known and not
  // one of them; a pick from a step that is off is off too (a run skips it)
  const all = out.flatMap((g) => g.steps);
  out.forEach((g, i) => g.steps.forEach((s, j) => {
    const when = raw[i][j].when;
    if (!isRecord(when) || typeof when.runs !== 'string' || !Array.isArray(when.as)) return;
    const there = all.find((x) => x.id === when.runs)?.here ?? null;
    s.off = there !== null && !when.as.includes(there);
  }));
  out.forEach((g, i) => g.steps.forEach((s, j) => {
    const from = str(raw[i][j].from);
    if (from && all.find((x) => x.id === from.split('.')[0])?.off) s.off = true;
  }));
  return out;
}

/**
 * What a recipe made in this game (ShelfHere), from the Library: the things one of its runs (`runs`) belongs to, those the
 * game loads, their pictures, the owner's waits on them; and the requests for a new run of it not started yet.
 */
function hereOf(library: LibraryView, recipe: string, runs: readonly string[], requests: readonly WorkshopRequest[], last: string | null): ShelfHere {
  const mine = new Set(runs);
  const cards = library.things.filter((t) => t.runs.some((r) => mine.has(r)))
    .sort((a, b) => (a.inGame !== b.inGame ? (a.inGame ? -1 : 1) : (a.at ?? '') < (b.at ?? '') ? 1 : (a.at ?? '') > (b.at ?? '') ? -1 : 0));
  const pictures = cards.slice(0, 3).map((t) => ({ src: t.pictures.shipped ?? t.pictures.latest, mesh: t.pictures.mesh }));
  const asked = requests.filter((q) => q.kind === 'run' && q.recipe === recipe && OPEN_REQUEST.has(q.state) && !q.started).map((q) => q.n).sort((a, b) => b - a);
  return {
    things: cards.length, inGame: cards.filter((t) => t.inGame).length, pictures,
    example: cards.find((t) => t.inGame && t.pictures.shipped)?.pictures.shipped ?? null,
    yours: cards.reduce((n, t) => n + t.waits.filter((w) => w.who === 'owner').length, 0),
    asked, last,
  };
}

/** The cost states, cheapest first. */
const COST_RANK: readonly CostState[] = ['free', 'own-tool', 'can-spend'];
const costiest = (xs: readonly CostState[]): CostState => xs.reduce<CostState>((a, b) => (COST_RANK.indexOf(b) > COST_RANK.indexOf(a) ? b : a), 'free');
/**
 * What a step of the shelf can spend: by the way taken here (not known: its costliest way); with no ways, a painting by
 * where it goes (Codex: own tool), else by its type (`paid`). `paid` is `can-spend`.
 */
function costOfStep(ways: readonly ShelfWay[], here: string | null, painting: ShelfPainting | null, paid: boolean): { paid: boolean; cost: CostState } {
  const cost = ways.length ? costiest(ways.filter((w) => here === null || w.here).map((w) => w.cost))
    : painting?.service === 'codex' ? 'own-tool' : paid ? 'can-spend' : 'free';
  return { paid: cost === 'can-spend', cost };
}
/**
 * The stages with each step's cost raised to what the plan's cost says of it (spend.mts PlanCost `steps`: agent work
 * whose tool can spend, which the strip alone does not show), so the shelf's marks and the cost agree.
 */
function stagesCosted(stages: ShelfStage[], cost: ShelfCost | null): ShelfStage[] {
  if (!cost) return stages;
  const raise = (s: ShelfStep): ShelfStep => {
    const said = Object.hasOwn(cost.steps, s.id) ? cost.steps[s.id] : undefined;
    const c = said ? costiest([s.cost, said]) : s.cost;
    return { ...s, cost: c, paid: c === 'can-spend', use: s.use ? { ...s.use, steps: s.use.steps.map(raise) } : null };
  };
  return stages.map((g) => ({ ...g, steps: g.steps.map(raise) }));
}
/** Whether a run of a preset can start here by the readiness `recipe show --json` gives (ShelfPreset `ready`). */
function readyOf(shown: unknown): boolean | null {
  const r = isRecord(shown) && isRecord(shown.readiness) ? shown.readiness : null;
  if (!r || typeof r.checked !== 'string') return null;
  if (Array.isArray(r.notReady) && r.notReady.length) return false;
  return r.unchecked === true ? null : true;
}

/** Whether a run in these stages can spend: a step of them (or of a recipe one uses) can. */
const stagesPay = (stages: readonly ShelfStage[]): boolean => stages.some((g) => g.steps.some((s) => s.paid || (s.use?.steps.some((x) => x.paid) ?? false)));

/**
 * The services a recipe's stages use (ShelfService): each way a run could take (the one taken here, where it is known,
 * else every way) and each painting; one row a service, missing where a way of it is, ready where every way of it is,
 * else not checked; free ones first, then in the order they come.
 */
export function shelfUses(stages: readonly ShelfStage[]): ShelfService[] {
  const out = new Map<string, ShelfService>();
  const add = (service: string | null, paid: boolean, ready: boolean | null, fix: string | null) => {
    if (!service) return;
    const state: ShelfService['state'] = ready === true ? 'ready' : ready === false ? 'missing' : 'unchecked';
    // Codex paints on the person's Codex plan and spends no money (a painting sent there for want of a key can spend
    // still: its step and its way say so, through OpenAI)
    if (service === 'codex') paid = false;
    const had = out.get(service);
    if (!had) return void out.set(service, { service, name: providerName(service), state, fix: state === 'missing' ? fix : null, paid });
    const worse = had.state === 'missing' ? had.state : state === 'missing' ? state : had.state === 'unchecked' || state === 'unchecked' ? 'unchecked' : 'ready';
    out.set(service, { ...had, state: worse, fix: worse === 'missing' ? (had.fix ?? fix) : null, paid: had.paid || paid });
  };
  const walk = (s: ShelfStep) => {
    if (s.off) return;
    if (s.ways.length) for (const w of s.ways.filter((x) => s.here === null || x.here)) add(w.service, w.paid, w.ready, w.fix);
    else add(s.service, s.paid, s.ready, s.fix);
    for (const x of s.use?.steps ?? []) walk(x);
  };
  for (const g of stages) for (const s of g.steps) walk(s);
  return [...out.values()].sort((a, b) => Number(a.paid) - Number(b.paid));
}

// ------------------------------------------------------------------------------------------------- the runs list

/**
 * One run as the Runs list shows it (every run of every thing, newest first): its thing (its id, its name, the run's
 * number there), its recipe and preset, what it changed against its parent, its stages in order (each by the most
 * pressing state of its own steps; `reused`: made in another run; `failed`: a check of it failed), where it stands (the
 * thing page's standing), what waits in it that the row says (the owner's first, then a worker's, then the agent's), the
 * step a worker is at now, what it can spend and spent (runSpend: `paid`, `known`, `accounts`), when it was made, and its
 * picture (its result's, else its newest take's; a mesh's: its run's shot).
 */
export type RunRow = {
  run: string; thing: string | null; name: string; n: number;
  recipe: { id: string; title: string } | null;
  preset: string | null;
  /** The preset by the title its recipe gives it (presetTitleOf). */
  presetTitle: string | null;
  changes: Change[];
  /** A run made again from another with the same options: a remake of a result set aside (remakeOf), more takes (from a step that makes them) or a redo. */
  again: 'remake' | 'takes' | 'redo' | null;
  stages: Array<{ word: string; state: StepStateName; reused: boolean; failed: boolean }>;
  /** The names its stages are shown by, by stage word (stageTitlesOf: only those with one; any other shows its word). */
  stageTitles: Record<string, string>;
  standing: Standing;
  wait: WaitItem | null;
  running: { step: string; stage: string; since: string | null } | null;
  paid: boolean; known: boolean; accounts: string[];
  at: string | null;
  picture: string | null; mesh: boolean;
  /** What kind of file it makes (kindOfRun): the mark a row without a picture shows. */
  kind: string | null;
  /** A sheet's picture: its first frame's size (from its left top), so its thumbnail shows one pose; null for any other. */
  frame: { w: number; h: number } | null;
};
/**
 * A request the agent has not carried out yet (not a change of who approves the art), as the Runs list shows it: the
 * thing it belongs to (null for a new thing), that thing's name and picture, and for a request about a run whether what
 * it makes again of that run (its step and every step after it) can spend, by spendingSteps (null for a new run: its own
 * price says; `known` as a run's).
 */
export type AskedRow = { n: number; thing: string | null; name: string | null; picture: string | null; mesh: boolean; paid: boolean | null; known: boolean };
export type RunListView = { runs: RunRow[]; asked: AskedRow[]; version: string };

/**
 * The runs list per state of the game and list of requests (the model a read hands back is the same while both hold),
 * and the readiness facts kept it was read by.
 */
const runLists = new WeakMap<Model, { ready: string; view: RunListView }>();

/**
 * The steps of a run that can spend by the readiness facts kept (variants.mts readReadyFacts; the page server looks
 * nothing up), priced as the spend door prices a plan (spend.mts modelPaid): the steps the run runs (one its state skips:
 * before its entry, after its stop, skipped, a `when` that does not hold, never counts), in the variant the run pinned.
 * `steps`: those that make a paid call as things stand (`can spend`); `own`: a painting the agent's own image tool
 * (Codex) makes, which spends no money (`own tool`, also where it goes there only because no OpenAI key is usable);
 * `paid`: the priced steps, for a plan's cost (spend.mts planCostOf). With `env`, agent work whose tool can spend counts
 * too (the dock; the Runs list leaves it out). With no facts kept a painting that names no provider is counted as a paid
 * call, as it may go to OpenAI (`known`: false). The one way the Workshop decides what a run's steps can spend.
 */
export function spendingSteps(root: string, cur: RunNow, facts: ReadyFacts, { env }: { env?: Env } = {}): { steps: Set<string>; own: Set<string>; known: boolean; paid: PaidStep[] } {
  const runs = (s: RecipeStep) => cur.model.steps.get(s.id)?.state !== 'skipped';
  // only where each step goes is asked here, never a figure: no provider card is read for a price
  const paid = modelPaid(root, cur.model, { ...paintKept(root, facts, env), env: env ?? null, runs });
  return { steps: new Set(paid.filter((p) => p.unit === 'call').map((p) => p.step)), own: new Set(paid.filter((p) => p.unit !== 'call').map((p) => p.step)), known: facts.at !== null, paid };
}

/**
 * Whether these steps of a run can spend, by spendingSteps over the run as read now; a run that does not read now is
 * held to what its steps' types can spend, not checked.
 */
function stepsSpend(m: Model, r: RunDigest, steps: readonly StepDigest[], facts: ReadyFacts): { paid: boolean; known: boolean } {
  const cur = r.kind === 'recipe' ? runNowOf(m.root, r.id) : null;
  const spending = cur ? safe(() => spendingSteps(m.root, cur, facts), null) : null;
  return { paid: steps.some((s) => (spending ? spending.steps.has(s.id) : s.paid)), known: spending ? spending.known : false };
}

/**
 * What a run's row says of money: a run that is over (sealed, cancelled or here as its committed receipt) says what it
 * did, the paid services its own steps called (`accounts`; a step it reused was paid for in the run it came from), else
 * nothing; a run still going says too what its steps not made yet can still spend (`paid`, stepsSpend).
 */
function runSpend(m: Model, r: RunDigest, facts: ReadyFacts): { paid: boolean; known: boolean; accounts: string[] } {
  const over = r.sealed !== null || r.committed || r.cancelled !== null;
  const left = over ? [] : r.steps.filter((s) => s.madeIn === null && s.state !== 'done' && s.state !== 'skipped');
  const can = left.length ? stepsSpend(m, r, left, facts) : { paid: false, known: true };
  return { ...can, accounts: r.accounts };
}

/** A run's row of the Runs list (RunRow). */
function runRowOf(m: Model, r: RunDigest, facts: ReadyFacts): RunRow {
  const thing = m.thingOf.get(r.id) ?? null;
  const g = thing !== null ? m.groups.find((x) => x.id === thing) : undefined;
  const waits = waitsOfRun(m, r);
  const standing = standingOf(m, r, waits);
  const parent = r.parent ? m.runs.get(r.parent.run) : undefined;
  const changes = parent && parent.kind === 'recipe' ? worded(m, r, changesOf(r, parent)) : [];
  const from = parent && r.parent ? parent.steps.find((s) => s.id === r.parent?.step) : undefined;
  const stages = stagesOfRun(r).map((word) => {
    const all = r.steps.filter((s) => s.stage === word);
    const own = all.filter((s) => s.madeIn === null);
    const top = (own.length ? own : all).reduce((a, b) => (RANK[b.state] > RANK[a.state] ? b : a));
    return { word, state: top.state, reused: !own.length, failed: own.some((s) => s.check?.outcome === 'fail') };
  });
  const at = standing.state === 'running' ? r.steps.find((s) => s.state === 'started' || s.state === 'calling') : undefined;
  const take = listTake(r);
  return {
    run: r.id, thing, name: g ? headOf(m, g).name : (r.subject ?? r.id), n: g ? g.runs.indexOf(r.id) + 1 : 0,
    recipe: r.recipe ? { id: r.recipe.id, title: r.recipe.title } : null, preset: r.preset, presetTitle: presetTitleOf(m, r),
    changes, again: parent && remakeOf(m, r.id) ? 'remake' : parent && !changes.length ? (from?.takes.length ? 'takes' : 'redo') : null,
    stages, stageTitles: stageTitlesOf(m, [r]), standing,
    wait: waits.find((w) => w.who === 'owner') ?? waits.find((w) => w.who === 'running') ?? waits.find((w) => w.who === 'agent') ?? null,
    running: at ? { step: at.id, stage: at.stage, since: at.attempts.at(-1)?.startedAt ?? null } : null,
    ...runSpend(m, r, facts),
    at: r.createdAt,
    picture: take ? pictureOfTake(m.root, r, take) : null, mesh: take ? isMeshTake(take) : false, kind: kindOfRun(r),
    frame: take ? frameOf(m.root, r, take) : null,
  };
}

type ThumbnailFrame = { w: number; h: number; timing?: { cols: number; rows: number; durationsMs: number[]; loop: ClipData['loop'] } };
/** Only timeline cards need timing. Bound the size of a hover preview for long recordings. */
function frameOf(root: string, r: RunDigest, t: TakeLite, animated = false): ThumbnailFrame | null {
  const s = r.steps.find((x) => x.takes.includes(t));
  const clip = s && !isMeshTake(t) ? takeClip(root, s, t) : null;
  // only a sheet its frames fill exactly: a picture placed at another scale is not cut by them
  if (!clip || clip.frames <= 1 || clip.cols * clip.frameWidth !== t.facts?.w || clip.rows * clip.frameHeight !== t.facts.h) return null;
  const { cols, rows, durationsMs, loop } = clip;
  return { w: clip.frameWidth, h: clip.frameHeight, ...(animated && clip.frames <= 64 ? { timing: { cols, rows, durationsMs, loop } } : {}) };
}

/**
 * The Runs list: a row for every recipe run of the game (RunRow), newest first, and one for each request the agent has
 * not carried out yet (AskedRow: sent, handed over, asked of the owner, or running with no run started yet).
 */
export function workshopRunList(root: string, { env = process.env, requests = [] }: WorkshopOpts = {}): RunListView {
  const m = readModel(root, env, requests);
  // what can spend is read by the readiness facts kept, so the list is read again when they change
  const ready = readyStamp(root, env);
  const had = runLists.get(m);
  if (had && had.ready === ready) return had.view;
  const facts = readReadyFacts(root);
  const lib = workshopLibrary(root, { env, requests });
  const runs = [...m.runs.values()].filter((r) => r.kind !== 'step').map((r) => runRowOf(m, r, facts))
    .sort((a, b) => ((a.at ?? '') !== (b.at ?? '') ? ((a.at ?? '') < (b.at ?? '') ? 1 : -1) : a.run < b.run ? 1 : -1));
  const asked = m.requests.filter((q) => q.kind !== 'approval' && OPEN_REQUEST.has(q.state) && !(q.state === 'running' && q.started)).map((q): AskedRow => {
    const thing = lib.requestThings[String(q.n)] ?? null;
    const t = thing !== null ? lib.things.find((x) => x.id === thing) : undefined;
    const about = q.run ? m.runs.get(q.run) : undefined;
    // what it makes again of that run: its step and every step after it (all of them where it names none)
    const at = about && q.step ? about.steps.findIndex((s) => s.id === q.step) : 0;
    const spend = about ? stepsSpend(m, about, about.steps.slice(Math.max(0, at)).filter((s) => s.state !== 'skipped'), facts) : null;
    return { n: q.n, thing, name: t ? t.name : null, picture: t ? (t.pictures.shipped ?? t.pictures.waiting ?? t.pictures.latest) : null, mesh: t ? t.pictures.mesh : false, paid: spend ? spend.paid : null, known: spend ? spend.known : true };
  });
  const view = versioned({ runs, asked });
  runLists.set(m, { ready, view });
  return view;
}

// ------------------------------------------------------------------------------------------------- for the tests

/** Every run's summary as the Workshop reads it now (for tests). */
export function workshopRuns(root: string, { env = process.env, requests = [] }: WorkshopOpts = {}): RunDigest[] {
  return [...readModel(root, env, requests).runs.values()];
}
