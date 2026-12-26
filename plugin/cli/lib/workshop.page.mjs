// Workshop shares the Studio server and its indexed media. Routes select the asset timeline,
// the run log, a single asset on the bench or an agent request. Old bookmarks are resolved by parse().
export const workshopView = function workshopView(K, parts, host) {
  'use strict';
  const { h, fill, ic } = K;
  const L = parts.logic();
  const root = host.root;
  /** What the Workshop shows and holds: the place, its params, each route's newest answer. */
  const S = { open: false, place: 'library', params: {}, answers: {}, timer: 0, idle: 0, count: 0, clock: { server: Date.now(), local: performance.now() }, focusBack: null, dockFor: null, drawn: 0, fails: 0 };
  const now = () => S.clock.server + (performance.now() - S.clock.local);
  const off = () => Boolean(host.off());

  // -------------------------------------------------------------------------------------------- the shared helpers
  const sayEl = h('div', { class: 'sr', role: 'status', 'aria-live': 'polite' });
  const toastBox = h('div', { class: 'toasts' });
  const toast = K.toaster(toastBox);
  const announce = K.announcer(sayEl);
  /** Ask a route of the Workshop's, with the version of its answer the page has; the answer kept (or the one kept, when the same). */
  async function ask(name, query) {
    const key = name + '?' + new URLSearchParams(query).toString();
    // URL encoding can take nine bytes per character. Leave room for the path and the browser's headers.
    if (name === 'workshop-cost' && key.length > 8192) {
      const out = await send({ ...query, action: 'workshop-cost' });
      return out.ok ? out.quote : null;
    }
    const answers = S.answers;
    const had = answers[key];
    // a review's answer carries its version inside it
    const v = had ? had.version || (had.review && had.review.version) || '' : '';
    const q = new URLSearchParams({ ...query, v });
    let res = null;
    let body = null;
    try {
      res = await fetch('api/' + name + '?' + q.toString(), { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' } });
      body = res.ok ? await res.json() : null;
    } catch {
      body = null;
    }
    // A delayed read cannot repopulate a cache invalidated by a newer write.
    if (answers !== S.answers) return null;
    if (!body) {
      S.fails += 1;
      // A failed price check is not evidence that a previous quote still applies.
      return name === 'workshop-cost' ? null : had || null;
    }
    S.fails = 0;
    if (typeof body.now === 'string') S.clock = { server: Date.parse(body.now) || S.clock.server, local: performance.now() };
    if (body.same) return had || null;
    S.answers[key] = body;
    if (name === 'workshop' && body.library) host.onLibrary?.(body);
    return body;
  }
  /** Send a request or its take-back: Home's form, checked as every send of the page is. */
  async function send(fields) {
    if (off()) return { ok: false, error: 'Home has stopped. Request a new Home link in Agent Chat.' };
    try {
      const res = await fetch(window.location.pathname, { method: 'POST', body: new URLSearchParams({ token: host.token, ...fields }), credentials: 'same-origin', headers: { accept: 'application/json' } });
      if ((res.headers.get('content-type') || '').includes('application/json')) {
        const out = await res.json();
        if (out && out.ok && fields.action !== 'workshop-cost' && fields.action !== 'workshop-bring') {
          // what was sent shows with the next answers
          S.answers = {};
          pollSoon();
        }
        return out && typeof out.ok === 'boolean' ? out : { ok: false, error: 'Home could not save that. Tell your agent.' };
      }
      return { ok: false, error: res.status === 409 ? 'Home is saving another send: try again.' : res.status === 410 ? 'Home has stopped. Request a new Home link in Agent Chat.' : 'Home could not save that. Tell your agent.' };
    } catch {
      return { ok: false, error: 'Home could not be reached. Tell your agent.' };
    }
  }
  /** `o`: the toast's glyph (a tick by default), and the long form a screen reader hears and its tip holds. */
  function say(text, asToast, o = {}) {
    announce(o.long || text);
    if (!asToast) return;
    const el = toast.show({ text, icon: o.icon || 'check', timeout: 3000 });
    if (o.long) el.title = o.long;
  }
  /**
   * A picture in a box: pixelated when its pixels are shown at least as large as they are, smooth when it is shrunk a lot.
   * `mesh`: the picture stands for a 3D model (its run's shot), drawn smooth; with none yet, the mesh mark. `frame`: a
   * sheet's first frame's size, the one pose shown.
   */
  function pic(src, size, opts = {}) {
    const w = opts.w || size;
    const hh = opts.h || size;
    const m = opts.m;
    const big = opts.mesh || (m && m.w && m.h ? Math.max(m.w, m.h) > Math.max(w, hh) * 1.5 : false);
    const box = h('span', { class: 'ws-pic' + (big ? ' is-smooth' : '') + (src ? '' : opts.mesh ? ' is-mesh' : ' is-none'), style: 'width:' + w + 'px;height:' + hh + 'px' });
    // `crop`: the middle of the picture, that many times larger (a result on a piece of its ground)
    const f = opts.frame && opts.frame.w > 0 && opts.frame.h > 0 ? opts.frame : null;
    if (src && f) {
      // `frame`: a sheet's first frame (its left top), fitted to the box, once the sheet's own size is known
      const img = h('img', { src, alt: opts.alt || '', loading: 'lazy', decoding: 'async', draggable: 'false', style: 'position:absolute;max-width:none;visibility:hidden' });
      img.addEventListener('load', () => {
        const k = Math.min(w / f.w, hh / f.h);
        img.style.cssText = 'position:absolute;max-width:none;object-fit:fill;left:' + ((w - f.w * k) / 2).toFixed(1) + 'px;top:' + ((hh - f.h * k) / 2).toFixed(1) + 'px;width:' + (img.naturalWidth * k).toFixed(1) + 'px;height:' + (img.naturalHeight * k).toFixed(1) + 'px';
        box.classList.toggle('is-smooth', Math.max(f.w, f.h) > Math.max(w, hh) * 1.5);
      }, { once: true });
      box.append(img);
    } else if (src) box.append(h('img', { src, alt: opts.alt || '', loading: 'lazy', decoding: 'async', draggable: 'false', style: opts.crop ? 'position:absolute;left:50%;top:50%;width:' + (opts.crop * 100).toFixed(1) + '%;height:' + (opts.crop * 100).toFixed(1) + '%;max-width:none;transform:translate(-50%,-50%)' : null }));
    else if (opts.mesh) box.append(h('span', { role: 'img', 'aria-label': 'A 3D model: no picture of it yet', title: 'A 3D model: no picture of it yet' }, ic('cube', Math.round(Math.min(w, hh) * 0.46))));
    else box.append(ic('image-off', Math.round(Math.min(w, hh) * 0.4)));
    return box;
  }
  /** The glyph each mark carries. */
  const MARK_ICON = { 'you-ok': 'check', 'agent-ok': 'check', pin: 'pin', aside: null, cancel: 'x', done: 'stop', you: 'flag', agent: 'agent', live: 'clock', unclear: 'alert', stuck: 'alert', picked: 'check', 'picked-agent': 'check' };
  function mark(kind, long) {
    const icon = MARK_ICON[kind];
    return h('span', { class: 'ws-mark m-' + kind, title: long || null, 'aria-label': long || null, role: long ? 'img' : null }, icon ? ic(icon, 12) : null);
  }
  function who(by, size = 12) {
    const w = by && L.WHO[by];
    return w ? h('span', { class: 'ws-who', title: w.long, 'aria-label': w.long, role: 'img' }, ic(w.icon, size)) : null;
  }
  const askMark = () => h('span', { class: 'ws-ask', 'aria-hidden': 'true' }, ic('agent', 12));
  /** The mark of what can spend (beside its three words). */
  const paidMark = () => h('span', { class: 'ws-paid', 'aria-hidden': 'true' }, ic('bolt', 10));
  /** A file that is no picture: a tile with its glyph and its name in one word (a sound: its wave). */
  function fileTile(name, size, kind) {
    const words = kind === 'audio' ? 'sound' : name;
    return h('span', { class: 'ws-filetile', style: 'width:' + size + 'px;height:' + size + 'px', title: words, role: 'img', 'aria-label': words }, ic(L.kindGlyph(kind), Math.round(size * (size >= 48 ? 0.36 : 0.5))), size >= 48 ? h('span', { text: String(words).split(/[\s._-]/)[0] }) : null);
  }
  /** What stands for a file in a small box: its picture, a model's shot or mark, or the tile of a file that is neither. */
  const face = (kind, src, size, opts = {}) => (src || kind === 'image' || kind === 'mesh' ? pic(src, size, { ...opts, mesh: kind === 'mesh' }) : fileTile('file', size, kind));
  function askBtn(label, long, run, opts = {}) {
    return h('button', { class: 'btn ws-btn-ask' + (opts.sm ? ' btn-sm' : ''), type: 'button', title: long, 'aria-label': long, disabled: Boolean(opts.disabled) || off(), 'data-fk': opts.fk || null, on: { click: run } }, askMark(), label);
  }
  /** Resolve the title of a recorded recipe from an asset or its run. */
  function recipeTitle(id) {
    if (!id) return '';
    for (const a of Object.values(S.answers)) {
      const things = a && a.library ? a.library.things : a && a.thing ? [a.thing] : [];
      for (const t of things) if (t.recipe && t.recipe.id === id) return t.recipe.title;
    }
    return L.cap(id);
  }
  /** A run as the pages name it ("Run 6") and a step of it by its stage's name ("Clean"), from what the page has read. */
  function runPlace(run, step) {
    let tag = '';
    let stage = '';
    for (const a of Object.values(S.answers)) {
      const lanes = a && a.thing ? a.thing.lanes : [];
      const lane = run ? lanes.find((l) => l.run === run) : null;
      if (lane) {
        tag = L.runTag(lane.n);
        const cell = step ? lane.cells.find((c) => c && c.steps.indexOf(step) >= 0) : null;
        if (cell) stage = L.stageName(cell.stage, a.thing.stageTitles);
      }
      const card = !tag && run && a && a.library ? a.library.things.find((x) => x.runs.indexOf(run) >= 0) : null;
      if (card) tag = L.runTag(card.runs.indexOf(run) + 1);
    }
    return { tag, stage: stage || (step ? L.cap(step.replace(/-/g, ' ')) : '') };
  }
  // -------------------------------------------------------------------------------------------- one tab stop a row
  // A river's lane and a Library card or pile is one tab stop (`data-rove`): its items (controls, and the marks and
  // words that hold a long form) are reached by the arrow keys, Left and Right within it, Up and Down to the row before
  // or after it in its scope (`data-rove-scope`), Home and End to its ends.
  const ROVE_ITEM = 'a[href],button:not([disabled]),[role="button"],[title],[data-tip]';
  function roveItems(g) {
    const all = [...(g.matches(ROVE_ITEM) ? [g] : []), ...g.querySelectorAll(ROVE_ITEM)];
    return all.filter((x) => x instanceof HTMLElement && x.getClientRects().length > 0 && !x.closest('svg') && x.getAttribute('aria-hidden') !== 'true');
  }
  /** Each row's items out of the tab order but one: the one that had the focus last, else its first. */
  function rove(container) {
    for (const g of container.querySelectorAll('[data-rove]')) {
      const items = roveItems(g);
      const on = items.find((x) => x.hasAttribute('data-rove-on')) || items[0];
      for (const x of items) x.tabIndex = x === on ? 0 : -1;
    }
  }
  /** Make an item its row's tab stop. */
  function roveTo(item) {
    const g = item.closest('[data-rove]');
    if (!g) return;
    for (const x of roveItems(g)) {
      x.tabIndex = x === item ? 0 : -1;
      if (x === item) x.setAttribute('data-rove-on', '');
      else x.removeAttribute('data-rove-on');
    }
  }
  document.addEventListener('focusin', (ev) => {
    const t = ev.target instanceof HTMLElement ? ev.target : null;
    if (t && t.closest('[data-rove]') && roveItems(t.closest('[data-rove]')).indexOf(t) >= 0) roveTo(t);
  });
  document.addEventListener('keydown', (ev) => {
    const t = ev.target instanceof HTMLElement ? ev.target : null;
    const g = t ? t.closest('[data-rove]') : null;
    if (!t || !g || ev.altKey || ev.ctrlKey || ev.metaKey || t.matches('input,select,textarea')) return;
    const items = roveItems(g);
    const i = items.indexOf(t);
    if (i < 0) return;
    let to = null;
    if (ev.key === 'ArrowRight') to = items[Math.min(items.length - 1, i + 1)];
    else if (ev.key === 'ArrowLeft') to = items[Math.max(0, i - 1)];
    else if (ev.key === 'Home') to = items[0];
    else if (ev.key === 'End') to = items[items.length - 1];
    else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      const scope = g.closest('[data-rove-scope]') || root;
      const groups = [...scope.querySelectorAll('[data-rove]')].filter((x) => x.closest('[data-rove-scope]') === scope && roveItems(x).length);
      const next = groups[groups.indexOf(g) + (ev.key === 'ArrowDown' ? 1 : -1)];
      if (next) {
        // the item of that row nearest the same place across
        const x0 = t.getBoundingClientRect().left + t.getBoundingClientRect().width / 2;
        to = roveItems(next).reduce((best, x) => {
          const r = x.getBoundingClientRect();
          const d = Math.abs(r.left + r.width / 2 - x0);
          return !best || d < best.d ? { x, d } : best;
        }, null).x;
      }
    } else return;
    ev.preventDefault();
    if (to && to !== t) {
      roveTo(to);
      to.focus();
    }
  });
  /** The context every module shares. */
  const X = {
    K, L, now, go: (to) => host.go(to), ask, send, say, pic, mark, who, askMark, askBtn, off, offWords: () => host.off() || '', paidMark, fileTile, face, recipeTitle, rove, runPlace,
    sheet: (a) => dock.sheet(a),
    aside: (a) => dock.aside(a),
    heard: () => heard,
    fresh: () => {
      S.answers = {};
      pollSoon();
    },
    modelAt: host.modelAt || null, soundAt: host.soundAt || null,
    look: (items, first) => look.open(items, first),
    clipRect: parts.clip.clipFrameRect,
    playClip: (clip, src, draw, hold) => parts.clip.clipPlayer(K, parts.clip, clip, src, draw, hold),
  };
  const dock = parts.dock(X);
  // the runs list: every run of every thing (its own logic, tested in Node)
  const runsLogic = parts.runsLogic(L);
  const runs = parts.runs(X, runsLogic);
  // look closer: what a run made, over the page (./workshop-look.page.mjs)
  const look = parts.look(X, parts.artViewer, parts.colourKit);
  const bench = parts.bench(X, { artViewer: parts.artViewer, colourKit: parts.colourKit, logic: parts.benchLogic(L), panel: (C) => parts.benchPanel(C, parts.notesPanel, dock.stepTools), note: host.note || null, host: { title: () => host.title(), mark: () => host.mark('-bn') } });
  const create = parts.benchCreate(X, {
    artGuide: host.artGuide,
    choices: dock.choices,
    logic: parts.createLogic(L), bench: parts.benchLogic(L), notes: parts.notesPanel, artViewer: parts.artViewer, colourKit: parts.colourKit, host: { title: () => host.title(), mark: () => host.mark('-bc') },
    field: (f, pre, id) => dock.field(f, pre, id),
    shelf: () => ask('workshop-shelf', {}),
    entry: (recipe, preset) => ask('workshop-entry', { recipe, preset: preset || '' }),
    fits: (q) => ask('workshop-fits', q),
    library: () => ask('workshop', {}),
    thing: (id) => ask('workshop-thing', { id }),
    bring: (file) => send({ action: 'workshop-bring', file }),
    cost: (q) => ask('workshop-cost', q),
  });
  X.create = (seed) => {
    create.seed(seed);
    host.go('/workshop/bench/new' + (seed.recipe ? '/' + encodeURIComponent(seed.recipe) : ''));
    return true;
  };

  // -------------------------------------------------------------------------------------------- the frame
  const el = {
    nav: h('nav', { class: 'ws-nav', 'aria-label': 'Workshop' }),
    offNote: h('p', { class: 'ws-off', role: 'status', hidden: true }),
    page: h('main', { class: 'ws-page', id: 'ws-page', 'data-rove-scope': '' }),
    dock: h('div', { class: 'ws-dockbox' }),
    bench: h('div', { class: 'bn-box' }),
    create: h('div', { class: 'bn-box' }),
  };
  /** Who approves the art (drawRule): the rule, a request to change it, the button that asks for one. */
  const ruleEl = h('div', { class: 'ws-rule', role: 'group', 'aria-label': 'Who approves the art', 'data-tip-at': 'below', hidden: true });
  const newEl = h('a', { class: 'btn btn-sm btn-primary ws-newrun', href: '#/workshop/bench/new', 'data-fk': 'ws-new', title: 'Request an asset from your agent', 'data-tip-at': 'below' }, ic('plus', 14), 'Agent Chat');
  const bar = h('header', { class: 'ws-bar' }, h('div', { class: 'ws-bar-in' }, el.nav, ruleEl, newEl));
  function drawBar() {
    const n = S.count;
    const lib = S.place === 'library' || Boolean(el.page.querySelector('.ws-files') && S.place === 'bench');
    fill(el.nav,
      h('a', { href: '#/workshop', class: lib ? 'is-on' : '', 'aria-current': lib ? 'page' : null, 'aria-label': 'Workshop' + (n ? ', ' + n + ' waiting for you' : '') }, 'Assets', n ? h('span', { class: 'ws-n', 'aria-hidden': 'true', text: String(n) }) : null),
      h('a', { href: '#/workshop/objects', 'data-fk': 'objects' }, 'Objects'),
      h('a', { href: '#/workshop/runs', class: S.place === 'runs' ? 'is-on' : '', 'aria-current': S.place === 'runs' ? 'page' : null, 'data-fk': 'switch-runs' }, 'Runs'));
    el.offNote.hidden = !off();
    el.offNote.textContent = host.off();
  }

  // -------------------------------------------------------------------------------------------- who approves the art
  // The top bar names the game's rule (a mark and at most three words, or the owner's own words; the long form in its
  // title). Change opens the sheet: what each answer does to the art, the rule in force chosen, the requests to change
  // it. Send asks the agent, as a request of the same hand-over as the run requests: the page never changes project.json.
  let ruleDrawn = '';
  /** The rule as the place's answer has it now, and whether a session of the agent listens: the sheet reads it. */
  let ruleNow = null;
  /** The open sheet's redraw of its requests and its Send (null while it is closed). */
  let ruleSheetSync = null;
  // Shared across Cancel, Escape and reopening. Only a fresh read may clear a successful send.
  let rulePending = '';
  /** The states of a rule request the agent has not answered for good: one at a time, so Send waits. */
  const ruleOpen = (q) => q.state === 'sent' || q.state === 'seen' || q.state === 'asked';
  /** The rule and whether a session listens, as the bar read them last (the request sheet says both). */
  let heard = { rule: null, listening: null };
  /** The rule and its newest request, from the place's answer (a thing's or the shelf's, else the Library's). */
  function drawRule(got) {
    const a = [got.thing, got.lib].find((x) => x && x.approval);
    const listening = Boolean(a && a.listening);
    if (a) heard = { rule: a.approval.rule, listening };
    if (a && rulePending === 'refresh') rulePending = '';
    const key = JSON.stringify([a ? a.approval : null, listening, off(), rulePending]);
    if (key === ruleDrawn) return;
    ruleDrawn = key;
    ruleNow = a ? { approval: a.approval, listening } : null;
    if (ruleSheetSync) ruleSheetSync();
    const w = a ? L.ruleWords(a.approval.rule) : null;
    ruleEl.hidden = !w;
    if (!w) return fill(ruleEl);
    const q = a.approval.request;
    let req = null;
    if (q) {
      // the request while it waits for the agent (or was lately declined): its pill, the sheet with it by a press
      const pill = L.requestPill(q.state, listening);
      const long = L.KIND_WORDS.approval + ': ' + (q.name || '') + ' · ' + pill.long;
      const tone = q.state === 'asked' ? 'warn' : q.state === 'declined' ? 'rej' : 'info';
      req = h('button', { class: 'ws-rule-req t-' + tone, type: 'button', title: long, 'aria-label': long, 'data-fk': 'approval-request', 'data-state': q.state, on: { click: () => approvalSheet(true) } }, ic(pill.icon, 12), h('span', { class: 'ws-rule-words', text: pill.words }));
    }
    // a redraw keeps the focus in the group
    const focused = ruleEl.contains(document.activeElement) && document.activeElement.getAttribute('data-fk');
    const said = w.own !== null ? ['“', K.vis(w.own), '”'] : w.words;
    fill(ruleEl,
      h('span', { class: 'ws-rule-now' + (w.own !== null ? ' is-own' : ''), title: w.long, 'aria-label': w.long, role: 'img', 'data-fk': 'approval-rule' }, mark(w.mark), h('span', { class: 'ws-rule-words' }, said)),
      w.state ? h('span', { class: 'ws-rule-state', title: w.long, 'data-fk': 'approval-state' }, h('span', { class: 'ws-rule-words', text: w.state })) : null,
      req,
      askBtn('Change', 'Who approves the art: what each answer does, and your requests to change it', () => approvalSheet(), { sm: true, fk: 'approval-change' }));
    const back = focused ? ruleEl.querySelector('[data-fk="' + CSS.escape(focused) + '"]') || ruleEl.querySelector('[data-fk="approval-change"]') : null;
    if (back instanceof HTMLElement) back.focus();
  }
  let ruleSheet = null;
  /** A choice's marks: who approves the first result of a run of work and the next ones. */
  const RULE_MARK = { you: ['you', 'You approve'], agent: ['agent', 'Your agent approves'], own: [null, 'As your words say'] };
  function ruleMarks(marks) {
    const one = (m) => {
      const [kind, long] = RULE_MARK[m];
      return kind ? mark(kind, long) : h('span', { class: 'ws-mark m-own', title: long, 'aria-label': long, role: 'img' }, ic('quote', 11));
    };
    const said = 'First result: ' + RULE_MARK[marks[0]][1].toLowerCase() + '; the next: ' + RULE_MARK[marks[1]][1].toLowerCase();
    return h('span', { class: 'ws-rule-marks', role: 'img', 'aria-label': said, title: said }, one(marks[0]), h('span', { class: 'ws-rule-then', 'aria-hidden': 'true' }), marks.slice(1).map(one));
  }
  /** How many of the rule's requests the sheet shows before Earlier. */
  const RULE_ASKS_SHOWN = 3;
  /**
   * The sheet that asks for another rule: each answer with who approves the first result and the next ones and one line
   * of what it does to the art, the rule in force chosen and marked (the owner's words in the field), what Send does and
   * why it waits, and the requests to change the rule (each drawn as a run's dock draws a request, Take back with it).
   */
  function approvalSheet(fromRequest = false) {
    if (!ruleNow) return;
    if (ruleSheet) ruleSheet.remove();
    const rule = ruleNow.approval.rule;
    let chosen = L.ruleChosen(rule);
    let revision = 0;
    let historyKey = '';
    const edited = () => {
      revision++;
      err.hidden = true;
      sync();
    };
    const err = h('p', { class: 'ws-sheet-err', role: 'alert', hidden: true });
    const words = h('textarea', { name: 'words', 'aria-label': 'Your words', rows: 2, maxlength: 300, disabled: chosen.mode !== 'words', placeholder: 'Your rule', 'data-fk': 'approval-text' });
    words.value = chosen.words;
    const picked = () => {
      const p = form.querySelector('input[name="mode"]:checked');
      return p instanceof HTMLInputElement ? p.value : null;
    };
    const nowMark = (c) => (chosen.mode !== c.mode ? null : chosen.mark === 'unagreed' ? h('span', { class: 'ws-rule-tag is-unagreed', 'data-fk': 'approval-now', title: L.RULE_WORDS.unconfirmed.long }, L.RULE_WORDS.unconfirmed.words) : h('span', { class: 'ws-rule-tag', 'data-fk': 'approval-now', title: 'The rule in force' }, 'now'));
    const byAspect = h('p', { class: 'ws-rule-aspects', 'data-fk': 'approval-aspects' });
    const choices = h('div', { class: 'ws-rule-choices', role: 'radiogroup', 'aria-label': 'Who approves the art' },
      h('div', { class: 'ws-rule-head', 'aria-hidden': 'true' }, h('span', { text: '1st' }), h('span', { text: 'next' })),
      L.APPROVAL_CHOICES.map((c) => h('label', { class: 'ws-rule-choice' + (chosen.mode === c.mode ? ' is-now' : ''), title: c.long, 'data-choice': c.mode },
        h('input', { type: 'radio', name: 'mode', value: c.mode, checked: chosen.mode === c.mode, 'data-fk': 'approval-' + c.mode, on: { change: () => { words.disabled = c.mode !== 'words'; if (c.mode === 'words') words.focus(); edited(); } } }),
        h('span', { class: 'ws-rule-pick' }, h('span', { class: 'ws-rule-name' }, h('b', { text: c.words }), nowMark(c)), h('span', { class: 'ws-rule-line', text: c.line })),
        ruleMarks(c.marks))));
    const picks = h('p', { class: 'ws-rule-aspects', 'data-fk': 'approval-picks' });
    const asks = h('section', { class: 'ws-rule-asks', 'aria-label': 'Your requests to change it', 'data-fk': 'approval-asks', tabindex: '-1' });
    const why = h('span', { class: 'ws-rule-why', 'data-fk': 'approval-why', role: 'status' });
    const effect = h('p', { class: 'ws-rule-aspects', id: 'approval-effect' });
    const sendBtn = h('button', { class: 'btn btn-primary ws-btn-send', type: 'submit', 'aria-describedby': 'approval-effect', 'data-fk': 'approval-send' }, askMark(), 'Send');
    const form = h('form', { method: 'dialog' },
      h('h2', null, askMark(), h('span', { text: 'Who approves the art?' })),
      fromRequest ? asks : null,
      choices, byAspect, picks, h('label', { class: 'ws-field' }, h('span', { text: 'Your words' }), words), err, effect,
      h('div', { class: 'ws-sheet-row' },
        why, h('button', { class: 'btn btn-quiet', type: 'button', 'data-fk': 'approval-cancel', on: { click: () => dialog.close() } }, 'Cancel'), sendBtn),
      fromRequest ? null : asks);
    const dialog = h('dialog', { class: 'ws-sheet ws-rule-sheet', 'aria-label': 'Who approves the art', 'data-sheet': 'approval' }, form);
    /** Send's state and the requests, from the rule as the page has it now (called again by each new answer while open). */
    function sync() {
      const A = ruleNow ? ruleNow.approval : null;
      const listening = Boolean(ruleNow && ruleNow.listening);
      const qs = A && A.requests ? A.requests : [];
      const current = A ? A.rule : rule;
      const next = L.ruleChosen(current);
      if (JSON.stringify(next) !== JSON.stringify(chosen)) {
        chosen = next;
        for (const row of choices.querySelectorAll('[data-choice]')) {
          const mode = row.getAttribute('data-choice');
          const active = mode === chosen.mode;
          row.classList.toggle('is-now', active);
          row.querySelector('.ws-rule-tag')?.remove();
          if (active) row.querySelector('.ws-rule-name').append(nowMark({ mode }));
          if (!revision) row.querySelector('input').checked = active;
        }
        if (!revision) {
          words.value = chosen.words;
          words.disabled = chosen.mode !== 'words';
        }
      }
      const aspects = current.unreadable ? [] : Object.entries(current.aspects || {});
      byAspect.hidden = !aspects.length;
      byAspect.textContent = aspects.map(([k, mode]) => k + ' · ' + (L.RULE_WORDS[String(mode)]?.words || mode)).join(', ');
      picks.textContent = A?.picks?.by ? L.PICKS_BY[A.picks.by] : '';
      picks.hidden = !picks.textContent;
      const mode = picked();
      const wait = L.ruleSend(current, mode, words.value, qs.some(ruleOpen));
      sendBtn.disabled = Boolean(wait || rulePending || !A) || off();
      sendBtn.classList.toggle('is-busy', rulePending === 'send');
      why.textContent = rulePending ? (rulePending === 'send' ? 'Sending…' : 'Sent · checking status…') : wait ? L.RULE_SEND_WHY[wait].words : '';
      why.title = wait ? L.RULE_SEND_WHY[wait].long : '';
      sendBtn.title = wait ? L.RULE_SEND_WHY[wait].long : 'Request a change to who approves the art';
      const removal = aspects.length && mode ? 'Removes exceptions for ' + aspects.map(([k]) => k).join(', ') + '. ' : '';
      effect.textContent = current.unreadable ? L.RULE_SEND_WHY.unreadable.long :
        wait === 'open' ? 'The current rule stays in effect until your agent changes it.' :
        removal + (mode === 'words' ? 'Agree to the new rule in Agent Chat before it takes effect.' :
          mode && aspects.length ? 'If applied, ' + L.RULE_WORDS[mode].words.toLowerCase() + '.' : 'Your agent applies the change after you send it.');
      const key = JSON.stringify([qs, listening, off()]);
      if (historyKey === key) return;
      historyKey = key;
      const expanded = asks.querySelector('details[open]');
      const had = asks.contains(document.activeElement);
      const card = (q) => dock.requestCard(q, listening);
      const earlier = qs.slice(RULE_ASKS_SHOWN);
      K.keepFocus(asks, () => fill(asks, qs.length ? [
        h('h3', { class: 'ws-rule-asks-h' }, 'Requests', h('span', { class: 'ws-plain ws-tnum', text: ' · ' + qs.length })),
        qs.slice(0, RULE_ASKS_SHOWN).map(card),
        earlier.length ? h('details', { class: 'ws-rule-earlier', open: Boolean(expanded) }, h('summary', { 'data-fk': 'approval-earlier' }, 'Earlier', h('span', { class: 'ws-plain ws-tnum', text: ' · ' + earlier.length })), earlier.map(card)) : null,
      ] : []));
      asks.hidden = !qs.length;
      if (had && !asks.contains(document.activeElement)) (qs.length ? asks : form.querySelector('[name=mode]:checked') || sendBtn).focus();
    }
    words.addEventListener('input', edited);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const mode = picked();
      if (sendBtn.disabled || rulePending || !mode || !dialog.open) return;
      const sent = revision;
      rulePending = 'send';
      err.hidden = true;
      sync();
      const out = await send(L.approvalFields(mode, words.value));
      rulePending = out.ok ? 'refresh' : '';
      ruleDrawn = '';
      ruleSheetSync?.();
      const same = ruleSheet === dialog && dialog.open && sent === revision;
      if (out.ok) {
        if (same) dialog.close();
        say('Sent · ' + L.KIND_WORDS.approval, true);
      } else if (same) {
        err.hidden = false;
        err.textContent = out.error;
      } else say('Approval request · ' + out.error, true, { icon: 'alert' });
    });
    ruleSheet = dialog;
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (ruleSheet !== dialog) return;
      ruleSheet = ruleSheetSync = null;
      const back = (fromRequest && ruleEl.querySelector('[data-fk="approval-request"]')) || ruleEl.querySelector('[data-fk="approval-change"]');
      if (back instanceof HTMLElement && S.open && !document.querySelector('dialog[open]')) back.focus();
    });
    ruleSheetSync = sync;
    sync();
    document.body.append(dialog);
    dialog.showModal();
    const first = fromRequest && !asks.hidden ? asks : form.querySelector('input[name="mode"]:checked') || form.querySelector('input[name="mode"]');
    if (first instanceof HTMLElement) first.focus();
    if (fromRequest) dialog.scrollTop = 0;
  }

  // -------------------------------------------------------------------------------------------- the Library
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
  const thingHref = (id, rest) => '#/workshop/bench/' + encodeURIComponent(id) + (rest || '');
  /** A lane's number in its thing: its place among the thing's runs. */
  const runN = (t, run) => (t ? t.runs.indexOf(run) + 1 : 0);
  const promptOf = (q) => (q && q.inputs && (q.inputs.brief || q.inputs.prompt)) || '';

  /** A wait as a card: a picture, a title of at most five words, a line of at most seven; the sentence is its title. */
  function waitCard(w, t, D) {
    const words = L.waitWords(w);
    const req0 = w.request ? D.asked.find((q) => q.n === w.request) : null;
    // a request for another approval rule is named by its kind (the owner's own words are in its title and its dock)
    const rule = Boolean(req0 && req0.kind === 'approval');
    const name = rule ? L.KIND_WORDS.approval : t ? t.name : (req0 && req0.name) || promptOf(req0) || 'New asset';
    const n = runN(t, w.run);
    const tag = n ? L.runTag(n) : '';
    const tone = words.tone;
    let does = words.words.toLowerCase();
    let line = [tag];
    let picture = null;
    let href = t ? thingHref(t.id, w.run ? '/run/' + w.run : '') : '#/workshop';
    // a request opens in one click: what it asks, its state, the agent's words, Take back
    if (w.what === 'request' && w.request) href = '#/workshop/request/' + w.request;
    const req = w.request ? D.asked.find((q) => q.n === w.request) : null;
    if (w.what === 'approval' && w.who === 'owner') {
      does = 'approve?';
      if (w.failed) line = [tag, ' · ', h('span', { class: 'ws-faildot', 'aria-hidden': 'true' }), h('span', { class: 'ws-bad', text: L.failWords(w.failed, false) })];
      picture = pic(w.pictures[0] || null, 44, { mesh: Boolean(w.mesh) });
      // made in the run's dock (its href above); a 3D model's on its own page
      if (w.review && L.keptOnPage('approval', null, w)) href = '#/review/' + w.review;
    } else if (w.what === 'pick' && w.who === 'owner') {
      does = 'pick one';
      // mesh takes have no pictures: the mesh mark, and how many there are
      line = [tag + ' · ' + plural(w.mesh ? w.mesh.takes : w.pictures.length, 'take')];
      picture = w.mesh && !w.pictures.length ? pic(null, 44, { mesh: true }) : h('span', { class: 'ws-fan' }, w.pictures.map((src) => pic(src, 26)));
      if (w.review && L.keptOnPage('pick', null, w)) href = '#/review/' + w.review;
    } else if (w.what === 'unclear') {
      does = 'check account';
      // its run named: several of one thing would read the same
      line = [tag ? tag + ' · ' : '', h('span', { class: 'ws-faildot', 'aria-hidden': 'true' }), h('span', { class: 'ws-bad', text: 'paid call unclear' })];
      picture = h('span', { class: 'ws-ico t-rej' }, ic('alert', 18));
    } else if (w.what === 'request' && req) {
      // an approval rule's: the answer it asks for in a few words ("your words" for the owner's own)
      does = rule ? (req.approval && req.approval.mode === 'words' ? 'your words' : String(req.name || '').toLowerCase()) : (L.KIND_WORDS[req.kind] || 'request').toLowerCase();
      // its number and its pill, as the request's card shows them
      const p = L.requestPill(req.state, D.listening);
      line = [h('span', { class: 'num ws-num-sm', text: String(req.n) }), tag ? ' ' + tag + ' ' : ' ', h('span', { class: 'st ws-st-sm s-' + p.cls, 'data-fk': 'request-pill' }, p.words)];
      picture = h('span', { class: 'ws-ico t-' + (req.state === 'asked' ? 'warn' : 'info') }, ic(req.state === 'asked' ? 'flag' : kindIcon(req.kind), 18));
    } else if (w.who === 'running') {
      does = 'running';
      line = [tag + (w.since ? ' · ' + L.dur(Math.max(0, (now() - Date.parse(w.since)) / 1000)) : '')];
      picture = h('span', { class: 'ws-ico t-info' }, ic('clock', 18));
    } else if (w.what === 'failed') {
      does = 'step failed';
      line = [tag + (w.failed ? ' · ' + L.failWords(w.failed, false) : '')];
      picture = h('span', { class: 'ws-ico t-rej' }, ic('alert', 18));
    } else {
      line = [tag + (w.step ? ' · ' + (w.stepTitle || w.step) : '')];
      picture = w.pictures.length ? pic(w.pictures[0], 44) : h('span', { class: 'ws-ico t-' + (tone || 'info') }, ic(words.mark === 'you' ? 'flag' : 'agent', 18));
    }
    const long = name + (rule && req && req.name ? ' · ' + req.name : '') + (tag ? ', ' + tag : '') + ': ' + (req ? L.requestWords(req.state, D.listening).long : words.long) + (w.failed ? ' (' + L.failWords(w.failed, true) + ')' : '');
    // its title is two lines, the thing, then what to do; neither is cut to a letter
    return h('a', { class: 'ws-wcard t-' + (tone || 'info'), href, title: long, 'aria-label': long, 'data-wait': w.what, 'data-rove': 'wait:' + [w.thing || '', w.run || '', w.what, w.step || '', w.result || '', w.request || ''].join(':') },
      picture,
      h('span', { class: 'ws-wtext' }, h('b', { class: 'ws-wname' }, K.vis(name)), h('span', { class: 'ws-wdo', text: does }), h('span', { class: 'ws-wsub' }, line)),
      mark(w.who === 'owner' ? (w.what === 'unclear' ? 'unclear' : 'you') : w.who === 'running' ? 'live' : 'agent'));
  }
  /** The glyph of what a request asks. */
  const kindIcon = (kind) => (kind === 'reroll' ? 'refresh' : kind === 'run' || kind === 'brief' ? 'plus' : kind === 'continue' ? 'right' : kind === 'approval' ? 'check' : 'fork');
  /**
   * A result the agent or a stand-in approved: its picture, name, run, where it stands and who approved it (the rule or the
   * stand-in's reason in the glyph's tip); a stand-in's is marked as one; Set aside where the owner may set it aside now.
   */
  function approvalCard(a) {
    // set aside: the owner did it, so their glyph (who approved it first stays in its tip)
    const aside = a.state === 'set aside';
    const sw = L.standWords({ state: a.state, by: aside ? 'person' : a.by });
    const tag = L.runTag(a.n);
    const long = a.name + ' · ' + tag + ' · ' + a.result;
    const href = thingHref(a.thing, '/run/' + a.run);
    const stand = a.by === 'stand-in';
    const approved = stand ? 'A stand-in for you approved it' + (a.why ? ': ' + a.why : '') : 'Your agent approved it' + (a.rule ? ' · your rule: ' + a.rule : '');
    const whoLong = aside ? 'You set it aside · ' + approved : approved;
    return h('article', { class: 'ws-appr' + (stand ? ' is-stand-in' : ''), 'data-approval': a.run + '/' + a.result, 'data-rove': 'appr:' + a.run + '/' + a.result },
      h('a', { class: 'ws-appr-pic', href, title: long, 'aria-label': long }, pic(a.picture, 56, { mesh: a.mesh })),
      h('div', { class: 'ws-appr-text' },
        h('a', { class: 'ws-brand', href, 'aria-label': 'Open ' + long, title: long, text: a.name }),
        h('span', { class: 'ws-plain ws-tnum', text: tag + ' · ' + a.result }),
        h('span', { class: 'ws-appr-state', title: sw.long, tabindex: '-1' }, mark(sw.mark), h('span', { class: 'ws-who' + (stand && !aside ? ' is-stand-in' : ''), title: whoLong, 'aria-label': whoLong, role: 'img' }, ic(aside ? 'person' : 'agent', 12)), sw.words, stand ? h('span', { class: 'ws-appr-stand', text: 'Stand-in' }) : null)),
      a.canSetAside ? h('button', { class: 'btn btn-sm ws-btn-aside', type: 'button', 'aria-label': 'Set aside · ' + long, disabled: off(), 'data-fk': 'aside-' + a.run + '-' + a.result, title: 'Set it aside: your agent makes it again', on: { click: () => X.aside({ title: 'Set aside · ' + a.name + ' · ' + tag, run: a.run, result: a.result }) } }, mark('aside'), 'Set aside') : null);
  }
  // The asset Library remembers the view while an asset is open. Only its results change as the owner types.
  const KIND_HEAD = { image: 'Pictures', mesh: 'Models', audio: 'Sounds', data: 'Data', video: 'Videos', font: 'Fonts' };
  const assets = { show: 'all', query: '', type: '', group: 'date', sort: 'newest' };
  // Keep the focus target in this tab, never a search or file name in browser history.
  // Only traversing back to this particular Assets entry should resume the card.
  let assetVisit = null;
  let returnTo = null;
  el.page.addEventListener('click', (ev) => {
    if (ev.defaultPrevented || ev.button || ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey) return;
    const link = ev.target instanceof Element && ev.target.closest('.ws-asset-link');
    if (!link || S.place !== 'library') return;
    const entry = performance.now();
    assetVisit = { entry, key: focusKey(link), top: link.getBoundingClientRect().top };
    history.replaceState({ ...history.state, workshopEntry: entry }, '');
  });
  function restoreAsset() {
    const to = returnTo;
    returnTo = null;
    if (!to || to.entry !== history.state?.workshopEntry || document.querySelector('dialog[open]')) return;
    const card = el_page_find(to.key);
    if (!card || !card.matches('.ws-asset-link')) return;
    const active = document.activeElement;
    if (active && active !== document.body && active !== to.previous) return;
    card.focus({ preventScroll: true });
    window.scrollBy({ top: card.getBoundingClientRect().top - to.top, behavior: 'instant' });
    card.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  }
  function assetType(t) {
    if (t.pictures.mesh) return '3D models';
    if (t.pictures.frames || (t.recipe && t.recipe.id === 'animated-sprite')) return 'Animations';
    if (t.recipe && t.recipe.id === 'sprite') return 'Sprites';
    return KIND_HEAD[t.kind] || 'Files';
  }
  /** Step between cells at the recorded times, only while the person is looking at this card. */
  function animateCard(link, timing) {
    const img = link.querySelector('.ws-asset-frame img');
    if (!img || !timing) return;
    let animation = null;
    const update = () => {
      if (!link.matches(':hover,:focus-visible') || matchMedia('(prefers-reduced-motion: reduce)').matches) {
        animation?.cancel();
        animation = null;
      } else if (!animation) {
        const { cols, rows, durationsMs, loop } = timing;
        const duration = durationsMs.reduce((a, d) => a + d, 0);
        let elapsed = 0;
        const keys = durationsMs.map((d, i) => {
          const offset = elapsed / duration;
          elapsed += d;
          return { offset, easing: 'steps(1, end)', transform: 'translate(' + (-100 * (i % cols) / cols) + '%, ' + (-100 * Math.floor(i / cols) / rows) + '%)' };
        });
        animation = img.animate([...keys, { ...keys.at(-1), offset: 1 }], { duration, iterations: loop === 'forever' ? Infinity : loop === 'once' ? 1 : loop, fill: 'forwards' });
      }
    };
    for (const event of ['mouseenter', 'mouseleave', 'focus', 'blur']) link.addEventListener(event, update);
  }
  /** Open the run whose review the card shows. The In game view always points to the installed version. */
  function assetCard(t, wait) {
    const p = t.pictures;
    // Keep a thumbnail and its receipt together. A newer attempt can exist without making a picture.
    const installed = assets.show === 'in' || t.byHand;
    const recent = p.latestRun || p.waitingRun;
    const shipped = !wait && (installed || (p.shippedRun && (!recent || recent === p.shippedRun)));
    const run = wait ? wait.run : shipped ? p.shippedRun : recent || t.runs.at(-1);
    const src = wait ? wait.pictures[0] : shipped ? p.shipped : p.latestRun ? p.latest : p.waitingRun ? p.waiting : null;
    const href = thingHref(t.id, run ? '/run/' + encodeURIComponent(run) : '');
    const pick = wait && wait.what === 'pick';
    const failed = wait && wait.failed;
    const sw = wait ? L.waitWords(wait) : L.standWords(run && run !== t.runs.at(-1) ? t.mini.lanes[t.runs.indexOf(run)] : t.standing);
    const bad = t.loads.find((l) => l.file === 'missing' || l.file === 'changed');
    const label = shipped && t.inGame ? 'In game' : failed ? 'Check failed' : pick ? 'Pick a take'
      : wait && wait.what === 'approval' ? 'Review' : !wait && bad ? (bad.file === 'missing' ? 'Missing file' : 'File changed')
      : sw.words || (t.inGame ? 'In game' : 'Not in game');
    const tone = shipped && t.inGame ? 'acc' : failed || (!wait && bad) ? 'rej' : sw.tone || (t.inGame ? 'acc' : 'none');
    const mesh = p.mesh;
    const kind = mesh ? 'mesh' : t.kind === 'audio' ? 'audio' : 'image';
    const frame = src && p.frames && p.frames[src];
    const image = pick && wait.pictures.length > 1
      ? h('span', { class: 'ws-asset-takes' }, wait.pictures.slice(0, 3).map((s) => pic(s, 96, { mesh })))
      : frame ? h('span', { class: 'ws-asset-frame' }, pic(src, 128, { frame }))
      : src && mesh ? h('img', { class: 'ws-asset-model', src, alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' })
      : src || mesh ? pic(src, 144, { mesh }) : ic(bad && t.kind === 'image' ? 'image-off' : L.kindGlyph(t.kind), 34);
    const name = [t.name, run ? L.runTag(runN(t, run)) : '', label, t.paths[0]].filter(Boolean).join(' · ');
    const time = (wait && wait.since) || t.at;
    const info = [assets.show === 'owner' && run ? L.runTag(runN(t, run)) : t.runs.length ? plural(t.runs.length, 'run') : t.made ? t.made.word : '', time ? (assets.group === 'date' ? runsLogic.whenWords(time, now()) : L.when(time, now())) : ''].filter(Boolean).join(' · ');
    const ask = () => X.create(t.byHand ? { recipe: '', reference: { word: t.id, src, words: '', kind, name: t.name } } : { recipe: '', asset: t.id, assetRun: run });
    const card = h('article', { class: 'ws-asset', 'data-thing': t.id },
      h('a', { class: 'ws-asset-link', href, 'aria-label': name, title: name, 'data-fk': 'asset-' + t.id + (run || '') },
        h('span', { class: 'ws-asset-stage' }, image, frame || (src && mesh) ? h('span', { class: 'ws-asset-motion', title: mesh ? '3D model' : 'Animation' }, ic(mesh ? 'cube' : 'play', 14)) : null,
          h('span', { class: 'ws-asset-state t-' + tone }, h('i'), label)),
        h('span', { class: 'ws-asset-copy' }, h('b', null, K.vis(t.name)), h('span', { class: 'ws-tnum', title: t.made ? t.made.long : null, text: info }))),
      !pick && (src || (kind !== 'image' && (wait || t.inGame || recent))) && (t.byHand || run) ? h('button', { class: 'btn btn-sm ws-asset-ask', type: 'button', 'aria-label': 'Agent Chat · ' + name, title: 'Use ' + t.name + ' as a reference', 'data-fk': 'ask-' + t.id + (run || ''), on: { click: ask } }, ic('agent', 15), h('span', { text: 'Agent Chat' })) : null);
    if (frame?.timing) animateCard(card.querySelector('.ws-asset-link'), frame.timing);
    return card;
  }
  // Local game art can predate any recipe run. Each checked URL gets one card.
  // Prefer the receipt if a run already lists the same shipped file.
  function objectArt(lib, objects, byId) {
    const seen = new Set(lib.things.filter((t) => !t.byHand).map((t) => t.pictures.shipped));
    const art = [];
    for (const object of objects) for (const view of object.views) {
      if (!view.src || seen.has(view.src)) continue;
      seen.add(view.src);
      const kind = { sprite: 'Animations', model: '3D models', tiles: 'Tile atlases', image: 'Pictures' }[view.kind];
      const name = object.views.length === 1 ? object.name : object.name + ' · ' + view.name;
      const file = byId[view.fileId];
      art.push({ file, object, view, kind, name, time: Date.parse(view.at), day: runsLogic.dayOf(view.at) });
    }
    return art;
  }
  function objectCard({ file, object, view, kind, name }) {
    const key = encodeURIComponent(object.id) + '/' + encodeURIComponent(view.id);
    const href = '#/workshop/objects/' + key;
    const title = [object.name, view.name, kind].join(' · ');
    const details = view.kind === 'sprite' ? plural(view.frames, 'frame') + ' · ' + view.fps + ' fps'
      : view.kind === 'tiles' ? view.columns + ' × ' + view.rows + ' tiles' : view.kind === 'model' ? 'GLB' : 'Image';
    const ask = () => X.create({ recipe: '', reference: {
      word: file.id, name, src: view.kind === 'model' ? null : view.src, words: '', kind: view.kind === 'model' ? 'mesh' : 'image',
    } });
    return h('article', { class: 'ws-asset', 'data-object-view': key, 'data-thing': file?.id || null },
      h('a', { class: 'ws-asset-link', href, title, 'aria-label': title, 'data-fk': 'view-' + key },
        h('span', { class: 'ws-asset-stage' }, host.cover({ ...object, views: [view] }, false),
          file?.inGame ? h('span', { class: 'ws-asset-state t-acc' }, h('i'), 'In game') : null,
          view.kind === 'model' || view.kind === 'sprite' ? h('span', { class: 'ws-asset-motion' }, ic(view.kind === 'model' ? 'cube' : 'play', 14)) : null),
        h('span', { class: 'ws-asset-copy' }, h('b', null, K.vis(name)), h('span', { class: 'ws-tnum', text: object.type + ' · ' + details }))),
      file ? h('button', { class: 'btn btn-sm ws-asset-ask', type: 'button', 'aria-label': 'Agent Chat · ' + title,
        title: 'Use ' + name + ' as a reference', 'data-fk': 'ask-' + file.id, on: { click: ask } }, ic('agent', 15), h('span', { text: 'Agent Chat' })) : null);
  }
  function drawAssets(D, byId, agentWaits, art) {
    const lib = D.library;
    const represented = new Set(art.map((item) => item.file).filter(Boolean));
    const other = lib.things.filter((t) => !represented.has(t));
    const approved = lib.approvals ? lib.approvals.groups.flatMap((g) => g.items) : [];
    const body = h('div', { class: 'ws-asset-results' });
    const tabs = h('div', { class: 'ws-asset-tabs', role: 'group', 'aria-label': 'Asset status' });
    const total = h('span', { class: 'ws-asset-count', role: 'status' });
    const choices = [
      ['all', 'All assets', other.length + art.length], ['owner', 'Waiting for you', lib.owner.length], ['agent', 'With agent', agentWaits.length],
      ['in', 'In game', lib.things.filter((t) => t.inGame).length], ['aside', 'Set aside', lib.things.filter((t) => t.setAside).length], ['approved', 'Agent approved', approved.length],
    ];
    const types = [...new Set([...other.map(assetType), ...art.map((v) => v.kind)])].sort();
    if (!types.includes(assets.type)) assets.type = '';
    const choose = (key, title, options) => h('select', { class: 'ws-asset-select', 'aria-label': title, 'data-fk': 'assets-' + key, on: { change: (ev) => {
      assets[key] = ev.target.value;
      if (key === 'sort' && assets.sort === 'name' && assets.group === 'date') {
        assets.group = 'none';
        group.value = 'none';
      }
      show();
    } } }, options.map(([id, label]) => h('option', { value: id, selected: assets[key] === id, text: label })));
    const type = choose('type', 'Asset type', [['', 'All types'], ...types.map((s) => [s, s])]);
    const group = choose('group', 'Group assets', [['date', 'By date'], ['type', 'By type'], ['none', 'No groups']]);
    const sort = choose('sort', 'Sort assets by last update or name', [['newest', 'Newest first'], ['oldest', 'Oldest first'], ['name', 'Name A–Z']]);
    const search = h('input', { type: 'search', 'aria-label': 'Search assets', 'data-fk': 'assets-search', placeholder: 'Search assets', value: assets.query, on: { input: (ev) => { assets.query = ev.target.value; show(); } } });
    const clear = () => {
      search.value = assets.query = '';
      type.value = assets.type = '';
      assets.show = 'all';
      show();
      search.focus();
    };
    for (const [id, words, count] of choices) {
      tabs.append(h('button', { type: 'button', 'data-filter': 'assets-' + id, on: { click: () => { assets.show = id; show(); } } }, words,
        count || id === 'all' ? h('span', { text: String(count) }) : null));
    }
    function show() {
      for (const btn of tabs.children) btn.setAttribute('aria-pressed', String(btn.getAttribute('data-filter') === 'assets-' + assets.show));
      const q = assets.query.trim().toLowerCase();
      const rows = [];
      function add(t, w, a) {
        const kind = t ? assetType(t) : 'Requests';
        const req = w && w.request ? D.asked.find((x) => x.n === w.request) : null;
        const name = (a && a.name) || (t && t.name) || (req && req.name) || promptOf(req);
        if (assets.type && kind !== assets.type) return;
        if (q && ![name, kind, t && t.brief, promptOf(req), ...(t ? t.paths : [])].some((x) => x && x.toLowerCase().includes(q))) return;
        const at = (a && a.at) || (w && w.since) || (t && t.at);
        rows.push({ t, w, a, kind, name, day: runsLogic.dayOf(at), time: Date.parse(at) });
      }
      // All assets has one card per asset. The queues keep every waiting run and requests without an asset yet.
      if (assets.show === 'owner' || assets.show === 'agent') {
        for (const w of assets.show === 'owner' ? lib.owner : agentWaits) add(byId[w.thing], w, null);
      } else if (assets.show === 'approved') {
        for (const a of approved) add(byId[a.thing], null, a);
      } else {
        for (const t of other) if (assets.show === 'all' || (assets.show === 'in' ? t.inGame : t.setAside)) add(t, null, null);
        for (const item of art) {
          if (assets.show !== 'all' && !(assets.show === 'in' ? item.file?.inGame : item.file?.setAside)) continue;
          if (assets.type && assets.type !== item.kind) continue;
          if (q && ![item.name, item.kind, item.object.type, item.view.name, ...(item.file?.paths || [])].some((s) => s.toLowerCase().includes(q))) continue;
          rows.push(item);
        }
      }
      const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      rows.sort((a, b) => {
        if (assets.sort === 'name') return byName(a, b);
        if (Number.isFinite(a.time) !== Number.isFinite(b.time)) return Number.isFinite(a.time) ? -1 : 1;
        return (assets.sort === 'oldest' ? a.time - b.time : b.time - a.time) || byName(a, b);
      });
      total.textContent = q || assets.type ? plural(rows.length, 'match', 'matches') :
        assets.show === 'owner' ? plural(rows.length, 'decision') : assets.show === 'agent' ? plural(rows.length, 'item') : '';
      const groups = new Map();
      for (const row of rows) {
        const key = assets.group === 'date' ? row.day : assets.group === 'type' ? row.kind : '';
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
      }
      const keys = [...groups.keys()];
      if (assets.group === 'type') keys.sort();
      const render = (row) => {
        if (row.view) return objectCard(row);
        const { t, w, a } = row;
        if (a) return approvalCard(a);
        if (w && (!t || w.who !== 'owner' || (w.what !== 'pick' && w.what !== 'approval'))) return waitCard(w, t, D);
        const review = assets.show === 'all' && t.waits.findLast((x) => x.who === 'owner' && (x.what === 'approval' || x.what === 'pick'));
        return assetCard(t, w || review);
      };
      const sections = keys.map((key) => {
        const list = groups.get(key);
        const title = assets.group === 'date' ? runsLogic.dayWords(key, now()) : key;
        return h('section', { class: 'ws-asset-group', 'data-group': key, 'data-rove-scope': '' },
          title ? h('h2', null, title, h('span', { text: String(list.length) })) : null,
          h('div', { class: assets.show === 'approved' ? 'ws-apprs' : 'ws-asset-grid' }, list.map(render)));
      });
      fill(body, sections.length ? sections : h('div', { class: 'ws-empty' },
        h('span', { text: assets.query || assets.type ? 'No matching assets.' : assets.show === 'owner' ? 'No decisions waiting.' : 'Nothing here yet.' }),
        lib.things.length || art.length ? h('button', { type: 'button', class: 'btn btn-sm', on: { click: clear } }, 'Show all assets')
          : h('a', { class: 'btn btn-primary', href: '#/workshop/bench/new' }, ic('plus', 14), 'Ask for an asset')));
      rove(body);
    }
    fill(el.page, h('div', { class: 'ws-assets' },
      h('header', { class: 'ws-asset-head' },
        h('h1', { class: 'ws-brand', text: 'Assets' }), total,
        h('div', { class: 'ws-asset-tools' }, h('label', { class: 'ws-asset-search' }, ic('search', 16), search), type, group, sort)),
      tabs, body));
    show();
  }
  function drawLibrary(D, objects) {
    const lib = D.library;
    const byId = {};
    for (const t of lib.things) byId[t.id] = t;
    // A request declined, done or taken back waits on no one.
    const agentWaits = lib.agent.filter((w) => w.what !== 'request' || w.request == null || !D.asked.some((q) => q.n === w.request && L.requestWho(q.state) === null));
    drawAssets(D, byId, agentWaits, objectArt(lib, objects, byId));
  }

  // Manually recorded files have no run. Give them the same reference action as timeline cards.
  function drawFile(answer) {
    const t = answer.thing;
    const primary = t.files.find(f => f.src);
    const request = () => X.create({ recipe: '', reference: {
      word: t.id, name: t.name, kind: t.kind === 'mesh' || t.kind === 'audio' ? t.kind : 'image', src: primary?.src || null, words: '',
    } });
    fill(el.page, h('header', { class: 'ws-asset-head' },
      h('a', { class: 'btn btn-sm', href: '#/workshop' }, ic('left', 14), 'Assets'),
      h('h1', { class: 'ws-brand', text: t.name }),
      h('button', { class: 'btn btn-sm', type: 'button', disabled: off(), on: { click: request } }, ic('agent', 14), 'Use as reference')),
      t.brief ? h('p', { text: t.brief }) : null,
      h('div', { class: 'ws-files' }, t.files.map(f => h('figure', { class: 'ws-file' },
        face(t.kind === 'mesh' ? 'image' : t.kind, f.src, 96), h('code', { text: f.path }), h('small', { text: f.made.long })))));
  }
  /**
   * An element as a selector of its own data (its class and data attributes), so the focus can go back to it after a
   * redraw replaced it; null for one with none.
   */
  function focusKey(el) {
    if (!(el instanceof HTMLElement) || el === document.body || !root.contains(el)) return null;
    const attrs = ['data-fk', 'data-take', 'data-key', 'data-request', 'data-run', 'data-stage', 'data-step', 'data-ref-run', 'data-wait', 'data-thing', 'data-filter', 'data-rove'];
    const sel = attrs.filter((a) => el.hasAttribute(a)).map((a) => '[' + a + '="' + CSS.escape(el.getAttribute(a) || '') + '"]').join('');
    const href = !sel && el.getAttribute('href') ? '[href="' + CSS.escape(el.getAttribute('href') || '') + '"]' : '';
    if (sel || href) return el.tagName.toLowerCase() + (el.classList[0] ? '.' + CSS.escape(el.classList[0]) : '') + sel + href;
    // an element with no mark of its own: its place among the items of its row or card
    const g = el.closest('[data-rove]');
    const n = g ? roveItems(g).indexOf(el) : -1;
    return g && n >= 0 ? 'rove|' + n + '|' + g.getAttribute('data-rove') : null;
  }
  /** Give the focus back to what had it, found again in the page as drawn now (`still`: without scrolling it into view). */
  function refocus(key, still) {
    const el = key ? el_page_find(key) : null;
    if (!el) return;
    roveTo(el);
    el.focus({ preventScroll: Boolean(still) });
  }
  const el_page_find = (key) => {
    try {
      if (key.startsWith('rove|')) {
        const [, n, ...rest] = key.split('|');
        const g = rest.join('|');
        const group = [...root.querySelectorAll('[data-rove]')].find((x) => x.getAttribute('data-rove') === g);
        return group ? roveItems(group)[Number(n)] || null : null;
      }
      return root.querySelector('.ws-page ' + key) || root.querySelector(key);
    } catch {
      return null;
    }
  };
  /** Draw a place again; the focus that was in it stays on the same thing (found again by its key). */
  function keeping(draw) {
    const had = document.activeElement;
    const key = had instanceof HTMLElement && root.contains(had) ? focusKey(had) : null;
    const after = had instanceof HTMLElement && root.contains(had) ? cardsAfter(had) : null;
    draw();
    const lost = () => {
      const now = document.activeElement;
      return !(now instanceof HTMLElement && now !== document.body && root.contains(now));
    };
    if (key && lost()) refocus(key, true);
    if (after && lost()) {
      const to = nextInList(after);
      if (to) {
        roveTo(to);
        to.focus({ preventScroll: true });
      }
    }
  }
  /** The cards of the agent's list after the one that holds `el` (null when it is in none): where its focus goes if it goes. */
  function cardsAfter(el) {
    const card = el.closest('.ws-appr');
    if (!card) return null;
    const ids = [...root.querySelectorAll('.ws-appr')].map((c) => c.getAttribute('data-approval'));
    return ids.slice(ids.indexOf(card.getAttribute('data-approval')) + 1);
  }
  /** A card's control lost to a redraw (Set aside, once used): the next card's Set aside, else its link; else the filter. */
  function nextInList(after) {
    const cards = [...root.querySelectorAll('.ws-appr')];
    for (const id of after) {
      const c = cards.find((x) => x.getAttribute('data-approval') === id);
      const to = c ? c.querySelector('.ws-btn-aside') || c.querySelector('a[href]') : null;
      if (to instanceof HTMLElement) return to;
    }
    const filter = root.querySelector('[data-filter="agent"],[data-filter="assets-approved"]');
    return filter instanceof HTMLElement ? filter : null;
  }
  /** The dock as it opens: the focus moves into it (once per place it shows, never on a redraw of it). */
  function focusDock(place) {
    if (S.dockFor === place) return;
    S.dockFor = place;
    const d = el.dock.querySelector('.ws-dock');
    if (d) d.focus({ preventScroll: true });
  }
  /** The dock closed: the focus goes back to what opened it. */
  function dockClosed() {
    if (!S.dockFor) return;
    S.dockFor = null;
    const back = S.focusBack;
    S.focusBack = null;
    requestAnimationFrame(() => refocus(back));
  }

  // -------------------------------------------------------------------------------------------- the places
  async function load() {
    const p = S.place;
    if (p === 'library') {
      // Index the project's files once per visit, never on the two-second run poll.
      const [lib, catalog] = await Promise.all([ask('workshop', {}), host.cover && (S.answers['objects?'] || ask('objects', {}))]);
      return { lib, objects: catalog?.objects || [] };
    }
    if (p === 'runs') {
      const [list, lib] = await Promise.all([ask('workshop-runs', {}), ask('workshop', {})]);
      return { runs: list, lib };
    }
    if (p === 'create') return {};
    const id = S.params.id;
    if (p === 'bench') {
      // a run named alone: its thing from its dock, and the address the bench's own
      if (!id && S.params.run) {
        const run = S.params.run;
        const dk = await ask('workshop-dock', { run });
        const of = dk && dk.dock ? dk.dock.thing : null;
        if (!of) return { bench: null };
        if (S.place === 'bench' && S.params.run === run && !S.params.id) {
          S.params = { id: of, run };
          window.history.replaceState(null, '', '#/workshop/bench/' + encodeURIComponent(of) + '/run/' + encodeURIComponent(run));
        }
        const thing = await ask('workshop-thing', { id: of });
        const rid = dk && dk.dock ? bench.reviewOf(dk.dock, (thing && thing.thing) || null) : null;
        return { bench: { thing, run, dock: dk, review: rid ? await ask('review', { id: rid }) : null } };
      }
      // the bench: the thing, the run on show (the one named, else the one it opens on), its dock and its review
      const thing = await ask('workshop-thing', { id });
      if (thing?.thing?.byHand) return { thing };
      const run = S.params.run || (thing && thing.thing ? bench.openRun(thing.thing) : null);
      const dk = run ? await ask('workshop-dock', { run }) : null;
      const rid = dk && dk.dock ? bench.reviewOf(dk.dock, (thing && thing.thing) || null) : null;
      return { bench: { thing, run, dock: dk, review: rid ? await ask('review', { id: rid }) : null } };
    }
    return {};
  }
  const count = (lib) => (lib && lib.library ? lib.library.owner.length : S.count);
  function setDockHeight() {
    const d = el.dock.firstElementChild;
    const hh = d ? d.getBoundingClientRect().height : 0;
    root.style.setProperty('--ws-dock-h', Math.round(hh + 16) + 'px');
    el.page.style.paddingBottom = Math.round(hh + 40) + 'px';
  }
  let drawnFor = '';
  let drawnLib = '';
  /** The runs list as last drawn (its data, filter and width). */
  let drawnRuns = '';
  /** How many times the place was asked for: the last ask alone draws. */
  let loads = 0;
  /** A thing's name from what the page was told already (its history, the Library), else null: said before its data comes. */
  function knownName(id) {
    const had = S.answers['workshop-thing?' + new URLSearchParams({ id }).toString()];
    if (had && had.thing && had.thing.name) return had.thing.name;
    let found = null;
    const seek = (v, depth) => {
      if (found || depth > 6 || !v || typeof v !== 'object') return;
      if (Array.isArray(v)) return v.forEach((x) => seek(x, depth + 1));
      if ((v.thing === id || v.id === id) && typeof v.name === 'string' && v.name) {
        found = v.name;
        return;
      }
      for (const k of Object.keys(v)) seek(v[k], depth + 1);
    };
    seek(S.answers['workshop?'], 0);
    return found;
  }
  /**
   * The draw under way and the answers it reads into: a poll waits for it, so answers slower than the poll's pace are
   * drawn, never dropped again and again for a newer ask of the same place.
   */
  let under = null;
  function drawPlace() {
    const draw = { answers: S.answers, done: drawNow().finally(() => { if (under === draw) under = null; }) };
    under = draw;
    return draw.done;
  }
  async function drawNow() {
    if (!S.open) return;
    // another thing on the open bench: its name and a quiet stage at once, while its data comes
    if (S.place === 'bench' && S.params.id && bench.isOpen()) bench.waiting(S.params.id, knownName(S.params.id), S.params.run || null);
    const mine = ++loads;
    const got = await load();
    // an answer that came after a newer ask (another address since) is the newer one's to draw, never under its address
    if (!S.open || mine !== loads) return;
    if (got.lib) S.count = count(got.lib);
    if (typeof host.onCount === 'function') host.onCount(S.count);
    drawBar();
    drawRule(got);
    const place = S.place + JSON.stringify(S.params);
    if (place !== drawnFor) {
      drawnFor = place;
      drawnLib = '';
    }
    if (got.thing) {
      showBench(null);
      if (got.thing.version !== drawnLib || !el.page.querySelector('.ws-files')) {
        drawnLib = got.thing.version;
        keeping(() => drawFile(got.thing));
      }
      fill(el.dock);
      dockClosed();
      return setDockHeight();
    }
    showBench(S.place === 'bench' || S.place === 'create' ? S.place : null);
    if (S.place === 'create') {
      await create.draw(el.create, S.params);
      S.drawn += 1;
      return;
    }
    if (S.place === 'bench') {
      await bench.draw(el.bench, got.bench || null, S.params);
      S.drawn += 1;
      return;
    }
    if (S.place === 'library') {
      if (got.lib && got.lib.trouble) return fill(el.page, h('p', { class: 'ws-empty', text: 'Home cannot read the game folder. Your agent has the detail.' }));
      // a Library whose data did not change is not drawn again: a poll never moves the focus
      const libKey = got.lib && got.lib.library ? JSON.stringify([got.lib.version, got.lib.listening, got.objects, runsLogic.dayOf(new Date(now()).toISOString())]) : '';
      if (got.lib && got.lib.library && (libKey !== drawnLib || !el.page.querySelector('.ws-assets'))) {
        drawnLib = libKey;
        keeping(() => drawLibrary(got.lib, got.objects));
      }
      if (got.lib?.library && !S.params.request) restoreAsset();
      const q = S.params.request && got.lib && got.lib.asked ? got.lib.asked.find((x) => String(x.n) === S.params.request) : null;
      drawRequest(q, got.lib && got.lib.listening, '/workshop');
      if (q) focusDock('request:' + q.n);
      else dockClosed();
      return setDockHeight();
    }
    if (S.place === 'runs') {
      if (got.runs && got.runs.trouble) return fill(el.page, h('p', { class: 'ws-empty', text: 'Home cannot read the game folder. Your agent has the detail.' }));
      // drawn again only when its data, its filter or the width changed (and each minute while a worker's time shows)
      const libData = got.lib && got.lib.library ? got.lib.library : null;
      const runsKey = got.runs && got.runs.runs ? JSON.stringify([got.runs.version, libData ? libData.counts : null, S.params, window.innerWidth, runsLogic.tick(got.runs, now())]) : '';
      if (runsKey && (runsKey !== drawnRuns || !el.page.querySelector('.ws-runs'))) {
        drawnRuns = runsKey;
        keeping(() => runs.draw(el.page, got.runs, libData, S.params));
      }
      fill(el.dock);
      dockClosed();
      return setDockHeight();
    }
  }

  /**
   * The bench, or create on its grid, takes the whole page under its own top bar: the Workshop's bar, page and dock step
   * aside while one shows (`which`: 'bench', 'create' or null), and the one not shown leaves.
   */
  function showBench(which) {
    const frame = root.firstElementChild;
    if (frame) frame.classList.toggle('is-bench', Boolean(which));
    if (which !== 'bench' && bench.isOpen()) {
      bench.leave();
      fill(el.bench);
    }
    if (which !== 'create' && create.isOpen()) {
      create.leave();
      fill(el.create);
    }
  }
  /** A request in the dock's place (a request that is no longer there closes it). */
  let drawnRequest = '';
  function drawRequest(q, listening, closeTo) {
    const key = JSON.stringify([q, listening]);
    if (key === drawnRequest && el.dock.firstElementChild) return;
    drawnRequest = key;
    if (!q) return fill(el.dock);
    dock.request(el.dock, q, Boolean(listening), () => host.go(closeTo));
  }

  // -------------------------------------------------------------------------------------------- news
  const pace = () => (off() ? 10000 : document.hidden ? 60000 : S.open ? host.pollMs || 2000 : 10000);
  function again() {
    clearTimeout(S.timer);
    S.timer = setTimeout(poll, pace());
  }
  function pollSoon() {
    clearTimeout(S.timer);
    S.timer = setTimeout(poll, 50);
  }
  async function poll() {
    clearTimeout(S.timer);
    try {
      if (S.open) await (under && under.answers === S.answers ? under.done : drawPlace());
      else if (!off()) {
        const lib = await ask('workshop', {});
        const n = count(lib);
        if (n !== S.count || typeof host.onCount === 'function') {
          S.count = n;
          if (typeof host.onCount === 'function') host.onCount(n);
        }
      }
    } finally {
      again();
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) pollSoon();
  });
  // the dock closes on Escape, and the focus goes back to what opened it
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || ev.repeat || ev.defaultPrevented || !S.open || !S.params.request) return;
    if (document.querySelector('dialog[open]')) return;
    ev.preventDefault();
    host.go('/workshop');
  });

  // -------------------------------------------------------------------------------------------- the tip
  // Every long form that lives in a `title` is shown by one tip: on hover, on keyboard focus, on a tap of a mark that does
  // nothing else, and on a long press of a button or link (which then does not act). The sentence moves to `data-tip`
  // when it is first shown (so the browser's own tooltip does not double it) and stays the element's description.
  const tipEl = h('div', { class: 'ws-tip', role: 'tooltip', id: 'ws-tip', hidden: true });
  document.body.append(tipEl);
  /** Where the tip lives: the Workshop, the two recipe review pages, the bake-off's pick, the request sheet. */
  const TIP_SCOPE = '#workshop, .is-recipe, .is-pick, .ws-sheet, .rows.turns';
  const T = { holder: null, hover: 0, press: 0, long: false, touch: false, at: null, hid: 0 };
  /** A tip shows this long after the pointer rests on what it describes; at once while a tip shows or just hid (its neighbour's). */
  const TIP_WAIT = 120;
  const TIP_NEAR = 300;
  /** The widest a tip is: as wide as its words up to this. */
  const TIP_WIDE = 240;
  function tipOf(target) {
    const holder = target instanceof Element ? target.closest('[title],[data-tip]') : null;
    if (!holder || !holder.closest(TIP_SCOPE)) return null;
    const t = holder.getAttribute('title');
    if (t) {
      holder.setAttribute('data-tip', t);
      holder.removeAttribute('title');
      if (holder.getAttribute('aria-label') !== t && !holder.hasAttribute('aria-description')) holder.setAttribute('aria-description', t);
    }
    const text = holder.getAttribute('data-tip');
    return text ? { holder, text } : null;
  }
  function showTip(found) {
    // what it describes was drawn away while the tip waited: no tip at a stale place
    if (!found || !found.holder.isConnected) return hideTip();
    crossing = false;
    const reopened = T.holder !== found.holder;
    T.holder = found.holder;
    // in an open sheet the tip lives in it, above the sheet's backdrop
    const sheet = found.holder.closest('dialog[open]');
    const host = sheet || document.body;
    if (tipEl.parentNode !== host) host.append(tipEl);
    tipEl.textContent = '';
    // The estimate has one line per step. Preserve those breaks while still marking invisible controls.
    const estimate = found.holder.matches('[data-fk="create-cost"],[data-fk="create-earlier"],[data-fk="price"],.ws-price,.ws-rcost');
    const cost = estimate || found.holder.matches('[data-fk="details-cost"],.bc-way');
    tipEl.classList.toggle('is-cost', cost);
    tipEl.style.removeProperty('max-height');
    // Keep each amount beside its step, including mixed currencies and unpriced items.
    const itemized = estimate && found.text.includes('\t');
    tipEl.classList.toggle('is-itemized', itemized);
    tipEl.style.whiteSpace = estimate && !itemized ? 'pre-line' : '';
    if (itemized) {
      for (const line of found.text.split('\n')) {
        const split = line.indexOf('\t');
        tipEl.append(split === -1 ? h('div', null, K.vis(line))
          : h('div', { class: 'ws-tip-step' }, h('span', null, K.vis(line.slice(0, split))), h('b', null, K.vis(line.slice(split + 1)))));
      }
    } else tipEl.append(K.vis(found.text, estimate));
    tipEl.hidden = false;
    // A fresh explanation starts at its heading, even if the last list was scrolled midway.
    if (reopened) tipEl.scrollTop = 0;
    // Keep the Cost label beside its icon readable while the explanation is open.
    const r = (found.holder.closest('.bn-kv') || found.holder).getBoundingClientRect();
    const facts = found.holder.closest('.ws-kv');
    if (facts) {
      const area = facts.getBoundingClientRect();
      r.x = area.x;
      r.width = area.width;
    }
    const w = Math.min(estimate ? 308 : TIP_WIDE, innerWidth - 16);
    tipEl.style.maxWidth = w + 'px';
    const tw = tipEl.offsetWidth;
    const stacked = Boolean(found.holder.closest('.bc-receipt,.bc-panel>.insp-foot')) && innerWidth <= 900;
    if (cost && (stacked || (r.right + tw + 18 > innerWidth && r.left < tw + 18))) {
      const above = r.top - 16;
      const below = innerHeight - r.bottom - 16;
      if (facts && facts.getBoundingClientRect().bottom + tipEl.offsetHeight + 16 <= innerHeight) {
        r.height = facts.getBoundingClientRect().bottom - r.top;
      } else tipEl.style.maxHeight = Math.floor(Math.max(60, above, below)) + 'px';
    }
    const th = tipEl.offsetHeight;
    // on touch above the finger (it covers what is below it), else below where there is no room above
    if (T.touch && !cost) {
      tipEl.style.left = Math.round(Math.max(8, Math.min(innerWidth - tw - 8, r.left + r.width / 2 - tw / 2))) + 'px';
      tipEl.style.top = Math.round(r.top - th - 10 >= 8 ? r.top - th - 10 : Math.min(innerHeight - th - 8, r.bottom + 10)) + 'px';
      return;
    }
    // beside what it describes, on the side with room (never over the next rows of a list being walked); above or below
    // it only where neither side has room. In a row of controls (`data-tip-at`) under it (a bar at the top) or over it (a
    // row on the stage's lower edge), never beside it: there it would cover the controls next to it
    const top = Math.max(8, Math.min(innerHeight - th - 8, r.top + r.height / 2 - th / 2));
    let left;
    let y = top;
    const row = found.holder.closest('[data-tip-at]');
    // In the stacked view, Open request sits beside or below the price.
    const at = stacked ? 'above' : row?.getAttribute('data-tip-at');
    if (at === 'below') {
      left = Math.max(8, Math.min(innerWidth - tw - 8, r.left));
      y = r.bottom + 6 + th <= innerHeight - 8 ? r.bottom + 6 : Math.max(8, r.top - th - 6);
    } else if (at === 'above') {
      left = Math.max(8, Math.min(innerWidth - tw - 8, r.left + r.width / 2 - tw / 2));
      y = r.top - 6 - th >= 8 ? r.top - 6 - th : Math.min(innerHeight - th - 8, r.bottom + 6);
    } else if (r.right + 10 + tw <= innerWidth - 8) left = r.right + 10;
    else if (r.left - 10 - tw >= 8) left = r.left - 10 - tw;
    else {
      left = Math.max(8, Math.min(innerWidth - tw - 8, r.left + r.width / 2 - tw / 2));
      y = r.bottom + 8 + th <= innerHeight - 8 ? r.bottom + 8 : Math.max(8, r.top - th - 8);
    }
    tipEl.style.left = Math.round(left) + 'px';
    tipEl.style.top = Math.round(y) + 'px';
  }
  // A mouse can travel diagonally between any two points of the price and the breakdown.
  // Interpolate their bounds to test the corridor without putting an invisible layer over adjoining controls.
  function betweenCost(ev) {
    if (!T.holder || !tipEl.classList.contains('is-cost')) return false;
    const a = T.holder.getBoundingClientRect(), b = tipEl.getBoundingClientRect();
    const x = ev.clientX, y = ev.clientY;
    let start = 0, end = 1;
    for (const [from, to] of [[a.left - x, b.left - x], [x - a.right, x - b.right],
      [a.top - y, b.top - y], [y - a.bottom, y - b.bottom]]) {
      if (from > 0 && to > 0) return false;
      if (from > 0) start = Math.max(start, from / (from - to));
      if (to > 0) end = Math.min(end, from / (from - to));
    }
    return start <= end;
  }
  let crossing = false;
  function hideTip() {
    crossing = false;
    clearTimeout(T.hover);
    if (!tipEl.hidden) T.hid = Date.now();
    T.holder = null;
    tipEl.hidden = true;
    if (tipEl.parentNode !== document.body) document.body.append(tipEl);
  }
  /** What the element pressed is, for tipAction: a control, a cell that acts on its own, whether it has a tip. */
  // a recipe's card carries a focus mark (data-fk) but does not act: a tap inside it may show a tip
  const costTip = '[data-fk="details-cost"],[data-fk="create-cost"],[data-fk="create-earlier"],.ws-kv [data-fk="price"]';
  const pressed = (target, found) => {
    // These focus keys restore a reading position. Tapping one only shows the breakdown.
    const fk = !found?.holder.matches(costTip) && target.closest('[data-fk]');
    return { tip: Boolean(found), control: Boolean(target.closest('a[href],button,input,select,textarea,summary,label')), acts: Boolean(target.closest('[role="button"]') || fk) };
  };
  document.addEventListener('pointerover', (ev) => {
    if (ev.pointerType !== 'mouse' || !(ev.target instanceof Element)) return;
    T.touch = false;
    clearTimeout(T.hover);
    const found = tipOf(ev.target);
    if (tipEl.contains(ev.target) || found?.holder === T.holder) {
      crossing = false;
      return;
    }
    if (crossing && betweenCost(ev)) return;
    if (!found) {
      // Redrawing an unrelated tab under a stationary pointer must not dismiss a keyboard explanation.
      if (T.holder && !T.holder.contains(ev.target) && !T.holder.matches(':focus-visible')) hideTip();
      return;
    }
    if (!tipEl.hidden || Date.now() - T.hid < TIP_NEAR) return showTip(found);
    T.hover = setTimeout(() => showTip(found), TIP_WAIT);
  });
  document.addEventListener('pointerout', (ev) => {
    if (ev.pointerType !== 'mouse' || !T.holder) return;
    const within = (n) => n instanceof Node && (T.holder.contains(n) || tipEl.contains(n));
    if ((crossing || within(ev.target)) && !within(ev.relatedTarget)) {
      if (ev.relatedTarget && betweenCost(ev)) crossing = true;
      else hideTip();
    }
  });
  // Restore focus to the same cost after a refresh, keeping its explanation dismissed until focus leaves.
  const costKey = (el) => [S.params.request, el.getAttribute('data-fk'), el.getAttribute('data-tip')].join(':');
  let dismissedCost = '';
  document.addEventListener('focusin', (ev) => {
    const el = ev.target instanceof Element ? ev.target : null;
    clearTimeout(T.hover);
    if (!el?.matches(costTip) || (el.hasAttribute('data-tip') && dismissedCost !== costKey(el))) dismissedCost = '';
    if (!el || T.touch || !el.matches(':focus-visible') || dismissedCost) return;
    const found = tipOf(el);
    // the focused thing's own sentence, or the one of what holds it (a gutter's run, a rail's option, a row)
    if (found) showTip(found);
    else hideTip();
  });
  document.addEventListener('focusout', () => {
    if (!T.touch) hideTip();
  });
  document.addEventListener('pointerdown', (ev) => {
    clearTimeout(T.hover);
    T.touch = ev.pointerType === 'touch' || ev.pointerType === 'pen';
    T.long = false;
    clearTimeout(T.press);
    // on touch the next tap anywhere closes a tip; with a pointer, a press outside what it describes
    if (ev.target instanceof Node && tipEl.contains(ev.target)) return;
    if (T.holder && (T.touch || !(ev.target instanceof Element && T.holder.contains(ev.target)))) hideTip();
    if (!T.touch || !(ev.target instanceof Element)) return;
    const target = ev.target;
    T.at = { x: ev.clientX, y: ev.clientY };
    const found = tipOf(target);
    if (!found || L.tipAction(pressed(target, found), 'long') !== 'tip') return;
    T.press = setTimeout(() => {
      T.long = true;
      showTip(found);
    }, 500);
  }, true);
  document.addEventListener('pointermove', (ev) => {
    if (crossing && ev.pointerType === 'mouse') {
      clearTimeout(T.hover);
      // Crossing a nearby status on the way to the breakdown should show it only if the pointer rests.
      const next = tipOf(ev.target);
      if (!betweenCost(ev)) hideTip();
      if (next) T.hover = setTimeout(() => showTip(next), TIP_WAIT);
    }
    if (T.at && Math.hypot(ev.clientX - T.at.x, ev.clientY - T.at.y) > 10) clearTimeout(T.press);
  }, true);
  document.addEventListener('pointercancel', () => clearTimeout(T.press), true);
  document.addEventListener('pointerup', () => clearTimeout(T.press), true);
  document.addEventListener('contextmenu', (ev) => {
    if (T.touch && T.long) ev.preventDefault();
  }, true);
  document.addEventListener('click', (ev) => {
    if (!T.touch || !(ev.target instanceof Element)) return;
    // A tap in the breakdown must never select an option underneath it.
    if (tipEl.contains(ev.target)) {
      ev.preventDefault();
      ev.stopPropagation();
      hideTip();
      return;
    }
    // a long press showed the tip: the press does not act
    if (T.long) {
      T.long = false;
      ev.preventDefault();
      ev.stopPropagation();
      return;
    }
    const found = tipOf(ev.target);
    if (found && L.tipAction(pressed(ev.target, found), 'tap') === 'tip') {
      ev.preventDefault();
      ev.stopPropagation();
      showTip(found);
    }
  }, true);
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') clearTimeout(T.hover);
    // Retire the field hint as editing starts, including caret movement before the first input.
    if (ev.target instanceof Element && ev.target.closest('.bc-main') &&
        (ev.key.length === 1 || /^(Arrow(Left|Right|Up|Down)|Home|End|Backspace|Delete|Enter)$/.test(ev.key))) {
      clearTimeout(T.hover);
      if (T.holder?.contains(ev.target)) hideTip();
    }
    if ((ev.key === 'PageUp' || ev.key === 'PageDown') && T.holder?.matches(':focus-within') && tipEl.classList.contains('is-cost') && tipEl.scrollHeight > tipEl.clientHeight) {
      ev.preventDefault();
      // Overlap by a full step so a wrapped name can be read on at least one of the two pages.
      const overlap = Math.max(32, ...Array.from(tipEl.querySelectorAll('.ws-tip-step'), row => Math.ceil(row.getBoundingClientRect().height)));
      tipEl.scrollTop += (ev.key === 'PageUp' ? -1 : 1) * Math.max(1, tipEl.clientHeight - overlap);
      return;
    }
    if (ev.key === 'Escape' && T.holder?.matches(costTip)) {
      if (T.holder.matches(':focus')) dismissedCost = costKey(T.holder);
      // Escape dismisses the breakdown first. A second Escape can leave the request.
      if (S.params.request) ev.preventDefault();
    }
    // A keyboard can take over from the pen or a long press without a mouse click.
    if (T.touch && /^(Tab|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Home|End|Escape)$/.test(ev.key)) {
      clearTimeout(T.press);
      T.touch = false;
      T.long = false;
      hideTip();
    }
    if (ev.key === 'Escape' && !tipEl.hidden) hideTip();
  }, true);
  // a redraw that took away what a tip describes takes the tip away with it
  new MutationObserver(() => {
    if (T.holder && !T.holder.isConnected) hideTip();
  }).observe(document.body, { childList: true, subtree: true });
  window.addEventListener('scroll', (ev) => {
    if (tipEl.hidden || ev.target === tipEl) return;
    // A partially visible method can still be under the pointer while its centre is behind the footer.
    const row = T.holder;
    if (row?.matches('.bc-way,.bc .ws-pick,.bc .ws-pchip,' + costTip) && row.matches(':focus-within,:hover')) {
      const r = row.getBoundingClientRect();
      const pane = row.closest('[role="tabpanel"]')?.getBoundingClientRect();
      const top = Math.max(r.top, pane?.top ?? 0), bottom = Math.min(r.bottom, pane?.bottom ?? innerHeight);
      if (top < bottom && row.contains(document.elementFromPoint(r.left + r.width / 2, (top + bottom) / 2))) return showTip(tipOf(row));
    }
    hideTip();
  }, { passive: true, capture: true });

  // Older asset and run addresses still open the corresponding record. No preference can change the route.
  function parse(whole) {
    const at = whole.indexOf('?');
    const query = new URLSearchParams(at < 0 ? '' : whole.slice(at + 1));
    const path = at < 0 ? whole : whole.slice(0, at);
    const segs = path.split('/').filter(Boolean).map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return null;
      }
    });
    if (segs.some((s) => s === null)) return null;
    if (!segs.length) return { place: 'library', params: {} };
    if (segs.length === 1 && segs[0] === 'runs') return { place: 'runs', params: { ...(query.get('show') ? { show: query.get('show') } : {}), ...(query.get('view') === 'all' ? { view: 'all' } : {}) } };
    if (segs[0] === 'recipes' && segs.length <= 2) return { place: 'create', params: {} };
    if (segs.length === 2 && segs[0] === 'request') return { place: 'library', params: { request: segs[1] } };
    if (segs[0] === 'thing' && segs[1]) {
      if (segs.length === 4 && segs[2] === 'request') return { place: 'library', params: { request: segs[3] } };
      if (segs.length === 4 && segs[2] === 'run') return { place: 'bench', params: { id: segs[1], run: segs[3] } };
      if (segs.length === 2 || (segs.length === 3 && segs[2] === 'brief') || (segs.length === 4 && segs[2] === 'compare')) {
        return { place: 'bench', params: { id: segs[1] } };
      }
    }
    if (segs[0] === 'bench' && segs[1] === 'new' && segs.length <= 3) return { place: 'create', params: segs[2] ? { recipe: segs[2] } : {} };
    // a run by its id alone (an agent's link to its review): its thing is found when it loads
    if (segs[0] === 'bench' && segs[1] === 'run' && segs.length === 3 && segs[2]) return { place: 'bench', params: { id: '', run: segs[2] } };
    if (segs[0] === 'bench' && segs[1]) {
      if (segs.length === 2) return { place: 'bench', params: { id: segs[1] } };
      if (segs.length === 4 && segs[2] === 'run') return { place: 'bench', params: { id: segs[1], run: segs[3] } };
    }
    return null;
  }
  /** The Workshop's frame, put in the page the first time it opens. */
  let built = false;
  function build() {
    if (built) return;
    built = true;
    fill(root, h('div', { class: 'ws' }, bar, el.offNote, el.page, el.dock, el.bench, el.create, toastBox, sayEl));
  }
  // the header link's count at once, not after the first wait
  pollSoon();

  return {
    open(path) {
      build();
      const p = parse(path);
      if (!p) return false;
      returnTo = p.place === 'library' && assetVisit && history.state?.workshopEntry === assetVisit.entry
        ? { ...assetVisit, previous: document.activeElement } : null;
      if (returnTo) assetVisit = null;
      const was = S.place + (S.params.id || '');
      if (p.params.request && !S.params.request) {
        S.focusBack = focusKey(document.activeElement);
        // A receipt replaces the composer. Close returns to the saved request in the queue.
        if (S.place === 'create' && p.place === 'library') {
          assets.show = 'agent';
          assets.type = '';
          assets.query = '';
          drawnLib = '';
          S.focusBack = 'a[data-wait="request"][href="#/workshop/request/' + CSS.escape(p.params.request) + '"]';
        }
      }
      if (p.place === 'create' && path.startsWith('/recipes')) {
        window.history.replaceState(null, '', '#/workshop/bench/new');
      } else if (p.place === 'bench' && p.params.id && path.startsWith('/thing/')) {
        window.history.replaceState(null, '', thingHref(p.params.id, p.params.run ? '/run/' + encodeURIComponent(p.params.run) : ''));
      }
      if (p.place === 'library') delete S.answers['objects?'];
      S.place = p.place;
      S.params = p.params;
      const first = !S.open;
      S.open = true;
      root.hidden = false;
      document.title = (S.place === 'bench' ? 'Bench' : S.place === 'create' ? 'Agent Chat' : 'Workshop') + ' · ' + host.title();
      if (first || was !== S.place + (S.params.id || '')) window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      drawBar();
      drawPlace().finally(again);
      return true;
    },
    close() {
      if (!S.open) return;
      S.open = false;
      root.hidden = true;
      fill(el.dock);
      showBench(null);
      hideTip();
      drawnFor = '';
      S.dockFor = null;
      again();
    },
    isOpen: () => S.open,
    /** A pick or approval opens directly at its waiting step. */
    benchOf(review) {
      const m = /^(?:result|take)-(\d{8}t\d{9}z-[0-9a-f]{6})(?:-|$)/.exec(review);
      return m ? '/workshop/bench/run/' + m[1] : null;
    },
    waiting: () => S.count,
    poll,
    hooks: () => ({ place: () => S.place, drawn: () => S.drawn }),
  };
};
