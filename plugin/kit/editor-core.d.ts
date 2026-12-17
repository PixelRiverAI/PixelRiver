// Types for editor-core.js: the live editor's declarations (game side) and window.__playtest.editor.

// --- values --------------------------------------------------------------------------------------

export type BuiltInValueType =
  | 'number' | 'int' | 'boolean' | 'color' | 'text' | 'select' | 'vector2' | 'vector3'
  | 'range' | 'angle' | 'curve' | 'gradient' | 'asset';

export interface Vector2 { x: number; y: number }
export interface Vector3 { x: number; y: number; z: number }
/** [low, high] */
export type Range = [number, number];
/** cubic-bezier [x1, y1, x2, y2] (x clamped to 0..1) */
export type Curve = [number, number, number, number];
export type Gradient = Array<{ at: number; color: string }>;

/**
 * Where a change lands. An item may list several.
 * - file: the playtest window writes JSON to that project file (relative, inside a folder, .json) and tells the agent;
 * - agent: a note to the agent with the changes (from, to, where it lives in code);
 * - event: the game's defineEditor({ handlers })[name](payload) runs, then `editor_commit` is emitted;
 * - copy: the JSON goes to the clipboard;
 * - player: the player's own storage (a shipped save target, e.g. an arena a player built): production, or ?player=1.
 */
export type Sink =
  | { to: 'file'; path: string }
  | { to: 'agent'; note?: string }
  | { to: 'event'; name: string }
  | { to: 'copy' }
  | { to: 'player' };

/**
 * Where an item can be controlled. 'panel' (the default): the window's side panel. 'game': on top of the game.
 * 'both'. 'hidden': nowhere (the agent, scripts and saves still read and set it). Or per surface: true, false or
 * 'fallback' (only when the other surface is not available): { panel: true, game: 'fallback' } is "the side panel
 * when the window is there, else in the game".
 */
export type Show = 'panel' | 'game' | 'both' | 'hidden' | { panel?: boolean | 'fallback'; game?: boolean | 'fallback' };

/** Placement keys shared by knobs, groups ($-prefixed), sets, actions, readouts, panels and entity types. */
export interface Placement {
  show?: Show;
  /** Also in production builds (in the game only there: no window exists). Default false. */
  ship?: boolean;
  /** A live condition: the item is absent while it returns false (re-checked after every change and every 250 ms). */
  when?: () => boolean;
}

/** Where an item is right now. */
export interface Placed {
  show: { panel: boolean | 'fallback'; game: boolean | 'fallback' };
  ship: boolean;
  active: boolean;
  placed: { panel: boolean; game: boolean };
}

export interface ValueSpec<V = unknown> extends Placement {
  value: V;
  /** Built-in or a custom value type name. Inferred when left out (number, boolean, #hex colour, text, options → select, [a,b] → range, 4 numbers → curve, stops → gradient, {x,y} / {x,y,z} → vectors). */
  type?: BuiltInValueType | (string & {});
  label?: string;
  hint?: string;
  /** Hard limits (clamped), also the slider's ends. */
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  /** select: an array of values, [{ label, value }], or a { label: value } map. */
  options?: unknown[] | Record<string, unknown>;
  /** asset: which files the picker offers. */
  kind?: 'texture' | 'audio' | 'model' | 'any';
  /** Draw this value with a custom control (defineEditor({ controls })). */
  control?: string;
  /** text: a multi-line box. */
  multiline?: boolean;
  readOnly?: boolean;
  /** Where the default lives in code ("src/tuning.ts:12"), for the agent applying a change. */
  source?: string;
  /**
   * Does a change show while the game is paused (Edit mode pauses)? Default: true with onChange or a refresh hook.
   * false: the game applies it as it runs (the window marks it while paused and offers Step); say when in `hint`.
   */
  whilePaused?: boolean;
  sinks?: Sink[];
  /** Knobs only: runs after the window changes the value. */
  onChange?: (value: V, prev: V) => void;
}

type Widen<V> = V extends number ? number : V extends boolean ? boolean : V extends string ? string : V;

/** A knob leaf (a bare value or a spec) or a group of them. Groups may carry $label, $hint, $sinks, $collapsed, $whilePaused, $show, $ship and $when. */
export type KnobSchema = {
  [key: string]: number | boolean | string | unknown[] | ValueSpec<any> | KnobSchema | Sink[] | (() => boolean) | undefined;
  $label?: string;
  $hint?: string;
  $sinks?: Sink[];
  $collapsed?: boolean;
  $whilePaused?: boolean;
  $show?: Show;
  $ship?: boolean;
  $when?: () => boolean;
};

/** The live values object defineKnobs returns: the schema with every leaf replaced by its value. */
export type KnobValues<S> = {
  [K in keyof S as K extends `$${string}` ? never : K]: S[K] extends { value: infer V }
    ? Widen<V>
    : S[K] extends unknown[]
      ? S[K]
      : S[K] extends Record<string, unknown>
        ? KnobValues<S[K]>
        : Widen<S[K]>;
};

export interface KnobOptions extends Placement {
  /** The set's name (default 'tuning'); knobs are addressed as "name.path". Re-declaring a name replaces the set. */
  name?: string;
  label?: string;
  hint?: string;
  /** Default sinks for the set's knobs. */
  sinks?: Sink[];
  source?: string;
  /** What a file sink wrote ({ [set name]: values }): laid over the defaults, in production too. */
  saved?: Record<string, unknown>;
  /** whilePaused for every knob of the set that does not say. */
  whilePaused?: boolean;
  /** The live object to fill (the shipping runtime adopts the one a production build already returned). */
  values?: Record<string, unknown>;
}

// --- editor declarations -------------------------------------------------------------------------

export interface ThreeLikeCamera {
  projectionMatrix: { elements: ArrayLike<number> };
  matrixWorldInverse: { elements: ArrayLike<number> };
}

/** Maps the gameplay plane (world units) to the game page's viewport pixels. */
export type EditorView =
  /** A 2D canvas showing `world` in its box (y down unless yUp): 'contain' keeps the world's shape, centred (default); 'stretch' fills the box. */
  | { kind: '2d'; world: { width: number; height: number; x?: number; y?: number }; yUp?: boolean; fit?: 'contain' | 'stretch'; canvas?: HTMLCanvasElement | string | (() => HTMLCanvasElement) }
  /**
   * 3D graphics, 2D gameplay on a plane seen through a camera. World x/y map to the plane's axes:
   * 'xz' (default): x → X, y → Z, at height `offset`; 'xy': x → X, y → Y, at depth `offset`.
   * `origin` and `axes` override the mapping (e.g. axes.y [0, 0, -1] to flip).
   */
  | { kind: '3d-plane'; camera: () => ThreeLikeCamera; plane?: 'xz' | 'xy'; offset?: number; origin?: [number, number, number]; axes?: { x?: [number, number, number]; y?: [number, number, number] }; canvas?: HTMLCanvasElement | string | (() => HTMLCanvasElement) }
  | { kind: 'custom'; toScreen: (world: Vector2) => Vector2 | null; toWorld: (screen: Vector2) => Vector2 | null; canvas?: HTMLCanvasElement | string | (() => HTMLCanvasElement) };

/** An entity as list() reports it: centre, size and rotation (radians, from +x toward +y) in world units. */
export interface EntityBox {
  id: string | number;
  type: string;
  label?: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
  rotation?: number;
  /** Selectable and inspectable, without handles. */
  locked?: boolean;
}

/** The hooks below get an entity's id exactly as list() returned it (a number stays a number). */
export interface EntitiesProvider {
  list(): EntityBox[];
  /** The entity's prop values (nested like the type's props schema). */
  get?(id: string | number): Record<string, unknown> | undefined;
  /** Apply a change: any of x, y, w, h, rotation, plus changed props (nested). */
  set?(id: string | number, patch: { x?: number; y?: number; w?: number; h?: number; rotation?: number; [prop: string]: unknown }): void;
  /** Fallbacks for types without their own create/remove/duplicate. create returns the new id. */
  create?(type: string, at: Vector2): string | number;
  remove?(id: string | number): void;
  duplicate?(id: string | number): string | number;
  /** Custom hit test at a world point (default: topmost rotated box or ellipse); `tolerance` is a few pixels in world units. */
  pick?(at: Vector2, opts: { tolerance: number; all: boolean }): string | number | readonly (string | number)[] | null | undefined;
}

export interface TransformSpec {
  /** true, or lock to one axis. */
  move?: boolean | 'x' | 'y';
  rotate?: boolean;
  /** true, one axis, or 'uniform' (corners only, proportions kept: circles, icons). */
  resize?: boolean | 'x' | 'y' | 'uniform';
  /** The move grid's step in world units while one of this type is selected (unless the user picks one in the Edit bar). */
  snap?: number;
  /** The turn step in degrees while one of this type is selected (unless the user picks one). */
  rotateSnap?: number;
  minSize?: number;
  maxSize?: number;
  /** The lowest and highest turn, in degrees. */
  rotateRange?: [number, number];
  /** Keep centres inside this box. */
  bounds?: { x0: number; y0: number; x1: number; y1: number };
}

/** Where an object's menu shows: over the game, in the window's side panel, both, or by the size of the game view. */
export type ObjectMenuPlace = 'auto' | 'game' | 'panel' | 'both';

/** Something to do to one object of a type. */
export interface ObjectAction {
  /** Unique within the type (letters, digits, - and _). Names the item in change notes and in runItem(). */
  id: string;
  /** A verb the owner would say: "Ripen", "Shake". */
  label: string;
  /** One short sentence: what it does. Shown under the label, or as the tooltip. */
  hint?: string;
  /** A heading for the items that share it. */
  group?: string;
  /** It destroys or cannot be taken back: drawn in the danger colour, last in its group, never on the quick bar. */
  danger?: boolean;
  /** Asked for before it runs: { name: "what to type" }, as an action's params. */
  params?: Record<string, string>;
  /**
   * Possible right now for this object? true; or false; or the reason as a short sentence ("Not yet: no apple on it is
   * ripe."), shown on the disabled item. Default: always possible. The id is as entities.list() returned it.
   */
  legal?: (id: string | number) => boolean | string;
  /** false: what it does shows only while the game runs (Edit mode pauses it). The menu says so. Default true. */
  whilePaused?: boolean;
  /** Do it. Change what entities.list() and get() report: the editor records what changed on the object. */
  apply: (id: string | number, params: Record<string, unknown>) => void;
}

/** One row of a type's object menu: an action, or one of the type's props to set right there. */
export type ObjectMenuItem = ObjectAction | { prop: string; label?: string };

/** A row of a type's object menu as describe() reports it: an action without its functions, or a value row. */
export type ObjectMenuItemInfo =
  | { id: string; label: string; hint?: string; group?: string; danger?: true; params?: Record<string, string>; whilePaused?: false }
  | { prop: string; label?: string };

export interface EntityTypeSpec extends Placement {
  label?: string;
  hint?: string;
  /** Outline and palette colour, #rrggbb. */
  color?: string;
  /** One emoji or a short glyph for the palette. */
  icon?: string;
  /** The inspector: same specs as knobs (no onChange; changes go through entities.set). */
  props?: KnobSchema;
  /** Handles in the gameplay plane; true = move, rotate and resize. */
  transform?: boolean | TransformSpec;
  /** The outline and hit test: a box (default) or the ellipse inside it. */
  shape?: 'box' | 'circle';
  /** false: this type never can (when entities.create/remove/duplicate exist for the others). The id is as list() returned it. */
  create?: ((at: Vector2) => string | number) | false;
  remove?: ((id: string | number) => void) | false;
  duplicate?: ((id: string | number) => string | number) | false;
  /** The save target that holds this type (e.g. 'level'): its data() goes to its sinks. */
  save?: string;
  /** Without a save target: sinks for changes to entities of this type. */
  sinks?: Sink[];
  /** Show in the create palette (default: when it can be created). */
  palette?: boolean;
  /** A panel shown in this type's object menu (a click on one of them in Edit mode) in place of its props, under its items. */
  menu?: string;
  /** The object menu's own rows for this type, in order: declared when the type is built. At most six actions. */
  items?: ObjectMenuItem[];
}

export interface ReadoutSpec extends Placement {
  get: () => number | string | boolean | null | object;
  label?: string;
  unit?: string;
  /** Draw a sparkline of recent values. */
  graph?: boolean;
  min?: number;
  max?: number;
  hint?: string;
}

export interface ControlContext<V = any> {
  value: V;
  /** Commit a new value (it goes through the value's type and the window's undo). */
  set: (value: V) => void;
  spec: SpecInfo;
  /** The window's colours and fonts; in the game, the in-game theme's too (accentText, radius, scale). */
  theme: { fg: string; muted: string; bg: string; panel: string; accent: string; border: string; font: string; mono: string; accentText?: string; radius?: number; scale?: number };
  /** The window's document: create elements with it (or with h). */
  document: Document;
  /** h(tag, attrs, ...children): attrs may hold style objects and on<event> handlers. */
  h: (tag: string, attrs?: Record<string, unknown> | null, ...children: unknown[]) => HTMLElement;
}

export interface ControlSpec<V = any> {
  /** Draw into `el` (an element of the window). Return a cleanup, or { update(value), destroy() } to keep the element across value changes. */
  render: (el: HTMLElement, ctx: ControlContext<V>) => void | (() => void) | { update?: (value: V) => void; destroy?: () => void };
  /** Height in px (default 120). */
  height?: number;
  label?: string;
}

export interface ValueTypeSpec {
  label?: string;
  hint?: string;
  /** A struct: one value spec per field (flat). */
  fields?: KnobSchema;
  /** Or a custom control that edits the whole value. */
  control?: string;
  /** Default for control-based types. */
  default?: unknown;
  /** Check or normalize a value: return the value to keep, or throw to refuse it. */
  validate?: (value: any) => unknown;
}

/** One step of a panel button. */
export type PanelStep =
  | { action: string; params?: Record<string, unknown> }
  | { set: Record<string, unknown> }
  | { save: string }
  | { apply: true };

/** A panel item: exactly one kind key. Knob ids are "set.path". */
export type PanelItem =
  | { knob: string; label?: string }
  | { group: string; items: PanelItem[]; collapsed?: boolean }
  | { row: PanelItem[] }
  | { tabs: Array<{ label: string; items: PanelItem[] }> }
  | { heading: string }
  | { text: string }
  | { separator: true }
  | { action: string; label?: string; params?: Record<string, unknown> }
  | { button: string; set?: Record<string, unknown>; do?: PanelStep[]; hint?: string }
  | { readout: string; label?: string; graph?: boolean }
  | { custom: string; bind: string; label?: string };

/**
 * A panel: { title?, for?, items }, declared here or written as a JSON file that the playtest window reads live.
 * `for`: knob set or declaration names; the panel shows only while one of them is declared (a mode's panel), in the
 * window and in the game. A production build knows only what it declares, so a name declared inside
 * `if (EDITOR_BUILD)` keeps a shipped panel hidden there. Items whose knobs belong to a set that is not declared right
 * now show as inactive, not as mistakes.
 */
export interface PanelDoc {
  title?: string;
  for?: string | string[];
  items: PanelItem[];
}

/** Where an in-game menu appears: a modal, a drawer, a floating card in a corner, or beside the pointer. */
export type MenuAt = 'center' | 'left' | 'right' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'pointer';

/** One item as a menu's own render() sees it. */
export interface MenuItemContext {
  id: string;
  kind: string;
  label: string;
  spec?: SpecInfo;
  value?: unknown;
  set?(value: unknown): void;
  act?(): void;
  placed?: { panel: boolean; game: boolean };
}

export interface PanelSpec extends Placement {
  title?: string;
  /** The panel, its JSON text, or a function returning either (read again on every describe). */
  source: PanelDoc | string | (() => PanelDoc | string);
  /** In the game (show: 'game' or 'both'): where it appears. Default 'center'. */
  at?: MenuAt;
  /** A key (KeyboardEvent.code, e.g. 'KeyO') and a gamepad button ('start', 'select' or an index) that toggle it. */
  open?: { key?: string; pad?: string | number };
  /** Pause the game while it is open. */
  pause?: boolean;
  icon?: string;
  /**
   * Draw the whole menu yourself (in the game); the kit still handles opening, closing and the close button's focus (your
   * own controls handle their keys). `entity`: the thing it was opened from, as a type's object menu.
   */
  render?: (el: HTMLElement, ctx: { items: MenuItemContext[]; close(): void; theme: EditorTheme; document: Document; entity?: EntityRecord }) => void | (() => void);
  /** false: no Reset to defaults in this shipped menu's footer. */
  reset?: boolean;
  /** Runs when the in-game menu closes (any way). */
  onClose?: () => void;
}

/** The in-game UI's look: CSS colours and font, a corner radius in px, and a size factor. */
export interface EditorTheme {
  accent?: string;
  /** Text on the accent colour (default white): set it for a light accent. */
  accentText?: string;
  bg?: string;
  fg?: string;
  muted?: string;
  /** What destroys or was refused: the Delete button, a value that did not take. */
  danger?: string;
  font?: string;
  radius?: number;
  scale?: number;
}

export interface SaveSpec {
  label?: string;
  hint?: string;
  /** Plain JSON: the whole thing a sink stores (a level, a palette set). */
  data: () => unknown;
  sinks?: Sink[];
}

/** Offset from the player view in viewport widths and heights, zoom multiplier,
 * and (with orbit) yaw and pitch offsets in degrees. The origin faces the player view. */
export interface LevelCameraPose {
  x: number;
  y: number;
  zoom: number;
  yaw: number;
  pitch: number;
  /** Optional flying-camera height, in view heights above the normal orbit target. */
  lift?: number;
}

export interface EditorDefinition {
  /** Declarations merge by name (default 'main'); re-declaring a name replaces it. */
  name?: string;
  view?: EditorView;
  camera?: {
    /** Set a temporary view and project gizmos through it. null restores gameplay. */
    lookAround?: (pose: LevelCameraPose | null) => void;
    /** Support orbiting the temporary view with the mouse. */
    orbit?: boolean;
    /** Accept a vertical lift offset while flying. Requires orbit. */
    fly?: boolean;
    /** Bounded numeric knob ids for framing during gameplay. These use normal knob sinks and undo. */
    player?: string[];
  };
  types?: Record<string, EntityTypeSpec>;
  entities?: EntitiesProvider;
  readouts?: Record<string, ReadoutSpec | (() => number | string | boolean | null)>;
  valueTypes?: Record<string, ValueTypeSpec>;
  controls?: Record<string, ControlSpec | ControlSpec['render']>;
  panels?: Record<string, PanelSpec | PanelDoc | string>;
  saves?: Record<string, SaveSpec>;
  /** Default sinks for anything that names none (default: [{ to: 'agent' }]). */
  sinks?: Sink[];
  /** Handlers for { to: 'event', name } sinks. */
  handlers?: Record<string, (payload: any) => void>;
  /**
   * Re-apply knob and entity values to what the player sees, without advancing time. The kit calls it after every
   * change while the game is paused, then paints once, so edits show in Edit mode. One declaration may supply it.
   */
  refresh?: () => void;
  /** Buttons that belong to this declaration (they leave with removeEditor, unlike definePlaytest actions). */
  actions?: Record<string, Placement & { apply: (params: Record<string, unknown>) => void; label?: string; group?: string; hint?: string; params?: Record<string, string>; legal?: () => boolean }>;
  /** The in-game UI's look (one declaration may supply it). */
  theme?: EditorTheme;
  /** A small launcher button in a corner of the game (off by default: the game decides how its editor is reached). */
  launcher?: { at: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'; ship?: boolean };
  /** F10 (in-game menus) and F8 (Edit mode) in development builds. Default true. */
  devKeys?: boolean;
  /** The name player saves are stored under (default: the page path). */
  storageKey?: string;
  /** Where the automatic tweak menu appears (default 'top-right'). */
  tweaksAt?: Exclude<MenuAt, 'pointer'>;
  /** Bands in px at the top and bottom of the page the game keeps for itself (its HUD): menus and the Edit bar stay clear (one declaration may supply it). */
  safeArea?: { top?: number; bottom?: number };
  /** Where object menus show when neither the owner nor the project says (default 'auto'). One declaration may supply it. */
  objectMenu?: ObjectMenuPlace;
  /**
   * Replaces browser storage for player settings and saves (a cloud save, a platform's storage). Either may return a
   * Promise. save(key, null) means remove the key. load may hand back the value or JSON text of it.
   */
  storage?: { load(key: string): unknown | Promise<unknown>; save(key: string, value: unknown): void | Promise<void> };
}

// --- the window side: window.__playtest.editor --------------------------------------------------

export interface Refusal {
  ok: false;
  error: string;
  [key: string]: unknown;
}

export interface SpecInfo {
  path: string;
  key: string;
  type: string;
  label: string;
  hint?: string;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  kind?: string;
  control?: string;
  multiline?: boolean;
  readOnly?: boolean;
  source?: string;
  options?: Array<{ label: string; value: unknown }>;
  default: unknown;
}

export interface KnobInfo extends SpecInfo {
  /** "set.path" */
  id: string;
  value: unknown;
  /** The value when the page loaded (or last committed): what Changes compares against. */
  base: unknown;
  sinks: Sink[];
  onChange?: true;
  /** Shows while the game is paused (declared, or onChange / a refresh hook). */
  whilePaused: boolean;
  show: Placed['show'];
  /** Its own ship, or listed by a shipped panel. */
  ship: boolean;
  active: boolean;
  placed: { panel: boolean; game: boolean };
  /** Panels that list it (a knob item or a custom control's bind). */
  listedIn: string[];
}

export interface EntityRecord {
  id: string;
  type: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  locked?: true;
  props: Record<string, unknown>;
  error?: string;
}

export interface EditorDescription {
  camera?: { lookAround: boolean; orbit: boolean; fly?: boolean; player: string[] };
  version: 1;
  rev: number;
  knobSets: Array<{ name: string; label: string; hint?: string; source?: string; groups: Array<{ path: string; label: string; hint?: string; collapsed?: true }>; knobs: KnobInfo[] }>;
  entities: { list: true; get: boolean; set: boolean; create: boolean; remove: boolean; duplicate: boolean; pick: boolean } | null;
  /** True when defineEditor({ refresh }) re-applies values while paused. */
  refresh: boolean;
  /** Names of the editor declarations in effect. */
  declarations: string[];
  /** Surfaces available now: the side panel needs the window (never in production). */
  surfaces: { panel: boolean; game: boolean };
  production: boolean;
  theme: EditorTheme | null;
  launcher: { at: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'; ship?: true } | null;
  devKeys: boolean;
  storageKey: string | null;
  /** The bands the game keeps for itself, in px (null: none declared). */
  safeArea: { top?: number; bottom?: number } | null;
  /** Where the automatic tweak menu appears (null: the default, 'top-right'). */
  tweaksAt: Exclude<MenuAt, 'pointer'> | null;
  /** The game's fallback for where object menus show (null: it names none). */
  objectMenu: ObjectMenuPlace | null;
  types: Array<{ type: string; label: string; hint?: string; color?: string; icon?: string; shape: 'box' | 'circle'; props: SpecInfo[]; transform: TransformSpec & { move: boolean | 'x' | 'y'; rotate: boolean; resize: boolean | 'x' | 'y' | 'uniform' }; create: boolean; remove: boolean; duplicate: boolean; palette: boolean; save?: string; sinks: Sink[]; menu?: string; items?: ObjectMenuItemInfo[] } & Placed>;
  view: { kind: '2d'; world: { width: number; height: number; x: number; y: number }; yUp: boolean } | { kind: '3d-plane'; plane: 'xz' | 'xy' } | { kind: 'custom' } | null;
  readouts: Array<{ name: string; label: string; unit?: string; graph?: true; min?: number; max?: number; hint?: string } & Placed>;
  valueTypes: Array<{ name: string; label: string; hint?: string; control?: string; fields?: SpecInfo[]; default: unknown }>;
  controls: Array<{ name: string; height?: number; label?: string }>;
  panels: Array<{ id: string; title: string; source: string; error?: string; at?: MenuAt; open?: { key?: string; pad?: string | number }; pause?: true; icon?: string; render?: true; reset?: false } & Placed>;
  saves: Array<{ id: string; label: string; hint?: string; sinks: Sink[] }>;
  handlers: string[];
  sinks: Sink[];
  /** definePlaytest actions, then defineEditor actions (editor: true: run them with EditorApi.act). */
  actions: Array<{ id: string; params?: Record<string, string>; legal: boolean; label?: string; group?: string; hint?: string; editor?: true } & Partial<Placed>>;
}

export interface EditorApi {
  version: 1;
  /** Bumped by every declaration change and every flipped when(): rebuild panels when it moves. */
  rev(): number;
  /** Bumped by every change from any surface: re-read values when it moves. */
  valueRev(): number;
  /** The window says it is showing this game: the side panel becomes a surface. */
  attachWindow(present?: boolean): { panel: boolean; game: boolean };
  surfaces(): { panel: boolean; game: boolean };
  /** Is the game paused (cheap; the window polls it)? */
  paused(): boolean;
  /** Re-check every when() now; true when one flipped. */
  checkWhen(): boolean;
  describe(): EditorDescription;
  lookAround(pose: LevelCameraPose | null): { ok: true } | Refusal;
  knobs(): Record<string, unknown>;
  /** `refreshError` on any change result: the game's refresh() threw while paused (logged once per message). */
  setKnob(id: string, value: unknown): { ok: true; id: string; value: unknown; prev: unknown; whilePaused: boolean; warning?: string; refreshError?: string } | Refusal;
  resetKnobs(ids?: string[], to?: 'base' | 'default'): { ok: boolean; reset: string[]; errors?: string[]; refreshError?: string };
  /** Run several changes with one refresh and paint at the end; returns what fn returns. */
  batch<T>(fn: () => T): T;
  markCommitted(ids: string[]): { ok: true; committed: number };
  /** What a file sink's file should hold: { [set name]: values } for every knob that lists it. */
  fileValues(path: string): Record<string, unknown>;
  entities(): Array<Omit<EntityRecord, 'props'>>;
  entity(id: string): EntityRecord | null;
  setEntity(id: string, patch: { x?: number; y?: number; w?: number; h?: number; rotation?: number; props?: Record<string, unknown> }): { ok: true; entity: EntityRecord | null; refreshError?: string } | Refusal;
  create(type: string, at: Vector2): { ok: true; id: string; entity: EntityRecord | null; refreshError?: string } | Refusal;
  remove(id: string): { ok: true; record: EntityRecord | null; refreshError?: string } | Refusal;
  /** `warning`: without a duplicate hook the copy is made with create, and setting its values was refused. */
  duplicate(id: string): { ok: true; id: string; entity: EntityRecord | null; warning?: string; refreshError?: string } | Refusal;
  recreate(record: EntityRecord): { ok: true; id: string; entity: EntityRecord | null; warning?: string; refreshError?: string } | Refusal;
  pick(screen: Vector2, opts?: { tolerancePx?: number; all?: boolean }): { id: string | null; world?: Vector2; ids?: string[] } | Refusal;
  /** `ring`: 32 points around a round type's outline. */
  outline(id: string): { id: string; corners: Vector2[]; ring?: Vector2[]; center: Vector2; world: { x: number; y: number; w: number; h: number; rotation: number } } | null;
  /** Every entity's box on screen (entities whose box cannot be projected are left out). */
  /** `ring`: 32 points around a round type's outline. */
  outlines(): Array<{ id: string; type: string; label?: string; locked?: true; corners: Vector2[]; ring?: Vector2[]; center: Vector2; world: { x: number; y: number; w: number; h: number; rotation: number } }>;
  /** Run a defineEditor action. */
  act(id: string, params?: Record<string, unknown>): { ok: true } | Refusal;
  /** Is this action (a defineEditor or a definePlaytest one) possible right now? A throw or an unknown id is false. */
  actionLegal(id: string): boolean;
  /** { id: possible right now } for these actions; ids that are not strings are left out. */
  actionsLegal(ids: string[]): Record<string, boolean>;
  /** For this object's action items: true, or why not ("Not possible right now" when legal() gave false or threw). null: no such object. */
  itemsLegal(id: string): Record<string, true | string> | null;
  /**
   * Run an action item on an object. Refused (with the reason as `error`) when the object or item is unknown, legal()
   * says no, or apply() throws. `before`: the object as it was; `entity`: as it is now (null when the item removed it);
   * `added`: objects that exist now and did not; `removed`: other objects that are gone, as the list reported them.
   * Emits the event `editor_item` { type, id, item, params }.
   */
  runItem(id: string, item: string, params?: Record<string, unknown>):
    | { ok: true; item: string; before: EntityRecord; entity: EntityRecord | null; added: EntityRecord[]; removed: Array<Omit<EntityRecord, 'props'>>; whilePaused: boolean; refreshError?: string }
    | Refusal;
  toScreen(world: Vector2): Vector2 | null;
  toWorld(screen: Vector2): Vector2 | null;
  readouts(): Record<string, unknown>;
  renderControl(name: string, el: HTMLElement, ctx: Omit<ControlContext, 'document' | 'h'>): { ok: true; canUpdate: boolean; update(value: unknown): boolean; destroy(): void } | Refusal;
  saveData(id: string): { ok: true; data: unknown; sinks: Sink[] } | Refusal;
  handle(name: string, payload: unknown): { ok: true } | Refusal;
  defineKnobs<S extends KnobSchema>(schema: S, opts?: KnobOptions): KnobValues<S>;
  /** Drop a knob set (default 'tuning'). */
  removeKnobs(name?: string): boolean;
  defineEditor(def: EditorDefinition): string;
  removeEditor(name?: string): boolean;
}

export declare const EDITOR_VERSION: 1;
export declare const VALUE_TYPES: BuiltInValueType[];
export declare const EDITOR_LIMITS: { knobs: number; entities: number; text: number; gradientStops: number; saveBytes: number };
/** What is wrong with a file sink path, or null. */
export declare function checkFilePath(p: unknown): string | null;

/** A placement as { panel, game } (each true, false or 'fallback'); throws a TypeError for anything else. */
export declare function normShow(show: Show | undefined, where?: string): { panel: boolean | 'fallback'; game: boolean | 'fallback' };
/** Where a placement shows, given the surfaces available now. */
export declare function placeOn(norm: { panel: boolean | 'fallback'; game: boolean | 'fallback' }, avail: { panel: boolean; game: boolean }): { panel: boolean; game: boolean };
export declare class EditorCore {
  /**
   * `production`: the shipping runtime (only shipped items are placed, only in the game); `paused` and `paint`: the
   * playtest core's clock and paint; `onKnob`: a knob changed (the shipping runtime saves it); `whenTimer`: false keeps
   * the when() timer off.
   */
  constructor(host?: { emit?: (name: string, data?: unknown) => void; actions?: () => any[]; log?: (msg: string) => void; production?: unknown; paused?: () => unknown; paint?: () => unknown; onKnob?: (id: string, value: unknown) => void; whenTimer?: unknown });
  rev: number;
  /** The kit's own (its UI and tests), not the game API: bumped by every successful change, from any surface. */
  valueRev: number;
  defineKnobs<S extends KnobSchema>(schema: S, opts?: KnobOptions): KnobValues<S>;
  /** Drop a knob set (default 'tuning'). */
  removeKnobs(name?: string): boolean;
  define(def: EditorDefinition): string;
  removeEditor(name?: string): boolean;
  describe(): EditorDescription;
  api(): EditorApi;
  /** The kit's own (its UI and tests), not the game API: a value coerced to a normalized spec's type. */
  coerce(spec: { type?: unknown; label?: unknown; path?: unknown; min?: unknown; max?: unknown; options?: ReadonlyArray<{ value: unknown }> }, raw: unknown, depth?: number): { value: unknown; error?: undefined } | { error: string; value?: undefined };
  /** The kit's own (its UI and tests), not the game API: as EditorApi.setKnob. */
  setKnob(id: unknown, raw: unknown): ReturnType<EditorApi['setKnob']>;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.resetKnobs. */
  resetKnobs(ids?: unknown, to?: unknown): ReturnType<EditorApi['resetKnobs']>;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.batch. */
  batch<T>(fn: () => T): T;
  /** The kit's own (its UI and tests), not the game API: the surfaces available now. */
  surfaces(): { panel: boolean; game: boolean };
  /** The kit's own (its UI and tests), not the game API: the playtest window is showing this game (or no longer is). */
  attachWindow(present?: unknown): { panel: boolean; game: boolean };
  /** The kit's own (its UI and tests), not the game API: re-check every when(); true when one flipped. */
  checkWhen(): boolean;
  /** The kit's own (its UI and tests), not the game API: stop the condition timer. */
  dispose(): void;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.markCommitted. */
  markCommitted(ids: unknown): ReturnType<EditorApi['markCommitted']>;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.fileValues. */
  fileValues(path: unknown): Record<string, unknown>;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.entities. */
  entities(): ReturnType<EditorApi['entities']>;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.entity. */
  entity(id: unknown): EntityRecord | null;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.setEntity. */
  setEntity(id: unknown, patch: unknown): ReturnType<EditorApi['setEntity']>;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.create. */
  create(type: unknown, at: unknown): ReturnType<EditorApi['create']>;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.remove. */
  remove(id: unknown): ReturnType<EditorApi['remove']>;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.duplicate. */
  duplicate(id: unknown): ReturnType<EditorApi['duplicate']>;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.recreate. */
  recreate(record: unknown): ReturnType<EditorApi['recreate']>;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.toScreen. */
  toScreen(p: unknown): Vector2 | null;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.toWorld. */
  toWorld(s: unknown): Vector2 | null;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.outlines. */
  outlines(): ReturnType<EditorApi['outlines']>;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.outline. */
  outline(id: unknown): ReturnType<EditorApi['outline']>;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.pick. */
  pick(screen: unknown, opts?: { tolerancePx?: unknown; all?: boolean }): ReturnType<EditorApi['pick']>;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.readouts. */
  readouts(): Record<string, unknown>;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.renderControl (`ctx` goes to the control's render as it is). */
  renderControl(name: unknown, el: unknown, ctx?: unknown): ReturnType<EditorApi['renderControl']>;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.saveData. */
  saveData(id: unknown): ReturnType<EditorApi['saveData']>;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.handle. */
  handle(name: unknown, payload: unknown): ReturnType<EditorApi['handle']>;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.act. */
  act(id: unknown, params?: unknown): ReturnType<EditorApi['act']>;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.actionLegal. */
  actionLegal(id: unknown): boolean;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.actionsLegal. */
  actionsLegal(ids: unknown): Record<string, boolean>;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.itemsLegal. */
  itemsLegal(id: unknown): Record<string, true | string> | null;
  /** The kit's own (its UI and tests), not the game API: as EditorApi.runItem. */
  runItem(id: unknown, item: unknown, params?: unknown): ReturnType<EditorApi['runItem']>;
}
export declare function installEditor(core: unknown, target?: unknown): EditorCore;
