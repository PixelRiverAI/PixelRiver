// The time budget: pixelriver/project.json `budget` (build hours, first-playthrough minutes and the clock) and the caps PixelRiver
// derives from it for the critic, the done audit, the fun pass, tuning and content. The hours are the owner's: a budget
// exists only when they (or their request) named a time. The agent may override a cap (`budget.caps.<name>`, with a
// logged reason); cutting a running clock short (fewer `budget.hours`, a cleared budget, an earlier `budget.startedAt`,
// fewer `budget.pausedMinutes`) takes the owner's own words (`--user-approved`), recorded in `budget.approvals`. Lint and
// `pixelriver status` read the result. No `budget.hours`: the open-ended rules (OPEN_CAPS), and no clock. Every time here is
// in budget minutes (elapsed less budget.pausedMinutes), so a pause moves the schedule.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import type { Dirent } from 'node:fs';
import path from 'node:path';
import { isIsoDateTime, isoDateTime } from './dates.mts';
import { field, isFiniteNumber, isInt, isRecord } from './guards.mts';
import { count } from './output.mts';
import { isDesktopGame } from './project-root.mts';

/** The settings `budget` may hold (`pixelriver project set budget.<key>=…` refuses any other). */
export const BUDGET_KEYS = Object.freeze(['hours', 'playtimeMinutes', 'startedAt', 'pausedMinutes', 'pauses', 'doneAt', 'by', 'caps', 'approvals']);
/** The records PixelRiver writes into `budget` (the user's words, quoted through --user-approved): never set by hand. */
export const RECORD_KEYS = Object.freeze(['approvals']);
/**
 * What an older PixelRiver kept in `budget` for its quality floor and last-round window (neither exists any more): read
 * over in a project that has them, never set again (retiredSetting).
 */
const RETIRED_KEYS = Object.freeze(['floorAt', 'forced']);
/** The retired cap of the last-round window, read over the same way. */
const RETIRED_CAP = 'lastRoundAt';
/** Most `budget.pauses` entries (`pixelriver budget pause --reason` adds one per pause). */
export const MAX_PAUSES = 500;
/** Most `budget.approvals` entries. */
const MAX_RECORDS = 100;
/** The pause reason `pixelriver project set` records for the time a game stood at done before it was reopened. */
export const IDLE_AFTER_DONE = 'idle after done';
/** The clock settings only the user cuts short while the clock runs: fewer hours, an earlier start, fewer paused minutes. */
const CLOCK_KEYS = Object.freeze(['hours', 'startedAt', 'pausedMinutes']);
/** The `budget.approvals` keys an older PixelRiver wrote (its floor and window). */
const RETIRED_APPROVALS = Object.freeze(['floorAt', 'caps.lastRoundAt', 'caps.criticRoundMinLeft']);
/** Minutes before Finishing time (finishingMinute) above which moving into Finishing gets a note on the time left (timeLeftNote). */
const TIME_LEFT_MIN = 45;
/**
 * A budget under this many minutes is short: one critic round, no fun pass, one tuning pass, one correctness review, and
 * Finishing 15 minutes before the end, never before 70% of it (finishingMinute).
 */
export const SHORT_BUDGET_MIN = 120;
/** A budget under this many minutes owes no look check before Finishing: one takes about 20 minutes. */
export const LOOK_CHECK_FROM_MIN = 240;
/**
 * A budget of this many minutes or more is long: the critics, the helpers' time box and the required fun pass are the
 * open-ended rules' (OPEN_CAPS). The smaller caps were measured on builds of 4 to 6 hours.
 */
export const LONG_BUDGET_MIN = 480;
/** Finishing starts this many minutes before the end at the latest (0:45 of a 1-hour budget). */
const FINISHING_LEFT_MIN = 15;
/** Where the target match is checked when the critic rounds are spent. */
const TARGET_MATCH_HINT = 'the target match: pixelriver compare <capture.png> pixelriver/wiki/art/targets/<frame>.png';
/** Who named the time: the user (asked in the interview) or the brief (stated in the request). */
export const BUDGET_BY = Object.freeze(['user', 'brief']);
/** An older PixelRiver let the agent set a budget itself (`by: agent`): still read, never set again. */
const AGENT_BY = 'agent';
/** The content tiers of pixelriver-new-game references/genre-content.md. */
export const CONTENT_TIERS = Object.freeze(['small-complete', 'genre-standard']);
/** Rounds the critic pass runs at most with no budget (pixelriver-build Finishing 4). */
export const CRITIC_MAX_ROUNDS = 4;
/** A first playthrough this long or shorter gets the small complete content tier. */
export const SMALL_TIER_MAX_MINUTES = 10;
/** Finishing starts at this share of the budget (3.5 h of 4), or sooner under 2 h (finishingMinute): stop adding anything. */
export const FINISHING_AT = 0.875;
/** Finishing never starts before this share of the budget (finishingMinute: it decides under 50 minutes only). */
const FINISHING_EARLIEST_AT = 0.7;
/** A budget this many minutes or more derives 4 critic rounds (3 are too few for a 5-hour build). */
const FOUR_ROUNDS_FROM_MIN = 300;
/** The least and most minutes a further critic round needs left (roundMinLeft). */
const ROUND_LEFT_MIN = 30;
const ROUND_LEFT_MAX = 90;
/** Minutes kept for a critic round's fixes, on top of the minutes the last round took (roundMinLeft). */
const ROUND_FIX_MIN = 30;
/** The budget is set this long after pixelriver init, or sooner: its clock starts at init (the interview counts). */
const INIT_START_WINDOW_MIN = 60;

/** A whole-number cap: its range and what it is. */
type IntCapSpec = Readonly<{ kind: 'int'; min: number; max: number; what: string }>;
/** A cap that is one of a list of words. */
type EnumCapSpec = Readonly<{ kind: 'enum'; values: readonly unknown[]; what: string }>;
const int = (min: number, max: number, what: string): IntCapSpec => Object.freeze({ kind: 'int', min, max, what });
const oneOf = (values: readonly unknown[], what: string): EnumCapSpec => Object.freeze({ kind: 'enum', values, what });
/** The caps PixelRiver derives, and what an override (`budget.caps.<name>`) may be. */
export const CAP_SPECS: Readonly<Record<string, IntCapSpec | EnumCapSpec>> = Object.freeze({
  criticsPerRound: int(1, 3, 'fresh critics per critic round'),
  criticMaxRounds: int(1, CRITIC_MAX_ROUNDS, 'critic rounds at most'),
  criticRoundMinLeft: int(0, 1440, 'minutes left needed to start a critic round after round 1'),
  agentMinutes: int(1, 240, 'time box of each background agent (critic, auditor, judge, sweep)'),
  funPass: oneOf(['required', 'optional', 'skip'], 'fresh players playing the game for fun (required: before done; pixelriver status names the play checks that come due while building)'),
  funPassMinutes: int(1, 240, 'time box of the fun pass'),
  funPassRuns: int(1, 20, 'one-shot `playtest script --preview` runs in the fun pass'),
  reviews: int(1, 10, 'correctness reviews per build, each in the background, boxed to about 10 minutes'),
  auditors: int(1, 3, 'fresh auditors per done audit'),
  auditReruns: int(0, 5, 're-audits, each only after fixing a blocker and scoped to that fix'),
  tuningPasses: int(0, 10, 'difficulty tuning passes'),
  sweepSeeds: int(1, 100, 'seeds per bot sweep'),
  contentTier: oneOf(CONTENT_TIERS, 'the content set (pixelriver-new-game references/genre-content.md)'),
  maxParallelAgents: int(1, 20, 'background agents running at once: a default the lead may raise when the work splits cleanly and the machine carries it (Copilot Pro documents 4)'),
});

/** Background agents at once by default: Copilot Pro's documented concurrency, and the calibrated fan-out. */
export const MAX_PARALLEL_AGENTS = 4;

/** The time box of a background agent with no budget, and the longest one derived. */
export const OPEN_AGENT_MINUTES = 45;

/** The rules with no budget set: 2-3 critics, up to 4 rounds, the fun pass before done. */
export const OPEN_CAPS: Readonly<Record<string, number | string | null>> = Object.freeze({
  criticsPerRound: 2,
  criticMaxRounds: CRITIC_MAX_ROUNDS,
  criticRoundMinLeft: null,
  agentMinutes: OPEN_AGENT_MINUTES,
  funPass: 'required',
  funPassMinutes: 15,
  funPassRuns: 4,
  reviews: null,
  auditors: 1,
  auditReruns: 2,
  tuningPasses: null,
  sweepSeeds: 10,
  contentTier: 'genre-standard',
  maxParallelAgents: MAX_PARALLEL_AGENTS,
});

/**
 * The schedule, as shares of the budget (5 h: M1 by 1:15, content by 3:08; then quality work: critic rounds and their
 * fixes; stop adding at 4:23, then only Finishing 5-8).
 */
export const PHASES = Object.freeze([
  Object.freeze({ id: 'setup', end: 0.083, target: 'design, target frames and the scaffold done' }),
  Object.freeze({ id: 'core', end: 0.25, target: 'M1 playable end to end, committed' }),
  Object.freeze({ id: 'content', end: 0.625, target: 'content, art and audio in; then quality work: critic rounds and their fixes' }),
  Object.freeze({ id: 'critic', end: FINISHING_AT, target: 'quality work: critic rounds and their fixes; then stop adding' }),
  Object.freeze({ id: 'finishing', end: 1, target: 'Finishing 5-8: ship checks, the done audit (behaviour first), stage=done, the final note' }),
]);

/**
 * The setup target of a build whose target frames come only from an image service: a hands-off build draws none in
 * code (pixelriver-target-art references/code-art.md §8), so with no image service it makes none (framesNeedImages).
 */
const SETUP_FRAMES_NEED_IMAGES = 'design and the scaffold done; target frames only if an image service can make them (a hands-off build draws none in code: the written art direction is the bar)';

/**
 * Does this build make its target frames only with an image service? A hands-off build (`handsOff`) draws none in code,
 * and whether a key or an image tool is usable is not in pixelriver/project.json, so the setup target says the condition;
 * a `services.imageProvider` the user set names the service, and then the frames are due.
 */
function framesNeedImages(project: unknown) {
  return field(project, 'handsOff') === true && field(field(project, 'services'), 'imageProvider') == null;
}

/**
 * The target match as the work after the last round's fixes (TARGET_MATCH_HINT). A build whose target frames need an
 * image service (`framesOptional`: framesNeedImages) may have no frame, and nothing here reads the targets folder, so
 * for it the hint says when it applies and what is the bar without a frame.
 */
function targetMatch(framesOptional: boolean) {
  return framesOptional ? `${TARGET_MATCH_HINT}, if a target frame is locked (with none, the written art direction is the bar)` : TARGET_MATCH_HINT;
}

/** The content and quality-work targets of a build whose critic pass is waived (an accepted "n/a:"): no round is due. */
const WAIVED_TARGETS: Readonly<Record<string, string>> = Object.freeze({
  content: 'content, art and audio in; then Finishing (the critic pass is waived)',
  critic: 'the critic pass is waived: Finishing may start; then stop adding',
});

/**
 * The budget minute Finishing starts at in a `total`-minute budget: 87.5%, or FINISHING_LEFT_MIN before the end when
 * that is sooner (under 2 h: 0:45 of 1 h, 1:15 of 1.5 h; both give 1:45 at 2 h), never before FINISHING_EARLIEST_AT.
 */
export function finishingMinute(total: number) {
  return Math.max(Math.round(total * FINISHING_EARLIEST_AT), Math.min(Math.round(total * FINISHING_AT), total - FINISHING_LEFT_MIN));
}

/** The budget minute a phase ends at in a `total`-minute budget: its share, the quality work's at Finishing time. */
function phaseEnd(p: { id: string; end: number }, total: number) {
  return p.id === 'critic' ? finishingMinute(total) : Math.round(total * p.end);
}

/** The content and quality-work targets of a build with one critic round (under 2 h). */
const ONE_ROUND_TARGETS: Readonly<Record<string, string>> = Object.freeze({
  content: 'content, art and audio in; then quality work: the critic round and its fixes',
  critic: 'quality work: the critic round and its fixes; then stop adding',
});

/**
 * A phase's target in the schedule: PHASES', with the critic pass waived WAIVED_TARGETS', with one critic round
 * (`rounds` 1) ONE_ROUND_TARGETS'; setup's, when the target frames need an image service (`framesOptional`:
 * framesNeedImages), SETUP_FRAMES_NEED_IMAGES.
 */
function phaseTarget(p: { id: string; target: string }, waived: boolean, rounds: unknown = null, framesOptional = false) {
  if (framesOptional && p.id === 'setup') return SETUP_FRAMES_NEED_IMAGES;
  if (waived && Object.hasOwn(WAIVED_TARGETS, p.id)) return WAIVED_TARGETS[p.id];
  return rounds === 1 && Object.hasOwn(ONE_ROUND_TARGETS, p.id) ? ONE_ROUND_TARGETS[p.id] : p.target;
}

/**
 * Minutes per phase in a 4-hour budget (240 in all), scaled for other budgets (phaseCaps). `finish`: the Finishing work
 * that gets FINISHING_RESERVE_MIN at least.
 */
const PHASE_CAPS_4H: ReadonlyArray<readonly [string, number, boolean]> = Object.freeze([
  ['setup and target frames', 20, false],
  ['core build (M1)', 45, false],
  ['content', 25, false],
  ['assets and bake-offs (in the background)', 20, false],
  ['critic rounds with fixes', 60, false],
  ['juice / look pass', 15, false],
  ['difficulty tuning', 15, false],
  ['done audit', 15, true],
  ['ship checks', 10, true],
  ['buffer', 15, false],
]);
/**
 * The done audit and the ship checks get at least this many minutes together (Finishing's 15 under 2 h), or all of
 * Finishing when it is shorter (a budget under 50 minutes).
 */
const FINISHING_RESERVE_MIN = 15;
/** The most minutes the done audit takes from the ship checks (phaseCaps): a long budget's own share is larger. */
const AUDIT_LEAST_MIN = 15;
/** No phase cap is printed below this many minutes while the budget has room for it. */
const PHASE_CAP_MIN = 3;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * `total` whole minutes shared by `weights`, adding up to `total`: a part whose share falls below `min` gets `min` and
 * the rest is shared again, as long as every other part still gets `min` that way (else no part gets a floor: a part
 * at the floor never outgrows a heavier one); the leftover minutes after rounding down go to the largest remainders,
 * to all parts of one weight or none (equal weights print equal minutes), and only when that leaves minutes over, to
 * the earlier part first on a tie.
 */
function apportion(total: number, weights: readonly number[], min: number): number[] {
  const out = weights.map(() => 0);
  const all = weights.map((_, i) => i);
  let open = all;
  let left = total;
  for (;;) {
    const sum = open.reduce((s, i) => s + weights[i], 0);
    const low = open.filter((i) => (left * weights[i]) / sum < min);
    if (!low.length) break;
    if (low.length === open.length || low.length * min > left) {
      // the floor does not fit: share it all by weight
      out.fill(0);
      open = all;
      left = total;
      break;
    }
    for (const i of low) out[i] = min;
    left -= low.length * min;
    open = open.filter((i) => !low.includes(i));
  }
  const sum = open.reduce((s, i) => s + weights[i], 0);
  const exact = open.map((i) => ({ i, v: sum > 0 ? (left * weights[i]) / sum : 0 }));
  for (const e of exact) out[e.i] = Math.floor(e.v);
  let spare = left - exact.reduce((s, e) => s + Math.floor(e.v), 0);
  const order = [...exact].sort((a, b) => (b.v - Math.floor(b.v)) - (a.v - Math.floor(a.v)) || a.i - b.i);
  const given = new Set<number>();
  for (const e of order) {
    if (given.has(e.i)) continue;
    const group = order.filter((g) => !given.has(g.i) && weights[g.i] === weights[e.i]);
    if (group.length > spare) continue;
    for (const g of group) given.add(g.i);
    spare -= group.length;
  }
  for (const e of order) {
    if (spare <= 0) break;
    if (given.has(e.i)) continue;
    given.add(e.i);
    spare -= 1;
  }
  for (const i of given) out[i] += 1;
  return out;
}

/**
 * The phase caps of a `total`-minute budget, adding up to it: the done audit and the ship checks share their 4-hour
 * share or FINISHING_RESERVE_MIN, whichever is more, but never more than the Finishing window (15 of a 1-hour budget,
 * 30 of 4 hours), the done audit at least one auditor's box (`agentMinutes`, AUDIT_LEAST_MIN at most) while the ship checks keep PHASE_CAP_MIN;
 * the other phases share the rest, each by its 4-hour weight.
 */
function phaseCaps(total: number, agentMinutes: number): Array<{ phase: string; minutes: number }> {
  const finish = PHASE_CAPS_4H.filter(([, , f]) => f);
  const rest = PHASE_CAPS_4H.filter(([, , f]) => !f);
  const weight = (rows: typeof PHASE_CAPS_4H) => rows.reduce((s, [, m]) => s + m, 0);
  const scaled = (total * weight(finish)) / weight(PHASE_CAPS_4H);
  const reserve = Math.round(Math.min(total - finishingMinute(total), Math.max(FINISHING_RESERVE_MIN, scaled)));
  const finishMin = apportion(reserve, finish.map(([, m]) => m), PHASE_CAP_MIN);
  const audit = finish.findIndex(([p]) => p === 'done audit');
  const ship = finish.findIndex(([p]) => p === 'ship checks');
  const box = Math.min(agentMinutes, AUDIT_LEAST_MIN, reserve - PHASE_CAP_MIN);
  if (finishMin[audit] < box) {
    finishMin[ship] -= box - finishMin[audit];
    finishMin[audit] = box;
  }
  const restMin = apportion(total - reserve, rest.map(([, m]) => m), PHASE_CAP_MIN);
  return PHASE_CAPS_4H.map(([phase, , f]) => ({ phase, minutes: f ? finishMin[finish.findIndex(([p]) => p === phase)] : restMin[rest.findIndex(([p]) => p === phase)] }));
}

/**
 * The project's budget, or null when none is set (no positive `budget.hours`).
 */
export function budgetOf(project: Record<string, any> | null | undefined): {
  hours: number; playtimeMinutes: number | null; startedAt: string | null; pausedMinutes: number;
  doneAt: string | null; by: string | null; caps: Record<string, any>;
} | null {
  const b = project?.budget;
  if (!b || typeof b !== 'object' || Array.isArray(b) || !isFiniteNumber(b.hours) || b.hours <= 0) return null;
  return {
    hours: b.hours,
    playtimeMinutes: isFiniteNumber(b.playtimeMinutes) && b.playtimeMinutes > 0 ? b.playtimeMinutes : null,
    startedAt: isIsoDateTime(b.startedAt) ? b.startedAt : null,
    pausedMinutes: isFiniteNumber(b.pausedMinutes) && b.pausedMinutes > 0 ? b.pausedMinutes : 0,
    doneAt: isIsoDateTime(b.doneAt) ? b.doneAt : null,
    by: BUDGET_BY.includes(b.by) || b.by === AGENT_BY ? b.by : null,
    caps: b.caps && typeof b.caps === 'object' && !Array.isArray(b.caps) ? b.caps : {},
  };
}

/** The budget budgetOf reads. */
type Budget = NonNullable<ReturnType<typeof budgetOf>>;

/** The budget.pauses reason of the time the owner's pause stood (`pixelriver hold`). */
export const HOLD_REASON = "owner's pause";

/**
 * The minutes the owner's pause that stands since `since` (ms; owner-hold.mts holdSince) takes off the budget clock at
 * `now`: its time while the clock ran (not before the budget's start, nor after done), less what a budget.pauses entry
 * leaves out of that stretch already (an entry's minutes end at its `at`), so no minute is left out twice.
 */
export function holdMinutes(project: Record<string, unknown> | null | undefined, since: number | null, now: Date): number {
  const b = budgetOf(project);
  if (!b?.startedAt || since === null) return 0;
  const from = Math.max(since, Date.parse(b.startedAt));
  const to = Math.min(now.getTime(), b.doneAt ? Date.parse(b.doneAt) : Infinity);
  const pauses = field(project?.budget, 'pauses');
  const out = (Array.isArray(pauses) ? pauses : []).reduce((ms: number, p: unknown) => {
    const at = isRecord(p) && typeof p.at === 'string' ? Date.parse(p.at) : NaN;
    const minutes = isRecord(p) ? Number(p.minutes) : NaN;
    return Number.isFinite(at) && minutes > 0 ? ms + Math.max(0, Math.min(at, to) - Math.max(at - minutes * 60_000, from)) : ms;
  }, 0);
  return Math.max(0, (to - from - out) / 60_000);
}

/**
 * `project` with the owner's pause that stands (`since`, null: none) left out of its budget clock, as `pixelriver hold
 * --end` will write it: read this way the clock stands still while the pause does. Taking it twice changes nothing.
 */
export function withHold<P extends Record<string, any> | null>(project: P, since: number | null, now: Date): P {
  const minutes = holdMinutes(project, since, now);
  if (!project || !(minutes > 0)) return project;
  const b = project.budget;
  return { ...project, budget: { ...b, pausedMinutes: (Number(b.pausedMinutes) || 0) + minutes, pauses: [...(Array.isArray(b.pauses) ? b.pauses : []), { minutes, reason: HOLD_REASON, at: now.toISOString() }] } };
}

/** The content tier for a first playthrough of `playtime` minutes (none given: from the hours). */
export function tierFor(playtime: unknown, hours: unknown) {
  if (isFiniteNumber(playtime)) return playtime <= SMALL_TIER_MAX_MINUTES ? 'small-complete' : 'genre-standard';
  return isFiniteNumber(hours) && hours <= 4 ? 'small-complete' : 'genre-standard';
}

/**
 * Minutes a critic round after round 1 needs left in a `minutes`-minute budget: what the last measured round took
 * (`roundMinutes`: criticRoundMinutes) with ROUND_FIX_MIN for its fixes, else 31.25% of the budget; from ROUND_LEFT_MIN
 * to ROUND_LEFT_MAX either way.
 */
function roundMinLeft(minutes: number, roundMinutes: number | null) {
  return clamp(Math.round(roundMinutes === null ? minutes * 0.3125 : roundMinutes + ROUND_FIX_MIN), ROUND_LEFT_MIN, ROUND_LEFT_MAX);
}

/**
 * How long the newest critic round with both records took, in minutes: from its packet (.pixelriver/critic/r<n>/packet.json
 * `at`) to its record (record.json `at`, pixelriver critic record). Null when no round has both.
 */
export function criticRoundMinutes(projectRoot: string): number | null {
  const base = path.join(projectRoot, '.pixelriver', 'critic');
  const at = (file: string) => {
    try {
      const v: unknown = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      const t = field(v, 'at');
      return typeof t === 'string' ? Date.parse(t) : NaN;
    } catch {
      return NaN; // not written, or not JSON
    }
  };
  let names: string[];
  try {
    names = readdirSync(base).filter((n) => /^r\d{1,3}$/.test(n)).sort((a, b) => Number(b.slice(1)) - Number(a.slice(1)));
  } catch {
    return null;
  }
  for (const n of names) {
    const min = (at(path.join(base, n, 'record.json')) - at(path.join(base, n, 'packet.json'))) / 60000;
    if (Number.isFinite(min) && min > 0) return Math.round(min);
  }
  return null;
}

/**
 * The caps for a budget (null: OPEN_CAPS), with the agent's valid overrides applied.
 * @param [opts] `roundMinutes`: how long the last critic round took (criticRoundMinutes); `overrides`: the budget's own
 *   `caps`, unless given (capsOf: a game with no hours may set some too)
 */
export function deriveCaps(b: ReturnType<typeof budgetOf>, { roundMinutes = null, overrides = b?.caps }: { roundMinutes?: number | null; overrides?: unknown } = {}): Record<string, any> & { overridden: string[] } {
  if (!b) return withOverrides({ ...OPEN_CAPS }, overrides);
  const minutes = b.hours * 60;
  const small = minutes <= 360;
  const short = minutes < SHORT_BUDGET_MIN;
  const long = minutes >= LONG_BUDGET_MIN;
  const derived: Record<string, unknown> = {
    criticsPerRound: long ? OPEN_CAPS.criticsPerRound : 1,
    criticMaxRounds: short ? 1 : minutes < FOUR_ROUNDS_FROM_MIN ? 3 : 4,
    criticRoundMinLeft: roundMinLeft(minutes, roundMinutes),
    agentMinutes: long ? OPEN_CAPS.agentMinutes : small ? 10 : 15,
    funPass: long ? OPEN_CAPS.funPass : short ? 'skip' : 'optional',
    funPassMinutes: small ? 10 : 15,
    funPassRuns: 4,
    // budget-mode.md: at content close and after the last critic round's fixes, at most 4; under 2 h the one at content close
    reviews: short ? 1 : 4,
    auditors: 1,
    auditReruns: 1,
    tuningPasses: short ? 1 : 2,
    sweepSeeds: 10,
    contentTier: tierFor(b.playtimeMinutes, b.hours),
    maxParallelAgents: MAX_PARALLEL_AGENTS,
  };
  return withOverrides(derived, overrides);
}

/** `caps` with each valid override in its place, and their names. */
function withOverrides(caps: Record<string, unknown>, overrides: unknown): Record<string, any> & { overridden: string[] } {
  const overridden: string[] = [];
  for (const [name, value] of Object.entries(isRecord(overrides) ? overrides : {})) {
    if (value === null || value === undefined || !Object.hasOwn(CAP_SPECS, name) || capProblem(name, value)) continue;
    caps[name] = value;
    overridden.push(name);
  }
  return { ...caps, overridden };
}

/** The caps a project works under, its own `budget.caps` among them with or without a time budget. */
export const capsOf = (project: Record<string, unknown> | null | undefined, opts: { roundMinutes?: number | null } = {}) => deriveCaps(budgetOf(project), { ...opts, overrides: field(project?.budget, 'caps') });

/** Is the budget short (under SHORT_BUDGET_MIN minutes)? */
export const isShortBudget = (b: Budget) => b.hours * 60 < SHORT_BUDGET_MIN;

/** Why `value` is no valid `budget.caps.<name>`, or null. */
function capProblem(name: string, value: unknown) {
  const spec = CAP_SPECS[name];
  if (spec.kind === 'int') return isInt(value) && value >= spec.min && value <= spec.max ? null : `a whole number from ${spec.min} to ${spec.max}`;
  return spec.values.includes(value) ? null : `one of ${spec.values.join(', ')}`;
}

/** The phase at budget minute `elapsed` of a `total`-minute budget, or null past it. */
export function phaseAt(elapsed: number, total: number) {
  return PHASES.find((p) => elapsed < phaseEnd(p, total)) ?? null;
}

/** The budget clock when the start time is unknown: only the totals are known. */
type UnknownClock = {
  known: false; total: number; finishingAt: number;
  elapsed?: undefined; left?: undefined; paused?: undefined; done?: undefined; past?: undefined; finishingDue?: undefined;
  phase?: undefined; deadline?: undefined;
};
/** The budget clock when the start time is known. */
type KnownClock = {
  known: true; total: number; elapsed: number; left: number; paused: number; done: boolean; past: boolean;
  finishingAt: number; finishingDue: boolean; phase: { id: string; target: string; by: number } | null; deadline: string;
};
export type BudgetClock = UnknownClock | KnownClock;

/**
 * Where the build stands on its budget: minutes used (paused time left out; frozen at `doneAt`), left, the phase now
 * and whether Finishing is due or the budget is past. `known: false` when the start time is unknown.
 */
export function budgetClock(b: Budget, now?: Date): BudgetClock;
export function budgetClock(b: Budget | null | undefined, now?: Date): BudgetClock | null;
export function budgetClock(b: Budget | null | undefined, now: Date = new Date()): BudgetClock | null {
  if (!b) return null;
  const total = Math.round(b.hours * 60);
  const start = b.startedAt ? Date.parse(b.startedAt) : NaN;
  const finishingAt = finishingMinute(total);
  if (!Number.isFinite(start)) return { known: false, total, finishingAt };
  const end = b.doneAt ? Date.parse(b.doneAt) : now.getTime();
  const elapsed = Math.max(0, Math.floor((end - start) / 60000 - b.pausedMinutes));
  const phase = phaseAt(elapsed, total);
  return {
    known: true,
    total,
    elapsed,
    left: total - elapsed,
    paused: b.pausedMinutes,
    done: Boolean(b.doneAt),
    past: elapsed >= total,
    finishingAt,
    finishingDue: elapsed >= finishingAt,
    phase: phase ? { id: phase.id, target: phase.target, by: phaseEnd(phase, total) } : null,
    deadline: isoDateTime(new Date(start + (total + b.pausedMinutes) * 60000)),
  };
}

/** A critic dimension and its score (null: not scored). */
type DimScore = { dim: string; score: number | null };
/** The caps a budget derives (deriveCaps). */
type Caps = ReturnType<typeof deriveCaps>;
/** Whether another critic round may start (nextCriticRound), and why. */
type CriticRound = { fits: boolean; why: string };

/**
 * May another critic round start, after `rounds` logged rounds (`looks`: the look checks logged beside them, which use up
 * none and only move the next round's number)? With no budget (or an unknown clock) round 1 always may
 * (Finishing needs a critic log). Under a budget, round 1 may only before Finishing is due (finishingMinute): a build that reaches
 * Finishing without one skips it and records the gap. A later round only below the round cap and, under a budget, with
 * at least `criticRoundMinLeft` minutes left.
 */
export function nextCriticRound(caps: Caps, clock: BudgetClock | null | undefined, rounds: number, looks: number = 0): CriticRound {
  const n = rounds + looks + 1;
  const place = `round ${n}${looks ? ` (${rounds + 1} of the critic pass)` : ''} of at most ${caps.criticMaxRounds}`;
  if (rounds >= caps.criticMaxRounds) return { fits: false, why: `round cap reached: ${rounds} of ${caps.criticMaxRounds} rounds run` };
  if (!clock) return { fits: true, why: rounds === 0 ? `round ${n} always runs` : place };
  if (!clock.known) return { fits: true, why: `${place} (the budget clock is unknown: no budget.startedAt)` };
  if (clock.past) return { fits: false, why: `past the budget: ${clock.elapsed} of ${clock.total} min used` };
  if (rounds === 0) {
    if (clock.finishingDue) return { fits: false, why: `Finishing is due (${clock.elapsed} of ${clock.total} min used, Finishing from ${fmtClock(clock.finishingAt)}): too late for round ${n}` };
    return { fits: true, why: `round ${n} fits until Finishing at ${fmtClock(clock.finishingAt)} (${clock.finishingAt - clock.elapsed} min from now)` };
  }
  if (clock.left < caps.criticRoundMinLeft) return { fits: false, why: `${clock.left} min left and a round needs ${caps.criticRoundMinLeft}` };
  return { fits: true, why: `${clock.left} min left, a round needs ${caps.criticRoundMinLeft}; ${place}` };
}

/**
 * The last critic round as wiki.mts criticLastRound reads it: its number, bar and dimensions below it; `waived` (round 0)
 * the reason of an accepted waiver of the critic pass; `looks` how many of the logged rounds are look checks made while
 * building, which use up none of the pass's rounds.
 */
type CriticLast = { n: number; bar: number; below: Array<DimScore>; capped?: Array<{ dim: string; score: number | null; quote: string }>; waived?: string; looks?: number };

/** "audio 7.5, uiUx 7 below 8; not scored: mobileReadiness" for a last round's dimensions below the bar. */
function belowText(e: { bar: number; below: Array<DimScore> }) {
  const scored = e.below.filter((d) => d.score !== null).map((d) => `${d.dim} ${d.score}`);
  const unscored = e.below.filter((d) => d.score === null).map((d) => d.dim);
  return [scored.length ? `${scored.join(', ')} below ${e.bar}` : '', unscored.length ? `not scored: ${unscored.join(', ')}` : ''].filter(Boolean).join('; ');
}

// ---------------------------------------------------------------------------------------------
// The user's approval: a clock cut short, a done gate's blocker accepted

/** The phrase an approval gives for the user's own words. */
export const USER_APPROVAL_FORM = '--user-approved "<the user\'s words>"';
/** The phrase a stage refusal gives for the user's own words. */
export const USER_REASON_FORM = '--reason "user: <the user\'s words>"';

/** "user: ship it now" → "ship it now"; null for any other reason (the agent's own). */
function userWordsOf(reason: unknown) {
  const m = /^\s*user\s*:\s*(\S[\s\S]*)$/i.exec(String(reason ?? ''));
  return m ? oneLine(m[1]) : null;
}
const oneLine = (s: unknown) => String(s).replace(/\s+/g, ' ').trim().slice(0, 300);

/** "the round cap is reached", "rounds are used up": reasons that are never a user request to finish. */
const ROUND_CAP_RE = /\bround[- ]?cap\b|\bcap\s*(?:\(\d+\)\s*)?(?:is\s+|was\s+)?(?:reached|hit|spent|used(?:\s+up)?)\b|\b(?:all\s+)?(?:critic\s+)?rounds?\s+(?:are\s+|is\s+|were\s+)?(?:done|spent|used(?:\s+up)?|exhausted)\b|\bcriticMaxRounds\b/i;
/** The words around a round-cap phrase that add nothing to it ("the critic round cap (3) is reached now"). */
const CAP_FILLER_RE = /\b(?:the|a|an|our|my|its|critic|rounds?|cap|is|are|was|were|has|have|been|now|so|all|of|reached|hit|spent|used|up|done|exhausted|max(?:imum)?|limit|criticMaxRounds)\b|\d+|[\W_]+/gi;

/** Do the words say nothing but that the critic round cap is reached ("critic round cap reached", "all rounds are done")? */
function capOnly(words: string) {
  return ROUND_CAP_RE.test(words) && !String(words).replace(CAP_FILLER_RE, '');
}

/**
 * The user's words for an approval: `--user-approved "<words>"`, else `--reason "user: <words>"`. `error` when a reason
 * is given that does not quote the user, or the words are only the round cap ("round cap reached" is never the user's; a
 * request that also mentions the rounds, "the rounds are done for today, ship it", is).
 */
export function userApproval({ reason = null, userApproved = null }: { reason?: string | null; userApproved?: string | null } = {}): { words: string | null; error: string | null } {
  const fromFlag = typeof userApproved === 'string' && userApproved.trim() ? oneLine(userApproved) : null;
  const fromReason = typeof reason === 'string' && reason.trim() ? userWordsOf(reason) : null;
  if (!fromFlag && typeof reason === 'string' && reason.trim() && !fromReason) {
    return { words: null, error: `--reason must quote the user's own request, ${USER_REASON_FORM}: a reason of your own (the round cap, the budget, spare time) is no approval` };
  }
  const words = fromFlag ?? fromReason;
  if (words && capOnly(words)) {
    return { words: null, error: `"${words}" names the critic round cap: a round cap reached is not the user's request (quote what the user asked for, not the cap)` };
  }
  return { words: words ?? null, error: null };
}

/** budget.approvals entries (the user's words for a clock cut short), as written. */
export function approvalsOf(project: Record<string, unknown> | null | undefined) {
  const list = field(project?.budget, 'approvals');
  return Array.isArray(list) ? list.filter((a) => a && typeof a === 'object' && !Array.isArray(a)) : [];
}

/** What a command did to a running clock (clockCut): the setting, its new value and the one before. */
type ClockCut =
  | { key: 'budget'; value: null; was: number }
  | { key: 'hours' | 'pausedMinutes'; value: number; was: number }
  | { key: 'startedAt'; value: string; was: string };

/**
 * What a command does to a running clock that only the user may (each brings Finishing time and the deadline closer):
 * lower `budget.hours`, clear the budget (`key: 'budget'`), move `budget.startedAt` earlier, or lower
 * `budget.pausedMinutes`. Only while the clock runs: a budget with a start, not stopped at done, the stage not done.
 * Clearing a budget the agent set itself (`by: agent`, from an older PixelRiver) cuts nothing the owner gave.
 * @param before the project before the set
 * @param after the project as it will be written, its clock bookkeeping done
 * @param [opts] pixelriver budget pause --until: a deadline the user or host gave sets the paused
 *   minutes, lower too
 */
export function clockCut(before: Record<string, any>, after: Record<string, any>, { pausesMayDrop = false }: { pausesMayDrop?: boolean } = {}): Array<ClockCut> {
  const was = budgetOf(before);
  if (!was?.startedAt || was.doneAt || before?.stage === 'done') return [];
  const b = budgetOf(after);
  if (!b) return was.by === AGENT_BY ? [] : [{ key: 'budget', value: null, was: was.hours }];
  const out: Array<ClockCut> = [];
  if (b.hours < was.hours) out.push({ key: 'hours', value: b.hours, was: was.hours });
  if (b.startedAt && Date.parse(b.startedAt) < Date.parse(was.startedAt)) out.push({ key: 'startedAt', value: b.startedAt, was: was.startedAt });
  if (!pausesMayDrop && b.pausedMinutes < was.pausedMinutes) out.push({ key: 'pausedMinutes', value: b.pausedMinutes, was: was.pausedMinutes });
  return out;
}

/** A plain object field of an untrusted project (`budget`), or null. */
const objectField = (o: Record<string, unknown> | null | undefined, k: string): Record<string, unknown> | null => {
  const v = o?.[k];
  return isRecord(v) ? v : null;
};
/** An ISO date-time string field, or null. */
const timeField = (o: Record<string, unknown> | null | undefined, k: string): string | null => {
  const v = o?.[k];
  return typeof v === 'string' && isIsoDateTime(v) ? v : null;
};

/** A `budget.startedAt` set earlier than the clock may start without the user's words (`startBeforeInit`). */
export type EarlyStart = { value: string; floor: string; from: 'init' | 'session'; minutes: number };

/**
 * A `budget.startedAt` this command sets earlier than pixelriver init (project.json `created`), or, for a first start
 * when init ran in an earlier session (`sessionStart`, from the hook heartbeat, a minute or more after init), earlier
 * than this session's start: the first start too, which clockCut never sees (it guards a running clock). Such a start
 * counts time from before the project or the session as build time (a folder's modified time taken for the start put a
 * clock 77 min ahead), so only the user's own words set it. `floor`: the earliest start allowed without them, `from`
 * what it is, `minutes`: how far before it the start is. Null when nothing sets the start, it is not earlier, the floor
 * is unknown, or the start was already at or before this value (clockCut checks a start moved earlier).
 * @param before the project before the set
 * @param after the project as it will be written
 * @param touched the dotted keys the command sets
 */
export function startBeforeInit(before: Record<string, unknown>, after: Record<string, unknown>, touched: string[], { sessionStart = null }: { sessionStart?: string | null } = {}): EarlyStart | null {
  if (!touched.some((t) => t === 'budget' || t === 'budget.startedAt')) return null;
  const value = timeField(objectField(after, 'budget'), 'startedAt');
  const created = typeof after.created === 'string' && Number.isFinite(Date.parse(after.created)) ? after.created : null;
  if (value === null || created === null) return null;
  const was = timeField(objectField(before, 'budget'), 'startedAt');
  const start = Date.parse(value);
  if (was !== null && Date.parse(was) <= start) return null;
  // a first start in a session after init's (a services-only setup ran init): the session's start is the floor
  const session = was === null && sessionStart !== null ? Date.parse(sessionStart) : NaN;
  const later = Number.isFinite(session) && session - Date.parse(created) >= SESSION_AFTER_INIT_MS;
  const floor = later && sessionStart !== null ? { at: sessionStart, from: 'session' as const } : { at: created, from: 'init' as const };
  const ms = Date.parse(floor.at);
  if (start >= ms) return null;
  return { value, floor: floor.at, from: floor.from, minutes: Math.round((ms - start) / 60000) };
}

/** The refusal for a `budget.startedAt` before pixelriver init or this session without the user's words (`startBeforeInit` entry). */
export function startBeforeInitRefusal(s: EarlyStart) {
  const what = s.from === 'init' ? `pixelriver init (project.json created ${s.floor})` : `this session's start (${s.floor}; pixelriver init ran in an earlier session)`;
  const before = s.from === 'init' ? 'before this project existed' : 'before this session';
  const otherwise = s.from === 'init' ? 'the clock starts at pixelriver init' : 'the clock starts at this session\'s start';
  return `budget.startedAt=${s.value} refused: it starts the budget clock ${s.minutes} min before ${what}, so ${s.minutes} min of time ${before} count as used, and Finishing time and the deadline come that much sooner. Set budget.startedAt only to a start the user stated in words (never a file's or a folder's time); leave it out and ${otherwise}. If the user named this start: pixelriver project set budget.startedAt=${s.value} ${USER_APPROVAL_FORM}`;
}

/** What a `clockCut` entry does, in words. */
function clockCutText(c: ClockCut) {
  if (c.key === 'budget') return `it clears the running ${fmtHours(c.was)} budget (its clock and the caps go with it)`;
  if (c.key === 'hours') return `it cuts the running budget from ${fmtHours(c.was)} to ${fmtHours(c.value)}, which brings Finishing time and the deadline closer`;
  if (c.key === 'startedAt') return `it moves the clock's start earlier (from ${c.was} to ${c.value}), which adds ${Math.round((Date.parse(c.was) - Date.parse(c.value)) / 60000)} min to the time used`;
  return `it takes ${Math.round((c.was - c.value) * 100) / 100} paused min back into the clock (${c.was} to ${c.value})`;
}

/**
 * The refusal for a running clock cut short without the user's words (`clockCut` entry); `assignment` is the one the
 * command gave ("budget.hours=2.5", "budget=null").
 */
export function clockRefusal(c: ClockCut, assignment: string) {
  return `${assignment} refused: ${clockCutText(c)}, and only the user can do that: the time is theirs. If the user asked for it in their own words: pixelriver project set ${assignment} ${USER_APPROVAL_FORM}`;
}

/** The note `pixelriver project set` prints for a running clock the user cut short (`clockCut` entry, their `words`). */
export function clockCutNote(c: ClockCut, words: string) {
  const kept = c.key === 'budget' ? '; no budget is left to record it in: log it (pixelriver wiki log)' : ', recorded in budget.approvals';
  return `${clockCutText(c).replace(/^it /, 'this ')}, at the user's request ("${words}")${kept}`;
}

const STAGE_RANK: Readonly<Record<string, number>> = Object.freeze({ interviewing: 0, building: 1, finishing: 2, done: 3 });

/** Does a stage set move forward into Finishing or done (`from` the stage before; a hand-written done word is done)? */
function movesIntoFinishing(to: string, from: string | undefined) {
  const fromRank = (from === undefined ? undefined : STAGE_RANK[from]) ?? (typeof from === 'string' && /\b(?:done|complete[d]?|shipped|finished)\b/i.test(from) ? STAGE_RANK.done : STAGE_RANK.building);
  return STAGE_RANK[to] >= STAGE_RANK.finishing && STAGE_RANK[to] > fromRank;
}

/**
 * The note `pixelriver project set stage=finishing|done` prints when the owner's time is not used up: more than
 * TIME_LEFT_MIN minutes are left before Finishing time (finishingMinute) and the last critic round has dimensions below
 * the bar, or none is logged. The stage is set all the same. Null otherwise, and while the critic pass is waived.
 * @param project as it will be written
 * @param from the stage before the set
 */
export function timeLeftNote(project: Record<string, any>, from: string | undefined, { now = new Date(), criticLast = null }: { now?: Date; criticLast?: CriticLast | null } = {}) {
  if (!movesIntoFinishing(project?.stage, from)) return null;
  const b = budgetOf(project);
  const clock = b ? budgetClock(b, now) : null;
  // (the look checks made while building are no round of the pass)
  const passed = criticLast !== null && criticLast.n > (criticLast.looks ?? 0);
  if (!b || !clock?.known || criticLast?.waived || (passed && !criticLast.below.length)) return null;
  const left = clock.finishingAt - clock.elapsed;
  if (left <= TIME_LEFT_MIN) return null;
  const open = passed ? `${count(criticLast.below.length, 'dimension')} ${criticLast.below.length === 1 ? 'is' : 'are'} below ${criticLast.bar} (round ${criticLast.n}: ${belowText(criticLast)})` : criticLast ? 'only look checks made while building are logged, no critic round of the finished game' : 'no critic round is logged';
  return `note: ${left} min of the owner's ${fmtHours(b.hours)} are left before Finishing time (${fmtClock(clock.finishingAt)}), and ${open}: that time is for the game. Unless they asked to stop, set stage=building again and use it (pixelriver status names the check that is due)`;
}

/**
 * One scoped extra critic round (optional): after the last allowed round (the cap), while a round still fits in the
 * time left (`criticRoundMinLeft`) and the last round has dimensions below the bar. It scores only those dimensions.
 * @param rounds logged
 */
export function extraCriticRound(caps: Caps, clock: BudgetClock | null | undefined, rounds: number | null, last: { n: number; bar: number; below: Array<{ dim: string; score: number | null }> } | null): { fits: false; round?: undefined; dims?: undefined; why: string } | { fits: true; round: number; dims: string[]; why: string } {
  if (!clock?.known || clock.done || clock.past || !isFiniteNumber(rounds) || rounds !== caps.criticMaxRounds) return { fits: false, why: 'only right after the last allowed round, under a running clock' };
  if (!last?.below?.length) return { fits: false, why: 'the last round has every dimension at the bar' };
  if (clock.left < caps.criticRoundMinLeft) return { fits: false, why: `${clock.left} min left and a round needs ${caps.criticRoundMinLeft}` };
  const dims = last.below.map((d) => d.dim);
  return { fits: true, round: last.n + 1, dims, why: `${clock.left} min left, a round needs ${caps.criticRoundMinLeft}; it scores only ${dims.join(', ')}` };
}

const PHASE_IDS: string[] = PHASES.map((p) => p.id);

/**
 * The phase the build is in: the furthest of the clock's phase, the stage (finishing or done), the logged critic
 * rounds (one or more: the quality work) and the plan's milestones (the first done: content; all done: the quality
 * work), with its target and "by" time, and `ahead` when that is past the clock's phase. Null when the clock is unknown,
 * stopped or past the budget. With the critic pass waived (`last.waived`), no target names a critic round
 * (WAIVED_TARGETS). `framesOptional` (framesNeedImages): setup's target frames need an image service, and the target
 * match applies only where a frame is locked (targetMatch). `desktop`: no critic packet films this game.
 */
export function phaseNow(clock: BudgetClock | null | undefined, { caps = null, last = null, stage = null, rounds = null, milestones = null, extra = null, framesOptional = false, desktop = false }: {
  caps?: Caps | null; last?: CriticLast | null; stage?: string | null; rounds?: number | null;
  milestones?: { first: boolean; all: boolean; content?: boolean } | null; extra?: ReturnType<typeof extraCriticRound> | null; framesOptional?: boolean; desktop?: boolean;
} = {}): { id: string; ahead: boolean; by: number; target: string } | null {
  if (!clock?.known || clock.done || clock.past || !clock.phase) return null;
  const at = (id: string) => PHASE_IDS.indexOf(id);
  const timeIdx = at(clock.phase.id);
  let idx = timeIdx;
  if (milestones?.first) idx = Math.max(idx, at('content'));
  if (milestones?.all || (rounds !== null && rounds > 0)) idx = Math.max(idx, at('critic'));
  if (stage === 'finishing' || stage === 'done') idx = at('finishing');
  const id = PHASE_IDS[idx];
  const ahead = idx > timeIdx;
  const waived = Boolean(last?.waived);
  if (id === 'critic' && isFiniteNumber(rounds) && caps && !waived) return { id, ahead, by: clock.finishingAt, target: criticNow(clock, { caps, last, rounds, extra, framesOptional, desktop, building: milestones?.content === false && stage !== 'finishing' }) };
  if (id === 'finishing' && !clock.finishingDue) {
    return { id, ahead, by: clock.total, target: `Finishing: the records, ship checks, the done audit (behaviour first), stage=done, the final note; stop adding from ${fmtClock(clock.finishingAt)}` };
  }
  return { id, ahead, by: phaseEnd(PHASES[idx], clock.total), target: phaseTarget(PHASES[idx], waived, caps?.criticMaxRounds, framesOptional) };
}

/** Is only the last of several critic rounds left? It is kept for the finished game while a milestone still has something to build. */
export const keepsLastRound = (caps: Caps, rounds: number) => rounds > 0 && rounds === caps.criticMaxRounds - 1;

/**
 * The quality work's target, from the rounds logged, the round cap and the last round.
 * `framesOptional` (framesNeedImages): the target match applies only where a target frame is locked (targetMatch).
 */
function criticNow(clock: KnownClock, { caps, last, rounds, extra = null, framesOptional = false, desktop = false, building = false }: { caps: Caps; last: CriticLast | null; rounds: number; extra?: ReturnType<typeof extraCriticRound> | null; framesOptional?: boolean; desktop?: boolean; building?: boolean }) {
  if (building && keepsLastRound(caps, rounds)) return `finish the open milestones: the last critic round is kept for the finished game`;
  // (a look check at the bar judged a game with content still to come: the pass itself is still owed)
  if (rounds > 0 && last && !last.below.length) return `round ${last.n} has every dimension at ${last.bar}+: Finishing may start`;
  if (rounds >= caps.criticMaxRounds) {
    const after = framesOptional ? `the lowest dimensions and ${targetMatch(true)}` : `${TARGET_MATCH_HINT} and the lowest dimensions`;
    return `rounds done: fix the last round's items, then ${after}${extra?.fits ? `; optional: one scoped extra critic round ${extra.round} fits (${extra.why})` : ''}`;
  }
  const looks = last?.looks ?? 0;
  const next = nextCriticRound(caps, clock, rounds, looks);
  const n = rounds + looks + 1;
  return next.fits ? `critic round ${n} and its fixes: ${desktop ? 'fresh critics on your own captures (pixelriver guide critic-round, section 2)' : packetInBackground(n)}` : `no further critic round fits (${next.why}): fix the last round's items`;
}

/**
 * How a due round's packet starts, on the "now:" line the build reads right before it runs the packet (its own start
 * line comes only once it runs, and a foreground run holds the session for its minutes).
 */
const packetInBackground = (n: number) => `start pixelriver critic packet --round ${n} in the background (Claude Code: run_in_background; it takes minutes) and keep building, with no commit or other browser run of the game until it ends`;

/** Text that gives the time budget as the reason ("the 4 h budget", "time limit", "round cap", "no time left"). */
export function citesBudget(text: unknown) {
  return /\b(?:budget|time[- ]?(?:limit|box|cap|ran out)|round cap|time left|no (?:more )?time|out of time|deadline|\d+[- ]?h(?:our)?s?\s+(?:limit|cap|build))\b/i.test(String(text ?? ''));
}

/** The critic rounds in a report: rounds logged, whether another fits and the optional scoped extra round. */
type ReportCritic = { rounds: number; looks?: number } & CriticRound & { extra?: ReturnType<typeof extraCriticRound>; waived?: true };
/** The report of a project with a budget (budgetReport). */
type BudgetReportSet = {
  set: true; hours: number; playtimeMinutes: number | null; by: string | null; startedAt: string | null; pausedMinutes: number;
  doneAt: string | null; caps: Caps; clock: BudgetClock; now: ReturnType<typeof phaseNow>;
  schedule: Array<{ id: string; by: number; target: string }>; phaseCaps: Array<{ phase: string; minutes: number }>;
  critic: ReportCritic | null; notes: string[]; late?: ReadonlyArray<{ text: string }>;
  /** The owner's pause stands (`pixelriver hold`): the clock stands still, and no line names what to do next. */
  held?: true;
};
/** The report of a project with no budget (budgetReport). */
type BudgetReportUnset = {
  set: false; caps: Caps; critic: ReportCritic | null;
  hours?: undefined; playtimeMinutes?: undefined; by?: undefined; startedAt?: undefined; pausedMinutes?: undefined; doneAt?: undefined;
  clock?: undefined; now?: undefined; schedule?: undefined; phaseCaps?: undefined; notes?: undefined; late?: undefined; held?: undefined;
};
export type BudgetReport = BudgetReportSet | BudgetReportUnset;

/**
 * Everything PixelRiver knows about the budget, for status, lint and `pixelriver budget`. `set: false` with no budget.
 * @param [opts] what the wiki holds (wiki.mts budgetFacts):
 *   criticRounds, the rounds logged in polish/juice.md without its look checks (criticLast.looks); criticLast, the last of
 *   them all; milestones, the plan's done and whether anything in them is left to build (`content` false); roundMinutes,
 *   how long the last round took. Without them the phase now comes from the clock and stage.
 *   heldSince, since when the owner's pause stands (withHold): the clock stands still meanwhile
 */
export function budgetReport(given: Record<string, any> | null, { now = new Date(), criticRounds = null, criticLast = null, milestones = null, roundMinutes = null, heldSince = null }: {
  now?: Date; criticRounds?: number | null; criticLast?: CriticLast | null;
  milestones?: { first: boolean; all: boolean; content?: boolean } | null; roundMinutes?: number | null; heldSince?: number | null;
} = {}): BudgetReport {
  const project = withHold(given, heldSince, now);
  const b = budgetOf(project);
  const caps = capsOf(project, { roundMinutes });
  const looks = criticLast?.looks ?? 0;
  const counted = (clock: BudgetClock | null) => (criticRounds === null ? null : { rounds: criticRounds, ...(looks ? { looks } : {}), ...nextCriticRound(caps, clock, criticRounds, looks) });
  if (!b) return { set: false, caps, critic: counted(null) };
  const clock = budgetClock(b, now);
  const extra = extraCriticRound(caps, clock, criticRounds, criticLast);
  const framesOptional = framesNeedImages(project);
  const waived = Boolean(criticLast?.waived);
  const critic = counted(clock);
  const notes: string[] = [];
  if (!clock.known) notes.push('the budget has no start time: set it with "pixelriver project set budget.startedAt=<ISO time or now>"');
  if (b.by === AGENT_BY) notes.push('the agent set this budget, not the owner: clear it unless they named a time (pixelriver project set budget=null)');
  if (b.playtimeMinutes && b.playtimeMinutes > 3 * b.hours) {
    notes.push(`a first playthrough of ${b.playtimeMinutes} min in ${fmtHours(b.hours)} is more than the 9 measured 4-hour builds made (about 1-2 min of play per build hour): plan the small complete tier, or ask for more hours`);
  }
  return {
    set: true,
    hours: b.hours,
    playtimeMinutes: b.playtimeMinutes,
    by: b.by,
    startedAt: b.startedAt,
    pausedMinutes: b.pausedMinutes,
    doneAt: b.doneAt,
    caps,
    clock,
    now: phaseNow(clock, { caps, last: criticLast, stage: typeof project?.stage === 'string' ? project.stage : null, rounds: criticRounds, milestones, extra, framesOptional, desktop: isDesktopGame(project) }),
    schedule: PHASES.map((p) => ({ id: p.id, by: phaseEnd(p, clock.total), target: phaseTarget(p, waived, caps.criticMaxRounds, framesOptional) })),
    phaseCaps: phaseCaps(clock.total, caps.agentMinutes),
    critic: critic && { ...critic, ...(extra.fits ? { extra } : {}), ...(waived ? { waived: true as const } : {}) },
    notes,
    ...(heldSince !== null && clock.known && !clock.done ? { held: true as const } : {}),
  };
}

/** "4 h", "2.5 h", "90 min". */
export function fmtHours(hours: number) {
  return hours < 1 ? `${Math.round(hours * 60)} min` : `${Number(hours.toFixed(2))} h`;
}
/** Minutes as "H:MM". */
export function fmtClock(min: number) {
  const m = Math.max(0, Math.round(min));
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

/**
 * One line on the clock: "93 of 240 min used (12 paused), 147 left; now: content (…)" or "past the budget: finish now".
 * "now" is the report's derived phase (stage, critic rounds, plan milestones), else the clock's.
 */
export function clockLine(r: BudgetReportSet): string;
export function clockLine(r: BudgetReport | null | undefined): string | null;
export function clockLine(r: BudgetReport | null | undefined): string | null {
  if (!r?.set) return null;
  const c = r.clock;
  if (!c.known) return `time: ${c.total} min budget; the start time is unknown (pixelriver project set budget.startedAt=now)`;
  const paused = c.paused ? ` (${Math.round(c.paused)} paused)` : '';
  if (r.held) return `time: ${c.elapsed} of ${c.total} min used${paused}; the clock stands still while the owner's pause does`;
  if (c.done) return `time: done in ${c.elapsed} of ${c.total} min${paused}${c.past ? ' (past the budget)' : ''}`;
  if (c.past) return `time: ${c.elapsed} of ${c.total} min used${paused}: past budget: finish now (stop adding; commit, the done audit's behaviour checks, stage=done, the final note)`;
  const due = c.finishingDue ? ' Finishing time: stop adding anything.' : '';
  // the clock has a phase until it is past the budget (phaseAt), and c.past returned above
  const n = r.now ?? { ...c.phase!, ahead: false };
  return `time: ${c.elapsed} of ${c.total} min used${paused}, ${c.left} left (deadline ${c.deadline}); now: ${n.id}${n.ahead ? ' (ahead of schedule)' : ''}, by ${fmtClock(n.by)}: ${n.target}.${due}`;
}

/** The status lines for a budget (none when no budget is set). */
export function budgetLines(r: BudgetReport | null | undefined) {
  if (!r?.set) return [];
  const caps = r.caps;
  const who = r.by ? `, set by the ${r.by}` : '';
  const lines = [
    `budget: ${fmtHours(r.hours)} build${r.playtimeMinutes ? `, ${r.playtimeMinutes}-min first playthrough` : ''} (content: ${caps.contentTier}${who})`,
    clockLine(r),
  ];
  const extra = r.critic?.extra ? `; optional: one scoped extra round ${r.critic.extra.round} fits (${r.critic.extra.why})` : '';
  const critic = !r.critic ? `; a round after round 1 needs ${caps.criticRoundMinLeft}+ min left`
    : r.critic.waived ? `; the critic pass is waived (n/a): no round is due; if wanted, ${r.critic.why}`
      : `; ${count(r.critic.rounds, 'round')} logged${r.critic.looks ? ` besides ${count(r.critic.looks, 'look check')} made while building, which use up none` : ''}, another ${r.critic.fits ? 'fits' : 'does not fit'} (${r.critic.why})${extra}`;
  const fun = caps.funPass === 'skip' ? 'off (skip)' : `${caps.funPass}, ${caps.funPassMinutes} min`;
  lines.push(`caps: critic ${caps.criticsPerRound} per round, at most ${count(caps.criticMaxRounds, 'round')}${critic}; fun pass ${fun}; ${count(caps.reviews, 'correctness review')} per build; done audit behaviour first, ${caps.auditors} auditor, ${caps.auditReruns} scoped re-audit; tuning ${count(caps.tuningPasses, 'pass', 'passes')} x ${caps.sweepSeeds} seeds; every background agent ${caps.agentMinutes} min, at most ${caps.maxParallelAgents} at once, then use what it wrote${caps.overridden.length ? ` (overridden: ${caps.overridden.join(', ')})` : ''}`);
  for (const m of r.late ?? []) lines.push(`behind: ${m.text}`);
  for (const n of r.notes) lines.push(`note: ${n}`);
  return lines;
}

/**
 * The session-start hook's budget line (null when the project has no budget): read on every resume and after a
 * compaction, so a resumed build sees its time.
 * @param [factsOf] what the wiki
 *   holds (wiki.mts budgetFactsAt: critic rounds, the last of them, the plan's milestones) for the phase now
 */
export function budgetHookLine(projectRoot: string, now: Date = new Date(), factsOf: ((projectRoot: string, project: Record<string, any>) => Record<string, any>) | null = null) {
  try {
    const project = JSON.parse(readFileSync(path.join(projectRoot, 'pixelriver', 'project.json'), 'utf8').replace(/^\uFEFF/, ''));
    let facts: NonNullable<Parameters<typeof budgetReport>[1]> = {};
    try {
      facts = (factsOf && factsOf(projectRoot, project)) || {};
    } catch {
      facts = {}; // an unreadable wiki: the clock alone
    }
    const r = budgetReport(project, { now, ...facts });
    if (!r.set || r.clock?.done) return null;
    return `PixelRiver budget (${fmtHours(r.hours)}): ${clockLine(r).replace(/^time: /, '')}${r.held ? '.' : ' Caps and the next critic round: pixelriver budget.'}`;
  } catch {
    return null; // the hook must never break a session
  }
}

// ---------------------------------------------------------------------------------------------
// Setting it

/**
 * Check a whole `budget` value (after `pixelriver project set`); throws an Error whose message starts with "budget".
 */
export function validateBudget(budget: any, { now = new Date() }: { now?: Date } = {}) {
  if (budget === undefined || budget === null) return;
  if (typeof budget !== 'object' || Array.isArray(budget)) throw new Error(`budget must be an object (${BUDGET_KEYS.map((k) => `budget.${k}`).join(', ')}), or null to clear it`);
  for (const k of Object.keys(budget)) {
    if (RETIRED_KEYS.includes(k)) continue; // an older PixelRiver wrote it: read over
    if (!BUDGET_KEYS.includes(k)) throw new Error(`budget.${k} is not a budget setting (${BUDGET_KEYS.map((x) => `budget.${x}`).join(', ')})`);
  }
  const num = (k: string, ok: (v: number) => boolean, what: string) => {
    const v = budget[k];
    if (v === undefined || v === null) return;
    if (!isFiniteNumber(v) || !ok(v)) throw new Error(`budget.${k} must be ${what} (got ${JSON.stringify(v)})`);
  };
  num('hours', (v) => v > 0 && v <= 1000, 'a number of build hours above 0, e.g. 4 or 2.5');
  num('playtimeMinutes', (v) => v > 0 && v <= 10000, 'the minutes of a first playthrough, above 0, e.g. 5');
  num('pausedMinutes', (v) => v >= 0 && v <= 1e6, 'the minutes to leave out of the clock (usage halts), 0 or more');
  for (const k of ['startedAt', 'doneAt']) {
    const v = budget[k];
    if (v === undefined || v === null) continue;
    if (!isIsoDateTime(v)) throw new Error(`budget.${k} must be an ISO 8601 time with seconds and an offset, e.g. 2026-10-18T10:00:00Z, or "now" (got ${JSON.stringify(v)})`);
    if (Date.parse(v) > now.getTime() + 5 * 60000) throw new Error(`budget.${k} is in the future (${v})`);
  }
  if (budget.by !== undefined && budget.by !== null && !BUDGET_BY.includes(budget.by) && budget.by !== AGENT_BY) throw new Error(`budget.by must be one of ${BUDGET_BY.join(', ')} (got ${JSON.stringify(budget.by)})`);
  // the reasons of the paused minutes (pixelriver budget pause --reason): the final note reports the pauses by reason
  const pauses = budget.pauses;
  if (pauses !== undefined && pauses !== null) {
    const shape = 'a list of { "minutes": <above 0>, "reason": "usage-window" | <other words>, "at": <ISO time> } (pixelriver budget pause <minutes> --reason <reason> adds one)';
    if (!Array.isArray(pauses) || pauses.length > MAX_PAUSES) throw new Error(`budget.pauses must be ${shape}, at most ${MAX_PAUSES}`);
    for (const p of pauses) {
      const ok = p && typeof p === 'object' && !Array.isArray(p) && isFiniteNumber(p.minutes) && p.minutes > 0 && p.minutes <= 1e6
        && typeof p.reason === 'string' && p.reason.trim() && p.reason.length <= 200 && (p.at === undefined || isIsoDateTime(p.at));
      if (!ok) throw new Error(`budget.pauses must be ${shape} (got ${JSON.stringify(p)?.slice(0, 120)})`);
    }
  }
  // the clock settings the user cut short: written by pixelriver project set (--user-approved "…"), read by lint and the final note
  const records = (k: string, shape: string, ok: (e: Record<string, unknown>) => unknown) => {
    const list = budget[k];
    if (list === undefined || list === null) return;
    if (!Array.isArray(list) || list.length > MAX_RECORDS) throw new Error(`budget.${k} must be ${shape}, at most ${MAX_RECORDS}`);
    for (const e of list) {
      if (!(e && typeof e === 'object' && !Array.isArray(e) && ok(e))) throw new Error(`budget.${k} must be ${shape} (got ${JSON.stringify(e)?.slice(0, 120)})`);
    }
  };
  const words = (v: unknown) => (typeof v === 'string' && v.trim() && v.length <= 400) || v === true;
  const approvalValue = (e: Record<string, unknown>) => (e.key === 'startedAt' ? isIsoDateTime(e.value) : isFiniteNumber(e.value));
  records('approvals', `a list of { "key": ${CLOCK_KEYS.map((k) => `"${k}"`).join(' | ')}, "value": <minutes, hours or the start time>, "was": <the earlier value>, "userApproved": "<the user's words>", "at": <ISO time> } (pixelriver project set budget.<key>=<value> --user-approved "…" adds one)`,
    (e) => ([...CLOCK_KEYS, ...RETIRED_APPROVALS] as readonly unknown[]).includes(e.key) && approvalValue(e) && (e.default === undefined || isFiniteNumber(e.default)) && words(e.userApproved) && (e.at === undefined || isIsoDateTime(e.at)));
  const caps = budget.caps;
  if (caps === undefined || caps === null) return;
  if (typeof caps !== 'object' || Array.isArray(caps)) throw new Error('budget.caps must be an object of cap overrides (budget.caps.<name>=<value>)');
  for (const [name, value] of Object.entries(caps)) {
    if (name === RETIRED_CAP) continue;
    if (!Object.hasOwn(CAP_SPECS, name)) throw new Error(`budget.caps.${name} is not a budget cap (${Object.keys(CAP_SPECS).join(', ')})`);
    const why = value === null ? null : capProblem(name, value);
    if (why) throw new Error(`budget.caps.${name} must be ${why} (got ${JSON.stringify(value)}): ${CAP_SPECS[name].what}`);
  }
}

/**
 * Why `pixelriver project set budget.<key>=<value>` (or a whole `budget` object) is refused though a stored project may
 * hold the value: a setting of the quality floor or the last-round window, which are gone, or a budget the agent would
 * set itself. Null for any other. Clearing one (null) is fine.
 * @param key the dotted key as given; `before` the project's `budget.by` now (a stored `agent` set again is no change)
 */
export function retiredSetting(key: string, value: unknown, { before = null }: { before?: unknown } = {}): string | null {
  if (value === null || value === undefined) return null;
  if (key === 'budget') {
    for (const [k, v] of isRecord(value) ? Object.entries(value) : []) {
      const why = k === 'caps' && isRecord(v) ? retiredSetting(`budget.caps.${RETIRED_CAP}`, v[RETIRED_CAP]) : retiredSetting(`budget.${k}`, v, { before });
      if (why) return why;
    }
    return null;
  }
  if (key === `budget.caps.${RETIRED_CAP}` || RETIRED_KEYS.includes(key.slice('budget.'.length))) return `${key} is no budget setting any more: nothing holds stage=finishing back and every critic round runs as soon as it fits, so there is no floor or window to move`;
  if (key === 'budget.by' && value === AGENT_BY && before !== AGENT_BY) return 'budget.by=agent refused: the hours are the owner\'s to name. Set a budget only from their words (budget.by=user) or their request (budget.by=brief); with none, build with no budget: the open-ended rules apply (pixelriver budget)';
  return null;
}

/** A numeric string ("4", "2.5") as a number; anything else unchanged. */
export function coerceNumber(v: unknown) {
  return typeof v === 'string' && /^\s*\d+(?:\.\d+)?\s*$/.test(v) ? Number(v) : v;
}

/**
 * The start time a first budget gets: pixelriver init's time (`created`) when the budget is set within an hour of it (the
 * interview counts), else now. When a session started after init (`sessionStart`, from the hook heartbeat: init ran in
 * an earlier session, such as a services-only setup), the clock starts at that session's start instead, so the setup
 * session's time does not count.
 */
export function initialStart(project: Record<string, any>, now: Date = new Date(), { sessionStart = null }: { sessionStart?: string | null } = {}): { at: string; from: 'init' | 'session' | 'now' } {
  const created = Date.parse(project?.created ?? '');
  if (Number.isFinite(created) && created <= now.getTime() && now.getTime() - created <= INIT_START_WINDOW_MIN * 60000) {
    const session = Date.parse(sessionStart ?? '');
    if (Number.isFinite(session) && session - created >= SESSION_AFTER_INIT_MS && session <= now.getTime()) {
      return { at: isoDateTime(new Date(session)), from: 'session' };
    }
    return { at: isoDateTime(new Date(created)), from: 'init' };
  }
  return { at: isoDateTime(now), from: 'now' };
}

/** A session that starts this long after pixelriver init is a later session (init ran in an earlier one). */
const SESSION_AFTER_INIT_MS = 60_000;
/**
 * The hook heartbeat (hooks/index.mts): `{ "<Event>": { "at": ISO, "host": "…", "source"?: "…", "sessionAt"?: ISO,
 * "sessions"?: { "<host>": { "source"?: "…", "sessionAt"?: ISO } } } }`.
 */
export const HEARTBEAT_FILE = path.join('.pixelriver', 'hooks', 'heartbeat.json');

/**
 * The start of the latest session the hooks saw (the SessionStart heartbeat of the host that ran it last; a compaction
 * is not a new session, so after one it is the session start that host recorded, `sessionAt`), or null when no hook
 * has run here, the file cannot be read, or a compaction left no session start.
 */
export function lastSessionStart(projectRoot: string): string | null {
  try {
    const beats = JSON.parse(readFileSync(path.join(projectRoot, HEARTBEAT_FILE), 'utf8').replace(/^\uFEFF/, ''));
    const s = beats?.SessionStart ?? beats?.sessionStart;
    if (!s || typeof s !== 'object') return null;
    const mine = s.sessions && typeof s.sessions === 'object' ? s.sessions[s.host] : null;
    const at = mine && typeof mine === 'object' ? mine.sessionAt : s.source === 'compact' ? s.sessionAt : s.at;
    return isIsoDateTime(at) ? at : null;
  } catch {
    return null;
  }
}

/** A stretch this long with no sign of work is left out of the budget clock when work starts again (leaveOutIdle). */
export const IDLE_GAP_MIN = 60;
/** The budget.pauses reason of a stretch nobody worked. */
export const IDLE_REASON = 'nobody at work';
/**
 * The `.pixelriver` entries that change while nobody works, so they are no sign of work: the hooks' own records (their
 * heartbeat is read instead), waits that listen, an open Home tab, the Play window's sessions, the activity record and
 * caches.
 */
const NOT_WORK: ReadonlySet<string> = new Set(['hooks', 'listening', 'home-tab.json', 'play', 'activity.json', 'cache']);
/** Entries read in all at most, and of one folder (a folder of thousands of files leaves room for the rest). */
const WORK_SCAN_MAX = 5000;
const WORK_SCAN_PER_DIR = 500;
/** What a dev server logs while nobody works (.pixelriver/locks/dev-server-<port>.log): no sign of work. */
const SERVER_LOG = /^dev-server-.*\.log$/i;
/**
 * How deep under `.pixelriver` a change counts: a recipe run writes in .pixelriver/recipes/runs/<id>/, a gate under
 * .pixelriver/gate/, with no hook running meanwhile.
 */
const WORK_SCAN_DEPTH = 3;

/** The git folder of the repository that holds `root` (a `.git` folder, or the one a worktree's `.git` file names), or null. */
function gitDirOf(root: string): string | null {
  let dir = path.resolve(root);
  for (;;) {
    const dot = path.join(dir, '.git');
    try {
      if (statSync(dot).isDirectory()) return dot;
      const m = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(dot, 'utf8'));
      return m ? path.resolve(dir, m[1]) : null;
    } catch {
      // no .git here
    }
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/**
 * The time (ms) of the last sign of work in a project, or null when there is none: a hook run of any event and host
 * (the heartbeat), a change in `.pixelriver` down to WORK_SCAN_DEPTH (what the agent and PixelRiver's commands write
 * there, a recipe run or a gate in the background too; NOT_WORK at its top, dotfiles and temporary files left out), among
 * the top entries of `pixelriver/` and of the wiki (`wiki`: where project.json puts it), or of git's index or HEAD log
 * (of the repository that holds the project, a worktree's too). A host whose hooks did not run still leaves these, so
 * its work is not taken for idle time. `enough`: a sign this recent ends the search (nothing older can matter).
 */
export function lastWorkAt(root: string, { wiki = path.join(root, 'pixelriver', 'wiki'), enough = Infinity }: { wiki?: string; enough?: number } = {}): number | null {
  let last = -Infinity;
  const seen = (t: unknown) => {
    const n = typeof t === 'string' ? Date.parse(t) : typeof t === 'number' ? t : NaN;
    if (Number.isFinite(n) && n > last) last = n;
  };
  try {
    const beats: unknown = JSON.parse(readFileSync(path.join(root, HEARTBEAT_FILE), 'utf8').replace(/^\uFEFF/, ''));
    for (const beat of isRecord(beats) ? Object.values(beats) : []) {
      if (!isRecord(beat)) continue;
      seen(beat.at);
      for (const t of isRecord(beat.hosts) ? Object.values(beat.hosts) : []) seen(t);
    }
  } catch {
    // no heartbeat: no hook has run here
  }
  let left = WORK_SCAN_MAX;
  // breadth first, down to `depth`, at most `perDir` entries of each folder; `top`: names left out at the first level;
  // `newest`: the first level's names in reverse order (a recipe run's id starts with its time, so the newest come first)
  const walk = (dir: string, depth: number, { top = null, perDir = WORK_SCAN_PER_DIR, newest = false }: { top?: ReadonlySet<string> | null; perDir?: number; newest?: boolean } = {}) => {
    let level = [dir];
    for (let d = 1; d <= depth && level.length; d++) {
      const next: string[] = [];
      for (const at of level) {
        let list: Dirent[];
        try {
          list = readdirSync(at, { withFileTypes: true });
        } catch {
          continue;
        }
        if (newest && d === 1) list.sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
        let n = 0;
        for (const e of list) {
          if (last >= enough || left <= 0) return;
          if ((d === 1 && top?.has(e.name)) || e.name.startsWith('.') || /\.tmp$/i.test(e.name) || SERVER_LOG.test(e.name)) continue;
          if (n++ >= perDir) break;
          left--;
          const full = path.join(at, e.name);
          try {
            seen(statSync(full).mtimeMs);
          } catch {
            continue; // gone meanwhile
          }
          if (e.isDirectory()) next.push(full);
        }
      }
      level = next;
    }
  };
  const git = gitDirOf(root);
  for (const file of git ? [path.join(git, 'index'), path.join(git, 'logs', 'HEAD')] : []) {
    try {
      seen(statSync(file).mtimeMs);
    } catch {
      // no commit or no index yet
    }
  }
  // what runs in the background first (a recipe run's folder, a gate's), whatever the rest holds
  walk(path.join(root, '.pixelriver', 'recipes', 'runs'), 1, { newest: true });
  walk(path.join(root, '.pixelriver', 'gate'), 2);
  walk(path.join(root, 'pixelriver'), 1);
  walk(wiki, 1);
  walk(path.join(root, '.pixelriver'), WORK_SCAN_DEPTH, { top: NOT_WORK });
  return Number.isFinite(last) ? last : null;
}

/**
 * The stretch to leave out of a running budget clock when work starts again: from the last sign of work (or the
 * budget's start, or the end of the last stretch or owner's pause left out, whichever is latest) to now, in whole minutes, when that is
 * IDLE_GAP_MIN or more; never more paused minutes in all than have passed since the start. Null for a budget that is
 * not running (none, no start, done), with no sign of work at all, and for a shorter stretch.
 */
export function idlePause(project: Record<string, unknown> | null | undefined, lastWork: number | null, now: Date): { minutes: number; from: string } | null {
  const b = budgetOf(project);
  if (!b || !b.startedAt || b.doneAt || lastWork === null) return null;
  const start = Date.parse(b.startedAt);
  const pauses = field(project?.budget, 'pauses');
  const had: unknown[] = Array.isArray(pauses) ? pauses : [];
  const leftOut = had.map((p) => (isRecord(p) && (p.reason === IDLE_REASON || p.reason === HOLD_REASON) && typeof p.at === 'string' ? Date.parse(p.at) : NaN)).filter(Number.isFinite);
  const from = Math.max(lastWork, start, ...leftOut);
  const t = now.getTime();
  const minutes = Math.min(Math.floor((t - from) / 60000), Math.floor((t - start) / 60000 - b.pausedMinutes));
  return minutes >= IDLE_GAP_MIN ? { minutes, from: isoDateTime(new Date(from)) } : null;
}

// ---------------------------------------------------------------------------------------------
// Host limits (Copilot: AI credits and parallel agents)

/** The least `/limits set max-ai-credits` Copilot CLI accepts (copilot help limits). */
const COPILOT_MIN_AI_CREDITS = 30;
/** Agents one workflow runs at most: under the host's medium size guideline of 10. */
const WORKFLOW_MAX_AGENTS = 9;

/**
 * The lines `pixelriver budget` adds for a host with its own spend and fan-out limits: Copilot CLI or VS Code gets the
 * maxParallelAgents cap (also under /fleet and autopilot) and the `/limits set max-ai-credits` command; the
 * workflows.defaultLimits values only when the host profile reports dynamic workflows. Empty for any other host.
 * @param caps the report's caps
 * @param profile host.mts detectHost()
 */
export function hostLimitLines(caps: Record<string, any>, profile: { host?: string; workflows?: string; maxParallelAgents?: number } | null): string[] {
  if (!profile || !/^copilot/.test(String(profile.host ?? ''))) return [];
  const hostMax = isFiniteNumber(profile.maxParallelAgents) && profile.maxParallelAgents > 0 ? profile.maxParallelAgents : Infinity;
  const agents = Math.min(caps.maxParallelAgents ?? MAX_PARALLEL_AGENTS, hostMax);
  const lines = [
    `copilot: at most ${agents} background agents at once (budget.caps.maxParallelAgents), also under /fleet and autopilot; the caps above hold there too`,
    `copilot: bound this session's AI credits with /limits set max-ai-credits <n> (at least ${COPILOT_MIN_AI_CREDITS}; subagents share the session's limit); PixelRiver has not measured credits per build hour yet, so take n from the allowance the user gives this build`,
  ];
  if (profile.workflows === 'allowed') lines.push(`copilot: dynamic workflows: workflows.defaultLimits maxTotalSubagents=${WORKFLOW_MAX_AGENTS} (under 10 agents per workflow, the review's size guideline) and maxAiCredits within the session's n`);
  return lines;
}

// ---------------------------------------------------------------------------------------------
// Suggesting the content and, for a time the owner named, the budget

/** Minutes of a small complete first playthrough per genre (pixelriver-new-game references/genre-content.md). */
export const GENRE_PLAYTIME: Readonly<Record<string, number>> = Object.freeze({
  runner: 5,
  'one-button': 3,
  arena: 5,
  match3: 6,
  'logic-puzzle': 8,
  survivors: 6,
  platformer: 5,
  roguelite: 8,
  'tower-defense': 8,
  'top-down': 6,
  racing: 6,
  card: 8,
  'puzzle-adventure': 10,
  exploration: 8,
  story: 10,
  cozy: 10,
  sandbox: 10,
  generic: 5,
});
/**
 * The first playthrough each shape of work (design/scope.md) asks for, in minutes; null: the genre's, at the genre
 * standard. None names hours: a time budget is the owner's.
 */
export const SHAPE_PLAYTIME: Readonly<Record<string, number | null>> = Object.freeze({
  'full-game': null,
  'vertical-slice': 3,
  demo: 3,
  staged: 3,
  exploration: 2,
});

/**
 * What to build and, when the owner named a time, the budget for it: from the shape of work and genre, and any hours
 * or playtime the owner or brief gave. With no hours named there is no budget (`hours` and `command` null) and a full
 * game gets the genre-standard content; a demo, a slice or a short playtime asked for keeps the small complete set.
 */
export function suggestBudget({ genre, shape, hours, playtime }: { genre?: string; shape?: string; hours?: number; playtime?: number } = {}) {
  const g = genre && Object.hasOwn(GENRE_PLAYTIME, genre) ? genre : 'generic';
  const s = shape && Object.hasOwn(SHAPE_PLAYTIME, shape) ? shape : 'full-game';
  const shapePlay = SHAPE_PLAYTIME[s];
  if (!isFiniteNumber(hours)) {
    const p = isFiniteNumber(playtime) ? playtime : shapePlay;
    return {
      hours: null, playtimeMinutes: p, genre: g, shape: s, contentTier: tierFor(p, null),
      why: ['nobody named a time, so there is no budget: build with the open-ended rules (pixelriver budget) and set hours only when the owner names them'],
      command: null,
    };
  }
  const genrePlay = Math.min(GENRE_PLAYTIME[g], shapePlay ?? Infinity);
  const why = [];
  let p: number;
  if (isFiniteNumber(playtime)) {
    p = playtime;
    why.push('both given');
  } else {
    p = hours < 2 ? Math.min(genrePlay, 3) : hours <= 4 ? genrePlay : hours <= 8 ? Math.min(genrePlay * 2, 15) : Math.min(genrePlay * 3, 30);
    why.push(`playtime from the ${fmtHours(hours)} you were given and the ${g} genre`);
  }
  why.push('17 hands-off builds: 4-hour budgets finished small, complete games of about 5 min in 91-211 min, and more playtime added content time, not quality');
  return { hours, playtimeMinutes: p, genre: g, shape: s, contentTier: tierFor(p, hours), why, command: `pixelriver project set budget.hours=${hours} budget.playtimeMinutes=${p} budget.by=user` };
}
