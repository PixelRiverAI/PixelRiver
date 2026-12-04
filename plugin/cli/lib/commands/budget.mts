// `pixelriver budget [show]`, `pixelriver budget suggest [--genre G] [--shape S] [--hours H] [--playtime M] [--polish]`,
// `pixelriver budget pause <minutes> [--reason R]`
import { findProjectRoot, readProject, setProject } from '../project.mts';
import { budgetFactsAt, status } from '../wiki.mts';
import { CAP_SPECS, GENRE_PLAYTIME, OPEN_CAPS, SHAPE_BUDGETS, budgetLines, budgetReport, clockLine, earlyFinishRule, fmtClock, fmtHours, hostLimitLines, lastRoundWindow, suggestBudget } from '../budget.mts';
import { auditorOverrun } from '../lint-budget.mts';
import { count, fail, usage } from '../output.mts';
import { isIsoDateTime, isoDateTime } from '../dates.mts';
import type { CommandContext, CommandResult } from './index.mts';

const SUBCOMMANDS: Readonly<Record<string, (ctx: CommandContext) => CommandResult | Promise<CommandResult>>> = { show, suggest, pause };

/** @param ctx */
export async function run(ctx: CommandContext) {
  const [sub = 'show', ...rest] = ctx.argv;
  const fn = Object.hasOwn(SUBCOMMANDS, sub) ? SUBCOMMANDS[sub] : null;
  if (!fn) usage(`Unknown subcommand "budget ${sub}" (expected: ${Object.keys(SUBCOMMANDS).join(', ')})`);
  return fn({ ...ctx, argv: rest });
}

function project(cwd: string) {
  const root = findProjectRoot(cwd);
  try {
    return { root, project: readProject(root) };
  } catch (err) {
    return fail((err as Error).message, 1); // readProject (project.mts) throws an Error for a missing or unreadable project.json
  }
}

/**
 * The host profile (host.mts detectHost), or null when this PixelRiver has none or it fails: the Copilot limit lines need it.
 */
async function hostProfile(): Promise<Record<string, any> | null> {
  try {
    const mod = await import('../host.mts');
    return typeof mod.detectHost === 'function' ? mod.detectHost() : null;
  } catch {
    return null;
  }
}

/** "warning: the done audit ran 6 auditors at once (…)" when the agent ledger or the audit record shows more than `auditors`. */
function auditLines(root: string, proj: ReturnType<typeof readProject>) {
  try {
    const o = auditorOverrun(root, proj);
    return o ? [`warning: the done audit ran ${o.count} auditors at once (${o.source}); the cap is ${o.cap} (auditors): one fresh auditor in its box, behaviour checks first (pixelriver-build references/done-audit.md)`] : [];
  } catch {
    return [];
  }
}

/**
 * "Claude Code cost: this build has used about $X at API list price, ..." when the status line recorded session costs
 * (wiki-records.mts costText, loaded only here); nothing otherwise.
 */
async function costLines(root: string) {
  const { costText } = await import('../wiki-records.mts');
  const cost = costText(root);
  return cost ? [`Claude Code cost: ${cost}`] : [];
}

/** The budget, its clock, the schedule, the phase caps and every derived cap (or the open-ended rules with none). */
async function show({ cwd, argv }: Pick<CommandContext, 'cwd' | 'argv'>) {
  if (argv.length) usage('pixelriver budget show takes no arguments');
  const { root, project: proj } = project(cwd);
  let s;
  try {
    s = status(root);
  } catch (err) {
    fail((err as Error).message, 1); // status (wiki.mts) throws an Error for a wiki or project it cannot read
  }
  const r = s.budget;
  const hostLines = hostLimitLines(r.caps, await hostProfile());
  const cost = await costLines(root);
  const capRows = Object.entries(CAP_SPECS).map(([name, spec]) => `  ${name} = ${r.caps[name] ?? '-'}: ${spec.what}${r.caps.overridden.includes(name) ? ' (overridden)' : ''}`);
  if (!r.set) {
    const lines = [
      'no time budget set: the open-ended rules apply (no clock, no schedule):',
      ...Object.keys(CAP_SPECS).map((name) => `  ${name} = ${OPEN_CAPS[name] ?? '-'}: ${CAP_SPECS[name].what}`),
      'set one (the interview asks; hands-off, take it from the brief or "pixelriver budget suggest"):',
      '  pixelriver project set budget.hours=<h> budget.playtimeMinutes=<min> budget.by=user|brief|agent',
      ...auditLines(root, proj),
      ...cost,
      ...hostLines,
    ];
    return { data: { root, budget: r }, text: lines.join('\n') };
  }
  // the schedule, with the last critic round's window (none due while the critic pass is waived) and the quality floor
  const rows = r.schedule.map((p) => ({ at: p.by, line: `  ${p.id.padEnd(9)} by ${fmtClock(p.by)}  ${p.target}` }));
  const win = lastRoundWindow(r.caps, r.clock);
  if (r.caps.criticMaxRounds >= 2 && win && !r.floor.exception.waived) {
    rows.push({ at: win.from, line: `  ${`round ${r.caps.criticMaxRounds}`.padEnd(9)} from ${fmtClock(win.from)}  the last critic round, started by ${fmtClock(win.by)} (budget.caps.lastRoundAt; a round needs ${r.caps.criticRoundMinLeft} min left: criticRoundMinLeft), so it rates the shipped game; earlier rounds as soon as they fit` });
  }
  const floorSet = r.floor.overridden ? `, set: the default is ${fmtClock(r.floor.defaultAt)}` : '';
  rows.push({ at: r.floor.at, line: `  ${'floor'.padEnd(9)} at ${fmtClock(r.floor.at)}  the quality floor (budget.floorAt${floorSet}): Finishing from here, earlier only when ${earlyFinishRule(r.floor.exception.bar)} (pixelriver project set stage=finishing refuses it before)` });
  const lines = [
    ...budgetLines(r),
    ...auditLines(root, proj),
    ...cost,
    ...hostLines,
    'schedule (budget minutes from the start, paused time left out):',
    ...rows.sort((a, b) => a.at - b.at).map((row) => row.line),
    `phase caps for ${fmtHours(r.hours)} (minutes): ${r.phaseCaps.map((p) => `${p.phase} ${p.minutes}`).join(' · ')}`,
    'caps (PixelRiver derives them from the budget; the agent may override one with a logged reason: pixelriver project set budget.caps.<name>=<value>; moving the quality window earlier, budget.floorAt below its default (70%), budget.caps.lastRoundAt below 60% of the budget or budget.caps.criticRoundMinLeft raised past its default, takes --user-approved "<the user\'s words>"):',
    ...capRows,
  ];
  return { data: { root, budget: r }, text: lines.join('\n') };
}

/**
 * The style atlas's genre words (pixelriver styles show: its genres and every word of its "also" line) as the budget
 * genre closest in first-playthrough length, so a genre taken from a style needs no second vocabulary. A word with no
 * close budget genre is generic. The atlas words that are budget genres already (platformer, racing, roguelite,
 * tower-defense) need no entry.
 */
export const STYLE_GENRE_BUDGET: Readonly<Record<string, string>> = Object.freeze({
  action: 'arena', adventure: 'top-down', arcade: 'arena', card: 'card', exploration: 'top-down', fighting: 'arena',
  horror: 'generic', metroidvania: 'platformer', mystery: 'generic', party: 'generic', 'point-and-click': 'generic',
  puzzle: 'logic-puzzle', rhythm: 'generic', roguelike: 'roguelite', rpg: 'top-down', sandbox: 'generic', shooter: 'arena',
  simulation: 'generic', strategy: 'generic', survival: 'generic', 'visual-novel': 'generic',
  shmup: 'arena', 'run-and-gun': 'arena', 'beat-em-up': 'arena', 'twin-stick': 'arena', 'endless-runner': 'runner',
  'match-3': 'match3', deckbuilder: 'card',
  // the finer "also" words
  fps: 'arena', moba: 'arena', sports: 'arena', arpg: 'top-down', jrpg: 'top-down', crpg: 'top-down', stealth: 'top-down',
  'hidden-object': 'logic-puzzle', tactics: 'generic', rts: 'generic', narrative: 'generic', sim: 'generic',
  'life-sim': 'generic', management: 'generic', 'city-builder': 'generic', farming: 'generic', idle: 'generic',
  mmo: 'generic',
});

/** The budget genre a --genre word names: itself, or a style genre's closest (`from`: the word as given). */
export function budgetGenre(word: string): { genre: string; from?: string } | null {
  if (Object.hasOwn(GENRE_PLAYTIME, word)) return { genre: word };
  const key = word.trim().toLowerCase().replace(/\s+/g, '-');
  if (Object.hasOwn(GENRE_PLAYTIME, key)) return { genre: key };
  return Object.hasOwn(STYLE_GENRE_BUDGET, key) ? { genre: STYLE_GENRE_BUDGET[key], from: word } : null;
}

/** A budget for the interview when the user or brief leaves it open: from the genre and shape, or the numbers given. */
function suggest({ argv, flags }: Pick<CommandContext, 'argv' | 'flags'>) {
  if (argv.length) usage('pixelriver budget suggest takes flags only: [--genre G] [--shape S] [--hours H] [--playtime M] [--polish]');
  if (flags.polish !== undefined && typeof flags.polish !== 'boolean') usage('--polish takes no value: the user asked for a polished result and named no hours');
  const pick = (name: string, allowed: readonly string[]) => {
    const v = flags[name];
    if (v === undefined) return undefined;
    if (typeof v !== 'string' || !allowed.includes(v)) usage(`--${name} must be one of ${allowed.join(', ')}`);
    return v;
  };
  let styleGenre: { genre: string; from?: string } | null = null;
  if (flags.genre !== undefined) {
    styleGenre = typeof flags.genre === 'string' ? budgetGenre(flags.genre) : null;
    if (!styleGenre) usage(`--genre must be one of ${Object.keys(GENRE_PLAYTIME).join(', ')}, or a style's genre as pixelriver styles show gives it (such as Shooter, Arcade, Puzzle: read as the closest of those)`);
  }
  const number = (name: string) => {
    const v = flags[name];
    if (v === undefined) return undefined;
    const n = Number(v);
    if (typeof v !== 'string' || !Number.isFinite(n) || n <= 0) usage(`--${name} must be a number above 0`);
    return n;
  };
  const suggested = suggestBudget({ genre: styleGenre?.genre, shape: pick('shape', Object.keys(SHAPE_BUDGETS)), hours: number('hours'), playtime: number('playtime'), polish: flags.polish === true });
  const s = styleGenre?.from ? { ...suggested, genreFrom: styleGenre.from } : suggested;
  const lines = [
    `suggested: ${fmtHours(s.hours)} build, ${s.playtimeMinutes}-min first playthrough (content: ${s.contentTier}; ${s.shape}, ${s.genre})`,
    ...(styleGenre?.from ? [`genre: ${styleGenre.from} (a style's genre) is read as the ${styleGenre.genre} budget genre`] : []),
    ...s.why.map((w) => `why: ${w}`),
    `set it: ${s.command}`,
    'record it on design/scope.md ## Target playtime (and as an assumption when you chose it)',
  ];
  return { data: s, text: lines.join('\n') };
}

/** How help, usage and hints describe --reason. */
const REASON_HELP = 'usage-window: a usage-limit window; or a few words of your own';

/** "usage window", "Usage-Limit" → usage-window; other text as it is (one line). */
export function pauseReason(text: unknown) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (/^usage[- ]?(?:window|limit)s?(?:[- ]halt)?$/i.test(t)) return 'usage-window';
  return t.slice(0, 200);
}

/**
 * What one `pixelriver budget pause` changes, worked out from the project as it is now: the paused minutes before and
 * after, the minutes it adds (`delta`, negative when `--until` takes some back) and the `budget.*` assignments for
 * setProject. Throws the command's own refusals (fail, usage): no budget set, a value that is no number or time, an
 * `--until` before the budget's own deadline, more paused minutes than have passed since the start.
 * @param p the project
 * @param opts `minutes` as typed
 */
export function pausePlan(p: Record<string, any>, { minutes, until = null, reason = null, now = new Date() }: { minutes?: string; until?: string | null; reason?: string | null; now?: Date }): { before: number; total: number; delta: number; sets: string[] } {
  const report = budgetReport(p);
  if (!report.set) fail('no time budget is set (pixelriver project set budget.hours=<h>): nothing to pause', 1);
  const before = Number(p.budget.pausedMinutes) || 0;
  const startMs = Date.parse(p.budget.startedAt ?? '');
  let total;
  if (until) {
    // an offset is required: a time without one would be read in this machine's time zone
    const untilMs = isIsoDateTime(until) ? Date.parse(until) : NaN;
    if (!Number.isFinite(untilMs)) usage(`--until must be an ISO time with an offset, e.g. 2026-10-18T22:30:00Z (got "${until}")`);
    if (!Number.isFinite(startMs)) fail('the budget has no start time (pixelriver project set budget.startedAt=<ISO time>): --until cannot be counted from it', 1);
    total = Math.round(((untilMs - startMs) / 60000 - report.clock.total) * 100) / 100;
    if (total < 0) fail(`--until ${until} is earlier than the budget's own deadline without pauses (${report.hours} h from ${p.budget.startedAt}): nothing to leave out`, 2);
  } else {
    const add = Number(minutes);
    if (!Number.isFinite(add) || add <= 0) usage(`budget pause takes the halted minutes, a number above 0 (got "${minutes}")`);
    total = Math.round((before + add) * 100) / 100;
  }
  if (Number.isFinite(startMs)) {
    const since = Math.floor((now.getTime() - startMs) / 60000);
    if (total > since) fail(`budget pause: ${count(total, 'paused minute')} in all is more than the ${since} min since the budget started (${p.budget.startedAt}): a halt cannot be longer than the build so far; give the minutes the build actually stood still`, 2);
  }
  const delta = Math.round((total - before) * 100) / 100;
  const sets = [`budget.pausedMinutes=${total}`];
  // the reason goes with the minutes this pause added (a pause --until that lowers them records none)
  if (reason && delta > 0) {
    const had = Array.isArray(p.budget.pauses) ? p.budget.pauses : [];
    sets.push(`budget.pauses=${JSON.stringify([...had, { minutes: delta, reason, at: isoDateTime(now) }])}`);
  }
  return { before, total, delta, sets };
}

/**
 * Leave a halt (a usage limit) out of the clock: adds the minutes to budget.pausedMinutes, or, with `--until <ISO
 * time>` (an adjusted deadline you were given), sets them so the deadline is that time. Never more paused
 * minutes than have passed since budget.startedAt: a wrong figure would quietly lift the budget's limits. `--reason`
 * (usage-window or other words) also records the minutes added with their reason in budget.pauses, so
 * the final note reports the pauses by reason. The new values are worked out (pausePlan) from the project read under
 * the project lock, inside setProject: of two pauses at once, the second adds to what the first wrote.
 */
function pause({ cwd, argv, flags = {} }: Pick<CommandContext, 'cwd' | 'argv'> & { flags?: CommandContext['flags'] }) {
  const until = typeof flags.until === 'string' ? flags.until : flags.until === true ? usage('--until needs the new deadline, an ISO time such as 2026-10-18T22:30:00Z') : null;
  if (flags.reason !== undefined && (typeof flags.reason !== 'string' || !flags.reason.trim())) usage(`--reason needs the reason (${REASON_HELP}), e.g. --reason usage-window`);
  const reason = flags.reason === undefined ? null : pauseReason(flags.reason);
  if (until ? argv.length !== 0 : argv.length !== 1) usage(`Usage: pixelriver budget pause <minutes> [--reason usage-window|<words>] (the minutes the build was halted, e.g. by a usage limit; ${REASON_HELP}), or pixelriver budget pause --until <ISO deadline> [--reason …]`);
  const root = findProjectRoot(cwd);
  let plan = null as ReturnType<typeof pausePlan> | null; // set inside setProject's callback, which the checker does not follow
  let refused: unknown = null; // pausePlan's own refusal, which keeps its exit code
  let result;
  try {
    // --until: a deadline the user or host gave, which may take paused minutes back (project set alone needs their words)
    result = setProject(root, (p) => {
      try {
        plan = pausePlan(p, { minutes: argv[0], until, reason });
      } catch (err) {
        refused = err;
        throw err;
      }
      return plan.sets;
    }, { pausesMayDrop: Boolean(until) });
  } catch (err) {
    if (err === refused) throw err;
    // with no plan the project was never read (no project.json, not valid JSON, the lock held): a failure; with one,
    // setProject refused the values
    fail((err as Error).message, plan ? 2 : 1); // setProject (project.mts) throws an Error: no project, a held lock, refused values
  }
  // setProject returned, so it ran the callback that set plan (project.mts:351 calls a function given; its throw is caught above)
  const { before, total, delta } = plan!;
  let facts = {};
  try {
    facts = budgetFactsAt(root, result.project);
  } catch {
    facts = {}; // an unreadable wiki: the clock alone
  }
  const r = budgetReport(result.project, { ...facts });
  const why = reason && delta > 0 ? `: ${reason}` : '';
  // no reason: the final note counts the minutes as paused with no reason recorded
  const hint = !reason && delta > 0 ? `\nno reason recorded: the final note lists these minutes as paused with no reason; next time add --reason usage-window|<words> (${REASON_HELP})` : '';
  return { data: { root, pausedMinutes: total, ...(why ? { reason } : {}), budget: r }, text: `budget.pausedMinutes: ${before} -> ${total} (${delta >= 0 ? '+' : ''}${delta} min left out of the clock${why}${until ? `; deadline ${r.clock?.deadline ?? until}` : ''})\n${clockLine(r)}${hint}` };
}
