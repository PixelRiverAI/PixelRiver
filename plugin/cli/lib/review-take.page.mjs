// The pick's view of a recipe run's takes, a function whose text ships into the page: review-take.mts registers it as
// the take kind's render and review-page.mts sends each kind's render by its toString(). It stays JavaScript (Node
// blanks a .mts file's types with spaces, so a typed function would ship the gaps), typed by review-take.page.d.mts
// beside it and checked by tsconfig.page.json as page code. Its styles (RECIPE_CSS) stay in review-take.mts.

/* eslint-disable no-inner-declarations */
/**
 * The pick's view: in the shell's place under its top bar, one page in the Workshop's look. The candidates side by side,
 * each shown twice: as painted (fitted to its card, at a whole-number zoom when it is small) and at game size (brought
 * down to the sprite's size in a canvas and drawn at the game's scale on its capture, or at a preview scale on a plain
 * ground). A strip of poses or an animated GIF is no one frame of the game: it is shown as painted alone, a GIF
 * playing. A press or a number key chooses a take; "Pick this one" or Enter records it, with the reason typed above the
 * takes. After the send the page says it is recorded (focus goes there) and waits for the agent; a run that stopped
 * waiting says what happened. `X` is the shell's parts (./review-page.mts).
 */
export const takeView = function takeView(X) {
  'use strict';
  const K = X.K;
  const { h, ic, fill } = K;
  const shell = X.el.shell;
  shell.classList.add('is-recipe', 'is-take');
  const homeBtn = shell.querySelector('[data-fk="home"]');
  let D = X.S.data;
  let sending = false;
  let error = '';
  /** The key of the take chosen (not yet recorded), or null. */
  let chosen = null;
  /** The pictures on show, to fit when the page's width changes. */
  let pics = [];
  const why = h('input', { type: 'text', id: 'rk-why', maxlength: '2000', placeholder: 'Why this one? (optional)', 'aria-label': 'Why this one, if you like: the receipt keeps it', 'data-fk': 'take-why' });
  why.addEventListener('keydown', (ev) => {
    if (ev.isComposing || ev.keyCode === 229 || ev.repeat) return;
    if (ev.key === 'Enter' && chosen) {
      ev.preventDefault();
      send();
    }
  });
  const stage = h('main', { class: 'shell-stage rk-stage', tabindex: '-1', 'aria-label': 'Pick a take' });
  const col = h('div', { class: 'rk-col' });
  stage.append(X.el.line, col);
  shell.append(stage);
  const waiting = () => D.state === 'wait' && !sending && !X.frozen();

  /** As painted: the whole picture in its box, at a whole-number zoom when it fits (crisp), else fitted (smooth). */
  function fitPainted(p) {
    const bw = Math.max(60, Math.floor(p.box.parentElement ? p.box.parentElement.clientWidth : 240));
    const bh = Math.max(96, Math.min(260, Math.round(bw * 0.75)));
    let k = Math.min(Math.floor((bw - 8) / p.w), Math.floor((bh - 8) / p.h));
    const whole = k >= 1;
    if (!whole) k = Math.min((bw - 8) / p.w, (bh - 8) / p.h);
    const w = Math.max(1, Math.round(p.w * k));
    const hh = Math.max(1, Math.round(p.h * k));
    Object.assign(p.box.style, { width: `${bw}px`, height: `${bh}px` });
    Object.assign(p.img.style, { width: `${w}px`, height: `${hh}px`, left: `${Math.round((bw - w) / 2)}px`, top: `${Math.round((bh - hh) / 2)}px` });
    p.img.classList.toggle('px', whole);
    p.cap.textContent = p.caption;
    p.box.title = `${p.long}${whole ? (k > 1 ? `, shown ×${k}` : '') : `, shown at ${Math.round(k * 100)}%`}`;
    p.box.dataset.zoom = String(k);
  }
  /** At game size: the take in a canvas of the sprite's size, drawn at the game's scale (smaller only to fit, and said). */
  function fitGame(p) {
    const bw = Math.max(60, Math.floor(p.box.parentElement ? p.box.parentElement.clientWidth : 240));
    const bh = 150;
    const game = Math.max(1, p.scale);
    let k = game;
    while (k > 1 && (p.w * k > bw - 8 || p.h * k > bh - 8)) k -= 1;
    const w = p.w * k;
    const hh = p.h * k;
    Object.assign(p.box.style, { width: `${bw}px`, height: `${bh}px` });
    Object.assign(p.canvas.style, { width: `${w}px`, height: `${hh}px`, left: `${Math.round((bw - w) / 2)}px`, top: `${Math.round((bh - hh) / 2)}px` });
    if (p.ground) {
      const f = D.scale.known ? k / game : 1;
      const gw = Math.round(D.ground.w * f);
      const gh = Math.round(D.ground.h * f);
      Object.assign(p.ground.style, { width: `${gw}px`, height: `${gh}px`, left: `${Math.round((bw - gw) / 2)}px`, top: `${Math.round((bh - gh) / 2)}px` });
    }
    p.cap.textContent = k !== game ? `${p.caption} (×${k} here)` : p.caption;
    p.box.title = `${p.long}${k !== game ? ` (here ×${k}, to fit)` : ''}`;
    p.box.dataset.k = String(k);
  }
  const layout = () => pics.forEach((p) => (p.kind === 'game' ? fitGame(p) : fitPainted(p)));

  /** The take whose model is open in the 3D viewer (one at a time): its key and its view; or null. */
  let live = null;
  function turn(c) {
    if (live && live.key === c.key && !live.view.state().stopped) return;
    if (live) live.view.stop();
    live = { key: c.key, view: X.modelAt(c.model) };
    render();
    live.view.el.focus({ preventScroll: true });
  }
  /** A mesh take: the 3D viewer when it is open, else its mark and Turn; a press in it never chooses the take. */
  function modelBox(c) {
    const open = live && live.key === c.key && !live.view.state().stopped;
    const box = open
      ? h('div', { class: 'rk-3d', 'data-view': 'model', 'data-fk': 'take-model' }, h('div', { class: 'rk-3d-in' }, live.view.el), live.view.ctl ? h('div', { class: 'rv-ctl' }, live.view.ctl) : null)
      : h('div', { class: 'rk-3d is-still', 'data-view': 'model' }, ic('cube', 34), h('button', { class: 'btn', type: 'button', 'data-fk': 'take-turn', title: 'Open it in 3D: drag or use the arrow keys to turn it', 'aria-label': `Turn ${c.name.toLowerCase()} in 3D`, on: { click: () => turn(c) } }, ic('rotate', 14), 'Turn'));
    box.addEventListener('click', (ev) => ev.stopPropagation());
    return h('figure', null, box, h('figcaption', { text: c.facts }));
  }

  function views(c) {
    if (c.model) return modelBox(c);
    if (!c.src || !c.painted) return h('div', { class: 'rk-file', text: c.facts });
    const img = h('img', { src: c.src, alt: `${c.name}, as painted`, draggable: 'false', decoding: 'async' });
    const box = h('div', { class: 'rk-pic', 'data-view': 'painted' }, img);
    const cap = h('figcaption');
    pics.push({ kind: 'painted', box, img, cap, w: c.painted.w, h: c.painted.h, caption: c.painted.caption, long: c.painted.long });
    const out = [h('figure', null, box, cap)];
    if (c.game) {
      const g = c.game;
      const canvas = h('canvas', { width: String(g.w), height: String(g.h), class: 'px', 'aria-label': `${c.name}, ${g.long}` });
      const source = new Image();
      source.decoding = 'async';
      source.onload = () => {
        const cx = canvas.getContext('2d');
        if (!cx) return;
        cx.imageSmoothingEnabled = true;
        cx.imageSmoothingQuality = 'high';
        cx.clearRect(0, 0, g.w, g.h);
        cx.drawImage(source, 0, 0, g.w, g.h);
        canvas.dataset.drawn = '1';
      };
      source.src = c.src;
      const ground = D.ground.src ? h('img', { class: 'px', src: D.ground.src, alt: '', draggable: 'false' }) : null;
      const gbox = h('div', { class: `rk-pic${ground ? '' : ' plain'}`, 'data-view': 'game' }, ground, canvas);
      const gcap = h('figcaption');
      pics.push({ kind: 'game', box: gbox, canvas, ground, cap: gcap, w: g.w, h: g.h, scale: g.scale, caption: g.caption, long: g.long });
      out.push(h('figure', null, gbox, gcap));
    }
    return out;
  }

  function card(c, i) {
    const can = waiting() && !c.missing;
    const decided = D.cards.some((x) => x.picked);
    const isChosen = chosen === c.key;
    const cls = `rk-cand${can ? ' can' : ''}${c.picked ? ' is-picked' : isChosen ? ' is-chosen' : decided ? ' not-picked' : ''}`;
    const btn = c.picked
      ? h('button', { class: 'btn', type: 'button', disabled: true, 'aria-label': 'You picked this one' }, ic('check', 14), 'Picked')
      : !can
        ? (D.state === 'wait' && c.missing ? h('button', { class: 'btn', type: 'button', disabled: true }, 'Not on this machine') : null)
        : isChosen
          ? h('button', { class: 'btn btn-primary btn-lg', type: 'button', 'data-fk': 'take-send', 'aria-label': `Pick ${c.name.toLowerCase()}: picking spends nothing`, on: { click: () => send() } }, sending ? 'Recording…' : 'Pick')
          : h('button', { class: 'btn', type: 'button', 'data-fk': 'take-choose', 'aria-pressed': 'false', 'aria-label': `Choose ${c.name.toLowerCase()}`, on: { click: () => choose(c.key) } }, 'Choose');
    if (btn && sending) btn.disabled = true;
    const top = h('div', { class: 'rk-choose' }, h('span', { class: 'rk-cand-head' }, h('b', { text: c.name }), c.picked || isChosen ? ic('check-circle', 18) : can && i < 9 ? h('span', { class: 'kbd', text: String(i + 1) }) : null), views(c));
    if (can) top.addEventListener('click', () => choose(c.key));
    return h('div', { class: cls, 'data-take': c.key, role: 'group', 'aria-label': `${c.name}: ${c.facts}`, title: c.facts }, top,
      c.differs.length ? h('ul', { class: 'rk-differs' }, c.differs.map((d) => h('li', { text: d }))) : null,
      isChosen && can ? h('div', { class: 'rk-why' }, why, h('span', { class: 'rk-free', text: `${c.name} · Picking spends nothing` })) : null,
      btn);
  }

  function render(focusDone = false) {
    pics = [];
    const live = waiting();
    const focused = document.activeElement === why;
    if (D.state === 'ended') {
      const back = h('button', { class: 'btn btn-primary', type: 'button', 'data-fk': 'back-home', on: { click: () => homeBtn && homeBtn.click() } }, 'Back to Home');
      fill(col, h('div', { class: 'rk-eyebrow' }, h('span', { class: 'pill', text: 'No longer waiting' })), h('h1', { text: D.title }), h('p', { class: 'rk-lede', text: D.lede }), h('div', { class: 'rk-done' }, back));
      return;
    }
    const grid = h('div', { class: 'rk-cands' }, D.cards.map(card));
    grid.style.setProperty('--n', String(Math.max(1, Math.min(D.cards.length, 3))));
    const done = D.done ? h('div', { class: 'notice ok has-ic rk-done', role: 'status', tabindex: '-1', 'data-fk': 'take-recorded' }, ic('check-circle', 18), h('p', { text: D.done }), D.why ? h('p', { class: 'muted', text: `“${D.why}”` }) : null,
      D.state === 'sent' ? h('p', { text: `Picking spends nothing. ${D.homeGoes ? 'Home continues the run.' : 'Your agent continues the run.'}`, title: D.next }) : null,
      h('div', { class: 'rk-row' }, h('button', { class: 'btn btn-primary', type: 'button', 'data-fk': 'back-home', 'aria-label': 'Back to Home', on: { click: () => homeBtn && homeBtn.click() } }, 'Home'))) : null;
    fill(col,
      h('div', { class: 'rk-eyebrow' }, D.state === 'wait' ? h('span', { class: 'rk-flag', title: 'Waiting for your pick' }, ic('flag', 11), 'Your pick') : null, h('span', { class: 'eyebrow', text: D.eyebrow })),
      h('h1', { text: D.title, title: D.lede }),
      h('ol', { class: 'rk-sits', 'aria-label': 'Where this pick sits in the run' }, D.stages.map((s) => h('li', { class: `t-${s.tone}` }, h('b', { text: s.word }), s.says ? h('span', { text: s.says }) : null))),
      done,
      D.ignored ? h('div', { class: 'notice warn has-ic', role: 'status', 'data-fk': 'take-ignored' }, ic('alert', 18), h('p', { text: D.ignored })) : null,
      error ? h('div', { class: 'notice err has-ic', role: 'alert' }, ic('alert-circle', 18), h('p', { text: error })) : null,
      !D.scale.known && D.cards.some((c) => c.game) ? h('p', { class: 'muted', text: 'Plain background · estimated scale' }) : null,
      grid,
      D.cut ? h('p', { class: 'notice info', title: D.cut.long, text: D.cut.say }) : null,
      D.beside ? h('p', { class: 'notice info', 'data-fk': 'take-beside', title: D.beside.long, text: D.beside.say }) : null,
      live && !chosen ? h('div', { class: 'rk-why' }, why, h('span', { class: 'rk-free', text: 'Picking spends nothing' })) : null,
      h('h2', { text: D.differs }),
      h('dl', { class: 'rk-kv' }, D.settings.map(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })])));
    why.disabled = sending || X.frozen();
    if (focused && live) why.focus({ preventScroll: true });
    layout();
    if (focusDone && done) done.focus();
  }

  function showChoice(btn) {
    if (!btn) return;
    btn.focus({ preventScroll: true });
    btn.scrollIntoView({ block: 'nearest' });
  }

  function choose(key) {
    if (!waiting() || !D.cards.some((c) => c.key === key && !c.missing)) return;
    chosen = key;
    render();
    const btn = col.querySelector('[data-fk="take-send"]');
    showChoice(btn);
  }

  async function send() {
    const c = D.cards.find((x) => x.key === chosen);
    if (!c || !waiting()) return;
    sending = true;
    error = '';
    render();
    const stamp = D.review;
    const r = await X.post({ action: 'pick', take: c.key, stamp, why: why.value.trim() });
    sending = false;
    if (X.S.over) return;
    if (stamp !== D.review || D.state !== 'wait') { render(true); return; }
    const json = r.ok && r.json && typeof r.json === 'object' ? r.json : null;
    const next = json && json.review && typeof json.review === 'object' ? json.review : null;
    if (!r.ok) {
      error = r.error || 'Home could not record your pick.';
      X.say(`Not recorded. ${error}`);
    } else if (next) {
      X.S.data = { ...next, kind: X.S.data.kind, id: X.id, version: '' };
      D = X.S.data;
      chosen = null;
      X.say(D.homeGoes ? 'Your pick is recorded. The run goes on from it.' : 'Your pick is recorded. Your agent goes on from it.');
    }
    render(Boolean(next));
    X.draw();
  }

  const ro = new ResizeObserver(() => {
    layout();
    col.querySelector('[data-take] :focus')?.scrollIntoView({ block: 'nearest' });
  });
  ro.observe(stage);
  const leave = new MutationObserver(() => {
    if (shell.isConnected) return;
    leave.disconnect();
    ro.disconnect();
    if (live) live.view.stop();
  });
  if (shell.parentNode) leave.observe(shell.parentNode, { childList: true });
  render();

  return {
    mark: () => null,
    first: () => null,
    pills: () => (D.state === 'wait' ? [[D.cards.length, D.cards.length === 1 ? 'take' : 'takes']] : []),
    main: () => null,
    act() {},
    panel: () => null,
    /** Digits and Escape work from Choose and Pick. Enter and Space on buttons remain native. */
    key(k, ev) {
      const t = ev && ev.target;
      if (!waiting() || ev?.isComposing || ev?.repeat) return false;
      const button = t?.closest?.('button');
      if (t?.closest?.('input, a, select, textarea, [contenteditable=true]') || (button && !button.matches('[data-fk=take-choose], [data-fk=take-send]'))) return false;
      if (k === 'enter') {
        if (button || !chosen) return false;
        send();
        return true;
      }
      if (k === 'escape' && chosen) {
        const i = D.cards.findIndex((c) => c.key === chosen);
        chosen = null;
        render();
        showChoice(col.querySelectorAll('[data-take]')[i]?.querySelector('[data-fk=take-choose]'));
        return true;
      }
      const i = Number(k) - 1;
      if (!(i >= 0 && i < Math.min(9, D.cards.length))) return false;
      choose(D.cards[i].key);
      return true;
    },
    keys: [[['1', '–', '9'], 'Choose that take'], [['Enter'], 'Pick the take chosen'], [['Esc'], 'Choose none']],
    apply(prev, next) {
      if (D.review !== next.review) {
        chosen = null;
        why.value = '';
        error = '';
      }
      D = next;
      if (chosen && !D.cards.some((c) => c.key === chosen && !c.missing)) chosen = null;
      render();
    },
    hooks: () => ({
      state: () => D.state,
      chosen: () => chosen,
      cards: () => D.cards.map((c) => ({ key: c.key, name: c.name, picked: c.picked, k: Number((col.querySelector(`[data-take="${c.key}"] [data-view="game"]`) || { dataset: {} }).dataset.k || 0) })),
      choose: (i) => choose(D.cards[i].key),
      pick: (i) => {
        choose(D.cards[i].key);
        return send();
      },
      sending: () => sending,
    }),
  };
};
