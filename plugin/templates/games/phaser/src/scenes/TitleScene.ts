// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Title backdrop (attract mode) behind the DOM title screen: the arena with drifting pickups and
// hazards and the player cruising around. TEMPLATE PLACEHOLDER: show the game's own world here.
// No input here; core/flow.ts starts the game. Cosmetic, so its randomness is fxRand (never the seeded random()).
// The fade-in runs on wall time (fadeIn in view.ts), so a paused-clock capture never freezes on it.

import Phaser from 'phaser';
import { fxRand } from '../core/juice';
import { drawArena, fitSprite, TEX } from './art';
import { fadeIn, fitCamera, onResize, viewSize } from './view';

interface Drifter {
  img: Phaser.GameObjects.Image;
  vx: number;
  vy: number;
  spin: number;
}

export class TitleScene extends Phaser.Scene {
  private arena!: Phaser.GameObjects.Graphics;
  private drifters: Drifter[] = [];
  private hero!: Phaser.GameObjects.Image;
  private t = 0;

  constructor() {
    super('Title');
  }

  create(): void {
    fitCamera(this);
    const { w, h } = viewSize();
    this.arena = this.add.graphics();
    drawArena(this.arena, w, h);
    this.drifters = [];
    for (let i = 0; i < 16; i++) {
      const key = i % 3 === 0 ? 'hazard' : 'pickup';
      const img = this.add
        .image(fxRand(0, w), fxRand(0, h), key)
        .setAlpha(key === 'pickup' ? 0.8 : 0.6)
        .setScale(fxRand(0.7, 1.25) / TEX);
      this.drifters.push({ img, vx: fxRand(-40, 40), vy: fxRand(-30, 30), spin: fxRand(-1.2, 1.2) });
    }
    this.hero = fitSprite(this.add.image(w / 2, h / 2, 'player').setDepth(5));
    this.t = 0;
    onResize(this, (nw, nh) => drawArena(this.arena, nw, nh));
    fadeIn(this, 300);
  }

  update(_time: number, deltaMs: number): void {
    const dt = Math.min(deltaMs / 1000, 0.05);
    this.t += dt;
    const { w, h } = viewSize();
    for (const d of this.drifters) {
      d.img.x += d.vx * dt;
      d.img.y += d.vy * dt;
      d.img.rotation += d.spin * dt;
      if (d.img.x < -40) d.img.x = w + 40;
      if (d.img.x > w + 40) d.img.x = -40;
      if (d.img.y < -40) d.img.y = h + 40;
      if (d.img.y > h + 40) d.img.y = -40;
    }
    const x = w / 2 + Math.cos(this.t * 0.55) * w * 0.34;
    const y = h / 2 + Math.sin(this.t * 1.1) * h * 0.3;
    this.hero.setRotation(Math.atan2(y - this.hero.y, x - this.hero.x)).setPosition(x, y);
  }
}
