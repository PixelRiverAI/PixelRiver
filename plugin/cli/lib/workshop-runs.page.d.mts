// Types for workshop-runs.page.mjs (the Workshop's runs list and its logic, whose text ships into the page). Imports only
// page-safe files.
import type { WorkshopLogic, WsCost } from './workshop-logic.page.mjs';
import type { WsContext, WsLibrary, WsRequestView, WsRunRow, WsRunsAnswer } from './workshop.page.mjs';

/** A segment of the list, by whose turn it is: the address's `show`. */
export type WsRunsShow = 'all' | 'yours' | 'agent' | 'running' | 'done';
/** The list's filter: a recipe's id (null for every recipe) and a segment. */
export interface WsRunsFilter { readonly recipe: string | null; readonly show: WsRunsShow }
/** A row's state: its segment, mark, tone, at most three words, a detail of a few more, the long form. */
export interface WsRowState { readonly seg: Exclude<WsRunsShow, 'all'>; readonly mark: string; readonly tone: string; readonly words: string; readonly detail: string; readonly long: string }
/** A row's chip: a label (empty for a preset) and its value, the long form. */
export interface WsRowChip { readonly label: string; readonly value: string; readonly long: string }
/** A row of the list: a run's or a request's, as drawn. */
export interface WsListRow {
  readonly key: string; readonly kind: 'run' | 'ask'; readonly at: string | null; readonly day: string;
  /** A run's id (null for a request), its number in its thing, or a request's number. */
  readonly run: string | null; readonly n: number;
  /** The thing it belongs to (a request's: its thing, else the thing of the run it is about); null for a new thing. */
  readonly thing: string | null;
  /** The thing's name (a request's: the name asked, else its recipe's title) and the line under it ("Run 3", "Redo asked"). */
  readonly name: string; readonly line: string;
  readonly recipe: { readonly id: string; readonly title: string } | null;
  readonly chip: WsRowChip | null; readonly state: WsRowState; readonly cost: WsCost;
  /** A run's stages, each as a dot: its word, the dot's kind and the long form. */
  readonly dots: readonly { readonly word: string; readonly dot: string; readonly long: string }[];
  readonly picture: string | null; readonly mesh: boolean;
  /** What kind of file a run makes (null for a request, and before a custom run made one), and the glyph shown without a picture: that kind's, or what a request asks. */
  readonly makes: string | null; readonly icon: string;
  /** Where a press opens it: the run's dock on its thing's page, or the request. */
  readonly href: string;
}
/**
 * A group of the list: a thing with its runs and the requests about it (a row with no thing is one of its own), as its
 * line says it for the rows the filter keeps (`rows`, newest first): its name, recipe, newest time and day, state, the
 * newest row's cost, its picture (else the glyph: what its runs make, else what a request asks), how many runs and requests, how many
 * rows of it the segment hides (`other`), and every row of it the recipe filter keeps (`every`).
 */
export interface WsRunGroup {
  readonly key: string; readonly thing: string | null; readonly name: string;
  readonly recipe: { readonly id: string; readonly title: string } | null;
  readonly at: string | null; readonly day: string; readonly state: WsRowState; readonly cost: WsCost;
  readonly picture: string | null; readonly mesh: boolean; readonly icon: string | null;
  readonly runs: number; readonly asks: number; readonly other: number;
  readonly rows: readonly WsListRow[]; readonly every: readonly WsListRow[];
}
/** The runs list's logic (what workshopRunsLogic returns). */
export interface WsRunsLogic {
  readonly SHOWS: readonly WsRunsShow[];
  readonly SHOW_WORDS: Readonly<Record<WsRunsShow, string>>;
  showOf(v: string | null | undefined): WsRunsShow;
  dayOf(iso: string | null): string;
  dayWords(day: string, now: number): string;
  whenWords(iso: string | null, now: number): string;
  segOfStanding(s: WsRunRow['standing'] | null): Exclude<WsRunsShow, 'all'>;
  runState(row: WsRunRow, now: number): WsRowState;
  askState(q: WsRequestView, listening: boolean): WsRowState;
  runChip(row: WsRunRow): WsRowChip | null;
  askChip(q: WsRequestView): WsRowChip | null;
  dotOf(st: WsRunRow['stages'][number], standing: WsRunRow['standing']): string;
  rowsOf(D: WsRunsAnswer, now: number): WsListRow[];
  counts(rows: readonly WsListRow[]): Record<WsRunsShow, number>;
  recipesOf(rows: readonly WsListRow[]): { id: string; title: string; n: number }[];
  filterRows(rows: readonly WsListRow[], f: { readonly recipe: string | null; readonly show: string | null | undefined }): WsListRow[];
  groupState(rows: readonly WsListRow[]): WsRowState;
  groupsOf(rows: readonly WsListRow[], shown: readonly WsListRow[]): WsRunGroup[];
  byDay<T extends { readonly day: string }>(rows: readonly T[]): { day: string; rows: T[] }[];
  pathOf(f: { readonly recipe: string | null; readonly show: string | null | undefined; readonly view?: string | null }): string;
  tick(D: WsRunsAnswer, now: number): number;
}
export type WsRunsLogicFn = (L: WorkshopLogic) => WsRunsLogic;
/** The runs list drawn: `params` are the place's (`of` the recipe filter, `show` the segment, `view` `all` for the flat list). */
export interface WsRunsApi {
  draw(box: HTMLElement, data: WsRunsAnswer, lib: WsLibrary | null, params: { readonly show?: string; readonly view?: string; readonly assets?: boolean }): void;
}
export type WsRunsFn = (X: WsContext, R: WsRunsLogic) => WsRunsApi;
/** The runs list's logic, as a function whose text alone (and the Workshop's logic) is all the page needs. */
export declare const workshopRunsLogic: WsRunsLogicFn;
/** The runs list (see the comment at the top of workshop-runs.page.mjs). */
export declare const workshopRuns: WsRunsFn;
