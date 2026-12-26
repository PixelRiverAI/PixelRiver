// A play session: one page of the game kept open between moves (`pixelriver playtest step`), so whoever plays it makes a
// few moves, looks at the pictures, thinks and moves again. The kit's clock stands still while they think and runs exact
// frames while a move plays, so nothing happens that they did not see. A session takes only what a player's hands can do
// (PLAYER_STEPS): a setup is chosen when it starts (`--from`), never in the middle, and the game's state is never read
// out. Each turn gives the picture it ended on, a strip of the move, and the sounds and game events that were heard.
// warm-host.mts keeps the browser and the pages; this file is one page.
import { rmSync } from 'node:fs';
import path from 'node:path';
import type { Browser, Page } from 'playwright';
import { errorMessage } from './guards.mts';
import { callKit, firstPause, kitUrl, LOADER_WAIT_MS, loaderText, markDocument, openKitPage, PAGE_LOAD_MS, PAGE_SILENT_MS, runStep, startLimit, stopsAnswering, stuckText, unexpectedLoad, waitForKit, waitOutLoader, warmCapture } from './kit-driver.mts';
import { CliError, count, usage } from './output.mts';
import { readAudioStats } from './page-watch.mts';
import type { AudioRaw } from './page-watch.mts';
import { toPosix } from './paths.mts';
import { describeStep, PAD_BUTTONS, parseJsonText, parseScript, parseStep, SpecError } from './scenario-spec.mts';
import type { ParsedStep } from './scenario-spec.mts';
import { writeSheet } from './sheet.mts';
import { capped } from './three-probe.mts';
import type { parseSizes } from './viewports.mts';

type Viewport = ReturnType<typeof parseSizes>[number];
type Ctx = Parameters<typeof runStep>[1];

/** The steps a session takes: what a player's hands can do. No setup, no state read, no bot, no snapshot. */
export const PLAYER_STEPS: readonly string[] = Object.freeze(['keys', 'tick', 'click', 'tap', 'drag', 'pad', 'pointer', 'wait', 'blur', 'reload']);
/** The longest turn, in frames of game time (a minute): longer and the player no longer looks between moves. */
export const MAX_TURN_FRAMES = 3600;
/** The most wall time the wait steps of one turn add up to. */
const MAX_TURN_WAIT_MS = 10_000;
/** A strip holds at most this many frames, the last being the picture the turn ends on; a turn shorter than MIN_STRIP_FRAMES gets none. */
export const STRIP_FRAMES = 6;
const MIN_STRIP_FRAMES = 6;
/** A strip's frame that took longer than this to read back (a heavy scene in software) is the turn's last: the end picture is what counts. */
const SLOW_FRAME_MS = 2500;
/** The wait for one picture. */
const SHOT_MS = 30_000;
const CALL_MS = 10_000;
/** The wait for a page that loaded again under a failed move (kit-driver.mts unexpectedLoad). */
const RELOAD_WAIT_MS = 3000;
/** Frames ticked after a setup, so the picture shows it drawn. */
const SETUP_FRAMES = 2;

/** The words for keys whose name is longer than what a player calls them. */
const KEY_WORDS: Readonly<Record<string, string>> = Object.freeze({
  left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', space: 'Space', enter: 'Enter', return: 'Enter', esc: 'Escape', escape: 'Escape',
  tab: 'Tab', shift: 'ShiftLeft', ctrl: 'ControlLeft', control: 'ControlLeft', alt: 'AltLeft', backspace: 'Backspace', delete: 'Delete',
});
const KEY_NAME = /^(?:Key[A-Z]|Digit\d|Arrow(?:Left|Right|Up|Down)|F(?:[1-9]|1[0-2])|Numpad(?:\d|Add|Subtract|Multiply|Divide|Decimal|Enter)|(?:Shift|Control|Alt|Meta)(?:Left|Right)|Space|Enter|Escape|Tab|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Comma|Period|Slash|Semicolon|Quote|BracketLeft|BracketRight|Backslash|Backquote|Minus|Equal)$/;

/** The key a word names ("right", "x", "3", "KeyW"), or null. */
function keyOf(word: string): string | null {
  const w = word.toLowerCase();
  if (Object.hasOwn(KEY_WORDS, w)) return KEY_WORDS[w];
  if (/^[a-z]$/.test(w)) return `Key${w.toUpperCase()}`;
  if (/^\d$/.test(w)) return `Digit${w}`;
  return KEY_NAME.test(word) ? word : null;
}

const MOVE_HELP = 'moves are "<key>[+<key>] <frames>" separated by commas: "right 30, right+space 14, wait 20, enter, click 640x360"; the game runs 60 frames a second, wait lets frames pass with nothing held, and a key with no number is one tap. A JSON step list works too (pixelriver playtest --help)';
const frames = (word: string | undefined, move: string): number => {
  const n = Number(word);
  if (!Number.isInteger(n) || n < 1 || n > MAX_TURN_FRAMES) usage(`"${move}": ${word} is no number of frames from 1 to ${MAX_TURN_FRAMES}; ${MOVE_HELP}`);
  return n;
};

/** One move in words as a kit step. */
function moveOf(move: string): ParsedStep {
  const [head, ...rest] = move.split(/\s+/);
  const verb = head.toLowerCase();
  if (verb === 'wait' && rest.length === 1) return parseStep({ tick: frames(rest[0], move) });
  if ((verb === 'click' || verb === 'tap') && rest.length >= 1 && rest.length <= 2) {
    const at = /^(\d{1,5})x(\d{1,5})$/i.exec(rest[0]);
    if (!at) usage(`"${move}": write the point as <x>x<y> in the picture's pixels, e.g. "${verb} 640x360"`);
    return parseStep({ [verb]: { x: Number(at[1]), y: Number(at[2]), ...(rest[1] === undefined ? {} : { frames: frames(rest[1], move) }) } });
  }
  if (verb === 'pad' && rest.length >= 1 && rest.length <= 2 && PAD_BUTTONS.includes(rest[0].toLowerCase())) return parseStep({ pad: { press: [rest[0].toLowerCase()], ...(rest[1] === undefined ? {} : { frames: frames(rest[1], move) }) } });
  if (rest.length > 1) usage(`"${move}" is no move: ${MOVE_HELP}`);
  const keys = head.split('+').map((w) => keyOf(w) ?? usage(`"${move}": "${w}" is no key: name the key the game uses for it (its controls say which), such as space, x, enter or right; ${MOVE_HELP}`));
  if (rest.length === 0) return parseStep(keys.length === 1 ? { keys } : { keys: { down: keys, frames: 2 } });
  return parseStep({ keys: { down: keys, frames: frames(rest[0], move) } });
}

/** The frames of game time a step plays (a drag's path takes about its `ms`; a wait, a blur and a reload take none). */
function framesOf(s: ParsedStep): number {
  const n = typeof s.frames === 'number' ? s.frames : 0;
  if (s.kind === 'tick') return Number(s.n) || 0;
  if (s.kind === 'keys') return n * (Array.isArray(s.press) ? s.press.length : 1);
  if (s.kind === 'pad') return n * (Array.isArray(s.press) ? s.press.length : 1);
  if (s.kind === 'drag') return n + Math.round((Number(s.ms) || 0) / (1000 / 60));
  return n;
}
export const turnFrames = (steps: readonly ParsedStep[]) => steps.reduce((sum, s) => sum + framesOf(s), 0);

/** A turn's moves: words ("right 30, space 2") or the kit's JSON step list; refused (a usage error) for a step a player has no hands for. */
export function parseMoves(text: string): ParsedStep[] {
  const t = text.trim();
  if (!t) usage(`no moves given: ${MOVE_HELP}`);
  let steps: ParsedStep[];
  if (/^[[{"]/.test(t)) {
    try {
      const raw = parseJsonText(t, 'the moves');
      steps = parseScript(Array.isArray(raw) ? raw : [raw], 'moves').steps;
    } catch (err) {
      if (err instanceof SpecError) return usage(err.message);
      throw err;
    }
  } else steps = t.split(/[,;\n]+/).map((m) => m.trim()).filter(Boolean).map(moveOf);
  if (!steps.length) usage(`no moves given: ${MOVE_HELP}`);
  const other = steps.find((s) => !PLAYER_STEPS.includes(s.kind));
  if (other) usage(`"${describeStep(other)}" is nothing a player can do: a session takes ${PLAYER_STEPS.join(', ')} (a setup is chosen when it starts: new --from <setup>; for anything else run pixelriver playtest script)`);
  const total = turnFrames(steps);
  if (total > MAX_TURN_FRAMES) usage(`these moves play ${total} frames: a turn is at most ${MAX_TURN_FRAMES} (a minute); play it in several and look at the picture between them`);
  const waits = steps.reduce((ms, s) => ms + (s.kind === 'wait' ? Number(s.ms) || 0 : 0), 0);
  if (waits > MAX_TURN_WAIT_MS) usage(`these moves wait ${waits} ms: at most ${MAX_TURN_WAIT_MS} in a turn, and wall time does not move the game (its clock stands still): use "wait <frames>"`);
  return steps;
}

/** The frames of a turn at which its strip gets a picture: evenly spread, the last one left to the end picture. */
export function stripAt(total: number, max: number = STRIP_FRAMES): number[] {
  if (total < MIN_STRIP_FRAMES) return [];
  const at = Array.from({ length: max - 1 }, (_, i) => Math.round(((i + 1) * total) / max));
  return [...new Set(at)].filter((f) => f >= 1 && f < total);
}

/** How often something was heard in a turn, by name. */
export type Heard = Array<{ name: string; n: number }>;
/** Sounds started so far by name: the game's named ones, else the audio files by their file name, else a count with no name. */
function soundTally(raw: AudioRaw | null): Map<string, number> {
  const out = new Map<string, number>(Object.entries(raw?.named?.counts ?? {}));
  let filed = 0;
  for (const [url, u] of Object.entries(raw?.byUrl ?? {})) {
    const name = decodeURIComponent(url.split(/[?#]/)[0].split('/').pop() ?? '').replace(/\.\w+$/, '') || 'a sound file';
    out.set(name, (out.get(name) ?? 0) + u.starts);
    filed += u.starts;
  }
  const nameless = (raw?.soundStarts ?? 0) + (raw?.mediaPlays ?? 0) - filed;
  if (!out.size && nameless > 0) out.set('a sound', nameless);
  return out;
}
/** What `now` has more of than `was`; a page that loaded again counts from nothing. */
export function heardSince(was: ReadonlyMap<string, number>, now: ReadonlyMap<string, number>): Heard {
  const fresh = [...was].some(([name, n]) => (now.get(name) ?? 0) < n);
  return [...now].map(([name, n]) => ({ name, n: n - (fresh ? 0 : was.get(name) ?? 0) })).filter((s) => s.n > 0);
}

/** One turn, as its report says it. Paths are project-relative. */
export type TurnReport = {
  session: string; turn: number; from: string | null; moves: string[]; frames: number; clockFrame: number | null;
  picture: string; /** The picture's pixels per point a click names (2 on a phone size). */ scale: number; strip: string | null; stripFrames: number[]; sounds: Heard; events: Heard;
  failed: { move: string; error: string } | null; notes: string[]; pageErrors: string[];
};

/** Two animation frames, at most `ms`: the page paints what the last frame of the game drew. */
const painted: (ms: number) => Promise<void> = (ms) =>
  new Promise((done) => {
    const timer = setTimeout(done, ms);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      clearTimeout(timer);
      done();
    }));
  });

const reason = (err: unknown) => String(errorMessage(err) ?? err).split('\n')[0];

/** One open page of the game: its turns, until it is closed. */
export class PlaySession {
  readonly name: string;
  readonly from: string | null;
  /** Turns taken so far (the picture it opened on is one). */
  turn: number;
  /** The last turn's report. */
  last: TurnReport | null = null;
  readonly #page: Page;
  readonly #close: () => Promise<void>;
  readonly #ctx: Ctx;
  readonly #errors: readonly string[];
  readonly #root: string;
  #seq = 0;
  #sounds = new Map<string, number>();
  #errorsSeen = 0;
  /** Why the page can play no more though it is still there (it crashed, or its own code holds it), or null. */
  #lost: string | null = null;
  /** What the next turn's report says first. */
  readonly #notes: string[] = [];

  constructor(o: { name: string; from: string | null; turn: number; root: string; page: Page; ctx: Ctx; errors: readonly string[]; close: () => Promise<void> }) {
    this.name = o.name;
    this.from = o.from;
    this.turn = o.turn;
    this.#root = o.root;
    this.#page = o.page;
    this.#ctx = o.ctx;
    this.#errors = o.errors;
    this.#close = o.close;
    this.#page.on('crash', () => {
      this.#lost = 'the page crashed';
    });
  }

  /** Whether its page can still be played (the browser can go away under it, and a game can lock its page up for good). */
  get open(): boolean {
    return this.#lost === null && !this.#page.isClosed();
  }

  /** Whether its page still answers: one silent for PAGE_SILENT_MS is stuck in its own code (an endless loop), one that is only slow is not. */
  async answers(): Promise<boolean> {
    return !(await stopsAnswering(this.#page, PAGE_SILENT_MS));
  }

  /** Throws when the page crashed or answers nothing any more (`doing`: what it was asked last): no later move could be played on it. */
  async #alive(doing: string): Promise<void> {
    if (this.#lost === null && !(await this.answers())) this.#lost = stuckText(PAGE_SILENT_MS);
    if (this.#lost !== null) throw new Error(`${doing}: ${this.#lost}`);
  }

  /** Play `steps` and report the turn; with none, the picture of the game as it stands. A move that fails ends the turn there. */
  async play(steps: readonly ParsedStep[]): Promise<TurnReport> {
    const ctx = this.#ctx;
    const page = this.#page;
    const dir = ctx.outDir;
    if (dir === undefined) throw new Error('a play session needs a folder for its pictures');
    this.turn += 1;
    const id = `t${String(this.turn).padStart(3, '0')}`;
    const before = await this.#clock();
    const taken: Array<{ frame: number; file: string }> = [];
    const notes = this.#notes.splice(0);
    let failed: TurnReport['failed'] = null;
    const peek: NonNullable<Ctx['framePeek']> = {
      at: stripAt(turnFrames(steps)),
      seen: 0,
      take: async (frame) => {
        const file = path.join(dir, `${id}-f${frame}.png`);
        const t0 = Date.now();
        await capped(page.evaluate(painted, 500).catch(() => {}), CALL_MS);
        await page.screenshot({ path: file, timeout: SHOT_MS });
        taken.push({ frame, file });
        if (Date.now() - t0 > SLOW_FRAME_MS) peek.at = [];
      },
    };
    ctx.framePeek = peek;
    try {
      for (const step of steps) {
        let r: Awaited<ReturnType<typeof runStep>>;
        try {
          r = await runStep(step, ctx);
        } catch (err) {
          r = { ok: false, error: reason(err) };
        }
        const moved = await unexpectedLoad(ctx, { waitMs: r.ok ? 0 : RELOAD_WAIT_MS });
        if (!r.ok && !moved) await this.#alive(`at "${describeStep(step)}"`);
        if (moved) {
          notes.push('the game loaded its page again by itself: it is back at its start');
          await this.#ready();
        }
        // a page the player loaded again starts its sounds and events from nothing
        if (step.kind === 'reload') this.#fresh();
        if (!r.ok) failed = { move: describeStep(step), error: String(r.error ?? 'failed') };
        if (moved || failed) break;
      }
    } finally {
      delete ctx.framePeek;
    }
    const shot = await runStep({ kind: 'screenshot', name: id, settleMs: 250 }, ctx);
    if (!shot.ok || typeof shot.file !== 'string') {
      await this.#alive(`at the picture of turn ${this.turn}`);
      throw new Error(`the picture of turn ${this.turn} could not be taken: ${shot.error ?? 'no file'}`);
    }
    const after = await this.#clock();
    const played = peek.seen || (before !== null && after !== null ? Math.max(0, after - before) : 0);
    const strip = taken.length ? path.join(dir, `${id}-strip.png`) : null;
    if (strip) writeSheet({ out: strip, files: [...taken.map((x) => x.file), shot.file], labels: [...taken.map((x) => `+${x.frame} f`), `+${played} f: the end`], cols: 3, height: 270 });
    for (const x of taken) rmSync(x.file, { force: true });
    const heard = await this.#hear();
    const errors = this.#errors.slice(this.#errorsSeen);
    this.#errorsSeen = this.#errors.length;
    const rel = (f: string) => toPosix(path.relative(this.#root, f));
    this.last = {
      session: this.name, turn: this.turn, from: this.from, moves: steps.map(describeStep), frames: played, clockFrame: after,
      picture: rel(shot.file), scale: ctx.viewport?.deviceScaleFactor || 1, strip: strip && rel(strip), stripFrames: strip ? [...taken.map((x) => x.frame), played] : [], ...heard,
      failed, notes, pageErrors: errors.slice(0, 5),
    };
    return this.last;
  }

  /** Close its page (the browser stays: warm-host.mts). */
  async close(): Promise<void> {
    await this.#close().catch(() => {});
  }

  /** After a load: the kit is there and its clock stands, any loader is gone, and the page is the one the session expects. */
  async #ready(): Promise<string | null> {
    const readyMs = startLimit(this.#root);
    await waitForKit(this.#page, readyMs);
    await firstPause(this.#page, () => CALL_MS, () => readyMs, { readyMs });
    this.#fresh();
    const loader = await this.#settle();
    await markDocument(this.#ctx);
    return loader;
  }

  /** A new document: its kit numbers events from 1 and its sounds are counted from none. */
  #fresh(): void {
    this.#seq = 0;
    this.#sounds = new Map();
  }

  /** Wait out a loader, the game getting a few frames meanwhile; what still shows after that, else null. */
  async #settle(): Promise<string | null> {
    return waitOutLoader(this.#page, LOADER_WAIT_MS, () => callKit(this.#page, 'tick', [6]).catch(() => null));
  }

  async #clock(): Promise<number | null> {
    return callKit(this.#page, 'state').then((s) => s.clock.frame, () => null);
  }

  /** The sounds and game events since the last turn. */
  async #hear(): Promise<{ sounds: Heard; events: Heard }> {
    const now = soundTally(await readAudioStats(this.#page));
    const sounds = heardSince(this.#sounds, now);
    this.#sounds = now;
    const log = await callKit(this.#page, 'events', [this.#seq]).catch(() => null);
    const names = new Map<string, number>();
    for (const e of log?.events ?? []) names.set(e.name, (names.get(e.name) ?? 0) + 1);
    if (log) this.#seq = log.nextSeq;
    return { sounds, events: [...names].map(([name, n]) => ({ name, n })) };
  }

  /** Bring a fresh page to where the session starts: the game ready, then the setup it plays from. */
  async start(): Promise<void> {
    let loader = await this.#ready();
    await warmCapture(this.#page);
    if (this.from !== null) {
      const r = await runStep({ kind: 'inject', name: this.from }, this.#ctx).catch((err: unknown) => ({ ok: false, error: reason(err) }));
      if (!r.ok) await this.#alive(`at the setup "${this.from}"`);
      if (!r.ok) throw new CliError(`${this.name} cannot start from "${this.from}": ${r.error}`, 1, { error: { code: 'step-setup', fix: 'name a setup the game declares (definePlaytest({ scenarios })), or leave --from out to start at the title' } });
      await runStep({ kind: 'tick', n: SETUP_FRAMES }, this.#ctx);
      loader = await this.#settle();
    }
    if (loader) this.#notes.push(`after ${count(LOADER_WAIT_MS / 1000, 'second')} the game ${loaderText(loader)}`);
    // what was heard and logged while it got here belongs to no turn
    await this.#hear();
    this.#errorsSeen = 0;
  }
}

/**
 * Open a session: a fresh page of `browser` on the served game, the kit on and its clock standing, at `from`'s setup when
 * one is named. Its pictures go to `dir`, numbered on from `turn`. Throws when the game has no usable kit, does not load,
 * or does not know the setup.
 */
export async function openPlaySession(browser: Browser, url: string, o: { name: string; root: string; dir: string; from: string | null; seed: number; viewport: Viewport; staticBuild: boolean; turn: number }): Promise<PlaySession> {
  const opened = await openKitPage(browser, kitUrl(url, { seed: o.seed, paused: true }), { viewport: o.viewport, audio: true, pad: true, threeProbe: false, timeoutMs: Math.max(PAGE_LOAD_MS, startLimit(o.root)) });
  const ctx: Ctx = { page: opened.page, outDir: o.dir, screenshots: [], viewport: o.viewport, kit: true, clockMode: 'paused', staticBuild: o.staticBuild, loads: opened.loads, root: o.root };
  const session = new PlaySession({ name: o.name, from: o.from, turn: o.turn, root: o.root, page: opened.page, ctx, errors: opened.pageErrors, close: () => opened.context.close() });
  try {
    await session.start();
    return session;
  } catch (err) {
    await session.close();
    throw err;
  }
}
