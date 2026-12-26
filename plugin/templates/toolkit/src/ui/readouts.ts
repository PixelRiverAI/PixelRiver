// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Sums behind a game's readouts, on game time (a paused or stepped game shows them where play left them). They return
// numbers or set the text of the game's own element; what a readout looks like, and whether there is one, is the game's.

import { now } from '../core/kit';

const NUMBERS = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

/** One number format for the whole game: 26401 is "26,401". */
export const formatNumber = (value: number): string => NUMBERS.format(value);

/**
 * What was just lost, draining away: give it the value now, every frame, and it returns the old value it still shows,
 * falling to the new one over `ms`. Draw the part between the two in another way, so a hit reads at a glance.
 */
export function trail(ms = 600): (value: number) => number {
  let last: number | null = null;
  let from = 0;
  let at = 0;
  return (value) => {
    const t = now();
    const shown = (): number => (last === null || t < at || t - at >= ms ? value : Math.max(value, last + (from - last) * Math.min(1, 2 * (1 - (t - at) / ms))));
    if (last === null || value > last) from = value;
    else if (value < last) {
      from = Math.max(shown(), last);
      at = t;
    }
    last = value;
    return shown();
  };
}

/**
 * Where a pointer to something out of sight belongs: `x` and `y` run 0..1 across the view (outside it when out of
 * sight), `inset` keeps the pointer that share clear of the edges. Null while the thing is in sight.
 */
export function edgeOf(x: number, y: number, inset = 0.06): { x: number; y: number; angle: number } | null {
  if (x >= 0 && x <= 1 && y >= 0 && y <= 1) return null;
  const dx = x - 0.5;
  const dy = y - 0.5;
  const k = (0.5 - inset) / Math.max(Math.abs(dx), Math.abs(dy));
  return { x: 0.5 + dx * k, y: 0.5 + dy * k, angle: Math.atan2(dy, dx) };
}

/** Text that shows for `ms` of game time in the game's own element, then hides it: say(el)('One left', 1400). */
export function say(el: HTMLElement): (text: string, ms?: number) => void {
  let until = 0;
  let since = 0;
  let frame = 0;
  const tick = (): void => {
    const t = now();
    // a clock set back (a restart, a restore) ends it too
    el.hidden = t >= until || t < since;
    frame = el.hidden ? 0 : requestAnimationFrame(tick);
  };
  el.hidden = true;
  el.setAttribute('aria-live', 'polite');
  return (text, ms = 1400) => {
    el.textContent = text;
    since = now();
    until = since + ms;
    cancelAnimationFrame(frame);
    tick();
  };
}
