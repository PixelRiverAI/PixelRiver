// The playtest window's live editor and its object menu's geometry: functions whose text ships into the page.
// play-page.mts writes `${editorApp.toString()}` into the window's script, and ./play-editor.mts joins the three
// placers' toString() into MENU_GEO_SCRIPT. Node strips a .mts file's types by blanking them with spaces, so a typed
// function would ship the gaps: these stay JavaScript, typed by play-editor.page.d.mts beside them and checked by
// tsconfig.page.json as page code. ./play-editor.mts imports and re-exports them.

/**
 * Where an object's menu shows in Edit mode. `setting` is the value in effect (`auto`, `game`, `panel` or `both`);
 * `frame` is the game as shown on the stage and `margin` the wider empty band of stage beside it (CSS px); `panel`
 * says whether the side panel is showing, `fullscreen` whether the window is in full screen. Auto goes by size: on the
 * game when the panel is not showing, when the card fits on the margin (300 px) or when the frame is at least 880 x
 * 500; the quick bar with the panel from 520 x 300; the panel alone on a smaller view. A fixed `panel` or `both` shows
 * on the game in full screen (nothing else exists there) and asks for a folded panel to be unfolded (`unfold`).
 */
export const objectMenuPlace = function objectMenuPlace({ setting = 'auto', frame, margin = 0, panel = true, fullscreen = false }) {
  if (setting === 'game') return { place: 'game', auto: false, unfold: false };
  if (setting === 'panel' || setting === 'both') return fullscreen ? { place: 'game', auto: false, unfold: false } : { place: setting, auto: false, unfold: !panel };
  let place = 'panel';
  if (!panel || fullscreen || margin >= 300 || (frame.w >= 880 && frame.h >= 500)) place = 'game';
  else if (frame.w >= 520 && frame.h >= 300) place = 'both';
  return { place, auto: true, unfold: false };
};

/**
 * Where the object's card goes on the stage (everything in the stage's CSS px): beside the object, the first that
 * fits of right, left (top edges level), below, above (centred on it), clear by `gap` of `avoid` (the object's box with
 * its handles) and `pad` inside the stage, so it never lies on the object. When none fits, or the stage is narrower
 * than 520 px, the card docks along a stage edge as a sheet: the edge with the taller free band between it and the
 * object (`gap` off the object), `max` px high so the sheet stays clear of the object. When neither band is 120 px
 * high it docks without `max` (the sheet's own height), at the bottom, or at the top when the object's centre is in
 * the lower half.
 */
export const objectMenuCardPlace = function objectMenuCardPlace({ stage, avoid, top, cx, cy, w, h, gap = 12, pad = 8 }) {
  const within = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
  if (stage.w >= 520 && w <= stage.w - pad * 2 && h <= stage.h - pad * 2) {
    const y = within(top, pad, stage.h - h - pad);
    const x = within(cx - w / 2, pad, stage.w - w - pad);
    if (avoid.x1 + gap + w <= stage.w - pad) return { x: avoid.x1 + gap, y, side: 'right' };
    if (avoid.x0 - gap - w >= pad) return { x: avoid.x0 - gap - w, y, side: 'left' };
    if (avoid.y1 + gap + h <= stage.h - pad) return { x, y: avoid.y1 + gap, side: 'below' };
    if (avoid.y0 - gap - h >= pad) return { x, y: avoid.y0 - gap - h, side: 'above' };
  }
  const over = Math.floor(avoid.y0 - gap);
  const under = Math.floor(stage.h - avoid.y1 - gap);
  if (Math.max(over, under) >= 120) return over > under ? { dock: 'top', max: over } : { dock: 'bottom', max: under };
  return { dock: cy > stage.h / 2 ? 'top' : 'bottom' };
};

/**
 * Where the quick bar goes (the stage's CSS px): centred over the object, `gap` above `avoid`, else below it, else at
 * the top of the frame; always inside the frame. `px` is where its pointer sits along the bar (null when the bar does
 * not point at the object). On a stage narrower than 520 px it docks along the stage's edge, as the card does.
 */
export const objectMenuBarPlace = function objectMenuBarPlace({ stage, frame, avoid, cx, cy, w, h = 38, gap = 12, pad = 4 }) {
  if (stage.w < 520) return { dock: cy > stage.h / 2 ? 'top' : 'bottom' };
  const x = Math.max(frame.x + pad, Math.min(cx - w / 2, frame.x + frame.w - w - pad));
  const px = Math.max(14, Math.min(cx - x, w - 14));
  if (avoid.y0 - gap - h >= frame.y + pad) return { x, y: avoid.y0 - gap - h, side: 'above', px };
  if (avoid.y1 + gap + h <= frame.y + frame.h - pad) return { x, y: avoid.y1 + gap, side: 'below', px };
  return { x, y: frame.y + pad, side: 'over', px: null };
};

/**
 * The editor in the window. `K` is the review kit (./review-kit.mts, KIT_SCRIPT). The editor's own functions take
 * untyped parameters (its text ships into the page), so what it returns is typed from outside it (EditorApi).
 */
export const editorApp = function editorApp(K, host) {
  'use strict';
  const { h, ic, fill, plural, sv } = K;
  const num = (v) => typeof v === 'number' && Number.isFinite(v);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const clampN = (v, lo, hi) => Math.min(num(hi) ? hi : Infinity, Math.max(num(lo) ? lo : -Infinity, v));
  const deg = (r) => (r * 180) / Math.PI;
  const rad = (d) => (d * Math.PI) / 180;
  const DEF_COLOR = '#a78bfa';
  const KEY_EDIT = 'F8';
  // shortcut hints name the modifier of this computer (the keys take Ctrl and Cmd on every one)
  const MAC = /Mac|iPhone|iPad|iPod/.test(navigator.platform || '');
  const modKey = (k, shift = false) => (MAC ? `${shift ? '⇧' : ''}⌘${k}` : `Ctrl+${shift ? 'Shift+' : ''}${k}`);

  const E = {
    d: null, // describe()
    rev: -1,
    edit: false,
    pausedByUs: false,
    sel: null,
    hover: null,
    place: null,
    sub: 'tune',
    /** 'kept' while the player reads what the last Keep changes kept (from the bar), else null. */
    view: null,
    /** The last Keep changes, until something changes again: { ok, text, changes: { kc, ec } }. */
    kept: null,
    changedOnly: false,
    undo: [],
    redo: [],
    /** Entities the editor touched: id → { base: their record when first touched (null: made here), type }. */
    ents: new Map(),
    /**
     * Items of object menus that ran since the build loaded (or the changes were last kept), in order:
     * { id, type, typeLabel, label, item, itemLabel, params }. Each counts as one change.
     */
    ran: [],
    /** The object whose menu is open: { id, label, place: where it shows now ('game', 'panel' or 'both') }, or null. */
    menu: null,
    hist: new Map(),
    /** Readouts pinned to the stage. */
    pinned: new Set(),
    busy: 0,
    pendingRefresh: false,
    focusField: null,
    applying: false,
    open: {},
    /** Entity ids that changed when a remove was undone (the game gave the entity back under a new id). */
    alias: new Map(),
    /** Hidden rows, groups and sets show (dimmed) so they can be brought back. */
    showHidden: false,
    /** Scene: the type the list shows ('all' or a type). */
    typeFilter: 'all',
    /** The big control open in place (`${where}:${id}`), or null: one at a time. */
    fold: null,
    /** The kit's value counter last read (changes made in the game itself show in Tune and Changes). */
    valueRev: -1,
  };
  // ------------------------------------------------------------------------------------------ the layout
  // What the person hides, pins, reorders or folds: kept in this browser only, per game (never in the project).
  // Keys: a knob's id ("set.path"), `g:set:path` for a group, `s:set` for a set; `order` maps `g:set:path` (the
  // group's own rows) or 'pinned' to knob ids.
  const LAYOUT_KEY = `pixelriver-play:layout:${host.game || 'game'}`;
  function loadLayout() {
    const v = host.store ? host.store.get(LAYOUT_KEY) : null;
    const L = { pinned: [], hidden: [], order: {}, folded: [], opened: [], panel: null };
    if (!v || typeof v !== 'object') return L;
    const strs = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string').slice(0, 2000) : []);
    for (const k of ['pinned', 'hidden', 'folded', 'opened']) L[k] = strs(v[k]);
    if (v.order && typeof v.order === 'object') for (const [g, list] of Object.entries(v.order)) L.order[g] = strs(list);
    if (typeof v.panel === 'string') L.panel = v.panel;
    return L;
  }
  const LY = loadLayout();
  const saveLayout = () => host.store && host.store.set(LAYOUT_KEY, LY);
  const customLayout = () => Boolean(LY.pinned.length || LY.hidden.length || LY.folded.length || LY.opened.length || Object.keys(LY.order).length);
  /** Put `id` in or out of a layout list; returns whether it is in. */
  function toggleIn(list, id, on = !list.includes(id)) {
    const i = list.indexOf(id);
    if (on && i < 0) list.push(id);
    if (!on && i >= 0) list.splice(i, 1);
    return on;
  }
  const isHidden = (key) => LY.hidden.includes(key);
  /** Is a set or group open: what the person chose, else its default. */
  const isOpen = (key, byDefault) => (LY.folded.includes(key) ? false : LY.opened.includes(key) ? true : byDefault);
  function setOpen(key, open, byDefault) {
    toggleIn(LY.folded, key, false);
    toggleIn(LY.opened, key, false);
    if (open !== byDefault) (open ? LY.opened : LY.folded).push(key);
  }
  /** Ids in the order the person gave them (new ones keep their place at the end). */
  function ordered(gkey, list) {
    const order = LY.order[gkey];
    if (!order || !order.length) return list;
    const pos = new Map(order.map((id, i) => [id, i]));
    return list.map((x, i) => [x, pos.has(x.id) ? pos.get(x.id) : order.length + i]).sort((a, b) => a[1] - b[1]).map(([x]) => x);
  }
  const ed = () => {
    const k = host.kitApi();
    try {
      return k && k.editor && typeof k.editor.describe === 'function' ? k.editor : null;
    } catch {
      return null;
    }
  };
  const call = (fn, fallback = null) => {
    try {
      return fn();
    } catch (err) {
      host.toast.show({ text: 'The game\'s editor threw', sub: String(err && err.message ? err.message : err).slice(0, 200), icon: 'alert' });
      return fallback;
    }
  };

  // ------------------------------------------------------------------------------------------ DOM
  // the tabs themselves are drawn by the window, in its one row of tabs (tabs() and show(id))
  let body = h('div', { class: 'ebody', role: 'tabpanel' });
  const bar = h('div', { class: 'ebar', hidden: true, role: 'status' });
  const pane = h('div', { class: 'epane' }, body, bar);
  // The first dirty edit can reveal a sticky footer over the focused control.
  function revealControl() {
    const focused = document.activeElement;
    if (!focused || !body.contains(focused) || bar.contains(focused)) return;
    const scroller = pane.closest('.ipane');
    if (!scroller) return;
    const frame = scroller.getBoundingClientRect();
    const field = focused.getBoundingClientRect();
    const end = frame.bottom - (bar.hidden ? 0 : bar.offsetHeight) - 4;
    if (field.height > end - frame.top) return;
    if (field.bottom > end) scroller.scrollTop += Math.ceil(field.bottom - end);
    else if (field.top < frame.top) scroller.scrollTop -= Math.ceil(frame.top - field.top);
  }
  pane.addEventListener('focusin', () => requestAnimationFrame(revealControl));
  if (typeof ResizeObserver === 'function') new ResizeObserver(revealControl).observe(bar);
  const ov = h('canvas', { class: 'eov', 'aria-label': 'The scene: click an object for its menu, drag to move it, handles to rotate and resize; Tab walks the objects, Enter opens the menu' });
  const hud = h('div', { class: 'ehud', hidden: true });
  const ring = h('div', { class: 'ering', hidden: true });
  const statusPill = h('div', { class: 'epill estatus off', 'aria-live': 'polite' });
  // Play | Edit: shown only when the game declares things to edit on the stage
  // Edit carries its key as a hint drawn by the stylesheet (data-key), so its label stays the one word
  const modeBtn = (mode, icon, label, title) => h('button', { class: 'seg-btn', type: 'button', 'data-mode': mode, 'data-key': mode === 'edit' ? KEY_EDIT : null, 'aria-pressed': String(mode === 'play'), title, on: { click: () => mode === 'play' && !E.edit && !host.paused() ? host.focusGame() : setEdit(mode === 'edit') } }, ic(icon, 14), label);
  const editBtn = h('div', { class: 'seg emodes', role: 'group', 'aria-label': 'Mode', hidden: true },
    modeBtn('play', 'play', 'Play', `Play: the game runs (${KEY_EDIT})`),
    modeBtn('edit', 'pen', 'Edit', `Edit: pause and select, move, rotate and resize things on the stage (${KEY_EDIT})`));
  host.gbox.append(ov, hud, ring, statusPill);
  let statusTimer = 0;
  let statusSticky = false;
  /**
   * A short line on the stage about what just happened (undo, delete, place): where the eye already is. `sticky` keeps
   * it up (placing: until it ends, unstick()). At the bottom centre, or at the top while the selection is under it.
   * The pill is a live region: `say` is what a screen reader hears when the short words on screen are not a sentence.
   */
  function status(text, { sticky = false, say = null } = {}) {
    if (say) fill(statusPill, h('span', { 'aria-hidden': 'true', text }), h('span', { class: 'sr', text: say }));
    else statusPill.textContent = text;
    statusPill.classList.remove('off');
    statusSticky = sticky;
    clearTimeout(statusTimer);
    if (!sticky) statusTimer = setTimeout(() => statusPill.classList.add('off'), 1600);
    placeStatus();
  }
  function unstick() {
    if (!statusSticky) return;
    statusSticky = false;
    statusPill.classList.add('off');
  }
  /** Keep the pill off the selection, gizmo and floating card. */
  function placeStatus() {
    statusPill.classList.remove('estatus-top');
    const o = E.edit && E.sel ? outlinesNow().find((x) => x.id === E.sel) : null;
    if (!o) return;
    const pts = o.corners.map(toOv);
    const c = toOv(o.center);
    const reach = G.len + G.head;
    const box = { x0: Math.min(...pts.map((p) => p.x), c.x - reach), x1: Math.max(...pts.map((p) => p.x), c.x + reach), y0: Math.min(...pts.map((p) => p.y), c.y - reach), y1: Math.max(...pts.map((p) => p.y), c.y + reach) };
    const g = host.gbox.getBoundingClientRect();
    const r = statusPill.getBoundingClientRect();
    const p = { x0: r.left - g.left, x1: r.right - g.left, y0: r.top - g.top, y1: r.bottom - g.top };
    const card = stageUi?.box.getBoundingClientRect();
    if ((p.x1 > box.x0 && p.x0 < box.x1 && p.y1 > box.y0 && p.y0 < box.y1) ||
      (card && r.left < card.right && r.right > card.left && r.top < card.bottom && r.bottom > card.top)) statusPill.classList.add('estatus-top');
  }
  // while a field of the pane has the focus, a declaration change waits (redrawing would drop the edit)
  // (a text field: buttons and sliders take the focus too, and never hold an edit open); keys typed in one are its own
  const typing = (t) => Boolean(t && (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && !['button', 'range', 'checkbox', 'color', 'radio'].includes(t.type)) || t.isContentEditable));
  pane.addEventListener('focusin', (ev) => { if (typing(ev.target)) E.focusField = ev.target; });
  pane.addEventListener('focusout', (ev) => {
    if (ev.target !== E.focusField) return;
    E.focusField = null;
    if (E.pendingRefresh) setTimeout(() => !isBusy() && refresh(), 0);
  });
  // While comparing, the scene is showing an uncommitted choice. Keep it out of the ordinary controls.
  let comparing = null;
  // Keep and Save now acknowledge by ID. A second edit of the same ID during
  // the write would otherwise be marked kept even though only the first arrived.
  let saving = false;
  function setSaving(on) {
    saving = on;
    for (const part of [body, editBtn, egbar, ov, hud, ring, placePop, stageUi?.box]) {
      if (part) part.inert = on;
    }
    body.setAttribute('aria-busy', String(on));
  }
  const isBusy = () => saving || comparing !== null || E.busy > 0 || Boolean(E.focusField && E.focusField.isConnected);
  /**
   * A pointer drag on `el`, captured from the pointerdown `ev`: `move(ev)` for each move of that pointer, then `end(ev)`
   * once, on its pointerup or pointercancel, or when the capture is lost (the element was drawn again and left the page).
   * It counts in E.busy while it lasts, so redraws wait for it and always resume after it.
   */
  function dragOn(el, ev, move, end) {
    const id = ev.pointerId;
    el.setPointerCapture(id);
    E.busy += 1;
    let over = false;
    const onMove = (m) => { if (m.pointerId === id) move(m); };
    const ENDS = ['pointerup', 'pointercancel', 'lostpointercapture'];
    const finish = (m) => {
      if (over || m.pointerId !== id) return;
      over = true;
      el.removeEventListener('pointermove', onMove);
      for (const t of ENDS) document.removeEventListener(t, finish, true);
      E.busy = Math.max(0, E.busy - 1);
      end(m);
    };
    el.addEventListener('pointermove', onMove);
    // on the document: a removed element's lost capture is told to the document, and its pointerup goes to whatever
    // is under the pointer
    for (const t of ENDS) document.addEventListener(t, finish, true);
  }

  function theme() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n) => cs.getPropertyValue(n).trim();
    return { fg: v('--text'), muted: v('--muted'), bg: v('--chrome'), panel: v('--surface'), accent: v('--accent'), line: v('--accent-text'), border: v('--line'), font: v('--font') || 'system-ui', mono: v('--mono') || 'monospace' };
  }

  // ------------------------------------------------------------------------------------------ life cycle
  let revTimer = 0;
  let readTimer = 0;
  let inspTimer = 0;
  let panelTimer = 0;
  let valTimer = 0;
  /** No game is attached: the window is loading one, or still waiting for its playtest kit. */
  let loading = true;
  /** The attached game's playtest kit said it is ready (a kit still starting has not loaded the game yet). */
  let kitReady = false;
  function attach() {
    loading = false;
    reset();
    kitReady = false;
    try {
      const k = host.kitApi();
      kitReady = Boolean(k && k.state().ready);
    } catch {
      // a kit that threw is not ready
    }
    if (!ed()) {
      render();
      return;
    }
    refresh(true);
    try {
      E.valueRev = ed().valueRev();
    } catch {
      E.valueRev = -1;
    }
    clearInterval(valTimer);
    valTimer = setInterval(pollValues, 250);
    watchStage();
    clearInterval(revTimer);
    revTimer = setInterval(() => {
      const e = ed();
      if (!e) return;
      let r = -1;
      try {
        r = e.rev();
      } catch {
        return;
      }
      if (r !== E.rev || (E.pendingRefresh && !isBusy())) refresh();
    }, 400);
    clearInterval(readTimer);
    readTimer = setInterval(sampleReadouts, 100);
    clearInterval(inspTimer);
    inspTimer = setInterval(() => {
      if (comparing && !comparing.valid()) comparing.cancel();
      if (isBusy() || drag) return;
      if (host.visible() && E.sub === 'scene' && E.sel) refreshInspector();
      // the object menu follows its object too (an undo, a change in the game, what its items may do now)
      refreshMenu();
      refreshLegal();
      refreshItemsLegal();
      refreshSceneList();
    }, 250);
    // panel files the agent writes show up (and redraw) while the window is open
    clearInterval(panelTimer);
    const pollPanels = async () => {
      if (!(await loadPanelFiles()) || !E.d) return;
      if (isBusy()) {
        E.pendingRefresh = true;
        return;
      }
      // only when a file changed (rare): the panel itself, or the Panels tab coming or going
      render();
    };
    pollPanels();
    panelTimer = setInterval(() => !document.hidden && pollPanels(), 2000);
  }
  /** Forget everything about the page: its declarations, edits, undo history and timers. */
  function reset() {
    clearPad();
    comparing?.cancel();
    clearInterval(revTimer);
    clearInterval(readTimer);
    clearInterval(inspTimer);
    clearInterval(panelTimer);
    clearInterval(valTimer);
    cancelAnimationFrame(raf);
    closeMenu();
    closePlacePop(false);
    press = null;
    stack = null;
    for (const c of controls) c.destroy?.();
    controls.length = 0;
    knobStart.clear();
    entityStart.clear();
    proposal = null;
    drag = null;
    openFold = null;
    Object.assign(E, { d: null, rev: -1, valueRev: -1, edit: false, pausedByUs: false, sel: null, hover: null, place: null, view: null, kept: null, unconfirmed: null, local: null, applying: false, busy: 0, pendingRefresh: false, undo: [], redo: [], ents: new Map(), ran: [], menu: null, hist: new Map(), alias: new Map(), fold: null });
    ov.classList.remove('on');
    ring.hidden = true;
    renderEditBar();
    host.onEditMode?.(false);
  }
  function detach() {
    loading = true;
    reset();
    renderEditBtn();
    render();
    paintOverlay();
  }
  function refresh(first = false) {
    const e = ed();
    if (!e) return;
    if (isBusy() && !first) {
      E.pendingRefresh = true;
      return;
    }
    E.pendingRefresh = false;
    const d = call(() => e.describe());
    if (!d) return;
    E.d = d;
    E.rev = d.rev;
    if (E.sel && !call(() => e.entity(E.sel))) E.sel = null;
    const subs = subTabs();
    if (!subs.some((s) => s[0] === E.sub)) E.sub = subs.length ? subs[0][0] : BLANK_TAB;
    E.snap.move.auto = null;
    // the game switched to a mode without things on the stage (or without the type being placed)
    if (E.place && !d.types.some((t) => t.type === E.place)) startPlace(null);
    if (E.edit && !hasEntities()) setEdit(false);
    else if (E.edit) renderEditBar();
    render();
    renderEditBtn();
    // the game may declare its editor later (a mode it enters): say so the first time there is something
    introduce();
  }
  /**
   * Values the game changed itself (its own in-game menus, Edit mode in the game, a script): the kit's value counter
   * moved, so knob values are read again and Tune, the badges and Changes follow. Never while a drag or a text field
   * is in progress (it waits for the next round).
   */
  function pollValues() {
    const e = ed();
    if (!e || !E.d || typeof e.valueRev !== 'function') return;
    let vr;
    try {
      vr = e.valueRev();
    } catch {
      return;
    }
    if (vr === E.valueRev || isBusy() || drag) return;
    E.valueRev = vr;
    const vals = call(() => e.knobs(), null);
    if (!vals) return;
    let changed = false;
    for (const k of knobs()) {
      if (!(k.id in vals) || same(vals[k.id], k.value)) continue;
      k.value = clone(vals[k.id]);
      for (const r of rowsOf(k.id)) {
        r.c.set(k.value);
        r.mark(isChanged(k));
      }
      changed = true;
    }
    if (E.sel && E.sub === 'scene') refreshInspector();
    refreshMenu();
    if (changed) counts();
  }
  let introduced = false;
  /**
   * Once per window, when the game first shares knobs, things or panels while another tab shows: the window marks its
   * Tweaks tab as new (host.onNew), where the eye finds it without anything laid over the game.
   */
  function introduce() {
    if (introduced || !E.d || host.visible()) return;
    const things = hasEntities() ? (call(() => ed().entities(), []) || []).length : 0;
    // buttons alone (a title screen's) are not worth it: wait for knobs, things or panels
    if (!tuneKnobs().length && !things && !gamePanels().length) return;
    introduced = true;
    host.onNew?.();
  }
  const hasEntities = () => Boolean(E.d && E.d.entities && E.d.view);
  /** Placed in the side panel (kits from before placement place everything there). */
  const onPanel = (x) => !x.placed || x.placed.panel;
  /** Actions shown as buttons: the editor's, and the playtest ones the game gave a label (the others are hooks for scenarios). */
  const buttons = () => (E.d ? E.d.actions.filter((a) => (a.editor || a.label) && onPanel(a)) : []);
  const readouts = () => (E.d ? E.d.readouts.filter(onPanel) : []);
  /** The game's panels for the side panel (an in-game-only menu is not one). */
  const gamePanels = () => (E.d ? E.d.panels.filter(onPanel) : []);
  const knobs = () => (E.d ? E.d.knobSets.flatMap((s) => s.knobs) : []);
  /** Knobs shown in Tune: placed in the side panel (`show: 'game'` ones are the game's own; 'both' are in both). */
  const tuneKnobs = () => knobs().filter(onPanel);
  /** The tabs as last computed with a game attached. */
  let lastTabs = [];
  const TAB_INFO = {
    tune: ['Tune', 'wand', 'Tune: the values the game shares, live while you play'],
    scene: ['Scene', 'cube', 'Scene: the things on the stage (F8 edits them)'],
    live: ['Live', 'wave', 'Live: buttons to trigger and numbers to watch'],
    panels: ['Panels', 'rail', 'Panels: the game\'s and your agent\'s'],
  };
  function subTabs() {
    const d = E.d;
    if (!d) return [];
    const out = [];
    if (tuneKnobs().length) out.push('tune');
    if (d.entities || d.saves.length) out.push('scene');
    if (buttons().length || readouts().length) out.push('live');
    if (gamePanels().length || panelFiles.length) out.push('panels');
    return out.map((id) => [id, ...TAB_INFO[id]]);
  }
  /** The one tab under Tweaks while the game has the kit but nothing to show there (blankKind). */
  const BLANK_TAB = 'empty';
  /**
   * Why a loaded game with the playtest kit has nothing under Tweaks: 'none' (its kit has the editor, but the game
   * places no knob in the panel, has no things on the stage or saves, no buttons, readouts, panels or panel files) or
   * 'old' (its kit is older than the editor: no describe()). null while the game loads, without a kit, or once it
   * shares something.
   */
  function blankKind() {
    if (loading || !kitReady) return null;
    if (!ed()) return host.kitApi() ? 'old' : null;
    return E.d && !subTabs().length ? 'none' : null;
  }
  /**
   * The tabs under the window's Tweaks tab: { id, icon, label, title, badge, tone }. Tune and Scene count the changes
   * that are not kept yet (amber); Panels shows a red dot when a panel has problems. A loaded game with the kit that
   * shares nothing has one tab (BLANK_TAB), which says what Tweaks would hold and asks the agent for it; a game without
   * the kit has none: the window then has no Tweaks tab.
   */
  function tabs() {
    // between two loads of the game the tabs stay as they were: the window keeps its Tweaks tab
    if (loading) return lastTabs;
    const subs = subTabs();
    if (!subs.length) {
      const why = blankKind();
      return (lastTabs = why ? [{ id: BLANK_TAB, label: 'Tweaks', icon: 'wand', title: why === 'old' ? 'Tweaks: this game\'s playtest kit is older than the editor' : 'Tweaks: this game shares nothing to tune or edit yet', badge: 0, tone: 'edt' }] : []);
    }
    // every changed knob, also those only the game shows (changed from its own menus): the bar counts them too
    const kc = knobs().filter(isChanged).length;
    const ec = subs.some((s) => s[0] === 'scene') ? entityChanges().length + E.ran.length : 0;
    const bad = subs.some((s) => s[0] === 'panels') ? parsedPanels().filter((x) => !x.parsed.hidden && x.parsed.errors.length).length : 0;
    lastTabs = subs.map(([id, label, icon, title]) => ({ id, label, icon, title: `${title}${id === 'panels' && bad ? ` (${bad} with problems)` : ''}`, badge: id === 'tune' ? kc : id === 'scene' ? ec : id === 'panels' && bad ? '!' : 0, tone: id === 'panels' ? 'rej' : 'edt' }));
    return lastTabs;
  }
  /** The tab the editor shows now (the window keeps its row in step); null while it has none. */
  const current = () => (subTabs().length || (loading && lastTabs.length) ? E.sub : blankKind() ? BLANK_TAB : null);
  /** The window picked one of the editor's tabs (`fresh`: coming from Notes or Files). */
  function show(id, fresh = false) {
    const changed = E.sub !== id || Boolean(E.view);
    E.sub = id;
    E.view = null;
    if (changed || fresh) render();
  }

  // ------------------------------------------------------------------------------------------ render
  const controls = [];
  function render() {
    for (const c of controls) c.destroy?.();
    controls.length = 0;
    knobRows.clear();
    openFold = null;
    const subs = subTabs();
    // a fresh body each time: its entrance animation runs again
    const fresh = body.cloneNode(false);
    body.replaceWith(fresh);
    body = fresh;
    if (!E.d || !subs.length) {
      const why = blankKind();
      if (why) renderBlank(why);
      else renderEmpty();
      renderBar();
      host.onTabs();
      return;
    }
    if (E.view === 'kept' && E.kept) renderKept();
    else ({ tune: renderTune, scene: renderScene, live: renderLive, panels: renderPanels })[E.sub]();
    renderBar();
    host.onTabs();
  }
  /**
   * A part of the side panel (or of the object menu: `own`) was drawn again: the controls, knob rows and panel readouts
   * it had are destroyed and forgotten. What is still inside `root` (still on the page when root is null) stays.
   */
  function prune(own, root = null) {
    const keep = (el) => Boolean(el) && (root ? root.contains(el) : el.isConnected);
    const ctl = own ? own.controls : controls;
    for (let i = ctl.length - 1; i >= 0; i -= 1) {
      if (keep(ctl[i].el)) continue;
      ctl[i].destroy?.();
      ctl.splice(i, 1);
    }
    const rows = own ? own.knobRows : knobRows;
    for (const [id, set] of rows) {
      for (const r of set) if (!keep(r.el)) set.delete(r);
      if (!set.size) rows.delete(id);
    }
    const reads = own ? own.reads : panelReads;
    for (let i = reads.length - 1; i >= 0; i -= 1) if (!keep(reads[i].val)) reads.splice(i, 1);
  }
  /** Between two loads of the game (a restart, a new build) the pane has nothing to show yet. */
  function renderEmpty() {
    fill(body, h('div', { class: 'eempty' }, h('span', { class: 'spin' }), h('p', { text: 'The game is still loading.' })));
  }
  /**
   * The note Tweaks sends the agent for a game that shares nothing ('none') or whose kit is older than the editor
   * ('old'): the owner's request in words the agent can act on. It goes the way every note goes (action "note").
   */
  const BLANK_NOTE = {
    none: {
      name: 'Add the PixelRiver Editor to this game',
      text: `The Tweaks tab of the playtest window is empty: this game shares nothing with the PixelRiver Editor yet. Please add it: the feel values as knobs (defineKnobs, read where they are used and kept in a file) so I can tune them in Tune; each kind of thing placed in a level as an entity type with its items (defineEditor with view, types and entities) so I can place and change them with Play | Edit (${KEY_EDIT}); readouts for the numbers worth watching; and a label and group on the test actions, so they are Live buttons. See pixelriver guide pixelriver-editor.`,
    },
    old: {
      name: 'Update the playtest kit for the PixelRiver Editor',
      text: 'The Tweaks tab of the playtest window says this game\'s playtest kit is older than the PixelRiver Editor. Please update it with pixelriver kit add, then add the editor: the feel values as knobs, each kind of thing placed in a level as an entity type with its items, readouts for the numbers worth watching, and a label and group on the test actions. See pixelriver guide pixelriver-editor.',
    },
  };
  /**
   * The ask of the blank Tweaks tab: in flight (`busy`), its error, and what was sent ({ kind, n }). Kept across loads
   * of the game (a reload is no reason to ask again), never across windows.
   */
  const blank = { busy: false, error: null, sent: null };
  /**
   * Tweaks for a loaded game with the kit that shares nothing (`why` 'none'), or whose kit is older than the editor
   * ('old'): what the tab would hold, in plain words, and one button that asks the agent for it with a ready note.
   */
  function renderBlank(why) {
    const old = why === 'old';
    const sent = blank.sent && blank.sent.kind === why ? blank.sent : null;
    const gets = `Tune changes the game's feel while you play, Play | Edit (${KEY_EDIT}) places and moves things on the stage, and Live has buttons to try moments and numbers to watch.`;
    const say = old
      ? [h('b', { id: 'eblank-title', text: 'This game\'s playtest kit is older than Tweaks' }), h('p', null, 'Your agent can update it with ', h('code', { text: 'pixelriver kit add' }), `. Then ${gets}`)]
      : [h('b', { id: 'eblank-title', text: 'This game shares nothing to tune or edit yet' }), h('p', { text: `Once your agent adds the PixelRiver Editor, ${gets}` })];
    const btn = sent
      ? h('button', { class: 'btn btn-sm done', type: 'button', 'data-fk': 'eblank-ask', 'aria-disabled': 'true' }, ic('check', 14), sent.n ? `Asked in note ${sent.n}` : 'Asked')
      : h('button', { class: 'btn btn-sm', type: 'button', 'data-fk': 'eblank-ask', 'aria-disabled': blank.busy ? 'true' : null, on: { click: () => askForEditor(why) } },
        blank.busy ? h('span', { class: 'spin' }) : ic('send', 14), blank.busy ? 'Sending…' : 'Agent Chat');
    fill(body, h('div', { class: 'eempty eblank', role: 'group', 'aria-labelledby': 'eblank-title' },
      h('span', { class: 'card-ico', 'aria-hidden': 'true' }, ic('wand', 20)),
      say,
      btn,
      sent ? h('p', { class: 'eblank-sent', role: 'status', text: 'Your agent\'s answer shows in Notes. This tab fills in as soon as the game shares something.' }) : null,
      blank.error ? h('p', { class: 'eerr', role: 'alert', text: blank.error }) : null));
  }
  /** Send the blank tab's ready note (BLANK_NOTE[why]) through the window's note path, once. */
  async function askForEditor(why) {
    if (blank.busy || (blank.sent && blank.sent.kind === why)) return;
    blank.busy = true;
    blank.error = null;
    K.keepFocus(pane, render);
    const form = new URLSearchParams();
    form.set('token', host.token);
    form.set('action', 'note');
    form.set('name', BLANK_NOTE[why].name);
    form.set('items', JSON.stringify([{ tags: [], text: BLANK_NOTE[why].text }]));
    form.set('context', JSON.stringify({ kind: 'editor' }));
    const r = await host.post(form);
    blank.busy = false;
    if (!r.ok) blank.error = `Not sent: ${r.error}`;
    else {
      const note = r.json.note || null;
      blank.sent = { kind: why, n: note ? note.n : null };
      if (note) host.addNote(note);
      host.toast.show({ text: `Sent to your agent: note ${note ? note.n : ''}`.trim(), sub: `"${BLANK_NOTE[why].name}". Keep playing: replies show in Notes.`, icon: 'check' });
    }
    // the game may have shared something meanwhile: render draws what holds now
    K.keepFocus(pane, render);
  }

  // --------------------------------------------------------------------------- the controls (every value type)
  /**
   * A control for a value: { el, wide, set(value), destroy() }. `io.live(v)` while dragging or typing (the game
   * changes, no undo step), `io.commit(v)` when the edit ends (one undo step).
   */
  function control(spec, value, io) {
    const vt = E.d ? E.d.valueTypes.find((t) => t.name === spec.type) : null;
    const custom = spec.control || (vt && vt.control);
    if (custom) return ctlCustom(custom, spec, value, io);
    if (vt && vt.fields) return ctlStruct(vt, value, io, spec);
    switch (spec.type) {
      case 'number':
      case 'int':
        return ctlNumber(spec, value, io);
      case 'angle':
        return ctlAngle(spec, value, io);
      case 'boolean':
        return ctlBool(value, io, spec);
      case 'color':
        return ctlColor(value, io, spec);
      case 'text':
        return ctlText(spec, value, io);
      case 'select':
        return ctlSelect(spec, value, io);
      case 'vector2':
        return ctlVector(spec, value, io, ['x', 'y']);
      case 'vector3':
        return ctlVector(spec, value, io, ['x', 'y', 'z']);
      case 'range':
        return ctlRange(spec, value, io);
      case 'curve':
        return ctlCurve(value, io, spec);
      case 'gradient':
        return ctlGradient(value, io, spec);
      case 'asset':
        return ctlAsset(spec, value, io);
      default:
        return ctlJson(value, io, spec);
    }
  }
  /** Decimals a step shows: 0.05 → 2 (at most 6); 1e-7 → 7 and 2.5e-7 → 8 (written in exponent form; at most 12). */
  const decimals = (step) => {
    if (!num(step) || step <= 0 || step >= 1) return 0;
    const [mant, exp] = String(step).split('e');
    const frac = (mant.split('.')[1] || '').length;
    return exp ? Math.min(12, frac - Number(exp)) : Math.min(6, frac);
  };
  function fmt(v, spec) {
    if (!num(v)) return String(v);
    if (spec && spec.type === 'int') return String(Math.round(v));
    // a thing's place and size: one decimal at most from 100 on, so the number fits its field
    if (spec && spec.short && Math.abs(v) >= 100) return String(Math.round(v * 10) / 10);
    const d = spec && num(spec.step) ? decimals(spec.step) : null;
    if (d !== null) {
      const t = v.toFixed(d);
      return t.includes('.') ? t.replace(/\.?0+$/, '') || '0' : t;
    }
    return String(Math.round(v * 1000) / 1000);
  }
  function scrubStep(spec, v) {
    if (num(spec.step)) return spec.step;
    if (num(spec.min) && num(spec.max)) return (spec.max - spec.min) / 200;
    if (spec.type === 'int') return 1;
    return Math.max(0.01, Math.abs(v || 1) / 100);
  }
  /** Drag left/right on `el` to change a number (Shift: ×10, Alt: ÷10). */
  function scrub(el, get, spec, io) {
    el.classList.add('scrub');
    el.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      const x0 = ev.clientX;
      const v0 = get();
      let v = v0;
      dragOn(el, ev, (m) => {
        const k = m.shiftKey ? 10 : m.altKey ? 0.1 : 1;
        v = clampN(v0 + (m.clientX - x0) * scrubStep(spec, v0) * k, spec.min, spec.max);
        if (spec.type === 'int') v = Math.round(v);
        io.live(v);
      }, () => {
        if (v !== v0) io.commit(v);
      });
    });
  }
  function numField(spec, value, onCommit, cls = 'enum') {
    const f = h('input', { class: cls, type: 'number', step: spec.type === 'int' ? 1 : num(spec.step) ? spec.step : 'any', min: num(spec.min) ? spec.min : null, max: num(spec.max) ? spec.max : null, value: fmt(value, spec), 'aria-label': spec.label || spec.key || 'value', disabled: spec.readOnly || null });
    f.addEventListener('input', () => { f.setAttribute('data-editing', ''); });
    f.addEventListener('blur', () => {
      if (document.activeElement !== f) f.removeAttribute('data-editing');
    });
    // Re-entering the original value can finish the edit without a change event.
    f.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.isComposing && ev.keyCode !== 229 && !ev.defaultPrevented && f.validity.valid) f.removeAttribute('data-editing');
    });
    f.addEventListener('change', () => {
      f.removeAttribute('data-editing');
      const n = Number(f.value);
      if (f.value.trim() !== '' && Number.isFinite(n)) onCommit(spec.type === 'int' ? Math.round(n) : n);
    });
    return f;
  }
  /** A number field with its unit in one box (the unit after the number, inside the field's edge). */
  const withUnit = (field, unit) => h('span', { class: 'enumw' }, field, h('span', { class: 'eunit', text: unit }));
  /** A range input's filled part (webkit draws the track from --p). */
  function paintFill(r) {
    const lo = Number(r.min);
    const hi = Number(r.max);
    r.style.setProperty('--p', `${((Number(r.value) - lo) / (hi - lo || 1)) * 100}%`);
  }
  function ctlNumber(spec, value, io) {
    let cur = value;
    const field = numField(spec, value, (n) => io.commit(n));
    let slider = null;
    if (num(spec.min) && num(spec.max)) {
      slider = h('input', { class: 'erng', type: 'range', min: spec.min, max: spec.max, step: spec.type === 'int' ? 1 : num(spec.step) ? spec.step : (spec.max - spec.min) / 400, value: cur, 'aria-label': spec.label || spec.key, disabled: spec.readOnly || null });
      slider.addEventListener('input', () => {
        paintFill(slider);
        io.live(Number(slider.value));
      });
      slider.addEventListener('change', () => io.commit(Number(slider.value)));
    }
    if (slider) paintFill(slider);
    const el = h('div', { class: 'ectl' }, slider, field);
    return {
      el,
      scrub: (labelEl) => !spec.readOnly && scrub(labelEl, () => cur, spec, io),
      set(v) {
        cur = v;
        if (document.activeElement !== field) field.value = fmt(v, spec);
        if (slider) {
          slider.value = v;
          paintFill(slider);
        }
      },
    };
  }
  function ctlAngle(spec, value, io) {
    let cur = value;
    const line = sv('line', { x1: 17, y1: 17, x2: 30, y2: 17 });
    const dial = sv('svg', { class: 'edial', viewBox: '0 0 34 34', role: 'slider', 'aria-label': `${spec.label || 'angle'} dial` });
    dial.append(sv('circle', { cx: 17, cy: 17, r: 15 }), line, sv('circle', { class: 'hub', cx: 17, cy: 17, r: 2.5 }));
    const field = numField({ ...spec, type: 'number' }, value, (n) => io.commit(n));
    const draw = () => {
      const a = rad(cur);
      line.setAttribute('x2', String(17 + Math.cos(a) * 13));
      line.setAttribute('y2', String(17 + Math.sin(a) * 13));
    };
    dial.addEventListener('pointerdown', (ev) => {
      if (spec.readOnly) return;
      ev.preventDefault();
      const v0 = cur;
      const at = (m) => {
        const r = dial.getBoundingClientRect();
        let a = deg(Math.atan2(m.clientY - (r.top + r.height / 2), m.clientX - (r.left + r.width / 2)));
        if (m.shiftKey) a = Math.round(a / 15) * 15;
        return clampN(Math.round(a * 10) / 10, spec.min, spec.max);
      };
      let v = at(ev);
      dragOn(dial, ev, (m) => {
        v = at(m);
        io.live(v);
      }, () => {
        if (v !== v0) io.commit(v);
      });
      io.live(v);
    });
    draw();
    return {
      el: h('div', { class: 'ectl' }, dial, withUnit(field, '°')),
      scrub: (labelEl) => !spec.readOnly && scrub(labelEl, () => cur, { ...spec, step: spec.step || 1 }, io),
      set(v) {
        cur = v;
        if (document.activeElement !== field) field.value = fmt(v, spec);
        draw();
      },
    };
  }
  function ctlBool(value, io, spec) {
    let cur = Boolean(value);
    const b = h('button', { class: 'eswitch', type: 'button', role: 'switch', 'aria-checked': String(cur), 'aria-label': spec.label || spec.key, disabled: spec.readOnly || null, on: { click: () => io.commit(!cur) } });
    return { el: h('div', { class: 'ectl' }, b), set(v) { cur = Boolean(v); b.setAttribute('aria-checked', String(cur)); } };
  }
  function palette(base, cur) {
    const colors = [base, cur, ...knobs().filter((k) => k.type === 'color').map((k) => k.value),
      ...E.d.types.flatMap((t) => t.props.filter((p) => p.type === 'color').map((p) => p.default))];
    return [...new Set(colors.filter((c) => typeof c === 'string' && /^#[\da-f]{6}([\da-f]{2})?$/i.test(c)).map((c) => c.slice(0, 7).toLowerCase()))].slice(0, 8);
  }
  function ctlColor(value, io, spec) {
    let cur = String(value);
    const rgb = (c) => c.slice(0, 7);
    const alphaOf = (c) => (c.length === 9 ? parseInt(c.slice(7), 16) : 255);
    const pick = h('input', { class: 'ecolor', type: 'color', value: rgb(cur), 'aria-label': `${spec.label || 'colour'} picker`, disabled: spec.readOnly || null });
    const text = h('input', { class: 'etext ehex', type: 'text', value: cur, spellcheck: 'false', 'aria-label': `${spec.label || 'colour'} hex`, disabled: spec.readOnly || null });
    // the opacity slider shows while the value has an alpha (#rrggbbaa): typing one in adds it
    const hasAlpha = () => cur.length === 9;
    const alpha = h('input', { class: 'erng', type: 'range', min: 0, max: 255, step: 1, value: alphaOf(cur), 'aria-label': 'opacity', title: 'Opacity', hidden: !hasAlpha(), disabled: spec.readOnly || null });
    paintFill(alpha);
    const compose = () => rgb(pick.value) + (hasAlpha() ? Number(alpha.value).toString(16).padStart(2, '0') : '');
    const samples = palette(spec.default, cur);
    const swatches = !spec.readOnly && samples.length > 1 ? samples.map((color) => h('button', {
      type: 'button', style: 'background-color:' + color, title: color, 'aria-label': `Use ${color}`, 'aria-pressed': String(rgb(cur).toLowerCase() === color),
      on: { click: () => io.commit(color + cur.slice(7)) },
    })) : [];
    pick.addEventListener('input', () => io.live(compose()));
    pick.addEventListener('change', () => io.commit(compose()));
    alpha.addEventListener('input', () => { paintFill(alpha); io.live(compose()); });
    alpha.addEventListener('change', () => io.commit(compose()));
    text.addEventListener('change', () => {
      const t = text.value.trim();
      if (/^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(t)) io.commit(t.toLowerCase());
      else text.value = cur;
    });
    return {
      el: h('div', { class: 'ectl ecolor-row' }, pick, text, alpha,
        swatches.length ? h('div', { class: 'ecolors', role: 'group', 'aria-label': 'Project colors' }, swatches) : null),
      set(v) {
        cur = String(v);
        pick.value = rgb(cur);
        swatches.forEach((b, i) => b.setAttribute('aria-pressed', String(samples[i] === rgb(cur).toLowerCase())));
        if (document.activeElement !== text) text.value = cur;
        alpha.hidden = !hasAlpha();
        alpha.value = alphaOf(cur);
        paintFill(alpha);
      },
    };
  }
  function ctlText(spec, value, io) {
    let cur = String(value ?? '');
    const t = spec.multiline ? h('textarea', { class: 'etext', rows: 3, 'aria-label': spec.label || spec.key, disabled: spec.readOnly || null }) : h('input', { class: 'etext', type: 'text', 'aria-label': spec.label || spec.key, disabled: spec.readOnly || null });
    t.value = cur;
    t.addEventListener('input', () => io.live(t.value));
    t.addEventListener('change', () => io.commit(t.value));
    return { el: h('div', { class: 'ectl' }, t), wide: Boolean(spec.multiline), set(v) { cur = String(v ?? ''); if (document.activeElement !== t) t.value = cur; } };
  }
  function ctlSelect(spec, value, io) {
    const opts = spec.options || [];
    const short = opts.length <= 4 && opts.every((o) => String(o.label).length <= 12);
    if (short) {
      const btns = opts.map((o) => h('button', { type: 'button', 'aria-pressed': String(same(o.value, value)), disabled: spec.readOnly || null, on: { click: () => io.commit(clone(o.value)) } }, o.label));
      return { el: h('div', { class: 'ectl' }, h('div', { class: 'eseg', role: 'group', 'aria-label': spec.label || spec.key }, btns)), set(v) { opts.forEach((o, i) => btns[i].setAttribute('aria-pressed', String(same(o.value, v)))); } };
    }
    const sel = h('select', { class: 'esel', 'aria-label': spec.label || spec.key, disabled: spec.readOnly || null }, opts.map((o, i) => h('option', { value: String(i), text: o.label })));
    const idx = (v) => Math.max(0, opts.findIndex((o) => same(o.value, v)));
    sel.value = String(idx(value));
    sel.addEventListener('change', () => io.commit(clone(opts[Number(sel.value)].value)));
    return { el: h('div', { class: 'ectl' }, sel), set(v) { sel.value = String(idx(v)); } };
  }
  function ctlVector(spec, value, io, keys) {
    let cur = { ...value };
    const fields = {};
    const cells = keys.map((k) => {
      const sub = { ...spec, type: 'number', label: (spec.label || spec.key) + ' ' + k.toUpperCase() };
      const f = numField(sub, cur[k], (n) => io.commit({ ...cur, [k]: n }));
      fields[k] = f;
      const lab = h('b', { class: `ax-${k}`, text: k.toUpperCase(), title: `Drag to change ${k}` });
      if (!spec.readOnly) scrub(lab, () => cur[k], sub, { live: (n) => io.live({ ...cur, [k]: n }), commit: (n) => io.commit({ ...cur, [k]: n }) });
      return h('div', { class: 'evec-cell' }, lab, f);
    });
    return {
      el: h('div', { class: 'ectl' }, h('div', { class: 'evec', style: `grid-template-columns:repeat(${keys.length},minmax(0,1fr))` }, cells)),
      set(v) {
        cur = { ...v };
        for (const k of keys) if (document.activeElement !== fields[k]) fields[k].value = fmt(cur[k], spec);
      },
    };
  }
  function ctlRange(spec, value, io) {
    let cur = [...value];
    const lo = num(spec.min) ? spec.min : Math.min(0, cur[0]);
    const hi = num(spec.max) ? spec.max : Math.max(1, cur[1] * 2 || 1);
    const step = num(spec.step) ? spec.step : (hi - lo) / 400;
    const a = h('input', { type: 'range', min: lo, max: hi, step, value: cur[0], 'aria-label': `${spec.label || 'range'} low`, disabled: spec.readOnly || null });
    const b = h('input', { type: 'range', min: lo, max: hi, step, value: cur[1], 'aria-label': `${spec.label || 'range'} high`, disabled: spec.readOnly || null });
    const fillEl = h('div', { class: 'erange-fill' });
    const fa = numField({ ...spec, type: 'number', label: `${spec.label || 'range'} from` }, cur[0], (n) => io.commit([n, cur[1]]), 'enum erange-num');
    const fb = numField({ ...spec, type: 'number', label: `${spec.label || 'range'} to` }, cur[1], (n) => io.commit([cur[0], n]), 'enum erange-num');
    const paint = () => {
      const p = (v) => ((v - lo) / (hi - lo || 1)) * 100;
      fillEl.style.left = `${p(Math.min(cur[0], cur[1]))}%`;
      fillEl.style.width = `${Math.abs(p(cur[1]) - p(cur[0]))}%`;
    };
    const val = () => {
      const x = Number(a.value);
      const y = Number(b.value);
      return x <= y ? [x, y] : [y, x];
    };
    for (const inp of [a, b]) {
      inp.addEventListener('input', () => io.live(val()));
      inp.addEventListener('change', () => io.commit(val()));
    }
    paint();
    // a row of its own under the label: from, the two thumbs with room between them, to (with the unit)
    return {
      wide: true,
      el: h('div', { class: 'ectl' }, fa, h('div', { class: 'erange' }, h('div', { class: 'erange-track' }), fillEl, a, b), spec.unit ? withUnit(fb, spec.unit) : fb),
      set(v) {
        cur = [...v];
        a.value = cur[0];
        b.value = cur[1];
        if (document.activeElement !== fa) fa.value = fmt(cur[0], spec);
        if (document.activeElement !== fb) fb.value = fmt(cur[1], spec);
        paint();
      },
    };
  }
  const CURVES = { linear: [0, 0, 1, 1], ease: [0.25, 0.1, 0.25, 1], 'ease-in': [0.42, 0, 1, 1], 'ease-out': [0, 0, 0.58, 1], 'ease-in-out': [0.42, 0, 0.58, 1], back: [0.34, 1.56, 0.64, 1] };
  function ctlCurve(value, io, spec) {
    let cur = [...value];
    const Y0 = -0.5;
    const Y1 = 1.5;
    const px = (x) => 8 + x * 84;
    const py = (y) => 92 - ((y - Y0) / (Y1 - Y0)) * 84;
    const svg = sv('svg', { class: 'ecurve', viewBox: '0 0 100 100', preserveAspectRatio: 'none', role: 'img', 'aria-label': `${spec.label || 'curve'} editor` });
    for (const g of [0, 0.25, 0.5, 0.75, 1]) {
      svg.append(sv('line', { class: 'grid', x1: px(g), x2: px(g), y1: py(Y0), y2: py(Y1) }));
      svg.append(sv('line', { class: 'grid', x1: px(0), x2: px(1), y1: py(g), y2: py(g) }));
    }
    svg.append(sv('line', { class: 'guide', x1: px(0), y1: py(0), x2: px(1), y2: py(1) }));
    const path = sv('path', { class: 'path' });
    const arm1 = sv('line', { class: 'arm' });
    const arm2 = sv('line', { class: 'arm' });
    const k1 = sv('circle', { class: 'knob', r: 3.4 });
    const k2 = sv('circle', { class: 'knob', r: 3.4 });
    svg.append(path, arm1, arm2, k1, k2);
    const draw = () => {
      const [x1, y1, x2, y2] = cur;
      path.setAttribute('d', `M${px(0)},${py(0)} C${px(x1)},${py(y1)} ${px(x2)},${py(y2)} ${px(1)},${py(1)}`);
      for (const [arm, k, x, y, ax, ay] of [[arm1, k1, x1, y1, 0, 0], [arm2, k2, x2, y2, 1, 1]]) {
        arm.setAttribute('x1', px(ax)); arm.setAttribute('y1', py(ay)); arm.setAttribute('x2', px(x)); arm.setAttribute('y2', py(y));
        k.setAttribute('cx', px(x)); k.setAttribute('cy', py(y));
      }
    };
    const grab = (which) => (ev) => {
      if (spec.readOnly) return;
      ev.preventDefault();
      ev.stopPropagation();
      const before = [...cur];
      const at = (m) => {
        const r = svg.getBoundingClientRect();
        const x = clampN((((m.clientX - r.left) / r.width) * 100 - 8) / 84, 0, 1);
        const y = clampN(Y0 + ((92 - ((m.clientY - r.top) / r.height) * 100) / 84) * (Y1 - Y0), Y0, Y1);
        const v = [...cur];
        v[which * 2] = Math.round(x * 1000) / 1000;
        v[which * 2 + 1] = Math.round(y * 1000) / 1000;
        return v;
      };
      let last = before;
      dragOn(svg, ev, (m) => {
        last = at(m);
        io.live(last);
      }, () => {
        if (!same(last, before)) io.commit(last);
      });
    };
    k1.addEventListener('pointerdown', grab(0));
    k2.addEventListener('pointerdown', grab(1));
    const presets = h('select', { class: 'esel', 'aria-label': 'Curve preset', style: 'max-width:130px', disabled: spec.readOnly || null }, h('option', { value: '', text: 'Preset…' }), Object.keys(CURVES).map((k) => h('option', { value: k, text: k })));
    presets.addEventListener('change', () => {
      if (presets.value) io.commit([...CURVES[presets.value]]);
      presets.value = '';
    });
    const coords = ['X1', 'Y1', 'X2', 'Y2'].map((axis, i) => numField({
      type: 'number', min: i % 2 ? Y0 : 0, max: i % 2 ? Y1 : 1, step: 0.01,
      label: (spec.label || 'Curve') + ' ' + axis, readOnly: spec.readOnly,
    }, cur[i], (n) => {
      const v = [...cur];
      v[i] = clampN(n, i % 2 ? Y0 : 0, i % 2 ? Y1 : 1);
      coords[i].value = String(v[i]);
      io.commit(v);
    }));
    const inputs = h('div', { class: 'ecurve-fields' }, coords.map((input, i) =>
      h('label', null, h('span', { class: 'eunit' }, (i % 2 ? 'Y' : 'X') + (i < 2 ? '1' : '2')), input)));
    draw();
    return { el: h('div', { class: 'ecurve-editor' }, svg, inputs, presets), wide: true, set(v) {
      cur = [...v];
      draw();
      coords.forEach((input, i) => { if (!input.hasAttribute('data-editing')) input.value = String(cur[i]); });
    } };
  }
  function ctlGradient(value, io, spec) {
    let cur = clone(value);
    let sel = 0;
    const ro = Boolean(spec.readOnly);
    const bar = h('div', { class: 'egrad', title: ro ? null : 'Click to add a stop; drag stops to move them' });
    const color = h('input', { class: 'ecolor', type: 'color', 'aria-label': 'Stop colour', disabled: ro || null });
    // the game keeps the stops sorted by position: after a change the selection follows the stop that was edited
    const follow = (stop) => {
      const j = cur.findIndex((s) => s.at === stop.at && s.color === stop.color.toLowerCase());
      if (j >= 0 && j !== sel) {
        sel = j;
        draw();
      }
    };
    const commitStop = (v, i) => {
      const stop = { ...v[i] };
      io.commit(v);
      follow(stop);
    };
    const at = numField({ type: 'number', min: 0, max: 1, step: 0.01, label: 'stop position', readOnly: ro }, 0, (n) => { const v = clone(cur); v[sel].at = clampN(n, 0, 1); commitStop(v, sel); });
    const del = h('button', { class: 'btn btn-sm btn-ghost', type: 'button', title: 'Remove this stop', on: { click: () => { if (ro || cur.length < 2) return; const v = clone(cur); v.splice(sel, 1); sel = 0; io.commit(v); } } }, ic('trash', 14));
    const select = h('select', { class: 'esel', 'aria-label': (spec.label || 'Gradient') + ' stop' });
    select.addEventListener('change', () => { sel = select.selectedIndex; draw(); });
    const add = h('button', { type: 'button', class: 'btn btn-sm btn-ghost btn-icon', title: 'Add a stop', 'aria-label': 'Add a stop',
      on: { click: () => {
        const gaps = [0, ...cur.map((item) => item.at), 1];
        const ends = gaps.slice(1);
        const i = ends.reduce((best, end, j) => end - gaps[j] > ends[best] - gaps[best] ? j : best, 0);
        addStop((gaps[i] + ends[i]) / 2);
        select.focus();
      } } }, ic('plus', 14));
    const css = (stops) => `linear-gradient(90deg,${stops.map((s) => `${s.color} ${Math.round(s.at * 1000) / 10}%`).join(',')})`;
    color.addEventListener('input', () => { const v = clone(cur); v[sel].color = color.value; io.live(v); });
    color.addEventListener('change', () => { const v = clone(cur); v[sel].color = color.value; commitStop(v, sel); });
    bar.addEventListener('pointerdown', (ev) => {
      if (ev.target !== bar || ro) return;
      const r = bar.getBoundingClientRect();
      const p = clampN((ev.clientX - r.left) / r.width, 0, 1);
      addStop(p);
    });
    function addStop(p) {
      if (ro || add.disabled) return;
      const near = cur.reduce((best, s) => (Math.abs(s.at - p) < Math.abs(best.at - p) ? s : best), cur[0]);
      const v = clone(cur).concat([{ at: Math.round(p * 100) / 100, color: near.color }]).sort((x, y) => x.at - y.at);
      sel = v.findIndex((s) => s.at === Math.round(p * 100) / 100);
      commitStop(v, sel);
    }
    /** A stop's marker: dragging it moves the stop (the markers stay in place while it moves: they hold the capture). */
    const marker = (i) => {
      const stop = h('div', { class: 'egrad-stop' });
      stop.addEventListener('pointerdown', (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        sel = i;
        draw();
        if (ro) return;
        const before = clone(cur);
        let moved = null;
        dragOn(stop, ev, (m) => {
          const r = bar.getBoundingClientRect();
          const v = clone(before);
          v[i].at = Math.round(clampN((m.clientX - r.left) / r.width, 0, 1) * 100) / 100;
          moved = v;
          io.live(v);
        }, () => {
          if (moved && !same(moved, before)) commitStop(moved, i);
          else draw();
        });
      });
      return stop;
    };
    const draw = () => {
      bar.style.background = css(cur);
      // new markers only when the number of stops changes; otherwise the ones there are moved and painted
      if (bar.children.length !== cur.length) fill(bar, cur.map((_, i) => marker(i)));
      sel = Math.min(sel, cur.length - 1);
      [...bar.children].forEach((stop, i) => {
        const s = cur[i];
        stop.classList.toggle('sel', i === sel);
        stop.style.left = `${s.at * 100}%`;
        stop.style.background = s.color;
        stop.title = `${s.color} at ${fmt(s.at)}`;
      });
      color.value = cur[sel].color.slice(0, 7);
      if (document.activeElement !== at) at.value = fmt(cur[sel].at);
      del.disabled = ro || cur.length < 2;
      add.disabled = ro || cur.length >= 16;
      if (select.length !== cur.length) fill(select, cur.map((_, i) => h('option', null, 'Stop ' + (i + 1))));
      select.selectedIndex = sel;
    };
    draw();
    return { el: h('div', { style: 'display:flex;flex-direction:column;gap:4px;width:100%' }, bar, h('div', { class: 'ectl egrad-tools' }, select, color, at, add, del)), wide: true, set(v) { cur = clone(v); draw(); } };
  }
  function ctlAsset(spec, value, io) {
    let cur = String(value ?? '');
    const sel = h('select', { class: 'esel', 'aria-label': spec.label || spec.key, disabled: spec.readOnly || null }, h('option', { value: cur, text: cur || '(none)' }));
    const prev = h('img', { alt: '', hidden: true });
    const play = h('button', { class: 'btn btn-sm btn-ghost btn-icon', type: 'button', title: 'Play', hidden: true }, ic('play', 14));
    let audio = null;
    play.addEventListener('click', () => {
      if (audio) audio.pause();
      audio = new Audio(host.fileUrl({ path: cur }));
      audio.play().catch((err) => {
        // a sound paused while it was still loading (Play pressed again, a redraw) was stopped, it did not fail
        if (err && err.name === 'AbortError') return;
        host.toast.show({ text: `Could not play ${cur}`, sub: String(err && err.message ? err.message : err).slice(0, 200), icon: 'alert' });
      });
    });
    const show = () => {
      const isPic = /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(cur);
      prev.hidden = !isPic;
      if (isPic) prev.src = host.fileUrl({ path: cur });
      play.hidden = !/\.(ogg|mp3|wav|m4a|aac|flac|opus|webm)$/i.test(cur);
    };
    host.files().then((files) => {
      const kind = spec.kind && spec.kind !== 'any' ? spec.kind : null;
      const list = files.filter((f) => !kind || f.kind === kind).map((f) => f.path).sort();
      if (cur && !list.includes(cur)) list.unshift(cur);
      fill(sel, list.length ? list.map((p) => h('option', { value: p, text: p })) : h('option', { value: '', text: 'No files of this kind in the build' }));
      sel.value = cur;
    }).catch((err) => {
      // the value stays as it is; the list says why there is nothing to pick from
      sel.append(h('option', { value: '', disabled: true, text: `Could not list the build's files: ${String(err && err.message ? err.message : err).slice(0, 120)}` }));
    });
    sel.addEventListener('change', () => io.commit(sel.value));
    // the file this object (or setting) uses, in the Files tab: open it there, note it, see where it came from
    const find = host.showFile ? h('button', { class: 'btn btn-sm btn-ghost btn-icon', type: 'button', title: 'Show this file in Files', 'aria-label': `Show ${spec.label || spec.key || 'this file'} in Files`, 'data-fk': 'show-file', on: { click: () => { if (cur) host.showFile(cur); } } }, ic('search', 14)) : null;
    show();
    const showFind = () => { if (find) find.hidden = !cur; };
    showFind();
    return { el: h('div', { class: 'easset' }, prev, sel, play, find), set(v) { cur = String(v ?? ''); sel.value = cur; show(); showFind(); }, destroy() { if (audio) audio.pause(); } };
  }
  function ctlStruct(vt, value, io, spec) {
    let cur = { ...(value || {}) };
    const rows = vt.fields.map((f) => {
      // a read-only value has read-only fields
      const c = control(spec.readOnly ? { ...f, readOnly: true } : f, cur[f.key], { live: (v) => io.live({ ...cur, [f.key]: v }), commit: (v) => io.commit({ ...cur, [f.key]: v }) });
      const label = h('div', { class: 'elabel', title: f.hint || null }, h('span', { class: 'elabel-text', text: f.label }), f.unit ? h('span', { class: 'eunit', text: f.unit }) : null);
      if (c.scrub) c.scrub(label);
      return { f, c, el: h('div', { class: 'erow' + (c.wide ? ' wide' : '') }, label, c.el) };
    });
    return {
      el: h('div', { class: 'ecard', style: 'width:100%' }, h('span', { class: 'eyebrow', text: vt.label }), rows.map((r) => r.el)),
      wide: true,
      set(v) { cur = { ...(v || {}) }; for (const r of rows) r.c.set(cur[r.f.key]); },
      destroy() { for (const r of rows) r.c.destroy?.(); },
    };
  }
  function ctlCustom(name, spec, value, io) {
    const info = E.d.controls.find((c) => c.name === name);
    const box = h('div', { class: 'ecustom', style: `height:${info && num(info.height) ? info.height : 120}px` });
    let cur = clone(value);
    let handle = null;
    const draw = () => {
      if (handle) handle.destroy();
      box.replaceChildren();
      // a game control may set its value on every move: those commits make one undo step (streaming)
      const set = (v) => {
        if (spec.readOnly) return;
        streaming = true;
        try {
          io.commit(v);
        } finally {
          streaming = false;
        }
      };
      const r = ed() ? call(() => ed().renderControl(name, box, { value: clone(cur), set, spec: clone(spec), theme: theme() })) : null;
      if (!r || !r.ok) {
        handle = null;
        fill(box, h('div', { class: 'eerr', style: 'padding:10px', text: r ? r.error : `The game's control "${name}" is not available.` }));
        return;
      }
      handle = r;
    };
    draw();
    return {
      el: box,
      wide: true,
      set(v) {
        cur = clone(v);
        if (!handle || !handle.update(clone(v))) draw();
      },
      destroy() { if (handle) handle.destroy(); },
    };
  }
  function ctlJson(value, io, spec) {
    let cur = clone(value);
    const t = h('textarea', { class: 'etext emono', rows: 3, spellcheck: 'false', 'aria-label': spec.label || spec.key, disabled: spec.readOnly || null });
    t.value = JSON.stringify(cur);
    t.addEventListener('change', () => {
      try {
        io.commit(JSON.parse(t.value));
      } catch {
        t.value = JSON.stringify(cur);
      }
    });
    return { el: h('div', { class: 'ectl' }, t), wide: true, set(v) { cur = clone(v); if (document.activeElement !== t) t.value = JSON.stringify(cur); } };
  }
  /** Value types small enough for one row; anything else (curve, gradient, a game-drawn control, a struct, JSON, long text) folds. */
  const ONE_ROW = ['number', 'int', 'angle', 'boolean', 'color', 'text', 'select', 'vector2', 'vector3', 'range', 'asset'];
  function isBig(spec) {
    const vt = E.d ? E.d.valueTypes.find((t) => t.name === spec.type) : null;
    if (spec.control || (vt && (vt.control || vt.fields))) return true;
    return !ONE_ROW.includes(spec.type) || (spec.type === 'text' && Boolean(spec.multiline));
  }
  /** What a folded control shows on its one row: a small picture (the curve, the gradient) and the value in words. */
  function preview(spec, v, thumb, sum) {
    const vt = E.d ? E.d.valueTypes.find((t) => t.name === spec.type) : null;
    thumb.replaceChildren();
    thumb.removeAttribute('style');
    if (spec.type === 'curve' && Array.isArray(v) && v.length === 4) {
      const px = (x) => 2 + x * 26;
      const py = (y) => 15 - y * 12;
      const svg = sv('svg', { viewBox: '0 0 30 18', width: 30, height: 18 });
      svg.append(sv('line', { class: 'base', x1: px(0), y1: py(0), x2: px(1), y2: py(1) }), sv('path', { class: 'path', d: `M${px(0)},${py(0)} C${px(v[0])},${py(v[1])} ${px(v[2])},${py(v[3])} ${px(1)},${py(1)}` }));
      thumb.append(svg);
      sum.textContent = Object.keys(CURVES).find((k) => same(CURVES[k], v)) || v.map((x) => fmt(x)).join(', ');
      return;
    }
    if (spec.type === 'gradient' && Array.isArray(v)) {
      thumb.style.background = `linear-gradient(90deg,${v.map((s) => `${s.color} ${Math.round(s.at * 1000) / 10}%`).join(',')})`;
      thumb.style.boxShadow = 'inset 0 0 0 1px rgba(0,0,0,.14)';
      sum.textContent = `${v.length} ${plural(v.length, 'stop')}`;
      return;
    }
    thumb.append(ic(spec.control || (vt && vt.control) ? 'sparkle' : vt && vt.fields ? 'rail' : spec.type === 'text' ? 'file' : 'more', 13));
    if (vt && vt.fields && v && typeof v === 'object') sum.textContent = vt.fields.slice(0, 3).map((f) => `${f.label} ${short(v[f.key])}`).join(' · ');
    else sum.textContent = typeof v === 'string' ? v.split('\n')[0] || '(empty)' : short(v);
  }
  /** The big control open now (one at a time). */
  let openFold = null;
  /** A big control as one row (a preview and its value) that opens in place, under its row. */
  function foldCtl(spec, value, io, key) {
    let cur = clone(value);
    let inner = null;
    const thumb = h('span', { class: 'efold-thumb', 'aria-hidden': 'true' });
    const sum = h('span', { class: 'efold-sum' });
    const btn = h('button', { class: 'efold', type: 'button', 'aria-expanded': 'false', 'aria-label': `${spec.label || spec.key}: open the editor`, title: 'Open it here' }, thumb, sum, ic('chev', 12, 'chev'));
    const holder = h('div', { class: 'efold-body', hidden: true });
    const self = {
      el: btn,
      holder,
      set(v) {
        cur = clone(v);
        preview(spec, cur, thumb, sum);
        if (inner) inner.set(v);
      },
      open() {
        if (inner) return;
        if (openFold && openFold !== self) openFold.close();
        openFold = self;
        E.fold = key;
        inner = control(spec, cur, io);
        fill(holder, inner.el);
        holder.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
      },
      close() {
        if (!inner) return;
        inner.destroy?.();
        inner = null;
        holder.replaceChildren();
        holder.hidden = true;
        btn.setAttribute('aria-expanded', 'false');
        if (openFold === self) openFold = null;
        if (E.fold === key) E.fold = null;
      },
      destroy() {
        inner?.destroy?.();
        inner = null;
        if (openFold === self) openFold = null;
      },
    };
    btn.addEventListener('click', () => (inner ? self.close() : self.open()));
    preview(spec, cur, thumb, sum);
    return self;
  }
  /** A small icon button for a row's, a group's or a set's tools. */
  const tool = (icon, label, run, pressed = null, fk = null) => h('button', { class: 'etool', type: 'button', title: label, 'aria-label': label, 'aria-pressed': pressed === null ? null : String(pressed), 'data-fk': fk, on: { click: run, pointerdown: (ev) => ev.stopPropagation() } }, ic(icon, 13));
  /**
   * A labelled row: the control (a big one folds to a one-row preview that opens in place: give it a `key`), the unit
   * inside the number's box, an amber edge when changed. `tools` show over the end of the label on hover (pin, hide), with
   * the reset arrow while the value is changed; `grip` reorders the row. Controls go to `owner` (destroyed with it).
   */
  function row(spec, value, io, { changed = false, onReset = null, needsRun = false, key = null, tools = [], grip = null, owner = controls } = {}) {
    const big = key !== null && isBig(spec);
    const c = big ? foldCtl(spec, value, io, key) : control(spec, value, io);
    owner.push(c);
    const reset = onReset ? tool('undo', `Reset ${spec.label}`, onReset) : null;
    if (reset) {
      reset.title = 'Back to how the build loaded it';
      reset.hidden = !changed;
    }
    const tip = [spec.hint, spec.source ? `Defined at ${spec.source}` : null].filter(Boolean).join('\n') || null;
    const run = needsRun ? h('span', { class: 'erun', title: 'The game applies this one as it runs: it shows when you play, or press Step (.) in Edit mode' }, ic('step', 11)) : null;
    const box = h('span', { class: 'etools' }, tools, reset);
    const label = h('div', { class: 'elabel', title: tip }, h('span', { class: 'elabel-text', text: spec.label }), run, box);
    // the label fades out under its tools: as wide as they are
    const paintTools = () => label.style.setProperty('--tw', `${[...box.children].filter((b) => !b.hidden).length * 21}px`);
    paintTools();
    if (c.scrub) c.scrub(label);
    if (spec.unit && !c.wide && !big && c.el.classList.contains('ectl')) {
      const field = [...c.el.children].reverse().find((x) => x.classList.contains('enum'));
      if (field) {
        // the box takes the field's place first, then the field goes into it
        const box = withUnit(null, spec.unit);
        field.replaceWith(box);
        box.prepend(field);
      } else c.el.append(h('span', { class: 'eunit', text: spec.unit }));
    }
    const el = h('div', { class: 'erow' + (c.wide ? ' wide' : '') + (changed ? ' changed' : '') + (needsRun ? ' needs-run' : '') }, grip, label, c.el, big ? c.holder : null);
    if (big && E.fold === key) c.open();
    return {
      el,
      c,
      mark(on) {
        el.classList.toggle('changed', on);
        if (reset) {
          if (!on && document.activeElement === reset) c.el.querySelector('input,select,button,[tabindex="0"]')?.focus();
          reset.hidden = !on;
        }
        paintTools();
      },
      /** The value changed without the player touching this row (a preset, undo, reset). */
      flash() {
        el.classList.remove('flash');
        void el.offsetWidth;
        el.classList.add('flash');
      },
    };
  }

  // ------------------------------------------------------------------------------------------ Tune
  /** Knob id → its rows on screen (a pinned knob has two: in Pinned and in its group). */
  const knobRows = new Map();
  const rowsOf = (id) => [...(knobRows.get(id) || []), ...((stageUi && stageUi.own.knobRows.get(id)) || [])];
  function addRow(id, r) {
    // the rows of the card on the stage are its own (a side panel redraw clears the side panel's only)
    const map = menuOwn ? menuOwn.knobRows : knobRows;
    if (!map.has(id)) map.set(id, new Set());
    map.get(id).add(r);
  }
  const isChanged = (k) => !same(k.value, k.base);
  function renderTune() {
    const all = tuneKnobs();
    const listBox = h('div', { class: 'etune' });
    const kids = [];
    // many knobs: a slim line with how many, changed only and fold all
    if (all.length > 10) {
      const changedN = all.filter(isChanged).length;
      const onlyBtn = h('button', { class: 'etoggle', type: 'button', 'aria-pressed': String(E.changedOnly), title: 'Show only the knobs you changed', disabled: changedN || E.changedOnly ? null : true, on: { click: () => { E.changedOnly = !E.changedOnly; onlyBtn.setAttribute('aria-pressed', String(E.changedOnly)); foldBtn.disabled = E.changedOnly; fillTune(listBox); counts(); if (onlyBtn.disabled) foldBtn.focus(); } } }, 'Changed', changedN ? h('span', { class: 'ecount', text: String(changedN) }) : null);
      const anyOpen = () => E.d.knobSets.some((st) => isOpen(`s:${st.name}`, true) || st.groups.some((g) => isOpen(`g:${st.name}:${g.path}`, !g.collapsed)));
      const foldBtn = tool(anyOpen() ? 'fold' : 'unfold', anyOpen() ? 'Fold everything' : 'Unfold everything', () => {
        const fold = anyOpen();
        for (const st of E.d.knobSets) {
          setOpen(`s:${st.name}`, !fold, true);
          for (const g of st.groups) setOpen(`g:${st.name}:${g.path}`, !fold, !g.collapsed);
        }
        saveLayout();
        renderTune();
        body.querySelector('[data-fk=fold-all]')?.focus();
      }, null, 'fold-all');
      foldBtn.disabled = E.changedOnly;
      kids.push(h('div', { class: 'etune-head' }, h('span', { text: `${all.length} knobs` }), h('span', { class: 'grow' }), onlyBtn, foldBtn));
    }
    kids.push(listBox);
    fill(body, kids);
    fillTune(listBox);
  }
  /** How many hidden things (knobs, groups, sets) this mode has. */
  function hiddenCount() {
    let n = 0;
    for (const set of E.d.knobSets) {
      const here = set.knobs.filter(onPanel);
      if (!here.length) continue;
      if (isHidden(`s:${set.name}`)) n += 1;
      n += here.filter((k) => isHidden(k.id)).length;
      n += set.groups.filter((g) => isHidden(`g:${set.name}:${g.path}`) && here.some((k) => k.path.startsWith(`${g.path}.`))).length;
    }
    return n;
  }
  // Counts and group reset buttons follow the live values, even if the first
  // edit or last reset happens while the group remains open.
  const tuneBadges = [];
  function tuneBadge(members, label, key) {
    const count = h('span', { class: 'ecount' });
    const reset = tool('undo', label, () => resetKnobs(members.filter(isChanged).map((k) => k.id)));
    function sync() {
      const n = members.filter(isChanged).length;
      if (!n && document.activeElement === reset) {
        (body.querySelector(`[data-fk="${CSS.escape('fold:' + key)}"]:not(:disabled)`) || body.querySelector('.etoggle'))?.focus();
      }
      reset.hidden = count.hidden = !n;
      if (count.textContent !== String(n)) {
        count.textContent = String(n);
        count.title = n + ' changed';
      }
    }
    tuneBadges.push(sync);
    sync();
    return { count, reset };
  }
  function fillTune(box) {
    tuneBadges.length = 0;
    knobRows.clear();
    for (const c of controls.splice(0)) c.destroy?.();
    openFold = null;
    const shows = (k) => (!E.changedOnly || isChanged(k)) && (E.showHidden || !isHidden(k.id));
    const filtering = E.changedOnly;
    const out = [];
    // Pinned: the knobs the person keeps on top (they stay in their group too)
    const byId = new Map(tuneKnobs().map((k) => [k.id, k]));
    const pins = LY.pinned.map((id) => byId.get(id)).filter((k) => k && (!E.changedOnly || isChanged(k)));
    if (pins.length) out.push(h('section', { class: 'esec', 'data-sec': 'pinned', 'data-open': 'true' }, h('div', { class: 'esec-head' }, ic('tack', 13), h('span', { class: 'esec-title', text: 'Pinned' })), h('div', { class: 'erows', 'data-group': 'pinned' }, pins.map((k) => knobRow(k, { where: 'pin', group: 'pinned' })))));
    for (const set of E.d.knobSets) {
      const here = set.knobs.filter(onPanel);
      const skey = `s:${set.name}`;
      if (!here.length || (isHidden(skey) && !E.showHidden)) continue;
      const visible = here.filter(shows);
      if (filtering && !visible.length) continue;
      const badge = tuneBadge(here, `Reset ${set.label}: back to how the build loaded it`, skey);
      const open = filtering || isOpen(skey, true);
      const byGroup = new Map();
      for (const k of visible) {
        const g = k.path.includes('.') ? k.path.slice(0, k.path.lastIndexOf('.')) : '';
        if (!byGroup.has(g)) byGroup.set(g, []);
        byGroup.get(g).push(k);
      }
      const hasUnder = (g) => [...byGroup.keys()].some((x) => x === g || x.startsWith(g + '.'));
      const order = (a, b) => set.groups.findIndex((x) => x.path === a) - set.groups.findIndex((x) => x.path === b);
      // groups nest by path: knobs first (in the person's order), then the groups one level down that hold a visible knob
      const node = (prefix) => {
        const gk = `g:${set.name}:${prefix}`;
        const rows = ordered(gk, byGroup.get(prefix) || []);
        const kids = rows.length ? [h('div', { class: 'erows', 'data-group': gk }, rows.map((k) => knobRow(k, { group: gk })))] : [];
        const depth = prefix ? prefix.split('.').length + 1 : 1;
        const childGroups = [...new Set([...byGroup.keys(), ...set.groups.map((x) => x.path)])]
          .filter((g) => g && g.split('.').length === depth && (!prefix || g.startsWith(prefix + '.')) && hasUnder(g))
          .sort(order);
        for (const g of childGroups) {
          const info = set.groups.find((x) => x.path === g) || { label: g.split('.').pop() };
          const key = `g:${set.name}:${g}`;
          const hidden = isHidden(key);
          if (hidden && !E.showHidden) continue;
          const gOpen = filtering || isOpen(key, !info.collapsed);
          const badge = tuneBadge(here.filter((k) => k.path.startsWith(g + '.')), `Reset ${info.label}`, key);
          const grp = h('div', { class: 'egroup' + (hidden ? ' ehidden' : ''), 'data-open': String(gOpen), 'data-key': key },
            h('div', { class: 'egroup-head' },
              h('button', { class: 'egroup-toggle', type: 'button', 'data-fk': 'fold:' + key, disabled: filtering || null, title: info.hint || null, 'aria-expanded': String(gOpen), on: { click: () => { setOpen(key, !gOpen, !info.collapsed); saveLayout(); reTune(); } } }, ic('chev', 13, 'chev'), h('span', { class: 'elabel-text', text: info.label }), badge.count),
              h('span', { class: 'etools' },
                badge.reset,
                tool(hidden ? 'eye' : 'eyeoff', hidden ? `Show ${info.label}` : `Hide ${info.label}`, () => { toggleIn(LY.hidden, key); saveLayout(); reTune(); }, null, 'hide:' + key))),
            gOpen ? h('div', { class: 'egroup-body' }, node(g)) : null);
          kids.push(grp);
        }
        return kids;
      };
      const hidden = isHidden(skey);
      out.push(h('section', { class: 'esec' + (hidden ? ' ehidden' : ''), 'data-sec': set.name, 'data-open': String(open) },
        h('div', { class: 'esec-head' },
          h('button', { class: 'esec-toggle', type: 'button', 'data-fk': 'fold:' + skey, 'aria-expanded': String(open), disabled: filtering || null, title: filtering ? 'Showing changes' : open ? 'Fold' : 'Unfold', on: { click: () => { setOpen(skey, !open, true); saveLayout(); reTune(); } } }, ic('chev', 13, 'chev'), h('span', { class: 'esec-title', text: set.label })),
          set.hint ? h('span', { class: 'einfo', tabindex: '0', role: 'img', title: set.hint, 'aria-label': set.hint }, ic('info', 13)) : null,
          badge.count,
          h('span', { class: 'etools' },
            badge.reset,
            tool(hidden ? 'eye' : 'eyeoff', hidden ? `Show ${set.label}` : `Hide ${set.label}`, () => { toggleIn(LY.hidden, skey); saveLayout(); reTune(); }, null, 'hide:' + skey))),
        open ? node('') : null));
    }
    const hiddenN = hiddenCount();
    const empty = !out.length ? h('p', { class: 'eline', text: E.changedOnly ? 'Nothing changed yet.' : 'Everything here is hidden.' }) : null;
    const showSw = hiddenN ? h('button', { class: 'eswitch', type: 'button', role: 'switch', 'data-fk': 'hidden-knobs', 'aria-checked': String(E.showHidden), 'aria-label': 'Show the hidden ones (dimmed) to bring them back', title: 'Show them, dimmed, to bring them back', on: { click: () => { E.showHidden = !E.showHidden; reTune(); } } }) : null;
    const foot = hiddenN || customLayout() ? h('div', { class: 'efoot' },
      hiddenN ? [ic('eyeoff', 13), h('span', { text: `${hiddenN} hidden` }), showSw] : null,
      h('span', { class: 'grow' }),
      customLayout() ? h('button', { class: 'linkbtn', type: 'button', title: 'Unpin, unhide, unfold and put everything back in its order (kept in this browser only)', on: { click: resetLayout } }, ic('history', 12), 'Reset layout') : null) : null;
    fill(box, out, empty, foot);
  }
  function resetLayout() {
    Object.assign(LY, { pinned: [], hidden: [], order: {}, folded: [], opened: [] });
    E.showHidden = false;
    saveLayout();
    render();
  }
  /** A knob's row with its tools: pin and hide (and, in a group, the grip that reorders it). */
  function knobRow(k, { where = 'tune', group = null } = {}) {
    const pinned = LY.pinned.includes(k.id);
    const hidden = isHidden(k.id);
    const organize = where === 'tune' || where === 'pin';
    const tools = organize ? [
      tool('tack', pinned ? `Unpin ${k.label}` : `Pin ${k.label}`, () => { toggleIn(LY.pinned, k.id); saveLayout(); reTune(); }, pinned, `pin:${where}:${k.id}`),
      where === 'tune' ? tool(hidden ? 'eye' : 'eyeoff', hidden ? `Show ${k.label}` : `Hide ${k.label}`, () => { toggleIn(LY.hidden, k.id); saveLayout(); reTune(); }, null, `hide:${k.id}`) : null,
    ] : [];
    const grip = organize && group ? h('button', { class: 'egrip', type: 'button', title: 'Drag to reorder (or Alt+↑ ↓)', 'aria-label': `Move ${k.label} (drag, or Alt+Up and Alt+Down)`, 'data-fk': `grip:${where}:${k.id}` }, ic('grip', 12)) : null;
    const r = row(k, k.value, {
      live: (v) => setKnob(k.id, v, false),
      commit: (v) => setKnob(k.id, v, true),
    }, { changed: isChanged(k), onReset: () => resetKnobs([k.id]), needsRun: k.whilePaused === false, key: `${where}:${k.id}`, tools, grip, owner: ctlOwner() });
    r.el.setAttribute('data-kid', k.id);
    if (hidden && where === 'tune') r.el.classList.add('ehidden');
    // the panels (and in-game menus) that list it too
    if (organize && Array.isArray(k.listedIn) && k.listedIn.length) {
      const lab = r.el.querySelector('.elabel');
      const names = k.listedIn.map((id) => (E.d.panels.find((p) => p.id === id) || {}).title || id);
      lab.title = [lab.title, `Also in ${names.join(', ')}`].filter(Boolean).join('\n');
    }
    if (where === 'pin') {
      // where it lives, faint, so two knobs with one name stay apart
      const set = E.d.knobSets.find((st) => k.id.startsWith(`${st.name}.`));
      const group = set && k.path.includes('.') ? (set.groups.find((g) => g.path === k.path.slice(0, k.path.lastIndexOf('.'))) || {}).label : null;
      const from = [set ? set.label : null, group].filter(Boolean).join(' › ');
      if (from) r.el.querySelector('.elabel-text').append(h('span', { class: 'esub', text: ` · ${from}` }));
    }
    if (grip) wireGrip(grip, r.el, group, k.id);
    addRow(k.id, r);
    return r.el;
  }
  /** Tune again, keeping the scroll and the keyboard where they were. */
  function reTune() {
    if (E.sub !== 'tune' || E.view) return render();
    const scroller = pane.closest('.ipane');
    const top = scroller ? scroller.scrollTop : 0;
    const box = body.querySelector('.etune');
    const a = document.activeElement;
    const fk = a && a.getAttribute ? a.getAttribute('data-fk') : null;
    if (box) fillTune(box);
    else render();
    if (scroller) scroller.scrollTop = top;
    if (fk) {
      const target = body.querySelector(`[data-fk="${CSS.escape(fk)}"]`);
      const original = fk.startsWith('pin:pin:') ? body.querySelector(`[data-fk="${CSS.escape('pin:tune:' + fk.slice(8))}"]`) : null;
      (target || original || body.querySelector('[data-fk=hidden-knobs],.esec-toggle:not(:disabled),.etoggle:not(:disabled)'))?.focus({ preventScroll: true });
    }
  }
  /** Every knob id of a group (`g:set:path`, its own rows only) in declaration order, shown or not. */
  function groupIds(group) {
    for (const st of E.d.knobSets) {
      const head = `g:${st.name}:`;
      if (!group.startsWith(head)) continue;
      const prefix = group.slice(head.length);
      return st.knobs.filter((k) => onPanel(k) && (k.path.includes('.') ? k.path.slice(0, k.path.lastIndexOf('.')) : '') === prefix).map((k) => k.id);
    }
    return [];
  }
  /**
   * Move `id` to the gap `to` among the rows on screen (0 = before the first). The whole stored order changes only
   * there: rows that are not on screen (hidden, filtered, of another mode) keep their places among the others.
   */
  function reorder(group, id, to) {
    const shown = [...body.querySelectorAll(`.erows[data-group="${CSS.escape(group)}"] > .erow[data-kid]`)].map((el) => el.getAttribute('data-kid'));
    const from = shown.indexOf(id);
    if (from < 0 || to === from || to === from + 1) return;
    // the row it lands before, or none (after the last row on screen)
    const before = to < shown.length ? shown[to] : null;
    const stored = (group === 'pinned' ? LY.pinned : LY.order[group]) || [];
    const present = group === 'pinned' ? [] : groupIds(group);
    const full = stored.concat(present.filter((x) => !stored.includes(x))).filter((x) => x !== id);
    let at;
    if (before) at = full.indexOf(before);
    else {
      const last = shown.filter((x) => x !== id).pop();
      at = last ? full.indexOf(last) + 1 : full.length;
    }
    full.splice(at < 0 ? full.length : at, 0, id);
    if (group === 'pinned') LY.pinned = full;
    else LY.order[group] = full;
    saveLayout();
    reTune();
  }
  /** The grip: drag the row up or down within its group (a line shows where it lands), or Alt+↑ ↓ from the keyboard. */
  function wireGrip(grip, rowEl, group, id) {
    grip.addEventListener('keydown', (ev) => {
      const d = { ArrowUp: -1, ArrowDown: 1 }[ev.key];
      if (!d || !(ev.altKey || ev.ctrlKey || ev.metaKey)) return;
      ev.preventDefault();
      ev.stopPropagation();
      const sibs = [...rowEl.parentElement.children].filter((el) => el.matches('.erow[data-kid]'));
      const i = sibs.indexOf(rowEl);
      if (i + d < 0 || i + d >= sibs.length) return;
      reorder(group, id, d > 0 ? i + 2 : i - 1);
    });
    grip.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      const sibs = [...rowEl.parentElement.children].filter((el) => el.matches('.erow[data-kid]'));
      let at = null;
      rowEl.classList.add('dragging');
      const mark = () => sibs.forEach((el, i) => {
        el.classList.toggle('drop-before', at === i && el !== rowEl);
        el.classList.toggle('drop-after', at === sibs.length && i === sibs.length - 1 && el !== rowEl);
      });
      const move = (m) => {
        // the gap the pointer is nearest to: before row i, or after the last
        at = sibs.length;
        for (let i = 0; i < sibs.length; i += 1) {
          const r = sibs[i].getBoundingClientRect();
          if (m.clientY < r.top + r.height / 2) {
            at = i;
            break;
          }
        }
        const i0 = sibs.indexOf(rowEl);
        if (at === i0 || at === i0 + 1) at = null;
        mark();
      };
      const up = () => {
        rowEl.classList.remove('dragging');
        const to = at;
        at = null;
        mark();
        if (to !== null && rowEl.isConnected) reorder(group, id, to);
        else if (E.pendingRefresh) refresh();
      };
      dragOn(grip, ev, move, up);
    });
  }
  /** Knob starts of an edit in progress (live changes before the commit), for one undo step per edit. */
  const knobStart = new Map();
  /** Several changes, one refresh of the paused game at the end (the kit batches them; older kits change one by one). */
  function batched(fn) {
    const e = ed();
    if (!e || typeof e.batch !== 'function') return fn();
    let out;
    const r = call(() => e.batch(() => {
      out = fn();
      return {};
    }));
    if (r && r.refreshError) refreshProblem(r);
    return out;
  }
  const refreshSeen = new Set();
  /** The game's refresh() threw while paused: say so once per message (it would repeat on every pointer move). */
  function refreshProblem(r) {
    if (!r || !r.refreshError || refreshSeen.has(r.refreshError)) return;
    refreshSeen.add(r.refreshError);
    host.toast.show({ text: 'The game could not show this while paused', sub: `${r.refreshError} (its refresh hook; the console has the details)`, icon: 'alert' });
  }
  function setKnob(id, value, commit, { flash = false } = {}) {
    if (saving) return false;
    const e = ed();
    const k = knobs().find((x) => x.id === id);
    if (!e || !k) return false;
    if (!knobStart.has(id)) knobStart.set(id, clone(k.value));
    const r = call(() => e.setKnob(id, value));
    if (!r) return false;
    if (!r.ok) {
      host.toast.show({ text: `${k.label}: not changed`, sub: r.error, icon: 'alert' });
      for (const one of rowsOf(id)) one.c.set(k.value);
      knobStart.delete(id);
      return false;
    }
    k.value = r.value;
    if (r.warning) host.toast.show({ text: `${k.label}: ${r.warning}`, icon: 'alert' });
    refreshProblem(r);
    for (const one of rowsOf(id)) {
      one.c.set(r.value);
      one.mark(isChanged(k));
      if (flash) one.flash();
    }
    if (commit) {
      const before = knobStart.get(id);
      knobStart.delete(id);
      if (!same(before, r.value)) pushUndo({ kind: 'knob', id, before, after: clone(r.value), what: k.label });
      // paused, and the game applies this one as it runs: say so where the eye is, and how to see it now
      if (r.whilePaused === false && host.paused()) status(E.edit ? `${k.label} shows when the game runs · Step (.) to see it now` : `${k.label} shows when the game runs`);
      counts();
    }
    return true;
  }
  function resetKnobs(ids) {
    batched(() => {
      for (const id of ids) {
        const k = knobs().find((x) => x.id === id);
        if (k) setKnob(id, k.base, true, { flash: true });
      }
    });
    if (E.changedOnly) {
      render();
      body.querySelector('.etoggle')?.focus();
    } else counts();
  }

  // ------------------------------------------------------------------------------------------ Scene
  let inspector = null;
  function renderScene() {
    const active = document.activeElement;
    const refocus = active && body.contains(active);
    const oldRow = active?.closest('.eitem,.einsp')?.getAttribute('data-id');
    const historyKey = active?.closest('.etoolbar') && active.getAttribute('data-fk');
    const d = E.d;
    const e = ed();
    const kids = [];
    // Keep whole-save targets above the variable-length inspector and object list. The fixed bar keeps all edits.
    if (d.saves.length) kids.push(h('section', { class: 'esec', 'aria-label': 'Save full data' }, d.saves.map((s) => h('div', { class: 'esave', title: s.hint || null },
      h('div', { class: 'esave-text' }, h('b', { text: `Full save · ${s.label}` }), h('div', { class: 'esinks' }, s.sinks.map(sinkChip))),
      h('button', { class: 'btn btn-sm', type: 'button', title: `Write all of ${s.label} to the listed destinations, even if unchanged`, on: { click: (ev) => applySave(s.id, ev.currentTarget) } }, 'Save now')))));
    inspector = null;
    if (E.sel && e) {
      const rec = call(() => e.entity(E.sel));
      if (rec) kids.push(renderInspector(rec));
    }
    if (d.entities && !d.view) kids.push(h('div', { class: 'callout c-warn', style: 'margin:10px 14px' }, ic('alert', 16), h('div', null, 'To select objects on stage, request defineEditor({ view }) in Agent Chat.')));
    if (d.entities) {
      const palette = d.types.filter((t) => t.palette);
      const redoBtn = h('button', { class: 'btn btn-ghost btn-icon btn-sm', type: 'button', title: `Redo (${modKey('Z', true)})`, 'aria-label': 'Redo', 'data-fk': 'e-redo', disabled: E.redo.length ? null : true, on: { click: () => redo() } }, h('span', { style: 'display:inline-block;transform:scaleX(-1)' }, ic('undo', 15)));
      const undoBtn = K.iconBtn('undo', `Undo (${modKey('Z')})`, () => undo(), 'e-undo');
      undoBtn.disabled = !E.undo.length;
      kids.push(h('div', { class: 'etoolbar' },
        h('span', { class: 'eyebrow', text: palette.length ? 'Add' : 'Scene' }),
        undoBtn, redoBtn));
      if (palette.length) kids.push(h('div', { class: 'eadd', role: 'group', 'aria-label': 'Add to the scene' }, palette.map((t) => h('button', { class: 'echip', type: 'button', 'data-type': t.type, 'aria-pressed': String(E.place === t.type), title: `${t.hint ? `${t.hint}\n` : ''}Click, then click the stage to place one (Shift: keep placing)`, on: { click: () => startPlace(E.place === t.type ? null : t.type) } }, swatch(t), t.label))));
    }
    sceneKey = '';
    sceneEls = null;
    let list = null;
    if (d.entities && e) {
      list = call(() => e.entities(), []) || [];
      sceneEls = { filter: h('div', { class: 'efilter', role: 'group', 'aria-label': 'Show' }), box: h('div', { class: 'elist' }) };
      sceneEls.box.addEventListener('keydown', sceneListKeys);
      kids.push(sceneEls.box);
    }
    fill(body, kids);
    if (list) {
      fillSceneList(list);
      sceneSelKey = selKeyOf(list);
    }
    // the inspector drawn before this one (another thing, the same thing again) is gone: so are its controls
    prune(null, body);
    if (refocus && document.activeElement === document.body) {
      const row = (id) => id && body.querySelector(`.eitem[data-id="${CSS.escape(id)}"]`);
      const history = historyKey && body.querySelector(`[data-fk="${CSS.escape(historyKey)}"]:not(:disabled)`);
      // A removed item must not leave Delete armed on a different object.
      (history || row(E.sel) || row(oldRow) || body.querySelector('.etoolbar button:enabled,.eitem,.echip'))?.focus();
    }
  }
  /** What the Scene list shows of the things, to see when the game added, removed or renamed some. */
  let sceneKey = '';
  const itemKey = (x) => [x.id, x.type, x.label, Boolean(x.locked)];
  const listKey = (list) => JSON.stringify(list.map(itemKey));
  /** The selected thing as the list had it when the Scene tab was drawn ('' when it was not in the list). */
  let sceneSelKey = '';
  const selKeyOf = (list) => {
    const x = E.sel ? list.find((y) => y.id === E.sel) : null;
    return x ? JSON.stringify(itemKey(x)) : '';
  };
  /** The Scene tab's list on screen: { filter: the type chips, box: the things }; null when it shows no list. */
  let sceneEls = null;
  /** Fill the type chips (with counts) and the list of things; the rest of the Scene tab stays as it is. */
  function fillSceneList(list) {
    const { filter, box } = sceneEls;
    sceneKey = listKey(list);
    // the thing or chip with the focus keeps it across the refill
    const focused = document.activeElement;
    const focusId = focused && box.contains(focused) ? focused.getAttribute('data-id') : null;
    const focusChip = focused && filter.contains(focused) ? focused.getAttribute('data-filter') : null;
    // type chips with counts filter the list
    const counts = new Map();
    for (const x of list) counts.set(x.type, (counts.get(x.type) || 0) + 1);
    if (E.typeFilter !== 'all' && !counts.has(E.typeFilter)) E.typeFilter = 'all';
    if (counts.size > 1) {
      const types = new Map(E.d.types.map((t) => [t.type, t]));
      const chip = (id, label, n, sw) => h('button', { type: 'button', 'data-filter': id, 'aria-pressed': String(E.typeFilter === id), title: id === 'all' ? 'Everything in the scene' : `Only ${label}`, on: { click: () => { E.typeFilter = id; fillSceneList(list); } } }, sw, label, h('span', { class: 'n', text: String(n) }));
      fill(filter, chip('all', 'All', list.length, null), [...counts].map(([type, n]) => chip(type, (types.get(type) || {}).label || type, n, swatch(types.get(type) || { type }, true))));
      if (!filter.isConnected) box.before(filter);
    } else filter.remove();
    renderSceneList(box, E.typeFilter === 'all' ? list : list.filter((x) => x.type === E.typeFilter));
    const again = focusId !== null ? [...box.querySelectorAll('.eitem')].find((el) => el.getAttribute('data-id') === focusId) : focusChip !== null ? [...filter.children].find((el) => el.getAttribute('data-filter') === focusChip) : null;
    if (again) again.focus({ preventScroll: true });
    else if (focused?.getAttribute('data-fk') === 'more-scene') box.querySelector('[data-fk=more-scene]')?.focus();
  }
  /**
   * Things the game spawns, destroys or renames while the Scene tab shows: the list and its counts follow. The
   * inspector is drawn again only when the selected thing is gone or changed what it is (type, label, lock).
   */
  function refreshSceneList() {
    if (!host.visible() || E.sub !== 'scene' || E.view || !E.d || !E.d.entities || !sceneEls || !sceneEls.box.isConnected) return;
    const e = ed();
    let list;
    try {
      list = e ? e.entities() : null;
    } catch {
      // renderScene() reports an entities() that throws
      return;
    }
    if (!Array.isArray(list) || listKey(list) === sceneKey) return;
    if (selKeyOf(list) !== sceneSelKey) renderScene();
    else fillSceneList(list);
  }
  let sceneLimit = 600;
  function renderSceneList(box, shown) {
    const types = new Map(E.d.types.map((t) => [t.type, t]));
    const byType = new Map();
    for (const x of shown.slice(0, sceneLimit)) {
      if (!byType.has(x.type)) byType.set(x.type, []);
      byType.get(x.type).push(x);
    }
    // one type on screen (or a type picked): no headings, the chips say it
    const heads = byType.size > 1;
    fill(box, [...byType].map(([type, items]) => [
      heads ? h('div', { class: 'elist-group' }, swatch(types.get(type) || { type }, true), h('span', { text: (types.get(type) || {}).label || type }), h('span', { text: String(items.length) })) : null,
      items.map((x) => h('button', {
        class: 'eitem' + (x.id === E.hover ? ' hov' : ''), type: 'button', 'data-id': x.id, 'aria-pressed': String(x.id === E.sel),
        on: {
          click: () => select(x.id, true),
          dblclick: () => { select(x.id, true); if (!E.edit && hasEntities()) setEdit(true); },
          mouseenter: () => { E.hover = x.id; paintOverlay(); },
          mouseleave: () => { if (E.hover === x.id) E.hover = null; paintOverlay(); },
        },
      }, swatch(types.get(x.type) || { type: x.type }, true), h('span', { class: 'grow', text: x.label }), x.locked ? ic('lock', 12) : null, x.label.includes(x.id) ? null : h('span', { class: 'faint', text: x.id }))),
    ]), shown.length > sceneLimit ? h('button', { type: 'button', class: 'btn btn-sm', 'data-fk': 'more-scene',
      text: `Show ${Math.min(600, shown.length - sceneLimit)} more · ${shown.length - sceneLimit} left`,
      on: { click: () => {
        const next = shown[sceneLimit].id;
        sceneLimit += 600;
        renderSceneList(box, shown);
        box.querySelector(`.eitem[data-id="${CSS.escape(next)}"]`)?.focus();
      } } }) : null, shown.length ? null : h('p', { class: 'eline', text: 'Nothing in the scene yet.' }));
  }
  /** The stage hovered something: the list mirrors it. */
  function mirrorHover() {
    for (const el of body.querySelectorAll('.eitem')) el.classList.toggle('hov', el.getAttribute('data-id') === E.hover);
  }
  function swatch(t, small = false) {
    return h('span', { class: 'eswatch' + (small ? ' sm' : ''), style: `background:${t.color || DEF_COLOR}`, text: small ? '' : t.icon || '' });
  }
  /** An object's type as describe() gave it (a stand-in for one the game no longer declares). */
  const typeFor = (rec) => (E.d ? E.d.types.find((x) => x.type === rec.type) : null) || { type: rec.type, label: rec.type, props: [], transform: { move: false, rotate: false, resize: false } };
  /** The same precise transforms in both places. The card shows only the active tool's fields. */
  function transformInputs(rec, t, card = false) {
    const tf = t.transform || {};
    const rows = [];
    const second = secondAxis();
    const xf = (key, label, cls, enabled, toWorld, fromWorld, title) => {
      const size = key === 'w' || key === 'h';
      const mode = size ? 'scale' : key === 'rotation' ? 'rotate' : 'move';
      const spec = { type: 'number', label: title, key, step: mode === 'move' ? tf.snap : mode === 'rotate' ? 1 : undefined, short: true };
      const send = (n, commit) => {
        const patch = { [key]: toWorld(n) };
        if (size && tf.resize === 'uniform') {
          const before = currentRec();
          const other = key === 'w' ? 'h' : 'w';
          if (before?.[key] > 0) patch[other] = before[other] * (n / before[key]);
        }
        entityOp(rec.id, patch, commit);
      };
      const cell = numField(spec, fromWorld(rec[key]), (n) => send(n, true), card ? 'om-number' : 'enum');
      cell.disabled = !enabled || !E.d.entities.set || rec.locked;
      if (card && cell.disabled) return null;
      const lab = h('b', { class: cls, text: label });
      if (!cell.disabled) scrub(lab, () => fromWorld(currentRec()?.[key] ?? 0), spec, { live: (n) => send(n, false), commit: (n) => send(n, true) });
      rows.push({ key, cell, fromWorld });
      return h('div', { class: 'evec-cell', 'data-axis-mode': mode, title: cell.disabled ? `${title}: this type does not allow it` : `${title}: type a value, or drag the letter` }, lab, cell);
    };
    const currentRec = () => (ed() ? call(() => ed().entity(rec.id)) : null);
    const id = (v) => v;
    // the transform on one row: X Y · W H · R
    const el = h('div', { class: card ? 'om-fields' : 'exform', 'data-tool': E.tool },
      xf('x', 'X', 'ax-x', Boolean(tf.move) && tf.move !== 'y', id, id, 'X'), xf('y', second, second === 'Z' ? 'ax-z' : 'ax-y', Boolean(tf.move) && tf.move !== 'x', id, id, second),
      xf('w', 'W', '', Boolean(tf.resize) && tf.resize !== 'y', id, id, 'Width'), xf('h', 'H', '', Boolean(tf.resize) && tf.resize !== 'x', id, id, 'Height'),
      xf('rotation', card ? '°' : 'R', '', Boolean(tf.rotate), rad, (r) => Math.round(deg(r) * 10) / 10, 'Rotation in degrees'));
    return { el, update(next) {
      for (const x of rows) if (document.activeElement !== x.cell) x.cell.value = fmt(x.fromWorld(next[x.key]), { step: 0.001 });
    } };
  }
  function renderInspector(rec) {
    const t = typeFor(rec);
    const xform = transformInputs(rec, t);
    const menu = menuRows(rec, t);
    // a type whose menu is a panel shows that panel in place of its props
    const props = menu.panel ? [] : (t.props || []).map((p) => {
      const r = row(p, rec.props[p.path], {
        live: (v) => entityOp(rec.id, { props: { [p.path]: v } }, false),
        commit: (v) => entityOp(rec.id, { props: { [p.path]: v } }, true),
      }, { changed: false, key: `insp:${rec.id}:${p.path}` });
      return { p, r };
    });
    const std = stdBlock(rec, t);
    inspector = {
      id: rec.id,
      std,
      update(r2) {
        xform.update(r2);
        for (const { p, r } of props) r.c.set(r2.props[p.path]);
      },
    };
    const items = itemsBlock(rec, t, menu, itemsLegalOf(rec.id));
    const sec = h('section', { class: 'einsp om-obj', 'aria-label': `${rec.label}, ${t.label}: actions and properties`, 'data-id': rec.id },
      h('div', { class: 'einsp-head' }, swatch(t), h('b', { class: 'om-name', text: rec.label }), h('span', { class: 'etype', text: t.label }), h('span', { class: 'grow' }),
        rec.locked ? h('span', { title: 'Locked: select only' }, ic('lock', 14)) : null,
        placeIbtn(),
        K.iconBtn('x', 'Deselect (Esc)', () => select(null), 'e-desel')),
      layerList(rec.id),
      items, items ? h('div', { class: 'om-rule' }) : null,
      capLine(rec, t),
      rec.error ? h('p', { class: 'eerr', text: rec.error }) : null,
      xform.el,
      menu.panel ? menuPanel(menu.panel) : props.length ? h('div', { class: 'om-vals' }, props.map((x) => x.r.el)) : null,
      h('div', { class: 'om-rule' }),
      std.el);
    sec.addEventListener('keydown', menuKeys);
    return sec;
  }
  /**
   * What the thing allows, on one line under the inspector's header: Move, Rotate, Scale (struck through when not),
   * each with its limits in short (X only, evenly, a size or turn range, bounds) and in full in its tooltip; Locked.
   */
  function capLine(rec, t) {
    const c = capsOf(rec, t);
    const tf = c.tf;
    const n = (v) => fmtN(v);
    const sizeShort = num(tf.minSize) && num(tf.maxSize) ? `${n(tf.minSize)}–${n(tf.maxSize)}` : num(tf.minSize) ? `≥ ${n(tf.minSize)}` : num(tf.maxSize) ? `≤ ${n(tf.maxSize)}` : null;
    const short = {
      move: [tf.move === 'x' ? 'X only' : tf.move === 'y' ? `${secondAxis()} only` : null, tf.bounds ? 'in bounds' : null],
      rotate: [tf.rotateRange ? `${n(tf.rotateRange[0])}°…${n(tf.rotateRange[1])}°` : null],
      scale: [tf.resize === 'uniform' ? 'evenly' : tf.resize === 'x' ? 'X only' : tf.resize === 'y' ? `${secondAxis()} only` : null, sizeShort],
    };
    const chip = (key, label) => {
      const cap = c[key];
      const sub = short[key].filter(Boolean).join(' · ');
      const action = cap.ok && E.edit ? transformAction(key) : null;
      return h(action ? 'button' : 'span', { class: 'ecap' + (cap.ok ? '' : ' no'), 'data-cap': key, title: cap.ok ? `${label}: ${cap.limits.length ? cap.limits.join(', ') : 'any way'}` : cap.why, ...action }, cap.ok ? label : CANT[key], cap.ok && sub ? h('span', { class: 'ecap-sub', text: sub }) : null);
    };
    return h('div', { class: 'ecaps', role: 'list', 'aria-label': 'What it allows' },
      c.locked ? h('span', { class: 'ecap lock', 'data-cap': 'locked', title: `${c.deny}: it can be selected, not changed` }, ic('lock', 11), 'Locked') : null,
      chip('move', 'Move'), chip('rotate', 'Rotate'), chip('scale', 'Scale'));
  }
  function refreshInspector() {
    const e = ed();
    if (!inspector || !e) return;
    const rec = call(() => e.entity(inspector.id));
    if (rec) inspector.update(rec);
  }
  function select(id, fromList = false) {
    stack = null;
    if (id !== E.sel) comparing?.cancel();
    const prev = E.sel;
    E.sel = id;
    if (E.menu && E.menu.id !== id) closeMenu();
    if ((E.sub !== 'scene' || E.view) && id) {
      E.sub = 'scene';
      E.view = null;
      render();
    } else if (E.sub === 'scene' && !E.view) renderScene();
    if (fromList) host.showTab('scene');
    if (E.edit) renderEditBar();
    paintOverlay();
    // a newly selected thing the current tool cannot handle: say so where the eye is (nothing would draw otherwise)
    if (E.edit && id && id !== prev) {
      const hint = toolHint(selCaps());
      if (hint) status(hint);
    }
  }

  // ------------------------------------------------------------------------------------------ entity operations
  const TF = ['x', 'y', 'w', 'h', 'rotation'];
  /** Remember an entity's record the first time the editor touches it: Changes compares it with now. */
  function touch(id, rec, type = null) {
    if (!E.ents.has(id)) E.ents.set(id, { base: rec ? clone(rec) : null, type: rec ? rec.type : type });
  }
  /** What an edit did, in words, for undo's pill: "Moved Brick 4". */
  function editWords(patch, label) {
    const keys = Object.keys(patch);
    const verb = keys.includes('rotation') && keys.length === 1 ? 'Turned' : keys.some((k) => k === 'w' || k === 'h') ? 'Resized' : keys.every((k) => k === 'x' || k === 'y') ? 'Moved' : 'Changed';
    return `${verb} ${label}`;
  }
  const entityStart = new Map();
  /** Change an entity (transform keys and props); with commit, one undo step from where the edit began. */
  function entityOp(id, patch, commit) {
    if (saving) return null;
    const e = ed();
    if (!e) return null;
    const before = call(() => e.entity(id));
    if (!before) return null;
    touch(id, before);
    if (!entityStart.has(id)) entityStart.set(id, before);
    const r = call(() => e.setEntity(id, patch));
    if (!r) return null;
    if (!r.ok) {
      host.toast.show({ text: 'Not changed', sub: r.error, icon: 'alert' });
      entityStart.delete(id);
      return null;
    }
    refreshProblem(r);
    if (inspector && inspector.id === id && r.entity) inspector.update(r.entity);
    // The inspector's focused field holds off polling. Mirror the game's actual value in the card during the edit.
    if (r.entity) updateCardProps(r.entity);
    if (commit) {
      const start = entityStart.get(id);
      entityStart.delete(id);
      const after = r.entity;
      if (start && after) recordEdit(id, start, after, patch);
      counts();
    }
    return r.entity;
  }
  function recordEdit(id, start, after, patch) {
    const b = pickFields(start, patch);
    const a = pickFields(after, patch);
    if (!same(a, b)) pushUndo({ kind: 'entity', id, before: b, after: a, what: editWords(patch.props ? { ...patch, props: 1 } : patch, after.label) });
  }
  // Only offer a live, bounded set of scalar properties. The kit also accepts text, paths, custom controls and
  // coerced values, but a proposed change must match what the player saw in the review.
  function proposalFields() {
    const out = {};
    const sel = E.edit && host.paused() && E.d?.entities?.set && selRec();
    if (!sel || sel.rec.locked || sel.rec.error) return out;
    const scalar = (v) => num(v) || typeof v === 'boolean' || (typeof v === 'string' && v.length <= 128);
    for (const p of sel.t.props || []) {
      const value = sel.rec.props[p.path];
      if (p.readOnly || p.whilePaused === false || !scalar(value) || !/^[\w.-]{1,128}$/.test(p.path) ||
        p.path.split('.').some((s) => ['__proto__', 'prototype', 'constructor'].includes(s))) continue;
      if (!['number', 'int', 'angle', 'boolean', 'color', 'select'].includes(p.type)) continue;
      if (p.type === 'select' && (!p.options?.length || p.options.length > 64 || p.options.some((o) => !scalar(o.value)))) continue;
      const field = { type: p.type, label: p.label, value };
      for (const key of ['min', 'max', 'step', 'unit', 'options']) if (p[key] !== undefined) field[key] = clone(p[key]);
      out[p.path] = field;
      if (Object.keys(out).length >= 40) break;
    }
    return out;
  }
  function fitsProposal(field, v) {
    if (field.type === 'boolean') return typeof v === 'boolean';
    if (field.type === 'color') return typeof v === 'string' && /^#[\da-f]{6}([\da-f]{2})?$/i.test(v);
    if (field.type === 'select') return field.options.some((o) => o.value === v);
    if (!num(v) || (field.type === 'int' && !Number.isInteger(v)) || v < field.min || v > field.max) return false;
    if (!(field.step > 0)) return true;
    const steps = (v - (field.min ?? 0)) / field.step;
    return Math.abs(steps - Math.round(steps)) < 1e-7;
  }
  let proposal = null;
  /** One proposed edit, one call to the game's setter, one undo entry. A stale selection never edits its successor. */
  function applyProposal(id, changes) {
    if (id !== E.sel || comparing || drag || press || saving || E.applying || entityStart.has(id) ||
      !changes || typeof changes !== 'object' || Array.isArray(changes)) return false;
    const rows = Object.entries(changes);
    const fields = proposalFields();
    if (!rows.length || rows.length > 8 || rows.some(([path, v]) => !Object.hasOwn(fields, path) || !fitsProposal(fields[path], v))) return false;
    const prev = E.undo.at(-1);
    const after = entityOp(id, { props: Object.fromEntries(rows) }, true);
    const step = E.undo.at(-1);
    refreshMenu();
    if (!after || step === prev || step?.kind !== 'entity' || step.id !== id) return false;
    proposal = { step, rev: ed()?.valueRev?.() };
    if (rows.every(([path, v]) => after.props[path] === (fields[path].type === 'color' ? String(v).toLowerCase() : v))) return true;
    // A game setter can reject part of a change or constrain it further. Never keep a partial preview silently.
    if (!undoProposal()) status('The game adjusted the preview. Check the object before keeping changes.');
    return false;
  }
  function undoProposal() {
    if (!proposal || comparing || drag || press || saving || E.applying || E.busy || entityStart.size || !host.paused()) return false;
    const { step, rev } = proposal;
    const e = ed();
    if (E.undo.at(-1) !== step || !E.ents.has(step.id) || !e || rev !== e.valueRev?.()) return false;
    const now = call(() => e.entity(step.id));
    if (!now || !same(pickFields(now, step.after), step.after)) return false;
    proposal = null;
    undo();
    const rec = call(() => e.entity(step.id));
    return Boolean(rec && same(pickFields(rec, step.before), step.before));
  }
  // A catalog entry may only switch a live choice the game has already made editable.
  function comparisonOf(rec) {
    if (!E.edit || !host.paused() || !rec || E.sel !== rec.id || rec.locked || !E.d?.entities.set) return null;
    const pair = host.workshop?.comparison(rec.id);
    if (!pair) return null;
    const { property, before, after } = pair;
    const field = typeFor(rec).props.find((p) => p.path === property);
    if (field?.type !== 'select' || field.readOnly || field.whilePaused === false) return null;
    const a = field.options?.find((o) => o.value === before);
    const b = field.options?.find((o) => o.value === after);
    return a && b && [before, after].includes(rec.props[property]) ? { ...pair, a: a.label, b: b.label } : null;
  }
  /** Repaint the current frame in place. Keep records the preview as a single edit without reapplying it. */
  function compareVersions(id) {
    if (comparing || drag || saving || E.applying || entityStart.has(id)) return;
    const e = ed();
    const current = () => e && ed() === e ? call(() => e.entity(id)) : null;
    const start = current();
    const pair = comparisonOf(start);
    if (!pair) return status('This comparison is no longer available');
    const { property, before, after } = pair;
    const initial = start.props[property];
    let shown = initial;
    const patch = (value) => ({ props: { [property]: value } });
    const valid = () => {
      const rec = current();
      return rec?.type === start.type && rec.props[property] === shown && same(comparisonOf(rec), pair);
    };
    const change = (value) => {
      const r = call(() => e.setEntity(id, patch(value)));
      if (r?.refreshError) refreshProblem(r);
      return r?.ok && !r.refreshError && r.entity?.props[property] === value;
    };
    function finish(keep) {
      if (comparing?.cancel !== cancel) return;
      const rec = current();
      const value = rec?.props[property];
      const changed = rec?.type === start.type && value !== initial && (value === before || value === after);
      const accept = keep && changed && valid();
      comparing = null;
      window.removeEventListener('pagehide', cancel);
      dialog.close();
      dialog.remove();
      if (accept) {
        touch(id, start);
        recordEdit(id, start, rec, patch(value));
        counts();
        status(`Version selected · ${modKey('Z')} to undo`);
      } else if (changed && value === shown && !change(initial)) {
        host.toast.show({ text: 'The game could not restore the previous version', icon: 'alert' });
      }
      refreshInspector();
      refreshMenu();
    }
    const cancel = () => finish(false);
    function preview(value) {
      if (!valid()) return cancel();
      if (value !== shown && !change(value)) {
        // A setter may have painted the new version before its refresh reported an error.
        if (current()?.props[property] === value) shown = value;
        cancel();
        return status('The game could not preview this version');
      }
      shown = value;
      a.setAttribute('aria-pressed', String(shown === before));
      b.setAttribute('aria-pressed', String(shown === after));
      keep.disabled = shown === initial;
      refreshInspector();
      (shown === before ? a : b).focus();
    }
    const choice = (key, label, value, title) => h('button', {
      type: 'button', title, 'aria-keyshortcuts': key, 'aria-label': label + ' · ' + title, on: { click: () => preview(value) },
    }, h('span', { class: 'kbd', text: key }), label);
    const a = choice('A', 'Before', before, pair.a);
    const b = choice('B', 'After', after, pair.b);
    const keep = h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: () => finish(true) } },
      initial === before ? 'Keep revision' : 'Use original');
    const dialog = h('dialog', { class: 'ecmp', 'aria-label': 'Compare ' + pair.name },
      h('b', { text: pair.name, title: start.label + ' · ' + pair.name }),
      h('div', { class: 'eseg', role: 'group', 'aria-label': 'Preview version' }, a, b),
      h('button', { type: 'button', class: 'btn btn-sm btn-ghost', on: { click: cancel } }, 'Cancel'), keep);
    dialog.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
      const key = ev.key.toLowerCase();
      if (key === 'a' || key === 'b') preview(key === 'a' ? before : after);
    });
    dialog.addEventListener('cancel', cancel);
    dialog.addEventListener('close', cancel);
    window.addEventListener('pagehide', cancel);
    comparing = { id, start, valid, cancel };
    (host.gbox.closest('.app') || document.body).append(dialog);
    dialog.showModal();
    preview(initial);
  }
  /** The keys of `patch` read from a record: { x, ..., props: { path } }. */
  function pickFields(rec, patch) {
    const out = {};
    for (const k of TF) if (patch[k] !== undefined) out[k] = rec[k];
    if (patch.props) out.props = Object.fromEntries(Object.keys(patch.props).map((p) => [p, clone(rec.props[p])]));
    return out;
  }
  const resolve = (id) => {
    let cur = id;
    for (let i = 0; i < 50 && E.alias.has(cur); i += 1) cur = E.alias.get(cur);
    return cur;
  };
  function createAt(type, world) {
    const e = ed();
    const r = e && call(() => e.create(type, world));
    if (!r) return;
    if (!r.ok) return host.toast.show({ text: 'Could not add it', sub: r.error, icon: 'alert' });
    touch(r.id, null, type);
    const label = r.entity ? r.entity.label : type;
    pushUndo({ kind: 'create', id: r.id, record: r.entity, what: `Added ${label}` });
    status(`Added ${label}`);
    select(r.id);
    counts();
  }
  function duplicateSel() {
    const e = ed();
    if (!E.sel || !e) return;
    const r = call(() => e.duplicate(E.sel));
    if (!r) return;
    if (!r.ok) return host.toast.show({ text: 'Could not duplicate it', sub: r.error, icon: 'alert' });
    if (r.warning) host.toast.show({ text: 'Duplicated, with a problem', sub: r.warning, icon: 'alert' });
    touch(r.id, null, r.entity ? r.entity.type : null);
    const label = r.entity ? r.entity.label : r.id;
    pushUndo({ kind: 'create', id: r.id, record: r.entity, what: `Duplicated as ${label}` });
    status(`Duplicated as ${label}`);
    select(r.id);
    counts();
  }
  function removeSel() {
    const e = ed();
    if (!E.sel || !e) return;
    const id = E.sel;
    const rec = call(() => e.entity(id));
    if (rec) touch(id, rec);
    const r = call(() => e.remove(id));
    if (!r) return;
    if (!r.ok) return host.toast.show({ text: 'Could not delete it', sub: r.error, icon: 'alert' });
    const label = rec ? rec.label : id;
    pushUndo({ kind: 'remove', id, record: r.record, what: `Deleted ${label}` });
    status(`Deleted ${label} · ${modKey('Z')} brings it back`);
    select(null);
    counts();
  }
  /** After a recreate the entity may have a new id: what the editor knew of the old one moves over. */
  function rekey(oldId, newId) {
    if (oldId === newId) return;
    E.alias.set(oldId, newId);
    if (E.ents.has(oldId)) {
      E.ents.set(newId, E.ents.get(oldId));
      E.ents.delete(oldId);
    }
    if (E.sel === oldId) E.sel = newId;
  }

  // ------------------------------------------------------------------------------------------ undo
  /** True while a game-drawn control commits a value (it may set one on every pointer move). */
  let streaming = false;
  function pushUndo(step) {
    const last = E.undo[E.undo.length - 1];
    const now = performance.now();
    // a game control that sets its value continuously makes one step, not hundreds (other edits are a step each)
    if (streaming && last && last.streamed && step.kind === 'knob' && last.kind === 'knob' && last.id === step.id && now - last.at < 600) {
      last.after = step.after;
      last.at = now;
      // back where it began: no step at all
      if (same(last.before, last.after)) E.undo.pop();
    } else E.undo.push({ ...step, at: now, streamed: streaming });
    if (E.undo.length > 300) E.undo.shift();
    E.redo = [];
  }
  /** Undo or redo one step. false: the step could not be done again (an item the game now refuses) and is dropped. */
  function applyStep(step, dir) {
    const e = ed();
    if (!e) return;
    const val = dir === 'undo' ? step.before : step.after;
    if (step.kind === 'knob') {
      setKnobQuiet(step.id, val);
      return;
    }
    const id = resolve(step.id);
    if (step.kind === 'item') return dir === 'undo' ? undoItem(step, id) : redoItem(step, id);
    if (step.kind === 'reset') {
      // the object's fields, and the runs the reset took out of the changes
      touch(id, call(() => e.entity(id)));
      if (Object.keys(val).length) call(() => e.setEntity(id, val));
      if (dir === 'undo') E.ran.push(...step.runs);
      else E.ran = E.ran.filter((r) => !step.runs.includes(r));
      return;
    }
    if (step.kind === 'entity') {
      // after Keep changes the entity is untracked: track it again, so undoing past that point is a change again
      touch(id, call(() => e.entity(id)));
      call(() => e.setEntity(id, val));
      return;
    }
    const make = (step.kind === 'create') === (dir === 'redo');
    if (make) {
      const tracked = E.ents.has(id);
      const r = call(() => e.recreate(step.record));
      if (r && r.ok) {
        if (r.warning) host.toast.show({ text: 'Brought back, with a problem', sub: r.warning, icon: 'alert' });
        rekey(id, r.id);
        // gone when the changes were last kept: it comes back as a new thing
        if (!tracked) touch(r.id, null, step.record ? step.record.type : null);
      }
    } else {
      const rec = call(() => e.entity(id));
      if (rec) {
        touch(id, rec);
        step.record = rec;
      }
      call(() => e.remove(id));
      if (E.sel === id) E.sel = null;
    }
  }
  function setKnobQuiet(id, v) {
    const e = ed();
    const k = knobs().find((x) => x.id === id);
    const r = e && call(() => e.setKnob(id, v));
    if (k && r && r.ok) {
      k.value = r.value;
      for (const one of rowsOf(id)) {
        one.c.set(r.value);
        one.mark(isChanged(k));
        one.flash();
      }
    }
  }
  /**
   * Undo an item's run: the object goes back to how it was before (made again when the item removed it), the objects
   * the item added go, and the run leaves the changes. What the item did elsewhere stays.
   */
  function undoItem(step, id) {
    const e = ed();
    const cur = call(() => e.entity(id));
    if (!cur) {
      const r = call(() => e.recreate(step.before));
      if (r && r.ok) rekey(id, r.id);
    } else {
      const patch = diffPatch(cur, step.before);
      if (Object.keys(patch).length) call(() => e.setEntity(id, patch));
    }
    for (const a of step.added) {
      const aid = resolve(a);
      if (call(() => e.entity(aid))) call(() => e.remove(aid));
      if (E.sel === aid) E.sel = null;
    }
    E.ran = E.ran.filter((r) => r !== step.run);
  }
  /** Redo an item's run: it runs again with what it was given; a run the game now refuses is said and dropped. */
  function redoItem(step, id) {
    const e = ed();
    let r;
    try {
      r = typeof e.runItem === 'function' ? e.runItem(id, step.item, step.params) : { ok: false, error: 'this build runs no items' };
    } catch (err) {
      r = { ok: false, error: String(err && err.message ? err.message : err) };
    }
    if (!r || !r.ok) {
      host.toast.show({ text: `${step.run.itemLabel}: refused`, sub: r ? r.error : '', icon: 'alert' });
      return false;
    }
    recordRun(id, step.run, r);
    step.before = r.before;
    step.added = r.added.map((a) => a.id);
    return true;
  }
  /** The fields of `to` (place, size, turn, props) that differ from `cur`, as a patch for setEntity. */
  function diffPatch(cur, to) {
    const patch = {};
    for (const k of TF) if (num(to[k]) && Math.abs((cur[k] ?? 0) - to[k]) > 1e-9) patch[k] = to[k];
    const props = {};
    for (const key of Object.keys(to.props || {})) if (!same(cur.props?.[key], to.props[key])) props[key] = clone(to.props[key]);
    if (Object.keys(props).length) patch.props = props;
    return patch;
  }
  function undo() {
    const step = E.undo.pop();
    if (!step) return status('Nothing to undo');
    applyStep(step, 'undo');
    E.redo.push(step);
    status(step.kind === 'item' ? `Undid ${step.run.itemLabel} on ${step.run.label} (the object itself)` : `Undo · ${step.what || 'last edit'}`);
    afterHistory(step);
  }
  function redo() {
    const step = E.redo.pop();
    if (!step) return status('Nothing to redo');
    if (applyStep(step, 'redo') === false) return afterHistory(step);
    E.undo.push(step);
    status(`Redo · ${step.what || 'last edit'}`);
    afterHistory(step);
  }
  function afterHistory(step) {
    if (step.kind !== 'knob') {
      if (E.sub === 'scene' && !E.view) renderScene();
      refreshMenu();
      paintOverlay();
    }
    counts();
  }

  // ------------------------------------------------------------------------------------------ changes
  /** What became of one entity the editor touched since its record was first kept: a create, remove or change; null when nothing. */
  function changeOf(id, info) {
    const e = ed();
    if (!e) return null;
    const cur = comparing?.id === id ? comparing.start : call(() => e.entity(id));
    const base = info.base;
    if (!base && !cur) return null;
    const type = (cur || base).type;
    if (!base) return { op: 'create', id, type, label: cur.label, record: cur };
    // named as it was when the editor first touched it (an undone delete gives it a new id)
    if (!cur) return { op: 'remove', id: base.id, type, label: base.label, record: base };
    const fields = {};
    for (const k of TF) if (Math.abs((cur[k] ?? 0) - (base[k] ?? 0)) > 1e-9) fields[k] = [base[k], cur[k]];
    for (const p of Object.keys(cur.props || {})) if (!same(cur.props[p], base.props?.[p])) fields[`props.${p}`] = [base.props?.[p], cur.props[p]];
    return Object.keys(fields).length ? { op: 'change', id, type, label: cur.label, fields, record: cur } : null;
  }
  function entityChanges() {
    if (!ed()) return [];
    return [...E.ents].map(([id, info]) => changeOf(id, info)).filter(Boolean);
  }
  const knobChanges = () => knobs().filter(isChanged);
  /** Changes that are not kept: knobs, entities, and each run of an object's item. */
  function changeCount() {
    return knobChanges().length + entityChanges().length + E.ran.length;
  }
  /** What would be lost on leaving this build and where Keep changes will send it. */
  function exitPlan() {
    const kc = E.d ? knobChanges() : [];
    const ec = E.d ? entityChanges() : [];
    const count = kc.length + ec.length + E.ran.length;
    const files = new Set();
    let agent = Boolean(E.ran.length);
    let game = false, copy = false;
    const sinks = kc.map((k) => k.sinks);
    for (const c of ec) sinks.push(E.d.types.find((t) => t.type === c.type)?.sinks || E.d.sinks || [{ to: 'agent' }]);
    for (const list of sinks) {
      for (const s of list) {
        if (s.to === 'file') files.add(s.path);
        if (s.to === 'agent' || s.to === 'file') agent = true;
        if (s.to === 'event') game = true;
        if (s.to === 'copy') copy = true;
      }
    }
    const targets = [
      files.size ? 'save to ' + (files.size === 1 ? [...files][0] : files.size + ' project files') : null,
      agent ? 'send a note to your agent' : null,
      game ? 'apply in the game' : null,
      copy ? 'copy to the clipboard' : null,
    ].filter(Boolean);
    const words = new Intl.ListFormat('en').format(targets);
    const player = sinks.findIndex((list) => !windowSinks(list).length);
    const review = player < 0 ? '' : player < kc.length ? 'tune' : 'scene';
    const first = kc[0] || ec[0];
    const label = count === 1 && first ? first.label : '';
    const detail = review ? 'Only the game can save some changes. Review them before ending.' :
      (label ? label + ' — ' : '') + words.slice(0, 1).toUpperCase() + words.slice(1) + '.';
    const stamp = JSON.stringify([kc.map((k) => [k.id, k.value]), ec, E.ran, sinks]);
    const uncertain = Boolean(count && E.unconfirmed && E.unconfirmed.stamp === stamp);
    return { count, stamp, detail, review, uncertain, error: E.landed?.error, busy: Boolean(saving || E.applying || E.busy || entityStart.size) };
  }
  function counts() {
    if (E.sub === 'tune' && !E.view) for (const sync of tuneBadges) sync();
    const only = body.querySelector('.etune-head .etoggle');
    if (only instanceof HTMLButtonElement) {
      const count = tuneKnobs().filter(isChanged).length;
      only.disabled = !count && !E.changedOnly;
      if (Number(only.querySelector('.ecount')?.textContent || 0) !== count) {
        fill(only, 'Changed', count ? h('span', { class: 'ecount', text: String(count) }) : null);
      }
    }
    // Property edits and comparisons preserve the inspector, so these buttons cannot wait for a redraw.
    const back = body.querySelector('[data-fk=e-undo]');
    const next = body.querySelector('[data-fk=e-redo]');
    if (back instanceof HTMLButtonElement) back.disabled = !E.undo.length;
    if (next instanceof HTMLButtonElement) next.disabled = !E.redo.length;
    // something changed again: what was kept before is no longer the news
    if (E.kept && E.d && changeCount()) {
      E.kept = null;
      if (E.view === 'kept') {
        E.view = null;
        render();
        return;
      }
    }
    host.onTabs();
    renderBar();
  }
  /**
   * The changes bar, under every Tweaks tab while something is not kept: how many changes, Undo all and Keep changes
   * (the filled button, unless the window says another one is: host.canFill). After Keep changes it says what was
   * kept and where, with What changed, until the next change.
   */
  function renderBar() {
    const n = E.d ? changeCount() : 0;
    if (!n && !E.applying) {
      E.local = null;
      E.unconfirmed = null;
    }
    if (!n && !E.applying && !E.kept) {
      bar.hidden = true;
      return;
    }
    const wasHidden = bar.hidden;
    bar.hidden = false;
    if (wasHidden) {
      requestAnimationFrame(revealControl);
      // the entrance runs each time the bar appears
      bar.style.animation = 'none';
      void bar.offsetWidth;
      bar.style.animation = '';
    }
    bar.className = 'ebar' + (E.kept && !n ? (E.kept.ok ? ' done' : ' fail') : '');
    const line = (lead, ...kids) => h('p', { class: 'ebar-line' }, lead, h('span', { class: 'ebar-text' }, kids));
    if (E.applying) {
      fill(bar, line(h('span', { class: 'spin' }), 'Keeping your changes…'));
      return;
    }
    if (!n && E.kept) {
      const reading = E.view === 'kept';
      const any = E.kept.changes.kc.length + E.kept.changes.ec.length + E.kept.changes.runs.length > 0;
      fill(bar, line(h('span', { class: 'ebar-dot' }), E.kept.text),
        any ? h('div', { class: 'ebar-acts' }, h('button', { class: 'linkbtn', type: 'button', 'data-fk': 'kept-what', 'aria-expanded': String(reading), on: { click: toggleKept } }, ic(reading ? 'x' : 'history', 13), reading ? 'Close changes' : 'What changed')) : null);
      return;
    }
    const fillIt = !host.canFill || host.canFill();
    fill(bar,
      line(h('span', { class: 'ebar-dot' }), `${n} ${plural(n, 'change')} ${n === 1 ? 'is' : 'are'} not kept`, h('span', { text: ' · live in the game only' })),
      h('div', { class: 'ebar-acts' },
        h('button', { class: 'btn btn-sm', type: 'button', 'data-fk': 'undo-all', title: 'Put everything back as it was when the build loaded, or when you last kept it', on: { click: undoAll } }, ic('undo', 14), 'Undo all'),
        h('span', { class: 'grow' }),
        h('button', { class: 'btn btn-sm' + (fillIt ? ' btn-primary' : ''), type: 'button', 'data-fk': 'keep', title: "Write the changes to the game's files and tell your agent", on: { click: () => applyAll() } }, ic('check', 14), 'Keep changes')));
  }
  /** Undo all: every edit of the stage back out of its history, then every knob that still differs back to its base. */
  function undoAll() {
    batched(() => {
      for (let i = 0; i < 2000 && E.undo.length && changeCount(); i += 1) {
        const step = E.undo.pop();
        applyStep(step, 'undo');
        E.redo.push(step);
      }
      for (const k of knobChanges()) setKnob(k.id, k.base, true, { flash: true });
    });
    // a run whose undo step is gone (the history holds 300) leaves the changes with the rest
    E.ran = [];
    status('Everything is back as it was');
    render();
    paintOverlay();
  }
  /** Where the changes went, as the bar says it: `Kept. 1 change written to src/tuning.json. Your agent has it as a note.` */
  function keptText({ ok, n, files, note, game, copied }) {
    if (!ok && !files.length && !note && !game.length && !copied) return 'Nothing was kept. Your changes are still here.';
    const what = `${n} ${plural(n, 'change')}`;
    const where = files.length === 1 ? files[0] : files.length ? `${files.length} files` : null;
    const parts = [];
    if (where) parts.push(`${what} written to ${where}.`);
    if (note) parts.push(where ? `Your agent has ${n === 1 ? 'it' : 'them'} as a note.` : `Your agent has ${what} as a note.`);
    if (game.length) parts.push(where || note ? 'The game took them too.' : `The game took ${what}.`);
    if (copied) parts.push(where || note || game.length ? 'Copied as well.' : `${what} copied.`);
    return `${ok ? 'Kept.' : 'Not everything was kept.'} ${parts.join(' ')}`.trim();
  }
  const SINK_WORD = { file: 'file', agent: 'your agent', event: 'the game', copy: 'clipboard', player: 'player storage' };
  const SINK_ICON = { file: 'file', agent: 'chat', event: 'game', copy: 'frames', player: 'cube' };
  const SINK_TIP = { file: 'Written into this project file', copy: 'Copied as JSON', player: 'The player\'s own storage: the shipped game saves it there, the window does not write it' };
  function sinkChip(s) {
    const text = s.to === 'file' ? s.path : s.to === 'event' ? `game: ${s.name}` : SINK_WORD[s.to];
    const tip = s.to === 'agent' ? (s.note ? `A note to your agent: ${s.note}` : 'A note to your agent') : s.to === 'event' ? `The game's own handler "${s.name}"` : SINK_TIP[s.to];
    return h('span', { class: 'esink', title: tip }, ic(SINK_ICON[s.to] || 'send', 11), text);
  }
  /** The sinks the window runs on Keep changes (player storage is the shipped game's, not the window's). */
  const windowSinks = (sinks) => sinks.filter((s) => s.to !== 'player');
  const short = (v) => {
    const s = typeof v === 'string' ? v : JSON.stringify(v);
    return s && s.length > 28 ? `${s.slice(0, 27)}…` : String(s);
  };
  /** Return to the same position in the originating tab, even when the receipt was shorter. */
  let keptScroll = 0;
  function toggleKept() {
    const scroller = pane.closest('.ipane');
    const closing = E.view === 'kept';
    if (!closing) keptScroll = scroller?.scrollTop || 0;
    E.view = closing ? null : 'kept';
    render();
    if (scroller) scroller.scrollTop = closing ? keptScroll : 0;
    bar.querySelector('[data-fk="kept-what"]')?.focus({ preventScroll: true });
  }
  function keptValue(k, v) {
    const color = k.type === 'color' && typeof v === 'string' && /^#[\da-f]{6}([\da-f]{2})?$/i.test(v);
    return h('span', { class: 'echg-value' },
      color ? h('span', { class: 'echg-color', 'aria-hidden': 'true', style: 'background-color:' + v }) : null,
      short(v), k.unit ? ' ' + k.unit : null);
  }
  /** What the last Keep changes kept, per destination: read only (the bar's "What changed"). */
  function renderKept() {
    const { kc, ec, runs } = E.kept.changes;
    const types = new Map(E.d.types.map((t) => [t.type, t]));
    const groups = [];
    if (kc.length) {
      groups.push(h('div', { class: 'echg-dest' },
        h('div', { class: 'echg-head' }, ic('wand', 14), h('span', { class: 'grow', text: `${kc.length} ${plural(kc.length, 'knob')}` })),
        kc.map((k) => h('div', { class: 'echg-line echg-knob', title: k.source ? `Defined at ${k.source}` : null }, h('b', { text: k.label }), keptValue(k, k.base), '→', keptValue(k, k.value))),
        h('div', { class: 'esinks', style: 'margin-top:6px' }, uniqSinks(kc.flatMap((k) => k.sinks)).map(sinkChip))));
    }
    // per type: the items that ran, then what changed
    const byType = new Map();
    for (const c of [...runs.map((r) => ({ op: 'ran', type: r.type, label: r.itemLabel, on: r.label })), ...ec]) {
      if (!byType.has(c.type)) byType.set(c.type, []);
      byType.get(c.type).push(c);
    }
    const OP = { create: ['add', 'Add'], remove: ['del', 'Del'], change: ['', 'Edit'], ran: ['', 'Ran'] };
    for (const [type, list] of byType) {
      const t = types.get(type) || { type, label: type, sinks: E.d.sinks };
      groups.push(h('div', { class: 'echg-dest' },
        h('div', { class: 'echg-head' }, swatch(t, true), h('span', { class: 'grow', text: `${t.label} · ${list.length} ${plural(list.length, 'change')}` })),
        list.slice(0, 40).map((c) => h('div', { class: 'echg-line' }, h('span', { class: `op ${OP[c.op][0]}`, text: OP[c.op][1] }), h('b', { text: c.label }), c.op === 'change' ? h('span', { class: 'grow', title: fieldText(c.fields, 99), text: fieldText(c.fields, 2) }) : c.op === 'ran' ? h('span', { class: 'grow', text: `on ${c.on}` }) : null)),
        list.length > 40 ? h('div', { class: 'echg-line', text: `and ${list.length - 40} more` }) : null,
        h('div', { class: 'esinks', style: 'margin-top:6px' }, (t.sinks || []).map(sinkChip))));
    }
    fill(body, h('div', { class: 'echg' }, h('div', { class: 'echg-title' }, h('span', { class: 'grow', text: 'What changed' })), groups));
  }
  /** "x 0 → 1 · y 0 → 0.5": what changed, the first `max` fields, then how many more. */
  function fieldText(fields, max) {
    const all = Object.entries(fields);
    const shown = all.slice(0, max).map(([f, [a, b]]) => `${f === 'y' ? secondAxis() : f === 'x' ? 'X' : f.replace('props.', '')} ${typeof a === 'number' ? fmtN(a) : short(a)} → ${typeof b === 'number' ? fmtN(b) : short(b)}`);
    return all.length > max ? `${shown.join(' · ')} · +${all.length - max}` : shown.join(' · ');
  }
  function uniqSinks(list) {
    const seen = new Set();
    return list.filter((s) => {
      const k = JSON.stringify(s);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  /**
   * A file to write in this Keep changes. Knob values and type entities merge into their file by key ({ [set]: values },
   * { [type]: [records] }), so several of them may share a path; a save target's data replaces its file, so it may
   * share a path with nothing else.
   */
  function addFile(plan, entry) {
    const cur = plan.files.get(entry.path);
    if (!cur) {
      plan.files.set(entry.path, { ...entry, owners: [entry.owner] });
      return;
    }
    if (cur.merge && entry.merge) {
      Object.assign(cur.data, entry.data);
      cur.owners.push(entry.owner);
      cur.what = cur.what === entry.what ? cur.what : `${cur.what}, ${entry.what}`;
      return;
    }
    if (!cur.merge && !entry.merge && cur.saveId && cur.saveId === entry.saveId) return;
    plan.conflicts.add(entry.path);
  }
  // A file-backed change only goes to the agent when the files it depends on have been written.
  const report = (change, sinks) => ({ ...change,
    requires: sinks.filter((s) => s.to === 'file').map((s) => s.path),
    notes: sinks.filter((s) => s.to === 'agent' && s.note).map((s) => s.note),
  });
  const newPlan = () => ({ files: new Map(), conflicts: new Set(), agent: [], events: new Map(), copy: {} });

  /**
   * Keep changes: every change goes to each of its sinks, in one step. Files and the agent's note go to the server in
   * one request; game handlers and the clipboard run here. Knobs and entity types whose every sink landed are committed
   * (they are no longer changes). A change none of whose sinks the window runs (player storage only), or whose save
   * could not be read, stays a change. The bar then says what was kept and where. Returns whether everything landed.
   */
  async function applyAll() {
    if (saving || E.applying) return false;
    const e = ed();
    if (!e) return false;
    E.applying = true;
    E.view = null;
    // what is about to be kept, for "What changed" afterwards
    const before = {
      kc: knobChanges().map((k) => ({ id: k.id, label: k.label, type: k.type, unit: k.unit, base: clone(k.base), value: clone(k.value), source: k.source, sinks: k.sinks })),
      ec: entityChanges().map((c) => ({ op: c.op, id: c.id, type: c.type, label: c.label, ...(c.fields ? { fields: clone(c.fields) } : {}) })),
      runs: [...E.ran],
    };
    E.landed = null;
    renderBar();
    let ok = false;
    try {
      setSaving(true);
      ok = await applyChanges(e);
    } finally {
      setSaving(false);
      E.applying = false;
      // the game's declarations again: what landed is no longer a change
      refresh(true);
    }
    // only what landed counts as kept; while something is still a change, the bar goes on saying so
    const left = { kc: new Set(knobChanges().map((k) => k.id)), ec: new Set(entityChanges().map((c) => `${c.type}:${c.id}`)) };
    const changes = { kc: before.kc.filter((k) => !left.kc.has(k.id)), ec: before.ec.filter((c) => !left.ec.has(`${c.type}:${c.id}`)), runs: before.runs.filter((r) => !E.ran.includes(r)) };
    E.kept = changeCount() ? null : { ok, changes, text: keptText({ ok, n: changes.kc.length + changes.ec.length + changes.runs.length, ...(E.landed || { files: [], note: null, game: [], copied: false }) }) };
    renderBar();
    return ok && !changeCount();
  }
  async function applyChanges(e) {
    if (E.unconfirmed && E.unconfirmed.stamp !== exitPlan().stamp) E.unconfirmed = null;
    const plan = newPlan();
    const owners = [];
    // what did not land before anything ran: a save that could not be read, changes only player storage takes
    const notLanded = new Set();
    const playerOnly = [];
    const kc = knobChanges();
    for (const k of kc) {
      if (!windowSinks(k.sinks).length) {
        playerOnly.push(k.label);
        continue;
      }
      const change = { kind: 'knob', id: k.id, label: k.label, from: k.base, to: k.value, default: k.default, ...(k.source ? { source: k.source } : {}) };
      for (const s of k.sinks) {
        if (s.to === 'file') addFile(plan, { path: s.path, merge: true, what: 'knob values', data: call(() => e.fileValues(s.path), {}) || {}, owner: k.id });
        else if (s.to === 'agent') {
          plan.agent.push(report(change, k.sinks));
        } else if (s.to === 'event') {
          const p = plan.events.get(s.name) || { kind: 'changes', knobs: [], saves: [], entities: [] };
          p.knobs.push({ id: k.id, from: k.base, to: k.value });
          plan.events.set(s.name, p);
        } else if (s.to === 'copy') plan.copy[k.id] = k.value;
      }
      owners.push({ kind: 'knob', id: k.id, sinks: k.sinks });
    }
    const ec = entityChanges();
    const types = new Map(E.d.types.map((t) => [t.type, t]));
    const byType = new Map();
    for (const c of ec) {
      if (!byType.has(c.type)) byType.set(c.type, []);
      byType.get(c.type).push(c);
    }
    // a type whose objects only had items run (nothing differs now) still has something to tell
    for (const r of E.ran) if (!byType.has(r.type)) byType.set(r.type, []);
    const ranTypes = new Set();
    for (const [type, list] of byType) {
      const t = types.get(type) || { type, label: type, sinks: E.d.sinks };
      const sinks = t.sinks || [{ to: 'agent' }];
      const windowTakes = windowSinks(sinks).length > 0;
      if (!windowTakes && list.length) playerOnly.push(t.label);
      const changes = list.map((c) => ({ kind: 'entity', op: c.op, id: c.id, type, typeLabel: t.label, label: c.label, ...(c.fields ? { fields: c.fields } : {}), ...(c.op !== 'remove' ? { record: c.record } : { was: c.record }), ...(t.save ? { save: t.save } : {}) }));
      // the runs go to the agent whatever the type's sinks are: each object's runs, then (for a type that tells the
      // agent its changes) that object's own change
      const runs = E.ran.filter((r) => r.type === type);
      const told = sinks.some((x) => x.to === 'agent');
      const lead = [];
      const sent = new Set();
      const seen = new Set();
      for (const r of runs) {
        const oid = resolve(r.id);
        if (seen.has(oid)) continue;
        seen.add(oid);
        for (const one of runs) if (resolve(one.id) === oid) lead.push({ kind: 'item', id: one.id, type, typeLabel: one.typeLabel, label: one.label, item: one.item, itemLabel: one.itemLabel, params: one.params });
        const own = changes.find((c) => c.id === oid || c.id === r.id);
        if (own && told && !sent.has(own)) {
          lead.push(report(own, sinks));
          sent.add(own);
        }
      }
      // a type with nothing but runs writes no file: its objects are as the files have them
      if (!list.length) {
        plan.agent.push(...lead);
        ranTypes.add(type);
        owners.push({ kind: 'type', type, sinks: [] });
        continue;
      }
      // a type only the player's storage takes: its runs still reach the agent, its changes stay changes
      if (!windowTakes) {
        if (lead.length) {
          plan.agent.push(...lead);
          ranTypes.add(type);
        }
        continue;
      }
      let data;
      let saveLabel = null;
      if (t.save) {
        const sd = call(() => e.saveData(t.save));
        if (!sd || !sd.ok) {
          host.toast.show({ text: `Could not read the save "${t.save}"`, sub: sd ? sd.error : '', icon: 'alert' });
          notLanded.add(`save:${t.save}`);
          continue;
        }
        data = sd.data;
        saveLabel = (E.d.saves.find((s) => s.id === t.save) || {}).label || t.save;
      } else data = { [type]: (call(() => e.entities(), []) || []).filter((x) => x.type === type).map((x) => call(() => e.entity(x.id))) };
      if (lead.length) {
        plan.agent.push(...lead);
        ranTypes.add(type);
      }
      for (const s of sinks) {
        if (s.to === 'file') addFile(plan, t.save ? { path: s.path, merge: false, saveId: t.save, what: `save "${saveLabel}"`, data, owner: type } : { path: s.path, merge: true, what: `${t.label} entities`, data, owner: type });
        else if (s.to === 'agent') {
          plan.agent.push(...changes.filter((c) => !sent.has(c)).map((c) => report(c, sinks)));
        } else if (s.to === 'event') {
          const p = plan.events.get(s.name) || { kind: 'changes', knobs: [], saves: [], entities: [] };
          p.entities.push(...changes);
          if (t.save) p.saves.push({ id: t.save, data });
          plan.events.set(s.name, p);
        } else if (s.to === 'copy') plan.copy[t.save || type] = data;
      }
      owners.push({ kind: 'type', type, sinks });
    }
    if (playerOnly.length) {
      notLanded.add('player');
      host.toast.show({ text: `Not kept: ${playerOnly.slice(0, 3).join(', ')}${playerOnly.length > 3 ? ` and ${playerOnly.length - 3} more` : ''}`, sub: 'Only the shipped game can write player storage. Use Agent Chat to request a file or agent destination.', icon: 'alert', timeout: 9000 });
    }
    const rc = E.ran.filter((r) => ranTypes.has(r.type)).length;
    const failed = await runPlan(plan, [kc.length ? `${kc.length} ${plural(kc.length, 'knob')}` : null, ec.length ? `${ec.length} scene ${plural(ec.length, 'change')}` : null, rc ? `${rc} ${plural(rc, 'item')} run` : null].filter(Boolean).join(', '), notLanded);
    // Leave the entire batch pending for an exact retry, including changes with only a game handler.
    if (E.unconfirmed) return false;
    const ok = (sinks) => windowSinks(sinks).every((s) => !failed.has(sinkKey(s)));
    const committed = owners.filter((o) => o.kind === 'knob' && ok(o.sinks)).map((o) => o.id);
    if (committed.length) call(() => e.markCommitted(committed));
    // the scene's new baseline: what landed is no longer a change
    const doneTypes = new Set(owners.filter((o) => o.kind === 'type' && ok(o.sinks)).map((o) => o.type));
    for (const [id, info] of [...E.ents]) if (doneTypes.has(info.type)) E.ents.delete(id);
    // Item runs are delivered independently of a file write for the same object.
    if (!failed.has('agent')) E.ran = E.ran.filter((r) => !ranTypes.has(r.type));
    return failed.size === 0;
  }
  const sinkKey = (s) => (s.to === 'file' ? `file:${s.path}` : s.to === 'event' ? `event:${s.name}` : s.to);
  /**
   * Run one plan; returns the keys of the sinks that failed (with `failed`: what had already failed), and leaves where
   * things landed in E.landed: { files, note, game, copied }.
   */
  async function runPlan(plan, summary, failed = new Set()) {
    const landed = { files: [], note: null, game: [], copied: false };
    E.landed = landed;
    const e = ed();
    for (const path of plan.conflicts) {
      failed.add(`file:${path}`);
      plan.files.delete(path);
      host.toast.show({ text: `Two things write ${path}`, sub: 'Each save replaces the whole file. Request separate paths in Agent Chat.', icon: 'alert', timeout: 10000 });
    }
    // A lost reply or failed file can leave an already handled change in the next Keep.
    // Remember only matching local actions for this pending batch. Save now is a separate action.
    const local = E.applying ? (E.local ??= new Map()) : new Map();
    for (const [name, payload] of plan.events) {
      const signature = JSON.stringify(payload);
      if (local.get('event:' + name) === signature) {
        landed.game.push(name);
        continue;
      }
      const r = e ? call(() => e.handle(name, payload)) : null;
      if (!r || !r.ok) {
        failed.add(`event:${name}`);
        landed.error ||= `The game couldn’t apply “${name}”. Try again.`;
        host.toast.show({ text: `The game's handler "${name}" failed`, sub: r ? r.error : '', icon: 'alert' });
      } else {
        local.set('event:' + name, signature);
        landed.game.push(name);
      }
    }
    if (Object.keys(plan.copy).length) {
      const text = JSON.stringify(Object.keys(plan.copy).length === 1 ? Object.values(plan.copy)[0] : plan.copy, null, 2);
      if (local.get('copy') === text || await copyText(text)) {
        local.set('copy', text);
        landed.copied = true;
      } else {
        failed.add('copy');
        landed.error ||= 'Couldn’t copy to the clipboard. Check clipboard access and retry.';
      }
    }
    // Avoid sending an instruction twice when the same change also needs a local action.
    if (landed.error || plan.conflicts.size) {
      for (const path of plan.files.keys()) failed.add('file:' + path);
      if (plan.agent.length) failed.add('agent');
      return failed;
    }
    if (plan.files.size || plan.agent.length) {
      const payload = { summary, files: [...plan.files.values()].map(({ owners, owner, saveId, ...f }) => f), changes: plan.agent, agent: plan.agent.length > 0 };
      const body = new URLSearchParams();
      body.set('token', host.token);
      body.set('action', 'editor');
      // Only an unchanged retry of an unconfirmed save may return its earlier receipt.
      const text = JSON.stringify(payload);
      const request = E.unconfirmed?.text === text ? E.unconfirmed.request : crypto.randomUUID();
      body.set('payload', text);
      body.set('request', request);
      const stamp = exitPlan().stamp;
      const r = await host.post(body, AbortSignal.timeout(30_000));
      E.unconfirmed = r.uncertain ? { text, request, stamp } : null;
      if (!r.ok) {
        for (const f of plan.files.keys()) failed.add(`file:${f}`);
        if (plan.agent.length) failed.add('agent');
        landed.error = r.error;
        host.toast.show({ text: 'PixelRiver could not save your changes', sub: r.error, icon: 'alert' });
      } else {
        const written = (r.json.files || []).filter((f) => f.ok);
        for (const f of r.json.files || []) {
          if (f.ok) continue;
          landed.error ||= f.path + ' — ' + f.error + '.';
          failed.add(`file:${f.path}`);
          host.toast.show({ text: `Not written: ${f.path}`, sub: f.error, icon: 'alert', timeout: 9000 });
        }
        landed.files = written.map((f) => f.path);
        if (r.json.note) {
          landed.note = r.json.note.n;
          host.addNote(r.json.note);
        }
      }
    }
    return failed;
  }
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const t = h('textarea', { style: 'position:fixed;left:-9999px;top:0' });
      t.value = text;
      document.body.append(t);
      t.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      t.remove();
      return ok;
    }
  }
  /** A button that did its job shows a check for a moment (feedback where the eye is, not a toast). */
  const doneOf = new WeakMap();
  function done(btn) {
    if (!btn) return;
    // pressed again while it shows the check: the button keeps its own content to go back to
    const was = doneOf.get(btn);
    const kids = was ? was.kids : [...btn.childNodes];
    if (was) clearTimeout(was.timer);
    else {
      btn.classList.add('done');
      fill(btn, ic('check', 14), btn.textContent);
    }
    const timer = setTimeout(() => {
      doneOf.delete(btn);
      btn.classList.remove('done');
      fill(btn, ...kids);
    }, 900);
    doneOf.set(btn, { kids, timer });
  }
  /** "Save now": a save target's whole data to its sinks, changed or not. */
  async function applySave(id, btn = null) {
    if (saving) return false;
    try {
      setSaving(true);
      return await writeSave(id, btn);
    } finally {
      setSaving(false);
      if (btn?.isConnected && document.activeElement === document.body) btn.focus({ preventScroll: true });
    }
  }
  async function writeSave(id, btn) {
    const e = ed();
    const sd = e && call(() => e.saveData(id));
    if (!sd || !sd.ok) {
      host.toast.show({ text: 'Could not read it', sub: sd ? sd.error : '', icon: 'alert' });
      return false;
    }
    const label = (E.d.saves.find((s) => s.id === id) || {}).label || id;
    if (!windowSinks(sd.sinks).length) {
      host.toast.show({ text: `${label}: not saved here`, sub: 'It goes to the player\'s storage only, which the shipped game writes, not the window.', icon: 'alert' });
      return false;
    }
    const plan = newPlan();
    for (const s of sd.sinks) {
      if (s.to === 'file') addFile(plan, { path: s.path, merge: false, saveId: id, what: `save "${label}"`, data: sd.data, owner: id });
      else if (s.to === 'agent') {
        plan.agent.push(report({ kind: 'save', id, label }, sd.sinks));
      } else if (s.to === 'event') plan.events.set(s.name, { kind: 'save', saves: [{ id, data: sd.data }], knobs: [], entities: [] });
      else if (s.to === 'copy') plan.copy[id] = sd.data;
    }
    const failed = await runPlan(plan, `save "${label}"`);
    if (failed.size) host.toast.show({ text: `${label}: not everything was saved`, sub: 'What failed is said above; the rest landed.', icon: 'alert' });
    if (!failed.size) {
      done(btn);
      const types = E.d.types.filter((t) => t.save === id).map((t) => t.type);
      for (const [eid, info] of [...E.ents]) if (types.includes(info.type)) E.ents.delete(eid);
      counts();
    }
    return failed.size === 0;
  }

  // ------------------------------------------------------------------------------------------ Live: buttons and numbers
  const readEls = new Map();
  function renderLive() {
    readEls.clear();
    const kids = [];
    const groups = new Map();
    for (const a of buttons()) {
      const g = a.group || 'Actions';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(a);
    }
    // buttons as compact chips, by group
    for (const [g, list] of groups) kids.push(h('section', { class: 'esec' }, h('div', { class: 'esec-head' }, h('span', { class: 'esec-title', text: g })), h('div', { class: 'echips' }, list.map(actionButton))));
    // numbers as rows: label, a 60 px sparkline, the value, and a pin that shows it on the stage
    const reads = readouts();
    if (reads.length) {
      kids.push(h('section', { class: 'esec' }, h('div', { class: 'esec-head' }, h('span', { class: 'esec-title', text: 'Readouts' })),
        h('div', { class: 'ereads' }, reads.map((r) => {
          const val = h('span', { class: 'eread-val', text: '…' });
          const canvas = h('canvas', { 'aria-hidden': 'true' });
          readEls.set(r.name, { val, canvas });
          const pin = tool('pin', `Show ${r.label} on the stage`, () => {
            if (E.pinned.has(r.name)) E.pinned.delete(r.name);
            else E.pinned.add(r.name);
            pin.setAttribute('aria-pressed', String(E.pinned.has(r.name)));
            hud.hidden = !E.pinned.size;
            sampleReadouts();
          }, E.pinned.has(r.name));
          return h('div', { class: 'eread', 'data-readout': r.name, title: r.hint || null }, h('span', { class: 'eread-label', text: r.label }), canvas, val, pin);
        }))));
    }
    fill(body, kids);
    sampleReadouts();
  }
  /**
   * Action buttons on screen, { id, el, paint(legal), legal: as last painted }: they follow the game's legal(), which
   * changes as it runs.
   */
  const legalEls = new Set();
  function watchLegal(id, el, paint) {
    legalEls.add({ id, el, paint });
  }
  /** Read the actions' legality again and enable or disable their buttons (while some are on screen). */
  function refreshLegal() {
    for (const x of legalEls) if (!x.el.isConnected) legalEls.delete(x);
    if (!legalEls.size || !E.d || !(host.visible() || stageUi)) return;
    const e = ed();
    if (!e) return;
    const now = new Map();
    try {
      if (typeof e.actionsLegal === 'function') {
        // one ask for every action on screen
        const got = e.actionsLegal([...new Set([...legalEls].map((x) => x.id))]) || {};
        for (const x of legalEls) now.set(x.id, got[x.id] === true);
      } else if (typeof e.actionLegal === 'function') {
        for (const x of legalEls) if (!now.has(x.id)) now.set(x.id, Boolean(e.actionLegal(x.id)));
      } else {
        // a kit without actionLegal(): its describe() is the only place that says it
        const d = e.describe();
        for (const a of d && Array.isArray(d.actions) ? d.actions : []) now.set(a.id, Boolean(a.legal));
      }
    } catch {
      // refresh() reports a kit that throws; this check runs four times a second and stays quiet
      return;
    }
    for (const a of E.d.actions) if (now.has(a.id)) a.legal = now.get(a.id);
    for (const x of legalEls) {
      if (!now.has(x.id) || x.legal === now.get(x.id)) continue;
      x.legal = now.get(x.id);
      x.paint(x.legal);
    }
  }
  /** A button for an action (a chip): a form for its params first, a check when it ran. */
  function actionButton(a) {
    const params = a.params ? Object.keys(a.params) : [];
    const tip = (legal) => [a.hint, legal ? null : 'Not possible right now', params.length ? `Asks for ${params.join(', ')}` : null].filter(Boolean).join('\n') || a.id;
    const btn = h('button', { class: 'eact', type: 'button', 'data-action': a.id, disabled: a.legal ? null : true, title: tip(a.legal), on: { click: () => (params.length ? openForm() : run({})) } }, ic('bolt', 12), a.label || a.id, params.length && !/(…|\.\.\.)$/.test(a.label || '') ? '…' : null);
    watchLegal(a.id, btn, (legal) => {
      btn.disabled = !legal;
      btn.title = tip(legal);
    });
    const wrap = h('div', { style: 'display:contents' }, btn);
    const run = (p) => {
      if (runAction(a, p)) done(btn);
    };
    /** This action's form, under its button (one per action; several actions may have theirs open). */
    let form = null;
    function openForm() {
      if (form && form.isConnected) {
        form.querySelector('input')?.focus();
        return;
      }
      const fields = params.map((p) => {
        const f = h('input', { class: 'etext', type: 'text', placeholder: String(a.params[p]), 'aria-label': p });
        f.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter') go();
          if (ev.key === 'Escape') form.remove();
        });
        return [p, f];
      });
      const go = () => {
        const p = {};
        for (const [k, f] of fields) {
          if (f.value === '') continue;
          try {
            p[k] = JSON.parse(f.value);
          } catch {
            p[k] = f.value;
          }
        }
        run(p);
        form.remove();
      };
      form = h('div', { class: 'eact-form' }, h('b', { text: a.label || a.id }), fields.map(([p, f]) => h('div', { class: 'erow' }, h('div', { class: 'elabel' }, h('span', { class: 'elabel-text', text: p })), f)),
        h('div', { class: 'ectl' }, h('span', { class: 'grow' }), h('button', { class: 'btn btn-sm btn-ghost', type: 'button', on: { click: () => form.remove() } }, 'Cancel'), h('button', { class: 'btn btn-sm', type: 'button', on: { click: go } }, 'Run')));
      wrap.after(form);
      fields[0]?.[1].focus();
    }
    return wrap;
  }
  function sampleReadouts() {
    if (!E.d || !E.d.readouts.length) return;
    const menuReads = stageUi ? stageUi.own.reads : [];
    const show = (host.visible() && !E.view && (E.sub === 'live' || ((E.sub === 'panels' || E.sub === 'scene') && panelReads.length))) || E.pinned.size || menuReads.length;
    if (!show) return;
    const e = ed();
    const vals = e ? call(() => e.readouts(), {}) : {};
    if (!vals) return;
    for (const r of E.d.readouts) {
      const v = vals[r.name];
      if (num(v)) {
        const list = E.hist.get(r.name) || [];
        list.push(v);
        if (list.length > 150) list.shift();
        E.hist.set(r.name, list);
      }
      const el = readEls.get(r.name);
      if (el) {
        fill(el.val, readValue(v), r.unit ? h('span', { class: 'eread-unit', text: r.unit }) : null);
        el.val.title = readText(v, r);
        spark(el.canvas, E.hist.get(r.name) || [], r);
      }
    }
    for (const p of panelReads.concat(menuReads)) {
      p.val.textContent = readText(vals[p.r.name], p.r);
      if (p.canvas) spark(p.canvas, E.hist.get(p.r.name) || [], p.r);
    }
    if (E.pinned.size) fill(hud, E.d.readouts.filter((r) => E.pinned.has(r.name)).flatMap((r) => [h('span', { text: r.label }), h('b', { text: readText(vals[r.name], r) })]));
    hud.hidden = !E.pinned.size;
  }
  function readValue(v) {
    if (v && typeof v === 'object' && v.error) return 'error';
    if (num(v)) return Math.abs(v) >= 1000 ? Math.round(v).toLocaleString() : String(Math.round(v * 100) / 100);
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
  function readText(v, r) {
    const s = readValue(v);
    return r.unit ? `${s} ${r.unit}` : s;
  }
  function spark(canvas, list, r) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const hgt = canvas.clientHeight;
    if (!w || !hgt) return;
    if (canvas.width !== Math.round(w * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(hgt * dpr);
    }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, hgt);
    if (list.length < 2) return;
    const lo = num(r.min) ? r.min : Math.min(...list);
    const hi = num(r.max) ? r.max : Math.max(...list);
    const span = hi - lo || 1;
    const accent = theme().line || DEF_COLOR;
    const small = hgt < 24;
    const pad = small ? 2.5 : 3;
    // the newest sample at the right edge; the line spans the whole width from its first three seconds on (30 samples),
    // then holds more time as it goes, up to the 150 kept; a flat line sits in the middle
    const n = list.length;
    const across = Math.max(29, n - 1);
    const y = (v) => (hi === lo ? hgt / 2 : hgt - pad - ((v - lo) / span) * (hgt - pad * 2));
    const pts = list.map((v, i) => [w - pad - ((n - 1 - i) / across) * (w - pad * 2), y(v)]);
    // a soft area under the line, then the line, then where it is now
    const grad = g.createLinearGradient(0, 0, 0, hgt);
    grad.addColorStop(0, `${accent}33`);
    grad.addColorStop(1, `${accent}00`);
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.lineTo(pts[pts.length - 1][0], hgt);
    g.lineTo(pts[0][0], hgt);
    g.closePath();
    g.fillStyle = grad;
    g.fill();
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.strokeStyle = accent;
    g.lineWidth = small ? 1.25 : 1.5;
    g.lineJoin = 'round';
    g.stroke();
    const [lx, ly] = pts[pts.length - 1];
    g.beginPath();
    g.arc(lx, ly, small ? 2 : 2.5, 0, Math.PI * 2);
    g.fillStyle = accent;
    g.fill();
  }

  // ------------------------------------------------------------------------------------------ Panels
  // A panel is JSON: { title?, items: [Item] }; each item has exactly one kind key (PANEL_KINDS). Panels come from the
  // game (defineEditor({ panels })) and from the project's pixelriver/editor/panels/*.json, read live (no rebuild).
  const PANEL_KINDS = {
    knob: { label: 'string' },
    group: { items: 'items', collapsed: 'boolean' },
    row: {},
    tabs: {},
    heading: {},
    text: {},
    separator: {},
    action: { label: 'string', params: 'object' },
    button: { set: 'object', do: 'steps', hint: 'string' },
    readout: { label: 'string', graph: 'boolean' },
    custom: { bind: 'string' },
  };
  /** " (did you mean "x"?)" for the closest option within `limit` edits, else "". */
  function didYouMean(word, options, limit = 2) {
    let best = null;
    let bestD = limit + 1;
    const a = String(word).toLowerCase();
    for (const o of options) {
      const b = String(o).toLowerCase();
      const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
      for (let j = 1; j <= b.length; j += 1) d[0][j] = j;
      for (let i = 1; i <= a.length; i += 1) for (let j = 1; j <= b.length; j += 1) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (d[a.length][b.length] < bestD) {
        best = o;
        bestD = d[a.length][b.length];
      }
    }
    return best ? ` (did you mean "${best}"?)` : '';
  }
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  /**
   * Parse and check a panel against what the game declares: { doc, errors, inactive, hidden }. A knob of a set that is
   * not declared right now (the game is in another mode) is inactive, not a mistake, unless the set's name is a near
   * miss of a declared one (a typo); so are unknown actions, readouts, controls and saves in a panel that has such
   * knobs, unless they are a near miss too. `for` hides a panel while none of its sets or declarations is.
   */
  function parsePanel(source) {
    const errors = [];
    const maybe = [];
    const inactive = new Set();
    const missingSets = new Set();
    const err = (path, message) => errors.push({ path, message });
    // unknown here: another mode's, or a typo when it is close to something declared (the message then suggests it)
    const later = (path, message) => maybe.push({ path, message, near: message.includes('(did you mean') });
    /** Close enough to a declared name to be a typo: one edit for short names, two for longer ones. */
    const nearMiss = (word, options) => didYouMean(word, options, String(word).length <= 4 ? 1 : 2);
    let doc;
    try {
      doc = typeof source === 'string' ? JSON.parse(source) : source;
    } catch (e) {
      return { doc: null, errors: [{ path: '', message: `not JSON: ${e.message}` }] };
    }
    if (!isObj(doc)) return { doc: null, errors: [{ path: '', message: 'a panel is an object { title?, items: [...] }' }] };
    for (const k of Object.keys(doc)) if (!['title', 'items', 'for'].includes(k)) err(k, `unknown key "${k}"${didYouMean(k, ['title', 'items', 'for'])}`);
    const setNames = E.d.knobSets.map((st) => st.name);
    if (doc.for !== undefined) {
      const want = Array.isArray(doc.for) ? doc.for : [doc.for];
      const names = setNames.concat(E.d.declarations || []);
      if (!want.every((w) => typeof w === 'string')) err('for', 'for is a knob set or declaration name, or a list of them');
      else if (!want.some((w) => names.includes(w))) {
        const typo = want.map((w) => [w, nearMiss(w, names)]).find(([, m]) => m);
        if (typo) err('for', `"${typo[0]}" is not declared${typo[1]}`);
        else return { doc, errors, inactive, hidden: true, for: want };
      }
    }
    const knobIds = knobs().map((k) => k.id);
    const actionIds = E.d.actions.map((a) => a.id);
    const readIds = E.d.readouts.map((r) => r.name);
    const controlIds = E.d.controls.map((c) => c.name);
    const saveIds = E.d.saves.map((s) => s.id);
    const knobOk = (id, path) => {
      if (typeof id === 'string' && knobIds.includes(id)) return;
      const set = typeof id === 'string' && id.includes('.') ? id.slice(0, id.indexOf('.')) : null;
      if (set && !setNames.includes(set)) {
        const typo = nearMiss(set, setNames);
        if (typo) return err(path, `unknown knob set "${set}" in "${id}"${typo}`);
        // declared in another mode of the game: not a mistake, just not here now
        inactive.add(path);
        missingSets.add(set);
        return;
      }
      err(path, `unknown knob "${id}"${didYouMean(id, knobIds)}; knobs are "set.path"`);
    };
    const items = (arr, path) => {
      if (!Array.isArray(arr)) {
        err(path, 'must be an array of items');
        return;
      }
      arr.forEach((it, i) => item(it, `${path}[${i}]`));
    };
    const steps = (list, path) => {
      if (!Array.isArray(list)) return err(path, 'do must be an array of steps: { action, params? }, { set }, { save }, { apply: true }');
      list.forEach((st, i) => {
        const p = `${path}[${i}]`;
        if (!isObj(st)) return err(p, 'a step is an object');
        if (typeof st.action === 'string') {
          if (!actionIds.includes(st.action)) later(p, `unknown action "${st.action}"${didYouMean(st.action, actionIds)}`);
        } else if (isObj(st.set)) Object.keys(st.set).forEach((id) => knobOk(id, `${p}.set`));
        else if (typeof st.save === 'string') {
          if (!saveIds.includes(st.save)) later(p, `unknown save "${st.save}"${didYouMean(st.save, saveIds)}`);
        } else if (st.apply !== true) err(p, 'a step is { action, params? }, { set: {...} }, { save: id } or { apply: true }');
      });
    };
    function item(it, path) {
      if (!isObj(it)) return err(path, 'an item is an object');
      const kinds = Object.keys(it).filter((k) => Object.hasOwn(PANEL_KINDS, k));
      if (kinds.length !== 1) return err(path, kinds.length ? `several kind keys (${kinds.join(', ')}): use exactly one` : `needs one kind key: ${Object.keys(PANEL_KINDS).join(', ')}${didYouMean(Object.keys(it)[0] || '', Object.keys(PANEL_KINDS))}`);
      const kind = kinds[0];
      const spec = PANEL_KINDS[kind];
      for (const k of Object.keys(it)) if (k !== kind && !Object.hasOwn(spec, k)) err(`${path}.${k}`, `"${k}" is not allowed on a ${kind} item${didYouMean(k, Object.keys(spec))}`);
      for (const [k, t] of Object.entries(spec)) {
        if (!Object.hasOwn(it, k) || t === 'items' || t === 'steps') continue;
        const ok = t === 'object' ? isObj(it[k]) : typeof it[k] === t;
        if (!ok) err(`${path}.${k}`, `must be ${t === 'object' ? 'an object' : `a ${t}`}`);
      }
      const v = it[kind];
      if (kind === 'knob') knobOk(v, `${path}.knob`);
      else if (kind === 'group') {
        if (typeof v !== 'string') err(`${path}.group`, 'the group\'s title must be a string');
        items(it.items, `${path}.items`);
      } else if (kind === 'row') items(v, `${path}.row`);
      else if (kind === 'tabs') {
        if (!Array.isArray(v)) return err(`${path}.tabs`, 'tabs is an array of { label, items }');
        v.forEach((tab, i) => {
          const tp = `${path}.tabs[${i}]`;
          if (!isObj(tab) || typeof tab.label !== 'string') return err(tp, 'a tab is { label, items }');
          items(tab.items, `${tp}.items`);
        });
      } else if (kind === 'heading' || kind === 'text') {
        if (typeof v !== 'string') err(`${path}.${kind}`, 'must be a string');
      } else if (kind === 'action') {
        if (!actionIds.includes(v)) later(`${path}.action`, `unknown action "${v}"${didYouMean(v, actionIds)}`);
      } else if (kind === 'button') {
        if (typeof v !== 'string') err(`${path}.button`, 'the button\'s label must be a string');
        if (isObj(it.set)) Object.keys(it.set).forEach((id) => knobOk(id, `${path}.set`));
        if (it.do !== undefined) steps(it.do, `${path}.do`);
        if (!it.set && !it.do) err(path, 'a button needs set (knob values) or do (steps)');
      } else if (kind === 'readout') {
        if (!readIds.includes(v)) later(`${path}.readout`, `unknown readout "${v}"${didYouMean(v, readIds)}`);
      } else if (kind === 'custom') {
        if (!controlIds.includes(v)) later(`${path}.custom`, `unknown control "${v}"${didYouMean(v, controlIds)}`);
        knobOk(it.bind, `${path}.bind`);
      }
    }
    items(doc.items, 'items');
    // with knobs of another mode in the panel, its unknown buttons, readouts and controls are that mode's too (unless
    // one is a near miss of a declared name: a typo stays a problem)
    for (const m of maybe) {
      if (missingSets.size && !m.near) inactive.add(m.path);
      else errors.push({ path: m.path, message: m.message });
    }
    return { doc, errors, inactive, missingSets };
  }
  const panelReads = [];
  let panelFiles = [];
  let panelFilesKey = '';
  const freshPanels = new Set();
  /** Read the project's panel files again: whether they changed. A read that fails keeps the panels shown (the next try may work). */
  async function loadPanelFiles() {
    let list;
    try {
      list = await host.panelFiles();
    } catch {
      return false;
    }
    if (!Array.isArray(list)) return false;
    const key = JSON.stringify(list);
    if (key === panelFilesKey) return false;
    // a panel file that appears while the window is open: show which one is new
    const before = new Set(panelFiles.map((f) => f.id));
    if (panelFilesKey) for (const f of list) if (!before.has(f.id)) freshPanels.add(f.id);
    panelFilesKey = key;
    panelFiles = list;
    return true;
  }
  function allPanels() {
    return [...gamePanels().map((p) => ({ ...p, from: 'game' })), ...panelFiles.map((f) => ({ id: f.id, title: f.title || f.id, source: f.source, file: f.file, error: f.error, from: 'file' }))];
  }
  let parsedCache = { key: '', list: [] };
  /** Every panel, parsed against what the game declares now (cached until the declarations or the files change). */
  function parsedPanels() {
    const key = `${E.rev}|${panelFilesKey}|${E.d ? E.d.panels.length : 0}`;
    if (parsedCache.key !== key) parsedCache = { key, list: allPanels().map((p) => ({ p, key: `${p.from}:${p.id}`, parsed: p.error ? { doc: null, errors: [{ path: '', message: p.error }], inactive: new Set() } : parsePanel(p.source) })) };
    return parsedCache.list;
  }
  const panelTitle = ({ p, parsed }) => (parsed.doc && typeof parsed.doc.title === 'string' && parsed.doc.title) || p.title;
  function renderPanels() {
    panelReads.length = 0;
    const parsedAll = parsedPanels();
    const hiddenList = parsedAll.filter((x) => x.parsed.hidden);
    const hiddenN = hiddenList.length;
    const hiddenText = hiddenList.map((x) => `${panelTitle(x)} (for ${x.parsed.for.join(', ')})`).join(', ');
    const shown = parsedAll.filter((x) => !x.parsed.hidden);
    // more than two: one at a time, picked with chips (a panel file that just arrived is shown)
    let list = shown;
    let picker = null;
    if (shown.length > 2) {
      const fresh = shown.find((x) => x.p.from === 'file' && freshPanels.has(x.p.id));
      if (fresh) {
        LY.panel = fresh.key;
        saveLayout();
      }
      const cur = shown.find((x) => x.key === LY.panel) || shown[0];
      picker = h('div', { class: 'efilter epick', role: 'group', 'aria-label': 'Panel' }, shown.map((x) => h('button', {
        type: 'button', class: x.parsed.errors.length ? 'bad' : freshPanels.has(x.p.id) && x.p.from === 'file' ? 'new' : null, 'aria-pressed': String(x === cur),
        title: `${panelTitle(x)}${x.parsed.errors.length ? ` · ${x.parsed.errors.length} ${plural(x.parsed.errors.length, 'problem')}` : ''} · ${x.p.file || 'declared by the game'}`,
        on: { click: () => { LY.panel = x.key; saveLayout(); renderPanels(); host.onTabs(); } },
      }, panelTitle(x))));
      list = [cur];
    }
    const sections = list.map((x) => {
      const { p, parsed } = x;
      const box = h('div', { class: 'ep-stack' });
      panelNow = x.key;
      if (parsed.errors.length) box.append(h('div', { class: 'callout c-rej' }, ic('alert', 16), h('div', null, h('b', { text: `${parsed.errors.length} ${plural(parsed.errors.length, 'problem')} in this panel` }), h('ul', null, parsed.errors.slice(0, 8).map((e) => h('li', { text: `${e.path ? `${e.path}: ` : ''}${e.message}` }))))));
      if (parsed.doc && Array.isArray(parsed.doc.items)) parsed.doc.items.forEach((it, i) => {
        const el = panelItem(it, `items[${i}]`, parsed.inactive);
        if (el) box.append(el);
      });
      const isNew = freshPanels.has(p.id) && p.from === 'file';
      return h('section', { class: 'epanel' + (isNew ? ' new' : ''), 'data-panel': x.key }, h('div', { class: 'esec-head' }, h('span', { class: 'epanel-title', text: panelTitle(x) }), isNew ? h('span', { class: 'pill k-acc', text: 'New' }) : null, h('span', { class: 'grow' }), h('span', { class: 'esink', title: p.file ? `Read live from ${p.file}: when your agent edits it, the panel redraws` : 'Declared by the game', text: p.file ? p.file.split('/').pop() : 'game' }, ic(p.file ? 'file' : 'game', 11))), box);
    });
    const more = hiddenN ? h('p', { class: 'eline', text: `${hiddenN} more ${plural(hiddenN, 'panel')} for another mode of the game: ${hiddenText}.` }) : null;
    fill(body, shown.length ? [picker, sections, more] : h('p', { class: 'eline', text: hiddenN ? `No panels for this mode. ${hiddenN} for another: ${hiddenText}.` : 'No panels yet: your agent can add them in pixelriver/editor/panels/.' }));
    // the panel shown before (another pick) is gone: so are its controls and rows
    prune(null, body);
    freshPanels.clear();
    sampleReadouts();
  }
  /** A placeholder for an item of another mode: dim, with what it is and the knob set it waits for, never an error. */
  const elsewhere = (text, set = null) => h('div', { class: 'erow einactive', title: set ? `Knob set "${set}" is not declared right now: this works in the mode of the game that declares it` : 'Declared by the game in another mode: it works there' }, h('div', { class: 'elabel' }, h('span', { class: 'elabel-text', text })), h('span', { class: 'eunit', text: set ? `${set} · other mode` : 'other mode' }));
  const setOf = (id) => (typeof id === 'string' && id.includes('.') ? id.slice(0, id.indexOf('.')) : null);
  const lastWord = (id) => String(id).split('.').pop().replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
  /** Does an item (or anything in it) work in this mode? */
  function itemActive(path, inactive) {
    for (const p of inactive) if (p === path || p.startsWith(`${path}.`) || p.startsWith(`${path}[`)) return false;
    return true;
  }
  /** The panel whose items are being drawn (its groups and tabs keep their open state per panel). */
  let panelNow = '';
  function panelItem(it, path = '', inactive = new Set()) {
    if (!isObj(it)) return null;
    const kind = Object.keys(it).find((k) => Object.hasOwn(PANEL_KINDS, k));
    const v = it[kind];
    const off = (sub) => inactive.has(`${path}.${sub}`);
    const child = (list, sub) => (Array.isArray(list) ? list : []).map((x, i) => panelItem(x, `${path}.${sub}[${i}]`, inactive)).filter(Boolean);
    if (kind === 'knob') {
      if (off('knob')) return elsewhere(it.label || lastWord(v), setOf(v));
      const k = knobs().find((x) => x.id === v);
      // the same live row as in Tune (a big control folds the same way)
      return k ? knobRow(it.label ? { ...k, label: it.label } : k, { where: `panel:${path}` }) : null;
    }
    if (kind === 'group') {
      const key = `panel:${panelNow}:${path}:${v}`;
      const open = E.open[key] ?? !it.collapsed;
      const kids = child(it.items, 'items');
      const toggle = h('button', { class: 'egroup-toggle', type: 'button', 'aria-expanded': String(open), on: { click: () => { E.open[key] = grp.getAttribute('data-open') !== 'true'; grp.setAttribute('data-open', String(E.open[key])); toggle.setAttribute('aria-expanded', String(E.open[key])); } } }, ic('chev', 13, 'chev'), h('span', { class: 'elabel-text', text: String(v) }));
      const grp = h('div', { class: 'egroup', 'data-open': String(open) },
        h('div', { class: 'egroup-head' }, toggle),
        h('div', { class: 'egroup-body ep-stack' }, kids));
      return grp;
    }
    if (kind === 'row') return h('div', { class: 'ep-row' }, child(v, 'row'));
    if (kind === 'tabs') {
      const tabs = (Array.isArray(v) ? v : []).filter((t) => isObj(t));
      if (!tabs.length) return null;
      const content = h('div', { class: 'ep-stack' });
      const key = `tabs:${panelNow}:${path}:${tabs.map((t) => t.label).join('|')}`;
      let cur = Math.min(E.open[key] ?? 0, tabs.length - 1);
      // a tab whose every item belongs to another mode says so (and is not the one that opens first)
      const tabOn = tabs.map((t, i) => (Array.isArray(t.items) ? t.items : []).some((_, j) => itemActive(`${path}.tabs[${i}].items[${j}]`, inactive)));
      if (E.open[key] === undefined && !tabOn[cur]) cur = Math.max(0, tabOn.indexOf(true));
      // a tab picked later builds its rows for the same owner as the rest (the object menu's, or the side panel's)
      const own = menuOwn;
      const panelKey = panelNow;
      const btns = tabs.map((t, i) => h('button', { type: 'button', class: tabOn[i] ? null : 'dim', title: tabOn[i] ? null : 'For another mode of the game', 'aria-pressed': String(i === cur), on: { click: () => pick(i) } }, String(t.label)));
      const show = (i) => {
        cur = i;
        btns.forEach((b, j) => b.setAttribute('aria-pressed', String(j === i)));
        fill(content, tabOn[i] ? null : h('p', { class: 'ep-text', text: 'For another mode of the game.' }), child(tabs[i].items, `tabs[${i}].items`));
      };
      // a tab the person picks is remembered (the first one drawn is only a default)
      const pick = (i) => {
        E.open[key] = i;
        const before = [menuOwn, panelNow];
        menuOwn = own;
        panelNow = panelKey;
        try {
          show(i);
        } finally {
          [menuOwn, panelNow] = before;
        }
        // the tab shown before is gone, with its controls and rows
        prune(own);
        if (own ? own.reads.length : panelReads.length) sampleReadouts();
      };
      show(cur);
      return h('div', { class: 'ep-stack' }, h('div', { class: 'eseg', role: 'group' }, btns), content);
    }
    if (kind === 'heading') return h('div', { class: 'ep-h', text: String(v) });
    if (kind === 'text') return h('p', { class: 'ep-text', text: String(v) });
    if (kind === 'separator') return h('div', { class: 'ep-sep' });
    if (kind === 'action') {
      const a = E.d.actions.find((x) => x.id === v);
      if (!a) return off('action') ? h('button', { class: 'btn btn-sm', type: 'button', disabled: true, title: 'Declared by the game in another mode' }, it.label || lastWord(v)) : null;
      if (isObj(it.params)) {
        const b = h('button', { class: 'btn btn-sm', type: 'button', title: a.hint || null, disabled: a.legal ? null : true, on: { click: () => { if (runAction(a, it.params)) done(b); } } }, it.label || a.label || a.id);
        watchLegal(a.id, b, (legal) => { b.disabled = !legal; });
        return b;
      }
      return actionButton(it.label ? { ...a, label: it.label } : a);
    }
    if (kind === 'button') {
      const usable = itemActive(path, inactive);
      return h('button', { class: 'btn btn-sm', type: 'button', disabled: usable ? null : true, title: usable ? it.hint || stepsText(it) : 'Uses knobs of another mode of the game', on: { click: (ev) => runSteps(it, ev.currentTarget) } }, String(v));
    }
    if (kind === 'readout') {
      const r = E.d.readouts.find((x) => x.name === v);
      if (!r) return off('readout') ? elsewhere(it.label || lastWord(v)) : null;
      const val = h('b', { text: '…' });
      const canvas = it.graph ? h('canvas', { style: 'width:100%;height:38px;border-radius:var(--r-md);background:var(--well)' }) : null;
      readOwner().push({ r, val, canvas });
      return h('div', { class: 'ep-stat', style: it.graph ? 'width:100%' : null }, val, h('span', { text: it.label || r.label }), canvas);
    }
    if (kind === 'custom') {
      const k = knobs().find((x) => x.id === it.bind);
      if (!k) return off('bind') || off('custom') ? elsewhere(lastWord(it.bind || v), setOf(it.bind)) : null;
      const c = ctlCustom(v, k, k.value, { live: (x) => setKnob(k.id, x, false), commit: (x) => setKnob(k.id, x, true) });
      ctlOwner().push(c);
      return c.el;
    }
    return null;
  }
  function runAction(a, params) {
    if (saving) return false;
    const k = host.kitApi();
    const e = ed();
    let r;
    try {
      r = a.editor ? (e ? e.act(a.id, params || {}) : { ok: false, error: 'the game is not running' }) : k ? k.act(a.id, params || {}) : { ok: false, error: 'the game is not running' };
    } catch (err) {
      r = { ok: false, error: String(err && err.message ? err.message : err) };
    }
    if (!r || !r.ok) host.toast.show({ text: `${a.label || a.id}: refused`, sub: r ? r.error : '', icon: 'alert' });
    return Boolean(r && r.ok);
  }
  /** What a panel button does, for its tooltip: "Sets 3 knobs, then runs Serve". */
  function stepsText(it) {
    const parts = [];
    if (isObj(it.set)) parts.push(`sets ${Object.keys(it.set).length} ${plural(Object.keys(it.set).length, 'knob')}`);
    for (const st of Array.isArray(it.do) ? it.do : []) {
      if (!isObj(st)) continue;
      if (typeof st.action === 'string') parts.push(`runs ${(E.d.actions.find((a) => a.id === st.action) || {}).label || st.action}`);
      else if (isObj(st.set)) parts.push(`sets ${Object.keys(st.set).length} ${plural(Object.keys(st.set).length, 'knob')}`);
      else if (typeof st.save === 'string') parts.push(`saves ${st.save}`);
      else if (st.apply === true) parts.push('keeps your changes');
    }
    const t = parts.join(', then ');
    return t ? t[0].toUpperCase() + t.slice(1) : null;
  }
  /** A panel button: its knob values first, then its steps in order (a refused action stops it). */
  async function runSteps(it, btn = null) {
    const list = [...(isObj(it.set) ? [{ set: it.set }] : []), ...(Array.isArray(it.do) ? it.do : [])];
    for (const st of list) {
      if (!isObj(st)) continue;
      if (isObj(st.set)) {
        if (!batched(() => Object.entries(st.set).every(([id, v]) => setKnob(id, v, true, { flash: true })))) return;
      } else if (typeof st.action === 'string') {
        const a = E.d.actions.find((x) => x.id === st.action) || { id: st.action };
        if (!runAction(a, isObj(st.params) ? st.params : {})) return;
      } else if (typeof st.save === 'string') {
        if (!(await applySave(st.save))) return;
      } else if (st.apply === true && !(await applyAll())) return;
    }
    done(btn);
  }

  // ------------------------------------------------------------------------------------------ the stage overlay
  let drag = null;
  let raf = 0;
  const HANDLE = 8;
  function scale() {
    const fr = host.frameEl;
    const w = fr.offsetWidth;
    return w ? host.gbox.getBoundingClientRect().width / w : 1;
  }
  /** Overlay pixels ↔ the game page's viewport pixels (the frame may be drawn scaled down). */
  const toGame = (p) => {
    const s = scale();
    return { x: p.x / s, y: p.y / s };
  };
  const toOv = (p) => {
    const s = scale();
    return { x: p.x * s, y: p.y * s };
  };
  function overlayPoint(ev) {
    const r = ov.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  }
  // --------------------------------------------------------------------------- Edit mode: the bar, tools and snapping
  // Tools as in Unreal and Maya: Q select, W move, E rotate, R scale, T box (corner handles); Space cycles W E R.
  // Snapping per kind (move: a grid step in world units, rotate: degrees, scale: a factor), each on or off, Shift
  // flips it while dragging; G shows the grid; ` switches the gizmo between world and local axes.
  const TOOLS = [['select', 'q', 'pointer', 'Select'], ['move', 'w', 'move', 'Move'], ['rotate', 'e', 'rotate', 'Rotate'], ['scale', 'r', 'resize', 'Scale'], ['box', 't', 'box', 'Box: corner and edge handles']];
  function transformAction(id) {
    return { type: 'button', 'data-transform': id, 'aria-pressed': String(id === E.tool), on: { click: () => {
      setTool(id);
      ov.focus({ preventScroll: true });
    } } };
  }
  function transformStrip(rec, t) {
    const caps = capsOf(rec, t);
    if (!caps.move.ok && !caps.rotate.ok && !caps.scale.ok) return null;
    return h('div', { class: 'om-transform', role: 'group', 'aria-label': 'Transform selection' }, TOOLS.slice(1, 4).map(([id, key, icon, label]) => {
      const cap = caps[id];
      const title = cap.ok ? [`${label} (${key.toUpperCase()})`, ...cap.limits].join(' · ') : cap.why;
      return h('button', { ...transformAction(id), title, disabled: cap.ok ? null : true, 'aria-keyshortcuts': key.toUpperCase() }, ic(icon, 15), label);
    }));
  }
  const ROT_STEPS = [1, 5, 10, 15, 30, 45, 90];
  const SCALE_STEPS = [0.05, 0.1, 0.25, 0.5, 1];
  const saved = host.store ? host.store.get('pixelriver-play:editor-tools') : null;
  Object.assign(E, {
    tool: (saved && TOOLS.some((t) => t[0] === saved.tool) && saved.tool) || 'move',
    space: saved && saved.space === 'local' ? 'local' : 'world',
    snap: {
      // step: what the user picked in the bar (null: the selected type's snap, else an automatic one)
      move: { on: Boolean(saved && saved.moveOn), step: null, auto: null },
      rotate: { on: Boolean(saved && saved.rotateOn), step: saved && ROT_STEPS.includes(saved.rotatePick) ? saved.rotatePick : null },
      scale: { on: Boolean(saved && saved.scaleOn), step: saved && SCALE_STEPS.includes(saved.scaleStep) ? saved.scaleStep : 0.25 },
      grid: Boolean(saved && saved.grid),
    },
  });
  function saveTools() {
    if (!host.store) return;
    host.store.set('pixelriver-play:editor-tools', { tool: E.tool, space: E.space, moveOn: E.snap.move.on, rotateOn: E.snap.rotate.on, rotatePick: E.snap.rotate.step, scaleOn: E.snap.scale.on, scaleStep: E.snap.scale.step, grid: E.snap.grid });
  }
  /** 1, 2 or 5 times a power of ten, nearest to v. */
  const nice = (v) => {
    if (!(v > 0)) return 1;
    const p = 10 ** Math.floor(Math.log10(v));
    const m = v / p;
    return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
  };
  /** The selected thing's type, or null. */
  function selType() {
    if (!E.sel || !E.d) return null;
    const rec = call(() => ed().entity(E.sel));
    return rec ? E.d.types.find((x) => x.type === rec.type) || null : null;
  }
  /**
   * The move grid's step: the one picked in the bar, else the selected thing's type snap, else about a fortieth of
   * what was on the stage when Edit mode began (kept, so it does not change while things move).
   */
  function moveStep(t = selType()) {
    return E.snap.move.step || ownMoveStep(t);
  }
  /** The move step when none is picked (the bar's Auto): the type's snap, else the automatic one. */
  function ownMoveStep(t = selType()) {
    if (t && t.transform && t.transform.snap > 0) return t.transform.snap;
    if (!E.snap.move.auto) E.snap.move.auto = autoStep();
    return E.snap.move.auto;
  }
  /** The turn step in degrees: the one picked in the bar, else the selected thing's type rotateSnap, else 15. */
  function rotStep(t = selType()) {
    if (E.snap.rotate.step) return E.snap.rotate.step;
    return t && t.transform && t.transform.rotateSnap > 0 ? t.transform.rotateSnap : 15;
  }
  function autoStep() {
    const all = outlinesNow();
    if (!all.length) return 1;
    const xs = all.flatMap((o) => [o.world.x - o.world.w / 2, o.world.x + o.world.w / 2]);
    const ys = all.flatMap((o) => [o.world.y - o.world.h / 2, o.world.y + o.world.h / 2]);
    return nice(Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 1e-6) / 40);
  }
  // The Edit tools live in the window's toolbar while editing (the window swaps them in for its Playback group):
  // nothing sits on the game but the gizmo, the selection's label, a drag's numbers and the status pill. The tools,
  // World/Local, Grid, a Snap button whose popover holds the three snap kinds, and Step. On a narrow toolbar the window
  // folds World/Local and Grid (then Step) into the popover before anything wraps.
  const egTools = h('div', { class: 'egseg', role: 'group', 'aria-label': 'Tool' });
  const egSpace = h('button', { class: 'egbtn egspace', type: 'button', on: { click: () => setSpace(E.space === 'world' ? 'local' : 'world') } });
  const toggleGrid = () => { E.snap.grid = !E.snap.grid; saveTools(); renderEditBar(); status(E.snap.grid ? 'Grid on' : 'Grid off'); paintOverlay(); };
  const egGrid = h('button', { class: 'egbtn eggrid', type: 'button', title: 'Show the grid (G)', 'aria-label': 'Grid', on: { click: toggleGrid } });
  const egStep = h('button', { class: 'egbtn egstep', type: 'button', title: 'Run one frame of the game (.): values the game applies while it runs show, time moves by one step', on: { click: () => stepFrame() } }, ic('step', 14), 'Step');
  /** One kind of snapping in the popover: a switch, its name, and its step. */
  const snapRow = (kind, label, steps, fmtStep, title) => {
    const sw = h('button', { class: 'eswitch', type: 'button', role: 'switch', 'aria-label': `Snap ${label.toLowerCase()}`, on: { click: () => { E.snap[kind].on = !E.snap[kind].on; saveTools(); renderEditBar(); } } });
    const sel = h('select', { class: 'esel', 'aria-label': `${label}: step` });
    // after a pick the focus goes back to the switch: a focused select would take Q W E R and the other keys
    // the move grid's Auto: back to the type's snap, or the automatic step
    sel.addEventListener('change', () => { E.snap[kind].step = sel.value === 'auto' ? null : Number(sel.value); E.snap[kind].on = true; saveTools(); renderEditBar(); sw.focus(); });
    const row = h('div', { class: 'esnap-row', 'data-snap': kind, title }, sw, h('span', { class: 'esnap-label', text: label }), sel);
    return {
      row,
      render() {
        const cur = kind === 'move' ? moveStep() : kind === 'rotate' ? rotStep() : E.snap[kind].step;
        const list = kind === 'move' ? [cur / 4, cur / 2, cur, cur * 2, cur * 4, cur * 10].map((v) => Math.round(v * 1e6) / 1e6) : steps;
        sw.setAttribute('aria-checked', String(E.snap[kind].on));
        const opts = [...new Set(list.concat(kind === 'move' ? [] : [cur]))].sort((a, b) => a - b).map((v) => h('option', { value: String(v), text: fmtStep(v) }));
        fill(sel, kind === 'move' ? h('option', { value: 'auto', text: `Auto · ${fmtStep(ownMoveStep())}` }) : null, opts);
        sel.value = kind === 'move' && !E.snap.move.step ? 'auto' : String(cur);
      },
      text: () => `${label.toLowerCase()} ${fmtStep(kind === 'move' ? moveStep() : kind === 'rotate' ? rotStep() : E.snap[kind].step)} ${E.snap[kind].on ? 'on' : 'off'}`,
    };
  };
  const snapMove = snapRow('move', 'Grid step', [], (v) => fmtN(v), 'Snap moves to the grid');
  const snapRot = snapRow('rotate', 'Turn', ROT_STEPS, (v) => `${v}°`, 'Snap turns to steps');
  const snapScale = snapRow('scale', 'Scale', SCALE_STEPS, (v) => `×${v}`, 'Snap sizes to steps of the size');
  // folded in from the bar on a narrow toolbar
  const popSpace = h('button', { class: 'egbtn egspace', type: 'button', on: { click: () => setSpace(E.space === 'world' ? 'local' : 'world') } });
  const popGrid = h('button', { class: 'eswitch', type: 'button', role: 'switch', 'aria-label': 'Show the grid', on: { click: toggleGrid } });
  const popStep = h('button', { class: 'btn btn-sm egstep', type: 'button', title: 'Run one frame of the game (.)', on: { click: () => stepFrame() } }, ic('step', 13), 'Step one frame');
  const snapPop = h('div', { class: 'esnap-pop', role: 'dialog', 'aria-label': 'Snapping', hidden: true },
    h('div', { class: 'esnap-title' }, 'Snap'),
    snapMove.row, snapRot.row, snapScale.row,
    h('p', { class: 'esnap-note', text: 'Shift flips snapping while you drag' }),
    h('div', { class: 'esnap-more' },
      h('div', { class: 'esnap-row', 'data-snap': 'axes' }, h('span', { class: 'esnap-label', text: 'Axes' }), popSpace),
      h('div', { class: 'esnap-row', 'data-snap': 'grid' }, popGrid, h('span', { class: 'esnap-label', text: 'Show the grid (G)' })),
      h('div', { class: 'esnap-row esnap-step', 'data-snap': 'step' }, popStep)));
  const snapBtn = h('button', { class: 'egbtn esnapbtn', type: 'button', 'aria-label': 'Snap', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', on: { click: (ev) => (snapPop.hidden ? openSnap(ev.detail === 0) : closeSnap(false)) } });
  const snapWrap = h('div', { class: 'esnap' }, snapBtn, snapPop);
  function openSnap(focusIn = false) {
    snapPop.hidden = false;
    snapBtn.setAttribute('aria-expanded', 'true');
    renderEditBar();
    if (focusIn) snapPop.querySelector('[role=switch]')?.focus();
  }
  function closeSnap(back = true) {
    if (snapPop.hidden) return;
    snapPop.hidden = true;
    snapBtn.setAttribute('aria-expanded', 'false');
    if (back) snapBtn.focus();
  }
  // a press anywhere else closes it
  document.addEventListener('pointerdown', (ev) => { if (!snapPop.hidden && !snapWrap.contains(ev.target)) closeSnap(false); }, true);
  // Menu: where a click on an object shows its menu (the object menu's section below draws the popover)
  const placeBtn = h('button', { class: 'egbtn om-placebtn', type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'data-fk': 'om-place', on: { click: () => (placePop.hidden ? openPlacePop(placeBtn) : closePlacePop(true)) } });
  const cardToggle = h('button', { class: 'egbtn om-toggle', type: 'button', 'aria-label': 'Selection card', on: { click: toggleCard } });
  const egbar = h('div', { class: 'egbar', hidden: true, role: 'toolbar', 'aria-label': 'Edit tools' }, egTools, h('span', { class: 'egsep' }), egSpace, egGrid, snapWrap, h('div', { class: 'om-place' }, cardToggle, placeBtn), egStep);
  // --------------------------------------------------------------------------- what the selected thing allows
  // A type's transform says what its things allow (move: true | 'x' | 'y' | false, rotate, resize: true | 'x' | 'y' |
  // 'uniform' | false, minSize, maxSize, rotateRange, bounds), and a thing may be locked. The Edit bar dims the tools a
  // thing cannot use (the reason in the tooltip), says the limits of the others, and World/Local says when it does
  // not apply. The tool is never switched behind the person's back: the stage says what works instead.
  /** The selected thing: { rec, t } (its record and type), or null. */
  function selRec() {
    if (!E.sel || !E.d) return null;
    const e = ed();
    const rec = e && call(() => e.entity(E.sel));
    if (!rec) return null;
    return { rec, t: E.d.types.find((x) => x.type === rec.type) || { type: rec.type, label: rec.type, transform: {} } };
  }
  /** Per tool: { ok, why (when not), limits: [phrases] }; plus the thing's name and the reason nothing works (locked). */
  function capsOf(rec, t) {
    const tf = (t && t.transform) || {};
    const name = rec.label || `${t.label} ${rec.id}`;
    const deny = rec.locked ? `${name} is locked` : E.d.entities && !E.d.entities.set ? 'The game does not let the window change things (its entities have no set)' : null;
    const n = (v) => fmtN(v);
    const size = num(tf.minSize) && num(tf.maxSize) ? `size ${n(tf.minSize)} to ${n(tf.maxSize)}` : num(tf.minSize) ? `size at least ${n(tf.minSize)}` : num(tf.maxSize) ? `size up to ${n(tf.maxSize)}` : null;
    const b = tf.bounds;
    const move = { ok: !deny && Boolean(tf.move), why: deny || `${name} can't move`, limits: [tf.move === 'x' ? 'moves on X only' : tf.move === 'y' ? `moves on ${secondAxis()} only` : null, b ? `stays inside (${n(b.x0)}, ${n(b.y0)}) to (${n(b.x1)}, ${n(b.y1)})` : null].filter(Boolean) };
    const rotate = { ok: !deny && Boolean(tf.rotate), why: deny || `${name} can't rotate`, limits: [tf.rotateRange ? `turns from ${n(tf.rotateRange[0])}° to ${n(tf.rotateRange[1])}°` : null].filter(Boolean) };
    const scale = { ok: !deny && Boolean(tf.resize), why: deny || `${name} can't be resized`, limits: [tf.resize === 'uniform' ? 'scales evenly only' : tf.resize === 'x' ? 'resizes on X only' : tf.resize === 'y' ? `resizes on ${secondAxis()} only` : null, size].filter(Boolean) };
    const box = { ok: !deny && (scale.ok || rotate.ok), why: deny || `${name} can neither be resized nor rotated`, limits: [...(scale.ok ? scale.limits : [`${name} can't be resized`]), ...(rotate.ok ? rotate.limits : [`can't rotate`])] };
    return { name, deny, locked: Boolean(rec.locked), tf, size, select: { ok: true, limits: [] }, move, rotate, scale, box };
  }
  const CANT = { move: "Can't move", rotate: "Can't rotate", scale: "Can't resize", box: "Can't resize or rotate" };
  const WORKS = { move: 'W moves it', scale: 'R resizes it', rotate: 'E turns it' };
  /** The current tool does nothing for this thing: what to say on the stage (and which tool does work), else null. */
  function toolHint(c) {
    if (!c || E.tool === 'select' || c[E.tool].ok) return null;
    if (c.deny) return c.deny;
    const alt = ['move', 'scale', 'rotate'].find((k) => k !== E.tool && c[k].ok);
    return `${CANT[E.tool]} · ${alt ? WORKS[alt] : 'it can only be selected'}`;
  }
  /** World or local axes for the current tool and selection: { off (does not apply), why, local (what it uses) }. */
  function spaceInfo(c) {
    const local = E.space === 'local';
    if (E.tool === 'select') return { off: true, local, why: 'Select draws no gizmo: world or local does not apply' };
    if (c && !c[E.tool].ok) return { off: true, local, why: c[E.tool].why };
    if (E.tool === 'scale' || E.tool === 'box') return { off: true, local: true, why: "Scaling always uses the thing's own axes" };
    if (E.tool === 'rotate') return { off: true, local, why: 'Turning is the same in world or local axes' };
    if (c && (c.tf.move === 'x' || c.tf.move === 'y')) return { off: true, local: false, why: `${c.name} moves on ${c.tf.move === 'x' ? 'X' : secondAxis()} only, along the world axis` };
    return { off: false, local };
  }
  function selCaps() {
    const sr = selRec();
    return sr ? capsOf(sr.rec, sr.t) : null;
  }
  function renderEditBar() {
    egbar.hidden = !E.edit;
    host.workshop?.selected(E.edit ? E.sel : null);
    if (!E.edit) {
      closeSnap(false);
      closePlacePop(false);
      return;
    }
    paintPlace();
    const c = selCaps();
    fill(egTools, TOOLS.map(([id, key, icon, label]) => {
      const cap = c ? c[id] : null;
      const off = Boolean(cap && !cap.ok);
      const more = cap ? (off ? cap.why : cap.limits.join(' · ')) : '';
      return h('button', { class: 'egtool' + (off ? ' off' : ''), type: 'button', 'aria-pressed': String(E.tool === id), 'aria-disabled': off ? 'true' : null, title: `${label} (${key.toUpperCase()})${more ? `\n${more}` : ''}`, 'aria-label': label, on: { click: () => setTool(id) } }, ic(icon, 15), h('span', { class: 'k', text: key.toUpperCase() }));
    }));
    const si = spaceInfo(c);
    for (const b of [egSpace, popSpace]) {
      b.setAttribute('aria-pressed', String(si.local));
      b.setAttribute('aria-disabled', String(si.off));
      b.classList.toggle('off', si.off);
      b.title = si.off ? `${si.why} (it uses ${si.local ? 'local' : 'world'} axes)` : `Gizmo axes: ${si.local ? 'local (the selected thing)' : 'world (the gameplay plane)'} (\` switches)`;
      fill(b, ic('globe', 14), si.local ? 'Local' : 'World');
    }
    egGrid.setAttribute('aria-pressed', String(E.snap.grid));
    fill(egGrid, ic('grid', 14));
    popGrid.setAttribute('aria-checked', String(E.snap.grid));
    // the Snap button says whether any snapping is on, and which, in its tooltip
    const anyOn = E.snap.move.on || E.snap.rotate.on || E.snap.scale.on;
    snapBtn.title = `Snapping: ${[snapMove, snapRot, snapScale].map((r) => r.text()).join(', ')} (Shift flips it while dragging)`;
    fill(snapBtn, ic('magnet', 14), h('span', { class: 'lbl', text: 'Snap' }), h('span', { class: 'esnap-dot', hidden: !anyOn }), ic('chev', 11, 'chev'));
    if (!snapPop.hidden) for (const r of [snapMove, snapRot, snapScale]) r.render();
  }
  function setTool(id) {
    E.tool = id;
    saveTools();
    renderEditBar();
    for (const root of [body, stageUi?.box]) {
      for (const b of root?.querySelectorAll('[data-transform]') || []) b.setAttribute('aria-pressed', String(b.dataset.transform === id));
    }
    if (stageUi?.fields) stageUi.fields.el.dataset.tool = id;
    placeStageUi();
    const words = { select: 'Select', move: 'Move · Drag an arrow or use the arrow keys', rotate: 'Rotate · Drag the ring or use the arrow keys', scale: 'Scale · Drag a handle or use the arrow keys', box: 'Box: corner and edge handles, the knob turns' };
    // a tool the selected thing cannot use stays picked (it works for others): the stage says so, and what works
    status(toolHint(selCaps()) || words[id]);
    paintOverlay();
  }
  function setSpace(space) {
    const si = spaceInfo(selCaps());
    if (si.off) return status(si.why);
    E.space = space;
    saveTools();
    renderEditBar();
    status(space === 'world' ? 'World axes' : 'Local axes');
    paintOverlay();
  }
  /** One step of the game while paused: what the game applies as it runs (sizes it reads each step) shows. */
  function stepFrame() {
    const k = host.kitApi();
    if (!k || !host.paused()) return;
    try {
      k.tick(1);
    } catch (err) {
      host.toast.show({ text: 'The game could not run a frame', sub: String(err && err.message ? err.message : err).slice(0, 200), icon: 'alert' });
      return;
    }
    status('One frame');
    refreshInspector();
  }
  /** The window paused or resumed the game (F9, the Pause button): the switch and the rows that need a running game follow. */
  function onPause(paused) {
    // the game was resumed (F9, the Pause button) while editing: back to playing, so the overlay and the tool keys
    // (Space, Q W E R...) stop taking the game's input
    if (E.edit && !paused) {
      E.pausedByUs = false;
      setEdit(false);
      return;
    }
    pane.classList.toggle('paused', Boolean(paused));
    renderEditBtn();
  }

  function setEdit(on) {
    if (on && !hasEntities()) return;
    if (on === E.edit) return;
    if (!on) comparing?.cancel();
    E.edit = on;
    clearPad();
    stack = null;
    if (on) {
      E.editAt = performance.now();
      E.snap.move.auto = null;
      if (!host.paused()) {
        host.setPaused(true);
        E.pausedByUs = true;
      }
      E.sub = 'scene';
      E.view = null;
      render();
      host.showTab(E.sub);
    } else {
      closeMenu();
      if (E.pausedByUs) host.setPaused(false);
      E.pausedByUs = false;
      startPlace(null);
      E.hover = null;
      E.gizmoHover = null;
      E.pointer = null;
      host.focusGame();
    }
    ov.classList.toggle('on', on);
    // a focus stop while editing: Tab walks the objects from it
    if (on) ov.setAttribute('tabindex', '0');
    else ov.removeAttribute('tabindex');
    ring.hidden = !on;
    renderEditBar();
    renderEditBtn();
    // the window swaps its Playback group for the Edit tools
    host.onEditMode?.(on);
    onPause(host.paused());
    if (E.sub === 'scene' && !E.view) renderScene();
    loop();
  }
  function renderEditBtn() {
    editBtn.hidden = !hasEntities();
    for (const b of editBtn.querySelectorAll('[data-mode]')) {
      const edit = b.getAttribute('data-mode') === 'edit';
      const on = edit === E.edit;
      b.setAttribute('aria-pressed', String(on));
      if (!edit) b.title = !on ? 'Leave Edit (F8)' : host.paused() ? 'Game paused. Resume with F9.' : 'Focus the running game';
      // the labels stay Play and Edit; the selected one also says what is happening (Playing, Paused or Editing) to a
      // screen reader, and Play shows it as a dot in place of its icon: green while the game runs, amber while paused
      const state = on ? h('span', { class: 'sr', text: edit ? 'Editing' : host.paused() ? 'Paused' : 'Playing' }) : null;
      const lead = edit ? ic('pen', 14) : on ? h('span', { class: 'emode-dot' + (host.paused() ? ' paused' : '') }) : ic('play', 13);
      fill(b, lead, h('span', { 'aria-hidden': on ? 'true' : null, text: edit ? 'Edit' : 'Play' }), state);
    }
  }
  function startPlace(type) {
    E.place = type;
    if (type && !E.edit) setEdit(true);
    renderEditBar();
    // what a click does now is said on the stage while placing lasts
    if (type) {
      const t = E.d && E.d.types.find((x) => x.type === type);
      status(`Placing ${t ? t.label : type} · click the stage · Shift keeps placing · Esc`, { sticky: true });
    } else unstick();
    for (const b of body.querySelectorAll('.echip')) b.setAttribute('aria-pressed', String(Boolean(type) && b.getAttribute('data-type') === type));
    ov.style.cursor = type ? 'crosshair' : 'default';
  }
  function loop() {
    cancelAnimationFrame(raf);
    const tick = () => {
      if (E.edit) readController();
      paintOverlay();
      if (E.edit) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }
  // This belongs to the paused editor only. Wait for neutral on both sides of a handoff to avoid applying
  // a held jump to the editor or sending Start to the game. One action per press except held direction steps.
  let controller = null;
  function clearPad() {
    if (!controller) return;
    controller = null;
    if (statusPill.classList.contains('epadbar')) {
      unstick();
      statusPill.classList.remove('epadbar');
    }
    stageUi?.box.querySelector('.pad-field')?.classList.remove('pad-field');
  }
  for (const event of ['pointerdown', 'pointermove', 'keydown']) document.addEventListener(event, clearPad, true);
  // Use the same field eligibility and live values as an agent preview, in the order chosen by the game.
  function padFields() {
    const sel = selRec();
    if (!sel) return [];
    const fields = proposalFields();
    const { values, rest } = menuRows(sel.rec, sel.t);
    return [...values, ...rest].filter((p) => Object.hasOwn(fields, p.path) &&
      (p.type !== 'color' || palette(p.default, fields[p.path].value).length > 1))
      .map((p) => ({ ...p, value: fields[p.path].value }));
  }
  function padHint(c, action = '') {
    const fields = padFields();
    const p = fields.find((f) => f.path === c.field);
    const value = p?.options?.find((o) => o.value === p.value)?.label ?? p?.value;
    const info = p ? p.label + '  ' + value + (p.unit ? ' ' + p.unit : '') : '';
    const caps = selCaps();
    const tools = caps && (caps.move.ok || caps.rotate.ok || caps.scale.ok);
    const hints = [['A', E.sel ? 'Next' : 'Select'], tools && ['LB/RB', 'Tool'], fields.length && ['LT/RT', 'Property'],
      (p || tools) && ['D-pad', 'Adjust'], ['X/Y', 'Undo/redo'], E.sel && ['B', 'Clear'], ['Start', 'Play']].filter(Boolean);
    status('', { sticky: true });
    statusPill.classList.add('epadbar');
    fill(statusPill, ic('gamepad', 16), action || info ? h('b', { text: [action, info].filter(Boolean).join(' · ') }) : null,
      hints.map(([key, label]) => h('span', {}, h('strong', { text: key }), label)));
    for (const row of stageUi?.own.props || []) row.r.el.classList.toggle('pad-field', row.p.path === p?.path);
    placeStatus();
  }
  function adjustField(p, dir) {
    const cycle = (list, v) => list[(list.indexOf(v) + dir + list.length) % list.length];
    let v = p.value;
    if (p.type === 'select') v = cycle(p.options.map((o) => o.value), v);
    else if (p.type === 'boolean') v = dir > 0;
    else if (p.type === 'color') v = cycle(controller.samples, v.slice(0, 7).toLowerCase()) + v.slice(7);
    else {
      const step = p.step > 0 ? p.step : p.type === 'int' ? 1 : p.max > p.min ? (p.max - p.min) / 100 : 0.1;
      v = clampN(Number((v + dir * step).toPrecision(12)), p.min, p.max);
    }
    if (v !== p.value) entityOp(E.sel, { props: { [p.path]: v } }, true);
  }
  function readController() {
    const pad = !drag && !press && !isBusy() && !E.place && !document.hidden && document.hasFocus() &&
      !typing(document.activeElement) && snapPop.hidden && placePop.hidden && host.editorPad?.();
    if (!pad) return clearPad();
    const left = pad.axes[0] ?? 0;
    const up = pad.axes[1] ?? 0;
    const pressed = pad.buttons.map((b) => b.pressed || b.value > 0.5);
    const clear = !pressed.some(Boolean) && !pad.axes.some((a) => Math.abs(a) > 0.3);
    if (!controller || controller.index !== pad.index) {
      clearPad();
      controller = { index: pad.index, armed: clear, leaving: false, prev: pressed, direction: null, repeat: 0 };
      return;
    }
    const c = controller;
    if (c.leaving) {
      if (clear) setEdit(false);
      return;
    }
    if (!c.armed) { c.armed = clear; c.prev = pressed; return; }
    const last = c.prev;
    c.prev = pressed;
    const hit = (i) => pressed[i] && !last[i];
    if (hit(9)) {
      c.leaving = true;
      statusPill.classList.remove('epadbar');
      return status('Release controls to play');
    }
    if (hit(2) || hit(3)) {
      if (hit(2)) undo(); else redo();
      return padHint(c, statusPill.textContent);
    }
    if (hit(1)) {
      c.field = null;
      select(null);
      return padHint(c);
    }
    if (hit(6) || hit(7)) {
      const fields = padFields();
      if (!fields.length) return padHint(c);
      const i = fields.findIndex((p) => p.path === c.field);
      const p = fields[((i < 0 && hit(6) ? 0 : i) + (hit(6) ? -1 : 1) + fields.length) % fields.length];
      c.field = p?.path;
      if (p?.type === 'color') c.samples = palette(p.default, p.value);
      return padHint(c);
    }
    if (hit(0) || hit(4) || hit(5)) {
      c.field = null;
      if (hit(0) || !E.sel) {
        const ids = outlinesNow().filter((o) => o.center.x >= 0 && o.center.x <= host.frameEl.offsetWidth && o.center.y >= 0 && o.center.y <= host.frameEl.offsetHeight).map((o) => o.id);
        if (!ids.length) return status('No objects in view');
        stack = null;
        openMenu(ids[(ids.indexOf(E.sel) + 1) % ids.length]);
        const next = selCaps();
        if (!next?.[E.tool]?.ok) setTool(['move', 'rotate', 'scale'].find((k) => next?.[k].ok) || 'select');
        return padHint(c);
      }
      const caps = selCaps();
      const tools = ['move', 'rotate', 'scale'].filter((id) => caps?.[id].ok);
      if (!tools.length) return padHint(c, caps?.deny || 'Select only');
      const j = tools.indexOf(E.tool);
      setTool(tools[j < 0 ? 0 : (j + (hit(4) ? -1 : 1) + tools.length) % tools.length]);
      return padHint(c);
    }
    const key = pressed[12] ? 'ArrowUp' : pressed[13] ? 'ArrowDown' : pressed[14] ? 'ArrowLeft' : pressed[15] ? 'ArrowRight'
      : Math.abs(left) > Math.max(Math.abs(up), 0.55) ? (left < 0 ? 'ArrowLeft' : 'ArrowRight') : Math.abs(up) > 0.55 ? (up < 0 ? 'ArrowUp' : 'ArrowDown') : null;
    const now = performance.now();
    const repeat = key === c.direction;
    c.direction = key;
    if (!key || (repeat && now < c.repeat)) return;
    c.repeat = now + (repeat ? 95 : 380);
    if (!E.sel) return padHint(c);
    if (c.field) {
      const p = padFields().find((f) => f.path === c.field);
      if (p) adjustField(p, arrows[key][0] - arrows[key][1]);
    } else nudge(key, false, false);
    padHint(c);
  }
  function outlinesNow() {
    const e = ed();
    if (!e || !hasEntities() || typeof e.outlines !== 'function') return [];
    try {
      return e.outlines();
    } catch {
      return [];
    }
  }

  // ------------------------------------------------------------------------------------------ the gizmos
  // One implementation for the window and the game's own Edit mode: plugin/kit/editor-gizmo.js (host.gizmo).
  const GZ = host.gizmo;
  const { G, fmtN } = GZ;
  const typeOf = (o) => (E.d ? E.d.types.find((x) => x.type === o.type) : null);
  /** Game page pixels and the gameplay plane, as the gizmo module sees them. */
  const gview = {
    get plane() { return E.d?.view?.plane; },
    toScreen: (w) => {
      const e = ed();
      return e ? e.toScreen(w) : null;
    },
    toWorld: (q) => {
      const e = ed();
      return e ? e.toWorld(q) : null;
    },
    toOv: (q) => toOv(q),
    scale: () => scale(),
  };
  const secondAxis = () => GZ.secondAxis(gview.plane);
  /** The parts the selected thing allows with the current tool. */
  function gizmoParts(o) {
    const t = typeOf(o);
    return t ? GZ.gizmoParts(E.tool, t.transform || {}, Boolean(o.locked)) : [];
  }
  /** World or local axes for a tool: scaling is always local; a move limited to x or y keeps world axes. */
  function useLocal(o, tool) {
    const t = typeOf(o);
    return GZ.useLocal(tool, E.space, t ? t.transform : undefined);
  }
  function gizmoBasis(o, local = useLocal(o, E.tool)) {
    return GZ.gizmoBasis(o, local, gview);
  }
  /** Which gizmo part is under an overlay point. */
  function gizmoHit(o, p) {
    const parts = gizmoParts(o);
    return parts.length ? GZ.gizmoHit(parts, o, gizmoBasis(o), p, gview) : null;
  }
  function drawGizmo(g, o) {
    const parts = gizmoParts(o);
    if (!parts.length) return;
    // while dragging, the axes the drag began with (` mid-drag does not swap them under the pointer)
    const b = drag && drag.basis && drag.id === o.id ? gizmoBasis(o, drag.basis.local) : gizmoBasis(o);
    GZ.drawGizmo(g, { parts, o, b, tool: E.tool, live: drag && drag.part ? drag.part : E.gizmoHover, drag }, gview);
  }

  // ------------------------------------------------------------------------------------------ the overlay
  function paintOverlay() {
    const dpr = window.devicePixelRatio || 1;
    const W = host.gbox.clientWidth;
    const H = host.gbox.clientHeight;
    if (ov.width !== Math.round(W * dpr) || ov.height !== Math.round(H * dpr)) {
      ov.width = Math.round(W * dpr);
      ov.height = Math.round(H * dpr);
    }
    const g = ov.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    if (!E.edit || !hasEntities()) return;
    const accent = theme().accent || DEF_COLOR;
    const types = new Map(E.d.types.map((t) => [t.type, t]));
    const all = outlinesNow();
    // outlines fade in as Edit mode starts
    const fadeIn = Math.min(1, (performance.now() - (E.editAt || 0)) / 180);
    const poly = (o) => {
      g.beginPath();
      (o.ring || o.corners).forEach((c, i) => {
        const p = toOv(c);
        if (i) g.lineTo(p.x, p.y);
        else g.moveTo(p.x, p.y);
      });
      g.closePath();
    };
    if (E.snap.grid) drawWorldGrid(g, all, accent);
    else if (drag && drag.snapGrid) drawGrid(g, drag.snapGrid, accent);
    g.lineWidth = 1;
    for (const o of all.slice(0, 600)) {
      if (o.id === E.sel || o.id === E.hover) continue;
      g.strokeStyle = (types.get(o.type) || {}).color || DEF_COLOR;
      g.globalAlpha = 0.38 * fadeIn;
      poly(o);
      g.stroke();
    }
    g.globalAlpha = 1;
    const hov = all.find((o) => o.id === E.hover);
    if (hov && hov.id !== E.sel && !drag) {
      g.setLineDash([5, 4]);
      g.strokeStyle = accent;
      g.lineWidth = 1.5;
      poly(hov);
      g.stroke();
      g.setLineDash([]);
      label(g, hov, types, 'rgba(13,14,18,.82)');
    }
    const sel = all.find((o) => o.id === E.sel);
    if (sel) {
      g.strokeStyle = 'rgba(255,255,255,.95)';
      g.lineWidth = 4;
      poly(sel);
      g.stroke();
      g.strokeStyle = accent;
      g.lineWidth = 2;
      poly(sel);
      g.stroke();
      if (!drag && !(stageUi && stageUi.id === sel.id && !stageUi.box.hidden)) label(g, sel, types, accent);
      if (E.tool === 'box') drawBoxHandles(g, sel, accent);
      else drawGizmo(g, sel);
    }
    if (drag && drag.measure && E.pointer) pill(g, drag.measure, E.pointer.x + 16, E.pointer.y + 18, 'rgba(13,14,18,.86)');
    if (E.place && E.pointer && !drag) {
      // the ghost: where the click will place one
      const t = types.get(E.place) || { label: E.place };
      const col = t.color || accent;
      g.beginPath();
      g.arc(E.pointer.x, E.pointer.y, 9, 0, Math.PI * 2);
      g.setLineDash([3, 3]);
      g.strokeStyle = col;
      g.lineWidth = 1.5;
      g.stroke();
      g.setLineDash([]);
      g.beginPath();
      g.arc(E.pointer.x, E.pointer.y, 2.5, 0, Math.PI * 2);
      g.fillStyle = col;
      g.fill();
      pill(g, `+ ${t.label}`, E.pointer.x + 14, E.pointer.y + 14, col);
    }
  }
  function drawBoxHandles(g, sel, accent) {
    for (const hd of handles(sel)) {
      const c = toOv(hd.at);
      if (hd.kind === 'rotate') {
        const m = toOv(hd.from);
        g.beginPath();
        g.moveTo(m.x, m.y);
        g.lineTo(c.x, c.y);
        g.strokeStyle = accent;
        g.lineWidth = 1.5;
        g.stroke();
        g.beginPath();
        g.arc(c.x, c.y, HANDLE / 2 + 1.5, 0, Math.PI * 2);
        g.fillStyle = accent;
        g.fill();
        g.lineWidth = 2;
        g.strokeStyle = '#fff';
        g.stroke();
      } else {
        g.beginPath();
        if (g.roundRect) g.roundRect(c.x - HANDLE / 2, c.y - HANDLE / 2, HANDLE, HANDLE, 2);
        else g.rect(c.x - HANDLE / 2, c.y - HANDLE / 2, HANDLE, HANDLE);
        g.fillStyle = '#fff';
        g.fill();
        g.strokeStyle = accent;
        g.lineWidth = 1.5;
        g.stroke();
      }
    }
  }
  /** A small rounded tag on the stage (labels, measurements, the ghost's name). */
  function pill(g, text, x, y, bg) {
    g.font = '600 11px system-ui, sans-serif';
    const w = g.measureText(text).width + 14;
    const px = Math.max(2, Math.min(x, host.gbox.clientWidth - w - 2));
    const py = Math.max(2, Math.min(y, host.gbox.clientHeight - 22));
    g.fillStyle = bg;
    g.beginPath();
    if (g.roundRect) g.roundRect(px, py, w, 20, 10);
    else g.rect(px, py, w, 20);
    g.fill();
    g.fillStyle = '#fff';
    g.fillText(text, px + 7, py + 14);
  }
  function label(g, o, types, bg) {
    const t = types.get(o.type) || { label: o.type };
    const text = `${o.label || `${t.label} ${o.id}`}`;
    const top = o.corners.map(toOv).reduce((a, b) => (b.y < a.y ? b : a));
    g.font = '600 11px system-ui, sans-serif';
    const w = g.measureText(text).width + 14;
    pill(g, text, top.x - w / 2, top.y - 30, bg);
  }
  /** Grid lines in world units through the view (they follow a 3D plane too); every fifth line stronger. */
  function gridLines(g, x0, x1, y0, y1, step, accent, fade) {
    const e = ed();
    if (!e) return;
    g.lineWidth = 1;
    g.strokeStyle = accent;
    const line = (a, b, alpha) => {
      const p = e.toScreen(a);
      const q = e.toScreen(b);
      if (!p || !q) return;
      const pa = toOv(p);
      const qa = toOv(q);
      g.globalAlpha = alpha;
      g.beginPath();
      g.moveTo(pa.x, pa.y);
      g.lineTo(qa.x, qa.y);
      g.stroke();
    };
    for (let x = Math.ceil(x0 / step) * step; x <= x1 + 1e-9; x += step) line({ x, y: y0 }, { x, y: y1 }, fade(x, true));
    for (let y = Math.ceil(y0 / step) * step; y <= y1 + 1e-9; y += step) line({ x: x0, y }, { x: x1, y }, fade(y, false));
    g.globalAlpha = 1;
  }
  function drawWorldGrid(g, all, accent) {
    if (!all.length) return;
    let step = moveStep();
    const xs = all.flatMap((o) => [o.world.x - o.world.w / 2, o.world.x + o.world.w / 2]);
    const ys = all.flatMap((o) => [o.world.y - o.world.h / 2, o.world.y + o.world.h / 2]);
    const pad = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 0.15;
    const x0 = Math.min(...xs) - pad;
    const x1 = Math.max(...xs) + pad;
    const y0 = Math.min(...ys) - pad;
    const y1 = Math.max(...ys) + pad;
    while ((x1 - x0) / step > 160 || (y1 - y0) / step > 160) step *= 2;
    const major = (v) => Math.abs(Math.round(v / step) % 5) === 0;
    gridLines(g, x0, x1, y0, y1, step, accent, (v) => (major(v) ? 0.34 : 0.16));
  }
  /** The snap grid around what is being dragged (when the full grid is off). */
  function drawGrid(g, { x, y, step }, accent) {
    if (!step) return;
    const n = 6;
    const cx = Math.round(x / step) * step;
    const cy = Math.round(y / step) * step;
    gridLines(g, cx - n * step, cx + n * step, cy - n * step, cy + n * step, step, accent, (v, isX) => 0.28 * (1 - Math.abs((v - (isX ? cx : cy)) / step) / (n + 1)));
  }
  /** The box tool's handles in game-page pixels: resize corners/edges and the rotate knob. */
  function handles(o) {
    const t = typeOf(o);
    if (!t || o.locked) return [];
    return GZ.boxHandles(o, t.transform || {}, scale());
  }
  function handleAt(q) {
    if (!E.sel) return null;
    const o = outlinesNow().find((x) => x.id === E.sel);
    if (!o) return null;
    const s = scale();
    for (const hd of handles(o)) if (Math.hypot(hd.at.x - q.x, hd.at.y - q.y) * s <= HANDLE + 3) return hd;
    return null;
  }
  const cursorFor = (hd, o) => GZ.handleCursor(hd, o);
  const flips = (ev) => Boolean(ev && ev.shiftKey);
  const snapping = (kind, ev) => E.snap[kind].on !== flips(ev);

  // ------------------------------------------------------------------------------------------ pointer
  /**
   * The press on an object in progress: { id, p0, pointer, slop, moved, hid }. One that never travels `slop` px (3; 8
   * on touch) is a click, and opens the object's menu on release; one that travels is a drag (`hid`: the open menu
   * of that object was hidden for it and comes back when it ends).
   */
  let press = null;
  // Keep the exact point and front-to-back hits together. A second click cycles, but a drag must move the
  // currently chosen layer, even when another object covers it. Old kits return a single id only.
  let stack = null;
  function hitStack(e, q, tolerancePx) {
    const hit = call(() => e.pick(q, { tolerancePx, all: true }));
    const ids = hit?.ids || (hit?.id ? [hit.id] : []);
    return { ids, q, tolerancePx };
  }
  function layerList(id) {
    if (!stack || stack.ids.length < 2 || !stack.ids.includes(id)) return null;
    const { ids, q, tolerancePx } = stack;
    const names = new Map(sceneOrder().map((r) => [r.id, r]));
    const list = h('details', { class: 'om-layers' },
      h('summary', { title: 'Click the same spot again to cycle through these objects' },
        ic('frames', 14), `${ids.length} objects here`, h('span', { text: `${ids.indexOf(id) + 1}/${ids.length}` }), ic('chev', 12)),
      h('div', { class: 'om-hits' }, ids.map((other) => {
        const item = names.get(other);
        if (!item) return null;
        const label = item.label || item.id;
        return h('button', { type: 'button', 'data-layer': other, 'aria-pressed': String(id === other), title: label + ' · ' + item.id, on: {
          mouseenter: () => { E.hover = other; mirrorHover(); },
          mouseleave: () => { if (E.hover === other) { E.hover = null; mirrorHover(); } },
          click: () => {
            list.open = false;
            E.hover = null;
            mirrorHover();
            const next = hitStack(ed(), q, tolerancePx);
            if (!next.ids.includes(other)) {
              stack = null;
              redrawObject(id);
              return status('This object moved. Pick again.');
            }
            stack = next;
            openMenu(other);
            ov.focus({ preventScroll: true });
          },
        } }, id === other ? ic('check', 13) : swatch(typeFor(item), true), h('span', { text: label }), h('small', { text: typeFor(item).label }));
      })));
    list.addEventListener('toggle', () => {
      placeStageUi();
      if (!statusPill.classList.contains('off')) placeStatus();
    });
    return list;
  }
  ov.addEventListener('pointerdown', (ev) => {
    if (!E.edit || ev.button !== 0) return;
    ev.preventDefault();
    // one press at a time: a second finger while one drags does nothing
    if (drag || press) return;
    // preventDefault keeps focus where it was (a field or select would go on swallowing the tool keys): the stage takes it
    const act = /** @type {HTMLElement} */ (document.activeElement);
    if (act && act !== ov && act !== document.body && typeof act.blur === 'function') act.blur();
    ov.focus({ preventScroll: true });
    const e = ed();
    if (!e) return;
    const p = overlayPoint(ev);
    const q = toGame(p);
    if (E.place) {
      const w = e.toWorld(q);
      if (w) createAt(E.place, w);
      if (!ev.shiftKey) startPlace(null);
      return;
    }
    const selO = E.sel ? outlinesNow().find((x) => x.id === E.sel) : null;
    const part = selO && E.tool !== 'box' && E.tool !== 'select' ? gizmoHit(selO, p) : null;
    const hd = !part && E.tool === 'box' ? handleAt(q) : null;
    const slop = ev.pointerType === 'touch' ? 8 : 3;
    const hits = hitStack(e, q, 4 / scale());
    const i = hits.ids.indexOf(E.sel);
    const cycle = hits.ids.length > 1 && i >= 0 && stack && same(stack.ids, hits.ids)
      && Math.hypot(stack.q.x - q.x, stack.q.y - q.y) * scale() < slop + 1;
    const id = part || hd || (stack && i >= 0 && stack.ids.includes(E.sel)) ? E.sel : hits.ids[0];
    if (!id) {
      // empty ground: the menu closes and nothing is selected
      select(null);
      return;
    }
    // another object: its menu opens on release (a drag leaves it closed), the selection moves now
    if (E.menu && E.menu.id !== id) closeMenu();
    if (id !== E.sel) {
      selectQuiet(id);
      const hint = toolHint(selCaps());
      if (hint) status(hint);
    }
    press = { id, p0: p, pointer: ev.pointerId, slop, moved: false, hid: false, hits, next: cycle ? hits.ids[(i + 1) % hits.ids.length] : id };
    ov.setPointerCapture(ev.pointerId);
    const rec = call(() => e.entity(id));
    if (!rec) return;
    const t = E.d.types.find((x) => x.type === rec.type);
    const tf = (t && t.transform) || {};
    const w0 = e.toWorld(q);
    if (!w0 || rec.locked || !E.d.entities.set) return;
    if (part) {
      const o = outlinesNow().find((x) => x.id === id);
      const b = o ? gizmoBasis(o, useLocal(o, part[0] === 's' ? 'scale' : E.tool)) : null;
      drag = { id, kind: 'gizmo', part, rec, w0, tf, basis: b, moved: false, measure: null, snapGrid: null };
    } else if (hd) drag = { id, kind: hd.kind, hd, rec, w0, tf, moved: false, measure: null, snapGrid: null };
    else if ((E.tool === 'move' || E.tool === 'box') && tf.move) drag = { id, kind: 'move', rec, w0, tf, moved: false, measure: null, snapGrid: null };
    else return;
    // the steps and the start point hold for the whole drag
    drag.p0 = p;
    drag.ms = moveStep(t);
    drag.rs = rotStep(t);
    drag.pointer = ev.pointerId;
    E.busy += 1;
  });
  ov.addEventListener('pointermove', (ev) => {
    if (!E.edit || (drag && ev.pointerId !== drag.pointer)) return;
    const e = ed();
    if (!e) return;
    E.pointer = overlayPoint(ev);
    const q = toGame(E.pointer);
    if (press && !press.moved && Math.hypot(E.pointer.x - press.p0.x, E.pointer.y - press.p0.y) >= press.slop) press.moved = true;
    if (!drag) {
      if (press) return;
      if (E.place) {
        ov.style.cursor = 'crosshair';
        return;
      }
      const selO = E.sel ? outlinesNow().find((x) => x.id === E.sel) : null;
      const part = selO && E.tool !== 'box' && E.tool !== 'select' ? gizmoHit(selO, E.pointer) : null;
      if (part !== E.gizmoHover) E.gizmoHover = part;
      if (part) {
        if (E.hover) {
          E.hover = null;
          mirrorHover();
        }
        ov.style.cursor = part === 'ring' ? 'grab' : part === 'xy' ? 'move' : 'pointer';
        return;
      }
      const hd = E.tool === 'box' ? handleAt(q) : null;
      if (hd) {
        ov.style.cursor = cursorFor(hd, selO);
        return;
      }
      const r = call(() => e.pick(q, { tolerancePx: 4 / scale() }));
      const id = r && r.id;
      if (id !== E.hover) {
        E.hover = id;
        mirrorHover();
      }
      ov.style.cursor = id ? (E.tool === 'move' || E.tool === 'box' ? 'move' : 'pointer') : 'default';
      return;
    }
    // a click jitters a pixel or two: it opens the menu, it does not move (or snap) anything
    if (!drag.moved && drag.p0 && Math.hypot(E.pointer.x - drag.p0.x, E.pointer.y - drag.p0.y) < (press ? press.slop : 3)) return;
    const w = e.toWorld(q);
    if (!w) return;
    drag.moved = true;
    // the object's open menu gets out of the way of the drag
    if (press && !press.hid && stageUi && stageUi.id === drag.id) {
      stageUi.box.hidden = true;
      press.hid = true;
    }
    const patch = dragPatch(drag, w, ev);
    if (!patch) return;
    entityOp(drag.id, patch, false);
    drag.last = patch;
  });
  /** What a drag does to the entity: the patch for setEntity, plus what the pointer says (drag.measure). */
  function dragPatch(d, w, ev) {
    return GZ.dragPatch(d, w, {
      plane: gview.plane,
      snapMove: snapping('move', ev),
      snapRot: snapping('rotate', ev),
      snapScale: snapping('scale', ev),
      moveStep: d.ms || moveStep(),
      rotStepDeg: d.rs || rotStep(),
      scaleStep: E.snap.scale.step,
      pointer: E.pointer,
      alt: ev.altKey,
      ctrl: ev.ctrlKey,
    });
  }
  const endDrag = (ev) => {
    if (!press && !drag) return;
    if (ev && ev.pointerId !== (press ? press.pointer : drag.pointer)) return;
    const pr = press;
    press = null;
    const d = drag;
    if (d) {
      drag = null;
      E.busy = Math.max(0, E.busy - 1);
      if (d.moved && d.last) entityOp(d.id, d.last, true);
      else entityStart.delete(d.id);
      if (E.sub === 'scene') refreshInspector();
    }
    if (!pr) return;
    // the menu hidden for the drag is back, at the object's new place
    if (pr.hid && stageUi) {
      stageUi.box.hidden = false;
      placeStageUi();
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) stageUi.box.animate([{ opacity: 0 }, { opacity: 1 }], 140);
    }
    // a click: the object's menu opens (one that is open stays)
    if (ev && ev.type === 'pointerup' && !pr.moved) {
      const before = stack?.ids;
      stack = pr.hits.ids.length > 1 && pr.hits.ids.includes(pr.next) ? pr.hits : null;
      const refreshStack = (before || stack) && !same(before, stack?.ids);
      const was = E.menu?.id === pr.next;
      openMenu(pr.next);
      if (refreshStack && E.sel === pr.next && (was || pr.id === pr.next)) redrawObject(E.sel);
      if (stack) status(`${stack.ids.indexOf(pr.next) + 1} of ${stack.ids.length} · Click again to cycle`);
    } else if (pr.moved && stack) {
      stack = null;
      if (E.sel) redrawObject(E.sel);
    }
  };
  ov.addEventListener('pointerup', endDrag);
  ov.addEventListener('pointercancel', endDrag);
  ov.addEventListener('lostpointercapture', endDrag);
  ov.addEventListener('pointerleave', () => {
    E.pointer = null;
    if (!drag) E.gizmoHover = null;
    if (!drag && E.hover) {
      E.hover = null;
      mirrorHover();
    }
  });
  ov.addEventListener('dblclick', () => {
    if (stack) return;
    if (E.sel) {
      E.sub = 'scene';
      E.view = null;
      render();
      host.showTab(E.sub);
    }
  });
  ov.addEventListener('wheel', (ev) => ev.preventDefault(), { passive: false });

  // ------------------------------------------------------------------------------------------ the object menu
  // A click on an object in Edit mode (also a right-click, a tap and a long press) opens its menu: the items its type
  // declared (actions, and props to set right there), its other props, then what every object gets (Note about this,
  // Duplicate, Reset, Copy changes, Delete). menuRows gives the rows once; they are drawn three ways: the card beside
  // the object on the stage, the quick bar over it (its first actions) and the object's section at the top of the
  // Scene tab, which shows whenever an object is selected. What a click draws over the game, and whether it turns
  // the panel to the object, is the Menu control's setting (on the game, in the panel, both, or Auto by the size of
  // the game view): the owner's own choice, else the project's default, else the game's (describe().objectMenu).
  const GEO = host.menuGeo;
  const PLACES = ['auto', 'game', 'panel', 'both'];
  const PLACE_NAME = { auto: 'Auto', game: 'On the game', panel: 'In the panel', both: 'Both' };
  const PLACE_WORDS = { game: 'on the game', panel: 'in the panel', both: 'both' };
  const PLACE_LINE = { game: 'Beside the object you clicked.', panel: 'In Tweaks. Nothing covers the game.', both: 'A short bar on the game, the rest in Tweaks.' };
  /** The part of the menu drawn over the game: { kind: 'card' | 'bar', id, box, own: { controls, reads, knobRows, props }, std }, or null. */
  let stageUi = null;
  /** When the menu last opened: a right-click event that follows a long press or the Menu key is the same gesture. */
  let menuAt = 0;
  /** The Scene list row (its object's id) the keyboard came into the menu from; null: from the stage. Esc goes back there. */
  let menuFrom = null;
  /**
   * While the card builds its rows: their controls, knob rows and readouts belong to it (a side panel redraw leaves
   * them alone, closing the card destroys them), not to the side panel.
   */
  let menuOwn = null;
  const ctlOwner = () => (menuOwn ? menuOwn.controls : controls);
  const readOwner = () => (menuOwn ? menuOwn.reads : panelReads);
  /** The stage: the game's frame sits in it, and so do the card and the quick bar (after the frame, in page order). */
  const stageEl = () => host.gbox.parentElement || host.gbox;

  // --------------------------------------------------------------------------- where the menu shows
  /** The owner's own choice and the project's default, from the window ({ own, project }: each a place or null). */
  let localPref = { own: null, project: null };
  const prefNow = () => (host.prefs ? host.prefs() : localPref);
  /** The default for this game and who set it: the project's (the agent), else the game's own, else Auto. */
  function defaultSetting() {
    const pr = prefNow();
    if (PLACES.includes(pr.project)) return { value: pr.project, by: 'agent' };
    const g = E.d ? E.d.objectMenu : null;
    return PLACES.includes(g) ? { value: g, by: 'game' } : { value: 'auto', by: null };
  }
  /** The setting in effect: the owner's choice, else the default. */
  const settingNow = () => (PLACES.includes(prefNow().own) ? prefNow().own : defaultSetting().value);
  /** The game view as the Auto rule measures it: the frame on the stage, the wider band beside it, the panel, full screen. */
  function viewNow() {
    const st = stageEl();
    const gb = host.gbox;
    return {
      frame: { w: gb.offsetWidth, h: gb.offsetHeight },
      margin: Math.max(gb.offsetLeft, st.clientWidth - gb.offsetLeft - gb.offsetWidth),
      panel: host.panelShowing ? host.panelShowing() : true,
      fullscreen: host.fullscreen ? host.fullscreen() : false,
    };
  }
  /** Where a click shows the menu now: { place, auto, unfold }. */
  function placeNow(setting = settingNow()) {
    // Explicitly hiding Properties is different from folding the mobile sheet. Never reopen it on a pick.
    if (host.panelHidden() && (setting === 'panel' || setting === 'both')) {
      return { place: setting === 'panel' ? 'panel' : 'game', auto: false, unfold: false };
    }
    return GEO.place({ setting, ...viewNow() });
  }
  // The eye and the placement control write one preference. Turning the card off leaves the gizmo and selection live.
  function toggleCard() {
    const show = placeNow().place === 'panel';
    pickPlace(show ? 'game' : 'panel');
    if (show && E.sel && !E.menu) openMenu(E.sel);
  }

  // the Menu control's popover: one radio group, opened from the toolbar or from a menu's head
  const placeDiagram = (kind) => {
    const svg = sv('svg', { class: 'd', width: 34, height: 24, viewBox: '0 0 34 24', 'aria-hidden': 'true' });
    const rect = (x, y, w, hh, rx, on, dash) => sv('rect', { x, y, width: w, height: hh, rx, fill: on ? 'currentColor' : 'none', stroke: on ? null : 'currentColor', 'stroke-width': on ? null : dash ? 1.2 : 1.5, 'stroke-dasharray': dash ? '2 2' : null });
    svg.append(rect(1, 1, 32, 22, 3, false, false), sv('path', { d: 'M23 1V23', stroke: 'currentColor', 'stroke-width': 1.5, fill: 'none' }));
    if (kind === 'auto') svg.append(rect(12, 6, 8, 12, 1.5, false, true), rect(25.5, 4.5, 5, 15, 1, false, true));
    if (kind === 'game') svg.append(rect(12, 6, 8, 12, 1.5, true));
    if (kind === 'both') svg.append(rect(6, 6, 12, 4, 1.5, true));
    if (kind === 'panel' || kind === 'both') svg.append(rect(25.5, 4.5, 5, 15, 1, true));
    return svg;
  };
  const placeOpts = PLACES.map((id) => {
    const small = h('small');
    return { id, small, btn: h('button', { class: 'om-opt', type: 'button', role: 'radio', 'data-place': id, on: { click: () => pickPlace(id) } }, placeDiagram(id), h('b', { text: PLACE_NAME[id] }), small) };
  });
  const placeFoot = h('p', { class: 'om-pop-foot' });
  const placeGroup = h('div', { role: 'radiogroup', 'aria-label': 'Where it shows' }, placeOpts.map((o) => o.btn));
  // arrows move along the radios and pick, as in any radio group
  placeGroup.addEventListener('keydown', (ev) => {
    const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[ev.key];
    const i = placeOpts.findIndex((o) => o.btn === document.activeElement);
    if (!d || i < 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    const next = placeOpts[(i + d + placeOpts.length) % placeOpts.length];
    next.btn.focus();
    pickPlace(next.id);
  });
  const placePop = h('div', { class: 'om-pop', role: 'dialog', 'aria-label': "Where an object's menu shows", hidden: true }, h('div', { class: 'om-pop-title', text: 'Object menu' }), placeGroup, placeFoot);
  /** The button the popover was opened from (the toolbar's, or a menu head's). */
  let placeAnchor = null;
  /** The control and its popover say the setting in effect, what Auto gives now, and the default with who set it. */
  function paintPlace() {
    const set = settingNow();
    const auto = placeNow('auto').place;
    const on = placeNow().place !== 'panel';
    if (cardToggle.getAttribute('aria-pressed') !== String(on)) {
      fill(cardToggle, ic(on ? 'eye' : 'eyeoff', 15));
      cardToggle.setAttribute('aria-pressed', String(on));
      cardToggle.title = on ? 'Hide selection card' : 'Show selection card';
    }
    fill(placeBtn, ic('rail', 14), h('span', { class: 't', text: 'Menu' }), h('b', { text: PLACE_NAME[set] }), ic('chev', 11, 'chev'));
    placeBtn.title = `Where an object's menu shows: ${PLACE_NAME[set]}${set === 'auto' ? ` (now ${PLACE_WORDS[auto]})` : ''}`;
    placeBtn.setAttribute('aria-label', `Object menu placement: ${PLACE_NAME[set]}${set === 'auto' ? `, now ${PLACE_WORDS[auto]}` : ''}`);
    if (placePop.hidden) return;
    for (const o of placeOpts) {
      o.btn.setAttribute('aria-checked', String(o.id === set));
      o.btn.setAttribute('tabindex', o.id === set ? '0' : '-1');
      o.small.textContent = o.id === 'auto' ? `By the game view's size. Now: ${PLACE_WORDS[auto]}.` : PLACE_LINE[o.id];
    }
    const def = defaultSetting();
    placeFoot.textContent = `Your choice, kept on this computer. The default for this game is ${PLACE_NAME[def.value]}${def.by ? ` (set by ${def.by === 'agent' ? 'your agent' : 'the game'})` : ''}.`;
  }
  /** A pick applies at once and is saved by the window; the row of the default clears the owner's own choice. */
  function pickPlace(id) {
    const own = id === defaultSetting().value ? null : id;
    if (own !== (prefNow().own || null)) {
      if (host.setPref) host.setPref(own);
      else localPref = { ...localPref, own };
    }
    prefsChanged();
  }
  /** The owner's choice or the default changed (a pick here, or the window's poll): the control and an open menu follow. */
  function prefsChanged() {
    paintPlace();
    syncMenu();
  }
  function openPlacePop(anchor) {
    placeAnchor = anchor;
    const root = host.gbox.closest('.app') || document.body;
    if (placePop.parentElement !== root) root.append(placePop);
    placePop.hidden = false;
    placeBtn.setAttribute('aria-expanded', 'true');
    if (anchor !== placeBtn) anchor.setAttribute('aria-expanded', 'true');
    paintPlace();
    // under the button it was opened from (over it when there is no room), inside the window
    const a = anchor.getBoundingClientRect();
    const r = root.getBoundingClientRect();
    const w = placePop.offsetWidth;
    const hh = placePop.offsetHeight;
    let y = a.bottom - r.top + 10;
    if (y + hh > r.height - 8) y = Math.max(8, a.top - r.top - hh - 10);
    placePop.style.left = `${Math.round(Math.max(8, Math.min(a.left - r.left, r.width - w - 8)))}px`;
    placePop.style.top = `${Math.round(y)}px`;
    (placeOpts.find((o) => o.btn.getAttribute('aria-checked') === 'true') || placeOpts[0]).btn.focus();
  }
  function closePlacePop(back = true) {
    if (placePop.hidden) return;
    placePop.hidden = true;
    placeBtn.setAttribute('aria-expanded', 'false');
    const from = placeAnchor;
    placeAnchor = null;
    if (from && from !== placeBtn) from.removeAttribute('aria-expanded');
    if (back) (from && from.isConnected ? from : placeBtn).focus();
  }
  // a press anywhere else closes it
  document.addEventListener('pointerdown', (ev) => {
    if (!placePop.hidden && !placePop.contains(ev.target) && !(placeAnchor && placeAnchor.contains(ev.target))) closePlacePop(false);
  }, true);
  /** The placement button in a menu's head: a second door to the one control. */
  const placeIbtn = () => h('button', { class: 'om-ibtn', type: 'button', title: 'Where this menu shows', 'aria-label': 'Where this menu shows', 'aria-haspopup': 'dialog', 'data-fk': 'om-where', on: { click: (ev) => (placePop.hidden ? openPlacePop(ev.currentTarget) : closePlacePop(true)) } }, ic('rail', 15));

  // --------------------------------------------------------------------------- the rows
  /** What the object's items may do now: { item: true | reason }; {} from a kit that declares none. */
  function itemsLegalOf(id) {
    const e = ed();
    if (!e || typeof e.itemsLegal !== 'function') return {};
    try {
      return e.itemsLegal(id) || {};
    } catch {
      return {};
    }
  }
  const legalOf = (map, item) => (map[item] === undefined || map[item] === true ? true : String(map[item] || 'Not possible right now'));
  /**
   * The menu's rows for an object, once for all three drawings: { actions (the first six, in the order they show:
   * ungrouped first, then each group, a danger item last in its group), folded (the rest), hints (the hint shows
   * under the label: four actions or fewer), values (the props to set right there: the declared value rows, or every
   * prop when the type declares no items), rest (the props no value row lists), panel (the panel a type's `menu`
   * names, in place of values and rest), std (what every object gets) }.
   */
  function menuRows(rec, t) {
    const items = Array.isArray(t.items) ? t.items.filter(isObj) : [];
    const declared = items.filter((it) => typeof it.id === 'string' && typeof it.label === 'string');
    const groups = new Map([['', []]]);
    for (const it of declared) {
      const g = typeof it.group === 'string' ? it.group : '';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(it);
    }
    const actions = [...groups].flatMap(([g, list]) => [...list.filter((it) => !it.danger), ...list.filter((it) => it.danger)].map((it) => ({ ...it, group: g })));
    const props = Array.isArray(t.props) ? t.props : [];
    const values = items.filter((it) => typeof it.prop === 'string').map((it) => {
      const pr = props.find((x) => x.path === it.prop);
      return pr && typeof it.label === 'string' ? { ...pr, label: it.label } : pr;
    }).filter(Boolean);
    const listed = new Set(values.map((x) => x.path));
    return {
      actions: actions.slice(0, 6),
      folded: actions.slice(6),
      hints: declared.length <= 4,
      values: items.length ? values : props,
      rest: items.length ? props.filter((x) => !listed.has(x.path)) : [],
      panel: t.menu && E.d ? E.d.panels.find((x) => x.id === t.menu) || null : null,
      std: stdItems(rec, t),
    };
  }
  /**
   * What every object gets, in order: { id, icon, label, title, off (why it is disabled, or null), wide, danger, key }.
   * Duplicate and Delete are left out for a type that never can; Note about this needs the window's note editor.
   */
  function stdItems(rec, t) {
    const info = E.ents.get(rec.id);
    const c = info ? changeOf(rec.id, info) : null;
    const added = Boolean(c && c.op === 'create');
    const changed = Boolean(c) || E.ran.some((r) => resolve(r.id) === rec.id);
    const locked = rec.locked ? 'Locked' : null;
    return [
      comparisonOf(rec) ? { id: 'compare', icon: 'frames', label: 'Compare versions', wide: true, title: 'Switch versions on this paused frame', off: null } : null,
      host.workshop?.linked(rec.id) ? { id: 'workshop', icon: 'grid', label: 'Open in Workshop', wide: true, title: 'Inspect this object in another tab. The game stays here.', off: null } : null,
      host.noteAbout ? { id: 'note', icon: 'chat', label: 'Note about this', key: host.noteKey || 'F2', wide: true, title: 'Snap the frame and write a note about this object', off: null } : null,
      t.duplicate ? { id: 'duplicate', icon: 'frames', label: 'Duplicate', title: `Duplicate (${modKey('D')})`, off: locked } : null,
      { id: 'reset', icon: 'undo', label: 'Reset', title: 'Put it back as this build loaded it', off: locked || (added ? 'Added in this session: delete it instead' : changed ? null : 'No edits to this object yet') },
      { id: 'copy', icon: 'copy', label: 'Copy changes', title: 'Copy what you changed on this object, as text for your agent', off: changed ? null : 'No edits to this object yet' },
      t.remove ? { id: 'delete', icon: 'trash', label: 'Delete', title: 'Delete (Del)', off: locked, danger: true } : null,
    ].filter(Boolean);
  }
  /** The panel a type's `menu` names, drawn in an object's menu (its rows belong to whoever is building: the card, or the side panel). */
  function menuPanel(panel) {
    panelNow = `menu:${panel.id}`;
    const parsed = parsePanel(panel.source);
    return h('div', { class: 'ep-stack' }, parsed.doc && Array.isArray(parsed.doc.items) ? parsed.doc.items.map((it, i) => panelItem(it, `items[${i}]`, parsed.inactive)).filter(Boolean) : h('p', { class: 'eerr', text: `The panel "${panel.id}" could not be read.` }));
  }
  /** Item rows on screen: { id (the object), item, el, legal: as last painted, paint(legal) }. They follow the game's legal(). */
  const itemEls = new Set();
  let itemSeq = 0;
  /** Read again what the items on screen may do, and enable or disable them (four times a second while some show). */
  function refreshItemsLegal() {
    for (const x of itemEls) if (!x.el.isConnected) itemEls.delete(x);
    if (!itemEls.size) return;
    const maps = new Map();
    for (const x of itemEls) {
      if (!maps.has(x.id)) maps.set(x.id, itemsLegalOf(x.id));
      const now = legalOf(maps.get(x.id), x.item);
      if (now === x.legal) continue;
      x.legal = now;
      x.paint(now);
    }
  }
  /**
   * One action item as a button: a row of the card or the section (the label, with its hint or the reason it cannot
   * run under it), or a button of the quick bar (`bar`). A disabled one stays focusable and says its reason again when
   * pressed. An item with params opens a small form under its row first.
   */
  function itemRow(rec, it, legal, { hints = true, bar = false } = {}) {
    const params = isObj(it.params) ? Object.keys(it.params) : [];
    const label = `${it.label}${params.length && !/(…|\.\.\.)$/.test(it.label) ? '…' : ''}`;
    const sid = `om-why-${++itemSeq}`;
    const why = h(bar ? 'span' : 'small', { id: sid, class: bar ? 'sr' : null });
    const btn = h('button', { class: (bar ? 'om-qbtn' : 'om-item') + (it.danger ? ' danger' : ''), type: 'button', 'data-item': it.id, 'data-fk': `om-item-${it.id}` },
      ic(it.danger ? 'alert' : 'bolt', 15),
      bar ? [label, why] : h('span', null, h('b', { text: label }), why),
      !bar && it.whilePaused === false ? h('span', { class: 'om-note', title: 'What it does shows while the game runs: press Step (.), or go back to Play', text: 'on Play' }) : null);
    const state = { id: rec.id, item: it.id, el: btn, legal: null, paint: null };
    state.paint = (ok) => {
      const no = ok === true ? null : ok;
      if (no) btn.setAttribute('aria-disabled', 'true');
      else btn.removeAttribute('aria-disabled');
      const under = no || (!bar && hints ? it.hint || '' : '');
      why.textContent = under;
      why.hidden = !under;
      if (under) btn.setAttribute('aria-describedby', sid);
      else btn.removeAttribute('aria-describedby');
      const tip = bar ? no || it.hint : no || hints ? null : it.hint;
      if (tip) btn.title = tip;
      else btn.removeAttribute('title');
    };
    state.legal = legalOf(legal, it.id);
    state.paint(state.legal);
    itemEls.add(state);
    /** The item's form, under its row (one field per param). */
    let form = null;
    const openForm = () => {
      if (form && form.isConnected) return form.querySelector('input')?.focus();
      const fields = params.map((name) => [name, h('input', { class: 'etext', type: 'text', placeholder: String(it.params[name]), 'aria-label': name })]);
      const close = () => {
        form.remove();
        btn.focus();
      };
      const go = () => {
        const given = {};
        for (const [k, f] of fields) {
          if (f.value === '') continue;
          try {
            given[k] = JSON.parse(f.value);
          } catch {
            given[k] = f.value;
          }
        }
        close();
        runItem(rec.id, it, given);
      };
      form = h('div', { class: 'eact-form' }, h('b', { text: it.label }), fields.map(([name, f]) => h('div', { class: 'erow' }, h('div', { class: 'elabel' }, h('span', { class: 'elabel-text', text: name })), f)),
        h('div', { class: 'ectl' }, h('span', { class: 'grow' }), h('button', { class: 'btn btn-sm btn-ghost', type: 'button', on: { click: close } }, 'Cancel'), h('button', { class: 'btn btn-sm', type: 'button', on: { click: go } }, 'Run')));
      // Enter runs, Esc closes the form only
      form.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') {
          ev.preventDefault();
          go();
        } else if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          close();
        }
      });
      btn.after(form);
      fields[0][1].focus();
    };
    btn.addEventListener('click', () => {
      if (state.legal !== true) return status(state.legal);
      if (!params.length) return runItem(rec.id, it, {});
      // the quick bar has no room for a form: the item's row in the panel has
      if (!bar) return openForm();
      showSection();
      const twin = body.querySelector(`.om-obj .om-item[data-item="${CSS.escape(it.id)}"]`);
      if (twin) {
        twin.focus();
        twin.click();
      }
    });
    return btn;
  }
  /** The declared actions as rows: ungrouped ones, then each group under its heading; past six, a fold with the rest. */
  function itemsBlock(rec, t, rows, legal) {
    if (!rows.actions.length) return null;
    const byGroup = new Map();
    for (const it of rows.actions) {
      if (!byGroup.has(it.group)) byGroup.set(it.group, []);
      byGroup.get(it.group).push(it);
    }
    const one = (it) => itemRow(rec, it, legal, { hints: rows.hints });
    const key = `o:${t.type}:more`;
    const open = isOpen(key, false);
    return h('div', { class: 'om-items' },
      [...byGroup].map(([g, list]) => (g ? h('div', { role: 'group', 'aria-label': g }, h('div', { class: 'om-gh', text: g }), list.map(one)) : list.map(one))),
      rows.folded.length ? [
        h('button', { class: 'om-fold', type: 'button', 'aria-expanded': String(open), 'data-fk': 'om-fold-more', on: { click: () => { setOpen(key, !open, false); saveLayout(); redrawObject(rec.id); } } }, ic('chev', 12), 'More actions', h('span', { class: 'n', text: String(rows.folded.length) })),
        open ? rows.folded.map(one) : null,
      ] : null);
  }
  /**
   * The row of buttons every object gets (a wide one, then two by two). `paint()` draws it again when what is enabled
   * changed (Reset and Copy changes follow the object's changes), keeping the focus.
   */
  function stdBlock(rec, t) {
    const el = h('div', { class: 'om-std', role: 'group', 'aria-label': 'For every object' });
    let key = null;
    const paint = () => {
      const e = ed();
      const cur = e ? call(() => e.entity(rec.id)) : null;
      if (!cur) return;
      const list = stdItems(cur, t);
      const k = JSON.stringify(list.map((x) => [x.id, x.off]));
      if (k === key) return;
      key = k;
      K.keepFocus(el, () => fill(el, list.map((x) => h('button', {
        class: 'om-sbtn' + (x.wide ? ' wide' : '') + (x.danger ? ' danger' : ''), type: 'button', 'data-std': x.id, 'data-fk': `om-std-${x.id}`,
        title: x.off || x.title, 'aria-disabled': x.off ? 'true' : null,
        on: { click: (ev) => (x.off ? status(x.off) : runStd(rec.id, x.id, ev.currentTarget)) },
      }, ic(x.icon, 14), x.label, x.key ? h('span', { class: 'kbd', 'aria-hidden': 'true', text: x.key }) : null))));
    };
    paint();
    return { el, paint };
  }
  function runStd(id, what, btn) {
    if (what === 'compare') return compareVersions(id);
    if (what === 'workshop') return host.workshop?.open(id);
    if (what === 'note') return noteAbout(id);
    if (what === 'reset') return resetObject(id);
    if (what === 'copy') return copyObject(id, btn);
    E.sel = id;
    return what === 'duplicate' ? duplicateSel() : removeSel();
  }
  /** Arrow keys along a menu's rows (its items, value rows, folds and standard buttons); Home and End to its ends. */
  const rowStops = (root) => [...root.querySelectorAll('.om-item, .om-qbtn, .om-fold, .om-sbtn, .om-vals .erow')]
    .map((el) => (el.matches('button') ? el : el.querySelector('input:not([disabled]), button:not([disabled]), select:not([disabled]), textarea:not([disabled])')))
    .filter((el) => el && el.offsetParent !== null);
  function menuKeys(ev) {
    const bar = ev.currentTarget.classList.contains('om-quick');
    const step = { ArrowDown: 1, ArrowUp: -1, Home: -Infinity, End: Infinity, ...(bar ? { ArrowRight: 1, ArrowLeft: -1 } : {}) }[ev.key];
    // a text or number field keeps its own arrows; so does an item's form
    if (!step || ev.altKey || ev.ctrlKey || ev.metaKey || typing(ev.target) || ev.target.closest('.eact-form')) return;
    const stops = rowStops(ev.currentTarget);
    const rowOf = (el) => el.closest('.erow') || el;
    const i = stops.findIndex((el) => rowOf(el) === rowOf(ev.target));
    if (i < 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    stops[step === -Infinity ? 0 : step === Infinity ? stops.length - 1 : Math.max(0, Math.min(stops.length - 1, i + step))].focus();
  }

  // --------------------------------------------------------------------------- the card and the quick bar
  /** The card: the whole menu, beside the object. */
  function drawCard(rec, t) {
    const own = { controls: [], reads: [], knobRows: new Map(), props: [] };
    const rows = menuRows(rec, t);
    const fields = transformInputs(rec, t, true);
    const visible = (p) => !(p.readOnly && p.path === 'workshopView');
    rows.values = rows.values.filter(visible);
    rows.rest = rows.rest.filter(visible);
    // Keep the most relevant controls in reach. The inspector continues to show all properties.
    if (rows.values.length > 4) rows.rest.unshift(...rows.values.splice(4));
    const std = stdBlock(rec, t);
    const propRow = (pr) => {
      const r = row(pr, rec.props[pr.path], {
        live: (v) => entityOp(rec.id, { props: { [pr.path]: v } }, false),
        commit: (v) => entityOp(rec.id, { props: { [pr.path]: v } }, true),
      }, { key: `menu:${rec.id}:${pr.path}`, owner: own.controls });
      own.props.push({ p: pr, r, last: clone(rec.props[pr.path]) });
      return r.el;
    };
    const items = itemsBlock(rec, t, rows, itemsLegalOf(rec.id));
    let mid = [];
    menuOwn = own;
    try {
      // a type whose menu is a panel: the panel in place of the props
      if (rows.panel) mid = [menuPanel(rows.panel)];
      else {
        const key = `o:${t.type}:props`;
        const open = isOpen(key, false);
        mid = [
          rows.values.length ? h('div', { class: 'om-vals' }, rows.values.map(propRow)) : null,
          rows.rest.length ? h('button', { class: 'om-fold', type: 'button', 'aria-expanded': String(open), 'data-fk': 'om-fold-props', on: { click: () => { setOpen(key, !open, false); saveLayout(); redrawObject(rec.id); } } }, ic('chev', 12), 'Properties', h('span', { class: 'n', text: rows.values.length ? `${rows.rest.length} more` : String(rows.rest.length) })) : null,
          rows.rest.length && open ? h('div', { class: 'om-vals' }, rows.rest.map(propRow)) : null,
        ].filter(Boolean);
      }
    } finally {
      menuOwn = null;
    }
    const box = h('div', { class: 'om-card', role: 'dialog', 'aria-label': `${rec.label}, ${t.label}: actions and properties`, 'data-id': rec.id },
      h('div', { class: 'om-head' }, swatch(t), h('b', { class: 'om-name', text: rec.label }), rec.label === t.label ? null : h('span', { class: 'etype', text: t.label }), h('span', { class: 'grow' }),
        rec.locked ? h('span', { title: 'Locked: select only' }, ic('lock', 14)) : null,
        placeIbtn(),
        h('button', { class: 'om-ibtn', type: 'button', title: 'Close (Esc)', 'aria-label': 'Close', 'data-fk': 'om-x', on: { click: () => closeMenu(true) } }, ic('x', 15))),
      transformStrip(rec, t),
      fields.el,
      layerList(rec.id),
      items, items && mid.length ? h('div', { class: 'om-rule' }) : null,
      mid,
      h('div', { class: 'om-rule' }),
      std.el);
    box.addEventListener('keydown', menuKeys);
    return { kind: 'card', id: rec.id, box, own, std, fields };
  }
  /** The actions the quick bar holds: the first three that are not danger. */
  const barActions = (rows) => rows.actions.concat(rows.folded).filter((it) => !it.danger).slice(0, 3);
  /** The quick bar: the object's name and its first actions; the rest is in the panel. */
  function drawBar(rec, t) {
    const rows = menuRows(rec, t);
    const legal = itemsLegalOf(rec.id);
    const box = h('div', { class: 'om-quick', role: 'toolbar', 'aria-label': `${rec.label}, ${t.label}: quick actions`, 'data-id': rec.id },
      swatch(t, true), h('b', { class: 'om-name', text: rec.label }), h('span', { class: 'om-qsep' }),
      barActions(rows).map((it) => itemRow(rec, it, legal, { bar: true })),
      h('span', { class: 'om-qsep' }),
      h('button', { class: 'om-qbtn more', type: 'button', title: 'Everything else is in the panel (Enter)', 'aria-label': 'More in the panel', 'data-fk': 'om-more', on: { click: () => { showSection(); focusMenu(); } } }, ic('more', 15)));
    box.addEventListener('keydown', menuKeys);
    return { kind: 'bar', id: rec.id, box, own: { controls: [], reads: [], knobRows: new Map(), props: [] }, std: null };
  }
  function removeStageUi() {
    if (!stageUi) return;
    for (const c of stageUi.own.controls) c.destroy?.();
    stageUi.box.remove();
    stageUi = null;
  }
  /** Draw the part over the game (`kind`: 'card', 'bar' or null for none) for the object, keeping the keyboard in it. */
  function drawStageUi(rec, kind) {
    const a = document.activeElement;
    const fk = stageUi && a && stageUi.box.contains(a) ? a.getAttribute('data-fk') : null;
    // the same menu drawn again (a fold opened, a row changed) stays scrolled where it was
    const scrolled = stageUi && stageUi.id === rec.id && stageUi.kind === kind ? stageUi.box.scrollTop : 0;
    removeStageUi();
    if (!kind) return;
    stageUi = kind === 'card' ? drawCard(rec, typeFor(rec)) : drawBar(rec, typeFor(rec));
    stageUi.box.inert = saving;
    host.gbox.after(stageUi.box);
    if (stageUi.own.reads.length) sampleReadouts();
    placeStageUi();
    if (scrolled) stageUi.box.scrollTop = scrolled;
    if (fk) stageUi.box.querySelector(`[data-fk="${CSS.escape(fk)}"]`)?.focus({ preventScroll: true });
  }
  /** An object's menu is drawn again where it shows (a fold opened or closed), keeping the keyboard where it was. */
  function redrawObject(id) {
    const e = ed();
    const rec = e ? call(() => e.entity(id)) : null;
    if (!rec) return;
    const a = document.activeElement;
    const fk = a && a.getAttribute ? a.getAttribute('data-fk') : null;
    const inSection = Boolean(a && a.closest && a.closest('.om-obj'));
    if (stageUi && stageUi.id === id) drawStageUi(rec, stageUi.kind);
    if (inspector && inspector.id === id && E.sub === 'scene' && !E.view) {
      renderScene();
      if (inSection && fk) body.querySelector(`.om-obj [data-fk="${CSS.escape(fk)}"]`)?.focus({ preventScroll: true });
    }
  }
  /**
   * The object's box on the stage, in the stage's px: { box, avoid (the box with the handles the current tool draws
   * around it), cx, cy, seen (some of it is inside the game's frame) }; null for an object the view cannot place.
   */
  function objectBox(id) {
    const o = outlinesNow().find((x) => x.id === id);
    if (!o) return null;
    const gb = host.gbox;
    const pts = o.corners.map(toOv);
    const x0 = Math.min(...pts.map((q) => q.x));
    const x1 = Math.max(...pts.map((q) => q.x));
    const y0 = Math.min(...pts.map((q) => q.y));
    const y1 = Math.max(...pts.map((q) => q.y));
    const c = toOv(o.center);
    // how far the tool's handles reach from the centre (the arrows and the ring), or from the box (its corner handles)
    const arm = E.tool === 'select' || E.tool === 'box' ? 0 : G.len + G.head;
    const up = E.tool === 'select' || E.tool === 'box' ? 0 : G.ring;
    const edge = E.tool === 'box' ? HANDLE + 4 : 0;
    return {
      box: { x0: x0 + gb.offsetLeft, y0: y0 + gb.offsetTop, x1: x1 + gb.offsetLeft, y1: y1 + gb.offsetTop },
      avoid: {
        x0: Math.min(x0 - edge, c.x - arm) + gb.offsetLeft, x1: Math.max(x1 + edge, c.x + arm) + gb.offsetLeft,
        y0: Math.min(y0 - (E.tool === 'box' ? 34 : 0), c.y - up) + gb.offsetTop, y1: Math.max(y1 + edge, c.y + arm) + gb.offsetTop,
      },
      cx: c.x + gb.offsetLeft,
      cy: c.y + gb.offsetTop,
      seen: x1 > 0 && x0 < gb.clientWidth && y1 > 0 && y0 < gb.clientHeight,
    };
  }
  /** Put the card or the bar where it belongs: beside or over its object, or docked along the stage's edge. */
  function placeStageUi() {
    const u = stageUi;
    if (!u || u.box.hidden) return;
    const st = stageEl();
    const gb = host.gbox;
    const stage = { w: st.clientWidth, h: st.clientHeight };
    const ob = objectBox(u.id);
    const box = u.box;
    // nothing it is placed by has moved: it stays as it is (and keeps how far it is scrolled)
    const key = () => [stage.w, stage.h, gb.offsetLeft, gb.offsetTop, gb.offsetWidth, gb.offsetHeight, box.scrollHeight, box.scrollWidth,
      ...(ob ? [ob.seen, ...[ob.cx, ob.cy, ob.box.y0, ob.avoid.x0, ob.avoid.y0, ob.avoid.x1, ob.avoid.y1].map(Math.round)] : [])].join(' ');
    if (u.placed === key()) return;
    const scrolled = box.scrollTop;
    box.classList.remove('dock', 'dock-top', 'below', 'over');
    for (const k of ['left', 'top', 'maxHeight']) box.style[k] = '';
    // more of the menu lies below its fold: its last lines fade until it is scrolled to its end
    const more = () => box.classList.toggle('cut', box.scrollHeight - box.scrollTop > box.clientHeight + 1);
    const done = () => {
      box.classList.toggle('scrolls', box.scrollHeight > box.clientHeight + 1);
      box.onscroll = more;
      more();
      // measuring let the box grow for a moment, which drops its scroll: put it back
      if (scrolled) box.scrollTop = scrolled;
      u.placed = key();
    };
    const dock = (side, max) => {
      box.classList.add('dock');
      box.classList.toggle('dock-top', side === 'top');
      if (max) box.style.maxHeight = `${max}px`;
      done();
    };
    // an object out of the view has nothing to stand beside
    if (!ob || !ob.seen) return dock('bottom');
    if (u.kind === 'card') {
      box.style.maxHeight = `${Math.max(160, Math.min(440, gb.offsetHeight - 16))}px`;
      const at = GEO.card({ stage, avoid: ob.avoid, top: ob.box.y0, cx: ob.cx, cy: ob.cy, w: box.offsetWidth, h: box.offsetHeight });
      if (at.dock) {
        box.style.maxHeight = '';
        return dock(at.dock, at.max);
      }
      box.style.left = `${Math.round(at.x)}px`;
      box.style.top = `${Math.round(at.y)}px`;
      done();
      return;
    }
    // the bar: wider than the frame, it drops actions from the end
    const acts = [...box.querySelectorAll('.om-qbtn[data-item]')];
    for (const b of acts) b.hidden = false;
    for (let i = acts.length - 1; i >= 0 && box.offsetWidth > gb.offsetWidth - 8; i -= 1) acts[i].hidden = true;
    const at = GEO.bar({ stage, frame: { x: gb.offsetLeft, y: gb.offsetTop, w: gb.offsetWidth, h: gb.offsetHeight }, avoid: { y0: Math.min(ob.avoid.y0, ob.box.y0), y1: ob.avoid.y1 }, cx: ob.cx, cy: ob.cy, w: box.offsetWidth, h: box.offsetHeight });
    if (at.dock) return dock(at.dock);
    box.style.left = `${Math.round(at.x)}px`;
    box.style.top = `${Math.round(at.y)}px`;
    box.classList.toggle('below', at.side === 'below');
    box.classList.toggle('over', at.side === 'over');
    if (at.px !== null) box.style.setProperty('--px', `${Math.round(at.px)}px`);
    done();
  }
  /**
   * The open menu follows the setting, the size of the game view and its object: the part over the game is drawn,
   * changed (card, bar, none) or moved. An object that is gone closes the menu; one that left the view keeps its menu
   * in the panel (while the panel shows).
   */
  function syncMenu() {
    if (!E.menu) return;
    const e = ed();
    const rec = e ? call(() => e.entity(E.menu.id)) : null;
    if (!rec) {
      const label = E.menu.label;
      closeMenu();
      status(`${label} is no longer in the game`);
      return;
    }
    if (drag || press) return;
    const place = placeNow().place;
    // the place moved (the window's size, the setting): a menu that now lives in the panel turns the panel to it
    if (E.menu.place !== place) {
      E.menu.place = place;
      if (placeNow().unfold && host.unfoldPanel) host.unfoldPanel();
      if (place !== 'game') showSection();
    }
    let want = place === 'game' ? 'card' : place === 'both' && barActions(menuRows(rec, typeFor(rec))).length ? 'bar' : null;
    const ob = objectBox(rec.id);
    if (want && (!ob || !ob.seen) && viewNow().panel) {
      if (stageUi) {
        status(`${rec.label} is off screen: its menu is in the panel`);
        showSection();
      }
      want = null;
    }
    if ((stageUi ? stageUi.kind : null) !== want || (stageUi && stageUi.id !== rec.id)) {
      drawStageUi(rec, want);
      paintOverlay();
    } else placeStageUi();
  }
  // the window, the frame or the size preset changed, the panel folded, full screen toggled: the menu moves at once
  const menuWatch = new ResizeObserver(() => {
    if (E.edit) paintPlace();
    syncMenu();
  });
  menuWatch.observe(host.gbox);
  let stageWatched = false;
  /** The stage is watched too, once it is on the page. */
  function watchStage() {
    if (stageWatched || !host.gbox.parentElement) return;
    stageWatched = true;
    menuWatch.observe(host.gbox.parentElement);
  }
  /** A slider and its number field share a row. Only mark it current once both controls have received the value. */
  function updateCardProps(rec) {
    if (!stageUi || stageUi.id !== rec.id) return;
    stageUi.fields?.update(rec);
    for (const one of stageUi.own.props) {
      const v = rec.props[one.p.path];
      if (same(v, one.last)) continue;
      one.r.c.set(v);
      one.last = clone(v);
    }
  }
  /** The menu's rows follow the object (an undo, a change in the game), on the stage and in the panel. */
  function refreshMenu() {
    syncMenu();
    const e = ed();
    if (stageUi && e) {
      const rec = call(() => e.entity(stageUi.id));
      if (rec) {
        updateCardProps(rec);
        if (stageUi.std) stageUi.std.paint();
      }
    }
    if (inspector && inspector.std && E.sub === 'scene' && !E.view) inspector.std.paint();
  }
  /** Select an object without leaving the tab the person is on. */
  function selectQuiet(id) {
    E.sel = id;
    if (E.sub === 'scene' && !E.view) renderScene();
    if (E.edit) renderEditBar();
    paintOverlay();
  }
  /** The object's section in the panel: Tweaks, Scene, drawn for the selected object. */
  function showSection() {
    if (E.sub !== 'scene' || E.view) {
      E.sub = 'scene';
      E.view = null;
      render();
    } else if (!inspector || inspector.id !== E.sel) renderScene();
    if (!host.panelHidden()) host.showTab('scene');
  }
  /**
   * Open an object's menu where the setting puts it: the card beside it, or the panel turned to its section (with
   * the quick bar over it for `both`). One that is open stays as it is. `focus` moves the keyboard to its first enabled
   * row (`from`: the Scene list row it came from).
   */
  function openMenu(id, { focus = false, from = null } = {}) {
    const e = ed();
    const rec = e ? call(() => e.entity(id)) : null;
    if (!rec || !E.d || !E.edit) return;
    if (stack && !stack.ids.includes(id)) stack = null;
    watchStage();
    menuAt = performance.now();
    const at = placeNow();
    const fresh = !E.menu || E.menu.id !== id;
    if (fresh) removeStageUi();
    E.menu = { id, label: rec.label, place: at.place };
    if (E.sel !== id) E.sel = id;
    if (at.unfold && host.unfoldPanel) host.unfoldPanel();
    if (at.place !== 'game') showSection();
    else if (E.sub === 'scene' && !E.view && (!inspector || inspector.id !== id)) renderScene();
    renderEditBar();
    syncMenu();
    paintOverlay();
    if (focus) focusMenu(from);
  }
  /** Close the menu: the card or bar goes, the object stays selected. `back`: the keyboard returns to where it came from. */
  function closeMenu(back = false) {
    const had = Boolean(E.menu || stageUi);
    E.menu = null;
    removeStageUi();
    if (had) paintOverlay();
    if (back) focusBack();
  }
  /** The keyboard goes into the menu: the first row that can be pressed, in the card, else in the object's section. */
  function focusMenu(from = null) {
    menuFrom = from;
    const root = stageUi && stageUi.kind === 'card' ? stageUi.box : body.querySelector('.om-obj');
    const stop = root ? rowStops(root).find((el) => el.getAttribute('aria-disabled') !== 'true') : null;
    if (stop) stop.focus();
  }
  /** Back to where the keyboard came from: the Scene list's row, or the stage. */
  function focusBack() {
    const rowEl = menuFrom !== null && sceneEls ? [...sceneEls.box.querySelectorAll('.eitem')].find((el) => el.getAttribute('data-id') === String(menuFrom)) : null;
    menuFrom = null;
    if (rowEl && rowEl.offsetParent !== null) rowEl.focus();
    else ov.focus({ preventScroll: true });
  }
  /** The objects in the Scene list's order: by type, as the list shows them. */
  function sceneOrder() {
    const e = ed();
    const list = e && E.d && E.d.entities ? call(() => e.entities(), []) || [] : [];
    const byType = new Map();
    for (const x of list) {
      if (!byType.has(x.type)) byType.set(x.type, []);
      byType.get(x.type).push(x);
    }
    return [...byType.values()].flat();
  }
  /** The Scene list is a list: Up, Down, Home and End move along it; in Edit mode Enter selects one and opens its menu. */
  function sceneListKeys(ev) {
    const items = [...ev.currentTarget.querySelectorAll('.eitem')];
    const i = items.indexOf(ev.target);
    if (i < 0 || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const step = { ArrowDown: 1, ArrowUp: -1, Home: -Infinity, End: Infinity }[ev.key];
    if (step) {
      ev.preventDefault();
      ev.stopPropagation();
      items[step === -Infinity ? 0 : step === Infinity ? items.length - 1 : Math.max(0, Math.min(items.length - 1, i + step))].focus();
    } else if (ev.key === 'Enter' && E.edit) {
      ev.preventDefault();
      const id = ev.target.getAttribute('data-id');
      select(id, true);
      openMenu(id, { focus: true, from: id });
    }
  }

  // --------------------------------------------------------------------------- what the items do
  /** A run of an item goes into the changes: what it touched is remembered, so the difference list reports it. */
  function recordRun(id, run, r) {
    touch(id, r.before);
    for (const a of r.added || []) touch(a.id, null, a.type);
    for (const x of r.removed || []) touch(x.id, x);
    E.ran.push(run);
  }
  /** Run an action item on an object: one change, one undo step, a line on the stage. A refusal is a toast. */
  function runItem(id, it, params) {
    if (saving) return false;
    const e = ed();
    let r;
    try {
      r = e && typeof e.runItem === 'function' ? e.runItem(id, it.id, params || {}) : { ok: false, error: 'this build runs no items' };
    } catch (err) {
      r = { ok: false, error: String(err && err.message ? err.message : err) };
    }
    if (!r || !r.ok) {
      host.toast.show({ text: `${it.label}: refused`, sub: r ? r.error : '', icon: 'alert' });
      return false;
    }
    refreshProblem(r);
    const t = typeFor(r.before);
    const run = { id, type: r.before.type, typeLabel: t.label, label: r.before.label, item: it.id, itemLabel: it.label, params: params || {} };
    recordRun(id, run, r);
    pushUndo({ kind: 'item', id, item: it.id, params: params || {}, before: r.before, added: (r.added || []).map((a) => a.id), run, what: `Ran ${it.label} on ${r.before.label}` });
    if (!r.entity) {
      // the item removed its own object
      closeMenu();
      E.sel = null;
      if (E.sub === 'scene' && !E.view) renderScene();
      renderEditBar();
      status(`${r.before.label} is no longer in the game`);
    } else {
      status(r.whilePaused === false && host.paused() ? `${it.label} runs when the game plays · Step (.)` : `${it.label} · ${r.before.label}`, { say: `Ran ${it.label} on ${r.before.label}` });
      if (inspector && inspector.id === id) inspector.update(r.entity);
      refreshMenu();
    }
    paintOverlay();
    counts();
    return true;
  }
  /**
   * Reset: the object back as the build loaded it (its place, size, turn and props, from the record kept when the
   * editor first touched it), and its runs out of the changes. One undo step.
   */
  function resetObject(id) {
    const e = ed();
    const cur = e ? call(() => e.entity(id)) : null;
    if (!cur) return;
    const info = E.ents.get(id);
    const runs = E.ran.filter((r) => resolve(r.id) === id);
    const patch = info && info.base ? diffPatch(cur, info.base) : {};
    if (!Object.keys(patch).length && !runs.length) return status('Nothing changed');
    const before = pickFields(cur, patch);
    if (Object.keys(patch).length) {
      const r = call(() => e.setEntity(id, patch));
      if (!r || !r.ok) return host.toast.show({ text: 'Not reset', sub: r ? r.error : '', icon: 'alert' });
      refreshProblem(r);
      if (inspector && inspector.id === id && r.entity) inspector.update(r.entity);
    }
    E.ran = E.ran.filter((r) => !runs.includes(r));
    pushUndo({ kind: 'reset', id, before, after: patch, runs, what: `Reset ${cur.label}` });
    status(`Reset ${cur.label} · ${modKey('Z')} undoes it`);
    refreshMenu();
    paintOverlay();
    counts();
  }
  /**
   * An object's own lines in the changes, as the agent's note prints them: each item that ran on it, then what
   * differs now. What Copy changes copies.
   */
  function objectLines(id) {
    const out = [];
    for (const r of E.ran) if (resolve(r.id) === id) out.push(`ran "${r.itemLabel}"${Object.keys(r.params || {}).length ? ` with ${JSON.stringify(r.params)}` : ''} on ${r.typeLabel} ${r.id} "${r.label}"`);
    const info = E.ents.get(id);
    const c = info ? changeOf(id, info) : null;
    if (!c) return out;
    const t = typeFor(c.record);
    const who = `${t.label} ${c.id}${c.label ? ` "${c.label}"` : ''}`;
    const where = t.save ? ` (save "${t.save}")` : '';
    const val = (v) => (typeof v === 'string' ? `"${v}"` : JSON.stringify(v));
    const n3 = (v) => Math.round(v * 1000) / 1000;
    if (c.op === 'create') out.push(`added ${who} at (${n3(c.record.x)}, ${n3(c.record.y)})${c.record.w > 0 ? `, ${n3(c.record.w)} x ${n3(c.record.h)}` : ''}${c.record.props ? `, props ${JSON.stringify(c.record.props)}` : ''}${where}`);
    else if (c.op === 'change') out.push(`changed ${who}: ${Object.entries(c.fields).map(([k, [a, b]]) => `${k.replace(/^props\./, '')} ${val(a)} -> ${val(b)}`).join(', ')}${where}`);
    return out;
  }
  async function copyObject(id, btn) {
    const lines = objectLines(id);
    if (!lines.length) return status('Nothing changed');
    if (await copyText(lines.join('\n'))) {
      done(btn);
      status(`Copied ${lines.length} ${plural(lines.length, 'line')} for your agent`);
    } else host.toast.show({ text: 'Could not copy', sub: 'The browser did not let the window write to the clipboard.', icon: 'alert' });
  }
  /**
   * Note about this: the window snaps the frame and opens a note with a pin on the object and the object attached
   * ({ id, type, typeLabel, label, at, props }); `pin` is the object's centre on the frame (0 to 1), null when it is
   * out of the view.
   */
  function noteAbout(id = E.sel) {
    const e = ed();
    const rec = e && id ? call(() => e.entity(id)) : null;
    if (!rec || !host.noteAbout) return false;
    const o = outlinesNow().find((x) => x.id === id);
    const fw = host.frameEl.offsetWidth;
    const fh = host.frameEl.offsetHeight;
    const at = o && fw && fh ? [o.center.x / fw, o.center.y / fh] : null;
    const pin = at && at.every((v) => v >= 0 && v <= 1) ? at : null;
    host.noteAbout({ id: rec.id, type: rec.type, typeLabel: typeFor(rec).label, label: rec.label, at: { x: rec.x, y: rec.y, w: rec.w, h: rec.h, rotation: rec.rotation }, props: clone(rec.props) }, pin);
    return true;
  }

  // a right-click on an object is a click on it; on empty ground too (the browser's own menu never shows while editing)
  ov.addEventListener('contextmenu', (ev) => {
    if (!E.edit) return;
    ev.preventDefault();
    // a long press or the Menu key already opened it (some browsers send contextmenu after one)
    if (E.menu && performance.now() - menuAt < 700) return;
    const e = ed();
    if (!e || E.place) return;
    const q = toGame(overlayPoint(ev));
    const hits = hitStack(e, q, 6 / scale());
    stack = hits.ids.length > 1 ? hits : null;
    if (hits.ids.length) openMenu(hits.ids[0]);
    else select(null);
  });
  // a long press on a touch screen opens the menu too, without waiting for the finger to lift
  let pressTimer = 0;
  ov.addEventListener('pointerdown', (ev) => {
    clearTimeout(pressTimer);
    if (!E.edit || ev.pointerType !== 'touch' || E.place) return;
    const p0 = overlayPoint(ev);
    pressTimer = setTimeout(() => {
      if (press && press.moved) return;
      const e = ed();
      const r = e && call(() => e.pick(toGame(p0), { tolerancePx: 10 / scale() }));
      if (!r || !r.id) return;
      if (drag) {
        entityStart.delete(drag.id);
        drag = null;
        E.busy = Math.max(0, E.busy - 1);
      }
      press = null;
      openMenu(r.id);
    }, 500);
    const cancel = (m) => {
      if (m.type === 'pointermove' && Math.hypot(overlayPoint(m).x - p0.x, overlayPoint(m).y - p0.y) < 8) return;
      clearTimeout(pressTimer);
      ov.removeEventListener('pointermove', cancel);
      ov.removeEventListener('pointerup', cancel);
      ov.removeEventListener('pointercancel', cancel);
    };
    ov.addEventListener('pointermove', cancel);
    ov.addEventListener('pointerup', cancel);
    ov.addEventListener('pointercancel', cancel);
  });

  // ------------------------------------------------------------------------------------------ keys
  /** The document a key event's target is in (the window's own, or the game frame's). */
  const docOf = (t) => (t ? (t.nodeType === 9 ? t : t.ownerDocument) : null);
  const TOOL_KEYS = { q: 'select', w: 'move', e: 'rotate', r: 'scale', t: 'box' };
  /** The letter key pressed: the printed letter on Latin layouts (AZERTY too), the key's place on others (Cyrillic, Greek). */
  const letter = (ev) => {
    if (/^[a-z]$/i.test(ev.key)) return ev.key.toLowerCase();
    const m = /^Key([A-Z])$/.exec(ev.code || '');
    return m ? m[1].toLowerCase() : ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
  };
  /**
   * Space works a button, switch or checkbox reached with the keyboard (Tab): the editor leaves it alone there. A
   * button just clicked with the mouse keeps focus too, but not :focus-visible, so Space still cycles the tools.
   */
  const pressable = (t) => Boolean(t && t.matches && t.matches(':focus-visible') && t.closest('button, a[href], summary, input[type=checkbox], input[type=radio], [role=button], [role=switch], [role=tab], [role=checkbox]'));
  /** Called first by the window's key handler; true when the editor used the key. */
  function onKey(ev) {
    if (saving || !E.d) return false;
    const inUi = (sel) => Boolean(ev.target && ev.target.closest && ev.target.closest(sel));
    // an item's form closes itself on Esc (the menu stays)
    if (ev.key === 'Escape' && inUi('.eact-form')) return false;
    // the Menu control's popover: Esc closes it and gives the focus back to the button it was opened from
    if (ev.key === 'Escape' && !placePop.hidden) {
      ev.preventDefault();
      closePlacePop(true);
      return true;
    }
    // the Snap popover: Esc closes it and gives the focus back to its button
    if (ev.key === 'Escape' && !snapPop.hidden) {
      ev.preventDefault();
      closeSnap(true);
      return true;
    }
    // the object menu: Esc closes the card or the bar and returns the keyboard to where it came from (the stage, or
    // the Scene list's row); the object stays selected. A field of the panel keeps its own Esc and the focus
    if (ev.key === 'Escape' && E.edit && (stageUi || inUi('.om-obj')) && (!typing(ev.target) || inUi('.om-card, .om-quick'))) {
      ev.preventDefault();
      closeMenu(true);
      return true;
    }
    // F8 is the game's own key while it has nothing to edit on the stage
    if (ev.key === KEY_EDIT && (E.edit || hasEntities())) {
      ev.preventDefault();
      if (!ev.repeat) setEdit(!E.edit);
      return true;
    }
    const mod = ev.ctrlKey || ev.metaKey;
    if (typing(ev.target)) return false;
    // undo and redo: the stage's in Edit mode; while playing, only keys pressed in this window (not in the game, which
    // may use Ctrl+Z itself)
    const ours = E.edit || (host.visible() && docOf(ev.target) === document);
    if (mod && letter(ev) === 'z' && ours) {
      ev.preventDefault();
      if (ev.shiftKey) redo();
      else undo();
      return true;
    }
    if (mod && letter(ev) === 'y' && ours) {
      ev.preventDefault();
      redo();
      return true;
    }
    if (!E.edit) return false;
    const key = letter(ev);
    // keys typed in the side panel or the object menu are theirs: arrows move along the tabs and rows, Space and
    // Delete work what has the focus, letters are letters. Only the shortcuts (Ctrl+...) and Esc reach the stage.
    const ownUi = inUi('.om-card, .om-quick, .om-pop, .ecam-sheet, .ecam-dock, .ecam-pass, .ecam-return') || Boolean(host.inPanel && host.inPanel(ev.target));
    if (ownUi && !mod && ev.key !== 'Escape') return false;
    // Tab on the stage walks the objects in the Scene list's order; past the last (or before the first) it leaves the
    // stage for the next control, as Tab does anywhere
    if (ev.key === 'Tab' && !mod && !ev.altKey && ev.target === ov) {
      const order = sceneOrder();
      const i = E.sel ? order.findIndex((x) => x.id === E.sel) : -1;
      const j = i < 0 ? (ev.shiftKey ? order.length - 1 : 0) : i + (ev.shiftKey ? -1 : 1);
      if (j < 0 || j >= order.length) return false;
      ev.preventDefault();
      closeMenu();
      selectQuiet(order[j].id);
      status(`${order[j].label}, ${typeFor(order[j]).label}, ${j + 1} of ${order.length}. Enter opens its menu.`);
      return true;
    }
    // Enter, Shift+F10 or the Menu key: the selected object's menu, with the keyboard in it
    if (E.sel && !mod && !ev.altKey && (ev.key === 'Enter' || ev.key === 'ContextMenu' || (ev.key === 'F10' && ev.shiftKey)) && !pressable(ev.target)) {
      ev.preventDefault();
      if (!ev.repeat) openMenu(E.sel, { focus: true });
      return true;
    }
    if (!mod && !ev.altKey && TOOL_KEYS[key]) {
      ev.preventDefault();
      if (!ev.repeat) setTool(TOOL_KEYS[key]);
      return true;
    }
    if (!mod && key === ' ' && !pressable(ev.target)) {
      ev.preventDefault();
      if (!ev.repeat) setTool({ move: 'rotate', rotate: 'scale', scale: 'move' }[E.tool] || 'move');
      return true;
    }
    if (!mod && key === 'g') {
      ev.preventDefault();
      if (!ev.repeat) toggleGrid();
      return true;
    }
    if (!mod && ev.code === 'Backquote') {
      ev.preventDefault();
      if (!ev.repeat) setSpace(E.space === 'world' ? 'local' : 'world');
      return true;
    }
    if (!mod && key === '.') {
      ev.preventDefault();
      stepFrame();
      return true;
    }
    if (ev.key === 'Escape') {
      ev.preventDefault();
      if (E.place) startPlace(null);
      else if (E.sel) select(null);
      else setEdit(false);
      return true;
    }
    if (!E.sel) return false;
    if (ev.key === 'Delete' || ev.key === 'Backspace') {
      ev.preventDefault();
      removeSel();
      return true;
    }
    if (mod && key === 'd') {
      ev.preventDefault();
      duplicateSel();
      return true;
    }
    if (!Object.hasOwn(arrows, ev.key)) return false;
    ev.preventDefault();
    nudge(ev.key, ev.shiftKey, ev.altKey);
    return true;
  }
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  function nudge(key, shift, alt) {
    const e = ed();
    const rec = e && call(() => e.entity(E.sel));
    if (!rec) return;
    const t = E.d.types.find((x) => x.type === rec.type);
    const tf = (t && t.transform) || {};
    if (rec.locked || !E.d.entities.set) return;
    const s0 = e.toScreen({ x: rec.x, y: rec.y });
    const [ax, ay] = arrows[key];
    const k = shift ? 10 : 1;
    if (E.tool === 'rotate' || E.tool === 'scale') {
      const dir = ax - ay;
      if (E.tool === 'rotate' && tf.rotate) {
        const step = E.snap.rotate.on !== alt ? rotStep(t) : k;
        const after = entityOp(E.sel, { rotation: rec.rotation + rad(dir * step) }, true);
        if (after) status(`Rotation · ${fmtN(deg(after.rotation))}°`);
      } else if (E.tool === 'scale' && tf.resize) {
        const step = E.snap.scale.on !== alt ? E.snap.scale.step : k / 100;
        const factor = Math.max(0.01, 1 + dir * step);
        const patch = {};
        if (tf.resize !== 'y') patch.w = rec.w * factor;
        if (tf.resize !== 'x') patch.h = rec.h * factor;
        const after = entityOp(E.sel, patch, true);
        if (after) status(`Size · ${fmtN(after.w)} × ${fmtN(after.h)}`);
      } else status(toolHint(selCaps()));
      return;
    }
    if (!tf.move) return;
    let patch;
    if (E.snap.move.on !== alt) {
      // one grid step along the world axis that best matches the arrow on screen
      const w1 = s0 && e.toWorld({ x: s0.x + ax * 20, y: s0.y + ay * 20 });
      const dwx = w1 ? w1.x - rec.x : ax;
      const dwy = w1 ? w1.y - rec.y : ay;
      const step = moveStep(t) * k;
      patch = Math.abs(dwx) >= Math.abs(dwy) ? { x: rec.x + Math.sign(dwx) * step, y: rec.y } : { x: rec.x, y: rec.y + Math.sign(dwy) * step };
    } else {
      // a screen pixel (ten with Shift), whichever way the view maps it
      const w1 = s0 && e.toWorld({ x: s0.x + ax * k, y: s0.y + ay * k });
      patch = w1 ? { x: w1.x, y: w1.y } : { x: rec.x + ax * k, y: rec.y + ay * k };
    }
    if (tf.move === 'x') delete patch.y;
    if (tf.move === 'y') delete patch.x;
    entityOp(E.sel, patch, true);
  }

  return {
    pane,
    editBtn,
    /** The Edit tools, for the window's toolbar (hidden outside Edit mode). */
    editTools: egbar,
    attach,
    detach,
    onKey,
    gameKey: (code) => Boolean(E.d?.panels.some((p) => p.placed?.game && p.open?.key === code)),
    onPause,
    setEdit,
    active: () => E.edit,
    setCameraKnob: (id, value, commit) => !saving && E.edit && E.d?.camera?.player.includes(id) && setKnob(id, value, commit),
    pending: () => (E.d ? changeCount() : 0),
    exitPlan,
    applyAll,
    refresh: () => refresh(true),
    render: () => { if (E.d) render(); },
    /** The tabs under the window's Tweaks tab, the one shown, and picking one. */
    tabs,
    current,
    show,
    /** Draw the changes bar again (the window's filled button moved to or from it). */
    refreshBar: renderBar,
    /** The selected object's id in Edit mode, or null: F2 then starts a note about it (noteAbout). */
    selected: () => (E.edit ? E.sel : null),
    // Resolve the live entity again when the owner acts. A search result or a Workshop link can
    // outlive the scene it described. A missing object must never pause the game or run a menu action.
    sceneObjects: () => sceneOrder().map(({ id, type, label }) => ({ id, type, label })),
    viewProps: (id) => call(() => ed().entity(id)?.props),
    proposalFields,
    applyProposal,
    undoProposal,
    inspect: (id) => {
      if (!hasEntities() || !call(() => ed().entity(id))) return false;
      setEdit(true);
      if (!E.edit) return false;
      host.unfoldPanel?.();
      select(id, true);
      return true;
    },
    noteAbout: () => noteAbout(),
    /** Where a click shows an object's menu now: { setting, place }; null while the game has nothing to edit on the stage. */
    menuPlace: () => (hasEntities() ? { setting: settingNow(), place: placeNow().place } : null),
    /** The owner's choice or the project's default changed (host.prefs()): the Menu control and an open menu follow. */
    prefsChanged,
    /** For checks and tests. */
    state: () => ({ sub: E.sub, view: E.view, edit: E.edit, tool: E.tool, space: E.space, snap: JSON.parse(JSON.stringify(E.snap)), sel: E.sel, place: E.place, undo: E.undo.length, redo: E.redo.length, changes: E.d ? changeCount() : 0, rev: E.rev, layout: JSON.parse(JSON.stringify(LY)), menu: E.menu ? E.menu.id : null, menuOn: stageUi ? (stageUi.box.classList.contains('dock') ? `${stageUi.kind}, docked` : stageUi.kind) : null, menuPlace: E.d ? placeNow().place : null, setting: settingNow(), ran: E.ran.length, blank: blankKind(), asked: blank.sent ? { ...blank.sent } : null }),
  };
};
