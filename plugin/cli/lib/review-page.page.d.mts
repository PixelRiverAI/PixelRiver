// Types for review-page.page.mjs (the reviews, whose text the page's script carries) and the shapes the page code
// shares with review-page.mts, which re-exports them. Imports only page-safe files: a .mts import would drag Node code
// into the page check.
import type { KitChild, KitHelpRow, KitToast, KitToaster, ReviewKit } from './review-kit.page.mjs';
import type { NoteKitFn } from './note-kit.page.mjs';
import type { ModelKitFn, ReviewMediaFn, ReviewView, SoundView } from './review-media.page.mjs';

/** The note namer as the page gets it (play.mts autoNameText, sent as source text; review-page.mts pins the two). */
export type AutoNameTextFn = (text: string) => string;
/** An item of a review's data (its `images`), as its kind's data gives it; unknown for data whose type names none. */
type ReviewItemOf<D> = D extends { readonly images: readonly (infer I)[] } ? I : unknown;
/** A note of a review's data (its `notes`), as its kind's data gives it; unknown for data whose type names none. */
type ReviewNoteOf<D> = D extends { readonly notes: readonly (infer N)[] } ? N : unknown;
/** What a send of the page carries besides the token, the review and its kind. */
export type ReviewFields = URLSearchParams | Readonly<Record<string, string>>;
/** A send as `post` answers it: Home's JSON when it says ok, else the words of what went wrong. */
export type ReviewPosted = { readonly ok: boolean; readonly json?: unknown; readonly error?: string };
/**
 * What a kind reads of one open review's state (`S`): `data` is the review as its kind's `data` gave it (a kind is
 * made with the first), `cur` the item shown, `over` once it was sent from here or closed.
 */
export interface ReviewShellState<D = unknown> {
  readonly id: string;
  data: D;
  notes: ReviewNoteOf<D>[];
  cur: number;
  mode: string;
  readonly flipB: boolean;
  sending: boolean;
  saving: number;
  unsent: { readonly why: string } | null;
  over: boolean;
}
/** The shell's elements a kind may draw in or beside. */
export interface ReviewShellElements {
  readonly shell: HTMLDivElement;
  readonly where: HTMLSpanElement;
  readonly pills: HTMLDivElement;
  readonly main: HTMLButtonElement;
  readonly unsent: HTMLDivElement;
  readonly strip: HTMLElement;
  readonly seg: HTMLDivElement;
  readonly withBox: HTMLLabelElement;
  readonly withSel: HTMLSelectElement;
  readonly line: HTMLDivElement;
  readonly img: HTMLImageElement;
  readonly cmp: HTMLDivElement;
  readonly view: HTMLDivElement;
  readonly wait: HTMLDivElement;
  readonly ctl: HTMLDivElement;
  readonly toasts: HTMLDivElement;
  readonly titles: HTMLDivElement;
  readonly kind: HTMLDivElement;
  readonly panel: HTMLDivElement;
  readonly note: HTMLButtonElement;
  readonly help: HTMLDialogElement;
  readonly say: HTMLDivElement;
}
/** The shell's parts a kind's render function is run with (`X`); `D` is the kind's data. */
export interface ReviewShellParts<D = unknown> {
  readonly K: ReviewKit;
  readonly S: ReviewShellState<D>;
  readonly el: ReviewShellElements;
  readonly id: string;
  readonly toast: KitToaster;
  say(text: string): void;
  post(fields: ReviewFields): Promise<ReviewPosted>;
  send(fields: ReviewFields, sent: (json: unknown) => KitToast, unsentSay?: string, receipt?: () => object | null): Promise<boolean>;
  draw(): void;
  show(n: number, at?: object | null): boolean;
  images(): readonly ReviewItemOf<D>[];
  imageAt(n: number): ReviewItemOf<D> | null;
  curImage(): ReviewItemOf<D> | null;
  notesOn(n: number): ReviewNoteOf<D>[];
  caption(im: ReviewItemOf<D>): string;
  imageName(im: ReviewItemOf<D>): string;
  isPicture(im: ReviewItemOf<D> | null): boolean;
  frozen(): boolean;
  off(): string;
  locked(): boolean;
  focusStage(): void;
  addSheet(d: HTMLDialogElement): HTMLDialogElement;
  noteOpen(): boolean;
  /** A lean 3D view of the .glb at `src` (reviewMedia's modelAt): three.js loads when the first is made. */
  modelAt(src: string): ReviewView;
  /** A sound at an address, with its waveform and Play (reviewMedia's soundAt). */
  soundAt(src: string): SoundView;
  /** How many of a model's clips a page offers (reviewMedia's clipMost). */
  clipMost: number;
}
/** What a kind's render function gives the shell: what it asks of the kind on every draw, key and poll; `D` is its data. */
export interface ReviewKindView<D = unknown> {
  mark(n: number): string | null;
  first(): { readonly n: number } | null;
  pills(): readonly (readonly unknown[])[];
  main(): { readonly label: string; readonly filled?: boolean; readonly title?: string; readonly disabled?: boolean } | null;
  act(box: HTMLDivElement, im: ReviewItemOf<D>): void;
  panel(): KitChild;
  key(k: string, ev: KeyboardEvent): boolean;
  readonly keys: readonly KitHelpRow[];
  apply(prev: D, next: D, fresh: readonly ReviewItemOf<D>[]): void;
  hooks(): object;
}
/** The code the page's script carries for the reviews (`P`). */
export interface ReviewScriptParts {
  readonly noteKit: NoteKitFn;
  readonly modelKit: ModelKitFn;
  readonly reviewMedia: ReviewMediaFn;
  readonly autoName: AutoNameTextFn;
  readonly kinds: Readonly<Record<string, (X: ReviewShellParts) => ReviewKindView>>;
}
/** The page the reviews open in (`env`). */
export interface ReviewEnv {
  readonly root: Element;
  readonly token: string;
  readonly nonce: string;
  title(): string;
  mark(): Node | null;
  home(sent?: KitToast): void;
  /** The word of the back link: where the review was opened from (`Home`, else `Workshop`). */
  backLabel?(): string;
  off(): string;
}
/**
 * For checks and tests: the review on show as it is drawn, and its controls without the pointer (what `hooks()` of the
 * reviews gives). The kind on show adds its own (its view's `hooks()`), which are not typed here.
 */
export interface ReviewHooks {
  readonly id: string;
  ready(): boolean;
  /** Show item `n` (its number, or its number as text), at a place in it (a frame, a time); false for no such item. */
  show(n: unknown, at?: object | null): boolean;
  current(): number;
  mode(): string;
  setMode(m: string): void;
  /** The state of the item's view (each kind of item has its own), or null without one. */
  view(): Readonly<Record<string, unknown>> | null;
  key(k: string): boolean;
  select(a: unknown, b?: unknown): boolean;
  note(): Promise<void>;
  lens(): boolean;
  sending(): boolean;
  poll(): Promise<void>;
  readonly [kindHook: string]: unknown;
}
/** What `reviews` returns. */
export interface ReviewsApi {
  open(id: unknown): boolean;
  close(): void;
  isOpen(): boolean;
  refresh(): void;
  hooks(): ReviewHooks | null;
}
/** The reviews of a page: see `reviews`. */
export type ReviewsFn = (K: ReviewKit, P: ReviewScriptParts, env: ReviewEnv) => ReviewsApi;

/**
 * The reviews of a page. `reviews(K, P, env)` returns `{ open(id), close(), isOpen(), refresh(), hooks() }`:
 * `open` shows the review `id` in `env.root` (false at once when the address is no review's; a review the server
 * does not know goes back to Home). `P` is the code the page's script carries: `{ noteKit, modelKit, reviewMedia,
 * autoName, kinds }`; `env` is the page: `{ root, token, title(), mark(), home(toast?), off(), nonce }`.
 */
export declare const reviews: ReviewsFn;
