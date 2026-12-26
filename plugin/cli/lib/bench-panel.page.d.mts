// Types for bench-panel.page.mjs (the bench's right panel and its note composer, whose text Home's script carries).
// Imports only page-safe files.
import type { NoteKit } from './note-kit.page.mjs';
import type { NotesPanelFn } from './notes-panel.page.mjs';
import type { WsDecision } from './workshop-logic.page.mjs';
import type { WsContext, WsDockAnswer, WsDockApi, WsLane, WsThing, WsTake } from './workshop.page.mjs';
import type { BenchChip, BenchLogic, BenchNote, BenchRequest, BenchResult, BenchTarget } from './bench.page.mjs';

/** The panel's tabs. */
export type BenchTab = 'notes' | 'details' | 'runs';
/** What the bench gives its panel: the context, its logic, the note kit, its tab, and what the panel asks of it. */
export interface BenchPanelCtx {
  readonly X: WsContext;
  readonly B: BenchLogic;
  readonly note: BenchNote | null;
  tab(): BenchTab;
  setTab(tab: BenchTab): void;
  /** Put a run of the thing on the stage. */
  showRun(run: string): void;
  stage(id: string): void;
  seek(frame: number): void;
  revisit(note: BenchRequest, stage: string): void;
  timing(): void;
  vary(take: WsTake): void;
  /** Show the result placed on its background, leaving a comparison if one is open. */
  preview(): void;
  /** Compare the run on show with this one (null: compare no more). */
  compare(run: string | null): void;
  comparing(): string | null;
  /** Where a note on what the stage shows goes; null where nothing shows. */
  target(): BenchTarget | null;
  /** The picture the stage shows, as a note is drawn on it; null for none. */
  picture(): Promise<{ readonly url: string; readonly w: number; readonly h: number } | null>;
  /** A note was sent. */
  noteSent(): void;
  /** A new run of the thing on show, on the create screen (false where it cannot open). */
  newRun(): boolean;
}
/**
 * What the panel draws: the thing, the run on show, its dock, the requests, whether the agent listens, the chip, the
 * decision, and whether the top bar has the page's filled button (Note is then quiet).
 */
export interface BenchPanelData {
  readonly take: WsTake | null;
  /** What the run's Result shows: the take, and the part it is where it is one of several of one piece of work. */
  readonly on: BenchResult;
  /** The answer the owner is asked for on it, by its review; null where it waits on none. */
  readonly asks: { readonly review: string } | null;
  /** Pending owner pick, numbered from 1. Zero until the owner selects a take. */
  readonly selection: number;
  readonly T: WsThing; readonly lane: WsLane | null; readonly D: WsDockAnswer | null; readonly asked: readonly BenchRequest[];
  readonly listening: boolean; readonly chip: BenchChip | null; readonly dec: WsDecision | null; readonly filled: boolean;
}
export interface BenchPanelApi {
  readonly el: HTMLElement;
  draw(data: BenchPanelData): void;
  focusTab(): void;
  /** The existing file is a reference, not a target for feedback on this run. */
  viewingCurrent(on: boolean): void;
  /** Open the composer on what the stage shows. */
  openNote(): Promise<void>;
  /** The composer's box (the note kit's editor goes in it on the first note). */
  composer(): HTMLElement;
  kit(): NoteKit | null;
  /** Another thing on its way: no counts, a spinner in the pane, until the next draw. */
  loading(): void;
  close(): void;
}
/** The panel as the bench makes it: Home's script gives benchPanel the notes panel first. */
export type BenchPanelFn = (C: BenchPanelCtx) => BenchPanelApi;
/** The bench's panel (see bench-panel.page.mjs), drawn with the shared notes panel's parts. */
export declare const benchPanel: (C: BenchPanelCtx, notesPanel: NotesPanelFn, stepTools: WsDockApi['stepTools']) => BenchPanelApi;
