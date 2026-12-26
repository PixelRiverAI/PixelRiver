// The notes panel's browser code (./notes-panel.mts ships it): the right panel a page with notes shows beside its
// stage, the same on every such page. Its shell (the tab row, the panes, the foot with Note), the notes list (the order,
// the not-listening banner, the empty state) and a note's card. The page gives it data and callbacks: what a card's
// meta line says, which actions it has, what a reply links to, how an answer is sent; nothing here knows what a note is
// about. Sent as source text inside a page's one script and run with the review kit; plain JavaScript because its text
// ships as it stands (Node blanks a .mts file's types with spaces); typed by ./notes-panel.page.d.mts and checked by
// tsconfig.page.json.

/**
 * The notes panel's parts, for the review kit `K`. Making them touches no page, so its order and shape rules run in
 * Node too.
 */
export const notesPanel = function notesPanel(K) {
  'use strict';
  const { h, fill, ic, vis } = K;

  // ------------------------------------------------------------------------------------- the order and the pictures
  const ms = (iso) => {
    const t = Date.parse(String(iso || ''));
    return Number.isFinite(t) ? t : 0;
  };
  /** When a note last moved: the later of when it was sent and the agent's last reply. */
  function lastActivity(note) {
    let t = ms(note.sentAt);
    for (const m of note.thread || []) t = Math.max(t, ms(m.at));
    return t;
  }
  /** The notes, the one that moved last on top; at the same moment the higher number first. */
  function order(notes) {
    return notes.map((note) => ({ note, t: lastActivity(note) })).sort((a, b) => b.t - a.t || b.note.n - a.note.n).map((x) => x.note);
  }
  /**
   * The box of a card's picture, by the picture's size: a wide frame (4:3 or wider, 320 px or more across) keeps the
   * 16:9 box, or its own shape when it is wider still (at most 21:9), so the whole frame shows; a square, tall or small
   * picture gets a short 5:2 box it is fitted into, so a card and its reply fit in the panel, drawn crisp when it is
   * small. A picture of no known size gets the 16:9 box.
   */
  function thumbShape(w, hh) {
    if (!(w > 0 && hh > 0)) return { ratio: 16 / 9, crisp: false };
    const r = w / hh;
    if (r >= 4 / 3 && w >= 320) return { ratio: Math.min(Math.max(r, 16 / 9), 21 / 9), crisp: false };
    return { ratio: 5 / 2, crisp: Math.max(w, hh) <= 256 };
  }

  // --------------------------------------------------------------------------------------------------- the shell
  /**
   * The panel: the tab row (one tab stop: the arrows, Home and End move along it and open the tab they reach), the
   * panes the page adds (each scrolls on its own), and the foot. `onTab(id)` is called for a tab clicked or reached,
   * the open one too (a page may show that tab's start again).
   */
  function shell({ name, label, tabsLabel, onTab }) {
    const row = h('div', { class: 'ptabs', role: 'tablist', 'aria-label': tabsLabel });
    const bar = h('div', { class: 'itabs' }, row);
    const foot = h('div', { class: 'insp-foot' });
    const el = h('aside', { class: 'insp npanel', 'aria-label': label }, bar, foot);
    /** The panes, each with the tabs it shows. */
    const panes = [];
    let tabs = [];
    let on = null;
    const tabId = (id) => `${name}-tab-${id}`;
    row.addEventListener('keydown', (ev) => {
      const d = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity }[ev.key];
      if (!d || !tabs.length) return;
      const at = tabs.findIndex((t) => t.id === (document.activeElement && document.activeElement.getAttribute('data-tab')));
      const i = at >= 0 ? at : Math.max(0, tabs.findIndex((t) => t.id === on));
      ev.preventDefault();
      ev.stopPropagation();
      const j = d === -Infinity ? 0 : d === Infinity ? tabs.length - 1 : (i + d + tabs.length) % tabs.length;
      const id = tabs[j].id;
      onTab(id);
      const b = row.querySelector(`[data-tab="${CSS.escape(id)}"]`);
      if (b instanceof HTMLElement) b.focus();
    });
    /**
     * Draw the tabs, `current` open: each its label, its count (none at 0) and its badges (a tone and the words a
     * screen reader says for it).
     */
    function drawTabs(list, current) {
      tabs = list;
      on = current;
      K.keepFocus(row, () => fill(row, list.map((t) => {
        const pane = panes.find((p) => p.ids.includes(t.id));
        const badges = t.badges || [];
        return h('button', {
          class: 'ptab', type: 'button', role: 'tab', id: tabId(t.id), 'data-tab': t.id, 'data-fk': `ptab-${t.id}`, 'aria-selected': String(t.id === current), tabindex: t.id === current ? '0' : '-1',
          'aria-controls': pane ? pane.el.id : null,
          'aria-label': [t.label, t.n ? String(t.n) : null, badges.length ? `(${badges.map((b) => b.word).join(', ')})` : null].filter(Boolean).join(' '), title: t.title || null,
          on: { click: () => onTab(t.id) },
        }, h('span', { class: 'ptab-label', text: t.label }), t.n ? h('span', { class: 'ptab-n', 'aria-hidden': 'true', text: String(t.n) }) : null, badges.map((b) => h('span', { class: `sbadge ${b.tone || ''}`.trim(), 'aria-hidden': 'true', text: b.text })));
      })));
      for (const p of panes) if (p.ids.includes(current)) p.el.setAttribute('aria-labelledby', tabId(current));
    }
    /** A pane for these tabs (its id the page's, else one of the panel's), put before the foot: the part of the panel that scrolls. */
    function pane(ids, id) {
      const p = { ids, el: h('div', { class: 'ipane', role: 'tabpanel', id: id || `${name}-pane-${panes.length}` }) };
      panes.push(p);
      el.insertBefore(p.el, foot);
      return p.el;
    }
    /** Focus the open tab. */
    function focusTab() {
      const t = row.querySelector('[aria-selected="true"]');
      if (t instanceof HTMLElement) t.focus();
    }
    return { el, bar, row, foot, drawTabs, pane, focusTab };
  }
  /**
   * The foot's Note button: an image, the word and its key (`keyLabel` as the page shows it, `key` for assistive tech).
   * It is the page's one filled button until the page fills another (notePrimary).
   */
  function noteButton({ key, keyLabel, title, onClick, fk }) {
    return h('button', { class: 'btn btn-lg btn-primary', type: 'button', 'aria-label': 'Note', 'aria-keyshortcuts': key, title, 'data-fk': fk || 'note-btn', on: { click: () => onClick() } }, ic('image', 16), h('span', { class: 'lbl', text: 'Note' }), K.kbd(keyLabel || key));
  }
  /** Note filled (`on`), or quiet while the page's main action is another button (a reload, an approval). */
  const notePrimary = (btn, on) => btn.classList.toggle('btn-primary', Boolean(on));
  /** A card's actions, worded the same on every page: Edit (where the page can edit a note) and Delete. */
  const editAction = ({ n, onClick, fk }) => ({ icon: 'pen', label: `Edit note ${n}`, title: 'Edit this note', fk: fk || `note-edit-${n}`, onClick });
  const deleteAction = ({ n, onClick, fk }) => ({ icon: 'trash', label: `Delete note ${n}`, title: 'Delete this note', fk: fk || `note-del-${n}`, onClick });
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const two = (n) => String(n).padStart(2, '0');
  /**
   * A time as a card and a reply say it, on every page: `today 13:48`, `yesterday 09:05`, `2 Dec 13:48` (the year added
   * when it is not this one); '' for one that does not read. `now` is the page's clock (ms).
   */
  function time(iso, now) {
    const t = Date.parse(String(iso || ''));
    if (!Number.isFinite(t)) return '';
    const d = new Date(t);
    const n = new Date(now);
    const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const days = Math.round((day(n) - day(d)) / 86400000);
    const hm = two(d.getHours()) + ':' + two(d.getMinutes());
    return (days === 0 ? 'today' : days === 1 ? 'yesterday' : d.getDate() + ' ' + MONTHS[d.getMonth()] + (d.getFullYear() !== n.getFullYear() ? ' ' + d.getFullYear() : '')) + ' ' + hm;
  }
  /** A time whole, in local time (`2026-12-08 14:02`); '' when it does not read. */
  const whole = (iso) => {
    const d = new Date(Date.parse(String(iso || '')));
    return Number.isFinite(d.getTime()) ? d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()) : '';
  };
  /**
   * A card's time, the same on every page: when it was sent (`today 13:48`), or for a note edited since (revision 2 on)
   * when it was edited (`edited today 14:02`); both whole in its tooltip.
   */
  const stamp = (sentAt, rev, editedAt, now) => h('span', {
    class: 'nstamp', title: 'Sent ' + whole(sentAt) + (rev > 1 ? ', edited ' + whole(editedAt) : ''),
    text: rev > 1 ? 'edited ' + time(editedAt, now) : time(sentAt, now),
  });
  /**
   * A reply's mark beside its state, the same on every page: `before edit` for a reply on an earlier revision of the
   * note, then `more` (Play's `on point 2`); null when there is neither.
   */
  const replyRef = (rev, noteRev, more) => [(rev || 1) < (noteRev || 1) ? 'before edit' : null, more || null].filter(Boolean).join(' · ') || null;

  // ----------------------------------------------------------------------------------------------- the notes list
  /** Whether the banner's help is open, kept while the list is drawn again. */
  let helpOpen = false;
  let uid = 0;
  /**
   * The banner over the notes while no session of the agent listens: one line, its help (why) under it, opened from the
   * line and closed at first; then, always open, what to type in the agent's chat (`say`) with a Copy button (where the
   * browser refuses the clipboard, the words are selected for a copy by hand), after `lead` (by default "Tell your agent
   * in its chat:"). `tone` 'info' is a banner with nothing wrong in it (the agent is busy and the notes reach it).
   */
  function banner({ words, help, say, lead, tone }) {
    const cls = tone === 'info' ? 'callout c-info nunheard' : 'callout c-warn nunheard';
    const id = `np-help-${++uid}`;
    const more = h('p', { class: 'nunheard-help', id, hidden: !helpOpen }, help);
    const line = h('button', {
      class: 'nunheard-line', type: 'button', 'aria-expanded': String(helpOpen), 'aria-controls': id, 'data-fk': 'unheard-help',
      on: { click: () => {
        helpOpen = !helpOpen;
        line.setAttribute('aria-expanded', String(helpOpen));
        more.hidden = !helpOpen;
      } },
    }, ic(tone === 'info' ? 'clock' : 'alert', 15), h('b', { text: words }), ic('chev', 14, 'chev'));
    if (!say) return h('div', { class: cls, role: 'status' }, line, more);
    const phrase = h('span', { text: say });
    const copy = h('button', {
      class: 'btn btn-sm nunheard-copy', type: 'button', 'data-fk': 'unheard-copy', title: 'Copy these words, then paste them in your agent\'s chat',
      on: { click: async () => {
        try {
          await navigator.clipboard.writeText(say);
          copy.textContent = 'Copied';
          setTimeout(() => { copy.textContent = 'Copy message'; }, 2000);
        } catch {
          const pick = document.createRange();
          pick.selectNodeContents(phrase);
          getSelection()?.removeAllRanges();
          getSelection()?.addRange(pick);
        }
      } },
    }, 'Copy message');
    const tell = h('p', { class: 'nunheard-say' }, h('span', { text: lead || 'Tell your agent in its chat:' }), h('b', { class: 'nunheard-phrase' }, '“', phrase, '”'), copy);
    return h('div', { class: cls, role: 'status' }, line, more, tell);
  }
  /** Before the first note: a picture mark, what a note is (when the page says it) and the keys. */
  function empty({ say, keys }) {
    return h('div', { class: 'nfirst' },
      h('span', { class: 'card-ico', 'aria-hidden': 'true' }, ic('image', 18)),
      say ? h('p', { class: 'nfirst-say', text: say }) : null,
      keys && keys.length ? h('p', { class: 'nfirst-keys keyhint' }, keys.map(([k, what]) => h('span', null, K.kbd(k), what || null))) : null);
  }
  /** Draw the list into `box`: the banner, then the cards, or the empty state. The focus stays where it was. */
  function draw(box, { cards, banner: over, empty: none }) {
    K.keepFocus(box, () => fill(box, over || null, cards.length ? h('div', { class: 'nlist' }, cards) : none || null));
  }

  // ---------------------------------------------------------------------------------------------------- the card
  const joinMeta = (parts) => parts.filter((p) => p !== null && p !== undefined && p !== '').flatMap((p, i) => (i ? [' · ', p] : [p]));
  const shapeStyle = (shape) => `aspect-ratio:${shape.ratio.toFixed(4)}${shape.crisp ? ';image-rendering:pixelated' : ''}`;
  /** A card's picture in its box; one whose size the page does not know takes its box from the picture once it loads. */
  function thumb(im) {
    const known = im.w > 0 && im.h > 0;
    const pic = h('img', { class: 'nthumb', src: im.src, alt: im.alt, loading: 'lazy', decoding: 'async', style: shapeStyle(thumbShape(im.w, im.h)) });
    if (!known) pic.addEventListener('load', () => pic.setAttribute('style', shapeStyle(thumbShape(pic.naturalWidth, pic.naturalHeight))), { once: true });
    return im.onOpen ? h('button', { class: 'nthumb-btn', type: 'button', title: im.title || null, on: { click: () => im.onOpen() } }, pic) : pic;
  }
  function reply(m) {
    return h('div', { class: 'reply' + (m.who === 'you' ? ' mine' : ''), 'data-reply': m.state ? m.state.cls : null },
      ic(m.icon || (m.who === 'you' ? 'message' : 'chat'), 14),
      h('div', { class: 'reply-body' },
        h('div', { class: 'reply-head' }, h('b', { text: m.who === 'you' ? 'You' : 'Agent' }), m.ref ? h('span', { class: 'reply-ref', text: m.ref }) : null, m.state ? h('span', { class: `st s-${m.state.cls}`, text: m.state.words }) : null, h('span', { class: 'grow' }), m.time ? h('span', { class: 'reply-time', title: m.title || null, text: m.time }) : null),
        m.say || m.link ? h('div', { class: 'reply-say' }, m.say ? vis(m.say, true) : null, m.link ? [m.say ? ' ' : null, m.link] : null) : null));
  }
  function answer(n, a) {
    const ta = h('textarea', {
      class: 'ta', rows: '1', maxlength: a.max ? String(a.max) : null, placeholder: a.placeholder || 'Answer…', 'aria-label': a.label, 'data-fk': `answer-${n}`, 'data-answer': String(n), value: a.value || '',
      on: {
        input: (ev) => a.onInput(ev.target.value),
        keydown: (ev) => {
          if (ev.key !== 'Enter' || ev.shiftKey || ev.isComposing) return;
          ev.preventDefault();
          a.onSend();
        },
      },
    });
    const send = h('button', { class: 'btn btn-sm btn-icon', type: 'button', title: 'Send your answer (Enter)', 'aria-label': a.sendLabel, disabled: Boolean(a.busy), on: { click: () => a.onSend() } }, a.busy ? h('span', { class: 'spin' }) : ic('send', 14));
    return h('div', { class: 'nanswer' }, ta, send);
  }
  /**
   * A note's card. Two columns from top to bottom: the number column (the note's number, each point's mark, a line's
   * icon, a reply's icon) and the text column (the name, the meta line, the words); the picture, the replies and the
   * answer field span both. The state and the actions share the right edge.
   */
  function card(s) {
    const points = s.points || [];
    const replies = s.replies || [];
    return h('article', { class: 'ncard np-card' + (s.fresh ? ' fresh' : ''), 'aria-label': s.label || `Note ${s.n}`, 'data-n': String(s.n), ...(s.attrs || {}) },
      h('div', { class: 'ncard-top' },
        h('span', { class: 'num', text: String(s.n) }),
        h('span', { class: 'ncard-name', title: s.name, text: s.name }),
        h('span', { class: `st s-${s.state.cls}`, title: s.state.long || null }, ic(s.state.icon, 12), s.state.words),
        h('div', { class: 'ncard-meta' },
          h('span', { class: 'nmeta' }, joinMeta(s.meta || [])),
          (s.actions || []).map((a) => h('button', { class: 'btn btn-ghost btn-icon btn-sm', type: 'button', title: a.title, 'aria-label': a.label, 'data-fk': a.fk || null, on: { click: () => a.onClick() } }, ic(a.icon, 14))))),
      s.image ? thumb(s.image) : null,
      (s.lines || []).map((l) => h('div', { class: 'nfile', title: l.title || null }, ic(l.icon, 13), h('span', { text: l.text }))),
      points.length ? h('ol', { class: 'npts' }, points.map((p) => h('li', { class: 'npt' },
        h('span', { class: 'mbadge' + (p.kind === 'keep' ? ' keep' : p.kind ? '' : ' none'), style: p.ink ? `background:${p.ink}` : null, text: String(p.n) }),
        h('div', { class: 'npt-body' },
          p.tags && p.tags.length ? h('div', { class: 'npt-tags' }, p.tags.map((t) => h('span', { class: 'tagp', text: t }))) : null,
          p.text ? h('p', { class: 'ntext' + (p.faint ? ' faint' : '') }, vis(p.text, true)) : null)))) : null,
      s.words ? h('p', { class: 'ntext nwords', title: s.wordsTitle || null }, vis(s.words, true)) : null,
      replies.length ? h('div', { class: 'thread' }, replies.map(reply)) : null,
      s.ask ? answer(s.n, s.ask) : null);
  }

  // ------------------------------------------------------------------------------------------- deleting a note
  /** The last poll can predate pickup. Deleting a note cannot undo work. */
  const deleteWords = (unread) => (unread ? 'Delete this note before your agent picks it up? Work may already have started.' : 'Your agent will see the deletion. This won’t undo work already done.');
  /**
   * The ask before a note is deleted or taken back, one for every screen with notes: "Delete note N?", its name, what
   * that does, Keep it (the default: Enter never deletes) and Delete. `sheet` is the dialog the page puts in its tree
   * (and among its modals); `ask` opens it for a note, `onDelete` runs on Delete.
   */
  function deleteAsk() {
    const sheet = h('dialog', { class: 'sheet sheet-sm', 'aria-labelledby': 'del-title', 'data-fk': 'del-sheet' });
    function ask({ n, name, unread, onDelete }) {
      const go = () => {
        sheet.close();
        onDelete();
      };
      fill(sheet, K.sheetHead({ id: 'del-title', title: `Delete note ${n}?`, sub: name ? `"${name}"` : null, close: () => sheet.close(), fk: 'del-x' }),
        h('div', { class: 'sheet-body' }, h('p', { style: 'margin:10px 0', text: deleteWords(unread) })),
        h('div', { class: 'sheet-foot' }, h('span', { class: 'grow' }), h('button', { class: 'btn', type: 'button', 'data-fk': 'del-keep', on: { click: () => sheet.close() } }, 'Keep it'), h('button', { class: 'btn btn-danger', type: 'button', 'data-fk': 'del-go', on: { click: go } }, ic('trash', 15), 'Delete')));
      sheet.showModal();
      const keep = sheet.querySelector('[data-fk="del-keep"]');
      if (keep instanceof HTMLElement) keep.focus();
    }
    return { sheet, ask };
  }

  return { order, lastActivity, thumbShape, shell, noteButton, notePrimary, editAction, deleteAction, time, stamp, replyRef, banner, empty, draw, card, deleteWords, deleteAsk };
};
