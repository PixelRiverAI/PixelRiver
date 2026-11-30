// The critic packet's in-page helpers: functions whose text ships into the game's page (./critic-packet.mts passes each
// to page.evaluate, which sends its toString()). Node strips a .mts file's types by blanking them with spaces, so a
// typed function would ship the gaps: they stay JavaScript, typed by critic-packet.page.d.mts beside them and checked by
// tsconfig.page.json as page code. ./critic-packet.mts imports them.

// In-page helpers (ported from PixelRiver's standard capture set).
export const FIND_BUTTON = (src) => {
  const RE = new RegExp(src, 'i');
  const seen = new Set();
  const list = [];
  const add = (el) => {
    if (!seen.has(el)) {
      seen.add(el);
      list.push(el);
    }
  };
  document.querySelectorAll('button, [role="button"], input[type="button"], input[type="submit"], a, [onclick], [class*="btn" i], [class*="button" i]').forEach(add);
  const all = document.querySelectorAll('body *');
  for (let i = 0; i < all.length && i < 3000; i++) {
    const el = all[i];
    if (seen.has(el) || /^(SCRIPT|STYLE|CANVAS|svg|path|HTML|BODY)$/i.test(el.tagName)) continue;
    try {
      if (getComputedStyle(el).cursor === 'pointer') add(el);
    } catch (e) {}
  }
  for (const el of list) {
    const raw = String(el.innerText || el.value || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
    if (!raw || raw.length > 30) continue;
    if (!RE.test(raw.replace(/^[^\p{L}\p{N}]+/u, ''))) continue;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (r.width < 4 || r.height < 4 || cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.05) continue;
    const x = Math.min(Math.max(r.left + r.width / 2, 1), innerWidth - 1);
    const y = Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 1);
    if (r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) continue;
    const hit = document.elementFromPoint(x, y);
    if (hit && hit !== el && !el.contains(hit) && !hit.contains(el)) continue;
    window.__pixelriverPacketStart = el; // the play check looks for it still on screen
    return { x, y, text: raw.slice(0, 40) };
  }
  return null;
};

/** The first visible, unblocked element of the start markers, in marker order, the visible title screen's own first. */
export const FIND_MARKER = (selectors) => {
  const titles = [...document.querySelectorAll('[data-screen="title"]')];
  const inTitle = (el) => titles.some((t) => t.contains(el));
  for (const sel of selectors) {
    const all = [...document.querySelectorAll(sel)];
    for (const el of [...all.filter(inTitle), ...all.filter((e) => !inTitle(e))]) {
      if (el.disabled) continue;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width < 4 || r.height < 4 || cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.05) continue;
      if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      if (r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) continue;
      const x = Math.min(Math.max(r.left + r.width / 2, 1), innerWidth - 1);
      const y = Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 1);
      const hit = document.elementFromPoint(x, y);
      if (hit && hit !== el && !el.contains(hit) && !hit.contains(el)) continue;
      window.__pixelriverPacketStart = el;
      const text = String(el.innerText || el.value || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 40);
      return { x, y, text, selector: sel };
    }
  }
  return null;
};

/** The centre of the largest canvas (else the page), and what is under that point: a button there is not the game. */
export const CENTER_TARGET = () => {
  window.__pixelriverPacketStart = null;
  let best = null;
  for (const c of document.querySelectorAll('canvas')) {
    const r = c.getBoundingClientRect();
    const x0 = Math.max(0, r.left);
    const y0 = Math.max(0, r.top);
    const w = Math.min(innerWidth, r.right) - x0;
    const h = Math.min(innerHeight, r.bottom) - y0;
    if (w >= 4 && h >= 4 && (!best || w * h > best.w * best.h)) best = { x0, y0, w, h };
  }
  const at = best ? { x: best.x0 + best.w / 2, y: best.y0 + best.h / 2, target: 'canvas' } : { x: innerWidth / 2, y: innerHeight / 2, target: 'page' };
  const tag = (el) => {
    const t = el.tagName.toLowerCase();
    const attrs = [el.id ? `id="${el.id}"` : null, ...['data-action', 'data-screen', 'role'].map((a) => (el.getAttribute(a) == null ? null : `${a}="${el.getAttribute(a)}"`))].filter(Boolean);
    const text = t === 'canvas' ? '' : String(el.innerText || el.value || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 30);
    return `<${t}${attrs.length ? ` ${attrs.join(' ')}` : ''}>${text}</${t}>`;
  };
  const hit = document.elementFromPoint(at.x, at.y);
  const control = hit?.closest?.('button, a[href], input, select, textarea, label, summary, [role="button"], [role="link"], [role="menuitem"], [data-action], [onclick]');
  return { ...at, hit: hit ? tag(hit) : null, interactive: control ? tag(control) : null };
};

/**
 * After Start: a visible menu or dialog with buttons over the centre of the canvas (else of the page): a marked one
 * (the starters' `data-screen` screens other than play/hud, a dialog), or the title's own unmarked opaque layer still
 * up with the same buttons; and whether the button that started is still on screen. An unmarked layer that was not the
 * title (a DOM play board, a word or card panel) is play. `record` (on the title, before any start input) notes the
 * title's layer and returns null.
 */
export const PLAY_CHECK = (record) => {
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    if (el.checkVisibility) return el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) >= 0.05;
  };
  const label = (el) => String(el.innerText || el.value || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 30);
  const open = (el) => {
    const attrs = [el.id ? `id="${el.id}"` : null, ...['data-screen', 'role'].map((a) => (el.getAttribute(a) == null ? null : `${a}="${el.getAttribute(a)}"`))].filter(Boolean);
    return `<${el.tagName.toLowerCase()}${attrs.length ? ` ${attrs.join(' ')}` : ''}>`;
  };
  let canvas = null;
  let area = null;
  for (const c of document.querySelectorAll('canvas')) {
    const r = c.getBoundingClientRect();
    const x0 = Math.max(0, r.left);
    const y0 = Math.max(0, r.top);
    const w = Math.min(innerWidth, r.right) - x0;
    const h = Math.min(innerHeight, r.bottom) - y0;
    if (w >= 4 && h >= 4 && (!area || w * h > area.w * area.h)) {
      area = { x0, y0, w, h };
      canvas = c;
    }
  }
  if (!area) area = { x0: 0, y0: 0, w: innerWidth, h: innerHeight };
  const cx = area.x0 + area.w / 2;
  const cy = area.y0 + area.h / 2;
  const isGame = (el) => el === canvas || (canvas && el.contains(canvas));
  const covers = (el) => {
    const r = el.getBoundingClientRect();
    return r.left <= cx && cx <= r.right && r.top <= cy && cy <= r.bottom;
  };
  const buttons = (el) => [...el.querySelectorAll('button, [role="button"], [data-action], a[href], input[type="button"], input[type="submit"]')].filter(vis).map((b) => label(b) || open(b)).slice(0, 4);
  const MARKED = '[data-screen], [role="dialog"], [role="alertdialog"], dialog[open], [aria-modal="true"]';
  const marked = (el) => el.matches(MARKED) && !/^(play|playing|game|hud)$/i.test(el.getAttribute('data-screen') ?? '');
  const opaque = (el) => {
    const r = el.getBoundingClientRect();
    const ow = Math.max(0, Math.min(r.right, area.x0 + area.w) - Math.max(r.left, area.x0));
    const oh = Math.max(0, Math.min(r.bottom, area.y0 + area.h) - Math.max(r.top, area.y0));
    if (ow * oh < 0.5 * area.w * area.h) return false;
    const cs = getComputedStyle(el);
    const m = /rgba?\(([^)]+)\)/.exec(cs.backgroundColor);
    const alpha = m ? Number(m[1].split(/[\s,/]+/).filter(Boolean)[3] ?? 1) : 0;
    return alpha >= 0.5 || cs.backgroundImage !== 'none';
  };
  const overlayOf = (el) => {
    if (isGame(el) || !vis(el) || !covers(el)) return null;
    const b = buttons(el);
    return b.length ? { element: open(el), buttons: b, over: canvas ? 'canvas' : 'page' } : null;
  };
  // what sits on the centre, topmost first, up to (not into) the element that holds the canvas
  const walk = (fn) => {
    for (let el = document.elementFromPoint(cx, cy); el && el !== document.body && el !== document.documentElement && !isGame(el); el = el.parentElement) {
      const o = fn(el);
      if (o) return o;
    }
    return null;
  };
  if (record) {
    const o = walk((el) => (!marked(el) && opaque(el) && overlayOf(el) ? { el, buttons: overlayOf(el).buttons.join('\n') } : null));
    window.__pixelriverPacketTitleLayer = o;
    return null;
  }
  const title = window.__pixelriverPacketTitleLayer;
  const stillTitle = (el) => {
    if (!title || el !== title.el || !opaque(el)) return null;
    const o = overlayOf(el);
    return o && o.buttons.join('\n') === title.buttons ? o : null;
  };
  let overlay = walk((el) => (marked(el) ? overlayOf(el) : stillTitle(el)));
  // a marked screen or dialog that lets the pointer through still covers the canvas
  for (const el of [...document.querySelectorAll(MARKED)].reverse()) {
    if (overlay) break;
    if (marked(el)) overlay = overlayOf(el);
  }
  let startStill = null;
  const s = window.__pixelriverPacketStart;
  if (s && s.isConnected && vis(s)) {
    const r = s.getBoundingClientRect();
    const hit = document.elementFromPoint(Math.min(Math.max(r.left + r.width / 2, 1), innerWidth - 1), Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 1));
    if (hit && (hit === s || s.contains(hit))) startStill = label(s) || open(s);
  }
  return { overlay, startStill };
};
