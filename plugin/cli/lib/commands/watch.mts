// `pixelriver watch [--once] [--interval <seconds>]`: the optional, experimental PixelRiver monitor. Claude Code starts it
// from plugin/monitors/monitors.json with each session (plugin monitors never start under -p; outside a PixelRiver
// project it waits, writing nothing, for the one pixelriver init makes there, since the host starts it only once), and
// each line it prints reaches the agent as a notification. One line, once, when:
//   - the owner sent notes in the Play window, or a request for the build from any window or Home, and nothing listens for them (no
//     `pixelriver play wait` or `turn wait` runs: listening.mts) for two checks in a row; said again, still nothing listening, once RETELL_MS passed and the
//     agent made a step since (activity.mts): a line it let pass is said once more, and none pile up behind one long step;
//   - the budget clock crosses Finishing time (87.5%, or under 2 h 15 min before the end, not before 70%) or the end of the budget;
//   - a helper in the agent ledger (.pixelriver/agents.jsonl) has written nothing to its notes file for agentMinutes or more;
//   - a critic's scores file (.pixelriver/critic/r<n>/scores.md or scores-<k>.md) is complete, or is partial and has not
//     changed for agentMinutes (a critic the ledger does not hold);
//   - a dev server a PixelRiver run started still holds its port after that run ended (two checks in a row);
//   - a helper track is all in, or its staged tree gated green, while another track's helpers are still out
//     (tracks.mts readinessEvents): commit it on its own now.
// While the owner's pause stands (owner-hold.mts) only the first of these is said, since it brings what they sent: a line
// reaches an idle agent as a turn of its own, and the others tell it to go on. They wait, and are said once the pause is
// over if they still hold.
// The first check of a run only notes what is already true; later checks print what changes. --once prints what is
// true now and exits, leaving out the rounds polish/juice.md logs already. A check that throws (the budget, helpers,
// scores, tracks or ports check) is said once with its error while the others still run; --once then exits 1. Outside a PixelRiver project --once prints nothing
// and exits 0. It reads small files only and makes no network calls (the port check connects to localhost). Its behaviour
// on Windows hosts is unverified. While the monitor runs it touches .pixelriver/watch.json (listening.mts markWatch), so
// the Play window knows a note nothing listens for still reaches the agent through it (activity.mts reachOf).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { count, usage } from '../output.mts';
import { PROJECT_FILE, findProjectRoot, readProject } from '../project.mts';
import { budgetReport, capsOf, fmtClock } from '../budget.mts';
import { CRITIC_DIMENSIONS, budgetFactsAt, criticLog, readWikiPage, wikiRootFor } from '../wiki.mts';
import { toPosix } from '../paths.mts';
import { DIMENSION_LABELS } from '../progress.mts';
import { agentStates } from '../agent-ledger.mts';
import { readinessEvents, trackReadiness } from '../tracks.mts';
import { devServerRecords, isSameProcess } from '../serve.mts';
import { portOpen } from '../wiki-records.mts';
import { LISTEN_BEAT_MS, listensFor, markWatch } from '../listening.mts';
import { readActivity } from '../activity.mts';
import { holdText, readHold } from '../owner-hold.mts';
import { pixelriverHome } from '../services/home.mts';
import { sentToAgent } from '../turns.mts';
import type { CommandContext } from './index.mts';

/** Seconds between checks by default: an event reaches the agent within about a minute. */
export const WATCH_INTERVAL_S = 30;
/** Checks in a row a port must stay held before it is reported. */
const HELD_CHECKS = 2;
/** Checks in a row notes must wait with nothing listening before they are reported (a wait that just handed some over is restarted by then). */
const UNHEARD_CHECKS = 2;
/** A notes line is said again after this long, still nothing listening, once the agent made a step since it was said. */
export const RETELL_MS = 5 * 60_000;

/** A fresh watch state: what was already reported (or already true at the first check). */
export function watchState(): { primed: boolean; crossed: Set<string>; silent: Set<string>; scored: Set<string>; held: Map<number, number>; unheard: Map<string, number>; told: Map<string, number>; reported: Set<string>; errors: Set<string>; failed: string[] } {
  return { primed: false, crossed: new Set(), silent: new Set(), scored: new Set(), held: new Map(), unheard: new Map(), told: new Map(), reported: new Set(), errors: new Set(), failed: [] };
}

/**
 * Record that one check threw: `state.failed` names it for this step, and its line is returned the first time this
 * check fails with this message (null after that).
 */
function checkFailed(state: ReturnType<typeof watchState>, name: string, err: unknown) {
  state.failed.push(name);
  const msg = String(err instanceof Error ? err.message : err).replace(/\s+/g, ' ').slice(0, 200);
  const key = `${name}:${msg}`;
  if (state.errors.has(key)) return null;
  state.errors.add(key);
  return `PixelRiver watch: the ${name} check failed: ${msg}`;
}

/** Dimension ids and display names (lower case) to their id. */
const DIM_NAMES = new Map(CRITIC_DIMENSIONS.flatMap((d) => [[d.toLowerCase(), d], [String(DIMENSION_LABELS[d] ?? d).toLowerCase(), d]]));
/** A scores row: "| coreLoop | 7.5 | … |" or "| Core loop | 7.5 |". */
const SCORE_ROW_RE = /^\s*\|\s*([^|]+?)\s*\|\s*(\d{1,2}(?:\.\d)?)\s*(?:\/\s*10\s*)?\|/;
/** The critic's closing line: the one change it would make first. */
const FIRST_CHANGE_RE = /\b(?:first|one)\b[^|\n]{0,60}\bchange\b|\bchange\b[^|\n]{0,30}\bfirst\b/i;

/**
 * A critic scores file's state: the dimensions it scores and whether it is complete (all 13 scored, or at least one
 * scored and the closing "change I would make first" line written).
 */
export function scoresState(text: string) {
  const dims = new Set();
  let closing = false;
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = SCORE_ROW_RE.exec(line);
    const dim = m ? DIM_NAMES.get(m[1].replace(/[*_`]/g, '').trim().toLowerCase()) : null;
    if (dim) dims.add(dim);
    else if (!/^\s*\|/.test(line) && FIRST_CHANGE_RE.test(line)) closing = true;
  }
  return { dims: dims.size, complete: dims.size === CRITIC_DIMENSIONS.length || (dims.size > 0 && closing) };
}

/** The critic scores files: `[{ round, rel, file }]` under .pixelriver/critic/r<n>/ (scores.md and scores-<k>.md). */
function scoresFiles(root: string) {
  const base = path.join(root, '.pixelriver', 'critic');
  const out: { round: number; rel: string; file: string }[] = [];
  let rounds = [];
  try {
    rounds = readdirSync(base).filter((n) => /^r\d{1,3}$/.test(n));
  } catch {
    return out;
  }
  for (const r of rounds) {
    let names = [];
    try {
      names = readdirSync(path.join(base, r)).filter((n) => /^scores(?:-[\w-]{1,40})?\.md$/i.test(n));
    } catch {
      continue;
    }
    for (const n of names) out.push({ round: Number(r.slice(1)), rel: `.pixelriver/critic/${r}/${n}`, file: path.join(base, r, n) });
  }
  return out.sort((a, b) => a.round - b.round || (a.rel < b.rel ? -1 : 1));
}

const readText = (file: string) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

/** A file's last write (ms), or null. */
const mtimeMs = (file: string) => {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return null;
  }
};

/** A project-relative path as the scores files are named (".pixelriver/critic/r2/scores-1.md"), or null. */
const relKey = (rel: unknown) => (typeof rel === 'string' && rel.trim() ? toPosix(rel.trim()).replace(/^\.\//, '') : null);

/** The critic rounds polish/juice.md logs (their numbers), or none. */
function loggedRounds(root: string, project: ReturnType<typeof readProject> | null) {
  try {
    const page = project ? readWikiPage(wikiRootFor(root, project), 'polish/juice.md') : null;
    return new Set(page && !page.error ? (criticLog(page.body)?.rounds ?? []).map((r) => r.n) : []);
  } catch {
    return new Set();
  }
}

/**
 * One check: the lines to print for what changed since the last check (`state` is updated). The first check of a
 * state only records what is already true, unless `report` (the --once view: everything true now). While the owner's pause
 * stands, the notes they sent and nothing else: the rest stays unmarked for the first check after it.
 * @param root project root
 */
export async function watchStep(root: string, state: ReturnType<typeof watchState>, { now = new Date(), report = false, probe = portOpen, alive = isSameProcess, home }: { now?: Date; report?: boolean; probe?: (port: number) => Promise<boolean>; alive?: (pid: number, startedAt: number) => boolean; home?: string } = {}): Promise<string[]> {
  // the first check of a run only notes what is already true
  const quiet = !report && !state.primed;
  const out: string[] = [];
  const once = (set: Set<string>, key: string, line: string) => {
    if (set.has(key)) return;
    set.add(key);
    if (!quiet) out.push(line);
  };
  state.failed = [];
  const onHold = readHold(root) !== null;
  // each check runs on its own: one that throws is said (once per message) and the others still run
  const check = async (name: string, fn: () => unknown) => {
    if (onHold && name !== 'notes') return;
    try {
      await fn();
    } catch (err) {
      const line = checkFailed(state, name, err);
      if (line) out.push(line);
    }
  };
  let project = null;
  try {
    project = readProject(root);
  } catch {
    project = null;
  }
  const caps = capsOf(project);
  // the budget clock
  await check('budget', () => {
    const r = project ? budgetReport(project, { now, ...budgetFactsAt(root, project) }) : ({ set: false } as const);
    if (!r.set || !r.clock.known || r.clock.done) return;
    const c = r.clock;
    const used = `${c.elapsed} of ${c.total} min`;
    const marks = [
      { id: 'finishing', at: c.finishingAt, line: `PixelRiver budget: ${used} used, Finishing is due (${fmtClock(c.finishingAt)}): stop adding; pixelriver project set stage=finishing, then the done audit (pixelriver budget)` },
      { id: 'end', at: c.total, line: `PixelRiver budget: ${used} used, the budget is spent: finish now; known gaps go in the final note (pixelriver budget)` },
    ];
    for (const m of marks) if (c.elapsed >= m.at) once(state.crossed, m.id, m.line);
  });
  // helpers whose notes file stays silent past agentMinutes
  let helpers: ReturnType<typeof agentStates> = [];
  await check('helpers', () => {
    helpers = agentStates(root, now);
    for (const a of helpers) {
      // a helper the host tracks (an agent id: SubagentStop closes it) is running inside its box, notes or none
      if (a.agentId && a.state === 'running') continue;
      const silentFor = a.notesAgeMin ?? a.ranMin;
      if (silentFor < caps.agentMinutes) continue;
      const what = a.notesAgeMin === null ? `has written no notes file (${a.notes ?? 'none named'}) in ${a.ranMin} min` : `has not changed its notes file ${a.notes} for ${a.notesAgeMin} min`;
      // one the host tracks and has not reported ended may still be at work: its work is never handed out twice
      const next = a.agentId && a.state !== 'dead' ? 'the host has reported no end, so it may still be at work; use what its notes hold meanwhile' : `use what it wrote, relaunch the missing items, then pixelriver agent done ${a.name}`;
      once(state.silent, `${a.name}@${a.started}`, `PixelRiver helper ${a.name} (${a.role}) ${what} (agentMinutes ${caps.agentMinutes}): ${next}`);
    }
  });
  // critic scores files: complete ones, and partial ones that stopped changing (a critic the ledger does not hold). A
  // round polish/juice.md logs already is history: --once leaves it out, and a file of it completing later is said so
  await check('scores', () => {
    const logged = loggedRounds(root, project);
    const ledgerNotes = new Set(helpers.map((a) => relKey(a.notes)).filter(Boolean));
    for (const f of scoresFiles(root)) {
      if (report && logged.has(f.round)) continue;
      if (state.scored.has(f.rel)) continue; // one report per file: a later rewrite of a complete file is the same round
      const s = scoresState(readText(f.file));
      const dims = `${s.dims} of ${CRITIC_DIMENSIONS.length} dimensions scored`;
      if (s.complete) {
        const next = logged.has(f.round) ? `after round ${f.round} was logged in polish/juice.md: add what it changes to that round, then pixelriver critic scores` : 'log the round in polish/juice.md, then pixelriver critic scores';
        once(state.scored, f.rel, `PixelRiver critic r${f.round}: ${f.rel} is complete (${dims}): ${next}`);
        continue;
      }
      const mtime = mtimeMs(f.file);
      const ageMin = mtime === null ? null : Math.floor((now.getTime() - mtime) / 60000);
      if (!s.dims || logged.has(f.round) || ledgerNotes.has(f.rel) || ageMin === null || ageMin < caps.agentMinutes) continue;
      // keyed by the write it stopped at: a file that changes and stops again is said again
      once(state.silent, `${f.rel}@${mtime}`, `PixelRiver critic r${f.round}: ${f.rel} is partial (${dims}) and has not changed for ${ageMin} min (agentMinutes ${caps.agentMinutes}): the critic may have stopped; use what it scored and relaunch it for the rest`);
    }
  });
  // a track all in while another is still out: say it once, so its commit never waits for the slowest track
  await check('tracks', () => {
    for (const e of readinessEvents(trackReadiness(root, { now }))) once(state.reported, `track:${e.key}`, e.line);
  });
  // notes the owner sent in the Play window, or a request for the build from anywhere, that nothing listens for: said once per window and
  // count until they are taken, after UNHEARD_CHECKS checks in a row (--once: now); said again once RETELL_MS passed and
  // the agent made a step since (a host hands its agent nothing in the middle of a step, so a line said then is read at
  // the step's end: no new line while it is still on that step)
  await check('notes', async () => {
    const play = await sentToAgent(root, { ...(home ? { home } : {}), now });
    const key = play?.waiting && !listensFor(root, 'play', now) ? `notes:${play.session}:${play.stamp}` : null;
    for (const k of [...state.unheard.keys()]) if (k !== key) state.unheard.delete(k);
    for (const k of [...state.told.keys()]) if (k !== key) state.told.delete(k);
    // what comes once these were taken is news again
    if (!key) for (const k of [...state.reported]) if (k.startsWith('notes:')) state.reported.delete(k);
    if (!play || !key) return;
    const where = play.steer ? 'for the build' : 'in the Play window';
    const n = (state.unheard.get(key) ?? 0) + 1;
    state.unheard.set(key, n);
    if (n < UNHEARD_CHECKS && !report) return;
    const them = play.waiting === 1 ? 'it' : 'them';
    const told = state.told.get(key);
    if (told === undefined) {
      // said during the owner's pause too, before any other check has run (never quiet: the first check says none)
      if (!state.reported.has(key)) out.push(`PixelRiver Play: the owner sent ${count(play.waiting, 'thing')} ${where} and nothing listens for ${them}: run pixelriver turn wait in the background now (it hands ${them} over at once), and again after each answer`);
      state.reported.add(key);
      state.told.set(key, now.getTime());
      return;
    }
    if (now.getTime() - told < RETELL_MS) return;
    const a = readActivity(root, { now });
    if (a && !(Date.parse(a.at) > told)) return;
    state.told.set(key, now.getTime());
    out.push(`PixelRiver Play: still nothing listens for the ${count(play.waiting, 'thing')} the owner sent ${where}: run pixelriver turn wait in the background before your next step (it hands ${them} over at once)`);
  });
  // a dev server whose PixelRiver run ended still holds its port
  await check('ports', async () => {
    for (const rec of devServerRecords(root)) {
      const key = `port:${rec.port}@${rec.spawnedAt}`;
      if (state.reported.has(key)) continue; // said once: no more probes or process queries for it
      let open = false;
      try {
        open = await probe(rec.port);
      } catch {
        open = false;
      }
      const owner = rec.owner && Number.isInteger(rec.owner.pid) ? rec.owner : null;
      // the owner check runs a process query (PowerShell on Windows): only for a port that is held
      const ownerAlive = open && owner ? Boolean(alive(owner.pid, owner.startedAt)) : false;
      const n = open && !ownerAlive ? (state.held.get(rec.port) ?? 0) + 1 : 0;
      state.held.set(rec.port, n);
      if (n >= HELD_CHECKS || (report && open && !ownerAlive)) {
        once(state.reported, key, `PixelRiver port ${rec.port} is still held by a dev server a PixelRiver run started (${rec.cmd.slice(0, 80)}) after that run ended: playtest it directly (pixelriver playtest http://localhost:${rec.port}/) or let the next pixelriver playtest stop it`);
      }
    }
  });
  if (!onHold) state.primed = true;
  return out;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** @param ctx */
export async function run(ctx: CommandContext & { env?: Record<string, string | undefined>; deps?: { now?: () => Date; probe?: (port: number) => Promise<boolean>; alive?: (pid: number, startedAt: number) => boolean; sleep?: (ms: number) => Promise<void>; maxSteps?: number } }) {
  const { flags, argv } = ctx;
  if (argv.length) usage(`pixelriver watch takes no arguments (got "${String(argv[0]).slice(0, 40)}")`);
  const interval = flags.interval === undefined ? WATCH_INTERVAL_S : Number(flags.interval);
  if (!Number.isFinite(interval) || interval < 5 || interval > 3600) usage('--interval takes seconds from 5 to 3600');
  const isProject = (dir: string) => {
    try {
      statSync(path.join(dir, PROJECT_FILE));
      return true;
    } catch {
      return false;
    }
  };
  let root = findProjectRoot(ctx.cwd);
  if (!isProject(root) && flags.once === true) return { data: null, silent: true };
  const deps = ctx.deps ?? {};
  const now = () => (deps.now ? deps.now() : new Date());
  const home = pixelriverHome(ctx.env ?? process.env);
  const step = (state: ReturnType<typeof watchState>, report: boolean) => watchStep(root, state, { now: now(), report, home, ...(deps.probe ? { probe: deps.probe } : {}), ...(deps.alive ? { alive: deps.alive } : {}) })
    .catch((err) => [checkFailed(state, 'watch', err)].filter(Boolean));
  if (flags.once === true) {
    const state = watchState();
    const lines = await step(state, true);
    const exitCode = state.failed.length ? 1 : 0;
    const hold = lines.length ? null : readHold(root);
    if (!lines.length) return { data: [], text: hold ? `PixelRiver watch: the build is ${holdText(hold, now())}, so only what they send in the Play window or Home is reported, and nothing waits` : 'PixelRiver watch: nothing to report', textOnly: true };
    return { data: lines, text: lines.join('\n'), textOnly: true, ...(exitCode ? { exitCode } : {}) };
  }
  // the monitor: runs until the host stops it; each event is one line on stdout as it happens
  const wait = deps.sleep ?? sleep;
  const more = (i: number) => deps.maxSteps === undefined || i < deps.maxSteps;
  let i = 0;
  // the host starts it once, with the session: where no game is yet (a new game's empty folder, a game before its
  // onboarding) it waits, quietly and writing nothing, for the project pixelriver init makes
  for (; !isProject(root); i++) {
    if (!more(i)) return { data: null, silent: true };
    await wait(interval * 1000);
    root = findProjectRoot(ctx.cwd);
  }
  // its file says it runs (markWatch, on the clock: a reader compares it with the clock)
  const state = watchState();
  markWatch(root);
  const beat = setInterval(() => markWatch(root), LISTEN_BEAT_MS);
  try {
    for (; more(i); i++) {
      for (const line of await step(state, false)) ctx.stdout.write(`${line}\n`);
      await wait(interval * 1000);
    }
  } finally {
    clearInterval(beat);
  }
  return { data: null, silent: true };
}
