// Types for playtest.page.mjs (the playtest's page code, whose text ships into the game page) and the window global
// playtest.mts's WEBGPU_INIT_SCRIPT creates. ./playtest.mts re-exports the types.

import type { PlaytestState } from '../../kit/playtest-core.js';

// The counters WEBGPU_INIT_SCRIPT puts on the game's page (critic packet and playtest runs read them).
declare global {
  interface Window {
    __pixelriverGpu?: { requested: number; granted: number; pending: number; probes: number };
  }
}

/**
 * What readHookProbe reads of the game's test surface: `kit` (the playtest kit, version 2), `game` (the game's state,
 * or `{ error }` when it could not be read), and with the kit's state read, its `clock` and `objectives`. The probe
 * checks the kit's version and that its state has a clock, not the state's shape: the clock and objectives are the
 * kit's (playtest-core.d.ts PlaytestState) cloned through JSON, and the game's state is the game's own.
 */
export type HookReading =
  | { kit: true; game: unknown; clock: PlaytestState['clock']; objectives: PlaytestState['objectives'] }
  | { kit: boolean; game: unknown; clock?: undefined; objectives?: undefined };
/** The in-page reader of the test surface (readHook passes it to page.evaluate): null when the page has none. */
export type ReadHookProbe = () => HookReading | null;

/**
 * In the page (readHook): the game's test surface, the playtest kit's window.__playtest (version 2) first, else the
 * version-1 window.__pixelriver test hook, its state cloned through JSON; null when there is neither.
 */
export declare const readHookProbe: ReadHookProbe;

/**
 * A smoke target as findSmokeTarget finds it: the centre of the element (CSS px, inside the viewport), the element
 * (`tag#id.class`), its text (at most 24 characters), how a step uses it, and for a direct layout the step's new name.
 */
export type SmokeTarget = { x: number; y: number; el: string; text: string; how: string; step?: string };

/**
 * In the page: the first visible element of a smoke target (Play, the touch stick, a d-pad right, the action button),
 * or for `direct` the game's largest visible canvas when the page declares a direct touch layout
 * (`<html data-touch-layout="direct">`, the starters' ui/touch.ts: no stick, the game takes touches itself).
 */
export declare function findSmokeTarget(kind: string): SmokeTarget | null;

/**
 * A CSS filter the game's canvas is redrawn through every frame (canvasFiltersProbe): the element (`tag#id.class`), the
 * property and its computed value (at most 80 characters), the share of the canvas the element covers (0-1; 1 for one
 * that holds the canvas, and for a hidden one, which fills the view when it shows), and whether it holds the canvas
 * (its `filter` applies to the canvas itself; an element that does not hold it is named only for its
 * `backdrop-filter`). `hidden`: the element was hidden when the page was asked (a blurred pause or settings screen
 * placed over the whole view), a lesser suspect: it redraws the canvas through its filter whenever it shows.
 */
export type CanvasFilter = { el: string; property: 'backdrop-filter' | 'filter'; value: string; cover: number; holdsCanvas: boolean; hidden?: boolean };

/**
 * In the page (readCanvasFilters, when a capture or a page call timed out): the CSS filters the game's canvas (its
 * largest visible one) is redrawn through every frame. A filter on the canvas or on an element that holds it
 * (`holdsCanvas`), and a backdrop-filter on a visible element over at least a tenth of the canvas (`cover`); never a
 * plain filter on an element over the canvas (it filters only that element's content), nor a value whose every function
 * changes nothing (blur(0px), brightness(1)). A backdrop-filter on a hidden element placed over the whole view
 * (absolute or fixed, inset 0 or 100% wide and high) is named too, as `hidden`. At most 3: backdrop filters first, then
 * filters, then hidden ones, each by the largest cover; none when the page shows no canvas.
 */
export declare function canvasFiltersProbe(): CanvasFilter[];
