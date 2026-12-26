// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Behaviour for the game's own interface: which parts show, where the focus is, what a press does, for every device. It
// draws nothing and has no look: the parts are the game's own elements in #ui, or things the game draws itself (meshes
// in the scene, shapes on a canvas) given to menu.over(), which lays an unseen element over each.
//
// The game marks its elements (README.md lists every attribute):
//   data-screen="pause"      shows while flow is on that screen; data-show="play pause" on any of those
//   data-action="resume"     does that when pressed (flow.do): the run's own names, a screen to open, or flow.on()'s
//   data-setting="music"     holds a value (menu.value): moved by a drag, by left and right, or flipped by a press
//   data-rebind="action"     takes the next key or pad button for that action
//   data-hold="700"          must be held that many ms; data-primary starts with the focus
// and reads back, for its own CSS or drawing: data-focused, --value and data-on, --hold, data-listening.
//
// The focus is kept here, never read from the browser's (a click beside the menu, an alt-tab or a pad that reconnects
// would lose it), and moves by where things stand (ui/focus.ts), so any layout works on a pad. Things may come into sight
// after their screen opened (a camera that flies there): the mark is on data-primary as soon as that stands, unless the
// player has moved on by then. A dev build says what a player could not read, press or reach (ui/sight.ts).

import './base.css';
import { cue } from '../core/audio';
import type { Action } from '../core/controls';
import { plainRotate } from '../core/fatal';
import { input, type ControlInput } from '../core/input';
import { now } from '../core/kit';
import { onViewChange, orientationLock } from '../core/scale';
import { neighbour, wrapped, type Box, type Dir } from './focus';
import { faultsOn } from './sight';
import { initTouch, markTouchLayout, remeasureTouch, resetTouch } from './touch';

/** A value something on the screen shows and changes. Without min and max it is a switch. */
export interface Value {
  get(): number | boolean;
  set(v: number | boolean): void;
  min?: number;
  max?: number;
  step?: number;
  /** How it reads in a [data-out="<name>"] element. */
  text?(v: number | boolean): string;
}

/**
 * A thing the game draws itself, made part of a screen. With an action, setting, rebind or touch it takes a press; with none
 * it is only looked at (the game's name on a hill): said to a screen reader, and nothing else's words belong on it.
 */
export interface Drawn {
  /** The screen it is on (or several, separated by spaces). */
  screen: string;
  /** What it is called, for a screen reader and the tests; a function where that changes. */
  label: string | (() => string);
  /**
   * Where it is now, in CSS pixels of the window; null while it is out of sight. Asked the moment its screen opens, before
   * the game's next frame, and in every frame it shows: work it out from the state.
   */
  box(): Box | null;
  /**
   * Where its words stand, for words that are part of a texture in a 3D scene. Text on a 2D canvas or in Phaser needs none
   * where it is measured as it is drawn (ui/sight.ts, README.md).
   */
  words?(): Box | null;
  action?: string;
  setting?: string;
  rebind?: Action;
  /** On the play screen: a touch control ('stick' or an action), as data-touch. */
  touch?: string;
  hold?: number;
  /** Starts with the focus, and lies on top where two things overlap. */
  primary?: boolean;
  /** The neighbour that way (its action, setting or rebind), where the nearest thing is the wrong one. */
  up?: string;
  down?: string;
  left?: string;
  right?: string;
  /** Which way a drag and the directions move its value; default 'x'. */
  axis?: 'x' | 'y';
  /** Draw the focus on it. Without this the plain ring shows. On touch nothing has the focus, so it is not called. */
  onFocus?(on: boolean): void;
  /** Its value moved: draw it (`share` is 0..1 between min and max). */
  onValue?(v: number | boolean, share: number): void;
  /** How far a hold has come, 0..1. */
  onHold?(share: number): void;
  /** With `rebind`: draw this key or button ('' on touch); `waiting`: the next one pressed is taken. */
  onKey?(name: string, waiting: boolean): void;
}

/** What takes the focus. */
const ITEM = '[data-action], [data-setting], [data-rebind], button, input, a[href]';
const names = (el: HTMLElement): string[] => `${el.dataset.screen ?? ''} ${el.dataset.show ?? ''}`.split(' ').filter(Boolean);
const elementOf = (target: EventTarget | null, selector: string): HTMLElement | null => (target instanceof Element ? target.closest<HTMLElement>(selector) : null);
const field = (el: HTMLElement): HTMLInputElement | null => (el instanceof HTMLInputElement && ['range', 'checkbox'].includes(el.type) ? el : null);
const idOf = (el: HTMLElement): string => el.dataset.action ?? el.dataset.setting ?? el.dataset.rebind ?? el.dataset.touch ?? el.id;
/** Dev and playtest builds look at each screen for what a player could not read or press. A production build has none of this. */
const LOOKS: boolean = import.meta.env.DEV || import.meta.env.MODE === 'playtest';
/** Game steps from a screen's opening until that means something: things may fly in. */
const LOOK_AFTER = 60;
/** A finger may slip this far off a thing and still press it, in CSS pixels. */
const SLIP = 16;

class Menu {
  private host: HTMLElement = document.getElementById('ui') ?? document.body.appendChild(Object.assign(document.createElement('div'), { id: 'ui' }));
  private screen = 'boot';
  private at: HTMLElement | null = null;
  /** The player moved the focus or came back to it: until then it goes to the primary thing, however late that shows. */
  private chosen = false;
  /** Where the focus was on a screen another one was opened over. */
  private left = new Map<string, HTMLElement>();
  private values = new Map<string, Value>();
  private drawn = new Map<HTMLElement, Drawn>();
  /** `by`: the pointer that holds it, or the action whose key or button does. */
  private holding: { el: HTMLElement; ms: number; from: number; by: Action | number } | null = null;
  private dragging: { el: HTMLElement; pointer: number } | null = null;
  /** The fingers that came down on a thing of the play screen, by touch identifier. */
  private taps = new Map<number, HTMLElement | null>();
  private act: (action: string) => void = () => undefined;
  private watchers = new Set<(name: string, v: number | boolean) => void>();
  private tracking = false;
  /** Dev and playtest builds: the steps left until the look at the screen that is on, what was said already, and what stands wrong in this frame. */
  private lookIn = 0;
  private said = new Set<string>();
  private wrong: string[] | null = null;

  /** core/flow.ts starts it, once the game has put its elements into #ui. */
  init(act: (action: string) => void): void {
    this.act = act;
    const h = this.host;
    initTouch(h);
    h.addEventListener('click', (e) => this.onClick(e));
    h.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    // A finger that lets go of a drag at speed starts the browser's fling, which swallows the click of the next tap even
    // where nothing scrolls. What is steered, held or dragged keeps its touches from the browser (so does the game area:
    // core/input.ts).
    h.addEventListener('touchstart', (e) => {
      const el = elementOf(e.target, '[data-touch], [data-hold], [data-setting]');
      if (el && (el.dataset.hold || (el.dataset.touch && !el.dataset.action) || this.sliding(el))) e.preventDefault();
      // in play a finger presses as it lifts: the browser makes no click while another finger is down
      else if (this.screen === 'play' && this.pressable(e.target)) {
        e.preventDefault();
        for (const t of Array.from(e.changedTouches)) this.taps.set(t.identifier, this.pressable(t.target));
      }
    }, { passive: false });
    for (const type of ['touchend', 'touchcancel'] as const) h.addEventListener(type, (e) => this.onTouchEnd(e));
    window.addEventListener('pointermove', (e) => this.onPointerMove(e)); // a drag leaves the thing it moves
    for (const type of ['pointerup', 'pointercancel'] as const) window.addEventListener(type, (e) => this.onPointerUp(e));
    h.addEventListener('input', (e) => {
      const el = elementOf(e.target, '[data-setting]');
      const f = el && field(el);
      if (f) input.control({ set: f.dataset.setting ?? '', v: f.type === 'checkbox' ? f.checked : Number(f.value) }, e.isTrusted);
    });
    // Tab, or a script that focuses one of the things: the focus here follows
    h.addEventListener('focusin', (e) => {
      const items = this.items();
      const i = items.findIndex((el) => el === e.target);
      if (i >= 0 && items[i] !== this.at) input.control({ sel: idOf(items[i]), i }, e.isTrusted);
    });
    // the browser's focus went to a control of no screen, or left it: one ring shows, there or here
    for (const type of ['focusin', 'focusout'] as const) document.addEventListener(type, () => this.paintFocus());
    input.onControl((c) => this.onControl(c));
    input.onSourceChange(() => this.refresh());
    input.onBind(() => this.refresh());
    onViewChange(() => { this.lookIn = LOOK_AFTER; });
    this.track();
  }

  // --- what the game gives ---------------------------------------------------------------------------

  /** Make a drawn thing part of a screen. Returns its unseen element: remove() it when the thing is gone. */
  over(d: Drawn): HTMLElement {
    const one = d.screen.includes(' ') || d.screen === 'play' ? 'show' : 'screen';
    let part = [...this.host.querySelectorAll<HTMLElement>('[data-drawn]')].find((el) => el.dataset[one] === d.screen);
    if (!part) {
      part = document.createElement('div');
      part.dataset.drawn = '';
      part.dataset[one] = d.screen;
      this.host.append(part);
    }
    const el = document.createElement('div');
    const { action, setting, rebind, touch, axis, up, down, left, right } = d;
    const data = { action, setting, rebind, touch, axis, up, down, left, right, hold: d.hold?.toString(), primary: d.primary ? '' : undefined, ownFocus: d.onFocus ? '' : undefined };
    for (const [k, v] of Object.entries(data)) if (v !== undefined) el.dataset[k] = v;
    if (!(action ?? setting ?? rebind ?? touch)) el.setAttribute('role', 'img');
    part.append(el);
    this.drawn.set(el, d);
    this.refresh();
    return el;
  }

  /** Name a value elements can hold (data-setting). The settings master, music, sfx, muted and reducedMotion are there. */
  value(name: string, v: Value): void {
    this.values.set(name, v);
    this.refresh();
  }

  /** Set a value as the player would: kept, shown everywhere, told to watch(). */
  set(name: string, v: number | boolean): void {
    const it = this.values.get(name);
    if (!it) throw new Error(`no value "${name}": give it with menu.value()`);
    const to = typeof v === 'number' ? Math.min(it.max ?? v, Math.max(it.min ?? v, Math.round(v * 1e6) / 1e6)) : v;
    if (to === it.get()) return;
    it.set(to);
    this.paintValues();
    for (const fn of [...this.watchers]) fn(name, to);
  }

  /** Told whenever a value changes, also by a key (M mutes on every screen: the game says so in its own way). */
  watch(fn: (name: string, v: number | boolean) => void): () => void {
    this.watchers.add(fn);
    return () => this.watchers.delete(fn);
  }

  /** Whether the game has a part for this screen. */
  has(screen: string): boolean {
    return this.parts(screen).length > 0;
  }

  // --- what core/flow.ts asks ------------------------------------------------------------------------

  show(screen: string, returning = false): void {
    if (this.at) this.left.set(this.screen, this.at);
    this.letGo();
    this.screen = screen;
    this.host.dataset.current = screen;
    if (screen === 'play') markTouchLayout();
    else resetTouch();
    if (document.activeElement instanceof HTMLElement && this.host.contains(document.activeElement)) document.activeElement.blur();
    this.at = returning ? (this.left.get(screen) ?? null) : null;
    this.chosen = this.at !== null;
    this.refresh();
    const el = this.current();
    if (!this.chosen || el === this.at) this.focus(el, this.chosen ? 'player' : 'open');
    this.lookIn = LOOK_AFTER;
  }

  /** A direction: move the focused thing's value, else the focus, else scroll. False when there was nothing to do. */
  go(dir: Dir): boolean {
    const items = this.items();
    const el = this.current(items);
    if (el) {
      const v = this.values.get(el.dataset.setting ?? '');
      const along = this.along(el, dir);
      if (v && along) {
        input.control({ set: el.dataset.setting ?? '', v: Number(v.get()) + along * (v.step ?? 1) }, false);
        return true;
      }
      const from = items.indexOf(el);
      const to = this.next(items, from, dir, (vertical) => this.scroll(vertical));
      if (to !== from) this.focus(items[to], 'move');
      else if (this.outside()) this.focus(el);
      return true;
    }
    return dir === 'up' || dir === 'down' ? this.scroll(dir) : false;
  }

  /** Whether `dir` moves the number this thing holds: up (1), down (-1) or not at all (0). */
  private along(el: HTMLElement, dir: Dir): number {
    if (typeof this.values.get(el.dataset.setting ?? '')?.get() !== 'number') return 0;
    return el.dataset.axis === 'y' ? { up: 1, down: -1, left: 0, right: 0 }[dir] : { up: 0, down: 0, left: -1, right: 1 }[dir];
  }

  /** The focused thing is pressed (Enter, Space, pad A). False when the screen has none. */
  press(): boolean {
    const el = this.current();
    if (!el) return false;
    this.focus(el);
    if (el.dataset.hold) this.holding = { el, ms: Number(el.dataset.hold), from: now(), by: 'confirm' };
    else this.use(el, false);
    return true;
  }

  /**
   * A key of its own (R, the pad's Y) for what a thing on this screen does: where that has to be held, the key has to be
   * held too, and the thing shows it. False when the screen has no such thing.
   */
  hold(action: string, by: Action): boolean {
    const el = this.items().find((x) => x.dataset.action === action && x.dataset.hold);
    if (!el) return false;
    this.focus(el);
    this.holding = { el, ms: Number(el.dataset.hold), from: now(), by };
    return true;
  }

  /** Once per game step: a held press counts on game time. */
  step(): void {
    this.wrong = null;
    // (a playtest build is what frame times are measured on: it looks only when it is asked)
    if (LOOKS && this.lookIn > 0 && --this.lookIn === 0 && import.meta.env.DEV) this.faults().forEach((fault) => this.say(fault));
    const h = this.holding;
    if (!h) return;
    if (typeof h.by === 'string' && !input.isDown(h.by)) return this.letGo();
    const share = Math.min(1, Math.max(0, (now() - h.from) / h.ms));
    h.el.style.setProperty('--hold', String(share));
    this.drawn.get(h.el)?.onHold?.(share);
    if (share < 1) return;
    this.letGo();
    this.use(h.el, typeof h.by === 'number');
  }

  showRotate(on: boolean): void {
    const lock = orientationLock();
    if (on && lock !== 'any' && !this.host.querySelector('[data-rotate]')) this.host.append(plainRotate(lock));
    for (const el of this.host.querySelectorAll<HTMLElement>('[data-rotate]')) el.hidden = !on;
  }

  /**
   * The dev state's `menu`: the screen, the id of the thing that is marked as focused (its action, setting or rebind, or its
   * id; null on touch, where none is), what a player could not read, press or reach here now ('none', or a line each), and
   * whether the screen has stood long enough for that to be more than a thing on its way in.
   */
  state(): { screen: string; selected: string | null; faults: string; settled: boolean } {
    const el = this.host.querySelector<HTMLElement>('[data-focused]');
    return { screen: this.screen, selected: el ? idOf(el) : null, faults: this.faults().join('; ') || 'none', settled: LOOKS && this.lookIn === 0 };
  }

  /** Read #ui again: call it after adding, showing or hiding elements on the screen that is on. */
  refresh(): void {
    remeasureTouch();
    this.wrong = null;
    const device = { keyboard: 'keys', mouse: 'keys', gamepad: 'pad', touch: 'touch' }[input.lastSource];
    this.host.dataset.device = device;
    for (const el of this.host.querySelectorAll<HTMLElement>('[data-screen], [data-show]')) {
      const on = names(el).includes(this.screen);
      el.hidden = !on;
      el.inert = !on;
    }
    // a thing that is no button of the browser's still takes Tab and says what it is; in play nothing takes the focus
    for (const el of this.host.querySelectorAll<HTMLElement>(ITEM)) {
      const inPlay = this.screen === 'play';
      if (inPlay || el.tabIndex < 0) el.tabIndex = inPlay ? -1 : 0;
      if (!el.matches('button, input, a[href], [role]')) el.setAttribute('role', !el.dataset.setting ? 'button' : typeof this.values.get(el.dataset.setting)?.get() === 'number' ? 'slider' : 'switch');
      el.toggleAttribute('data-listening', el.dataset.rebind !== undefined && el.dataset.rebind === input.listening);
    }
    for (const el of this.host.querySelectorAll<HTMLElement>('[data-key]')) {
      const action = el.dataset.key as Action;
      el.textContent = input.listening === action ? '…' : input.nameOf(action);
    }
    for (const d of this.drawn.values()) if (d.rebind) d.onKey?.(input.nameOf(d.rebind), input.listening === d.rebind);
    this.paintValues();
    this.place();
    this.paintFocus();
  }

  // --- the focus ---------------------------------------------------------------------------------------

  private parts(screen: string): HTMLElement[] {
    return [...this.host.querySelectorAll<HTMLElement>('[data-screen], [data-show]')].filter((el) => names(el).includes(screen));
  }

  /** The things on the screen that take the focus. A part that holds none may be one itself: a press anywhere counts. */
  private items(): HTMLElement[] {
    if (this.screen === 'play' || this.screen === 'boot') return [];
    const all = new Set(this.parts(this.screen).flatMap((part) => [...(part.matches(ITEM) ? [part] : []), ...part.querySelectorAll<HTMLElement>(ITEM)]));
    const seen = [...all].filter((el) => !el.matches(':disabled') && el.dataset.touch === undefined && el.getClientRects().length > 0);
    return seen.filter((el) => !seen.some((other) => other !== el && el.contains(other)));
  }

  private current(items = this.items()): HTMLElement | null {
    const at = this.at;
    const primary = items.find((el) => 'primary' in el.dataset);
    if (!this.chosen && primary) return primary;
    if (at && items.includes(at)) return at;
    // a list the game built anew holds the same thing in another element
    return (at && items.find((el) => idOf(el) === idOf(at))) ?? primary ?? items[0] ?? null;
  }

  /** Things came into sight, or went: the mark is on the right one again. */
  private settle(): void {
    const el = this.current();
    if (el !== this.at && !this.chosen) this.focus(el, 'open');
    else this.paintFocus();
  }

  /** The browser's focus is on a control that is no part of a screen: its own ring shows, and none here. */
  private outside(): boolean {
    const el = document.activeElement;
    return el !== null && el.matches('button, input, select, textarea, a[href]') && !el.closest('[data-screen], [data-show]');
  }

  private boxOf(el: HTMLElement): Box {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  }

  private next(items: HTMLElement[], from: number, dir: Dir, orScroll: (dir: 'up' | 'down') => boolean = () => false): number {
    const named = items[from].dataset[dir];
    const given = named ? items.findIndex((el) => idOf(el) === named) : -1;
    if (given >= 0) return given;
    const boxes = items.map((el) => this.boxOf(el));
    const near = neighbour(boxes, from, dir);
    if (near >= 0) return near;
    if ((dir === 'up' || dir === 'down') && orScroll(dir)) return from;
    return wrapped(boxes, from, dir);
  }

  private focus(el: HTMLElement | null, by: 'open' | 'player' | 'move' = 'player'): void {
    this.at = el;
    this.chosen = by !== 'open';
    if (el && document.activeElement !== el) el.focus({ preventScroll: true });
    this.paintFocus();
    if (el?.closest('[data-scroll]')) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (by === 'move') cue('hover');
  }

  /** Mark the focused thing. A finger needs none: on touch nothing is marked until a key or a pad is used. */
  private paintFocus(): void {
    const on = input.lastSource === 'touch' || this.outside() ? null : this.current();
    for (const el of this.host.querySelectorAll<HTMLElement>('[data-focused]')) {
      if (el === on) continue;
      el.removeAttribute('data-focused');
      this.drawn.get(el)?.onFocus?.(false);
    }
    if (!on || on.hasAttribute('data-focused')) return;
    on.setAttribute('data-focused', '');
    this.drawn.get(on)?.onFocus?.(true);
  }

  /** Scroll the screen's [data-scroll] area a third of its height; false when it cannot go further. */
  private scroll(dir: 'up' | 'down'): boolean {
    const area = this.parts(this.screen).flatMap((p) => [...p.querySelectorAll<HTMLElement>('[data-scroll]')]).find((el) => el.scrollHeight > el.clientHeight + 1);
    if (!area) return false;
    const room = dir === 'up' ? area.scrollTop : area.scrollHeight - area.clientHeight - area.scrollTop;
    if (room < 1) return false;
    const calm = document.documentElement.hasAttribute('data-reduced-motion');
    area.scrollBy({ top: (dir === 'up' ? -1 : 1) * Math.max(48, area.clientHeight / 3), behavior: calm ? 'instant' : 'smooth' });
    return true;
  }

  // --- pressing, holding, dragging -----------------------------------------------------------------------

  private use(el: HTMLElement, byPlayer: boolean): void {
    const { rebind, setting, action } = el.dataset;
    if (rebind) input.control({ a: `rebind:${rebind}` }, byPlayer);
    else if (setting) {
      const v = this.values.get(setting);
      if (!v) throw new Error(`no value "${setting}" for data-setting: give it with menu.value()`);
      const is = v.get();
      // a press on a number steps it up, and from its top back to its bottom
      const up = typeof is === 'number' ? (is >= (v.max ?? Infinity) ? (v.min ?? 0) : is + (v.step ?? 1)) : !is;
      input.control({ set: setting, v: up }, byPlayer);
    } else if (action) input.control({ a: action }, byPlayer);
    else el.click();
  }

  /** The thing a plain press uses: not one that is held or dragged, nor a field of the browser's own. */
  private pressable(target: EventTarget | null): HTMLElement | null {
    const el = elementOf(target, '[data-action], [data-setting], [data-rebind]');
    return !el || field(el) || el.dataset.hold || (el.dataset.setting && this.sliding(el)) ? null : el;
  }

  private onClick(e: MouseEvent): void {
    if (input.listening) input.stopListening(false);
    const el = this.pressable(e.target);
    if (!el) return;
    if (this.items().includes(el)) this.focus(el);
    this.use(el, e.isTrusted);
  }

  /** A number held by something that is no input of the browser's: a drag along its axis sets it. */
  private sliding(el: HTMLElement): Value | null {
    const v = this.values.get(el.dataset.setting ?? '');
    return v && !field(el) && typeof v.get() === 'number' ? v : null;
  }

  private onPointerDown(e: PointerEvent): void {
    const el = elementOf(e.target, '[data-hold], [data-setting]');
    if (!el || e.button !== 0 || input.graced) return;
    if (el.dataset.hold) this.holding = { el, ms: Number(el.dataset.hold), from: now(), by: e.pointerId };
    else if (this.sliding(el)) {
      this.dragging = { el, pointer: e.pointerId };
      this.slide(e);
    } else return;
    if (this.items().includes(el)) this.focus(el);
  }

  private onPointerMove(e: PointerEvent): void {
    if (this.dragging?.pointer === e.pointerId) return this.slide(e);
    // a mouse that moves over a thing focuses it; one that rests where a screen opens does not
    if (e.pointerType !== 'mouse' || (!e.movementX && !e.movementY) || e.buttons) return;
    const el = elementOf(e.target, ITEM);
    if (!el || el === this.at) return;
    const i = this.items().indexOf(el);
    if (i < 0) return;
    input.control({ sel: idOf(el), i }, e.isTrusted);
    cue('hover');
  }

  private onTouchEnd(e: TouchEvent): void {
    for (const { identifier, clientX: x, clientY: y } of Array.from(e.changedTouches)) { // no iterator in every Safari
      const el = this.taps.get(identifier);
      this.taps.delete(identifier);
      if (!el || e.type !== 'touchend' || !el.getClientRects().length) continue;
      const b = this.boxOf(el);
      if (x > b.x - SLIP && x < b.x + b.w + SLIP && y > b.y - SLIP && y < b.y + b.h + SLIP) this.use(el, e.isTrusted);
    }
  }

  private onPointerUp(e: PointerEvent): void {
    if (this.dragging?.pointer === e.pointerId) this.dragging = null;
    if (this.holding?.by === e.pointerId) this.letGo();
  }

  private slide(e: PointerEvent): void {
    const el = this.dragging?.el;
    const v = el && this.sliding(el);
    if (!el || !v) return;
    const b = this.boxOf(el);
    const share = el.dataset.axis === 'y' ? 1 - (e.clientY - b.y) / b.h : (e.clientX - b.x) / b.w;
    const min = v.min ?? 0;
    const step = v.step ?? 1;
    input.control({ set: el.dataset.setting ?? '', v: min + Math.round((share * ((v.max ?? 1) - min)) / step) * step }, e.isTrusted);
  }

  private letGo(): void {
    const h = this.holding;
    this.holding = null;
    this.dragging = null;
    this.taps.clear();
    if (!h) return;
    h.el.style.removeProperty('--hold');
    this.drawn.get(h.el)?.onHold?.(0);
  }

  /** What was pressed, set or focused: from the player, or from a replay. */
  private onControl(c: ControlInput): void {
    if ('sel' in c) {
      const items = this.items();
      const el = items[c.i] && idOf(items[c.i]) === c.sel ? items[c.i] : items.find((x) => idOf(x) === c.sel);
      if (el) this.focus(el);
      return;
    }
    // an end screen or a card that just opened takes no press yet
    if (input.graced) return;
    if ('set' in c) {
      const before = this.values.get(c.set)?.get();
      this.set(c.set, c.v);
      if (this.values.get(c.set)?.get() !== before) cue(typeof c.v === 'number' ? 'blip' : 'click');
      return;
    }
    cue(c.a === 'back' || c.a === 'title' ? 'back' : 'click');
    const rebind = /^rebind:(.+)$/.exec(c.a);
    if (!rebind) return this.act(c.a);
    input.listen(rebind[1] as Action, (bound) => cue(bound ? 'click' : 'back'));
  }

  // --- showing values, following drawn things ----------------------------------------------------------------

  private paintValues(): void {
    for (const [el, d] of this.drawn) el.setAttribute('aria-label', typeof d.label === 'string' ? d.label : d.label());
    for (const el of this.host.querySelectorAll<HTMLElement>('[data-setting]')) {
      const v = this.values.get(el.dataset.setting ?? '');
      if (!v) continue;
      const is = v.get();
      const min = v.min ?? 0;
      const share = typeof is === 'number' ? (is - min) / ((v.max ?? 1) - min || 1) : Number(is);
      const f = field(el);
      if (f?.type === 'checkbox') f.checked = is === true;
      else if (f) Object.assign(f, { min: String(min), max: String(v.max ?? 1), step: String(v.step ?? 1), value: String(is) });
      else {
        if (typeof is === 'number') for (const [k, n] of [['now', is], ['min', min], ['max', v.max ?? 1]]) el.setAttribute(`aria-value${k}`, String(n));
        else el.setAttribute('aria-checked', String(is));
        if (v.text) el.setAttribute('aria-valuetext', v.text(is));
      }
      el.style.setProperty('--value', String(share));
      el.toggleAttribute('data-on', is === true);
      this.drawn.get(el)?.onValue?.(is, share);
    }
    for (const el of this.host.querySelectorAll<HTMLElement>('[data-out]')) {
      const v = this.values.get(el.dataset.out ?? '');
      if (!v) continue;
      const is = v.get();
      const text = v.text ? v.text(is) : typeof is === 'boolean' ? (is ? 'On' : 'Off') : String(is);
      if (el.textContent !== text) el.textContent = text;
    }
  }

  /** Lay each drawn thing's element over it. True when one of them came into sight or went. */
  private place(): boolean {
    let changed = false;
    for (const [el, d] of this.drawn) {
      if (!el.isConnected) {
        this.drawn.delete(el);
        changed = true;
      } else if (d.screen.split(' ').includes(this.screen)) {
        const b = d.box();
        changed ||= el.hidden !== (b === null);
        el.hidden = b === null;
        if (b) Object.assign(el.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
      }
    }
    return changed;
  }

  private track(): void {
    if (this.tracking) return;
    this.tracking = true;
    const frame = (): void => {
      if (this.place()) this.settle();
      this.wrong = null;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  // --- what a player could not read, press or reach -----------------------------------------------------------

  /**
   * A line each (ui/sight.ts), worked out at most once a frame. It runs the game's own drawing code once more to see what
   * stands where: a look that fails is no fault of the screen, and takes neither a step nor the dev state down with it.
   */
  private faults(): string[] {
    if (!LOOKS || this.screen === 'boot') return [];
    if (this.wrong) return this.wrong;
    if (this.place()) this.settle();
    const items = this.items();
    const step = (i: number, dir: Dir): number => (this.along(items[i], dir) ? i : this.next(items, i, dir));
    try {
      this.wrong = faultsOn({ host: this.host, screen: this.screen, parts: this.parts(this.screen), items, start: this.current(items), step, wordsOf: (el) => this.drawn.get(el)?.words?.() ?? null, idOf });
    } catch (err) {
      this.wrong = [];
      this.say(`was not measured: ${err instanceof Error ? err.stack : String(err)}`);
    }
    return this.wrong;
  }

  /** Dev: in the console, once each at each size of the window. */
  private say(what: string): void {
    const line = `menu: on "${this.screen}" at ${innerWidth}x${innerHeight}: ${what}`;
    if (!this.said.has(line)) console.warn(line);
    this.said.add(line);
  }
}

export const menu = new Menu();
