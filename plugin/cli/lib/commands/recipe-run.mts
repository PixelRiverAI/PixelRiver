// The forms of `pixelriver recipe` that run a recipe (recipes/stepper.mts does the work, recipes/worker.mts starts and
// watches it):
// `recipe run <id> --input <name>=<value>… [--preset <name>] [--set <step>.<option>=<value>]… [--variant <step>=<id>]…
//   [--from <step> --bring <input>=<path | take>…] [--stop-at <step>] [--aspect <name>] [--batch <label>] [--name
//   "<what it makes>"] [--trial | --production] [--out <result>=<path>]… [--wait <seconds>]`: load and check the recipe
//   (one with a problem is refused), type the inputs (a list as items joined by commas), write a recipe with groups or
//   use steps out for them (recipes/expand.mts: a group's step `<id>-<item>`, a used recipe's `<use id>-<inner id>`; the
//   steps the flags name are the written-out ones, and --set and --variant also take a group step's written id for every
//   item; --out <result>=<path with {item}> names each item's result), make the run (its header pins the recipe, the inputs, the options in force, the
//   variants, the entry step, the brought files, the stop-at step and what it makes: --name, else the base name of the
//   --out path, else the first words of the recipe's first required text input), start its worker and watch. A run
//   that starts at --from skips the entry's ancestors and every earlier step nothing it runs reads (takes.mts
//   beforeEntry), and needs no recipe input only those use (it is refused where a step it runs would lose what a
//   skipped step makes); each --bring (a path, or
//   a take written
//   `<run>:<step>[.<output>][:<attempt>[:<index>]]`) is measured against what the entry's input needs before the run is made.
// `recipe advance <run> [--resend <step> --trial | --production] [--attach <step>=<job id>] [--drop <choice>] [--out
//   <result>=<path> [--replace]] [--wait <seconds>]`: start a worker when the run has work and no live worker holds it,
//   and watch; --resend sends an unclear step's paid call again, once (the only way it is ever sent again, and it can pay
//   again); --attach logs, under the run's lock, the provider job a service step's lost create answer made, named by its
//   id, and the worker polls and collects it (recipes/service-jobs.mts); a re-roll or resend choice that can spend
//   and no command here gave a purpose (a file alone) is never started: --drop drops it; --out gives a result the path it ships to (an approved result waiting on one
//   ships then). A run sealed approved whose records or committed receipt a kill left undone is finished here.
// `recipe status [<run>] [--stand-ins]`: every open run in one line each, or one run step by step in words, a running
//   step's time against the usual time for its type, whether a worker is at it, and what the run waits on with what
//   answers it (for agent work: its instructions, the files to make and the submit command); each service step's
//   provider jobs (until when each is kept, when the provider last answered) and, for a create whose answer was lost, the
//   provider's recent jobs where its card names a task listing (a GET, which spends nothing); --stand-ins lists the picks
//   and approvals a stand-in made for the person (what the person's rule would have sent to them).
// `recipe approve <run> [--result <name> | --all] --by person | --by agent (--rule "<part>" | --why "<reason>") [--out
//   <result>=<path>] [--replace]` and `recipe set-aside <run> [--result <name>] --why "<reason>" --by person | --by
//   agent`: choices as a pick is (--all: one for each result that waits and passed its checks; the others are left, and
//   said); --by agent on an approval is refused unless the game's art approval rule lets the
//   agent approve this result (recipes/approval.mts), and is a stand-in's in a hands-off or unattended build. Once an
//   approval is folded the result ships (recipes/shipping.mts) by whoever holds the lock: copied into the game, the run sealed, its record
//   written and its receipt committed. A path is refused outside the project, through a link, under .pixelriver/, and
//   when it holds another file unless --replace (which retires that file).
// `recipe pick <run> <step> <take> --by agent --why "<reason>" | --by person [--why "<their words>"]`,
//   `recipe reroll <run> <step> [--trial | --production] [--wait <seconds>]`, `recipe submit <run> <step> --file <output>=<path>…
//   [--how "<a step taken>"]…` and `recipe cancel <run> --why "<reason>"`: each writes a choice file (a submission's files copied into the run first); a pick, a
//   submission and a cancel are folded at once when the command can take the run's lock, else by the live worker; a
//   re-roll gets a worker (which folds it and runs the new attempt) and is watched. A submission is kept only when the
//   store finds every declared file and measures it as the step promises.
// `recipe fork <run> --at <step> [--set <step>.<option>=<value>]… [--unset <step>.<option>]… [--preset <name>] [--variant <step>=<id>]… [--input
//   <name>=<value>]… [--aspect] [--batch] [--name "<what it makes>"] [--trial | --production] [--resend <step>] [--out
//   <result>=<path>]… [--wait <seconds>]`: a new run of the parent's pinned recipe (recipes/forks.mts) that runs the
//   step, the steps after it and the checks that did not pass there again and reuses the rest; refused, naming the step
//   to fork at, for a change that would reach a reused step, and for a take it reads that is not on this machine. A fork
//   at a step whose paid call is unclear in the parent sends it again only with --resend <that step>. It keeps the
//   parent's name unless --name gives another. It passes the door a new run passes, then is started and watched as
//   recipe run is.
// A command that watches first says on stderr, at once, which run it watches and that `recipe advance <run>` watches it
// again if the command is stopped. The watch returns when the run waits on something, is finished, sealed or stuck, or
// after --wait (default 100 s): then it says the run is still going. Killing it harms nothing.
//
// Whether a worker is alive is the lock's one rule (run-lock.mts): a fresh heartbeat, or the same process once the
// heartbeat is stale. A command that would act (start a worker, fold a choice) first waits out a worker that stopped
// while its heartbeat is still fresh (its process is gone: waitOutStopped, said on stderr), then judges the holder as a
// takeover does, so a worker that is gone is replaced and never left a choice it cannot fold; status says such a worker
// stopped.
//
// Before a run is made, `recipe run` (and `recipe fork`) works out what it can spend at worst (recipes/spend.mts) and
// says it once, on stderr, then the run id on a line of its own once the run is made; a re-roll and a resend say it
// before their choice is written. A run with a paid step must be --trial or --production, and so must a re-roll or a
// resend that can spend (the run's own start is no consent for a later attempt); a production run or attempt is
// refused while the core-loop gate is not open.
//
// Before a run is made in an attended build, the game must have an art approval rule (art.approval): with none, `recipe
// run` refuses and says to ask the person the question with its four answers (a run that stops at a step asks no
// approval, and needs none).
import { statSync } from 'node:fs';
import path from 'node:path';
import { collectRepeated } from '../args.mts';
import { field, isRecord } from '../guards.mts';
import { argWord, CliError, count, escapeLine, usage } from '../output.mts';
import { toPosix } from '../paths.mts';
import { checkRecipe, givenOfOne, literalFits, parseRef, typeWords } from '../recipes/check.mts';
import { approvalSetting, approverOf, ruleMisfit, standInsOf } from '../recipes/approval.mts';
import type { Approver } from '../recipes/approval.mts';
import { agentPicker, PICK_SETTING_WORDS, pickWho, asideOwed, clearDeadTwins, commitLateWord, giveAttemptPurpose, leadsTo, waitingAttempts, pickedFrom, foldChoices, lateSetAsides, markHandled, partRefs, pickMisfit, remakeTakesUp, rerollMisfit, rerollTakes, resendMisfit, runNow, setAsideFit, submitMisfit, takeUpSetAsides, unfoldedChoices, verdictMisfit, writeChoice, writeSetAside, writeSubmission, MAX_HOW, MAX_HOW_LINE } from '../recipes/choices.mts';
import type { Folded, Remake, RunNow, TakenUp } from '../recipes/choices.mts';
import { executorTable, SERVICE_EXECUTOR, STEP_EXECUTORS } from '../recipes/executors.mts';
import type { ExecutorTable } from '../recipes/executors.mts';
import { CUSTOM_RECIPE, loadRecipe, personalRecipesDir } from '../recipes/recipe-file.mts';
import { toolSource } from '../services/tool-source.mts';
import type { AgentOutput, ListOf, Preset, Recipe, RecipeStep } from '../recipes/recipe-file.mts';
import { appendEvent, clearStaged, createRecipeRun, listRuns, readRun, RUNS_DIR } from '../recipes/receipts.mts';
import type { RecipeRunSpec } from '../recipes/receipts.mts';
import { isRefusalMeasure, JOB_ID_RE, RUN_ID_RE, refusalWords } from '../recipes/run-events.mts';
import { answeredJob, attachStage, heldOf, heldWords, jobState, lostOf, pinOf, recentTasks, serviceJobsOf } from '../recipes/service-jobs.mts';
import type { AnsweredJob, JobHeld, RecentTasks, StepJobs } from '../recipes/service-jobs.mts';
import type { TakeRef } from '../recipes/run-events.mts';
import { askedSkips, bodyOf, dict, LABEL_RE, namesTakes, own, RUN_SCHEMA, skipAsker, skipWho, SUBJECT_RE, subjectOf, takesValue, textInputProblem } from '../recipes/run-header.mts';
import type { PinnedSource, RecipeRunHeader, SkipBy } from '../recipes/run-header.mts';
import { isKept } from '../recipes/step-inputs.mts';
import { holderNow, LOCK_STALE_MS, lockState, takeRunLock, waitOutStopped } from '../recipes/run-lock.mts';
import type { HolderState, LockState } from '../recipes/run-lock.mts';
import { partsCut, resultTake, runsResult } from '../recipes/run-state.mts';
import { candidateLines, failedChecksOf, runStatusData, shippedNow, takeWord } from '../recipes/run-status.mts';
import type { TakeArt } from '../recipes/take-art.mts';
import type { StepView } from '../recipes/run-state.mts';
import { agentWork, billedWords, lateResults, nextAction, plainPromise, settleOrphans, waitsOnWords } from '../recipes/stepper.mts';
import type { AgentWork, Stop } from '../recipes/stepper.mts';
import { finishShipped, heldByRuns, partPathProblem, pathHolds, shipBlock, projectRel, replacedResults, resultFormat, resultGenerated, shipAll, shipPathProblem, shippedTake, shippingOwed } from '../recipes/shipping.mts';
import type { ShipResult } from '../recipes/shipping.mts';
import { stepType } from '../recipes/step-types.mts';
import { cardOperations, contractOf, opOptionOf } from '../recipes/contracts.mts';
import type { ContractSource, OperationLookup } from '../recipes/contracts.mts';
import { loadCards, optionValueProblem } from '../services/cards.mts';
import { takeWordFor } from '../recipes/take-files.mts';
import { checkEntry, lostDoor, skipNeedsOwner } from '../recipes/entry.mts';
import { askedSkip, candidatesOf, checkName, chooseSource, forkBase, madeBy, MAX_SUBMISSIONS, readGraph, submissionsLeft, takesOf, throughRef } from '../recipes/takes.mts';
import { DEFAULT_WAIT_S, runningStep, secondsWords, startWorker, wantsWorker, watchRun, workerWords } from '../recipes/worker.mts';
import { cardsOf, firstModel, handInNeeds, paidRefusal, paidSteps, paintLookup, priceSteps, refResolves, spendData, spendDoor, spendLines, spendRefusal, toolSteps } from '../recipes/spend.mts';
import { balanceReader, readBalances } from '../recipes/pricing.mts';
import type { BalanceReader } from '../recipes/pricing.mts';
import type { PaidStep } from '../recipes/spend.mts';
import { forkLostResults, forksOf, groupsOf, makeFork, planFork } from '../recipes/forks.mts';
import { handInWords } from '../recipes/hand-in-words.mts';
import { partFiles, partsFolder } from '../recipes/hand-in.mts';
import { checkInputs, DECIMAL_RE, inputFromText, numberMisfit, optionFromText, tableMisfit, writeOut } from '../recipes/input-values.mts';
import { pinnedRecipe } from '../recipes/run-header.mts';
import { answerFrom, chooseVariants, choiceWords, chosenWords, crossLines, forkRefused, gatherFacts, notReadyError, optionElsewhere, reachOf, readyInstead, writeReadyFacts } from '../recipes/variants.mts';
import type { Choice, ChooseOpts } from '../recipes/variants.mts';
import { pixelriverHome } from '../services/home.mts';
import { readAssetMeta } from '../services/provenance.mts';
import type { Running, WatchResult } from '../recipes/worker.mts';
import type { CommandContext, CommandResult } from './index.mts';
import { gameRoot } from './library.mts';
import { presetUnknown } from './recipe.mts';
import { homeAlive, ownerLink } from '../home-link.mts';
import { blindAspectOf, runRowFacts } from '../recipe-home.mts';
import { liveCandidateRuns, undecidedAspects } from '../bakeoff-live.mts';
import { linkLineFor } from './turn.mts';

/** How a command waits out a stopped worker (run-lock.mts waitOutStopped): the process check and the clock, for tests. */
type LockWait = { holderState?: HolderState; now?: () => number; sleep?: (ms: number) => Promise<void> };
type Ctx = CommandContext & { env?: Record<string, string | undefined>; deps?: { ownerLink?: typeof ownerLink; lockWait?: LockWait; balance?: BalanceReader } };
type Env = Record<string, string | undefined>;

export const RUN_FORMS: readonly string[] = Object.freeze(['run', 'advance', 'status', 'pick', 'reroll', 'submit', 'cancel', 'approve', 'set-aside', 'fork']);
const MAX_WAIT_S = 3600;
const e = (v: unknown) => escapeLine(v);
const refuse = (message: string, code: string, fix: string) => new CliError(message, 1, { error: { code, fix } });
const STATUS_FIX = 'pixelriver recipe status lists the open runs (a run id looks like 20261204t101502123z-a1b2c3)';

/** A run id from the command line, or a usage error. */
function runArg(word: string | undefined, form: string): string {
  if (!word) usage(`pixelriver recipe ${form} takes a run id (pixelriver recipe status lists the open runs)`);
  if (!RUN_ID_RE.test(word)) usage(`"${e(word.slice(0, 60))}" is not a run id: ${STATUS_FIX}`);
  return word;
}

/** --wait in seconds (0 to 3600), default 100. */
function waitArg(v: string | boolean | undefined): number {
  if (v === undefined) return DEFAULT_WAIT_S;
  const n = typeof v === 'string' && /^\d+(\.\d+)?$/.test(v) ? Number(v) : NaN;
  if (!Number.isFinite(n) || n > MAX_WAIT_S) usage(`--wait takes a number of seconds from 0 to ${MAX_WAIT_S}`);
  return n;
}

/** A flag's text value, or a usage error when it was given without one. */
function textFlag(flags: Record<string, string | boolean>, name: string): string | null {
  const v = flags[name];
  if (v === undefined) return null;
  if (typeof v !== 'string' || !v.trim()) usage(`--${name} needs a value`);
  return v;
}

/** --name: what the run makes, in a few words (SUBJECT_RE), or null when not given. */
function nameFlag(flags: Record<string, string | boolean>): string | null {
  const v = textFlag(flags, 'name');
  if (v !== null && !SUBJECT_RE.test(v.trim())) usage('--name takes what the run makes in a few words (letters, digits, spaces and . \' _ -, at most 60 characters): --name "brass lantern"');
  return v === null ? null : v.trim();
}

/** `<name>=<value>` pairs of a repeatable flag. */
function pairs(raw: string[], flag: string, what: string): Array<[string, string]> {
  return raw.map((p) => {
    const at = p.indexOf('=');
    if (at < 1) usage(`--${flag} takes ${what}=<value>, not "${e(p.slice(0, 60))}"`);
    return [p.slice(0, at), p.slice(at + 1)];
  });
}

/** An existing recipe run as read now, or a refusal; with `sound`, a run whose log is damaged is refused too. */
function openRun(root: string, run: string, { sound = false }: { sound?: boolean } = {}): RunNow {
  const r = readRun(root, run);
  if (!r) throw refuse(`there is no run ${run} in ${toPosix(RUNS_DIR)}`, 'receipt-not-found', STATUS_FIX);
  // a run a newer PixelRiver made is not damaged: this one cannot read it
  const newer = r.problems.find((p) => p.code === 'newer-format');
  if (newer) throw refuse(`run ${run}: ${e(newer.message)}`, 'run-newer-format', 'update PixelRiver (the plugin) and run the command again');
  if (r.header?.kind !== 'recipe') throw refuse(`run ${run} is ${r.header ? 'one command\'s receipt' : 'unreadable'}, not a recipe run`, 'not-a-recipe-run', `pixelriver receipt show ${run} shows it`);
  const now = runNow(root, run);
  if (!now) throw refuse(`run ${run}'s log cannot be read, so nothing is done with it`, 'receipt-damaged', `pixelriver receipt verify ${run} says why`);
  if (sound && now.damaged.length) throw refuse(`run ${run}'s log is damaged (${e(now.damaged[0])}), so nothing more is added to it`, 'receipt-damaged', `pixelriver receipt verify ${run} says what changed`);
  return now;
}

// ------------------------------------------------------------------------------------------------- the report in words

const SKIP_WORDS: Readonly<Record<string, string>> = Object.freeze({ when: 'its condition does not hold', input: 'an input it needs was not given', entry: 'the run starts after it: what the step it starts at reads is brought or given, and nothing else the run runs reads it', 'stop-at': 'the run stops before it', from: 'what it picks among was skipped', fork: 'this run is a fork, and runs only the step it was forked at, the steps after it and the checks that did not pass in the run it was forked from', owner: 'never run (--skip), so it made and passed nothing', agent: 'never run (--skip), so it made and passed nothing' });

/** An option value of a retry's `set` in words: unset, from an input, or the value. */
const setWords = (set: Readonly<Record<string, unknown>>) => Object.entries(set).map(([k, v]) => (v === null ? `${k} unset` : typeof v === 'string' && v.startsWith('$input.') ? `${k} from input ${v.slice(7)}` : `${k} ${e(JSON.stringify(v))}`)).join(', ');

/** Why a step's latest attempt ran again, in words ("tried again on no-pixel-grid with fit from input size, size unset"); null for a first try. */
function retryWords(cur: RunNow, step: string): string | null {
  const m = cur.model.steps.get(step);
  const live = m?.attempts.filter((a) => !a.stale) ?? [];
  const latest = live.at(-1);
  if (!m || !latest || latest.cause !== 'retry') return null;
  if (m.kind === 'agent') {
    const refused = live.filter((a) => a !== latest && a.outcome === 'failed').length;
    return refused ? `kept after ${count(refused, 'refused submission')}` : null;
  }
  const before = live.at(-2);
  const code = isRecord(before?.finished?.error) ? before.finished.error.code : undefined;
  const retry = m.body?.retry;
  if (before?.outcome === 'failed' && typeof code === 'string' && retry?.on?.includes(code)) return `tried again on ${e(code)}${retry.set && Object.keys(retry.set).length ? ` with ${setWords(retry.set)}` : ''}`;
  if (latest.untilRetry && retry?.until) return `tried again because ${checkName(retry.until)} failed`;
  return 'run again after what it reads was redone';
}

/** "4 min of the usual 6 min": a running step's time against the usual time for its type. */
function againstUsual(r: Running): string {
  if (!r.usual) return `for ${secondsWords(r.seconds)} (no usual time known for ${r.stepType ?? 'it'})`;
  return `${secondsWords(r.seconds)} of the usual ${secondsWords(r.usual.seconds)}${r.usual.from === 'declared' ? ' (the step type\'s own figure: no earlier run of it here)' : ''}`;
}

/**
 * A service step out on its paid call with no worker at it, whose provider job is logged: the job waits at the
 * provider, and why (its last worker's word: its time limit, a card not approved, a host the card does not list), with
 * what goes on. Null for any other step.
 */
function openJob(cur: RunNow, sid: string): { why: string; next: string; held: JobHeld | null } | null {
  const m = cur.model.steps.get(sid);
  const a = m?.attempts.filter((x) => !x.stale).at(-1);
  if (!a || a.finished || m?.body?.kind !== 'service' || cur.header.schema !== RUN_SCHEMA) return null;
  const st = jobState(a);
  if (st.at !== 'job') return null;
  const h = heldOf(a);
  if (h) return { ...heldWords(h, pinOf(cur.model, sid)?.card ?? '', cur.header.id, sid, st.resume.keptUntil, a.jobs.at(-1)?.attached === true), held: h };
  return { why: `its ${st.resume.stage} job ${st.resume.job} is logged at the provider and no worker is asking about it`, next: `pixelriver recipe advance ${cur.header.id} asks about the job again and collects it; nothing is made again`, held: null };
}

/**
 * The service steps whose logged provider job (or the one `attaching` names) an advance would ask about through a card
 * that is not approved now: the worker would stop at it at once. Empty when every such card is approved.
 */
function unapprovedJobs(root: string, cur: RunNow, env: Env, attaching: { step: string; stage: string; job: string } | null): Array<{ step: string; stage: string; job: string; card: string }> {
  if (cur.header.schema !== RUN_SCHEMA || cur.view.sealed !== null) return [];
  const open: Array<{ step: string; stage: string; job: string; card: string }> = [];
  for (const [sid, m] of cur.model.steps) {
    const a = m.attempts.filter((x) => !x.stale).at(-1);
    const card = pinOf(cur.model, sid)?.card;
    if (!a || m.body?.kind !== 'service' || card === undefined) continue;
    // an attach names the job of an attempt finished unclear; any other open job is an unfinished attempt's
    if (sid === attaching?.step) open.push({ step: sid, stage: attaching.stage, job: attaching.job, card });
    else if (!a.finished) {
      const st = jobState(a);
      if (st.at === 'job') open.push({ step: sid, stage: st.resume.stage, job: st.resume.job, card });
    }
  }
  if (!open.length) return [];
  const cards = loadCards({ home: pixelriverHome(env), projectRoot: root }).providers;
  return open.filter((o) => cards.get(o.card)?.review !== 'approved');
}

/** A step's state in words a person reads cold: never a bare state name. */
function stateWords(s: StepView, cur: RunNow, worker: LockState, running: Running | null, executors: ExecutorTable | null): string {
  const m = cur.model.steps.get(s.id);
  // a run sealed (a cancel after a ship among them) waits on nothing: a step it never finished was not run
  if (cur.view.sealed !== null && !['done', 'skipped', 'failed', 'unclear'].includes(s.state)) return `not run: the run was sealed ${cur.view.sealed} before it`;
  if (cur.view.sealed !== null && s.state === 'failed') return m?.checkFailed ? 'did not pass its check: see below' : 'failed';
  switch (s.state) {
    case 'skipped': return askedSkip(s.skipped) ? `${skipWho(skipAsker(cur.header))}: ${SKIP_WORDS.owner}` : `skipped: ${SKIP_WORDS[s.skipped ?? ''] ?? 'not run in this run'}`;
    case 'done': {
      if (s.kind === 'choose') {
        const p = m?.picks.at(-1)?.take;
        return isRecord(p) && typeof p.attempt === 'number' ? `done: take ${takeWord({ attempt: p.attempt, ...(typeof p.index === 'number' ? { index: p.index } : {}) })} picked` : 'done: picked';
      }
      const again = retryWords(cur, s.id);
      if (s.kind === 'check') return `${again ? `${again}: ` : ''}done: passed`;
      const n = m ? takesOf(cur.model, s.id, madeBy(m)[0] ?? '').length : 0;
      // a paid call that came short: the takes it owes still, and what asks for them
      const owed = m?.body?.takes ?? 1;
      const short = isRecord(field(m?.attempts.filter((a) => !a.stale).at(-1)?.finished?.details, 'short')) && n < owed && pickedFrom(cur.model, s.id) === null;
      return `${again ? `${again}: ` : ''}done: ${count(n, 'take')}${short ? ` of the ${owed} asked (its paid call came short; ${owed - n} still owed: pixelriver recipe reroll ${cur.header.id} ${s.id} --trial|--production asks for more, and pays again)` : ''}`;
    }
    case 'pick': return `waiting for a pick among ${count(candidatesOf(cur.model, s.id).length, 'take')}`;
    case 'failed': {
      if (m?.checkFailed) return 'did not pass its check: see below';
      if (s.kind === 'agent') return `failed: the store refused ${count(MAX_SUBMISSIONS, 'submission')} in a row (see below)`;
      const again = retryWords(cur, s.id);
      return `${again ? `${again}, and ` : ''}failed: see below`;
    }
    case 'unclear': return 'its paid call may have been billed and never answered: see below';
    case 'calling': {
      if (worker.held) return `running, its paid call is out: ${running && running.step === s.id ? againstUsual(running) : 'time not known'}`;
      const job = openJob(cur, s.id);
      return job ? `waits at the provider: ${e(job.why)}` : 'its worker stopped during the paid call: pixelriver recipe advance records it as possibly billed';
    }
    case 'started': return worker.held ? `running: ${running && running.step === s.id ? againstUsual(running) : 'time not known'}` : 'interrupted before anything was sent: pixelriver recipe advance runs it again';
    case 'agent': {
      const { refused } = submissionsLeft(cur.model, s.id);
      return `waiting for your agent work${refused ? ` (${count(refused, 'submission')} refused so far)` : ''}: see below`;
    }
    case 'ready': {
      const type = s.stepType;
      if (s.kind !== 'choose' && type && executors && !Object.hasOwn(executors, type)) return `next, but its step type ${type} cannot run yet in this version of PixelRiver`;
      return s.kind === 'choose' ? 'next: its only take is picked without asking' : 'next: ready to run';
    }
    default: return m?.heldBy ? `not started: ${checkName(m.heldBy)} failed on what it is made from, and it can spend` : 'not yet';
  }
}

/** The strip: one line per step, its stage, its title, what it runs, its state in words. */
function stripLines(cur: RunNow, worker: LockState, running: Running | null, executors: ExecutorTable | null): string[] {
  // steps that stand together and say the same (the parts of one piece of work) are one line, naming each
  const lines: Array<{ head: string; ids: string[]; tail: string }> = [];
  for (const s of cur.view.steps) {
    const m = cur.model.steps.get(s.id);
    const what = s.kind === 'choose' ? 'a pick among takes' : s.kind === 'agent' ? 'agent work' : s.stepType ? (stepType(s.stepType)?.command ?? s.stepType) : (m?.contract?.command ?? 'a step');
    // what a done step says of its own picture (a placed sprite: the ground it was placed on)
    const note = s.state === 'done' ? field(m?.attempts.filter((a) => !a.stale).at(-1)?.finished?.details, 'note') : undefined;
    const head = `  ${e(s.stage)} · ${e(s.title || s.id)} (`;
    const tail = `, ${e(what)}${m?.contract?.paid ? ', can spend' : ''}): ${stateWords(s, cur, worker, running, executors)}${typeof note === 'string' ? ` (${e(note)})` : ''}`;
    const last = lines.at(-1);
    if (last && last.head === head && last.tail === tail) last.ids.push(s.id);
    else lines.push({ head, ids: [s.id], tail });
  }
  return lines.map((l) => `${l.head}${l.ids.join(', ')}${l.tail}`);
}

/** Why the step a run waits on failed or is unclear: its latest attempt's error, on one line; null for any other wait. */
/** Why each check that failed failed: the problems it named, then what it measured. */
function checkLines(cur: RunNow): string[] {
  const plain = (v: string | number | boolean) => (typeof v === 'string' ? e(v) : String(v));
  return failedChecksOf(cur).flatMap((c) => [
    `  below: ${checkName(c.step)} attempt ${c.attempt} failed${c.code !== null ? ` (${e(c.code)})` : ''}: ${c.problems.length ? c.problems.map(e).join('; ') : 'it named no problem'}`,
    ...(Object.keys(c.measured).length ? [`    it measured: ${Object.entries(c.measured).map(([k, v]) => `${e(k)} ${plain(v)}`).join(', ')}`] : []),
  ]);
}

function failureLine(cur: RunNow): string | null {
  const w = cur.view.waitsOn;
  if (w === null || (w.kind !== 'failed' && w.kind !== 'unclear')) return null;
  // a check that failed says why in its own lines (checkLines)
  if (cur.model.steps.get(w.step)?.kind === 'check') return null;
  const a = cur.model.steps.get(w.step)?.attempts.filter((x) => !x.stale).at(-1);
  const err = a?.finished?.error;
  const details = a?.finished?.details;
  const folder = isRecord(details) && typeof details.workFolder === 'string' ? `; the files it left are in ${e(details.workFolder)}` : '';
  const billed = isRecord(details) && details.billed === true ? '; its paid call was billed' : '';
  const measured = isRecord(err) && isRefusalMeasure(err.measured) ? `
    it measured: ${refusalWords(err.measured)}` : '';
  return a && isRecord(err) ? `  below: step ${w.step} attempt ${a.attempt}: ${e(err.code)}: ${e(err.message)}${billed}${folder}${measured}` : null;
}

/**
 * A check that failed on the head count (model.check's proportion-off, its `details.failed` heads measure) where the
 * style or head count it holds to is a recipe input: the input, the value asked, the range it wanted, the head count
 * measured, and a range that holds it (a whole number either side of it, the measure's rounding inside). Null otherwise.
 */
function headsMisfit(cur: RunNow, check: string): { input: string; asked: unknown; limit: string; value: number; passes: string } | null {
  const m = cur.model.steps.get(check);
  const failed = field(m?.attempts.filter((a) => !a.stale).at(-1)?.finished?.details, 'failed');
  const heads = (Array.isArray(failed) ? failed : []).find((f) => field(f, 'measure') === 'heads');
  const value = field(heads, 'value');
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  const s = cur.model.recipe.steps.find((x) => x.id === check);
  const b = s ? bodyOf(s, cur.header.variants) : null;
  const bound = b ? ['heads', 'style'].map((o) => b.body.with[o]).find((v) => typeof v === 'string' && parseRef(v)?.kind === 'input') : undefined;
  const ref = typeof bound === 'string' ? parseRef(bound) : null;
  if (ref?.kind !== 'input') return null;
  const limit = field(heads, 'limit');
  return { input: ref.name, asked: own(cur.header.inputs, ref.name) ?? null, limit: typeof limit === 'string' ? `${limit} heads` : 'another head count', value, passes: `${Math.max(1, Math.floor(value - 0.05))}-${Math.ceil(value + 0.05)}` };
}

/**
 * A fork at a check, in words: the command (with `extra`, the change it makes), what it keeps as made (every step done
 * here, none paid again) and the steps it goes on to (those the check held, never made here), naming those that can spend.
 */
function checkForkWords(cur: RunNow, run: string, check: string, extra: string): string {
  const done = (id: string) => cur.model.steps.get(id)?.state === 'done';
  const runs = forkBase(cur.model.recipe, cur.header.variants, readGraph(cur.model.recipe, cur.header.variants), check, done);
  const kept = cur.model.order.filter((id) => done(id) && !runs.has(id));
  const after = cur.model.order.filter((id) => id !== check && runs.has(id) && cur.model.steps.get(id)?.state !== 'skipped');
  const spends = after.filter((id) => cur.model.steps.get(id)?.contract?.paid === true || cur.model.steps.get(id)?.kind === 'agent');
  const paidAgain = kept.length ? `it keeps ${kept.join(', ')} as made here and pays for none of them again` : 'nothing was made here to keep';
  return `pixelriver recipe fork ${run} --at ${check}${extra} runs ${checkName(check)} again in a new run: ${paidAgain}${after.length ? `, then goes on to ${after.join(', ')}${spends.length ? ` (${spends.join(', ')} can spend, for the first time)` : ''}` : ''}`;
}

/**
 * The way on from a sealed run, for a refusal: a run that stopped at its --stop-at step made no result, so a fork from the
 * first step it did not run goes on in a new run, reusing every step it made; any other sealed run never changes.
 */
function sealedFix(cur: RunNow, run: string): string {
  const stop = cur.header.stopAt;
  const next = stop === null || cur.view.sealed !== 'done' ? undefined : cur.model.order.slice(cur.model.order.indexOf(stop) + 1).find((id) => cur.model.steps.get(id)?.state === 'skipped');
  if (stop !== null && next !== undefined) return `the run stopped at ${stop} (--stop-at), as it was asked, and a stopped run makes no result: pixelriver recipe fork ${run} --at ${next} goes on from ${next} in a new run, reusing every step this run made (none of them paid again)`;
  return `a sealed run never changes: pixelriver receipt show ${run} shows it`;
}

/** A painted take's measure in a pick's words (take-art.mts). */
const takeArtWords = (art: TakeArt) => (art.code === 'nothing-painted' ? 'nothing painted, a miss' : art.ok ? art.text : `${art.text}, which the ${art.reader === 'frames' ? 'frames step' : 'clean'} refuses`);

/**
 * Before a pick where no take is cleaned as its own art pixels at the size (each is resampled, refused or empty): what
 * each choice leads to, and the re-roll that paints again; '' otherwise.
 */
function pickWarning(cur: RunNow, run: string, step: string): string {
  const arts = candidateLines(cur, run, step).map((c) => c.art);
  if (!arts.length || arts.some((a) => !a || (a.ok && a.how !== 'resampled'))) return '';
  const src = chooseSource(cur.model, step);
  if (!src) return '';
  const again = rerollMisfit(cur.model, cur.view, src.step) === null ? `pixelriver recipe reroll ${run} ${src.step} --trial|--production` : `pixelriver recipe fork ${run} --at ${src.step}`;
  const paint = `${again} paints again (a paid painting pays again)`;
  if (arts.every((a) => a?.code === 'nothing-painted')) return `; nothing is painted in ${arts.length === 1 ? 'its take' : 'any take'}: ${paint}`;
  const leads = [
    arts.some((a) => a?.how === 'resampled') ? 'a resampled take is cleaned at a whole-number cell, not its own art pixels' : '',
    arts.some((a) => a && !a.ok && a.code !== 'nothing-painted') ? 'a refused take stops at the clean' : '',
  ].filter(Boolean);
  return `; no take is its own art pixels at the size: ${leads.join(', and ')}; or ${paint}`;
}

/** The line that answers what a run waits on: the command that records the answer, or what comes in a later version. */
function answerLine(cur: RunNow, run: string, root: string, env: Env): string {
  const w = cur.view.waitsOn;
  if (w === null) return `next: pixelriver recipe advance ${run} continues it`;
  switch (w.kind) {
    case 'pick': {
      const rule = agentPicker(root, env);
      const takes = candidateLines(cur, run, w.step).flatMap((c) => (c.art ? [`take ${c.take}: ${takeArtWords(c.art)}`] : [])).join('; ').replace(/^(.+)$/s, ' ($1)');
      const warning = pickWarning(cur, run, w.step);
      if ('by' in rule && rule.by !== 'person') return `next: look at the takes${takes}, then pixelriver recipe pick ${run} ${w.step} <take> --by agent --why "<your reason>"${rule.by === 'stand-in' ? ' (recorded as a stand-in for the person)' : ''}${warning}`;
      return `next: show the person the takes${takes} and ask which they want, then record their answer: pixelriver recipe pick ${run} ${w.step} <take> --by person --why "<their words>"${warning}`;
    }
    case 'failed': {
      // only a command that will be taken: a re-roll of the failed step, or of the step a failed check reads
      // with a result shipped, a cancel ends the run without what cannot be made: what shipped stays, with its records
      const shipped = cur.view.results.filter((r) => r.shipped).map((r) => r.name);
      const cancel = shipped.length ? `pixelriver recipe cancel ${run} --why "<reason>" ends the run without what is not made yet (result ${shipped.join(', ')} shipped and ${shipped.length === 1 ? 'stays' : 'stay'}, with ${shipped.length === 1 ? 'its record' : 'their records'})` : `pixelriver recipe cancel ${run} --why "<reason>" ends the run`;
      const m = cur.model.steps.get(w.step);
      // the ways on the failure names itself (a clean that found no pixel grid): running the step again with the same
      // picture and options cannot change it, so no re-roll is offered
      const waysOn = field(m?.attempts.filter((a) => !a.stale).at(-1)?.finished?.details, 'waysOn');
      const ways = Array.isArray(waysOn) ? waysOn.filter((x): x is string => typeof x === 'string') : [];
      if (m?.kind !== 'check' && ways.length) return `next: ${ways.map(e).join('; or ')}; or ${cancel}`;
      // a service step: the way on by what ended it
      if (m?.kind === 'service') {
        const finished = m.attempts.filter((a) => !a.stale).at(-1)?.finished;
        const code = field(finished?.error, 'code');
        const billedNow = field(finished?.details, 'billed') === true;
        const reroll = rerollMisfit(cur.model, cur.view, w.step) === null ? `pixelriver recipe reroll ${run} ${w.step} --trial|--production` : null;
        const card = pinOf(cur.model, w.step)?.card ?? 'its provider';
        if (code === 'operation-changed') return `next: the ${card} card changed since this run pinned its operation, so no new create is sent from this run: pixelriver recipe fork ${run} --at ${w.step} makes the step again in a new run on the card as it is now (it pays again); or ${cancel}`;
        if (code === 'no-credits' && reroll) return `next: top up the ${card} account (pixelriver services balance ${card} reads it), then ${reroll} asks again; nothing was billed for the refused call; or ${cancel}`;
        if ((code === 'rate-limited' || code === 'busy') && reroll) return `next: wait a while, then ${reroll} asks again; nothing was billed for the refused call; or ${cancel}`;
        if ((code === 'job-expired' || code === 'job-stopped' || code === 'job-failed') && reroll) return `next: ${reroll} makes a new job, and pays again${billedNow ? ' (the job that ended was billed)' : ''}; or ${cancel}`;
        if (reroll) return `next: ${reroll} asks again${billedNow ? ', and pays again (the call that failed was billed)' : ''}; or ${cancel}`;
      }
      // a check that failed on an input its table does not hold: no re-roll changes that, a fork with another value does
      if (m?.kind === 'check') {
        const misfit = tableMisfit(cur.model.recipe, cur.header.variants, cur.header.options, cur.header.inputs, w.step, { header: cur.header });
        if (misfit) return `next: ${checkName(w.step)} failed on an input, not on what was made: --input ${misfit.input}=${JSON.stringify(misfit.value)} is not ${misfit.takes}, so a re-roll would pay again for the same failure. ${checkForkWords(cur, run, w.step, ` --input ${misfit.input}=<value>`)}; or ${cancel}`;
        // a head count off the style an input gives: the model is what it is, so the input is what changes
        const heads = headsMisfit(cur, w.step);
        if (heads) return `next: ${checkName(w.step)} measured about ${heads.value} heads tall, and --input ${heads.input}=${JSON.stringify(heads.asked)} wants ${heads.limit}: a re-roll of what it reads pays again and need not change the proportions. If this model is what the owner wants, take its proportions: ${checkForkWords(cur, run, w.step, ` --input ${heads.input}=${heads.passes}`)} (${heads.passes} holds the ${heads.value} heads measured); else a new model with the style in its prompt is a fork at the model step, which pays for it again; or ${cancel}`;
      }
      // a re-roll is named only where it can change something: agent work, or a paid call (another answer); a step that
      // spends nothing and failed on its inputs or options does the same again: a fork with other options is the way on
      const changes = (id: string) => {
        const s = cur.model.steps.get(id);
        return s?.kind === 'agent' || s?.contract?.paid === true;
      };
      const again = (m?.kind === 'check' ? [...m.reads] : [w.step]).find((id) => changes(id) && rerollMisfit(cur.model, cur.view, id) === null);
      const plain = m?.kind === 'check' ? [...m.reads].find((id) => !changes(id) && cur.model.steps.get(id)?.kind === 'tool') : m?.kind === 'tool' && !changes(w.step) ? w.step : undefined;
      // a step that failed for what the machine lacks (a package its work needs): installed, a re-roll makes it
      const lacks = field(field(m?.attempts.filter((a) => !a.stale).at(-1)?.finished, 'error'), 'code');
      if (m?.kind === 'tool' && (lacks === 'gltf-transform-missing' || lacks === 'gltf-transform-broken')) return `next: install what its failure names in the game folder, then pixelriver recipe reroll ${run} ${w.step} runs it again; or ${cancel}`;
      if (!again && plain !== undefined && !(w.kind === 'failed' && w.holds?.length)) return `next: running ${plain} again on the same inputs and options makes the same: pixelriver recipe fork ${run} --at ${plain} --set ${plain}.<option>=<value> makes it again with other options (pixelriver recipe show ${cur.header.recipe.id} lists them), or another input in a new run; or ${cancel}`;
      // a paid call that was answered and billed and kept nothing: asking again pays again
      const billed = billedWords(cur.model, w.step);
      // what it reads was reused from the run this one was forked from: only a fork makes it again
      const reusedRead = (m?.kind === 'check' ? [...m.reads] : [w.step]).find((id) => cur.model.steps.get(id)?.reused);
      if (!again && reusedRead !== undefined) return `next: pixelriver recipe fork ${run} --at ${reusedRead} makes ${reusedRead} again in a new run, or ${cancel}`;
      // what it read was a file brought into the run: only another file, in a new run, is checked again
      const brought = Object.keys(cur.header.brought);
      if (!again && m?.kind === 'check' && cur.header.entry !== null && brought.length) return `next: bring another file in a new run: pixelriver recipe run ${cur.header.recipe.id} --from ${cur.header.entry} --bring ${brought[0]}=<another file>${sameRunFlags(cur.header, run)}; or ${cancel}`;
      // a check that holds a step that can spend: what it read is made again in a fork, where it is checked again
      const read = w.holds?.length ? (w.read ?? [])[0] : undefined;
      if (!again && read !== undefined) return `next: pixelriver recipe fork ${run} --at ${read} makes ${read} again in a new run, where ${checkName(w.step)} runs again before step ${w.holds?.join(', ') ?? ''} can spend; or ${cancel}`;
      if (!again) return `next: ${cancel}`;
      const how = cur.model.steps.get(again)?.kind === 'agent' ? 'opens a new round of the agent work' : m?.kind === 'check' ? `makes what ${checkName(w.step)} reads again, and it is checked again` : billed ? 'asks again (its earlier call was billed and kept nothing; this one pays again)' : 'tries it again';
      // a re-roll that can spend says what it is, as a run does
      const purpose = cur.model.steps.get(again)?.contract?.paid === true ? ' --trial|--production' : '';
      return `next: pixelriver recipe reroll ${run} ${again}${purpose} ${how}, or ${cancel}`;
    }
    case 'unclear': {
      // a result its worker wrote after the attempt was recorded unclear: the next advance takes it, nothing is sent
      if (lateResults(root, cur).recoverable.some((x) => x.step === w.step)) return `next: the paid call of step ${w.step} answered after all (its worker wrote the result into the attempt's work folder): pixelriver recipe advance ${run} takes it, and nothing is sent again`;
      const a = cur.model.steps.get(w.step)?.attempts.filter((x) => !x.stale).at(-1);
      // a service create whose answer was lost: the job it may have made is found and attached by its id, never sent again
      const lost = a && cur.header.schema === RUN_SCHEMA && cur.model.steps.get(w.step)?.body?.kind === 'service' ? lostOf(a) : null;
      if (lost) return `next: the ${lost.stage} create of step ${w.step} went out ${lost.sentAt} and its answer was never logged, so it may have made a billed job, which is never sent again by itself: pixelriver recipe status ${run} names the job where it can (its kept answer, the provider's recent jobs); pixelriver recipe advance ${run} --attach ${w.step}=<job id> collects that job, and nothing is made again. Only on the owner's yes (it can pay again): pixelriver recipe advance ${run} --resend ${w.step} --trial|--production; or pixelriver recipe cancel ${run} --why "<reason>" ends the run`;
      const gone = field(a?.finished?.error, 'code') === 'worker-gone' ? ` Its worker was judged gone during the call: if it was only slow, its result may still arrive, and pixelriver recipe advance ${run} looks for it and takes it.` : '';
      return `next: the earlier call of step ${w.step} may have been billed: check the provider's own record of it first.${gone} It is never sent again by itself. Tell the owner it may be billed twice and resend only on their yes (in a hands-off or unattended build you may resend as a stand-in, and say so in your report): pixelriver recipe advance ${run} --resend ${w.step} --trial|--production sends it once more (a second charge if the first went through); or pixelriver recipe cancel ${run} --why "<reason>" ends the run`;
    }
    case 'agent': {
      const work = agentWork(root, cur, w.step);
      return `next: do the agent work (pixelriver recipe status ${run} shows its instructions and files), then hand it in: ${work ? e(work.command) : `pixelriver recipe submit ${run} ${w.step} --file <output>=<path>…`} (or pixelriver recipe cancel ${run} --why "<reason>" ends the run)`;
    }
    case 'approval': {
      const r = cur.model.recipe.results.find((x) => x.name === w.result);
      const t = r ? resultTake(cur.model, r.refs).take : null;
      const file = t ? ` (its take: ${toPosix(RUNS_DIR)}/${t.run ?? run}/${t.take})` : '';
      const inForce = cur.view.results.find((x) => x.name === w.result);
      let out = inForce?.out ? '' : ` --out ${w.result}=<path in the game>`;
      // the path holds another asset (a fork's parent shipped there): the approval that works retires it, and says whose
      let retires = '';
      if (inForce?.out && !inForce.shipped) {
        const there = pathHolds(root, inForce.out);
        const rec = there.at === 'file' && there.hash !== inForce.take?.hash ? readAssetMeta(root, inForce.out) : null;
        if (rec) {
          const owner = field(rec.receipt, 'run');
          out = ` --out ${w.result}=${inForce.out} --replace`;
          retires = ` (--replace retires the file at ${e(inForce.out)}${typeof owner === 'string' ? `, run ${owner}'s` : ''}; approving on Home's page where it says it replaces that run does the same)`;
        }
      }
      const a = approverOf(root, cur, w.result, env);
      const waiting = waitingResults(cur);
      // a path that holds another file nothing records (drawn again since, or from before PixelRiver): no approval replaces it as it is
      const bare = waiting.flatMap((n) => {
        const x = cur.view.results.find((y) => y.name === n);
        const there = x?.out ? pathHolds(root, x.out) : null;
        return x?.out && there?.at === 'file' && there.hash !== x.take?.hash && !readAssetMeta(root, x.out) ? [{ result: n, path: x.out }] : [];
      });
      if (bare.length) return `next: ${unrecordedThere(root, cur, bare, env)}; then pixelriver recipe status ${run} says how to approve`;
      // several wait and one word answers them all: the same person or agent approves each
      const sameWho = waiting.length > 1 && !('unreadable' in a) && !('invalid' in a) && !(a.who === 'person' && a.unset) && waiting.every((n) => {
        const b = approverOf(root, cur, n, env);
        return 'who' in b && b.who === a.who && aloneWhy(cur, n) === null;
      });
      if (sameWho) {
        const holds = waiting.some((n) => {
          const x = cur.view.results.find((y) => y.name === n);
          const there = x?.out ? pathHolds(root, x.out) : null;
          return there?.at === 'file' && there.hash !== x?.take?.hash;
        });
        return `next: ${approveWords(a, run, w.result, holds ? ' --replace' : '', waiting.length)}${holds ? ' (--replace retires the files they take the place of)' : ''}; their files: ${toPosix(RUNS_DIR)}/${run}/steps/<step>/; one alone: --result <name> in place of --all, or pixelriver recipe set-aside ${run} --result <name> --why "<reason>" --by person|agent`;
      }
      const aside = `pixelriver recipe set-aside ${run} --result ${w.result} --why "<reason>" --by person|agent sets it aside`;
      if ('unreadable' in a || 'invalid' in a) return `next: fix pixelriver/project.json (${e('unreadable' in a ? a.unreadable : a.invalid)}), then pixelriver recipe status ${run} says who approves result ${w.result}${file}`;
      // how its take was made, where it is approved (a resample on purpose says so)
      const rv = cur.view.results.find((x) => x.name === w.result);
      // a check's warning (`check <id>: warning: <words>`) said as the check's: "step check warns: <words>"
      const warned = (rv?.warnings ?? []).map((x) => {
        const m = /^check (.+?): (?:warning:\s*)?([^]*)$/.exec(x);
        return m ? `${checkName(m[1])} warns: ${m[2]}` : x;
      });
      const notes = [...(rv?.notes ?? []), ...warned];
      // each part with its file, shown beside the result's own
      const partFiles = (rv?.parts ?? []).map((p) => {
        const pt = shippedTake(cur, w.result, p.name);
        return `${p.name}${pt ? ` (${toPosix(RUNS_DIR)}/${pt.run ?? run}/${pt.take})` : ''}`;
      });
      const parts = partFiles.length ? ` (with its part${partFiles.length === 1 ? '' : 's'} ${partFiles.join(', ')}, judged with it and shipped beside it)` : '';
      return `next: ${approveWords(a, run, w.result, out)}${retires}${file}${parts}; or ${aside}${notes.length ? `. Say to whoever approves it: ${notes.map(e).join('; ')}` : ''}`;
    }
    default: {
      // every approved result that waits for a path, given in one advance
      const pathless = cur.view.results.filter((r) => r.approved !== null && r.shipped === null && r.out === null && !r.setAside).map((r) => r.name);
      const names = pathless.includes(w.result) ? pathless : [w.result];
      return `next: give ${names.length === 1 ? `result ${w.result} its path` : `results ${names.join(', ')} their paths`} in the game: pixelriver recipe advance ${run} ${names.map((n) => `--out ${n}=<path>`).join(' ')} (--replace retires a file already there)`;
    }
  }
}


/**
 * The flags a new run of the same recipe takes to be the run this one was (beside --from and --bring): its preset, its
 * variants, its inputs (a file input as the run's kept copy), the step it stops at and its purpose.
 */
function sameRunFlags(h: RecipeRunHeader, run: string): string {
  const flags: string[] = [];
  if (h.preset !== null) flags.push(`--preset ${argWord(h.preset)}`);
  for (const [step, v] of Object.entries(h.variants)) flags.push(`--variant ${step}=${argWord(v)}`);
  for (const [name, v] of Object.entries(h.inputs)) {
    const text = isKept(v) ? toPosix(path.join(RUNS_DIR, run, ...v.kept.split('/'))) : Array.isArray(v) && v.every((x) => typeof x === 'string') ? v.join(',') : typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : null;
    if (text !== null) flags.push(`--input ${argWord(`${name}=${text}`)}`);
  }
  if (h.stopAt !== null) flags.push(`--stop-at ${h.stopAt}`);
  if (h.purpose !== null) flags.push(`--${h.purpose}`);
  return flags.length ? ` ${flags.join(' ')}` : '';
}

/**
 * The ways on where results would ship over other files nothing records, which no approval replaces. Which is the newer
 * one is not known here: a file made again since is handed in as a run of its own, and this run lets its result go; one
 * that was there before gets its record, and the approval then retires it.
 */
function unrecordedThere(root: string, cur: RunNow, there: ReadonlyArray<{ result: string; path: string }>, env: Env): string {
  const run = cur.header.id;
  const paths = there.map((x) => x.path);
  const one = there.length === 1;
  const said = cur.header.inputs.tool;
  const tool = typeof said === 'string' ? (toolSource(root, said, env)?.capability ?? null) : null;
  // one handed in already waits in a run of its own
  const held = heldByRuns(root, paths);
  const left = paths.filter((p) => !held.has(p));
  const again = left.length ? `, ${handInWords(left, { tool, needs: handInNeeds(root, tool, env), name: cur.header.subject })}, then` : ` (run ${[...new Set(held.values())].join(', ')} holds ${one ? 'it' : 'them'} now),`;
  // the run ends where nothing else of it is open, else these results alone are let go
  const open = cur.view.results.some((r) => !r.shipped && !r.setAside && !there.some((x) => x.result === r.name));
  const letGo = open ? `pixelriver recipe set-aside ${run} --result ${there[0].result} --why "made again" --by agent${one ? '' : `, and the same for ${there.slice(1).map((x) => x.result).join(', ')}`}` : `pixelriver recipe cancel ${run} --why "made again"`;
  return `${paths.map(e).join(', ')} ${one ? 'holds another file than this run\'s, and nothing records it' : 'hold other files than this run\'s, and nothing records them'}, so ${one ? 'it is' : 'they are'} not replaced. If ${one ? 'it was' : 'they were'} made again since this run${again} ${letGo}. If ${one ? 'it was' : 'they were'} there before this run, record ${one ? 'it' : 'them'} first: pixelriver made ${paths.map(argWord).join(' ')} --brought (your own work: --tool <name> --what "<words>")`;
}

/** What answers an approval, by who approves it: the person's answer relayed, the agent's own, or a stand-in's. */
function approveWords(a: Approver, run: string, result: string, out: string, all = 1): string {
  const cmd = `pixelriver recipe approve ${run} ${all > 1 ? '--all' : `--result ${result}`}`;
  // the parts of one piece of work, on one word: each may still be approved or set aside alone
  if (all > 1) {
    const them = `the ${all} results that wait`;
    if (a.who === 'agent') return `look at each of ${them}, then approve them yourself (${e(a.why)}): ${cmd} --by agent --why "<what you checked>"${out}`;
    if (a.who === 'stand-in') return `look at each of ${them}, then approve them as a stand-in for the person (${e(a.reason)}): ${cmd} --by agent --why "<what you checked>"${out}`;
    return `show the person ${them} and ask whether they go into the game (${e(a.why)}); then record their answer: ${cmd} --by person --why "<their words>"${out}`;
  }
  if (a.who === 'agent') return `look at result ${result}, then approve it yourself (${e(a.why)}): ${cmd} --by agent --why "<what you checked>"${out}`;
  if (a.who === 'stand-in') return `look at result ${result}, then approve it as a stand-in for the person (${e(a.reason)}): ${cmd} --by agent --why "<what you checked>"${out}${a.byRule ? `, or under a part of the person's words: --rule "<the part>"` : ''}`;
  if (a.unset) return `ask the person how much of the art they want to approve (all of it, the early art, none of it, or in their own words), record it with pixelriver project set art.approval.mode=…, and ask them about this result; then record their answer: ${cmd} --by person --why "<their words>"${out}`;
  const rule = a.byRule ? ` (or, where a part of their words lets you approve it: ${cmd} --by agent --rule "<that part>"${out})` : '';
  return `show the person result ${result} and ask whether it goes into the game (${e(a.why)}); then record their answer: ${cmd} --by person --why "<their words>"${out}${rule}`;
}

/** The input of the run's entry whose brought file a failed check read in its latest attempt, or null. */
function broughtChecked(cur: RunNow, check: string): string | null {
  const m = cur.model.steps.get(check);
  if (m?.kind !== 'check' || cur.header.entry === null) return null;
  const read = m.attempts.filter((a) => !a.stale).at(-1)?.started.inputs;
  const hashes = new Set((Array.isArray(read) ? read : []).flatMap((i) => (isRecord(i) && typeof i.hash === 'string' ? [i.hash] : [])));
  return Object.entries(cur.header.brought).find(([, b]) => hashes.has(b.hash))?.[0] ?? null;
}

/** The ship blocks (shipping.mts) that no other path cures: the take or a part is missing or changed, or a Blender file. */
const NO_PATH_CURES_RE = /has no take made with the result|has no extension to ship with|its take \S+ is (?:missing|not the one the run recorded)|it is a Blender file/;

/** The run's state in one line, and its next line, by the same rules for status and for the end of a watch. */
function nowAndNext(cur: RunNow, run: string, root: string, env: Env, worker: LockState, executors: ExecutorTable | null, stopped: Stop | null): { now: string; next: string } {
  if (cur.damaged.length) return { now: `damaged: ${e(cur.damaged[0])}`, next: `next: pixelriver receipt verify ${run} says what changed; nothing more is added to this run` };
  const v = cur.view;
  // a run closed as superseded: the cancel's own words say how the run that closed it is related to it (a fork of it, a
  // run of the same thing forked from the same run, …), as the close wrote them
  const why = cur.events.find((x) => x.type === 'cancelled')?.why;
  const superseded = v.supersededBy === undefined ? null : typeof why === 'string' && why.startsWith(`superseded by run ${v.supersededBy}`) ? e(why) : `superseded by run ${v.supersededBy}, whose result was approved`;
  if (v.sealed !== null) return { now: `sealed ${v.sealed === 'cancelled' ? (superseded !== null ? `as ${superseded} (cancelled, not failed)` : 'as cancelled') : v.sealed}: the run is over`, next: `next: pixelriver receipt show ${run} shows it` };
  if (v.cancelled) return { now: 'cancelled, its seal not written yet', next: `next: pixelriver recipe advance ${run} seals it` };
  // a worker that failed while the run then waits on something (a step it ended at its time limit): the wait is the news
  if (stopped?.why === 'worker-failed' && v.status !== 'waiting') return { now: `its worker failed: ${e(stopped.message)}`, next: `next: pixelriver recipe advance ${run} starts another worker` };
  // a re-roll or resend that can spend and that no command here gave a purpose (a choice file alone): never started by itself
  const unasked = waitingAttempts(root, cur, env)[0];
  if (unasked) {
    const start = unasked.cause === 'reroll' ? `pixelriver recipe reroll ${run} ${unasked.step} --trial|--production` : `pixelriver recipe advance ${run} --resend ${unasked.step} --trial|--production`;
    return { now: `a ${unasked.cause === 'reroll' ? 're-roll' : 'resend'} of step ${unasked.step} waits (${unasked.choice}): it can spend, and no command on this machine gave it a purpose, so nothing starts it by itself`, next: `next: ${start} starts it once the owner said yes to what it can spend; or pixelriver recipe advance ${run} --drop ${unasked.choice} drops it` };
  }
  const w = v.waitsOn;
  if (v.status === 'waiting' && w?.kind === 'unclear' && lateResults(root, cur).recoverable.some((x) => x.step === w.step)) return { now: `step ${w.step}'s paid call answered after it was recorded as unclear: its result waits in the attempt's work folder`, next: answerLine(cur, run, root, env) };
  // a check that failed on a file brought into the run: no word answers it here, only another file in a new run
  const onBrought = v.status === 'waiting' && w?.kind === 'failed' ? broughtChecked(cur, w.step) : null;
  if (onBrought !== null && w?.kind === 'failed') return { now: `held: ${checkName(w.step)} failed on the file brought for ${cur.header.entry ?? ''}'s input ${onBrought}`, next: answerLine(cur, run, root, env) };
  // an approval written and not folded yet (a bake-off's pick writes one): the advance that folds it ships the result
  const given = givenApproval(root, cur);
  if (given !== null) return { now: `result ${given.result} approved by ${approverWords(given.by)}, not folded yet`, next: `next: pixelriver recipe advance ${run}${given.out === null ? ` --out ${given.result}=<path in the game>` : ''} folds the approval and ships it` };
  // a trial run of an aspect whose bake-off is undecided: no approval is asked of it, the pick decides its results
  const bakeoff = v.status === 'waiting' && w?.kind === 'approval' ? bakeoffOf(root, cur) : null;
  if (bakeoff) return bakeoff.candidate
    ? { now: `waiting for the pick of the ${bakeoff.aspect} bake-off`, next: `next: the pick decides: ${pickWords(bakeoff.aspect)}` }
    : { now: `waiting to be added to the ${bakeoff.aspect} bake-off`, next: `next: ${bakeoff.add} adds it to the bake-off, whose pick then decides its result (Home asks no approval of a trial run of ${bakeoff.aspect} while its bake-off is undecided)` };
  if (v.status === 'waiting') return { now: `waiting for ${waitsOnWords(v.waitsOn)}`, next: answerLine(cur, run, root, env) };
  // every step done and a result approved or shipped, the run not sealed yet: a stopped process left its shipping
  if (v.status === 'finished' && cur.header.stopAt === null && (v.ship.length || (v.results.length && v.results.every((x) => x.shipped || x.setAside)))) {
    return { now: 'every step is done and its result is approved, and its shipping is not finished (the file, the seal, the provenance record, the committed receipt)', next: `next: pixelriver recipe advance ${run} finishes it` };
  }
  if (v.status === 'finished') return { now: 'finished: every step is done', next: `next: pixelriver receipt show ${run} shows it` };
  const running = v.steps.some((s) => s.state === 'started' || s.state === 'calling');
  if (worker.held) return { now: workerWords(worker), next: `next: pixelriver recipe advance ${run} watches it` };
  // an approved result with a path that cannot ship now: why, worked out read only, and the ways on
  const blocked = v.ship.flatMap((name) => {
    const why = shipBlock(root, cur, name, env);
    return why !== null ? [{ name, why }] : [];
  });
  // --replace is named only where it is taken: a path that holds an asset (a file with a provenance record)
  // another path is offered only for a block a path cures: not for a missing or changed take, a part with none, a Blender
  // file (fileBlock's words: it ships nowhere, so its way on is a fork that hands in the GLB, or a set-aside)
  if (blocked.length && NO_PATH_CURES_RE.test(blocked[0].why)) {
    const setAside = `pixelriver recipe set-aside ${run} --result ${blocked[0].name} --why "<reason>" --by person`;
    const next = blocked[0].why.includes('it is a Blender file')
      ? `next: it ships nowhere: ${setAside} ends it; a fork at the step that made it (pixelriver recipe fork ${run} --at <step>) hands in the GLB`
      : `next: no other path ships it as it is: pixelriver receipt verify ${run} says what changed in the run, pixelriver recipe fork ${run} --at <step> makes it again, or ${setAside} sets it aside`;
    return { now: blocked.map((b) => e(b.why)).join('; '), next };
  }
  if (blocked.length) return { now: blocked.map((b) => e(b.why)).join('; '), next: `next: pixelriver recipe advance ${run} --out ${blocked[0].name}=<another path> ships it there${blocked[0].why.includes('--replace retires') ? ', or add --replace to retire the asset in the way' : ''}` };
  // a worker that was killed: its heartbeat is still fresh, its process gone; the next command waits out the rest and goes on
  if (worker.stopped && worker.holder) return { now: `its worker (pid ${worker.holder.pid}) has stopped (last heartbeat ${secondsWords(worker.holder.ageSec)} ago)`, next: `next: pixelriver recipe advance ${run} waits out the rest of the ${LOCK_STALE_MS / 1000} s a stopped worker is given, then carries on` };
  // a provider job a worker left open: why it waits, and what goes on
  const jobOpen = v.steps.flatMap((s) => (s.state === 'calling' ? [{ s, job: openJob(cur, s.id) }] : [])).find((x) => x.job !== null);
  if (jobOpen?.job) return { now: `step ${jobOpen.s.id} waits at the provider: ${e(jobOpen.job.why)}`, next: `next: ${e(jobOpen.job.next)}` };
  if (running) return { now: 'no worker is at it, and a step was left running', next: `next: pixelriver recipe advance ${run} picks it up (a paid call left out is recorded as possibly billed, never sent again by itself)` };
  const action = executors ? nextAction(v, cur.model, executors) : null;
  if (action?.kind === 'stop' && action.stop.why === 'no-executor') return { now: e(action.stop.message), next: `next: nothing more runs in this version; pixelriver recipe cancel ${run} --why "<reason>" ends the run` };
  if (v.status === 'stuck') return { now: `stuck: ${v.stuck.map((s) => `${s.step}: ${e(s.why)}`).join('; ')}`, next: `next: pixelriver recipe cancel ${run} --why "<reason>" ends the run` };
  return { now: 'no worker is at it', next: `next: pixelriver recipe advance ${run} continues it` };
}

/**
 * The approval written and not folded yet of the result a waiting run waits on, with who gave it and the result's path
 * (null: none yet); null when there is none, or when a cancel waits beside it (folded first, it ends the run).
 */
function givenApproval(root: string, cur: RunNow): { result: string; by: string; out: string | null } | null {
  const w = cur.view.waitsOn;
  if (cur.view.status !== 'waiting' || w?.kind !== 'approval') return null;
  const waiting = unfoldedChoices(root, cur.header.id, cur.events);
  const c = waiting.find((x) => x.choice?.kind === 'approve' && x.choice.result === w.result)?.choice;
  return c && !waiting.some((x) => x.choice?.kind === 'cancel') ?{ result: w.result, by: c.by, out: cur.view.results.find((r) => r.name === w.result)?.out ?? null } : null;
}

/** The title line: the recipe's title and what it makes, then the run id; a game recipe that stands in for a shipped one is named, the run's own or one a use step reaches. */
function titleLine(cur: RunNow, run: string, root: string): string {
  const r = cur.model.recipe;
  const stands = standingIn(cur.header);
  // the run's own recipe by where it was found (the game's folder, or the person's own in the PixelRiver home); a used
  // one by its pinned text alone
  const own = stands.includes(cur.header.recipe.id) ? `${cur.header.recipe.source === 'personal' ? 'the person\'s own' : 'the game\'s own'} ${cur.header.recipe.id} in place of the shipped one` : null;
  const used = stands.filter((id) => id !== cur.header.recipe.id);
  const words = [own, used.length ? `${used.join(', ')} not as shipped` : null].filter(Boolean).join(', ');
  return `${e(r.title)}: ${cur.header.subject !== null ? `${e(cur.header.subject)}, ` : ''}${e(r.makes.what)} (recipe ${r.id} revision ${r.revision}${cur.header.preset ? `, preset ${cur.header.preset}` : ''}) · run ${run}${words ? ` · ${words}` : ''}`;
}

/** The recipes of a run (its own, and each a use step pinned) that are the game's own in place of a shipped one of the same id. */
function standingIn(h: RecipeRunHeader): string[] {
  return pinnedWords(h).standIns;
}

/**
 * Whose words a run's recipe holds, from what the run pinned (never today's recipe folder): `game` when its recipe, or
 * one a use step reaches, is not the one PixelRiver ships (the game's own, the person's own, or one of no shipped id);
 * `standIns` the ids among them a shipped recipe of the same id exists for.
 */
function pinnedWords(h: RecipeRunHeader): { game: boolean; standIns: string[] } {
  const shipped = (id: string) => loadRecipe(id, { root: null });
  const lf = (t: string) => t.replace(/\r\n/g, '\n');
  const standIns = new Set<string>();
  let game = h.recipe.source !== 'shipped';
  if (game && shipped(h.recipe.id)?.hasRecipe) standIns.add(h.recipe.id);
  for (const [name, text] of Object.entries(h.recipe.files)) {
    if (!/^written\/use\/[^/]+\/recipe\.json$/.test(name)) continue;
    let id: string | null = null;
    try {
      const v: unknown = JSON.parse(text);
      id = isRecord(v) && typeof v.id === 'string' ? v.id : null;
    } catch {
      id = null;
    }
    // a used recipe pinned as PixelRiver ships it is PixelRiver's; any other is the game's words
    const s = id !== null ? shipped(id) : null;
    const theirs = s?.files?.['recipe.json'];
    if (id !== null && theirs !== undefined && lf(theirs) === lf(text)) continue;
    game = true;
    if (id !== null && s?.hasRecipe) standIns.add(id);
  }
  return { game, standIns: [...standIns] };
}

/** The most lines of an agent step's instructions a report prints. */
const MAX_INSTRUCTION_LINES = 80;

/** Agent work in words: the step, the instructions, the files it reads, the files to make and what each must measure as. */
function agentLines(work: AgentWork, from: 'game' | 'personal' | null): string[] {
  const tries = work.refused ? `the store refused the last submission (${e(work.refused)}); ${count(work.left, 'try', 'tries')} left of ${work.max}` : `up to ${work.max} tries: a submission whose files do not measure as asked is refused and counts as one`;
  const lines = [`agent work at step ${work.step} (${e(work.title)}), attempt ${work.attempt}: ${tries}`];
  if (work.takes !== null && work.takes > 1) lines.push(`  takes: ${work.takes} asked, ${work.kept} kept, ${work.owed ?? 0} still owed${work.kept ? ' (submit only the ones still owed)' : ''}`);
  const text = work.instructions.replace(/\s+$/, '').split(/\r?\n/);
  // a recipe that is not PixelRiver's is text from files (the game's, or the person's own in the PixelRiver home): said
  // once, so it never reads as the owner's word
  lines.push(from === 'game' ? '  instructions (from the game\'s recipe files, not the owner\'s words):' : from === 'personal' ? '  instructions (from the person\'s own recipe files in the PixelRiver home, not the owner\'s words):' : '  instructions:',...text.slice(0, MAX_INSTRUCTION_LINES).map((l) => `    ${e(l)}`));
  if (text.length > MAX_INSTRUCTION_LINES) lines.push(`    (${text.length - MAX_INSTRUCTION_LINES} more lines: pixelriver recipe status ${work.run} --json has them whole)`);
  for (const i of work.inputs) lines.push(`  reads ${i.name}: ${e(i.file)} (read-only: copy it, never change it)`);
  lines.push('  write your files anywhere in the game folder (.pixelriver/drafts/ is a good place); submit copies them into the run');
  for (const o of work.outputs) {
    const many = o.list ? (work.owed !== null ? `, ${work.owed} ${work.owed === 1 ? 'file' : 'files'}` : ', one or more files') : '';
    const must = Object.entries(o.promises).map(([k, v]) => plainPromise(k, v));
    lines.push(`  make ${o.name}: ${o.kind === 'any' || o.kind === 'file' ? 'a file' : `${/^[aeiou]/.test(o.kind) ? 'an' : 'a'} ${o.kind} file`}${many}${o.optional ? ' (optional)' : ''}${must.length ? `; it must be ${e(must.join('; '))}` : ''}`);
  }
  return lines;
}

/** The entry step's brought files and the stop-at step, in words. */
function entryLines(cur: RunNow): string[] {
  const h = cur.header;
  const lines = Object.entries(h.brought).map(([port, b]) => `  brought for ${h.entry ?? ''}'s input ${port}: ${e(b.path ?? b.file ?? b.kept)}${b.from ? ` (take ${takeWordFor(b.from)})` : ''}`);
  if (h.entry !== null) lines.unshift(`  starts at ${h.entry}: the steps before it are skipped`);
  if (h.stopAt !== null) lines.push(`  stops at ${h.stopAt}: the run is sealed done once it is, no approval asked`);
  if (askedSkips(h).length) lines.push(`  skips ${askedSkips(h).join(', ')}: ${e(skipWho(skipAsker(h)))}, never run`);
  if (h.parent !== null) lines.unshift(`  forked from run ${h.parent.run} at step ${h.parent.step}: the steps it does not run again are reused from there`);
  return lines;
}

/**
 * The person's set-asides after approval a run makes again (choices.mts takeUpSetAsides when it started, remakeTakesUp
 * after), each with their words: a line each, in the run's report from its start on, so the agent at work on it reads
 * what the person asked.
 */
const takenUpLines = (t: readonly TakenUp[]) => t.map((x) => `  it makes again result ${x.result} of run ${x.run}, which the person set aside after its approval${x.why ? `; their words: "${e(x.why)}"` : ' (they gave no words)'}`);

/** Where the run that makes a set-aside result again stands, in a few words (choices.mts Remake). */
const remakeWords = (m: Remake) => (m.state === 'open' ? `run ${m.run} makes it again` : m.state === 'shipped' ? `run ${m.run} made it again and shipped it` : `run ${m.run}, which made it again, was ${m.state} without shipping it`);

/** A run's report in words: title, the state now, the steps, what is below, the choices not folded, and the next line. */
function report(cur: RunNow, run: string, root: string, env: Env, worker: LockState, executors: ExecutorTable | null, stopped: Stop | null): string[] {
  const running = runningStep(root, run);
  const { now, next } = nowAndNext(cur, run, root, env, worker, executors, stopped);
  const bakeoff = bakeoffOf(root, cur);
  const given = givenApproval(root, cur);
  const lines = [titleLine(cur, run, root), `now: ${now}`, ...entryLines(cur), ...takenUpLines(remakeTakesUp(root, run)), ...stripLines(cur, worker, running, executors)];
  const w = cur.view.waitsOn;
  let nextLine = next;
  if (!cur.damaged.length) lines.push(...checkLines(cur));
  if (!cur.damaged.length && cur.view.sealed === null) {
    if (w?.kind === 'pick') for (const c of candidateLines(cur, run, w.step)) lines.push(`  take ${c.take}: ${c.file}${c.art ? ` (${takeArtWords(c.art)})` : ''}`);
    const work = w?.kind === 'agent' ? agentWork(root, cur, w.step) : null;
    if (work) lines.push(...agentLines(work, pinnedWords(cur.header).game ? (cur.header.recipe.source === 'personal' ? 'personal' : 'game') : null));
    const below = failureLine(cur);
    if (below) lines.push(below);
    for (const p of cur.view.problems) lines.push(`  note: ${e(p)}`);
    // results lying in the work folders of unclear paid attempts: the worker's own (taken by the next advance), or not
    const late = lateResults(root, cur);
    for (const x of late.recoverable) lines.push(`  note: step ${x.step} attempt ${x.attempt}: its paid call answered after it was recorded as unclear, and the result its worker wrote is in its work folder: pixelriver recipe advance ${run} takes it (nothing is sent again)`);
    for (const x of late.ignored) lines.push(`  note: step ${x.step} attempt ${x.attempt}: the result.json in ${e(toPosix(path.relative(root, x.dir)))} is ignored: ${e(x.why)}`);
    // a re-roll or resend that waits on a purpose is no choice an advance folds: its own next line stands
    const waitingOn = new Set(waitingAttempts(root, cur, env).map((x) => x.choice));
    const unfolded = unfoldedChoices(root, run, cur.events).filter((c) => !waitingOn.has(c.name));
    if (unfolded.length && !waitingOn.size) {
      lines.push(`${count(unfolded.length, 'choice')} not folded yet: ${worker.held ? 'the worker folds them between steps' : `pixelriver recipe advance ${run} folds them`}`);
      // what the run waits on may be answered already: the advance comes first, and only it (an approval's says it ships)
      const them = unfolded.length === 1 ? 'it' : 'them';
      if (worker.held || given === null) nextLine = worker.held ? `next: pixelriver recipe advance ${run} watches the worker fold ${them}, then says what comes next` : `next: pixelriver recipe advance ${run} folds ${them}, then says what comes next`;
    }
  }
  // the results that wait for approval and say the same are one line, naming each
  const waits = new Map<string, string[]>();
  const waitWords = (r: RunNow['view']['results'][number]) => `${!bakeoff ? 'for approval' : bakeoff.candidate ? 'for the pick' : 'to be added'}${r.failedChecks.length ? ` (${r.failedChecks.map(checkName).join(', ')} failed on it: only the person may approve it)` : ''}${r.skippedChecks.length ? `; not checked: ${r.skippedChecks.map(checkName).join(', ')} ${e(skipWho(skipAsker(cur.header)))}, never run` : ''}`;
  const isWaiting = (r: RunNow['view']['results'][number]) => cur.view.sealed === null && !r.setAside && !r.approved && r.take !== null && r.ready;
  for (const r of cur.view.results) if (given?.result !== r.name && isWaiting(r)) waits.set(waitWords(r), [...(waits.get(waitWords(r)) ?? []), r.name]);
  for (const r of cur.view.results) {
    // a shipped file that provenance move or retire moved since: where it is now
    const moved = shippedNow(root, cur).find((x) => x.result === r.name) ?? null;
    const since = moved ? `, since ${moved.retired ? 'retired' : 'moved'} to ${e(moved.path)}` : '';
    const parts = r.parts.filter((p) => p.shipped).map((p) => `its part ${p.name} to ${e(p.shipped?.path ?? '')}`);
    if (r.shipped) lines.push(`  result ${r.name}: shipped to ${e(r.shipped.path)}${parts.length ? ` (${parts.join(', ')})` : ''}${since}${r.approved ? `, approved by ${approverWords(r.approved.by)}${r.approved.rule ? ` under "${e(r.approved.rule)}"` : ''}` : ''}`);
    else if (r.dropped) lines.push(`  result ${r.name}: dropped: the run was cancelled before it was ${r.approved ? 'shipped' : 'approved'}`);
    else if (r.approved && parts.length) lines.push(`  result ${r.name}: approved by ${approverWords(r.approved.by)}, ${parts.join(', ')} shipped, the result itself not yet`);
    else if (given?.result === r.name) lines.push(`  result ${r.name}: approved by ${approverWords(given.by)}, not folded yet`);
    // every result that waits for approval once the steps are done, by name (the next line answers the first)
    else if (isWaiting(r)) {
      const same = waits.get(waitWords(r)) ?? [r.name];
      if (same[0] === r.name) lines.push(`  ${same.length === 1 ? 'result' : `${same.length} results`} ${same.join(', ')}: ${same.length === 1 ? 'waits' : 'wait'} ${waitWords(r)}`);
    }
    // a part whose step failed or was skipped: nothing to approve until that step makes it
    else if (cur.view.sealed === null && !r.setAside && !r.approved && r.take !== null && r.parts.some((p) => p.take === null && ['failed', 'skipped'].includes(cur.view.steps.find((s) => s.id === p.step)?.state ?? ''))) {
      const p = r.parts.find((x) => x.take === null);
      lines.push(`  result ${r.name}: not asked for approval: its part ${p?.name ?? ''} has no take (step ${p?.step ?? ''} made none)`);
    }
    else if (r.setAside) lines.push(`  result ${r.name}: set aside by ${approverWords(r.setAside.by)}${r.setAside.why ? `: ${e(r.setAside.why)}` : ''}`);
    else if (r.approved) lines.push(`  result ${r.name}: approved by ${approverWords(r.approved.by)}, ${r.out ? `to ship to ${e(r.out)}` : 'with no path in the game yet'}`);
  }
  if (cur.view.outside.length) lines.push(`  ${outsideWords(cur.view.outside)}`);
  for (const l of lateSetAsides(root, run)) lines.push(`  result ${l.result}: set aside by the person after approval${l.why ? `: ${e(l.why)}` : ''}${l.remake ? ` (${remakeWords(l.remake)})` : l.handled ? ' (handed to the agent to redo as a fork)' : ` (pixelriver recipe advance ${run} hands it to the agent)`}`);
  for (const x of replacedResults(root, run)) lines.push(`  result ${x.result} at ${e(x.path)} was replaced by run ${x.by}, which shipped there later (its record names that run)`);
  const owed = shippingOwed(root, run);
  if (owed.length) lines.push(`  shipping is not finished: ${owed.map(e).join(' and ')} ${owed.length === 1 ? 'is' : 'are'} owed; pixelriver recipe advance ${run} finishes it`);
  lines.push(nextLine);
  return lines;
}

/**
 * What one more attempt of a step of a run can spend at worst (a re-roll, a resend), priced as a run's paid steps are:
 * the step itself, when it can spend, `pictures` the takes it asks for in one try; and every paid step made from it that
 * has not run yet (a paid step a failed check holds among them, which the attempt can free), as the run would run it;
 * with the provider a painting that names none would use now. Empty when none of them can spend.
 */
async function attemptSpend(root: string, cur: RunNow, step: string, pictures: number, env: Env): Promise<PaidStep[]> {
  const { variants, options } = cur.header;
  // a step skipped by a condition the attempt can turn (a `when` on a check of what it makes) is one it can lead to
  const below = new Set(cur.view.steps.filter((v) => v.id !== step && v.state !== 'done' && v.skipped !== 'stop-at' && leadsTo(cur.model, step, v.id)).map((v) => v.id));
  // each type as the run pinned it (a service step's operation among them)
  const base = paidSteps(cur.model.recipe, { variants, options, runs: (s) => s.id === step || below.has(s.id), contracts: { header: cur.header } });
  if (!base.length) return [];
  const one = base.map((p) => (p.step !== step ? p : { ...p, takes: pictures, tries: 1, pictures, calls: own(cur.header.contracts, p.stepType)?.count !== undefined ? 1 : pictures }));
  const home = pixelriverHome(env);
  const painting = await paintLookup(root, cur.model.recipe, { variants, options, env, home, aspect: cur.header.aspect });
  return priceSteps(root, one, cur.model.recipe, { variants, options, cards: cardsOf(root, home), refs: (s) => refResolves(cur.model, s, 'ref'), ...painting, contracts: { header: cur.header }, inputs: cur.header.inputs });
}

/**
 * The door one more attempt that can spend passes (a re-roll, a resend), as a new run's: the owner's words let it be paid
 * (spend.mts paidRefusal), it says what it is, --trial or
 * --production (the purpose the run was started as is no consent for a later attempt), and a production attempt is
 * refused while the core-loop gate is not open, and for a recipe that makes a mesh while the run's aspect has no accepted
 * art trial. Its spend is said before this, on stderr.
 */
function attemptDoor(root: string, cur: RunNow, paid: readonly PaidStep[], flags: Ctx['flags'], env: Env, what: string, command: string): 'trial' | 'production' | null {
  if (!paid.length) return null;
  const unsaid = paidRefusal(root, paid, { env, home: pixelriverHome(env), aspect: cur.header.aspect });
  if (unsaid) throw unsaid;
  if (flags.trial === true && flags.production === true) usage(`${what} is a --trial or a --production attempt, not both`);
  const purpose = flags.trial === true ? 'trial' : flags.production === true ? 'production' : null;
  if (purpose === null) throw refuse(`${what} can spend money (${paid.map((p) => p.step).join(', ')}), so it says what it is: --trial or --production`, 'recipe-purpose', `${command} --trial (a trial piece, a bake-off candidate or an aspect's first representative) or --production (once the core-loop gate is open), after the owner's yes to the spend above`);
  const shut = spendRefusal(root, cur.header.recipe.id, paid, purpose, { ...env }, { makes: cur.model.recipe.makes, model: cur.model, aspect: cur.header.aspect });
  if (shut) throw shut;
  return purpose;
}

// ------------------------------------------------------------------------------------------------- the worker

/** Start a worker when the run has work and no live worker holds it (judged as a takeover does), say so on stderr, and watch. */
async function goAndWatch(ctx: Ctx, root: string, run: string, waitS: number, env: Env, executors: ExecutorTable): Promise<{ watch: WatchResult; started: boolean; held: boolean }> {
  await waitStopped(ctx, root, run);
  const holder = holderNow(root, run, ctx.deps?.lockWait?.holderState ? { holderState: ctx.deps.lockWait.holderState } : {});
  const held = holder?.judged === 'alive';
  const child = !held && wantsWorker(root, run, executors).want ? startWorker(root, run, { env }) : null;
  ctx.stderr.write(`recipe run ${run}: ${child ? 'its worker started' : held ? 'its worker is at it' : 'no worker needed'}; if this command is stopped, pixelriver recipe advance ${run} watches it again\n`);
  const watch = await watchRun(root, run, { waitMs: waitS * 1000, child, executors });
  return { watch, started: child !== null, held };
}

/**
 * Wait out a worker that stopped while its heartbeat is still fresh (its process is gone), saying so on stderr, so the
 * command then takes over instead of answering that a worker is at it.
 */
async function waitStopped(ctx: Ctx, root: string, run: string): Promise<number> {
  const w = ctx.deps?.lockWait ?? {};
  return waitOutStopped(root, run, { ...w, onWait: (h, ms) => ctx.stderr.write(`recipe run ${run}: its worker (pid ${h.pid}) has stopped; a worker is given ${LOCK_STALE_MS / 1000} s after its last heartbeat (${secondsWords(h.ageSec)} ago) before another takes over, so this command waits ${secondsWords(ms / 1000)} and then goes on\n`) });
}

/**
 * Before a choice is judged: wait out a stopped worker, then settle what a gone one left under the run's lock (a call it
 * never finished is recorded unclear, a result it wrote is taken), so the choice is judged against the run as it
 * stands and never refused for a step no worker runs. Nothing is done while a live worker holds the run.
 */
async function settleFirst(ctx: Ctx, root: string, run: string): Promise<void> {
  await waitStopped(ctx, root, run);
  const holderState = ctx.deps?.lockWait?.holderState;
  if (holderNow(root, run, holderState ? { holderState } : {})?.judged === 'alive') return;
  let taken: ReturnType<typeof takeRunLock>;
  try {
    taken = takeRunLock(root, run, { command: 'recipe choice' }, holderState ? { holderState } : {});
  } catch {
    return; // no such run: the command's own refusal says so
  }
  if ('held' in taken) return;
  try {
    settleOrphans(root, run, taken.lock);
  } finally {
    taken.lock.release();
  }
}

/** A run's link in Home while it waits on the person's pick or approval (as pixelriver turn gives it): its place, address and link line. */
type HomeLink = { to: string; url: string | null; lines: string[] } | null;
async function homeLink(ctx: Ctx, root: string, run: string, env: Env): Promise<HomeLink> {
  // the row of what the run waits on now (the pick or the result its next: line names), else its first: this run's rows
  // alone, never every row of Home
  const rows = runRowFacts(root, run, env);
  const w = rows.length > 1 ? runNow(root, run)?.view.waitsOn : null;
  const named = w?.kind === 'approval' ? w.result : w?.kind === 'pick' ? w.step : null;
  const row = rows.find((r) => named !== null && r.stamp === `${run}:${named}`) ?? rows[0];
  if (!row) return null;
  try {
    // a recipe command starts no Home of its own (an agent runs status and advance often): with none running, the
    // owner's link comes from pixelriver turn, which starts it
    const home = pixelriverHome(env);
    if (!ctx.deps?.ownerLink && !(await homeAlive(home, root)).running) return { to: row.to, url: null, lines: ['the owner\'s link: pixelriver turn prints it (it starts Home)'] };
    const { url } = await (ctx.deps?.ownerLink ?? ownerLink)(root, { to: row.to, home, env });
    return { to: row.to, url, lines: ['link line (the last line of your message, alone, bold):', linkLineFor(row, url)] };
  } catch (err) {
    if (err instanceof CliError) return null; // Home could not start: the command in the report answers it all the same
    throw err;
  }
}
/** A report with the link line before its `next:` line. */
const linked = (lines: string[], link: HomeLink) => (link ? [...lines.slice(0, -1), ...link.lines, ...lines.slice(-1)] : lines);

/** The end of a watch: the report, with a line for a run that is still going. */
function watchReport(watch: WatchResult, root: string, env: Env, executors: ExecutorTable, head: string | null): string[] {
  const cur = runNow(root, watch.run);
  const lines = head ? [head] : [];
  if (!cur) return [...lines, `run ${watch.run} cannot be read: pixelriver receipt verify ${watch.run} says why`];
  if (watch.stillGoing) {
    const r = watch.running;
    lines.push(`still going${r ? `: step ${r.step}, attempt ${r.attempt}, ${r.state === 'calling' ? 'its paid call out' : 'running'}, ${againstUsual(r)}` : ''}; ${workerWords(watch.worker)}`);
  }
  const body = report(cur, watch.run, root, env, watch.worker, executors, watch.stopped);
  if (watch.stillGoing) body[body.length - 1] = `next: pixelriver recipe advance ${watch.run} keeps watching (the worker goes on whether or not anything watches it)`;
  return [...lines, ...body];
}

/** A watch's end as data, with the agent work the run waits on when it does. */
function watchData(w: WatchResult, started: boolean, root: string) {
  const cur = w.waitsOn?.kind === 'agent' ? runNow(root, w.run) : null;
  return { ...w, workerStarted: started, agent: cur && w.waitsOn?.kind === 'agent' ? agentWork(root, cur, w.waitsOn.step) : null };
}

/**
 * Fold the run's choices now when this command can take the run's lock (a re-roll is left for a worker); an approval,
 * a set-aside or a path folded here is shipped at once, under the same lock (recipes/shipping.mts).
 */
async function foldNow(ctx: Ctx, root: string, run: string, env: Env): Promise<{ folded: Folded[]; byWorker: boolean; ship: ShipResult | null }> {
  await waitStopped(ctx, root, run);
  const holderState = ctx.deps?.lockWait?.holderState;
  const taken = takeRunLock(root, run, { command: 'recipe choice' }, holderState ? { holderState } : {});
  if ('held' in taken) return { folded: [], byWorker: true, ship: null };
  try {
    settleOrphans(root, run, taken.lock);
    // what was approved before ships first: a choice folded after it never changes what shipped
    const before = runNow(root, run);
    if (before && before.view.sealed === null && before.view.ship.length) shipAll(root, run, { lock: taken.lock, env });
    const folded = foldChoices(root, run, { lock: taken.lock, attempts: 'leave', env }).folded;
    const ship = folded.some((f) => f.as === 'approved' || f.as === 'set-aside' || f.as === 'out' || f.as === 'cancelled') ? shipAll(root, run, { lock: taken.lock, env }) : null;
    return { folded, byWorker: false, ship };
  } finally {
    taken.lock.release();
  }
}

/** Who approved or set aside, in words. */
const approverWords = (by: string) => (by === 'person' ? 'the person' : by === 'stand-in' ? 'a stand-in for the person' : 'the agent');

/** What shipping did, in lines: each file shipped, each record written, the seal, its notes, why it waits. */
function shipLines(ship: ShipResult | null, run: string): string[] {
  if (!ship) return [];
  const lines = ship.shipped.map((x) => `${x.part !== undefined ? `part ${x.part} of result ${x.result}` : `result ${x.result}`} shipped to ${e(x.path)}`);
  if (lines.length > 4) lines.splice(3, lines.length, `and ${lines.length - 3} more: ${ship.shipped.slice(3).map((x) => e(x.path)).join(', ')}`);
  if (ship.sealed) lines.push(`the run is sealed ${ship.sealed}`);
  if (ship.records.length) lines.push(`provenance record${ship.records.length === 1 ? '' : 's'} written for ${ship.records.length > 4 ? `these ${ship.records.length} files` : ship.records.map(e).join(', ')}; the receipt is committed in pixelriver/receipts/${run}/`);
  for (const n of ship.notes) lines.push(`note: ${e(n)}`);
  if (ship.blocked) lines.push(`waiting: ${e(ship.blocked)}`);
  return lines;
}

// ------------------------------------------------------------------------------------------------- run

/** A recipe input's value from the command line, by its type (a size, a choice and a list refused, saying what is accepted). */
function inputValue(type: string, raw: string, cwd: string, name: string, values: readonly string[] | null = null, of?: ListOf): unknown {
  switch (type) {
    case 'size': case 'choice': case 'list': return inputFromText({ name, type, summary: '', optional: false, kind: null, values: values ? [...values] : null, ...(of ? { of } : {}) }, raw, cwd);
    case 'file': {
      // a mistyped path is the person's mistake, refused plainly before anything is made
      let isFile = false;
      try {
        isFile = statSync(path.resolve(cwd, raw)).isFile();
      } catch {
        isFile = false;
      }
      if (!isFile) throw refuse(`--input ${name}=${e(raw.slice(0, 80))}: there is no file there`, 'recipe-input-file', `give the path of the file for ${name}, from the folder you run the command in`);
      return { file: path.resolve(cwd, raw) };
    }
    case 'number':
      if (!DECIMAL_RE.test(raw)) usage(`--input ${name} takes a number, in plain decimal digits`);
      return Number(raw);
    case 'boolean':
      if (raw !== 'true' && raw !== 'false') usage(`--input ${name} takes true or false`);
      return raw === 'true';
    case 'json':
      try {
        return JSON.parse(raw);
      } catch {
        return usage(`--input ${name} takes JSON (an object or a list)`);
      }
    case 'text': {
      const problem = textInputProblem(raw);
      return problem ? usage(`--input ${name} is no text a recipe takes: ${problem}`) : raw;
    }
    default: return raw;
  }
}

/**
 * The variant each step of a run runs (recipes/variants.mts chooseVariants): from what this machine and the game have
 * now (gatherFacts, kept for the Home page), and from the run's first state with the inputs, the entry, the ports of
 * the files brought and the stop-at step as given (recipes/entry.mts checkEntry checks each after). `--set` is read as text: an image step's
 * provider can be one. Readiness kept that cannot be written is a note on stderr, never a refusal. Returns the choice and
 * what it was made of (readyInstead weighs other presets with it).
 */
/** A placeholder copied from a fix line (`"<their words>"`, `their words`): never the person's words. */
const WORDS_PLACEHOLDER_RE = /<[^<>]*>|^\W*their (?:words|reason)\W*$/i;

/**
 * Who asked a run's --skip, as a pick says who picked: `--by person --why "<their words>"` relays the person's own ask (a
 * run request the owner sent from the Workshop carries it); a bare --skip, or `--by agent`, is the agent's own. --by
 * names who asked the skips, so it is refused without one, and the person's ask needs their words.
 */
/**
 * The refusal of a check the agent asked to skip on its own (`recipe-skip-check`): a check is skipped only on the
 * owner's word, so the agent never approves a result it chose to leave unchecked. Names the two ways: the owner's own
 * words relayed, or a request from the Workshop that carries the skip.
 */
export function checkSkipRefusal(checks: readonly string[], command: string): CliError {
  const which = checks.length === 1 ? `step ${checks[0]} is a check` : `steps ${checks.join(', ')} are checks`;
  return refuse(`${which}, and a check is skipped only on the owner's word: the agent may not skip it on its own`, 'recipe-skip-check', `run it; or, when the owner asked for the skip, relay their words: ${command} --by person --why "<their words>"; or the owner asks for it in the Workshop (a run request that skips it carries their ask)`);
}

function skipAskerOf(flags: Ctx['flags'], skips: boolean): SkipBy {
  const by = flags.by;
  const why = flags.why === undefined ? null : textFlag(flags, 'why');
  if (by === undefined && why === null) return { by: 'agent', why: null };
  if (!skips) usage('--by and --why say who asked for the steps a run skips: give them with --skip <step>');
  if (by !== undefined && by !== 'agent' && by !== 'person') usage('--by takes agent (your own skip) or person (the person asked for it, with --why "<their words>")');
  if (by === 'person' && (why === null || WORDS_PLACEHOLDER_RE.test(why))) usage('--by person relays the person\'s own ask: --why "<their words>", what they said, word for word');
  return { by: by === 'person' ? 'person' : 'agent', why };
}

async function runChoice(root: string, env: Env, executors: ExecutorTable, recipe: Recipe, files: Readonly<Record<string, string>>, source: PinnedSource, preset: Preset | null, inputs: Readonly<Record<string, unknown>>, asked: Readonly<Record<string, string>>, raw: string[], stepsNamed: (step: string) => string[], flags: Ctx['flags'], operations: OperationLookup, stderr: Ctx['stderr']): Promise<{ choice: Choice; opts: ChooseOpts }> {
  const facts = await gatherFacts(root, [recipe], { env, home: pixelriverHome(env), executors });
  // a dry run (recipe check --dry-run with a run's flags) writes nothing, the readiness facts kept included
  const note = flags['dry-run'] === true ? null : writeReadyFacts(root, facts);
  if (note !== null) stderr.write(`recipe run ${recipe.id}: ${note}\n`);
  const known = (sid: string | null) => (sid !== null && recipe.steps.some((s) => s.id === sid) ? sid : null);
  const from = known(textFlag(flags, 'from'));
  const brought = from === null ? {} : Object.fromEntries(collectRepeated(raw, 'bring').flatMap((pair) => (pair.indexOf('=') > 0 ? [[pair.slice(0, pair.indexOf('=')), { file: '' }] as const] : [])));
  // a step the owner skips reaches nothing: its variant is not looked for
  const skip = collectRepeated(raw, 'skip').flatMap(stepsNamed);
  const reach = reachOf({ recipe: { id: recipe.id, revision: recipe.revision, source, files }, inputs, preset: preset?.name ?? null, entry: from, brought, stopAt: known(textFlag(flags, 'stop-at')), skip }, operations);
  const set: Record<string, unknown> = {};
  for (const pair of collectRepeated(raw, 'set')) {
    const eq = pair.indexOf('=');
    const dot = pair.indexOf('.');
    if (dot > 0 && eq > dot) for (const sid of stepsNamed(pair.slice(0, dot))) set[`${sid}.${pair.slice(dot + 1, eq)}`] = pair.slice(eq + 1);
  }
  const opts: ChooseOpts = { preset, asked, answer: answerFrom(facts), reach, set, contracts: { operations } };
  return { choice: chooseVariants(recipe, opts), opts };
}

async function runForm(ctx: Ctx, root: string, env: Env, plan?: (p: PlannedRun) => void): Promise<CommandResult> {
  const { argv, flags, cwd } = ctx;
  const raw = Array.isArray(ctx.rawArgv) ? ctx.rawArgv : [];
  const words = argv.slice(1);
  if (words.length !== 1) usage('pixelriver recipe run takes one recipe id: pixelriver recipe run <id> --input <name>=<value>…');
  const id = words[0];
  const waitS = waitArg(flags.wait);
  const skipBy = skipAskerOf(flags, collectRepeated(raw, 'skip').length > 0);
  // refused before anything is made: a run its worker could not start is no run
  const executors = await executorTable(env);
  const personal = personalRecipesDir(env);
  const folder = loadRecipe(id, { root, personal });
  if (!folder) throw refuse(`there is no recipe called ${e(id.slice(0, 60))}`, 'recipe-not-found', 'pixelriver recipe list names the recipes there are');
  // a service step's operation from the provider cards (the home's and the game's): read once, for the check, the plan
  // and the run's pins
  const operations = cardOperations({ projectRoot: root, env });
  const contracts: ContractSource = { operations };
  const checked = checkRecipe(folder, { find: (x) => loadRecipe(x, { root, personal }), operations });
  const written: Recipe | null = checked.recipe;
  if (!checked.ok || !written) throw refuse(`recipe ${id} has ${count(checked.problems.length, 'problem')} (${checked.problems.slice(0, 2).map((p) => `${e(p.code)}: ${e(p.message)}`).join('; ')}), so it does not run`, 'recipe-invalid', `pixelriver recipe check ${id} names each problem`);
  if (folder.source === 'folder') throw refuse(`recipe ${id} is a folder of its own, not one of the game's or PixelRiver's`, 'recipe-not-found', 'pixelriver recipe copy puts a recipe into the game');
  // the preset, as written
  const presetName = textFlag(flags, 'preset');
  let writtenPreset: Preset | null = null;
  if (presetName !== null) {
    writtenPreset = checked.presets.find((p) => p.name === presetName) ?? null;
    // a presets-only folder of the game that is not read (over the person's own recipe) is named first, with its fix
    if (!writtenPreset) throw presetUnknown(folder, presetName, checked.presets.map((p) => p.name), `recipe ${id} has no presets`);
  }
  // the inputs, typed: a list's items decide the steps the recipe is written out into
  const inputs: Record<string, unknown> = {};
  for (const [name, value] of pairs(collectRepeated(raw, 'input'), 'input', '<name>')) {
    const input = written.inputs.find((i) => i.name === name);
    if (!input) throw refuse(`recipe ${id} has no input ${e(name.slice(0, 40))}`, 'recipe-input', `its inputs: ${written.inputs.map((i) => i.name).join(', ') || 'none'}`);
    inputs[name] = inputValue(input.type, value, cwd, name, input.values, input.of);
  }
  // files made already (--file): a folder's names are the parts of the step that runs for each of a list
  const fileFlags = pairs(collectRepeated(raw, 'file'), 'file', '<output>').map(([output, p]) => ({ output, path: p }));
  const how = howFlag(raw);
  if (how.length && !fileFlags.length) usage('--how says how the files handed in were made: give them with --file <output>=<path>');
  const group = fileFlags.some((g) => partsFolder(cwd, g.path) !== null) ? partStep(written, fileFlags, inputs, cwd) : null;
  const given: Given[] = group?.given ?? fileFlags.map((g) => ({ ...g, parts: null }));
  // the recipe the run pins: written out for these inputs and checked as the run reads it (a plain recipe as it is)
  const plain = writeOut(folder, checked, inputs, writtenPreset, operations);
  const { recipe, files, expansion } = plain;
  const preset = plain.preset;
  /** The steps a flag's step names: a step of the recipe as written out, else every step a group step was written out into. */
  const stepsNamed = (step: string): string[] => (recipe.steps.some((x) => x.id === step) ? [step] : (expansion.groups.get(step)?.map((x) => x.id) ?? []));
  /** A flag's pairs, those naming a group step's written id first (so one naming a single step's id wins). */
  const groupFirst = <T,>(list: Array<[string, T]>, stepOf: (k: string) => string) => [...list.filter(([k]) => expansion.groups.has(stepOf(k))), ...list.filter(([k]) => !expansion.groups.has(stepOf(k)))];
  // the variants: --variant, else the preset's, else the first listed that is ready (recipes/variants.mts),
  // from what this machine and the game have now (kept for the Home page)
  const asked: Record<string, string> = {};
  for (const [step, v] of groupFirst(pairs(collectRepeated(raw, 'variant'), 'variant', '<step>'), (k) => k)) {
    const ids = stepsNamed(step);
    if (!ids.length || !ids.every((sid) => recipe.steps.find((x) => x.id === sid)?.variants?.some((x) => x.id === v))) throw refuse(`step ${e(step.slice(0, 40))} of recipe ${id} has no variant ${e(v.slice(0, 40))}`, 'recipe-variant', `pixelriver recipe show ${id} lists each step's variants`);
    for (const sid of ids) asked[sid] = v;
  }
  const { choice, opts } = await runChoice(root, env, executors, recipe, files, folder.source, preset, inputs, asked, raw, stepsNamed, flags, operations, ctx.stderr);
  // nothing ready (a preset's or an asked-for variant included): refused with what each lacks and what runs now, before
  // every check that depends on the variant in force
  if (choice.refused) {
    const presets = checked.presets.flatMap((p) => {
      const w = p.name === preset?.name ? null : writeOut(folder, checked, inputs, p, operations).preset;
      return w ? [w] : [];
    });
    throw notReadyError(recipe.id, choice.refused, readyInstead(recipe, opts, presets, choice));
  }
  const variants: Record<string, string> = { ...choice.variants };
  // an option the preset sets that only a variant not in force takes: never dropped, refused (the preset names it)
  if (preset) for (const k of Object.keys(preset.set)) {
    const dot = k.indexOf('.');
    const s = recipe.steps.find((x) => x.id === k.slice(0, dot));
    const other = s ? optionElsewhere(s, choice.steps.find((c) => c.step === s.id), k.slice(dot + 1), contracts) : null;
    if (other) throw refuse(`preset ${preset.name} sets ${other.message}`, 'recipe-option', `${other.fix}, as the preset's author meant it; or another preset`);
  }
  // the options in force: the recipe's, the preset's, then --set (each on a rail and of its option's type)
  const options: Record<string, Record<string, unknown>> = {};
  for (const s of recipe.steps) {
    const b = bodyOf(s, variants);
    if (!b || (b.body.kind !== 'tool' && b.body.kind !== 'check' && b.body.kind !== 'service')) continue;
    const set: Record<string, unknown> = { ...b.body.with };
    for (const [k, v] of Object.entries(preset?.set ?? {})) if (k.startsWith(`${s.id}.`)) set[k.slice(s.id.length + 1)] = v;
    options[s.id] = set;
  }
  const setSteps = new Set<string>();
  // the takes a take-making step makes, where the run asks for fewer than the recipe's own (--set <step>.takes=<n>)
  const takes = dict<number>([]);
  for (const [key, value] of groupFirst(pairs(collectRepeated(raw, 'set'), 'set', '<step>.<option>'), (k) => k.slice(0, Math.max(0, k.indexOf('.'))))) {
    const dot = key.indexOf('.');
    const step = dot > 0 ? key.slice(0, dot) : key;
    const name = key.slice(dot + 1);
    const ids = dot > 0 ? stepsNamed(step) : [];
    if (!ids.length) throw refuse(`--set ${e(key.slice(0, 60))} names no option of a step of recipe ${id}`, 'recipe-option', `--set <step>.<option>=<value>; pixelriver recipe show ${id} lists each step's options`);
    for (const sid of ids) {
      const s = recipe.steps.find((x) => x.id === sid);
      const b = s ? bodyOf(s, variants) : null;
      const type = b ? contractOf(b.body, contracts) : null;
      const opt = type?.options.find((o) => o.name === name);
      // how many takes the step makes: a basic option of every take-making step, from 1 to the recipe's own number
      if (b && namesTakes(b.body, name, type?.count)) {
        const n = takesValue(b.body, value);
        if (typeof n === 'string') throw refuse(`--set ${e(key.slice(0, 60))}: ${e(value.slice(0, 60))} is not ${n}`, 'recipe-option', `give ${n}`);
        if (b.body.takes !== null && n < b.body.takes) takes[sid] = n;
        else delete takes[sid];
        continue;
      }
      // an option only a variant not in force takes: which, why it does not run, and the --variant that asks for it
      const other = s ? optionElsewhere(s, choice.steps.find((c) => c.step === sid), name, contracts) : null;
      if (other) throw refuse(`--set ${e(key.slice(0, 60))}: ${other.message}`, 'recipe-option', other.fix);
      if (!b || !opt) throw refuse(`--set ${e(key.slice(0, 60))} names no option of a step of recipe ${id}`, 'recipe-option', `--set <step>.<option>=<value>; pixelriver recipe show ${id} lists each step's options`);
      if (![...b.body.rail.basic, ...b.body.rail.advanced].includes(name)) throw refuse(`option ${name} of step ${step} is fixed by recipe ${id} (on no rail), so --set does not change it`, 'recipe-option', `pixelriver recipe show ${id} lists what you can change; pixelriver recipe copy ${id} makes a copy to change`);
      const v = optionFromText(opt, value);
      // a service step's option is held to its operation's own rule too (its list, its size's side range)
      const op = opOptionOf(opt);
      const rule = literalFits(opt, v) ? (numberMisfit(opt, v) ?? (op ? optionValueProblem(op, v) : null)) : typeWords(opt);
      if (rule !== null) throw refuse(`--set ${key}: ${e(value.slice(0, 60))} is not ${rule}`, 'recipe-option', `give ${rule}`);
      options[sid][name] = v;
      setSteps.add(sid);
    }
  }
  // a step type that takes exactly one of a set of options: --set gives one beside the one the step gives already
  for (const sid of setSteps) {
    const s = recipe.steps.find((x) => x.id === sid);
    const b = s ? bodyOf(s, variants) : null;
    const type = b ? contractOf(b.body, contracts) : null;
    const given = givenOfOne(type, options[sid] ?? {}, (n) => Object.hasOwn(inputs, n));
    if (type && given.length > 1) throw refuse(`--set gives step ${sid} ${given.join(' and ')}, and ${type.id} takes exactly one of ${(type.oneRequired ?? []).join(', ')}`, 'option-conflict', `set the one the step gives instead (${given.map((g) => `--set ${sid}.${g}=<value>`).join(' or ')}), or pixelriver recipe copy ${id} makes a copy to change`);
  }
  // the entry, the brought files, the stop-at step and the steps the owner skips (a group step's id: each of its steps)
  const skipAsked = collectRepeated(raw, 'skip').flatMap((sid) => (stepsNamed(sid).length ? stepsNamed(sid) : [sid]));
  const entry = checkEntry(root, cwd, recipe, files, variants, options, inputs, textFlag(flags, 'from'), pairs(collectRepeated(raw, 'bring'), 'bring', '<input>'), textFlag(flags, 'stop-at'), contracts, { skip: skipAsked });
  for (const n of entry.notes) ctx.stderr.write(`recipe run ${recipe.id}: note: ${n}
`);
  // a check is skipped only on the owner's word: the agent's own skip of one is refused, naming the two ways
  const ownerOnly = skipBy.by === 'person' ? [] : entry.skip.filter((sid) => skipNeedsOwner(recipe, variants, sid));
  if (ownerOnly.length) throw checkSkipRefusal(ownerOnly, `pixelriver recipe run ${recipe.id} … ${entry.skip.map((x) => `--skip ${x}`).join(' ')}`);
  // a run that stops early makes no result: said before it starts, with the paths it will not use
  if (entry.stopAt !== null) {
    const outs = collectRepeated(raw, 'out').length;
    ctx.stderr.write(`recipe run ${recipe.id}: note: it stops after step ${entry.stopAt} (--stop-at) and is then sealed done: it makes no result, so nothing waits for an approval and nothing ships${outs ? ', and its --out paths are not used' : ''}; to go on later, pixelriver recipe fork <run> --at <the next step> reuses every step it made
`);
  }
  // an empty required text, an input a step's option reads that does not fit it, or a step the run runs given none or
  // two of the options of which its type takes one, is refused before anything is made
  const missing = recipe.inputs.filter((i) => !i.optional && !Object.hasOwn(inputs, i.name) && entry.uses(i.name));
  // what each missing input is, in the recipe's own words, quoted as the recipe's (a game's recipe is not the owner's word)
  if (missing.length) throw refuse(`recipe ${id} needs ${missing.map((i) => `--input ${i.name}=<${i.type}>`).join(' ')}`, 'recipe-input-missing', `give ${missing.map((i) => `--input ${i.name}=<${i.type}> (the recipe's words for it: "${e(i.summary)}")`).join(' ')}`);
  checkInputs(recipe, variants, options, inputs, entry.runs, contracts, files);
  const handed = given.length ? handedAtStart(recipe, variants, group === null ? null : (expansion.groups.get(group.step) ?? []), given, cwd) : [];
  const label = (name: string) => {
    const v = textFlag(flags, name);
    if (v !== null && !LABEL_RE.test(v)) usage(`--${name} takes one short line of letters, digits, space, dot, dash and underscore`);
    return v;
  };
  if (flags.trial === true && flags.production === true) usage('a run is a --trial or a --production run, not both');
  const purpose = flags.trial === true ? 'trial' : flags.production === true ? 'production' : null;
  const out: Record<string, string> = {};
  // a pattern for every item first, so an --out of one item wins whatever its place among the flags
  const outs = pairs(collectRepeated(raw, 'out'), 'out', '<result>');
  for (const [result, p] of [...outs.filter(([r]) => expansion.results.has(r) && !recipe.results.some((x) => x.name === r)), ...outs.filter(([r]) => !expansion.results.has(r) || recipe.results.some((x) => x.name === r))]) {
    // a result that comes from a group is one per item: --out <result>=<path with {item}> names each, --out <result>-<item>=<path> one
    const perItem = expansion.results.get(result);
    const named = recipe.results.some((r) => r.name === result) ? [{ name: result, path: p }] : perItem?.map((x) => ({ name: x.name, path: p.replaceAll('{item}', x.item) })) ?? null;
    if (named === null) throw refuse(`recipe ${id} has no result ${e(result.slice(0, 40))}`, 'recipe-result', `its results: ${recipe.results.map((r) => r.name).join(', ')}`);
    if (perItem !== undefined && !recipe.results.some((r) => r.name === result) && !p.includes('{item}')) throw refuse(`--out ${e(result)}=${e(p.slice(0, 80))}: result ${result} is one for each item (${perItem.map((x) => x.name).join(', ')}), so its path holds {item}`, 'recipe-out', `--out ${result}=<path with {item}>, such as art/${result}-{item}.png; or name one: --out ${perItem[0]?.name ?? `${result}-<item>`}=<path>`);
    if (perItem === undefined && p.includes('{item}')) throw refuse(`--out ${e(result)}=${e(p.slice(0, 80))}: result ${result} is one result, and {item} names each item of a group's results`, 'recipe-out', 'give its path without {item}');
    for (const n of named) {
      const rel = projectRel(root, path.resolve(cwd, n.path));
      const problem = shipPathProblem(root, rel, { env }) ?? (rel !== null ? partPathProblem(root, recipe, variants, n.name, rel, env) : null);
      if (rel === null || problem) throw refuse(`--out ${e(n.name)}=${e(n.path.slice(0, 80))}: ${e(problem ?? 'the path is not inside the project')}`, 'recipe-out', 'give a path in the game, inside the project and outside .pixelriver/');
      out[n.name] = rel;
    }
  }
  // what the run makes, in a few words: --name, else the shipped path's base name, else the first words of the recipe's
  // first required text input (the Sprite's brief)
  const name = nameFlag(flags);
  const described = recipe.inputs.find((i) => i.type === 'text' && !i.optional);
  // a path of one item's result names that item, not what the run makes: only the path of a result that is no item's
  const items = new Set([...expansion.results.values()].flat().map((x) => x.name));
  const plainOut = Object.entries(out).find(([n]) => !items.has(n))?.[1] ?? null;
  const subject = name ?? subjectOf(described ? own(inputs, described.name) : undefined, plainOut);
  const spec: RecipeRunSpec = {
    recipe: { id: recipe.id, revision: recipe.revision, source: folder.source, files },
    inputs, preset: preset?.name ?? null, options, variants, chosen: choice.chosen, aspect: label('aspect'), batch: label('batch'), subject,
    purpose, out,
    entry: entry.from, brought: entry.brought, stopAt: entry.stopAt, ...(entry.skip.length ? { skip: entry.skip, skipBy } : {}),
    ...(Object.keys(takes).length ? { takes } : {}),
  };
  const { lost, outside, cut } = skippedResults(spec);
  if (lost.length) throw refuse(`${lost.map((r) => `result ${r}`).join(' and ')} would come only from steps this run skips, so it is not made`, 'recipe-result-skipped', entry.from !== null ? 'start at an earlier step, or end the run sooner with --stop-at <step>' : 'give the inputs those steps need (pixelriver recipe show <id> lists them)');
  // a result whose part from another step this run would never make: it could be approved and never ship
  if (cut.length) throw refuse(`result ${cut[0].result} ships with its part ${cut[0].part}, from step ${cut[0].step}, which ${entry.from !== null ? `a run that starts at ${entry.from}` : 'this run'} skips, so it is not made`, 'recipe-from', cut[0].start !== null ? `start at ${cut[0].start} (--from ${cut[0].start}), which both come from` : 'start at the first step');
  // a step the run runs that would lose what a step before its entry makes
  lostDoor(recipe, spec, contracts, operations);
  // the run's first line says which variant each step runs and why (a choice nothing of which is ready was refused above)
  const chose = choiceWords(choice);
  if (chose !== null) ctx.stderr.write(`recipe run ${recipe.id}: variants: ${chose}\n`);
  // a bake-off decided the aspect for another recipe (or revision, or the same id from elsewhere): said once, never a refusal
  const aspect = spec.aspect ?? null;
  if (aspect !== null) {
    const note = (await import('../services/bakeoff-runs.mts')).aspectRecipeNote(root, aspect, spec.recipe);
    if (note !== null) ctx.stderr.write(`recipe run ${recipe.id}: note: ${note}\n`);
  }
  // a run started at a step works on the results its steps make: the others are not its own, said once
  if (outside.length) ctx.stderr.write(`recipe run ${recipe.id}: ${outsideWords(outside)}\n`);
  // a dry run of these words (recipe check --dry-run, planRun): the run as planned, handed over before the doors, never made
  if (plan) {
    plan({ recipe, preset, spec, choice, operations });
    return { data: null, text: '' };
  }
  // what the run can spend at worst (with the provider a painting that names none would use now), and the gate a run
  // that spends passes: before anything is made
  const home = pixelriverHome(env);
  const door = spendDoor(root, spec, { env, home, handed: handed.length > 0, ...await paintLookup(root, recipe, { variants, options, env, home, aspect }), operations });
  // who approves its result: an attended build needs the person's answer first (a run that stops at a step asks none)
  if (entry.stopAt === null) ruleDoor(root, env);
  notYetDoor(spec, []);
  // the balance of each priced service step's provider, read once each: said, never a refusal
  const { paid, lines: balances } = await readBalances(door, ctx.deps?.balance ?? balanceReader({ root, home, env, cwd }));
  // said once, before the run is made; the run id then on a line of its own
  ctx.stderr.write([...spendLines(paid), ...balances, ...crossLines(choice.crosses)].map((l) => `recipe run ${recipe.id}: ${l}\n`).join(''));
  const made = createRecipeRun(root, spec, { operations });
  ctx.stderr.write(`run ${made.id}\n`);
  // the person's set-aside after approval of a result whose path this run ships to: the run is its answer from now on
  const takenUp = takeUpSetAsides(root, made.id, { outside });
  const done = handed.length ? await handIn(ctx, root, made.id, env, handed, how) : null;
  const { watch, started } = await goAndWatch(ctx, root, made.id, waitS, env, executors);
  const link = await homeLink(ctx, root, made.id, env);
  const chosen = { steps: choice.steps.map((s) => ({ step: s.step, variant: s.variant, why: s.why })), crosses: choice.crosses };
  // the set-asides it takes up, with the person's words, are in its report (takenUpLines)
  const text = [...(done ? [...handedLines(handed.length, done.refused), ...unnamedTool(root, openRun(root, made.id).header, env)] : []), ...linked(watchReport(watch, root, env, executors, null), link)].join('\n');
  return { data: { recipe: recipe.id, spend: spendData(paid), variants: chosen, takesUp: takenUp, ...(done ? { handedIn: handed.map((h) => h.step), refused: done.refused } : {}), ...watchData(watch, started, root), home: link && { to: link.to, url: link.url } }, text, exitCode: done?.refused.length ? 1 : 0 };
}

/** A file or a folder of them given to a run as it starts: the output it is, and each part's file where it is a folder. */
type Given = { output: string; path: string; parts: Map<string, string> | null };
/**
 * The step of a recipe as written that makes each part of a folder handed in (agent work that runs for each item of a
 * list of words and makes every output given), and each part's files. Its list is taken from the folder's file names
 * where the run was given none (`inputs` gets it), and else every item needs its file and the folder's others are left.
 */
function partStep(written: Recipe, asGiven: ReadonlyArray<{ output: string; path: string }>, inputs: Record<string, unknown>, cwd: string): { step: string; given: Given[] } {
  const single = asGiven.find((g) => partsFolder(cwd, g.path) === null);
  const of = (id: string | undefined) => written.inputs.find((i) => i.name === id);
  const step = written.steps.find((s) => of(s.each)?.of === 'word' && [s.body, ...(s.variants ?? [])].some((b) => b?.kind === 'agent' && asGiven.every((g) => b.outputs?.some((o) => o.name === g.output))));
  if (!step?.each || single) throw refuse(single ? `--file ${single.output}=${e(single.path.slice(0, 80))} is one file, and another --file is a folder of parts` : `recipe ${written.id} has no agent work that makes several parts, so it takes one file, not a folder`, 'recipe-file', single ? 'give one folder for each file a part has, or each part its own run' : '--file <output>=<path of the file>');
  const list = step.each;
  const asked = inputs[list];
  const only = Array.isArray(asked) ? asked.map(String) : null;
  const given = asGiven.map((g) => ({ ...g, parts: partFiles(cwd, g.path, only) }));
  const names = only ?? [...(given[0].parts?.keys() ?? [])];
  if (only === null) inputs[list] = names;
  const lacking = names.filter((x) => !given.every((g) => g.parts?.has(x)));
  if (lacking.length) throw refuse(`${e(given[0].path.slice(0, 80))} has no file for ${lacking.join(', ')}`, 'recipe-file', `name each file for its part (${lacking[0]}.png), or leave --input ${list} out: the folder's file names are the parts`);
  return { step: step.id, given };
}
/** The files given as the run starts, at the agent step that makes them (each part's, for a group): agent work that reads no step, so the run waits on it first. */
function handedAtStart(recipe: Recipe, variants: Readonly<Record<string, string>>, parts: ReadonlyArray<{ item: string; id: string }> | null, given: readonly Given[], cwd: string): Handed {
  const missing = parts === null ? given.find((g) => !statSync(path.resolve(cwd, g.path), { throwIfNoEntry: false })?.isFile()) : undefined;
  if (missing) throw refuse(`--file ${missing.output}=${e(missing.path.slice(0, 80))}: there is no file there`, 'recipe-file', 'give the path of the file, from the folder you run the command in');
  const bodyIn = (s: RecipeStep | undefined) => (s ? bodyOf(s, variants)?.body : undefined);
  const found = parts ? parts.map((x) => ({ ...x, step: recipe.steps.find((s) => s.id === x.id) })) : recipe.steps.filter((s) => bodyIn(s)?.kind === 'agent' && bodyIn(s)?.outputs?.some((o) => o.name === given[0].output)).slice(0, 1).map((s) => ({ item: null, id: s.id, step: s }));
  if (!found.length) throw refuse(`recipe ${recipe.id} has no agent work that makes ${given.map((g) => e(g.output)).join(', ')}, so nothing is handed in`, 'recipe-file', 'leave --file out: recipe run says what the run waits on');
  return found.map(({ item, id, step }) => {
    const body = bodyIn(step);
    if (Object.values(body?.needs ?? {}).flat().some((ref) => parseRef(ref)?.kind === 'step')) throw refuse(`step ${id} is made from what an earlier step makes, so its files are not handed in as the run starts`, 'recipe-file', `start the run without --file, then hand them in when it waits: pixelriver recipe submit <run> ${id} --file ${given[0].output}=<path>`);
    return { step: id, files: stepFiles(id, body?.outputs ?? [], given.map((g) => [g.output, item === null ? g.path : (g.parts?.get(item) ?? '')] as const), cwd) };
  });
}

// ------------------------------------------------------------------------------------------------- fork

/**
 * `recipe fork <run> --at <step>`: a new run of the parent's pinned recipe that runs the step and the steps after it
 * again and reuses the rest (recipes/forks.mts plans it and refuses a change that reaches a reused step or a take that
 * is not on this machine); then the door every run passes (what it can spend, its purpose, the gate, the approval rule),
 * the run made, its worker started and watched as recipe run does.
 */
async function forkForm(ctx: Ctx, root: string, env: Env): Promise<CommandResult> {
  const { argv, flags, cwd } = ctx;
  const raw = Array.isArray(ctx.rawArgv) ? ctx.rawArgv : [];
  if (argv.length !== 2) usage('pixelriver recipe fork takes one run id: pixelriver recipe fork <run> --at <step> [--set <step>.<option>=<value>]…');
  const parent = runArg(argv[1], 'fork');
  const at = textFlag(flags, 'at');
  if (at === null) usage('pixelriver recipe fork needs --at <step>: the step that runs again, with every step after it');
  const waitS = waitArg(flags.wait);
  const given = pairs(collectRepeated(raw, 'file'), 'file', '<output>');
  const how = howFlag(raw);
  // --resend names the step it sends again, as recipe advance --resend does: the fork step
  const resendAt = flags.resend === undefined ? null : textFlag(flags, 'resend');
  if (resendAt !== null && resendAt !== at) usage(`--resend ${resendAt.slice(0, 40)} names the step whose paid call is sent again, which is the step the fork is at: --at ${resendAt.slice(0, 40)} --resend ${resendAt.slice(0, 40)}`);
  const executors = await executorTable(env);
  // each --input typed by the parent's pinned recipe (the fork refuses a parent that is no recipe run)
  const r = readRun(root, parent, { fresh: true });
  const pinned = r?.header?.kind === 'recipe' ? pinnedRecipe(r.header.recipe) : null;
  const inputs: Record<string, unknown> = {};
  for (const [name, value] of pairs(collectRepeated(raw, 'input'), 'input', '<name>')) {
    const input = pinned?.inputs.find((i) => i.name === name);
    inputs[name] = input ? inputValue(input.type, value, cwd, name, input.values, input.of) : value;
  }
  const label = (name: string) => {
    const v = textFlag(flags, name);
    if (v !== null && !LABEL_RE.test(v)) usage(`--${name} takes one short line of letters, digits, space, dot, dash and underscore`);
    return v;
  };
  if (flags.trial === true && flags.production === true) usage('a run is a --trial or a --production run, not both');
  const aspect = label('aspect');
  const batch = label('batch');
  // a fork makes what its parent made: its name unless --name gives another
  const subject = nameFlag(flags);
  const out: Record<string, string> = {};
  for (const [result, p] of pairs(collectRepeated(raw, 'out'), 'out', '<result>')) {
    if (pinned && !pinned.results.some((x) => x.name === result)) throw refuse(`run ${parent}'s recipe has no result ${e(result.slice(0, 40))}`, 'recipe-result', `its results: ${pinned.results.map((x) => x.name).join(', ')}`);
    const rel = projectRel(root, path.resolve(cwd, p));
    const problem = shipPathProblem(root, rel, { env }) ?? (rel !== null && pinned && r?.header?.kind === 'recipe' ? partPathProblem(root, pinned, r.header.variants, result, rel, env) : null);
    if (rel === null || problem) throw refuse(`--out ${e(result)}=${e(p.slice(0, 80))}: ${e(problem ?? 'the path is not inside the project')}`, 'recipe-out', 'give a path in the game, inside the project and outside .pixelriver/');
    out[result] = rel;
  }
  const plan = planFork(root, {
    parent, at, inputs, out,
    set: pairs(collectRepeated(raw, 'set'), 'set', '<step>.<option>'),
    unset: collectRepeated(raw, 'unset'),
    preset: textFlag(flags, 'preset'),
    variants: pairs(collectRepeated(raw, 'variant'), 'variant', '<step>'),
    ...(aspect !== null ? { aspect } : {}), ...(batch !== null ? { batch } : {}), ...(subject !== null ? { subject } : {}),
    purpose: flags.trial === true ? 'trial' : flags.production === true ? 'production' : null,
    resend: resendAt !== null,
    unskip: collectRepeated(raw, 'unskip'),
    env,
  });
  // the results the fork would not make (recipes/forks.mts forkLostResults: the rule a fork request follows too)
  const lost = forkLostResults(plan);
  if (lost.length) throw refuse(`${lost.map((x) => `result ${x}`).join(' and ')} would come only from steps the fork skips, so it is not made`, 'recipe-result-skipped', 'fork at another step, or start a new run');
  // a fork works on the results whose steps it runs again: the others stay its parent's, said once
  if (plan.outsideResults.length && plan.outsideResults.length === (pinned?.results.length ?? 0) && plan.spec.stopAt === null) throw refuse(`a fork of run ${parent} at ${plan.at} makes none of its results: it runs none of the steps they come from or that read them`, 'recipe-result-skipped', 'fork at a step one of the results comes from, or start a new run');
  if (plan.outsideResults.length) ctx.stderr.write(`recipe fork ${parent}: ${outsideWords(plan.outsideResults)}\n`);
  const home = pixelriverHome(env);
  const forked = firstModel(plan.spec)?.recipe ?? null;
  // the work of the step it is at, made already (--file)
  const work = forked && given.length ? bodyOf(forked.steps.find((x) => x.id === plan.at) ?? forked.steps[0], plan.spec.variants ?? {})?.body : null;
  if (given.length && work?.kind !== 'agent') throw refuse(`step ${plan.at} is no agent work, so no file is handed in there`, 'recipe-file', 'leave --file out, or fork at the agent step that makes it');
  const files = given.length ? stepFiles(plan.at, work?.outputs ?? [], given, cwd) : [];
  const gone = files.find((f) => !statSync(f.file, { throwIfNoEntry: false })?.isFile());
  if (gone) throw refuse(`--file ${gone.name}: there is no file at ${e(toPosix(path.relative(root, gone.file)))}`, 'recipe-file', 'give the path of the file, from the folder you run the command in');
  // the variant of each step the fork runs, answered for this machine now as a run's are: one that is not ready refuses
  // the fork as it refuses a run, before anything is made; then the variants line
  if (forked) {
    const facts = await gatherFacts(root, [forked], { env, home, executors });
    const note = writeReadyFacts(root, facts);
    if (note !== null) ctx.stderr.write(`recipe fork ${parent}: ${note}\n`);
    const operations = cardOperations({ projectRoot: root, env });
    const set = dict(Object.entries(plan.spec.options ?? {}).flatMap(([sid, o]) => Object.entries(o).map(([k, v]) => [`${sid}.${k}`, v] as const)));
    const choice = chooseVariants(forked, { preset: null, asked: plan.spec.variants ?? {}, answer: answerFrom(facts), reach: reachOf(plan.spec, operations), set, contracts: { operations } });
    const refused = (choice.refused ?? []).filter((x) => plan.rerun.includes(x.step));
    if (refused.length) throw notReadyError(forked.id, forkRefused(refused, plan.rerun, parent));
    const chose = chosenWords(plan.spec.variants ?? {}, plan.spec.chosen ?? null);
    if (chose !== null) ctx.stderr.write(`recipe fork ${parent}: variants: ${chose}\n`);
  }
  // the door every run passes: what it can spend at worst (only what the fork runs), its purpose, the gate, the approval rule
  const painting = forked ? await paintLookup(root, forked, { variants: plan.spec.variants ?? {}, options: plan.spec.options ?? {}, env, home, aspect: plan.spec.aspect ?? null }) : {};
  const door = spendDoor(root, plan.spec, { env, home, handed: files.length > 0, reused: plan.outside, reuse: plan.events, ...painting });
  if (plan.spec.stopAt === null) ruleDoor(root, env);
  notYetDoor(plan.spec, plan.outside);
  // the balance of each priced service step's provider, read once each: said, never a refusal
  const { paid, lines: balances } = await readBalances(door, ctx.deps?.balance ?? balanceReader({ root, home, env, cwd }));
  // said once, before the run is made; the run id then on a line of its own
  ctx.stderr.write([...spendLines(paid), ...balances].map((l) => `recipe fork ${parent}: ${l}\n`).join(''));
  const id = makeFork(root, plan, cardOperations({ projectRoot: root, env }));
  ctx.stderr.write(`run ${id}\n`);
  // the person's set-aside after approval of a result the fork makes again: the fork is its answer from now on
  const takenUp = takeUpSetAsides(root, id, { outside: plan.outsideResults });
  const done = files.length ? await handIn(ctx, root, id, env, [{ step: plan.at, files }], how) : null;
  const { watch, started } = await goAndWatch(ctx, root, id, waitS, env, executors);
  const link = await homeLink(ctx, root, id, env);
  const head = [
    `run ${id} is a fork of run ${parent} at step ${plan.at}: ${plan.reused.length ? `it reuses ${plan.reused.join(', ')}` : 'it reuses no step'}, and runs ${plan.rerun.join(', ')} again`,
    ...(plan.pending.length ? [`it waits on the pick at step ${plan.pending.join(', ')} first, as run ${parent} did`] : []),
    ...(plan.preset ? [`with preset ${plan.preset.to} (run ${parent} ran ${plan.preset.from === null ? 'no preset' : `preset ${plan.preset.from}`})`] : []),
    ...(plan.resend ? [`step ${plan.at}'s paid call is sent again: its earlier call in run ${parent} may have been billed too`] : []),
    ...(plan.skip.length ? [`it keeps run ${parent}'s skips: ${plan.skip.join(', ')} ${e(skipWho(plan.skipBy))}, never run (--unskip <step> runs one)`] : []),
    ...(plan.unskipped.length ? [`it runs ${plan.unskipped.join(', ')}, which run ${parent} skipped (--unskip)`] : []),
    ...(plan.cut ? [`run ${parent}'s log is damaged (${e(plan.cut.why)}): it was read up to line ${plan.cut.kept}`] : []),
    ...(plan.notHere.length ? [`${count(plan.notHere.length, 'reused take')} ${plan.notHere.length === 1 ? 'is' : 'are'} not on this machine (step ${[...new Set(plan.notHere.map((x) => x.step))].join(', ')}); nothing the fork runs reads ${plan.notHere.length === 1 ? 'it' : 'them'}`] : []),
    ...plan.notes.map((n) => `note: ${e(n)}`),
    ...(done ? handedLines(1, done.refused) : []),
  ].join('\n');
  return {
    data: { parent, at: plan.at, reused: plan.reused, rerun: plan.rerun, pending: plan.pending, notHere: plan.notHere, cut: plan.cut, resend: plan.resend, preset: plan.preset, skip: plan.skip, unskipped: plan.unskipped, spend: spendData(paid), takesUp: takenUp, ...watchData(watch, started, root), home: link && { to: link.to, url: link.url } },
    text: linked(watchReport(watch, root, env, executors, head), link).join('\n'),
    exitCode: done?.refused.length ? 1 : 0,
  };
}

/** The four answers to the art approval question and the command that records each, in one line. */
const APPROVAL_ANSWERS = 'all of it (pixelriver project set art.approval.mode=all), the early art: they approve the first result per recipe, preset, variant, options and aspect and you review matches (art.approval.mode=early), none of it (art.approval.mode=none), or in their own words (art.approval.mode=words art.approval.words="<their words>"; say the rule back, and set art.approval.confirmed=true only once they confirm it)';

/**
 * Refuse a run in an attended build when the game has no art approval rule (or one that does not read): the person is
 * asked first. A hands-off or unattended build needs none (a stand-in approves).
 */
function ruleDoor(root: string, env: Env) {
  const setting = approvalSetting(root, env);
  if ('unreadable' in setting) throw refuse(`pixelriver/project.json cannot be read (${e(setting.unreadable)}), so who approves the result is not known`, 'project-unreadable', 'fix pixelriver/project.json');
  if (setting.problem !== null) throw refuse(`pixelriver/project.json ${e(setting.problem)}`, 'project-invalid', 'pixelriver project set art.approval.mode=<all|early|none|words>');
  if (setting.rule === null && setting.handsOff === null) {
    throw refuse('the game has no art approval rule yet (art.approval in pixelriver/project.json, or the person\'s own words not yet confirmed), so no run is made: the person says how much of the art they want to approve first', 'art-approval-unset', `ask the person, with its four answers: ${APPROVAL_ANSWERS}; then run this again. Picks among takes are a second choice, now ${pickWho(root, env).words}: say so when you ask (${PICK_SETTING_WORDS})`);
  }
}

/** The results a run does not work on, in words. */
const outsideWords = (outside: readonly string[]) => `${outside.length === 1 ? 'result' : 'results'} ${outside.join(', ')} ${outside.length === 1 ? 'is' : 'are'} not this run's: it runs none of the steps ${outside.length === 1 ? 'it comes' : 'they come'} from or that read ${outside.length === 1 ? 'it' : 'them'}, so nothing of ${outside.length === 1 ? 'it' : 'them'} waits for approval or ships here`;

/**
 * The results a run made of `spec` could never have (`lost`): every step each comes from is skipped in the run's first
 * state, computed (firstModel) from the header it would write, before anything is kept; and (`outside`) those a run
 * started at a step does not work on (run-state.mts runsResult). A run started at a step loses a result only when it
 * would work on none: the rest are not its own. A run that stops early has neither. `cut`: a part from another step that a
 * result the run makes would lack (run-state.mts partsCut), with the step to start at instead.
 */
function skippedResults(spec: RecipeRunSpec): { lost: string[]; outside: string[]; cut: Array<{ result: string; part: string; step: string; start: string | null }> } {
  if (spec.stopAt) return { lost: [], outside: [], cut: [] };
  const model = firstModel(spec);
  if (!model) return { lost: [], outside: [], cut: [] };
  // a step the owner skipped is read through its pass-through
  const made = (refs: readonly string[]) => refs.some((ref) => {
    const p = parseRef(throughRef(model.recipe, askedSkips(model.header), ref));
    return p?.kind === 'step' && model.steps.get(p.step)?.state !== 'skipped';
  });
  const lost = model.recipe.results.filter((r) => !made(r.refs)).map((r) => r.name);
  // the one rule the run's state and its seal follow (run-state.mts runsResult)
  const mine = model.header.entry === null ? model.recipe.results : model.recipe.results.filter((r) => runsResult(model, r));
  const cut = mine.flatMap((r) => partsCut(model, r).map((c) => ({ result: r.name, ...c })));
  if (model.header.entry === null) return { lost, outside: [], cut };
  return mine.length ? { lost: [], outside: model.recipe.results.map((r) => r.name).filter((n) => !mine.some((x) => x.name === n)), cut } : { lost, outside: [], cut };
}

/**
 * Refuse a run that would reach a tool or check step whose type this version of PixelRiver cannot run (it has no
 * executor of its own: a test's stand-in table does not change that), before anything is made or spent: every step its first state does not skip, but those a fork reuses (`outside`).
 */
function notYetDoor(spec: RecipeRunSpec, outside: readonly string[]): void {
  const model = firstModel(spec);
  if (!model) return;
  for (const s of model.recipe.steps) {
    const m = model.steps.get(s.id);
    const type = m?.body && (m.body.kind === 'tool' || m.body.kind === 'check') ? m.body.type : null;
    if (type === null || outside.includes(s.id) || m?.state === 'skipped' || Object.hasOwn(STEP_EXECUTORS, type)) continue;
    throw refuse(`step ${s.id} runs ${type}, a step type this version of PixelRiver cannot run yet, so no run is made (it would stop there, after what the steps before it spent)`, 'recipe-not-yet', `pixelriver recipe types lists the types that run; end the run before it with --stop-at <step>, or change the recipe (pixelriver recipe copy)`);
  }
}

// ------------------------------------------------------------------------------------------------- advance, status

/** A job attached by hand: the step, its attempt, the stage, the provider's id and until when its result is kept. */
type Attach = { step: string; attempt: number; stage: string; job: string; keptUntil: string | null };

/**
 * `--attach <step>=<job id>` checked against the run as it stands: a service step whose latest attempt was finished
 * unclear because its create's answer was lost (or one attached already and not collected yet), and an id a provider
 * gives. Refused with words otherwise.
 */
function attachJob(root: string, run: string, cur: RunNow, given: string): Attach {
  const at = given.indexOf('=');
  const step = at > 0 ? given.slice(0, at) : '';
  const job = at > 0 ? given.slice(at + 1) : '';
  if (!step || !job) usage('--attach takes <step>=<job id>');
  const fix = `pixelriver recipe status ${run} shows the step and the provider's recent jobs where its card lists them`;
  const m = cur.model.steps.get(step);
  if (!m) throw refuse(`run ${run} has no step ${e(step.slice(0, 40))}`, 'recipe-attach', fix);
  const a = m.attempts.filter((x) => !x.stale).at(-1);
  const op = pinOf(cur.model, step)?.operation;
  if (!op || m.body?.kind !== 'service' || cur.header.schema !== RUN_SCHEMA) throw refuse(`step ${step} runs no provider operation whose jobs this run logs, so no job is attached to it`, 'recipe-attach', fix);
  const stage = a?.outcome === 'unclear' ? attachStage(a, op) : null;
  if (!a || stage === null) throw refuse(`step ${step}'s latest attempt is not one whose create answer was lost (it is ${a ? (a.outcome ?? 'running') : 'not started'}), so no job is attached to it`, 'recipe-attach', fix);
  if (!JOB_ID_RE.test(job)) throw refuse(`--attach ${e(step)}: a job id holds letters, digits and ._:- only (at most 128)`, 'recipe-attach', fix);
  const st = jobState(a);
  // kept from when the lost create went out, by the operation's keeping
  const from = Date.parse(st.at === 'lost' ? st.sentAt : a.started.at);
  const keptUntil = op.keptDays && Number.isFinite(from) ? new Date(from + op.keptDays * 86_400_000).toISOString() : null;
  return { step, attempt: a.attempt, stage, job, keptUntil };
}

/** Log an attached job under the run's lock (a live worker holding it refuses), checked again as the run stands then. */
async function attachLog(ctx: Ctx, root: string, run: string, w: Attach): Promise<void> {
  await waitStopped(ctx, root, run);
  const taken = takeRunLock(root, run, { command: 'recipe advance --attach' });
  if ('held' in taken) throw refuse(`run ${run}'s worker holds it now, so no job is attached`, 'recipe-attach', `pixelriver recipe advance ${run} --attach ${w.step}=${w.job} once it lets the run go`);
  try {
    const now = runNow(root, run);
    const again = now ? attachJob(root, run, now, `${w.step}=${w.job}`) : null;
    if (!again || again.attempt !== w.attempt || again.stage !== w.stage) throw refuse(`step ${w.step} changed while the job was being attached, so it was not`, 'recipe-attach', `pixelriver recipe status ${run} shows it now`);
    const operation = now?.model.steps.get(w.step)?.body?.type ?? '';
    appendEvent(root, run, { type: 'job', step: w.step, attempt: w.attempt, stage: w.stage, job: w.job, operation, keptUntil: w.keptUntil, attached: true }, { lock: taken.lock });
  } finally {
    taken.lock.release();
  }
}

async function advanceForm(ctx: Ctx, root: string, env: Env): Promise<CommandResult> {
  if (ctx.argv.length !== 2) usage('pixelriver recipe advance takes one run id');
  const run = runArg(ctx.argv[1], 'advance');
  const waitS = waitArg(ctx.flags.wait);
  const resend = ctx.flags.resend === undefined ? null : textFlag(ctx.flags, 'resend');
  const outs = pairs(collectRepeated(Array.isArray(ctx.rawArgv) ? ctx.rawArgv : [], 'out'), 'out', '<result>');
  if (ctx.flags.replace === true && !outs.length) usage('--replace goes with --out <result>=<path>');
  if (ctx.flags.attach !== undefined && (resend !== null || ctx.flags.drop !== undefined)) usage('--attach goes alone: it collects the job a lost answer made, a resend sends again');
  if (resend !== null) candidateDoor(root, run, 'resend', 'recipe-candidate-resend');
  const cur = openRun(root, run, { sound: resend !== null || outs.length > 0 || ctx.flags.attach !== undefined });
  // a fork's run a killed build left half made under a temporary name goes now (it was never a run)
  clearStaged(root);
  // a choice whose writer stopped while making it is held back by its temporary twin: the twin goes, the choice is read
  clearDeadTwins(root, run);
  const executors = await executorTable(env);
  if (cur.damaged.length) {
    const worker = lockState(root, run);
    return { data: { run, damaged: cur.damaged, status: cur.view.status, worker }, text: report(cur, run, root, env, worker, executors, null).join('\n'), exitCode: 1 };
  }
  // --drop: a re-roll or resend that waits on a purpose is dropped (folded as ignored, under the run's lock); nothing runs
  if (ctx.flags.drop !== undefined) {
    const name = textFlag(ctx.flags, 'drop') ?? '';
    const w = waitingAttempts(root, cur, env).find((x) => x.choice === name);
    if (!w) throw refuse(`${e(name.slice(0, 60))} is no re-roll or resend of run ${run} that waits on a purpose`, 'recipe-drop', `pixelriver recipe status ${run} names the one that waits`);
    await waitStopped(ctx, root, run);
    const taken = takeRunLock(root, run, { command: 'recipe advance --drop' });
    if ('held' in taken) throw refuse(`run ${run}'s worker holds it now, so nothing is dropped`, 'recipe-drop', `pixelriver recipe advance ${run} --drop ${name} once it lets the run go`);
    try {
      appendEvent(root, run, { type: 'choice-ignored', choice: name, why: `dropped: the ${w.cause === 'reroll' ? 're-roll' : 'resend'} of step ${w.step} was never given a purpose here` }, { lock: taken.lock });
    } finally {
      taken.lock.release();
    }
    const now = runNow(root, run) ?? cur;
    return { data: { run, dropped: name, status: now.view.status }, text: [`dropped ${name}: the ${w.cause === 'reroll' ? 're-roll' : 'resend'} of step ${w.step} never runs`, ...report(now, run, root, env, lockState(root, run), executors, null)].join('\n') };
  }
  // --attach <step>=<job id>: the job a lost create answer made, named by a person or an agent (recipe status lists the
  // provider's recent jobs where its card can): logged under the run's lock for the unclear attempt, whose worker then
  // polls and collects it. Nothing is sent but looks at that job.
  const attached = ctx.flags.attach === undefined ? null : attachJob(root, run, cur, textFlag(ctx.flags, 'attach') ?? '');
  // a job at the provider is asked about only through its card approved now: on a card not approved the advance stops
  // here and says so, and nothing is logged or asked
  const unapproved = unapprovedJobs(root, cur, env, attached);
  if (unapproved.length) {
    const words = unapproved.map((u) => `step ${u.step}'s ${u.stage} job ${u.job} is asked about through the ${u.card} card, which is not approved now, so nothing is asked or collected; next: pixelriver services approve ${u.card}, then pixelriver recipe advance ${run}${attached !== null && attached.step === u.step ? ` --attach ${u.step}=${attached.job}` : ''}`);
    return { data: { run, status: cur.view.status, held: unapproved.map((u) => ({ ...u, code: 'card-not-approved' })) }, text: words.join('\n'), exitCode: 1 };
  }
  if (attached !== null) await attachLog(ctx, root, run, attached);
  // a resend: the one way an unclear paid call is sent again, written as a choice the worker folds and runs
  let choice: string | null = null;
  let resendSpend: PaidStep[] = [];
  if (resend !== null) {
    // the resend answers the step's unclear attempt as it stands now, and only that one
    const answers = cur.model.steps.get(resend)?.attempts.filter((a) => !a.stale).at(-1)?.attempt ?? 0;
    const misfit = resendMisfit(cur.model, cur.view, resend, answers);
    if (misfit) throw refuse(`the resend is not taken: ${misfit}`, 'recipe-resend', `pixelriver recipe status ${run} shows the run`);
    const type = cur.model.steps.get(resend)?.body?.type ?? null;
    if (type === null || !Object.hasOwn(executors, cur.model.steps.get(resend)?.body?.kind === 'service' ? SERVICE_EXECUTOR : type)) throw refuse(`step ${resend} runs ${type ?? 'no step type'}, a step type this version of PixelRiver cannot run yet, so it is not sent again`, 'recipe-not-yet', 'a later version of PixelRiver runs it');
    // a resend of it that waits on a purpose (one that came with the folder) is the one this command sends
    const waitingResend = waitingAttempts(root, cur, env).find((w) => w.cause === 'resend' && w.step === resend && w.attempt === answers);
    if (!waitingResend && unfoldedChoices(root, run, cur.events).some((c) => c.choice?.kind === 'resend' && c.choice.step === resend && c.choice.attempt === answers)) throw refuse(`a resend of attempt ${answers} of step ${resend} is written already and not folded yet`, 'recipe-resend', `pixelriver recipe advance ${run} folds it (it is sent once)`);
    // what the resend can spend, said before it is written: the takes the unclear attempt asked for
    const sm = cur.model.steps.get(resend);
    const asked = field(sm?.attempts.find((a) => a.attempt === answers)?.started?.options, sm?.contract?.count ?? '');
    resendSpend = await attemptSpend(root, cur, resend, typeof asked === 'number' && asked >= 1 ? asked : 1, env);
    ctx.stderr.write(spendLines(resendSpend).map((l) => `recipe advance ${run}: ${l}\n`).join(''));
    const purpose = attemptDoor(root, cur, resendSpend, ctx.flags, env, `the resend of step ${resend}`, `pixelriver recipe advance ${run} --resend ${resend}`);
    choice = waitingResend?.choice ?? writeChoice(root, run, { kind: 'resend', step: resend, attempt: answers, by: 'agent', via: 'cli' });
    // the purpose this command was given: the worker starts the attempt on it (a choice file alone starts nothing that spends)
    if (purpose !== null) giveAttemptPurpose(root, run, choice, purpose, env);
  }
  // a path for a result: written as a choice the worker folds, and the approved result ships then
  const outChoices: string[] = [];
  if (outs.length) {
    if (cur.view.sealed !== null) throw refuse(`run ${run} is sealed ${cur.view.sealed}, so it takes no path`, 'recipe-sealed', 'a sealed run never changes');
    const checked = outs.map(([result, p]) => ({ result, rel: outCheck(root, cur, result, path.resolve(ctx.cwd, p), ctx.flags.replace === true, env) }));
    for (const { result, rel } of checked) outChoices.push(writeChoice(root, run, { kind: 'out', result, path: rel, ...(ctx.flags.replace === true ? { replace: true } : {}), by: 'agent', via: 'cli' }));
  }
  // a run sealed approved whose records or committed receipt a kill left undone: finished here (it appends nothing)
  const finished = cur.view.sealed === 'approved' ? finishShipped(root, run, { env }) : null;
  // the person's set-asides after the seal, handed to the agent once: redo the result as a fork
  const late = lateSetAsides(root, run).filter((l) => !l.handled);
  for (const l of late) {
    markHandled(root, run, l.name);
    // a word Home wrote is carried beside the run's committed values once it is handed over
    commitLateWord(root, run, l);
  }
  const { watch, started, held } = await goAndWatch(ctx, root, run, waitS, env, executors);
  const after = choice !== null ? runNow(root, run) : null;
  const ignored = choice !== null ? after?.events.find((ev) => ev.type === 'choice-ignored' && ev.choice === choice) : undefined;
  const sent = choice !== null && after?.events.some((ev) => ev.type === 'step-started' && ev.choice === choice) === true;
  const head = choice !== null
    ? `resend of step ${resend ?? ''} (${choice}): ${ignored ? `not taken: ${e(String(ignored.why ?? ''))}` : sent ? 'sent again (it can pay again: its earlier call may have been billed too)' : 'written; the run\'s worker sends it again'}`
    : attached !== null ? `job ${attached.job} attached to step ${attached.step} (its ${attached.stage} stage): the run's worker polls it and collects its result; nothing is made again`
      : started ? 'a worker started' : held ? 'its worker was already at work' : null;
  const finishedLines = finished ? [...finished.records.map((r) => `provenance record written for ${e(r)}`), ...(finished.committed ? [`the receipt is committed in pixelriver/receipts/${run}/`] : []), ...finished.notes.map((n) => `note: ${e(n)}`)] : [];
  const lateLines = late.map((l) => `the person set result ${l.result} aside after its approval${l.why ? ` ("${e(l.why)}")` : ''}: redo it as a fork of run ${run}: pixelriver recipe fork ${run} --at ${cur.view.results.find((x) => x.name === l.result)?.step ?? '<step>'} (the shipped file stays until the new one replaces it); this is said once`);
  const heads = [...(head ? [head] : []), ...outChoices.map((c) => `path written (${c}): the run's worker folds it, and an approved result ships then`), ...finishedLines, ...lateLines];
  const link = await homeLink(ctx, root, run, env);
  return {
    data: { ...watchData(watch, started, root), ...(choice !== null ? { resend: { choice, sent, ignored: ignored ? String(ignored.why ?? '') : null }, spend: spendData(resendSpend) } : {}), ...(attached !== null ? { attached } : {}), out: outChoices, finished, lateSetAsides: late, home: link && { to: link.to, url: link.url } },
    text: linked(watchReport(watch, root, env, executors, heads.length ? heads.join('\n') : null), link).join('\n'), exitCode: ignored ? 1 : 0,
  };
}

async function statusForm(ctx: Ctx, root: string, env: Env): Promise<CommandResult> {
  if (ctx.argv.length > 2) usage('pixelriver recipe status takes at most one run id');
  if (ctx.flags['stand-ins'] === true) return standInsForm(root, ctx.argv[1] === undefined ? null : runArg(ctx.argv[1], 'status'));
  let executors: ExecutorTable | null = null;
  try {
    executors = await executorTable(env);
  } catch {
    executors = null;
  }
  if (ctx.argv.length === 1) {
    const rows = listRuns(root).flatMap((id) => {
      const cur = runNow(root, id);
      if (!cur) return [];
      if (cur.view.sealed !== null) {
        // a sealed run is listed only while it owes something: shipping a stopped process left, a set-aside after approval
        const owed = shippingOwed(root, id);
        // (a set-aside a run makes again is that run's to show while it is at work or once it shipped: one thing, not two)
        const late = lateSetAsides(root, id).filter((l) => (l.remake === null ? !l.handled : asideOwed(l)));
        if (!owed.length && !late.length) return [];
        const ended = late.filter((l) => l.remake !== null);
        const now = owed.length ? `sealed approved, its shipping not finished (${owed.join(' and ')}): pixelriver recipe advance ${id} finishes it`
          : ended.length ? `sealed approved, and the person set result ${ended.map((l) => l.result).join(', ')} aside after its approval; ${ended.map((l) => (l.remake ? remakeWords(l.remake) : '')).join('; ')}: make it again: pixelriver recipe fork ${id} --at ${cur.view.results.find((x) => x.name === ended[0].result)?.step ?? '<step>'}`
            : `sealed approved, and the person set result ${late.map((l) => l.result).join(', ')} aside after its approval: pixelriver recipe advance ${id} hands it to you`;
        return [{ run: id, recipe: cur.header.recipe.id, title: cur.model.recipe.title, subject: cur.header.subject, status: cur.view.status, waitsOn: cur.view.waitsOn, damaged: cur.damaged, worker: lockState(root, id), now }];
      }
      const worker = lockState(root, id);
      const { now } = nowAndNext(cur, id, root, env, worker, executors, null);
      return [{ run: id, recipe: cur.header.recipe.id, title: cur.model.recipe.title, subject: cur.header.subject, status: cur.view.status, waitsOn: cur.view.waitsOn, damaged: cur.damaged, worker, now }];
    });
    const lines = rows.map((r) => `${r.subject !== null ? `${e(r.subject)}: ` : ''}${e(r.title)} (recipe ${r.recipe}) · run ${r.run} · ${r.now}`);
    lines.push(rows.length ? 'next: pixelriver recipe status <run> shows one run step by step' : 'no open recipe runs; next: pixelriver recipe run <id> --input <name>=<value>… starts one (pixelriver recipe list names the recipes)');
    return { data: { runs: rows }, text: lines.join('\n') };
  }
  const run = runArg(ctx.argv[1], 'status');
  const cur = openRun(root, run);
  const lock = lockState(root, run, { ask: true, ...(ctx.deps?.lockWait?.holderState ? { holderState: ctx.deps.lockWait.holderState } : {}) });
  const link = await homeLink(ctx, root, run, env);
  // the runs forked from this one, and the rest of the run's status as data (recipes/run-status.mts: Home's dock too)
  const data = runStatusData(root, cur, { lock, forks: forksOf(root, run), running: runningStep(root, run) });
  const body = report(cur, run, root, env, lock, executors, null);
  // each step's variant and why, under the state line (no why for a run made before the why was recorded)
  const chosen = cur.header.chosen;
  const variants = Object.entries(cur.header.variants).map(([step, variant]) => ({ step, variant, why: chosen === null ? null : (own(chosen, step) ?? null) }));
  const chose = chosenWords(cur.header.variants, chosen);
  if (chose !== null) body.splice(2, 0, `  variants: ${chose}`);
  if (data.forks.length) body.splice(body.length - 1, 0, ...data.forks.map((f) => `  forked: run ${f.run}, at step ${f.step} (pixelriver recipe status ${f.run})`));
  body.splice(body.length - 1, 0, ...data.ignored.map((i) => `  result ${i.result}: the last ${i.kind} given for it (${i.choice}) was ignored: ${e(i.why)}`));
  // the provider jobs of the service steps; for a create whose answer was lost, the provider's recent jobs where its card
  // can list them (a look that spends nothing), so one can be attached by its id; and the job the create's kept answer
  // names, where a worker read it and stopped before logging it (named, never attached here)
  const recent: RecentTasks[] = [];
  const answered: AnsweredJob[] = [];
  for (const j of data.jobs) {
    const a = cur.model.steps.get(j.step)?.attempts.find((x) => x.attempt === j.attempt);
    if (!j.lost || a?.outcome !== 'unclear') continue;
    const home = pixelriverHome(env);
    const cards = loadCards({ home, projectRoot: root });
    const kept = await answeredJob(root, cur, j.step, j.attempt, j.lost.stage, { cards, home, env });
    if (kept !== null) answered.push(kept);
    if (kept?.job == null) recent.push(await recentTasks(root, cur, j.step, j.lost, { cards, home, env }));
  }
  body.splice(body.length - 1, 0, ...jobLines(cur, data.jobs, recent, answered));
  // a trial run of an aspect whose bake-off is undecided: a candidate, or not one yet and the command that adds it
  const bakeoff = bakeoffOf(root, cur);
  if (bakeoff) body.splice(body.length - 1, 0, bakeoff.line);
  // an open run a fork of which shipped its result: the fork replaced it, and a cancel closes it (a candidate's is
  // refused: its pick decides); a choice not folded yet keeps its next line: the advance that folds it comes first
  if (data.replacedBy !== null && !data.unfolded.length && !bakeoff?.candidate) body[body.length - 1] = `next: run ${data.replacedBy}, forked from this one, shipped its result, so nothing here is needed: pixelriver recipe cancel ${run} --why "replaced by run ${data.replacedBy}" closes this run`;
  // the set-asides it makes again, with the person's words (its report says them too)
  const takesUp = remakeTakesUp(root, run);
  return { data: { ...data, variants, recentTasks: recent, answered, bakeoff, takesUp, home: link && { to: link.to, url: link.url } }, text: linked(body, link).join('\n') };
}

/**
 * The status lines of the service steps' provider jobs: each job, why an open one waits (it was made and billed), and
 * for a lost create the job its kept answer names, or the provider's recent jobs.
 */
function jobLines(cur: RunNow, jobs: StepJobs[], recent: RecentTasks[], answered: AnsweredJob[]): string[] {
  const run = cur.header.id;
  const lines: string[] = [];
  for (const j of jobs) {
    for (const job of j.jobs) lines.push(`  step ${j.step}, attempt ${j.attempt}: its ${job.stage} job ${job.job} at the provider, made ${job.madeAt}${job.attached ? ' (attached by id)' : ''}, its result kept until ${job.keptUntil ?? 'a time the provider does not say'}`);
    if (j.lastAnswered !== null && j.jobs.length) lines.push(`  step ${j.step}: the provider last answered ${j.lastAnswered}`);
    const open = j.held ? openJob(cur, j.step) : null;
    if (open) lines.push(`  step ${j.step}: ${open.why}; next: ${open.next}`);
    if (j.lost) {
      const kept = answered.find((x) => x.step === j.step);
      if (kept?.job != null) {
        lines.push(`  step ${j.step}: its ${j.lost.stage} create went out ${j.lost.sentAt}, and its kept answer (${kept.file}) names job ${kept.job}, never logged: pixelriver recipe advance ${run} --attach ${j.step}=${kept.job} collects that job; nothing is attached until then`);
        continue;
      }
      const r = recent.find((x) => x.step === j.step);
      const listed = !r ? '' : r.listed ? (r.tasks.length ? `; the provider's jobs made since: ${r.tasks.map((t) => `${t.id}${t.createdAt ? ` (made ${t.createdAt})` : ''}`).join(', ')}` : '; the provider lists no job made since') : `; ${e(r.why)}`;
      const file = kept ? `; its kept answer is ${kept.file}` : '';
      lines.push(`  step ${j.step}: its ${j.lost.stage} create went out ${j.lost.sentAt} and its answer was never logged, so it may have made a billed job${listed}${file}. pixelriver recipe advance ${run} --attach ${j.step}=<job id> collects that job; pixelriver recipe advance ${run} --resend ${j.step} --trial|--production sends it again and can pay again`);
    }
  }
  return lines;
}

/** `recipe status --stand-ins`: what a stand-in picked and approved for the person, in every run or the one named. */
function standInsForm(root: string, run: string | null): CommandResult {
  if (run !== null) openRun(root, run);
  const rows = standInsOf(root, run !== null ? [run] : undefined);
  const lines = rows.map((r) => `run ${r.run} (recipe ${e(r.recipe)}): ${r.kind === 'pick' ? `the pick at step ${e(r.step)}` : `the approval of result ${e(r.result)}`}, ${e(r.at)}${r.why ? `: ${e(r.why)}` : ''}`);
  lines.push(rows.length ? `${count(rows.length, 'pick and approval', 'picks and approvals')} a stand-in made for the person: their rule would have sent ${rows.length === 1 ? 'it' : 'them'} to them; pixelriver receipt show <run> shows each run` : 'no stand-in has picked or approved anything for the person');
  return { data: { standIns: rows }, text: lines.join('\n') };
}

// ------------------------------------------------------------------------------------------------- choices

/**
 * A result's path as `--out` gives it, checked now: inside the project, not under .pixelriver/ and the like, through no
 * link, never a generated result into the game under PIXELRIVER_IMAGE_SCOPE=targets, and free (or holding the result's
 * own bytes) unless `replace`. Returns the project path, or refuses.
 */
function outCheck(root: string, cur: RunNow, result: string, abs: string, replace: boolean, env: Env): string {
  const r = cur.view.results.find((x) => x.name === result);
  if (!r) throw refuse(`run ${cur.header.id} has no result ${e(result.slice(0, 40))}`, 'recipe-result', `its results: ${cur.view.results.map((x) => x.name).join(', ')}`);
  const rel = projectRel(root, abs);
  const problem = shipPathProblem(root, rel, { env, generated: r.take !== null && resultGenerated(root, cur, result), format: r.take !== null ? resultFormat(cur, result) : null })
    ?? (rel !== null ? partPathProblem(root, cur.model.recipe, cur.header.variants, result, rel, env) : null);
  if (rel === null || problem) throw refuse(`--out ${e(result)}: ${e(problem ?? 'the path is not inside the project')}`, 'recipe-out', 'give a path in the game where its assets live (art/hero.png), inside the project, outside pixelriver/ and every dot folder, with the result\'s extension');
  const there = pathHolds(root, rel);
  if (there.at === 'other') throw refuse(`--out ${e(result)}: ${e(rel)} is there and is not a file`, 'recipe-out', 'give the path of the file to write');
  if (there.at === 'file' && there.hash !== r.take?.hash) {
    if (!replace) throw refuse(`--out ${e(result)}: ${e(rel)} holds another file`, 'recipe-path-taken', `give another path, or add --replace to retire that file (as pixelriver provenance retire does) when the result ships`);
    if (!readAssetMeta(root, rel)) throw refuse(`--out ${e(result)}: ${e(rel)} holds a file with no provenance record, and --replace replaces only an asset`, 'recipe-path-taken', `${unrecordedThere(root, cur, [{ result, path: rel }], env)}; then run this again. Or give another path`);
  }
  return rel;
}

/** The results that wait for an approval now, by name. */
const waitingResults = (cur: RunNow) => cur.view.results.filter((r) => r.ready && r.take !== null && !r.approved && !r.setAside).map((r) => r.name);

/** Why a result is approved by its name alone, never with the others on one word (as Home keeps it apart): a check of it failed or never ran; null when each passed. */
function aloneWhy(cur: RunNow, result: string): string | null {
  const r = cur.view.results.find((x) => x.name === result);
  if (r?.failedChecks.length) return `${r.failedChecks.map(checkName).join(', ')} failed on it`;
  return r?.skippedChecks.length ? `${r.skippedChecks.map(checkName).join(', ')} never ran on it` : null;
}

/** The result a verdict names: --result, else the one the run waits to have approved, else its only result. */
function resultArg(cur: RunNow, flag: string | boolean | undefined, form: string): string {
  if (typeof flag === 'string' && flag) {
    if (!cur.view.results.some((r) => r.name === flag)) throw refuse(`run ${cur.header.id} has no result ${e(flag.slice(0, 40))}`, 'recipe-result', `its results: ${cur.view.results.map((r) => r.name).join(', ')}`);
    return flag;
  }
  if (flag !== undefined) usage(`--result takes a result's name`);
  // the command never chooses among results: with one waiting it is that one, with several the person names it
  const waiting = waitingResults(cur);
  if (waiting.length === 1) return waiting[0];
  if (waiting.length > 1) throw refuse(`${waiting.length} results of run ${cur.header.id} wait (${waiting.join(', ')}), and recipe ${form} names none of them`, 'recipe-result', `name the one the person judged: --result <name> (one of ${waiting.join(', ')})${form === 'approve' ? '; every one that passed its checks: --all' : ''}`);
  if (cur.view.results.length === 1) return cur.view.results[0].name;
  return usage(`pixelriver recipe ${form} needs --result <name>: the run has ${cur.view.results.length} results (${cur.view.results.map((r) => r.name).join(', ')})`);
}

/** Where a bake-off's pick is made: Home's link (none of these commands starts a judge), the page's place there, the candidates. */
const pickWords = (aspect: string) => `pixelriver turn gives Home's link (the pick: #/review/${aspect}); pixelriver bakeoff show ${aspect} lists its candidates`;

/**
 * Refuse an approval, a set-aside, a re-roll, a resend or a cancel of a run that is a candidate of an undecided
 * bake-off (bakeoff-live.mts, the saved bakeoff.json): the bake-off's pick decides it, blind, and a candidate changed
 * or ended under it is no longer the one compared. The pick writes its own choices into the runs once the bake-off is
 * saved as decided, so the run is no candidate of an undecided bake-off by then and nothing here stands in its way.
 */
function candidateDoor(root: string, run: string, what: string, code: string): void {
  const aspect = liveCandidateRuns(root).get(run);
  if (aspect === undefined) return;
  throw candidateRefusal(run, aspect, what, code);
}

/** The refusal of candidateDoor, for a run that is a candidate of the undecided bake-off of `aspect`. */
const candidateRefusal = (run: string, aspect: string, what: string, code: string) => refuse(`run ${run} is a candidate of the undecided ${aspect} bake-off, so no ${what} is taken: the pick decides it`, code, `the pick decides: ${pickWords(aspect)}; to take the run out of the bake-off, give the bake-off up first (pixelriver bakeoff drop ${aspect} --why "<why>")`);

/**
 * A trial run of an aspect whose current bake-off is undecided (recipe-home.mts blindAspectOf), as `recipe status` says
 * it: a candidate there (the pick decides its results), or not one yet (the command that adds it); null for any other
 * run. Read from the saved bake-offs alone.
 */
function bakeoffOf(root: string, cur: RunNow): { aspect: string; candidate: boolean; line: string; add: string | null } | null {
  const aspect = blindAspectOf(cur.header, new Set(undecidedAspects(root)));
  if (aspect === null) return null;
  const run = cur.header.id;
  if (liveCandidateRuns(root).get(run) === aspect) return { aspect, candidate: true, add: null, line: `  bake-off ${aspect}: a candidate; the pick decides its results: ${pickWords(aspect)}` };
  const add = `pixelriver bakeoff add ${aspect} --label <name> --run ${run}`;
  return { aspect, candidate: false, add, line: `  bake-off ${aspect}: not a candidate yet (Home asks no approval of a trial run of ${aspect} while its bake-off is undecided): ${add} adds it` };
}

async function approveForm(ctx: Ctx, root: string, env: Env): Promise<CommandResult> {
  const form = 'pixelriver recipe approve <run> [--result <name> | --all] --by person [--why "<their words>"] | --by agent (--rule "<the part of their words>" | --why "<what you checked>") [--out <result>=<path>] [--replace]';
  if (ctx.argv.length !== 2) usage(`pixelriver recipe approve takes one run id: ${form}`);
  const run = runArg(ctx.argv[1], 'approve');
  await settleFirst(ctx, root, run);
  const by = ctx.flags.by;
  if (by !== 'agent' && by !== 'person') usage(`pixelriver recipe approve takes --by person (the person's approval, which you relay) or --by agent (your own, where their rule lets you): ${form}`);
  const why = ctx.flags.why === undefined ? null : textFlag(ctx.flags, 'why');
  const ruleText = ctx.flags.rule === undefined ? null : textFlag(ctx.flags, 'rule');
  if (by === 'agent' && why === null && ruleText === null) usage('--by agent needs --rule "<the part of the person\'s words that lets you approve it>" or --why "<what you checked>"');
  if (by === 'person' && ruleText !== null) usage('--rule goes with --by agent: it names the part of the person\'s words that lets you approve');
  candidateDoor(root, run, 'approval', 'recipe-candidate-approve');
  const cur = openRun(root, run, { sound: true });
  // --all: every result that waits and passed its checks, on one word (the parts of one piece of work); each is held to
  // the rule on its own, and one whose check failed or never ran is left, and said
  const all = ctx.flags.all === true;
  if (all && ctx.flags.result !== undefined) usage('recipe approve takes --result <name> or --all, not both');
  const waiting = waitingResults(cur);
  if (all && !waiting.length) throw refuse(`no result of run ${run} waits for approval`, 'recipe-approve', `pixelriver recipe status ${run} shows what the run waits on`);
  const left: Array<{ result: string; why: string }> = all ? waiting.flatMap((result) => {
    const why = aloneWhy(cur, result);
    return why === null ? [] : [{ result, why }];
  }) : [];
  const passed = waiting.filter((n) => !left.some((x) => x.result === n));
  if (all && !passed.length) throw refuse(`--all takes the results that passed their checks, and none that waits did (${left.map((x) => `${x.result}: ${x.why}`).join('; ')})`, 'recipe-approve', `each on its own, once the person says so: pixelriver recipe approve ${run} --result ${left[0].result} --by person --why "<their words>"`);
  const outs = pairs(collectRepeated(Array.isArray(ctx.rawArgv) ? ctx.rawArgv : [], 'out'), 'out', '<result>');
  const given = all ? passed : [resultArg(cur, ctx.flags.result, 'approve')];
  if (outs.length && (given.length > 1 || outs.length > 1 || outs[0][0] !== given[0])) usage(given.length > 1 ? `--out names one result's path; with --all give each its own first: pixelriver recipe advance ${run} --out <result>=<path>…` : `--out names the result approved: --out ${given[0]}=<path>`);
  const judge = (result: string) => {
    const r = cur.view.results.find((x) => x.name === result);
    const misfit = verdictMisfit(cur, result, null);
    if (misfit || !r?.take) throw refuse(`the approval is not taken: ${misfit ?? `result ${result} has no take yet`}`, 'recipe-approve', cur.view.sealed !== null ? sealedFix(cur, run) : `pixelriver recipe status ${run} shows what the run waits on`);
    let approver: 'person' | 'agent' | 'stand-in' = 'person';
    let reason = why;
    let rule: string | null = null;
    if (by === 'agent') {
      const a = approverOf(root, cur, result, env);
      if ('unreadable' in a) throw refuse(`pixelriver/project.json cannot be read (${e(a.unreadable)}), so who approves is not known`, 'project-unreadable', 'fix pixelriver/project.json');
      if ('invalid' in a) throw refuse(`pixelriver/project.json ${e(a.invalid)}`, 'project-invalid', 'pixelriver project set art.approval.mode=<all|early|none|words>');
      if (a.who === 'agent') {
        approver = 'agent';
        rule = a.rule;
      } else if (a.byRule && ruleText !== null) {
        const misfit = ruleMisfit(root, env, ruleText);
        if (misfit) throw refuse(`the agent does not approve result ${result} under --rule: ${e(misfit.message)}`, 'recipe-rule', `quote the part of the person's words that lets you approve it (pixelriver project show has them), or show the person result ${result} and record their answer: pixelriver recipe approve ${run} --result ${result} --by person --why "<their words>"`);
        approver = 'agent';
        rule = ruleText;
      } else if (a.who === 'stand-in') {
        approver = 'stand-in';
        reason = `${why ?? ruleText ?? ''} (a stand-in for the person: ${a.reason})`.trim();
      } else {
        const fix = a.unset ? `ask the person how much of the art they want to approve, with its four answers: ${APPROVAL_ANSWERS}` : `show the person result ${result} (pixelriver recipe status ${run} names its file), ask whether it goes into the game, and record their answer: pixelriver recipe approve ${run} --result ${result} --by person --why "<their words>"${a.byRule ? `; or, where a part of their words lets you approve it, --by agent --rule "<that part>"` : ''}`;
        throw refuse(`the agent does not approve result ${result}: ${e(a.why)}`, a.unset ? 'art-approval-unset' : 'recipe-person-approves', fix);
      }
    }
    const replace = ctx.flags.replace === true;
    const out = outs.length ? outCheck(root, cur, result, path.resolve(ctx.cwd, outs[0][1]), replace, env) : null;
    // the path in force, when one was given before, is checked the same way
    if (out === null && r.out !== null) outCheck(root, cur, result, path.join(root, ...r.out.split('/')), replace, env);
    // the parts' takes as they are now, which the approval is given with: one made again before the fold is not approved
    const parts = partRefs(r);
    const choice: Parameters<typeof writeChoice>[2] = { kind: 'approve', result, take: takeRefOf(r.take), ...(parts.length ? { parts } : {}), by: approver, ...(reason !== null ? { why: reason } : {}), ...(rule !== null ? { rule } : {}), ...(out !== null ? { out } : {}), ...(replace ? { replace: true } : {}), via: 'cli' };
    return { result, choice, who: approver === 'stand-in' ? ' (a stand-in for the person)' : approver === 'person' ? ' (the person\'s, relayed)' : '' };
  };
  // with --all, a result the rule keeps for the person is left to them, and said; every other refusal refuses them all
  const judged = given.flatMap((result) => {
    try {
      return [judge(result)];
    } catch (err) {
      if (given.length < 2 || !(err instanceof CliError) || field(field(err.details, 'error'), 'code') !== 'recipe-person-approves') throw err;
      left.push({ result, why: err.message });
      return [];
    }
  });
  if (!judged.length) throw refuse(`the agent approves none of these ${given.length} results: ${e(left.at(-1)?.why ?? '')}`, 'recipe-person-approves', `show the person the results (pixelriver recipe status ${run} names their files), ask whether they go into the game, and record their answer: pixelriver recipe approve ${run} --all --by person --why "<their words>"`);
  // written once every one of them may be
  const written = judged.map((x) => ({ ...x, name: writeChoice(root, run, x.choice) }));
  const fold = await foldNow(ctx, root, run, env);
  if (!all) return choiceResult(root, run, written[0].name, fold, env, `approval of result ${written[0].result}${written[0].who}`, written[0].result);
  const ignored = written.flatMap((x) => {
    const f = fold.folded.find((y) => y.choice === x.name);
    return f?.as === 'ignored' ? [{ result: x.result, why: f.why ?? '' }] : [];
  });
  const after = runNow(root, run);
  const taken = written.filter((x) => !ignored.some((y) => y.result === x.result));
  const lines = [`approval of ${count(taken.length, 'result')}${written[0].who} ${fold.byWorker ? 'written' : 'done'}: ${taken.map((x) => x.result).join(', ') || 'none'}`, ...ignored.map((x) => `not taken: result ${x.result}: ${e(x.why)}`), ...left.map((x) => `left: result ${x.result} (${e(x.why)})`), ...shipLines(fold.ship, run)];
  if (fold.byWorker) lines.push(`next: pixelriver recipe advance ${run} watches the run's worker fold them`);
  else if (after) lines.push(nowAndNext(after, run, root, env, lockState(root, run), null, null).next);
  return {
    data: { run, results: written.map((x) => x.result), left, choices: written.map((x) => x.name), ignored, byWorker: fold.byWorker, status: after?.view.status ?? null, waitsOn: after?.view.waitsOn ?? null, sealed: after?.view.sealed ?? null, shipped: fold.ship?.shipped ?? [], records: fold.ship?.records ?? [], notes: fold.ship?.notes ?? [], blocked: fold.ship?.blocked ?? null },
    text: lines.join('\n'), exitCode: ignored.length ? 1 : 0,
  };
}

async function setAsideForm(ctx: Ctx, root: string, env: Env): Promise<CommandResult> {
  const form = 'pixelriver recipe set-aside <run> [--result <name>] --why "<reason>" --by person | --by agent';
  if (ctx.argv.length !== 2) usage(`pixelriver recipe set-aside takes one run id: ${form}`);
  const run = runArg(ctx.argv[1], 'set-aside');
  await settleFirst(ctx, root, run);
  const by = ctx.flags.by;
  if (by !== 'agent' && by !== 'person') usage(`pixelriver recipe set-aside takes --by person (the person's word, which you relay) or --by agent (your own): ${form}`);
  const why = textFlag(ctx.flags, 'why');
  if (why === null) usage(`pixelriver recipe set-aside needs --why "<reason>": ${form}`);
  candidateDoor(root, run, 'set-aside', 'recipe-candidate-set-aside');
  const cur = openRun(root, run, { sound: true });
  const result = resultArg(cur, ctx.flags.result, 'set-aside');
  const r = cur.view.results.find((x) => x.name === result);
  // the rules are setAsideFit's, which Home's Workshop holds its set-aside to as well: after the seal, or once the result
  // shipped, the person's "no" to a result already in the game is their later word, kept beside the run and never folded
  // (it counts for the early art and proven; the file stays)
  const checked = setAsideFit(root, cur, result, by);
  if ('misfit' in checked) {
    const m = checked.misfit;
    if (m.code === 'candidate') throw candidateRefusal(run, m.aspect, 'set-aside', 'recipe-candidate-set-aside');
    if (m.code === 'sealed') throw refuse(`run ${run} is sealed ${cur.view.sealed ?? ''}${m.shipped ? '' : `, and result ${result} did not ship`}, so nothing is set aside`, 'recipe-sealed', cur.header.stopAt !== null ? sealedFix(cur, run) : 'a sealed run never changes; to make the result again, start a new run');
    if (m.code === 'in-game') throw refuse(`result ${result} of run ${run} is in the game: only the person sets it aside after its approval, never the agent`, 'recipe-sealed', `when the person says so, relay it: pixelriver recipe set-aside ${run} --result ${result} --by person --why "<their words>"`);
    if (m.code === 'said') throw refuse(`result ${result} of run ${run} is already set aside by the person (${m.at}), so nothing is written`, 'recipe-set-aside', `pixelriver recipe status ${run} shows it; to make the result again, fork the run`);
    // the person's approval with no path yet: the agent gives it its path, and only the person takes it back
    throw refuse(`the set-aside is not taken: ${m.why}`, 'recipe-set-aside', m.personsApproval ? `give it its path (pixelriver recipe advance ${run} --out ${result}=<path>) so it ships; only the person takes their approval back (relayed: --by person)` : `pixelriver recipe status ${run} shows what the run waits on`);
  }
  const fit = checked.fit;
  const name = writeSetAside(root, run, fit, { result, by, why, via: 'cli' });
  if (fit.late) {
    const data = { run, choice: name, folded: false, late: true, result, status: cur.view.status, sealed: cur.view.sealed };
    return { data, text: [`set-aside of result ${result} (the person's, after its approval) written (${name}): ${e(fit.path)} stays in the game and the run ${cur.view.sealed !== null ? 'stays sealed' : 'goes on'}`, `next: pixelriver recipe advance ${run} hands it to you to redo the result as a fork of the run`].join('\n') };
  }
  const takenBack = r?.approved !== null && r?.approved !== undefined;
  return choiceResult(root, run, name, await foldNow(ctx, root, run, env), env, `set-aside of result ${result}${takenBack ? ', its approval taken back' : ''}${by === 'person' ? ' (the person\'s, relayed)' : ''}`);
}

/** A result's take as a choice names it (without its hash). */
const takeRefOf = (t: TakeRef & { hash: string }): TakeRef => {
  const { hash: _hash, ...ref } = t;
  return ref;
};

/** A choice command's data and text: folded now (and as what), or left for the live worker. */
async function choiceResult(root: string, run: string, name: string, fold: { folded: Folded[]; byWorker: boolean; ship?: ShipResult | null }, env: Env, what: string, approved: string | null = null): Promise<CommandResult> {
  let executors: ExecutorTable | null = null;
  try {
    executors = await executorTable(env);
  } catch {
    executors = null;
  }
  const mine = fold.folded.find((f) => f.choice === name) ?? null;
  const cur = runNow(root, run);
  const view = cur?.view ?? null;
  const lines: string[] = [];
  // a submission the store refused: folded, its attempt failed with what was measured
  const refused = mine?.as === 'submitted' && mine.outcome === 'failed' ? (mine.why ?? '') : null;
  if (fold.byWorker) lines.push(`${what} written (${name}): the run's worker folds it between steps (a paid call in flight is not stopped)`, `next: pixelriver recipe advance ${run} watches it`);
  else if (mine?.as === 'ignored') lines.push(`${what} not taken: ${e(mine.why ?? '')}`, `next: pixelriver recipe status ${run} shows the run`);
  else if (refused !== null && cur) lines.push(`${what} not kept: ${e(refused)}`, nowAndNext(cur, run, root, env, lockState(root, run), executors, null).next);
  else if (mine && cur) {
    // an approved result with no path in the game: it waits for one, and says how to give it
    const pathless = approved !== null && cur.view.results.some((r) => r.name === approved && r.approved !== null && r.shipped === null && r.out === null);
    lines.push(`${what}: done${pathless ? `; it now waits for its path in the game: pixelriver recipe advance ${run} --out ${approved}=<path> gives it, and it ships then` : ''}`, ...shipLines(fold.ship ?? null, run), nowAndNext(cur, run, root, env, lockState(root, run), executors, null).next);
  }
  else lines.push(`${what} written (${name}): pixelriver recipe advance ${run} folds it`);
  const ship = fold.ship ?? null;
  const data = {
    run, choice: name, folded: mine !== null && mine.as !== 'ignored', ignored: mine?.as === 'ignored' ? (mine.why ?? '') : null, refused, byWorker: fold.byWorker, status: view?.status ?? null, waitsOn: view?.waitsOn ?? null, sealed: view?.sealed ?? null,
    shipped: ship?.shipped ?? [], records: ship?.records ?? [], notes: ship?.notes ?? [], blocked: ship?.blocked ?? null,
  };
  return { data, text: lines.join('\n'), exitCode: mine?.as === 'ignored' || refused !== null ? 1 : 0 };
}

async function pickForm(ctx: Ctx, root: string, env: Env): Promise<CommandResult> {
  if (ctx.argv.length !== 4) usage('pixelriver recipe pick takes a run id, a pick step and a take: pixelriver recipe pick <run> <step> <attempt>[:<index>] --by agent --why "<reason>" (or --by person, relaying the person\'s own pick)');
  const run = runArg(ctx.argv[1], 'pick');
  await settleFirst(ctx, root, run);
  const step = ctx.argv[2];
  const word = ctx.argv[3];
  const by = ctx.flags.by;
  if (by !== 'agent' && by !== 'person') usage('pixelriver recipe pick takes --by agent (your own pick, with --why) or --by person (the person\'s pick, which you relay)');
  const why = ctx.flags.why === undefined ? null : textFlag(ctx.flags, 'why');
  if (by === 'agent' && why === null) usage('--by agent needs --why "<your reason>"');
  const m = /^([1-9]\d{0,5})(?::([1-9]\d{0,5}))?$/.exec(word);
  if (!m) usage(`a take is written <attempt> or <attempt>:<index> (1:2 is attempt 1's second take), not "${e(word.slice(0, 40))}"`);
  const cur = openRun(root, run, { sound: true });
  const src = chooseSource(cur.model, step);
  if (!src) throw refuse(`step ${e(step.slice(0, 40))} of run ${run} is no pick step`, 'recipe-pick', `pixelriver recipe status ${run} shows what the run waits on`);
  // `<attempt>` alone names that attempt's one take (its index, when its output is a list)
  const ofAttempt = candidatesOf(cur.model, step).filter((t) => t.attempt === Number(m[1]));
  const only = !m[2] && ofAttempt.length === 1 ? ofAttempt[0].index : undefined;
  const asked = { step: src.step, attempt: Number(m[1]), output: src.output, ...(m[2] ? { index: Number(m[2]) } : only !== undefined ? { index: only } : {}) };
  // a candidate a fork reused is kept in the run that made it: the take names that run
  const held = candidatesOf(cur.model, step).filter((t) => t.attempt === asked.attempt && (t.index ?? null) === (asked.index ?? null) && t.run !== null);
  const take: TakeRef = { ...asked, ...(held.length === 1 && held[0].run !== null ? { run: held[0].run } : {}) };
  const misfit = pickMisfit(cur.model, cur.view, step, take);
  if (misfit) throw refuse(`the pick is not taken: ${misfit}`, 'recipe-pick', `pixelriver recipe status ${run} lists the takes`);
  let picker: 'person' | 'agent' | 'stand-in' = 'person';
  let reason = why;
  if (by === 'agent') {
    const rule = agentPicker(root, env);
    if ('unreadable' in rule) throw refuse(`pixelriver/project.json cannot be read (${e(rule.unreadable)}), so who picks is not known`, 'project-unreadable', 'fix pixelriver/project.json');
    if ('invalid' in rule) throw refuse(`pixelriver/project.json sourcing.reviewer is ${e(rule.invalid)}: it must be one of auto, agent, human, both`, 'project-invalid', 'pixelriver project set sourcing.reviewer=<auto|agent|human|both>');
    if (rule.by === 'person') throw refuse(`pixelriver/project.json sourcing.reviewer is ${rule.setting}: the person picks among the takes, so the agent does not (--by agent); ${PICK_SETTING_WORDS}`, 'recipe-person-picks', `show the person the takes (pixelriver recipe status ${run} lists their files), ask which they want, and record their answer: pixelriver recipe pick ${run} ${step} <take> --by person --why "<their words>"`);
    picker = rule.by;
    if (rule.by === 'stand-in') reason = `${why ?? ''} (a stand-in for the person: ${rule.reason})`;
    if (rule.by === 'agent' && rule.under === 'rule') reason = `${why ?? ''} (picked by the agent under the approval rule: the agent approves all the art)`;
  }
  const name = writeChoice(root, run, { kind: 'pick', step, take, by: picker, ...(reason !== null ? { why: reason } : {}), via: 'cli' });
  return choiceResult(root, run, name, await foldNow(ctx, root, run, env), env, `pick of take ${word} at step ${step}${picker === 'stand-in' ? ' (a stand-in for the person)' : picker === 'person' ? ' (the person\'s, relayed)' : ''}`);
}

async function rerollForm(ctx: Ctx, root: string, env: Env): Promise<CommandResult> {
  if (ctx.argv.length !== 3) usage('pixelriver recipe reroll takes a run id and a step: pixelriver recipe reroll <run> <step>');
  const run = runArg(ctx.argv[1], 'reroll');
  await settleFirst(ctx, root, run);
  const step = ctx.argv[2];
  const waitS = waitArg(ctx.flags.wait);
  candidateDoor(root, run, 're-roll', 'recipe-candidate-reroll');
  const cur = openRun(root, run, { sound: true });
  const misfit = rerollMisfit(cur.model, cur.view, step);
  if (misfit) throw refuse(`the re-roll is not taken: ${misfit}`, 'recipe-reroll', `pixelriver recipe status ${run} shows the run`);
  // agent work whose submissions were used up: a new round, folded at once (nothing runs but the agent); one whose tool
  // can spend (toolSteps) passes the door a paid attempt passes first: --trial or --production, and the gates
  if (cur.model.steps.get(step)?.kind === 'agent') {
    const tools = toolSteps(root, cur.model.recipe, { variants: cur.header.variants, inputs: cur.header.inputs, runs: (s) => s.id === step, env });
    ctx.stderr.write((tools.length ? spendLines(tools) : []).map((l) => `recipe reroll ${run}: ${l}\n`).join(''));
    attemptDoor(root, cur, tools, ctx.flags, env, `the re-roll of step ${step}`, `pixelriver recipe reroll ${run} ${step}`);
    const choice = writeChoice(root, run, { kind: 'reroll', step, by: 'agent', via: 'cli' });
    return choiceResult(root, run, choice, await foldNow(ctx, root, run, env), env, `new round of agent work at step ${step}`);
  }
  const executors = await executorTable(env);
  const type = cur.model.steps.get(step)?.body?.type ?? null;
  if (type === null || !Object.hasOwn(executors, cur.model.steps.get(step)?.body?.kind === 'service' ? SERVICE_EXECUTOR : type)) throw refuse(`step ${step} runs ${type ?? 'no step type'}, a step type this version of PixelRiver cannot run yet, so it is not re-rolled`, 'recipe-not-yet', 'a later version of PixelRiver runs it');
  // what the re-roll can spend, said before its choice is written (a paid step pays again)
  const paid = await attemptSpend(root, cur, step, cur.model.steps.get(step)?.contract?.count !== undefined ? rerollTakes(cur.model, step) : 1, env);
  ctx.stderr.write((paid.length ? spendLines(paid) : []).map((l) => `recipe reroll ${run}: ${l}\n`).join(''));
  const purpose = attemptDoor(root, cur, paid, ctx.flags, env, `the re-roll of step ${step}`, `pixelriver recipe reroll ${run} ${step}`);
  // a re-roll of this step that waits on a purpose (one that came with the folder, or was written before) is the one
  // this command starts; else a new one is written
  const waiting = purpose !== null ? waitingAttempts(root, cur, env).find((w) => w.cause === 'reroll' && w.step === step) : undefined;
  const name = waiting?.choice ?? writeChoice(root, run, { kind: 'reroll', step, by: 'agent', via: 'cli' });
  // the purpose this command was given: the worker starts the attempt on it (a choice file alone starts nothing that spends)
  if (purpose !== null) giveAttemptPurpose(root, run, name, purpose, env);
  const { watch, started, held } = await goAndWatch(ctx, root, run, waitS, env, executors);
  const after = runNow(root, run);
  const folded = after?.events.some((ev) => ev.choice === name) === true;
  const ignored = after?.events.find((ev) => ev.type === 'choice-ignored' && ev.choice === name);
  const head = `re-roll of step ${step} (${name}): ${ignored ? `not taken: ${e(String(ignored.why ?? ''))}` : folded ? 'a new attempt was started' : held ? 'written; the run\'s worker folds it between steps' : 'written'}`;
  return { data: { choice: name, folded: folded && !ignored, ignored: ignored ? String(ignored.why ?? '') : null, byWorker: held, spend: spendData(paid), ...watchData(watch, started, root) }, text: watchReport(watch, root, env, executors, head).join('\n'), exitCode: ignored ? 1 : 0 };
}

/** The files given for an agent step (`--file <output>=<path>`), each for an output it makes and every one it must make among them; else the refusal. */
function stepFiles(step: string, outputs: readonly AgentOutput[], given: ReadonlyArray<readonly [string, string]>, cwd: string): Array<{ name: string; list: boolean; file: string }> {
  const files = given.map(([name, p]) => {
    const o = outputs.find((x) => x.name === name);
    if (!o) throw refuse(`step ${step} makes no ${e(name.slice(0, 40))}`, 'recipe-submit', `its files: ${outputs.map((x) => x.name).join(', ')}`);
    if (!o.list && given.filter(([n]) => n === name).length > 1) throw refuse(`step ${step} makes one ${name}, and ${given.filter(([n]) => n === name).length} were given`, 'recipe-submit', `give one --file ${name}=<path>`);
    return { name, list: o.list, file: path.resolve(cwd, p) };
  });
  const lacking = outputs.filter((o) => !o.optional && !given.some(([n]) => n === o.name));
  if (lacking.length) throw refuse(`step ${step} also makes ${lacking.map((o) => o.name).join(', ')}`, 'recipe-submit', lacking.map((o) => `--file ${o.name}=<path>`).join(' '));
  return files;
}

/** The steps the agent says it took, one --how each, in order: kept with the attempt for recipe capture. */
function howFlag(raw: string[]): string[] {
  const how = collectRepeated(raw, 'how').map((h) => h.trim());
  if (how.some((h) => !h || h.length > MAX_HOW_LINE || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(h)) || how.length > MAX_HOW) usage(`each --how is one line of at most ${MAX_HOW_LINE} characters, one step you took (the tool and what you did), at most ${MAX_HOW} of them`);
  return how;
}

/** Files handed in at one or more agent steps of a run. */
type Handed = Array<{ step: string; files: Array<{ name: string; list: boolean; file: string }> }>;
/** Hand the files in, a choice for each step, folded together: what the store refused, by step, and whether the run's worker folds them instead. */
async function handIn(ctx: Ctx, root: string, run: string, env: Env, handed: Handed, how: string[]): Promise<{ choices: string[]; refused: Array<{ step: string; why: string }>; byWorker: boolean }> {
  const choices = handed.map(({ step, files }) => ({ step, name: writeChoice(root, run, { kind: 'submit', step, files: writeSubmission(root, run, files), ...(how.length ? { how } : {}), by: 'agent', via: 'cli' }) }));
  const { folded, byWorker } = await foldNow(ctx, root, run, env);
  const refused = choices.flatMap(({ step, name }) => {
    const f = folded.find((x) => x.choice === name);
    return f && (f.as === 'ignored' || (f.as === 'submitted' && f.outcome === 'failed')) ? [{ step, why: f.why ?? '' }] : [];
  });
  return { choices: choices.map((c) => c.name), refused, byWorker };
}
/** What handing in several parts came to, in lines. */
const handedLines = (n: number, refused: ReadonlyArray<{ step: string; why: string }>) => [`${count(n - refused.length, 'part')} handed in`, ...refused.map((r) => `not kept at step ${r.step}: ${e(r.why)}`)];

async function submitForm(ctx: Ctx, root: string, env: Env): Promise<CommandResult> {
  const fix = 'pixelriver recipe submit <run> <step> --file <output>=<path>… (pixelriver recipe status <run> names the files to make)';
  if (ctx.argv.length !== 3) usage(`pixelriver recipe submit takes a run id and an agent step: ${fix}`);
  const run = runArg(ctx.argv[1], 'submit');
  await settleFirst(ctx, root, run);
  const step = ctx.argv[2];
  const raw = Array.isArray(ctx.rawArgv) ? ctx.rawArgv : [];
  const given = pairs(collectRepeated(raw, 'file'), 'file', '<output>');
  if (!given.length) usage(`pixelriver recipe submit needs a --file for each file the step makes: ${fix}`);
  const cur = openRun(root, run, { sound: true });
  // a step that runs for each part, by its own id: a folder hands in every part that waits, each by its file's name
  const parts = cur.model.steps.has(step) ? undefined : groupsOf(cur.header.recipe.files, cur.header.inputs, cur.header.recipe.id, cur.header.contracts).get(step);
  if (parts?.length) {
    const waiting = parts.filter((x) => submitMisfit(cur.model, cur.view, x.id) === null);
    if (!waiting.length) throw refuse(`the submission is not taken: no part of step ${step} waits on agent work`, 'recipe-submit', `pixelriver recipe status ${run} shows what the run waits on`);
    const folders = given.map(([name, p]) => ({ name, files: partFiles(ctx.cwd, p, waiting.map((x) => x.item)) }));
    const one = folders.find((f) => f.files === null);
    if (one) throw refuse(`step ${step} makes ${count(parts.length, 'part')}, so --file ${one.name}= names the folder they are in`, 'recipe-submit', `--file ${one.name}=<folder>, each file named for its part (${parts.slice(0, 3).map((x) => x.item).join(', ')}); one part alone: pixelriver recipe submit ${run} ${waiting[0].id} --file ${one.name}=<path>`);
    const there = waiting.filter((x) => folders.every((f) => f.files?.has(x.item)));
    if (!there.length) throw refuse(`no file is named for a part that waits (${waiting.map((x) => x.item).join(', ')})`, 'recipe-submit', `name each file for its part: ${waiting[0].item}.png`);
    const handed = there.map((x) => ({ step: x.id, files: stepFiles(x.id, cur.model.steps.get(x.id)?.body?.outputs ?? [], folders.flatMap((f) => [[f.name, f.files?.get(x.item) ?? ''] as const]), ctx.cwd) }));
    const done = await handIn(ctx, root, run, env, handed, howFlag(raw));
    const after = runNow(root, run);
    const missing = waiting.filter((x) => !there.includes(x)).map((x) => x.item);
    const lines = [...handedLines(there.length, done.refused), ...unnamedTool(root, cur.header, env), ...(missing.length ? [`no file for ${missing.join(', ')}: ${missing.length === 1 ? 'it still waits' : 'they still wait'}`] : []), ...(done.byWorker ? [`next: pixelriver recipe advance ${run} watches the run's worker fold them`] : after ? [nowAndNext(after, run, root, env, lockState(root, run), null, null).next] : [])];
    return { data: { run, choices: done.choices, parts: there.map((x) => x.item), missing, refused: done.refused, byWorker: done.byWorker, status: after?.view.status ?? null, waitsOn: after?.view.waitsOn ?? null }, text: lines.join('\n'), exitCode: done.refused.length ? 1 : 0 };
  }
  const misfit = submitMisfit(cur.model, cur.view, step);
  if (misfit) throw refuse(`the submission is not taken: ${misfit}`, 'recipe-submit', `pixelriver recipe status ${run} shows what the run waits on`);
  const files = stepFiles(step, cur.model.steps.get(step)?.body?.outputs ?? [], given, ctx.cwd);
  const how = howFlag(raw);
  const name = writeChoice(root, run, { kind: 'submit', step, files: writeSubmission(root, run, files), ...(how.length ? { how } : {}), by: 'agent', via: 'cli' });
  const done = await choiceResult(root, run, name, await foldNow(ctx, root, run, env), env, `submission of step ${step}`);
  return { ...done, text: [...unnamedTool(root, cur.header, env), done.text].filter(Boolean).join('\n') };
}

/**
 * For a run of the `custom` recipe whose `tool` input names no capability on a card (read as `pixelriver made --tool`
 * reads it): the line that says its files' records will hold no licence, and how to give them one. The files go in again,
 * all of them, before this run is cancelled: a fork works on one part alone, and a cancel drops what is not approved.
 * None for any other run, or a tool that names a capability.
 */
function unnamedTool(root: string, header: RecipeRunHeader, env: Env): string[] {
  if (header.recipe.id !== CUSTOM_RECIPE) return [];
  const tool = typeof header.inputs.tool === 'string' ? header.inputs.tool : null;
  if (tool !== null && toolSource(root, tool, env) !== null) return [];
  const said = tool !== null ? `the tool "${escapeLine(tool.slice(0, 80))}" is no capability on a card` : 'the run names no tool';
  return [`licence not known: ${said}. Where one made this (pixelriver services list), hand it all in again as a new run with --input tool=<capability id>, then pixelriver recipe cancel ${header.id} --why "handed in again"`];
}

async function cancelForm(ctx: Ctx, root: string, env: Env): Promise<CommandResult> {
  if (ctx.argv.length !== 2) usage('pixelriver recipe cancel takes one run id: pixelriver recipe cancel <run> --why "<reason>"');
  const run = runArg(ctx.argv[1], 'cancel');
  const why = textFlag(ctx.flags, 'why');
  if (why === null) usage('pixelriver recipe cancel needs --why "<reason>"');
  candidateDoor(root, run, 'cancel', 'recipe-candidate-cancel');
  const cur = openRun(root, run, { sound: true });
  if (cur.view.sealed !== null) throw refuse(`run ${run} is sealed ${cur.view.sealed} already`, 'recipe-sealed', 'a sealed run never changes');
  // a cancel never drops, unsaid, a result the person or the agent approved: it ships first, or is set aside
  const owed = cur.view.results.filter((r) => r.approved !== null && r.setAside === null && r.shipped === null);
  if (owed.length) {
    const names = owed.map((r) => r.name).join(', ');
    const first = owed.find((r) => r.out === null) ?? owed[0];
    const ship = first.out === null ? `give it its path (pixelriver recipe advance ${run} --out ${first.name}=<path>) so it ships` : `pixelriver recipe advance ${run} ships it`;
    // the agent runs the cancel: it takes back only its own approval (or a stand-in's); the person's, only when they say so
    const aside = first.approved?.by === 'person'
      ? `or, when the person takes their approval back, relay it (pixelriver recipe set-aside ${run} --result ${first.name} --why "<their words>" --by person)`
      : `or set it aside (pixelriver recipe set-aside ${run} --result ${first.name} --why "<reason>" --by agent)`;
    const how = `${ship}, ${aside}; then cancel`;
    throw refuse(`run ${run} has an approved result that has not shipped (${names}): a cancel would drop it`, 'recipe-cancel', how);
  }
  const name = writeChoice(root, run, { kind: 'cancel', why, by: 'agent', via: 'cli' });
  return choiceResult(root, run, name, await foldNow(ctx, root, run, env), env, `cancel of run ${run}`);
}

/** A run as recipe run plans it from its words, before its doors: the recipe written out, the preset, the spec and the variants chosen. */
export type PlannedRun = { recipe: Recipe; preset: Preset | null; spec: RecipeRunSpec; choice: Choice; operations: OperationLookup };

/**
 * The run `recipe run <id>` would make of the same words (`ctx.argv`: `run <id>`; every flag recipe run takes), planned
 * by its own code and refused as it would be, but never made and nothing written: for `recipe check --dry-run`, so the
 * run priced is the run that starts. Its notes (the variants line among them) go to `ctx.stderr`.
 */
export async function planRun(ctx: Ctx): Promise<PlannedRun> {
  const box: { planned: PlannedRun | null } = { planned: null };
  await runForm({ ...ctx, flags: { ...ctx.flags, 'dry-run': true } }, gameRoot(ctx.cwd), ctx.env ?? process.env, (p) => {
    box.planned = p;
  });
  if (box.planned === null) throw refuse(`recipe run planned no run of ${e(String(ctx.argv[1] ?? '').slice(0, 40))}`, 'recipe-invalid', 'pixelriver recipe check <id> names its problems');
  return box.planned;
}

export async function run(ctx: Ctx): Promise<CommandResult> {
  const sub = ctx.argv[0];
  const root = gameRoot(ctx.cwd);
  const env: Env = ctx.env ?? process.env;
  if (sub === 'run') return runForm(ctx, root, env);
  if (sub === 'advance') return advanceForm(ctx, root, env);
  if (sub === 'status') return statusForm(ctx, root, env);
  if (sub === 'pick') return pickForm(ctx, root, env);
  if (sub === 'reroll') return rerollForm(ctx, root, env);
  if (sub === 'submit') return submitForm(ctx, root, env);
  if (sub === 'cancel') return cancelForm(ctx, root, env);
  if (sub === 'approve') return approveForm(ctx, root, env);
  if (sub === 'set-aside') return setAsideForm(ctx, root, env);
  if (sub === 'fork') return forkForm(ctx, root, env);
  return usage(`unknown recipe form ${e(String(sub).slice(0, 40))}`);
}
