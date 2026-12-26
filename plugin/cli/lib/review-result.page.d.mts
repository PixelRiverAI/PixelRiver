// Types for review-result.page.mjs (the approval of a recipe run's result, whose text ships into the page as the
// result kind's render) and the data review-result.mts gives it. Imports only page-safe files.
import type { ArtViewerFn } from './art-viewer.page.mjs';
import type { ColourKitFn } from './colour-picker.page.mjs';
import type { ReviewKit } from './review-kit.page.mjs';
import type { ReviewKindView, ReviewShellParts } from './review-page.page.mjs';
import type { GroundData, StageWord } from './review-take.page.mjs';

/** A clip's frame layout and timing as the player reads them (the frame data sprite frames writes). */
export type ClipLayout = { frameWidth: number; frameHeight: number; cols: number };
/** How a clip plays: each frame's milliseconds, and "forever", "once" or the times it plays in all. */
export type ClipLoop = 'forever' | 'once' | number;
/** A result's clip as the page gets it: its frame data, the whole number it plays at, and what its caption says. */
export type ClipData = ClipLayout & { frames: number; rows: number; durationsMs: number[]; loop: ClipLoop; anchor?: { x: number; y: number }; scale: number; caption: string; long: string };
/** The clip's timing and layout functions, as the player reads them. */
export type ClipTiming = Pick<ClipFns, 'clipFrameAt' | 'clipFrameRect' | 'clipEnded'>;
/** A clip playing: its Play and Pause with its caption (`box`), stopping it, the frame on show and whether it played out. */
export type ClipPlaying = {
  box: HTMLElement;
  stop(): void;
  /** Pause on a zero-based frame. Changes to the preview never rewrite the clip's durations. */
  seek(index: number): void;
  speed(rate: number): void;
  state(): { frame: number; ended: boolean };
};
/** The clip player: a clip's frames drawn by `draw` from its sheet at `src`; `hold.still` kept by the caller across redraws. */
export type ClipPlayerFn = (K: ReviewKit, C: ClipTiming, clip: ClipData, src: string, draw: (rect: { x: number; y: number; w: number; h: number }, sheet: HTMLImageElement, index: number) => void, hold?: { still: boolean }) => ClipPlaying;
/** The clip's functions the view is given (their text ships with it). */
export type ClipFns = {
  clipPlayer: ClipPlayerFn;
  clipFrameAt: (durations: readonly number[], loop: ClipLoop, t: number) => number;
  clipFrameRect: (clip: ClipLayout, i: number) => { x: number; y: number; w: number; h: number };
  clipEnded: (durations: readonly number[], loop: ClipLoop, t: number) => boolean;
  modelOffer: (words: { approve: string; unseen: string }, clips: readonly string[], failed: boolean, most: number) => { approve: string; clips: string[] };
  /** The art viewer and the colour kit the result's stage is made with (./art-viewer.page.mjs, ./colour-picker.page.mjs). */
  artViewer: ArtViewerFn;
  colourKit: ColourKitFn;
};
/** A mesh result as the 3D viewer opens it (null where the data has no figure). */
export type ModelData = { src: string; faces: number | null; height: number | null; clips: string[] };
/** A check of the run with an outcome: its step, its title, whether it passed, and what it found in words. */
/** `short`: what fails a failed check, in a few words from what it measured (null: nothing measured says it). */
export type CheckWords = { step: string; title: string; pass: boolean; short: string | null; words: string; long: string };
/** Who did a step: the person, their agent, or PixelRiver (a command it ran, a check it measured). */
export type StepWho = 'person' | 'agent' | 'pixelriver';
/**
 * One step of a stage as its details show it, from the facts the run holds (the Workshop's digest of it): what it is,
 * who did it, its state, how long its newest try took and how many tries, the run it was kept from, numbers first (its
 * rows), a check's measures with pass or fail, what it uses, the pictures it made, what failed in its own words.
 */
export type StepFacts = {
  id: string; title: string;
  is: 'command' | 'service' | 'agent' | 'check' | 'pick';
  who: StepWho | null;
  says: string; tone: StageWord['tone'];
  seconds: number | null; took: string | null; tries: number;
  kept: string | null;
  rows: Array<[string, string]>;
  /** `pass` null: a failed check that named no measure, so the run does not say which one failed. */
  checks: Array<{ name: string; value: string; pass: boolean | null }>;
  pics: Array<{ src: string; w: number; h: number; label: string; current: boolean }>;
  error: string | null;
};
/** One stage of the strip, beside its word: its tip (state, who, time in one line) and its steps; the approval's own stage has none. */
export type StageFacts = { tip: string; who: StepWho[]; steps: StepFacts[] };
/** An approval as the page gets it (beside the shell's fields): see review-result.mts data. */
export type ResultPageData = GroundData & {
  /** The parts of one piece of work that wait with it (it among them, first): the stamp one approval of them all names, and each part's name, result, review and stamp, how a page shows it (`file`: it cannot) and its picture; null for a result that waits alone. */
  together: { stamp: string; parts: Array<{ name: string; result: string; review: string; stamp: string; as: 'picture' | 'model' | 'sound' | 'file'; picture: { src: string; w: number; h: number } | null }> } | null;
  /** The part it is, by its name, where it is one of several of one piece of work; else null. */
  part: string | null;
  where: string; locked: string | null;
  /**
   * wait: on the person; sent: recorded, waiting for the agent; done: in the run; ended: the run no longer waits on it;
   * blind: a trial run of an aspect whose bake-off is undecided, which the pick decides (nothing of it is shown).
   */
  state: 'wait' | 'sent' | 'done' | 'ended' | 'blind';
  /** For a blind one: the pick's place in Home (`#/review/<aspect>`); else null. */
  pick: string | null;
  /** The stamp of the result on show: a send names it. */
  review: string;
  eyebrow: string; title: string; lede: string; stages: StageWord[];
  /** Each stage's facts, by the strip's order (`stages`). */
  details: StageFacts[];
  /** What the result's file measures, in a few words. */
  measured: string;
  /** The result as a picture: its address, its size, the whole number it is shown at beside its own size, and why. */
  sprite: { src: string | null; w: number; h: number; scale: number; caption: string; long: string } | null;
  /** For a result with frame data: the clip, played beside the sheet. */
  clip: ClipData | null;
  /** The run's placed picture, captioned by what it was placed on. */
  placed: { src: string | null; w: number; h: number; caption: string; long: string; plain: boolean } | null;
  /** What the game has at the result's path now, when approving replaces another run's file there: its picture. */
  now: { src: string; caption: string; long: string } | null;
  /** The hash of the file at its path that approving replaces (an approval sends it back), or null. */
  replaces: string | null;
  /** What is in the way at the path (of each result approved together): what approving replaces, a path whose file stays; null for none. */
  over: string | null;
  /** For a result that is no picture (or whose file is not here): that it cannot be shown, and what was measured. */
  notPicture: string | null;
  /** A .glb result, opened in the 3D viewer: its address, faces and clip names as measured, its height in metres where the run has one. */
  model: ModelData | null;
  /** A sound result's address, played on the page; null for any other. */
  sound: string | null;
  checks: CheckWords[];
  /** For a check that failed: that only the person can approve it, and why it failed. */
  failed: { say: string; long: string } | null;
  /** The checks that never ran because the run was asked to skip them, with who asked ("Not checked: step check, skipped by the agent on its own"); else null. */
  notChecked: string | null;
  /** How it was made: at most five rows of a label and a value. */
  made: Array<[string, string]>;
  /** Why it comes to the person (or their answer), short and whole. */
  who: Array<{ say: string; long: string; fail: boolean }>;
  /** The path in the game it ships to, when it has one. */
  path: string | null;
  /** What approving does, in a few words (where it ships, what it replaces), and the whole of what each answer does. */
  says: string; saysLong: string;
  /** The words of the Approve button, which say how many results it takes and what no page can show; and those words when the page could not open the model on show. */
  approve: string; unseen: string;
  done: string | null; verdict: 'approved' | 'set-aside' | null; why: string | null;
  /** Home went on from the answer itself: it is going into the game, no agent needed. */
  homeGoes: boolean;
  /** The person's last answer the fold did not take, with its reason; null when there is none. */
  ignored: string | null;
  /** The result's take (its key). */
  take: string | null;
};

/**
 * The approval's view. `X` is the shell's parts (./review-page.mts): the review kit `K`, the shell's state `S` (`S.data`
 * is the approval as ./review-result.mts gives it), its elements `el`, `post`, `draw`, `say`, `toast`, `frozen`; `C` the
 * clip's functions.
 */
export declare const resultView: (X: ReviewShellParts<ResultPageData>, C: ClipFns) => ReviewKindView<ResultPageData>;
/** The frame of a clip on show `t` ms after it starts. */
export declare const clipFrameAt: ClipFns['clipFrameAt'];
/** Whether a clip that does not loop forever has played out `t` ms after it starts. */
export declare const clipEnded: ClipFns['clipEnded'];
/** What a mesh result offers as its viewer stands: the Approve words and the clips with a button. */
export declare const modelOffer: ClipFns['modelOffer'];
/** Where frame `i` of a clip sits in its sheet. */
export declare const clipFrameRect: ClipFns['clipFrameRect'];
/** A clip playing with Pause and Play: the approval's player and the Workshop's. */
export declare const clipPlayer: ClipPlayerFn;
