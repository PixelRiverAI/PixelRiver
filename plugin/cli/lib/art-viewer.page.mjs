// PixelRiver's art viewer, a function whose text ships into a page: a module passes `artViewer` to the page as source
// text (a review kind's `uses`, ./review-result.mts), and the page calls it once for its maths and its stage. It stays
// JavaScript (Node blanks a .mts file's types with spaces, so a typed function would ship the gaps), typed by
// art-viewer.page.d.mts beside it and checked by tsconfig.page.json as page code. Its styles are ART_VIEWER_CSS in
// ./art-viewer.mts, from the UI kit's tokens.

/**
 * The art viewer: its maths (the scales, the fit, a zoom that keeps the art's pixel under the pointer, the pan held to
 * the picture, the pixel grid's threshold, the kept choices read back) as plain functions Node tests as they are, and
 * `mount`, the stage that uses them in a page. Self-contained: it is sent as source text, so nothing outside this
 * function is in scope when it runs.
 */
export const artViewer = function artViewer() {
  'use strict';
  /** The whole-number scales the art is shown at: pixel art stays on its grid. */
  const SCALES = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64];
  /** A grid's cells show from this many CSS pixels up (the 1 px grid from ×6). */
  const GRID_FROM = 6;
  /** The grid's cells to choose, in art pixels: `auto` is the art's own pixel, or a strip's frame. */
  const GRID_CELLS = ['1', '8', '16', '32', '64', 'auto'];
  /** The grounds the art is shown on, the first the default. */
  const GROUNDS = ['checker', 'white', 'black', 'custom'];
  /** Where the viewer's choices are kept (the ground, the custom colour, the grid, the ruler), for every page of PixelRiver. */
  const STORE_KEY = 'pixelriver:art-viewer';
  /** Told on the document when a kept choice changes, so every stage and picture with marks draws again. */
  const MARKS_EVENT = 'pixelriver:art-marks';
  /** The largest picture (either side, in its pixels) the ×1 tile shows: a larger one would cover the stage. */
  const TILE_MOST = 128;
  /** The custom colour before one is picked: the brand's indigo. */
  const CUSTOM = '#4f46e5';
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  /**
   * The scale a picture of `w`×`h` fits a room of `roomW`×`roomH` at: the largest whole scale that fits; for a picture
   * larger than the room at ×1, the fraction that fits it (shown smooth, never on the grid).
   */
  function fitScale(w, h, roomW, roomH) {
    if (!(w > 0 && h > 0 && roomW > 0 && roomH > 0)) return 1;
    const most = Math.min(roomW / w, roomH / h);
    if (most < 1) return Math.max(0.01, Math.floor(most * 1000) / 1000);
    let k = 1;
    for (const s of SCALES) if (s <= most) k = s;
    return k;
  }
  /**
   * The scale a picture is first shown at where it should take at most `part` of the room's smaller side: the largest
   * scale of SCALES that does (the zoom's own ladder, so the first step goes to the next one), for a picture larger than
   * that at ×1 the fraction that does.
   */
  function partScale(w, h, roomW, roomH, part) {
    if (!(w > 0 && h > 0 && roomW > 0 && roomH > 0 && part > 0)) return 1;
    const side = Math.min(roomW, roomH) * part;
    const most = Math.min(side / w, side / h);
    if (most < 1) return Math.max(0.01, Math.floor(most * 1000) / 1000);
    let k = 1;
    for (const s of SCALES) if (s <= most) k = s;
    return k;
  }
  /** The scales a picture can be shown at: its fit first when that is under ×1, then the whole scales. */
  const scalesFor = (fit) => (fit < 1 ? [fit, ...SCALES] : SCALES.slice());
  /**
   * The next scale up (`dir` > 0) or down from `k` (a `k` between two scales goes to the next one that way); `k` itself
   * past the list's end that way (a first show smaller than the fit stays: a step out never zooms in).
   */
  function stepScale(k, dir, fit) {
    const list = scalesFor(fit);
    if (dir > 0) return list.find((s) => s > k + 1e-9) ?? k;
    for (let i = list.length - 1; i >= 0; i--) if (list[i] < k - 1e-9) return list[i];
    return k;
  }
  /**
   * The view at scale `k` with the art's pixel under the point (`px`, `py`, in the stage's CSS pixels) still under it:
   * the picture's top left moves by a whole CSS pixel, and stays where that pixel holds the point.
   */
  function zoomAt(view, k, px, py) {
    const at = (p, o) => {
      const a = (p - o) / view.k;
      const i = Math.floor(a);
      let o2 = Math.round(p - a * k);
      // the whole pixel left the art's pixel `i` under the point: put it back inside
      if (p - o2 < i * k) o2 = Math.floor(p - i * k);
      if (p - o2 >= (i + 1) * k) o2 = Math.floor(p - (i + 1) * k) + 1;
      return o2;
    };
    return { k, x: at(px, view.x), y: at(py, view.y) };
  }
  /**
   * The view held to the picture: a picture smaller than the room is centred; a larger one never leaves a gap at an edge.
   * With `n` 3 (seen tiled) it holds the block of nine copies so, the view still the centre copy's place.
   */
  function clampPan(view, w, h, roomW, roomH, n) {
    const c = n > 1 ? (n - 1) / 2 : 0;
    const axis = (o, size, room) => {
      const block = size * (2 * c + 1);
      const b = o - c * size;
      return Math.round((block <= room ? (room - block) / 2 : clamp(b, room - block, 0)) + c * size);
    };
    return { k: view.k, x: axis(view.x, w * view.k, roomW), y: axis(view.y, h * view.k, roomH) };
  }
  /** The view of a picture fitted to the room and centred. */
  const fitted = (w, h, roomW, roomH) => clampPan({ k: fitScale(w, h, roomW, roomH), x: 0, y: 0 }, w, h, roomW, roomH);
  /** Whether the 1 px grid shows: switched on, and at ×6 or more. */
  const gridShows = (k, on) => Boolean(on) && k >= GRID_FROM;
  /**
   * The grid's cell over a picture at scale `k`, in its own pixels (`major`: every how many lines is stronger), or null
   * where none shows: the choice off or unknown, or a cell under GRID_FROM CSS pixels. `f` is the picture: its size, the
   * frame of a strip shown whole (`cell`) and its art pixel (`art`), which `auto` takes in that order, else 1 px.
   */
  function gridCell(choice, k, f) {
    if (!(k > 0) || GRID_CELLS.indexOf(choice) < 0) return null;
    let x = Number(choice);
    let y = x;
    if (choice === 'auto') {
      const c = f && f.cell && f.cell.w > 0 && f.cell.h > 0 && (f.cell.w < f.w || f.cell.h < f.h) ? f.cell : null;
      x = c ? c.w : f && f.art && f.art > 1 ? f.art : 1;
      y = c ? c.h : x;
    }
    if (Math.min(x, y) * k < GRID_FROM) return null;
    // a cell larger than the picture would draw only its edges
    if (!cellFits(x, y, f)) return null;
    return { x, y, major: x === 1 && y === 1 ? 8 : 0 };
  }
  /** Whether a grid cell of `x`×`y` fits in a picture of `f`'s size (one of unknown size: it does). */
  const cellFits = (x, y, f) => !(f && f.w > 0 && f.h > 0 && (x > f.w || y > f.h));
  /** The art pixel of a picture painted at `painted` for a sprite of `game` size: the whole number it is larger by, else null. */
  function artCell(painted, game) {
    if (!(painted && game && painted.w > 0 && painted.h > 0 && game.w > 0 && game.h > 0)) return null;
    const x = painted.w / game.w;
    const y = painted.h / game.h;
    const n = Math.round(x);
    return n >= 2 && Math.abs(x - n) < 0.02 && Math.abs(y - n) < 0.02 ? n : null;
  }
  /** The least room between two labels of a ruler, in CSS pixels: closer ones are left unlabelled (0 and the end kept). */
  const LABEL_GAP = 22;
  /** The edge a picture's ruler runs along: its height on the left, its width along the bottom where it is wider than tall or a strip. */
  const rulerSide = (w, h, strip) => (strip || w > h ? 'bottom' : 'left');
  /** The steps a ruler's labels go by, in its units: one of them per ruler, never a mix. */
  const RULER_STEPS = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096];
  /** Those and the round tens, hundreds and thousands, smallest first: the steps a side may be counted by evenly. */
  const EVEN_STEPS = [...RULER_STEPS, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].sort((a, b) => a - b);
  /** An art pixel the ruler counts by, only where the side is a whole number of them; else the picture's own pixels (1). */
  const rulerUnit = (size, unit) => (unit > 1 && Math.abs(size / unit - Math.round(size / unit)) < 0.05 ? unit : 1);
  /** The most steps a ruler is labelled in: past it a larger step. */
  const RULER_MOST = 8;
  /**
   * The ruler of a side `size` pixels long drawn at scale `k`: its zero, its ticks and its end, each `at` CSS pixels from
   * the zero. One even step labels it, the least of RULER_STEPS whose labels stand LABEL_GAP or more apart (wide ones
   * along the bottom by their width) in at most RULER_MOST steps; ticks between them at a quarter or a half of it, where
   * they stand 8 px or more apart. The end is always labelled, and a label nearer to it than that gap is left unlabelled
   * (a tick nearer than 6 px left out). With `unit` (the picture's pixels per ruler unit, an art pixel's size) it counts
   * `size / unit` units by the same rule (its end to one decimal where it is not whole), each still `at` its place.
   */
  function rulerMarks(size, k, side, unit) {
    if (!(size > 0 && k > 0)) return { len: 0, ticks: [] };
    const u = unit > 0 ? unit : 1;
    const len = size * k;
    const count = Math.round((size / u) * 10) / 10;
    const n = Math.abs(count - Math.round(count)) < 0.05 ? Math.round(count) : count;
    const px = u * k;
    const gap = Math.max(LABEL_GAP, side === 'bottom' ? 6.6 * String(n).length + 6 : 0);
    const fits = (s) => s * px >= gap && n / s <= RULER_MOST;
    // a step the whole side is a number of, so its last step is as long as the rest (a 5000 frame by 1000s, never
    // 4096 then 904); else the least that fits
    const step = (Number.isInteger(n) ? EVEN_STEPS.find((s) => fits(s) && n % s === 0) : null) || RULER_STEPS.find(fits) || RULER_STEPS[RULER_STEPS.length - 1];
    const minor = [step / 4, step / 2].find((s) => Number.isInteger(s) && s * px >= 8) || step;
    const ticks = [];
    for (let v = 0; v < n - 1e-9; v += minor) {
      const at = v * px;
      if (v > 0 && len - at < 6) continue;
      ticks.push({ v, at, label: v % step === 0 && len - at >= gap, end: false });
    }
    ticks.push({ v: n, at: len, label: true, end: true });
    return { len, ticks };
  }
  /**
   * A checked subject's box `b` (`[x, y, w, h]` in the checked picture's pixels) as drawn over a picture at scale `k`, in
   * CSS pixels from the picture's top left, each edge on a whole CSS pixel: for a clip's `frame` (its part of the sheet)
   * the box in that frame's own place, null where it is not in the frame on show; null for a box that does not read.
   * `w` and `h` stay the box's own size in pixels, for its labels.
   */
  function subjectRect(b, frame, k) {
    if (!(Array.isArray(b) && b.length === 4 && b.every((n) => typeof n === 'number' && Number.isFinite(n)) && b[2] > 0 && b[3] > 0 && k > 0)) return null;
    let [x, y] = b;
    const [, , w, hh] = b;
    if (frame) {
      if (x < frame.x || y < frame.y || x + w > frame.x + frame.w || y + hh > frame.y + frame.h) return null;
      x -= frame.x;
      y -= frame.y;
    }
    const l = Math.round(x * k);
    const t = Math.round(y * k);
    return { left: l, top: t, width: Math.round((x + w) * k) - l, height: Math.round((y + hh) * k) - t, w, h: hh };
  }
  /** Where a picture of `w`×`h` sits contained in a box of `bw`×`bh`: its scale and its top left. */
  function contain(bw, bh, w, h) {
    if (!(bw > 0 && bh > 0 && w > 0 && h > 0)) return { k: 0, x: 0, y: 0 };
    const k = Math.min(bw / w, bh / h);
    return { k, x: (bw - w * k) / 2, y: (bh - h * k) / 2 };
  }
  /** The grid's lines on a ground of this luminance (0 black to 1 white; null: a picture of its own): dark on light, light on dark. */
  const gridInk = (lum) => (lum === null || lum === undefined ? 'rgba(128,128,128,.55)' : lum > 0.4 ? 'rgba(20,12,40,.26)' : 'rgba(255,255,255,.24)');
  /**
   * The kept choices as read back: a ground of the four, a custom colour `#rrggbb`, the grid on or off and its cell, the
   * ruler on a picture (on by default) and on a game capture (off by default), what the ruler counts (`px`, the
   * picture's own pixels, by default; `art`, its art pixels where a picture knows them); each default where it does not read.
   */
  function readPrefs(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    return {
      ground: GROUNDS.includes(r.ground) ? r.ground : GROUNDS[0],
      custom: typeof r.custom === 'string' && /^#[0-9a-f]{6}$/.test(r.custom) ? r.custom : CUSTOM,
      grid: r.grid !== false,
      cell: GRID_CELLS.includes(r.cell) ? r.cell : 'auto',
      ruler: r.ruler !== false,
      rulerGame: r.rulerGame === true,
      unit: r.unit === 'art' ? 'art' : 'px',
    };
  }
  /** The choices now: as kept, the grid the page's own first show (`grid`) until the person sets it. */
  function prefsNow(K, grid) {
    const raw = K.store.get(STORE_KEY);
    const p = readPrefs(raw);
    if (!(raw && typeof raw === 'object' && raw.gridSet === true) && typeof grid === 'boolean') p.grid = grid;
    return p;
  }
  /** Where a run's tiled show is kept: by its key (a run), never for the whole browser. */
  const REPEAT_KEY = 'pixelriver:art-repeat';
  /** The most keys kept tiled: the oldest goes first. */
  const REPEAT_MOST = 64;
  /**
   * Whether a picture can be seen tiled, repeated 3×3 to show its seams: a still (no strip, no clip's frame, no game
   * capture, no model's shot) whose sides are equal or both powers of two, and with no transparency where that is known.
   */
  function repeatOffered(p) {
    const two = (n) => Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
    // a picture whose transparency is known: only one with none (a texture, a tile) meets its copies edge to edge; a
    // sprite on a clear ground shows nothing tiled
    const filled = !p || p.alpha === undefined || p.alpha === 'none';
    return Boolean(p && filled && !p.strip && !p.clip && !p.capture && !p.model && p.w > 0 && p.h > 0 && (p.w === p.h || (two(p.w) && two(p.h))));
  }
  /**
   * The nine copies of a picture of `w`×`h` seen tiled at view `st` (its top left and scale), row by row from the copy
   * above and left: each edge on a whole CSS pixel its neighbour shares, so the copies meet with no gap and no overlap
   * at any zoom; `centre` is the picture's own place.
   */
  function repeatCopies(st, w, h) {
    const xs = [-1, 0, 1, 2].map((i) => Math.round(st.x + i * w * st.k));
    const ys = [-1, 0, 1, 2].map((j) => Math.round(st.y + j * h * st.k));
    const out = [];
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) out.push({ x: xs[i], y: ys[j], w: xs[i + 1] - xs[i], h: ys[j + 1] - ys[j], centre: i === 1 && j === 1 });
    return out;
  }
  /** Whether the run of `key` is seen tiled. */
  function repeatKept(K, key) {
    const m = K.store.get(REPEAT_KEY);
    return Boolean(key && m && typeof m === 'object' && m[key] === true);
  }
  /** Keep the run of `key` tiled or not (the newest last; past REPEAT_MOST the oldest is dropped). */
  function keepRepeat(K, key, on) {
    const m = K.store.get(REPEAT_KEY);
    const keys = m && typeof m === 'object' ? Object.keys(m).filter((k) => m[k] === true && k !== key) : [];
    if (on) keys.push(key);
    K.store.set(REPEAT_KEY, Object.fromEntries(keys.slice(-REPEAT_MOST).map((k) => [k, true])));
  }
  /** Keep a change of the choices (a grid set by the person is kept as theirs) and tell every stage and picture. */
  function keep(K, patch) {
    const raw = K.store.get(STORE_KEY);
    const set = Boolean(raw && typeof raw === 'object' && raw.gridSet === true) || 'grid' in patch;
    K.store.set(STORE_KEY, { ...readPrefs(raw), ...patch, ...(set ? { gridSet: true } : {}) });
    document.dispatchEvent(new CustomEvent(MARKS_EVENT));
  }

  // -------------------------------------------------------------------------------------------- the marks in a page
  const NS = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs, kids) {
    const e = document.createElementNS(NS, tag);
    for (const k of Object.keys(attrs)) e.setAttribute(k, String(attrs[k]));
    for (const c of kids || []) e.append(c);
    return e;
  }
  /** Room a ruler takes beside the picture: the gap to its bar, and its depth with the labels. */
  const RULER_GAP = 12;
  const RULER_ROOM = { left: 60, bottom: 36 };
  /**
   * A ruler of `size` pixels at scale `k` along the picture's `side`, for a box that is the picture: the bar 12 px off
   * its edge, its zero on the bottom edge (height) or the left edge (width), its end on the other. `o.unit` counts in
   * units of that many pixels (an art pixel) and `o.label` says the unit once, small, past the zero.
   */
  function rulerEl(size, k, side, o) {
    const unit = o && o.unit > 0 ? o.unit : 1;
    const m = rulerMarks(size, k, side, unit);
    const left = side === 'left';
    // the bar's place in the SVG, and the room past each end for a cap and a label
    const bar = left ? 48 : 8;
    const pad = left ? 8 : 18;
    const kids = [left ? svg('line', { x1: bar, y1: pad, x2: bar, y2: pad + m.len, class: 'bar' }) : svg('line', { x1: pad, y1: bar, x2: pad + m.len, y2: bar, class: 'bar' })];
    for (const t of m.ticks) {
      const p = left ? pad + m.len - t.at : pad + t.at;
      kids.push(left ? svg('line', { x1: bar - 6, y1: p, x2: bar + 6, y2: p, class: 't', 'data-v': t.v }) : svg('line', { x1: p, y1: bar - 6, x2: p, y2: bar + 6, class: 't', 'data-v': t.v }));
      if (t.label) kids.push(svg('text', left ? { x: bar - 12, y: p + 4, 'text-anchor': 'end', class: t.end ? 'end' : '' } : { x: p, y: bar + 19, 'text-anchor': 'middle', class: t.end ? 'end' : '' }, [document.createTextNode(String(t.v))]));
    }
    // the unit's name, once: under the zero of a height's ruler, under the bar before the zero of a width's
    if (o && o.label) kids.push(svg('text', left ? { x: bar, y: pad + m.len + 20, 'text-anchor': 'middle', class: 'unit' } : { x: pad - 12, y: bar + 19, 'text-anchor': 'end', class: 'unit' }, [document.createTextNode(o.label)]));
    const w = left ? 56 : m.len + pad * 2;
    const hh = left ? m.len + pad * 2 : 32;
    const place = left ? 'left:' + -(RULER_GAP + bar) + 'px;top:' + -pad + 'px' : 'left:' + -pad + 'px;top:calc(100% + ' + (RULER_GAP - bar) + 'px)';
    return svg('svg', { class: 'av-ruler is-' + side, width: w, height: hh, viewBox: '0 0 ' + w + ' ' + hh, style: place, 'aria-hidden': 'true', 'data-size': size, 'data-side': side, 'data-unit': unit }, kids);
  }
  /**
   * Draw a grid of `cell` over a picture of `w`×`h` art pixels whose top left is at (`x0`, `y0`) at scale `k`, in a room
   * of `room`: one CSS pixel lines inside the picture, every `major` line drawn twice (stronger).
   */
  function paintGrid(cx, cell, k, x0, y0, w, h, room) {
    const right = x0 + w * k;
    const bottom = y0 + h * k;
    const left = Math.max(0, x0);
    const top = Math.max(0, y0);
    const wide = Math.min(room.w, right) - left;
    const tall = Math.min(room.h, bottom) - top;
    for (let i = Math.max(0, Math.floor(-x0 / (cell.x * k))); i * cell.x <= w; i++) {
      const p = Math.min(Math.round(x0 + i * cell.x * k), Math.round(right) - 1);
      if (p > room.w) break;
      for (let t = cell.major && i % cell.major === 0 ? 2 : 1; t > 0; t--) cx.fillRect(p, top, 1, tall);
    }
    for (let j = Math.max(0, Math.floor(-y0 / (cell.y * k))); j * cell.y <= h; j++) {
      const p = Math.min(Math.round(y0 + j * cell.y * k), Math.round(bottom) - 1);
      if (p > room.h) break;
      for (let t = cell.major && j % cell.major === 0 ? 2 : 1; t > 0; t--) cx.fillRect(left, p, wide, 1);
    }
  }
  /** The luminance of the ground behind an element: the first colour of its own or an ancestor's that is not clear. */
  function groundLum(C, node) {
    for (let e = node; e instanceof Element; e = e.parentElement) {
      const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(getComputedStyle(e).backgroundColor);
      if (m && (m[4] === undefined || Number(m[4]) > 0.5)) return C.luminance('#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join(''));
    }
    return null;
  }
  // G presses the grid's toggle in view (its page's own first show is its own) and T the Tile toggle in view, once for
  // the document however many viewers it has
  function listenG() {
    const root = document.documentElement;
    if (root.dataset.artG) return;
    root.dataset.artG = '1';
    document.addEventListener('keydown', (ev) => {
      const fk = { g: 'art-grid', t: 'art-repeat' }[ev.key.toLowerCase()];
      if (!fk) return;
      if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.defaultPrevented) return;
      const t = ev.target;
      if (t instanceof HTMLElement && (t.isContentEditable || t.closest('input,textarea,select'))) return;
      const btn = [...document.querySelectorAll('.av-marks [data-fk="' + fk + '"]')].find((b) => b instanceof HTMLElement && b.offsetParent !== null && !b.hidden);
      if (!(btn instanceof HTMLElement)) return;
      ev.preventDefault();
      btn.click();
    });
  }
  /** The grid's choices in its menu: off, then the cells. */
  const CELL_WORDS = { off: 'Off', 1: '1 px', 8: '8 px', 16: '16 px', 32: '32 px', 64: '64 px', auto: 'Auto' };
  /**
   * The ruler and grid controls: the ruler's toggle, and the grid's toggle (the last cell chosen) with a menu of its
   * cells. `o.scale()` is the scale the pictures show at (1 px is offered from ×6), `o.capture()` whether a game capture
   * shows (its ruler is kept apart), `o.grid` the page's own first show of the grid, `o.ruler` false where no ruler shows;
   * `o.repeat` the Tile toggle (shown while the picture can be seen tiled).
   */
  function controls(K, o) {
    const { h, ic } = K;
    listenG();
    const now = () => prefsNow(K, o.grid);
    const rep = o.repeat || null;
    const repBtn = rep ? h('button', { class: 'btn btn-sm btn-icon av-rep', type: 'button', 'data-fk': 'art-repeat', hidden: true, on: { click: () => {
      rep.toggle();
      paint();
    } } }, ic('tiles', 14)) : null;
    // a long press on the ruler opens its units' menu instead of turning it off
    let held = 0;
    let heldOpen = false;
    const ruler = o.ruler === false ? null : h('button', { class: 'btn btn-sm btn-icon av-rul', type: 'button', 'data-fk': 'art-ruler', on: { click: () => {
      if (heldOpen) {
        heldOpen = false;
        return;
      }
      const p = now();
      keep(K, o.capture && o.capture() ? { rulerGame: !p.rulerGame } : { ruler: !p.ruler });
    } } }, ic('ruler', 14));
    // what the ruler counts, where the picture on show knows its art pixel: its own pixels or its art pixels
    const umenu = h('div', { class: 'av-gmenu av-umenu', role: 'menu', 'aria-label': 'Ruler counts', hidden: true });
    const ucaret = ruler ? h('button', { class: 'btn btn-sm btn-icon av-gcaret av-ucaret', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': 'Ruler counts', title: 'Ruler counts', 'data-fk': 'art-ruler-menu', hidden: true, on: { click: () => (umenu.hidden ? uOpen() : uClose(true)) } }, ic('down', 11)) : null;
    if (ruler) {
      ruler.addEventListener('pointerdown', () => {
        clearTimeout(held);
        if (!(o.units && o.units())) return;
        held = window.setTimeout(() => {
          heldOpen = true;
          uOpen();
        }, 500);
      });
      for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) ruler.addEventListener(ev, () => clearTimeout(held));
      ruler.addEventListener('contextmenu', (ev) => {
        if (!(o.units && o.units())) return;
        ev.preventDefault();
      });
    }
    const uItems = () => [...umenu.querySelectorAll('[role="menuitemradio"]')];
    function uOpen() {
      paint();
      umenu.hidden = false;
      if (ucaret) ucaret.setAttribute('aria-expanded', 'true');
      const on = uItems().find((b) => b.getAttribute('aria-checked') === 'true') || uItems()[0];
      if (on instanceof HTMLElement) on.focus();
      setTimeout(() => document.addEventListener('pointerdown', uOutside, true));
    }
    function uClose(focus) {
      umenu.hidden = true;
      if (ucaret) ucaret.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', uOutside, true);
      if (focus && ucaret && !ucaret.hidden) ucaret.focus();
      else if (focus && ruler) ruler.focus();
    }
    const uOutside = (ev) => {
      if (!(ev.target instanceof Node) || !umenu.parentNode || !umenu.parentNode.contains(ev.target)) uClose(false);
    };
    umenu.addEventListener('keydown', (ev) => {
      const list = uItems();
      const i = list.indexOf(document.activeElement);
      const d = { ArrowDown: 1, ArrowUp: -1 }[ev.key];
      if (d) {
        ev.preventDefault();
        const to = list[(i + d + list.length) % list.length];
        if (to instanceof HTMLElement) to.focus();
      } else if (ev.key === 'Escape' || ev.key === 'Tab') {
        if (ev.key === 'Escape') ev.preventDefault();
        uClose(ev.key === 'Escape');
      }
    });
    const grid = h('button', { class: 'btn btn-sm btn-icon av-grid', type: 'button', 'data-fk': 'art-grid', on: { click: () => keep(K, { grid: !now().grid }) } }, ic('grid', 14));
    const menu = h('div', { class: 'av-gmenu', role: 'menu', 'aria-label': 'Grid', hidden: true });
    const caret = h('button', { class: 'btn btn-sm btn-icon av-gcaret', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': 'Grid cells', title: 'Grid cells', 'data-fk': 'art-grid-menu', on: { click: () => (menu.hidden ? open() : close(true)) } }, ic('down', 11));
    const rulBox = ruler ? h('span', { class: 'av-gsplit av-usplit' }, ruler, ucaret, umenu) : null;
    const el = h('span', { class: 'av-marks', role: 'group', 'aria-label': 'Ruler and grid', 'data-art-marks': '' }, repBtn, rulBox, h('span', { class: 'av-gsplit' }, grid, caret, menu));
    const items = () => [...menu.querySelectorAll('[role="menuitemradio"]')];
    function open() {
      paint();
      menu.hidden = false;
      caret.setAttribute('aria-expanded', 'true');
      const on = items().find((b) => b.getAttribute('aria-checked') === 'true' && b.getAttribute('aria-disabled') !== 'true') || items()[0];
      if (on instanceof HTMLElement) on.focus();
      setTimeout(() => document.addEventListener('pointerdown', outside, true));
    }
    function close(focus) {
      menu.hidden = true;
      caret.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', outside, true);
      if (focus) caret.focus();
    }
    const outside = (ev) => {
      if (!(ev.target instanceof Node) || !el.contains(ev.target)) close(false);
    };
    menu.addEventListener('keydown', (ev) => {
      const list = items();
      const i = list.indexOf(document.activeElement);
      const d = { ArrowDown: 1, ArrowUp: -1 }[ev.key];
      if (d) {
        ev.preventDefault();
        const to = list[(i + d + list.length) % list.length];
        if (to instanceof HTMLElement) to.focus();
      } else if (ev.key === 'Escape' || ev.key === 'Tab') {
        if (ev.key === 'Escape') ev.preventDefault();
        close(ev.key === 'Escape');
      }
    });
    function paint() {
      const p = now();
      const k = o.scale ? o.scale() : null;
      const cap = Boolean(o.capture && o.capture());
      if (rep && repBtn) {
        const offered = rep.offered();
        const r = offered && rep.on();
        repBtn.hidden = !offered;
        repBtn.setAttribute('aria-pressed', String(r));
        const say = (r ? 'Tiled 3×3: the seams show' : 'Tile: see it repeated 3×3') + ' (T)';
        repBtn.title = say;
        repBtn.setAttribute('aria-label', say);
      }
      if (ruler) {
        const r = cap ? p.rulerGame : p.ruler;
        const units = Boolean(!cap && o.units && o.units());
        const art = units && p.unit === 'art';
        ruler.setAttribute('aria-pressed', String(r));
        const say = (r ? 'Ruler on' + (art ? ', art px' : '') : 'Ruler off') + (cap ? ' (game captures)' : '') + (units ? ' (hold: px or art px)' : '');
        ruler.title = say;
        ruler.setAttribute('aria-label', say);
        if (ucaret) ucaret.hidden = !units;
        if (!units && !umenu.hidden) uClose(false);
        K.keepFocus(umenu, () => K.fill(umenu, ['px', 'art'].map((id) => {
          const chosen = (units ? p.unit : 'px') === id;
          return h('button', { class: 'av-gi' + (chosen ? ' is-on' : ''), type: 'button', role: 'menuitemradio', 'aria-checked': String(chosen), tabindex: '-1', 'data-unit': id, 'data-fk': 'art-unit-' + id, on: { click: () => {
            keep(K, { unit: id, ...(cap ? {} : { ruler: true }) });
            uClose(true);
          } } }, h('span', { class: 'av-gck', 'aria-hidden': 'true' }, chosen ? ic('check', 12) : null), id === 'art' ? 'art px' : 'px');
        })));
      }
      const idle = p.grid && o.drawn ? o.drawn() === false : false;
      grid.setAttribute('aria-pressed', String(p.grid));
      grid.classList.toggle('is-idle', Boolean(idle));
      const say = (p.grid ? 'Grid ' + CELL_WORDS[p.cell] : 'Grid off') + (idle ? ' (zoom in to see it)' : '') + ' (G)';
      grid.title = say;
      grid.setAttribute('aria-label', say);
      const fine = k === null || k >= GRID_FROM;
      const sz = o.size ? o.size() : null;
      K.keepFocus(menu, () => K.fill(menu, ['off', ...GRID_CELLS].map((id) => {
        // a cell larger than the picture on show draws nothing: offered, not chosen
        const big = id !== 'off' && id !== 'auto' && !cellFits(Number(id), Number(id), sz);
        const off = (id === '1' && !fine) || big;
        const chosen = id === 'off' ? !p.grid : p.grid && p.cell === id;
        return h('button', { class: 'av-gi' + (chosen ? ' is-on' : ''), type: 'button', role: 'menuitemradio', 'aria-checked': String(chosen), 'aria-disabled': off ? 'true' : null, tabindex: '-1', title: big ? 'Larger than the picture' : off ? 'Zoom in to ×' + GRID_FROM + ' or more' : null, 'data-cell': id, 'data-fk': 'art-cell-' + id, on: { click: () => {
          if (off) return;
          keep(K, id === 'off' ? { grid: false } : { grid: true, cell: id });
          close(true);
        } } }, h('span', { class: 'av-gck', 'aria-hidden': 'true' }, chosen ? ic('check', 12) : null), CELL_WORDS[id]);
      })));
    }
    const onMarks = () => {
      if (!el.isConnected && seen) return document.removeEventListener(MARKS_EVENT, onMarks);
      seen = seen || el.isConnected;
      paint();
    };
    let seen = false;
    document.addEventListener(MARKS_EVENT, onMarks);
    // once the caller has its pictures (a viewer asks for its scale)
    queueMicrotask(paint);
    return { el, paint };
  }
  /**
   * The ruler and grid over a picture shown outside the stage (a take in a row, a side of Compare, a picture brought in
   * create, the frame of what will be made): `pic` is its box (its picture contained in it), `f` the picture's size in
   * its own pixels (read from its image where missing), its strip frame and art pixel; `o.grid` the page's first show
   * of the grid (`false`: off until set), `o.noGrid` and `o.noRuler` leave one out, `o.capture` a game capture,
   * `o.repeat()` whether it is seen tiled (3×3 in its box, its ruler on the centre copy, the grid over all nine; a
   * picture repeatOffered refuses shows as it is). Returns the box wrapped with its marks.
   */
  function marks(K, C, pic, f, o) {
    const { h } = K;
    const opt = o || {};
    const layer = h('span', { class: 'av-box', 'aria-hidden': 'true' });
    const can = opt.noGrid ? null : h('canvas', { class: 'av-gl' });
    if (can) layer.append(can);
    const repCan = opt.repeat ? h('canvas', { class: 'av-rp', 'aria-hidden': 'true', hidden: true }) : null;
    const wrap = h('span', { class: 'av-mk', 'data-art-marks': '' }, pic, repCan, layer);
    const size = { w: f.w || 0, h: f.h || 0 };
    const img = pic.querySelector('img');
    // its size once loaded where it was not given; a tiled show draws its copies once there is a picture to copy
    if (img && (!(size.w && size.h) || (opt.repeat && !img.complete))) {
      img.addEventListener('load', () => {
        if (!(size.w && size.h)) {
          size.w = img.naturalWidth;
          size.h = img.naturalHeight;
        }
        draw();
      }, { once: true });
    }
    let rulerKey = '';
    function draw() {
      if (!wrap.isConnected || !(size.w && size.h)) return;
      const bw = pic.clientWidth;
      const bh = pic.clientHeight;
      // seen tiled: the nine copies contained in the box, the picture's own place the centre one
      const tiled = Boolean(opt.repeat && opt.repeat() && img && img.complete && img.naturalWidth > 0 && repeatOffered({ w: size.w, h: size.h, strip: Boolean(f.cell), capture: Boolean(opt.capture) }));
      const all = contain(bw, bh, size.w * 3, size.h * 3);
      const at = tiled ? { k: all.k, x: all.x + size.w * all.k, y: all.y + size.h * all.k } : contain(bw, bh, size.w, size.h);
      layer.style.cssText = 'left:' + (pic.offsetLeft + at.x) + 'px;top:' + (pic.offsetTop + at.y) + 'px;width:' + size.w * at.k + 'px;height:' + size.h * at.k + 'px';
      const p = prefsNow(K, opt.grid);
      const gridOf = (k) => (p.grid ? gridCell(p.cell, k, { w: size.w, h: size.h, cell: f.cell || null, art: f.art || null }) : null);
      if (img) img.style.visibility = tiled ? 'hidden' : '';
      if (repCan) {
        repCan.hidden = !tiled;
        wrap.dataset.repeat = tiled ? 'on' : 'off';
        if (tiled && img) {
          const dpr = window.devicePixelRatio || 1;
          repCan.width = Math.round(bw * dpr);
          repCan.height = Math.round(bh * dpr);
          repCan.style.cssText = 'left:' + pic.offsetLeft + 'px;top:' + pic.offsetTop + 'px;width:' + bw + 'px;height:' + bh + 'px';
          const rx = repCan.getContext('2d');
          if (rx) {
            rx.setTransform(dpr, 0, 0, dpr, 0, 0);
            rx.clearRect(0, 0, bw, bh);
            rx.imageSmoothingEnabled = at.k < 1;
            for (const c of repeatCopies(at, size.w, size.h)) rx.drawImage(img, 0, 0, size.w, size.h, c.x, c.y, c.w, c.h);
            const cell = gridOf(at.k);
            if (cell && !opt.noGrid) {
              rx.fillStyle = gridInk(groundLum(C, pic));
              paintGrid(rx, cell, at.k, at.x - size.w * at.k, at.y - size.h * at.k, size.w * 3, size.h * 3, { w: bw, h: bh });
            }
          }
        }
      }
      if (can) {
        // tiled, the grid runs over all nine on the copies' canvas
        const cell = tiled ? null : gridOf(at.k);
        const dpr = window.devicePixelRatio || 1;
        const cw = Math.max(1, Math.round(size.w * at.k));
        const ch = Math.max(1, Math.round(size.h * at.k));
        can.width = Math.round(cw * dpr);
        can.height = Math.round(ch * dpr);
        can.style.width = cw + 'px';
        can.style.height = ch + 'px';
        const cx = can.getContext('2d');
        if (cx) {
          cx.setTransform(dpr, 0, 0, dpr, 0, 0);
          cx.clearRect(0, 0, cw, ch);
          if (cell) {
            cx.fillStyle = gridInk(groundLum(C, pic));
            paintGrid(cx, cell, at.k, 0, 0, size.w, size.h, { w: cw, h: ch });
          }
        }
        const drawnCell = tiled ? gridOf(at.k) : cell;
        wrap.dataset.grid = drawnCell ? drawnCell.x + 'x' + drawnCell.y : 'off';
      }
      // counted in art pixels (`opt.unit`) where the side is a whole number of them, its unit said once
      const side = rulerSide(size.w, size.h, Boolean(f.cell));
      const unit = rulerUnit(side === 'left' ? size.h : size.w, opt.unit && opt.unit > 1 ? opt.unit : 1);
      // none while seen tiled: it would lie over the copies around the centre one
      const show = !opt.noRuler && !tiled && (opt.capture ? p.rulerGame : p.ruler);
      const key = show ? JSON.stringify([size, at.k, side, unit]) : '';
      if (key !== rulerKey) {
        rulerKey = key;
        for (const r of layer.querySelectorAll('.av-ruler')) r.remove();
        if (show) layer.append(rulerEl(side === 'left' ? size.h : size.w, at.k, side, unit > 1 ? { unit, label: 'art px' } : null));
        wrap.dataset.ruler = show ? side : 'off';
        wrap.dataset.unit = show && unit > 1 ? 'art' : 'px';
      }
    }
    const ro = new ResizeObserver(() => draw());
    ro.observe(pic);
    let seen = false;
    const onMarks = () => {
      if (!wrap.isConnected && seen) {
        ro.disconnect();
        return document.removeEventListener(MARKS_EVENT, onMarks);
      }
      seen = seen || wrap.isConnected;
      draw();
    };
    document.addEventListener(MARKS_EVENT, onMarks);
    requestAnimationFrame(() => draw());
    return wrap;
  }
  /** Tell every stage, picture and control with marks to draw again (a page's own choice, such as Tile, changed). */
  const marksChanged = () => document.dispatchEvent(new CustomEvent(MARKS_EVENT));
  /** A scale in words, one form for every scale: `×8`, a fraction to two places rounded down (`×0.45`, never `×1` under ×1). */
  const scaleWords = (k) => '×' + (k >= 1 ? k : Math.max(0.01, Math.floor(k * 100 + 1e-9) / 100));

  /**
   * The stage: one picture of `opts.views` at a time (a two-or-more-item switch above it), drawn nearest-neighbour on a
   * canvas at whole scales; the wheel zooms at the pointer, a drag pans a picture larger than the stage, a double-click
   * goes between Fit and ×1, and the keys `+`, `-`, `0` (fit) and `1` (×1) and the arrows (pan) work while it has the
   * focus. Under it the grounds (checkerboard, white, black, a custom colour from PixelRiver's picker) and the zoom (−,
   * the scale, +, Fit, ×1, the game's scale where known, the ruler and the grid: `controls`). A ruler hangs off the
   * picture's edge (not a game capture's, unless turned on for those; none on a stage with `opts.ruler` false); the grid's cells are drawn over it, `auto` from
   * a view's `cell` (a strip's frame) or `art` (its art pixel). A view with `tile` keeps a ×1 tile in a corner; a
   * view with `grounds` takes the ground (the others show on the stage's own). `peek` shows another picture for a while,
   * with Back. Tile (T) shows a still that repeatOffered takes repeated 3×3 at the zoom, its seams unmarked, the ruler
   * on the centre copy and the grid over all nine: kept for the run of `opts.repeat.key`, else the stage's own; never
   * offered with `opts.repeat` false. `K` is the review kit, `C` the colour kit (./colour-picker.page.mjs).
   */
  function mount(K, C, opts) {
    const { h, ic } = K;
    const views = opts.views.filter((v) => v && v.src);
    // the choices as kept: the grid as the person last set it, until they do the page's own first show (`opts.grid`)
    let prefs = prefsNow(K, opts.grid);
    /** A game capture: its ruler is kept apart (off by default). */
    const capture = (v) => Boolean(v && !v.grounds);
    /** The view's ruler side where its ruler shows, else null. */
    // none while seen tiled: hung on the centre copy it would lie over the copies around it
    const rulerOf = (v, s) => (opts.ruler !== false && !repeating(v) && (capture(v) ? prefs.rulerGame : prefs.ruler) ? rulerSide(s.w, s.h, Boolean(!v.frame && v.cell)) : null);
    /**
     * A view's fitted place: the whole stage, or for art on a page that asks (`opts.part`) that part of its smaller side;
     * fitted beside its ruler where one shows, and centred.
     */
    const fitOf = (v, s) => {
      const side = rulerOf(v, s);
      // its depth on both sides (centred), and room past its ends for the end's label
      const rw = Math.max(1, room.w - (side === 'left' ? 2 * RULER_ROOM.left : side === 'bottom' ? 40 : 0));
      const rh = Math.max(1, room.h - (side === 'bottom' ? 2 * RULER_ROOM.bottom : side === 'left' ? 20 : 0));
      // seen tiled, the nine copies fit
      const n = span(v);
      // A sprite sheet uses the full width. The centred pose still uses the art margin.
      const k = opts.part && v.grounds && n === 1 && v.id !== 'sheet' ? partScale(s.w, s.h, rw, rh, opts.part) : fitScale(s.w * n, s.h * n, rw, rh);
      return clampPan({ k, x: 0, y: 0 }, s.w, s.h, room.w, room.h, n);
    };
    /** Each view's scale and place (`fit`: it follows the fit as the stage's size changes) and its picture once loaded. */
    const state = {};
    let cur = (views.find((v) => v.id === opts.first) || views[0] || { id: null }).id;
    let peeked = null;
    let room = { w: 0, h: 0 };
    let drawn = false;

    const canvas = h('canvas', { class: 'av-can', 'aria-hidden': 'true' });
    const tileCan = h('canvas', { 'aria-hidden': 'true' });
    const tile = h('div', { class: 'av-tile', title: '×1, its own size', 'data-fk': 'art-tile' }, tileCan);
    const back = h('button', { class: 'btn btn-sm av-back', type: 'button', 'data-fk': 'art-back', hidden: true, on: { click: () => unpeek() } }, ic('left', 12), 'Result');
    const peekTag = h('span', { class: 'av-peek', hidden: true });
    // the picture's place on the stage, which its ruler hangs from
    const box = h('div', { class: 'av-box', 'aria-hidden': 'true', 'data-fk': 'art-box' });
    // a check's subject box over the picture, in the same place as the ruler's box; shown while the page says so
    const subj = h('div', { class: 'av-box av-subjbox', 'aria-hidden': 'true', 'data-fk': 'art-subject', hidden: true });
    let subjOn = opts.subject !== false;
    /** A view's art pixel for the ruler (its picture's pixels per art pixel), else 0. */
    const unitOf = (v) => (v && v.unit > 1 ? v.unit : 0);
    const stage = h('div', { class: 'av-stage', tabindex: '0', role: 'img', 'data-fk': 'art-stage' }, canvas, box, subj, tile, peekTag);
    const out = h('output', { class: 'av-k', 'aria-live': 'polite', 'data-fk': 'art-scale' });
    const zout = h('button', { class: 'btn btn-sm btn-icon', type: 'button', 'aria-label': 'Zoom out (-)', title: 'Zoom out (-)', 'data-fk': 'art-zout', on: { click: () => step(-1) } }, ic('zout', 14));
    const zin = h('button', { class: 'btn btn-sm btn-icon', type: 'button', 'aria-label': 'Zoom in (+)', title: 'Zoom in (+)', 'data-fk': 'art-zin', on: { click: () => step(1) } }, ic('zin', 14));
    const fitBtn = h('button', { class: 'btn btn-sm', type: 'button', title: 'Fit the stage (0)', 'data-fk': 'art-fit', on: { click: () => toFit() } }, 'Fit');
    const oneBtn = h('button', { class: 'btn btn-sm', type: 'button', title: 'Its own size (1)', 'data-fk': 'art-one', on: { click: () => toScale(1) } }, '×1');
    const gameBtn = opts.game && opts.game.k > 1 ? h('button', { class: 'btn btn-sm', type: 'button', title: opts.game.long, 'data-fk': 'art-game', on: { click: () => toScale(opts.game.k) } }, ic('game', 13), '×' + opts.game.k) : null;
    // seen tiled: kept for the run of `opts.repeat.key`, else this stage's own while it lives; never with `opts.repeat` false
    let repeatOwn = false;
    const repeatKey = opts.repeat && opts.repeat.key ? opts.repeat.key : null;
    const repeatIsOn = () => (repeatKey ? repeatKept(K, repeatKey) : repeatOwn);
    const repeatCan = (v) => {
      if (opts.repeat === false || !v) return false;
      const s = sizeOf(v);
      return repeatOffered({ w: s.w, h: s.h, strip: Boolean(!v.frame && v.cell && (v.cell.w < s.w || v.cell.h < s.h)), clip: Boolean(v.frame), capture: capture(v), ...(v.alpha !== undefined ? { alpha: v.alpha } : {}) });
    };
    const repeating = (v) => repeatCan(v) && repeatIsOn();
    /** How many copies a side of a view shows: 3 seen tiled, else 1. */
    const span = (v) => (repeating(v) ? 3 : 1);
    const repeatCtl = opts.repeat === false ? undefined : { offered: () => repeatCan(on()), on: repeatIsOn, toggle: () => {
      if (repeatKey) keepRepeat(K, repeatKey, !repeatIsOn());
      else repeatOwn = !repeatOwn;
      // fitted again: the nine copies whole on the stage, or the one picture back at its fit
      toFit();
    } };
    const marksCtl = controls(K, { repeat: repeatCtl, grid: opts.grid, ruler: opts.ruler, units: () => unitOf(on()) > 1, scale: () => { const v = on(); const st = v ? state[v.id] : null; return st ? st.k : null; }, size: () => { const v = on(); return v ? sizeOf(v) : null; }, capture: () => capture(on()), drawn: () => stage.dataset.grid === 'on' });
    // a kept choice changed (here or in another viewer): read them again, fit again beside a ruler turned on or off
    const onMarks = () => {
      const was = prefs;
      prefs = prefsNow(K, opts.grid);
      if (was.ruler !== prefs.ruler || was.rulerGame !== prefs.rulerGame) for (const v of [...views, peeked].filter(Boolean)) if (state[v.id] && state[v.id].fit) place(v, true);
      paintGround();
    };
    document.addEventListener(MARKS_EVENT, onMarks);
    const swatches = {};
    const grounds = h('div', { class: 'av-grounds', role: 'radiogroup', 'aria-label': 'Ground' });
    const pick = C.picker(K, {
      value: prefs.custom,
      onInput: (hex) => {
        prefs.custom = hex;
        prefs.ground = 'custom';
        paintGround();
      },
      onClose: () => keep(K, { ground: prefs.ground, custom: prefs.custom }),
    });
    const NAMES = { checker: 'Checkerboard', white: 'White', black: 'Black', custom: 'Custom colour' };
    for (const g of GROUNDS) {
      swatches[g] = h('button', { class: 'av-sw s-' + g, type: 'button', role: 'radio', title: NAMES[g], 'aria-label': NAMES[g], 'data-ground': g, on: { click: () => {
        prefs.ground = g;
        keep(K, { ground: g });
        if (g === 'custom') {
          if (pick.isOpen()) pick.close();
          else pick.show(swatches.custom, prefs.custom);
        }
      } } }, g === 'custom' ? ic('swatch', 12) : null);
      if (g === 'custom') swatches[g].setAttribute('aria-haspopup', 'dialog');
      grounds.append(swatches[g]);
    }
    // the arrows move between the grounds, as in any radio group
    grounds.addEventListener('keydown', (ev) => {
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[ev.key];
      if (!d || pick.isOpen()) return;
      ev.preventDefault();
      const g = GROUNDS[(GROUNDS.indexOf(prefs.ground) + d + GROUNDS.length) % GROUNDS.length];
      prefs.ground = g;
      keep(K, { ground: g });
      swatches[g].focus();
    });
    grounds.append(pick.el);
    const switchEl = views.length > 1
      ? K.radioGroup('View', views.map((v) => ({ id: v.id, cls: 'av-seg' + (v.icon ? ' is-icon' : ''), label: v.long || v.label, fk: 'art-view-' + v.id, checked: v.id === cur, kids: v.icon ? ic(v.icon, 14) : v.label })), (id) => show(id), 'av-switch')
      : null;
    // a view shown as an icon says its name in its tooltip
    if (switchEl) for (const v of views) if (v.icon) switchEl.querySelector('[data-fk="art-view-' + CSS.escape(v.id) + '"]')?.setAttribute('title', v.long || v.label);
    const extra = h('span', { class: 'av-extra' });
    const el = h('div', { class: 'av', 'data-fk': 'art-viewer' },
      h('div', { class: 'av-top' }, switchEl, back, extra),
      h('div', { class: 'av-bar' }, grounds, h('div', { class: 'av-zoom', role: 'group', 'aria-label': 'Zoom' }, zout, out, zin, fitBtn, oneBtn, gameBtn, marksCtl.el)),
      stage);

    const viewOf = (id) => (peeked && id === 'peek' ? peeked : views.find((v) => v.id === id) || null);
    const on = () => viewOf(peeked ? 'peek' : cur);
    /** A view's picture, loaded once; the stage draws when it is there. */
    function imageOf(v) {
      if (v.img) return v.img;
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        if (on() === v) {
          place(v, true);
          draw();
        }
      };
      img.src = v.src;
      v.img = img;
      return img;
    }
    /** The size of what a view draws: its frame (a clip's), else its picture. */
    const sizeOf = (v) => (v.frame ? { w: v.frame.w, h: v.frame.h } : { w: v.w, h: v.h });
    /** Where a view stands (fitted on its first show, and after the stage's size changes while it follows the fit). */
    function place(v, refit) {
      const s = sizeOf(v);
      const st = state[v.id];
      if (!st || (refit && st.fit)) state[v.id] = { ...fitOf(v, s), fit: true };
      else state[v.id] = { ...clampPan(st, s.w, s.h, room.w, room.h, span(v)), fit: st.fit };
      return state[v.id];
    }
    function inkNow(v) {
      if (!v.grounds) return gridInk(null);
      if (prefs.ground === 'white') return gridInk(1);
      if (prefs.ground === 'black') return gridInk(0);
      if (prefs.ground === 'custom') return gridInk(C.luminance(prefs.custom));
      return gridInk(C.luminance(getComputedStyle(stage).getPropertyValue('--check-a').trim()));
    }
    function paintGround() {
      const v = on();
      stage.dataset.ground = v && v.grounds ? prefs.ground : 'own';
      stage.style.setProperty('--av-custom', prefs.custom);
      swatches.custom.style.setProperty('--av-custom', prefs.custom);
      for (const g of GROUNDS) {
        swatches[g].setAttribute('aria-checked', String(g === prefs.ground));
        swatches[g].tabIndex = g === prefs.ground ? 0 : -1;
      }
      grounds.classList.toggle('is-off', !(v && v.grounds));
      grounds.title = v && v.grounds ? '' : 'The ground is the picture\'s own here';
      draw();
    }
    // Registration marks belong to the magnified view only. The ×1 tile stays clean.
    const guides = new Map();
    /** Draw the view on show at its scale and place, its grid, and the ×1 tile. */
    function draw() {
      const v = on();
      if (!v || !room.w) return;
      const img = imageOf(v);
      const st = state[v.id] || place(v, true);
      const s = sizeOf(v);
      const dpr = window.devicePixelRatio || 1;
      const cx = canvas.getContext('2d');
      cx.setTransform(1, 0, 0, 1, 0, 0);
      cx.clearRect(0, 0, canvas.width, canvas.height);
      const ready = img.complete && img.naturalWidth > 0;
      const rep = repeating(v);
      stage.dataset.repeat = rep ? 'on' : repeatCan(v) ? 'off' : 'no';
      if (ready) {
        cx.setTransform(dpr, 0, 0, dpr, 0, 0);
        cx.imageSmoothingEnabled = st.k < 1;
        const f = v.frame || { x: 0, y: 0, w: s.w, h: s.h };
        // seen tiled: nine copies meeting on whole pixels, the seams left unmarked; the grid over all nine
        const copies = rep ? repeatCopies(st, s.w, s.h) : null;
        const guide = guides.get(v.id);
        if (guide && !copies) {
          cx.save();
          for (const [i, g] of guide.ghosts.entries()) {
            cx.globalAlpha = i === 0 ? 0.36 : 0.19;
            cx.drawImage(img, g.x, g.y, g.w, g.h, st.x, st.y, s.w * st.k, s.h * st.k);
          }
          cx.restore();
        }
        if (copies) for (const c of copies) cx.drawImage(img, f.x, f.y, f.w, f.h, c.x, c.y, c.w, c.h);
        else cx.drawImage(img, f.x, f.y, f.w, f.h, st.x, st.y, s.w * st.k, s.h * st.k);
        if (guide?.anchor && !copies) {
          const x = st.x + Math.round(guide.anchor.x * st.k);
          const y = st.y + Math.round(guide.anchor.y * st.k);
          cx.fillStyle = getComputedStyle(stage).getPropertyValue('--accent-text');
          cx.fillRect(st.x - 12, y, s.w * st.k + 24, 1);
          cx.fillRect(x - 1, y - 6, 3, 13);
        }
        const cell = cellOf(v, st);
        if (cell) {
          cx.fillStyle = inkNow(v);
          if (copies) paintGrid(cx, cell, st.k, st.x - s.w * st.k, st.y - s.h * st.k, s.w * 3, s.h * 3, room);
          else paintGrid(cx, cell, st.k, st.x, st.y, s.w, s.h, room);
        }
        stage.dataset.copies = copies ? JSON.stringify(copies.map((c) => [c.x, c.y, c.w, c.h])) : '';
        drawn = true;
        stage.dataset.drawn = '';
      }
      // the ruler hangs from the picture's place, so it moves and scales with it
      box.style.cssText = 'left:' + st.x + 'px;top:' + st.y + 'px;width:' + s.w * st.k + 'px;height:' + s.h * st.k + 'px';
      const side = ready ? rulerOf(v, s) : null;
      // in art pixels where the person chose so and the view knows its art pixel
      const unit = side && prefs.unit === 'art' && unitOf(v) > 1 ? rulerUnit(side === 'left' ? s.h : s.w, unitOf(v)) : 1;
      const rkey = side ? JSON.stringify([s.w, s.h, st.k, side, unit]) : '';
      if (rkey !== box.dataset.key) {
        box.dataset.key = rkey;
        K.fill(box, side ? rulerEl(side === 'left' ? s.h : s.w, st.k, side, unit > 1 ? { unit, label: 'art px' } : null) : null);
      }
      stage.dataset.ruler = side || 'off';
      stage.dataset.unit = unit > 1 ? 'art' : 'px';
      // the checked subject's box, in the same place as the ruler: on the picture (the centre copy, seen tiled), at the
      // frame on show of a clip, while the page shows it
      const sr = ready && subjOn ? subjectRect(v.box || null, v.frame || null, st.k) : null;
      subj.hidden = !sr;
      if (sr) {
        subj.style.cssText = box.style.cssText;
        const lum = !v.grounds ? null : prefs.ground === 'white' ? 1 : prefs.ground === 'black' ? 0 : prefs.ground === 'custom' ? C.luminance(prefs.custom) : C.luminance(getComputedStyle(stage).getPropertyValue('--check-a').trim());
        subj.dataset.ink = lum !== null && lum > 0.4 ? 'dark' : 'light';
        const skey = JSON.stringify(sr);
        if (subj.dataset.key !== skey) {
          subj.dataset.key = skey;
          K.fill(subj, h('span', { class: 'av-subj', style: 'left:' + sr.left + 'px;top:' + sr.top + 'px;width:' + sr.width + 'px;height:' + sr.height + 'px', 'data-box': [sr.w, sr.h].join('x') },
            h('b', { class: 'av-sbw', text: String(sr.w) }), h('b', { class: 'av-sbh', text: String(sr.h) })));
        }
      }
      stage.dataset.subject = sr ? sr.w + 'x' + sr.h : '';
      // the ×1 tile: the art at its own size, on the same ground, while the stage shows it larger (a small picture only)
      const tiled = Boolean(v.tile) && ready && st.k > 1 && Math.max(s.w, s.h) <= TILE_MOST;
      tile.hidden = !tiled;
      if (tiled) {
        tileCan.width = s.w;
        tileCan.height = s.h;
        const tx = tileCan.getContext('2d');
        tx.clearRect(0, 0, s.w, s.h);
        const f = v.frame || { x: 0, y: 0, w: s.w, h: s.h };
        tx.drawImage(img, f.x, f.y, f.w, f.h, 0, 0, s.w, s.h);
      }
      const cell = cellOf(v, st);
      stage.dataset.k = String(st.k);
      stage.dataset.view = peeked ? 'peek' : v.id;
      stage.dataset.grid = cell ? 'on' : 'off';
      stage.dataset.cell = cell ? cell.x + 'x' + cell.y : '';
      stage.setAttribute('aria-label', (v.alt || v.label) + ', ' + scaleWords(st.k * (v.drawnAt && v.drawnAt > 1 ? v.drawnAt : 1)) + (cell ? ', a grid of ' + (cell.x === cell.y ? cell.x : cell.x + '×' + cell.y) + ' px' : ''));
      stage.classList.toggle('can-pan', s.w * st.k > room.w || s.h * st.k > room.h);
      // a picture drawn larger already (a close view): its scale against the art, not against its own pixels
      out.textContent = scaleWords(st.k * (v.drawnAt && v.drawnAt > 1 ? v.drawnAt : 1));
      // − and + are off exactly where a step that way does nothing
      zout.disabled = stepScale(st.k, -1, fitOf(v, s).k) === st.k;
      zin.disabled = stepScale(st.k, 1, fitOf(v, s).k) === st.k;
      fitBtn.setAttribute('aria-pressed', String(Boolean(st.fit)));
      oneBtn.setAttribute('aria-pressed', String(st.k === 1));
      if (gameBtn) gameBtn.setAttribute('aria-pressed', String(st.k === opts.game.k));
      marksCtl.paint();
    }
    /** The grid's cell over a view at its scale now, or null (`cell`: a strip shown whole; a clip's frame is shown alone). */
    const cellOf = (v, st) => (prefs.grid ? gridCell(prefs.cell, st.k, { w: sizeOf(v).w, h: sizeOf(v).h, cell: v.frame ? null : v.cell || null, art: v.art || null }) : null);
    /** Fit the stage's canvas to its box (device pixels), and each view to the stage again. */
    function layout() {
      const w = Math.max(1, Math.floor(stage.clientWidth));
      const hh = Math.max(1, Math.floor(stage.clientHeight));
      if (w === room.w && hh === room.h && drawn) return;
      // Preserve the image coordinate under the centre at a manual zoom. Fit still follows the new stage.
      for (const st of Object.values(state)) if (st && !st.fit) {
        st.x += (w - room.w) / 2;
        st.y += (hh - room.h) / 2;
      }
      room = { w, h: hh };
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(hh * dpr);
      canvas.style.width = w + 'px';
      canvas.style.height = hh + 'px';
      for (const v of [...views, peeked].filter(Boolean)) if (state[v.id]) place(v, true);
      draw();
    }
    function setView(v, next, fit) {
      const s = sizeOf(v);
      state[v.id] = { ...clampPan(next, s.w, s.h, room.w, room.h, span(v)), fit };
      draw();
    }
    /** Zoom one step at a point of the stage (its middle by default). */
    function step(dir, px, py) {
      const v = on();
      if (!v) return;
      const st = state[v.id] || place(v, true);
      const s = sizeOf(v);
      // the fit the Fit button shows (beside its ruler, the nine copies seen tiled), so a step out lands on it
      const fit = fitOf(v, s).k;
      const k = stepScale(st.k, dir, fit);
      if (k === st.k) return;
      setView(v, zoomAt(st, k, px ?? room.w / 2, py ?? room.h / 2), k === fit && fit < 1);
    }
    function toScale(k, px, py) {
      const v = on();
      if (!v) return;
      const st = state[v.id] || place(v, true);
      setView(v, zoomAt(st, k, px ?? room.w / 2, py ?? room.h / 2), false);
    }
    function toFit() {
      const v = on();
      if (!v) return;
      const s = sizeOf(v);
      state[v.id] = { ...fitOf(v, s), fit: true };
      draw();
    }
    function pan(dx, dy) {
      const v = on();
      if (!v) return;
      const st = state[v.id] || place(v, true);
      setView(v, { k: st.k, x: st.x + dx, y: st.y + dy }, st.fit && dx === 0 && dy === 0);
    }
    const at = (ev) => {
      const r = stage.getBoundingClientRect();
      return [ev.clientX - r.left, ev.clientY - r.top];
    };
    let wheel = 0;
    stage.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      wheel += ev.deltaY * (ev.deltaMode === 1 ? 40 : 1);
      if (Math.abs(wheel) < 50) return;
      const dir = wheel < 0 ? 1 : -1;
      wheel = 0;
      const [px, py] = at(ev);
      step(dir, px, py);
    }, { passive: false });
    stage.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      // a press on the stage gives it the keys (+, -, 0, the arrows), a picture that fits too
      stage.focus({ preventScroll: true });
      if (!stage.classList.contains('can-pan')) return;
      const v = on();
      const st = v && state[v.id];
      if (!st) return;
      ev.preventDefault();
      stage.setPointerCapture(ev.pointerId);
      stage.classList.add('is-panning');
      const from = { x: ev.clientX, y: ev.clientY, ox: st.x, oy: st.y };
      const go = (e) => setView(v, { k: st.k, x: from.ox + e.clientX - from.x, y: from.oy + e.clientY - from.y }, false);
      const end = () => {
        stage.classList.remove('is-panning');
        stage.removeEventListener('pointermove', go);
        stage.removeEventListener('pointerup', end);
        stage.removeEventListener('pointercancel', end);
      };
      stage.addEventListener('pointermove', go);
      stage.addEventListener('pointerup', end);
      stage.addEventListener('pointercancel', end);
    });
    stage.addEventListener('dblclick', (ev) => {
      const v = on();
      const st = v && state[v.id];
      if (!st) return;
      const [px, py] = at(ev);
      if (st.k === 1 && !st.fit) toFit();
      else toScale(1, px, py);
    });
    stage.addEventListener('keydown', (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const d = ev.shiftKey ? 96 : 24;
      const keys = { '+': () => step(1), '=': () => step(1), '-': () => step(-1), _: () => step(-1), 0: () => toFit(), 1: () => toScale(1), ArrowLeft: () => pan(d, 0), ArrowRight: () => pan(-d, 0), ArrowUp: () => pan(0, d), ArrowDown: () => pan(0, -d) };
      const run = keys[ev.key];
      if (!run) return;
      ev.preventDefault();
      run();
    });

    /** Show a view by its id. */
    function show(id) {
      if (!views.some((v) => v.id === id)) return;
      cur = id;
      if (switchEl) {
        for (const b of switchEl.querySelectorAll('[role="radio"]')) {
          const mine = b.getAttribute('data-fk') === 'art-view-' + id;
          b.setAttribute('aria-checked', String(mine));
          b.setAttribute('tabindex', mine ? '0' : '-1');
        }
      }
      if (peeked) unpeek(true);
      paintGround();
      if (opts.onView) opts.onView(id);
    }
    /** Show another picture for a while (a step's take): its label over the stage, and Back to the result. */
    function peek(pic) {
      peeked = { id: 'peek', src: pic.src, w: pic.w, h: pic.h, label: pic.label, alt: pic.label, tile: true, grounds: true };
      delete state.peek;
      peekTag.textContent = pic.label;
      peekTag.hidden = false;
      back.hidden = false;
      el.classList.add('is-peek');
      if (room.w) place(peeked, true);
      paintGround();
      opts.onView?.('peek');
      stage.focus();
      back.scrollIntoView({ block: 'nearest' });
    }
    function unpeek(quiet) {
      if (!peeked) return;
      peeked = null;
      peekTag.hidden = true;
      back.hidden = true;
      el.classList.remove('is-peek');
      if (!quiet) {
        paintGround();
        opts.onView?.(cur);
        stage.focus({ preventScroll: true });
      }
    }
    /** A clip's frame (its place in the sheet) for a view: drawn now. */
    function frame(id, rect, ghosts = [], anchor = null) {
      const v = views.find((x) => x.id === id);
      if (!v) return;
      const had = v.frame;
      if (ghosts.length || anchor) guides.set(id, { ghosts, anchor });
      else guides.delete(id);
      v.frame = rect;
      if (!had || had.w !== rect.w || had.h !== rect.h) delete state[v.id];
      if (on() === v) draw();
    }
    const ro = new ResizeObserver(() => layout());
    ro.observe(stage);
    paintGround();
    return {
      el,
      extra,
      layout,
      draw,
      show,
      peek,
      unpeek,
      frame,
      /** A zoom step in (1) or out (-1) at the stage's middle, as + and - on the stage. */
      zoom: (dir) => step(dir),
      /** The picture fitted to the stage, as 0 on the stage. */
      fit: () => toFit(),
      /** Show or hide a check's subject box (a view's `box`) over the picture. */
      subject: (show) => {
        subjOn = Boolean(show);
        draw();
      },
      stop: () => {
        ro.disconnect();
        document.removeEventListener(MARKS_EVENT, onMarks);
        if (pick.isOpen()) pick.close(false);
      },
      state: () => {
        const v = on();
        const st = v ? state[v.id] : null;
        return { view: peeked ? 'peek' : cur, k: st ? st.k : null, grid: Boolean(v && st && cellOf(v, st)), ground: prefs.ground, custom: prefs.custom, repeat: Boolean(v && repeating(v)) };
      },
    };
  }

  return { SCALES, GRID_FROM, GRID_CELLS, RULER_STEPS, GROUNDS, STORE_KEY, REPEAT_KEY, repeatOffered, repeatCopies, repeatKept, keepRepeat, marksChanged, fitScale, partScale, scalesFor, stepScale, zoomAt, clampPan, fitted, gridShows, gridCell, artCell, rulerSide, rulerMarks, subjectRect, contain, gridInk, readPrefs, scaleWords, mount, controls, marks };
};
