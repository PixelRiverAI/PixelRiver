// Types for page-watch.page.mjs (the page-watch probes, whose text ships into the page): what each one takes and
// returns, what the page-facing readings look like (page-watch.mts re-exports them), and the window globals the probes
// create. The probes' own bodies stay untyped there: their text ships as it is.
import type { MixProbeState, SoundStart } from './mix-probe.mjs';
import type { GlProgram, ShaderInfoFn } from './gl-programs.page.mjs';

declare global {
  interface Window {
    /** The mix probe's reading (mix-probe.mjs installMixProbe), read back by readAudioStats. */
    __pixelriverMix?: MixProbeState;
    /** The named sounds' start times the mix probe saw. */
    __pixelriverSoundLog?: SoundStart[];
    /** The audio probe's counters (audioProbe, AUDIO_PROBE_SCRIPT), read back by readAudioStats and readAudioState. */
    __pixelriverAudio?: AudioProbeStats & { tabAudioReady?: () => Promise<unknown> };
    /** The target probe (targetProbe, TARGET_PROBE_SCRIPT): the elements that got a click, pointer or touch listener. */
    __pixelriverTargets?: { has(el: Element): boolean };
    /** The GL probe (glProbe, GL_PROBE_SCRIPT): its snapshot, its per-call counters and its program log. */
    __pixelriverGl?: { snapshot(): GlSnapshot; counts(): GlCounts; programs(from: number): GlProgramLog };
    /**
     * The stub gamepad (padStub, PAD_INIT_SCRIPT), there before the game loads for a run with a pad step: kit-driver's
     * setPad checks it before it asks for frames.
     */
    __pixelriverPad: { set(change: PadChange): unknown; frames(n: number): unknown };
  }
}

/** The audio probe's counters as the page holds them (window.__pixelriverAudio: audioProbe's `stats`). */
export type AudioProbeStats = {
  contexts: number; soundStarts: number; mediaPlays: number; bufferStarts: number; untrackedBufferStarts: number; synthStarts: number; sfxStarts: number;
  firstGestureMs: number | null; contextsBeforeGesture: number; resumeCalls: number; suspendCalls: number;
  decoded: Record<string, { ok: number; failed: number }>;
  byUrl: Record<string, { starts: number; music: boolean; via: string; firstMs: number; beforeGesture: number; afterGesture: number }>;
  music: {
    starts: number; firstMs: number | null; firstAfterGestureMs: number | null; mediaBefore: number; mediaAfter: number; bufferBefore: number; bufferAfter: number;
    signalBefore: number; signalAfter: number; pauses: number; resumes: number; pending: boolean;
  };
  /** The state of each AudioContext the page made (a getter over the probe's list). */
  readonly contextStates: AudioContextState[];
};

/** A change to the stub gamepad (padStub): buttons by index, axes, release all, or unplug. */
export type PadChange = { buttons?: Record<string, number>; axes?: unknown; release?: true; disconnect?: true };

/** One legibility reading (legibilityProbe): the page's size on screen, its smallest text and tap target, and whether a canvas covers part of it. */
export type LegibilityReading = {
  width: number; height: number; pageScale: number;
  text: { count: number; under: number; min: { px: number; cssPx: number; scale: number; text: string; el: string } | null };
  targets: { count: number; under: number; min: { px: number; width: number; height: number; el: string; text: string } | null };
  canvas: boolean;
  /** Problems with marked HUD, action and protected play rectangles, and what a game on the starters' toolkit says of its own screen, in CSS pixels. */
  layout?: string[];
};
export type LegibilityProbeFn = (limits: { minText: number; minTarget: number }) => LegibilityReading;

/** One UI-system reading (uiSystemProbe): each distinct value of a kind with the first element that showed it and how often. */
export type UiSystemReading = {
  sizes: Array<{ v: number; el: string; text: string; n: number }>;
  families: Array<{ v: string; el: string; text: string; n: number }>;
  motion: Array<{ kind: 'transition' | 'animation'; what: string; ms: number; loop: boolean; props: string[]; el: string; n: number }>;
  truncated: boolean;
};
export type UiSystemProbeFn = (opts: { maxElements: number }) => UiSystemReading;

export type GlProbeFn = (info: ShaderInfoFn) => void;

/**
 * The GL probe's snapshot (glProbe's snapshot()): each WebGL context (its canvas's CSS size, null when offscreen, and its
 * drawing buffer), the frame counts and times so far, and the render targets by size and kind, biggest first.
 */
export type GlSnapshot = {
  contexts: Array<{ type: string; offscreen: boolean; css: { width: number; height: number } | null; width: number | null; height: number | null; drawingBuffer: { width: number; height: number }; lost: boolean }>;
  draws: number; triangles: number; firstDrawMs: number | null; programs: number; compileMs: number; waitMs: number; textures: number; textureBytes: number;
  readPixels: number; readPixelsMs: number;
  renderTargets: Array<{ width: number; height: number; kind: 'color+depth' | 'color' | 'depth'; count: number; samples?: number }>;
};
/** The GL probe's per-call counters (glProbe's counts()), read by the hitch sampler and the perf run. */
export type GlCounts = { draws: number; triangles: number; programs: number; waitMs: number; uploads: number; uploadPx: number; uploadMs: number };
/** The GL probe's program log from a record on (glProbe's programs(from)); `doc` changes with the document. */
export type GlProgramLog = { doc: string; next: number; dropped: number; list: GlProgram[] };

/** The in-page audio probe (an init script, AUDIO_PROBE_SCRIPT): counts what the page fetches, decodes and plays. */
export declare function audioProbe(): void;

/** The in-page stub gamepad (an init script, PAD_INIT_SCRIPT): window.__pixelriverPad. */
export declare function padStub(): void;

/** In the page (readPadInfo): page focus and visibility, the connected pads and their mappings, whether the pad is the stub. */
export declare function padInfo(): { pageFocus: boolean | null; visibility: DocumentVisibilityState; pads: number; mappings: Array<Exclude<GamepadMappingType, ''> | 'none'>; emulated: boolean };

/**
 * In the page (readAudioStats): a JSON copy of the audio probe's counters (all of them, or none: `{}` without the
 * probe), the game's named sounds, the mix probe's reading and its sound log; null with neither counters nor named sounds.
 */
export declare const audioStatsProbe: () => (Partial<AudioProbeStats> & { named?: { sounds: string[] | null; counts: Record<string, number> }; mix?: MixProbeState; soundLog?: SoundStart[] }) | null;

/** The in-page target probe (an init script, TARGET_PROBE_SCRIPT): window.__pixelriverTargets. */
export declare function targetProbe(): void;

/** In the page: the smallest visible DOM text and tap target, in CSS px on screen. */
export declare const legibilityProbe: LegibilityProbeFn;

/** In the page: the UI-system values of the screen as it is now. */
export declare const uiSystemProbe: UiSystemProbeFn;

/** In a blank page (probeRenderer): the WebGL renderer and vendor strings, null without WebGL, or the error. */
export declare const rendererProbe: () => { webgl: null; vendor?: undefined; error?: undefined } | { webgl: string; vendor: string; error?: undefined } | { webgl: null; vendor?: undefined; error: string };

/** The in-page GL probe (an init script, GL_PROBE_SCRIPT, called with gl-programs shaderInfo): window.__pixelriverGl. */
export declare const glProbe: GlProbeFn;

/**
 * In the page (readCaptureDiagnostics): DPR, the largest canvas, the GL probe's snapshot and the game's render-info
 * hook cleaned to JSON (`game`: an object whose values are unchecked, an array when the hook gave one, or `{ error }`).
 */
export declare const captureProbe: (hookName: string) => { dpr: number; canvas: { cssWidth: number; cssHeight: number; width: number; height: number } | null; gl: GlSnapshot | null; game: Record<string, unknown> | null };
