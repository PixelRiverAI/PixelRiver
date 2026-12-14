// Types for workshop-look.page.mjs (the Workshop's closer look, whose text ships into the page). Imports only page-safe
// files.
import type { ArtViewerFn } from './art-viewer.page.mjs';
import type { ColourKitFn } from './colour-picker.page.mjs';
import type { WsContext } from './workshop.page.mjs';
import type { ClipData } from './review-result.page.mjs';

/**
 * One thing the look steps through, by its id and its words: a picture (its size where the data has it), a file shown as
 * text by the number `api/workshop-text` asks it by (`output`: its output's name, the strip's word), or a 3D model.
 */
export type WsLookItem =
  | { readonly id: string; readonly label: string; readonly kind: 'picture'; readonly src: string; readonly w: number | null; readonly h: number | null; readonly clip?: ClipData | null }
  | { readonly id: string; readonly label: string; readonly kind: 'text'; readonly text: number; readonly output: string | null }
  | { readonly id: string; readonly label: string; readonly kind: 'mesh'; readonly model: string };
/** The look: open it on items (on `first`, an item's id), close it, whether it is open. */
export interface WsLookApi {
  open(items: readonly WsLookItem[], first: string | null): void;
  close(): void;
  isOpen(): boolean;
}
export type WsLookFn = (X: WsContext, AV: ArtViewerFn, CK: ColourKitFn) => WsLookApi;
/** The closer look over the page: a picture in the art viewer, a file as text, a model large; a strip steps through them. */
export declare const workshopLook: WsLookFn;
