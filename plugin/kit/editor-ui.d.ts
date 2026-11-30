// Types for editor-ui.js: the in-game half of the editor (menus over the game, the tweak menu, Edit mode, focus).
// The UI has one look, a dark one: it is drawn over a game and does not follow the browser's light or dark setting.
// A game changes it with defineEditor({ theme }) (EditorTheme), the colour of what destroys (the Delete button, a
// refused value) included.
import type { MenuAt } from './editor-core.js';
import type { EditBarContext, EditState } from './index.js';

/** Where a menu opens: a point for a 'pointer' menu, another spot, and whether it takes the keys (default true). */
export interface MenuPlace {
  x?: number;
  y?: number;
  at?: MenuAt;
  focus?: boolean;
}

export type EditTool = 'select' | 'move' | 'rotate' | 'scale';

export interface GameUi {
  /** The shadow root the UI draws into (for tests). */
  root: ShadowRoot;
  host: HTMLElement;
  /** The in-game menus available now ('tweaks' when loose in-game items exist). */
  menus(): string[];
  open(id: string, place?: MenuPlace): boolean;
  close(id?: string): boolean;
  toggle(id: string, place?: MenuPlace): boolean;
  isOpen(id?: string): boolean;
  /** A menu or Edit mode has the keys and the pad. */
  taken(): boolean;
  /** A pausing menu or Edit mode is holding the game. */
  pausing(): boolean;
  refresh(): void;
  destroy(): void;
  /**
   * Edit mode: the types it may edit (default: every type placed in the game), the tools, the bar, what runs when it
   * ends, and the bands the bar and the menus keep clear of while it lasts (default: the UI's own safeArea).
   */
  startEditing(opts?: { types?: string[]; tools?: EditTool[]; onDone?: () => void; safeArea?: { top?: number; bottom?: number }; bar?: false | { at?: 'auto' | 'top' | 'bottom'; render?: (el: HTMLElement, ctx: EditBarContext) => void | (() => void) } }): boolean;
  stopEditing(): boolean;
  isEditing(): boolean;
  /** Edit mode as a game's own bar needs it, or null when not editing. */
  editState(): EditState | null;
  setEditTool(tool: EditTool): boolean;
  undoEdit(): boolean;
  redoEdit(): boolean;
  /** The palette: the next click places one of this type (null stops). */
  placeType(type: string | null): boolean;
}

export interface GameUiOptions {
  document?: Document;
  production?: boolean;
  /** Run a definePlaytest action (editor actions run through the core). */
  act?: (id: string, params?: Record<string, unknown>) => unknown;
  paused?: () => boolean;
  setPaused?: (on: boolean) => void;
  devKeys?: boolean;
  /** Reset to defaults in a shipped menu's footer: the shipped knob ids it shows. */
  onReset?: (ids: string[]) => void;
  runSave?: (id: string) => unknown;
  /** More lines for the Copy note (entity edits). */
  changesExtra?: () => string;
  /**
   * Bands the game keeps for itself at the top and bottom of the page, in px (default 0): its HUD, a caption. The
   * Edit bar and the menus in a corner stay clear of them.
   */
  safeArea?: { top?: number; bottom?: number };
}

/** globalThis[INPUT_TAKEN_HOOK]() is true while an in-game menu or Edit mode has the input (set while the UI exists). */
export declare const INPUT_TAKEN_HOOK: unique symbol;
/** A text field or another control that wants the keys. */
export declare function isTyping(target: EventTarget | null): boolean;
export declare function createUi(core: unknown, opts?: GameUiOptions): GameUi;
