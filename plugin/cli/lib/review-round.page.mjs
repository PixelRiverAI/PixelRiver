// The round's view, a function whose text ships into the page: review-round.mts registers it as the round kind's
// render (registerReviewKind('round', { render: roundView })) and review-page.mts sends each kind's render by its
// toString(). Node strips a .mts file's types by blanking them with spaces, so a typed function would ship the gaps:
// this one stays JavaScript, typed by review-round.page.d.mts beside it and checked by tsconfig.page.json as page
// code. Its styles (ROUND_CSS) stay in review-round.mts.

// The same snapshot on the page and at submit time. A mark changed away and back still has a new timestamp.
export const roundStamp = function roundStamp(session, round, lastSend, looks, notes, identity) {
  return JSON.stringify([session, round, lastSend, identity, Object.entries(looks).map(([n, l]) => [n, l.at, l.mark, l.keep]), notes.map((n) => [n.n, n.rev ?? 1])]);
};

/* eslint-disable no-inner-declarations */
/**
 * The round's part of the review page: the verdict buttons and the keep-chips of an X, the marks on the strip, the
 * agent's summary on top of the panel, Send round and its sheet. Browser code, sent as source text; `X` is the
 * shell's parts (./review-page.mts).
 */
export const roundView = function roundView(X, uses) {
  'use strict';
  const { stamp } = uses;
  const { K, S, el, toast } = X;
  const { h, ic, fill, plural } = K;
  const KEEP = S.data.keep || [];
  /** A keep-chip's word: the aspect in one word (its title says the whole of it). */
  const keepWord = (id) => (id === 'hud' ? 'HUD' : id ? id[0].toUpperCase() + id.slice(1) : id);
  let looks = S.data.looks || {};
  const writing = new Set();
  let sumOpen = false;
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
    if (!S.data.lastSend || changes().count) return false;
    const r = latestRound();
    if (S.data.lastSend.round !== undefined) return r?.r === S.data.lastSend.round;
    return !(r && r.at && S.data.sentAt && Date.parse(r.at) > Date.parse(S.data.sentAt));
  }

  /** Save the owner's check, X or nothing on item n (and an X's keep-chips): shown at once, saved by the server. */
  async function setLook(n, mark, keep = []) {
    const key = String(n);
    let saved = looks[key] || null;
    looks[key] = { mark, keep: mark === 'x' ? keep : [], at: new Date().toISOString() };
    X.draw();
    // A rapid reversal or a second chip must land last. While this item is saving, show the latest choice
    // immediately and let the writer send it next. Other items can still save in parallel.
    if (writing.has(key)) return;
    writing.add(key);
    // Returning to Studio does not cancel a choice made before leaving. The shell still posts to this session.
    for (;;) {
      const choice = looks[key];
      const r = await X.post({ action: 'look', n: key, mark: choice.mark || '', keep: choice.keep.join(',') });
      if (r.ok) saved = r.json.look;
      if (choice !== looks[key]) continue;
      if (!r.ok && !S.over) {
        toast.show({ text: 'Couldn’t confirm that mark', sub: r.error, icon: 'alert' });
      }
      if (saved) looks[key] = saved;
      else delete looks[key];
      break;
    }
    writing.delete(key);
    if (!S.over) X.draw();
  }
  /** C or X (or their buttons): mark the item shown, or clear the mark when it has that one already. */
  function toggleMark(mark) {
    const im = X.curImage();
    if (!im || X.frozen()) return;
    if (S.flipB) {
      back.focus();
      return;
    }
    const keep = lookOf(im.n)?.keep || [];
    const clear = markOf(im.n) === mark;
    if (keep.length) toast.show({ text: 'Still keep cleared', sub: keep.map(keepWord).join(', '), icon: 'info' });
    else if (clear) X.say('Verdict cleared.');
    setLook(im.n, clear ? null : mark, []);
  }
  function toggleKeep(id) {
    const im = X.curImage();
    const look = im && lookOf(im.n);
    if (!look || look.mark !== 'x' || S.flipB || X.frozen()) return;
    const keep = look.keep || [];
    setLook(im.n, 'x', keep.includes(id) ? keep.filter((k) => k !== id) : [...keep, id]);
  }

  // the verdict: the two largest buttons of the page, and under them what an X'd item still keeps
  const vseg = h('div', { class: 'vseg', role: 'group', 'aria-label': 'Your verdict on this item' },
    h('button', { class: 'btn btn-lg v-check', type: 'button', 'data-look': 'check', 'aria-pressed': 'false', title: 'Almost perfect: this is the look (C; again to clear)', on: { click: () => toggleMark('check') } }, ic('check', 16), h('span', { class: 'lbl', text: 'Almost perfect' }), K.kbd('C')),
    h('button', { class: 'btn btn-lg v-x', type: 'button', 'data-look': 'x', 'aria-pressed': 'false', title: 'Not this: nothing wanted from it, except what you keep (X; again to clear)', on: { click: () => toggleMark('x') } }, ic('x', 16), h('span', { class: 'lbl', text: 'Not this' }), K.kbd('X')));
  const keepChips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Still keep' });
  const keepRow = h('div', { class: 'rv-keep', hidden: true }, h('span', { class: 'rv-keep-label', text: 'Still keep:' }), keepChips);
  const back = h('button', { class: 'btn btn-lg rv-back', type: 'button', 'data-fk': 'return-image', on: { click: () => {
    X.show(S.cur);
    X.focusStage();
  } } });
  const verdict = h('div', { class: 'rv-verdict' }, vseg, back);
  let actKey = '';
  function act(box, im) {
    if (!vseg.isConnected) fill(box, verdict, keepRow);
    const look = lookOf(im.n);
    const mark = look ? look.mark || null : null;
    const off = X.locked();
    const key = JSON.stringify([im.n, look, off, X.frozen(), S.flipB]);
    if (key === actKey) return;
    actKey = key;
    back.hidden = !S.flipB;
    if (S.flipB) fill(back, ic('flip', 16), `Back to image ${im.n}`, K.kbd('Space'));
    vseg.hidden = off;
    vseg.inert = S.flipB;
    vseg.style.visibility = S.flipB ? 'hidden' : '';
    verdict.hidden = off && !S.flipB;
    for (const b of vseg.querySelectorAll('[data-look]')) {
      const pressed = b.getAttribute('data-look') === mark;
      b.setAttribute('aria-pressed', String(pressed));
      const label = b.getAttribute('data-look') === 'check' ? 'Almost perfect' : 'Not this';
      b.setAttribute('aria-label', pressed ? `${label}, press again to clear` : label);
      b.disabled = X.frozen();
    }
    // Keep the stage aligned while flipping. The concealed item's chips take no input.
    keepRow.hidden = mark !== 'x' || off;
    keepRow.inert = S.flipB;
    keepRow.style.visibility = S.flipB ? 'hidden' : '';
    if (mark === 'x') K.keepFocus(keepRow, () => fill(keepChips, KEEP.map(([id, label]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String((look.keep || []).includes(id)), 'data-fk': `keep-${id}`, title: `Keep its ${label}`, disabled: X.frozen(), on: { click: () => toggleKeep(id) } }, ic('check', 12), keepWord(id)))));
  }

  /** The agent's summary of a round: what it heard, and what comes next. */
  function summaryCard(sum) {
    const long = sum.text.length > 520 || sum.text.split('\n').length > 8;
    return h('article', { class: 'rsum', 'aria-label': `Your agent's summary of round ${sum.r}` },
      h('div', { class: 'rsum-head' }, h('span', { class: 'card-ico' }, ic('sparkle', 15)),
        h('div', { class: 'rsum-titles' }, h('span', { class: 'eyebrow rsum-title', text: `Round ${sum.r}: your agent's summary` }))),
      h('div', { class: 'rsum-text' + (long && !sumOpen ? ' clamp' : '') }, K.rich(sum.text)),
      long ? h('button', { class: 'linkbtn', type: 'button', 'data-fk': 'sum-more', on: { click: () => { sumOpen = !sumOpen; X.draw(); } } }, ic(sumOpen ? 'up' : 'down', 14), sumOpen ? 'Show less' : 'Show all') : null);
  }

  // Send round: a sheet with what goes, the items left unmarked, and a note on the whole round (optional)
  const sheet = X.addSheet(h('dialog', { class: 'sheet rsend', 'aria-labelledby': 'send-title', 'aria-describedby': 'send-summary' }));
  const scope = () => JSON.stringify([S.data.session, latestRound()?.r, S.data.sends.at(-1)]);
  const snapshot = () => stamp(S.data.session, latestRound()?.r, S.data.sends.at(-1), looks, S.notes, S.data.identity);
  let draft = '';
  let draftScope = '';
  let draftRound = latestRound()?.r;
  const earlier = new Map();
  let checkSheet = () => {};
  sheet.addEventListener('close', () => {
    if (sheet.open || S.over) return;
    checkSheet = () => {};
    if (!el.main.hidden && !el.main.disabled) el.main.focus();
    else X.focusStage();
  });
  const sameRound = () => Boolean(S.data.lastSend?.round && S.data.lastSend.round === latestRound()?.r);
  function sendRound(note = '', expected = snapshot(), replace = 0) {
    if (S.saving || expected !== snapshot()) return false;
    const request = crypto.randomUUID();
    const round = latestRound()?.r;
    const again = sameRound();
    const sentToast = () => ({ text: round ? `Round ${round}${again ? ' changes' : ''} sent` : 'Review sent', icon: 'check', timeout: 4800 });
    return X.send({ action: 'send', note: String(note || ''), stamp: expected, request, ...(replace ? { replaceLegacy: String(replace) } : {}) }, sentToast, '',
      () => S.data.lastSend?.request === request ? { round } : null);
  }
  function openSheet() {
    if (X.frozen() || S.sending || X.noteOpen() || S.saving || sheet.open) return;
    const latest = latestRound();
    const expected = snapshot();
    const legacy = S.data.legacy;
    const warning = legacy ? [
      `Studio can’t verify ${legacy.count} earlier ${plural(legacy.count, 'send')}.`,
      'Replace pending feedback with the version shown here.',
      legacy.overalls ? `${legacy.overalls} earlier round ${plural(legacy.overalls, 'note')} will stay on disk, outside this replacement.` : '',
    ].filter(Boolean).join(' ') : '';
    if (draftScope !== scope()) {
      if (draft.trim()) earlier.set(draftScope, { text: draft, round: draftRound });
      draftScope = scope();
      draftRound = latest?.r;
      draft = '';
      S.unsent = null;
    }
    const ch = changes();
    const changedNotes = new Set([...ch.added, ...ch.edited]);
    const earlierChanges = latest && latest.r > 1 && X.images().some(im => im.round < latest.r &&
      (ch.looks.includes(im.n) || X.notesOn(im.n).some(n => changedNotes.has(n.n))));
    const checks = ch.looks.filter((n) => markOf(n) === 'check').length;
    const xs = ch.looks.filter((n) => markOf(n) === 'x').length;
    const cleared = ch.looks.length - checks - xs;
    const unmarked = inRound().filter((im) => !markOf(im.n)).length;
    const ta = h('textarea', { class: 'ta', id: 'send-note', rows: 3, maxlength: S.data.limits.sendNote || 2000, value: draft, 'data-fk': 'send-note' });
    ta.addEventListener('input', () => { draft = ta.value; });
    const go = h('button', { class: 'btn btn-primary', type: 'button', 'data-fk': 'send-go' });
    const back = h('button', { class: 'btn', type: 'button', 'data-fk': 'send-not-yet', on: { click: () => sheet.close() } }, 'Back');
    const error = h('div', { class: 'callout c-rej rsend-error', role: 'alert', hidden: true });
    const sub = [`${ch.count} ${plural(ch.count, 'change')}${S.data.lastSend ? ' since your last send' : ''}`, earlierChanges ? 'Includes earlier rounds' : ''].filter(Boolean).join(' · ');
    const heading = K.sheetHead({ id: 'send-title', title: legacy ? 'Replace pending feedback?' : latest ? `Send round ${latest.r} to your agent?` : 'Send to your agent?', sub, close: () => sheet.close(), fk: 'send-x' });
    checkSheet = () => {
      const stale = expected !== snapshot() || legacy?.through !== S.data.legacy?.through || X.frozen();
      const changed = draft && draftScope !== scope()
        ? 'The review changed. Go back to check it. Your note will stay under Earlier drafts.'
        : 'The review changed. Go back and check the round before sending.';
      const why = stale ? X.off() || S.data.locked || changed : S.unsent?.why;
      back.textContent = S.sending ? 'Hide' : 'Back';
      heading.querySelector('[data-fk="send-x"]')?.toggleAttribute('hidden', S.sending);
      go.disabled = S.sending || stale;
      go.classList.toggle('is-busy', S.sending);
      fill(go, S.sending ? null : ic('send', 15), S.sending ? 'Sending' : legacy ? 'Replace and send' : S.unsent && !stale ? 'Retry' : 'Send');
      ta.readOnly = S.sending;
      error.hidden = !why || S.sending;
      if (!error.hidden && error.textContent !== why) {
        fill(error, ic('alert-circle', 16), h('span', { text: why }));
        error.scrollIntoView({ block: 'nearest' });
      }
    };
    go.addEventListener('keydown', (ev) => {
      if (ev.repeat && ev.key === 'Enter') ev.preventDefault();
    });
    go.addEventListener('click', async () => {
      if (go.disabled || S.sending) return;
      draft = ta.value;
      const pending = sendRound(draft, expected, legacy?.through);
      checkSheet();
      if (await pending || S.over) return;
      if (sheet.open) {
        checkSheet();
        (go.disabled ? back : go).focus();
      } else if (S.unsent) X.say(S.unsent.why);
    });
    ta.addEventListener('keydown', (ev) => {
      if (ev.repeat && ev.key === 'Enter') {
        ev.preventDefault();
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
        ev.preventDefault();
        if (ev.isComposing) return;
        if (legacy) go.focus();
        else go.click();
      }
    });
    const pill = (n, word, cls = '') => (n ? h('span', { class: `pill ${cls}`.trim() }, h('b', { text: String(n) }), ` ${word}`) : null);
    const drafts = earlier.size ? h('details', { class: 'rsend-drafts' },
      h('summary', { text: 'Earlier drafts · not included' }),
      [...earlier.values()].reverse().map((v) => h('label', { class: 'field' }, h('span', { class: 'field-label', text: `Round ${v.round}` }),
        h('textarea', { class: 'ta', rows: 2, readOnly: true, value: v.text })))) : null;
    if (drafts) drafts.addEventListener('toggle', () => {
      if (drafts.open) drafts.scrollIntoView({ block: 'nearest' });
    });
    fill(sheet, heading,
      h('div', { class: 'sheet-body' },
        h('div', { id: 'send-summary' },
          warning ? h('p', { class: 'rsend-unmarked', text: warning }) : null,
          h('div', { class: 'rsend-sum' }, pill(checks, 'almost perfect', 'k-acc'), pill(xs, 'not this', 'k-rej'), pill(ch.added.length, plural(ch.added.length, 'new note')), pill(ch.edited.length, 'edited'), pill(ch.deleted.length, 'deleted'), pill(cleared, plural(cleared, 'mark cleared', 'marks cleared'))),
          unmarked ? h('p', { class: 'rsend-unmarked', text: `${unmarked} unmarked ${plural(unmarked, 'item')} ${unmarked === 1 ? 'counts' : 'count'} as “in between”.` }) : null),
        h('div', { class: 'field' }, h('label', { class: 'field-label', for: 'send-note' }, 'Round note', h('span', { class: 'hint', text: 'optional' })), ta),
        drafts, error),
      h('div', { class: 'sheet-foot' }, h('span', { class: 'grow' }), back, go));
    checkSheet();
    sheet.showModal();
    if (!legacy && matchMedia('(pointer:fine)').matches) ta.focus();
    else back.focus();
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
      if (sheet.open) checkSheet();
      if (S.saving) return { label: 'Send round', disabled: true, title: 'Waiting for your marks and notes to save' };
      if (S.data.legacy) return { label: 'Review pending send', filled: true };
      if (S.unsent && draftScope === scope()) return { label: 'Review & retry', filled: true };
      const k = changes().count;
      const sent = isSent();
      return { label: k && sameRound() ? 'Send changes' : 'Send round', filled: k > 0, title: sent ? 'Sent. Further edits go with your next send.' : k ? `Send ${k} ${plural(k, 'change')} to your agent` : 'Send this round to your agent' };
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
    /** A poll's view: the marks, a new round's items, a new summary. */
    apply(prev, next, fresh) {
      looks = next.looks || {};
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
