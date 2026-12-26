// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Where the focus goes from one thing to the next, by where they stand on the screen: a ring, a map, scattered things in
// a scene or a grid work without being told. Pure geometry: no DOM, no game.

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Dir = 'up' | 'down' | 'left' | 'right';

/** A box seen along `dir`: where it starts, ends and has its middle, growing the way the press points; and across it. */
function seen(b: Box, dir: Dir): { from: number; to: number; mid: number; lo: number; hi: number; across: number } {
  const flat = dir === 'left' || dir === 'right';
  const [start, size, lo, wide] = flat ? [b.x, b.w, b.y, b.h] : [b.y, b.h, b.x, b.w];
  const back = dir === 'left' || dir === 'up';
  const [from, to] = back ? [-(start + size), -start] : [start, start + size];
  return { from, to, mid: (from + to) / 2, lo, hi: lo + wide, across: lo + wide / 2 };
}

/** The gap between two boxes across the press: 0 when they share a row (or a column). */
const aside = (a: ReturnType<typeof seen>, b: ReturnType<typeof seen>): number => Math.max(0, b.lo - a.hi, a.lo - b.hi);

/**
 * The nearest box from `from` in `dir`: what lies straight ahead first, else what only sticks out that way and stands more
 * that way than aside (a small thing below the end of a wide one). -1 when nothing does.
 */
export function neighbour(boxes: readonly Box[], from: number, dir: Dir): number {
  const me = seen(boxes[from], dir);
  const nearest = (cost: (it: ReturnType<typeof seen>, side: number) => number): number => {
    let best = -1;
    let least = Infinity;
    boxes.forEach((box, i) => {
      if (i === from) return;
      const it = seen(box, dir);
      const c = cost(it, aside(me, it));
      if (c < least) [least, best] = [c, i];
    });
    return best;
  };
  // ahead: past my edge, or, for overlapping things, past my middle in the same row
  const ahead = nearest((it, side) => (it.mid > me.to || (side === 0 && it.mid > me.mid + 1) ? Math.max(0, it.from - me.to) + 3 * side + 0.2 * Math.abs(it.across - me.across) : Infinity));
  if (ahead >= 0) return ahead;
  return nearest((it) => (it.to > me.to + 1 && it.mid - me.mid >= Math.abs(it.across - me.across) ? Math.hypot(it.mid - me.mid, it.across - me.across) : Infinity));
}

/** The other end of my own row or column (a list wraps round); `from` when it holds nothing else. */
export function wrapped(boxes: readonly Box[], from: number, dir: Dir): number {
  const me = seen(boxes[from], dir);
  let best = from;
  boxes.forEach((box, i) => {
    if (aside(me, seen(box, dir)) === 0 && seen(box, dir).mid < seen(boxes[best], dir).mid) best = i;
  });
  return best;
}

/** The boxes no run of presses reaches from `start`: a layout with any needs a data-up, -down, -left or -right. */
export function unreached(boxes: readonly Box[], start: number, next: (from: number, dir: Dir) => number = (i, dir) => {
  const n = neighbour(boxes, i, dir);
  return n < 0 ? wrapped(boxes, i, dir) : n;
}): number[] {
  const seenAt = new Set([start]);
  const queue = [start];
  for (let i = queue.pop(); i !== undefined; i = queue.pop()) {
    for (const dir of ['up', 'down', 'left', 'right'] as const) {
      const n = next(i, dir);
      if (seenAt.has(n)) continue;
      seenAt.add(n);
      queue.push(n);
    }
  }
  return boxes.map((_, i) => i).filter((i) => !seenAt.has(i));
}
