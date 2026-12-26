// Types for home-page.page.mjs (the Home page's browser app, whose text home-page.mts sends into the page) and the
// window global the app creates. Imports only page-safe files: a .mts import would drag Node code into the page check.
import type { ReviewKit } from './review-kit.page.mjs';
import type { ReviewScriptParts, ReviewsApi, ReviewsFn } from './review-page.page.mjs';
import type { WikiParts, WikiViewApi } from './wiki-view.page.mjs';
import type { WorkshopApi, WorkshopParts } from './workshop.page.mjs';
import type { StudioParts } from './studio.page.mjs';

declare global {
  interface Window {
    /**
     * Home's hooks for checks and tests, set when the page's app boots (homeApp): the open review's controls (what
     * the reviews' `hooks()` returns: null on the page itself), the wiki's (what its viewer's `hooks()` returns), a
     * move to another of the page's places, a poll for news now, and whether a newer Home tab took over. Absent until
     * then.
     */
    __pixelriverHome?: Readonly<{ review: () => ReturnType<ReviewsApi['hooks']>; wiki: () => ReturnType<WikiViewApi['hooks']>; workshop: () => ReturnType<WorkshopApi['hooks']>; go: (to: string) => void; poll: () => Promise<void>; retired: () => boolean }>;
  }
}

/**
 * The theme the address needs, run from the page's head before anything is drawn: the Style Browser's address puts
 * the kit's forced dark theme on the root element; homeApp takes it off once its router shows the address.
 */
export declare const homeFirstTheme: () => void;

/** The page's app (homeApp):the review kit, the reviews and the parts they build with, the wiki viewer's three modules and the Workshop's. */
export type HomeAppFn = (K: ReviewKit, reviews: ReviewsFn, reviewParts: ReviewScriptParts, wikiParts: WikiParts, workshopParts: WorkshopParts, parts: StudioParts) => void;

/**
 * The page's app, sent as source text and run with the review kit, the reviews (./review-page.mts `reviews`), the
 * parts they build with and the wiki viewer's modules (./wiki-view.page.mjs `wikiView`, the shell, which makes the
 * other two: ./wiki-media.page.mjs `wikiMedia`, ./wiki-ask.page.mjs `wikiAsk`). It draws the data block the server
 * wrote, asks `api/home` for news (every 2 s while the tab shows, once a minute while it is hidden) and redraws only the
 * parts whose data changed. Every text goes in with textContent. `#/review/<id>` shows a review in place of the page,
 * `#/wiki/<page>` the wiki (`#/wiki/` its front page, `#/wiki/<folder>/` a folder); `#/` is the page.
 */
export declare const homeApp: HomeAppFn;
