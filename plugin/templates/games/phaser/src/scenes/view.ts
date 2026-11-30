// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// High-DPI rendering for Phaser. Scenes work in game units (core/scale.ts: the short side is
// always 720 units); the canvas is sized in device pixels and the main camera zooms by the ratio,
// so lines, text and shapes stay sharp on phones instead of being upscaled from 720 px.
// Pixel art (VIEW.pixelArt): the canvas is the logical size (one canvas pixel per game unit, camera zoom 1) and
// Phaser's Scale.NONE zoom shows it at a whole number of device pixels per unit (cssZoom()), never a fraction.

import Phaser from 'phaser';
import { VIEW } from '../core/constants';
import { getView } from '../core/scale';

/** Largest canvas side in device pixels (fill-rate cap on big high-DPI screens). */
const MAX_CANVAS_SIDE = 2560;

/** Canvas pixels per game unit: device pixels (capped for fill-rate), or 1 in pixel-art mode. */
export function renderZoom(): number {
  if (VIEW.pixelArt) return 1;
  const v = getView();
  return Math.max(0.25, Math.min(v.scale * v.dpr, MAX_CANVAS_SIDE / Math.max(v.w, v.h)));
}

/** CSS pixels per canvas pixel (Scale.NONE zoom in pixel-art mode): the whole-number pixel scale / devicePixelRatio. */
export function cssZoom(): number {
  const v = getView();
  return VIEW.pixelArt ? v.pixelScale / v.dpr : 1;
}

/** Canvas size in device pixels for the current view (main.ts passes it to Phaser). */
export function canvasSize(): { width: number; height: number } {
  const v = getView();
  const z = renderZoom();
  return { width: Math.max(1, Math.round(v.w * z)), height: Math.max(1, Math.round(v.h * z)) };
}

/** The play area in game units; the camera shows exactly 0..w x 0..h. */
export function viewSize(): { w: number; h: number } {
  const v = getView();
  return { w: v.w, h: v.h };
}

/** Fit the main camera to the canvas: zoom to device pixels and center on the play area. */
export function fitCamera(scene: Phaser.Scene): void {
  const cam = scene.cameras.main;
  const { w, h } = viewSize();
  cam.setSize(scene.scale.width, scene.scale.height);
  cam.setZoom(renderZoom());
  cam.centerOn(w / 2, h / 2);
}

/**
 * Fade the game canvas in from the page background over `ms` of wall time (a CSS animation). Never camera.fadeIn: it
 * runs on game time, and the playtest kit pauses the game clock at ready, so a capture before any tick would freeze on
 * the fade's first colour. The page background is PALETTE.bg, so it looks like a camera fade from the background.
 */
export function fadeIn(scene: Phaser.Scene, ms: number): void {
  const canvas = scene.game.canvas;
  if (canvas && typeof canvas.animate === 'function') canvas.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: 'ease-out' });
}

/** Keep a scene's camera fitted and call `layout` (in game units) after every resize or rotation. */
export function onResize(scene: Phaser.Scene, layout: (w: number, h: number) => void): void {
  const handler = (): void => {
    fitCamera(scene);
    const { w, h } = viewSize();
    layout(w, h);
  };
  scene.scale.on(Phaser.Scale.Events.RESIZE, handler);
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => scene.scale.off(Phaser.Scale.Events.RESIZE, handler));
}
