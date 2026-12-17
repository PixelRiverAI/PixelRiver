// What the Home page shows about a game, in the owner's words: the one source for the page's `api/home`, for
// `pixelriver status --json` and for anything else that tells the owner where the game stands. A reader: it computes on
// demand from what exists (the project file, the wiki's plan and log, the locked look, the scene rounds, the play
// sessions, the bake-offs, the agent's activity record, the rows of turns.mts) and stores nothing.
//
//   { title, pitch, stage: { id, label }, clock, style, agent, nothing, turns, built,
//     game: { target, capture, look, plan, lanes, play }, trail, version }
//
// Every sentence here is one a person reads: a milestone is "milestone 2 of 3" (never "M2"), a scene is named by its
// words, and nothing names a lens, a command or a file. File paths (`game.target.file`, `game.capture.file`) are for
// the page server, which serves the pictures by index and never sends a path to the browser.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { durationText, ownerActivity, readActivity } from './activity.mts';
import { fmtClock } from './budget.mts';
import { field, isRecord } from './guards.mts';
import { listensFor } from './listening.mts';
import { memoText } from './file-memo.mts';
import { isViteProject } from './kit-driver.mts';
import { isInsideRel } from './paths.mts';
import { isReviewSession, newestReview } from './play-review.mts';
import { buildCards, listNotes, noteStatus, readSession, sessionIds, steeringMode } from './play.mts';
import { clip, computeProgress, planOutline } from './progress.mts';
import { readProject } from './project.mts';
import { grantedProject } from './machine-record.mts';
import { readGameStyle } from './game-style.mts';
import { lockedLeads, readScenes } from './scene-store.mts';
import type { SceneRound } from './scene-store.mts';
import { readTargets } from './game-targets.mts';
import { ownerTurns } from './turns.mts';
import { unattendedReason } from './unattended.mts';
import { BRIEF_FILE, BRIEF_STUB_MARK, gitCall, readWikiPage, wikiRootFor } from './wiki.mts';

/** The trail shows this many rows before "Show all". */
export const TRAIL_SHOWN = 6;
const MONTHS = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
const PICTURE_RE = /\.(png|jpe?g|webp)$/i;
const MAX_PITCH = 400;
const MAX_TASK = 90;
/** What a bake-off records as `decidedBy` when the pick was the owner's. */
const OWNER_PICKS = Object.freeze(['human', 'both:agreed', 'both:overridden']);

type Safe = {
  <T>(f: () => T): T | null;
  <T, F>(f: () => T, fallback: F): T | F;
};
const safe: Safe = <T, F = null>(f: () => T, fallback: F | null = null): T | F | null => {
  try {
    return f();
  } catch {
    return fallback;
  }
};
/** Text from a file as part of one line: control, format and line-separator characters become a space. */
const oneLine = (text: unknown) => String(text ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/ {2,}/g, ' ').trim();
const words = (slug: unknown) => String(slug ?? '').replace(/[-_]+/g, ' ').trim();
const upperFirst = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const lowerFirst = (s: string) => (s && !/^[A-Z]{2}/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
const noStop = (s: unknown) => String(s ?? '').replace(/[.\s]+$/, '');
const one = (n: number) => (Math.round(n * 10) / 10).toFixed(1);

/** "2 Nov" for a time (an ISO time, or a `YYYY-MM-DD` day read as a day on this computer's calendar). */
export function dayText(when: string | number | Date) {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(when ?? ''));
  const d = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])) : new Date(when);
  return Number.isNaN(d.getTime()) ? '' : `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** A sortable time for a trail row: an ISO time as it is, a day as its noon. */
const sortTime = (when: string) => {
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(String(when)) ? `${when}T12:00:00` : when);
  return Number.isFinite(t) ? t : 0;
};

/** The owner's first request, word for word: the first fenced block under "First request" in the brief, or null. */
function pitchOf(root: string) {
  const text = safe(() => readFileSync(path.join(root, BRIEF_FILE), 'utf8'));
  if (typeof text !== 'string') return null;
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const head = lines.findIndex((l) => /^#{1,3}\s+first request\b/i.test(l));
  if (head < 0) return null;
  const open = lines.findIndex((l, i) => i > head && /^\s*(`{3,}|~{3,})/.test(l));
  const next = lines.findIndex((l, i) => i > head && /^#{1,3}\s/.test(l));
  if (open < 0 || (next >= 0 && open > next)) return null;
  const fence = /^\s*(`{3,}|~{3,})/.exec(lines[open])![1];
  const close = lines.findIndex((l, i) => i > open && l.trim().startsWith(fence));
  const said = oneLine(lines.slice(open + 1, close < 0 ? lines.length : close).join(' '));
  if (!said || said.includes(BRIEF_STUB_MARK)) return null;
  return said.length > MAX_PITCH ? `${said.slice(0, MAX_PITCH - 1).trimEnd()}…` : said;
}

/** The newest play session that is no look review, or null. */
export function newestPlay(root: string) {
  for (const id of sessionIds(root)) {
    const s = safe(() => readSession(root, id));
    if (s && !isReviewSession(s)) return s;
  }
  return null;
}

/** A different Play session can start again at build one. Bind actions to the displayed session and build. */
export function historyKey(session: NonNullable<ReturnType<typeof newestPlay>>) {
  return createHash('sha256').update(JSON.stringify([session.id, session.build?.n, session.build?.builtAt])).digest('hex');
}

export function directionLog(notes: ReturnType<typeof listNotes>) {
  const log = notes.filter(steeringMode).reverse();
  const last = log.find((note) => steeringMode(note) !== 'direction' && noteStatus(note) !== 'wontfix');
  return {
    pauseRequested: !!last && steeringMode(last) === 'pause',
    directions: log.slice(0, 3).map((note) => ({
      mode: steeringMode(note), status: noteStatus(note),
      text: typeof note.items[0]?.text === 'string' ? note.items[0].text.slice(0, 240) : '',
    })),
  };
}

/** A picture inside the game's folder that exists, by its project-relative path, with when it was written; else null. */
function picture(root: string, rel: unknown) {
  if (typeof rel !== 'string' || !PICTURE_RE.test(rel)) return null;
  const inside = path.relative(root, path.resolve(root, rel));
  if (!isInsideRel(inside)) return null;
  const st = safe(() => statSync(path.join(root, inside)));
  return st?.isFile() ? { file: inside.split(path.sep).join('/'), at: new Date(st.mtimeMs).toISOString() } : null;
}

/**
 * The newest screenshot of a playtest run (`.pixelriver/playtest/<stamp>/`): the last one its report lists, else its newest
 * PNG; its project path and time, or null. `sprite place` places a sprite on it too.
 */
export function newestRunShot(root: string) {
  const base = path.join(root, '.pixelriver', 'playtest');
  const runs = safe(() => readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort().reverse(), []);
  for (const run of runs.slice(0, 12)) {
    const dir = path.join(base, run);
    const report = safe(() => JSON.parse(readFileSync(path.join(dir, 'report.json'), 'utf8')));
    // the report is PixelRiver's own; Array.isArray proves the list (not its items, which the filter tests), and a
    // split by a separator that cannot match empty text always gives at least one part
    const listed = Array.isArray(report?.screenshots) ? (report.screenshots as unknown[]).filter((s: unknown): s is string => typeof s === 'string').map((s) => s.split(/[\\/]/).pop()!) : [];
    const pngs = safe<string[], string[]>(() => readdirSync(dir).filter((n) => /\.png$/i.test(n)), []);
    const name = listed.reverse().find((n) => pngs.includes(n)) ?? pngs.sort().at(-1);
    const shot = name ? picture(root, path.relative(root, path.join(dir, name))) : null;
    if (shot) return shot;
  }
  return null;
}

/**
 * The look the owner picked beside the game as it is now: the scene with the newest scored round (its locked image,
 * that round's capture and how close it scored), else the first locked image beside the newest playtest screenshot.
 * `taken` is when the capture was made and what made it (the round, or a playtest), for its label and its age.
 */
function lookOf(root: string) {
  const leads = safe(() => lockedLeads(root), new Map());
  const read = safe(() => readScenes(root));
  let best = null;
  for (const [id, scene] of Object.entries(read?.ok ? read.data?.scenes ?? {} : {})) {
    if (!isRecord(scene) || !Array.isArray(scene.rounds)) continue;
    const scored = scene.rounds.filter((r): r is SceneRound & { mean: number } => typeof r?.mean === 'number').sort((a, b) => a.n - b.n);
    const last = scored.at(-1);
    if (!last || !leads.has(scene.fromState)) continue;
    // a round's at is the ISO time scene record writes (scene-record.mts:328); validateScenes does not check it
    const at = Date.parse((last.at ?? '') as string) || 0;
    if (!best || at > best.at) best = { id, scene, scored, last, at };
  }
  if (best) {
    const prev = best.scored.at(-2) ?? null;
    const gain = prev ? Math.round((best.last.mean - prev.mean) * 10) / 10 : 0;
    const name = upperFirst(words(best.id));
    const moved = !prev || gain === 0 ? '' : `, ${gain > 0 ? 'up' : 'down'} ${one(Math.abs(gain))} since round ${prev.n}`;
    const own = picture(root, best.last.capture);
    const capture = own ?? newestRunShot(root);
    return {
      target: picture(root, leads.get(best.scene.fromState)),
      capture,
      taken: own ? { round: best.last.n, at: best.at || Date.parse(own.at), ...codeOf(best.last) } : capture ? { round: null, at: Date.parse(capture.at), commit: null, dirty: false } : null,
      look: { scene: name, score: Math.round(best.last.mean * 10) / 10, gain, round: best.last.n, text: `${name} is ${one(best.last.mean)} of 10 close${moved}.`, was: `${name} was ${one(best.last.mean)} of 10 close at round ${best.last.n}${moved}.` },
    };
  }
  const lead = leads.get('play') ?? [...leads.values()][0] ?? null;
  const capture = newestRunShot(root);
  return { target: lead ? picture(root, lead) : null, capture, taken: capture ? { round: null, at: Date.parse(capture.at), commit: null as string | null, dirty: false } : null, look: null };
}

/** The code a round's capture shows: the commit scene record saw, and whether the game had changes not in it. */
function codeOf(round: unknown): { commit: string | null; dirty: boolean } {
  const commit = field(round, 'commit');
  return { commit: typeof commit === 'string' && /^[0-9a-f]{7,40}$/i.test(commit) ? commit : null, dirty: field(round, 'codeDirty') === true };
}

/** How long Home keeps git's answer for a capture's commit (Home asks every few seconds while the agent works). */
const CODE_CHECK_MS = 30_000;
const codeChecks = new Map<string, { at: number; changed: boolean | null }>();

/**
 * Whether the game's code differs now from what a capture shows: true or false from git for a capture of a known commit
 * with nothing uncommitted, else null (the build's time decides then: captureShown). The game's code as scene record's
 * codeDirty reads it (scene-packet.mts gameCodeDirty): the tracked files of the game's folder, pixelriver/ and
 * .pixelriver/ left out, committed since or changed in the working tree (an untracked file is in neither). Kept
 * CODE_CHECK_MS per game and commit.
 */
function codeChangedSince(root: string, taken: { commit: string | null; dirty: boolean } | null, now = Date.now()): boolean | null {
  if (!taken?.commit || taken.dirty) return null;
  const key = `${root}\0${taken.commit}`;
  const kept = codeChecks.get(key);
  if (kept && now - kept.at >= 0 && now - kept.at < CODE_CHECK_MS) return kept.changed;
  // an unknown commit (history rewritten) fails the call: null
  const out = safe(() => gitCall(root, ['diff', '--name-only', taken.commit!, '--', '.', ':(exclude)pixelriver', ':(exclude).pixelriver']), null);
  const changed = out === null ? null : out.trim().length > 0;
  // a long-lived Home server keeps only what has not expired
  if (codeChecks.size >= 32) for (const [k, v] of codeChecks) if (now - v.at >= CODE_CHECK_MS || now < v.at) codeChecks.delete(k);
  codeChecks.set(key, { at: now, changed });
  return changed;
}

/**
 * The capture as Home shows it: labelled by what made it and its day (never the current build, which may be newer),
 * and `behind` when the game has changed since: its code differs from the capture's commit (`codeChanged`, from
 * git), or, where git cannot tell, Play made a build of new inputs after it (not one served from the build cache, nor an
 * older build restored). `behind` says what brings the picture up to date; `look` then reads in the past tense.
 */
function captureShown(shown: ReturnType<typeof lookOf>, built: unknown, build: number | null, codeChanged: boolean | null) {
  const { capture, taken, look } = shown;
  if (!capture || !taken) return { capture: null, look };
  const day = Number.isFinite(taken.at) ? dayText(taken.at) : '';
  const what = taken.round !== null ? `Round ${taken.round}` : 'Playtest';
  const label = day ? `${what} · ${day}` : what;
  const builtAt = field(built, 'builtAt');
  const after = typeof builtAt === 'string' ? Date.parse(builtAt) : NaN;
  const rebuilt = build !== null && Number.isFinite(after) && Number.isFinite(taken.at) && after > taken.at && field(built, 'reused') !== true && !field(built, 'restored');
  const ask = `${taken.round !== null ? 'Ask your agent for a new scene round' : 'Ask your agent for a new playtest'} to update it.`;
  const since = `The game has changed since this picture${day ? ` from ${day}` : ''}`;
  const behind = codeChanged === true ? `${since}. ${ask}` : codeChanged === null && rebuilt ? `${since}: build ${build} is newer. ${ask}` : null;
  const { was, ...said } = look ?? { was: '' };
  return { capture: { ...capture, label, behind }, look: look ? { ...said, text: behind ? was : look.text } : null };
}

/** The plan as the owner reads it: the milestone in work with its tasks, and one line each for the one before and after. */
function planOf(outline: ReturnType<typeof planOutline>) {
  const all: readonly ((typeof outline.milestones)[number] | NonNullable<typeof outline.finishing>)[] = outline.milestones;
  const cur = outline.current ? all.find((m) => m.id === outline.current!.id) ?? (outline.finishing?.id === outline.current.id ? outline.finishing : null) : null;
  if (!cur) return null;
  const at = all.indexOf(cur);
  const finishing = at < 0;
  let seenNow = false;
  const tasks = cur.items.map((it) => {
    const state = it.closed ? 'done' : seenNow ? 'todo' : 'now';
    if (state === 'now') seenNow = true;
    return { state, text: clip(oneLine(it.claim), MAX_TASK) };
  });
  const line = (m: { title: string } | null | undefined, n: number) => (m ? { n, title: noStop(lowerFirst(oneLine(m.title))) } : null);
  return {
    n: finishing ? null : at + 1,
    of: all.length,
    title: finishing ? 'Finishing' : noStop(oneLine(cur.title)),
    done: cur.done,
    total: cur.total,
    tasks,
    now: tasks.find((t) => t.state === 'now')?.text ?? null,
    before: finishing ? line(all.at(-1), all.length) : line(all[at - 1], at),
    after: finishing ? null : all[at + 1] ? line(all[at + 1], at + 2) : outline.finishing ? { n: null, title: 'finishing' } : null,
  };
}

/** The three lanes as sentences: Works, Looks, You. `met` is true, false, or null when nobody judges (a hands-off build). */
function lanesOf(p: ReturnType<typeof computeProgress> | null | undefined) {
  const l = p?.lanes;
  if (!l) return [];
  const w = String(l.works?.text ?? '');
  const passed = /passed \((\d+) scenarios/.exec(w);
  let works = 'No full run of the scenarios yet';
  if (/\bpassed\b/.test(w)) works = passed ? `All ${passed[1]} scenarios pass` : 'The last full run of the scenarios passed';
  else if (/\bfailed\b/.test(w)) works = 'The last full run of the scenarios failed. Your agent is on it';
  if (l.works?.met === false && /\bpassed\b/.test(w)) works += ', but your agent still has findings to fix';
  // how close a scene is stands beside the pictures: the lane says only what the critic rounds found
  let looks = 'No critic round yet';
  if (p.critic) looks = `Critic round ${p.critic.round}: ${p.critic.atBar} of ${p.critic.total} at ${p.critic.bar} or more`;
  else if (l.looks?.met === true) looks = 'Close enough to the look you picked';
  const o = String(l.owner?.text ?? '');
  // each line follows the label "You": none starts with that word again
  const you = l.owner?.met === true ? 'Core loop judged: it works'
    : l.owner?.met === null ? 'Not judged: this is a hands-off build'
      : /\b(rejected|mixed)\b/.test(o) ? 'Changes asked for. Your agent is on them'
        : 'Core loop not judged yet';
  return [
    { id: 'works', label: 'Works', met: l.works?.met ?? false, text: works },
    { id: 'looks', label: 'Looks', met: l.looks?.met ?? false, text: looks },
    { id: 'you', label: 'You', met: l.owner?.met ?? false, text: you },
  ];
}

/** Whether Play can start from the page, and what its button or the line in its place says. */
function playOf(root: string, project: Record<string, unknown> | null, env: Record<string, string | undefined>, { session, milestoneDone }: { session: ReturnType<typeof newestPlay>; milestoneDone: boolean }): {
  can: boolean; build: number | null; text: string | null; label?: string; state?: 'ready' | 'building' | 'failed';
  versions?: ReturnType<typeof buildCards>;
  historyKey?: string;
  steering?: ReturnType<typeof directionLog>;
} {
  if (project?.handsOff === true) return { can: false, build: null, text: 'Play is off in a hands-off build.' };
  if (unattendedReason(env)) return { can: false, build: null, text: 'Play is off: nobody is here to play in an unattended run.' };
  const n = Number.isSafeInteger(field(session?.build, 'n')) ? (session!.build as { n: number }).n : null;
  if (n === null && !milestoneDone) return { can: false, build: null, text: 'Nothing to play yet. The first build arrives when milestone 1 is done.' };
  if (!safe(() => isViteProject(root), false)) return { can: false, build: null, text: 'This game does not run in the Play window. Your agent has its address.' };
  const build = n ?? 1;
  const versions = session && !session.ended ? buildCards(root, session) : [];
  const notes = session ? safe(() => listNotes(root, session.id), []) : [];
  const fixed = notes.filter((note) => noteStatus(note) === 'fixed').length;
  return {
    can: true,
    build,
    label: `Play build ${build}`,
    ...(versions.length && session ? { versions, historyKey: historyKey(session), steering: directionLog(notes) } : {}),
    state: session?.buildError ? 'failed' : session?.building ? 'building' : 'ready',
    text: fixed ? `${fixed} of your notes ${fixed === 1 ? 'is' : 'are'} fixed in this build.` : null,
  };
}

/** The place in Home of the review of target images (./review-round.mts). */
const ROUND_PLACE = '/review/target-images';

/**
 * The dated trail's rows from the looks the owner locked: one row a lock. The newest lock's row opens the review it
 * closed (read-only there), when it was made after the newest review's last round.
 */
function lookRows(root: string) {
  const read = safe(() => readTargets(root));
  const locks = read?.ok && Array.isArray(read.data?.locks) ? read.data.locks : [];
  const round = safe(() => newestReview(root, { open: true }) ?? newestReview(root))?.review?.rounds?.at(-1);
  // a lock's time has whole seconds: one in the round's second counts as after it
  const since = round ? Math.floor(Date.parse(round.at) / 1000) * 1000 : NaN;
  return locks.map((lock, i) => {
    const subject = /^subject:(.+)$/.exec(String(lock.scope ?? ''));
    const states = [...new Set((lock.images ?? []).map((im) => words(im?.state)).filter(Boolean))];
    const what = subject ? `the look of the ${words(subject[1])}` : states.length ? `the look for ${states.slice(0, 3).join(', ')}` : 'the look';
    return { at: lock.at, kind: 'Look', text: `You picked ${what}`, to: i === locks.length - 1 && Date.parse(lock.at) >= since ? ROUND_PLACE : null };
  });
}

/** The trail's rows from the bake-offs that ended in a pick: one row a pick, which opens who made what (./review-pick.mts). */
function pickRows(root: string) {
  const base = path.join(root, '.pixelriver', 'bakeoffs');
  const aspects = safe(() => readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name), []);
  const rows = [];
  for (const aspect of aspects) {
    const cur = safe(() => readFileSync(path.join(base, aspect, 'current'), 'utf8').trim());
    if (!cur || /[\\/]|^\.+$/.test(cur)) continue;
    const data = safe(() => JSON.parse(readFileSync(path.join(base, aspect, cur, 'bakeoff.json'), 'utf8')));
    const d = isRecord(data?.decision) ? data.decision : null;
    if (!d || typeof d.at !== 'string') continue;
    const who = OWNER_PICKS.includes(d.decidedBy) ? 'you picked' : 'your agent picked';
    const which = oneLine(d.blind ?? d.label ?? '').slice(0, 24);
    rows.push({ at: d.at, kind: 'Pick', text: `${upperFirst(words(aspect))}: ${who}${which ? ` ${which}` : ' one'}`, to: `/review/${aspect}` === ROUND_PLACE ? null : `/review/${aspect}` });
  }
  return rows;
}

/**
 * The trail's rows from the wiki log: one row for each milestone it says is done, dated by its day heading. The log is
 * newest first (its days, and the entries of a day), and so are the rows.
 */
function milestoneRows(logText: unknown) {
  const rows: { at: string; kind: string; text: string; to?: undefined }[] = [];
  let day = null;
  for (const line of String(logText ?? '').replace(/\r\n/g, '\n').split('\n')) {
    const head = /^##\s+(\d{4}-\d{2}-\d{2})\s*$/.exec(line);
    if (head) day = head[1];
    const done = /^\s*[*-]\s+(?:\*\*[^*]+\*\*:\s*)?M(\d{1,2}) done:\s*(.+)$/.exec(line);
    if (!done || !day) continue;
    // what the player can do now, without the note in brackets a close adds for what it skipped
    const said = noStop(lowerFirst(oneLine(done[2].replace(/\s*\([^()]*\)\s*\.?\s*$/, ''))));
    rows.push({ at: day, kind: 'Milestone', text: clip(`${Number(done[1])} done: ${said}`, 140) });
  }
  return rows;
}

/** The stage in the header: `Design round`, `Building · milestone 2 of 3`, `Finishing`, `Done`. */
function stageOf(stage: string | null, plan: ReturnType<typeof planOf> | null) {
  if (stage === 'done') return { id: 'done', label: 'Done' };
  if (stage === 'finishing' || (plan && plan.n === null)) return { id: 'finishing', label: 'Finishing' };
  if (stage === 'building' || (stage !== 'interviewing' && plan)) return { id: 'building', label: plan?.n ? `Building · milestone ${plan.n} of ${plan.of}` : 'Building' };
  return { id: 'design', label: 'Design round' };
}

/**
 * What "Your turn" says when nothing waits. What the agent does is said only as the record backs it: `at work` is true
 * while the hooks see it at work (coding or running), false while it only waits or is quiet (then: listening, when a
 * `turn wait` listens, else nothing), null with no record (the stage alone). The design is named only while the project
 * says the interview runs (`stage: interviewing`): an unset stage with no plan says no build began, not that a design is
 * being written.
 */
function nothingText(stage: ReturnType<typeof stageOf>, plan: ReturnType<typeof planOf> | null, { atWork = null, listening = false, interviewing = false }: { atWork?: boolean | null; listening?: boolean; interviewing?: boolean } = {}) {
  if (stage.id === 'done') return 'Nothing needs you. The game is done.';
  if (atWork === false) return listening ? 'Nothing needs you. Your agent is listening for you.' : 'Nothing needs you.';
  if (stage.id === 'finishing') return 'Nothing needs you. Your agent is finishing the game.';
  if (stage.id === 'building' && plan?.n) return `Nothing needs you. Your agent is building milestone ${plan.n}${plan.now ? `: ${noStop(plan.now)}` : ''}.`;
  if (stage.id === 'building') return 'Nothing needs you. Your agent is building the game.';
  if (interviewing) return 'Nothing needs you. Your agent is working on the design.';
  return atWork ? 'Nothing needs you. Your agent is at work.' : 'Nothing needs you.';
}

/**
 * Everything the Home page shows for the game in `root`. Throws when the project file cannot be read (the page says
 * so); a store that does not read gives its part as empty.
 * @param root the game's folder
 */
export async function homeData(root: string, { home, env = process.env, now = new Date() }: { home?: string; env?: Record<string, string | undefined>; now?: Date } = {}) {
  const project = readProject(root);
  const title = oneLine(typeof project.title === 'string' && project.title ? project.title : path.basename(root)).slice(0, 80);
  const progress = safe(() => computeProgress(root, { now, env }));
  const wikiRoot = safe(() => wikiRootFor(root, project));
  const outline = wikiRoot ? safe(() => planOutline(readWikiPage(wikiRoot, 'plan.md'))) : null;
  const plan = outline ? safe(() => planOf(outline)) : null;
  // Home's server asks on every poll: log.md (long in an old game) is read again only once it changed
  const logText = wikiRoot ? memoText(path.join(wikiRoot, 'log.md')) : '';
  const milestones = milestoneRows(logText);
  const session = safe(() => newestPlay(root));
  // Play is off in a hands-off build the user gave their yes to on this machine (machine-record.mts)
  const play = playOf(root, grantedProject(root, project, { env, ...(home ? { home } : {}) }), env, { session, milestoneDone: milestones.length > 0 });
  const shown = safe(() => lookOf(root), { target: null, capture: null, taken: null, look: null });
  const built = Boolean(play.can || shown.capture);
  const stage = stageOf(typeof project.stage === 'string' ? project.stage : null, plan);
  const turns = await ownerTurns(root, { home, env, now });
  const activity = stage.id === 'done' ? null : safe(() => readActivity(root, { now }));
  // a turn that ended while a pixelriver turn wait listens (listening.mts) is no silence: the agent waits for the owner;
  // and a turn still at work while one listens says both (its tool calls are no coding of the game by themselves)
  const heard = ownerActivity(activity);
  const listening = Boolean(heard) && safe(() => listensFor(root, 'all', now), false);
  const listensQuietly = Boolean(heard && listening && (heard.state === 'quiet' || (heard.state === 'waiting' && !activity?.wait)));
  const said = heard && listensQuietly
    ? { state: 'waiting' as const, text: 'Your agent is listening for you', quiet: false }
    : heard && listening && heard.state === 'coding' && !activity?.helpers
      ? { ...heard, text: 'Your agent is at work and listening for you' }
      : heard;
  // ownerActivity gives null for a null activity, so `said` proves the activity is there
  const agent = said
    ? {
      ...said,
      ...(said.state === 'running' && activity!.command ? { command: activity!.command } : {}),
      ...(said.quiet ? { notice: `No sign of your agent for ${durationText(activity!.elapsedSec)}. If the chat is idle, say "continue" there.` } : {}),
    }
    : null;
  const b = progress?.budget;
  const clock = b && b.elapsed !== null ? `${fmtClock(b.elapsed)} of ${fmtClock(b.total)} used` : null;
  // the art style the game is made in, by its name (project.json `style`); none, or a record that does not read: null
  const read = readGameStyle(project);
  const style = read.state === 'ok' ? { id: read.style.id, name: oneLine(read.style.name).slice(0, 80) } : null;
  // a recipe answer of the owner the fold ignored (recipe-home.mts): one line each, with the reason
  const ignored = existsSync(path.join(root, '.pixelriver', 'recipes', 'runs')) ? await (async () => { try { return (await import('./recipe-home.mts')).ignoredTrail(root, env); } catch { return []; } })() : [];
  const trail = [...safe(() => lookRows(root), []), ...safe(() => pickRows(root), []), ...ignored, ...milestones]
    .sort((x, y) => sortTime(y.at) - sortTime(x.at))
    .map((r) => ({ date: dayText(r.at), kind: r.kind, text: r.text, to: r.to ?? null }));
  const data = {
    title,
    // the owner's own first sentence leads the page until there is a game to look at
    pitch: built ? null : pitchOf(root),
    stage,
    clock,
    style,
    agent,
    // a prompt at a terminal is no work either: the owner answers it, and Your turn says nothing of the agent then
    nothing: nothingText(stage, plan, { atWork: said ? said.state === 'coding' || said.state === 'running' : null, listening: listensQuietly, interviewing: project.stage === 'interviewing' }),
    turns,
    built,
    game: {
      target: shown.target,
      ...captureShown(shown, session?.build, play.can ? play.build : null, codeChangedSince(root, shown.taken)),
      plan,
      lanes: lanesOf(progress),
      play,
    },
    trail,
  };
  return { ...data, version: createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 16) };
}
