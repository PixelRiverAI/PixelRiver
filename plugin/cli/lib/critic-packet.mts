import { FRESH_JUDGE, HANDOFF_LINES } from './generation-core.mts';
export { HANDOFF_LINES };
// `pixelriver critic packet --round <n>`: the standard capture set a critic reads, in one predictable folder
// (.pixelriver/critic/r<n>/): the title and the real-time opening (about 3, 10 and 60 s after Start, from real input with no
// kit: the playtest-mode build of a Vite game, else the production build; the kit on with its clock running only for the
// game's bot or --start/--play steps that wait on its events) at the look sizes of the recorded orientation,
// the key states (declared setup scenarios injected in the playtest-mode build, one frame or a strip of frames each) at
// the same sizes, one contact sheet per screen with the sizes side by side, a sheet of everything, a sheet of the
// scenario gate's newest event captures, target-frame comparisons, the measured numbers (audio and its levels, errors,
// console warnings, renderer, pixel scale, the commit; pixel-art games also a 4x nearest-neighbour crop) and a brief stub
// that already holds the wiki sections (the Keep list, art direction and art learnings among them), the carried genre
// benchmark, a changes draft from git and the critic brief. Start input is checked: a start that did not leave the title
// (or opened a menu) says "start not confirmed" instead of claiming play began. A round made outside its budget window
// is warned about (budget.mts nextCriticRound; the scoped extra round after the cap: extraCriticRound).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { errorMessage, isRecord } from './guards.mts';
import { CliError, count } from './output.mts';
import { holdSince } from './owner-hold.mts';
import { analyzeFrame, decodePng, diffFrames, encodePng } from './png.mts';
import { findProjectRoot, readProject } from './project.mts';
import { budgetReport, criticRoundMinutes, withHold } from './budget.mts';
import { linkBelowScratch, PLUGIN_ROOT, toPosix } from './paths.mts';
import { PLAYWRIGHT_INSTALL_HINT, resolvePlaywright } from './resolve-playwright.mts';
import { canvasFiltersOf, canvasInfo, isPixelArt, launchChromium, pageCostText, playtestProject, prepareTarget, readCanvasFilters, retriedNote, stalledReason, starvedSession, starvedText, WEBGPU_INIT_SCRIPT } from './playtest.mts';
import type { CanvasFilter } from './playtest.mts';
import { closeWhenStuck, isViteProject, kitUrl, loaderOn, LOADER_WAIT_MS, openKitPage, PAGE_LOAD_MS, PAGE_SILENT_MS, runScript, runStep, servePreviewBuild, startLimit, stopsAnswering, stuckText, waitForKit, callKit } from './kit-driver.mts';
import { isBlank, judgeKeyPictures, launchForPictures, noGameRefusal, pictureFault, rendererName } from './picture-browser.mts';
import type { KeyPicture } from './picture-browser.mts';
import { describeStep, fileSafeName } from './scenario-spec.mts';
import type { parseScript } from './scenario-spec.mts';
import type { Browser, Page } from 'playwright';
import { nextCriticUse } from './checks-due.mts';
import { isBabylonLiteGame } from './kit.mts';
import { contextOptions, orientationNotes, orientationOf, parseSizes, SizeError, sizeRecord, VIEWPORTS } from './viewports.mts';
import { AUDIO_PROBE_SCRIPT, crispnessErrors, mergeWarnings, namedSoundCoverage, pixelScale, pixelScaleText, readAudioStats, SOFTWARE_RENDER_NOTE, summarizeAudio, warningsLine, watchPage } from './page-watch.mts';
import { ensureLocalDir } from './build-cache.mts';
import { composeWrapped, withNote, writeSheet } from './sheet.mts';
import { accentBrief, accentChecks, byShape, compareFiles, leadCapture, shapeNote, zoomFrame } from './compare.mts';
import { directionAccents } from './pixel-tools.mts';
import { LATEST_DIR, readLatest, SCENARIO_RUNS_DIR } from './evidence.mts';
import { briefCaps, criticLastAt, criticLog, isLookRound, readBriefText, readWikiPage, wikiRootFor } from './wiki.mts';
import { findGit, gitEnv, gitSync, repositoryFiltersOf } from './git-exec.mts';
import { learningsFor, wikiContext } from './wiki-owners.mts';
import { hitchBlock, hitchLine, newestGameChange } from './hitch.mts';
import { captureCloseups, closeupLines, diffImage, isStill, motionShare, sceneHeroJobs } from './closeups.mts';
import { cueLines, mixLevelsOf, mixLine } from './audio-mix.mts';
import type { MixLevels } from './audio-mix.mts';
import type { audioLevels } from './audio-levels.mts';
import { gameAudioFiles, loadReports, newestDeclared, reportBlocks, runAudioEvidence, scanReports } from './audio-coverage.mts';
import { capturePages, chromiumProcesses, pool } from './pool.mts';
import { closesPromptly } from './browser-close.mts';
import { holdBrowserRun, waitForBrowser } from './browser-run.mts';
import { imageInfo } from './glb.mts';
import { CENTER_TARGET, FIND_BUTTON, FIND_MARKER, PLAY_CHECK } from './critic-packet.page.mjs';
import type { PlayOverlay } from './critic-packet.page.mjs';
import type { RendererInfo } from './page-watch.mts';
import { capped } from './three-probe.mts';

export const PACKET_DIR = path.join('.pixelriver', 'critic');
/** Seconds after Start of the opening captures (critic-round.md: about 3, 10 and 60 s). */
export const DEFAULT_OPENING = Object.freeze([3, 10, 60]);
/** Key states captured when none are named: every declared setup scenario up to this many (a warning names the rest). */
export const MAX_STATES = 12;
export const MAX_TARGETS = 6;
/** Frames ticked after an injected state before its capture (one number, or a strip of up to MAX_STRIP). */
export const DEFAULT_STATE_FRAMES = 60;
export const MAX_STRIP = 6;
/** Commits listed in the brief's changes draft. */
export const MAX_CHANGES = 15;
/** The PixelRiver starters' own start markers, tried on the visible title screen before the button-text regex. */
export const START_MARKERS = Object.freeze(['[data-primary]', '[data-action="play"]', '[data-action="start"]']);
export const BENCHMARK_PLACEHOLDER = '<fill: two named games of the genre and, for each, one thing they do that this build does not>';
/** The scenario gate's newest captures put on the events sheet: scenarios (the rest are named in a note), shots per scenario. */
export const MAX_EVENT_SCENARIOS = 8;
export const MAX_EVENT_SHOTS = 4;
/** The pixel-art zoom: a crop of this many device pixels from the middle of the canvas, enlarged this many times. */
export const ZOOM_CROP = Object.freeze([240, 135]);
export const ZOOM_SCALE = 4;
/** art/direction.md sections the critic brief quotes (the rules a capture is judged by), each cut to ART_SECTION_MAX. */
export const ART_RULE_SECTIONS = Object.freeze(['Palette', 'Resolution and on-screen sizes', 'Silhouettes and readability', 'Shading and lighting', 'Avoid']);
const ART_SECTION_MAX = 1200;
/** Art learnings listed in the brief, and characters of each one's text. */
const ART_LEARNINGS_MAX = 6;
const LEARNING_TEXT_MAX = 300;
/** Flagged audio files named in the brief. */
const LEVELS_LISTED = 4;
const START_BUTTON = '^(play|start|new game|begin|continue|tap to (play|start)|press start)';
/** The first choice of a menu that Play opened: a first level, night, stage or mode, or another go button. */
const NEXT_BUTTON = String.raw`^(play|start|begin|continue|go\b|let'?s go|ready|(level|stage|night|world|day|round|chapter) 1\b|1-1\b|easy|normal|classic|story|campaign)`;
const TITLE_SETTLE_MS = 1500;
const STEP_SETTLE_MS = 700;
const MIN_CHANGE = 0.004;
/**
 * The most of the frame two opening shots may differ by and still be one repeating the other: none (no pixel past the
 * diff tolerance). Its own bar, never the start threshold (the title's motion): a small move between shots, one tile
 * of a puzzle or a 20 px hero, is play the critics should see.
 */
const REPEAT_MAX = 0;
/** A pass of the --play steps shorter than this waits out the rest, so a loop of clicks does not flood the page. */
const PLAY_MIN_PASS_MS = 250;
/** How the --play steps ran at one size: the steps, the passes completed, the first failure. */
type PlayRun = { steps: number; passes: number; error: string | null };
/** An opening shot no different from an earlier one: the shot it repeats and how much of the frame differs. */
type Repeat = { of: string; diff: number };
/**
 * The packet's warning when no --play was given and no shot repeats (repeatedScreens warns then): a game with its own
 * motion (an idle bob, drifting clouds) clears the repeat check, and the critics still see it untouched.
 */
const NO_PLAY_WARNING = 'no --play: after Start the opening got no input, so the play-* shots show the game left alone (any motion in them is its own, not play); give the game its play input with --play <steps.json> (keys held, clicks, taps, looped from Start), or declare a bot in definePlaytest({ bots }) for the packet to play it with, and run the packet again';
/** The start of the packet's loudest warning: the kit counted no game event after Start. */
export const DROVE_NOTHING = 'the opening drove nothing';
/**
 * The warning for an opening whose kit counted no game event after Start (`sizes`), with or without the game's bot:
 * the timed shots and strips show a game left alone or waiting, so its scores would track what an idle minute shows.
 */
export function droveNothingWarning(sizes: string[], seconds: number, bot: string | null): string {
  return `${DROVE_NOTHING}: no game event fired in the ${seconds} s after Start (${sizes.join(', ')})${bot ? ` although the "${bot}" bot ran` : ''}, so the play-* shots and strips show the game left alone or waiting: pass --start and --play <steps.json> with the game's own input (wait on its events with {"until": {"event": "<name>"}} instead of guessed sleeps), or declare a bot in definePlaytest({ bots }) that plays, and run the packet again`;
}
/** The start of the warning for opening shots that repeat an earlier one (repeatedScreens): nothing moved after Start. */
export const IDLE_OPENING = 'idle opening';
/** The warnings the packet puts first: nothing drove the opening, its shots repeat, or it got no input after Start. */
const loudWarning = (w: string) => w.startsWith(DROVE_NOTHING) || w.startsWith(`${IDLE_OPENING}:`) || w === NO_PLAY_WARNING;
/**
 * What drove the opening after Start, as the sheets and warnings say it: the --play steps in a loop, the game's bot (the
 * one the packet started, or one a --start step started), or nothing.
 */
export type AfterStart = { play: boolean; bot: string | null };
export function afterStartText(d: AfterStart): string {
  return d.play ? 'then the --play steps in a loop' : d.bot ? `then the game's "${d.bot}" bot` : 'no input after it';
}
const noPlayRun = (): PlayRun | null => null;
/** A motion strip: frames per timed shot (the shot and the ones after it), and the wall time between them. */
const MOTION_FRAMES = 6;
const MOTION_GAP_MS = 80;
/** At most this many strips after real input (--start and the first pass of --play), one at a time. */
const MAX_INPUT_STRIPS = 8;
/**
 * A timed shot taken more than this many seconds after its second is late: a packet warning names it, and its sheet
 * label gives the second it was taken at.
 */
export const LATE_SHOT_S = 1;
/** The step kinds that send the game input: a strip follows each of them (the timed shots get theirs anyway). */
const INPUT_KINDS: ReadonlySet<string> = new Set(['keys', 'click', 'tap', 'drag', 'pad', 'pointer', 'bot']);
/**
 * The kit steps an opening's --start and --play may use: `until` waits on wall time for a game event, an objective or a
 * state (a kit-synchronised opening instead of a guessed sleep), `bot` starts one of the game's bots. Neither pauses or
 * steps the clock, so the opening still runs the game's own loop in real time; with either, the opening runs the
 * playtest-mode build with the kit on and its clock running (see captureOpening `kit`).
 */
export const OPENING_KIT_STEPS: readonly string[] = Object.freeze(['until', 'bot']);
/** A key state's motion strip: frames after its last capture, each this many kit-stepped game frames after the one before. */
export const STATE_BURST_TICKS = 5;
/** A capture that timed out (Playwright's "Timeout 30000ms exceeded", a page that stopped answering): a stall, not a load failure. */
const CAPTURE_TIMEOUT = /Timeout \d+ ?ms exceeded|timed out|stopped answering/i;
/** Sound starts named in the brief (the rest are counted). */
const SOUNDS_LISTED = 40;
/**
 * A motion strip: after a timed shot (`shot`: play-<n>s) or after an input (`shot`: the step, `at`: seconds after Start,
 * negative before it), its file, the frames' times after the first, and the share of the frame that changes.
 */
type MotionStrip = { shot: string; file: string; afterMs: number[]; share: number; still: boolean; at?: number };
/**
 * A strip's frames as taken (the PNGs, their times after the first; `cut`: fewer than MOTION_FRAMES, the next timed
 * shot was due), before its image is made; `timed`: after a timed shot, not an input.
 */
type StripFrames = { shot: string; file: string; timed: boolean; bufs: Buffer[]; afterMs: number[]; cut: boolean; at?: number };
/** One screenshot of an opening: the PNG and the wall time its capture began (its turn in the opening's chain). */
type Shot = { buf: Buffer; began: number };
/** A named sound's start as the brief lists it: seconds after Start (negative: on the title), its name, how many. */
type SoundStartAt = { at: number; name: string; n: number };
const noMotion = (): MotionStrip[] => [];
const noMotionErrors = (): string[] => [];
/** Each timed shot's seconds after Start when it was taken (when its screenshot began). */
const noShotAt = (): Record<string, number> => ({});
/** The longest screenshot of an opening's page, in ms (null: the page took none). */
const noCaptureMs = (): number | null => null;
const noSounds = (): SoundStartAt[] | null => null;
const noRepeats = (): Record<string, Repeat> => ({});
/** An opening's shots by name: their files. */
const noShots = (): Record<string, string> => ({});
/** The bot that drove an opening (the game's own, started at Start), and whether the kit started it. */
type BotRun = { id: string; ok: boolean; error?: string };
const noBot = (): BotRun | null => null;
/** The game events of an opening with the kit (eventCount); null without the kit, which records none. */
type EventCount = ReturnType<typeof eventCount>;
const noEvents = (): EventCount | null => null;
/** Why a page that loaded stopped being captured (a screenshot or a page call that timed out); null: it did not. */
const noStall = (): string | null => null;
/** A screenshot step of --start or --play: its name, file, and seconds after Start (null: before Start). */
type ScriptShot = { name: string; file: string; at: number | null };
const noScriptShots = (): ScriptShot[] => [];
/**
 * Why an opening or a key state ran again alone: the first run's reason, how it ran beside the others, and the CSS
 * filters over the canvas the first run's page showed when it timed out (readCanvasFilters; only when it named any).
 */
type RetriedAlone = { firstReason: string | null; ran: string; canvasFilters?: CanvasFilter[] };
const noRetried = (): RetriedAlone | null => null;
/** One size's opening as captureOpening records it (packet.json openings[]). */
type OpeningRecord = {
  size: string; loadOk: boolean; kit: boolean;
  start: { method: string | null; detected: boolean; confirmed: boolean | null; text: string | null; steps: Array<{ step: string; ok?: boolean; error?: string; applied?: boolean; button?: string; marker?: string; target?: string; hit?: string | null; diff?: number; changed?: boolean }>; error?: string | null; centerHit?: string; unconfirmed?: string; threshold?: number; checks?: Array<{ at: number; diff: number; overlay?: PlayOverlay; startStill?: string }> };
  shots: Record<string, string>; shotAt: Record<string, number>; repeats: Record<string, Repeat>; play: PlayRun | null; bot: BotRun | null; events: EventCount | null;
  scriptShots: ScriptShot[]; motion: MotionStrip[]; motionErrors: string[]; motionCut: string[]; captureMs: number | null; sounds: SoundStartAt[] | null;
  consoleErrors: ReturnType<typeof watchPage>['consoleErrors']; consoleWarnings: ReturnType<typeof watchPage>['consoleWarnings']; pageErrors: ReturnType<typeof watchPage>['pageErrors']; failedRequests: ReturnType<typeof watchPage>['failedRequests'];
  audio: ReturnType<typeof summarizeAudio> | null; canvas: { x: number; y: number; width: number; height: number; pixelWidth: number; pixelHeight: number } | null; pixelScale: ReturnType<typeof pixelScale> | null;
  stalled: string | null; retriedAlone: RetriedAlone | null; error: string | null; lastFrameNonBlank?: boolean | null;
  /** The CSS filters over the canvas the stalled page showed (readCanvasFilters; only when it named any). */
  canvasFilters?: CanvasFilter[];
  /** The shots (title, play-<n>s) a loader still covered, each with the loader's words (kit-driver.mts loaderOn). */
  loaders?: Record<string, string>;
  /** Seconds after the load the title shot was taken at, when a loader or an empty page was waited out before it. */
  titleAfterS?: number;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

// The in-page helpers FIND_BUTTON, FIND_MARKER, CENTER_TARGET and PLAY_CHECK live in ./critic-packet.page.mjs (plain
// JavaScript, so their text ships as written; critic-packet.page.d.mts types them and declares the packet's marks on
// the game's page, the __pixelriverPacket* window globals).
const TEXT_SIG = () => String(document.body ? document.body.innerText : '').replace(/\s+/g, ' ').trim().slice(0, 4000);

/** Between two looks at a title that is not there yet. */
const TITLE_POLL_MS = 1000;
/** Whether a screenshot shows nothing yet (picture-browser.mts isBlank); one that does not decode is judged later, from its file. */
const isBlankShot = (png: Buffer) => {
  try {
    return isBlank(decodePng(png));
  } catch {
    return false;
  }
};

const fraction = (a: Buffer, b: Buffer) => {
  try {
    const fa = decodePng(a);
    const fb = decodePng(b);
    return diffFrames(fa, fb).changed / (fa.width * fa.height);
  } catch {
    return 1;
  }
};

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const secondsList = (checks: { at: number }[]) => checks.map((c) => `${c.at} s`).join(' and ');

/**
 * The share of the frame a start input must change, from the title's own motion between two of its shots (`idle`):
 * half again that motion, plus the least change that counts (MIN_CHANGE). Half again a busy title's motion can be more
 * than the whole frame (a band sweeping 68% of it between shots: 102.4%), which no start could clear, so the bar is
 * then all of the frame but MIN_CHANGE; it stays above the title's own motion, so a title that changes every pixel by
 * itself never has a start told from its pixels.
 */
export function startBar(idle: number): number {
  return Math.max(MIN_CHANGE, idle + MIN_CHANGE, Math.min(idle * 1.5 + MIN_CHANGE, 1 - MIN_CHANGE));
}

/**
 * Did play begin after the start input? Every early opening shot (about 3 and 10 s) must differ from the title by more
 * than the start threshold; a menu or dialog with buttons over the canvas, or the start button still on screen, in all
 * of them means it did not (one gone by 10 s, such as a tutorial card, is a start).
 */
export function startConfirmation(checks: { at: number; diff: number; overlay?: { element: string; buttons: string[]; over?: string }; startStill?: string }[], threshold: number): { confirmed: boolean | null; why?: string } {
  if (!checks.length) return { confirmed: null };
  const flat = checks.filter((c) => !(c.diff > threshold));
  if (flat.length) {
    const many = flat.length > 1;
    return { confirmed: false, why: `the ${secondsList(flat)} frame${many ? 's differ' : ' differs'} from the title by only ${flat.map((c) => pct(c.diff)).join(' and ')} (a start changes more than ${pct(threshold)})` };
  }
  if (checks.every((c) => c.overlay)) {
    const o = checks[checks.length - 1].overlay!;
    return { confirmed: false, why: `a menu or dialog with buttons covers the ${o.over ?? 'canvas'} at ${secondsList(checks)}: ${o.element} (${o.buttons.join(', ')})` };
  }
  if (checks.every((c) => c.startStill)) return { confirmed: false, why: `the start button "${checks[checks.length - 1].startStill}" is still on screen at ${secondsList(checks)}` };
  return { confirmed: true };
}

/**
 * Opening shots that repeat an earlier one. Each shot, in time order, is compared with the earlier shots kept so far;
 * one that differs from any of them by no more than `threshold` (default REPEAT_MAX: no pixel past the diff tolerance;
 * never the start threshold) shows nothing new, and is named with the shot it repeats and how much it differs.
 */
export function repeatedShots(names: string[], diff: (a: string, b: string) => number, threshold: number = REPEAT_MAX): Record<string, { of: string; diff: number }> {
  const kept: string[] = [];
  const out: Record<string, { of: string; diff: number }> = {};
  for (const name of names) {
    let hit: { of: string; diff: number } | null = null;
    for (const k of kept) {
      const d = diff(k, name);
      if (d <= threshold) {
        hit = { of: k, diff: Math.round(d * 10000) / 10000 };
        break;
      }
    }
    if (hit) out[name] = hit;
    else kept.push(name);
  }
  return out;
}

/**
 * The opening screens to leave off the sheets: a play-* screen whose shot repeats an earlier one (repeatedShots) at
 * every size that has it, and the warning that names them.
 */
export function repeatedScreens(openings: Array<{ size: string; shots: Record<string, string>; repeats?: Record<string, { of: string; diff: number }> }>, opening: number[], { play = false, bot = null }: { play?: boolean; bot?: string | null } = {}): { dropped: string[]; warning: string | null } {
  const names = [...opening].sort((a, b) => a - b).map((s) => `play-${s}s`);
  const dropped = names.filter((n) => {
    const taken = openings.filter((o) => o.shots[n]);
    return taken.length > 0 && taken.every((o) => o.repeats?.[n]);
  });
  if (!dropped.length) return { dropped, warning: null };
  const per = dropped.map((n) => {
    const hits = openings.flatMap((o) => (o.repeats?.[n] ? [o.repeats[n]] : []));
    const of = [...new Set(hits.map((h) => h.of))];
    const most = Math.max(...hits.map((h) => h.diff));
    return `${n} repeats ${of.join(' or ')} (${most > 0 ? `at most ${pct(most)} of the pixels differ` : 'the same frame'})`;
  });
  const why = play
    ? 'nothing moved although the --play steps ran: check that they reach the game (keys it reads, a click on its canvas)'
    : bot
      ? `nothing moved although the game's "${bot}" bot played: check that the bot acts on the game (definePlaytest({ bots })), or give the game play input with --play <steps.json> (keys held, clicks, taps, looped from Start)`
      : 'nothing moved with no input after Start: give the game play input with --play <steps.json> (keys held, clicks, taps, looped from Start), or declare a bot in definePlaytest({ bots }) for the packet to play it with, so the critics see motion';
  return { dropped, warning: `${IDLE_OPENING}: ${per.join('; ')} at every size, so ${dropped.length === 1 ? 'it is' : 'they are'} left off the sheets; ${why}` };
}

/**
 * A state named like one a critic must see: the end (win, lose, game over, victory, ending), a boss or finale, the last
 * life or a near-win, matched on the name's words ("last-life", "near_win", "bossFight").
 */
const KEY_STATE_WORDS = /^(?:end|ending|endgame|final|finale|boss|win|won|victory|lose|lost|loss|defeat|death|dead|gameover|over|last|near|climax|credits|outro)$/;

/** A state name's words, lower case: "last-life-wave-9" -> last, life, wave, 9; "bossFight" -> boss, fight. */
const stateWords = (name: string) => name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+|(?<=[a-z])(?=\d)|(?<=\d)(?=[a-z])/).filter(Boolean);

/**
 * The states `pickStates` keeps first when more than `max` are declared: the last declared, every one named like an
 * end, boss, finale, last life or near-win (KEY_STATE_WORDS), and the last of each numbered series of three or more
 * (wave-1 … wave-12: wave-12), in that order of weight.
 */
function keyStates(declared: string[]): string[] {
  const out = new Set<string>();
  const last = declared.at(-1);
  if (last !== undefined) out.add(last);
  for (const name of declared) if (stateWords(name).some((w) => KEY_STATE_WORDS.test(w))) out.add(name);
  const series = new Map<string, Array<{ name: string; n: number }>>();
  for (const name of declared) {
    const m = /^(.*?)(\d+)$/.exec(name);
    if (!m || !m[1]) continue;
    series.set(m[1], [...(series.get(m[1]) ?? []), { name, n: Number(m[2]) }]);
  }
  for (const members of series.values()) {
    if (members.length >= 3) out.add(members.reduce((a, b) => (b.n > a.n ? b : a)).name);
  }
  return [...out];
}

/**
 * The key states to capture: the requested ones the game declares (all of them, each with its own frames), or by
 * default every declared one up to `max`. With more declared, `max` spread over them, never a prefix: the key states
 * first (keyStates: the last declared, the end, boss, finale, last-life and near-win ones, each numbered series' last),
 * then an even sample of the rest, in declaration order; the others are named in `dropped` (never dropped silently).
 */
export function pickStates(declared: string[], requested: { name: string; frames?: number[] }[] | null, { max = MAX_STATES } = {}): { picked: { name: string; frames?: number[] }[]; dropped: string[]; unknown: string[] } {
  if (requested?.length) {
    const seen = new Set();
    const picked = [];
    const unknown = [];
    for (const r of requested) {
      if (seen.has(r.name)) continue;
      seen.add(r.name);
      if (declared.includes(r.name)) picked.push(r);
      else unknown.push(r.name);
    }
    return { picked, dropped: [], unknown };
  }
  if (declared.length <= max) return { picked: declared.map((name) => ({ name })), dropped: [], unknown: [] };
  const keep = new Set(keyStates(declared).slice(0, max));
  const rest = declared.filter((n) => !keep.has(n));
  const slots = max - keep.size;
  // an even sample of the rest, its first and last included: wave-1, wave-3, … over a numbered series
  for (let i = 0; i < slots; i++) keep.add(rest[slots === 1 ? 0 : Math.round((i * (rest.length - 1)) / (slots - 1))]);
  return { picked: declared.filter((n) => keep.has(n)).map((name) => ({ name })), dropped: declared.filter((n) => !keep.has(n)), unknown: [] };
}

/** Frames as a sorted list without repeats. */
const frameList = (f: unknown) => [...new Set((Array.isArray(f) ? f : [f]).map(Number))].filter((n) => Number.isInteger(n) && n >= 1).sort((a, b) => a - b);
/**
 * A state's capture name. A name that had to change to be a file name ends in a short hash of the real one, so
 * "boss fight" and "boss_fight" never write one file.
 */
export function stateShot(name: string) {
  const safe = name.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 50);
  return safe === name ? `state-${safe}` : `state-${safe}-${createHash('sha1').update(name).digest('hex').slice(0, 6)}`;
}

/**
 * The reduced environment the packet's git runs in (git-exec.mts gitEnv): no keys, no prompt, no pager, and no optional
 * lock (`git status` would otherwise take index.lock to refresh the index, and the packet runs while the agent keeps
 * committing).
 */
export { gitEnv };

/**
 * A read-only git runner for the project, or null (no `.git` at the project root, no git on PATH outside the project
 * and its work trees, or content filters of the repository that cannot be listed or switched off). Calls go through
 * git-exec.mts gitSync: paths unquoted, and no fsmonitor command, textconv filter, external diff or content filter of
 * the repository's own config runs; 5 s each.
 */
export function gitRunner(root: string, env: Record<string, string | undefined> = process.env): ((args: string[]) => { status: number; stdout: string }) | null {
  if (!existsSync(path.join(root, '.git'))) return null;
  const file = findGit(root, env);
  if (!file) return null;
  const filters = repositoryFiltersOf(root, file, env);
  if (filters === null) return null;
  return (args) => {
    const r = gitSync(file, root, args, { env, timeout: 5000, maxBuffer: 4 * 1024 * 1024, filters });
    return { status: r.error ? -1 : r.status ?? -1, stdout: r.stdout ?? '' };
  };
}

/**
 * The packet's hitch block (hitch.mts hitchBlock): the newest `pixelriver perf hitch` report, stale when a game file
 * changed after it. `partial: true` when the report reads as current only because the walk of the game's files
 * stopped at its entry limit (hitch.mts newestGameChange `partial`): a newer file may be among those it did not reach.
 * @param [opts] the newest game change (tests)
 */
export function packetHitch(root: string, { change = newestGameChange(root) }: { change?: { file: string; at: number; partial?: boolean } | null } = {}) {
  const h = hitchBlock(root, { changedAt: change?.at ?? null });
  return h && change?.partial && !h.stale ? { ...h, partial: true } : h;
}

/** The brief's hitch line (hitch.mts hitchLine); a block whose freshness check was partial says so. */
export function packetHitchLine(h: (NonNullable<ReturnType<typeof hitchBlock>> & { partial?: boolean }) | null | undefined) {
  const line = hitchLine(h ?? null);
  return h?.partial ? `${line}. Freshness: partial (the game has more files than the check walks, so a file changed after this report may not have been seen: measure again with \`pixelriver perf hitch\` when unsure)` : line;
}

/** The commit a packet is built from and whether the tree had uncommitted changes, or null. */
export function gitState(git: ReturnType<typeof gitRunner>) {
  if (!git) return null;
  const head = git(['rev-parse', 'HEAD']);
  if (head.status !== 0 || !/^[0-9a-f]{40}$/.test(head.stdout.trim())) return null;
  const st = git(['status', '--porcelain']);
  return { commit: head.stdout.trim(), dirty: st.status === 0 ? st.stdout.trim().length > 0 : null };
}

function readJson(file: string) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * The capture of one size a target frame is compared with: compare.mts leadCapture's rule, the one the target
 * check packet uses, so both packets compare a frame with the same capture. A frame named like a key state captured
 * at that size goes with that state's first frame, a title-* frame with the title capture, any other with the play
 * capture; null when there is none.
 * @param frame the target frame's file name
 * @param look the opening record of that size
 * @param states the key-state captures
 */
export function compareCapture(frame: string, look: { size: string; shots: Record<string, string> } | null | undefined, playShot: string | null, states: Array<{ state: string; size: string; ok: boolean; file: string | null }>): string | null {
  const atLook = (states ?? []).filter((s) => s.ok && s.file && s.size === look?.size).map((s): [string, string | null] => [s.state, s.file]);
  return leadCapture(path.parse(frame).name, { title: look?.shots?.title ?? null, play: playShot, states: atLook });
}

/**
 * The blind first read has four places. Keep the opening screen, play on desktop and the smallest supported
 * touch layout, and a consequence. A setup's first frame is the one with a matching HUD snapshot. Use the
 * remaining places for different states or an event before falling back to a later, changed opening frame.
 */
export function uiGlanceFiles(
  viewports: readonly Viewport[], orientation: string, playKey: string,
  openings: Pick<OpeningRecord, 'size' | 'shots' | 'start' | 'repeats'>[],
  states: Pick<CapturedState, 'size' | 'ok' | 'state' | 'file' | 'hud'>[], event?: string,
): string[] {
  const supported = viewports.filter((v) => !v.hasTouch || orientation === 'any' || v.orientation === orientation);
  const sizes = new Map(supported.map((v) => [v.id, v]));
  const usable = openings.filter((o) => sizes.has(o.size) && o.start.confirmed !== false);
  const runs = usable.filter((o) => o.shots[playKey]);
  const desktop = runs.find((o) => !sizes.get(o.size)?.hasTouch);
  const touch = supported.filter((v) => v.hasTouch).sort((a, b) => a.width * a.height - b.width * b.height);
  const compact = touch.map((v) => runs.find((o) => o.size === v.id)).find((o) => o !== undefined);
  const main = desktop ?? compact;
  const files = new Set<string>();
  const add = (file?: string | null) => { if (file && files.size < 4) files.add(file); };
  add(main?.shots.title ?? compact?.shots.title ?? usable.find((o) => o.shots.title)?.shots.title);
  add(desktop?.shots[playKey]);
  add(compact?.shots[playKey]);

  // A phone's opening can fail while its independent kit capture succeeds.
  const held = states.filter((s) => s.ok && s.file && sizes.has(s.size));
  const outcome = /^(?:result|results|end|ending|gameover|over|win|won|victory|lose|lost|loss|defeat|death)$/;
  const priority = (s: typeof held[number]) =>
    (!compact && sizes.get(s.size)?.hasTouch ? 4 : 0) + (s.hud ? 2 : 0) + Number(stateWords(s.state).some((w) => outcome.test(w)));
  const distinct = new Set<string>();
  for (const s of held.sort((a, b) => priority(b) - priority(a))) {
    if (files.size === 4) break;
    if (!distinct.has(s.state)) add(s.file);
    distinct.add(s.state);
  }
  add(event);
  if (main && files.size < 4) {
    const last = Object.keys(main.shots).reverse().find((name) => name.startsWith('play-') && !main.repeats?.[name]);
    if (last) add(main.shots[last]);
  }
  return [...files];
}

/** The screens of the swap test (`pixelriver guide ui-review`), by the names a scenario gives their screenshots. */
export const SWAP_SCREENS = Object.freeze(['title', 'pause', 'settings']);

/**
 * The swap test's pictures, in SWAP_SCREENS order: the newest captures passing scenarios took under those names
 * (`<scenario>-pause.png`, or with a size behind it), and the opening's title where no scenario shows one. `missing` names
 * the screens nothing shows.
 */
export function uiSwapFiles(root: string, title: string | null): { files: string[]; missing: string[] } {
  const dir = path.join(root, SCENARIO_RUNS_DIR, LATEST_DIR);
  const sizes = VIEWPORTS.map((v) => `-${v.id}`);
  const shown = new Map<string, string>();
  for (const r of readLatest(root)?.results ?? []) {
    if (r?.status !== 'pass' || !Array.isArray(r.screenshots)) continue;
    for (const s of r.screenshots) {
      const screen = SWAP_SCREENS.find((k) => ['', ...sizes].some((z) => s === `${r.name}-${k}${z}.png`));
      const file = screen && path.join(dir, path.basename(s));
      if (file && !shown.has(screen) && existsSync(file)) shown.set(screen, file);
    }
  }
  if (title && !shown.has('title')) shown.set('title', title);
  return { files: SWAP_SCREENS.flatMap((k) => shown.get(k) ?? []), missing: SWAP_SCREENS.filter((k) => !shown.has(k)) };
}

/**
 * The brief's "Changes built since round N-1" draft: `git log --oneline` since the previous packet's commit (else its
 * time), at most MAX_CHANGES lines, for the agent to rewrite.
 */
export function changesDraft(root: string, round: number, { git = gitRunner(root), current = null }: { git?: ReturnType<typeof gitRunner>; current?: ReturnType<typeof gitState> } = {}): string[] {
  const prev = round - 1;
  const packet = readJson(path.join(root, PACKET_DIR, `r${prev}`, 'packet.json'));
  if (!packet) return [`(no round ${prev} packet to draft from: list what changed since round ${prev}, by dimension)`];
  if (!git) return [`(no git history to draft from: list what changed since round ${prev}'s packet at ${packet.at ?? 'its time'}, by dimension)`];
  const tries = [];
  // packet.json is a file in the checkout: only a commit sha goes into git's arguments, never an option
  const commit = typeof packet.git?.commit === 'string' && /^[0-9a-f]{7,64}$/i.test(packet.git.commit) ? packet.git.commit : null;
  if (commit) tries.push({ args: [`${commit}..HEAD`], label: `git log --oneline ${commit.slice(0, 7)}..HEAD` });
  if (packet.at) tries.push({ args: [`--since=${packet.at}`], label: `git log --oneline --since=${packet.at}` });
  for (const t of tries) {
    const r = git(['log', '--oneline', '--no-decorate', '-n', String(MAX_CHANGES + 1), ...t.args]);
    if (r.status !== 0) continue;
    const commits = r.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const out = commits.length
      ? [`Draft from \`${t.label}\` (the commits since round ${prev}'s packet): rewrite it as what a player would notice, by dimension, then delete this line.`, '', ...commits.slice(0, MAX_CHANGES).map((c) => `- ${c}`), ...(commits.length > MAX_CHANGES ? [`- … and more (\`${t.label}\`)`] : [])]
      : [`No commit since round ${prev}'s packet (\`${t.label}\` is empty): list what changed, or say that nothing did.`];
    if (current?.dirty) out.push('', 'This packet also built uncommitted changes: add them.');
    return out;
  }
  return [`(git log found no history since round ${prev}'s packet: list what changed, by dimension)`];
}

/** Files that are art an asset script draws or exports: images, sprite sources and models. */
const ART_FILE_RE = /\.(?:png|jpe?g|webp|gif|svg|ase|aseprite|psd|glb|gltf|ktx2)$/i;
/**
 * Source files where art drawn in code at load lives (code-art.md section 2, pixel-kit.md "draw at load"): its redraw
 * changes only these.
 */
const CODE_FILE_RE = /\.(?:[cm]?[jt]sx?|vue|svelte|glsl|wgsl|frag|vert)$/i;
/** Files of each kind listed in the brief at most. */
const MAX_ART_CHANGES = 20;
/** PixelRiver's own folders (.pixelriver/, pixelriver/: captures, the wiki's target images), never the game's art. */
const OWN_DIR_RE = /^\.?pixelriver\//;

/** The art and source files changed since the previous round's packet (artChanges). */
export type ArtChanges = { since: string; files: string[]; code: string[]; shipsArt: boolean | null };

/** Paths from a `git ... -z` listing: NUL-separated, never quoted (a non-ASCII name comes through as it is). */
const zPaths = (stdout: string): string[] => stdout.split('\0').filter(Boolean);

/**
 * What changed since the previous round's packet commit, committed or not, new files included, PixelRiver's own
 * folders left out: `files`, the art files (images, sprite sources, models); `code`, the source files (where art drawn
 * in code at load is redrawn); `shipsArt`, whether the game has any art file at all (false: its art is drawn in code;
 * null: not known). Null when it cannot be known: round 1, no git, no previous packet or no commit in it.
 */
export function artChanges(root: string, round: number, { git = gitRunner(root) }: { git?: ((args: string[]) => { status: number; stdout: string }) | null } = {}): ArtChanges | null {
  if (!Number.isInteger(round) || round < 2 || !git) return null;
  const packet = readJson(path.join(root, PACKET_DIR, `r${round - 1}`, 'packet.json'));
  // packet.json is a file in the checkout: only a commit sha goes into git's arguments, never an option
  const commit = typeof packet?.git?.commit === 'string' && /^[0-9a-f]{7,64}$/i.test(packet.git.commit) ? packet.git.commit : null;
  if (!commit) return null;
  const changed = git(['diff', '--name-only', '-z', '--no-renames', commit, '--']);
  if (changed.status !== 0) return null;
  const added = git(['ls-files', '-z', '--others', '--exclude-standard']);
  const untracked = added.status === 0 ? zPaths(added.stdout) : [];
  const all = [...new Set([...zPaths(changed.stdout), ...untracked])].filter((l) => !OWN_DIR_RE.test(l)).sort();
  const files = all.filter((l) => ART_FILE_RE.test(l));
  const code = all.filter((l) => CODE_FILE_RE.test(l));
  const tracked = git(['ls-files', '-z']);
  const shipsArt = tracked.status === 0 ? [...zPaths(tracked.stdout), ...untracked].some((l) => ART_FILE_RE.test(l) && !OWN_DIR_RE.test(l)) : files.length ? true : null;
  return { since: commit.slice(0, 7), files, code, shipsArt };
}

/** `n kinds: a, b, and k more`, or `no kind`. */
const fileList = (list: string[], kind: string): string => {
  if (!list.length) return `no ${kind}`;
  const shown = list.slice(0, MAX_ART_CHANGES).map((f) => `\`${f}\``).join(', ');
  return `${count(list.length, kind)}: ${shown}${list.length > MAX_ART_CHANGES ? `, and ${list.length - MAX_ART_CHANGES} more` : ''}`;
};

/**
 * The brief's line on the art changed since the last round: the next round checks a look flaw's asset was redrawn
 * where it is made (an art file re-exported, or the draw function of art drawn in code at load), not patched over.
 */
export function artChangesLine(a: ArtChanges | null, round: number): string {
  const prev = round - 1;
  const patched = 'a tint, an overlay or a second layer drawn over it at runtime fixes nothing: score the asset as it looks';
  const drawnInCode = `The game ships no art files: its art is drawn in code at load. A look flaw round ${prev} named on an art asset (a sprite, a background layer, a prop) is fixed by redrawing it in its draw function: open that draw function (its file should be listed above) and check the drawing itself changed; ${patched}.`;
  const either = `A look flaw round ${prev} named on an art asset (a sprite, a background layer, a prop) is fixed where the asset is made: an image file is redrawn by its art script and re-exported, so it should be listed as an art file; art drawn in code at load is redrawn in its draw function, whose source file should be listed. One whose image file is not listed, or whose draw function was not redrawn, was patched at runtime: ${patched}.`;
  if (!a) return `- Art changed since round ${prev}: not known (no round ${prev} packet commit or no git history). ${either}`;
  const head = `- Art changed since round ${prev}'s packet (commit ${a.since}, committed or not)`;
  if (a.shipsArt === false) return `${head}: no art file (the game ships none); ${fileList(a.code, 'source file')}. ${drawnInCode}`;
  return `${head}: ${fileList(a.files, 'art file')}; ${fileList(a.code, 'source file')}. ${either}`;
}

/** The brief's art line for a packet from round 2 on (artChangesLine), else null. */
function artChangesFor(root: string, p: unknown, git: ((args: string[]) => { status: number; stdout: string }) | null): string | null {
  const round = typeof p === 'object' && p !== null && 'round' in p && typeof p.round === 'number' ? p.round : null;
  return round !== null && round > 1 ? artChangesLine(artChanges(root, round, { git }), round) : null;
}

const stripComments = (s: unknown) => String(s ?? '').replace(/<!--[^]*?-->/g, '').trim();
const filled = (s: unknown) => {
  const t = stripComments(s);
  return t && !/<fill:/i.test(t) && !/^\(no "## /.test(t) ? t : null;
};

/** The filled genre benchmark of a brief (marked block or plain section), or null. */
export function benchmarkOf(text: unknown) {
  if (!text) return null;
  const block = briefParts(text).find((p) => p.id === 'benchmark');
  const body = block ? markdownSection(block.body, 'Genre benchmark') ?? block.body : markdownSection(text, 'Genre benchmark');
  return filled(body);
}

/**
 * Where a new brief's genre benchmark comes from: the newest earlier round's brief that has one filled, else a
 * "Genre benchmark" section in the wiki's design/concept.md, else the placeholder. `wiki` is the game's wiki
 * (wiki-owners.mts wikiContext: project.json `paths.wiki`, else pixelriver/wiki).
 */
export function benchmarkSource(root: string, round: number, wiki = wikiContext(root)): { text: string; from: string | null } {
  for (let r = round - 1; r >= 1; r--) {
    const text = benchmarkOf(readText(path.join(root, PACKET_DIR, `r${r}`, 'brief.md')));
    if (text) return { text, from: `.pixelriver/critic/r${r}/brief.md` };
  }
  const concept = filled(markdownSection(readText(path.join(wiki.wikiRoot, 'design', 'concept.md')), 'Genre benchmark'));
  if (concept) return { text: concept, from: `${wiki.wikiRel}/design/concept.md` };
  return { text: BENCHMARK_PLACEHOLDER, from: null };
}

// brief.md blocks: the packet rewrites what is between its markers on a same-round re-run.
/** A part of a brief: a run of text, or a marked block (its id, attributes and body, and its text with the markers). */
type BriefPart = { text: string; id?: undefined; attrs?: undefined; body?: undefined } | { text: string; id: string; attrs: Record<string, string>; body: string };
const BEGIN_RE = /^<!-- pixelriver:begin ([a-z][a-z0-9-]*)((?: [a-z]+=[^\s]+)*) -->\s*$/;
const hashOf = (body: unknown) => createHash('sha1').update(String(body).replace(/\r\n/g, '\n').trim()).digest('hex').slice(0, 10);
const markBlock = (id: string, lines: string[], attrs = '') => [`<!-- pixelriver:begin ${id}${attrs} -->`, ...lines, `<!-- pixelriver:end ${id} -->`];

/** A brief as text runs and marked blocks; joining every part's text with "\n" gives the file back. */
function briefParts(text: unknown): BriefPart[] {
  const lines = String(text ?? '').split(/\r?\n/);
  const parts: BriefPart[] = [];
  let run: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = BEGIN_RE.exec(lines[i]);
    const end = m ? lines.findIndex((l, j) => j > i && l.trim() === `<!-- pixelriver:end ${m[1]} -->`) : -1;
    if (!m || end < 0) {
      run.push(lines[i]);
      continue;
    }
    if (run.length) parts.push({ text: run.join('\n') });
    run = [];
    const attrs = Object.fromEntries([...m[2].matchAll(/ ([a-z]+)=([^\s]+)/g)].map((a) => [a[1], a[2]]));
    parts.push({ id: m[1], attrs, body: lines.slice(i + 1, end).join('\n'), text: lines.slice(i, end + 1).join('\n') });
    i = end;
  }
  if (run.length) parts.push({ text: run.join('\n') });
  return parts;
}

/**
 * A same-round re-run: the old brief with each marked block replaced by the new one, except a filled genre benchmark
 * and a changes draft the agent edited; text outside the blocks stays. Null when the old brief has no blocks.
 */
export function mergeBrief(oldText: unknown, newText: unknown) {
  const old = briefParts(oldText);
  if (!old.some((p) => p.id)) return null;
  const fresh = new Map(briefParts(newText).filter((p) => p.id).map((p) => [p.id, p]));
  const keep = (p: BriefPart) => (p.id === 'benchmark' && benchmarkOf(p.text)) || (p.id === 'changes' && p.attrs.draft !== hashOf(p.body));
  const used = new Set();
  const out = [];
  for (const p of old) {
    if (!p.id) out.push(p.text);
    else if (fresh.has(p.id) && !used.has(p.id)) {
      used.add(p.id);
      out.push(keep(p) ? p.text : fresh.get(p.id)!.text);
    }
  }
  const missing = [...fresh.values()].filter((p) => !used.has(p.id)).map((p) => p.text);
  const text = out.join('\n');
  return missing.length ? `${text.replace(/\s+$/, '')}\n\n${missing.join('\n\n')}\n` : text;
}

/** Read a markdown section (`## Heading` up to the next heading of the same or a higher level). */
export function markdownSection(text: unknown, heading: string) {
  const lines = String(text ?? '').split(/\r?\n/);
  const re = new RegExp(`^(#{2,3})\\s+${heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i');
  const start = lines.findIndex((l) => re.test(l));
  if (start < 0) return null;
  const level = re.exec(lines[start])![1].length;
  const out = [];
  for (let i = start + 1; i < lines.length; i++) {
    const m = /^(#{1,6})\s/.exec(lines[i]);
    if (m && m[1].length <= level) break;
    out.push(lines[i]);
  }
  const body = out.join('\n').trim();
  return body || null;
}

/**
 * The `### Round <n>` block of polish/juice.md's `## Critic pass` with the highest n, whatever the file order;
 * on a tie (a round re-scored and logged again) the later block. `before`: only rounds below it (a re-run of a round
 * already logged shows the round before, not its own scores).
 */
export function lastRoundBlock(juice: unknown, { before = Infinity } = {}) {
  // the headings wiki.mts criticLog reads: a "Critic pass" heading (with any words after it) and a deeper "Round <n>"
  const lines = String(juice ?? '').split(/\r?\n/);
  const start = lines.findIndex((l) => /^#{2,3}\s+critic pass\b/i.test(l));
  if (start < 0) return null;
  const level = /^(#+)/.exec(lines[start])![1].length;
  const end = lines.findIndex((l, i) => i > start && (/^(#{1,6})\s/.exec(l)?.[1].length ?? 7) <= level);
  const section = lines.slice(start + 1, end < 0 ? lines.length : end).join('\n').trim();
  if (!section) return null;
  const ROUND = new RegExp(`^#{${level + 1},6}\\s+Round\\s+(\\d+)`, 'i');
  const n = (p: string) => Number(ROUND.exec(p)![1]);
  const parts = section.split(new RegExp(`^(?=#{${level + 1},6}\\s+Round\\s+\\d+)`, 'im')).filter((p) => ROUND.test(p) && n(p) < before);
  if (!parts.length) return null;
  return parts.reduce((best, p) => (n(p) >= n(best) ? p : best)).trim();
}

// ---------------------------------------------------------------------------------------------
// The critic's handoff: next to the scores, how far the critic got and the one fun issue and one bug that matter
// most. Two critics scoring 7.5 say little when one beat the boss and one only reached it.

const HANDOFF_RE = {
  depth: /^\s*(?:[-*+]\s+)?(?:\*\*|__)?depth(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(\S.*)$/i,
  topFun: /^\s*(?:[-*+]\s+)?(?:\*\*|__)?top\s+fun(?:\s+issue)?(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(\S.*)$/i,
  topBug: /^\s*(?:[-*+]\s+)?(?:\*\*|__)?top\s+bug(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(\S.*)$/i,
  ownRun: /^\s*(?:[-*+]\s+)?(?:\*\*|__)?own\s+run(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(\S.*)$/i,
};
/** The critic's clock line: "Elapsed: 3 of 10 min" (agents/critic.md, the time box). */
const CRITIC_ELAPSED_RE = /\belapsed\b\W*(\d+(?:\.\d+)?)\s*(?:min(?:utes?)?\s*)?(?:of|\/)\s*(\d+(?:\.\d+)?)\s*min/i;
/**
 * An "Own run:" clause that says no run was played: it opens with none, nothing, n/a or skipped, is a bare "no", or
 * opens with "no run", "no live run", "no playtest" (NO_RUN_START_RE), or says so anywhere with a verb: "I did not run
 * a playtest of my own", "didn't get to play", "never played", "made no run", "not run" (NO_RUN_ANY_RE). A "no run…"
 * later in the clause is the run's own words ("5-minute run with no run-time errors"). The same two in
 * workflows/critic-round.js.
 */
const NO_RUN_START_RE = /^(?:(?:none|nothing|nil|n\/a|skipped)\b|no$|no\s+(?:own\s+|live\s+|real\s+)?(?:run|play|playtest|playthrough)s?(?![-\w]))/i;
const NO_RUN_ANY_RE = /\b(?:did|could|would)\s*n[o']?t\s+(?:get\s+to\s+|have\s+time\s+to\s+)?(?:play|run|do\s+an?\s+(?:own\s+)?run)\b|\b(?:unable|was\s*n[o']?t\s+able|no\s+time)\s+to\s+(?:play|run)\b|\bnever\s+(?:played|got\s+to\s+play|ran\s+(?:a|my|one|it|the\s+game)\b)|\bnot\s+(?:run|played)\b|\b(?:made|had|did|played|ran)\s+no\s+(?:own\s+|live\s+|real\s+)?(?:run|play|playtest|playthrough)s?(?![-\w])/i;
/**
 * An ending seen only where a setup put it: "(injected)", "only in the victory scenario capture", "in a key state",
 * "in a setup capture". Such an end screen is no ending reached in play.
 */
const INJECTED_ENDING_RE = /\binjected\b|\bsetup\b|\bkey[- ]states?\b|\bscenario\s+captures?\b|\bstate\s+captures?\b/gi;

/**
 * "…; ending: seen" / "ending: not seen" / "ending seen" in a depth text: true, false, or null when it does not say. An
 * ending seen only in an injected setup ("ending: seen (injected)", "seen only in a scenario capture") is false.
 */
export function endingSeen(text: string) {
  const t = String(text ?? '');
  const m = /\bending\b\s*[:=-]?\s*(not\s+seen|unseen|no|never|seen|yes|reached|not\s+reached)\b/i.exec(t);
  if (!m) return null;
  if (/^(?:not|unseen|no|never)/i.test(m[1])) return false;
  // where it was seen follows the word (a setup named earlier in the text may be the furthest point's own words)
  return !injectedEnding(t.slice(m.index)) && !/\binjected\b/i.test(t);
}

/** Does a depth text say its ending was seen only in an injected setup? */
const injectedEnding = (text: string) => new RegExp(INJECTED_ENDING_RE.source, 'i').test(text);

/**
 * Did a critic's "Own run:" line name a run it played? Read from its first clause (up to a `;`, `,`, `:`, a bracket, a
 * dash or a full stop) with quotes, backticks and emphasis taken out, so `"none"`, `(none)`, `*none*` and "I did not run
 * a playtest of my own" are no run, a bracketed aside ("two runs (no run reached the boss)") is not the first clause,
 * and an empty or punctuation-only line is none either.
 */
export function playedOwnRun(ownRun: string | null | undefined) {
  if (typeof ownRun !== 'string') return false;
  const bare = ownRun.replace(/["'`*_‘’“”]/g, '');
  const clause = bare.split(/[;,:–—()[\]{}<>]|\.(?:\s|$)|\s-\s/).map((c) => c.replace(/\s+/g, ' ').trim()).find((c) => /\w/.test(c));
  return clause !== undefined && !NO_RUN_START_RE.test(clause) && !NO_RUN_ANY_RE.test(clause);
}

/** A critic's handoff as criticHandoffOf reads it. */
export type CriticHandoff = {
  depth: { furthest: string; endingSeen: boolean | null; injected?: true } | null; topFun: string | null; topBug: string | null;
  ownRun?: string; elapsed?: { used: number; box: number };
};

/**
 * A critic's handoff from its scores file or answer text: `{ depth: { furthest, endingSeen }, topFun, topBug }`, each
 * null when missing (the last line of each kind counts), plus `ownRun` (its "Own run:" line) and `elapsed` (its
 * "Elapsed: <m> of <box> min" line) when written. An ending said seen but only in an injected setup is not seen
 * (`injected`). Null when none of the four handoff lines is there.
 */
export function criticHandoffOf(text: string): CriticHandoff | null {
  const out: CriticHandoff = { depth: null, topFun: null, topBug: null };
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    let m = HANDOFF_RE.depth.exec(line);
    if (m) {
      const value = m[1].replace(/(?:\*\*|__)\s*$/, '').trim();
      const seen = endingSeen(value);
      const injected = seen === false && endingSeen(value.replace(INJECTED_ENDING_RE, '')) === true;
      out.depth = { furthest: value.replace(/\s*[;,]\s*ending\b.*$/i, '').trim() || value, endingSeen: seen, ...(injected ? { injected: true as const } : {}) };
      continue;
    }
    const e = CRITIC_ELAPSED_RE.exec(line.replace(/[`*_]/g, ''));
    if (e) out.elapsed = { used: Number(e[1]), box: Number(e[2]) };
    if ((m = HANDOFF_RE.topFun.exec(line))) out.topFun = m[1].replace(/(?:\*\*|__)\s*$/, '').trim();
    else if ((m = HANDOFF_RE.topBug.exec(line))) out.topBug = m[1].replace(/(?:\*\*|__)\s*$/, '').trim();
    else if ((m = HANDOFF_RE.ownRun.exec(line))) out.ownRun = m[1].replace(/(?:\*\*|__)\s*$/, '').trim();
  }
  return out.depth || out.topFun || out.topBug || out.ownRun !== undefined ? out : null;
}

/** One handoff as a line: "reached <furthest> (ending seen|not seen); top fun: …; top bug: …[; own run: …]". */
export function handoffText(h: { depth?: { furthest: string; endingSeen: boolean | null; injected?: boolean } | null; topFun?: string | null; topBug?: string | null; ownRun?: string } | null) {
  if (!h) return 'no handoff (depth, top fun issue, top bug) written';
  const ending = h.depth?.endingSeen === true ? 'ending seen' : h.depth?.injected ? 'ending not seen: only in an injected setup' : h.depth?.endingSeen === false ? 'ending not seen' : 'ending not said';
  const run = h.ownRun === undefined ? [] : [`own run: ${playedOwnRun(h.ownRun) ? h.ownRun : 'none'}`];
  return [h.depth ? `reached ${h.depth.furthest} (${ending})` : 'depth not said', `top fun: ${h.topFun ?? 'not said'}`, `top bug: ${h.topBug ?? 'not said'}`, ...run].join('; ');
}

/** The critic brief from the shipped recipe (critic-round.md section 2), so the packet and the recipe never drift. */
export function criticBriefText(file = path.join(PLUGIN_ROOT, 'skills', 'pixelriver-build', 'references', 'critic-round.md'), { round = null, minutes = null }: { round?: number | null; minutes?: number | null } = {}) {
  try {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    const start = lines.findIndex((l) => /^##\s+2\b/.test(l));
    if (start < 0) return null;
    let end = lines.findIndex((l, i) => i > start && /^##\s+\d/.test(l));
    if (end < 0) end = lines.length;
    const sec = lines.slice(start + 1, end);
    // the critic's part only: the quoted brief, then the dimension definitions (the builder's how-to-run text stays out)
    const quote = sec.filter((l) => /^>/.test(l));
    const defs = sec.findIndex((l) => /^The definitions are/.test(l));
    const picked = quote.length && defs >= 0 ? [...quote, '', ...sec.slice(defs)] : sec;
    let text = picked.join('\n').trim();
    if (Number.isInteger(round)) text = text.replace(/<n>/g, String(round));
    if (Number.isFinite(minutes)) text = text.replace(/<N> minutes/g, `${minutes} minutes`);
    return text || null;
  } catch {
    return null;
  }
}

function readText(file: string) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** Title, then Start through real input, then shots at each opening second, at one size (production path, no kit). */
/** One look size, as parseSizes gives it. */
type Viewport = ReturnType<typeof parseSizes>[number];
/** Parsed steps (a --start or --play script). */
type Steps = ReturnType<typeof parseScript>['steps'];

/**
 * One size's opening: the title, Start (the --start steps, else the first input that changes the frame), the timed shots
 * at the `opening` seconds after Start with the --play steps looped beside them (or, with `bot`, the game's bot started
 * at Start), and with `motion` the strips after the timed shots and the first inputs (never one that would make a timed
 * shot late; an input's strip is taken whole or not at all). `kit`: the playtest-mode build with the kit on and its
 * clock running on wall time, for a bot or a script that waits on game events (OPENING_KIT_STEPS); the input stays real
 * input on wall time, and the game events the opening fired are counted. A screenshot step of --start or --play goes
 * through the opening's one screenshot chain. `readyMs`: how long the game may take to start (kit-driver.mts
 * startLimit). The record packet.json keeps.
 */
export async function captureOpening(browser: Browser, url: string, vp: Viewport, { shotsDir, opening, start, play = null, motion = false, kit = false, bot = null, readyMs = 0 }: { shotsDir: string; opening: number[]; start: Steps | null; play?: Steps | null; motion?: boolean; kit?: boolean; bot?: string | null; readyMs?: number }) {
  const rec: OpeningRecord = { size: vp.id, loadOk: false, kit, start: { method: null, detected: false, confirmed: null, text: null, steps: [] }, shots: noShots(), shotAt: noShotAt(), repeats: noRepeats(), play: noPlayRun(), bot: noBot(), events: noEvents(), scriptShots: noScriptShots(), motion: noMotion(), motionErrors: noMotionErrors(), motionCut: noMotionErrors(), captureMs: noCaptureMs(), sounds: noSounds(), consoleErrors: [], consoleWarnings: [], pageErrors: [], failedRequests: [], audio: null, canvas: null, pixelScale: null, stalled: noStall(), retriedAlone: noRetried(), error: null };
  const ctx = await browser.newContext(contextOptions(vp));
  // the --play loop (drivePlay) is told to stop in `finally` too: a shot that throws must not leave it running
  const stopPlay = { done: false };
  let driving: Promise<void> | null = null;
  // the page, for the catch: one that timed out is asked for the CSS filters over its canvas before it closes
  let opened: Page | null = null;
  // a page the game's own code holds for good is closed, so the opening always ends
  let guard: ReturnType<typeof closeWhenStuck> | null = null;
  try {
    await ctx.addInitScript({ content: AUDIO_PROBE_SCRIPT });
    const page = await ctx.newPage();
    opened = page;
    guard = closeWhenStuck(page);
    const watch = watchPage(page);
    page.on('dialog', (d) => d.dismiss().catch(() => {}));
    try {
      const resp = await page.goto(kit ? kitUrl(url, { seed: 1, paused: false }) : url, { waitUntil: 'load', timeout: Math.max(PAGE_LOAD_MS, readyMs) });
      rec.loadOk = resp ? resp.ok() : true;
    } catch (err) {
      rec.error = `load failed: ${String(errorMessage(err) ?? err).split('\n')[0]}`;
      return rec;
    }
    // the kit installs with the game: its bots and events are there once it is ready (its clock runs from load)
    if (kit) await waitForKit(page, readyMs || undefined);
    await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
    await sleep(TITLE_SETTLE_MS);
    // Every screenshot of the opening goes through this one chain, one after another (as Playwright takes a page's
    // screenshots anyway), so the code knows what is ahead of each. A capture is timed from its turn, not from when it
    // was asked for: the longest so far is what the next one is expected to take.
    let chain: Promise<unknown> = Promise.resolve();
    const queued = <T,>(task: () => Promise<T>): Promise<T> => {
      const run = chain.then(task);
      chain = run.catch(() => {});
      return run;
    };
    let captureMs = 0;
    const screenshot = async (): Promise<Shot> => {
      const began = Date.now();
      const buf = await page.screenshot({ type: 'png' });
      captureMs = Math.max(captureMs, Date.now() - began);
      return { buf, began };
    };
    // the next timed shot's wall time once they are scheduled (a timed shot's turn moves it to the one after)
    let nextShotAt: number | null = null;
    // a strip's frame, weighed when its turn comes: taken only if it will be back before the next timed second, so a
    // strip never pushes a play-<n>s shot past it (null: not taken)
    const frame = () => queued(async (): Promise<Shot | null> => (nextShotAt !== null && nextShotAt - Date.now() < captureMs ? null : screenshot()));
    const raw = async () => (await queued(screenshot)).buf;
    const shoot = async (name: string, then?: { next: number | null }) => {
      const shot = await queued(() => {
        if (then) nextShotAt = then.next;
        return screenshot();
      });
      const file = path.join(shotsDir, `${name}-${vp.id}.png`);
      writeFileSync(file, shot.buf);
      rec.shots[name] = file;
      return shot;
    };
    // the strips' frames, made into images once the timed shots are taken (decoding them between shots would delay those)
    const strips: StripFrames[] = [];
    // a strip after each real input (first size only, one at a time, at most MAX_INPUT_STRIPS): taken beside the
    // input, never awaited by it, so the start script's and the play loop's wall-clock timing stays as written. Whole
    // or not at all: it starts only when all its frames will be back before the next timed shot (inputStripFits), and
    // one cut short anyway (a screenshot slower than the ones before) is dropped and named, never kept half-taken.
    let inputStrip: Promise<void> | null = null;
    let inputStrips = 0;
    let startAt: number | null = null;
    const afterInput = (label: string, slug: string) => {
      if (!motion || inputStrips >= MAX_INPUT_STRIPS) return;
      if (inputStrip) {
        rec.motionCut.push(`${label}: not taken (the strip after an earlier input was still being taken)`);
        return;
      }
      const at = startAt === null ? null : Math.round((Date.now() - startAt) / 100) / 10;
      const file = path.join(shotsDir, `motion-${slug}-${vp.id}.png`);
      inputStrip = queued(async (): Promise<Shot | null> => (inputStripFits(nextShotAt, Date.now(), captureMs) ? screenshot() : null))
        .then(async (first) => {
          if (!first) {
            rec.motionCut.push(`${label}: not taken (its ${MOTION_FRAMES} frames would not all be back before the next timed shot)`);
            return;
          }
          const f = await stripFrames(first, frame);
          if (f.cut) {
            rec.motionCut.push(`${label}: not taken (only ${f.bufs.length} of its ${MOTION_FRAMES} frames were back before the next timed shot, and a strip is taken whole or not at all)`);
            return;
          }
          inputStrips++;
          strips.push({ shot: label, file, timed: false, ...f, ...(at === null ? {} : { at }) });
        })
        .catch((err: unknown) => {
          rec.motionErrors.push(`${label}: ${String(err instanceof Error ? err.message : err).split('\n')[0]}`);
        })
        .finally(() => {
          inputStrip = null;
        });
    };
    // A screenshot step of --start or --play: through the same chain as every other screenshot of the opening (a
    // second screenshot path beside it would race the timed shots), its settle first, saved as script-<name>-<size>.png.
    const scriptShot = async (step: Steps[number]): Promise<{ ok: true; file: string }> => {
      const settle = typeof step.settleMs === 'number' ? step.settleMs : 0;
      if (settle) await sleep(settle);
      const shot = await queued(screenshot);
      const file = path.join(shotsDir, `script-${step.name}-${vp.id}.png`);
      writeFileSync(file, new Uint8Array(shot.buf));
      rec.scriptShots.push({ name: String(step.name), file, at: startAt === null ? null : Math.round((shot.began - startAt) / 100) / 10 });
      return { ok: true, file };
    };
    // Real input runs on wall time without the kit (its clock is never paused for it); the kit steps an opening allows
    // (OPENING_KIT_STEPS) run on the kit, whose clock keeps running.
    const sctx: Parameters<typeof runStep>[1] = { page, outDir: shotsDir, screenshots: [], viewport: vp, kit: false };
    // The opening's clock runs between steps, so an until event wait keeps a cursor (kctx.eventsFrom): it counts the
    // events from the start of the last input step before it (a click on Play that fires "level_ready" at once), or
    // from page load when no input came before it, never only those after the wait began.
    const kctx: Parameters<typeof runStep>[1] = { page, outDir: shotsDir, screenshots: [], viewport: vp, kit: true, clockMode: 'running', ...(kit ? { eventsFrom: 0 } : {}) };
    const runOne = async (step: Steps[number]) => {
      if (step.kind === 'screenshot') return scriptShot(step);
      if (kit && INPUT_KINDS.has(step.kind)) {
        // the kit's newest event number (an empty list: no event is above the largest safe integer)
        const seq = await callKit(page, 'events', [Number.MAX_SAFE_INTEGER]).then((r: unknown) => eventSeq(r), () => null);
        if (seq !== null) kctx.eventsFrom = seq;
      }
      return runStep(step, OPENING_KIT_STEPS.includes(step.kind) ? kctx : sctx);
    };
    const text = () => page.evaluate(TEXT_SIG).catch(() => '');
    // a title a loader still covers, or an empty page before the first frame, is no picture of the title: waited out
    const loadedAt = Date.now() - TITLE_SETTLE_MS;
    const until = Date.now() + LOADER_WAIT_MS;
    let title = (await shoot('title')).buf;
    let loader = await loaderOn(page);
    while ((loader || isBlankShot(title)) && Date.now() < until) {
      await sleep(TITLE_POLL_MS);
      rec.titleAfterS = Math.round((Date.now() - loadedAt) / 1000);
      title = (await shoot('title')).buf;
      loader = await loaderOn(page);
    }
    const loaders: Record<string, string> = {};
    if (loader) loaders.title = loader;
    rec.loaders = loaders;
    const titleText = await text();
    await sleep(STEP_SETTLE_MS);
    const ref = await raw();
    let beforeText = await text();
    // The title's own motion (pixels and text) is the bar a start input has to clear.
    const idle = fraction(title, ref);
    const idleText = beforeText !== titleText;
    const threshold = startBar(idle);
    const pointAt = (x: number, y: number) => (vp.hasTouch ? page.touchscreen.tap(Math.round(x), Math.round(y)) : page.mouse.click(Math.round(x), Math.round(y)));
    let before = ref;
    // the title's own unmarked layer (if any), before any input: the play check flags it only if it is still up
    await page.evaluate(PLAY_CHECK, true).catch(() => {});
    let startedAt = Date.now();
    if (start) {
      // The game's own start script (real input on the production page; its until steps wait on the kit's events).
      for (const [i, step] of start.entries()) {
        let res;
        try {
          res = await runOne(step);
        } catch (err) {
          res = { ok: false, error: String(errorMessage(err) ?? err).split('\n')[0] };
        }
        rec.start.steps.push({ step: describeStep(step), ok: res.ok, ...(res.ok ? {} : { error: res.error }) });
        if (!res.ok) {
          rec.start.error = `start step ${i} (${describeStep(step)}) failed: ${res.error}`;
          break;
        }
        if (INPUT_KINDS.has(step.kind)) afterInput(`start step ${i} (${describeStep(step)})`, `start-${i}`);
      }
      rec.start.detected = !rec.start.error;
      rec.start.method = rec.start.error ? null : `the start script (${start.length} step${start.length === 1 ? '' : 's'})`;
      startedAt = Date.now();
    }
    for (const step of start ? [] : ['marker', 'button', 'center', 'enter', 'space']) {
      let detail: { button?: string; marker?: string; target?: string; hit?: string | null } = {};
      if (step === 'marker' || step === 'button') {
        const b = await (step === 'marker' ? page.evaluate(FIND_MARKER, [...START_MARKERS]) : page.evaluate(FIND_BUTTON, START_BUTTON)).catch(() => null);
        if (!b) {
          rec.start.steps.push({ step, applied: false });
          continue;
        }
        detail = { button: b.text, ...(b.selector ? { marker: b.selector } : {}) };
        await pointAt(b.x, b.y).catch(() => {});
      } else if (step === 'center') {
        const c = await page.evaluate(CENTER_TARGET).catch(() => ({ x: vp.width / 2, y: vp.height / 2, target: 'page', hit: null, interactive: null }));
        detail = { target: c.target, hit: c.hit };
        // a tap that lands on a button (Settings, a link) is not a tap on the game
        if (c.interactive) rec.start.centerHit = c.interactive;
        await pointAt(c.x, c.y).catch(() => {});
      } else {
        await page.evaluate(() => {
          window.__pixelriverPacketStart = null;
        }).catch(() => {});
        await page.keyboard.press(step === 'enter' ? 'Enter' : 'Space').catch(() => {});
      }
      const t = Date.now();
      await sleep(STEP_SETTLE_MS);
      const after = await raw();
      const afterText = await text();
      const d = fraction(before, after);
      const changed = d > threshold || (!idleText && afterText !== beforeText);
      rec.start.steps.push({ step, applied: true, ...detail, diff: Math.round(d * 10000) / 10000, changed });
      before = after;
      beforeText = afterText;
      if (changed) {
        const press = vp.hasTouch ? 'tap' : 'click';
        rec.start.method = step === 'marker' ? `${press} on "${detail.button}" (${detail.marker})` : step === 'button' ? `${press} on "${detail.button}"` : step === 'center' ? `${press} on the ${detail.target}` : step === 'enter' ? 'Enter' : 'Space';
        rec.start.detected = true;
        startedAt = t;
        break;
      }
    }
    // Play often opens a menu (choose a level, a night, a mode): follow its first choice, up to two screens deep.
    for (let depth = 0; !start && rec.start.detected && depth < 2; depth++) {
      // a menu click that changes nothing leaves the button that did start as the one the play check looks for
      await page.evaluate(() => {
        window.__pixelriverPacketPrev = window.__pixelriverPacketStart;
      }).catch(() => {});
      const b = await page.evaluate(FIND_BUTTON, NEXT_BUTTON).catch(() => null);
      if (!b) break;
      await pointAt(b.x, b.y).catch(() => {});
      const t = Date.now();
      await sleep(STEP_SETTLE_MS);
      const after = await raw();
      const afterText = await text();
      const d = fraction(before, after);
      const changed = d > threshold || (!idleText && afterText !== beforeText);
      rec.start.steps.push({ step: 'menu', applied: true, button: b.text, diff: Math.round(d * 10000) / 10000, changed });
      before = after;
      beforeText = afterText;
      if (!changed) {
        await page.evaluate(() => {
          window.__pixelriverPacketStart = window.__pixelriverPacketPrev;
        }).catch(() => {});
        break;
      }
      rec.start.method += `, then "${b.text}"`;
      startedAt = t;
    }
    if (!rec.start.detected) startedAt = Date.now();
    // Start in the page's own clock (the mix probe times each named sound from about the page's start)
    const pageNow = await page.evaluate(() => performance.now()).catch(() => null);
    const startPageMs = typeof pageNow === 'number' ? pageNow - (Date.now() - startedAt) : null;
    // The game's own play input (--play), looped from Start while the timed shots are taken, so they show play in
    // motion and not the untouched opening frame.
    startAt = startedAt;
    const times = [...opening].sort((a, b) => a - b);
    nextShotAt = startedAt + times[0] * 1000;
    // the kit's event count at Start: the events after it are the opening's (eventCount)
    const seqAtStart = kit ? await callKit(page, 'events', [0]).then((r: unknown) => eventSeq(r), () => null) : null;
    driving = play ? drivePlay(play, stopPlay, rec, runOne, (i, step) => afterInput(`play step ${i} (${describeStep(step)})`, `play-step-${i}`)) : null;
    if (kit && bot && !play) {
      // the game's own bot plays the opening from Start (no --play): it acts on the game's state through the kit,
      // whose clock keeps running, so the timed shots show it playing in real time
      try {
        const r: unknown = await callKit(page, 'bot', [bot, {}]);
        const refused = r !== null && typeof r === 'object' && 'ok' in r && r.ok === false;
        rec.bot = refused ? { id: bot, ok: false, error: 'error' in r && typeof r.error === 'string' ? r.error : 'refused' } : { id: bot, ok: true };
      } catch (err) {
        rec.bot = { id: bot, ok: false, error: String(err instanceof Error ? err.message : err).split('\n')[0] };
      }
      if (rec.bot.ok) afterInput(`the ${bot} bot started`, `bot-${fileSafeName(bot)}`);
    }
    // Did play begin? The early shots (about 3 and 10 s) must leave the title, with no menu over the game.
    const checks = [];
    const bufs = new Map();
    for (const [i, s] of times.entries()) {
      await sleep(startedAt + s * 1000 - Date.now());
      // from its turn the frames make room for the shot after it
      const shot = await shoot(`play-${s}s`, { next: i + 1 < times.length ? startedAt + times[i + 1] * 1000 : null });
      const buf = shot.buf;
      // the second it was taken at: when its screenshot began, after whatever was ahead of it in the chain
      rec.shotAt[`play-${s}s`] = Math.round((shot.began - startedAt) / 100) / 10;
      bufs.set(`play-${s}s`, buf);
      const covered = await loaderOn(page);
      if (covered) loaders[`play-${s}s`] = covered;
      // the play check reads the page as the shot showed it, before the strip's frames
      if (rec.start.detected && i < 2) {
        const seen = await page.evaluate(PLAY_CHECK).catch(() => null);
        checks.push({ at: s, diff: Math.round(fraction(ref, buf) * 10000) / 10000, ...(seen?.overlay ? { overlay: seen.overlay } : {}), ...(seen?.startStill ? { startStill: seen.startStill } : {}) });
      }
      // the motion a still cannot show: the frames right after the shot (as many as fit before the next shot's second)
      if (motion) {
        await stripFrames(shot, frame).then((f) => {
          strips.push({ shot: `play-${s}s`, file: path.join(shotsDir, `motion-play-${s}s-${vp.id}.png`), timed: true, ...f });
        }, (err: unknown) => {
          rec.motionErrors.push(`play-${s}s: ${String(err instanceof Error ? err.message : err).split('\n')[0]}`);
        });
      }
    }
    stopPlay.done = true;
    if (driving) await driving;
    if (inputStrip) await inputStrip;
    // the game events the opening fired (the kit's ring), before and after Start
    if (kit) rec.events = eventCount(await callKit(page, 'events', [0]).catch(() => null), seqAtStart);
    // the strips' images, now that no timed shot waits: one frame alone (no room for a second) is no strip
    for (const f of strips) {
      if (f.bufs.length < 2) {
        const why = `a screenshot here takes about ${Math.round(captureMs / 100) / 10} s, so a frame after the ${f.timed ? 'shot' : 'input'} would have made the next timed shot late`;
        if (f.timed) rec.motionErrors.push(`${f.shot}: not taken: ${why}`);
        else rec.motionCut.push(`${f.shot}: not taken (${why})`);
        continue;
      }
      if (f.cut) rec.motionCut.push(`${f.shot}: ${f.bufs.length} of ${MOTION_FRAMES} frames`);
      try {
        const m = writeStrip(f);
        rec.motion.push(f.at === undefined ? m : { ...m, at: f.at });
      } catch (err) {
        rec.motionErrors.push(`${f.shot}: ${String(err instanceof Error ? err.message : err).split('\n')[0]}`);
      }
    }
    rec.captureMs = captureMs;
    // a play shot no different from an earlier one shows the critics nothing new (repeatedScreens leaves it off);
    // its own bar (REPEAT_MAX), not the start threshold, which grows with the title's motion
    rec.repeats = repeatedShots([...bufs.keys()], (a, b) => fraction(bufs.get(a), bufs.get(b)));
    if (rec.start.detected) {
      const c = startConfirmation(checks, threshold);
      Object.assign(rec.start, { confirmed: c.confirmed, ...(c.why ? { unconfirmed: c.why } : {}), threshold: Math.round(threshold * 10000) / 10000, checks });
    }
    // the canvas after the last shot: its box (the zoom crop) and its pixel scale (CSS size x DPR / backing size)
    const canvas = await canvasInfo(page);
    if (canvas) {
      rec.canvas = { x: canvas.x, y: canvas.y, width: canvas.width, height: canvas.height, pixelWidth: canvas.pixelWidth, pixelHeight: canvas.pixelHeight };
      rec.pixelScale = pixelScale(canvas, vp.deviceScaleFactor || 1);
    }
    const audioRaw = await readAudioStats(page);
    // the audio counters, and when each named sound started in seconds after Start (the mix probe's log)
    Object.assign(rec, { audio: summarizeAudio(audioRaw, watch.audioRequests, url), sounds: soundStarts(audioRaw, startPageMs) });
    Object.assign(rec, { consoleErrors: watch.consoleErrors, consoleWarnings: watch.consoleWarnings, pageErrors: watch.pageErrors, failedRequests: watch.failedRequests });
    try {
      const last = rec.shots[`play-${Math.max(...opening)}s`];
      rec.lastFrameNonBlank = last ? analyzeFrame(decodePng(readFileSync(last))).nonBlank : null;
    } catch {
      rec.lastFrameNonBlank = null;
    }
    // stuck after its last shot: the game froze all the same
    const held = guard.stuck();
    if (held) throw new Error(held);
  } catch (err) {
    let msg = guard?.stuck() ?? String(errorMessage(err) ?? err).split('\n')[0];
    // a screenshot gives up before the guard does: a page that then stays silent for the guard's time is stuck, not slow
    if (opened && !guard?.stuck() && CAPTURE_TIMEOUT.test(msg) && (await stopsAnswering(opened, PAGE_SILENT_MS))) msg = stuckText(PAGE_SILENT_MS);
    msg = guard?.stuck() ?? msg;
    rec.error = msg;
    // a page that loaded and then timed out (a screenshot on a starved renderer, a page that stopped answering) stalled:
    // its load is fine, and the packet runs it again alone before it counts. A time-out (not a page that stopped
    // answering, whose main thread would not answer either) has the page asked for the CSS filters over its canvas, the
    // page's own cost a rerun alone does not cure (stalledReason and retriedNote name them).
    if (rec.loadOk && CAPTURE_TIMEOUT.test(msg)) {
      rec.stalled = msg;
      const filters = opened && !/stopped answering/i.test(msg) ? await readCanvasFilters(opened) : null;
      if (filters?.length) rec.canvasFilters = filters;
    }
  } finally {
    stopPlay.done = true;
    if (driving) await driving.catch(() => {});
    guard?.stop();
    await ctx.close().catch(() => {});
  }
  return rec;
}

/** Whether a whole input strip (MOTION_FRAMES screenshots MOTION_GAP_MS apart) is back before the next timed shot is due. */
export function inputStripFits(nextShotAt: number | null, now: number, captureMs: number): boolean {
  return nextShotAt === null || nextShotAt - now >= MOTION_FRAMES * captureMs + (MOTION_FRAMES - 1) * MOTION_GAP_MS;
}

/** The kit's next event number in an events() answer (untrusted page data), or null. */
function eventSeq(r: unknown): number | null {
  return r !== null && typeof r === 'object' && 'nextSeq' in r && typeof r.nextSeq === 'number' ? r.nextSeq : null;
}

/**
 * The game events of an opening from the kit's events(0) answer (untrusted page data): how many fired after Start
 * (`seqAtStart`: the kit's newest event number at Start, its `nextSeq`, which numbers events from 1: the events after
 * Start are above it; the ring may have dropped some, the count does not), how many
 * before it, and the names after Start with their counts (as the ring still holds them).
 */
export function eventCount(raw: unknown, seqAtStart: number | null): { afterStart: number; beforeStart: number; names: Record<string, number> } | null {
  const next = eventSeq(raw);
  if (next === null || raw === null || typeof raw !== 'object' || !('events' in raw) || !Array.isArray(raw.events)) return null;
  const from = seqAtStart ?? 0;
  const names: Record<string, number> = {};
  for (const e of raw.events) {
    if (e === null || typeof e !== 'object' || !('seq' in e) || !('name' in e) || typeof e.seq !== 'number' || typeof e.name !== 'string') continue;
    // the kit numbers events from 1 and its next event number is the last one given: after Start is above it
    if (e.seq > from) names[e.name.slice(0, 80)] = (names[e.name.slice(0, 80)] ?? 0) + 1;
  }
  return { afterStart: Math.max(0, next - from), beforeStart: Math.min(next, from), names };
}

/**
 * The frames of one motion strip: the first (the shot, or a screenshot right after an input), then up to
 * MOTION_FRAMES - 1 more, each MOTION_GAP_MS after the last is back (wall time, the game's own loop), with their times
 * after the first (when each screenshot began). `frame` is the opening's screenshot chain for a strip: it gives null
 * for a frame that would not be back before the next timed shot, and the strip ends there (`cut`), so a strip never
 * makes a timed shot late. Screenshots only: the frames are decoded once the timed shots are taken (writeStrip).
 */
async function stripFrames(first: Shot, frame: () => Promise<Shot | null>): Promise<{ bufs: Buffer[]; afterMs: number[]; cut: boolean }> {
  const bufs = [first.buf];
  const afterMs = [0];
  for (let i = 1; i < MOTION_FRAMES; i++) {
    await sleep(MOTION_GAP_MS);
    const f = await frame();
    if (!f) return { bufs, afterMs, cut: true };
    bufs.push(f.buf);
    afterMs.push(f.began - first.began);
  }
  return { bufs, afterMs, cut: false };
}

/**
 * The timed shots of an opening taken more than LATE_SHOT_S after their second (`shotAt`: seconds after Start when each
 * one's screenshot began): the shot, the second it was due, the second it was taken at.
 */
export function lateShots(o: { shotAt?: Record<string, number> }): Array<{ shot: string; due: number; at: number }> {
  const out: Array<{ shot: string; due: number; at: number }> = [];
  for (const [shot, at] of Object.entries(o.shotAt ?? {})) {
    const due = Number(/^play-(\d+(?:\.\d+)?)s$/.exec(shot)?.[1]);
    if (Number.isFinite(due) && at - due > LATE_SHOT_S) out.push({ shot, due, at });
  }
  return out;
}

/** A strip's image from its frames, laid out as a strip that ends in a difference tile (pink marks what changed). */
function writeStrip(f: StripFrames): MotionStrip {
  const frames = f.bufs.map((b) => decodePng(b));
  const share = motionShare(frames);
  writeFileSync(f.file, encodePng(motionStripImage(frames, f.afterMs, share)));
  return { shot: f.shot, file: f.file, afterMs: f.afterMs, share, still: isStill(share) };
}

/**
 * A motion strip's image: each frame labelled with its time after the first (`unit` ms: wall time; f: kit-stepped game
 * frames), then the difference tile with its share.
 */
export function motionStripImage(frames: Array<{ width: number; height: number; data: Uint8Array }>, afterMs: number[], share: number = motionShare(frames), unit: 'ms' | 'f' = 'ms') {
  const tiles = frames.map((img, i) => ({ img, label: `+${afterMs[i] ?? 0} ${unit}` }));
  const diff = frames.length > 1 ? [[{ img: diffImage(frames), label: isStill(share) ? 'nothing changes: still' : `pink changes ${Math.round(share * 1000) / 10} pct` }]] : [];
  // each frame a cell of its own, so the strip wraps under itself instead of running past the sheet's width
  return composeWrapped([...tiles.map((t) => [t]), ...diff], { height: 240, maxTileWidth: 360, stackAspect: 99 });
}

/**
 * The named sounds' starts from the mix probe's log (readAudioStats `soundLog`), in seconds after Start (`startPageMs`,
 * the page's own clock at Start; null: seconds after load). Untrusted page data: every entry is checked.
 */
export function soundStarts(raw: unknown, startPageMs: number | null): SoundStartAt[] | null {
  const log = raw !== null && typeof raw === 'object' && 'soundLog' in raw ? raw.soundLog : null;
  if (!Array.isArray(log)) return null;
  const out: SoundStartAt[] = [];
  for (const e of log) {
    if (e === null || typeof e !== 'object' || !('ms' in e) || !('name' in e)) continue;
    const ms = e.ms;
    const name = e.name;
    const n = 'n' in e && typeof e.n === 'number' && e.n > 0 ? e.n : 1;
    if (typeof ms !== 'number' || !Number.isFinite(ms) || typeof name !== 'string') continue;
    out.push({ at: Math.round((ms - (startPageMs ?? 0)) / 100) / 10, name: name.slice(0, 80), n });
  }
  return out;
}

/** The brief's line of sound starts: "1.2 s hit; 3.4 s step x2; …" (at most SOUNDS_LISTED, the rest counted). */
export function soundStartsText(list: SoundStartAt[]): string {
  const shown = list.slice(0, SOUNDS_LISTED).map((x) => `${x.at} s ${x.name}${x.n > 1 ? ` x${x.n}` : ''}`);
  return `${shown.join('; ')}${list.length > SOUNDS_LISTED ? `; and ${list.length - SOUNDS_LISTED} more (packet.json openings[].sounds)` : ''}`;
}

/**
 * The named sounds every run under .pixelriver/ (playtests, scripts, scenario runs) and this opening (`opening`: its
 * audio at each size) started: the union `pixelriver audio coverage` reads, so the brief does not judge coverage by the
 * opening minute alone. The names counted are the ones the newest run declares (this opening, when it publishes a
 * list): a sound only older builds declared is `retired`, not missing. Null when nothing has a named-sound reading.
 */
export function namedUnion(root: string, opening: unknown[] = []): { declared: number | null; started: number; neverPlayed: string[]; retired: string[]; reports: number } | null {
  const { reports } = loadReports(scanReports(root), { root, cwd: root });
  const own = opening.filter((b) => b !== null && typeof b === 'object');
  const blocks = [...reports.flatMap((r) => reportBlocks(r.report)), ...own];
  const declared = newestDeclared([...reports, { report: { sizes: own.map((audio) => ({ audio })) } }]);
  const n = namedSoundCoverage(blocks, { declared });
  if (!n) return null;
  const names = (xs: unknown[]) => xs.filter((x): x is string => typeof x === 'string');
  return { declared: n.declared, started: n.started, neverPlayed: names(n.neverPlayed), retired: names(n.retired ?? []), reports: reports.length };
}

/**
 * Whether the game's sound is made in code, with the evidence for it: `audioFilesShip` (an audio file in the game folder
 * as `audio coverage` lists it, or fetched by this opening or any run under .pixelriver/), and `codeMadeAudio` (none
 * ships, and this opening or a run heard named sounds, synth starts or a sounding mix).
 */
function audioKind(gameDir: string, root: string, openings: Array<{ audio: unknown }>): { codeMadeAudio: boolean; audioFilesShip: boolean } {
  const { reports } = loadReports(scanReports(root), { root, cwd: root });
  const runs = runAudioEvidence([...openings.map((o) => o.audio), ...reports.flatMap((r) => reportBlocks(r.report))]);
  const ship = gameAudioFiles(gameDir, root).files.length > 0 || runs.files.length > 0;
  return { codeMadeAudio: !ship && runs.codeMade, audioFilesShip: ship };
}

/**
 * Run the --play steps in a loop (real input on the page, its until and bot steps on the kit: `runOne`) until
 * `stop.done`; the first failing step ends the loop and is recorded on `rec.play.error`. A screenshot step is taken on
 * the first pass only (later passes repeat it).
 */
async function drivePlay(play: Steps, stop: { done: boolean }, rec: { play: PlayRun | null }, runOne: (step: Steps[number]) => Promise<{ ok: boolean; error?: string }>, onInput: (i: number, step: Steps[number]) => void = () => {}) {
  const run: PlayRun = { steps: play.length, passes: 0, error: null };
  rec.play = run;
  while (!stop.done) {
    const t0 = Date.now();
    for (const [i, step] of play.entries()) {
      if (stop.done) return;
      if (run.passes > 0 && step.kind === 'screenshot') continue;
      let res;
      try {
        res = await runOne(step);
      } catch (err) {
        res = { ok: false, error: String(err instanceof Error ? err.message : err).split('\n')[0] };
      }
      if (!res.ok) {
        run.error = `play step ${i} (${describeStep(step)}) failed: ${res.error}`;
        return;
      }
      // the first pass's inputs get a motion strip each (later passes repeat them)
      if (run.passes === 0 && INPUT_KINDS.has(step.kind)) onInput(i, step);
    }
    run.passes++;
    await sleep(PLAY_MIN_PASS_MS - (Date.now() - t0));
  }
}

/**
 * The game's declared setup scenarios and bots (the built-in `idle` bot left out), from the kit in the playtest-mode
 * build, or null without a kit. Untrusted page data: only the strings are kept. `readyMs`: kit-driver.mts startLimit.
 */
export async function discoverKit(browser: Browser, base: string, readyMs?: number): Promise<{ scenarios: string[]; bots: string[] } | null> {
  let session = null;
  try {
    session = await openKitPage(browser, kitUrl(base, { seed: 1, paused: true }), { timeoutMs: Math.max(PAGE_LOAD_MS, readyMs ?? 0) });
    await waitForKit(session.page, readyMs);
    const d: unknown = await callKit(session.page, 'discover');
    return kitDeclared(d);
  } catch {
    return null;
  } finally {
    if (session) await session.context.close().catch(() => {});
  }
}

/** The setup scenarios and the game's own bots (not the built-in idle bot) in a discover() answer (untrusted page data). */
export function kitDeclared(d: unknown): { scenarios: string[]; bots: string[] } {
  const field = (k: string): unknown[] => (d !== null && typeof d === 'object' && k in d && Array.isArray(Reflect.get(d, k)) ? Reflect.get(d, k) : []);
  const scenarios = field('scenarios').filter((s): s is string => typeof s === 'string');
  const bots = field('bots').flatMap((b) => (b !== null && typeof b === 'object' && 'id' in b && typeof b.id === 'string' && b.id !== 'idle' && !('builtIn' in b && b.builtIn === true) ? [b.id] : []));
  return { scenarios, bots };
}

/**
 * Which bot drives an opening: none with --play (the game's play input) or `--bot none`; the named one (`asked`,
 * refused when the game does not declare it, and beside --play, which a bot step joins instead); else the first the
 * game declares.
 */
export function openingBot(declared: string[] | null, { asked = null, play = false }: { asked?: string | null; play?: boolean } = {}): { bot: string | null; error?: string } {
  if (asked && asked !== 'none' && play) return { bot: null, error: `--bot ${asked} with --play: the --play steps are the opening's input, so the packet starts no bot beside them; to run the bot with them, put {"bot": "${asked}"} in the --play or --start steps, or leave --play out for the bot alone` };
  if (asked === 'none' || play) return { bot: null };
  if (asked) {
    if (declared === null) return { bot: null, error: `--bot ${asked}: the bot runs on the playtest kit, and this game has no working kit in its playtest-mode build (pixelriver kit add, then wire startLoop()/startPhaser())` };
    if (!declared.includes(asked)) return { bot: null, error: `--bot ${asked}: the game declares no such bot (declared: ${declared.join(', ') || 'none'}; definePlaytest({ bots }))` };
    return { bot: asked };
  }
  return { bot: declared?.[0] ?? null };
}

async function wantsWebgpuWithout(browser: Browser, url: string) {
  const ctx = await browser.newContext();
  try {
    await ctx.addInitScript({ content: WEBGPU_INIT_SCRIPT });
    const page = await ctx.newPage();
    await page.goto(url, { waitUntil: 'load', timeout: 30_000 }).catch(() => {});
    await sleep(1200);
    const gpu = await capped(page.evaluate(() => (window.__pixelriverGpu ? { ...window.__pixelriverGpu } : null)).catch(() => null), 10_000);
    return Boolean(gpu && (gpu.requested > 0 || gpu.probes > 0) && gpu.granted === 0);
  } finally {
    await ctx.close().catch(() => {});
  }
}

/** The background-agent time box the project's budget derives (no budget: the open-ended one). */
function agentMinutesOf(root: string, now: Date) {
  try {
    return budgetReport(readProject(root), { now }).caps.agentMinutes ?? null;
  } catch {
    return null;
  }
}

/**
 * May critic round `round` start now? budget.mts nextCriticRound over the rounds before it; right after the
 * round cap, the optional scoped extra round (extraCriticRound) scoring only the dimensions below the bar. The packet
 * warns about a round that does not fit and builds it all the same. A round already logged (a re-score) fits, and so does
 * a `look` check (checks-due.mts nextCriticUse), which uses up no round.
 * `roundMinutes`: how long the last round took (budget.mts criticRoundMinutes). Null when the budget is unreadable.
 */
export function roundWindow(project: Record<string, any> | null, round: number, { now = new Date(), criticLast = null, roundMinutes = null, look = false }: { now?: Date; criticLast?: { n: number; bar: number; below: Array<{ dim: string; score: number | null }>; looks?: number } | null; roundMinutes?: number | null; look?: boolean } = {}): { round: number; fits: boolean; why: string; extra?: { dims: string[] }; look?: true } | null {
  if (criticLast && criticLast.n >= round) return { round, fits: true, why: `round ${round} is already logged in polish/juice.md: this packet re-scores it`, ...(look ? { look } : {}) };
  if (look) return { round, fits: true, why: `round ${round} is a look check made while the game is being built: it uses up none of the critic rounds`, look };
  let rep;
  try {
    rep = budgetReport(project, { now, criticRounds: round - 1 - (criticLast?.looks ?? 0), criticLast, roundMinutes });
  } catch {
    return null;
  }
  const c = rep?.critic;
  if (!c) return null;
  if (c.extra?.fits) return { round, fits: true, extra: { dims: c.extra.dims }, why: `round ${round} is the optional scoped extra round after the round cap: ${c.extra.why}` };
  if (c.rounds >= (rep.caps?.criticMaxRounds ?? Infinity) && !c.fits) {
    const extra = rep.set ? `; the scoped extra round does not fit either` : '';
    return { round, fits: false, why: `${c.why}${extra}` };
  }
  return { round, fits: c.fits, why: c.why };
}

/** Is critic round `round` a look check: as it is logged, else as the next round of the game counts now (nextCriticUse). */
function isLookCheck(root: string, project: Record<string, any>, round: number, now: Date): boolean {
  try {
    const page = readWikiPage(wikiRootFor(root, project), 'polish/juice.md');
    const logged = page && !page.error ? criticLog(page.body)?.rounds.find((r) => r.n === round) : undefined;
    return logged ? isLookRound(root, logged) : nextCriticUse(root, project, { now }).use === 'look';
  } catch {
    return false; // a wiki that does not read: the round counts, as one with no mark does
  }
}

/**
 * The 4x crop's rectangle: ZOOM_CROP device pixels from the middle of the canvas box (CSS px x dpr), clipped to
 * the frame; the whole frame's middle without a canvas. Null when nothing is left.
 */
export function zoomRect(frame: { width: number; height: number }, canvas: { x: number; y: number; width: number; height: number } | null, dpr: number = 1, [cw, ch] = ZOOM_CROP) {
  const box = canvas ? { x: canvas.x * dpr, y: canvas.y * dpr, width: canvas.width * dpr, height: canvas.height * dpr } : { x: 0, y: 0, width: frame.width, height: frame.height };
  const x0 = Math.max(0, Math.floor(box.x));
  const y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(frame.width, Math.floor(box.x + box.width));
  const y1 = Math.min(frame.height, Math.floor(box.y + box.height));
  if (x1 - x0 < 2 || y1 - y0 < 2) return null;
  const width = Math.min(cw, x1 - x0);
  const height = Math.min(ch, y1 - y0);
  return { x: x0 + Math.floor((x1 - x0 - width) / 2), y: y0 + Math.floor((y1 - y0 - height) / 2), width, height };
}

/** One file of levels.json, as audioLevels measured and assessed it. */
type LevelFile = Awaited<ReturnType<typeof audioLevels>>['files'][number];

/**
 * The audio levels `pixelriver audio levels` saved (.pixelriver/audio/levels.json), for the brief's audio section: the
 * summary and the flagged or unmeasured files. Null when it was never run.
 */
export function audioLevelsOf(root: string) {
  const data = readJson(path.join(root, '.pixelriver', 'audio', 'levels.json'));
  const s = data?.summary;
  if (!s || typeof s !== 'object') return null;
  if (data.codeMade === true) return { at: typeof data.at === 'string' ? data.at : null, codeMade: true, mix: mixLevelsOf(data.mix), mixFrom: typeof data.mixFrom === 'string' ? data.mixFrom : null, files: 0, measured: 0, flagged: 0, failed: 0, lufs: null, groupsFlagged: 0, flaggedFiles: [] };
  // levels.json is `pixelriver audio levels`' own file: the check proves an array, not audioLevels' file entries
  const files = Array.isArray(data.files) ? (data.files as LevelFile[]) : [];
  const flagged = files
    .filter((f) => f && typeof f.file === 'string' && (f.error || f.flags?.length))
    .map((f) => ({ file: f.file, kind: f.kind ?? null, problems: f.error ? [`not measured: ${f.error}`] : f.flags.map((x) => x?.message).filter(Boolean) }));
  return { at: typeof data.at === 'string' ? data.at : null, files: s.files ?? files.length, measured: s.measured ?? null, flagged: s.flagged ?? flagged.length, failed: s.failed ?? 0, lufs: s.lufs ?? null, groupsFlagged: s.groupsFlagged ?? 0, flaggedFiles: flagged };
}

/** What audioLevelsOf read of levels.json (null: never run). */
type AudioLevels = ReturnType<typeof audioLevelsOf>;

/**
 * The packet's saved levels, read back from the packet briefMarkdown gets as a plain object: audioLevelsOf's shape, told
 * by its list of flagged files (both of its shapes carry one).
 */
function packetLevels(p: object): AudioLevels {
  const l = 'audioLevels' in p ? p.audioLevels : null;
  return l !== null && typeof l === 'object' && 'flaggedFiles' in l && Array.isArray(l.flaggedFiles) ? (l as NonNullable<AudioLevels>) : null;
}

/**
 * The brief's audio levels line. A game whose sound is made in code (`codeMade`: no audio file ships or was fetched,
 * and sound was heard) has no file to level: the line says so and gives the mix the opening measured at the speakers
 * (`mix`), never a request to run a command that cannot apply. `filesShip`: the packet found audio files, so a saved
 * code-made reading is out of date.
 */
export function audioLevelsText(l: AudioLevels, { codeMade = false, filesShip = false, mix = null }: { codeMade?: boolean; filesShip?: boolean; mix?: MixLevels | null } = {}) {
  if (l?.codeMade && filesShip) return `- Audio levels: not measured: the saved reading${l.at ? ` (${l.at})` : ''} found no audio files, but this packet finds audio files the game ships or fetches: run \`pixelriver audio levels\` (it needs ffmpeg), then re-run the packet.`;
  // a saved file measurement wins: it names the files that shipped when it ran
  if (l?.codeMade || (codeMade && !l?.files)) {
    const measured = mix ?? l?.mix ?? null;
    const how = mix ? 'in this opening' : l?.mixFrom ? `by ${l.mixFrom}` : null;
    const cues = measured ? cueLines(measured, 5) : [];
    return `- Audio levels: no audio files ship: the game's sound is made in code, so there are no files to level and none is missing. ${measured && how ? `The mix at the speakers ${how} (the audio probe's tap after the game's limiter; loudness approximate): ${mixLine(measured)}${cues.length ? `; loudest named sounds while they played: ${cues.join('; ')}` : ''}.${measured.flags.length ? ` Flag: ${measured.flags.map((f) => f.message).join('; ')}.` : ' The peak is within -1 dBFS.'}` : 'No run measured the mix yet: judge the mix by the sound starts below.'}`;
  }
  if (!l) return '- Audio levels: not measured: run `pixelriver audio levels` (it needs ffmpeg) on the shipped files, then re-run the packet.';
  const ranges = ['music', 'sfx', 'ambience'].filter((k) => l.lufs?.[k]).map((k) => `${k} ${l.lufs[k].min} to ${l.lufs[k].max} LUFS`);
  const named = l.flaggedFiles.slice(0, LEVELS_LISTED).map((f) => `${f.file}: ${f.problems.join('; ')}`);
  const more = l.flaggedFiles.length > LEVELS_LISTED ? `; and ${l.flaggedFiles.length - LEVELS_LISTED} more (.pixelriver/audio/levels.json)` : '';
  const flags = l.flagged || l.failed ? `${l.flagged} flagged${l.failed ? `, ${l.failed} not measured` : ''}: ${named.join('; ')}${more}` : 'no file flagged (music near -16 LUFS, peaks at most -1 dBTP, variants within 4 LU)';
  return `- Audio levels (\`pixelriver audio levels\`${l.at ? `, ${l.at}` : ''}): ${l.measured ?? '?'} of ${count(l.files, 'file')} measured${ranges.length ? `; ${ranges.join(', ')}` : ''}; ${flags}${l.groupsFlagged ? `; ${count(l.groupsFlagged, 'variant group')} spread too far` : ''}. A flagged file is evidence on the mix for \`audio\`.`;
}

/**
 * The scenario gate's newest captures (.pixelriver/scenarios/latest/, `pixelriver scenario run`), for the events sheet:
 * one row per scenario with screenshots (at most MAX_EVENT_SCENARIOS rows, the rest named in `dropped`), at most
 * MAX_EVENT_SHOTS each (the first ones and the last).
 */
export function scenarioEvents(root: string): { rows: Array<{ name: string; status: string; at: string | null; files: string[] }>; dropped: string[] } {
  const latest = readLatest(root);
  const dir = path.join(root, SCENARIO_RUNS_DIR, LATEST_DIR);
  const rows = [];
  for (const r of latest?.results ?? []) {
    const listed: unknown = r?.screenshots;
    const shots = (Array.isArray(listed) ? listed : []).filter((s) => typeof s === 'string' && /\.png$/i.test(s)).map((s) => path.join(dir, path.basename(s))).filter((f) => existsSync(f));
    if (!shots.length || typeof r.name !== 'string') continue;
    const files = shots.length <= MAX_EVENT_SHOTS ? shots : [...shots.slice(0, MAX_EVENT_SHOTS - 1), shots[shots.length - 1]];
    rows.push({ name: r.name, status: typeof r.status === 'string' ? r.status : 'unknown', at: typeof r.at === 'string' ? r.at : null, files });
  }
  return { rows: rows.slice(0, MAX_EVENT_SCENARIOS), dropped: rows.slice(MAX_EVENT_SCENARIOS).map((r) => r.name) };
}

/** A section's text cut to ART_SECTION_MAX at a word, saying where the rest is. */
const cutSection = (body: string): string => (body.length > ART_SECTION_MAX ? `${body.slice(0, ART_SECTION_MAX).replace(/\s+\S*$/, '')} … (cut: the rest is on art/direction.md)` : body);

/** The Palette layers the brief quotes whole, in this order: what a capture is judged by. */
export const PALETTE_KEPT_LAYERS: readonly string[] = Object.freeze(['Key', 'Hierarchy rules', 'Reserved signals']);

/**
 * A layered Palette (its `### ` layers) as the brief quotes it: the Key, the hierarchy rules and the reserved signals
 * whole, then the ramp families table cut to ART_SECTION_MAX; the template's intro and the ramp steps (every hex)
 * stay on the page, and a layer still holding a TODO is left out on its own. Null for a Palette without layers, ''
 * for one whose layers are all unfilled.
 */
export function paletteBrief(body: string): string | null {
  const layers = new Map<string, string>();
  for (const part of body.split(/^(?=### )/m)) {
    const m = /^### (.+)\n?([\s\S]*)$/.exec(part);
    if (m) layers.set(m[1].trim().toLowerCase(), m[2].trim());
  }
  if (!layers.size) return null;
  const out: string[] = [];
  const quote = (name: string, cut: boolean): void => {
    const t = layers.get(name.toLowerCase());
    if (t && !/TODO\(pixelriver\)/.test(t)) out.push(`#### ${name}`, '', cut ? cutSection(t) : t, '');
  };
  for (const name of PALETTE_KEPT_LAYERS) quote(name, false);
  quote('Ramp families', true);
  return out.join('\n').trim();
}

/** The filled ART_RULE_SECTIONS of art/direction.md as quoted brief lines, or null when none is filled. */
export function artRulesText(text: string | null | undefined): string | null {
  const out = [];
  for (const h of ART_RULE_SECTIONS) {
    const body = filled(markdownSection(text, h));
    if (!body) continue;
    const layered = h === 'Palette' ? paletteBrief(body.replace(/\r\n/g, '\n')) : null;
    if (layered !== null) {
      if (layered) out.push(`### ${h}`, '', layered, '');
      continue;
    }
    if (/TODO\(pixelriver\)/.test(body)) continue;
    out.push(`### ${h}`, '', cutSection(body), '');
  }
  return out.length ? out.join('\n').trim() : null;
}

/** The Keep list for the brief: design/concept.md References and inspirations when filled, as artRulesText filters. */
export function keepListText(concept: unknown) {
  const raw = markdownSection(concept, 'References and inspirations');
  if (raw === null) return '(no "## References and inspirations" section found)';
  const body = filled(raw);
  return body && !/TODO\(pixelriver\)/.test(body) ? body : '(design/concept.md References and inspirations is not filled: no Keep list)';
}

/**
 * Flag phone sizes outside the recorded orientation. Only the capture tells the critic what is visible.
 */
export function sizesLine(p: { sizes: Array<{ id: string; width: number; height: number; hasTouch?: boolean }>; orientation?: string }) {
  const ids = p.sizes.map((z) => z.id).join(', ');
  const o = p.orientation;
  if (!o || o === 'any') return `Sizes: ${ids}.`;
  const against = p.sizes.filter((z) => z.hasTouch && (z.width >= z.height ? 'landscape' : 'portrait') !== o).map((z) => z.id);
  if (!against.length) return `Sizes: ${ids} (pixelriver/project.json orientation: ${o}).`;
  const other = o === 'landscape' ? 'portrait' : 'landscape';
  const one = against.length === 1;
  return `Sizes: ${ids} (pixelriver/project.json orientation: ${o}). ${against.join(', ')} ${one ? `is a ${other} phone size` : `are ${other} phone sizes`}. If a rotate card covers the game, check the card and exclude that capture from gameplay scoring.`;
}

/** The learnings that name the art area (wiki-owners.mts learningsFor), as brief lines, or null when none does. */
export function artLearningsText(root: string) {
  let list = [];
  try {
    list = learningsFor(root, { area: 'art' });
  } catch {
    return null;
  }
  if (!list.length) return null;
  const one = (t: unknown) => String(t ?? '').replace(/\s+/g, ' ').trim();
  const lines = list.slice(0, ART_LEARNINGS_MAX).map((l) => {
    // the entry's text below its heading line
    const text = one(String(l.text ?? '').replace(/^\s*#{1,6}\s[^\n]*\n?/, ''));
    return `- ${one(l.title)} (learnings.md:${l.line})${text ? `: ${text.length > LEARNING_TEXT_MAX ? `${text.slice(0, LEARNING_TEXT_MAX).replace(/\s+\S*$/, '')} …` : text}` : ''}`;
  });
  if (list.length > ART_LEARNINGS_MAX) lines.push(`- … and ${list.length - ART_LEARNINGS_MAX} more on learnings.md`);
  return lines.join('\n');
}

/** One key state at one size, as captureState records it. */
type CapturedState = Awaited<ReturnType<typeof captureState>>;

/** The answer key for the first held frame. Only short readouts, never a dump of the game's state. */
function hudAnswers(game: unknown) {
  if (!isRecord(game)) return {};
  const explicit = isRecord(game.hud) ? game.hud : null;
  const keys = /^(?:score|lives|health|hp|ammo|charge|stamina|mana|time|timer|fuel|moves|wave|level|combo|coins|ready|objective|goal|cooldown|mode|shield|energy|action|scene|won)$/i;
  return Object.fromEntries(Object.entries(explicit ?? game).filter(([k, v]) =>
    (explicit || keys.test(k)) && /^[\w -]{1,32}$/.test(k) &&
    (typeof v === 'boolean' || typeof v === 'number' || (typeof v === 'string' && v.length <= 64))
  ).slice(0, 16));
}

/** A key state's motion strip: after its last capture, frames STATE_BURST_TICKS game frames apart, and a difference tile. */
type StateMotion = { file: string; fromFrame: number; afterFrames: number[]; share: number; still: boolean };

/**
 * One key state at one size, kit-stepped in the playtest-mode build: inject the setup scenario, tick to each frame of
 * its strip and capture it there; with `burst` (the first size), MOTION_FRAMES - 1 more frames STATE_BURST_TICKS apart
 * after the last, made into a motion strip with a difference tile (motion-state-<name>-<size>.png; the burst's own
 * frames are not kept). The record packet.json keeps.
 */
export async function captureState(browser: Browser, url: string, vp: Viewport, st: { name: string; frames: number[] }, { shotsDir, burst, readyMs }: { shotsDir: string; burst: boolean; readyMs?: number }) {
  const shot = stateShot(st.name);
  const names = st.frames.map((f) => (st.frames.length > 1 ? `${shot}-f${f}` : shot));
  const steps: Array<Record<string, unknown> & { kind: string }> = [{ kind: 'inject', name: st.name }];
  st.frames.forEach((f, i) => {
    steps.push({ kind: 'tick', n: f - (i ? st.frames[i - 1] : 0) }, { kind: 'screenshot', name: names[i], settleMs: 250 });
    if (!i) steps.push({ kind: 'state' });
  });
  const bursts = burst ? Array.from({ length: MOTION_FRAMES - 1 }, (_, k) => `${shot}-burst${k + 1}`) : [];
  for (const b of bursts) steps.push({ kind: 'tick', n: STATE_BURST_TICKS }, { kind: 'screenshot', name: b, settleMs: 0 });
  const r = await runScript(browser, url, { steps }, { outDir: shotsDir, seed: 1, viewport: vp, shotSuffix: `-${vp.id}`, audio: false, loaderWaitMs: LOADER_WAIT_MS, readyMs });
  const find = (n: string) => r.screenshots.find((f) => path.basename(f) === `${n}-${vp.id}.png`) ?? null;
  const files = names.map(find);
  // the loader that still covered a frame once its wait was over (runScript loaderWaitMs), per frame
  const shotSteps = r.steps.filter((s) => s.kind === 'screenshot');
  const loaders = names.map((_, i) => (typeof shotSteps[i]?.loader === 'string' ? shotSteps[i].loader : null));
  let motion: StateMotion | null = null;
  let motionError: string | null = null;
  if (bursts.length) {
    const burstFiles = bursts.map(find);
    const last = files.at(-1) ?? null;
    if (r.ok && last && burstFiles.every((f): f is string => f !== null)) {
      try {
        const frames = [last, ...burstFiles].map((f) => decodePng(readFileSync(f)));
        const share = motionShare(frames);
        const afterFrames = frames.map((_, k) => k * STATE_BURST_TICKS);
        const file = path.join(shotsDir, `motion-${shot}-${vp.id}.png`);
        writeFileSync(file, new Uint8Array(encodePng(motionStripImage(frames, afterFrames, share, 'f'))));
        motion = { file, fromFrame: st.frames.at(-1) ?? 0, afterFrames, share, still: isStill(share) };
      } catch (err) {
        motionError = String(err instanceof Error ? err.message : err).split('\n')[0];
      }
    }
    for (const f of burstFiles) if (f) rmSync(f, { force: true });
  }
  const hud = hudAnswers(r.steps.find((s) => s.kind === 'state')?.state?.game);
  const layout = r.legibility?.warnings.filter((w) => w.startsWith('UI layout:'));
  return {
    ...(Object.keys(hud).length ? { hud } : {}), ...(layout?.length ? { layout } : {}),
    state: st.name, size: vp.id, shot, frames: st.frames, ok: r.ok, file: files[0], files, ...(motion ? { motion } : {}), ...(motionError ? { motionError } : {}), retriedAlone: noRetried(),
    ...(r.ok ? {} : { error: r.error ?? r.steps.find((s) => !s.ok)?.error ?? 'failed' }),
    // a step the page ran out of time on (an inject, a screenshot): the CSS filters over its canvas, read then (runScript)
    ...(r.canvasFilters?.length ? { canvasFilters: r.canvasFilters } : {}),
    ...(loaders.some(Boolean) ? { loaders } : {}),
    pageErrors: r.pageErrors, consoleWarnings: r.consoleWarnings ?? [],
  };
}

/** The newest packet of this game that recorded its own time (packet.json `at` and `durationMs`), or null. */
export function lastPacketTime(root: string): { round: number; ms: number } | null {
  let last: { round: number; ms: number; at: number } | null = null;
  let names: string[] = [];
  try {
    names = readdirSync(path.join(root, PACKET_DIR)).filter((n) => /^r\d{1,2}$/.test(n));
  } catch {
    names = [];
  }
  for (const name of names) {
    let p: unknown = null;
    try {
      p = JSON.parse(readFileSync(path.join(root, PACKET_DIR, name, 'packet.json'), 'utf8'));
    } catch {
      continue;
    }
    if (!p || typeof p !== 'object' || !('durationMs' in p) || !('at' in p)) continue;
    const ms = p.durationMs;
    const at = typeof p.at === 'string' ? Date.parse(p.at) : NaN;
    if (typeof ms !== 'number' || !(ms > 0) || !Number.isFinite(at)) continue;
    if (!last || at > last.at) last = { round: Number(name.slice(1)), ms, at };
  }
  return last && { round: last.round, ms: last.ms };
}

/**
 * The packet's start line: it takes minutes, so it runs in the background. The estimate is the newest packet's own
 * time in this game (`last`: lastPacketTime), else a floor: the opening's last shot at every size, `atOnce` sizes at a
 * time, not counting the build, the key states and the sheets.
 */
export function packetStartText(root: string, { round, sizes, opening, atOnce, last = lastPacketTime(root) }: { round: number; sizes: number; opening: readonly number[]; atOnce: number; last?: { round: number; ms: number } | null }): string {
  const min = (ms: number) => Math.round(ms / 6000) / 10;
  const pages = Math.max(1, Math.min(atOnce, sizes));
  const floorSec = Math.ceil(sizes / pages) * Math.max(...opening);
  const estimate = last
    ? `the last packet here (round ${last.round}) took ${min(last.ms)} min`
    : `at least ${min(floorSec * 1000)} min: the opening runs ${Math.max(...opening)} s at each of ${count(sizes, 'size')}, ${pages} at a time, not counting the build, the key states and the sheets`;
  return `critic packet r${round}: this takes minutes (${estimate}): run it in the background (Claude Code: run_in_background) and keep working, but leave commits (the scenario gate) and every other browser run of this game until it ends: a gate, a playtest, a targets packet, perf hitch or probe, a sweep, scene packet, variants or fit, the bake-off close-ups, hold check, rig check or feel check --run would wait for it (up to 15 min), since two browser runs at once starve each other`;
}

function clearManaged(outDir: string) {
  for (const name of ['shots', 'sheets', 'compare', 'zoom', 'closeups']) rmSync(path.join(outDir, name), { recursive: true, force: true });
  for (const name of ['contact-sheet.png', 'packet.json', 'judge.md']) rmSync(path.join(outDir, name), { force: true });
}

/**
 * The packet's key pictures and what is wrong with each (picture-browser.mts pictureFault): the title, the timed play
 * shots and each key state's frames, at each size. A shot that was never taken is a warning of its own, not here.
 */
export function keyPictures(openings: ReadonlyArray<Pick<OpeningRecord, 'size' | 'shots' | 'loaders'>>, states: ReadonlyArray<Pick<CapturedState, 'state' | 'size' | 'ok' | 'files' | 'loaders'>>): KeyPicture[] {
  return [
    ...openings.flatMap((o) => Object.entries(o.shots).map(([name, file]) => ({ name, size: o.size, group: name === 'title' ? 'title' : 'play', fault: pictureFault(file, o.loaders?.[name]) }))),
    ...states.flatMap((s) => (s.ok ? s.files.flatMap((file, i) => (file ? [{ name: path.basename(file, '.png').replace(`-${s.size}`, ''), size: s.size, group: `state ${s.state}`, fault: pictureFault(file, s.loaders?.[i]) }] : [])) : [])),
  ];
}

/** What criticPacket builds and returns: packet.json, with its brief. */
export type Packet = Awaited<ReturnType<typeof criticPacket>>;
/** The packet before its brief is written (what writeBrief and briefMarkdown read). */
type PacketBody = Omit<Packet, 'brief'>;

/**
 * Make the packet. Never builds over another run's build (see build-cache.mts); `reuseBuild` serves an unchanged
 * one. `states` names the setup scenarios to capture, each optionally with its own frames (a strip); default: every
 * declared one up to MAX_STATES; [] for none. `stateFrames` is the frames (one number or a strip) for states without
 * their own. A same-round re-run regenerates brief.md's marked blocks unless `keepBrief`. `bot`: the game's bot that
 * plays the opening when there is no `play` (default: the first it declares; `none`: no bot; refused beside `play`).
 * `capture` and `captureState`: test seams for one size's opening (captureOpening) and one key state (captureState).
 * `chromiumCount`: counts the other test-browser Chromium processes when a size's capture stalled (default pool.mts
 * chromiumProcesses), named in the stall warning as `pixelriver playtest` names it. Before the build, `say` gets
 * the start line (packetStartText) and the packet waits while a scenario gate or another browser run of the game runs
 * (waitForBrowser; `browserWait`: its test seams), then records itself as one (holdBrowserRun) until its browser closes.
 */
export async function criticPacket(opts: {
    cwd: string; round: number; dir?: string; sizes?: string; opening?: number[]; states?: (string | { name: string; frames?: number[] })[] | null;
    stateFrames?: number | number[]; keepBrief?: boolean; reuseBuild?: boolean; env?: Record<string, string | undefined>; now?: Date; resolvePlaywright?: (dir: string) => any;
    start?: ReturnType<typeof parseScript>['steps'] | null; play?: ReturnType<typeof parseScript>['steps'] | null; bot?: string | null;
    capture?: typeof captureOpening; captureState?: typeof captureState; chromiumCount?: () => Promise<number | null>;
    probe?: Parameters<typeof captureCloseups>[0]['probe'];
    say?: (line: string) => void; browserWait?: Omit<NonNullable<Parameters<typeof waitForBrowser>[1]>, 'say'>;
  }) {
  const { cwd, round, env = process.env, now = new Date() } = opts;
  // the kit steps --start and --play use (until, bot): they need the playtest-mode build with the kit
  const kitSteps = [...(opts.start ?? []), ...(opts.play ?? [])].filter((s) => OPENING_KIT_STEPS.includes(s.kind)).map((s) => s.kind);
  if (!Number.isInteger(round) || round < 1 || round > 99) throw new CliError('--round must be an integer from 1 to 99', 2);
  // --bot <id> beside --play: refused before the build (the --play steps are the input; a bot step joins them)
  const botWithPlay = opts.play?.length && opts.bot && opts.bot !== 'none' ? openingBot(null, { asked: opts.bot, play: true }).error : undefined;
  if (botWithPlay) throw new CliError(botWithPlay, 2);
  const requested = opts.states == null ? null : opts.states.map((s) => (typeof s === 'string' ? { name: s } : s));
  const defaultFrames = frameList(opts.stateFrames ?? DEFAULT_STATE_FRAMES);
  if (!defaultFrames.length) throw new CliError('--frames needs frame counts from 1 to 3600', 2);
  const root = findProjectRoot(cwd);
  // pixelriver/project.json: its orientation picks the look sizes (no portrait shot of a landscape game's rotate card), its
  // traits the pixel-art checks
  const project = playtestProject(root);
  // whether the round fits the budget (too little time left, past the cap): warned about, never refused
  let criticLast = null;
  try {
    criticLast = project ? criticLastAt(root, project) : null;
  } catch {
    criticLast = null;
  }
    const held = project ? withHold(project, holdSince(root), now) : null;
    const windowCheck = held ? roundWindow(held, round, { now, criticLast, roundMinutes: criticRoundMinutes(root), look: isLookCheck(root, project!, round, now) }) : null;
  let viewports;
  try {
    viewports = parseSizes(opts.sizes ?? 'auto', { project, purpose: 'look' });
  } catch (err) {
    if (err instanceof SizeError) throw new CliError(`--sizes: ${err.message}`, 2);
    throw err;
  }
  const opening = (opts.opening ?? DEFAULT_OPENING).filter((s) => Number.isFinite(s) && s > 0 && s <= 300);
  if (!opening.length) throw new CliError('--opening needs at least one number of seconds (1-300), e.g. 3,10,60', 2);
  const gameDir = opts.dir ? path.resolve(cwd, opts.dir) : root;
  if (!existsSync(gameDir)) throw new CliError(`Game folder not found: ${gameDir}`, 1);
  const pw = (opts.resolvePlaywright ?? resolvePlaywright)(gameDir, { game: true });
  if (!pw) throw new CliError(PLAYWRIGHT_INSTALL_HINT, 1);
  const outDir = path.join(root, PACKET_DIR, `r${round}`);
  // the round folder is cleared and written: never through a symbolic link or junction below .pixelriver
  if (linkBelowScratch(outDir)) throw new CliError(`${toPosix(path.relative(root, outDir))} goes through a symbolic link or junction below .pixelriver, so nothing is cleared or written through it: remove the link, then run the packet again`, 1);
  ensureLocalDir(root);
  mkdirSync(outDir, { recursive: true });
  const shotsDir = path.join(outDir, 'shots');
  const notes = [...orientationNotes(project, viewports)];

  const vite = isViteProject(gameDir) && existsSync(path.join(gameDir, 'node_modules'));
  const babylon = isBabylonLiteGame(root, gameDir);
  if (kitSteps.length && (!vite || babylon)) throw new CliError(`--start or --play uses ${[...new Set(kitSteps)].join(' and ')}, which run${kitSteps.length === 1 ? 's' : ''} on the playtest kit: ${babylon ? 'a Babylon Lite game has no kit binding yet' : 'this game is not a Vite project with its node_modules, so there is no playtest-mode build with the kit'}; use click, tap, keys, wait and blur, with waits long enough for what they wait on`, 2);
  if (opts.bot && opts.bot !== 'none' && (!vite || babylon)) throw new CliError(`--bot ${opts.bot}: a bot runs on the playtest kit, and ${babylon ? 'a Babylon Lite game has no kit binding yet' : 'this game is not a Vite project with its node_modules, so there is no playtest-mode build with the kit'}`, 2);
  // it takes minutes: said first; then it waits while a scenario gate or another browser run of the game runs (a
  // gate's commit lands before the commit below is read), and records itself while it builds and captures
  const last = lastPacketTime(root);
  opts.say?.(packetStartText(root, { round, sizes: viewports.length, opening, atOnce: capturePages(), last }));
  await waitForBrowser(root, { say: opts.say, ...opts.browserWait });
  const releaseRun = holdBrowserRun(root, { command: `pixelriver critic packet --round ${round}`, estimateSec: last ? Math.round(last.ms / 1000) : null });
  const started = Date.now();
  let git;
  let target;
  try {
    // the commit the build is made from; the next round's changes draft starts here
    git = gitState(gitRunner(root, env));
    if (vite) {
      const p = await servePreviewBuild({ root: gameDir, env, reuseBuild: opts.reuseBuild });
      target = { url: p.url, servedDir: p.servedDir, kind: 'preview-build', stop: p.stop, build: p.build };
      notes.push(...p.notes.slice(1));
    } else {
      const t = await prepareTarget({ target: gameDir, cwd, build: true, reuseBuild: opts.reuseBuild, env });
      target = { url: t.url, servedDir: t.servedDir, kind: t.buildRecipe === 'static' ? 'static' : 'production-build', stop: t.stop, build: t.build };
      notes.push(...t.notes);
      if (t.degradedBuild) notes.push('DEGRADED build: "npm run build" failed and the "vite build" fallback was captured; fix the build before the critic reads this packet.');
    }
  } catch (err) {
    releaseRun();
    throw err;
  }
  let browser: Browser | null = null;
  let renderer: RendererInfo | null = null;
  const openings: OpeningRecord[] = [];
  const states: CapturedState[] = [];
  const stateWarnings = [];
  let picked: { name: string; frames: number[] }[] = [];
  let closeups = null;
  // the kit's declared scenarios and bots (null: no working kit), and how the opening was driven
  let kitInfo: { scenarios: string[]; bots: string[] } | null = null;
  let openingDrive: { kit: boolean; bot: string | null; kitSteps: string[] } = { kit: false, bot: null, kitSteps: [] };
  try {
    const drawn = await launchForPictures(pw, { dir: gameDir, env });
    browser = drawn.browser;
    renderer = drawn.renderer;
    if (drawn.note) notes.push(drawn.note);
    if (await wantsWebgpuWithout(browser, target.url).catch(() => false)) {
      try {
        const gpu = closesPromptly(await launchChromium(pw.chromium, 'webgpu'), { root });
        await browser.close().catch(() => {});
        browser = gpu;
        renderer = { webgl: 'SwiftShader (the WebGPU adapter)', software: true };
        notes.push('The game asked for WebGPU: captured in Chromium new headless with a SwiftShader WebGPU adapter.');
      } catch (err) {
        notes.push(`The game asked for WebGPU, but the WebGPU launch failed (${String(errorMessage(err) ?? err).split('\n')[0]}): captured without WebGPU.`);
      }
    }
    // the browser the openings share (a const: the closures below cannot see it narrowed); a failed launch threw above
    const shared = browser;
    const readyMs = startLimit(root, renderer.software === false);
    if (!shared) throw new CliError('the browser did not start', 1);
    // what the game's kit declares (setup scenarios, bots), once: the key states and the opening's bot read it
    kitInfo = vite && !babylon ? await discoverKit(shared, target.url, readyMs) : null;
    const chosen = openingBot(kitInfo ? kitInfo.bots : null, { asked: opts.bot ?? null, play: Boolean(opts.play?.length) });
    if (chosen.error) throw new CliError(chosen.error, 2);
    if (kitSteps.length && !kitInfo) throw new CliError(`--start or --play uses ${[...new Set(kitSteps)].join(' and ')}, which run${kitSteps.length === 1 ? 's' : ''} on the playtest kit, and the playtest-mode build has no working kit (pixelriver kit add, then wire startLoop()/startPhaser())`, 1);
    // the kit on, its clock running: only for a bot or a script that waits on game events; else the kit stays off
    const kitOn = Boolean(kitInfo) && (kitSteps.length > 0 || chosen.bot !== null);
    openingDrive = { kit: kitOn, bot: chosen.bot, kitSteps: [...new Set(kitSteps)] };
    // the earlier packet of this round goes only now: a build or browser launch that fails leaves it as it was
    clearManaged(outDir);
    mkdirSync(shotsDir, { recursive: true });
    // test seam: the capture of one size's opening
    const captureFn = opts.capture ?? captureOpening;
    const capture = (vp: Viewport, i: number) => captureFn(shared, target.url, vp, { shotsDir, opening, start: opts.start ?? null, play: opts.play ?? null, motion: i === 0, kit: kitOn, bot: chosen.bot, readyMs });
    const atOnce = capturePages();
    openings.push(...(await pool(viewports.map((vp, i) => () => capture(vp, i)), atOnce)));
    // a size whose load or capture timed out runs again alone before it counts (a busy machine starves a page on
    // SwiftShader; alone it often passes): only the second result is kept, with why it ran again
    const ran = viewports.length > 1 && atOnce > 1 ? `while ${Math.min(atOnce, viewports.length)} pages ran at once` : 'while the pages ran one at a time';
    for (const [i, o] of openings.entries()) {
      if (!starvedSession({ loadOk: o.loadOk, loadError: o.loadOk ? null : o.error, stalled: o.stalled })) continue;
      const again = await capture(viewports[i], i);
      const retriedAlone: RetriedAlone = { firstReason: o.stalled ?? o.error, ran, ...(o.canvasFilters?.length ? { canvasFilters: o.canvasFilters } : {}) };
      openings[i] = { ...again, retriedAlone };
    }
    if (requested && !requested.length) {
      // none asked for
    } else if (babylon) {
      notes.push('Key states skipped: a Babylon Lite game has no playtest kit binding yet (capture deep content with your own script).');
    } else if (!vite) {
      notes.push('Key states skipped: the game is not a Vite project, so there is no playtest-mode build with the kit to inject setup scenarios into.');
    } else {
      const declared = kitInfo?.scenarios ?? null;
      if (declared === null) notes.push('Key states skipped: the playtest-mode build has no working playtest kit (pixelriver kit add, then wire startLoop()/startPhaser()).');
      else {
        const sel = pickStates(declared, requested);
        if (sel.unknown.length) notes.push(`Unknown setup scenario${sel.unknown.length === 1 ? '' : 's'} skipped: ${sel.unknown.join(', ')} (declared: ${declared.join(', ') || 'none'})`);
        if (sel.dropped.length) stateWarnings.push(`${declared.length} setup scenarios are declared and the default takes ${MAX_STATES}, spread over them (the last declared, the end, boss, finale, last-life and near-win states, each numbered series' last, an even sample of the rest): NOT captured: ${sel.dropped.join(', ')} (capture them with --states ${declared.join(',')}, or name the ones you want)`);
        if (!requested?.length && !declared.length) notes.push('The game declares no setup scenarios (definePlaytest({ scenarios })): no key states captured. Declare the end screen and a deep stage to have them in the packet.');
        picked = sel.picked.map((st) => ({ name: st.name, frames: st.frames?.length ? frameList(st.frames) : defaultFrames }));
        // the first size (the opening's motion size) gets each state's motion strip after its last frame
        const stateFn = opts.captureState ?? captureState;
        const one = (vp: Viewport, st: { name: string; frames: number[] }, i: number) => stateFn(shared, target.url, vp, st, { shotsDir, burst: i === 0, readyMs });
        // two sizes at once where the machine has room for them, else in turns (capturePages)
        const atOnce = capturePages();
        const perSize = await pool(
          viewports.map((vp, i) => async () => {
            const out = [];
            for (const st of picked) out.push(await one(vp, st, i));
            return out;
          }),
          atOnce,
        );
        const flat = perSize.flat();
        // a state whose capture timed out runs again alone before it counts, as an opening does
        const ran = viewports.length > 1 && atOnce > 1 ? `while ${Math.min(atOnce, viewports.length)} pages ran at once` : 'while the pages ran one at a time';
        for (const [k, s] of flat.entries()) {
          if (s.ok || !CAPTURE_TIMEOUT.test(String(s.error ?? ''))) continue;
          const i = viewports.findIndex((v) => v.id === s.size);
          const st = picked.find((x) => x.name === s.state);
          if (i < 0 || !st) continue;
          const again = await one(viewports[i], st, i);
          const retriedAlone: RetriedAlone = { firstReason: s.error ?? null, ran, ...(s.canvasFilters?.length ? { canvasFilters: s.canvasFilters } : {}) };
          flat[k] = { ...again, retriedAlone };
        }
        states.push(...flat);
      }
    }
    // the close-up set (closeups.mts): characters lit and grey and holds at each key state, every hero
    // element's strip with its motion flag; outside the MAX_STATES cap, and a hero no state frames is listed missing
    if (vite && !babylon) {
      const heroes = sceneHeroJobs(root);
      const keyStates = picked.map((st) => ({ name: st.name, inject: st.name, ticks: st.frames.at(-1) }));
      if (keyStates.length || heroes.length) {
        const look = viewports.find((v) => v.id === 'desktop-browser') ?? viewports.find((v) => v.id === 'desktop') ?? viewports[0];
        try {
          closeups = await captureCloseups({ browser, url: target.url, outDir: path.join(outDir, 'closeups'), states: keyStates, heroes, viewport: look, readyMs, ...(opts.probe ? { probe: opts.probe } : {}) });
        } catch (err) {
          notes.push(`close-ups: not captured (${String(errorMessage(err) ?? err).split(/\r?\n/)[0]})`);
        }
      }
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    await target.stop().catch(() => {});
    releaseRun();
  }

  // a key picture that shows no game (blank, or a loader still up) is no evidence: a judge would score an empty title
  // or state, so the packet is refused with the reason, its pictures left to look at
  const drawnOn = rendererName(renderer);
  const key = judgeKeyPictures(keyPictures(openings, states));
  if (key.refused.length) {
    throw noGameRefusal(`pixelriver critic packet --round ${round}`, key.refused, {
      where: toPosix(path.relative(root, shotsDir)),
      renderer: drawnOn,
      leaveOut: 'a state that is meant to be empty: leave it out (--states a,b); a black moment of the opening: move its seconds (--opening 5,12,60)',
    });
  }

  // Sheets: one per screen with the sizes side by side (a state strip: one row per frame), and one of everything.
  const ids = viewports.map((v) => v.id);
  const sheetNote = `drawn on ${drawnOn}`;
  const play = opts.play?.length ? opts.play : null;
  // what drove the opening after Start: the --play loop, the bot the packet started, or the bot the --start steps left
  // running (their last bot step, when a size's start script ran through)
  const startBotStep = [...(opts.start ?? [])].reverse().find((s) => s.kind === 'bot');
  const startBot = startBotStep && typeof startBotStep.id === 'string' && openings.some((o) => o.start.detected) ? startBotStep.id : null;
  const afterStart: AfterStart = { play: Boolean(play), bot: openings.find((o) => o.bot?.ok)?.bot?.id ?? startBot };
  const idle = repeatedScreens(openings, opening, afterStart);
  const one = (name: string, what: string, files: Array<string | null>, labels: string[] = ids) => ({ name, what, rows: [files], labels: [labels], contactLabels: [labels.map((l) => `${name} ${l}`)] });
  // a timed shot taken late (lateShots) is labelled with the second it was taken at, never the one it was due
  const late = new Map(openings.flatMap((o) => lateShots(o).map((x) => [`${o.size} ${x.shot}`, x.at] as const)));
  const timedShot = (s: number) => {
    const name = `play-${s}s`;
    const labels = ids.map((id) => (late.has(`${id} ${name}`) ? `${id} at ${late.get(`${id} ${name}`)} s` : id));
    const lateAt = ids.filter((id) => late.has(`${id} ${name}`)).map((id) => `${id} at ${late.get(`${id} ${name}`)} s`);
    const what = `${s} s after Start (real input, ${afterStartText(afterStart)}${lateAt.length ? `; taken late: ${lateAt.join(', ')}` : ''})`;
    return one(name, what, openings.map((o) => o.shots[name] ?? null), labels);
  };
  const screens = [
    one('title', `the title screen, about ${Math.max(TITLE_SETTLE_MS / 1000, ...openings.map((o) => o.titleAfterS ?? 0))} s after load`, openings.map((o) => o.shots.title ?? null)),
    ...[...opening].sort((a, b) => a - b).filter((s) => !idle.dropped.includes(`play-${s}s`)).map(timedShot),
    ...picked.map((st) => {
      const recs = ids.map((id) => states.find((s) => s.state === st.name && s.size === id));
      const name = stateShot(st.name);
      if (st.frames.length === 1) return one(name, `setup scenario "${st.name}" injected, then ${st.frames[0]} frames`, recs.map((r) => r?.files?.[0] ?? null));
      return {
        name,
        what: `setup scenario "${st.name}" injected, then frames ${st.frames.join(', ')} (one row each)`,
        rows: st.frames.map((_, i) => recs.map((r) => r?.files?.[i] ?? null)),
        labels: st.frames.map((f) => ids.map((id) => `${id} f${f}`)),
        contactLabels: st.frames.map((f) => ids.map((id) => `${name} f${f} ${id}`)),
      };
    }),
  ];
  mkdirSync(path.join(outDir, 'sheets'), { recursive: true });
  const sheets = [];
  const has = (s: { rows: Array<Array<string | null>> }) => s.rows.some((r) => r.some(Boolean));
  for (const s of screens) {
    if (!has(s)) continue;
    const file = path.join(outDir, 'sheets', `${s.name}.png`);
    try {
      writeSheet({ out: file, grid: s.rows, labels: s.labels, height: 480, note: sheetNote });
      sheets.push({ screen: s.name, what: s.what, file });
    } catch (err) {
      notes.push(`sheet ${s.name}: not written (${String(errorMessage(err) ?? err).split('\n')[0]})`);
    }
  }
  let contact = null;
  const rows = screens.filter(has);
  if (rows.length) {
    try {
      contact = writeSheet({ out: path.join(outDir, 'contact-sheet.png'), grid: rows.flatMap((s) => s.rows), labels: rows.flatMap((s) => s.contactLabels), height: 240, note: sheetNote }).out;
    } catch (err) {
      notes.push(`contact sheet: not written (${String(errorMessage(err) ?? err).split('\n')[0]})`);
    }
  }

  // The scenario gate's newest event captures (penalty, combo, a banner), one row per scenario: callouts piled up or
  // cut off behind a HUD panel show here.
  const events = scenarioEvents(root);
  let eventsSheet = null;
  if (events.rows.length) {
    const file = path.join(outDir, 'sheets', 'scenario-events.png');
    try {
      writeSheet({ out: file, grid: events.rows.map((r) => r.files), labels: events.rows.map((r) => r.files.map((f) => `${r.name}${r.status === 'pass' ? '' : ` ${r.status.toUpperCase()}`}: ${path.basename(f, '.png')}`)), height: 360, note: 'taken by the scenario gate, on its own renderer' });
      eventsSheet = { screen: 'scenario-events', what: `the scenario gate's newest captures (pixelriver scenario run, .pixelriver/scenarios/latest), one row per scenario: ${events.rows.map((r) => r.name).join(', ')}`, file };
      sheets.push(eventsSheet);
    } catch (err) {
      notes.push(`sheet scenario-events: not written (${String(errorMessage(err) ?? err).split('\n')[0]})`);
    }
    if (events.dropped.length) notes.push(`scenario events sheet: the first ${MAX_EVENT_SCENARIOS} scenarios with screenshots; not on it: ${events.dropped.join(', ')} (.pixelriver/scenarios/latest/)`);
  }

  // Target frames: the title capture against title-* frames, a key state's capture against the frame named like it,
  // the middle opening capture against the others (compareCapture), at the captured size nearest to the frame in shape,
  // measured at a pixel-art game's logical height.
  const look = openings.find((o) => o.size === 'desktop-browser') ?? openings.find((o) => o.size === 'desktop') ?? openings[0];
  const sorted = [...opening].sort((a, b) => a - b);
  const playKey = `play-${sorted[Math.min(1, sorted.length - 1)]}s`;
  const playShot = look?.shots[playKey] ?? null;
  // One unlabeled sheet for a fresh reader. Keep the sources and the answers apart from the image.
  const glanceFile = path.join(outDir, 'sheets', 'ui-glance.png');
  rmSync(glanceFile, { force: true });
  const event = events.rows.find((r) => r.status === 'pass')?.files.at(-1);
  const samples = uiGlanceFiles(viewports, orientationOf(project), playKey, openings, states, event);
  let uiGlance: string[] = [];
  if (samples.length) {
    try {
      writeSheet({ out: glanceFile, files: samples, cols: 2, height: 540, showLabels: false });
      uiGlance = samples.map((file) => toPosix(path.relative(root, file)));
      sheets.push({ screen: 'ui-glance', what: 'read these frames before the brief, then compare with the UI answer key in packet.json', file: glanceFile });
    } catch (err) {
      notes.push(`UI glance sheet unavailable (${String(errorMessage(err) ?? err).split('\n')[0]})`);
    }
  }
  const swapFile = path.join(outDir, 'sheets', 'ui-swap.png');
  rmSync(swapFile, { force: true });
  const swap = uiSwapFiles(root, look?.shots.title ?? null);
  if (swap.missing.length) notes.push(`swap test: no picture of the ${swap.missing.join(' and the ')}: a passing scenario that opens it by real input, with a screenshot named ${swap.missing.map((k) => `"${k}"`).join(' and ')}, puts it on sheets/ui-swap.png (pixelriver guide ui-review)`);
  if (swap.files.length > 1) {
    try {
      writeSheet({ out: swapFile, files: swap.files, cols: swap.files.length, height: 540, showLabels: false });
      sheets.push({ screen: 'ui-swap', what: `the ${SWAP_SCREENS.filter((k) => !swap.missing.includes(k)).join(', ')} alone, for the swap test of \`pixelriver guide ui-review\`: answer it before you read anything else`, file: swapFile });
    } catch (err) {
      notes.push(`swap test sheet unavailable (${String(errorMessage(err) ?? err).split('\n')[0]})`);
    }
  }
  const wiki = wikiContext(root);
  const targetsDir = path.join(wiki.wikiRoot, 'art', 'targets');
  const comparisons = [];
  if (existsSync(targetsDir)) {
    const frames = readdirSync(targetsDir).filter((f) => /\.png$/i.test(f)).sort();
    if (frames.length > MAX_TARGETS) notes.push(`${frames.length} target frames; compared the first ${MAX_TARGETS}`);
    mkdirSync(path.join(outDir, 'compare'), { recursive: true });
    // art/direction.md's reserved signals: each comparison holds their shares and the strong-colour share
    const accents = directionAccents(root)?.signals ?? [];
    for (const f of frames.slice(0, MAX_TARGETS)) {
      try {
        // the capture at the size nearest to the frame in shape, as the target check packet picks it
        const frame = imageInfo(readFileSync(path.join(targetsDir, f)));
        const near = byShape(frame, viewports, (v) => v).flatMap((v) => {
          const o = openings.find((x) => x.size === v.id);
          const capture = compareCapture(f, o, o?.shots[playKey] ?? null, states);
          return capture ? [{ v, capture }] : [];
        })[0];
        if (!near) continue;
        const { capture } = near;
        const shape = shapeNote(frame, near.v);
        const res = compareFiles(capture, path.join(targetsDir, f), { root, accents });
        const out = path.join(outDir, 'compare', `${path.basename(capture, '.png')}-vs-${f}`);
        writeFileSync(out, encodePng(withNote(shape ? withNote(decodePng(res.png), shape) : decodePng(res.png), sheetNote)));
        comparisons.push({ ...(shape ? { shape } : {}), target: toPosix(path.relative(root, path.join(targetsDir, f))), capture, sheet: out, axes: res.axes, paletteDistance: res.paletteDistance, measuredAt: res.measuredAt, regions: res.regions, accents: accentChecks(res) });
      } catch (err) {
        notes.push(`compare ${f}: ${String(errorMessage(err) ?? err).split('\n')[0]}`);
      }
    }
  }

  // Pixel art: every size's pixel scale must be one whole number, and a 4x nearest-neighbour crop of the look
  // capture lets the critic see one pixel size everywhere.
  const pixelArt = isPixelArt(project);
  const crispness = pixelArt ? { checked: openings.filter((o) => o.pixelScale).length, errors: crispnessErrors(openings.map((o) => ({ size: o.size, scale: o.pixelScale }))) } : null;
  let zoom = null;
  if (pixelArt && look) {
    const shot = playShot ?? look.shots.title ?? null;
    try {
      const frame = decodePng(readFileSync(shot));
      const dpr = viewports.find((v) => v.id === look.size)?.deviceScaleFactor || 1;
      const rect = zoomRect(frame, look.canvas, dpr);
      if (rect) {
        const file = path.join(outDir, 'zoom', `${path.basename(shot, '.png')}-${ZOOM_SCALE}x.png`);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, encodePng(zoomFrame(frame, rect, ZOOM_SCALE)));
        zoom = { file, from: shot, rect, scale: ZOOM_SCALE, size: look.size };
      }
    } catch (err) {
      notes.push(`zoom crop: not written (${String(errorMessage(err) ?? err).split('\n')[0]})`);
    }
  }

  const warnings = [];
  if (crispness) {
    for (const e of crispness.errors) warnings.push(`pixel-art: ${e}`);
    if (!crispness.checked) warnings.push('pixel-art: no canvas was measured at any size, so the pixel-scale check did not run: check the scale with pixelriver playtest . --sizes auto');
  }
  // the opening drove nothing: the kit counted no game event after Start (with a bot or an event-synchronised script)
  const idleSizes = openings.filter((o) => !o.error && o.events && o.events.afterStart === 0).map((o) => o.size);
  if (idleSizes.length) warnings.push(droveNothingWarning(idleSizes, Math.max(...opening), openings.find((o) => o.bot?.ok)?.bot?.id ?? null));
  if (openingDrive.kit) notes.push(`opening: the playtest-mode build with the kit on and its clock running on wall time, for ${openingDrive.bot ? `the game's "${openingDrive.bot}" bot, started at Start` : ''}${openingDrive.bot && openingDrive.kitSteps.length ? ' and ' : ''}${openingDrive.kitSteps.length ? `the ${openingDrive.kitSteps.join(' and ')} steps of --start/--play` : ''}: the game runs its own loop in real time from real input, the kit counts its events${openingDrive.bot ? ' and runs the bot' : ''} (a development-only overlay the game declares, such as an editor launcher, may show)`);
  else if (kitInfo && !play && !kitInfo.bots.length) notes.push('opening: the game declares no bot (definePlaytest({ bots })), so after Start nothing drives the opening unless --play gives its input');
  // a size still stalled when run alone: how many other test-browser Chromium processes were running (best effort; null
  // leaves it out)
  const chromium = openings.some((o) => o.stalled) ? await (opts.chromiumCount ?? chromiumProcesses)().catch(() => null) : null;
  for (const o of openings) {
    const by = viewports.find((v) => v.id === o.size)?.hasTouch ? 'touch' : 'mouse or keys';
    // a pass alone names the CSS filters over the canvas the first run showed (retriedAlone.canvasFilters)
    if (o.retriedAlone && !o.error) notes.push(retriedNote(o.size, { retriedAlone: o.retriedAlone, loadOk: o.loadOk }));
    if (o.start.centerHit) warnings.push(`${o.size}: the centre tap landed on ${o.start.centerHit} (an interactive element, not the canvas)`);
    if (o.bot && !o.bot.ok) warnings.push(`${o.size}: the "${o.bot.id}" bot did not start (${o.bot.error}): nothing drove the opening after Start`);
    // the CSS filters over the canvas: this run's, else the first run's (a starved page may not answer twice)
    const filters = o.canvasFilters?.length ? o.canvasFilters : o.retriedAlone?.canvasFilters;
    if (o.stalled) warnings.push(`${o.size}: load ok | capture timed out: ${stalledReason({ size: o.size, reason: o.stalled, alone: Boolean(o.retriedAlone), chromium, canvasFilters: filters })}; the shots after the stall are missing at this size`);
    else if (o.error) warnings.push(`${o.size}: ${o.error}${o.retriedAlone ? ` (run again alone too; first: ${o.retriedAlone.firstReason})` : ''}`);
    else if (o.start.error) warnings.push(`${o.size}: ${o.start.error}: its play-* shots may not show play`);
    else if (!o.start.detected) warnings.push(`${o.size}: no start input changed the frame (tried ${o.start.steps.filter((s) => s.applied).map((s) => s.step).join(', ') || 'nothing applicable'}): its play-* shots may still show the title; check how the game starts by ${by}, or give the steps with --start <steps.json>`);
    else if (o.start.confirmed === false) warnings.push(`${o.size}: start not confirmed: ${o.start.unconfirmed}; its play-* shots may show the title or a menu, not play: check how the game starts by ${by}, or give the steps with --start <steps.json>`);
    if (o.play?.error) warnings.push(`${o.size}: ${o.play.error}: its later play-* shots may show no play input`);
    for (const e of o.motionErrors ?? []) warnings.push(`${o.size}: the motion strip after ${e}: it is missing from the packet`);
    for (const x of lateShots(o)) warnings.push(`${o.size}: ${x.shot} was taken ${x.at} s after Start, ${Math.round((x.at - x.due) * 10) / 10} s late (a screenshot of this page took up to ${Math.round((o.captureMs ?? 0) / 100) / 10} s): its sheet label gives the second it was taken at; read it as that moment of play`);
    if (o.motionCut?.length) notes.push(`${o.size}: motion strips cut short so the timed shots keep their seconds (a screenshot took up to ${Math.round((o.captureMs ?? 0) / 100) / 10} s): ${o.motionCut.join('; ')}`);
    if (o.pageErrors.length) warnings.push(`${o.size}: ${count(o.pageErrors.length, 'page error')}, first: ${o.pageErrors[0]}`);
  }
  if (idle.warning) warnings.push(idle.warning);
  else if (!afterStart.play && !afterStart.bot && openings.some((o) => Object.keys(o.shots).some((n) => n.startsWith('play-')))) warnings.push(NO_PLAY_WARNING);
  warnings.push(...stateWarnings);
  for (const w of key.warned) warnings.push(`${w}: look at it before a judge does`);
  for (const s of states) {
    for (const issue of s.layout ?? []) warnings.push(`state ${s.state} at ${s.size}: ${issue}`);
    if (s.retriedAlone && s.ok) notes.push(retriedNote(`state ${s.state} at ${s.size}`, { retriedAlone: s.retriedAlone, loadOk: true }));
    if (!s.ok) warnings.push(`state ${s.state} at ${s.size}: ${stateFailText(s)}`);
    if (s.motionError) warnings.push(`state ${s.state} at ${s.size}: its motion strip was not made (${s.motionError})`);
  }
  if (renderer?.software) warnings.push(SOFTWARE_RENDER_NOTE);
  // nothing drove the opening: said first, in the packet and the brief (a stable sort keeps the rest in order)
  warnings.sort((a, b) => Number(loudWarning(b)) - Number(loudWarning(a)));
  const images = sheets.length + comparisons.length + (contact ? 1 : 0) + (zoom ? 1 : 0);
  const rel = (f: string | null | undefined) => (f ? toPosix(path.relative(outDir, f)) : null);
  const packet = {
    judging: FRESH_JUDGE,
    judgeBrief: 'judge.md',
    round,
    at: now.toISOString(),
    // the commit and whether the tree had uncommitted changes when the build started
    git,
    // the critic's time box (pixelriver budget: agentMinutes), filled into the brief
    agentMinutes: agentMinutesOf(root, now),
    // whether this round starts inside its budget window; `extra`: the scoped extra round after the cap; `look`: a look
    // check, which uses up no round
    window: windowCheck,
    outDir,
    target: { kind: target.kind, url: target.url, servedDir: target.servedDir, ...(target.build ? { build: target.build } : {}) },
    orientation: orientationOf(project),
    pixelArt,
    sizes: viewports.map(sizeRecord),
    opening,
    renderer: renderer ? { ...renderer, capture: `opening: native game loop from real input (${openingDrive.kit ? `the kit on with its clock running, for ${openingDrive.bot ? 'the bot' : 'the event waits'}` : 'no kit'}); states: kit-stepped (inject, then ticks)` } : null,
    // how the opening was driven after Start: the kit on or off, the game's bot, the kit steps of --start/--play
    drive: openingDrive,
    // the other test-browser Chromium processes running when a size's capture stalled (null: none stalled, or not counted)
    chromiumProcesses: chromium,
    openings: openings.map((o) => ({ ...o, shots: Object.fromEntries(Object.entries(o.shots).map(([k, v]) => [k, toPosix(path.relative(outDir, v))])), motion: o.motion.map((m: MotionStrip) => ({ ...m, file: toPosix(path.relative(outDir, m.file)) })), scriptShots: o.scriptShots.map((s: ScriptShot) => ({ ...s, file: toPosix(path.relative(outDir, s.file)) })) })),
    states: states.map((s) => ({ ...s, file: rel(s.file), files: s.files.map(rel), ...(s.motion ? { motion: { ...s.motion, file: rel(s.motion.file) } } : {}) })),
    sheets: sheets.map((s) => ({ ...s, file: toPosix(path.relative(outDir, s.file)) })),
    contactSheet: contact ? toPosix(path.relative(outDir, contact)) : null,
    comparisons: comparisons.map((c) => ({ ...c, capture: toPosix(path.relative(outDir, c.capture)), sheet: toPosix(path.relative(outDir, c.sheet)) })),
    // the scenario gate's newest captures on the events sheet (paths in the project)
    ...(uiGlance.length ? { uiGlance } : {}),
    scenarioEvents: events.rows.map((r) => ({ ...r, files: r.files.map((f) => toPosix(path.relative(root, f))) })),
    crispness,
    zoom: zoom ? { ...zoom, file: rel(zoom.file), from: rel(zoom.from) } : null,
    // unique console warnings over every size and state, most frequent first
    consoleWarnings: mergeWarnings([...openings.map((o) => o.consoleWarnings), ...states.map((s) => s.consoleWarnings)]).slice(0, 50),
    audioLevels: audioLevelsOf(root),
    // the game's sound is made in code (the brief then reads the mix, not file levels) only with evidence: no audio file
    // in the game folder (as audio coverage lists it), none fetched by this opening or any run, and sound heard
    ...audioKind(gameDir, root, openings),
    // the named sounds every run so far and this opening started, beside the opening's own count
    namedSounds: namedUnion(root, openings.map((o) => o.audio)),
    // the newest pixelriver perf hitch report (title, Play to playable, the worst gameplay frame, causes), stale when the game
    // changed after it (partial: the walk of the game's files was cut, so "not stale" is not known): lens 12 and the
    // done audit read loading and hitches from it, never from code
    hitch: packetHitch(root),
    // the close-up set (closeups/): characters, holds, hero strips; never counted toward the 12-state cap
    closeups: closeups ? { ...closeups, dir: 'closeups' } : null,
    images,
    warnings,
    notes,
    durationMs: Date.now() - started,
  };
  writeFileSync(path.join(outDir, 'packet.json'), JSON.stringify(packet, null, 2) + '\n');
  // the brief joins the same object (packet.json is written again with it)
  const withBrief: typeof packet & { brief: BriefWritten } = Object.assign(packet, { brief: writeBrief(packet, root, { keep: opts.keepBrief === true, env, wiki }) });
  if (withBrief.brief.note) notes.push(withBrief.brief.note);
  writeFileSync(path.join(outDir, 'packet.json'), JSON.stringify(withBrief, null, 2) + '\n');
  return withBrief;
}

/** What writeBrief did with brief.md (packet.json `brief`). */
type BriefWritten = { file: string; written: boolean; mode: string; benchmark: string; note?: string };

/**
 * Write brief.md: a new one; on a same-round re-run the old one with its marked blocks regenerated; with
 * `keep` the old one as it is. A brief with no markers (written by hand) is moved to brief.old.md, its filled genre
 * benchmark carried into the new one.
 */
function writeBrief(packet: PacketBody, root: string, { keep, env, wiki }: { keep: boolean; env: Record<string, string | undefined>; wiki: ReturnType<typeof wikiContext> }): BriefWritten {
  const file = path.join(packet.outDir, 'brief.md');
  const old = existsSync(file) ? readText(file) : null;
  const git = gitRunner(root, env);
  // Always generate the independent brief from current evidence. The host's editable
  // brief (even --keep-brief) contributes only its designated genre benchmark.
  const genre = benchmarkOf(old);
  const benchmark = genre ? { text: genre, from: null } : benchmarkSource(root, packet.round, wiki);
  writeFileSync(path.join(packet.outDir, packet.judgeBrief), briefMarkdown(packet, root, { git: null, wiki, benchmark, judge: true }));
  if (old !== null && keep) return { file, written: false, mode: 'kept', benchmark: benchmarkOf(old) ? 'filled' : 'placeholder' };
  let text = briefMarkdown(packet, root, { git, wiki, benchmark });
  let mode = 'new';
  let note = null;
  if (old !== null) {
    const merged = mergeBrief(old, text);
    if (merged !== null) {
      text = merged;
      mode = 'regenerated';
    } else {
      renameSync(file, path.join(packet.outDir, 'brief.old.md'));
      mode = 'replaced';
      note = `brief.md had no pixelriver markers (it was written by hand): it is now brief.old.md${genre ? ' (its genre benchmark is carried into the new brief)' : ''}; copy anything else you wrote from it`;
    }
  }
  writeFileSync(file, text);
  const bench = briefParts(text).find((p): p is Extract<BriefPart, { id: string }> => p.id === 'benchmark');
  const carried = bench ? /<!-- carried from ([^\s:]+)/.exec(bench.body)?.[1] : null;
  return { file, written: true, mode, benchmark: benchmarkOf(text) ? carried ?? 'filled' : 'placeholder', ...(note ? { note } : {}) };
}

const BRIEF_NOTE = '<!-- A re-run of this round\'s packet rewrites the blocks between pixelriver:begin and pixelriver:end (not a filled genre benchmark or an edited changes draft); text outside them stays; --keep-brief keeps the whole file. -->';

/** The dimensions a packet's scoped extra round scores (its window.extra.dims), or null for a full round. */
function extraDimsOf(p: object): string[] | null {
  const w = 'window' in p ? p.window : null;
  const e = w !== null && typeof w === 'object' && 'extra' in w ? w.extra : null;
  const d = e !== null && typeof e === 'object' && 'dims' in e ? e.dims : null;
  return Array.isArray(d) && d.every((x) => typeof x === 'string') ? d : null;
}

/**
 * The brief stub: what was captured, the numbers, the wiki sections the critic needs, the changes draft and the
 * genre benchmark (carried over) and the recipe's brief, in marked blocks a same-round re-run regenerates.
 * @param p the packet
 */
export function briefMarkdown(p: PacketBody, root: string, { git = gitRunner(root), benchmark, wiki: wikiOf = wikiContext(root), judge = false }: { judge?: boolean; git?: ((args: string[]) => { status: number; stdout: string }) | null; benchmark?: { text: string; from: string | null }; wiki?: ReturnType<typeof wikiContext> } = {}): string {
  const wiki = wikiOf.wikiRoot;
  const scope = readText(path.join(wiki, 'design', 'scope.md'));
  // the dimensions the user's own words cap (wiki.mts briefCaps): only the lines that hold, each with its words
  const caps = briefCaps(scope, readBriefText(root)).capped;
  const progression = readText(path.join(wiki, 'design', 'progression.md'));
  const concept = readText(path.join(wiki, 'design', 'concept.md'));
  const direction = readText(path.join(wiki, 'art', 'direction.md'));
  // the comparisons' accents: read from the packet as written, which an older packet lacks
  const comparisons: unknown = 'comparisons' in p ? p.comparisons : null;
  const hasAccents = Array.isArray(comparisons) && comparisons.some((c: unknown) => typeof c === 'object' && c !== null && 'accents' in c);
  const section = (text: string | null, h: string) => markdownSection(text, h) ?? `(no "## ${h}" section found)`;
  const first = p.openings.find((o) => o.size === 'desktop-browser') ?? p.openings.find((o) => o.size === 'desktop') ?? p.openings[0];
  const a = first?.audio;
  const commit = p.git?.commit ? `, commit ${p.git.commit.slice(0, 7)}${p.git.dirty ? ' with uncommitted changes' : ''}` : '';
  const sizes = p.sizes.map((z) => z.id).join(', ');
  const scaled = p.openings.filter((o) => o.pixelScale);
  const warn = warningsLine(p.consoleWarnings ?? mergeWarnings((p.openings ?? []).map((o) => o.consoleWarnings)));
  const stepped = p.states?.length || p.scenarioEvents?.length;
  const drive = driveOf(p);
  const lines = [
    `Made by \`pixelriver critic packet --round ${p.round}\` at ${p.at} from the ${p.target.kind}${commit}. Read the sheets below (${p.images} image${p.images === 1 ? '' : 's'}); the single captures are in \`shots/\` for zooming in, and every number is in \`packet.json\`.`,
    ...droveNothingLines(p),
    ...(p.window?.extra ? ['', `This is the scoped extra round after the round cap: score only ${p.window.extra.dims.map((d) => `\`${d}\``).join(', ')}${judge ? '.' : ' (the dimensions below the bar); the others keep their last scores.'}`] : []),
    '',
    '## Captures',
    '',
    ...p.sheets.map((s) => `- \`${s.file}\`: ${s.what}${['scenario-events', 'ui-glance', 'ui-swap'].includes(s.screen) ? '' : `, at ${sizes}`}`),
    ...(p.uiGlance?.length ? ['', 'For uiUx, follow `pixelriver guide ui-review`. Compare your first impressions with the source files in packet.json uiGlance (row order, relative to the game) and states[].hud for the first frame of each matching state. Unmeasured values need a play check.'] : []),
    ...(p.contactSheet ? [`- \`${p.contactSheet}\`: every screen at every size in one grid`] : []),
    ...(p.closeups ? closeupLines(p.closeups).map((l) => `- close-ups: ${l}`) : []),
    ...motionLines(p),
    ...(p.zoom ? [`- \`${p.zoom.file}\`: a ${p.zoom.scale}x nearest-neighbour crop of \`${p.zoom.from}\` (${p.zoom.rect.width}x${p.zoom.rect.height} px from the middle of the canvas): every art pixel must be the same size here (\`graphicsArt\`)`] : []),
    ...p.comparisons.map((c) => `- \`${c.sheet}\`: the capture (left) against the target frame \`${c.target}\` (right)${c.shape ? `; ${c.shape}` : ''}; palette distance ${c.paletteDistance}; ${c.axes.map((x) => `${x.axis} ${x.gap >= 0 ? '+' : ''}${x.gap}`).join(', ')}${c.measuredAt?.height ? `; measured at ${c.measuredAt.height} px high (capture ${c.measuredAt.capture})` : ''}${c.regions?.flagged?.length ? `; regions busy in the target and empty here: ${c.regions.flagged.join(', ')}` : ''}${c.accents ? `; ${accentBrief(c.accents)}` : ''}`),
    ...(hasAccents ? ['- The palette is scored on the reserved accents and the strong colour too, not on palette distance alone: an accent the target holds and the capture has lost (`reserved accents gone`) is a palette gap however close the distance reads.'] : []),
    '',
    sizesLine(p),
    '',
    `Start input per size: ${p.openings.map((o) => `${o.size} ${startText(o.start, 'NOT detected (play-* shots may show the title)')}`).join('; ')}.`,
    ...(stepped ? ['', 'Key states and scenario captures are kit-stepped (injected, then ticked): a DOM overlay (a banner, a toast) timed in wall-clock time can linger in them. That is a capture artifact, not a game bug, unless a real-input play-* shot shows it too.'] : []),
    ...(p.scenarioEvents?.length ? ['', "Judge the scenario captures' event text (penalties, combos, banners, floaters) against `pixelriver-polish` references/catalog.md §14 HUD and §18 Layout: overlap with HUD panels or each other, clipped text, wrong values (a `-0`, a number cut short)."] : []),
    '',
    '## Measured',
    '',
    `- Renderer: ${p.renderer ? rendererName(p.renderer) : 'unknown'}${p.renderer?.software ? `. ${SOFTWARE_RENDER_NOTE}` : ''}`,
    p.target.kind === 'preview-build'
      ? drive?.kit
        ? `- Capture path: the title and opening shots run the playtest-mode build (\`vite build --mode playtest\`) from real input with the kit on and its clock running on wall time (\`?playtest=1\`), for ${drive.bot ? 'the game\'s bot' : 'the steps that wait on game events'}: the game runs its own loop in real time, the kit counts its events${drive.bot ? ' and runs the bot' : ''}; a development-only overlay the game declares (an editor launcher) may show, and code a game gates on its build mode can differ from production. Key states are injected in the same build and stepped by the kit.`
        : '- Capture path: the title and opening shots run the playtest-mode build (`vite build --mode playtest`) from real input, with the kit not activated (no `?playtest=1`): code a game gates on its build mode (`.env.playtest`, `import.meta.env.MODE`) can differ from production. Key states are injected in the same build and stepped by the kit.'
      : `- Capture path: the title and opening shots run the ${p.target.kind === 'static' ? 'game folder as served' : 'production build'} from real input (no kit).`,
    ...driveLine(drive, p.openings),
    ...(p.pixelArt ? [`- Pixel scale (pixel-art: CSS size x DPR / canvas backing size, a whole number at every size): ${scaled.length ? scaled.map((o) => `${o.size} ${o.pixelScale!.x === o.pixelScale!.y ? o.pixelScale!.x : `${o.pixelScale!.x} x ${o.pixelScale!.y}`}${o.pixelScale!.crisp ? '' : ' (NOT whole: art pixels render at uneven sizes)'}`).join('; ') : 'no canvas measured'}`] : []),
    a ? `- Audio (${first.size}, title, Start and ${Math.max(...p.opening)} s of play): ${count(a.soundStarts, 'sound start')}; music ${!a.music ? 'not measured' : a.music.starts ? `${count(a.music.starts, 'start')}${a.music.startedAfterFirstInput === false ? ', none after the first input' : ''}` : 'never started'}; ${a.files.filter((f) => f.starts > 0).length} of ${count(a.files.length, 'audio file')} fetched were started.${a.warnings.length ? ` Warnings: ${a.warnings.join('; ')}` : ''} A critic cannot hear: score audio from these numbers (no sound start at all is 0).` : '- Audio: not measured',
    ...soundLines(p, first),
    audioLevelsText(packetLevels(p), { codeMade: 'codeMadeAudio' in p && p.codeMadeAudio === true, filesShip: 'audioFilesShip' in p && p.audioFilesShip === true, mix: a?.mix ?? null }),
    packetHitchLine(p.hitch ?? null),
    `- Errors: ${p.openings.map((o) => `${o.size} ${o.consoleErrors.length} console, ${o.pageErrors.length} page, ${count(o.failedRequests.length, 'failed request')}`).join('; ')}`,
    `- ${warn ?? 'console warnings: none'}`,
    ...(p.warnings.length ? ['', '## Warnings', '', ...p.warnings.map((w) => `- ${w}`)] : []),
    '',
    '## Asked for (design/scope.md)',
    '',
    section(scope, 'Asked for'),
    '',
    // the dimensions the user's own words cap (wiki.mts briefCaps): scored against the brief, never a reason for more content
    ...(caps.size ? ['## Capped by the brief (design/scope.md)', '', 'The user asked for this much and no more: score these dimensions against what the brief asks, not the rubric\'s breadth, and never ask for content, modes or features outside "Asked for". PixelRiver counts each as met at its cap.', '', ...[...caps].map(([dim, quote]) => `- \`${dim}\`: "${quote}"`), ''] : []),
    '## Signature hook (design/scope.md)',
    '',
    section(scope, 'Signature hook'),
    '',
    '## Keep list (design/concept.md References and inspirations)',
    '',
    'What the named reference games do that this build keeps (any departure the user approved is named there); check the build against it under `briefFidelity`.',
    '',
    keepListText(concept),
    '',
    '## Art direction (art/direction.md)',
    '',
    artRulesText(direction) ?? '(no filled Palette, Resolution, Silhouettes, Shading or Avoid section on art/direction.md)',
    '',
    ...(judge ? [] : ['## Art learnings (learnings.md)', '', artLearningsText(root) ?? '(no learning names the art area)', '']),
    '## Difficulty curve (design/progression.md)',
    '',
    section(progression, 'Difficulty curve'),
  ];
  if (!judge && p.round > 1) {
    const juice = readText(path.join(wiki, 'polish', 'juice.md'));
    const art = artChangesFor(root, p, git);
    lines.push('', '## Last round (polish/juice.md)', '', lastRoundBlock(juice, { before: p.round }) ?? `(no "### Round" table below round ${p.round} found under "## Critic pass")`, ...(art ? ['', art] : []));
  }
  const out = [`# Critic packet: round ${p.round}`, '', judge ? FRESH_JUDGE.instructions : BRIEF_NOTE, '', ...markBlock('packet', lines), ''];
  if (!judge && p.round > 1) {
    const body = [`## Changes built since round ${p.round - 1}`, '', ...changesDraft(root, p.round, { git, current: p.git })];
    out.push(...markBlock('changes', body, ` draft=${hashOf(body.join('\n'))}`), '');
  }
  const bench = benchmark ?? benchmarkSource(root, p.round, wikiOf);
  const carried = !judge && bench.from ? [`<!-- carried from ${bench.from}: check it still fits this build -->`] : [];
  out.push(...markBlock('benchmark', ['## Genre benchmark', '', ...carried, bench.text]), '');
  out.push(
    ...markBlock('brief', [
      '## The brief (pixelriver-build references/critic-round.md section 2)',
      '',
      criticBriefText(undefined, { round: p.round, minutes: p.agentMinutes ?? null }) ?? 'Read the brief and the 13 dimensions in pixelriver-build references/critic-round.md section 2 and paste them here.',
    ]),
    '',
    ...markBlock('handoff', [
      '## Your handoff (end your scores file with these four lines)',
      '',
      'Scores alone do not say how far you got: two critics at 7.5 differ when one beat the boss and one only reached it. Write, at the end of your scores file and in your answer:',
      '',
      ...HANDOFF_LINES.map((l) => `- \`${l}\``),
      '',
      `Then \`Elapsed: <minutes used> of ${'agentMinutes' in p && typeof p.agentMinutes === 'number' ? p.agentMinutes : '<box>'} min\`. The ending is seen only when a run reached it: an end screen seen only in a key state or a scenario capture is an injected setup. Play before you score \`coreLoop\`, \`controlsFeel\` and \`challengePacing\`: a critic with no run of its own is named when the round is recorded.`,
      '',
      `The builder logs them under the round, with "Rated commit: ${p.git?.commit ? p.git.commit.slice(0, 7) : '<the commit above>'}"${extraDimsOf(p) ? ` and "Scoped round: ${extraDimsOf(p)?.join(', ')}"` : ''}.`,
    ]),
    '',
  );
  return out.join('\n');
}

/** How a size started: the input, ": start not confirmed" when play did not visibly begin, or `none`. */
/**
 * The brief's motion lines: each timed shot's strip (frames after the shot and a difference tile) and what it shows,
 * then the rule that what no capture shows is not absent.
 */
function motionLines(p: Pick<PacketBody, 'openings' | 'states'>) {
  const o = (p.openings ?? []).find((x) => x.motion?.length);
  const st = (p.states ?? []).filter((s) => s.motion);
  const shots = (p.openings ?? []).flatMap((x) => (x.scriptShots ?? []).map((s) => ({ ...s, size: x.size })));
  if (!o && !st.length && !shots.length) return [];
  const after = (m: { shot: string; at?: number }) => (m.at === undefined ? `\`${m.shot}\`` : `${m.shot} at ${m.at} s after Start`);
  const changes = (m: { still: boolean; share: number }) => (m.still ? 'nothing changes' : `${Math.round(m.share * 1000) / 10}% of the frame changes`);
  return [
    ...(o?.motion ?? []).map((m) => `- \`${m.file}\`: motion after ${after(m)} (${o?.size}): ${m.afterMs.length} frames over ${m.afterMs.at(-1)} ms of real play, then a difference tile (pink marks what changed): ${changes(m)}`),
    ...st.flatMap((s) => (s.motion ? [`- \`${s.motion.file}\`: motion in key state "${s.state}" from its frame ${s.motion.fromFrame} (${s.size}, kit-stepped): ${s.motion.afterFrames.length} frames ${STATE_BURST_TICKS} game frames apart, then a difference tile: ${changes(s.motion)}`] : [])),
    ...shots.map((s) => `- \`${s.file}\`: the screenshot "${s.name}" of the --start or --play steps (${s.size}${s.at === null ? ', before Start' : `, ${s.at} s after Start`})`),
    ...(o || st.length ? ['- The strips show the moments after each timed shot, after the first inputs of --start and --play (or the bot\'s start), and after each key state\'s capture (on the first size): a move at another moment is in none of them.'] : []),
    '- What no capture shows is not absent: a move, a reach or a sound the stills and strips miss may be in the build. Before you call something missing, read its code, or play it with `pixelriver playtest script <steps.json> --preview` (start the script with `"resume"` so its waits play the game), and lay two or more of its screenshots side by side with what changed between them: `pixelriver diff <a.png> <b.png>`.',
  ];
}

/**
 * The brief's loud line when nothing drove the opening after Start, its shots repeat, or it got no input (its warning is
 * the packet's first), else none.
 */
function droveNothingLines(p: { warnings?: string[] }) {
  const w = (p.warnings ?? []).find(loudWarning);
  const head = w?.startsWith(DROVE_NOTHING) ? 'The opening drove nothing after Start' : w?.startsWith(IDLE_OPENING) ? 'Nothing moved in the opening after Start' : 'Nothing played the opening after Start';
  return w ? ['', `**${head}.** ${w}. Read the play-* shots as an idle game, not as play: score what play shows from the key states, the scenario captures and the code.`] : [];
}

/** How the opening was driven after Start (packet.json `drive`), read from a packet as written (an older one has none). */
type OpeningDrive = { kit: boolean; bot: string | null; kitSteps: string[] };
function driveOf(p: object): OpeningDrive | null {
  const d: unknown = 'drive' in p ? p.drive : null;
  if (d === null || typeof d !== 'object' || !('kit' in d) || typeof d.kit !== 'boolean') return null;
  const bot = 'bot' in d && typeof d.bot === 'string' ? d.bot : null;
  const steps = 'kitSteps' in d && Array.isArray(d.kitSteps) ? d.kitSteps.filter((s: unknown): s is string => typeof s === 'string') : [];
  return { kit: d.kit, bot, kitSteps: steps };
}

/**
 * The brief's line of how the opening was driven after Start and the game events the kit counted; with the kit off (a
 * packet that says how it was driven), that its events were not counted.
 */
function driveLine(d: OpeningDrive | null, openings: Array<{ size: string; events?: EventCount | null; play?: PlayRun | null }>) {
  if (!d) return [];
  if (!d.kit) return [`- Opening drive: ${openings.some((o) => o.play) ? 'the --play steps in a loop from Start' : 'no input after Start'}; game events after Start: not counted (the opening ran without the kit; in a game with a working kit, a declared bot or an {"until": {"event": "<name>"}} step in --start or --play runs it with the kit on and counts them), so whether the input reached the game shows only in the shots and strips.`];
  const counted = openings.filter((o) => o.events);
  const names = (n: Record<string, number>) => Object.entries(n).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `${k}${v > 1 ? ` x${v}` : ''}`).join(', ');
  return [`- Opening drive: ${d.bot ? `the game's "${d.bot}" bot from Start` : 'the --start/--play steps'}${d.kitSteps.length ? ` (waiting on the kit: ${d.kitSteps.join(', ')})` : ''}; game events after Start: ${counted.length ? counted.map((o) => `${o.size} ${o.events?.afterStart ?? 0}${o.events && Object.keys(o.events.names).length ? ` (${names(o.events.names)})` : ''}`).join('; ') : 'not read'}.`];
}

/** The kit page's own words for a page that never loaded (openKitPage): its time-out is a load time-out, not a stall. */
const PAGE_NOT_LOADED = /^the page did not load\b/;

/**
 * A failed key state's words: a page that never loaded "load timed out (…)" or "load FAILED (…)"; a capture or page
 * call that timed out after the load "load ok | capture timed out (…)", naming the CSS filters over the canvas its page
 * showed (this run's, else the first run's) as the likely cost; anything else as it came. A state run again alone (it
 * timed out the first time) says so.
 */
export function stateFailText(s: { error?: string | null; retriedAlone?: RetriedAlone | null; canvasFilters?: unknown }): string {
  const err = s.error ?? 'failed';
  const alone = s.retriedAlone ? ', run again alone too' : '';
  const timedOut = CAPTURE_TIMEOUT.test(err);
  if (PAGE_NOT_LOADED.test(err)) return `${timedOut ? 'load timed out' : 'load FAILED'} (${err})${alone}`;
  if (!timedOut) return `${err}${alone}`;
  const own = canvasFiltersOf(s.canvasFilters);
  const filters = own?.length ? own : (canvasFiltersOf(s.retriedAlone?.canvasFilters) ?? []);
  return `load ok | capture timed out (${err})${alone}${filters.length ? `; ${pageCostText(filters)}` : ''}`;
}

/**
 * "load ok", "load ok | capture timed out (…)", "load FAILED (…)" for one size, as pixelriver playtest words it: a
 * stall names the starved renderer and, when they were counted (`chromium`), the other test-browser Chromium processes
 * running.
 */
export function loadText(o: { loadOk: boolean; stalled?: string | null; error?: string | null; retriedAlone?: RetriedAlone | null }, chromium?: number | null): string {
  const alone = o.retriedAlone ? ', run again alone too' : '';
  if (o.stalled) return `load ok | capture timed out (${o.stalled}${starvedText(o.stalled, chromium)})${alone}`;
  if (!o.loadOk) return `load FAILED (${o.error ?? 'no response'})${alone}`;
  if (o.error) return `load ok | stopped (${o.error})${alone}`;
  return `load ok${o.retriedAlone ? ` | run again alone after ${o.retriedAlone.firstReason ?? 'a time-out'}: passed` : ''}`;
}

/** The brief's sound lines: the named sounds the opening started, when, and the union over every run so far. */
function soundLines(p: { namedSounds?: ReturnType<typeof namedUnion> }, first: { size: string; audio?: { named?: { declared: string[] | null; started: number; neverPlayed?: string[] } } | null; sounds?: SoundStartAt[] | null } | undefined) {
  const a = first?.audio;
  const out = [];
  if (a?.named) {
    const declared = a.named.declared;
    out.push(`- Named sounds in the opening (${first?.size}): ${declared ? `${a.named.started} of ${declared.length} started` : `${count(a.named.started, 'named sound')} started`}${a.named.neverPlayed?.length ? `; not in the opening: ${a.named.neverPlayed.slice(0, 20).join(', ')}${a.named.neverPlayed.length > 20 ? ', …' : ''}` : ''}.`);
  }
  if (first?.sounds?.length) out.push(`- When they started (seconds after Start; negative: on the title): ${soundStartsText(first.sounds)}.`);
  const u = p.namedSounds;
  if (u) out.push(`- Named sounds over every run and this opening (\`pixelriver audio coverage\`, ${count(u.reports, 'report')} of any build, and the names this build declares): ${u.declared !== null ? `${u.started} of ${u.declared} started` : `${count(u.started, 'named sound')} started`}${u.neverPlayed.length ? `; never played in any run: ${u.neverPlayed.join(', ')}` : ''}${u.retired.length ? `; declared only by older runs (renamed or removed, not counted): ${u.retired.join(', ')}` : ''}. A sound the opening did not reach but another run did still plays in the game: score coverage from this line, the opening from the one above.`);
  return out;
}

function startText(start: { detected: boolean; confirmed: boolean | null; method: string | null }, none: string) {
  if (!start.detected) return none;
  return start.confirmed === false ? `${start.method}: start not confirmed` : start.method;
}

/** One-screen text for the packet. */
export function formatPacket(p: Packet, cwd: string) {
  const rel = (f: string) => toPosix(path.relative(cwd, f)) || f;
  const lines = [`critic packet r${p.round} -> ${rel(p.outDir)} (${p.target.kind}, ${p.sizes.map((s) => s.id).join(', ')}, ${Math.round(p.durationMs / 1000)} s)`];
  // the round's budget window first: the line an agent must not miss
  if (p.window && !p.window.fits) lines.push(`warning: critic round ${p.window.round} does not fit the time budget: ${p.window.why}`);
  for (const s of p.sheets) lines.push(`  sheet ${s.file}: ${s.what}`);
  if (p.contactSheet) lines.push(`  contact sheet: ${p.contactSheet}`);
  for (const c of p.comparisons) lines.push(`  compare ${c.sheet}: palette distance ${c.paletteDistance}${c.regions?.flagged?.length ? `; empty vs the target: ${c.regions.flagged.join(', ')}` : ''}${c.accents ? `; ${accentBrief(c.accents)}` : ''}`);
  if (p.zoom) lines.push(`  zoom ${p.zoom.file}: ${p.zoom.scale}x nearest-neighbour crop of ${p.zoom.from}`);
  for (const l of p.closeups ? closeupLines(p.closeups) : []) lines.push(`  close-ups: ${l}`);
  for (const o of p.openings) lines.push(`size ${o.size}: ${loadText(o, p.chromiumProcesses)}${o.events ? ` | game events after Start ${o.events.afterStart}` : ''}${o.bot ? ` | bot ${o.bot.id}${o.bot.ok ? '' : ' did not start'}` : ''}`);
  lines.push(`start input: ${p.openings.map((o) => `${o.size} ${startText(o.start, 'NOT detected')}`).join('; ')}`);
  if (p.pixelArt) {
    const scaled = p.openings.filter((o) => o.pixelScale);
    lines.push(`pixel scale: ${scaled.length ? scaled.map((o) => `${o.size} ${pixelScaleText(o.pixelScale!).replace(/^pixel scale /, '')}${o.pixelScale!.crisp ? '' : ' NOT whole'}`).join('; ') : 'no canvas measured'}`);
  }
  const warn = warningsLine(p.consoleWarnings ?? []);
  if (warn) lines.push(warn);
  if (p.window?.look) lines.push(`note: ${p.window.why}`);
  if (p.window?.fits && p.window.extra) lines.push(`note: ${p.window.why}; the brief asks the critics to score only those`);
  for (const w of p.warnings) lines.push(`warning: ${w}`);
  for (const n of p.notes) lines.push(`note: ${n}`);
  const b = p.brief;
  const hand = 'keep this file for the host';
  const bench = b.benchmark === 'placeholder' ? `fill the genre benchmark, ${hand}` : b.benchmark === 'filled' ? hand : `genre benchmark carried from ${b.benchmark}: check it, ${hand}`;
  const how = b.mode === 'kept'
    ? 'kept as it was: --keep-brief'
    : b.mode === 'regenerated'
      ? `regenerated: the marked blocks are new; your own text${b.benchmark === 'placeholder' ? '' : ', the filled genre benchmark'} and an edited changes draft stay${b.benchmark === 'placeholder' ? '; fill the genre benchmark' : ''}`
      : `${b.mode === 'replaced' ? 'new, the old one is brief.old.md' : 'new'}; ${bench}`;
  lines.push(`brief: ${rel(b.file)} (${how})`);
  lines.push(FRESH_JUDGE.instructions);
  lines.push('Give each critic judge.md and the current evidence. Keep the genre benchmark in both files in sync. For UI, start with sheets/ui-swap.png and sheets/ui-glance.png alone.');
  lines.push(`images for the critic: ${p.images} (sheets and comparisons; keep a packet to about 40)`);
  // the record command the round ends with, every flag it needs, so it is never refused one flag at a time
  lines.push(`then, once the round is logged: pixelriver critic record --round ${p.round} --mode workflow --agents <n> (the workflow's recordCommand), or --mode subagents --agents <n> --fallback "<why not a workflow>", or --mode single --fallback "<why not a workflow>"`);
  return lines.join('\n');
}
