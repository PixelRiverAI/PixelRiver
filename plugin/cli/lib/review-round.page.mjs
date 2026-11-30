// The round's view, a function whose text ships into the page: review-round.mts registers it as the round kind's
// render (registerReviewKind('round', { render: roundView })) and review-page.mts sends each kind's render by its
// toString(). Node strips a .mts file's types by blanking them with spaces, so a typed function would ship the gaps:
// this one stays JavaScript, typed by review-round.page.d.mts beside it and checked by tsconfig.page.json as page
// code. Its styles (ROUND_CSS) stay in review-round.mts.

/* eslint-disable no-inner-declarations */
/**
 * The round's part of the review page: the verdict buttons and the keep-chips of an X, the marks on the strip, the
 * agent's summary on top of the panel, Send round and its sheet. Browser code, sent as source text; `X` is the
 * shell's parts (./review-page.mts).
 */
export const roundView = function roundView(X) {
  'use strict';
  const { K, S, el, toast } = X;
  const { h, ic, fill, plural } = K;
  const KEEP = S.data.keep || [];
  /** A keep-chip's word: the aspect in one word (its title says the whole of it). */
  const keepWord = (id) => (id === 'hud' ? 'HUD' : id ? id[0].toUpperCase() + id.slice(1) : id);
  let looks = S.data.looks || {};
  let lookBusy = 0;
  let sumOpen = false;
  const lookSeq = {};
  const lookOf = (n) => looks[String(n)] || null;
  const markOf = (n) => (lookOf(n) ? lookOf(n).mark || null : null);
  const latestRound = () => (S.data.rounds.length ? S.data.rounds[S.data.rounds.length - 1] : null);
  const inRound = () => {
    const latest = latestRound();
    return latest ? X.images().filter((im) => im.round === latest.r) : X.images();
  };
  /** A look as a send records it: '' (nothing), 'check', or 'x:<keep,…>'. */
  const lookKey = (l) => (l && l.mark === 'x' ? `x:${[...(l.keep || [])].sort().join(',')}` : l && l.mark === 'check' ? 'check' : '');
  /**
   * What changed since the last send (everything before the first): notes added, edited and deleted, and items whose
   * check or X changed (a check made and cleared again is no change). The last send records what it sent.
   */
  function changes() {
    const last = S.data.lastSend;
    const seen = (last && last.notes) || {};
    const sentLooks = (last && last.looks) || {};
    const out = { added: [], edited: [], deleted: [], looks: [] };
    for (const n of S.notes) {
      const was = seen[String(n.n)];
      if (was === undefined) out.added.push(n.n);
      else if (was !== n.rev) out.edited.push(n.n);
    }
    for (const k of Object.keys(seen)) if (!S.notes.some((x) => x.n === Number(k))) out.deleted.push(Number(k));
    for (const im of X.images()) if (lookKey(lookOf(im.n)) !== (sentLooks[String(im.n)] || '')) out.looks.push(im.n);
    out.count = out.added.length + out.edited.length + out.deleted.length + out.looks.length;
    return out;
  }
  /** Sent, with nothing changed since and no newer round. */
  function isSent() {
    if (!S.data.sends.length || changes().count) return false;
    const r = latestRound();
    return !(r && r.at && S.data.sentAt && Date.parse(r.at) > Date.parse(S.data.sentAt));
  }

  /** Save the owner's check, X or nothing on item n (and an X's keep-chips): shown at once, saved by the server. */
  async function setLook(n, mark, keep = []) {
    const key = String(n);
    const before = looks[key] || null;
    looks[key] = { mark, keep: mark === 'x' ? keep : [], at: new Date().toISOString() };
    const seq = (lookSeq[key] = (lookSeq[key] || 0) + 1);
    lookBusy += 1;
    X.draw();
    const r = await X.post({ action: 'look', n: key, mark: mark || '', keep: (mark === 'x' ? keep : []).join(',') });
    lookBusy -= 1;
    if (seq === lookSeq[key]) {
      if (!r.ok) {
        if (before) looks[key] = before;
        else delete looks[key];
        toast.show({ text: 'That mark was not saved', sub: r.error, icon: 'alert' });
      } else if (r.json.look) looks[key] = r.json.look;
      X.draw();
    }
    return r.ok;
  }
  /** C or X (or their buttons): mark the item shown, or clear the mark when it has that one already. */
  function toggleMark(mark) {
    const im = X.curImage();
    if (!im || X.frozen()) return;
    setLook(im.n, markOf(im.n) === mark ? null : mark, []);
  }
  function toggleKeep(id) {
    const im = X.curImage();
    const look = im && lookOf(im.n);
    if (!look || look.mark !== 'x' || X.frozen()) return;
    const keep = look.keep || [];
    setLook(im.n, 'x', keep.includes(id) ? keep.filter((k) => k !== id) : [...keep, id]);
  }

  // the verdict: the two largest buttons of the page, and under them what an X'd item still keeps
  const vseg = h('div', { class: 'vseg', role: 'group', 'aria-label': 'Your verdict on this item' },
    h('button', { class: 'btn btn-lg v-check', type: 'button', 'data-look': 'check', 'aria-pressed': 'false', title: 'Almost perfect: this is the look (C; again to clear)', on: { click: () => toggleMark('check') } }, ic('check', 16), h('span', { class: 'lbl', text: 'Almost perfect' }), K.kbd('C')),
    h('button', { class: 'btn btn-lg v-x', type: 'button', 'data-look': 'x', 'aria-pressed': 'false', title: 'Not this: nothing wanted from it, except what you keep (X; again to clear)', on: { click: () => toggleMark('x') } }, ic('x', 16), h('span', { class: 'lbl', text: 'Not this' }), K.kbd('X')));
  const keepChips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Still keep' });
  const keepRow = h('div', { class: 'rv-keep', hidden: true }, h('span', { class: 'rv-keep-label', text: 'Still keep:' }), keepChips);
  let actKey = '';
  function act(box, im) {
    if (!vseg.isConnected) fill(box, vseg, keepRow);
    const look = lookOf(im.n);
    const mark = look ? look.mark || null : null;
    const off = X.locked();
    const key = JSON.stringify([im.n, look, off, X.frozen()]);
    if (key === actKey) return;
    actKey = key;
    vseg.hidden = off;
    for (const b of vseg.querySelectorAll('[data-look]')) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-look') === mark));
      b.disabled = X.frozen();
    }
    keepRow.hidden = mark !== 'x' || off;
    if (mark === 'x') K.keepFocus(keepRow, () => fill(keepChips, KEEP.map(([id, label]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String((look.keep || []).includes(id)), 'data-fk': `keep-${id}`, title: `Keep its ${label}`, disabled: X.frozen(), on: { click: () => toggleKeep(id) } }, ic('check', 12), keepWord(id)))));
  }

  /** The agent's summary of a round: what it heard, and what comes next. */
  function summaryCard(sum) {
    const long = sum.text.length > 520 || sum.text.split('\n').length > 8;
    return h('article', { class: 'rsum', 'aria-label': `Your agent's summary of round ${sum.r}` },
      h('div', { class: 'rsum-head' }, h('span', { class: 'card-ico' }, ic('sparkle', 15)),
        h('div', { class: 'rsum-titles' }, h('span', { class: 'eyebrow rsum-title', text: `Round ${sum.r}: your agent's summary` }))),
      h('div', { class: 'rsum-text' + (long && !sumOpen ? ' clamp' : '') }, K.vis(sum.text, true)),
      long ? h('button', { class: 'linkbtn', type: 'button', 'data-fk': 'sum-more', on: { click: () => { sumOpen = !sumOpen; X.draw(); } } }, ic(sumOpen ? 'up' : 'down', 14), sumOpen ? 'Show less' : 'Show all') : null);
  }

  // Send round: a sheet with what goes, the items left unmarked, and a note on the whole round (optional)
  const sheet = X.addSheet(h('dialog', { class: 'sheet sheet-sm', 'aria-labelledby': 'send-title' }));
  sheet.addEventListener('close', () => X.focusStage());
  const sentToast = (json) => ({ text: json && json.round ? `Sent. Your agent has round ${json.round}.` : 'Sent. Your agent has your marks.', icon: 'check', timeout: 8000 });
  function sendRound(note = '') {
    return X.send({ action: 'send', note: String(note || '') }, sentToast);
  }
  function openSheet() {
    if (X.frozen() || S.sending || X.noteOpen()) return;
    const latest = latestRound();
    const ch = changes();
    const checks = ch.looks.filter((n) => markOf(n) === 'check').length;
    const xs = ch.looks.filter((n) => markOf(n) === 'x').length;
    const cleared = ch.looks.length - checks - xs;
    const unmarked = inRound().filter((im) => !markOf(im.n)).length;
    const ta = h('textarea', { class: 'ta', id: 'send-note', rows: 3, maxlength: S.data.limits.sendNote || 2000, placeholder: 'e.g. "Closer: warmer light, and keep the chunky outlines"', 'data-fk': 'send-note' });
    const go = h('button', { class: 'btn btn-primary', type: 'button', 'data-fk': 'send-go' }, ic('send', 15), 'Send round');
    go.addEventListener('click', () => {
      sheet.close();
      sendRound(ta.value);
    });
    ta.addEventListener('keydown', (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
        ev.preventDefault();
        go.click();
      }
    });
    const pill = (n, word, cls = '') => (n ? h('span', { class: `pill ${cls}`.trim() }, h('b', { text: String(n) }), ` ${word}`) : null);
    fill(sheet, K.sheetHead({ id: 'send-title', title: latest ? `Send round ${latest.r} to your agent?` : 'Send to your agent?', sub: S.data.sends.length ? 'It gets what changed since your last send, grouped by item.' : 'It gets every note, check and X, grouped by item.', close: () => sheet.close(), fk: 'send-x' }),
      h('div', { class: 'sheet-body' },
        unmarked ? h('p', { class: 'rsend-unmarked', text: `${unmarked} ${plural(unmarked, 'item')} ${unmarked === 1 ? 'is' : 'are'} unmarked. Your agent reads that as "in between".` }) : null,
        h('div', { class: 'rsend-sum' }, pill(checks, 'almost perfect', 'k-acc'), pill(xs, 'not this', 'k-rej'), pill(ch.added.length, plural(ch.added.length, 'new note')), pill(ch.edited.length, 'edited'), pill(ch.deleted.length, 'deleted'), pill(cleared, plural(cleared, 'mark cleared', 'marks cleared'))),
        h('div', { class: 'field' }, h('label', { class: 'field-label', for: 'send-note' }, 'A note on the whole round', h('span', { class: 'hint', text: 'optional' })), ta)),
      h('div', { class: 'sheet-foot' }, h('span', { class: 'grow' }), h('button', { class: 'btn', type: 'button', 'data-fk': 'send-not-yet', on: { click: () => sheet.close() } }, 'Not yet'), go));
    sheet.showModal();
    requestAnimationFrame(() => (unmarked ? go : ta).focus());
  }
  el.main.addEventListener('click', openSheet);

  return {
    mark: markOf,
    first: () => inRound()[0] || null,
    pills() {
      const marked = inRound().filter((im) => markOf(im.n)).length;
      return marked ? [[marked, 'marked']] : [];
    },
    /** Send round: a plain button until something in the round is marked or noted; then the page's filled button. */
    main() {
      const k = changes().count;
      const sent = isSent();
      return { label: 'Send round', filled: k > 0, title: sent ? 'Your agent has this round. What you change now goes with the next send.' : k ? `Send your agent the ${k} ${plural(k, 'change')} since the last send` : 'Send this round to your agent' };
    },
    act,
    /** The first card of the panel: the agent's summary of the round before (the newest it wrote). */
    panel() {
      const sums = S.data.summaries;
      return sums.length ? summaryCard(sums[sums.length - 1]) : null;
    },
    key(k) {
      if (k !== 'c' && k !== 'x') return false;
      toggleMark(k === 'c' ? 'check' : 'x');
      return true;
    },
    keys: [[['C'], 'Almost perfect: check the item (again: clear it)'], [['X'], 'Not this: cross the item out (again: clear it)']],
    /** A poll's view: the marks (unless one is saving), a new round's items, a new summary. */
    apply(prev, next, fresh) {
      if (!lookBusy) looks = next.looks || {};
      const lastOf = (d) => (d.summaries.length ? d.summaries[d.summaries.length - 1] : null);
      const sum = lastOf(next);
      const newSum = Boolean(sum) && JSON.stringify(sum) !== JSON.stringify(lastOf(prev));
      if (fresh.length) toast.show({ text: `Round ${fresh[0].round}: ${fresh.length} new ${plural(fresh.length, 'item')}`, sub: 'Check, X and note them, then send the round.', icon: 'image', timeout: 8000 });
      if (newSum) {
        sumOpen = false;
        if (!fresh.length) toast.show({ text: `Your agent's summary of round ${sum.r}`, sub: 'It is the first card of the notes.', icon: 'sparkle', timeout: 8000 });
      }
    },
    hooks: () => ({ looks: () => JSON.parse(JSON.stringify(looks)), changes: () => changes(), sent: () => isSent(), send: (note = '') => sendRound(note), openSend: () => openSheet() }),
  };
};
