// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// The canvas and the page: its size on every window, sharp on high-DPI screens (or whole pixels: VIEW.pixelArt), the
// shake and the particles of core/juice.ts, the room a board has beside notches and thumbs, and where a drawn thing
// stands on the page (boxOf; core/scale.ts toLogical goes the other way). Nothing here is the game's look.
// Everything is drawn in game units (the view's short side is 720, or VIEW.pixelShort's), whole, every frame: a picture
// the browser drops (a lost context) is back with the next one.

import { VIEW } from '../core/constants';
import { Particles, shake } from '../core/juice';
import { safeLogical, type View } from '../core/scale';
import type { Box } from '../ui/focus';
import { readDrawings } from '../ui/sight';
import { touchInsets } from '../ui/touch';
import { drawnBy } from './drawn';

export class Stage {
  readonly canvas = document.createElement('canvas');
  readonly particles = new Particles(400);
  /** What each frame is cleared to. */
  background: string | CanvasGradient | CanvasPattern = '#000';
  private readonly ctx: CanvasRenderingContext2D;
  private view: View;
  /** What draws the frames, for the look at what stands on them (drawn.ts). */
  private paint: (ctx: CanvasRenderingContext2D) => void = () => undefined;

  constructor(parent: HTMLElement, view: View) {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('This browser could not make a 2D canvas.');
    this.ctx = ctx;
    this.view = view;
    this.canvas.style.position = 'absolute';
    if (VIEW.pixelArt) this.canvas.className = 'pixel-canvas'; // ui/base.css
    parent.append(this.canvas);
    this.resize(view);
    readDrawings(() => drawnBy(this.paint, this.canvas, this.canvas.width / this.view.w, (box) => this.boxOf(box)));
  }

  /** On every resize and turn (core/scale.ts). Past VIEW.maxAspect the page's background shows beside the canvas. */
  resize(view: View): void {
    this.view = view;
    Object.assign(this.canvas.style, { left: `${view.left}px`, top: `${view.top}px`, width: `${view.cssW}px`, height: `${view.cssH}px` });
    // pixel art: one canvas pixel per game unit, and CSS shows it at a whole number of the screen's
    this.canvas.width = VIEW.pixelArt ? view.w : Math.max(1, Math.round(view.cssW * view.dpr));
    this.canvas.height = VIEW.pixelArt ? view.h : Math.max(1, Math.round(view.cssH * view.dpr));
  }

  /**
   * The part of the view that is clear of the notches and of the player's thumbs, `margin` units inside it: fit a board
   * in here. The thumbs take the foot of an upright phone and the sides of one held across; it stays the same behind the
   * pause, so the board never jumps.
   */
  room(margin = 0): Box {
    const { w, h, portrait } = this.view;
    const safe = safeLogical();
    const thumbs = touchInsets();
    const left = Math.max(safe.left, portrait ? 0 : thumbs.left) + margin;
    const right = Math.max(safe.right, portrait ? 0 : thumbs.right) + margin;
    const top = safe.top + margin;
    const bottom = Math.max(safe.bottom, portrait ? thumbs.bottom : 0) + margin;
    return { x: left, y: top, w: Math.max(1, w - left - right), h: Math.max(1, h - top - bottom) };
  }

  /** Where a thing drawn at `box` (game units) stands on the page, in CSS pixels, for menu.over(). */
  boxOf(box: Box): Box {
    const { left, top, scale } = this.view;
    return { x: left + box.x * scale, y: top + box.y * scale, w: box.w * scale, h: box.h * scale };
  }

  /** Draw one frame: the background, what `paint` draws, the particles. Nothing moves here, only in the game's step. */
  render(paint: (ctx: CanvasRenderingContext2D) => void): void {
    const { ctx, view } = this;
    const { x, y, angle } = shake.offset;
    const k = this.canvas.width / view.w;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.imageSmoothingEnabled = !VIEW.pixelArt; // a new size sets it back
    ctx.fillStyle = this.background;
    ctx.fillRect(0, 0, view.w, view.h);
    // the shake turns the picture about its middle; pixel art only shifts, by whole pixels
    ctx.translate(view.w / 2 + (VIEW.pixelArt ? Math.round(x) : x), view.h / 2 + (VIEW.pixelArt ? Math.round(y) : y));
    if (!VIEW.pixelArt) ctx.rotate(angle);
    ctx.translate(-view.w / 2, -view.h / 2);
    ctx.save();
    this.paint = paint;
    paint(ctx);
    ctx.restore();
    for (const p of this.particles.list) {
      ctx.globalAlpha = p.life / p.maxLife;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    ctx.globalAlpha = 1;
  }
}
