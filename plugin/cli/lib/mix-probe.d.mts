// Types for mix-probe.mjs (the mix probe whose text ships into the page). Its inner closures wrap AudioNode's connect
// and disconnect, whose overloads give them no slot a type could reach from outside the text, so they stay untyped
// there; these type what it takes and what it leaves on the window.

/**
 * <audio>/<video> elements outside Web Audio, each counted once: heard through captureStream, or played where the probe
 * could not hear them; `refused`: not measured because the page refused the probe's cut fader (no AudioWorklet outside
 * a secure context, or a Content-Security-Policy without blob:), and why.
 */
export type MixMedia = { heard: number; unheard: number; refused?: number; refusedWhy?: string | null };
/** What the probe keeps of the mix (audio-mix.mts MixReading reads it back): blocks of loudness, the peak, each sound's. */
export type MixProbeState = { polls: number; pollMs: number; gaps: number; blocks: number[]; peak: number; cues: Record<string, { starts: number; peak: number; lufs: number }>; media: MixMedia };
/** A named sound's start: when (ms since the probe started), its name, and how many starts the read found. */
export type SoundStart = { ms: number; name: string; n: number };

/** The window the probe works on: Web Audio's classes, media elements, a timer, the game's named-sound counters, and what it records. */
export type MixWindow = {
  AudioNode: typeof AudioNode;
  AudioDestinationNode: typeof AudioDestinationNode;
  OfflineAudioContext?: typeof OfflineAudioContext;
  /** The page's AudioContext; the audio probe's wrapper keeps the class it wraps as `__pixelriverOrig`. */
  AudioContext?: typeof AudioContext & { __pixelriverOrig?: typeof AudioContext };
  HTMLMediaElement?: typeof HTMLMediaElement;
  /** Wrapped by the probe: an element routed through it is in the game's Web Audio already. */
  MediaElementAudioSourceNode?: typeof MediaElementAudioSourceNode;
  /** The probe's cut fader, loaded as a module from a blob: URL (absent outside a secure context). */
  AudioWorkletNode?: typeof AudioWorkletNode;
  URL?: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'>;
  Blob?: typeof Blob;
  document?: Pick<Document, 'addEventListener'>;
  performance: { now(): number };
  setInterval(fn: () => void, ms: number): unknown;
  __gameSfx?: unknown;
  __pixelriverMix?: MixProbeState;
  __pixelriverSoundLog?: SoundStart[];
};

/** Tap every real AudioContext's output, hear media elements outside it, and read the mix and the named sounds' starts every 100 ms. */
export declare function installMixProbe(win: MixWindow): void;
