// Types for wiki-ask.page.mjs (the wiki viewer's asking module, whose text Home's script carries): what the shell and
// the media module call it for. Imports only page-safe files: tsconfig.page.json checks this file.
import type { NoteOpenPoint } from './note-kit.page.mjs';
import type { ReviewKit } from './review-kit.page.mjs';
import type { ReviewScriptParts } from './review-page.page.mjs';
import type { WikiLookState, WikiSnap } from './wiki-media.page.mjs';
import type { WikiCtx, WikiLayoutState, WikiMediaRef, WikiPageView, WikiRender, WikiRequestView } from './wiki-view.page.mjs';

/** What the owner asks for: a change, something added, something removed, or a question. */
export type WikiEditKind = 'change' | 'add' | 'remove' | 'ask';
/** What an ask is about, as the place it starts from knows it: the composer opens on it. */
export interface WikiAskSubject {
  /** The page's wiki path ('' the wiki as a whole; a page not written yet: its path with `.md`). */
  readonly page: string;
  /** The heading text of its part ('' or absent: the whole page). */
  readonly section?: string;
  /** The top-level block it is about (`data-b`): a paragraph, item, table or quote, or where a selection starts. */
  readonly block?: string;
  /** What that block is, for the where-chip: `paragraph`, `item`, `table` or `quote`. */
  readonly what?: string;
  /** The element it is about (a list item, a paragraph), for the bar beside it while the composer is open. */
  readonly node?: Element | null;
  /** Text from the page (a selection, a block, a gap's marker, a missing file's path): at most 600 letters go. */
  readonly quote?: string;
  /** The text was longer than the 600 letters that go (the composer says so). */
  readonly long?: boolean;
  readonly kind?: WikiEditKind;
  /**
   * Words to start from ("Please write this page.", "About request 4: ", a search's words). A kept draft of the same
   * subject opens instead, except a search's words (`from: 'search'`, the owner's own): they follow the draft's.
   */
  readonly words?: string;
  /** The media item it is about (its label becomes `subject.file`). */
  readonly file?: WikiMediaRef | null;
  /**
   * A picture of that item, attached (the quick picture ask). Left out with a file: the asking module takes one with
   * `media.snap`; null: no picture.
   */
  readonly picture?: WikiSnap | null;
  /** A place in the item (a time range, a frame) when no picture brings its own. */
  readonly at?: unknown;
  /** Where it started, for the where-chip and the focus: `page`, `section`, `block`, `selection`, `figure`, `look`, `gap`, `missing-page`, `missing-file`, `search`, `wiki`, `again`. */
  readonly from?: string;
  /**
   * The control it was asked from: the focus goes back there when the composer closes (found again when a redraw made
   * it anew), or to what is read now when it left the window. Not a control (the block a selection starts in, the block
   * the gutter's ✎ asked about): Cancel goes back there while it shows, a send to the request's new pin. A control in
   * Requests (New request, Ask again, Change my words): Cancel and Esc open Requests again on it.
   */
  readonly opener?: Element | null;
  /** Change my words: the request this one takes the place of, taken back only when this one is sent. */
  readonly replaces?: number;
  /** The points a mark-up opens with (a marked request's words and marks, for Change my words, or a marked draft's). */
  readonly items?: readonly NoteOpenPoint[];
  /** The asking module's own: the draft key a draft dot opens on (its subject's quote may have been left out since). */
  readonly key?: string;
  /**
   * The asking module's own: the request whose words a Change my words changes (its draft is kept apart from the
   * subject's), carried through Mark it up and back with the request's own words (`orig`), a change being told from them.
   */
  readonly edits?: number;
  readonly orig?: string;
  /** The asking module's own: Look closer as a request asked from it left it, carried through Mark it up and back. */
  readonly look?: WikiAskLook | null;
  /**
   * The asking module's own: Change my words on request `lost`, whose picture Home did not give: the composer says the
   * new words would go without it.
   */
  readonly lost?: number;
}
/** Look closer as a request asked from it left it: opened again so after Send, Cancel and Esc. */
export interface WikiAskLook {
  /** The file on show ('' the page's colours). */
  readonly label: string;
  /** The page's colours (opened again from the page's palette button). */
  readonly palette: boolean;
  readonly state: WikiLookState | null;
  /** The control Look closer was opened from, and how to find it again after a redraw. */
  opener: Element | null;
  loc: unknown;
}
/** News of the requests after a poll. */
export interface WikiRequestNews {
  /** Every request, newest first (the index's 50 at most). */
  readonly all: readonly WikiRequestView[];
  /** The page on show's requests, newest first; null when no page shows. */
  readonly page: readonly WikiRequestView[] | null;
  /** The first answer since the wiki opened: what was already there is no news (no toasts for it). */
  readonly first: boolean;
}
/** Where Requests opens: this page's or all, at a card (its answer box focused), on the done group, or on one block's. */
export interface WikiRequestsAt {
  readonly scope?: 'page' | 'all';
  readonly n?: number;
  readonly answer?: boolean;
  readonly group?: 'done';
  /** Only the requests whose pins share this place (a request state's `anchor`): a pin row's "+2". */
  readonly block?: string;
}
/** A request of the page on show, as the margin pass placed it. */
export interface WikiAskRequestState {
  readonly n: number;
  readonly status: WikiRequestView['status'];
  /**
   * The place its pin shares with others: `file:<label>` on the frame of the file it is about (each tile of a gallery or of
   * the Files hero a place of its own), else the block it follows (`data-b`); null when it sits at the page's title.
   */
  readonly anchor: string | null;
  /** Sent and never written on by the agent: it can still be taken back. */
  readonly canTakeBack: boolean;
}
/** The composer as it is now. */
export interface WikiComposerState {
  readonly open: boolean;
  /** A sheet (T and P), not the right panel. */
  readonly modal: boolean;
  /** The where-chip's words. */
  readonly where: string;
  readonly kind: string;
  readonly quote: string;
  readonly words: string;
}
/** For checks and tests: the asking module's state and controls. */
export interface WikiAskHooks {
  /** The page on show's requests, newest first (with one sent a moment ago). */
  requests(): readonly WikiAskRequestState[];
  /** Send an edit request on the page shown, as the composer does with words (`words`, `kind`, `section`, `quote`). */
  request(fields: Readonly<Record<string, string>>): Promise<{ readonly ok: boolean; readonly error?: string }>;
  composer(): WikiComposerState;
  /** What the right panel (or its sheet) shows. */
  panel(): 'ask' | 'requests' | null;
  /** Select `text` in the article (the selection bubble follows): false when the page does not hold it. */
  select(text: string): boolean;
  /** Open the composer on a subject, as an entry point does. */
  askAbout(subject: WikiAskSubject): Promise<void>;
  /** Mark up a picture of a file with the note kit, as a figure's Mark it up does. */
  markUp(subject: WikiAskSubject & { readonly file: WikiMediaRef }): Promise<void>;
  /** `WikiAskApi.composing()`. */
  composing(): boolean;
}
/** What the asking module gives the shell and the media module. */
export interface WikiAskApi {
  // drawing
  /** Its part of a page's end matter ("Finished requests on this page (3)", folded; empty when there are none). */
  endMatter(page: WikiPageView): Node | null;
  /** Live request cards for `list` (Look closer's requests on a file); withPage names each card's page. */
  list(list: readonly WikiRequestView[], opts?: { readonly withPage?: boolean }): Node;

  // entry points
  /**
   * Open the composer on `subject` (Look closer closes first; a file's picture is taken when none came with it). Once
   * the owner moved on while the picture was taken (another ask began, the page moved, a composer or Look closer opened
   * or closed, the wiki closed, the focus went into a field they type in), it opens nothing; the composer open on that
   * subject still takes its picture.
   */
  open(subject: WikiAskSubject): Promise<void>;
  /** Mark up a picture of `subject.file` with the note kit (over Look closer when it is open); once the owner moved on meanwhile, nothing opens. */
  markUp(subject: WikiAskSubject & { readonly file: WikiMediaRef }): Promise<void>;
  /**
   * The owner is writing a request: a composer is open and not sent (shown, or held under Requests), or the note kit is.
   * The media module's Ask takes its picture before it asks: read before and after, it tells a composer opened meanwhile.
   */
  composing(): boolean;
  /** E or F2: ask about the selection, else the part in view, else the page; with the composer open, its words. */
  keyAsk(): void;
  /** A: the next question waiting for the owner. */
  nextQuestion(): void;
  /** R, the bar's button and the thumb bar: Requests open or closed; while a question waits, it opens on that question. */
  toggleRequests(): void;
  openRequests(at?: WikiRequestsAt): void;

  // the shell's questions and calls
  /**
   * Hold a redraw of the page: the owner has text selected in the article, or words in the composer that are not being
   * sent (the shell shows its pill). A composer sending or just sent holds nothing.
   */
  holdsRedraw(): boolean;
  /** The margin pass: pins, margin notes and sidenotes beside their blocks; the right panel over the margin. */
  place(): void;
  start(): void;
  /** The wiki closes: panels and sheets close, drafts stay. */
  stop(): void;
  onRender(r: WikiRender): void;
  onLeave(path: string): void;
  onRequests(news: WikiRequestNews): void;
  onLayout(l: WikiLayoutState): void;
  /** After every draw pass (a poll, Home stopping or coming back): read `ctx.off()` and the data again. */
  onState(): void;
  /** A key the layer stack did not take: true when the module used it. */
  keys(ev: KeyboardEvent): boolean;
  hooks(): WikiAskHooks;
}
/** The asking module's function: the review kit, Home's review parts (the note kit) and the shell's context. */
export type WikiAskFn = (K: ReviewKit, P: ReviewScriptParts, ctx: WikiCtx) => WikiAskApi;

/**
 * The wiki viewer's asking module, sent as source text inside Home's script: the owner's edit requests to their
 * agent (from a page, a part, a block, a selection, a picture) and what became of them.
 */
export declare const wikiAsk: WikiAskFn;
