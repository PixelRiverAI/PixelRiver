// Workshop's step options, request cards, and request and set-aside sheets.
// The agent carries out the requested operation. This page only records the request.

export const workshopDock = function workshopDock(X) {
  'use strict';
  const { K, L } = X;
  const { h, fill, ic } = K;
  /** What the owner changed on a run's rails and has not sent yet: `<run>/<step>` to option and value. */
  const staged = {};
  const str = (v) => (typeof v === 'string' ? v : '');
  const kv = (dl, label, value) => {
    if (value == null || value === '' || (Array.isArray(value) && !value.length)) return;
    dl.append(h('dt', { text: label }), h('dd', null, value));
  };
  const laneOf = (T, run) => (T ? T.thing.lanes.find((l) => l.run === run) || null : null);

  // -------------------------------------------------------------------------------------------- the shell
  /** Keep the scroll position when a request receives an update. */
  let shownKeep = '';
  const SCROLLS = '.ws-dock-body, .ws-dock-body > *';
  function shell(box, kind, title, parts, close, keep) {
    const closeBtn = h('button', { class: 'btn btn-sm btn-quiet', type: 'button', 'data-fk': 'dock-close', title: 'Close (Esc)', on: { click: close } }, ic('x', 12), 'Close');
    const named = { request: 'Request' };
    const same = Boolean(keep) && kind + keep === shownKeep;
    const scrolled = same ? [...box.querySelectorAll(SCROLLS)].map((e) => e.scrollTop) : [];
    shownKeep = keep ? kind + keep : '';
    K.keepFocus(box, () => fill(box, h('aside', { class: 'ws-dock k-' + kind, 'aria-label': named[kind] || 'Dock', 'data-dock': kind, tabindex: '-1' },
      h('header', { class: 'ws-dock-head' }, h('h2', null, title), closeBtn),
      h('div', { class: 'ws-dock-body' }, parts))));
    if (same) box.querySelectorAll(SCROLLS).forEach((e, i) => { if (scrolled[i]) e.scrollTop = scrolled[i]; });
  }

  /** A step's name in its row: its stage's word, or its title's head where its stage has several steps. */
  function stepName(D, s) {
    const shared = D.dock.steps.filter((x) => x.stage === s.stage).length > 1;
    return shared ? L.titleHead(s.title, s.id) || s.id : L.stageName(s.stage, D.dock.stageTitles);
  }
  /** A request's price as a figure: the paid mark and the figure, each step's line in the tip; null where it has none (`paidOnly`: or spends nothing). */
  const priceChip = (q, paidOnly) => {
    const p = L.priceLine(q.price, X.now());
    // with no figure, the mark alone: its tip is its name
    return p && (p.paid || !paidOnly) ? h('span', { class: 'ws-price ws-tnum' + (p.paid ? ' is-paid' : '') + (p.known ? '' : ' is-unknown'), 'data-fk': 'price', tabindex: '0', title: p.long, role: p.words ? null : 'img', 'aria-label': p.words ? null : p.long }, p.paid ? X.paidMark() : null, p.words || null) : null;
  };
  /** The cell of a run's lane that holds a step. */
  function cellOf(T, run, step) {
    const lane = laneOf(T, run);
    return lane ? lane.cells.find((c) => c && c.steps.indexOf(step) >= 0) || null : null;
  }
  /**
   * What a request keeps and makes again (`remake`: the steps it makes again), as its sheet's chips, and its one cost
   * word; for its sheet's "This run" line the picks it makes again that will wait for the owner (L.picksWaiting: not one
   * of a way that makes one take), the services its run used and whether a session listens.
   */
  function planOf(D, remake) {
    const plan = L.planStages(D.dock.steps, remake, D.dock.stageTitles);
    const picks = L.picksWaiting(D.dock.steps, remake);
    return { plan, cost: L.costWords(plan.some((g) => g.paid), D.dock.accounts), picks, services: D.dock.accounts, listening: D.listening };
  }
  /** A redo from a run's first step: its brief, editable in the sheet (the run's new run carries it); null otherwise. */
  function briefOf(D, step, name) {
    const d = D.dock;
    const first = d.steps.length ? d.steps[0].id : null;
    return step === first && d.newRun && d.briefInput ? { newRun: d.newRun, input: d.briefInput, name } : null;
  }
  /** The steps a fork at a step makes again: the store's own plan, else that step and those after it. */
  function remakeAt(D, step) {
    const s = D.dock.steps.find((x) => x.id === step);
    return s && s.can && s.can.remake ? s.can.remake.slice() : L.remakeFrom(D.dock.steps, step);
  }
  /** Sending clears the page's answers. Use the open run's stage name and plan even before the river reloads. */
  function requestInDock(D, q) {
    const here = (q.kind === 'fork' || q.kind === 'reroll') && q.parentRun === D.dock.run;
    const step = here && D.dock.steps.find((s) => s.id === q.step);
    return requestCard(q, D.listening, step ? {
      stage: L.stageName(step.stage, D.dock.stageTitles),
      plan: planOf(D, remakeAt(D, step.id)).plan,
    } : {});
  }
  /** The one cost word beside a request: "free", or the paid mark alone (and the accounts it names); "Can spend" and its sentence are its tip and its name. */
  const costChip = (c) => h('span', { class: 'ws-uses' + (c.paid ? ' is-paid' : ''), 'data-fk': 'cost', title: c.long, tabindex: '0', role: c.paid ? 'img' : null, 'aria-label': c.paid ? c.long : null }, c.paid ? X.paidMark() : null, c.words || null);
  /** A request button with its cost word beside it. */
  const askWith = (btn, cost) => h('span', { class: 'ws-ask-one' }, btn, costChip(cost));

  // -------------------------------------------------------------------------------------------- requests
  /**
   * A request as a card: the Play window's note card (note-kit's NOTE_CSS, which Home carries: `.ncard`, its number box,
   * its name, the status pill, the meta line, the thread), so what is sent to the agent and answered looks the same in
   * every editor. What was asked ("More takes · Takes"), its pill (L.requestPill), when it was sent and what it can cost,
   * Take back while it can be; then what the owner wrote and changed (`o.facts`: more rows, `o.plan`: the stages it keeps
   * and makes again, `o.brief`: the input whose words to show), then each reply of the agent's as a block with its pill,
   * time and words. A question with choices can be answered on the request itself.
   */
  function requestCard(q, listening, o = {}) {
    const pill = L.requestPill(q.state, listening);
    const verb = L.KIND_WORDS[q.kind] || 'Request';
    const source = q.kind === 'continue' && q.take;
    const target = q.kind === 'run' || q.kind === 'approval' ? q.name || '' :
      o.stage || X.runPlace(source ? source.run : q.parentRun, source ? source.step : q.step).stage;
    const title = verb + (target ? ' · ' + target : '');
    const back = q.takeBack ? X.askBtn('Take back', L.takeBackWords(q.state), () => takeBack(q, o.closed, back), { sm: true, fk: 'take-back-' + q.n }) : null;
    if (back) back.setAttribute('aria-label', 'Take back request ' + q.n + ' · ' + title);
    const changes = Object.keys(q.set || {}).map((k) => {
      const name = L.optionWords(null, k.split('.').slice(1).join('.'));
      return h('span', { class: 'ws-chip', title: L.cap(k.split('.')[0]) + ': ' + name + ' ' + q.set[k] }, h('b', { text: name }), ' ' + (q.set[k] === '' ? 'default' : L.valueWords(q.set[k])));
    });
    const said = o.brief && q.inputs && q.inputs[o.brief] ? q.inputs[o.brief] : null;
    const scope = q.objectScope;
    const query = new URLSearchParams({ panel: 'connections' });
    if (scope?.target) query.set(scope.scope, scope.target);
    return h('article', { class: 'ncard ws-rcard', 'aria-label': 'Request ' + q.n + ': ' + title + ', ' + pill.words, 'data-request': q.n, 'data-state': q.state },
      h('div', { class: 'ncard-top' },
        h('span', { class: 'num', text: String(q.n) }),
        h('span', { class: 'ncard-name', title, text: title }),
        h('span', { class: 'st s-' + pill.cls, title: pill.long, 'data-fk': 'request-pill' }, ic(pill.icon, 12), pill.words)),
      h('div', { class: 'ncard-meta' }, h('span', { class: 'ws-tnum', title: q.sentAt.slice(0, 16).replace('T', ' ') }, L.when(q.sentAt, X.now())), o.facts && q.kind === 'run' ? null : priceChip(q, !o.facts), h('span', { class: 'grow' }), back),
      o.facts || null,
      scope ? h('a', { class: 'btn btn-sm', href: '#/workshop/objects/' + encodeURIComponent(scope.object) + '?' + query },
        ic('link', 14), scope.scope === 'all' ? 'All uses' : (scope.scope === 'instance' ? 'Placement · ' : 'Only in ') + scope.target,
        ic('right', 13)) : null,
      q.artRefs?.map((r) => h('a', { class: 'btn btn-sm', href: '#/workshop/objects/' + encodeURIComponent(r.object) + '/' + encodeURIComponent(r.view),
        title: 'Art reference · ' + r.digest.slice(0, 12) }, ic('pin', 13), r.object + ' / ' + r.view)),
      // what it keeps and makes again, while the agent has not started on it
      o.plan && o.plan.length && (q.state === 'sent' || q.state === 'seen' || q.state === 'asked') ? h('ol', { class: 'ws-plan ws-rplan', 'aria-label': 'Stages' }, o.plan.map((g) => h('li', { class: g.again ? 'is-again' : 'is-kept', title: g.name + (g.again ? ': made again' : ': kept') }, g.again ? (g.paid ? X.paidMark() : null) : ic('check', 10), g.name))) : null,
      changes.length ? h('div', { class: 'ws-chips' }, changes) : null,
      said ? h('p', { class: 'ntext ws-rtext', title: 'Your words' }, K.vis(said)) : null,
      q.note ? h('p', { class: 'ntext ws-rtext', title: 'Your note' }, K.vis(q.note)) : null,
      q.thread && q.thread.length ? h('div', { class: 'thread' }, q.thread.map((m) => {
        const p = L.requestPill(m.status, true);
        return h('div', { class: 'reply', 'data-reply': m.status },
          ic(p.icon, 14),
          h('div', { class: 'reply-body' },
            h('div', { class: 'reply-head' }, h('b', { text: 'Agent' }), h('span', { class: 'st s-' + p.cls }, p.words), h('span', { class: 'grow' }), h('span', { class: 'reply-time', title: m.at.slice(0, 16).replace('T', ' ') }, L.when(m.at, X.now()))),
            m.say && !(m.choices && !m.answer && m === q.thread.at(-1) && q.state === 'asked') ? h('div', { class: 'ws-rsay' }, K.vis(m.say)) : null,
            m.answer ? h('p', { class: 'ws-answered' }, ic('check', 14), 'You chose ', K.vis(m.answer)) :
              m === q.thread.at(-1) && m.status === 'asked' && q.state === 'asked' ? choices(q) || h('p', { class: 'ws-inchat' }, ic('chat', 12), 'Answer in Agent Chat') : null));
      })) : null);
  }
  /** One pending question. The store binds each answer to the actual question and request revision. */
  function choices(q) {
    const m = q.thread && q.thread.at(-1);
    if (q.kind !== 'brief' || q.state !== 'asked' || !m || !m.choices || !m.choiceId || m.answer) return null;
    const group = h('fieldset', { class: 'ws-question', 'data-fk': 'brief-options', disabled: X.off() },
      h('legend', { class: 'ws-qtitle' }, K.vis(m.say || 'Choose an option')));
    const error = h('p', { class: 'ws-qerr', role: 'alert', hidden: true });
    const submit = h('button', { type: 'button', class: 'btn btn-primary', 'data-fk': 'brief-confirm', disabled: true, on: { click: async () => {
      const chosen = group.querySelector('input:checked');
      if (!(chosen instanceof HTMLInputElement) || group.disabled) return;
      group.disabled = true;
      const out = await X.send({ action: 'workshop-answer', n: String(q.n), rev: String(q.rev || 1), choiceId: m.choiceId, choice: chosen.value });
      if (out.ok) fill(group, h('p', { class: 'ws-answered', role: 'status' }, ic('check', 14), 'You chose ', K.vis(chosen.value)));
      else {
        error.textContent = out.error;
        error.hidden = false;
        group.disabled = false;
      }
      X.fresh();
    } } }, 'Send choice', ic('send', 14));
    for (const choice of m.choices) group.append(h('label', { class: 'ws-option' },
      h('input', { type: 'radio', name: 'choice-' + q.n, value: choice, on: { change: () => { submit.disabled = false; } } }), K.vis(choice)));
    group.append(error, submit);
    return group;
  }
  const withdrawing = new Set();
  async function takeBack(q, closed, owner) {
    if (withdrawing.has(q.n)) return;
    withdrawing.add(q.n);
    const route = location.hash;
    const out = await X.send({ action: 'workshop-withdraw', n: String(q.n) });
    withdrawing.delete(q.n);
    if (location.hash !== route || !owner?.isConnected) return;
    X.say('Request ' + q.n + ' · ' + (out.ok ? 'Taken back' : out.error), true);
    if (out.ok && closed) closed();
  }

  /** What a value the run left unset reads as: what its step ran with, else its declared default ("auto"). */
  const unsetText = (rv) => (rv.used != null ? rv.used : rv.default != null ? rv.default : null);
  /** Whether a typed value fits its control: a size WxH, a number in its range; an empty field fits (no change). */
  function fits(type, text, min, max) {
    const s = String(text == null ? '' : text).trim();
    if (!s) return true;
    if (type === 'size') return /^[1-9]\d*x[1-9]\d*$/.test(s);
    if (type === 'number') {
      const n = Number(s);
      return Number.isFinite(n) && (min == null || n >= min) && (max == null || n <= max);
    }
    return true;
  }
  /** A number's or a size's range, as the field's tip and its refusal say it. */
  const rangeWords = (type, min, max, unit) => (type === 'size' ? 'W×H, in px' : min != null && max != null ? L.withUnit(min, null) + '–' + L.withUnit(max, unit) : min != null ? 'at least ' + L.withUnit(min, unit) : max != null ? 'at most ' + L.withUnit(max, unit) : '');
  /**
   * An option's control, typed by the option: a choice of three or fewer values (on or off too) a switch of buttons, a
   * longer choice a list, a size or a number a field with its unit inside, a word a field. A value the run did not set
   * shows what its step ran with (`used`), else its declared default, muted: the switch marks it, the list shows it, the
   * field holds it as its placeholder, so a value typed in still reads as changed. A value outside its range is marked as
   * it is typed and never staged.
   */
  function control(c, value, set, label) {
    const type = c.type;
    const unset = value == null || value === '';
    const shown = unset ? c.unset : value;
    const onOff = (v) => (v === 'true' ? 'on' : v === 'false' ? 'off' : v);
    const values = type === 'boolean' ? ['true', 'false'] : type === 'choice' && c.values ? c.values : null;
    if (values && values.length <= 3) {
      return h('div', { class: 'ws-seg ws-oseg' + (unset ? ' is-default' : ''), role: 'group', 'aria-label': label, 'data-option': c.name },
        values.map((v) => h('button', { type: 'button', 'aria-pressed': String(v === shown), class: v === c.unset ? 'is-dflt' : null, title: v === c.unset ? 'Default' : null, on: { click: () => set(v === c.unset && unset ? '' : v) } }, onOff(v))));
    }
    if (values) {
      return h('select', { class: unset ? 'is-default' : null, 'aria-label': label, 'data-option': c.name, on: { change: (ev) => set(ev.target.value) } },
        c.unset == null || values.indexOf(c.unset) >= 0 ? null : h('option', { value: '', text: c.unset, selected: unset }),
        values.map((v) => h('option', { value: v, text: onOff(v), selected: v === shown })));
    }
    const range = rangeWords(type, c.min, c.max, c.unit);
    const field = h('span', { class: 'ws-ofield' });
    const input = h('input', {
      'aria-label': label + (range ? ' (' + range + ')' : ''), 'data-option': c.name, value: unset ? '' : value, placeholder: c.unset == null ? (type === 'size' ? 'WxH' : '') : String(c.unset),
      type: type === 'number' ? 'number' : 'text', step: type === 'number' ? 'any' : null, inputmode: type === 'number' ? 'decimal' : null, min: c.min, max: c.max, spellcheck: 'false', title: range || null,
      on: {
        // marked at once: a value outside its range or its shape
        input: (ev) => {
          const ok = fits(type, ev.target.value, c.min, c.max);
          field.classList.toggle('is-bad', !ok);
          ev.target.setAttribute('aria-invalid', String(!ok));
        },
        change: (ev) => {
          if (fits(type, ev.target.value, c.min, c.max)) set(ev.target.value.trim());
        },
        // Enter stages it as leaving the field does
        keydown: (ev) => {
          if (ev.key !== 'Enter' || ev.isComposing) return;
          ev.preventDefault();
          if (fits(type, ev.target.value, c.min, c.max)) set(ev.target.value.trim());
        },
      },
    });
    field.append(input);
    if (c.unit && type !== 'size') field.append(h('span', { class: 'ws-unit', 'aria-hidden': 'true', text: c.unit }));
    return field;
  }
  /** Which recipes' More folds are open, kept in the browser (by recipe id). */
  const MORE_KEY = 'pixelriver.workshop.more';
  const railsMoreOpen = () => {
    const v = K.store.get(MORE_KEY);
    return v && typeof v === 'object' ? v : {};
  };
  /**
   * A step's options, one list: its mainline options and the inputs it reads that a redo changes (a pen mark), then the
   * options changed (in this run, or staged here), then "More · n" holding the rest, opened in place and kept open per
   * recipe. A change is staged toward a redo from the step (asksPanel sends it).
   */
  function railsPanel(T, D, s, redraw) {
    const sec = h('section', { class: 'ws-rails' });
    if (!s) return sec;
    const d = D.dock;
    // a pick, or a step a fork kept from its run, has no rails of its own here: only what can be asked of it
    const bare = Boolean(s.madeIn) || s.kind === 'choose';
    const key = d.run + '/' + s.id;
    const mine = staged[key] || {};
    const rail = bare ? null : d.rails.find((r) => r.step === s.id);
    if (!rail) return sec;
    const canFork = Boolean(s.can && s.can.fork);
    const has = (k) => Object.prototype.hasOwnProperty.call(mine, k);
    const stage = (k, val, inForce, unset) => {
      const now = staged[key] || {};
      // the value in force, typed again, is no change; nor is what an unset option ran with
      if (val === '' || val === (inForce == null ? '' : inForce) || (inForce == null && unset != null && val === unset)) delete now[k];
      else now[k] = val;
      staged[key] = now;
      redraw();
    };
    // a control where no redo can be asked: it shows what is in force
    const lock = (ctl) => {
      if (ctl.tagName === 'SELECT') ctl.disabled = true;
      ctl.querySelectorAll('input,select,button').forEach((e) => { e.disabled = true; });
    };
    const reset = (k, words) => h('button', { class: 'ws-reset', type: 'button', title: 'Back to ' + words, 'aria-label': 'Back to ' + words, on: { click: (ev) => { ev.preventDefault(); stage(k, '', null, null); } } }, ic('undo', 11));
    const row = (rv) => {
      const isStaged = has(rv.option);
      const v = isStaged ? mine[rv.option] : rv.value;
      const unset = unsetText(rv);
      const label = L.railLabel(rv.label, s.stepType, rv.option);
      // a value the run did not set was what its step ran with
      const inForce = rv.value == null ? unset : rv.value;
      // a size in full ("was 16×16")
      const unitOf = (x) => (/^\d+x\d+$/.test(String(x)) ? L.sizeFull(String(x)) : L.withUnit(L.valueWords(x), rv.unit));
      const note = isStaged ? h('small', { class: 'ws-was', text: 'was ' + unitOf(inForce) })
        : rv.was != null ? h('small', { class: 'ws-was', title: 'Its parent run\'s', text: 'was ' + unitOf(rv.was) })
          : rv.by === 'preset' && rv.preset ? h('small', { class: 'ws-pre', title: 'Set by the ' + rv.preset + ' preset', text: rv.preset }) : null;
      const ctl = control({ name: rv.option, type: rv.type, values: rv.values, unit: rv.unit, min: rv.min, max: rv.max, unset: unset != null && rv.default === 'auto' && rv.used == null ? 'auto' : unset }, v, (val) => stage(rv.option, val, rv.value, unset), label);
      // a value changes only toward a redo: where none can be asked, the list shows what is in force
      if (!canFork) lock(ctl);
      const tip = rv.hint || rv.label;
      return h('div', { class: 'ws-opt' + (isStaged ? ' is-staged' : ''), 'data-row': rv.option },
        h('span', { class: 'ws-optname', title: tip }, h('span', { text: label }), note), h('span', { class: 'ws-optctl' }, ctl, isStaged ? reset(rv.option, unitOf(inForce)) : null));
    };
    const inputRow = (ri) => {
      const k = 'input.' + ri.name;
      const isStaged = has(k);
      const v = isStaged ? mine[k] : ri.value;
      const unitOf = (x) => (/^\d+x\d+$/.test(String(x)) ? L.sizeFull(String(x)) : L.withUnit(L.valueWords(x), ri.type === 'size' ? null : ri.unit));
      const label = ri.label;
      const note = isStaged ? h('small', { class: 'ws-was', text: 'was ' + unitOf(ri.value) }) : ri.was != null ? h('small', { class: 'ws-was', title: 'Its parent run\'s', text: 'was ' + unitOf(ri.was) }) : null;
      const ctl = control({ name: k, type: ri.type, values: ri.values, unit: ri.unit, min: ri.min, max: ri.max, unset: null }, v, (val) => stage(k, val, ri.value, null), label);
      if (!canFork) lock(ctl);
      return h('div', { class: 'ws-opt is-input' + (isStaged ? ' is-staged' : ''), 'data-row': k },
        h('span', { class: 'ws-optname', title: 'An input of the run: a redo from here makes it with the new value' }, h('span', { class: 'ws-pen', 'aria-hidden': 'true' }, ic('pen', 10)), h('span', { text: label }), note),
        h('span', { class: 'ws-optctl' }, ctl, isStaged ? reset(k, unitOf(ri.value)) : null));
    };
    const changed = (rv) => has(rv.option) || rv.by === 'run' || rv.was != null;
    const promoted = rail.advanced.filter(changed);
    const rest = rail.advanced.filter((rv) => !changed(rv));
    const main = [...(rail.inputs || []).map(inputRow), ...rail.basic.map(row), ...promoted.map(row)];
    if (!main.length && !rest.length) return sec;
    const recipe = T && T.thing.recipe ? T.thing.recipe.id : '';
    const open = Boolean(railsMoreOpen()[recipe]);
    const names = rest.map((rv) => L.railLabel(rv.label, s.stepType, rv.option));
    const more = rest.length ? h('button', { class: 'ws-more', type: 'button', 'aria-expanded': String(open), 'data-fk': 'rails-more', title: names.join(', '), 'aria-label': 'More: ' + names.join(', '), on: { click: () => { const m = railsMoreOpen(); m[recipe] = !open; K.store.set(MORE_KEY, m); redraw(); } } }, ic(open ? 'fold' : 'unfold', 11), 'More · ' + rest.length) : null;
    return fill(sec, h('h4', { class: 'ws-eyebrow', text: 'Options' }), h('div', { class: 'ws-rail' }, main), more, more && open ? h('div', { class: 'ws-rail is-more' }, rest.map(row)) : null);
  }
  /**
   * The requests a step offers, under its panel (L.stepAsks: More takes, Redo from it, Pick another), each with its cost
   * word; then the requests asked here. Null where there is neither.
   */
  function asksPanel(T, D, s) {
    if (!s) return null;
    const d = D.dock;
    const lane = laneOf(T, d.run);
    const key = d.run + '/' + s.id;
    const mine = staged[key] || {};
    const changes = Object.keys(mine);
    const tag = L.runTag(lane ? lane.n : 0);
    const name = stepName(D, s);
    const cell = cellOf(T, d.run, s.id);
    // what was staged: an option of the step, or an input it reads (`input.<name>`)
    const rail = d.rails.find((r) => r.step === s.id);
    const railOf = (o) => (rail ? [...rail.basic, ...rail.advanced].find((rv) => rv.option === o) || null : null);
    const chips = changes.map((o) => {
      const input = o.indexOf('input.') === 0 ? o.slice(6) : null;
      const rv = input ? null : railOf(o);
      const label = input ? input : rv ? L.railLabel(rv.label, s.stepType, o) : L.optionWords(s.stepType, o);
      return { label, value: /^\d+x\d+$/.test(String(mine[o])) ? L.sizeFull(String(mine[o])) : L.withUnit(L.valueWords(mine[o]), rv ? rv.unit : null), long: label + ' ' + mine[o] };
    });
    // a changed input an earlier step runs on: the redo starts at that step (a fork reuses every step before it as made)
    const starts = rail && rail.inputs ? rail.inputs.filter((ri) => Object.prototype.hasOwnProperty.call(mine, 'input.' + ri.name)).map((ri) => ri.from) : [];
    const startId = L.redoStart(d.steps, s.id, starts);
    const start = d.steps.find((x) => x.id === startId) || s;
    const startName = stepName(D, start);
    // a button only where the store would take its request now, and where it means something
    const offers = L.stepAsks({ kind: s.kind, made: s.state === 'done', takes: s.takes, kept: Boolean(s.madeIn), can: start === s ? s.can : { reroll: Boolean(s.can && s.can.reroll), fork: Boolean(start.can && start.can.fork) } }, { name, evidence: Boolean(cell && cell.evidence), changes: changes.length, from: start === s ? null : startName });
    const box = h('div', { class: 'ws-asks', 'data-fk': 'step-asks' });
    for (const o of offers) {
      if (o.ask === 'more') {
        const p = planOf(D, remakeAt(D, s.id));
        box.append(askWith(X.askBtn(o.words, 'Request new takes in Agent Chat for ' + name + ' in ' + tag + ', the same options', () => X.sheet({ title: 'More takes · ' + name + ' · ' + tag, fields: { action: 'workshop-request', kind: 'reroll', run: d.run, step: s.id }, ...p }), { fk: 'ask-reroll' }), p.cost));
      } else {
        const at = o.ask === 'redo' ? start : s;
        const atName = stepName(D, at);
        const p = planOf(D, remakeAt(D, at.id));
        const fields = { action: 'workshop-request', kind: 'fork', run: d.run, step: at.id };
        // the options it changes and the inputs it reads that it changes
        for (const c of changes) fields[c.indexOf('input.') === 0 ? c : 'set.' + s.id + '.' + c] = mine[c];
        const long = o.ask === 'another' ? 'Request a new run in Agent Chat of ' + tag + ' that picks another take here; everything before it is kept' : 'Request a new run in Agent Chat from ' + atName + ' of ' + tag + (changes.length ? ', with what you changed' : '') + '; everything before it is kept';
        const title = (o.ask === 'another' ? 'Pick another' : 'Redo from ' + atName) + ' · ' + tag;
        const brief = o.ask === 'redo' ? briefOf(D, at.id, d.subject || (T ? T.thing.name : null)) : null;
        box.append(askWith(X.askBtn(o.words, long, () => X.sheet({ title, fields, chips, ...p, brief, done: () => { delete staged[key]; } }), { fk: 'ask-fork' }), p.cost));
      }
    }
    // a step whose one take was picked without asking, with no More takes: the way makes one take
    const one = !offers.some((o) => o.ask === 'more') && s.alone && s.kind !== 'choose' && s.takes > 0 && !s.madeIn ? h('p', { class: 'ws-plain ws-one', 'data-fk': 'one-take', title: 'This way makes one take: no pick' }, 'One take') : null;
    const here = D.asked.filter((q) => q.parentRun === d.run && q.step === s.id && q.state !== 'withdrawn');
    if (!offers.length && !here.length && !one) return null;
    return h('div', { class: 'ws-dasks' }, offers.length ? box : null, one, here.length ? h('div', { class: 'ws-reqs' }, here.map((q) => requestInDock(D, q))) : null);
  }
  // -------------------------------------------------------------------------------------------- the request sheet
  let dialog = null;
  let sheetN = 0;
  const submitting = new Set();
  function openSheet(d, route) {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const openerFk = opener?.getAttribute('data-fk');
    dialog = d;
    d.addEventListener('close', () => {
      d.remove();
      if (dialog !== d) return;
      dialog = null;
      if (route !== location.hash || document.querySelector('dialog[open]')) return;
      const back = opener && opener.isConnected ? opener : openerFk ? document.querySelector('[data-fk="' + CSS.escape(openerFk) + '"]') : null;
      if (back instanceof HTMLElement && document.activeElement === document.body) back.focus();
    }, { once: true });
    document.body.append(d);
    d.showModal();
  }
  // Dismissing a sheet doesn't cancel its request. Keep the snapshot immutable until the
  // reply arrives, and never act on its behalf in a newer sheet or another asset's page.
  async function sendSheet(d, route, send, fields) {
    if (dialog !== d || !d.open || route !== location.hash) return null;
    const key = JSON.stringify(fields);
    if (submitting.has(key)) return { ok: false, error: 'Already sending. Check Requests before trying again.' };
    submitting.add(key);
    const cancel = d.querySelector('[data-fk="sheet-cancel"]');
    const enabled = [...d.querySelectorAll('input:enabled,textarea:enabled,select:enabled,button:enabled')].filter((control) => control !== cancel);
    for (const control of enabled) control.disabled = true;
    send.classList.add('is-busy');
    cancel.textContent = 'Hide';
    const out = await X.send(fields);
    submitting.delete(key);
    if (dialog !== d || !d.open) return null;
    if (route !== location.hash) { d.close(); return null; }
    for (const control of enabled) control.disabled = false;
    cancel.textContent = 'Cancel';
    send.classList.remove('is-busy');
    return out;
  }
  /** Whether More is open on a new run's sheet, by recipe: it opens as the owner left it. */
  const moreOpen = {};
  /**
   * A field's control, drawn as what its input is (L.sheetFields): the brief a large box; a number or a size a small field
   * with its unit inside at its right edge and its quick picks beside it; a list comma words; a choice chips (an optional
   * choice's first chip: none); a list of declared words toggles with how many are on. `pre` fills it.
   */
  function fieldCtl(f, pre, id) {
    const name = 'input.' + f.name;
    if (f.control === 'chips' || f.control === 'toggles') {
      const many = f.control === 'toggles';
      const had = many ? pre.split(',').map((x) => x.trim()) : [pre];
      const vals = (!many && f.optional ? [''] : []).concat(f.values);
      const count = many ? h('span', { class: 'ws-pcount ws-tnum', 'aria-live': 'polite' }) : null;
      const box = h('div', { class: 'ws-pick', role: many ? 'group' : 'radiogroup', 'aria-labelledby': id + '-l', 'data-fk': 'field-' + f.name, title: f.hint || null },
        vals.map((v) => h('label', { class: 'ws-pchip' + (v ? '' : ' is-none') },
          h('input', { type: many ? 'checkbox' : 'radio', name, value: v, checked: v ? had.indexOf(v) >= 0 : !pre }), many ? h('span', { class: 'ws-tick', 'aria-hidden': 'true' }, ic('check', 11)) : null, h('span', { text: v || 'none' }))),
        count);
      if (count) {
        const tally = () => { count.textContent = box.querySelectorAll('input:checked').length + ' of ' + f.values.length; };
        box.addEventListener('change', tally);
        tally();
      }
      return box;
    }
    const tip = [f.hint, f.unit ? 'In ' + ({ m: 'metres', px: 'game pixels', s: 'seconds', ms: 'milliseconds' }[f.unit] || f.unit) : '', f.range ? 'from ' + f.range.replace('–', ' to ') : ''].filter(Boolean).join(' · ');
    const base = { id, name, required: f.required, title: tip || null, placeholder: f.placeholder || null, 'data-fk': 'field-' + f.name, value: pre, autocomplete: 'off' };
    if (f.control === 'brief') return h('textarea', { ...base, rows: 2, maxlength: 600, spellcheck: 'true' });
    const input = f.control === 'number'
      ? h('input', { ...base, type: 'text', inputmode: 'decimal' })
      : h('input', { ...base, type: 'text', maxlength: 600, spellcheck: f.control === 'text' ? 'true' : 'false', inputmode: f.control === 'size' ? 'numeric' : null });
    const short = f.control === 'number' || f.control === 'size';
    const boxed = f.unit && short ? h('span', { class: 'ws-ubox' }, input, h('span', { class: 'ws-unit', 'aria-hidden': 'true', text: f.unit })) : input;
    if (!f.picks.length) return short ? h('div', { class: 'ws-sctl' }, boxed) : boxed;
    // the quick picks: a press fills the field; the one it holds is pressed
    const btns = f.picks.map((p) => h('button', { type: 'button', class: 'ws-qpick ws-tnum', 'data-pick': p.value, 'aria-pressed': 'false', title: f.label + ' ' + p.value + (f.unit ? ' ' + f.unit : '') + (p.word ? ' · ' + p.word : ''),
      on: { click: () => { input.value = p.value; input.dispatchEvent(new Event('input', { bubbles: true })); } } }, h('b', { text: p.text }), p.word ? h('span', { text: p.word }) : null));
    const sync = () => { for (const b of btns) b.setAttribute('aria-pressed', String(b.getAttribute('data-pick') === input.value.trim().toLowerCase())); };
    input.addEventListener('input', sync);
    sync();
    return h('div', { class: 'ws-sctl' }, boxed, h('div', { class: 'ws-qpicks', role: 'group', 'aria-label': f.label + ' quick values' }, btns));
  }
  /** A field's row: its label (its range small under it, its hint in the tip), its control, the place its refusal is said. */
  function fieldRow(f, ctl, id) {
    const group = ctl.getAttribute('role') === 'group' || ctl.getAttribute('role') === 'radiogroup';
    return h('div', { class: 'ws-sfield', 'data-field': f.name },
      h('span', { class: 'ws-slabel' }, h(group ? 'span' : 'label', { id: id + '-l', for: group ? null : id, text: f.label, title: f.hint || null }),
        f.range ? h('small', { class: 'ws-tnum', title: 'From ' + f.range.replace('–', ' to '), text: f.range }) : null),
      ctl,
      h('p', { class: 'ws-ferr', id: id + '-e', role: 'alert', hidden: true }));
  }
  /** A group of the sheet: its one-word heading, then its rows. */
  const group = (id, label, rows, extra) => h('section', { class: 'ws-sgroup', 'data-group': id }, h('h3', { class: 'ws-sghead', text: label }), h('div', { class: 'ws-sgrows' }, rows, extra || null));
  async function sheet(a) {
    const n = ++sheetN;
    const route = location.hash;
    let recipe = a.recipe || null;
    if (!recipe && a.recipeId) {
      const shelf = await X.ask('workshop-shelf', {});
      recipe = shelf && shelf.shelf ? shelf.shelf.recipes.find((r) => r.id === a.recipeId) || null : null;
    }
    if (n !== sheetN || route !== location.hash || document.querySelector('dialog[open]:not(.ws-sheet)')) return;
    if (dialog) dialog.remove();
    const err = h('p', { class: 'ws-sheet-err', role: 'alert', hidden: true });
    const kind = a.fields.kind;
    const heard = X.heard();
    const listening = typeof a.listening === 'boolean' ? a.listening : heard.listening;
    // the presets as chips (default, free, those that can spend); the one asked for, else default, chosen
    const presets = kind === 'run' && recipe && Array.isArray(recipe.presets) ? L.presetOrder(recipe.presets.filter((p) => p && typeof p === 'object' && typeof p.name === 'string')) : [];
    const firstPreset = L.presetFirst(presets, a.fields.preset || null);
    let preset = presets.find((p) => p.name === firstPreset) || presets[0] || null;
    // a default that crosses the money line by what is ready (the preset chosen decides): a mark and three words, the sentences in its tip
    const crossBox = h('p', { class: 'ws-cross', 'data-fk': 'crosses', tabindex: '0', hidden: true });
    const showCross = (presetName) => {
      const p = presetName ? presets.find((x) => x.name === presetName) : null;
      const line = kind === 'run' && recipe ? L.crossLine(p ? p.crosses : recipe.crosses) : null;
      crossBox.hidden = !line;
      crossBox.className = 'ws-cross' + (line && line.paid ? ' is-paid' : '');
      crossBox.title = line ? 'By what is ready now: ' + line.long : '';
      if (line) fill(crossBox, line.paid ? X.paidMark() : ic('check', 12), line.words);
    };
    // Way: the presets as chips, each its name, a ready dot and (one that can spend) the paid mark alone; the words in its tip
    const presetBox = presets.length ? group('way', 'Way', h('div', { class: 'ws-sfield', 'data-field': 'preset' },
      h('div', { class: 'ws-pick', role: 'radiogroup', 'aria-label': 'Way', 'data-fk': 'sheet-preset' }, presets.map((p) => {
        const c = L.costMark(p.paid === true, Array.isArray(p.services) ? p.services : null);
        const r = L.wayReady(p.uses);
        const ready = r.state === 'ready' ? 'ready' : r.state === 'missing' ? 'not ready' : 'not checked';
        const long = [typeof p.summary === 'string' ? L.cap(p.summary) : '', ready, c.long].filter(Boolean).join(' · ');
        return h('label', { class: 'ws-pchip ws-way' + (c.paid ? ' is-paid' : ''), title: long, 'data-preset': p.name },
          h('input', { type: 'radio', name: 'preset', value: p.name, checked: p === preset, 'aria-label': p.name + ' · ' + ready + (c.paid ? ' · ' + c.long : ''), on: { change: () => { preset = p; showPreset(); } } }),
          c.paid ? X.paidMark() : null, h('span', { text: p.name }), h('span', { class: 'ws-rdot r-' + r.state, 'aria-hidden': 'true' }));
      })),
      crossBox,
      h('p', { class: 'ws-ferr', id: 'ws-s' + n + '-preset-e', role: 'alert', hidden: true }))) : null;
    const send = h('button', { class: 'btn btn-primary ws-btn-send', type: 'submit', 'data-fk': 'sheet-send' }, X.askMark(), 'Send');
    // the recipe's stages that run an operation not yet proven by a live run: its mark and one word, the long form in its tip
    const cand = L.candidateWords(recipe && Array.isArray(recipe.strip) ? recipe.strip.filter((g) => g && Array.isArray(g.steps) && g.steps.some((s) => L.isCandidate(s))).map((g) => L.stageName(String(g.stage), recipe.stageTitles)) : []);
    // a new run's inputs in their groups (Subject, Size, Look), each drawn as what it is; those of tier more behind More
    const model = kind === 'run' ? L.sheetFields(recipe && Array.isArray(recipe.inputs) ? recipe.inputs : []) : { groups: [], more: [] };
    const pre = a.inputs || {};
    const rowOf = (f) => {
      const id = 'ws-s' + n + '-' + f.name;
      return fieldRow(f, fieldCtl(f, str(pre[f.name]), id), id);
    };
    // the files a run takes, one row per group: named, given to the agent in chat (the page sends no file)
    const chatRow = (fs) => (fs.length ? h('div', { class: 'ws-sfield is-chat' },
      h('span', { class: 'ws-slabel' }, h('span', { text: 'Files' })),
      h('p', { class: 'ws-chatline', 'data-fk': 'sheet-chat', tabindex: '0', title: fs.map((f) => f.label + ': ' + f.long).join('\n') + '\nGive it to your agent in chat' }, ic('chat', 12), h('span', { text: fs.map((f) => f.label).join(' · ') }), h('span', { class: 'ws-muted', text: 'in chat' }))) : null);
    const groups = model.groups.map((g) => group(g.id, g.label, g.fields.map(rowOf), chatRow(g.chat)));
    const plain = (name, label) => ({ name, control: /** @type {'text'} */ ('text'), label, unit: '', range: '', min: null, max: null, placeholder: '', required: false, optional: true, values: [], picks: [], hint: '', long: '', group: /** @type {'look'} */ ('look'), more: true });
    // the name: asked for a new thing (what the Workshop calls it), carried unseen for a new run of one that has it (its title says it)
    const askName = (kind === 'run' || kind === 'continue') && !a.name;
    const nameId = 'ws-s' + n + '-name';
    const nameRow = askName ? fieldRow(plain('name', 'Name'), h('input', { id: nameId, name: 'name', maxlength: 60, placeholder: kind === 'run' ? 'From the brief' : 'What the Workshop calls it', title: 'What the Workshop calls it', autocomplete: 'off', 'data-fk': 'sheet-name' }), nameId) : null;
    const nameKept = !askName && a.name && (kind === 'run' || kind === 'continue') ? h('input', { type: 'hidden', name: 'name', value: a.name }) : null;
    const noteId = 'ws-s' + n + '-note';
    const noteRow = fieldRow(plain('note', 'Note'), h('input', { id: noteId, name: 'note', maxlength: 300, placeholder: 'For your agent', autocomplete: 'off', 'data-fk': 'sheet-note' }), noteId);
    // a redo from the first step: its brief, editable; changed, the run's new run is asked with it (L.briefAsk)
    const briefNow = a.brief ? str(a.brief.newRun.inputs[a.brief.input]) : '';
    const briefId = 'ws-s' + n + '-brief';
    const briefTa = a.brief ? h('textarea', { id: briefId, rows: 3, maxlength: 600, spellcheck: 'true', 'data-fk': 'sheet-brief', value: briefNow, title: 'Change it to ask for a new run with this brief' }) : null;
    const briefRow = briefTa ? fieldRow({ ...plain('_brief', 'Brief'), control: 'brief' }, briefTa, briefId) : null;
    // Kept, on a new run from a run: the options that run set, each carried unless its cross drops it
    const dropped = new Set();
    const keptList = kind === 'run' && Array.isArray(a.kept) ? a.kept : [];
    const keptBox = keptList.length ? group('kept', 'Kept', h('div', { class: 'ws-kept', 'data-fk': 'sheet-kept' }, keptList.map((k) => {
      const option = k.key.slice(k.key.indexOf('.') + 1);
      const words = L.optionWords(null, option);
      const chip = h('span', { class: 'ws-chip ws-kchip', 'data-kept': k.key, title: (k.label || words) + ': ' + k.value + (a.from ? ', as ' + a.from : '') },
        h('b', { text: words }), ' ' + L.valueWords(k.value),
        h('button', { type: 'button', class: 'ws-kdrop', 'aria-label': 'Drop ' + words + ' ' + k.value, title: 'Drop: the recipe\'s value', 'data-fk': 'kept-drop-' + k.key, on: { click: () => {
          dropped.add(k.key);
          const box = chip.parentElement;
          chip.remove();
          if (box && !box.children.length) keptBox.hidden = true;
          send.focus();
        } } }, ic('x', 10)));
      return chip;
    }))) : null;
    // More: the name, the inputs of tier more and the note, folded on a new run's sheet, as the owner left it for its recipe
    const moreRows = [...model.more.map(rowOf), nameRow, noteRow].filter(Boolean);
    const moreKey = (recipe && recipe.id) || '';
    const moreLabels = [...(askName ? ['Name'] : []), ...model.more.map((f) => f.label), 'Note'];
    let extras = moreRows;
    if (kind === 'run') {
      const fold = h('details', { class: 'ws-sfold', 'data-fk': 'sheet-more', open: Boolean(moreOpen[moreKey]) },
        h('summary', { title: 'More fields' }, ic('right', 11), h('b', { text: 'More' }), h('span', { class: 'ws-mcount ws-tnum', text: String(moreLabels.length) }), h('span', { class: 'ws-muted', text: moreLabels.join(' · ') })),
        h('div', { class: 'ws-sgrows' }, moreRows));
      fold.addEventListener('toggle', () => { moreOpen[moreKey] = fold.open; });
      extras = [fold];
    }
    // what it can spend: the chosen preset's, else the recipe's steps', else the request's own word
    const stripPaid = (r) => Array.isArray(r.strip) && r.strip.some((g) => g && Array.isArray(g.steps) && g.steps.some((s) => s && s.paid === true));
    const costNow = () => (kind === 'run' && preset ? L.costMark(preset.paid === true, Array.isArray(preset.services) ? preset.services : null)
      : kind === 'run' && recipe && !a.cost ? L.costMark(stripPaid(recipe), null) : L.costMark(Boolean(a.cost && a.cost.paid), a.services));
    // the cost line: "free" or the paid mark, the services the way uses with their ready dots, where it goes in the game,
    // then what it asks of the owner as marks and counts
    const thisRun = h('div', { class: 'ws-thisrun', 'data-fk': 'this-run' });
    function drawThisRun() {
      const c = costNow();
      const parts = L.runAsks({ takes: kind === 'run' && preset && typeof preset.takes === 'number' ? preset.takes : null, picks: kind === 'run' && preset ? (typeof preset.picks === 'number' ? preset.picks : null) : a.picks, rule: heard.rule });
      const uses = kind === 'run' && preset ? L.wayReady(preset.uses).services : [];
      // where a new run of a thing goes in the game: "replaces tonic.png" where a file is there now, the paths in the tip
      const goes = kind === 'run' ? L.goesWords(a.goes) : null;
      fill(thisRun,
        h('span', { class: 'ws-tcost' + (c.paid ? ' is-paid' : ''), role: 'img', 'aria-label': c.long, title: c.long, tabindex: '0', 'data-fk': 'sheet-cost' }, c.paid ? X.paidMark() : ic('check', 12), uses.length ? (c.paid ? null : h('span', { text: 'free' })) : c.words ? h('span', { text: c.words }) : null),
        uses.length ? h('span', { class: 'ws-tuses' }, uses.map((u) => h('span', { class: 'ws-tuse', title: u.long, tabindex: '0' }, u.name, h('span', { class: 'ws-rdot r-' + u.state, 'aria-hidden': 'true' })))) : null,
        goes ? h('span', { class: 'ws-goes' + (goes.replaces ? ' is-replace' : ''), title: goes.long, 'aria-label': goes.long, tabindex: '0', 'data-fk': 'sheet-goes' }, ic('pin', 12), goes.words) : null,
        h('span', { class: 'grow' }),
        parts.length ? h('span', { class: 'ws-tasks ws-tnum' }, parts.map((p, i) => [i ? h('span', { class: 'ws-sep', 'aria-hidden': 'true', text: '·' }) : null, h('span', { class: 'ws-task', title: p.long, 'data-ask': p.key }, ic(p.icon, 12), p.words)])) : null);
    }
    function showPreset() {
      showCross(preset ? preset.name : null);
      drawThisRun();
    }
    showPreset();
    // beside Send: whether a session of the agent listens now, or the request will wait for one
    const listen = listening === null ? null : h('span', { class: 'ws-listen' + (listening ? ' is-on' : ''), 'data-fk': 'sheet-listening', title: listening ? 'A session of your agent listens: it picks this up now' : 'No session of your agent listens now: the request waits for one' }, h('span', { class: 'ws-ldot', 'aria-hidden': 'true' }), listening ? 'Agent listening' : 'Waits for agent');
    const form = h('form', { method: 'dialog', novalidate: true },
      h('h2', null, X.askMark(), h('span', { text: a.title }),
        kind === 'run' && a.from ? h('span', { class: 'ws-fromchip', 'data-fk': 'sheet-from', title: 'Filled from ' + a.from }, ic('fork', 11), 'from ' + a.from) : null),
      h('div', { class: 'ws-sbody' + (kind === 'run' ? ' is-groups' : '') },
        cand ? h('p', { class: 'ws-cand', 'data-fk': 'candidate', tabindex: '0', title: cand.long }, ic('sparkle', 12), cand.words) : null,
        // what it keeps and what it makes again, as the run's stages: kept ones dimmed with a tick, the rest ringed
        a.plan && a.plan.length ? h('ol', { class: 'ws-plan', 'data-fk': 'plan', 'aria-label': 'Stages' }, a.plan.map((g) => h('li', { class: g.again ? 'is-again' : 'is-kept', 'data-again': String(g.again), title: g.name + (g.again ? ': made again' + (g.paid ? ', paid step' : '') : ': kept') }, g.again ? (g.paid ? X.paidMark() : null) : ic('check', 11), g.name))) : null,
        a.chips && a.chips.length ? h('div', { class: 'ws-chips' }, a.chips.map((c) => h('span', { class: 'ws-chip', title: c.long || null }, h('b', { text: c.label }), ' ' + c.value))) : null,
        presets.length ? null : crossBox,
        briefRow,
        groups,
        presetBox,
        keptBox,
        kind === 'run' ? extras : h('div', { class: 'ws-sgrid' }, extras),
        nameKept),
      h('div', { class: 'ws-sfoot' }, thisRun, err,
        h('div', { class: 'ws-sheet-row' }, listen, h('span', { class: 'grow' }), h('button', { class: 'btn btn-quiet', type: 'button', 'data-fk': 'sheet-cancel', on: { click: () => d.close() } }, 'Cancel'), send)));
    /** A refusal said at its field (its fold opened, the field focused, what was typed kept), else under the fields. */
    function showErr(field, text) {
      const row = field ? form.querySelector('[data-field="' + CSS.escape(field) + '"]') : null;
      const said = row ? row.querySelector('.ws-ferr') : null;
      if (!row || !(said instanceof HTMLElement)) {
        err.hidden = false;
        err.textContent = text;
        return;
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
    /** A field's refusal goes once the field is changed (and every one at the next Send). */
    function clearErr(row) {
      row.classList.remove('is-bad');
      const said = row.querySelector('.ws-ferr');
      if (said instanceof HTMLElement) said.hidden = true;
      for (const c of row.querySelectorAll('[aria-invalid]')) {
        c.removeAttribute('aria-invalid');
        c.removeAttribute('aria-describedby');
      }
    }
    form.addEventListener('input', (ev) => {
      const row = ev.target instanceof Element ? ev.target.closest('.ws-sfield.is-bad') : null;
      if (row) clearErr(row);
    });
    const lists = new Set([...model.groups.flatMap((g) => g.fields), ...model.more].filter((f) => f.control === 'list' || f.control === 'toggles').map((f) => 'input.' + f.name));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (send.disabled) return;
      err.hidden = true;
      for (const row of form.querySelectorAll('.ws-sfield.is-bad')) clearErr(row);
      let fields = { ...a.fields };
      const fd = new FormData(form);
      for (const k of new Set(fd.keys())) {
        const vs = fd.getAll(k).filter((v) => typeof v === 'string');
        // a list's items trimmed and joined by commas (toggles: the values switched on)
        const v = lists.has(k) ? L.listText(vs.join(',')) : (vs[0] || '').trim();
        if (v) fields[k] = v;
      }
      // a kept option dropped: sent empty, so the new run takes its recipe's or preset's value
      for (const k of dropped) fields['set.' + k] = '';
      // a redo from the first step whose brief was changed: the run's new run with the new brief (and what was changed on its rails)
      if (a.brief && briefTa && briefTa.value.trim() !== briefNow.trim()) {
        const b = L.briefAsk(a.brief.newRun, a.brief.input, briefTa.value, a.brief.name);
        if (!b.ok) return showErr('_brief', b.why === 'empty' ? 'Write the brief.' : 'This run offers no new run.');
        const set = {};
        for (const k of Object.keys(a.fields)) if (k.indexOf('set.') === 0) set[k] = a.fields[k];
        fields = { ...b.fields, ...set, ...(fields.note ? { note: fields.note } : {}) };
      }
      const t = L.askedToast(costNow());
      const out = await sendSheet(d, route, send, fields);
      if (!out) return;
      if (out.ok) {
        d.close();
        X.say(t.text, true, { icon: t.icon, long: t.long });
        if (a.done) a.done(out.request);
      } else showErr(out.field || null, out.error);
    });
    const d = h('dialog', { class: 'ws-sheet ws-rsheet', 'aria-label': a.title, 'data-sheet': kind }, form);
    openSheet(d, route);
    const first = form.querySelector('textarea,input[type="text"],input:checked,input,select');
    if (first instanceof HTMLElement) first.focus();
  }

  // -------------------------------------------------------------------------------------------- setting aside what the agent approved
  /**
   * The set-aside sheet: the owner's reason (required: the agent reads it when it makes the result again), then their
   * word written by Home (`workshop-set-aside`, or the approval's own form for a result that waits: `a.fields`), not a
   * request; a refusal is said in the sheet (and to `a.refused`).
   */
  function asideSheet(a) {
    sheetN++;
    const route = location.hash;
    if (dialog) dialog.remove();
    const err = h('p', { class: 'ws-sheet-err', role: 'alert', hidden: true });
    const why = h('input', { name: 'why', 'aria-label': 'Why', required: true, maxlength: 2000, 'data-fk': 'aside-why', title: 'Your agent reads it when it makes this again' });
    const send = h('button', { class: 'btn btn-primary', type: 'submit', 'data-fk': 'aside-send', title: 'Set it aside: your agent makes it again' }, 'Set aside');
    const form = h('form', { method: 'dialog' },
      h('h2', null, X.mark('aside'), h('span', { text: a.title })),
      h('label', { class: 'ws-field' }, h('span', { text: 'Why *' }), why),
      err,
      h('div', { class: 'ws-sheet-row' }, h('button', { class: 'btn btn-quiet', type: 'button', 'data-fk': 'sheet-cancel', on: { click: () => d.close() } }, 'Cancel'), send));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (send.disabled) return;
      const out = await sendSheet(d, route, send, { ...(a.fields || { action: 'workshop-set-aside', run: a.run, result: a.result }), why: why.value.trim() });
      if (!out) return;
      if (out.ok) {
        d.close();
        X.say('Set aside', true);
        if (a.done) a.done();
      } else {
        err.hidden = false;
        err.textContent = out.error;
        if (a.refused) a.refused(out.error);
      }
    });
    const d = h('dialog', { class: 'ws-sheet', 'aria-label': a.title, 'data-sheet': 'aside' }, form);
    openSheet(d, route);
    why.focus();
  }

  // -------------------------------------------------------------------------------------------- a request
  /** A request opened in the dock's place: its card in full, with what it asked of what as rows of label and value. */
  function openRequest(box, q, listening, close) {
    const kindWord = q.kind === 'run' ? 'Request ' + q.n : L.KIND_WORDS[q.kind] || 'Request';
    const facts = h('dl', { class: 'ws-kv' });
    // what was asked of what: the run, its step, the take ("Redo · Run 6 · Clean"); its changes are the card's chips
    const of = X.runPlace(q.kind === 'continue' && q.take ? q.take.run : q.parentRun, q.kind === 'continue' && q.take ? q.take.step : q.step);
    const ofWhat = [of.tag, of.stage].filter(Boolean).join(' · ');
    if (ofWhat) kv(facts, 'Of', ofWhat);
    if (q.take) kv(facts, 'Take', 'take ' + [q.take.attempt, q.take.index].filter((v) => v != null).join('.'));
    // the recipe by its title; a preset only when it is not the default
    if (q.recipe) kv(facts, 'Recipe', (q.recipeTitle || X.recipeTitle(q.recipe)) + (q.preset && q.preset !== 'default' ? ' · ' + q.preset : ''));
    if (q.name && q.kind === 'run') kv(facts, 'Name', K.vis(q.name));
    if (q.kind === 'run') {
      const cost = L.receiptCost(q.price, X.now());
      kv(facts, 'Cost', h('span', { 'data-fk': 'price', tabindex: cost.long ? '0' : null,
        'data-tip': cost.long || null, 'aria-description': cost.long || null },
        cost.paid ? X.paidMark() : null, h('b', { text: cost.text }), cost.paid ? ' · Spending needs approval in chat.' : null));
    }
    const inputs = Object.keys(q.inputs || {});
    for (const k of inputs.slice(0, 4)) kv(facts, L.cap(k), K.vis(q.inputs[k]));
    // Put the open decision first. Earlier messages and the original brief are still available in context.
    const question = choices(q);
    if (question) {
      const previous = q.thread.filter((m) => m.answer);
      const undo = q.takeBack ? X.askBtn('Take back', L.takeBackWords(q.state), () => takeBack(q, close, undo), { sm: true, fk: 'take-back-' + q.n }) : null;
      const context = h('details', { class: 'ws-qcontext' },
        h('summary', null, 'Original request', ic('down', 14)), facts,
        previous.map((m) => h('p', null, K.vis(m.say), ' · ', h('b', null, K.vis(m.answer)))), undo);
      shell(box, 'request', [ic('agent', 16), ' Your agent asks', h('span', { class: 'ws-plain' }, ' · Request ' + q.n)],
        [h('section', { class: 'ws-dreq', 'data-request': q.n, 'data-state': q.state }, question, context)], close, 'question-' + q.n + '-' + q.rev);
      return;
    }
    shell(box, 'request', [h('span', { class: 'ws-brand', text: kindWord }), ofWhat ? h('span', { class: 'ws-plain ws-tnum', text: ' · ' + ofWhat }) : q.name ? h('span', { class: 'ws-plain' }, ' · ', K.vis(q.name)) : null],
      [h('section', { class: 'ws-dreq', 'data-request': q.n, 'data-state': q.state }, requestCard(q, listening, { facts: facts.children.length ? facts : null, closed: close }))], close, q.n + '-' + q.rev);
  }

  return {
    request: openRequest,
    sheet,
    choices,
    stepTools(thing, D, s, timing) {
      const T = { thing };
      const box = h('div', { class: 'bn-step-tools' });
      const redraw = () => {
        K.keepFocus(box, () => fill(box, railsPanel(T, D, s, redraw), asksPanel(T, D, s)));
        if (timing) {
          const ms = staged[D.dock.run + '/' + s.id]?.frameMs;
          if (ms) box.dataset.frameMs = ms;
          else delete box.dataset.frameMs;
          if (box.isConnected) timing();
        }
      };
      redraw();
      return box;
    },
    aside: asideSheet,
    // a request drawn in full, for the requests no run's dock holds (who approves the art: the top bar's sheet)
    requestCard,
    // a field of the sheet, its row and its control, for the bench's create screen
    field: (f, pre, id) => fieldRow(f, fieldCtl(f, pre, id), id),
  };
};
