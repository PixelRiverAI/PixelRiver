// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Touch controls, as behaviour: any element of the play screen (or drawn thing: menu.over({ touch })) with
//   data-touch="stick"       steers: the thumb lands anywhere on it and drags; make it a zone, not a small knob
//   data-touch="<action>"    holds that action while a finger is on it (up, down, left and right make a d-pad)
// They show only while the player is on touch (ui/base.css) and feed core/input.ts, so game code reads them like keys.
// To draw them, read data-held on the element, and on a stick --stick-x and --stick-y (-1..1) and --from-x and --from-y
// (px on the element: where the thumb landed), or `stick` below. Its first child, when it has one, is taken for the
// ring at rest: keep that in sight, so a player sees where the thumb goes. Touches on nothing reach the game itself
// (input.onPointer), which is all a game played by touching it needs: tools read the layout as <html data-touch-layout>.
// touchInsets() says how much of the view the thumbs cover: frame the player, the targets and the HUD clear of it.

import type { Action } from '../core/controls';
import { input } from '../core/input';
import { getView, onViewChange, type Insets } from '../core/scale';

/** Stick travel in CSS pixels, and the share of it that counts as rest. */
const RADIUS = 56;
const DEADZONE = 0.15;

/** The stick now: held or not, how far (-1..1), and where the thumb landed (CSS px of the window). */
export const stick = { held: false, x: 0, y: 0, fromX: 0, fromY: 0 };

/** The touch controls in game units (core/scale.ts): their boxes, and how far they reach in from each edge. */
export interface TouchInsets extends Insets {
  rects: Array<{ x: number; y: number; w: number; h: number }>;
}

const NONE: TouchInsets = { top: 0, right: 0, bottom: 0, left: 0, rects: [] };
let host: HTMLElement | null = null;
/** The fingers on the controls, by pointer id. */
const held = new Map<number, HTMLElement>();
let measured: TouchInsets | null = null;
/** The controls may have changed since they were measured: measure again as soon as they show and the stick is at rest. */
let stale = false;
export function remeasureTouch(): void {
  stale = true;
}
onViewChange(() => {
  measured = null;
});

function steer(el: HTMLElement, x: number, y: number, byPlayer: boolean): void {
  const far = Math.max(1, Math.hypot(x, y));
  stick.x = x / far;
  stick.y = y / far;
  const rest = Math.hypot(stick.x, stick.y) < DEADZONE;
  if (byPlayer) input.touchAxis(rest ? 0 : stick.x, rest ? 0 : stick.y);
  else input.setVirtualAxis(0, 0);
  el.style.setProperty('--stick-x', String(stick.x));
  el.style.setProperty('--stick-y', String(stick.y));
}

/** A finger leaves a control: by itself, or because the controls went away (the game's own reset, never recorded). */
function release(id: number, byPlayer: boolean): void {
  const el = held.get(id);
  if (!el) return;
  held.delete(id);
  el.removeAttribute('data-held');
  if (el.dataset.touch === 'stick') {
    stick.held = false;
    steer(el, 0, 0, byPlayer);
  } else if (byPlayer) input.touchButton(el.dataset.touch as Action, false);
  else input.setVirtualButton(el.dataset.touch as Action, false);
}

export function resetTouch(): void {
  for (const id of [...held.keys()]) release(id, false);
}

/** ui/menu.ts starts it on #ui. */
export function initTouch(ui: HTMLElement): void {
  host = ui;
  ui.addEventListener('pointerdown', (e) => {
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-touch]') : null;
    if (!el || e.button !== 0 || [...held.values()].includes(el)) return;
    e.preventDefault();
    // A pointer the browser does not track (a test's) has no capture: the press still counts.
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // the control works, it only stops following a finger that leaves it
    }
    held.set(e.pointerId, el);
    el.setAttribute('data-held', '');
    if (el.dataset.touch !== 'stick') return input.touchButton(el.dataset.touch as Action, true);
    const r = el.getBoundingClientRect();
    Object.assign(stick, { held: true, fromX: e.clientX, fromY: e.clientY });
    el.style.setProperty('--from-x', `${e.clientX - r.left}px`);
    el.style.setProperty('--from-y', `${e.clientY - r.top}px`);
    steer(el, 0, 0, true);
  });
  window.addEventListener('pointermove', (e) => {
    const el = held.get(e.pointerId);
    if (el?.dataset.touch === 'stick') steer(el, (e.clientX - stick.fromX) / RADIUS, (e.clientY - stick.fromY) / RADIUS, true);
  });
  for (const type of ['pointerup', 'pointercancel'] as const) window.addEventListener(type, (e) => release(e.pointerId, true));
  window.addEventListener('blur', resetTouch);
  window.addEventListener('game-editor-input-taken', resetTouch);
}

/** The layout for the tools that play the game: a stick, a d-pad, or direct (the game takes the touches itself). */
export function markTouchLayout(): void {
  const has = (name: string): boolean => host?.querySelector(`[data-touch="${name}"]`) !== null;
  document.documentElement.dataset.touchLayout = has('stick') ? 'stick' : has('left') || has('up') ? 'dpad' : 'direct';
  remeasureTouch();
}

/**
 * The room the thumbs take, measured while the controls show (again as play opens, and after menu.refresh()) and kept
 * behind the pause and the end screens, so the picture never jumps there; nothing on any other device.
 */
export function touchInsets(): TouchInsets {
  if (!host || !input.touch) return NONE;
  if (measured && !stale) return measured;
  const boxes = [...host.querySelectorAll<HTMLElement>('[data-touch]')].map((el) => (el.dataset.touch === 'stick' ? (el.firstElementChild ?? el) : el).getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
  if (!boxes.length || stick.held) return measured ?? NONE;
  const v = getView();
  const rects = boxes.map((r) => ({ x: (r.left - v.left) / v.scale, y: (r.top - v.top) / v.scale, w: r.width / v.scale, h: r.height / v.scale }));
  const out: TouchInsets = { top: 0, right: 0, bottom: 0, left: 0, rects };
  for (const r of rects) {
    if (r.x + r.w / 2 < v.w / 2) out.left = Math.max(out.left, r.x + r.w);
    else out.right = Math.max(out.right, v.w - r.x);
    if (r.y + r.h / 2 < v.h / 2) out.top = Math.max(out.top, r.y + r.h);
    else out.bottom = Math.max(out.bottom, v.h - r.y);
  }
  measured = out;
  stale = false;
  return out;
}

/** Whether a point in game units lies under a touch control, or within `margin` of one. */
export function underTouch(x: number, y: number, margin = 0): boolean {
  return touchInsets().rects.some((r) => x >= r.x - margin && x <= r.x + r.w + margin && y >= r.y - margin && y <= r.y + r.h + margin);
}
