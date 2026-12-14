// PixelRiver's own colour picker, a function whose text ships into a page: a module passes `colourKit` to the page as
// source text (a review kind's `uses`, ./review-result.mts), and the page calls it once for its maths and its picker. It
// stays JavaScript (Node blanks a .mts file's types with spaces, so a typed function would ship the gaps), typed by
// color-picker.page.d.mts beside it and checked by tsconfig.page.json as page code. Its styles are COLOR_PICKER_CSS in
// ./color-picker.mts, from the UI kit's tokens. No native colour input: the browser's own look never shows.

/**
 * The colour kit: the colour maths (hex, RGB and HSV both ways, what a person types read as a colour, luminance, the
 * recent list) as plain functions Node tests as they are, and `picker`, the popover that uses them in a page.
 * Self-contained: it is sent as source text, so nothing outside this function is in scope when it runs.
 */
export const colourKit = function colourKit() {
  'use strict';
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const hex2 = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');

  /** `#rgb` or `#rrggbb` (any case) as its red, green and blue (0 to 255); null for anything else. */
  function hexToRgb(hex) {
    const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex));
    if (!m) return null;
    const s = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
    return { r: parseInt(s.slice(0, 2), 16), g: parseInt(s.slice(2, 4), 16), b: parseInt(s.slice(4, 6), 16) };
  }
  /** A colour as `#rrggbb`, lower case; each channel rounded and held to 0 to 255. */
  const rgbToHex = (c) => '#' + hex2(c.r) + hex2(c.g) + hex2(c.b);
  /** Red, green and blue (0 to 255) as hue (0 to 360, 0 for a grey), saturation and value (0 to 1). */
  function rgbToHsv(c) {
    const r = clamp(c.r, 0, 255) / 255;
    const g = clamp(c.g, 0, 255) / 255;
    const b = clamp(c.b, 0, 255) / 255;
    const max = Math.max(r, g, b);
    const d = max - Math.min(r, g, b);
    let h = 0;
    if (d > 0) {
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    return { h, s: max === 0 ? 0 : d / max, v: max };
  }
  /** Hue (any number of degrees, taken round the circle), saturation and value (held to 0 to 1) as whole red, green and blue. */
  function hsvToRgb(c) {
    const h = (((c.h % 360) + 360) % 360) / 60;
    const s = clamp(c.s, 0, 1);
    const v = clamp(c.v, 0, 1);
    const k = (n) => {
      const x = (n + h) % 6;
      return Math.round((v - v * s * Math.max(0, Math.min(x, 4 - x, 1))) * 255);
    };
    return { r: k(5), g: k(3), b: k(1) };
  }
  /** What a person typed as a colour: `#rgb`, `#rrggbb`, or either without its `#`, spaces round it ignored; `#rrggbb` or null. */
  function parseColour(text) {
    const t = String(text == null ? '' : text).trim();
    const rgb = hexToRgb(t.startsWith('#') ? t : '#' + t);
    return rgb ? rgbToHex(rgb) : null;
  }
  /** A colour's relative luminance (0 black to 1 white, as WCAG measures it); null for no colour. */
  function luminance(hex) {
    const c = hexToRgb(hex);
    if (!c) return null;
    const lin = (u) => {
      const x = u / 255;
      return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  }
  /** The recent colours once `hex` is used: it first, each colour once, at most `most` (8); what is no colour is dropped. */
  function recentWith(list, hex, most = 8) {
    const one = parseColour(hex);
    const old = (Array.isArray(list) ? list : []).map(parseColour).filter(Boolean);
    return [...new Set(one ? [one, ...old] : old)].slice(0, most);
  }

  /** Where the recent colours are kept, for every page of PixelRiver. */
  const RECENT_KEY = 'pixelriver:recent-colours';

  /**
   * The picker, a popover: a square of saturation and brightness, a hue slider, a hex field and up to eight recent
   * colours. Pointer and keyboard both (arrows move the square's point and the slider, Shift by ten); the hex field takes
   * `#rgb` and `#rrggbb`. It reports each colour as the person moves (`onInput`), and on close the colour it ends on
   * (`onClose`; the colour joins the recent ones); Escape and a press outside close it, and focus goes back to the
   * button that opened it. `K` is the review kit (h, ic, store).
   */
  function picker(K, opts) {
    const { h } = K;
    const o = opts || {};
    let hsv = rgbToHsv(hexToRgb(parseColour(o.value) || '#6d28d9'));
    let anchor = null;
    let open = false;
    let started = '';
    const now = () => rgbToHex(hsvToRgb(hsv));
    const recent = () => recentWith(K.store.get(RECENT_KEY), null);

    const dot = h('span', { class: 'cp-dot', 'aria-hidden': 'true' });
    const square = h('div', { class: 'cp-sv', role: 'slider', tabindex: '0', 'aria-label': 'Saturation and brightness', 'data-fk': 'cp-square' }, dot);
    const knob = h('span', { class: 'cp-knob', 'aria-hidden': 'true' });
    const hue = h('div', { class: 'cp-hue', role: 'slider', tabindex: '0', 'aria-label': 'Hue', 'aria-valuemin': '0', 'aria-valuemax': '360', 'data-fk': 'cp-hue' }, knob);
    const chip = h('span', { class: 'cp-chip', 'aria-hidden': 'true' });
    const field = h('input', { class: 'cp-hex', type: 'text', maxlength: '7', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Hex', 'data-fk': 'cp-hex' });
    const recents = h('div', { class: 'cp-recent', role: 'group', 'aria-label': 'Recent' });
    const el = h('div', { class: 'cp', role: 'dialog', 'aria-label': 'Colour', 'data-fk': 'colour-picker', hidden: true }, square, hue, h('div', { class: 'cp-row' }, chip, field), recents);

    /** Draw the colour on show; `typed`: the hex field holds what the person types, so it is left as it is. */
    function draw(typed) {
      const hex = now();
      const pure = rgbToHex(hsvToRgb({ h: hsv.h, s: 1, v: 1 }));
      square.style.setProperty('--cp-hue', pure);
      dot.style.left = (hsv.s * 100).toFixed(2) + '%';
      dot.style.top = ((1 - hsv.v) * 100).toFixed(2) + '%';
      dot.style.background = hex;
      knob.style.left = ((hsv.h / 360) * 100).toFixed(2) + '%';
      knob.style.background = pure;
      chip.style.background = hex;
      square.setAttribute('aria-valuetext', 'saturation ' + Math.round(hsv.s * 100) + '%, brightness ' + Math.round(hsv.v * 100) + '%');
      hue.setAttribute('aria-valuenow', String(Math.round(hsv.h)));
      hue.setAttribute('aria-valuetext', Math.round(hsv.h) + ' degrees');
      if (!typed) field.value = hex;
      field.classList.remove('is-bad');
      el.dataset.colour = hex;
    }
    function drawRecent() {
      K.fill(recents, recent().map((c) => h('button', { class: 'cp-swatch', type: 'button', style: '--cp-c:' + c, title: c, 'aria-label': c, on: { click: () => set(c, true) } })));
    }
    /** Show a colour; `report`: the person chose it, so it is reported. */
    function set(hex, report) {
      const c = parseColour(hex);
      if (!c) return;
      const next = rgbToHsv(hexToRgb(c));
      // a grey has no hue of its own: the slider stays where it was
      hsv = next.s === 0 ? { h: hsv.h, s: 0, v: next.v } : next;
      draw(false);
      if (report && o.onInput) o.onInput(now());
    }
    function move(next, typed) {
      hsv = { h: clamp(next.h, 0, 360), s: clamp(next.s, 0, 1), v: clamp(next.v, 0, 1) };
      draw(typed);
      if (o.onInput) o.onInput(now());
    }

    /** A drag on an area: each point read as a fraction of its box (x, y from 0 to 1). */
    function drag(area, at) {
      area.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return;
        ev.preventDefault();
        area.focus({ preventScroll: true });
        const r = area.getBoundingClientRect();
        const read = (e) => at(clamp((e.clientX - r.left) / Math.max(1, r.width), 0, 1), clamp((e.clientY - r.top) / Math.max(1, r.height), 0, 1));
        read(ev);
        area.setPointerCapture(ev.pointerId);
        const go = (e) => read(e);
        const end = () => {
          area.removeEventListener('pointermove', go);
          area.removeEventListener('pointerup', end);
          area.removeEventListener('pointercancel', end);
        };
        area.addEventListener('pointermove', go);
        area.addEventListener('pointerup', end);
        area.addEventListener('pointercancel', end);
      });
    }
    drag(square, (x, y) => move({ h: hsv.h, s: x, v: 1 - y }));
    drag(hue, (x) => move({ h: x * 360, s: hsv.s, v: hsv.v }));
    square.addEventListener('keydown', (ev) => {
      const step = ev.shiftKey ? 0.1 : 0.01;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[ev.key];
      if (!d) return;
      ev.preventDefault();
      move({ h: hsv.h, s: hsv.s + d[0], v: hsv.v + d[1] });
    });
    hue.addEventListener('keydown', (ev) => {
      const step = ev.shiftKey ? 10 : 1;
      const to = { ArrowLeft: hsv.h - step, ArrowDown: hsv.h - step, ArrowRight: hsv.h + step, ArrowUp: hsv.h + step, Home: 0, End: 360 }[ev.key];
      if (to === undefined) return;
      ev.preventDefault();
      move({ h: to, s: hsv.s, v: hsv.v });
    });
    field.addEventListener('input', () => {
      const c = parseColour(field.value);
      field.classList.toggle('is-bad', !c && field.value.trim() !== '');
      if (!c) return;
      const next = rgbToHsv(hexToRgb(c));
      move(next.s === 0 ? { h: hsv.h, s: 0, v: next.v } : next, true);
    });
    field.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        close();
      }
    });
    field.addEventListener('blur', () => draw(false));
    el.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      close();
    });
    const outside = (ev) => {
      if (!open || el.contains(ev.target) || (anchor && anchor.contains(ev.target))) return;
      close(false);
    };

    /** Open under its button with a colour; focus goes to the square. */
    function show(from, value) {
      anchor = from || null;
      if (value) set(value, false);
      started = now();
      drawRecent();
      el.hidden = false;
      open = true;
      if (anchor) anchor.setAttribute('aria-expanded', 'true');
      document.addEventListener('pointerdown', outside, true);
      square.focus({ preventScroll: true });
    }
    /** Close: the colour it ends on joins the recent ones when it changed, and focus goes back to its button (`refocus`). */
    function close(refocus = true) {
      if (!open) return;
      open = false;
      el.hidden = true;
      document.removeEventListener('pointerdown', outside, true);
      const hex = now();
      if (hex !== started) K.store.set(RECENT_KEY, recentWith(K.store.get(RECENT_KEY), hex));
      if (anchor) {
        anchor.setAttribute('aria-expanded', 'false');
        if (refocus) anchor.focus({ preventScroll: true });
      }
      if (o.onClose) o.onClose(hex);
    }
    draw(false);
    return { el, show, close, set: (hex) => set(hex, false), value: now, isOpen: () => open };
  }

  return { clamp, hexToRgb, rgbToHex, rgbToHsv, hsvToRgb, parseColour, luminance, recentWith, RECENT_KEY, picker };
};
