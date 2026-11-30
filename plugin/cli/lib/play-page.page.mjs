// The `play` window's browser app (playApp), moved unchanged out of play-page.mts, which sends its text into the page
// as source text (`(${playApp.toString()})(...)`). It stays JavaScript so the text that ships is the text written
// here; play-page.page.d.mts declares its type, and tsconfig.page.json checks it as the browser code it is.

/* eslint-disable no-inner-declarations */
export const playApp = function playApp(K, captureGamePage, editorApp, gizmo, autoNameText, noteKit, modelKit, menuGeo) {
  'use strict';
  const { h, ic, fill, vis, clamp, plural, store } = K;
  // this script's CSP nonce: the 3D viewer's module script is loaded with it (the page allows no other script)
  const NONCE = (document.currentScript && document.currentScript.nonce) || '';
  const D = K.readData();
  const TOKEN = /** @type {HTMLInputElement} */ (document.querySelector('#send input[name="token"]')).value;
  const TAGS = D.tags;
  const L = D.limits;
  const KEYS = { snap: 'F2', fs: 'F4', pause: 'F9' };
  const BLOCKED_RE = /^The Play window blocked (.+?): a game here loads/;
  // the keys as the player's keyboard names them: on a Mac the function keys need fn (they are brightness and media
  // keys), and ⌘ is the Ctrl of the shortcuts (the handlers take either)
  const MAC = /mac|iphone|ipad/i.test((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '');
  const MOD = MAC ? '⌘' : 'Ctrl';
  const KEY_LABEL = MAC ? { snap: 'fn F2', fs: 'fn F4', pause: 'fn F9' } : KEYS;
  const S = {
    session: D.session,
    notes: D.notes,
    /** The plain address of the game's Home page while it runs, else null. */
    home: D.home || null,
    ended: null,
    size: D.sizes.some((s) => s.id === store.get('pixelriver-play:size')) ? store.get('pixelriver-play:size') : 'fit',
    /** The open tab: 'notes', 'files', or one of the tabs under Tweaks. */
    tab: 'notes',
    kit: null,
    kitStarting: false,
    paused: false,
    fs: false,
    seed: null,
    loadedAt: 0,
    loadedBuild: null,
    console: [],
    files: null,
    filesBuild: 0,
    filter: 'all',
    query: '',
    wantReload: false,
    fresh: new Set(),
    /** Notes the agent answered (or moved on) while the player was elsewhere: the Notes tab's badge. */
    unread: new Set(),
    seenFixes: 0,
    verdicts: D.verdicts || [],
    setupFor: -1,
    /** Where an object's menu shows in Edit mode: the owner's own choice and the project's default (each a place or null). */
    prefs: { objectMenu: { own: (D.prefs && D.prefs.objectMenu && D.prefs.objectMenu.own) || null, project: (D.prefs && D.prefs.objectMenu && D.prefs.objectMenu.project) || null } },
  };
  let app, frameEl, gbox, stage, toasts, toast, notesPane, notesList, filesPane, topMid, reloadBtn, noteBtn, homeLink, errbar, pauseBtns = [], sizeSeg, fsbar, stageNote, sizeTag, focusPill, foot;
  let viewer, endSheet, reloadSheet, help, vbox, padChip, padPop, editor, editorPane, insp, foldBtn;
  const anyOpen = () => [viewer, deleteSheet, discardSheet, endSheet, reloadSheet, help].some((d) => d && d.open);

  // ------------------------------------------------------------------------------------------ the game frame
  const win = () => {
    try {
      return frameEl.contentWindow;
    } catch {
      return null;
    }
  };
  const kitApi = () => {
    const w = win();
    try {
      return w && w.__playtest && typeof w.__playtest.state === 'function' ? w.__playtest : null;
    } catch {
      return null;
    }
  };
  function gameUrl() {
    const seed = S.session.seed ?? Math.floor(Math.random() * 2147483646) + 1;
    S.seed = seed;
    return `/?playtest=1&playtest-seed=${seed}`;
  }
  function loadGame() {
    if (editor) editor.detach();
    S.kit = null;
    S.kitStarting = false;
    S.paused = false;
    S.console = [];
    S.blockTold = false;
    S.loadedBuild = S.session.build ? S.session.build.n : null;
    // an answered checkpoint that was opened by hand folds again with the next build
    vstate.open = false;
    frameEl.src = gameUrl();
    renderTop();
    renderPause();
  }
  function onGameLoad() {
    const w = win();
    if (!w) return;
    S.loadedAt = performance.now();
    try {
      // the game's console and uncaught errors, for the note's context: what its scripts logged or threw while they
      // first ran (before load) is in the list the served page's first script kept; from here on this window listens
      const early = w.__pixelriverEarly;
      if (early && typeof early.length === 'number') {
        early.off = true;
        for (const e of Array.prototype.slice.call(early, 0, 50)) {
          if (!e || (e.level !== 'error' && e.level !== 'warn')) continue;
          pushConsole(e.level, [String(e.text)]);
          const m = BLOCKED_RE.exec(String(e.text));
          if (m) tellBlocked(m[1]);
        }
      }
      w.document.addEventListener('securitypolicyviolation', (ev) => {
        const what = String(ev.blockedURI || ev.violatedDirective);
        pushConsole('error', ['The Play window blocked ' + what + ': a game here loads and reaches only its own files']);
        tellBlocked(what);
      });
      for (const level of ['error', 'warn']) {
        const orig = w.console[level];
        w.console[level] = function (...args) {
          pushConsole(level, args);
          return orig.apply(this, args);
        };
      }
      w.addEventListener('error', (ev) => pushConsole('error', [ev.message || 'uncaught error']));
      w.addEventListener('unhandledrejection', (ev) => pushConsole('error', ['unhandled rejection: ' + (ev.reason && ev.reason.message ? ev.reason.message : String(ev.reason))]));
      w.addEventListener('keydown', onKey, true);
      w.addEventListener('mousemove', wake, true);
      w.addEventListener('pointerdown', wake, true);
      // a press on the game closes the controller popover, as a press beside it does
      w.addEventListener('pointerdown', () => pad.open && closePad(false), true);
    } catch {
      // a page the window cannot reach (another origin): snapshots and the kit are off
    }
    // the keys go to the game as soon as it is there, unless the player is busy in the window (a field, a sheet)
    const at = document.activeElement;
    if (!snap.open && !anyOpen() && !pad.open && (!at || at === document.body || at === frameEl)) focusGame();
    waitForKit(0, (kitWait += 1));
  }
  /** One wait for the kit at a time: a newer page load (the frame's blank page, then the game) ends the older one. */
  let kitWait = 0;
  /** The quick tries for the kit (four a second for ten seconds); from then on one a second. */
  const KIT_WAIT_TRIES = 40;
  function waitForKit(tries, gen = (kitWait += 1)) {
    if (gen !== kitWait) return;
    const k = kitApi();
    if (k) {
      try {
        const st = k.state();
        if (st.ready) {
          S.kit = true;
          S.kitStarting = false;
          S.paused = st.clock && st.clock.mode === 'paused';
          applySetup(k);
          renderPause();
          renderTop();
          // the window is here: the kit's editor places items in the side panel (and leaves F8 to the window)
          try {
            if (k.editor && typeof k.editor.attachWindow === 'function') k.editor.attachWindow(true);
          } catch {
            // a kit that refused: the editor still attaches
          }
          if (editor) editor.attach();
          return;
        }
      } catch {
        // not ready yet
      }
    }
    // the kit installs itself on the game's first kit call, and a game may load its assets for a long while before
    // that: after the first ten seconds the wait goes on once a second for as long as the page is shown. Until the
    // kit is ready the window says what it sees (no kit, or a kit that is still starting) and the editor is attached
    // once, so its panel is usable meanwhile.
    if (tries >= KIT_WAIT_TRIES) {
      const kit = k ? null : false;
      const starting = Boolean(k);
      const first = tries === KIT_WAIT_TRIES;
      if (first || S.kit !== kit || S.kitStarting !== starting) {
        S.kit = kit;
        S.kitStarting = starting;
        renderPause();
        renderTop();
      }
      if (first && editor) editor.attach();
    }
    setTimeout(() => waitForKit(tries + 1, gen), tries >= KIT_WAIT_TRIES ? 1000 : 250);
  }
  // the first thing this window kept the game from loading or reaching, said once per load: the game may look broken
  // here and whole in a plain browser tab
  function tellBlocked(what) {
    if (S.blockTold) return;
    S.blockTold = true;
    toast.show({ text: 'This window blocked something the game asked for', sub: `${what.slice(0, 120)}. A game here loads only its own files, so it must ship this one. Send a note and your agent gets the address.`, icon: 'alert', timeout: 12000 });
  }
  function pushConsole(level, args) {
    // the game's Error objects come from its own realm (instanceof Error is false here): read them by shape; other
    // objects by their keys only, so a game that logs a big object every frame stays cheap
    const one = (a) => {
      if (typeof a === 'string') return a;
      if (a && typeof a === 'object') {
        if (typeof a.message === 'string' && (typeof a.stack === 'string' || Object.prototype.toString.call(a) === '[object Error]')) return `${a.name || 'Error'}: ${a.message}`;
        return Array.isArray(a) ? `[array of ${a.length}]` : `{${Object.keys(a).slice(0, 8).join(', ')}}`;
      }
      return String(a);
    };
    const text = args.map(one).join(' ').slice(0, 400);
    S.console.push({ level, text, t: Math.round(performance.now() - S.loadedAt) });
    if (S.console.length > 50) S.console.splice(0, S.console.length - 50);
  }
  function setPaused(on) {
    const k = kitApi();
    if (!k) return;
    try {
      const r = on ? k.pause() : k.resume();
      S.paused = r && r.clock ? r.clock.mode === 'paused' : on;
    } catch {
      // the kit refused: leave it
    }
    renderPause();
  }
  /**
   * The kit's clock can be paused by the game itself (an in-game menu with `pause: true`): the Pause button, the
   * Paused pill of the top bar and the Play switch's state word follow it.
   */
  function syncClock(viaState = false) {
    if (!S.kit || document.hidden || snap.open) return;
    const k = kitApi();
    if (!k) return;
    let paused;
    try {
      // the editor's paused() is cheap (polled); a kit without the editor (a game's own __playtest stand-in) only has
      // state(), which clones the whole game: read it only when the window comes back into focus, never on a timer
      if (k.editor && typeof k.editor.paused === 'function') paused = Boolean(k.editor.paused());
      else if (viaState) {
        const st = k.state();
        paused = Boolean(st && st.clock && st.clock.mode === 'paused');
      } else return;
    } catch {
      return;
    }
    if (paused !== Boolean(S.paused)) {
      S.paused = paused;
      renderPause();
    }
  }
  function focusGame() {
    try {
      frameEl.focus();
      const w = win();
      if (w) w.focus();
    } catch {
      // nothing to focus
    }
    renderFocus();
  }
  /** Where the keys go: whether this window has the focus, and whether the game in it has. */
  function focusNow() {
    const f = { page: false, game: false };
    try {
      f.page = document.hasFocus();
    } catch {
      // no answer
    }
    try {
      f.game = Boolean(frameEl.contentDocument && frameEl.contentDocument.hasFocus());
    } catch {
      // another origin
    }
    return f;
  }
  /** The pill of the tools row that says the keys are not going to the game (a click on it gives them back). */
  function renderFocus() {
    if (!focusPill) return;
    const f = focusNow();
    const editing = Boolean(toolbar && toolbar.classList.contains('editing'));
    const show = f.page && !f.game && !editing && !snap.open && !anyOpen() && !pad.open && !S.ended && Boolean(S.session.build);
    if (focusPill.hidden === show) focusPill.hidden = !show;
  }

  /**
   * The size the game runs at in the window: Fit fills the stage; a device size is drawn at that size, scaled down to
   * fit, in the centre of the room above its size tag (the tag never lies on the game).
   */
  function layoutGame() {
    const size = D.sizes.find((s) => s.id === S.size) || D.sizes[0];
    const W = stage.clientWidth;
    const H = stage.clientHeight;
    if (!size.w) {
      gbox.className = 'gbox fit';
      gbox.removeAttribute('style');
      frameEl.removeAttribute('style');
      fill(sizeTag);
      return { id: 'fit', label: 'Fit', w: W, h: H, scale: 1 };
    }
    const pad = S.fs ? 0 : 16;
    // the band under the frame that the size tag has
    const band = S.fs ? 0 : 40;
    const s = Math.max(0.05, Math.min(1, (W - pad * 2) / size.w, (H - pad - band) / size.h));
    gbox.className = 'gbox';
    gbox.style.width = `${Math.round(size.w * s)}px`;
    gbox.style.height = `${Math.round(size.h * s)}px`;
    gbox.style.left = `${Math.round((W - size.w * s) / 2)}px`;
    gbox.style.top = `${Math.max(0, Math.round(pad + (H - pad - band - size.h * s) / 2))}px`;
    frameEl.style.width = `${size.w}px`;
    frameEl.style.height = `${size.h}px`;
    frameEl.style.transform = s < 1 ? `scale(${s})` : '';
    fill(sizeTag, h('span', { class: 'tag' }, `${size.label} ${size.w}×${size.h}${s < 0.999 ? ` · ${Math.round(s * 100)}%` : ''}`));
    return { id: size.id, label: size.label, w: size.w, h: size.h, scale: s };
  }
  function setSize(id) {
    S.size = id;
    store.set('pixelriver-play:size', id);
    for (const b of sizeSeg.querySelectorAll('[data-size]')) b.setAttribute('aria-pressed', String(b.getAttribute('data-size') === id));
    layoutGame();
    focusGame();
  }

  // ------------------------------------------------------------------------------------------ full screen
  let idleTimer = 0;
  function wake() {
    if (!S.fs) return;
    fsbar.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => fsbar.classList.add('idle'), 2400);
  }
  function toggleFs() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else if (app.requestFullscreen) app.requestFullscreen().catch(() => toast.show({ text: 'Full screen is not available here', sub: 'Your browser refused it (the app pane may not allow it): open the window in your browser.', icon: 'alert' }));
  }
  function onFsChange() {
    S.fs = document.fullscreenElement === app;
    app.classList.toggle('fs', S.fs);
    closePad(false);
    requestAnimationFrame(() => {
      layoutGame();
      wake();
      focusGame();
    });
  }

  // ------------------------------------------------------------------------------------------ keys
  function onKey(ev) {
    const k = ev.key;
    // Esc closes the controller popover first (before the object menu, Edit mode and the rest)
    if (pad.open && k === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      closePad();
      return;
    }
    const mod = ev.ctrlKey || ev.metaKey;
    if (editor && !snap.open && !anyOpen() && editor.onKey(ev)) {
      ev.stopImmediatePropagation();
      return;
    }
    // the bare key only: Ctrl+F4, Shift+F2 and the like are the browser's or the game's
    if ((k === KEYS.snap || k === KEYS.fs || k === KEYS.pause) && !mod && !ev.altKey && !ev.shiftKey) {
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.repeat) return;
      if (!snap.open && !anyOpen()) {
        // with an object selected in Edit mode, the note is about it
        if (k === KEYS.snap) (editor && editor.selected() ? editor.noteAbout() : startSnap());
        else if (k === KEYS.fs) toggleFs();
        else if (k === KEYS.pause && S.kit) setPaused(!S.paused);
      }
      return;
    }
    if (snap.open && k === 'Escape' && !anyOpen()) {
      ev.preventDefault();
      closeSnap(true);
    } else if (snap.open && (ev.ctrlKey || ev.metaKey) && k.toLowerCase() === 'z' && !isTyping(ev.target)) {
      ev.preventDefault();
      undoMark();
    } else if (snap.open && (ev.ctrlKey || ev.metaKey) && k === 'Enter') {
      ev.preventDefault();
      sendNote();
    }
  }
  const isTyping = (t) => t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && t.type !== 'button'));

  // ------------------------------------------------------------------------------------------ capture
  /** The largest visible canvas of the game page. */
  function gameCanvas() {
    const w = win();
    try {
      // engines keep tiny helper canvases (1x1 texture probes): only one the player can see counts
      const list = [...w.document.querySelectorAll('canvas')].filter((c) => c.width >= 16 && c.height >= 16 && c.clientWidth >= 16 && c.clientHeight >= 16 && c.offsetParent !== null);
      return list.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0] || null;
    } catch {
      return null;
    }
  }
  /** Is a frame all one colour (a WebGL buffer read at the wrong moment)? */
  function looksBlank(canvas) {
    try {
      const c = document.createElement('canvas');
      c.width = 24;
      c.height = 14;
      const g = c.getContext('2d');
      g.drawImage(canvas, 0, 0, 24, 14);
      const d = g.getImageData(0, 0, 24, 14).data;
      for (let i = 4; i < d.length; i += 4) if (Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]) + Math.abs(d[i + 3] - d[3]) > 6) return false;
      return true;
    } catch {
      return false;
    }
  }
  /** Have the kit paint its next frame although its clock is paused (a capture reads that frame). */
  function repaintPaused() {
    const k = kitApi();
    try {
      if (k && typeof k.invalidate === 'function') k.invalidate();
    } catch {
      // the kit refused: the capture reads what the canvas holds
    }
  }
  /**
   * The game's frame as a PNG data URL: read in an animation frame queued after the game's own, so a WebGL canvas
   * still holds the frame it just drew. Scaled down to 2048 px on its longer side.
   */
  function captureFrame(tries = 0) {
    return new Promise((resolve) => {
      const canvas = gameCanvas();
      const w = win();
      if (!canvas || !w) return resolve({ url: null, why: 'no-canvas' });
      if (S.kit && S.paused) repaintPaused();
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        resolve({ url: null, why: 'no-frame' });
      }, 1500);
      w.requestAnimationFrame(() => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try {
          const big = Math.max(canvas.width, canvas.height);
          const k = big > 2048 ? 2048 / big : 1;
          const c = document.createElement('canvas');
          c.width = Math.round(canvas.width * k);
          c.height = Math.round(canvas.height * k);
          c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height);
          if (looksBlank(c) && tries < 2) return resolve(captureFrame(tries + 1));
          resolve({ url: c.toDataURL('image/png'), w: c.width, h: c.height });
        } catch (err) {
          resolve({ url: null, why: err && err.name === 'SecurityError' ? 'tainted' : 'failed' });
        }
      });
    });
  }
  /** The visible text of the game page's HTML (menus and HUDs drawn in the DOM are not in a canvas capture). */
  function overlayText() {
    try {
      const doc = win().document;
      const out = [];
      const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
      let len = 0;
      for (let n = walker.nextNode(); n && len < 1200; n = walker.nextNode()) {
        const t = n.nodeValue.replace(/\s+/g, ' ').trim();
        if (!t) continue;
        const el = n.parentElement;
        if (!el || el.closest('script,style,noscript')) continue;
        const cs = win().getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0 || el.getClientRects().length === 0) continue;
        out.push(t);
        len += t.length + 1;
      }
      return out.join(' · ').slice(0, 1200);
    } catch {
      return '';
    }
  }
  /** The moment of a note: build, seed, size, the kit's clock, state and events, console, overlay text. */
  function momentContext(vp) {
    /** @type {Record<string, unknown>} */
    const ctx = { build: S.loadedBuild, seed: S.seed, viewport: vp, fullscreen: S.fs, kit: Boolean(S.kit), wallMs: Math.round(performance.now() - S.loadedAt), console: S.console.slice(-30), overlayText: overlayText(), ...(editor && editor.pending() ? { liveEdits: editor.pending() } : {}) };
    try {
      ctx.url = win().location.pathname + win().location.search;
    } catch {
      // unreadable
    }
    const k = kitApi();
    if (k) {
      try {
        const st = k.state();
        Object.assign(ctx, { clock: st.clock, state: st.game, objectives: st.objectives, counters: st.counters, errors: st.errors });
        if (Array.isArray(st.entities)) ctx.entities = st.entities.slice(0, 60);
        const ev = k.events(0);
        if (ev && Array.isArray(ev.events)) ctx.events = ev.events.slice(-40);
      } catch {
        // the kit threw: the note goes without it
      }
    }
    return ctx;
  }

  // ------------------------------------------------------------------------------------------ the note editor
  // The note kit's (./note-kit.mts): a note is a name and points, each with tags, words and maybe a mark on the frame.
  // This window gives it the frame (a snap of the game, a file's picture) and hears when a note is saved or deleted.
  const noteHost = {
    ink: D.ink, tags: TAGS, limits: L, mod: MOD, token: TOKEN, toast: { show: (o) => toast.show(o) }, post, autoName: autoNameText,
    notes: () => S.notes,
    // note n's pictures are the page's files 2n-2 (the frame with its marks, or the frame) and 2n-1 (the clean frame)
    frameUrl: (note, clean) => `f/${2 * (note.n - 1) + (clean ? 1 : 0)}?r=${note.rev}`,
    title: (snap) => (snap.subject && snap.subject.file ? 'Note on a file' : 'Note on this moment'),
    sub: (snap) => (snap.subject && snap.subject.file ? snap.subject.file : [snap.context ? `Build ${S.loadedBuild ?? '?'}${snap.context.clock ? ` · frame ${snap.context.clock.frame}` : ''}` : '', aboutChip(snap)]),
    // "paused while you write" only for a snap of the game the kit paused (not an edit or a note on a file)
    hint: (snap) => (snap.edit === null && !snap.subject && S.kit && S.paused ? 'The game is paused while you write' : ''),
    noFrame: (snap) => (snap.subject && snap.subject.object ? `This note is about ${snap.subject.object.label || snap.subject.object.id}. ` : '') + (snap.edit ? 'This note has no frame.' : snap.why === 'tainted' ? 'The game drew images from another site, so the browser does not let the window read its frame.' : snap.why === 'no-frame' ? 'The game drew no frame in time (is its tab in the background?), so the window could not read one: the note carries the text on screen instead.' : 'This game draws no canvas the window can read (its screen is HTML): the note carries the text on screen instead.'),
    nameExample: 'e.g. "Hold box too small"',
    tooLarge: 'This snapshot is too large to send. Use a smaller window size (or the Desktop size), then snap again.',
    // a note on a file starts tagged as art or audio
    firstTags: (subject) => (subject && subject.file ? [subject.kind === 'audio' ? 'audio' : 'art'] : []),
    // a note about an object names it on its card
    subjectChip: (note) => (note.subject && note.subject.object ? h('div', { class: 'nfile' }, ic('cube', 13), h('span', { text: `About: ${note.subject.object.label || note.subject.object.id}` })) : null),
    isFresh: (n) => S.fresh.has(n),
    onClose(snap) {
      if (endWaiting) return endedHere(endWaiting);
      if (snap.pausedByUs) setPaused(false);
      return focusGame();
    },
    onSaved(note, edited) {
      if (note) {
        S.notes = S.notes.filter((x) => x.n !== note.n).concat([note]).sort((a, b) => a.n - b.n);
        S.fresh.add(note.n);
      }
      setTab('notes');
      renderNotes();
      toast.show(edited ? { text: `Note ${edited} updated`, sub: 'Your agent gets the new version.', icon: 'check' } : { text: `Sent to your agent: note ${note ? note.n : ''}`, sub: note && note.name ? `"${note.name}". Keep playing: replies show in Notes.` : 'Keep playing: replies show in Notes.', icon: 'check' });
      renderTabs();
    },
    onDeleted(n) {
      S.notes = S.notes.filter((x) => x.n !== n);
      drafts.delete(n);
      renderNotes();
      renderTabs();
    },
  };
  const N = noteKit(K, noteHost);
  const { snap, STATUS, dirty } = N;
  const { open: openSnap, close: closeSnap, undo: undoMark, send: sendNote, edit: editNote, askDelete, layout: layoutSnapPic, card: noteCard } = N;
  const snapEl = N.el;
  const [deleteSheet, discardSheet] = N.sheets;

  /** The object a note is about, as a chip in the editor's head; in a new note it can be taken off (a plain note then). */
  function aboutChip(state) {
    const o = state.subject && state.subject.object;
    if (!o) return null;
    const name = o.label || o.id;
    const off = () => {
      state.subject = null;
      fill(snapEl.querySelector('.st-sub'), noteHost.sub(state));
    };
    return h('span', { class: 'pill about', title: `This note is about ${name}: your agent gets the object with it` }, ic('cube', 12), h('span', { text: `About: ${name}` }),
      state.edit ? null : h('button', { class: 'about-x', type: 'button', title: 'Take the object off this note', 'aria-label': `Take ${name} off this note`, on: { click: off } }, ic('x', 11)));
  }
  let snapping = false;
  /** Snap the frame and open the note editor; `about` ({ object, pin }) makes it a note about that object. */
  async function startSnap(about = null) {
    if (snap.open || snapping || S.ended) return;
    snapping = true;
    try {
      await takeSnap(about);
    } finally {
      snapping = false;
    }
  }
  /**
   * Note about this (an object's menu in Edit mode, or F2 with an object selected): the frame is snapped as for any
   * note, its first point has a pin on the object (`pin`: the object's centre on the game view, 0 to 1; null when it
   * is out of view), the name is the object's, and the object goes with the note as its subject.
   */
  const noteAbout = (object, pin) => startSnap({ object, pin });
  /** A point of the game view (0 to 1) on the captured picture: the same point, unless the picture is the canvas alone. */
  function pinOnCapture(pin, cap) {
    if (!pin || !cap.url) return null;
    if (cap.method === 'dom') return pin;
    try {
      const r = gameCanvas().getBoundingClientRect();
      const at = [(pin[0] * frameEl.offsetWidth - r.left) / r.width, (pin[1] * frameEl.offsetHeight - r.top) / r.height];
      return at.every((v) => v >= 0 && v <= 1) ? at : null;
    } catch {
      return null;
    }
  }
  async function takeSnap(about = null) {
    const vp = layoutGame();
    try {
      const w = win();
      if (w && w.document.pointerLockElement) w.document.exitPointerLock();
    } catch {
      // no pointer lock
    }
    const wasPaused = S.paused;
    if (S.kit && !S.paused) setPaused(true);
    // already paused: a paused kit paints only after a change, and a WebGL canvas reads blank in a frame it did not paint
    else if (S.kit) repaintPaused();
    // the whole game view, HTML overlays included; the canvas alone when that fails
    let dom = null;
    try {
      dom = await captureGamePage(win(), { maxSide: 2048 });
    } catch (err) {
      dom = { url: null, why: String(err && err.message ? err.message : err) };
    }
    let cap = dom && dom.url && dom.w >= 16 && dom.h >= 16 ? { ...dom, method: 'dom' } : { ...(await captureFrame()), domWhy: dom ? dom.why || `the full view came out ${dom.w}x${dom.h}` : null };
    if (cap.url && !(cap.w >= 16 && cap.h >= 16)) cap = { url: null, why: 'failed', domWhy: cap.domWhy };
    const capture = { method: cap.url ? cap.method || 'canvas' : 'none', w: cap.w, h: cap.h, ...(cap.ms ? { ms: cap.ms } : {}), ...(cap.why ? { why: cap.why } : {}), ...(cap.domWhy ? { domWhy: String(cap.domWhy).slice(0, 300) } : {}), ...(cap.notes ? { notes: cap.notes.slice(0, 5).map((n) => String(n).slice(0, 200)) } : {}) };
    const moment = { image: cap.url, iw: cap.w, ih: cap.h, context: { ...momentContext(vp), capture }, pausedByUs: S.kit && !wasPaused, why: cap.why };
    if (!about) return openSnap(moment);
    const o = about.object;
    const at = pinOnCapture(about.pin, cap);
    openSnap({ ...moment, subject: { object: o }, name: `${o.label || o.id} (${o.typeLabel || o.type})`.slice(0, L.name), items: [{ tags: [], text: '', mark: at ? { kind: 'change', shape: 'pin', at } : null }] });
  }
  /**
   * The owner picked where object menus show (null: follow the default again): it holds at once and is saved in the
   * project's play folder on this computer. A save that fails puts the choice back and says so.
   */
  let prefBusy = 0;
  let prefDoneAt = 0;
  async function setMenuPref(value) {
    const was = S.prefs.objectMenu.own;
    S.prefs = { objectMenu: { ...S.prefs.objectMenu, own: value } };
    const body = new URLSearchParams();
    body.set('token', TOKEN);
    body.set('action', 'pref');
    body.set('key', 'objectMenu');
    body.set('value', value || '');
    prefBusy += 1;
    const r = await post(body);
    prefBusy -= 1;
    prefDoneAt = performance.now();
    if (r.ok && r.json.prefs && r.json.prefs.objectMenu) S.prefs = { objectMenu: { own: r.json.prefs.objectMenu.own || null, project: r.json.prefs.objectMenu.project || null } };
    else if (!r.ok) {
      S.prefs = { objectMenu: { ...S.prefs.objectMenu, own: was } };
      toast.show({ text: 'Your choice was not saved', sub: r.error, icon: 'alert' });
    }
    if (editor) editor.prefsChanged();
  }
  const MENU_WORDS = { game: 'on the game', panel: 'in the panel', both: 'both' };
  /**
   * What a poll says about where object menus show. A default the agent moved while the owner follows it moves an
   * open menu: the window says so once, and offers to keep the place it had as the owner's own choice.
   */
  function applyPrefs(prefs, started) {
    const got = prefs && prefs.objectMenu ? prefs.objectMenu : { own: null, project: null };
    const was = S.prefs.objectMenu;
    // a poll that left before the owner's last pick was saved does not know it yet
    const next = { own: prefBusy || started < prefDoneAt ? was.own : got.own || null, project: got.project || null };
    if (next.own === was.own && next.project === was.project) return;
    const before = editor ? editor.menuPlace() : null;
    S.prefs = { objectMenu: next };
    if (!editor) return;
    editor.prefsChanged();
    const after = editor.menuPlace();
    if (!before || !after || next.project === was.project || next.own || was.own || before.place === after.place) return;
    toast.show({ text: `Your agent moved the object menu: ${MENU_WORDS[after.place]}.`, icon: 'rail', timeout: 12000, actions: [{ label: `Keep ${MENU_WORDS[before.place]}`, run: () => setMenuPref(before.place) }] });
  }
  async function post(body) {
    try {
      const res = await fetch(location.pathname, { method: 'POST', body, credentials: 'same-origin', headers: { accept: 'application/json' } });
      const type = res.headers.get('content-type') || '';
      if (type.includes('application/json')) {
        const json = await res.json();
        if (res.ok && json && json.ok) return { ok: true, json };
        return { ok: false, error: (json && json.error) || `PixelRiver answered ${res.status}.` };
      }
      if (res.status === 410) return { ok: false, error: 'This playtest window has ended. Ask your agent to open it again.' };
      if (res.status === 409) return { ok: false, error: 'Your last send is still being saved. Wait a moment, then send again.' };
      if (res.status === 413) return { ok: false, error: 'That note is too large to send. Snap at a smaller size.' };
      return { ok: false, error: `PixelRiver could not save it (HTTP ${res.status}). Try again.` };
    } catch {
      return { ok: false, error: 'PixelRiver could not be reached. Is the window still open on your agent\'s side? Try again.' };
    }
  }

  // ------------------------------------------------------------------------------------------ live state
  let polling = 0;
  /**
   * Polls in a row that found no server for this window: refused (its server stopped: the session ended, timed out or
   * was replaced, and the server closes at once), "not found" (a newer window's server on the same port) or an answer
   * that is not this window's JSON. A few in a row end the window as `gone`.
   */
  let unanswered = 0;
  const GONE_AFTER = 3;
  /** One poll at a time: a slow answer is never applied after a newer one. */
  let pollBusy = false;
  async function poll() {
    if (S.ended || pollBusy) return;
    pollBusy = true;
    try {
      await pollOnce();
    } finally {
      pollBusy = false;
    }
  }
  async function pollOnce() {
    let body = null;
    const started = performance.now();
    try {
      const res = await fetch(`${location.pathname.replace(/\/?$/, '/')}api/live`, { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' } });
      if (res.status === 410) {
        const b = await res.json().catch(() => null);
        return endedHere(b && b.state);
      }
      if (res.status === 403) return endedHere('lost');
      // a busy or failing server is still there: try again next round
      if (!res.ok && res.status !== 404) return;
      body = res.ok && (res.headers.get('content-type') || '').includes('application/json') ? await res.json().catch(() => null) : null;
    } catch {
      body = null;
    }
    if (!body || !body.session) {
      unanswered += 1;
      if (unanswered >= GONE_AFTER) endedHere('gone');
      return;
    }
    unanswered = 0;
    applyLive(body, started);
  }
  let notesKey = '';
  function applyLive(body, started = performance.now()) {
    const before = S.session.build ? S.session.build.n : 0;
    const prevNotes = new Map(S.notes.map((n) => [n.n, n]));
    const key = JSON.stringify(body.notes);
    const notesChanged = key !== notesKey;
    notesKey = key;
    S.session = body.session;
    S.notes = body.notes;
    S.home = body.home || null;
    applyPrefs(body.prefs, started);
    const verdictsKey = JSON.stringify(body.verdicts || []);
    if (verdictsKey !== JSON.stringify(S.verdicts)) {
      S.verdicts = body.verdicts || [];
      renderVerdict();
    }
    for (const n of S.notes) {
      const old = prevNotes.get(n.n);
      if (!old) continue;
      const said = n.thread.length > old.thread.length ? n.thread[n.thread.length - 1] : null;
      if (old.status !== n.status || said) S.fresh.add(n.n);
      // answered while the player is elsewhere: the Notes tab says so
      if ((old.status !== n.status || said) && S.tab !== 'notes') S.unread.add(n.n);
      // the agent's words, or a status the player should act on, as a toast too
      if (said || (old.status !== n.status && (n.status === 'fixed' || n.status === 'question'))) {
        const st = said && said.status ? said.status : n.status;
        toast.show({ text: `Note ${n.n}${n.name ? ` "${n.name}"` : ''}: ${STATUS[st] ? STATUS[st][0] : st}`, sub: said && said.say ? said.say : null, icon: STATUS[st] ? STATUS[st][1] : 'chat', timeout: 7000 });
      }
    }
    const after = S.session.build ? S.session.build.n : 0;
    if (after > before && S.wantReload) {
      S.wantReload = false;
      const land = () => {
        toast.show({ text: `Build ${after} is ready: reloading the game`, icon: 'refresh' });
        loadGame();
        if (S.tab === 'files') loadFiles();
      };
      // edits made while it built: the player decides before they are dropped
      // (a question already open about them gives way to this one)
      if (editor && editor.pending()) {
        if (reloadSheet.open) reloadSheet.close();
        guardEdits({ title: `Build ${after} is ready`, verb: 'Loading it', go: land, keep: 'Keep playing this build' });
      } else land();
    }
    if (S.session.buildError && S.wantReload) {
      S.wantReload = false;
    }
    // ended from outside the window (pixelriver play stop) before its server closed
    if (S.session.ended) return endedHere('done');
    renderTop();
    renderErr();
    // a newer build loaded: an answered checkpoint folds to one line
    renderVerdict();
    for (const n of [...S.unread]) if (!S.notes.some((x) => x.n === n)) S.unread.delete(n);
    renderTabs();
    // redrawing on every poll would take the focus off Edit and Delete and could drop a click
    if (notesChanged || S.fresh.size) renderNotes();
  }
  /**
   * The window has ended (the player ended the session, it timed out, a newer window replaced it, or this browser lost
   * its session): the game stops and the whole window becomes one closing screen with the notes and what became of
   * them. A page cannot close a tab the player opened, so it says how.
   */
  let endWaiting = null;
  function endedHere(state) {
    if (S.ended) return;
    // a note being written stays until the player closes it (they may copy its words): then the closing screen
    if (snap.open && dirty()) {
      if (!endWaiting) {
        endWaiting = state || 'done';
        clearInterval(polling);
        N.fail('This playtest window has ended: this note can no longer be sent. Copy its words if you want them, then close it.');
      }
      return;
    }
    S.ended = state || endWaiting || 'done';
    clearInterval(polling);
    clearInterval(pad.timer);
    clearInterval(buildClock);
    pad.timer = 0;
    pad.check = null;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    for (const d of [viewer, deleteSheet, discardSheet, endSheet, reloadSheet, help]) if (d && d.open) d.close();
    if (editor) editor.detach();
    stopAudio();
    stopModel();
    models.stopThumbs();
    snap.open = false;
    const notes = [...S.notes].sort((a, b) => a.n - b.n);
    // the receipt: how many notes went, and what has become of them
    const sum = { fixed: 0, work: 0, answer: 0, wontfix: 0 };
    for (const n of notes) sum[n.status === 'fixed' ? 'fixed' : n.status === 'question' ? 'answer' : n.status === 'wontfix' ? 'wontfix' : 'work'] += 1;
    const parts = [sum.fixed ? `${sum.fixed} fixed` : null, sum.work ? `${sum.work} in work` : null, sum.answer ? `${sum.answer} waiting on your answer` : null, sum.wontfix ? `${sum.wontfix} left as ${sum.wontfix === 1 ? 'it is' : 'they are'}` : null].filter(Boolean);
    const went = notes.length ? `${notes.length} ${plural(notes.length, 'note')} went to your agent: ${parts.join(', ')}.` : 'You sent no notes this time.';
    const words = {
      done: ['Playtest ended', went],
      timeout: ['This playtest window timed out', `${went} Ask your agent to open the window again to keep playing.`],
      superseded: ['A newer playtest window replaced this one', 'Use the newer window: your agent gave you its link.'],
      failed: ['This playtest window stopped', `${went} Ask your agent to open the window again.`],
      lost: ['This window lost its session', 'Open the link your agent gave you again: your notes are kept.'],
      gone: ['This playtest window has closed', `It stopped answering: the session ended, timed out or a newer window replaced it. ${notes.length ? 'The notes you sent are with your agent.' : ''}`.trim()],
    }[S.ended] || ['This playtest window has ended', went];
    const tip = h('p', { class: 'ended-tip', role: 'status', hidden: true, text: `Your browser keeps tabs it did not open: close this one with ${MAC ? '⌘W' : 'Ctrl+W'}.` });
    const closeTab = () => {
      window.close();
      setTimeout(() => { tip.hidden = false; }, 250);
    };
    const list = notes.length ? h('ul', { class: 'ended-list' }, notes.map((n) => {
      const st = STATUS[n.status] || STATUS.sent;
      const said = n.thread.filter((m) => m.say).slice(-1)[0];
      return h('li', null,
        h('div', { class: 'ended-row' }, h('span', { class: 'num', text: String(n.n) }), h('span', { class: 'ended-name', text: n.name || `Note ${n.n}` }), h('span', { class: `st s-${n.status}` }, ic(st[1], 12), st[0])),
        said ? h('div', { class: 'ended-said' }, h('b', { text: 'Agent: ' }), vis(said.say)) : null);
    })) : null;
    document.title = `PixelRiver: playtest ended${S.session.title ? ` · ${S.session.title}` : ''}`;
    // the kit's closing screen: done (a check that draws once) when the player ended it, closed (a lock) otherwise
    const done = S.ended === 'done';
    const glyph = ic(done ? 'check' : 'lock', 28);
    if (done) glyph.firstChild.setAttribute('class', 'draw');
    const fact = (...kids) => h('span', { class: 'pill pill-lg k-todo' }, kids);
    const closing = h('section', { class: 'ended closing' + (done ? '' : ' k-closed') },
      h('div', { class: 'closing-icon' }, glyph),
      h('h1', { text: words[0] }),
      h('p', { class: 'closing-lead', text: words[1] }),
      h('div', { class: 'closing-meta' }, fact(D.game || 'Your game'), S.session.build ? fact('Build ', h('b', { text: String(S.session.build.n) })) : null, fact(h('b', { text: String(notes.length) }), ` ${plural(notes.length, 'note')}`)),
      list ? h('div', { class: 'closing-body' }, list) : null,
      h('p', { class: 'closing-next', text: 'You can close this tab and go back to your agent.' }),
      h('div', { class: 'closing-actions' }, h('button', { class: 'btn btn-primary btn-lg', type: 'button', on: { click: closeTab } }, 'Close this tab')),
      tip);
    // the window becomes a document page: the kit's top bar, the closing screen in its column, the footer. The game's
    // frame goes with the app, so the game stops.
    const main = app.parentElement;
    const part = (id) => {
      const t = /** @type {HTMLTemplateElement} */ (document.getElementById(id));
      return t ? /** @type {DocumentFragment} */ (t.content.cloneNode(true)) : null;
    };
    const head = part('pr-doc-head');
    const tail = part('pr-doc-foot');
    // the bar keeps naming what the window named: the game
    const barName = head ? /** @type {HTMLElement} */ (head.querySelector('.pr-name')) : null;
    if (barName && D.game) {
      barName.textContent = D.game;
      barName.title = D.game;
    }
    main.replaceChildren(...main.querySelectorAll(':scope > style'), closing);
    document.body.classList.remove('app-on');
    document.body.classList.add('doc');
    if (head) main.before(head);
    if (tail) main.after(tail);
  }

  // ------------------------------------------------------------------------------------------ actions
  /**
   * Anything that starts the game fresh (a reload, a restart, a build that lands) drops the changes in Tweaks that
   * were not kept: with some, it asks first. `go` runs after a Keep changes that landed, or when the player drops them.
   */
  function guardEdits({ title, verb, go, keep = 'Cancel' }) {
    const pending = editor ? editor.pending() : 0;
    if (!pending) return go();
    fill(reloadSheet, K.sheetHead({ id: 'reload-title', title, close: () => reloadSheet.close(), fk: 'reload-x' }),
      h('div', { class: 'sheet-body' }, h('p', { style: 'margin:10px 0', text: `You have ${pending} ${plural(pending, 'change')} in Tweaks that ${pending === 1 ? 'is' : 'are'} not kept yet. ${verb} starts the game fresh without ${pending === 1 ? 'it' : 'them'}.` })),
      h('div', { class: 'sheet-foot' },
        h('button', { class: 'btn', type: 'button', on: { click: () => reloadSheet.close() } }, keep), h('span', { class: 'grow' }),
        h('button', { class: 'btn', type: 'button', on: { click: () => { reloadSheet.close(); go(); } } }, `Drop ${pending === 1 ? 'it' : 'them'}`),
        h('button', { class: 'btn btn-primary', type: 'button', on: { click: async () => {
          reloadSheet.close();
          if (await editor.applyAll()) go();
          else toast.show({ text: 'Not everything was kept', sub: `Nothing was reloaded: your changes are still here. ${verb} once they are kept or you drop them.`, icon: 'alert' });
        } } }, 'Keep changes, then continue')));
    reloadSheet.showModal();
  }
  async function rebuild(sure = false) {
    if (S.session.building) return;
    if (sure !== true) return guardEdits({ title: 'Keep your changes first?', verb: 'Reloading', go: () => rebuild(true) });
    const body = new URLSearchParams();
    body.set('token', TOKEN);
    body.set('action', 'rebuild');
    S.wantReload = true;
    const r = await post(body);
    if (!r.ok) {
      S.wantReload = false;
      toast.show({ text: 'The rebuild did not start', sub: r.error, icon: 'alert' });
      return;
    }
    // the build pill says it from here on; the game reloads when the build is ready
    S.session.building = { since: new Date().toISOString(), n: (S.session.build ? S.session.build.n : 0) + 1 };
    renderTop();
  }
  async function endSession() {
    endSheet.close();
    const body = new URLSearchParams();
    body.set('token', TOKEN);
    body.set('action', 'end');
    const r = await post(body);
    if (!r.ok && !/ended/.test(r.error || '')) {
      toast.show({ text: 'Could not end the session', sub: r.error, icon: 'alert' });
      return;
    }
    endedHere('done');
  }
  function restart(sure = false) {
    if (sure !== true) return guardEdits({ title: 'Restart without your changes?', verb: 'Restarting', go: () => restart(true) });
    loadGame();
    toast.show({ text: 'Restarted', icon: 'refresh', timeout: 2200 });
    focusGame();
  }

  // ------------------------------------------------------------------------------------------ render: top, errors
  /** Notes the agent marked fixed after the build being played was made: what "Reload with fixes" brings. */
  const fixesSinceBuild = () => S.notes.filter((n) => {
    if (n.status !== 'fixed') return false;
    const m = [...n.thread].reverse().find((x) => x.status === 'fixed');
    return m && m.at && (!S.session.build || m.at > S.session.build.builtAt);
  }).length;
  /** When "Reload with fixes" last became available: it pulses once then, the window's one call for attention. */
  let fixesAt = 0;
  let hadFixes = false;
  /** What the pills last showed: a poll that changed nothing draws nothing again. */
  let pillsKey = '';
  const fillPills = (key, kids) => {
    const k = JSON.stringify(key);
    if (k === pillsKey) return;
    pillsKey = k;
    fill(topMid, kids());
  };
  /** The top bar's pills, in one order: Live, the build (or the build being made), Paused, what is wrong with the kit. */
  function renderTop() {
    const b = S.session.build;
    const g = S.session.building;
    // while editing, the Edit switch says the game is held
    const editing = Boolean(toolbar && toolbar.classList.contains('editing'));
    // a build in work: its number, how long it has taken, and how long the last one took
    const sec = g ? Math.max(0, Math.round((Date.now() - Date.parse(g.since)) / 1000)) : 0;
    const lastSec = b && !b.reused && b.ms >= 1000 ? Math.round(b.ms / 1000) : 0;
    const nextN = g ? (Number.isSafeInteger(g.n) ? g.n : (b ? b.n : 0) + 1) : 0;
    if (g && !buildClock) buildClock = setInterval(renderTop, 1000);
    if (!g && buildClock) {
      clearInterval(buildClock);
      buildClock = 0;
    }
    fillPills([b && b.builtAt, S.loadedBuild ?? (b && b.n), S.paused && !editing, S.kit, S.kitStarting, g ? [nextN, Number.isFinite(sec) ? sec : 0] : null], () => [
      h('span', { class: 'pill k-live' }, 'Live'),
      g ? h('span', { class: 'pill k-info', 'data-building': '', title: `You keep playing build ${S.loadedBuild ?? (b ? b.n : '?')} until the new one is ready` }, h('span', { class: 'spin' }), `Building build ${nextN}`, Number.isFinite(sec) ? ` · ${sec} s` : null, lastSec ? h('span', { class: 'wide-only', text: ` (about ${lastSec} s last time)` }) : null)
        : b ? h('span', { class: 'pill', title: `Built ${b.builtAt}` }, 'Build ', h('b', { text: String(S.loadedBuild ?? b.n) })) : null,
      S.paused && !editing ? h('span', { class: 'pill k-warn', 'data-paused': '', title: `The game is paused: ${KEY_LABEL.pause} resumes it` }, 'Paused', h('span', { class: 'kbd', text: KEY_LABEL.pause })) : null,
      S.kit === false ? h('span', { class: 'pill k-warn', title: 'Pause and the game state need the playtest kit; snapshots and notes still work' }, 'No playtest kit') : null,
      S.kitStarting ? h('span', { class: 'pill k-warn', title: 'The game has not finished starting. It may have failed: a note carries its errors' }, 'Game still starting…') : null]);
    const fixes = fixesSinceBuild();
    const failed = Boolean(S.session.buildError);
    const busy = Boolean(g);
    if (fixes && !hadFixes) fixesAt = performance.now();
    hadFixes = Boolean(fixes);
    const label = fixes ? 'Reload with fixes' : 'Reload latest';
    // a rebuild that failed is tried again from the error bar, not from here; one in work is said by the build pill
    reloadBtn.disabled = busy || failed;
    // the reload is offered when it brings fixes and can be pressed
    const offer = Boolean(fixes) && !busy && !failed;
    reloadBtn.className = 'btn reload' + (offer ? ' btn-primary' : '') + (offer && performance.now() - fixesAt < 3600 ? ' pulse' : '');
    fill(reloadBtn, ic('refresh', 16), h('span', { class: 'lbl-wide', text: label }), h('span', { class: 'lbl-narrow', text: 'Reload' }), fixes ? h('span', { class: 'count', text: String(fixes) }) : null);
    reloadBtn.setAttribute('aria-label', fixes ? `${label} (${fixes})` : label);
    reloadBtn.title = failed ? 'The last rebuild failed. Fix it or press Try again.' : busy ? `Build ${nextN} is being made: the game reloads when it is ready` : fixes ? `Your agent fixed ${fixes} ${plural(fixes, 'note')} since this build: build its changes and reload the game` : 'Build your agent\'s latest changes and reload the game';
    // one filled button: the reload when it is offered, else Keep changes while Tweaks has some, else Note
    if (noteBtn) noteBtn.className = offer ? 'btn btn-lg' : 'btn btn-lg btn-primary';
    if (offered !== offer) {
      offered = offer;
      if (editor) editor.refreshBar();
    }
    // Home shows only while its page runs
    if (homeLink) {
      homeLink.hidden = !S.home;
      if (S.home) homeLink.href = S.home;
    }
  }
  /** Whether Reload with fixes is the filled button now (Keep changes and Note then are not). */
  let offered = false;
  /** Ticks the build pill's seconds while a build is being made. */
  let buildClock = 0;
  function renderErr() {
    const e = S.session.buildError;
    errbar.hidden = !e;
    if (!e) return;
    const raw = String(e.text).split('\n').map((l) => l.trim()).filter(Boolean);
    // the compiler's own line: the last one that names an error, else the last line
    const line = [...raw].reverse().find((l) => /error/i.test(l) && !/^build failed/i.test(l)) || raw[raw.length - 1] || '';
    const n = S.loadedBuild ?? (S.session.build ? S.session.build.n : null);
    fill(errbar, ic('alert', 16),
      h('div', { class: 'errbar-text' }, h('span', { class: 'errbar-say', text: `The new build failed. You are still on build ${n ?? '?'}. Your agent has the error.` }), line ? h('span', { class: 'errbar-raw', title: e.text }, vis(line.slice(0, 300))) : null),
      h('button', { class: 'btn btn-sm', type: 'button', on: { click: () => rebuild() } }, 'Try again'));
  }
  function renderPause() {
    for (const b of pauseBtns) {
      b.disabled = !S.kit;
      b.setAttribute('aria-pressed', String(Boolean(S.paused)));
      const word = S.paused ? 'Resume' : 'Pause';
      b.title = S.kit ? `${word} (${KEY_LABEL.pause})` : S.kit === false ? 'Pause needs the playtest kit (this build has none)' : 'Waiting for the game…';
      b.setAttribute('aria-label', word);
      // in the tools row the button says what it does, with its key; in full screen it is its icon
      fill(b, ic(S.paused ? 'play' : 'pause', 15), b.classList.contains('tpause') ? [h('span', { class: 'tl', text: word }), K.kbd(KEY_LABEL.pause)] : null);
    }
    if (editor) editor.onPause(S.paused);
    // the Paused pill of the top bar
    if (topMid) renderTop();
  }

  // ------------------------------------------------------------------------------------------ render: Notes
  /** The words typed into a note's answer field, kept while the list is drawn again (note number: text). */
  const drafts = new Map();
  /** Notes whose answer is on its way to the server. */
  const answering = new Set();
  const timeOf = (iso) => {
    try {
      return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  };
  /** Where `text` goes on after the first `len` characters of its form with every run of white space as one space. */
  function afterWords(text, len) {
    let at = 0;
    let seen = 0;
    while (at < text.length && /\s/.test(text[at])) at += 1;
    while (at < text.length && seen < len) {
      if (/\s/.test(text[at])) while (at < text.length && /\s/.test(text[at])) at += 1;
      else at += 1;
      seen += 1;
    }
    return text.slice(at);
  }
  /**
   * A note's card: the note kit's, then what this window adds to it. The build it was sent on leads the line under the
   * title. A note the window named from its own words does not say them twice: its first point goes on where the title
   * stops. The player's answers sit in the thread, after the agent's words they answer, and a note the agent asked
   * about ends with a field to answer in (Enter sends it; the note is then "sent" again).
   */
  function card(n) {
    const el = noteCard(n);
    const meta = el.querySelector('.ncard-meta');
    if (meta && n.build != null) meta.prepend(h('span', { text: `Build ${n.build} ·` }));
    const first = n.named ? -1 : n.items.findIndex((it) => it.text);
    const stem = n.name.replace(/…$/, '');
    const li = first >= 0 ? el.querySelectorAll('.npts > .npt')[first] : null;
    if (li && stem && n.items[first].text.replace(/\s+/g, ' ').trim().startsWith(stem)) {
      const it = n.items[first];
      const tail = afterWords(it.text, stem.length);
      const rest = tail.replace(/^[\s.!?;:,]+/, '');
      const p = li.querySelector('.ntext');
      // cut in the middle of a clause: the point picks the sentence up with the mark the title ends on
      if (rest) fill(p, /^\s*[.!?;:]/.test(tail) ? null : '…', vis(rest, true));
      else if (it.mark) {
        p.classList.add('faint');
        p.textContent = it.mark.kind === 'keep' ? 'Keep this' : 'Change this';
      } else if (it.tags.length) p.remove();
      else li.remove();
      const pts = el.querySelector('.npts');
      if (pts && !pts.children.length) pts.remove();
    }
    const asked = n.status === 'question';
    if (n.answers.length || asked) {
      let thread = el.querySelector('.thread');
      if (!thread) {
        thread = h('div', { class: 'thread' });
        el.append(thread);
      }
      if (n.answers.length) {
        const said = [...thread.children].map((node, i) => ({ node, at: (n.thread[i] && n.thread[i].at) || '', mine: 0 }));
        const mine = n.answers.map((a) => ({
          node: h('div', { class: 'reply mine' }, ic('message', 14), h('div', { class: 'reply-body' }, h('div', { class: 'reply-head' }, h('b', { text: 'You' }), h('span', { class: 'grow' }), a.at ? h('span', { class: 'reply-time', text: timeOf(a.at) }) : null), h('div', null, vis(a.text, true)))),
          at: a.at || '~',
          mine: 1,
        }));
        // by time; an answer goes after the agent's words of the same moment
        fill(thread, said.concat(mine).map((x, i) => ({ ...x, i })).sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : x.mine - y.mine || x.i - y.i)).map((x) => x.node));
      }
      if (asked) {
        const busy = answering.has(n.n);
        const send = h('button', { class: 'btn btn-sm btn-icon', type: 'button', title: 'Send your answer (Enter)', 'aria-label': `Send your answer on note ${n.n}`, disabled: busy, on: { click: () => sendAnswer(n.n) } }, busy ? h('span', { class: 'spin' }) : ic('send', 14));
        const ta = h('textarea', { class: 'ta', rows: '1', maxlength: String(L.text), placeholder: 'Answer…', 'aria-label': `Your answer to your agent on note ${n.n}`, 'data-fk': `answer-${n.n}`, 'data-answer': String(n.n), value: drafts.get(n.n) || '', on: {
          input: (ev) => drafts.set(n.n, ev.target.value),
          keydown: (ev) => {
            if (ev.key !== 'Enter' || ev.shiftKey || ev.isComposing) return;
            ev.preventDefault();
            sendAnswer(n.n);
          },
        } });
        el.append(h('div', { class: 'nanswer' }, ta, send));
      }
    }
    return el;
  }
  async function sendAnswer(n) {
    const text = (drafts.get(n) || '').trim();
    if (!text || answering.has(n)) return;
    answering.add(n);
    renderNotes();
    const body = new URLSearchParams();
    body.set('token', TOKEN);
    body.set('action', 'answer');
    body.set('n', String(n));
    body.set('text', text);
    const r = await post(body);
    answering.delete(n);
    if (!r.ok) {
      toast.show({ text: 'Your answer was not sent', sub: r.error, icon: 'alert' });
      renderNotes();
      return;
    }
    drafts.delete(n);
    const note = r.json.note;
    S.notes = S.notes.filter((x) => x.n !== note.n).concat([note]).sort((a, b) => a.n - b.n);
    S.fresh.add(note.n);
    renderNotes();
  }
  /** Before the first note the tab says what a note is and which keys there are (nothing is laid over the game). */
  const firstOpen = () => h('div', { class: 'nfirst' },
    h('p', { class: 'nfirst-say', text: `Play as usual. When something is off, or great, press ${KEY_LABEL.snap}. The moment is saved and you say what you saw. Your agent starts on it while you keep playing.` }),
    h('p', { class: 'nfirst-keys keyhint' }, [[KEY_LABEL.snap, 'note'], [KEY_LABEL.pause, 'pause'], [KEY_LABEL.fs, 'full screen']].map(([k, what]) => h('span', null, K.kbd(k), what))));
  function renderNotes() {
    if (S.tab !== 'notes') return;
    const list = [...S.notes].reverse();
    K.keepFocus(notesList, () => fill(notesList, list.length ? h('div', { class: 'nlist' }, list.map(card)) : firstOpen()));
    S.fresh.clear();
  }

  // ------------------------------------------------------------------------------------------ render: Files
  const sizeText = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`);
  const KIND_INFO = { texture: ['Textures', 'image'], audio: ['Audio', 'wave'], model: ['Models', 'cube'], font: ['Fonts', 'file'], data: ['Data', 'file'], video: ['Video', 'film'], other: ['Other', 'file'] };
  function loadedSet() {
    const set = new Set();
    try {
      for (const e of win().performance.getEntriesByType('resource')) {
        try {
          const u = new URL(e.name);
          if (u.origin === location.origin) set.add(decodeURIComponent(u.pathname.replace(/^\/+/, '')));
        } catch {
          // not a URL
        }
      }
    } catch {
      // no game page
    }
    return set;
  }
  async function loadFiles() {
    const n = S.session.build ? S.session.build.n : 0;
    if (S.files && S.filesBuild === n) return renderFiles();
    fill(filesPane, h('div', { class: 'empty' }, h('span', { class: 'spin' }), 'Reading the build…'));
    S.filesError = null;
    try {
      await buildFileList();
    } catch (err) {
      S.filesError = err.message;
    }
    renderFiles();
  }
  function renderFiles() {
    if (S.tab !== 'files') return;
    if (!S.files) {
      fill(filesPane, h('div', { class: 'empty' }, h('span', { class: 'card-ico' }, ic('alert', 20)), h('b', { text: 'The file list could not be read' }), h('p', { text: S.filesError || 'Reading it again may work.' }), h('button', { class: 'btn btn-sm', type: 'button', on: { click: () => loadFiles() } }, ic('refresh', 14), 'Try again')));
      return;
    }
    const all = S.files;
    const loaded = loadedSet();
    const q = S.query.trim().toLowerCase();
    const shown = all.filter((f) => (S.filter === 'all' || f.kind === S.filter || (S.filter === 'other' && !['texture', 'audio', 'model'].includes(f.kind))) && (!q || f.path.toLowerCase().includes(q) || (f.source || '').toLowerCase().includes(q)));
    const count = (k) => all.filter((f) => (k === 'other' ? !['texture', 'audio', 'model'].includes(f.kind) : f.kind === k)).length;
    // one line of chips: the kinds this build has (All always)
    const chips = [['all', 'All', all.length, 'Every file'], ['texture', 'Images', count('texture'), 'Textures and images'], ['audio', 'Audio', count('audio'), 'Sounds and music'], ['model', '3D', count('model'), '3D models'], ['other', 'Other', count('other'), 'Fonts, data, video and the rest']].filter(([k, , c]) => k === 'all' || c || S.filter === k);
    // a long list can be narrowed by name; a short one is read at a glance
    const find = all.length > 30 || q ? h('input', { class: 'field-input', type: 'search', placeholder: 'Find a file…', value: S.query, 'aria-label': 'Find a file', 'data-fk': 'fsearch', on: { input: (ev) => { S.query = ev.target.value; K.keepFocus(filesPane, renderFiles); } } }) : null;
    const groups = ['texture', 'audio', 'model', 'font', 'data', 'video', 'other'].map((k) => [k, shown.filter((f) => f.kind === k)]).filter(([, l]) => l.length);
    const some = all.some((f) => loaded.has(f.path));
    K.keepFocus(filesPane, () => fill(filesPane,
      h('div', { class: 'fbar' }, find,
        chips.length > 2 ? h('div', { class: 'chips', role: 'group', 'aria-label': 'Show' }, chips.map(([k, label, c, tip]) => h('button', { class: 'chip', type: 'button', title: tip, 'aria-pressed': String(S.filter === k), on: { click: () => { S.filter = k; renderFiles(); } } }, label, h('span', { class: 'n', text: String(c) })))) : null,
        h('p', { class: 'fnote' }, some ? h('span', { class: 'ldot' }) : null, `${some ? 'The game has loaded these so far' : 'The game has loaded none of these yet'} · build ${S.filesBuild || '?'}${S.filesTruncated ? ' · not every file is listed' : ''}`)),
      groups.length ? groups.map(([k, l]) => [h('div', { class: 'fgroup' }, h('span', { class: 'eyebrow', text: `${KIND_INFO[k][0]} · ${l.length}` })), h('div', { class: 'flist' }, l.slice(0, 400).map((f) => fileRow(f, loaded.has(f.path)))), l.length > 400 ? h('p', { class: 'sec-hint', style: 'padding:0 14px', text: `${l.length - 400} more: narrow them by name.` }) : null]) : h('div', { class: 'empty' }, all.length ? 'No file matches.' : 'No asset files: everything is code-made.')));
  }
  const baseName = (p) => p.split('/').pop();
  function fileRow(f, isLoaded) {
    let thumb;
    if (f.kind === 'texture' && !/\.(ktx2|basis|dds)$/i.test(f.path)) thumb = h('span', { class: 'fthumb pic' }, h('img', { src: fileUrl(f), alt: '', loading: 'lazy', decoding: 'async' }));
    else if (isViewable(f)) {
      thumb = h('span', { class: 'fthumb model', 'data-model': f.path });
      fillThumb(thumb, f.path);
      wantThumb(f);
    } else thumb = h('span', { class: 'fthumb' }, ic(KIND_INFO[f.kind] ? KIND_INFO[f.kind][1] : 'file', 18));
    return h('button', { class: 'frow', type: 'button', title: f.path, 'data-path': f.path, 'aria-label': `${baseName(f.source || f.path)}${isLoaded ? ' (loaded by the game)' : ''}`, on: { click: () => openViewer(f) } }, thumb,
      h('span', { class: 'ftext' }, h('span', { class: 'fname', text: baseName(f.source || f.path) }), h('span', { class: 'fsub', text: `${sizeText(f.size)}${f.made ? ' · made with ' + (f.made.provider || 'a service') : f.source ? ' · ' + f.source : ''}` })),
      isLoaded ? h('span', { class: 'ldot', title: 'Loaded by the game' }) : null);
  }
  const fileUrl = (f) => '/' + f.path.split('/').map(encodeURIComponent).join('/');

  // ------------------------------------------------------------------------------------------ 3D models
  // The vendored three.js viewer (vendor/three-viewer, served as m/three-viewer.mjs) loads on first use, as a module
  // script carrying this page's nonce: its shared parts are ./review-media.mts modelKit's. One small renderer makes
  // the Files tab's previews, one model at a time; the viewer has its own while it is open. A note on a model is a
  // snapshot of the view the player turned to, marked up as a frame.
  const isViewable = (f) => /\.(glb|gltf)$/i.test(f.path);
  const models = modelKit(K, NONCE, (f) => fileUrl(f));
  const { loadThree, cssVar, studioScene, loadGltf, frameModel, modelStats, disposeModel, fillThumb, wantThumb } = models;

  // the viewer: turn (drag), zoom (wheel or pinch), pan (right-drag); animations; a note on the view
  let mv = null;
  function stopModel() {
    if (!mv) return;
    cancelAnimationFrame(mv.raf);
    mv.ro.disconnect();
    if (mv.controls) mv.controls.dispose();
    if (mv.obj) disposeModel(mv.obj);
    if (mv.scene && mv.scene.environment) mv.scene.environment.dispose();
    mv.renderer.dispose();
    mv.renderer.forceContextLoss();
    mv = null;
  }
  async function startModel(f, vstage, tools, facts, noteBtn) {
    stopModel();
    let T;
    try {
      T = await loadThree();
    } catch (err) {
      fill(vstage, h('div', { class: 'callout c-rej' }, ic('alert', 16), h('div', { text: err.message })));
      return;
    }
    // the sheet closed (or shows another file) while the viewer loaded: nothing to start
    if (!viewer.open || !vstage.isConnected) return;
    const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = T.SRGBColorSpace;
    renderer.toneMapping = T.ACESFilmicToneMapping;
    const scene = studioScene(T, renderer);
    scene.background = new T.Color(cssVar('--stage'));
    const camera = new T.PerspectiveCamera(35, 1, 0.01, 1000);
    const controls = new T.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    let last = performance.now();
    const state = { renderer, scene, camera, controls, mixer: null, obj: null, raf: 0, ro: new ResizeObserver(() => size()), f };
    mv = state;
    const size = () => {
      const w = Math.max(1, vstage.clientWidth);
      const hh = Math.max(1, vstage.clientHeight);
      renderer.setSize(w, hh, false);
      camera.aspect = w / hh;
      camera.updateProjectionMatrix();
    };
    const loop = () => {
      if (mv !== state) return;
      state.raf = requestAnimationFrame(loop);
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (state.mixer) state.mixer.update(dt);
      controls.update();
      renderer.render(scene, camera);
    };
    let gltf;
    try {
      gltf = await loadGltf(T, f);
    } catch (err) {
      if (mv !== state) return;
      stopModel();
      const draco = /draco/i.test(String(err && err.message));
      fill(vstage, h('div', { class: 'callout c-rej' }, ic('alert', 16), h('div', { text: draco ? 'This model uses Draco compression, which the viewer cannot open yet. You can still send a note about it.' : `The viewer could not open this model (${err && err.message ? err.message : 'unknown error'}). You can still send a note about it.` })));
      // its click (noteOnModel) notes the file once no model is open
      noteBtn.disabled = false;
      return;
    }
    if (mv !== state) return;
    state.obj = gltf.scene;
    scene.add(gltf.scene);
    renderer.domElement.className = 'v3d-canvas';
    fill(vstage, renderer.domElement, h('div', { class: 'v3d-hint' }, 'Drag to turn · scroll to zoom · right-drag to pan'));
    state.ro.observe(vstage);
    size();
    const dims = frameModel(T, camera, controls, gltf.scene);
    const home = { pos: camera.position.clone(), target: controls.target.clone() };
    state.stats = modelStats(gltf.scene, gltf, dims);
    if (gltf.animations && gltf.animations.length) state.mixer = new T.AnimationMixer(gltf.scene);
    loop();
    const st = state.stats;
    fill(facts.querySelector('[data-model-facts]'), [
      h('dt', { text: 'Geometry' }), h('dd', { text: `${st.triangles.toLocaleString()} triangles · ${st.meshes} ${plural(st.meshes, 'mesh', 'meshes')}` }),
      h('dt', { text: 'Materials' }), h('dd', { text: `${st.materials} ${plural(st.materials, 'material')} · ${st.textures} ${plural(st.textures, 'texture')}` }),
      st.size ? [h('dt', { text: 'Dimensions' }), h('dd', { text: `${st.size.join(' × ')} (model units)` })] : null,
      h('dt', { text: 'Animations' }), h('dd', { text: st.animations.length ? st.animations.join(', ') : 'none' }),
    ]);
    let wire = false;
    const toggle = (label, icon, on, run) => {
      const b = h('button', { class: 'tbtn', type: 'button', 'aria-pressed': String(on), title: label }, ic(icon, 15), label);
      b.addEventListener('click', () => b.setAttribute('aria-pressed', String(run())));
      return b;
    };
    const anims = (gltf.animations || []).slice(0, 12).map((clip) => h('button', { class: 'chip', type: 'button', 'aria-pressed': 'false', on: { click: (ev) => {
      state.mixer.stopAllAction();
      const was = ev.currentTarget.getAttribute('aria-pressed') === 'true';
      for (const c of tools.querySelectorAll('[data-anim]')) c.setAttribute('aria-pressed', 'false');
      if (!was) {
        state.mixer.clipAction(clip).reset().play();
        ev.currentTarget.setAttribute('aria-pressed', 'true');
      }
    } }, 'data-anim': '1' }, ic('play', 11), clip.name || 'unnamed'));
    fill(tools,
      h('button', { class: 'tbtn', type: 'button', title: 'Back to the first view', on: { click: () => { camera.position.copy(home.pos); controls.target.copy(home.target); controls.update(); } } }, ic('refresh', 15), 'Reset view'),
      toggle('Turntable', 'refresh', false, () => (controls.autoRotate = !controls.autoRotate)),
      toggle('Wireframe', 'box', false, () => {
        wire = !wire;
        gltf.scene.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material || [])) m.wireframe = wire; });
        return wire;
      }),
      anims.length ? [h('span', { class: 'tsep' }), h('div', { class: 'chips sm' }, anims)] : null);
    noteBtn.disabled = false;
  }
  /** A note on the model: the view the player turned to, as a frame to mark up, with the camera and the model's numbers. */
  function noteOnModel(f) {
    if (!mv || mv.f !== f) return noteOnFile(f);
    const { renderer, scene, camera, controls } = mv;
    renderer.render(scene, camera);
    let url = null;
    try {
      url = renderer.domElement.toDataURL('image/png');
    } catch {
      url = null;
    }
    const w = renderer.domElement.width;
    const hh = renderer.domElement.height;
    const r3 = (v) => Math.round(v * 1000) / 1000;
    const model = { camera: { position: camera.position.toArray().map(r3), target: controls.target.toArray().map(r3), fov: camera.fov }, ...mv.stats };
    viewer.close();
    openSnap({ image: url, iw: w, ih: hh, subject: { file: f.path, kind: 'model' }, context: { ...momentContext(layoutGame()), capture: { method: url ? 'model' : 'none', w, h: hh }, model } });
  }

  // ------------------------------------------------------------------------------------------ the file viewer
  let audioEl = null;
  function stopAudio() {
    if (audioEl) {
      audioEl.pause();
      audioEl = null;
    }
  }
  function openViewer(f) {
    stopAudio();
    const facts = h('dl', { class: 'vfacts' },
      h('dt', { text: 'In the build' }), h('dd', { text: f.path }),
      h('dt', { text: 'Source' }), h('dd', { text: f.source ? f.source + (f.candidates > 1 ? ` (or one of ${f.candidates - 1} more files of that name)` : '') : 'not found in the project' }),
      h('dt', { text: 'Size' }), h('dd', { text: sizeText(f.size) }),
      f.made ? [h('dt', { text: 'Made with' }), h('dd', { text: [f.made.provider, f.made.model].filter(Boolean).join(' · ') || 'a service' })] : null,
      f.made && f.made.prompt ? [h('dt', { text: 'Asked for' }), h('dd', null, vis(f.made.prompt, true))] : null);
    let body = null;
    let noteBtn = null;
    if (f.kind === 'texture' && !/\.(ktx2|basis|dds)$/i.test(f.path)) {
      const img = h('img', { src: fileUrl(f), alt: baseName(f.path) });
      const vstage = h('div', { class: 'vstage' }, img);
      // the picture is drawn at its own pixels times the zoom, never stretched: Fit only ever makes it smaller
      let zoom = 0; // 0: fit
      const dims = h('span', { class: 'foot-note' });
      const apply = () => {
        const W = vstage.clientWidth - 24;
        const H = vstage.clientHeight - 24;
        const fit = Math.min(W / img.naturalWidth, H / img.naturalHeight, 1);
        const z = zoom || fit;
        img.style.width = `${Math.max(1, Math.round(img.naturalWidth * z))}px`;
        vstage.classList.toggle('pixel', z >= 2);
        for (const b of zseg.querySelectorAll('[data-z]')) b.setAttribute('aria-pressed', String(Number(b.getAttribute('data-z')) === zoom));
        dims.textContent = `${img.naturalWidth}×${img.naturalHeight} px${z === 1 ? '' : ` · ${Math.round(z * 100)}%`}`;
      };
      const zseg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Zoom' }, /** @type {Array<[number, string]>} */ ([[0, 'Fit'], [1, '1×'], [2, '2×'], [4, '4×'], [8, '8×']]).map(([z, label]) => h('button', { class: 'seg-btn', type: 'button', 'data-z': String(z), 'aria-pressed': String(z === 0), on: { click: () => { zoom = z; apply(); } } }, label)));
      img.addEventListener('load', apply);
      body = [vstage, h('div', { class: 'vtools' }, zseg, h('span', { class: 'grow' }), dims)];
      noteBtn = h('button', { class: 'btn btn-primary', type: 'button', on: { click: () => noteOnTexture(f, img) } }, ic('pen', 16), 'Note on this file');
    } else if (f.kind === 'audio') {
      const canvas = h('canvas', { class: 'wave', 'aria-label': 'Waveform: click to play from there' });
      const time = h('span', { class: 'atime', text: '0:00' });
      const playBtn = h('button', { class: 'btn btn-icon btn-lg', type: 'button', 'aria-label': 'Play' }, ic('play', 18));
      const a = new Audio(fileUrl(f));
      audioEl = a;
      // the kit's waveform (the same drawing as a sound under review): its columns, the part played, a time ruler
      let wave = null;
      const draw = () => {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const W = Math.max(1, Math.round(canvas.clientWidth * dpr));
        const H = Math.max(1, Math.round(canvas.clientHeight * dpr));
        if (canvas.width !== W || canvas.height !== H) {
          canvas.width = W;
          canvas.height = H;
        }
        const d = a.duration || (wave ? wave.duration : 0);
        K.paintWave(canvas, W, H, { cols: wave ? wave.cols : null, duration: d, at: d ? (a.currentTime || 0) / d : 0 });
        time.textContent = `${K.clock(a.currentTime || 0, 0)} / ${d ? K.clock(d, 0) : '…'}`;
      };
      fetch(fileUrl(f), { credentials: 'same-origin' }).then((r) => r.arrayBuffer()).then((buf) => {
        const ac = new (window.AudioContext || window.webkitAudioContext)();
        return ac.decodeAudioData(buf).finally(() => ac.close().catch(() => {}));
      }).then((ab) => {
        wave = K.waveCols(ab);
        draw();
      }).catch(() => draw());
      let raf = 0;
      const tick = () => {
        draw();
        if (!a.paused) raf = requestAnimationFrame(tick);
      };
      a.addEventListener('play', () => { fill(playBtn, ic('pause', 18)); playBtn.setAttribute('aria-label', 'Pause'); tick(); });
      a.addEventListener('pause', () => { fill(playBtn, ic('play', 18)); playBtn.setAttribute('aria-label', 'Play'); cancelAnimationFrame(raf); draw(); });
      a.addEventListener('loadedmetadata', draw);
      playBtn.addEventListener('click', () => (a.paused ? a.play().catch(() => {}) : a.pause()));
      canvas.addEventListener('click', (ev) => {
        const r = canvas.getBoundingClientRect();
        if (a.duration) a.currentTime = ((ev.clientX - r.left) / r.width) * a.duration;
        a.play().catch(() => {});
      });
      body = [h('div', { class: 'aplayer' }, playBtn, h('div', { class: 'grow' }, canvas)), h('div', { class: 'vtools' }, time)];
      noteBtn = h('button', { class: 'btn btn-primary', type: 'button', on: { click: () => noteOnFile(f) } }, ic('chat', 16), 'Note on this sound');
    } else if (isViewable(f)) {
      const vstage = h('div', { class: 'vstage v3d' }, h('div', { class: 'empty' }, h('span', { class: 'spin' }), 'Opening the model…'));
      const tools = h('div', { class: 'vtools' });
      facts.append(h('div', { 'data-model-facts': '', style: 'display:contents' }));
      body = [vstage, tools];
      noteBtn = h('button', { class: 'btn btn-primary', type: 'button', disabled: true, title: 'Snap this view and mark it up', on: { click: () => noteOnModel(f) } }, ic('pen', 16), 'Note on this view');
      requestAnimationFrame(() => startModel(f, vstage, tools, facts, noteBtn));
    } else {
      body = [h('div', { class: 'callout c-info', style: 'margin-top:12px' }, ic('info', 16), h('div', null, f.kind === 'model' ? (/\.bin$/i.test(f.path) ? 'This is the data file of a .gltf model: open the .gltf to see the model.' : 'The viewer opens .glb and .gltf models; this format it cannot show yet. You can still send a note about it.') : 'No viewer for this kind of file yet. You can still send a note about it.'))];
      noteBtn = h('button', { class: 'btn btn-primary', type: 'button', on: { click: () => noteOnFile(f) } }, ic('chat', 16), 'Note on this file');
    }
    fill(viewer, K.sheetHead({ id: 'viewer-title', title: baseName(f.source || f.path), sub: `${KIND_INFO[f.kind] ? KIND_INFO[f.kind][0].replace(/s$/, '') : 'File'} · ${sizeText(f.size)}`, close: () => viewer.close(), fk: 'viewer-x' }),
      h('div', { class: 'sheet-body' }, body, facts),
      h('div', { class: 'sheet-foot' }, h('span', { class: 'foot-note grow', text: isViewable(f) ? 'Turn and zoom to what you mean, then note on that view.' : 'Your note carries this file, its source and how it was made.' }), h('button', { class: 'btn', type: 'button', on: { click: () => viewer.close() } }, 'Close'), noteBtn));
    viewer.classList.toggle('sheet-3d', isViewable(f));
    viewer.showModal();
  }
  function noteOnTexture(f, img) {
    let url = null;
    try {
      const c = document.createElement('canvas');
      const big = Math.max(img.naturalWidth, img.naturalHeight);
      const k = big > 2048 ? 2048 / big : 1;
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const g = c.getContext('2d');
      g.imageSmoothingEnabled = k < 1;
      g.drawImage(img, 0, 0, c.width, c.height);
      url = c.toDataURL('image/png');
      viewer.close();
      stopAudio();
      openSnap({ image: url, iw: c.width, ih: c.height, subject: { file: f.path, kind: f.kind }, context: { ...momentContext(layoutGame()), capture: { method: 'texture', w: c.width, h: c.height } } });
    } catch {
      noteOnFile(f);
    }
  }
  function noteOnFile(f) {
    viewer.close();
    stopAudio();
    openSnap({ image: null, subject: { file: f.path, kind: f.kind }, context: { ...momentContext(layoutGame()), capture: { method: 'none' } } });
  }

  // ------------------------------------------------------------------------------------------ the panel's tabs
  // Notes, Tweaks and Files. Tweaks is there only while the game shares something to tune or edit; its own tabs (Tune,
  // Scene, Live, Panels: editor.tabs()) are a second row under it. S.tab is 'notes', 'files' or the id of one of
  // those. Arrow keys move along both rows.
  let tabBar, topRow, subRow;
  /** The stage's toolbar (Playback, or the Edit tools while editing; then Play and Edit). */
  let toolbar = null;
  /**
   * The toolbar never wraps: on a narrow window the Edit tools fold World/Local and Grid, then Step, into Snap's
   * popover, then the object menu control drops its word "Menu", then its value, then Snap keeps its icon only (each
   * step measured, so a wide system font, such as a Mac's, folds sooner).
   */
  const TOOL_FOLDS = ['etools-compact', 'etools-compact2', 'etools-compact3', 'etools-compact4', 'etools-compact5'];
  function fitTools() {
    if (!toolbar) return;
    toolbar.classList.remove(...TOOL_FOLDS);
    if (!toolbar.classList.contains('editing')) return;
    const over = () => toolbar.scrollWidth > toolbar.clientWidth + 1;
    for (const fold of TOOL_FOLDS) if (over()) toolbar.classList.add(fold);
  }
  let tabsKey = '';
  const isTweak = (t) => t !== 'notes' && t !== 'files';
  const topOf = (t) => (isTweak(t) ? 'tweaks' : t);
  /** The tab under Tweaks that was open last (kept in this browser). */
  let lastTweak = store.get('pixelriver-play:tweak') || 'tune';
  /**
   * The game shares something to tune and Tweaks was never opened for it in this browser: its tab has a dot, until
   * the first look.
   */
  let tweaksNew = false;
  function setTab(t) {
    const fromPage = !isTweak(S.tab);
    S.tab = t;
    if (isTweak(t)) {
      if (tweaksNew || !store.get('pixelriver-play:tweaks-seen')) store.set('pixelriver-play:tweaks-seen', true);
      tweaksNew = false;
      if (lastTweak !== t) {
        lastTweak = t;
        store.set('pixelriver-play:tweak', t);
      }
    }
    // previews are made for the list on screen only: leaving Files drops its queue
    if (t !== 'files') models.dropThumbs();
    if (t === 'notes') S.unread.clear();
    notesPane.hidden = t !== 'notes';
    filesPane.hidden = t !== 'files';
    editorPane.hidden = !isTweak(t);
    // Note is the panel's own button under Notes and Files; under Tweaks the changes bar takes its place
    foot.hidden = isTweak(t);
    if (t === 'notes') renderNotes();
    else if (t === 'files') loadFiles();
    else editor.show(t, fromPage);
    renderTabs(true);
  }
  /** Show one of the three tabs: Tweaks opens on the tab under it that was open last. */
  function showTop(id) {
    if (id !== 'tweaks') return setTab(id);
    const list = editor ? editor.tabs() : [];
    const want = list.find((t) => t.id === lastTweak) || list[0];
    if (want) setTab(want.id);
  }
  function renderTabs(force = false) {
    if (!topRow) return;
    const ed = editor ? editor.tabs() : [];
    // the editor moved to another of its tabs (a thing picked on the stage), or the game stopped sharing anything
    if (isTweak(S.tab)) {
      const cur = editor.current();
      if (!ed.length) return setTab('notes');
      if (cur && cur !== S.tab && ed.some((x) => x.id === cur)) {
        S.tab = cur;
        lastTweak = cur;
      } else if (!ed.some((x) => x.id === S.tab)) return setTab(ed[0].id);
    }
    const top = topOf(S.tab);
    const changes = ed.filter((t) => typeof t.badge === 'number').reduce((n, t) => n + t.badge, 0);
    const bad = ed.some((t) => t.badge === '!');
    const waits = S.session.checkpoint && !S.verdicts.length && top !== 'notes';
    const tops = [
      { id: 'notes', label: 'Notes', title: 'Notes: what you sent your agent, and its answers', n: S.notes.length, badges: [S.unread.size ? { text: String(S.unread.size), tone: '', word: `${S.unread.size} new` } : null, waits ? { text: '?', tone: '', word: 'your agent asks' } : null] },
      ed.length ? { id: 'tweaks', label: 'Tweaks', title: 'Tweaks: tune and edit the game while it runs', n: 0, badges: [changes ? { text: String(changes), tone: 'edt', word: `${changes} not kept` } : null, bad ? { text: '!', tone: 'rej', word: 'panels with problems' } : null, !changes && !bad && tweaksNew ? { text: '', tone: 'dot', word: 'new' } : null] } : null,
      { id: 'files', label: 'Files', title: 'Files: what the build ships, and what the game has loaded', n: 0, badges: [] },
    ].filter(Boolean).map((t) => ({ ...t, badges: t.badges.filter(Boolean) }));
    const key = JSON.stringify([S.tab, tops, ed]);
    if (key === tabsKey && !force) return;
    tabsKey = key;
    const topBtn = (t) => h('button', {
      class: 'ptab', type: 'button', role: 'tab', 'data-tab': t.id, 'data-fk': `ptab-${t.id}`, 'aria-selected': String(top === t.id), tabindex: top === t.id ? '0' : '-1',
      'aria-label': [t.label, t.n ? String(t.n) : null, t.badges.length ? `(${t.badges.map((b) => b.word).join(', ')})` : null].filter(Boolean).join(' '), title: t.title,
      // the tab shown already: back from "What changed", if it is open
      on: { click: () => { if (top !== t.id) showTop(t.id); else if (t.id === 'tweaks' && editor) editor.show(S.tab); } },
    }, h('span', { class: 'ptab-label', text: t.label }), t.n ? h('span', { class: 'ptab-n', 'aria-hidden': 'true', text: String(t.n) }) : null, t.badges.map((b) => h('span', { class: `sbadge ${b.tone}`.trim(), 'aria-hidden': 'true', text: b.text })));
    const subBtn = (t) => h('button', {
      class: 'stab', type: 'button', role: 'tab', 'data-tab': t.id, 'data-fk': `tab-${t.id}`, 'aria-selected': String(S.tab === t.id), tabindex: S.tab === t.id ? '0' : '-1',
      'aria-label': t.badge ? `${t.label} (${t.badge === '!' ? 'problems' : `${t.badge} not kept`})` : t.label,
      title: t.title || t.label,
      on: { click: () => { if (S.tab !== t.id) setTab(t.id); else if (editor) editor.show(t.id); } },
    }, ic(t.icon, 14), h('span', { class: 'stab-label', text: t.label }), t.badge ? h('span', { class: `sbadge ${t.tone || ''}`.trim(), 'aria-hidden': 'true', text: String(t.badge) }) : null);
    K.keepFocus(topRow, () => fill(topRow, tops.map(topBtn)));
    // one tab under Tweaks: no second row
    const subs = top === 'tweaks' && ed.length > 1;
    subRow.hidden = !subs;
    K.keepFocus(subRow, () => fill(subRow, subs ? ed.map(subBtn) : null));
  }
  /** Arrow keys along a row of tabs (Home and End to its ends). */
  function onRowKey(ev) {
    const d = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity }[ev.key];
    if (!d) return;
    const row = ev.currentTarget;
    const list = [...row.querySelectorAll('[role=tab]')];
    const i = list.indexOf(document.activeElement);
    if (i < 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    const j = d === -Infinity ? 0 : d === Infinity ? list.length - 1 : (i + d + list.length) % list.length;
    const id = list[j].getAttribute('data-tab');
    if (row === topRow) showTop(id);
    else setTab(id);
    row.querySelector(`[data-tab="${CSS.escape(id)}"]`)?.focus();
  }

  /**
   * The build's files: the Files tab's list and the editor's asset pickers, read once per build. Throws (and leaves no
   * list) when api/files cannot be read, so a failed read never passes for a build without asset files.
   */
  async function buildFileList() {
    const n = S.session.build ? S.session.build.n : 0;
    if (S.files && S.filesBuild === n) return S.files;
    let res;
    let body = null;
    try {
      res = await fetch(`${location.pathname.replace(/\/?$/, '/')}api/files`, { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' } });
      if (res.ok) body = await res.json().catch(() => null);
    } catch {
      S.files = null;
      throw new Error('PixelRiver could not be reached.');
    }
    if (!body || !Array.isArray(body.files)) {
      S.files = null;
      throw new Error(res.ok ? 'PixelRiver sent something that is not a file list.' : `PixelRiver answered HTTP ${res.status}.`);
    }
    S.files = body.files;
    S.filesBuild = body.build || n;
    S.filesTruncated = Boolean(body.truncated);
    return S.files;
  }

  // ------------------------------------------------------------------------------------------ the checkpoint
  // `pixelriver play --checkpoint <area> [--setup <scenario>]`: the game opens on the setup (the kit's inject, once per load)
  // and a card at the top of the Notes tab asks the owner one question; `pixelriver play wait` hands the answer to the
  // agent, which records it, and `pixelriver play reply checkpoint --say` shows the agent's words under it.
  function applySetup(k) {
    const cp = S.session.checkpoint;
    if (!cp || !cp.inject || S.setupFor === S.loadedAt) return;
    S.setupFor = S.loadedAt;
    let r;
    try {
      r = k.inject(cp.inject);
    } catch (err) {
      r = { ok: false, error: err && err.message ? err.message : String(err) };
    }
    if (r && r.ok === false) toast.show({ text: `The game could not start at "${cp.inject}"`, sub: `${r.error || 'the kit refused it'}. Play from the start; your agent sees this too.`, icon: 'alert', timeout: 9000 });
  }
  /** The card's state: the words being typed, a send in flight, an error, answering again, and unfolded by hand. */
  const vstate = { words: '', sending: false, error: null, again: false, open: false };
  const answerWord = (v) => (v === 'accepted' ? (S.session.checkpoint && S.session.checkpoint.area === 'core-loop' ? 'Fun' : 'Good') : v === 'mixed' ? 'Partly' : v === 'rejected' ? 'Not yet' : 'Not now');
  const areaWords = (a) => (a === 'core-loop' ? 'the core loop' : String(a).replace(/-/g, ' '));
  function renderVerdict() {
    if (!vbox) return;
    const cp = S.session.checkpoint;
    vbox.hidden = !cp;
    if (!cp) return;
    const last = S.verdicts[S.verdicts.length - 1] || null;
    const asking = !last || vstate.again;
    // answered, and a newer build has loaded since (or "Not now"): one line, until it is opened
    const foldable = Boolean(last) && (last.verdict === 'skipped' || (last.build != null && S.loadedBuild != null && S.loadedBuild > last.build));
    const folded = !asking && foldable && !vstate.open;
    const key = JSON.stringify([cp.area, cp.question, last, asking, folded, foldable, vstate.sending, vstate.error]);
    if (key === vbox.dataset.key) return;
    vbox.dataset.key = key;
    vbox.className = 'vbox' + (folded ? ' folded' : '');
    const eyebrow = () => h('span', { class: 'eyebrow', text: `Your agent asks · ${areaWords(cp.area)}` });
    const said = () => `You said: ${answerWord(last.verdict)}.`;
    K.keepFocus(vbox, () => {
      if (folded) {
        fill(vbox, h('button', { class: 'vb-fold', type: 'button', 'aria-expanded': 'false', 'data-fk': 'v-fold', title: 'Show the question and your answer', on: { click: () => { vstate.open = true; renderVerdict(); } } }, eyebrow(), h('span', { class: 'vb-short', text: said() }), ic('chev', 14)));
        return;
      }
      if (!asking) {
        fill(vbox, eyebrow(), h('h2', { class: 'vb-q', text: cp.question }),
          h('p', { class: 'vb-sent' }, h('b', { text: said() }), last.words ? [' "', vis(last.words), '"'] : null),
          last.reply ? h('p', { class: 'vb-reply' }, h('b', { text: 'Your agent: ' }), vis(last.reply)) : null,
          h('div', { class: 'vb-foot' },
            foldable ? h('button', { class: 'linkbtn', type: 'button', 'data-fk': 'v-hide', on: { click: () => { vstate.open = false; renderVerdict(); } } }, 'Fold') : null,
            h('span', { class: 'grow' }),
            h('button', { class: 'linkbtn', type: 'button', 'data-fk': 'v-again', title: 'Your agent gets the new answer too', on: { click: () => { vstate.again = true; vstate.error = null; renderVerdict(); } } }, last.verdict === 'skipped' ? 'Answer now' : 'Answer again')));
        return;
      }
      fill(vbox, eyebrow(), h('h2', { class: 'vb-q', text: cp.question }),
        h('textarea', { class: 'ta vb-words', rows: '3', maxlength: String(L.text), placeholder: 'In your own words: what works, what is missing?', 'aria-label': 'Your words', 'data-fk': 'vwords', value: vstate.words, on: { input: (ev) => { vstate.words = ev.target.value; } } }),
        vstate.error ? h('div', { class: 'callout c-warn', role: 'alert' }, ic('alert', 14), h('div', { text: vstate.error })) : null,
        // each answer sends at once, with the words above it
        h('div', { class: 'vb-choices', role: 'group', 'aria-label': 'Your answer' }, ['accepted', 'mixed', 'rejected'].map((v) => h('button', { class: 'btn', type: 'button', disabled: vstate.sending, 'data-verdict': v, 'data-fk': `v-${v}`, on: { click: () => sendVerdict(v) } }, answerWord(v)))),
        h('div', { class: 'vb-foot' }, h('span', { class: 'grow' }),
          last ? h('button', { class: 'linkbtn', type: 'button', 'data-fk': 'v-cancel', on: { click: () => { vstate.again = false; vstate.error = null; renderVerdict(); } } }, 'Cancel')
            : h('button', { class: 'linkbtn', type: 'button', disabled: vstate.sending, 'data-fk': 'v-skip', title: 'Answer later: your agent keeps building and asks again', on: { click: () => sendVerdict('skipped') } }, 'Not now')));
    });
  }
  async function sendVerdict(verdict) {
    if (!verdict || vstate.sending) return;
    if (verdict !== 'skipped' && !vstate.words.trim()) {
      vstate.error = 'Say in a few words what you think (or what is missing), then pick your answer.';
      renderVerdict();
      vbox.querySelector('textarea')?.focus();
      return;
    }
    const body = new URLSearchParams();
    body.set('token', TOKEN);
    body.set('action', 'verdict');
    body.set('verdict', verdict);
    body.set('words', verdict === 'skipped' ? vstate.words.trim() : vstate.words);
    vstate.sending = true;
    vstate.error = null;
    renderVerdict();
    const r = await post(body);
    vstate.sending = false;
    if (!r.ok) {
      vstate.error = r.error;
      renderVerdict();
      return;
    }
    const sent = r.json.verdict;
    S.verdicts = [...S.verdicts.filter((x) => x.n !== sent.n), sent];
    // the card now says what was sent ("Not now" folds it to one line at once)
    Object.assign(vstate, { words: '', error: null, again: false, open: false });
    renderVerdict();
    renderTabs();
  }

  // ------------------------------------------------------------------------------------------ the controller
  // A chip in the top bar while the browser sees a controller. Its popover says what the browser sees of it (never its
  // device id): standard mapping or not, what is pressed, where the keys go, the menu row the game reports
  // (state.game.menu), and runs a 20-second press check that is sent as device evidence.
  const PAD_CHECK_MS = 20000;
  const PAD_NAMES = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', 'LS', 'RS', 'Up', 'Down', 'Left', 'Right', 'Home'];
  const PAD_STEPS = [['a', 'Press A (the bottom face button)'], ['b', 'Press B (the right face button)'], ['start', 'Press Start (the menu button)'], ['stick', 'Move the left stick']];
  const pad = { timer: 0, check: null, last: null, open: false };
  let padKey = '';
  function readPads() {
    const lists = [];
    // the window's own list, and the game frame's (a browser may give pads only to the frame with the focus)
    for (const w of [window, win()]) {
      try {
        lists.push(w && w.navigator && typeof w.navigator.getGamepads === 'function' ? Array.from(w.navigator.getGamepads() || []).filter(Boolean) : []);
      } catch {
        lists.push([]);
      }
    }
    return lists.sort((a, b) => b.length - a.length)[0] || [];
  }
  function padFacts() {
    const pads = readPads();
    let menu = null;
    const k = kitApi();
    if (k) {
      try {
        const st = k.state();
        const m = (st && st.game && st.game.menu) || (st && st.menu);
        if (m && typeof m === 'object') menu = { screen: m.screen == null ? null : String(m.screen), selected: m.selected == null ? null : String(m.selected) };
      } catch {
        // the kit is busy
      }
    }
    return { pads, focus: focusNow(), menu };
  }
  const pressedOf = (p) => p.buttons.map((b, i) => (b && (b.pressed || b.value > 0.5) ? (p.mapping === 'standard' && PAD_NAMES[i]) || `button ${i}` : null)).filter(Boolean);
  /** The popover and a running check are read ten times a second; nothing runs otherwise. */
  function padTimer() {
    const want = pad.open || Boolean(pad.check);
    if (want && !pad.timer) pad.timer = setInterval(padTick, 100);
    if (!want && pad.timer) {
      clearInterval(pad.timer);
      pad.timer = 0;
    }
  }
  function padTick() {
    if (pad.check) {
      const c = pad.check;
      for (const p of readPads()) {
        const b = (i) => p.buttons[i] && (p.buttons[i].pressed || p.buttons[i].value > 0.5);
        if (b(0)) c.checks.a = true;
        if (b(1)) c.checks.b = true;
        if (b(9)) c.checks.start = true;
        if (Math.abs(p.axes[0] || 0) > 0.5 || Math.abs(p.axes[1] || 0) > 0.5) c.checks.stick = true;
      }
      if (Object.values(c.checks).every(Boolean) || performance.now() - c.started >= PAD_CHECK_MS) finishPadCheck();
    }
    if (pad.open) renderPad();
  }
  /** The chip is there while a controller is connected, and while its popover is open or a check runs. */
  function renderChip() {
    if (!padChip || S.ended) return;
    const show = readPads().length > 0 || pad.open || Boolean(pad.check);
    if (padChip.hidden === show) padChip.hidden = !show;
    padChip.setAttribute('aria-expanded', String(pad.open));
  }
  function openPad() {
    pad.open = true;
    padPop.hidden = false;
    padKey = '';
    renderPad();
    padTimer();
    renderChip();
    renderFocus();
  }
  function closePad(back = true) {
    if (!pad.open) return;
    pad.open = false;
    padPop.hidden = true;
    padTimer();
    renderChip();
    if (back && !padChip.hidden) padChip.focus({ preventScroll: true });
    renderFocus();
  }
  function startPadCheck() {
    pad.check = { started: performance.now(), checks: { a: false, b: false, start: false, stick: false } };
    pad.last = null;
    padTimer();
    padKey = '';
    renderPad();
  }
  async function finishPadCheck() {
    const c = pad.check;
    pad.check = null;
    padTimer();
    const f = padFacts();
    const result = { checks: c.checks, pads: f.pads.map((p) => ({ index: p.index, mapping: p.mapping, buttons: p.buttons.length, axes: p.axes.length })), focus: f.focus, menu: f.menu, durationMs: Math.round(performance.now() - c.started) };
    const pass = Object.values(c.checks).every(Boolean);
    const last = { pass, checks: c.checks, sent: null };
    pad.last = last;
    padKey = '';
    renderPad();
    const body = new URLSearchParams();
    body.set('token', TOKEN);
    body.set('action', 'device');
    body.set('result', JSON.stringify(result));
    const r = await post(body);
    // the result this send was for (a new check started meanwhile has its own)
    last.sent = r.ok ? 'sent' : r.error;
    padKey = '';
    renderPad();
    renderChip();
    // the popover says it; closed, a toast does
    if (!pad.open) toast.show({ text: pass ? 'Controller check passed' : 'Controller check not passed', sub: r.ok ? 'Your agent has the result.' : r.error, icon: pass ? 'check' : 'alert', timeout: 5000 });
  }
  function renderPad() {
    if (!padPop || !pad.open) return;
    const f = padFacts();
    const c = pad.check;
    const left = c ? Math.max(0, Math.ceil((PAD_CHECK_MS - (performance.now() - c.started)) / 1000)) : 0;
    const key = JSON.stringify([f.pads.map((p) => [p.index, p.mapping, p.buttons.length, p.axes.length, pressedOf(p)]), f.focus, f.menu, c && c.checks, left, pad.last]);
    if (key === padKey) return;
    padKey = key;
    // where the keys go, and the menu row the game reports, as sentences
    const say = (icon, text, tip, cls = '') => h('div', { class: `padline say ${cls}`.trim(), title: tip || null }, ic(icon, 14), h('span', { text }));
    const focusText = f.focus.game ? 'Keys go to the game.' : f.focus.page ? 'Keys go to this window, not the game. Click the game to play.' : 'Keys go to another window. Click the game to play.';
    // one line each, the details in its tooltip
    const line = (icon, k, v, tip, cls = '') => h('div', { class: 'padline', title: tip || null }, ic(icon, 14), h('span', { text: k }), h('b', { class: cls || null, text: v }));
    const mapping = (p) => (p.mapping === 'standard' ? 'standard mapping' : 'not a standard mapping');
    const padsText = !f.pads.length ? 'No controller seen yet' : f.pads.length === 1 ? mapping(f.pads[0]) : `${f.pads.length} pads, ${f.pads.every((p) => p.mapping === 'standard') ? 'standard mapping' : 'not all standard'}`;
    const padsTip = f.pads.length ? f.pads.map((p) => `Pad ${p.index + 1}: ${p.mapping === 'standard' ? 'standard mapping' : 'not a standard mapping (buttons may be in other places)'}, ${p.buttons.length} buttons, ${p.axes.length} axes`).join('\n') : 'Plug one in and press any button: browsers show a pad only after a press.';
    const pressed = f.pads.flatMap((p) => pressedOf(p));
    // the check's outcome in words, and whether your agent has it
    const outcome = pad.last ? (pad.last.pass ? 'Passed: A, B, Start and the stick all reached the game.' : `Not passed: ${PAD_STEPS.filter(([k]) => !pad.last.checks[k]).map(([, label]) => label.split(' (')[0]).join(', ')} did not come through.`) : null;
    const sent = pad.last ? (pad.last.sent === 'sent' ? 'Sent to your agent as real-controller evidence.' : pad.last.sent ? `Not sent: ${pad.last.sent}` : 'Sending…') : null;
    // a clock until the check has run; a tick only once it passed
    const checkIcon = pad.last && pad.last.pass && !c ? 'check' : 'clock';
    K.keepFocus(padPop, () => fill(padPop,
      h('div', { class: 'padpop-head' }, h('h2', { id: 'pad-title', text: 'Controller' }), K.iconBtn('x', 'Close', () => closePad(), 'pad-x')),
      line('gamepad', 'Controllers', padsText, padsTip),
      line('target', 'Pressed now', pressed.join(', ') || 'nothing', 'The buttons held down right now', pressed.length ? 'ok' : ''),
      say(f.focus.game ? 'check' : 'alert', focusText, 'A controller reaches the game only while this window, and the game in it, have the focus', f.focus.game ? 'ok' : 'warn'),
      f.menu && f.menu.selected ? line('rail', 'Menu row', `${f.menu.screen || '?'}: ${f.menu.selected}`, 'The menu row the game reports (state.game.menu)') : say('rail', 'No menu row is selected.', f.menu ? 'The game reports a menu (state.game.menu) with no row selected' : 'The game reports no state.game.menu'),
      h('div', { class: 'padpop-sec' },
        line(checkIcon, '20-second check', c ? `${left} s left` : pad.last ? (pad.last.pass ? 'passed' : 'not passed') : 'not run yet', 'Press A, B, Start and move the stick within 20 seconds: your agent gets the result as proof a real controller works.', pad.last && pad.last.pass && !c ? 'ok' : ''),
        c ? h('ul', { class: 'steps' }, PAD_STEPS.map(([k, label]) => h('li', { class: c.checks[k] ? 'ok' : '' }, ic(c.checks[k] ? 'check' : 'circle', 14), label))) : null,
        !c && !pad.last ? h('p', { class: 'padout faint', text: 'Press A, B, Start and move the stick. Your agent gets the result as proof that a real controller works.' }) : null,
        !c && outcome ? h('p', { class: 'padout' }, outcome) : null,
        !c && sent ? h('p', { class: 'padout faint' }, sent) : null,
        c ? null : h('button', { class: 'btn btn-sm', type: 'button', 'data-fk': 'padcheck', on: { click: startPadCheck } }, ic('gamepad', 14), pad.last ? 'Run the check again' : 'Start the 20-second check'))));
  }

  // ------------------------------------------------------------------------------------------ boot
  /** A tool of the tools row: its icon, its word (while there is room) and its key. */
  function tbtn(icon, label, run, extra = {}, { word = null, key = null } = {}) {
    return h('button', { class: 'tbtn', type: 'button', title: label, 'aria-label': word || label, on: { click: run }, ...extra }, ic(icon, 16), word ? h('span', { class: 'tl', text: word }) : null, key ? K.kbd(key) : null);
  }
  function boot() {
    document.body.classList.add('app-on');
    app = document.getElementById('app');
    toasts = h('div', { class: 'toasts' });
    toast = K.toaster(toasts);
    topMid = h('div', { class: 'top-mid' });
    reloadBtn = h('button', { class: 'btn', type: 'button', on: { click: () => rebuild() } });
    const endBtn = h('button', { class: 'btn btn-ghost', type: 'button', 'aria-label': 'End session', on: { click: () => endSheet.showModal() } }, h('span', { class: 'lbl-wide', text: 'End session' }), h('span', { class: 'lbl-narrow', text: 'End' }));
    const helpBtn = K.iconBtn('kbd', 'Keyboard shortcuts', () => help.showModal(), 'help');
    // Home: a plain link to the game's Home page, in a tab of its own (the game keeps running here)
    homeLink = h('a', { class: 'btn btn-ghost home-link', target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'Home', title: 'Home: what waits on you, and how the game stands', hidden: true }, ic('home', 16), h('span', { class: 'lbl-wide', text: 'Home' }));
    padChip = h('button', { class: 'btn btn-ghost pad-chip', type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-controls': 'padpop', title: 'A controller is connected: what the browser sees of it, and a 20-second check', hidden: true, on: { click: () => (pad.open ? closePad() : openPad()) } }, ic('gamepad', 16), h('span', { class: 'lbl-wide', text: 'Controller' }));
    padPop = h('div', { class: 'padpop', id: 'padpop', role: 'dialog', 'aria-labelledby': 'pad-title', hidden: true });
    // the top bar: the mark, the game's name and where this is
    const markTpl = /** @type {HTMLTemplateElement} */ (document.getElementById('pr-mark'));
    const top = h('header', { class: 'top shell-top' },
      h('div', { class: 'brand shell-id' }, markTpl ? markTpl.content.cloneNode(true) : null, h('h1', { class: 'shell-title', title: D.game || null, text: D.game || 'Your game' }), h('span', { class: 'stamp', text: 'Play' })),
      topMid,
      h('div', { class: 'top-actions' }, homeLink, padChip, helpBtn, endBtn, reloadBtn));
    errbar = h('div', { class: 'errbar', role: 'alert', hidden: true });
    // the viewport presets as icons, named by their tooltips
    const SIZE_ICON = { Fit: 'fit', Desktop: 'desktop', Portrait: 'phone', Landscape: 'phonel' };
    sizeSeg = h('div', { class: 'seg tsizes', role: 'group', 'aria-label': 'Window size' }, D.sizes.map((s) => h('button', { class: 'seg-btn', type: 'button', 'data-size': s.id, 'aria-pressed': String(s.id === S.size), 'aria-label': s.w ? `${s.label} ${s.w}×${s.h}` : 'Fit: fill the stage', title: s.w ? `${s.label} · ${s.w}×${s.h}` : 'Fit: fill the stage', on: { click: () => setSize(s.id) } }, ic(SIZE_ICON[s.short] || 'desktop', 16))));
    const pauseTool = h('button', { class: 'tbtn tpause', type: 'button', on: { click: () => { setPaused(!S.paused); focusGame(); } } });
    const pauseFs = h('button', { class: 'tbtn', type: 'button', on: { click: () => { setPaused(!S.paused); focusGame(); } } });
    pauseBtns = [pauseTool, pauseFs];
    // Note: the panel's own button, at its foot (F2 anywhere)
    noteBtn = h('button', { class: 'btn btn-lg btn-primary', type: 'button', 'aria-label': 'Note', title: `Snap the frame and write a note (${KEY_LABEL.snap})`, on: { click: () => startSnap() } }, ic('image', 16), h('span', { class: 'lbl', text: 'Note' }), K.kbd(KEY_LABEL.snap));
    // Play tells its frame so: the game's own tweak menu (F10) stays closed while the window shows its knobs
    frameEl = h('iframe', { title: 'Your game', allow: 'fullscreen; gamepad; autoplay', 'data-pr-play': '1' });
    frameEl.addEventListener('load', onGameLoad);
    gbox = h('div', { class: 'gbox fit' }, frameEl);
    editor = editorApp(K, {
      gizmo, kitApi, win, gbox, frameEl, toast: { show: (o) => toast.show(o) }, post, token: TOKEN, setPaused, paused: () => S.paused, focusGame, store,
      // the side panel's layout (pins, hidden items, order, folds) is kept per game, in this browser
      game: S.session.title || 'game',
      panelFiles: async () => {
        const res = await fetch(`${location.pathname.replace(/\/?$/, '/')}api/panels`, { cache: 'no-store', credentials: 'same-origin' });
        const body = res.ok ? await res.json() : null;
        if (!body || !Array.isArray(body.panels)) throw new Error(res.ok ? 'PixelRiver sent something that is not a panel list.' : `PixelRiver answered HTTP ${res.status}.`);
        return body.panels;
      },
      files: buildFileList, fileUrl,
      onTabs: () => renderTabs(),
      // the game shares something to tune while another tab shows: Tweaks gets a dot, the first time in this browser
      onNew: () => {
        if (store.get('pixelriver-play:tweaks-seen')) return;
        tweaksNew = true;
        renderTabs();
      },
      // Keep changes is the filled button unless Reload with fixes is
      canFill: () => !offered,
      // Edit mode on or off: the toolbar swaps Playback and the Edit tools
      onEditMode: (on) => {
        if (!toolbar) return;
        toolbar.classList.toggle('editing', Boolean(on));
        fitTools();
        renderTop();
        renderFocus();
      },
      showTab: (id) => {
        const want = id || (editor ? editor.current() : null);
        if (want && S.tab !== want) setTab(want);
      },
      visible: () => isTweak(S.tab),
      // the side panel (its tabs and panes): keys typed there are not the stage's
      inPanel: (el) => Boolean(el && el.closest && el.closest('.insp')),
      addNote: (note) => { S.notes = S.notes.filter((x) => x.n !== note.n).concat([note]).sort((a, b) => a.n - b.n); S.fresh.add(note.n); renderNotes(); renderTabs(); },
      // the object menu: its geometry, the setting (the owner's choice and the project's default), where the panel is,
      // and the note about an object
      menuGeo,
      prefs: () => S.prefs.objectMenu,
      setPref: (value) => { setMenuPref(value); },
      // the side panel shows beside a wide window, and under a narrow one while its sheet is unfolded; never in full screen
      panelShowing: () => !S.fs && (!K.isNarrow() || !insp.classList.contains('min')),
      fullscreen: () => S.fs,
      unfoldPanel: () => { insp.classList.remove('min'); foldBtn.setAttribute('aria-expanded', 'true'); },
      noteAbout,
      noteKey: KEY_LABEL.snap,
    });
    editorPane = h('div', { class: 'ipane', hidden: true }, editor.pane);
    // two groups, each named for a screen reader only: Playback (the size, pause, restart, full screen) and Editing
    // (Play | Edit, shown when the game has things to edit); between them, the pill that says where the keys go
    const group = (label, cls, ...kids) => h('div', { class: `tgroup ${cls}`, role: 'group', 'aria-labelledby': `${cls}-label` }, h('span', { class: 'tgroup-label sr', id: `${cls}-label`, text: label }), h('div', { class: 'tgroup-row' }, kids));
    focusPill = h('button', { class: 'tfocus', type: 'button', hidden: true, 'aria-label': 'Click the game to play', title: 'The keys go to this window now, not to the game', on: { click: focusGame } }, ic('pointer', 13), h('span', { class: 'lbl', text: 'Click the game to play' }));
    // while editing, the Edit tools take Playback's place (nothing of them sits on the game)
    const tools = h('div', { class: 'tools shell-tools' },
      group('Playback', 'tg-playback', sizeSeg, h('span', { class: 'tsep' }), pauseTool, tbtn('refresh', 'Restart the game', () => restart(), {}, { word: 'Restart' }), tbtn('single', `Full screen (${KEY_LABEL.fs})`, toggleFs, { class: 'tbtn tfs' }, { word: 'Full screen', key: KEY_LABEL.fs })),
      group('Edit tools', 'tg-edit', editor.editTools),
      h('span', { class: 'grow' }),
      focusPill,
      group('Editing', 'tg-mode', editor.editBtn));
    toolbar = tools;
    new ResizeObserver(() => fitTools()).observe(tools);
    sizeTag = h('div', { class: 'size-tag' });
    stageNote = h('div', { class: 'stage-note' });
    fsbar = h('div', { class: 'fsbar' }, pauseFs, tbtn('refresh', 'Restart the game', () => restart()), h('span', { class: 'tsep' }), h('button', { class: 'btn btn-primary btn-sm', type: 'button', title: `Snap the frame and write a note (${KEY_LABEL.snap})`, on: { click: () => startSnap() } }, ic('image', 15), 'Note', K.kbd(KEY_LABEL.snap)), h('span', { class: 'tsep' }), tbtn('x', `Leave full screen (Esc or ${KEY_LABEL.fs})`, toggleFs));
    stage = h('div', { class: 'stage shell-stage' }, gbox, sizeTag, stageNote, fsbar, toasts);
    // the tools, the bar of a build that failed (across the top of the stage), the stage
    const stageWrap = h('section', { class: 'stage-wrap' }, tools, errbar, stage);
    // the side panel: its three tabs, the tabs under Tweaks, the panes, and Note at its foot
    topRow = h('div', { class: 'ptabs', role: 'tablist', 'aria-label': 'Side panel' });
    topRow.addEventListener('keydown', onRowKey);
    subRow = h('div', { class: 'stabs', role: 'tablist', 'aria-label': 'Tweaks', hidden: true });
    subRow.addEventListener('keydown', onRowKey);
    tabBar = h('div', { class: 'itabs' }, topRow, subRow);
    // the Notes tab: the checkpoint's question, then the notes
    vbox = h('section', { class: 'vbox', 'aria-label': 'Your agent asks', hidden: true });
    notesList = h('div');
    notesPane = h('div', { class: 'ipane' }, vbox, notesList);
    filesPane = h('div', { class: 'ipane', hidden: true });
    foot = h('div', { class: 'insp-foot' }, noteBtn);
    foldBtn = h('button', { class: 'insp-toggle', type: 'button', 'aria-expanded': 'true', on: { click: () => { const min = insp.classList.toggle('min'); foldBtn.setAttribute('aria-expanded', String(!min)); } } }, ic('rail', 15), 'Notes, tweaks and files', ic('chev', 14, 'chev'));
    insp = h('aside', { class: 'insp shell-panel', 'aria-label': 'Notes, tweaks and files' }, foldBtn, tabBar, notesPane, filesPane, editorPane, foot);
    renderTabs(true);

    viewer = h('dialog', { class: 'sheet sheet-md viewer', 'aria-labelledby': 'viewer-title' });
    viewer.addEventListener('close', () => { stopAudio(); stopModel(); focusGame(); });
    endSheet = h('dialog', { class: 'sheet sheet-sm', 'aria-labelledby': 'end-title' });
    reloadSheet = h('dialog', { class: 'sheet sheet-sm', 'aria-labelledby': 'reload-title' });
    fill(endSheet, K.sheetHead({ id: 'end-title', title: 'End this playtest?', close: () => endSheet.close(), fk: 'end-x' }),
      h('div', { class: 'sheet-body' }, h('p', { style: 'margin:10px 0', text: 'Your agent keeps every note you sent and stops waiting for new ones. The window closes the game.' })),
      h('div', { class: 'sheet-foot' }, h('span', { class: 'grow' }), h('button', { class: 'btn', type: 'button', on: { click: () => endSheet.close() } }, 'Keep playing'), h('button', { class: 'btn btn-primary', type: 'button', on: { click: endSession } }, 'End session')));
    help = h('dialog', { class: 'sheet sheet-sm', 'aria-labelledby': 'help-title' });
    // the key list, in groups
    const keyRow = ([keys, text]) => [h('dt', null, keys.map((k) => (k === '/' ? h('span', { class: 'ksep', text: k }) : k === '–' ? h('span', { text: k }) : h('span', { class: 'kbd', text: k })))), h('dd', { text })];
    /** @type {Array<[string, Array<[string[], string]>]>} */
    const KEY_GROUPS = [
      ['Anywhere', [[[KEY_LABEL.pause], 'Pause or resume the game (playtest kit)'], [[KEY_LABEL.fs], 'Full screen on or off'], [['F8'], 'Play or Edit (when the game has things to edit)'], [['Esc'], 'Leave full screen, or close the note']]],
      ['Notes', [[[KEY_LABEL.snap], 'Snap the frame and write a note'], [[MOD, 'Z'], 'Undo a mark'], [[MOD, '↵'], 'Send the note'], [['↵'], 'Send your answer to your agent']]],
      ['Edit mode', [[['Q', '/', 'W', '/', 'E', '/', 'R', '/', 'T'], 'Select, move, rotate, scale, box tool'], [['Space'], 'Next of move, rotate, scale'], [['G'], 'Show the grid'], [['`'], 'World or local axes'], [['.'], 'Run one frame'], [['Shift'], 'While dragging: flip snapping'], [['Tab'], 'The next object (Shift: the one before)'], [['↵'], "The selected object's menu"], [[KEY_LABEL.snap], 'With an object selected: a note about it'], [['←', '→', '↑', '↓'], 'Nudge the selection (Shift: ×10)'], [['Del'], 'Delete the selection'], [[MOD, 'D'], 'Duplicate the selection'], [[MOD, 'Z'], 'Undo an edit'], [[MOD, 'Shift', 'Z'], 'Redo an edit']]],
    ];
    fill(help, K.sheetHead({ id: 'help-title', title: 'Keyboard shortcuts', close: () => help.close(), fk: 'help-x' }),
      h('div', { class: 'sheet-body' }, KEY_GROUPS.map(([title, rows]) => [h('h3', { class: 'eyebrow keys-head', text: title }), h('dl', { class: 'keys' }, rows.map(keyRow))])));
    K.modals([viewer, deleteSheet, discardSheet, endSheet, reloadSheet, help]);

    fill(app, top, stageWrap, insp, padPop, snapEl, viewer, deleteSheet, discardSheet, endSheet, reloadSheet, help);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('fullscreenchange', onFsChange);
    // a press anywhere but the controller popover and its chip closes the popover
    document.addEventListener('pointerdown', (ev) => {
      if (pad.open && !padPop.contains(ev.target) && !padChip.contains(ev.target)) closePad(false);
    }, true);
    app.addEventListener('mousemove', wake);
    new ResizeObserver(() => {
      layoutGame();
      if (snap.open) layoutSnapPic();
    }).observe(stage);
    window.addEventListener('resize', () => snap.open && layoutSnapPic());
    renderTop();
    renderErr();
    renderPause();
    renderNotes();
    renderVerdict();
    layoutGame();
    if (S.session.build) loadGame();
    else fill(stageNote, h('div', { class: 'callout c-warn' }, ic('alert', 16), h('div', null, 'No build to play yet.')));
    polling = setInterval(() => {
      if (!document.hidden) poll();
    }, 2500);
    // the first answer soon: whether Home runs was asked when the page was made
    setTimeout(poll, 600);
    document.addEventListener('visibilitychange', () => !document.hidden && poll());
    // twice a second: the game's own pause, where the keys go, whether a controller is there
    setInterval(() => {
      syncClock(false);
      if (document.hidden || S.ended) return;
      renderFocus();
      renderChip();
    }, 500);
    window.addEventListener('focus', () => { syncClock(true); renderFocus(); });
    window.addEventListener('blur', () => setTimeout(renderFocus, 0));
    window.addEventListener('gamepadconnected', renderChip);
    window.addEventListener('gamepaddisconnected', renderChip);
    document.addEventListener('visibilitychange', () => !document.hidden && syncClock(true));
    // for checks and tests: run either capture without opening the editor
    window.__pixelriverPlay = Object.freeze({ capture: () => captureGamePage(win(), { maxSide: 2048 }), canvas: () => captureFrame(), kit: () => S.kit, editor: () => editor.state(), tab: () => S.tab });
  }
  K.mount(boot);
};
