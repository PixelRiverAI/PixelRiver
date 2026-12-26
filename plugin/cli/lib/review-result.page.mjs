// The approval's view of a recipe run's result, a function whose text ships into the page: review-result.mts registers
// it as the result kind's render and review-page.mts sends each kind's render by its toString(). It stays JavaScript
// (Node blanks a .mts file's types with spaces, so a typed function would ship the gaps), typed by
// review-result.page.d.mts beside it and checked by tsconfig.page.json as page code. Its styles (RESULT_CSS) are in
// review-result-style.mts, after the pick's (RECIPE_CSS, review-take.mts).

/* eslint-disable no-inner-declarations */

/**
 * The frame of a clip on show `t` ms after it starts: each frame for its own duration in order (a duration under 1 ms
 * counts as 1), from the first again when it loops forever; a clip that plays once or a number of times in all ends on
 * its last frame.
 */
export const clipFrameAt = function clipFrameAt(durations, loop, t) {
  'use strict';
  const n = durations.length;
  if (n < 2) return 0;
  const total = durations.reduce((a, d) => a + Math.max(1, d), 0);
  const plays = loop === 'forever' ? Infinity : loop === 'once' ? 1 : Math.max(1, loop);
  let at = Math.max(0, t);
  if (at >= total * plays) return n - 1;
  at %= total;
  for (let i = 0; i < n; i++) {
    at -= Math.max(1, durations[i]);
    if (at < 0) return i;
  }
  return n - 1;
};

/** Whether a clip that does not loop forever has played out `t` ms after it starts (it then stands on its last frame). */
export const clipEnded = function clipEnded(durations, loop, t) {
  'use strict';
  if (loop === 'forever' || durations.length < 2) return false;
  const total = durations.reduce((a, d) => a + Math.max(1, d), 0);
  return t >= total * (loop === 'once' ? 1 : Math.max(1, loop));
};

/**
 * What a mesh result offers as its viewer stands: the Approve button's words (those that say it is unseen once the
 * viewer could not open the model) and the clips with a button (none then; else the first `most`, as the viewer's own
 * list).
 */
export const modelOffer = function modelOffer(words, clips, failed, most) {
  return failed ? { approve: words.unseen, clips: [] } : { approve: words.approve, clips: clips.slice(0, most) };
};

/** Where frame `i` of a clip sits in its sheet: left to right, `cols` frames a row, each frameWidth by frameHeight. */
export const clipFrameRect = function clipFrameRect(clip, i) {
  'use strict';
  const cols = Math.max(1, clip.cols);
  return { x: (i % cols) * clip.frameWidth, y: Math.floor(i / cols) * clip.frameHeight, w: clip.frameWidth, h: clip.frameHeight };
};

/**
 * A clip playing one frame at a time, each for its own duration, with Pause and Play and its frames and time beside
 * them: the approval's player, and the Workshop's (its dock and Look closer). `draw` puts a frame's part of the sheet on
 * show (an art stage's frame, or a canvas from the sheet it is given); `hold.still` (kept by the caller across redraws) says it stands still: the person asks for
 * reduced motion, or pressed Pause. A clip that plays once (or a number of times) stops at its end, and Play plays it
 * again from the start. `C` holds clipFrameAt, clipEnded and clipFrameRect.
 */
export const clipPlayer = function clipPlayer(K, C, clip, src, draw, hold) {
  'use strict';
  const { h, ic } = K;
  const keep = hold || { still: typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches };
  const me = { ready: false, frame: 0, start: null, raf: 0, ended: false, stopped: false, rate: 1 };
  const total = (n) => clip.durationsMs.slice(0, n).reduce((a, d) => a + Math.max(1, d), 0);
  const toggle = h('button', { class: 'btn btn-sm', type: 'button', 'data-fk': 'clip-play', on: { click: () => {
    keep.still = !keep.still;
    if (!keep.still && me.ready && !me.stopped) {
      // after the end it plays again from the first frame; else it goes on from the frame on show
      if (me.ended) me.frame = 0;
      me.ended = false;
      me.start = performance.now() - total(me.frame) / me.rate;
      cancelAnimationFrame(me.raf);
      me.raf = requestAnimationFrame(tick);
    }
    show();
  } } });
  function show() {
    toggle.replaceChildren(ic(keep.still ? 'play' : 'pause', 13), keep.still ? 'Play' : 'Pause');
    toggle.setAttribute('aria-pressed', String(!keep.still));
  }
  const box = h('span', { class: 'rk-clip', 'data-fk': 'clip', title: clip.long }, toggle, h('span', { class: 'rk-clip-n', text: clip.caption }));
  const sheet = new Image();
  function drawFrame(i) {
    me.frame = i;
    box.dataset.frame = String(i);
    draw(C.clipFrameRect(clip, i), sheet, i);
  }
  function tick(now) {
    if (me.stopped || !box.isConnected) return;
    if (me.start === null) me.start = now;
    const elapsed = (now - me.start) * me.rate;
    const i = keep.still ? me.frame : C.clipFrameAt(clip.durationsMs, clip.loop, elapsed);
    if (i !== me.frame || !box.dataset.frame) drawFrame(i);
    if (!keep.still && C.clipEnded(clip.durationsMs, clip.loop, elapsed)) {
      keep.still = true;
      me.ended = true;
      show();
    }
    me.raf = keep.still ? 0 : requestAnimationFrame(tick);
  }
  show();
  sheet.decoding = 'async';
  sheet.onload = () => {
    if (me.stopped) return;
    me.ready = true;
    drawFrame(me.frame);
    if (!keep.still) me.raf = requestAnimationFrame(tick);
  };
  sheet.src = src;
  return {
    box,
    seek(i) {
      if (me.stopped || !Number.isInteger(i) || i < 0 || i >= clip.frames) return;
      if (me.raf) cancelAnimationFrame(me.raf);
      me.raf = 0;
      keep.still = true;
      me.ended = false;
      me.frame = i;
      if (me.ready) drawFrame(i);
      show();
    },
    speed(rate) {
      if (me.stopped || !Number.isFinite(rate) || rate <= 0) return;
      if (me.start !== null) {
        const now = performance.now();
        me.start = now - (now - me.start) * me.rate / rate;
      }
      me.rate = rate;
    },
    stop() {
      me.stopped = true;
      if (me.raf) cancelAnimationFrame(me.raf);
    },
    state: () => ({ frame: me.frame, ended: me.ended }),
  };
};

/**
 * The approval's view: in the shell's place under its top bar, one page in the Workshop's look. The result at its own
 * size and at the game's scale (or a preview scale, said so), its placed picture at a whole-number zoom when it fits
 * (else fitted, said so, with a link to it at full size); the checks, how it was made, why it comes to the person; a
 * verdict bar with Approve, and Set aside with a reason (Enter sends it, Escape closes it). A failed check says first
 * that only the person can approve it; a sound plays, and a file the page cannot show says so. A result with frame data
 * (a sheet and its clip) also plays the clip beside the sheet: a canvas of one frame at a whole-number scale, pixelated,
 * each frame for its own duration (still, with a Play button, when the person asks for reduced motion). After a send
 * the page says it is recorded (focus goes there); a run that stopped waiting says what happened. `X` is the shell's
 * parts; `C` the clip's functions (clipPlayer, clipFrameAt, clipFrameRect: review-result.mts gives them).
 */
export const resultView = function resultView(X, C) {
  'use strict';
  const K = X.K;
  const { h, ic, fill } = K;
  const shell = X.el.shell;
  shell.classList.add('is-recipe', 'is-result');
  const homeBtn = shell.querySelector('[data-fk="home"]');
  let D = X.S.data;
  let sending = false;
  let error = '';
  let aside = false;
  /** The colour kit and the art viewer (their text ships with this view: review-result.mts gives them). */
  const CK = C.colourKit();
  const AV = C.artViewer();
  const reason = h('input', { type: 'text', id: 'rk-aside', maxlength: '2000', placeholder: 'What is wrong with it, in your words', 'data-fk': 'aside-why' });
  reason.addEventListener('keydown', (ev) => {
    if (ev.isComposing || ev.keyCode === 229 || ev.repeat) return;
    if (ev.key === 'Enter') {
      ev.preventDefault();
      send('set-aside');
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      aside = false;
      render();
      col.querySelector('[data-fk="aside-open"]')?.focus();
    }
  });
  const stage = h('main', { class: 'shell-stage rk-stage', tabindex: '-1', 'aria-label': 'Approve the result' });
  const col = h('div', { class: 'rk-col' });
  stage.append(X.el.line, col);
  shell.append(stage);
  const back = () => h('button', { class: 'btn btn-primary', type: 'button', 'data-fk': 'back-home', 'aria-label': 'Back to Home', on: { click: () => homeBtn && homeBtn.click() } }, 'Home');

  /**
   * The result's stage (the art viewer, ./art-viewer.page.mjs), made once for the pictures it shows and moved into each
   * render, so its zoom, place and pictures last while the person answers: `key` names the pictures.
   */
  let art = null;
  const layout = () => {
    if (art) art.stage.layout();
  };
  /**
   * The views of the result's stage: the result (a clip's first frame, playing), its sheet beside a clip, the placed
   * picture, and the file the game has at its path now when approving replaces it.
   */
  function artViews() {
    const s = D.sprite;
    const c = D.clip;
    return [
      { id: 'art', label: c ? 'Clip' : 'Art', long: c ? c.long : s.long, alt: c ? 'The clip, playing' : 'The result', src: s.src, w: s.w, h: s.h, tile: true, grounds: true, frame: c ? C.clipFrameRect(c, 0) : null },
      c ? { id: 'sheet', label: 'Sheet', long: `the sheet, its ${c.frames} frames`, alt: 'The sheet', src: s.src, w: s.w, h: s.h, tile: true, grounds: true, cell: { w: C.clipFrameRect(c, 0).w, h: C.clipFrameRect(c, 0).h } } : null,
      D.placed && D.placed.src ? { id: 'game', label: D.placed.plain ? 'Placed' : 'In game', long: D.placed.long, alt: 'The result placed in the game', src: D.placed.src, w: D.placed.w, h: D.placed.h } : null,
      D.now ? { id: 'now', label: 'In game now', long: D.now.long, alt: 'In the game now', src: D.now.src, w: s.w, h: s.h, tile: true, grounds: true } : null,
    ];
  }
  function artStage() {
    const key = JSON.stringify([D.sprite.src, D.sprite.w, D.sprite.h, D.placed && D.placed.src, D.now && D.now.src, D.clip]);
    if (art && art.key === key) return art.stage;
    if (art) art.stage.stop();
    // Play and Pause stand beside the Clip view only
    const stage = AV.mount(X.K, CK, { views: artViews(), first: 'art', game: D.sprite.scale > 1 ? { k: D.sprite.scale, long: D.sprite.long } : null, onView: (id) => {
      if (clip) clip.box.hidden = id !== 'art';
      syncVerdict();
    } });
    art = { key, stage };
    return stage;
  }

  /** The clip on show (C.clipPlayer: the player the Workshop plays a clip with too), or null. */
  let clip = null;
  /** Whether the clip stands still (reduced motion asked, or Pause pressed), kept across renders. */
  const hold = { still: typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches };
  function stopClip() {
    if (clip) clip.stop();
    clip = null;
  }
  /** The clip playing in the stage's Clip view, with Pause and Play and its frames and time beside them. */
  function player(stage) {
    clip = C.clipPlayer(K, C, D.clip, D.sprite.src, (rect) => stage.frame('art', rect), hold);
    return clip.box;
  }

  /** The result's model in the 3D viewer (made once, moved into each render), or null. */
  let live = null;
  /** What the model offers as its viewer stands (the Approve words, the clips' buttons); null for no model. */
  const offer = () => (D.model ? C.modelOffer(D, D.model.clips, Boolean(live && live.view.state().failed), X.clipMost) : null);
  /** A mesh result: turned in the 3D viewer, its height and faces as numbers, its clips by name (one plays at a time). */
  function modelLook(head) {
    const m = D.model;
    if (!live || live.src !== m.src || live.view.state().stopped) {
      if (live) live.view.stop();
      const view = X.modelAt(m.src);
      live = { src: m.src, view, pending: null };
      const mine = live;
      // its controls come once it has loaded: the clips' marks follow them (a clip pressed before plays then)
      if (view.ctl) {
        const ctl = view.ctl;
        const ready = new MutationObserver(() => {
          if (!view.state().loaded || live !== mine) return;
          ready.disconnect();
          ctl.addEventListener('change', () => render());
          ctl.addEventListener('click', () => render());
          if (mine.pending) play(mine.pending);
          else render();
        });
        ready.observe(ctl, { childList: true });
      }
      // one it cannot open: Approve says unseen and its clips' buttons go
      view.el.addEventListener('viewfail', () => { if (live === mine) render(); });
    }
    const v = live.view;
    const st = v.state();
    /** Play a clip by its name in the viewer (its own list chooses it; one plays at a time); again: pause or play it. */
    function play(name) {
      const sel = v.ctl ? v.ctl.querySelector('select') : null;
      if (!sel || !v.state().loaded) {
        live.pending = name;
        return;
      }
      live.pending = null;
      const opt = [...sel.options].find((o) => o.text === name);
      if (!opt) return;
      if (sel.value === opt.value) v.key(' ');
      else {
        sel.value = opt.value;
        sel.dispatchEvent(new Event('change'));
      }
      render();
    }
    const nums = [
      m.height !== null ? h('span', { class: 'rk-num', title: 'its height in metres', 'data-fk': 'model-height' }, h('b', { text: String(Math.round(m.height * 100) / 100) }), ' m') : null,
      m.faces !== null ? h('span', { class: 'rk-num', title: 'its faces (triangles)', 'data-fk': 'model-faces' }, h('b', { text: m.faces.toLocaleString() }), ' faces') : null,
    ].filter(Boolean);
    const shown = offer().clips;
    const clips = shown.length
      ? h('div', { class: 'rk-clips', role: 'group', 'aria-label': 'Its clips' }, shown.map((name) => {
        const on = st.clip === name;
        return h('button', { class: `btn btn-sm${on ? ' is-on' : ''}`, type: 'button', 'data-clip': name, 'aria-pressed': String(on && st.playing), title: on ? (st.playing ? `Pause ${name}` : `Play ${name}`) : `Play ${name}`, on: { click: () => play(name) } }, ic(on && st.playing ? 'pause' : 'play', 12), name);
      }))
      : null;
    return h('div', { class: 'rk-look' }, head, h('div', { class: 'rk-3d', 'data-fk': 'result-model' }, h('div', { class: 'rk-3d-in' }, v.el), v.ctl ? h('div', { class: 'rv-ctl' }, v.ctl) : null), nums.length ? h('div', { class: 'rk-nums' }, nums) : null, clips, parts());
  }

  /** The result's sound with its waveform and Play (made once, moved into each render, so it plays on), or null. */
  let heard = null;
  function soundLook(head) {
    if (!heard || heard.src !== D.sound) {
      if (heard) heard.view.stop();
      heard = { src: D.sound, view: X.soundAt(D.sound) };
    }
    return h('div', { class: 'rk-look' }, head, h('div', { class: 'rk-sound', 'data-fk': 'result-sound' }, heard.view.el, h('div', { class: 'rv-ctl' }, heard.view.ctl)), parts());
  }

  /** What is on show, by name where it is one of several parts. */
  const named = () => D.part || 'This result';
  /** The parts that wait beside this one (it marked), each a way to its own look, by its picture or its name: one Approve takes them all. */
  function parts() {
    if (!D.together) return null;
    return h('nav', { class: 'rk-sd-pics rk-parts', 'aria-label': D.together.parts.length + ' parts' }, D.together.parts.map((p) => {
      const mine = p.review === D.id;
      return h('a', { class: 'rk-sd-pic' + (p.picture ? '' : ' is-named') + (mine ? ' is-cur' : ''), href: '#/review/' + p.review, title: p.name, 'aria-label': p.name, 'aria-current': mine ? 'true' : null, 'data-part': p.name },
        p.picture ? h('img', { src: p.picture.src, alt: '', draggable: 'false', decoding: 'async' }) : [ic({ model: 'cube', sound: 'sound' }[p.as] || 'file', 16), h('span', { text: p.name })]);
    }));
  }
  function look() {
    const head = h('h3', null, h('span', { class: 'rk-subject', text: named() }), D.measured ? h('span', { class: 'rk-meas', text: D.measured }) : null);
    if (D.model) return modelLook(head);
    if (D.sound) return soundLook(head);
    if (!D.sprite || !D.sprite.src) return h('div', { class: 'rk-look' }, head, h('div', { class: 'rk-file', 'data-fk': 'not-picture', text: D.notPicture || 'no preview' }), parts());
    // one stage the card's width: the result, its sheet beside a clip, the placed picture, what the game has there now
    const stage = artStage();
    if (D.clip) {
      const box = player(stage);
      box.hidden = stage.state().view !== 'art';
      K.fill(stage.extra, box);
    } else K.fill(stage.extra);
    return h('div', { class: 'rk-look' }, head, stage.el, parts());
  }

  /** The stage of the strip whose details are open (its index), or null. */
  let openAt = null;
  /** Who did a step, as a glyph and its words: the person's filled, the agent's; PixelRiver's needs none. */
  const WHO = { person: { icon: 'person', words: 'you' }, agent: { icon: 'agent', words: 'your agent' }, pixelriver: { icon: null, words: 'PixelRiver' } };
  /** What a step is, in one word, and whole. */
  const IS = {
    command: { words: 'Command', long: 'PixelRiver ran a command' },
    service: { words: 'Service', long: 'PixelRiver called a service' },
    agent: { words: 'Agent work', long: 'Your agent did the work' },
    check: { words: 'Check', long: 'A check measured it' },
    pick: { words: 'Pick', long: 'A take was picked' },
  };
  const whoMark = (who) => (who && WHO[who] && WHO[who].icon ? h('span', { class: 'rk-who is-' + who, 'aria-hidden': 'true' }, ic(WHO[who].icon, 11)) : null);
  /** Open or close a stage's details (one at a time); focus stays on its button. */
  function toggleStage(i) {
    openAt = openAt === i ? null : i;
    render();
    const b = col.querySelector('[data-stage="' + i + '"]');
    if (b) b.focus({ preventScroll: true });
  }
  /** The strip of stages: each a button with its tip (state, who, time); pressed, its details open under the strip. */
  function strip() {
    return h('ol', { class: 'rk-sits', 'aria-label': 'Where this result sits in the run' }, D.stages.map((s, i) => {
      const f = D.details[i] || null;
      const open = openAt === i;
      const mark = f && f.who.length ? whoMark(f.who.includes('person') ? 'person' : f.who.includes('agent') ? 'agent' : null) : null;
      return h('li', { class: `t-${s.tone}` }, h('button', { class: 'rk-st', type: 'button', 'data-stage': String(i), title: f ? f.tip : null, 'aria-expanded': String(open), 'aria-controls': 'rk-stepd', on: { click: () => toggleStage(i), keydown: (ev) => { if (ev.key === 'Escape' && open) { ev.preventDefault(); toggleStage(i); } } } },
        h('b', null, s.word, mark), s.says ? h('span', { text: s.says }) : null));
    }));
  }
  /** A step's pictures as thumbnails: one pressed shows in the stage, with a way back to the result. */
  function thumbs(st) {
    if (!st.pics.length) return null;
    const can = Boolean(art && !D.model);
    return h('div', { class: 'rk-sd-pics' }, st.pics.map((p) => {
      const k = Math.max(1, Math.min(4, Math.floor(56 / Math.max(p.w, p.h))));
      const small = Math.max(p.w, p.h) <= 56;
      const img = h('img', { src: p.src, alt: p.label, class: small ? 'px' : null, draggable: 'false', decoding: 'async', style: small ? `width:${p.w * k}px;height:${p.h * k}px` : null });
      return can
        ? h('button', { class: 'rk-sd-pic' + (p.current ? ' is-cur' : ''), type: 'button', title: p.label, 'aria-label': 'Show ' + p.label + ' on the stage', 'data-fk': 'step-pic', on: { click: () => art.stage.peek({ src: p.src, w: p.w, h: p.h, label: p.label }) } }, img)
        : h('span', { class: 'rk-sd-pic' + (p.current ? ' is-cur' : ''), title: p.label }, img);
    }));
  }
  /** One step of an open stage: what it is, who, its state, time and tries; its numbers; a check's measures; what failed; its pictures. */
  function stepBlock(st, many) {
    const is = IS[st.is] || IS.command;
    const who = st.who ? WHO[st.who] : null;
    const isLong = st.is === 'pick' && who ? (st.who === 'person' ? 'You picked' : who.words === 'your agent' ? 'Your agent picked' : 'PixelRiver picked the only take') : is.long;
    const head = h('div', { class: 'rk-sd-head' },
      h('span', { class: 'rk-sd-is', title: isLong }, is.words),
      many ? h('b', { text: st.title }) : null,
      who ? h('span', { class: 'rk-sd-who', title: isLong }, whoMark(st.who), who.words) : null,
      h('span', { class: 'rk-sd-says t-' + st.tone, text: st.kept ? 'kept · ' + st.kept : st.says }),
      st.took ? h('span', { class: 'rk-sd-n', title: 'Its newest try took ' + st.took, text: st.took }) : null);
    const kv = st.rows.length ? h('dl', { class: 'rk-kv rk-sd-kv' }, st.rows.map(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })])) : null;
    const checks = st.checks.length ? checkList(st.checks) : null;
    const err = st.error ? h('p', { class: 'rk-sd-err' }, ic('alert', 13), st.error) : null;
    return h('div', { class: 'rk-sd-step', 'data-step': st.id }, head, h('div', { class: 'rk-sd-body' }, h('div', { class: 'rk-sd-facts' }, kv, checks, err), thumbs(st)));
  }
  /** The open stage's details, under the strip; Escape or the close button shuts it. */
  function stageDetails() {
    if (openAt === null || !D.stages[openAt]) return null;
    const s = D.stages[openAt];
    const f = D.details[openAt] || { tip: s.word, who: [], steps: [] };
    const close = h('button', { class: 'btn btn-sm btn-quiet btn-icon', type: 'button', 'aria-label': 'Close (Esc)', title: 'Close (Esc)', 'data-fk': 'step-close', on: { click: () => toggleStage(openAt) } }, ic('x', 13));
    const mine = openAt === D.stages.length - 1 && !f.steps.length;
    const body = mine
      ? h('div', { class: 'rk-sd-step' }, h('div', { class: 'rk-sd-head' }, h('span', { class: 'rk-sd-is', text: 'Approval' }), h('span', { class: 'rk-sd-who' }, whoMark('person'), 'you'), h('span', { class: 'rk-sd-says t-you', text: s.says })),
        h('dl', { class: 'rk-kv rk-sd-kv' }, D.who.map((t) => [h('dt', { text: 'Why you' }), h('dd', { title: t.long, text: t.say })]), [h('dt', { text: 'Then' }), h('dd', { title: D.saysLong, text: D.says })]))
      : f.steps.map((st) => stepBlock(st, f.steps.length > 1));
    return h('section', { class: 'rk-sd', id: 'rk-stepd', 'data-fk': 'step-details', 'aria-label': s.word, on: { keydown: (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); toggleStage(openAt); } } } },
      // the stage's line (state, who, time) where it has several steps: one step's own head says it
      h('header', { class: 'rk-sd-top' }, h('h3', { text: s.word }), h('span', { class: 'rk-sd-tip', text: f.steps.length > 1 ? f.tip.split(' · ').slice(1).join(' · ') : '' }), close),
      body);
  }

  // A measurement with no verdict gets no tick. Use exactly the same rows here and under its stage.
  function checkList(rows) {
    return h('ul', { class: 'rk-checks rk-sd-checks' }, rows.map((c) => h('li', { class: c.pass === null ? 'is' : c.pass ? 'ok' : 'no' },
      h('span', { class: 'rk-tk', 'aria-label': c.pass === null ? 'measured' : c.pass ? 'passed' : 'failed' }, c.pass === null ? null : ic(c.pass ? 'check' : 'x', 11)),
      h('span', null, c.name + ' ', h('b', { class: 'rk-val', text: c.value })))));
  }
  const expanded = new Set();
  function checkItem(c) {
    const rows = D.model && D.details.flatMap((d) => d.steps).find((step) => step.id === c.step)?.checks;
    const mark = h('span', { class: 'rk-tk', 'aria-label': c.pass ? 'passed' : 'failed' }, ic(c.pass ? 'check' : 'x', 11));
    const label = h('span', null, h('b', { text: c.title }), ' ', h('span', { class: 'rk-val', text: c.words }));
    if (!rows?.length) return h('li', { class: c.pass ? 'ok' : 'no', title: c.long, tabindex: '0' }, mark, label);
    const names = rows.filter((r) => r.pass !== null).map((r) => r.name);
    const scope = names.length ? names.join(' · ') : 'View measurements';
    const details = h('details', { class: 'rk-measures', open: expanded.has(c.step), on: { toggle: () => {
      if (details.open) expanded.add(c.step);
      else expanded.delete(c.step);
    } } }, h('summary', { title: c.long }, label, h('span', { text: scope })), checkList(rows));
    return h('li', { class: c.pass ? 'ok' : 'no' }, mark, details);
  }
  function record() {
    const checks = D.checks.length
      ? h('ul', { class: 'rk-checks' }, D.checks.map(checkItem))
      : h('p', { class: 'muted', text: 'No checks' });
    return h('div', { class: 'rk-rec' },
      h('section', null, h('h3', { text: 'Checks' }), checks),
      h('section', null, h('h3', { text: 'Made' }), h('dl', { class: 'rk-kv' }, D.made.map(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })]))),
      h('section', null, h('h3', { text: D.state === 'wait' ? 'Why you' : 'Your answer' }), h('ul', { class: 'rk-checks' }, D.who.map((t) => h('li', { class: t.fail ? 'no' : 'ok', title: t.long, tabindex: '0' }, h('span', { class: 'rk-tk', 'aria-hidden': 'true' }, ic(t.fail ? 'x' : D.state === 'wait' ? 'flag' : 'check', 11)), t.say))), D.why ? h('p', { class: 'muted', text: `“${D.why}”` }) : null));
  }

  const previewing = () => ['peek', 'now'].includes(art?.stage.state().view);
  function syncVerdict() {
    const preview = previewing();
    const subject = col.querySelector('.rk-subject');
    if (subject) subject.textContent = preview ? (art.stage.state().view === 'now' ? 'In game now' : 'Earlier step') : named();
    const meas = col.querySelector('.rk-meas');
    if (meas) meas.hidden = preview;
    const reminder = col.querySelector('.rk-return');
    if (reminder) reminder.hidden = !preview;
    for (const control of col.querySelectorAll('.rk-verdict button, .rk-verdict input')) control.disabled = preview || sending || X.frozen();
  }
  function verdictBar() {
    if (D.state !== 'wait') return null;
    const off = sending || X.frozen();
    const approve = h('button', { class: 'btn btn-primary btn-lg', type: 'button', 'data-fk': 'approve', on: { click: () => send('approve') } }, ic('check', 15), D.model ? offer().approve : D.approve);
    const open = h('button', { class: 'btn btn-lg', type: 'button', 'data-fk': 'aside-open', 'aria-expanded': String(aside), on: { click: () => { aside = !aside; render(); if (aside) reason.focus(); else col.querySelector('[data-fk=aside-open]')?.focus(); } } }, 'Set aside…');
    approve.disabled = off;
    open.disabled = off;
    reason.disabled = off;
    const go = h('button', { class: 'btn', type: 'button', 'data-fk': 'aside-send', on: { click: () => send('set-aside') } }, 'Set aside');
    go.disabled = off;
    return h('div', { class: 'rk-verdict' },
      h('p', { class: 'rk-return', role: 'status', hidden: true, text: 'Return to the result to approve or set it aside.' }),
      D.failed ? h('p', { class: 'rk-only', role: 'note', tabindex: '0', title: 'A check failed: only you can approve it, and approving says you looked and it is right for the game as it is' }, ic('alert', 16), h('b', { text: 'Only you can approve' }), h('span', { class: 'rk-dot', 'aria-hidden': 'true' }), h('span', { class: 'rk-fail', text: D.failed.long || D.failed.say })) : null,
      h('div', { class: 'rk-row' }, approve, open, h('span', { class: 'rk-says' }, ic('pin', 13), D.saysLong)),
      aside ? h('div', { class: 'rk-aside' }, h('label', { for: 'rk-aside', title: 'Your agent reads it when it makes this again', text: 'Why?' }), reason, go) : null);
  }

  function render(focusDone = false) {
    stopClip();
    const focused = document.activeElement === reason;
    // a trial run a bake-off's pick decides: no picture, no recipe; the pick's link (the sentence is its title)
    if (D.state === 'blind') {
      fill(col, h('div', { class: 'rk-eyebrow' }, h('span', { class: 'pill', text: D.eyebrow })), h('h1', { text: D.title, title: D.lede }),
        h('div', { class: 'rk-done' }, h('div', { class: 'rk-row' },
          h('a', { class: 'btn btn-primary', href: D.pick || '#/', 'data-fk': 'blind-pick', title: D.lede, 'aria-label': D.lede }, 'Pick', ic('right', 14)),
          // Home as a plain link beside the one primary button
          h('a', { class: 'btn btn-ghost', href: '#/', 'data-fk': 'back-home', 'aria-label': 'Back to Home', on: { click: (ev) => { if (homeBtn) { ev.preventDefault(); homeBtn.click(); } } } }, 'Home'))));
      return;
    }
    if (D.state === 'ended') {
      fill(col, h('div', { class: 'rk-eyebrow' }, h('span', { class: 'pill', text: 'No longer waiting' })), h('h1', { text: D.title }), h('p', { class: 'rk-lede', text: D.lede }), h('div', { class: 'rk-done' }, back()));
      return;
    }
    const waiting = D.state === 'wait';
    const done = D.done ? h('div', { class: `notice ${D.verdict === 'approved' ? 'ok' : 'info'} has-ic rk-done`, role: 'status', tabindex: '-1', 'data-fk': 'result-recorded' }, ic(D.verdict === 'approved' ? 'check-circle' : 'info', 18), h('p', { text: D.done }), h('div', { class: 'rk-row' }, back())) : null;
    fill(col,
      h('div', { class: 'rk-eyebrow' }, waiting ? h('span', { class: 'rk-flag', title: 'Waiting for your approval' }, ic('flag', 11), 'Your approval') : null, h('span', { class: 'eyebrow', text: D.eyebrow })),
      h('h1', { text: D.title, title: D.lede }),
      strip(),
      stageDetails(),
      done,
      D.ignored ? h('div', { class: 'notice warn has-ic', role: 'status', 'data-fk': 'result-ignored' }, ic('alert', 18), h('p', { text: D.ignored })) : null,
      error ? h('div', { class: 'notice err has-ic', role: 'alert' }, ic('alert-circle', 18), h('p', { text: error })) : null,
      h('div', { class: 'rk-appr' }, look(),
        h('div', { class: 'rk-decision' }, verdictBar(), record())));
    syncVerdict();
    if (focused && aside) reason.focus({ preventScroll: true });
    layout();
    if (focusDone && done) done.focus();
  }

  async function send(action) {
    if (sending || D.state !== 'wait' || X.frozen() || previewing()) return;
    const why = action === 'set-aside' ? reason.value.trim() : '';
    if (action === 'set-aside' && !why) {
      aside = true;
      error = 'Say why you set it aside, so the next try can be better.';
      render();
      reason.focus();
      return;
    }
    sending = true;
    error = '';
    render();
    const stamp = D.review;
    const r = await X.post({ action, stamp, ...(action === 'set-aside' ? { why } : {}), ...(action === 'approve' && D.together ? { all: D.together.stamp } : action === 'approve' && D.replaces ? { replaces: D.replaces } : {}) });
    sending = false;
    if (X.S.over) return;
    if (stamp !== D.review || D.state !== 'wait') { render(true); return; }
    const json = r.ok && r.json && typeof r.json === 'object' ? r.json : null;
    const next = json && json.review && typeof json.review === 'object' ? json.review : null;
    if (!r.ok) {
      error = r.error || 'Home could not record your answer.';
      X.say(`Not recorded. ${error}`);
    } else if (next) {
      X.S.data = { ...next, kind: X.S.data.kind, id: X.id, version: '' };
      D = X.S.data;
      aside = false;
      X.say(action === 'approve' ? (D.homeGoes ? 'Approved. It is going into the game.' : 'Your approval is recorded. Your agent moves it into the game.') : 'Recorded: you set it aside.');
    }
    render(Boolean(next));
    X.draw();
  }

  // The inline picker moves the toolbar below the art. Keep its swatches and fields together.
  function revealFocus() {
    const field = document.activeElement;
    if (!field || !stage.contains(field)) return;
    const group = field.closest('.cp')?.closest('.av-grounds');
    if (!group && !field.matches('input, textarea, select')) return;
    const target = group && group.clientHeight < stage.clientHeight ? group : field;
    const box = target.getBoundingClientRect();
    const bounds = stage.getBoundingClientRect();
    const top = Math.max(bounds.top, X.el.line.getBoundingClientRect().bottom, 0);
    if (box.height && (box.bottom > Math.min(innerHeight, bounds.bottom) || box.top < top)) {
      target.scrollIntoView({ block: 'center', inline: 'nearest' });
    }
  }
  stage.addEventListener('focusin', revealFocus);
  const ro = new ResizeObserver(() => {
    layout();
    revealFocus();
  });
  ro.observe(stage);
  const leave = new MutationObserver(() => {
    if (shell.isConnected) return;
    leave.disconnect();
    ro.disconnect();
    stopClip();
    if (live) live.view.stop();
    if (heard) heard.view.stop();
    if (art) art.stage.stop();
  });
  if (shell.parentNode) leave.observe(shell.parentNode, { childList: true });
  render();

  return {
    mark: () => null,
    first: () => null,
    pills: () => [],
    main: () => null,
    act() {},
    panel: () => null,
    // Space plays or pauses what the page plays, as its Play says
    key(k) {
      const plays = live || heard;
      if (k !== ' ' || !(clip || plays)) return false;
      if (!clip) return plays.view.key(' ');
      clip.box.querySelector('[data-fk="clip-play"]').click();
      return true;
    },
    keys: [],
    apply(prev, next) {
      if (D.review !== next.review) {
        aside = false;
        reason.value = '';
        error = '';
        openAt = null;
        if (art) art.stage.stop();
        art = null;
      }
      D = next;
      render();
    },
    hooks: () => ({
      state: () => D.state,
      approve: () => send('approve'),
      setAside: (why) => {
        reason.value = String(why || '');
        return send('set-aside');
      },
      sending: () => sending,
      clipEnded: () => (clip ? clip.state().ended : null),
      clipFrame: () => (clip ? clip.state().frame : null),
      art: () => (art ? art.stage.state() : null),
    }),
  };
};
