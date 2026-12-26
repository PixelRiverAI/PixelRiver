// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Unified input: the game's actions (core/controls.ts) over keyboard, mouse, touch and gamepad. Game code reads
// input.axis(), input.isDown(a) and input.pressed(a) in its update; main.ts calls input.endFrame() after it.
//
// One press does one action:
// - Each press goes to the onPress handlers once, in the order they registered (core/flow.ts first). The one that acts
//   sets `p.handled = true`; a handler that changes the screen spends the press too. Later handlers and input.pressed()
//   never see a spent press, so the Enter that resumes never also fires the game's action.
// - A screen change clears every press still pending. A key or button held across it counts again only once released and
//   pressed again (the Space that started the run never also fires); a held direction keeps steering.
// - An end screen or card that opens during play calls input.grace(): for CARD_GRACE_MS of game time every press is
//   dropped, so a button mashed as it appears never skips it.
// A game's own key handler acts only on its own screen and claims what it uses:
//   input.onPress((p) => {
//     if (p.handled || p.screen !== 'play' || !p.actions.includes('confirm')) return;
//     selectTile();
//     p.handled = true;
//   });
// input.lastSource is the device of the latest press. The pad is read once per animation frame, once per game step
// (input.step()) and by window.__gameInput.pollPad(), which a test driver calls. A held direction repeats on the menus,
// keyboard and pad alike, as presses with `repeat: true`, for navigation only.
// On a menu the keys never click an element by themselves: ui/menu.ts presses the focused thing, whatever it is made of,
// so every device goes through one path. During play Tab does nothing outside a control, and a button clicked with a
// pointer gives the browser's focus up, so the next Space is the game's.
// Rebinding: input.listen(action, done) gives the next key or pad button to an action; the player's own keys live in the
// save. input.nameOf(action) is what to print in a hint for the device in the player's hands. Off the play screen the
// arrows, Enter, Space, Escape, the d-pad, A and B keep their first meaning whatever the run's keys are (menusOf), so no
// rebind can lock the menus, or the way to undo it.
//
// Recording (dev and playtest builds): each kind of input changes the state in one place, which tells a recorder first
// and which a replay calls again: keys (by KeyboardEvent.code, never typed text), the pointer on the game area
// (input.onPointer), the touch controls, the pad as polled, a blur or hidden page, the device switch and the menus'
// controls (input.control). Typing in a field, a rebind, pointer lock and a click on a control without a replay id end a
// recording. While the boot screen shows, a mouse move waits and the last one acts once the boot is over.

import { BINDINGS, PAD_BUTTONS, type Action } from './controls';
import type { Screen } from './flow';
import { now as gameTime } from './kit';
import { store, type Rebound } from './save';
import type { Box } from '../ui/focus';

/**
 * True while an in-game editor menu or Edit mode has the input. The playtest kit's editor UI publishes this hook (dev
 * builds, and shipped editor UI); without it the answer is always false. Read through the hook, never an import, so
 * every starter shares this module.
 */
function inputTaken(): boolean {
  const hook: unknown = Reflect.get(globalThis, Symbol.for('game-editor.input-taken'));
  return typeof hook === 'function' && Boolean(hook());
}

export type { Action };
export type InputSource = 'keyboard' | 'mouse' | 'touch' | 'gamepad';

export interface Press {
  readonly actions: readonly Action[];
  readonly source: InputSource;
  /** A key the browser itself acts on, on a focused control that is no part of the game's screens: Enter on a link, an arrow on a slider. */
  readonly onControl: boolean;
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
  /** The pointer is over the canvas onPointer was given. An `up` without it let go elsewhere, or the system took the pointer: put back what was held. */
  readonly onCanvas: boolean;
}

/** What a menu tells the input (ui/menu.ts): an action pressed, a value set, the focus moved (its place and its id). */
export type ControlInput = { readonly a: string } | { readonly set: string; readonly v: number | boolean } | { readonly sel: string; readonly i: number };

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

const ACTIONS = Object.keys(BINDINGS) as Action[];
const SOURCES: readonly InputSource[] = ['keyboard', 'mouse', 'touch', 'gamepad'];
/** The menus' own actions share their keys and buttons with the game's: no rebind takes one from them. */
const MENU_ONLY: readonly Action[] = ['confirm', 'back'];
/** Actions the run needs, not the game: one that loses its key to a rebind goes without, it never gets a game key. */
const RUN_ONLY: readonly Action[] = ['pause', 'restart', 'mute'];
/** The keys of the browser and the system, and Escape. */
const RESERVED = /^(?:Escape|Tab|ContextMenu|PrintScreen|Meta|OS|F\d)/;
/** What a rebind never takes, moves or hands on. Escape and Start cancel one, pause the run and lead back, always. */
const reserved = (x: string | number): boolean => (typeof x === 'number' ? x === 9 : RESERVED.test(x));
const PAD_NAMES = {
  xbox: ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'LS', 'RS', 'D-pad up', 'D-pad down', 'D-pad left', 'D-pad right'],
  playstation: ['✕', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'Create', 'Options', 'L3', 'R3', 'D-pad up', 'D-pad down', 'D-pad left', 'D-pad right'],
};
const KEY_NAMES: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc', ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Ctrl', ControlRight: 'Ctrl', AltLeft: 'Alt', AltRight: 'Alt' };

/** Each action's keys and pad buttons, the player's own first. */
type Table = { keys: Record<Action, string[]>; pad: Record<Action, number[]> };

export const DIRECTIONS: readonly Action[] = ['left', 'right', 'up', 'down'];

/** The defaults with the player's own keys and buttons over them; what one action was given leaves the others. */
function tableOf(own = store.data.rebound): Table {
  const table: Table = {
    keys: Object.fromEntries(ACTIONS.map((a) => [a, [...BINDINGS[a]]])) as Table['keys'],
    pad: Object.fromEntries(ACTIONS.map((a) => [a, PAD_BUTTONS.filter(([, acts]) => acts.includes(a)).map(([i]) => i)])) as Table['pad'],
  };
  const lay = <T extends string | number>(lists: Record<Action, T[]>, given: Record<string, T>): void => {
    const mine = ACTIONS.filter((a) => given[a] !== undefined && !reserved(given[a]));
    for (const a of mine) lists[a] = [given[a], ...lists[a].filter((x, i) => x !== given[a] && (i > 0 || reserved(x)))];
    for (const a of mine) for (const b of ACTIONS) if (b !== a && !MENU_ONLY.includes(b)) lists[b] = lists[b].filter((x) => x !== given[a]);
  };
  lay(table.keys, own.keys);
  lay(table.pad, own.pad);
  return table;
}

/**
 * What the keys and buttons mean off the play screen: the run's, but the stock ones that press, go back and move the focus
 * (each direction's first) do that and nothing the player gave them. With the stock keys it is the same table.
 */
function menusOf(run: Table): Table {
  const stock = tableOf({ keys: {}, pad: {} });
  const lay = <T>(mine: Record<Action, T[]>, was: Record<Action, T[]>): Record<Action, T[]> => {
    const presses = [...was.confirm, ...was.back];
    const first = (a: Action): T[] => was[a].filter((x) => !presses.includes(x)).slice(0, 1);
    const kept = [...presses, ...DIRECTIONS.flatMap(first)];
    const list = (a: Action): T[] => {
      const steers = DIRECTIONS.includes(a);
      const own = mine[a].filter((x) => !kept.includes(x) || (!steers && was[a].includes(x)));
      return [...new Set([...(steers ? first(a) : MENU_ONLY.includes(a) ? was[a] : []), ...own])];
    };
    return Object.fromEntries(ACTIONS.map((a) => [a, list(a)])) as Record<Action, T[]>;
  };
  return { keys: lay(run.keys, stock.keys), pad: lay(run.pad, stock.pad) };
}

function unknownAction(a: unknown): never {
  throw new Error(`a touch button for an unknown action "${String(a)}"`);
}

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

/** Whether the browser itself acts on this key on the control it is on: Enter and Space press it, the arrows move a slider or a choice. */
function browserTakes(target: EventTarget | null, code: string): boolean {
  if (!isControl(target)) return false;
  return ACTIVATE_KEYS.has(code) || (code.startsWith('Arrow') && (target as Element).closest('input[type="range"], input[type="radio"]') !== null);
}

/** The game's own screens (ui/menu.ts presses what is in them; the browser never does it by itself). */
function onScreen(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-screen], [data-show]') !== null;
}

function editorPointer(e: PointerEvent): boolean {
  return e.target instanceof Element && e.target.hasAttribute?.('data-editor-ui');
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

/** The first connected gamepad. The browser may supply fresh objects on every poll. */
function connectedPad(): { pad: Gamepad; slot: number } | null {
  try {
    const pads = navigator.getGamepads?.() ?? [];
    for (let i = 0; i < pads.length; i++) {
      const pad = pads[i];
      if (pad?.connected) return { pad, slot: pad.index ?? i };
    }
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
  /** What the player's keys and buttons do in the run, and off the play screen. */
  private run = tableOf();
  private menus = menusOf(this.run);
  private runCodes = new Map<string, Action[]>();
  private menuCodes = new Map<string, Action[]>();
  /** The pad buttons an action uses, and those held at the last read. */
  private padButtons: number[] = [];
  private padHeld: number[] = [];
  private rebinding: { action: Action; done: (bound: boolean) => void; padRested: boolean } | null = null;
  private bindHandlers = new Set<() => void>();
  /** The keyboard's own letters where the browser tells them (an AZERTY KeyQ prints A). */
  private layout: ReadonlyMap<string, string> | null = null;
  /** Mouse or pen held down on the game area, in CSS client pixels. In play they press no action: the game says what they do. */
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
  /** A new device may already have A or a direction held. Wait for rest before interpreting any input. */
  private padOwner: { slot: number; id: string; mapping: GamepadMappingType } | null = null;
  private waitForRest = false;
  private diagnostic = false;
  /** Game time each held pad direction repeats next on a menu, and each held key's. */
  private repeatAt = new Map<Action, number>();
  private keyRepeatAt = new Map<Action, number>();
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

  /** The keys and buttons as the screen that is on takes them. */
  private get table(): Table {
    return this.current === 'play' ? this.run : this.menus;
  }

  private get codes(): ReadonlyMap<string, Action[]> {
    return this.current === 'play' ? this.runCodes : this.menuCodes;
  }

  /** True while the player is on touch: on touch devices (coarse pointer) until a key, pad or mouse press, and after any touch. */
  get touch(): boolean {
    return this.source === 'touch';
  }

  /** The device of the latest press: a key, a mouse click, a touch or a pad button. */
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
    // What the pad holds now belongs to the old screen, also where a button does something else on the new one: it needs a
    // release before it acts again.
    for (const a of ACTIONS) if (this.padPrev.has(a) || [this.run, this.menus].some((t) => t.pad[a].some((i) => this.padHeld.includes(i)))) this.padStale.add(a);
    for (const a of this.padStale) if (!DIRECTIONS.includes(a)) this.padDown.delete(a);
    this.repeatAt.clear();
    this.keyRepeatAt.clear();
    this.stopListening(false);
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
    this.mapCodes();
    this.readLayout();
    try {
      this.source = matchMedia('(pointer: coarse)').matches ? 'touch' : 'keyboard';
    } catch {
      this.source = 'keyboard';
    }
    window.addEventListener('keydown', (e) => this.onKey(e, true));
    window.addEventListener('keyup', (e) => this.onKey(e, false));
    window.addEventListener('game-editor-input-taken', () => {
      if (this.replay) return;
      this.fault('an in-game editor took the input');
      this.releaseAll();
      this.edges.clear();
      this.cancelSwitch();
    });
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
      if (!this.replay && !inputTaken() && !editorPointer(e)) this.setTouch(e.pointerType === 'touch');
    }, { capture: true, passive: true });
    gameArea.addEventListener('pointerdown', (e) => this.onPointerEvent(e, 'down'));
    window.addEventListener('pointermove', (e) => this.onPointerEvent(e, 'move'), { passive: true });
    window.addEventListener('pointerup', (e) => this.onPointerEvent(e, 'up'));
    window.addEventListener('pointercancel', (e) => {
      if (this.pointer.down || e.pointerType === 'touch') this.onPointerEvent(e, 'up');
    });
    gameArea.addEventListener('contextmenu', (e) => e.preventDefault());
    // no browser gesture on the game: a fling after a swipe would swallow the click of the next tap
    gameArea.addEventListener('touchstart', (e) => {
      if (!isControl(e.target)) e.preventDefault();
    }, { passive: false });
    window.addEventListener('gamepadconnected', () => {
      if (!this.replay) this.startPolling();
    });
    window.addEventListener('gamepaddisconnected', (e) => {
      if (this.replay) return;
      // A slot can already be occupied again when the disconnect arrives, even by the same model.
      if (this.padOwner && e.gamepad?.index === this.padOwner.slot && connectedPad()) this.waitForRest = true;
      this.pollPad();
    });
    // Play can borrow just this device class. Its diagnostic and the in-game editor must not both handle Start.
    if (window.frameElement?.getAttribute('data-pr-play') === '1') {
      Reflect.set(window, Symbol.for('game-editor.pad-diagnostic'), (active: boolean): boolean => {
        if (typeof active !== 'boolean' || (active && this.replay)) return false;
        const overlay: unknown = Reflect.get(window, Symbol.for('game-editor.overlay-pad'));
        if (typeof overlay === 'function') overlay(active);
        if (this.diagnostic === active) return true;
        this.diagnostic = active;
        Reflect.set(window, Symbol.for('game-editor.pad-borrowed'), active);
        this.waitForRest = true;
        if (!this.replay) this.pollPad();
        return true;
      });
    }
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
    for (const code of this.table.keys[action]) if (this.keys.has(code) && (direction || this.keyScreens.get(code) === this.current)) return true;
    return false;
  }

  /** Pressed since the last endFrame(). */
  pressed(action: Action): boolean {
    return this.edges.has(action);
  }

  /**
   * Movement vector from every source, length <= 1 (x right, y down). A mouse steers only what comes to it: give `box`, where
   * the steered thing is on the page (the stage's boxOf()), and a held mouse button leads it there, slower as it arrives.
   */
  axis(box: Box | null = null): { x: number; y: number } {
    let x = (this.buttonDown('right') ? 1 : 0) - (this.buttonDown('left') ? 1 : 0) + this.padAxis.x + this.virtualAxis.x;
    let y = (this.buttonDown('down') ? 1 : 0) - (this.buttonDown('up') ? 1 : 0) + this.padAxis.y + this.virtualAxis.y;
    if (box && this.pointer.down) {
      const to = { x: this.pointer.x - box.x - box.w / 2, y: this.pointer.y - box.y - box.h / 2 };
      const far = Math.max(Math.hypot(to.x, to.y), box.w, box.h, 1);
      x += to.x / far;
      y += to.y / far;
    }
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

  // --- the player's own keys and buttons -------------------------------------------------------------

  /**
   * What to print in a hint for `action`: its key, its pad button or, on touch, '' (the touch control is on the screen).
   * ui/menu.ts writes it into every [data-key="<action>"] element and keeps it right through a rebind and a new device.
   * On a pad a direction is named by its button: the left stick steers too, always.
   */
  nameOf(action: Action, source: InputSource = this.source): string {
    if (source === 'touch') return '';
    if (source === 'gamepad') {
      const button = this.run.pad[action][0];
      return button === undefined ? '' : (PAD_NAMES[/dualsense|dualshock|playstation|054c/i.test(this.padOwner?.id ?? '') ? 'playstation' : 'xbox'][button] ?? `Button ${button}`);
    }
    const code = this.run.keys[action][0];
    if (code === undefined) return '';
    return KEY_NAMES[code] ?? this.layout?.get(code)?.toUpperCase() ?? code.replace(/^(?:Key|Digit)/, '').replace(/([a-z])([A-Z0-9])/g, '$1 $2');
  }

  /**
   * Give `action` the next key or pad button the player presses, saved for good; `done(bound)` follows. Escape, Start, a
   * pointer press or a screen change cancels. An action that loses its first key to this one gets this one's old key
   * (Escape and Start stay where they are); a change that would leave it with none is refused.
   */
  listen(action: Action, done: (bound: boolean) => void): void {
    this.stopListening(false);
    this.fault('the player changed the controls (a rebind is not replayable)');
    this.rebinding = { action, done, padRested: false };
    this.tellBind();
  }

  /** The action a rebind waits for, or null. */
  get listening(): Action | null {
    return this.rebinding?.action ?? null;
  }

  stopListening(bound: boolean): void {
    const r = this.rebinding;
    if (!r) return;
    this.rebinding = null;
    // the button that was given, or that cancelled, acts again only after a release
    if (connectedPad()?.pad.buttons.some((b) => b.pressed)) this.waitForRest = true;
    this.tellBind();
    r.done(bound);
  }

  /** Give every action its default keys and buttons back. */
  resetBindings(): void {
    this.keep({ keys: {}, pad: {} });
  }

  /** Called when a rebind starts or ends, and whenever the names of the keys and buttons change: draw them again. */
  onBind(fn: () => void): () => void {
    this.bindHandlers.add(fn);
    return () => this.bindHandlers.delete(fn);
  }

  private bind(kind: 'keys' | 'pad', value: string | number): void {
    const action = this.rebinding?.action;
    if (!action) return;
    const own: Rebound = { keys: { ...store.data.rebound.keys }, pad: { ...store.data.rebound.pad } };
    const lists: Record<Action, Array<string | number>> = this.run[kind];
    const given: Record<string, string | number> = own[kind];
    const before = lists[action][0];
    const loser = ACTIONS.find((a) => a !== action && !MENU_ONLY.includes(a) && !RUN_ONLY.includes(a) && lists[a][0] === value);
    for (const [a, v] of Object.entries(given)) if (v === value) delete given[a];
    given[action] = value;
    if (loser) {
      const spare = before !== undefined && !reserved(before) ? before : tableOf(own)[kind][loser].length ? undefined : lists[action].find((x) => x !== value && !reserved(x));
      if (spare !== undefined) given[loser] = spare;
      if (!tableOf(own)[kind][loser].length) return this.stopListening(false);
    }
    this.switchTo(kind === 'pad' ? 'gamepad' : 'keyboard');
    this.keep(own);
    this.stopListening(true);
  }

  private keep(own: Rebound): void {
    store.data.rebound = own;
    store.persist();
    this.run = tableOf(own);
    this.menus = menusOf(this.run);
    this.mapCodes();
    this.tellBind();
  }

  private tellBind(): void {
    for (const fn of [...this.bindHandlers]) fn();
  }

  private mapCodes(): void {
    for (const [codes, table] of [[this.runCodes, this.run], [this.menuCodes, this.menus]] as const) {
      codes.clear();
      for (const a of ACTIONS) for (const code of table.keys[a]) codes.set(code, [...(codes.get(code) ?? []), a]);
    }
    this.padButtons = [...new Set(ACTIONS.flatMap((a) => [...this.run.pad[a], ...this.menus.pad[a]]))].sort((a, b) => a - b);
  }

  private readLayout(): void {
    const keyboard: unknown = Reflect.get(navigator, 'keyboard');
    const read: unknown = keyboard && typeof keyboard === 'object' ? Reflect.get(keyboard, 'getLayoutMap') : null;
    if (typeof read !== 'function') return;
    void Promise.resolve(read.call(keyboard)).then((map: unknown) => {
      if (!(map instanceof Object && 'get' in map)) return;
      this.layout = map as ReadonlyMap<string, string>;
      this.tellBind();
    }).catch(() => undefined); // a frame without the permission keeps the plain names
  }

  /** The menus listen here for their controls (ui/menu.ts): what control() hands on. Returns an unsubscribe function. */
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
   * A control of a menu was used (ui/menu.ts): handed to the onControl listeners, which act on it. `byPlayer` (the DOM event's isTrusted): the player's own input, recorded
   * first (and ignored during a replay, which hands the recorded one over); false: the game caused it (a pad confirm
   * that activates a button, a slider the game steps), which a replay causes again: acted on, never recorded.
   */
  control(c: ControlInput, byPlayer = true): void {
    if (byPlayer) {
      if (this.replay || inputTaken()) return;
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
      this.emit({ actions: [action], source: 'touch', onControl: false, rested: true, repeat: false });
    } else if (!down) {
      this.virtualDown.delete(action);
    }
  }

  /** A touch button the player pressed or let go (ui/touch.ts's pointer listeners): recorded, then setVirtualButton. */
  touchButton(action: Action, down: boolean): void {
    if (this.replay || (down && inputTaken()) || down === this.virtualDown.has(action)) return;
    this.live('vbtn', { a: action, d: down });
    this.setVirtualButton(action, down);
  }

  /** The player moved the touch stick (ui/touch.ts): recorded, then setVirtualAxis. */
  touchAxis(x: number, y: number): void {
    if (this.replay || ((x || y) && inputTaken()) || (x === this.virtualAxis.x && y === this.virtualAxis.y)) return;
    this.live('vaxis', { x, y });
    this.setVirtualAxis(x, y);
  }

  /**
   * Read the gamepad once: held buttons, the stick, fresh presses (each press goes to onPress like a key) and the menu
   * repeats of a held direction. The animation-frame loop calls it while a pad is connected, and so does step(); a
   * test driver that sets a pad calls it through window.__gameInput.pollPad(), so the press lands on the next game step.
   * Returns true while a pad is connected.
   */
  pollPad(): boolean {
    if (this.rebinding && !this.replay) return this.listenPad();
    const pad = this.readPad();
    this.padHeld = pad?.b ?? [];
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
    for (const a of ACTIONS) if (this.table.pad[a].some((i) => pad.b.includes(i))) held.add(a);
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
      this.waitForRest = true;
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
      this.emit({ actions: fresh, source: 'gamepad', onControl: false, rested, repeat: false });
    }
    this.repeatNav(this.repeatAt, 'gamepad', t);
    if (!this.polling) this.startPolling();
    return true;
  }

  /** Once per game step (flow.step()): read the pad while one is connected, and repeat a held direction on game time. */
  step(): void {
    if (this.polling) this.pollPad();
    this.repeatNav(this.keyRepeatAt, 'keyboard', gameTime());
  }

  /** While a rebind waits: the first button pressed after a rest is the new one; Start (Options) cancels. */
  private listenPad(): boolean {
    const live = connectedPad();
    const r = this.rebinding;
    if (!live || !r) return false;
    const button = live.pad.buttons.findIndex((b, i) => i < 16 && b.pressed);
    if (button < 0) r.padRested = true;
    else if (r.padRested) {
      if (button === 9) this.stopListening(false);
      else this.bind('pad', button);
    }
    return true;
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
    this.keyRepeatAt.clear();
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
          if (p.d === true) this.keyDown(code, p.r === true, p.o === 1);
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
          this.setVirtualButton(ACTIONS.find((a) => a === p.a) ?? unknownAction(p.a), p.d === true);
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
          const c: ControlInput | null = typeof p.a === 'string' ? { a: p.a } : typeof p.set === 'string' && (typeof p.v === 'number' || typeof p.v === 'boolean') ? { set: p.set, v: p.v } : typeof p.sel === 'string' && typeof p.i === 'number' ? { sel: p.sel, i: p.i } : null;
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
      name: 'toolkit-input',
      kinds: ['key', 'ptr', 'pad', 'life', 'vbtn', 'vaxis', 'src', 'ctl'],
      sampled: ['pad'],
      map: this.run, // a player's own keys make another map: such a recording replays only where they are set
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
    const live = connectedPad();
    if (!live) return null;
    const { pad, slot } = live;
    const old = this.padOwner;
    if (!old || old.slot !== slot || old.id !== pad.id || old.mapping !== pad.mapping) {
      if (old) this.waitForRest = true;
      this.padOwner = { slot, id: pad.id, mapping: pad.mapping };
    }
    const b = this.padButtons.filter((i) => pad.buttons[i]?.pressed);
    const a: [number, number] = [axisOf(pad.axes[0]), axisOf(pad.axes[1])];
    // Filter before recording. A replay sees the same releases, edges and repeat clock with no hardware identity.
    if (this.diagnostic || this.waitForRest) {
      this.waitForRest = this.diagnostic || b.length > 0 || Math.hypot(...a) >= STICK_DEADZONE;
      return { b: [], a: [0, 0] };
    }
    return { b, a };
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
    if (inputTaken() || editorPointer(e)) {
      if (type === 'up') this.pointer.down = false;
      return;
    }
    const over = this.canvas !== null && e.target instanceof Node && this.canvas.contains(e.target);
    // A cancellation lets go of the pointer in replay too, without clicking or dropping on the canvas.
    const onCanvas = over && e.type !== 'pointercancel';
    // a touch changes the pointer state nowhere (the touch controls report themselves); it reaches the canvas's handlers
    if (e.pointerType === 'touch' && !(over && this.pointerHandlers.size)) return;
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
    for (const fn of [...this.pointerHandlers]) fn(p);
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
   * Repeat each held direction on a menu: each repeat time that game time has passed sends one navigation press (a long
   * tick sends every one it covered, so a run replays exactly). During play a held direction only steers.
   */
  private repeatNav(held: Map<Action, number>, source: InputSource, t: number): void {
    for (const [a, due] of [...held]) {
      // A rewound clock (a restore) restarts the wait.
      let at = due - t > NAV_REPEAT_DELAY_MS ? t + NAV_REPEAT_DELAY_MS : due;
      while (t >= at && held.has(a) && this.current !== 'play' && this.current !== 'boot') {
        at += NAV_REPEAT_MS;
        held.set(a, at);
        this.emit({ actions: [a], source, onControl: false, rested: true, repeat: true });
      }
      // During play the clock runs on without repeats: the next menu screen starts its own wait (setScreen).
      if (held.has(a)) held.set(a, Math.max(at, t));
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
    // An end screen or card that just opened ignores every press (grace()).
    if (this.graced) press.handled = true;
    for (const fn of press.handled ? [] : [...this.handlers]) {
      fn(press);
      // A handler that changed the screen spent the press: it is never re-dispatched to the new screen.
      if (this.current !== press.screen) press.handled = true;
      if (press.handled) break;
    }
    if (press.handled) for (const a of press.actions) this.edges.delete(a);
  }

  /**
   * A pointer click on a button or slider during play, or on one that is no part of a screen: it gives the browser's focus
   * up, so the next key is the game's, or presses the thing the menu marks.
   */
  private onClick(e: MouseEvent): void {
    // a click made with Enter or Space has detail 0: that control was focused on purpose
    if (this.replay || !e.detail || (this.current !== 'play' && onScreen(e.target))) return;
    const control = clickable(e.target) ?? (e.target instanceof Element ? e.target.closest('input[type="range"]') : null);
    if (control instanceof HTMLElement) control.blur();
  }

  /** While a recorder listens, a click on a control it cannot replay (none of these attributes) ends it. */
  private onAnyClick(e: MouseEvent): void {
    if (this.replay || !this.rec || !(e.target instanceof Element)) return;
    const control = e.target.closest('button, input, select, textarea, a[href], summary, [role="button"]');
    if (control && !control.closest('[data-action], [data-setting], [data-rebind], [data-replay]')) this.fault('a click on a control a replay cannot reach (it has no data-replay id)');
  }

  private onKey(e: KeyboardEvent, down: boolean): void {
    if (this.replay) return;
    // an in-game editor menu has the keys (a key-up still lands, so nothing stays held)
    if (down && inputTaken()) return;
    if (this.rebinding && down) {
      e.preventDefault();
      // the Enter that opened the rebind may still be held
      if (e.repeat) return;
      if (e.code === 'Escape') this.stopListening(false);
      else if (!RESERVED.test(e.code)) this.bind('keys', e.code);
      return;
    }
    // A key typed in a field belongs to the field. Neither its value nor the key is recorded.
    const typing = isEditable(e);
    if (typing) {
      this.fault(TYPING);
      if (!down) this.keyUp(e.code, e.key === 'Meta');
      return;
    }
    // On the game's screens Enter and Space never click by themselves: the press reaches ui/menu.ts instead.
    const own = onScreen(e.target);
    if (own && ACTIVATE_KEYS.has(e.code)) e.preventDefault();
    if (!down) {
      const from = this.keyScreens.get(e.code);
      // Released on a focused button after the screen changed: that key belongs to the old screen.
      if (from !== undefined && from !== this.current && ACTIVATE_KEYS.has(e.code) && isClickable(e.target)) e.preventDefault();
      // Held or pressed during a grace: its key-up never clicks the card's focused button (Space clicks on key-up).
      if (this.graceKeys.has(e.code)) e.preventDefault();
      const meta = e.key === 'Meta';
      if (!meta && !this.keys.has(e.code) && !this.graceKeys.has(e.code)) return;
      this.live('key', { c: e.code, d: false, ...(meta ? { m: true } : {}) });
      this.keyUp(e.code, meta);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const onControl = !own && browserTakes(e.target, e.code);
    // Play has no Tab stop: a Tab outside a control would move the focus to the browser toolbar, and the keys with it.
    if (e.code === 'Tab' && this.current === 'play' && (own || !isControl(e.target))) e.preventDefault();
    if (!this.codes.has(e.code)) return;
    if (!onControl && PREVENT_DEFAULT.has(e.code)) e.preventDefault();
    // A held Enter or Space never clicks a focused button again.
    if (e.repeat && ACTIVATE_KEYS.has(e.code) && isClickable(e.target)) e.preventDefault();
    // During a grace, Enter never clicks the card's focused button (it clicks on key-down); emit() drops the press.
    if (!e.repeat && this.graced && ACTIVATE_KEYS.has(e.code) && isClickable(e.target)) e.preventDefault();
    // a repeat of a key already held changes nothing
    if (e.repeat && this.keys.has(e.code) && this.keyScreens.has(e.code)) return;
    this.live('key', { c: e.code, d: true, ...(e.repeat ? { r: true } : {}), ...(onControl ? { o: 1 } : {}) });
    this.keyDown(e.code, e.repeat, onControl, e);
  }

  /** A key goes down (a live key, or a replayed one): held, and a first press switches to the keyboard and is emitted. */
  private keyDown(code: string, repeat: boolean, onControl: boolean, event?: KeyboardEvent): void {
    const actions = this.codes.get(code);
    if (!actions) return;
    this.keys.add(code);
    if (!repeat || !this.keyScreens.has(code)) this.keyScreens.set(code, this.current);
    if (repeat) return;
    // A bound key switches to keyboard play: the touch controls hide and the key hints show.
    this.switchTo('keyboard');
    if (this.graced) this.graceKeys.add(code);
    for (const a of actions) this.edges.add(a);
    for (const a of actions) if (DIRECTIONS.includes(a)) this.keyRepeatAt.set(a, gameTime() + NAV_REPEAT_DELAY_MS);
    this.emit({ actions, source: 'keyboard', onControl, event, rested: true, repeat: false });
  }

  /** A key comes up: no longer held. macOS sends no key-up for a key released while Cmd is held: Cmd's key-up releases every held key (one still held is back with its next auto-repeat). */
  private keyUp(code: string, meta: boolean): void {
    this.keys.delete(code);
    this.keyScreens.delete(code);
    this.graceKeys.delete(code);
    for (const a of this.codes.get(code) ?? []) this.keyRepeatAt.delete(a);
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
