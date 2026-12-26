// Types for play-launch.page.mjs, whose text play-launch.mts writes into the page of a tab that waits for Play.

/** Ask Home until the window's address is there, then go to it; say so when Play did not open. `id`: the tab's own. */
export declare const playWait: (id: string) => void;
