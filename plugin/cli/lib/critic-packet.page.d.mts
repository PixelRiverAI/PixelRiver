// Types for critic-packet.page.mjs (the critic packet's in-page helpers, whose text ships into the game's page).
// ./critic-packet.mts imports them.

// The packet's marks on the game's page: the start button the capture clicked (so the play check can look for it
// still on screen), the title's own layer, and the button that started before a menu click.
declare global {
  interface Window {
    __pixelriverPacketStart?: Element | null;
    __pixelriverPacketPrev?: Element | null;
    __pixelriverPacketTitleLayer?: { el: Element; buttons: string } | null;
  }
}

/** A visible control the probes found: where to click it and what it says (`selector`: the start marker that matched). */
export type PagePoint = { x: number; y: number; text: string; selector?: string };
export type FindButton = (src: string) => PagePoint | null;
export type FindMarker = (selectors: string[]) => PagePoint | null;
export type CenterTarget = () => { x: number; y: number; target: string; hit: string | null; interactive: string | null };
/** A menu or dialog with buttons over the centre of the canvas (or the page). */
export type PlayOverlay = { element: string; buttons: string[]; over: string };
export type PlayCheck = (record: boolean | void) => { overlay: PlayOverlay | null; startStill: string | null } | null;

export declare const FIND_BUTTON: FindButton;
/** The first visible, unblocked element of the start markers, in marker order, the visible title screen's own first. */
export declare const FIND_MARKER: FindMarker;
/** The centre of the largest canvas (else the page), and what is under that point: a button there is not the game. */
export declare const CENTER_TARGET: CenterTarget;
/**
 * After Start: a visible menu or dialog with buttons over the centre of the canvas (else of the page): a marked one
 * (the starters' `data-screen` screens other than play/hud, a dialog), or the title's own unmarked opaque layer still
 * up with the same buttons; and whether the button that started is still on screen. An unmarked layer that was not the
 * title (a DOM play board, a word or card panel) is play. `record` (on the title, before any start input) notes the
 * title's layer and returns null.
 */
export declare const PLAY_CHECK: PlayCheck;
