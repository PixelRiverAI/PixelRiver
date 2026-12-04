// `pixelriver review packet [--round N] [--since <ref>] [--paths a,b] [--minutes N] [--max-agents N] [--recheck]`
// `pixelriver review log [--round N] [--from <file>] [--check] [--mode workflow|subagents|single] [--agents N] [--fallback "<why>"]` (with
//   any of the three, a --mode or --fallback left out comes from pixelriver/project.json orchestration when it says it,
//   never a recorded workflow beside a --fallback; one refusal names every flag still missing)
// `pixelriver review log --fixed <id> (--regression <kind:ref> | --scenario <name> [--refuted-real] | --unscriptable "<why>" --evidence <file:line> | --not-a-defect "<evidence>")`
// `pixelriver review fix <id> (--regression <kind:ref> | --scenario <name> | --unscriptable "<why>" --evidence <file:line> | --not-a-defect "<evidence>") [--refuted-real]`
// `pixelriver review status`
import { existsSync } from 'node:fs';
import path from 'node:path';
import { isRecord } from '../guards.mts';
import { usage } from '../output.mts';
import { findProjectRoot, PROJECT_FILE, readProject } from '../project.mts';
import { ORCHESTRATION_MODES } from '../review-workflow.mts';
import { formatFixed, formatLog, formatPacket, formatStatus, logReview, markFixed, MAX_AGENTS, MAX_ROUND, MIN_AGENTS, reviewPacket, reviewStatus } from '../review.mts';
import type { CommandContext } from './index.mts';

/** `pixelriver review` flags that never take a value (kept in step with the registry). */
export const REVIEW_BOOLEANS = Object.freeze(['recheck', 'refuted-real', 'check']);

const str = (flags: CommandContext['flags'], k: string) => (flags[k] === undefined || flags[k] === false ? undefined : flags[k] === true ? usage(`--${k} needs a value`) : String(flags[k]));

function intFlag(flags: CommandContext['flags'], k: string, min: number, max: number, why?: string) {
  const raw = str(flags, k);
  if (raw === undefined) return null;
  const n = Number(raw);
  if (!/^\d+$/.test(raw.trim()) || !Number.isInteger(n) || n < min || n > max) usage(`--${k} must be an integer from ${min} to ${max}${why ? ` (${why})` : ''}`);
  return n;
}

/** The orchestration flags a command was given (null for one left out, and for an empty --fallback). */
export type OrchestrationGiven = { mode: string | null; agents: number | null; fallback: string | null };

/**
 * The --mode and --fallback a command was not given, from pixelriver/project.json `orchestration`: --mode from
 * `orchestration.mode` (workflow, subagents or single, the build's recorded way to fan out; auto says nothing), and for
 * subagents or single as that record names it, --fallback from it (the record is why not a workflow). A recorded
 * workflow gives no --mode when --fallback was given: --fallback says why it was not a workflow (the host that could not
 * run the build's workflow), so the refusal asks for --mode subagents|single. `given` always wins; `taken` names each
 * flag taken, for the output. `root` holds pixelriver/project.json.
 */
export function projectOrchestration(root: string, given: OrchestrationGiven): { mode: string | null; fallback: string | null; taken: string[] } {
  const o = readProject(root).orchestration;
  const named = isRecord(o) && typeof o.mode === 'string' && ORCHESTRATION_MODES.includes(o.mode) ? o.mode : null;
  const recorded = named === 'workflow' && given.fallback !== null ? null : named;
  const by = isRecord(o) && typeof o.by === 'string' && o.by.trim() ? `, chosen by ${o.by.trim().slice(0, 40)}` : '';
  const taken: string[] = [];
  const mode = given.mode ?? recorded;
  if (given.mode === null && recorded) taken.push(`--mode ${recorded} (pixelriver/project.json orchestration.mode)`);
  let fallback = given.fallback;
  if (fallback === null && mode !== null && mode !== 'workflow' && mode === recorded) {
    fallback = `orchestration.mode ${recorded} in pixelriver/project.json${by}`;
    taken.push(`--fallback "${fallback}"`);
  }
  return { mode, fallback, taken };
}

/**
 * The orchestration a command records, or a refusal (exit 2) that names every flag still missing at once, never one
 * per call: --mode, --agents (single is 1) and, for anything but a workflow, --fallback. A --fallback given says why it
 * was not a workflow, so a missing --mode is then subagents or single. `command` is named when --mode is missing, `what`
 * is what ran ("review", "critic round"), `from` where a --mode not given came from.
 */
export function orchestrationOf(command: string, what: string, { mode, agents, fallback, from }: OrchestrationGiven & { from: string | null }): { mode: string; agents: number; fallback: string | null } {
  const n = agents ?? (mode === 'single' ? 1 : null);
  const need: string[] = [];
  if (mode === null) need.push(fallback === null ? `--mode ${ORCHESTRATION_MODES.join('|')}: how the ${what} ran` : `--mode ${ORCHESTRATION_MODES.filter((m) => m !== 'workflow').join('|')}: how the ${what} ran (--fallback says why not a workflow)`);
  if (n === null && mode !== 'single') need.push(`--agents <n>: how many agents ran${mode === 'workflow' ? " (a workflow's result says it as orchestration.agents)" : mode === null ? ` (not with single, which is 1${fallback === null ? "; a workflow's result says it as orchestration.agents" : ''})` : ''}`);
  if (fallback === null && mode !== 'workflow') need.push(`--fallback "<why not a workflow>"${mode === null ? ' with subagents or single' : ''} (e.g. "workflows not opted in", "no workflow tool on this host")`);
  if (mode === null || n === null || need.length) usage(`${mode === null ? command : `--mode ${mode}${from ? ` (${from})` : ''}`} needs ${need.join('; ')}`);
  if (mode === 'single' && n !== 1) usage(`--mode single is 1 agent (got --agents ${n}): drop --agents, or use --mode subagents --agents ${n}`);
  return { mode, agents: n, fallback };
}

/** The orchestration flags `review log` reads. */
const ORCHESTRATION_FLAGS = Object.freeze(['mode', 'agents', 'fallback']);

/**
 * --mode/--agents/--fallback: how the review ran, when the root ran it (a workflow records it itself), and `taken`, the
 * flags that came from the game's records. `orchestration` is null when none of the three is given: the result's own
 * record stands. With any of them, a --mode or --fallback left out comes from pixelriver/project.json orchestration when
 * it says it (review lenses and skeptics fan out the build's recorded way); --agents always comes from the flag, as no
 * record counts a review's agents (single is 1).
 */
function orchestrationFlags(flags: CommandContext['flags'], cwd: string) {
  const raw = { mode: str(flags, 'mode'), agents: str(flags, 'agents'), fallback: str(flags, 'fallback') };
  if (raw.mode === undefined && raw.agents === undefined && raw.fallback === undefined) return { orchestration: null, taken: [] };
  if (raw.mode !== undefined && !ORCHESTRATION_MODES.includes(raw.mode)) usage(`--mode must be ${ORCHESTRATION_MODES.join(', ')} (got "${raw.mode}")`);
  const given: OrchestrationGiven = { mode: raw.mode ?? null, agents: intFlag(flags, 'agents', 1, 1000, 'how many agents ran'), fallback: raw.fallback?.trim() || null };
  const root = findProjectRoot(cwd);
  const unset = given.mode === null || (given.fallback === null && given.mode !== 'workflow');
  const d = unset && existsSync(path.join(root, PROJECT_FILE)) ? projectOrchestration(root, given) : { mode: given.mode, fallback: given.fallback, taken: [] };
  const o = orchestrationOf('pixelriver review log', 'review', { mode: d.mode, agents: given.agents, fallback: d.fallback, from: given.mode === null && d.mode !== null ? 'from pixelriver/project.json orchestration.mode' : null });
  return { orchestration: { mode: o.mode, agents: o.agents, fallbackReason: o.fallback }, taken: d.taken };
}

/** @param ctx */
export async function run({ argv, flags, cwd, env }: CommandContext & { env?: Record<string, string | undefined> }) {
  const [sub, ...extra] = argv;
  if (!['packet', 'log', 'fix', 'status'].includes(sub)) usage(`pixelriver review needs a subcommand: packet, log, fix or status${sub ? ` (got "${sub}")` : ''}`);
  // `pixelriver review fix <id>`: the finding's id comes first (or --fixed <id>)
  const fixId = sub === 'fix' ? extra.shift() : undefined;
  if (extra.length) usage(`Unexpected argument${extra.length === 1 ? '' : 's'}: ${extra.join(' ')}`);
  const round = intFlag(flags, 'round', 1, MAX_ROUND);
  const env2 = env ?? process.env;

  if (sub === 'packet') {
    const minutes = intFlag(flags, 'minutes', 2, 120, 'the whole review\'s time box') ?? undefined;
    const maxAgents = intFlag(flags, 'max-agents', MIN_AGENTS, MAX_AGENTS, 'agents in one review run; the default 9 keeps it under 10');
    const pathsRaw = str(flags, 'paths');
    const paths = pathsRaw === undefined ? null : pathsRaw.split(',').map((s) => s.trim()).filter(Boolean);
    if (paths && (!paths.length || paths.some((p) => p.startsWith('-') || p.includes('..')))) usage('--paths takes project-relative folders or files, comma-separated (e.g. src,index.html)');
    const since = str(flags, 'since');
    if (since !== undefined && since.startsWith('-')) usage('--since takes a commit (a sha, a tag or a branch)');
    const p = reviewPacket({ cwd, round, since: since ?? null, paths, recheck: flags.recheck === true, ...(minutes !== undefined ? { minutes } : {}), maxAgents, env: env2 });
    return { data: p, text: formatPacket(p, cwd) };
  }

  if (sub === 'log' || sub === 'fix') {
    const fixedId = fixId ?? str(flags, 'fixed');
    const regression = str(flags, 'regression');
    const scenario = str(flags, 'scenario');
    const unscriptable = str(flags, 'unscriptable');
    const evidence = str(flags, 'evidence');
    const notADefect = str(flags, 'not-a-defect');
    const ways = [regression, scenario, unscriptable, notADefect].filter((x) => x !== undefined).length;
    if (sub === 'fix' && fixedId === undefined) usage('pixelriver review fix needs the id of the finding: pixelriver review fix <id> --regression <kind:ref> (the ID column of the review on tech/verification.md)');
    if (flags['refuted-real'] === true && fixedId === undefined) usage('--refuted-real goes with --fixed <id> --scenario <name>: a refuted finding that play proved real');
    if (evidence !== undefined && unscriptable === undefined) usage('--evidence goes with --fixed <id> --unscriptable "<why>": the line of the fix');
    if (fixedId !== undefined || ways) {
      if (fixedId === undefined) usage('--regression, --scenario, --unscriptable and --not-a-defect go with --fixed <id>: pixelriver review fix <id> --regression <kind:ref> (or pixelriver review log --round N --fixed <id> --scenario <name>)');
      if (!ways) usage('--fixed <id> needs its regression: --regression <kind:ref> (scenario:<name>, unit:<test file>[#<name>], browser:<script>, boot:<script>, device:<check>, owner:<area>) or --scenario <name>, one that fails without the fix; when nothing can drive the fix: --unscriptable "<why>" --evidence <file:line>; when measurement disproved it: --not-a-defect "<measured evidence>"');
      if (ways > 1) usage('--fixed <id> takes one of --regression, --scenario, --unscriptable or --not-a-defect');
      if (flags.mode !== undefined) usage('--mode records how a review ran: log the review with it, not a fix');
      const r = markFixed({ cwd, round, id: fixedId, scenario: scenario ?? null, regression: regression ?? null, unscriptable: unscriptable ?? null, evidence: evidence ?? null, notADefect: notADefect ?? null, refutedReal: flags['refuted-real'] === true });
      return { data: r, text: formatFixed(r) };
    }
    const drop = ORCHESTRATION_FLAGS.filter((k) => flags[k] !== undefined).map((k) => `--${k}`);
    if (flags.check === true && drop.length) usage(`--check only checks the shape and writes nothing: drop ${drop.length > 1 ? `${drop.slice(0, -1).join(', ')} and ${drop.at(-1)}` : drop[0]} (log the review without --check to record how it ran)`);
    const { orchestration, taken } = orchestrationFlags(flags, cwd);
    const r = logReview({ cwd, round, from: str(flags, 'from') ?? null, orchestration, check: flags.check === true });
    const lines = formatLog(r).split('\n');
    // the flags taken from the game's records, under the "ran as:" line they shaped
    if (r.ok && taken.length) lines.splice(lines.findIndex((l) => l.startsWith('ran as: ')) + 1, 0, `  from the game's records, as no flag gave them: ${taken.join(', ')}; give the flag to record otherwise`);
    return { data: r, text: lines.join('\n'), exitCode: r.ok ? 0 : 1 };
  }

  const s = reviewStatus({ cwd, env: env2 });
  return { data: s, text: formatStatus(s) };
}
