// Which independent check is due now: the look (fresh scorers on the target images, or a critic round in a game with
// none) and the play (fresh players, who see pictures only). Both come due while the game is built, with or without a time
// budget: the look when the first real art is on screen, the play when the first loop can be played through, and each
// again once a content batch has landed since the last one. "Due" is read from records the game already holds: the plan's
// ticks and their git history, the target passes, the agent ledger, the asset receipts, the owner's requests in brief.md,
// the runs under .pixelriver/ and the budget clock. Nothing is written here and nobody fills in a form.
// checksDue decides from the facts (checkFacts reads them); framesNotCompared names the locked frames no capture was ever
// put beside.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { LOOK_CHECK_FROM_MIN, LONG_BUDGET_MIN, SHORT_BUDGET_MIN, budgetClock, budgetOf, budgetReport, keepsLastRound, withHold } from './budget.mts';
import { readAgentRuns } from './agent-ledger.mts';
import { readTargets, targetArtDir, trendPasses } from './game-targets.mts';
import type { TargetsData } from './game-targets.mts';
import { field } from './guards.mts';
import { newestGameChange } from './hitch-report.mts';
import { installedKit, isBabylonLiteGame } from './kit.mts';
import { criticRoundAt } from './look-lane.mts';
import { count } from './output.mts';
import { isDesktopGame } from './project-root.mts';
import { holdSince } from './owner-hold.mts';
import { LAST_GREEN, planOutline } from './progress.mts';
import { newestRun } from './resume.mts';
import { SHIPPED_SOURCE_DIRS, isUnderDirs, readAllAssetMeta } from './services/provenance.mts';
import { budgetFactsAt, criticLog, gitCall, readWikiPage, wikiRootFor } from './wiki.mts';
import { readBrief, requestBlocks } from './wiki-request.mts';
import { toPosix } from './paths.mts';

/** Plan tasks closed since a check that make a content batch without a milestone closing. */
const BATCH_TASKS = 6;
/** New or remade art files since a look check that make a batch. */
const BATCH_ART = 10;
/** Requests of the owner worked on since a check that make a batch. */
const BATCH_REQUESTS = 3;
/** A player run with no end this long after its start is not playing any more. */
const PLAYER_RUN_MS = 3 * 3600_000;
const ART_RE = /\.(?:png|jpe?g|webp|avif|svg|glb|gltf|ktx2)$/i;
/** A request about how the game looks: what a look check answers. */
const LOOK_RE = /\b(?:looks?|looking|visuals?|graphics?|art|colou?rs?|palette|light(?:ing|s)?|shadows?|textures?|materials?|models?|skeletons?|animat\w*|sprites?|sky|clouds?|water|grass|foliage|trees?|effects?|particles?|camera|menus?|hud|ui|fonts?|icons?|brighter|darker|prettier|beautiful|ugly|plain|empty|cluttered|detail(?:ed|s)?|polish(?:ed)?)\b/i;

/** What landed since a check: the milestones finished, plan tasks closed, art files made and requests worked on. */
export type Since = { at: number; milestones: string[]; tasks: number; art: number; requests: number };
export type CheckFacts = {
  /** The game is being built: neither before its start nor done. */
  building: boolean;
  /** The budget's hours; null with none. */
  hours: number | null;
  /** When the budget ended (ms), once it has; and the newest change to the game's files (ms). */
  endedAt: number | null;
  changedAt: number | null;
  /** Why the first loop counts as playable from start to end, and why real art counts as on screen; null: not yet. */
  loop: string | null;
  art: string | null;
  /**
   * How the look is judged: against the locked targets, against images with no list yet (`locked`: only the list is
   * missing), or by a critic round: its number and what it counts as (nextCriticUse; `none`: the critic pass has no round
   * for it, so none is due).
   */
  judge: { by: 'targets' } | { by: 'no-list'; locked?: boolean } | { by: 'critic'; round: number; use: CriticUse };
  /**
   * How a player who sees only pictures can play this game: by `steps` (the playtest kit is in it), by `runs` whose
   * pictures they read (a web game the kit does not drive), or not at all through PixelRiver (`none`: no web game).
   */
  drive: 'steps' | 'runs' | 'none';
  /** The last look check and the last player run on record here; null: none. */
  look: Since | null;
  play: Since | null;
  /** A player is playing now. */
  playing: boolean;
};
/** What a critic round counts as (nextCriticUse). */
export type CriticUse = 'look' | 'critic' | 'none';
export type DueCheck = { kind: 'look' | 'play'; why: string; command: string; optional?: true };

/** Why a check is due: never made though `first` says it can be, the game changed past the budget, or a batch landed. */
function dueWhy(f: CheckFacts, last: Since | null, { first, never, what }: { first: string | null; never: string; what: string }): string | null {
  if (!last) return first ? `${first}, and ${never}` : null;
  const since = `since the last ${what}`;
  if (f.endedAt !== null && f.changedAt !== null && last.at < f.endedAt && f.changedAt > f.endedAt) return 'the game changed after the budget ended and nobody has judged it since: before more polish';
  if (last.milestones.length) return `${last.milestones.join(', ')} finished ${since}`;
  if (last.tasks >= BATCH_TASKS) return `${last.tasks} plan tasks closed ${since}`;
  if (last.requests >= BATCH_REQUESTS) return `${last.requests} of the owner's requests worked on ${since}`;
  if (last.art >= BATCH_ART) return `${last.art} art files made ${since}`;
  return null;
}

/** The commands of the look check, by how the game's look is judged. */
function lookCommand(f: CheckFacts) {
  if (f.judge.by === 'critic') {
    const { round, use } = f.judge;
    // a packet films web games, and the critic-round workflow reads a packet: another game's critics get its own captures
    const film = f.drive === 'none'
      ? `fresh critics on your own captures of the game as critic round ${round} (pixelriver guide critic-round, section 2), then log it and pixelriver critic record --round ${round}`
      : `pixelriver critic packet --round ${round} in the background, then /pixelriver:critic-round on it (Codex, Copilot: pixelriver guide critic-round, section 2)`;
    return `${film}${use === 'look' ? '; it uses up none of the critic rounds' : ''}`;
  }
  if (f.judge.by === 'no-list') return `the target images have no list yet: ${f.judge.locked ? '' : 'pixelriver targets lock <state>=<image>…, '}pixelriver targets add <targets.json>, then pixelriver targets packet and /pixelriver:target-check on it`;
  const scoped = f.look !== null && f.endedAt !== null;
  return `pixelriver targets packet${scoped ? ' --ids <the targets the change touches>' : ''}, then /pixelriver:target-check on it (Codex, Copilot: pixelriver guide game-targets, section 8)`;
}

/** How the players of a play check play: by turns, or by runs of a game the kit does not drive. */
const PLAY_COMMANDS = {
  steps: 'each with a session of its own: pixelriver playtest step p1 new',
  runs: 'each reading the pictures of its own runs, since no playtest kit drives this game: pixelriver playtest . --shots 6 --keys <Key:ms,wait:ms,…>',
};
/**
 * The command of the play check. A run counts as a player's by its agent type or role (isPlayer), which the host records
 * for the player agent alone: any other helper is registered, so the check is done once it is done.
 */
const playCommand = (drive: 'steps' | 'runs') => `start 2 fresh players in the background (the player agent, pixelriver:player), ${PLAY_COMMANDS[drive]}; any other helper counts once registered: pixelriver agent start p1 --role player, then pixelriver agent done p1`;

/**
 * The checks that are due, the look first. The look is waived under a LOOK_CHECK_FROM_MIN budget only, the play under a
 * SHORT_BUDGET_MIN one; under a LONG_BUDGET_MIN budget the play is worth running, not owed (`optional`). None is due that
 * nothing here can make: a critic round past the rounds the game has, a play in a game no player can be given.
 */
export function checksDue(f: CheckFacts): DueCheck[] {
  if (!f.building) return [];
  const minutes = f.hours === null ? Infinity : f.hours * 60;
  const out: DueCheck[] = [];
  if (minutes >= LOOK_CHECK_FROM_MIN && !(f.judge.by === 'critic' && f.judge.use === 'none')) {
    const why = dueWhy(f, f.look, { first: f.art ?? f.loop, never: 'no fresh eye has judged the look', what: 'look check' });
    if (why) out.push({ kind: 'look', why, command: lookCommand(f) });
  }
  if (minutes >= SHORT_BUDGET_MIN && f.drive !== 'none' && !f.playing) {
    // art files are the look's: a play check answers for tasks and requests
    const why = dueWhy(f, f.play && { ...f.play, art: 0 }, { first: f.loop, never: 'no fresh player\'s run is on record here', what: 'play check' });
    if (why) out.push({ kind: 'play', why, command: playCommand(f.drive), ...(minutes < LONG_BUDGET_MIN ? { optional: true as const } : {}) });
  }
  return out;
}

/** "check due (look): M2 finished since the last look check: pixelriver targets packet, …". */
export const checkLine = (c: DueCheck) => `check ${c.optional ? 'worth running' : 'due'} (${c.kind}): ${c.why}: ${c.command}`;

/** A request block's local time stamp ("2026-12-22 08:15", "…:30", or the day alone) in ms, or null. */
function stampMs(stamp: string | null) {
  const t = stamp ? new Date(stamp.includes(' ') ? stamp.replace(' ', 'T') : `${stamp}T00:00`).getTime() : NaN;
  return Number.isFinite(t) ? t : null;
}

/**
 * The plan as committed at the first commit made at or after each of `times` (ms): what the check then saw, since a build
 * commits a milestone's ticks just after its check. Null for one with no such commit yet, and with no git.
 */
function plansAfter(root: string, wikiRoot: string, times: readonly number[]): Map<number, ReturnType<typeof planOutline> | null> {
  const known = times.filter((t) => Number.isFinite(t));
  const seconds = (t: number) => Math.floor(t / 1000);
  // "<seconds> <sha>", newest first
  const log = known.length ? gitCall(root, ['rev-list', '--timestamp', `--max-age=${seconds(Math.min(...known))}`, 'HEAD']) ?? '' : '';
  const commits = log.split(/\r?\n/).filter(Boolean).map((l) => l.split(' '));
  const page = toPosix(path.relative(root, path.join(wikiRoot, 'plan.md')));
  const read = new Map<string, ReturnType<typeof planOutline> | null>();
  return new Map(known.map((t) => {
    const sha = commits.findLast(([at]) => Number(at) >= seconds(t))?.[1];
    if (!sha) return [t, null];
    if (!read.has(sha)) {
      const text = gitCall(root, ['show', `${sha}:./${page}`]);
      read.set(sha, text === null ? null : planOutline({ text: text.replace(/\r\n?/g, '\n') }));
    }
    return [t, read.get(sha) ?? null];
  }));
}

/** Whether a ledger run is a fresh player's: its host agent type or role is the player agent's. */
const isPlayer = (r: { agentType?: string; role?: string }) => [r.agentType, r.role].some((t) => /(?:^|[:/])player$/i.test(t ?? ''));

/** How the game's look is judged: against its locked targets, against images with no list yet, or by a critic round. */
const judgedBy = (root: string, data: TargetsData | null) => (data?.locks.length && data.targets.some((t) => t.state === 'accepted') ? 'targets' : targetImages(root).length ? 'no-list' : 'critic');

/**
 * What the next critic round of a game counts as, with its number. In a game with no target pictures the look check is a
 * critic round, and one made while the game is built is a `look` check: it uses up none of the critic pass's rounds. That
 * is while a milestone has something left to build (up to the clock's own time for quality work), and once the pass had its
 * rounds with no clock running. Else it is a round of the `critic` pass, past the budget too, where the finished game may
 * still have to be judged. Or `none`: the pass is waived, its rounds or its time are used up, or only the last is left,
 * which waits for the finished game.
 * @param [opts] `logged`: a round's number: when it is the newest in the log, it is counted as the next one again
 */
export function nextCriticUse(root: string, project: Record<string, any>, { now = new Date(), logged }: { now?: Date; logged?: number } = {}): { round: number; use: CriticUse } {
  const read = budgetFactsAt(root, project);
  const again = logged !== undefined && logged === read.criticLast?.n;
  const facts = again ? { ...read, criticRounds: read.criticRounds - 1 } : read;
  const rep = budgetReport(project, { now, ...facts });
  const round = again ? logged : (facts.criticLast?.n ?? 0) + 1;
  const targets = readTargets(root);
  const looks = judgedBy(root, targets.ok ? targets.data : null) === 'critic';
  const finishing = project.stage === 'finishing' || project.stage === 'done';
  const building = !finishing && facts.milestones?.content === false;
  const clock = rep.set && rep.clock.known && !rep.clock.done ? rep.clock : null;
  if (facts.criticLast?.waived) return { round, use: 'none' };
  if (looks && building && !['critic', 'finishing'].includes(clock?.phase?.id ?? '')) return { round, use: 'look' };
  if (rep.critic?.fits) return { round, use: building && keepsLastRound(rep.caps, facts.criticRounds) ? 'none' : 'critic' };
  if (!looks) return { round, use: 'none' };
  return { round, use: clock ? (clock.past ? 'critic' : 'none') : finishing ? 'none' : 'look' };
}

/**
 * Is critic round `n`, which no packet tells of (a game no packet films), a look check as the game stands now? Only the
 * newest round can be, logged or about to be: `pixelriver critic record` asks when it is made.
 */
export function newestIsLookCheck(root: string, project: Record<string, any>, n: number): boolean {
  const next = nextCriticUse(root, project, { logged: n });
  return next.round === n && next.use === 'look';
}

/**
 * The facts checksDue decides on, read from the project's records.
 * @param project pixelriver/project.json as the user's yes on this machine stands
 */
export function checkFacts(root: string, project: Record<string, any>, { now = new Date() }: { now?: Date } = {}): CheckFacts {
  const wikiRoot = wikiRootFor(root, project);
  const stage = project.stage;
  const b = budgetOf(project);
  const clock = budgetClock(budgetOf(withHold(project, holdSince(root), now)), now);
  const plan = planOutline(readWikiPage(wikiRoot, 'plan.md'));
  const first = plan.milestones[0] ?? null;
  const changedAt = newestGameChange(root)?.at ?? null;
  // art on screen: an art file with a receipt ships in the game, and the game has run since it was made
  const art = readAllAssetMeta(root).filter((m) => ART_RE.test(String(m.asset)) && isUnderDirs(m.asset, SHIPPED_SOURCE_DIRS)).map((m) => Date.parse(String(m.createdAt ?? ''))).filter((t) => Number.isFinite(t));
  const ranAt = Math.max(...['playtest', 'scenarios'].map((kind) => newestRun(root, kind) ?? -Infinity));
  // the first loop: M1 finished, or most of it in with the whole scenario gate green (M1 can stay open for days while the
  // owner's requests are filed into it)
  const loop = !first ? null
    : first.open === 0 ? `${first.id} is finished`
      : first.done * 3 >= first.total * 2 && gateGreen(root) ? `${first.id} has ${first.done} of ${first.total} tasks done and every scenario passes`
        : null;
  const targets = readTargets(root);
  const data = targets.ok ? targets.data : null;
  const passes = trendPasses(data);
  const juice = readWikiPage(wikiRoot, 'polish/juice.md');
  const rounds = juice && !juice.error ? criticLog(juice.body)?.rounds ?? [] : [];
  const by = judgedBy(root, data);
  const judge: CheckFacts['judge'] = by === 'critic' ? { by, ...nextCriticUse(root, project, { now }) } : by === 'no-list' ? { by, locked: Boolean(data?.locks.some((l) => l.scope === 'game')) } : { by };
  const lastRound = rounds.at(-1);
  // a round logged with no record of its time (a fresh clone) ran before the page that logs it was last changed
  const roundAt = lastRound ? Date.parse(criticRoundAt(root, lastRound.n) ?? '') || statSync(path.join(wikiRoot, 'polish', 'juice.md')).mtimeMs : NaN;
  const lookAt = judge.by === 'critic' ? roundAt : Date.parse(passes.at(-1)?.at ?? '');
  const players = readAgentRuns(root).filter(isPlayer);
  const playAt = Math.max(...players.filter((r) => r.doneAt).map((r) => Date.parse(r.startedAt ?? r.doneAt!)), -Infinity);
  const requests = requestBlocks(readBrief(root) ?? '').filter((r) => r.na === null).map((r) => ({ at: stampMs(r.time), look: r.parts.some((p) => LOOK_RE.test(p)) }));
  const plans = plansAfter(root, wikiRoot, [lookAt, playAt]);
  const since = (at: number, look: boolean): Since | null => {
    if (!Number.isFinite(at)) return null;
    const then = plans.get(at) ?? null;
    const doneThen = new Set(then?.milestones.filter((m) => m.open === 0).map((m) => m.id));
    const closed = (o: typeof plan) => o.milestones.reduce((n, m) => n + m.done, 0);
    return {
      at,
      milestones: then ? plan.milestones.filter((m) => m.open === 0 && !doneThen.has(m.id)).map((m) => m.id) : [],
      tasks: then ? Math.max(0, closed(plan) - closed(then)) : 0,
      art: art.filter((t) => t > at).length,
      requests: requests.filter((r) => r.at !== null && r.at > at && (!look || r.look) && changedAt !== null && changedAt > r.at).length,
    };
  };
  return {
    // no stage set reads as building once a plan task is done, as lint and the hooks read it
    building: stage === 'building' || stage === 'finishing' || (stage === undefined && plan.done > 0),
    hours: b?.hours ?? null,
    endedAt: clock?.known && clock.past && !clock.done ? Date.parse(clock.deadline) : null,
    changedAt,
    loop,
    art: art.length && ranAt >= Math.min(...art) ? `${count(art.length, 'art file')} ${art.length === 1 ? 'is' : 'are'} in the running game` : null,
    judge,
    drive: isBabylonLiteGame(root) ? 'runs' : installedKit(root) ? 'steps' : isDesktopGame(project) ? 'none' : 'runs',
    look: since(lookAt, true),
    play: since(playAt, false),
    playing: players.some((r) => !r.doneAt && !r.supersededAt && now.getTime() - Date.parse(r.startedAt ?? '') < PLAYER_RUN_MS),
  };
}

/** Did the last full scenario run pass (.pixelriver/scenarios/last-green.json)? */
function gateGreen(root: string) {
  try {
    return field(JSON.parse(readFileSync(path.join(root, LAST_GREEN), 'utf8')), 'ok') === true;
  } catch {
    return false; // no full run on record
  }
}

/** The target images there are (pixelriver/wiki/art/targets/*.png and the like; its subfolders left out). */
function targetImages(root: string) {
  try {
    return readdirSync(path.join(root, targetArtDir(root))).filter((f) => /\.(?:png|jpe?g|webp)$/i.test(f));
  } catch {
    return []; // no folder yet
  }
}

/** The names of the compare sheets on record: `<capture>-vs-<frame>` under .pixelriver/, and those the target scores cite. */
function compareSheets(root: string, data: TargetsData) {
  const names: string[] = [];
  const list = (...rel: string[]) => {
    try {
      return readdirSync(path.join(root, '.pixelriver', ...rel));
    } catch {
      return [];
    }
  };
  names.push(...list('compare'));
  for (const [kind, re] of [['critic', /^r\d+$/], ['targets', /^check-\d+$/]] as const) for (const d of list(kind).filter((n) => re.test(n))) names.push(...list(kind, d, 'compare'));
  for (const t of data.targets) for (const s of t.scores) for (const e of Array.isArray(s.evidence) ? s.evidence : []) if (typeof e === 'string') names.push(path.posix.basename(e.replace(/\\/g, '/')));
  return names;
}

/** The locked frames `pixelriver look --beside` put the game beside, project-relative (look.mts recordBeside writes it, next to the look folders, which come and go). */
export const LOOKED_FILE = path.join('.pixelriver', 'look', 'beside.json');
/** The frames on that record; none when nothing on it reads. */
export function framesLookedAt(root: string): string[] {
  try {
    const v: unknown = JSON.parse(readFileSync(path.join(root, LOOKED_FILE), 'utf8'));
    return Array.isArray(v) ? v.filter((f): f is string => typeof f === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * The locked state frames (project-relative, newest lock's file of each state) that no compare sheet and no look on record
 * puts beside the game: a title or a menu frame nobody looks at again is how a built screen drifts from it.
 */
export function framesNotCompared(root: string): string[] {
  const read = readTargets(root);
  if (!read.ok || !read.data) return [];
  const frames = new Set<string>();
  for (const lock of read.data.locks) for (const i of lock.images) if (typeof i.state === 'string' && !/\/alternates\//.test(i.file) && existsSync(path.join(root, i.file))) frames.add(i.file);
  if (!frames.size) return [];
  const sheets = compareSheets(root, read.data).map((n) => n.toLowerCase());
  const looked = framesLookedAt(root);
  return [...frames].filter((f) => {
    if (looked.includes(f)) return false;
    const stem = path.posix.basename(f, path.posix.extname(f)).replace(/[^\w.-]+/g, '-').toLowerCase();
    return !sheets.some((n) => n.includes(`-vs-${stem}.`));
  });
}

/**
 * What `pixelriver status` and `pixelriver milestone close` say of the checks: the ones due (checksDue) and, once the game
 * has something on screen, the locked frames never put beside a capture (framesNotCompared).
 */
export function checksNow(root: string, project: Record<string, any>, { now = new Date() }: { now?: Date } = {}): { due: DueCheck[]; frames: string[] } {
  const facts = checkFacts(root, project, { now });
  return { due: checksDue(facts), frames: facts.building && (facts.art ?? facts.loop) ? framesNotCompared(root) : [] };
}

/** "never compared with a capture: title.png, play.png: pixelriver compare <capture> <frame>", or null when every frame was. */
export function framesLine(frames: readonly string[]): string | null {
  if (!frames.length) return null;
  const names = frames.map((f) => path.posix.basename(f));
  return `never compared with a capture: ${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''}: pixelriver compare <capture of that screen> ${frames[0]}`;
}
