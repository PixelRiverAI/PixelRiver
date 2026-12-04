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
  /**
   * The game's input adapter: where its keyboard, pointer, touch, pad and menu input changes game state. With it, a
   * playtest window records the input of a fresh run and a replay hands it back through the same handlers.
   */
  input?: InputAdapter | null;
  /**
   * Named numeric signals a scenario's {"motion": …} step can trace, sampled after every fixed step while a trace runs
   * (never otherwise). read() and identity() only observe: they never advance the game or draw random numbers.
   */
  motion?: MotionDefinition;
}

/** A unit a motion signal declares: world units, pixels, continuous degrees, their speeds per second of game time, or 1. */
export type MotionUnit = 'wu' | 'px' | 'deg' | 'wu/s' | 'px/s' | 'deg/s' | '1';

/** One motion signal: its unit, its reader (a finite number, or null when unavailable) and the subject it reads. */
export interface MotionSignal {
  unit: MotionUnit;
  read: () => number | null;
  /** The subject's id (a string of up to 128 characters, an integer, or null): a change interrupts a measurement. */
  identity?: () => string | number | null;
}

export interface MotionDefinition {
  signals: Record<string, MotionSignal>;
}

/** A declared motion signal as discover() and a trace list it. */
export interface MotionSignalInfo {
  key: string;
  unit: MotionUnit;
  identity: boolean;
}

/** One sample: frame, simulation time (ms), segment, a value per selected signal (null: unavailable), identities. */
export interface MotionSample {
  f: number;
  t: number;
  g: number;
  v: Array<number | null>;
  i?: Array<string | number | null>;
}

/** An event a trace recorded: its order in the trace, frame, kit seq, segment, when it came, and the setup that emitted it. */
export interface MotionEvent {
  n: number;
  name: string;
  frame: number;
  seq: number;
  seg: number;
  phase: 'step' | 'between';
  setup?: string;
}

export interface MotionTraceRead {
  ok: true;
  version: 1;
  active: boolean;
  signals: MotionSignalInfo[];
  fixedDtMs: number;
  maxFrames: number;
  startFrame: number;
  endFrame: number;
  samples: MotionSample[];
  events: MotionEvent[];
  nextSamples: number;
  nextEvents: number;
  segments: Array<{ id: number; frame: number; reason: string }>;
  invalid: Array<{ signal: string; seg: number; frame: number; error: string }>;
  truncated: null | 'frames' | 'bytes' | 'events';
  dropped: number;
  bytes: number;
  error?: undefined;
}

/** window.__playtest.motion: one opt-in trace at a time. */
export interface MotionApi {
  start(opts: { signals: string[]; events?: string[]; maxFrames?: number }): { ok: true; version: 1; signals: MotionSignalInfo[]; frame: number; clock: Clock; error?: undefined } | Refusal;
  stop(): { ok: true; samples: number; events: number; truncated: MotionTraceRead['truncated']; dropped: number; clock: Clock; error?: undefined } | Refusal;
  read(opts?: { samples?: number; events?: number }): MotionTraceRead | Refusal;
  /** A setup the kit cannot see (an editor operation) begins: the events recorded until boundary() are the setup's. */
  setup(kind: string): { ok: true; active: boolean };
  /** That setup is done: a new segment starts (no window spans it). */
  boundary(reason: string): { ok: true; active: boolean; segment?: number };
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
    /** Optional capabilities (absent in older kits: check before use). */
    capabilities?: { inputRecording?: { version: 1; adapter: string | null; state: string } };
    /** The motion capability (version 1) and the declared signals; absent in kits before it. */
    motionSignals?: { version: 1; signals: MotionSignalInfo[] };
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
  /** Input recording and replay (the Recorder); absent in older kits. */
  recording?: RecordingApi;
  /** Motion traces (absent in kits before them). */
  motion?: MotionApi;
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
export declare const MOTION_LIMITS: { signals: number; frames: number; bytes: number; events: number };
export declare const MOTION_UNITS: MotionUnit[];
export declare const MOTION_VERSION: 1;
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
  constructor(opts?: { seed?: number; fixedDtMs?: number; startPaused?: boolean; record?: boolean; log?: (msg: string) => void; now?: () => number; target?: RecorderTarget });
  /** The frame the game became ready on (null until then): a recording's and a replay's frame 0. */
  readyFrame: number | null;
  clock: Clock;
  /** The input recorder. */
  recorder: Recorder;
  /** The running motion trace (null while none runs: nothing is sampled). */
  readonly trace: object | null;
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
  motionSignalList(): MotionSignalInfo[];
  motionStart(opts: Parameters<MotionApi['start']>[0]): ReturnType<MotionApi['start']>;
  motionStop(): ReturnType<MotionApi['stop']>;
  motionRead(opts?: Parameters<MotionApi['read']>[0]): ReturnType<MotionApi['read']>;
  motionSetup(kind: string): ReturnType<MotionApi['setup']>;
  motionBoundary(reason: string): ReturnType<MotionApi['boundary']>;
  api(): PlaytestApi;
}

export declare function installPlaytest(opts?: { seed?: number; fixedDtMs?: number; startPaused?: boolean; record?: boolean; target?: object }): PlaytestCore;

declare global {
  interface Window {
    /** Dev builds only (or a playtest-mode build opened with ?playtest=1). Never use it in game code. */
    __playtest?: PlaytestApi;
  }
}

// --- input recording and replay (the optional capability inputRecording, v1) ---------------------------------------

export declare const RECORDING_VERSION: 1;
export declare const RECORDING_LIMITS: {
  maxFrames: number;
  maxEvents: number;
  maxBytes: number;
  maxWallMs: number;
  checkpointEvery: number;
  fingerprintFields: number;
  stringLength: number;
  payloadKeys: number;
  listLength: number;
  kinds: number;
  settings: number;
};

/** What the recorder reads of the page's window: the view's size, and its resize events. */
export interface RecorderTarget {
  innerWidth?: number;
  innerHeight?: number;
  devicePixelRatio?: number;
  addEventListener?(type: string, fn: () => void): void;
  removeEventListener?(type: string, fn: () => void): void;
}

/** A value an input's payload may hold. */
export type InputValue = string | number | boolean | null;
/** One input as the adapter reports it: a few named values (a key's code, a pointer's place, a pad's buttons). */
export type InputPayload = Record<string, InputValue | InputValue[]>;
/** 'between-steps': after frame F completed, before F+1 begins; 'before-step': read by step F+1 before its update. */
export type InputPhase = 'between-steps' | 'before-step';

/** A setting a replay may give the game before it starts (a recording keeps its value as it was). */
export type SettingSpec = { type: 'boolean' } | { type: 'number'; min: number; max: number } | { type: 'enum'; values: string[] };

/**
 * The game's input adapter (definePlaytest({ input })): the one place where its input changes game state. Recording
 * subscribes to it; replay dispatches into the same handlers.
 */
export interface InputAdapter {
  version: 1;
  /** A stable name ("starter-input"): a replay refuses a recording made with another adapter. */
  name: string;
  /** The input kinds it reports. */
  kinds: string[];
  /** The kinds the game samples itself at the top of its update (the before-step phase), e.g. ["pad"]. */
  sampled?: string[];
  /** The control mapping (key, button and touch bindings) as plain JSON: the recording keeps its hash. */
  map?: unknown;
  /** True when `next` may replace `prev` (same kind, frame and phase): a move whose in-between positions do nothing. */
  coalesce?: (prev: InputPayload, next: InputPayload, kind: string) => boolean;
  /**
   * Live input: `record` is called immediately before an input changes game state; `fault` when an input arrives that
   * cannot be recorded (typing into a text field, a control without a replay id): the recording ends with that reason.
   * Returns the unsubscribe.
   */
  subscribe(record: (kind: string, payload: InputPayload) => void, fault: (reason: string) => void): () => void;
  /** How many live inputs changed game state so far (a recording that starts after one is missing its beginning). */
  seen(): number;
  /** Replay one recorded input into the same handler (a before-step one is staged for the step's own sampling). */
  dispatch(kind: string, payload: InputPayload, phase: InputPhase): void;
  /**
   * Replay mode on: live input and hardware polling are ignored, so nothing but the recording reaches the game. Off once
   * the replay is over (finish() at its end, or stop() before it): the game takes live input again.
   */
  replaying(on: boolean): void;
  /** Release everything held: keys, buttons, the pointer, the pad (as a replay starts, and again as it ends). */
  reset(): void;
  /** The settings a replay gives the game first (declared ones only: browser storage is never copied). */
  settings?: { schema: Record<string, SettingSpec>; read(): Record<string, unknown>; apply(values: Record<string, unknown>): void };
  /** The stable observations a replay compares (nested objects are flattened to dotted names), with numeric tolerances. */
  fingerprint: { read(): Record<string, unknown>; tolerance?: Record<string, number> };
}

/** A fingerprint as a trace keeps it: dotted names to primitives. */
export type Fingerprint = Record<string, InputValue>;
/** One recorded input: [seq, completed frame, phase (0 between-steps, 1 before-step), kind, payload]. */
export type TraceEvent = [number, number, 0 | 1, string, InputPayload];
/** A checkpoint: after step `f`, with `s` inputs recorded before it. */
export interface TraceCheckpoint {
  f: number;
  s: number;
  fp: Fingerprint;
}

export interface TraceManifest {
  version: 1;
  adapter: { name: string; version: number; kinds: string[]; sampled: string[]; map: string };
  seed: number;
  fixedDtMs: number;
  viewport: { w: number; h: number; dpr: number };
  settings: Record<string, unknown>;
  tolerance: Record<string, number>;
  limits: { maxFrames: number; maxEvents: number; maxBytes: number; maxWallMs: number; checkpointEvery: number };
  /** The recording page's own frame of the boundary (the frame its game became ready on): frames in the trace count from it. */
  start: number;
}

/** What freeze() gives: the trace when available, else why there is none. */
export type FrozenTrace =
  | {
    ok: true;
    version: 1;
    status: 'available';
    reason: null;
    frame: number;
    seq: number;
    manifest: TraceManifest;
    events: TraceEvent[];
    checkpoints: TraceCheckpoint[];
    final: TraceCheckpoint;
    limitations?: string[];
  }
  | { ok: true; version: 1; status: 'incomplete' | 'unsupported'; reason: string; frame: number; seq: number };

export interface RecordingInfo {
  version: 1;
  adapter: string | null;
  /** replayed: a replay ended on this page (finish() at its end, stop() before it); the game takes live input again. */
  state: 'off' | 'recording' | 'ended' | 'replaying' | 'replayed';
  status?: 'incomplete' | 'unsupported';
  reason?: string | null;
  frame: number;
  seq: number;
  events: number;
  bytes: number;
}

/** A checkpoint a replay read: its fingerprint, or why it could not. */
export type ObservedCheckpoint = { f: number; s: number; fp: Fingerprint; error?: undefined } | { f: number; s: number; error: string; fp?: undefined };

export interface RecordingApi {
  status(): RecordingInfo;
  start(opts?: { maxFrames?: number; maxEvents?: number; maxBytes?: number; maxWallMs?: number }): ({ ok: true } & RecordingInfo) | { ok: false; error: string; [key: string]: unknown };
  freeze(): FrozenTrace;
  discard(): { ok: true } & RecordingInfo;
  replay(trace: unknown, opts?: { allowControls?: boolean }): { ok: true; events: number; end: { f: number; s: number }; notes?: string[]; error?: undefined } | { ok: false; error: string; status?: string };
  observed(since?: number): { ok: true; list: ObservedCheckpoint[]; next: number; frame: number; seq: number; fault: string | null };
  finish(): { ok: true; frame: number; seq: number; left: number; fault: string | null; fp?: Fingerprint; error?: string; mathRandom?: number } | { ok: false; error: string; frame?: number };
  /** End a replay before its recorded end: the inputs left are never delivered, and the game takes live input again. */
  stop(): { ok: true; frame: number; seq: number; left: number; error?: undefined } | { ok: false; error: string };
}

export declare function cleanPayload(p: unknown): InputPayload | null;
export declare function flattenFingerprint(v: unknown): { ok: true; fp: Fingerprint } | { ok: false; error: string };
export declare function mapHash(v: unknown): string;
export declare function adapterProblem(a: unknown): string | null;

export declare class Recorder {
  constructor(core: PlaytestCore, opts?: { record?: boolean; now?: () => number; target?: RecorderTarget });
  adapter: InputAdapter | null;
  state: RecordingInfo['state'];
  inStep: boolean;
  /** This recording's limits (RECORDING_LIMITS, or the smaller ones start() was given). */
  limits: typeof RECORDING_LIMITS;
  /** The wall clock (ms) the 30-minute limit is measured on (the core's `now` option, else performance.now). */
  now: () => number;
  /** When the recording started, on `now`. */
  startWall: number;
  /** The trace's size so far (JSON characters: the manifest, inputs and checkpoints), checked against `limits.maxBytes`. */
  bytes: number;
  attach(adapter: InputAdapter): void;
  info(): RecordingInfo;
  start(opts?: Parameters<RecordingApi['start']>[0]): ReturnType<RecordingApi['start']>;
  boundary(what: string): void;
  beforeStep(): void;
  afterStep(): void;
  freeze(): FrozenTrace;
  discard(): ReturnType<RecordingApi['discard']>;
  replay(trace: unknown, opts?: { allowControls?: boolean }): ReturnType<RecordingApi['replay']>;
  observed(since?: number): ReturnType<RecordingApi['observed']>;
  finish(): ReturnType<RecordingApi['finish']>;
  stop(): ReturnType<RecordingApi['stop']>;
  /** The replay is over (finish() or stop()): Math.random back, all held let go, live input back; why not, or null. */
  leaveReplay(): string | null;
}
