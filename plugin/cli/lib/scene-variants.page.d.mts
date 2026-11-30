// Types for scene-variants.page.mjs (the scene variants run's page code, whose text ships into the page): what
// pageApply and pageKitCall take and give, and the window global the variants run creates. Imports only page-safe
// files: a .mts import would drag Node code into the page check.
import type { EditorApi } from '../../kit/editor-core.js';

declare global {
  interface Window {
    /** This run's mark on the page (pageDescribe sets it), so a page that loaded again during the variants is noticed. */
    __pixelriverVariantsPage?: string;
  }
}

/**
 * pageApply's type, kept outside its text: the function is passed to page.evaluate. It takes the knob values to set;
 * it gives `lost` when the page has no kit editor (it loaded again), else each setKnob result, the refresh's error that
 * the kit's batch() adds to its result (null without one) and the run's page mark.
 */
type PageApplyFn = (values: Record<string, unknown>) =>
  | { lost: true; results: never[]; page: null; refreshError?: undefined }
  | { lost?: undefined; results: Array<ReturnType<EditorApi['setKnob']>>; refreshError: string | null; page: string | null };
/** Set knobs in one batch (one refresh and paint), then mark the frame for a paint. `lost` when the page loaded again. */
export declare const pageApply: PageApplyFn;

/**
 * pageKitCall's type, kept outside its text: the arrow is passed to page.evaluate. `m` names a method of the playtest
 * kit and `a` its arguments; it gives what the method returned, or a refusal when the kit has no such method.
 */
type PageKitCallFn = (arg: { m: string; a: unknown[] }) => unknown;
/** Call one of the playtest kit's methods with its arguments, or refuse when the kit has no such method. */
export declare const pageKitCall: PageKitCallFn;
