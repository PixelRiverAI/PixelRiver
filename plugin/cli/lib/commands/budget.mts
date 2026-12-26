// `pixelriver budget [show]`, `pixelriver budget suggest [--genre G] [--shape S] [--hours H] [--playtime M] [--polish]`,
// `pixelriver budget pause <minutes> [--reason R]`
import { findProjectRoot, readProject, setProject } from '../project.mts';
import { budgetFactsAt, status } from '../wiki.mts';
import { CAP_SPECS, GENRE_PLAYTIME, SHAPE_PLAYTIME, budgetLines, budgetReport, clockLine, fmtClock, fmtHours, hostLimitLines, suggestBudget } from '../budget.mts';
import { auditorOverrun } from '../lint-budget.mts';
import { count, fail, usage } from '../output.mts';
import { holdSince } from '../owner-hold.mts';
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
      ...capRows,
      'set one only for a time the owner named (budget.by=user, or brief when their request states it); without one, build with these rules:',
      '  pixelriver project set budget.hours=<h> budget.playtimeMinutes=<min> budget.by=user|brief',
      ...auditLines(root, proj),
      ...cost,
      ...hostLines,
    ];
    return { data: { root, budget: r }, text: lines.join('\n') };
  }
  const [budget, time, ...rest] = budgetLines(r);
  const lines = [
    time, budget, ...rest,
    ...auditLines(root, proj),
    ...cost,
    ...hostLines,
    'schedule (budget minutes from the start, paused time left out):',
    ...r.schedule.map((p) => `  ${p.id.padEnd(9)} by ${fmtClock(p.by)}  ${p.target}`),
    `phase caps for ${fmtHours(r.hours)} (minutes): ${r.phaseCaps.map((p) => `${p.phase} ${p.minutes}`).join(' · ')}`,
    'caps (PixelRiver derives them from the budget; the agent may override one with a logged reason: pixelriver project set budget.caps.<name>=<value>):',
    ...capRows,
  ];
  return { data: { root, budget: r }, text: lines.join('\n') };
}

/**
 * The style atlas's genre words (pixelriver styles show: its genres and every word of its "also" line) and the other
 * names pixelriver-new-game references/genre-content.md gives its rows, as the budget genre closest in
 * first-playthrough length, so a genre taken from either needs no second vocabulary. A word with no close budget genre
 * is generic. The words that are budget genres already (platformer, racing, sandbox) need no entry.
 */
export const STYLE_GENRE_BUDGET: Readonly<Record<string, string>> = Object.freeze({
  action: 'arena', adventure: 'top-down', arcade: 'arena', card: 'card', fighting: 'arena',
  horror: 'generic', metroidvania: 'platformer', mystery: 'story', party: 'generic', 'point-and-click': 'puzzle-adventure',
  puzzle: 'logic-puzzle', rhythm: 'generic', roguelike: 'roguelite', rpg: 'top-down', shooter: 'arena',
  simulation: 'cozy', strategy: 'generic', survival: 'generic', 'visual-novel': 'story',
  shmup: 'arena', 'run-and-gun': 'arena', 'beat-em-up': 'arena', 'twin-stick': 'arena', 'endless-runner': 'runner',
  'match-3': 'match3', deckbuilder: 'card', 'deck-builder': 'card', snake: 'arena', arenas: 'arena', 'shoot-em-up': 'arena',
  // the finer "also" words
  fps: 'arena', moba: 'arena', sports: 'arena', arpg: 'top-down', jrpg: 'top-down', crpg: 'top-down', stealth: 'top-down',
  'hidden-object': 'logic-puzzle', tactics: 'generic', rts: 'generic', narrative: 'story', sim: 'cozy',
  'life-sim': 'cozy', management: 'cozy', 'city-builder': 'cozy', farming: 'cozy', idle: 'generic',
  mmo: 'generic',
});

/**
 * The budget genre a --genre word names: itself, a style genre's closest, or generic for a word PixelRiver has no figures
 * for (`from`: the word as given; `known: false`: an unknown one). The words of a compound ("action-adventure",
 * "puzzle platformer") are tried too, the last first: it names what the game is.
 */
export function budgetGenre(word: string): { genre: string; from?: string; known?: false } {
  const of = (key: string) => (Object.hasOwn(GENRE_PLAYTIME, key) ? key : Object.hasOwn(STYLE_GENRE_BUDGET, key) ? STYLE_GENRE_BUDGET[key] : null);
  const key = word.trim().toLowerCase().replace(/['’]/g, '').replace(/[\s_/]+/g, '-');
  if (Object.hasOwn(GENRE_PLAYTIME, key)) return { genre: key };
  const hit = of(key) ?? key.split('-').reverse().map(of).find((g) => g !== null) ?? null;
  return hit ? { genre: hit, from: word } : { genre: 'generic', from: word, known: false };
}

/** The shape a --shape word names: "full", "full game" and "Full-Game" are full-game; null for one PixelRiver has no figures for. */
function budgetShape(word: string): string | null {
  const key = word.trim().toLowerCase().replace(/[\s_]+/g, '-');
  const shape = key === 'full' ? 'full-game' : key;
  return Object.hasOwn(SHAPE_PLAYTIME, shape) ? shape : null;
}

/**
 * What to build for the interview, from the genre and shape, and the budget when the owner named a time (--hours). With
 * no time named it proposes none.
 */
function suggest({ argv, flags }: Pick<CommandContext, 'argv' | 'flags'>) {
  if (argv.length) usage('pixelriver budget suggest takes flags only: [--genre G] [--shape S] [--hours H] [--playtime M] [--polish]');
  if (flags.polish !== undefined && typeof flags.polish !== 'boolean') usage('--polish takes no value: the user asked for a polished result');
  const word = (name: string) => {
    const v = flags[name];
    if (v === undefined) return undefined;
    if (typeof v !== 'string' || !v.trim()) usage(`--${name} needs a word`);
    return v;
  };
  const genreWord = word('genre');
  const genre = genreWord === undefined ? null : budgetGenre(genreWord);
  const shapeWord = word('shape');
  const shape = shapeWord === undefined ? undefined : budgetShape(shapeWord);
  if (shape === null) usage(`--shape must be one of ${Object.keys(SHAPE_PLAYTIME).join(', ')}`);
  const number = (name: string) => {
    const v = flags[name];
    if (v === undefined) return undefined;
    const n = Number(v);
    if (typeof v !== 'string' || !Number.isFinite(n) || n <= 0) usage(`--${name} must be a number above 0`);
    return n;
  };
  const suggested = suggestBudget({ genre: genre?.genre, shape, hours: number('hours'), playtime: number('playtime') });
  const s = genre?.from ? { ...suggested, genreFrom: genre.from } : suggested;
  const play = s.playtimeMinutes === null ? '' : `${s.playtimeMinutes}-min first playthrough, `;
  const lines = [
    s.hours === null ? `suggested: no time budget (${play}content: ${s.contentTier}; ${s.shape}, ${s.genre})` : `suggested: ${fmtHours(s.hours)} build, ${play}content: ${s.contentTier} (${s.shape}, ${s.genre})`,
    ...(genre?.known === false ? [`note: PixelRiver has no figures for the genre "${genre.from}": handled as generic; take its content from the game's own references`] : genre?.from ? [`genre: ${genre.from} is read as the ${genre.genre} budget genre`] : []),
    ...(flags.polish === true ? ['polish: it sets no hours; it means more passes of play, look and fix before done'] : []),
    ...s.why.map((w) => `why: ${w}`),
    ...(s.command ? ['This estimate changes nothing. Keep any limit the owner already set.', `set it: ${s.command} (budget.by=brief when their request states the time)`, 'record it on design/scope.md ## Target playtime'] : []),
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
 * @param opts `minutes` as typed; `held`: the owner's pause stands (owner-hold.mts), so the minutes get an entry with or
 *   without a reason: only an entry says which of that pause's time is out of the clock already (budget.mts holdMinutes)
 */
export function pausePlan(p: Record<string, any>, { minutes, until = null, reason: given = null, held = false, now = new Date() }: { minutes?: string; until?: string | null; reason?: string | null; held?: boolean; now?: Date }): { before: number; total: number; delta: number; sets: string[] } {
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
  const reason = given ?? (held ? 'with no reason recorded' : null);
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
        plan = pausePlan(p, { minutes: argv[0], until, reason, held: holdSince(root) !== null });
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
