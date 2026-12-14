// Types for art-viewer.page.mjs (PixelRiver's art viewer and its maths, whose text ships into a page). Imports only
// page-safe files.
import type { ColourKit } from './colour-picker.page.mjs';
import type { ReviewKit } from './review-kit.page.mjs';

/** A picture's scale and the place of its top left on the stage, in CSS pixels. */
export type ArtView = { k: number; x: number; y: number };
/** The ground the art is shown on. */
export type ArtGround = 'checker' | 'white' | 'black' | 'custom';
/** A grid's cell to choose: in art pixels, or `auto` (the art's pixel, or a strip's frame). */
export type ArtCellChoice = '1' | '8' | '16' | '32' | '64' | 'auto';
/**
 * What the viewer keeps between pages: the ground, the custom colour, the grid on or off and its cell, the ruler on a
 * picture and on a game capture, what the ruler counts (the picture's pixels, or its art pixels where a picture knows them).
 */
export type ArtPrefs = { ground: ArtGround; custom: string; grid: boolean; cell: ArtCellChoice; ruler: boolean; rulerGame: boolean; unit: 'px' | 'art' };
/** A part of a sheet: a clip's frame. */
export type ArtRect = { x: number; y: number; w: number; h: number };
/** A size in pixels. */
export type ArtSize = { w: number; h: number };
/** A picture as the grid reads it: its size, a strip's frame when it shows whole (`cell`), its art pixel (`art`). */
export type ArtCellFacts = { w: number; h: number; cell?: ArtSize | null; art?: number | null };
/** A grid's cell in art pixels, and every how many lines is drawn stronger (0: none). */
export type ArtCell = { x: number; y: number; major: number };
/** The edge a ruler runs along. */
export type ArtRulerSide = 'left' | 'bottom';
/** A ruler's tick: its value in pixels, its distance from the zero in CSS pixels, whether it is labelled and is the end. */
export type ArtTick = { v: number; at: number; label: boolean; end: boolean };
/**
 * One picture the stage can show: its id and switch label (`long`: the switch's title), its address and size, its words
 * for a screen reader (`alt`), whether it keeps the ×1 tile and takes the ground (one that does not is a game capture);
 * `frame`: the part of it drawn (a clip); `cell`: its frame where it is a strip shown whole; `art`: its art pixel.
 */
export type ArtViewSpec = {
  id: string; label: string; long?: string; alt?: string; src: string | null; w: number; h: number; tile?: boolean; grounds?: boolean; frame?: ArtRect | null;
  cell?: ArtSize | null; art?: number | null;
  /** Its icon in the switch of views (its name then in the tooltip), instead of its label. */
  icon?: string;
  /** Its art pixel, in its own pixels, for a ruler counting art pixels (offered from over 1). */
  unit?: number | null;
  /** The scale its picture is already drawn at (a close view made ×10): the zoom says the stage's scale times it. */
  drawnAt?: number | null;
  /** A check's subject box over it, `[x, y, w, h]` in its own pixels (a clip's: in the sheet's). */
  box?: readonly number[] | null;
  /** Its transparency as measured (`none`, `binary`, `soft`), `unknown` where not: Tile is offered only for `none`. */
  alpha?: string;
  /** The picture once the stage loaded it. */
  img?: HTMLImageElement;
};
/**
 * The ruler and grid controls' setting: the page's first show of the grid, the scale the pictures show at, whether a
 * game capture shows, whether the grid is drawn now (false: on but not drawn at this zoom), no ruler toggle (`ruler`
 * false).
 */
export type ArtControlsOpts = { grid?: boolean; scale?: () => number | null; capture?: () => boolean; drawn?: () => boolean | null; ruler?: boolean;
  /** Whether the picture on show knows its art pixel: the ruler then offers px or art px (its menu, a long press). */
  units?: () => boolean;
  /** The size of the picture on show (a grid cell larger than it is offered disabled), else null. */
  size?: () => { readonly w: number; readonly h: number } | null;
  /** The Tile toggle: shown while `offered()`, pressed while `on()`, `toggle()` on a press or T. */
  repeat?: ArtRepeatCtl };
/** The Tile toggle's state, from its stage or its page. */
export type ArtRepeatCtl = { offered: () => boolean; on: () => boolean; toggle: () => void };
/**
 * A picture as Tile reads it: its size, whether it is a strip, a clip's frame, a game capture or a model's shot, and its
 * transparency where known (`none`: it fills its frame; any other word, `unknown` included, refuses Tile).
 */
export type ArtRepeatFacts = { w: number; h: number; strip?: boolean; clip?: boolean; capture?: boolean; model?: boolean; alpha?: string };
/** One of the nine copies of a picture seen tiled, in the stage's CSS pixels; `centre`: the picture's own place. */
export type ArtCopy = { x: number; y: number; w: number; h: number; centre: boolean };
/** The ruler and grid controls: their element, and their state drawn again. */
export interface ArtControls { readonly el: HTMLSpanElement; paint(): void }
/**
 * Marks over a picture outside the stage: its size in its own pixels (0: read from its image), a strip's frame, its art
 * pixel. Options: the grid's first show, a game capture, no grid, no ruler.
 */
export type ArtMarksFacts = ArtCellFacts;
export type ArtMarksOpts = { grid?: boolean; capture?: boolean; noGrid?: boolean; noRuler?: boolean;
  /** The ruler in art pixels of this many of the picture's pixels, its unit said once. */
  unit?: number | null;
  /** Whether it is seen tiled now (3×3 in its box). */
  repeat?: () => boolean };
/**
 * What the stage is mounted with: its views, the one it opens on, the game's scale (a button) and what it says; a page's
 * own first show: `part`, the part of the stage's smaller side art is fitted to (else the whole stage), and `grid`, the
 * pixel grid until the person sets it (else on).
 */
export type ArtViewerOpts = { views: ReadonlyArray<ArtViewSpec | null>; first?: string; game?: { k: number; long: string } | null; onView?: (id: string) => void; part?: number; grid?: boolean;
  /** False: no ruler on this stage and no ruler toggle (views of a model, whose pixels measure nothing). */
  ruler?: boolean;
  /** Tile: kept for the run of `key` (else the stage's own while it lives); false: never offered (a model's views). */
  repeat?: false | { key: string | null };
  /** False: a view's subject box is not drawn until `subject(true)`. */
  subject?: boolean };
/** A picture shown for a while in the stage's place (a step's take). */
export type ArtPeek = { src: string; w: number; h: number; label: string };
/** The stage `mount` returns. */
export interface ArtStage {
  readonly el: HTMLDivElement;
  /** A slot beside the switch, for a view's own controls (a clip's Play). */
  readonly extra: HTMLSpanElement;
  layout(): void;
  draw(): void;
  show(id: string): void;
  peek(pic: ArtPeek): void;
  unpeek(quiet?: boolean): void;
  frame(id: string, rect: ArtRect, ghosts?: readonly ArtRect[], anchor?: { x: number; y: number } | null): void;
  /** A zoom step in (1) or out (-1) at the stage's middle, as + and - on the stage. */
  zoom(dir: 1 | -1): void;
  /** The picture fitted to the stage, as 0 on the stage. */
  fit(): void;
  /** Show or hide a view's subject box. */
  subject(show: boolean): void;
  stop(): void;
  state(): { view: string | null; k: number | null; grid: boolean; ground: ArtGround; custom: string; repeat: boolean };
}
/** A subject box as drawn: its place and size in CSS pixels from the picture's top left, and its own size in pixels. */
export type ArtSubject = { left: number; top: number; width: number; height: number; w: number; h: number };
/** What artViewer returns. */
export interface ArtViewerKit {
  readonly SCALES: readonly number[];
  readonly GRID_FROM: number;
  readonly GRID_CELLS: readonly ArtCellChoice[];
  readonly RULER_STEPS: readonly number[];
  readonly GROUNDS: readonly ArtGround[];
  readonly STORE_KEY: string;
  readonly REPEAT_KEY: string;
  repeatOffered(p: ArtRepeatFacts | null): boolean;
  repeatCopies(st: ArtView, w: number, h: number): ArtCopy[];
  repeatKept(K: Pick<ReviewKit, 'store'>, key: string | null): boolean;
  keepRepeat(K: Pick<ReviewKit, 'store'>, key: string, on: boolean): void;
  marksChanged(): void;
  fitScale(w: number, h: number, roomW: number, roomH: number): number;
  partScale(w: number, h: number, roomW: number, roomH: number, part: number): number;
  scalesFor(fit: number): number[];
  stepScale(k: number, dir: number, fit: number): number;
  zoomAt(view: ArtView, k: number, px: number, py: number): ArtView;
  clampPan(view: ArtView, w: number, h: number, roomW: number, roomH: number, n?: number): ArtView;
  fitted(w: number, h: number, roomW: number, roomH: number): ArtView;
  gridShows(k: number, on: boolean): boolean;
  gridCell(choice: string, k: number, f: ArtCellFacts | null): ArtCell | null;
  artCell(painted: ArtSize | null | undefined, game: ArtSize | null | undefined): number | null;
  rulerSide(w: number, h: number, strip: boolean): ArtRulerSide;
  rulerMarks(size: number, k: number, side: ArtRulerSide, unit?: number): { len: number; ticks: ArtTick[] };
  subjectRect(box: unknown, frame: ArtRect | null, k: number): ArtSubject | null;
  contain(bw: number, bh: number, w: number, h: number): ArtView;
  gridInk(lum: number | null): string;
  readPrefs(raw: unknown): ArtPrefs;
  scaleWords(k: number): string;
  mount(K: ReviewKit, C: ColourKit, opts: ArtViewerOpts): ArtStage;
  controls(K: ReviewKit, opts: ArtControlsOpts): ArtControls;
  marks(K: ReviewKit, C: ColourKit, pic: HTMLElement, f: ArtMarksFacts, opts?: ArtMarksOpts): HTMLSpanElement;
}
export type ArtViewerFn = () => ArtViewerKit;
/** The art viewer, as a function whose text alone is all the page needs. */
export declare const artViewer: ArtViewerFn;
