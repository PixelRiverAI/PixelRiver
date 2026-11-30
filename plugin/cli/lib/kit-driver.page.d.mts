// The window globals of the pages kit-driver.mts drives, for tsconfig.json and tsconfig.page.json: typed for the
// functions kit-driver.mts sends into pages and for the other page code that reads them (hitch's and playtest's).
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

export {};
