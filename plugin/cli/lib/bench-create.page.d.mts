// Types for bench-create.page.mjs (the bench's create screen: a new run asked for from the bench, whose text Home's
// script carries). Its logic's types are in bench-create-logic.page.d.mts. Imports only page-safe files.
import type { WsSheetField } from './workshop-logic.page.mjs';
import type { BenchLogic } from './bench.page.mjs';
import type { WsBringAnswer, WsContext, WsCostAnswer, WsEntryStep, WsFitsAnswer, WsLibraryAnswer, WsShelfAnswer, WsThingAnswer } from './workshop.page.mjs';
import type { CreateBrought, CreateFrom, CreateLogic } from './bench-create-logic.page.mjs';
import type { NotesPanelFn } from './notes-panel.page.mjs';
import type { WsDockApi } from './workshop.page.mjs';
import type { ArtViewerFn } from './art-viewer.page.mjs';
import type { ColourKitFn } from './colour-picker.page.mjs';

/** What a new run is opened with from elsewhere: its recipe and preset, the inputs filled in, and the run it is asked from. */
export interface CreateSeed {
  /** Empty for a brief with an optional reference, otherwise a specific recipe. */
  readonly recipe: string; readonly reference?: CreateBrought; readonly asset?: string; readonly assetRun?: string;
  readonly preset?: string | null; readonly inputs?: Readonly<Record<string, string>> | null; readonly from?: CreateFrom | null;
}
/**
 * What the Workshop gives the create screen: its logic, the bench's, the shared notes panel, the art viewer and colour
 * kit (a ruler and grid on what it shows), Home's title and mark, a field of the request sheet, the answers it asks for.
 */
export interface CreateParts {
  readonly artGuide?: (excluded: Set<string>, remember: () => void) => Promise<import('./object-workshop.page.mjs').ArtGuide>;
  readonly choices: WsDockApi['choices'];
  readonly logic: CreateLogic; readonly bench: BenchLogic; readonly notes: NotesPanelFn; readonly artViewer: ArtViewerFn; readonly colourKit: ColourKitFn;
  readonly host: { readonly title: () => string; readonly mark: () => Node | null };
  /** A field of the request sheet (the dock's own control and row), filled with `pre`. */
  readonly field: (f: WsSheetField, pre: string, id: string) => HTMLElement;
  readonly shelf: () => Promise<WsShelfAnswer | null>;
  readonly entry: (recipe: string, preset: string | null) => Promise<{ readonly steps: readonly WsEntryStep[] } | null>;
  readonly fits: (query: Readonly<Record<string, string>>) => Promise<WsFitsAnswer | null>;
  readonly library: () => Promise<WsLibraryAnswer | null>;
  readonly thing: (id: string) => Promise<WsThingAnswer | null>;
  readonly bring: (file: string) => Promise<WsBringAnswer>;
  /** What a run of these fields (a `workshop-request` send's) can spend, as Home reckons it. */
  readonly cost: (fields: Readonly<Record<string, string>>) => Promise<WsCostAnswer | null>;
}
/** The create screen: draw it (`params.recipe`: the recipe in the address), open it on a seed, leave it, whether it shows. */
export interface CreateApi {
  readonly el: HTMLElement;
  draw(box: HTMLElement, params: { readonly recipe?: string }): Promise<void>;
  seed(o: CreateSeed): void;
  leave(): void;
  isOpen(): boolean;
}
export type CreateViewFn = (X: WsContext, P: CreateParts) => CreateApi;
/** The create screen (see bench-create.page.mjs). */
export declare const benchCreate: CreateViewFn;
