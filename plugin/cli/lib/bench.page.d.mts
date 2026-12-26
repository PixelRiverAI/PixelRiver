// Types for bench.page.mjs (the bench: one thing of the Workshop on a whole screen, whose text Home's script carries) and
// its logic. Imports only page-safe files.
import type { ArtViewerFn } from './art-viewer.page.mjs';
import type { ColourKitFn } from './colour-picker.page.mjs';
import type { NoteKitFn } from './note-kit.page.mjs';
import type { WorkshopLogic, WsDecision } from './workshop-logic.page.mjs';
import type { WsBrought, WsCell, WsContext, WsFailed, WsDock, WsDockAnswer, WsLane, WsLaneResult, WsRequestView, WsReviewAnswer, WsTake, WsThing, WsThingAnswer, WsWait } from './workshop.page.mjs';
import type { BenchPanelFn } from './bench-panel.page.mjs';
import type { ReviewView } from './review-media.page.mjs';

/** A stage's mark on the strip: done, at work now, not yet, failed, the owner's pick, skipped. */
export type BenchMark = 'done' | 'now' | 'not' | 'fail' | 'you' | 'skip';
/**
 * A chip's state from the run's records (benchLogic chipState, resultState): a mark's states, and `out` (not part of
 * this run: before its start with nothing brought, after its stop; a Result a stopped run never makes), `brought` (a
 * file brought in at the start stands for it), `agent` (a pick the rule leaves to the agent), `aside` (a result set aside).
 */
export type BenchState = BenchMark | 'out' | 'brought' | 'agent' | 'aside';
/** A chip's state, the mark it is drawn with, its words, what was brought for it, whether the run stopped there, who skipped it. */
export interface BenchChipState { readonly state: BenchState; readonly mark: BenchMark; readonly words: string; readonly brought: WsBrought | null; readonly stop: boolean; readonly skipBy: 'owner' | 'agent' | null }
/**
 * A chip of the strip: a stage of the run (its word as id, its column) or the Result, its title, its state (mark, words,
 * what was brought, whether the run stopped there, who skipped it) and the requests on it.
 */
export interface BenchChip extends BenchChipState { readonly id: string; readonly col: number; readonly title: string; readonly notes: number }
/** A request as the bench reads it: the request view, a note's points and pictures among its fields. */
export type BenchRequest = WsRequestView;
/** Where a note goes: the run, the step and take on show, the stage's title, the run's tag, the thing's name. */
export interface BenchTarget {
  readonly run: string; readonly step: string; readonly take: string | null;
  readonly spriteFrame?: number; readonly modelClip?: string; readonly modelTimeMs?: number;
  /** The viewer's skeleton or weights view on show when the note was made, and the joint selected in it. */
  readonly modelView?: 'skeleton' | 'weights'; readonly modelJoint?: string;
  readonly pose?: { readonly url: string; readonly w: number; readonly h: number };
  readonly stage: string; readonly tag: string; readonly name: string; readonly result: boolean;
}
/** The picture a stage read: its address, measures, words, what was brought for it, and the clean's art measure of it. */
export interface BenchRead { readonly src: string | null; readonly measured: WsTake['measured']; readonly label: string | null; readonly brought: WsBrought | null; readonly art?: WsTake['art']; readonly model?: string | null; readonly clip?: WsTake['clip']; readonly sourceTake?: string | null }
/**
 * What a run's Result shows, read by its stage, the name beside it, its film, its note, Compare and the decision alike:
 * the result (`name`), the step it names and that step's column, its take, how it was answered, its part's name (`item`)
 * where it is one of several parts, what it is called where its run has several results (`title`), and every result the
 * run has made (`all`), it among them.
 */
export interface BenchResult { readonly name: string | null; readonly step: string | null; readonly col: number; readonly take: WsTake | null; readonly state: WsLaneResult['state']; readonly item: string | null; readonly title: string | null; readonly all: readonly WsLaneResult[] }
/** What the bench's buttons read of an approval: the result that waits, its review's words, and the parts it waits with. */
export type BenchApproval = Pick<WsDecision, 'id' | 'kind' | 'open' | 'state' | 'failed'> & {
  readonly wait: Pick<WsWait, 'result' | 'notChecked'> | null;
  readonly data: { readonly review: string; readonly approve?: string; readonly unseen?: string; readonly together?: { readonly parts: readonly { readonly result: string; readonly review: string; readonly stamp: string }[] } | null } | null;
};
/** What the owner is asked for on the result on show: that result, its review and stamp. */
export interface BenchAsked { readonly result: string | null; readonly review: string; readonly stamp: string }
/** What the bench works out with no page (see the comment in bench.page.mjs). */
export interface BenchLogic {
  cellMark(cell: WsCell | null): BenchMark;
  resultMark(lane: WsLane | null): BenchMark;
  chipState(lane: WsLane | null, cell: WsCell | null, picksBy?: string | null): BenchChipState;
  resultState(lane: WsLane | null): BenchChipState;
  resultOn(T: WsThing, lane: WsLane | null, asked?: string | null, chosen?: string | null): BenchResult;
  /** A result's name and what it measured, in order; a size, which is its own name, once. */
  titled(title: string | null, words: string | null): string[];
  resultTake(T: WsThing, lane: WsLane | null): WsTake | null;
  besideTake(T: WsThing, lane: WsLane | null, on: Pick<BenchResult, 'name' | 'item'>): WsTake | null;
  reviewFor(dock: Pick<WsDock, 'reviews' | 'waits'>, lane: WsLane | null, name: string | null): string | null;
  nextAsked(lane: WsLane | null, name: string | null, answered?: string | null): string | null;
  askedOn(dec: BenchApproval | null, on: Pick<BenchResult, 'name'>): BenchAsked | null;
  /** The buttons of an approval that waits: what Set aside is about, and the words on Approve or on the way to what waits; null where none waits. */
  answerOn(dec: BenchApproval | null, on: Pick<BenchResult, 'name' | 'title' | 'all'>, at: { readonly result: boolean; readonly covered?: boolean; readonly unopened?: boolean; readonly tag: string }): { readonly at: BenchAsked | null; readonly approve: string | null; readonly back: string | null } | null;
  lastTake(T: WsThing, lane: WsLane | null): WsTake | null;
  pickOf(lane: WsLane | null): { readonly key: string; readonly holder: string } | null;
  isPicked(p: { readonly key: string; readonly holder: string } | null, t: Pick<WsTake, 'key' | 'holder'> | null): boolean;
  readTake(T: WsThing, lane: WsLane, col: number): BenchRead | null;
  failReason(cell: WsCell | null, read?: Pick<BenchRead, 'art'> | null, asked?: string | null): { readonly head: string; readonly numbers: string | null; readonly words: string | null; readonly code: string | null } | null;
  notesOrder<Q extends Pick<BenchRequest, 'parentRun' | 'run'>>(T: WsThing, run: string | null, list: readonly Q[]): { readonly run: string | null; readonly list: Q[] }[];
  laneOf(T: WsThing | null, run: string | null): WsLane | null;
  openRun(T: WsThing | null): string | null;
  resultCol(T: WsThing): number;
  gameCol(T: WsThing): number;
  madeCell(T: WsThing, lane: WsLane | null, col: number): { readonly cell: WsCell | null; readonly lane: WsLane | null };
  stageOfRequest(T: WsThing, q: Pick<BenchRequest, 'step' | 'stage'>): string | null;
  noteCounts(T: WsThing, run: string | null, asked: readonly Pick<BenchRequest, 'parentRun' | 'state' | 'step' | 'stage'>[]): Record<string, number>;
  strip(T: WsThing, lane: WsLane | null, asked: readonly Pick<BenchRequest, 'parentRun' | 'state' | 'step' | 'stage'>[], picksBy?: string | null): BenchChip[];
  firstStage(T: WsThing, lane: WsLane | null): string;
  waiting(dec: Pick<WsDecision, 'kind' | 'open' | 'state'> | null): 'pick' | 'approval' | null;
  takeWord(t: Pick<WsTake, 'holder' | 'step' | 'output' | 'attempt' | 'index'> | null): string | null;
  noteFields(at: Pick<BenchTarget, 'run' | 'step' | 'take' | 'spriteFrame' | 'modelClip' | 'modelTimeMs' | 'modelView' | 'modelJoint'> & { readonly result?: boolean }, body: { get(name: string): string | null }): Record<string, string>;
  /** What a note on a model is made on: `t` with the take on show and the viewer's pose (freezePose), or `t` without one. */
  modelTarget(t: BenchTarget, take: string | null, pose: ReturnType<NonNullable<ReviewView['freezePose']>>): BenchTarget;
  crispScale(w: number, h: number, room: number): number;
  pickedFrom(T: WsThing, lane: WsLane | null, col: number): { readonly col: number; readonly cell: WsCell; readonly lane: WsLane | null } | null;
  runBrief(q: { readonly inputs?: Readonly<Record<string, string>> | null }): string;
  cardTitle(q: Pick<BenchRequest, 'kind' | 'name' | 'n' | 'note'> & { readonly inputs?: Readonly<Record<string, string>> | null; readonly recipeTitle?: string | null }, kindWord: string): { readonly title: string; readonly chip: string | null };
  artMark(t: Pick<WsTake, 'art'> | null): 'ok' | 'miss' | null;
  viewName(label: string | null | undefined): string | null;
  viewsOf<T extends Pick<WsTake, 'output' | 'holder' | 'step' | 'attempt' | 'label'>>(takes: readonly T[]): { readonly take: T; readonly name: string }[] | null;
  /** The outputs of the files written beside a take's picture, in order. */
  besideFiles<T extends Pick<WsTake, 'output' | 'step' | 'attempt' | 'holder' | 'beside'>>(t: Pick<WsTake, 'output' | 'step' | 'attempt' | 'holder'> | null, takes: readonly T[]): T[];
  besideOf(t: Pick<WsTake, 'output' | 'step' | 'attempt' | 'holder'> | null, takes: readonly Pick<WsTake, 'output' | 'step' | 'attempt' | 'holder' | 'beside'>[]): string[];
  /** A check card's headline: what failed first (its label and value; more failed: "+n"), else how many passed. */
  measHead(rows: readonly { readonly state: string; readonly label: string; readonly value: string }[], missed: boolean, failed?: WsFailed | string | null): { readonly state: 'ok' | 'no' | 'info'; readonly words: string };
  /** The index of the view a stage opens on: a clips stage's first clip strip, else 0. */
  firstView(views: readonly { readonly take: Pick<WsTake, 'label'> }[], title: string | null | undefined): number;
  shownTakes<T extends Pick<WsTake, 'text' | 'src' | 'model' | 'step' | 'attempt' | 'holder' | 'output' | 'beside'> & { readonly clip?: unknown }>(takes: readonly T[]): T[];
  /** A placed picture's close view: its own `inset`, else the `inset` output of its attempt; null for none. */
  insetOf(t: BenchInsetTake | null, takes: readonly BenchInsetTake[]): BenchInset | null;
  /** A painted take's art pixel in its picture's pixels, for a ruler in art pixels; 0 for none. */
  artUnit(t: { readonly art?: WsTake['art']; readonly measured?: { readonly w: number; readonly h: number } | null } | null, size?: { readonly w: number; readonly h: number } | null): number;
  /** The numbers a refusal measured itself, as the failed step's box says them; null for none. */
  measuredNumbers(m: unknown): string | null;
}
/** A place's close view of what it placed: its picture, size, the whole number it was enlarged by and its clip. */
export interface BenchInset { readonly src: string; readonly w: number; readonly h: number; readonly scale: number | null; readonly clip: WsTake['clip'] | null }
/** A take as insetOf reads it. */
export type BenchInsetTake = Pick<WsTake, 'src' | 'step' | 'attempt' | 'holder' | 'output' | 'measured' | 'clip' | 'inset'>;
export type BenchLogicFn = (L: WorkshopLogic) => BenchLogic;
/** The note's constants from Home: the marks' ink and the limits of a note (Play's). */
export interface BenchNoteShell {
  readonly ink: { change: string; keep: string; onKeep: string; edge: string; [kind: string]: string | undefined };
  readonly limits: { text: number; name: number; items: number; penPoints: number };
}
/** Home's note kit for the composer: the kit, the namer of a note from its words, and its constants. */
export interface BenchNote { readonly kit: NoteKitFn; readonly autoName: (text: string) => string; readonly shell: BenchNoteShell | null }
/** What the Workshop gives the bench: the art viewer and colour kit, the logic, the panel, the note kit, Home's title and mark. */
export interface BenchParts {
  readonly artViewer: ArtViewerFn; readonly colourKit: ColourKitFn; readonly logic: BenchLogic; readonly panel: BenchPanelFn;
  readonly note: BenchNote | null;
  readonly host: { readonly title: () => string; readonly mark: () => Node | null };
}
/** The Workshop's answers for the bench: the thing (with its notes), the run on show and its dock, the review its decision is answered by. */
export interface BenchGot {
  readonly thing: WsThingAnswer | null;
  readonly run: string | null;
  readonly dock: WsDockAnswer | null;
  readonly review: WsReviewAnswer | null;
}
/** The bench: draw it for a thing and run, leave it, the run it opens a thing on, whether it shows. */
export interface BenchApi {
  readonly el: HTMLDivElement;
  draw(box: HTMLElement, got: BenchGot | null, params: { readonly id?: string; readonly run?: string }): Promise<void>;
  leave(): void;
  /** Another thing asked for while its data comes: its name (null: not known yet) and a quiet stage at once. */
  waiting(id: string, name: string | null, run: string | null): void;
  openRun(T: WsThing | null): string | null;
  /** The review the bench reads for a run: of the result on show, else what waits first; null for none. */
  reviewOf(dock: WsDock, T: WsThing | null): string | null;
  isOpen(): boolean;
}
export type BenchViewFn = (X: WsContext, P: BenchParts) => BenchApi;
/** The bench's logic (see bench.page.mjs). */
export declare const benchLogic: BenchLogicFn;
/** The bench (see bench.page.mjs). */
export declare const benchView: BenchViewFn;
