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

const CODE_ACTIONS = new Map<string, Action[]>();
for (const [action, codes] of Object.entries(BINDINGS) as [Action, readonly string[]][]) {
  for (const code of codes) CODE_ACTIONS.set(code, [...(CODE_ACTIONS.get(code) ?? []), action]);
}

export const DIRECTIONS: readonly Action[] = ['left', 'right', 'up', 'down'];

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

/** The first connected gamepad, or null. */
function connectedPad(): Gamepad | null {
  try {
    for (const p of navigator.getGamepads ? navigator.getGamepads() : []) if (p && p.connected) return p;
  } catch {
    // getGamepads can throw where the Gamepad API is blocked (permissions policy)
  }
  return null;
}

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
    try {
      this.source = matchMedia('(pointer: coarse)').matches ? 'touch' : 'keyboard';
    } catch {
      this.source = 'keyboard';
    }
    window.addEventListener('keydown', (e) => this.onKey(e, true));
    window.addEventListener('keyup', (e) => this.onKey(e, false));
    // Bubble phase on the window: after the clicked control's own handlers (one that left play keeps its focus).
    window.addEventListener('click', (e) => this.onClick(e));
    window.addEventListener('blur', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.releaseAll();
    });
    // On pointerup, after the press has picked its target: switching on pointerdown reflowed the menu (touch hints and
    // layout) under a mouse click at phone sizes before the click landed.
    window.addEventListener('pointerup', (e) => this.setTouch(e.pointerType === 'touch'), { capture: true, passive: true });
    gameArea.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') return;
      this.pointer.down = e.button === 0;
      this.pointer.x = e.clientX;
      this.pointer.y = e.clientY;
    });
    window.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerType === 'touch') return;
        this.pointer.x = e.clientX;
        this.pointer.y = e.clientY;
      },
      { passive: true },
    );
    window.addEventListener('pointerup', (e) => {
      if (e.pointerType !== 'touch') this.pointer.down = false;
    });
    gameArea.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('gamepadconnected', () => this.startPolling());
    window.addEventListener('gamepaddisconnected', () => void this.pollPad());
    // Neutral name: production builds keep it, so a pad step also works on a production build.
    window.__gameInput = { pollPad: () => void this.pollPad() };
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

  /** On-screen stick (ui/touch.ts): x/y in -1..1. */
  setVirtualAxis(x: number, y: number): void {
    this.virtualAxis.x = x;
    this.virtualAxis.y = y;
  }

  /** On-screen buttons (ui/touch.ts). */
  setVirtualButton(action: Action, down: boolean): void {
    if (down && !this.virtualDown.has(action)) {
      this.virtualDown.add(action);
      this.edges.add(action);
      this.emit({ actions: [action], source: 'touch', onControl: false, rested: true, repeat: false });
    } else if (!down) {
      this.virtualDown.delete(action);
    }
  }

  /**
   * Read the gamepad once: held buttons, the stick, fresh presses (each press goes to onPress like a key) and the menu
   * repeats of a held direction. The animation-frame loop calls it while a pad is connected, and so does stepPad(); a
   * test driver that sets a pad calls it through window.__gameInput.pollPad(), so the press lands on the next game step.
   * Returns true while a pad is connected.
   */
  pollPad(): boolean {
    const pad = connectedPad();
    const t = gameTime();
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
    for (const [index, acts] of PAD_BUTTONS) if (pad.buttons[index]?.pressed) for (const a of acts) held.add(a);
    let ax = pad.axes[0] ?? 0;
    let ay = pad.axes[1] ?? 0;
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
        this.emit({ actions: [a], source: 'gamepad', onControl: false, rested: true, repeat: true });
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
    if (this.current !== 'play' || !e.detail) return;
    const control = clickable(e.target);
    if (control instanceof HTMLElement) control.blur();
  }

  private onKey(e: KeyboardEvent, down: boolean): void {
    // an in-game editor menu has the keys (a key-up still lands, so nothing stays held)
    if (down && inputTaken()) return;
    if (!down) {
      const from = this.keyScreens.get(e.code);
      this.keys.delete(e.code);
      this.keyScreens.delete(e.code);
      // Released on a focused button after the screen changed: that key belongs to the old screen.
      if (from !== undefined && from !== this.current && ACTIVATE_KEYS.has(e.code) && isClickable(e.target)) e.preventDefault();
      // Held or pressed during a grace: its key-up never clicks the card's focused button (Space clicks on key-up).
      if (this.graceKeys.delete(e.code)) e.preventDefault();
      // macOS sends no key-up for a key released while Cmd is held: Cmd's key-up releases every held key (one still
      // held is back with its next auto-repeat).
      if (e.key === 'Meta') {
        this.keys.clear();
        this.keyScreens.clear();
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const onControl = isControl(e.target);
    // Play has no Tab stop: a Tab outside a control would move the focus to the browser toolbar, and the keys with it.
    if (e.code === 'Tab' && this.current === 'play' && !onControl) e.preventDefault();
    const actions = CODE_ACTIONS.get(e.code);
    if (!actions) return;
    if (!onControl && PREVENT_DEFAULT.has(e.code)) e.preventDefault();
    this.keys.add(e.code);
    if (!e.repeat || !this.keyScreens.has(e.code)) this.keyScreens.set(e.code, this.current);
    if (e.repeat) {
      // A held Enter or Space never clicks a focused button again.
      if (ACTIVATE_KEYS.has(e.code) && isClickable(e.target)) e.preventDefault();
      return;
    }
    // A bound key switches to keyboard play: the touch controls hide and the key hints show.
    this.switchTo('keyboard');
    if (this.graced) {
      // emit() drops the press; Enter never clicks the card's focused button (it clicks on key-down).
      this.graceKeys.add(e.code);
      if (ACTIVATE_KEYS.has(e.code) && isClickable(e.target)) e.preventDefault();
    }
    for (const a of actions) this.edges.add(a);
    this.emit({ actions, source: 'keyboard', onControl, event: e, rested: true, repeat: false });
  }

  /** Read the pad once per animation frame while one is connected (pollPad() starts it too). */
  private startPolling(): void {
    if (this.polling) return;
    this.polling = true;
    const tick = (): void => {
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
