// Types for review-pick-view.page.mjs (the pick's view, whose text ships into the page as the pick kind's render).
import type { ReviewKindView, ReviewShellParts } from './review-page.page.mjs';

/**
 * The pick's view. `X` is the shell's parts (./review-page.mts): the review kit `K`, the shell's state `S` (`S.data`
 * is the pick as ./review-pick.mts gives it), its elements `el`, `post`, `draw`, `say`, `frozen`, `addSheet`.
 */
export declare const pickView: (X: ReviewShellParts) => ReviewKindView;
