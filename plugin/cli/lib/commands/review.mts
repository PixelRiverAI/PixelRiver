// `pixelriver review packet [--round N] [--since <ref>] [--paths a,b] [--minutes N] [--max-agents N] [--recheck]`
// `pixelriver review log [--round N] [--from <file>] [--check] [--mode workflow|subagents|single --agents N --fallback "<why>"]`
// `pixelriver review log --fixed <id> (--regression <kind:ref> | --scenario <name> [--refuted-real] | --unscriptable "<why>" --evidence <file:line> | --not-a-defect "<evidence>")`
// `pixelriver review fix <id> (--regression <kind:ref> | --scenario <name> | --unscriptable "<why>" --evidence <file:line> | --not-a-defect "<evidence>") [--refuted-real]`
// `pixelriver review status`
import { usage } from '../output.mts';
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

/** --mode/--agents/--fallback: how the review ran, when the root ran it (a workflow records it itself). */
function orchestrationFlags(flags: CommandContext['flags']) {
  const mode = str(flags, 'mode');
  const agentsRaw = str(flags, 'agents');
  const fallback = str(flags, 'fallback');
  if (mode === undefined) {
    if (agentsRaw !== undefined || fallback !== undefined) usage('--agents and --fallback go with --mode workflow|subagents|single: how the review ran');
    return null;
  }
  if (!ORCHESTRATION_MODES.includes(mode)) usage(`--mode must be ${ORCHESTRATION_MODES.join(', ')} (got "${mode}")`);
  const agents = intFlag(flags, 'agents', 1, 1000, 'how many agents ran') ?? (mode === 'single' ? 1 : usage(`--mode ${mode} needs --agents <n>: how many agents ran`));
  if (mode !== 'workflow' && !fallback?.trim()) usage(`--mode ${mode} needs --fallback "<why not a workflow>" (e.g. "workflows not opted in", "no workflow tool on this host")`);
  return { mode, agents, fallbackReason: fallback?.trim() || null };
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
    if (flags.check === true && flags.mode !== undefined) usage('--check only checks the shape and writes nothing: drop --mode (log the review without --check to record how it ran)');
    const r = logReview({ cwd, round, from: str(flags, 'from') ?? null, orchestration: orchestrationFlags(flags), check: flags.check === true });
    return { data: r, text: formatLog(r), exitCode: r.ok ? 0 : 1 };
  }

  const s = reviewStatus({ cwd, env: env2 });
  return { data: s, text: formatStatus(s) };
}
