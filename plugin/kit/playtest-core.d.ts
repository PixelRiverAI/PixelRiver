// Types for playtest-core.js (the window.__playtest surface, protocol version 2).

export declare const PROTOCOL_VERSION: 2;
export declare const LIMITS: {
  maxSteps: number;
  maxTimeScale: number;
  maxFrameMs: number;
  events: number;
  recentErrors: number;
  errorBuffer: number;
  snapshots: number;
  hitches: number;
  hitchMs: number;
};

/** One hitch: a frame (or a kit call's step or paint) whose wall time passed LIMITS.hitchMs. */
export interface Hitch {
  seq: number;
  /** frame: an animation frame (its wall dt); boot: one before the game was ready; tick / watch: a kit call on a paused clock (its worst step or its paint). */
  kind: 'frame' | 'boot' | 'tick' | 'watch';
  /** The ms graded: a frame's wall dt less the kit calls before it (graded 'wall'), or its own steps and paint ('work'). */
  ms: number;
  /** performance.now() when it ended. */
  at: number;
  /** The kit frame after it. */
  frame: number;
  steps: number;
  /** Wall ms in the game's steps plus its paint (the rest of a 'wall' frame's graded ms is the browser: compiles, uploads, GC). */
  workMs: number;
  stepMs: number;
  worstStepMs?: number;
  paintMs: number;
  /** A frame's raw wall dt since the frame before. */
  dtMs?: number;
  /** Wall ms spent inside window.__playtest calls since the frame before (taken off dtMs: the driver's time). */
  callMs?: number;
  /** 'wall': dtMs less callMs; 'work': its steps and paint (a paused frame with no step, whose gap is the driver's, or the first after the page was hidden or shown). */
  graded?: 'wall' | 'work';
  mode: 'running' | 'paused';
  /** Events emitted during it (at most 8). */
  events?: string[];
}

export interface HitchReport {
  thresholdMs: number;
  /** Animation frames seen since the ring was cleared. */
  frames: number;
  forMs: number;
  worst: { ms: number; kind: Hitch['kind']; frame: number; at: number } | null;
  /** Spans at or over 50, 100, 250 and 1000 ms. */
  over: { 50: number; 100: number; 250: number; 1000: number };
  /** The latest frames' graded ms. */
  recent: number[];
  hitches: Hitch[];
  nextSeq: number;
}

export interface Clock {
  mode: 'running' | 'paused';
  timeScale: number;
  frame: number;
  simTimeMs: number;
  fixedDtMs: number;
  seed: number;
}

export interface ActionSpec {
  /** Documentation only: { name: "what it means" }. */
  params?: Record<string, string>;
  /** Is the action allowed right now? Default: always. */
  legal?: () => boolean;
  apply: (params: Record<string, unknown>) => void;
  /** The live editor shows actions as buttons: its label (default: the id), group and tooltip. */
  label?: string;
  group?: string;
  hint?: string;
}

export interface ObjectiveSpec {
  id: string;
  describe: string;
  /** Evaluated after every step; false → true emits `objective_complete` {id}. */
  done: () => boolean;
}

/**
 * What a bot may do (seed values; any other word is allowed). A run is `reachability` (never proof of fun or
 * difficulty) when controls is "all characters", aim "perfect", info "full" or reactionMs under 150 (or missing).
 */
export interface BotPrivileges {
  /** "active character" | "one character" | "all characters" | … ("none": the idle baseline). */
  controls: string;
  /** May it switch the active character? */
  switching?: boolean;
  /** Its reaction time in ms (a person: 150 or more). */
  reactionMs?: number;
  /** "none" | "assist" | "perfect" | … */
  aim?: string;
  /** "screen" (what a player sees) | "full" (hidden state too) | … */
  info?: string;
  notes?: string;
  [key: string]: unknown;
}

export interface BotSpec {
  describe: string;
  privileges: BotPrivileges;
  /** Called by bot(id, params): start playing. */
  start: (params?: Record<string, unknown>) => void;
  stop: () => void;
  /** Called once per fixed step while the bot runs, before the game's step. */
  update?: (dtMs: number, simTimeMs: number, frame: number) => void;
}

export type BotProof = 'baseline' | 'reachability' | 'experience';

export interface BotInfo {
  id: string;
  describe: string;
  privileges: BotPrivileges;
  proof: BotProof;
  /** Why it is not `experience`. */
  why: string[];
  builtIn?: true;
}

export interface PlaytestDefinition {
  actions?: Record<string, ActionSpec>;
  /** Bot policies a scenario's {"bot": "<id>"} step starts ("idle", no input at all, is built in). */
  bots?: Record<string, BotSpec>;
  objectives?: ObjectiveSpec[];
  /** Setup scenarios for inject(name): jump to a boss, a level, the ending. */
  scenarios?: Record<string, () => void>;
  /** Event names this game emits (listed by discover()). */
  events?: string[];
  /** The game's own JSON state projection (state().game). */
  state?: () => unknown;
  /** Entities with an `id` (state().entities; paths select them with #id). */
  entities?: () => Array<{ id: string; [key: string]: unknown }>;
  /** Plain-JSON copy of everything a step changes; restore(blob) puts it back. */
  snapshot?: () => unknown;
  restore?: (blob: any) => void;
  /** Rebuild the game from a seed (called by reset(seed)). */
  reset?: (seed: number) => void;
  /**
   * Place a framing's cast for a {"stage": {...}} script step (by convention { player: { x, y, facing, pose },
   * enemies: [{ id, x, y, facing }], only: true, camera: { x, y, view } }); return { ok: false, error } to refuse.
   */
  stage?: (spec: Record<string, unknown>) => void | { ok?: boolean; error?: string; [key: string]: unknown };
  /**
   * The game's own mute, so the Play window's Mute and the game's (its M key, its Settings switch) follow each other:
   * `muted()` reads it, `mute(on)` sets it as the game's own control does (settings, save, HUD).
   */
  sound?: SoundHook;
}

/** The game's own mute (definePlaytest({ sound })). */
export interface SoundHook {
  muted: () => boolean;
  mute: (on: boolean) => void;
}

export interface PlaytestEvent {
  seq: number;
  name: string;
  frame: number;
  data?: unknown;
}

export interface CapturedError {
  message: string;
  source?: string;
  line?: number;
  frame: number;
}

export interface Refusal {
  ok: false;
  error: string;
  [key: string]: unknown;
}

export interface PlaytestState {
  ready: boolean;
  clock: Clock;
  game: unknown;
  entities?: Array<Record<string, unknown>>;
  objectives: Array<{ id: string; describe: string; done: boolean }>;
  counters: Record<string, number>;
  errors: { total: number; recent: CapturedError[] };
}

export interface PlaytestApi {
  version: 2;
  state(): PlaytestState;
  discover(): {
    version: 2;
    ready: boolean;
    clock: Clock;
    actions: Array<{ id: string; params?: Record<string, string>; legal: boolean; label?: string; group?: string; hint?: string }>;
    objectives: Array<{ id: string; describe: string; done: boolean }>;
    scenarios: string[];
    events: string[];
    snapshots: string[];
    hooks: Record<'state' | 'entities' | 'snapshot' | 'restore' | 'reset', boolean>;
    bots: BotInfo[];
    activeBot: string | null;
    rngDraws: number;
    limits: typeof LIMITS;
  };
  pause(): { ok: true; clock: Clock };
  resume(): { ok: true; clock: Clock };
  tick(n?: number): { ok: true; frames: number; clock: Clock; error?: undefined } | Refusal;
  dilate(factor: number): { ok: true; clock: Clock; error?: undefined } | Refusal;
  watch(opts: { event?: string; objective?: string; maxFrames?: number }):
    | { ok: true; hit: boolean; frames: number; clock: Clock; firedEvent?: PlaytestEvent; objective?: string; error?: undefined }
    | Refusal;
  random(): number;
  reset(seed: number): { ok: true; gameReset: boolean; clock: Clock; note?: string; error?: undefined } | Refusal;
  emit(name: string, data?: unknown): void;
  events(sinceSeq?: number): { events: PlaytestEvent[]; nextSeq: number; dropped: number };
  act(id: string, params?: Record<string, unknown>): { ok: true; error?: undefined } | Refusal;
  inject(name: string): { ok: true; clock: Clock; error?: undefined } | Refusal;
  /** Run the game's stage hook on a plain-JSON spec (refused when the game registers none). */
  stage(spec: Record<string, unknown>): { ok: true; clock: Clock; staged?: unknown; error?: undefined } | Refusal;
  /** The game's own mute through its sound hook: read it, or set it with { muted } (refused when the game registers none). */
  sound(set?: { muted: boolean }): { ok: true; muted: boolean; error?: undefined } | Refusal;
  snapshot(name: string): { ok: true; clock: Clock; error?: undefined } | Refusal;
  restore(name: string): { ok: true; clock: Clock; error?: undefined } | Refusal;
  definePlaytest(def: PlaytestDefinition): void;
  setReady(ready: boolean): void;
  /** Paint on the next frame while the clock is paused (a paused clock paints only after a change). */
  invalidate(): { ok: true };
  /** The hitch ring: real wall time per frame and per kit step or paint. `since`: hitches after that seq; `clear`: a new window after reading. */
  hitches(opts?: { since?: number; clear?: boolean }): HitchReport;
  /** Start a bot (stopping the running one) or stop it with null. */
  bot(id: string | null, params?: Record<string, unknown>):
    | { ok: true; id: string; privileges: BotPrivileges; proof: BotProof; why: string[]; clock: Clock; stopped?: undefined; error?: undefined }
    | { ok: true; stopped: string | null; clock: Clock; id?: undefined; privileges?: undefined; proof?: undefined; why?: undefined; error?: undefined }
    | Refusal;
  /** The live editor (editor-core.js), installed with the kit. */
  editor?: import('./editor-core.js').EditorApi;
}

export interface HumanizeOptions {
  /** Game time before a call reaches the wrapped function (ms). */
  reactionMs?: number;
  /** Probability (0-1) that a call is dropped. */
  dropRate?: number;
  /** Numeric `aim` / `angle` fields of the first argument move by up to ± this. */
  aimJitter?: number;
  /** Its own stream's seed (default: from the clock seed); reset(seed) restarts the stream, snapshots keep it. */
  seed?: number;
}

export interface Binding {
  advance: (dtMs: number, simTimeMs: number, frame: number) => void;
  render?: () => void;
  ready?: () => boolean;
}

export declare const IDLE_BOT: 'idle';
export declare const HUMAN_REACTION_MS: number;
/** How often a paused, unchanged clock repaints (ms); a change repaints at once. */
export declare const PAUSED_REPAINT_MS: number;
export declare function botProof(privileges: unknown): { proof: BotProof; why: string[] };
export declare function normalizeSeed(seed: unknown): number;
export declare function makeRng(seed: number): { state: number; next(): number };
/** The hitch ring behind PlaytestApi.hitches(). */
export declare class HitchRing {
  constructor(now: () => number);
  clear(): void;
  tally(kind: Hitch['kind'], ms: number, frame: number, now?: (() => number) | null): void;
  note(entry: Partial<Hitch> & { kind: Hitch['kind']; ms: number; at: number }): void;
  read(sinceSeq?: number): HitchReport;
}

export declare class PlaytestCore {
  constructor(opts?: { seed?: number; fixedDtMs?: number; startPaused?: boolean; log?: (msg: string) => void; now?: () => number });
  clock: Clock;
  attach(binding: Binding): void;
  setReady(ready: boolean): void;
  isReady(): boolean;
  frame(wallDtMs: number): void;
  /** The next animation frame's gap is not the game's (the page was hidden or shown). */
  noteGap(): void;
  paint(): boolean;
  invalidate(): { ok: true };
  hitches(opts?: { since?: number; clear?: boolean }): HitchReport;
  clockState(): Clock;
  pause(): ReturnType<PlaytestApi['pause']>;
  resume(): ReturnType<PlaytestApi['resume']>;
  dilate(factor: number): ReturnType<PlaytestApi['dilate']>;
  tick(n?: number): ReturnType<PlaytestApi['tick']>;
  watch(opts: Parameters<PlaytestApi['watch']>[0]): ReturnType<PlaytestApi['watch']>;
  random(): number;
  reset(seed: number): ReturnType<PlaytestApi['reset']>;
  emit(name: string, data?: unknown): void;
  events(sinceSeq?: number): ReturnType<PlaytestApi['events']>;
  recordError(e: unknown): void;
  define(def: PlaytestDefinition): void;
  state(): PlaytestState;
  discover(): ReturnType<PlaytestApi['discover']>;
  act(id: string, params?: Record<string, unknown>): ReturnType<PlaytestApi['act']>;
  inject(name: string): ReturnType<PlaytestApi['inject']>;
  snapshot(name: string): ReturnType<PlaytestApi['snapshot']>;
  restore(name: string): ReturnType<PlaytestApi['restore']>;
  /** Run the game's stage hook on a plain-JSON spec (refused when the game registers none). */
  stage(spec: Record<string, unknown>): ReturnType<PlaytestApi['stage']>;
  /** The game's own mute through its sound hook. */
  sound(set?: { muted: boolean }): ReturnType<PlaytestApi['sound']>;
  bots(): BotInfo[];
  bot(id: string | null, params?: Record<string, unknown>): ReturnType<PlaytestApi['bot']>;
  humanize<F extends (...args: any[]) => void>(fn: F, opts?: HumanizeOptions): ((...args: Parameters<F>) => boolean) & { stats: { calls: number; dropped: number; delivered: number } };
  api(): PlaytestApi;
}

export declare function installPlaytest(opts?: { seed?: number; fixedDtMs?: number; startPaused?: boolean; target?: any }): PlaytestCore;

declare global {
  interface Window {
    /** Dev builds only (or a playtest-mode build opened with ?playtest=1). Never use it in game code. */
    __playtest?: PlaytestApi;
  }
}
