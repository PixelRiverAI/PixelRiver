// Types for home-page.page.mjs (the Home page's browser app, whose text home-page.mts sends into the page) and the
// window global the app creates. Imports only page-safe files: a .mts import would drag Node code into the page check.
import type { ReviewKit } from './review-kit.page.mjs';
import type { ReviewScriptParts, ReviewsApi, ReviewsFn } from './review-page.page.mjs';

declare global {
  interface Window {
    /**
     * Home's hooks for checks and tests, set when the page's app boots (homeApp): the open review's controls (what
     * the reviews' `hooks()` returns: null on the page itself), a move to another of the page's places, and a poll
     * for news now. Absent until then.
     */
    __pixelriverHome?: Readonly<{ review: () => ReturnType<ReviewsApi['hooks']>; go: (to: string) => void; poll: () => Promise<void> }>;
  }
}

/** The page's app (homeApp): the review kit, the reviews and the parts they build with. */
export type HomeAppFn = (K: ReviewKit, reviews: ReviewsFn, reviewParts: ReviewScriptParts) => void;

/**
 * The page's app, sent as source text and run with the review kit, the reviews (./review-page.mts `reviews`) and the
 * parts they build with. It draws the data block the server wrote, asks `api/home` for news (every 2 s while the tab
 * shows, once a minute while it is hidden) and redraws only the parts whose data changed. Every text goes in with
 * textContent. `#/review/<id>` shows a review in place of the page; `#/` is the page.
 */
export declare const homeApp: HomeAppFn;
