// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Unified input: actions over keyboard, mouse, touch (on-screen controls) and gamepad.
// Game code reads input.axis(), input.isDown(a) and input.pressed(a) during its update and calls
// input.endFrame() once at the end of it. Menus, pause and restart listen with input.onPress().
//
// One press does one action:
// - Each press goes to the onPress handlers once, in the order they registered (core/flow.ts
//   registers in flow.init, so it goes first unless the game registers earlier).
// - The handler that acts on a press sets `p.handled = true`; a handler that changes the screen
//   spends the press too. Later handlers never get a spent press, and input.pressed() drops it, so
//   the Enter that resumes never also fires the game's action.
// - A screen change clears every press still pending (core/flow.ts calls input.setScreen()), and a
//   key held across a screen change never clicks a button on the new screen (Space held through a
//   game over cannot skip the results). Held on into the new screen it counts in input.isDown() only
//   once pressed again (the Space that started the run never also fires); a held direction keeps steering.
// Game key handlers act only on their own screen and claim what they use:
//   input.onPress((p) => {
//     if (p.handled || p.screen !== 'play' || !p.actions.includes('confirm')) return;
//     selectTile();
//     p.handled = true;
//   });
// A card or end screen that opens during play takes a grace (input.grace(): core/flow.ts does it for game over
// and victory): for CARD_GRACE_MS of game time every press is dropped and the key-up of a key pressed meanwhile is
// swallowed, so Space mashed as the card appears never skips it or clicks its focused button.
// input.lastSource is the device of the latest press (ui.ts shows its hints and hides the touch controls on any key or
// pad press). The pad is read once per animation frame, once per game step (main.ts calls input.stepPad()) and by
// pollPad(), which a test driver calls through window.__gameInput after it sets a pad, so a pad press lands on the next
// game step.
// Held pad directions repeat on the menus, for navigation only: NAV_REPEAT_DELAY_MS of game time after the press, then
// every NAV_REPEAT_MS, as presses with `repeat: true` (never during play, never into input.pressed(), never a button:
// a held A clicks once). A pad button held across a screen change, or through a pad reconnect, counts again only once
// it is released: the A that started the run never also fires in play (input.isDown('action') stays false until then).
// During play the keys stay with the game: Tab outside a control does nothing (focus never leaves for the browser
// toolbar while the run goes on), and a button clicked with a pointer gives its focus up, so the next Space or Enter is
// the game's action only, never a second click. A control the game focuses itself (a dialog's button) keeps its keys.
//
// Recording (dev and playtest builds): each kind of input changes the input state in one place, which tells a
// recorder first and which a replay calls again: keys (by KeyboardEvent.code, never the typed text), the pointer on the
// game area (input.onPointer: the canvas's own handlers get it too), the touch controls (touchButton, touchAxis), the
// pad as polled, a blur or hidden page, the device switch, and the game's DOM UI (input.control: ui.ts routes its
// buttons, settings and highlighted row through it). main.ts gives input.recordingAdapter() to definePlaytest({ input }),
// with the game's fingerprint and settings: the playtest window then records a fresh run, and a replay hands the input
// back through the same code. Typing into a text field, a click on a control without a replay id (data-action,
// data-setting or data-replay) and pointer lock are never recorded: a recording ends there instead. While the boot
// screen shows (the game still loading, its loop perhaps stepping on wall time) a mouse or pen move waits, and the last
// one acts once the task that ended the boot is done (flow.ready() and a dev screen jump with it), or first, before any
// other input during the boot, so the live order holds: no loading step sees a move alone, live or in a replay, and a
// recording keeps that one move at its start, on the screen where a replay gives it. A production build leaves the
// adapter out (its import.meta.env gate folds away); the dispatcher's hooks stay null checks.

import type { Screen } from './flow';
import { ALLOW_MUTE } from './constants';
import { gameTime } from './juice';

/**
 * True while an in-game editor menu or Edit mode has the input. The playtest kit's editor UI publishes this hook (dev
 * builds, and shipped editor UI); without it the answer is always false. Read through the hook, never an import, so
 * every starter shares this module.
 */
function inputTaken(): boolean {
  const hook = (globalThis as unknown as Record<symbol, unknown>)[Symbol.for('game-editor.input-taken')];
  return typeof hook === 'function' ? Boolean((hook as () => unknown)()) : false;
}

export type Action = 'left' | 'right' | 'up' | 'down' | 'action' | 'action2' | 'pause' | 'confirm' | 'back' | 'restart' | 'mute';
export type InputSource = 'keyboard' | 'mouse' | 'touch' | 'gamepad';

export interface Press {
  readonly actions: readonly Action[];
  readonly source: InputSource;
  /** A keyboard press on a focused button or slider: the browser activates that control itself. */
  readonly onControl: boolean;
  /** A keyboard press on a focused range slider: the browser steps the slider itself. */
  readonly onSlider: boolean;
  /** The key event, for a live keyboard press (a replayed one has none). */
  readonly event?: KeyboardEvent;
  /**
   * Gamepad: false when a button of this press was released less than PAD_REST_MS of game time before it (a mash,
   * not a deliberate press); the end cards ignore such a confirm, back or restart. Always true for other sources.
   */
  readonly rested: boolean;
  /** The screen the press went down on (a handler may change the screen while the press is dispatched). */
  readonly screen: Screen;
  /** A held pad direction repeating on a menu (navigation only); false for every first press. */
  readonly repeat: boolean;
  /** Set it when you act on the press: later handlers never get it and input.pressed() drops it. */
  handled: boolean;
}

/** A pointer on the game area as input.onPointer handlers get it: client pixels, as the DOM event gave them. */
export interface GamePointer {
  readonly type: 'down' | 'move' | 'up';
  readonly x: number;
  readonly y: number;
  readonly button: number;
  readonly pointerType: string;
  /** The pointer is over the canvas onPointer was given (else elsewhere on the game area, or anywhere for a move). */
  readonly onCanvas: boolean;
}

/**
 * A control of the game's DOM UI (ui.ts): a button's action, a click on the title's background, a setting, the
 * highlighted row (its place among the screen's rows, and its data-action, data-setting or id: never its text).
 */
export type ControlInput = { readonly a: string } | { readonly bg: string } | { readonly set: string; readonly v: number | boolean } | { readonly sel: string; readonly i: number };

/** One recorded input's values (the playtest kit's InputPayload). */
type InputValue = string | number | boolean | null;
type Payload = Record<string, InputValue | InputValue[]>;
/** A setting a replay gives the game before it starts (the playtest kit's SettingSpec). */
export type ReplaySetting = { type: 'boolean' } | { type: 'number'; min: number; max: number } | { type: 'enum'; values: string[] };

/** What the game adds to its input adapter (main.ts): the observations a replay compares, and its settings. */
export interface GameRecording {
  /** Stable observations (screen, positions, counters): never wall time, FPS, audio or allocation order. */
  fingerprint: () => Record<string, unknown>;
  /** Absolute tolerance per numeric fingerprint field (dotted names). */
  tolerance?: Record<string, number>;
  /** Settings that change play: a replay applies them first (browser storage is never copied). */
  settings?: { schema: Record<string, ReplaySetting>; read: () => Record<string, unknown>; apply: (values: Record<string, unknown>) => void };
}

/** The playtest kit's input adapter (InputAdapter in the kit's playtest-core.d.ts), as input.recordingAdapter() makes it. */
export interface RecordingAdapter {
  version: 1;
  name: string;
  kinds: string[];
  sampled: string[];
  map: unknown;
  coalesce: (prev: Payload, next: Payload, kind: string) => boolean;
  subscribe: (record: (kind: string, payload: Payload) => void, fault: (reason: string) => void) => () => void;
  seen: () => number;
  dispatch: (kind: string, payload: Payload, phase: 'between-steps' | 'before-step') => void;
  replaying: (on: boolean) => void;
  reset: () => void;
  settings: { schema: Record<string, ReplaySetting>; read: () => Record<string, unknown>; apply: (values: Record<string, unknown>) => void };
  fingerprint: { read: () => Record<string, unknown>; tolerance?: Record<string, number> };
}

declare global {
  interface Window {
    /** Read the gamepad now (a test driver calls it after setting a pad); production builds keep it. */
    __gameInput?: { pollPad: () => void };
  }
}

/**
 * Keyboard bindings by KeyboardEvent.code. One key may serve several actions (Esc pauses and goes back). Every action
 * here needs a pad button in PAD_BUTTONS below too. action2 is a spare gameplay action (a second button: dash, sprint, throw, use; Shift is the key most players try first).
 */
export const BINDINGS: Readonly<Record<Action, readonly string[]>> = {
  left: ['ArrowLeft', 'KeyA'],
  right: ['ArrowRight', 'KeyD'],
  up: ['ArrowUp', 'KeyW'],
  down: ['ArrowDown', 'KeyS'],
  action: ['Space', 'KeyJ', 'KeyZ'],
  action2: ['ShiftLeft', 'ShiftRight', 'KeyK', 'KeyX'],
  pause: ['Escape', 'KeyP'],
  confirm: ['Enter', 'NumpadEnter', 'Space'],
  back: ['Escape', 'Backspace'],
  restart: ['KeyR'],
  // ALLOW_MUTE (core/constants.ts) false: no M key, no pad button, no Settings switch, no saved flag.
  mute: ALLOW_MUTE ? ['KeyM'] : [],
};

/**
 * Gamepad buttons (standard mapping): [button index, actions]. Map each game action to a pad button here too: an
 * action only in BINDINGS leaves pad players without it. 0 A/Cross, 1 B/Circle, 2 X/Square, 3 Y/Triangle, 4-5
 * bumpers, 6-7 triggers, 8 Back/Select, 9 Start/Options, 12-15 d-pad; the left stick moves (axis) and steps menus.
 * Map new gameplay actions to X, Y, the bumpers or the triggers, never to B: B is back on every menu and end card,
 * so a B mashed in play would quit to the title.
 */
export const PAD_BUTTONS: ReadonlyArray<readonly [number, readonly Action[]]> = [
  [0, ['action', 'confirm']], // A / Cross
  [1, ['back']], // B / Circle: back only
  [2, ['action2']], // X / Square
  [3, ['restart']], // Y / Triangle (pause and end screens)
  [5, ['action2']], // RB / R1
  ...(ALLOW_MUTE ? [[8, ['mute']] as const] : []), // Back / Select
  [9, ['pause']], // Start / Options
  [12, ['up']],
  [13, ['down']],
  [14, ['left']],
  [15, ['right']],
];
/** Game time a card or end screen opened during play ignores input for (input.grace()). */
export const CARD_GRACE_MS = 800;
/** Game time a pad button must rest (released) before its next press counts as deliberate (Press.rested). */
export const PAD_REST_MS = 300;
/** Game time a held pad direction waits on a menu before it repeats, then the game time between repeats. */
export const NAV_REPEAT_DELAY_MS = 400;
export const NAV_REPEAT_MS = 120;
/** Wall time a pointer's device switch waits for the click it ends in (a drag has none). */
const POINTER_SWITCH_MS = 400;
const STICK_DEADZONE = 0.25;
/** Stick deflection that counts as a d-pad press (menu navigation). */
const STICK_DIGITAL = 0.6;
/** Keys whose browser default (scrolling, history back) is suppressed outside form controls. */
const PREVENT_DEFAULT = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace']);
/** Keys that click a focused button (Enter on key down and on key repeat, Space on key up). */
const ACTIVATE_KEYS = new Set(['Enter', 'NumpadEnter', 'Space']);
/** A recording ends at a bound key typed into a text field: the typed text is never recorded. */
const TYPING = 'a key was typed into a text field (typed text is never recorded)';

const CODE_ACTIONS = new Map<string, Action[]>();
for (const [action, codes] of Object.entries(BINDINGS) as [Action, readonly string[]][]) {
  for (const code of codes) CODE_ACTIONS.set(code, [...(CODE_ACTIONS.get(code) ?? []), action]);
}
const ACTIONS = new Set<string>(Object.keys(BINDINGS));
const SOURCES: readonly InputSource[] = ['keyboard', 'mouse', 'touch', 'gamepad'];
const PAD_INDICES = PAD_BUTTONS.map(([i]) => i);

export const DIRECTIONS: readonly Action[] = ['left', 'right', 'up', 'down'];

/**
 * A text field (where keys type): a text-like input, a textarea, a select or an editable element, also inside a shadow
 * root (`e` is the key event: its first target is the field itself).
 */
function isEditable(e: KeyboardEvent): boolean {
  const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
  const target = path.length ? path[0] : e.target;
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLInputElement) return !['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit'].includes(target.type);
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return target.closest('textarea, select') !== null;
}

function isControl(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('button, input, select, textarea, a[href]') !== null;
}

/** The control at or around `target` that Enter or Space clicks (never a text field, where held keys type), or null. */
function clickable(target: EventTarget | null): Element | null {
  if (!(target instanceof Element)) return null;
  return target.closest('button, a[href], summary, [role="button"], input[type="button"], input[type="submit"], input[type="reset"], input[type="checkbox"], input[type="radio"]');
}

function isClickable(target: EventTarget | null): boolean {
  return clickable(target) !== null;
}

/** The pad as the input reads it: the mapped buttons held and the left stick, or null when none is connected. */
interface PadState {
  b: number[];
  a: [number, number];
}

/** The first connected gamepad, or null. */
function connectedPad(): Gamepad | null {
  try {
    for (const p of navigator.getGamepads ? navigator.getGamepads() : []) if (p && p.connected) return p;
  } catch {
    // getGamepads can throw where the Gamepad API is blocked (permissions policy)
  }
  return null;
}

/** A stick axis as a number in -1..1 (a missing or broken one is 0). */
const axisOf = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(-1, v)) : 0);
const padKey = (pad: PadState | null): string => (pad ? `${pad.b.join(',')}|${pad.a[0]}|${pad.a[1]}` : 'none');
/** A pointer position on the game area, 0-1 across it, to six decimals. */
const unit = (v: number): number => Math.round(v * 1e6) / 1e6;

class Input {
  /** Mouse or pen held down on the game area, in CSS client pixels (for steer-toward-pointer). */
  readonly pointer = { down: false, x: 0, y: 0 };
  private keys = new Set<string>();
  /** The screen each held key went down on. */
  private keyScreens = new Map<string, Screen>();
  private current: Screen = 'boot';
  private edges = new Set<Action>();
  private virtualDown = new Set<Action>();
  private virtualAxis = { x: 0, y: 0 };
  private padDown = new Set<Action>();
  private padAxis = { x: 0, y: 0 };
  /** Directions the left stick pushes past STICK_DIGITAL at the last read: isDown() counts them, axis() reads the stick. */
  private padStick = new Set<Action>();
  /** Pad actions held at the last read (buttons and stick directions), and game time each was last released. */
  private padPrev = new Set<Action>();
  private padUpAt = new Map<Action, number>();
  /** Pad actions held across a screen change or a reconnect: ignored (no press, no isDown) until released. */
  private padStale = new Set<Action>();
  /** Game time each held pad direction repeats next on a menu. */
  private repeatAt = new Map<Action, number>();
  private handlers = new Set<(p: Press) => void>();
  private touchHandlers = new Set<(touch: boolean) => void>();
  private sourceHandlers = new Set<(source: InputSource) => void>();
  private pointerHandlers = new Set<(p: GamePointer) => void>();
  private controlHandlers = new Set<(c: ControlInput) => void>();
  private awayHandlers = new Set<() => void>();
  private source: InputSource = 'keyboard';
  /** A pointer's device switch waiting for its click (setTouch). */
  private pendingSwitch: (() => void) | null = null;
  private pendingTimer = 0;
  private polling = false;
  /** The running grace (input.grace()): game time it started and its length. */
  private graceFrom = 0;
  private graceMs = 0;
  /** Keys held or pressed during a grace: their key-up is swallowed. */
  private graceKeys = new Set<string>();
  /** The game area and the canvas whose pointer handlers onPointer keeps. */
  private area: HTMLElement | null = null;
  private canvas: Element | null = null;
  /** The pointer's last move while the boot screen showed (with its pointer id): bootMoveNow() acts on it. */
  private bootMove: { p: GamePointer; id: number } | null = null;
  /** A recorder listening (the playtest kit's, through recordingAdapter()): told of each input before it acts. */
  private rec: ((kind: string, p: Payload) => void) | null = null;
  private recFault: ((reason: string) => void) | null = null;
  /** Live inputs that changed state since init (a recording that starts after one is missing its beginning). */
  private liveCount = 0;
  /** Replay: live DOM input and the pad hardware are ignored; the replayed pad, and the ones staged for a step's read. */
  private replay = false;
  private replayPad: PadState | null = null;
  private stagedPads: Array<PadState | null> = [];
  /** The pad as the last poll read it (kept once recordingAdapter() made the adapter). */
  private lastPad = 'none';
  /** recordingAdapter() made the adapter (a dev or playtest build): the pad poll notes each change for a recording. */
  private recordable = false;

  /** True while the player is on touch: on touch devices (coarse pointer) until a key, pad or mouse press, and after any touch. */
  get touch(): boolean {
    return this.source === 'touch';
  }

  /** The device of the latest press: a key, a mouse click, a touch or a pad button (ui.ts shows its hints). */
  get lastSource(): InputSource {
    return this.source;
  }

  /** The screen on show (kept by core/flow.ts); every press records the one it went down on. */
  get screen(): Screen {
    return this.current;
  }

  /** core/flow.ts calls this on every screen change: presses from the old screen never reach the new one. */
  setScreen(screen: Screen): void {
    this.current = screen;
    this.edges.clear();
    // What the pad holds now belongs to the old screen: it needs a release before it acts again.
    for (const a of this.padPrev) this.padStale.add(a);
    for (const a of this.padStale) if (!DIRECTIONS.includes(a)) this.padDown.delete(a);
    this.repeatAt.clear();
    if (screen === 'play') this.graceMs = 0;
    // the boot is over: the pointer's last move during it acts once this task is done (the screen changes that end the
    // boot come first, as at a replay's boundary); onPointerEvent keeps one only on the boot screen
    if (screen !== 'boot' && this.bootMove) queueMicrotask(() => this.bootMoveNow());
  }

  /** The boot's waiting move acts now (the boot is over, or another input comes during it): recorded, then acted on. */
  private bootMoveNow(): void {
    const move = this.bootMove;
    if (!move) return;
    this.bootMove = null;
    if (!this.replay) this.pointerInput(move.p, move.id);
  }

  /**
   * Ignore every press for `ms` of game time (keys, gamepad, touch buttons and clicks on the flow's buttons) and
   * swallow the key-up of each key held or pressed meanwhile, so a press mashed as a card appears never skips it.
   * core/flow.ts calls it as game over and victory open; call it when the game opens its own card during play
   * (level clear, day summary, dialogue). A new run (the play screen) ends it.
   */
  grace(ms: number = CARD_GRACE_MS): void {
    this.graceFrom = gameTime();
    this.graceMs = ms;
    for (const code of this.keys) this.graceKeys.add(code);
  }

  /** True while a grace runs. */
  get graced(): boolean {
    const t = gameTime();
    return t >= this.graceFrom && t < this.graceFrom + this.graceMs;
  }

  /** Attach listeners once at startup. `gameArea` is the element that holds the game canvas. */
  init(gameArea: HTMLElement): void {
    this.area = gameArea;
    try {
      this.source = matchMedia('(pointer: coarse)').matches ? 'touch' : 'keyboard';
    } catch {
      this.source = 'keyboard';
    }
    window.addEventListener('keydown', (e) => this.onKey(e, true));
    window.addEventListener('keyup', (e) => this.onKey(e, false));
    // Bubble phase on the window: after the clicked control's own handlers (one that left play keeps its focus).
    window.addEventListener('click', (e) => this.onClick(e));
    // Capture phase: a click on a control a recording cannot replay ends the recording (nothing else is done here).
    window.addEventListener('click', (e) => this.onAnyClick(e), true);
    window.addEventListener('blur', () => this.lifecycle('blur'));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.lifecycle('hidden');
    });
    // On pointerup, after the press has picked its target: switching on pointerdown reflowed the menu (touch hints and
    // layout) under a mouse click at phone sizes before the click landed.
    window.addEventListener('pointerup', (e) => {
      if (!this.replay) this.setTouch(e.pointerType === 'touch');
    }, { capture: true, passive: true });
    gameArea.addEventListener('pointerdown', (e) => this.onPointerEvent(e, 'down'));
    window.addEventListener('pointermove', (e) => this.onPointerEvent(e, 'move'), { passive: true });
    window.addEventListener('pointerup', (e) => this.onPointerEvent(e, 'up'));
    gameArea.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('gamepadconnected', () => {
      if (!this.replay) this.startPolling();
    });
    window.addEventListener('gamepaddisconnected', () => {
      if (!this.replay) void this.pollPad();
    });
    // Neutral name: production builds keep it, so a pad step also works on a production build.
    window.__gameInput = {
      pollPad: () => {
        if (!this.replay) void this.pollPad();
      },
    };
  }

  /**
   * Held right now (keyboard, on-screen control or gamepad; the left stick counts as its direction). A key or pad
   * button held across a screen change counts only once pressed again; a held direction keeps steering.
   */
  isDown(action: Action): boolean {
    return this.buttonDown(action) || this.padStick.has(action);
  }

  /** isDown() without the stick: axis() adds the stick's own deflection instead. */
  private buttonDown(action: Action): boolean {
    if (this.virtualDown.has(action) || this.padDown.has(action)) return true;
    const direction = DIRECTIONS.includes(action);
    for (const code of BINDINGS[action]) if (this.keys.has(code) && (direction || this.keyScreens.get(code) === this.current)) return true;
    return false;
  }

  /** Pressed since the last endFrame(). */
  pressed(action: Action): boolean {
    return this.edges.has(action);
  }

  /** Movement vector from every source, length <= 1 (x right, y down). */
  axis(): { x: number; y: number } {
    let x = (this.buttonDown('right') ? 1 : 0) - (this.buttonDown('left') ? 1 : 0) + this.padAxis.x + this.virtualAxis.x;
    let y = (this.buttonDown('down') ? 1 : 0) - (this.buttonDown('up') ? 1 : 0) + this.padAxis.y + this.virtualAxis.y;
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    return { x, y };
  }

  /** Clear this frame's presses. Call once at the end of each game update (and when a run starts). */
  endFrame(): void {
    this.edges.clear();
  }

  /**
   * Listen for presses (menus, pause, restart, game keys). Handlers run in registration order until one
   * sets `p.handled` or changes the screen. Returns an unsubscribe function.
   */
  onPress(fn: (p: Press) => void): () => void {
    this.handlers.add(fn);
    return () => this.handlers.delete(fn);
  }

  /** Listen for switches between touch and mouse/keyboard/pad play. */
  onTouchChange(fn: (touch: boolean) => void): () => void {
    this.touchHandlers.add(fn);
    return () => this.touchHandlers.delete(fn);
  }

  /** Listen for a change of input.lastSource (keyboard, mouse, touch, gamepad). Returns an unsubscribe function. */
  onSourceChange(fn: (source: InputSource) => void): () => void {
    this.sourceHandlers.add(fn);
    return () => this.sourceHandlers.delete(fn);
  }

  /**
   * The canvas's pointer handler (main.ts): every pointer press, move and release on the game area reaches it, with
   * `onCanvas` when it is over `canvas`. Handle the canvas's taps and hovers here, never with listeners of the game's
   * own: a recording replays the pointer through this. Returns an unsubscribe function.
   */
  onPointer(canvas: Element, fn: (p: GamePointer) => void): () => void {
    this.canvas = canvas;
    this.pointerHandlers.add(fn);
    return () => this.pointerHandlers.delete(fn);
  }

  /** The game's DOM UI listens here for its controls (ui.ts): what control() hands on. Returns an unsubscribe function. */
  onControl(fn: (c: ControlInput) => void): () => void {
    this.controlHandlers.add(fn);
    return () => this.controlHandlers.delete(fn);
  }

  /**
   * The player left the game (flow.ts listens here and pauses a run): what away() hands on. Returns an unsubscribe
   * function.
   */
  onAway(fn: () => void): () => void {
    this.awayHandlers.add(fn);
    return () => this.awayHandlers.delete(fn);
  }

  /**
   * The player left the game: the tab was hidden, or the focus left the tab (flow.ts decides, from the page's own
   * events and focus). An input like any other: recorded, so a replay pauses the run where the player's did, then handed
   * to the onAway listeners. Ignored during a replay, which hands the recorded one over.
   */
  away(): void {
    if (this.replay) return;
    this.live('life', { t: 'away' });
    this.awayNow();
  }

  /**
   * A control of the game's DOM UI was used (ui.ts calls it from its click, change and focus listeners): handed to the
   * onControl listeners, which act on it. `byPlayer` (the DOM event's isTrusted): the player's own input, recorded
   * first (and ignored during a replay, which hands the recorded one over); false: the game caused it (a pad confirm
   * that activates a button, a slider the game steps), which a replay causes again: acted on, never recorded.
   */
  control(c: ControlInput, byPlayer = true): void {
    if (byPlayer) {
      if (this.replay) return;
      this.live('ctl', { ...c });
    }
    this.controlNow(c);
  }

  /** On-screen stick (ui/touch.ts): x/y in -1..1. The game's own calls (a reset as the controls hide) are not recorded. */
  setVirtualAxis(x: number, y: number): void {
    this.virtualAxis.x = x;
    this.virtualAxis.y = y;
  }

  /** On-screen buttons (ui/touch.ts). The game's own calls (a release as the controls hide) are not recorded. */
  setVirtualButton(action: Action, down: boolean): void {
    if (down && !this.virtualDown.has(action)) {
      this.virtualDown.add(action);
      this.edges.add(action);
      this.emit({ actions: [action], source: 'touch', onControl: false, onSlider: false, rested: true, repeat: false });
    } else if (!down) {
      this.virtualDown.delete(action);
    }
  }

  /** A touch button the player pressed or let go (ui/touch.ts's pointer listeners): recorded, then setVirtualButton. */
  touchButton(action: Action, down: boolean): void {
    if (this.replay || down === this.virtualDown.has(action)) return;
    this.live('vbtn', { a: action, d: down });
    this.setVirtualButton(action, down);
  }

  /** The player moved the touch stick (ui/touch.ts): recorded, then setVirtualAxis. */
  touchAxis(x: number, y: number): void {
    if (this.replay || (x === this.virtualAxis.x && y === this.virtualAxis.y)) return;
    this.live('vaxis', { x, y });
    this.setVirtualAxis(x, y);
  }

  /**
   * Read the gamepad once: held buttons, the stick, fresh presses (each press goes to onPress like a key) and the menu
   * repeats of a held direction. The animation-frame loop calls it while a pad is connected, and so does stepPad(); a
   * test driver that sets a pad calls it through window.__gameInput.pollPad(), so the press lands on the next game step.
   * Returns true while a pad is connected.
   */
  pollPad(): boolean {
    const pad = this.readPad();
    const t = gameTime();
    // a read that changes the input state (another pad state, or a menu repeat that is due) is recorded first, once
    // recordingAdapter() made the adapter (dev and playtest builds): a production build does no work for it here
    if (this.recordable) {
      const key = padKey(pad);
      if (!this.replay && (key !== this.lastPad || this.repeatDue(t))) this.live('pad', pad ? { c: true, b: pad.b, a: pad.a } : { c: false });
      this.lastPad = key;
    }
    if (!pad) {
      // Unplugged: whatever it held needs a release after it reconnects.
      for (const a of this.padPrev) {
        this.padUpAt.set(a, t);
        this.padStale.add(a);
      }
      this.padPrev = new Set();
      this.padDown.clear();
      this.padStick.clear();
      this.padAxis.x = this.padAxis.y = 0;
      this.repeatAt.clear();
      return false;
    }
    const held = new Set<Action>();
    for (const [index, acts] of PAD_BUTTONS) if (pad.b.includes(index)) for (const a of acts) held.add(a);
    let ax = pad.a[0];
    let ay = pad.a[1];
    if (Math.hypot(ax, ay) < STICK_DEADZONE) ax = ay = 0;
    this.padAxis.x = ax;
    this.padAxis.y = ay;
    const stick = new Set<Action>();
    if (ax < -STICK_DIGITAL) stick.add('left');
    if (ax > STICK_DIGITAL) stick.add('right');
    if (ay < -STICK_DIGITAL) stick.add('up');
    if (ay > STICK_DIGITAL) stick.add('down');
    const now = new Set([...held, ...stick]);
    if (inputTaken()) {
      // An in-game editor menu or Edit mode has the input: the game steers nothing, and whatever is held now acts
      // again only after a release (the B that closes a menu never also acts in play). Polling goes on.
      this.fault('an in-game editor menu had the gamepad');
      for (const a of now) this.padStale.add(a);
      this.padPrev = now;
      this.padDown.clear();
      this.padStick.clear();
      this.padAxis.x = this.padAxis.y = 0;
      this.repeatAt.clear();
      if (!this.polling) this.startPolling();
      return true;
    }
    for (const a of this.padPrev) if (!now.has(a)) this.padUpAt.set(a, t);
    for (const a of this.padStale) if (!now.has(a)) this.padStale.delete(a);
    for (const a of this.repeatAt.keys()) if (!now.has(a)) this.repeatAt.delete(a);
    const fresh = [...now].filter((a) => !this.padPrev.has(a) && !this.padStale.has(a));
    this.padPrev = now;
    // A button held from the last screen steers nothing until released; a held direction still moves (axis, isDown).
    this.padDown = new Set([...held].filter((a) => !this.padStale.has(a) || DIRECTIONS.includes(a)));
    this.padStick = stick;
    if (fresh.length) {
      // A rewound clock (a restore) never makes a press look mashed.
      const rested = fresh.every((a) => {
        const since = t - (this.padUpAt.get(a) ?? -Infinity);
        return since < 0 || since >= PAD_REST_MS;
      });
      for (const a of fresh) if (DIRECTIONS.includes(a)) this.repeatAt.set(a, t + NAV_REPEAT_DELAY_MS);
      for (const a of fresh) this.edges.add(a);
      this.switchTo('gamepad');
      this.emit({ actions: fresh, source: 'gamepad', onControl: false, onSlider: false, rested, repeat: false });
    }
    this.repeatNav(t);
    if (!this.polling) this.startPolling();
    return true;
  }

  /** Once per game step (main.ts): read the pad while one is connected, so a held direction repeats on game time. */
  stepPad(): void {
    if (this.polling) this.pollPad();
  }

  releaseAll(): void {
    this.keys.clear();
    this.keyScreens.clear();
    this.virtualDown.clear();
    this.virtualAxis.x = this.virtualAxis.y = 0;
    this.padDown.clear();
    this.padStick.clear();
    this.padAxis.x = this.padAxis.y = 0;
    this.repeatAt.clear();
    this.pointer.down = false;
    this.graceKeys.clear();
  }

  /**
   * The playtest kit's input adapter for this module (dev and playtest-mode builds; null in a production build, whose
   * import.meta.env gate leaves all of it out): main.ts gives it to definePlaytest({ input }) with the game's
   * fingerprint and settings. The initial input device is a setting of its own (input.source).
   */
  recordingAdapter(game: GameRecording): RecordingAdapter | null {
    if (!(import.meta.env.DEV || import.meta.env.MODE === 'playtest')) return null;
    this.recordable = true;
    const schema: Record<string, ReplaySetting> = { 'input.source': { type: 'enum', values: [...SOURCES] }, ...(game.settings?.schema ?? {}) };
    // replay one recorded input into the code a live one runs (inside the gate, so a production build has none of it)
    const dispatch = (kind: string, p: Payload, phase: 'between-steps' | 'before-step'): void => {
      switch (kind) {
        case 'key': {
          const code = String(p.c);
          if (p.d === true) this.keyDown(code, p.r === true, p.o === 1 || p.o === 2, p.o === 2);
          else this.keyUp(code, p.m === true);
          return;
        }
        case 'ptr': {
          const r = this.area?.getBoundingClientRect();
          if (!r || !r.width || !r.height) throw new Error('the game area has no size to place the pointer on');
          const type = p.t === 'd' ? 'down' : p.t === 'm' ? 'move' : 'up';
          this.pointerNow({ type, x: r.left + Number(p.x) * r.width, y: r.top + Number(p.y) * r.height, button: Number(p.b), pointerType: String(p.pt), onCanvas: p.c === true });
          return;
        }
        case 'pad': {
          const pad = p.c === true && Array.isArray(p.b) && Array.isArray(p.a) ? { b: p.b.map(Number), a: [axisOf(p.a[0]), axisOf(p.a[1])] as [number, number] } : null;
          this.polling = true;
          // a read the game's own step made is staged for that step; one between steps is made now, as the frame loop made it
          if (phase === 'before-step') this.stagedPads.push(pad);
          else {
            this.replayPad = pad;
            if (!this.pollPad()) this.polling = false;
          }
          return;
        }
        case 'life':
          // away: the player left (flow pauses the run); blur or hidden: everything held is let go
          if (p.t === 'away') this.awayNow();
          else this.releaseAll();
          return;
        case 'vbtn':
          if (!ACTIONS.has(String(p.a))) throw new Error(`a touch button for an unknown action "${String(p.a)}"`);
          this.setVirtualButton(p.a as Action, p.d === true);
          return;
        case 'vaxis':
          this.setVirtualAxis(Number(p.x), Number(p.y));
          return;
        case 'src':
          if (!(SOURCES as readonly unknown[]).includes(p.s)) throw new Error(`an unknown input device "${String(p.s)}"`);
          this.cancelSwitch();
          this.setSource(p.s as InputSource);
          return;
        case 'ctl': {
          const c: ControlInput | null = typeof p.a === 'string' ? { a: p.a } : typeof p.bg === 'string' ? { bg: p.bg } : typeof p.set === 'string' && (typeof p.v === 'number' || typeof p.v === 'boolean') ? { set: p.set, v: p.v } : typeof p.sel === 'string' && typeof p.i === 'number' ? { sel: p.sel, i: p.i } : null;
          if (!c) throw new Error('a control input of no known shape');
          this.controlNow(c);
          return;
        }
        default:
          throw new Error(`an input kind this module does not take: ${kind}`);
      }
    };
    return {
      version: 1,
      name: 'starter-input',
      kinds: ['key', 'ptr', 'pad', 'life', 'vbtn', 'vaxis', 'src', 'ctl'],
      sampled: ['pad'],
      map: { keys: BINDINGS, pad: PAD_BUTTONS },
      // a move's in-between positions do nothing here (the pointer state and the canvas's hover keep the last), and the
      // touch stick only sets its axis
      coalesce: (prev, next, kind) => kind === 'vaxis' || (kind === 'ptr' && prev.t === 'm' && next.t === 'm' && prev.id === next.id && prev.c === next.c && prev.pt === next.pt),
      subscribe: (record, fault) => {
        this.rec = record;
        this.recFault = fault;
        return () => {
          this.rec = null;
          this.recFault = null;
        };
      },
      seen: () => this.liveCount,
      dispatch,
      replaying: (on) => {
        this.replay = on;
        if (on) this.cancelSwitch();
      },
      reset: () => {
        this.releaseAll();
        this.edges.clear();
        this.padPrev = new Set();
        this.padStale.clear();
        this.padUpAt.clear();
        this.replayPad = null;
        this.stagedPads = [];
        this.lastPad = 'none';
        this.bootMove = null;
      },
      settings: {
        schema,
        read: () => ({ 'input.source': this.source, ...(game.settings?.read() ?? {}) }),
        apply: (values) => {
          const { 'input.source': source, ...rest } = values;
          if (typeof source === 'string' && (SOURCES as readonly string[]).includes(source)) this.setSource(source as InputSource);
          if (game.settings && Object.keys(rest).length) game.settings.apply(rest);
        },
      },
      fingerprint: { read: game.fingerprint, ...(game.tolerance ? { tolerance: game.tolerance } : {}) },
    };
  }

  /** The pad as the input reads it: the hardware, or during a replay the recorded one (a step's staged read first). */
  private readPad(): PadState | null {
    if (this.replay) {
      if (this.stagedPads.length) this.replayPad = this.stagedPads.shift() ?? null;
      return this.replayPad;
    }
    const pad = connectedPad();
    if (!pad) return null;
    return { b: PAD_INDICES.filter((i) => pad.buttons[i]?.pressed), a: [axisOf(pad.axes[0]), axisOf(pad.axes[1])] };
  }

  /** A live input that changes the input state: counted, and told to a listening recorder before it acts. */
  private live(kind: string, p: Payload): void {
    this.bootMoveNow();
    this.liveCount += 1;
    this.rec?.(kind, p);
  }

  /** An input a recording cannot keep: a listening recorder ends there with the reason. */
  private fault(reason: string): void {
    this.bootMoveNow();
    this.recFault?.(reason);
  }

  /** A blur or a hidden page lets go of everything held (recorded: a replay lets go at the same point). */
  private lifecycle(t: 'blur' | 'hidden'): void {
    if (this.replay) return;
    this.live('life', { t });
    this.releaseAll();
  }

  private awayNow(): void {
    for (const fn of [...this.awayHandlers]) fn();
  }

  private controlNow(c: ControlInput): void {
    for (const fn of [...this.controlHandlers]) fn(c);
  }

  /** A pointer event on the game area (a press there; a move or release anywhere): recorded when it changes something. */
  private onPointerEvent(e: PointerEvent, type: GamePointer['type']): void {
    if (this.replay) return;
    const onCanvas = this.canvas !== null && e.target instanceof Node && this.canvas.contains(e.target);
    // a touch changes the pointer state nowhere (the touch controls report themselves); it reaches the canvas's handlers
    if (e.pointerType === 'touch' && !(onCanvas && this.pointerHandlers.size)) return;
    const p: GamePointer = { type, x: e.clientX, y: e.clientY, button: e.button, pointerType: e.pointerType, onCanvas };
    // the boot screen (the game still loading): a mouse or pen move waits, and the last one acts once the boot is over
    if (type === 'move' && e.pointerType !== 'touch' && this.current === 'boot') {
      this.bootMove = { p, id: e.pointerId };
      return;
    }
    this.pointerInput(p, e.pointerId);
  }

  /** The player's pointer press, move or release: told to a listening recorder (on the game area, 0..1), then acted on. */
  private pointerInput(p: GamePointer, id: number): void {
    this.bootMoveNow();
    if (this.rec) {
      if (document.pointerLockElement) this.fault('the pointer was locked (pointer lock is not replayable)');
      const r = this.area?.getBoundingClientRect();
      if (r && r.width && r.height) {
        this.live('ptr', { t: p.type[0], x: unit((p.x - r.left) / r.width), y: unit((p.y - r.top) / r.height), b: p.button, pt: p.pointerType, id, ...(p.onCanvas ? { c: true } : {}) });
      } else this.fault('the game area has no size, so the pointer cannot be placed on it');
    } else this.liveCount += 1;
    this.pointerNow(p);
  }

  /** What a pointer event does: the canvas's handlers first, then the mouse or pen pointer state. */
  private pointerNow(p: GamePointer): void {
    if (p.onCanvas) for (const fn of [...this.pointerHandlers]) fn(p);
    if (p.pointerType === 'touch') return;
    if (p.type === 'down') {
      // the game area's press: the main button holds it down
      this.pointer.down = p.button === 0;
      this.pointer.x = p.x;
      this.pointer.y = p.y;
    } else if (p.type === 'move') {
      this.pointer.x = p.x;
      this.pointer.y = p.y;
    } else this.pointer.down = false;
  }

  /** A menu repeat of a held pad direction is due at game time `t` (repeatNav would send one). */
  private repeatDue(t: number): boolean {
    if (this.current === 'play' || this.current === 'boot') return false;
    for (const [, due] of this.repeatAt) if (t >= (due - t > NAV_REPEAT_DELAY_MS ? t + NAV_REPEAT_DELAY_MS : due)) return true;
    return false;
  }

  /**
   * Repeat each held pad direction on a menu: each repeat time that game time has passed sends one navigation press (a
   * long tick sends every one it covered, so a run replays exactly). During play a held direction only steers.
   */
  private repeatNav(t: number): void {
    for (const [a, due] of [...this.repeatAt]) {
      // A rewound clock (a restore) restarts the wait.
      let at = due - t > NAV_REPEAT_DELAY_MS ? t + NAV_REPEAT_DELAY_MS : due;
      while (t >= at && this.repeatAt.has(a) && this.current !== 'play' && this.current !== 'boot') {
        at += NAV_REPEAT_MS;
        this.repeatAt.set(a, at);
        this.emit({ actions: [a], source: 'gamepad', onControl: false, onSlider: false, rested: true, repeat: true });
      }
      // During play the clock runs on without repeats: the next menu screen starts its own wait (setScreen).
      if (this.repeatAt.has(a)) this.repeatAt.set(a, Math.max(at, t));
    }
  }

  /**
   * A touch or a mouse press switches devices once its click has landed: the hint swap reflows the screen (the pause
   * button's key hint, panel hints), and a button must never move under the tap or click that pressed it. A pointer
   * press without a click (a drag on the stick) switches after POINTER_SWITCH_MS.
   */
  private setTouch(on: boolean): void {
    const source: InputSource = on ? 'touch' : 'mouse';
    this.cancelSwitch();
    if (source === this.source) return;
    const apply = (): void => {
      this.cancelSwitch();
      if (this.replay) return;
      // the switch lands on wall time (a click or a timer): recorded where it lands
      this.live('src', { s: source });
      this.setSource(source);
    };
    this.pendingSwitch = apply;
    // Bubble phase on the window: after the clicked control's own handlers.
    window.addEventListener('click', apply);
    this.pendingTimer = window.setTimeout(apply, POINTER_SWITCH_MS);
  }

  private cancelSwitch(): void {
    if (!this.pendingSwitch) return;
    window.removeEventListener('click', this.pendingSwitch);
    window.clearTimeout(this.pendingTimer);
    this.pendingSwitch = null;
  }

  /** A key or pad press switches at once (its control is the focused one, not one under a pointer). */
  private switchTo(source: InputSource): void {
    this.cancelSwitch();
    this.setSource(source);
  }

  private setSource(source: InputSource): void {
    if (source === this.source) return;
    const wasTouch = this.source === 'touch';
    this.source = source;
    for (const fn of this.sourceHandlers) fn(source);
    if (wasTouch !== (source === 'touch')) for (const fn of this.touchHandlers) fn(source === 'touch');
  }

  private emit(p: Omit<Press, 'screen' | 'handled'>): void {
    const press: Press = { ...p, screen: this.current, handled: false };
    // A card or end screen that just opened ignores every press (grace()).
    if (this.graced) press.handled = true;
    for (const fn of press.handled ? [] : [...this.handlers]) {
      fn(press);
      // A handler that changed the screen spent the press: it is never re-dispatched to the new screen.
      if (this.current !== press.screen) press.handled = true;
      if (press.handled) break;
    }
    if (press.handled) for (const a of press.actions) this.edges.delete(a);
  }

  /** A pointer click on a button during play: the button gives the focus up, so Space and Enter stay the game's. */
  private onClick(e: MouseEvent): void {
    // a click made with Enter or Space has detail 0: that control was focused on purpose
    if (this.replay || this.current !== 'play' || !e.detail) return;
    const control = clickable(e.target);
    if (control instanceof HTMLElement) control.blur();
  }

  /** While a recorder listens, a click on a control it cannot replay (no data-action, data-setting or data-replay) ends it. */
  private onAnyClick(e: MouseEvent): void {
    if (this.replay || !this.rec || !(e.target instanceof Element)) return;
    const control = e.target.closest('button, input, select, textarea, a[href], summary, [role="button"]');
    if (control && !control.closest('[data-action], [data-setting], [data-replay]')) this.fault('a click on a control a replay cannot reach (it has no data-replay id)');
  }

  private onKey(e: KeyboardEvent, down: boolean): void {
    if (this.replay) return;
    // an in-game editor menu has the keys (a key-up still lands, so nothing stays held)
    if (down && inputTaken()) return;
    // a key typed into a text field acts as before but is never recorded: a recording ends there
    const typing = isEditable(e);
    if (!down) {
      const from = this.keyScreens.get(e.code);
      // Released on a focused button after the screen changed: that key belongs to the old screen.
      if (from !== undefined && from !== this.current && ACTIVATE_KEYS.has(e.code) && isClickable(e.target)) e.preventDefault();
      // Held or pressed during a grace: its key-up never clicks the card's focused button (Space clicks on key-up).
      if (this.graceKeys.has(e.code)) e.preventDefault();
      const meta = e.key === 'Meta';
      if (!meta && !this.keys.has(e.code) && !this.graceKeys.has(e.code)) return;
      if (typing) this.fault(TYPING);
      else this.live('key', { c: e.code, d: false, ...(meta ? { m: true } : {}) });
      this.keyUp(e.code, meta);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const onControl = isControl(e.target);
    // Play has no Tab stop: a Tab outside a control would move the focus to the browser toolbar, and the keys with it.
    if (e.code === 'Tab' && this.current === 'play' && !onControl) e.preventDefault();
    if (!CODE_ACTIONS.has(e.code)) return;
    if (!onControl && PREVENT_DEFAULT.has(e.code)) e.preventDefault();
    // A held Enter or Space never clicks a focused button again.
    if (e.repeat && ACTIVATE_KEYS.has(e.code) && isClickable(e.target)) e.preventDefault();
    // During a grace, Enter never clicks the card's focused button (it clicks on key-down); emit() drops the press.
    if (!e.repeat && this.graced && ACTIVATE_KEYS.has(e.code) && isClickable(e.target)) e.preventDefault();
    // a repeat of a key already held changes nothing
    if (e.repeat && this.keys.has(e.code) && this.keyScreens.has(e.code)) return;
    const onSlider = e.target instanceof HTMLInputElement && e.target.type === 'range';
    if (typing) this.fault(TYPING);
    else this.live('key', { c: e.code, d: true, ...(e.repeat ? { r: true } : {}), ...(onControl ? { o: onSlider ? 2 : 1 } : {}) });
    this.keyDown(e.code, e.repeat, onControl, onSlider, e);
  }

  /** A key goes down (a live key, or a replayed one): held, and a first press switches to the keyboard and is emitted. */
  private keyDown(code: string, repeat: boolean, onControl: boolean, onSlider: boolean, event?: KeyboardEvent): void {
    const actions = CODE_ACTIONS.get(code);
    if (!actions) return;
    this.keys.add(code);
    if (!repeat || !this.keyScreens.has(code)) this.keyScreens.set(code, this.current);
    if (repeat) return;
    // A bound key switches to keyboard play: the touch controls hide and the key hints show.
    this.switchTo('keyboard');
    if (this.graced) this.graceKeys.add(code);
    for (const a of actions) this.edges.add(a);
    this.emit({ actions, source: 'keyboard', onControl, onSlider, event, rested: true, repeat: false });
  }

  /** A key comes up: no longer held. macOS sends no key-up for a key released while Cmd is held: Cmd's key-up releases every held key (one still held is back with its next auto-repeat). */
  private keyUp(code: string, meta: boolean): void {
    this.keys.delete(code);
    this.keyScreens.delete(code);
    this.graceKeys.delete(code);
    if (meta) {
      this.keys.clear();
      this.keyScreens.clear();
    }
  }

  /** Read the pad once per animation frame while one is connected (pollPad() starts it too). */
  private startPolling(): void {
    if (this.polling) return;
    this.polling = true;
    // a replay reads the pad only where the recording did: no frame loop of its own
    if (this.replay) return;
    const tick = (): void => {
      if (this.replay) return;
      if (!this.pollPad()) {
        this.polling = false;
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
}

export const input = new Input();
