// Choices: every word from outside the run's worker (the agent's from the CLI, the owner's from Home) arrives as a
// file of its own, `runs/<id>/choices/<time>-<random>.json`, written once (a finished temp file hard-linked into place,
// never through a link), and only the process that holds the run's lock folds it into the log. The kinds folded here:
//   pick    { kind, step, take, by, why?, at, via }   a take of a choose's candidates
//   reroll  { kind, step, by, at, via }                one more attempt of a tool step, or a new round of agent
//                                                      work whose submissions were used up
//   resend  { kind, step, attempt, by, at, via }       the one way an unclear paid attempt is sent again: it answers
//                                                      that attempt, and is folded only while it is the step's latest
//                                                      and unclear
//   submit  { kind, step, files, how?, by, at, via }   the agent's work for an agent step: its files, already copied to
//                                                      `runs/<id>/submitted/<output>/` (writeSubmission), each with its
//                                                      hash; `how`: the steps the agent says it took, in order, one line
//                                                      each, kept in its attempt's details
//   cancel  { kind, why, by, at, via }                 the run ends, sealed `cancelled`
//   approve { kind, result, take, by, why?, rule?, out?, replace?, at, via }
//                                                      the result's take approved (`approved`), when it is still the
//                                                      result's current take; `out` the path it ships to
//   set-aside { kind, result, take, by, why?, at, via } the result set aside (`set-aside`), nothing shipped for it
//   out     { kind, result, path, replace?, by, at, via } the path a result ships to (an `out` line)
// An approval by the agent or a stand-in is held to the game's art approval rule when it is folded (approval.mts), as a
// pick is held to sourcing.reviewer. What follows an approval (copying the take into the game, the seal, the record and
// the committed receipt) is shipping.mts's, run by whoever holds the lock.
//
// A choice file is read only when it is a plain file directly in the run's choices folder (no link or junction on the
// way, one hard link), at most MAX_CHOICE_BYTES, with exactly the fields of its kind, each of its shape; anything else is
// folded as `choice-ignored`. Who chose is held to the game's rule when it is folded too: a pick `by: 'agent'`
// counts only where sourcing.reviewer is agent, one `by: 'stand-in'` only in a hands-off (granted on this machine) or
// unattended build; `by: 'person'` is the person's, from Home (`via: 'home'`) or relayed by the agent from the CLI.
//
// Folding, under the lock: a run with `cancelled` in its log and no seal (a worker killed between the two) is sealed
// first; then a cancel among the unfolded choices is folded before anything else (after it nothing runs); then the rest,
// in file-name order: a choice no event names yet that fits the run's state becomes its event with `choice` naming the
// file (`picked`; a re-roll's or a resend's `step-started`, which the stepper then runs; a submission's `submitted`, then
// its attempt started and finished through the store, which holds the files to what the step promises); one that does
// not fit becomes `choice-ignored` with the reason. A choice is never folded twice: the events name every file folded. A
// sealed run takes no more: what is left there stays unfolded.
//
// Only the store records the outcome of agent work: a submission's files are kept as takes when they exist and measure as
// the step promises, else the attempt is finished failed with the store's reason (what was measured), and the step is the
// agent's turn again (takes.mts bounds how many times). Nothing the agent writes marks a step done by itself.
import { createHash, randomBytes } from 'node:crypto';
import { constants as fsConstants, copyFileSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { liveCandidateRuns } from '../bakeoff-live.mts';
import { createExclusive } from '../exclusive-file.mts';
import { field, isInt, isRecord } from '../guards.mts';
import { grantedProject } from '../machine-record.mts';
import { CliError } from '../output.mts';
import { foldCase, linkBelowScratch, toPosix } from '../paths.mts';
import { readProject } from '../project-root.mts';
import { pixelriverHome } from '../services/home.mts';
import { cliErr } from '../services/ledger.mts';
import { readAllAssetMeta } from '../services/provenance.mts';
import { handsOffReason } from '../verdicts.mts';
import { approverOf, ruleMisfit, ruleOf } from './approval.mts';
import { committedRunDir } from './committed.mts';
import { hashFile } from './hash.mts';
import { appendEvent, finishStep, listRuns, readRun, recordPick, recordVerdict, RUNS_DIR, sealRun, startStep } from './receipts.mts';
import type { RunLock } from './receipts.mts';
import { CHOICE_RE, ERROR_CODE_RE, HASH_RE, isProjectPath, isTakeRef, PLAIN_NAME_RE, RUN_ID_RE, STEP_ID_RE } from './run-events.mts';
import type { Cause, RunEvent, TakeRef } from './run-events.mts';
import type { RecipeRunHeader } from './run-header.mts';
import { skipAsker, skipWho } from './run-header.mts';
import { runState } from './run-state.mts';
import type { RunView } from './run-state.mts';
// shipping.mts reads runs through this module too: only functions cross, called after both are loaded
import { callFor, finishReusers, replacesMisfit } from './shipping.mts';
import { stepInputs } from './step-inputs.mts';
import { askedSkip, candidatesOf, checkAbove, checkName, runModel, takesOf, madeBy } from './takes.mts';
import type { RunModel } from './takes.mts';

export const CHOICES_DIR = 'choices';
/** The folder of a run the agent's submitted files are copied into, one folder per output. */
export const SUBMITTED_DIR = 'submitted';
/** The kinds of choice folded into a run. */
export const FOLDED_KINDS: readonly string[] = Object.freeze(['pick', 'reroll', 'resend', 'submit', 'cancel', 'approve', 'set-aside', 'out']);
/** The most files one submission holds. */
export const MAX_SUBMITTED_FILES = 64;
/** The largest choice file read. */
export const MAX_CHOICE_BYTES = 64 * 1024;
const NAME_RE = /^\d{8}t\d{9}z-[0-9a-f]{6}\.json$/;
const MAX_WHY = 2000;
/** The most part takes an approval names. */
const MAX_PARTS = 64;
/** The most steps a submission's `how` names, and the longest line of one. */
export const MAX_HOW = 20;
export const MAX_HOW_LINE = 400;

/** The takes of a result's parts as an approval names them (those with a take), from the run's view. */
export function partRefs(r: Pick<RunView['results'][number], 'parts'>): TakeRef[] {
  return r.parts.flatMap((p) => {
    if (!p.take) return [];
    const { hash: _hash, ...ref } = p.take;
    return [ref];
  });
}
/** The fields each kind of choice holds (`why` optional but on a cancel, `take` only on a pick). */
const FIELDS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  pick: ['kind', 'step', 'take', 'by', 'why', 'at', 'via'],
  reroll: ['kind', 'step', 'by', 'why', 'at', 'via'],
  resend: ['kind', 'step', 'attempt', 'by', 'why', 'at', 'via'],
  cancel: ['kind', 'why', 'by', 'at', 'via'],
  approve: ['kind', 'result', 'take', 'parts', 'by', 'why', 'rule', 'out', 'replace', 'replaces', 'at', 'via'],
  'set-aside': ['kind', 'result', 'take', 'by', 'why', 'rule', 'at', 'via'],
  submit: ['kind', 'step', 'files', 'how', 'by', 'why', 'at', 'via'],
  out: ['kind', 'result', 'path', 'replace', 'by', 'why', 'at', 'via'],
});

/** A file the agent submitted: its output, its index in a list output, its copy (project-relative) and that copy's hash and size. */
export type SubmittedFile = { name: string; index?: number; path: string; hash: string; bytes: number };
export type Choice = {
  kind: string; step: string | null; take: TakeRef | null;
  /** The result an approve, set-aside or out names; the path it ships to (an approve's `out`, an out's `path`), and whether a file there may be retired; the part of the rule an approval names. */
  result: string | null; out: string | null; replace: boolean; rule: string | null;
  /**
   * What an approval given on a page that said it replaces the file at the path names: that file's hash as the page showed
   * it (the owner's yes to retire it while it still has that hash), and the run that shipped it (null: a file recorded by
   * hand); null otherwise.
   */
  replaces: { run: string | null; hash: string } | null;
  /**
   * The takes of the result's parts an approval was given for, as shown (null when it names none): a part made again
   * since was never seen, so the approval does not fit then.
   */
  parts: TakeRef[] | null;
  /** A submission's files (null for every other kind). */
  files: SubmittedFile[] | null;
  /** The steps a submission says the agent took, in order, one line each (null when it names none, and for every other kind). */
  how: string[] | null;
  /** The attempt a resend answers (null for every other kind). */
  attempt: number | null;
  by: 'person' | 'agent' | 'stand-in'; why: string | null; at: string; via: 'home' | 'cli';
};
/** A choice file as read: its name, and the choice, or why it is none. */
export type ChoiceEntry = { name: string; choice: Choice | null; problem: string | null };
/** What folding did with one choice; a submission says whether the store kept it (`outcome`) and why not. */
export type Folded = { choice: string; kind: string; as: 'picked' | 'submitted' | 'reopened' | 'cancelled' | 'approved' | 'set-aside' | 'out' | 'ignored'; why?: string; step?: string; outcome?: 'done' | 'failed' };
type Env = Readonly<Record<string, string | undefined>>;

const dirOf = (root: string, run: string) => path.join(root, RUNS_DIR, run, CHOICES_DIR);
const oneLine = (s: string) => !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s);

/** A choice file's content as a choice, or why it is none: exactly the fields of its kind, each of its shape. */
export function choiceOf(v: unknown): { choice: Choice } | { problem: string } {
  if (!isRecord(v)) return { problem: 'it is not a JSON object' };
  const { kind, step, take, files, how, attempt, by, why, at, via, result, rule, replace, replaces, parts } = v;
  const out = kind === 'out' ? v.path : v.out;
  if (typeof kind !== 'string' || !Object.hasOwn(FIELDS, kind)) return { problem: 'its kind is not one PixelRiver knows' };
  const extra = Object.keys(v).filter((k) => !FIELDS[kind].includes(k));
  if (extra.length) return { problem: `a ${kind} has no field ${extra.slice(0, 3).map((k) => k.slice(0, 40)).join(', ')}` };
  if (typeof at !== 'string' || !Number.isFinite(Date.parse(at)) || at.length > 40) return { problem: 'it names no time' };
  if (via !== 'home' && via !== 'cli') return { problem: 'it says neither home nor cli' };
  if (by !== 'person' && by !== 'agent' && by !== 'stand-in') return { problem: 'it names no one who chose' };
  if (why !== undefined && (typeof why !== 'string' || why.length > MAX_WHY || !oneLine(why))) return { problem: 'its why is not one short line' };
  if (kind === 'cancel' && typeof why !== 'string') return { problem: 'a cancel says why' };
  if (step !== undefined && (typeof step !== 'string' || !STEP_ID_RE.test(step))) return { problem: 'its step is no step id' };
  if (take !== undefined && !isTakeRef(take)) return { problem: 'its take is no take' };
  if ((kind === 'pick' || kind === 'reroll' || kind === 'resend' || kind === 'submit') && typeof step !== 'string') return { problem: `a ${kind} names its step` };
  if (kind === 'pick' && take === undefined) return { problem: 'a pick names its take' };
  if (kind === 'resend' && !(isInt(attempt) && attempt >= 1)) return { problem: 'a resend names the attempt it answers' };
  if (kind !== 'pick' && kind !== 'approve' && by === 'stand-in') return { problem: `a ${kind} is never a stand-in's` };
  if (result !== undefined && (typeof result !== 'string' || !PLAIN_NAME_RE.test(result))) return { problem: 'its result is no result name' };
  if ((kind === 'approve' || kind === 'set-aside' || kind === 'out') && typeof result !== 'string') return { problem: `a ${kind} names its result` };
  if ((kind === 'approve' || kind === 'set-aside') && take === undefined) return { problem: `a ${kind} names the take it is given for` };
  if (out !== undefined && !isProjectPath(out)) return { problem: 'its path is not project-relative' };
  if (kind === 'out' && out === undefined) return { problem: 'an out names its path' };
  if (replace !== undefined && replace !== true) return { problem: 'its replace is not true' };
  if (replaces !== undefined && !(isRecord(replaces) && Object.keys(replaces).length === 2 && (replaces.run === null || (typeof replaces.run === 'string' && RUN_ID_RE.test(replaces.run))) && typeof replaces.hash === 'string' && HASH_RE.test(replaces.hash))) return { problem: 'its replaces is not { run, hash }' };
  if (rule !== undefined && (typeof rule !== 'string' || !rule.trim() || rule.length > MAX_WHY || !oneLine(rule))) return { problem: 'its rule is not one short line' };
  if (parts !== undefined && !(Array.isArray(parts) && parts.length <= MAX_PARTS && parts.every((x) => isTakeRef(x)))) return { problem: `its parts are not a list of at most ${MAX_PARTS} takes` };
  let submitted: SubmittedFile[] | null = null;
  if (kind === 'submit') {
    submitted = Array.isArray(files) && files.length > 0 && files.length <= MAX_SUBMITTED_FILES ? files.map(submittedFileOf).filter((f) => f !== null) : [];
    if (!Array.isArray(files) || submitted.length !== files.length || !submitted.length) return { problem: `a submit names 1 to ${MAX_SUBMITTED_FILES} files, each { name, index?, path, hash, bytes }` };
  }
  const howLines = Array.isArray(how) ? how.filter((h): h is string => typeof h === 'string' && h.trim() !== '' && h.length <= MAX_HOW_LINE && oneLine(h)) : null;
  if (how !== undefined && (kind !== 'submit' || !Array.isArray(how) || howLines === null || howLines.length !== how.length || !howLines.length || howLines.length > MAX_HOW)) return { problem: `its how is not a list of 1 to ${MAX_HOW} short lines` };
  return { choice: {
    kind, step: typeof step === 'string' ? step : null, take: isTakeRef(take) ? take : null, files: submitted, how: howLines, attempt: kind === 'resend' && isInt(attempt) ? attempt : null, by, why: typeof why === 'string' ? why : null, at, via,
    result: typeof result === 'string' ? result : null, out: isProjectPath(out) ? out : null, replace: replace === true, rule: typeof rule === 'string' ? rule : null,
    replaces: isRecord(replaces) && typeof replaces.hash === 'string' ? { run: typeof replaces.run === 'string' ? replaces.run : null, hash: replaces.hash } : null,
    parts: Array.isArray(parts) ? parts.filter((x) => isTakeRef(x)) : null,
  } };
}

/** A submitted file as a choice or a `submitted` event names it, or null. */
export function submittedFileOf(v: unknown): SubmittedFile | null {
  if (!isRecord(v) || Object.keys(v).some((k) => !['name', 'index', 'path', 'hash', 'bytes'].includes(k))) return null;
  const { name, index, path: p, hash, bytes } = v;
  if (typeof name !== 'string' || !PLAIN_NAME_RE.test(name) || (index !== undefined && !(isInt(index) && index >= 1)) || !isProjectPath(p) || typeof hash !== 'string' || !HASH_RE.test(hash) || !isInt(bytes) || bytes < 0) return null;
  return { name, ...(isInt(index) ? { index } : {}), path: p, hash, bytes };
}

/**
 * Who the agent picks as in a game: `agent` when its sourcing.reviewer is agent, or (`under: 'rule'`) when the game's art
 * approval rule is that the agent approves all of it (art.approval.mode none, no aspect asked otherwise: who approves
 * every result picks among its takes too); a stand-in for the person (with the reason) in a hands-off build (granted on
 * this machine: grantedProject, as the gates read it) or an unattended run; else the person picks (`person`, with what
 * the setting is in words). `invalid` for a sourcing.reviewer that is none of auto, agent, human, both, and `unreadable`
 * when project.json cannot be read. A recipe run's pick only: a bake-off's pick among candidates is never this rule's
 * (bakeoff.mts agentPickGate holds it, and in a paid bake-off the person picks).
 */
export function agentPicker(root: string, env: Env): { by: 'agent'; under?: 'rule' } | { by: 'stand-in'; reason: string } | { by: 'person'; setting: string } | { invalid: string } | { unreadable: string } {
  let project: Record<string, unknown> | null;
  try {
    project = grantedProject(root, readProject(root), { env });
  } catch (err) {
    return { unreadable: err instanceof Error ? err.message : String(err) };
  }
  const sourcing = project?.sourcing;
  const reviewer = isRecord(sourcing) ? sourcing.reviewer : undefined;
  if (reviewer !== undefined && reviewer !== null && reviewer !== 'auto' && reviewer !== 'agent' && reviewer !== 'human' && reviewer !== 'both') return { invalid: JSON.stringify(reviewer).slice(0, 60) };
  if (reviewer === 'agent') return { by: 'agent' };
  const art = project?.art;
  const { rule } = ruleOf(isRecord(art) ? art.approval : undefined);
  if (rule !== null && rule.mode === 'none' && Object.values(rule.aspects).every((m) => m === 'none')) return { by: 'agent', under: 'rule' };
  const reason = handsOffReason(project, { ...env });
  if (reason) return { by: 'stand-in', reason };
  return { by: 'person', setting: reviewer === 'human' || reviewer === 'both' ? `"${reviewer}"` : reviewer === 'auto' ? '"auto" (it counts as both)' : 'not set (it counts as both)' };
}

/**
 * Who picks among a recipe run's takes, as a choice of its own beside who approves the art: the setting that decides it
 * and its values, in one line (a refusal of the agent's pick, the approval question and project show say it).
 */
export const PICK_SETTING_WORDS = "who picks among a recipe run's takes is a choice of its own beside who approves: sourcing.reviewer=agent lets the agent pick, human, both or auto (or none set) leave picks to the person (pixelriver project set sourcing.reviewer=<agent|human|both|auto>), and art.approval.mode=none (the agent approves all the art) lets the agent pick too; a paid bake-off's pick is always the person's";

/** Who picks among a recipe run's takes now, in a few words: the agent, a stand-in, or the person, with the setting that says so. */
export function pickWho(root: string, env: Env): { by: 'agent' | 'stand-in' | 'person' | null; words: string } {
  const p = agentPicker(root, env);
  if ('unreadable' in p) return { by: null, words: `not known: pixelriver/project.json does not read (${p.unreadable})` };
  if ('invalid' in p) return { by: null, words: `not known: sourcing.reviewer is ${p.invalid}, none of auto, agent, human, both` };
  if (p.by === 'agent') return { by: 'agent', words: p.under === 'rule' ? 'the agent, under art.approval.mode none (it approves all the art)' : 'the agent (sourcing.reviewer agent)' };
  if (p.by === 'stand-in') return { by: 'stand-in', words: `the agent as a stand-in for the person (${p.reason})` };
  return { by: 'person', words: `the person (sourcing.reviewer ${p.setting})` };
}

/**
 * Write a choice for a run: a new file in its choices folder, written once (an exclusive create) and never through a
 * link. Returns its name. Refused for a run that does not exist (`receipt-not-found`) and through a link (`scratch-link`).
 */
export function writeChoice(projectRoot: string, run: string, choice: Omit<Choice, 'at' | 'step' | 'take' | 'why' | 'files' | 'how' | 'attempt' | 'result' | 'out' | 'replace' | 'rule' | 'replaces' | 'parts'> & { step?: string; take?: TakeRef; parts?: TakeRef[]; why?: string; files?: SubmittedFile[]; how?: string[]; attempt?: number; result?: string; out?: string; path?: string; replace?: true; rule?: string; replaces?: { run: string | null; hash: string } },{ now = new Date() }: { now?: Date } = {}): string {
  const root = path.resolve(projectRoot);
  if (!RUN_ID_RE.test(run)) throw cliErr(`"${run.slice(0, 60)}" is not a run id`, 'receipt-not-found', 'pixelriver recipe status lists the open runs');
  let isDir = false;
  try {
    isDir = statSync(path.join(root, RUNS_DIR, run)).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) throw cliErr(`there is no run ${run} in ${toPosix(RUNS_DIR)}`, 'receipt-not-found', 'pixelriver recipe status lists the open runs');
  const dir = dirOf(root, run);
  const body = { ...choice, at: now.toISOString() };
  const stamp = now.toISOString().replace(/[-:.]/g, '').toLowerCase();
  for (let tries = 0; tries < 8; tries++) {
    const name = `${stamp}-${randomBytes(3).toString('hex')}.json`;
    const file = path.join(dir, name);
    if (linkBelowScratch(file)) throw cliErr(`a link or junction is on the way to ${toPosix(path.relative(root, dir))}, so no choice is written through it`, 'scratch-link', 'make every folder below .pixelriver an ordinary folder inside the project');
    if (createExclusive(file, `${JSON.stringify(body, null, 2)}\n`)) return name;
  }
  throw cliErr(`no new choice file could be made in ${toPosix(path.relative(root, dir))}`, 'file-unwritable', 'check that the run\'s folder is writable');
}

/** One choice file as read, or why it is not read: a link, more than one hard link, too large, not JSON, not a choice. */
function readEntry(dir: string, name: string): ChoiceEntry {
  const file = path.join(dir, name);
  let st;
  try {
    st = lstatSync(file);
  } catch {
    return { name, choice: null, problem: 'it could not be read' };
  }
  if (!st.isFile() || linkBelowScratch(file)) return { name, choice: null, problem: 'it is a link, not a file' };
  if (st.nlink > 1) return { name, choice: null, problem: 'it is a hard link to another file' };
  if (st.size > MAX_CHOICE_BYTES) return { name, choice: null, problem: `it is over ${MAX_CHOICE_BYTES} bytes` };
  let v: unknown;
  try {
    v = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return { name, choice: null, problem: 'it is not JSON' };
  }
  const read = choiceOf(v);
  return 'choice' in read ? { name, choice: read.choice, problem: null } : { name, choice: null, problem: read.problem };
}

/**
 * The steps a run's submit choice file says the agent took (its `how`), read as any choice is; null when the file is no
 * submit choice that names them. A submission whose fold was cut short is finished from its `submitted` line, which
 * names the choice: its words are read back from there.
 */
export function submittedHow(projectRoot: string, run: string, choice: unknown): string[] | null {
  if (typeof choice !== 'string' || !NAME_RE.test(choice) || !RUN_ID_RE.test(run)) return null;
  const read = readEntry(dirOf(path.resolve(projectRoot), run), choice);
  return read.choice?.kind === 'submit' ? read.choice.how : null;
}

/** The temporary file a choice's writer makes before it links the choice into place: `<choice>.<pid>-<hex>.tmp`. */
const TWIN_RE = /^(.+\.json)\.(\d{1,10})-[0-9a-f]{8}\.tmp$/;
/** How long a choice file seen with a second hard link and no twin is left alone: its writer may be removing the twin. */
export const CHOICE_SETTLE_MS = 5_000;

/** Whether a process with this id is running now (a check, never a signal sent). */
function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err instanceof Error && 'code' in err && err.code === 'EPERM');
  }
}

/**
 * Every choice file of a run, in name (time) order; none when there is no choices folder, or it is reached through a
 * link. A choice its writer is still making is left out, to be read at the next look: one whose temporary twin is
 * beside it (the writer links the finished twin into place, then removes it), and one with a second hard link and no
 * twin that is younger than a moment. Any other file with a second hard link is refused as one.
 */
export function readChoices(projectRoot: string, run: string, { now = Date.now() }: { now?: number } = {}): ChoiceEntry[] {
  const dir = dirOf(path.resolve(projectRoot), run);
  if (linkBelowScratch(dir)) return [];
  let all: string[];
  try {
    all = readdirSync(dir);
  } catch {
    return [];
  }
  const making = new Set(all.flatMap((n) => TWIN_RE.exec(n)?.[1] ?? []));
  const names = all.filter((n) => NAME_RE.test(n) && CHOICE_RE.test(n) && !making.has(n)).sort();
  return names.flatMap((name) => {
    try {
      const st = lstatSync(path.join(dir, name));
      if (st.isFile() && st.nlink > 1 && now - st.mtimeMs < CHOICE_SETTLE_MS) return [];
    } catch {
      // readEntry says it could not be read
    }
    return [readEntry(dir, name)];
  });
}

/**
 * Remove the temporary twins a choice's writer left when it stopped between linking the choice and removing the twin
 * (or before linking it): a twin whose writer's process is not running, or that is older than a moment (a writer removes
 * its twin at once). Called by the run's lock holder before it folds; a choice its twin held back is then read.
 */
export function clearDeadTwins(projectRoot: string, run: string, { now = Date.now() }: { now?: number } = {}): string[] {
  const dir = dirOf(path.resolve(projectRoot), run);
  if (linkBelowScratch(dir)) return [];
  let all: string[];
  try {
    all = readdirSync(dir);
  } catch {
    return [];
  }
  const cleared: string[] = [];
  for (const n of all) {
    const m = TWIN_RE.exec(n);
    if (!m) continue;
    const file = path.join(dir, n);
    try {
      const st = lstatSync(file);
      if (!st.isFile() || (pidAlive(Number(m[2])) && now - st.mtimeMs < CHOICE_SETTLE_MS)) continue;
      rmSync(file, { force: true });
      cleared.push(n);
    } catch {
      // gone already, or not removable now: the next look tries again
    }
  }
  return cleared;
}

/**
 * A person's set-aside of a result after its run was sealed approved: never folded, shown, and handed to the agent once;
 * `remake`: the run that makes the result again (takeUpSetAsides), or null.
 */
export type LateSetAside = { name: string; result: string; why: string | null; at: string; via: string; handled: boolean; remake: Remake | null };
/** The file beside a choice that says the agent was told of it. */
const handledFile = (root: string, run: string, name: string) => path.join(dirOf(root, run), `${name.replace(/\.json$/, '')}.handled.json`);

/**
 * The person's set-asides of a run sealed `approved`: set-aside choices `by: 'person'` that no event names (a sealed
 * run takes no append), each with whether `recipe advance` has handed it to the agent (`<name>.handled.json` beside it).
 * None for a run that is not sealed approved.
 */
export function lateSetAsides(projectRoot: string, run: string): LateSetAside[] {
  const root = path.resolve(projectRoot);
  const r = readRun(root, run);
  // a sealed approved run, or an open one whose result shipped: the person's word on a result in the game
  if (!r || (r.state !== 'approved' && r.state !== 'open')) return [];
  const done = foldedNames(r.events);
  const shipped = shippedNames(r.events);
  const local: LateSetAside[] = r.committed ? [] : readChoices(root, run).flatMap((c) => {
    const ch = c.choice;
    if (!ch || done.has(c.name) || ch.kind !== 'set-aside' || ch.by !== 'person' || ch.result === null || !shipped.has(ch.result)) return [];
    let handled = false;
    try {
      handled = lstatSync(handledFile(root, run, c.name)).isFile();
    } catch {
      handled = false;
    }
    return [{ name: c.name, result: ch.result, why: ch.why, at: ch.at, via: ch.via, handled, remake: null }];
  });
  // the same words as the committed values carry them (a checkout with no .pixelriver knows them): told already
  const kept = committedLateWords(root, run).filter((w) => !local.some((l) => l.name === w.name) && shipped.has(w.result));
  return [...local, ...kept].map((l) => ({ ...l, remake: remakeOf(root, run, l.name, l.result, r.events) }));
}

// ------------------------------------------------------------------------------------------- a set-aside's remake

/**
 * The run that makes a set-aside result again, recorded when it started (takeUpSetAsides), and where it stands: `open`
 * (at work), `shipped` (its result shipped: the set-aside is answered), or how it ended without shipping it (`set
 * aside`, `cancelled`, `ended`; also a run that is no longer on this machine).
 */
export type Remake = { run: string; state: 'open' | 'shipped' | 'set aside' | 'cancelled' | 'ended' };
/** The file beside a set-aside choice that names the run making its result again (a later remake writes it anew). */
const remakeFile = (root: string, run: string, name: string) => path.join(dirOf(root, run), `${name.replace(/\.json$/, '')}.remake.json`);
/** The results a run's log says shipped, each with its path (the main file). */
const shippedPaths = (events: readonly RunEvent[]) => new Map(events.flatMap((e) => (e.type === 'shipped' && typeof e.result === 'string' && e.part === undefined && typeof e.path === 'string' ? [[e.result, e.path] as const] : [])));

/**
 * Whether a set-aside after approval still waits on the agent to make the result again: no run makes it again, or the
 * run that did ended without shipping it (a remake at work or shipped answers it).
 */
export const asideOwed = (l: Pick<LateSetAside, 'remake'>) => l.remake === null || (l.remake.state !== 'open' && l.remake.state !== 'shipped');

/** The remake recorded for a set-aside choice of `run`, where it stands now; null when none was. */
function remakeOf(root: string, run: string, name: string, result: string, events: readonly RunEvent[]): Remake | null {
  let v: unknown;
  try {
    v = JSON.parse(readFileSync(remakeFile(root, run, name), 'utf8'));
  } catch {
    return null;
  }
  if (!isRecord(v) || typeof v.run !== 'string' || !RUN_ID_RE.test(v.run) || v.run === run) return null;
  const r = readRun(root, v.run);
  const h = r?.header;
  if (!r || !h || h.kind !== 'recipe') return { run: v.run, state: 'ended' };
  // the remake's results that stand for this one: the same result of a fork of the run, and any it ships to the same path
  const at = shippedPaths(events).get(result);
  const names = new Set([...(h.parent?.run === run ? [result] : []), ...Object.entries(h.out).filter(([, p]) => at !== undefined && foldCase(p) === foldCase(at)).map(([n]) => n)]);
  if ([...shippedNames(r.events)].some((n) => names.has(n))) return { run: v.run, state: 'shipped' };
  const state = r.state === 'open' ? 'open' : r.state === 'set-aside' ? 'set aside' : r.state === 'cancelled' ? 'cancelled' : 'ended';
  return { run: v.run, state };
}

/** A set-aside a new run takes up: the run and result set aside, and the person's words. */
export type TakenUp = { run: string; result: string; why: string | null };

/**
 * Record a run just made as the remake of every set-aside after approval it makes again, from the moment it starts: a
 * fork of the run makes its results again (not those it leaves to its parent, `outside`), and a run that ships a result
 * to the path another run's result shipped to replaces it. Only a set-aside that still waits on the agent (asideOwed) is
 * taken up; each is marked handed to the agent (markHandled, as `recipe advance` does) and its word carried beside the
 * run's committed values. Returns what it took up.
 */
export function takeUpSetAsides(projectRoot: string, run: string, { outside = [] }: { outside?: readonly string[] } = {}): TakenUp[] {
  const root = path.resolve(projectRoot);
  const h = readRun(root, run)?.header;
  if (!h || h.kind !== 'recipe') return [];
  // the paths of the results it makes (one it leaves to another run is not made again)
  const mine = new Set(Object.entries(h.out).filter(([n]) => !outside.includes(n)).map(([, p]) => foldCase(p)));
  const taken: TakenUp[] = [];
  for (const id of listRuns(root)) {
    if (id === run) continue;
    const other = readRun(root, id);
    if (!other || (other.state !== 'approved' && other.state !== 'open')) continue;
    const shipped = shippedPaths(other.events);
    const remade = (result: string) => (id === h.parent?.run && !outside.includes(result)) || [...shipped].some(([n, p]) => n === result && mine.has(foldCase(p)));
    for (const l of lateSetAsides(root, id)) {
      if (!remade(l.result) || !asideOwed(l)) continue;
      const file = remakeFile(root, id, l.name);
      if (linkBelowScratch(file)) continue;
      const tmp = `${file}.${process.pid}-${randomBytes(4).toString('hex')}.tmp`;
      writeFileSync(tmp, `${JSON.stringify({ choice: l.name, run, at: new Date().toISOString() }, null, 2)}\n`);
      renameSync(tmp, file);
      markHandled(root, id, l.name, { how: `run ${run} makes the result again` });
      commitLateWord(root, id, l);
      taken.push({ run: id, result: l.result, why: l.why });
    }
  }
  return taken;
}

/**
 * The set-asides after approval that `run` makes again (the remake records takeUpSetAsides wrote naming it), each with
 * the person's words: what the remake's own status says, so the agent at work on it reads why it makes it again.
 */
export function remakeTakesUp(projectRoot: string, run: string): TakenUp[] {
  const root = path.resolve(projectRoot);
  const taken: TakenUp[] = [];
  for (const id of listRuns(root)) {
    if (id === run) continue;
    const dir = dirOf(root, id);
    if (linkBelowScratch(dir)) continue;
    let names: string[];
    try {
      names = readdirSync(dir).filter((n) => n.endsWith('.remake.json'));
    } catch {
      continue;
    }
    const mine = names.filter((n) => {
      try {
        const v: unknown = JSON.parse(readFileSync(path.join(dir, n), 'utf8'));
        return isRecord(v) && v.run === run;
      } catch {
        return false;
      }
    });
    if (!mine.length) continue;
    for (const l of lateSetAsides(root, id)) if (mine.includes(path.basename(remakeFile(root, id, l.name)))) taken.push({ run: id, result: l.result, why: l.why });
  }
  return taken;
}

// ------------------------------------------------------------------------------------------- an attempt's purpose

/**
 * Where this machine keeps the purpose a command gave a re-roll or resend it wrote (`recipe reroll`, `recipe advance
 * --resend`): in the PixelRiver home, never in the game folder, by the game's folder, the run and the choice. A choice
 * file alone (one that came with a folder) has none, so no attempt that can spend is started on its word.
 */
function purposeFile(root: string, run: string, choice: string, env: Env): string {
  const game = createHash('sha256').update(path.resolve(root).toLowerCase()).digest('hex').slice(0, 24);
  return path.join(pixelriverHome({ ...env }), 'recipe-attempts', game, run, choice);
}

/** Record the purpose a command gave the re-roll or resend it wrote (or found waiting), on this machine. */
export function giveAttemptPurpose(projectRoot: string, run: string, choice: string, purpose: 'trial' | 'production', env: Env): void {
  const file = purposeFile(projectRoot, run, choice, env);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ run, choice, purpose, at: new Date().toISOString() })}\n`);
}

/** The purpose this machine's command gave a re-roll or resend choice, or null (a choice file alone). */
export function attemptPurpose(projectRoot: string, run: string, choice: string, env: Env): 'trial' | 'production' | null {
  try {
    const v: unknown = JSON.parse(readFileSync(purposeFile(projectRoot, run, choice, env), 'utf8'));
    return isRecord(v) && v.run === run && v.choice === choice && (v.purpose === 'trial' || v.purpose === 'production') ? v.purpose : null;
  } catch {
    return null;
  }
}

/**
 * Whether one more attempt of `step` can lead to step `id`: `id` is made from it, or its `when` names a check that is (a
 * step skipped by a check's outcome runs when the attempt turns that outcome).
 */
export function leadsTo(model: Pick<RunModel, 'statics' | 'steps'>, step: string, id: string): boolean {
  if (model.statics.get(id)?.has(step) === true) return true;
  const w = model.steps.get(id)?.step.when;
  return w !== null && w !== undefined && 'step' in w && (w.step === step || model.statics.get(w.step)?.has(step) === true);
}

/**
 * Whether one more attempt of a step can spend: the step itself, or a step it can lead to that has not been paid in
 * this run yet, one skipped by a condition the attempt can turn included (never one after the step the run stops at).
 */
export function attemptCanSpend(cur: Pick<RunNow, 'model' | 'view'>, step: string): boolean {
  const below = cur.view.steps.filter((v) => v.id !== step && v.state !== 'done' && v.skipped !== 'stop-at' && leadsTo(cur.model, step, v.id)).map((v) => v.id);
  return [step, ...below].some((id) => cur.model.steps.get(id)?.contract?.paid === true);
}

/** A re-roll or resend choice that waits: it can spend and no command on this machine gave it a purpose. */
export type WaitingAttempt = { choice: string; step: string; cause: 'reroll' | 'resend'; attempt: number | null };

/** The re-roll and resend choices of a run that wait on a purpose (attemptPurpose), in order. */
export function waitingAttempts(projectRoot: string, cur: RunNow, env: Env): WaitingAttempt[] {
  return unfoldedChoices(projectRoot, cur.header.id, cur.events).flatMap((c) => {
    const ch = c.choice;
    if (!ch || (ch.kind !== 'reroll' && ch.kind !== 'resend') || ch.step === null) return [];
    const misfit = ch.kind === 'resend' ? resendMisfit(cur.model, cur.view, ch.step, ch.attempt ?? 0) : rerollMisfit(cur.model, cur.view, ch.step);
    if (misfit !== null || cur.model.steps.get(ch.step)?.kind === 'agent' || !attemptCanSpend(cur, ch.step) || attemptPurpose(projectRoot, cur.header.id, c.name, env) !== null) return [];
    return [{ choice: c.name, step: ch.step, cause: ch.kind, attempt: ch.attempt }];
  });
}

/** The file of the person's later words beside a run's committed values (the committed receipt itself never changes). */
export const LATE_WORDS_FILE = 'later-words.json';

/** The person's later words a run's committed values carry (none when there is no such file, or it does not read). */
export function committedLateWords(projectRoot: string, run: string): LateSetAside[] {
  const dir = committedRunDir(projectRoot, run);
  if (!dir) return [];
  let v: unknown;
  try {
    v = JSON.parse(readFileSync(path.join(dir, LATE_WORDS_FILE), 'utf8'));
  } catch {
    return [];
  }
  if (!Array.isArray(v)) return [];
  return v.flatMap((w) => (isRecord(w) && CHOICE_RE.test(String(w.choice)) && typeof w.result === 'string' && PLAIN_NAME_RE.test(w.result) && typeof w.at === 'string' && !Number.isNaN(Date.parse(w.at)) && (w.why === null || (typeof w.why === 'string' && oneLine(w.why)))
    ? [{ name: String(w.choice), result: w.result, why: w.why, at: w.at, via: typeof w.via === 'string' && (w.via === 'home' || w.via === 'cli') ? w.via : 'cli', handled: true, remake: null }] : []));
}

/**
 * Write a person's later word on a shipped result beside the run's committed values, once (a run whose values are not
 * committed has nowhere to carry it; false then). The file is the run's own, written whole through a temporary twin.
 */
export function commitLateWord(projectRoot: string, run: string, word: Pick<LateSetAside, 'name' | 'result' | 'why' | 'at' | 'via'>): boolean {
  const dir = committedRunDir(projectRoot, run);
  if (!dir) return false;
  const all = committedLateWords(projectRoot, run);
  if (all.some((w) => w.name === word.name)) return true;
  const next = [...all.map(({ handled: _h, remake: _r, name, ...w }) => ({ choice: name, ...w })), { choice: word.name, result: word.result, why: word.why, at: word.at, via: word.via, by: 'person' }];
  const file = path.join(dir, LATE_WORDS_FILE);
  const tmp = `${file}.${process.pid}-${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
  renameSync(tmp, file);
  return true;
}

/**
 * Why a set-aside of a result is not taken now, as data (setAsideFit): the run is a candidate of an undecided bake-off
 * (`candidate`, its aspect: the pick decides it); the result is in the game but the run is sealed other than approved, or
 * the result did not ship (`sealed`); the agent's own set-aside of a result in the game (`in-game`: only the person
 * sets it aside after its approval); the person set it aside after its approval already (`said`, when); or the run's
 * state does not fit it (`misfit`, verdictMisfit's reason; `personsApproval`: the agent asked to take back the person's
 * approval of a result with no path yet).
 */
export type SetAsideMisfit =
  | { code: 'candidate'; aspect: string }
  | { code: 'sealed'; sealed: string | null; shipped: boolean }
  | { code: 'in-game' }
  | { code: 'said'; at: string }
  | { code: 'misfit'; why: string; personsApproval: boolean };
/**
 * A set-aside that fits: the take it is given for, and whether it is the person's later word on a result in the game
 * (`late`, with the path the result shipped to).
 */
export type SetAsideFit = { late: true; take: TakeRef; path: string } | { late: false; take: TakeRef };

/**
 * Whether a set-aside of a run's result by the person or the agent is taken now: the one rule `recipe set-aside` and
 * Home's Workshop both hold it to. A run that is a candidate of an undecided bake-off takes none (its pick decides).
 * After the seal, or once the result shipped, it is the person's later word on a result in the game: only for a run
 * sealed approved or still open, a result that shipped with a take, by the person, once (lateSetAsides); it is kept
 * beside the run and never folded. Before that, the result's state must fit (verdictMisfit, which lets the person take
 * any approval back that has not shipped, the agent only its own). `candidates` is the live bake-offs' runs, read when
 * not given.
 */
export function setAsideFit(projectRoot: string, cur: Pick<RunNow, 'header' | 'view'>, result: string, by: 'person' | 'agent', { candidates }: { candidates?: ReadonlyMap<string, string> } = {}): { fit: SetAsideFit } | { misfit: SetAsideMisfit } {
  const run = cur.header.id;
  const aspect = (candidates ?? liveCandidateRuns(projectRoot)).get(run);
  if (aspect !== undefined) return { misfit: { code: 'candidate', aspect } };
  const view = cur.view;
  const r = view.results.find((x) => x.name === result);
  const takeOf = (t: TakeRef & { hash: string }): TakeRef => {
    const { hash: _hash, ...ref } = t;
    return ref;
  };
  if (view.sealed !== null || r?.shipped) {
    if ((view.sealed !== null && view.sealed !== 'approved') || !r?.shipped || !r.take) return { misfit: { code: 'sealed', sealed: view.sealed, shipped: Boolean(r?.shipped) } };
    if (by !== 'person') return { misfit: { code: 'in-game' } };
    const said = lateSetAsides(projectRoot, run).find((l) => l.result === result);
    if (said) return { misfit: { code: 'said', at: said.at } };
    return { fit: { late: true, take: takeOf(r.take), path: r.shipped.path } };
  }
  const misfit = verdictMisfit(cur, result, null, { by });
  if (misfit || !r?.take) return { misfit: { code: 'misfit', why: misfit ?? `result ${result} has no take yet`, personsApproval: r?.approved?.by === 'person' && !r.shipped && by === 'agent' } };
  return { fit: { late: false, take: takeOf(r.take) } };
}

/**
 * Write a set-aside that fits (setAsideFit) as a choice of the run; the person's later word on a result in the game is
 * also carried beside the run's committed values (commitLateWord), so a checkout with no .pixelriver knows it. Returns
 * the choice's name.
 */
export function writeSetAside(projectRoot: string, run: string, fit: SetAsideFit, { result, by, why, via }: { result: string; by: 'person' | 'agent'; why: string; via: 'home' | 'cli' }): string {
  const name = writeChoice(projectRoot, run, { kind: 'set-aside', result, take: fit.take, by, why, via });
  if (fit.late) {
    const written = lateSetAsides(projectRoot, run).find((l) => l.name === name);
    if (written) commitLateWord(projectRoot, run, written);
  }
  return name;
}

/**
 * Mark a person's set-aside after the seal handed to the agent: `<name>.handled.json` beside it, written once; `how`
 * says how (by default `recipe advance` told it; a remake's start says the run that makes it again).
 */
export function markHandled(projectRoot: string, run: string, name: string, { now = new Date(), how = 'recipe advance told the agent to redo the result as a fork of the run' }: { now?: Date; how?: string } = {}): boolean {
  const file = handledFile(path.resolve(projectRoot), run, name);
  if (linkBelowScratch(file)) return false;
  return createExclusive(file, `${JSON.stringify({ choice: name, handled: now.toISOString(), how }, null, 2)}\n`);
}

/** The choice files a run's events already name. */
export function foldedNames(events: readonly RunEvent[]): Set<string> {
  return new Set(events.flatMap((e) => (typeof e.choice === 'string' ? [e.choice] : [])));
}

/** The choices of a run no event names yet (the later kinds included), in order. */
export function unfoldedChoices(projectRoot: string, run: string, events: readonly RunEvent[]): ChoiceEntry[] {
  const done = foldedNames(events);
  // the person's set-aside of a result that shipped is their later word, kept beside the run and never folded
  const shipped = shippedNames(events);
  return readChoices(projectRoot, run).filter((c) => !done.has(c.name) && !(c.choice?.kind === 'set-aside' && c.choice.by === 'person' && c.choice.result !== null && shipped.has(c.choice.result)));
}

/** The results whose main file a run's log says shipped. */
const shippedNames = (events: readonly RunEvent[]) => new Set(events.flatMap((e) => (e.type === 'shipped' && typeof e.result === 'string' && e.part === undefined ? [e.result] : [])));

/**
 * Whether a step's output was used: a step that is no choose has an attempt that counts and reads it. A check whose
 * latest attempt failed does not count as a use: what it checked may be made again, and it is checked again.
 */
export function outputUsed(model: RunModel, step: string): string | null {
  for (const id of model.order) {
    const m = model.steps.get(id);
    if (!m || id === step || m.kind === 'choose') continue;
    const live = m.attempts.filter((a) => !a.stale);
    if (m.kind === 'check' && live.at(-1)?.outcome === 'fail') continue;
    if (m.ancestors.has(step) && live.length) return id;
  }
  return null;
}

/** Why a reused step is not made again (nor picked again) in a fork, and the fork that would. */
function reusedWords(model: RunModel, step: string): string {
  return `step ${step} was reused from the run this one was forked from, so it is not made again in this run: pixelriver recipe fork ${model.header.id} --at ${step} makes it again, with this run's own changes (a fork at an earlier step also does)`;
}

/** Why a pick does not fit the run now, or null. */
export function pickMisfit(model: RunModel, view: RunView, step: string, take: TakeRef): string | null {
  if (view.sealed !== null || view.cancelled) return 'the run is over';
  const m = model.steps.get(step);
  if (!m || m.kind !== 'choose') return `step ${step} is not a choose`;
  const state = view.steps.find((s) => s.id === step)?.state;
  if (state !== 'pick' && state !== 'ready' && state !== 'done') return `step ${step} has nothing to pick among yet`;
  if (m.pickReused) return reusedWords(model, step);
  const user = outputUsed(model, step);
  if (user !== null) return `step ${user} has already used the pick of ${step}`;
  const hit = candidatesOf(model, step).some((t) => t.step === take.step && t.attempt === take.attempt && t.output === take.output && (t.index ?? null) === (take.index ?? null) && t.run === (take.run ?? null));
  return hit ? null : `${take.step} attempt ${take.attempt}${take.index !== undefined ? ` take ${take.index}` : ''} is not one of step ${step}'s candidates`;
}

/**
 * Why a step is not made again in this run because a result it fed has shipped into the game (the result's step or a
 * part's, or a step one of those reads), or null: a shipped result is redone by a fork of the run.
 */
export function shippedFrom(model: RunModel, view: RunView, step: string): string | null {
  // a result counts once any file of it shipped (a part ships before the main file)
  const fed = (from: string) => from === step || model.steps.get(from)?.ancestors.has(step) === true;
  const r = view.results.find((x) => (x.shipped || x.parts.some((p) => p.shipped)) && x.step !== null && (fed(x.step) || x.parts.some((p) => fed(p.step))));
  return r ? `result ${r.name} has shipped to ${r.shipped?.path ?? 'the game'} from what step ${step} made, so it is not made again in this run: fork the run to redo it` : null;
}

/**
 * The choose a step's takes were picked from in this run (it has a pick, or a reused one), or null: once a pick is made,
 * a new take of the step would be offered to no one, so it is not made in this run (a fork at the step makes it again).
 */
export function pickedFrom(model: RunModel, step: string): string | null {
  for (const id of model.order) {
    const m = model.steps.get(id);
    if (m?.kind !== 'choose' || (!m.picks.length && !m.pickReused)) continue;
    const src = m.body?.kind === 'choose' && m.body.from !== null ? m.body.from.split('.')[0] : null;
    if (src === step) return id;
  }
  return null;
}

/** Why a step is not asked again because its takes were picked from, with the fork that makes it again. */
const pickedWords = (model: RunModel, step: string, choose: string) => `step ${choose} has picked among step ${step}'s takes already, so a new take would be offered to no one: pixelriver recipe fork ${model.header.id} --at ${step} makes it again in a new run`;

/** Why a step that can spend is held by a check that failed on what it descends from (takes.mts checkAbove), or null. */
function heldWords(model: RunModel, step: string): string | null {
  const above = checkAbove(model, step);
  return above?.failed ? `step ${step} can spend, and ${checkName(above.check)} failed on what it is made from: it is not run again on that; fork the run at a step the check read to make it again (pixelriver recipe fork ${model.header.id} --at <step>), or cancel the run` : null;
}

/** Why a re-roll does not fit the run now, or null. An unclear step is never re-rolled: that is a resend, with its warning. */
export function rerollMisfit(model: RunModel, view: RunView, step: string): string | null {
  if (view.sealed !== null || view.cancelled) return 'the run is over';
  const m = model.steps.get(step);
  if (!m) return `there is no step ${step}`;
  // the run keeps the skips it was asked for: only a fork runs such a step, and only when asked
  if (askedSkip(m.skipped)) return `step ${step} was ${skipWho(skipAsker(model.header))} (--skip) and this run never runs it: a fork at it does (pixelriver recipe fork ${model.header.id} --at ${step} --unskip ${step})`;
  const shipped = shippedFrom(model, view, step);
  if (shipped !== null) return shipped;
  const held = heldWords(model, step);
  if (held !== null) return held;
  // a reused step's takes are another run's: it is made again only by a fork at it (or earlier)
  if (m.reused || m.pickReused) return reusedWords(model, step);
  const state0 = view.steps.find((s) => s.id === step)?.state;
  if (m.kind === 'agent') return state0 === 'failed' ? null : `step ${step} is agent work, re-rolled only once the store has refused every submission of its round (it is ${state0 ?? 'unknown'})`;
  // a service step is a tool step whose work is a provider's operation: a re-roll makes a new job (a new attempt, a new create)
  if (m.kind !== 'tool' && m.kind !== 'service') return `step ${step} is ${m.kind === 'choose' ? 'a pick' : m.kind === 'check' ? 'a check (re-roll the step it reads)' : 'not a tool step'}, and only a tool or service step or used-up agent work is re-rolled`;
  const state = view.steps.find((s) => s.id === step)?.state;
  // a paid call out (a service step's job open at the provider among them) is collected, never made again beside it
  if (state === 'started' || state === 'calling') return state === 'calling' ? `step ${step} is out on its paid call (its job may be open at the provider): pixelriver recipe advance <run> asks about it and collects it` : `step ${step} is running now`;
  // once what it made was used, or picked from, nothing more is asked of it in this run (a fork at it makes it again)
  const used = outputUsed(model, step);
  if (used !== null) return `step ${used} has already used what ${step} made`;
  const pickedBefore = pickedFrom(model, step);
  if (pickedBefore !== null) return pickedWords(model, step, pickedBefore);
  if (state === 'unclear' || m.attempts.filter((a) => !a.stale).at(-1)?.outcome === 'unclear') return `step ${step}'s paid call may have been billed and never answered: sending it again is a resend, with its warning (pixelriver recipe advance <run> --resend ${step} --trial|--production)`;
  if (!m.attempts.some((a) => !a.stale && a.finished)) return `step ${step} has not run yet`;
  return null;
}

/** How many takes a re-roll of a step asks for: one more beside the candidates that stand, else all it owes. */
export function rerollTakes(model: RunModel, step: string): number {
  const m = model.steps.get(step);
  if (!m) return 1;
  const standing = takesOf(model, step, madeBy(m)[0] ?? '').length;
  return standing > 0 ? 1 : Math.max(1, m.body?.takes ?? 1);
}

/**
 * Why a resend does not fit the run now, or null: only an unclear step is sent again, and only this way; a resend answers
 * one attempt, and fits only while that attempt is the step's latest and unclear (a second resend of the same attempt,
 * or one written before an earlier resend went unclear again, is never sent).
 */
export function resendMisfit(model: RunModel, view: RunView, step: string, attempt: number): string | null {
  if (view.sealed !== null || view.cancelled) return 'the run is over';
  const s = view.steps.find((x) => x.id === step);
  if (!s || !model.steps.get(step)) return `there is no step ${step}`;
  const shipped = shippedFrom(model, view, step);
  if (shipped !== null) return shipped;
  const held = heldWords(model, step);
  if (held !== null) return held;
  const latest = model.steps.get(step)?.attempts.filter((a) => !a.stale).at(-1);
  // a step read through a choose whose takes stand is done with its latest attempt unclear: that attempt may be resent
  // while nothing has used the takes
  if (s.state !== 'unclear' && latest?.outcome !== 'unclear') return `step ${step} is not unclear (it is ${s.state}): only a step whose paid call may have been billed and never answered is sent again with --resend`;
  const user = s.state === 'unclear' ? null : outputUsed(model, step);
  if (user !== null) return `step ${user} has already used what ${step} made: fork the run at ${step} to make it again`;
  const picked = s.state === 'unclear' ? null : pickedFrom(model, step);
  if (picked !== null) return pickedWords(model, step, picked);
  return latest?.attempt === attempt ? null : `the resend answers attempt ${attempt} of step ${step}, and its unclear attempt now is ${latest?.attempt ?? 'none'}: a resend is sent only for the attempt it names`;
}

/** Why a submission does not fit the run now, or null: the step is agent work and it is the agent's turn. */
export function submitMisfit(model: RunModel, view: RunView, step: string): string | null {
  if (view.sealed !== null || view.cancelled) return 'the run is over';
  const m = model.steps.get(step);
  const s = view.steps.find((x) => x.id === step);
  if (!m || !s) return `there is no step ${step}`;
  if (m.kind !== 'agent') return `step ${step} is not agent work: PixelRiver records its outcome itself`;
  return s.state === 'agent' ? null : `step ${step} is not waiting on agent work (it is ${s.state})`;
}

/** Why the submitted files are not the ones written: a copy outside the run's submitted folder, a link, or a changed one. */
function submittedMisfit(root: string, run: string, files: readonly SubmittedFile[]): string | null {
  const base = `${toPosix(RUNS_DIR)}/${run}/${SUBMITTED_DIR}/`;
  for (const f of files) {
    if (!f.path.startsWith(base)) return `the submitted ${f.name} is not in the run's ${SUBMITTED_DIR} folder`;
    const abs = path.join(root, ...f.path.split('/'));
    let ok = false;
    try {
      ok = lstatSync(abs).isFile() && !linkBelowScratch(abs) && hashFile(abs).hash === f.hash;
    } catch {
      ok = false;
    }
    if (!ok) return `the submitted ${f.name} (${f.path}) is gone or changed since it was written`;
  }
  return null;
}

/**
 * Copy the files the agent made into the run's `submitted/<output>/` folder (never through a link, never over a file),
 * each hashed, for a submit choice to name. A list output's files are numbered in the order given.
 * @param files each output's name and the file (absolute, or relative to the project root)
 */
export function writeSubmission(projectRoot: string, run: string, files: ReadonlyArray<{ name: string; list: boolean; file: string }>, { now = new Date() }: { now?: Date } = {}): SubmittedFile[] {
  const root = path.resolve(projectRoot);
  const token = `${now.toISOString().replace(/[-:.]/g, '').toLowerCase()}-${randomBytes(3).toString('hex')}`;
  const seen = new Map<string, number>();
  return files.map((f) => {
    if (!PLAIN_NAME_RE.test(f.name)) throw cliErr(`"${f.name.slice(0, 40)}" is no output name`, 'recipe-submit', 'name an output the step declares');
    const src = path.resolve(root, f.file);
    let st;
    try {
      st = statSync(src);
    } catch {
      st = null;
    }
    if (!st?.isFile()) throw cliErr(`the file for ${f.name} (${toPosix(path.relative(root, src))}) is not a file`, 'file-unreadable', 'make the file, then submit it');
    const index = f.list ? (seen.get(f.name) ?? 0) + 1 : undefined;
    if (index !== undefined) seen.set(f.name, index);
    const ext = path.extname(src);
    const rel = `${toPosix(RUNS_DIR)}/${run}/${SUBMITTED_DIR}/${f.name}/${token}${index !== undefined ? `-${index}` : ''}${/^\.[A-Za-z0-9.]{1,15}$/.test(ext) ? ext : ''}`;
    const abs = path.join(root, ...rel.split('/'));
    if (linkBelowScratch(abs)) throw cliErr(`a link or junction is on the way to ${rel}, so nothing is submitted through it`, 'scratch-link', 'make every folder below .pixelriver an ordinary folder inside the project');
    mkdirSync(path.dirname(abs), { recursive: true });
    copyFileSync(src, abs, fsConstants.COPYFILE_EXCL);
    const { hash, bytes } = hashFile(abs);
    return { name: f.name, ...(index !== undefined ? { index } : {}), path: rel, hash, bytes };
  });
}

/** Whether an error is the run lock's own (lost): it is never an outcome of a step. */
export const isLockLost = (err: unknown) => err instanceof CliError && field(field(err.details, 'error'), 'code') === 'run-lock-lost';

/**
 * Record a submission of agent work under the lock: start an attempt of the step (`kind: 'agent'`, `who: 'agent'`, the
 * inputs it read, hashed), or finish the open one `open` names (a fold cut short), and finish it through the store with
 * the submitted files as its outputs: kept as takes when every declared output is there and measures as promised, else
 * the attempt is `failed` with the store's code and reason (what was measured). `how`, the steps the agent says it
 * took, is kept in the attempt's details (`details.how`): what `recipe capture` drafts a recipe's steps from. The
 * provider's call that made a submitted file's bytes, where its provenance leads to one, is kept there too
 * (`details.calls`: the output, the call's receipt and step type, its provider entry and what it was asked).
 */
export function runSubmission(projectRoot: string, run: string, step: string, files: readonly SubmittedFile[], lock: RunLock, open: number | null = null, how: readonly string[] | null = null): { attempt: number; outcome: 'done' | 'failed'; why: string | null } {
  const root = path.resolve(projectRoot);
  const opts = { lock };
  let attempt = open;
  if (attempt === null) {
    const now = runNow(root, run);
    const m = now?.model.steps.get(step);
    if (!now || !m) throw cliErr(`run ${run} has no step ${step} to submit to`, 'receipt-contract', 'report this as a PixelRiver bug, quoting this line');
    const got = stepInputs(root, now.header, now.model, step);
    const inputs = 'inputs' in got ? got.inputs : [];
    const standing = takesOf(now.model, step, madeBy(m)[0] ?? '').length;
    const cause: Cause = m.attempts.length === 0 ? 'first' : m.retryDue ? 'retry' : standing > 0 && m.body?.takes !== null ? 'take' : 'retry';
    attempt = startStep(root, run, { step, cause, kind: 'agent', stepType: null, variant: m.variant, who: 'agent', options: {}, inputs: inputs.map((i) => ({ name: i.name, file: i.file })) }, opts).attempt;
  }
  const outputs = files.map((f) => ({ name: f.name, ...(f.index !== undefined ? { index: f.index } : {}), file: path.join(root, ...f.path.split('/')), hash: f.hash, bytes: f.bytes }));
  // the provider's call that made each file's bytes, found by following the file's own provenance (shipping.mts
  // callFor): what the record of the run's result says made it (agentMaker)
  const records = files.length ? readAllAssetMeta(root) : [];
  const calls = files.flatMap((f) => {
    const c = callFor(root, f.hash, records);
    return c ? [{ output: f.name, ...(f.index !== undefined ? { index: f.index } : {}), run: c.run, ...(c.type !== null ? { type: c.type } : {}), provider: c.provider, asked: c.asked, ...(c.between.length ? { between: c.between } : {}) }] : [];
  });
  const details = { ...(how?.length ? { how: [...how] } : {}), ...(calls.length ? { calls } : {}) };
  try {
    finishStep(root, run, { step, attempt, outcome: 'done', outputs, ...(Object.keys(details).length ? { details } : {}) }, opts);
    return { attempt, outcome: 'done', why: null };
  } catch (err) {
    if (!(err instanceof CliError) || isLockLost(err)) throw err;
    const raw = field(field(err.details, 'error'), 'code');
    const code = typeof raw === 'string' && ERROR_CODE_RE.test(raw) ? raw : 'submission-refused';
    finishStep(root, run, { step, attempt, outcome: 'failed', error: { code, message: err.message.slice(0, 2000) } }, opts);
    return { attempt, outcome: 'failed', why: err.message };
  }
}

/** A recipe run as read now: header, events, model, view and the damage its log shows (none: it is sound). */
export type RunNow = { header: RecipeRunHeader; events: RunEvent[]; model: RunModel; view: RunView; damaged: string[] };

/** A recipe run as read now; null when it is none or its header or log cannot be read. `fresh`: read past readRun's kept copy. */
export function runNow(root: string, run: string, { fresh = false }: { fresh?: boolean } = {}): RunNow | null {
  const r = readRun(root, run, { fresh });
  if (!r || r.header?.kind !== 'recipe' || r.sealed === null) return null;
  const model = runModel(r.header, r.events);
  if (!model) return null;
  const damaged = r.problems.filter((p) => p.code !== 'cut-tail' && p.code !== 'no-final-newline').map((p) => p.message);
  return { header: r.header, events: r.events, model, view: runState(r.header, r.events), damaged };
}

/**
 * Why an approval or a set-aside of a result does not fit the run now, or null: the run is open and asks approvals (it
 * stops at no step), every step the result comes from is done, the result is not approved or set aside yet, and the
 * take named is still its current take. An approval that names a take also names each take of the result's parts from
 * another step as it was shown (`parts`), and each is still that part's current take: a part made again since was never
 * seen; one folded that names none of them (an older or a hand-written choice) does not fit either, so a result never ships
without a part. A result with a part that has no take is not approved. A set-aside (`aside`, with who gives it) may take back an
 * approval that has not shipped: the person's any approval, the agent's only its own (or a stand-in's); the result is
 * then set aside as if it had never been approved.
 */
export function verdictMisfit(cur: Pick<RunNow, 'header' | 'view'>, result: string, take: TakeRef | null, aside: { by: string } | null = null, parts: readonly TakeRef[] | null = null): string | null {
  const view = cur.view;
  if (view.sealed !== null || view.cancelled) return 'the run is over';
  if (cur.header.stopAt !== null) return `the run stops at step ${cur.header.stopAt} and asks no approval`;
  const r = view.results.find((x) => x.name === result);
  if (!r) return `the run has no result ${result}`;
  if (!r.take) return `result ${result} has no take yet`;
  const missing = aside === null ? r.parts.find((p) => p.take === null) : undefined;
  if (missing) return `result ${result} has no take of its part ${missing.name} (step ${missing.step} made none), so it cannot ship`;
  if (!r.ready) return `the steps result ${result} comes from, and the checks of it, are not all done`;
  const takenBack = r.approved !== null && aside !== null && r.shipped === null && (aside.by === 'person' || r.approved.by !== 'person');
  if (r.approved && !takenBack && aside !== null && r.shipped === null) return `result ${result} was approved by the person: only the person takes that approval back`;
  if (r.approved && !takenBack) return `result ${result} is approved already`;
  if (r.setAside) return `result ${result} is set aside already`;
  const t = r.take;
  const same = (a: TakeRef, b: TakeRef) => a.step === b.step && a.attempt === b.attempt && a.output === b.output && (a.index ?? null) === (b.index ?? null) && (a.run ?? null) === (b.run ?? null);
  if (take && !same(take, t)) return `the take it names is no longer result ${result}'s current take (a re-roll or a retry came after it)`;
  // each part from another step as it was shown (an approval that names a take, or that gives its parts' takes, here an
  // empty list included): a short part is made with the result's own take
  if ((take || parts) && aside === null) {
    for (const p of r.parts) {
      if (!p.take || p.step === t.step) continue;
      const shown = parts?.find((x) => x.step === p.take?.step && x.output === p.take.output);
      if (!shown) return `the approval names no take of its part ${p.name}, so it would ship the result without it`;
      if (!same(shown, p.take)) return `the take of its part ${p.name} it was given for is no longer the part's current take (step ${p.step} made it again since)`;
    }
  }
  return null;
}

/** Why the game's art approval rule does not let this approval count, or null (the person's always counts). */
function approverMisfit(root: string, env: Env, cur: RunNow, result: string, c: Choice): string | 'unreadable' | null {
  if (c.by === 'person') return null;
  const a = approverOf(root, cur, result, env);
  if ('unreadable' in a) return 'unreadable';
  if ('invalid' in a) return `pixelriver/project.json art.approval is no rule: ${a.invalid}`;
  if (a.who === c.by) return null;
  if (a.who !== 'agent' && a.byRule && c.by === 'agent' && c.rule !== null) return ruleMisfit(root, env, c.rule)?.message ?? null;
  if (a.who === 'person') return `${a.why}: the person approves this result`;
  return a.who === 'agent' ? 'the rule lets the agent approve as itself, not as a stand-in' : `in ${a.reason} the agent approves as a stand-in for the person`;
}

/** Why the game's rule does not let this picker's pick count, or null (a pick by the person always counts). */
function pickerMisfit(root: string, env: Env, c: Choice): string | 'unreadable' | null {
  if (c.by === 'person') return null;
  const rule = agentPicker(root, env);
  if ('unreadable' in rule) return 'unreadable';
  if ('invalid' in rule) return `pixelriver/project.json sourcing.reviewer is ${rule.invalid}, which is none of auto, agent, human, both`;
  if (rule.by === c.by) return null;
  return rule.by === 'person' ? `sourcing.reviewer is ${rule.setting}: the person picks, not the agent` : rule.by === 'agent' ? 'sourcing.reviewer is agent: the agent picks as itself, not as a stand-in' : 'in a hands-off or unattended build the agent picks as a stand-in for the person';
}

/**
 * Fold a run's choices under its lock: seal a cancelled run left unsealed, fold a cancel first, then the rest in order,
 * until one needs a step run (a re-roll or a resend that fits, returned for the stepper to start with the choice named)
 * or the run is sealed. A submission is folded here whole (its attempt started and finished through the store). With
 * `attempts: 'leave'` (a command that runs no step) a re-roll or resend that fits is left unfolded for a worker, and what
 * came after it waits too. Returns what was folded, the attempt to run, and what was left.
 */
export function foldChoices(projectRoot: string, run: string, { lock, attempts = 'leave', canRun = () => true, env = process.env, now }: { lock: RunLock; attempts?: 'leave' | 'return'; canRun?: (step: string) => string | true; env?: Env; now?: () => Date }): { folded: Folded[]; attempt: { choice: string; step: string; cause: 'reroll' | 'resend'; repeat: number | null } | null; left: string[] } {
  const root = path.resolve(projectRoot);
  const folded: Folded[] = [];
  const left: string[] = [];
  const at = () => ({ lock, ...(now ? { now: now() } : {}) });
  const first = runNow(root, run);
  if (!first || first.damaged.length || first.view.sealed !== null) return { folded, attempt: null, left };
  // the twins a writer killed while making a choice left: cleared, so the choice they held back is read (a cancel first)
  clearDeadTwins(root, run);
  // a cancel ends the run: sealed approved without the results still unmade when one shipped (its records are then
  // written by whoever ships), else cancelled
  const endAs = (view: RunView) => (view.results.some((r) => r.shipped) ? 'approved' : 'cancelled');
  // a cancel whose seal was never written (its worker was killed between the two) is sealed now
  if (first.view.cancelled) {
    sealRun(root, run, { state: endAs(first.view) }, at());
    return { folded, attempt: null, left };
  }
  const pending = unfoldedChoices(root, run, first.events);
  const cancel = pending.find((c) => c.choice?.kind === 'cancel');
  if (cancel?.choice) {
    appendEvent(root, run, { type: 'cancelled', why: cancel.choice.why ?? '', choice: cancel.name }, at());
    sealRun(root, run, { state: endAs(first.view) }, at());
    // a fork of it already approved commits its receipt now, so it is not left owing it (shipping.mts finishReusers)
    finishReusers(root, run, { env });
    folded.push({ choice: cancel.name, kind: 'cancel', as: 'cancelled' });
    return { folded, attempt: null, left: pending.filter((c) => c !== cancel).map((c) => c.name) };
  }
  // once a re-roll or a resend is left for a worker, what came after it waits too (a pick may name its take)
  let holding = false;
  for (const entry of pending) {
    const cur = runNow(root, run);
    if (!cur || cur.view.sealed !== null || holding) {
      left.push(entry.name);
      continue;
    }
    const ignore = (why: string, kind: string) => {
      appendEvent(root, run, { type: 'choice-ignored', choice: entry.name, why }, at());
      folded.push({ choice: entry.name, kind, as: 'ignored', why });
    };
    const c = entry.choice;
    if (!c) {
      ignore(`not a choice PixelRiver reads: ${entry.problem ?? 'unreadable'}`, 'unknown');
      continue;
    }
    if (c.kind === 'approve' || c.kind === 'set-aside') {
      const result = c.result ?? '';
      // an approval names every part's take it was given for: one written without them (none named) never ships a part short
      const misfit = verdictMisfit(cur, result, c.take, c.kind === 'set-aside' ? { by: c.by } : null, c.kind === 'approve' ? c.parts ?? [] : null);
      const who = misfit === null && c.kind === 'approve' ? approverMisfit(root, env, cur, result, c) : misfit === null && c.by === 'stand-in' ? 'a set-aside is never a stand-in\'s' : null;
      if (who === 'unreadable') {
        left.push(entry.name);
        continue;
      }
      if (misfit !== null || who !== null) {
        ignore(misfit ?? who ?? '', c.kind);
        continue;
      }
      const by = c.by;
      // an approval given on a page that said it replaces the file there is the owner's yes to retire it (a run's files
      // while they are as shipped: the main file with the hash the page showed, each part beside it with the bytes that run shipped
      // there); a file changed since is not replaced (the ship then waits on the path, as without it)
      let replace = c.replace;
      let note: string | null = null;
      if (c.kind === 'approve' && c.replaces !== null && !replace) {
        const where = c.out ?? cur.view.results.find((x) => x.name === result)?.out ?? null;
        note = where === null ? 'the file at its path is not the one the page showed, so it is not replaced' : replacesMisfit(root, cur, result, where, c.replaces);
        if (note === null) replace = true;
      }
      recordVerdict(root, run, { kind: c.kind === 'approve' ? 'approved' : 'set-aside', result, by, ...(c.rule !== null && c.kind === 'approve' ? { rule: c.rule } : {}), ...(c.why !== null ? { why: c.why } : {}), via: c.via, choice: entry.name, ...(c.take ? { take: c.take } : {}), ...(c.kind === 'approve' && c.out !== null ? { out: c.out } : {}), ...(c.kind === 'approve' && replace ? { replace: true } : {}) }, at());
      folded.push({ choice: entry.name, kind: c.kind, as: c.kind === 'approve' ? 'approved' : 'set-aside', ...(note !== null ? { why: note } : {}) });
      continue;
    }
    if (c.kind === 'out') {
      const result = c.result ?? '';
      const r = cur.view.results.find((x) => x.name === result);
      const misfit = cur.view.sealed !== null || cur.view.cancelled ? 'the run is over' : !r ? `the run has no result ${result}` : r.shipped ? `result ${result} is shipped already` : c.out === null ? 'it names no path' : null;
      if (misfit !== null || c.out === null) {
        ignore(misfit ?? 'it names no path', 'out');
        continue;
      }
      appendEvent(root, run, { type: 'out', result, path: c.out, ...(c.replace ? { replace: true } : {}), choice: entry.name }, at());
      folded.push({ choice: entry.name, kind: 'out', as: 'out' });
      continue;
    }
    const step = c.step ?? '';
    if (c.kind === 'pick') {
      const take = c.take;
      const misfit = take ? pickMisfit(cur.model, cur.view, step, take) : 'it names no take';
      const who = pickerMisfit(root, env, c);
      if (who === 'unreadable') {
        left.push(entry.name);
        continue;
      }
      if (misfit !== null || who !== null || !take) {
        ignore(misfit ?? who ?? 'it names no take', 'pick');
        continue;
      }
      recordPick(root, run, { step, take, by: c.by, ...(c.why !== null ? { why: c.why } : {}), via: c.via, choice: entry.name }, at());
      folded.push({ choice: entry.name, kind: 'pick', as: 'picked', step });
      continue;
    }
    if (c.kind === 'submit') {
      const files = c.files ?? [];
      const same = (e: RunEvent) => e.type === 'submitted' && e.step === step && JSON.stringify(e.files) === JSON.stringify(files);
      const misfit = submitMisfit(cur.model, cur.view, step) ?? submittedMisfit(root, run, files) ?? (cur.events.some(same) ? 'these very files were submitted already (a choice file copied under another name)' : null);
      if (misfit !== null) {
        ignore(misfit, 'submit');
        continue;
      }
      appendEvent(root, run, { type: 'submitted', step, files, choice: entry.name }, at());
      // a round a re-roll opened has its attempt open: the submission finishes that one
      const open = cur.model.steps.get(step)?.attempts.at(-1);
      const r = runSubmission(root, run, step, files, lock, open && !open.finished ? open.attempt : null, c.how);
      folded.push({ choice: entry.name, kind: 'submit', as: 'submitted', step, outcome: r.outcome, ...(r.why !== null ? { why: r.why } : {}) });
      continue;
    }
    // a re-roll or a resend: a new attempt, run by the stepper
    const cause = c.kind === 'resend' ? 'resend' : 'reroll';
    const misfit = cause === 'resend' ? resendMisfit(cur.model, cur.view, step, c.attempt ?? 0) : rerollMisfit(cur.model, cur.view, step);
    // a re-roll of used-up agent work opens a new round: an attempt of the agent's, open until it submits
    const am = cur.model.steps.get(step);
    if (misfit === null && cause === 'reroll' && am?.kind === 'agent') {
      const got = stepInputs(root, cur.header, cur.model, step);
      startStep(root, run, { step, cause: 'reroll', kind: 'agent', stepType: null, variant: am.variant, who: 'agent', options: {}, inputs: ('inputs' in got ? got.inputs : []).map((i) => ({ name: i.name, file: i.file })), choice: entry.name }, at());
      folded.push({ choice: entry.name, kind: 'reroll', as: 'reopened', step });
      continue;
    }
    const runnable = misfit === null ? canRun(step) : true;
    if (misfit !== null || runnable !== true) {
      ignore(misfit ?? (runnable === true ? '' : runnable), cause);
      continue;
    }
    // an attempt that can spend starts only on the purpose a command on this machine gave it, never on a file's word:
    // it waits, and what came after it waits too (recipe reroll … --trial|--production starts it, recipe advance --drop
    // drops it)
    if (am && attemptCanSpend(cur, step) && attemptPurpose(root, run, entry.name, env) === null) {
      left.push(entry.name);
      holding = true;
      continue;
    }
    if (attempts === 'leave') {
      left.push(entry.name);
      holding = true;
      continue;
    }
    return { folded, attempt: { choice: entry.name, step, cause, repeat: cause === 'resend' ? c.attempt : null }, left };
  }
  return { folded, attempt: null, left };
}
