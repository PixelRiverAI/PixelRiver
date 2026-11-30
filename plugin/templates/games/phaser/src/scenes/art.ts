// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Code-drawn art: textures generated once at boot from PALETTE, plus the arena backdrop.
// TEMPLATE PLACEHOLDERS (grey greybox shapes): redraw everything to the game's art direction, or
// load image files in BootScene.preload() (put them in public/).

import Phaser from 'phaser';
import { PALETTE, TUNING } from '../core/constants';

/**
 * Textures are drawn at TEX x their game size and shown at scale 1/TEX (see `fitSprite`), so they
 * stay sharp when the camera zooms for high-DPI screens (scenes/view.ts).
 */
export const TEX = 2;

const colorCache = new Map<string, number>();

/** '#rrggbb' -> 0xrrggbb (cached; Phaser Graphics takes numbers). */
export function col(hex: string): number {
  let v = colorCache.get(hex);
  if (v === undefined) {
    v = parseInt(hex.slice(1, 7), 16);
    colorCache.set(hex, v);
  }
  return v;
}

/** Show a supersampled sprite at game size; with `radius`, give its physics body a circle of that many game units. */
export function fitSprite<T extends Phaser.GameObjects.Image>(sprite: T, radius?: number): T {
  sprite.setScale(1 / TEX);
  const body = sprite.body as Phaser.Physics.Arcade.Body | null;
  if (radius !== undefined && body) {
    const r = radius * TEX;
    body.setCircle(r, sprite.width / 2 - r, sprite.height / 2 - r);
  }
  return sprite;
}

function star(g: Phaser.GameObjects.Graphics, cx: number, cy: number, points: number, outer: number, inner: number): void {
  const pts: Phaser.Math.Vector2[] = [];
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2;
    pts.push(new Phaser.Math.Vector2(cx + Math.cos(a) * r, cy + Math.sin(a) * r));
  }
  g.fillPoints(pts, true);
}

/** Build every texture the scenes use. Call once (BootScene). */
export function makeTextures(scene: Phaser.Scene): void {
  const g = scene.make.graphics({}, false);
  const k = TEX;

  // Player: a disc with a rim and an eye that shows facing (+x).
  {
    const r = TUNING.player.radius * k;
    const s = Math.ceil(r * 2 + 16 * k);
    const c = s / 2;
    g.clear();
    g.fillStyle(col(PALETTE.player), 1).fillCircle(c, c, r);
    g.lineStyle(3 * k, col(PALETTE.playerCore), 0.9).strokeCircle(c, c, r - 1.5 * k);
    g.fillStyle(col(PALETTE.playerCore), 1).fillCircle(c + r * 0.38, c, r * 0.32);
    g.fillStyle(col(PALETTE.bg), 1).fillCircle(c + r * 0.48, c, r * 0.15);
    g.generateTexture('player', s, s);
  }

  // Pickup: a faceted diamond.
  {
    const r = TUNING.pickups.radius * k;
    const s = Math.ceil(r * 2 + 16 * k);
    const c = s / 2;
    const w = r * 0.85;
    const h = r * 1.2;
    g.clear();
    g.fillStyle(col(PALETTE.pickupDark), 1).fillTriangle(c, c - h, c - w, c, c, c + h);
    g.fillStyle(col(PALETTE.pickup), 1).fillTriangle(c, c - h, c + w, c, c, c + h);
    g.fillStyle(col(PALETTE.pickupLight), 1).fillTriangle(c, c - h, c - w * 0.55, c - h * 0.2, c, c - h * 0.1);
    g.lineStyle(2 * k, col(PALETTE.pickupLight), 0.9);
    g.strokeTriangle(c, c - h, c - w, c, c + w, c);
    g.generateTexture('pickup', s, s);
  }

  // Hazard: a spiky mine with a dark core.
  {
    const r = TUNING.hazards.radius * k;
    const s = Math.ceil(r * 2 + 18 * k);
    const c = s / 2;
    g.clear();
    g.fillStyle(col(PALETTE.hazard), 1);
    star(g, c, c, 8, r + 6 * k, r * 0.62);
    g.fillStyle(col(PALETTE.hazardDark), 1).fillCircle(c, c, r * 0.5);
    g.fillStyle(col(PALETTE.ink), 1).fillCircle(c, c, r * 0.16);
    g.generateTexture('hazard', s, s);
  }

  g.destroy();
}

/** The arena backdrop in game units: flat fill, grid and a rim. */
export function drawArena(g: Phaser.GameObjects.Graphics, w: number, h: number): void {
  g.clear();
  g.fillStyle(col(PALETTE.bg), 1).fillRect(0, 0, w, h);
  const step = 64;
  g.lineStyle(1, col(PALETTE.grid), 1);
  for (let x = (w / 2) % step; x < w; x += step) g.lineBetween(x, 0, x, h);
  for (let y = (h / 2) % step; y < h; y += step) g.lineBetween(0, y, w, y);
  g.lineStyle(3, col(PALETTE.rim), 1).strokeRect(1.5, 1.5, w - 3, h - 3);
}
