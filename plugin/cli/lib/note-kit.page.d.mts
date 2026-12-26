// The types of ./note-kit.page.mjs, the note kit's browser code, and of what it reads and makes: the note editor's
// state, a note as a page lists it and what a page gives the kit. ./note-kit.mts re-exports them.
import type { KitChild, KitToaster, ReviewKit } from './review-kit.page.mjs';

/** What a note is about: a file (of a kind, maybe at a place in it) or an object of the game. */
export interface NoteSubject { file?: string; kind?: string; at?: unknown; object?: Readonly<Record<string, unknown>> }
/** A mark in the editor, in the picture's 0 to 1 space: a box, a pen line or a pin, to change or keep. */
export interface NoteMark { kind: string; shape: string; box?: number[]; points?: number[][]; at?: number[] }
/** A point in the editor: its tags, words and mark. */
export interface NotePoint { id: number; tags: string[]; text: string; mark: NoteMark | null }
/** A point to open the editor with (a note being edited, or the first point of a new one). */
export interface NoteOpenPoint { tags?: string[]; text?: string; mark?: NoteMark | null }
/** What opens the editor: the picture and its size, the moment's context, and for an edit the note's number, name and points. */
export interface NoteOpen {
  image: string | null; iw?: number; ih?: number; context?: object | null; pausedByUs?: boolean | null; subject?: NoteSubject | null;
  why?: string | null; edit?: number | null; name?: string; items?: NoteOpenPoint[] | null;
  /** The page's input recording of the moment (the playtest window's frozen trace, or why there is none): sent with the note. */
  recording?: object | null;
}
/** The editor's state: open or not, the note being written (or edited) and its points, the tool and what is drawn. */
export interface NoteSnap {
  open: boolean; edit: number | null; image: string | null; iw: number; ih: number; name: string; items: NotePoint[]; hist: { item: NotePoint; mark: NoteMark | null }[][];
  tool: string; kind: string; subject: NoteSubject | null; context: object | null; pausedByUs: boolean | null; sending: boolean;
  error: string | null; /** What the page says of the note while its server is away or gone (it can still be sent). */ tell: string | null; draft: object | null; sel: number | null; why: string | null; origin?: string; recording: object | null;
}
/** A mark as a page lists it: its box always (a pin's is a point), its pen line or its pin's point. */
export interface NoteViewMark { kind: string; shape: string; box: number[]; points?: number[][]; at?: number[] }
/** A note as a page lists it (what noteSummary makes of it, in the page's data). */
export interface NoteView {
  n: number; name: string; named: boolean; rev: number; sentAt: unknown; editedAt: unknown; status: string;
  /** Whether the agent was given any version of it (its deletion is then told to the agent). */
  handed: boolean;
  items: { tags: string[]; text: string; mark?: NoteViewMark }[]; image: boolean; frame: boolean; size: { w: number; h: number } | null;
  subject: NoteSubject | null; thread: { at: unknown; status: string | null; say: string; item: number | null; rev: number }[];
  edit: { changes: number; files: string[] } | null;
  /** Its input recording's status (a playtest note's: available, incomplete, …), or null. */
  recording: string | null;
}
/** What a page gives the note kit: its marks' ink, tags and limits, its send, its notes and what it says around them. */
export interface NoteHost {
  ink: { change: string; keep: string; onKeep: string; edge: string; [kind: string]: string | undefined }; tags: string[][]; limits: { text: number; name: number; items: number; penPoints: number };
  mod: string; token: string; toast: Pick<KitToaster, 'show'>; post: (body: URLSearchParams) => Promise<{ ok: boolean; json?: unknown; error?: string; uncertain?: boolean; conflict?: boolean }>;
  autoName: (text: string) => string; notes: () => readonly NoteView[]; frameUrl: (note: NoteView, clean: boolean) => string;
  title: (snap: NoteSnap) => string; sub: (snap: NoteSnap) => KitChild; hint?: (snap: NoteSnap) => string; hintLong?: (snap: NoteSnap) => string; noFrame?: (snap: NoteSnap) => string;
  /** The page's server takes the same new note twice as one (`noteRequest`), so `post` may send it again. */
  repeats?: boolean;
  nameExample: string; saves?: boolean; crisp?: boolean; requestKind?: string; fitSprites?: boolean; tooLarge?: string; firstTags?: (subject: NoteSubject | null) => string[];
  isFresh?: (n: number) => boolean; subjectChip?: (note: NoteView) => Element | null; noteChips?: (note: NoteView) => Element | null;
  /** A review saves a numbered note before sending its round. Keep its background out of the tab order. */
  round?: {
    locked(): boolean; setModal(open: boolean): void; refresh(): void;
    sent(n: number, rev?: number): boolean; afterDelete(n: number): void;
  };
  onClose: (snap: NoteSnap, cancelled: boolean) => void; onSaved: (note: NoteView | null, edited: number | null) => void; onDeleted: (n: number) => void;
}
/** What the note kit gives the page: the editor's state and elements, and what opens, sends and draws a note. */
export interface NoteKit {
  snap: NoteSnap; el: HTMLDivElement; sheets: HTMLDialogElement[]; open(o: NoteOpen): void; close(cancelled: boolean, sure?: boolean): void;
  dirty: () => boolean; fail: (text: string) => void; tell: (text: string | null) => void; undo(): void; send(): Promise<void>; edit: (n: number) => void; askDelete: (n: number) => void;
  /** Delete note `n` once the page asked (the notes panel's ask): the agent is told, the host forgets it, a toast says so. */
  remove: (n: number) => Promise<void>;
  layout(): void; card: (note: NoteView) => HTMLElement; STATUS: Readonly<Record<string, readonly string[]>>;
}
/** The note kit's function: given the review kit and the page's host, it returns the kit. */
export type NoteKitFn = (K: ReviewKit, host: NoteHost) => NoteKit;

/**
 * The note editor and the note cards of a page.
 * @param K the review kit
 * @param host `saves`: a note is saved here and goes to the agent later (with a round), so the button says Save note
 */
export declare const noteKit: NoteKitFn;
