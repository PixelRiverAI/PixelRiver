// The playtest's page code: functions whose text ships into the game page. playtest.mts passes readHookProbe (readHook),
// findSmokeTarget (the touch smoke path's steps) and canvasFiltersProbe (readCanvasFilters, a page that timed out) to
// page.evaluate, which ships their toString(). Node strips a .mts file's types by blanking them with spaces, so a typed
// function would ship the gaps: they stay JavaScript, typed by playtest.page.d.mts beside them and checked by
// tsconfig.page.json as page code. The first two are the text playtest.mts shipped before they moved here, byte for
// byte: readHookProbe's inner lines keep the indentation they had inside its page.evaluate call.

/**
 * In the page (readHook): the game's test surface, the playtest kit's window.__playtest (version 2) first, else the
 * version-1 window.__pixelriver test hook, its state cloned through JSON; null when there is neither.
 */
export const readHookProbe = () => {
      const kit = window.__playtest;
      const h = kit && typeof kit.state === 'function' ? kit : window.__pixelriver;
      if (!h || typeof h.state !== 'function') return null;
      const isKit = h === kit && h.version === 2;
      try {
        const s = JSON.parse(JSON.stringify(h.state() ?? null));
        if (isKit && s && typeof s === 'object' && s.clock) return { kit: true, game: s.game ?? null, clock: s.clock, objectives: s.objectives ?? [] };
        return { kit: false, game: s };
      } catch (e) {
        return { kit: isKit, game: { error: String((e && e.message) || e) } };
      }
    };

/**
 * In the page: the first visible element of a smoke target (Play, the touch stick, a d-pad right, the action button),
 * or for `direct` the game's largest visible canvas when the page declares a direct touch layout
 * (`<html data-touch-layout="direct">`, the starters' ui/touch.ts: no stick, the game takes touches itself).
 */
export function findSmokeTarget(kind) {
  const W = innerWidth;
  const H = innerHeight;
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < W && r.top < H && cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05;
  };
  const desc = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''}`;
  const out = (el, how) => {
    const r = el.getBoundingClientRect();
    return { x: Math.round(Math.min(W - 1, Math.max(0, r.left + r.width / 2))), y: Math.round(Math.min(H - 1, Math.max(0, r.top + r.height / 2))), el: desc(el), text: String(el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 24), how };
  };
  const lists = {
    play: ['[data-primary]', '[data-action="play"]', '[data-action="start"]'],
    stick: ['.touch-zone', '.touch-stick', '[data-touch="stick"]'],
    dpad: ['.touch-dpad-right', '[data-touch="right"]'],
    action: ['.touch-action', '[data-touch="action"]'],
  };
  if (kind === 'direct') {
    if (document.documentElement.getAttribute('data-touch-layout') !== 'direct') return null;
    const canvas = [...document.querySelectorAll('canvas')].filter(shown).sort((a, b) => b.getBoundingClientRect().width * b.getBoundingClientRect().height - a.getBoundingClientRect().width * a.getBoundingClientRect().height)[0];
    return canvas ? { ...out(canvas, 'drag'), step: 'drag on the game' } : null;
  }
  for (const sel of lists[kind] ?? []) for (const el of document.querySelectorAll(sel)) if (shown(el)) return out(el, kind === 'dpad' ? 'hold' : kind === 'stick' ? 'drag' : 'tap');
  if (kind === 'play') {
    for (const el of document.querySelectorAll('button, [role=button], a[href], input[type=button], input[type=submit]')) {
      if (shown(el) && /^\s*(?:play|start|tap to (?:play|start)|new game|begin)\b/i.test(/** @type {HTMLElement} */ (el).innerText || /** @type {HTMLInputElement} */ (el).value || el.getAttribute('aria-label') || '')) return out(el, 'tap');
    }
  }
  return null;
}

/**
 * In the page (readCanvasFilters, when a capture or a page call timed out): the CSS filters the game's canvas (its
 * largest visible one) is redrawn through every frame. A filter on the canvas or on an element that holds it
 * (`holdsCanvas`), and a backdrop-filter on a visible element over at least a tenth of the canvas (`cover`: the share
 * of the canvas it covers); a plain filter on an element over the canvas filters only that element's own content, so
 * it is left out. A value whose every function changes nothing (blur(0px), brightness(1), hue-rotate(0deg): the
 * starters' menu screens compute blur(0px)) costs nothing and is left out too. A lesser suspect too (`hidden`): a
 * backdrop-filter on an element hidden at the time that is placed over the whole view (positioned absolute or fixed,
 * with inset 0 or 100% wide and high): a pause or settings screen, which redraws the canvas through its filter
 * whenever it shows (at another step of the run, or on another page the run has open at once). At most 3: backdrop
 * filters first, then filters, then the hidden ones, each by the largest cover; none when the page shows no canvas.
 */
export function canvasFiltersProbe() {
  const W = innerWidth;
  const H = innerHeight;
  // a filter list whose every function is the identity
  const identity = /^(?:\s*(?:blur\(0(?:px)?\)|(?:brightness|contrast|saturate|opacity)\((?:1|100%)\)|(?:grayscale|sepia|invert)\(0%?\)|hue-rotate\(0(?:deg|rad|grad|turn)?\)))+\s*$/;
  const costly = (v) => (v && v !== 'none' && !identity.test(v) ? v : null);
  const clip = (r) => ({ left: Math.max(0, r.left), top: Math.max(0, r.top), right: Math.min(W, r.right), bottom: Math.min(H, r.bottom) });
  const area = (b) => Math.max(0, b.right - b.left) * Math.max(0, b.bottom - b.top);
  const shown = (el) => {
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) <= 0.05) return false;
    // an ancestor's display, visibility or opacity hides it too
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    return area(clip(el.getBoundingClientRect())) > 0;
  };
  const desc = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''}`;
  // a hidden element placed over the whole view, read from its computed style (a display: none element has no box)
  const zero = (v) => v === '0px' || v === '0%';
  const whole = (v, n) => v === '100%' || parseFloat(v) >= n * 0.9;
  const fillsView = (cs) => (cs.position === 'absolute' || cs.position === 'fixed') && ((zero(cs.top) && zero(cs.left) && zero(cs.right) && zero(cs.bottom)) || (whole(cs.width, W) && whole(cs.height, H)));
  let canvas = null;
  let best = 0;
  for (const c of document.querySelectorAll('canvas')) {
    const a = area(clip(c.getBoundingClientRect()));
    if (a > best && shown(c)) {
      canvas = c;
      best = a;
    }
  }
  if (!canvas) return [];
  const box = clip(canvas.getBoundingClientRect());
  const found = [];
  const all = document.querySelectorAll('*');
  for (let i = 0; i < all.length && i < 5000; i++) {
    const el = all[i];
    const cs = getComputedStyle(el);
    const backdrop = costly(cs.backdropFilter);
    const filter = costly(cs.filter);
    if (!backdrop && !filter) continue;
    // the canvas is drawn through its own filter and its holders' (a holder's backdrop reads what is behind the holder)
    if (el.contains(canvas)) {
      if (filter) found.push({ el: desc(el), property: 'filter', value: filter.slice(0, 80), cover: 1, holdsCanvas: true });
      continue;
    }
    // over the canvas: a backdrop-filter re-reads the canvas behind it every frame (a plain filter does not)
    if (!backdrop) continue;
    if (!shown(el)) {
      // hidden now, over the whole view when it shows (a blurred pause or settings screen): a lesser suspect
      if (fillsView(cs)) found.push({ el: desc(el), property: 'backdrop-filter', value: backdrop.slice(0, 80), cover: 1, holdsCanvas: false, hidden: true });
      continue;
    }
    const r = clip(el.getBoundingClientRect());
    const cover = area({ left: Math.max(r.left, box.left), top: Math.max(r.top, box.top), right: Math.min(r.right, box.right), bottom: Math.min(r.bottom, box.bottom) }) / best;
    if (cover < 0.1) continue;
    found.push({ el: desc(el), property: 'backdrop-filter', value: backdrop.slice(0, 80), cover: Math.round(cover * 100) / 100, holdsCanvas: false });
  }
  const rank = (f) => (f.hidden ? 2 : f.property === 'backdrop-filter' ? 0 : 1);
  return found.sort((a, b) => rank(a) - rank(b) || b.cover - a.cover).slice(0, 3);
}
