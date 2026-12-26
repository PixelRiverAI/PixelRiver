// The playtest window's store and builds (`pixelriver play`: ./commands/play.mts; the window: ./play-page.mts).
// A session is one open window: .pixelriver/play/<id>/ holds session.json (the build it serves, a rebuild in progress or its
// error), builds/<n>/ (each frozen playtest-mode build the window served; the current one and the one before stay) and
// notes/<n>/ (what the player sent: note.json, frame.png, marked.png with the marks drawn on, marked-<rev>.png once
// edited; delivered.json once `pixelriver play wait` handed it to the agent; thread.json once the agent answered with
// `pixelriver play reply`). The page server and the CLI are separate processes: each note file has one writer, and session.json (written by both: a build, the
// end, `pixelriver play` and `stop`) is read fresh and replaced atomically for each change. Beside the sessions,
// .pixelriver/play/prefs.json holds what the owner chose in the window for this project on this computer (where an
// object's menu shows): the page server writes the choice, `wait` marks it told.
import { createHash, randomBytes } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildKeyFiles, PREVIEW_BUILD_DIR, sameBuild, snapshotBuild } from './build-cache.mts';
import { isoDateTime } from './dates.mts';
import { errorCode, errorMessage, field, isFiniteNumber, isInt, isRecord } from './guards.mts';
import { CliError, count as countOf } from './output.mts';
import { takenBackLine } from './owner-hold.mts';
import { linkOnTheWay, toPosix } from './paths.mts';
import { viteCommand } from './playtest.mts';
import { pictureFileInfo, pictureInfo } from './picture-info.mts';
import { decodePng, encodePng } from './png.mts';
import { runProcess, scriptRunEnv } from './proc.mts';
import { promptFields, readAllAssetMeta } from './services/provenance.mts';
import { renameWithRetry } from './services/fsutil.mts';
import { visibleText } from './services/pages.mts';
import { cleanText, drawMarks, markFrom } from './targets.mts';
import { checkFilePath } from '../../kit/editor-core.js';
import { attachRecording, noteRecording, pinnedBuilds, recordingLine, withBuildsLock } from './play-recording.mts';
import type { parseRecordingField } from './play-recording.mts';
import type { PlayReview } from './play-review.mts';

export const PLAY_DIR = path.join('.pixelriver', 'play');
export const SESSION_ID_RE = /^\d{8}T\d{6}Z-[0-9a-f]{4}$/;
/** What a note is about, as the window offers it (id, label). */
export const NOTE_TAGS = Object.freeze([
  ['bug', 'Bug'],
  ['feel', 'Feel'],
  ['art', 'Art'],
  ['audio', 'Audio'],
  ['balance', 'Balance'],
  ['idea', 'Idea'],
]);
/** What the agent may say about a note (`pixelriver play reply --status`); `sent` and `seen` come from the files. */
export const REPLY_STATUSES: readonly unknown[] = Object.freeze(['working', 'fixed', 'wontfix', 'question']);
/** A point's words, a note's name, the agent's words per reply. */
export const MAX_NOTE_TEXT = 2000;
export const MAX_NOTE_NAME = 80;
const MAX_REPLY_TEXT = 600;
/** Points per note (each with tags, words and maybe a mark on the frame), and replies kept per note. */
export const MAX_NOTE_ITEMS = 30;
const MAX_THREAD = 100;
/**
 * The largest frame a note may carry (a PNG; with base64 and form encoding it fits the play page's 23 MB form beside a
 * full input recording), and the largest that gets its marks drawn on (pixels per side).
 */
const MAX_FRAME_BYTES = 10 * 1024 * 1024;
const MAX_MARKED_SIDE = 4096;
/** The window's context of a note (game state, events, console…), as JSON. */
const MAX_CONTEXT_BYTES = 256 * 1024;
const MAX_NOTES = 999;
const MAX_FILES = 3000;
const ONE = new Set([1]);
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const plain = (s: unknown, max = 300) => visibleText(String(s ?? '').replace(/\s+/g, ' ').trim()).slice(0, max);
/** `s` on one line between double quotes; a double quote inside it becomes a single one, so the quoted text ends where it says. */
export const quoted = (s: unknown, max = 400) => `"${plain(s, max).replace(/"/g, "'")}"`;

const fail = (message: string, code: string, fix?: string) => new CliError(message, 1, { error: { code, ...(fix ? { fix } : {}) } });

/** A new session id: 20261025T171500Z-1a2b (sorts by time). */
function newSessionId(now = new Date()) {
  return `${now.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/[-:]/g, '')}-${randomBytes(2).toString('hex')}`;
}

/**
 * The page name of a project's window of one kind (`game`: the playtest window; `latest`: Play latest, which stays open
 * beside it): one per project and kind, so a new window takes the place of an open one. Windows and macOS volumes ignore letter case, so there the same folder
 * spelled two ways is one window.
 */
export function projectPageName(prefix: string, root: string) {
  const resolved = path.resolve(root);
  const key = process.platform === 'win32' || process.platform === 'darwin' ? resolved.toLowerCase() : resolved;
  return `${prefix}-${createHash('sha256').update(key).digest('hex').slice(0, 8)}`;
}

export function sessionDir(root: string, id: string) {
  if (!SESSION_ID_RE.test(String(id))) throw fail(`"${plain(id, 40)}" is not a playtest session id`, 'play-session-missing', 'run pixelriver play notes to see the newest session');
  return path.join(root, PLAY_DIR, id);
}

/** Every session under .pixelriver/play/, newest first. */
export function sessionIds(root: string) {
  try {
    return readdirSync(path.join(root, PLAY_DIR)).filter((n) => SESSION_ID_RE.test(n)).sort().reverse();
  } catch {
    return [];
  }
}

/** The game's Play latest session (pixelriver play --latest reuses one), or null. */
export function latestSession(root: string) {
  for (const id of sessionIds(root)) {
    const s = readSession(root, id);
    if (s?.latest === true) return s;
  }
  return null;
}

function readJson(file: string) {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8'));
    return isRecord(v) ? v : null;
  } catch {
    return null;
  }
}

/** Write JSON by a temporary file and a rename, so another process never reads half a file. */
export function writeJsonAtomic(file: string, value: unknown) {
  const tmp = `${file}.${process.pid}-${randomBytes(3).toString('hex')}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  try {
    renameWithRetry(tmp, file);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

/**
 * A build of the window's game as buildForPlay writes it into session.json (`build`, and `previousBuild` after it).
 * `unchanged` is only on what buildForPlay returns, never in the file: the build came out the same as the one the
 * window plays, so that build stays, number and all.
 */
export type PlayBuild = { n: number; dir: string; builtAt: string; ms: number; reused: boolean; cacheStale?: true; unchanged?: true; source?: string; restored?: number; inputs?: Record<string, string>; changes?: string[]; request?: string; version?: BuildVersion };
/** The kept version a Play latest session's build is (play-versions.mts): its id, label, commit and when it was made. */
export type BuildVersion = { id: string; label: string; commit: string | null; at: string };

/**
 * A session as readSession gives it: session.json's object, whose `id` is the one asked for. Nothing else in the file is
 * checked, so every other field is as PixelRiver's writers leave it (createSession writes title, seed, checkpoint, build,
 * building, buildError and ended; a build adds previousBuild, a look review its review: play-review.mts openReview).
 */
export type PlaySession = {
  id: string;
  startedAt?: string;
  title?: string | null;
  seed?: number | null;
  checkpoint?: ReturnType<typeof checkpointFor> | null;
  build?: PlayBuild | null;
  previousBuild?: PlayBuild | null;
  recent?: PlayBuild[];
  building?: { since: string; n: number } | null;
  buildError?: { at: string; text: string } | null;
  /** The last build that came out the same as build `n`: when it was asked for (`since`, a rebuild's), and when it ended. */
  unchanged?: { since: string | null; at: string; n: number } | null;
  ended?: { at: string; by: string } | null;
  review?: PlayReview;
  /** The game's one Play latest session (commands/play.mts --latest): it plays kept versions, never the working tree. */
  latest?: boolean;
  [key: string]: unknown;
};

export function readSession(root: string, id: string): PlaySession | null {
  const s = readJson(path.join(sessionDir(root, id), 'session.json'));
  // the check proves the id; the other fields are as PixelRiver's writers left them, not checked
  return s && s.id === id ? (s as PlaySession) : null;
}

/** Merge `patch` into session.json (read fresh: the page server and the CLI both write it). */
export function updateSession<P extends Record<string, unknown>>(root: string, id: string, patch: P) {
  const current = readSession(root, id);
  if (!current) throw fail(`playtest session ${id} is gone`, 'play-session-missing', 'open a new window: pixelriver play');
  const next = { ...current, ...patch };
  writeJsonAtomic(path.join(sessionDir(root, id), 'session.json'), next);
  return next;
}

/**
 * Drop the builds of every session but those in `keep` (their notes stay). Once a new window serves its own build, the
 * older sessions' builds serve nobody: `pixelriver play` calls this after its window started, and keeps the newest
 * session's and Play latest's, whose windows can both be open.
 */
export function pruneOtherBuilds(root: string, keep: readonly string[]) {
  // a build a replayable note of that session keeps stays (play-recording.mts pinnedBuilds, read under the builds lock
  // a note's write takes too); while another process holds the lock every build stays until the next prune
  withBuildsLock(path.join(root, PLAY_DIR), () => {
    for (const old of sessionIds(root)) {
      if (keep.includes(old)) continue;
      const builds = path.join(root, PLAY_DIR, old, 'builds');
      const pinned = pinnedBuilds(path.join(root, PLAY_DIR, old));
      if (!pinned.size) rmSync(builds, { recursive: true, force: true, maxRetries: 2 });
      else for (const name of safeList(builds)) if (!pinned.has(Number(name))) rmSync(path.join(builds, name), { recursive: true, force: true, maxRetries: 2 });
    }
  }, () => {});
}

/** A new session for the project's window (its builds come from `buildForPlay`). */
export function createSession(root: string, { title = null, seed = null, checkpoint = null, now = new Date() }: { title?: string | null; seed?: number | null; checkpoint?: ReturnType<typeof checkpointFor> | null; now?: Date } = {}) {
  const id = newSessionId(now);
  const dir = path.join(root, PLAY_DIR, id);
  mkdirSync(path.join(dir, 'notes'), { recursive: true });
  const session = { id, startedAt: isoDateTime(now), title, seed, checkpoint, build: null, building: null, buildError: null, ended: null };
  writeJsonAtomic(path.join(dir, 'session.json'), session);
  return session;
}

// ------------------------------------------------------------------------------------------- the owner's choices

/** Where an object's menu shows in Edit mode: by the game view's size, over the game, in the side panel, or both. */
export const OBJECT_MENU_PLACES: readonly unknown[] = Object.freeze(['auto', 'game', 'panel', 'both']);
/** The owner's choices in the window, per project and computer (never committed: .pixelriver/ is ignored). */
export const PLAY_PREFS_FILE = path.join(PLAY_DIR, 'prefs.json');
/** The choices the window may save: key to its allowed values. */
const PLAY_PREFS: Readonly<Record<string, readonly unknown[]>> = Object.freeze({ objectMenu: OBJECT_MENU_PLACES });

/**
 * The owner's choices: `{ objectMenu: { value, at, told } | null }` (`told`: `wait` has said it to the agent). A file
 * that is missing, unreadable or holds another value gives none.
 */
export function readPlayPrefs(root: string) {
  const raw = readJson(path.join(root, PLAY_PREFS_FILE));
  const out: Record<string, { value: unknown; at: string | null; told: boolean } | null> = { objectMenu: null };
  for (const [key, allowed] of Object.entries(PLAY_PREFS)) {
    const v = raw?.[key];
    if (isRecord(v) && allowed.includes(v.value)) out[key] = { value: v.value, at: typeof v.at === 'string' ? v.at : null, told: v.told === true };
  }
  return out;
}

/**
 * Save one of the owner's choices, or clear it (an empty value): `{ ok: true, prefs }`, or `{ ok: false, error }` for
 * a key or value the window does not offer. A new value is not yet told to the agent.
 */
export function writePlayPref(root: string, key: string, value: unknown, now = new Date()) {
  const allowed = Object.hasOwn(PLAY_PREFS, key) ? PLAY_PREFS[key] : null;
  if (!allowed) return { ok: false, error: `"${plain(key, 40)}" is not a choice the window keeps.` };
  const clear = value === null || value === undefined || value === '';
  if (!clear && !allowed.includes(value)) return { ok: false, error: `${key} is one of ${allowed.join(', ')}.` };
  const prefs = readPlayPrefs(root);
  if (clear) prefs[key] = null;
  else if (prefs[key]?.value !== value) prefs[key] = { value, at: isoDateTime(now), told: false };
  savePlayPrefs(root, prefs);
  return { ok: true, prefs };
}

/** Record that the agent was told about a choice (`pixelriver play wait` says it once). */
export function markPlayPrefTold(root: string, key: string) {
  const prefs = readPlayPrefs(root);
  if (!prefs[key] || prefs[key].told) return;
  prefs[key] = { ...prefs[key], told: true };
  savePlayPrefs(root, prefs);
}

function savePlayPrefs(root: string, prefs: ReturnType<typeof readPlayPrefs>) {
  const file = path.join(root, PLAY_PREFS_FILE);
  const kept = Object.fromEntries(Object.entries(prefs).filter(([, v]) => v));
  if (!Object.keys(kept).length) {
    rmSync(file, { force: true });
    return;
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeJsonAtomic(file, kept);
}

/** The project's default for where object menus show (`pixelriver project set play.objectMenu=…`), or null. */
export function projectObjectMenu(project: Record<string, unknown> | null | undefined) {
  const v = isRecord(project?.play) ? project.play.objectMenu : null;
  return OBJECT_MENU_PLACES.includes(v) ? v : null;
}

// a place that is no key (or no string, read as its text key the way it always was) finds none and falls through to
// String(place), as before
/** A place as the window words it: "on the game", "in the panel", "both", "auto". */
export const objectMenuWords = (place: unknown) => ({ game: 'on the game', panel: 'in the panel', both: 'both', auto: 'auto' } as Record<string, string | undefined>)[place as string] ?? String(place);

// ------------------------------------------------------------------------------------------------- the checkpoint

/** The verdicts the window's checkpoint card offers: the owner's own (verdicts.mts VERDICTS). */
const WINDOW_VERDICTS = Object.freeze(['accepted', 'mixed', 'rejected', 'skipped']);
/** Where a physical-pad check is recorded (`device:` evidence): .pixelriver/device/<stamp>.json. */
export const DEVICE_DIR = path.join('.pixelriver', 'device');
/** A setup scenario name: what the kit's inject(name) takes, or a committed scenario's file name. */
const SETUP_RE = /^[\w.-]{1,64}$/;

/**
 * The checkpoint a window opens on (`pixelriver play --checkpoint <area> [--setup <scenario>]`): the area, the question the
 * checkpoint card asks, and the setup the window injects once the kit is ready. `--setup` names a committed scenario
 * (pixelriver/scenarios/<name>.json: its "inject" is the setup) or a setup the game declares (PlaytestDefinition.scenarios).
 * `at`, when it was asked, is set by the command that asks (an answer given before it is another question's).
 * @param opts `area` already normalized (verdicts.mts normalizeArea)
 */
export function checkpointFor(root: string, { area, setup = null }: { area: string; setup?: unknown }): { area: string; question: string; setup: string | null; inject: string | null; from: 'scenario' | 'declared' | null; at?: string } {
  const question = area === 'core-loop' ? 'Is this fun yet? What\'s missing?' : `How is the ${area.replace(/-/g, ' ')} now? What's missing?`;
  if (setup === null || setup === undefined) return { area, question, setup: null, inject: null, from: null };
  const name = String(setup).trim().replace(/\.json$/i, '');
  if (!SETUP_RE.test(name)) throw fail(`--setup "${plain(setup, 40)}" is not a setup scenario name (letters, digits, dots, dashes, underscores)`, 'play-setup-invalid', 'name a scenario in pixelriver/scenarios/ or a setup the game declares (pixelriver kit discover lists them)');
  const spec = readJson(path.join(root, 'pixelriver', 'scenarios', `${name}.json`));
  if (spec) {
    if (typeof spec.inject !== 'string' || !spec.inject) throw fail(`pixelriver/scenarios/${name}.json has no "inject" setup to open the window on`, 'play-setup-invalid', 'give the setup the game declares (its "inject" name) instead');
    return { area, question, setup: name, inject: spec.inject, from: 'scenario' };
  }
  return { area, question, setup: name, inject: name, from: 'declared' };
}

/** The checkpoint card's form, checked: `{ input: { verdict, words } }` or `{ error }` (shown in the window). */
export function parseVerdictForm(form: FormData | URLSearchParams) {
  const verdict = String(form.get('verdict') ?? '');
  if (!WINDOW_VERDICTS.includes(verdict)) return { error: 'Pick an answer first.' as const };
  const words = cleanText(form.get('words'), MAX_NOTE_TEXT);
  if (!words && verdict !== 'skipped') return { error: 'Say in a few words what you think (or what is missing).' as const };
  return { input: { verdict, words } };
}

const verdictsDir = (root: string, id: string) => path.join(sessionDir(root, id), 'verdicts');
const devicesDir = (root: string, id: string) => path.join(sessionDir(root, id), 'devices');
/** Verdicts and pad checks a session keeps (numbered 1-999 as its notes are). */
const MAX_NUMBERED = 999;
const numbered = (dir: string) => safeList(dir).map((f) => /^(\d{1,3})\.json$/.exec(f)).filter(Boolean).map((m) => Number(m![1])).sort((a, b) => a - b);

/** Save a verdict from the window's box: verdicts/<n>.json `{ n, area, verdict, words, at, build }`. */
export function writeWindowVerdict(root: string, id: string, { verdict, words }: { verdict: string; words: string }, now = new Date()) {
  const session = readSession(root, id);
  if (!session?.checkpoint) throw fail('this playtest window has no checkpoint to judge', 'play-no-checkpoint');
  const dir = verdictsDir(root, id);
  mkdirSync(dir, { recursive: true });
  const n = (numbered(dir).at(-1) ?? 0) + 1;
  if (n > MAX_NUMBERED) throw fail(`this session already holds ${MAX_NUMBERED} verdicts`, 'play-verdicts-full', 'end the session and open a new window');
  const rec = { n, area: field(session.checkpoint, 'area'), verdict, words, at: isoDateTime(now), build: field(session.build, 'n') ?? null };
  writeJsonAtomic(path.join(dir, `${n}.json`), rec);
  return rec;
}

/** Every verdict the window's box sent this session, oldest first. */
export function windowVerdicts(root: string, id: string) {
  return numbered(verdictsDir(root, id)).map((n) => readJson(path.join(verdictsDir(root, id), `${n}.json`))).filter(Boolean) as Record<string, unknown>[];
}

/** The owner's answers to the question the session asks: those on its area since it was asked, oldest first. */
export function checkpointAnswers(root: string, session: PlaySession | null | undefined) {
  const cp = session?.checkpoint;
  if (!session || !cp) return [];
  const asked = Date.parse(typeof cp.at === 'string' ? cp.at : '');
  return windowVerdicts(root, session.id).filter((v) => v.area === cp.area && !(Date.parse(String(v.at)) < asked));
}
/** Does the session ask a question the owner has not answered ("Not now" is an answer), in a session nobody closed? */
export const checkpointOpen = (root: string, session: PlaySession | null | undefined) => Boolean(session?.checkpoint && !session.ended) && !checkpointAnswers(root, session).length;

/** The window's verdicts `wait` has not handed over (and recorded), oldest first. */
export function undeliveredVerdicts(root: string, id: string) {
  // the filter keeps the objects not yet recorded; their fields are as writeWindowVerdict wrote them, not checked
  return numbered(verdictsDir(root, id)).map((n) => readJson(path.join(verdictsDir(root, id), `${n}.json`))).filter((v) => v && !v.recorded) as (ReturnType<typeof writeWindowVerdict> & Record<string, unknown>)[];
}

/** Mark a window verdict recorded (`recorded`: what `pixelriver wiki verdict` wrote, or why it could not). */
export function markVerdictRecorded(root: string, id: string, v: Record<string, unknown>, recorded: unknown) {
  writeJsonAtomic(path.join(verdictsDir(root, id), `${v.n}.json`), { ...v, recorded });
}

/**
 * The agent's words on the owner's newest answer to the checkpoint (`pixelriver play reply checkpoint --say`): kept on
 * the verdict as `reply: { at, say }`, which the window shows under the answer.
 */
export function writeVerdictReply(root: string, id: string, say: unknown, now = new Date()): Record<string, unknown> & { reply: { at: string; say: string } } {
  const dir = verdictsDir(root, id);
  const n = numbered(dir).at(-1);
  const v = n ? readJson(path.join(dir, `${n}.json`)) : null;
  if (!v) throw fail('the owner has not answered the checkpoint in this session', 'play-no-verdict', 'pixelriver play wait hands the answer over once there is one');
  const words = cleanText(say, MAX_REPLY_TEXT);
  if (!words) throw fail('a reply needs words', 'play-reply-empty', 'pixelriver play reply checkpoint --say "<one line>"');
  const next = { ...v, reply: { at: isoDateTime(now), say: words } };
  writeJsonAtomic(path.join(dir, `${n}.json`), next);
  return next;
}

/** The pad check's form (JSON `result`), checked: `{ input }` or `{ error }`. No device id ever comes through. */
export function parseDeviceForm(form: FormData | URLSearchParams) {
  let raw: unknown;
  try {
    raw = JSON.parse(String(form.get('result') ?? ''));
  } catch {
    return { error: 'The check could not be read. Run it again.' as const };
  }
  if (!isRecord(raw)) return { error: 'The check could not be read. Run it again.' as const };
  const checks = isRecord(raw.checks) ? Object.fromEntries(['a', 'b', 'start', 'stick'].map((k) => [k, (raw.checks as Record<string, unknown>)[k] === true])) : { a: false, b: false, start: false, stick: false };
  const pads = (Array.isArray(raw.pads) ? raw.pads : []).slice(0, 8).filter(isRecord).map((p) => ({
    index: Number.isInteger(p.index) ? p.index : null,
    mapping: p.mapping === 'standard' ? 'standard' : 'not standard',
    buttons: isInt(p.buttons) ? Math.min(p.buttons, 64) : null,
    axes: isInt(p.axes) ? Math.min(p.axes, 16) : null,
  }));
  const ms = Number(raw.durationMs);
  return {
    input: {
      checks,
      pass: Object.values(checks).every(Boolean),
      pads,
      focus: isRecord(raw.focus) ? { page: raw.focus.page === true, game: raw.focus.game === true } : null,
      menu: isRecord(raw.menu) ? { screen: plain(raw.menu.screen, 60) || null, selected: plain(raw.menu.selected, 80) || null } : null,
      durationMs: Number.isFinite(ms) ? Math.max(0, Math.round(ms)) : null,
    },
  };
}

/**
 * Record a physical-pad check from the window: `.pixelriver/device/<stamp>.json` (`device:` evidence: what was tested on real
 * hardware) and a pointer in the session (devices/<n>.json) for `wait` to hand over.
 */
export function writeDeviceCheck(root: string, id: string, input: NonNullable<ReturnType<typeof parseDeviceForm>['input']>, now = new Date()): { n: number; file: string; pass: boolean; what: string; at: string } {
  const session = readSession(root, id);
  const sdir = devicesDir(root, id);
  const n = (numbered(sdir).at(-1) ?? 0) + 1;
  if (n > MAX_NUMBERED) throw fail(`this session already holds ${MAX_NUMBERED} gamepad checks`, 'play-devices-full', 'end the session and open a new window');
  const stamp = isoDateTime(now).replace(/[-:]/g, '');
  const dir = path.join(root, DEVICE_DIR);
  mkdirSync(dir, { recursive: true });
  let file = path.join(dir, `${stamp}.json`);
  for (let k = 2; existsSync(file); k++) file = path.join(dir, `${stamp}-${k}.json`);
  const what = `gamepad check in the playtest window: ${['a', 'b', 'start', 'stick'].filter((k) => input.checks[k]).map((k) => (k === 'stick' ? 'stick moved' : `${k === 'start' ? 'Start' : k.toUpperCase()} pressed`)).join(', ') || 'nothing pressed'}`;
  writeJsonAtomic(file, { kind: 'gamepad', what, at: isoDateTime(now), session: id, build: field(session?.build, 'n') ?? null, ...input });
  const rel = toPosix(path.relative(root, file));
  mkdirSync(sdir, { recursive: true });
  const ptr = { n, file: rel, pass: input.pass, what, at: isoDateTime(now) };
  writeJsonAtomic(path.join(sdir, `${n}.json`), ptr);
  return ptr;
}

/** The pad checks `wait` has not handed over. */
export function undeliveredDevices(root: string, id: string) {
  return numbered(devicesDir(root, id)).map((n) => readJson(path.join(devicesDir(root, id), `${n}.json`))).filter((d) => d && !d.delivered) as Record<string, unknown>[];
}

export function markDeviceDelivered(root: string, id: string, d: Record<string, unknown>, now = new Date()) {
  writeJsonAtomic(path.join(devicesDir(root, id), `${d.n}.json`), { ...d, delivered: isoDateTime(now) });
}

/**
 * Build the game for the window: a playtest-mode build (`vite build --mode playtest`) through the build cache (reused
 * when src/, public/ and the root config are unchanged), copied to builds/<n>/ so the cache's pruning never removes a
 * build the window serves. Sets session.json `build`; keeps the new build and the one before it. `cacheStale`: this
 * build was forced (`reuse: false`) while the cache held a build for the same inputs, so that cache entry is the older
 * game and the next window must not reuse it. A forced build whose inputs moved while it ran (`outdated: 'moved'`) is
 * served from a folder of its own too, but the cache holds nothing for the inputs as they are now: nothing is stale.
 * A build whose files are byte for byte the build the window plays brings nothing new: that build stays (no new
 * number, no new folder), session.json `unchanged` says so, and the answer is that build with `unchanged: true`.
 */
export async function buildForPlay(root: string, id: string, { env = process.env, reuse = true, buildTimeoutMs = 300_000, snapshot = snapshotBuild, history = false, restore = 0, version = null }: { env?: Record<string, string | undefined>; reuse?: boolean; buildTimeoutMs?: number; snapshot?: typeof snapshotBuild; history?: boolean; restore?: number; version?: BuildVersion | null } = {}): Promise<PlayBuild> {
  const session = readSession(root, id);
  if (!session) throw fail(`playtest session ${id} is gone`, 'play-session-missing', 'open a new window: pixelriver play');
  const buildsDir = path.join(sessionDir(root, id), 'builds');
  const started = Date.now();
  const vite = viteCommand(root, env);
  const old = restore ? playableBuilds(root, session).find((item) => item.n === restore) : null;
  if (restore && (!old || restore === session.build?.n)) throw fail('Choose an earlier playable build.', 'play-version-missing', 'Reopen the build history.');
  const snap = old ? { servedDir: path.join(buildsDir, String(old.n)), key: old.source, reused: true, outdated: undefined, release() {} } : await snapshot({
    dir: root,
    parent: PREVIEW_BUILD_DIR,
    kind: 'preview',
    reuse,
    make: async (tmp) => {
      // without node_modules the build would fetch whatever Vite is newest (npx) instead of the game's own
      const pkg = readJson(path.join(root, 'package.json'));
      if (Object.keys({ ...(isRecord(pkg?.dependencies) ? pkg.dependencies : {}), ...(isRecord(pkg?.devDependencies) ? pkg.devDependencies : {}) }).length && !existsSync(path.join(root, 'node_modules'))) {
        throw fail('the game has dependencies but no node_modules, so the playtest-mode build cannot run', 'play-needs-install', 'run npm install in the game folder, then pixelriver play again');
      }
      const r = await runProcess({ cmd: vite.cmd, args: [...vite.args, 'build', '--mode', 'playtest', '--outDir', tmp, '--emptyOutDir'], cwd: root, env: scriptRunEnv(env), timeoutMs: buildTimeoutMs });
      if (r.code !== 0 || r.timedOut) {
        const tail = `${r.stderr || r.stdout}`.trim().slice(-1200);
        throw fail(`the playtest-mode build failed (${vite.label} build --mode playtest, exit ${r.code}${r.timedOut ? ', timed out' : ''}):\n${tail}`, 'play-build-failed', 'fix the build error, then reload with fixes (or run pixelriver play again)');
      }
      return { label: vite.label };
    },
  });
  // the same files as the build the window plays: nothing to load, so no new number for it
  const playing = readSession(root, id);
  const playingDir = currentBuildDir(root, playing);
  if (!old && playing?.build && playingDir && sameBuild(snap.servedDir, playingDir)) {
    snap.release();
    // a kept version with the same files as the one playing (Play latest: a milestone's commit of an in-between version's
    // code) is that version now: the window names it and offers it no more
    const build = version && playing.build.version?.id !== version.id ? { ...playing.build, version } : playing.build;
    updateSession(root, id, { building: null, buildError: null, unchanged: { since: playing.building?.since ?? null, at: isoDateTime(), n: playing.build.n }, ...(build !== playing.build ? { build } : {}) });
    return { ...build, unchanged: true };
  }
  // claim the next number by creating its folder: two builders (a window's rebuild and a reopening `pixelriver play`) never
  // write into the same one
  mkdirSync(buildsDir, { recursive: true });
  // the second read is of the same session.json the check on this line just read and found a session with a build
  let n = Math.max(Number.isSafeInteger(field(readSession(root, id)?.build, 'n')) ? readSession(root, id)!.build!.n : 0, ...safeList(buildsDir).filter((d) => /^\d+$/.test(d)).map(Number)) + 1;
  let dest;
  for (;; n++) {
    dest = path.join(buildsDir, String(n));
    try {
      mkdirSync(dest);
      break;
    } catch (err) {
      if (errorCode(err) !== 'EEXIST') {
        snap.release();
        throw err;
      }
    }
  }
  try {
    cpSync(snap.servedDir, dest, { recursive: true, filter: (src) => {
      if (old && lstatSync(src).isSymbolicLink()) throw new Error('A playable snapshot cannot contain links.');
      return true;
    } });
  } catch (err) {
    rmSync(dest, { recursive: true, force: true });
    throw err;
  } finally {
    snap.release();
  }
  // a forced build beside a kept one for the same inputs is served from a folder of its own (build-cache.mts: <hash>.run-…);
  // so is one whose inputs moved while it was made, and that one leaves no older entry for the inputs as they are now
  const cacheStale = reuse === false && snap.outdated !== 'moved' && /\.run-/.test(path.basename(snap.servedDir));
  // `source`: the build cache's key, the hash of the inputs it was made from (a replay's source stamp)
  const build = { n, dir: toPosix(path.relative(root, dest)), builtAt: isoDateTime(), ms: Date.now() - started, reused: Boolean(snap.reused), ...(cacheStale ? { cacheStale } : {}), ...(snap.key ? { source: snap.key } : {}), ...(old ? { restored: old.n } : {}), ...(old?.version ? { version: old.version } : version ? { version } : {}) };
  // the builds a window may still be playing stay (the page server falls back to them for files the new build lacks,
  // such as an old build's hashed chunks requested before the window reloads); older ones go, but for those a
  // replayable note keeps (play-recording.mts, under the builds lock its notes' writes take too)
  const prior = readSession(root, id)?.build ?? null;
  const recent = history ? playableBuilds(root, session).slice(0, 4) : [];
  if (history) Object.assign(build, buildEvidence(root, id, prior, old ?? null, Boolean(snap.outdated)));
  updateSession(root, id, { build, previousBuild: prior && field(prior, 'n') !== n ? prior : null, recent, building: null, buildError: null });
  withBuildsLock(path.join(root, PLAY_DIR), () => {
    const pinned = pinnedBuilds(sessionDir(root, id));
    for (const version of recent) pinned.set(version.n, 1);
    for (const name of safeList(buildsDir)) {
      if (/^\d+$/.test(name) && Number(name) !== n && Number(name) !== field(prior, 'n') && !pinned.has(Number(name))) rmSync(path.join(buildsDir, name), { recursive: true, force: true, maxRetries: 2 });
    }
  }, () => {});
  return build;
}

function safeList(dir: string) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** A browser can only select a numbered, retained build in this session. No path from a request or manifest is served. */
export function playableBuilds(root: string, session: PlaySession): PlayBuild[] {
  const found = new Map<number, PlayBuild>();
  const builds = path.join(sessionDir(root, session.id), 'builds');
  for (const b of [session.build, session.previousBuild, ...Array.isArray(session.recent) ? session.recent.slice(0, 4) : []]) {
    if (!b || !Number.isSafeInteger(b.n) || b.n < 1 || typeof b.builtAt !== 'string' || found.has(b.n)) continue;
    const dir = path.join(builds, String(b.n));
    try {
      if (realpathSync(dir) !== path.join(realpathSync(root), PLAY_DIR, session.id, 'builds', String(b.n)) || !lstatSync(path.join(dir, 'index.html')).isFile()) continue;
      found.set(b.n, b);
    } catch {
      // An incomplete or pruned build has no play button.
    }
  }
  return Array.from(found.values());
}

/** A bounded account of changes between playable builds. Never expose input hashes to the page.
 * Skip the comparison when a build's inputs moved or the project is too large to index cheaply. */
function buildEvidence(root: string, id: string, prior: PlayBuild | null, old: PlayBuild | null, outdated: boolean) {
  const request = old ? 'Restored build ' + old.n : prior && listNotes(root, id).reverse()
    .find((n) => field(n.context, 'build') === prior.n && n.delivered && n.status !== 'wontfix' && !['pause', 'resume'].includes(String(field(n.context, 'steer'))))
    ?.items.find((item) => typeof item?.text === 'string' && item.text)?.text?.slice(0, 240);
  const summary = request ? { request } : {};
  if (outdated) return summary;
  try {
    let inputs = old?.inputs;
    if (!old) {
      const files = buildKeyFiles(root).filter((name) => /^(src|public)\//.test(name) && !name.includes('/.'));
      if (files.length > 2048) return summary;
      inputs = {};
      let size = 0;
      for (const rel of files) {
        const file = path.join(root, rel);
        const stat = lstatSync(file);
        size += stat.size;
        if (size > 128 * 1024 * 1024 || !stat.isFile()) return summary;
        inputs[rel] = createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 16);
      }
    }
    if (!inputs || !prior?.inputs) return { ...summary, inputs };
    const names = new Set([...Object.keys(inputs), ...Object.keys(prior.inputs)]);
    const changes: string[] = [];
    for (const name of names) if (prior.inputs[name] !== inputs[name]) changes.push(name);
    return { ...summary, inputs, changes };
  } catch { return summary; }
}

/**
 * The pictures of a build that Home and Build history show, beside its session: `play-<n>` from a moment the owner was
 * playing it, else `thumb-<n>` from its first frame. The window makes them from the game's canvas, large enough for where
 * they are shown; one of an older PixelRiver is a PNG of 240 pixels, and still shows.
 */
const PICTURE_TYPES = Object.freeze({ webp: 'webp', jpeg: 'jpg', png: 'png' });
const MAX_PICTURE_SIDE = 1600;
const MAX_PICTURE_BYTES = 1_500_000;
export type BuildPicture = { file: string; at: string; w: number; play: boolean };

function pictureOf(root: string, id: string, n: number, play: boolean): BuildPicture | null {
  for (const ext of Object.values(PICTURE_TYPES)) {
    const rel = path.join(PLAY_DIR, id, `${play ? 'play' : 'thumb'}-${n}.${ext}`);
    try {
      const file = path.join(root, rel);
      const stat = lstatSync(file, { throwIfNoEntry: false });
      if (!stat?.isFile() || stat.nlink !== 1 || stat.size > MAX_PICTURE_BYTES || linkOnTheWay(root, rel)) continue;
      const w = pictureFileInfo(file)?.width;
      if (w) return { file: toPosix(rel), at: new Date(stat.mtimeMs).toISOString(), w, play };
    } catch { /* being written, or no picture */ }
  }
  return null;
}
/** The picture of a session's build `n`: a moment of play, else its first frame, else null. */
const buildPicture = (root: string, id: string, n: number) => pictureOf(root, id, n, true) ?? pictureOf(root, id, n, false);

/** Keep the window's picture of a build. A moment of play takes the place of the one before; a first frame only that of a smaller one. */
export function rememberBuildFrame(root: string, session: PlaySession, n: number, data: unknown, play = false): boolean {
  if (typeof data !== 'string' || data.length > MAX_PICTURE_BYTES * 1.4) return false;
  const m = /^data:image\/(png|webp|jpeg);base64,([a-zA-Z0-9+/]+=*)$/.exec(data);
  if (!m || !playableBuilds(root, session).some((b) => b.n === n)) return false;
  try {
    const bytes = Buffer.from(m[2], 'base64');
    const info = pictureInfo(bytes);
    // the group is one of the three formats PICTURE_TYPES names
    const format = m[1] as keyof typeof PICTURE_TYPES;
    if (!info || info.format !== format || bytes.length > MAX_PICTURE_BYTES || Math.min(info.width, info.height) < 16 || Math.max(info.width, info.height) > MAX_PICTURE_SIDE) return false;
    const before = pictureOf(root, session.id, n, play);
    if (!play && before && before.w >= info.width) return false;
    const rel = path.join(PLAY_DIR, session.id, `${play ? 'play' : 'thumb'}-${n}.${PICTURE_TYPES[format]}`);
    if (linkOnTheWay(root, rel)) return false;
    const tmp = path.join(root, `${rel}.${process.pid}.tmp`);
    writeFileSync(tmp, bytes, { flag: 'wx' });
    renameWithRetry(tmp, path.join(root, rel));
    if (before && before.file !== toPosix(rel)) rmSync(path.join(root, before.file), { force: true });
    return true;
  } catch { return false; }
}
export function buildCards(root: string, session: PlaySession) {
  const verdicts = session.checkpoint ? windowVerdicts(root, session.id).reverse() : [];
  return playableBuilds(root, session).map(({ n, builtAt, restored, changes, request }) => {
    const verdict = verdicts.find((v) => v.build === n);
    const picture = buildPicture(root, session.id, n) ?? (Number.isSafeInteger(restored) && restored ? buildPicture(root, session.id, restored) : null);
    return { n, builtAt, ...(restored ? { restored } : {}), ...(picture ? { picture } : {}),
      ...(typeof request === 'string' ? { request: request.slice(0, 240) } : {}),
      ...(Array.isArray(changes) ? { changes: changes.filter((name) => typeof name === 'string').slice(0, 30) } : {}),
      ...(verdict && typeof verdict.verdict === 'string' ? { verification: 'Checkpoint · ' + verdict.verdict } : {}) };
  });
}

/** The absolute folder of the session's current build, or null. */
export function currentBuildDir(root: string, session: PlaySession | null | undefined) {
  return buildDirOf(root, session?.build);
}

/**
 * The folders the window's game is served from: the current build, then the ones before it that are kept, newest first
 * (see buildForPlay). A tab goes on with the build it loaded, however many were made since. A preview of build `first`
 * comes first; the others stay for the session's other tabs.
 */
export function servedBuildDirs(root: string, session: PlaySession | null | undefined, first = 0) {
  const builds = [session?.build, session?.previousBuild, ...(Array.isArray(session?.recent) ? session.recent.slice(0, 4) : [])];
  if (first) builds.sort((a, b) => Number(b?.n === first) - Number(a?.n === first));
  return [...new Set(builds.map((b) => buildDirOf(root, b)).filter(Boolean))];
}

function buildDirOf(root: string, build: unknown) {
  const rel = field(build, 'dir');
  if (typeof rel !== 'string' || !rel) return null;
  const dir = path.resolve(root, rel);
  const base = path.resolve(root, PLAY_DIR);
  return dir.startsWith(base + path.sep) && existsSync(path.join(dir, 'index.html')) ? dir : null;
}

/**
 * "Reload with fixes": build n+1 in the background (the window polls session.json through the page), always a fresh
 * build (the build cache hashes only src/, public/ and the root config; a fix elsewhere must reach the player too). One
 * at a time; a failure is kept as `buildError` (the window shows it) and the current build stays. A build that comes out
 * the same as the current one keeps it (buildForPlay: session.json `unchanged`). `since` names the rebuild (its
 * `building.since`, and `unchanged.since` when it found nothing new), so the window knows which answer is its own.
 */
export function startRebuild(root: string, id: string, { env = process.env, build = buildForPlay, restore = 0 } = {}): { ok: false; error: string } | { ok: true; since: string; already?: true } {
  const session = readSession(root, id);
  if (!session) return { ok: false, error: 'this playtest session is gone' };
  if (session.building) return { ok: true, already: true, since: session.building.since };
  // to the millisecond: two rebuilds asked for within one second are still told apart
  const since = new Date().toISOString();
  updateSession(root, id, { building: { since, n: (session.build?.n ?? 0) + 1 }, buildError: null });
  Promise.resolve()
    .then(() => build(root, id, { env, reuse: false, history: true, restore }))
    .catch((err) => {
      try {
        updateSession(root, id, { building: null, buildError: { at: isoDateTime(), text: String(err?.message ?? err).slice(-1500) } });
      } catch {
        // the session went away: nothing to tell
      }
    });
  return { ok: true, since };
}

// ---------------------------------------------------------------------------------------------------------- notes

const notesDir = (root: string, id: string) => path.join(sessionDir(root, id), 'notes');

/** Note numbers of a session, ascending. */
export function noteNumbers(root: string, id: string) {
  return safeList(notesDir(root, id)).filter((n) => /^\d{1,3}$/.test(n) && existsSync(path.join(notesDir(root, id), n, 'note.json'))).map(Number).sort((a, b) => a - b);
}

/** A mark of a note's point as itemsFrom keeps it: markFrom's mark without its frame number and note. */
export type NoteMark = Omit<NonNullable<ReturnType<typeof markFrom>>, 'n' | 'note'>;
/** A point of a note as itemsFrom checks it: its tags (of those the window offers), words and mark. */
export type NoteItem = { tags: string[]; text: string; mark?: NoteMark };

/**
 * A note as readNote gives it: note.json's object with its number checked, `rev`, `name` and `items` read with their
 * defaults, and what readNote adds (`delivered`, `thread`, `status`). The points in `items` (a NoteItem each, or an
 * answer with its `at`), `frame`, `marked` and `size` are typed as writeNote, updateNote and writeAnswer write them, not
 * checked. Every other field is as the file holds it.
 */
export type PlayNote = {
  n: number;
  rev: number;
  name: string;
  items: (NoteItem & { at?: string })[];
  delivered: { at: unknown; rev: number; deleted: boolean; answers: number; noReply?: boolean } | null;
  thread: Record<string, unknown>[];
  status: string;
  deleted?: unknown;
  subject?: unknown;
  frame?: string | null;
  marked?: string | null;
  size?: { w: number; h: number };
  context?: unknown;
  sentAt?: unknown;
  editedAt?: unknown;
  [key: string]: unknown;
};

/**
 * A note with what happened to it since: `delivered` (`{ at, rev, deleted, answers }`: what `wait` last handed the
 * agent), the agent's `thread` (every reply, oldest first) and `status`. A note is `{ n, name, rev, items, frame,
 * marked, size, subject, context, sentAt, editedAt?, deleted? }`; each item `{ tags, text, mark? }` (a mark: kind,
 * shape, box, points or at, where), or `{ tags: ['answer'], text, at }` for the player's answer to a question.
 */
export function readNote(root: string, id: string, n: number): PlayNote | null {
  const dir = path.join(notesDir(root, id), String(n));
  const raw = readJson(path.join(dir, 'note.json'));
  if (!raw || raw.n !== n) return null;
  const note: Partial<PlayNote> = { ...raw, rev: typeof raw.rev === 'number' && Number.isSafeInteger(raw.rev) && raw.rev > 0 ? raw.rev : 1, name: typeof raw.name === 'string' ? raw.name : '', items: Array.isArray(raw.items) ? raw.items : [] };
  const d = readJson(path.join(dir, 'delivered.json'));
  note.delivered = d ? { at: d.at ?? null, rev: typeof d.rev === 'number' && Number.isSafeInteger(d.rev) ? d.rev : 1, deleted: d.deleted === true, answers: typeof d.answers === 'number' && Number.isSafeInteger(d.answers) && d.answers > 0 ? d.answers : 0, ...(d.noReply === true ? { noReply: true } : {}) } : null;
  const t = readJson(path.join(dir, 'thread.json'));
  note.thread = Array.isArray(t?.messages) ? t.messages.filter(isRecord) : [];
  note.status = noteStatus(note);
  // n: checked against the file above; rev, name, items, delivered, thread and status: set here. Not checked: the points
  // in items, frame, marked and size, as writeNote, updateNote and writeAnswer wrote them
  return note as PlayNote;
}

export function listNotes(root: string, id: string, { deleted = false } = {}) {
  return noteNumbers(root, id).map((n) => readNote(root, id, n)).filter((n) => n && (deleted || !n.deleted)) as PlayNote[];
}

/**
 * sent (the agent has not seen this revision, or an answer on it) → seen → the agent's latest status for this revision
 * (working, fixed, wontfix, question). An edit makes a new revision, so it is "sent" again until `wait` hands it over;
 * so does an answer to the agent's question.
 */
export function noteStatus(note: Partial<PlayNote> | null | undefined): string {
  if (!note?.delivered || note.delivered.rev < (note.rev ?? 1) || answersOwed(note)) return 'sent';
  const said = [...(note.thread ?? [])].reverse().find((m) => REPLY_STATUSES.includes(m.status) && (m.rev ?? 1) === (note.rev ?? 1));
  if (!said) return 'seen';
  // a question the player has answered since is no longer what the note waits on: more answers than it was asked over
  if (said.status === 'question' && noteAnswers(note).length > answersBefore(said)) return 'seen';
  // the find above took only a message whose status is one of REPLY_STATUSES
  return said.status as string;
}

/** Cooperative directions travel as ordinary notes. No runner or game state changes on receipt. */
export function steeringMode(note: PlayNote) {
  const value = field(note.context, 'steer');
  return value === 'direction' || value === 'pause' || value === 'resume' ? value : null;
}

/** The tag of a point that is the player's answer to the agent's question (`writeAnswer`). */
export const ANSWER_TAG = 'answer';
const isAnswer = (it: unknown): it is Record<string, unknown> => isRecord(it) && Array.isArray(it.tags) && it.tags.includes(ANSWER_TAG);
/** The player's answers on a note, oldest first: `{ text, at }` each. */
export const noteAnswers = (note: Partial<PlayNote> | null | undefined) => (note?.items ?? []).filter(isAnswer);
/** A note's points without the answers. */
export const notePoints = (note: Partial<PlayNote> | null | undefined): PlayNote['items'] => (note?.items ?? []).filter((it) => !isAnswer(it));
/** How many answers the note held when the agent wrote this thread message (`writeReply` records it on a question). */
const answersBefore = (message: Record<string, unknown>) => (typeof message?.answers === 'number' && Number.isSafeInteger(message?.answers) && message.answers > 0 ? message.answers : 0);
/** How many of a note's answers `wait` has not handed over. */
const answersOwed = (note: Partial<PlayNote> | null | undefined) => (note?.delivered ? Math.max(0, noteAnswers(note).length - (note.delivered.answers ?? 0)) : 0);

/** Notes `wait` has not handed over: new ones, edits and answers since, and deletions of notes the agent had seen. */
export function undeliveredNotes(root: string, id: string) {
  return listNotes(root, id, { deleted: true }).filter((n) => (n.deleted ? Boolean(n.delivered) && !n.delivered!.deleted : !n.delivered || n.delivered.rev < n.rev || answersOwed(n) > 0));
}

/** How long a note a wait handed over may go without a word from the agent before it counts as never answered. */
export const UNANSWERED_GRACE_MS = 2 * 60_000;

/**
 * Notes a wait handed over that the agent has said nothing on since (no thread message after the hand-over), handed
 * over at least UNANSWERED_GRACE_MS before `now`: still the agent's to do, though no wait hands them over again (on a
 * host that does not wake its agent when a background wait ends, the hand-over can sit unread in its output). Deleted
 * notes are not owed an answer.
 */
export function unansweredNotes(root: string, id: string, now: Date = new Date()): PlayNote[] {
  return listNotes(root, id).filter((n) => {
    const at = owedSince(n);
    return at !== null && now.getTime() - at >= UNANSWERED_GRACE_MS;
  });
}

/**
 * When a wait handed this note over (ms), if the agent has said nothing on it since (it reads "seen" and no thread
 * message is as late as the hand-over); else null. A reply with words only leaves it "seen", but it is an answer. A note
 * handed over with no reply owed (`noReply`: its window was closed, so the wait told the agent to send none; a look
 * review's, which the round's summary answers) is owed none.
 */
export function owedSince(n: PlayNote): number | null {
  const handed = n.delivered?.at;
  const at = typeof handed === 'string' ? Date.parse(handed) : NaN;
  if (n.status !== 'seen' || !Number.isFinite(at) || n.delivered?.noReply === true) return null;
  return (n.thread ?? []).some((m) => Date.parse(String(m.at ?? '')) >= at) ? null : at;
}

/** The answers of a note that `wait` has not handed over, when they are all that is new on it (else null). */
export function newAnswers(note: PlayNote | null | undefined) {
  if (!note || note.deleted || !note.delivered || note.delivered.rev < (note.rev ?? 1)) return null;
  const owed = answersOwed(note);
  return owed ? noteAnswers(note).slice(-owed) : null;
}

/**
 * Marks a note handed over; `noReply`: no reply is owed on it (its window was closed, so the agent was told to send
 * none; a look review's notes, which the round's summary answers).
 */
export function markDelivered(root: string, id: string, note: PlayNote, now = new Date(), { noReply = false }: { noReply?: boolean } = {}) {
  writeJsonAtomic(path.join(notesDir(root, id), String(note.n), 'delivered.json'), { at: isoDateTime(now), rev: note.rev ?? 1, deleted: Boolean(note.deleted), answers: noteAnswers(note).length, ...(noReply ? { noReply: true } : {}) });
}

/**
 * The player answers the agent's question on a note: the words become a point tagged `answer` (with when), and the
 * delivered mark no longer covers the note, so it reads "sent" again and `wait` hands the answer over.
 * @param id the session
 * @param n the note
 * @returns the note as `readNote` gives it
 */
export function writeAnswer(root: string, id: string, n: number, { text }: { text: string }, now = new Date()): PlayNote {
  const current = readNote(root, id, n);
  if (!current || current.deleted) throw fail(`there is no note ${n} to answer on`, 'play-note-missing');
  const words = cleanText(text, MAX_NOTE_TEXT);
  if (!words) throw fail('an answer needs words', 'play-answer-empty');
  if (current.items.length >= MAX_NOTE_ITEMS) throw fail(`note ${n} already holds ${MAX_NOTE_ITEMS} points`, 'play-note-full', 'send a new note instead');
  const file = path.join(notesDir(root, id), String(n), 'note.json');
  const raw = readJson(file);
  writeJsonAtomic(file, { ...raw, items: [...current.items, { tags: [ANSWER_TAG], text: words, at: isoDateTime(now) }] });
  // note.json held this n (readNote found it above) and the write keeps it
  return readNote(root, id, n)!;
}

/**
 * The agent adds to a note's thread: a status, words for the player, or both; `item` points at one of its points (its
 * number). The player sees every reply under the note. A question records how many answers the note held (`answers`),
 * so an answer counts for it by order, never by the clock.
 */
export function writeReply(root: string, id: string, n: number, { status, say, item, propose }: { status?: unknown; say?: unknown; item?: number; propose?: unknown }, now = new Date()) {
  const note = readNote(root, id, n);
  if (!note || note.deleted) throw fail(`there is no note ${n} in playtest session ${id}${note?.deleted ? ' (the player deleted it)' : ''}`, 'play-note-missing', 'pixelriver play notes lists them');
  const points = notePoints(note).length;
  if (item !== undefined && !(Number.isSafeInteger(item) && item >= 1 && item <= points)) throw fail(`note ${n} has no point ${item} (it has ${points})`, 'play-item-missing', 'pixelriver play notes --full lists its points');
  // a reply is about the revision the agent last had: an edit it has not seen stays "sent" (and in `wait`) until handed over
  const seenRev = note.delivered ? note.delivered.rev : note.rev;
  const proposal = propose === undefined ? null : checkedProposal(note, propose, seenRev);
  const message = { at: isoDateTime(now), rev: seenRev, ...(proposal ? { proposal } : {}), ...(status ? { status } : {}), ...(say !== undefined && say !== '' ? { say: cleanText(say, MAX_REPLY_TEXT) } : {}), ...(item !== undefined ? { item } : {}), ...(status === 'question' ? { answers: noteAnswers(note).length } : {}) };
  const thread = [...note.thread, message].slice(-MAX_THREAD);
  writeJsonAtomic(path.join(notesDir(root, id), String(n), 'thread.json'), { messages: thread });
  if (!note.delivered) markDelivered(root, id, note, now);
  return { ...message, ...(seenRev < note.rev ? { editedSince: note.rev } : {}) };
}

/** The reply can only offer scalar edits the selected object actually exposed in this note.
 * Live values and the schema are checked again in the Editor before any setter runs. */
function checkedProposal(note: PlayNote, proposed: unknown, rev: number) {
  const problem = (message: string) => fail(message, 'play-proposal-invalid', 'Read the latest object note with pixelriver play wait and offer 1–8 editable fields as a JSON object.');
  const target = field(field(note.subject, 'object'), 'id');
  const build = field(note.context, 'build');
  const fields = field(note.context, 'editable');
  if (!target || typeof target !== 'string' || !isInt(build) || !isRecord(fields) || rev !== note.rev) throw problem('This note has no current editable object.');
  if (!isRecord(proposed) || Object.keys(proposed).length < 1 || Object.keys(proposed).length > 8) throw problem('Expected 1–8 field values.');
  const changes = Object.entries(proposed).map(([key, value]) => {
    const f = fields[key];
    if (!Object.hasOwn(fields, key) || !/^[\w.-]{1,128}$/.test(key) || key.split('.').some((part) => ['__proto__', 'prototype', 'constructor'].includes(part)) || !isRecord(f)) throw problem('Unknown editable field.');
    const valid = (v: unknown) => {
      if (f.type === 'boolean') return typeof v === 'boolean';
      if (f.type === 'color') return typeof v === 'string' && /^#[\da-f]{6}([\da-f]{2})?$/i.test(v);
      if (f.type === 'select') return (typeof v === 'boolean' || isFiniteNumber(v) || (typeof v === 'string' && v.length <= 128)) && Array.isArray(f.options) && f.options.some((o: unknown) => field(o, 'value') === v);
      if (!['number', 'angle', 'int'].includes(String(f.type)) || !isFiniteNumber(v) || (f.type === 'int' && !isInt(v))) return false;
      if ((isFiniteNumber(f.min) && v < f.min) || (isFiniteNumber(f.max) && v > f.max)) return false;
      if (!isFiniteNumber(f.step) || f.step <= 0) return true;
      const steps = (v - (isFiniteNumber(f.min) ? f.min : 0)) / f.step;
      return Math.abs(steps - Math.round(steps)) < 1e-7;
    };
    if (!valid(value) || value === f.value) throw problem(`Choose a different valid value for ${key}.`);
    return { key, before: f.value, after: value, label: plain(f.label || key, 80), unit: plain(f.unit || '', 18) };
  });
  return { target, build, changes };
}

const TRIMMED_KEYS = ['entities', 'events', 'console', 'state', 'overlayText'];
const DROPPED = '(dropped: too large)';

/**
 * Trim the window's context to MAX_CONTEXT_BYTES: the lists it has shortened to their last 20 first, then the largest
 * of its big parts dropped one at a time, then everything but the small facts. A part the context lacks stays absent.
 */
function trimContext(raw: unknown) {
  if (!isRecord(raw)) return {};
  let ctx = JSON.parse(JSON.stringify(raw));
  const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v) ?? '');
  const over = () => bytes(ctx) > MAX_CONTEXT_BYTES;
  for (const key of TRIMMED_KEYS) if (over() && Array.isArray(ctx[key])) ctx[key] = ctx[key].slice(-20);
  for (;;) {
    if (!over()) return ctx;
    const present = TRIMMED_KEYS.filter((k) => Object.hasOwn(ctx, k) && ctx[k] !== DROPPED);
    if (!present.length) break;
    const largest = present.reduce((a, b) => (bytes(ctx[b]) > bytes(ctx[a]) ? b : a));
    ctx = { ...ctx, [largest]: DROPPED };
  }
  return { truncated: true, build: Number(ctx.build) || null, seed: Number(ctx.seed) || null };
}

/**
 * The window's points (JSON), checked: `{ items }` or `{ error }`. A point keeps its tags (those of `allowed`: a look
 * review offers its own, play-review.mts REVIEW_TAGS), words and mark.
 */
function itemsFrom(rawText: FormDataEntryValue | null, allowed = NOTE_TAGS) {
  let raw = [];
  try {
    raw = JSON.parse(String(rawText || '[]'));
  } catch {
    return { error: 'The points could not be read. Try again.' as const };
  }
  if (!Array.isArray(raw)) return { error: 'The points could not be read. Try again.' as const };
  if (raw.length > MAX_NOTE_ITEMS) return { error: `That is more than ${MAX_NOTE_ITEMS} points. Remove a few, then send again.` as const };
  const items: NoteItem[] = [];
  for (const it of raw) {
    if (!isRecord(it)) continue;
    const tags = [...new Set((Array.isArray(it.tags) ? it.tags : []).filter((t) => allowed.some(([k]) => k === t)))];
    const text = cleanText(it.text, MAX_NOTE_TEXT);
    let mark = null;
    if (isRecord(it.mark)) {
      const m = markFrom({ ...it.mark, n: 1 }, ONE);
      if (m) {
        const { n, note, ...rest } = m;
        mark = rest;
      }
    }
    if (text || mark || tags.length) items.push({ tags, text, ...(mark ? { mark } : {}) });
  }
  return { items };
}

const anchorNum = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);
const anchorInt = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= lo && v <= hi ? v : null);
const seconds3 = (v: unknown) => { const t = anchorNum(v, 0, 86400); return t === null ? null : Math.round(t * 1000) / 1000; };
const clipName = (v: unknown) => (typeof v === 'string' && v.trim() ? cleanText(v.replace(/\s+/g, ' '), 60) || null : null);

/**
 * Where in its item a look-review note is (`subject.at`), checked by the item's kind: an animation's frame (1-based, of
 * its clip when it names one), a video's time, an audio range (seconds), a model's view (yaw and pitch in degrees, the
 * camera's distance) with its clip and time, a text's lines. Anything else, or a number out of bounds: null.
 */
export function anchorFrom(kind: string, at: unknown) {
  if (!isRecord(at)) return null;
  if (kind === 'animation') {
    const frame = anchorInt(at.frame, 1, 100000);
    const clip = clipName(at.clip);
    return frame === null ? null : { frame, ...(clip ? { clip } : {}) };
  }
  if (kind === 'video') {
    const time = seconds3(at.time);
    return time === null ? null : { time };
  }
  if (kind === 'audio') {
    const t0 = seconds3(at.t0);
    const t1 = seconds3(at.t1);
    return t0 === null || t1 === null || t1 < t0 ? null : { t0, t1 };
  }
  if (kind === 'model') {
    const v = isRecord(at.view) ? at.view : {};
    const yaw = anchorNum(v.yaw, -360, 360);
    const pitch = anchorNum(v.pitch, -90, 90);
    const dist = anchorNum(v.dist, 0, 1e9);
    if (yaw === null || pitch === null || !dist) return null;
    const clip = clipName(at.clip);
    const time = clip ? seconds3(at.time) : null;
    return { view: { yaw: Math.round(yaw * 10) / 10, pitch: Math.round(pitch * 10) / 10, dist: Number(dist.toPrecision(4)) }, ...(clip ? { clip } : {}), ...(time !== null ? { time } : {}) };
  }
  if (kind === 'text') {
    const l = Array.isArray(at.lines) && at.lines.length === 2 ? at.lines : [];
    const a = anchorInt(l[0], 1, 10_000_000);
    const b = anchorInt(l[1], 1, 10_000_000);
    return a === null || b === null || b < a ? null : { lines: [a, b] };
  }
  return null;
}

/**
 * The window's note form, checked: `{ input }` or `{ error }` (shown in the window, nothing saved). Fields: name, items
 * (JSON: `[{ tags, text, mark? }]`), frame (a PNG data URL, a new note only), subject (JSON `{ file, kind, at? }`
 * for a note about a file, or `{ object }` for one started from an object's menu in Edit mode: objectSubject), context. `tags`: the tags the window offers (NOTE_TAGS; a look review's REVIEW_TAGS). `anchors`: a look review's note
 * keeps where in its item it is (`subject.at`, anchorFrom); a playtest's never does.
 */
export function parseNoteForm(form: FormData | URLSearchParams, { tags = NOTE_TAGS, anchors = false } = {}) {
  const name = cleanText(String(form.get('name') ?? '').replace(/\s+/g, ' '), MAX_NOTE_NAME);
  const parsed = itemsFrom(form.get('items'), tags);
  if (parsed.error) return parsed;
  const { items } = parsed;
  let frame = null;
  const frameRaw = String(form.get('frame') ?? '');
  if (frameRaw) {
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/.exec(frameRaw);
    if (!m) return { error: 'The snapshot is not a PNG image. Snap again.' as const };
    frame = Buffer.from(m[1], 'base64');
    if (frame.length > MAX_FRAME_BYTES) return { error: 'The snapshot is too large. Snap at a smaller window size.' as const };
    if (frame.length < 8 || !frame.subarray(0, 8).equals(PNG_SIG)) return { error: 'The snapshot is not a PNG image. Snap again.' as const };
  }
  let subject = null;
  try {
    const s = JSON.parse(String(form.get('subject') || 'null'));
    if (isRecord(s) && typeof s.file === 'string' && s.file) {
      const kind = typeof s.kind === 'string' ? s.kind.slice(0, 20) : null;
      const at = anchors && kind ? anchorFrom(kind, s.at) : null;
      subject = { file: s.file.slice(0, 300), ...(kind ? { kind } : {}), ...(at ? { at } : {}) };
    } else if (isRecord(s) && isRecord(s.object)) {
      const object = objectSubject(s.object);
      if (object) subject = { object };
    }
  } catch {
    subject = null;
  }
  let context = {};
  try {
    context = trimContext(JSON.parse(String(form.get('context') || '{}')));
  } catch {
    context = {};
  }
  if (!items.some((it) => it.text || it.mark) && !subject) return { error: 'Write what you noticed (or mark the snapshot) first.' as const };
  return { input: { name, items, frame, subject, context } };
}

/**
 * The object a note is about (a note started from its menu in Edit mode), checked and capped: `{ id, type, typeLabel,
 * label, at: { x, y, w, h, rotation }, props }`; null without an id.
 */
function objectSubject(o: Record<string, unknown>) {
  const str = (v: unknown, max: number) => (typeof v === 'string' || typeof v === 'number' ? plain(v, max) : '');
  const id = str(o.id, 80);
  if (!id) return null;
  const at = isRecord(o.at) ? Object.fromEntries(['x', 'y', 'w', 'h', 'rotation'].filter((k) => Number.isFinite((o.at as Record<string, unknown>)[k])).map((k) => [k, Math.round((o.at as Record<string, number>)[k] * 1000) / 1000])) : {};
  return {
    id,
    type: str(o.type, 80),
    typeLabel: str(o.typeLabel, 120),
    label: str(o.label, 120),
    ...(Object.keys(at).length ? { at } : {}),
    ...(isRecord(o.props) ? { props: editValue(o.props, 800) } : {}),
  };
}

/** The edit form of a sent note: its name and points (the frame, file and moment stay as sent). */
export function parseEditForm(form: FormData | URLSearchParams, { tags = NOTE_TAGS } = {}): { error: NonNullable<ReturnType<typeof itemsFrom>['error']>; input?: undefined } | { input: { name: string; items: NoteItem[] }; error?: undefined } {
  const name = cleanText(String(form.get('name') ?? '').replace(/\s+/g, ' '), MAX_NOTE_NAME);
  const parsed = itemsFrom(form.get('items'), tags);
  if (parsed.error) return parsed;
  return { input: { name, items: parsed.items } };
}

/** The marked frame of a note's revision `rev`, in its folder: an edit's is a file of its own, so note.json never names another revision's. */
const markedName = (rev: number) => (rev > 1 ? `marked-${rev}.png` : 'marked.png');

/** Whether `rel` is the marked frame a note of revision `rev` may name: its own, or marked.png (where edits once drew too). */
export const isMarkedFrame = (root: string, id: string, n: number, rev: number, rel: string) =>
  [markedName(rev), markedName(1)].some((f) => rel === toPosix(path.relative(root, path.join(notesDir(root, id), String(n), f))));

/**
 * The frame with each point's mark drawn on, numbered as the point (the target review's drawMarks), written as `name`.
 * None when no point has a mark; kept as data only when PixelRiver cannot decode the frame.
 */
function drawNoteMarks(root: string, dir: string, note: Pick<PlayNote, 'items' | 'frame' | 'size' | 'marked'>, name: string) {
  const out = path.join(dir, name);
  // filter(Boolean) drops exactly the nulls; each mark's kind and shape were checked by markFrom (targets.mts) when
  // itemsFrom made the points (parseNoteForm, parseEditForm), which the types do not carry
  const marks = note.items.map((it, i) => (it.mark ? { ...it.mark, label: i + 1 } : null)).filter(Boolean) as Parameters<typeof drawMarks>[1];
  note.marked = null;
  if (!note.frame || !marks.length) return;
  // a frame too large to draw on is never decoded (its header gave its size)
  if (note.size && (note.size.w > MAX_MARKED_SIDE || note.size.h > MAX_MARKED_SIDE)) return;
  try {
    const img = decodePng(readFileSync(path.join(root, note.frame)));
    if (img.width <= MAX_MARKED_SIDE && img.height <= MAX_MARKED_SIDE) {
      writeFileSync(out, encodePng(drawMarks(img, marks)));
      note.marked = toPosix(path.relative(root, out));
    }
  } catch {
    // a frame PixelRiver cannot decode keeps its marks as data
  }
}

/**
 * A name from a note's words, at most 48 characters: the text up to its first `.`, `!`, `?`, `;` or `:` (one that ends
 * a word, so not the dot in `1.5`) when that is 48 characters or fewer, else its first six words. Punctuation left at
 * the end goes, and `…` says that words were left out; a name that would pass 48 characters with its mark is cut to 47. Empty for no words. The playtest window runs it too, as source
 * text (the name field's preview), so it uses nothing outside itself.
 */
export function autoNameText(text: string): string {
  const words = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!words) return '';
  const stop = words.search(/[.!?;:](?= |$)/);
  let name = stop >= 0 && stop <= 48 ? words.slice(0, stop) : words.split(' ').slice(0, 6).join(' ');
  const rest = stop >= 0 && stop <= 48 ? words.slice(stop).replace(/[.!?;:\s]/g, '') : words.slice(name.length);
  name = name.replace(/[.!?;:,\s]+$/, '');
  if (!name) return '';
  const chars = [...name];
  if (chars.length + (rest ? 1 : 0) > 48) return `${chars.slice(0, 47).join('').replace(/[.!?;:,\s]+$/, '')}…`;
  return rest ? `${name}…` : name;
}

/** A name for a note the player did not name: from the first point that has words, else the file or the object it is about. */
// subject: parseNoteForm's (its file a string) or note.json's as writeNote wrote it; the file's type is not checked here
const autoName = (items: NoteItem[], subject: unknown) => autoNameText(items.find((it) => it.text)?.text ?? '') || (field(subject, 'file') ? `About ${path.posix.basename(field(subject, 'file') as string)}` : field(subject, 'object') ? `About ${field(field(subject, 'object'), 'label') || field(field(subject, 'object'), 'id')}`.slice(0, MAX_NOTE_NAME) : '');

/**
 * Save a new note: notes/<n>/note.json, frame.png and, with marks, marked.png. With `recording` (the window's recording
 * field and the build it played), the note's input recording too (play-recording.mts: recording.json and the note's
 * `recording`, the build pinned under the builds lock with the note's own write). Returns the note as `readNote` gives it.
 */
export function writeNote(root: string, id: string, { name = '', items = [], frame = null, subject = null, context = {}, changes = null, files = null, recording = null, request = null }: { name?: string; items?: NoteItem[]; request?: string | null; frame?: Buffer | null; subject?: unknown; context?: unknown; changes?: unknown; files?: unknown; recording?: { field: ReturnType<typeof parseRecordingField>; build: number | null } | null }, now = new Date()) {
  const used = noteNumbers(root, id);
  const n = (used.at(-1) ?? 0) + 1;
  if (n > MAX_NOTES) throw fail(`this session already holds ${MAX_NOTES} notes`, 'play-notes-full', 'end the session and open a new window');
  const dir = path.join(notesDir(root, id), String(n));
  mkdirSync(dir, { recursive: true });
  const note: Pick<PlayNote, 'items' | 'frame' | 'size' | 'marked'> & Record<string, unknown> = { n, session: id, rev: 1, name: name || autoName(items, subject) || `Note ${n}`, named: Boolean(name), sentAt: isoDateTime(now), items, subject, frame: null, marked: null, context, ...(changes ? { changes } : {}), ...(files ? { files } : {}), ...(request ? { request } : {}) };
  if (frame) {
    const file = path.join(dir, 'frame.png');
    writeFileSync(file, frame);
    note.frame = toPosix(path.relative(root, file));
    if (frame.length >= 24 && frame.toString('latin1', 12, 16) === 'IHDR') note.size = { w: frame.readUInt32BE(16), h: frame.readUInt32BE(20) };
  }
  drawNoteMarks(root, dir, note, markedName(1));
  const rec = recording && recording.field.kind !== 'none' ? recording : null;
  if (!rec) writeJsonAtomic(path.join(dir, 'note.json'), note);
  else {
    const session = readSession(root, id);
    const built = [session?.build, session?.previousBuild].find((b) => field(b, 'n') === rec.build);
    const source = typeof field(built, 'source') === 'string' ? String(field(built, 'source')) : null;
    withBuildsLock(path.join(root, PLAY_DIR), () => {
      note.recording = attachRecording(root, sessionDir(root, id), id, dir, rec.field, rec.build, source);
      writeJsonAtomic(path.join(dir, 'note.json'), note);
    }, () => {
      const kept = attachRecording(root, sessionDir(root, id), id, dir, rec.field.kind === 'trace' ? { kind: 'status', status: 'source-unavailable', reason: 'another PixelRiver process was keeping or pruning builds, so this note\'s build was not kept', frame: rec.field.trace.final.f } : rec.field, rec.build, source);
      note.recording = kept;
      writeJsonAtomic(path.join(dir, 'note.json'), note);
    });
  }
  // note.json was written with this n just above, so readNote finds it
  return readNote(root, id, n)!;
}

/** Does the note already say what this edit says (an edit sent again because its answer was lost)? */
export const sameEdit = (note: PlayNote, { name, items }: { name: string; items: NoteItem[] }) => (note.named ? note.name : '') === name && JSON.stringify(notePoints(note)) === JSON.stringify(items);

/** The player edited a sent note: its name and points change (its answers stay), it becomes the next revision (sent to the agent again). */
export function updateNote(root: string, id: string, n: number, { name = '', items = [] }: { name?: string; items?: NoteItem[] }, now = new Date()) {
  const current = readNote(root, id, n);
  if (!current || current.deleted) throw fail(`there is no note ${n} to edit`, 'play-note-missing');
  const dir = path.join(notesDir(root, id), String(n));
  const raw = readJson(path.join(dir, 'note.json'));
  // the edit form carries the points; the player's answers stay as they were, after them
  // raw: the note.json readNote just read and found an object with this n (current, above)
  const note: Partial<PlayNote> & Pick<PlayNote, 'items' | 'rev'> = { ...raw, rev: current.rev + 1, name: name || autoName(items, raw!.subject) || `Note ${n}`, named: Boolean(name), items: [...items, ...noteAnswers(current)], editedAt: isoDateTime(now) };
  // the marked frame first, in its own file, then note.json, which names it: an edit cut short between the two leaves the
  // note as it was. The frame of the words before the edit goes last
  drawNoteMarks(root, dir, note, markedName(note.rev));
  writeJsonAtomic(path.join(dir, 'note.json'), note);
  if (current.marked && current.marked !== note.marked && isMarkedFrame(root, id, n, current.rev, current.marked)) {
    try {
      rmSync(path.join(root, current.marked), { force: true });
    } catch {
      // held open by another program: no note names it any more
    }
  }
  // note.json was written with this n above, so readNote finds it
  return readNote(root, id, n)!;
}

/** The player deleted a note: it leaves the window; the agent, if it had seen the note, is told once. */
export function deleteNote(root: string, id: string, n: number, now = new Date()) {
  const dir = path.join(notesDir(root, id), String(n));
  const raw = readJson(path.join(dir, 'note.json'));
  if (!raw || raw.n !== n) throw fail(`there is no note ${n} to delete`, 'play-note-missing');
  if (!raw.deleted) writeJsonAtomic(path.join(dir, 'note.json'), { ...raw, deleted: { at: isoDateTime(now) } });
  // note.json holds this n: checked above, and kept by the write
  return readNote(root, id, n)!;
}

// ---------------------------------------------------------------------------------------------- the live editor

/** Changes one Keep changes of the live editor may carry, and the bytes of one JSON file it may write. */
const MAX_EDIT_CHANGES = 400;
const MAX_EDIT_FILE_BYTES = 2 * 1024 * 1024;
const MAX_EDIT_FILES = 20;

/** A value from the window for the agent's note: plain JSON, or a stand-in when it is large. */
function editValue(v: unknown, max = 1500) {
  try {
    const s = JSON.stringify(v);
    if (s === undefined) return null;
    return s.length > max ? `(${s.length} bytes of JSON)` : JSON.parse(s);
  } catch {
    return '(unreadable)';
  }
}

/** One change of the window, checked and capped; null when it is not one. */
function editChange(c: unknown) {
  if (!isRecord(c)) return null;
  const str = (v: unknown, max = 120) => (typeof v === 'string' ? plain(v, max) : undefined);
  if (c.kind === 'knob') return { kind: 'knob' as const, id: str(c.id), label: str(c.label), from: editValue(c.from), to: editValue(c.to), default: editValue(c.default), ...(str(c.source, 200) ? { source: str(c.source, 200) } : {}) };
  if (c.kind === 'save') return { kind: 'save' as const, id: str(c.id), label: str(c.label) };
  // an item of an object's menu the player pressed: which object, which item, and what it was given
  if (c.kind === 'item') {
    const item = str(c.item, 80);
    const id = str(c.id, 80);
    if (!item || !id) return null;
    const params = isRecord(c.params) && Object.keys(c.params).length ? editValue(c.params, 300) : null;
    return { kind: 'item' as const, id, type: str(c.type, 80), typeLabel: str(c.typeLabel, 80), label: str(c.label), item, itemLabel: str(c.itemLabel), ...(params ? { params } : {}) };
  }
  if (c.kind !== 'entity' || !(['create', 'remove', 'change'] as readonly unknown[]).includes(c.op)) return null;
  const fields: Record<string, unknown[]> = {};
  if (isRecord(c.fields)) for (const [k, v] of Object.entries(c.fields).slice(0, 40)) if (Array.isArray(v) && v.length === 2) fields[plain(k, 80)] = [editValue(v[0], 300), editValue(v[1], 300)];
  const box = (r: unknown) => (isRecord(r) ? Object.fromEntries(['x', 'y', 'w', 'h', 'rotation'].filter((k) => Number.isFinite(r[k])).map((k) => [k, Math.round((r[k] as number) * 1000) / 1000])) : null);
  const at = box(c.record) ?? box(c.was);
  return {
    kind: 'entity' as const,
    op: c.op,
    id: str(c.id, 80),
    type: str(c.type, 80),
    typeLabel: str(c.typeLabel, 80),
    label: str(c.label),
    ...(Object.keys(fields).length ? { fields } : {}),
    ...(at && Object.keys(at).length ? { at } : {}),
    ...(c.op === 'create' && isRecord(field(c.record, 'props')) ? { props: editValue(field(c.record, 'props'), 800) } : {}),
    ...(str(c.save, 80) ? { save: str(c.save, 80) } : {}),
  };
}

function editNotes(value: unknown) {
  const notes: unknown[] = Array.isArray(value) ? value : [];
  return notes.filter((n) => typeof n === 'string').slice(0, 10).map((n) => plain(n, 500));
}

/** Keep each change's file requirements and instructions beside it, out of the stored change. */
export function parseEditorPayload(text: FormDataEntryValue | null) {
  let raw: unknown;
  try {
    raw = JSON.parse(String(text || 'null'));
  } catch {
    return { error: 'The changes could not be read. Try again.' as const };
  }
  if (!isRecord(raw)) return { error: 'The changes could not be read. Try again.' as const };
  const files = Array.isArray(raw.files) ? raw.files : [];
  if (files.length > MAX_EDIT_FILES) return { error: `One apply writes at most ${MAX_EDIT_FILES} files.` as const };
  const candidates: unknown[] = Array.isArray(raw.changes) ? raw.changes : [];
  if (candidates.length > MAX_EDIT_CHANGES) return { error: `Keep up to ${MAX_EDIT_CHANGES} changes at a time. Undo some edits in Tweaks before saving.` as const };
  const reports = [];
  for (const candidate of candidates) {
    if (!isRecord(candidate)) continue;
    const change = editChange(candidate);
    if (!change) continue;
    const { requires = [] } = candidate;
    if (!Array.isArray(requires) || requires.length > MAX_EDIT_FILES || !requires.every((p: unknown): p is string => typeof p === 'string' && p.length > 0)) {
      return { error: 'The files required by a change could not be read.' as const };
    }
    reports.push({ change, requires, notes: editNotes(candidate.notes) });
  }
  const changes = reports.map((r) => r.change);
  const input = {
    summary: plain(raw.summary, 160),
    files: files.filter(isRecord).map((f) => ({ path: typeof f.path === 'string' ? f.path : '', data: f.data === undefined ? null : f.data, merge: f.merge === true, what: plain(f.what, 80) })),
    changes,
    reports,
    notes: editNotes(raw.notes),
    agent: raw.agent === true || changes.length > 0,
  };
  if (!input.files.length && !input.agent) return { error: 'There is nothing to apply.' as const };
  return { input };
}

/**
 * What is wrong with a live-editor file path (the kit's rules, never under pixelriver/, no Windows short-name segment
 * such as CLAUDE~1), or null.
 */
export function editorPathProblem(p: string) {
  const bad = checkFilePath(p);
  if (bad) return bad;
  const parts = p.split('/');
  if (parts[0].toLowerCase() === 'pixelriver') return "the pixelriver/ folder holds the game's wiki and PixelRiver state: pick a path under src/ or public/";
  if (parts.some((s) => /~\d/.test(s))) return `'${p}' has a segment like a Windows short name (~1): write the folder's full name`;
  return null;
}

/**
 * The project-relative path (forward slashes) that `abs` names on disk: the deepest part that exists resolved by the OS
 * (links, Windows short names, letter case), the rest as given. null when it leads outside the project.
 */
function realRel(root: string, abs: string) {
  let probe = abs;
  const rest = [];
  while (!existsSync(probe) && path.dirname(probe) !== probe) {
    rest.unshift(path.basename(probe));
    probe = path.dirname(probe);
  }
  const rel = path.relative(realpathSync.native(root), path.join(realpathSync.native(probe), ...rest));
  return !rel || rel.startsWith('..') || path.isAbsolute(rel) ? null : toPosix(rel);
}

/**
 * Write the live editor's JSON files into the project: each path checked (editorPathProblem), as typed and as it is on
 * disk, kept inside the project, an existing file only replaced when it holds JSON, at most MAX_EDIT_FILE_BYTES, written
 * atomically. Returns `{ path, ok, bytes?, created?, merged?, what?, error? }` per file.
 */
export function writeEditorFiles(root: string, files: { path: string; data: unknown; merge?: boolean; what?: string }[]): ({ path: string; ok: false; error: string; bytes?: undefined; created?: undefined; merged?: undefined; what?: undefined } | { path: string; ok: true; bytes: number; created: boolean; merged?: true; what?: string; error?: undefined })[] {
  return files.map((f) => {
    const bad = editorPathProblem(f.path);
    if (bad) return { path: String(f.path).slice(0, 200), ok: false, error: bad };
    const abs = path.resolve(root, ...f.path.split('/'));
    const rel = path.relative(root, abs);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return { path: f.path, ok: false, error: 'the path leaves the project folder' };
    // the path as it is on disk (links, short names and letter case resolved) must pass the same checks
    let real;
    try {
      real = realRel(root, abs);
    } catch (err) {
      // realRel throws what realpathSync.native throws: a Node error
      return { path: f.path, ok: false, error: `could not check where that path leads: ${(err as Error).message}` };
    }
    if (real === null) return { path: f.path, ok: false, error: 'that path links outside the project (through a linked folder or file)' };
    const realBad = editorPathProblem(real);
    if (realBad) return { path: f.path, ok: false, error: `on disk that path is ${real}: ${realBad}` };
    let existing;
    const exists = existsSync(abs);
    if (exists) {
      try {
        if (lstatSync(abs).isSymbolicLink()) return { path: f.path, ok: false, error: 'that file is a symbolic link, so PixelRiver leaves it alone' };
        if (!statSync(abs).isFile()) return { path: f.path, ok: false, error: 'that path is a folder' };
        existing = JSON.parse(readFileSync(abs, 'utf8'));
      } catch {
        return { path: f.path, ok: false, error: 'the file there is not plain JSON, so PixelRiver leaves it alone' };
      }
    }
    let value = f.data;
    if (f.merge) {
      if (!isRecord(value)) return { path: f.path, ok: false, error: 'only an object can be merged into a file' };
      if (exists && !isRecord(existing)) return { path: f.path, ok: false, error: 'the file holds JSON that is not an object, so nothing can be merged into it' };
      value = { ...(existing ?? {}), ...value };
    }
    const bytes = Buffer.byteLength(`${JSON.stringify(value, null, 2)}\n`);
    if (bytes > MAX_EDIT_FILE_BYTES) return { path: f.path, ok: false, error: `${bytes} bytes is over the ${MAX_EDIT_FILE_BYTES}-byte limit` };
    try {
      mkdirSync(path.dirname(abs), { recursive: true });
      // checked again once the folders exist: one swapped for a link meanwhile never carries the write elsewhere
      const made = realRel(root, abs);
      if (made === null || made !== real) return { path: f.path, ok: false, error: 'that path links outside the project (through a linked folder or file)' };
      writeJsonAtomic(abs, value);
    } catch (err) {
      // what throws here: mkdirSync, realRel (realpathSync.native) and writeJsonAtomic (writeFileSync, renameWithRetry), Node errors
      return { path: f.path, ok: false, error: `could not write it: ${(err as Error).message}` };
    }
    return { path: f.path, ok: true, bytes, created: !exists, ...(f.merge ? { merged: true } : {}), ...(f.what ? { what: f.what } : {}) };
  });
}

/** Panel files the agent writes for the live editor (read live by the window): pixelriver/editor/panels/*.json. */
const PANELS_DIR = path.join('pixelriver', 'editor', 'panels');
const MAX_PANEL_FILES = 40;
const MAX_PANEL_BYTES = 256 * 1024;

/** The project's panel files: `{ id, file, source }` each, or `{ id, file, error }` for one PixelRiver will not read. */
export function readPanelFiles(root: string) {
  const dir = path.join(root, PANELS_DIR);
  return safeList(dir).filter((n) => /\.json$/i.test(n)).sort().slice(0, MAX_PANEL_FILES).map((n) => {
    const file = toPosix(path.join(PANELS_DIR, n));
    const id = n.replace(/\.json$/i, '');
    try {
      const st = statSync(path.join(dir, n));
      if (!st.isFile()) return null;
      if (st.size > MAX_PANEL_BYTES) return { id, file, error: `the file is over ${MAX_PANEL_BYTES / 1024} KB` };
      return { id, file, source: readFileSync(path.join(dir, n), 'utf8') };
    } catch (err) {
      return { id, file, error: `could not read it: ${errorMessage(err)}` };
    }
  }).filter(Boolean);
}

/** The live editor's Keep changes as a note: one point that sums it up, the changes and the files written. */
export function editorNoteInput(input: NonNullable<ReturnType<typeof parseEditorPayload>['input']>, written: ReturnType<typeof writeEditorFiles>) {
  const ok = written.filter((f) => f.ok);
  const paths = new Set(ok.map((f) => f.path));
  const reports = input.reports.filter((r) => r.requires.every((p) => paths.has(p)));
  const changes = reports.map((r) => r.change);
  const notes = [...input.notes];
  for (const r of reports) for (const n of r.notes) if (notes.length < 10 && !notes.includes(n)) notes.push(n);
  // An attempted count would include the work still waiting for a retry.
  const summary = changes.length === input.changes.length && input.files.every((f) => paths.has(f.path)) ? input.summary : '';
  const single = changes.length === 1 && changes[0]?.kind === 'knob' ? changes[0].label : undefined;
  const what = single || summary || (!changes.length && ok.length ? `${ok.length} ${ok.length === 1 ? 'file' : 'files'}` : `${changes.length} ${changes.length === 1 ? 'change' : 'changes'}`);
  const text = [`Live edits: ${what}.`, ok.length ? `Written: ${ok.map((f) => f.path).join(', ')}.` : null, ...notes].filter(Boolean).join(' ');
  return {
    name: `Live edits: ${what}`.slice(0, MAX_NOTE_NAME),
    items: [{ tags: [], text: text.slice(0, MAX_NOTE_TEXT) }],
    context: { kind: 'editor' },
    changes,
    files: ok.map((f) => ({ path: f.path, bytes: f.bytes, created: f.created, ...(f.merged ? { merged: true } : {}), ...(f.what ? { what: f.what } : {}) })),
  };
}

/**
 * Keep changes in a Play latest session (play-page.mts): nothing is written, since the version is older code than the
 * agent's; every change goes to the agent as a note with its values, for the current code.
 */
export function keptInVersionNote(input: NonNullable<ReturnType<typeof parseEditorPayload>['input']>, version: BuildVersion | null) {
  const changes = input.changes;
  const what = (changes.length === 1 && changes[0]?.kind === 'knob' ? changes[0].label : '') || input.summary || `${changes.length} ${changes.length === 1 ? 'change' : 'changes'}`;
  const paths = input.files.map((f) => f.path).filter(Boolean);
  const text = [
    `Live edits: ${what}, kept while playing ${version ? version.label : 'an earlier version'}. Nothing was written to the project.`,
    paths.length ? `In the current build they would be saved to ${paths.join(', ')}.` : null,
    ...input.notes,
  ].filter(Boolean).join(' ');
  return {
    name: `Live edits: ${what}`.slice(0, MAX_NOTE_NAME),
    items: [{ tags: [], text: text.slice(0, MAX_NOTE_TEXT) }],
    context: { kind: 'editor', kept: 'version' },
    changes,
    files: [],
  };
}

const editShort = (v: unknown) => (typeof v === 'string' ? quoted(v, 120) : json(v, 160));
const editAt = (a: Record<string, unknown> | null | undefined) => (a && Number.isFinite(a.x) && Number.isFinite(a.y) ? `(${a.x}, ${a.y})${isFiniteNumber(a.w) && a.w > 0 ? `, ${a.w} x ${a.h}` : ''}` : '?');

/** A console line of the Play window about an address its policy blocked: the address. */
const BLOCKED_RE = /^The Play window blocked (.+?): a game here loads/;

/** One change of the live editor as editChange keeps it (a note's `changes`). */
export type EditorChange = NonNullable<ReturnType<typeof editChange>>;

/** One change as the agent reads it. */
function changeLine(c: EditorChange) {
  if (c.kind === 'knob') return `  knob ${c.id}${c.label ? ` ${quoted(c.label, 120)}` : ''}: ${editShort(c.from)} -> ${editShort(c.to)} (code default ${editShort(c.default)}${c.source ? `, defined at ${c.source}` : ''})`;
  if (c.kind === 'save') return `  saved ${quoted(c.label || c.id, 120)} (the whole save target)`;
  if (c.kind === 'item') return `  ran ${quoted(c.itemLabel || c.item, 120)}${c.params !== undefined ? ` with ${json(c.params, 300)}` : ''} on ${c.typeLabel || c.type} ${c.id}${c.label ? ` ${quoted(c.label, 120)}` : ''}`;
  const who = `${c.typeLabel || c.type} ${c.id}${c.label ? ` ${quoted(c.label, 120)}` : ''}`;
  const where = c.save ? ` (save ${quoted(c.save, 120)})` : '';
  if (c.op === 'create') return `  added ${who} at ${editAt(c.at)}${c.props ? `, props ${json(c.props, 300)}` : ''}${where}`;
  if (c.op === 'remove') return `  deleted ${who}${c.at ? ` (was at ${editAt(c.at)})` : ''}${where}`;
  const fields = Object.entries(c.fields ?? {}).map(([k, [a, b]]) => `${k.replace(/^props\./, '')} ${editShort(a)} -> ${editShort(b)}`).join(', ');
  return `  changed ${who}: ${fields || '(no field differs now)'}${where}`;
}

/** The live editor's part of a note, for the agent. */
function editorText(note: PlayNote) {
  const lines = [];
  // changes: an array, its entries as writeNote stored them (editChange's), not checked
  const changes = (Array.isArray(note.changes) ? note.changes : []) as EditorChange[];
  if (changes.length) {
    lines.push('Live editor changes (the player made them in the running build, which shows them now; your code does not have them unless a file below holds them):');
    for (const c of changes.slice(0, 120)) lines.push(changeLine(c));
    if (changes.length > 120) lines.push(`  and ${changes.length - 120} more (all of them: the note's note.json under ${toPosix(PLAY_DIR)})`);
  }
  const files = Array.isArray(note.files) ? note.files : [];
  if (files.length) lines.push(`Files the window wrote into the project: ${files.map((f) => `${f.path} (${f.what ? `${f.what}, ` : ''}${f.created ? 'new file' : f.merged ? 'merged into the file' : 'replaced'})`).join(', ')}. Review them and commit them with your work.`);
  const ran = changes.some((c) => c.kind === 'item') ? ' A "ran" line is what the player pressed; what it changed follows as changed, added and deleted lines. A "ran" line with nothing after it changed only the running game: there is nothing to keep.' : '';
  if (changes.length || files.length) lines.push(`Make the changes part of the game: a knob's new value becomes its default at its source line (unless the game loads the file a file sink wrote: then leave the default); scene changes live in the saved file above, or the level data in code needs them.${ran} Then reply on this note as usual.`);
  return lines;
}

// ------------------------------------------------------------------------------------------------- the agent's view

/** Tags as the window shows them (a look review's like and dislike too). */
const TAG_WORDS = { ...Object.fromEntries(NOTE_TAGS), like: 'Like', dislike: 'Dislike' };
const seconds = (ms: unknown) => (isFiniteNumber(ms) ? `${Math.round(ms / 100) / 10} s` : null);
const json = (v: unknown, max: number) => {
  try {
    const s = JSON.stringify(v);
    return s.length > max ? `${s.slice(0, max)}… (truncated)` : s;
  } catch {
    return '(unreadable)';
  }
};

/** Where the player was: the size, full screen, the frame and game time. */
function whereLine(ctx: Record<string, unknown>) {
  const vp = isRecord(ctx.viewport) ? ctx.viewport : {};
  const size = [vp.label ?? vp.id, isFiniteNumber(vp.w) && isFiniteNumber(vp.h) ? `${Math.round(vp.w)}x${Math.round(vp.h)}` : null].filter(Boolean).join(' ');
  const clock = isRecord(ctx.clock) ? ctx.clock : null;
  const parts = [
    size ? `${plain(size, 60)}${isFiniteNumber(vp.scale) && vp.scale < 0.999 ? ` (shown at ${Math.round(vp.scale * 100)}%)` : ''}` : null,
    ctx.fullscreen ? 'full screen' : null,
    clock && Number.isFinite(clock.frame) ? `game frame ${clock.frame} (${seconds(clock.simTimeMs) ?? '?'} of game time, ${plain(clock.mode, 20)})` : null,
    Number.isFinite(ctx.wallMs) ? `${seconds(ctx.wallMs)} after the game loaded` : null,
  ].filter(Boolean);
  return parts.length ? `Where: ${parts.join('; ')}.` : null;
}

/** "note 3 "Hold box too small"": how the agent and the player name a note. */
export const noteLabel = (note: PlayNote) => `note ${note.n}${note.name ? ` ${quoted(note.name, MAX_NOTE_NAME)}` : ''}`;

/** One point as the agent reads it: `2 [Art, Feel] change this, top-left, 4% of the frame: "…"`. */
export function itemLine(it: NoteItem, i: number) {
  const tags = (it.tags ?? []).map((t) => TAG_WORDS[t] ?? t);
  const mark = it.mark ? `${it.mark.kind === 'keep' ? 'keep this' : 'change this'}, ${it.mark.where} (${it.mark.shape})` : 'no mark';
  return `  ${i + 1}${tags.length ? ` [${tags.join(', ')}]` : ''} ${mark}${it.text ? `: ${quoted(it.text, MAX_NOTE_TEXT)}` : ''}`;
}

/**
 * The player's answers as the agent reads them: `note 2 answer: "…"` each, under the question it answers (the last one
 * asked before it, by the count `writeReply` recorded). `answers` are some or all of the note's own.
 */
function answerLines(note: PlayNote, answers: ReturnType<typeof noteAnswers>) {
  if (!answers.length) return [];
  const all = noteAnswers(note);
  const asked = (note.thread ?? []).filter((m) => m.status === 'question' && m.say);
  const lines = [];
  let under = null;
  for (const a of answers) {
    const i = all.indexOf(a);
    const q = asked.findLast((m) => answersBefore(m) <= i) ?? null;
    if (q && q !== under) lines.push(`Your question: ${quoted(q.say, MAX_REPLY_TEXT)}`);
    under = q;
    lines.push(`note ${note.n} answer: ${quoted(a.text, MAX_NOTE_TEXT)}`);
  }
  return lines;
}

/**
 * The answers the player gave on a note the agent already has (`newAnswers`), as `wait` hands them over: the note is
 * named, not printed again.
 */
export function answerText(session: PlaySession, note: PlayNote, answers: ReturnType<typeof noteAnswers>) {
  return [`Playtest ${noteLabel(note)}: the player answered your question (session ${session.id}).`, ...answerLines(note, answers), 'The note itself is unchanged: pixelriver play notes --full prints it again.'].join('\n');
}

/**
 * One note as the agent reads it (`pixelriver play wait`, `pixelriver play notes --full`): its name, its points (tags, words, marks
 * numbered as on marked.png), the player's answers to a question (`note 2 answer: "…"`), the frame, the moment (build, seed, frame, state, events, console), the file it is about
 * (`file`: its Files-tab entry) or the object (a note started from its menu in Edit mode) and, for an edited note, the agent's own replies so far. A deleted note says so.
 * `settled`: its pause or resume asks nothing any more (turns.mts steerNotes).
 */
export function noteText(session: PlaySession, note: PlayNote, file: ReturnType<typeof buildFiles>['files'][number] | null = null, { settled = false }: { settled?: boolean } = {}) {
  if (note.deleted) return `Playtest ${noteLabel(note)} was DELETED by the player (${field(note.deleted, 'at')}): stop working on it. Changes you already made for it stay unless the player asks otherwise.`;
  const ctx = isRecord(note.context) ? note.context : {};
  const edited = note.rev > 1 ? `, EDITED by the player (revision ${note.rev}, ${note.editedAt ?? 'later'}: read it again in full)` : '';
  const lines = [`Playtest ${noteLabel(note)}, sent ${note.sentAt}${edited} (session ${session.id}, build ${Number.isFinite(ctx.build) ? ctx.build : '?'}, seed ${Number.isFinite(ctx.seed) ? ctx.seed : '?'}).`];
  // the note was written as another session ended, kept in the browser and sent when Play opened again
  if (typeof ctx.from === 'string' && SESSION_ID_RE.test(ctx.from) && ctx.from !== session.id) lines.push(`Written in the session before (${ctx.from}: its build and frame are that session's), which ended before the player sent it.`);
  // Play latest: the owner played a kept version, older than the working code
  const kept = isRecord(ctx.version) ? ctx.version : null;
  if (kept && typeof kept.label === 'string') lines.push(`Sent while playing ${quoted(kept.label, 120)}${typeof kept.commit === 'string' ? ` (commit ${kept.commit.slice(0, 7)})` : ''}, a kept version (Play latest), not your current code: check it still happens now, and reproduce it on that version if your code moved on. Fix small things now, add bigger ones to the plan, reply on the note with what you will do, and never stop working to wait for more.`);
  if (settled) lines.push(`Request to ${ctx.steer === 'resume' ? 'resume' : 'pause'} development, settled since: it was carried out, or something newer took its place. Only its words are left to read.`);
  else if (ctx.steer === 'pause') lines.push('Request to pause development at the next safe checkpoint. Save progress, run pixelriver hold "<their words>" (Home shows the build on hold from then), report where you stopped and wait for a resume request. Leave running jobs and the game alone.');
  else if (ctx.steer === 'resume') lines.push('Request to resume the agreed work from the last safe checkpoint, with any revised direction below. Run pixelriver hold --end first.');
  if (!settled && (ctx.steer === 'pause' || ctx.steer === 'resume')) lines.push(takenBackLine({ mode: ctx.steer, session: session.id, n: note.n }));
  if (ctx.steer === 'direction') lines.push('New direction for the game. If work is paused, keep this for when it resumes.');
  if (steeringMode(note)) lines.push('This note grants no new spending or build approvals.');
  const points = notePoints(note);
  if (points.length) {
    lines.push(`Points${note.marked ? ` (marks drawn on ${note.marked}, numbered as here)` : ''}:`);
    points.forEach((it, i) => lines.push(itemLine(it, i)));
  } else lines.push('Points: (none: see the frame or the file)');
  lines.push(...answerLines(note, noteAnswers(note)));
  lines.push(...editorText(note));
  const where = whereLine(ctx);
  if (where) lines.push(where);
  if (note.frame) {
    const cap = isRecord(ctx.capture) ? ctx.capture : {};
    const how = cap.method === 'texture' ? 'the file itself, as the player marked it' : cap.method === 'model' ? 'the model in the 3D viewer, turned and zoomed to the view the player meant' : cap.method === 'dom' ? 'the game view as the player saw it, HTML overlays included' : `the game canvas only (HTML overlays such as DOM menus are not in it: see "On screen")${cap.domWhy ? `; the full view failed: ${plain(cap.domWhy, 160)}` : ''}`;
    lines.push(`Frame: ${note.frame}${note.size ? ` (${field(note.size, 'w')}x${field(note.size, 'h')})` : ''}: ${how}. Open it.`);
  }
  const recorded = recordingLine(noteRecording(note.recording), session.id, note.n);
  if (recorded) lines.push(recorded);
  if (isRecord(ctx.model)) {
    const m = ctx.model;
    // the window's numbers, never trusted as text: up to three finite numbers each
    const nums = (a: unknown) => (Array.isArray(a) ? a.slice(0, 3).map(Number).filter(Number.isFinite).map((v) => Math.round(v * 1000) / 1000) : []);
    const pos = isRecord(m.camera) ? nums(m.camera.position) : [];
    const cam = pos.length === 3 ? `; camera at [${pos.join(', ')}] looking at [${nums(field(m.camera, 'target')).join(', ')}]` : '';
    const size = nums(m.size);
    lines.push(`Model: ${Number(m.triangles) || 0} triangles, ${countOf(Number(m.meshes) || 0, 'mesh', 'meshes')}, ${countOf(Number(m.materials) || 0, 'material')}, ${countOf(Number(m.textures) || 0, 'texture')}${size.length === 3 ? `, size ${size.join(' x ')} (model units)` : ''}${Array.isArray(m.animations) && m.animations.length ? `, animations: ${m.animations.slice(0, 10).map((a) => plain(a, 40)).join(', ')}` : ''}${cam}.`);
  }
  if (note.rev > 1 && note.thread?.length) lines.push(`Your replies so far: ${note.thread.slice(-5).map((m) => `${m.status ? `[${m.status}] ` : ''}${m.item ? `(point ${m.item}) ` : ''}${m.say ? quoted(m.say, 160) : ''}`.trim()).join('; ')}.`);
  if (field(note.subject, 'file')) {
    // candidates: set only when more than one project file has the name (buildFiles)
    const more = file?.candidates ? file.candidates - 1 : 0;
    const src = file?.source ? `; source ${file.source}${more > 0 ? ` (or one of ${more} more files of that name)` : ''}` : '';
    const how = file?.made ? `; made with ${plain([file.made.provider, file.made.model].filter(Boolean).join(' '), 80)}${file.made.prompt ? `: ${quoted(file.made.prompt, 300)}` : ''}` : '';
    lines.push(`About the file: ${plain(field(note.subject, 'file'), 300)}${src}${how}.`);
  }
  if (isRecord(field(note.subject, 'object'))) {
    // the check above proves subject.object an object; its fields are as writeNote stored them (objectSubject's), not checked
    const o = (note.subject as { object: NonNullable<ReturnType<typeof objectSubject>> }).object;
    lines.push(`About the object: ${plain(o.typeLabel || o.type, 120)} ${plain(o.id, 80)}${o.label ? ` ${quoted(o.label, 120)}` : ''}${o.at ? ` at ${editAt(o.at)}` : ''}${o.props !== undefined ? `; props ${json(o.props, 800)}` : ''}`);
    if (isRecord(ctx.editable) && Object.keys(ctx.editable).length) {
      lines.push(`Editable in this build: ${json(ctx.editable, 6000)}`);
      lines.push(`For a change to these values, offer a preview with pixelriver play reply ${note.n} --propose '<JSON object of field names and new values>' --say "<what to try>". Wait for Keep changes before changing source. For new art or code, explain the work separately.`);
    }
  }
  if (ctx.kit === false) lines.push('No playtest kit in this build: no game clock, state or events were recorded.');
  if (ctx.state !== undefined) lines.push(`Game state: ${json(ctx.state, 900)}`);
  if (Array.isArray(ctx.objectives) && ctx.objectives.length) lines.push(`Objectives: ${ctx.objectives.slice(0, 20).map((o) => `${plain(o?.id, 40)} ${o?.done ? 'done' : 'open'}`).join(', ')}.`);
  if (Array.isArray(ctx.events) && ctx.events.length) lines.push(`Last events: ${ctx.events.slice(-15).map((e) => `${plain(e?.name, 40)}${Number.isFinite(e?.frame) ? ` @${e.frame}` : ''}${e?.data !== undefined ? ` ${json(e.data, 80)}` : ''}`).join(', ')}.`);
  if (isRecord(ctx.errors) && Number(ctx.errors.total) > 0) lines.push(`Uncaught errors: ${ctx.errors.total} (latest: ${quoted((Array.isArray(ctx.errors.recent) ? ctx.errors.recent : []).at(-1)?.message ?? '', 300)}).`);
  if (Array.isArray(ctx.console) && ctx.console.length) {
    const errs = ctx.console.filter((c) => c?.level === 'error').length;
    const warns = ctx.console.filter((c) => c?.level === 'warn').length;
    lines.push(`Console: ${countOf(errs, 'error')}, ${countOf(warns, 'warning')}; latest: ${ctx.console.slice(-3).map((c) => `${plain(c?.level, 8)} ${quoted(c?.text, 200)}`).join('; ')}.`);
    const blocked = [...new Set(ctx.console.map((c) => BLOCKED_RE.exec(plain(c?.text, 400))?.[1]).filter(Boolean))];
    if (blocked.length) lines.push(`Blocked by the Play window: ${blocked.slice(0, 10).map((b) => quoted(b, 200)).join(', ')}${blocked.length > 10 ? ` and ${blocked.length - 10} more` : ''}. A game in the Play window loads and reaches only its own files (pixelriver playtest blocks nothing): ship these with the game.`);
  }
  if (typeof ctx.overlayText === 'string' && ctx.overlayText.trim()) lines.push(`On screen (HTML overlays): ${quoted(ctx.overlayText, 600)}`);
  return lines.join('\n');
}

/**
 * What to do with notes, after them in `wait`'s output. `closed`: how the session's window ended (words), when it has:
 * nobody sees a reply there, so the answer goes in chat and there is nothing more to wait for. `answered`: how many of
 * the notes are only the player's answer to a question (nothing to open: act on the answer). `settled`: the notes that ask
 * nothing any more; `unseen`: a note whose own window shows no reply (what the owner asks of the build may come from another).
 */
export function nextStepsText(notes: PlayNote[], { closed = null, answered = 0, latest = null, settled = () => false, unseen = () => Boolean(closed) }: { closed?: unknown; answered?: number; latest?: string | null; settled?: (n: PlayNote) => boolean; unseen?: (n: PlayNote) => boolean } = {}) {
  const live = notes.filter((n) => !n.deleted && !settled(n));
  // Play latest (`latest`: its session): every command names it, since a bare one keeps to the agent's own session
  const one = `${live.length === 1 ? live[0].n : '<n>'}${latest ? ` --session ${latest}` : ''}`;
  const lines = [];
  if (live.some(steeringMode)) {
    const seen = live.filter((n) => !unseen(n)).map((n) => `pixelriver play reply ${n.n} --session ${n.session} --status working --say "<what you will do>"`);
    const reply = seen.length ? `Acknowledge ${live.length === 1 ? 'it' : 'each'}: ${seen.join(', ')}.${latest ? '' : ' Keep listening with pixelriver play wait.'}` : 'Reply in chat because the playtest window closed.';
    return 'Read development requests in order. The latest pause or resume request governs work, including other fixes in this batch. Keep the player on their current build. ' + reply;
  }
  if (closed) {
    lines.push(`This session's window is closed (${closed}): the player sees no reply there, so send none for ${notes.length === 1 ? 'this note' : 'these notes'}.`);
    if (live.length && answered === live.length) lines.push(`Next: act on ${live.length === 1 ? 'the answer' : 'each answer'} and tell the user in chat what changed.`);
    else if (live.length) lines.push('Next: open each frame, find the cause (the seed, frame, state and events say where the player was; inject the nearest setup scenario and play it with pixelriver playtest script --preview), fix it, check it, and tell the user in chat what changed for each note (or your question, or why not).');
    lines.push('Nothing more comes from this session: do not wait on it again.');
    return lines.join('\n');
  }
  if (live.length && answered === live.length) {
    lines.push(`Next: act on ${live.length === 1 ? 'the answer' : 'each answer'} and reply on the note as before: pixelriver play reply ${one} --status working --say "<what you will do>", then --status fixed --say "<what changed>" when it is in.`);
  } else if (live.length) {
    lines.push(
      `Next: reply on each note now with what you will do (pixelriver play reply ${one} --status working --say "<plan, a few words>"; --item <k> answers one point). Then open each frame, find the cause (the seed, frame, state and events say where the player was; inject the nearest setup scenario and play it with pixelriver playtest script --preview), fix it, check it, and reply again: pixelriver play reply ${one} --status fixed --say "<what changed>" (also: question, wontfix with why).`,
      latest
        ? 'The player plays a kept version (Play latest): your fixes reach them in the next one, kept when a milestone closes or your playtests pass. Never reload or close the window for them.'
        : 'The player keeps playing their build and presses "Reload with fixes" when they want yours: never reload or close the window for them.',
    );
  }
  lines.push(latest ? 'Do not wait on this session: PixelRiver tells you of the next notes from Play latest as you work.' : 'Then run pixelriver play wait again (in the background in Claude Code) for the next notes.');
  return lines.join('\n');
}

// ------------------------------------------------------------------------------------------------ the Files tab

const KINDS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['texture', ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.svg', '.ktx2', '.basis', '.dds']],
  ['audio', ['.ogg', '.oga', '.mp3', '.wav', '.m4a', '.flac', '.opus', '.webm']],
  ['model', ['.glb', '.gltf', '.fbx', '.obj', '.vrm', '.bin']],
  ['font', ['.woff', '.woff2', '.ttf', '.otf', '.fnt']],
  ['data', ['.json', '.xml', '.atlas', '.csv', '.txt', '.tmx', '.tsx', '.ldtk']],
  ['video', ['.mp4']],
  ['code', ['.js', '.mjs', '.cjs', '.css', '.html', '.htm', '.wasm', '.map']],
];
export function fileKind(file: string) {
  const ext = path.extname(file).toLowerCase();
  return KINDS.find(([, exts]) => exts.includes(ext))?.[0] ?? 'other';
}
/** Never source files: dependencies and scratch anywhere; build outputs and the wiki at the project's top level. */
const SKIP_ANYWHERE = new Set(['node_modules', '.git', '.pixelriver']);
const SKIP_TOP = new Set(['dist', 'build', 'out', 'pixelriver']);

function walk(dir: string, { max, skip = new Set<string>(), skipTop = new Set<string>(), depth = 12 }: { max: number; skip?: Set<string>; skipTop?: Set<string>; depth?: number }, out: string[] = [], base = dir) {
  if (out.length >= max || depth < 0) return out;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (out.length >= max) break;
    if (e.isSymbolicLink()) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!skip.has(e.name) && !(dir === base && skipTop.has(e.name))) walk(full, { max, skip, skipTop, depth: depth - 1 }, out, base);
    } else if (e.isFile()) out.push(toPosix(path.relative(base, full)));
  }
  return out;
}

/** How PixelRiver made a file of a build, from its provenance record (fields as the record holds them). */
export type BuildFileMade = { provider: unknown; model: unknown; capability: unknown; prompt: string | null };
/** A file of a build as the Files tab lists it (buildFiles). */
export type BuildFile = { path: string; size: number; kind: string; source?: string; candidates?: number; made?: BuildFileMade };

/**
 * The files of a build for the Files tab: path, size, kind, the project file it came from (`public/<path>`, or the
 * source of a hashed bundle name such as assets/hero-B1x2c3d4.png: a file named hero.png in the project) and how PixelRiver
 * made it (provenance: provider, model, prompt). Code and the page itself are left out. `truncated`: the build holds
 * more files than the MAX_FILES that were read, so the list may lack some.
 */
export function buildFiles(root: string, buildDir: string): { files: BuildFile[]; truncated: boolean } {
  const walked = walk(buildDir, { max: MAX_FILES + 1 });
  const truncated = walked.length > MAX_FILES;
  const files = walked.slice(0, MAX_FILES).filter((f) => fileKind(f) !== 'code');
  const fold = (s: string) => (process.platform === 'win32' ? s.toLowerCase() : s);
  const byName = new Map<string, string[]>();
  for (const rel of walk(root, { max: 20000, skip: SKIP_ANYWHERE, skipTop: SKIP_TOP })) {
    const key = fold(path.posix.basename(rel));
    byName.set(key, [...(byName.get(key) ?? []), rel]);
  }
  const made = new Map<string, BuildFileMade>();
  try {
    for (const rec of readAllAssetMeta(root)) {
      if (typeof rec.asset !== 'string') continue;
      const prompts = promptFields(rec.request?.summary);
      const prompt = (prompts.find((p) => p.name === 'prompt') ?? prompts[0])?.text ?? null;
      made.set(fold(rec.asset), { provider: rec.provider ?? null, model: rec.model ?? null, capability: rec.capability ?? null, prompt: prompt ? String(prompt).slice(0, 600) : null });
    }
  } catch {
    // no provenance: files show without it
  }
  const listed = files.map((rel): BuildFile => {
    let size = 0;
    try {
      size = statSync(path.join(buildDir, rel)).size;
    } catch {
      // gone mid-walk
    }
    let source = existsSync(path.join(root, 'public', rel)) ? `public/${rel}` : null;
    let candidates = source ? 1 : 0;
    if (!source) {
      const unhashed = /^(.+)-[A-Za-z0-9_-]{8}(\.[A-Za-z0-9]+)$/.exec(path.posix.basename(rel));
      const hits = unhashed ? byName.get(fold(unhashed[1] + unhashed[2])) ?? [] : [];
      candidates = hits.length;
      source = hits[0] ?? null;
    }
    const how = (source && made.get(fold(source))) || made.get(fold(`dist/${rel}`)) || null;
    return { path: rel, size, kind: fileKind(rel), ...(source ? { source } : {}), ...(candidates > 1 ? { candidates } : {}), ...(how ? { made: how } : {}) };
  });
  return { files: listed, truncated };
}
