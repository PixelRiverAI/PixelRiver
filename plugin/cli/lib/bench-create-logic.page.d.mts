// Types for bench-create-logic.page.mjs (the create screen's logic, whose text Home's script carries). Imports only
// page-safe files.
import type { WorkshopLogic, WsSheetField, WsSheetModel } from './workshop-logic.page.mjs';
import type { WsEntryAsk, WsEntryStep, WsFitsAnswer, WsGoes, WsKeptOption, WsShelfPreset, WsShelfRecipe, WsShelfStage, WsShelfStep } from './workshop.page.mjs';

/** A file brought for a run: a brought file's id or a take's word, its picture, its facts in words, a picture or a mesh, a name. */
export interface CreateBrought { readonly word: string; readonly src: string | null; readonly words: string; readonly kind: 'image' | 'mesh' | 'audio' | 'file'; readonly name: string }
/** The look to match: a Library thing (its id), its name and picture. */
export interface CreateLike { readonly word: string; readonly name: string; readonly src: string | null }
/** A new run asked from a thing's run: the fields that run's New run sends, its name, its kept options, where it goes, the thing, its tag. */
export interface CreateFrom {
  readonly fields: Readonly<Record<string, string>>; readonly name: string; readonly kept: readonly WsKeptOption[]; readonly goes: readonly WsGoes[];
  readonly thing: string; readonly tag: string;
}
/**
 * A draft of a new run, kept in the page's store so it survives a reload: the recipe and preset, the stage it starts at
 * (null: the first), the stages it skips and the one it stops at (null: the end), the recipe inputs typed, its name and note, what is brought for each input of the stage it starts
 * at, the references, the look to match, the run it was asked from and the options of that run dropped.
 */
export interface CreateDraft {
  readonly recipe: string | null; readonly preset: string | null; readonly start: string | null; readonly skip: readonly string[]; readonly stop: string | null;
  readonly inputs: Readonly<Record<string, string>>; readonly name: string; readonly note: string;
  readonly bring: Readonly<Record<string, CreateBrought>>; readonly refs: readonly CreateBrought[]; readonly like: CreateLike | null;
  readonly from: CreateFrom | null; readonly dropped: readonly string[];
  /** How many takes it asks of the step that makes them (null: the recipe's number). */
  readonly takes: number | null;
}
/** The step a run's takes are asked of, and the recipe's number of them (the most it may ask). */
export interface CreateTakes { readonly step: string; readonly most: number }
/**
 * A stage of the recipe as the strip offers it: its word and title, the step a run starting there starts at, whether it
 * can (`why` not), what it asks; its steps, whether a run can skip it (`skipWhy` not) and stop at it.
 */
export interface CreateStage {
  readonly stage: string; readonly title: string; readonly step: string; readonly canStart: boolean; readonly why: string | null; readonly asks: readonly WsEntryAsk[];
  readonly steps: string[]; canSkip: boolean; skipWhy: string | null; canStop: boolean;
  /** A pick the run makes without asking (its source makes one take as the way runs it). */
  alone: boolean;
}
/** The drafts kept: one per recipe, and the recipe last open. */
export interface CreateBook { readonly last: string | null; readonly drafts: Readonly<Record<string, CreateDraft>> }
/** A fit's badge: placed as it is (ok), resized (warn), refused (miss), not known yet (wait); its words and the clean's own line. */
export interface CreateFitFace { readonly tone: 'wait' | 'ok' | 'warn' | 'miss'; readonly words: string; readonly long: string | null }
/** A choice a stage's menu on the create strip offers. */
export type CreateChoiceId = 'start' | 'skip' | 'stop';
/** A choice of a stage's menu: which, whether it can be made (`why` not), whether it is the one made there (made again, undone). */
export interface CreateChoice { readonly id: CreateChoiceId; readonly can: boolean; readonly why: string | null; readonly on: boolean }
/** Where a draft starts, what it skips and where it stops. */
export type CreatePlanDraft = Pick<CreateDraft, 'start' | 'skip' | 'stop'>;
/** The start, the stop and the skips as they agree: the start's index, the stop's (-1: none), the skipped stages' words. */
export interface CreatePlan { readonly at: number; readonly stop: number; readonly skip: readonly string[] }
/**
 * A chip of the create strip: its stage, title, whether it can start (why not), before the start, the start, skipped, the
 * stop, after the stop, its menu's choices.
 */
export interface CreateChip {
  readonly id: string; readonly title: string; readonly can: boolean; readonly why: string | null; readonly before: boolean; readonly start: boolean;
  readonly skipped: boolean; readonly stop: boolean; readonly after: boolean; readonly choices: readonly CreateChoice[];
}
/** A stage a run leaves out: its word and title. */
export interface CreateOut { readonly stage: string; readonly title: string }
/** What a run leaves out: the stages it skips, the one it stops at, the checks it skips (titles). */
export interface CreateLeftOut { readonly skips: readonly CreateOut[]; readonly stop: CreateOut | null; readonly unchecked: readonly string[] }
/** What a brought file's fit is: not asked yet, asked, or the answer. */
export type CreateFit = WsFitsAnswer | 'pending' | null;
/** What will be made, as the stage draws its frame: pixels at a size, a model on the ground at a height (a guess until one is typed), or a plain box. */
export type CreateFrame = { readonly kind: 'pixels'; readonly w: number; readonly h: number; readonly guess?: boolean } | { readonly kind: 'ground'; readonly height: number; readonly unit: string; readonly guess?: boolean } | { readonly kind: 'box' };
/** Whether Make can send, and the words of why not. */
export interface CreateMake { readonly on: boolean; readonly why: string | null }
/** What the create screen works out with no page (see the comment in bench-create.page.mjs). */
export interface CreateLogic {
  readonly MOST_REFS: number;
  readDraft(raw: unknown): CreateDraft;
  freshDraft(recipe: string | null, preset: string | null): CreateDraft;
  readBook(raw: unknown): CreateBook;
  draftIn(book: CreateBook, recipe: string | null): CreateDraft;
  keepIn(book: CreateBook, d: CreateDraft): CreateBook;
  dropFrom(book: CreateBook, recipe: string): CreateBook;
  ruledPick(stages: readonly CreateStage[], oneTaken: string | null): string | null;
  wayMatters(stages: readonly CreateStage[], draft: CreatePlanDraft, presets: readonly { readonly stages: readonly { readonly steps: readonly (Pick<WsShelfStep, 'id' | 'kind' | 'type' | 'service' | 'off'> & { readonly options: readonly unknown[] })[] }[] }[]): boolean;
  sizeRead(text: string): { readonly w: number; readonly h: number } | null;
  sizeProblem(inputs: readonly unknown[], values: Readonly<Record<string, string>>): { readonly field: string; readonly words: string } | null;
  fitFace(f: CreateFit, sized?: boolean): CreateFitFace;
  pairScale(a: { readonly w: number; readonly h: number }, b: { readonly w: number; readonly h: number }, roomW: number, roomH: number, gap: number): number;
  artSide(own: { readonly w: number; readonly h: number }, cell: number | null | undefined): { readonly w: number; readonly h: number; readonly art: boolean };
  nameShown(name: string, brief: string): string;
  stagesOf(steps: readonly WsEntryStep[], titles: Readonly<Record<string, string>> | null | undefined): CreateStage[];
  startStage(stages: readonly CreateStage[], start: string | null): CreateStage | null;
  plan(stages: readonly CreateStage[], draft: CreatePlanDraft): CreatePlan;
  arrange(stages: readonly CreateStage[], draft: CreatePlanDraft, stage: string, k: CreateChoiceId): { readonly start: string | null; readonly skip: readonly string[]; readonly stop: string | null };
  chips(stages: readonly CreateStage[], draft: CreatePlanDraft): CreateChip[];
  leftOut(stages: readonly CreateStage[], draft: CreatePlanDraft): CreateLeftOut;
  fitKey(stage: string, input: string, word: string, inputs: Readonly<Record<string, string>>): string;
  makeState(stage: CreateStage | null, draft: CreateDraft, fits: Readonly<Record<string, CreateFit>>, inputs?: readonly unknown[]): CreateMake;
  forMethod(draft: CreateDraft, preset: Pick<WsShelfPreset, 'name' | 'excludedOptions'> | null, saved?: Readonly<Record<string, string>>): CreateDraft;
  requestFields(draft: CreateDraft, stages: readonly CreateStage[], takes?: CreateTakes | null): Record<string, string>;
  frameOf(inputs: readonly unknown[], values: Readonly<Record<string, string>>): CreateFrame;
  stageFields(model: WsSheetModel): WsSheetField[];
  contextCount(draft: CreateDraft, stages: readonly CreateStage[]): number;
  glyphOf(r: Pick<WsShelfRecipe, 'id'>): string;
  wayWords(p: { readonly summary: string | null }): string | null;
  wayFace(p: { readonly summary: string | null; readonly title: string | null }): { readonly name: string | null; readonly line: string | null };
  takesAt(shelfStages: readonly WsShelfStage[], stage: string): CreateTakes | null;
  pickStage(shelfStages: readonly WsShelfStage[]): string | null;
}
export type CreateLogicFn = (L: WorkshopLogic) => CreateLogic;
/** The create screen's logic (see bench-create-logic.page.mjs). */
export declare const createLogic: CreateLogicFn;
