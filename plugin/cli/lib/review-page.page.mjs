// Browser code for review-page.mts. The page ships reviews.toString(), typed by review-page.page.d.mts.

/** @import { KitHelpRow } from './review-kit.page.mjs' */

/* eslint-disable no-inner-declarations */
/** Open a review in env.root using the supplied kits and kinds. An unknown address returns to Home. */
export const reviews = function reviews(K, P, env) {
  'use strict';
  const { h, ic, fill, clamp, plural, store } = K;
  const MAC = /mac|iphone|ipad/i.test((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '');
  const MOD = MAC ? '⌘' : 'Ctrl';
  const NOTE_KEY = MAC ? 'fn F2' : 'F2';
  /** An item's kind as its caption says it ("Image 5", "Sound 9") and as its tile's tag does. */
  const CAPTION = { image: 'Image', animation: 'Animation', model: 'Model', audio: 'Sound', video: 'Video', font: 'Font', text: 'Text', palette: 'Palette' };
  const TILE = { animation: 'motion', model: '3D', audio: 'sound', video: 'video', font: 'font', text: 'text', palette: 'palette' };
  const POLL_MS = 2500;
  let M = null;
  let now = null;

  /** One open review: its state, its elements and what its kind adds. */
  function session(id) {
    const S = { id, data: null, notes: [], cur: 0, mode: 'one', partner: null, flipB: false, saving: 0, sending: false, unsent: null, fresh: new Set(), otherOpen: false, over: false, gone: false };
    const root = env.root;
    let N = null;
    let capture = 0;
    let media = null;
    let kind = null;
    let view = null;
    let timer = 0;
    let lens = null;
    let pointer = null;

    const images = () => (S.data ? S.data.images : []);
    const imageAt = (n) => images().find((im) => im.n === n) || null;
    const curImage = () => imageAt(S.cur);
    const kindOf = (im) => (im && im.kind) || 'image';
    const imageUrl = (n) => `f/${S.data.base.item + n - 1}`;
    const frameUrl = (im, k) => `f/${im.anim.base + k}`;
    const caption = (im) => `${CAPTION[kindOf(im)] || 'Item'} ${im.n}`;
    const imageName = (im) => im.title || im.state || caption(im);
    const itemOfNote = (note) => note?.subject?.file ? images().find((im) => im.file === note.subject.file) || null : null;
    const notesOn = (n) => S.notes.filter((x) => (itemOfNote(x) || {}).n === n);
    const locked = () => Boolean(S.data && S.data.locked);
    /** Can nothing be marked, noted or sent any more (the round is locked, it was sent from here, or Home is off)? */
    const frozen = () => Boolean(locked() || S.over || env.off() || (S.sending && S.data?.kind === 'round'));
    /** What an item says beyond its name: frames and fps, its length, lines, colours. */
    function itemFacts(im) {
      const a = im.anim;
      const k = kindOf(im);
      if (k === 'animation' && a) return `${a.frames} ${plural(a.frames, 'frame')} · ${Math.round(a.fps)} fps${a.clips && a.clips.length ? ` · ${a.clips.length} ${plural(a.clips.length, 'clip')}` : ''}`;
      if ((k === 'audio' || k === 'video') && im.duration) return K.clock(im.duration);
      if (k === 'text' && im.lines) return `${im.lines} ${plural(im.lines, 'line')}`;
      if (k === 'palette' && im.palette) return `${im.palette.length} ${plural(im.palette.length, 'colour')}`;
      return '';
    }
    /** Where a note sits in its item, in a few words: "frame 7/12", "0:03.2", "0:01.0–0:01.8", "yaw 30° pitch 15°", "lines 12–14". */
    function anchorText(at, im) {
      if (!at) return '';
      if (at.frame) {
        const clip = at.clip && im && im.anim && im.anim.clips ? im.anim.clips.find((c) => c.name === at.clip) : null;
        const total = clip ? clip.frames.length : im && im.anim ? im.anim.frames : 0;
        return `frame ${at.frame}${total ? `/${total}` : ''}${at.clip ? ` of ${at.clip}` : ''}`;
      }
      if (typeof at.time === 'number' && !at.view) return K.clock(at.time);
      if (typeof at.t0 === 'number') return at.t1 - at.t0 >= 0.05 ? `${K.clock(at.t0)}–${K.clock(at.t1)}` : K.clock(at.t0);
      if (at.view) return `yaw ${Math.round(at.view.yaw)}° pitch ${Math.round(at.view.pitch)}°${at.clip ? ` · ${at.clip}` : ''}`;
      if (at.lines) return at.lines[0] === at.lines[1] ? `line ${at.lines[0]}` : `lines ${at.lines[0]}–${at.lines[1]}`;
      return '';
    }
    // ------------------------------------------------------------------------------------------ the elements
    const el = {
      shell: h('div', { class: 'app shell review', 'data-review': id }),
      where: h('span', { class: 'rv-where' }),
      pills: h('div', { class: 'rv-pills' }),
      main: h('button', { class: 'btn', type: 'button', 'data-fk': 'send-round', hidden: true }),
      unsent: h('div', { class: 'rv-unsent', role: 'alert', hidden: true }),
      strip: h('nav', { class: 'rstrip shell-strip', 'aria-label': 'Items' }),
      seg: h('div', { class: 'seg', role: 'group', 'aria-label': 'View' }),
      withBox: h('label', { class: 'rv-with', hidden: true }),
      withSel: h('select', { class: 'rv-sel', 'aria-label': 'Compare with' }),
      line: h('div', { class: 'rv-line', hidden: true }),
      img: h('img', { class: 'rv-img loading', alt: '', draggable: 'false', hidden: true }),
      cmp: h('div', { class: 'rv-cmp', hidden: true }),
      view: h('div', { class: 'rv-view', hidden: true }),
      wait: h('div', { class: 'rv-wait' }, h('p', { class: 'rv-count-line', text: 'Opening the review…' })),
      ctl: h('div', { class: 'rv-ctl', hidden: true }),
      toasts: h('div', { class: 'toasts' }),
      titles: h('div', { class: 'rv-titles' }),
      kind: h('div', { class: 'rv-kind' }),
      act: null,
      panel: h('div', { class: 'rv-panel-scroll' }),
      note: h('button', { class: 'btn btn-lg', type: 'button', 'data-fk': 'note', 'aria-label': 'Note' }, ic('pen', 16), h('span', { class: 'lbl', text: 'Note' }), K.kbd(NOTE_KEY)),
      help: h('dialog', { class: 'sheet sheet-sm', 'aria-labelledby': 'rv-help-title' }),
      say: h('div', { class: 'sr', role: 'status', 'aria-live': 'polite' }),
    };
    const toast = K.toaster(el.toasts);
    const say = K.announcer(el.say);
    el.pic = h('div', { class: 'rv-pic', tabindex: '-1', 'aria-label': 'The item' }, el.img, el.cmp, el.view, el.wait);
    const stage = h('main', { class: 'rv-main shell-stage' }, el.line, el.pic, el.ctl, el.toasts);
    el.act = h('div', { class: 'rv-act shell-act' }, el.titles, el.kind);
    const fold = h('button', { class: 'insp-toggle', type: 'button', 'aria-expanded': 'true' }, ic('chat', 15), h('span', { text: 'Notes' }), ic('chev', 14, 'chev'));
    const foot = h('div', { class: 'rv-panel-foot' }, el.note);
    const panel = h('aside', { class: 'insp shell-panel rv-panel' + (K.isNarrow() ? ' min' : ''), 'aria-label': 'Notes' }, fold, el.panel, foot);
    fold.setAttribute('aria-expanded', String(!panel.classList.contains('min')));
    fold.addEventListener('click', () => fold.setAttribute('aria-expanded', String(!panel.classList.toggle('min'))));
    // a narrow window opens with the panel folded, so the item has the room; a wide one shows it whole
    const onNarrow = () => {
      panel.classList.toggle('min', K.isNarrow());
      fold.setAttribute('aria-expanded', String(!K.isNarrow()));
    };
    K.narrowQuery().addEventListener('change', onNarrow);
    // back to where the review was opened from: the Workshop when it was opened there, else Home
    const backTo = env.backLabel ? env.backLabel() : 'Home';
    const homeBtn = h('button', { class: 'btn btn-ghost btn-sm rv-home', type: 'button', 'data-fk': 'home', 'aria-label': 'Back to ' + backTo, on: { click: () => env.home() } }, ic('left', 14), h('span', { class: 'lbl', text: backTo }));
    const helpBtn = K.iconBtn('kbd', 'Keyboard shortcuts', () => el.help.showModal(), 'rv-help');
    const top = h('header', { class: 'shell-top rv-top' },
      h('div', { class: 'shell-id' }, env.mark(), h('h1', { class: 'shell-title', text: env.title() }), homeBtn, el.where),
      el.pills,
      h('div', { class: 'top-actions' }, helpBtn, el.main, el.unsent));
    const VIEW_MODES = [['one', 'single', 'One'], ['side', 'side', 'Side by side'], ['flip', 'flip', 'Flip']];
    fill(el.seg, VIEW_MODES.map(([m, icon, label]) => h('button', { class: 'seg-btn', type: 'button', 'data-mode': m, 'aria-label': label, title: label, 'aria-pressed': 'false', on: { click: () => setMode(m) } }, ic(icon, 15), h('span', { text: label }))));
    fill(el.withBox, h('span', { text: 'with' }), el.withSel);
    el.withSel.addEventListener('change', () => {
      S.partner = el.withSel.value;
      S.flipB = false;
      draw();
    });
    const tools = h('div', { class: 'shell-tools rv-tools' }, el.seg, el.withBox, h('span', { class: 'grow' }), h('span', { class: 'hint', 'aria-hidden': 'true' }, 'Hold ', K.kbd('Z'), ': magnify'));
    fill(el.shell, top, el.strip, tools, stage, el.act, panel, el.help, el.say);
    // ------------------------------------------------------------------------------------------ sends
    /** A send of the page for this review: the form token, the review and its kind, then `fields`. */
    async function post(fields) {
      const body = fields instanceof URLSearchParams ? fields : new URLSearchParams(fields);
      body.set('token', env.token);
      body.set('review', id);
      body.set('review-kind', S.data ? S.data.kind : '');
      if (S.data?.kind === 'round' && S.data.session) body.set('session', S.data.session);
      try {
        const res = await fetch(window.location.pathname, { method: 'POST', body, credentials: 'same-origin', headers: { accept: 'application/json' } });
        if ((res.headers.get('content-type') || '').includes('application/json')) {
          const json = await res.json();
          if (res.ok && json && json.ok) return { ok: true, json };
          return { ok: false, uncertain: json?.ok !== false, conflict: json?.conflict === true, error: (json && json.error) || `Home answered ${res.status}.` };
        }
        if (res.status === 410 || res.status === 403 || res.status === 404) return { ok: false, error: 'Home has stopped or has a newer link. Request a new Home link in Agent Chat.' };
        if (res.status === 409) return { ok: false, error: 'Your last send is still being saved. Wait a moment, then try again.' };
        if (res.status === 413) return { ok: false, error: 'That note is too large to save.' };
        return { ok: false, uncertain: true, error: `Home could not save it (HTTP ${res.status}). Try again.` };
      } catch {
        if (S.data?.kind === 'round' && (body.get('action') === 'note' || body.get('action') === 'update')) {
          return { ok: false, uncertain: true, error: 'Couldn’t confirm the save. Check your notes before retrying.' };
        }
        return { ok: false, error: 'Couldn’t reach Studio. Check the connection and retry.' };
      }
    }
    // A note deletion closes its sheet before the reply. It must finish before the owner can send the round,
    // just like a mark. A poll begun before or during a save cannot replace its result or advance our version.
    let editRevision = 0;
    async function save(fields) {
      if (S.data.kind !== 'round') {
        const result = await post(fields);
        if (!result.ok && !S.over) await poll(true);
        return result;
      }
      S.saving++;
      if (!S.over) drawTop();
      try {
        const result = await post(fields);
        // A lost reply can leave the server back at our last poll's version (e.g. a note added and removed).
        // Request a complete snapshot next time, even if the version hash has not changed.
        if (!result.ok) S.data.version = '';
        return result;
      } finally {
        editRevision++;
        S.saving--;
        if (!S.over) drawTop();
      }
    }
    /** Each kind supplies the fields and success notice. An empty failure message lets it announce its own retry. */
    async function send(fields, sent, unsentSay = 'Not sent. Your marks are still here.', receipt = null) {
      if (S.sending || frozen()) return false;
      S.sending = true;
      S.unsent = null;
      draw();
      const r = await post(fields);
      // A dropped response is ambiguous. Reconcile the exact request before offering a retry.
      if (!r.ok && receipt && !S.over) await poll(true);
      const confirmed = !r.ok && receipt ? receipt() : null;
      S.sending = false;
      if (S.over) return false;
      if (!r.ok && !confirmed) {
        S.unsent = { why: r.error };
        draw();
        if (unsentSay) say(unsentSay);
        return false;
      }
      S.over = true;
      env.home(sent(confirmed || r.json));
      return true;
    }
    // ------------------------------------------------------------------------------------------ the stage
    const isPicture = (im) => kindOf(im) === 'image';
    /** What the item shown can be compared with: the look the owner picked, and every other picture. */
    function partners() {
      const im = curImage();
      const list = [];
      if (S.data && S.data.target) list.push({ id: 'target', label: 'The look you picked', src: `f/0?v=${encodeURIComponent(S.data.target)}` });
      for (const o of images()) if (isPicture(o) && (!im || o.n !== im.n)) list.push({ id: String(o.n), label: `${caption(o)} · ${imageName(o)}`, src: imageUrl(o.n), n: o.n });
      return list;
    }
    const partner = () => {
      const list = partners();
      return list.find((p) => p.id === S.partner) || list[0] || null;
    };
    function setMode(m) {
      if (S.mode === m) return;
      S.mode = m;
      S.flipB = false;
      store.set('pixelriver-review:view', m);
      draw();
      focusStage();
    }
    function focusStage() {
      if (el.pic.isConnected) el.pic.focus({ preventScroll: true });
    }
    function stopView() {
      if (view) {
        try {
          view.stop();
        } catch {
          // a view that failed to start has little to stop
        }
        view = null;
      }
      fill(el.view);
      el.view.hidden = true;
      fill(el.ctl);
      el.ctl.hidden = true;
    }
    /** The newest item's number: a place kept before a newer round came leads to that round. */
    const lastItem = () => Math.max(0, ...images().map((im) => im.n));
    /** Put item n on the stage (false when there is no such item); `at`: show that place in it (a note's frame, time…). */
    function show(n, at = null) {
      const im = imageAt(Number(n));
      if (!im) return false;
      if (S.cur !== im.n) capture++;
      S.cur = im.n;
      S.flipB = false;
      store.set('pixelriver-review:item', { id, n: im.n, last: lastItem() });
      draw();
      paintStrip(true);
      if (at && view && view.n === im.n && view.goTo) view.goTo(at);
      return true;
    }
    function step(d) {
      const list = images();
      const i = list.findIndex((im) => im.n === S.cur);
      const next = list[clamp(i + d, 0, list.length - 1)];
      if (next && next.n !== S.cur) show(next.n);
    }
    /** A picture fitted in a box of W by H; small next to it (2x or more), it is drawn crisp at a whole-number scale. */
    function fit(img, im, box) {
      const nw = img.naturalWidth || (im && im.w) || 0;
      const nh = img.naturalHeight || (im && im.h) || 0;
      if (!nw || !nh) return;
      const pad = box.w < 600 ? 10 : 24;
      let s = Math.min((box.w - pad * 2) / nw, (box.h - pad * 2) / nh);
      if (!(s > 0)) return;
      const vector = /\.svg$/i.test((im && im.file) || '');
      const px = s > 1.2 && !vector;
      if (s >= 2 && !vector) s = Math.floor(s);
      const w = Math.max(1, Math.round(nw * s));
      const hh = Math.max(1, Math.round(nh * s));
      const target = img.parentElement && img.parentElement.classList.contains('rv-pane') ? img.parentElement : img;
      target.style.width = `${w}px`;
      target.style.height = `${hh}px`;
      target.style.left = `${Math.round(box.x + (box.w - w) / 2)}px`;
      target.style.top = `${Math.round(box.y + (box.h - hh) / 2)}px`;
      img.classList.toggle('px', px);
    }
    function layout() {
      if (view && view.layout) view.layout();
      if (!el.pic.isConnected) return;
      const W = el.pic.clientWidth;
      const H = el.pic.clientHeight;
      if (!el.img.hidden) fit(el.img, curImage(), { x: 0, y: 0, w: W, h: H });
      if (!el.cmp.hidden) {
        const panes = [...el.cmp.querySelectorAll('.rv-pane')];
        if (panes.length < 2) fit(panes[0].querySelector('img'), panes[0].item || null, { x: 0, y: 0, w: W, h: H });
        else {
          // two pictures: beside each other on a wide stage, one over the other on a tall one (a phone)
          const row = W >= H;
          panes.forEach((p, i) => fit(p.querySelector('img'), p.item || null, row ? { x: (i * W) / 2, y: 0, w: W / 2, h: H } : { x: 0, y: (i * H) / 2, w: W, h: H / 2 }));
        }
      }
    }
    function flipView() {
      S.flipB = !S.flipB;
      draw();
      focusStage();
      say(S.flipB ? `Reference: ${partner().label}` : caption(curImage()));
    }
    /** A pane of a comparison: a picture with its tag. */
    function pane(src, label, item, flip) {
      const img = h('img', { src, alt: label, draggable: 'false', decoding: 'async' });
      img.addEventListener('load', layout);
      const p = h('div', { class: 'rv-pane' + (flip ? ' is-flip' : '') }, img, h('span', { class: 'tag', text: label }));
      if (flip && S.flipB && S.data?.kind === 'round') {
        p.classList.add('rv-reference');
        img.alt = `Reference · ${label}`;
      }
      p.item = item;
      if (flip) p.addEventListener('click', flipView);
      return p;
    }
    let stageKey = '';
    function drawStage() {
      const im = curImage();
      const picture = Boolean(im) && isPicture(im);
      const other = picture ? partner() : null;
      const mode = picture && other ? S.mode : 'one';
      if (mode !== 'flip') S.flipB = false;
      for (const b of el.seg.querySelectorAll('[data-mode]')) {
        b.setAttribute('aria-pressed', String(b.getAttribute('data-mode') === mode));
        b.disabled = b.getAttribute('data-mode') !== 'one' && !(picture && other);
      }
      el.seg.hidden = !other;
      // nothing to compare with: the tools row has nothing to hold
      el.shell.classList.toggle('no-tools', el.seg.hidden);
      el.withBox.hidden = mode === 'one';
      if (mode !== 'one') {
        const list = partners();
        const key = JSON.stringify(list.map((p) => [p.id, p.label]));
        if (el.withSel.getAttribute('data-key') !== key) {
          el.withSel.setAttribute('data-key', key);
          fill(el.withSel, list.map((p) => h('option', { value: p.id, text: p.label })));
        }
        el.withSel.value = other.id;
      }
      const key = JSON.stringify([im && im.n, im && im.file, mode, other && other.id, S.flipB, S.data && S.data.making]);
      if (key !== stageKey) {
        stageKey = key;
        fill(el.wait);
        if (!im) {
          stopView();
          el.img.hidden = el.cmp.hidden = true;
          const making = S.data && S.data.making;
          fill(el.wait, making
            ? [h('p', { text: 'Waiting for your agent to open the round.' }), making.have ? h('p', { class: 'rv-count-line', text: `${making.have}${making.of ? ` of ${making.of}` : ''} generated · none ready to review` }) : null]
            : S.data ? h('p', { text: 'Nothing to mark here yet.' }) : null);
        } else if (!picture) {
          el.img.hidden = el.cmp.hidden = true;
          if (!view || view.n !== im.n) {
            stopView();
            const make = media.VIEWS[kindOf(im)];
            view = make ? make(im) : null;
            if (view) {
              fill(el.view, view.el);
              el.view.hidden = false;
              fill(el.ctl, view.ctl || null);
              el.ctl.hidden = !view.ctl;
            }
          }
        } else if (mode === 'one') {
          stopView();
          el.cmp.hidden = true;
          fill(el.cmp);
          const src = imageUrl(im.n);
          if (el.img.getAttribute('src') !== src) {
            el.img.classList.add('loading');
            el.img.src = src;
          }
          el.img.hidden = false;
          el.img.alt = `${caption(im)}: ${imageName(im)}`;
        } else {
          stopView();
          el.img.hidden = true;
          const mine = pane(imageUrl(im.n), caption(im), im, mode === 'flip');
          const theirs = pane(other.src, other.n ? caption(imageAt(other.n)) : other.label, other.n ? imageAt(other.n) : null, mode === 'flip');
          fill(el.cmp, mode === 'side' ? [mine, theirs] : [S.flipB ? theirs : mine]);
          el.cmp.hidden = false;
        }
      }
      layout();
    }
    el.img.addEventListener('load', () => {
      el.img.classList.remove('loading');
      layout();
    });
    el.img.addEventListener('error', () => {
      el.img.hidden = true;
      fill(el.wait, h('div', { class: 'callout c-warn' }, ic('alert', 16), h('div', null, 'This item could not be shown in the browser.')));
    });

    // the lens: hold Z over a picture; side by side, both pictures show the same spot
    el.pic.addEventListener('pointermove', (ev) => {
      pointer = { x: ev.clientX, y: ev.clientY };
      if (lens && lens.isOpen()) lens.move(ev.clientX, ev.clientY);
    });
    el.pic.addEventListener('pointerleave', () => { pointer = null; });
    function lensPics() {
      const im = curImage();
      const mk = (img, label) => (img && img.naturalWidth ? { box: img, w: img.naturalWidth, h: img.naturalHeight, src: img.currentSrc || img.src, label } : null);
      if (!el.img.hidden) return [mk(el.img, im ? caption(im) : '')];
      if (el.cmp.hidden) return [];
      const panes = [...el.cmp.querySelectorAll('.rv-pane')].map((p) => mk(p.querySelector('img'), p.querySelector('.tag').textContent));
      if (!pointer || panes.length < 2) return panes;
      // the picture under the pointer leads
      const under = panes.findIndex((p) => {
        const r = p && p.box.getBoundingClientRect();
        return r && pointer.x >= r.left && pointer.x <= r.right && pointer.y >= r.top && pointer.y <= r.bottom;
      });
      return under > 0 ? [panes[under], ...panes.filter((_, i) => i !== under)] : panes;
    }
    function openLens() {
      if (!lens) lens = K.lens(el.pic, 'pixelriver-review');
      if (lens.isOpen()) return true;
      const pics = lensPics().filter(Boolean);
      if (!pics.length) return false;
      const r = pics[0].box.getBoundingClientRect();
      const at = pointer && pointer.x >= r.left && pointer.x <= r.right && pointer.y >= r.top && pointer.y <= r.bottom ? pointer : { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      return lens.open(pics, at.x, at.y, false);
    }
    el.pic.addEventListener('wheel', (ev) => { if (lens && lens.isOpen()) lens.wheel(ev); }, { passive: false });

    /** A swipe left or right on the stage (touch) moves to the next or previous item; views with their own drag opt out. */
    let swipe = null;
    el.pic.addEventListener('pointerdown', (ev) => {
      swipe = null;
      if (ev.pointerType !== 'touch' || (N && N.snap.open) || (view && view.swipe === false)) return;
      if (ev.target && ev.target.closest && ev.target.closest('[data-noswipe]')) return;
      swipe = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, t: performance.now() };
    });
    el.pic.addEventListener('pointerup', (ev) => {
      const s = swipe;
      swipe = null;
      if (!s || ev.pointerId !== s.id) return;
      const dx = ev.clientX - s.x;
      const dy = ev.clientY - s.y;
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5 && performance.now() - s.t < 900) step(dx < 0 ? 1 : -1);
    });
    el.pic.addEventListener('pointercancel', () => { swipe = null; });
    // ------------------------------------------------------------------------------------------ the strip
    let stripKey = '';
    let paintKey = '';
    function drawStrip() {
      const list = images();
      const key = JSON.stringify(list.map((im) => [im.n, im.round, im.file]));
      if (key !== stripKey) {
        stripKey = key;
        paintKey = '';
        const rounds = [...new Set(list.map((im) => im.round))];
        fill(el.strip, rounds.map((r) => {
          const ims = list.filter((im) => im.round === r);
          return h('section', { class: 'rgroup', 'aria-label': `Round ${r}` },
            h('div', { class: 'rround' }, h('b', { text: `Round ${r}` }), h('span', { text: `${ims.length} ${plural(ims.length, 'item')}` })),
            h('div', { class: 'rthumbs' }, ims.map((im) => {
              const b = h('button', { class: 'rthumb', type: 'button', 'data-n': String(im.n), 'data-kind': kindOf(im), title: `${caption(im)}: ${imageName(im)}`, on: { click: () => show(im.n) } },
                media.thumbEl(im),
                TILE[kindOf(im)] ? h('span', { class: 'rkind', 'aria-hidden': 'true', text: TILE[kindOf(im)] }) : null,
                h('span', { class: 'rnum', 'aria-hidden': 'true', text: String(im.n) }), h('span', { class: 'rmark', hidden: true, 'aria-hidden': 'true' }), h('span', { class: 'rnotes', hidden: true, 'aria-hidden': 'true' }));
              // the tile is the picture's own shape (between 4:5 and 21:9), so no mat shows around it
              if (isPicture(im) && im.w && im.h) b.style.aspectRatio = String(clamp(im.w / im.h, 0.8, 21 / 9));
              return b;
            })));
        }));
      }
      el.shell.classList.toggle('no-strip', list.length < 2);
      paintStrip(true);
    }
    function paintStrip(scroll) {
      const key = JSON.stringify([S.cur, images().map((im) => [im.n, kind.mark(im.n), notesOn(im.n).length])]);
      if (key !== paintKey) {
        paintKey = key;
        for (const b of el.strip.querySelectorAll('.rthumb')) {
          const n = Number(b.getAttribute('data-n'));
          const im = imageAt(n);
          const mark = kind.mark(n);
          const nn = notesOn(n).length;
          b.setAttribute('aria-current', String(n === S.cur));
          b.setAttribute('aria-label', `${im ? `${caption(im)}: ${imageName(im)}` : n}${mark === 'check' ? ', almost perfect' : mark === 'x' ? ', not this' : ''}${nn ? `, ${nn} ${plural(nn, 'note')}` : ''}`);
          const m = b.querySelector('.rmark');
          m.hidden = !mark;
          m.className = `rmark ${mark || ''}`.trim();
          fill(m, mark ? ic(mark === 'check' ? 'check' : 'x', 12) : null);
          const c = b.querySelector('.rnotes');
          c.hidden = !nn;
          fill(c, nn ? [ic('chat', 11), String(nn)] : null);
        }
      }
      if (scroll) reveal(el.strip.querySelector('.rthumb[aria-current="true"]'));
    }
    /** Scroll the strip (only the strip: never the window) to show a thumbnail. */
    function reveal(b) {
      if (!b) return;
      const r = b.getBoundingClientRect();
      const s = el.strip.getBoundingClientRect();
      const css = getComputedStyle(el.strip);
      if (css.flexDirection === 'row' && css.display === 'flex') {
        // a round's first item brings its round label along
        const lead = b === b.parentElement.firstElementChild ? b.closest('.rgroup').getBoundingClientRect().left : r.left;
        if (lead < s.left + 8) el.strip.scrollLeft -= s.left + 8 - lead;
        else if (r.right > s.right - 8) el.strip.scrollLeft += r.right - s.right + 8;
      } else if (r.top < s.top + 46) el.strip.scrollTop -= s.top + 46 - r.top; // the round's sticky label covers the strip's top
      else if (r.bottom > s.bottom - 8) el.strip.scrollTop += r.bottom - s.bottom + 8;
    }
    // ------------------------------------------------------------------------------------------ notes
    /** The Note tool: the stage as the note's PNG frame (a picture drawn to a canvas, or the view's snapshot). */
    async function startNote() {
      const im = curImage();
      if (!im || !N || N.snap.open || frozen()) return;
      if (S.data.kind === 'round' && S.flipB) {
        const back = el.kind.querySelector('[data-fk="return-image"]');
        if (back instanceof HTMLButtonElement) back.focus();
        return;
      }
      const k = kindOf(im);
      const base = { review: { n: im.n, round: im.round, state: im.state, title: im.title, kind: k } };
      if (k !== 'image') {
        const request = ++capture;
        let s = null;
        try {
          s = view && view.n === im.n ? await view.snap() : null;
        } catch {
          s = null;
        }
        if (request !== capture || N.snap.open || frozen() || sheetOpen() || curImage()?.n !== im.n) return;
        if (!s || !s.url) {
          toast.show({ text: `The ${CAPTION[k].toLowerCase()} is not ready yet`, sub: 'Try again in a moment.', icon: 'info', timeout: 2500 });
          return;
        }
        N.open({ image: s.url, iw: s.w, ih: s.h, items: s.items || null, subject: { file: im.file, kind: k, ...(s.at ? { at: s.at } : {}) }, context: { ...base, capture: { method: k, w: s.w, h: s.h }, ...(s.context || {}) } });
        return;
      }
      const img = !el.img.hidden ? el.img : el.cmp.querySelector('.rv-pane img');
      if (!img || !img.complete || !img.naturalWidth || (el.img.hidden && (S.mode !== 'side' && S.flipB))) {
        toast.show({ text: el.img.hidden && S.flipB ? 'Flip back to the item first' : 'The item is still loading', sub: el.img.hidden && S.flipB ? 'A note is about the item, not what it is compared with.' : 'Try again in a moment.', icon: 'info', timeout: 2500 });
        return;
      }
      let url = null;
      let w = 0;
      let hh = 0;
      try {
        const vector = /\.svg$/i.test(im.file);
        const nw = img.naturalWidth || im.w || 1024;
        const nh = img.naturalHeight || im.h || 1024;
        const big = Math.max(nw, nh);
        // a vector is drawn large (crisp marks); a big picture is drawn at most 2048 px
        const s = vector ? Math.min(4, 1600 / big) : big > 2048 ? 2048 / big : 1;
        const c = document.createElement('canvas');
        c.width = w = Math.max(1, Math.round(nw * s));
        c.height = hh = Math.max(1, Math.round(nh * s));
        const g = c.getContext('2d');
        g.imageSmoothingEnabled = s < 1 || vector;
        g.drawImage(img, 0, 0, c.width, c.height);
        url = media.pngOf(c);
      } catch {
        url = null;
      }
      N.open({ image: url, iw: w, ih: hh, subject: { file: im.file, kind: 'image' }, context: { ...base, capture: { method: url ? 'image' : 'none', w, h: hh } } });
    }
    el.note.addEventListener('click', startNote);
    function subjectChip(n) {
      const im = itemOfNote(n);
      if (!im) return null;
      return h('button', { class: 'nfile', type: 'button', title: `Show ${caption(im).toLowerCase()}${n.subject.at ? ' there' : ''}`, on: { click: () => show(im.n, n.subject.at || null) } }, ic(media.KIND_ICON[kindOf(im)] || 'image', 13), h('span', { text: `${caption(im)} · ${imageName(im)}${n.subject.at ? ` · ${anchorText(n.subject.at, im)}` : ''}` }));
    }
    /** The panel: what the kind puts first (the agent's summary), the notes on the item shown, then the others, folded. */
    function drawPanel() {
      el.panel.inert = S.sending && S.data.kind === 'round';
      const list = [...S.notes].reverse();
      const im = curImage();
      const here = im ? list.filter((n) => (itemOfNote(n) || {}).n === im.n) : [];
      panel.setAttribute('aria-label', S.data.kind === 'round' && S.flipB ? 'Comparison' : 'Notes');
      // Keep the comparison at the same scale. The side panel identifies the owner of the verdict.
      if (im && S.data.kind === 'round' && S.flipB) {
        const label = caption(im);
        const returnToItem = () => { show(im.n); focusStage(); };
        K.keepFocus(el.panel, () => fill(el.panel, h('div', { class: 'nlist' },
          h('div', { class: 'ngroup' }, h('span', { class: 'eyebrow', text: 'Review target' })),
          h('button', { type: 'button', class: 'rv-resume', 'data-fk': 'review-target', 'aria-label': `Return to ${label}`, on: { click: returnToItem } },
            h('img', { src: imageUrl(im.n), alt: '' }), h('b', { text: label }), h('span', { text: imageName(im) })),
          kind.panel())));
        fill(fold.querySelector('span'), 'Review target');
        return;
      }
      const rest = list.filter((n) => !here.includes(n));
      K.keepFocus(el.panel, () => fill(el.panel, h('div', { class: 'nlist' },
        kind.panel(),
        im ? h('div', { class: 'ngroup' }, h('span', { class: 'eyebrow', text: `${caption(im)} · ${here.length ? `${here.length} ${plural(here.length, 'note')}` : 'no notes yet'}` })) : null,
        here.map(N.card),
        im && !here.length && !S.flipB ? h('p', { class: 'ngroup-empty', text: frozen() ? 'No notes on it.' : K.isNarrow() ? 'Press Note, then drag on the item to point at something.' : `Press ${NOTE_KEY}, then drag on the ${isPicture(im) ? 'image' : 'item'} to point at something.` }) : null,
        rest.length ? [h('button', { class: 'disclose rv-other', type: 'button', 'aria-expanded': String(S.otherOpen), 'data-fk': 'other-notes', on: { click: () => { S.otherOpen = !S.otherOpen; drawPanel(); } } }, h('span', { class: 'eyebrow', text: `${im ? 'Other notes' : 'Notes'} · ${rest.length}` }), ic('chev', 14, 'chev')), S.otherOpen ? rest.map(N.card) : null] : null)));
      const round = S.data.kind === 'round' ? S.data : null;
      const unsent = round && list.some(n => n.status === 'sent' && round.lastSend?.notes?.[String(n.n)] !== n.rev);
      fill(fold.querySelector('span'), `Notes${S.notes.length ? ` · ${S.notes.length}` : ''}`,
        unsent ? h('span', { class: 'rv-draft', text: 'Unsent' }) : null);
      S.fresh.clear();
    }
    // ------------------------------------------------------------------------------------------ drawing
    let actKey = '';
    function drawAct() {
      const im = curImage();
      el.act.hidden = !im;
      if (!im) return;
      const nn = notesOn(im.n).length;
      const sub = [`round ${im.round}`, isPicture(im) ? null : CAPTION[kindOf(im)], itemFacts(im) || null, nn ? `${nn} ${plural(nn, 'note')}` : null].filter(Boolean).join(' · ');
      const reference = S.flipB ? partner()?.label : '';
      const key = JSON.stringify([im.n, imageName(im), sub, reference]);
      if (key !== actKey) {
        actKey = key;
        if (reference) fill(el.titles, h('span', { class: 'rv-title', text: reference, title: reference }));
        else fill(el.titles, h('span', { class: 'num', text: String(im.n) }), h('span', { class: 'rv-title', title: imageName(im), text: imageName(im) }), h('span', { class: 'rv-sub', title: sub, text: sub }));
      }
      kind.act(el.kind, im);
    }
    let topKey = '';
    function drawTop() {
      const D = S.data;
      const list = images();
      const at = list.findIndex((im) => im.n === S.cur);
      // a review with nothing in it yet has nothing to send or note: no button, no panel
      const action = D && list.length ? kind.main() : null;
      const main = locked() ? null : action;
      el.shell.classList.toggle('no-panel', !list.length);
      const off = env.off();
      const key = JSON.stringify([D && D.where, at, list.length, kind ? kind.pills() : null, main && [main.label, main.filled, main.title, main.disabled], S.sending, frozen(), off, D && D.locked]);
      if (key === topKey) return;
      topKey = key;
      el.where.textContent = D ? D.where : '';
      el.where.title = D ? D.where : '';
      fill(el.pills, D ? h('span', { class: 'rv-where-n', text: D.where }) : null, list.length > 1 ? h('span', { class: 'pill', 'aria-label': `Item ${at + 1} of ${list.length}` }, h('b', { text: String(at + 1) }), ` of ${list.length}`) : null, kind ? kind.pills().map((p) => h('span', { class: 'pill' }, h('b', { text: String(p[0]) }), ` ${p[1]}`)) : null);
      el.main.hidden = !main;
      if (main) {
        K.keepFocus(el.main.parentElement, () => {
          el.main.className = 'btn' + (main.filled && !S.sending ? ' btn-primary' : '') + (S.sending ? ' is-busy' : '');
          el.main.disabled = S.sending || frozen() || Boolean(main.disabled);
          el.main.title = main.title || '';
          fill(el.main, S.sending ? null : ic('send', 16), S.sending ? 'Sending' : main.label);
        });
      }
      el.line.hidden = !(D && D.locked) && !off;
      el.line.className = 'rv-line' + (off ? ' is-warn' : '');
      if (off) fill(el.line, ic('alert', 16), h('span', { text: off }));
      else if (D && D.locked) fill(el.line, ic('lock', 16), h('span', { text: D.locked }));
    }
    function draw() {
      if (!S.data || !kind) return;
      drawTop();
      drawStage();
      foot.hidden = frozen() || !images().length;
      foot.style.visibility = S.flipB ? 'hidden' : '';
      foot.inert = S.flipB;
      drawAct();
      paintStrip(false);
      drawPanel();
    }
    // ------------------------------------------------------------------------------------------ keys
    const typingIn = (t) => Boolean(t && (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable || (t.tagName === 'INPUT' && !['button', 'checkbox', 'radio', 'range'].includes(t.type))));
    const sheetOpen = () => [...el.shell.querySelectorAll('dialog')].some((d) => d.open);
    function onKey(ev) {
      if (!el.shell.isConnected || el.shell.hidden || !S.data || !kind) return;
      if (ev.isComposing || ev.keyCode === 229) return;
      const k = ev.key;
      if (ev.repeat && k === 'Enter' && ev.target?.closest?.('button')) {
        ev.preventDefault();
        return;
      }
      const mod = ev.ctrlKey || ev.metaKey;
      if (N && N.snap.open) {
        if (sheetOpen()) return;
        if (k === 'Escape') {
          ev.preventDefault();
          N.close(true);
        } else if (mod && k.toLowerCase() === 'z' && !typingIn(ev.target)) {
          ev.preventDefault();
          N.undo();
        } else if (mod && k === 'Enter') {
          ev.preventDefault();
          if (!ev.repeat && !ev.isComposing) N.send();
        }
        return;
      }
      if (sheetOpen() || mod || ev.altKey) return;
      if (k === 'Escape') capture++;
      if (k === 'F2') {
        ev.preventDefault();
        if (!ev.repeat) startNote();
        return;
      }
      if (typingIn(ev.target)) return;
      if (k === 'ArrowLeft' || k === 'ArrowRight') {
        // a range or a radio group under the keyboard keeps its arrows
        if (ev.target && ev.target.closest && ev.target.closest('input, [role="radio"], [role="radiogroup"], [role="tablist"]')) return;
        ev.preventDefault();
        step(k === 'ArrowLeft' ? -1 : 1);
      } else if (k === '?') {
        ev.preventDefault();
        el.help.showModal();
      } else if (k.toLowerCase() === 'z') {
        if (!ev.repeat && openLens()) ev.preventDefault();
      } else if (k === ' ' && !(ev.target && ev.target.closest && ev.target.closest('button, select, input, a, [role="slider"]'))) {
        // not on a button (which Space presses): Space plays or pauses the view, or flips the comparison
        if (view && view.key && view.key(' ')) ev.preventDefault();
        else if (S.mode === 'flip' && !el.cmp.hidden) {
          ev.preventDefault();
          if (!ev.repeat) flipView();
        } else if (!ev.repeat && kind.key(' ', ev)) ev.preventDefault();
      } else if ((k === ',' || k === '.') && view && view.key && view.key(k)) ev.preventDefault();
      else if (!ev.repeat && !frozen() && kind.key(k.toLowerCase(), ev)) ev.preventDefault();
    }
    function onKeyUp(ev) {
      if (ev.key.toLowerCase() === 'z' && lens) lens.close();
    }
    const onBlur = () => lens && lens.close();
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    const ro = new ResizeObserver(() => {
      layout();
      if (N && N.snap.open) N.layout();
      // the strip turns from a column into a row with the window: the item shown stays in sight
      reveal(el.strip.querySelector('.rthumb[aria-current="true"]'));
    });
    ro.observe(el.pic);
    // ------------------------------------------------------------------------------------------ data
    /** The first data of the review: the kit's parts are made with it. */
    function start(D) {
      S.data = D;
      S.notes = D.notes || [];
      if (!M) M = P.modelKit(K, env.nonce, (f) => f.url);
      media = P.reviewMedia(K, M, {
        url: imageUrl, frameUrl, name: imageName, word: caption, strip: () => el.strip, grounds: D.grounds,
        // a model is drawn on the stage's own ground: neutral in the light theme (the tint over white), the stage token in the dark one
        ground() {
          const tint = /,\s*([\d.]+)\s*\)\s*$/.exec(getComputedStyle(el.shell).getPropertyValue('--rv-tint'));
          const v = tint && Number(tint[1]) > 0 ? Math.round(255 * (1 - Number(tint[1]))) : null;
          return v === null ? getComputedStyle(document.body).getPropertyValue('--stage').trim() : `rgb(${v}, ${v}, ${v})`;
        },
      });
      N = P.noteKit(K, {
        ink: D.ink, tags: D.tags, limits: D.limits, mod: MOD, token: env.token, toast: { show: (o) => toast.show(o) }, autoName: P.autoName,
        post: (body) => { body.delete('token'); return save(body); },
        notes: () => S.notes,
        frameUrl: (note, clean) => `f/${D.base.note + 2 * (note.n - 1) + (clean ? 1 : 0)}?r=${note.rev}`,
        title: (snap) => {
          const im = itemOfNote({ subject: snap.subject });
          if (D.kind === 'round' && im && snap.edit) return `${caption(im)} · Note ${snap.edit}`;
          return im ? `Note on ${caption(im).toLowerCase()}` : 'Note';
        },
        sub: (snap) => {
          const im = itemOfNote({ subject: snap.subject });
          const where = im && snap.subject.at ? anchorText(snap.subject.at, im) : '';
          return im ? `${imageName(im)} · round ${im.round}${where ? ` · ${where}` : ''}` : snap.subject ? snap.subject.file : '';
        },
        hint: () => D.kind === 'round' ? 'Next mark' : 'Draw on what to keep or change',
        nameExample: 'e.g. "Warmer light on the path"',
        saves: true,
        crisp: true,
        round: D.kind === 'round' ? {
          locked,
          setModal(open) {
            capture++;
            for (const part of [top, el.strip, tools, stage, el.act, panel]) part.inert = open;
          },
          refresh() { if (!S.over) poll(true); },
          sent(n, rev) {
            const version = S.data.lastSend?.notes?.[String(n)];
            return version !== undefined && (rev === undefined || version === rev);
          },
          afterDelete(n) {
            // The note card may have been replaced since the sheet opened. Never interrupt a newer action.
            if (S.over || document.activeElement !== document.body) return;
            const action = el.panel.querySelector(`[data-n="${n}"] [aria-label="Delete"]`);
            if (action instanceof HTMLButtonElement) action.focus();
            if (document.activeElement === document.body) focusStage();
          },
        } : undefined,
        isFresh: (n) => S.fresh.has(n),
        subjectChip,
        onClose: () => S.gone ? env.home() : focusStage(),
        onSaved: (note, edited) => {
          if (note) {
            S.notes = S.notes.filter((x) => x.n !== note.n).concat([note]).sort((a, b) => a.n - b.n);
            S.fresh.add(note.n);
          }
          draw();
          const text = edited ? `Note ${edited} updated` : `Note ${note?.n ?? ''} saved`;
          if (S.data.kind === 'round') say(text + '. Send the round to share it.');
          else toast.show({ text, sub: edited ? 'The new version goes to your agent with the round.' : 'It goes to your agent when you send the round.', icon: 'check' });
        },
        onDeleted: (n) => {
          S.notes = S.notes.filter((x) => x.n !== n);
          draw();
        },
      });
      el.shell.append(N.el, ...N.sheets);
      K.modals([el.help, ...N.sheets]);
      kind = P.kinds[D.kind]({
        K, S, el, id, toast, say, post: save, send, draw, show, images, imageAt, curImage, notesOn, caption, imageName, isPicture, frozen, locked, focusStage, off: env.off,
        addSheet(d) { el.shell.append(d); K.modals([d]); return d; },
        noteOpen: () => N.snap.open,
        modelAt: (src) => media.modelAt(src),
        soundAt: (src) => media.soundAt(src),
        clipMost: media.clipMost,
      });
      /** @param {KitHelpRow} row */
      const keyRow = ([keys, text]) => [h('dt', null, keys.map((x) => (x === '–' || x === '/' ? h('span', { text: x }) : h('span', { class: 'kbd', text: x })))), h('dd', { text })];
      /** @type {Array<[string, KitHelpRow[]]>} */
      const groups = [
        ['Anywhere', [[['←', '/', '→'], 'The previous or next item (on a touch screen: swipe the stage)'], ...kind.keys, [['Z'], 'Held: magnify the picture under the pointer'], [['Space'], 'Flip the comparison; play or pause an animation, sound, video or model clip'], [[',', '/', '.'], 'The previous or next frame of an animation or video'], [['?'], 'This list']]],
        ['Notes', [[[NOTE_KEY], 'Mark up the item and write a note (on the frame, time, range, view or lines shown)'], [[MOD, 'Z'], 'Undo a mark'], [[MOD, '↵'], 'Save the note'], [['Esc'], 'Close the note']]],
      ];
      fill(el.help, K.sheetHead({ id: 'rv-help-title', title: 'Keyboard shortcuts', close: () => el.help.close(), fk: 'rv-help-x' }),
        h('div', { class: 'sheet-body' }, groups.map(([title, rows]) => [h('h3', { class: 'eyebrow keys-head', text: title }), h('dl', { class: 'keys' }, rows.map(keyRow))])));
      const mode = store.get('pixelriver-review:view');
      if (VIEW_MODES.some((m) => m[0] === mode)) S.mode = mode;
      // the item shown last in this browser while nothing newer came, else the first of the newest round
      const saved = store.get('pixelriver-review:item');
      const first = kind.first() || images()[0] || null;
      S.cur = saved && saved.id === id && imageAt(saved.n) && saved.last === lastItem() ? saved.n : first ? first.n : 0;
      drawStrip();
      draw();
      focusStage();
    }
    // A route can disappear, or be reused with the same image and note numbers. Keep a live draft available to copy.
    function replaced(hasNewReview = false) {
      if (S.gone) return;
      S.gone = true;
      S.data = { ...S.data, locked: hasNewReview ? 'A new review has started. Reopen it from Studio.' : 'This review ended. Reopen it from Studio.' };
      if (N?.snap.open) N.fail('This review ended. Copy your edits before closing.');
      draw();
    }
    /** A poll's view of the review: the items (a new round's are shown at once), the notes, what the kind keeps. */
    function apply(D) {
      const prev = S.data;
      // The target-images address can be reused. Its first item and note numbers then refer to different files.
      if (prev.kind === 'round' && prev.session && prev.session !== D.session) return replaced(Boolean(D.session));
      const fresh = D.images.filter((im) => !prev.images.some((x) => x.n === im.n));
      S.data = D;
      if (D.kind === 'round' && D.locked && N?.snap.open) N.fail('This review is locked. Copy your edits before closing.');
      if (!N?.snap.sending) S.notes = D.notes || [];
      kind.apply(prev, D, fresh);
      drawStrip();
      if (fresh.length && !(S.data.kind === 'round' && N?.snap.open)) show(fresh[0].n);
      else if (!curImage() && images().length) show(images()[0].n);
      draw();
    }
    let pollSeq = 0;
    async function poll(full = false) {
      const seq = ++pollSeq;
      const before = editRevision;
      clearTimeout(timer);
      if (S.over || S.gone) return;
      let res = null;
      let body = null;
      try {
        const version = S.data && !full ? S.data.version : '';
        res = await fetch(`api/review?id=${encodeURIComponent(id)}&v=${encodeURIComponent(version)}`, { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' } });
        body = await res.json();
      } catch {
        body = null;
      }
      if (S.over || seq !== pollSeq) return;
      if (S.saving || before !== editRevision) {
        timer = setTimeout(poll, POLL_MS);
        return;
      }
      if (res && res.ok && body && body.review) {
        if (!S.data) start(body.review);
        else apply(body.review);
      } else if (res && res.ok && body && body.none) {
        if (S.data?.kind === 'round' && N?.snap.open) return replaced();
        // no such review (it was never made, or this address is an old one): Home says what waits
        S.over = true;
        env.home();
        return;
      } else if (S.data) draw();
      timer = setTimeout(poll, document.hidden ? 20000 : POLL_MS);
    }
    const onShown = () => { if (!document.hidden && !S.over) poll(); };
    document.addEventListener('visibilitychange', onShown);

    root.replaceChildren(el.shell);
    poll();
    now = {
      id,
      refresh: () => draw(),
      stop() {
        S.over = true;
        clearTimeout(timer);
        stopView();
        if (M) M.dropThumbs();
        if (lens) lens.close();
        ro.disconnect();
        K.narrowQuery().removeEventListener('change', onNarrow);
        document.removeEventListener('keydown', onKey, true);
        document.removeEventListener('keyup', onKeyUp, true);
        window.removeEventListener('blur', onBlur);
        document.removeEventListener('visibilitychange', onShown);
        for (const d of el.shell.querySelectorAll('dialog')) if (d.open) d.close();
        root.replaceChildren();
      },
      /** For checks and tests: the review as it is drawn, and its controls without the pointer. */
      hooks: () => Object.freeze({
        id, ready: () => Boolean(S.data && kind), show: (n, at = null) => show(Number(n), at), current: () => S.cur, mode: () => S.mode, setMode,
        view: () => (view && view.state ? view.state() : null), key: (k) => Boolean(view && view.key && view.key(k)), select: (a, b) => Boolean(view && view.select && (view.select(a, b), true)),
        note: () => startNote(), lens: () => openLens(), sending: () => S.sending, poll: () => poll(),
        ...(kind ? kind.hooks() : {}),
      }),
    };
    return now;
  }

  return {
    /** Show the review `id`; false when `id` is no review's name. */
    open(id) {
      if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,80}$/.test(id)) return false;
      if (now && now.id === id) return true;
      if (now) now.stop();
      session(id);
      return true;
    },
    close() {
      if (now) now.stop();
      now = null;
    },
    isOpen: () => Boolean(now),
    refresh: () => now && now.refresh(),
    hooks: () => (now ? now.hooks() : null),
  };
};
