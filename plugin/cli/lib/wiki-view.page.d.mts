// Types for wiki-view.page.mjs (the wiki viewer's shell, whose text Home's script carries), the shapes the viewer reads
// from Home's wiki routes (./wiki-view.mts, which pins its own types to these), and the context the shell shares with
// the viewer's two other modules (./wiki-media.page.mjs, ./wiki-ask.page.mjs). Imports only page-safe files: a .mts
// import would drag Node code into the page check.
import type { KitChild, KitStore, KitToast, KitToaster, ReviewKit } from './review-kit.page.mjs';
import type { ReviewScriptParts } from './review-page.page.mjs';
import type { WikiAskApi, WikiAskFn, WikiAskHooks } from './wiki-ask.page.mjs';
import type { WikiMediaApi, WikiMediaFn, WikiMediaHooks } from './wiki-media.page.mjs';

/**
 * A media item a page shows (MediaRef): `url` is the page's file address (`f/<n>?v=…`), `label` the file's path in the
 * game's folder; `opaque` when the file says no pixel of it is see-through; `thumb` a big picture's small copy, for every
 * place that shows it small (the full file stays at `url`).
 */
export interface WikiMediaRef {
  readonly id: number;
  readonly url: string;
  readonly kind: 'image' | 'audio' | 'video' | 'model' | 'font';
  readonly name: string;
  readonly label: string;
  readonly bytes: number;
  readonly w?: number;
  readonly h?: number;
  readonly pixel?: boolean;
  readonly opaque?: boolean;
  readonly thumb?: { readonly url: string; readonly w: number; readonly h: number };
}
/** Where a link goes: a page (and a heading), a folder, a page not written yet, a web address, a heading here, a file. */
export type WikiLinkTarget =
  | { readonly page: string; readonly anchor?: string }
  | { readonly dir: string }
  | { readonly missing: string }
  | { readonly url: string }
  | { readonly anchor: string }
  | { readonly file: string };
/** The inline content the media module draws: a picture, a media file named in the text, a folder of media, a proof. */
export type WikiMediaInline =
  | { readonly t: 'img'; readonly alt: string; readonly media: number }
  // `missing` as the page wrote it; `elsewhere` the game-folder path of the one file of that name, when there is one
  | { readonly t: 'img'; readonly alt: string; readonly missing: string; readonly elsewhere?: string }
  | { readonly t: 'media'; readonly media: number; readonly v: string }
  | { readonly t: 'folder'; readonly v: string; readonly media: readonly number[]; readonly more: number; readonly glob?: string }
  | { readonly t: 'ref'; readonly v: string; readonly kind: string; readonly media?: number; readonly ok: boolean };
/** Inline content of a block. */
export type WikiInline =
  | string
  | { readonly t: 'b' | 'i' | 's'; readonly c: readonly WikiInline[] }
  | { readonly t: 'code'; readonly v: string }
  | { readonly t: 'link'; readonly c: readonly WikiInline[]; readonly to: WikiLinkTarget }
  | WikiMediaInline
  | { readonly t: 'fn'; readonly id: string }
  | { readonly t: 'gap'; readonly v: string }
  | { readonly t: 'br' };
/** What every block carries besides its own fields: a stable id, its first line in the body, a hash of its source. */
interface WikiBlockBase {
  readonly id: string;
  readonly line: number;
  readonly hash: string;
}
/** A gallery block: a paragraph of only pictures, or a list whose items are all media (the media module draws it). */
export type WikiMediaBlock = WikiBlockBase & { readonly t: 'media'; readonly items: readonly number[]; readonly caption?: readonly WikiInline[]; readonly alt?: readonly string[] };
/** A block of a page's body. */
export type WikiBlock =
  | WikiMediaBlock
  | (WikiBlockBase &
      (
        | { readonly t: 'h'; readonly level: number; readonly slug: string; readonly c: readonly WikiInline[] }
        | { readonly t: 'p'; readonly c: readonly WikiInline[] }
        | { readonly t: 'list'; readonly ordered: boolean; readonly start?: number; readonly items: readonly { readonly task?: string; readonly c: readonly WikiBlock[] }[] }
        | { readonly t: 'quote'; readonly c: readonly WikiBlock[] }
        | { readonly t: 'code'; readonly lang: string; readonly text: string }
        | { readonly t: 'table'; readonly align: readonly ('l' | 'c' | 'r' | null)[]; readonly head: readonly (readonly WikiInline[])[]; readonly rows: readonly (readonly (readonly WikiInline[])[])[] }
        | { readonly t: 'hr' }
        | { readonly t: 'managed'; readonly name: string; readonly c: readonly WikiBlock[] }
        | { readonly t: 'footnotes'; readonly items: readonly { readonly id: string; readonly c: readonly WikiBlock[] }[] }
      ));
/** An edit request as the page shows it (RequestView). */
export interface WikiRequestView {
  readonly identity?: string;
  readonly n: number;
  readonly page: string;
  readonly pageTitle: string;
  readonly section: string | null;
  readonly quote: string | null;
  readonly kind: string;
  readonly words: string;
  readonly items: readonly { readonly text: string; readonly tags?: readonly string[]; readonly mark?: unknown }[];
  readonly picture: string | null;
  readonly subject: { readonly file: string; readonly kind?: string; readonly at?: unknown } | null;
  readonly status: 'sent' | 'seen' | 'working' | 'fixed' | 'wontfix' | 'question' | 'withdrawn';
  /** Taken back after a hand-over gave it to the agent (the two crossed): the agent is told to leave it. */
  readonly late?: true;
  readonly sentAt: string;
  readonly thread: readonly { readonly at: string; readonly status: string | null; readonly say: string; readonly answer?: true }[];
}
/**
 * A page as the index lists it. One larger than Home shows (`large`, wiki-view.mts MAX_PAGE_BYTES) is listed with no
 * words or media counted, and with its `size` as its page says it ("6.0 MB", a no-break space before the unit: the
 * server's one wording of it), for the nav, its folder and a link's peek.
 */
export type WikiPageEntryView = {
  readonly path: string;
  readonly title: string;
  readonly type: string | null;
  readonly status: 'draft' | 'stable' | 'deprecated';
  readonly description: string;
  readonly tags: readonly string[];
  readonly updated: string;
  readonly by: string | null;
  readonly verified: boolean;
  readonly kept: null | 'log' | 'generated';
  readonly words: number;
  readonly media: number;
  readonly requests: number;
} & ({ readonly large?: undefined; readonly size?: undefined } | { readonly large: true; readonly size: string });
/**
 * What the note kit and the media views need from the review shell, given by the index (`shell`): the marks' inks,
 * the grounds a sample is drawn on, and a note's limits (its words, its name, its points, a pen line's points).
 */
export interface WikiShellView {
  readonly ink: { readonly change: string; readonly keep: string; readonly onKeep: string; readonly edge: string };
  readonly grounds: { readonly light: readonly string[]; readonly dark: readonly string[] };
  readonly limits: { readonly text: number; readonly name: number; readonly items: number; readonly penPoints: number };
}
/** What `api/wiki` gives (WikiIndex). */
export interface WikiIndexView {
  readonly version: string;
  readonly game: { readonly title: string };
  readonly front: string | null;
  readonly pages: readonly WikiPageEntryView[];
  readonly dirs: readonly { readonly path: string; readonly title: string; readonly pages: number }[];
  readonly recent: readonly { readonly date: string; readonly kind: string; readonly text: string }[];
  readonly requests: readonly WikiRequestView[];
  readonly more: number;
  readonly shell: WikiShellView;
}
/** What `api/wiki-page` gives (WikiPage). */
export interface WikiPageView {
  readonly path: string;
  readonly version: string;
  readonly title: string;
  readonly type: string | null;
  readonly status: 'draft' | 'stable' | 'deprecated';
  readonly description: string;
  readonly tags: readonly string[];
  readonly updated: string;
  readonly by: string | null;
  readonly generated: { readonly by: string; readonly at: string } | null;
  readonly verified: readonly { readonly by: string; readonly at: string }[];
  readonly sources: readonly { readonly id: string; readonly title: string; readonly label: string }[];
  readonly kept: null | 'log' | 'generated';
  readonly blocks: readonly WikiBlock[];
  readonly toc: readonly { readonly level: number; readonly text: string; readonly slug: string }[];
  readonly backlinks: readonly { readonly path: string; readonly title: string }[];
  readonly media: readonly WikiMediaRef[];
  readonly assets: readonly number[];
  readonly requests: readonly WikiRequestView[];
  /**
   * Larger than Home shows (wiki-view.mts MAX_PAGE_BYTES): its body was never read, and `blocks` is the one paragraph
   * Home says in its place (its size and Home's limit).
   */
  readonly large?: true;
}
/** One result of `api/wiki-search`. */
export interface WikiSearchResultView {
  readonly path: string;
  readonly title: string;
  readonly type: string | null;
  readonly description: string;
  readonly snippet: readonly { readonly text: string; readonly hit?: true }[];
}

/** The page the wiki opens in (`env`): Home's root for it, the form token, the script's nonce and Home's parts. */
export interface WikiViewEnv {
  readonly root: Element;
  readonly token: string;
  readonly nonce: string;
  title(): string;
  mark(): Node | null;
  /** What Home says while it is off (stopped, a newer link), else ''. */
  off(): string;
  /** Why Home is off: it stopped, or a newer Home has the address ('' while it is on). */
  offKind?(): 'stopped' | 'newer' | '';
  /** Back to Home's page, with a toast when a send ended something. */
  home(sent?: KitToast): void;
  /** Move to another of Home's places (`/wiki/<page>`, `/`). */
  go(path: string): void;
}

// --------------------------------------------------------------------------- what the shell shares with the modules

/** The window's size class: W from 1360 px wide, L from 1100, T from 600, P below (CSS px: 200% zoom moves down). */
export type WikiSize = 'W' | 'L' | 'T' | 'P';
/**
 * What the shell shows: the cover (the front page, game.md as its lead), a folder's opener, a page, a page not written
 * yet, a page that did not load, a trouble (no wiki, a wiki that cannot be read), or nothing yet. (`search` is no view
 * any more: the search is a popover over the view; it stays in the union for readers written against it.)
 */
export type WikiViewKind = 'loading' | 'cover' | 'folder' | 'page' | 'missing' | 'failed' | 'search' | 'trouble';
/** A view the shell has just drawn (what `onRender` gets, and `ctx.render()` gives at any time). */
export interface WikiRender {
  readonly view: WikiViewKind;
  /** The wiki path on show: a page's (`design/core-loop.md`), a folder's without its slash, '' the cover. */
  readonly path: string;
  /** The page drawn (an article, or the front page drawn as the cover's lead), else null. */
  readonly page: WikiPageView | null;
  /** The `article` element of that page (its header, prose and end matter), else null. */
  readonly article: HTMLElement | null;
  /** The same page drawn again (a newer version from a poll, or a forced redraw), not a move to it. */
  readonly again: boolean;
  /** The ids of the blocks that changed in this redraw (empty on a move). */
  readonly changed: readonly string[];
}
/** The layout the modules follow: the size class and whether the nav is folded to its strip (W and L). */
export interface WikiLayoutState {
  readonly size: WikiSize;
  readonly folded: boolean;
}
/**
 * A layer over the page (a peek, the selection bubble, a popover, the composer, Requests, Look closer, a sheet, the
 * note kit). Esc closes the top one only.
 */
export interface WikiLayer {
  /** Its name, for checks: `peek`, `bubble`, `popover`, `compose`, `requests`, `look`, `note`, `sheet`, `help`, `contents`, `search`. */
  readonly name: string;
  /** While it is on top, the page's keys stop: only its own keys and Esc reach it (Look closer, a modal sheet, the note kit). */
  readonly modal?: boolean;
  /** Closes it: the stack has already taken it off (Esc, or a newer layer that replaces it). */
  close(): void;
  /** Its own keys while it is on top, before Esc and the page's: true when it used the key (Esc included). */
  keys?(ev: KeyboardEvent): boolean;
}
/** The layer stack: one for the whole wiki, so Esc closes only the topmost layer, and nothing when none is open. */
export interface WikiLayers {
  /** Put `layer` on top (a layer already in the stack moves to the top). */
  push(layer: WikiLayer): void;
  /** Take `layer` off without calling its close (it closed itself). */
  drop(layer: WikiLayer): void;
  top(): WikiLayer | null;
  /** Close the top layer: false when there is none. */
  closeTop(): boolean;
  has(name: string): boolean;
  /** The names in the stack, the bottom first. */
  names(): readonly string[];
}
/** What a send of Home's form answered: ok with Home's answer, or why not with the words to show (cause picks the remedy). */
export type WikiPostResult =
  | { readonly ok: true; readonly json: { readonly ok: true; readonly request?: WikiRequestView } }
  | {
      readonly ok: false;
      /** busy: 409 (another send is being saved); big: 413; off: Home stopped or has a newer link; net: no answer; refused: Home's own words; http: another status. */
      readonly cause: 'busy' | 'big' | 'off' | 'net' | 'refused' | 'http';
      readonly status: number;
      readonly error: string;
    };
/** The elements the open wiki is built of, by owner (see the modules note): every module reads them at call time. */
export interface WikiHosts {
  /** `.wk`, the wiki's frame (position:relative): the note kit mounts here when no overlay is open. */
  readonly root: HTMLElement;
  /** `header.wk-bar`: the night bar (the shell's). */
  readonly bar: HTMLElement;
  /** `nav.wk-nav`: the pages (the shell's), with `navFoot` at its foot. */
  readonly nav: HTMLElement;
  /** `.wk-navfoot`: the dock's place at W and L (the media module mounts it here). */
  readonly navFoot: HTMLElement;
  /** `main.wk-col#wk-main`: the reading column, the main landmark (the shell's; Home hides its own frame while the wiki shows); the margin pass observes its size. It takes no focus: a fallback that would focus it calls `focusBack`. */
  readonly col: HTMLElement;
  /** `.wk-panelhost`: the right panel at W and L, the composer or Requests (the asking module's). */
  readonly panel: HTMLElement;
  /** `.wk-bottom`: the fixed bottom block at T and P (the shell's): the dock's slot, then the thumb bar. */
  readonly bottom: HTMLElement;
  /** `.wk-dockslot` inside `bottom`: the dock's place at T and P (the media module mounts it here). */
  readonly dock: HTMLElement;
  /** `.wk-sheets`: dialogs (the shell's contents and keys sheets, the asking module's sheets at T and P). */
  readonly sheets: HTMLElement;
  /** `.wk-overlay`: Look closer (the media module's). */
  readonly overlay: HTMLElement;
  /** `.toasts`: the toaster's box. */
  readonly toasts: HTMLElement;
}
/**
 * The context the shell makes and gives the media and asking modules (`wikiMedia(K, P, ctx)`, `wikiAsk(K, P, ctx)`):
 * the open wiki's data, its DOM, sending, feedback, the layer stack, the layout and the per-viewer store. Read every
 * member at call time: the hosts are new on each open, the data on each poll.
 */
export interface WikiCtx {
  readonly K: ReviewKit;
  readonly P: ReviewScriptParts;
  readonly env: WikiViewEnv;
  /** The other modules, set once all three are made: call them at run time, never while a module is being made. */
  media: WikiMediaApi;
  ask: WikiAskApi;
  /** The open wiki's elements; null while it is closed. */
  hosts(): WikiHosts | null;
  isOpen(): boolean;

  // the data
  index(): WikiIndexView | null;
  /** The page on show (an article, or the front page as the cover's lead), else null. */
  page(): WikiPageView | null;
  /** The view on show now. */
  render(): WikiRender;
  /** The note kit's constants from the index, else null (before the first answer). */
  shell(): WikiShellView | null;
  /** The server's clock in ms (its latest `now` plus the time since): relative times agree with what the agent is told. */
  now(): number;
  /** A page's data by its wiki path, kept by version (a Wall card's cover, a peek); null when it cannot be had. */
  loadPage(rel: string): Promise<WikiPageView | null>;
  /** One of the wiki routes' JSON answers (`api/wiki-page?…`), or null; a stopped Home stops the polling. */
  getJson(url: string): Promise<unknown>;

  // moving and addresses
  /** Go to one of Home's places (`/wiki/<page>`, `/wiki/<folder>/`, `/`): a new history entry. */
  go(path: string): void;
  pageHref(rel: string, anchor?: string | null): string;
  dirHref(dir: string): string;
  /** The folder of a wiki path ('' the root). */
  dirOf(rel: string): string;
  /** A page's title from the index (the log's is What happened; a page the index does not list: its file name as words). */
  titleOf(rel: string): string;

  // text and the article
  /** The shell's inline renderer (a caption's text, links and chips), as kids for `K.h`. */
  inlines(c: readonly WikiInline[] | undefined, page: WikiPageView): KitChild[];
  /** The words of inline content, without its markup. */
  plainOf(c: readonly WikiInline[] | undefined): string;
  /** A file's name as words: `night-sky.webp` is "Night sky". */
  pretty(name: string): string;
  /** Relative time against the server's clock: "just now", "4 min ago", "2 h ago", "yesterday", "19 Nov". */
  ago(iso: string): string;
  /**
   * The top-level block of the open page's prose that holds `node` (each carries `data-b`: its block id), else null.
   * The prose's direct children are its blocks, and also each footnote's `aside.wk-side` (right after the block that
   * refers to it) and the palette's button: those carry no `data-b`.
   */
  blockOf(node: Node | null): HTMLElement | null;
  /**
   * The block element with that id in the open page's prose (`[data-b]`), else null. A heading is
   * `h2.wk-h#wk-h-<slug>[data-slug]` with its words in `span.wk-ht` (tools go right after it) and, on a milestone, a
   * `.wk-meter` at its end.
   */
  blockEl(id: string): HTMLElement | null;
  /** The text of the heading above `node` in the open page's prose ('' when none: the whole page). */
  sectionOf(node: Node | null): string;

  // sending
  /** Home's words while it is off (stopped, a newer link), else ''. */
  off(): string;
  /** A poll failed and the next has not answered yet. */
  reconnecting(): boolean;
  /** A checked POST of Home's form (the token added): the answer, or the cause and words of a failure. */
  post(fields: Readonly<Record<string, string>>): Promise<WikiPostResult>;
  /** Ask the wiki routes for news now (after a send). */
  pollNow(): Promise<void>;

  // feedback
  /** The kit's toasts, at the foot of the window: one held while the pointer or the focus is on it, its time run on after. */
  toast: KitToaster;
  /** The polite announcer: one line at a time. */
  say(text: string): void;

  // layers, keys and layout
  layers: WikiLayers;
  /** Single-letter shortcuts are on (the viewer's switch in the keys sheet). */
  letters(): boolean;
  /** Make every part of the wiki but `keep` inert (an overlay is open); null makes them all live again. */
  setInert(keep: Element | null): void;
  size(): WikiSize;
  folded(): boolean;
  /** Run the margin pass on the next frame (after a figure or a fold changed the column's height). */
  relayout(): void;
  /**
   * Give the focus back to `node` when its top shows (or it is in the bar, the bottom block or the nav), else to what is
   * read now (a heading, a block or a list's item starting under the bar); it never scrolls. With no node to go back
   * to (null, one gone, the column, a part that takes no focus) the focus goes to what is read now as well: a layer
   * that closes calls it instead of focusing the column, which takes no focus (a press in the text focuses nothing, so
   * the next Tab goes on from the press; from a focused column it would start again at the page's top).
   */
  focusBack(node: Element | null): void;
  /** Draw again what changed (force: everything), keeping the focus. */
  redraw(force?: boolean): void;
  /** The per-viewer store, keys under `pixelriver-wiki:` (it never throws; the page works without it). */
  store: KitStore;
}

/** For checks and tests: what the shell shows and its controls without the pointer. */
export interface WikiShellHooks {
  /** The view on show has drawn with its data (all its blocks are in). */
  ready(): boolean;
  /** What is shown: `cover`, `page`, `folder`, `missing`, `failed`, `trouble` or `loading`, and its wiki path ('' the cover). */
  view(): { readonly kind: WikiViewKind; readonly path: string };
  index(): WikiIndexView | null;
  /** The page on show (an article, the cover's lead): its path, version, block ids, the ids that changed in the last redraw, and the view. */
  page(): { readonly path: string; readonly version: string; readonly blocks: readonly string[]; readonly changed: readonly string[]; readonly view: WikiViewKind };
  /** The page on show's data (what `ctx.page()` gives), else null. */
  pageData(): WikiPageView | null;
  /** The nav's state. */
  nav(): { readonly folded: boolean };
  /** Single-letter shortcuts are on. */
  letters(): boolean;
  /** The layer stack's names, the bottom first. */
  layers(): readonly string[];
  /** The size class the layout follows. */
  size(): WikiSize;
  /** Open the search with `q` typed in and wait for the text's results. */
  search(q: string): Promise<void>;
  /** Ask the wiki routes for news now. */
  poll(): Promise<void>;
  /** The last page key the shell acted on (`search`, `ask`, `question`, `requests`, `contents`, `help`, `play`, `next-heading`, ...), '' before any. */
  lastKey(): string;
}
/** The test hooks of the whole viewer: the shell's, the media module's and the asking module's. */
export type WikiViewHooks = WikiShellHooks & WikiMediaHooks & WikiAskHooks;
/** What `wikiView` returns: Home's controls of the wiki. */
export interface WikiViewApi {
  /** Show `path` ('' the front page, `<folder>/` a folder, `<page>` without .md a page) at heading `anchor`; false while Home is off. */
  open(path: string, anchor: string | null, question?: number): boolean;
  close(): void;
  isOpen(): boolean;
  /** Follow Home's state (stopped, a newer link): sends freeze. */
  refresh(): void;
  hooks(): WikiViewHooks | null;
}
/** The viewer's three modules as Home's script carries them: the shell, the media and the asking. */
export interface WikiParts {
  readonly view: WikiViewFn;
  readonly media: WikiMediaFn;
  readonly ask: WikiAskFn;
}
/** The shell's function: the review kit, Home's review parts (the media views, the note kit), the page it opens in, and the modules. */
export type WikiViewFn = (K: ReviewKit, P: ReviewScriptParts, env: WikiViewEnv, W: WikiParts) => WikiViewApi;

/**
 * The wiki viewer's shell, sent as source text inside Home's script and run with the review kit, Home's review parts,
 * its page and the viewer's other two modules: the routes and the data (the index, a page, a search, polling), the
 * bar, the nav, the views and the article's text, the keys and the layer stack. It makes the context (WikiCtx) the
 * media module and the asking module share, and calls them at fixed points.
 */
export declare const wikiView: WikiViewFn;
