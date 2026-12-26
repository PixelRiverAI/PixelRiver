// The window globals of the pages kit-driver.mts drives, for tsconfig.json and tsconfig.page.json: typed for the
// functions kit-driver.mts sends into pages and for the other page code that reads them (hitch's and playtest's); and
// the types of kit-driver.page.mjs, the page code kit-driver.mts ships from its text there.
// window.__playtest is the kit's (plugin/kit/playtest-core.d.ts).

declare global {
  interface Window {
    /**
     * The version-1 window.__pixelriver test hook (the Babylon Lite starter's) a kit run names when it finds only that.
     * The game's page sets it (src/core/testhook.ts: version 1 and state()), so its members are checked where they are read.
     */
    __pixelriver?: { version?: unknown; state?: unknown };
    /** setTabVisibility's mark: the tab is hidden. */
    __pixelriverTabHidden?: boolean;
    /** installHmrFreeze's switches (Symbol.for('pixelriver.hmrFreeze'), Symbol.for('pixelriver.hmrArmed')). */
    [key: symbol]: unknown;
  }
}

/**
 * The page's timer callbacks report what they throw as the page's uncaught error (reportError) under Playwright's page
 * clock, which would keep it from the page (kit-driver.page.mjs). Sent as kit-driver.mts TIMER_ERRORS_SCRIPT.
 */
export function reportTimerErrors(w: Window): void;

/**
 * What says the game is still loading (its own state, or a visible loading element over the middle or a quarter of the
 * view), or null (kit-driver.page.mjs). kit-driver.mts waitOutLoader sends it with LOADING_SELECTOR.
 */
export function loaderShows(sel: string): string | null;
