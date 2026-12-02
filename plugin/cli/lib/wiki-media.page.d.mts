// Types for wiki-media.page.mjs (the wiki viewer's media module, whose text Home's script carries): what the shell and
// the asking module call it for. Imports only page-safe files: tsconfig.page.json checks this file.
import type { ReviewKit } from './review-kit.page.mjs';
import type { ReviewScriptParts } from './review-page.page.mjs';
import type { WikiCtx, WikiLayoutState, WikiMediaBlock, WikiMediaInline, WikiMediaRef, WikiPageEntryView, WikiPageView, WikiRender } from './wiki-view.page.mjs';

/** A picture of a media item for a request (a view's `snap()`): a PNG data URL, its size, and a place in it (a time, a frame). */
export interface WikiSnap {
  readonly url: string;
  readonly w: number;
  readonly h: number;
  readonly at?: unknown;
}
/** What Look closer opens on. */
export type WikiLookTarget =
  /** An item of the open page's media (`page.media[id]`), with its strip. */
  | { readonly media: number }
  /** A picture by its address alone (a request's marked picture). */
  | { readonly url: string; readonly name: string; readonly w?: number; readonly h?: number }
  /** The page's colours (its hex swatches), each labelled. */
  | { readonly palette: readonly { readonly hex: string; readonly label: string }[] }
  /** A fixed picture: the request's marked picture beside the file as it is now. */
  | { readonly compare: { readonly before: string; readonly media: number; readonly labels: readonly [string, string] } };
/**
 * Look closer as the owner left it (`lookState()`), and the place `lookCloser`'s `state` opens it at again: the asking
 * module reads it before a request asked from Look closer closes it, and opens Look closer the same way after Send,
 * Cancel or Esc.
 */
export interface WikiLookState {
  /** The file on show (its label; '' for a picture by address or the page's colours). */
  readonly label: string;
  /** One, Side by side or Flip (One when there is nothing to compare with). */
  readonly view: 'one' | 'side' | 'flip';
  readonly zoom: 'fit' | 1 | 2 | 4 | 8;
  /** The viewer's ground (kept per viewer: opening at another one sets it). */
  readonly ground: 'check' | 'dark' | 'light';
  /** The address of the picture it is compared with (Side by side, Flip), else null. */
  readonly with: string | null;
  /** Flip shows the compared picture. */
  readonly flipped: boolean;
  /** Where a zoomed picture is scrolled to (CSS px), null at Fit. */
  readonly scroll: { readonly x: number; readonly y: number } | null;
}
/** For checks and tests: the media module's state. */
export interface WikiMediaHooks {
  /** The one player: the address loaded (null: none), whether it plays, its queue (media ids) and whether the dock shows. */
  player(): { readonly src: string | null; readonly playing: boolean; readonly queue: readonly number[]; readonly docked: boolean };
  /** Look closer: open, the media id shown (negative: a picture by address or the page's colours), its view, ground and zoom. */
  lookCloser(): { readonly open: boolean; readonly n: number | null; readonly view: 'one' | 'side' | 'flip' | null; readonly ground: 'check' | 'dark' | 'light'; readonly zoom: 'fit' | 1 | 2 | 4 | 8 | null };
  /**
   * Open Look closer on `target` as the other modules do (a page's colours, a fixed picture beside its marks), at
   * `state` when given: false when it cannot.
   */
  lookAt(target: WikiLookTarget, state?: Partial<WikiLookState> | null): boolean;
  /** Look closer as it is now (`WikiMediaApi.lookState`), null while it is closed. */
  lookState(): WikiLookState | null;
  /**
   * The picture a request about media item `id` of the page would carry: its size, whether it is a PNG, and the place in
   * it (`at`: a moment or a range of a sound); null when none can be made, and it fails as `WikiMediaApi.snap` does. `at`
   * asks for a place: a range, or `'now'` for the moment the player is at in that sound (as a row's Ask takes it while
   * it plays).
   */
  snapOf(id: number, at?: { readonly t0: number; readonly t1: number } | 'now'): Promise<{ readonly w: number; readonly h: number; readonly png: boolean; readonly at?: unknown } | null>;
  /** Draw a request's marks over the figure of `label` (null clears them): the numbered badges drawn. */
  markFigure(label: string, items: readonly { readonly mark?: unknown }[] | null): number;
  /** The class of the element a request about the file `label` pins to (a figure's frame, a gallery's tile), else null. */
  frameFor(label: string): string | null;
  /** `WikiMediaApi.showFile(label)`: the class of the frame it returns, else null. */
  showFile(label: string): string | null;
  /** The media of the page drawn last: each item's id, file name, kind and address. */
  mediaList(): readonly { readonly id: number; readonly name: string; readonly kind: string; readonly url: string }[];
  /**
   * What the media hold now: the waveforms read, the reads under way (and the most ever under way at once), the live 3D
   * canvases and the audio elements in the wiki, and the ×N tags the pixel figures show.
   */
  mediaFacts():{ readonly waves: number; readonly decoding: number; readonly decodingMost: number; readonly live3d: number; readonly audio: number; readonly scales: readonly string[] };
}
/** What the media module gives the shell and the asking module. */
export interface WikiMediaApi {
  // drawing: the shell's renderer calls these where the page has media
  /** A gallery block (`t: 'media'`): a figure, a contact sheet, justified rows, a playlist, the hero's file index. */
  block(b: WikiMediaBlock, page: WikiPageView): Node | null;
  /** Inline media: a picture in the text, a media file's chip, a folder of media, an evidence chip. */
  inline(x: WikiMediaInline, page: WikiPageView): Node | null;
  /** An asset page's Files hero (`page.assets`), placed between the header's bands and the body; null when none. */
  hero(page: WikiPageView): Node | null;
  /** The cover's hero: the front page's first picture as a wide figure; null when it has none. */
  coverHero(page: WikiPageView): Node | null;
  /** A folder's Wall (a section opener whose pages are mostly assets): one card per page. */
  wall(dir: string, pages: readonly WikiPageEntryView[]): Node;

  // asked by the others
  /**
   * Open Look closer on `target`; focus goes back to `opener` when it closes (when a redraw took that away, to what
   * shows the item on show: the hero's Look closer, its tile, its thumbnail), and a Files hero it was opened from shows
   * the item last on show. While it is open the page behind keeps its scroll. `state` opens it as it was left (its view,
   * the picture it was compared with, its zoom and scroll, the ground: `lookState()` read before it closed); each part
   * left out starts as usual. False when it cannot open.
   */
  lookCloser(target: WikiLookTarget, opener?: Element | null, state?: Partial<WikiLookState> | null): boolean;
  /** The open Look closer's place (to open it again at with `lookCloser`'s `state`), else null. */
  lookState(): WikiLookState | null;
  /** The open Look closer overlay (the note kit mounts in it), else null. */
  look(): HTMLElement | null;
  /**
   * A picture of `m` for a request (a still drawn to at most 2048 px; another kind through its view's snap), else null.
   * It fails, with why, when the picture cannot be taken: a still that does not decode or cannot be drawn (a canvas the
   * browser will not read), a view that cannot load, is still
   * loading after a while or gives no picture, a sound whose waveform could not be read or is still being read after a
   * while (its flat line would show a silence it may not have).
   */
  snap(m: WikiMediaRef, at?: unknown): Promise<WikiSnap | null>;
  /** The frame of the figure showing the file `label` on the open page (a request's pin sits in its corner), else null. */
  frameOf(label: string): HTMLElement | null;
  /** A Files hero (or a gallery past its first twelve) holding the file `label` shows it as a pick of its tile does, with no page scroll or focus move; then `frameOf(label)`. */
  showFile(label: string): HTMLElement | null;
  /** Draw a request's marks faintly over the figure showing `label` (null clears them). */
  marks(label: string, items: readonly { readonly mark?: unknown }[] | null): void;
  /** M: play or pause what the dock holds; false when nothing is queued. */
  togglePlay(): boolean;

  // the shell's calls
  /** The wiki opened (the hosts exist). */
  start(): void;
  /** The wiki closes: the sound fades and stops, live views give their contexts back, overlays close. */
  stop(): void;
  /** The shell drew a view anew. */
  onRender(r: WikiRender): void;
  /** The owner leaves the wiki path `path` for another. */
  onLeave(path: string): void;
  /** The size class or the nav's fold changed (the dock moves). */
  onLayout(l: WikiLayoutState): void;
  /** After every draw pass (a poll, Home stopping or coming back): read `ctx.off()` and the data again. */
  onState(): void;
  /** A key the layer stack did not take: true when the module used it (the sound board's 1-9). */
  keys(ev: KeyboardEvent): boolean;
  hooks(): WikiMediaHooks;
}
/** The media module's function: the review kit, Home's review parts and the shell's context. */
export type WikiMediaFn = (K: ReviewKit, P: ReviewScriptParts, ctx: WikiCtx) => WikiMediaApi;

/**
 * The wiki viewer's media module, sent as source text inside Home's script: every way a page shows a picture, a sound,
 * a video, a model, a font or a proof, the one player, and Look closer.
 */
export declare const wikiMedia: WikiMediaFn;
