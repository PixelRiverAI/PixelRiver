// Types for game-frame.page.mjs (the Play window's frame keeper, whose text ships into the game page): what
// installFrameKeep takes. game-frame.mts re-exports it.

/** The getContext the keeper puts in place, marked so a second install leaves it. */
export type KeptGetContext = ((type: string, attributes?: unknown, ...rest: unknown[]) => unknown) & { __pixelriverKeep?: true };

/** What the keeper uses of the game page's window: a browser's window, or a stand-in in a test. */
export interface FrameWindow {
  readonly HTMLCanvasElement?: { readonly prototype: { getContext: KeptGetContext } };
}

/** Make every WebGL context of `win` (the game page's window) keep its drawing buffer. */
export declare function installFrameKeep(win: FrameWindow): void;
