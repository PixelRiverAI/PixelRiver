// Types for play-editor.page.mjs (the playtest window's editor and its object menu's geometry, whose text ships into
// the page), and the types of what the window and the editor hand each other. ./play-editor.mts re-exports them.

import type * as Gizmo from '../../kit/editor-gizmo.js';
import type { PlaytestApi } from '../../kit/playtest-core.js';
import type { ReviewKit } from './review-kit.page.mjs';
import type { GameObject } from './game-object-data.d.mts';

export type ObjectMenuPlaceFn = (o: { setting?: string; frame: { w: number; h: number }; margin?: number; panel?: boolean; fullscreen?: boolean }) => { place: 'game' | 'panel' | 'both'; auto: boolean; unfold: boolean };
/**
 * Where an object's menu shows in Edit mode. `setting` is the value in effect (`auto`, `game`, `panel` or `both`);
 * `frame` is the game as shown on the stage and `margin` the wider empty band of stage beside it (CSS px); `panel`
 * says whether the side panel is showing, `fullscreen` whether the window is in full screen. Auto goes by size: on the
 * game when the panel is not showing, when the card fits on the margin (300 px) or when the frame is at least 880 x
 * 500; the quick bar with the panel from 520 x 300; the panel alone on a smaller view. A fixed `panel` or `both` shows
 * on the game in full screen (nothing else exists there) and asks for a folded panel to be unfolded (`unfold`).
 */
export declare const objectMenuPlace: ObjectMenuPlaceFn;

export type ObjectMenuCardPlaceFn = (o: { stage: { w: number; h: number }; avoid: { x0: number; y0: number; x1: number; y1: number }; top: number; cx: number; cy: number; w: number; h: number; gap?: number; pad?: number }) => { x: number; y: number; side: 'right' | 'left' | 'below' | 'above'; dock?: undefined } | { dock: 'bottom' | 'top'; max?: number; x?: undefined; y?: undefined; side?: undefined };
/**
 * Where the object's card goes on the stage (everything in the stage's CSS px): beside the object, the first that
 * fits of right, left (top edges level), below, above (centred on it), clear by `gap` of `avoid` (the object's box with
 * its handles) and `pad` inside the stage, so it never lies on the object. When none fits, or the stage is narrower
 * than 520 px, the card docks along a stage edge as a sheet: the edge with the taller free band between it and the
 * object (`gap` off the object), `max` px high so the sheet stays clear of the object. When neither band is 120 px
 * high it docks without `max` (the sheet's own height), at the bottom, or at the top when the object's centre is in
 * the lower half.
 */
export declare const objectMenuCardPlace: ObjectMenuCardPlaceFn;

export type ObjectMenuBarPlaceFn = (o: { stage: { w: number; h: number }; frame: { x: number; y: number; w: number; h: number }; avoid: { y0: number; y1: number }; cx: number; cy: number; w: number; h?: number; gap?: number; pad?: number }) => { x: number; y: number; side: 'above' | 'below' | 'over'; px: number | null; dock?: undefined } | { dock: 'bottom' | 'top'; x?: undefined; y?: undefined; side?: undefined; px?: undefined };
/**
 * Where the quick bar goes (the stage's CSS px): centred over the object, `gap` above `avoid`, else below it, else at
 * the top of the frame; always inside the frame. `px` is where its pointer sits along the bar (null when the bar does
 * not point at the object). On a stage narrower than 520 px it docks along the stage's edge, as the card does.
 */
export declare const objectMenuBarPlace: ObjectMenuBarPlaceFn;

/** The kit's gizmo module as GIZMO_SCRIPT gives it to the window (host.gizmo). */
export type GizmoModule = Omit<typeof Gizmo, 'GIZMO_EXPORTS'>;
/** The object menu's geometry as MENU_GEO_SCRIPT gives it to the window (host.menuGeo). */
export interface MenuGeo { place: ObjectMenuPlaceFn; card: ObjectMenuCardPlaceFn; bar: ObjectMenuBarPlaceFn }
/**
 * What the playtest window (./play-page.mts) hands the editor: the game's frame and kit, the gizmos and the menu's
 * geometry, and what the editor calls back. post, store, panelFiles and prefs hand back what the window's server or
 * this browser's storage holds, which the editor reads without checks (its shipped text cannot gain them from here):
 * they are unknown, so each such read is an error.
 */
export interface EditorHost {
  gizmo: GizmoModule;
  kitApi: () => PlaytestApi | null;
  gbox: HTMLElement;
  frameEl: HTMLIFrameElement;
  toast: { show: (o: { text: string; sub?: string; icon?: string; timeout?: number }) => void };
  post: unknown;
  token: string;
  setPaused: (on: boolean) => void;
  paused: () => boolean;
  focusGame: () => void;
  store: unknown;
  game?: string;
  panelFiles: unknown;
  files: () => Promise<unknown[]>;
  fileUrl: (f: { path: string }) => string;
  /** Show one of the build's files (by its path in the build) in the window's Files tab, where it can be opened and noted. */
  showFile?: (path: string) => void;
  onTabs: () => void;
  onNew?: () => void;
  canFill?: () => boolean;
  onEditMode?: (on: boolean) => void;
  showTab: (id: string) => void;
  visible: () => boolean;
  inPanel?: (el: EventTarget | null) => boolean;
  addNote: (note: unknown) => void;
  menuGeo: MenuGeo;
  prefs: unknown;
  setPref?: (value: string | null) => void;
  panelShowing?: () => boolean;
  panelHidden: () => boolean;
  editorPad?: () => Gamepad | null;
  fullscreen?: () => boolean;
  unfoldPanel?: () => void;
  noteAbout?: (object: { id: string; type: string; typeLabel: string; label: string; at: { x: number; y: number; w: number; h: number; rotation: number }; props: unknown }, pin: number[] | null) => void;
  noteKey?: string;
  workshop?: {
    linked: (entity: string) => boolean;
    comparison: (entity: string) => GameObject['comparison'];
    open: (entity: string) => void;
    selected: (entity: string | null) => void;
  };
}
/** One of the tabs under the window's Tweaks tab (EditorApi.tabs): `badge` counts the changes not kept, or is '!' for a panel with problems. */
export interface EditorTab {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  readonly title: string;
  readonly badge: number | string;
  readonly tone: string;
}
export type ProposalValue = string | number | boolean;
export interface ProposalField {
  type: string;
  label: string;
  value: ProposalValue;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: Array<{ label: string; value: ProposalValue }>;
}
/**
 * What the editor hands the window (./play-page.mts). `selected` is the game's own id of the selected object, and
 * `state` is for checks and tests only: neither is checked here, so both are unknown to the window.
 */
export interface EditorApi {
  readonly pane: HTMLDivElement;
  readonly editBtn: HTMLDivElement;
  readonly editTools: HTMLDivElement;
  readonly attach: () => void;
  readonly detach: () => void;
  readonly onKey: (ev: KeyboardEvent) => boolean;
  readonly gameKey: (code: string) => boolean;
  readonly onPause: (paused: boolean) => void;
  readonly setEdit: (on: boolean) => void;
  readonly active: () => boolean;
  readonly setCameraKnob: (id: string, value: number, commit: boolean) => boolean;
  readonly pending: () => number;
  readonly exitPlan: () => { count: number; stamp: string; detail: string; review: string; uncertain: boolean; busy: boolean; error?: string };
  readonly applyAll: () => Promise<boolean>;
  readonly refresh: () => void;
  readonly render: () => void;
  readonly tabs: () => readonly EditorTab[];
  readonly current: () => string | null;
  readonly show: (id: string, fresh?: boolean) => void;
  readonly refreshBar: () => void;
  readonly selected: () => unknown;
  readonly sceneObjects: () => Array<{ id: string; label: string; type: string }>;
  readonly viewProps: (id: string) => Record<string, unknown> | null;
  readonly proposalFields: () => Record<string, ProposalField>;
  readonly applyProposal: (id: string, changes: Record<string, unknown>) => boolean;
  readonly undoProposal: () => boolean;
  readonly inspect: (id: string) => boolean;
  readonly noteAbout: () => boolean;
  readonly menuPlace: () => { setting: string; place: 'game' | 'panel' | 'both' } | null;
  readonly prefsChanged: () => void;
  readonly state: () => Readonly<Record<string, unknown>>;
}
/**
 * The editor in the window. `K` is the review kit (./review-kit.mts, KIT_SCRIPT). The editor's own functions take
 * untyped parameters (its text ships into the page), so what it returns is typed from outside it (EditorApi).
 */
export type EditorAppFn = (K: ReviewKit, host: EditorHost) => EditorApi;

export declare const editorApp: EditorAppFn;
