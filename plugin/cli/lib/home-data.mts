// What the Home page shows about a game, in the owner's words: the one source for the page's `api/home`, for
// `pixelriver status --json` and for anything else that tells the owner where the game stands. A reader: it computes on
// demand from what exists (the project file, the wiki's plan and log, the locked look, the scene rounds, the play
// sessions, the bake-offs, the agent's activity record, the rows of turns.mts) and stores nothing.
//
//   { title, pitch, stage: { id, label }, clock, style, agent, nothing, turns, steer, again, built,
//     game: { target, capture, look, plan, lanes, play }, trail, version }
//
// `steer`: the owner's steering of the build (steering.mts), whatever Play window is open; `again`: their approval of the
// design no longer counts (`takenBack`: they took their order to build back). `heard` in both: the agent learns of it by
// itself; else the owner says "continue" in its chat.
//
// Every sentence here is one a person reads: a milestone is "milestone 2 of 3" (never "M2"), a scene is named by its
// words, and nothing names a lens, a command or a file. File paths (`game.target.file`, `game.capture.file`) are for
// the page server, which serves the pictures by index and never sends a path to the browser.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { durationText, ownerActivity, reachOf, readActivity } from './activity.mts';
import { fmtClock } from './budget.mts';
import { field, isRecord } from './guards.mts';
import { beforeBuild } from './game-start.mts';
import { listensFor, watchAlive, watchEnded } from './listening.mts';
import { memoText } from './file-memo.mts';
import { isViteProject } from './kit-driver.mts';
import { isInsideRel } from './paths.mts';
import { legacyPending, newestReview, readSends } from './play-review.mts';
import { byShape, leadCapture } from './compare.mts';
import { pictureFileInfo } from './picture-info.mts';
import { buildCards, latestSession, listNotes, noteStatus } from './play.mts';
import { isPlayable, readVersions, versionLabel } from './play-versions.mts';
import type { PlayVersion } from './play-versions.mts';
import { clip, computeProgress, planOutline } from './progress.mts';
import { readProject } from './project.mts';
import { grantedProject } from './machine-record.mts';
import { readGameStyle } from './game-style.mts';
import { lockedLeads, readScenes } from './scene-store.mts';
import { readShown } from './shown-pictures.mts';
import type { SceneRound } from './scene-store.mts';
import { readTargets } from './game-targets.mts';
import { newestPlay, steeringOf } from './steering.mts';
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

/** A last bracket that is for the agent: Game Target ids alone, or a PixelRiver command. */
const AGENT_BRACKET_RE = /\s*\((?:(?:\s*[,;·+&]?\s*(?:and\s+)?GT-[a-z0-9]+(?:-[a-z0-9]+)*)+\s*|[^()]*\bpixelriver\s+[a-z][^()]*)\)(?=[.:\s]*$)/i;
/** Two Finishing tasks as older plans hold them, a command inside the sentence, and as a new plan words them (templates.mts FINISHING_TASKS). */
const REWORDED_TASKS: readonly (readonly [RegExp, string])[] = Object.freeze([
  [/^Asset pass, target match and pixelriver playtest --sizes \w+/, 'Asset pass and target match at every screen size'],
  [/^Critic rounds, as many as pixelriver budget allows/, 'Critic rounds, as many as the time allows'],
]);
/**
 * A plan's task as the owner reads it: without its accept part and without the brackets at its end that hold a
 * PixelRiver command or only Game Target ids. The plan, and what agents read of it, keeps them.
 */
export function ownerTask(text: unknown): string {
  let s = oneLine(text).replace(/\s*[,;]?\s*[—–-]*\s*\baccept:\s.*$/i, '');
  for (const [was, now] of REWORDED_TASKS) s = s.replace(was, now);
  for (let was = ''; was !== s;) {
    was = s;
    s = s.replace(AGENT_BRACKET_RE, '').trimEnd();
  }
  return s;
}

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

/** A different Play session can start again at build one. Bind actions to the displayed session and build. */
export function historyKey(session: NonNullable<ReturnType<typeof newestPlay>>) {
  return createHash('sha256').update(JSON.stringify([session.id, session.build?.n, session.build?.builtAt])).digest('hex');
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

/** A screen that is no play, by the words of its shot's name: a title, a menu, a settings or an end screen. */
const NOT_PLAY_RE = /(?:^|[^a-z])(?:titles?|menus?|paused?|settings?|options?|sounds?|audio|volume|controls|help|credits|loading|boot|splash|intro|lost|lose|loss|game-?over|over|won|win|victory|end|ending|results?|scores?|summary|completed?|dead|death|died|failed)(?:[^a-z]|$)/i;
/** A shot named after play itself: play, playing, gameplay, also with a suffix. */
const PLAY_RE = /^(?:game[-_ ]?)?play(?:ing)?(?:[^a-z]|$)/i;
/** How a playtest's own shots are named: shot-<n>, shot-<n>-<size>; the first is taken as the game loads. */
const OWN_SHOT_RE = /^shot-(\d+)(?:-.+)?$/i;

/**
 * The playtest picture that shows what a picked frame shows, or null: the newest run with one. A shot named after the
 * frame's state is it (a title frame: the title, which a plain run takes as the game loads); else the last shot of play,
 * at the size nearest to the frame in shape, as the critic packet and the target check choose theirs (compare.mts byShape,
 * leadCapture). Play is known by a shot's name, or as a plain run's own shot. A name that says nothing ("market") may be
 * the game's own word for its end screen: such a shot counts only when no recent run holds a known one, and then the
 * run's first, as a script comes to the screens after play last.
 */
export function newestPlayShot(root: string, lead: { state: string; file: string }) {
  const sizeOf = (file: string) => {
    const info = safe(() => pictureFileInfo(path.join(root, file)));
    return info?.width && info.height ? { width: info.width, height: info.height } : null;
  };
  const frame = sizeOf(lead.file);
  const base = path.join(root, '.pixelriver', 'playtest');
  const runs = safe(() => readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort().reverse(), []);
  let unknown: { file: string } | null = null;
  for (const run of runs.slice(0, 12)) {
    const shots = runShots(root, path.join(base, run)).map((file) => {
      const name = path.basename(file, path.extname(file));
      const own = OWN_SHOT_RE.exec(name);
      return { file, name, kind: own ? (own[1] === '1' ? 'title' : 'play') : NOT_PLAY_RE.test(name) ? 'other' : PLAY_RE.test(name) ? 'play' : 'unknown' };
    });
    const states = shots.filter((s) => !OWN_SHOT_RE.test(s.name)).reverse().map((s): [string, typeof s] => [s.name.toLowerCase(), s]);
    // the first of the shots at the nearest size: the sort keeps the order of equal shapes
    const nearest = (list: typeof shots) => {
      const sized = list.flatMap((s) => { const size = sizeOf(s.file); return size ? [{ ...s, ...size }] : []; });
      return (frame ? byShape(frame, sized, (s) => s)[0] : undefined) ?? list[0] ?? null;
    };
    const title = shots.find((s) => s.kind === 'title') ?? states.find(([name]) => /^title/.test(name))?.[1] ?? null;
    const pick = leadCapture(lead.state.toLowerCase(), { title, play: nearest(shots.filter((s) => s.kind === 'play').reverse()), states });
    if (pick) return picture(root, pick.file);
    unknown ??= leadCapture(lead.state.toLowerCase(), { play: nearest(shots.filter((s) => s.kind === 'unknown')) });
  }
  return unknown && picture(root, unknown.file);
}

/** The pictures of one playtest run, by project path, in the order they were taken: those its report lists, else its PNGs. */
function runShots(root: string, dir: string): string[] {
  const report = safe(() => JSON.parse(readFileSync(path.join(dir, 'report.json'), 'utf8')));
  const pngs = safe<string[], string[]>(() => readdirSync(dir).filter((n) => /\.png$/i.test(n) && !/^sheet\b/i.test(n)), []);
  // the report is PixelRiver's own; the filters check each name it lists
  const listed = (Array.isArray(report?.screenshots) ? (report.screenshots as unknown[]) : []).filter((s): s is string => typeof s === 'string').map((s) => s.split(/[\\/]/).at(-1) ?? '').filter((n) => pngs.includes(n));
  return (listed.length ? listed : pngs.sort()).map((n) => path.relative(root, path.join(dir, n)));
}

/**
 * The look the owner picked beside the game as it is now: the scene with the newest scored round (its locked image,
 * that round's capture and how close it scored), else the first locked image beside the playtest picture that shows the
 * same (newestPlayShot); `noPlay`: the game was captured, and no capture shows play.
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
    const from = String(best.scene.fromState);
    const capture = own ?? newestPlayShot(root, { state: from, file: leads.get(from)! }); // the loop above kept only a scene whose lead is locked
    return {
      target: picture(root, leads.get(from)),
      noPlay: !capture && newestRunShot(root) !== null,
      capture,
      taken: own ? { round: best.last.n, at: best.at || Date.parse(own.at), ...codeOf(best.last) } : capture ? { round: null, at: Date.parse(capture.at), commit: null, dirty: false } : null,
      look: { scene: name, score: Math.round(best.last.mean * 10) / 10, gain, round: best.last.n, text: `${name} is ${one(best.last.mean)} of 10 close${moved}.`, was: `${name} was ${one(best.last.mean)} of 10 close at round ${best.last.n}${moved}.` },
    };
  }
  // the look of play is locked as `play`, or as `gameplay` from Studio's interview
  const [state, lead] = [...leads].find(([id]) => id === 'play') ?? [...leads].find(([id]) => id === 'gameplay') ?? [...leads][0] ?? [null, null];
  const capture = lead ? newestPlayShot(root, { state, file: lead }) : newestRunShot(root);
  return { target: lead ? picture(root, lead) : null, noPlay: !capture && newestRunShot(root) !== null, capture, taken: capture ? { round: null, at: Date.parse(capture.at), commit: null as string | null, dirty: false } : null, look: null };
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
  const ask = `${taken.round !== null ? 'Request a new scene round in Agent Chat' : 'Request a new playtest in Agent Chat'} to update it.`;
  const since = `The game has changed since this picture${day ? ` from ${day}` : ''}`;
  const behind = codeChanged === true ? `${since}. ${ask}` : codeChanged === null && rebuilt ? `${since}: build ${build} is newer. ${ask}` : null;
  const { was, ...said } = look ?? { was: '' };
  return { capture: { ...capture, label, behind }, look: look ? { ...said, text: behind ? was : look.text } : null };
}

/** The plan as the owner reads it: the milestone in work with its tasks, and one line each for the one before and after. */
function planOf(outline: ReturnType<typeof planOutline>, proposed: boolean) {
  const all: readonly ((typeof outline.milestones)[number] | NonNullable<typeof outline.finishing>)[] = outline.milestones;
  const cur = outline.current ? all.find((m) => m.id === outline.current!.id) ?? (outline.finishing?.id === outline.current.id ? outline.finishing : null) : null;
  if (!cur) return null;
  const at = all.indexOf(cur);
  const finishing = at < 0;
  let seenNow = false;
  const tasks = cur.items.map((it) => {
    const state = it.closed ? 'done' : proposed || seenNow ? 'todo' : 'now';
    if (state === 'now') seenNow = true;
    return { state, text: clip(ownerTask(it.claim), MAX_TASK) };
  });
  const line = (m: { title: string } | null | undefined, n: number) => (m ? { n, title: noStop(lowerFirst(ownerTask(m.title))) } : null);
  return {
    n: finishing ? null : at + 1,
    of: all.length,
    title: finishing ? 'Finishing' : noStop(ownerTask(cur.title)),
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

/** A version as Home's Play card shows it. */
const versionItem = (v: PlayVersion) => ({ id: v.id, label: versionLabel(v), at: v.at });

/**
 * Play latest on the Play card (play-versions.mts): the newest playable version and up to four earlier ones, a newer
 * one on its way or one that failed to build (with the first line of why), and where the owner's notes from it stand:
 * waiting for the agent (no wait handed them over), read with no reply yet, replied. Null with no version recorded.
 */
function latestOf(root: string) {
  const all = safe(() => readVersions(root), []);
  if (!all.length) return null;
  const playable = all.filter((v) => safe(() => isPlayable(root, v), false));
  const newest = playable[0] ?? null;
  const newer = (v: PlayVersion) => !newest || Date.parse(v.at) > Date.parse(newest.at);
  const coming = all.find((v) => (v.state === 'waiting' || v.state === 'building') && newer(v)) ?? null;
  const failed = coming ? null : all.find((v) => v.state === 'failed' && newer(v)) ?? null;
  return {
    version: newest ? versionItem(newest) : null,
    earlier: playable.slice(1, 5).map(versionItem),
    coming: coming ? versionItem(coming) : null,
    failed: failed ? { ...versionItem(failed), why: clip(String(failed.error ?? '').split('\n').find((l) => l.trim()) ?? '', 160) } : null,
    notes: safe(() => latestNotes(root), null),
  };
}

/** Where the owner's notes from Play latest stand, or null with none sent. */
function latestNotes(root: string) {
  const kept = latestSession(root);
  const all = kept ? listNotes(root, kept.id) : [];
  if (!all.length) return null;
  const states = all.map((n) => noteStatus(n));
  return { waiting: states.filter((s) => s === 'sent').length, read: states.filter((s) => s === 'seen').length, replied: states.filter((s) => s !== 'sent' && s !== 'seen').length };
}

/**
 * Whether Play can start from the page, and what its button or the line in its place says. `latest`: Play latest
 * (kept versions), in a hands-off build too, never in an unattended run or for a game that is no Vite game.
 */
function playOf(root: string, project: Record<string, unknown> | null, env: Record<string, string | undefined>, { session, milestoneDone }: { session: ReturnType<typeof newestPlay>; milestoneDone: boolean }): {
  can: boolean; build: number | null; text: string | null; label?: string; state?: 'ready' | 'building' | 'failed';
  versions?: ReturnType<typeof buildCards>;
  historyKey?: string;
  latest?: NonNullable<ReturnType<typeof latestOf>>;
} {
  const nobody = unattendedReason(env);
  const vite = safe(() => isViteProject(root), false);
  const latest = !nobody && vite ? latestOf(root) : null;
  const withLatest = latest ? { latest } : {};
  // a hands-off build: no Play of the working copy, but the kept versions play while the agent works
  if (project?.handsOff === true) return { can: false, build: null, text: latest ? null : 'Play is off in a hands-off build.', ...withLatest };
  if (nobody) return { can: false, build: null, text: 'Play is off: nobody is here to play in an unattended run.' };
  const n = Number.isSafeInteger(field(session?.build, 'n')) ? (session!.build as { n: number }).n : null;
  // before milestone 1 the working copy has no build to play; a kept version (one that passed the playtests) may
  if (n === null && !milestoneDone) return { can: false, build: null, text: latest?.version ? null : 'Nothing to play yet. The first build arrives when milestone 1 is done.', ...withLatest };
  if (!vite) return { can: false, build: null, text: 'This game does not run in the Play window. Your agent has its address.' };
  const build = n ?? 1;
  const versions = session ? buildCards(root, session) : [];
  const notes = session ? safe(() => listNotes(root, session.id), []) : [];
  const fixed = notes.filter((note) => noteStatus(note) === 'fixed').length;
  return {
    can: true,
    build,
    // a window the owner ended is not gone on with: Play makes the first build of a new one
    label: field(session?.ended, 'by') === 'player' ? 'Play' : `Play build ${build}`,
    ...(versions.length && session ? { versions, historyKey: historyKey(session) } : {}),
    state: session?.buildError ? 'failed' : session?.building ? 'building' : 'ready',
    text: fixed ? `${fixed} of your notes ${fixed === 1 ? 'is' : 'are'} fixed in this build.` : null,
    ...withLatest,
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
  const review = safe(() => newestReview(root, { open: true }) ?? newestReview(root));
  const round = review?.review.rounds?.at(-1);
  // a lock's time has whole seconds: one in the round's second counts as after it
  const since = round ? Math.floor(Date.parse(round.at) / 1000) * 1000 : NaN;
  const rows = locks.map((lock, i) => {
    const subject = /^subject:(.+)$/.exec(String(lock.scope ?? ''));
    const states = [...new Set((lock.images ?? []).map((im) => words(im?.state)).filter(Boolean))];
    const what = subject ? `the look of the ${words(subject[1])}` : states.length ? `the look for ${states.slice(0, 3).join(', ')}` : 'the look';
    return { at: lock.at, kind: 'Look', text: `You picked ${what}`, to: i === locks.length - 1 && Date.parse(lock.at) >= since ? ROUND_PLACE : null };
  });
  // Keep one route back after Send. A new round has its own action, a locked review its own row.
  if (review && round && !review.ended && !rows.some((row) => row.to)) {
    const sends = safe(() => readSends(root, review.id), []);
    const last = sends.at(-1);
    if (last && !legacyPending(sends) && (last.round === undefined ? Date.parse(last.at) >= Date.parse(round.at) : last.round === round.r)) {
      const again = sends.at(-2)?.round === round.r;
      rows.push({ at: last.at, kind: 'Review', text: `Round ${round.r}${again ? ' changes' : ''} sent`, to: ROUND_PLACE });
    }
  }
  return rows;
}

/**
 * The trail's rows from the pictures the agent showed the owner (pixelriver home --show, ./shown-pictures.mts): one row
 * a picture, with what the agent said it shows, else its name and folder, opening its page in Home (#/picture/<path>).
 */
function shownRows(root: string) {
  return readShown(root).map((p) => {
    const at = p.rel.lastIndexOf('/');
    const name = p.rel.slice(at + 1);
    return { at: p.at, kind: 'Shown', text: clip(p.note ?? (at < 0 ? name : `${name} in ${p.rel.slice(0, at)}`), 140), to: `/picture/${p.rel.split('/').map(encodeURIComponent).join('/')}` };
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
 * being written. While the build is on hold (`held`) it says that; `answer` is what they told the design review.
 */
function nothingText(stage: ReturnType<typeof stageOf>, plan: ReturnType<typeof planOf> | null, { atWork = null, listening = false, interviewing = false, held = false, answer = null }: { atWork?: boolean | null; listening?: boolean; interviewing?: boolean; held?: boolean; answer?: 'lapsed' | 'build' | 'reply' | 'revise' | null } = {}) {
  if (stage.id === 'done') return 'Nothing needs you. The game is done.';
  if (answer === 'lapsed') return 'Your approval no longer counts. The build waits for your yes to the plan.';
  if (held) return 'Your build is on hold.';
  if (atWork === false) return listening ? 'Nothing needs you. Your agent is listening for you.' : 'Nothing needs you.';
  if (stage.id === 'finishing') return 'Nothing needs you. Your agent is finishing the game.';
  if (stage.id === 'building' && plan?.n) return `Nothing needs you. Your agent is building milestone ${plan.n}${plan.now ? `: ${noStop(plan.now)}` : ''}.`;
  if (stage.id === 'building') return 'Nothing needs you. Your agent is building the game.';
  if (answer === 'build') return 'Nothing needs you. Your agent starts the build next.';
  if (answer === 'reply') return 'Nothing needs you. Your agent reads your reply first.';
  if (answer === 'revise') return 'Nothing needs you. Your agent is working on your changes.';
  if (interviewing) return 'Nothing needs you. Your agent is working on the design.';
  return atWork ? 'Nothing needs you. Your agent is at work.' : 'Nothing needs you.';
}

/** The main picture of the brief the owner sent from the interview, by its project path, or undefined. */
async function briefTarget(root: string) {
  const { briefDetails, gameBrief } = await import('./game-brief.mts');
  const brief = safe(() => gameBrief(root));
  return brief?.editable && brief.fields ? briefDetails(brief.fields, false)?.targets.find((t) => t.kind === 'gameplay' && !t.label)?.file : undefined;
}

/** Does what waits on the agent reach it by itself: a wait or the monitor hears it, or the hook of the step it is on tells it? */
export function agentHears(root: string | null, kind: 'interview' | 'play', now = new Date()): boolean {
  if (!root) return false;
  const activity = safe(() => readActivity(root, { now }));
  // a session that closed in the middle of a step hears nothing at its end
  if ((activity?.state === 'coding' || activity?.state === 'running') && !watchEnded(root, Date.parse(activity.at), now.getTime())) return true;
  // the monitor tells it of what they send the build, never of the interview
  return reachOf({ listening: safe(() => listensFor(root, kind, now), false), watch: kind === 'play' && safe(() => watchAlive(root, now), false), activity }).how !== 'away';
}

/**
 * Everything the Home page shows for the game in `root`. Throws when the project file cannot be read (the page says
 * so); a store that does not read gives its part as empty.
 * @param root the game's folder
 */
export async function homeData(root: string, { home, env = process.env, now = new Date() }: { home?: string; env?: Record<string, string | undefined>; now?: Date } = {}) {
  const project = readProject(root);
  // A draft can contain checked tasks and even a complete plan before a start.
  // Use the same boundary as scaffold, including its legacy-project exceptions.
  const proposed = beforeBuild(root, project);
  // Interview loads its style browser. Leave registration of review kinds to Home.
  const round = proposed ? (await import('./interview.mts')).ownerRound(root, { home, env }) : null;
  const review = round?.plan.review ? round : null;
  const lapsed = review?.lapsed === true;
  const title = oneLine(typeof project.title === 'string' && project.title ? project.title : path.basename(root)).slice(0, 80);
  const progress = safe(() => computeProgress(root, { now, env }));
  const wikiRoot = safe(() => wikiRootFor(root, project));
  const outline = wikiRoot ? safe(() => planOutline(readWikiPage(wikiRoot, 'plan.md'))) : null;
  const plan = outline ? safe(() => planOf(outline, proposed)) : null;
  // Home's server asks on every poll: log.md (long in an old game) is read again only once it changed
  const logText = wikiRoot ? memoText(path.join(wikiRoot, 'log.md')) : '';
  const milestones = milestoneRows(logText);
  const session = safe(() => newestPlay(root));
  // Play is off in a hands-off build the user gave their yes to on this machine (machine-record.mts)
  const play = playOf(root, grantedProject(root, project, { env, ...(home ? { home } : {}) }), env, { session, milestoneDone: milestones.length > 0 });
  const shown = safe(() => lookOf(root), { target: null, noPlay: false, capture: null, taken: null, look: null });
  // until the look is locked, the picture they chose in the interview is it
  if (proposed && !shown.target) shown.target = picture(root, await briefTarget(root));
  const built = Boolean(play.can || shown.capture);
  const stage = proposed
    ? { id: 'design', label: !review ? 'Design round' : lapsed ? (review.takenBack ? 'Order taken back' : 'Plan changed') : review.state === 'pending' ? 'Awaiting plan review' : review.decision === 'build' || review.decision === 'accept' ? 'Plan accepted' : 'Changes requested' }
    : stageOf(typeof project.stage === 'string' ? project.stage : null, plan);
  // the owner steers the build from its start on; nobody does in an unattended run
  const steering = proposed || unattendedReason(env) ? null : safe(() => steeringOf(root, now));
  const held = steering?.state === 'held' || steering?.state === 'resuming';
  if (held && stage.id !== 'done') stage.label = stage.label.replace(/^\w+/, 'On hold');
  const turns = await ownerTurns(root, { home, env, now });
  const activity = stage.id === 'done' ? null : safe(() => readActivity(root, { now }));
  // a turn that ended while a pixelriver turn wait listens (listening.mts) is no silence: the agent waits for the owner;
  // and a turn still at work while one listens says both (its tool calls are no coding of the game by themselves)
  const shows = ownerActivity(activity);
  const listening = Boolean(shows) && safe(() => listensFor(root, 'all', now), false);
  const listensQuietly = Boolean(shows && listening && (shows.state === 'quiet' || (shows.state === 'waiting' && !activity?.wait)));
  const said = shows && listensQuietly
    ? { state: 'waiting' as const, text: 'Your agent is listening for you', quiet: false }
    : shows && listening && shows.state === 'coding' && !activity?.helpers
      ? { ...shows, text: 'Your agent is at work and listening for you' }
      : shows;
  const atWork = said ? said.state === 'coding' || said.state === 'running' : null;
  const heard = agentHears(root, proposed ? 'interview' : 'play', now);
  // ownerActivity gives null for a null activity, so `said` proves the activity is there; on hold a quiet agent is as
  // asked, and Your turn says what to tell it once their approval lapsed
  const agent = said
    ? {
      ...said,
      // nothing of the game is coded before the build, nor on hold
      ...(proposed || held ? { text: said.text.replace('is coding', 'is at work') } : {}),
      ...(said.quiet && !held && !lapsed ? { notice: `No sign of your agent for ${durationText(activity!.elapsedSec)}. If the chat is idle, say "continue" there.` } : {}),
    }
    : null;
  const b = progress?.budget;
  const clock = b && b.elapsed !== null ? `${fmtClock(b.elapsed)} of ${fmtClock(b.total)} used` : null;
  // the art style the game is made in, by its name (project.json `style`); none, or a record that does not read: null
  const read = readGameStyle(project);
  const style = read.state === 'ok' ? { id: read.style.id, name: oneLine(read.style.name).slice(0, 80) } : null;
  // a recipe answer of the owner the fold ignored (recipe-home.mts): one line each, with the reason
  const ignored = existsSync(path.join(root, '.pixelriver', 'recipes', 'runs')) ? await (async () => { try { return (await import('./recipe-home.mts')).ignoredTrail(root, env); } catch { return []; } })() : [];
  const trail = [...safe(() => lookRows(root), []), ...safe(() => pickRows(root), []), ...safe(() => shownRows(root), []), ...ignored, ...milestones]
    .sort((x, y) => sortTime(y.at) - sortTime(x.at))
    .map((r) => ({ date: dayText(r.at), kind: r.kind, text: r.text, to: r.to ?? null }));
  const data = {
    title,
    interviewOpen: proposed,
    // the owner's own first sentence leads the page until there is a game to look at
    pitch: built ? null : pitchOf(root),
    stage,
    clock,
    style,
    agent,
    // a prompt at a terminal is no work either: the owner answers it, and Your turn says nothing of the agent then
    nothing: review?.state === 'pending' ? 'Your game plan is ready for review.' :
      nothingText(stage, plan, { atWork, listening: listensQuietly, interviewing: project.stage === 'interviewing', held, answer: lapsed ? 'lapsed' : review?.state !== 'sent' || review.decision === 'accept' ? null : review.decision === 'build' && review.feedback?.trim() ? 'reply' : review.decision }),
    turns,
    steer: steering && { ...steering, heard },
    again: lapsed ? { heard, ...(review?.takenBack ? { takenBack: true } : {}) } : null,
    built,
    game: {
      target: shown.target,
      ...(shown.noPlay ? { noPlay: true } : {}),
      ...captureShown(shown, session?.build, play.can ? play.build : null, codeChangedSince(root, shown.taken)),
      plan,
      lanes: lanesOf(progress),
      play,
    },
    trail,
  };
  return { ...data, version: createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 16) };
}
