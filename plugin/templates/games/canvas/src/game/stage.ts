// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// The canvas: sized to the logical view (letterboxed beyond VIEW.maxAspect), sharp on high-DPI
// screens, cleared and painted with the backdrop every frame, with screenshake applied to the
// whole scene. Draw in logical units between begin() and end().
// Pixel art (VIEW.pixelArt): the backing is the logical size, smoothing is off, and CSS shows it at a whole number of
// device pixels per unit (core/scale.ts, .pixel-canvas in ui.css); draw at whole-unit coordinates.

import { PALETTE, VIEW } from '../core/constants';
import type { ShakeOffset } from '../core/juice';
import type { View } from '../core/scale';

export class Stage {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  private view: View;

  constructor(parent: HTMLElement, view: View) {
    this.canvas = document.createElement('canvas');
    this.canvas.style.position = 'absolute';
    if (VIEW.pixelArt) this.canvas.classList.add('pixel-canvas');
    parent.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d') as CanvasRenderingContext2D;
    this.view = view;
    this.resize(view);
  }

  resize(view: View): void {
    this.view = view;
    const c = this.canvas;
    c.style.left = `${view.left}px`;
    c.style.top = `${view.top}px`;
    c.style.width = `${view.cssW}px`;
    c.style.height = `${view.cssH}px`;
    c.width = VIEW.pixelArt ? view.w : Math.max(1, Math.round(view.cssW * view.dpr));
    c.height = VIEW.pixelArt ? view.h : Math.max(1, Math.round(view.cssH * view.dpr));
  }

  /** Clear, paint the backdrop and set up logical units with the shake applied. */
  begin(s: ShakeOffset, time: number): CanvasRenderingContext2D {
    const { ctx, view } = this;
    const k = this.canvas.width / view.w;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    // Setting the canvas size resets this: set it every frame.
    ctx.imageSmoothingEnabled = !VIEW.pixelArt;
    const g = ctx.createRadialGradient(view.w / 2, view.h * 0.45, 0, view.w / 2, view.h * 0.45, Math.max(view.w, view.h) * 0.75);
    g.addColorStop(0, PALETTE.bgAlt);
    g.addColorStop(1, PALETTE.bgDeep);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, view.w, view.h);
    // Slowly drifting dot pattern.
    ctx.fillStyle = PALETTE.dots;
    const step = 48;
    const off = (time * 8) % step;
    for (let y = -step + off; y < view.h + step; y += step) {
      for (let x = -step + off; x < view.w + step; x += step) {
        ctx.beginPath();
        ctx.arc(x, y, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.save();
    ctx.translate(view.w / 2 + s.x, view.h / 2 + s.y);
    ctx.rotate(s.angle);
    ctx.translate(-view.w / 2, -view.h / 2);
    return ctx;
  }

  end(): void {
    this.ctx.restore();
  }

  /** Darken the whole frame (e.g. the attract demo behind the title text). */
  dim(alpha: number): void {
    const { ctx, view } = this;
    ctx.fillStyle = PALETTE.bg;
    ctx.globalAlpha = alpha;
    ctx.fillRect(0, 0, view.w, view.h);
    ctx.globalAlpha = 1;
  }
}

/** '#rrggbb' + alpha -> 'rgba(r, g, b, a)' for gradients and glows. */
export function withAlpha(hex: string, alpha: number): string {
  const v = parseInt(hex.slice(1, 7), 16);
  return `rgba(${(v >> 16) & 255}, ${(v >> 8) & 255}, ${v & 255}, ${alpha})`;
}

/** Rounded rectangle path helper. */
export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
