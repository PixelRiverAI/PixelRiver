// The types of ./notes-panel.page.mjs, the notes panel's browser code, and of what a page gives it: a tab, a card's
// parts, the banner and the empty state. ./notes-panel.mts re-exports them. Imports only page-safe files.
import type { KitChild, ReviewKit } from './review-kit.page.mjs';

/** A note as the panel orders it: its number, when it was sent and the agent's replies (each with its time). */
export interface NotesPanelDated { readonly n: number; readonly sentAt: unknown; readonly thread?: readonly { readonly at: unknown }[] | null }
/** A badge on a tab: its text, its tone (a class: '', 'edt', 'rej', 'dot') and what a screen reader says for it. */
export interface NotesPanelBadge { readonly text: string; readonly tone?: string; readonly word: string }
/** A tab of the panel: its id, label, count (none shown at 0), its badges and its tooltip. */
export interface NotesPanelTab { readonly id: string; readonly label: string; readonly n?: number; readonly badges?: readonly NotesPanelBadge[]; readonly title?: string }
/** What the shell is made with: a name its element ids start with, the panel's and the tab row's labels, and what opens a tab. */
export interface NotesPanelShellOptions { readonly name: string; readonly label: string; readonly tabsLabel: string; onTab(id: string): void }
export interface NotesPanelShell {
  /** The panel (`aside.insp.npanel`): the tab bar, the panes, the foot. */
  readonly el: HTMLElement;
  /** The tab bar: the tab row, and any row the page adds under it. */
  readonly bar: HTMLElement;
  readonly row: HTMLElement;
  readonly foot: HTMLElement;
  drawTabs(list: readonly NotesPanelTab[], current: string): void;
  /** A pane for these tabs (the part of the panel that scrolls), put before the foot; `id` its element's id (default: one of the panel's). */
  pane(ids: readonly string[], id?: string): HTMLDivElement;
  focusTab(): void;
}
/** The foot's Note button: its key for assistive tech, the key as the page shows it, its tooltip and its press. */
export interface NotesPanelNoteButton { readonly key: string; readonly keyLabel?: string; readonly title: string; onClick(): void; readonly fk?: string }
/** A note's state as its pill: the pill's class (`st s-<cls>`), icon, words and long form. */
export interface NotesPanelState { readonly cls: string; readonly icon: string; readonly words: string; readonly long?: string | null }
/** An action of a card (edit, delete, take back): its icon, its name, its tooltip, its key for the focus and its press. */
export interface NotesPanelAction { readonly icon: string; readonly label: string; readonly title: string; readonly fk?: string; onClick(): void }
/** A card's picture: its address, its size (its box follows it; unknown, the box follows the picture once it loads), its words, and what opens it. */
export interface NotesPanelImage { readonly src: string; readonly w?: number | null; readonly h?: number | null; readonly alt: string; readonly title?: string; onOpen?(): void }
/** A line under the picture: an icon and a few words (a file, what the note is about, inputs recorded). */
export interface NotesPanelLine { readonly icon: string; readonly text: string; readonly title?: string }
/** A point of a note: its number, its mark's kind (none: no mark) and ink, its tags' words and its words. */
export interface NotesPanelPoint { readonly n: number; readonly kind?: string | null; readonly ink?: string | null; readonly tags?: readonly string[]; readonly text?: string; readonly faint?: boolean }
/** A reply in the thread: the agent's or the owner's, its state, the point it is on, its time and words, and a link after them. */
export interface NotesPanelReply {
  readonly who: 'agent' | 'you'; readonly icon?: string; readonly state?: NotesPanelState | null; readonly ref?: string | null;
  readonly time?: string | null; readonly title?: string | null; readonly say?: string | null; readonly link?: Node | null;
}
/** The answer field under a note the agent asked about: what is typed, whether it is on its way, its labels and its send. */
export interface NotesPanelAsk {
  readonly value: string; readonly busy?: boolean; readonly max?: number; readonly placeholder?: string; readonly label: string; readonly sendLabel: string;
  onInput(text: string): void; onSend(): void;
}
/** A note's card as the page describes it. */
export interface NotesPanelCard {
  readonly n: number; readonly name: string; readonly label?: string; readonly state: NotesPanelState; readonly fresh?: boolean;
  /** The meta line's parts, joined with a middle dot. */
  readonly meta?: readonly KitChild[];
  readonly actions?: readonly NotesPanelAction[]; readonly image?: NotesPanelImage | null; readonly lines?: readonly NotesPanelLine[];
  readonly points?: readonly NotesPanelPoint[];
  /** The owner's words where they are not points (a request's), and their tooltip. */
  readonly words?: string | null; readonly wordsTitle?: string;
  readonly replies?: readonly NotesPanelReply[]; readonly ask?: NotesPanelAsk | null;
  /** More attributes for the card (data-*). */
  readonly attrs?: Readonly<Record<string, string>>;
}
/** The notes list as it is drawn: the cards, the banner over them and the empty state. */
export interface NotesPanelList { readonly cards: readonly HTMLElement[]; readonly banner?: HTMLElement | null; readonly empty?: HTMLElement | null }
/** The notes panel's parts. */
export interface NotesPanel {
  order<T extends NotesPanelDated>(notes: readonly T[]): T[];
  lastActivity(note: NotesPanelDated): number;
  thumbShape(w: number | null | undefined, h: number | null | undefined): { readonly ratio: number; readonly crisp: boolean };
  shell(o: NotesPanelShellOptions): NotesPanelShell;
  noteButton(o: NotesPanelNoteButton): HTMLButtonElement;
  /** Note filled (the page's one filled button), or quiet while another is the page's main action. */
  notePrimary(btn: HTMLButtonElement, on: boolean): void;
  /** A card's Edit and Delete, worded the same on every page. */
  editAction(o: { readonly n: number; onClick(): void; readonly fk?: string }): NotesPanelAction;
  deleteAction(o: { readonly n: number; onClick(): void; readonly fk?: string }): NotesPanelAction;
  /** A time as a card and a reply say it on every page (`today 13:48`, `yesterday 09:05`, `2 Dec 13:48`); '' for none. */
  time(iso: string | null | undefined, now: number): string;
  /** A card's time: when it was sent, or `edited …` for a note edited since; both whole in its tooltip. */
  stamp(sentAt: unknown, rev: number, editedAt: unknown, now: number): HTMLElement;
  /** A reply's mark beside its state: `before edit` for a reply on an earlier revision of the note, then `more`; null for neither. */
  replyRef(rev: number | null | undefined, noteRev: number | null | undefined, more?: string | null): string | null;
  /** `say`: what to type in the agent's chat, shown open with a Copy button after `lead`; `tone` 'info': nothing is wrong. */
  banner(o: { readonly words: string; readonly help: KitChild; readonly say?: string; readonly lead?: string; readonly tone?: 'warn' | 'info' }): HTMLElement;
  empty(o: { readonly say?: string | null; readonly keys?: readonly (readonly [string, string?])[] }): HTMLElement;
  draw(box: HTMLElement, list: NotesPanelList): void;
  card(s: NotesPanelCard): HTMLElement;
  /** What deleting a note does, said for whether the agent has read it yet. */
  deleteWords(unread: boolean): string;
  /** The ask before a note is deleted or taken back: its dialog, for the page's tree and modals, and what opens it for a note. */
  deleteAsk(): NotesPanelDeleteAsk;
}
/** A note to ask about deleting: its number, its name (none: no line), whether the agent has read it, and what Delete does. */
export interface NotesPanelDeleteNote { readonly n: number; readonly name?: string | null; readonly unread: boolean; onDelete(): void }
export interface NotesPanelDeleteAsk { readonly sheet: HTMLDialogElement; ask(note: NotesPanelDeleteNote): void }
/** The parts of the review kit the panel draws with. */
export type NotesPanelKit = Pick<ReviewKit, 'h' | 'fill' | 'ic' | 'vis' | 'kbd' | 'keepFocus' | 'sheetHead'>;
/** The notes panel's function: given the review kit, its parts (made with no page touched). */
export type NotesPanelFn = (K: NotesPanelKit) => NotesPanel;

/** The notes panel's parts, for the review kit `K`. */
export declare const notesPanel: NotesPanelFn;
