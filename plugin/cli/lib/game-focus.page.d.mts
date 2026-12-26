// Types for game-focus.page.mjs (the Play window's focus hold, whose text ships into the game page): what
// installFocusHold takes, and the window global it makes. game-focus.mts re-exports them.

/** The hold in the game page: the window puts it on while the owner writes a note, and takes it off after. */
export interface FocusHold {
  hold(on: boolean): void;
  held(): boolean;
}

declare global {
  interface Window {
    /** The Play window's focus hold (installFocusHold), in every game page the window serves. */
    __pixelriverFocus?: FocusHold;
  }
}

/** What the hold uses of the game page's window: a browser's window, or a stand-in in a test. */
export interface FocusWindow extends EventTarget {
  __pixelriverFocus?: FocusHold;
  readonly document: EventTarget & { hasFocus(): boolean; readonly activeElement: Element | null; readonly body: HTMLElement | null };
  readonly FocusEvent: new (type: string) => Event;
  readonly KeyboardEvent: new (type: string, init: KeyboardEventInit) => Event;
}

/** Put the hold into `win` (the game page's window). */
export declare function installFocusHold(win: FocusWindow): void;
