// The review kit in the browser, a function whose text ships into the page: review-kit.mts sends reviewKit.toString()
// as KIT_SCRIPT, `(reviewKit)(ICON)`, inside each app window's nonce'd script. Node strips a .mts file's types by
// blanking them with spaces, so a typed function would ship the gaps: this one stays JavaScript, typed by
// review-kit.page.d.mts beside it and checked by tsconfig.page.json as page code.

/** @import { KitCompare, KitSheetHead } from './review-kit.page.mjs' */

/**
 * The kit in the browser: run as `(reviewKit)(ICON)` inside a page's nonce'd script (`ICON`: the UI kit's icon paths),
 * it returns the helpers the page's app builds with. Self-contained: it is sent as source text, so nothing outside this
 * function is in scope when it runs. Every element is made with createElement and textContent (no markup from data).
 */
export const reviewKit = function reviewKit(ICON) {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const INVIS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
  // the same, past a joiner inside a word (Persian, Hindi) or an emoji of several parts (group 1): spelling, nothing hidden
  const INVIS_IN_PROSE = /([\p{L}\p{M}][\u200C\u200D](?=[\p{L}\p{M}])|[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F]\u200D(?=\p{Extended_Pictographic}))|[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
  const escCode = (c) => '\\u{' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0') + '}';
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const plural = (k, one, many) => (k === 1 ? one : many || one + 's');
  let narrowQ = null;
  /** The narrow-window media query, made on first use: evaluating the kit touches nothing in the page. */
  const narrowQuery = () => narrowQ || (narrowQ = window.matchMedia('(max-width: 900px)'));
  const isNarrow = () => narrowQuery().matches;

  // ------------------------------------------------------------------------------------------ DOM
  function append(el, kids) {
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false || kid === '') continue;
      el.append(kid instanceof Node ? kid : String(kid));
    }
    return el;
  }
  /** Replace an element's children (null, false and '' are skipped, unlike replaceChildren, which prints them). */
  function fill(el, ...kids) {
    el.replaceChildren();
    return append(el, kids);
  }
  /** An element: `class`, `text` (textContent), `on` (listeners), `value`, and attributes; null and false are skipped. */
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) {
      for (const k of Object.keys(props)) {
        const v = props[k];
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'on') for (const ev of Object.keys(v)) el.addEventListener(ev, v[ev]);
        else if (k === 'value') el.value = v;
        else el.setAttribute(k, v === true ? '' : String(v));
      }
    }
    return append(el, kids);
  }
  function sv(tag, attrs) {
    const el = document.createElementNS(NS, tag);
    for (const k of Object.keys(attrs || {})) if (attrs[k] != null) el.setAttribute(k, String(attrs[k]));
    return el;
  }
  /**
   * Text from the request or the user, with any invisible or reordering character shown as a visible \u{…}. With
   * `lines`, line breaks and tabs stay as they are (a Windows line end, \r\n, is a line break too); with `prose`, the
   * joiners a word or an emoji is spelled with.
   */
  function vis(value, lines, prose) {
    const s = String(value ?? '');
    const frag = document.createDocumentFragment();
    let at = 0;
    for (const m of s.matchAll(prose ? INVIS_IN_PROSE : INVIS)) {
      if (m[1]) continue;
      if (lines && (m[0] === '\n' || m[0] === '\t')) continue;
      if (lines && m[0] === '\r' && s[m.index + 1] === '\n') {
        // the \n after it breaks the line: the \r is dropped
        if (m.index > at) frag.append(s.slice(at, m.index));
        at = m.index + 1;
        continue;
      }
      if (m.index > at) frag.append(s.slice(at, m.index));
      frag.append(h('span', { class: 'esc', title: 'invisible character', text: escCode(m[0]) }));
      at = m.index + m[0].length;
    }
    if (at < s.length) frag.append(s.slice(at));
    return frag;
  }

  /**
   * What an agent wrote for the owner, with a small reading vocabulary: headings, lists, bold and code, and a short
   * label at the start of a line. Only elements made here carry it, never links or markup of the text. `titles`: a short
   * line that stands alone over a paragraph is a heading too; `cls`: the class of the element around it.
   */
  function rich(value, { titles = false, cls = 'prose' } = {}) {
    const prose = h('div', { class: cls });
    const text = (s) => vis(s, false, true);
    const inline = (s) => s.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, i) =>
      i % 2 === 0 ? text(part) : part.startsWith('`') ? h('code', null, text(part.slice(1, -1))) : h('strong', null, text(part.slice(2, -2))));
    const lines = String(value ?? '').replaceAll('\t', ' ').trim().split('\n').map((s) => s.trim());
    let list = null;
    for (const [i, line] of lines.entries()) {
      const point = /^(?:[-*•+]|(\d{1,4})[.)])\s+(.+)$/.exec(line);
      if (point) {
        const tag = point[1] ? 'ol' : 'ul';
        if (!list || list.localName !== tag) {
          list = h(tag);
          prose.append(list);
        }
        list.append(h('li', { value: point[1] }, inline(point[2])));
        continue;
      }
      list = null;
      if (!line) continue;
      const heading = /^(#{1,6})\s+(.+)$/.exec(line);
      const title = titles && !lines[i - 1] && i + 1 < lines.length && line.length <= 58 && !/[.!?…]$/.test(line);
      if (heading || title) {
        const top = heading ? heading[1] === '#' : i === 0;
        prose.append(h(top ? 'h4' : 'h5', null, inline(heading ? heading[2] : line)));
      } else {
        const label = /^([\p{L}][\p{L}\d &/-]{0,32}(?: —|:))\s+(.+)$/u.exec(line);
        prose.append(h('p', null, label ? [h('strong', null, text(label[1])), ' ', inline(label[2])] : inline(line)));
      }
    }
    return prose;
  }

  // ---------------------------------------------------------------------------------------- icons
  /** An icon from `ICON` as an SVG element: line icons on a 20 px grid; `{ fill: [...] }` is a solid one. */
  function ic(name, size = 16, cls = '') {
    const def = ICON[name] || [];
    const solid = !Array.isArray(def) && typeof def === 'object';
    const svg = sv('svg', { viewBox: '0 0 20 20', width: size, height: size, fill: solid ? 'currentColor' : 'none', stroke: solid ? 'none' : 'currentColor', 'stroke-width': 1.75, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false', class: ('ic ' + cls).trim() });
    for (const d of [].concat(solid ? def.fill : def)) svg.append(sv('path', { d }));
    return svg;
  }

  // ----------------------------------------------------------------------------------- small controls
  const kbd = (k) => h('span', { class: 'kbd', 'aria-hidden': 'true', text: k });
  const iconBtn = (icon, label, run, fk, cls = 'btn btn-ghost btn-icon btn-sm') => h('button', { class: cls, type: 'button', 'aria-label': label, title: label, 'data-fk': fk, on: { click: run } }, ic(icon, 16));
  /** A group of role="radio" buttons with arrow-key movement (roving tabindex). */
  function radioGroup(label, options, onPick, cls) {
    const group = h('div', { class: cls, role: 'radiogroup', 'aria-label': label });
    const btns = options.map((o) => {
      const b = h('button', { class: o.cls || 'ocard', type: 'button', role: 'radio', 'aria-checked': String(Boolean(o.checked)), 'aria-label': o.label || null, tabindex: '-1', 'data-fk': o.fk, on: { click: () => onPick(o.id) } }, o.kids);
      b.addEventListener('keydown', (ev) => {
        const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[ev.key];
        if (!d) return;
        ev.preventDefault();
        ev.stopPropagation();
        const k = (btns.indexOf(b) + d + btns.length) % btns.length;
        btns[k].focus();
        onPick(options[k].id);
      });
      return b;
    });
    // the checked one (else the first) is the group's one Tab stop
    (btns[options.findIndex((o) => o.checked)] || btns[0])?.setAttribute('tabindex', '0');
    return append(group, btns);
  }
  /** An option card's insides: an icon, a title, an optional line under it, and the check mark. */
  function cardKids(icon, title, sub) {
    return [h('span', { class: 'card-ico' }, ic(icon, 16)), h('span', { class: 'card-text' }, h('span', { class: 'card-title' }, vis(title)), sub ? h('span', { class: 'card-sub' }, vis(sub)) : null), h('span', { class: 'card-mark' }, ic('check', 11))];
  }
  /**
   * A sheet's head: its title (with `id` for aria-labelledby), an optional line under it, and a close button.
   * @param {KitSheetHead} head
   */
  function sheetHead({ id, title, sub, close, fk }) {
    return h('div', { class: 'sheet-head' }, h('div', { class: 'sheet-titles' }, h('h2', { class: 'sheet-title', id }, vis(title)), sub ? h('p', { class: 'sheet-sub', text: sub }) : null), iconBtn('x', 'Close', close, fk));
  }
  /** The keyboard-shortcuts sheet: rows of [keys, what they do] ('–' and '/' between keys are words, not keys). */
  function fillHelp(dialog, rows) {
    const row = ([keys, text]) => [h('dt', null, keys.map((k) => (k === '–' || k === '/' ? h('span', { text: k }) : h('span', { class: 'kbd', text: k })))), h('dd', { text })];
    fill(dialog, sheetHead({ id: dialog.getAttribute('aria-labelledby'), title: 'Keyboard shortcuts', close: () => dialog.close(), fk: 'help-x' }),
      h('div', { class: 'sheet-body' }, h('dl', { class: 'keys' }, rows.filter(Boolean).map(row))));
  }
  /**
   * Sheets that close on a click on their backdrop (pressed and released there: a text selection dragged out of the
   * sheet does not close it); returns whether any of them is open.
   */
  function modals(list) {
    for (const d of list) {
      let downOnBackdrop = false;
      d.addEventListener('pointerdown', (ev) => { downOnBackdrop = ev.target === d; });
      d.addEventListener('click', (ev) => {
        if (ev.target === d && downOnBackdrop) d.close();
        downOnBackdrop = false;
      });
    }
    return () => list.some((d) => d.open);
  }

  // ------------------------------------------------------------------------------------- state, form
  /** localStorage that never throws (private windows, blocked storage): work in progress then lasts until the tab closes. */
  const store = {
    get(k) {
      try {
        const s = window.localStorage.getItem(k);
        return s ? JSON.parse(s) : null;
      } catch {
        return null;
      }
    },
    set(k, v) {
      try {
        window.localStorage.setItem(k, JSON.stringify(v));
        return true;
      } catch {
        return false;
      }
    },
  };
  /** The data block the server wrote (`#pixelriver-data`), or null. */
  const readData = () => JSON.parse((document.getElementById('pixelriver-data') || {}).textContent || 'null');
  /** The hidden fields of the send form, made afresh: removes the ones made before and returns `add(name, value)`. */
  function formFields(form) {
    for (const el of [...form.querySelectorAll('[data-made]')]) el.remove();
    return (name, value) => {
      const inp = document.createElement('input');
      inp.type = 'hidden';
      inp.name = name;
      inp.value = String(value);
      inp.setAttribute('data-made', '');
      form.append(inp);
    };
  }
  /**
   * What a page says about a send that is not answered yet (`onNote` of `submitForm`). Only a note with `resend` lets the
   * page offer Send again; the others keep Send off. `kind` and `icon` are a callout's.
   */
  const SEND_NOTES = {
    waiting: { kind: 'c-info', icon: 'info', title: 'Waiting for PixelRiver…', text: 'It has not answered yet; on a busy computer that can take a minute. Keep this tab open.' },
    saving: { kind: 'c-acc', icon: 'check', title: 'Received.', text: 'PixelRiver is saving it; on a busy computer that can take a minute. Keep this tab open: there is no need to send again.' },
    done: { kind: 'c-acc', icon: 'check', title: 'Saved.', text: 'PixelRiver has it. You can close this tab and go back to your agent.' },
    ended: { kind: 'c-warn', icon: 'alert', title: 'This page has closed.', text: 'It closed before this send was saved (it timed out, failed, or a newer page replaced it). Request a new link in Agent Chat.' },
    lost: { kind: 'c-warn', icon: 'alert', title: 'Not received:', text: 'PixelRiver is running but did not get it. Press Send to try again.', resend: true },
    unreachable: { kind: 'c-warn', icon: 'alert', title: 'No answer from PixelRiver:', text: 'Press Send to retry. If that fails, request a new link in Agent Chat. Your work is saved here.', resend: true },
    unsent: { kind: 'c-warn', icon: 'alert', title: 'Not sent:', text: 'press Send to try again.', resend: true },
  };
  /** How long a send waits for its answer before the page asks its server; then how often it asks, and how often a failed ask is tried. */
  const SEND_WAIT = { patience: 15000, every: 3000, retry: 1000, tries: 3 };
  /**
   * Send the page's form in the next task (once the page has drawn its "Sending…" state). The server answers a send only
   * once it is saved, and on a busy computer that save can hold it for a minute (a bake-off pick writes several
   * records). So if the page is still here after SEND_WAIT.patience, it asks its server what became of the send
   * (`state`, next to the page's own address) and tells the page with `onNote(note)` (a SEND_NOTES entry and its `state`):
   * `waiting` while there is no answer (a server held by its save answers nothing until it is done: the ask just waits),
   * `saving` (received), `done` (saved), or `ended` (the page closed first). Send is offered again (`resend`) only when the
   * server cannot be reached (`unreachable`: SEND_WAIT.tries requests in a row that failed), has nothing in hand twice in
   * a row (`lost`: one "open" may be a send it has not read yet), or the form could not be sent (`unsent`). An answer that
   * says nothing (an error page, a session this browser lost) still means the server is up: the page keeps waiting. A
   * second POST is safe all the same: the server answers it as already received, or with the closed page.
   */
  function submitForm(form, onNote) {
    let over = false;
    let last = null;
    const tell = (state) => {
      if (over || state === last) return;
      last = state;
      const note = SEND_NOTES[state];
      if (note.resend || state === 'done' || state === 'ended') over = true;
      try {
        onNote({ state, ...note });
      } catch (err) {
        // the page could not draw it: the asks go on all the same
        if (typeof console !== 'undefined') console.error('The page could not show how its send is going.', err);
      }
    };
    const ask = (failed, open) => {
      if (over) return;
      if (typeof fetch !== 'function') return tell('unreachable');
      const again = (f, o, ms) => setTimeout(() => ask(f, o), ms);
      fetch('state', { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' } })
        // undefined: the request failed (no server); null: the server answered but said nothing usable
        .then((r) => (r.ok || r.status === 410 ? r.json().catch(() => null) : null), () => undefined)
        .then((body) => {
          if (body === undefined) return failed + 1 >= SEND_WAIT.tries ? tell('unreachable') : again(failed + 1, open, SEND_WAIT.retry);
          const state = body && typeof body.state === 'string' ? body.state : null;
          if (!state) return again(0, open, SEND_WAIT.every);
          if (state === 'saving') {
            tell('saving');
            return again(0, 0, SEND_WAIT.every);
          }
          if (state === 'open') return open + 1 >= 2 ? tell('lost') : again(0, open + 1, SEND_WAIT.every);
          return tell(state === 'done' ? 'done' : 'ended');
        });
    };
    const timer = setTimeout(() => {
      tell('waiting');
      ask(0, 0);
    }, SEND_WAIT.patience);
    setTimeout(() => {
      try {
        form.submit();
      } catch {
        clearTimeout(timer);
        tell('unsent');
      }
    }, 0);
  }
  let alive = false;
  /**
   * Is this Space press the page's own (flip, play)? Only when nothing is focused or the focus is on a picture or a sound
   * card itself: Space on a focused button, link, radio or field presses or types into that, as everywhere.
   */
  function spaceIsOurs(t) {
    if (!t || t === document.body || t === document.documentElement) return true;
    if (t.closest('button, a, input, select, textarea, [role="radio"], [role="button"], [contenteditable="true"]')) return false;
    return Boolean(t.closest('.vp, .snd'));
  }
  /**
   * A held key repeats; only these act again on a repeat (undo is Ctrl+Z, handled before): the arrows and zoom keys.
   * Any other single key acts once per press (holding W must not flip a pick back and forth).
   */
  const ignoredRepeat = (ev, lower) => ev.repeat && lower.length === 1 && !'+-=_'.includes(lower);
  /**
   * After a mouse or touch click on a control in `selector` (the stage, its toolbar and strip), the keyboard goes back to
   * the page, so Space flips or plays instead of pressing that control again. A control pressed from the keyboard
   * (a click with no pointer: `detail` 0) keeps the focus.
   */
  function releaseAfterClick(selector) {
    document.addEventListener('click', (ev) => {
      if (!alive || ev.detail === 0) return;
      const a = document.activeElement;
      if (a instanceof HTMLElement && a !== document.body && a.matches('button, a, [role="radio"]') && a.closest(selector)) a.blur();
    });
  }
  /** Is the app running? Not before it starts, nor once it failed: the page's document-wide key handlers then do nothing. */
  const isAlive = () => alive;
  /**
   * Run the page's app. The page is served with its plain form showing (`.plain.show`), so a script that is blocked or
   * fails never leaves it blank; once the app is up the plain form goes. When the app cannot start, the plain form stays,
   * the app's half-built screen goes, and its key handlers stop (so the plain form scrolls by keyboard as usual).
   */
  function mount(boot) {
    const plainForm = document.getElementById('plain');
    try {
      alive = true;
      boot();
      if (plainForm) plainForm.classList.remove('show');
    } catch (err) {
      alive = false;
      const app = document.getElementById('app');
      if (plainForm) plainForm.classList.add('show');
      if (app) {
        app.replaceChildren();
        app.style.display = 'none';
      }
      document.body.classList.remove('app-on');
      if (window.console) window.console.error('The review app could not start; the plain form is shown instead.', err);
    }
  }

  // ------------------------------------------------------------------------- tiling pictures in the window
  function fitOne(W, H, a, barH) {
    const hh = Math.max(40, Math.min(H - barH, W / a));
    return { x: (W - hh * a) / 2, y: (H - barH - hh) / 2, w: hh * a, h: hh };
  }
  function compositions(n) {
    const out = [];
    for (let mask = 0; mask < 1 << (n - 1); mask++) {
      const rows = [[0]];
      for (let i = 1; i < n; i++) {
        if (mask & (1 << (i - 1))) rows.push([i]);
        else rows[rows.length - 1].push(i);
      }
      out.push(rows);
    }
    return out;
  }
  function grids(n) {
    const out = [];
    for (let c = 2; c <= Math.min(n, 8); c++) {
      const rows = [];
      for (let i = 0; i < n; i += c) rows.push(Array.from({ length: Math.min(c, n - i) }, (_, k) => i + k));
      out.push(rows);
    }
    return out;
  }
  /** Tile pictures in justified rows (equal height in a row) for the largest pictures; fewer rows win a near tie. */
  function tile(W, H, aspects, barH, gap) {
    const n = aspects.length;
    if (n === 1) return [fitOne(W, H, aspects[0], barH)];
    let best = null;
    for (const rows of n <= 8 ? compositions(n) : grids(n)) {
      const rowH = rows.map((r) => (W - gap * (r.length - 1)) / r.reduce((a, i) => a + aspects[i], 0));
      const fixed = rows.length * barH + gap * (rows.length - 1);
      const k = Math.min(1, (H - fixed) / rowH.reduce((a, b) => a + b, 0));
      if (!(k > 0)) continue;
      let area = 0;
      let least = Infinity;
      rows.forEach((r, ri) => r.forEach((i) => {
        const a = (rowH[ri] * k) ** 2 * aspects[i];
        area += a;
        least = Math.min(least, a);
      }));
      const score = (least * n + area * 0.15) * (1 - 0.06 * (rows.length - 1));
      if (!best || score > best.score) best = { rows, rowH, k, score };
    }
    // nothing fits (a stage too short for any row): one row of equal columns, side by side
    if (!best) return aspects.map((a, i) => {
      const one = fitOne(W / n, H, a, barH);
      return { ...one, x: one.x + (i * W) / n };
    });
    const out = new Array(n);
    const totalH = best.rowH.reduce((a, b) => a + b * best.k, 0) + best.rows.length * barH + gap * (best.rows.length - 1);
    let y = Math.max(0, (H - totalH) / 2);
    best.rows.forEach((r, ri) => {
      const hh = best.rowH[ri] * best.k;
      const rowW = r.reduce((a, i) => a + hh * aspects[i], 0) + gap * (r.length - 1);
      let x = (W - rowW) / 2;
      for (const i of r) {
        out[i] = { x, y, w: hh * aspects[i], h: hh };
        x += hh * aspects[i] + gap;
      }
      y += hh + barH + gap;
    });
    return out;
  }

  // ------------------------------------------------------------------------------------------ feedback
  /** One toast at a time in `box`: a line, an optional sub line, actions, an optional draining bar, and a timeout. */
  function toaster(box) {
    let timer = 0;
    const hide = () => {
      clearTimeout(timer);
      box.replaceChildren();
    };
    const show = ({ text, sub = null, icon = null, actions = [], timeout = 4500, progress = 0 }) => {
      hide();
      const el = h('div', { class: 'toast', role: 'status' },
        icon ? ic(icon, 18) : null,
        h('div', { class: 'toast-text' }, h('div', { class: 'toast-main' }, vis(text)), sub ? h('div', { class: 'toast-sub' }, vis(sub)) : null),
        actions.map((a) => h('button', { class: 'btn btn-sm' + (a.primary ? ' btn-primary' : ''), type: 'button', on: { click: () => { hide(); a.run(); } } }, a.label)),
        progress ? h('div', { class: 'toast-prog', style: `animation-duration:${progress}ms` }) : null);
      box.append(el);
      timer = setTimeout(hide, Math.max(timeout, progress + 300));
      return el;
    };
    return { show, hide, isOpen: () => Boolean(box.firstChild) };
  }
  /** A polite live region: `say(text)` reads it out once. */
  function announcer(el) {
    return (text) => {
      el.textContent = '';
      requestAnimationFrame(() => { el.textContent = text; });
    };
  }
  /** Run a re-render without losing the keyboard: the element with the same data-fk gets the focus (and caret) back. */
  function keepFocus(root, fn) {
    const a = /** @type {HTMLInputElement} */ (document.activeElement);
    const fk = a && a !== document.body && a.getAttribute ? a.getAttribute('data-fk') : null;
    const sel = a && typeof a.selectionStart === 'number' ? [a.selectionStart, a.selectionEnd] : null;
    fn();
    if (fk && !a.isConnected) {
      const b = root.querySelector(`[data-fk="${CSS.escape(fk)}"]`);
      if (b) {
        b.focus({ preventScroll: true });
        if (sel && typeof b.setSelectionRange === 'function') {
          try {
            b.setSelectionRange(sel[0], sel[1]);
          } catch {
            // not a text field
          }
        }
      }
    }
  }

  // --------------------------------------------------------------------------------- the magnifier lens
  /**
   * The magnifier lens over a stage. The page decides when it opens (press and hold, a mouse drag, a key) and calls
   * `open(pics, x, y, touch)`: `pics[0]` is the picture under the pointer and gets the big lens; any others (pictures
   * side by side) each get a smaller lens on the same spot at the same zoom. A pic is `{ box, w, h, src, label, alone,
   * paint }`: `box` the element the whole picture is drawn in (its client rect), `w`/`h` its size in pixels, `label` the
   * lens tag, `alone` a checkerboard behind it, and `paint(svg, scale)` an optional overlay (scale: screen px per picture
   * px). The zoom is 2.75 times the size shown, at most 4 screen px per picture px; the wheel scales it while it is
   * open (`wheel(ev)` returns whether it took the event). The lens stays inside the stage; it shows what is under the
   * pointer, above the finger on a touch screen. `hintHidden()`: the "hold to magnify" chips go after three uses.
   */
  function lens(stage, key) {
    const ZOOM = 2.75;
    let uses = Number(store.get(key + ':loupe')) || 0;
    let mul = 1;
    let on = null;
    function close() {
      if (!on) return;
      for (const one of on.list) one.el.remove();
      on = null;
      stage.classList.remove('loupe-on');
    }
    function move(x, y) {
      if (!on) return;
      on.x = x;
      on.y = y;
      const sr = stage.getBoundingClientRect();
      const main = on.list[0];
      const r = main.pic.box.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const u = clamp((x - r.left) / r.width, 0, 1);
      const v = clamp((y - r.top) / r.height, 0, 1);
      const shown = r.width / main.pic.w;
      const real = Math.min(shown * ZOOM, 4) * mul;
      for (const one of on.list) {
        const first = one === main;
        const q = first ? r : one.pic.box.getBoundingClientRect();
        const size = first ? (isNarrow() ? 170 : 230) : Math.round(clamp(Math.min(q.width, q.height) * 0.55, 90, 180));
        const s = first ? real : real * (q.width / one.pic.w) / shown;
        const W = one.pic.w * s;
        const H = one.pic.h * s;
        const cx = first ? x : q.left + u * q.width;
        const cy = first ? y - (on.touch ? size * 0.7 : 0) : q.top + v * q.height;
        one.el.style.width = `${size}px`;
        one.el.style.height = `${size}px`;
        one.el.style.left = `${clamp(cx - sr.left - size / 2, 6, sr.width - size - 6)}px`;
        one.el.style.top = `${clamp(cy - sr.top - size / 2, 6, sr.height - size - 6)}px`;
        one.inner.style.width = `${W}px`;
        one.inner.style.height = `${H}px`;
        one.inner.style.transform = `translate(${size / 2 - u * W}px, ${size / 2 - v * H}px)`;
        one.el.classList.toggle('px', s >= 2);
        const label = one.pic.label || '';
        one.tag.textContent = first ? `${label ? label + ' · ' : ''}${(real / shown).toFixed(1)}×` : label;
        one.tag.hidden = !one.tag.textContent;
        if (one.ov && one.s !== s) {
          one.s = s;
          one.pic.paint(one.ov, s);
        }
      }
    }
    function open(pics, x, y, touch) {
      close();
      const list = pics.filter((p) => p && p.box && p.box.isConnected && p.w > 0 && p.h > 0);
      if (!list.length) return false;
      stage.classList.add('loupe-on');
      on = { x, y, touch: Boolean(touch), list: list.map((pic, k) => {
        const img = h('img', { src: pic.src, alt: '', draggable: 'false', decoding: 'async' });
        const ov = pic.paint ? sv('svg', { class: 'loupe-ov', 'aria-hidden': 'true' }) : null;
        const inner = h('div', { class: 'loupe-in' }, img, ov);
        const tag = h('span', { class: 'loupe-tag' });
        const el = h('div', { class: 'loupe' + (k ? ' linked' : '') + (pic.alone ? ' alone' : ''), 'aria-hidden': 'true' }, inner, tag);
        stage.append(el);
        return { pic, el, inner, ov, tag, s: 0 };
      }) };
      move(x, y);
      if (uses < 3) {
        uses += 1;
        store.set(key + ':loupe', uses);
      }
      return true;
    }
    function wheel(ev) {
      if (!on) return false;
      ev.preventDefault();
      mul = clamp(mul * Math.exp(-ev.deltaY * (ev.deltaMode === 1 ? 0.05 : 0.002)), 0.5, 4);
      move(on.x, on.y);
      return true;
    }
    return { open, move, close, wheel, isOpen: () => Boolean(on), hintHidden: () => uses >= 3 };
  }

  // --------------------------------------------------------------------------------------- waveforms
  /** A time as `m:ss.s`; `dp` is the number of decimals (0: `m:ss`). */
  function clock(s, dp = 1) {
    const t = Math.max(0, Number(s) || 0);
    const m = Math.floor(t / 60);
    const r = (t - m * 60).toFixed(dp);
    return `${m}:${r.padStart(dp ? 3 + dp : 2, '0')}`;
  }
  /**
   * A decoded sound (an AudioBuffer) as columns to draw: `n` pairs of lowest and highest sample over its first two
   * channels, scaled so the loudest sample is 1 (a quiet sound still shows its shape). Returns the columns, the level of
   * that loudest sample before scaling (`peak`, 0 for silence) and the length in seconds.
   */
  function waveCols(buffer, n = 1200) {
    const chans = Array.from({ length: Math.min(buffer.numberOfChannels, 2) }, (_, c) => buffer.getChannelData(c));
    const len = chans[0].length;
    const cols = new Float32Array(n * 2);
    let peak = 0;
    for (let i = 0; i < n; i++) {
      let lo = 0;
      let hi = 0;
      const a0 = Math.floor((i * len) / n);
      const a1 = Math.max(a0 + 1, Math.floor(((i + 1) * len) / n));
      for (const ch of chans) {
        for (let j = a0; j < a1 && j < len; j++) {
          const s = ch[j];
          if (s < lo) lo = s;
          if (s > hi) hi = s;
        }
      }
      cols[2 * i] = lo;
      cols[2 * i + 1] = hi;
      peak = Math.max(peak, -lo, hi);
    }
    const k = peak > 0 ? 1 / peak : 1;
    for (let i = 0; i < cols.length; i++) cols[i] *= k;
    return { cols, peak, duration: buffer.duration };
  }
  /**
   * Draw a waveform on a canvas of `W` by `H` pixels, in the colours where the canvas sits (a night stage's on a light
   * page; a canvas outside the page, a snapshot's, takes the page's): the columns (`cols`, from `waveCols`), the part
   * played so far (`at`, 0 to 1), a selected range (`sel`: [from, to] in seconds, with `duration`), the playhead, and a
   * time ruler under it with a tick every 1, 2, 5, 10… s so there are about 8. `snapshot` draws a picture of it for a
   * note: a ground under it, no playhead, and a larger ruler (it is shown smaller than drawn).
   */
  function paintWave(canvas, W, H, { cols = null, duration = 0, at = 0, sel = null, snapshot = false } = {}) {
    const RULER = 26;
    const g = canvas.getContext('2d');
    // a canvas outside the document has no style of its own
    const css = getComputedStyle(canvas.isConnected ? canvas : document.body);
    const v = (name) => css.getPropertyValue(name).trim();
    const played = v('--accent-text');
    const dpr = snapshot ? 1.7 : Math.min(window.devicePixelRatio || 1, 2);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, H);
    if (snapshot) {
      g.fillStyle = v('--surface-1');
      g.fillRect(0, 0, W, H);
    }
    const ruler = RULER * dpr;
    const bh = H - ruler;
    const mid = bh / 2;
    const d = duration;
    if (sel && d) {
      g.fillStyle = v('--accent-soft');
      g.fillRect((sel[0] / d) * W, 0, ((sel[1] - sel[0]) / d) * W, bh);
      g.fillStyle = played;
      g.fillRect((sel[0] / d) * W - dpr, 0, 2 * dpr, bh);
      g.fillRect((sel[1] / d) * W - dpr, 0, 2 * dpr, bh);
    }
    g.fillStyle = v('--line');
    g.fillRect(0, mid, W, Math.max(1, dpr));
    if (cols) {
      const n = cols.length / 2;
      const bw = W / n;
      const rest = v('--muted');
      for (let i = 0; i < n; i++) {
        const lo = cols[2 * i];
        const hi = cols[2 * i + 1];
        g.fillStyle = i / n <= at ? played : rest;
        const y0 = mid - hi * (bh / 2 - 6 * dpr);
        const y1 = mid - lo * (bh / 2 - 6 * dpr);
        g.fillRect(Math.floor(i * bw), y0, Math.max(1, Math.ceil(bw - (bw >= 4 ? 1 : 0))), Math.max(dpr, y1 - y0));
      }
    }
    if (d && !snapshot) {
      g.fillStyle = v('--text');
      g.fillRect(at * W - dpr / 2, 0, Math.max(1, dpr), bh);
    }
    g.fillStyle = v('--muted');
    g.font = `${11 * dpr}px ui-sans-serif, system-ui, sans-serif`;
    g.textBaseline = 'middle';
    if (d) {
      const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
      const stepS = steps.find((s) => d / s <= 9) || 600;
      for (let t = 0; t <= d + 1e-6; t += stepS) {
        const x = (t / d) * W;
        g.fillRect(x, bh, Math.max(1, dpr), 5 * dpr);
        g.textAlign = t === 0 ? 'left' : x > W - 30 * dpr ? 'right' : 'center';
        g.fillText(clock(t, stepS < 1 ? 1 : 0), clamp(x, 2 * dpr, W - 2 * dpr), bh + ruler / 2 + 2 * dpr);
      }
    }
  }
  /** A sound's shape as a thumbnail: 80 thin bars from its columns on a canvas 160 by 56, in the secondary text colour. */
  function paintWaveThumb(canvas, cols) {
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = getComputedStyle(document.body).getPropertyValue('--muted').trim();
    const n = 80;
    const per = cols.length / 2 / n;
    for (let i = 0; i < n; i++) {
      let lo = 0;
      let hi = 0;
      for (let j = Math.floor(i * per); j < Math.floor((i + 1) * per); j++) {
        lo = Math.min(lo, cols[2 * j]);
        hi = Math.max(hi, cols[2 * j + 1]);
      }
      g.fillRect(i * 2, 28 - hi * 26, 1.4, Math.max(1, (hi - lo) * 26));
    }
  }

  // ------------------------------------------------------------------------------------ the compare frame
  /**
   * The compare frame in `el`: picture `a` with picture `b` over it, `b` showing from the handle to the right edge.
   * The handle follows the pointer while it is pressed anywhere on the frame; a range input (read out as `label`)
   * moves it 5% per arrow key. `labels` are the captions on the lower corners ([left, right]). With no `b` the frame
   * holds `a` alone, with its caption and no handle. Returns `{ frame, set(percent), get() }`.
   * @param {ParentNode} el
   * @param {KitCompare} [pictures]
   */
  function compare(el, { a, b = null, labels = [], at = 50, label = 'Compare the two pictures' } = {}) {
    let pos = clamp(Number(at) || 0, 0, 100);
    const frame = h('div', { class: 'cmp' }, h('img', { src: a, alt: '', draggable: 'false', decoding: 'async' }));
    const cap = (text, side) => (text ? h('span', { class: 'cmp-cap ' + side, text }) : null);
    if (!b) {
      append(frame, [cap(labels[0], 'a')]);
      fill(el, frame);
      return { frame, set() {}, get: () => 0 };
    }
    const range = h('input', { class: 'sr', type: 'range', min: '0', max: '100', step: '5', 'aria-label': label });
    const set = (v) => {
      pos = clamp(Number(v) || 0, 0, 100);
      frame.style.setProperty('--at', pos + '%');
      range.value = String(Math.round(pos));
    };
    range.addEventListener('input', () => set(range.value));
    append(frame, [h('div', { class: 'cmp-top' }, h('img', { src: b, alt: '', draggable: 'false', decoding: 'async' })), h('div', { class: 'cmp-handle', 'aria-hidden': 'true' }), cap(labels[0], 'a'), cap(labels[1], 'b'), range]);
    let held = false;
    const follow = (ev) => {
      const r = frame.getBoundingClientRect();
      if (r.width) set(((ev.clientX - r.left) / r.width) * 100);
    };
    frame.addEventListener('pointerdown', (ev) => {
      if (ev.button) return;
      held = true;
      try {
        frame.setPointerCapture(ev.pointerId);
      } catch {
        // a pointer that cannot be captured still moves the handle while it is over the frame
      }
      follow(ev);
    });
    frame.addEventListener('pointermove', (ev) => {
      if (held) follow(ev);
    });
    for (const name of ['pointerup', 'pointercancel']) frame.addEventListener(name, () => { held = false; });
    set(pos);
    fill(el, frame);
    return { frame, set, get: () => pos };
  }

  // ------------------------------------------------------------------------------------------- routes
  /**
   * A hash router. `routes` maps a pattern (`/`, `/review/:id`, `/wiki/*path`) to a view: `view(params, path)` shows
   * it, and returns false when it has nothing to show for those params. A `:name` part takes one segment; a last
   * `*name` part takes every segment left, none included, as the decoded segments joined with `/`. The address
   * `#/review/night-orchard` runs the view of the pattern it fits (in the table's order; a `?query` at its end is left to
   * the view, which gets the whole path); an address that fits none,
   * or whose view returned false, becomes `fallback` (in place: no history entry). `start()` shows the address the
   * page was opened with, `go(path)` moves to another in place too (the tab keeps one history entry, so it can close
   * itself: oneTab), `current()` is the path shown.
   */
  function router(routes, { fallback = '/' } = {}) {
    const table = Object.keys(routes).map((pattern) => {
      const parts = pattern.split('/').filter(Boolean);
      const last = parts[parts.length - 1];
      const rest = last && last[0] === '*' ? last.slice(1) : null;
      return { parts: rest === null ? parts : parts.slice(0, -1), rest, view: routes[pattern] };
    });
    const read = () => {
      const raw = (window.location.hash || '#/').slice(1);
      return raw.startsWith('/') ? raw : '/' + raw;
    };
    const find = (path) => {
      let segs;
      try {
        // a query at the end (`#/workshop?recipe=sprite`) is the view's to read: the path matches without it
        segs = path.split('?')[0].split('/').filter(Boolean).map(decodeURIComponent);
      } catch {
        return null;
      }
      for (const r of table) {
        if (r.rest === null ? r.parts.length !== segs.length : segs.length < r.parts.length) continue;
        const params = {};
        if (!r.parts.every((p, i) => (p[0] === ':' ? ((params[p.slice(1)] = segs[i]), true) : p === segs[i]))) continue;
        if (r.rest !== null) params[r.rest] = segs.slice(r.parts.length).join('/');
        return { view: r.view, params };
      }
      return null;
    };
    let shown = null;
    const show = (event = null) => {
      const path = read();
      // A view can update its selection with replaceState without a hashchange.
      // Return to the address the owner left, including changes within that same view.
      if (shown && event?.isTrusted && event.oldURL) {
        const previous = new URL(event.oldURL).hash.slice(1);
        if (previous !== shown && previous.startsWith('/') && find(previous)?.view === find(shown)?.view) shown = previous;
      }
      const hit = find(path);
      if (hit && hit.view(hit.params, path) !== false) {
        shown = path;
        return;
      }
      if (path !== fallback) window.history.replaceState(null, '', '#' + fallback);
      const home = find(fallback);
      shown = fallback;
      if (home) home.view(home.params, fallback);
    };
    window.addEventListener('hashchange', show);
    return {
      start: show,
      go(path) {
        if (read() === path) show();
        else window.location.replace('#' + path);
      },
      current: () => shown,
    };
  }

  /**
   * The page's links to its own places (`<a href="#/...">`) move in place, as the router's go does: a plain click no
   * handler took for itself replaces the address instead of adding a history entry. A click with a modifier key, or on
   * a link with a target or a download, is the browser's.
   */
  function inPlaceLinks() {
    window.addEventListener('click', (ev) => {
      if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
      const a = ev.target instanceof Element ? ev.target.closest('a[href]') : null;
      if (!a || (a.getAttribute('target') || '_self') !== '_self' || a.hasAttribute('download')) return;
      const href = a.getAttribute('href') || '';
      if (href[0] !== '#') return;
      ev.preventDefault();
      window.location.replace(href);
    });
  }
  /**
   * One tab of a page at a time: each tab claims `name` (on BroadcastChannel) when it starts and when the owner looks at
   * it again, and a tab that hears a later claim than its own (the same moment: the larger id) calls `retire` once and
   * never claims again. One that hears an earlier claim answers with its own, so a tab whose claim crossed it (or tied)
   * learns it lost. A browser without BroadcastChannel keeps every tab.
   */
  function oneTab(name, retire) {
    const Channel = window.BroadcastChannel;
    if (typeof Channel !== 'function') return { claim() {}, retired: () => false };
    const ch = new Channel(name);
    const id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    let at = 0;
    let done = false;
    ch.onmessage = (ev) => {
      const m = ev.data;
      if (done || !at || !m || m.type !== 'claim' || typeof m.at !== 'number' || typeof m.id !== 'string' || m.id === id) return;
      if (m.at < at || (m.at === at && m.id < id)) {
        ch.postMessage({ type: 'claim', at, id });
        return;
      }
      done = true;
      ch.close();
      retire();
    };
    return {
      claim() {
        if (done) return;
        at = Math.max(Date.now(), at + 1);
        ch.postMessage({ type: 'claim', at, id });
      },
      retired: () => done,
    };
  }

  return {
    clamp, plural, isNarrow, narrowQuery, fill, h, sv, vis, rich, ic, kbd, iconBtn, radioGroup, cardKids, sheetHead, fillHelp, modals,
    store, readData, formFields, submitForm, mount, isAlive, spaceIsOurs, ignoredRepeat, releaseAfterClick, fitOne, tile, toaster, announcer, keepFocus, lens,
    clock, waveCols, paintWave, paintWaveThumb, compare, router, inPlaceLinks, oneTab,
  };
};
