// Recipe runs as the owner's Home shows them: the picks and approvals that wait on the person, the review ids they open
// at (`#/review/take-<run>-<step>`, `#/review/result-<run>`), the files those reviews show (by index, never by path),
// the rows of Your turn and `pixelriver turn`, and what `pixelriver turn wait` hands over. Two review kinds read it:
// ./review-take.mts (pick among a step's candidates) and ./review-result.mts (approve or set aside a result).
//
// Home writes one thing for a recipe run: a choice file (recipes/choices.mts writeChoice: `by: 'person'`, `via: 'home'`)
// in answer to the wait on show. It never appends to a run itself and never spends anything. When every step still to
// run after the answer is local work of a type marked for it (step-types.mts `fromHome`) and no agent step, pick or
// approval (recipes/worker.mts homeFinishBlock), Home starts the run's worker, the one `recipe advance` starts, with
// `--no-spend` (finishInHome): it folds the answer and ships what was approved; once that worker has left the run,
// `turn wait` says what it did, and what is still to run when it stopped before a step it does not start. Else the
// agent's `pixelriver recipe advance <run>` folds it. A choice of the person written and not folded yet reads as
// answered: it waits for the agent, not for the owner (no row, and the review says it is recorded). A choice the fold
// ignored is said on the review (with the fold's reason) and in Home's trail; a review whose run stopped waiting says
// what happened instead of vanishing.
//
// Who is asked follows the game's rules: a pick is the person's where sourcing.reviewer leaves it to them (human,
// both, auto or unset), not where it is agent or the build is hands-off or unattended (the agent picks, as itself or as
// a stand-in); an approval is the person's where the art approval rule sends it to them, and always when a check of the
// result failed. A rule or project file that does not read asks the person. A wait that is the agent's is no row. A
// trial run of an aspect whose bake-off is undecided asks no approval at all (blindAspectOf): the blind pick decides.
//
// Reading the runs is on the status line's path (every refresh is a new process): a run whose log ends with its seal is
// passed over from its last line, the game's rules are read once a scan, and the earlier approvals (every run's log)
// only when a rule of "the early art" needs them. A wait and a row depend on more than their own run (who may approve
// follows a set-aside anywhere; a thing's name and "Run N" follow the other runs), so the scan and the kept rows are
// kept by the state of the whole game (recipe-rows.mts gameStamp): one change anywhere and every run is read again, and
// a command's link for one run (runRowFacts) is worked out by the same function from the same state. A file keeps its
// index for the life of the process (Home's server), so sealing another run never moves an open page's pictures.
//
// It also keeps, for the Workshop (recipes/workshop-data.mts), a cache by each run's stamp (RunMemo), and the Workshop's
// pictures: an index handed out only for a kept take of a run of this game or a result
// shipped into it, a picture of Home's types within its size limit, never for a path a page names (pictureSrc).
import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { pixelShortOf } from './compare.mts';
import { beforeBuild } from './game-start.mts';
import { errorMessage, isInt, isRecord } from './guards.mts';
import { newestRunShot } from './home-data.mts';
import { pictureFileInfo, pictureInfo } from './picture-info.mts';
import { linkOnTheWay } from './paths.mts';
import { undecidedAspects } from './bakeoff-live.mts';
import { PROJECT_FILE, readProject } from './project-root.mts';
import { approvalRun, approvalSetting, earlierApprovals, setAsideAbove, whoApproves } from './recipes/approval.mts';
import type { ApprovalRule, Approver, EarlierApproval } from './recipes/approval.mts';
import { agentPicker, CHOICES_DIR, foldedNames, lateSetAsides, readChoices, runNow } from './recipes/choices.mts';
import type { ChoiceEntry, RunNow } from './recipes/choices.mts';
import { stageTitlesRead } from './recipes/check.mts';
import { hashFile } from './recipes/hash.mts';
import { listRuns, RUNS_DIR, tailSealed } from './recipes/receipts.mts';
import { groupResultOf } from './recipes/run-header.mts';
import { RUN_ID_RE } from './recipes/run-events.mts';
import type { RunEvent, TakeRef } from './recipes/run-events.mts';
import { notCheckedOf, resultTake } from './recipes/run-state.mts';
import { heldTakeFile, lineageOf } from './recipes/take-files.mts';
import { candidatesOf, checkName, chooseSource, currentTake } from './recipes/takes.mts';
import type { Take } from './recipes/takes.mts';
import { withFileLock } from './services/fsutil.mts';
import { runRequestViews } from './recipes/requests.mts';
import { runPlaces } from './recipes/workshop-data.mts';
import type { RunPlace } from './recipes/workshop-data.mts';
import { workshopLogic } from './workshop-logic.page.mjs';
import { cachedRecipeRows, gameStamp, ROWS_FILE, statOf } from './recipe-rows.mts';
import { lockState } from './recipes/run-lock.mts';
import { waitsOnWords } from './recipes/stepper.mts';
import { homeFinishBlock, startWorker } from './recipes/worker.mts';
import { providerName } from './recipes/spend.mts';
import type { RecipeRow } from './recipe-rows.mts';
import { writeJsonAtomic } from './services/ledger.mts';
import { defaultScale } from './sprite-place.mts';

/** The pictures of the take reviews are the page's files TAKE_FILE_BASE to TAKE_FILE_END; the result reviews' follow. */
export const TAKE_FILE_BASE = 30_000;
export const TAKE_FILE_END = 39_999;
export const RESULT_FILE_BASE = 40_000;
export const RESULT_FILE_END = 49_999;
/** The pictures of the Workshop (every kept take of a run of the game, every result shipped into it) follow. */
export const WORKSHOP_FILE_BASE = 50_000;
export const WORKSHOP_FILE_END = 98_999;
/** The picture of the play session's build n is the page's file BUILD_FILE_BASE + n. */
export const BUILD_FILE_BASE = 99_000;
/** The most candidates one take review shows (the page and the row say how many more there are). */
export const MAX_CANDIDATES = 24;
/** The hand-overs `turn wait` gave: `<run>/<choice file>`, the newest MAX_HANDED, written under a file lock. */
export const HANDED_FILE = path.join('.pixelriver', 'recipes', 'home-handed.json');
const MAX_HANDED = 500;
const TAKE_ID_RE = /^take-(\d{8}t\d{9}z-[0-9a-f]{6})-([a-z][a-z0-9-]{0,31})$/;
const RESULT_ID_RE = /^result-(\d{8}t\d{9}z-[0-9a-f]{6})(?:-([a-z0-9][a-z0-9-]{0,39}))?$/;
/** A candidate as the page names it: its attempt, `.<index>` in a list, `@<run>` when another run holds it. */
export const TAKE_KEY_RE = /^[1-9]\d{0,5}(\.\d{1,6})?(@\d{8}t\d{9}z-[0-9a-f]{6})?$/;

type Env = Readonly<Record<string, string | undefined>>;
export type WaitState = 'wait' | 'sent' | 'done';
type Slot = { n: number; v: string };
/** A choice of the person the fold ignored, with the fold's reason. */
export type Ignored = { why: string; at: string; kind: string };
type Common = {
  run: string; review: string;
  /** wait: on the person now; sent: their choice is written and waits for the agent; done: their choice is in the log. */
  state: WaitState;
  /** The person's choice that answers it, written and not folded yet (sent). */
  choice: ChoiceEntry | null;
  /** The newest choice of the person for it that the fold ignored, when it waits again. */
  ignored: Ignored | null;
  since: string | null; cur: RunNow;
  /** The page's files of this review: `ground` (the newest capture), each candidate (`take:<key>`), `sprite`, `placed`. */
  slots: Record<string, Slot>;
};
export type TakeWait = Common & { kind: 'take'; step: string; candidates: Take[]; cut: number; missing: string[] };
export type ResultWait = Common & { kind: 'result'; result: string; take: Take | null; placed: Take | null; placedOn: 'capture' | 'plain' | null; approver: Approver | null };
export type HomeWait = TakeWait | ResultWait;
/**
 * The results that wait on the person beside one of them as one piece of work (the parts of a sheet cut up, a set of
 * sounds: groupResultOf), it among them: one row, one card, and one answer may approve them all. One whose check failed
 * or never ran is answered alone. Just itself where nothing waits beside it.
 */
export function togetherWith(w: ResultWait, waits: readonly HomeWait[]): ResultWait[] {
  const plain = (x: ResultWait) => {
    const r = x.cur.view.results.find((y) => y.name === x.result);
    return x.state === 'wait' && r !== undefined && !r.failedChecks.length && !r.skippedChecks.length;
  };
  const of = plain(w) ? groupResultOf(w.cur.header, w.result) : null;
  if (of === null) return [w];
  return waits.filter((x): x is ResultWait => x.kind === 'result' && x.run === w.run && plain(x) && groupResultOf(x.cur.header, x.result) === of);
}
/** The game's ground for a sprite: its newest capture (size, project path, time) or none, and the whole-number game scale. */
export type Ground = { capture: { file: string; w: number; h: number; at: string } | null; scale: number; scaleFrom: string };
/** `late`: the person's set-asides in Home of a result that shipped (choices.mts lateSetAsides), no `recipe advance` handed to the agent yet. */
type Scan = { key: string; waits: HomeWait[]; files: string[]; ground: Ground; late: HomeAnswer[] };

const safe = <T,>(f: () => T, fallback: T): T => {
  try {
    return f();
  } catch {
    return fallback;
  }
};

/** A take as the page names it (TAKE_KEY_RE). */
export const takeKey = (t: Pick<Take, 'attempt' | 'index' | 'run'>) => `${t.attempt}${t.index !== undefined ? `.${t.index}` : ''}${t.run ? `@${t.run}` : ''}`;
/** A take as a choice names it. */
export const takeRefOf = (t: Take): TakeRef => ({ step: t.step, attempt: t.attempt, output: t.output, ...(t.index !== undefined ? { index: t.index } : {}), ...(t.run !== null ? { run: t.run } : {}) });
/** The kept copy of a take of this run on this machine. */
export const takeFile = (root: string, run: string, t: Take) => path.join(root, RUNS_DIR, run, ...t.take.split('/'));
/**
 * The file of a take as the run reads it: its own kept copy, or for a take a fork reused, the copy in the run that holds
 * it (recipes/take-files.mts heldTakeFile, along the fork's line of parents); null when it is not on this machine.
 */
export function takeFileOf(root: string, cur: RunNow, t: Take): string | null {
  if (t.run === null) return takeFile(root, cur.header.id, t);
  return heldTakeFile(root, { run: t.run, take: t.take, hash: t.hash, path: t.path }, lineageOf(root, cur.header))?.file ?? null;
}
/** A take's file when it is there as the store kept it (a plain file, one hard link, of its recorded size), else null. */
export function takeThere(root: string, cur: RunNow, t: Take): string | null {
  const file = takeFileOf(root, cur, t);
  try {
    const st = file ? lstatSync(file) : null;
    return st && st.isFile() && st.nlink === 1 && st.size === t.bytes ? file : null;
  } catch {
    return null;
  }
}

/** The review id of a pick: `take-<run>-<step>`. */
export const takeReviewId = (run: string, step: string) => `take-${run}-${step}`;
/** The review id of a result: `result-<run>`, or `result-<run>-<name>` (its number when the name has capitals) when the run has several. */
export function resultReviewId(run: string, result: string, names: readonly string[]): string {
  if (names.length <= 1) return `result-${run}`;
  return `result-${run}-${/^[a-z][a-z0-9-]*$/.test(result) ? result : String(names.indexOf(result) + 1)}`;
}
/** A review id's run and step (a pick) or the part after the run (a result), or null. */
export function parseReviewId(id: string): { kind: 'take'; run: string; step: string } | { kind: 'result'; run: string; part: string | null } | null {
  const t = TAKE_ID_RE.exec(id);
  if (t) return { kind: 'take', run: t[1], step: t[2] };
  const r = RESULT_ID_RE.exec(id);
  return r ? { kind: 'result', run: r[1], part: r[2] ?? null } : null;
}
/** A row's id (`take:<run>:<step>`, `result:<run>:<result>`), as turn rows and their hand-overs name a wait. */
export const rowId = (w: Pick<TakeWait, 'kind' | 'run' | 'step'> | Pick<ResultWait, 'kind' | 'run' | 'result'>) => (w.kind === 'take' ? `take:${w.run}:${w.step}` : `result:${w.run}:${w.result}`);

/** The run ids of this machine, oldest first; none when the runs folder does not read. */
const runIds = (root: string) => safe(() => listRuns(root), [] as string[]);

/** The stamp a scan is kept by: the state of the game its waits follow (gameStamp), and the captures its ground is read from. */
const stampOf = (root: string, env: Env) => `${gameStamp(root, env)}\n${statOf(path.join(root, '.pixelriver', 'playtest'))}`;

/** A run as Home's waits read it: open, sound, neither sealed nor cancelled; else null (a sealed one is passed over from its last line). */
function openRunNow(root: string, id: string): RunNow | null {
  if (tailSealed(path.join(root, RUNS_DIR, id, 'events.jsonl'))) return null;
  const cur = safe(() => runNow(root, id), null);
  return cur && !cur.damaged.length && cur.view.sealed === null && !cur.view.cancelled ? cur : null;
}
/** The rules one reading of the game reads once: who picks, the approval rule, and the earlier approvals only when a rule reads them. */
function rulesOf(root: string, env: Env, setting: Rules['setting']): Rules {
  let earlier: readonly EarlierApproval[] | null = null;
  let undecided: ReadonlySet<string> | null = null;
  return { picker: agentPicker(root, env), setting, earlier: () => (earlier ??= safe(() => earlierApprovals(root), [])), undecided: () => (undecided ??= new Set(safe(() => undecidedAspects(root), []))) };
}

/**
 * The aspect whose undecided bake-off decides a run's results, or null: a trial run of an aspect whose current
 * bake-off is not decided (bakeoff-live.mts), whether it is a candidate there or not. Its results ask no approval of
 * anyone (no row, no review, no Workshop wait): the bake-off's pick decides, blind, and showing a result with its
 * recipe's name beside it would tell who made which.
 */
export function blindAspectOf(header: { readonly purpose: string | null; readonly aspect: string | null }, undecided: ReadonlySet<string>): string | null {
  return header.purpose === 'trial' && header.aspect !== null && undecided.has(header.aspect) ? header.aspect : null;
}

/** blindAspectOf for one run of the game, read now (null for a run that does not read). */
export function runBlindAspect(projectRoot: string, run: string): string | null {
  const cur = safe(() => runNow(path.resolve(projectRoot), run), null);
  return cur ? blindAspectOf(cur.header, new Set(safe(() => undecidedAspects(path.resolve(projectRoot)), []))) : null;
}
/** The game's newest capture and the scale a sprite stands at on it (sprite-place.mts defaultScale: capture short side over the pixel short side). */
export function groundOf(root: string): Ground {
  const shot = safe(() => newestRunShot(root), null);
  const file = shot ? path.join(root, shot.file) : null;
  const info = file ? safe(() => pictureFileInfo(file), null) : null;
  const capture = shot && info ? { file: shot.file, w: info.width, h: info.height, at: shot.at } : null;
  const short = capture ? safe(() => pixelShortOf(root)?.short ?? null, null) : null;
  const k = defaultScale(capture ? { width: capture.w, height: capture.h } : null, short);
  return { capture, scale: k.scale, scaleFrom: k.from };
}

/** The `at` of a run's newest finished attempt of these steps, or of its newest line. */
function sinceOf(events: readonly RunEvent[], steps: readonly string[] | null): string | null {
  const fin = events.filter((e) => e.type === 'step-finished' && (steps === null || steps.includes(String(e.step))));
  return (fin.at(-1) ?? events.at(-1))?.at ?? null;
}

/**
 * The current take of the step of the run that places a sprite (`sprite.place`), is done and is made from the result's
 * own step (`step`, read directly), and what it was placed on; null when the result has no placed picture of its own.
 */
function placedTake(cur: RunNow, step: string | null): { take: Take; on: 'capture' | 'plain' | null } | null {
  // a placing step that reads the result itself (not one that places something made from it: a size of the sprite)
  const fromStep = (id: string) => step !== null && cur.model.direct.get(id)?.includes(step) === true;
  for (const s of cur.view.steps.filter((x) => x.stepType === 'sprite.place' && x.state === 'done' && fromStep(x.id))) {
    const take = currentTake(cur.model, s.id, 'placed');
    if (!take) continue;
    const fin = cur.model.steps.get(s.id)?.attempts.find((a) => a.attempt === take.attempt)?.finished;
    const ground = isRecord(fin?.details) ? fin.details.ground : null;
    const kind = isRecord(ground) ? ground.kind : null;
    return { take, on: kind === 'capture' ? 'capture' : kind === 'plain' ? 'plain' : null };
  }
  return null;
}

/** What one scan reads once: who picks, the approval rule, and the earlier approvals only when a rule needs them. */
type Rules = { picker: ReturnType<typeof agentPicker>; setting: ReturnType<typeof approvalSetting> | null; earlier: () => readonly EarlierApproval[]; undecided: () => ReadonlySet<string> };


/** Whether the person picks: by sourcing.reviewer; a reviewer or project file that does not read asks the person. */
const personPicks = (p: Rules['picker']) => !('by' in p) || p.by === 'person';

/** Who approves a result, read with the scan's rules: a rule or project file that does not read asks the person. */
function approverFor(root: string, env: Env, cur: RunNow, result: string, rules: Rules): Approver {
  const s = rules.setting ?? (rules.setting = approvalSetting(root, env));
  const failed = cur.view.results.find((r) => r.name === result)?.failedChecks[0] ?? null;
  if ('unreadable' in s) return { who: 'person', why: `pixelriver/project.json does not read (${s.unreadable})`, byRule: false, unset: true, basis: 'unset', byAspect: false };
  if (s.problem !== null) return { who: 'person', why: `the art approval rule is no rule (${s.problem})`, byRule: false, unset: true, basis: 'unset', byAspect: false };
  const h = cur.header;
  // the earlier approvals and the set-aside above are read only where the rule reads them (whoApproves)
  return whoApproves({ rule: s.rule, run: approvalRun(h, result), setAsideAbove: () => setAsideAbove(cur, result, root), earlier: rules.earlier, checkFailed: failed, handsOff: s.handsOff });
}

/** The person's choices of a run (folded or not) by file name, and the names its events fold. */
function choicesOf(root: string, run: string, cur: RunNow) {
  const all = readChoices(root, run);
  const folded = foldedNames(cur.events);
  return { all, unfolded: all.filter((c) => !folded.has(c.name)) };
}

/** The newest choice of the person the fold ignored for a step (a pick) or a result (an answer), with the fold's reason. */
function ignoredOf(cur: RunNow, all: readonly ChoiceEntry[], fits: (c: NonNullable<ChoiceEntry['choice']>) => boolean): Ignored | null {
  for (const e of [...cur.events].reverse()) {
    if (e.type !== 'choice-ignored' || typeof e.choice !== 'string') continue;
    const c = all.find((x) => x.name === e.choice)?.choice;
    if (c && c.by === 'person' && fits(c)) return { why: typeof e.why === 'string' ? e.why : '', at: e.at, kind: c.kind };
  }
  return null;
}

/** The waits of one open run on the person (and the ones they answered that are still open). */
function waitsOfRun(root: string, run: string, cur: RunNow, env: Env, rules: Rules): HomeWait[] {
  const out: HomeWait[] = [];
  const { all, unfolded } = choicesOf(root, run, cur);
  const mine = (c: ChoiceEntry) => c.choice?.by === 'person';
  // a cancel written and not folded yet (a lost bake-off's, the agent's) ends the run at its next advance: nothing waits
  const ending = unfolded.some((c) => c.choice?.kind === 'cancel');
  const base = { run, cur, slots: {} };
  for (const id of cur.model.order) {
    const m = cur.model.steps.get(id);
    if (m?.kind !== 'choose' || m.pickReused) continue;
    const state = cur.view.steps.find((s) => s.id === id)?.state;
    const choice = unfolded.find((c) => mine(c) && c.choice?.kind === 'pick' && c.choice.step === id) ?? null;
    const last = m.picks.at(-1);
    const was: WaitState | null = choice ? 'sent' : state === 'pick' && personPicks(rules.picker) && !ending ? 'wait' : state === 'done' && last?.by === 'person' && last.via === 'home' ? 'done' : null;
    if (!was) continue;
    const src = chooseSource(cur.model, id);
    const every = candidatesOf(cur.model, id);
    const candidates = every.slice(0, MAX_CANDIDATES);
    out.push({
      ...base, kind: 'take', step: id, review: takeReviewId(run, id), state: was, choice,
      ignored: was === 'wait' ? ignoredOf(cur, all, (c) => c.kind === 'pick' && c.step === id) : null,
      since: sinceOf(cur.events, src ? [src.step] : null), candidates, cut: every.length - candidates.length,
      missing: [], // read by scanRuns each time
    });
  }
  const names = cur.model.recipe.results.map((r) => r.name);
  // a trial run of an aspect whose bake-off is undecided: the pick decides its results, so none of them waits here
  const blind = blindAspectOf(cur.header, rules.undecided()) !== null;
  for (const r of cur.view.results) {
    const answers = (c: ChoiceEntry) => (c.choice?.kind === 'approve' || c.choice?.kind === 'set-aside') && c.choice.result === r.name;
    const choice = unfolded.find((c) => mine(c) && answers(c)) ?? null;
    // an approval or set-aside not folded yet answers the result whoever wrote it (a pick's, the agent's, a stand-in's)
    const answered = choice !== null || unfolded.some(answers);
    // every result whose own chain is settled waits, with a take and no verdict, whatever the other results are doing
    const waiting = r.ready && r.take !== null && !r.approved && !r.setAside && cur.view.sealed === null && !cur.view.cancelled && cur.header.stopAt === null && !blind && !ending && !answered;
    const approver = waiting && !choice ? approverFor(root, env, cur, r.name, rules) : null;
    const verdict = r.approved ?? r.setAside;
    const was: WaitState | null = choice ? 'sent' : waiting && approver?.who === 'person' ? 'wait' : verdict && verdict.by === 'person' && verdict.via === 'home' ? 'done' : null;
    if (!was) continue;
    const def = cur.model.recipe.results.find((x) => x.name === r.name);
    const placed = placedTake(cur, r.step);
    out.push({
      ...base, kind: 'result', result: r.name, review: resultReviewId(run, r.name, names), state: was, choice,
      ignored: was === 'wait' ? ignoredOf(cur, all, (c) => (c.kind === 'approve' || c.kind === 'set-aside') && c.result === r.name) : null,
      since: sinceOf(cur.events, null), take: def ? resultTake(cur.model, def.refs).take : null, placed: placed?.take ?? null, placedOn: placed?.on ?? null, approver,
    });
  }
  return out;
}

/** The ranges of Home's file indices the recipe pages hand out: take reviews, result reviews, the Workshop's pictures. */
type Range = 'take' | 'result' | 'workshop';
const RANGES: Readonly<Record<Range, { base: number; end: number }>> = Object.freeze({
  take: { base: TAKE_FILE_BASE, end: TAKE_FILE_END },
  result: { base: RESULT_FILE_BASE, end: RESULT_FILE_END },
  workshop: { base: WORKSHOP_FILE_BASE, end: WORKSHOP_FILE_END },
});
/**
 * The index of each file a page was told about, for the life of this process: a file keeps its index whatever other
 * runs do, and a new one takes the next free index of its range (the range starts over only once it is full).
 */
const indices = new Map<string, number>();
const nextIndex: Record<Range, number> = { take: TAKE_FILE_BASE, result: RESULT_FILE_BASE, workshop: WORKSHOP_FILE_BASE };
function indexFor(kind: Range, key: string): number {
  const k = `${kind}\n${key}`;
  const had = indices.get(k);
  if (had !== undefined) return had;
  if (nextIndex[kind] > RANGES[kind].end) {
    for (const old of [...indices.keys()]) if (old.startsWith(`${kind}\n`)) indices.delete(old);
    nextIndex[kind] = RANGES[kind].base;
  }
  const n = nextIndex[kind]++;
  indices.set(k, n);
  return n;
}
/** The Workshop's index of a picture: once given, never given to another file; null once its range is used up. */
function workshopIndex(key: string): number | null {
  const k = `workshop\n${key}`;
  const had = indices.get(k);
  if (had !== undefined) return had;
  if (nextIndex.workshop > RANGES.workshop.end) return null;
  const n = nextIndex.workshop++;
  indices.set(k, n);
  return n;
}

/**
 * What a reader made of each run when it last read it in this process, kept by the run's stamp (recipe-rows.mts
 * runStamp: its log and its choices) and the reader's own key (the rules it was read under): a run whose stamp and key
 * are as they were is not read again. Home's reviews and rows (scanRuns) keep the waits of each run in one, the
 * Workshop (recipes/workshop-data.mts) a summary of each run in another.
 */
export class RunMemo<T> {
  readonly #kept = new Map<string, { s: string; key: string; value: T }>();
  /** What was kept for the run under this stamp and key, or null. */
  had(root: string, id: string, s: string, key: string): { value: T } | null {
    const k = this.#kept.get(`${root}\n${id}`);
    return k && k.s === s && k.key === key ? { value: k.value } : null;
  }
  set(root: string, id: string, s: string, key: string, value: T): T {
    this.#kept.set(`${root}\n${id}`, { s, key, value });
    return value;
  }
  /** Forget the runs of `root` that are not among `ids` (gone from the game). */
  keepOnly(root: string, ids: ReadonlySet<string>) {
    for (const k of [...this.#kept.keys()]) if (k.startsWith(`${root}\n`) && !ids.has(k.slice(root.length + 1))) this.#kept.delete(k);
  }
  clear() {
    this.#kept.clear();
  }
}

let cache: { root: string; scan: Scan } | null = null;

/** Forget the scan (a send wrote a choice: the next read sees it). */
export function dropScan() {
  cache = null;
}

/**
 * Every open run's waits on the person, the ones they answered that are still open, and the files their reviews show:
 * the scan of the game, kept while its stamp holds.
 */
export function scanRuns(projectRoot: string, env: Env = process.env): Scan {
  const root = path.resolve(projectRoot);
  const all = runIds(root).filter((id) => RUN_ID_RE.test(id));
  const key = stampOf(root, env);
  if (cache && cache.root === root && cache.scan.key === key) return cache.scan;
  // every run read again: what one waits on can follow a change in another
  const waits: HomeWait[] = [];
  const setting = all.length ? approvalSetting(root, env) : null;
  let rules: Rules | null = null;
  for (const id of all) {
    const cur = openRunNow(root, id);
    if (!cur) continue;
    const r: Rules = (rules ??= rulesOf(root, env, setting));
    waits.push(...safe(() => waitsOfRun(root, id, cur, env, r), [] as HomeWait[]));
  }
  // whether each take's file is there is read every time: a file can go with no change to the run
  for (const w of waits) {
    w.slots = {};
    if (w.kind === 'take') w.missing = w.candidates.filter((t) => !takeThere(root, w.cur, t)).map((t) => takeKey(t));
  }
  waits.sort((a, b) => (a.review < b.review ? -1 : a.review > b.review ? 1 : 0));
  const ground = waits.length ? groundOf(root) : { capture: null, scale: 1, scaleFrom: 'no capture, so 1' };
  // the files, by an index each keeps for the life of this process (its ground, its takes: each by its run and hash)
  const files: string[] = [];
  const put = (w: HomeWait, part: string, file: string, v: string) => {
    const n = indexFor(w.kind, `${file}\n${v}`);
    files[n] = file;
    w.slots[part] = { n, v };
  };
  const hashV = (t: Take) => t.hash.replace(/^sha256:/, '').slice(0, 12);
  for (const w of waits) {
    if (ground.capture) put(w, 'ground', path.join(root, ground.capture.file), Date.parse(ground.capture.at).toString(36));
    if (w.kind === 'take') {
      for (const t of w.candidates) {
        const file = w.missing.includes(takeKey(t)) ? null : takeFileOf(root, w.cur, t);
        if (file) put(w, `take:${takeKey(t)}`, file, hashV(t));
      }
    } else {
      for (const [part, t] of [['sprite', w.take], ['placed', w.placed]] as const) {
        const file = t ? takeThere(root, w.cur, t) : null;
        if (t && file) put(w, part, file, hashV(t));
      }
    }
  }
  const scan = { key, waits, files, ground, late: lateAnswers(root, all) };
  cache = { root, scan };
  return scan;
}

/**
 * The person's set-asides in Home of a result that shipped (a run sealed approved, or open with the result in the game):
 * no wait on the person is left in such a run, so they are answers of their own, handed over until `recipe advance`
 * hands them to the agent (lateSetAsides `handled`).
 */
function lateAnswers(root: string, ids: readonly string[]): HomeAnswer[] {
  return ids.flatMap((id): HomeAnswer[] => {
    const late = safe(() => lateSetAsides(root, id), []).filter((l) => l.via === 'home' && !l.handled);
    if (!late.length) return [];
    const cur = safe(() => runNow(root, id), null);
    if (!cur) return [];
    const choices = safe(() => readChoices(root, id), [] as ChoiceEntry[]);
    return late.flatMap((l): HomeAnswer[] => {
      const choice = choices.find((c) => c.name === l.name)?.choice;
      if (!choice) return [];
      const several = cur.model.recipe.results.length > 1;
      return [{ id: `result:${id}:${l.result}`, kind: 'result', subject: `${subjectWords(cur).replace(/^the /, '')}${several ? `, its result ${l.result}` : ''} in run ${id}`, run: id, name: l.name, choice, out: cur.view.results.find((r) => r.name === l.result)?.out ?? null, late: true }];
    });
  });
}

/** The wait a review id names, or null. */
export function waitOf(root: string, id: string, env: Env = process.env): HomeWait | null {
  return parseReviewId(id) ? (scanRuns(root, env).waits.find((w) => w.review === id) ?? null) : null;
}

/** A file's address on the page, versioned so a browser that kept an older one asks again. */
export const fileSrc = (slot: Slot | undefined) => (slot ? `f/${slot.n}?v=${slot.v}` : null);

// ------------------------------------------------------------------------------------------------- the Workshop's pictures

/**
 * A picture the Workshop or interview may show. Only the server registers a picture, with the hash and size
 * of the original bytes. A page asks for those bytes by their index alone.
 */
export type PictureRef = { kind: 'take'; run: string; take: string; hash: string; bytes: number }
  | { kind: 'shipped'; path: string; hash: string; bytes: number }
  | { kind: 'kept'; path: string; hash: string; bytes: number }
  | { kind: 'draft'; path: string; hash: string; bytes: number };
/** The interview borrows this registry for a target draft, checked again on every file request. */
export const INTERVIEW_PICTURE = /^\.pixelriver\/drafts\/images\/[a-z\d][\w .-]{0,119}\.(?:png|jpg|jpeg|webp)$/i;
/**
 * The files PixelRiver keeps under .pixelriver that the Workshop shows (a `kept` picture): a file the owner brought into
 * it (recipes/requests.mts writeBrought), a note request's pictures as sent and marked, and a run's copy of a file it
 * was entered with (`brought/<port>`, run-header.mts KEPT_RE).
 */
const KEPT_PICTURE_RE = /^\.pixelriver\/(?:drafts\/brought\/[0-9a-f]{16}\.(?:png|jpg|webp|glb)|recipes\/requests\/[1-9]\d{0,3}\/(?:frame|marked)\.png|recipes\/runs\/\d{8}t\d{9}z-[0-9a-f]{6}\/brought\/[a-z][A-Za-z0-9-]{0,39}\.(?:png|jpg|jpeg|webp|gif))$/;
/** The file types the Workshop shows as pictures (Home serves each by its extension). */
const PICTURE_EXT: ReadonlySet<string> = new Set(['.png', '.gif', '.webp', '.jpg', '.jpeg', '.svg']);
/** The largest picture served: Home's own limit on a file. */
const MAX_PICTURE_BYTES = 256 * 1024 * 1024;
/** A take's kept copy, run-relative, as the store names it (receipts.mts). */
const KEPT_TAKE_RE = /^steps\/[^/\\]+\/[1-9]\d*\/[^/\\]+$/;
/** What a file is served as: a picture, a mesh for the model viewer (a binary glTF only) or a sound; `text`: its head, read by textOf (no `f/<n>` address). */
export type ServedAs = 'picture' | 'mesh' | 'sound' | 'text';
/** The file types the Workshop serves as meshes: a binary glTF, whole in one file. */
const MESH_EXT: ReadonlySet<string> = new Set(['.glb']);
/** The sounds the Workshop plays: the types Home serves that a browser decodes. */
const SOUND_EXT: ReadonlySet<string> = new Set(['.wav', '.mp3', '.ogg', '.m4a', '.flac']);
/** The largest mesh served: room for a game model with its textures and clips. */
const MAX_MESH_BYTES = 128 * 1024 * 1024;
/** The pictures (and meshes) handed out, by index: the game they belong to, the file (its size and hash) and what it is served as. */
const pictures = new Map<number, { root: string; ref: PictureRef; as: ServedAs }>();

/**
 * Why a picture is not served, or its file: a take only as the store kept it in its run's folder (a plain file of one
 * link, of the size recorded), a shipped result only as a plain file of the size its take had, in the game and never
 * through a link; a picture's type only, within Home's size limit.
 */
export function pictureFile(projectRoot: string, ref: PictureRef, as: ServedAs = 'picture'): { file: string } | { refused: string } {
  const root = path.resolve(projectRoot);
  const named = pictureRel(ref, as);
  if (typeof named !== 'string') return named;
  const rel = named;
  const file = path.join(root, ...rel.split('/'));
  if (safe(() => linkOnTheWay(root, rel), 'unknown') !== null) return { refused: 'through a link' };
  const st = safe(() => lstatSync(file), null);
  if (!st || !st.isFile()) return { refused: 'not there' };
  if (ref.kind === 'draft' && !safe(() => beforeBuild(root, readProject(root)), false)) return { refused: 'interview closed' };
  if ((ref.kind === 'take' || ref.kind === 'draft') && st.nlink !== 1) return { refused: 'not as the store kept it' };
  if (st.size !== ref.bytes) return { refused: 'changed' };
  return { file };
}

/** A picture's (or a mesh's) project path when what names it can be one (a run's kept take, a path in the game; its type, within its size limit), else why not. */
function pictureRel(ref: PictureRef, as: ServedAs): string | { refused: string } {
  let rel: string;
  if (ref.kind === 'take') {
    if (!RUN_ID_RE.test(ref.run)) return { refused: 'not a run' };
    if (!KEPT_TAKE_RE.test(ref.take) || ref.take.split('/').some((s) => s === '..' || s === '.')) return { refused: 'not a kept take' };
    rel = `${RUNS_DIR.split(path.sep).join('/')}/${ref.run}/${ref.take}`;
  } else if (ref.kind === 'draft') {
    if (as !== 'picture' || typeof ref.path !== 'string' || !INTERVIEW_PICTURE.test(ref.path)) return { refused: 'not a target draft' };
    rel = ref.path;
  } else if (ref.kind === 'kept') {
    if (typeof ref.path !== 'string' || !KEPT_PICTURE_RE.test(ref.path)) return { refused: 'not a file PixelRiver keeps for the Workshop' };
    rel = ref.path;
  } else {
    const p = ref.path;
    if (typeof p !== 'string' || !p || p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.includes('\\') || p.split('/').some((s) => s === '..' || s === '.' || s === '') || p.split('/')[0].toLowerCase() === '.pixelriver') return { refused: 'not a path in the game' };
    rel = p;
  }
  const ext = path.extname(rel).toLowerCase();
  // a file shown as text may be of any type and size: only its head is read (textOf)
  if (as === 'text') return Number.isInteger(ref.bytes) && ref.bytes >= 0 ? rel : { refused: 'no size' };
  if (!(as === 'mesh' ? MESH_EXT : as === 'sound' ? SOUND_EXT : PICTURE_EXT).has(ext)) return { refused: `not a ${as}` };
  if (!Number.isInteger(ref.bytes) || ref.bytes < 0 || ref.bytes > (as === 'mesh' ? MAX_MESH_BYTES : MAX_PICTURE_BYTES)) return { refused: 'too large' };
  return rel;
}

/** Each picture's address as last worked out, by its file's stat: a file that did not change is not checked again (the server checks it when it serves it). */
const sources = new Map<string, { stamp: string; src: string | null }>();

/**
 * The address of a picture on the page (`f/<n>?v=<hash>`): its index, handed out from the Workshop's range for that file
 * with that hash, is never given to anything else in the life of this process (once the range is used up, no new
 * picture is shown); null when the picture is not served (pictureFile says why).
 */
export function pictureSrc(projectRoot: string, ref: PictureRef, as: ServedAs = 'picture'): string | null {
  const root = path.resolve(projectRoot);
  const rel = pictureRel(ref, as);
  if (typeof rel !== 'string') return null;
  const key = `${root}\n${as}\n${JSON.stringify(ref)}`;
  const stamp = statOf(path.join(root, ...rel.split('/')));
  const had = sources.get(key);
  if (had && had.stamp === stamp) return had.src;
  const src = pictureSrcNow(root, ref, as);
  sources.set(key, { stamp, src });
  return src;
}

/** A mesh's address for the model viewer, as pictureSrc gives a picture's: a kept take or a shipped file of this game, a .glb only. */
export const meshSrc = (projectRoot: string, ref: PictureRef): string | null => pictureSrc(projectRoot, ref, 'mesh');

/** pictureSrc, worked out now. */
function pictureSrcNow(root: string, ref: PictureRef, as: ServedAs): string | null {
  const got = pictureFile(root, ref, as);
  if (!('file' in got)) return null;
  const v = ref.hash.replace(/^sha256:/, '').slice(0, 12);
  if (!/^[0-9a-f]{12}$/.test(v)) return null;
  const n = workshopIndex(`${got.file}\n${ref.hash}`);
  if (n === null) return null;
  pictures.set(n, { root, ref, as });
  return `f/${n}?v=${v}`;
}

/** Each file's content hash as last read, by its stat: a file that did not change is not read again. */
const hashes = new Map<string, { stamp: string; hash: string | null }>();
/** A file's content hash now (hash.mts, by the name `name` gives its kind), or null when it cannot be read. */
export function fileHashNow(file: string, name: string = file): string | null {
  const stamp = statOf(file);
  if (stamp === '-') return null;
  const had = hashes.get(file);
  if (had && had.stamp === stamp) return had.hash;
  const hash = safe<string | null>(() => hashFile(file, name).hash, null);
  hashes.set(file, { stamp, hash });
  return hash;
}

/** The file a picture's index serves now: the one it was handed out for, still a picture as checked then, with the very bytes named (its hash); else null. */
function servedPicture(root: string, ref: PictureRef, as: ServedAs): string | null {
  const got = pictureFile(root, ref, as);
  return 'file' in got && fileHashNow(got.file, ref.kind === 'take' ? ref.take : ref.path) === ref.hash ? got.file : null;
}

/**
 * Home's file list with the Workshop's pictures of this game put at their indices (the rest of the list as it was). Each
 * is an entry whose `file` is checked when the server reads it: the file the index was handed out for, as it was then
 * (pictureFile) and with the hash its address named; else '' (no file: the server answers 404).
 */
export function addWorkshopFiles<T>(list: Array<T | string | { readonly file: string } | null | undefined>, projectRoot: string): Array<T | string | { readonly file: string } | null | undefined> {
  const root = path.resolve(projectRoot);
  for (const [n, p] of pictures) {
    if (p.root !== root) continue;
    const { ref, as } = p;
    list[n] = { get file() { return servedPicture(root, ref, as) ?? ''; } };
  }
  return list;
}

// ------------------------------------------------------------------------------------------------- the Workshop's text files

/** The most of a text file the Workshop shows: its head, said as such. */
export const TEXT_HEAD_BYTES = 256 * 1024;
/** How much of a file's head is looked at to tell text from binary. */
const SNIFF_BYTES = 8 * 1024;
/** The files the Workshop may show as text, by number: the game, the file (a run's kept take or a shipped file) and its hash. */
const texts = new Map<number, { root: string; ref: PictureRef }>();
/** Each file's number, by its game, file and hash, for the life of this process. */
const textNumbers = new Map<string, number>();

/**
 * The number a page asks for a file's text by (`api/workshop-text?n=`): handed out only by the server, for a take a run
 * of this game keeps or a file shipped into it (the same rule pictureFile holds a picture to, of any type), else null.
 */
export function textSrc(projectRoot: string, ref: PictureRef): number | null {
  const root = path.resolve(projectRoot);
  if (!('file' in pictureFile(root, ref, 'text'))) return null;
  const key = `${root}\n${JSON.stringify(ref)}`;
  const had = textNumbers.get(key);
  if (had !== undefined) return had;
  const n = textNumbers.size + 1;
  textNumbers.set(key, n);
  texts.set(n, { root, ref });
  return n;
}

/** A file as the Workshop shows it as text: its name, its project path, its size, and its head (`cut`: there is more), or that it is binary. */
export type TextView = { name: string; path: string; bytes: number; kind: 'text'; text: string; cut: boolean } | { name: string; path: string; bytes: number; kind: 'binary' };

/**
 * The text of the file a number names, read now: only the file it was handed out for in this game, as it was then (the
 * checks pictureFile makes, and the hash its run recorded), at most TEXT_HEAD_BYTES of it; binary (a zero byte in its
 * head, or not UTF-8) is said, never shown. Null when the number names none, or the file is not as recorded.
 */
export function textOf(projectRoot: string, n: number): TextView | null {
  const t = Number.isInteger(n) ? texts.get(n) : undefined;
  if (!t || t.root !== path.resolve(projectRoot)) return null;
  const got = pictureFile(t.root, t.ref, 'text');
  const name = t.ref.kind === 'take' ? t.ref.take : t.ref.path;
  if (!('file' in got) || fileHashNow(got.file, name) !== t.ref.hash) return null;
  const rel = t.ref.kind === 'take' ? `${RUNS_DIR.split(path.sep).join('/')}/${t.ref.run}/${t.ref.take}` : t.ref.path;
  const head = Buffer.alloc(Math.min(t.ref.bytes, TEXT_HEAD_BYTES));
  const fd = safe(() => openSync(got.file, 'r'), null);
  if (fd === null) return null;
  let read = 0;
  try {
    read = readSync(fd, head, 0, head.length, 0);
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
  const bytes = head.subarray(0, read);
  const base = { name: name.split('/').at(-1) ?? name, path: rel, bytes: t.ref.bytes };
  if (bytes.subarray(0, SNIFF_BYTES).includes(0)) return { ...base, kind: 'binary' };
  const cut = t.ref.bytes > read;
  // a head cut inside a character drops that character's first bytes (at most three), never the file's own bad bytes
  for (let drop = 0; drop <= (cut ? 3 : 0); drop++) {
    const text = safe(() => new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, bytes.length - drop)), null);
    if (text !== null) return { ...base, kind: 'text', text, cut };
  }
  return { ...base, kind: 'binary' };
}

// ------------------------------------------------------------------------------------------------- words

/** "the brass lantern" / "the sprite": what a run makes, in a few words (its name, else its aspect, else its recipe's title). */
export function subjectWords(cur: RunNow): string {
  if (cur.header.subject !== null) return `the ${cur.header.subject.trim().replace(/^the\s+/i, '')}`;
  const what = (cur.header.aspect ?? cur.model.recipe.title).replace(/[-_]+/g, ' ').trim().toLowerCase().replace(/^the\s+/, '');
  return `the ${what}`;
}

/** The person's art approval rule in their words, for the run's aspect. */
export function ruleWords(rule: ApprovalRule | null, aspect: string | null, unconfirmed = false): string {
  if (!rule) return unconfirmed ? 'You gave your own rule for approving the art, and your agent has not yet said it back to you, so every result comes to you until it has.' : 'You have not said yet how much of the art you want to approve, so every result comes to you.';
  const mode = aspect !== null && Object.hasOwn(rule.aspects, aspect) ? rule.aspects[aspect] : rule.mode;
  if (mode === 'all') return 'You asked to approve all of the art yourself.';
  if (mode === 'none') return 'You asked your agent to approve the art.';
  if (mode === 'early') return aspect === null ? 'You approve the early art, and a result made for no aspect always comes to you.' : 'You review the first result for each art group and setup. Changed settings, partial runs and brought files still need your review.';
  return `Your own rule: “${rule.words ?? ''}”.`;
}

/** The person's rule as this machine grants it (null: unset), and whether it holds their own words not yet confirmed. */
export function ruleOf(root: string, env: Env): { rule: ApprovalRule | null; unconfirmed: boolean } {
  const s = approvalSetting(root, env);
  const rule = 'rule' in s ? s.rule : null;
  const art = safe(() => readProject(root).art, null);
  const mode = isRecord(art) && isRecord(art.approval) ? art.approval.mode : null;
  return { rule, unconfirmed: rule === null && mode === 'words' };
}

/** A provider's name as a page says it: `OpenAI` for openai (recipes/spend.mts, where a plan's cost names them too). */
export { providerName };
/**
 * What a run's paid steps use, in words and with no figure (figures stay in `pixelriver services spend`): "Uses your
 * OpenAI account", "Uses a paid service of yours", or that it uses none. `steps` narrows it to some steps.
 */
export function costWords(cur: RunNow, steps: readonly string[] | null = null): string {
  const names = new Set<string>();
  const before = new Set<string>();
  let paid = false;
  for (const s of cur.view.steps) {
    if (steps !== null && !steps.includes(s.id)) continue;
    const m = cur.model.steps.get(s.id);
    if (m?.contract?.paid !== true) continue;
    // a step a fork reused was paid for in the run it came from: its provider is on the reuse line
    if (m.reused) {
      const p = m.reused.provider;
      const id = isRecord(p) && typeof p.id === 'string' ? p.id : null;
      before.add(id ? providerName(id) : 'a paid service of yours');
      continue;
    }
    if (!m.attempts.length) continue;
    paid = true;
    for (const a of m.attempts) {
      const p = a.finished?.provider;
      const id = isRecord(p) && typeof p.id === 'string' ? p.id : null;
      if (id) names.add(providerName(id));
    }
  }
  const earlier = before.size ? ` What it reused was paid for in the earlier run it came from (${[...before].join(' and ')}).` : '';
  if (names.size) return `Uses your ${[...names].join(' and ')} account${names.size > 1 ? 's' : ''}.${earlier}`;
  if (paid) return `Uses a paid service of yours.${earlier}`;
  return before.size ? `This run spends nothing more.${earlier}` : 'Uses no paid service: nothing is spent.';
}

// ------------------------------------------------------------------------------------------------- rows and hand-overs

/** A wait as a turn row reads it: what it is, in the owner's words and an agent's. */
export type RowFacts = RecipeRow;

/** A row as it is kept between processes (the subject that decides it, beside the row). */
type RowDraft = RowFacts & { what: string };

/** The Workshop's words (the measures a failed check names), shared with its pages. */
const WORDS = workshopLogic();

/** Each run's place (its thing, its name and number there), the game read once for every row of one reading. */
type Places = (run: string) => RunPlace | null;
/** The places of one reading of the rows: the runs read at the first row that asks, then each answer from that read. */
function placesOnce(root: string): Places {
  let read: Places | null = null;
  return (run) => safe(() => (read ??= runPlaces(root))(run), null);
}

/** A run as Home's rows name it: its thing and its number there ("green slime", "Run 7"); no number when it has none, never its id. */
function rowTag(places: Places, run: string, cur: RunNow): { thing: string; run: string } {
  const tag = places(run);
  return { thing: tag ? tag.name : subjectWords(cur).replace(/^the /, ''), run: tag ? `Run ${tag.n}` : '' };
}

/** What a failed check failed on, in a few words (its finish's measures; else its code in words). */
function failedSay(cur: RunNow, check: string): string {
  const fin = cur.model.steps.get(check)?.attempts.filter((a) => !a.stale && a.finished).at(-1)?.finished ?? null;
  const d = fin && isRecord(fin.details) ? fin.details.failed : null;
  const measures = Array.isArray(d) ? d.flatMap((x) => (isRecord(x) && typeof x.measure === 'string' ? [x.measure] : [])) : [];
  const code = fin && isRecord(fin.error) && typeof fin.error.code === 'string' ? fin.error.code : null;
  // a check that named none: the one reading of what it measured (measuresFrom, as the Workshop's data reads it)
  return WORDS.failWords({ check, code, measures: measures.length ? measures : fin ? WORDS.measuresFrom(fin.measured, fin.resolved).map((m) => m.measure) : [] }, false);
}

/**
 * The row of one wait on the person, in the word rules: the thing and what to do ("green slime · approve?"), the run
 * ("Run 7") and what decides it in a few words; Home adds the age. The sentence an agent reads stays in `subject` and
 * `facts`.
 */
function rowOf(places: Places, w: HomeWait, together: readonly ResultWait[] = []): RowDraft {
  const what = subjectWords(w.cur);
  const subject = `${what.replace(/^the /, '')} in run ${w.run}`;
  const tag = rowTag(places, w.run, w.cur);
  const line = (...parts: string[]) => parts.filter(Boolean).join(' · ');
  if (w.kind === 'take') {
    const n = w.candidates.length + w.cut;
    const long = `${n} takes of ${tag.thing}${tag.run ? `, ${tag.run}` : ''}: pick the one that goes on. Picking spends nothing.`;
    return { what, long, id: rowId(w), kind: 'take', title: `${tag.thing} · pick one`, detail: line(tag.run, `${n} takes`), subject, facts: `${n} takes at step ${w.step}${w.cut ? ` (Home shows ${w.candidates.length})` : ''}`, since: w.since, button: 'Pick', to: `/review/${w.review}`, reopen: `pixelriver recipe status ${w.run}`, stamp: `${w.run}:${w.step}` };
  }
  if (together.length > 1) {
    const n = together.length;
    return {
      what, long: `${n} parts of ${tag.thing}${tag.run ? `, ${tag.run}` : ''}, wait for your approval. Approving or setting one aside spends nothing.`, id: rowId(w), kind: 'result', title: `${tag.thing} · approve ${n}?`, detail: line(tag.run, `${n} parts`),
      subject, facts: `${n} results: ${together.map((x) => x.result).join(', ')}`, since: w.since, button: 'Review', to: `/review/${w.review}`, reopen: `pixelriver recipe status ${w.run}`, stamp: `${w.run}:${w.result}`,
    };
  }
  const failed = w.cur.view.results.find((r) => r.name === w.result)?.failedChecks[0] ?? null;
  // a run of several results: the result's name beside the thing
  const size = /(\d+)x(\d+)/.exec(w.result);
  const thing = w.cur.model.recipe.results.length > 1 ? `${tag.thing} ${size ? WORDS.sizeWords(size[0]) : w.result}` : tag.thing;
  const failure = failed ? failedSay(w.cur, failed) : '';
  // checks the run was asked to skip never ran: said beside the approval, never read as passed
  const res = w.cur.view.results.find((r) => r.name === w.result);
  const notChecked = res ? notCheckedOf(w.cur.header, res) : null;
  const long = `${thing}${tag.run ? `, ${tag.run}` : ''}, waits for your approval${failure ? `: its check failed (${failure}), so only you can approve it` : ''}${notChecked ? `. ${notChecked.say}` : ''}. Approving or setting it aside spends nothing.`;
  return {
    what, long, id: rowId(w), kind: 'result', title: `${thing} · approve?`,
    detail: line(tag.run, failure, notChecked ? 'not checked' : ''),
    subject, facts: `result ${w.result}${failed ? ` · ${checkName(failed)} failed` : ''}${notChecked ? ` · ${notChecked.say}` : ''}`, since: w.since, button: 'Review', to: `/review/${w.review}`, reopen: `pixelriver recipe status ${w.run}`, stamp: `${w.run}:${w.result}`,
  };
}

/**
 * The row of an open run whose paid call may have gone through (it waits on the owner: they check their account
 * before the agent asks again), or none. It opens the run's dock in the Workshop.
 */
function unclearRows(places: Places, id: string, cur: RunNow): RowDraft[] {
  const on = cur.view.waitsOn;
  if (!on || on.kind !== 'unclear') return [];
  const tag = rowTag(places, id, cur);
  const thing = places(id)?.thing ?? null;
  const what = subjectWords(cur);
  return [{
    what, long: `A paid call of ${tag.thing}${tag.run ? `, ${tag.run}` : ''} may have gone through: check your account before your agent asks again.`, id: `unclear:${id}:${on.step}`, kind: 'unclear', title: `${tag.thing} · check account`, detail: [tag.run, 'paid call unclear'].filter(Boolean).join(' · '),
    subject: `${what.replace(/^the /, '')} in run ${id}`, facts: `a paid call of step ${on.step} may have gone through: the owner checks their account before it is asked again`,
    since: cur.events.at(-1)?.at ?? null, button: 'Check', to: thing ? `/workshop/thing/${encodeURIComponent(thing)}/run/${id}` : '/workshop', reopen: `pixelriver recipe status ${id}`, stamp: `${id}:${on.step}`,
  }];
}

/**
 * The rows of the run requests the agent asked the owner about in chat (`asked`): each waits for the owner's word there.
 * Read from the request store each time (its changes are not in the runs' stamps the kept rows follow).
 */
export function requestRowFacts(projectRoot: string, env: Env = process.env): RowFacts[] {
  const root = path.resolve(projectRoot);
  const asked = safe(() => runRequestViews(root), []).filter((q) => q.state === 'asked');
  const KIND: Readonly<Record<string, string>> = { run: 'new run', reroll: 're-roll', fork: 'fork', continue: 'continue', approval: 'approval rule' };
  const places = placesOnce(root);
  return asked.map((q) => {
    const about = q.run ?? q.parentRun;
    const tag = about ? places(about) : null;
    // a request for another approval rule is named by its kind: the owner's own words stay in the dock, never a title
    const name = q.kind === 'approval' ? 'Approval rule' : tag ? tag.name : q.name ?? 'new thing';
    return {
      long: `Your agent asked you about your ${Object.hasOwn(KIND, q.kind) ? KIND[q.kind] : q.kind} request${tag ? ` of Run ${tag.n}` : ''} in chat: it waits for your word there.`,
      id: `request:${q.n}`, kind: 'request', title: `${name} · asks you`, detail: [Object.hasOwn(KIND, q.kind) ? KIND[q.kind] : q.kind, tag ? `Run ${tag.n}` : ''].filter(Boolean).join(' · '),
      subject: `request ${q.n} (${q.kind}${about ? ` of run ${about}` : ''})`, facts: 'your agent asked about it in chat: it waits for the owner\'s word there',
      since: q.since, button: 'Answer', to: `/workshop/request/${q.n}`, reopen: 'pixelriver recipe requests', stamp: `${q.n}:${q.since}`,
    };
  });
}

/** The drafts as rows. */
function finishRows(drafts: readonly RowDraft[]): RowFacts[] {
  return drafts.map(({ what: _what, ...r }) => r);
}

/** What the rows file holds: the rows and the state of the game they were read from (recipe-rows.mts gameStamp). */
type RowsFile = { schema: 2; game: string; rows: RowFacts[] };

/** One reading of the game's rows: the rules (read at the first open run) and the runs' places, each read once. */
type RowsRead = { rules: () => Rules; places: Places };
function rowsRead(root: string, env: Env): RowsRead {
  let rules: Rules | null = null;
  return { rules: () => (rules ??= rulesOf(root, env, approvalSetting(root, env))), places: placesOnce(root) };
}
/** The rows of one run, as every reader works them out: one per wait on the person now, the parts of one piece of work together (a sent one waits for the agent), and an unclear paid call's. */
function runDrafts(root: string, id: string, env: Env, read: RowsRead): RowDraft[] {
  const cur = openRunNow(root, id);
  if (!cur) return [];
  const rules = read.rules();
  const waits = safe(() => waitsOfRun(root, id, cur, env, rules), [] as HomeWait[]).filter((w) => w.state === 'wait');
  const rows = waits.flatMap((w) => {
    const together = w.kind === 'result' ? togetherWith(w, waits) : [];
    return together.length > 1 && together[0] !== w ? [] : [rowOf(read.places, w, together)];
  });
  return [...rows, ...safe(() => unclearRows(read.places, id, cur), [])];
}
const byTo = (a: RowDraft, b: RowDraft) => (a.to < b.to ? -1 : a.to > b.to ? 1 : 0);

/**
 * The rows: the ones kept in ROWS_FILE while the game is as they were read (recipe-rows.mts gameStamp: a row follows more
 * than its own run); else every run's (a sealed one from its last line), and the file is written again when nothing
 * changed while they were read (recipe-rows.mts reads it with stats alone: the status line's usual case).
 */
export function recipeRowFacts(root: string, env: Env = process.env): RowFacts[] {
  const abs = path.resolve(root);
  const kept = cachedRecipeRows(abs, env);
  if (kept) return kept;
  const game = gameStamp(abs, env);
  const read = rowsRead(abs, env);
  const rows = finishRows(runIds(abs).filter((id) => RUN_ID_RE.test(id)).flatMap((id) => runDrafts(abs, id, env, read)).sort(byTo));
  if (gameStamp(abs, env) === game) safe(() => writeJsonAtomic(path.join(abs, ROWS_FILE), { schema: 2, game, rows } satisfies RowsFile), undefined);
  return rows;
}

/**
 * The rows of one run, as Home has them: the kept rows while the game is as they were read, else that run's worked out
 * by the same function from the same state (runDrafts), so a command's link and Home's row never disagree; a command
 * that prints one run's link reads no other run's waits.
 */
export function runRowFacts(projectRoot: string, run: string, env: Env = process.env): RowFacts[] {
  const abs = path.resolve(projectRoot);
  if (!RUN_ID_RE.test(run) || !runIds(abs).includes(run)) return [];
  const kept = cachedRecipeRows(abs, env);
  if (kept) return kept.filter((r) => r.stamp.startsWith(`${run}:`));
  return finishRows(runDrafts(abs, run, env, rowsRead(abs, env)).sort(byTo));
}

/** Home's trail lines for the person's answers the fold ignored (open runs): one each, with the fold's reason. */
export function ignoredTrail(root: string, env: Env = process.env): Array<{ at: string; kind: string; text: string; to: string | null }> {
  return scanRuns(root, env).waits.flatMap((w) => (w.ignored ? [{
    at: w.ignored.at, kind: 'Recipe',
    text: `Your ${w.ignored.kind === 'pick' ? 'pick' : w.ignored.kind === 'approve' ? 'approval' : 'set-aside'} of ${subjectWords(w.cur)} was not taken: ${w.ignored.why}`,
    to: `/review/${w.review}`,
  }] : []));
}

/** The hand-overs given already (`<run>/<choice>`). */
function readHanded(root: string): string[] {
  const v: unknown = safe(() => JSON.parse(readFileSync(path.join(root, HANDED_FILE), 'utf8')), null);
  return isRecord(v) && Array.isArray(v.handed) ? v.handed.filter((x): x is string => typeof x === 'string') : [];
}

/**
 * What Home's own worker made of an answer it went on from (finishInHome): the answer folded as given (`taken`), or
 * ignored with the fold's reason; and the run as it stands once that worker left: the path its result shipped to, its
 * seal, what it waits on (null when sealed or waiting on no one), and `next`, the steps still to run that the worker did
 * not start (one not marked as local work, a paid retry that fell due: the agent's `recipe advance` runs them).
 */
export type HomeFinished = { taken: boolean; why: string | null; shipped: string | null; sealed: string | null; waits: string | null; next: string[] };
/**
 * A person's answer given in Home that a wait can hand over: the row it answers, and the choice; `late`: a set-aside of a
 * result that shipped already (no row waited for it); `finished` when Home went on from it itself.
 */
export type HomeAnswer = { id: string; kind: 'take' | 'result'; subject: string; run: string; name: string; choice: NonNullable<ChoiceEntry['choice']>; out: string | null; late?: true; finished?: HomeFinished };

/**
 * The answers the person gave in Home that no wait handed over yet, of the kinds asked for (all kinds when none are
 * named): a sent wait's answer, and a set-aside of a result that shipped (a `result`).
 */
export function homeAnswers(root: string, env: Env = process.env, kinds: readonly string[] | null = null): HomeAnswer[] {
  const handed = new Set(readHanded(root));
  const finishing = readFinishing(root);
  // an answer Home went on from waits while its worker is at it or still starting; one it never started is the agent's
  const going = (run: string, name: string) => {
    const at = finishing.get(`${run}/${name}`);
    return at !== undefined && (Date.now() - Date.parse(at) < FINISH_START_MS || safe(() => lockState(root, run).held, false));
  };
  const scan = scanRuns(root, env);
  const fromScan = scan.waits.flatMap((w): HomeAnswer[] => {
    const c = w.choice;
    if (w.state !== 'sent' || !c?.choice || c.choice.via !== 'home' || handed.has(`${w.run}/${c.name}`) || going(w.run, c.name) || (kinds !== null && !kinds.includes(w.kind))) return [];
    return [{ id: rowId(w), kind: w.kind, subject: `${subjectWords(w.cur).replace(/^the /, '')}${w.kind === 'result' && w.cur.model.recipe.results.length > 1 ? `, its result ${w.result}` : ''} in run ${w.run}`, run: w.run, name: c.name, choice: c.choice, out: w.kind === 'result' ? (w.cur.view.results.find((r) => r.name === w.result)?.out ?? null) : null }];
  });
  return [...fromScan, ...scan.late.filter((x) => !handed.has(`${x.run}/${x.name}`) && (kinds === null || kinds.includes(x.kind))), ...finishingAnswers(root, handed, finishing, kinds)];
}

// ------------------------------------------------------------------------------------------------- Home goes on itself

/** The answers Home went on from itself (`<run>/<choice>`, with when), the newest MAX_HANDED, written under a file lock. */
export const FINISHING_FILE = path.join('.pixelriver', 'recipes', 'home-finishing.json');
/**
 * How long an answer Home went on from is left to its worker before a wait hands it over as one the agent folds: a
 * worker that never took the run's lock in that time did not start (the hand-over then says what is true: the advance).
 */
const FINISH_START_MS = 30_000;

/** The answers Home went on from, by `<run>/<choice>`, with the time it started each worker. */
function readFinishing(root: string): Map<string, string> {
  const v: unknown = safe(() => JSON.parse(readFileSync(path.join(root, FINISHING_FILE), 'utf8')), null);
  const list = isRecord(v) && Array.isArray(v.started) ? v.started : [];
  return new Map(list.flatMap((x) => (isRecord(x) && typeof x.answer === 'string' && typeof x.at === 'string' ? [[x.answer, x.at] as const] : [])));
}

/** Whether Home went on from the answer `choice` of `run` itself (finishInHome started its worker): no agent needs to act on it. */
export const homeGoesOn = (projectRoot: string, run: string, choice: string): boolean => readFinishing(path.resolve(projectRoot)).has(`${run}/${choice}`);

/** Record that Home goes on from an answer (before its worker starts): the hand-over then says what the worker did. */
function markFinishing(root: string, run: string, choice: string, now: Date): void {
  const file = path.join(root, FINISHING_FILE);
  withFileLock(`${file}.lock`, () => {
    const all = [...readFinishing(root)].filter(([k]) => k !== `${run}/${choice}`).map(([answer, at]) => ({ answer, at }));
    writeJsonAtomic(file, { schema: 1, started: [...all, { answer: `${run}/${choice}`, at: now.toISOString() }].slice(-MAX_HANDED) });
  });
}

/** What starts a run's worker for Home: recipes/worker.mts startWorker (a test passes its own through the page's `deps`). */
export type StartWorker = (root: string, run: string, opts: { env: NodeJS.ProcessEnv; spend: boolean }) => unknown;

/**
 * Home goes on from the person's answer it just wrote (their approval of a result, or of several on one word, or their pick of a take) when the run
 * may (recipes/worker.mts homeFinishBlock: all it has left is local work, and nothing waits on someone): the answer is recorded as
 * one Home goes on from, then the run's worker is started as `recipe advance` starts it, with `--no-spend`, detached
 * (Home never waits on it). The run's lock decides between it and any other worker or command: a second one leaves.
 * Returns whether it started, and why not.
 */
export function finishInHome(projectRoot: string, run: string, choice: string | readonly string[], env: Env = process.env, { start = startWorker, now = new Date() }: { start?: StartWorker; now?: Date } = {}): { started: boolean; why: string | null } {
  const root = path.resolve(projectRoot);
  const why = safe<string | null>(() => homeFinishBlock(root, run, choice), 'the run could not be read');
  if (why !== null) return { started: false, why };
  try {
    for (const name of typeof choice === 'string' ? [choice] : choice) markFinishing(root, run, name, now);
    start(root, run, { env: { ...env }, spend: false });
    return { started: true, why: null };
  } catch (err) {
    return { started: false, why: String(errorMessage(err) ?? err) };
  }
}

/**
 * The answers Home went on from that no wait handed over yet, once they are folded (taken, or ignored with the fold's
 * reason) and the run's worker has left (its lock free), with what the run is then: a wait never hands one over between
 * the fold and the steps after it, so the end it tells is the true one. One not folded yet is homeAnswers' (the scan's,
 * once its worker is not at it).
 */
function finishingAnswers(root: string, handed: ReadonlySet<string>, finishing: ReadonlyMap<string, string>, kinds: readonly string[] | null): HomeAnswer[] {
  return [...finishing.keys()].flatMap((answer): HomeAnswer[] => {
    if (handed.has(answer)) return [];
    const [run, name] = answer.split('/');
    // the worker (or any command) still holds the run: what it does next is not known yet
    if (safe(() => lockState(root, run).held, false)) return [];
    const cur = safe(() => runNow(root, run), null);
    const c = cur ? safe(() => readChoices(root, run), [] as ChoiceEntry[]).find((x) => x.name === name)?.choice : null;
    if (!cur || !c || (c.kind !== 'approve' && c.kind !== 'pick')) return [];
    const kind = c.kind === 'pick' ? 'take' : 'result';
    if (kinds !== null && !kinds.includes(kind)) return [];
    const fold = cur.events.find((e) => e.choice === name);
    const r = c.result !== null ? cur.view.results.find((x) => x.name === c.result) : undefined;
    const base = { id: kind === 'take' ? `take:${run}:${c.step ?? ''}` : `result:${run}:${c.result ?? ''}`, kind, subject: `${subjectWords(cur).replace(/^the /, '')}${kind === 'result' && cur.model.recipe.results.length > 1 ? `, its result ${c.result ?? ''}` : ''} in run ${run}`, run, name, choice: c, out: r?.out ?? null } as const;
    if (!fold) return [];
    const ignored = fold.type === 'choice-ignored';
    const v = cur.view;
    return [{ ...base, finished: { taken: !ignored, why: ignored && typeof fold.why === 'string' ? fold.why : null, shipped: r?.shipped?.path ?? null, sealed: v.sealed, waits: v.sealed === null && v.waitsOn !== null ? waitsOnWords(v.waitsOn) : null, next: v.sealed === null && v.waitsOn === null ? v.next : [] } }];
  });
}

/**
 * What a wait says of an answer Home went on from itself: what its worker did, and that nothing is left for the agent
 * when that is so; when the run neither is sealed nor waits on anyone, what is left and the command that runs it.
 */
function finishedLines(a: HomeAnswer, f: HomeFinished): string[] {
  const run = a.run;
  if (!f.taken) return [`Home started run ${run}'s worker on it, and the fold did not take it: ${f.why ?? 'no reason given'}; pixelriver recipe status ${run} shows the run`];
  // the worker stopped before work it does not start (local work alone): the agent's advance runs it
  const open = f.sealed === null && f.waits === null;
  const left = f.next.length ? `step ${f.next.join(', ')} ${f.next.length === 1 ? 'is' : 'are'} still to run, which Home's worker does not start (it runs local work alone)` : `run ${run} waits on no one and has nothing ready to run; pixelriver recipe status ${run} says why`;
  const next = f.next.length ? [`next: pixelriver recipe advance ${run} (it runs step ${f.next.join(', ')} and goes on)`] : [];
  if (a.choice.kind === 'approve') {
    if (f.shipped !== null) return [`Home started run ${run}'s worker on it: result ${a.choice.result ?? ''} is shipped to ${f.shipped}${f.sealed ? ` and the run is sealed ${f.sealed}` : ''}, so nothing is left to do for it`];
    if (open) return [`Home started run ${run}'s worker on it: the approval is folded and result ${a.choice.result ?? ''} is not shipped yet: ${left}`, ...next];
    return [`Home started run ${run}'s worker on it: the approval is folded and result ${a.choice.result ?? ''} is not shipped yet; run ${run} ${f.sealed ? `is sealed ${f.sealed}` : `waits on ${f.waits ?? 'no one'}`}; pixelriver recipe status ${run} says why and what ships it`];
  }
  if (open) return [`Home started run ${run}'s worker on it: the pick is folded and ${left}`, ...next];
  return [`Home started run ${run}'s worker on it: the pick is folded and the steps after it ran (none can spend); run ${run} ${f.sealed ? `is sealed ${f.sealed}` : `now waits on ${f.waits ?? 'no one'}`}; pixelriver recipe status ${run} shows it`];
}

/**
 * Take the answers for a hand-over, exactly once across every wait: under the file lock, each answer of `pick` (all of
 * them when `pick` is null) that no wait has handed over is marked handed and returned. `note` says when the mark could
 * not be written (the next wait may then give the same answer again).
 */
export function claimHomeAnswers(root: string, env: Env, pick: (a: HomeAnswer) => boolean = () => true): { answers: HomeAnswer[]; note: string | null } {
  const file = path.join(root, HANDED_FILE);
  const fresh = () => homeAnswers(root, env).filter(pick);
  try {
    return withFileLock(`${file}.lock`, () => {
      const answers = fresh();
      if (!answers.length) return { answers, note: null };
      const all = [...new Set([...readHanded(root), ...answers.map((a) => `${a.run}/${a.name}`)])].slice(-MAX_HANDED);
      try {
        writeJsonAtomic(file, { schema: 1, handed: all });
        return { answers, note: null };
      } catch (err) {
        return { answers, note: `the hand-over could not be marked in ${HANDED_FILE.split(path.sep).join('/')} (${errorMessage(err)}), so the next wait may give the same answer again` };
      }
    });
  } catch (err) {
    return { answers: fresh(), note: `the hand-over could not take its lock on ${HANDED_FILE.split(path.sep).join('/')} (${errorMessage(err)}), so the next wait may give the same answer again` };
  }
}

/** A take in the words the agent reads: `attempt 1 take 2` (and the run that holds it). */
const takeWords = (t: TakeRef) => `attempt ${t.attempt}${t.index !== undefined ? ` take ${t.index}` : ''}${t.run ? ` of run ${t.run}` : ''}`;

/** What `turn wait` prints for the answers it hands over: each answer, then the command that folds each run's (it runs nothing). */
export function handOverText(answers: readonly HomeAnswer[], note: string | null): { data: unknown; text: string; exitCode: number } {
  const lines: string[] = [];
  // several approvals of one run with the same words (the parts of one piece of work) are said once
  const told = new Set<HomeAnswer>();
  for (const a of answers) {
    const c = a.choice;
    const words = c.why ? `; their words: "${c.why}"` : '';
    if (told.has(a)) continue;
    const same = c.kind === 'approve' ? answers.filter((b) => b.run === a.run && b.choice.kind === 'approve' && b.choice.why === c.why && b.choice.replaces?.run === c.replaces?.run) : [];
    if (same.length > 1) {
      for (const b of same) told.add(b);
      lines.push(`the owner approved ${same.length} results of run ${a.run} in Home (${same.map((b) => b.choice.result ?? '').join(', ')})${c.replaces ? `, where the page said they replace ${c.replaces.run !== null ? `run ${c.replaces.run}'s files` : 'the files'} at their paths (each is replaced while it is the one the page showed)` : ''}${words}`);
      continue;
    }
    if (c.kind === 'pick') lines.push(`the owner picked ${c.take ? takeWords(c.take) : 'a take'} at step ${c.step ?? ''} of run ${a.run} in Home${words}`);
    else if (c.kind === 'approve') lines.push(`the owner approved result ${c.result ?? ''} of run ${a.run} in Home${c.replaces ? `, where the page said it replaces ${c.replaces.run !== null ? `run ${c.replaces.run}'s file` : 'the file'} at its path (that file is replaced while it is the one the page showed)` : ''}${words}`);
    else if (a.late) lines.push(`the owner set result ${c.result ?? ''} of run ${a.run} aside in Home after its approval (the shipped file stays in the game until a new one replaces it)${words}`);
    else lines.push(`the owner set result ${c.result ?? ''} of run ${a.run} aside in Home${words}`);
  }
  // an answer Home went on from itself says what its worker did; the rest name the advance that folds them
  const done = answers.filter((a) => a.finished?.taken && a.finished.shipped !== null && a.choice.kind === 'approve');
  const doneOf = new Map(done.map((a) => [a.run, done.filter((b) => b.run === a.run)] as const));
  for (const [run, them] of doneOf) if (them.length > 1) lines.push(`Home started run ${run}'s worker on them: ${them.map((a) => a.finished?.shipped).join(', ')} are shipped${them[0].finished?.sealed ? ` and the run is sealed ${them[0].finished.sealed}` : ''}, so nothing is left to do for them`);
  for (const a of answers) if (a.finished && !((doneOf.get(a.run)?.length ?? 0) > 1 && done.includes(a))) lines.push(...finishedLines(a, a.finished));
  const runs = [...new Set(answers.filter((a) => !a.finished).map((a) => a.run))];
  for (const run of runs) {
    const mine = answers.filter((a) => a.run === run && !a.finished);
    const aside = mine.some((a) => a.choice.kind === 'set-aside');
    const approvals = mine.filter((a) => a.choice.kind === 'approve');
    const noPath = approvals.filter((a) => a.out === null);
    // each kind of answer said once; each approved result with where it ships
    const what = [
      ...(mine.some((a) => a.choice.kind === 'pick') ? [`the pick${mine.filter((a) => a.choice.kind === 'pick').length > 1 ? 's' : ''} and goes on`] : []),
      ...(approvals.length ? [`the approval${approvals.length > 1 ? 's' : ''} and ships ${approvals.map((a) => `result ${a.choice.result ?? ''} to ${a.out ?? 'the path given'}`).join(', ')}`] : []),
      ...(aside ? ['the set-aside'] : []),
    ];
    const whatText = what.length > 1 ? `${what.slice(0, -1).join('; ')}; and ${what[what.length - 1]}` : what.join('');
    // an approval of a result with no path in the game ships nowhere until one is given: said, with what to give
    if (noPath.length) lines.push(`${noPath.map((a) => `result ${a.choice.result ?? ''}`).join(' and ')} of run ${run} ${noPath.length === 1 ? 'has' : 'have'} no path in the game yet, so nothing ships until you give one`);
    lines.push(`next: pixelriver recipe advance ${run}${noPath.map((a) => ` --out ${a.choice.result ?? ''}=<path in the game>`).join('')} (it records ${whatText})${aside ? `; then make it again as they asked: pixelriver recipe fork ${run} --at <step> or a new run` : ''}`);
  }
  if (note) lines.push(`note: ${note}`);
  return { data: { answers: answers.map((a) => ({ run: a.run, kind: a.choice.kind, step: a.choice.step, result: a.choice.result, take: a.choice.take, why: a.choice.why, choice: a.name, ...(a.finished ? { finished: a.finished } : {}) })), note }, text: lines.join('\n'), exitCode: 0 };
}

/**
 * What `turn wait` prints for a recipe row it hands over (`take:<run>:<step>`, `result:<run>:<result>`): that row's answer
 * in Home, claimed once (claimHomeAnswers). Exit 1 when no answer waits to be handed over: another wait took it, or the
 * row went for another reason (the run moved on); the wait then goes on.
 */
export function homeHandOver(root: string, row: string, env: Env = process.env): { data: unknown; text: string; exitCode: number } {
  // the parts of one piece of work are one row, named by its first: the answers given for the others beside it go with it
  const run = /^result:([^:]+):/.exec(row)?.[1] ?? null;
  const got = homeAnswers(root, env).some((a) => a.id === row) ? claimHomeAnswers(root, env, (a) => a.id === row || (run !== null && a.kind === 'result' && a.run === run)) : { answers: [], note: null };
  if (!got.answers.length) return { data: { answers: [] }, text: 'no answer of the owner waits to be handed over for it', exitCode: 1 };
  return handOverText(got.answers, got.note);
}

/** The folders and files Home's data stamp follows for recipe runs: the runs folder, each run's log and choices. */
export function runsStampFiles(root: string): string[] {
  const dir = path.join(root, RUNS_DIR);
  if (!existsSync(dir)) return [dir];
  const ids = safe(() => readdirSync(dir).filter((n) => RUN_ID_RE.test(n)).sort(), [] as string[]);
  return [dir, ...ids.flatMap((id) => [path.join(dir, id, 'events.jsonl'), path.join(dir, id, CHOICES_DIR)])];
}

// ------------------------------------------------------------------------------------------------- a review that stopped waiting

/**
 * What became of a review whose run no longer waits on the person, in the owner's words, or null when the id names no
 * run here, or a run whose wait is the agent's: the run was cancelled or finished (and whether their own answer was
 * left unused), or the step or result moved on (who picked or answered, or that the takes changed).
 */
export function endedWords(root: string, id: string, env: Env = process.env): { title: string; lede: string } | null {
  const p = parseReviewId(id);
  if (!p) return null;
  const cur = safe(() => runNow(root, p.run), null);
  if (!cur) return null;
  const what = subjectWords(cur);
  const { unfolded } = choicesOf(root, p.run, cur);
  const step = p.kind === 'take' ? p.step : null;
  const names = cur.model.recipe.results.map((r) => r.name);
  const result = p.kind === 'result' ? (names.find((n) => resultReviewId(p.run, n, names) === id) ?? null) : null;
  if (step === null && result === null) return null;
  const left = unfolded.some((c) => c.choice?.by === 'person' && (step !== null ? c.choice.kind === 'pick' && c.choice.step === step : c.choice.result === result));
  const unused = left ? ` Your ${step !== null ? 'pick' : 'answer'} was not used.` : '';
  const v = cur.view;
  if (v.cancelled) {
    const why = cur.events.find((e) => e.type === 'cancelled')?.why;
    return { title: `This run of ${what} was cancelled`, lede: `Your agent cancelled it${typeof why === 'string' && why ? `: “${why}”` : ''}.${unused}` };
  }
  if (v.sealed !== null) return { title: `This run of ${what} is finished`, lede: `${v.sealed === 'approved' ? 'Its result was approved and is in the game.' : v.sealed === 'set-aside' ? 'Its result was set aside.' : 'It ended where it was asked to stop.'}${unused}` };
  if (step !== null) {
    const m = cur.model.steps.get(step);
    if (!m || m.kind !== 'choose') return null;
    const state = v.steps.find((s) => s.id === step)?.state;
    const last = m.picks.at(-1);
    if (state === 'done' && last) return { title: `A take of ${what} was picked`, lede: last.by === 'person' ? 'You picked it, and your agent has it.' : last.by === 'only-take' ? 'There was one take only, so it went on by itself.' : 'Your agent picked it, as your rules say.' };
    if (state === 'pick') return null; // a pick that is the agent's: no review
    return { title: `The takes of ${what} changed`, lede: 'Your agent is making more takes. When they are there, the pick comes back to you.' };
  }
  const r = v.results.find((x) => x.name === result);
  if (r?.approved) return { title: `${what.charAt(0).toUpperCase()}${what.slice(1)} was approved`, lede: r.approved.by === 'person' ? 'You approved it.' : 'Your agent approved it, as your rules say.' };
  if (r?.setAside) return { title: `${what.charAt(0).toUpperCase()}${what.slice(1)} was set aside`, lede: r.setAside.by === 'person' ? 'You set it aside.' : 'Your agent set it aside.' };
  if (r?.ready && r.take !== null) return null; // an approval that is the agent's: no review
  return { title: `${what.charAt(0).toUpperCase()}${what.slice(1)} is being made again`, lede: 'What you were shown changed: your agent is working on it. When it is ready, it comes back to you.' };
}

// ------------------------------------------------------------------------------------------------- what both pages say

/** One stage of the run's strip as a page shows it: its word, what it says, and whose it is. */
export type StageWord = { word: string; says: string; tone: 'you' | 'done' | 'later' | 'skipped' | 'bad' };

/**
 * The run's stages in recipe order (steps that share a stage word are one), each by the title its recipe gives it (else
 * its word) with what it says: `here` is the step that waits on the person (its stage says `youSay`), and `after` closes
 * the strip with a stage of the person's own (the approval).
 */
export function stagesOf(cur: RunNow, here: string | null, youSay: string, after: { word: string; says: string } | null = null): StageWord[] {
  const out: Array<StageWord & { key: string; steps: string[] }> = [];
  const titles = stageTitlesRead(cur.model.recipe)?.titles ?? new Map<string, string>();
  let seenHere = here === null;
  for (const s of cur.view.steps) {
    const tone: StageWord['tone'] = s.id === here ? 'you' : s.state === 'skipped' ? 'skipped' : s.state === 'failed' ? 'bad' : s.state === 'done' ? 'done' : 'later';
    const says = s.id === here ? youSay : tone === 'skipped' ? 'skipped' : tone === 'bad' ? (s.kind === 'check' ? 'a check failed' : 'failed') : tone === 'done' ? (s.reused ? 'kept from an earlier run' : s.kind === 'choose' ? 'picked' : s.kind === 'check' ? 'passed' : 'done') : seenHere ? 'after you' : 'not yet';
    if (s.id === here) seenHere = true;
    const last = out.at(-1);
    if (last && last.key === s.stage) {
      last.steps.push(s.id);
      // the stage reads as its most pressing step: the person's, a failure, work still to come
      const rank = { you: 4, bad: 3, later: 2, done: 1, skipped: 0 };
      if (rank[tone] > rank[last.tone]) Object.assign(last, { tone, says });
      continue;
    }
    out.push({ key: s.stage, word: titles.get(s.stage) ?? s.stage, says, tone, steps: [s.id] });
  }
  const strip: StageWord[] = out.map(({ word, says, tone }) => ({ word, says, tone }));
  if (after) strip.push({ ...after, tone: 'you' });
  return strip;
}

/**
 * What a file's measured facts say: `16×16 px · 1-bit alpha · 12 colours`, `a 3D model (GLB) · 1,200 faces`; '' for
 * none. `faces: false` leaves a model's faces to a page that shows them as a number of their own.
 */
export function factWords(facts: unknown, opts: { faces?: boolean } = {}): string {
  if (!isRecord(facts)) return '';
  const parts: string[] = [];
  if (facts.kind === 'image') {
    if (isInt(facts.width) && isInt(facts.height)) parts.push(`${facts.width}×${facts.height} px`);
    if (facts.alpha === 'binary') parts.push('1-bit alpha');
    else if (facts.alpha === 'soft') parts.push('soft edges');
    else if (facts.alpha === 'none') parts.push('no transparency');
    if (isInt(facts.colours)) parts.push(`${facts.colours} colours`);
    if (isInt(facts.frames) && facts.frames > 1) parts.push(`${facts.frames} frames`);
  } else if (facts.kind === 'mesh') {
    parts.push(`a 3D model${typeof facts.format === 'string' ? ` (${facts.format.toUpperCase()})` : ''}`);
    if (isInt(facts.faces) && opts.faces !== false) parts.push(`${facts.faces.toLocaleString('en-GB')} faces`);
    if (isInt(facts.materials)) parts.push(`${facts.materials} ${facts.materials === 1 ? 'material' : 'materials'}`);
    if (facts.rigged === true) parts.push(`rigged${isInt(facts.clipCount) && facts.clipCount ? `, ${facts.clipCount} clips` : ''}`);
  } else if (facts.kind === 'audio') {
    parts.push(`a sound${typeof facts.seconds === 'number' ? ` of ${facts.seconds.toFixed(1)} s` : ''}`);
  } else if (facts.kind === 'data' || facts.kind === 'file') parts.push('a file');
  return parts.join(' · ');
}

/** A picture's width and height from its facts, or null. */
export function sizeOf(facts: unknown): { w: number; h: number } | null {
  return isRecord(facts) && facts.kind === 'image' && isInt(facts.width) && isInt(facts.height) && facts.width > 0 && facts.height > 0 ? { w: facts.width, h: facts.height } : null;
}

/** An option's value as a page shows it: one short line, or null for one not worth a line (unset, a structure). */
export function valueWords(v: unknown): string | null {
  if (v === null || v === undefined || typeof v === 'object') return null;
  if (v === true) return 'yes';
  if (v === false) return 'no';
  const s = String(v).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim();
  return s.length > 120 ? `${s.slice(0, 119)}…` : s;
}

/**
 * A note of a step (the cleaner's word on how it made the result) as a page shows it: one line of plain characters,
 * whole (a note is a sentence; one cut short could lose what it says: that a picture was resampled), bounded only
 * against a note that is no sentence at all.
 */
export function noteWords(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim();
  return s ? (s.length > 1000 ? `${s.slice(0, 999)}…` : s) : null;
}

/** An option's name in words: its step type's summary, first letter large, without its aside in brackets. */
export function optionWords(summary: string | null | undefined, name: string): string {
  const s = (summary ?? '').replace(/\s*\([^)]*\)/g, '').trim();
  if (!s) return name;
  const cut = s.length > 60 ? `${s.slice(0, 59).replace(/\s+\S*$/, '')}…` : s;
  return `${cut.charAt(0).toUpperCase()}${cut.slice(1)}`;
}

/**
 * The ground a page draws a sprite on, as it gets it: the capture's address and size, or none (a plain ground), and the
 * scale: the game's (`known`) on a capture, else a whole-number preview scale with the words that say so.
 */
export function groundData(ground: Ground, slot: Slot | undefined) {
  const src = fileSrc(slot);
  return {
    ground: ground.capture && src ? { src, w: ground.capture.w, h: ground.capture.h, words: 'on the newest capture of the game' } : { src: null, w: 0, h: 0, words: 'on a plain ground: the game has no capture yet (pixelriver playtest makes one), so its scale is not known' },
    scale: { k: ground.scale, known: Boolean(ground.capture && src), words: ground.capture && src ? (ground.scale > 1 ? `at the game's scale: each pixel of the sprite is ${ground.scale}×${ground.scale} pixels of its screen` : 'at the game\'s scale') : 'at a preview scale' },
  };
}
