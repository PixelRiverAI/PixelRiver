// The note kit's browser code (./note-kit.mts ships it): the note editor and the note cards of a page, sent as
// source text inside a page's one script and run with the review kit and what the page gives it (`host`). Plain
// JavaScript because its text ships as it stands (Node blanks a .mts file's types with spaces); typed by
// ./note-kit.page.d.mts and checked by tsconfig.page.json.

/** @import { NoteMark } from './note-kit.page.mjs' */

/* eslint-disable no-inner-declarations */
/**
 * The note editor and the note cards of a page.
 * @param K the review kit
 * @param host `saves`: a note is saved here and goes to the agent later (with a round), so the button says Save note
 */
export const noteKit = function noteKit(K, host) {
  'use strict';
  const { h, ic, fill, vis, clamp, plural } = K;
  const MARK = host.ink;
  const TAGS = host.tags;
  const L = host.limits;
  const MOD = host.mod;
  const TOKEN = host.token;
  const toast = host.toast;
  const post = host.post;
  const autoNameText = host.autoName;
  /** What became of a note: [words, icon]. A note the agent finished is Done, as a request on the Workshop's bench is. */
  const STATUS = { sent: ['Sent', 'send'], seen: ['Seen', 'eye'], working: ['Working', 'wand'], fixed: ['Done', 'check'], wontfix: ["Won't fix", 'x'], question: ['Question', 'chat'] };
  const deleteSheet = h('dialog', { class: 'sheet sheet-sm', 'aria-labelledby': 'del-title' });
  const discardSheet = h('dialog', { class: 'sheet sheet-sm', 'aria-labelledby': 'discard-title' });

  const snap = { open: false, edit: null, image: null, iw: 0, ih: 0, name: '', items: [], hist: [], tool: 'box', kind: 'change', subject: null, context: null, pausedByUs: false, sending: false, error: null, draft: null, sel: null, why: null, recording: null };
  let imgEl = null;
  let uid = 0;
  const newItem = (over = {}) => ({ id: ++uid, tags: [], text: '', mark: null, ...over });
  const selItem = () => snap.items.find((it) => it.id === snap.sel) || null;
  /** The note as it would be sent: what "changed since it opened" compares (opening a note to edit changes nothing). */
  const noteKey = () => JSON.stringify([snap.name.trim(), snap.items.map((it) => [it.tags, it.text.trim(), it.mark])]);
  const dirty = () => noteKey() !== snap.origin;

  /** Open the editor: a new note, or (`edit`: its number) a sent one with its name and points. */
  function openSnap({ image, iw, ih, context = null, pausedByUs = false, subject = null, why = null, edit = null, name = '', items = null, recording = null }) {
    const first = items ? items.map((it) => newItem({ tags: [...(it.tags || [])], text: it.text || '', mark: it.mark ? JSON.parse(JSON.stringify(it.mark)) : null })) : [newItem({ tags: host.firstTags ? host.firstTags(subject) : [] })];
    Object.assign(snap, { open: true, edit, image, iw: iw || 0, ih: ih || 0, name, items: first, hist: [], subject, context, pausedByUs, sending: false, error: null, draft: null, sel: first.length ? first[0].id : null, why, recording });
    snap.origin = noteKey();
    const hint = host.hint ? host.hint(snap) : '';
    snapHint.textContent = hint || '';
    snapHint.title = (host.hintLong ? host.hintLong(snap) : '') || hint || '';
    snapHint.hidden = !hint;
    snapEl.hidden = false;
    renderSnap();
    requestAnimationFrame(() => {
      layoutSnapPic();
      const ta = pointsBox.querySelector('textarea');
      if (edit === null && ta) ta.focus();
      else nameInput.focus();
    });
  }
  /**
   * Close the editor. Cancelled with changes, it asks first, in a sheet of its own (a browser confirm box never shows
   * in some embedded browsers, such as an app's browser pane, and then answers "no").
   */
  function closeSnap(cancelled, sure = false) {
    if (!snap.open) return;
    if (cancelled && !sure && dirty()) {
      fill(discardSheet, K.sheetHead({ id: 'discard-title', title: snap.edit ? 'Discard your changes?' : 'Discard this note?', close: () => discardSheet.close(), fk: 'discard-x' }),
        h('div', { class: 'sheet-body' }, h('p', { style: 'margin:10px 0', text: snap.edit ? `Note ${snap.edit} stays as you sent it.` : 'Nothing is sent to your agent.' })),
        h('div', { class: 'sheet-foot' }, h('span', { class: 'grow' }), h('button', { class: 'btn', type: 'button', 'data-fk': 'discard-keep', on: { click: () => discardSheet.close() } }, 'Keep editing'), h('button', { class: 'btn btn-danger', type: 'button', on: { click: () => { discardSheet.close(); closeSnap(true, true); } } }, 'Discard')));
      discardSheet.showModal();
      discardSheet.querySelector('[data-fk="discard-keep"]').focus();
      return;
    }
    snap.open = false;
    snapEl.hidden = true;
    host.onClose(snap, cancelled);
  }
  const normPt = (ev) => {
    const r = svgEl.getBoundingClientRect();
    return [clamp((ev.clientX - r.left) / r.width, 0, 1), clamp((ev.clientY - r.top) / r.height, 0, 1)];
  };
  const snapshotItems = () => JSON.stringify(snap.items.map(({ id, tags, text, mark }) => ({ id, tags, text, mark })));
  function pushHist() {
    snap.hist.push(snapshotItems());
    if (snap.hist.length > 80) snap.hist.shift();
  }
  function undoMark() {
    if (!snap.hist.length) return;
    snap.items = JSON.parse(snap.hist.pop());
    if (!selItem()) snap.sel = snap.items.length ? snap.items[snap.items.length - 1].id : null;
    renderPoints();
  }
  function simplify(pts, eps) {
    if (pts.length < 3) return pts;
    const keep = new Uint8Array(pts.length);
    keep[0] = 1;
    keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      let far = -1;
      let at = -1;
      const [ax, ay] = pts[a];
      const [bx, by] = pts[b];
      // a stroke that ends where it began has no line to measure from: each point's distance from that point counts
      const len = Math.hypot(bx - ax, by - ay);
      for (let i = a + 1; i < b; i++) {
        const d = len ? Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / len : Math.hypot(pts[i][0] - ax, pts[i][1] - ay);
        if (d > far) {
          far = d;
          at = i;
        }
      }
      if (far > eps && at > 0) {
        keep[at] = 1;
        stack.push([a, at], [at, b]);
      }
    }
    let out = pts.filter((_, i) => keep[i]);
    if (out.length > L.penPoints) {
      const by = out.length / L.penPoints;
      out = Array.from({ length: L.penPoints }, (_, i) => out[Math.min(out.length - 1, Math.round(i * by))]);
    }
    return out;
  }
  function onSvgDown(ev) {
    if (ev.button !== 0 || !snap.image) return;
    ev.preventDefault();
    const sel = selItem();
    if ((!sel || sel.mark) && snap.items.length >= L.items) {
      toast.show({ text: `At most ${L.items} points on one note`, icon: 'alert' });
      return;
    }
    svgEl.setPointerCapture(ev.pointerId);
    const p = normPt(ev);
    if (snap.tool === 'pin') {
      addMark({ shape: 'pin', at: p });
      return;
    }
    snap.draft = snap.tool === 'box' ? { shape: 'box', kind: snap.kind, a: p, box: [p[0], p[1], p[0], p[1]] } : { shape: 'pen', kind: snap.kind, points: [p] };
    paintMarks();
  }
  function onSvgMove(ev) {
    if (!snap.draft) return;
    const p = normPt(ev);
    if (snap.draft.shape === 'box') snap.draft.box = [Math.min(snap.draft.a[0], p[0]), Math.min(snap.draft.a[1], p[1]), Math.max(snap.draft.a[0], p[0]), Math.max(snap.draft.a[1], p[1])];
    else {
      const last = snap.draft.points[snap.draft.points.length - 1];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.002) snap.draft.points.push(p);
    }
    paintMarks();
  }
  function onSvgUp() {
    const d = snap.draft;
    if (!d) return;
    snap.draft = null;
    if (d.shape === 'box') {
      const [x0, y0, x1, y1] = d.box;
      if (x1 - x0 < 0.01 && y1 - y0 < 0.01) addMark({ shape: 'pin', at: [x0, y0] });
      else addMark({ shape: 'box', box: d.box });
    } else if (d.points.length >= 2) addMark({ shape: 'pen', points: simplify(d.points, 0.002) });
    else addMark({ shape: 'pin', at: d.points[0] });
  }
  /** A new mark goes on the selected point when it has none, else on a new point. */
  function addMark(m) {
    pushHist();
    const mark = { ...m, kind: snap.kind };
    let it = selItem();
    if (!it || it.mark) {
      it = newItem();
      snap.items.push(it);
    }
    it.mark = mark;
    snap.sel = it.id;
    renderPoints();
    focusPoint(it.id);
  }
  function addPoint() {
    if (snap.items.length >= L.items) {
      toast.show({ text: `At most ${L.items} points on one note`, icon: 'alert' });
      return;
    }
    pushHist();
    const it = newItem();
    snap.items.push(it);
    snap.sel = it.id;
    renderPoints();
    focusPoint(it.id);
  }
  function focusPoint(id) {
    const el = pointsBox.querySelector(`[data-pt="${id}"] textarea`);
    if (el) {
      el.focus();
      el.scrollIntoView({ block: 'nearest' });
    }
  }
  function movePoint(id, to) {
    const from = snap.items.findIndex((it) => it.id === id);
    if (from < 0) return;
    const dest = clamp(to, 0, snap.items.length - 1);
    if (dest === from) return;
    pushHist();
    const [it] = snap.items.splice(from, 1);
    snap.items.splice(dest, 0, it);
    snap.sel = id;
    renderPoints();
  }
  function removePoint(id) {
    pushHist();
    snap.items = snap.items.filter((it) => it.id !== id);
    if (snap.sel === id) snap.sel = snap.items.length ? snap.items[snap.items.length - 1].id : null;
    renderPoints();
  }
  /** Drag a point by its grip: the card follows the pointer and drops between the others. */
  function startDrag(ev, id) {
    if (ev.button !== 0) return;
    ev.preventDefault();
    const card = ev.currentTarget.closest('.pt');
    const cards = [...pointsBox.querySelectorAll('.pt')];
    const startY = ev.clientY;
    const mids = cards.map((c) => {
      const r = c.getBoundingClientRect();
      return r.top + r.height / 2;
    });
    const from = cards.indexOf(card);
    let to = from;
    card.classList.add('dragging');
    const grip = ev.currentTarget;
    grip.setPointerCapture(ev.pointerId);
    const move = (e) => {
      const dy = e.clientY - startY;
      card.style.transform = `translateY(${dy}px)`;
      const y = mids[from] + dy;
      to = mids.filter((m, i) => i !== from && m < y).length;
      cards.forEach((c, i) => {
        c.classList.toggle('drop-before', to < from && i === to);
        c.classList.toggle('drop-after', to > from && i === to);
      });
    };
    const up = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', up);
      card.style.transform = '';
      card.classList.remove('dragging');
      if (to !== from) movePoint(id, to);
      else renderPoints();
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  }
  function paintMarks() {
    const w = snap.iw || 1;
    const hh = snap.ih || 1;
    svgEl.setAttribute('viewBox', `0 0 ${w} ${hh}`);
    svgEl.setAttribute('preserveAspectRatio', 'none');
    svgEl.replaceChildren();
    const r0 = svgEl.getBoundingClientRect();
    const u = r0.width ? w / r0.width : 1;
    /** @type {Array<{ m: NoteMark; label?: number; sel?: boolean; id?: number; draft?: boolean }>} */
    const list = snap.items.map((it, i) => (it.mark ? { m: it.mark, label: i + 1, sel: it.id === snap.sel, id: it.id } : null)).filter(Boolean);
    if (snap.draft) list.push({ m: snap.draft, draft: true });
    for (const { m, label, sel, draft, id } of list) {
      const c = MARK[m.kind] || MARK.change;
      const g = K.sv('g', {});
      const stroke = (el) => {
        const back = el.cloneNode();
        back.setAttribute('stroke', MARK.edge);
        back.setAttribute('stroke-width', (sel ? 7 : 5.5) * u);
        back.setAttribute('fill', 'none');
        el.setAttribute('stroke', c);
        el.setAttribute('stroke-width', (sel ? 3.5 : 2.5) * u);
        g.append(back, el);
      };
      let at;
      if (m.shape === 'box') {
        const [x0, y0, x1, y1] = m.box;
        stroke(K.sv('rect', { x: x0 * w, y: y0 * hh, width: Math.max(u, (x1 - x0) * w), height: Math.max(u, (y1 - y0) * hh), rx: 2 * u, fill: 'none' }));
        at = [x0 * w, y0 * hh];
      } else if (m.shape === 'pen') {
        stroke(K.sv('polyline', { points: m.points.map((q) => `${q[0] * w},${q[1] * hh}`).join(' '), fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
        at = [m.points[0][0] * w, m.points[0][1] * hh];
      } else at = [m.at[0] * w, m.at[1] * hh];
      if (draft && m.shape !== 'pin') {
        svgEl.append(g);
        continue;
      }
      const r = 11 * u;
      const cx = clamp(at[0], r + 2 * u, w - r - 2 * u);
      const cy = clamp(at[1], r + 2 * u, hh - r - 2 * u);
      if (sel) g.append(K.sv('circle', { cx, cy, r: r + 4 * u, fill: 'none', stroke: '#fff', 'stroke-width': 2 * u }));
      g.append(K.sv('circle', { cx, cy, r: r + 1.5 * u, fill: MARK.edge }), K.sv('circle', { cx, cy, r, fill: c }));
      const t = K.sv('text', { x: cx, y: cy, fill: m.kind === 'keep' ? MARK.onKeep : '#fff', 'font-size': r * 1.15, 'font-weight': 700, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-family': 'system-ui, sans-serif' });
      t.textContent = String(label || '');
      g.append(t);
      if (id) {
        g.style.cursor = 'pointer';
        g.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          e.preventDefault();
          snap.sel = id;
          renderPoints();
          focusPoint(id);
        });
      }
      svgEl.append(g);
    }
  }
  function grip() {
    const s = K.sv('svg', { viewBox: '0 0 10 16', width: 10, height: 16, 'aria-hidden': 'true' });
    for (const [x, y] of [[3, 3], [7, 3], [3, 8], [7, 8], [3, 13], [7, 13]]) s.append(K.sv('circle', { cx: x, cy: y, r: 1.3, fill: 'currentColor' }));
    return s;
  }
  function renderPoints() {
    paintMarks();
    const n = snap.items.length;
    K.keepFocus(pointsBox, () => fill(pointsBox, n ? snap.items.map((it, i) => h('div', { class: 'pt' + (it.id === snap.sel ? ' sel' : ''), 'data-pt': String(it.id), on: { focusin: () => { if (snap.sel !== it.id) { snap.sel = it.id; paintMarks(); for (const c of pointsBox.querySelectorAll('.pt')) c.classList.toggle('sel', c.getAttribute('data-pt') === String(it.id)); } } } },
      h('div', { class: 'pt-head' },
        h('span', { class: 'grip', title: 'Drag to reorder', 'aria-hidden': 'true', on: { pointerdown: (ev) => startDrag(ev, it.id) } }, grip()),
        h('span', { class: 'mbadge' + (it.mark ? (it.mark.kind === 'keep' ? ' keep' : '') : ' none'), style: it.mark ? `background:${MARK[it.mark.kind]}` : null, text: String(i + 1) }),
        it.mark ? h('button', { class: 'kindbtn', type: 'button', title: 'Switch between change this and keep this', 'data-fk': `kind-${it.id}`, on: { click: () => { pushHist(); it.mark.kind = it.mark.kind === 'keep' ? 'change' : 'keep'; renderPoints(); } } }, it.mark.kind === 'keep' ? 'Keep this' : 'Change this', h('span', { class: 'kshape', text: ` · ${it.mark.shape}` })) : h('span', { class: 'pt-nomark', text: snap.image ? (it.id === snap.sel ? 'No mark: draw on the frame to add one' : 'No mark') : 'Point' }),
        h('span', { class: 'grow' }),
        it.mark ? h('button', { class: 'btn btn-ghost btn-icon btn-sm', type: 'button', title: 'Remove the mark (keep the point)', 'aria-label': `Remove the mark of point ${i + 1}`, 'data-fk': `unmark-${it.id}`, on: { click: () => { pushHist(); it.mark = null; renderPoints(); } } }, ic('eyeoff', 14)) : null,
        h('button', { class: 'btn btn-ghost btn-icon btn-sm', type: 'button', title: 'Move up', 'aria-label': `Move point ${i + 1} up`, disabled: i === 0, 'data-fk': `up-${it.id}`, on: { click: () => movePoint(it.id, i - 1) } }, ic('up', 14)),
        h('button', { class: 'btn btn-ghost btn-icon btn-sm', type: 'button', title: 'Move down', 'aria-label': `Move point ${i + 1} down`, disabled: i === n - 1, 'data-fk': `down-${it.id}`, on: { click: () => movePoint(it.id, i + 1) } }, ic('down', 14)),
        h('button', { class: 'btn btn-ghost btn-icon btn-sm', type: 'button', title: 'Delete this point', 'aria-label': `Delete point ${i + 1}`, 'data-fk': `del-${it.id}`, on: { click: () => removePoint(it.id) } }, ic('trash', 14))),
      h('div', { class: 'pt-body' },
        h('div', { class: 'chips sm', role: 'group', 'aria-label': `What point ${i + 1} is about` }, TAGS.map(([t, label]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(it.tags.includes(t)), 'data-fk': `tag-${it.id}-${t}`, on: { click: () => { it.tags = it.tags.includes(t) ? it.tags.filter((x) => x !== t) : [...it.tags, t]; renderPoints(); } } }, ic('check', 12), label))),
        h('textarea', { class: 'ta pt-ta', rows: 2, maxlength: L.text, placeholder: it.mark ? (it.mark.kind === 'keep' ? 'What should stay as it is here?' : 'What should change here?') : 'What did you notice?', 'aria-label': `Point ${i + 1}`, 'data-fk': `text-${it.id}`, value: it.text, on: { input: (ev) => { it.text = ev.target.value; namePreview(); } } })))) : h('p', { class: 'sec-hint', text: 'No points yet: add one, or draw on the frame.' })));
    addBtn.disabled = n >= L.items;
  }
  function layoutSnapPic() {
    if (!snap.image || !imgEl || !snap.iw) return;
    const box = spicIn.parentElement;
    const W = box.clientWidth - 36;
    const H = box.clientHeight - 36;
    const s = Math.min(W / snap.iw, H / snap.ih, snap.iw < 640 ? 3 : 1.5);
    imgEl.style.width = `${Math.max(40, Math.floor(snap.iw * s))}px`;
    imgEl.style.height = `${Math.max(30, Math.floor(snap.ih * s))}px`;
    // a small picture (pixel art) drawn large stays crisp where the host shows it that way
    imgEl.style.imageRendering = host.crisp && s > 1.2 ? 'pixelated' : '';
    paintMarks();
  }
  function renderSnap() {
    snapTitle.textContent = snap.edit ? `Edit note ${snap.edit}` : host.title(snap);
    fill(snapEl.querySelector('.st-sub'), host.sub(snap));
    const pic = snapEl.querySelector('.spic');
    if (snap.image) {
      imgEl = h('img', { src: snap.image, alt: 'The frame you snapped', draggable: 'false' });
      imgEl.addEventListener('load', () => {
        if (!snap.iw) {
          snap.iw = imgEl.naturalWidth;
          snap.ih = imgEl.naturalHeight;
        }
        layoutSnapPic();
      });
      fill(spicIn, imgEl, svgEl);
      fill(pic, spicIn);
      // a redraw (a tool or a kind picked) knows the picture's size already: lay it out now, not at its load, so it
      // never shows at its natural size for a moment (a mark drawn in that moment would land off the frame)
      if (snap.iw) layoutSnapPic();
    } else {
      imgEl = null;
      const about = snap.subject && snap.subject.file;
      const why = about ? `This note is about ${about}.` : host.noFrame && (snap.subject || !snap.edit) ? host.noFrame(snap) : snap.edit ? 'This note has no frame.' : 'This note has no picture.';
      fill(pic, h('div', { class: 'spic-none' }, h('span', { class: 'card-ico' }, ic(about ? 'file' : snap.subject ? 'cube' : 'image', 18)), h('p', { text: why })));
    }
    for (const b of toolSeg.querySelectorAll('[data-tool]')) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-tool') === snap.tool));
      b.disabled = !snap.image;
    }
    for (const b of kindSeg.querySelectorAll('[data-kind]')) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-kind') === snap.kind));
      b.disabled = !snap.image;
    }
    nameInput.value = snap.name;
    namePreview();
    renderSnapError();
    renderPoints();
  }
  /** The name field shows the name an unnamed note would get from its words; an example while it has none. */
  function namePreview() {
    const first = snap.items.find((it) => it.text.trim());
    const auto = first ? autoNameText(first.text) : '';
    // one word is no name yet ("Yes…"): the example stays until the words say something
    nameInput.placeholder = auto && /\S\s+\S/.test(auto) ? auto : host.nameExample;
  }
  function renderSnapError() {
    fill(snapErr, snap.error ? h('div', { class: 'callout c-rej', role: 'alert' }, ic('alert', 16), h('div', null, vis(snap.error))) : null);
    snapErr.hidden = !snap.error;
    sendBtn.disabled = snap.sending;
    // where a note goes to the agent with a round, it is saved, not sent
    const label = snap.edit ? 'Save changes' : host.saves ? 'Save note' : 'Send to agent';
    fill(sendBtn, snap.sending ? h('span', { class: 'spin' }) : ic(snap.edit || host.saves ? 'check' : 'send', 16), snap.sending ? (snap.edit || host.saves ? 'Saving…' : 'Sending…') : label, snap.sending ? null : h('span', { class: 'kbd', text: `${MOD} ↵` }));
  }
  async function sendNote() {
    if (!snap.open || snap.sending) return;
    snap.name = nameInput.value;
    const items = snap.items.filter((it) => it.text.trim() || it.mark || it.tags.length);
    // a note on a file may be just "this file"; a note on an item under review says or marks something
    if (!items.some((it) => it.text.trim() || it.mark) && (!snap.subject || host.saves)) {
      snap.error = host.saves ? 'Write what you want kept or changed (or mark the item) first.' : 'Write what you noticed (or mark the frame) first.';
      renderSnapError();
      const ta = pointsBox.querySelector('textarea');
      if (ta) ta.focus();
      return;
    }
    if (!snap.edit && snap.image && snap.image.length > 14_000_000) {
      snap.error = host.tooLarge || 'This snapshot is too large to send.';
      renderSnapError();
      return;
    }
    snap.sending = true;
    snap.error = null;
    renderSnapError();
    const body = new URLSearchParams();
    body.set('token', TOKEN);
    body.set('action', snap.edit ? 'update' : 'note');
    if (snap.edit) body.set('n', String(snap.edit));
    body.set('name', snap.name);
    body.set('items', JSON.stringify(items.map((it) => ({ tags: it.tags, text: it.text, ...(it.mark ? { mark: { kind: it.mark.kind, shape: it.mark.shape, ...(it.mark.shape === 'box' ? { box: it.mark.box } : it.mark.shape === 'pen' ? { points: it.mark.points } : { at: it.mark.at }) } } : {}) }))));
    if (!snap.edit) {
      if (snap.image) body.set('frame', snap.image);
      if (snap.subject) body.set('subject', JSON.stringify(snap.subject));
      body.set('context', JSON.stringify(snap.context || {}));
      // the page's input recording of the moment, when it gave one (the playtest window; a review gives none)
      if (snap.recording) body.set('recording', JSON.stringify(snap.recording));
    }
    const r = await post(body);
    snap.sending = false;
    if (!r.ok) {
      snap.error = r.error;
      renderSnapError();
      return;
    }
    const note = r.json.note;
    const editing = snap.edit;
    // the page takes the note in before the editor closes (closing may end the page: its last screen lists the notes)
    host.onSaved(note || null, editing);
    snap.items = [];
    snap.name = '';
    closeSnap(false);
  }
  function editNote(n) {
    const note = host.notes().find((x) => x.n === n);
    if (!note || snap.open) return;
    const items = note.items.map((it) => ({ tags: it.tags, text: it.text, mark: it.mark ? { kind: it.mark.kind, shape: it.mark.shape, ...(it.mark.shape === 'box' ? { box: it.mark.box } : it.mark.shape === 'pen' ? { points: it.mark.points } : { at: it.mark.at || [it.mark.box[0], it.mark.box[1]] }) } : null }));
    openSnap({ edit: n, image: note.frame ? host.frameUrl(note, true) : null, iw: note.size ? note.size.w : 0, ih: note.size ? note.size.h : 0, name: note.named ? note.name : '', items, subject: note.subject });
  }
  let doomed = null;
  function askDelete(n) {
    doomed = host.notes().find((x) => x.n === n) || null;
    if (!doomed) return;
    fill(deleteSheet, K.sheetHead({ id: 'del-title', title: `Delete note ${n}?`, sub: doomed.name ? `"${doomed.name}"` : null, close: () => deleteSheet.close(), fk: 'del-x' }),
      h('div', { class: 'sheet-body' }, h('p', { style: 'margin:10px 0', text: doomed.status === 'sent' ? 'Your agent has not read it yet, so it never will.' : 'Your agent is told you deleted it and stops working on it.' })),
      h('div', { class: 'sheet-foot' }, h('span', { class: 'grow' }), h('button', { class: 'btn', type: 'button', 'data-fk': 'del-keep', on: { click: () => deleteSheet.close() } }, 'Keep it'), h('button', { class: 'btn btn-danger', type: 'button', on: { click: confirmDelete } }, ic('trash', 15), 'Delete')));
    deleteSheet.showModal();
    // Keep it is the default: Enter never deletes
    deleteSheet.querySelector('[data-fk="del-keep"]').focus();
  }
  async function confirmDelete() {
    deleteSheet.close();
    if (doomed) await removeNote(doomed.n);
  }
  /** Delete note `n` (asked first by the page): the agent is told, the host forgets it, a toast says so. */
  async function removeNote(n) {
    const body = new URLSearchParams();
    body.set('token', TOKEN);
    body.set('action', 'delete');
    body.set('n', String(n));
    const r = await post(body);
    if (!r.ok) {
      toast.show({ text: 'Could not delete it', sub: r.error, icon: 'alert' });
      return;
    }
    host.onDeleted(n);
    toast.show({ text: `Note ${n} deleted`, icon: 'trash', timeout: 2600 });
  }

  const timeOf = (iso) => {
    try {
      return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  };
  const tagWord = (t) => (TAGS.find((x) => x[0] === t) || [t, t])[1];
  function noteCard(n) {
    const st = STATUS[n.status] || STATUS.sent;
    return h('article', { class: 'ncard' + (host.isFresh && host.isFresh(n.n) ? ' fresh' : ''), 'aria-label': `Note ${n.n}`, 'data-n': String(n.n) },
      h('div', { class: 'ncard-top' },
        h('span', { class: 'num', text: String(n.n) }),
        h('span', { class: 'ncard-name', title: n.name, text: n.name || `Note ${n.n}` }),
        h('span', { class: `st s-${n.status}` }, ic(st[1], 12), st[0])),
      h('div', { class: 'ncard-meta' }, h('span', { text: timeOf(n.sentAt) }), n.rev > 1 ? h('span', { text: `· edited ${timeOf(n.editedAt)}` }) : null, h('span', { class: 'grow' }),
        h('button', { class: 'btn btn-ghost btn-icon btn-sm', type: 'button', title: 'Edit this note', 'aria-label': 'Edit', on: { click: () => editNote(n.n) } }, ic('pen', 14)),
        h('button', { class: 'btn btn-ghost btn-icon btn-sm', type: 'button', title: 'Delete this note', 'aria-label': 'Delete', on: { click: () => askDelete(n.n) } }, ic('trash', 14))),
      n.image ? h('button', { class: 'nthumb-btn', type: 'button', title: 'Open it to edit', on: { click: () => editNote(n.n) } }, h('img', { class: 'nthumb', src: host.frameUrl(n, false), alt: `Note ${n.n}`, loading: 'lazy', decoding: 'async' })) : null,
      // what the note is about: the host names it (an item under review, shown on a click), else the file
      (host.subjectChip && host.subjectChip(n)) || (n.subject && n.subject.file ? h('div', { class: 'nfile' }, ic('file', 13), h('span', { text: n.subject.file })) : null),
      host.noteChips ? host.noteChips(n) : null,
      n.edit ? h('div', { class: 'nfile' }, ic('wand', 13), h('span', { text: `Live edits: ${n.edit.changes} ${plural(n.edit.changes, 'change')}${n.edit.files.length ? ` · wrote ${n.edit.files.join(', ')}` : ''}` })) : null,
      n.items.length ? h('ol', { class: 'npts' }, n.items.map((it, i) => h('li', { class: 'npt' },
        h('span', { class: 'mbadge sm' + (it.mark ? (it.mark.kind === 'keep' ? ' keep' : '') : ' none'), style: it.mark ? `background:${MARK[it.mark.kind]}` : null, text: String(i + 1) }),
        h('div', { class: 'npt-body' },
          it.tags.length ? h('div', { class: 'npt-tags' }, it.tags.map((t) => h('span', { class: 'tagp', text: tagWord(t) }))) : null,
          it.text ? h('p', { class: 'ntext' }, vis(it.text, true)) : h('p', { class: 'ntext faint', text: it.mark ? (it.mark.kind === 'keep' ? 'Keep this' : 'Change this') : '(no words)' }))))) : null,
      n.thread.length ? h('div', { class: 'thread' }, n.thread.map((m) => h('div', { class: 'reply' },
        ic(m.status && STATUS[m.status] ? STATUS[m.status][1] : 'chat', 14),
        h('div', { class: 'reply-body' },
          h('div', { class: 'reply-head' }, h('b', { text: 'Agent' }), m.item ? h('span', { class: 'reply-ref', text: `on point ${m.item}` }) : null, m.status && STATUS[m.status] ? h('span', { class: `st s-${m.status}` }, STATUS[m.status][0]) : null, h('span', { class: 'grow' }), h('span', { class: 'reply-time', text: timeOf(m.at) })),
          m.say ? h('div', null, vis(m.say, true)) : null)))) : null);
  }

  // ------------------------------------------------------------------------------------------ the editor's elements
  const snapTitle = h('h2');
  const svgEl = K.sv('svg', { role: 'img', 'aria-label': 'Draw marks on the frame' });
  svgEl.addEventListener('pointerdown', onSvgDown);
  svgEl.addEventListener('pointermove', onSvgMove);
  svgEl.addEventListener('pointerup', onSvgUp);
  svgEl.addEventListener('pointercancel', () => { snap.draft = null; paintMarks(); });
  const spicIn = h('div', { class: 'spic-in' });
  // on a phone the tools fold to icons and "Change" / "Keep" (.slbl, .sthis), so the row fits; the names stay
  const toolSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Mark tool' }, [['box', 'box', 'Box'], ['pen', 'line', 'Pen'], ['pin', 'pin', 'Pin']].map(([t, icon, label]) => h('button', { class: 'seg-btn', type: 'button', 'data-tool': t, 'aria-label': label, title: label, on: { click: () => { snap.tool = t; renderSnap(); } } }, ic(icon, 15), h('span', { class: 'slbl', text: label }))));
  const kindSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Mark meaning' }, [['change', 'Change'], ['keep', 'Keep']].map(([k, label]) => h('button', { class: 'seg-btn', type: 'button', 'data-kind': k, 'aria-label': `${label} this`, on: { click: () => { snap.kind = k; renderSnap(); } } }, h('span', { class: 'mbadge', style: `width:10px;height:10px;margin:0;background:${MARK[k]}` }), h('span', null, label, h('span', { class: 'sthis', text: ' this' })))));
  const undoBtn = h('button', { class: 'tbtn', type: 'button', title: `Undo (${MOD === '⌘' ? '⌘Z' : 'Ctrl+Z'})`, 'aria-label': 'Undo', on: { click: undoMark } }, ic('undo', 16));
  const nameInput = h('input', { class: 'field-input name-input', type: 'text', maxlength: L.name, placeholder: host.nameExample, 'aria-label': 'Name of this note', on: { input: (ev) => { snap.name = ev.target.value; } } });
  const pointsBox = h('div', { class: 'pts' });
  const addBtn = h('button', { class: 'btn btn-sm', type: 'button', title: 'A point without a mark on the frame', on: { click: addPoint } }, ic('plus', 14), 'Add a point');
  const snapErr = h('div', { class: 'serr', hidden: true });
  const sendBtn = h('button', { class: 'btn btn-primary btn-lg grow', type: 'button', on: { click: sendNote } });
  const snapHint = h('span', { class: 'hint wide-only', hidden: true });
  const snapEl = h('div', { class: 'snap', hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Write a note' },
    h('div', { class: 'shead' }, h('span', { class: 'card-ico' }, ic('image', 16)), snapTitle, h('span', { class: 'st-sub' }), h('span', { class: 'grow' }), K.iconBtn('x', 'Close without sending (Esc)', () => closeSnap(true), 'snap-x')),
    h('div', { class: 'sstage' }, h('div', { class: 'tools' }, toolSeg, kindSeg, h('span', { class: 'tsep' }), undoBtn, h('span', { class: 'grow' }), snapHint), h('div', { class: 'spic' })),
    h('div', { class: 'sside' },
      h('div', { class: 'sscroll' },
        h('section', { class: 'sec' }, h('div', { class: 'field-label', text: 'Name' }), nameInput),
        h('section', { class: 'sec' }, h('div', { class: 'sec-head' }, h('div', { class: 'sec-titles' }, h('span', { class: 'sec-title', text: 'Points' })), h('span', { class: 'grow' }), addBtn), pointsBox),
        snapErr),
      h('div', { class: 'sfoot' }, h('button', { class: 'btn btn-lg', type: 'button', on: { click: () => closeSnap(true) } }, 'Cancel'), sendBtn)));

  return {
    snap, el: snapEl, sheets: [deleteSheet, discardSheet], STATUS,
    open: openSnap, close: closeSnap, dirty, undo: undoMark, send: sendNote, edit: editNote, askDelete, remove: removeNote, layout: layoutSnapPic, card: noteCard,
    /** Say why the note cannot be saved any more (the page ended under it). */
    fail(text) {
      snap.error = text;
      renderSnapError();
    },
  };
};
