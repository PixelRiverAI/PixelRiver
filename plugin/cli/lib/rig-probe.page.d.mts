// Types for rig-probe.page.mjs (the rig check's page code, whose text ships into the page): what rigCloseupProbe takes
// and gives, and the animation watch animWatchInstall keeps. window.__pixelriverThree, which rigCloseupProbe reads, is
// declared by three-probe.page.d.mts (the three probe creates it).
import type { RigCloseupShot } from './three-probe.page.mjs';

/** In the page: the three probe's close-up of rig `id`, framed to fill `fill` of the frame height. */
export declare const rigCloseupProbe: (args: readonly [id: string, fill: number]) => RigCloseupShot;

/**
 * What the animation watch keeps: the character's id, how often it read the playtest state and found the character,
 * for each clip the states that played it (and how often), the last report, and errors of its own.
 */
export interface AnimWatch {
  id: string;
  reads: number;
  seen: number;
  pairs: Record<string, Record<string, number>>;
  last: { state: string; clip: string; ended: boolean } | null;
  errors: string[];
}
/** What the watch reads of the window: the playtest kit, the devtools hook three dispatches on, and its own record. */
export interface AnimWatchWindow {
  __pixelriverAnimWatch?: AnimWatch;
  __playtest?: unknown;
  __THREE_DEVTOOLS__?: unknown;
  EventTarget: typeof EventTarget;
}
declare global {
  interface Window {
    /** The animation watch of `rig check --anim` (animWatchInstall); a page without it has none. */
    __pixelriverAnimWatch?: AnimWatch;
  }
}

/**
 * In the page: what `rig check --anim` reads at its end, the playtest state's game.anim[id] (null when the game reports
 * none; as the game wrote it, unchecked), the errors the kit caught from the game's steps, and the animation watch's
 * record.
 */
export declare const animEndProbe: (id: string) => { anim: unknown; errors: string[]; watch: AnimWatch | null };
/** animWatchInstall's type, kept outside its text: the function is installed as an init script. */
export type AnimWatchInstallFn = (win: AnimWatchWindow, id: string) => void;
/**
 * In the page, before any game script (after the three probe): watch the character `id` the game drives with the kit's
 * animation runtime. After each mixer update (once a frame), it reads the playtest state's game.anim[id] and counts
 * which state played which clip, keeping the last report, in window.__pixelriverAnimWatch.
 */
export declare const animWatchInstall: AnimWatchInstallFn;
