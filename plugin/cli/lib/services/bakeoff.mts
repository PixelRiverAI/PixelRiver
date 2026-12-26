// Bake-offs: several sources make one aspect of a game, the candidates are judged BLIND (shuffled into
// A, B, C…) by an agent judge, the human, or both, and the winner goes to `pixelriver/project.json aspects` plus a wiki
// decision page. Files live in `.pixelriver/bakeoffs/<aspect>/<stamp>/` (`current` names the live one).
//
// This module is the core: new, add, the review's orchestration, picks, records and `show`. The agent judges (a model
// call through the broker, or a FRESH host session; never the working agent) live in bakeoff-judges.mts. The owner
// picks in the game's Home page (../review-pick.mts): a review that waits for that pick is `pending` in bakeoff.json,
// and the pick is recorded here (`pickInHome`). Every read-modify-write of bakeoff.json, and every sweep, holds the
// bake-off's advisory lock (bakeoff-state.mts, with the leases and the sweep) for a few milliseconds; judging happens
// outside it.
import { randomBytes, randomInt } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { renameSync } from 'node:fs';
import path from 'node:path';
import { isoDateTime, localDate } from '../dates.mts';
import { parseFrontmatter, stringifyFrontmatter } from '../frontmatter.mts';
import { CliError } from '../output.mts';
import { PROJECT_FILE, readProject, updateProject } from '../project.mts';
import { grantedView } from '../machine-record.mts';
import { appendLog, buildIndexes, newPage, wikiRootFor } from '../wiki.mts';
import { AUDIO_KINDS, SESSION_TIMEOUT_MS, avg, bakeoffError, clean, defaultRunSession, inside, judgePlan, list, runAgentJudge } from './bakeoff-judges.mts';
import {
  LEASE_BEAT_MS, LEASE_STALE_MS, STAMP_RE, checkAspect, dropPacket, ensureOwnDir, holdLease, packetDir, refusePending, reservationsOf, reviewRunning, runnerLive,
  setReservations, sleepSync, sweepBakeoff, waitingPick, withBakeoffLock,
} from './bakeoff-state.mts';
import { findCapability, isWellFormedKind } from './cards.mts';
import { hostResolver } from './connect.mts';
import { credentialForProvider, readCredentials } from './credentials.mts';
import { USABLE_STATES, rowLicense } from './detect.mts';
import { moveWithFallback } from './fsutil.mts';
import { projectPaths, pixelriverHome } from './home.mts';
import { brokerHttp as realBrokerHttp, pathGuard } from './http.mts';
import { BAKEOFF_GENERATED_BY, whoDecided, writeAssetPage } from './asset-page.mts';
import { ensureScratch, writeJsonAtomic } from './ledger.mts';
import { pageFileType } from './pages.mts';
import { OWNER_DECIDED, goesUnasked, recordAspectPick } from './paid-words.mts';
import { licenseNote } from './suggest.mts';
import { audioKindOf } from '../aspect-names.mts';
import { unattendedReason } from '../unattended.mts';
import { errorCode, errorMessage, field, isRecord } from '../guards.mts';
import { aspectRecipe, pickRuns, winnerSource, writePickChoices } from './bakeoff-runs.mts';
import type { CandidateRun, PickRuns, RunMade } from './bakeoff-runs.mts';

type Env = Record<string, string | undefined>;
type Project = ReturnType<typeof readProject>;
/** A file a candidate or a target holds in the bake-off folder. */
export type FileRec = { path: string; from: string; bytes: number };
/** A candidate's evidence file: a close-up (bakeoff-closeups.mts attachCloseups) also names the model it shows. */
export type EvidenceRec = FileRec & { closeup?: true; model?: { path: string; bytes: number } | null };
export type TargetRec = { path: string; from: string; by: string | null; why?: string };
/**
 * A candidate. A hand candidate's `source` is a capability id; a recipe run's is `recipe:<id>@<revision>[/<preset>]
 * [+<step>=<variant>…]`, and it also has `run`, its link to the run and the takes it stands for (./bakeoff-runs.mts).
 */
export type Candidate = {
  label: string; source: unknown; provider: string; kind: string | null; files: FileRec[]; evidence: EvidenceRec[]; license: ReturnType<typeof rowLicense>;
  licenseNote: ReturnType<typeof licenseNote>; commercialClear: boolean; addedAt: string; run?: CandidateRun;
};
export type AgentVerdict = Awaited<ReturnType<typeof runAgentJudge>>;
/** A verdict some judge gave (not the one that records only failures). */
type Judged = Exclude<AgentVerdict, { judge: null }>;
type Settled = ReturnType<typeof settledOf>;
/**
 * A note the user left in the Home page on one candidate's picture or clip (pictureNotes): its blind letter and real
 * label, the picture in words ("the asset alone 2", "in the game 1", "clip 1"), its blind copy in the review's packet,
 * the candidate's file in the bake-off and where the agent added it from, and the user's words.
 */
export type PictureNote = { blind: string; label: string; picture: string; file: string; path: string; from: string; text: string };
export type PickEntry = { pick: string | null; label?: string; reason?: string; at?: string; via?: string; tie?: boolean; userWords?: string; notes?: PictureNote[] };
export type Reviewer = { requested: string; resolved: 'agent' | 'human' | 'both'; from: string; why: string };
type Reservation = { id?: unknown; at?: unknown; runner?: unknown; replaced?: boolean };
export type ReviewRecord = {
  id: string; at: string; status: string; blind?: { seed: number | null; labels: Record<string, string> }; reviewer: Reviewer;
  runner?: { pid?: unknown; startedAt?: unknown }; packet?: ReturnType<typeof buildPacket>; agent?: AgentVerdict; human?: PickEntry; decide?: PickEntry; deferred?: PickEntry;
  type?: string; basedOn?: string | null;
};
/**
 * A decision as bakeoff.json records it. `runs`, when a candidate is a recipe run: what the pick did to the runs (the
 * approvals and cancels it wrote once the decision was saved, the results that wait for the person, the next commands);
 * once it holds a choice, another pick is refused.
 */
export type Decision = {
  label: string; blind: string | null; source: unknown; mode: string; decidedBy: string; via: string; tie?: true; settled?: Settled; review: string | null; at: string;
  page: string | null; assetPage: string | null; warning?: string; runs?: PickRuns;
};
/**
 * The bake-off's bakeoff.json, as this module writes it. A read (readBakeoff) checks only that it is an object for the
 * aspect with candidates and reviews lists; the rest is this shape as written, not validated on read.
 */
export type BakeoffData = {
  aspect: string; brief: string; criteria: string[]; target: TargetRec | null; kind: string | null; candidates: Candidate[]; reviews: ReviewRecord[]; status: string; createdAt: string;
  closedPick?: { at: string; why?: string; fix?: string }; reservations?: Reservation[]; decision?: Decision; dropped?: { at: string; why: string; was: string; candidates: string[]; userWords?: string };
  /** The close-ups' settings and state (bakeoff-closeups.mts): read with a check. */
  closeups?: unknown;
};
/** A bake-off read from its folder. */
export type Live = { root: string; dir: string; rel: string; data: BakeoffData };
/** An agent verdict as `show` and a review's result give it (agentSummary). */
export type AgentSummary =
  | { judge: null; failures: AgentVerdict['failures']; estimate?: undefined; pick?: undefined; pickLabel?: undefined; tie?: undefined; rejudge?: undefined; ranking?: undefined; means?: undefined }
  | {
    judge: Judged['judge']; estimate: Judged['estimate']; pick: NonNullable<Judged['pick']>; pickLabel: string; tie: Judged['tie']; rejudge?: Judged['rejudge']; ranking: Judged['ranking'];
    means: Judged['means']; failures: Judged['failures'];
  };
/** What a review gives back: the decision (the agent reviewer), or the pick that waits for the user in the Home page. */
export type ReviewOutcome =
  | { aspect: string; bakeoff: string; reviewer: Reviewer; agent: AgentSummary; decision: Decision; review?: undefined; pending?: undefined; again?: undefined; place?: undefined; next?: undefined }
  | { aspect: string; bakeoff: string; reviewer: Reviewer; agent?: AgentSummary; review: string; pending: true; again?: true; place: string; next: string; decision?: undefined };
/** A candidate added (addCandidate): the record, whether it replaced one, the count, and what could not be cleaned up. */
type Added = { candidate: Candidate; replaced: boolean; count: number; rel: string; closedPick?: boolean; warning?: string };

export {
  AUDIO_KINDS, MAX_JUDGE_BODY_BYTES, SESSION_TIMEOUT_MS, TIE_MARGIN, combineRuns, defaultRunSession, judgeInstructions, judgePlan, parseSessionOutput,
  parseVerdictText, pickListedModel, renderTemplate, sessionArgs, sessionEnv, thirdOrder,
} from './bakeoff-judges.mts';
export { audioKindOf } from '../aspect-names.mts';
export { unattendedReason } from '../unattended.mts';
export { splitPair } from '../turns.mts';
export {
  LEASE_BEAT_MS, LEASE_STALE_MS, LOCK_STALE_MS, LOCK_WAIT_MS, checkAspect, ownDir, packetDir, reviewRunning, runnerLive, waitingPick, withBakeoffLock,
} from './bakeoff-state.mts';

export const DEFAULT_CRITERIA = Object.freeze(['matches the art direction', 'reads clearly in play', 'fits the target image']);
/** The default criteria of an audio bake-off (an audio kind, or a sound as the target). */
export const AUDIO_CRITERIA = Object.freeze(['matches the audio direction', 'sounds clean and fits in play', 'fits the target sound']);
export const REVIEWERS: readonly unknown[] = Object.freeze(['auto', 'agent', 'human', 'both']);
export const MAX_REASON = 1000;
/** The most notes on pictures one pick sent from the Home page carries, and the most characters of one. */
export const MAX_PICK_NOTES = 24;
export const MAX_PICK_NOTE = 2000;

/** Lowercase only, so a label can never look like a blind label (A, B, …). */
const LABEL_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const BLIND = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const MAX_FILES = 32;
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const MAX_TEXT = 2000;
const MAX_CRITERIA = 10;
const MAX_DIRECTION = 4000;

const fail = bakeoffError;
const usageErr = (message: string) => fail(message, 'bakeoff-usage', undefined, 2);
const posix = (p: string) => p.split(path.sep).join('/');
const safeExt = (p: unknown) => (/^\.[a-z0-9]{1,10}$/.test(path.extname(String(p)).toLowerCase()) ? path.extname(String(p)).toLowerCase() : '');

// ------------------------------------------------------------------------------------------ storage

/** The project root (resolved), or `not-a-project` when `projectRoot` holds no pixelriver/project.json (or is not a path). */
export function requireProject(projectRoot: unknown) {
  if (typeof projectRoot !== 'string' || !existsSync(path.join(projectRoot, PROJECT_FILE))) {
    throw fail('this is not a PixelRiver project (no pixelriver/project.json)', 'not-a-project', 'run it inside the game project (pixelriver init creates pixelriver/project.json)');
  }
  return path.resolve(projectRoot);
}

function readProjectStrict(root: string) {
  try {
    return readProject(root);
  } catch {
    throw fail('pixelriver/project.json is not valid JSON', 'project-invalid', 'fix it by hand or restore it from git');
  }
}
const readProjectSafe = (root: string) => {
  try {
    return readProject(root);
  } catch {
    return {};
  }
};

const aspectDir = (root: string, aspect: string) => (checkAspect(aspect), path.join(projectPaths(root).bakeoffsDir, aspect));

/**
 * Read the live bake-off of an aspect and say why when it cannot: `{ b }` (`b = { root, dir, rel, data }`),
 * `{ gone }` (no current pointer or no bakeoff.json: there is none) or `{ error }` (a read or parse failure that may be
 * transient, e.g. EBUSY/EPERM while another process renames the file on Windows).
 */
function readBakeoff(projectRoot: string, aspect: string): { b?: Live; gone?: boolean; error?: string; text?: string } {
  const root = path.resolve(projectRoot);
  const base = aspectDir(root, aspect);
  const read = (file: string) => {
    try {
      return { text: readFileSync(file, 'utf8') };
    } catch (err) {
      return errorCode(err) === 'ENOENT' ? { gone: true } : { error: String(errorCode(err) ?? 'read-error') };
    }
  };
  const pointer = read(path.join(base, 'current'));
  if (!pointer.text && pointer.text !== '') return pointer;
  const stamp = pointer.text.trim();
  if (!STAMP_RE.test(stamp)) return { error: 'bad-pointer' };
  const dir = path.join(base, stamp);
  const file = read(path.join(dir, 'bakeoff.json'));
  if (file.text === undefined) return file;
  // parsed JSON: the test below proves an object for this aspect holding candidates and reviews lists, not their elements
  let data: unknown;
  try {
    data = JSON.parse(file.text);
  } catch {
    return { error: 'parse-error' };
  }
  if (!isRecord(data) || data.aspect !== aspect || !Array.isArray(data.candidates) || !Array.isArray(data.reviews)) return { error: 'invalid' };
  return { b: { root, dir, rel: posix(path.relative(root, dir)), data } as Live }; // as Live: the test above, not the lists' elements nor the other fields (BakeoffData)
}

/** The live bake-off of an aspect: `{ root, dir, rel, data }`, or null when there is none (or it does not parse). */
export function currentBakeoff(projectRoot: string, aspect: string) {
  return readBakeoff(projectRoot, aspect).b ?? null;
}

const notFound = (aspect: string) => fail(`no bake-off for "${aspect}"`, 'bakeoff-not-found', `start one: pixelriver bakeoff new ${aspect} --brief "<what is needed>"`);

/** The live bake-off, read now: a transient read failure is tried again briefly; a lasting one is `bakeoff-read-failed`. */
function readNow(root: string, aspect: string) {
  let r = readBakeoff(root, aspect);
  for (const ms of [20, 40, 80]) {
    if (!r.error) break;
    sleepSync(ms);
    r = readBakeoff(root, aspect);
  }
  if (r.error) throw fail(`bakeoff.json of "${aspect}" could not be read (${r.error})`, 'bakeoff-read-failed', `check that no other program holds it, then run the command again (pixelriver bakeoff show ${aspect})`);
  if (!r.b) throw notFound(aspect);
  return r.b;
}

/**
 * Run `fn(b)` (synchronous) on the live bake-off while holding its lock, with `b` read under the lock, so nothing can
 * change between that read and `fn`'s writes. When `current` moves to another bake-off meanwhile, that one is used.
 */
function lockCurrent<T>(root: string, aspect: string, fn: (b: Live) => T) {
  for (let i = 0; ; i++) {
    const seen = readNow(root, aspect);
    const out = withBakeoffLock(seen.dir, () => {
      const b = readNow(root, aspect);
      return b.dir === seen.dir ? { value: fn(b) } : null;
    });
    if (out) return out.value;
    if (i >= 2) throw fail(`the bake-off for "${aspect}" keeps changing`, 'bakeoff-locked', 'another pixelriver bakeoff command is writing this bake-off right now; retry in a moment');
  }
}

/**
 * Write a bake-off's bakeoff.json (atomically, holding its lock), then, with `home`, sweep: remove the packet of every
 * review that no longer needs one and the lease of every run that stopped (see `sweepBakeoff`). A caller that read `b`
 * before writing holds the lock around both (the lock is re-entrant within a process).
 */
export function saveBakeoff(b: Live, home: string | null | undefined) {
  withBakeoffLock(b.dir, () => {
    writeJsonAtomic(path.join(b.dir, 'bakeoff.json'), b.data);
    if (home) sweepBakeoff(b);
  });
}
const save = saveBakeoff;

/**
 * Reads a project file the way the broker does (inside the project by real path, never the PixelRiver home; a relative
 * path from `cwd`): returns `(file) => { real, bytes, from }`.
 */
export function fileReader(root: string, home: string, env: Env, cwd = root) {
  const guard = pathGuard({ projectRoot: root, home, env });
  return (file: unknown) => {
    let real;
    try {
      real = guard.read(path.resolve(cwd, String(file)));
    } catch (err) {
      if (!(err instanceof CliError)) throw err;
      const message = err.message.replace(/pixelriver http/g, 'pixelriver bakeoff');
      throw new CliError(message, err.code, { ...err.details, error: { ...err.details?.error, message } });
    }
    const st = statSync(real);
    if (!st.isFile()) throw fail(`${clean(file, 120)} is not a file`, 'bakeoff-not-a-file', 'pass files, not folders');
    if (st.size > MAX_FILE_BYTES) throw fail(`${clean(file, 120)} is larger than ${MAX_FILE_BYTES / 1024 ** 2} MB`, 'bakeoff-file-too-large', 'pass a smaller file (or a screenshot of it in the game)');
    return { real, bytes: st.size, from: posix(path.relative(guard.rootReal ?? root, real)) };
  };
}

function criteriaList(criteria: unknown) {
  const raw = Array.isArray(criteria) ? criteria : typeof criteria === 'string' ? criteria.split(';') : [];
  const out = [...new Set(raw.map((c) => clean(c, 200)).filter(Boolean))];
  if (out.length > MAX_CRITERIA) throw usageErr(`at most ${MAX_CRITERIA} criteria (separate them with ";")`);
  return out;
}

/**
 * Aspects judged against the title frame: the title screen, the logo, menus and menu controls. HUD and UI icons belong to play. `splash` and
 * `cover` count only as the whole aspect or as `splash-screen` / `cover-art` (a `water-splash` or `ground-cover` is
 * gameplay art).
 */
const TITLE_ASPECT_RE = /(?:^|-)(?:title|logo|logos|menu|menus|button|buttons|font|fonts|wordmark|banner|splash-screens?|cover-art)(?:-|$)|^(?:splash|cover)$/;
/** Frames that show a title, logo or menu screen (by the stem, any case, `-` or `_`): never a gameplay aspect's target. */
const TITLE_FRAME_RE = /^(?:title|logo|logos|wordmark|menu|menus|main-menu|start-menu|title-menu|splash|splash-screen|cover|cover-art)(?:[.-]|$)/;

/**
 * The wiki's target frame for an aspect (`art/targets/`), by family name (`<stem>.*`, then `<stem>-*`, alphabetical, so
 * `core-gameplay-desktop` before `-landscape` before `-portrait`; any case, `_` read as `-`, so `Title.png` and
 * `title_screen.png` are title frames):
 *   - title, logo and UI aspects (`TITLE_ASPECT_RE`): `title`, else another title-like frame (logo, menu, main-menu,
 *     splash…), else `core-gameplay`, else `gameplay`, else the first frame;
 *   - every other aspect: `core-gameplay`, else `gameplay`, else the first frame that is not title-like; never a title,
 *     logo or menu frame (a gameplay asset judged against the title screen is judged against the wrong bar), so with only
 *     such frames there is no target.
 * Returns `{ file, why }` or null.
 */
export function wikiTarget(root: string, aspect: string = '') {
  const dir = path.join(wikiRootFor(root, readProjectSafe(root)), 'art', 'targets');
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => pageFileType(n)?.raster).sort();
  } catch {
    return null;
  }
  const norm = (n: string) => n.toLowerCase().replace(/_/g, '-');
  const family = (stem: string) => names.find((n) => norm(n).startsWith(`${stem}.`)) ?? names.find((n) => norm(n).startsWith(`${stem}-`));
  const isTitleFrame = (n: string) => TITLE_FRAME_RE.test(norm(n));
  const key = norm(aspect);
  // A HUD button still lives in play. A menu icon belongs to its own screen.
  const hud = /(?:^|-)(?:hud|reticle|crosshair|minimap|health-bar|ammo|cooldown|gameplay)(?:-|$)/.test(key);
  const title = !hud && TITLE_ASPECT_RE.test(key);
  const screen = /(?:^|-)(pause|settings|inventory|shop|victory|gameover|game-over|upgrade|menu)(?:-|$)/.exec(key)?.[1];
  const matched = hud || (!title && /(?:^|-)ui(?:-|$)/.test(key) && !screen) ? 'hud' : screen;
  const exact = matched && family(matched);
  if (exact) return { file: path.join(dir, exact), why: 'the matching ' + matched + ' screen' };
  if (title && !family('title')) {
    const like = names.find(isTitleFrame);
    if (like) return { file: path.join(dir, like), why: 'a title, logo or UI aspect: no title frame in art/targets/, so the title-like frame (a logo, menu or splash screen)' };
  }
  const order = title ? ['title', 'core-gameplay', 'gameplay'] : ['core-gameplay', 'gameplay'];
  for (const [i, stem] of order.entries()) {
    const found = family(stem);
    if (!found) continue;
    const why = i === 0 ? `${title ? 'a title, logo or UI aspect' : 'a gameplay aspect'}: the ${stem} frame` : `no ${order.slice(0, i).join(' or ')} frame in art/targets/, so the ${stem} frame`;
    return { file: path.join(dir, found), why };
  }
  const rest = title ? names[0] : names.find((n) => !isTitleFrame(n) && !/^(?:hud|pause|settings|inventory|shop|victory|game-?over|upgrade)(?:[.-]|$)/.test(norm(n)));
  if (!rest) return null;
  return { file: path.join(dir, rest), why: `no ${order.join(' or ')} frame in art/targets/, so ${title ? 'the first frame there' : 'the first frame there that is not a title frame'}` };
}

// ---------------------------------------------------------------------------------------------- new

/**
 * Start a bake-off: `.pixelriver/bakeoffs/<aspect>/<stamp>/bakeoff.json` = `{ aspect, brief, criteria, target, kind,
 * candidates: [], reviews: [], status: 'open', createdAt }` and the `current` pointer. The target is copied in
 * (`--target`: an image, or for an audio kind a sound to match; else the wiki's target frame for a visual aspect).
 * Audio (an audio kind, or a sound target) gets the audio default criteria. Without a target, the defaults leave out
 * the "fits the target" criterion. With no `kind`, an aspect named like audio (`jump-sfx`, `menu-music`, `music`,
 * `voice`, `jingle`: `audioKindOf`) gets that audio kind (`kindFrom: 'aspect'`), so its criteria are about sound and no
 * image frame is its target; an image --target keeps it visual.
 * A pick of the replaced bake-off that still waits in the Home page is closed (`closedPick`: nobody is left picking
 * in a bake-off that is no longer current); the new bake-off's `closedPick: { at }` tells the page so until a pick
 * waits again.
 */
export function newBakeoff({ projectRoot, aspect, brief, criteria = [], target, kind: flagKind, home, env = process.env, cwd, now = new Date() }: { projectRoot: string; aspect: string; brief: unknown; criteria?: unknown; target?: unknown; kind?: string | null; home?: string | null; env?: Env; cwd?: string; now?: Date }): { dir: string; rel: string; data: BakeoffData; replaced: string | null; closedPick: boolean; kindFrom: 'flag' | 'aspect' | null } {
  const root = requireProject(projectRoot);
  checkAspect(aspect);
  const text = clean(brief);
  if (!text) throw usageErr('a bake-off needs --brief "<what is needed>"');
  const given = criteriaList(criteria);
  if (flagKind !== undefined && flagKind !== null && !isWellFormedKind(flagKind)) throw usageErr('--kind is a capability kind such as image-gen or sfx-gen');
  const homeDir = home ?? pixelriverHome(env);
  const read = fileReader(root, homeDir, env, cwd);
  const hasTarget = target !== undefined && target !== null && target !== '';
  const targetFile = hasTarget ? read(target) : null;
  let kind: string | null = flagKind ?? null;
  let kindFrom: 'flag' | 'aspect' | null = kind ? 'flag' : null;
  if (!kind && audioKindOf(aspect) && pageFileType(targetFile?.real ?? '')?.media !== 'image') [kind, kindFrom] = [audioKindOf(aspect), 'aspect'];
  const audioKind = (AUDIO_KINDS as readonly unknown[]).includes(kind);
  let source = null;
  let by = null;
  let why = null;
  let audio = audioKind;
  if (hasTarget) {
    source = targetFile!; // hasTarget: targetFile is read(target)
    by = 'flag';
    const media = pageFileType(source.real)?.media;
    if (audioKind && media !== 'audio') throw usageErr(`--target of a ${kind} bake-off is a sound (WAV, MP3 or OGG) to match`);
    if (!audioKind && media !== 'image' && (kind || media !== 'audio')) throw usageErr(`--target is an image (PNG, JPEG, WebP, GIF or SVG)${kind ? '' : ', or a sound (WAV, MP3 or OGG) for an audio bake-off'}`);
    audio ||= media === 'audio';
  } else if (!audioKind) {
    const found = wikiTarget(root, aspect);
    if (found) [source, by, why] = [read(found.file), 'wiki', found.why];
  }
  ensureScratch(root);
  const base = aspectDir(root, aspect);
  mkdirSync(base, { recursive: true });
  const first = isoDateTime(now).slice(0, 19).replace(/:/g, '-');
  let stamp = first;
  // the folder is taken by creating it, so two `new`s in the same second each get their own
  for (let n = 2; ; n++) {
    try {
      mkdirSync(path.join(base, stamp));
      break;
    } catch (err) {
      if (errorCode(err) !== 'EEXIST' || n > 999) throw err;
      stamp = `${first}-${n}`;
    }
  }
  const dir = path.join(base, stamp);
  let targetRec = null;
  if (source) {
    targetRec = { path: `target${safeExt(source.real)}`, from: source.from, by, ...(why ? { why } : {}) };
    copyFileSync(source.real, path.join(dir, targetRec.path));
  }
  const data: BakeoffData = {
    aspect,
    brief: text,
    criteria: given.length ? given : (audio ? AUDIO_CRITERIA : DEFAULT_CRITERIA).filter((c) => targetRec || !c.startsWith('fits the target')),
    target: targetRec,
    kind: kind ?? null,
    candidates: [],
    reviews: [],
    status: 'open',
    createdAt: isoDateTime(now),
  };
  writeJsonAtomic(path.join(dir, 'bakeoff.json'), data);
  let previous = currentBakeoff(root, aspect);
  let closedPick = false;
  const point = () => writeFileSync(path.join(base, 'current'), `${stamp}\n`);
  try {
    // under the old bake-off's lock: a command that checked "still current" under that lock is never switched mid-write.
    // A pick the old bake-off still waits for is closed first (the review replaced), so neither the user nor
    // `pixelriver bakeoff wait` is left with a pick in a bake-off that is no longer current.
    if (previous) {
      // previous! below: the if above, and this runs synchronously under the lock; it is replaced only by a fresh read found
      withBakeoffLock(previous.dir, () => {
        const fresh = currentBakeoff(root, aspect);
        if (fresh?.dir === previous!.dir) previous = fresh; // read under its lock
        const waiting = previous!.data.reviews.filter((r) => r.status === 'pending');
        for (const r of waiting) r.status = 'replaced';
        if (waiting.length) {
          closedPick = true;
          if (previous!.data.status === 'reviewing') previous!.data.status = 'open';
          save(previous!, homeDir);
          data.closedPick = { at: isoDateTime(now) };
          writeJsonAtomic(path.join(dir, 'bakeoff.json'), data);
        }
        point();
      });
    } else point();
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
  return { dir, rel: posix(path.relative(root, dir)), data, replaced: previous && !['decided', 'dropped'].includes(previous.data.status) ? previous.rel : null, closedPick, kindFrom };
}

// ---------------------------------------------------------------------------------------------- add

function planFor(root: string, home: string, providerId: string) {
  try {
    const meta = readCredentials(home)[credentialForProvider(root, providerId)];
    return typeof meta?.plan === 'string' && meta.plan ? meta.plan : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Add (or, for a label already there, replace) a candidate. `source` is a capability id (`agent.*` for the agent's
 * own work) found on a loaded card; `files` and `evidence` (in-game screenshots) must lie inside the project and are
 * copied into the bake-off dir. The candidate carries its license note for the user's plan (flagged, never excluded).
 * A pick that waits for the user in the Home page was made over the old candidates: it is closed (`closedPick`; the
 * bake-off's `closedPick: { at }` tells the page so until a pick waits again), and the next review asks again. The files are copied to a staging folder first and moved into place under the lock: renamed,
 * or, when Windows refuses the rename (EPERM/EACCES/EBUSY: a watched `.pixelriver` folder), copied with each size checked
 * and the staging folder removed; a staging folder that cannot be removed is named in `warning`. A label added again
 * is replaced new-first: the new files move into a folder of their own (`candidates/<label>.<hex>` while the old one
 * holds `candidates/<label>`), bakeoff.json is saved naming them, and only then is the old folder removed (one that
 * cannot be removed is named in `warning`), so a failed move never loses the old candidate. `rename` and `remove` (of
 * the staging, leftover and replaced folders) are injectable (tests).
 * With `run` (a recipe run as the candidate, in place of `source` and `files`: ./bakeoff-runs.mts addRunCandidate), the
 * run is checked against the bake-off as read and gives the files, source, provider, kind and licence, and its link;
 * under the lock, a run another label of this bake-off holds is refused.
 */
export function addCandidate({ projectRoot, aspect, label, source, files = [], evidence = [], run, cards, home, env = process.env, cwd, now = new Date(), rename, remove = rmSync }: { projectRoot: string; aspect: string; label: unknown; source: unknown; files?: unknown; evidence?: unknown; run?: (data: BakeoffData, label: string) => RunMade; cards: Parameters<typeof findCapability>[0]; home?: string | null; env?: Env; cwd?: string; now?: Date; rename?: typeof renameSync; remove?: typeof rmSync }) {
  const root = requireProject(projectRoot);
  const seen = readNow(root, aspect);
  const decided = () => fail(`the bake-off for "${aspect}" is already decided`, 'bakeoff-decided', `start a new one: pixelriver bakeoff new ${aspect} --brief "<what is needed>"`);
  if (seen.data.status === 'decided') throw decided();
  if (typeof label !== 'string' || !LABEL_RE.test(label)) throw usageErr('--label is lowercase letters, digits and dashes (up to 32 characters), for example openai or code');
  if (run && ((typeof source === 'string' && source) || list(files).length)) throw usageErr('--run takes the place of --source and --files: give one or the other');
  // where the candidate comes from: a recipe run (what it gave), or the capability on a card that `source` names
  let origin: { made: RunMade } | { found: NonNullable<ReturnType<typeof findCapability>> };
  if (run) origin = { made: run(seen.data, label) };
  else {
    const found = typeof source === 'string' && source ? findCapability(cards, source) : null;
    if (!found) throw fail(`no provider card has the capability "${clean(source, 80)}"`, 'bakeoff-unknown-source', 'pixelriver services suggest --need <kind> lists the sources (agent.* is your own code-made work)');
    origin = { found };
  }
  const [fileList, evList] = [list(files), list(evidence)];
  if (!('made' in origin) && fileList.length === 0) throw usageErr('a candidate needs --files <paths…> (or --run <run>: a recipe run)');
  if (('made' in origin ? origin.made.files.length : fileList.length) + evList.length > MAX_FILES) throw usageErr(`at most ${MAX_FILES} files and screenshots per candidate`);
  const homeDir = home ?? pixelriverHome(env);
  const read = fileReader(root, homeDir, env, cwd);
  const [picked, shots] = ['made' in origin ? origin.made.files : fileList.map(read), evList.map(read)];
  const cands = ensureOwnDir(seen.dir, 'candidates');
  const stage = path.join(cands, `.add-${label}-${randomBytes(4).toString('hex')}`); // a label never starts with "."
  // widened from null: both are set inside the locked callback below
  let moved = null as ReturnType<typeof moveWithFallback> | null;
  let out: Added;
  let oldLeft = null as { rel: string; code: string } | null; // a replaced candidate's folder that could not be removed
  try {
    const copy = (items: Array<ReturnType<typeof read>>, sub: string) =>
      items.map((f, i) => {
        const name = `${i + 1}${safeExt(f.real)}`;
        mkdirSync(path.join(stage, sub), { recursive: true });
        copyFileSync(f.real, path.join(stage, sub, name));
        return { sub, name, from: f.from, bytes: f.bytes };
      });
    mkdirSync(stage);
    const copied = { files: copy(picked, 'files'), evidence: copy(shots, 'evidence') };
    // a hand candidate's licence is its card's for the credential's plan; a run's comes with what the run gave
    const license = 'made' in origin ? origin.made.license : rowLicense(origin.found.capability, planFor(root, homeDir, origin.found.provider.id));
    out = withBakeoffLock(seen.dir, () => {
      const b = readNow(root, aspect);
      if (b.dir !== seen.dir) throw fail(`a new bake-off for "${aspect}" was started while the candidate was copied`, 'bakeoff-changed', 'add the candidate again (pixelriver bakeoff add)');
      if (b.data.status === 'decided') throw decided();
      if ('made' in origin) {
        const runId = origin.made.run.id;
        const holder = b.data.candidates.find((c) => c.run?.id === runId && c.label !== label);
        if (holder) throw fail(`run ${runId} is a candidate already (${holder.label} in this bake-off)`, 'bakeoff-run-taken', `pixelriver bakeoff show ${aspect} names it; a run stands for one candidate`);
      }
      const index = b.data.candidates.findIndex((c) => c.label === label);
      if (index < 0 && b.data.candidates.length >= BLIND.length) throw usageErr(`at most ${BLIND.length} candidates`);
      const waiting = waitingPick(b);
      // A label again replaces it: the new files move in FIRST, into a folder of their own, and the old folder goes only
      // after bakeoff.json names the new one, so a move that fails (any error, also a failed copy fallback) never loses
      // the old candidate. The plain candidates/<label> folder is used when no candidate keeps its files there, else
      // candidates/<label>.<hex> (a label has no ".", so it never collides with another label or a staging folder).
      const oldFolder = index >= 0 ? candidateFolder(b.data.candidates[index]) : null;
      let folder = oldFolder === label ? `${label}.${randomBytes(4).toString('hex')}` : label;
      if (folder === label) {
        try {
          remove(path.join(cands, label), { recursive: true, force: true }); // left over (no record names it) or a link: removed, never followed
        } catch {
          folder = `${label}.${randomBytes(4).toString('hex')}`; // a leftover something holds: go around it
        }
      }
      moved = moveWithFallback(stage, path.join(cands, folder), { ...(rename ? { rename } : {}), remove });
      const place = (items: ReturnType<typeof copy>) => items.map(({ sub, name, from, bytes }) => ({ path: posix(path.join('candidates', folder, sub, name)), from, bytes }));
      const candidate: Candidate = 'made' in origin
        ? { label, source: origin.made.source, provider: origin.made.provider, kind: origin.made.kind, files: place(copied.files), evidence: place(copied.evidence), license, licenseNote: origin.made.licenseNote, commercialClear: origin.made.commercialClear, addedAt: isoDateTime(now), run: origin.made.run }
        : {
          label,
          source,
          provider: origin.found.provider.id,
          kind: typeof origin.found.capability.kind === 'string' ? origin.found.capability.kind : null,
          files: place(copied.files),
          evidence: place(copied.evidence),
          license,
          licenseNote: licenseNote(license),
          commercialClear: license.commercial === true,
          addedAt: isoDateTime(now),
        };
      try {
        if (index >= 0) b.data.candidates[index] = candidate;
        else b.data.candidates.push(candidate);
        for (const r of b.data.reviews) if (r.status === 'pending' || r.status === 'judging') r.status = 'replaced';
        for (const r of reservationsOf(b)) r.replaced = true; // a packet being built now holds the old candidates
        b.data.status = 'open';
        if (waiting) b.data.closedPick = { at: isoDateTime(now) };
        save(b, homeDir);
      } catch (err) {
        // bakeoff.json still names the old candidate (and its folder): drop the new files, keep the old ones
        try {
          remove(path.join(cands, folder), { recursive: true, force: true });
        } catch {
          // a leftover new folder is clutter only
        }
        throw err;
      }
      if (oldFolder && oldFolder !== folder) {
        try {
          remove(path.join(cands, oldFolder), { recursive: true, force: true });
        } catch (err) {
          oldLeft = { rel: posix(path.relative(root, path.join(cands, oldFolder))), code: String(errorCode(err) ?? 'error') };
        }
      }
      return { candidate, replaced: index >= 0, count: b.data.candidates.length, rel: b.rel, ...(waiting ? { closedPick: true } : {}) };
    });
  } finally {
    try {
      remove(stage, { recursive: true, force: true });
    } catch {
      // a leftover staging folder is clutter only (named in the warning below when the copy fallback left it)
    }
  }
  const warnings = [];
  if (moved?.copied && existsSync(stage)) {
    warnings.push(`the candidate's files were copied into place (renaming the staging folder was refused: ${moved.renameError}), but the staging folder could not be removed (${moved.removeError ?? 'still there'}): delete ${posix(path.relative(root, stage))} when nothing holds it (a watcher on .pixelriver)`);
  }
  if (oldLeft) warnings.push(`the replaced candidate's old folder could not be removed (${oldLeft.code}): delete ${oldLeft.rel} when nothing holds it (bakeoff.json no longer names it)`);
  if (warnings.length) out.warning = warnings.join('; ');
  return out;
}

/** The folder under candidates/ that holds a candidate's files (`<label>` or `<label>.<hex>`), or null when its record names none. */
function candidateFolder(c: Candidate | null | undefined) {
  const parts = String([...(c?.files ?? []), ...(c?.evidence ?? [])][0]?.path ?? '').split('/');
  return parts.length >= 3 && parts[0] === 'candidates' && /^[a-z0-9][a-z0-9-]{0,31}(?:\.[0-9a-f]{8})?$/.test(parts[1]) ? parts[1] : null;
}

// ------------------------------------------------------------------------------------------ helpers

/** A seeded random in [0, 1) (mulberry32), so a blind shuffle can be replayed. */
export function seededRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The candidates shuffled into blind labels: `{ A: <label>, B: <label>, … }`. */
export function blindLabels(labels: string[], rng: () => number) {
  const order = [...labels];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return Object.fromEntries(order.map((l, i) => [BLIND[i], l]));
}

const usable = (rows: unknown) => (Array.isArray(rows) ? rows : []).filter((r) => isRecord(r) && USABLE_STATES.includes(r.state));
/**
 * The bake-off's kind: `--kind`, else the candidates' one kind. Candidates of several audio kinds (a procedural sound
 * and a music model) are still audio, so they get the first one: only an audio judge or the user may listen.
 */
function bakeoffKind(data: BakeoffData) {
  if (data.kind) return data.kind;
  const kinds = [...new Set(data.candidates.map((c) => c.kind))];
  return kinds.length === 1 || (kinds.length > 1 && kinds.every((k) => (AUDIO_KINDS as readonly unknown[]).includes(k))) ? kinds[0] : null;
}

/**
 * The bake-off settings in pixelriver/project.json as a review reads them: `sourcing` is an object (or absent), and
 * `sourcing.reviewer` is absent, null or one of REVIEWERS. Anything else (a typo such as "agnet" or "Agent", a hand
 * edit, a whole `sourcing={…}` object set at once) is an error that names the key, never a silent default: a typo that
 * quietly meant `both` would ask the user to pick in a hands-off run.
 */
export function checkSourcing(project: Project | null | undefined) {
  const s = project?.sourcing;
  if (s === undefined || s === null) return;
  if (!isRecord(s)) {
    throw fail(`pixelriver/project.json sourcing is ${clean(JSON.stringify(s), 60)}, not an object, so the bake-off settings cannot be read`, 'project-invalid', 'pixelriver project set sourcing.reviewer=agent (dotted keys keep sourcing an object), or fix pixelriver/project.json by hand');
  }
  const v = s.reviewer;
  if (v === undefined || v === null || REVIEWERS.includes(v)) return;
  throw fail(`pixelriver/project.json sourcing.reviewer is ${clean(JSON.stringify(v), 60)}: it must be one of ${REVIEWERS.join(', ')}`, 'project-invalid', `pixelriver project set sourcing.reviewer=<${REVIEWERS.join('|')}> (or sourcing.reviewer=null to clear it)`);
}

/**
 * Who reviews: `--reviewer` ?? `project.json sourcing.reviewer` ?? `both` (`auto` counts as unset). Audio kinds left
 * unset go to `human` unless an `audio-understanding` row is usable. Unattended (no human present), `both` and
 * `human` become `agent`. The agent reviewer never asks the user to pick (see `tieBreakFrom`).
 */
export function resolveReviewer({ requested, project, kind, rows, env = process.env }: { requested?: string; project?: Project | null; kind: string | null; rows: unknown; env?: Env }): { requested: string; resolved: 'agent' | 'human' | 'both'; from: string; why: string } {
  const set = (v: unknown): v is 'agent' | 'human' | 'both' => REVIEWERS.includes(v) && v !== 'auto';
  let value = set(requested) ? requested : undefined;
  let from = value ? '--reviewer' : null;
  if (!value && set(project?.sourcing?.reviewer)) [value, from] = [project.sourcing.reviewer, 'project.json sourcing.reviewer'];
  let why;
  if (!value) {
    from = 'default';
    if ((AUDIO_KINDS as readonly unknown[]).includes(kind) && !usable(rows).some((r) => r.kind === 'audio-understanding')) {
      [value, why] = ['human', `${kind} is audio and no audio-understanding service is ready, so a person listens`];
    } else {
      [value, why] = ['both', 'default: the agent judge reviews first, then the user decides'];
    }
  } else {
    why = `set by ${from}`;
  }
  const away = unattendedReason(env);
  if (value !== 'agent' && away) [value, why] = ['agent', `${why}; unattended run (${away}), so no human is present`];
  return { requested: requested ?? 'auto', resolved: value, from: from!, why }; // from!: set with value above, or 'default' when value was not
}

/**
 * Where the agent reviewer's tie-break comes from, in words. The agent reviewer (`reviewer.resolved` agent: from
 * --reviewer, project.json sourcing.reviewer, or an unattended run) means the user never picks anything: a tie the
 * re-judge did not settle is always decided by the higher mean (among the candidates some run ranked first, the higher
 * mean over all runs), recorded as a tie, and the user is never asked (nor for audio that no judge can hear:
 * `bakeoff-no-judge`). The other reviewers' reviews always end with the user's pick in the Home page, tie or not.
 * @returns the unattended run, or the agent reviewer and where it was set
 */
export function tieBreakFrom({ env = process.env, reviewer = null }: { env?: Env; reviewer?: { from?: string } | null }): string {
  const away = unattendedReason(env);
  if (away) return `unattended run (${away})`;
  return `the agent reviewer, set by ${reviewer?.from ?? 'the caller'}`;
}

/**
 * How a judged decision was reached when the first two runs tied (null when they did not): `{ by: 're-judge', order,
 * judge? }` when the third run separated them, else `{ by: 'higher-mean', rejudge, from, among }`: the agent
 * reviewer's tie-break (`rejudge` is the re-judge's outcome, `tie` or `failed`; `from` is `tieBreakFrom`; `among` the
 * blind labels some run ranked first).
 */
function settledOf(verdict: Judged, from: string) {
  if (verdict.tie) return { by: 'higher-mean', rejudge: verdict.rejudge?.outcome ?? 'none', from, among: verdict.firsts ?? [verdict.pick] };
  return verdict.rejudge ? { by: 're-judge', order: verdict.rejudge.order, ...(verdict.rejudge.by ? { judge: verdict.rejudge.by } : {}) } : null;
}

// ------------------------------------------------------------------------------------------ review

/**
 * Copy the candidates into the review's own packet folder under their blind names (target, `A/file-1.png`, …). Runs
 * outside the lock (copies can be large) under the review's reservation; `onCopy` runs after each file (the lease
 * heartbeat, since a long synchronous copy would starve the timer). A linked `blind/` is refused.
 */
function buildPacket(b: Live, review: { id: string }, labels: Record<string, string>, onCopy = () => {}) {
  const dir = path.join(ensureOwnDir(b.dir, 'blind'), review.id);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  const put = (fromRel: string, toRel: string) => {
    const from = path.join(b.dir, fromRel);
    if (!inside(from, b.dir)) throw fail('a bake-off file is missing or outside its folder', 'bakeoff-files-missing', 'add the candidate again (pixelriver bakeoff add)');
    mkdirSync(path.dirname(path.join(dir, toRel)), { recursive: true });
    copyFileSync(from, path.join(dir, toRel));
    onCopy();
    return posix(toRel);
  };
  const packet: { target: string | null; candidates: Record<string, { files: string[]; evidence: string[] }> } = { target: b.data.target?.path ? put(b.data.target.path, `target${safeExt(b.data.target.path)}`) : null, candidates: {} };
  for (const [blind, label] of Object.entries(labels)) {
    const c = b.data.candidates.find((x) => x.label === label)!; // !: labels are b's candidates' labels (blindLabels in reviewBakeoff)
    packet.candidates[blind] = {
      files: c.files.map((f, i) => put(f.path, path.join(blind, `file-${i + 1}${safeExt(f.path)}`))),
      evidence: c.evidence.map((f, i) => put(f.path, path.join(blind, `evidence-${i + 1}${safeExt(f.path)}`))),
    };
  }
  return packet;
}

/**
 * Drop the reservation of a review that will not be committed (best effort, under the lock). Returns why it was
 * superseded when another command replaced it meanwhile (a new candidate, a new bake-off), else null.
 */
function unreserve(root: string, aspect: string, b: Live, review: { id: string }, home: string | null | undefined) {
  try {
    return withBakeoffLock(b.dir, () => {
      const r = readBakeoff(root, aspect);
      if (!r.b || r.b.dir !== b.dir) return r.b ? 'a new bake-off replaced it' : null;
      const list = Array.isArray(r.b.data.reservations) ? r.b.data.reservations : [];
      const mine = list.find((x) => x?.id === review.id);
      if (!mine) return null;
      setReservations(r.b, list.filter((x) => x !== mine));
      save(r.b, home);
      return mine.replaced ? 'a new candidate replaced it' : null;
    });
  } catch {
    return null;
  }
}

const supersededErr = (aspect: string, what: string) =>
  fail(`this review of "${aspect}" was superseded while it ran (${what}); its verdict was discarded and nothing was recorded`, 'bakeoff-review-superseded', `pixelriver bakeoff show ${aspect} shows what was recorded instead`);

/**
 * Apply `fn({ b, review })` to the review as bakeoff.json says NOW, holding the lock from the read to the write: after
 * every wait (a pick, a newer review, a new candidate, a page submit or a new bake-off may have happened meanwhile).
 * Unless the review is still in `status`, this throws `bakeoff-review-superseded` and writes nothing. A read that keeps
 * failing throws `bakeoff-read-failed`, and a lock that stays busy `bakeoff-locked`; a paid verdict is kept in
 * `verdicts/<id>.json` first (a file only this run writes).
 */
async function commitReview<T>(root: string, aspect: string, dir: string, id: string, status: string, fn: (cur: { b: Live; review: ReviewRecord }) => T, { verdict, labels }: { verdict?: AgentVerdict; labels?: Record<string, string> } = {}): Promise<T> {
  let failure: unknown = null;
  for (let attempt = 0; attempt <= REREAD_RETRIES; attempt++) {
    if (attempt) await sleep(REREAD_DELAY_MS);
    let out;
    try {
      out = withBakeoffLock(dir, () => {
        const r = readBakeoff(root, aspect);
        if (r.error) return { error: r.error };
        const b = r.b;
        const review = b && b.dir === dir ? b.data.reviews.find((x) => x.id === id) : null;
        // b! below: review is found only in b (the line above)
        if (!review || review.status !== status || b!.data.status === 'decided') {
          throw supersededErr(aspect, !review ? 'a new bake-off replaced it' : b!.data.status === 'decided' ? 'a pick was recorded' : review.status === 'replaced' ? 'a newer review or a new candidate replaced it' : `it is now ${review.status}`);
        }
        return { value: fn({ b, review } as Parameters<typeof fn>[0]) }; // b is set: review is found only in b (the check above)
      });
    } catch (err) {
      const code = field(field(field(err, 'details'), 'error'), 'code');
      if (code === 'bakeoff-review-superseded') throw err; // discarded on purpose: something else was recorded
      failure = err;
      break; // the lock already waited its bounded time, or recording failed (e.g. project.json no longer parses)
    }
    if (!out.error) return out.value as T; // as T: an error is returned only when r.error is set (truthy), so this is the value
    failure = out.error;
  }
  // nothing was recorded: bakeoff.json cannot be read (or written) right now, or the record failed. A paid verdict is kept in a file of its own.
  let kept = null;
  if (verdict) {
    try {
      const file = path.join(ensureOwnDir(dir, 'verdicts'), `${id}.json`);
      writeJsonAtomic(file, { review: id, at: isoDateTime(), agent: verdict });
      kept = posix(path.relative(root, file));
    } catch {
      kept = null;
    }
  }
  const tail = verdict ? (kept ? `; the judge's verdict was kept in ${kept}` : "; the judge's verdict is in this error") : '';
  const extra = verdict && !kept ? { verdict: agentSummary(verdict, labels ?? {}) } : {};
  if (failure instanceof CliError && failure.details?.error?.code === 'bakeoff-locked') throw fail(`${failure.message}, so nothing was recorded${tail}`, 'bakeoff-locked', failure.details?.error?.fix, 1, extra);
  if (failure instanceof CliError) throw fail(`${failure.message}; the review was not recorded${tail}`, failure.details?.error?.code ?? 'bakeoff-record-failed', failure.details?.error?.fix, typeof failure.code === 'number' ? failure.code : 1, extra);
  if (failure instanceof Error) throw fail(`${clean(failure.message, 300)}; the review was not recorded${tail}`, 'bakeoff-record-failed', `fix the cause, then pixelriver bakeoff review ${aspect} again`, 1, extra);
  throw fail(
    `bakeoff.json of "${aspect}" could not be read (${failure}) after ${REREAD_RETRIES} retries, so nothing was recorded${tail}`,
    'bakeoff-read-failed',
    `check that no other program holds ${posix(path.relative(root, path.join(dir, 'bakeoff.json')))}, then pixelriver bakeoff show ${aspect}; review again to record a decision`,
    1,
    extra,
  );
}

/** How often, and how long apart, a failed re-read of bakeoff.json is tried again. */
const REREAD_RETRIES = 3;
const REREAD_DELAY_MS = 50;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The game's direction page as plain text for judges (art, or audio for audio kinds): frontmatter dropped, control
 * and format characters removed, blank runs collapsed, at most 4000 characters. Only a page inside the project is read.
 */
export function directionText(root: string, kind: string | null) {
  const file = path.join(wikiRootFor(root, readProjectSafe(root)), (AUDIO_KINDS as readonly unknown[]).includes(kind) ? 'audio' : 'art', 'direction.md');
  if (!inside(file, root)) return null;
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const body = parseFrontmatter(text).body.replace(/\r\n?/g, '\n').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => (c === '\n' ? c : ' '));
  return body.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_DIRECTION) || null;
}

/**
 * The refusals a review of `b` meets whatever its options: decided (`bakeoff-decided`), fewer than two candidates
 * (`bakeoff-too-few`) and, unless `running` is false, a review still running (`bakeoff-review-running`).
 */
function refuseUnreviewable(b: Live, aspect: string, { staleMs = LEASE_STALE_MS, running = true }: { staleMs?: number; running?: boolean } = {}) {
  if (b.data.status === 'decided') throw fail(`the bake-off for "${aspect}" is already decided`, 'bakeoff-decided', `pixelriver bakeoff show ${aspect}; to change the winner: pixelriver bakeoff pick ${aspect} <label>`);
  if (b.data.candidates.length < 2) throw fail('a bake-off needs at least two candidates', 'bakeoff-too-few', `pixelriver bakeoff add ${aspect} --label <name> --source <capability> --files <paths…>`);
  if (!running) return;
  const busy = reservationsOf(b, { staleMs })[0] ?? b.data.reviews.find((r) => runnerLive(b, r, { staleMs }));
  if (busy) {
    throw fail(`a review of "${aspect}" is still running (pid ${busy.runner?.pid ?? 'unknown'}, started ${busy.at})`, 'bakeoff-review-running', `let it finish: pixelriver bakeoff show ${aspect} shows its state, and pixelriver bakeoff wait ${aspect} waits for it and for the user's pick (a review whose process stopped counts as stopped after ${Math.round(staleMs / 1000)} s; then review again)`);
  }
}

/**
 * Would a review of the live bake-off be refused right now? Throws the refusal `reviewBakeoff` would (decided, too few
 * candidates, a review running, an unparseable project.json or bad sourcing settings), so work done before the review
 * (`pixelriver bakeoff review` makes 3D close-ups) is skipped. Returns `{ waiting }`: whether the review would only
 * name again a pick that already waits for the user in the Home page (never under the agent reviewer, whose review
 * replaces it). Reads only; `reviewBakeoff` checks again under the lock.
 */
export function checkReviewable({ projectRoot, aspect, reviewer = 'auto', env = process.env }: { projectRoot: string; aspect: string; reviewer?: string; env?: Env }) {
  const root = requireProject(projectRoot);
  const b = readNow(root, aspect);
  refuseUnreviewable(b, aspect);
  const project = readProjectStrict(root);
  checkSourcing(project);
  const agent = resolveReviewer({ requested: reviewer, project, kind: bakeoffKind(b.data), rows: [], env }).resolved === 'agent';
  return { waiting: Boolean(waitingPick(b)) && !agent };
}

/**
 * Review the live bake-off: blind labels (seeded shuffle, stored), the reviewer (see `resolveReviewer`), the agent
 * judge in both orders, re-judged once on a tie (unless the reviewer is `human`), then either the decision (`agent`; a
 * tie the re-judge did not settle is decided by the higher-mean tie-break and recorded as a tie: the agent reviewer
 * never asks the user, see `tieBreakFrom`) or a review that waits for the user's pick in the Home page
 * (`human`/`both`): `{ pending: true, review, place }`, where `place` is the pick's place in that page. A pick that
 * already waits there is returned as it is (`again: true`): nothing is judged a second time, unless `rejudge` asks
 * for it (a tie judged once more with close-ups) or the reviewer resolves to `agent` (its flag, the project's
 * setting, an unattended run: nobody is left to pick); the waiting pick is then replaced by the new review. Audio with no audio-understanding judge goes to the user under `auto`, `human` or `both`;
 * under the agent reviewer (or unattended) it is `bakeoff-no-judge` (decide with `pick --by agent`). A bad
 * `sourcing.reviewer` in pixelriver/project.json is `project-invalid` (`checkSourcing`).
 *
 * Concurrency: each review has its own packet folder. The run first reserves its review in bakeoff.json (under the
 * lock) and holds its lease from then until its last status write (the decision, `failed`, or `pending`), so
 * `wait` and a second `review` (refused: `bakeoff-review-running`) never take it for stopped while it is about to
 * record; a lease that goes stale means the run stopped, and the next review replaces it. The packet is built outside
 * the lock under that reservation, which keeps every sweep away from it. Every write after a wait re-reads
 * bakeoff.json under the lock: when the review was decided, replaced or removed meanwhile, the verdict is discarded
 * and `bakeoff-review-superseded` is thrown. Injectable: `brokerHttp`, `runSession`,
 * `resolveHost`, `rng`/`seed`, `fetch`, `backends`, `log`, `judgeTimeoutMs`, `sessionTimeoutMs`,
 * `maxJudgeBodyBytes`, `leaseBeatMs`, `leaseStaleMs`.
 */
export async function reviewBakeoff(opts: {
    projectRoot: string; aspect: string; reviewer?: string; agentJudge?: string; cards: Parameters<typeof runAgentJudge>[1]['cards']; rows?: unknown; env?: Env; backends?: Parameters<typeof runAgentJudge>[1]['backends']; fetch?: Parameters<typeof runAgentJudge>[1]['fetch'];
    seed?: unknown; rng?: () => number; log?: (line: string) => void; now?: Date; rejudge?: boolean; home?: string; leaseStaleMs?: number; leaseBeatMs?: number;
    brokerHttp?: typeof realBrokerHttp; runSession?: typeof defaultRunSession; resolveHost?: ReturnType<typeof hostResolver>; sessionTimeoutMs?: number; judgeTimeoutMs?: number; maxJudgeBodyBytes?: number;
  }): Promise<ReviewOutcome> {
  const { projectRoot, aspect, reviewer = 'auto', agentJudge = 'auto', cards, rows = [], env = process.env, backends, fetch, seed, rng, log = () => {}, now = new Date(), rejudge = false } = opts;
  const root = requireProject(projectRoot);
  const home = opts.home ?? pixelriverHome(env);
  const staleMs = opts.leaseStaleMs ?? LEASE_STALE_MS;
  const unattended = unattendedReason(env);
  let lease: ReturnType<typeof holdLease> | null = null;

  // 1. Reserve, under the lock: check, then record the new review's reservation (its lease is written first).
  const start = lockCurrent(root, aspect, (b) => {
    refuseUnreviewable(b, aspect, { staleMs, running: false });
    if (!REVIEWERS.includes(reviewer)) throw usageErr('--reviewer takes auto, agent, human or both');
    if (typeof agentJudge !== 'string' || !agentJudge) throw usageErr('--agent-judge takes model, session or a capability id');
    refuseUnreviewable(b, aspect, { staleMs });
    const kind = bakeoffKind(b.data);
    // a project.json that does not parse fails here, before any judge is paid, never as a silent default reviewer
    const project = readProjectStrict(root);
    checkSourcing(project); // a bad sourcing.reviewer is an error naming the key, never a silent "both"
    let who = resolveReviewer({ requested: reviewer, project, kind, rows, env });
    // a pick that already waits for the user was made from these candidates (a new one closes it): it is named again,
    // unless this review replaces it (judging again was asked for, or the agent reviews and the user never picks)
    const replaces = rejudge || who.resolved === 'agent';
    const waits = waitingPick(b);
    if (waits && !replaces) return { b, again: waits };
    const plan = who.resolved === 'human' ? [] : judgePlan({ agentJudge, rows, cards, kind });
    if (who.resolved !== 'human' && plan.length === 0) {
      // only audio gets here: no audio-understanding model is ready, and a session cannot listen
      const cannot = `no judge can review ${kind} here: no audio-understanding service is ready, and a session judge cannot listen`;
      if (unattended) {
        throw fail(cannot, 'bakeoff-no-judge', `decide instead: pixelriver bakeoff pick ${aspect} <label> --by agent --why "<reason>", or add an audio-understanding capability`);
      }
      if (who.resolved === 'agent') {
        // the agent reviewer: the user never picks anything
        throw fail(`${cannot}; the agent reviewer (set by ${who.from}) never asks the user to pick`, 'bakeoff-no-judge', `decide instead by rule: pixelriver bakeoff pick ${aspect} <label> --by agent --why "<reason>", or add an audio-understanding capability`);
      }
      who = { ...who, resolved: 'human', why: `${who.why}; no audio-understanding service is ready and a session judge cannot listen, so the user reviews` };
    }
    const usedSeed = typeof seed === 'number' && Number.isSafeInteger(seed) ? seed : randomInt(2 ** 31);
    const labels = blindLabels(b.data.candidates.map((c) => c.label), rng ?? seededRng(usedSeed));
    const started = new Date(Date.now() - process.uptime() * 1000);
    const review: ReviewRecord & { runner: { pid: number; startedAt: string } } = { id: randomBytes(8).toString('hex'), at: isoDateTime(now), blind: { seed: rng ? null : usedSeed, labels }, reviewer: who, status: 'reserved', runner: { pid: process.pid, startedAt: started.toISOString() } };
    lease = holdLease(b, review, opts.leaseBeatMs ?? LEASE_BEAT_MS);
    try {
      setReservations(b, [...reservationsOf(b, { staleMs }), { id: review.id, at: review.at, runner: review.runner }]);
      save(b, home);
    } catch (err) {
      lease.stop();
      throw err;
    }
    return { b, review, labels, who, plan, kind, replaces };
  });
  if (start.again) {
    const w = start.again;
    // blind!: bakeoff.json as written, not validated on read: a review with an agent verdict was judged, so it has blind labels
    return { aspect, bakeoff: start.b.rel, reviewer: w.reviewer, ...(w.agent ? { agent: agentSummary(w.agent, w.blind!.labels) } : {}), review: w.id, pending: true, again: true, place: pickPlace(aspect), next: `pixelriver bakeoff wait ${aspect}` };
  }
  const { b, review, labels, plan, kind, replaces } = start;
  const who = start.who;

  try {
    // 2. The packet, outside the lock (copies can be large). If it cannot be built, the older reviews stay as they were.
    try {
      review.packet = buildPacket(b, review, labels, () => lease!.touch()); // lease!: held by the reservation (step 1) on every path that gets here
    } catch (err) {
      const why = unreserve(root, aspect, b, review, home);
      dropPacket(b, review);
      throw why ? supersededErr(aspect, why) : err;
    }
    // 3. Commit, under the lock: the review replaces the older ones, unless something else won meanwhile.
    try {
      withBakeoffLock(b.dir, () => {
        const cur = readNow(root, aspect);
        const mine = cur.dir === b.dir ? (Array.isArray(cur.data.reservations) ? cur.data.reservations : []).find((r) => r?.id === review.id) : null;
        if (!mine || mine.replaced || cur.data.status === 'decided') throw supersededErr(aspect, cur.dir !== b.dir ? 'a new bake-off replaced it' : cur.data.status === 'decided' ? 'a pick was recorded' : 'a new candidate replaced it');
        // a pick that began to wait while this packet was built stands: this review is dropped
        if (waitingPick(cur) && !replaces) throw refusePending(aspect, 'this second review was dropped');
        for (const r of cur.data.reviews) if (r.status === 'pending' || r.status === 'judging') r.status = 'replaced';
        review.status = plan.length ? 'judging' : 'pending';
        cur.data.reviews.push(review);
        setReservations(cur, cur.data.reservations!.filter((r) => r?.id !== review.id)); // mine was found in it (the check above)
        cur.data.status = 'reviewing';
        save(cur, home); // the sweep removes the replaced reviews' packets
      });
    } catch (err) {
      unreserve(root, aspect, b, review, home);
      dropPacket(b, review);
      throw err;
    }

    // 4. The agent judge (minutes, outside the lock); its verdict and the review's next status are written in one locked step.
    let agent = null;
    let reviewerNow = who;
    if (plan.length) {
      // review's packet: built in step 2 (a build that fails throws); packetDir!: review.id is randomBytes(8) hex, which it takes
      const verdict = await runAgentJudge(plan, {
        b, review: review as typeof review & { packet: NonNullable<ReviewRecord['packet']> }, labels, root, kind, cards, home, env, backends, fetch, log,
        packetBase: packetDir(b, review)!,
        direction: directionText(root, kind),
        brokerHttp: opts.brokerHttp ?? realBrokerHttp,
        runSession: opts.runSession ?? defaultRunSession,
        resolveHost: opts.resolveHost ?? hostResolver({ env, cwd: root }),
        sessionTimeoutMs: opts.sessionTimeoutMs ?? SESSION_TIMEOUT_MS,
        judgeTimeoutMs: opts.judgeTimeoutMs,
        maxBodyBytes: opts.maxJudgeBodyBytes,
      });
      const out = await commitReview(root, aspect, b.dir, review.id, 'judging', (cur) => {
        cur.review.agent = verdict;
        if (who.resolved === 'agent') {
          if (!verdict.pick) {
            cur.review.status = 'failed';
            cur.b.data.status = 'open';
            save(cur.b, home);
            return { failed: true as const };
          }
          // the agent reviewer decides every time: a tie the re-judge did not settle goes to the higher-mean tie-break
          // (recorded as a tie), never to the user
          const settled = settledOf(verdict, tieBreakFrom({ env, reviewer: who }));
          return { decision: recordDecision({ root, home, b: cur.b, review: cur.review, label: labels[verdict.pick], decidedBy: `agent:${verdict.judge.id}`, via: 'judge', tie: verdict.tie, settled, env, now }) };
        }
        cur.review.status = 'pending';
        save(cur.b, home);
        return { reviewer: cur.review.reviewer };
      }, { verdict, labels });
      if (out.failed) {
        const blocked = (verdict.failures ?? []).find((f) => f.code === 'network-blocked');
        // the agent reviewer: the user never picks, so the way on is a judge that works or a pick by rule
        const nextStep = !(AUDIO_KINDS as readonly unknown[]).includes(kind)
          ? `connect a decision or vision service (pixelriver services suggest --need decision), install Claude Code or the Codex CLI for a fresh-session judge, or decide by rule: pixelriver bakeoff pick ${aspect} <label> --by agent --why "<reason>"`
          : unattended
            ? `decide instead: pixelriver bakeoff pick ${aspect} <label> --by agent --why "<reason>", or fix what failed (see failures) for an audio-understanding judge`
            : `fix what failed (see failures) for an audio-understanding judge (pixelriver services suggest --need audio-understanding), or decide by rule: pixelriver bakeoff pick ${aspect} <label> --by agent --why "<reason>"`;
        // a judge that is paid, and nobody's words let it be (paid-words.mts): its way on, then the free ones
        const unpaid = (verdict.failures ?? []).find((f) => f.code === 'paid-call-unapproved');
        throw fail(`no agent judge could review this bake-off (the working agent never judges)${unpaid ? `; ${unpaid.judge}: ${unpaid.error}` : ''}`, 'bakeoff-no-judge', (blocked?.fix as string | undefined) ?? (unpaid?.fix ? `for ${unpaid.judge}: ${unpaid.fix}. Or ${nextStep}` : nextStep), 1, { failures: verdict.failures ?? [] }); // as string: a failure's fix is set only to a string (failureOf, bakeoff-judges.mts:696; the codex sandbox failure, :887)
      }
      if (out.decision) return { aspect, bakeoff: b.rel, reviewer: who, agent: agentSummary(verdict, labels), decision: out.decision };
      agent = verdict;
      reviewerNow = out.reviewer;
    }

    // 5. The review now waits for the user's pick in the Home page (`pending`, written above). Never for the agent
    //    reviewer: every path above decided or failed for it; this guard keeps it so.
    if (reviewerNow.resolved === 'agent') {
      try {
        await commitReview(root, aspect, b.dir, review.id, 'pending', (cur) => {
          cur.review.status = 'failed';
          cur.b.data.status = 'open';
          save(cur.b, home);
        });
      } catch {
        // something else already moved on: leave it be
      }
      throw fail('the agent reviewer never asks the user to pick, and this review reached that step', 'bakeoff-no-judge', `pixelriver bakeoff pick ${aspect} <label> --by agent --why "<reason>"`);
    }
    return { aspect, bakeoff: b.rel, reviewer: reviewerNow, ...(agent ? { agent: agentSummary(agent, labels) } : {}), review: review.id, pending: true, place: pickPlace(aspect), next: `pixelriver bakeoff wait ${aspect}` };
  } finally {
    lease!.stop(); // only now: every status this run writes is written (lease!: held since step 1, before this try)
  }
}

/** A pick's place in the game's Home page: `/review/<aspect>` (`#/review/<aspect>` in its address). */
export const pickPlace = (aspect: string) => `/review/${aspect}`;

function agentSummary(agent: AgentVerdict, labels: Record<string, string>): AgentSummary {
  if (!agent.pick) return { judge: null, failures: agent.failures };
  return {
    judge: agent.judge, estimate: agent.estimate, pick: agent.pick, pickLabel: labels[agent.pick], tie: agent.tie, ...(agent.rejudge ? { rejudge: agent.rejudge } : {}), ranking: agent.ranking, means: agent.means,
    failures: agent.failures,
  };
}

// ------------------------------------------------------------------------------------------ record

const DECIDED_BY: Readonly<Record<string, string>> = Object.freeze({
  human: 'the user',
  'both:agreed': 'the user, agreeing with the agent judge',
  'both:overridden': 'the user, overriding the agent judge',
  'agent:decide': 'the agent (decide mode: the source most likely to reach the target, not a bake-off judge)',
});
/** `decidedBy` in words. */
export const explain = (by: string) => (Object.hasOwn(DECIDED_BY, by) ? DECIDED_BY[by] : `the agent judge ${String(by).slice('agent:'.length)} (blind, both orders)`);
const VIA: Readonly<Record<string, string>> = Object.freeze({
  page: 'the user picked in the review in the Home page',
  cli: "recorded with `pixelriver bakeoff pick`: the user's pick as relayed by the agent, not a page submit",
  judge: "the agent judge's verdict (blind, both orders)",
});
const viaText = (via: string, decidedBy: string) => (via === 'cli' && decidedBy === 'agent:decide' ? "recorded with `pixelriver bakeoff pick --by agent`: the agent's decide-mode pick" : (VIA[via] ?? 'unknown'));
/** How a decision was recorded, as the sentence after "Decided on <date>.": a pick the command recorded says so itself. */
const recordedSentence = (via: string, decidedBy: string) => {
  const text = viaText(via, decidedBy);
  return via === 'cli' ? `${text[0].toUpperCase()}${text.slice(1)}.` : `How it was recorded: ${text}.`;
};
/** Untrusted text as one markdown line that cannot open a link, an HTML tag or a template marker. */
const md = (v: unknown, max = 500) => clean(v, max).replace(/\{\{/g, '{ {').replace(/TODO\(pixelriver\)/gi, 'TODO (pixelriver)').replace(/[\\`*_[\]<>|]/g, (c) => `\\${c}`);
/** The blind label a review gave a candidate label, or null. */
export const blindOf = (review: { blind?: { labels?: Record<string, string> } } | null | undefined, label: string) => Object.entries(review?.blind?.labels ?? {}).find(([, l]) => l === label)?.[0] ?? null;
/** A 0..1 score as text out of 10. */
export const shown10 = (n: unknown) => (typeof n === 'number' ? (n * 10).toFixed(1) : '-');
/** A label's mean for one criterion over the agent's runs (0..1), or undefined. */
export const critMean = (agent: { runs?: Array<{ scores?: Record<string, Record<string, number> | undefined> }> }, label: string, c: string) => {
  const xs = (agent.runs ?? []).map((r) => r.scores?.[label]?.[c]).filter((x) => typeof x === 'number');
  return xs.length ? avg(xs) : undefined;
};

/** Why the first two runs tied, in words (`rejudge.why`). */
const TIE_WHY_TEXT: Readonly<Record<string, string>> = Object.freeze({
  disagree: 'its two orders ranked different candidates first',
  margin: 'its pick led by less than 0.1 (1 point of 10)',
  conflict: 'its choice and its own scores disagreed',
});

/** The decision page's lines on a tie: the re-judge (when there was one), then the rule that settled it. */
function tieLines({ agent, settled, labels }: { agent: Judged | null; settled: Settled | undefined; labels: Record<string, string> | undefined }) {
  const out = [];
  const r = agent?.rejudge;
  if (r) {
    const why = TIE_WHY_TEXT[r.why] ?? 'a tie';
    const run = `a third run (order ${r.order.join(', ')}${r.by ? `, by ${md(r.by, 80)}` : ''})`;
    if (r.outcome === 'settled') out.push(`The agent judge's first two runs tied (${why}), so it judged once more before any tie-break: ${run} settled it.`);
    else if (r.outcome === 'failed') out.push(`The agent judge's first two runs tied (${why}); a third run could not be judged (see the failed judges under Verdicts), so the two runs stand.`);
    else out.push(`The agent judge's first two runs tied (${why}), and ${run} did not separate them${agent.positional ? ` (the runs that ranked ${agent.agreed} first all showed it in the same place, which can be a preference for that place)` : ''}.`);
  }
  if (settled?.by === 'higher-mean') {
    const among = (settled.among ?? []).map((l) => `${l}${labels?.[l] ? ` (${md(labels[l], 40)})` : ''}`).join(', ');
    out.push(`The tie was settled by the higher-mean rule (${md(settled.from, 120)}): among the candidates some run ranked first (${among}), the one with the higher mean score over all runs. No one was asked; it is recorded as a tie.`);
  }
  return out;
}

/** A table cell that says nothing. */
const emptyCell = (v: unknown) => v === '' || v === '-';

/**
 * A markdown table without the columns that say nothing: a column whose cells are all empty is left out, and so is a
 * column named in `once` whose cells are all the same (two rows or more), which comes back in `same` to be said once.
 */
function tableLines(headers: string[], rows: string[][], { once = [] }: { once?: string[] } = {}): { headers: string[]; lines: string[]; same: Record<string, string> } {
  const same: Record<string, string> = {};
  const keep = headers.map((h, i) => {
    const cells = rows.map((r) => r[i]);
    if (cells.every(emptyCell)) return false;
    if (once.includes(h) && rows.length > 1 && cells.every((c) => c === cells[0])) {
      same[h] = cells[0];
      return false;
    }
    return true;
  });
  const cols = (cells: string[]) => cells.filter((_, i) => keep[i]);
  const shown = cols(headers);
  return { headers: shown, same, lines: [`| ${shown.join(' | ')} |`, `|${shown.map(() => '---|').join('')}`, ...rows.map((r) => `| ${cols(r).join(' | ')} |`)] };
}

/**
 * The reason someone gave, as a quotation after "picked by the user:": without a lead-in that repeats who said it
 * ("The user said:"), and always in one pair of quotes: its own when the whole of it is one quoted span, else a pair
 * around it, with the double quotes inside it as single ones.
 */
function quotedReason(reason: unknown, max = MAX_REASON) {
  const said = md(reason, max);
  const words = said.replace(/^the\s+(?:user|owner)\s+said\s*[:,]?\s*/i, '') || said;
  return /^(?:"[^"]*"|“[^“”"]*”)$/.test(words) ? words : `"${words.replace(/["“”]/g, "'")}"`;
}

/** A note the user left on one picture, as a list item of the decision page: whose picture, which one and its file, their words. */
const noteLine = (n: PictureNote) => `- ${md(n.blind, 4)} (${md(n.label, 40)}), ${md(n.picture, 40)}, from ${md(n.from, 200)}: ${quotedReason(n.text, MAX_PICK_NOTE)}`;

/** A run candidate's recipe in words for the decision page: id, revision and where it lives, preset, variants (steps sorted). */
const recipeWords = (r: CandidateRun) => {
  const variants = Object.keys(r.variants).sort().map((step) => `${step}=${r.variants[step]}`);
  return md(`${r.recipe.id} revision ${r.recipe.revision} (${r.recipe.source}), ${r.preset !== null ? `preset ${r.preset}` : 'no preset'}${variants.length ? `, variants ${variants.join(' ')}` : ''}`, 300);
};

function decisionBody({ title, b, review, label, decidedBy, via, settled = null, date, assetRel = null, runs = null }: { title: string; b: Live; review: Partial<ReviewRecord> | null | undefined; label: string; decidedBy: string; via: string; settled?: Settled; date: string; assetRel?: string | null; runs?: PickRuns | null }) {
  const d = b.data;
  const cand = d.candidates.find((c) => c.label === label);
  const agent = review?.agent;
  const human = review?.human;
  const L = [`# ${title}`, '', 'Part of the [game wiki](/game.md). Listed in [Decisions](/decisions/index.md).', '', '## Context', ''];
  // "judged blind" only when a review gave the candidates blind labels (a pick with no review judged nothing blind)
  const blindly = review?.blind?.labels ? ' and was judged blind (labels A, B, … in a shuffled order)' : '';
  L.push(`A bake-off for **${d.aspect}**${d.kind ? ` (${d.kind})` : ''}: every candidate made the same brief${blindly}.`, '');
  L.push(`- Brief: ${md(d.brief)}`, `- Criteria: ${d.criteria.map((c) => md(c, 200)).join('; ')}`, `- Target: ${d.target ? md(d.target.from, 200) : 'none'}`, `- Files: \`${b.rel}\` (local, not committed)`);
  // what every candidate shares is said once, above a table of what differs
  // a recipe run's candidate also names its recipe, revision, preset and variants (a page of hand candidates has no such column)
  // the licence cell leads with the flag unless the note as shown (cut to its length) says it in its own words
  const licenseCell = (c: Candidate) => {
    const shown = md(c.licenseNote, 300);
    return `${c.commercialClear || /not cleared for commercial/i.test(shown) ? '' : '**not commercial-clear:** '}${shown}`;
  };
  const candidates = tableLines(
    ['Blind', 'Candidate', 'Source', 'Recipe', 'License'],
    d.candidates.map((c) => [blindOf(review, c.label) ?? '-', md(c.label, 40), md(c.source, 120), c.run ? recipeWords(c.run) : '', licenseCell(c)]),
    { once: ['Source', 'Recipe', 'License'] },
  );
  const listed = candidates.headers.length < 2;
  if (listed) L.push(`- Candidates: ${d.candidates.map((c) => md(c.label, 40)).join(', ')}`);
  // runs of one recipe share one source, which the Recipe line says in full: the labels tell them apart
  if (candidates.same.Source !== undefined && !d.candidates.every((c) => c.run)) L.push(`- Source of every candidate: ${candidates.same.Source}`);
  if (candidates.same.Recipe !== undefined) L.push(`- Recipe of every candidate: ${candidates.same.Recipe}`);
  if (candidates.same.License !== undefined) L.push(`- License of every candidate: ${candidates.same.License}`);
  if (!listed) L.push('', ...candidates.lines);
  // the winner first, then who chose it; the user's reason is quoted here and nowhere else on the page (their notes on
  // single pictures follow it)
  const byUser = OWNER_DECIDED.includes(decidedBy);
  const said = byUser && human?.reason ? `: ${quotedReason(human.reason)}` : '.';
  // cand!: recordDecision, the only caller (through writeDecisionPage), throws when no candidate has this label
  L.push('', '## Decision', '', `**${md(cand!.label, 40)}** won (made by ${md(cand!.source, 120)}), ${byUser ? 'picked' : 'decided'} by ${explain(decidedBy)}${said}`, '', `Decided on ${date}. ${recordedSentence(via, decidedBy)}`);
  for (const line of tieLines({ agent: agent?.pick ? agent : null, settled, labels: review?.blind?.labels })) L.push('', line);
  if (!byUser && human?.reason) L.push('', `The user${human.tie ? ' called it a tie' : ''}: ${quotedReason(human.reason)}`);
  if (human?.notes?.length) L.push('', "The user's notes on the pictures:", '', ...human.notes.map(noteLine));
  if (review?.decide?.reason) L.push('', `The agent's reason: ${md(review.decide.reason, MAX_REASON)}`);
  // Verdicts: what the judges said. A pick with no judge has nothing to add to the Decision, so the section is left out.
  const V = [];
  if (agent?.pick) {
    V.push(`### Agent judge: ${md(agent.judge.id, 80)}${agent.judge.host ? ` (fresh ${agent.judge.host} sessions)` : ''}${agent.judge.model ? ` (model ${md(agent.judge.model, 128)})` : ''}`, '');
    for (const [i, r] of agent.runs.entries()) V.push(`- Run ${i + 1} (order ${r.order.join(', ')}${i === 2 && agent.rejudge ? '; the re-judge of a tie' : ''}${r.by ? `; by ${md(r.by, 80)}` : ''}): ${r.ranking.join(' > ')}`);
    // review!: agent is review?.agent; blind!: bakeoff.json as written (not validated on read): a judged review has blind labels
    V.push(`- Pick: ${agent.pick} (${review!.blind!.labels[agent.pick]})${agent.tie ? ', a tie' : ''}; margin ${shown10(agent.margin)} of 10`, '');
    const scores = tableLines(
      ['Blind', 'Mean (0-10)', ...d.criteria.map((c) => md(c, 60)), 'Reason'],
      agent.ranking.map((l) => [l, shown10(agent.means[l]), ...d.criteria.map((c) => shown10(critMean(agent, l, c))), md(agent.reasons?.[l] ?? '', 300)]),
    );
    V.push(...scores.lines, '');
  }
  for (const f of agent?.failures ?? []) V.push(`- Judge ${md(f.judge, 80)}${f.host ? ` (${md(f.host, 20)})` : ''}${f.rejudge ? ' (the third run of a tie)' : ''} failed: ${md(f.error, 300)}${f.fallback ? `; ${md(f.fallback, 20)} judged instead` : ''}`);
  if (agent?.failures?.length) V.push('');
  if (V.length && human) V.push(`### The user (${human.via === 'cli' ? 'relayed by the agent with pixelriver bakeoff pick' : 'in the review in the Home page'})`, '', `- Pick: ${human.pick ?? human.label ?? 'tie'}${human.pick && human.label ? ` (${human.label})` : ''}`, '');
  L.push('', ...(V.length ? ['## Verdicts', '', ...V] : []));
  L.push('## Alternatives considered', '');
  for (const c of d.candidates.filter((x) => x.label !== label)) {
    const blind = blindOf(review, c.label);
    L.push(`- ${c.label} (${md(c.source, 120)})${agent?.pick && blind ? `: agent mean ${shown10(agent.means[blind])} of 10` : ''}`);
  }
  // a recipe run's win: later assets run its recipe; the pick's approval (or the wait for the person's) and the
  // command that ships it; the losing runs cancelled
  const won = cand!.run;
  L.push('', '## Consequences', '', won
    ? `Later assets for **${d.aspect}** run recipe ${recipeWords(won)} (recorded in \`pixelriver/project.json\` under \`aspects.${d.aspect}.recipe\`, with the capability that made the winning result as its source) unless the user changes it.${cand!.commercialClear ? '' : ' A capability the winning run used is not cleared for commercial use, or its license is not known: check it before shipping.'}`
    : `Later assets for **${d.aspect}** use \`${md(cand!.source, 120)}\` (recorded in \`pixelriver/project.json\` under \`aspects.${d.aspect}\`) unless the user changes it.${cand!.commercialClear ? '' : ' This source is not cleared for commercial use on the current plan: check its license before shipping.'}`);
  if (runs) {
    const approvals = runs.choices.filter((x) => x.kind === 'approve');
    const cancels = runs.choices.filter((x) => x.kind === 'cancel');
    const by = (x: { by: string }) => (x.by === 'person' ? 'the user' : x.by === 'stand-in' ? 'a stand-in for the user' : 'the agent, under the approval rule');
    // the advance the pick's next line gives (with `--out <result>=<path in the game>` for a result with no path yet)
    const advance = `pixelriver recipe advance ${approvals[0]?.run}`;
    const ships = runs.next.find((n) => n === advance || n.startsWith(`${advance} `)) ?? advance;
    if (approvals.length) L.push('', `The pick approved ${approvals.map((x) => `result ${md(x.result, 40)}`).join(', ')} of run \`${md(approvals[0].run, 40)}\` (by ${by(approvals[0])}); \`${clean(ships, 400).replace(/`/g, '')}\` ships it. The recipe counts as proven in this game once it has shipped.`);
    if (runs.waits.length) L.push('', `${runs.waits.map((x) => `Result ${md(x.result, 40)} of run \`${md(x.run, 40)}\``).join(', ')} waits for the user's approval (${md(runs.waits[0].why, 300)}): the pick wrote no approval for it.`);
    if (cancels.length) L.push('', `The losing runs were cancelled (lost the bake-off): ${cancels.map((x) => `\`${md(x.run, 40)}\``).join(', ')}; their receipts stay, and a fork of one still works.`);
    // a choice that could not be written is no choice made: what failed, and the command that writes it
    for (const f of runs.failed ?? []) L.push('', `The pick's ${f.kind === 'approve' ? `approval of result ${md(f.result, 40)}` : 'cancel'} of run \`${md(f.run, 40)}\` could not be written (${md(f.why, 200)}): ${md(f.fix, 300)} writes it.`);
  }
  if (assetRel) L.push('', `See [${assetRel}](/${assetRel}) for the chosen asset’s files, prompt, license and integration status.`);
  if (decidedBy === 'both:overridden') L.push('', 'The user overrode the agent judge in the review; this is kept as evidence of how well agent judges match the user.');
  L.push('', '## Open questions', '', 'None.', '');
  return L.join('\n');
}

/** The bundle path the next decision page of an aspect gets: `decisions/<date>-<aspect>-source.md`, `-2`… when taken. */
function nextDecisionRel(wikiRoot: string, date: string, aspect: string) {
  let rel = `decisions/${date}-${aspect}-source.md`;
  for (let n = 2; existsSync(path.join(wikiRoot, rel)); n++) rel = `decisions/${date}-${aspect}-source-${n}.md`;
  return rel;
}

/**
 * The wiki decision page at `rel` (from `nextDecisionRel`); returns its project path. `again`: the page this decision
 * wrote is written once more (its body only: a pick whose choices did not all go into the runs).
 */
function writeDecisionPage({ root, project, b, review, label, decidedBy, via, settled = null, now, rel, assetRel = null, runs = null, again = false }: { root: string; project: Project; b: Live; review: Partial<ReviewRecord> | null | undefined; label: string; decidedBy: string; via: string; settled?: Settled; now: Date; rel: string; assetRel?: string | null; runs?: PickRuns | null; again?: boolean }) {
  const wikiRoot = wikiRootFor(root, project);
  const date = localDate(now);
  const aspect = b.data.aspect;
  const source = b.data.candidates.find((c) => c.label === label)!.source; // !: recordDecision, the only caller, throws when no candidate has this label
  const title = `${aspect.charAt(0).toUpperCase()}${aspect.slice(1).replace(/-/g, ' ')} source`;
  if (!again) newPage(wikiRoot, rel, { type: 'decision', title, description: `Source for ${aspect}: ${source} (bake-off, decided by ${whoDecided(decidedBy)})`, now });
  const file = path.join(wikiRoot, rel);
  const parsed = parseFrontmatter(readFileSync(file, 'utf8'));
  const generated = { ...(isRecord(parsed.data.generated) ? parsed.data.generated : {}), by: BAKEOFF_GENERATED_BY };
  writeFileSync(file, stringifyFrontmatter({ ...parsed.data, tags: ['decision', 'bake-off'], status: 'stable', generated }, decisionBody({ title, b, review, label, decidedBy, via, settled, date, assetRel, runs })));
  if (again) return posix(path.relative(root, file));
  try {
    buildIndexes(wikiRoot);
    appendLog(wikiRoot, `Bake-off ${aspect}: ${source}, decided by ${whoDecided(decidedBy)}. See [the decision](/${rel}).`, { kind: 'Decision', date });
  } catch {
    // the index and log are conveniences: the page and project.json are the record
  }
  return posix(path.relative(root, file));
}

/**
 * Record the winner: project.json `aspects.<aspect>` (with `via`: judge, page or cli), the wiki decision page (from
 * `view`, default `review`: the verdicts to list), then bakeoff.json (`review` and the bake-off become decided). A
 * judged decision whose first two runs tied carries `settled` (see `settledOf`: the re-judge, or the tie-break rule),
 * on the decision page and in bakeoff.json `decision.settled`.
 *
 * When a candidate is a recipe run (./bakeoff-runs.mts pickRuns), in this order: the checks, before anything is
 * recorded (a pick after one that wrote choices to runs: `bakeoff-choices-written`; a winning result whose recorded take
 * is no longer the run's current take or cannot take a verdict: `bakeoff-candidates-changed`); then the record, with
 * bakeoff.json saved as decided (`decision.runs` says what the pick does to the runs); then the choices written into
 * the runs: the winner's approvals (the person's for a pick by the person; otherwise as the game's approval rule says,
 * and none where it sends the result to the person) and a cancel of each losing run. A run winner's `aspects.<aspect>`
 * names, as its `source`, the capability that made the winning result, and beside it the recipe it ran (`recipe`).
 *
 * `theirs`: the owner made this pick, so it is kept on this machine too, where it lets the winning service be paid for
 * that kind of thing (paid-words.mts recordAspectPick).
 */
export function recordDecision({ root, home, b, review, view = review, label, decidedBy, via, theirs = false, tie = false, settled = null, mode = 'bakeoff', env = process.env, now = new Date() }: { root: string; home: string | null | undefined; b: Live; review: ReviewRecord | null | undefined; view?: Partial<ReviewRecord> | null; label: string; decidedBy: string; via: string; theirs?: boolean; tie?: boolean; settled?: Settled; mode?: string; env?: Env; now?: Date }) {
  const cand = b.data.candidates.find((c) => c.label === label);
  if (!cand) throw fail(`no candidate "${clean(label, 40)}"`, 'bakeoff-unknown-label', `pixelriver bakeoff show ${b.data.aspect} lists them`);
  const aspect = b.data.aspect;
  // a pick that wrote choices to runs stands: a choice is written once, and a folded cancel ends its run
  // bakeoff.json as written (not validated on read): its list only when it is one, and of it the entries that name a run
  const before: unknown = b.data.decision?.runs;
  const listed: unknown[] = isRecord(before) && Array.isArray(before.choices) ? before.choices : [];
  const wrote = listed.filter((x): x is PickRuns['choices'][number] => isRecord(x) && typeof x.run === 'string' && (x.kind === 'approve' || x.kind === 'cancel') && (x.by === 'person' || x.by === 'agent' || x.by === 'stand-in') && (x.result === undefined || typeof x.result === 'string'));
  if (wrote.length) {
    const approved = wrote.filter((x) => x.kind === 'approve').map((x) => x.run);
    const cancelled = wrote.filter((x) => x.kind === 'cancel').map((x) => x.run);
    const said = [approved.length ? `approved in run ${[...new Set(approved)].join(', ')}` : '', cancelled.length ? `cancelled run${cancelled.length === 1 ? '' : 's'} ${cancelled.join(', ')}` : ''].filter(Boolean).join('; ');
    const wanted = cand.run ? cand.run.id : '<run>';
    throw fail(
      `the pick of ${clean(b.data.decision?.label, 40)} for "${aspect}" already wrote its choices to the candidates' runs (${said}), so another pick is refused`,
      'bakeoff-choices-written',
      `to make ${cand.run ? `${label}'s run` : 'another run'} the winner, fork it (pixelriver recipe fork ${wanted} --at <step> --trial --aspect ${aspect}), start a new bake-off (pixelriver bakeoff new ${aspect} --brief "<the brief>") and add the fork's run to it (pixelriver bakeoff add ${aspect} --label <name> --run <the fork's run>)`,
    );
  }
  readProjectStrict(root);
  const reason = view?.human?.reason ?? view?.decide?.reason ?? review?.human?.reason ?? null;
  const picked = pickRuns({ projectRoot: root, data: b.data, label, decidedBy, via, reason, env });
  // under the project lock, on the file as it is then: a `pixelriver project set` at the same time keeps its keys
  const won = picked?.winner ?? null; // the winner's link as pickRuns checked it
  const made = won ? { source: winnerSource({ kind: cand.kind, run: won }), recipe: aspectRecipe(won) } : { source: cand.source };
  const project = updateProject(root, (p) => {
    p.aspects = isRecord(p.aspects) ? p.aspects : {};
    p.aspects[aspect] = { ...made, mode, decidedBy, via, bakeoff: b.rel, ...(tie ? { tie: true } : {}) };
  });
  let page = null;
  let asset = null;
  const warnings = [];
  if (theirs && cand.kind) {
    try {
      recordAspectPick(root, aspect, { source: String(made.source), provider: cand.provider, kind: cand.kind }, { env, ...(home ? { home } : {}), now });
    } catch (err) {
      warnings.push(`the user's pick was not kept on this machine (${clean(errorMessage(err), 160)}), so by itself it lets no paid call go`);
    }
  }
  const wikiRoot = wikiRootFor(root, project);
  const rel = nextDecisionRel(wikiRoot, localDate(now), b.data.aspect);
  // the asset page first (it links the decision page, which then links it back), so neither is an orphan
  try {
    if (existsSync(wikiRoot)) asset = writeAssetPage({ root, wikiRoot, b, label, decidedBy, explainText: explain(decidedBy), via, decisionRel: rel, now, env });
  } catch (err) {
    warnings.push(`the wiki asset page was not written (${clean(errorMessage(err), 160)})`);
  }
  try {
    page = writeDecisionPage({ root, project, b, review: view, label, decidedBy, via, settled, now, rel, assetRel: asset?.rel ?? null, runs: picked?.runs ?? null });
  } catch (err) {
    warnings.push(`the wiki decision page was not written (${clean(errorMessage(err), 160)})`);
    // the asset page must not link a decision page that does not exist (a broken link is a lint error)
    if (asset) {
      try {
        writeAssetPage({ root, wikiRoot, b, label, decidedBy, explainText: explain(decidedBy), via, decisionRel: null, now, env });
      } catch {
        // the first write stands; lint names the broken link
      }
    }
  }
  const assetPath = asset ? posix(path.relative(root, asset.file)) : null;
  const warning = warnings.length ? warnings.join('; ') : undefined;
  b.data.decision = { label, blind: blindOf(view, label), source: cand.source, mode, decidedBy, via, ...(tie ? { tie: true } : {}), ...(settled ? { settled } : {}), review: review?.id ?? null, at: isoDateTime(now), page, assetPage: assetPath, ...(warning ? { warning } : {}), ...(picked ? { runs: picked.runs } : {}) };
  if (review) review.status = 'decided';
  b.data.status = 'decided';
  save(b, home);
  // only now, with the bake-off saved as decided, do the choices go into the runs
  const done = picked ? writePickChoices(root, picked.writes, env) : null;
  // a losing run's cancel written and not folded (its run could not be advanced here): it folds at its next advance
  if (done?.unfolded.length) {
    const what = done.unfolded.map((f) => `the cancel of run ${f.run} was written and not folded (${f.why}): ${f.fix} folds it`).join('; ');
    b.data.decision = { ...b.data.decision, warning: [b.data.decision.warning, what].filter(Boolean).join('; ') };
    save(b, home);
  }
  if (done?.failed.length && picked) {
    // the record says what was written: a choice that failed is listed with the command that writes it, not as written
    const { failed } = done;
    const runs: PickRuns = { ...picked.runs, choices: done.written, failed };
    const what = failed.map((f) => `the ${f.kind} of run ${f.run} was not written (${f.why}): ${f.fix}`).join('; ');
    let pageLeft: string | null = null;
    if (page !== null) {
      try {
        writeDecisionPage({ root, project, b, review: view, label, decidedBy, via, settled, now, rel, assetRel: asset?.rel ?? null, runs, again: true });
      } catch (err) {
        pageLeft = `the wiki decision page could not be written again and still says the pick wrote every choice (${clean(errorMessage(err), 160)})`;
      }
    }
    b.data.decision = { ...b.data.decision, runs, warning: [b.data.decision.warning, what, pageLeft].filter(Boolean).join('; ') };
    save(b, home);
  }
  return b.data.decision;
}

/** The reviewers under which the user picks in the Home page (`sourcing.reviewer`). */
const USER_REVIEWERS: readonly unknown[] = Object.freeze(['human', 'both']);
/** A span of `--why` in straight or curly double quotes holding at least two words. */
const QUOTE_RE = /["\u201C]([^"\u201C\u201D]*?\S\s+\S[^"\u201C\u201D]*?)["\u201D]/g;
/** The text before a quote attributes it to the user ("the user said", "user:", "the owner wrote"). */
const ATTRIBUTION_RE = /\b(?:user|owner)\b/i;
/** The refusal's own placeholders (`"<their words>"`), copied with or without the brackets: never the user's words. */
const PLACEHOLDER_RE = /<[^<>]*>|^\W*their (?:words|reason)\W*$/i;

/**
 * The user's own words quoted in `--why`: the first double-quoted span of two or more words that the text before it
 * attributes to the user (`the user said "…"`) and that is not a placeholder copied from the fix line. Null otherwise.
 */
export function userWordsOf(why: unknown): string | null {
  if (typeof why !== 'string') return null;
  for (const m of why.matchAll(QUOTE_RE)) {
    const words = m[1].trim();
    if (PLACEHOLDER_RE.test(words) || !ATTRIBUTION_RE.test(why.slice(0, m.index))) continue;
    return clean(words, MAX_REASON);
  }
  return null;
}

/**
 * May the agent decide an aspect itself (`pick --by agent`)? A pick the user already made (`decidedBy` human,
 * both:agreed or both:overridden) stands under every `sourcing.reviewer`: the agent replaces it only when `--why` quotes
 * the user handing it over, unattended and hands-off included. Under `sourcing.reviewer` human or both the user picks in
 * the Home page; under any other setting the agent may decide when the user has not picked. With no user pick,
 * the agent may decide when no human is present (`unattendedReason`), the run is hands-off (`project.handsOff` true in
 * the project as granted on this machine: machine-record.mts grantedView, which the callers read it through),
 * or `--why` quotes the user (see `userWordsOf`). Anything else is `bakeoff-user-picks`, whose fix names the review,
 * the relayed pick and the quote.
 * @param opts `decidedBy` is the current decision's, if any
 */
export function agentPickGate({ project, aspect, why, env = process.env, decidedBy = null }: {
    project: Project | null; aspect: string; why?: unknown; env?: Record<string, string | undefined>;
    decidedBy?: string | null;
  }): { allowedBy: 'reviewer' | 'unattended' | 'hands-off' | 'user-words'; userWords?: string } {
  checkSourcing(project); // a typo in sourcing.reviewer is an error that names the key, never a silent pass
  const reviewer = project?.sourcing?.reviewer;
  const words = userWordsOf(why);
  const quote = `pixelriver bakeoff pick ${aspect} <label> --by agent --why 'the user said "<their words>"' with their real words`;
  const relay = `pixelriver bakeoff pick ${aspect} <label> --by human --why "<their reason>"`;
  // the user's own pick stands under every reviewer setting (one the agent itself could change)
  if (OWNER_DECIDED.includes(decidedBy)) {
    // decidedBy!: one of OWNER_DECIDED's strings (the test above)
    if (words) return { allowedBy: 'user-words', userWords: words };
    throw fail(
      `the user already picked "${aspect}" (decided by ${explain(decidedBy!)}), so the agent does not replace their pick (--by agent) unless the user hands it over`,
      'bakeoff-user-picks',
      `their pick stands (pixelriver bakeoff show ${aspect}); relay a new choice the user makes: ${relay}; or, if the user told you to decide, quote their words: ${quote}`,
    );
  }
  if (!USER_REVIEWERS.includes(reviewer)) return { allowedBy: 'reviewer' };
  if (unattendedReason(env)) return { allowedBy: 'unattended' };
  if (project?.handsOff === true) return { allowedBy: 'hands-off' };
  if (words) return { allowedBy: 'user-words', userWords: words };
  throw fail(
    `pixelriver/project.json sourcing.reviewer is "${reviewer}": the user picks "${aspect}" in the Home page, so the agent does not decide it (--by agent) unless the user handed the pick over`,
    'bakeoff-user-picks',
    `ask the user to pick: pixelriver bakeoff review ${aspect}, then pixelriver bakeoff wait ${aspect}; or relay the user's choice: ${relay}; or, if the user told you to decide, quote their words: ${quote}`,
  );
}

/**
 * Was a pick that waits for the user handed to the agent? Only when nobody is there to pick (an unattended run), the
 * project is hands-off, or `why` quotes the user (`userWordsOf`); the reviewer setting alone hands nothing over.
 */
function handedOver({ project, why, env }: { project: Project | null; why?: unknown; env: Env }): { allowedBy: 'unattended' | 'hands-off' | 'user-words'; userWords?: string } | null {
  if (unattendedReason(env)) return { allowedBy: 'unattended' };
  if (project?.handsOff === true) return { allowedBy: 'hands-off' };
  const words = userWordsOf(why);
  return words ? { allowedBy: 'user-words', userWords: words } : null;
}

/**
 * The user's notes on pictures sent with a pick from the Home page, checked against the review they were left in.
 * `raw` is the JSON list the page sends, `[{ l, name, text }]`: each names a picture (or a clip) by its blind letter
 * and the blind name of its copy in the review's packet (`file-2.png`: the candidate's second file, `evidence-1.png`:
 * its first in-game screenshot). A note with no words is left out. A list that cannot be read, holds more than
 * MAX_PICK_NOTES, or names a letter or a file the review does not have refuses the whole send, in the owner's words.
 */
function pictureNotes(raw: unknown, b: Live, review: ReviewRecord): { ok: true; notes: PictureNote[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') return { ok: true, notes: [] };
  const refuse = (why: string) => ({ ok: false as const, error: `Not sent: ${why}. Your pick and your notes are still here.` });
  let list: unknown = null;
  try {
    list = typeof raw === 'string' ? JSON.parse(raw) : null;
  } catch {
    // not JSON: refused below, as a list that is no list
  }
  if (!Array.isArray(list) || !list.every(isRecord)) return refuse('your notes on the pictures could not be read');
  if (list.length > MAX_PICK_NOTES) return refuse(`a pick takes at most ${MAX_PICK_NOTES} notes on pictures`);
  const labels = review.blind?.labels ?? {};
  const packet = review.packet?.candidates ?? {};
  const notes: PictureNote[] = [];
  // bakeoff.json as written (not validated on read): a packet list's entries are strings, else they name nothing
  const strings = (v: unknown) => (Array.isArray(v) ? v : []).map((rel) => (typeof rel === 'string' ? rel : ''));
  for (const n of list) {
    const l = n.l;
    if (typeof l !== 'string' || !Object.hasOwn(labels, l) || !Object.hasOwn(packet, l)) return refuse('a note names a candidate this pick does not have');
    const cand = b.data.candidates.find((c) => c.label === labels[l]);
    // the packet's copies of a candidate's files and screenshots, in the order buildPacket made them from its records
    const copies = [
      ...strings(packet[l]?.files).map((rel, i) => ({ rel, rec: cand?.files[i], words: `the asset alone ${i + 1}` })),
      ...strings(packet[l]?.evidence).map((rel, i) => ({ rel, rec: cand?.evidence[i], words: `in the game ${i + 1}` })),
    ];
    const hit = copies.find((x) => x.rel && typeof n.name === 'string' && path.posix.basename(x.rel) === n.name);
    if (!hit?.rec) return refuse(`a note names a picture candidate ${l} does not have`);
    const text = clean(n.text, MAX_PICK_NOTE);
    if (!text) continue;
    // a sound is a clip, numbered as the page numbers them: among the candidate's sounds, its files first
    const sounds = copies.filter((x) => pageFileType(x.rel)?.media === 'audio');
    const picture = sounds.includes(hit) ? `clip ${sounds.indexOf(hit) + 1}` : hit.words;
    notes.push({ blind: l, label: labels[l], picture, file: hit.rel, path: hit.rec.path, from: hit.rec.from, text });
  }
  return { ok: true, notes };
}

/**
 * The pick the user sent from the Home page for the review `review` (its id), recorded under the bake-off's lock:
 * `pick` is a blind label, or `tie` next to an agent verdict (the user hands it back: nothing is chosen, the review
 * and the bake-off become `tie`, and who made which stays hidden). A blind label records the decision (project.json,
 * the wiki decision page, bakeoff.json) as `human`, or `both:agreed` / `both:overridden` next to an agent verdict.
 * `notes`: the user's notes on pictures (see pictureNotes), kept with the pick or the tie as `human.notes`; a list
 * that does not check out records nothing. A winning recipe run made again since it was added records nothing either:
 * the page is told "These candidates changed" (recordDecision's `bakeoff-candidates-changed`).
 */
export function pickInHome({ projectRoot, aspect, review: id, pick, reason, notes, home, env = process.env, now = new Date() }: { projectRoot: string; aspect: string; review: string; pick: unknown; reason?: unknown; notes?: unknown; home?: string | null; env?: Env; now?: Date }): { ok: true; state: 'decided' | 'tie'; decision: object | null } | { ok: false; gone: boolean; error: string } {
  const root = requireProject(projectRoot);
  const homeDir = home ?? pixelriverHome(env);
  return lockCurrent(root, aspect, (b) => {
    const review = b.data.reviews.find((r) => r.id === id && isRecord(r.packet) && isRecord(r.blind?.labels)) ?? null;
    if (!review || review.status !== 'pending') {
      const why = b.data.status === 'decided' ? 'This pick is already decided.' : review?.status === 'tie' ? 'This pick was handed back to your agent.' : 'These candidates were replaced. Your agent will ask again.';
      return { ok: false, gone: true, error: why };
    }
    const checked = pictureNotes(notes, b, review);
    if (!checked.ok) return { ok: false, gone: false, error: checked.error };
    const noted = checked.notes.length ? { notes: checked.notes } : {};
    const why = clean(reason ?? '', MAX_REASON);
    const at = isoDateTime(now);
    if (pick === 'tie' && review.agent?.pick) {
      review.human = { pick: null, tie: true, reason: why, at, via: 'page', ...noted };
      review.status = 'tie';
      b.data.status = 'tie';
      save(b, homeDir);
      return { ok: true, state: 'tie', decision: null };
    }
    // review.blind!: the find above took only a review whose blind.labels is an object
    if (typeof pick !== 'string' || !Object.hasOwn(review.blind!.labels, pick)) return { ok: false, gone: false, error: 'Pick a candidate first.' };
    review.human = { pick, label: review.blind!.labels[pick], reason: why, at, via: 'page', ...noted };
    const decidedBy = review.agent?.pick ? (review.agent.pick === pick ? 'both:agreed' : 'both:overridden') : 'human';
    let decision;
    try {
      decision = recordDecision({ root, home: homeDir, b, review, label: review.blind!.labels[pick], decidedBy, via: 'page', theirs: true, env, now });
    } catch (err) {
      // a candidate's run changed since it was added: nothing was recorded (the checks come first). The pick is closed
      // as a new candidate closes it, so the agent's wait ends and the next review asks again; the owner is told
      if (field(field(field(err, 'details'), 'error'), 'code') === 'bakeoff-candidates-changed') {
        delete review.human;
        review.status = 'replaced';
        b.data.status = 'open';
        // the refusal's why and fix, so the agent's wait says which run changed and what to do
        const e = field(field(err, 'details'), 'error');
        const fix = field(e, 'fix');
        b.data.closedPick = { at, why: clean(err instanceof Error ? err.message : '', 600), ...(typeof fix === 'string' && fix ? { fix: clean(fix, 600) } : {}) };
        save(b, homeDir);
        return { ok: false, gone: true, error: 'These candidates changed. Your agent will ask again.' };
      }
      throw err;
    }
    return { ok: true, state: 'decided', decision };
  });
}

/**
 * Record a pick from the command line (`via: 'cli'`): the user's pick as relayed by the agent (`by: 'human'`, recorded
 * as `human`), or the agent's own in decide mode (`by: 'agent'`: `agent:decide`, mode `decide`; refused under the
 * human and both reviewers unless `agentPickGate` allows it). Only a pick sent from the
 * Home page can say `both:agreed` / `both:overridden`. `label` is a candidate label or a blind label of the latest
 * review. A later pick replaces an earlier decision, unless that one wrote choices to recipe runs (refused:
 * `bakeoff-choices-written`, see recordDecision); each pick is kept in `reviews`. A review that still waited for
 * the user takes the pick and is decided, so the Home page shows who made what and `pixelriver bakeoff wait` reports it;
 * the agent's own pick takes a waiting review only when nobody is there to pick or the user handed it over (an
 * unattended run, `project.handsOff`, or `--why` quoting the user), else it is `bakeoff-review-pending`.
 * `by` left out is `human` in a bake-off of hand candidates; where a candidate is a recipe run (the pick approves the
 * winning run's result, or cancels a losing run), a pick is the person's only with `by: 'human'` given and `why`, else it
 * is a usage error (`bakeoff-usage`).
 */
export function pickBakeoff({ projectRoot, aspect, label, why, by: asked, home, env = process.env, now = new Date() }: { projectRoot: string; aspect: string; label: string; why?: unknown; by?: string; home?: string | null; env?: Env; now?: Date }) {
  const root = requireProject(projectRoot);
  if (asked !== undefined && asked !== 'human' && asked !== 'agent') throw usageErr('--by takes human or agent');
  const by = asked ?? 'human';
  const homeDir = home ?? pixelriverHome(env);
  return lockCurrent(root, aspect, (b) => {
    let gate = null;
    if (by === 'agent') {
      // a hands-off build counts as the user's yes only where they gave it (machine-record.mts): a cloned or copied
      // project.json's own handsOff hands no pick over
      const project = grantedView(root, readProjectStrict(root), { env, home: homeDir }).project;
      // the user was asked: the agent decides over a pick that waits for them only when nobody is there to pick or
      // the user handed it over
      const over = handedOver({ project, why, env });
      const waits = waitingPick(b);
      if (waits && !over) {
        throw fail(`a pick for "${aspect}" is waiting for the user in the Home page, so the agent does not decide over it`, 'bakeoff-review-pending', `wait for the user's pick (pixelriver bakeoff wait ${aspect}), relay their choice with --by human, or, if the user told you to decide, quote their words: pixelriver bakeoff pick ${aspect} <label> --by agent --why 'the user said "<their words>"'`);
      }
      gate = agentPickGate({ project, aspect, why, env, decidedBy: b.data.decision?.decidedBy ?? null });
      if (waits) gate = over;
    }
    const last = [...b.data.reviews].reverse().find((r) => isRecord(r.blind?.labels) && r.status !== 'replaced' && r.status !== 'failed') ?? null;
    const chosen = typeof label === 'string' && b.data.candidates.some((c) => c.label === label) ? label : last && Object.hasOwn(last.blind!.labels, label) ? last.blind!.labels[label] : null; // last.blind!: the find above
    if (!chosen) throw fail(`no candidate "${clean(label, 40)}" in the bake-off for "${aspect}"`, 'bakeoff-unknown-label', `pixelriver bakeoff show ${aspect} lists the labels`);
    // a recipe run's candidate: the pick approves its result, or cancels its run when another wins, so it is the person's
    // only when said so with their words
    const run = b.data.candidates.find((c) => c.label === chosen)?.run;
    const losing = b.data.candidates.filter((c) => c.label !== chosen && c.run).map((c) => c.label);
    if ((run || losing.length) && by === 'human' && (asked !== 'human' || !clean(why))) {
      const what = run ? `${chosen} is recipe run ${run.id}'s candidate: picking it approves the run's result` : `candidate${losing.length === 1 ? '' : 's'} ${losing.join(', ')} ${losing.length === 1 ? 'is a recipe run' : 'are recipe runs'}: picking ${chosen} cancels ${losing.length === 1 ? 'its run' : 'their runs'}`;
      throw usageErr(`${what}, so it is the user's pick only with --by human and --why with their words: pixelriver bakeoff pick ${aspect} ${chosen} --by human --why "<their words>" (your own decide-mode pick is --by agent --why "<reason>")`);
    }
    const field = by === 'agent' ? 'decide' : 'human';
    const entry = { pick: blindOf(last, chosen), label: chosen, reason: clean(why, MAX_REASON), at: isoDateTime(now), via: 'cli', ...(gate?.userWords ? { userWords: gate.userWords } : {}) };
    // A review still open takes the pick; otherwise the pick is its own record, based on the last judged review.
    let review = last && last.status !== 'decided' ? last : null;
    if (!review) b.data.reviews.push((review = { id: randomBytes(8).toString('hex'), at: entry.at, type: 'pick', basedOn: last?.id ?? null, reviewer: { requested: by, resolved: by, from: 'pixelriver bakeoff pick', why: 'a direct pick' }, status: 'decided' }));
    if (review[field]?.tie) review.deferred = review[field]; // the user's earlier "tie, ask me later" stays on record
    review[field] = entry;
    const decidedBy = by === 'agent' ? 'agent:decide' : 'human';
    const view = { ...(last ?? {}), human: undefined, decide: undefined, [field]: entry };
    // a relayed pick lets a service be paid only as theirs: said by them in a build they answer in, or quoted with
    // --by human and --why in one that goes on without asking; in an unattended run nobody picked
    const unasked = goesUnasked(readProjectStrict(root), env);
    const theirs = by === 'human' && (unasked === null || (unasked !== 'unattended' && asked === 'human' && clean(why) !== ''));
    const decision = recordDecision({ root, home: homeDir, b, review, view, label: chosen, decidedBy, via: 'cli', theirs, mode: by === 'agent' ? 'decide' : 'bakeoff', env, now });
    return { aspect, bakeoff: b.rel, decision };
  });
}

/**
 * Give up a bake-off with no pick (`pixelriver bakeoff drop <aspect> --why`): the aspect was made another way, or the
 * bake-off was started and never run. Its status becomes `dropped` with `{ at, why, candidates }`, so `pixelriver wiki
 * unfiled` and lint's bakeoff-open stop counting it; a new candidate or review reopens it. Refused for a decided
 * bake-off (its pick stands: retire its losers) and while a review runs; while a pick waits for the user, and once a
 * review judged the candidates under sourcing.reviewer human or both, it is the user's call unless it was handed over
 * (as `pick --by agent`: unattended, handsOff, or --why quotes the user). A waiting pick that is dropped is closed.
 */
export function dropBakeoff({ projectRoot, aspect, why, home, env = process.env, now = new Date() }: { projectRoot: string; aspect: string; why?: unknown; home?: string | null; env?: Env; now?: Date }) {
  const root = requireProject(projectRoot);
  const reason = clean(why, MAX_REASON);
  if (!reason) throw usageErr(`say why it was given up: pixelriver bakeoff drop ${aspect} --why "<why>"`);
  const homeDir = home ?? pixelriverHome(env);
  return lockCurrent(root, aspect, (b) => {
    if (b.data.status === 'decided') throw fail(`the bake-off for "${aspect}" is decided (${b.data.decision?.label ?? 'a pick'}): there is nothing to drop`, 'bakeoff-decided', `pixelriver bakeoff show ${aspect}; pixelriver bakeoff retire ${aspect} moves the losers out`);
    if (b.data.reviews.some((r) => r.status === 'judging' && reviewRunning(b, r))) throw fail(`a review of "${aspect}" is running`, 'bakeoff-review-running', `wait for it (pixelriver bakeoff wait ${aspect}), then drop it or pick`);
    const judged = b.data.reviews.some((r) => r.status !== 'replaced' && r.status !== 'failed' && (isRecord(r.agent) || isRecord(r.human) || isRecord(r.decide)));
    const waits = waitingPick(b);
    const project = judged || waits ? grantedView(root, readProjectStrict(root), { env, home: homeDir }).project : null;
    // a pick that waits is the user's to make: the bake-off is dropped under it only when it was handed over
    const over = waits ? handedOver({ project, why, env }) : null;
    if (waits && !over && !judged) throw refusePending(aspect, 'dropping it is refused');
    const usersCall = () => fail(`a review judged "${aspect}" and the user picks under sourcing.reviewer human or both, so the agent does not drop it on its own`, 'bakeoff-user-picks', `let the user pick: pixelriver bakeoff review ${aspect}; or, if the user said to give it up, quote them: pixelriver bakeoff drop ${aspect} --why 'the user said "<their words>"'`);
    if (waits && !over) throw usersCall();
    let userWords = over?.userWords ?? null;
    if (judged && !over) {
      try {
        userWords = agentPickGate({ project, aspect, why, env }).userWords ?? null;
      } catch (err) {
        throw field(field(field(err, 'details'), 'error'), 'code') === 'bakeoff-user-picks' ? usersCall() : err;
      }
    }
    const was = b.data.status;
    for (const r of b.data.reviews) if (r.status === 'pending') r.status = 'replaced';
    b.data.status = 'dropped';
    b.data.dropped = { at: isoDateTime(now), why: reason, was, candidates: b.data.candidates.map((c) => c.label), ...(userWords ? { userWords } : {}) };
    save(b, homeDir);
    return { aspect, bakeoff: b.rel, dropped: b.data.dropped };
  });
}

/** The live bake-off for `show`: candidates with their license notes, reviews, decision. */
export function showBakeoff({ projectRoot, aspect }: { projectRoot: string; aspect: string }) {
  const root = requireProject(projectRoot);
  return lockCurrent(root, aspect, (b) => {
    sweepBakeoff(b); // packets no review needs any more go
    return showView(b);
  });
}

function showView(b: Live) {
  const d = b.data;
  return {
    aspect: d.aspect, bakeoff: b.rel, status: d.status, kind: d.kind, brief: d.brief, criteria: d.criteria, target: d.target, createdAt: d.createdAt,
    // a run candidate also names its recipe, revision, preset, variants and run
    candidates: d.candidates.map((c) => ({
      label: c.label, source: c.source, files: c.files.length, evidence: c.evidence.length, commercialClear: c.commercialClear, license: c.licenseNote,
      ...(c.run ? { run: { id: c.run.id, recipe: c.run.recipe.id, revision: c.run.recipe.revision, preset: c.run.preset, variants: c.run.variants } } : {}),
    })),
    // blind!: bakeoff.json as written (not validated on read): a review with an agent verdict was judged, so it has blind labels
    reviews: d.reviews.map((r) => ({ id: r.id, at: r.at, status: r.status, ...(r.status === 'judging' ? { running: reviewRunning(b, r), runner: r.runner ?? null } : {}), reviewer: r.reviewer, blind: r.blind?.labels, ...(r.agent ? { agent: agentSummary(r.agent, r.blind!.labels) } : {}), ...(r.human ? { human: r.human } : {}), ...(r.decide ? { decide: r.decide } : {}) })),
    decision: d.decision ?? null,
  };
}
