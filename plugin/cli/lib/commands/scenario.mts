// `pixelriver scenario run [--all | <name|file>… | --name a,b] [--repeat N] [--jobs N] [--sizes all|<list>]
//    [--changed | --quick [--budget <sec>] [--as tune|change]]
//    [--commit -m "<message>" [--all-tracked] [--wiki-unchanged "<page|all>: <why>"] [--no-learnings "<why>"] [--wave <n>]]
//    [--staged | --track <look|audio|ui|story|other> [--include-track <t>,…]]
//    [--dev | --url U | --cmd "<dev cmd>" --port N | --preview [--reuse-build]] [--dir <game dir>] [--out dir]`
// `pixelriver scenario check [<name|file>…]`
// `pixelriver scenario meant <name> "<what its picture shows>"`: somebody looked at the pictures of a scenario that software
// was too slow to draw too, and they are meant (scenario-runs.mts recordMeant): the done gate and --changed wait no longer.
// --staged (or --track <t>, which names the track): the staged-snapshot gate (staged-gate.mts): the run tests only the
// staged tree, from a snapshot, and --commit commits exactly that tree through a private index on the HEAD there is then;
// the commit's wiki check reads that same tree. A --commit (no --all-tracked, --url or --cmd) while ledger helpers are
// out with unstaged edits in their files runs as --staged by itself (their half-done edits stay out of the gate), and
// says so; a red run that tested such edits names them.
// --quick (quick-select.mts): the scenarios the pending change (change-kind.mts, against HEAD) can reach and the smoke
// set, each at one size, within --budget seconds of scenario time (default QUICK_BUDGET_SEC); its first and last line
// say what it looked at, how many it ran, the outcome and what it left owed (owed.mts, which every run rewrites). A wide
// change is refused (quick-wide) unless --as says what it is; at stage finishing or done it runs as --changed does there.
// On the staged gate (--staged, --track, or helpers out) the change is classified on the staged tree it gates
// (change-kind.mts staged), so the kind and the value keys are those of the tree that runs and commits (quickOf).
// --quick --commit commits on green as any gate does, and counts the quick commit in the owed record.
// A run in which scenarios only ran out of time (report.unproven) is not green and not failed: it exits TIME_LIMIT_EXIT
// (3), and --commit takes it as a checkpoint that lists them as not proven (gate-commit.mts checkpointOf), except a
// commit that closes a milestone and any at Finishing. After a commit, the plan tasks its passing scenarios prove are
// ticked (tickProven).
// One `scenario run` at a time per project (gate-run.mts): a second one while a live run holds the record says who
// holds it and where its report will be, and exits 1 (gate-running) without running anything; a host that moved a
// timed-out gate to the background would otherwise get two suites starving each other on one machine. A quick check is
// the exception (takeGateRun): it pre-empts the owed run (--changed) and supersedes its own session's quick check, waits
// a while for another session's, and is refused beside a full gate. A pre-empted run stops starting scenarios, keeps
// what finished, commits nothing and exits 1 (gate-preempted), its first and last line saying so (preemptedEnd).
import path from 'node:path';
import { checkScenarios, compactRun, DEFAULT_MAX_JOBS, defaultJobs, formatScenarioCheck, formatScenarioRun, gateRedText, projectOrNull, refreshOwed, runScenarioSuite, scenarioSuiteRefusal, verdictLine } from '../scenarios.mts';
import { recordMeant } from '../scenario-runs.mts';
import type { QuickInfo } from '../scenarios.mts';
import { classifyChange } from '../change-kind.mts';
import type { ChangeClass } from '../change-kind.mts';
import { OWED_COMMAND, owedCount, owedDue, writeOwed } from '../owed.mts';
import type { Owed } from '../owed.mts';
import { BLOCKING_STAGES, TIME_LIMIT_EXIT } from '../playtest.mts';
import { afterCommit, checkpointOf, commitFiles, commitPrecheck, commitStaged, parseWikiUnchanged, recordGateChecks, tickProven, wikiCheckLines, withTrailers } from '../gate-commit.mts';
import { commitStartIndex, nothingStagedText, planStaged, runStagedGate, stagedCommitLine, stagedLaterLine, startIndex } from '../staged-gate.mts';
import { commitTree } from '../git-tree.mts';
import { LEAD_TRACK, TRACKS, TRACK_RE } from '../agent-ledger.mts';
import { editingText, recordTrackGate } from '../tracks.mts';
import { editingHelpers, helpersEditing } from '../editing-helpers.mts';
import { findProjectRoot } from '../project.mts';
import { parseArgs } from '../args.mts';
import { usage } from '../output.mts';
import { sizesFlag, targetFlags } from './playtest.mts';
import { waveForGate, waveGateLines } from '../waves.mts';
import { pagesAtOnce } from '../pool.mts';
import { GATE_RUN_ENV, PREEMPT_POLL_MS, QUICK_WAIT_MS, claimGateStart, fullGateText, gateRunToken, heldGateText, hhmm, preemptRequested, raiseWhenLast, requestPreempt, startGateRun } from '../gate-run.mts';
import type { GateRunDeps, GateRunHandle, GateRunKind, GateRunRead } from '../gate-run.mts';
import { installSignalCleanup } from '../playtest.mts';
import { browserBusy, waitForBrowser } from '../browser-run.mts';
import type { BrowserWaitSeams } from '../browser-run.mts';
import { envSession } from '../build-lease.mts';
import { CliError } from '../output.mts';
import type { CommandContext } from './index.mts';
import { noJobReason, recordVersions, startVersionJob, versionLabel } from '../play-versions.mts';
import type { SpawnJob } from '../play-versions.mts';

type Env = Record<string, string | undefined>;
type Flags = CommandContext['flags'];
/** The suite as the gate calls it (tests pass their own, which drive the commit paths without a browser). */
type Suite = (opts: Parameters<typeof runScenarioSuite>[0]) => Promise<GateReport>;
/** A run's report as the gate reads and extends it: the commit's outcome, the wiki check and the plan progress join it. */
type GateReport = Parameters<typeof formatScenarioRun>[0] & {
  subset?: { ran: string[]; of: number }; changedDuringRun?: string[]; gpuCheck?: { status?: string } | null;
  commit?: CommitOutcome; wiki?: unknown; progress?: unknown; quick?: QuickInfo; owed?: Owed | null;
  preempted?: { ran: number; of: number; notRun: string[]; superseded?: true };
  /** Why the gate ran on the frozen preview build by itself (frozenBuildLine), when it did. */
  frozenBuild?: string;
};
/** What a gate's commit came to, as report.commit carries it. */
type CommitOutcome = {
  committed: boolean; sha?: string; error?: string; reason?: string; combinedWith?: Array<{ sha: string; subject: string }>;
  partial?: string; logged?: string[]; [k: string]: unknown;
};
/**
 * A quick check's wait for the gate run record (tests shorten it): how often it looks again (PREEMPT_POLL_MS), how long
 * it waits for another session's quick check (QUICK_WAIT_MS), and the sleep between looks.
 */
export type GateWaitDeps = { pollMs?: number; waitMs?: number; sleep?: (ms: number) => Promise<void> };
/**
 * The context `scenario` reads: the shared one, the environment, and test hooks (`runScenarioSuite`: a stand-in for the
 * suite and the refusals it makes before the gate's wait, scenarioSuiteRefusal's, which it then has none of;
 * `browserWait`: the gate's wait for the game's other browser runs).
 */
export type ScenarioContext = CommandContext & { env?: Env; deps?: { runScenarioSuite?: Suite; gateRun?: GateRunDeps; gateWait?: GateWaitDeps; browserWait?: BrowserWaitSeams; versions?: { spawn?: SpawnJob } } };

/** `pixelriver scenario` flags that never take a value (kept in step with SCENARIO_BOOLEANS in ./index.mts). */
export const SCENARIO_BOOLEANS = Object.freeze(['changed', 'reuse-build', 'commit', 'all-tracked', 'staged', 'quick', 'dev']);

/**
 * The background helpers out now that edit the source (editing-helpers.mts editingHelpers: running, quiet or past their
 * box, and not a read-only role such as a critic, reviewer or auditor), by name: the same test scene variants uses for
 * its frozen build. One read of .pixelriver/agents.jsonl (nothing when there is none) and a stat of each open helper's
 * notes file: a single-agent project pays one missing-file check.
 */
export function workingHelpers(root: string, now: Date = new Date()): string[] {
  return editingHelpers(root, now).map((h) => h.name);
}

/**
 * The working-tree gate's first line when it runs on the frozen preview build by itself, or null: helpers that edit the
 * source are out (workingHelpers), so a save of theirs would reload the dev page under the run. Only when no target was
 * chosen (--dev, --preview, --url, --cmd) and the gate runs on the working tree (the staged gate serves its own
 * snapshot, which no helper edits).
 */
export function frozenBuildLine(helpers: string[], { chosen, staged }: { chosen: boolean; staged: boolean }): string | null {
  if (chosen || staged || !helpers.length) return null;
  const who = `${helpers.slice(0, 3).join(', ')}${helpers.length > 3 ? ` and ${helpers.length - 3} more` : ''}`;
  return `on the frozen preview build (--preview): ${helpers.length === 1 ? '1 helper' : `${helpers.length} helpers`} editing (${who}), and a save of theirs would reload the dev page under the run; --dev runs on the dev server anyway`;
}

/** The quick check's default time budget, in seconds of scenario time. */
export const QUICK_BUDGET_SEC = 90;

/**
 * Value flags the shared parser misreads: `-m <message>` (a one-letter flag is a boolean there, so the message became a
 * scenario name) and `--no-learnings <why>` (read as learnings: false). The raw argv is read again with each as
 * `--<name>=<value>`.
 */
const VALUE_SPELLINGS: Readonly<Record<string, string>> = Object.freeze({ '-m': 'message', '--no-learnings': 'no-learnings' });
/** A token that is a flag, not a value: `--all-tracked`, `-m`, `--wave=2`. */
const FLAG_LIKE = /^--?[a-z][\w-]*(?:=.*)?$/i;

/**
 * The files saved during the run (`changed`, project-relative) that `git commit -a` would take now (a tracked change,
 * staged or not); null when git cannot list them.
 */
async function savedIntoCommit({ bin, root, env, changed }: { bin: string; root: string; env: Env; changed: string[] }): Promise<string[] | null> {
  const files = await commitFiles({ bin, root, env, allTracked: true });
  if (!files) return null;
  const taken = new Set(files.map((f) => f.path));
  return changed.filter((rel) => taken.has(rel));
}

/** @param ctx */
function withValueFlags(ctx: ScenarioContext): ScenarioContext {
  const raw = ctx.rawArgv;
  if (!Array.isArray(raw) || !raw.some((a) => Object.hasOwn(VALUE_SPELLINGS, a))) return ctx;
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '--') {
      out.push(...raw.slice(i));
      break;
    }
    // the next token is the value unless it is a flag (`--no-learnings --all-tracked`): then the flag stays a flag and
    // commitFlags asks for the value (a value that starts with "-" goes as --no-learnings=<why> or --message=<text>)
    if (Object.hasOwn(VALUE_SPELLINGS, raw[i]) && i + 1 < raw.length && !FLAG_LIKE.test(raw[i + 1])) {
      out.push(`--${VALUE_SPELLINGS[raw[i]]}=${raw[i + 1]}`);
      i += 1;
    } else out.push(raw[i]);
  }
  const again = parseArgs(out, { boolean: SCENARIO_BOOLEANS });
  return again._[0] === 'scenario' ? { ...ctx, argv: again._.slice(1), flags: again.flags } : ctx;
}

function selection(extra: string[], flags: Flags): string[] {
  if (flags.name === true) usage('--name needs a scenario name (comma-separate several)');
  const fromFlag = typeof flags.name === 'string' ? flags.name.split(',') : [];
  const names = [...extra.flatMap((a) => a.split(',')), ...fromFlag].map((n) => n.trim()).filter(Boolean);
  if (flags.all === true && names.length) usage('Use --all or scenario names, not both');
  return names;
}

/**
 * What made a run less than the whole gate, as one phrase ("subset: 1 of 3 scenarios (title); --repeat 3"), or null:
 * scenarios named on the command line, --repeat, --sizes, --url or --cmd. An affected-only --changed run says so itself.
 */
export function partialRun(report: { subset?: { ran: string[]; of: number } } | null, { repeat = 1, sizes = null, target = {} }: { repeat?: number; sizes?: string | null; target?: { url?: string | null; cmd?: string | null } } = {}): string | null {
  const parts: string[] = [];
  if (report?.subset) parts.push(`subset: ${report.subset.ran.length} of ${report.subset.of} scenarios (${report.subset.ran.slice(0, 3).join(', ')}${report.subset.ran.length > 3 ? ', …' : ''})`);
  if (repeat > 1) parts.push(`--repeat ${repeat}`);
  if (sizes) parts.push(`--sizes ${sizes}`);
  if (target?.url) parts.push(`--url ${target.url}`);
  if (target?.cmd) parts.push('--cmd');
  return parts.length ? parts.join('; ') : null;
}

/** A usage error (exit 2) the checker knows ends the call: what output.mts usage throws. */
const refuse = (message: string): never => {
  throw new CliError(message, 2);
};

/** --commit -m "<message>" [--all-tracked] [--wiki-unchanged "<page|all>: <why>"] [--no-learnings "<why>"], or null without --commit. */
function commitFlags(flags: Flags): { message: string; allTracked: boolean; wikiUnchanged: string | null; noLearnings: string | null } | null {
  const message = typeof flags.message === 'string' ? flags.message : null;
  const wikiUnchanged = flags['wiki-unchanged'];
  const noLearnings = flags['no-learnings'];
  const waivers = wikiUnchanged !== undefined || noLearnings !== undefined || flags.learnings === false;
  if (flags.commit !== true) {
    if (message !== null || flags.message === true || flags.m === true || flags['all-tracked'] === true || waivers) {
      usage('-m/--message, --all-tracked, --wiki-unchanged and --no-learnings go with --commit: pixelriver scenario run --all --commit -m "<message>"');
    }
    return null;
  }
  if (message === null || !message.trim()) return refuse('--commit needs -m "<message>" (the commit message)');
  parseWikiUnchanged(wikiUnchanged); // a usage error unless "<page|all>: <why>"
  const why = typeof noLearnings === 'string' ? noLearnings.replace(/\s+/g, ' ').trim() : null;
  if (flags.learnings === false || noLearnings === true || (noLearnings !== undefined && (why ?? '').length < 3)) {
    usage('--no-learnings needs the reason in words: --no-learnings "<why>" (recorded in the commit and log.md)');
  }
  return { message, allTracked: flags['all-tracked'] === true, wikiUnchanged: typeof wikiUnchanged === 'string' ? wikiUnchanged : null, noLearnings: why };
}

/**
 * --quick [--budget <sec>] [--as tune|change], or null without --quick (then --budget and --as are usage errors). It
 * picks its own scenarios, each run once at one size: not with --all, --changed, names, --repeat or --sizes.
 */
function quickFlags(flags: Flags, { names, repeat, sizes }: { names: string[]; repeat: number; sizes: string | null | undefined }): { budgetSec: number; as: 'tune' | 'change' | null } | null {
  const { budget, as } = flags;
  if (flags.quick !== true) {
    if (budget !== undefined || as !== undefined) usage('--budget and --as go with --quick: pixelriver scenario run --quick --budget 60 --as change');
    return null;
  }
  if (flags.all === true || flags.changed === true || names.length) usage('--quick picks its own scenarios: not with --all, --changed or scenario names');
  if (repeat > 1 || sizes) usage('--quick runs each scenario once, at one size: not with --repeat or --sizes');
  let budgetSec = QUICK_BUDGET_SEC;
  if (budget !== undefined) {
    const n = typeof budget === 'string' ? Number(budget) : NaN;
    if (!Number.isFinite(n) || n < 1 || n > 3600) usage(`--budget is the quick check's time budget in seconds, from 1 to 3600 (default ${QUICK_BUDGET_SEC})`);
    budgetSec = n;
  }
  if (as === undefined) return { budgetSec, as: null };
  if (as !== 'tune' && as !== 'change') return refuse('--as takes tune or change (a wide change runs the full gate: pixelriver scenario run --all)');
  return { budgetSec, as };
}

/** The change a quick run looks at: classifyChange's, or the kind --as gives (both said in why). */
function quickChange(found: ChangeClass, as: 'tune' | 'change' | null): ChangeClass {
  if (!as || as === found.kind) return found;
  return { ...found, kind: as, why: `--as ${as} (classified ${found.kind}: ${found.why})` };
}

/** The staged-snapshot gate's track and the tracks it takes too; `auto`: run so by itself (helpers out with edits). */
type StagedMode = { track: string; include: string[]; name: string | null; auto?: boolean };

/**
 * --staged / --track <t> / --include-track <t,…>: the staged-snapshot gate, or null. A `--staged` the shared parser
 * read with a value (a parser that does not know it is a switch) gives that value back as a scenario name.
 */
function stagedFlags(flags: Flags): StagedMode | null {
  const raw = flags.staged;
  const name = typeof raw === 'string' && raw.trim() ? raw.trim() : null;
  const trackRaw = flags.track;
  if (trackRaw === true) usage(`--track needs a track: ${TRACKS.join(', ')} (or another lowercase word)`);
  const includeRaw = flags['include-track'];
  if (includeRaw === true) usage('--include-track needs a track name (comma-separate several)');
  if ((raw === undefined || raw === false) && trackRaw === undefined) {
    if (includeRaw !== undefined) usage('--include-track goes with --track <t> (or --staged)');
    return null;
  }
  const track = typeof trackRaw === 'string' ? trackRaw.trim().toLowerCase() : LEAD_TRACK;
  if (!TRACK_RE.test(track)) usage(`--track "${String(trackRaw).slice(0, 30)}": a lowercase word (${TRACKS.join(', ')})`);
  const include = typeof includeRaw === 'string' ? includeRaw.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean) : [];
  for (const t of include) if (!TRACK_RE.test(t)) usage(`--include-track "${t.slice(0, 30)}": a lowercase track word`);
  return { track, include, name };
}


/**
 * The command as typed, for the gate run record: "pixelriver scenario run --all --commit -m \"M2: street\"". A run started
 * by another command (pixelriver wave keep passes no command line of its own) is told by its arguments and flags, so a
 * second run is still told that it commits.
 */
export function commandText(rawArgv: unknown, argv: string[], flags: Flags = {}): string {
  const typed = Array.isArray(rawArgv) && rawArgv.length > 0 && rawArgv.every((a): a is string => typeof a === 'string') ? rawArgv : null;
  const words = typed ?? ['scenario', ...argv, ...Object.entries(flags).flatMap(([k, v]) => (v === true ? [`--${k}`] : typeof v === 'string' ? [`--${k}`, v] : []))];
  return ['pixelriver', ...words.map((w) => (/^[\w./:=@,+-]+$/.test(w) ? w : JSON.stringify(w)))].join(' ');
}

/** What a run is, for the gate run record: --quick (unless it runs as --changed), named scenarios, --changed, the full gate. */
function runKind({ quick, names, changed }: { quick: boolean; names: string[]; changed: boolean }): GateRunKind {
  if (quick) return 'quick';
  if (names.length) return 'named';
  return changed ? 'changed' : 'all';
}

const sleepMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** How often a quick check waiting for the gate run record says it is still waiting. */
export const WAIT_NOTE_MS = 30_000;

/** The refusal of a run while `h` holds the record (exit 1, gate-running): `message`, the fix, and who holds it. */
function gateRunning(h: GateRunRead, message: string, fix: string): CliError {
  return new CliError(message, 1, {
    error: { code: 'gate-running', fix },
    held: { pid: h.pid, began: h.began, command: h.command, kind: h.kind, outDir: h.outDir, estimateSec: h.estimateSec, sessionId: h.sessionId, fresh: h.fresh },
  });
}

/**
 * Take the gate run record for this run, or refuse with who holds it (exit 1, error code gate-running). A run started
 * by the gate that holds it (its commit's pre-commit hook, which GATE_RUN_ENV marks) runs inside it. The record keeps
 * when each run started (before any wait), so a quick check that finds its own session's quick check holding it, one
 * that started after it, ends at once as superseded (gate-preempted): an older check never supersedes a newer one. A
 * quick check that finds it held: by the owed run (changed) or by its own session's older quick check, asks that run
 * to stop (requestPreempt, again at each look) and looks every PREEMPT_POLL_MS until the record is released or taken over as dead, then takes it,
 * and is refused once that run's heartbeat goes stale while its process lives on (stuck: it would never answer); by
 * another session's quick check (or one whose session neither can tell), waits up to QUICK_WAIT_MS for it, then is
 * refused; by a full gate (all, named) is refused at once, with when that gate should end. Any other run is refused.
 * While it waits it says so every WAIT_NOTE_MS. Before each look after such a wait it looks at the game's browser
 * again, and while another browser run of the game runs it waits for that first (browserTurn), as at its start. `began`:
 * when the command started (ISO), before its wait for the game's browser (browserTurn); the record also keeps when this
 * run took it (heldSince), which its time texts count from.
 */
async function takeGateRun(root: string, ctx: ScenarioContext, env: Env, argv: string[], kind: GateRunKind, began: string): Promise<GateRunHandle> {
  const deps = ctx.deps?.gateRun;
  const wait = ctx.deps?.gateWait ?? {};
  const pollMs = wait.pollMs ?? PREEMPT_POLL_MS;
  const waitMs = wait.waitMs ?? QUICK_WAIT_MS;
  const sleep = wait.sleep ?? sleepMs;
  const now = deps?.now ?? Date.now;
  const sessionId = envSession(env)?.session ?? null;
  // `began`, when this run started, before any wait: the record keeps it, so of two quick checks the newer is told by it
  const inside = env[GATE_RUN_ENV] ?? null;
  // whose shell call started it (the PreToolUse hook noted the start): a helper's run is never its lead's approved call
  const agentId = sessionId !== null && inside === null ? claimGateStart(root, { session: sessionId, kind, now: now() }) : null;
  const info = { command: commandText(ctx.rawArgv, argv, ctx.flags), kind, sessionId, agentId, inside, began };
  const say = (text: string) => ctx.stderr?.write(`${text}\n`);
  const secs = (ms: number) => Math.round(ms / 1000);
  // the holder the last line on stderr named, when the wait began, when the wait for another session's quick check
  // began, and how many "still waiting" lines went out
  let told: string | null = null;
  let waitBegan: number | null = null;
  let waitingSince: number | null = null;
  let notes = 0;
  const browserNow = ctx.deps?.browserWait?.now ?? Date.now;
  for (let pass = 0; ; pass++) {
    // after a wait for the record, the game's browser again before the record: a critic packet, a playtest or another
    // browser run that waited for the holder may have taken its turn since this run's last look (browserTurn, which may
    // be minutes old), and the gate waits for it as at its start, holding nothing. That wait is a new one: the holder
    // found after it is told and waited for afresh
    if (pass > 0 && browserBusy(root, { now: browserNow(), gate: false, holderState: ctx.deps?.browserWait?.holderState }).length) {
      await browserTurn(root, ctx, env);
      told = null;
      waitBegan = null;
      waitingSince = null;
      notes = 0;
    }
    const got = startGateRun(root, info, deps);
    if ('handle' in got) return got.handle;
    const h = got.held;
    if (kind !== 'quick') {
      throw gateRunning(h, heldGateText(h), 'wait for that run to end (pixelriver status says when it is gone), then read its report; run the gate again only if it ended red or did not finish');
    }
    if (h.kind === 'all' || h.kind === 'named') throw gateRunning(h, fullGateText(h), 'run the quick check once that gate ends (pixelriver status says when it is gone)');
    const token = gateRunToken(h);
    const first = told !== token;
    told = token;
    waitBegan ??= now();
    const waited = now() - waitBegan;
    // a line now and then while it waits, so a long wait never reads as a hang
    const due = !first && Math.floor(waited / WAIT_NOTE_MS) > notes;
    if (due) notes = Math.floor(waited / WAIT_NOTE_MS);
    const mine = sessionId !== null && h.kind === 'quick' && h.sessionId === sessionId;
    // this session's quick check that started after this one (it took the record while both waited): it checks the
    // newer state, so this one ends as superseded, never pre-empting it
    if (mine && Date.parse(h.began) > Date.parse(began)) {
      throw new CliError(`superseded by this session's newer quick check (pid ${h.pid}, started ${hhmm(h.began)}), which checks the current state: this one did not run`, 1, {
        error: { code: 'gate-preempted', fix: 'nothing to run again: the newer quick check runs (and commits, when it was asked to)' },
        held: { pid: h.pid, began: h.began, command: h.command, kind: h.kind, outDir: h.outDir, estimateSec: h.estimateSec, sessionId: h.sessionId, fresh: h.fresh },
      });
    }
    if (h.kind === 'changed' || mine) {
      // a holder whose process is alive but whose heartbeat stopped (stuck in synchronous work) never reaches a scenario
      // boundary to answer the request: refused, not waited for (startGateRun takes it over once its process is gone)
      if (!h.fresh) throw gateRunning(h, heldGateText(h), 'that run is stuck: wait for it to end or end it yourself (pixelriver status says when it is gone), then run the quick check again');
      // the request again at each look: a release between the holder's read and a newer request must not lose it
      requestPreempt(root, h, { pid: deps?.pid ?? process.pid, kind, sessionId });
      if (first) {
        say(h.kind === 'changed'
          ? `pre-empting the owed run (pid ${h.pid}: ${h.command}): it stops after the scenarios it has started, keeping what passed`
          : `superseding this session's running quick check (pid ${h.pid}): it stops after the scenarios it has started`);
      } else if (due) say(`still waiting for pid ${h.pid} to stop (${secs(waited)} s so far): it finishes the scenarios it has started`);
    } else {
      // another session's quick check: short, and never pre-empted
      waitingSince ??= now();
      if (first) say(`waiting for another session's quick check (pid ${h.pid}, started ${hhmm(h.began)}) to end: up to ${secs(waitMs)} s`);
      else if (due) say(`still waiting for another session's quick check (pid ${h.pid}): ${secs(now() - waitingSince)} s of up to ${secs(waitMs)} s`);
      if (now() - waitingSince >= waitMs) {
        throw gateRunning(h, `another session's quick check (pid ${h.pid}: ${h.command}) is still running after ${secs(waitMs)} s of waiting: run the quick check again once it ends`, 'run the quick check again once that one ends (pixelriver status says when it is gone)');
      }
    }
    await sleep(pollMs);
  }
}

/**
 * The gate's turn at the game's browser, before it takes its record (and again in takeGateRun after a wait for that
 * record) and never while it holds it: it waits while a critic packet, a playtest or another browser run of the game
 * runs (browser-run.mts waitForBrowser: up to 15 min, then refused: browser-busy), its lines on stderr. A second gate is left to the record's own rules, and a run
 * inside a gate (its commit's hooks, GATE_RUN_ENV) never waits: the gate around it holds.
 */
async function browserTurn(root: string, ctx: ScenarioContext, env: Env): Promise<void> {
  await waitForBrowser(root, { what: 'the scenario gate', gate: false, inside: env[GATE_RUN_ENV] ?? null, say: (line) => ctx.stderr?.write(`${line}\n`), ...ctx.deps?.browserWait });
}

/**
 * The end of a run a quick check pre-empted (report.preempted): never committed, exit 1 with gate-preempted, and its first
 * and last line say it was pre-empted, not failed: "pre-empted by a quick check after 3 of 10 scenarios (what passed is
 * kept): run pixelriver scenario run --changed again to finish". A quick check (only this session's newer quick check
 * supersedes one) says so instead: "superseded by this session's newer quick check after 3 of 10 scenarios (what passed
 * is kept): it checks the latest state, so there is nothing to run again". A failure among the scenarios that finished is
 * listed between those lines, as in any run.
 */
function preemptedEnd(report: GateReport, p: NonNullable<GateReport['preempted']>, lines: string[], { commit, kind }: { commit: boolean; kind: GateRunKind }) {
  const superseded = kind === 'quick';
  const line = superseded
    ? `superseded by this session's newer quick check after ${p.ran} of ${p.of} scenarios (what passed is kept): it checks the latest state, so there is nothing to run again`
    : `pre-empted by a quick check after ${p.ran} of ${p.of} scenarios (what passed is kept): run pixelriver scenario run --changed again to finish`;
  if (commit) report.commit = { committed: false, reason: superseded ? "superseded by this session's newer quick check" : 'pre-empted by a quick check' };
  const fix = superseded
    ? 'nothing to run again: the newer quick check checks the latest state (and commits, when it was asked to)'
    : 'run pixelriver scenario run --changed again once the quick check is done: it runs what is still owed';
  return { data: { ...report, error: { code: 'gate-preempted', fix } }, text: [line, ...lines, line].join('\n'), exitCode: 1 };
}

/** `scenario meant <name> "<what its picture shows>"`: a refusal (nothing waits for a look, a picture that is gone) is exit 1. */
function meant(cwd: string, [name, ...words]: string[], dir: string | null) {
  const said = words.join(' ').replace(/\s+/g, ' ').trim();
  if (!name || said.length < 3) usage('pixelriver scenario meant <name> "<what its picture shows>": look at the picture first, then say what is on it');
  const root = findProjectRoot(cwd);
  const r = recordMeant(root, name, said);
  if ('refused' in r) throw new CliError(r.refused, 1);
  refreshOwed(root, dir === null ? root : path.resolve(cwd, dir));
  const files = r.pictures.map((p) => p.file);
  return { data: { name, meant: said, pictures: files }, text: `recorded: ${files.join(', ')} ${files.length === 1 ? 'is' : 'are'} meant ("${said}"). Nothing waits for ${files.length === 1 ? 'it' : 'them'} until a file that ${name} runs changes`, exitCode: 0 };
}

/** @param ctx */
export async function run(ctx: ScenarioContext) {
  const { argv, flags, cwd } = withValueFlags(ctx);
  const [sub, ...rawExtra] = argv;
  const staged = sub === 'run' ? stagedFlags(flags) : null;
  const extra = staged?.name ? [...rawExtra, staged.name] : rawExtra;
  if (sub === 'check') {
    if (flags.dir === true) usage('--dir needs the game folder');
    const r = checkScenarios({ cwd, names: selection(extra, flags), dir: typeof flags.dir === 'string' ? flags.dir : null });
    return { data: r, text: formatScenarioCheck(r), exitCode: r.ok ? 0 : 1 };
  }
  if (sub === 'meant') return meant(cwd, extra, typeof flags.dir === 'string' ? flags.dir : null);
  if (sub !== 'run') usage(`pixelriver scenario needs a subcommand: run, check or meant${sub ? ` (got "${sub}")` : ''}`);
  const names = selection(extra, flags);
  let repeat = 1;
  if (flags.repeat !== undefined && flags.repeat !== false) {
    repeat = Number(flags.repeat);
    if (!Number.isInteger(repeat) || repeat < 1 || repeat > 100) usage('--repeat must be an integer from 1 to 100');
  }
  // four at once by default (one browser context each, one server): a serial gate can take about 10 min per build. On
  // a machine with fewer than 4 logical CPUs one at a time: pages at once starve each other there (pagesAtOnce); after a
  // run the machine's load starved (page loads or screenshots past their time), half that run's --jobs (defaultJobs)
  let jobs = Math.min(DEFAULT_MAX_JOBS, pagesAtOnce());
  let jobsWhy: string | null = null;
  if (flags.jobs === undefined || flags.jobs === false) ({ jobs, why: jobsWhy } = defaultJobs(findProjectRoot(cwd)));
  else {
    jobs = Number(flags.jobs);
    if (!Number.isInteger(jobs) || jobs < 1 || jobs > 8) usage('--jobs must be an integer from 1 to 8 (scenarios run at once, one browser context each)');
  }
  const target = targetFlags(flags);
  if (target.prod) usage('scenario run needs the playtest kit, so --prod does not apply: use the dev server (default) or --preview');
  // --dev: the dev server even while helpers are editing (frozenBuildLine)
  const dev = flags.dev === true;
  if (dev && (target.preview || target.url || target.cmd)) usage('Choose one target: --dev, --preview, --url or --cmd/--port');
  const sizes = sizesFlag(flags);
  // --wave <n> (pixelriver wave keep): the open wave this commit closes, refused before the run without a clean check; its
  // message when -m is missing, and the owner line after the commit (../waves.mts)
  const wave = flags.wave !== undefined ? waveForGate(findProjectRoot(cwd), flags.wave, flags) : null;
  const commit = commitFlags(wave && typeof flags.message !== 'string' ? { ...flags, message: wave.message } : flags);
  if (staged && (target.url || target.cmd)) usage('--staged / --track runs the staged snapshot on its own dev server: --url and --cmd would test something else');
  if (staged && commit?.allTracked) usage('--staged / --track commits exactly the staged tree it gated: --all-tracked does not apply (git add what goes in)');
  const quickWanted = quickFlags(flags, { names, repeat, sizes });
  const env = ctx.env ?? process.env;
  const root = findProjectRoot(cwd);
  // --quick: at Finishing as --changed; before it the pending change is classified in runGate, once it knows which tree
  // the gate runs on (the staged one with --staged, --track or helpers out), a wide one refused before anything runs
  let quickNote: string | null = null;
  if (quickWanted) {
    const stage = projectOrNull(root)?.stage;
    if (typeof stage === 'string' && BLOCKING_STAGES.includes(stage)) quickNote = `stage ${stage}: --quick runs as --changed does there (every scenario once anything changed: Finishing needs the full gate)`;
  }
  const quickWant = quickNote === null ? quickWanted : null;
  // at Finishing a --quick runs as --changed does, and is that kind
  const kind = runKind({ quick: quickWant !== null, names, changed: flags.changed === true || quickNote !== null });
  // when this run started, before any wait (the record keeps it: takeGateRun)
  const began = new Date((ctx.deps?.gateRun?.now ?? Date.now)()).toISOString();
  // a quick check takes the record (pre-empting the owed run, superseding an older quick check) only when it would run:
  // a wide change, a track with nothing staged and the commit's precheck and wiki check refuse it first (runGate settles
  // them again once it holds the record, on the state then); then the gate waits for the game's other browser runs
  if (kind === 'quick') {
    const early = await prepareGate({ cwd, env, root, target, commit, staged, quickWant, quickNote });
    if (!early.ok) return early.refused;
  }
  // what the suite refuses with no browser (an unknown name: exit 2; no scenarios; a Babylon Lite game), at once and
  // never after the wait below (scenarioSuiteRefusal; the suite asks it again when it runs). On the working tree only:
  // a staged gate (--staged, --track, or a commit while helpers are out with unstaged edits) runs the staged snapshot,
  // whose scenario files a helper's half-done edit in the checkout may not match. A commit with no names may run as
  // --changed (a commit of wiki records only: runGate), so its selection is the suite's. A test's stand-in suite
  // (ctx.deps) stands for the suite and its refusals both
  if (!ctx.deps?.runScenarioSuite && !staged && !(await editingForCommit({ env, root, target, commit })).length) {
    scenarioSuiteRefusal({ cwd, names, dir: target.dir, sizes, changed: flags.changed === true || quickNote !== null || commit !== null, quick: quickWant });
  }
  await browserTurn(root, ctx, env);
  const gateRun = await takeGateRun(root, ctx, env, argv, kind, began);
  // a Ctrl+C, a kill or a process.exit removes the record too (a kill that runs no handler leaves it to go stale). This
  // handler is installed before the dev server's (runScenarioSuite), so it leaves the raise to that one while it is there:
  // on Windows a raise ends the process at once, before the dev server's tree is killed
  const signals = installSignalCleanup(() => gateRun.release(), { raise: raiseWhenLast() });
  try {
    const r = await runGate({ ctx, flags, cwd, env, root, names, repeat, jobs, jobsWhy, target, dev, sizes, wave, commit, staged, gateRun, kind, quickWant, quickNote });
    // the gate that went to the frozen preview build by itself says why in its first line (frozenBuildLine)
    const data: unknown = r.data;
    const frozen = isFields(data) && typeof data.frozenBuild === 'string' ? data.frozenBuild : null;
    return frozen ? { ...r, text: `${frozen}\n${r.text}` } : r;
  } finally {
    signals.uninstall();
    gateRun.release();
  }
}

/** A green quick run's commit: the owed record counts it (owed.mts writeOwed), and report.owed is the record now. */
function quickCommitted(root: string, report: GateReport) {
  if (!report.quick) return;
  report.owed = writeOwed(root, { names: report.owed?.names ?? [], estimateSec: report.owed?.estimateSec ?? null, quickCommit: true, now: new Date() });
}

/** What the run needs once its flags are read. */
type GateArgs = {
  ctx: ScenarioContext; flags: Flags; cwd: string; env: Env; root: string; names: string[]; repeat: number; jobs: number; jobsWhy?: string | null;
  target: ReturnType<typeof targetFlags>; dev: boolean; sizes: ReturnType<typeof sizesFlag>; wave: ReturnType<typeof waveForGate> | null;
  commit: ReturnType<typeof commitFlags>; staged: StagedMode | null; gateRun: GateRunHandle; kind: GateRunKind;
  quickWant: ReturnType<typeof quickFlags>; quickNote: string | null;
};

/**
 * The quick run's change (quickChange of classifyChange against HEAD): the game folder's working tree, or on the
 * staged gate (`plan`: --staged, --track, or helpers out with edits) the staged tree it gates (plan.tree: the index,
 * other tracks' staged paths left out), so the kind and the value keys are those of the tree that runs and commits. A
 * wide one is refused (quick-wide) with the full gate's command.
 */
function quickOf({ root, cwd, target, commit, want, gateMode, plan }: {
    root: string; cwd: string; target: GateArgs['target']; commit: GateArgs['commit']; want: NonNullable<GateArgs['quickWant']>;
    gateMode: StagedMode | null; plan: { tree: string } | null;
  }): { change: ChangeClass; budgetMs: number } {
  const gameDir = target.dir ? path.resolve(cwd, target.dir) : root;
  const change = quickChange(classifyChange({ root, gameDir, ...(plan ? { staged: plan.tree } : {}) }), want.as);
  if (change.kind === 'wide') {
    const gateFlag = gateMode && !gateMode.auto ? `${gateMode.track === LEAD_TRACK ? ' --staged' : ` --track ${gateMode.track}`}${gateMode.include.length ? ` --include-track ${gateMode.include.join(',')}` : ''}` : '';
    const instead = `pixelriver scenario run --all${gateFlag}${commit ? ' --commit -m "<message>"' : ''}`;
    const message = `the ${plan ? 'staged' : 'pending'} change is wide (${change.why}): the quick check is for tunes and changes, and a wide change takes the full gate: ${instead} (or --quick --as change when you know it reaches less)`;
    throw new CliError(message, 1, {
      error: { code: 'quick-wide', fix: instead },
      change: { kind: change.kind, why: change.why, files: change.files, classified: plan ? 'staged tree' : 'working tree' },
    });
  }
  return { change, budgetMs: want.budgetSec * 1000 };
}

/** A duration as the quick line gives it: "41 s", "3 min" from 90 s on. */
const dur = (ms: number) => (ms >= 90_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 1000)} s`);
const isFields = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
/** A timing of report.timings (0 when absent). */
const timing = (t: unknown, k: string) => (isFields(t) && typeof t[k] === 'number' ? t[k] : 0);
/** At most `max` names, comma-joined, with how many more. */
const someOf = (names: string[], max: number) => `${names.slice(0, max).join(', ')}${names.length > max ? ` and ${names.length - max} more` : ''}`;
/** What the quick line says of the change: "tune: JUMP_V", "change: <why>". */
function changeText(c: ChangeClass): string {
  const keys = [...new Set(c.values.map((v) => v.key).filter((k): k is string => k !== null))];
  if (c.kind === 'tune' && keys.length) return `tune: ${someOf(keys, 3)}`;
  // nothing pending against HEAD: the selection still reads what changed since each scenario's last green run
  return `${c.kind}: ${c.why === 'nothing changed since HEAD' ? `${c.why}; what changed since each scenario's last green run` : c.why}`;
}

/**
 * The quick run's first (and last) line: "quick check (tune: JUMP_V): 2 of 60 scenarios at desktop: PASS in 41 s ·
 * owed: 58 (~6 min)": the change, how many ran of how many, at which size, the outcome, the scenario time, what is owed.
 */
export function quickHead(q: QuickInfo, report: { ok: boolean; unproven?: string[]; timings?: unknown }, owed: Owed | null): string {
  const ran = timing(report.timings, 'runMs') + timing(report.timings, 'gpuWaitMs');
  return `quick check (${changeText(q.change)}): ${q.run.length} of ${q.of} scenarios at ${q.size}: ${report.ok ? 'PASS' : report.unproven?.length ? 'NOT PROVEN (out of time)' : 'FAIL'} in ${dur(ran)} · ${owedCount(owed)}`;
}

/**
 * The lines under the quick line: why each scenario ran, those selected at file level it left out, what is owed, a
 * budget the held scenarios ran past, the staged snapshot and the dev server's start (scenario time is what the budget
 * counts), and, when the owed run is due, the command to start in the background.
 */
export function quickDetail(q: QuickInfo, report: { timings?: unknown }, owed: Owed | null, { snapshot = null, now = new Date() }: { snapshot?: { rel: string; reused: boolean; ms: number } | null; now?: Date } = {}): string[] {
  const lines = q.run.slice(0, 20).map((c) => `  ${c.name}: ${c.why}`);
  if (q.run.length > 20) lines.push(`  and ${q.run.length - 20} more (report.json quick.run has every reason)`);
  const ran = new Set(q.run.map((c) => c.name));
  const left = q.fileLevel.filter((c) => !ran.has(c.name));
  for (const c of left.slice(0, 5)) lines.push(`  file level, not run: ${c.name}: ${c.why}`);
  if (left.length > 5) lines.push(`  and ${left.length - 5} more at file level (report.json quick.fileLevel)`);
  if (owed?.names.length) lines.push(`  owed (${OWED_COMMAND} runs them): ${someOf(owed.names, 10)}`);
  if (q.estimateMs !== null && q.estimateMs > q.budgetMs) lines.push(`  estimate ${dur(q.estimateMs)}, past the ${dur(q.budgetMs)} budget: the first scenario and the smoke set run all the same`);
  if (snapshot) lines.push(`  on the staged snapshot ${snapshot.rel} (${snapshot.reused ? 'reused' : `checked out in ${dur(snapshot.ms)}`}), its dev server started in ${dur(timing(report.timings, 'targetMs'))}: the budget counts scenario time only`);
  if (owed && owedDue(owed, now)) lines.push(`start the owed run now, in the background: ${OWED_COMMAND}`);
  return lines;
}

/**
 * The helpers still out whose unstaged edits make a commit gate only the staged tree, as --staged does (prepareGate):
 * for a commit with no --all-tracked, --url or --cmd, helpersEditing's; for any other run, none.
 */
async function editingForCommit({ env, root, target, commit }: Pick<GateArgs, 'env' | 'root' | 'target' | 'commit'>) {
  return commit && !commit.allTracked && !target.url && !target.cmd ? helpersEditing(root, env) : [];
}

/**
 * What the run settles before the suite, none of which needs the gate run record: the tree it gates (the staged one
 * with --staged, --track or helpers out), a track with nothing staged (refused), the quick change (a wide one refused:
 * quickOf throws), and the commit's precheck and wiki check (a refusal). A quick check settles it once before it takes
 * the record too, so a check that would run nothing never pre-empts the owed run or supersedes an older quick check.
 */
async function prepareGate({ cwd, env, root, target, commit, staged, quickWant, quickNote }: Pick<GateArgs, 'cwd' | 'env' | 'root' | 'target' | 'commit' | 'staged' | 'quickWant' | 'quickNote'>) {
  const lead = quickNote ? [quickNote] : [];
  // helpers still out with half-done edits in the checkout: a commit gates only what is staged (as --staged)
  let gateMode: StagedMode | null = staged;
  if (!gateMode) {
    const editing = await editingForCommit({ env, root, target, commit });
    if (editing.length) {
      gateMode = { track: LEAD_TRACK, include: [], name: null, auto: true };
      lead.push(`helpers still out have unstaged edits (${editingText(editing)}): this commit gates only the staged tree, as --staged does, so their half-done edits stay out of the gate and the commit`);
    }
  }
  // the staged tree first: the commit's wiki check reads it, and a track with nothing staged is refused before the run
  const plan = gateMode ? await planStaged({ root, env, track: gateMode.track, include: gateMode.include }) : null;
  if (commit && plan && !plan.staged.length && plan.excluded.length) {
    const text = nothingStagedText(plan, { auto: Boolean(gateMode?.auto) });
    const refused = { data: { ok: false, commit: { committed: false, reason: 'nothing of this track is staged', track: plan.track, excluded: plan.excluded.map((x) => x.path) } }, text: [...lead, text].join('\n'), exitCode: 1 };
    return { ok: false as const, refused };
  }
  // --quick: the gated tree's change kind, now that the gated tree is known (a wide change is refused here, before the
  // wiki check and the run): the staged tree on the staged gate, else the working tree (quickOf)
  const quick = quickWant ? quickOf({ root, cwd, target, commit, want: quickWant, gateMode, plan }) : null;
  // nothing of the project to commit, no repository, or a parent repository's other work staged: say so before the gate
  // runs; then the wiki check (a refusal also stops it before the run)
  const git = commit ? await commitPrecheck({ root, allTracked: commit.allTracked, env, message: commit.message, wikiUnchanged: commit.wikiUnchanged, noLearnings: commit.noLearnings, staged: plan ? { tree: plan.tree, head: plan.head } : null }) : null;
  const wiki = git?.wiki ?? null;
  if (commit && wiki?.refusals.length) {
    recordGateChecks(root, { wiki, message: commit.message, outcome: 'refused', ran: false });
    const lines = [...lead, `NOT committed: the wiki check refused it, so the gate was not run:`, ...wiki.refusals.map((r) => `  - ${r}`), ...wikiCheckLines(wiki)];
    const refused = { data: { ok: false, commit: { committed: false, reason: 'the wiki check refused it', refusals: wiki.refusals }, wiki }, text: lines.join('\n'), exitCode: 1 };
    return { ok: false as const, refused };
  }
  // a working-tree gate that commits the index: what is staged now is what it tests and commits; a file staged while it
  // runs is one no scenario ran, so the commit takes the index as it is now (staged-gate.mts commitStartIndex)
  const start = commit && git && !gateMode && !commit.allTracked ? await startIndex({ bin: git.bin, root, env }) : null;
  return { ok: true as const, lead, gateMode, plan, quick, git, wiki, start };
}

/** The run once it holds the gate run record: the staged plan, the precheck, the suite, the commit. */
async function runGate({ ctx, flags, cwd, env, root, names, repeat, jobs, jobsWhy, target: asked, dev, sizes, wave, commit, staged, gateRun, kind, quickWant, quickNote }: GateArgs) {
  // the processes the commit starts (git and its hooks) run inside this gate (a hook's own scenario run is not refused)
  const commitEnv = { ...env, [GATE_RUN_ENV]: gateRun.token };
  const prep = await prepareGate({ cwd, env, root, target: asked, commit, staged, quickWant, quickNote });
  if (!prep.ok) return prep.refused;
  const { lead, gateMode, plan, quick, git, wiki, start } = prep;
  // helpers editing the source: a working-tree gate with no target chosen runs on the frozen preview build, and its
  // first line says why (run() puts it there); the ledger is read only when no target was chosen
  const chosen = dev || asked.preview || Boolean(asked.url) || Boolean(asked.cmd);
  const frozen = frozenBuildLine(chosen || gateMode ? [] : workingHelpers(root), { chosen, staged: Boolean(gateMode) });
  // (frozenBuild: the preview build stands for the dev-server gate in last-green.json, scenarios.mts askedPreview)
  const target = frozen ? { ...asked, preview: true, frozenBuild: true } : asked;
  // a commit of wiki records only runs as --changed (a full run with nothing named; not a quick run, which picks its own)
  const recordsOnly = Boolean(wiki?.recordsOnly) && flags.changed !== true && !quick && !names.length && repeat === 1 && !sizes && !target.url && !target.cmd;
  // the expected duration goes out before the run, so a long gate reads as expected, not as a hang
  const onEstimate = (text: string) => ctx.stderr?.write(`${text}\n`);
  // where the report will be, for a second run that is refused meanwhile and for pixelriver status
  const onRunDir = (outDir: string, estimateSec: number | null) => gateRun.setOutDir(outDir, estimateSec);
  // a quick check's request that this run stop starting scenarios (gate-run.mts), read before each one starts
  const preempted = () => preemptRequested(root, gateRun);
  const suiteOpts = { cwd, names, repeat, jobs, jobsWhy, sizes, changed: flags.changed === true || recordsOnly || quickNote !== null, ...(quick ? { quick } : {}), ...target, onEstimate, onRunDir, preempted };
  // the scenario suite (tests pass their own through ctx.deps to drive the commit paths without a browser)
  const suite: Suite = ctx.deps?.runScenarioSuite ?? runScenarioSuite;
  const gate = gateMode ? await runStagedGate({ root, cwd, env, track: gateMode.track, include: gateMode.include, suite, opts: suiteOpts, plan }) : null;
  const report: GateReport = gate ? gate.report : await suite(suiteOpts);
  if (frozen) report.frozenBuild = frozen;
  const lines = [...lead];
  if (gate) lines.push(...gate.lines);
  if (recordsOnly && wiki) lines.push(`note: this commit holds only ${wiki.wikiRel}/ files, so it runs as --changed: no run while the game folder's files and the scenario files match the last green full run`);
  // the outcome goes first (below), and last too in a big run, so a host that shows only part of it still shows that;
  // a quick run's own line goes first and last instead (below)
  const big = compactRun(report);
  lines.push(formatScenarioRun(report, cwd, { head: big && Boolean(report.quick) }));
  if (gate) lines.push(...gate.after);
  // pre-empted by a quick check: not red, not green, never committed (preemptedEnd)
  if (report.preempted) return preemptedEnd(report, report.preempted, lines, { commit: commit !== null, kind });
  // a red working-tree run that tested helpers' half-done edits: say whose, and how to gate only what is staged
  if (!report.ok && !gate) {
    const editing = await helpersEditing(root, env).catch(() => []);
    if (editing.length) lines.push(`this run tested the unstaged edits of ${editingText(editing)}; to gate only what you staged: pixelriver scenario run ${flags.changed === true ? '--changed ' : ''}--staged${commit ? ' --commit -m "…"' : ''}`);
  }
  // nothing failed, but scenarios ran out of time: neither green nor failed
  let exitCode = report.ok ? 0 : report.unproven?.length ? TIME_LIMIT_EXIT : 1;
  const checkpoint = commit && !report.ok ? checkpointOf(report.unproven, { message: commit.message, stage: wiki?.stage ?? 'building' }) : null;
  // the commit goes in on a green run, or as a checkpoint
  const taken = report.ok || (checkpoint !== null && checkpoint.refused === null);
  const redReason = checkpoint?.refused ? 'not every scenario is proven' : 'the gate is not green';
  const redText = checkpoint?.refused ?? gateRedText(report);
  const trailers = [...(wiki?.trailers ?? []), ...(checkpoint?.refused === null ? [checkpoint.trailer] : [])];
  const checkpointNote = checkpoint?.refused === null ? ` (checkpoint, not proven: ${someOf(checkpoint.names, 5)} ran out of time)` : '';
  // a commit after a run that was not the whole gate says so in its line and in .pixelriver/gate/checks.jsonl
  const partial = commit ? partialRun(report, { repeat, sizes, target }) : null;
  const partialNote = report.quick ? ` (quick check: not the full gate; owed: ${report.owed?.count ?? 0})` : partial ? ` (${partial}: not the full gate; pixelriver scenario run --all is)` : '';
  // a quick commit's checks entry says so and what it left owed; the owed record counts it (quickCommitted)
  const quickExtra = { ...(report.quick ? { quick: true, owed: report.owed?.count ?? 0 } : {}), ...(checkpoint?.refused === null ? { unproven: checkpoint.names } : {}) };
  // the plan tasks the commit's passing scenarios prove; a run at fewer sizes than they have (--quick, --sizes) proves none
  const ticksOf = () => (report.quick || sizes ? Promise.resolve([]) : tickProven(root, report.results));
  if (commit && gate && gateMode) {
    let after = null;
    if (!taken) {
      report.commit = { committed: false, reason: redReason };
      lines.push(`NOT committed: ${redText}. The staged files stay staged${checkpoint?.refused ? '' : '; fix them and run the same command again'}.`);
    } else if (!gate.staged.staged.length) {
      report.commit = { committed: false, reason: "nothing of this track is staged" };
      lines.push(`NOT committed: nothing staged is this track's${gate.staged.excluded.length ? ` (every staged file belongs to a track still out: ${[...new Set(gate.staged.excluded.map((x) => x.track))].join(', ')}; --include-track takes them)` : ''}.`);
      exitCode = 1;
    } else {
      const c = await commitTree({ bin: gate.staged.bin, root, env: commitEnv, tree: gate.staged.tree, baseHead: gate.staged.head, message: withTrailers(commit.message, trailers) });
      report.commit = c.committed
        ? { committed: true, sha: c.sha, track: gateMode.track, tree: gate.staged.tree, ...(c.combinedWith?.length ? { combinedWith: c.combinedWith } : {}), ...(c.redone ? { redone: true } : {}), ...(partial ? { partial } : {}) }
        : { committed: false, error: c.error, ...(c.conflicts ? { conflicts: c.conflicts } : {}) };
      lines.push(`${stagedCommitLine(c, commit.message)}${c.committed ? `${checkpointNote}${partialNote}` : ''}`);
      if (c.committed) {
        recordTrackGate(root, { track: gateMode.track, tree: gate.staged.tree, committed: c.sha, ok: report.ok, ...(gate.staged.blobs ? { blobs: gate.staged.blobs } : {}) });
        lines.push(...(await ticksOf()));
        after = afterCommit({ root, wiki, sha: c.sha, message: commit.message });
        quickCommitted(root, report);
      } else exitCode = 1;
    }
    if (wiki?.applies) {
      report.wiki = wiki;
      lines.push(...wikiCheckLines(wiki));
      recordGateChecks(root, { wiki, message: commit.message, outcome: !taken ? 'red' : report.commit.committed ? 'committed' : 'commit-failed', sha: report.commit.sha ?? null, gpu: report.gpuCheck?.status ?? null, extra: { track: gateMode.track, tree: gate.staged.tree, ...(gateMode.auto ? { auto: true } : {}), ...(report.commit.combinedWith ? { combinedWith: report.commit.combinedWith.map((x) => x.sha) } : {}), ...(partial ? { partial } : {}), ...quickExtra } });
    }
    if (after) {
      if (after.logged.length) report.commit.logged = after.logged;
      if (after.progress) report.progress = after.progress;
      lines.push(...after.lines);
    }
  } else if (commit && git) {
    let after = null;
    // --all-tracked takes every tracked change as it is now: a file saved during the run is one no scenario ran
    const during = report.changedDuringRun ?? [];
    const untested = taken && commit.allTracked && during.length ? await savedIntoCommit({ bin: git.bin, root, env, changed: during }) : [];
    if (!taken) {
      report.commit = { committed: false, reason: redReason };
      lines.push(`NOT committed: ${redText}.${checkpoint?.refused ? '' : ' Fix it and run the same command again.'}`);
    } else if (untested === null || untested.length) {
      const what = untested?.length ? `${untested.slice(0, 3).join(', ')}${untested.length > 3 ? ` and ${untested.length - 3} more` : ''}` : during.slice(0, 3).join(', ');
      report.commit = { committed: false, reason: 'files changed during the run', files: untested ?? during };
      lines.push(`NOT committed: ${what} changed during the run${untested === null ? ' (and git could not list what --all-tracked takes)' : ''}: the scenarios tested the code from before, so --all-tracked would commit an edit no scenario ran. Run the same command again once the edits are done (or stage what you mean to commit and drop --all-tracked).`);
      exitCode = 1;
    } else {
      const message = withTrailers(commit.message, trailers);
      // files staged during the run: the commit takes the index as it was at the start, and they stay staged
      const later = start ? await commitStartIndex({ bin: git.bin, root, env: commitEnv, start, message }) : null;
      if (later) {
        lines.push(stagedLaterLine(later.stagedLater));
        report.commit = later.c.committed
          ? { committed: true, sha: later.c.sha, tree: start?.tree, stagedDuringRun: later.stagedLater, ...(later.c.combinedWith.length ? { combinedWith: later.c.combinedWith } : {}) }
          : { committed: false, error: later.c.error, stagedDuringRun: later.stagedLater };
      } else report.commit = await commitStaged({ bin: git.bin, scoped: git.scoped, root, message, allTracked: commit.allTracked, env: commitEnv });
      if (report.commit.committed && partial) report.commit.partial = partial;
      if (report.commit.committed) {
        lines.push(`committed ${report.commit.sha}: ${commit.message.split(/\r?\n/)[0]}${checkpointNote}${partialNote}`);
        lines.push(...(await ticksOf()));
        after = afterCommit({ root, wiki, sha: report.commit.sha, message: commit.message });
        quickCommitted(root, report);
      } else {
        lines.push(`NOT committed: ${report.commit.error}`);
        exitCode = 1;
      }
    }
    if (wiki?.applies) {
      report.wiki = wiki;
      lines.push(...wikiCheckLines(wiki));
      const extra = { ...(partial ? { partial } : {}), ...quickExtra };
      recordGateChecks(root, { wiki, message: commit.message, outcome: !taken ? 'red' : report.commit.committed ? 'committed' : 'commit-failed', sha: report.commit.sha ?? null, gpu: report.gpuCheck?.status ?? null, extra: Object.keys(extra).length ? extra : null });
    }
    if (after) {
      if (after.logged.length) report.commit.logged = after.logged;
      if (after.progress) report.progress = after.progress;
      lines.push(...after.lines);
    }
  }
  // the wave this commit closes (pixelriver wave keep): kept with its sha, or the attempt recorded; the staged gate too
  if (commit && wave) lines.push(...waveGateLines(root, wave, report));
  // a green run makes what it tested playable for the owner (Play latest, play-versions.mts), built in the background
  // (ctx.deps.versions is the tests' seam: the spawn of that build)
  const versionDeps = ctx.deps?.versions;
  if (report.ok && !noJobReason(env, { injected: Boolean(versionDeps) })) {
    const sha = report.commit?.committed && typeof report.commit.sha === 'string' ? report.commit.sha : null;
    const made = recordVersions(root, { ok: true, committed: sha, message: sha ? commit?.message ?? null : null, staged: Boolean(gateMode), changedDuringRun: report.changedDuringRun ?? [], outside: Boolean(asked.url) }, { env });
    if (made.length) {
      startVersionJob(root, { env, ...(versionDeps?.spawn ? { spawn: versionDeps.spawn } : {}) });
      lines.push(`Play latest: ${made.map(versionLabel).join(', ')} recorded; it is built in the background, and the owner can play it from Home.`);
    }
  }
  // a quick run: its line first and last, why each scenario ran and what is owed under it
  if (report.quick) {
    const owed = report.owed ?? null;
    const head = quickHead(report.quick, report, owed);
    const snapshot = gate && !gate.fellBack ? gate.staged.snap : null;
    return { data: report, text: [head, ...quickDetail(report.quick, report, owed, { snapshot }), ...lines, head].join('\n'), exitCode };
  }
  // the counts, and with --commit the committed / NOT committed line, first; in a big run last too
  const said = commit ? lines.find((l) => /^(?:NOT )?committed\b/.test(l)) : null;
  const outcome = [verdictLine(report), ...(said ? [said.split(/\r?\n/)[0]] : [])];
  return { data: report, text: [...outcome, ...lines, ...(big ? outcome : [])].join('\n'), exitCode };
}
