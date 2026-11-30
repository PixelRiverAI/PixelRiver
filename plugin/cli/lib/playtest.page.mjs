// The playtest's page code: functions whose text ships into the game page. playtest.mts passes readHookProbe (readHook)
// and findSmokeTarget (the touch smoke path's steps) to page.evaluate, which ships their toString(). Node strips a .mts
// file's types by blanking them with spaces, so a typed function would ship the gaps: they stay JavaScript, typed by
// playtest.page.d.mts beside them and checked by tsconfig.page.json as page code. Each function's text is the one
// playtest.mts shipped before they moved here, byte for byte: readHookProbe's inner lines keep the indentation they had
// inside its page.evaluate call.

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
