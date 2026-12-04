// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// On-screen touch controls, shown only while the player is on touch during play: a floating stick (or a d-pad for
// grid games) on the left and 1-3 action buttons on the right, in a thumb arc around the corner (primary first, each
// at least 56 CSS px, inside the safe area; a label never wraps: it shrinks to fit). The `direct` layout is for games
// played by touching the game itself (drag a card, a piece or a cabin, tap a cell): no stick or d-pad, only the
// action buttons, so every other touch reaches the canvas. It marks <html data-touch-layout="direct"> so test tools
// drag on the game instead of looking for a stick. The controls feed core/input.ts, so game
// code reads touch exactly like keys. Give every gameplay action a key, a pad button other than B and a button here.
// The floating stick stays visible at rest (a faint ring where the thumb goes): keep it visible when you restyle it,
// so phone players see where to put the thumb before they touch.
// touchInsets() gives the controls in game units: frame the player, targets and HUD clear of them on phones. While
// the player stays on touch, pause and the end cards keep the play-time room, so the framing never jumps behind them.

import { input, type Action } from '../core/input';
import { getView, onViewChange, type Insets } from '../core/scale';

/** `stick` (a floating stick), `dpad` (grid moves) or `direct` (no stick or d-pad: the game takes touches itself). */
export type TouchLayout = 'stick' | 'dpad' | 'direct';

/** One on-screen action button: the action it holds and a short label (a word or a glyph). */
export interface TouchButton {
  action: Action;
  label: string;
}

export interface TouchControls {
  el: HTMLElement;
  setVisible(on: boolean): void;
}

/** A control's rectangle in game units (core/scale.ts). */
export interface TouchRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The touch controls in game units: one rect per control, and how far each edge's controls reach into the view. A
 * corner control counts toward both of its edges: frame on the long axis (left/right in landscape, bottom in
 * portrait). While the player stays on touch, the menus and end cards keep the last play-time room (the controls hide
 * there, the framing does not jump); all zero on desktop, before the first play and after a key, pad or mouse press.
 */
export interface TouchInsets extends Insets {
  rects: TouchRect[];
}

/** Stick travel radius in CSS pixels. */
const STICK_RADIUS = 56;
const STICK_DEADZONE = 0.15;
const MAX_BUTTONS = 3;
/** Smallest label font size (CSS px) before a label stops shrinking. */
const MIN_LABEL_PX = 9;
const NO_INSETS: TouchInsets = { top: 0, right: 0, bottom: 0, left: 0, rects: [] };

/** A rectangle in CSS pixels. */
interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The controls on show (createUI makes one set), measured lazily for touchInsets(). */
let shown: { el: HTMLElement; parts: () => HTMLElement[]; stick: HTMLElement | null } | null = null;
/** The stick's resting place (it follows the thumb while held), measured whenever it is at rest. */
let stickRest: Box | null = null;
/** The latest measurement; `final` once it includes the stick's resting place, then reused until a change. */
let measured: { insets: TouchInsets; final: boolean } | null = null;
onViewChange(() => {
  measured = null;
  stickRest = null;
});

function div(className: string, parent?: HTMLElement): HTMLDivElement {
  const el = document.createElement('div');
  el.className = className;
  parent?.appendChild(el);
  return el;
}

/** Keep a drag on this control. Capture throws for a pointer the browser does not track (synthetic test events); the press still counts. */
function capture(el: HTMLElement, pointerId: number): void {
  try {
    el.setPointerCapture(pointerId);
  } catch {
    // no capture: the control still works, it just stops following a finger that leaves it
  }
}

/** A control's layout box: its client rect without the press transform (.is-down scales it about its centre). */
function layoutBox(el: HTMLElement): Box {
  const r = el.getBoundingClientRect();
  const width = el.offsetWidth;
  const height = el.offsetHeight;
  return { left: r.left + (r.width - width) / 2, top: r.top + (r.height - height) / 2, width, height };
}

function holdButton(el: HTMLElement, action: Action): void {
  let id: number | null = null;
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    id = e.pointerId;
    capture(el, e.pointerId);
    el.classList.add('is-down');
    input.touchButton(action, true);
  });
  const up = (e: PointerEvent): void => {
    if (e.pointerId !== id) return;
    id = null;
    el.classList.remove('is-down');
    input.touchButton(action, false);
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('lostpointercapture', up);
}

function buildStick(root: HTMLElement): { reset: () => void; base: HTMLElement } {
  const zone = div('touch-zone', root);
  const base = div('touch-stick', zone);
  const knob = div('touch-knob', base);
  let id: number | null = null;
  let cx = 0;
  let cy = 0;
  // `live`: the finger let go (input, recorded); else the controls hid (the game's own reset)
  const rest = (live: boolean): void => {
    id = null;
    base.classList.remove('is-active');
    base.style.left = '';
    base.style.top = '';
    knob.style.transform = '';
    if (live) input.touchAxis(0, 0);
    else input.setVirtualAxis(0, 0);
  };
  zone.addEventListener('pointerdown', (e) => {
    if (id !== null) return;
    e.preventDefault();
    id = e.pointerId;
    capture(zone, e.pointerId);
    const r = zone.getBoundingClientRect();
    cx = e.clientX;
    cy = e.clientY;
    base.style.left = `${cx - r.left}px`;
    base.style.top = `${cy - r.top}px`;
    base.classList.add('is-active');
  });
  zone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    let dx = e.clientX - cx;
    let dy = e.clientY - cy;
    const len = Math.hypot(dx, dy);
    if (len > STICK_RADIUS) {
      dx *= STICK_RADIUS / len;
      dy *= STICK_RADIUS / len;
    }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    const mag = Math.min(1, len / STICK_RADIUS);
    if (mag < STICK_DEADZONE) input.touchAxis(0, 0);
    else input.touchAxis(dx / STICK_RADIUS, dy / STICK_RADIUS);
  });
  const end = (e: PointerEvent): void => {
    if (e.pointerId === id) rest(true);
  };
  zone.addEventListener('pointerup', end);
  zone.addEventListener('pointercancel', end);
  return { reset: () => rest(false), base };
}

function buildDpad(root: HTMLElement): { reset: () => void; pad: HTMLElement } {
  const pad = div('touch-dpad', root);
  const dirs: [Action, string][] = [
    ['up', '▲'],
    ['left', '◀'],
    ['right', '▶'],
    ['down', '▼'],
  ];
  for (const [action, glyph] of dirs) {
    const b = div(`touch-dpad-btn touch-dpad-${action}`, pad);
    b.textContent = glyph;
    b.setAttribute('aria-label', action);
    holdButton(b, action);
  }
  const reset = (): void => {
    for (const [action] of dirs) input.setVirtualButton(action, false);
  };
  return { reset, pad };
}

/** Shrink a button's label until it fits on one line inside the button (labels never wrap). */
function fitLabel(button: HTMLElement, label: HTMLElement): void {
  button.style.fontSize = '';
  const room = button.clientWidth - 10;
  if (room <= 0) return;
  let size = parseFloat(getComputedStyle(button).fontSize) || 15;
  while (label.offsetWidth > room && size > MIN_LABEL_PX) {
    size -= 1;
    button.style.fontSize = `${size}px`;
  }
}

/**
 * Build the controls: a stick or d-pad (none for `direct`) and 1-3 action buttons ({ action, label }, primary first; the
 * primary sits in the corner, the others arc around it).
 */
export function createTouchControls(layout: TouchLayout, buttons: readonly TouchButton[]): TouchControls {
  if (buttons.length < 1 || buttons.length > MAX_BUTTONS) throw new Error(`createTouchControls takes 1-${MAX_BUTTONS} buttons, got ${buttons.length}`);
  const el = div('touch');
  el.hidden = true;
  el.dataset.layout = layout;
  // tools read the layout from the page: a direct game is dragged on, not steered by a stick
  if (typeof document !== 'undefined' && document.documentElement) document.documentElement.dataset.touchLayout = layout;
  const stick = layout === 'stick' ? buildStick(el) : null;
  const dpad = layout === 'dpad' ? buildDpad(el) : null;
  const group = div('touch-buttons', el);
  group.dataset.count = String(buttons.length);
  const pressers = buttons.map(({ action, label }, slot) => {
    const b = div('touch-action', group);
    b.dataset.slot = String(slot);
    b.dataset.touch = action;
    b.setAttribute('aria-label', label);
    const text = document.createElement('span');
    text.className = 'touch-label';
    text.textContent = label;
    b.append(text);
    holdButton(b, action);
    return { b, text, action };
  });
  const fit = (): void => {
    for (const { b, text } of pressers) fitLabel(b, text);
  };
  onViewChange(() => {
    if (!el.hidden) fit();
  });
  const parts = (): HTMLElement[] => [...pressers.map((p) => p.b), ...(dpad ? [dpad.pad] : [])];
  return {
    el,
    setVisible(on: boolean): void {
      if (el.hidden === !on) return;
      el.hidden = !on;
      if (on) {
        shown = { el, parts, stick: stick?.base ?? null };
        measured = null;
        fit();
      } else {
        // `measured` stays: touchInsets() keeps it behind the menus while the player is on touch.
        stick?.reset();
        dpad?.reset();
        for (const { action } of pressers) input.setVirtualButton(action, false);
      }
    },
  };
}

/** The touch controls in game units (see TouchInsets). Measured once per show and view, then reused. */
export function touchInsets(): TouchInsets {
  // Hidden while on touch means a menu or end card is up: keep the play-time room. Any other device: no room.
  if (!shown || shown.el.hidden) return input.touch && measured ? measured.insets : NO_INSETS;
  if (measured?.final) return measured.insets;
  const v = getView();
  const boxes = shown.parts().map(layoutBox);
  let final = true;
  if (shown.stick) {
    // The stick follows the thumb while held: measure its resting place, so framing never shifts under a drag. Held
    // before its resting place is known, it is left out for now and measured once it rests.
    if (!shown.stick.classList.contains('is-active')) stickRest = layoutBox(shown.stick);
    if (stickRest) boxes.push(stickRest);
    else final = false;
  }
  const rects = boxes
    .filter((r) => r.width > 0 && r.height > 0)
    .map((r) => ({ x: (r.left - v.left) / v.scale, y: (r.top - v.top) / v.scale, w: r.width / v.scale, h: r.height / v.scale }));
  const out: TouchInsets = { top: 0, right: 0, bottom: 0, left: 0, rects };
  for (const r of rects) {
    if (r.x + r.w / 2 < v.w / 2) out.left = Math.max(out.left, r.x + r.w);
    else out.right = Math.max(out.right, v.w - r.x);
    if (r.y + r.h / 2 < v.h / 2) out.top = Math.max(out.top, r.y + r.h);
    else out.bottom = Math.max(out.bottom, v.h - r.y);
  }
  measured = { insets: out, final };
  return out;
}

/** True when a point in game units lies under a touch control (see touchInsets()), or within `margin` units of one. */
export function underTouch(x: number, y: number, margin = 0): boolean {
  return touchInsets().rects.some((r) => x >= r.x - margin && x <= r.x + r.w + margin && y >= r.y - margin && y <= r.y + r.h + margin);
}
