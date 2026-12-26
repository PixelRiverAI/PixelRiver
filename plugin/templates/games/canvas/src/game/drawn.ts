// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// What a frame draws on the canvas and where, for ui/sight.ts, which holds the words against each other and against what they
// stand on (dev and playtest builds). A canvas keeps no list of what is on it, so the frame is drawn once more, onto nothing,
// and each call says where it lands, turned and clipped as it is. Words copied from a canvas of their own come as a picture:
// menu.over() takes where those stand (`words`).

import type { WordTaker } from '../core/pixel-font';
import type { Box } from '../ui/focus';
import { alphaOf, part, placeOf, SOLID, solidPart, type Drawing, type Place, type Point } from '../ui/sight';

/** The corners of the box from x0, y0 to x1, y1, the first two along its top. */
const box = (x0: number, y0: number, x1: number, y1: number): Point[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const pairs = (...n: number[]): Point[] => n.flatMap((x, i) => (i % 2 ? [] : [{ x, y: n[i + 1] }]));
const ring = (x: number, y: number, rx: number, ry: number, turn = 0): Point[] =>
  Array.from({ length: 16 }, (_, i) => [rx * Math.cos((i * Math.PI) / 8), ry * Math.sin((i * Math.PI) / 8)]).map(([u, v]) => ({ x: x + u * Math.cos(turn) - v * Math.sin(turn), y: y + u * Math.sin(turn) + v * Math.cos(turn) }));

/** The points between which each path call stays. */
const PATH: Record<string, (...n: number[]) => Point[]> = {
  moveTo: pairs,
  lineTo: pairs,
  arcTo: (x0, y0, x1, y1) => pairs(x0, y0, x1, y1),
  quadraticCurveTo: pairs,
  bezierCurveTo: pairs,
  rect: (x, y, w, h) => box(x, y, x + w, y + h),
  roundRect: (x, y, w, h) => box(x, y, x + w, y + h),
  arc: (x, y, r) => ring(x, y, r, r),
  ellipse: ring,
};

/** The outline around points, without an inward corner. */
function hull(points: readonly Point[]): Point[] {
  const out: Point[] = [];
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  for (const side of [sorted, [...sorted].reverse()]) {
    const from = out.length;
    for (const p of side) {
      const inward = ([a, b]: Point[]): boolean => (b.x - a.x) * (p.y - a.y) <= (b.y - a.y) * (p.x - a.x);
      while (out.length > from + 1 && inward(out.slice(-2))) out.pop();
      out.push(p);
    }
    out.pop();
  }
  return out;
}

/** What `paint` draws, in its order. `base`: what the canvas is scaled by before it; `place`: from its units to the window's CSS pixels. */
export function drawnBy(paint: (ctx: CanvasRenderingContext2D) => void, canvas: HTMLCanvasElement, base: number, place: (box: Box) => Box): Drawing[] {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return [];
  ctx.setTransform(base, 0, 0, base, 0, 0);
  ctx.direction = getComputedStyle(canvas).direction === 'rtl' ? 'rtl' : 'ltr'; // a canvas that is not on the page does not know the page's
  const out: Drawing[] = [];
  let path: Point[] = [];
  /** The outlines clip() cut to; null for one nobody can say (a Path2D). */
  let clips: (Place | null)[] = [];
  const saved: (typeof clips)[] = [];
  const onPage = (points: readonly Point[]): Point[] => {
    const at = ctx.getTransform();
    return points.map((p) => at.transformPoint(p)).map(({ x, y }) => place({ x: x / base, y: y / base, w: 0, h: 0 }));
  };
  const drew = (at: Place | null, more: Partial<Drawing> = {}): void => {
    if (ctx.globalAlpha < 0.5) return; // a shade, or on its way out
    const known = at !== null && !clips.includes(null);
    const seen = clips.reduce<Place | null>((left, clip) => left && clip && part(left, clip), at);
    const clear = more.clear || ctx.globalAlpha < SOLID || ctx.globalCompositeOperation !== 'source-over';
    if (seen) out.push({ ground: () => seen, ...more, clear, box: seen });
    else if (!known && !clear && more.text === undefined) out.push({ box: null }); // (words that a clip may hide are not said)
  };
  const drewWords: WordTaker['drewWords'] = (text, ...reach) => {
    const { a, b } = ctx.getTransform();
    if (text.trim()) drew(placeOf(onPage(box(...reach)), Math.atan2(b, a)), { text });
  };
  const words = (text: string, x: number, y: number, room = Infinity): void => {
    const m = ctx.measureText(text);
    const k = Math.min(1, room / m.width); // squeezed towards x
    if (k > 0) drewWords(text, x - m.actualBoundingBoxLeft * k, y - m.actualBoundingBoxAscent, x + m.actualBoundingBoxRight * k, y + m.actualBoundingBoxDescent);
  };
  /** The path that was begun, unless the call brings its own. */
  const outline = (own: unknown): Place | null => (own instanceof Path2D ? null : placeOf(hull(path)));
  const filled = (at: Place | null): void => drew(at, { clear: ctx.globalAlpha * alphaOf(ctx.fillStyle) < SOLID });
  const hasShape = (own: unknown): boolean => path.length > 0 || own instanceof Path2D;
  const plate = (x: number, y: number, w: number, h: number): Place => placeOf(onPage(box(x, y, x + w, y + h)));
  const calls: Record<string, (...args: never[]) => void> = {
    drewWords,
    fillText: words,
    strokeText: words,
    fill: (own?: unknown) => { if (hasShape(own)) filled(outline(own)); },
    stroke: (own?: unknown) => { if (hasShape(own)) drew(outline(own), { clear: true }); },
    fillRect: (x: number, y: number, w: number, h: number) => filled(plate(x, y, w, h)),
    strokeRect: (x: number, y: number, w: number, h: number) => drew(plate(x, y, w, h), { clear: true }),
    drawImage: (image: HTMLImageElement | HTMLCanvasElement | ImageBitmap | OffscreenCanvas, ...n: number[]) => {
      const [width, height] = 'naturalWidth' in image ? [image.naturalWidth, image.naturalHeight] : [image.width, image.height];
      const [x, y, w = width, h = height] = n.length > 4 ? n.slice(4) : n;
      const from: [number, number, number, number] = n.length > 4 ? [n[0], n[1], n[2], n[3]] : [0, 0, width, height];
      const [at, cuts] = [onPage(box(x, y, x + w, y + h)), clips];
      const ground = (): Place | null => {
        const art = solidPart(image, from);
        const to = ({ x: u, y: v }: Point): Point => ({ x: at[0].x + (at[1].x - at[0].x) * u + (at[3].x - at[0].x) * v, y: at[0].y + (at[1].y - at[0].y) * u + (at[3].y - at[0].y) * v });
        return art && cuts.reduce<Place | null>((left, clip) => left && clip && part(left, clip), placeOf(box(art.x, art.y, art.x + art.w, art.y + art.h).map(to)));
      };
      drew(placeOf(at), { ground });
    },
    beginPath: () => { path = []; },
    clip: (own?: unknown) => { clips = [...clips, outline(own)]; },
    save: () => {
      saved.push(clips);
      ctx.save();
    },
    restore: () => {
      clips = saved.pop() ?? clips;
      ctx.restore();
    },
  };
  paint(new Proxy(ctx, {
    get: (_, key) => {
      if (key === 'canvas') return canvas;
      const name = String(key);
      if (Object.hasOwn(calls, name)) return calls[name];
      const value: unknown = Reflect.get(ctx, key);
      if (typeof value !== 'function') return value;
      return (...args: number[]) => {
        if (Object.hasOwn(PATH, name)) path.push(...onPage(PATH[name](...args)));
        return Reflect.apply(value, ctx, args);
      };
    },
    has: (_, key) => key in calls || key in ctx,
    set: (_, key, value) => Reflect.set(ctx, key, value),
  }));
  return out;
}
