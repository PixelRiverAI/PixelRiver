// The types of ./replay-drive.page.mjs: the functions ./replay-drive.mts sends into a game's page to replay an input
// recording through the playtest kit (window.__playtest is the kit's: plugin/kit/playtest-core.d.ts). What they answer
// comes back from the page, so ./replay-drive.mts checks it before it uses it: every answer is unknown here.

export declare const capabilityInPage: () => unknown;
export declare const replayBeginInPage: (arg: { trace: unknown; allowControls: boolean }) => unknown;
export declare const replayTickInPage: (n: number) => unknown;
export declare const replayObservedInPage: (since: number) => unknown;
export declare const replayFinishInPage: () => unknown;
export declare const replayStopInPage: () => unknown;
export declare const replayStateInPage: () => unknown;
