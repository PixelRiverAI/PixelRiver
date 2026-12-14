// Types for review-take.page.mjs (the pick among a recipe run's takes, whose text ships into the page as the take kind's
// render) and the data review-take.mts gives it. Imports only page-safe files.
import type { ReviewKindView, ReviewShellParts } from './review-page.page.mjs';

/** One stage of the run's strip: its word, what it says, and whose it is. */
export type StageWord = { word: string; says: string; tone: 'you' | 'done' | 'later' | 'skipped' | 'bad' };
/**
 * The game's ground a sprite is drawn on (its newest capture, else none: a plain ground) and the scale: the game's
 * (`known`) on a capture, else a preview scale.
 */
export type GroundData = {
  ground: { src: string | null; w: number; h: number; words: string };
  scale: { k: number; known: boolean; words: string };
};
/** A view of a take: the size it is drawn from, and what its caption says (`scale`: the whole number it is shown at). */
export type TakeView = { w: number; h: number; caption: string; long: string };
/**
 * A candidate: its key (what a send names), its name, its picture's address (null when its file is missing), its two
 * views (as painted; at game size, brought down to the sprite's size), what was measured and what differs.
 */
export type TakeCard = {
  key: string; name: string; src: string | null; missing: boolean;
  painted: TakeView | null; game: (TakeView & { scale: number }) | null;
  /** An animated picture (a GIF of several frames): both its views play it. */
  moving: boolean;
  facts: string; differs: string[]; picked: boolean;
  /** A .glb mesh: the address the 3D viewer opens (its picture's address), else null. */
  model?: string | null;
};
/** A pick as the page gets it (beside the shell's fields): see review-take.mts data. */
export type TakePageData = GroundData & {
  where: string; locked: string | null;
  /** wait: on the person; sent: recorded, waiting for the agent; done: in the run; ended: the run no longer waits on it. */
  state: 'wait' | 'sent' | 'done' | 'ended';
  /** The stamp of the candidates on show: a send names it. */
  review: string;
  /** `lede`: the long form of the title (the page's title text; said as a paragraph only on a page that ended). */
  eyebrow: string; title: string; lede: string;
  stages: StageWord[]; cards: TakeCard[];
  /** The takes not shown (more than Home shows): short, and in full; null when none is left out. */
  cut: { say: string; long: string } | null;
  /** The person's last pick the fold did not take, with its reason; null when there is none. */
  ignored: string | null;
  /** What stands beside the takes (a later try of the step that failed or may have been billed, takes still owed), in words; null when nothing does. */
  beside: { say: string; long: string } | null;
  differs: string; settings: Array<[string, string]>; next: string;
  done: string | null; why: string | null;
  /** Home went on from the pick itself: the run goes on, no agent needed. */
  homeGoes: boolean;
};

/**
 * The pick's view. `X` is the shell's parts (./review-page.mts): the review kit `K`, the shell's state `S` (`S.data` is
 * the pick as ./review-take.mts gives it), its elements `el`, `post`, `draw`, `say`, `toast`, `frozen`.
 */
export declare const takeView: (X: ReviewShellParts<TakePageData>) => ReviewKindView<TakePageData>;
