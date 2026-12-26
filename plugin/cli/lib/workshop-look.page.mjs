// The Workshop's closer look (workshopLook): what a run made, over the page in a modal dialog. A picture shows in the art
// viewer (./art-viewer.page.mjs: as large as fits at a whole-number scale, the grounds, the zoom, the pixel grid); a file
// that is no picture (a script, a data file) shows as text, read-only, with its name, its size and Copy path, its head
// only when it is long; a 3D model in Home's lean model viewer. The strip above steps through what the run made (the
// arrow keys too); a sheet with its clip plays it, with Pause. Escape and Close close it and the focus goes back to what
// opened it. The text comes from `api/workshop-text` by the number the take's data carries, never by a path. It ships
// into the page as source text beside ./workshop.page.mjs; workshop-look.page.d.mts declares its types and ./workshop-look.mts its styles.

/** The look, for the Workshop's context `X`; `AV` and `CK` are the art viewer and the colour kit, as functions. */
export const workshopLook = function workshopLook(X, AV, CK) {
  'use strict';
  const { K } = X;
  const { h, fill, ic } = K;
  const art = AV();
  const colours = CK();
  const sizeWords = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : b >= 1024 ? Math.round(b / 1024) + ' KB' : b + ' B');
  /** The dialog while it is open, what it steps through, the one on show and what shows it now. */
  let dialog = null;
  let items = [];
  let at = 0;
  let stage = null;
  let model = null;
  let strip = null;
  let body = null;
  let title = null;
  let count = null;
  /** Each picture's size once it loaded, for those whose size the data did not carry. */
  const sizes = {};

  /** A clip playing in the stage (X.playClip), or null. */
  let clip = null;
  /** Stop what shows the item on show (the art viewer's observer, the model's renderer, the clip). */
  function letGo() {
    if (clip) clip.stop();
    clip = null;
    if (stage) stage.stop();
    if (model) model.stop();
    stage = null;
    model = null;
  }
  function close() {
    if (dialog && dialog.open) dialog.close();
  }
  /** Open on `first` (an item's id), else the first item. */
  function open(list, first) {
    close();
    items = (list || []).filter(Boolean);
    if (!items.length) return;
    at = Math.max(0, items.findIndex((it) => it.id === first));
    // the focus goes back to what opened it, found again by its mark when a redraw replaced it
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const openerFk = opener ? opener.getAttribute('data-fk') : null;
    title = h('b', { class: 'ws-look-title' });
    count = h('span', { class: 'ws-look-n ws-tnum', 'aria-live': 'polite' });
    strip = h('div', { class: 'ws-look-strip', role: 'group', 'aria-label': 'What this run made' });
    body = h('div', { class: 'ws-look-body' });
    const many = items.length > 1;
    const prev = many ? h('button', { class: 'btn btn-sm btn-icon', type: 'button', 'aria-label': 'Previous (←)', title: 'Previous (←)', 'data-fk': 'look-prev', on: { click: () => step(-1) } }, ic('left', 14)) : null;
    const next = many ? h('button', { class: 'btn btn-sm btn-icon', type: 'button', 'aria-label': 'Next (→)', title: 'Next (→)', 'data-fk': 'look-next', on: { click: () => step(1) } }, ic('right', 14)) : null;
    const shut = h('button', { class: 'btn btn-sm btn-quiet', type: 'button', 'data-fk': 'look-close', title: 'Close (Esc)', on: { click: () => close() } }, ic('x', 12), 'Close');
    const d = h('dialog', { class: 'ws-look', 'aria-label': 'Look closer', 'data-fk': 'look' },
      h('div', { class: 'ws-look-head' }, title, many ? h('div', { class: 'ws-look-steps' }, prev, strip, next) : null, count, shut),
      body);
    dialog = d;
    d.addEventListener('keydown', onKey, true);
    d.addEventListener('close', () => {
      letGo();
      d.remove();
      if (dialog === d) dialog = null;
      const back = opener && opener.isConnected ? opener : openerFk ? document.querySelector('[data-fk="' + CSS.escape(openerFk) + '"]') : null;
      if (back instanceof HTMLElement) back.focus();
    });
    if (many) {
      items.forEach((it, i) => {
        const face = it.kind === 'picture' ? X.pic(it.src, 36, { m: it.w && it.h ? { w: it.w, h: it.h } : null }) : it.kind === 'text' ? X.fileTile(it.output || 'file', 36) : X.pic(null, 36, { mesh: true });
        strip.append(h('button', { class: 'ws-look-item', type: 'button', 'aria-label': it.label, title: it.label, 'data-fk': 'look-item-' + (i + 1), 'data-id': it.id, on: { click: () => show(i) } }, face));
      });
    }
    document.body.append(d);
    d.showModal();
    show(at);
  }
  /** Step to the next item (`dir` 1) or the one before (-1), round the ends. */
  function step(dir) {
    if (items.length > 1) show((at + dir + items.length) % items.length);
  }
  // the arrows step while the focus is not where they mean something else: a stage that pans, the grounds, a field, text
  // wider than its box
  function onKey(ev) {
    if ((ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') || ev.altKey || ev.ctrlKey || ev.metaKey || items.length < 2) return;
    const t = ev.target instanceof Element ? ev.target : null;
    if (t && (t.closest('.av-stage.can-pan,.av-grounds,.cp,input,textarea,select,[contenteditable]') || (t.matches('.ws-look-pre') && t.scrollWidth > t.clientWidth))) return;
    ev.preventDefault();
    ev.stopPropagation();
    step(ev.key === 'ArrowRight' ? 1 : -1);
  }
  /** Show item `i`: the strip marks it, the title and count say it, the body shows it. */
  function show(i) {
    if (!dialog) return;
    const had = dialog.contains(document.activeElement) ? document.activeElement : null;
    const wasStage = Boolean(had && had.closest('.av-stage'));
    at = i;
    const it = items[at];
    letGo();
    title.textContent = it.label;
    count.textContent = items.length > 1 ? at + 1 + ' / ' + items.length : '';
    count.hidden = items.length < 2;
    dialog.setAttribute('data-item', it.id);
    dialog.setAttribute('data-kind', it.kind);
    let cur = null;
    for (const b of strip.children) {
      const mine = b.getAttribute('data-id') === it.id;
      b.setAttribute('aria-current', mine ? 'true' : 'false');
      b.tabIndex = mine ? 0 : -1;
      if (mine) cur = b;
    }
    if (cur) cur.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (it.kind === 'picture') showPicture(it);
    else if (it.kind === 'text') showText(it);
    else showModel(it);
    // the focus stays where it was, else it goes to the stage (a picture's keys) or the strip
    if (had && had.isConnected && dialog.contains(had)) return;
    const st = body.querySelector('.av-stage');
    const to = st && (wasStage || !had || !cur) ? st : cur || dialog.querySelector('[data-fk="look-close"]');
    if (to instanceof HTMLElement) to.focus({ preventScroll: true });
  }
  /** A picture in the art viewer, fitted at a whole-number scale; its size read from the picture where the data has none. */
  function showPicture(it) {
    const size = it.w && it.h ? { w: it.w, h: it.h } : sizes[it.id] || null;
    if (!size) {
      fill(body, h('p', { class: 'ws-look-say ws-plain', text: 'Loading…' }));
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        sizes[it.id] = { w: img.naturalWidth, h: img.naturalHeight };
        if (dialog && items[at] === it) show(at);
      };
      img.onerror = () => {
        if (dialog && items[at] === it) fill(body, h('p', { class: 'ws-look-say ws-plain', text: 'The picture does not load now' }));
      };
      img.src = it.src;
      return;
    }
    // a sheet with its clip plays it a frame at a time, with Pause and Play beside the stage's switch
    const c = it.clip || null;
    stage = art.mount(K, colours, { views: [{ id: it.id, label: it.label, alt: it.label, src: it.src, w: size.w, h: size.h, tile: true, grounds: true, frame: c ? { x: 0, y: 0, w: c.frameWidth, h: c.frameHeight } : null }], first: it.id });
    if (c) {
      const on = stage;
      clip = X.playClip(c, it.src, (rect) => on.frame(it.id, rect));
      fill(stage.extra, clip.box);
    }
    fill(body, stage.el);
    stage.layout();
  }
  /** A file as text: its name, size and Copy path over its head; binary, or gone, said in a few words. */
  async function showText(it) {
    const head = h('div', { class: 'ws-look-file' });
    const loading = h('p', { class: 'ws-look-say ws-plain', text: 'Loading…' });
    const box = h('div', { class: 'ws-look-text' }, head, loading);
    fill(body, box);
    const a = await X.ask('workshop-text', { n: String(it.text) });
    if (!box.isConnected || !dialog?.open || items[at] !== it) return;
    const f = a && a.text ? a.text : null;
    if (!f) {
      fill(box, h('p', { class: 'ws-look-say ws-plain', 'data-fk': 'look-gone', text: 'Not there now' }));
      return;
    }
    const copy = h('button', { class: 'btn btn-sm', type: 'button', 'data-fk': 'look-copy', title: f.path, on: { click: () => {
      const done = () => { if (copy.isConnected) X.say('Path copied', true); };
      const failed = () => {
        if (!copy.isConnected || !dialog?.open) return;
        let path = head.querySelector('input');
        if (!path) {
          path = h('input', { readonly: true, class: 'ws-look-path', value: f.path, 'aria-label': 'Copy path manually' });
          head.append(h('span', { class: 'ws-plain', role: 'status', text: 'Copy manually' }), path);
        }
        if (document.activeElement === copy || document.activeElement === document.body) {
          path.focus();
          path.select();
        }
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(f.path).then(done, failed);
      else failed();
    } } }, ic('copy', 12), 'Copy path');
    loading.remove();
    fill(head, h('code', { class: 'ws-look-name', title: f.path, text: f.name }), h('span', { class: 'ws-plain ws-tnum', text: sizeWords(f.bytes) }), copy);
    if (f.kind !== 'text') {
      box.append(h('p', { class: 'ws-look-say ws-plain', 'data-fk': 'look-binary', text: 'Binary · no text to show' }));
    } else {
      // text as text: textContent, never markup
      if (f.cut) box.append(h('p', { class: 'ws-look-cut ws-plain', 'data-fk': 'look-cut', text: 'The first ' + sizeWords(new TextEncoder().encode(f.text).length) + ' of ' + sizeWords(f.bytes) }));
      box.append(h('pre', { class: 'ws-look-pre', tabindex: '0', 'data-fk': 'look-text', 'aria-label': f.name, text: f.text }));
    }
  }
  /** A 3D model in Home's lean viewer, large; where the page has none, said so. */
  function showModel(it) {
    if (!X.modelAt) {
      fill(body, h('p', { class: 'ws-look-say ws-plain', text: 'No 3D view here' }));
      return;
    }
    model = X.modelAt(it.model);
    fill(body, h('div', { class: 'ws-look-3d' }, h('div', { class: 'ws-look-3d-in' }, model.el), model.ctl ? h('div', { class: 'rv-ctl' }, model.ctl) : null));
    if (model.layout) model.layout();
  }
  return { open, close, isOpen: () => Boolean(dialog && dialog.open) };
};
