// The `play` window's browser app (playApp), moved unchanged out of play-page.mts, which sends its text into the page
// as source text (`(${playApp.toString()})(...)`). It stays JavaScript so the text that ships is the text written
// here; play-page.page.d.mts declares its type, and tsconfig.page.json checks it as the browser code it is.

/* eslint-disable no-inner-declarations */
export const playApp = function playApp(K, captureGamePage, editorApp, gizmo, autoNameText, noteKit, notesPanel, modelKit, menuGeo, modeBar, cameraTools) {
  'use strict';
  const { h, ic, fill, vis, clamp, plural, store } = K;
  // the right panel's shell, the notes list and a note's card: the notes panel's, as every page with notes shows them
  const P = notesPanel(K);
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
    objects: D.objects || [],
    inspect: D.inspect,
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
    /** The Files tab's grouping: what each file is in the game (`role`, the default) or its type (`kind`), kept in this browser. */
    groupBy: store.get('pixelriver-play:files-group') === 'kind' ? 'kind' : 'role',
    query: '',
    /** Files: only the files the game has loaded; a file to mark once the list is drawn (showFile). */
    onlyLoaded: false,
    found: null,
    /**
     * Mute: the window's switch (kept in this browser, read by the game page's first script too), and whether the game
     * declares its own mute to the kit (definePlaytest({ sound })): then the two follow each other.
     */
    muted: store.get(D.soundKey) === true,
    soundLinked: false,
    wantReload: false,
    /** Whether a wait of the agent's listens for notes (the server's answer; true until it says otherwise). */
    listening: D.listening !== false,
    /** Where the build stands for the owner (the server's answer: steering.mts): asked to pause, held, resuming, or null. */
    steer: D.steer || null,
    /** How a note reaches the agent when nothing listens (the server's answer: activity.mts reachOf), or null. */
    reach: D.reach || null,
    /** When the server started the rebuild this window asked for (its answer's `since`): the build that ends it is its own. */
    rebuildSince: null,
    fresh: new Set(),
    /** Notes the agent answered (or moved on) while the player was elsewhere: the Notes tab's badge. */
    unread: new Set(),
    seenFixes: 0,
    verdicts: D.verdicts || [],
    setupFor: -1,
    /** Where an object's menu shows in Edit mode: the owner's own choice and the project's default (each a place or null). */
    prefs: { objectMenu: { own: (D.prefs && D.prefs.objectMenu && D.prefs.objectMenu.own) || null, project: (D.prefs && D.prefs.objectMenu && D.prefs.objectMenu.project) || null } },
  };
  let app, frameEl, gbox, stage, toasts, toast, notesPane, notesList, filesPane, topMid, reloadBtn, noteBtn, modes, errbar, pauseBtns = [], muteBtns = [], sizeSeg, fsbar, stageNote, sizeTag, focusPill, foot;
  let viewer, endSheet, reloadSheet, help, vbox, padChip, padPop, editor, editorPane, insp, foldBtn, panel;
  const anyOpen = () => [viewer, deleteSheet, discardSheet, endSheet, reloadSheet, help, steerSheet].some((d) => d && d.open) || Boolean(document.querySelector('.pr-palette[open], .ecmp[open], .play-history[open]'));

  // Only the server supplies Studio's address. This tab keeps the running game and its unsaved edits.
  function openStudio(path = '/', query = new URLSearchParams()) {
    if (!S.home) {
      const copy = async () => {
        try {
          await navigator.clipboard.writeText('pixelriver home');
          toast.show({ text: 'Command copied', icon: 'check' });
        } catch {
          toast.show({ text: 'Run pixelriver home in your game folder', icon: 'home' });
        }
      };
      toast.show({ text: 'Studio is offline', sub: 'Request Studio in Agent Chat or run pixelriver home in your game folder.', icon: 'home', timeout: 12000, actions: [{ label: 'Copy command', run: copy }] });
      return;
    }
    query.set('from', 'editor');
    window.open(S.home + '#' + path + '?' + query.toString(), '_blank', 'noopener,noreferrer');
  }
  const linked = (id) => S.objects.find((o) => o.entity === id || o.instances?.includes(id));
  // Prioritize the live selection, then a declared instance on this map.
  const inScene = (object) => {
    const selected = editor.selected();
    if (selected && linked(selected) === object) return selected;
    if (!object.instances?.length) return object.entity;
    const ids = new Set(editor.sceneObjects().map((item) => item.id));
    return ids.has(object.entity) ? object.entity : object.instances.find((id) => ids.has(id)) || object.entity;
  };
  let trail, currentLink;
  function selectionTrail(entity) {
    const object = linked(entity);
    const key = object ? JSON.stringify([object.id, object.type, object.name, object.inputs, object.users]) : '';
    if (!trail || currentLink === key) return;
    currentLink = key;
    trail.hidden = !object;
    if (!object) return fill(trail);
    const label = 'Open ' + object.name + ' in Workshop';
    const { inputs = 0, users = 0 } = object;
    const links = inputs + users;
    const tip = ['Connections for ' + object.name,
      inputs && `Uses ${inputs} ${plural(inputs, 'object')}`,
      users && `Used by ${users} ${plural(users, 'object')}`].filter(Boolean).join(' · ');
    fill(trail,
      h('button', { type: 'button', class: 'session-scene', on: { click: () => revealPanel('scene') } }, 'Scene'),
      ic('right', 12),
      h('button', { type: 'button', class: 'session-object', title: label, 'aria-label': label, on: { click: () => goMode('workshop') } },
        h('span', { text: object.name }), ic('external', 13)),
      links ? h('button', { type: 'button', class: 'session-links', title: tip, 'aria-label': tip, on: { click: () => openSelected(true) } },
        ic('link', 16), h('span', null, 'Connections'), links) : null);
  }
  function openObject(object, entity, connections = false, fromNote = null) {
    if (!object) return openStudio('/workshop');
    let path = '/workshop/objects/' + encodeURIComponent(object.id);
    const query = new URLSearchParams();
    const pose = entity ? editor.viewProps(entity) : null;
    // Only declared identifiers and the reviewed position travel. Never forward arbitrary game properties.
    if (object.instances?.length && (entity === object.entity || object.instances.includes(entity))) query.set('instance', entity);
    if (pose) {
      const view = pose.workshopView === undefined ? object.views[0] : object.views.find((v) => v.id === pose.workshopView);
      if (view && (pose.workshopView !== undefined || pose.workshopFrame !== undefined || pose.workshopClip !== undefined)) {
        path += '/' + encodeURIComponent(view.id);
        if (['sprite', 'tiles'].includes(view.kind) && Number.isSafeInteger(pose.workshopFrame) && pose.workshopFrame > 0) {
          query.set(view.kind === 'tiles' ? 'tile' : 'frame', String(pose.workshopFrame));
        }
        if (view.kind === 'model' && typeof pose.workshopClip === 'string' && pose.workshopClip.length <= 120) {
          query.set('clip', pose.workshopClip);
          if (Number.isSafeInteger(pose.workshopTime) && pose.workshopTime >= 0) query.set('ms', String(pose.workshopTime));
        }
      }
    }
    if (connections) query.set('panel', 'connections');
    if (fromNote) query.set('note', [S.session.id, fromNote.n, fromNote.rev].join('.'));
    openStudio(path, query);
  }
  // Repeated placements share a breadcrumb. Resolve the live instance and pose at the moment of the click.
  function openSelected(connections = false) {
    const entity = editor.selected();
    openObject(linked(entity), entity, connections);
  }
  function goMode(mode) {
    if (mode === 'editor') return focusGame();
    if (mode === 'studio') return openStudio();
    openSelected();
  }
  function inspectEntity(id, name) {
    if (!editor.inspect(id)) toast.show({ text: name + ' is outside this scene', sub: 'Open the scene that contains this object, then select it in the Editor.', icon: 'cube', timeout: 6500 });
  }
  function contextualNote() {
    if (editor.selected() && editor.noteAbout()) return;
    return startSnap();
  }
  let camera, panelToggle;
  const panelKey = 'pixelriver-play:hide-panel:' + (S.session.title || 'game');
  function setPanel(open) {
    app.classList.toggle('inspector-off', !open);
    panelToggle.setAttribute('aria-pressed', String(open));
    panelToggle.title = (open ? 'Hide' : 'Show') + ' properties, notes and files (Ctrl + B)';
    store.set(panelKey, !open);
    if (open) {
      insp.classList.remove('min');
      foldBtn.setAttribute('aria-expanded', 'true');
    }
    if (editor) editor.prefsChanged();
  }
  function togglePanel() {
    setPanel(app.classList.contains('inspector-off'));
  }
  function revealPanel(id) {
    if (app.classList.contains('inspector-off')) setPanel(true);
    insp.classList.remove('min');
    foldBtn.setAttribute('aria-expanded', 'true');
    setTab(id);
  }
  async function destinations() {
    const scene = editor.sceneObjects();
    const object = linked(editor.selected());
    const entries = [
      ...(object ? [{ id: 'open:' + object.id, label: 'Open ' + object.name + ' in Workshop', group: 'Selection', icon: 'grid', run: () => goMode('workshop') }] : []),
      { id: 'note', label: 'Ask about ' + (object ? object.name : 'this frame'), group: 'Editor', icon: 'chat', run: contextualNote },
      { id: 'notes', label: 'Playtest notes', group: 'Editor', icon: 'chat', run: () => revealPanel('notes') },
      { id: 'steer', label: 'Steer your agent', group: 'Editor', icon: 'send', run: steerAgent, keywords: 'pause resume direction' },
      { id: 'files', label: 'Game files', group: 'Editor', icon: 'folder', run: () => revealPanel('files') },
      ...editor.tabs().map((t) => ({ id: 'tweak:' + t.id, label: t.label, group: 'Editor', icon: t.icon, run: () => revealPanel(t.id) })),
      { id: 'studio', label: 'Studio', group: 'Project', icon: 'home', run: () => openStudio() },
      { id: 'workshop', label: 'Workshop', group: 'Project', icon: 'grid', run: () => openStudio('/workshop') },
      { id: 'wiki', label: 'Game wiki', group: 'Project', icon: 'book', run: () => openStudio('/wiki/') },
      { id: 'keys', label: 'Keyboard shortcuts', group: 'Project', icon: 'kbd', run: () => help.showModal() },
      ...scene.map((row) => {
        const source = linked(row.id);
        return { id: 'scene:' + row.id, label: row.label, group: 'In this scene', detail: source?.name || row.type,
          keywords: [row.id, row.type, source?.id, source?.type].join(' '), icon: 'target', run: () => inspectEntity(row.id, row.label) };
      }),
      ...S.objects.map((o) => ({ id: 'object:' + o.id, label: o.name, group: 'Workshop', detail: o.type, keywords: o.id, icon: 'cube', run: () => openObject(o, inScene(o)) })),
    ];
    const files = await buildFileList().catch(() => []);
    return [...entries, ...files.map((file) => ({ id: 'file:' + file.path, label: file.path.split('/').at(-1), group: 'Game files', detail: file.path, icon: 'file', run: () => showFile(file.path) }))];
  }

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
    // playtest-record: a kit with input recording records this fresh run (an older kit ignores the flag)
    return `/?playtest=1&playtest-seed=${seed}&playtest-record=1`;
  }
  function loadGame() {
    if (editor) editor.detach();
    S.kit = null;
    S.kitStarting = false;
    S.paused = false;
    S.console = [];
    S.blockTold = false;
    blockedFile.hidden = true;
    fill(blockedFile);
    S.loadedBuild = S.session.preview ?? S.session.build?.n ?? null;
    // an answered checkpoint that was opened by hand folds again with the next build
    vstate.open = false;
    frameEl.src = gameUrl();
    renderTop();
    renderPause();
  }
  function onGameLoad() {
    interruptPad('The game reloaded. Start a new check.');
    const w = win();
    if (!w) return;
    S.loadedAt = performance.now();
    startSound(null);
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
      // Bind at the start of the frame's capture phase when the served page installed that hook.
      if (early?.editorKey === null) {
        // A game menu may claim the same function key. Give it the same first chance it had before.
        const editorFirst = (ev) => (ev.key === KEYS.pause || ev.key === 'F8') && !editor?.gameKey(ev.code);
        early.editorKey = (ev) => {
          if (ev.type === 'keydown' && editorFirst(ev)) onKey(ev);
          else finishKey(ev);
        };
        w.addEventListener('keydown', (ev) => {
          if (!editorFirst(ev)) onKey(ev);
        }, true);
      } else {
        w.addEventListener('keydown', onKey, true);
        w.addEventListener('keyup', finishKey, true);
      }
      w.addEventListener('gamepaddisconnected', disconnectPad);
      w.addEventListener('mousemove', wake, true);
      w.addEventListener('pointerdown', wake, true);
      Object.assign(played, { presses: 0, shotAt: -Infinity });
      for (const type of ['keydown', 'pointerdown']) w.addEventListener(type, (ev) => {
        if (ev.repeat) return;
        played.presses += 1;
        played.at = performance.now();
      }, true);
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
          requestAnimationFrame(() => {
            if (gen === kitWait && !S.session.preview) rememberFrame();
          });
          S.kitStarting = false;
          S.paused = st.clock && st.clock.mode === 'paused';
          applySetup(k);
          startSound(k);
          renderPause();
          renderTop();
          // the window is here: the kit's editor places items in the side panel (and leaves F8 to the window)
          try {
            if (k.editor && typeof k.editor.attachWindow === 'function') k.editor.attachWindow(true);
          } catch {
            // a kit that refused: the editor still attaches
          }
          if (editor && !S.session.preview) editor.attach();
          if (S.inspect) {
            const object = S.objects.find((o) => o.id === S.inspect);
            S.inspect = null;
            if (object) inspectEntity(inScene(object), object.name);
          }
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
      if (first && editor && !S.session.preview) editor.attach();
    }
    setTimeout(() => waitForKit(tries + 1, gen), tries >= KIT_WAIT_TRIES ? 1000 : 250);
  }
  // the first thing this window kept the game from loading or reaching, said once per load: the game may look broken
  // here and whole in a plain browser tab
  const blockedFile = h('details', { class: 'play-report blocked-file', hidden: true });
  function tellBlocked(what) {
    if (S.blockTold) return;
    S.blockTold = true;
    blockedFile.open = false;
    fill(blockedFile, h('summary', { text: 'Blocked file or connection', 'data-fk': 'blocked-file' }),
      h('p', { text: 'In Agent Chat, request a local copy of this resource for the game.' }),
      h('pre', { tabindex: '0' }, vis(what, true)));
    blockedFile.hidden = false;
    toast.show({ text: 'This window blocked something the game asked for', sub: `${what.slice(0, 120)}. This game can load only its own files. See Files for the blocked resource.`, icon: 'alert', timeout: 12000 });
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
    if (!k) return false;
    let resumed = false;
    try {
      const r = on ? k.pause() : k.resume();
      if (r?.ok === false) return false;
      // A legacy game may change the clock without returning it. Only hand it the keyboard after confirmation.
      const mode = r?.clock?.mode ?? (!on && k.state?.()?.clock?.mode);
      S.paused = mode ? mode === 'paused' : on;
      resumed = !on && mode === 'running';
    } catch {
      return false;
    }
    renderPause();
    return resumed;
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
  // ------------------------------------------------------------------------------------------ sound
  // Mute silences the game in this window and nothing else: the game page's first script puts every sound of the page
  // behind a switch (game-sound.page.mjs, `__pixelriverSound`), which starts as this browser left it. A game that
  // declares its own mute to the kit (definePlaytest({ sound: { muted, mute } })) follows the window's Mute, and the
  // window follows the game's (its M key, its Settings switch): one mute for both.
  const soundGate = () => {
    const w = win();
    try {
      return w && w.__pixelriverSound && typeof w.__pixelriverSound.set === 'function' ? w.__pixelriverSound : null;
    } catch {
      return null;
    }
  };
  /** The game's own mute through the kit's sound hook: true or false, or null when the game declares none. */
  function gameMuted(k = kitApi()) {
    if (!k || typeof k.sound !== 'function') return null;
    try {
      const r = k.sound();
      return r && r.ok && typeof r.muted === 'boolean' ? r.muted : null;
    } catch {
      return null;
    }
  }
  /**
   * The game's own mute as the window last read it (null: not read on this load, or the game declares none). The window
   * follows the game only when this changes: a game value that merely differs from the window's (a game that refused
   * the window's Mute, or one that declared its hook late) is no change the game made.
   */
  let lastOwn = null;
  /**
   * Mute or unmute (`from`: 'window' when the owner pressed Mute here, 'game' when the game's own mute changed, 'other'
   * when another window of this game changed it; `quiet`: no toast, as when a game loads already muted).
   */
  function setMuted(on, from = 'window', quiet = false) {
    const was = S.muted;
    S.muted = Boolean(on);
    if (from !== 'other') store.set(D.soundKey, S.muted);
    const g = soundGate();
    if (g) g.set(S.muted);
    if (from !== 'game') {
      const k = kitApi();
      if (k && typeof k.sound === 'function') {
        try {
          k.sound({ muted: S.muted });
        } catch {
          // the game refused: the window's switch still silences it
        }
      }
    }
    // what the game holds now, after this change (a game that refused keeps its own value: no change it made)
    lastOwn = gameMuted();
    S.soundLinked = lastOwn !== null;
    renderSound();
    if (was !== S.muted && from === 'game' && !quiet) toast.show({ text: S.muted ? 'The game muted itself' : 'The game turned its sound on', sub: 'Mute here follows it.', icon: S.muted ? 'muted' : 'sound', timeout: 2600 });
    // a game page the window could not put its switch into (one served as it is: a very large page, or one not in
    // UTF-8), with no mute of its own declared: say so rather than show a Mute that does nothing
    if (from === 'window' && S.muted && S.loadedAt && !g && !S.soundLinked) toast.show({ text: 'Mute cannot reach this game page', sub: 'The window could not add its sound switch to this page. Tell your agent: the game page needs to be UTF-8 and under 8 MB.', icon: 'alert', timeout: 8000 });
  }
  /** A newly loaded game: the switch as the window has it, then the game's own mute linked when it declares one. */
  function startSound(k) {
    const g = soundGate();
    if (g && g.muted !== S.muted) g.set(S.muted);
    lastOwn = null;
    linkSound(gameMuted(k));
  }
  /** The game's own mute seen (`own`) for the first time on this load: muted on either side is muted on both. */
  function linkSound(own) {
    lastOwn = own;
    S.soundLinked = own !== null;
    if (own !== null && own !== S.muted) setMuted(true, S.muted ? 'window' : 'game', true);
    renderSound();
  }
  /** The game's own mute, read on the window's half-second beat (a cheap read: the hook's muted()). */
  function syncSound() {
    if (!S.kit || document.hidden) return;
    const own = gameMuted();
    if (own === null) {
      if (S.soundLinked) {
        S.soundLinked = false;
        lastOwn = null;
        renderSound();
      }
      return;
    }
    // a hook declared after the kit was ready (a module the game loads later): linked as at a load
    if (lastOwn === null) return linkSound(own);
    if (own === lastOwn) return;
    lastOwn = own;
    if (own !== S.muted) setMuted(own, 'game');
  }
  // another window of this game (another tab) changed Mute: this one follows
  window.addEventListener('storage', (ev) => {
    if (ev.key !== D.soundKey || ev.newValue === null) return;
    const on = ev.newValue === 'true';
    if (on !== S.muted) setMuted(on, 'other');
  });
  function renderSound() {
    const tip = S.muted
      ? `The game is muted in this window${S.soundLinked ? ' and in its own settings' : ''}. Press to turn its sound on.`
      : `Mute the game in this window${S.soundLinked ? ' and in its own settings' : ''} (your computer's volume stays as it is)`;
    for (const b of muteBtns) {
      // a toggle: its name stays Mute, pressed while muted; the icon and the top bar's Muted pill say the state
      b.setAttribute('aria-pressed', String(S.muted));
      b.setAttribute('aria-label', 'Mute');
      b.title = tip;
      fill(b, ic(S.muted ? 'muted' : 'sound', 15), b.classList.contains('tmute') ? h('span', { class: 'tl', text: 'Mute' }) : null);
    }
    if (topMid) renderTop();
  }

  function focusGame() {
    try {
      frameEl.focus({ preventScroll: true });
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
    // Changing the label on pointer down can move the icon away from the pending click.
    if (!show || focusPill.matches(':active')) return;
    const shortcut = Boolean(canReturnFromTune(document.activeElement));
    if (shortcut !== focusPill.hasAttribute('aria-keyshortcuts')) {
      if (shortcut) focusPill.setAttribute('aria-keyshortcuts', 'Escape');
      else focusPill.removeAttribute('aria-keyshortcuts');
      focusPill.querySelector('.lbl').textContent = shortcut ? 'Focus game · Esc' : 'Focus game';
      fitTools();
    }
    const title = S.paused ? 'Focus the game. Resume with ' + KEY_LABEL.pause + '.' :
      shortcut ? 'Return keyboard control to the game (Esc)' : 'Return keyboard control to the game';
    if (title !== focusPill.title) focusPill.title = title;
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
  // Focus can move between a native press and its repeat or release.
  // Keep only physical codes. A new press replaces a missing release of that code.
  const owned = new Map();
  const keyId = (ev) => ev.code && ev.code !== 'Unidentified' ? ev.code : ev.key;
  function finishKey(ev) {
    if (!ev.isTrusted) return false;
    const id = keyId(ev);
    const up = ev.type === 'keyup';
    const owner = owned.get(id);
    if (up || !ev.repeat) owned.delete(id);
    if (!owner || ev.isComposing || ev.keyCode === 229 || (!up && !ev.repeat)) return false;
    // Keep native releases and repeat navigation within the window. A held Enter must not click twice.
    if (ev.currentTarget === document && (up || owner === 'navigation')) return false;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    return true;
  }
  function settledNumber(el) {
    return el?.matches?.('.etune input[type=number]') && el.value !== '' && el.validity.valid && !el.hasAttribute('data-editing');
  }
  function fromTune(el) {
    return el === document.activeElement && isTweak(S.tab) && Boolean(el?.closest?.('#play-properties')) &&
      !S.ended && S.session.build && !snap.open && !anyOpen() && !pad.open && !pad.check &&
      !document.hidden && document.hasFocus() && !editor?.active() && !gbox.classList.contains('ecam-away') &&
      (el.matches('.etune input[type=range], .ptabs [data-tab=tweaks], .stabs [role=tab]') ||
       settledNumber(el));
  }
  function canReturnFromTune(el) {
    return !S.fs && !document.fullscreenElement && !S.paused && fromTune(el);
  }
  function onKey(ev) {
    const k = ev.key;
    if (finishKey(ev) || ev.isComposing || ev.keyCode === 229) return;
    const own = (who = 'command') => {
      if (ev.isTrusted && !ev.repeat) owned.set(keyId(ev), who);
    };
    if (ev.currentTarget === document && !ev.defaultPrevented) {
      // Enter activates these buttons on keydown. Keep their native click.
      if (k === 'Enter' && (pauseBtns.includes(ev.target) || ev.target === focusPill ||
          ev.target?.matches?.('.emodes [data-mode=play], .pr-modes [data-mode=editor]'))) own();
      if ((k.startsWith('Arrow') || ['Home', 'End', 'PageUp', 'PageDown', ' ', 'Enter'].includes(k)) &&
          ev.target?.closest?.('#play-properties')) own('navigation');
    }
    if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && k.toLowerCase() === 'k' && ev.currentTarget !== document) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (!snap.open && !anyOpen()) modes.search();
      return;
    }
    if (ev.target?.closest?.('.pr-palette')) return;
    // Esc closes the controller popover first (before the object menu, Edit mode and the rest)
    if (pad.open && k === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      closePad();
      return;
    }
    const mod = ev.ctrlKey || ev.metaKey;
    if (!snap.open && !anyOpen() && mod && !ev.altKey && !ev.shiftKey && k.toLowerCase() === 'b' && !ev.target?.closest?.('input,textarea,[contenteditable]')) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (!ev.repeat) togglePanel();
      return;
    }
    if (camera && !snap.open && !anyOpen() && camera.onKey(ev)) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      return;
    }
    if (k === 'F8' || (k === KEYS.pause && editor?.active())) {
      // In a game menu the event can be retargeted at the shadow host.
      const field = ev.composedPath?.()[0] ?? ev.target;
      if (!settledNumber(field) && (field?.isContentEditable ||
          field?.closest?.('textarea, select, [role=textbox], input:not([type=range],[type=button],[type=radio],[type=checkbox])'))) return;
    }
    if (editor && !snap.open && !anyOpen() && editor.onKey(ev)) {
      if (k === 'F8' || k === 'Escape') own();
      ev.stopImmediatePropagation();
      return;
    }
    if (k === 'Escape' && !mod && !ev.altKey && !ev.shiftKey && !ev.defaultPrevented &&
        canReturnFromTune(ev.target)) {
      own();
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (!ev.repeat) focusGame();
      return;
    }
    // the bare key only: Ctrl+F4, Shift+F2 and the like are the browser's or the game's
    if ((k === KEYS.snap || k === KEYS.fs || k === KEYS.pause) && !mod && !ev.altKey && !ev.shiftKey) {
      if (k === KEYS.pause) {
        own();
        ev.stopImmediatePropagation();
      } else ev.stopPropagation();
      ev.preventDefault();
      if (ev.repeat) return;
      if (!snap.open && !anyOpen()) {
        // with an object selected in Edit mode, the note is about it
        if (k === KEYS.snap) contextualNote();
        else if (k === KEYS.fs) toggleFs();
        else if (k === KEYS.pause && S.kit && !pad.open && !pad.check) {
          if (setPaused(!S.paused) && fromTune(ev.target)) focusGame();
        }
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
  /**
   * The game's input recording, frozen at this moment (the kit's recording.freeze(): a copy later input never
   * changes), or why there is none: a game without the kit, or with a kit older than input recording.
   */
  function freezeRecording() {
    const k = kitApi();
    const none = (reason) => ({ ok: true, version: 1, status: 'unsupported', reason, frame: null, seq: 0 });
    if (!k) return none('This game has no playtest kit, so its input is not recorded.');
    if (!k.recording || typeof k.recording.freeze !== 'function') return none('This game\'s playtest kit is older than input recording (pixelriver kit add updates it).');
    try {
      return k.recording.freeze();
    } catch (err) {
      return none(`The kit could not freeze the recording: ${String(err && err.message ? err.message : err).slice(0, 200)}`);
    }
  }
  /** What the note editor says about the recording: that it goes with the note, or why there is no replay. */
  function recordingHint(rec) {
    if (!rec) return '';
    if (rec.status === 'available') return 'Your inputs since the game loaded go with this note: your agent can replay them.';
    const why = String(rec.reason || 'not recorded').replace(/\.$/, '');
    return `No replay for this note: ${why.charAt(0).toLowerCase()}${why.slice(1)}.${rec.status === 'incomplete' ? ' Reloading the game (Reload with fixes, or this tab) starts a fresh recorded run.' : ''}`;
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
    ink: D.ink, tags: TAGS, limits: L, mod: MOD, token: TOKEN, toast: { show: (o) => toast.show(o) }, post: postNote, repeats: true, autoName: autoNameText,
    notes: () => S.notes,
    // note n's pictures are the page's files 2n-2 (the frame with its marks, or the frame) and 2n-1 (the clean frame)
    frameUrl: (note, clean) => `f/${2 * (note.n - 1) + (clean ? 1 : 0)}?r=${note.rev}`,
    title: (snap) => (snap.subject && snap.subject.file ? 'Note on a file' : 'Note on this moment'),
    sub: (snap) => (snap.subject && snap.subject.file ? snap.subject.file : [snap.context ? `Build ${S.loadedBuild ?? '?'}${snap.context.clock ? ` · frame ${snap.context.clock.frame}` : ''}` : '', aboutChip(snap)]),
    // "paused while you write" only for a snap of the game the kit paused (not an edit or a note on a file)
    // in a few words ("Paused · Replay kept"), the sentences in its tip
    hint: (snap) => [snap.edit === null && !snap.subject && S.kit && S.paused ? 'Paused' : '', snap.edit === null && snap.recording ? (snap.recording.status === 'available' ? 'Replay kept' : 'No replay') : ''].filter(Boolean).join(' · '),
    hintLong: (snap) => [snap.edit === null && !snap.subject && S.kit && S.paused ? 'The game is paused while you write' : '', snap.edit === null ? recordingHint(snap.recording) : ''].filter(Boolean).join(' · '),
    noFrame: (snap) => (snap.subject && snap.subject.object ? `This note is about ${snap.subject.object.label || snap.subject.object.id}. ` : '') + (snap.edit ? 'This note has no frame.' : snap.why === 'tainted' ? 'The game drew images from another site, so the browser does not let the window read its frame.' : snap.why === 'no-frame' ? 'The game drew no frame in time (is its tab in the background?), so the window could not read one: the note carries the text on screen instead.' : 'This game draws no canvas the window can read (its screen is HTML): the note carries the text on screen instead.'),
    nameExample: 'e.g. Hold box too small',
    tooLarge: 'This snapshot is too large to send. Use a smaller window size (or the Desktop size), then snap again.',
    // a note on a file starts tagged as art or audio
    fitSprites: true,
    firstTags: (subject) => (subject && subject.file ? [subject.kind === 'audio' ? 'audio' : 'art'] : []),
    onClose(snap) {
      if (endWaiting) {
        holdGame(false);
        return endedHere(endWaiting);
      }
      if (snap.pausedByUs) setPaused(false);
      // the keys back to the game first: the hold then lets go, in the game, of a key let go while the note had them
      focusGame();
      holdGame(false);
    },
    onSaved(note, edited) {
      if (note) {
        S.notes = S.notes.filter((x) => x.n !== note.n).concat([note]).sort((a, b) => a.n - b.n);
        S.fresh.add(note.n);
      }
      // the closing screen comes next: it lists the note, or says that this browser keeps it (postNote)
      if (endWaiting) return;
      setTab('notes');
      renderNotes();
      toast.show(edited ? { text: `Note ${edited} updated`, sub: 'Your agent gets the new version.', icon: 'check' } : { text: `Sent to your agent: note ${note ? note.n : ''}`, sub: `${note && note.name ? `"${note.name}". ` : ''}${S.listening ? 'Keep playing: replies show in Notes.' : sentSub()}`, icon: 'check' });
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
  const { open: openSnap, close: closeSnap, undo: undoMark, send: sendNote, edit: editNote, layout: layoutSnapPic } = N;
  const snapEl = N.el;
  // a note is deleted after the notes panel's ask, the same as the Workshop's bench asks before a Take back
  const del = P.deleteAsk();
  const deleteSheet = del.sheet;
  const discardSheet = N.sheets[1];
  function askDelete(n) {
    const note = S.notes.find((x) => x.n === n);
    if (note) del.ask({ n, name: note.name, unread: !note.handed, onDelete: () => N.remove(n) });
  }

  /** The object a note is about, as a chip in the editor's head; in a new note it can be taken off (a plain note then). */
  function aboutChip(state) {
    const o = state.subject && state.subject.object;
    if (!o) return null;
    const name = o.label || o.id;
    const off = () => {
      state.subject = null;
      if (state.context) delete state.context.editable;
      fill(snapEl.querySelector('.st-sub'), noteHost.sub(state));
    };
    return h('span', { class: 'pill about', title: `This note is about ${name}: your agent gets the object with it` }, ic('cube', 12), h('span', { text: `About: ${name}` }),
      state.edit ? null : h('button', { class: 'about-x', type: 'button', title: 'Take the object off this note', 'aria-label': `Take ${name} off this note`, on: { click: off } }, ic('x', 11)));
  }
  let snapping = false;
  /**
   * The game page's focus hold (game-focus.page.mjs): on from a snap until its note closes, so a game that pauses itself
   * when it loses the focus hears no blur from the note and is snapped, and found again, as the owner left it.
   */
  function holdGame(on) {
    try {
      win()?.__pixelriverFocus?.hold(on);
    } catch {
      // a game page served without the hold, or gone
    }
  }
  /** Snap the frame and open the note editor; `about` ({ object, pin }) makes it a note about that object. */
  async function startSnap(about = null) {
    if (snap.open || snapping || S.ended) return;
    snapping = true;
    holdGame(true);
    try {
      await takeSnap(about);
    } finally {
      snapping = false;
      if (!snap.open) holdGame(false);
    }
  }
  /**
   * Note about this (an object's menu in Edit mode, or F2 with an object selected): the frame is snapped as for any
   * note, its first point has a pin on the object (`pin`: the object's centre on the game view, 0 to 1; null when it
   * is out of view), the name is the object's, and the object goes with the note as its subject.
   */
  const noteAbout = (object, pin) => startSnap({ object, pin, editable: editor.proposalFields() });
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
    // a moment the owner found worth a note: the build's picture, when they are playing it
    if (inPlay()) rememberFrame();
    if (S.kit && !S.paused) setPaused(true);
    // already paused: a paused kit paints only after a change, and a WebGL canvas reads blank in a frame it did not paint
    else if (S.kit) repaintPaused();
    // the moment and the input recording, frozen together with the clock paused, before the picture is taken: input the
    // player gives while it is taken never reaches this note
    const context = momentContext(vp);
    const recording = freezeRecording();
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
    const moment = { image: cap.url, iw: cap.w, ih: cap.h, context: { ...context, capture }, pausedByUs: S.kit && !wasPaused, why: cap.why, recording };
    if (!about) return openSnap(moment);
    if (about.editable && Object.keys(about.editable).length) Object.assign(moment.context, { editable: about.editable });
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
  const HERE = location.pathname.replace(/\/?$/, '/');
  const bytes = (text) => new TextEncoder().encode(text);
  let proofKey = null;
  /**
   * Does one of this window's own servers hold its address? While none runs any program may take the port, so the window
   * first asks for a nonce signed with the hash of its token, which only its servers know (services/pages.mts
   * `resumes`), and says nothing of itself in that request.
   */
  async function proven(signal) {
    const nonce = crypto.randomUUID().replaceAll('-', '');
    try {
      proofKey ??= await crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', bytes(TOKEN)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      const res = await fetch(`/proof/${nonce}`, { signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
      const said = await res.json();
      const signed = [...new Uint8Array(await crypto.subtle.sign('HMAC', proofKey, bytes(`${location.host} ${nonce}`)))].map((b) => b.toString(16).padStart(2, '0')).join('');
      return Array.isArray(said?.proof) && said.proof.includes(signed);
    } catch {
      return false;
    }
  }
  /**
   * Ask this window's server for `path` under the window's address; null when none answers there. The cookie, the words
   * and the pictures go only to a server that proved itself. One that went on with this window (403: it knows none of
   * the cookies of the server before it) gives this browser a session of its own for the window's token.
   * @param {string} path
   * @param {RequestInit} [init]
   */
  async function ask(path, init = {}) {
    const go = (at, o) => fetch(HERE + at, { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' }, ...o });
    if (!(await proven(init.signal))) return null;
    const res = await go(path, init);
    if (res.status !== 403) return res;
    const again = await go('session', { method: 'POST', body: new URLSearchParams({ token: TOKEN }), signal: init.signal });
    return again.ok ? go(path, init) : again.status === 403 ? res : again;
  }
  /**
   * Send a form to the window's server. `over`: this window's session has ended. `later`: no server took it (one starts
   * again, or still saves the send before), so the same form can go again; with `uncertain` it may have been saved.
   */
  async function post(body, signal = undefined) {
    try {
      const res = await ask('', { method: 'POST', body, signal });
      if (!res) return { ok: false, later: true, error: 'Play did not answer. Try again in a moment.' };
      const type = res.headers.get('content-type') || '';
      if (res.status === 410) return { ok: false, over: true, error: 'This Play session has ended.' };
      if (res.status === 503 || res.status === 404) return { ok: false, later: true, error: 'Play is starting again. Try again in a moment.' };
      if (type.includes('application/json')) {
        const json = await res.json();
        if (res.ok && json && json.ok) return { ok: true, json };
        return { ok: false, error: (json && json.error) || `PixelRiver answered ${res.status}.` };
      }
      if (res.status === 409) return { ok: false, later: true, error: 'Your last send is still being saved. Wait a moment, then send again.' };
      if (res.status === 413) return { ok: false, error: 'That note is too large to send. Snap at a smaller size.' };
      return { ok: false, error: `PixelRiver could not save it (HTTP ${res.status}). Try again.` };
    } catch {
      return { ok: false, later: true, uncertain: true, error: 'Play did not answer. Try again in a moment.' };
    }
  }
  /**
   * Send a note (or an edit of one), however long its server is away: it goes when the window answers again. The server
   * takes the same note twice as one, so a send whose answer was lost goes again too. A note no server has taken when the
   * session ends, or for AWAY_LONG_MS, is kept in this browser: it goes with the next Play window (sendKept), and this
   * tab may close.
   */
  async function postNote(body) {
    const id = body.get('noteRequest') || crypto.randomUUID();
    const lasts = body.get('action') !== 'delete';
    let keeping = null;
    for (;;) {
      const r = await post(body);
      if (r.ok) {
        if (await keeping) await dropKept([id]);
        return r;
      }
      if (endWaiting || r.over) {
        if (!endWaiting) endedHere('done');
        if (!lasts) return r;
        return await keepNote(id, body) ? { ok: true, json: { ok: true, note: null } } : { ok: false, error: 'This browser could not keep the note. Copy its words before you close it.' };
      }
      if (!r.later) return r;
      N.tell('Play is starting again. Your note goes as soon as it answers.');
      const keep = lasts && setTimeout(async () => {
        keeping = keepNote(id, body);
        if (await keeping && !endWaiting && awayAt) N.tell('Play has stopped. This browser keeps your note: it goes when Play opens again.');
      }, Math.max(0, AWAY_LONG_MS - awayFor()));
      await answered();
      clearTimeout(keep);
      if (!endWaiting) N.tell(null);
    }
  }

  // ------------------------------------------------------------------------------------------ notes kept for the next window
  /** The notes this browser keeps for the next Play window of the game (its address stays the same), once it holds them. */
  const keptNotes = (mode, use) => new Promise((resolve, reject) => {
    const open = indexedDB.open('pixelriver-play', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('notes', { keyPath: 'id' });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('notes', mode);
      const asked = use(tx.objectStore('notes'));
      tx.oncomplete = () => {
        open.result.close();
        resolve(asked.result);
      };
      tx.onabort = () => {
        open.result.close();
        reject(tx.error);
      };
    };
  });
  /** The notes of this tab that wait in this browser, by their request ids, and how many another tab has handed over. */
  const keptHere = new Set();
  let handedOver = 0;
  /** Says on the closing screen where this tab's kept notes are, once there is one. */
  let retell = () => {};
  /** What the tabs of this address tell each other: a session that ended, a note kept for a game's window, kept notes that went. */
  const tabs = new BroadcastChannel('pixelriver-play');
  /**
   * Keep a note for the game's next window, whole, with its game (two games may share an address) and its session. An
   * edit also takes what it is about and the frame it shows: another session has no such note to edit (keptForm).
   */
  async function keepNote(id, body) {
    /** @type {Record<string, string>} */
    const form = Object.fromEntries(body);
    delete form.token;
    if (form.action === 'update') {
      const old = S.notes.find((n) => String(n.n) === form.n);
      if (old && old.subject) form.subject = JSON.stringify(old.subject);
      const frame = snap.open && String(snap.edit) === form.n ? shownFrame() : null;
      if (frame) form.frame = frame;
    }
    try {
      await keptNotes('readwrite', (store) => store.put({ id, at: Date.now(), game: D.page, session: S.session.id, form }));
    } catch {
      return false;
    }
    keptHere.add(id);
    retell();
    tabs.postMessage({ kept: D.page });
    return true;
  }
  /** A kept note as this window sends it: as it was written, or, from another session, as a new note that names that one. */
  function keptForm({ id, session, form }) {
    if (session === S.session.id) return { ...form, token: TOKEN };
    const { recording: _recording, n: _n, ...own } = form;
    return { ...own, token: TOKEN, action: 'note', noteRequest: id, context: JSON.stringify({ ...JSON.parse(form.context || '{}'), from: session }) };
  }
  /** Forget kept notes a server has taken, here and in the tabs that kept them. */
  async function dropKept(ids) {
    await keptNotes('readwrite', (store) => ids.map((id) => store.delete(id)).at(-1));
    for (const id of ids) keptHere.delete(id);
    tabs.postMessage({ sent: ids });
  }
  /** The picture the note editor shows, as a PNG data URL, or null: an edit's own frame stays with its session. */
  function shownFrame() {
    const img = snapEl.querySelector('.spic img');
    if (!(img instanceof HTMLImageElement) || !img.naturalWidth) return null;
    try {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext('2d').drawImage(img, 0, 0);
      return c.toDataURL('image/png');
    } catch {
      return null;
    }
  }
  let sendingKept = false;
  /** Send the notes of this game that this browser keeps: the owner pressed Send on them already. */
  async function sendKept() {
    if (sendingKept || S.ended || endWaiting) return;
    sendingKept = true;
    try {
      const waiting = await keptNotes('readonly', (store) => store.getAll());
      const sent = [];
      for (const note of waiting) {
        // one this tab still sends itself goes from there
        if (note.game !== D.page || keptHere.has(note.id)) continue;
        const r = await post(new URLSearchParams(keptForm(note)));
        if (r.later || r.over) break;
        if (!r.ok) continue;
        await dropKept([note.id]);
        sent.push(note.id);
      }
      if (sent.length) {
        toast.show({ text: sent.length === 1 ? 'Your kept note is with your agent' : `Your ${sent.length} kept notes are with your agent`, icon: 'check' });
        poll();
      }
    } catch {
      // a browser that keeps nothing has nothing to send
    } finally {
      sendingKept = false;
    }
  }

  // ------------------------------------------------------------------------------------------ live state
  let polling = 0;
  let previewReceived = -1;
  const readLive = (signal = undefined) => ask('api/live', { signal });
  /**
   * No server answers this window: one that starts again (`pixelriver play` once more, a crash) comes back at this
   * address and goes on with it, so nothing ends here and nothing is lost. When it went, and what waits for its answer.
   * Only a server says that a session ended (410, or `ended` in its answer).
   */
  let awayAt = 0;
  let waiters = [];
  let askAgain = 0;
  /** How often a window asks for its server while that is away; from when it says so, and from when it says what to do. */
  const AWAY_ASK_MS = 1000;
  const AWAY_SAY_MS = 2000;
  const AWAY_LONG_MS = 30_000;
  const awayFor = () => (awayAt ? performance.now() - awayAt : 0);
  function wentAway() {
    if (!awayAt) awayAt = performance.now();
    renderTop();
    renderErr();
    clearTimeout(askAgain);
    if (awayFor() < 4 * AWAY_LONG_MS) askAgain = setTimeout(poll, AWAY_ASK_MS);
  }
  function cameBack() {
    const was = awayAt;
    awayAt = 0;
    const waiting = waiters;
    waiters = [];
    for (const go of waiting) go();
    if (was) {
      renderTop();
      renderErr();
      sendKept();
    }
  }
  /** Once the window's server has answered an ask made from now on (or the window has ended). */
  const answered = () => new Promise((resolve) => {
    setTimeout(() => {
      if (S.ended || endWaiting) return resolve(undefined);
      waiters.push(resolve);
      poll();
    }, AWAY_ASK_MS / 2);
  });
  /** One poll at a time: a slow answer is never applied after a newer one. */
  let pollBusy = false;
  async function poll() {
    if (S.ended || endWaiting || pollBusy) return;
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
      const res = await readLive();
      if (!res) return wentAway();
      if (res.status === 410) {
        const b = await res.json().catch(() => null);
        return b && b.state === 'done' ? sessionEnded() : endedHere(b && b.state);
      }
      if (res.status === 403) return endedHere('lost');
      // a busy or failing server is still there: try again next round
      if (!res.ok && res.status !== 404 && res.status !== 503) return;
      body = res.ok && (res.headers.get('content-type') || '').includes('application/json') ? await res.json().catch(() => null) : null;
    } catch {
      body = null;
    }
    if (!body || !body.session) return wentAway();
    cameBack();
    applyLive(body, started);
  }
  let notesKey = '';
  let editReceived = -1;
  let lastHearKey = '';
  /** A note sent this long ago that no wait handed over is one the agent has not heard. */
  const UNHEARD_MS = 45_000;
  /** The notes the agent has not picked up while nothing listens: sent (or edited) UNHEARD_MS ago and still "Sent". */
  const unpicked = () => (S.listening ? 0 : S.notes.filter((n) => n.status === 'sent' && Date.now() - Date.parse(n.editedAt || n.sentAt) > UNHEARD_MS).length);
  /** A note a wait picked up this long ago with no word from the agent since counts as not acted on (play.mts UNANSWERED_GRACE_MS). */
  const UNANSWERED_MS = 120_000;
  /** The notes a wait picked up that the agent has said nothing on for UNANSWERED_MS, while nothing listens: "Seen", but not acted on. */
  const notActedOn = () => (S.listening ? 0 : S.notes.filter((n) => n.owedSince && Date.now() - Date.parse(n.owedSince) > UNANSWERED_MS).length);
  /** Every note the agent has not heard or not acted on while nothing listens. */
  const unheard = () => unpicked() + notActedOn();
  /** One step of the agent's this long gets the way to break in (Esc) in the banner. */
  const LONG_STEP_S = 300;
  /** A note the watch was to wake the agent for that still waits after this long: the wake did not take. */
  const WAKE_MS = 180_000;
  /**
   * How the notes nothing listens for reach the agent now (S.reach, activity.mts reachOf): 'busy' (when the step it is
   * on ends), 'waking', 'prompt' (once the owner answers it) or 'away' (only through the owner's word in its chat). A
   * wake that did not take (a note still unpicked WAKE_MS on), or a note the agent picked up and left with its turn
   * ended (the watch says nothing of those), is 'away'.
   */
  function reachNow() {
    const r = S.reach;
    if (!r || r.how === 'listening' || r.how === 'away') return { how: 'away' };
    if (r.how === 'waking' && (notActedOn() || S.notes.some((n) => n.status === 'sent' && Date.now() - Date.parse(n.editedAt || n.sentAt) > WAKE_MS))) return { how: 'away' };
    return r;
  }
  /** Where the agent's prompt waits on the owner, in the owner's words. */
  const promptWhere = (r) => (r.chat ? 'its chat' : 'your terminal');
  /** The line under a sent note when nothing listens: when and how the agent gets it. */
  function sentSub() {
    const r = reachNow();
    if (r.how === 'busy') return 'Your agent is busy: it gets this when the step it is on ends.';
    if (r.how === 'waking') return 'PixelRiver wakes your agent for it within a minute or so.';
    if (r.how === 'prompt') return `Your agent is waiting on you in ${promptWhere(r)}: it gets this once you answer there.`;
    return 'Your agent is not listening right now: it gets this when it checks for notes again.';
  }
  function applyLive(body, started = performance.now()) {
    const before = S.session.build ? S.session.build.n : 0;
    const prevNotes = new Map(S.notes.map((n) => [n.n, n]));
    // A poll started before Keep cannot erase a receipt that has just arrived.
    const notes = started <= editReceived ? S.notes : body.notes;
    const key = JSON.stringify(notes);
    const notesChanged = key !== notesKey;
    notesKey = key;
    // A poll already in flight when a preview was confirmed can still report the old choice.
    if (started <= previewReceived) body.session.preview = S.session.preview;
    S.session = body.session;
    S.notes = notes;
    S.home = body.home || null;
    S.objects = body.objects || [];
    selectionTrail(editor?.selected());
    S.listening = body.listening !== false;
    S.steer = body.steer || null;
    S.reach = body.reach || null;
    // whether the agent hears the notes changed, or how they reach it: the Notes pane says so
    const r = reachNow();
    // (a long step's minutes too: the banner says how long it has been on it)
    const hearKey = `${S.listening}:${S.steer}:${unheard()}:${r.how}:${r.how === 'busy' && r.stepSec >= LONG_STEP_S ? Math.round(r.stepSec / 60) : ''}`;
    const hearChanged = hearKey !== lastHearKey;
    lastHearKey = hearKey;
    if (notesChanged || hearChanged) updateSteering();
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
        if (said?.proposal) toast.show({ text: 'Review changes to ' + (n.subject?.object?.label || n.name), sub: said.say, icon: 'wand', timeout: 12000, actions: [{ label: 'Review', run: () => { revealPanel('notes'); notesList.querySelector('[data-n="' + n.n + '"]')?.scrollIntoView({ block: 'nearest' }); } }] });
        else toast.show({ text: `Note ${n.n}${n.name ? ` "${n.name}"` : ''}: ${STATUS[st] ? STATUS[st][0] : st}`, sub: said && said.say ? said.say : null, icon: STATUS[st] ? STATUS[st][1] : 'chat', timeout: 7000 });
      }
    }
    const after = S.session.build ? S.session.build.n : 0;
    // a Play latest session names its builds by version ("M2 · Shelves")
    const builtName = S.session.version ? S.session.version.label : 'Build ' + after;
    if (S.wantReload && after > before && (endSheet.open || editor?.exitPlan().busy)) { S.wantReload = false; S.rebuildSince = null; }
    if (!S.wantReload && before && after > before && S.loadedBuild !== after) {
      toast.show({ text: 'Build ' + after + ' is ready', sub: 'You are still playing build ' + S.loadedBuild + '.', icon: 'check',
        actions: [{ label: 'Try build ' + after, run: () => switchVersion(after) }] });
    }
    // the rebuild this window asked for came out the same as build `after`: nothing new to load, unless the window still
    // plays an older build (a newer one came while it played: that one is the latest)
    const same = S.session.unchanged;
    const nothingNew = Boolean(S.wantReload && S.rebuildSince && same && same.since === S.rebuildSince && same.n === after && !S.session.building);
    if (nothingNew && S.loadedBuild === after) {
      S.wantReload = false;
      S.rebuildSince = null;
      toast.show(S.session.latest ? { text: 'You are playing the newest version', sub: 'Nothing was reloaded.', icon: 'check', timeout: 5000 } : { text: `No changes since build ${after}`, sub: 'You are playing the latest build, so nothing was reloaded.', icon: 'check', timeout: 5000 });
    } else if (S.wantReload && (after > before || nothingNew)) {
      S.wantReload = false;
      S.rebuildSince = null;
      const land = () => {
        toast.show({ text: `${builtName} is ready: reloading the game`, icon: 'refresh' });
        loadGame();
        if (S.tab === 'files') loadFiles();
      };
      // edits made while it built: the player decides before they are dropped
      // (a question already open about them gives way to this one)
      if (editor && editor.pending()) {
        if (reloadSheet.open) reloadSheet.close();
        guardEdits({ title: `${builtName} is ready`, verb: 'Loading it', go: land, keep: 'Keep playing this build' });
      } else land();
    }
    if (S.session.buildError && S.wantReload) {
      S.wantReload = false;
      S.rebuildSince = null;
    }
    // ended from outside the window (pixelriver play stop) before its server closed
    if (S.session.ended) return sessionEnded();
    renderTop();
    renderErr();
    // a newer build loaded: an answered checkpoint folds to one line
    renderVerdict();
    for (const n of [...S.unread]) if (!S.notes.some((x) => x.n === n)) S.unread.delete(n);
    renderTabs();
    // redrawing on every poll would take the focus off Edit and Delete and could drop a click
    if (notesChanged || S.fresh.size || hearChanged) renderNotes();
  }
  /**
   * The window has ended (the player ended the session, it timed out, a newer window replaced it, or this browser lost
   * its session): the game stops and the whole window becomes one closing screen with the notes and what became of
   * them. A page cannot close a tab the player opened, so it says how.
   */
  let endWaiting = null;
  /** The session is over: the browser's other tabs of it end too (a hidden one asks its server nothing, and that is about to go). */
  function sessionEnded() {
    tabs.postMessage({ ended: S.session.id, notes: S.notes });
    endedHere('done');
  }
  function endedHere(state) {
    if (S.ended) return;
    // a note being written stays until the player sends it (it is kept for the next window) or closes it: then the
    // closing screen
    if (snap.open && (dirty() || snap.sending)) {
      if (!endWaiting) {
        endWaiting = state || 'done';
        clearInterval(polling);
        N.tell(`${{ timeout: 'This Play window timed out.', superseded: 'A newer Play window replaced this one.', lost: 'This window lost its session.' }[endWaiting] || 'This Play session has ended.'} Send still works: your note goes to your agent when Play opens again.`);
        cameBack();
      }
      return;
    }
    S.ended = state || endWaiting || 'done';
    interruptPad('');
    clearInterval(polling);
    clearInterval(pad.timer);
    clearInterval(buildClock);
    pad.timer = 0;
    pad.check = null;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    for (const d of [viewer, deleteSheet, discardSheet, endSheet, reloadSheet, help, steerSheet]) if (d && d.open) d.close();
    if (editor) editor.detach();
    stopAudio();
    stopModel();
    models.stopThumbs();
    snap.open = false;
    const notes = [...S.notes].sort((a, b) => a.n - b.n);
    // the receipt: how many notes went, and what has become of them
    // Sending a note doesn't mean work on it has started. Its row carries the current status.
    const went = notes.length ? `${notes.length} ${plural(notes.length, 'note')} sent to your agent.` : 'You sent no notes this time.';
    const words = {
      done: ['Playtest ended', notes.length ? 'Notes sent. Replies and open questions appear below.' : went],
      timeout: ['This playtest window timed out', `${went} To keep playing, request a new link in Agent Chat.`],
      superseded: ['A newer playtest window replaced this one', 'Use the newer window: your agent gave you its link.'],
      failed: ['This playtest window stopped', `${went} Request a new link in Agent Chat.`],
      lost: ['This window lost its session', 'Open the link your agent gave you again: your notes are kept.'],
    }[S.ended] || ['This playtest window has ended', went];
    const lead = h('p', { class: 'closing-lead', text: words[1] });
    retell = () => {
      const left = keptHere.size;
      if (left) lead.textContent = `${words[1]} ${left === 1 ? '1 note waits' : left + ' notes wait'} in this browser and ${left === 1 ? 'goes' : 'go'} to your agent when Play opens again.`;
      else if (handedOver) lead.textContent = `${words[1]} Your kept ${plural(handedOver, 'note')} ${handedOver === 1 ? 'is' : 'are'} with your agent.`;
    };
    retell();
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
        n.edit?.files.length ? h('div', { class: 'ended-said', text: 'Saved to ' + n.edit.files.join(', ') }) : null,
        said ? h('div', { class: 'ended-said' }, h('b', { text: 'Agent: ' }), vis(said.say, true)) : null);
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
      lead,
      h('div', { class: 'closing-meta' }, fact(D.game || 'Your game'), S.session.build ? fact('Build ', h('b', { text: String(S.session.build.n) })) : null, fact(h('b', { text: String(notes.length) }), ` ${plural(notes.length, 'note')}`)),
      list ? h('div', { class: 'closing-body' }, list) : null,
      h('p', { class: 'closing-next', text: 'Return to Agent Chat when you’re ready.' }),
      h('div', { class: 'closing-actions' },
        !done && S.home && h('button', { class: 'btn btn-lg', type: 'button', on: { click: () => openStudio() } }, 'Open Studio'),
        h('button', { class: 'btn btn-lg btn-primary', type: 'button', on: { click: closeTab } }, 'Close this tab')),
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
    if (editor?.exitPlan().busy) {
      toast.show({ text: 'An edit is still in progress', sub: 'Wait for it to finish, then try again.', icon: 'alert' });
      return;
    }
    const pending = editor ? editor.pending() : 0;
    if (!pending) return go();
    fill(reloadSheet, K.sheetHead({ id: 'reload-title', title, close: () => reloadSheet.close(), fk: 'reload-x' }),
      h('div', { class: 'sheet-body' }, h('p', { style: 'margin:10px 0', text: `You have ${pending} ${plural(pending, 'change')} in Tweaks that ${pending === 1 ? 'is' : 'are'} not kept yet. ${verb} starts the game fresh without ${pending === 1 ? 'it' : 'them'}.` })),
      h('div', { class: 'sheet-foot' },
        h('button', { class: 'btn', type: 'button', on: { click: () => reloadSheet.close() } }, keep), h('span', { class: 'grow' }),
        h('button', { class: 'btn', type: 'button', on: { click: () => { reloadSheet.close(); go(); } } }, `Drop ${pending === 1 ? 'it' : 'them'}`),
        h('button', { class: 'btn btn-primary', type: 'button', on: { click: async () => {
          reloadSheet.close();
          if (await editor.applyAll() && !editor.pending()) go();
          else toast.show({ text: 'Not everything was kept', sub: `Nothing was reloaded: your changes are still here. ${verb} once they are kept or you drop them.`, icon: 'alert' });
        } } }, 'Keep changes, then continue')));
    reloadSheet.showModal();
  }
  const thumbnails = new Map();
  /** The owner's presses in the game since it loaded, when the last one was, and when a picture of their play was taken. */
  const played = { presses: 0, at: 0, shotAt: -Infinity };
  /** Enough presses to be past the title, a while into the run: a picture now shows the game being played. */
  const PLAY_PRESSES = 8;
  const PLAY_AFTER_MS = 10_000;
  const PLAY_SHOT_MS = 120_000;
  const inPlay = () => played.presses >= PLAY_PRESSES && !S.paused && performance.now() - S.loadedAt > PLAY_AFTER_MS;
  /** While the owner plays, a picture of it now and then: Home shows the build by it, not by its title. */
  function watchPlay() {
    const now = performance.now();
    if (now - played.at < 2000 && now - played.shotAt > PLAY_SHOT_MS && inPlay() && !snap.open && !snapping && !toolbar?.classList.contains('editing')) {
      // one that comes out blank is tried again in ten seconds
      played.shotAt = now - PLAY_SHOT_MS + 10_000;
      rememberFrame();
    }
  }
  /** The longest side of a build's picture: Home shows it across a card. A pixel-art canvas smaller than half of it is drawn larger, crisp. */
  const PICTURE_SIDE = 1280;
  async function rememberFrame() {
    try {
      const n = S.loadedBuild;
      const game = gameCanvas();
      if (!n || !game?.width || !game.height) return;
      const play = inPlay();
      const fit = PICTURE_SIDE / Math.max(game.width, game.height);
      const k = fit < 1 ? fit : Math.floor(fit);
      const c = document.createElement('canvas');
      c.width = Math.round(game.width * k);
      c.height = Math.round(game.height * k);
      const ink = c.getContext('2d');
      ink.imageSmoothingEnabled = k < 1;
      ink.drawImage(game, 0, 0, c.width, c.height);
      if (looksBlank(c)) return;
      const first = !thumbnails.has(n);
      if (play) played.shotAt = performance.now();
      // encoded off the game's thread; a browser that writes no WebP gives another type, and JPEG is as light
      const encode = (type) => new Promise((resolve) => c.toBlob(resolve, type, 0.86));
      let blob = await encode('image/webp');
      if (blob?.type !== 'image/webp') blob = await encode('image/jpeg');
      if (!blob) return;
      const image = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = reject;
        r.readAsDataURL(blob);
      });
      thumbnails.set(n, image);
      if (thumbnails.size > 6) thumbnails.delete(thumbnails.keys().next().value);
      if (first || play) await post(new URLSearchParams({ token: TOKEN, action: 'build-frame', build: String(n), frame: image, ...(play ? { moment: 'play' } : {}) }));
    } catch {
      // A cross-origin canvas may not be read. The version and its notes are still available.
    }
  }
  let openingBuild = false;
  function switchVersion(n, restore = false) {
    if (openingBuild || S.ended || reloadSheet.open) return;
    guardEdits({ title: 'Switch playable builds?', verb: 'Switching builds', go: async () => {
      if (openingBuild || S.ended) return;
      rememberFrame();
      // A preview changes which build the server serves. Keep a second switch or a
      // new property edit out of the gap between approval and loading that build.
      openingBuild = true;
      const hold = (ev) => ev.preventDefault();
      reloadSheet.addEventListener('cancel', hold);
      let r;
      try {
        fill(reloadSheet, h('div', { class: 'sheet-body' },
          h('p', { id: 'reload-title', role: 'status', text: (restore ? 'Restoring build ' : 'Opening build ') + n + '…' })));
        reloadSheet.showModal();
        r = await post(new URLSearchParams({ token: TOKEN, action: restore ? 'restore' : 'preview', build: String(n) }), AbortSignal.timeout(15000));
        // The server may already be serving this build when the reply is lost.
        // Confirm its identity while edits are still blocked. Never replay a restore.
        if (!r.ok && r.uncertain && !restore) {
          try {
            const current = await readLive(AbortSignal.timeout(5000));
            const state = current?.ok && (await current.json()).session;
            if (state && (state.preview ?? state.build?.n) === n) {
              r = { ok: true, json: { preview: state.preview } };
            }
          } catch { /* Keep the connection warning. */ }
        }
      } finally {
        openingBuild = false;
        reloadSheet.removeEventListener('cancel', hold);
        reloadSheet.close();
      }
      if (S.ended) return;
      if (!r.ok) return toast.show({ text: 'Could not open this build', sub: r.error, icon: 'alert' });
      previewReceived = performance.now();
      S.session.preview = r.json.preview || null;
      if (restore) {
        S.wantReload = true;
        S.rebuildSince = r.json.since;
        toast.show({ text: 'Restoring a playable copy', sub: 'Project files stay unchanged.', icon: 'history' });
        poll();
      } else {
        loadGame();
        if (S.tab === 'files') loadFiles();
      }
    } });
  }
  // Directions are Play notes. Only the regular handover advances Queued to Received. Neither
  // state implies that the agent has paused, resumed or applied the change.
  let steerSheet, steerBtn, refreshSteer, steeringBusy = false;
  const steerDrafts = new Map();
  const steering = () => S.notes.filter((n) => n.steer).reverse();
  function updateSteering() {
    const queued = steering().filter((n) => n.status === 'sent').length;
    steerBtn.toggleAttribute('data-queued', queued > 0);
    steerBtn.title = queued ? queued + ' queued for your agent' : 'Send a direction, pause or resume work';
    refreshSteer?.();
  }
  function steerAgent() {
    if (S.ended || steerSheet?.open || steeringBusy) return;
    const build = S.loadedBuild;
    const entity = editor.selected();
    const selected = entity && editor.sceneObjects().find((o) => o.id === entity);
    let subject = selected ? { object: { ...selected, props: editor.viewProps(entity) } } : null;
    const sheet = steerSheet = h('dialog', { class: 'sheet sheet-sm steer-sheet', 'aria-labelledby': 'steer-title' });
    const close = () => sheet.close();
    const label = { direction: 'Direction', pause: 'Pause', resume: 'Resume' };
    const hint = {
      direction: 'Send a note about the next change. Existing spending limits stay in place.',
      pause: 'Ask the agent to pause development at the next safe checkpoint. Gameplay and running jobs continue.',
      resume: 'Ask the agent to continue from its last checkpoint. You can revise the plan here. Spending limits stay in place.',
    };
    const sendText = { direction: 'Send direction', pause: 'Request pause', resume: 'Request resume' };
    const defaults = { pause: 'Pause development at the next safe checkpoint.', resume: 'Resume development from the last safe checkpoint.' };
    const history = h('ol', { class: 'steer-log', 'aria-live': 'polite', 'aria-label': 'Directions in this session' });
    const intro = h('p', { id: 'steer-hint' });
    const area = h('textarea', { maxlength: L.text, rows: 3, 'aria-label': 'Direction for your agent', 'aria-describedby': 'steer-hint' });
    const result = h('p', { class: 'steer-error', role: 'alert', hidden: true });
    const state = h('p', { role: 'status' });
    const send = h('button', { type: 'button', class: 'btn btn-primary', title: MOD + ' + Enter', on: { click: submit } });
    const object = selected && (selected.label || selected.id);
    const context = h('div', { class: 'steer-context' },
      h('span', { class: 'steer-build' }, ic('history', 14), build ? 'Build ' + build : 'Current game'),
      selected ? h('button', { type: 'button', class: 'steer-target', 'aria-label': 'Remove ' + object + ' from this direction', title: object + ' · ' + entity,
        on: { click: (ev) => {
          if (steeringBusy) return;
          const other = steerDrafts.get(JSON.stringify([build, undefined, mode]));
          if (other && area.value && area.value !== other) {
            result.hidden = false;
            result.textContent = 'A draft for the whole game is already saved. Clear this field to use that draft, or finish this direction first.';
            area.focus();
            return;
          }
          steerDrafts.delete(key());
          subject = null;
          if (area.value) steerDrafts.set(key(), area.value);
          else area.value = other || '';
          result.hidden = true;
          ready();
          ev.currentTarget.remove();
          area.focus();
        } } }, ic('cube', 14), h('span', null, vis(object)), ic('x', 13)) : null);
    let mode = 'direction';
    const radios = Object.fromEntries(Object.keys(label).map((id) => [id, h('input', { type: 'radio', name: 'steering', value: id, checked: id === mode, on: { change: () => choose(id) } })]));
    const types = h('div', { class: 'steer-types', role: 'radiogroup', 'aria-label': 'Development request' },
      Object.entries(radios).map(([id, radio]) => h('label', null, radio, ic(id === 'direction' ? 'send' : id === 'pause' ? 'pause' : 'play', 14), label[id])));
    const key = () => JSON.stringify([build, subject?.object.id, mode]);
    function choose(id) {
      mode = id;
      radios[mode].checked = true;
      result.hidden = true;
      intro.textContent = hint[id];
      area.placeholder = id === 'direction' ? 'What should change next?' : id === 'pause' ? 'What should your agent save or report? (optional)' : 'What should change when work continues? (optional)';
      area.value = steerDrafts.get(key()) || '';
      fill(send, ic('send', 15), sendText[id]);
      ready();
    }
    function ready() {
      send.disabled = steeringBusy || radios[mode].disabled || (mode === 'direction' && !area.value.trim());
    }
    function refresh() {
      const notes = steering();
      // the build's state, wherever the pause was asked for: another window, Home or the chat
      const requested = S.steer === 'asked' || S.steer === 'held';
      for (const [id, radio] of Object.entries(radios)) radio.disabled = steeringBusy || (id === 'pause' && requested) || (id === 'resume' && !requested);
      state.textContent = S.listening ? 'Agent listening' : 'New directions go to Notes';
      fill(history, notes.slice(0, 4).map((n) => {
        const received = n.status !== 'sent';
        const status = !received ? 'Queued' : n.status === 'question' ? 'Needs reply' : n.status === 'wontfix' ? 'Declined' : 'Received';
        const name = n.subject?.object?.label || n.subject?.object?.id;
        const reply = n.thread?.at(-1);
        return h('li', { 'data-steer-note': n.n },
          h('div', { class: 'steer-meta' }, h('b', null, label[n.steer]), n.build ? h('span', null, 'Build ' + n.build) : null,
            name ? h('span', null, vis(name)) : null, h('span', { class: 'steer-state' + (received ? '' : ' sent'), text: status })),
          vis(n.items.map((item) => item.text).filter(Boolean).join(' ')), reply?.say && reply.rev === n.rev ? h('p', null, vis(reply.say)) : null);
      }));
      heading.hidden = !notes.length;
      history.hidden = !notes.length;
      ready();
    }
    async function submit() {
      if (send.disabled || S.ended || steeringBusy) return;
      if (S.loadedBuild !== build) {
        result.hidden = false;
        result.textContent = 'The build changed. Copy your text and reopen Steer on the new build.';
        return;
      }
      const items = [{ text: area.value.trim() || defaults[mode], tags: [] }];
      const body = new URLSearchParams({ token: TOKEN, action: 'note', name: 'Development · ' + label[mode], items: JSON.stringify(items),
        context: JSON.stringify({ build, seed: S.seed, steer: mode }) });
      if (subject) body.set('subject', JSON.stringify(subject));
      const sentKey = key();
      steeringBusy = area.readOnly = true;
      refresh();
      result.hidden = true;
      const r = await post(body);
      steeringBusy = area.readOnly = false;
      if (!r.ok) {
        result.hidden = false;
        result.textContent = r.error;
        if (!sheet.open) toast.show({ text: 'Direction could not be sent', sub: r.error, icon: 'alert' });
      } else {
        const note = r.json.note;
        steerDrafts.delete(sentKey);
        if (!S.notes.some((item) => item.n === note.n)) S.notes.push(note);
        S.fresh.add(note.n);
        if (mode === 'pause') S.steer = 'asked';
        if (mode === 'resume') S.steer = S.steer === 'held' ? 'resuming' : null;
        renderNotes();
        renderTabs();
        if (sheet.open) choose('direction');
      }
      updateSteering();
    }
    area.addEventListener('input', () => { steerDrafts.set(key(), area.value); ready(); });
    area.addEventListener('keydown', (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') { ev.preventDefault(); if (!ev.repeat) submit(); }
    });
    const heading = h('div', { class: 'steer-heading' }, 'Recent directions',
      h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => { close(); revealPanel('notes'); } } }, 'All notes', ic('right', 12)));
    fill(sheet, K.sheetHead({ id: 'steer-title', title: 'Steer your agent', close }),
      h('div', { class: 'sheet-body' }, context, types, intro, area, result,
        h('div', { class: 'steer-actions' }, state, send), heading, history));
    app.append(sheet);
    refreshSteer = refresh;
    choose(mode);
    refresh();
    sheet.addEventListener('close', () => { refreshSteer = null; sheet.remove(); }, { once: true });
    sheet.showModal();
    area.focus();
  }
  function buildHistory() {
    rememberFrame();
    const sheet = h('dialog', { class: 'sheet sheet-md play-history', 'aria-labelledby': 'versions-title' });
    const done = () => sheet.close();
    const versions = S.session.versions || [];
    const rows = versions.map((version) => {
      const n = version.n, here = S.loadedBuild === n, latest = S.session.build?.n === n;
      const notes = S.notes.filter((note) => note.build === n);
      const thumb = thumbnails.get(n) || (notes.find((note) => note.image) ? noteHost.frameUrl(notes.find((note) => note.image), false) : null);
      const meta = [here ? 'Playing' : latest ? 'Latest' : '', version.restored ? 'Copy of ' + version.restored : '', timeOf(version.builtAt)].filter(Boolean);
      const restore = h('button', { class: 'btn btn-sm', type: 'button', disabled: Boolean(S.session.building),
        title: 'Make a new playable copy. Project files stay unchanged.', on: { keydown: (ev) => {
          if (ev.key === 'Enter' && ev.repeat) ev.preventDefault();
        }, click: () => {
          if (restore.dataset.confirm) { done(); switchVersion(n, true); return; }
          restore.dataset.confirm = 'true';
          restore.textContent = 'Confirm copy';
        } } }, 'Restore as new');
      return h('div', { class: 'version-row' + (here ? ' current' : '') },
        thumb ? h('img', { src: thumb, alt: '' }) : h('div', { class: 'version-placeholder' }, ic('gamepad', 24)),
        h('div', { class: 'version-title' }, h('b', null, 'Build ' + n),
          h('small', null, meta.join(' · ')), notes.length ? h('span', null, notes.map((note) => note.items?.find((p) => p.text)?.text || note.name).join(' · ')) : null),
        h('div', { class: 'version-actions' }, here ? null : h('button', { class: 'btn btn-sm btn-primary', type: 'button', disabled: Boolean(S.session.building),
          on: { click: () => { done(); switchVersion(n); } } }, ic('play', 13), 'Play build ' + n), latest ? null : restore));
    });
    fill(sheet, K.sheetHead({ id: 'versions-title', title: 'Build history', close: done }),
      h('div', { class: 'sheet-body' }, rows, !rows.length ? 'The first playable build will appear here.' : null,
        h('p', { class: 'version-info' }, 'Up to five playable builds in this session. Earlier builds open for play only. Restoring creates a new playable copy and leaves project files alone.'),
        h('button', { class: 'btn', type: 'button', disabled: Boolean(S.session.preview || S.session.building), on: { click: () => { done(); rebuild(true, true); } } },
          ic('refresh', 15), 'Build in background')));
    app.append(sheet);
    sheet.addEventListener('close', () => sheet.remove(), { once: true });
    sheet.showModal();
  }
  async function rebuild(sure = false, background = false) {
    if (S.session.building) return;
    if (S.session.preview || S.loadedBuild !== S.session.build?.n && S.session.build) return switchVersion(S.session.build.n);
    if (sure !== true) return guardEdits({ title: 'Keep your changes first?', verb: 'Reloading', go: () => rebuild(true) });
    rememberFrame();
    const body = new URLSearchParams();
    body.set('token', TOKEN);
    body.set('action', 'rebuild');
    S.wantReload = !background;
    S.rebuildSince = null;
    const r = await post(body);
    if (!r.ok) {
      S.wantReload = false;
      toast.show({ text: 'The rebuild did not start', sub: r.error, icon: 'alert' });
      return;
    }
    const since = r.json && typeof r.json.since === 'string' ? r.json.since : null;
    S.rebuildSince = since;
    // the build pill says it from here on; the game reloads when the build is ready
    S.session.building = { since: since || new Date().toISOString(), n: (S.session.build ? S.session.build.n : 0) + 1 };
    renderTop();
  }
  let ending = false;
  function askEnd(message = '') {
    if (S.ended || ending) return;
    const changes = editor.exitPlan();
    if (changes.busy) {
      if (endSheet.open) endSheet.close();
      toast.show({ text: 'Finishing your changes', sub: 'Try End session again when they’re ready.', icon: 'info' });
      return;
    }
    const n = changes.count;
    const title = changes.review ? n + ' ' + plural(n, 'change') + ' in Tweaks' :
      changes.uncertain ? 'Save unconfirmed' : n ? 'Keep ' + n + ' ' + plural(n, 'change') + '?' : 'End session?';
    const detail = changes.uncertain ? 'Your changes may already be saved. Retry to confirm.' : n ? changes.detail : 'Your agent keeps sent notes and stops waiting for more.';
    const cancel = () => { if (!ending) endSheet.close(); };
    const back = h('button', { class: 'btn', type: 'button', on: { click: cancel } }, n ? 'Cancel' : 'Keep playing');
    const keep = () => {
      if (!changes.review) return finish(false);
      cancel();
      revealPanel(changes.review);
      insp.querySelector('.ptabs [aria-selected=true]')?.focus();
    };
    const confirm = h('button', { class: 'btn btn-primary', type: 'button', on: { click: keep } },
      changes.review ? 'Review in Tweaks' : changes.uncertain ? 'Retry and end' : n ? 'Keep and end' : 'End session');
    const discard = n ? h('button', { class: 'btn btn-ghost', type: 'button', on: { click: () => finish(true) } }, changes.uncertain ? 'End without retrying' : 'Discard and end') : null;
    async function finish(drop) {
      if (ending || !endSheet.open || S.ended) return;
      const check = editor.exitPlan();
      if (check.busy || check.stamp !== changes.stamp) {
        askEnd('Your changes have updated. Check them before ending.');
        return;
      }
      ending = true;
      for (const button of endSheet.querySelectorAll('button')) button.disabled = true;
      const action = drop ? discard : confirm;
      action.classList.add('is-busy');
      action.textContent = n && !drop ? 'Keeping…' : 'Ending…';
      const say = endSheet.querySelector('[role=status]');
      say.textContent = action.textContent;
      try {
        if (n && !drop) {
          const kept = await editor.applyAll();
          if (S.ended) return;
          if (!kept || editor.pending()) {
            ending = false;
            const left = editor.exitPlan();
            askEnd(left.uncertain ? '' : left.error || 'Some changes are still live. Check Tweaks before ending.');
            return;
          }
          action.textContent = 'Ending…';
          say.textContent = action.textContent;
        }
        const result = await post(new URLSearchParams({ token: TOKEN, action: 'end' }));
        if (S.ended) return;
        if (result.ok) return sessionEnded();
        if (result.over) return endedHere('done');
        ending = false;
        askEnd((n && !drop ? 'Changes kept. ' : '') + 'Couldn’t end the session. Try again.');
      } catch {
        ending = false;
        askEnd('Couldn’t finish saving. Check your changes in Tweaks before ending.');
      } finally {
        ending = false;
      }
    }
    fill(endSheet, K.sheetHead({ id: 'end-title', title, close: cancel, fk: 'end-x' }),
      h('div', { class: 'sheet-body' },
        h('p', { id: 'end-detail', role: changes.uncertain ? 'alert' : null, style: 'margin:10px 0;overflow-wrap:anywhere', text: detail }),
        message ? h('p', { class: 'callout c-rej', role: 'alert', text: message }) : null,
        h('div', { class: 'sr', role: 'status' })),
      h('div', { class: 'sheet-foot' + (n ? ' end-options' : '') }, discard, h('span', { class: 'grow' }), back, confirm));
    if (!endSheet.open) endSheet.showModal();
    back.focus();
  }
  function restart(sure = false) {
    if (sure !== true) return guardEdits({ title: 'Restart without your changes?', verb: 'Restarting', go: () => restart(true) });
    loadGame();
    toast.show({ text: 'Restarted', icon: 'refresh', timeout: 2200 });
    focusGame();
  }

  // ------------------------------------------------------------------------------------------ render: top, errors
  /**
   * Notes the agent marked fixed after the build being played was made: what "Reload with fixes" brings. A rebuild that
   * came out the same as that build (session `unchanged`) holds every fix marked before it started (`since`): those
   * count no more. A fix marked while it built may have come too late for it, so it still counts; so does one stamped
   * (to the second) in the second the rebuild started.
   */
  const fixesSinceBuild = () => {
    const b = S.session.build;
    const same = S.session.unchanged;
    const since = b && same && same.n === b.n && same.since ? Date.parse(same.since) : NaN;
    const checked = Number.isFinite(since) && since > Date.parse(b.builtAt);
    return S.notes.filter((n) => {
      if (n.status !== 'fixed') return false;
      const m = [...n.thread].reverse().find((x) => x.status === 'fixed');
      if (!m || !m.at) return false;
      if (checked) return Date.parse(m.at) + 999 >= since;
      return !b || m.at > b.builtAt;
    }).length;
  };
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
    const away = awayFor() >= AWAY_SAY_MS;
    // the build this tab plays is no longer kept: what the game has not loaded of it yet is gone
    const old = Boolean(b && S.loadedBuild && !S.session.versions.some((v) => v.n === S.loadedBuild));
    fillPills([away, old, b && b.builtAt, S.loadedBuild ?? (b && b.n), S.paused && !editing, S.muted, S.kit, S.kitStarting, g ? [nextN, Number.isFinite(sec) ? sec : 0] : null], () => [
      away ? h('span', { class: 'pill k-warn', role: 'status', 'data-away': '', title: 'Play is starting again. Your game and your notes stay as they are.' }, h('span', { class: 'spin' }), 'Reconnecting')
        : old ? h('span', { class: 'pill k-warn', role: 'status', 'data-old': '', title: `Build ${S.loadedBuild} is no longer kept: parts of it may not load` }, 'Old build')
        : h('span', { class: 'pill k-live' }, 'Live'),
      g ? h('span', { class: 'pill k-info', 'data-building': '', title: `You keep playing build ${S.loadedBuild ?? (b ? b.n : '?')} until the new one is ready` }, h('span', { class: 'spin' }), `Building build ${nextN}`, Number.isFinite(sec) ? ` · ${sec} s` : null, lastSec ? h('span', { class: 'wide-only', text: ` (about ${lastSec} s last time)` }) : null)
        : b && S.session.version ? h('span', { class: 'pill', 'data-version': S.session.version.id, title: 'You are playing a kept version, not your agent\'s working copy' }, ic('history', 13), h('b', { text: S.session.version.label }))
        : b ? h('button', { type: 'button', class: 'pill version-open', 'aria-label': 'Build history', title: 'Build history · ' + b.builtAt, on: { click: buildHistory } }, ic('history', 13), S.session.preview ? 'Preview ' : 'Build ', h('b', { text: String(S.loadedBuild ?? b.n) })) : null,
      S.paused && !editing ? h('span', { class: 'pill k-warn', 'data-paused': '', title: `The game is paused: ${KEY_LABEL.pause} resumes it` }, 'Paused', h('span', { class: 'kbd', text: KEY_LABEL.pause })) : null,
      S.muted ? h('span', { class: 'pill', 'data-muted': '', title: 'The game is muted in this window: Mute in the tools row turns its sound on' }, ic('muted', 13), 'Muted') : null,
      S.kit === false ? h('span', { class: 'pill k-warn', title: 'Pause and the game state need the playtest kit; snapshots and notes still work' }, 'No playtest kit') : null,
      S.kitStarting ? h('span', { class: 'pill k-warn', title: 'The game has not finished starting. It may have failed: a note carries its errors' }, 'Game still starting…') : null]);
    // Play latest: no rebuild from your agent's work; the reload loads a newer kept version when one is ready
    const newer = S.session.latest ? S.session.newer : null;
    const fixes = S.session.latest ? 0 : fixesSinceBuild();
    const failed = Boolean(S.session.buildError);
    const busy = Boolean(g);
    if (fixes && !hadFixes) fixesAt = performance.now();
    hadFixes = Boolean(fixes);
    const ready = b && S.loadedBuild && S.loadedBuild !== b.n;
    const label = ready ? (S.session.preview ? 'Return to build ' : 'Try build ') + b.n : S.session.latest ? (newer ? newer.between ? 'Play newest' : 'Play ' + newer.label : 'Newest version') : fixes ? 'Reload with fixes' : 'Reload latest';
    // a rebuild that failed is tried again from the error bar, not from here; one in work is said by the build pill
    reloadBtn.disabled = busy || (failed && !ready) || (S.session.latest && !newer && !ready);
    // the reload is offered when it brings fixes (Play latest: a newer version) and can be pressed
    const offer = Boolean(fixes || ready || newer) && !busy && (!failed || Boolean(ready));
    reloadBtn.className = 'btn reload' + (offer ? ' btn-primary' : '') + (offer && performance.now() - fixesAt < 3600 ? ' pulse' : '');
    fill(reloadBtn, ic('refresh', 16), h('span', { class: 'lbl-wide', text: label }), h('span', { class: 'lbl-narrow', text: 'Reload' }), fixes ? h('span', { class: 'count', text: String(fixes) }) : null);
    reloadBtn.setAttribute('aria-label', fixes ? `${label} (${fixes})` : label);
    reloadBtn.title = failed ? 'The last rebuild failed. Fix it or press Try again.' : busy ? `Build ${nextN} is being made: the game reloads when it is ready` : fixes ? `Your agent fixed ${fixes} ${plural(fixes, 'note')} since this build: build its changes and reload the game` : 'Build your agent\'s latest changes and reload the game';
    if (S.session.latest) reloadBtn.title = newer ? `${newer.label} is ready: play it` : 'You are playing the newest version. A new one comes when a milestone closes or your agent\'s playtests pass.';
    if (ready) reloadBtn.title = label;
    // one filled button: the reload when it is offered, else Keep changes while Tweaks has some, else Note
    if (noteBtn) P.notePrimary(noteBtn, !offer);
    if (offered !== offer) {
      offered = offer;
      if (editor) editor.refreshBar();
    }
    if (modes) {
      modes.root.dataset.studio = S.home ? 'online' : 'offline';
      for (const button of modes.root.querySelectorAll('.pr-modes [data-mode]:not([data-mode=editor])')) {
        button.title = S.home ? 'Open in a new tab' : 'How to open Studio and Workshop';
      }
    }
  }
  /** Whether Reload with fixes is the filled button now (Keep changes and Note then are not). */
  let offered = false;
  /** Ticks the build pill's seconds while a build is being made. */
  let buildClock = 0;
  let shownError = null;
  function renderErr() {
    const e = S.session.buildError;
    const stopped = awayFor() >= AWAY_LONG_MS;
    errbar.hidden = !e && !stopped;
    if (stopped) {
      if (shownError?.away) return;
      shownError = { away: true };
      fill(errbar, ic('alert', 16),
        h('div', { class: 'errbar-text' }, h('span', { class: 'errbar-say', text: 'Play has stopped. Press Play in Studio or ask your agent.' })),
        S.home ? h('button', { class: 'btn btn-sm', type: 'button', on: { click: () => openStudio() } }, 'Open Studio') : null);
      return;
    }
    if (!e) { shownError = null; return; }
    const n = S.loadedBuild ?? (S.session.build ? S.session.build.n : null);
    // Polling must leave the same open log and its keyboard position alone.
    if (shownError?.build === n && shownError.text === e.text && shownError.at === e.at) return;
    shownError = { build: n, text: e.text, at: e.at };
    const raw = String(e.text).split('\n').map((l) => l.trim()).filter(Boolean);
    // the compiler's own line: the last one that names an error, else the last line
    const line = [...raw].reverse().find((l) => /error/i.test(l) && !/^build failed/i.test(l)) || raw[raw.length - 1] || '';
    fill(errbar, ic('alert', 16),
      h('div', { class: 'errbar-text' }, h('span', { class: 'errbar-say', text: `The new build failed. You are still on build ${n ?? '?'}. Your agent has the error.` }), line ? h('span', { class: 'errbar-raw', title: line }, vis(line.slice(0, 300))) : null,
        line ? h('details', { class: 'play-report' }, h('summary', { text: 'Build log' }),
          h('pre', { tabindex: '0' }, vis(String(e.text), true))) : null),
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
    renderFocus();
    // the Paused pill of the top bar
    if (topMid) renderTop();
  }

  // ------------------------------------------------------------------------------------------ render: Notes
  /** The words typed into a note's answer field, kept while the list is drawn again (note number: text). */
  const drafts = new Map();
  /** Notes whose answer is on its way to the server. */
  const answering = new Set();
  /** A time as every page with notes says it (the notes panel's: `today 13:48`). */
  const timeOf = (iso) => P.time(iso, Date.now());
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
  const tagWord = (t) => (TAGS.find((x) => x[0] === t) || [t, t])[1];
  /** A status (a note's or a reply's) as the note kit says it: its pill's class, icon and words. */
  const stateOf = (status) => {
    const st = STATUS[status] || STATUS.sent;
    return { cls: status, icon: st[1], words: st[0] };
  };
  /**
   * A note's card, as the notes panel draws it: the build it was sent on leads the meta line; Edit and Delete. A note
   * the window named from its own words does not say them twice: its first point goes on where the title stops. The
   * player's answers sit in the thread, after the agent's words they answer, and a note the agent asked about ends with
   * a field to answer in (Enter sends it; the note is then "sent" again).
   */
  let liveSuggestion = '';
  const dismissed = new Set();
  function suggestion(n, msg) {
    const p = msg.proposal;
    const subject = n.subject?.object;
    if (!p || !subject || subject.id !== p.target || !Array.isArray(p.changes) || !p.changes.length) return null;
    const key = JSON.stringify([n.n, msg.at, p]);
    if (dismissed.has(key)) return null;
    const fieldValue = (v, unit) => h('span', { class: 'proposal-value' },
      typeof v === 'string' && /^#[0-9a-f]{6,8}$/i.test(v) ? h('i', { style: 'background:' + v }) : null, String(v), unit ? ' ' + unit : '');
    const actions = h('div', { class: 'proposal-actions' });
    const matches = () => S.loadedBuild === p.build && n.rev === msg.rev && S.notes.find((item) => item.n === n.n)?.rev === msg.rev;
    const fail = (text) => toast.show({ text, icon: 'alert' });
    const dismiss = () => { dismissed.add(key); renderNotes(); };
    const apply = () => {
      if (!matches()) return fail('This suggestion is for an older note or build.');
      if (editor.selected() !== p.target && !editor.inspect(p.target)) return fail('Select this object in Edit mode to review the change.');
      const fields = editor.proposalFields();
      if (p.changes.some((row) => fields[row.key]?.value !== row.before)) return fail('The object changed. Send a new note for its current values.');
      if (!editor.applyProposal(p.target, Object.fromEntries(p.changes.map((row) => [row.key, row.after])))) return fail('The game could not apply these values. Check the object in Edit mode.');
      liveSuggestion = key;
      revealPanel('notes');
      renderNotes();
      toast.show({ text: 'Applied in game', sub: 'Try it in Play. Use Keep changes to save.', icon: 'check' });
    };
    const undo = () => {
      if (!editor.undoProposal()) return fail('Edit history changed. Use Undo in Scene to review later changes first.');
      liveSuggestion = '';
      renderNotes();
    };
    const active = liveSuggestion === key && editor.pending() > 0;
    if (!matches()) fill(actions, 'Earlier suggestion');
    else if (active) fill(actions, h('button', { class: 'btn btn-sm', type: 'button', on: { click: undo } }, 'Undo'),
      h('button', { class: 'btn btn-sm btn-primary', type: 'button', on: { click: () => revealPanel('scene') } }, 'Review edits'));
    else fill(actions, h('button', { class: 'btn btn-sm btn-ghost', type: 'button', on: { click: dismiss } }, 'Dismiss'),
      h('button', { class: 'btn btn-sm btn-primary', type: 'button', on: { click: apply } }, 'Apply in game'));
    return h('div', { class: 'play-proposal' }, h('strong', null, ic('wand', 14), active ? 'Applied in game' : 'Suggested changes'),
      p.changes.map((c) => h('div', { class: 'proposal-line' }, h('span', null, c.label), fieldValue(c.before, c.unit), '→', fieldValue(c.after, c.unit))), actions);
  }
  function card(n) {
    const first = n.named ? -1 : n.items.findIndex((it) => it.text);
    const stem = n.name.replace(/…$/, '');
    const markWords = (mark) => (mark.kind === 'keep' ? 'Keep this' : 'Change this');
    const points = [];
    n.items.forEach((it, i) => {
      const point = { n: i + 1, kind: it.mark ? it.mark.kind : null, ink: it.mark ? D.ink[it.mark.kind] : null, tags: it.tags.map(tagWord), text: it.text || (it.mark ? markWords(it.mark) : '(no words)'), faint: !it.text };
      if (i !== first || !stem || !it.text.replace(/\s+/g, ' ').trim().startsWith(stem)) return points.push(point);
      const tail = afterWords(it.text, stem.length);
      const rest = tail.replace(/^[\s.!?;:,]+/, '');
      // cut in the middle of a clause: the point picks the sentence up with the mark the title ends on
      if (rest) points.push({ ...point, text: (/^\s*[.!?;:]/.test(tail) ? '' : '…') + rest });
      else if (it.mark) points.push({ ...point, text: markWords(it.mark), faint: true });
      else if (it.tags.length) points.push({ ...point, text: '' });
      return points.length;
    });
    const o = n.subject && n.subject.object;
    const lines = [
      o ? { icon: 'cube', text: `About: ${o.label || o.id}` } : n.subject && n.subject.file ? { icon: 'file', text: n.subject.file } : null,
      // a note whose inputs were recorded: your agent can replay them
      n.recording === 'available' ? { icon: 'history', text: 'Inputs recorded', title: 'The inputs that led to this moment went with the note: your agent can replay them on this build' } : null,
      n.edit ? { icon: 'wand', text: `Live edits: ${n.edit.changes} ${plural(n.edit.changes, 'change')}${n.edit.files.length ? ` · wrote ${n.edit.files.join(', ')}` : ''}` } : null,
    ].filter(Boolean);
    const said = n.thread.map((m) => ({
      r: { who: 'agent', icon: STATUS[m.status] ? STATUS[m.status][1] : 'chat', state: m.status && STATUS[m.status] ? stateOf(m.status) : null, ref: P.replyRef(m.rev, n.rev, m.item ? `on point ${m.item}` : null), time: timeOf(m.at), say: m.say || null },
      at: m.at || '',
      mine: 0,
    }));
    const mine = n.answers.map((a) => ({ r: { who: 'you', time: a.at ? timeOf(a.at) : null, say: a.text }, at: a.at || '~', mine: 1 }));
    // by time; an answer goes after the agent's words of the same moment
    const replies = said.concat(mine).map((x, i) => ({ ...x, i })).sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : x.mine - y.mine || x.i - y.i)).map((x) => x.r);
    const result = P.card({
      n: n.n, name: n.name || `Note ${n.n}`, label: `Note ${n.n}`, state: stateOf(n.status), fresh: S.fresh.has(n.n),
      meta: [n.build != null ? `Build ${n.build}` : null, P.stamp(n.sentAt, n.rev, n.editedAt, Date.now())],
      actions: [
        P.editAction({ n: n.n, onClick: () => editNote(n.n) }),
        P.deleteAction({ n: n.n, onClick: () => askDelete(n.n) }),
      ],
      image: n.image ? { src: noteHost.frameUrl(n, false), w: n.size ? n.size.w : null, h: n.size ? n.size.h : null, alt: `Note ${n.n}`, title: 'Open it to edit', onOpen: () => editNote(n.n) } : null,
      lines, points, replies,
      ask: n.status === 'question' ? {
        value: drafts.get(n.n) || '', busy: answering.has(n.n), max: L.text, label: `Your answer to your agent on note ${n.n}`, sendLabel: `Send your answer on note ${n.n}`,
        onInput: (text) => drafts.set(n.n, text), onSend: () => sendAnswer(n.n),
      } : null,
    });
    const offer = suggestion(n, n.thread.at(-1) || {});
    if (offer) result.append(offer);
    const object = o && !n.steer && !n.edit && linked(o.id);
    if (object && !offer && S.home) result.append(h('button', { type: 'button', class: 'btn btn-sm btn-ghost',
      title: 'Carry this note to ' + object.name + ' for artwork or code changes. Review before sending.',
      on: { click: () => openObject(object, o.id, false, n) } }, ic('grid', 14), 'Draft in Workshop'));
    return result;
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
  /**
   * The notes, the one that moved last on top. Notes nobody picked up while nothing listens are said over them in one
   * line, its help folded under it, so they never go unnoticed. Before the first note the tab shows its keys, as every
   * page with notes does (nothing is laid over the game).
   */
  function renderNotes() {
    if (S.tab !== 'notes') return;
    const n = unheard();
    const notes = (k) => (k === 1 ? 'a note' : `${k} notes`);
    const missed = unpicked();
    const dropped = notActedOn();
    const what = [
      missed ? `Your agent has not picked up ${notes(missed)} yet. ${missed === 1 ? 'It is' : 'They are'} saved, and ${missed === 1 ? 'reaches' : 'reach'} your agent when it checks again.` : '',
      dropped ? `Your agent picked up ${notes(dropped)} but has not answered, and is not listening now.` : '',
    ].filter(Boolean).join(' ');
    const r = reachNow();
    const long = r.how === 'busy' && r.stepSec >= LONG_STEP_S;
    const mins = (sec) => `${Math.max(1, Math.round(sec / 60))} min`;
    // a host hands its agent nothing in the middle of a step, the owner's chat message included: while the agent is
    // busy, a word in its chat is no faster, so the banner asks for none (after a long step: the way to break in)
    const banner = !n ? null
      : r.how === 'busy' ? P.banner({
        tone: 'info', words: 'Agent busy: your notes reach it when this step ends',
        help: `Your agent is in the middle of a step, and nothing reaches it until that step ends: not your notes, not a message in its chat. PixelRiver tells it then. Nothing to do here.${long ? ` It has been on this step for ${mins(r.stepSec)}.` : ''}`,
        ...(long ? { say: 'check my playtest notes', lead: 'To have it read them now, press Esc in its chat (it drops the step it is on), then say:' } : {}),
      })
      : r.how === 'waking' ? P.banner({ tone: 'info', words: 'Waking your agent for your notes', help: 'Your agent finished what it was doing. PixelRiver wakes it for your notes within a minute or so. Nothing to do here.' })
      : r.how === 'prompt' ? P.banner({ words: 'Agent waiting on you', help: `Your agent is waiting on you in ${promptWhere(r)}: ${r.what}. It gets your notes once you answer there.` })
      : P.banner({ words: 'Agent not listening', help: what, say: 'check my playtest notes' });
    P.draw(notesList, {
      banner,
      cards: P.order(S.notes).map(card),
      empty: S.notes.length ? null : P.empty({
        say: 'Capture the current frame, mark it and send a note to your agent.',
        keys: [[KEY_LABEL.snap, 'note'], [KEY_LABEL.pause, 'pause'], [KEY_LABEL.fs, 'full screen']],
      }),
    });
    S.fresh.clear();
  }

  // ------------------------------------------------------------------------------------------ render: Files
  const sizeText = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`);
  const KIND_INFO = { texture: ['Textures', 'image'], audio: ['Audio', 'wave'], model: ['Models', 'cube'], font: ['Fonts', 'file'], data: ['Data', 'file'], video: ['Video', 'film'], other: ['Other', 'file'] };
  /** What a file is in the game (file-roles.mts FILE_ROLES, in its order): the label, the icon of its group, the chip's tip. */
  const ROLE_INFO = {
    player: ['Player', 'gamepad', 'The player: sprites, models and their data'],
    enemies: ['Enemies', 'target', 'The enemies'],
    bosses: ['Bosses', 'crown', 'The bosses'],
    characters: ['Characters', 'flag', 'Other characters: allies, NPCs'],
    world: ['World', 'globe', 'Backgrounds, tiles, props, levels'],
    effects: ['Effects', 'sparkle', 'Particles, explosions, lighting, shots'],
    ui: ['UI', 'grid', 'Menus, the HUD, icons, fonts'],
    music: ['Music', 'wave', 'The music'],
    sound: ['Sound', 'wave', 'Sound effects and voices'],
    other: ['Other', 'file', 'Files whose role no asset page or path says'],
  };
  const ROLE_ORDER = Object.keys(ROLE_INFO);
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
      fill(filesPane, blockedFile, h('div', { class: 'empty' }, h('span', { class: 'card-ico' }, ic('alert', 20)), h('b', { text: 'The file list could not be read' }), h('p', { text: S.filesError || 'Reading it again may work.' }), h('button', { class: 'btn btn-sm', type: 'button', on: { click: () => loadFiles() } }, ic('refresh', 14), 'Try again')));
      return;
    }
    const all = S.files;
    const loaded = loadedSet();
    const words = findWords(S.query);
    // what each file is in the game (the server's roles): the default, unless no file has a role of its own
    const roles = all.some((f) => f.role && f.role !== 'other');
    const byRole = roles && S.groupBy !== 'kind';
    const keyOf = (f) => (byRole ? f.role || 'other' : f.kind);
    const chipOf = (f) => (byRole ? keyOf(f) : ['texture', 'audio', 'model'].includes(f.kind) ? f.kind : 'other');
    // a filter of the other grouping shows everything
    const filter = S.filter !== 'all' && all.some((f) => chipOf(f) === S.filter) ? S.filter : 'all';
    const shown = all.filter((f) => (filter === 'all' || chipOf(f) === filter) && (!S.onlyLoaded || loaded.has(f.path)) && (!words.length || findHit(f, words)));
    const count = (k) => all.filter((f) => chipOf(f) === k).length;
    const pick = (k) => {
      S.filter = k;
      renderFiles();
    };
    // one row of chips: what the build holds (All always), the player and the enemies first; a click shows only those
    const chips = byRole
      ? [['all', 'All', all.length, 'Every file'], ...ROLE_ORDER.map((k) => [k, ROLE_INFO[k][0], count(k), ROLE_INFO[k][2]])].filter(([k, , c]) => k === 'all' || c)
      : [['all', 'All', all.length, 'Every file'], ['texture', 'Images', count('texture'), 'Textures and images'], ['audio', 'Audio', count('audio'), 'Sounds and music'], ['model', '3D', count('model'), '3D models'], ['other', 'Other', count('other'), 'Fonts, data, video and the rest']].filter(([k, , c]) => k === 'all' || c);
    const nLoaded = all.filter((f) => loaded.has(f.path)).length;
    // a list of more than a few files can be searched: by name, folder, family, where it came from and what it was made
    // from (the words of its prompt), so "player jump" finds a sprite sheet named torso.png
    const find = all.length >= FIND_FROM || words.length ? h('input', { class: 'field-input', type: 'search', placeholder: 'Find: name, folder or what it shows', value: S.query, 'aria-label': 'Find a file by its name, its folder or what it was made from', 'data-fk': 'fsearch', on: { input: onFind, compositionend: onFind } }) : null;
    const group = roles ? h('div', { class: 'seg fgroupby', role: 'group', 'aria-label': 'Group files by' }, [['role', 'What it is', 'Player, enemies, world, music…: what each file is in the game'], ['kind', 'Type', 'Images, audio, 3D…: the kind of file']].map(([k, label, tip]) => h('button', { class: 'seg-btn', type: 'button', title: tip, 'data-group': k, 'aria-pressed': String((k === 'role') === byRole), on: { click: () => { S.groupBy = k; S.filter = 'all'; store.set('pixelriver-play:files-group', k); renderFiles(); } } }, label))) : null;
    // in a group of What it is: by family (the asset page), files with no family last; otherwise as the build lists them
    const byFamily = (a, b) => (a.family ? 0 : 1) - (b.family ? 0 : 1) || (a.family && b.family ? a.family.title.localeCompare(b.family.title) : 0);
    const groups = (byRole ? ROLE_ORDER : ['texture', 'audio', 'model', 'font', 'data', 'video', 'other']).map((k) => [k, shown.filter((f) => keyOf(f) === k)]).filter(([, l]) => l.length);
    if (byRole) for (const [, l] of groups) l.sort(byFamily);
    const some = nLoaded > 0;
    const loadedChip = some || S.onlyLoaded ? h('button', { class: 'chip', type: 'button', title: 'Only the files the game has loaded so far', 'aria-pressed': String(Boolean(S.onlyLoaded)), 'data-fk': 'fonly-loaded', on: { click: () => { S.onlyLoaded = !S.onlyLoaded; renderFiles(); } } }, h('span', { class: 'ldot' }), 'Loaded', h('span', { class: 'n', text: String(nLoaded) })) : null;
    const narrowed = words.length || S.onlyLoaded || filter !== 'all';
    // a group's heading: in What it is, a click shows only that group (and a second click all of them)
    const heading = (k, l) => {
      const label = `${(byRole ? ROLE_INFO[k] : KIND_INFO[k])[0]} · ${l.length}`;
      if (!byRole) return h('div', { class: 'fgroup' }, h('span', { class: 'eyebrow', text: label }));
      const only = filter === k;
      return h('div', { class: 'fgroup' }, h('button', { class: 'fgroup-btn', type: 'button', 'data-role': k, 'aria-pressed': String(only), title: only ? 'Show every file again' : `Show only ${ROLE_INFO[k][0].toLowerCase()}`, on: { click: () => pick(only ? 'all' : k) } }, ic(ROLE_INFO[k][1], 13), h('span', { class: 'eyebrow', text: label })));
    };
    K.keepFocus(filesPane, () => fill(filesPane,
      h('div', { class: 'fbar' }, find || group ? h('div', { class: 'ftop' }, find, group) : null,
        chips.length > 2 || loadedChip ? h('div', { class: 'chips', role: 'group', 'aria-label': 'Show' }, chips.length > 2 ? chips.map(([k, label, c, tip]) => h('button', { class: 'chip', type: 'button', title: tip, 'data-chip': k, 'aria-pressed': String(filter === k), on: { click: () => pick(k) } }, label, h('span', { class: 'n', text: String(c) }))) : null, loadedChip) : null,
        h('p', { class: 'fnote' }, narrowed ? `${shown.length} of ${all.length} ${plural(all.length, 'file')}${words.length ? ' match' : ''}` : [some ? h('span', { class: 'ldot' }) : null, `${some ? 'The game has loaded these so far' : 'The game has loaded none of these yet'}`], ` · build ${S.filesBuild || '?'}${S.filesTruncated ? ' · not every file is listed' : ''}`)),
      blockedFile,
      S.filesTruncated ? h('p', { class: 'sec-hint', style: 'padding:0 14px', text: 'Search covers this list only. For an unlisted file, give its folder or filename in Agent Chat.' }) : null,
      groups.length ? groups.map(([k, l]) => [heading(k, l), h('div', { class: 'flist' }, l.slice(0, 400).map((f) => fileRow(f, loaded.has(f.path), words))), l.length > 400 ? h('p', { class: 'sec-hint', style: 'padding:0 14px', text: `${l.length - 400} more: narrow them by name.` }) : null])
        : h('div', { class: 'empty' }, all.length ? [h('b', { text: 'No file matches.' }), words.length ? h('p', { text: 'Search looks in file names, folders, families and what each file was made from. Try one word, or fewer.' }) : null] : 'No asset files: everything is code-made.')));
    // a file shown from elsewhere (an object's asset in Edit mode): its row is marked and in view, ready to open
    if (S.found) {
      const row = filesPane.querySelector(`.frow[data-path="${CSS.escape(S.found)}"]`);
      S.found = null;
      if (row) {
        row.classList.add('is-found');
        row.scrollIntoView({ block: 'nearest' });
        row.focus({ preventScroll: true });
      }
    }
  }
  /** A word typed into Find: the list narrows (not while an input method is still composing the word). */
  function onFind(ev) {
    if (ev.isComposing) return;
    S.query = ev.target.value;
    S.found = null;
    K.keepFocus(filesPane, renderFiles);
  }
  const baseName = (p) => p.split('/').pop();
  const folderOf = (p) => p.split('/').slice(0, -1).join('/');
  /** The Find box shows from this many files on: fewer are read at a glance. */
  const FIND_FROM = 7;
  /** A search's words, lower case (every one must be found). */
  const findWords = (q) => String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  /** What a file can be found by, lower case, made once per file of a build: its path, its source, its maker, its prompt, its family and role. */
  const findText = new WeakMap();
  function findFields(f) {
    let t = findText.get(f);
    if (!t) {
      t = { path: f.path.toLowerCase(), source: (f.source || '').toLowerCase(), maker: f.made ? [f.made.provider, f.made.model].filter(Boolean).join(' ').toLowerCase() : '', prompt: f.made && f.made.prompt ? String(f.made.prompt).toLowerCase() : '', family: [f.family ? f.family.title : '', ROLE_INFO[f.role] ? ROLE_INFO[f.role][0] : ''].join(' ').toLowerCase() };
      findText.set(f, t);
    }
    return t;
  }
  const findHit = (f, words) => {
    const t = findFields(f);
    return words.every((w) => t.path.includes(w) || t.source.includes(w) || t.maker.includes(w) || t.prompt.includes(w) || t.family.includes(w));
  };
  /** `text` with every place one of `words` is found wrapped in <mark> (pieces of text and elements: no markup from data). */
  function marked(text, words) {
    const s = String(text);
    if (!words.length) return [s];
    const low = s.toLowerCase();
    const hits = new Array(s.length).fill(false);
    for (const w of words) for (let i = low.indexOf(w); i >= 0; i = low.indexOf(w, i + 1)) hits.fill(true, i, i + w.length);
    const out = [];
    for (let i = 0; i < s.length;) {
      let j = i;
      while (j < s.length && hits[j] === hits[i]) j += 1;
      out.push(hits[i] ? h('mark', { text: s.slice(i, j) }) : s.slice(i, j));
      i = j;
    }
    return out;
  }
  /** The part of a prompt around the first of `words` it holds (about 90 characters), or null when it holds none. */
  function promptPart(prompt, words) {
    const low = prompt.toLowerCase();
    const at = Math.min(...words.map((w) => low.indexOf(w)).filter((i) => i >= 0));
    if (!Number.isFinite(at)) return null;
    const a = Math.max(0, at - 30);
    const b = Math.min(prompt.length, a + 90);
    return `${a ? '…' : ''}${prompt.slice(a, b).trim()}${b < prompt.length ? '…' : ''}`;
  }
  function fileRow(f, isLoaded, words = []) {
    let thumb;
    if (f.kind === 'texture' && !/\.(ktx2|basis|dds)$/i.test(f.path)) thumb = h('span', { class: 'fthumb pic' }, h('img', { src: fileUrl(f), alt: '', loading: 'lazy', decoding: 'async' }));
    else if (isViewable(f)) {
      thumb = h('span', { class: 'fthumb model', 'data-model': f.path });
      fillThumb(thumb, f.path);
      wantThumb(f);
    } else thumb = h('span', { class: 'fthumb' }, ic(KIND_INFO[f.kind] ? KIND_INFO[f.kind][1] : 'file', 18));
    const shownPath = f.source || f.path;
    const folder = folderOf(shownPath);
    // the words found only in what the file was made from: that part of the prompt, so the row says why it is here
    const t = findFields(f);
    const fromPrompt = words.length && t.prompt && words.some((w) => !t.path.includes(w) && !t.source.includes(w) && !t.maker.includes(w) && !t.family.includes(w)) ? promptPart(String(f.made.prompt), words) : null;
    // its family (the wiki's asset page) leads; its folder shows when it has none, or when a word was found there
    const family = f.family ? f.family.title : null;
    const showDir = folder && (!family || words.some((w) => folder.toLowerCase().includes(w)));
    return h('button', { class: 'frow', type: 'button', title: shownPath, 'data-path': f.path, 'aria-label': `${baseName(shownPath)}${folder ? ` in ${folder}` : ''}${isLoaded ? ' (loaded by the game)' : ''}`, on: { click: () => openViewer(f) } }, thumb,
      h('span', { class: 'ftext' },
        h('span', { class: 'fname' }, marked(baseName(shownPath), words)),
        h('span', { class: 'fsub' }, family ? [h('span', { class: 'ffam' }, marked(family, words)), ' · '] : null, showDir ? [h('span', { class: 'fdir' }, marked(folder + '/', words)), ' · '] : null, `${sizeText(f.size)}${f.made ? ' · made with ' + (f.made.provider || 'a service') : ''}`),
        fromPrompt ? h('span', { class: 'fwhy', title: f.made.prompt }, h('b', { text: 'Asked for: ' }), marked(fromPrompt, words)) : null),
      isLoaded ? h('span', { class: 'ldot', title: 'Loaded by the game' }) : null);
  }
  /**
   * Show one file of the build in the Files tab (an object's asset in Edit mode): the list narrowed to its path, its row
   * marked, in view and focused, so Enter opens it. `path` is the file's path in the build, as the game names it.
   */
  function showFile(path) {
    const p = String(path || '').replace(/^\/+/, '');
    if (!p) return;
    S.filter = 'all';
    S.onlyLoaded = false;
    S.query = p;
    S.found = p;
    if (S.tab !== 'files' || insp.classList.contains('min')) revealPanel('files');
    else loadFiles();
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
      const canvas = h('canvas', { class: 'wave', 'aria-label': 'Seek in sound', role: 'slider', tabindex: '0', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0', 'aria-disabled': 'true' });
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
        const position = Math.round((a.currentTime || 0) * 100 / (d || 1));
        canvas.setAttribute('aria-disabled', String(!a.duration || !Number.isFinite(a.duration)));
        canvas.setAttribute('aria-valuenow', String(position));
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
      a.addEventListener('seeked', draw);
      canvas.addEventListener('keydown', (ev) => {
        if (!a.duration || !Number.isFinite(a.duration) || ev.altKey || ev.ctrlKey || ev.metaKey || ev.isComposing) return;
        const step = Math.min(5, a.duration / 20);
        const to = { Home: 0, End: a.duration, ArrowRight: a.currentTime + step, ArrowUp: a.currentTime + step,
          ArrowLeft: a.currentTime - step, ArrowDown: a.currentTime - step }[ev.key];
        if (to === undefined && ev.key !== ' ') return;
        ev.preventDefault();
        ev.stopPropagation();
        if (to === undefined) {
          if (!ev.repeat) playBtn.click();
        } else {
          a.currentTime = Math.max(0, Math.min(to, a.duration));
          draw();
        }
      });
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
  // Notes, Tweaks and Files. Tweaks is there once a game with the playtest kit has loaded (one that shares nothing to
  // tune or edit has a single tab under it, a notice that asks the agent for the editor); its own tabs (Tune, Scene,
  // Live, Panels: editor.tabs()) are a second row under it. S.tab is 'notes', 'files' or the id of one of those. Arrow
  // keys move along both rows.
  let tabBar, topRow, subRow;
  /** The stage's toolbar (Playback, or the Edit tools while editing; then Play and Edit). */
  let toolbar = null;
  /**
   * The toolbar never wraps, and its groups never run into each other: on a narrow window Playback drops its keys,
   * then its words, then the focus pill its words, the pill's room kept whether it shows or not (the tools stay put
   * as the keys go to the window and back to the game); the Edit tools fold World/Local and Grid, then Step, into
   * Snap's popover, then the object menu control drops its word "Menu", then its value, then Snap keeps its icon only.
   * Each step is measured, so a wide system font (a Mac's, Linux's DejaVu Sans) folds sooner.
   */
  const PLAY_FOLDS = ['ptools-compact', 'ptools-compact2', 'ptools-compact3'];
  const TOOL_FOLDS = ['etools-compact', 'etools-compact2', 'etools-compact3', 'etools-compact4', 'etools-compact5'];
  function fitTools() {
    if (!toolbar) return;
    toolbar.classList.remove(...PLAY_FOLDS, ...TOOL_FOLDS);
    const editing = toolbar.classList.contains('editing');
    // a group squeezed below its tools spills them over its neighbour, which the row's own width does not show
    const over = () => [toolbar, ...toolbar.querySelectorAll('.tgroup')].some((g) => g.scrollWidth > g.clientWidth + 1);
    const pill = !editing && focusPill && focusPill.hidden ? focusPill : null;
    if (pill) pill.hidden = false;
    for (const fold of editing ? TOOL_FOLDS : PLAY_FOLDS) if (over()) toolbar.classList.add(fold);
    if (pill) pill.hidden = true;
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
    modes.update('editor', S.unread.size);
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
    const subBtn = (t) => h('button', {
      class: 'stab', type: 'button', role: 'tab', 'data-tab': t.id, 'data-fk': `tab-${t.id}`, 'aria-selected': String(S.tab === t.id), tabindex: S.tab === t.id ? '0' : '-1',
      'aria-label': t.badge ? `${t.label} (${t.badge === '!' ? 'problems' : `${t.badge} not kept`})` : t.label,
      title: t.title || t.label,
      on: { click: () => { if (S.tab !== t.id) setTab(t.id); else if (editor) editor.show(t.id); } },
    }, ic(t.icon, 14), h('span', { class: 'stab-label', text: t.label }), t.badge ? h('span', { class: `sbadge ${t.tone || ''}`.trim(), 'aria-hidden': 'true', text: String(t.badge) }) : null);
    panel.drawTabs(tops, top);
    // one tab under Tweaks: no second row
    const subs = top === 'tweaks' && ed.length > 1;
    subRow.hidden = !subs;
    K.keepFocus(subRow, () => fill(subRow, subs ? ed.map(subBtn) : null));
  }
  /** Arrow keys along the row of tabs under Tweaks (Home and End to its ends); the panel's own row has its own. */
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
    setTab(id);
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
      res = await ask('api/files');
      if (res?.ok) body = await res.json().catch(() => null);
    } catch {
      res = null;
    }
    if (!res) {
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
          // the owner's words and the agent's reply keep their line breaks (a paragraph typed with Enter); any other
          // invisible character still shows as a \u{…} escape
          h('p', { class: 'vb-sent' }, h('b', { text: said() }), last.words ? [' "', vis(last.words, true), '"'] : null),
          last.reply ? h('p', { class: 'vb-reply' }, h('b', { text: 'Your agent: ' }), vis(last.reply, true)) : null,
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
  const pad = { timer: 0, check: null, last: null, open: false, isolated: false, notice: '' };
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
  const canCheck = (p) => p && p.connected !== false && p.mapping === 'standard' && p.buttons.length > 9 && p.axes.length >= 2;
  function padValues(p) {
    const down = (i) => p.buttons[i]?.pressed || p.buttons[i]?.value > 0.5;
    return { a: down(0), b: down(1), start: down(9), stick: Math.abs(p.axes[0]) > 0.6 || Math.abs(p.axes[1]) > 0.6 };
  }
  function interruptPad(reason) {
    const c = pad.check;
    if (!c) return;
    pad.check = null;
    c.release();
    pad.notice = reason;
    padKey = '';
    padTimer();
    if (pad.open && !S.ended) renderPad();
  }
  function disconnectPad(event) {
    if (pad.check && (!event.gamepad || event.gamepad.index === pad.check.index)) interruptPad('Controller disconnected. Start a new check.');
    renderChip();
  }
  function padTick() {
    const c = pad.check;
    if (c) {
      const p = readPads().find((candidate) => candidate.index === c.index);
      if (!canCheck(p) || c.id !== p.id || c.buttons !== p.buttons.length || c.axes !== p.axes.length) {
        interruptPad('Controller changed. Start a new check.');
        return;
      }
      if (document.hidden || !document.hasFocus()) {
        interruptPad('Check stopped when this window lost focus.');
        return;
      }
      if (performance.now() - c.started >= PAD_CHECK_MS) {
        if (c.armed) finishPadCheck(p);
        else interruptPad('Release the controls before starting a new check.');
        return;
      }
      const values = padValues(p);
      if (!c.armed) c.armed = !Object.values(values).some(Boolean);
      else {
        for (const [key, down] of Object.entries(values)) if (down) c.checks[key] = true;
        if (Object.values(c.checks).every(Boolean)) finishPadCheck(p);
      }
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
    interruptPad('Check canceled. No result sent.');
    padPop.hidden = true;
    padTimer();
    renderChip();
    if (back && !padChip.hidden) padChip.focus({ preventScroll: true });
    renderFocus();
  }
  function inputHook(name) {
    try {
      const fn = win()?.[Symbol.for('game-editor.' + name)];
      if (typeof fn === 'function') return fn;
    } catch { /* Another origin. */ }
    return null;
  }
  function reservePad() {
    for (const key of ['pad-diagnostic', 'overlay-pad']) {
      const hook = inputHook(key);
      try {
        if (hook?.(true) === true) {
          pad.isolated = key === 'pad-diagnostic';
          return () => {
            try { hook(false); } catch { /* The game unloaded. */ }
          };
        }
      } catch { /* Older builds may support the overlay only. */ }
    }
    pad.isolated = false;
    return () => {};
  }
  function startPadCheck(index) {
    if (pad.check || S.ended || !pad.open || document.hidden) return;
    const p = readPads().find((candidate) => candidate.index === index);
    if (!canCheck(p)) { renderPad(); return; }
    // Only cooperating input adapters can reserve a controller. Never patch the browser's gamepad API.
    const release = reservePad();
    pad.check = { index, id: p.id, buttons: p.buttons.length, axes: p.axes.length,
      armed: !Object.values(padValues(p)).some(Boolean), release, started: performance.now(),
      checks: { a: false, b: false, start: false, stick: false } };
    pad.last = null;
    pad.notice = '';
    padTimer();
    padKey = '';
    renderPad();
  }
  async function finishPadCheck(p) {
    const c = pad.check;
    pad.check = null;
    c.release();
    padTimer();
    const f = padFacts();
    // Report exactly the final sample from this connection. Never send a device name or other pads.
    const result = { checks: c.checks, pads: [{ index: p.index, mapping: p.mapping, buttons: p.buttons.length, axes: p.axes.length }], focus: f.focus, menu: f.menu, durationMs: Math.round(performance.now() - c.started) };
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
    if (S.ended || pad.last !== last) return;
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
    const available = f.pads.filter(canCheck);
    const left = c ? Math.max(0, Math.ceil((PAD_CHECK_MS - (performance.now() - c.started)) / 1000)) : 0;
    const key = JSON.stringify([f.pads.map((p) => [p.index, p.mapping, p.buttons.length, p.axes.length, pressedOf(p)]), f.focus, f.menu, c?.armed, c?.checks, left, pad.last, pad.notice]);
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
    const outcome = pad.last ? (pad.last.pass ? 'Passed. This window detected all four inputs on one controller.' : `Not passed: ${PAD_STEPS.filter(([k]) => !pad.last.checks[k]).map(([, label]) => label.split(' (')[0]).join(', ')} did not come through.`) : null;
    const sent = pad.last ? (pad.last.sent === 'sent' ? 'Result sent to your agent.' : pad.last.sent ? `Not sent: ${pad.last.sent}` : 'Sending…') : null;
    // a clock until the check has run; a tick only once it passed
    const checkIcon = pad.last && pad.last.pass && !c ? 'check' : 'clock';
    const inside = padPop.contains(document.activeElement);
    K.keepFocus(padPop, () => fill(padPop,
      h('div', { class: 'padpop-head' }, h('h2', { id: 'pad-title', text: 'Controller' }), K.iconBtn('x', 'Close', () => closePad(), 'pad-x')),
      line('gamepad', 'Controllers', padsText, padsTip),
      line('target', 'Pressed now', pressed.join(', ') || 'nothing', 'The buttons held down right now', pressed.length ? 'ok' : ''),
      say(f.focus.game ? 'check' : 'alert', focusText, 'A controller reaches the game only while this window, and the game in it, have the focus', f.focus.game ? 'ok' : 'warn'),
      f.menu && f.menu.selected ? line('rail', 'Menu row', `${f.menu.screen || '?'}: ${f.menu.selected}`, 'The menu row the game reports (state.game.menu)') : say('rail', 'No menu row is selected.', f.menu ? 'The game reports a menu (state.game.menu) with no row selected' : 'The game reports no state.game.menu'),
      h('div', { class: 'padpop-sec' },
        line(checkIcon, c ? 'Controller ' + (c.index + 1) : '20-second check', c ? `${left} s left` : pad.last ? (pad.last.pass ? 'passed' : 'not passed') : 'not run yet', 'Checks what this window detects on a single controller.', pad.last && pad.last.pass && !c ? 'ok' : ''),
        c ? h('ul', { class: 'steps' }, PAD_STEPS.map(([k, label]) => h('li', { class: c.checks[k] ? 'ok' : '' }, ic(c.checks[k] ? 'check' : 'circle', 14), label))) : null,
        c && !c.armed && h('p', { class: 'padout', role: 'status', text: 'Release the buttons and center the stick to begin.' }),
        !c && pad.notice && h('p', { class: 'padout', role: 'status', text: pad.notice }),
        !c && !available.length && h('p', { class: 'padout faint', text: 'Connect a standard controller with a left stick.' }),
        !c && !pad.last && available.length > 0 && h('p', { class: 'padout faint', text: 'Press A, B, Start and move the stick. The result goes to your agent.' }),
        (c ? !pad.isolated : available.length && !inputHook('pad-diagnostic')) ? h('p', { class: 'padout warn', text: 'This game may also respond. Start from a safe screen.' }) : null,
        !c && outcome ? h('p', { class: 'padout', role: 'status' }, outcome) : null,
        !c && sent ? h('p', { class: 'padout faint' }, sent) : null,
        c ? h('button', { class: 'btn btn-sm', type: 'button', 'data-fk': 'pad-cancel', on: { click: () => interruptPad('Check canceled. No result sent.') } }, 'Cancel check')
          : available.map((p) => h('button', { class: 'btn btn-sm', type: 'button', 'data-fk': available.length > 1 ? 'padcheck-' + p.index : 'padcheck',
            on: { click: () => startPadCheck(p.index) } }, ic('gamepad', 14), available.length > 1 ? 'Check controller ' + (p.index + 1) : pad.last ? 'Run the check again' : 'Start the 20-second check')))));
    if (inside && !padPop.contains(document.activeElement)) {
      (padPop.querySelector('.padpop-sec button') || padPop.querySelector('button'))?.focus({ preventScroll: true });
    }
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
    const endBtn = h('button', { class: 'btn btn-ghost', type: 'button', 'aria-label': 'End session', on: { click: () => askEnd() } }, h('span', { class: 'lbl-wide', text: 'End session' }), h('span', { class: 'lbl-narrow', text: 'End' }));
    steerBtn = h('button', { type: 'button', class: 'btn btn-ghost steer-open', 'aria-label': 'Steer your agent', 'aria-haspopup': 'dialog', on: { click: steerAgent } }, ic('send', 15), h('span', { class: 'lbl-wide' }, 'Steer'));
    updateSteering();
    padChip = h('button', { class: 'btn btn-ghost pad-chip', type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-controls': 'padpop', title: 'A controller is connected: what the browser sees of it, and a 20-second check', hidden: true, on: { click: () => (pad.open ? closePad() : openPad()) } }, ic('gamepad', 16), h('span', { class: 'lbl-wide', text: 'Controller' }));
    padPop = h('div', { class: 'padpop', id: 'padpop', role: 'dialog', 'aria-labelledby': 'pad-title', hidden: true });
    // Keep session actions separate from the navigation shared by the project's three modes.
    const markTpl = /** @type {HTMLTemplateElement} */ (document.getElementById('pr-mark'));
    modes = modeBar(K, { mode: 'editor', title: () => S.session.title || D.game || 'Your game', mark: markTpl?.content.cloneNode(true), go: goMode, entries: destinations, activity: () => revealPanel('notes'), settings: () => help.showModal() });
    trail = h('nav', { class: 'session-trail', 'aria-label': 'Selection', hidden: true });
    panelToggle = h('button', { class: 'btn btn-ghost panel-toggle', type: 'button', 'aria-label': 'Properties panel', 'aria-controls': 'play-properties', 'aria-keyshortcuts': 'Control+b Meta+b', on: { click: togglePanel } }, ic('rail', 16), h('span', { class: 'lbl-wide' }, 'Properties'));
    const top = h('div', { class: 'top shell-top' }, modes.root,
      h('div', { class: 'session-head' }, topMid, trail, h('div', { class: 'top-actions' }, padChip, steerBtn, endBtn, reloadBtn, panelToggle)));
    errbar = h('div', { class: 'errbar', role: 'alert', hidden: true });
    // the viewport presets as icons, named by their tooltips
    const SIZE_ICON = { Fit: 'fit', Desktop: 'desktop', Portrait: 'phone', Landscape: 'phonel' };
    sizeSeg = h('div', { class: 'seg tsizes', role: 'group', 'aria-label': 'Window size' }, D.sizes.map((s) => h('button', { class: 'seg-btn', type: 'button', 'data-size': s.id, 'aria-pressed': String(s.id === S.size), 'aria-label': s.w ? `${s.label} ${s.w}×${s.h}` : 'Fit: fill the stage', title: s.w ? `${s.label} · ${s.w}×${s.h}` : 'Fit: fill the stage', on: { click: () => setSize(s.id) } }, ic(SIZE_ICON[s.short] || 'desktop', 16))));
    const togglePlayback = () => {
      const resuming = S.paused;
      if (setPaused(!resuming) || !resuming) focusGame();
    };
    const pauseTool = h('button', { class: 'tbtn tpause', type: 'button', on: { click: togglePlayback } });
    const pauseFs = h('button', { class: 'tbtn', type: 'button', on: { click: togglePlayback } });
    pauseBtns = [pauseTool, pauseFs];
    // Mute: beside Pause, in the tools row and in full screen's bar
    const muteTool = h('button', { class: 'tbtn tmute', type: 'button', 'data-fk': 'mute', on: { click: () => setMuted(!S.muted) } });
    const muteFs = h('button', { class: 'tbtn', type: 'button', 'data-fk': 'mute-fs', on: { click: () => setMuted(!S.muted) } });
    muteBtns = [muteTool, muteFs];
    // Note: the panel's own button, at its foot (F2 anywhere)
    noteBtn = P.noteButton({ key: KEYS.snap, keyLabel: KEY_LABEL.snap, title: `Snap the frame and write a note (${KEY_LABEL.snap})`, onClick: contextualNote });
    // a press leaves the focus where it is: a game that pauses itself when it loses the focus is snapped still playing
    noteBtn.addEventListener('mousedown', (ev) => ev.preventDefault());
    // Play tells its frame so: the game's own tweak menu (F10) stays closed while the window shows its knobs
    frameEl = h('iframe', { title: 'Your game', allow: 'fullscreen; gamepad; autoplay', 'data-pr-play': '1' });
    frameEl.addEventListener('load', onGameLoad);
    gbox = h('div', { class: 'gbox fit' }, frameEl);
    editor = editorApp(K, {
      gizmo, kitApi, win, gbox, frameEl, toast: { show: (o) => toast.show(o) }, post, token: TOKEN, setPaused, paused: () => S.paused, focusGame, store,
      // the side panel's layout (pins, hidden items, order, folds) is kept per game, in this browser
      game: S.session.title || 'game',
      panelFiles: async () => {
        const res = await ask('api/panels');
        if (!res) throw new Error('PixelRiver could not be reached.');
        const body = res.ok ? await res.json() : null;
        if (!body || !Array.isArray(body.panels)) throw new Error(res.ok ? 'PixelRiver sent something that is not a panel list.' : `PixelRiver answered HTTP ${res.status}.`);
        return body.panels;
      },
      files: buildFileList, fileUrl,
      // an object's (or a setting's) asset, shown in Files: the file it uses, to open and note
      showFile,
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
        camera?.editing(on);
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
      addNote: (note) => {
        editReceived = performance.now();
        // A poll can already have delivered a newer answer to this note.
        if (S.notes.some((x) => x.n === note.n)) return;
        S.notes = S.notes.concat([note]).sort((a, b) => a.n - b.n);
        S.fresh.add(note.n);
        renderNotes();
        renderTabs();
      },
      // the object menu: its geometry, the setting (the owner's choice and the project's default), where the panel is,
      // and the note about an object
      menuGeo,
      workshop: {
        linked: (id) => Boolean(linked(id)),
        comparison: (id) => linked(id)?.comparison,
        open: (id) => openObject(linked(id), id),
        selected: selectionTrail,
      },
      prefs: () => S.prefs.objectMenu,
      setPref: (value) => { setMenuPref(value); },
      // the side panel shows beside a wide window, and under a narrow one while its sheet is unfolded; never in full screen
      panelHidden: () => app.classList.contains('inspector-off'),
      editorPad: () => {
        const padNow = readPads().find((p) => p?.mapping === 'standard');
        return padNow && !snap.open && !pad.check && !pad.open && !anyOpen() && !gbox.classList.contains('ecam-away') ? padNow : null;
      },
      panelShowing: () => !S.fs && !app.classList.contains('inspector-off') && (!K.isNarrow() || !insp.classList.contains('min')),
      fullscreen: () => S.fs,
      unfoldPanel: () => setPanel(true),
      noteAbout,
      noteKey: KEY_LABEL.snap,
    });
    // two groups, each named for a screen reader only: Playback (the size, pause, restart, full screen) and Editing
    // (Play | Edit, shown when the game has things to edit); between them, the pill that says where the keys go
    const group = (label, cls, ...kids) => h('div', { class: `tgroup ${cls}`, role: 'group', 'aria-labelledby': `${cls}-label` }, h('span', { class: 'tgroup-label sr', id: `${cls}-label`, text: label }), h('div', { class: 'tgroup-row' }, kids));
    focusPill = h('button', { class: 'tfocus', type: 'button', hidden: true, 'aria-label': 'Focus game', title: 'Return keyboard control to the game', on: { click: focusGame } }, ic('pointer', 13), h('span', { class: 'lbl', text: 'Focus game' }));
    // while editing, the Edit tools take Playback's place (nothing of them sits on the game)
    camera = cameraTools(K, { kitApi, gbox, frameEl, editor, toast: (text) => toast.show({ text }) });
    const tools = h('div', { class: 'tools shell-tools' },
      group('Playback', 'tg-playback', sizeSeg, h('span', { class: 'tsep' }), pauseTool, muteTool, tbtn('refresh', 'Restart the game', () => restart(), {}, { word: 'Restart' }), tbtn('single', `Full screen (${KEY_LABEL.fs})`, toggleFs, { class: 'tbtn tfs' }, { word: 'Full screen', key: KEY_LABEL.fs })),
      group('Edit tools', 'tg-edit', editor.editTools, camera.button),
      h('span', { class: 'grow' }),
      focusPill,
      group('Editing', 'tg-mode', editor.editBtn));
    toolbar = tools;
    // fitted again when the row's width changes, and when a group's tools change (Pause turns Resume, Play | Edit comes)
    const refit = new ResizeObserver(() => fitTools());
    for (const el of [tools, ...tools.querySelectorAll('.tgroup-row')]) refit.observe(el);
    sizeTag = h('div', { class: 'size-tag' });
    stageNote = h('div', { class: 'stage-note' });
    fsbar = h('div', { class: 'fsbar' }, pauseFs, muteFs, tbtn('refresh', 'Restart the game', () => restart()), h('span', { class: 'tsep' }), h('button', { class: 'btn btn-primary btn-sm', type: 'button', title: `Snap the frame and write a note (${KEY_LABEL.snap})`, on: { click: () => startSnap() } }, ic('image', 15), 'Note', K.kbd(KEY_LABEL.snap)), h('span', { class: 'tsep' }), tbtn('x', `Leave full screen (Esc or ${KEY_LABEL.fs})`, toggleFs));
    stage = h('div', { class: 'stage shell-stage' }, gbox, sizeTag, stageNote, fsbar, toasts);
    // the tools, the bar of a build that failed (across the top of the stage), the stage
    const stageWrap = h('section', { class: 'stage-wrap' }, tools, errbar, stage);
    // the side panel, on the notes panel's shell: its three tabs (the tab shown already: back from "What changed", if
    // it is open), the tabs under Tweaks, the panes, and Note at its foot
    panel = P.shell({ name: 'play', label: 'Notes, tweaks and files', tabsLabel: 'Side panel', onTab: (id) => { if (topOf(S.tab) !== id) showTop(id); else if (id === 'tweaks' && editor) editor.show(S.tab); } });
    topRow = panel.row;
    subRow = h('div', { class: 'stabs', role: 'tablist', 'aria-label': 'Tweaks', hidden: true });
    subRow.addEventListener('keydown', onRowKey);
    tabBar = panel.bar;
    tabBar.append(subRow);
    // the Notes tab: the checkpoint's question, then the notes
    vbox = h('section', { class: 'vbox', 'aria-label': 'Your agent asks', hidden: true });
    notesList = h('div');
    notesPane = panel.pane(['notes']);
    notesPane.append(vbox, notesList);
    filesPane = panel.pane(['files']);
    filesPane.hidden = true;
    editorPane = panel.pane(['tweaks']);
    editorPane.hidden = true;
    editorPane.append(editor.pane);
    foot = panel.foot;
    foot.append(noteBtn);
    foldBtn = h('button', { class: 'insp-toggle', type: 'button', 'aria-expanded': 'true', on: { click: () => { const min = insp.classList.toggle('min'); foldBtn.setAttribute('aria-expanded', String(!min)); } } }, ic('rail', 15), 'Notes, tweaks and files', ic('chev', 14, 'chev'));
    insp = panel.el;
    insp.classList.add('shell-panel');
    insp.prepend(foldBtn);
    insp.id = 'play-properties';
    setPanel(store.get(panelKey) !== true);
    renderTabs(true);

    viewer = h('dialog', { class: 'sheet sheet-md viewer', 'aria-labelledby': 'viewer-title' });
    // The native close event arrives after “Note on this file” has already focused the first point.
    viewer.addEventListener('close', () => { stopAudio(); stopModel(); if (!snap.open) focusGame(); });
    endSheet = h('dialog', { class: 'sheet sheet-sm', 'aria-labelledby': 'end-title' });
    reloadSheet = h('dialog', { class: 'sheet sheet-sm', 'aria-labelledby': 'reload-title' });
    endSheet.setAttribute('aria-describedby', 'end-detail');
    endSheet.addEventListener('cancel', (ev) => { if (ending) ev.preventDefault(); });
    endSheet.addEventListener('click', (ev) => { if (ending && ev.target === endSheet) ev.stopImmediatePropagation(); }, true);
    endSheet.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.repeat) ev.preventDefault(); });
    help = h('dialog', { class: 'sheet sheet-sm', 'aria-labelledby': 'help-title' });
    // the key list, in groups
    const keyRow = ([keys, text]) => [h('dt', null, keys.map((k) => (k === '/' ? h('span', { class: 'ksep', text: k }) : k === '–' ? h('span', { text: k }) : h('span', { class: 'kbd', text: k })))), h('dd', { text })];
    /** @type {Array<[string, Array<[string[], string]>]>} */
    const KEY_GROUPS = [
      ['Anywhere', [[[MOD, 'K'], 'Search the game'], [[KEY_LABEL.pause], 'Pause or resume the game (playtest kit)'], [[KEY_LABEL.fs], 'Full screen on or off'], [['F8'], 'Play or Edit (when the game has things to edit)'], [['Esc'], 'Leave full screen, or close the note']]],
      ['Tweaks', [[['Esc'], 'Focus the running game from a slider, a finished number or a Tweaks tab']]],
      ['Notes', [[[KEY_LABEL.snap], 'Snap the frame and write a note'], [[MOD, 'Z'], 'Undo a mark'], [[MOD, '↵'], 'Send the note'], [['↵'], 'Send your answer to your agent']]],
      ['Edit mode', [[['Q', '/', 'W', '/', 'E', '/', 'R', '/', 'T'], 'Select, move, rotate, scale, box tool'], [['Space'], 'Next of move, rotate, scale'], [['G'], 'Show the grid'], [['`'], 'World or local axes'], [['.'], 'Run one frame'], [['Shift'], 'While dragging: flip snapping'], [['Tab'], 'The next object (Shift: the one before)'], [['↵'], "The selected object's menu"], [[KEY_LABEL.snap], 'With an object selected: a note about it'], [['←', '→', '↑', '↓'], 'Nudge the selection (Shift: ×10)'], [['Del'], 'Delete the selection'], [[MOD, 'D'], 'Duplicate the selection'], [[MOD, 'Z'], 'Undo an edit'], [[MOD, 'Shift', 'Z'], 'Redo an edit']]],
    ];
    fill(help, K.sheetHead({ id: 'help-title', title: 'Keyboard shortcuts', close: () => help.close(), fk: 'help-x' }),
      h('div', { class: 'sheet-body' }, KEY_GROUPS.map(([title, rows]) => [h('h3', { class: 'eyebrow keys-head', text: title }), h('dl', { class: 'keys' }, rows.map(keyRow))])));
    K.modals([viewer, deleteSheet, discardSheet, endSheet, reloadSheet, help]);

    fill(app, top, stageWrap, insp, padPop, snapEl, viewer, deleteSheet, discardSheet, endSheet, reloadSheet, help);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('keyup', finishKey, true);
    document.addEventListener('focusin', renderFocus);
    for (const type of ['input', 'change', 'keyup']) document.addEventListener(type, (ev) => {
      if (ev.target instanceof HTMLInputElement && ev.target.matches('.etune input[type=number]')) renderFocus();
    });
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
    renderSound();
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
    tabs.onmessage = ({ data }) => {
      if (data.ended === S.session.id && !S.ended && !endWaiting) {
        S.notes = data.notes;
        endedHere('done');
      } else if (data.kept && data.kept === D.page) sendKept();
      else if (data.sent) {
        for (const id of data.sent) if (keptHere.delete(id)) handedOver += 1;
        retell();
      }
    };
    sendKept();
    document.addEventListener('visibilitychange', () => !document.hidden && poll());
    // twice a second: the game's own pause, where the keys go, whether a controller is there
    setInterval(() => {
      syncClock(false);
      syncSound();
      if (document.hidden || S.ended) return;
      watchPlay();
      renderFocus();
      renderChip();
    }, 500);
    window.addEventListener('focus', () => { syncClock(true); renderFocus(); });
    window.addEventListener('blur', () => setTimeout(renderFocus, 0));
    window.addEventListener('gamepadconnected', renderChip);
    window.addEventListener('gamepaddisconnected', disconnectPad);
    document.addEventListener('visibilitychange', () => { if (document.hidden) interruptPad('Check stopped while this tab was hidden.'); });
    window.addEventListener('pagehide', () => interruptPad('Check stopped when the page closed.'));
    document.addEventListener('visibilitychange', () => !document.hidden && syncClock(true));
    // for checks and tests: run either capture without opening the editor
    window.__pixelriverPlay = Object.freeze({ capture: () => captureGamePage(win(), { maxSide: 2048 }), canvas: () => captureFrame(), kit: () => S.kit, editor: () => editor.state(), tab: () => S.tab, sound: () => ({ muted: S.muted, linked: S.soundLinked }) });
  }
  K.mount(boot);
};
