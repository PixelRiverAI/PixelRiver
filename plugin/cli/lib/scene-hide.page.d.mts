// Types for scene-hide.page.mjs (the hide and measure page code, whose text ships into the page): what pageHide is
// asked and answers, the scene objects it reports, what it keeps in the page (window.__pixelriverHide) and the kit call.
// scene-hide.mts imports these, so the Node side and the page side share them.

/** An object of the page's scene as the page side reports it (`info`). */
export type SceneObj = { id: number; path: string; name: string | null; type: string; visible: boolean; objects: number; draws: boolean; self: boolean; light: boolean; camera: boolean };
/** What the page side is asked (pageHide's argument): the op, and the names, ids or object it works on. */
export type HideAsk = { op: string; names?: string[]; ids?: number[]; path?: number[]; id?: number };
/**
 * What the page side answers (pageHide): whether a three.js scene is drawn (else what the probe observed), and what the
 * op gives: the scene's name and counts (info), an object's children (children), what it hid and the names it did not
 * find (hide), or an error.
 */
export type HideReply = {
  three: boolean; observed?: { scenes: number; renderers: number } | null; error?: string; scene?: unknown; children?: SceneObj[];
  hidden?: SceneObj[]; missing?: string[]; objects?: number; top?: number; revision?: unknown;
};
/** pageHide's type, kept outside its text: the function is stringified into the page. */
type PageHideFn = (a: HideAsk) => HideReply;
declare global {
  interface Window {
    /** What pageHide keeps in the page: the objects it hid (op show shows them again), and the id it gave each object. */
    __pixelriverHide?: { hidden: Array<{ visible: unknown }>; ids: Map<unknown, number>; next: number };
  }
}
/**
 * The page side, self-contained (stringified into the page): find the scene the game draws (the probe's last drawn
 * scene, else the drawn scene with the most objects), resolve names and paths, hide and show, list children.
 */
export declare const pageHide: PageHideFn;

/**
 * pageKitCall's type, kept outside its text: the kit method to call (the shooter calls snapshot and restore) and its
 * arguments; what that method returns, or the refusal of a kit without it (the game page's answer: unknown, as
 * scene-variants' copy of the same probe says).
 */
type PageKitCallFn = (call: { m: 'snapshot' | 'restore'; a: unknown[] }) => unknown;
/** In the page: call a method of the playtest kit with its arguments, or say the kit has no such method. */
export declare const pageKitCall: PageKitCallFn;
