// The bench's create screen (benchCreate): a brief and linked assets sent to the agent. A specific recipe
// opens its stages across the strip row with the stage it starts at flagged, what will be made
// on the stage (its frame at its size, the brief, the references; or, starting at a later stage, a drop zone for each
// file that stage reads), and a panel with the recipe's setup and the context the run will read. Make sends one run
// request; the screen follows it to its run's bench once the agent's reply names the run. Its logic (createLogic) is
// tested in Node. It ships into the Home page as source text beside ./bench.page.mjs; ./workshop.page.mjs opens it at
// `#/workshop/bench/new[/<recipe>]`; bench-create.page.d.mts declares its types, ./bench-style.mts its styles. Every text
// goes in with textContent. The page only asks: nothing runs or spends here. Its logic is ./bench-create-logic.page.mjs.

/**
 * The create screen in the Workshop's context `X`; `P` holds its logic, the bench's, a field of the request sheet and the
 * answers it reads. Its draft is kept in the kit's store, so a reload keeps it; Make clears it.
 */
export const benchCreate = function benchCreate(X, P) {
  'use strict';
  const { K, L } = X;
  const { h, fill, ic } = K;
  const C = P.logic;
  // An interrupted send keeps its ID in this tab. A check with that ID can never create a request.
  const origin = document.getElementById('workshop')?.getAttribute('data-receipts');
  const attempts = new Map();
  const slot = (d) => ['pixelriver:request', origin, d.recipe, d.from ? 'rerun' : 'new'].join(':');
  function pending(d) {
    const key = slot(d);
    if (!attempts.has(key)) {
      try {
        const id = sessionStorage.getItem(key);
        if (id?.startsWith(origin + '.') && /^[a-f0-9]{32}\.[a-f0-9]{32}$/.test(id)) attempts.set(key, { id });
      } catch { /* In a tab without storage, checks last until the page closes. */ }
    }
    return attempts.get(key);
  }
  function remember(d, attempt) {
    const key = slot(d);
    if (attempt) attempts.set(key, attempt);
    else attempts.delete(key);
    try {
      if (attempt) sessionStorage.setItem(key, attempt.id);
      else sessionStorage.removeItem(key);
    } catch { /* Keep the in-memory entry. */ }
  }
  // An in-flight request can outlive the form that launched it. Only its ID goes to session storage.
  let delivery = null;
  let recent = null;
  const DRAFT_KEY = 'pixelriver:bench-draft';
  const RERUN_KEY = 'pixelriver:bench-reruns';
  const BRIEF_KEY = 'pixelriver:bench-brief';
  const MOD = /Mac|iPhone|iPad/.test(navigator.platform || '') ? '⌘' : 'Ctrl';
  const S = {
    open: false, draft: null, recipes: [], recipe: null, tiled: false, stages: [], fits: {}, tab: 'setup', sending: false, sent: null, listening: null, keys: {},
    /** The address's recipe last read: a change of it switches the draft's. */
    asked: '', guide: null, excluded: new Set(),
  };
  const el = {
    root: h('form', { class: 'bn app bc', 'data-create': '', novalidate: true, autocomplete: 'off' }),
    top: h('header', { class: 'bn-top shell-top' }),
    tools: h('div', { class: 'bn-tools' }),
    strip: h('div', { class: 'bn-strip bc-strip', role: 'group', 'aria-label': 'Start at' }),
    stage: h('main', { class: 'bn-stage bc-stage', 'aria-label': 'What it makes' }),
    view: h('div', { class: 'bc-view' }),
    frame: h('div', { class: 'bc-framebox' }),
    facts: h('p', { class: 'bn-facts' }),
    file: h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,.glb,model/gltf-binary', hidden: true, 'data-fk': 'create-file', tabindex: '-1', 'aria-hidden': 'true' }),
  };
  // the panel: the shared notes panel's shell (its tab row, one pane, the foot), as the bench's and the Play window's
  const NP = P.notes(K);
  const shell = NP.shell({ name: 'bc', label: 'Setup and context', tabsLabel: 'Panel', onTab: (id) => setTab(id) });
  const pane = shell.pane(['setup', 'context', 'notes'], 'bc-pane');
  pane.classList.add('bc-pane');
  shell.el.classList.add('bn-panel', 'bc-panel');
  // the ruler and grid over the frame and a picture brought, their controls at the strip row's end (as the bench's)
  const AV = P.artViewer();
  const CK = P.colourKit();
  // Tile for a picture brought (this screen's own, never kept): offered while one on the stage can be seen tiled
  const brought = () => [...el.stage.querySelectorAll('.bc-gotpic .av-mk img')].filter((i) => i instanceof HTMLImageElement);
  const repeatCtl = {
    offered: () => brought().some((i) => i.complete && AV.repeatOffered({ w: i.naturalWidth, h: i.naturalHeight })),
    on: () => S.tiled,
    toggle: () => {
      S.tiled = !S.tiled;
      AV.marksChanged();
    },
  };
  const marksCtl = AV.controls(K, { grid: false, scale: () => null, repeat: repeatCtl });
  const vtools = h('div', { class: 'bn-vtools' }, marksCtl.el);
  fill(el.tools, el.strip, h('span', { class: 'grow' }), vtools);
  fill(el.stage, el.view, el.facts, el.file);
  fill(el.root, el.top, el.tools, el.stage, shell.el);

  // Switching workspaces detaches the form. Keep the last text field and its caret for Back.
  let lastField = null;
  el.root.addEventListener('focusin', (ev) => {
    const ctl = ev.target;
    if ((ctl instanceof HTMLInputElement || ctl instanceof HTMLTextAreaElement) && ctl.closest('[data-field]') && ctl.selectionStart !== null) lastField = ctl;
  });
  function restoreField() {
    if (!lastField || !lastField.id || S.sent || document.activeElement !== document.body) return;
    const ctl = el.root.querySelector('#' + CSS.escape(lastField.id));
    if ((ctl instanceof HTMLInputElement || ctl instanceof HTMLTextAreaElement) && ctl.getClientRects().length && ctl.value === lastField.value) {
      const { selectionStart, selectionEnd } = lastField;
      ctl.focus();
      ctl.setSelectionRange(selectionStart, selectionEnd);
    }
  }

  // A revision and a standalone asset can use the same recipe. Older versions stored both in one book.
  let book = null;
  let reruns = null;
  // Reload shared drafts after another tab writes. Keep failed saves in this tab alone.
  // Opening one of those drafts must never write it over a newer one in another tab.
  const unsaved = new Map();
  const draftKey = (id, revision) => (revision ? RERUN_KEY : DRAFT_KEY) + ':' + id;
  const draftFor = (id, revision) => unsaved.get(draftKey(id, revision)) ||
    C.draftIn(revision ? reruns : book, id);
  let localBrief = null;
  // A quota can clear between input and change. Retry only the exact failed edit,
  // and only while the shared value has stayed untouched.
  let failedWrite = null;
  function persist(key, value) {
    const saved = K.store.set(key, value);
    failedWrite = saved ? null : { key, draft: S.draft, previous: JSON.stringify(K.store.get(key)) };
    return saved;
  }
  function warnLocal() {
    X.say('Draft only in this tab. Keep it open.', true, { icon: 'alert' });
  }
  window.addEventListener('storage', (ev) => {
    if (!ev.key || ev.key === failedWrite?.key) failedWrite = null;
    if (!ev.key || ev.key === DRAFT_KEY || ev.key === RERUN_KEY) book = null;
  });
  function readBooks() {
    if (book) return;
    const old = C.readBook(K.store.get(DRAFT_KEY));
    book = old;
    reruns = C.readBook(K.store.get(RERUN_KEY));
    for (const id of Object.keys(old.drafts)) {
      const d = old.drafts[id];
      if (!d.from) continue;
      if (!Object.hasOwn(reruns.drafts, id)) {
        reruns = { ...C.keepIn(reruns, d), last: reruns.last || (id === old.last ? id : null) };
      }
      book = C.dropFrom(book, id);
    }
    if (book !== old) {
      K.store.set(RERUN_KEY, reruns);
      K.store.set(DRAFT_KEY, book);
    }
  }
  const save = () => {
    if (!S.draft.recipe) {
      const text = { inputs: S.draft.inputs, refs: S.draft.refs, excluded: [...S.excluded] };
      const saved = persist(BRIEF_KEY, text);
      if (!saved && !localBrief) warnLocal();
      localBrief = saved ? null : text;
      return;
    }
    readBooks();
    const key = S.draft.from ? RERUN_KEY : DRAFT_KEY;
    const entry = draftKey(S.draft.recipe, S.draft.from);
    const next = C.keepIn(S.draft.from ? reruns : book, S.draft);
    if (!persist(key, next)) {
      if (!unsaved.has(entry)) warnLocal();
      unsaved.set(entry, S.draft);
      return;
    }
    unsaved.delete(entry);
    if (S.draft.from) {
      reruns = next;
      return;
    }
    book = next;
    standalone();
  };
  function standalone() {
    if (reruns.last) {
      reruns = { ...reruns, last: null };
      K.store.set(RERUN_KEY, reruns);
    }
  }
  const setDraft = (d) => {
    if (S.draft?.start !== d.start || S.draft?.recipe !== d.recipe) resetFiles();
    S.draft = d;
    save();
    if (S.recipe && S.recipe.id === d.recipe && !S.sent && S.open) {
      costAsk();
      drawFoot();
    }
  };
  // the request Make sent and the draft it was, kept until its run opens (or another draft starts): a reload shows it
  // again and follows it on
  const SENT_KEY = 'pixelriver:bench-sent';
  const keepSent = () => K.store.set(SENT_KEY, S.sent && S.draft ? { request: S.sent, draft: S.draft, pricedTools: true } : null);
  /** The sent request a reload finds for the recipe in the address, else null. */
  function sentKept(want) {
    const k = K.store.get(SENT_KEY);
    if (!k || !k.request || typeof k.request.n !== 'number' || !k.draft || k.draft.recipe !== want) return null;
    // An unsent draft saved by another tab takes precedence over this receipt.
    const drafts = (k.draft.from ? reruns : book).drafts;
    if (Object.hasOwn(drafts, want) && JSON.stringify(C.readDraft(drafts[want])) !== JSON.stringify(C.readDraft(k.draft))) return null;
    // Earlier saved estimates did not include the Custom tool.
    if (!k.pricedTools && want === 'custom' && !k.request.price?.steps?.length) k.request.price = null;
    return k;
  }
  const recipeNow = () => S.recipe;
  /** A recipe's title as shown: as written; a captured recipe's (the brief it was captured from) its first letter raised. */
  const titleOf = (x) => (typeof x.title === 'string' && x.title ? (x.captured ? L.cap(x.title) : x.title) : x.id);
  const presets = () => (S.recipe ? L.presetOrder(S.recipe.presets) : []);
  /** The way a recipe runs by: the draft's, else the recipe's first. */
  const presetOf = (r) => {
    const ps = L.presetOrder(r.presets);
    const name = S.draft.preset || L.presetFirst(ps, null);
    return ps.find((p) => p.name === name) || ps[0] || null;
  };
  const presetNow = () => (S.recipe ? presetOf(S.recipe) : null);
  // Quote, send and Context use the same options. Keep the original draft for switching back and checking delivery.
  const methodDraft = (draft) => C.forMethod(draft, presetNow(), S.sent?.set);
  const method = (p) => p && [p.name, p.ready, p.cost?.cost, p.cost?.services, p.cost?.steps, p.uses.map(u => [u.service, u.state]),
    p.stages.flatMap(g => g.steps.filter(s => s.ways.length && !s.off).map(s => [s.id, s.here, s.ways.find(w => w.here)?.ready]))];
  const stageNow = () => C.startStage(S.stages, S.draft.start);
  /** The step the run's takes are asked of and the recipe's number, where the run starts at the stage that makes them. */
  const takesNow = () => {
    const p = presetNow();
    const st = stageNow();
    if (!p || !st) return null;
    const takes = C.takesAt(p.stages, st.stage);
    // The painted preset keeps its take count even when no image service can supply the option rail.
    if (!takes && S.recipe.id === 'sprite' && st.step === 'paint' && p.variants.paint === 'image' && typeof p.takes === 'number' && p.takes > 1) return { step: st.step, most: p.takes };
    return takes;
  };
  /** The stage that picks without asking: a run of one take, asked here. */
  const pickSkipped = () => {
    const tk = takesNow();
    const p = presetNow();
    return tk && S.draft.takes === 1 && p ? C.pickStage(p.stages) : null;
  };
  const atFirst = () => !S.stages.length || stageNow() === S.stages[0];
  const model = () => L.sheetFields(S.recipe ? S.recipe.inputs : []);
  const makeNow = () => (fileWork.size ? { on: false, why: 'Adding files…' } : S.sending ? { on: false, why: 'Sending' } : X.off() ? { on: false, why: 'Home has stopped' } : cost.problem ? { on: false, why: cost.problem } : C.makeState(stageNow(), S.draft, S.fits, S.recipe ? S.recipe.inputs : []));
  /** What a way or a recipe costs as the dry run reckoned it (its `cost`): one of the three states; null where it was not reckoned. */
  const costOf = (x) => (x ? L.wayCost(x.cost) : null);
  /** A cost from the services alone (a shelf with no reckoning): free or can spend. */
  const costByUses = (p) => {
    const names = p ? p.uses.filter((u) => u.paid).map((u) => u.name) : [];
    const m = L.costMark(Boolean(p && p.paid), names);
    return { ...m, state: m.paid ? 'can-spend' : 'free', own: false, names: m.paid ? names : [] };
  };
  /**
   * What this plan can spend as Home reckons it (`api/workshop-cost`, the fields Make would send, its note and name left
   * out), asked again whenever the plan changes: the recipe, the way, the start, a picture brought, a skip, Stop here.
   */
  let methods = '';
  const cost = { key: '', got: null, price: null, needsSetup: null, waiting: false, timer: 0, revision: 0, offer: '', failed: false, problem: '' };
  function clearCost() {
    clearTimeout(cost.timer);
    cost.key = '';
    cost.offer = '';
    cost.failed = false;
    cost.problem = '';
    cost.got = null;
    cost.price = null;
    cost.needsSetup = null;
    cost.waiting = false;
    cost.revision++;
  }
  function costAsk() {
    if (!S.draft || !S.draft.recipe || S.sent || !S.recipe) return;
    const f = C.requestFields(methodDraft(S.draft), S.stages, takesNow());
    delete f.note;
    delete f.name;
    const key = JSON.stringify([f, methods, method(presetNow()), S.recipe.cost?.services, S.recipe.uses.map(u => [u.service, u.state])]);
    if (key === cost.key) return;
    // A different method or starting stage can change a free plan into a paid one.
    clearCost();
    cost.key = key;
    const revision = cost.revision;
    cost.timer = window.setTimeout(async () => {
      const got = await P.cost(f);
      if (revision !== cost.revision || !S.draft || S.sent || !el.root.isConnected) return;
      // An incomplete plan or failed lookup must not fall back to the previous estimate.
      // A missing field can still use normal server validation. An empty offer can never save a complete run.
      cost.offer = got && 'offer' in got && typeof got.offer === 'string' && /^[a-f0-9]{64}$/.test(got.offer) ? got.offer : '';
      if (got && 'methods' in got && got.methods && got.methods !== methods) {
        cost.waiting = true;
        cost.failed = true;
        cost.got = 'unpriced';
        drawFoot();
        return;
      }
      if (cost.offer && got && 'price' in got) {
        cost.price = got.price;
        cost.needsSetup = got.needsSetup;
        drawMethods();
      }
      if (got && 'refused' in got && got.field) {
        const md = model();
        if ([...md.groups.flatMap((g) => g.fields), ...md.more].some((f) => f.name === got.field && (f.control === 'list' || f.control === 'toggles'))) cost.problem = got.refused;
      }
      cost.failed = !got || (!('cost' in got) && !('refused' in got));
      cost.got = got && 'cost' in got ? L.wayCost(got.cost) || 'unpriced' : 'unpriced';
      drawFoot();
    }, 150);
  }
  /** Never carry a previous plan's estimate across a pending lookup. */
  function costNow() {
    if (S.draft.recipe === 'custom' && !S.draft.inputs.tool?.trim()) return { state: 'unpriced', text: 'Enter a tool to check cost' };
    if (cost.waiting) return { state: 'checking', text: 'Waiting for current methods…' };
    if (!cost.got) return { state: 'checking', text: 'Checking cost…' };
    if (cost.problem) return { state: 'unpriced', problem: true, text: cost.problem };
    if (cost.got === 'unpriced') return { state: 'unpriced', paid: true, text: 'Cost unknown' };
    const c = cost.got;
    if (c.paid && cost.price) {
      const priced = L.receiptCost(cost.price, X.now());
      if (priced.state === 'can-spend') return priced;
    }
    return { ...c, text: c.paid ? (c.names.length ? c.names.join(', ') + ' · ' : '') + 'Cost unknown'
      : c.own ? 'Agent’s own tool · No charge' : 'Free' };
  }
  const unknownView = () => ({ title: 'Earlier ' + titleOf(S.recipe), quote: { state: 'unpriced', text: 'Cost unknown', paid: true } });
  function quoteLine(c, label = '', earlier = false, shareWarning = false) {
    // Keep the reading position through a pending quote. A plain total needs no extra Tab stop.
    const tip = c.state === 'free' ? null : c.long || null;
    const approval = !shareWarning && (c.paid || c.state === 'checking') ? 'Spending needs approval in Agent Chat.' : '';
    return h('div', { class: label ? 'bc-identified' : null, id: earlier ? 'bc-earlier' : 'bc-estimate', role: 'status', 'data-fk': earlier ? 'create-earlier' : 'create-cost', 'data-cost': c.state,
      tabindex: tip ? '0' : '-1', 'data-tip': tip, 'aria-description': tip,
      'aria-label': label ? [label, c.text, approval].filter(Boolean).join(' ') : null },
      label ? h('span', { class: 'bc-owner', text: label }) : null,
      c.problem ? h('b', { class: 'bc-needed', text: c.text }) : h('div', { class: 'bc-costline' }, c.paid ? X.paidMark() : null, h('b', { text: c.text })),
      approval ? h('div', { class: 'bc-costline', text: approval }) : null);
  }
  function receipt(q, previous = false) {
    if (!['sent', 'seen', 'asked', 'running'].includes(q.state)) return h('span', { text: 'Request ' + q.n });
    const cost = previous ? L.receiptCost(q.price, X.now()) : null;
    const detail = cost ? (q.recipeTitle || L.cap(q.recipe)) + ' · ' + cost.text : '';
    return h('a', { class: 'btn btn-sm' + (previous ? ' bc-last' : ''), 'data-fk': 'create-receipt',
      'aria-describedby': previous ? null : 'bc-estimate', href: '#/workshop/request/' + q.n,
      'aria-label': previous ? 'Open request ' + q.n + ' · ' + detail + (cost.paid ? '. Spending needs approval in Agent Chat.' : '') : null },
      'Open request ' + q.n, previous ? h('span', { text: '· ' + detail }) : null, ic('right', 14));
  }
  /** The cost's mark: the coin where it can spend, else its word ("free", "own tool"). */
  const costMarkEl = (c) => c.paid ? h('span', { class: 'bc-paid' }, X.paidMark())
    : h('span', { class: 'bc-cost' + (c.own ? ' is-own' : ''), title: c.long, text: L.COST_WORDS[c.state] });

  // -------------------------------------------------------------------------------------------- the top bar
  let markEl = null;
  function drawTop() {
    costAsk();
    drawFoot();
    const r = recipeNow();
    const key = JSON.stringify([S.draft.recipe, r ? r.id : null, recent?.n, X.off(), P.host.title()]);
    if (key === S.keys.top) return;
    S.keys.top = key;
    markEl = markEl || h('span', { class: 'bn-logo', 'aria-hidden': 'true' }, P.host.mark());
    K.keepFocus(el.top, () => fill(el.top,
      h('div', { class: 'shell-id bn-id' }, h('a', { class: 'bn-home', href: '#/', title: 'Home', 'aria-label': 'Home' }, markEl), h('span', { class: 'shell-title', text: P.host.title() }), h('span', { class: 'stamp', text: 'WORKSHOP' })),
      h('div', { class: 'bn-mid bc-mid' },
        h('a', { class: 'btn btn-quiet bn-back', href: '#/workshop', 'data-fk': 'create-library', 'aria-label': 'Assets' }, ic('left', 13), h('span', { class: 'bn-l', text: 'Assets' })),
        S.draft.recipe ? h('a', { class: 'btn btn-quiet bc-new', 'data-fk': 'create-new', href: '#/workshop/bench/new' }, ic('plus', 13), 'New request') : null,
        recent ? receipt(recent, true) : null)));
  }
  /** A freeform request has its own draft. No recipe or revision fields are carried into it. */
  function startAgain() {
    resetFiles();
    recent = null;
    lastField = null;
    clearCost();
    briefError.hidden = true;
    S.sent = null;
    keepSent();
    S.tab = 'setup';
    const stored = localBrief || K.store.get(BRIEF_KEY);
    const saved = C.readDraft(stored);
    S.excluded = new Set(Array.isArray(stored?.excluded) ? stored.excluded.filter((v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)).slice(-24) : []);
    S.guide = null;
    S.draft = { ...C.freshDraft(null, null), inputs: saved.inputs, refs: saved.refs };
    S.recipe = null;
    S.stages = [];
    S.keys = {};
    S.asked = '';
    loading();
  }
  // -------------------------------------------------------------------------------------------- the strip
  /** What a stage's menu offers (C.chips' `choices`): each its words, its icon, its mark on the chip, and its words made. */
  const CHOICES = {
    start: { words: 'Start here', icon: 'play', made: 'the run starts here' },
    skip: { words: 'Skip', icon: 'next', made: 'skipped' },
    stop: { words: 'Stop here', icon: 'stop', made: 'the run stops here' },
    // no choice: the pick its source leaves one take for, made without asking (a mark of its own, never a skip's)
    auto: { words: 'Picked for you', icon: 'bolt', made: 'one take: picked without asking' },
  };
  function drawStrip() {
    const list = C.chips(S.stages, S.draft);
    // the pick passes without asking where its source makes one take (the way's own, or one asked for): struck by that
    // rule, not by a choice
    const ruled = C.ruledPick(S.stages, pickSkipped());
    const key = JSON.stringify([list, Boolean(S.sent), ruled]);
    if (key === S.keys.strip) return;
    S.keys.strip = key;
    // a recipe of one stage has nothing to choose along it: no strip
    el.strip.hidden = list.length < 2;
    if (list.length < 2) return fill(el.strip);
    const items = [];
    list.forEach((c, i) => {
      // the line between two stages runs on through a skipped one
      if (i) items.push(h('span', { class: 'bn-join' + (c.after ? ' is-after' : ''), 'aria-hidden': 'true' }));
      const mark = S.sent ? (c.start ? 'now' : c.before ? 'skip' : 'not') : c.before ? 'skip' : 'not';
      const choices = S.sent ? [] : c.choices;
      // one small mark for what was chosen on the stage: the start, a skip, the stop
      const rule = c.id === ruled && !c.before && !c.after;
      const made = c.start && !S.sent ? 'start' : c.skipped ? 'skip' : rule ? 'auto' : c.stop ? 'stop' : null;
      const says = [c.start ? CHOICES.start.made : null, c.skipped ? CHOICES.skip.made : null, rule ? 'one take: picked without asking' : null, c.stop ? CHOICES.stop.made : null, c.after ? 'not run: the run stops before it' : null, c.before ? 'before the start' : null].filter(Boolean);
      const long = c.title + (says.length ? ': ' + says.join(', ') : '');
      const can = choices.filter((k) => k.can);
      const chip = h('button', {
        class: 'bn-chip bc-chip m-' + mark + (c.start ? ' is-start' : '') + (c.skipped ? ' is-skip' : '') + (rule ? ' is-rule' : '') + (c.stop ? ' is-stop' : '') + (c.after ? ' is-after' : '') + (can.length ? '' : ' no-choice'),
        type: 'button', 'data-chip': c.id, 'data-fk': 'create-stage-' + c.id, 'data-made': made, 'data-rule': rule ? 'one-take' : null, 'aria-label': long, 'aria-current': c.start ? 'step' : null, 'aria-haspopup': choices.length ? 'menu' : null,
        'aria-expanded': choices.length ? 'false' : null, 'aria-keyshortcuts': choices.length ? 'ArrowDown ArrowUp' : null, 'aria-disabled': can.length ? null : 'true',
        title: rule ? 'Picked for you: one take' : null, tabindex: c.start ? '0' : '-1',
        // Only a different start is a shortcut. A press on the current start must never stop the run.
        on: { click: (ev) => {
          const first = choices[0];
          if (!first) return;
          if (first.id !== 'start' || first.on || !first.can || (ev.target instanceof Element && ev.target.closest('.bc-caret'))) return openMenu(chip);
          choose(c, first);
        } },
      },
        made ? h('span', { class: 'bc-flag f-' + made, 'aria-hidden': 'true' }, ic(CHOICES[made].icon, 9)) : h('span', { class: 'bn-mark m-' + mark, 'aria-hidden': 'true' }),
        h('span', { class: 'bn-cname', text: c.title }),
        choices.length ? h('span', { class: 'bc-caret', 'aria-hidden': 'true' }, ic('down', 10)) : null);
      // The stage's menu under it on hover, Down or a press of its caret. A choice that cannot
      // be made a row of its words and why (no press); the one made checked (made again, it is undone)
      const menu = choices.length ? h('span', { class: 'bc-menu', role: 'menu', 'aria-label': c.title }, choices.map((k) => (k.can ? h('button', {
        class: 'bc-mi' + (k.on ? ' is-on' : ''), type: 'button', role: 'menuitemcheckbox', 'aria-checked': String(k.on), title: k.on ? 'Undo' : null, tabindex: '-1',
        'data-fk': 'create-' + k.id + '-' + c.id, on: { click: () => choose(c, k) },
      }, ic(k.on ? 'check' : CHOICES[k.id].icon, 11), CHOICES[k.id].words) : h('span', {
        class: 'bc-mi is-off', role: 'menuitem', 'aria-disabled': 'true', tabindex: '-1', 'data-fk': 'create-' + k.id + '-' + c.id,
      }, ic(CHOICES[k.id].icon, 11), h('span', { class: 'bc-mw' }, h('span', { text: CHOICES[k.id].words }), h('small', { class: 'bc-mwhy', text: k.why || 'Not here' })))))) : null;
      // where the menu shows on a narrow window, whose strip row scrolls (and would cut it): under its chip, on the screen
      const place = () => {
        if (!menu) return;
        const r = chip.getBoundingClientRect();
        menu.style.setProperty('--mx', Math.round(Math.max(8, Math.min(r.left, innerWidth - 248))) + 'px');
        menu.style.setProperty('--my', Math.round(r.bottom) + 'px');
      };
      // Replacing a stage under a stationary mouse fires pointerenter. Only actual movement should open it.
      let hovered = false;
      const box = h('span', { class: 'bc-sbox', 'data-box': c.id, on: {
        pointermove: (ev) => {
          if (!menu || hovered || ev.pointerType === 'touch' || el.strip.querySelector('.bc-menu:focus-within')) return;
          hovered = true;
          place();
          reveal(chip, true);
        },
        pointerleave: () => {
          hovered = false;
          if (menu && !menu.contains(document.activeElement)) reveal(chip, false);
        },
        focusin: () => {
          place();
          for (const b of el.strip.querySelectorAll('button.bc-chip')) b.setAttribute('tabindex', b === chip ? '0' : '-1');
        },
        focusout: (ev) => {
          if (menu && !(ev.relatedTarget instanceof Node && box.contains(ev.relatedTarget))) reveal(chip, false);
        },
      } }, chip, menu);
      items.push(box);
    });
    const after = list.some((c) => c.after);
    if (list.length) items.push(h('span', { class: 'bn-join' + (after ? ' is-after' : ''), 'aria-hidden': 'true' }), h('span', { class: 'bn-chip bc-chip bc-result m-not' + (after ? ' is-after' : ''), title: after ? 'What it makes: nothing, the run stops before it' : 'What it makes' }, h('span', { class: 'bn-mark m-not', 'aria-hidden': 'true' }), h('span', { class: 'bn-cname', text: 'Result' })));
    K.keepFocus(el.strip, () => fill(el.strip, items));
  }
  // the stages are one tab stop: arrows move along them, Enter starts there, Down opens the menu
  el.strip.addEventListener('keydown', (ev) => {
    const t = ev.target instanceof HTMLElement ? ev.target : null;
    const mi = t && t.classList.contains('bc-mi') ? t : null;
    if (mi) {
      const items = [...(mi.parentElement ? mi.parentElement.children : [])];
      const d = { ArrowDown: 1, ArrowUp: -1 }[ev.key];
      const chip = mi.closest('.bc-sbox')?.querySelector('.bc-chip');
      if (d) {
        ev.preventDefault();
        const to = items[(items.indexOf(mi) + d + items.length) % items.length];
        if (to instanceof HTMLElement) to.focus();
      } else if ((ev.key === 'Escape' || ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') && chip instanceof HTMLElement) {
        ev.preventDefault();
        ev.stopPropagation();
        chip.focus();
        reveal(chip, false);
      }
      return;
    }
    const all = [...el.strip.querySelectorAll('button.bc-chip')];
    const i = all.indexOf(t);
    if (i < 0) return;
    if (ev.key === 'Escape' && t.getAttribute('aria-expanded') === 'true') {
      ev.preventDefault();
      ev.stopPropagation();
      reveal(t, false);
      return;
    }
    if ((ev.key === 'ArrowDown' || ev.key === 'ArrowUp') && t.hasAttribute('aria-haspopup')) {
      ev.preventDefault();
      openMenu(t, ev.key === 'ArrowUp');
      return;
    }
    const d = { ArrowRight: 1, ArrowLeft: -1 }[ev.key];
    if (!d && ev.key !== 'Home' && ev.key !== 'End') return;
    ev.preventDefault();
    const to = all[ev.key === 'Home' ? 0 : ev.key === 'End' ? all.length - 1 : Math.max(0, Math.min(all.length - 1, i + d))];
    if (!(to instanceof HTMLElement)) return;
    to.focus();
  });
  function reveal(chip, on) {
    if (on) {
      for (const b of el.strip.querySelectorAll('[data-chip][aria-expanded="true"]')) if (b !== chip) reveal(b, false);
    }
    chip.setAttribute('aria-expanded', String(on));
    chip.parentElement.classList.toggle('is-open', on);
  }
  /** Show the menu before moving focus off the chip, including when the first item explains an unavailable action. */
  function openMenu(chip, last = false) {
    const item = chip.parentElement.querySelector(last ? '.bc-mi:last-child' : '.bc-mi');
    if (!(item instanceof HTMLElement)) return;
    reveal(chip, true);
    item.focus({ preventScroll: true });
  }
  /** A choice of a stage's menu made (the same again undoes it); one that cannot be made is a row saying why, never pressed. */
  function choose(c, k) {
    if (S.sent || !k.can) return;
    setDraft({ ...S.draft, ...C.arrange(S.stages, S.draft, c.id, k.id) });
    // Close the menu and reflect the choice before waiting for the shelf.
    paintDraft();
    draw();
    const b = el.strip.querySelector('[data-chip="' + CSS.escape(c.id) + '"]');
    if (b instanceof HTMLElement) b.focus();
  }
  /** A skip or the stop taken out (from Context). */
  function unplan(stage, k) {
    setDraft({ ...S.draft, ...C.arrange(S.stages, S.draft, stage, k) });
    S.keys.pane = '';
    paintDraft();
    draw();
  }

  // -------------------------------------------------------------------------------------------- the stage
  /**
   * The frame of what will be made, drawn in a room `room` px (or at scale `at`, a picture's beside it): a pixel grid
   * (`bare`: no size under it), the ground with a height bar, or a box.
   */
  function frameEl(fr, room, glyph, bare, at) {
    if (fr.kind === 'pixels') {
      const most = Math.max(fr.w, fr.h);
      const k = at || room / most;
      // each pixel a cell of the checker where it is large enough to see, else the grid shown at a size that fits
      const cell = k >= 3 ? Math.floor(k) : 0;
      const w = cell ? cell * fr.w : Math.max(1, Math.round(fr.w * (at || Math.min(1, room / most))));
      const hh = cell ? cell * fr.h : Math.max(1, Math.round(fr.h * (at || Math.min(1, room / most))));
      const px = h('div', { class: 'bc-px' + (cell ? '' : ' is-fine'), role: 'img', 'aria-label': fr.w + '×' + fr.h + ' pixels' + (fr.guess ? ', no size chosen yet' : ''), style: '--c:' + (cell || 8) + 'px;width:' + w + 'px;height:' + hh + 'px' });
      // its ruler where its size is chosen (the frame is its own pixel grid)
      return h('figure', { class: 'bc-frame' + (fr.guess ? ' is-guess' : ''), 'data-fk': 'create-frame', title: fr.guess ? 'Choose its size in Setup' : null },
        fr.guess ? px : AV.marks(K, CK, px, { w: fr.w, h: fr.h }, { noGrid: true }),
        bare ? null : h('figcaption', { class: 'bc-dim', text: fr.guess ? 'Choose a size in Setup' : fr.w + '×' + fr.h }));
    }
    if (fr.kind === 'ground') return h('figure', { class: 'bc-frame bc-ground' + (fr.guess ? ' is-guess' : ''), 'data-fk': 'create-frame', role: 'img', 'aria-label': fr.guess ? 'No height chosen yet' : fr.height + ' ' + fr.unit + ' tall', title: fr.guess ? 'Choose its height in Setup' : null }, ground(fr.height, fr.unit, fr.guess));
    return h('figure', { class: 'bc-frame', 'data-fk': 'create-frame' }, h('div', { class: 'bc-box', 'aria-hidden': 'true' }, ic(glyph, 28)));
  }
  /** The ground in perspective, a height bar to a round top, and the thing's height as a dashed box on it (SVG). */
  function ground(height, unit, guess) {
    const NS = 'http://www.w3.org/2000/svg';
    const s = (tag, attrs, kids) => {
      const e = document.createElementNS(NS, tag);
      for (const k of Object.keys(attrs)) e.setAttribute(k, String(attrs[k]));
      for (const c of kids || []) e.append(c);
      return e;
    };
    const W = 620;
    const H = 300;
    const horizon = 40;
    const base = 250;
    const top = [0.5, 1, 1.8, 3, 5, 10, 20, 50, 100].find((v) => v >= height * 1.15) || Math.ceil(height);
    const lines = [];
    for (let i = -8; i <= 8; i++) lines.push(s('line', { x1: W / 2 + i * 22, y1: horizon, x2: W / 2 + i * 150, y2: H, class: 'g' }));
    for (const y of [60, 90, 130, 185, 260]) lines.push(s('line', { x1: 0, y1: y, x2: W, y2: y, class: 'g' }));
    const barX = 160;
    const bar = (v) => base - ((base - 30) * v) / top;
    const fmt = (v) => String(Math.round(v * 100) / 100) + ' ' + unit;
    const ticks = [0, top / 2, top].map((v) => [s('line', { x1: barX - 6, y1: bar(v), x2: barX + 6, y2: bar(v), class: 'b' }), s('text', { x: barX - 12, y: bar(v) + 4, 'text-anchor': 'end' }, [document.createTextNode(fmt(v))])]).flat();
    const bh = Math.max(6, base - bar(height));
    const bw = Math.max(14, Math.min(120, bh * 0.75));
    return s('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'bc-svg', 'aria-hidden': 'true' }, [
      ...lines,
      s('line', { x1: barX, y1: bar(top), x2: barX, y2: base, class: 'b bar' }), ...ticks,
      s('ellipse', { cx: W / 2, cy: base + 2, rx: bw * 0.7, ry: 5, class: 'sh' }),
      s('rect', { x: W / 2 - bw / 2, y: base - bh, width: bw, height: bh, rx: 3, class: 'thing' }),
      s('text', { x: W / 2 + bw / 2 + 10, y: base - bh / 2 + 4, class: 'v' }, [document.createTextNode(guess ? 'Height?' : fmt(height))]),
    ]);
  }
  // A size study only. Rasterise once at the chosen size so the enlargement shows the same pixels as the 1× view.
  // It is never part of the draft or the request. Only small sprites get an actual-size copy.
  let gridOnly = false;
  function scaleStudy(frame, fr, ref) {
    if (fr.kind !== 'pixels' || fr.guess || Math.max(fr.w, fr.h) > 128 || S.sent) return null;
    const grid = frame.querySelector('.bc-px');
    const art = ref ? new Image() : recipeArt(S.recipe);
    const source = art instanceof HTMLCanvasElement || art instanceof HTMLImageElement ? art : art.querySelector('img');
    if (!grid || !source) return null;
    const big = h('canvas', { width: fr.w, height: fr.h, 'aria-hidden': 'true' });
    const one = h('canvas', { width: fr.w, height: fr.h, 'aria-hidden': 'true' });
    const toggle = h('button', { class: 'btn btn-sm btn-quiet', type: 'button', 'data-fk': 'create-grid-only', on: { click: () => { gridOnly = !gridOnly; show(); } } });
    const words = ref ? 'Reference' : 'Size example';
    const preview = h('div', { class: 'bc-actual' },
      h('b', { text: words + ' at 1×' }), h('div', { class: 'bc-sample' }, one), toggle);
    function show() {
      big.hidden = one.hidden = gridOnly;
      const caption = frame.querySelector('.bc-dim');
      if (caption) caption.textContent = (gridOnly ? '' : ref ? 'Reference · ' : 'Size example · ') + fr.w + '×' + fr.h;
      toggle.textContent = gridOnly ? 'Show ' + words.toLowerCase() : 'Grid only';
      toggle.setAttribute('aria-pressed', String(gridOnly));
    }
    function paint() {
      const cx = big.getContext('2d');
      const actual = one.getContext('2d');
      const w = source.naturalWidth || source.width;
      const height = source.naturalHeight || source.height;
      if (!cx || !actual || !w || !height) return;
      const k = Math.min(fr.w / w, fr.h / height);
      const sw = Math.max(1, Math.round(w * k));
      const sh = Math.max(1, Math.round(height * k));
      cx.imageSmoothingEnabled = false;
      cx.drawImage(source, Math.floor((fr.w - sw) / 2), Math.floor((fr.h - sh) / 2), sw, sh);
      actual.drawImage(big, 0, 0);
      grid.append(big);
      show();
    }
    if (source instanceof HTMLImageElement) {
      source.onload = paint;
      source.onerror = () => preview.remove();
      source.loading = 'eager';
      if (ref) source.src = ref.src;
      else if (source.complete) paint();
    } else paint();
    return preview;
  }
  /** The frame again (a size typed changes it), in place: the fields beside it keep what is typed and the caret. */
  function drawFrame() {
    if (!S.recipe) return;
    const fr = C.frameOf(S.recipe.inputs, S.draft.inputs);
    const room = Math.max(110, Math.min(288, Math.round(Math.min(el.stage.clientWidth * 0.5, el.stage.clientHeight * 0.32))));
    const ref = S.draft.refs.find((b) => b.src && b.kind === 'image');
    const key = JSON.stringify([fr, room, atFirst(), S.recipe.id, ref && ref.src, Boolean(S.sent)]);
    if (key === S.keys.frame && el.frame.firstChild) return;
    S.keys.frame = key;
    const frame = frameEl(fr, room, C.glyphOf(S.recipe));
    fill(el.frame, frame, scaleStudy(frame, fr, ref));
  }
  const say = (icon, words) => h('div', { class: 'bn-empty' }, h('span', { class: 'card-ico' }, ic(icon, 18)), h('span', { text: words }));
  /** Offer the stages by the files they accept. Both entry points apply the same skip and stop rules. */
  function startPicker() {
    if (S.sent) return null;
    const entries = S.stages.filter((st, i) => i === 0 || st === stageNow() || (st.canStart && st.asks.length));
    if (entries.length < 2) return null;
    const select = h('select', { 'data-fk': 'create-start', 'aria-label': 'Start with', on: { change: (ev) => {
      const st = entries.find((g) => g.stage === ev.target.value);
      if (!st || st === stageNow()) return;
      setDraft({ ...S.draft, ...C.arrange(S.stages, S.draft, st.stage, 'start') });
      draw().then(() => {
        const next = el.view.querySelector('.bc-main textarea,.bc-drop button') || el.view.querySelector('[data-fk="create-start"]');
        if (next instanceof HTMLElement) next.focus({ preventScroll: true });
      });
    } } }, entries.map((g, i) => h('option', { value: g.stage, selected: g === stageNow(),
      text: !i ? 'From the beginning' : g.asks.length ? g.asks.map((a) => a.label).join(' + ') + ' → ' + g.title : g.title })));
    return h('label', { class: 'bc-entry' }, ic('file', 14),
      h('span', { text: atFirst() ? 'Start with a file' : 'Start at ' + stageNow().title }), ic('down', 12), select);
  }
  const examples = {
    sprite: 'A moonstone with a silver rim and a bright cyan glow',
    'animated-sprite': 'A small peach-coloured cat bouncing in a playful idle loop',
    'object-3d': 'An old cedar chest with brass corners and a curved lid',
    'character-3d': 'A forest scout in a teal hood and worn leather boots',
    'ui-art': 'Six embossed brass icons in a row for cargo, fuel, wind, anchor, repairs and compass',
    'animal-3d': 'A red fox with a white-tipped tail and black socks',
    custom: 'A seamless mossy cobblestone texture for a forest path',
  };
  function heading(r) {
    const from = S.draft.from;
    const end = C.leftOut(S.stages, S.draft).stop;
    const summary = from ? [from.name, from.tag].filter(Boolean).join(' · ') : r.id === 'custom' ? 'Choose the asset and tool' : L.makesWords(r);
    const scope = end && h('span', {},
      'Through ' + end.title,
      h('button', { type: 'button', class: 'btn btn-quiet btn-sm bc-restore', 'data-fk': 'create-resume-end', on: { click: () => {
        unplan(end.stage, 'stop');
        el.strip.querySelector('[data-chip="' + CSS.escape(end.stage) + '"]')?.focus();
      } } }, 'Remove stop'));
    return h('div', { class: 'bc-heading' },
      h('span', { class: 'bc-emblem', 'aria-hidden': 'true' }, recipeArt(r)),
      h('div', { class: 'bc-heading-text' }, h('h1', { text: titleOf(r) }),
        S.sent ? null : scope || h('span', { text: summary })),
      startPicker());
  }
  function focusReceipt() {
    const link = el.root.querySelector('[data-fk="create-receipt"]');
    const card = link?.closest('.bc-receipt');
    // At high zoom the previous draft can leave the estimate above the opening link.
    if (card && card.getBoundingClientRect().height <= el.view.clientHeight) card.scrollIntoView({ block: 'nearest' });
    link?.focus();
  }
  function drawStage() {
    const r = recipeNow();
    const st = stageNow();
    const status = S.sent && L.requestWords(S.sent.state, Boolean(S.listening));
    const key = JSON.stringify([S.draft.recipe, r && r.id, S.draft.stop, st ? st.stage : null, S.stages.map((g) => [g.stage, g.canStart, g.asks]), S.draft.bring, S.draft.refs, fitsShown(), status, S.sent && [S.sent.thread, S.sent.price, S.sent.n, S.sent.state], S.draft.from ? S.draft.from.thing : null, X.off()]);
    if (key === S.keys.stage) return drawFrame();
    S.keys.stage = key;
    // the ruler and grid controls where a frame of pixels or a picture brought shows
    const fr = r ? C.frameOf(r.inputs, S.draft.inputs) : null;
    vtools.hidden = !(r && (atFirst() ? fr && fr.kind === 'pixels' : st && st.asks.some((a) => S.draft.bring[a.input] && S.draft.bring[a.input].kind !== 'mesh')));
    if (!r) {
      fill(el.facts);
      if (!S.draft.recipe) return K.keepFocus(el.view, () => fill(el.view, agentBrief()));
      const empty = say('alert', pending(S.draft) ? 'Recipe unavailable. Delivery unconfirmed.' : 'Recipe unavailable.');
      empty.append(h('a', { class: 'btn btn-sm', 'data-fk': 'create-review', href: S.sent ? '#/workshop/request/' + S.sent.n : '#/workshop/runs' },
        S.sent ? 'View request' : 'Review requests', ic('right', 14)));
      return K.keepFocus(el.view, () => fill(el.view, empty));
    }
    // once sent, what was brought stays on the stage beside its frame, with the agent
    const withAgent = () => h('div', { class: 'bc-receipt' },
      h('p', { class: 'bc-with', role: 'status', 'data-fk': 'create-with', title: status.long },
        ic(L.requestPill(S.sent.state, Boolean(S.listening)).icon, 15), status.words),
      quoteLine(L.receiptCost(S.sent.price, X.now())), receipt(S.sent));
    if (atFirst()) {
      drawFrame();
      const fields = S.sent ? [] : C.stageFields(model()).map((f) => P.field(f.control === 'brief' ? { ...f, label: 'Describe your asset', placeholder: Object.hasOwn(examples, r.id) ? 'Example · ' + examples[r.id] : f.placeholder } : f, S.draft.inputs[f.name] || '', 'bc-' + f.name));
      K.keepFocus(el.view, () => fill(el.view, h('div', { class: 'bc-first' + (S.sent ? ' is-sent' : '') }, heading(r),
        S.sent ? withAgent() : h('div', { class: 'bc-composer' }, fields.length ? h('div', { class: 'bc-main', 'data-tip-at': 'above' }, fields) : null, refsRow()),
        fr.kind === 'box' ? null : el.frame)));
    } else {
      const asks = S.sent ? st.asks.filter((a) => S.draft.bring[a.input]) : st.asks;
      const zones = h('div', { class: 'bc-zones n' + Math.min(3, asks.length) }, asks.length ? asks.map(zone) : say('check', 'It reads nothing to bring'));
      K.keepFocus(el.view, () => fill(el.view, S.sent ? h('div', { class: 'bc-sentbox' }, zones, withAgent()) : [heading(r), zones]));
    }
    facts();
  }
  // Original pixel illustrations for the brief and the named run's size preview.
  const icons = {
    sprite: [
      '......11......', '.....1221.....', '....122341....', '...12233441...', '..1223334441..',
      '.121233344541.', '12212333445541', '12312333445541', '13312333445551', '13412334445551',
      '14412334445551', '.141334444551.', '..1134444551..', '...11444551...', '....114551....',
      '.....1151.....', '......11......',
    ],
    'animated-sprite': [
      '...11........11...', '..1231......1231..', '..12331111113331..', '..13444444444441..',
      '.1344114444114441.', '.1344124444124441.', '.1344114334114441.', '..13444444444441..',
      '...155553335551...', '.2233445555544433.', '223441444444411344', '34.11.1444441..144',
      '5.....1555551....5', '.....1411..141....', '....111.....111...',
    ],
    'object-3d': [
      '.......11.......', '.....112211.....', '...1122333311...', '.11223333333311.',
      '1223333333333441', '1211333333344115', '1233113334411555', '1233331111155445',
      '1234443215444545', '1234343215445545', '1234433215455445', '1234334215554445',
      '1233344215554455', '112334421554455.', '..11233215455...', '....1122155.....', '......111.......',
    ],
    'character-3d': [
      '.....11111......', '....12333311....', '...1233344441...', '..123334444451..',
      '.12333411111451.', '.13334155555141.', '133441521521151.', '134441521521151.',
      '.1444415555111..', '..15544111151...', '...1222233351...', '..133312444451..',
      '..141541445151..', '.14525144515251.', '.14551445515511.', '14554445555551..',
      '11151111111111..', '...1551..1551...', '..11111..11111..',
    ],
    'animal-3d': [
      '...........1..1.', '..........141141', '..........144441', '.1........143141',
      '141.......144421', '.141111111144411', '..13333333344441', '..14444444444441',
      '..14444444444441', '..15554444455551', '...15.15...15.15', '...15.15...15.15', '..111.11..111.11',
    ],
    custom: [
      '...........2....', '..........232...', '.......2..232..2', '........2334332.', '.......23343332.',
      '.......233433332', '........2345432.', '.......2.232.2..', '.....1231..2....', '....1231........',
      '....1231........', '...1231.........', '..1241.....3....', '.1231.....323...', '1431.......3....', '.11.............',
    ],
  };
  const palettes = {
    sprite: ['#bfecff', '#ffffff', '#69faff', '#2996ff', '#4c42d3'],
    'animated-sprite': ['#48164f', '#fffbdd', '#ffbda5', '#ff7284', '#b63365'],
    'object-3d': ['#571f3a', '#fff19f', '#ffb547', '#cf6626', '#903521'],
    'character-3d': ['#101a38', '#fff89b', '#61f5b7', '#13b9a5', '#185272'],
    'animal-3d': ['#2a1a12', '#fff1d6', '#ffd9a0', '#e0782d', '#9c4a1f'],
    custom: ['#7051db', '#fff8ff', '#eec7ff', '#c17aff', '#9153ed'],
  };
  function recipeArt(x) {
    if (x.here && x.here.example) return X.pic(x.here.example, 88, { alt: '' });
    if (!Object.hasOwn(icons, x.id)) return ic(C.glyphOf(x), 40);
    const rows = icons[x.id];
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(...rows.map((s) => s.length));
    canvas.height = rows.length;
    const ctx = canvas.getContext('2d');
    if (!ctx) return ic(C.glyphOf(x), 40);
    rows.forEach((s, y) => [...s].forEach((n, i) => {
      if (n === '.') return;
      ctx.fillStyle = palettes[x.id][Number(n) - 1];
      ctx.fillRect(i, y, 1, 1);
    }));
    return canvas;
  }
  // Links are words for the agent. Only a Library choice or local upload supplies preview media.
  const briefText = () => [S.draft.inputs.brief, S.draft.inputs.links].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  const briefReady = () => !X.off() && !S.sending && !fileWork.size && Boolean((S.draft.inputs.brief || '').trim()) && briefText().length <= 600;
  const briefError = h('p', { class: 'bc-err', role: 'alert', hidden: true });
  function briefState() {
    if (!S.draft || S.draft.recipe || S.sent) return;
    S.guide?.update(briefText());
    const send = el.view.querySelector('[data-fk="create-send"]');
    const meter = el.view.querySelector('.bc-count');
    if (send instanceof HTMLButtonElement) {
      send.disabled = !briefReady();
      send.querySelector('span').textContent = delivery ? 'Waiting for earlier request…' : S.sending ? 'Sending…' : fileWork.size ? 'Adding…' : 'Send to agent';
    }
    if (meter instanceof HTMLElement) {
      const n = briefText().length;
      meter.textContent = X.off() ? 'Home has stopped' : n > 600 ? 'Shorten by ' + (n - 600) + ' characters' : n > 500 ? n + ' / 600' : '';
      meter.classList.toggle('bc-err', n > 600 || X.off());
    }
  }
  function agentBrief() {
    const refs = S.draft.refs.map((b, i) => h('div', { class: 'bc-linked', 'data-ref': b.word, title: b.name },
      X.face(b.kind, b.src, 36),
      h('span', { class: 'bc-linked-name', text: b.name }),
      S.sent ? null : h('button', { class: 'btn btn-icon btn-quiet btn-sm', type: 'button', 'data-fk': 'create-ref-x-' + i, 'aria-label': 'Remove ' + b.name, title: 'Remove reference', on: { click: () => dropRef(i) } }, ic('x', 14))));
    const linked = refs.length ? h('div', { class: 'bc-linked-list', role: 'group', 'aria-label': 'Linked assets' }, refs) : null;
    const hero = h('div', { class: 'bc-hero', 'aria-hidden': 'true' },
      ic('sparkle', 18), recipeArt({ id: 'animated-sprite' }), ic('sparkle', 24));
    if (S.sent) {
      const status = L.requestWords(S.sent.state, Boolean(S.listening));
      const choices = P.choices(S.sent);
      const reply = S.sent.thread.at(-1);
      return h('div', { class: 'bc-choose' }, hero,
        h('h1', { class: 'bc-chead', role: 'status', 'data-fk': 'create-ack', text: choices ? 'Your agent asks' : reply && reply.answer ? 'Choice sent' : S.sent.state === 'sent' ? 'Request sent' : status.words }),
        choices ? null : h('p', { class: 'bc-sub', text: reply && reply.answer ? 'You chose ' + reply.answer : status.idle ? 'Saved for your agent. If chat is idle, ask it to check your Workshop requests.' : status.long }),
        h('div', { class: 'bc-composer bc-request' }, choices, h('p', { class: 'bc-said', text: S.sent.inputs.brief }), linked,
          h('div', { class: 'bc-sendrow' }, h('button', { class: 'btn btn-quiet', type: 'button', 'data-fk': 'create-another', on: { click: () => { startAgain(); draw(); } } }, ic('plus', 14), 'New request'),
            h('a', { class: choices ? 'btn btn-quiet' : 'btn btn-primary', 'data-fk': 'create-request', href: '#/workshop/request/' + S.sent.n }, 'View request', ic('right', 15)))));
    }
    const full = refs.length >= C.MOST_REFS;
    const box = h('div', { class: 'bc-composer bc-request' },
      h('textarea', { name: 'input.brief', value: S.draft.inputs.brief || '', 'data-fk': 'create-brief', 'aria-label': 'Describe your asset', rows: 3, maxlength: 600, spellcheck: 'true',
        placeholder: 'Example · ' + (!linked ? 'A forest lantern with a warm glow, readable at 32 × 32.' : S.draft.refs.every((b) => b.kind === 'audio') ? 'Shorter, with a softer end.' : 'Taller, in the same colours.') }),
      linked, S.guide?.el,
      h('details', { class: 'bc-paths', open: Boolean(S.draft.inputs.links), 'data-fk': 'create-paths' },
        h('summary', null, ic('link', 15), 'Links or paths', ic('down', 12)),
        h('label', { class: 'bc-linkline' },
        h('textarea', { name: 'input.links', value: S.draft.inputs.links || '', 'data-fk': 'create-links', 'aria-label': 'Asset links or file paths', rows: 1, placeholder: 'Paste asset links or file paths', maxlength: 600, spellcheck: 'false' }))),
      h('div', { class: 'bc-sendrow' },
        h('button', { class: 'btn bc-link', type: 'button', 'data-fk': 'create-link', title: 'Choose one or more assets from the Library', disabled: full, on: { click: () => linkAssets() } }, ic('grid', 16), 'Link assets'),
        h('button', { class: 'btn btn-quiet', type: 'button', 'data-fk': 'create-ref-add', disabled: full, title: 'Choose, drop or paste an image', on: { click: () => chooseFile({ kind: 'ref' }) } }, ic('image', 16), 'Upload'),
        h('span', { class: 'bc-count', role: 'status' }),
        h('button', { class: 'btn btn-primary bc-send', type: 'button', 'data-fk': 'create-send', 'aria-keyshortcuts': 'Control+Enter Meta+Enter', title: 'Send request (Ctrl or ⌘ + Enter)', disabled: !briefReady(), on: { click: () => make() } },
          h('span', { text: 'Send to agent' }), ic('send', 18))), briefError);
    requestAnimationFrame(briefState);
    return h('div', { class: 'bc-choose' }, hero, h('h1', { class: 'bc-chead', text: linked ? 'What should change?' : 'What should we make?' }), box,
      full ? h('p', { class: 'bc-help', text: C.MOST_REFS + ' assets linked. Remove one to add another.' }) : null);
  }
  async function sendBrief() {
    if (!briefReady() || S.sent) return;
    const draft = S.draft;
    S.sending = true;
    briefError.hidden = true;
    briefState();
    const box = el.view.querySelector('.bc-request');
    if (box instanceof HTMLElement) box.inert = true;
    const art = S.guide?.selected();
    const out = await X.send({ action: 'workshop-request', kind: 'brief', 'input.brief': briefText(),
      ...(art?.length ? { artRefs: JSON.stringify(art) } : {}),
      ...(draft.refs.length ? { refs: JSON.stringify(draft.refs.map((b) => b.word)) } : {}) });
    S.sending = false;
    if (box instanceof HTMLElement) box.inert = false;
    if (draft !== S.draft || !S.open) {
      if (isOpen() && S.draft) {
        briefState();
        if (S.draft.recipe) drawFoot();
      }
      if (out.ok && out.request) X.say('Request ' + out.request.n + ' saved.', true);
      return;
    }
    if (!out.ok || !out.request) {
      briefError.textContent = out.error || 'The request could not be saved.';
      briefError.hidden = false;
      return briefState();
    }
    const shared = K.store.get(BRIEF_KEY);
    if (JSON.stringify(shared?.inputs) === JSON.stringify(draft.inputs) &&
      JSON.stringify(shared?.refs) === JSON.stringify(draft.refs)) K.store.set(BRIEF_KEY, null);
    localBrief = null;
    S.sent = out.request;
    drawStage();
    draw();
  }
  /** One line at the stage's lower left: what it makes, at what size, in what look. */
  function facts() {
    const r = recipeNow();
    if (!r || S.sent) return fill(el.facts);
    const fr = C.frameOf(r.inputs, S.draft.inputs);
    const look = (S.draft.inputs.look || '').trim();
    const st = stageNow();
    const parts = [atFirst() || !st ? titleOf(r) : st.title, fr.kind === 'box' || fr.guess ? null : fr.kind === 'pixels' ? (atFirst() ? '' : 'to ') + fr.w + '×' + fr.h : fr.height + ' ' + fr.unit, look || null].filter(Boolean);
    if (atFirst() && parts.length === 1) return fill(el.facts);
    fill(el.facts, parts.map((p, i) => (i === 0 ? h('b', { text: p }) : h('span', { text: ' · ' + p }))));
  }
  /** The references as tiles, then a tile to add one (a file, a drop, a paste) and the Library. */
  function refsRow() {
    const tiles = S.draft.refs.map((b, i) => h('figure', { class: 'bc-ref', title: b.name + (b.words ? ' · ' + b.words : ''), 'data-ref': b.word },
      X.face(b.kind, b.src, 64, { alt: b.name }),
      h('button', { class: 'bc-x', type: 'button', 'aria-label': 'Remove ' + (b.name || 'reference ' + (i + 1)), title: 'Remove', 'data-fk': 'create-ref-x-' + i, on: { click: () => dropRef(i) } }, ic('x', 10))));
    const add = S.draft.refs.length < C.MOST_REFS ? h('button', { class: 'btn btn-sm bc-add', type: 'button', 'data-fk': 'create-ref-add', 'aria-label': 'Add a reference picture', title: 'Reference: choose, drop or paste (' + MOD + '+V)', on: { click: () => chooseFile({ kind: 'ref' }) } }, ic('plus', 14), 'Add reference') : null;
    if (add) dropOn(add, { kind: 'ref' });
    return h('div', { class: 'bc-refs', role: 'group', 'aria-label': 'References' }, tiles, add,
      h('button', { class: 'btn btn-sm btn-quiet', type: 'button', 'data-fk': 'create-ref-library', title: 'Choose a reference from the Library', on: { click: () => fromLibrary({ kind: 'ref' }) } }, ic('image', 14), 'From library'),
      !tiles.length ? h('span', { class: 'bc-hint', text: 'or drop or paste an image' }) : null);
  }
  function dropRef(i) {
    setDraft({ ...S.draft, refs: S.draft.refs.filter((_, j) => j !== i) });
    redrawSoon();
  }
  /** The fits on show (their keys and answers), so the stage draws again when one comes. */
  function fitsShown() {
    const st = stageNow();
    if (!st) return [];
    return st.asks.map((a) => {
      const b = S.draft.bring[a.input];
      const f = b ? S.fits[C.fitKey(st.step, a.input, b.word, S.draft.inputs)] : null;
      return f && f !== 'pending' ? [f.ok, f.measured, f.becomes, f.miss || '', f.how || '', f.to || '', f.cell || 0] : f;
    });
  }
  /** The room the stage gives a picture brought and its frame side by side (each ruler's room and the arrow taken out). */
  const pairRoom = () => ({ w: Math.max(160, Math.min(820, el.stage.clientWidth - 2 * 32 - 200)), h: Math.max(120, Math.min(380, el.stage.clientHeight - 260)) });
  /** A drop zone for a file the stage it starts at reads, or what was brought for it: the picture, what it becomes, its fit. */
  function zone(a) {
    const st = stageNow();
    const b = S.draft.bring[a.input] || null;
    const label = a.label || a.input;
    if (!b) {
      const z = h('div', { class: 'bc-drop', role: 'group', 'aria-label': label, 'data-ask': a.input, 'data-fk': 'create-drop-' + a.input },
        h('span', { class: 'bc-dropi', 'aria-hidden': 'true' }, ic(a.kind === 'mesh' ? 'cube' : 'image', 30)),
        h('b', { class: 'bc-dropt', text: a.kind === 'mesh' ? 'Drop a model' : 'Drop a picture' }),
        h('span', { class: 'bc-dropl', title: a.needs || null, text: label + (a.optional ? ' · optional' : '') }),
        h('div', { class: 'bc-dropb' },
          h('button', { class: 'btn btn-sm', type: 'button', 'data-fk': 'create-file-' + a.input, on: { click: () => chooseFile({ kind: 'ask', input: a.input }) } }, ic('file', 13), 'File'),
          h('button', { class: 'btn btn-sm', type: 'button', 'data-fk': 'create-library-' + a.input, title: 'A thing of the Library: its file now', on: { click: () => fromLibrary({ kind: 'ask', input: a.input }) } }, ic('image', 13), 'Library'),
          h('button', { class: 'btn btn-sm', type: 'button', 'data-fk': 'create-take-' + a.input, title: 'A take of one of its runs', on: { click: () => fromTake({ kind: 'ask', input: a.input }) } }, ic('frames', 13), 'A run\'s take'),
          previous.has(a.input) ? h('button', { class: 'btn btn-sm', type: 'button', on: { click: () => {
            const old = previous.get(a.input);
            if (old) put({ kind: 'ask', input: a.input }, old);
          } } }, 'Restore file') : null,
          h('span', { class: 'bc-paste', title: 'Paste a picture' }, K.kbd(MOD), K.kbd('V'))));
      dropOn(z, { kind: 'ask', input: a.input });
      return z;
    }
    const f = S.fits[C.fitKey(st.step, a.input, b.word, S.draft.inputs)];
    const ready = f && f !== 'pending' ? f : null;
    // the badge: what the clean will do with it at this size (placed, resized, refused), from the clean's own read
    const fr = S.recipe ? C.frameOf(S.recipe.inputs, S.draft.inputs) : null;
    const fit = C.fitFace(f || null, !(fr && fr.kind === 'pixels' && fr.guess));
    const own = ready ? C.sizeRead(ready.measured) : null;
    const to = ready && ready.becomes ? C.sizeRead(ready.becomes) : null;
    // the picture and what it becomes at one scale, so each shows its real size beside the other: per art pixel where
    // the clean read the picture's art pixel (one of them as large as one pixel of the frame), else per pixel
    const side = own ? C.artSide(own, ready ? ready.cell : null) : null;
    const room = pairRoom();
    const k = side && to ? C.pairScale(side, to, room.w, room.h, 0) : 0;
    const pic = k && side ? X.pic(b.src, 0, { w: Math.max(1, Math.round(side.w * k)), h: Math.max(1, Math.round(side.h * k)), m: own, alt: b.name }) : X.pic(b.src, 360, { alt: b.name });
    // a picture brought, with its ruler in its own pixels and the grid over it, seen tiled with Tile; Tile is offered
    // once it is loaded and its size is known. Compared in art pixels its ruler counts art pixels and its caption says
    // its art's size
    const artWords = side && side.art && ready && ready.art ? ready.art + ' art' : '';
    const face = b.kind === 'mesh' && X.modelAt ? modelBox(b.src) : AV.marks(K, CK, pic, own || { w: 0, h: 0 }, { grid: false, repeat: () => S.tiled, ...(artWords ? { unit: ready.cell } : {}) });
    const faceImg = face.querySelector('img');
    if (faceImg && !faceImg.complete) faceImg.addEventListener('load', () => marksCtl.paint(), { once: true });
    queueMicrotask(() => marksCtl.paint());
    const badge = h('p', { class: 'bc-fit is-' + fit.tone, role: 'status', id: 'bc-fit-' + a.input, 'data-reason': fit.tone === 'miss' ? fit.words : null, 'data-fk': 'create-fit-' + a.input, title: fit.long },
      fit.tone === 'ok' ? h('span', { class: 'bn-mark m-done', 'aria-hidden': 'true' }, ic('check', 11)) : fit.tone === 'warn' ? ic('resize', 14) : fit.tone === 'miss' ? ic('alert', 14) : h('span', { class: 'bn-mark m-now', 'aria-hidden': 'true' }),
      h('span', { text: fit.tone === 'warn' ? 'Resize · ' + fit.words : fit.tone === 'miss' && own && fr?.kind === 'pixels' && !fr.guess
        ? fit.words + ' · ' + (ready.art || ready.measured) + ' for ' + fr.w + '×' + fr.h : fit.words }));
    // a grid: the picture, the arrow and what it becomes on one line; under the picture its name, its fit and Change
    // (none once sent), under what it becomes its size
    return h('div', { class: 'bc-got' + (to ? ' has-to' : '') + (S.sent ? ' is-sent' : ''), 'data-ask': a.input, 'data-fk': 'create-got-' + a.input },
      h('div', { class: 'bc-gotpic' }, face),
      to ? [h('span', { class: 'bc-arrow', 'aria-hidden': 'true' }, ic('right', 22)), h('div', { class: 'bc-gotto' }, frameEl({ kind: 'pixels', w: to.w, h: to.h }, 220, 'image', true, k || undefined))] : null,
      h('div', { class: 'bc-gotfoot' },
        h('p', { class: 'bc-gotname' }, h('b', { text: label }), h('span', { text: ' · ' + (b.name || b.words) }), artWords ? h('span', { class: 'bc-gotart', 'data-fk': 'create-art-' + a.input, text: ' · ' + artWords }) : null),
        badge,
        !S.sent && fit.tone === 'miss' && own && fr?.kind === 'pixels' && !fr.guess ? h('button', { class: 'btn btn-sm btn-quiet', type: 'button', on: { click: () => focusSize() } }, 'Edit size') : null,
        S.sent ? null : h('button', { class: 'btn btn-sm btn-quiet bc-gotx', type: 'button', 'data-fk': 'create-got-x-' + a.input, title: 'Bring another', on: { click: () => unbring(a.input) } }, ic('flip', 12), 'Change')),
      to ? h('span', { class: 'bc-dim bc-gotdim', text: to.w + '×' + to.h }) : null);
  }
  /** A brought model turned in Home's 3D viewer, in a box of its own. */
  function modelBox(src) {
    const v = X.modelAt(src);
    const box = h('div', { class: 'bc-model' }, v.el);
    requestAnimationFrame(() => (v.layout ? v.layout() : null));
    return box;
  }
  function unbring(input) {
    const bring = { ...S.draft.bring };
    if (bring[input]) previous.set(input, bring[input]);
    fileWork.delete(input);
    delete bring[input];
    setDraft({ ...S.draft, bring });
    redrawSoon();
    const work = fileWork;
    requestAnimationFrame(() => {
      if (work === fileWork && isOpen() && document.activeElement === document.body && !document.querySelector('dialog[open]')) {
        el.stage.querySelector('[data-fk="create-file-' + CSS.escape(input) + '"]')?.focus({ preventScroll: true });
      }
    });
  }

  // -------------------------------------------------------------------------------------------- bringing a file
  /** Where a file goes: a reference, or the file an input of the stage it starts at reads. */
  // A visit can contain several immutable edits to the same draft. A different draft, even of
  // the same recipe, owns its own file reads. Only explicit replacements supersede one another.
  let fileWork = new Map();
  const previous = new Map();
  let into = null;
  function resetFiles() {
    fileWork = new Map();
    clearTimeout(fitT);
    fitWant = '';
    fitT = 0;
    S.fits = {};
    previous.clear();
    into = null;
    if (dlg?.open) dlg.close();
  }
  function chooseFile(to) {
    if (X.off()) return;
    into = to;
    el.file.value = '';
    el.file.click();
  }
  el.file.addEventListener('change', () => {
    const f = el.file.files?.[0];
    if (f && into) bringFile(f, into);
    into = null;
  });
  const oneFile = () => X.say('Add one file at a time.', true, { icon: 'alert' });
  const isFile = (ev) => Boolean(ev.dataTransfer && [...ev.dataTransfer.types].indexOf('Files') >= 0);
  function dropOn(target, to) {
    target.addEventListener('dragover', (ev) => {
      if (!isFile(ev)) return;
      ev.preventDefault();
      target.classList.add('is-over');
    });
    target.addEventListener('dragleave', () => target.classList.remove('is-over'));
    target.addEventListener('drop', (ev) => {
      target.classList.remove('is-over');
      const f = ev.dataTransfer && ev.dataTransfer.files[0];
      if (!f) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.dataTransfer.files.length > 1) return oneFile();
      bringFile(f, to);
    });
  }
  /** Where a pasted or dropped file goes by default: the first file the stage still lacks, else a reference. */
  function defaultInto() {
    const st = stageNow();
    if (!atFirst() && st) {
      const a = st.asks.find((x) => !S.draft.bring[x.input] && !fileWork.has(x.input));
      if (a) return { kind: 'ask', input: a.input };
      if (st.asks.length) return null;
    }
    return { kind: 'ref' };
  }
  dropOn(el.stage, { kind: 'auto' });
  document.addEventListener('paste', (ev) => {
    if (!isOpen() || S.sent || document.querySelector('dialog[open]')) return;
    if (ev.target instanceof Element && ev.target.closest('input,textarea,[contenteditable]') && ev.clipboardData?.getData('text/plain')) return;
    const f = ev.clipboardData ? [...ev.clipboardData.files].find((x) => /^image\//.test(x.type)) : null;
    if (!f) return;
    ev.preventDefault();
    if (ev.clipboardData.files.length > 1) return oneFile();
    bringFile(f, { kind: 'auto' });
  });
  const readUrl = (f) => new Promise((ok) => {
    const rd = new FileReader();
    rd.onload = () => ok(typeof rd.result === 'string' ? rd.result : '');
    rd.onerror = () => ok('');
    rd.readAsDataURL(f);
  });
  /** A file kept by Home (`workshop-bring`) and put where it goes; a refusal is said. */
  async function bringFile(f, to) {
    if (S.sent || S.sending) return;
    const where = to.kind === 'auto' ? defaultInto() : to;
    if (!where) return X.say('Choose Change on the file you want to replace.', true, { icon: 'alert' });
    const work = fileWork;
    const slot = where.kind === 'ask' ? where.input : Symbol();
    const read = {};
    work.set(slot, read);
    const current = () => work === fileWork && work.get(slot) === read && !S.sent && !S.sending && S.draft;
    briefState();
    if (S.draft.recipe) drawFoot();
    try {
      const url = await readUrl(f);
      if (!current()) return;
      if (!url) return X.say('That file does not read', true, { icon: 'alert' });
      const out = await P.bring(url);
      if (!current()) return;
      if (out.ok === false) return X.say(out.error, true, { icon: 'alert' });
      put(where, { word: out.id, src: out.src, words: out.words, kind: out.kind, name: f.name.slice(0, 80) });
    } finally {
      if (work === fileWork) {
        if (work.get(slot) === read) work.delete(slot);
        briefState();
        if (S.draft?.recipe) drawFoot();
      }
    }
  }
  function put(where, b) {
    if (where.kind === 'ref' && S.draft.refs.length >= C.MOST_REFS && !S.draft.refs.some((x) => x.word === b.word)) return X.say('Remove a reference before adding another.', true, { icon: 'alert' });
    if (where.kind === 'ref') setDraft({ ...S.draft, refs: [...S.draft.refs.filter((x) => x.word !== b.word), b] });
    else if (where.kind === 'like') setDraft({ ...S.draft, like: { word: b.word, name: b.name, src: b.src } });
    else {
      previous.delete(where.input);
      fileWork.delete(where.input);
      setDraft({ ...S.draft, bring: { ...S.draft.bring, [where.input]: b } });
    }
    X.say(b.name ? 'Brought ' + b.name : 'Brought');
    checkFits();
    const work = fileWork;
    redrawSoon();
    if (where.kind === 'ask') requestAnimationFrame(() => {
      if (work !== fileWork || !isOpen() || S.draft.bring[where.input] !== b || document.activeElement !== document.body || document.querySelector('dialog[open]')) return;
      el.stage.querySelector('[data-fk="create-got-x-' + CSS.escape(where.input) + '"]')?.focus({ preventScroll: true });
    });
  }

  // -------------------------------------------------------------------------------------------- the pickers
  let dlg = null;
  /** A small sheet over the screen: its title and what it lists; closed by Escape or Close, the focus back where it was. */
  function sheet(title, body) {
    if (dlg) dlg.remove();
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const d = h('dialog', { class: 'ws-sheet bc-picker', 'aria-label': title, 'data-fk': 'create-picker' },
      h('div', { class: 'bc-phead' }, h('h2', { text: title }), h('button', { class: 'btn btn-quiet btn-sm btn-icon', type: 'button', 'aria-label': 'Close', 'data-fk': 'create-picker-x', on: { click: () => d.close() } }, ic('x', 14))),
      body);
    dlg = d;
    d.addEventListener('close', () => {
      d.remove();
      if (dlg !== d) return;
      dlg = null;
      if (opener?.isConnected && document.activeElement === document.body && !document.querySelector('dialog[open]')) opener.focus();
    });
    document.body.append(d);
    d.showModal();
    return d;
  }
  const pickerActive = (d) => dlg === d && d.open && d.isConnected && !S.sent;
  // Leave the header and its focused Close button mounted through the lookup.
  function showList(d, ...parts) {
    if (!pickerActive(d)) return;
    for (const child of [...d.children].slice(1)) child.remove();
    d.append(...parts);
  }
  /** A missing result cannot be linked. It can still have useful past takes or a look. */
  async function thingsList(onPick, files = false) {
    const lib = await P.library();
    if (!lib?.library) return h('p', { class: 'bc-pempty', role: 'alert', text: 'Could not load the Library. Close and try again.' });
    const things = lib.library.things.filter((t) => t.runs.length || (files && t.id.startsWith('f-')));
    if (!things.length) return h('p', { class: 'bc-pempty', text: 'Nothing in the Library yet' });
    const items = things.map((t) => {
      const p = t.pictures;
      const run = p.shippedRun || p.latestRun || p.waitingRun || null;
      const src = t.byHand || p.shippedRun ? p.shipped : p.latestRun ? p.latest : p.waiting;
      const name = C.nameShown(t.name, t.brief || '');
      const reason = !files ? '' : t.byHand ? t.loads.some((l) => l.file === 'there') ? '' : 'File unavailable' : run ? '' : 'No result yet';
      const title = [name, files && run && t.runs.includes(run) ? L.runTag(t.runs.indexOf(run) + 1) : '', reason].filter(Boolean).join(' · ');
      return h('button', { class: 'bc-pitem', type: 'button', 'data-thing': t.id, title, 'aria-label': title, disabled: !!reason,
        on: { click: (ev) => onPick(t, src, ev.currentTarget, run) } }, X.face(fileKind(t), src, 72),
        h('span', { class: 'bc-pname', text: name }), reason ? h('span', { class: 'bc-pstage', text: reason }) : null);
    });
    return h('div', { class: 'bc-pgrid' }, items.some((b) => !b.disabled) ? null :
      h('p', { class: 'bc-pempty', role: 'status', text: 'No files are available yet.' }), items);
  }
  /** The kinds a reference is drawn as: a picture, a model, a sound, else a file. */
  const refKind = (kind) => (kind === 'image' || kind === 'mesh' || kind === 'audio' ? kind : 'file');
  const fileKind = (t) => (t.pictures.mesh ? 'mesh' : refKind(t.pictures.shipped || !t.kind ? 'image' : t.kind));
  /** A thing's file now: the take of the result its run in the game (else its newest) made, as a take's word. */
  async function fileNow(id, run = null) {
    const got = await P.thing(id);
    const T = got && got.thing ? got.thing : null;
    if (!T || !T.lanes.length) return null;
    const lanes = T.lanes.slice().sort((a, b) => b.n - a.n);
    const shipped = (l) => l.standing && (l.standing.inGame || l.standing.state === 'in the game');
    const lane = run ? lanes.find((l) => l.run === run) : lanes.find(shipped) || lanes[0];
    if (!lane) return null;
    const face = P.bench.resultTake(T, lane);
    const word = P.bench.takeWord(face);
    const state = run ? (shipped(lane) ? 'In game' : L.standWords(lane.standing).words) : '';
    const name = [C.nameShown(T.name, T.brief || ''), L.runTag(lane.n), state].filter(Boolean).join(' · ');
    return word ? { word, src: face.shot || face.src, words: L.measuredWords(face.measured), kind: refKind(L.takeKind(face)), name } : null;
  }
  /** Keep the selection local to the picker until the user confirms. Resolve the actual files together. */
  async function linkAssets() {
    const d = sheet('Link assets from your game', h('p', { class: 'bc-pempty', text: 'Loading…' }));
    const picks = new Map();
    const msg = h('span', { role: 'status' });
    const add = h('button', { type: 'button', class: 'btn btn-primary', 'data-fk': 'create-link-add', disabled: true, text: 'Link selected', on: { click: async () => {
      if (!pickerActive(d) || add.disabled || list.inert) return;
      add.setAttribute('aria-disabled', 'true');
      list.inert = true;
      msg.textContent = 'Checking files…';
      const selected = [...picks.values()];
      const files = await Promise.all(selected.map(({ t, src, run }) => t.byHand ? { word: t.id, src, name: t.name, words: '', kind: fileKind(t) } : run ? fileNow(t.id, run) : null));
      if (!pickerActive(d)) return;
      const refs = new Map(S.draft.refs.map((b) => [b.word, b]));
      files.forEach((b, i) => {
        selected[i].button.classList.toggle('is-missing', !b);
        if (b) refs.set(b.word, b);
      });
      const missing = selected.filter((_, i) => !files[i]);
      if (missing.length || refs.size > C.MOST_REFS) {
        list.inert = false;
        add.removeAttribute('aria-disabled');
        msg.textContent = missing.length ? 'File unavailable · ' + missing.map(({ t }) => t.name).join(', ') : 'Choose up to ' + C.MOST_REFS + ' assets in total.';
        missing[0]?.button.focus();
        return;
      }
      setDraft({ ...S.draft, refs: [...refs.values()] });
      d.close();
      redrawSoon();
    } } });
    const list = await thingsList((t, src, button, run) => {
      if (picks.has(t.id)) picks.delete(t.id);
      else picks.set(t.id, { t, src, run, button });
      button.classList.remove('is-missing');
      button.setAttribute('aria-pressed', String(picks.has(t.id)));
      add.disabled = !picks.size;
      msg.textContent = picks.size + ' selected';
    }, true);
    if (!pickerActive(d)) return;
    for (const item of list.querySelectorAll('.bc-pitem:not(:disabled)')) item.setAttribute('aria-pressed', 'false');
    showList(d, list, h('div', { class: 'bc-pactions' }, msg, add));
  }
  /** The Library as the place a file comes from: a thing's file now as a reference or a file to bring; a thing as the look to match. */
  async function fromLibrary(to) {
    const d = sheet(to.kind === 'like' ? 'The look to match' : 'From the Library', h('p', { class: 'bc-pempty', text: '…' }));
    let choosing = 0;
    const list = await thingsList(async (t, src, item, run) => {
      if (to.kind === 'like') {
        setDraft({ ...S.draft, like: { word: t.id, name: t.name, src } });
        d.close();
        return redrawSoon();
      }
      const pick = ++choosing;
      const b = t.byHand ? { word: t.id, src, name: t.name, words: '', kind: fileKind(t) } : await fileNow(t.id, run);
      if (!pickerActive(d) || pick !== choosing) return;
      if (!b) {
        item.classList.add('is-missing');
        let error = d.querySelector('[role="alert"]');
        if (!error) d.append(error = h('p', { role: 'alert', class: 'bc-err' }));
        error.textContent = 'File unavailable · ' + t.name;
        return;
      }
      d.close();
      put(to, b);
    }, to.kind !== 'like');
    showList(d, list);
  }
  /** A take of one of a thing's runs: the things, then the takes of the one chosen, by run. */
  async function fromTake(to) {
    const d = sheet('A run\'s take', h('p', { class: 'bc-pempty', text: '…' }));
    let choosing = 0;
    const list = await thingsList(async (t, src, item) => {
      const pick = ++choosing;
      const got = await P.thing(t.id);
      if (!pickerActive(d) || pick !== choosing) return;
      const T = got && got.thing ? got.thing : null;
      if (!T) {
        item.classList.add('is-missing');
        let error = d.querySelector('[role="alert"]');
        if (!error) d.append(error = h('p', { role: 'alert', class: 'bc-err' }));
        error.textContent = 'Could not load takes for ' + t.name + '. Try again.';
        return;
      }
      // every take of every run in one grid, newest run first, each tile its run and stage
      const shown = C.nameShown(T.name, T.brief || '');
      const seen = new Set();
      const takes = [];
      for (const l of T.lanes.slice().sort((a, b) => b.n - a.n)) {
        l.cells.forEach((c, i) => {
          let ordinal = 0;
          for (const k of c ? c.takes : []) {
            const word = P.bench.takeWord(k);
            if (!word || k.beside || seen.has(word)) continue;
            ordinal++;
            if (!k.src) continue;
            seen.add(word);
            takes.push({ k, word, run: L.runTag(l.n), stage: L.stageName(T.stages[i].word, T.stageTitles), ordinal });
          }
        });
      }
      const grid = h('div', { class: 'bc-pgrid bc-ptakes' });
      const more = h('button', { type: 'button', class: 'btn btn-sm', 'data-fk': 'create-more-takes', on: { click: () => append(true) } }, 'Show more takes');
      let count = 0;
      function append(focus) {
        const before = count;
        for (const { k, word, run, stage, ordinal } of takes.slice(before, before + 48)) {
          const tag = run + ' · ' + stage + ' · Take ' + ordinal;
          grid.append(h('button', { class: 'bc-pitem', type: 'button', 'data-take': word, title: tag + ' · ' + L.measuredWords(k.measured), 'aria-label': tag, on: { click: () => {
            if (!pickerActive(d)) return;
            d.close();
            put(to, { word, src: k.src, words: L.measuredWords(k.measured), kind: k.mesh ? 'mesh' : 'image', name: shown + ' · ' + tag });
          } } }, X.pic(k.src, 72, { m: k.measured, alt: '' }), h('span', { class: 'bc-prun-n', text: run + ' · ' + ordinal }), h('span', { class: 'bc-pstage', text: stage })));
          count++;
        }
        more.hidden = count >= takes.length;
        if (focus) grid.children[before]?.focus();
      }
      append(false);
      const back = h('button', { class: 'btn btn-sm btn-quiet', type: 'button', on: { click: () => {
        showList(d, list);
        item.focus();
      } } }, ic('left', 12), shown);
      showList(d, h('p', { class: 'bc-pback' }, back, ' · ' + takes.length + (takes.length === 1 ? ' take' : ' takes')), takes.length ? grid : h('p', { class: 'bc-pempty', role: 'status', text: 'No pictures available from these runs.' }), more);
      back.focus();
    });
    showList(d, list);
  }

  // -------------------------------------------------------------------------------------------- fits
  let fitT = 0;
  /** What a check would ask now: the keys of the files brought to the stage it starts at not measured yet. */
  let fitWant = '';
  function fitsWanted() {
    const st = stageNow();
    if (!recipeNow() || !st || atFirst()) return '';
    const keys = st.asks.map((a) => (S.draft.bring[a.input] ? C.fitKey(st.step, a.input, S.draft.bring[a.input].word, S.draft.inputs) : null)).filter((k) => k && !S.fits[k]);
    return keys.length ? JSON.stringify(keys) : '';
  }
  /**
   * Each brought file of the stage it starts at measured against what it is brought for (once per file, input and
   * inputs), 250 ms after what it would ask last changed: a redraw that changes nothing leaves a waiting check to fire.
   */
  function checkFits() {
    const want = fitsWanted();
    if (want === fitWant && (fitT || !want)) return;
    clearTimeout(fitT);
    fitT = 0;
    fitWant = want;
    if (!want) return;
    fitT = window.setTimeout(async () => {
      fitT = 0;
      fitWant = '';
      const r = recipeNow();
      const st = stageNow();
      if (!r || !st || atFirst()) return;
      const p = presetNow();
      const fits = S.fits;
      for (const a of st.asks) {
        const b = S.draft.bring[a.input];
        if (!b) continue;
        const key = C.fitKey(st.step, a.input, b.word, S.draft.inputs);
        if (S.fits[key]) continue;
        S.fits[key] = 'pending';
        const q = { recipe: r.id, preset: p ? p.name : '', step: st.step, input: a.input, with: b.word };
        for (const k of Object.keys(S.draft.inputs)) if (S.draft.inputs[k].trim()) q['input.' + k] = S.draft.inputs[k].trim();
        const got = await P.fits(q);
        // A different recipe, preset or visit may ask about the same file and step.
        if (S.fits !== fits || !isOpen()) return;
        S.fits[key] = got && typeof got.ok === 'boolean' ? got : { ok: false, measured: '', becomes: null, miss: 'It is not here: bring it again' };
        redrawSoon();
      }
    }, 250);
  }

  // -------------------------------------------------------------------------------------------- the panel
  const TABS = () => (S.sent ? [['notes', 'Notes'], ['context', 'Context']] : [['setup', 'Setup'], ['context', 'Context']]);
  function drawTabs() {
    const n = C.contextCount(methodDraft(S.draft), S.stages);
    const tabs = TABS();
    if (!tabs.some((t) => t[0] === S.tab)) S.tab = tabs[0][0];
    shell.drawTabs(tabs.map(([id, label]) => ({ id, label, n: id === 'context' ? n : id === 'notes' ? 1 : 0 })), S.tab);
  }
  function setTab(id) {
    S.tab = id;
    S.keys.pane = '';
    drawPanel();
  }
  const sec = (label, kids, cls) => h('section', { class: 'bn-psec ' + (cls || '') }, label ? h('h2', { class: 'bn-eyebrow', text: label }) : null, kids);
  /** Setup: the recipe's inputs (those the stage does not hold), the way as rows, the rest under More. */
  // A shelf update changes the methods, even while another field has the selection or an open fold.
  function drawMethods() {
    const slot = pane.querySelector('.bc-methods');
    if (!(slot instanceof HTMLElement)) return;
    const ps = presets();
    const cur = presetNow();
    const partial = !atFirst() || S.draft.stop || S.draft.skip.length;
    const key = JSON.stringify([ps.map(method), cur?.name, partial, cost.needsSetup]);
    if (key === S.keys.methods && slot.hasAttribute('data-filled')) return;
    S.keys.methods = key;
    slot.setAttribute('data-filled', '');
    const visible = ps.length && C.wayMatters(S.stages, S.draft, ps);
    const way = visible ? sec('Generation method', h('div', { class: 'bc-ways', role: 'radiogroup', 'aria-label': 'Generation method', 'data-fk': 'create-way' }, ps.map((p) => {
      const on = Boolean(cur && p.name === cur.name);
      const c = costOf(p) || costByUses(p);
      const services = L.wayReady(p.uses);
      const scoped = on && typeof cost.needsSetup === 'boolean';
      const full = services.state === 'ready' && p.ready === false ? 'missing' : services.state;
      const state = scoped && cost.needsSetup ? 'missing' : scoped && partial && !cost.needsSetup ? services.state : full;
      const status = state === 'ready' ? 'Ready' : state === 'missing' ? partial && !scoped ? 'Full run needs setup' : 'Not set up' : 'Not checked';
      const names = p.uses.map((u) => u.name).filter(Boolean);
      const face = C.wayFace(p);
      // The stock summary describes three takes, but the count is a choice above this row.
      const line = S.recipe.id === 'sprite' && p.name === 'default' ? 'An image model paints the sprite' : face.line || (names.length ? names.join(', ') : null);
      const label = face.name || (p.name === 'default' ? 'The recipe\'s own' : L.cap(p.name));
      const maker = ['character-3d', 'object-3d'].includes(S.recipe.id) && p.name === 'default'
        ? p.stages.flatMap(g => g.steps).find(s => s.id === 'model' && !s.off)?.ways.find(w => w.here && w.ready)?.name : null;
      const concept = on && S.recipe.id === 'character-3d' && atFirst() ? p.stages.flatMap(g => g.steps).find(s => s.id === 'concept' && !s.off)?.name : null;
      const hint = maker ? 'Currently ' + maker : on && !partial ? line : null;
      const tip = !c.paid ? null : c.names.length ? c.names.join(' and ') + ' · Approve charges in Agent Chat' : 'Paid service · Approval required';
      return h('button', { class: 'bc-way' + (on ? ' is-on' : ''), type: 'button', role: 'radio', 'aria-checked': String(on), tabindex: on ? '0' : '-1', 'data-preset': p.name, 'data-fk': 'create-way-' + p.name,
        'aria-description': tip, 'data-tip': tip, on: { click: () => choosePreset(p.name) } },
        h('span', { class: 'bc-wayn' }, h('b', { text: label }),
          concept && !partial && (maker || p.name !== 'default') ? h('span', { text: concept + ' concepts · ' + (maker || label) + ' model, rig and clips' }) : hint ? h('span', { text: hint }) : null),
        h('span', { class: 'bc-readiness' }, h('span', { class: 'ws-rdot r-' + state, 'aria-hidden': 'true' }), status),
        costMarkEl(c),
        h('span', { class: 'bc-radio', 'aria-hidden': 'true' }, on ? ic('check', 11) : null));
    }))) : null;
    K.keepFocus(slot, () => fill(slot, way));
  }
  function setupPane() {
    const r = recipeNow();
    if (!r) return h('p', { class: 'bc-pnone', text: 'Choose what to make' });
    const md = model();
    const onStage = atFirst() ? C.stageFields(md).map((f) => f.name) : [];
    const row = (f) => P.field(f, S.draft.inputs[f.name] || '', 'bc-' + f.name);
    const grips = r.id === 'object-3d' ? md.groups.flatMap((g) => g.fields).filter((f) => f.name === 'holds') : [];
    const groups = md.groups.map((g) => {
      const fs = g.fields.filter((f) => onStage.indexOf(f.name) < 0 && !grips.includes(f));
      return fs.length ? sec(null, h('div', { class: 'ws-sgrows' }, fs.map(row)), 'bc-g-' + g.id) : null;
    });
    const chat = md.groups.flatMap((g) => g.chat);
    const way = h('div', { class: 'bc-methods' });
    const plainRow = (name, label, value, ph) => h('div', { class: 'ws-sfield', 'data-field': name },
      h('span', { class: 'ws-slabel' }, h('label', { for: 'bc-' + name, text: label })),
      h('input', { id: 'bc-' + name, name, value, maxlength: name === 'note' ? 300 : 60, placeholder: ph, autocomplete: 'off', 'data-fk': 'create-' + name }),
      h('p', { class: 'ws-ferr', id: 'bc-' + name + '-e', role: 'alert', hidden: true }));
    // a recipe whose inputs are all of More (a captured or custom one's): they show open, with their labels
    const open = groups.some(Boolean) ? null : md.more.length ? sec(null, h('div', { class: 'ws-sgrows' }, md.more.map(row)), 'bc-g-more') : null;
    const more = [...grips.map(row), ...(open ? [] : md.more.map(row)), S.draft.from ? null : plainRow('name', 'Name', S.draft.name, 'From the brief'), plainRow('note', 'Note', S.draft.note, 'For your agent')].filter(Boolean);
    const fold = h('details', { class: 'bn-psec bn-more-opts bc-more', 'data-fk': 'create-more' }, h('summary', { class: 'bn-eyebrow' }, grips.length && S.draft.inputs.holds ? 'Advanced · ' + S.draft.inputs.holds : 'Advanced options', ic('down', 12)), h('div', { class: 'ws-sgrows' }, more));
    // how many takes, where the run starts at the stage that makes them: 1 to the recipe's number (with 1, no pick)
    const tk = takesNow();
    const nTakes = tk ? Math.min(tk.most, S.draft.takes || tk.most) : 0;
    const takesRow = tk ? sec(null, h('div', { class: 'ws-sgrows' }, h('div', { class: 'ws-sfield bc-takes', 'data-field': 'takes' },
      h('span', { class: 'ws-slabel', id: 'bc-takes-l', text: nTakes === 1 ? 'Auto-pick' : 'Takes' }),
      h('span', { class: 'bc-tchips', role: 'radiogroup', 'aria-labelledby': 'bc-takes-l', 'data-fk': 'create-takes' }, Array.from({ length: tk.most }, (_, i) => i + 1).map((n) => h('button', {
        class: 'bc-tchip' + (n === nTakes ? ' is-on' : ''), type: 'button', role: 'radio', 'aria-checked': String(n === nTakes), tabindex: n === nTakes ? '0' : '-1', 'data-pick': String(n),
        'aria-label': n === 1 ? '1 take · picked automatically' : n + ' takes', title: n === 1 ? 'One take: picked without asking' : n + ' takes to pick from', on: { click: () => chooseTakes(n === tk.most ? null : n) },
      }, String(n))))))) : null;
    const files = chat.length ? sec('Share in Agent Chat', h('p', { class: 'ws-chatline', tabindex: '0', title: chat.map((f) => f.label + ': ' + f.long).join('\n') + '\nShare in Agent Chat' }, ic('chat', 12), h('span', { text: chat.map((f) => f.label).join(' · ') }))) : null;
    return [groups, open, takesRow, way, fold, files];
  }
  function chooseTakes(n) {
    if (S.sent || S.draft.takes === n) return;
    setDraft({ ...S.draft, takes: n });
    S.keys = {};
    draw();
  }
  function choosePreset(name) {
    if (S.sent || S.draft.preset === name) return;
    setDraft({ ...S.draft, preset: name });
    S.fits = {};
    S.keys = {};
    draw();
  }
  /** A row of what the run reads: its picture, its name and where it goes, and a press that takes it out. */
  function ctxRow(pic, name, sub, fk, drop) {
    return h('div', { class: 'bc-crow', 'data-fk': fk }, pic, h('span', { class: 'bc-cmain' }, h('b', { text: name }), sub ? h('span', { text: sub }) : null),
      h('button', { class: 'btn btn-ghost btn-icon btn-sm', type: 'button', 'aria-label': 'Take out ' + name, title: 'Take out', on: { click: drop } }, ic('x', 13)));
  }
  /** Context: everything the run will read, each removable: what is brought, the references, the look to match, what is kept. */
  function contextPane() {
    const st = stageNow();
    const d = methodDraft(S.draft);
    const asks = st && !atFirst() ? st.asks.filter((a) => d.bring[a.input]) : [];
    const brought = asks.length ? sec('Brought', asks.map((a) => {
      const b = d.bring[a.input];
      return ctxRow(X.face(b.kind, b.src, 40), b.name || b.word, '› ' + st.title + (b.words ? ' · ' + b.words : ''), 'create-ctx-' + a.input, () => unbring(a.input));
    })) : null;
    // the references and the look to match, each a row; while there is room, an empty tile adds a picture and Look adds
    // a Library thing as the look to match
    const like = d.like ? ctxRow(X.pic(d.like.src, 40, { alt: '' }), d.like.name || d.like.word, 'The look to match', 'create-ctx-like', () => {
      setDraft({ ...S.draft, like: null });
      redrawSoon();
    }) : null;
    const addRef = S.sent || d.refs.length >= C.MOST_REFS ? null : h('button', { class: 'bc-cadd', type: 'button', 'data-fk': 'create-ctx-ref-add', 'aria-label': 'Add a reference picture', title: 'Reference: choose, drop or paste (' + MOD + '+V)', on: { click: () => chooseFile({ kind: 'ref' }) } },
      h('span', { class: 'bc-caddi', 'aria-hidden': 'true' }, ic('image', 16), h('span', { class: 'bc-caddp' }, ic('plus', 10))));
    if (addRef) dropOn(addRef, { kind: 'ref' });
    const addLike = S.sent || d.like ? null : h('button', { class: 'btn btn-sm btn-quiet bc-addlike', type: 'button', 'data-fk': 'create-like', title: 'Match a Library look', on: { click: () => fromLibrary({ kind: 'like' }) } }, ic('plus', 12), 'Look');
    const refs = sec('References', [
      d.refs.map((b, i) => ctxRow(X.face(b.kind, b.src, 40), b.name || b.word, b.words, 'create-ctx-ref-' + i, () => dropRef(i))), like,
      addRef || addLike ? h('div', { class: 'bc-cadds' }, addRef, addLike) : null,
    ]);
    const keptList = d.from ? d.from.kept.filter((k) => d.dropped.indexOf(k.key) < 0) : [];
    const kept = keptList.length ? sec('Kept · ' + d.from.tag, h('div', { class: 'bc-kept' }, keptList.map((k) => h('span', { class: 'ws-chip ws-kchip', title: (k.label || k.key) + ': ' + k.value },
      h('b', { text: L.optionWords(null, k.key.slice(k.key.indexOf('.') + 1)) }), ' ' + L.valueWords(k.value),
      S.sent ? null : h('button', { type: 'button', class: 'ws-kdrop', 'aria-label': 'Drop ' + k.key, title: 'Drop: the recipe\'s value', on: { click: () => {
        setDraft({ ...S.draft, dropped: [...S.draft.dropped, k.key] });
        redrawSoon();
      } } }, ic('x', 10)))))) : null;
    // what the run leaves out: the stages it skips and where it stops, each taken out with its x
    const out = C.leftOut(S.stages, d);
    const outChip = (o, k, words) => h('span', { class: 'ws-chip ws-kchip', 'data-fk': 'create-ctx-' + k + '-' + o.stage }, o.title,
      S.sent ? null : h('button', { type: 'button', class: 'ws-kdrop', 'aria-label': words + ' ' + o.title, title: words, on: { click: () => unplan(o.stage, k) } }, ic('x', 10)));
    const left = out.skips.length || out.stop ? sec('Left out', [
      out.skips.length ? h('div', { class: 'bc-outrow' }, h('span', { class: 'bc-outk', text: 'Skips' }), h('span', { class: 'bc-kept' }, out.skips.map((o) => outChip(o, 'skip', 'Run it')))) : null,
      out.stop ? h('div', { class: 'bc-outrow' }, h('span', { class: 'bc-outk', text: 'Stops at' }), h('span', { class: 'bc-kept' }, outChip(out.stop, 'stop', 'Run to the end'))) : null,
    ]) : null;
    return [brought, refs, kept, left];
  }
  /** Notes, once Make sent it: the request as the shared panel's card, led by its brief; its state and the agent's replies. */
  function notesPane() {
    const q = S.sent;
    const pill = L.requestPill(q.state, Boolean(S.listening));
    const { title } = P.bench.cardTitle(q, 'New run');
    const said = P.bench.runBrief(q);
    const out = C.leftOut(S.stages, { start: null, skip: S.stages.filter((g) => g.steps.some((s) => (q.skip || []).indexOf(s) >= 0)).map((g) => g.stage), stop: null });
    const card = NP.card({
      n: q.n, name: title, label: 'Request ' + q.n + ': ' + title + ', ' + pill.words, state: pill,
      meta: [q.recipeTitle || X.recipeTitle(q.recipe), q.inputs.size ? q.inputs.size.replace('x', '×') : null, out.skips.length ? 'skips ' + out.skips.map((o) => o.title).join(', ') : null, h('span', { title: String(q.sentAt).slice(0, 16).replace('T', ' '), text: L.when(q.sentAt, X.now()) })],
      words: said && said !== title ? said : null, wordsTitle: 'Your words',
      replies: q.thread.map((m) => {
        const p = L.requestPill(m.status, true);
        return { who: 'agent', icon: p.icon, state: p, time: L.when(m.at, X.now()), title: m.at.slice(0, 16).replace('T', ' '), say: m.say };
      }),
      attrs: { 'data-request': String(q.n), 'data-state': q.state, 'data-kind': 'run' },
    });
    const banner = !S.listening && q.state === 'sent' ? NP.banner({ words: 'Awaiting pickup', help: 'Your agent has not picked up this request yet. It is saved, and reaches your agent when it checks again.', say: 'check my Workshop requests' }) : null;
    NP.draw(pane, { cards: [card], banner });
  }
  function drawPanel() {
    drawTabs();
    // Follow the chosen radio only if the user is still in its group when the reply arrives.
    const group = pane.querySelector('.bc-way:focus') ? '.bc-way' : pane.querySelector('.bc-tchip:focus') ? '.bc-tchip' : null;
    const key = JSON.stringify([S.tab, S.recipe ? S.recipe.id : null, S.draft.preset, S.draft.start, S.draft.skip, S.draft.stop, S.tab === 'context' ? [S.draft.bring, S.draft.refs, S.draft.like, methodDraft(S.draft).dropped] : null, S.sent, S.listening, S.recipe ? S.stages.length : 0]);
    if (key !== S.keys.pane) {
      S.keys.pane = key;
      const top = pane.scrollTop;
      if (S.tab === 'notes' && S.sent) notesPane();
      else K.keepFocus(pane, () => fill(pane, S.tab === 'context' ? contextPane() : setupPane()));
      pane.scrollTop = top;
      tidyFields();
    }
    drawMethods();
    markSizes();
    drawFoot();
    if (group) pane.querySelector(group + '[aria-checked=true]')?.focus();
  }
  /**
   * The quick values beside a field: named by their label, no tip of their own (a tip beside one covers the next); a
   * field with quick values keeps its hint as its description, no tip (on a narrow panel it would cover them).
   */
  function tidyFields() {
    for (const i of el.root.querySelectorAll('.ws-sctl:has(.ws-qpicks) input[title]')) {
      i.setAttribute('aria-description', i.getAttribute('title') || '');
      i.removeAttribute('title');
    }
    for (const b of el.root.querySelectorAll('.ws-qpick[title]')) {
      b.setAttribute('aria-label', b.getAttribute('title') || '');
      b.removeAttribute('title');
    }
  }
  /** A size typed that does not read as one: its field marked, the form it takes said under it (Make is off meanwhile). */
  function markSizes() {
    const r = recipeNow();
    const bad = r && !S.sent ? C.sizeProblem(r.inputs, S.draft.inputs) : null;
    for (const row of el.root.querySelectorAll('.ws-sfield[data-size-bad]')) {
      if (bad && row.getAttribute('data-field') === bad.field) continue;
      row.removeAttribute('data-size-bad');
      clearErr(row);
    }
    const row = bad ? el.root.querySelector('.ws-sfield[data-field="' + CSS.escape(bad.field) + '"]') : null;
    const said = row ? row.querySelector('.ws-ferr') : null;
    if (!bad || !(row instanceof HTMLElement) || !(said instanceof HTMLElement)) return;
    row.classList.add('is-bad');
    row.setAttribute('data-size-bad', '');
    said.hidden = false;
    said.textContent = bad.words;
    for (const c of row.querySelectorAll('input[type="text"]')) {
      c.setAttribute('aria-invalid', 'true');
      c.setAttribute('aria-describedby', said.id);
    }
  }
  /**
   * The foot: the cost line (in its place, quietly in the warning tone, the checks a skip leaves out: the owner's risk),
   * where it goes in the game, a refusal not said at a field.
   */
  const err = h('p', { class: 'bc-err', role: 'alert', hidden: true });
  function drawFoot() {
    shell.foot.hidden = !recipeNow() || Boolean(S.sent);
    if (shell.foot.hidden) {
      S.keys.foot = '';
      fill(shell.foot);
      return;
    }
    const c = costNow();
    const m = makeNow();
    const goes = S.draft.from ? L.goesWords(S.draft.from.goes) : null;
    const unchecked = C.leftOut(S.stages, S.draft).unchecked;
    const local = pending(S.draft);
    const attempt = delivery?.attempt || local;
    const check = Boolean(delivery ? delivery.checking : attempt && !S.sending);
    const recheck = !S.sending && !check && cost.failed;
    const earlier = delivery ? delivery.view : check && !attempt.absent ? attempt.view || unknownView() : null;
    const draft = earlier && JSON.stringify(C.readDraft(S.draft));
    const edited = earlier && earlier.draft !== draft;
    const separate = earlier && (edited || earlier.offer !== cost.offer || earlier.quote.text !== c.text);
    const other = local && local !== attempt && !local.absent;
    const unconfirmed = other && local.view && local.view.draft === draft && local.view.offer === cost.offer;
    const draftLabel = unconfirmed ? titleOf(S.recipe) + ' · Unconfirmed' : earlier?.draft && edited && local === attempt ? 'Unsent edits' : 'Current draft';
    const requestLabel = earlier?.title;
    const next = recent?.recipe === S.draft.recipe;
    const reported = !m.on && m.why ? [...el.stage.querySelectorAll('.bc-fit.is-miss')].find(node => node.getAttribute('data-reason') === m.why)?.id : null;
    const invalidSize = !m.on && !fileWork.size && C.sizeProblem(S.recipe.inputs, S.draft.inputs);
    const key = JSON.stringify([c, reported, invalidSize, goes, next, unchecked, m, check, attempt?.absent, recheck, Boolean(cost.got), earlier?.title, earlier?.quote, separate, draftLabel]);
    if (key === S.keys.foot) return;
    S.keys.foot = key;
    const priceId = separate ? 'bc-earlier' : 'bc-estimate';
    const showWhy = !check && !reported && !m.on && !S.sending && m.why !== c.text;
    const about = !check ? priceId + (reported ? ' ' + reported : showWhy ? ' bc-needed' : '') : !earlier ? 'bc-check' : S.sending ? priceId : priceId + ' bc-check';
    let action = next ? 'Send as new request' : 'Send to agent';
    if (recheck) action = 'Check cost again';
    if (check) action = separate ? 'Check earlier request' : 'Check request';
    if (S.sending) {
      if (check) action = separate ? 'Checking earlier request…' : 'Checking…';
      else action = separate ? 'Sending earlier request…' : 'Sending…';
    }
    const send = h('button', { class: 'btn btn-primary bc-make', type: 'button', 'data-fk': check ? 'create-check' : 'create-make',
      'aria-describedby': about, disabled: check ? S.sending || X.off() : !m.on,
      'aria-disabled': !check && !cost.got && m.on ? 'true' : null, 'aria-keyshortcuts': S.sending ? null : 'Control+Enter Meta+Enter',
      title: check || recheck || S.sending ? null : m.on ? 'Request this run from your agent' : m.why, on: { click: () => make() } },
      ic(check || recheck ? 'search' : 'send', 15), action,
      S.sending ? null : h('span', { class: 'kbd', 'aria-hidden': 'true', text: MOD + ' ↵' }));
    K.keepFocus(shell.foot, () => fill(shell.foot,
      quoteLine(c, separate ? draftLabel : requestLabel, false, separate && earlier.quote.paid),
      goes ? h('span', { class: 'ws-goes' + (goes.replaces ? ' is-replace' : ''), title: goes.long }, ic('pin', 12), goes.words) : null,
      unchecked.length ? h('b', { class: 'bc-unchecked', 'data-fk': 'create-unchecked' }, ic('alert', 13), unchecked.join(', ') + ' skipped') : null,
      earlier && separate ? quoteLine(earlier.quote, requestLabel, true) : null,
      check && (!S.sending || !earlier) ? h('div', { class: 'bc-needed', role: 'status', id: 'bc-check', text: attempt.absent ? 'No receipt yet. Review requests before retrying.' : 'Delivery unconfirmed. Checking won’t resend.' })
        : showWhy && invalidSize ? h('button', { type: 'button', class: 'btn btn-sm btn-quiet bc-needed', id: 'bc-needed', 'data-fk': 'create-fix-size', title: invalidSize.words, on: { click: focusSize } }, 'Edit size')
        : showWhy ? h('div', { class: 'bc-needed', id: 'bc-needed', role: 'status', text: m.why }) : null, err, send,
      check && !S.sending && attempt.absent ? h('div', { class: 'bc-costline' },
        h('a', { class: 'btn btn-quiet btn-sm', href: '#/workshop/runs' }, 'Review requests'),
        h('button', { class: 'btn btn-sm', 'data-fk': 'create-retry', type: 'button', 'aria-describedby': 'bc-estimate', disabled: !m.on, 'aria-disabled': !cost.got && m.on ? 'true' : null, on: { click: () => make(true) } }, cost.failed ? 'Check cost again' : 'Retry current draft')) : null));
    const active = document.activeElement;
    if (active instanceof HTMLElement && pane.contains(active)) {
      const b = active.getBoundingClientRect(), r = pane.getBoundingClientRect();
      if (b.top < r.bottom && b.bottom > r.top && (b.top < r.top + 4 || b.bottom > r.bottom - 4)) {
        active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }
  }

  // -------------------------------------------------------------------------------------------- what is typed
  /** What the form holds now: the recipe inputs (a list's items joined), the name and the note. */
  function readForm() {
    const fd = new FormData(el.root);
    const md = model();
    const lists = new Set([...md.groups.flatMap((g) => g.fields), ...md.more].filter((f) => f.control === 'list' || f.control === 'toggles').map((f) => 'input.' + f.name));
    const inputs = { ...S.draft.inputs };
    for (const k of new Set(fd.keys())) {
      if (k.indexOf('input.') !== 0) continue;
      const vs = fd.getAll(k).filter((v) => typeof v === 'string');
      inputs[k.slice(6)] = lists.has(k) ? L.listText(vs.join(',')) : vs[0] || '';
    }
    // a choice whose chips are all off sends nothing: what the form no longer holds is cleared
    for (const f of [...md.groups.flatMap((g) => g.fields), ...md.more]) if ((f.control === 'chips' || f.control === 'toggles') && el.root.querySelector('[name="input.' + CSS.escape(f.name) + '"]') && !fd.has('input.' + f.name)) inputs[f.name] = '';
    const name = fd.get('name');
    const note = fd.get('note');
    return { inputs, name: typeof name === 'string' ? name : S.draft.name, note: typeof note === 'string' ? note : S.draft.note };
  }
  let typed = 0;
  function onTyped(ev) {
    if (el.root.hasAttribute('data-loading') || S.sent || (S.sending && !delivery && !S.draft.recipe) || !(ev.target instanceof HTMLElement) || ev.target === el.file) return;
    const got = readForm();
    // Blur repeats the last input. Rewriting it could erase a newer edit from another tab.
    if (got.name === S.draft.name && got.note === S.draft.note &&
      Object.keys(got.inputs).every((key) => got.inputs[key] === S.draft.inputs[key])) {
      const failed = failedWrite;
      if (ev.type === 'change' && failed && failed.draft === S.draft &&
        JSON.stringify(K.store.get(failed.key)) === failed.previous) save();
      return;
    }
    const row = ev.target.closest('.ws-sfield.is-bad');
    if (row) clearErr(row);
    setDraft({ ...S.draft, ...got });
    if (!S.draft.recipe) {
      briefError.hidden = true;
      return briefState();
    }
    drawFrame();
    facts();
    markSizes();
    clearTimeout(typed);
    typed = window.setTimeout(() => {
      checkFits();
      drawTop();
    }, 200);
  }
  el.root.addEventListener('input', onTyped);
  el.root.addEventListener('change', onTyped);
  el.root.addEventListener('submit', (ev) => ev.preventDefault());
  el.root.addEventListener('keydown', (ev) => {
    const radio = ev.target instanceof HTMLButtonElement && ev.target.matches('.bc-tchip,.bc-way') ? ev.target : null;
    if (radio && !ev.altKey && !ev.ctrlKey && !ev.metaKey) {
      const all = [...radio.parentElement.querySelectorAll('button[role="radio"]:enabled')];
      const i = all.indexOf(radio);
      const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[ev.key];
      const to = ev.key === 'Home' ? 0 : ev.key === 'End' ? all.length - 1 : step ? (i + step + all.length) % all.length : -1;
      if (to >= 0) {
        ev.preventDefault();
        const target = all[to];
        if (target instanceof HTMLButtonElement) target.click();
        return;
      }
    }
    // Holding Enter through a cost check is not another press on Send.
    if (ev.key === 'Enter' && ev.repeat && ev.target instanceof HTMLButtonElement && shell.foot.contains(ev.target)) {
      ev.preventDefault();
      return;
    }
    if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
      ev.preventDefault();
      if (!ev.repeat) make();
    } else if (ev.key === 'Enter' && ev.target instanceof HTMLInputElement && ev.target.type !== 'button') ev.preventDefault();
  });

  // -------------------------------------------------------------------------------------------- Make
  function clearErr(row) {
    row.classList.remove('is-bad');
    const said = row.querySelector('.ws-ferr');
    if (said instanceof HTMLElement) said.hidden = true;
    for (const c of row.querySelectorAll('[aria-invalid]')) {
      c.removeAttribute('aria-invalid');
      c.removeAttribute('aria-describedby');
    }
  }
  /** A refusal said at the field it names (the Setup tab opened, its fold open, the field focused), else in the foot. */
  function showErr(field, text) {
    let row = field ? el.root.querySelector('[data-field="' + CSS.escape(field) + '"]') : null;
    if (field && !row && S.tab !== 'setup') {
      setTab('setup');
      row = el.root.querySelector('[data-field="' + CSS.escape(field) + '"]');
    }
    const said = row ? row.querySelector('.ws-ferr') : null;
    if (!row || !(said instanceof HTMLElement)) {
      err.hidden = false;
      err.textContent = text;
      return X.say(text, true, { icon: 'alert' });
    }
    row.classList.add('is-bad');
    said.hidden = false;
    said.textContent = text;
    const fold = row.closest('details');
    if (fold instanceof HTMLDetailsElement) fold.open = true;
    for (const c of row.querySelectorAll('input,textarea')) {
      c.setAttribute('aria-invalid', 'true');
      c.setAttribute('aria-describedby', said.id);
    }
    const ctl = row.querySelector('textarea,input:checked,input:not([type="radio"]):not([type="checkbox"]),input');
    if (ctl instanceof HTMLElement) ctl.focus();
  }
  // Only an explicit refusal before publication restores Send. Lost replies and conversion
  // failures keep the check-only path, even if the server returned JSON with ok:false.
  function confirmed(out, draft) {
    const q = out?.ok === true && typeof out.prior === 'boolean' ? out.request : null;
    if (!q || !Number.isSafeInteger(q.n) || q.n < 1 || q.kind !== 'run' || q.recipe !== draft.recipe ||
      !q.inputs || typeof q.inputs !== 'object' || Array.isArray(q.inputs) || Object.values(q.inputs).some(v => typeof v !== 'string') ||
      (q.name !== null && typeof q.name !== 'string') || !Array.isArray(q.thread) ||
      !['sent', 'seen', 'asked', 'declined', 'running', 'done', 'withdrawn'].includes(q.state) ||
      !q.price || !Array.isArray(q.price.steps) || q.price.steps.some(s => !s || typeof s.label !== 'string' || typeof s.step !== 'string' ||
        typeof s.known !== 'boolean' || (s.provider !== null && typeof s.provider !== 'string'))) return null;
    return q;
  }
  function focusSize() {
    S.tab = 'setup';
    drawPanel();
    const name = C.sizeProblem(S.recipe.inputs, S.draft.inputs)?.field || 'size';
    const field = el.root.querySelector('[data-field="' + CSS.escape(name) + '"] input');
    const details = field?.closest('details');
    if (details) details.open = true;
    if (field instanceof HTMLInputElement) field.focus();
  }
  async function make(retry = false) {
    if (!S.draft || S.sending || S.sent) return;
    if (el.root.hasAttribute('data-loading')) return;
    if (!S.draft.recipe) return sendBrief();
    if (!S.recipe) return;
    const opener = document.activeElement;
    const submitted = S.draft;
    const prior = pending(submitted);
    const checking = Boolean(prior && !retry);
    if (!checking && C.sizeProblem(S.recipe.inputs, S.draft.inputs)) return focusSize();
    if ((retry && !prior?.absent) || (!checking && !makeNow().on)) return;
    if (!origin) return showErr(null, 'Reopen Workshop to send this request.');
    if (!checking && !cost.got) return X.say(costNow().text, false);
    if (!checking && cost.failed) {
      const refresh = cost.waiting;
      clearCost();
      if (refresh) return draw();
      drawTop();
      return;
    }
    const offer = cost.offer;
    const priorView = prior?.view;
    const attempt = prior || { id: origin + '.' + crypto.randomUUID().replaceAll('-', '') };
    if (!checking) {
      const preset = presetNow();
      const size = submitted.inputs.size;
      const way = preset && C.wayFace(preset).name;
      const name = S.recipe.id === 'sprite' && way ? way + ' Sprite' : [titleOf(S.recipe), way].filter(Boolean).join(' · ');
      const title = /^\d+x\d+$/.test(size) ? name + ' · ' + size.replace('x', '×') : name;
      attempt.view = { title, quote: costNow(), draft: JSON.stringify(C.readDraft(submitted)), offer };
    }
    const fallback = unknownView();
    delivery = { attempt, checking, view: checking && attempt.absent ? null : attempt.view || fallback };
    remember(submitted, attempt);
    S.sending = true;
    drawTop();
    err.hidden = true;
    for (const row of el.root.querySelectorAll('.ws-sfield.is-bad')) clearErr(row);
    const fields = C.requestFields(methodDraft(submitted), S.stages, takesNow());
    const action = checking ? 'workshop-receipt' : 'workshop-request';
    const out = await X.send({ ...fields, action, intent: attempt.id, ...(checking ? {} : { offer }) });
    const changed = !out.ok && 'decision' in out && out.decision === 'conflict';
    // A delayed original can reach Home after an absence and before a changed retry.
    // A conflict for the quoted fields means the saved request belongs to a different plan.
    if (changed && (!checking || attempt.view?.draft === JSON.stringify(C.readDraft(submitted)))) {
      attempt.view = null;
      delivery.view = fallback;
      if (isOpen() && S.draft) drawFoot();
    }
    const result = changed ? await X.send({ action: 'workshop-receipt', intent: attempt.id }) : out;
    const q = confirmed(result, submitted);
    const refused = !checking && !out.ok && 'decision' in out && out.decision === 'rejected';
    attempt.absent = checking && !out.ok && 'decision' in out && out.decision === 'absent';
    delivery = null;
    S.sending = false;
    // A rejected retry says nothing about an earlier send that may still be in transit.
    if (refused && retry) attempt.view = priorView;
    else if (refused || q) remember(submitted, null);
    // A lost reply to a changed retry leaves two possible prices for the same request ID.
    else if (retry && (!priorView || priorView.draft !== attempt.view?.draft || priorView.offer !== attempt.view?.offer)) {
      attempt.view = null;
    }
    if (!q) {
      if (refused && 'code' in out && out.code === 'offer-changed' && isOpen() && S.draft === submitted) {
        clearCost();
        drawTop();
        err.hidden = false;
        err.textContent = out.error;
        await draw();
        if (isOpen() && S.draft === submitted && document.activeElement === document.body) {
          el.root.querySelector('.bc-way.is-on')?.focus();
        }
        return;
      }
      if (isOpen() && S.draft) { drawTop(); briefState(); }
      if (refused && !out.ok && S.draft === submitted) return showErr(out.field || null, out.error);
      X.say(refused ? 'Request refused.' : attempt.absent ? 'No receipt yet.' : 'Check delivery before sending again.', S.draft !== submitted, { icon: 'alert' });
      if (isOpen() && submitted === S.draft && document.activeElement === document.body) el.root.querySelector('[data-fk="create-check"]')?.focus();
      return;
    }
    // Another draft, even in a different tab, may have replaced the one sent.
    readBooks();
    const active = submitted.from ? reruns : book;
    const stored = active.drafts[submitted.recipe];
    const sentDraft = JSON.stringify(C.readDraft(submitted));
    const matches = (d) => !changed && d && JSON.stringify(C.readDraft(d)) === sentDraft;
    const entry = draftKey(submitted.recipe, submitted.from);
    if (matches(unsaved.get(entry))) unsaved.delete(entry);
    if (matches(stored)) {
      const remaining = C.dropFrom(active, submitted.recipe);
      if (submitted.from) reruns = remaining;
      else book = remaining;
      K.store.set(submitted.from ? RERUN_KEY : DRAFT_KEY, remaining);
    }
    if (!matches(S.draft)) {
      const reading = shell.foot.querySelector('#bc-earlier:focus');
      recent = q;
      if (isOpen() && S.draft) { drawTop(); briefState(); }
      const edits = stored && !matches(stored) ? ' ' + (q.recipeTitle || L.cap(q.recipe)) + ' edits are unsent.' : '';
      X.say('Request ' + q.n + ' saved.' + edits, !isOpen(), { icon: 'check' });
      // A reader of the earlier estimate follows that request. Never move the caret out of later edits.
      if (isOpen() && (checking || reading) && document.activeElement === document.body) {
        (el.top.querySelector('[data-fk=create-receipt]') || shell.foot.querySelector('#bc-estimate'))?.focus();
      }
      return;
    }
    recent = null;
    lastField = null;
    S.sent = q;
    keepSent();
    S.tab = 'notes';
    S.keys = {};
    // the sent screen at once; the Library read after it (follow) may find the run already
    redrawSoon();
    requestAnimationFrame(() => {
      if (isOpen() && S.sent?.n === q.n && (document.activeElement === document.body || document.activeElement === opener)) {
        focusReceipt();
      }
    });
    draw();
  }
  /** Once the agent's reply names the run, the run's bench: its thing found by the run in the Library. */
  async function follow() {
    const lib = await P.library();
    if (!lib || !S.sent) return;
    S.listening = lib.listening;
    // while open, the request as the Library lists it; once its run started or it is done (no longer open), its state
    // and the run it became from the Library's record of every request
    const n = S.sent.n;
    let q = lib.asked.find((x) => x.n === n) || null;
    const ref = lib.library ? lib.library.requests.find((x) => x.n === n) || null : null;
    // one no longer open (its run ended at once, a stop early): the run and the thing the Library's record of every
    // request says it became; with no run, its state from its thing's record
    const gone = !q && !ref && lib.library ? lib.library : null;
    const at = gone && gone.requestThings ? gone.requestThings[String(n)] || null : null;
    const became = gone && gone.requestRuns ? gone.requestRuns[String(n)] || null : null;
    const got = at && !became ? await P.thing(at) : null;
    if (!S.sent || S.sent.n !== n) return;
    if (got && got.asked) q = got.asked.find((x) => x.n === n) || null;
    if (q) S.sent = q;
    else if (ref && ref.state !== S.sent.state) S.sent = { ...S.sent, state: ref.state };
    const run = (q ? q.run || (q.thread.find((m) => m.run) || { run: null }).run : null) || (ref ? ref.run || ref.started || null : null) || became;
    const listed = run && lib.library ? lib.library.things.find((t) => t.runs.indexOf(run) >= 0) || null : null;
    const thing = listed || (run && run === became && at ? { id: at } : null);
    if (run && thing) {
      // the sent draft goes with it: the screen opens next on the book's
      S.sent = null;
      keepSent();
      S.draft = null;
      S.keys = {};
      X.go('/workshop/bench/' + encodeURIComponent(thing.id) + '/run/' + encodeURIComponent(run));
    }
  }

  // -------------------------------------------------------------------------------------------- drawing
  let soon = 0;
  function paintDraft() {
    drawTop();
    drawStrip();
    drawStage();
    drawPanel();
  }
  function redrawSoon() {
    cancelAnimationFrame(soon);
    soon = requestAnimationFrame(paintDraft);
  }
  let drawing = null;
  /** Whether a draw was asked while one was on its way: it reads again once that one ends. */
  let more = false;
  /** Read what the screen needs (the shelf, where the recipe can start, the request sent) and draw what changed. */
  async function draw() {
    if (drawing) {
      more = true;
      return drawing;
    }
    drawing = (async () => {
      do {
        more = false;
        if (S.draft && !S.draft.recipe && !S.sent && !S.guide && P.artGuide) {
          const excluded = S.excluded;
          const guide = await P.artGuide(excluded, save);
          if (S.excluded === excluded && S.open) {
            S.guide = guide;
            S.keys.stage = '';
          }
        }
        const shelf = S.draft && S.draft.recipe ? await P.shelf() : null;
        const all = shelf && shelf.shelf ? shelf.shelf.recipes : [];
        S.recipes = all;
        if (S.listening === null && shelf) S.listening = shelf.listening;
        if (!S.draft) return;
        const want = S.draft.recipe;
        const recipe = all.find((r) => r.id === want) || null;
        const p = recipe ? presetOf(recipe) : null;
        const entry = recipe ? await P.entry(recipe.id, p ? p.name : null) : null;
        // another recipe chosen meanwhile: its own read draws, never this one's form under its name
        if (more || !S.draft || S.draft.recipe !== want) {
          more = Boolean(S.draft);
          continue;
        }
        methods = shelf?.methods || '';
        S.recipe = recipe;
        S.stages = entry && recipe ? C.stagesOf(entry.steps, recipe.stageTitles) : [];
        if (S.sent) await follow();
        // New request can replace the brief while the previous reply is still loading.
        if (more) continue;
        if (!isOpen() || !S.draft) return;
        // A missing recipe has no settings. Keep a saved request’s notes in reach.
        el.root.toggleAttribute('data-choose', !S.recipe && (!S.draft.recipe || !S.sent));
        el.root.removeAttribute('data-loading');
        paintDraft();
        checkFits();
        el.root.setAttribute('data-drawn', String(Number(el.root.getAttribute('data-drawn') || 0) + 1));
      } while (more);
    })();
    try {
      await drawing;
    } finally {
      drawing = null;
    }
  }
  /** Clear the old form while the recipe and its stages load. */
  function loading() {
    S.recipe = S.recipes.find((r) => r.id === S.draft.recipe) || null;
    S.stages = [];
    // Removing a focused field can fire change. Even a cold shelf must retire the old form first.
    el.root.setAttribute('data-loading', '');
    cancelAnimationFrame(soon);
    fill(el.strip);
    fill(el.facts);
    fill(el.view, h('div', { class: 'bn-empty bn-loading', role: 'status', 'aria-label': S.recipe ? 'Loading ' + titleOf(S.recipe) : 'Loading request' }, h('span', { class: 'spin', 'aria-hidden': 'true' })));
    fill(pane);
    shell.foot.hidden = true;
    drawTop();
  }
  const isOpen = () => S.open && el.root.isConnected;
  let resizeT = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeT);
    resizeT = window.setTimeout(() => {
      if (!isOpen() || !S.draft) return;
      // the picture brought and its frame share a scale the stage's room sets
      if (!atFirst()) S.keys.stage = '';
      drawStage();
    }, 150);
  });

  return {
    el: el.root,
    async draw(box, params) {
      if (el.root.parentNode !== box) fill(box, el.root);
      const opening = !S.open;
      const returningTo = opening && S.sent;
      S.open = true;
      readBooks();
      const want = params.recipe || '';
      if (!want) {
        if (!S.draft || S.draft.recipe || (opening && S.sent)) startAgain();
        return draw();
      }
      if (S.sent && !S.draft.recipe) startAgain();
      const kept = S.draft ? null : sentKept(want);
      if (kept) {
        S.draft = kept.draft;
        S.sent = kept.request;
        S.tab = 'notes';
      }
      if (!S.draft) S.draft = draftFor(want, want === reruns.last);
      // another recipe in the address: that recipe's own draft (its brief, references and choices; none carried over)
      if (want !== S.asked && want !== S.draft.recipe && !S.sent) {
        lastField = null;
        // Visiting a recipe must not publish an empty draft over another tab's receipt.
        resetFiles();
        S.draft = draftFor(want, false);
        standalone();
        S.keys = {};
        S.tab = 'setup';
        loading();
      }
      S.asked = want;
      // Back reattaches the old form before the shelf loads. Its quote expired on leave.
      if (opening && !S.sent && S.recipe?.id === want && !el.root.hasAttribute('data-loading')) drawFoot();
      await draw();
      if (opening && isOpen() && S.draft?.recipe === want) {
        if (returningTo && S.sent?.n === returningTo.n && document.activeElement === document.body) {
          focusReceipt();
        } else restoreField();
      }
    },
    seed(o) {
      recent = null;
      lastField = null;
      clearCost();
      readBooks();
      if (!o.recipe) {
        startAgain();
        if (o.reference) put({ kind: 'ref' }, o.reference);
        else if (o.asset) {
          const work = fileWork;
          const slot = Symbol();
          work.set(slot, o.asset);
          fileNow(o.asset, o.assetRun).then((b) => {
            if (work !== fileWork || !S.draft || S.draft.recipe || S.sent) return;
            if (b) put({ kind: 'ref' }, b);
            else X.say('No file to link yet.', true, { icon: 'alert' });
          }).finally(() => { if (work === fileWork) { work.delete(slot); briefState(); } });
        }
        return;
      }
      resetFiles();
      const f = o.from || null;
      const prior = draftFor(o.recipe, f);
      const source = f && (f.fields.run || f.fields.of);
      const sameRun = source && prior.from && source === (prior.from.fields.run || prior.from.fields.of);
      if (sameRun) S.draft = { ...prior, from: f };
      else if (!f && !prior.from) S.draft = { ...prior, preset: o.preset || prior.preset };
      else S.draft = { ...C.freshDraft(o.recipe, o.preset || null), inputs: { ...(o.inputs || {}) }, from: f };
      // Reopening an unsaved revision updates its source without replacing a sibling's saved draft.
      const entry = draftKey(o.recipe, f);
      if (sameRun && unsaved.get(entry) === prior) unsaved.set(entry, S.draft);
      else save();
      S.sent = null;
      keepSent();
      S.keys = {};
      S.tab = 'setup';
      S.asked = o.recipe;
      // A new run can change the brief without changing the recipe. Clear the old fields before reattaching.
      loading();
    },
    leave() {
      resetFiles();
      clearCost();
      cancelAnimationFrame(soon);
      S.open = false;
      S.guide = null;
      S.keys = {};
    },
    isOpen,
  };
};
