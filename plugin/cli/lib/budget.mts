// The time budget: pixelriver/project.json `budget` (build hours, first-playthrough minutes and the clock) and the caps PixelRiver
// derives from it for the critic, the done audit, the fun pass, tuning and content. The agent may override a cap
// (`budget.caps.<name>`, with a logged reason), except where that moves the schedule's quality window earlier:
// lowering `budget.caps.lastRoundAt` or `budget.floorAt` below its derived default, or raising
// `budget.caps.criticRoundMinLeft` so far that the last round's window opens sooner, takes the user's own words
// (`--user-approved`), recorded in `budget.approvals`; so does cutting a running clock short (fewer `budget.hours`, a
// cleared budget, an earlier `budget.startedAt`, fewer `budget.pausedMinutes`). Lint and `pixelriver status` read the
// result. No `budget.hours`: the open-ended rules (OPEN_CAPS), and no clock. Every time here is in budget minutes
// (elapsed less budget.pausedMinutes), so a pause moves the schedule, the quality floor and the last critic round alike.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import type { Dirent } from 'node:fs';
import path from 'node:path';
import { isIsoDateTime, isoDateTime } from './dates.mts';
import { field, isFiniteNumber, isInt, isRecord } from './guards.mts';
import { count } from './output.mts';

/** The settings `budget` may hold (`pixelriver project set budget.<key>=…` refuses any other). */
export const BUDGET_KEYS = Object.freeze(['hours', 'playtimeMinutes', 'startedAt', 'pausedMinutes', 'pauses', 'doneAt', 'by', 'floorAt', 'caps', 'forced', 'approvals']);
/** The records PixelRiver writes into `budget` (the user's words, quoted through --reason / --user-approved): never set by hand. */
export const RECORD_KEYS = Object.freeze(['forced', 'approvals']);
/** Most `budget.pauses` entries (`pixelriver budget pause --reason` adds one per pause). */
export const MAX_PAUSES = 500;
/** Most `budget.forced` and `budget.approvals` entries. */
const MAX_RECORDS = 100;
/** The pause reason `pixelriver project set` records for the time a game stood at done before it was reopened. */
export const IDLE_AFTER_DONE = 'idle after done';
/**
 * The budget settings that move the quality window, which only the user moves earlier (`--user-approved "<the user's
 * words>"`): floorAt and caps.lastRoundAt below their derived default, caps.criticRoundMinLeft raised until the last
 * round's window opens before its derived start.
 */
const WINDOW_KEYS = Object.freeze(['floorAt', 'caps.lastRoundAt', 'caps.criticRoundMinLeft']);
/** The clock settings only the user cuts short while the clock runs: fewer hours, an earlier start, fewer paused minutes. */
const CLOCK_KEYS = Object.freeze(['hours', 'startedAt', 'pausedMinutes']);
/** Every `budget.approvals` key. */
export const APPROVAL_KEYS = Object.freeze([...WINDOW_KEYS, ...CLOCK_KEYS]);
/**
 * Minutes before Finishing time (finishingMinute) above which a build past the quality floor with dimensions below the bar keeps
 * building them: the floor is the earliest finish, not the trigger (a build must not finish at the floor with dimensions below the bar).
 */
export const KEEP_BUILDING_MIN = 45;
/**
 * Minutes before the quality floor from which tuning gets one more pass (a fast build's sanctioned use of spare time);
 * never under SHORT_BUDGET_MIN, where that window closes before tuning can start (0:12 of 1 h) and the printed cap
 * would drop by one partway.
 */
export const TUNING_BONUS_MIN = 30;
/**
 * A budget under this many minutes is short: one critic round with no last-round window, no fun pass, one tuning pass,
 * one correctness review, and Finishing 15 minutes before the end, never before the quality floor's default 70%
 * (finishingMinute: under 50 minutes that floor comes later).
 */
export const SHORT_BUDGET_MIN = 120;
/** Finishing starts this many minutes before the end at the latest (0:45 of a 1-hour budget). */
const FINISHING_LEFT_MIN = 15;
/** Where the target match is checked when the critic rounds are spent before the floor. */
export const TARGET_MATCH_HINT = 'the target match: pixelriver compare <capture.png> pixelriver/wiki/art/targets/<frame>.png';
/** Who set the budget: the user (asked in the interview), the brief (stated in the request), or the agent. */
export const BUDGET_BY = Object.freeze(['user', 'brief', 'agent']);
/** The content tiers of pixelriver-new-game references/genre-content.md. */
export const CONTENT_TIERS = Object.freeze(['small-complete', 'genre-standard']);
/** Rounds the critic pass runs at most with no budget (pixelriver-build Finishing 4). */
export const CRITIC_MAX_ROUNDS = 4;
/** A first playthrough this long or shorter gets the small complete content tier. */
export const SMALL_TIER_MAX_MINUTES = 10;
/** Finishing starts at this share of the budget (3.5 h of 4), or sooner under 2 h (finishingMinute): stop adding anything. */
export const FINISHING_AT = 0.875;
/**
 * The quality floor's default share of the budget (3:30 of 5 h; `budget.floorAt` sets it in budget minutes): stage
 * finishing or done waits for it unless the early-finish exception applies (floorException) (without it a build can finish
 * at 3.5 h of 5 or earlier with dimensions below 8, leaving the rest of the budget unused).
 */
export const QUALITY_FLOOR_AT = 0.7;
/** The last critic round's default earliest start, as a share of the budget (3:00 of 5 h): it rates the shipped game. */
export const LAST_ROUND_AT = 0.6;
/** A budget this many minutes or more derives 4 critic rounds (3 are too few for a 5-hour build). */
const FOUR_ROUNDS_FROM_MIN = 300;
/** The critic bar with no raise (wiki.mts CRITIC_BAR). */
const DEFAULT_BAR = 8;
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
  lastRoundAt: int(0, 60000, 'budget minutes before which the last critic round does not start, so it rates the shipped game (0: any time; below the budget)'),
  agentMinutes: int(1, 240, 'time box of each background agent (critic, auditor, judge, sweep)'),
  funPass: oneOf(['required', 'optional', 'skip'], 'the fun pass (under a budget beside round 2 or before the last critic round, never after it)'),
  funPassMinutes: int(1, 240, 'time box of the fun pass'),
  funPassRuns: int(1, 20, 'one-shot `playtest script --preview` runs in the fun pass'),
  reviews: int(1, 10, 'correctness reviews per build, each in the background, boxed to about 10 minutes'),
  auditors: int(1, 3, 'fresh auditors per done audit'),
  auditReruns: int(0, 5, 're-audits, each only after fixing a blocker and scoped to that fix'),
  tuningPasses: int(0, 10, 'difficulty tuning passes'),
  sweepSeeds: int(1, 100, 'seeds per bot sweep'),
  contentTier: oneOf(CONTENT_TIERS, 'the content set (pixelriver-new-game references/genre-content.md)'),
  maxParallelAgents: int(1, 20, 'background agents running at once, also under Ultracode, Codex Ultra, Copilot /fleet or autopilot (Copilot Pro documents 4)'),
});

/** Background agents at once by default: Copilot Pro's documented concurrency, and the calibrated fan-out. */
export const MAX_PARALLEL_AGENTS = 4;

/** The rules with no budget set: 2-3 critics, up to 4 rounds, the fun pass before done. */
export const OPEN_CAPS: Readonly<Record<string, number | string | null>> = Object.freeze({
  criticsPerRound: 2,
  criticMaxRounds: CRITIC_MAX_ROUNDS,
  criticRoundMinLeft: null,
  lastRoundAt: null,
  agentMinutes: 15,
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
 * fixes, the last not before 3:00 (lastRoundAt); Finishing from the quality floor at 3:30 unless every dimension is 8+;
 * stop adding at 4:23, then only Finishing 5-8).
 */
export const PHASES = Object.freeze([
  Object.freeze({ id: 'setup', end: 0.083, target: 'design, target frames and the scaffold done' }),
  Object.freeze({ id: 'core', end: 0.25, target: 'M1 playable end to end, committed' }),
  Object.freeze({ id: 'content', end: 0.625, target: 'content, art and audio in; then quality work: critic rounds and their fixes' }),
  Object.freeze({ id: 'critic', end: FINISHING_AT, target: 'quality work: critic rounds and their fixes (the last in its window); Finishing from the quality floor unless every dimension is 8+; then stop adding' }),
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
 * that is sooner (under 2 h: 0:45 of 1 h, 1:15 of 1.5 h; both give 1:45 at 2 h), never before the default quality floor.
 */
export function finishingMinute(total: number) {
  return Math.max(Math.round(total * QUALITY_FLOOR_AT), Math.min(Math.round(total * FINISHING_AT), total - FINISHING_LEFT_MIN));
}

/** The budget minute a phase ends at in a `total`-minute budget: its share, the quality work's at Finishing time. */
function phaseEnd(p: { id: string; end: number }, total: number) {
  return p.id === 'critic' ? finishingMinute(total) : Math.round(total * p.end);
}

/** The content and quality-work targets of a build with one critic round (under 2 h): no last round, no window. */
const ONE_ROUND_TARGETS: Readonly<Record<string, string>> = Object.freeze({
  content: 'content, art and audio in; then quality work: the critic round and its fixes',
  critic: 'quality work: the critic round and its fixes; Finishing from the quality floor unless every dimension is 8+; then stop adding',
});

/**
 * A phase's target in the schedule: PHASES', with the critic pass waived (floorException `waived`) WAIVED_TARGETS', with
 * one critic round (`rounds` 1) ONE_ROUND_TARGETS'; setup's, when the target frames need an image service
 * (`framesOptional`: framesNeedImages), SETUP_FRAMES_NEED_IMAGES.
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
 * 30 of 4 hours), the done audit at least one auditor's box (`agentMinutes`) while the ship checks keep PHASE_CAP_MIN;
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
  const box = Math.min(agentMinutes, reserve - PHASE_CAP_MIN);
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
  doneAt: string | null; by: string | null; floorAt: number | null; caps: Record<string, any>;
} | null {
  const b = project?.budget;
  if (!b || typeof b !== 'object' || Array.isArray(b) || !isFiniteNumber(b.hours) || b.hours <= 0) return null;
  return {
    hours: b.hours,
    playtimeMinutes: isFiniteNumber(b.playtimeMinutes) && b.playtimeMinutes > 0 ? b.playtimeMinutes : null,
    startedAt: isIsoDateTime(b.startedAt) ? b.startedAt : null,
    pausedMinutes: isFiniteNumber(b.pausedMinutes) && b.pausedMinutes > 0 ? b.pausedMinutes : 0,
    doneAt: isIsoDateTime(b.doneAt) ? b.doneAt : null,
    by: BUDGET_BY.includes(b.by) ? b.by : null,
    // a floor at or past the budget (a hand edit) is no floor: the default applies
    floorAt: isFiniteNumber(b.floorAt) && b.floorAt > 0 && b.floorAt < Math.round(b.hours * 60) ? b.floorAt : null,
    caps: b.caps && typeof b.caps === 'object' && !Array.isArray(b.caps) ? b.caps : {},
  };
}

/** The caps that place the last critic round's window (any caps set has them, and more). */
type CapWindow = { lastRoundAt?: unknown; criticRoundMinLeft?: number | null; [cap: string]: unknown };
/** The budget budgetOf reads. */
type Budget = NonNullable<ReturnType<typeof budgetOf>>;

/** The quality floor in budget minutes: `budget.floorAt`, else 70% of the budget (210 of 300); null with no budget. */
export function qualityFloorAt(b: Budget): number;
export function qualityFloorAt(b: Budget | null | undefined): number | null;
export function qualityFloorAt(b: Budget | null | undefined): number | null {
  return b ? (b.floorAt ?? defaultFloorAt(b)) : null;
}
/** The default quality floor: 70% of the budget, in budget minutes. */
const defaultFloorAt = (b: Budget) => Math.round(b.hours * 60 * QUALITY_FLOOR_AT);

/** The content tier for a first playthrough of `playtime` minutes (none given: from the hours). */
export function tierFor(playtime: unknown, hours: unknown) {
  if (isFiniteNumber(playtime)) return playtime <= SMALL_TIER_MAX_MINUTES ? 'small-complete' : 'genre-standard';
  return isFiniteNumber(hours) && hours <= 4 ? 'small-complete' : 'genre-standard';
}

/**
 * The caps for a budget (null: OPEN_CAPS), with the agent's valid overrides (`budget.caps`) applied.
 */
export function deriveCaps(b: ReturnType<typeof budgetOf>): Record<string, any> & { overridden: string[] } {
  if (!b) return { ...OPEN_CAPS, overridden: [] };
  const minutes = b.hours * 60;
  const small = minutes <= 360;
  const short = minutes < SHORT_BUDGET_MIN;
  const derived: Record<string, unknown> = {
    criticsPerRound: 1,
    criticMaxRounds: short ? 1 : minutes < FOUR_ROUNDS_FROM_MIN ? 3 : 4,
    criticRoundMinLeft: clamp(Math.round(minutes * 0.3125), 30, 150),
    lastRoundAt: null, // set below, from the round cap in force
    agentMinutes: small ? 10 : 15,
    funPass: short ? 'skip' : 'optional',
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
  const overridden: string[] = [];
  for (const [name, value] of Object.entries(b.caps ?? {})) {
    if (value === null || value === undefined || !Object.hasOwn(CAP_SPECS, name) || capProblem(name, value)) continue;
    if (name === 'lastRoundAt' && value >= minutes) continue; // at or past the budget (a hand edit): never
    derived[name] = value;
    overridden.push(name);
  }
  if (!overridden.includes('lastRoundAt')) derived.lastRoundAt = lastRoundDefault(minutes, derived.criticMaxRounds);
  return { ...derived, overridden };
}

/**
 * The last critic round's derived earliest start under a round cap of `rounds`: 60% of the budget, or 0 (no window)
 * with one round, which is round 1 and runs while it fits.
 */
function lastRoundDefault(minutes: number, rounds: unknown) {
  return isFiniteNumber(rounds) && rounds >= 2 ? Math.round(minutes * LAST_ROUND_AT) : 0;
}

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

/**
 * Budget minutes from which the last critic round may start (`lastRoundAt`), or earlier when a round needs more time
 * left than the budget would have by then (so its window never closes before it opens); null when unset or 0.
 */
export function lastRoundStart(caps: CapWindow | null | undefined, clock: { total?: unknown } | null | undefined) {
  if (!isFiniteNumber(caps?.lastRoundAt) || caps.lastRoundAt <= 0 || !isFiniteNumber(clock?.total)) return null;
  return Math.max(0, Math.min(caps.lastRoundAt, clock.total - (caps.criticRoundMinLeft ?? 0)));
}

/**
 * The window the last critic round starts in, in budget minutes: `from` (lastRoundStart) to `by`, the last minute a
 * round still fits (`criticRoundMinLeft` left: 3:00-3:26 of 5 h). Null with no lastRoundAt, or when no round ever fits.
 */
export function lastRoundWindow(caps: CapWindow, clock: { total: number } | null): { from: number; by: number } | null {
  const from = lastRoundStart(caps, clock);
  if (from === null) return null;
  // lastRoundStart is null unless clock?.total is a finite number
  const by = clock!.total - (isFiniteNumber(caps.criticRoundMinLeft) ? caps.criticRoundMinLeft : 0);
  return by < from ? null : { from, by };
}

/** How many of the last round's lowest dimensions windowWork names. */
const WINDOW_WORK_DIMS = 3;

/**
 * What the minutes before the last critic round's window are for, named so a wait on it is never empty: the logged
 * round's fixes still open, then the lowest dimensions below the bar (`below`: the last round's, lowest first) and the
 * lowest target-check gaps. The packet's refusal, `pixelriver budget`, lint and the Stop hook all say it.
 */
export function windowWork(rounds: number, below: Array<{ dim: string; score: number | null }> = []): string {
  const low = below.filter((d): d is { dim: string; score: number } => typeof d?.score === 'number').sort((a, b) => a.score - b.score).slice(0, WINDOW_WORK_DIMS);
  const dims = low.length ? `the lowest critic dimensions' Mandatory-first changes (${low.map((d) => `${d.dim} ${d.score}`).join(', ')})` : "the lowest critic dimensions' Mandatory-first changes";
  return `round ${rounds}'s fixes still open, then ${dims} and the lowest target-check gaps (pixelriver targets check)`;
}

/** A critic dimension and its score (null: not scored). */
type DimScore = { dim: string; score: number | null };
/** The caps a budget derives (deriveCaps). */
type Caps = ReturnType<typeof deriveCaps>;
/** Whether another critic round may start (nextCriticRound); `notBefore` and `startBy` come together. */
type CriticRound = { fits: boolean; why: string; notBefore?: undefined; startBy?: number } | { fits: false; why: string; notBefore: number; startBy: number };

/**
 * May another critic round start, after `rounds` logged rounds? With no budget (or an unknown clock) round 1 always may
 * (Finishing needs a critic log). Under a budget, round 1 may only before Finishing is due (finishingMinute): a build that reaches
 * Finishing without one skips it and records the gap. A later round only below the round cap and, under a budget, with
 * at least `criticRoundMinLeft` minutes left; the last round (the cap) not before `lastRoundAt`, so it rates the shipped
 * game: until then `notBefore` says when, and `startBy` (until the round is logged) the last minute it still fits (never
 * for round 1, nor for a game marked done), and `why` names the work for the minutes until it opens (windowWork, from
 * `lastRound`: the last logged round's dimensions below the bar).
 */
export function nextCriticRound(caps: Caps, clock: BudgetClock | null | undefined, rounds: number, lastRound: { below?: Array<DimScore> } | null = null): CriticRound {
  const n = rounds + 1;
  if (rounds >= caps.criticMaxRounds) return { fits: false, why: `round cap reached: ${rounds} of ${caps.criticMaxRounds} rounds run` };
  if (!clock) return { fits: true, why: rounds === 0 ? 'round 1 always runs' : `round ${n} of at most ${caps.criticMaxRounds}` };
  if (!clock.known) return { fits: true, why: `round ${n} of at most ${caps.criticMaxRounds} (the budget clock is unknown: no budget.startedAt)` };
  if (clock.past) return { fits: false, why: `past the budget: ${clock.elapsed} of ${clock.total} min used` };
  if (rounds === 0) {
    if (clock.finishingDue) return { fits: false, why: `Finishing is due (${clock.elapsed} of ${clock.total} min used, Finishing from ${fmtClock(clock.finishingAt)}): too late for round 1` };
    return { fits: true, why: `round 1 fits until Finishing at ${fmtClock(clock.finishingAt)} (${clock.finishingAt - clock.elapsed} min from now)` };
  }
  const win = n === caps.criticMaxRounds && !clock.done ? lastRoundWindow(caps, clock) : null;
  if (win && clock.elapsed < win.from) {
    const why = `too early for the last critic round: next at ${fmtClock(win.from)} budget time (${win.from - clock.elapsed} min from now), start it by ${fmtClock(win.by)} (a round needs ${caps.criticRoundMinLeft} min left); until then build, never wait on the window: ${windowWork(rounds, lastRound?.below ?? [])}`;
    return { fits: false, notBefore: win.from, startBy: win.by, why };
  }
  if (clock.left < caps.criticRoundMinLeft) return { fits: false, why: `${clock.left} min left and a round needs ${caps.criticRoundMinLeft}` };
  const last = win ? `, the last: start it by ${fmtClock(win.by)} budget time` : '';
  return { fits: true, ...(win ? { startBy: win.by } : {}), why: `${clock.left} min left, a round needs ${caps.criticRoundMinLeft}; round ${n} of at most ${caps.criticMaxRounds}${last}` };
}

// ---------------------------------------------------------------------------------------------
// The quality floor: Finishing waits for it unless the last critic round has every dimension at the bar, or every round
// is spent and each dimension below has a Could not raise row, or the critic pass is waived (an accepted "n/a:")

/**
 * The last critic round as wiki.mts criticLastRound reads it: its number, bar, dimensions below it and Could not raise
 * rows; `waived` (round 0) the reason of an accepted waiver of the critic pass.
 */
type CriticLast = { n: number; bar: number; below: Array<{ dim: string; score: number | null }>; couldNotRaise?: string[]; capped?: Array<{ dim: string; score: number | null; quote: string }>; waived?: string };

/** "audio 7.5, uiUx 7 below 8; not scored: mobileReadiness" for a last round's dimensions below the bar. */
function belowText(e: { bar: number; below: Array<DimScore> }) {
  const scored = e.below.filter((d) => d.score !== null).map((d) => `${d.dim} ${d.score}`);
  const unscored = e.below.filter((d) => d.score === null).map((d) => d.dim);
  return [scored.length ? `${scored.join(', ')} below ${e.bar}` : '', unscored.length ? `not scored: ${unscored.join(', ')}` : ''].filter(Boolean).join('; ');
}

/**
 * The early-finish exception in words (floorException), for the lines that name it: "the last critic round has every
 * dimension at 8+, or every critic round is spent and each dimension below has a Could not raise row, or the critic
 * pass is waived ("n/a: <reason>" that lint accepts)".
 */
export const earlyFinishRule = (bar: number) => `the last critic round has every dimension at ${bar}+, or every critic round is spent and each dimension below has a Could not raise row, or the critic pass is waived ("n/a: <reason>" that lint accepts)`;

/**
 * Does the last critic round (by number) let Finishing start before the floor: all 13 dimensions scored at the bar or
 * above, or (`spent`: every critic round is spent) each dimension still below with a filled Could not raise row? An
 * accepted waiver of the critic pass (`waived`) does too, and the result says `waived`: no round is due, so the floor
 * has nothing to wait for.
 * `last` is wiki.mts `criticLastRound` (`{ n, bar, below: [{ dim, score|null }] }`), null when none is logged.
 */
export function floorException(last: CriticLast | null, { spent = false }: { spent?: boolean } = {}): { applies: boolean; round: number | null; bar: number; below: Array<{ dim: string; score: number | null }>; why: string; waived?: true } {
  if (!last) return { applies: false, round: null, bar: DEFAULT_BAR, below: [], why: 'no critic round logged' };
  if (last.waived) return { applies: true, waived: true, round: null, bar: last.bar ?? DEFAULT_BAR, below: [], why: `the critic pass is waived ("n/a: ${oneLine(last.waived).slice(0, 80)}", accepted by design/scope.md's Shape of work)` };
  const e = { round: last.n, bar: last.bar ?? DEFAULT_BAR, below: last.below ?? [] };
  // a dimension the brief caps (wiki.mts briefCaps) below the bar is met at its cap: named, so the waiver shows
  const held = (last.capped ?? []).map((c) => `${c.dim} ${c.score ?? 'not scored'} capped by the brief ("${c.quote.slice(0, 60)}")`);
  const capText = held.length ? `; ${held.join(', ')}` : '';
  if (!e.below.length) return { ...e, applies: true, why: `round ${e.round} has every dimension at ${e.bar}+${capText}` };
  // every critic round is spent and each dimension still below has a filled Could not raise row: waiting for the floor
  // would buy nothing the rows do not already say could not be raised
  const rows = new Set(Array.isArray(last.couldNotRaise) ? last.couldNotRaise : []);
  if (spent && e.below.every((d) => d.score !== null && rows.has(d.dim))) return { ...e, applies: true, why: `round ${e.round}: ${belowText(e)}, every critic round is spent and each has a Could not raise row${capText}` };
  return { ...e, applies: false, why: `round ${e.round}: ${belowText(e)}${capText}` };
}

/** The quality floor of a budget on its clock (qualityFloor); `spent`: every critic round is spent (floorException). */
type FloorBase = { at: number; defaultAt: number; overridden: boolean; spent: boolean; exception: ReturnType<typeof floorException> };
export type QualityFloor = (FloorBase & { known: false; passed: false; toGo: null }) | (FloorBase & { known: true; passed: boolean; toGo: number });
/**
 * The quality floor of a budget on its clock: `at` (budget minutes), `passed`, `toGo` (minutes until it) and the
 * early-finish exception; `known: false` when the clock is. Null with no budget. The rounds are spent once the last
 * logged round is past the round cap (the scoped extra round ran) or at it with no extra round fitting, and only once
 * the clock is in the last round's window (lastRoundStart: budget.caps.lastRoundAt): rounds logged early spend nothing.
 */
export function qualityFloor(b: Budget, clock: BudgetClock | null | undefined, last?: CriticLast | null): QualityFloor;
export function qualityFloor(b: Budget | null | undefined, clock: BudgetClock | null | undefined, last?: CriticLast | null): QualityFloor | null;
export function qualityFloor(b: Budget | null | undefined, clock: BudgetClock | null | undefined, last: CriticLast | null = null): QualityFloor | null {
  if (!b) return null;
  const at = qualityFloorAt(b);
  const defaultAt = defaultFloorAt(b);
  const set = { at, defaultAt, overridden: at !== defaultAt };
  const caps = deriveCaps(b);
  const windowFrom = lastRoundStart(caps, clock);
  const inWindow = windowFrom === null || (isFiniteNumber(clock?.elapsed) && clock.elapsed >= windowFrom);
  const spent = last !== null && clock?.known === true && inWindow && (last.n > caps.criticMaxRounds || (last.n === caps.criticMaxRounds && !extraCriticRound(caps, clock, last.n, last).fits));
  const exception = floorException(last, { spent });
  if (!clock?.known) return { ...set, known: false, passed: false, toGo: null, spent, exception };
  return { ...set, known: true, passed: clock.elapsed >= at, toGo: Math.max(0, Math.ceil(at - clock.elapsed)), spent, exception };
}

/**
 * The note `pixelriver project set` prints when `budget.floorAt` (set now, or under a budget whose hours changed) is below
 * the default 70%. Set now, it took the user's words (`approved`: they are recorded in budget.approvals); left below
 * the default by more hours, it asks for a logged reason. Null otherwise.
 * @param project as it will be written
 */
export function floorLoweredNote(project: Record<string, any>, { approved = null }: { approved?: string | null } = {}) {
  const b = budgetOf(project);
  if (!b || b.floorAt === null || b.floorAt >= defaultFloorAt(b)) return null;
  const head = `quality floor lowered to ${fmtClock(b.floorAt)} budget time (budget.floorAt; the default is ${fmtClock(defaultFloorAt(b))})`;
  return approved ? `${head} with the user's approval ("${approved}"), recorded in budget.approvals` : `${head}: log why (pixelriver wiki log)`;
}

// ---------------------------------------------------------------------------------------------
// The user's approval: the quality window (budget.floorAt, budget.caps.lastRoundAt) and a stage set before the floor

/** The phrase an approval or a stage refusal gives for the user's own words. */
export const USER_APPROVAL_FORM = '--user-approved "<the user\'s words>"';
/** The phrase a stage refusal gives for a stage the user asked for before the quality floor. */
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
 * is given that does not quote the user, or the words are only the round cap ("round cap reached" is never a reason; a
 * request that also mentions the rounds, "the rounds are done for today, ship it", is the user's).
 */
export function userApproval({ reason = null, userApproved = null }: { reason?: string | null; userApproved?: string | null } = {}): { words: string | null; error: string | null } {
  const fromFlag = typeof userApproved === 'string' && userApproved.trim() ? oneLine(userApproved) : null;
  const fromReason = typeof reason === 'string' && reason.trim() ? userWordsOf(reason) : null;
  if (!fromFlag && typeof reason === 'string' && reason.trim() && !fromReason) {
    return { words: null, error: `--reason must quote the user's own request, ${USER_REASON_FORM}: a reason of your own (the round cap, the budget, spare time) does not move the quality window` };
  }
  const words = fromFlag ?? fromReason;
  if (words && capOnly(words)) {
    return { words: null, error: `"${words}" names the critic round cap: a round cap reached is never a reason to move the quality window or finish early (quote what the user asked for, not the cap); fix the last round's items until the floor, then ${TARGET_MATCH_HINT}` };
  }
  return { words: words ?? null, error: null };
}

/**
 * The newest `budget.forced` entry for a stage (finishing or done), or null.
 */
export function forcedEntry(project: Record<string, any> | null, stage: string): { stage: string; atMin: number; reason: string; userApproved: string | boolean } | null {
  const list = Array.isArray(project?.budget?.forced) ? project.budget.forced : [];
  return [...list].reverse().find((f) => f && typeof f === 'object' && f.stage === stage) ?? null;
}

/** "Finishing forced at 117 budget min: ", "Stage done forced: ": the head of a logged forced-stage line. */
const FORCED_HEAD_RE = /^\s*(?:stage\s*(?:=\s*)?)?(?:finishing|done)\s+(?:was\s+)?forced\b[^:]*:\s*/i;
/** "143 budget min", "2:30 budget time": a time on the budget clock, not the budget given as a reason. */
const BUDGET_TIME_RE = /\b\d+(?::\d{2})?\s*budget\s*(?:min(?:ute)?s?|time)\b/gi;
/** Idling to the floor, spare time, nothing left to do: the budget as the reason, in other words. */
const IDLE_RE = /\b(?:idl(?:e|ing)|spare\s+time|nothing\s+(?:left|else)\s+to\s+do|feature[- ]complete|time\s+(?:goes|went)\s+to)\b/i;
/** "the user asked …", "the owner's request": a logged reason that reports the user's request. */
const USER_ASKED_RE = /\b(?:the\s+)?(?:user|owner)\b[^.;]{0,40}\b(?:asked|said|wants?|wanted|told|requested|approved|agreed|chose)\b|\b(?:user|owner)'s\s+(?:request|words|call|ok|approval)\b/i;

/**
 * What a forced stage's reason rests on (lint finish-before-floor): `user` (the user's words: "user: …", also after a
 * logged "Finishing forced: " head, unless they are only the round cap; or a reason that reports the user's request and
 * cites neither the round cap nor the budget), `cap` (the critic round cap), `budget` (the time limit, spare time,
 * idling to the floor), `none` (no reason), else `other`. In the agent's own words the round cap and the budget win
 * over a mention of the user ("the user asked for 3 levels; all are in, rounds spent" is `cap`).
 */
export function forcedReasonKind(text: string | null | undefined): 'user' | 'cap' | 'budget' | 'none' | 'other' {
  const t = String(text ?? '').trim();
  if (!t) return 'none';
  const words = userWordsOf(t) ?? userWordsOf(t.replace(FORCED_HEAD_RE, ''));
  if (words !== null) return capOnly(words) ? 'cap' : 'user';
  const own = t.replace(BUDGET_TIME_RE, '');
  if (ROUND_CAP_RE.test(own)) return 'cap';
  if (citesBudget(own) || IDLE_RE.test(own)) return 'budget';
  if (USER_ASKED_RE.test(own)) return 'user';
  return 'other';
}

/** Why a forced stage's reason is no user request and cites only caps or the budget (or there is none), else null. */
export function forcedReasonProblem(text: string | null | undefined) {
  const problems: Partial<Record<ReturnType<typeof forcedReasonKind>, string>> = { none: 'no reason recorded', cap: 'it names the critic round cap', budget: 'it cites the budget, not a user request' };
  return problems[forcedReasonKind(text)] ?? null;
}

/** budget.approvals entries (the user's words for a window setting or a clock cut short), as written. */
export function approvalsOf(project: Record<string, unknown> | null | undefined) {
  const list = field(project?.budget, 'approvals');
  return Array.isArray(list) ? list.filter((a) => a && typeof a === 'object' && !Array.isArray(a)) : [];
}

/** The caps a budget derives with none of the agent's overrides. */
const derivedCaps = (b: Budget) => deriveCaps({ ...b, caps: {} });
/** Budget minutes from which the last critic round may start under `caps` (lastRoundStart on the budget's total). */
const windowStartOf = (b: Budget, caps: CapWindow) => lastRoundStart(caps, { total: Math.round(b.hours * 60) });

/**
 * The earliest budget minute the last critic round may start at: its derived window, or an earlier one the user
 * approved (budget.approvals: a lower caps.lastRoundAt, a higher caps.criticRoundMinLeft). Null with no budget, or when
 * no window applies (lastRoundAt 0: any time).
 */
export function approvedWindowStart(project: Record<string, any> | null): { at: number; derived: number | null; approved: boolean } | null {
  const b = budgetOf(project);
  if (!b) return null;
  const d = derivedCaps(b);
  const values = (key: string) => approvalsOf(project).filter((a) => a.key === key && isFiniteNumber(a.value)).map((a) => a.value);
  // the default start follows the round cap in force (an override of criticMaxRounds included): none with one round
  const lastDefault = lastRoundDefault(b.hours * 60, deriveCaps(b).criticMaxRounds);
  const lastRoundAt = Math.min(lastDefault, ...values('caps.lastRoundAt'));
  const criticRoundMinLeft = Math.max(d.criticRoundMinLeft, ...values('caps.criticRoundMinLeft'));
  const at = windowStartOf(b, { lastRoundAt, criticRoundMinLeft });
  const derived = windowStartOf(b, { ...d, lastRoundAt: lastDefault });
  return at === null ? null : { at, derived, approved: derived !== null && at < derived };
}

/**
 * A window setting moved earlier than allowed (windowLowered): `from` comes with criticRoundMinLeft only; `noWindow`
 * with a floor under one critic round, whose `windowAt` is 60% of the budget, not a window.
 */
type WindowLowered =
  | { key: 'floorAt' | 'caps.lastRoundAt'; value: number; default: number; beforeWindow: boolean; windowAt: number; from?: undefined; noWindow?: true }
  | { key: 'caps.criticRoundMinLeft'; value: number; default: number; beforeWindow: boolean; windowAt: number; from: number; noWindow?: undefined };

/**
 * The window settings a command moves earlier than the user allowed: `budget.floorAt` or `budget.caps.lastRoundAt`
 * below its derived default, or `budget.caps.criticRoundMinLeft` raised until the last round's window opens before its
 * derived start (a round that needs more time left must start sooner: `from`, against `windowAt`). Each with its value,
 * default and whether it falls below the last round's window (a floor before the last critic round can start: never,
 * even approved). Only values this command sets count, and not a value moved later, nor one the user already approved
 * (budget.approvals) set again.
 * @param before the project before the set
 * @param after the project as it will be written
 * @param touched the dotted keys the command sets
 */
export function windowLowered(before: Record<string, any>, after: Record<string, any>, touched: string[]): Array<WindowLowered> {
  const b = budgetOf(after);
  if (!b) return [];
  const prev = before?.budget && typeof before.budget === 'object' ? before.budget : {};
  const caps = deriveCaps(b);
  const total = Math.round(b.hours * 60);
  const sets = (k: string) => touched.some((t) => t === 'budget' || `budget.${k}` === t || `budget.${k}`.startsWith(`${t}.`));
  const out: Array<WindowLowered> = [];
  // a later value (lower for a time, higher for criticRoundMinLeft) never needs an approval; an approved one covers itself
  const covers = (key: string, a: number, value: number) => (key === 'caps.criticRoundMinLeft' ? a >= value : a <= value);
  const approved = (key: string, value: number) => approvalsOf(before).some((a) => a.key === key && isFiniteNumber(a.value) && covers(key, a.value, value));
  const check = (key: 'floorAt' | 'caps.lastRoundAt', value: unknown, was: unknown, def: number) => {
    if (!isFiniteNumber(value) || value >= def || !sets(key)) return;
    // raised, or an approved value set again: not lowered now (a value written by hand and set again needs the user's
    // words, which records them)
    if (isFiniteNumber(was) && (value > was || (value === was && approved(key, value)))) return;
    // the floor's limit is the last round's window: a lastRoundAt set (approved), else 60% of the budget, with one critic
    // round too, whose derived lastRoundAt is 0 (no window: `noWindow`)
    const lastSet = key === 'floorAt' && caps.overridden.includes('lastRoundAt') && isFiniteNumber(caps.lastRoundAt);
    const windowAt = lastSet ? caps.lastRoundAt : Math.round(total * LAST_ROUND_AT);
    const noWindow = key === 'floorAt' && !lastSet && caps.lastRoundAt === 0;
    out.push({ key, value, default: def, beforeWindow: key === 'floorAt' && value < windowAt, windowAt, ...(noWindow ? { noWindow } : {}) });
  };
  check('floorAt', b.floorAt, prev.floorAt, defaultFloorAt(b));
  check('caps.lastRoundAt', b.caps?.lastRoundAt, prev.caps?.lastRoundAt, Math.round(total * LAST_ROUND_AT));
  const minLeft = b.caps?.criticRoundMinLeft;
  const was = prev.caps?.criticRoundMinLeft;
  if (isFiniteNumber(minLeft) && sets('caps.criticRoundMinLeft') && !(isFiniteNumber(was) && (minLeft < was || (minLeft === was && approved('caps.criticRoundMinLeft', minLeft))))) {
    const d = derivedCaps(b);
    const from = windowStartOf(b, caps);
    const windowAt = windowStartOf(b, { ...caps, criticRoundMinLeft: d.criticRoundMinLeft });
    if (from !== null && windowAt !== null && from < windowAt) out.push({ key: 'caps.criticRoundMinLeft', value: minLeft, default: d.criticRoundMinLeft, beforeWindow: false, windowAt, from });
  }
  return out;
}

/** The refusal for a window setting moved earlier without the user's words (`windowLowered` entry). */
export function windowRefusal(w: WindowLowered) {
  const what = w.key === 'floorAt'
    ? `it moves the quality floor before its derived default (${fmtClock(w.default)} budget time, 70% of the budget)`
    : w.key === 'caps.criticRoundMinLeft'
      ? `a round that needs ${w.value} min left must start by ${fmtClock(w.from)} budget time, which opens the last critic round's window before its derived start (${fmtClock(w.windowAt)} budget time; criticRoundMinLeft's default is ${w.default})`
      : `it moves the last critic round before 60% of the budget (${fmtClock(w.default)} budget time)`;
  return `budget.${w.key}=${w.value} refused: ${what}, and only the user can do that. Spare time before the last round goes to the lowest dimensions and ${TARGET_MATCH_HINT}, never to moving the window (pixelriver-build references/budget-mode.md). If the user asked for it in their own words: pixelriver project set budget.${w.key}=${w.value} ${USER_APPROVAL_FORM}`;
}

/** The refusal for a floor before the last critic round's window (`windowLowered` entry with `beforeWindow`). */
export function windowOrderRefusal(w: WindowLowered) {
  const limit = w.noWindow ? `${fmtClock(w.windowAt)} budget time (60% of the budget)` : `the last critic round's window (from ${fmtClock(w.windowAt)} budget time)`;
  return `budget.floorAt=${w.value} refused: the quality floor cannot come before ${limit}, or Finishing would start before the last round rates the shipped game; to finish sooner, only the user cuts the budget: pixelriver project set budget.hours=<hours> ${USER_APPROVAL_FORM}`;
}

/** What a command did to a running clock (clockCut): the setting, its new value and the one before. */
type ClockCut =
  | { key: 'budget'; value: null; was: number }
  | { key: 'hours' | 'pausedMinutes'; value: number; was: number }
  | { key: 'startedAt'; value: string; was: string };

/**
 * What a command does to a running clock that only the user may (each brings the quality floor, Finishing time and the
 * deadline closer): lower `budget.hours`, clear the budget (`key: 'budget'`), move `budget.startedAt` earlier, or lower
 * `budget.pausedMinutes`. Only while the clock runs: a budget with a start, not stopped at done, the stage not done.
 * @param before the project before the set
 * @param after the project as it will be written, its clock bookkeeping done
 * @param [opts] pixelriver budget pause --until: a deadline the user or host gave sets the paused
 *   minutes, lower too
 */
export function clockCut(before: Record<string, any>, after: Record<string, any>, { pausesMayDrop = false }: { pausesMayDrop?: boolean } = {}): Array<ClockCut> {
  const was = budgetOf(before);
  if (!was?.startedAt || was.doneAt || before?.stage === 'done') return [];
  const b = budgetOf(after);
  if (!b) return [{ key: 'budget', value: null, was: was.hours }];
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
  return `budget.startedAt=${s.value} refused: it starts the budget clock ${s.minutes} min before ${what}, so ${s.minutes} min of time ${before} count as used, and the quality floor, the last critic round and the deadline all come that much sooner. Set budget.startedAt only to a start the user stated in words (never a file's or a folder's time); leave it out and ${otherwise}. If the user named this start: pixelriver project set budget.startedAt=${s.value} ${USER_APPROVAL_FORM}`;
}

/** What a `clockCut` entry does, in words. */
function clockCutText(c: ClockCut) {
  if (c.key === 'budget') return `it clears the running ${fmtHours(c.was)} budget (its clock, the quality floor and the caps go with it)`;
  if (c.key === 'hours') return `it cuts the running budget from ${fmtHours(c.was)} to ${fmtHours(c.value)}, which brings the quality floor, Finishing time and the deadline closer`;
  if (c.key === 'startedAt') return `it moves the clock's start earlier (from ${c.was} to ${c.value}), which adds ${Math.round((Date.parse(c.was) - Date.parse(c.value)) / 60000)} min to the time used and brings the quality floor closer`;
  return `it takes ${Math.round((c.was - c.value) * 100) / 100} paused min back into the clock (${c.was} to ${c.value}), which brings the quality floor closer`;
}

/**
 * The refusal for a running clock cut short without the user's words (`clockCut` entry); `assignment` is the one the
 * command gave ("budget.hours=2.5", "budget=null").
 */
export function clockRefusal(c: ClockCut, assignment: string) {
  return `${assignment} refused: ${clockCutText(c)}, and only the user can do that. Spare time goes to the lowest dimensions and ${TARGET_MATCH_HINT} (pixelriver-build references/budget-mode.md). If the user asked for it in their own words: pixelriver project set ${assignment} ${USER_APPROVAL_FORM}`;
}

/** The note `pixelriver project set` prints for a running clock the user cut short (`clockCut` entry, their `words`). */
export function clockCutNote(c: ClockCut, words: string) {
  const kept = c.key === 'budget' ? '; no budget is left to record it in: log it (pixelriver wiki log)' : ', recorded in budget.approvals';
  return `${clockCutText(c).replace(/^it /, 'this ')}, at the user's request ("${words}")${kept}`;
}

const STAGE_RANK: Readonly<Record<string, number>> = Object.freeze({ interviewing: 0, building: 1, finishing: 2, done: 3 });

/**
 * When a "### Could not raise" row is filled, as wiki.mts criticLog counts one (`couldNotRaise`): the one wording of it,
 * for the stage refusal here and lint's critic messages.
 */
export const FILLED_ROW = 'filled: Tried and Why it could not be raised in 2 or more words each, Measured result a number or 2 or more words; "none" or a dash is not filled';

/**
 * The dimensions below the bar that hold the early finish once every critic round is spent: `missing`, scored with no
 * filled "### Could not raise" row (none, or one a cell short; `rows` are the dimensions with a filled one, wiki.mts
 * criticLastRound `couldNotRaise`), and `unscored`, which no row stands for (floorException).
 */
function rowsOwed(below: ReadonlyArray<DimScore>, rows: readonly string[]): { missing: string[]; unscored: string[] } {
  const filled = new Set(rows);
  return {
    missing: below.filter((d) => d.score !== null && !filled.has(d.dim)).map((d) => d.dim),
    unscored: below.filter((d) => d.score === null).map((d) => d.dim),
  };
}

/**
 * The stage gate's sentence on rowsOwed, for a build whose critic rounds are spent. A dimension with no score holds
 * Finishing to the floor whatever rows are filled, so the rows the others lack are named only when none is unscored.
 */
function rowsOwedText({ missing, unscored }: { missing: string[]; unscored: string[] }) {
  if (unscored.length) return `Every critic round is spent, but no row stands for a dimension with no score (${unscored.join(', ')}), so Finishing waits for the floor.`;
  return `Every critic round is spent, so Finishing may start now once each dimension below has a filled row; with no "### Could not raise" row, or one not filled: ${missing.join(', ')}.`;
}

/** Does a stage set move forward into Finishing or done (`from` the stage before; a hand-written done word is done)? */
function movesIntoFinishing(to: string, from: string | undefined) {
  const fromRank = (from === undefined ? undefined : STAGE_RANK[from]) ?? (typeof from === 'string' && /\b(?:done|complete[d]?|shipped|finished)\b/i.test(from) ? STAGE_RANK.done : STAGE_RANK.building);
  return STAGE_RANK[to] >= STAGE_RANK.finishing && STAGE_RANK[to] > fromRank;
}

/**
 * `pixelriver project set stage=finishing|done` and the quality floor: a move forward into Finishing or done before the floor,
 * while the last critic round has a dimension below the bar (or none is logged), is held. Only the user's own request
 * sets it then (`--reason "user: <words>"`); --force alone never does, nor "the round cap is reached". Leaving done, the
 * other stages, a project with no budget and an unknown clock are never held (nor, in setProject, a clock the same
 * command starts now). Null, or the refusal, the warning a user-approved set prints and the clock minute it is at.
 * @param project as it will be written (stage=done has set budget.doneAt)
 * @param from the stage before the set
 */
export function stageGate(project: Record<string, any>, from: string | undefined, { now = new Date(), criticLast = null }: { now?: Date; criticLast?: CriticLast | null } = {}): { message: string; warning: string; atMin: number; stage: string } | null {
  const to = project?.stage;
  if (!movesIntoFinishing(to, from)) return null;
  const b = budgetOf(project);
  if (!b) return null;
  const clock = budgetClock(b, now);
  const floor = qualityFloor(b, clock, criticLast);
  if (!floor.known || floor.passed || floor.exception.applies) return null;
  const e = floor.exception;
  const at = `${fmtClock(floor.at)} budget time`;
  const list = e.below.map((d) => (d.score === null ? `${d.dim} (not scored)` : `${d.dim} ${d.score}`)).join(', ');
  const low = e.round === null ? 'no critic round is logged' : `the last critic round (${e.round}) has dimensions below ${e.bar}: ${list}`;
  // the rounds spent: no next round to name, only the last round's fixes and then the target match
  const match = targetMatch(framesNeedImages(project));
  const use = e.round === null
    ? 'Run the critic rounds and their fixes first'
    : floor.spent
      ? `Use the time on them: the last round's fixes, then ${match}`
      : `Use the time on them: the last round's fixes, the next critic round when \`pixelriver budget\` says it fits, and once the rounds are spent ${match}`;
  // the waiver is an exit only while no round is logged (wiki.mts criticWaiverAt); the shapes are wiki.mts CRITIC_SHAPE_RE's
  const waiver = e.round === null ? ', or once the critic pass is waived (polish/juice.md "## Critic pass" "n/a: <reason>", which lint accepts only when design/scope.md\'s Shape of work is no one-shot, vertical slice, polished or full (complete, finished) game)' : '';
  // the rounds spent: the rows are all that holds Finishing back, so the dimensions still without a filled one are named
  const rows = e.round !== null && floor.spent ? ` ${rowsOwedText(rowsOwed(e.below, criticLast?.couldNotRaise ?? []))}` : '';
  return {
    stage: to,
    // floor.known is true only on a known clock (qualityFloor)
    atMin: clock.elapsed!,
    message: `stage=${to} refused: the quality floor is at ${at}, ${floor.toGo} min to go (${clock.elapsed} of ${clock.total} min used), and ${low}.${rows} ${use}. Finishing starts at the floor, or earlier once a round has every dimension at ${e.bar}+ (a dimension the brief caps in design/scope.md "## Capped by the brief" counts as met), or once every critic round is spent (from the last round's window on, budget.caps.lastRoundAt) and each dimension still below has a filled "### Could not raise" row (${FILLED_ROW})${waiver}; a round cap reached is no reason to finish early by itself. The Finishing steps wait for it too: the done audit (pixelriver critic record --audit refuses before stage=finishing), stage=done and the final note. Otherwise only the user can finish before the floor: if they asked to, pixelriver project set stage=${to} ${USER_REASON_FORM}`,
    warning: `warning: stage=${to} set before the quality floor (${at}, ${floor.toGo} min to go) with ${e.round === null ? 'no critic round logged' : belowText(e)}, at the user's request (recorded in budget.forced); an earlier finish is not a precedent: the floor still holds next time`,
  };
}

/**
 * The note `pixelriver project set stage=finishing|done` prints after the quality floor while the last critic round still
 * has dimensions below the bar and more than KEEP_BUILDING_MIN minutes are left before Finishing time (finishingMinute): the
 * floor is the earliest finish, not the finish trigger. Null otherwise.
 * @param project as it will be written
 * @param from the stage before the set
 */
export function earlyFinishNote(project: Record<string, any>, from: string | undefined, { now = new Date(), criticLast = null }: { now?: Date; criticLast?: CriticLast | null } = {}) {
  if (!movesIntoFinishing(project?.stage, from)) return null;
  const b = budgetOf(project);
  const clock = b ? budgetClock(b, project.stage === 'done' && b.doneAt ? new Date(Date.parse(b.doneAt)) : now) : null;
  if (!clock?.known || clock.past) return null;
  // clock is null when b is (the line above): a known clock proves the budget
  const floor = qualityFloor(b!, { ...clock, done: false }, criticLast);
  const keep = keepBuilding(clock, floor);
  if (!keep) return null;
  return `note: the quality floor has passed, but ${count(keep.below, 'dimension')} ${keep.below === 1 ? 'is' : 'are'} below ${floor.exception.bar} (${floor.exception.why}) and ${keep.minutes} min are left before Finishing time (${fmtClock(clock.finishingAt)}): the floor is the earliest finish, not the trigger; keep building the lowest dimensions' Mandatory-first changes until ${fmtClock(clock.finishingAt)} (pixelriver-build references/budget-mode.md)`;
}

/** Dimensions below the bar and minutes to Finishing time (keepBuilding). */
type KeepBuilding = { below: number; minutes: number };

/**
 * Past the quality floor with dimensions below the bar and more than KEEP_BUILDING_MIN minutes before Finishing time:
 * `{ below, minutes }` (dimensions below, minutes to Finishing time), else null.
 */
function keepBuilding(clock: BudgetClock | null | undefined, floor: QualityFloor | null): KeepBuilding | null {
  if (!clock?.known || !floor?.known || !floor.passed || floor.exception.applies || floor.exception.round === null) return null;
  const minutes = clock.finishingAt - clock.elapsed;
  return minutes > KEEP_BUILDING_MIN ? { below: floor.exception.below.length, minutes } : null;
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
  return { fits: true, round: rounds + 1, dims, why: `${clock.left} min left, a round needs ${caps.criticRoundMinLeft}; it scores only ${dims.join(', ')}` };
}

const PHASE_IDS: string[] = PHASES.map((p) => p.id);

/**
 * The phase the build is in: the furthest of the clock's phase, the stage (finishing or done), the logged critic
 * rounds (one or more: the quality work) and the plan's milestones (the first done: content; all done: the quality
 * work), with its target and "by" time, and `ahead` when that is past the clock's phase. Null when the clock is unknown,
 * stopped or past the budget.
 * A stage set to finishing before the floor (at the user's request) keeps the quality work's target: the last round's
 * fixes until the floor. Past the floor with dimensions below the bar and more than KEEP_BUILDING_MIN minutes before
 * Finishing time, the target is to keep building them: the floor is the earliest finish. With the critic pass waived,
 * no target names a critic round (WAIVED_TARGETS). `framesOptional` (framesNeedImages): setup's target frames need an
 * image service, and the target match applies only where a frame is locked (targetMatch).
 */
export function phaseNow(clock: BudgetClock | null | undefined, { caps = null, floor = null, stage = null, rounds = null, milestones = null, extra = null, framesOptional = false }: {
  caps?: Caps | null; floor?: QualityFloor | null; stage?: string | null; rounds?: number | null;
  milestones?: { first: boolean; all: boolean } | null; extra?: ReturnType<typeof extraCriticRound> | null; framesOptional?: boolean;
} = {}): { id: string; ahead: boolean; by: number; target: string } | null {
  if (!clock?.known || clock.done || clock.past || !clock.phase) return null;
  const at = (id: string) => PHASE_IDS.indexOf(id);
  const timeIdx = at(clock.phase.id);
  let idx = timeIdx;
  if (milestones?.first) idx = Math.max(idx, at('content'));
  if (milestones?.all || (rounds !== null && rounds > 0)) idx = Math.max(idx, at('critic'));
  const finishingStage = stage === 'finishing' || stage === 'done';
  if (finishingStage && floor?.known && !clock.finishingDue) {
    // set before the floor (the user asked): the quality work goes on until the floor, as the refusal said
    if (!floor.passed && !floor.exception.applies) {
      const spent = caps && isFiniteNumber(rounds) && rounds >= caps.criticMaxRounds ? `, then ${targetMatch(framesOptional)}` : '';
      return { id: 'critic', ahead: false, by: floor.at, target: `stage ${stage} was set before the quality floor: fix the last round's items until ${fmtClock(floor.at)}${spent}; Finishing 5-8 from the floor (an earlier stage set is not a precedent)` };
    }
    const keep = keepBuilding(clock, floor);
    if (keep) return { id: 'critic', ahead: false, by: clock.finishingAt, target: keepBuildingText(clock, floor, keep) };
  }
  if (finishingStage) idx = at('finishing');
  const id = PHASE_IDS[idx];
  // stage=finishing from the floor on is the schedule, not ahead of it
  const ahead = idx > timeIdx && !(finishingStage && floor?.passed);
  if (id === 'critic' && isFiniteNumber(rounds) && caps && floor) return { id, ahead, ...criticNow(clock, { caps, floor, rounds, extra, framesOptional }) };
  if (id === 'finishing' && !clock.finishingDue) {
    return { id, ahead, by: clock.total, target: `Finishing: the records, ship checks, the done audit (behaviour first), stage=done, the final note; stop adding from ${fmtClock(clock.finishingAt)}` };
  }
  return { id, ahead, by: phaseEnd(PHASES[idx], clock.total), target: phaseTarget(PHASES[idx], floor?.exception.waived === true, caps?.criticMaxRounds, framesOptional) };
}

/**
 * The early finish still open once every critic round is spent and some row is owed (floorException): filled Could not
 * raise rows end the wait for the floor, as the stage refusal and lint say; never while a dimension has no score, which
 * no row stands for. '' otherwise.
 */
function rowsEndWait(floor: QualityFloor) {
  const e = floor.exception;
  return floor.spent && !e.applies && e.round !== null && e.below.every((d) => d.score !== null) ? `, or before it once each dimension below ${e.bar} has a filled "### Could not raise" row` : '';
}

/** "the quality floor (3:30) has passed with 5 dimensions below 8: it is the earliest finish, not the trigger: …" */
function keepBuildingText(clock: { finishingAt: number }, floor: QualityFloor, keep: KeepBuilding) {
  return `the quality floor (${fmtClock(floor.at)}) has passed with ${count(keep.below, 'dimension')} below ${floor.exception.bar}: it is the earliest finish, not the trigger: keep building the lowest dimensions' Mandatory-first changes until ${fmtClock(clock.finishingAt)}, then Finishing 5-8`;
}

/**
 * The quality work's target and "by" time, from the rounds logged, the round cap, the last round's time and the floor.
 * `framesOptional` (framesNeedImages): the target match applies only where a target frame is locked (targetMatch).
 */
function criticNow(clock: KnownClock, { caps, floor, rounds, extra = null, framesOptional = false }: { caps: Caps; floor: QualityFloor; rounds: number; extra?: ReturnType<typeof extraCriticRound> | null; framesOptional?: boolean }) {
  const fl = fmtClock(floor.at);
  const by = floor.passed ? clock.finishingAt : floor.at;
  const e = floor.exception;
  // the exception's own words: every dimension at the bar, or the rounds spent with a Could not raise row for each below
  if (e.applies) return { by, target: `${e.why}: Finishing may start${floor.passed ? '' : ` before the quality floor (${fl})`}` };
  const keep = keepBuilding(clock, floor);
  if (rounds >= caps.criticMaxRounds) {
    const more = extra?.fits ? `; optional: one scoped extra critic round ${extra.round} fits (${extra.why})` : '';
    if (keep) return { by, target: `rounds done: ${keepBuildingText(clock, floor, keep)}${more}` };
    const after = framesOptional ? `the lowest dimensions and ${targetMatch(true)}` : `${TARGET_MATCH_HINT} and the lowest dimensions`;
    if (!floor.passed) return { by, target: `rounds done: fix the last round's items until the quality floor (${fl}), then ${after}${more}; Finishing from ${fl}${rowsEndWait(floor)}` };
    return { by, target: `rounds done: fix the last round's items${more}; Finishing from ${fl}` };
  }
  const next = nextCriticRound(caps, clock, rounds, e);
  const n = rounds + 1;
  if (next.notBefore != null) return { by, target: `${windowWork(rounds, e.below)}; critic round ${n} (the last) from ${fmtClock(next.notBefore)}, start by ${fmtClock(next.startBy)}, and the minutes until then are build time, never a wait; Finishing from ${fl}` };
  if (!next.fits) return { by, target: keep ? `no further critic round fits (${next.why}): ${keepBuildingText(clock, floor, keep)}` : `no further critic round fits (${next.why}): fix the last round's items; Finishing from ${fl}` };
  // the last round's window: "from 3:00 (start by 3:26)" before it opens, "start it by 3:26" while it is open
  const win = n < caps.criticMaxRounds ? lastRoundWindow(caps, clock) : null;
  const last = `the last, round ${caps.criticMaxRounds}`;
  const wait = !win || clock.elapsed > win.by ? '' : clock.elapsed < win.from ? `; ${last}, from ${fmtClock(win.from)} (start by ${fmtClock(win.by)})` : `; ${last}, start it by ${fmtClock(win.by)}`;
  const self = next.startBy != null ? ` (the last; start it by ${fmtClock(next.startBy)})` : '';
  return { by, target: `critic round ${n}${self} and its fixes: ${packetInBackground(n)}${wait}; Finishing from ${fl} unless every dimension is ${e.bar}+` };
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
type ReportCritic = { rounds: number } & CriticRound & { extra?: ReturnType<typeof extraCriticRound>; waived?: true };
/** The report of a project with a budget (budgetReport). */
type BudgetReportSet = {
  set: true; hours: number; playtimeMinutes: number | null; by: string | null; startedAt: string | null; pausedMinutes: number;
  doneAt: string | null; caps: Caps; clock: BudgetClock; floor: QualityFloor; now: ReturnType<typeof phaseNow>;
  schedule: Array<{ id: string; by: number; target: string }>; phaseCaps: Array<{ phase: string; minutes: number }>;
  critic: ReportCritic | null; notes: string[]; late?: ReadonlyArray<{ text: string }>;
};
/** The report of a project with no budget (budgetReport). */
type BudgetReportUnset = {
  set: false; caps: Caps; critic: ReportCritic | null;
  hours?: undefined; playtimeMinutes?: undefined; by?: undefined; startedAt?: undefined; pausedMinutes?: undefined; doneAt?: undefined;
  clock?: undefined; floor?: undefined; now?: undefined; schedule?: undefined; phaseCaps?: undefined; notes?: undefined; late?: undefined;
};
export type BudgetReport = BudgetReportSet | BudgetReportUnset;

/**
 * Everything PixelRiver knows about the budget, for status, lint and `pixelriver budget`. `set: false` with no budget.
 * @param [opts] what the wiki holds (wiki.mts budgetFacts):
 *   criticRounds, the rounds logged in polish/juice.md; criticLast, the last of them; milestones, the plan's done.
 *   Without them the floor's exception reads "no critic round logged" and the phase now comes from the clock and stage.
 */
export function budgetReport(project: Record<string, any> | null, { now = new Date(), criticRounds = null, criticLast = null, milestones = null }: {
  now?: Date; criticRounds?: number | null; criticLast?: CriticLast | null;
  milestones?: { first: boolean; all: boolean } | null;
} = {}): BudgetReport {
  const b = budgetOf(project);
  let caps = deriveCaps(b);
  if (!b) return { set: false, caps, critic: criticRounds === null ? null : { rounds: criticRounds, ...nextCriticRound(caps, null, criticRounds) } };
  const clock = budgetClock(b, now);
  const floor = qualityFloor(b, clock, criticLast);
  // a fast build's spare time: one more tuning pass while TUNING_BONUS_MIN+ minutes remain before the floor (not when
  // the agent set the cap itself, nor under 2 h, where the window closes before tuning can start)
  if (!isShortBudget(b) && floor.known && !floor.passed && !clock.done && floor.toGo >= TUNING_BONUS_MIN && !caps.overridden.includes('tuningPasses')) {
    caps = { ...caps, tuningPasses: caps.tuningPasses + 1, tuningBonus: 1 };
  }
  const extra = extraCriticRound(caps, clock, criticRounds, criticLast);
  const framesOptional = framesNeedImages(project);
  const notes: string[] = [];
  if (!clock.known) notes.push('the budget has no start time: set it with "pixelriver project set budget.startedAt=<ISO time or now>"');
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
    floor,
    now: phaseNow(clock, { caps, floor, stage: typeof project?.stage === 'string' ? project.stage : null, rounds: criticRounds, milestones, extra, framesOptional }),
    schedule: PHASES.map((p) => ({ id: p.id, by: phaseEnd(p, clock.total), target: phaseTarget(p, floor.exception.waived === true, caps.criticMaxRounds, framesOptional) })),
    phaseCaps: phaseCaps(clock.total, caps.agentMinutes),
    critic: criticRounds === null ? null : { rounds: criticRounds, ...nextCriticRound(caps, clock, criticRounds, criticLast), ...(extra.fits ? { extra } : {}), ...(criticLast?.waived ? { waived: true as const } : {}) },
    notes,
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
  const paused = c.paused ? ` (${c.paused} paused)` : '';
  if (c.done) return `time: done in ${c.elapsed} of ${c.total} min${paused}${c.past ? ' (past the budget)' : ''}`;
  if (c.past) return `time: ${c.elapsed} of ${c.total} min used${paused}: past budget: finish now (stop adding; commit, the done audit's behaviour checks, stage=done, the final note)`;
  const due = c.finishingDue ? ' Finishing time: stop adding anything.' : '';
  // the clock has a phase until it is past the budget (phaseAt), and c.past returned above
  const n = r.now ?? { ...c.phase!, ahead: false };
  return `time: ${c.elapsed} of ${c.total} min used${paused}, ${c.left} left (deadline ${c.deadline}); now: ${n.id}${n.ahead ? ' (ahead of schedule)' : ''}, by ${fmtClock(n.by)}: ${n.target}.${due}`;
}

/**
 * The quality floor: "quality floor at 3:30 budget time: 52 min to go; the early-finish exception does not apply
 * (round 3: audio 7.5 below 8): Finishing starts at the floor" (with every round spent: "…, or before it once each
 * dimension below 8 has a filled …", rowsEndWait), or "…: passed". Null with no budget.
 */
export function floorLine(r: BudgetReport | null | undefined) {
  const f = r?.set ? r.floor : null;
  if (!f) return null;
  const head = `quality floor at ${fmtClock(f.at)} budget time${f.overridden ? ` (budget.floorAt; the default is ${fmtClock(f.defaultAt)})` : ''}`;
  const e = f.exception;
  const ex = e.applies ? `the early-finish exception applies (${e.why}): Finishing may start` : `the early-finish exception does not apply (${e.why}): Finishing starts at the floor${rowsEndWait(f)}`;
  if (!f.known) return `${head} (the clock is unknown); ${ex}`;
  // f is set only when r.set (above)
  if ((r as BudgetReportSet).clock.done) return `${head}: ${f.passed ? 'passed' : `done ${f.toGo} min before it`}`;
  if (f.passed) return `${head}: passed`;
  return `${head}: ${f.toGo} min to go; ${ex}`;
}

/**
 * "critic round 4: from 3:00, start by 3:26 budget time (…)": the last allowed round's window, until it is logged, the
 * window closes (a round needs criticRoundMinLeft left), no further round fits, or the game is done or past the budget.
 * None while the critic pass is waived: no round is due.
 */
export function lastRoundLine(r: BudgetReport | null | undefined) {
  if (!r?.set || r.floor.exception.waived) return null;
  const cap = r.caps.criticMaxRounds;
  const win = lastRoundWindow(r.caps, r.clock);
  if (cap < 2 || !win || r.clock?.done || r.clock?.past || (r.critic && r.critic.rounds >= cap)) return null;
  if ((r.clock?.known && r.clock.elapsed > win.by) || (r.critic && !r.critic.fits && r.critic.notBefore == null)) return null;
  return `critic round ${cap}: from ${fmtClock(win.from)}, start by ${fmtClock(win.by)} budget time (the last round, so it rates the shipped game; a round needs ${r.caps.criticRoundMinLeft} min left; earlier rounds as soon as they fit)`;
}

/**
 * While the last critic round waits for its window (the report's critic `notBefore`) and the quality work is what the
 * budget's "now" asks for: when it opens and the work the minutes until then are for (windowWork), so the Stop hook
 * names the same work as the packet's refusal and never a bare "start the next task". Null otherwise (no budget, an
 * unknown clock, the window open or no further round), and whenever Finishing may start or is under way: the
 * early-finish exception applies, the budget's "now" is not the critic phase, or the stage is finishing or done. Then
 * the round is optional and the budget's "now" (Finishing) is the work.
 */
export function windowWaitLine(r: BudgetReport | null | undefined, { stage = null }: { stage?: unknown } = {}): string | null {
  if (!r?.set) return null;
  if (stage === 'finishing' || stage === 'done') return null;
  if (r.floor?.exception?.applies || r.now?.id !== 'critic') return null;
  const c = r.critic;
  const elapsed = r.clock?.known ? r.clock.elapsed : undefined;
  if (!c || c.notBefore == null || elapsed === undefined) return null;
  const by = c.startBy != null ? `; start it by ${fmtClock(c.startBy)}` : '';
  return `Critic round ${c.rounds + 1} (the last) opens at ${fmtClock(c.notBefore)} budget time (${Math.max(0, c.notBefore - elapsed)} min from now${by}): waiting for that window is no reason to stop and needs no timer; until then: ${windowWork(c.rounds, r.floor?.exception?.below ?? [])}.`;
}

/** The status lines for a budget (none when no budget is set). */
export function budgetLines(r: BudgetReport | null | undefined) {
  if (!r?.set) return [];
  const caps = r.caps;
  const who = r.by ? `, set by the ${r.by}` : '';
  const lines = [
    `budget: ${fmtHours(r.hours)} build${r.playtimeMinutes ? `, ${r.playtimeMinutes}-min first playthrough` : ''} (content: ${caps.contentTier}${who})`,
    clockLine(r),
    floorLine(r),
    lastRoundLine(r),
  ].filter(Boolean);
  const another = (c: CriticRound) => (c.fits ? 'fits' : c.notBefore != null ? `fits from ${fmtClock(c.notBefore)}` : 'does not fit');
  const extra = r.critic?.extra ? `; optional: one scoped extra round ${r.critic.extra.round} fits (${r.critic.extra.why})` : '';
  const critic = !r.critic ? `; a round after round 1 needs ${caps.criticRoundMinLeft}+ min left`
    : r.critic.waived ? `; the critic pass is waived (n/a): no round is due; if wanted, ${r.critic.why}`
      : `; ${count(r.critic.rounds, 'round')} logged, another ${another(r.critic)} (${r.critic.why})${extra}`;
  const tuning = caps.tuningBonus ? ` (+1 while ${TUNING_BONUS_MIN}+ min remain before the quality floor)` : '';
  const fun = caps.funPass === 'skip' ? 'off (skip)' : `${caps.funPass}, ${caps.funPassMinutes} min`;
  lines.push(`caps: critic ${caps.criticsPerRound} per round, at most ${count(caps.criticMaxRounds, 'round')}${critic}; fun pass ${fun}; ${count(caps.reviews, 'correctness review')} per build; done audit behaviour first, ${caps.auditors} auditor, ${caps.auditReruns} scoped re-audit; tuning ${count(caps.tuningPasses, 'pass', 'passes')}${tuning} x ${caps.sweepSeeds} seeds; every background agent ${caps.agentMinutes} min, at most ${caps.maxParallelAgents} at once, then use what it wrote${caps.overridden.length ? ` (overridden: ${caps.overridden.join(', ')})` : ''}`);
  for (const m of r.late ?? []) lines.push(`behind: ${m.text}`);
  for (const n of r.notes) lines.push(`note: ${n}`);
  return lines;
}

/**
 * The session-start hook's budget line (null when the project has no budget): read on every resume and after a
 * compaction, so a resumed build sees its time and its quality floor.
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
    const r = budgetReport(project, { now, criticRounds: facts.criticRounds ?? null, criticLast: facts.criticLast ?? null, milestones: facts.milestones ?? null });
    if (!r.set || r.clock?.done) return null;
    const f = r.floor;
    const floor = f?.known && !f.passed
      ? ` Quality floor: ${fmtClock(f.at)} budget time, ${f.toGo} min to go (${f.exception.applies ? `${f.exception.why}: Finishing may start` : `Finishing waits for it unless ${earlyFinishRule(f.exception.bar)}`}).`
      : '';
    return `PixelRiver budget (${fmtHours(r.hours)}): ${clockLine(r).replace(/^time: /, '')}${floor} Caps and the next critic round: pixelriver status.`;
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
  num('floorAt', (v) => v > 0 && v <= 1e6, 'the quality floor in budget minutes, above 0 and below the budget, e.g. 210 for 3:30 of 5 h; null for the default (70%)');
  // the quality floor and the last round's time are budget minutes, so they must fall inside the budget
  const total = isFiniteNumber(budget.hours) ? Math.round(budget.hours * 60) : null;
  const inside = (where: string, v: unknown) => {
    if (total !== null && isFiniteNumber(v) && v >= total) throw new Error(`${where} must be below the ${total}-min budget (got ${v}): budget minutes, e.g. ${Math.round(total * QUALITY_FLOOR_AT)}`);
  };
  inside('budget.floorAt', budget.floorAt);
  for (const k of ['startedAt', 'doneAt']) {
    const v = budget[k];
    if (v === undefined || v === null) continue;
    if (!isIsoDateTime(v)) throw new Error(`budget.${k} must be an ISO 8601 time with seconds and an offset, e.g. 2026-10-18T10:00:00Z, or "now" (got ${JSON.stringify(v)})`);
    if (Date.parse(v) > now.getTime() + 5 * 60000) throw new Error(`budget.${k} is in the future (${v})`);
  }
  if (budget.by !== undefined && budget.by !== null && !BUDGET_BY.includes(budget.by)) throw new Error(`budget.by must be one of ${BUDGET_BY.join(', ')} (got ${JSON.stringify(budget.by)})`);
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
  // the stages set before the quality floor at the user's request, and the window settings the user lowered: written
  // by pixelriver project set (--reason "user: …", --user-approved "…"), read by lint and pixelriver status
  const records = (k: string, shape: string, ok: (e: Record<string, unknown>) => unknown) => {
    const list = budget[k];
    if (list === undefined || list === null) return;
    if (!Array.isArray(list) || list.length > MAX_RECORDS) throw new Error(`budget.${k} must be ${shape}, at most ${MAX_RECORDS}`);
    for (const e of list) {
      if (!(e && typeof e === 'object' && !Array.isArray(e) && ok(e))) throw new Error(`budget.${k} must be ${shape} (got ${JSON.stringify(e)?.slice(0, 120)})`);
    }
  };
  const words = (v: unknown) => (typeof v === 'string' && v.trim() && v.length <= 400) || v === true;
  records('forced', 'a list of { "stage": "finishing" | "done", "atMin": <budget minutes>, "reason": "user: <the user\'s words>", "userApproved": "<the user\'s words>" } (pixelriver project set stage=… --reason "user: …" adds one)',
    (e) => (['finishing', 'done'] as readonly unknown[]).includes(e.stage) && isFiniteNumber(e.atMin) && e.atMin >= 0 && typeof e.reason === 'string' && e.reason.trim() && e.reason.length <= 400 && (e.userApproved === undefined || words(e.userApproved)));
  const approvalValue = (e: Record<string, unknown>) => (e.key === 'startedAt' ? isIsoDateTime(e.value) : isFiniteNumber(e.value));
  records('approvals', `a list of { "key": ${APPROVAL_KEYS.map((k) => `"${k}"`).join(' | ')}, "value": <budget minutes, hours or the start time>, "default" or "was": <the derived or the earlier value>, "userApproved": "<the user's words>", "at": <ISO time> } (pixelriver project set budget.<key>=<value> --user-approved "…" adds one)`,
    (e) => (APPROVAL_KEYS as readonly unknown[]).includes(e.key) && approvalValue(e) && (e.default === undefined || isFiniteNumber(e.default)) && words(e.userApproved) && (e.at === undefined || isIsoDateTime(e.at)));
  const caps = budget.caps;
  if (caps === undefined || caps === null) return;
  if (typeof caps !== 'object' || Array.isArray(caps)) throw new Error('budget.caps must be an object of cap overrides (budget.caps.<name>=<value>)');
  for (const [name, value] of Object.entries(caps)) {
    if (!Object.hasOwn(CAP_SPECS, name)) throw new Error(`budget.caps.${name} is not a budget cap (${Object.keys(CAP_SPECS).join(', ')})`);
    const why = value === null ? null : capProblem(name, value);
    if (why) throw new Error(`budget.caps.${name} must be ${why} (got ${JSON.stringify(value)}): ${CAP_SPECS[name].what}`);
  }
  inside('budget.caps.lastRoundAt', caps.lastRoundAt);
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
 * budget's start, or the last stretch left out this way, whichever is latest) to now, in whole minutes, when that is
 * IDLE_GAP_MIN or more; never more paused minutes in all than have passed since the start. Null for a budget that is
 * not running (none, no start, done), with no sign of work at all, and for a shorter stretch.
 */
export function idlePause(project: Record<string, unknown> | null | undefined, lastWork: number | null, now: Date): { minutes: number; from: string } | null {
  const b = budgetOf(project);
  if (!b || !b.startedAt || b.doneAt || lastWork === null) return null;
  const start = Date.parse(b.startedAt);
  const pauses = field(project?.budget, 'pauses');
  const had: unknown[] = Array.isArray(pauses) ? pauses : [];
  const leftOut = had.map((p) => (isRecord(p) && p.reason === IDLE_REASON && typeof p.at === 'string' ? Date.parse(p.at) : NaN)).filter(Number.isFinite);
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
// Suggesting one (the interview, when the user or brief leaves it to the agent)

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
  generic: 5,
});
/** Budgets by shape of work (design/scope.md): hours, and the playtime when the genre gives none. */
export const SHAPE_BUDGETS: Readonly<Record<string, { hours: number; playtime: number | null }>> = Object.freeze({
  'full-game': { hours: 4, playtime: null },
  'vertical-slice': { hours: 3, playtime: 3 },
  demo: { hours: 2, playtime: 3 },
  staged: { hours: 2, playtime: 3 },
  exploration: { hours: 1, playtime: 2 },
});

/**
 * Hours a build gets at least when the user asks for polish ("a polished demo", "fully polished", one-shot) and names
 * no hours: from 5 hours PixelRiver derives 4 critic rounds (4 hours would give a polished demo a 3-round cap).
 */
export const POLISH_HOURS = 5;

/**
 * Suggested budget from what is known: the shape of work and genre, and any hours or playtime the user or brief gave
 * (those always win). `polish`: the user asked for a polished result and named no hours: at least POLISH_HOURS.
 */
export function suggestBudget({ genre, shape, hours, playtime, polish = false }: { genre?: string; shape?: string; hours?: number; playtime?: number; polish?: boolean } = {}) {
  const g = genre && Object.hasOwn(GENRE_PLAYTIME, genre) ? genre : 'generic';
  const s = shape && Object.hasOwn(SHAPE_BUDGETS, shape) ? shape : 'full-game';
  const base = SHAPE_BUDGETS[s];
  const genrePlay = Math.min(GENRE_PLAYTIME[g], base.playtime ?? Infinity);
  const why = [];
  let h: number;
  let p: number;
  if (isFiniteNumber(hours) && isFiniteNumber(playtime)) {
    [h, p] = [hours, playtime];
    why.push('both given');
  } else if (isFiniteNumber(playtime)) {
    p = playtime;
    h = playtime <= 5 ? Math.max(base.hours, 4) : playtime <= 10 ? 6 : playtime <= 20 ? 8 : playtime <= 40 ? 12 : 16;
    why.push(`hours from the ${playtime}-min playtime you were given`);
  } else if (isFiniteNumber(hours)) {
    h = hours;
    p = hours < 2 ? Math.min(genrePlay, 3) : hours <= 4 ? genrePlay : hours <= 8 ? Math.min(genrePlay * 2, 15) : Math.min(genrePlay * 3, 30);
    why.push(`playtime from the ${fmtHours(hours)} you were given and the ${g} genre`);
  } else {
    [h, p] = [base.hours, genrePlay];
    why.push(`a ${s} of the ${g} genre`);
  }
  if (polish && !isFiniteNumber(hours) && h < POLISH_HOURS) {
    h = POLISH_HOURS;
    why.push(`polish asked for with no hours named: the ${POLISH_HOURS} h tier (4 critic rounds; a 4-hour budget derives 3)`);
  }
  why.push('17 hands-off builds: 4-hour budgets finished small, complete games of about 5 min in 91-211 min, and more playtime added content time, not quality');
  return { hours: h, playtimeMinutes: p, genre: g, shape: s, contentTier: tierFor(p, h), why, command: `pixelriver project set budget.hours=${h} budget.playtimeMinutes=${p} budget.by=agent` };
}
