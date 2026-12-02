// Types for index.js: the game-facing playtest kit API (safe to call in production builds).
import type { PlaytestDefinition } from './playtest-core.js';
import type { EditorDefinition, KnobOptions, KnobSchema, KnobValues } from './editor-core.js';

export type { ActionSpec, BotPrivileges, BotSpec, Clock, HumanizeOptions, ObjectiveSpec, PlaytestApi, PlaytestDefinition, PlaytestState, SoundHook } from './playtest-core.js';
export type {
  BuiltInValueType, ControlContext, ControlSpec, Curve, EditorApi, EditorDefinition, EditorView, EntitiesProvider, EntityBox,
  EntityTypeSpec, Gradient, KnobOptions, KnobSchema, KnobValues, ObjectAction, ObjectMenuItem, ObjectMenuPlace, PanelDoc, PanelItem, PanelSpec, PanelStep, Range, ReadoutSpec,
  SaveSpec, Sink, TransformSpec,
  ValueSpec, ValueTypeSpec, Vector2, Vector3,
} from './editor-core.js';

/** Gameplay randomness in [0, 1): seeded and replayable under the kit, Math.random in production. */
export declare function random(): number;
/** Game time in ms; advances only with game steps (use it for timers and hit-stop). */
export declare function now(): number;
/** Record a game event for scenarios and watch(). No-op in production. */
export declare function emit(name: string, data?: unknown): void;
/** Declare actions, objectives, setup scenarios and hooks. Additive; duplicate ids throw. No-op in production. */
export declare function definePlaytest(def: PlaytestDefinition): void;
/** A bot's input made human (seeded reaction delay in game time, dropped inputs, aim error); returns false for a drop. Production: `fn` itself. */
export declare function humanize<F extends (...args: any[]) => void>(fn: F, opts?: import('./playtest-core.js').HumanizeOptions): (...args: Parameters<F>) => boolean | void;
/**
 * Live-tunable values: read them where they are used (`T.paddle.speed`). Leaves are values or specs
 * ({ value, type?, min?, max?, options?, sinks?, ... }); plain objects are groups. The playtest
 * window's Tune panel edits the returned object in place; in production it is the plain values
 * (with `saved` laid over them), recorded for the shipped editor UI. Re-declaring a `name` (default 'tuning') replaces
 * that set.
 */
export declare function defineKnobs<S extends KnobSchema>(schema: S, opts?: KnobOptions): KnobValues<S>;
/** Drop a knob set (default 'tuning'; a mode the game left); its edits come back if it is declared again. */
export declare function removeKnobs(name?: string): void;
/**
 * True in builds that run the live editor (Vite dev, or a playtest-mode build); a constant false in production, so
 * `if (EDITOR_BUILD) defineEditor({ ... })` drops the declaration objects (panels, controls, hooks) from the bundle.
 */
export declare const EDITOR_BUILD: boolean;
/**
 * Declare live-editor pieces (view, types, entities, readouts, actions, value types, controls, panels, saves, sinks,
 * handlers). Merges by name. A production build records the declaration for the shipped editor UI (only shipped items
 * show there), so wrap development-only declarations in `if (EDITOR_BUILD)` to keep them out of the bundle.
 */
export declare function defineEditor(def: EditorDefinition): void;
/** Drop an editor declaration by name (default 'main'), in production too. */
export declare function removeEditor(name?: string): void;

/**
 * Open an in-game menu: a panel placed in the game (show: 'game' or 'both'), or 'tweaks' (in-game items no menu lists).
 * `at` places a 'pointer' menu. False when there is no such menu in this build.
 */
export declare function openMenu(id: string, place?: { x?: number; y?: number; at?: import('./editor-core.js').MenuAt; focus?: boolean }): boolean;
/** Close an in-game menu, or every one. */
export declare function closeMenu(id?: string): boolean;
export declare function toggleMenu(id: string, place?: { x?: number; y?: number; at?: import('./editor-core.js').MenuAt; focus?: boolean }): boolean;
export declare function isMenuOpen(id?: string): boolean;
/** Edit mode as a game's own bar needs it. */
export interface EditState {
  tools: string[];
  tool: string;
  canUndo: boolean;
  canRedo: boolean;
  palette: Array<{ type: string; label: string; icon?: string; color?: string }>;
  placing: string | null;
  selection: { id: string; label: string; type: string; can: { move: { ok: boolean; why: string }; rotate: { ok: boolean; why: string }; scale: { ok: boolean; why: string } } | null } | null;
}
export interface EditBarContext extends EditState {
  setTool(tool: string): void;
  undo(): void;
  redo(): void;
  place(type: string | null): boolean;
  done(): void;
  theme: import('./editor-core.js').EditorTheme;
  document: Document;
}
/**
 * Edit mode in the game (shared gizmos, palette, undo, object menu). types: what it may edit (default: every type placed
 * in the game; name shipped types for a player-facing builder). False when nothing can be edited here.
 * bar: where the kit's bar sits ({ at: 'auto' (bottom in portrait, top in landscape) | 'top' | 'bottom' }), false for no bar
 * (drive Edit mode from your own UI with the functions below), or { render(el, ctx) } to draw the bar yourself (called
 * again on every change; return a cleanup). The user can drag the kit's bar; its spot is kept in their browser.
 */
export declare function startEditing(opts?: { types?: string[]; tools?: Array<'select' | 'move' | 'rotate' | 'scale'>; onDone?: () => void; safeArea?: { top?: number; bottom?: number }; bar?: false | { at?: 'auto' | 'top' | 'bottom' } | { at?: 'auto' | 'top' | 'bottom'; render: (el: HTMLElement, ctx: EditBarContext) => void | (() => void) } }): boolean;
export declare function editState(): EditState | null;
export declare function setEditTool(tool: 'select' | 'move' | 'rotate' | 'scale'): boolean;
export declare function undoEdit(): boolean;
export declare function redoEdit(): boolean;
/** The palette: the next click places one of this type (null stops). */
export declare function placeType(type: string | null): boolean;
export declare function stopEditing(): boolean;
/** True while a pausing in-game menu or Edit mode holds the game (startLoop games pause by themselves; a game with its own loop checks this). */
export declare function editorPaused(): boolean;
/** Start the shipped editor UI now (once, at startup, in a game that ships menus, settings or a builder): player settings land before the game reads them. */
export declare function shipEditor(): boolean;
/** Set a knob from game code (its own menu). In production a shipped knob is stored for the player. */
export declare function setKnob(id: string, value: unknown): { ok: boolean; error?: string; [key: string]: unknown };
/** Shipped knobs back to what the game shipped for the player (ids, or all), forgetting what was stored. In development without ?player=1: back to how the build loaded them. */
export declare function resetPlayer(ids?: string[]): boolean;
/** Run a save target's player sink: its data() goes to the player's storage (production, or ?player=1). */
export declare function runSave(id: string): Promise<{ ok: boolean; wrote: string[]; error?: string }>;
/** What a player save sink stored, or null. */
export declare function loadPlayer(id: string): Promise<unknown | null>;
export declare function isEditing(): boolean;
/** True while an in-game menu or Edit mode has the keys and the pad: skip the game's own input (read the pad only while false). */
export declare function inputTaken(): boolean;
/** setReady(false) before starting the loop when the game boots asynchronously; setReady(true) when it is ready. */
export declare function setReady(ready: boolean): void;
/** Run the game: update once per fixed step (default 1000/60 ms), render once per animation frame. */
export declare function startLoop(loop: { update: (dtMs: number) => void; render: () => void; fixedDtMs?: number }): void;

/** For engine bindings: the kit clock, or null when the kit is off. */
export declare function kitClock(): import('./playtest-core.js').Clock | null;
/** For engine bindings: advance(dtMs, simTimeMs, frame) gets the step length and the clock after the step. */
export declare function attachBinding(binding: {
  advance: (dtMs: number, simTimeMs: number, frame: number) => void;
  render?: () => void;
  ready?: () => boolean;
  beforeFrame?: () => void;
  fixedDtMs?: number;
}): boolean;
/** For engine bindings: advance the production game clock. */
export declare function addGameTime(dtMs: number): void;
