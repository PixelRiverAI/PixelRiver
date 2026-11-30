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
