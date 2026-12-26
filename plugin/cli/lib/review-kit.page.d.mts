// Types for review-kit.page.mjs (the review kit, whose text ships into the page as review-kit.mts KIT_SCRIPT): the kit
// a page's app gets as its argument (K) and the shapes its helpers take and return. review-kit.mts re-exports them.

/** A child of `h` and `fill`: a node, text (a number is printed), or a list of them, nested; null, undefined, false and '' are skipped. */
export type KitChild = Node | string | number | boolean | null | undefined | readonly KitChild[];
/** An attribute value of `h` and `sv` (each says in its own comment which values it leaves out). */
export type KitAttr = string | number | boolean | null | undefined;
/** The listeners `h` adds (`on`): an event name and its handler. */
export type KitListeners = { readonly [E in keyof HTMLElementEventMap]?: (ev: HTMLElementEventMap[E]) => void };
/** The props of `h`: `class`, `text` (textContent), `on` (listeners), `value`, and attributes. */
export interface KitProps {
  readonly class?: KitAttr;
  readonly text?: KitAttr;
  readonly value?: KitAttr;
  readonly on?: KitListeners | null | false;
  readonly [attr: string]: KitAttr | KitListeners;
}
/** One option of `radioGroup`: `id` is what `onPick` gets, `kids` the button's insides. */
export interface KitRadioOption<T> {
  readonly id: T;
  readonly cls?: string;
  readonly checked?: boolean;
  readonly label?: string | null;
  readonly fk?: string | null;
  readonly kids?: KitChild;
}
/** What `sheetHead` draws. */
export interface KitSheetHead {
  readonly id?: string | null;
  readonly title: unknown;
  readonly sub?: string | null;
  readonly close: (ev: MouseEvent) => void;
  readonly fk?: string | null;
}
/** A row of the keyboard-shortcuts sheet: its keys and what they do. */
export type KitHelpRow = readonly [keys: readonly string[], text: string];
/** localStorage that never throws. */
export interface KitStore {
  get(k: string): unknown;
  /** False when the tab cannot persist this edit. */
  set(k: string, v: unknown): boolean;
}
/** The states of a send that `submitForm` tells the page about. */
export type KitSendState = 'waiting' | 'saving' | 'done' | 'ended' | 'lost' | 'unreachable' | 'unsent';
/** A note `submitForm` gives the page: the state and its SEND_NOTES entry. */
export interface KitSendNote {
  readonly state: KitSendState;
  readonly kind: string;
  readonly icon: string;
  readonly title: string;
  readonly text: string;
  readonly resend?: boolean;
}
/** A picture's place on the stage, in CSS pixels. */
export interface KitBox {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** A toast's button. */
export interface KitToastAction {
  readonly label: KitChild;
  readonly primary?: boolean;
  readonly run: () => void;
}
/** What a toast shows. */
export interface KitToast {
  readonly text: unknown;
  readonly sub?: unknown;
  readonly icon?: string | null;
  readonly actions?: readonly KitToastAction[];
  readonly timeout?: number;
  readonly progress?: number;
}
/** The toast box `toaster` returns. */
export interface KitToaster {
  show(toast: KitToast): HTMLDivElement;
  hide(): void;
  isOpen(): boolean;
}
/** A picture under the lens. */
export interface KitLensPic {
  readonly box: Element;
  readonly w: number;
  readonly h: number;
  readonly src: string;
  readonly label?: string | null;
  readonly alone?: boolean;
  readonly paint?: (svg: SVGSVGElement, scale: number) => void;
}
/** The magnifier lens `lens` returns. */
export interface KitLens {
  open(pics: readonly (KitLensPic | null | undefined)[], x: number, y: number, touch?: boolean): boolean;
  move(x: number, y: number): void;
  close(): void;
  wheel(ev: WheelEvent): boolean;
  isOpen(): boolean;
  hintHidden(): boolean;
}
/** A sound's columns from `waveCols`. */
export interface KitWave {
  cols: Float32Array;
  peak: number;
  duration: number;
}
/** What `paintWave` draws. */
export interface KitWavePaint {
  readonly cols?: ArrayLike<number> | null;
  readonly duration?: number;
  readonly at?: number;
  readonly sel?: readonly [number, number] | null;
  readonly snapshot?: boolean;
}
/** The pictures and captions of `compare`. */
export interface KitCompare {
  readonly a?: string;
  readonly b?: string | null;
  readonly labels?: readonly (string | null | undefined)[];
  readonly at?: number;
  readonly label?: string;
}
/** The compare frame `compare` returns. */
export interface KitCompareFrame {
  readonly frame: HTMLDivElement;
  set(percent: number): void;
  get(): number;
}
/**
 * A view of `router`: false when it has nothing to show for those params (a `:name` part's segment, a last `*name`
 * part's remaining segments joined with `/`) and the path shown.
 */
export type KitRouteView = (params: Readonly<Record<string, string>>, path: string) => unknown;
/** The hash router `router` returns. */
export interface KitRouter {
  start(): void;
  go(path: string): void;
  current(): string | null;
}
/** What `oneTab` returns: `claim()` says this tab is the page's newest; `retired()` once a later tab took over. */
export interface KitOneTab {
  claim(): void;
  retired(): boolean;
}
/** The kit a page's app gets as its argument (K): what `reviewKit` returns. */
export interface ReviewKit {
  clamp(v: number, lo: number, hi: number): number;
  plural(k: number, one: string, many?: string): string;
  isNarrow(): boolean;
  narrowQuery(): MediaQueryList;
  fill<E extends ParentNode>(el: E, ...kids: KitChild[]): E;
  h<T extends keyof HTMLElementTagNameMap>(tag: T, props?: KitProps | null, ...kids: KitChild[]): HTMLElementTagNameMap[T];
  h(tag: string, props?: KitProps | null, ...kids: KitChild[]): HTMLElement;
  sv<T extends keyof SVGElementTagNameMap>(tag: T, attrs?: Readonly<Record<string, KitAttr>> | null): SVGElementTagNameMap[T];
  sv(tag: string, attrs?: Readonly<Record<string, KitAttr>> | null): SVGElement;
  vis(value: unknown, lines?: boolean): DocumentFragment;
  /** What an agent wrote for the owner: headings, lists, bold and code as elements, everything else as text. */
  rich(value: unknown, opts?: { titles?: boolean; cls?: string }): HTMLDivElement;
  ic(name: string, size?: number, cls?: string): SVGSVGElement;
  kbd(k: string): HTMLSpanElement;
  iconBtn(icon: string, label: string, run: (ev: MouseEvent) => void, fk?: string | null, cls?: string): HTMLButtonElement;
  radioGroup<T>(label: string, options: readonly KitRadioOption<T>[], onPick: (id: T) => void, cls?: string): HTMLDivElement;
  cardKids(icon: string, title: unknown, sub?: unknown): HTMLSpanElement[];
  sheetHead(head: KitSheetHead): HTMLDivElement;
  fillHelp(dialog: HTMLDialogElement, rows: readonly (KitHelpRow | null | undefined | false)[]): void;
  modals(list: readonly HTMLDialogElement[]): () => boolean;
  store: KitStore;
  readData(): unknown;
  formFields(form: ParentNode): (name: string, value: unknown) => void;
  submitForm(form: HTMLFormElement, onNote: (note: KitSendNote) => void): void;
  mount(boot: () => void): void;
  isAlive(): boolean;
  spaceIsOurs(t: Element | null): boolean;
  ignoredRepeat(ev: KeyboardEvent, lower: string): boolean;
  releaseAfterClick(selector: string): void;
  fitOne(W: number, H: number, a: number, barH: number): KitBox;
  tile(W: number, H: number, aspects: readonly number[], barH: number, gap: number): KitBox[];
  toaster(box: Element): KitToaster;
  announcer(el: Node): (text: string) => void;
  keepFocus(root: ParentNode, fn: () => void): void;
  lens(stage: Element, key: string): KitLens;
  clock(s: number, dp?: number): string;
  waveCols(buffer: AudioBuffer, n?: number): KitWave;
  paintWave(canvas: HTMLCanvasElement, W: number, H: number, paint?: KitWavePaint): void;
  paintWaveThumb(canvas: HTMLCanvasElement, cols: ArrayLike<number>): void;
  compare(el: ParentNode, pictures?: KitCompare): KitCompareFrame;
  router(routes: Readonly<Record<string, KitRouteView>>, options?: { readonly fallback?: string }): KitRouter;
  inPlaceLinks(): void;
  oneTab(name: string, retire: () => void): KitOneTab;
}
/** The UI kit's icon paths as the kit reads them (ui-kit.mts ICON): a line icon's path or paths, or `{ fill: [...] }` for a solid one. */
export type KitIcons = { readonly [name: string]: string | readonly string[] | { readonly fill: readonly string[] } };
/** The kit's function: given the UI kit's icon paths, it returns the kit. */
export type ReviewKitFn = (icons: KitIcons) => ReviewKit;

/**
 * The kit in the browser: run as `(reviewKit)(ICON)` inside a page's nonce'd script (`ICON`: the UI kit's icon paths),
 * it returns the helpers the page's app builds with. Self-contained: it is sent as source text, so nothing outside this
 * function is in scope when it runs. Every element is made with createElement and textContent (no markup from data).
 */
export declare const reviewKit: ReviewKitFn;
