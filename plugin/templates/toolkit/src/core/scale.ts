// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Responsive view for desktop and phones (portrait and landscape). The game works in logical units:
// the screen's short side is always VIEW.shortSide units and the long side grows with the aspect
// ratio up to VIEW.maxAspect (beyond that the view is letterboxed). So 1280x720 on desktop,
// 720x1560 on a portrait phone, 1560x720 on a landscape phone: sizes stay readable everywhere.
// VIEW.orientation 'landscape' or 'portrait' keeps the view that way on every window; watchOrientation() tells
// core/flow.ts when a touch device is held the other way (it pauses the run and shows the game's [data-rotate] element).
// VIEW.pixelArt switches to whole-number pixel scaling: each game unit is k device pixels, k = round(short side in
// device pixels / VIEW.pixelShort), and the logical short side stays within 5/6 to 5/4 of pixelShort (300-450 at
// 360; a window too small for 300 renders at 1x), never wider than VIEW.maxAspect. 1280x720 shows 640x360 at 2x,
// 1920x969 shows 640x323 at 3x, a 390x844 phone at DPR 3 shows 390x844 at 3x. Offsets are whole device pixels, so no
// pixel is ever stretched.

import { VIEW, type Orientation, type ViewConfig } from './constants';

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface View {
  /** Logical size in game units. */
  w: number;
  h: number;
  /** CSS pixels per game unit. */
  scale: number;
  /** The view's rectangle on the page in CSS pixels (offsets are the letterbox bars). */
  left: number;
  top: number;
  cssW: number;
  cssH: number;
  /** Device pixel ratio to render at (capped at 2 for fill-rate; the real ratio in pixel-art mode). */
  dpr: number;
  /** Device pixels per game unit: a whole number in pixel-art mode (VIEW.pixelArt). */
  pixelScale: number;
  portrait: boolean;
  /** Safe-area insets (notch, home indicator) in CSS pixels. */
  safe: Insets;
}

const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
/** The pixel-art short side stays within these shares of VIEW.pixelShort (300-450 at 360). */
const PIXEL_MIN_SHARE = 5 / 6;
const PIXEL_MAX_SHARE = 5 / 4;

/** Pure layout math (no DOM): the logical view for a window of winW x winH CSS pixels. */
export function computeView(winW: number, winH: number, safe: Insets = NO_INSETS, dpr = 1, cfg: ViewConfig = VIEW): View {
  const ww = Math.max(1, winW);
  const wh = Math.max(1, winH);
  const portrait = cfg.orientation === 'any' ? wh > ww : cfg.orientation === 'portrait';
  const aspect = Math.min(Math.max(Math.max(ww, wh) / Math.min(ww, wh), 1), cfg.maxAspect);
  if (cfg.pixelArt) return pixelView(ww, wh, safe, dpr > 0 ? dpr : 1, portrait, aspect, cfg);
  const short = cfg.shortSide;
  const long = Math.round(short * aspect);
  const w = portrait ? short : long;
  const h = portrait ? long : short;
  const scale = Math.min(ww / w, wh / h);
  const cssW = w * scale;
  const cssH = h * scale;
  const ratio = Math.min(dpr, 2);
  return { w, h, scale, cssW, cssH, left: (ww - cssW) / 2, top: (wh - cssH) / 2, dpr: ratio, pixelScale: scale * ratio, portrait, safe };
}

/**
 * Whole-number pixel scaling: k device pixels per game unit, k = round(device short side / pixelShort), lowered while
 * the logical short side would drop under 5/6 of pixelShort; above 5/4 of it the view is letterboxed.
 */
function pixelView(ww: number, wh: number, safe: Insets, dpr: number, portrait: boolean, aspect: number, cfg: ViewConfig): View {
  const devW = Math.floor(ww * dpr);
  const devH = Math.floor(wh * dpr);
  const devShort = Math.min(devW, devH);
  const devLong = Math.max(devW, devH);
  // The view's long side lies along the window's long side, unless an orientation lock turns the view across it
  // (then the window's short side holds the view's long side, and the view takes the window's aspect).
  const across = portrait !== (devH > devW);
  const room = across ? devShort : devLong;
  const lo = Math.round(cfg.pixelShort * PIXEL_MIN_SHARE);
  const hi = Math.round(cfg.pixelShort * PIXEL_MAX_SHARE);
  // The long side fills its room, never wider than maxAspect.
  const longFor = (k: number, short: number): number => Math.min(Math.floor(room / k), Math.floor(short * cfg.maxAspect));
  const shortFor = (k: number): number => (across ? Math.max(1, Math.floor(room / k / aspect)) : Math.floor(devShort / k));
  let k = Math.max(1, Math.round(devShort / cfg.pixelShort));
  let short = shortFor(k);
  while (k > 1 && short < lo) short = shortFor(--k);
  short = Math.min(short, hi);
  const long = longFor(k, short);
  const w = portrait ? short : long;
  const h = portrait ? long : short;
  const cssW = (w * k) / dpr;
  const cssH = (h * k) / dpr;
  // Letterbox offsets in whole device pixels.
  const left = Math.round(((ww - cssW) / 2) * dpr) / dpr;
  const top = Math.round(((wh - cssH) / 2) * dpr) / dpr;
  return { w, h, scale: k / dpr, cssW, cssH, left, top, dpr, pixelScale: k, portrait, safe };
}

/** True when a locked orientation is wrong for a touch device (coarse pointer) held portrait or landscape. */
export function wrongOrientation(lock: Orientation, portrait: boolean, coarse: boolean): boolean {
  return coarse && lock !== 'any' && portrait === (lock === 'landscape');
}

/** The orientation lock from VIEW.orientation ('any' when the game supports both). */
export function orientationLock(): Orientation {
  return VIEW.orientation;
}

function media(query: string): MediaQueryList | null {
  try {
    return matchMedia(query);
  } catch {
    return null;
  }
}

/**
 * Call fn(wrong) now and again whenever a touch device turns into or out of the wrong orientation for a locked
 * VIEW.orientation. Driven by matchMedia change events, never by polling; a mouse or desktop window is never wrong.
 * Returns an unsubscribe function.
 */
export function watchOrientation(fn: (wrong: boolean) => void): () => void {
  const lock = orientationLock();
  const portrait = lock === 'any' ? null : media('(orientation: portrait)');
  const coarse = lock === 'any' ? null : media('(pointer: coarse)');
  if (!portrait || !coarse) {
    fn(false);
    return () => undefined;
  }
  let last: boolean | null = null;
  const check = (): void => {
    const wrong = wrongOrientation(lock, portrait.matches, coarse.matches);
    if (wrong === last) return;
    last = wrong;
    fn(wrong);
  };
  portrait.addEventListener('change', check);
  coarse.addEventListener('change', check);
  check();
  return () => {
    portrait.removeEventListener('change', check);
    coarse.removeEventListener('change', check);
  };
}

let view: View = computeView(1280, 720);
let probe: HTMLElement | null = null;
let queued = 0;
const listeners = new Set<(v: View) => void>();

function readSafeArea(): Insets {
  if (!probe) return NO_INSETS;
  const cs = getComputedStyle(probe);
  const px = (v: string): number => parseFloat(v) || 0;
  return { top: px(cs.paddingTop), right: px(cs.paddingRight), bottom: px(cs.paddingBottom), left: px(cs.paddingLeft) };
}

function measure(): View {
  return computeView(window.innerWidth, window.innerHeight, readSafeArea(), window.devicePixelRatio || 1);
}

function publish(): void {
  queued = 0;
  view = measure();
  const root = document.documentElement.style;
  root.setProperty('--view-left', `${view.left}px`);
  root.setProperty('--view-top', `${view.top}px`);
  root.setProperty('--view-w', `${view.cssW}px`);
  root.setProperty('--view-h', `${view.cssH}px`);
  for (const fn of listeners) fn(view);
}

function schedule(): void {
  if (!queued) queued = requestAnimationFrame(publish);
}

/** Measure once and start tracking resizes and rotations. Call at startup before creating the game. */
export function initView(): View {
  probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText =
    'position:fixed;inset:0;visibility:hidden;pointer-events:none;' +
    'padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
  document.body.appendChild(probe);
  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange', schedule);
  window.visualViewport?.addEventListener('resize', schedule);
  publish();
  return view;
}

export function getView(): View {
  return view;
}

/** Called after every resize or rotation with the new view. Returns an unsubscribe function. */
export function onViewChange(fn: (v: View) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Two frames have been painted: what was just put on the page, or on a screen, stands there. A hidden tab paints none and waits a quarter of a second instead. */
export function painted(): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      window.clearInterval(timer);
      resolve();
    };
    const timer = window.setInterval(() => {
      if (document.hidden) done();
    }, 250);
    requestAnimationFrame(() => requestAnimationFrame(done));
  });
}

/** CSS client coordinates (pointer events) to logical game units. */
export function toLogical(clientX: number, clientY: number): { x: number; y: number } {
  return { x: (clientX - view.left) / view.scale, y: (clientY - view.top) / view.scale };
}

/** Safe-area insets in logical units, for in-game HUD elements that must avoid notches. */
export function safeLogical(): Insets {
  const s = view.safe;
  const k = 1 / view.scale;
  return {
    top: Math.max(0, s.top - view.top) * k,
    right: Math.max(0, s.right - view.left) * k,
    bottom: Math.max(0, s.bottom - view.top) * k,
    left: Math.max(0, s.left - view.left) * k,
  };
}
