// The wiki viewer's asking module in the browser, a function whose text ships into the Home page: home-page.mts sends
// it as `ask` of the app's fourth argument. The owner asks their agent for a change from anywhere on a page (the
// header, a heading, a block, a selection, a picture), sees each request beside what it is about and in Requests,
// answers the agent's questions, takes a request back, and watches it land. It stays JavaScript so the text that ships
// is the text written here; wiki-ask.page.d.mts declares its types, and tsconfig.page.json checks it as the browser
// code it is.

/**
 * The owner's edit requests, run with the review kit (K), Home's review parts (P: the note kit) and the shell's context
 * (ctx). The composer opens on a subject (a page, a part, a block, a selection, a picture) as the right panel beside
 * the text (a sheet on narrow windows) and sends with Home's checked form (`ctx.post`); each open request shows as a
 * numbered pin in the margin beside what it is about, Requests lists them all with the agent's replies, and the polls
 * bring their news (a question, a fix) as they come.
 */
export const wikiAsk = function wikiAsk(K, P, ctx) {
  'use strict';
  const { h, fill, ic, vis } = K;
  /** The per-viewer store's prefix (the shell's `store` writes under it): a reload finds the drafts by it. */
  const STORE = 'pixelriver-wiki:';
  const KINDS = [['change', 'Change'], ['add', 'Add'], ['remove', 'Remove'], ['ask', 'Question']];
  const LABEL = { change: 'What should your agent do?', add: 'What should your agent do?', remove: 'What should your agent do?', ask: 'Your question' };
  const HOLDER = { change: 'What should it say or do instead?', add: "What's missing?", remove: 'What should go, and why?', ask: 'What would you like to know?' };
  /** One status vocabulary (the note kit's, and Taken back): the chip's word, its icon and the card's line. */
  const STATUS = {
    sent: ['Sent', 'send', 'Waiting for your agent to pick it up.'],
    seen: ['Seen', 'eye', 'Your agent has it.'],
    working: ['Working', 'wand', 'Your agent is working on it.'],
    fixed: ['Fixed', 'check', 'Done.'],
    wontfix: ["Won't fix", 'x', "Your agent isn't changing this."],
    question: ['Question', 'chat', 'Your agent has a question.'],
    withdrawn: ['Taken back', 'undo', 'You took this back.'],
  };
  const OPEN = { sent: true, seen: true, working: true, question: true };
  const DONE = { fixed: true, wontfix: true, withdrawn: true };
  /** Where each status sits on the progress line (Sent, Seen, Working, Fixed), and the icon an end in its own tone takes. */
  const STEP = { sent: [0, ''], seen: [1, ''], working: [2, ''], fixed: [3, 'check'], question: [2, 'chat'], wontfix: [3, 'x'], withdrawn: [1, 'undo'] };
  const STEP_WORDS = ['Sent', 'seen', 'working', 'fixed'];
  const HINT = 'Your agent picks this up the next time it checks in. You can keep reading.';
  const BUSY_RETRY = 'Home is busy saving something else. Trying again…';
  const BUSY = 'Home is busy saving something else. Try again in a moment.';
  const BIG = 'That picture is too big to send. Mark a smaller part, or send words only.';
  const NET = "Couldn't reach Home. Your words are kept here.";
  const KEPT = 'Your words are kept here.';
  const WAITING = 'Waiting for Home to answer…';
  const QUICK = ['Yes, go ahead', 'No, leave it', 'Your call'];
  const inserted = new WeakMap();
  const MAX_WORDS = 4000;
  const COUNT_FROM = 3500;
  const MAX_QUOTE = 600;
  const MAX_ANSWER = 2000;
  const ANSWER_COUNT_FROM = 1800;
  const MAX_PICTURE = 14000000;
  const NUDGE_MS = 180000;
  const DONE_SHOWN = 20;
  const PIN = 26;
  /** A pixel-art picture is drawn at a whole-number scale up to this side before it is marked or sent: big and crisp. */
  const PX_SIDE = 1024;
  /** A card's picture: at most this tall; a picture at most PX_CARD a side drawn larger than twice is drawn crisp. */
  const PX_CARD = 128;
  const PX_CARD_H = 200;
  /** A card's picture box before it is laid out (a card in a folded group): the panel's width less its padding. */
  const PX_CARD_W = 264;
  /** A toast the owner must act on stays until they close it (the longest a timer waits). */
  const UNTIL_CLOSED = 2147483647;
  /** How long a closed composer's focus is held where it went back to, through the redraws a send brings. */
  const REFOCUS_MS = 6000;
  /** The margin by size class: the gap after the column, the margin's width, and the right panel's width. */
  const GEO = { W: { gap: 48, width: 320, panel: 340 }, L: { gap: 40, width: 260, panel: 300 }, T: { gap: 16, width: 56, panel: 300 } };
  const MOD = /Mac|iPhone|iPad|iPod/.test(navigator.userAgent || '') ? '⌘' : 'Ctrl';
  /** Send's key, named for assistive tech (its key cap is shown only where a keyboard is likely: CSS hides it on touch). */
  const SEND_KEYS = MOD === '⌘' ? 'Meta+Enter' : 'Control+Enter';
  /** The composer foot's folds, in order (fitFoot). */
  const SEND_FOLDS = ['wk-fold-key', 'wk-fold-words'];
  /** The CSS Custom Highlight API: a quote is marked in the text without touching it. */
  const HL = typeof Highlight === 'function' && typeof CSS !== 'undefined' && Boolean(CSS.highlights);

  const S = {
    /** The index's requests, the page's (null when no page shows), the ones sent from here a poll has not brought yet. */
    all: [], pageList: null, sent: [],
    /** A request as an action here left it (an answer, a take back), until a poll catches up. */
    over: new Map(),
    /** Each request's status at the last news: what changed since is the news. */
    status: new Map(),
    /** Fixed during this visit: on this page (a pin stays, with its check for 6 s), and anywhere (the card keeps the strip). */
    fixedHere: new Set(), fixedNow: new Set(), checkUntil: new Map(), drawStrip: new Set(), bump: new Set(), fresh: 0,
    /** Finished during this visit (fixed, won't fix, taken back): first in Done, which opens for them. */
    doneNow: new Set(), doneSeen: new Set(), hn: 0,
    drafts: new Map(),
    compose: null, reqs: null, bubble: null, note: null, N: null,
    answers: new Map(), confirm: 0, busy: new Set(), errs: new Map(), more: new Set(), doneOpen: false, endOpen: false,
    /**
     * The answer fields of each box of cards by request (kept through its redraws), each field's input handler as last
     * drawn, and the stand-ins a redraw draws for fields in the page already (fillKeeping puts the fields there).
     */
    fields: new WeakMap(), syncs: new WeakMap(), slots: new WeakMap(),
    reveal: 0, see: false, seeing: null, seeTimer: 0, qLast: 0, lists: new Set(), end: null, endPage: '', pins: [], dots: [], map: null, mapGen: -1, gen: 0,
    els: null, gutFor: null, gutHide: 0, selTimer: 0, resizeTimer: 0, checkTimer: 0, freshTimer: 0, ro: null, blockedWas: '',
    /** Watches the frames the pins sit on: one that changes size alone (a sound's length taking its column) lays them anew. */
    frameRo: null,
    /** Where the focus was promised after a layer closed (holdFocus); the article's last focused tool (a redraw finds it again). */
    refocus: null, lastFk: '', placing: false,
    /** Each card picture's fit by its address (a redraw draws it at once as fitted). */
    pics: new Map(),
    /** Each sound's (or video's) length by its address, once read: a picture's moment names itself by it. */
    lengths: new Map(),
    /** The right panel is open over the margin (W, L): wide figures and tables keep to the column under it. */
    room: false, roomGen: 0,
    /** The note kit's picture as the wiki shows it (its file's own size, pixel art or not), while the kit is open. */
    kitFit: null, kitRo: null,
    /** The pins are being drawn again because a frame they sat on was drawn anew (the hero's lead after a pick). */
    rePin: false,
    /** The pages let go (onLeave): a layer closed by a move tells the move to another page from one within the page. */
    moves: 0,
    /** The asks begun (the composer's, Mark it up's, Change my words'): one whose picture comes after a newer one began opens nothing. */
    asks: 0,
  };

  // ------------------------------------------------------------------------------------------- small helpers
  const squash = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
  const fmt = (k) => Number(k).toLocaleString('en-US');
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const mq = (q) => window.matchMedia(q).matches;
  const coarse = () => mq('(pointer: coarse)');
  const finePointer = () => mq('(hover: hover) and (pointer: fine)');
  const modalSize = () => ctx.size() === 'T' || ctx.size() === 'P';
  /** A screen too short for a sheet over part of the page (a phone held sideways, 200% zoom): sheets take its height. */
  const shortScreen = () => mq('(max-height: 500px)');
  const baseName = (p) => String(p || '').split('/').pop();
  const dayOf = (iso) => {
    const d = new Date(iso);
    return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
  };
  const typing = (t) => Boolean(t && (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable || (t.tagName === 'INPUT' && !['button', 'checkbox', 'radio', 'range'].includes(t.type))));
  const articleEl = () => ctx.render().article;
  const proseEl = () => {
    const a = articleEl();
    return a ? a.querySelector('.wk-prose') : null;
  };
  /** The page's title in its header (the h1; the cover's lead names it in an h2, or not at all: then its header). */
  const titleEl = () => {
    const a = articleEl();
    return a ? a.querySelector('.wk-head .wk-title') || a.querySelector('h1') || a.querySelector('.wk-head') : null;
  };
  const slugOf = (el) => (el && el.id && el.id.startsWith('wk-h-') ? el.id.slice(5) : '');
  /** A heading's words as the page's outline has them (its own text when the outline does not list it). */
  function headingText(el) {
    const slug = slugOf(el);
    const page = ctx.page();
    const t = slug && page ? page.toc.find((e) => e.slug === slug) : null;
    return t ? t.text : squash(el.textContent);
  }
  const pageEntry = (rel) => {
    const I = ctx.index();
    return I && rel ? I.pages.find((p) => p.path === rel) || null : null;
  };
  const pageTitle = (rel) => {
    const e = pageEntry(rel);
    return e ? e.title : ctx.pretty(baseName(rel));
  };
  const mediaByLabel = (label) => {
    const p = ctx.page();
    return p && label ? p.media.find((m) => m.label === label) || null : null;
  };
  /** The control the owner was on (inside the wiki), for the focus to come back to. */
  function activeIn() {
    const a = document.activeElement;
    const hosts = ctx.hosts();
    return a && a !== document.body && hosts && hosts.root.contains(a) ? a : null;
  }
  /** A highlight of `ranges` under `name` (none clears it). */
  function setHl(name, ranges) {
    if (!HL) return;
    const list = (ranges || []).filter(Boolean);
    if (list.length) CSS.highlights.set(name, new Highlight(...list));
    else CSS.highlights.delete(name);
  }
  /** The first line box of an element (its text's, else its own box): pins and gutter buttons line up with it. */
  function firstLine(el) {
    const r = document.createRange();
    r.selectNodeContents(el);
    for (const x of r.getClientRects()) if (x.height > 0 && x.width > 0) return x;
    return el.getBoundingClientRect();
  }

  // ------------------------------------------------------------------------------------------- the requests
  /** The statuses past Sent: the agent has the request (and may have answered it). */
  const PAST_SENT = { seen: true, working: true, question: true, fixed: true, wontfix: true };
  /**
   * A poll has caught up with what Home answered an action here: it holds that answer and more (a longer thread), the
   * same, or (an answer on its way, Sent) the agent has taken it since (Seen and on, with the answer in its thread). A
   * poll from before a take back holds the same thread as Sent: it never covers the Taken back.
   */
  const covers = (r, o) => r.thread.length > o.thread.length || (r.thread.length >= o.thread.length && (r.status === o.status || (o.status === 'sent' && Boolean(PAST_SENT[r.status]))));
  /** A request as the owner last saw it: what an action here answered wins over a poll that has not caught up. */
  function latest(r) {
    const o = S.over.get(r.n);
    return o && !covers(r, o) ? o : r;
  }
  /** Every request known, newest first: the index's, the page's, and those sent from here a poll has not brought yet. */
  function allRequests() {
    const map = new Map();
    for (const r of S.all) map.set(r.n, r);
    for (const r of S.pageList || []) map.set(r.n, r);
    for (const r of S.sent) if (!map.has(r.n)) map.set(r.n, r);
    return [...map.values()].map(latest).sort((a, b) => b.n - a.n);
  }
  const pageRequests = (rel) => {
    const p = rel || (ctx.page() ? ctx.page().path : '');
    return p ? allRequests().filter((r) => r.page === p) : [];
  };
  const agentSaid = (r) => r.thread.filter((m) => !m.answer);
  /** Take it back: only while the request is sent and the agent never wrote on it (it was never handed over). */
  const canTakeBack = (r) => r.status === 'sent' && !agentSaid(r).length;
  /** `n` when that request can still be taken back (Change my words replaces it), else 0. */
  const takable = (n) => {
    const r = n ? allRequests().find((x) => x.n === n) : null;
    return r && canTakeBack(r) ? n : 0;
  };
  const answered = (r) => r.thread.some((m) => m.answer);
  /** Taken back after a hand-over gave it to the agent (the two crossed: wiki-edits.mts): the agent is told to leave it. */
  const LATE = 'You took this back after your agent picked it up. Your agent is told to leave it.';
  const lineOf = (r) => (r.status === 'sent' && answered(r) ? 'Answer sent. Waiting for your agent to pick it up.' : r.status === 'withdrawn' && r.late ? LATE : (STATUS[r.status] || STATUS.sent)[2]);
  /** A request's file as words ("Apple basket"), '' when it is about no file. */
  const fileOf = (r) => (r.subject && r.subject.file ? ctx.pretty(baseName(r.subject.file)) : '');
  /** What a request is about, in a few words: its file (the part holding a file says less), its part, its quote, else its page. */
  const nameOf = (r) => fileOf(r) || r.section || (r.quote ? '“' + clip(squash(r.quote), 40) + '”' : '') || r.pageTitle || 'the wiki';
  /** Where a request is: its page, and its file or its part ("Sprites › Apple basket", "Art direction › Palette"). */
  const whereOf = (r) => (r.page ? (r.pageTitle || pageTitle(r.page)) + (fileOf(r) || r.section ? ' › ' + (fileOf(r) || r.section) : '') : 'The whole wiki');
  /** The agent's latest question on a request. */
  const questionOf = (r) => {
    const said = agentSaid(r);
    for (let i = said.length - 1; i >= 0; i--) if (said[i].say) return said[i].say;
    return '';
  };
  /** The owner's words on a request: its words, else the one point of a quick picture ask. */
  const wordsOf = (r) => r.words || (r.items.length === 1 && !r.items[0].mark ? r.items[0].text : '');
  /** The pull-model nudge: a sent request the agent never wrote on, three minutes after the owner's last move (server time). */
  function nudges(r) {
    if (r.status !== 'sent' || agentSaid(r).length) return false;
    const mine = r.thread.filter((m) => m.answer);
    const last = Date.parse(mine.length ? mine[mine.length - 1].at : r.sentAt);
    return Number.isFinite(last) && ctx.now() - last >= NUDGE_MS;
  }
  /** Why a send cannot go now ('' when it can): Home is off, or a poll did not answer. */
  const blocked = () => ctx.off() || (ctx.reconnecting() ? WAITING : '');
  /** A button that sends, held while Home is off or reconnecting (aria-disabled, with the reason as its title). */
  function lockBtn(b, why) {
    const w = why === undefined ? blocked() : why;
    if (w) {
      b.setAttribute('aria-disabled', 'true');
      b.title = w;
    } else {
      b.removeAttribute('aria-disabled');
      b.removeAttribute('title');
    }
    return b;
  }
  const held = (b) => b.getAttribute('aria-disabled') === 'true';
  /**
   * A send of Home's form; a 409 (Home busy saving another send) is tried once more after 1.5 s, `onBusy` telling
   * meanwhile, unless `live` says what sent it has closed since (the composer: its words are kept as a draft, and
   * nothing goes without the owner): then the 409 stands.
   */
  async function postOnce(fields, onBusy, live) {
    let r = await ctx.post(fields);
    if (!r.ok && r.cause === 'busy' && (!live || live())) {
      if (onBusy) onBusy();
      await wait(1500);
      if (live && !live()) return r;
      r = await ctx.post(fields);
    }
    return r;
  }
  /** A failed send as the owner reads it, and what they can do: try again, drop the picture, or wait for Home. */
  function failure(r) {
    if (r.cause === 'busy') return { text: BUSY, retry: true };
    if (r.cause === 'big') return { text: BIG, drop: true };
    if (r.cause === 'off') return { text: (ctx.off() || r.error) + ' ' + KEPT };
    if (r.cause === 'net') return { text: NET, retry: true };
    if (r.cause === 'refused') return { text: r.error };
    return { text: r.error, retry: true };
  }

  // ------------------------------------------------------------------------------------------- finding text on the page
  /**
   * What sits in the prose but is not the page's own text: pins and margin notes, the sidenotes placed beside them,
   * draft dots, the tools, and words for screen readers only. A quote never holds them, and a quote is found without them.
   */
  const NOT_TEXT = '.wk-pins, .wk-pin, .wk-mnote, .wk-side, .wk-draftdot, .wk-gut, .wk-hx, .sr';
  /** The elements whose text is a run of its own: a quote across two of them has a space between their words. */
  const RUNS = 'p, li, h1, h2, h3, h4, h5, h6, td, th, caption, blockquote, pre, figcaption, dt, dd, div, section, article';
  const pageText = (n) => !(n.parentElement && n.parentElement.closest(NOT_TEXT));
  /**
   * A range's words as the page holds them: its text nodes, not what sits between them (a pin, a margin note) nor how
   * CSS shows them (a table's head in capitals is its own words), a space where one run of text ends and another starts.
   */
  function rangeText(range) {
    const common = range.commonAncestorContainer;
    const top = common.nodeType === Node.TEXT_NODE ? common.parentNode : common;
    if (!top) return '';
    const walk = document.createTreeWalker(top, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (range.intersectsNode(n) && pageText(n) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
    let s = '';
    let run = null;
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      let t = n.nodeValue || '';
      if (n === range.endContainer) t = t.slice(0, range.endOffset);
      if (n === range.startContainer) t = t.slice(range.startOffset);
      const r = n.parentElement ? n.parentElement.closest(RUNS) : null;
      if (s && r !== run) s += ' ';
      run = r;
      s += t;
    }
    return squash(s);
  }
  /** The prose's letters without their spaces, each with its text node and offset: a quote is found whatever its spacing. */
  function textMap() {
    const prose = proseEl();
    if (!prose) return null;
    if (S.map && S.map.root === prose && S.mapGen === S.gen) return S.map;
    const nodes = [];
    const offs = [];
    let s = '';
    const walk = document.createTreeWalker(prose, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (pageText(n) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const t = n.nodeValue || '';
      for (let i = 0; i < t.length; i++) {
        if (/\s/.test(t[i])) continue;
        s += t[i];
        nodes.push(n);
        offs.push(i);
      }
    }
    S.map = { root: prose, s, nodes, offs };
    S.mapGen = S.gen;
    return S.map;
  }
  /** Where a quote's letters are in the open page's text map (within its part when it is there more than once), else null. */
  function quoteAt(quote, section) {
    const m = textMap();
    const q = String(quote || '').replace(/\s+/g, '').replace(/…$/, '');
    if (!m || q.length < 2) return null;
    const want = squash(section).toLowerCase();
    let best = -1;
    for (let at = m.s.indexOf(q); at >= 0; at = m.s.indexOf(q, at + 1)) {
      if (best < 0) best = at;
      if (!want || squash(ctx.sectionOf(m.nodes[at])).toLowerCase() === want) {
        best = at;
        break;
      }
    }
    return best < 0 ? null : { m, from: best, to: best + q.length - 1 };
  }
  /** A quote's range on the open page (within its part when it is there more than once), else null. */
  function findQuote(quote, section) {
    const at = quoteAt(quote, section);
    if (!at) return null;
    const range = document.createRange();
    range.setStart(at.m.nodes[at.from], at.m.offs[at.from]);
    range.setEnd(at.m.nodes[at.to], at.m.offs[at.to] + 1);
    return range;
  }
  /**
   * A quote's words on the open page as one range per text node they cover, for a highlight: across blocks every part
   * of the text is marked, and what sits between them (a pin, a margin note) is not. None when the page lacks the quote.
   */
  function quoteRanges(quote, section) {
    const at = quoteAt(quote, section);
    if (!at) return [];
    const { m } = at;
    const out = [];
    for (let i = at.from; i <= at.to;) {
      const node = m.nodes[i];
      let j = i;
      while (j < at.to && m.nodes[j + 1] === node) j++;
      const r = document.createRange();
      r.setStart(node, m.offs[i]);
      r.setEnd(node, m.offs[j] + 1);
      out.push(r);
      i = j + 1;
    }
    return out;
  }
  /** The heading of the open page whose words are `section`, else null. */
  function headingFor(section) {
    const prose = proseEl();
    const want = squash(section).toLowerCase();
    if (!prose || !want) return null;
    for (const hd of prose.querySelectorAll('h1, h2, h3, h4, h5, h6')) if (squash(headingText(hd)).toLowerCase() === want) return hd;
    return null;
  }
  /** A part's last block: the one before the next heading of its level or above. */
  function sectionEnd(hd) {
    const level = Number(hd.tagName.slice(1));
    let last = hd;
    for (let x = hd.nextElementSibling; x; x = x.nextElementSibling) {
      if (/^H[1-6]$/.test(x.tagName) && Number(x.tagName.slice(1)) <= level) break;
      if (x.matches('.wk-pins, .wk-draftdot, aside, .wk-palbtn')) continue;
      last = x;
    }
    return last;
  }
  /**
   * Where a request sits on the open page, the first that applies: the figure showing its file, the block holding its
   * quote (within its part), its part's heading, the page's title. `el` is what its pins follow in the page; `key` names
   * the place its pins share: the file's own frame (a tile of a gallery or of the Files hero is a place of its own, not
   * the block or hero holding it), else the block.
   */
  function anchorOf(r) {
    const art = articleEl();
    if (!art) return null;
    if (r.subject && r.subject.file && ctx.media) {
      const frame = ctx.media.frameOf(r.subject.file);
      if (frame) {
        const blk = ctx.blockOf(frame) || frame.closest('.wk-hero') || frame;
        return { el: blk, top: frame, frame, file: r.subject.file, id: blk.getAttribute('data-b') || null, key: 'file:' + r.subject.file };
      }
    }
    if (r.quote) {
      const range = findQuote(r.quote, r.section);
      const blk = range ? ctx.blockOf(range.startContainer) : null;
      if (blk) return { el: blk, top: null, range, id: blk.getAttribute('data-b') || null };
      // a missing file's path: beside the box or chip that names it
      const miss = missingEl(r.quote);
      const mb = miss ? ctx.blockOf(miss) : null;
      if (mb) return { el: mb, top: miss, id: mb.getAttribute('data-b') || null };
    }
    if (r.section) {
      const hd = headingFor(r.section);
      if (hd) return { el: hd, top: hd, id: hd.getAttribute('data-b') || null };
    }
    const t = titleEl();
    return t ? { el: t, top: t, id: null, after: headOf(t) } : null;
  }
  /** The box or chip of a file the page names where the game folder does not have it (by its path as written), else null. */
  function missingEl(label) {
    const prose = proseEl();
    return prose && label ? prose.querySelector('.wk-missing[data-label="' + CSS.escape(squash(label)) + '"]') : null;
  }
  /** Where a whole-page pin or dot goes in the page: after the header holding the title (its grid has no place for it). */
  const headOf = (t) => (t.closest('.wk-head') || t);
  /** The place a request's pins share on the open page (its file's frame, else its block's id), else null. */
  const placeKey = (a) => (a ? a.key || a.id || null : null);
  const anchorIdOf = (r) => placeKey(anchorOf(r));

  // ------------------------------------------------------------------------------------------- drafts
  /** A quote's short, stable name in a draft's key (FNV-1a of its words, base 36): the key stays short. */
  function quoteId(q) {
    const s = squash(q);
    let x = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 0x01000193) >>> 0;
    return x.toString(36);
  }
  /**
   * A subject's draft key: its page, then its block, its file, or (a missing file's path, a gap's marker: text from the
   * page with no block of its own) its part and that text, else its part ('' the page as a whole). Two missing files in
   * one part are two subjects, and neither is the part's own.
   */
  const draftKey = (page, block, file, section, quote) => 'draft:' + (page || '') + '#' + (block || (file ? 'file:' + file : '') || (squash(quote) ? (section || '') + '~' + quoteId(quote) : '') || section || '');
  /**
   * The end of the key of a change to request `n`'s words (Change my words): that change is a draft of its own, beside
   * the subject's (a figure's Ask kept, a part's), so neither ever writes over the other.
   */
  const editsTail = (n) => (n ? '>r' + n : '');
  /**
   * Two texts of one subject as one, the earlier first and a blank line between: neither is lost (one that holds the
   * other already is that one).
   */
  function joinWords(first, then) {
    const a = first.trim();
    const b = then.trim();
    if (!a || b.includes(a)) return then;
    if (!b || a.includes(b)) return first;
    return first.replace(/\s+$/, '') + '\n\n' + then.replace(/^\s+/, '');
  }
  /** A marked draft's points as the note kit takes them back (each its tags, words and mark), checked: they come from storage. */
  const pointsFrom = (list) => (Array.isArray(list) ? list : []).filter((it) => it && typeof it === 'object' && typeof it.text === 'string')
    .map((it) => ({ tags: Array.isArray(it.tags) ? it.tags.filter((t) => typeof t === 'string') : [], text: it.text, mark: it.mark && typeof it.mark === 'object' ? it.mark : null }));
  const markedPoints = (list) => {
    const pts = pointsFrom(list);
    return pts.some((p) => p.mark) ? pts : null;
  };
  /** The drafts this viewer keeps (a reload restores them); storage that is blocked keeps them for the tab. */
  function loadDrafts() {
    try {
      const ls = window.localStorage;
      for (let i = 0; i < ls.length; i++) {
        const k = ls.key(i);
        if (!k || !k.startsWith(STORE + 'draft:')) continue;
        const d = ctx.store.get(k.slice(STORE.length));
        if (d && typeof d === 'object' && typeof d.words === 'string' && (d.words.trim() || markedPoints(d.items))) S.drafts.set(k.slice(STORE.length), d);
      }
    } catch {
      // storage blocked: the drafts made in this tab still hold
    }
  }
  /**
   * Keep the composer's words as its subject's draft; true when one is kept. None when there are no words, or only the
   * words it opened with ("Please point this to …"): a draft is what the owner wrote. None once they were sent: a close
   * in the moment Send shows "Sent" closes words that went.
   */
  function keepDraft(C) {
    if (C.sent) return false;
    const words = C.ta.value;
    // Change my words left as the request says them: nothing to keep (the request itself still holds them), and a
    // change of them kept before goes
    if (C.replaces && words.trim() === C.orig) {
      forgetDraft(C.key);
      return false;
    }
    if (!words.trim() || (C.seed && words.trim() === C.seed)) {
      forgetDraft(C.key);
      return false;
    }
    // a marked draft opened here keeps its marks while its words are as they were
    const items = C.items && words === C.itemsWords ? { items: C.items } : {};
    // a change of a request's words keeps the request's own words beside it: put back as they were, it keeps nothing
    const edits = C.edits ? { edits: C.edits, orig: C.orig, identity: C.identity, anchor: C.at } : {};
    const d = { page: C.page, section: C.section, block: C.block, what: C.what, from: C.from, file: C.file ? C.file.label : '', kind: C.kind, words, quote: C.quote, long: C.long, attach: Boolean(C.picture), replaces: C.replaces || 0, ...edits, ...items, at: new Date(ctx.now()).toISOString() };
    S.drafts.set(C.key, d);
    ctx.store.set(C.key, d);
    return true;
  }
  function forgetDraft(key) {
    if (!key) return;
    S.drafts.delete(key);
    ctx.store.set(key, null);
    try {
      window.localStorage.removeItem(STORE + key);
    } catch {
      // storage blocked: the null above stands for it
    }
  }
  // A reply can arrive after Escape, another draft for the same subject, or a
  // write by another tab. Clear only the exact draft submitted by this visit.
  function clearSubmitted(key, submitted) {
    if (!submitted || S.drafts.get(key) !== submitted) return;
    const stored = ctx.store.get(key);
    if (!stored || JSON.stringify(stored) === JSON.stringify(submitted)) forgetDraft(key);
  }

  // ------------------------------------------------------------------------------------------- the composer
  const KIND_IC = { image: 'image', audio: 'wave', video: 'film', model: 'cube', font: 'file' };
  /**
   * A file's place as every view of its request names it: its page and the file ("Sprites › Farmer walk 1"), the
   * where-chip, the note kit's head and the card alike (the part listing the file is no name for it).
   */
  const fileWhere = (page, file) => pageTitle(page) + ' › ' + ctx.pretty(file.name || baseName(file.label));
  /** The where-chip's words: the part, the block, the selection, the picture, the page, or the whole wiki. */
  function chipText(C) {
    if (!C.page) return 'The whole wiki';
    if (C.file) return fileWhere(C.page, C.file);
    const page = pageTitle(C.page);
    if (C.from === 'selection') return (C.section || page) + ' · your selection';
    if (C.block && C.what) return (C.section || page) + ' · this ' + C.what;
    if (C.section) return page + ' › ' + C.section;
    return page + ' (the whole page)';
  }
  const chipIcon = (C) => (!C.page ? 'book' : C.file ? KIND_IC[C.file.kind] || 'image' : C.from === 'selection' || (C.block && C.what) ? 'quote' : C.section ? 'hash' : 'file');
  /** A part, a block or a selection can be widened to the page; a file is its own subject (its picture can go instead). */
  const wider = (C) => Boolean(C.page && !C.file && (C.section || C.block || C.from === 'selection'));
  const calloutOf = (kind, icon, text) => h('div', { class: 'callout ' + kind }, ic(icon, 16), h('p', null, vis(text)));
  /** The one context callout, the first that applies: Home off, a kept page or block, a page the owner checked, an old page. */
  function contextNote(C) {
    const off = ctx.off();
    if (off) return calloutOf('c-rej', 'alert', off);
    if (!C.page) return null;
    const entry = pageEntry(C.page);
    const page = ctx.page() && ctx.page().path === C.page ? ctx.page() : null;
    const blk = C.block ? ctx.blockEl(C.block) : null;
    if ((entry && entry.kept) || (blk && (blk.classList.contains('wk-managed') || blk.closest('.wk-managed')))) return calloutOf('c-info', 'lock', 'PixelRiver keeps this part up to date. Your agent will change it the right way, where it comes from.');
    const mine = page ? page.verified.find((v) => v.by === 'human:project-owner') : null;
    if (mine || (entry && entry.verified)) return calloutOf('c-info', 'check', 'You checked this page' + (mine && dayOf(mine.at) ? ' on ' + dayOf(mine.at) : '') + '. Your agent will check with you before changing what you agreed.');
    if (entry && entry.status === 'deprecated') return calloutOf('c-edt', 'alert', 'This page is out of date. Your agent may answer on the newer page.');
    return null;
  }
  /**
   * A moment or a range of a sound of length `dur`, as the media module names it everywhere: seconds with hundredths
   * under 2 s ("0.02–0.06 s"), tenths under 10 s ("3.4 s"), else a clock ("0:24", "0:12–0:18").
   */
  function spanOf(t0, t1, dur) {
    const d = dur || Math.max(t0, t1);
    if (d < 10) {
      const p = d < 2 ? 2 : 1;
      return (t1 > t0 ? t0.toFixed(p) + '–' + t1.toFixed(p) : t0.toFixed(p)) + ' s';
    }
    const c = (s) => K.clock(s, t1 - t0 < 2 && t1 > t0 ? 1 : 0);
    return t1 > t0 ? c(t0) + '–' + c(t1) : c(t0);
  }
  /**
   * Where in its file a picture is ('' nowhere in particular): "at 0:24" (a sound's moment), "at 0:12–0:18" (its range),
   * a video's time, an animation's frame. The start of a sound with nothing chosen is no place.
   */
  function placeOf(at, file) {
    if (!at || typeof at !== 'object' || !file) return '';
    const num = (v) => typeof v === 'number' && Number.isFinite(v);
    const dur = file.url ? S.lengths.get(file.url) || 0 : 0;
    if (num(at.t0)) {
      const t1 = num(at.t1) && at.t1 > at.t0 ? at.t1 : at.t0;
      return t1 > 0 ? 'at ' + spanOf(Math.max(0, at.t0), t1, dur) : '';
    }
    if (num(at.time)) return at.time > 0 ? 'at ' + spanOf(at.time, at.time, dur) : '';
    if (num(at.frame)) return 'at frame ' + at.frame;
    return '';
  }
  /**
   * A sound's (or a video's) length, read once from its file's metadata, so its place reads as the media module reads
   * it ("3.4 s" in a short sound, "0:03" in a long track); 0 when it cannot be had within 1.5 s.
   */
  function lengthOf(file) {
    const url = file && (file.kind === 'audio' || file.kind === 'video') ? file.url : '';
    if (!url) return Promise.resolve(0);
    if (S.lengths.has(url)) return Promise.resolve(S.lengths.get(url));
    return new Promise((resolve) => {
      const el = document.createElement(file.kind === 'video' ? 'video' : 'audio');
      let timer = 0;
      const end = (d) => {
        if (!timer) return;
        clearTimeout(timer);
        timer = 0;
        el.removeAttribute('src');
        if (d > 0) S.lengths.set(url, d);
        resolve(d > 0 ? d : 0);
      };
      timer = setTimeout(() => end(0), 1500);
      el.preload = 'metadata';
      el.muted = true;
      el.addEventListener('loadedmetadata', () => end(Number.isFinite(el.duration) ? el.duration : 0), { once: true });
      el.addEventListener('error', () => end(0), { once: true });
      el.src = url;
    });
  }
  /** Look closer's overlay while it is open (each opening makes its own), else null. */
  const lookEl = () => (ctx.media ? ctx.media.look() : null);
  /** The draft key the composer opens `sub` under (a draft dot names its own: its subject's quote may have been left out since). */
  const keyOf = (sub) => sub.key || draftKey(sub.page || '', sub.block || '', sub.file ? sub.file.label : '', sub.section || '', sub.quote) + editsTail(sub.edits || sub.replaces || 0);
  /**
   * An ask about to wait (for its picture, its subject's page, a request's picture): what it must find again when that
   * comes, or it opens nothing (stillAsked). Every ask begun makes the ones still waiting late.
   */
  function askTurn() {
    return { n: ++S.asks, moves: S.moves, compose: S.compose, look: lookEl(), typing: typing(document.activeElement) };
  }
  /**
   * The ask `t` began can go on: nothing has moved on since. It is the newest ask, the page is the one it was asked on,
   * the composer open is the one that was (none opened, closed or swapped meanwhile), so is Look closer (none opened or
   * closed), the wiki is open, and the focus went into no field the owner types in, except the words of the composer the
   * ask is about (`key`): that composer takes its picture while the owner writes in it.
   */
  function stillAsked(t, key) {
    if (t.n !== S.asks || t.moves !== S.moves || t.compose !== S.compose || t.look !== lookEl() || !ctx.isOpen() || !ctx.hosts()) return false;
    const a = document.activeElement;
    return t.typing || !typing(a) || Boolean(key && S.compose && S.compose.key === key && a === S.compose.ta);
  }
  /**
   * The owner is writing a request: a composer is open and not sent (shown, or held under Requests), or the note kit
   * is. For the media module's Ask, which takes its picture before it asks: a late one opens nothing over one opened
   * meanwhile.
   */
  const composing = () => Boolean((S.compose && !S.compose.sent) || S.note);
  /**
   * Open the composer on `subject` (a picture of its file is taken when none came with it). A picture that comes after
   * the owner moved on opens nothing (stillAsked): a late one never goes to another subject's composer, nor over what
   * they went on to do.
   */
  async function open(subject) {
    if (!subject || !ctx.isOpen() || !ctx.hosts()) return;
    const file = subject.file || null;
    // asked from Look closer: Send, Cancel and Esc bring the owner back to it as they left it (the file, its view, the
    // picture compared with, the zoom and its scroll, the ground), or to the page's colours; a composer that Mark it up
    // closed brings its own along (`look`)
    const state = subject.from === 'look' && ctx.media && ctx.media.look() ? ctx.media.lookState() : null;
    // the page's colours are the one view with no file and no name (a picture by its address alone has no way back)
    let look = state && (file || !state.label) ? { label: file ? file.label : '', palette: !file, state, opener: null, loc: null } : state ? null : subject.look || null;
    // Look closer keeps the page inert: the composer opens beside the page, so it closes first (the picture comes along)
    closeLook();
    // what Look closer gave the focus back to (the control it was opened from): it opens from there again
    if (look && state) {
      look.opener = activeIn();
      look.loc = locOf(look.opener);
    }
    hideBubble();
    const t = askTurn();
    // a sound's length, read while its picture is taken: the card names its moment as the media module does
    const length = lengthOf(file);
    const snapped = Boolean(file) && subject.picture === undefined;
    const got = snapped ? await snapOf(file, subject.at) : { picture: subject.picture || null, why: '', loading: false };
    const picture = await crisp(got.picture, file);
    if ((picture && picture.at) || subject.at) await length;
    if (!stillAsked(t, keyOf(subject))) return;
    // no picture of it came (the media module still loading; one that could not be taken, said with why as the media
    // module's Ask says it), and the request still names the file
    if (snapped && !picture) noSnap(file, got, 'Your request names the file; try Ask again for a picture of it.');
    openComposer(subject, picture, look);
  }
  /**
   * A picture of `file` from the media module: `{ picture }`, else why none came (`why`: what went wrong, said as the
   * media module says it; `loading`: the media module has not loaded yet).
   */
  async function snapOf(file, at) {
    if (!ctx.media) return { picture: null, why: '', loading: true };
    try {
      return { picture: (await ctx.media.snap(file, at)) || null, why: '', loading: false };
    } catch (e) {
      const t = e && typeof e.message === 'string' ? e.message.trim() : '';
      return { picture: null, why: t && !/[.!?]$/.test(t) ? t + '.' : t, loading: false };
    }
  }
  /** No picture of `file` came (snapOf's `got`): the media module still loading, or why it could not be taken; `then`, what happens now. */
  function noSnap(file, got, then) {
    if (got.loading) ctx.toast.show({ text: 'The picture is still loading', sub: then, icon: 'info', timeout: 3500 });
    else ctx.toast.show({ text: 'The picture of ' + ctx.pretty(file.name || baseName(file.label)) + " couldn't be taken.", sub: (got.why ? got.why + ' ' : '') + then, icon: 'alert', timeout: 6000 });
  }
  /**
   * A small pixel-art picture (a sprite, an icon the wiki found to be pixel art) drawn again at the largest whole-number
   * scale that keeps it within PX_SIDE, without smoothing, as Look closer draws it: the note kit shows it big and crisp,
   * and the card and the agent get a picture where the marks and the art both read. Painted art stays at its own size
   * (the kit enlarges it smoothly, as the file looks): a nearest-neighbour copy would show jagged edges the game never
   * has. A vector (drawn large already), another kind's picture, or one big enough already stays as it is too.
   */
  async function crisp(pic, file) {
    if (!pic || !file || !file.pixel || file.kind !== 'image' || /\.svg$/i.test(file.name || file.label || '') || !pic.w || !pic.h) return pic;
    const k = Math.floor(PX_SIDE / Math.max(pic.w, pic.h));
    if (k < 2) return pic;
    const img = new Image();
    img.src = pic.url;
    try {
      await img.decode();
    } catch {
      // a picture that does not decode here is sent as it came
      return pic;
    }
    const c = document.createElement('canvas');
    c.width = pic.w * k;
    c.height = pic.h * k;
    const g = c.getContext('2d');
    if (!g) return pic;
    g.imageSmoothingEnabled = false;
    g.drawImage(img, 0, 0, c.width, c.height);
    return { ...pic, url: c.toDataURL('image/png'), w: c.width, h: c.height, crisp: true, k };
  }
  /** A picture Home serves (a request's own picture), as a picture the composer can attach again; null when it cannot be had. */
  async function pictureFrom(url) {
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const blob = await res.blob();
      const data = await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result));
        fr.onerror = () => reject(fr.error);
        fr.readAsDataURL(blob);
      });
      const img = new Image();
      img.src = data;
      await img.decode();
      return { url: data, w: img.naturalWidth, h: img.naturalHeight };
    } catch {
      return null;
    }
  }
  function openComposer(sub, picture, look) {
    const page = sub.page || '';
    const file = sub.file || null;
    const key = keyOf(sub);
    const now = S.compose;
    if (now && now.key === key && !now.sent) {
      if (now.hidden) closeRequests('back');
      if (picture && !now.picture) {
        now.picture = picture;
        refreshComposer(now);
      }
      if (look) now.look = look;
      // its picture came while the owner writes in it: the caret stays where they left it
      if (document.activeElement !== now.ta) focusWords(now);
      return;
    }
    if (now) finishComposer('replace');
    // asked from Requests (New request, Change my words, Ask again): Cancel and Esc go back to it, on that control, and
    // closing it then goes back to where Requests was opened from
    const R = S.reqs;
    const from = sub.opener || activeIn();
    const reqsBack = R && R.dialog && from instanceof HTMLElement && R.dialog.contains(from) && from.getAttribute('data-fk') ? { scope: R.scope, opener: R.opener, loc: R.loc, fk: from.getAttribute('data-fk') || '' } : null;
    if (R) closeRequests('swap');
    // Change my words opens on its own change of the request's words when one is kept (its key is its own), else on
    // the request's words: never on a draft of the same subject
    const draft = S.drafts.get(key) || null;
    const quote = draft ? draft.quote || '' : squash(sub.quote);
    const given = String(sub.words || '');
    // a search's words are the owner's own: they join a kept draft of the same subject, after its words, and never
    // vanish under it (the words a place starts from, "Please point this to …", give way to the draft)
    const words = draft ? (sub.from === 'search' ? joinWords(draft.words, given) : draft.words) : given;
    const edits = sub.edits || sub.replaces || (draft && draft.edits) || 0;
    const C = {
      key, page, section: sub.section || '', block: sub.block || '', what: sub.what || '', node: sub.node || null,
      from: sub.from || (sub.section ? 'section' : page ? 'page' : 'wiki'),
      file, picture, at: draft?.anchor ?? sub.at ?? picture?.at,
      kind: (draft && draft.kind) || sub.kind || 'change',
      quote: quote.slice(0, MAX_QUOTE), long: draft ? Boolean(draft.long) : Boolean(sub.long || quote.length > MAX_QUOTE),
      draft, opener: from, loc: null, look: look || null, reqsBack, place: null, busy: false, sent: false, err: null, gone: false, hidden: false,
      modal: false, dialog: null, layer: null, saveTimer: 0, closing: false, request: null, how: '',
      // Change my words: the request whose words this changes (its draft's key ends with it), and those words as the
      // request says them (brought back from Mark it up, or kept with its draft)
      // A draft stays tied to the original even if a poll shows it delivered or withdrawn.
      // The server can recover the earlier send or refuse, never turn it into a fresh request.
      edits, replaces: sub.replaces || draft?.replaces || 0, replaced: 0, identity: draft?.edits ? draft.identity : sub.identity,
      orig: sub.orig !== undefined ? String(sub.orig).trim() : sub.replaces ? given.trim() : draft && typeof draft.orig === 'string' ? draft.orig : '',
      // the words it opened with when they are not the owner's (a missing file's "Please point this to …"): no draft alone
      seed: draft || sub.replaces ? '' : words.trim(),
      // a marked draft's points (its marks): Mark it up opens on them while the words are as the draft left them
      items: draft ? markedPoints(draft.items) : null, itemsWords: words,
      // Change my words on a request whose picture Home did not give: these words would go without it
      lost: sub.lost && !picture ? sub.lost : 0,
    };
    // how to find the opener again once a redraw has made it anew (a heading's ✎, a figure's Ask)
    C.loc = locOf(C.opener);
    buildComposer(C, words);
    S.compose = C;
    if (modalSize()) {
      // a sheet over the page: where the owner was reading is put back exactly when it closes
      C.place = readingPlace();
      // at T the sheet leaves the top of the page, and the subject scrolls into that top quarter first; a full-height
      // sheet (P, a short screen) covers the page, so the page does not move at all
      if (ctx.size() === 'T' && !shortScreen()) revealSubject(C);
    }
    mountComposer(C);
    C.layer = { name: 'compose', modal: C.modal, close: () => finishComposer('esc'), keys: (ev) => composeKeys(C, ev) };
    ctx.layers.push(C.layer);
    refreshComposer(C);
    focusWords(C);
    if (C.lost) ctx.say(lostText(C));
    drawPins();
    markSubject();
    ctx.relayout();
    fitFoot(C);
  }
  /** At T the sheet covers the lower page: the subject scrolls into the top quarter first. */
  function revealSubject(C) {
    const span = subjectSpan(C);
    const range = C.quote && C.from !== 'block' ? findQuote(C.quote, C.section) : null;
    const top = range ? range.getBoundingClientRect().top : span ? span[0].getBoundingClientRect().top : null;
    if (top !== null) window.scrollTo(0, Math.max(0, window.scrollY + top - window.innerHeight / 4));
  }
  function buildComposer(C, words) {
    C.ta = h('textarea', { class: 'ta wk-words', id: 'wk-words', 'data-fk': 'words', maxlength: MAX_WORDS, rows: 4, 'aria-labelledby': 'wk-words-l', on: { input: () => onWords(C) } });
    C.ta.value = words;
    C.label = h('label', { class: 'field-label', id: 'wk-words-l', for: 'wk-words' });
    C.count = h('p', { class: 'wk-count', 'aria-live': 'polite' });
    C.chip = h('div', { class: 'wk-where-chip' });
    C.quoteBox = h('div', { class: 'wk-quotebox' });
    C.kinds = K.radioGroup('What you ask for', KINDS.map(([id, word]) => ({ id, cls: 'seg-btn', checked: C.kind === id, fk: 'kind-' + id, kids: word })), (id) => pickKind(C, id), 'seg wk-kinds');
    C.attach = h('div', { class: 'wk-attachbox' });
    C.note = h('div', { class: 'wk-context' });
    C.goneLine = h('p', { class: 'wk-gone', hidden: true }, ic('alert', 14), 'This text just changed on the page. Your quote is kept as you picked it.');
    C.lostLine = h('p', { class: 'wk-gone wk-lost', hidden: true }, ic('alert', 14), h('span', { text: lostText(C) }));
    C.draftLine = h('div', { class: 'wk-draftline' });
    C.replaceLine = h('div', { class: 'wk-replacing' });
    C.errBox = h('div', { class: 'wk-err' });
    C.send = h('button', { class: 'btn btn-primary wk-send', type: 'button', 'data-fk': 'send', 'aria-keyshortcuts': SEND_KEYS, on: { click: () => sendComposer(C) } });
    // Cancel and the × hold while the words are on their way and once they went: nothing is left to cancel then
    const cancel = () => {
      if (!C.busy && !C.sent) finishComposer('cancel');
    };
    C.cancel = h('button', { class: 'btn btn-quiet', type: 'button', 'data-fk': 'cancel', text: 'Cancel', on: { click: cancel } });
    C.head = K.sheetHead({ id: 'wk-compose-title', title: 'Agent Chat', close: cancel, fk: 'compose-x' });
    C.x = C.head.querySelector('[data-fk="compose-x"]');
    C.body = h('div', { class: 'wk-slot-body wk-compose-body' }, C.draftLine, C.replaceLine, C.lostLine, C.chip, C.quoteBox, C.kinds, h('div', { class: 'wk-field' }, C.label, C.ta, C.count), C.attach, C.note, C.goneLine, h('p', { class: 'wk-hint', text: HINT }));
    C.foot = h('div', { class: 'sheet-foot wk-foot' }, C.cancel, h('span', { class: 'grow' }), C.send);
    // fitted again whenever the foot's width changes (the panel's room, the window, a sheet in its place)
    C.fit = new ResizeObserver(() => fitFoot(C));
    C.fit.observe(C.foot);
  }
  /** The composer's dialog: the right panel at W and L (non-modal: the owner keeps reading), a sheet at T and P. */
  function mountComposer(C) {
    const hosts = ctx.hosts();
    C.modal = modalSize();
    const d = h('dialog', { class: 'sheet wk-slot wk-compose ' + (C.modal ? 'wk-bsheet is-' + ctx.size().toLowerCase() : 'wk-panel'), 'aria-labelledby': 'wk-compose-title' });
    d.addEventListener('cancel', (ev) => {
      ev.preventDefault();
      finishComposer('cancel');
    });
    // a modal sheet closed by its backdrop: the draft stays, as with Cancel. The event comes a frame late: one from Requests
    // hiding the composer, shown again since (Requests closed within that frame), finds the dialog open and closes nothing
    d.addEventListener('close', () => {
      if (S.compose === C && C.dialog === d && !d.open && !C.closing && !C.hidden) finishComposer('cancel');
    });
    if (C.modal) K.modals([d]);
    fill(d, C.head, C.body, C.errBox, C.foot);
    C.dialog = d;
    if (C.layer) C.layer.modal = C.modal;
    (C.modal ? hosts.sheets : hosts.panel).append(d);
    if (C.hidden) return;
    if (C.modal) d.showModal();
    else {
      d.show();
      layoutPanels();
    }
  }
  /** What the composer says when Change my words could not get the request's picture from Home. */
  const lostText = (C) => 'Request ' + C.lost + "'s picture didn't load from Home, so these words would go without it. Cancel keeps request " + C.lost + ' as it is.';
  /** Draw the composer's changing parts again; the words' field is never redrawn (a poll never touches what is typed). */
  function refreshComposer(C) {
    fill(C.draftLine, C.draft ? [ic('history', 14), h('span', { text: 'Your draft from ' + (ctx.ago(C.draft.at) === 'just now' ? 'a moment ago' : ctx.ago(C.draft.at)) + '.' }), h('button', { class: 'linkbtn', type: 'button', 'data-fk': 'throw', text: 'Throw it away', on: { click: () => throwDraft(C) } })] : null);
    fill(C.replaceLine, C.replaces ? [ic('undo', 14), h('span', { text: 'Changing request ' + C.replaces + '. It is taken back when you send this; Cancel keeps it as it is.' })]
      : C.replaced ? [ic('undo', 14), h('span', { text: 'Request ' + C.replaced + ' is taken back. Send this in its place.' })] : null);
    K.keepFocus(C.chip, () => fill(C.chip, ic(chipIcon(C), 14), h('span', { class: 'wk-chip-t', text: chipText(C) }), wider(C) ? h('button', { type: 'button', class: 'btn btn-sm wk-chip-x', 'data-fk': 'widen', 'aria-label': 'Ask about the whole page instead', on: { click: () => widen(C) } }, 'Whole page') : null));
    K.keepFocus(C.quoteBox, () => fill(C.quoteBox, C.quote ? [h('blockquote', { class: 'wk-quote' }, h('p', null, vis(C.quote)), K.iconBtn('trash', 'Leave the quote out', () => dropQuote(C), 'unquote', 'btn btn-ghost btn-icon btn-sm wk-quote-x')), C.long ? h('p', { class: 'wk-trim', text: 'Only the first 600 letters go with your request.' }) : null] : null));
    C.label.textContent = LABEL[C.kind] || LABEL.change;
    C.ta.placeholder = HOLDER[C.kind] || HOLDER.change;
    K.keepFocus(C.attach, () => fill(C.attach, attachCard(C)));
    fill(C.note, contextNote(C));
    C.body.querySelector('.wk-hint').textContent = ctx.off() ? 'Draft only. You can send when Home is back.' : HINT;
    C.goneLine.hidden = !C.gone;
    // said while the request is still to be taken back and no picture goes in its place
    C.lostLine.hidden = !(C.lost && C.replaces && !C.picture);
    drawErr(C);
    sendState(C);
  }
  function attachCard(C) {
    // a picture with no file of its own (the page's colours in Look closer): it goes with the words, which it needs
    if (!C.file) {
      return C.picture ? h('div', { class: 'wk-attach' },
        h('img', { class: 'wk-attach-pic', src: C.picture.url, alt: '' }),
        h('div', { class: 'wk-attach-t' }, h('b', { text: C.look && C.look.palette ? "Picture of this page's colours" : 'Picture from Look closer' })),
        h('div', { class: 'wk-attach-act' }, h('button', { class: 'btn btn-sm btn-quiet', type: 'button', 'data-fk': 'unpicture', on: { click: () => dropPicture(C) } }, ic('trash', 14), 'Remove picture'))) : null;
    }
    const name = C.file.name || baseName(C.file.label);
    // the moment it is about: a sound's reads as a moment of the sound ("tune-1.wav at 0:24", with the sound's icon),
    // a picture's as a picture of its file ("Picture of apple-basket.png"); the request carries it
    const place = placeOf(C.at, C.file);
    const sound = C.file.kind === 'audio';
    return h('div', { class: 'wk-attach' + (C.picture ? '' : ' is-file') },
      C.picture ? h('img', { class: 'wk-attach-pic' + (C.file.pixel || C.picture.crisp ? ' px' : ''), src: C.picture.url, alt: '' }) : h('span', { class: 'wk-attach-ic' }, ic(KIND_IC[C.file.kind] || 'file', 20)),
      h('div', { class: 'wk-attach-t' }, h('b', null, C.picture && sound ? ic(KIND_IC.audio, 14, 'wk-attach-k') : null, (!C.picture ? 'About ' : sound ? '' : 'Picture of ') + name, place ? [' ', h('span', { class: 'wk-attach-at', text: place })] : null), pathEl(C.file.label)),
      C.picture ? h('div', { class: 'wk-attach-act' },
        h('button', { class: 'btn btn-sm', type: 'button', 'data-fk': 'markup', on: { click: () => markUpFrom(C) } }, ic('box', 14), 'Mark it up'),
        h('button', { class: 'btn btn-sm btn-quiet', type: 'button', 'data-fk': 'unpicture', title: 'The file stays the subject of this request', on: { click: () => dropPicture(C) } }, ic('trash', 14), 'Remove picture only')) : null);
  }
  /**
   * A file's path in code that breaks only after a "/": each folder's name with its slash, and the file's name, is a
   * piece of its own that goes to the next line whole (it breaks inside only when it is longer than a whole line).
   */
  const pathEl = (label) => h('span', { class: 'code wk-path' }, String(label).split('/').map((part, i, all) => h('span', { text: i < all.length - 1 ? part + '/' : part })));
  function drawErr(C) {
    const e = C.err;
    fill(C.errBox, e ? h('div', { class: 'callout c-rej', role: 'alert' }, ic('alert', 16), h('div', { class: 'wk-err-t' }, h('p', null, vis(e.text)),
      e.drop && C.picture ? h('div', { class: 'wk-err-act' },
        e.drop && C.picture ? h('button', { class: 'btn btn-sm', type: 'button', 'data-fk': 'drop-picture', on: { click: () => dropPicture(C) } }, ic('trash', 14), 'Remove picture') : null) : null)) : null);
  }
  /**
   * Send: disabled until there are words or a picture of a file (a picture with no file needs words to say what it
   * shows); held (with why) while Home is off or reconnecting.
   */
  function sendState(C) {
    const empty = !C.ta.value.trim() && !(C.picture && C.file);
    C.ta.readOnly = C.busy || C.sent;
    for (const group of [C.chip, C.quoteBox, C.kinds, C.draftLine, C.attach, C.lostLine]) group.inert = C.ta.readOnly;
    C.send.dataset.fk = C.err?.retry ? 'retry' : 'send';
    C.send.disabled = empty && !C.busy && !C.sent;
    lockBtn(C.send, blocked());
    C.send.classList.toggle('is-busy', C.busy);
    C.send.classList.toggle('is-sent', C.sent);
    C.send.setAttribute('aria-busy', String(C.busy));
    fill(C.send, C.sent ? [ic('check', 16, 'wk-draw'), 'Sent'] : C.busy ? 'Sending…' : [C.err?.retry ? 'Try again' : h('span', null, 'Send', h('span', { class: 'wk-send-to', text: ' to your agent' })), h('span', { class: 'kbd', 'aria-hidden': 'true', text: MOD + ' ↵' })]);
    // held, not disabled: a Cancel that had the focus keeps it
    for (const b of [C.cancel, C.x]) {
      if (!b) continue;
      if (C.busy || C.sent) b.setAttribute('aria-disabled', 'true');
      else b.removeAttribute('aria-disabled');
    }
    const n = C.ta.value.length;
    C.count.textContent = n >= COUNT_FROM ? fmt(n) + ' / ' + fmt(MAX_WORDS) : '';
  }
  /**
   * Cancel and Send keep to the foot, Send's right edge on the field's above it, whatever the system font: Send's key
   * cap goes when they do not fit, then its words "to your agent" (each step measured: a wide font folds sooner).
   */
  function fitFoot(C) {
    const f = C.foot;
    f.classList.remove(...SEND_FOLDS);
    const over = () => {
      const box = f.getBoundingClientRect();
      return box.width > 0 && C.send.getBoundingClientRect().right > box.right - parseFloat(getComputedStyle(f).paddingRight) + 0.5;
    };
    for (const fold of SEND_FOLDS) if (over()) f.classList.add(fold);
  }
  function onWords(C) {
    sendState(C);
    clearTimeout(C.saveTimer);
    C.saveTimer = setTimeout(() => {
      if (S.compose === C && !C.sent && !C.busy) keepDraft(C);
    }, 300);
  }
  function pickKind(C, id) {
    C.kind = id;
    for (const b of C.kinds.querySelectorAll('[role="radio"]')) {
      const on = b.getAttribute('data-fk') === 'kind-' + id;
      b.setAttribute('aria-checked', String(on));
      b.setAttribute('tabindex', on ? '0' : '-1');
    }
    C.label.textContent = LABEL[id];
    C.ta.placeholder = HOLDER[id];
    if (C.ta.value.trim()) keepDraft(C);
  }
  /**
   * A new key for the composer's subject (widened, or another selection): its draft moves with it. A draft the new
   * subject has already is the owner's too: its words come first and the composer's after them, as one draft (the
   * draft line says one was taken in).
   */
  function rekey(C) {
    const key = draftKey(C.page, C.block, C.file ? C.file.label : '', C.section, C.quote) + editsTail(C.edits);
    if (key === C.key) return;
    forgetDraft(C.key);
    C.key = key;
    const there = S.drafts.get(key);
    if (there) {
      C.ta.value = joinWords(there.words, C.ta.value);
      C.draft = there;
      C.seed = '';
    }
    if (C.ta.value.trim()) keepDraft(C);
  }
  function widen(C) {
    C.section = '';
    C.block = '';
    C.what = '';
    C.node = null;
    C.from = 'page';
    rekey(C);
    refreshComposer(C);
    ctx.relayout();
    focusWords(C);
  }
  function dropQuote(C) {
    C.quote = '';
    C.long = false;
    refreshComposer(C);
    if (C.ta.value.trim()) keepDraft(C);
    ctx.relayout();
    focusWords(C);
  }
  function dropPicture(C) {
    C.picture = null;
    if (C.err && C.err.drop) C.err = null;
    refreshComposer(C);
    focusWords(C);
  }
  function throwDraft(C) {
    forgetDraft(C.key);
    C.draft = null;
    C.ta.value = '';
    refreshComposer(C);
    focusWords(C);
  }
  function focusWords(C) {
    if (!C || !C.ta.isConnected) return;
    C.ta.focus({ preventScroll: true });
    const n = C.ta.value.length;
    C.ta.setSelectionRange(n, n);
    // the field shows whole in the sheet's body, above its foot (a short screen, a long quote above it)
    showIn(C.body, C.ta.closest('.wk-field') || C.ta, 12);
  }
  /**
   * Scroll `box` as little as needed for `el` to show whole inside it, `pad` clear of its edges, or (taller than the box)
   * its top: a focused field is never under a sheet's foot nor past a panel's edge. Only `box` scrolls, never the page.
   */
  function showIn(box, el, pad) {
    if (!(box instanceof HTMLElement) || !(el instanceof Element) || !box.contains(el)) return;
    const b = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.bottom > b.bottom - pad) box.scrollTop += Math.max(0, Math.min(r.bottom - b.bottom + pad, r.top - b.top - pad));
    else if (r.top < b.top + pad) box.scrollTop -= b.top + pad - r.top;
  }
  function composeKeys(C, ev) {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter' && C.dialog && C.dialog.contains(/** @type {Node} */ (ev.target))) {
      sendComposer(C);
      return true;
    }
    return false;
  }
  /** Hide the composer while Requests has the right panel (W and L): its words and subject stay. */
  function hideComposer(C) {
    C.hidden = true;
    if (C.dialog && C.dialog.open) C.dialog.close();
    unmark();
  }
  function showComposer(C) {
    C.hidden = false;
    if (C.dialog && !C.dialog.open) C.dialog.show();
    layoutPanels();
    ctx.relayout();
  }
  /**
   * Close the composer: `cancel` and `esc` keep the words as the subject's draft (no question asked), `sent` and `throw`
   * do not; `replace`, `swap`, `markup` and `stop` close it for another layer.
   */
  function finishComposer(how) {
    const C = S.compose;
    if (!C) return;
    clearTimeout(C.saveTimer);
    C.fit.disconnect();
    // closed in the moment Send shows "Sent" (Esc, Back, a move, another ask): the words went, so no draft of them stays
    const kept = how === 'sent' || C.sent ? false : how === 'throw' ? (forgetDraft(C.key), false) : C.busy ? Boolean(C.submitted) : keepDraft(C);
    C.how = how;
    C.closing = true;
    S.compose = null;
    ctx.layers.drop(C.layer);
    unmark();
    const d = C.dialog;
    if (d) {
      if (how === 'sent' && !C.modal) {
        // it slides away; its ids go at once (the next composer has the same ones), and so does the focus
        d.classList.add('is-leaving');
        d.removeAttribute('aria-labelledby');
        for (const x of d.querySelectorAll('[id]')) x.removeAttribute('id');
        const a = document.activeElement;
        if (a instanceof HTMLElement && d.contains(a)) a.blur();
        setTimeout(() => {
          if (d.open) d.close();
          d.remove();
        }, 200);
      } else {
        if (d.open) d.close();
        d.remove();
      }
    }
    if (kept && (how === 'cancel' || how === 'esc')) ctx.say('Draft kept.');
    const back = how === 'cancel' || how === 'esc' || how === 'sent';
    // asked from Look closer: it opens again on that file (its ground kept), its Ask about this focused
    const lookAsk = back && C.look ? reopenLook(C.look) : null;
    if (lookAsk) {
      C.opener = lookAsk;
      C.loc = locOf(lookAsk);
    }
    drawPins();
    // the page under a sheet as the owner left it (a send's pin is shown afterwards only when it is out of the window)
    if (how !== 'replace' && how !== 'markup' && how !== 'stop') restorePlace(C.place);
    // a send's focus goes back once its request has landed (landed): a redraw may make the opener anew first
    if ((how === 'cancel' || how === 'esc') && C.reqsBack && !lookAsk) backToRequests(C.reqsBack);
    else if (how === 'cancel' || how === 'esc') holdFocus(C.opener, C.loc, 0);
    ctx.relayout();
  }
  /** Requests again as a composer asked from it left it, the control it was asked from focused (New request, Ask again). */
  function backToRequests(b) {
    openRequests({ scope: b.scope });
    const R = S.reqs;
    if (!R || !R.dialog) return;
    R.opener = b.opener;
    R.loc = b.loc;
    const el = R.dialog.querySelector('[data-fk="' + CSS.escape(b.fk) + '"]');
    if (el instanceof HTMLElement) {
      if (R.body.contains(el)) showIn(R.body, el, 12);
      el.focus({ preventScroll: true });
    }
  }
  /**
   * Look closer again as a request asked from it left it: on its file (found by its label: a redraw may number it
   * anew) in its view, with the picture it was compared with, at its zoom and scroll, on its ground; or on the page's
   * colours, which their own button opens again (the shell gathers them).
   */
  function reopenLook(look) {
    if (!ctx.media || !ctx.isOpen()) return null;
    const opener = look.opener && look.opener.isConnected ? look.opener : refind(look.loc);
    if (look.palette) {
      // the page's colours: their button (the page's one) gathers them again, as drawn now
      const btn = refind({ fk: 'palette', sel: '', name: '' });
      if (!(btn instanceof HTMLElement)) return null;
      btn.click();
      if (!ctx.media.look()) return null;
    } else {
      const page = ctx.page();
      const m = page ? page.media.find((x) => x.label === look.label) : null;
      if (!m || !ctx.media.lookCloser({ media: m.id }, opener, look.state || null)) return null;
    }
    const el = ctx.media.look();
    const ask = el ? el.querySelector('[data-fk="lt-ask"]') : null;
    if (ask instanceof HTMLElement) ask.focus({ preventScroll: true });
    return ask instanceof HTMLElement ? ask : null;
  }
  /** The form a composer sends: words alone, or (a file attached) the words as the one point of a picture note. */
  function fieldsOf(C) {
    const words = C.ta.value.trim();
    const base = { action: 'wiki-edit', page: C.page, kind: C.kind, section: C.section || '', quote: C.quote || '' };
    // a picture with no file (the page's colours): the words as its one point, the picture as its frame
    if (!C.file) return C.picture ? { ...base, words: '', items: JSON.stringify([{ tags: [C.kind], text: words }]), name: '', frame: C.picture.url } : { ...base, words };
    const at = C.at !== undefined && C.at !== null ? { at: C.at } : {};
    return { ...base, words: '', items: JSON.stringify([{ tags: [C.kind], text: words }]), subject: JSON.stringify({ file: C.file.label, kind: C.file.kind, ...at }), name: '', ...(C.picture ? { frame: C.picture.url } : {}) };
  }
  async function sendComposer(C) {
    if (C.busy || C.sent || S.compose !== C) return;
    if (held(C.send) || C.send.disabled) return;
    if (C.picture && C.picture.url.length > MAX_PICTURE) {
      C.err = { text: BIG, drop: true };
      drawErr(C);
      ctx.say(BIG);
      return;
    }
    C.busy = true;
    C.err = null;
    drawErr(C);
    sendState(C);
    // Closed while sending (Esc, Back, a move, another ask): keep the draft and skip a 409's second try.
    const live = () => S.compose === C;
    const onBusy = () => {
      C.err = { text: BUSY_RETRY };
      drawErr(C);
      ctx.say(BUSY_RETRY);
    };
    clearTimeout(C.saveTimer);
    C.submitted = keepDraft(C) ? S.drafts.get(C.key) : null;
    const r = await submitRequest(C, fieldsOf(C), onBusy, live);
    C.busy = false;
    if (!r.ok) {
      if (!live()) return;
      C.err = failure(r);
      if (C.replaces && (r.cause === 'net' || r.cause === 'http')) C.err.text = 'Could not confirm the change to request ' + C.replaces + '. Check Requests or try the same change again. ' + KEPT;
      drawErr(C);
      sendState(C);
      ctx.say(C.err.text);
      return;
    }
    const req = r.json.request || null;
    C.sent = true;
    clearSubmitted(C.key, C.submitted);
    if (!live()) {
      // it was on its way when the composer closed, and it went: it lands now, and the focus stays where the owner is
      landed(req, C.replaced, null, null, false, true);
      return;
    }
    C.err = null;
    drawErr(C);
    sendState(C);
    // the toast that follows says it (a status of its own): the announcer does not say it again
    setTimeout(() => {
      // closed meanwhile for another layer (another ask, Requests over a hidden composer): the focus stays there
      const quiet = C.hidden || (S.compose !== C && C.how !== 'esc' && C.how !== 'cancel');
      if (S.compose === C) finishComposer('sent');
      landed(req, C.replaced, C.opener, C.loc, C.modal && !C.look, quiet);
    }, 900);
  }
  // Both the composer and the marked-picture kit replace in one operation. A retry
  // carries the same original number until Home confirms the saved request.
  async function submitRequest(sender, fields, onBusy, live) {
    if (!sender.replaces) return postOnce(fields, onBusy, live);
    const n = sender.replaces;
    if (!Number.isSafeInteger(n) || n < 1 || typeof sender.identity !== 'string') {
      return { ok: false, cause: 'refused', error: 'Reopen the original request to check this change. Your edits are kept here.' };
    }
    const res = await postOnce({ ...fields, replaces: String(n), identity: sender.identity }, onBusy, live);
    if (res.ok) {
      const prior = res.json.withdrawn;
      const next = res.json.request;
      if (prior?.n !== n || prior.identity !== sender.identity || prior.status !== 'withdrawn' ||
          !Number.isSafeInteger(next?.n) || next.n <= n || next.page !== fields.page || next.status === 'withdrawn') return { ok: false, cause: 'net' };
      S.over.set(n, prior);
      S.status.set(n, prior.status);
      S.doneNow.add(n);
      sender.replaced = n;
      sender.replaces = 0;
    }
    return res;
  }
  /** Take request `n` back with Home's form; what Home answered is kept until a poll catches up. */
  async function withdraw(n, onBusy, live) {
    const res = await postOnce({ action: 'wiki-edit-withdraw', n: String(n) }, onBusy, live);
    if (res.ok) {
      const req = res.json.request || null;
      if (req) {
        S.over.set(n, req);
        S.status.set(n, req.status);
      }
      S.doneNow.add(n);
    }
    return res;
  }
  /**
   * A request just saved: it shows at once (pin, count, card) until a poll brings it, and the owner is told. The focus
   * goes back to the control it was asked from (found again when a redraw made it anew), else to its new pin. Sent from
   * a sheet (`sheet`: the page was covered), the new pin is brought into the window when it is out of it. `quiet`: the
   * owner is elsewhere already (another ask, Requests): the focus and the page stay where they are.
   */
  function landed(req, replaced, opener, loc, sheet, quiet) {
    if (!req) return;
    S.sent = [req, ...S.sent.filter((r) => r.n !== req.n)];
    S.status.set(req.n, req.status);
    S.fresh = req.n;
    clearTimeout(S.freshTimer);
    S.freshTimer = setTimeout(() => { S.fresh = 0; }, 1600);
    ctx.toast.show({ text: 'Sent to your agent', sub: 'Request ' + req.n + (replaced ? ', in place of request ' + replaced : '') + '. You can keep reading.', icon: 'check', timeout: 6000, actions: [{ label: 'Show requests', run: () => openRequests({ n: req.n }) }] });
    if (quiet) {
      redrawAll();
      ctx.pollNow();
      return;
    }
    S.refocus = { el: opener || null, loc: loc || null, n: req.n, until: Date.now() + REFOCUS_MS, placed: null, first: true };
    redrawAll();
    refocusNow();
    const F = S.refocus;
    if (sheet && F && !F.moved) {
      const art = articleEl();
      const pin = art ? art.querySelector('.wk-pin[data-n="' + req.n + '"]') : null;
      if (liveEl(pin) && !shows(pin)) pin.scrollIntoView({ block: 'nearest' });
      F.moved = true;
    }
    ctx.pollNow();
  }

  // ------------------------------------------------------------------------------------------- where the focus goes back
  const isControl = (el) => el instanceof HTMLElement && el.matches('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
  const liveEl = (el) => el instanceof HTMLElement && el.isConnected && !el.closest('[inert]') && el.getClientRects().length > 0;
  /**
   * How to find a control again after a redraw made it anew: its `data-fk`, else its name within the figure (or the
   * hero) it belongs to. Null for anything else (the column, the page).
   */
  function locOf(el) {
    if (!(el instanceof HTMLElement) || !isControl(el)) return null;
    const fk = el.getAttribute('data-fk');
    if (fk) return { fk, sel: '', name: '' };
    const host = el.closest('[data-label]:not([data-label=""]), .wk-hero');
    const name = el.getAttribute('aria-label') || squash(el.textContent);
    if (!host || !name) return null;
    const label = host.getAttribute('data-label');
    return { fk: '', sel: label ? '[data-label="' + CSS.escape(label) + '"]' : '.wk-hero', name };
  }
  function refind(loc) {
    const hosts = ctx.hosts();
    if (!loc || !hosts) return null;
    // a block of the page (See the change): by its id, as the page draws it now
    if (loc.b) {
      const el = ctx.blockEl(loc.b);
      return liveEl(el) ? el : null;
    }
    if (loc.fk) return [...hosts.root.querySelectorAll('[data-fk="' + CSS.escape(loc.fk) + '"]')].find(liveEl) || null;
    for (const host of hosts.root.querySelectorAll(loc.sel)) {
      for (const b of host.querySelectorAll('button, a[href]')) if (liveEl(b) && (b.getAttribute('aria-label') || squash(b.textContent)) === loc.name) return b;
    }
    return null;
  }
  /** Focus goes back to `el` (or the control `loc` finds again; request `n`'s pin when neither is there) when a layer closes. */
  function holdFocus(el, loc, n) {
    S.refocus = { el: el || null, loc: loc || null, n, until: Date.now() + REFOCUS_MS, placed: null, first: true };
    refocusNow();
  }
  /**
   * Put the focus where it was promised (holdFocus, landed), and again when a redraw took it away (the article drawn
   * anew, the pins redrawn): the opener when it is a control, else the control found again, else the request's pin,
   * else the block it is about; a column or page the owner was on last. Once the owner moves on, it lets go.
   */
  function refocusNow() {
    const F = S.refocus;
    const hosts = ctx.hosts();
    if (!F || !hosts) return;
    if (Date.now() > F.until) {
      S.refocus = null;
      return;
    }
    const a = document.activeElement;
    if (F.placed && a === F.placed && F.placed.isConnected) return;
    // the first time it is placed whatever has the focus (a closing dialog gives it back to what it had before)
    const lost = F.first || !a || a === document.body || !a.isConnected || a === hosts.col || a === F.placed || (F.el && a === F.el);
    F.first = false;
    if (!lost) {
      // the owner went on (a toast's button, the bar, a field)
      S.refocus = null;
      return;
    }
    let t = liveEl(F.el) && isControl(F.el) ? F.el : null;
    if (!t && F.loc) t = refind(F.loc);
    // a send's new pin (or the block it is about): shown when it is out of the window, the one move a send makes
    let made = null;
    if (!t && F.n) {
      const art = articleEl();
      const page = ctx.page();
      const pin = art ? art.querySelector('.wk-pin[data-n="' + F.n + '"]') : null;
      const r = allRequests().find((x) => x.n === F.n);
      const a2 = !liveEl(pin) && r && page && r.page === page.path ? anchorOf(r) : null;
      made = liveEl(pin) ? pin : a2 && liveEl(a2.el) ? a2.el : null;
      // once: a redraw that makes the pin anew later never pulls the page back to it
      if (made && !F.moved && !shows(made)) made.scrollIntoView({ block: 'nearest' });
      if (made) F.moved = true;
    }
    const col = hosts.col;
    // the focus this places is the promise kept, not the owner moving on (onFocusIn)
    S.placing = true;
    try {
      if (t && !col.contains(t)) {
        // a control outside the text (a panel, the bar, Look closer): it shows wherever the page is
        if (document.activeElement !== t) t.focus({ preventScroll: true });
      } else {
        // in the text: the control (or the block, the pin) when it shows, else what is read now; never the column far
        // above, never the title the owner read past (the shell's focusBack, which never scrolls)
        const to = t || made || (liveEl(F.el) ? F.el : titleEl() || col);
        tabbable(to);
        ctx.focusBack(to);
      }
    } finally {
      S.placing = false;
    }
    const now = document.activeElement;
    F.placed = now && now !== document.body ? now : null;
  }
  /** An element's top shows in the window, under the bar and above the bottom block (the bar, the nav: always). */
  function shows(el) {
    const hosts = ctx.hosts();
    if (!hosts || !(el instanceof Element)) return false;
    if (el.closest('.wk-bar, .wk-bottom, .wk-nav')) return true;
    const top = el.getBoundingClientRect().top;
    const bottom = hosts.bottom.getBoundingClientRect();
    const foot = bottom.height > 0 ? bottom.top : window.innerHeight;
    return top >= hosts.bar.getBoundingClientRect().bottom && top < foot;
  }
  /** A block the focus goes to takes it (a paragraph, a heading) without becoming a tab stop. */
  function tabbable(el) {
    if (el instanceof HTMLElement && !isControl(el) && !el.hasAttribute('tabindex') && !el.matches('main, #wk-main')) el.setAttribute('tabindex', '-1');
  }

  // ------------------------------------------------------------------------------------------- entry points
  /** The selection inside the page's prose (it may cross blocks), as a subject; null without 3 letters selected there. */
  function selectionInfo() {
    const sel = window.getSelection ? window.getSelection() : null;
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    // a copy: the selection's own range is live, and the owner's drag must not move under them
    const range = sel.getRangeAt(0).cloneRange();
    const prose = proseEl();
    const page = ctx.page();
    if (!prose || !page || !prose.contains(range.startContainer) || !prose.contains(range.endContainer)) return null;
    // whole words: a selection that starts or ends inside a word takes the word whole (the quote reads as a citation)
    wholeWords(range);
    // the page's own words: a pin or a margin note the selection crosses is not in the quote
    const text = rangeText(range);
    if (text.length < 3) return null;
    const start = ctx.blockOf(range.startContainer);
    return { page: page.path, section: ctx.sectionOf(range.startContainer), block: start ? start.getAttribute('data-b') || '' : '', quote: text.slice(0, MAX_QUOTE), long: text.length > MAX_QUOTE, from: 'selection', range: range.cloneRange() };
  }
  /** The words of a text (Intl.Segmenter's, else runs of letters and digits): each its start and end. */
  function wordsIn(s) {
    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
      const out = [];
      for (const w of new Intl.Segmenter(undefined, { granularity: 'word' }).segment(s)) if (w.isWordLike) out.push([w.index, w.index + w.segment.length]);
      return out;
    }
    return [...s.matchAll(/[\p{L}\p{N}\p{M}]+(?:['’][\p{L}\p{N}\p{M}]+)*/gu)].map((m) => [m.index || 0, (m.index || 0) + m[0].length]);
  }
  /**
   * Move a range's ends out of the words they cut: a start inside a word goes to the word's start, an end inside one to
   * its end. Each end stays in its own text, so the range never leaves the blocks it was in. The selection on screen is
   * left as the owner drags it; the quote and its marks take the whole words.
   */
  function wholeWords(range) {
    const s = range.startContainer;
    const w0 = s.nodeType === Node.TEXT_NODE ? wordAround(s.nodeValue || '', range.startOffset) : null;
    if (w0) range.setStart(s, w0[0]);
    const e = range.endContainer;
    const w1 = e.nodeType === Node.TEXT_NODE ? wordAround(e.nodeValue || '', range.endOffset) : null;
    if (w1) range.setEnd(e, w1[1]);
  }
  /** The word of the text `t` that its offset `at` falls inside (not at the word's start or end), else null. */
  const wordAround = (t, at) => (at > 0 && at < t.length ? wordsIn(t).find(([a, b]) => a < at && at < b) || null : null);
  /**
   * Ask about the selection: the quote goes, the selection clears (the highlight marks it while the composer is open).
   * The block it starts in is where the focus goes back (the bubble that asked is gone by then), or what is read now
   * when that block left the window; a send puts it on the pin.
   */
  function askSelection(info, kind) {
    const sel = window.getSelection();
    if (sel) sel.removeAllRanges();
    hideBubble();
    const hosts = ctx.hosts();
    open({ ...info, kind, opener: (info.block && ctx.blockEl(info.block)) || (hosts ? hosts.col : null) });
  }
  /**
   * Use this text: the selection becomes the open composer's subject, its quote. A file it was about goes, with its
   * picture, the place in it and Look closer's way back: the request is about the text alone, never the text of one
   * part (or page) and the file of another.
   */
  function useText() {
    const C = S.compose;
    const info = S.bubble ? bubbleInfo(S.bubble) : null;
    if (!C || C.busy || C.sent || !info) return;
    const sel = window.getSelection();
    if (sel) sel.removeAllRanges();
    hideBubble();
    C.file = null;
    C.picture = null;
    C.at = undefined;
    C.items = null;
    C.look = null;
    if (C.err && C.err.drop) C.err = null;
    C.quote = info.quote;
    C.long = info.long;
    C.section = info.section;
    C.block = info.block;
    C.what = '';
    C.node = null;
    C.from = 'selection';
    if (C.page !== info.page) C.page = info.page;
    C.gone = false;
    rekey(C);
    refreshComposer(C);
    ctx.relayout();
    focusWords(C);
  }
  /** E and F2: the selection, else the part whose heading is the last above the top third of the window, else the page. */
  function keyAsk() {
    const C = S.compose;
    if (C) {
      if (C.hidden) closeRequests('back');
      focusWords(C);
      return;
    }
    const info = selectionInfo();
    if (info) {
      askSelection(info, 'change');
      return;
    }
    const page = ctx.page();
    const hosts = ctx.hosts();
    if (!page || !hosts) {
      open({ page: '', from: 'wiki' });
      return;
    }
    const barBottom = hosts.bar.getBoundingClientRect().bottom;
    const t = titleEl();
    if (t && t.getBoundingClientRect().bottom > barBottom) {
      open({ page: page.path, from: 'page' });
      return;
    }
    const line = window.innerHeight / 3;
    let at = null;
    const prose = proseEl();
    for (const hd of prose ? prose.querySelectorAll('h2, h3') : []) {
      if (hd.getBoundingClientRect().top < line) at = hd;
      else break;
    }
    open(at ? { page: page.path, section: headingText(at), from: 'section' } : { page: page.path, from: 'page' });
  }

  // ------------------------------------------------------------------------------------------- the selection bubble
  function onSelectionChange() {
    if (!ctx.isOpen()) return;
    clearTimeout(S.selTimer);
    S.selTimer = setTimeout(() => {
      if (!ctx.isOpen() || (S.N && S.N.snap.open)) return;
      const info = selectionInfo();
      if (info) showBubble(info);
      else hideBubble();
    }, 200);
  }
  document.addEventListener('selectionchange', onSelectionChange);
  /**
   * What a press on the bubble asks about: the selection as it is at the press. The bubble learns of a change 200 ms
   * after it, so a drag that paused on its way shows the bubble early, and a press right after the release would ask
   * about the part selected at the pause. With no selection left to read (it went less than 200 ms ago), the one the
   * bubble shows.
   */
  const bubbleInfo = (B) => selectionInfo() || B.info;
  function showBubble(info) {
    const hosts = ctx.hosts();
    if (!hosts) return;
    if (!S.bubble) {
      const el = h('div', { class: 'wk-bubble', role: 'toolbar', 'aria-label': 'Ask about the selected words', on: { mousedown: (ev) => ev.preventDefault() } });
      S.bubble = { el, info, layer: { name: 'bubble', close: () => hideBubble(true) } };
      hosts.panel.append(el);
      ctx.layers.push(S.bubble.layer);
    }
    const B = S.bubble;
    B.info = info;
    const C = S.compose && !S.compose.hidden ? S.compose : null;
    fill(B.el,
      C ? h('button', { class: 'tb', type: 'button', 'data-fk': 'use-text', on: { click: useText } }, ic('quote', 15), 'Use this text') : null,
      h('button', { class: 'tb', type: 'button', 'data-fk': 'ask-change', on: { click: () => askSelection(bubbleInfo(B), 'change') } }, ic('pen', 15), 'Ask to change this'),
      h('button', { class: 'tb', type: 'button', 'data-fk': 'ask-question', on: { click: () => askSelection(bubbleInfo(B), 'ask') } }, ic('chat', 15), 'Ask a question'));
    // above the selection's end with a mouse; below it on touch, clear of the system's own menu
    const rects = info.range.getClientRects();
    const last = rects.length ? rects[rects.length - 1] : info.range.getBoundingClientRect();
    const first = rects.length ? rects[0] : last;
    const root = hosts.root.getBoundingClientRect();
    const bw = B.el.offsetWidth;
    const bh = B.el.offsetHeight;
    const touch = coarse();
    const barBottom = hosts.bar.getBoundingClientRect().bottom;
    // a selection over several lines: above its first line, so the bubble covers none of it
    let top = touch ? last.bottom + 12 : first.top - bh - 10;
    if (!touch && top < barBottom + 6) top = last.bottom + 10;
    const vw = document.documentElement.clientWidth;
    const x = touch ? (first.left + last.right) / 2 : last.right;
    const left = Math.min(Math.max(8, x - bw / 2), vw - bw - 8);
    B.el.classList.toggle('is-below', top > last.top);
    B.el.style.left = (left - root.left) + 'px';
    B.el.style.top = (top - root.top) + 'px';
  }
  function hideBubble(fromStack) {
    const B = S.bubble;
    if (!B) return;
    S.bubble = null;
    if (!fromStack) ctx.layers.drop(B.layer);
    B.el.remove();
  }

  // ------------------------------------------------------------------------------------------- heading tools and the gutter
  /** Each part's tools: # (a link to the part) before its heading and ✎ (ask about the part) after it. */
  function decorate() {
    const prose = proseEl();
    const page = ctx.page();
    if (!prose || !page) return;
    for (const hd of prose.querySelectorAll('h2, h3')) {
      if (hd.querySelector('.wk-hx')) continue;
      const slug = slugOf(hd);
      const words = headingText(hd);
      // the heading is named by its own words (and its meter), never by the tools inside it
      const own = [...hd.children].filter((x) => x.matches('.wk-ht, .wk-meter'));
      const tag = slug || 'n' + (++S.hn);
      own.forEach((x, i) => { if (!x.id) x.id = 'wk-hn-' + tag + '-' + i; });
      if (own.length) hd.setAttribute('aria-labelledby', own.map((x) => x.id).join(' '));
      // each tool names its part; the title keeps the tool's own words
      const hash = h('button', { class: 'wk-hx wk-hx-hash', type: 'button', 'aria-label': 'Copy link to ' + words, title: 'Copy link to this part', 'data-fk': 'hx-link-' + slug, on: { click: () => copyLink(page.path, slug) } }, ic('hash', 16));
      const pen = h('button', { class: 'wk-hx wk-hx-ask', type: 'button', 'aria-label': 'Ask about ' + words, title: 'Ask about this part', 'data-fk': 'hx-ask-' + slug });
      pen.append(ic('pen', 16));
      pen.addEventListener('click', () => open({ page: page.path, section: words, from: 'section', opener: pen }));
      hd.prepend(hash);
      hd.append(pen);
    }
  }
  async function copyLink(rel, slug) {
    const url = window.location.href.split('#')[0] + ctx.pageHref(rel, slug || null);
    try {
      await navigator.clipboard.writeText(url);
      ctx.toast.show({ text: 'Link copied', icon: 'link', timeout: 2500 });
    } catch {
      // the owner copies it themselves: it stays until they close it, selected for Ctrl+C
      const el = ctx.toast.show({ text: 'Copy this link', sub: url, icon: 'link', timeout: UNTIL_CLOSED, actions: [{ label: 'Done', run: () => {} }] });
      const sub = el && el.querySelector('.toast-sub');
      const sel = window.getSelection();
      if (sub && sel) sel.selectAllChildren(sub);
    }
  }
  /** The block a pointer rests on, for the gutter's ✎: a list item, a quote, a table or a paragraph (never a figure). */
  function gutTarget(t) {
    const prose = proseEl();
    if (!prose || !t || !t.closest || !prose.contains(t)) return null;
    if (t.closest('figure, .wk-fig, .wk-hero, .wk-gallery, .wk-pins, .wk-draftdot, .wk-side, pre, h1, h2, h3, h4, h5, h6')) return null;
    const li = t.closest('li');
    if (li && prose.contains(li)) return { el: li, what: 'item' };
    let q = t.closest('blockquote');
    if (q && prose.contains(q)) {
      for (let up = q.parentElement && q.parentElement.closest('blockquote'); up && prose.contains(up); up = up.parentElement && up.parentElement.closest('blockquote')) q = up;
      return { el: q, what: 'quote' };
    }
    const tb = t.closest('.wk-table') || t.closest('table');
    if (tb && prose.contains(tb)) return { el: tb, what: 'table' };
    const p = t.closest('p');
    return p && prose.contains(p) ? { el: p, what: 'paragraph' } : null;
  }
  function onGutMove(ev) {
    if ((ev.pointerType && ev.pointerType !== 'mouse') || !finePointer() || !S.els) return;
    // on its way to a draft dot: the dot (and its word) shows alone
    if (ev.target instanceof Element && ev.target.closest('.wk-draftdot')) {
      hideGut();
      return;
    }
    const t = gutTarget(ev.target);
    if (!t) return;
    clearTimeout(S.gutHide);
    if (S.gutFor && S.gutFor.el === t.el) return;
    showGut(t);
  }
  /** The restrained block ask: a faint ✎ in the left gap at the block's first line, after the pointer rests .35 s (CSS). */
  function showGut(t) {
    const g = S.els.gut;
    g.classList.remove('is-on');
    S.gutFor = null;
    if (!placeGut(t)) return;
    S.gutFor = t;
    const label = 'Ask about this ' + t.what;
    g.setAttribute('aria-label', label);
    g.title = label;
    requestAnimationFrame(() => {
      if (S.gutFor === t && S.els) S.els.gut.classList.add('is-on');
    });
  }
  /** Put the ✎ at the block's first line in the left gap: false when there is no room for it. */
  function placeGut(t) {
    const hosts = ctx.hosts();
    const prose = proseEl();
    if (!hosts || !prose || !t.el.isConnected) return false;
    const g = S.els.gut;
    const root = hosts.root.getBoundingClientRect();
    const pr = prose.getBoundingClientRect();
    const line = firstLine(t.el);
    const top = line.top + Math.max(0, (Math.min(line.height, 40) - 28) / 2);
    // a draft dot in the gap at that line keeps its place (it is how the owner gets back to the draft): the ✎ stands
    // left of it, or (no room) does not show
    let left = pr.left - 36;
    for (const d of S.dots) {
      if (!d.dot.isConnected || d.dot.classList.contains('is-chip')) continue;
      const r = d.dot.getBoundingClientRect();
      if (r.width && r.top < top + 28 && r.bottom > top && r.left < left + 28) left = Math.min(left, r.left - 32);
    }
    if (left < 2) return false;
    g.style.left = (left - root.left) + 'px';
    g.style.top = (top - root.top) + 'px';
    return true;
  }
  function hideGut() {
    clearTimeout(S.gutHide);
    S.gutFor = null;
    if (S.els) S.els.gut.classList.remove('is-on');
  }
  const hideGutSoon = () => {
    clearTimeout(S.gutHide);
    S.gutHide = setTimeout(hideGut, 300);
  };
  function gutClick() {
    const t = S.gutFor;
    const page = ctx.page();
    if (!t || !t.el.isConnected || !page) return;
    const text = squash(/** @type {HTMLElement} */ (t.el).innerText || t.el.textContent);
    const top = ctx.blockOf(t.el);
    hideGut();
    // the gutter's ✎ is no tab stop and fades: the focus goes back to the block it asked about (a send's, to the new pin)
    open({ page: page.path, section: ctx.sectionOf(t.el), block: top ? top.getAttribute('data-b') || '' : '', what: t.what, node: t.el, quote: text.slice(0, MAX_QUOTE), long: text.length > MAX_QUOTE, from: 'block', opener: t.el });
  }

  // ------------------------------------------------------------------------------------------- marking up a picture
  /** The note kit, made once the wiki's index gave its constants (the marks' ink, the limits). */
  function noteKit() {
    if (S.N) return S.N;
    const shell = ctx.shell();
    if (!shell) return null;
    const N = P.noteKit(K, {
      ink: shell.ink, tags: KINDS, limits: shell.limits, mod: MOD, token: ctx.env.token, toast: { show: (o) => ctx.toast.show(o) }, autoName: P.autoName,
      post: (body) => notePost(body),
      notes: () => [],
      frameUrl: () => '',
      title: () => 'Ask about ' + (S.note ? ctx.pretty(S.note.file.name || baseName(S.note.file.label)) : 'this picture'),
      sub: () => (S.note ? (S.note.page ? fileWhere(S.note.page, S.note.file) : 'The whole wiki') : ''),
      hint: () => 'Describe each mark.',
      hintLong: () => 'Draw on the picture, then say what should change at each number.',
      nameExample: 'e.g. Make the outline thicker',
      saves: false,
      get crisp() {
        return Boolean(S.note && S.note.file.pixel);
      },
      requestKind: 'change',
      firstTags: () => [(S.note && S.note.kind) || 'change'],
      onClose: (_snap, cancelled) => noteClosed(cancelled),
      onSaved: () => {},
      onDeleted: () => {},
    });
    // its sheets live inside it: kept live while the rest of the wiki is inert
    N.el.append(...N.sheets);
    K.modals(N.sheets);
    // its Send's key (noteKeys sends on it) and its close's, named for assistive tech, out of their names: the key caps
    // are for the eye (they hide on touch screens), and the kit draws Send's anew as it changes
    const send = N.el.querySelector('.sfoot .btn-primary');
    if (send) {
      send.setAttribute('aria-keyshortcuts', SEND_KEYS);
      const quiet = () => {
        for (const k of send.querySelectorAll('.kbd')) k.setAttribute('aria-hidden', 'true');
      };
      quiet();
      new MutationObserver(quiet).observe(send, { childList: true });
    }
    const x = N.el.querySelector('[data-fk="snap-x"]');
    if (x) {
      x.setAttribute('aria-label', 'Close without sending');
      x.setAttribute('aria-keyshortcuts', 'Escape');
    }
    // the dialog is named by its title as it shows ("Ask about Farmer walk 1"), and described by where the file is
    const title = N.el.querySelector('.shead h2');
    const where = N.el.querySelector('.shead .st-sub');
    if (title) {
      title.id = 'wk-note-title';
      N.el.removeAttribute('aria-label');
      N.el.setAttribute('aria-labelledby', title.id);
    }
    if (where) {
      where.id = 'wk-note-where';
      N.el.setAttribute('aria-describedby', where.id);
    }
    S.N = N;
    return N;
  }
  /**
   * The note kit's picture drawn as the wiki draws pictures, the picture itself unchanged (its marks are kept in its own
   * proportions, and what is sent is the picture as given): pixel art at the largest whole-number scale of the file's
   * own pixels that the stage takes; a small painted picture enlarged smoothly to fill a good part of the stage (the
   * kit draws it at three times its size at most); anything else as the kit fits it.
   */
  function fitKit() {
    const N = S.N;
    const F = S.kitFit;
    if (!N || !F || !N.snap.open) return;
    const stage = N.el.querySelector('.spic');
    // the kit's own room around the picture (its stage's padding)
    const W = stage ? stage.clientWidth - 36 : 0;
    const H = stage ? stage.clientHeight - 36 : 0;
    let w = 0;
    let hh = 0;
    if (W > 0 && H > 0) {
      if (F.pixel) {
        const d = Math.floor(Math.min(W / F.w, H / F.h));
        if (d >= 1) {
          w = F.w * d;
          hh = F.h * d;
        }
      } else {
        const fit = Math.min(W / F.iw, H / F.ih);
        const kit = Math.min(fit, F.iw < 640 ? 3 : 1.5);
        const s = Math.max(kit, 0.6 * fit);
        if (s > kit + 0.01) {
          w = Math.floor(F.iw * s);
          hh = Math.floor(F.ih * s);
        }
      }
    }
    N.el.classList.toggle('wk-fit', w > 0);
    N.el.style.setProperty('--wk-kit-w', w ? w + 'px' : '');
    N.el.style.setProperty('--wk-kit-h', hh ? hh + 'px' : '');
    if (w) N.layout();
  }
  /** The note kit's send as a wiki request: the page, the part, the kind of the first point's first tag, no words. */
  async function notePost(body) {
    const M = S.note;
    if (!M) return { ok: false, error: 'This picture is not open any more.' };
    let items = [];
    try {
      items = JSON.parse(body.get('items') || '[]');
    } catch {
      items = [];
    }
    const first = Array.isArray(items) && items[0] && Array.isArray(items[0].tags) ? items[0].tags[0] : '';
    const frame = body.get('frame');
    const subject = body.get('subject');
    const fields = { action: 'wiki-edit', page: M.page, section: M.section || '', kind: KINDS.some((k) => k[0] === first) ? first : 'change', words: '', quote: M.quote || '', items: body.get('items') || '[]', name: body.get('name') || '', ...(frame ? { frame } : {}), ...(subject ? { subject } : {}) };
    M.submitted = keepNoteDraft(M) ? S.drafts.get(M.key) : null;
    const r = await submitRequest(M, fields, () => ctx.say(BUSY_RETRY), () => S.note === M);
    if (r.ok) {
      M.request = r.json.request || null;
      clearSubmitted(M.key, M.submitted);
      if (M.request && S.note !== M) landed(M.request, M.replaced, null, null, false, true);
      return { ok: true, json: r.json };
    }
    if (r.cause === 'net' || r.cause === 'http') return { ok: false, uncertain: true, error: 'Could not confirm delivery. Check Requests before trying again.' };
    return { ok: false, error: failure(r).text };
  }
  function markUpFrom(C) {
    if (C.busy || C.sent) return;
    // a marked draft opened in the composer goes back to its marks while its words are as it left them
    const items = C.items && C.ta.value === C.itemsWords ? { items: C.items } : {};
    markUp({ page: C.page, section: C.section, quote: C.quote, kind: C.kind, words: C.ta.value, file: C.file, picture: C.picture, at: C.at, opener: C.opener, replaces: C.replaces, ...items }, C);
  }
  /**
   * Mark up a picture of `sub.file` with the note kit, mounted in the topmost layer (Look closer when it is open, else the
   * wiki's frame); a modal sheet closes first, keeping its draft. A kind with no still picture opens Look closer first.
   */
  async function markUp(sub, C) {
    if (!sub || !sub.file || !ctx.isOpen() || !ctx.hosts()) return;
    const N = noteKit();
    if (!N) {
      ctx.toast.show({ text: 'The wiki is still loading', sub: 'Try again in a moment.', icon: 'info', timeout: 2500 });
      return;
    }
    if (N.snap.open) return;
    hideBubble();
    let back = null;
    if (C) {
      // the composer comes back on Cancel as it was (its words, and for Change my words the request's own words to tell
      // a change from), its Look closer place with it (asked from there: Send and Cancel reopen it)
      back = { page: C.page, section: C.section, block: C.block, what: C.what, from: C.from, quote: C.quote, kind: C.kind, words: C.ta.value, key: C.key, file: C.file, picture: C.picture || null, at: C.at, replaces: C.replaces, identity: C.identity, edits: C.edits, orig: C.orig, look: C.look || null };
      finishComposer('markup');
    } else if (S.compose && S.compose.modal) finishComposer('swap');
    if (S.reqs && S.reqs.modal) closeRequests('swap');
    const file = sub.file;
    if (file.kind !== 'image' && ctx.media && !ctx.media.look()) ctx.media.lookCloser({ media: file.id }, sub.opener || null);
    // a picture that comes after the owner moved on opens no kit (stillAsked); a composer it closed is its draft then
    const t = askTurn();
    const got = sub.picture ? { picture: sub.picture, why: '', loading: false } : await snapOf(file, sub.at);
    const pic = await crisp(got.picture, file);
    if (!stillAsked(t, '')) return;
    if (!pic) {
      // the media module still loading, or why the picture could not be taken (a still that does not decode, a view
      // that cannot load): the kit has nothing to mark
      noSnap(file, got, got.loading ? 'Try again in a moment.' : 'Try Mark it up again.');
      if (back) open(back);
      return;
    }
    const look = ctx.media ? ctx.media.look() : null;
    const mount = look || ctx.hosts().root;
    mount.append(N.el);
    // pixel art, and a small picture drawn large, stays crisp at any scale the kit fits it to
    N.el.classList.toggle('wk-px', Boolean(file.pixel || pic.crisp));
    // its draft's key (the composer's when it came from one): a figure's Mark it up opens on the draft of that file, and
    // Change my words on a marked request keeps its change apart from it
    const key = C ? C.key : sub.key || draftKey(sub.page || '', '', file.label, sub.section || '', '') + editsTail(sub.edits || sub.replaces || 0);
    const d = !C && !(sub.items && sub.items.length) && !sub.replaces ? S.drafts.get(key) || null : null;
    const kind = (d && d.kind) || sub.kind || 'change';
    const opener = sub.opener || activeIn();
    const quote = d ? d.quote || '' : sub.quote;
    const edits = C ? C.edits : sub.edits || sub.replaces || (d && d.edits) || 0;
    const M = { page: sub.page || '', section: sub.section || '', quote: squash(quote).slice(0, MAX_QUOTE), file, from: sub.from || 'figure', kind, back, look: back ? back.look : null, key, inert: !look, request: null, opener, loc: locOf(opener), layer: null, quiet: false, ended: false, replaces: sub.replaces || d?.replaces || 0, replaced: 0, edits };
    // closed by the stack (Back, a move, Look closer closing under it, the wiki closing; Esc is the kit's own key):
    // what it holds is kept as its file's draft, nothing opens again, and the focus goes back to where it was opened
    M.layer = { name: 'note', modal: true, close: () => closeNoteQuietly(M, true, true), keys: noteKeys };
    S.note = M;
    if (M.inert) ctx.setInert(N.el);
    ctx.layers.push(M.layer);
    const words = squash(d ? d.words : sub.words);
    const at = d?.anchor ?? sub.at ?? pic.at;
    M.anchor = at;
    M.identity = C?.identity || d?.identity || sub.identity;
    const items = sub.items && sub.items.length ? sub.items : d ? markedPoints(d.items) : null;
    N.open({ image: pic.url, iw: pic.w, ih: pic.h, subject: { file: file.label, kind: file.kind, ...(at !== undefined && at !== null ? { at } : {}) }, items: items || (words ? [{ tags: [kind], text: words }] : null) });
    // drawn as the wiki draws pictures, at each size of the stage (a crisp copy is the file enlarged `k` times)
    const k = pic.crisp && pic.k ? pic.k : 1;
    S.kitFit = { pixel: Boolean(file.pixel || pic.crisp), w: pic.w / k, h: pic.h / k, iw: pic.w, ih: pic.h };
    const stage = N.el.querySelector('.spic');
    S.kitRo = S.kitRo || new ResizeObserver(() => fitKit());
    if (stage) S.kitRo.observe(stage);
    fitKit();
    // once the kit has focused its point's words (a frame after it opens) and laid its panel out
    requestAnimationFrame(() => requestAnimationFrame(showPoint));
  }
  /**
   * The kit's focused point shows in its panel under the Points head (which stays put as the points scroll): the whole
   * point (its number, its kinds and its words) where it fits, else its words whole. Only the panel scrolls.
   */
  function showPoint() {
    const N = S.N;
    const a = document.activeElement;
    const box = N && N.snap.open ? N.el.querySelector('.sscroll') : null;
    if (!(box instanceof HTMLElement) || !(a instanceof HTMLElement) || !box.contains(a)) return;
    const b = box.getBoundingClientRect();
    const head = box.querySelector('.sec-head');
    const top = b.top + (head ? head.getBoundingClientRect().height : 0) + 4;
    const bottom = b.bottom - 4;
    const pt = a.closest('.pt');
    const whole = pt && pt.getBoundingClientRect().height <= bottom - top ? pt : a;
    const r = whole.getBoundingClientRect();
    if (r.bottom > bottom) box.scrollTop += r.bottom - bottom;
    else if (r.top < top) box.scrollTop -= top - r.top;
  }
  /**
   * The kit's points as its file's draft (words, and marks while there are any), when it closes without a send or a
   * discard: a reopened draft, the figure's Mark it up or its Ask open on them again. True when one is kept.
   */
  function keepNoteDraft(M) {
    const N = S.N;
    if (!N || !N.snap.open || S.note !== M || !M.key) return false;
    const points = N.snap.items.map((it) => ({ tags: it.tags.slice(), text: it.text, mark: it.mark ? JSON.parse(JSON.stringify(it.mark)) : null })).filter((it) => it.text.trim() || it.mark);
    if (!points.length) return false;
    const marked = points.some((p) => p.mark);
    const said = points.filter((p) => p.text.trim());
    const words = !marked && said.length === 1 ? said[0].text : said.map((p, i) => (i + 1) + '. ' + p.text.trim()).join('\n');
    const first = points[0].tags[0];
    const back = M.back;
    const d = {
      page: M.page, section: M.section, block: back ? back.block || '' : '', what: back ? back.what || '' : '', from: back ? back.from : M.from,
      file: M.file.label, kind: KINDS.some((k) => k[0] === first) ? first : M.kind, words, quote: M.quote, long: false, attach: true,
      replaces: M.replaces || 0, ...(M.edits ? { edits: M.edits, identity: M.identity, anchor: M.anchor } : {}), ...(marked ? { items: points } : {}), at: new Date(ctx.now()).toISOString(),
    };
    S.drafts.set(M.key, d);
    ctx.store.set(M.key, d);
    return true;
  }
  /** The note's layer gone, whatever closed it: off the stack, the page live again, the kit and its sheets out of the frame. */
  function endNote(M) {
    if (M.ended) return;
    M.ended = true;
    if (S.note === M) S.note = null;
    ctx.layers.drop(M.layer);
    if (M.inert) ctx.setInert(null);
    if (S.kitRo) S.kitRo.disconnect();
    S.kitFit = null;
    const N = S.N;
    if (N) {
      N.el.classList.remove('wk-fit');
      for (const sheet of N.sheets) if (sheet.open) sheet.close();
      // a closed kit never waits in the frame: an overlay's inert pass would catch it there and carry it over
      N.el.remove();
    }
  }
  /**
   * Close the note for another layer or the wiki's end (the stack's close, a toast's Requests): its draft kept, its
   * layer dropped, nothing opened again. `say`: tell the owner (and show its dot), unless the wiki is closing.
   * `refocus` (the stack closed it: Back, a move): the focus goes back to its opener (Mark it up, the control it was
   * opened from), unless the move drew another page (the shell gives that page's title the focus), the opener is gone
   * (Look closer closed with it), or the focus is already somewhere (the shell's heading on a move within the page).
   */
  function closeNoteQuietly(M, say, refocus) {
    if (M.ended) return;
    M.quiet = true;
    const kept = S.N?.snap.sending ? Boolean(M.submitted) : keepNoteDraft(M);
    if (S.N && S.N.snap.open && S.note === M) S.N.close(true, true);
    endNote(M);
    if (kept && say && ctx.isOpen()) {
      ctx.say('Draft kept.');
      drawPins();
    }
    if (!refocus) return;
    // once the stack's pass is over: a move goes on to let the page go (onLeave) and to draw the next, then this runs
    const moves = S.moves;
    queueMicrotask(() => {
      const a = document.activeElement;
      if (S.moves !== moves || !ctx.isOpen() || (a && a !== document.body && a.isConnected)) return;
      const t = liveEl(M.opener) ? M.opener : refind(M.loc);
      if (t) holdFocus(t, M.loc, 0);
    });
  }
  function noteKeys(ev) {
    const N = S.N;
    if (!N || !N.snap.open) return false;
    const sheet = N.sheets.find((d) => d.open);
    if (sheet) {
      if (ev.key !== 'Escape') return false;
      sheet.close();
      return true;
    }
    const mod = ev.ctrlKey || ev.metaKey;
    if (ev.key === 'Escape') {
      N.close(true);
      return true;
    }
    if (mod && ev.key === 'Enter') {
      N.send();
      return true;
    }
    if (mod && ev.key.toLowerCase() === 'z' && !typing(ev.target)) {
      N.undo();
      return true;
    }
    return false;
  }
  /**
   * The note kit closed: sent (its request lands, its draft goes), cancelled (back to the composer it came from), or
   * closed by the stack (quiet: its draft was kept, nothing opens again).
   */
  function noteClosed(cancelled) {
    const M = S.note;
    if (!M) return;
    // the owner's own Discard: a cancel with changes always asks first (the stack's close is quiet)
    const discarded = cancelled && !M.quiet && Boolean(S.N && S.N.dirty());
    endNote(M);
    if (M.request) {
      // asked from Look closer by way of the composer: Look closer opens again as it was, its Ask about this focused
      const lookAsk = M.look ? reopenLook(M.look) : null;
      // the toast says it (a status of its own): the announcer does not say it again
      landed(M.request, M.replaced, lookAsk || M.opener, lookAsk ? locOf(lookAsk) : M.loc);
      return;
    }
    if (M.quiet) return;
    // "Discard this note?" answered Discard: a draft it opened on goes too (a composer it came from keeps its words)
    if (discarded && !M.back && S.drafts.has(M.key)) {
      forgetDraft(M.key);
      drawPins();
    }
    if (cancelled && M.back) open(M.back);
    else holdFocus(M.opener, M.loc, 0);
  }

  // ------------------------------------------------------------------------------------------- Requests
  /** Open Requests (the right panel at W and L, a sheet at T and P), at a card when `at.n` names one. */
  function openRequests(at) {
    const where = at || {};
    if (!ctx.isOpen() || !ctx.hosts()) return;
    // a toast's action while the note kit or Look closer is open: the panel opens beside the page, so they close first
    // (the kit's words and marks kept as its draft)
    if (S.note) closeNoteQuietly(S.note, true);
    closeLook();
    hideBubble();
    const page = ctx.page();
    const view = ctx.render().view;
    let R = S.reqs;
    if (!R) {
      const C = S.compose;
      if (C) {
        if (modalSize()) finishComposer('swap');
        else hideComposer(C);
      }
      R = {
        scope: where.scope || (page && (view === 'page') ? 'page' : 'all'), block: '', drawn: '', modal: false, dialog: null, layer: null, closing: false, opener: activeIn(), loc: null,
        seg: h('div', { class: 'seg wk-scope', role: 'group', 'aria-label': 'Which requests' }),
        body: h('div', { class: 'wk-slot-body wk-reqs-body', tabindex: '-1' }),
      };
      R.loc = locOf(R.opener);
      R.head = K.sheetHead({ id: 'wk-reqs-title', title: 'Your requests', close: () => closeRequests('close'), fk: 'reqs-x' });
      R.tools = h('div', { class: 'wk-reqs-tools' }, R.seg, h('span', { class: 'grow' }), h('button', { class: 'btn btn-sm', type: 'button', 'data-fk': 'new-request', on: { click: () => open({ page: '', from: 'wiki' }) } }, ic('pen', 14), 'New request'));
      S.reqs = R;
      mountRequests(R);
      R.layer = { name: 'requests', modal: R.modal, close: () => closeRequests('esc'), keys: reqKeys };
      ctx.layers.push(R.layer);
    } else if (where.scope) R.scope = where.scope;
    if (where.block !== undefined) R.block = where.block || '';
    if (where.group === 'done') S.doneOpen = true;
    const r = where.n ? allRequests().find((x) => x.n === where.n) : null;
    if (r) {
      if (R.scope === 'page' && (!page || r.page !== page.path)) R.scope = 'all';
      if (DONE[r.status]) S.doneOpen = true;
      if (R.block && anchorIdOf(r) !== R.block) R.block = '';
    }
    if (!page && R.scope === 'page') R.scope = 'all';
    drawRequests(true);
    if (r) focusCard(r.n, Boolean(where.answer));
    else {
      const b = R.seg.querySelector('[aria-pressed="true"]');
      if (b) b.focus({ preventScroll: true });
    }
    ctx.relayout();
  }
  function mountRequests(R) {
    const hosts = ctx.hosts();
    R.modal = modalSize();
    const d = h('dialog', { class: 'sheet wk-slot wk-reqs ' + (R.modal ? 'wk-bsheet is-' + ctx.size().toLowerCase() : 'wk-panel'), 'aria-labelledby': 'wk-reqs-title' });
    d.addEventListener('cancel', (ev) => {
      ev.preventDefault();
      closeRequests('close');
    });
    d.addEventListener('close', () => {
      if (S.reqs === R && R.dialog === d && !R.closing) closeRequests('close');
    });
    if (R.modal) K.modals([d]);
    fill(d, R.head, R.tools, R.body);
    R.dialog = d;
    if (R.layer) R.layer.modal = R.modal;
    (R.modal ? hosts.sheets : hosts.panel).append(d);
    if (R.modal) d.showModal();
    else {
      d.show();
      layoutPanels();
    }
  }
  /** Close Requests; a composer it hid (W and L) comes back. */
  function closeRequests(how) {
    const R = S.reqs;
    if (!R) return;
    S.reqs = null;
    R.closing = true;
    ctx.layers.drop(R.layer);
    if (R.dialog) {
      if (R.dialog.open) R.dialog.close();
      R.dialog.remove();
    }
    setHl('wk-pin', null);
    const C = S.compose;
    if (C && C.hidden && how !== 'stop') {
      showComposer(C);
      if (how !== 'swap') focusWords(C);
    } else if (how === 'close' || how === 'esc') {
      // the margin live again first (under the open panel its pins and notes are inert): a pin it was opened from takes
      // the focus back
      place();
      holdFocus(R.opener, R.loc, 0);
    }
    ctx.relayout();
  }
  /**
   * R, the bar's button and the thumb bar. While a question waits (the button reads "1 question"), Requests opens on it
   * with its answer box focused, as A does: this page's first, else the newest anywhere (All).
   */
  function toggleRequests() {
    if (S.reqs) {
      closeRequests('close');
      return;
    }
    const qs = allRequests().filter((r) => r.status === 'question');
    const page = ctx.page();
    const q = (page && qs.find((r) => r.page === page.path)) || qs[0] || null;
    if (!q) {
      openRequests();
      return;
    }
    S.qLast = q.n;
    openRequests({ n: q.n, answer: true });
  }
  function reqKeys(ev) {
    const R = S.reqs;
    if (!R || !R.dialog) return false;
    // "Take this back?" is the topmost thing: Esc answers Keep it, and Requests stays open
    if (ev.key === 'Escape' && S.confirm && R.body.querySelector('.wk-confirm')) {
      const n = S.confirm;
      S.confirm = 0;
      redrawCards();
      focusIn('takeback-' + n, R.body);
      return true;
    }
    if (!(ev.ctrlKey || ev.metaKey) || ev.key !== 'Enter') return false;
    const t = /** @type {HTMLElement} */ (ev.target);
    const card = t && t.closest ? t.closest('.wk-req') : null;
    if (!card || !R.dialog.contains(card) || t.tagName !== 'TEXTAREA') return false;
    const r = allRequests().find((x) => String(x.n) === card.getAttribute('data-n'));
    if (r && r.status === 'question') sendAnswer(r, R.body);
    return true;
  }
  function focusCard(n, answer) {
    const R = S.reqs;
    if (!R) return;
    const el = R.body.querySelector('.wk-req[data-n="' + n + '"]');
    if (!el) return;
    // the first card of its group brings the group's heading along
    const group = el.closest('.wk-group');
    const lead = group && group.querySelector('.wk-req') === el ? group : el;
    R.body.scrollTop = Math.max(0, lead.offsetTop - 12);
    el.classList.add('is-at');
    const ta = answer ? el.querySelector('textarea') : null;
    (ta || el).focus({ preventScroll: true });
    // the answer box shows whole above the panel's (or the sheet's) edge, its question above it as far as room allows
    if (ta) showIn(R.body, ta, 12);
  }
  /** A: the next question waiting for the owner, its answer box focused. */
  function nextQuestion() {
    const qs = allRequests().filter((r) => r.status === 'question');
    if (!qs.length) {
      ctx.say('No questions waiting.');
      return;
    }
    const at = qs.findIndex((r) => r.n === S.qLast);
    const q = qs[(at + 1) % qs.length];
    S.qLast = q.n;
    openRequests({ n: q.n, answer: true });
  }
  /** Draw Requests again when what it shows changed (or `force`), keeping the focus and the caret. */
  function drawRequests(force) {
    const R = S.reqs;
    if (!R) return;
    const page = ctx.page();
    const all = allRequests();
    const here = page ? all.filter((r) => r.page === page.path) : [];
    if (!page && R.scope === 'page') R.scope = 'all';
    let list = R.scope === 'page' ? here : all;
    if (R.block) list = list.filter((r) => anchorIdOf(r) === R.block);
    const C = S.compose;
    const key = JSON.stringify([R.scope, R.block, page && page.path, list.map(cardKey), here.length, all.length, S.doneOpen, Boolean(C && C.hidden), blocked(), Math.floor(ctx.now() / 60000)]);
    if (!force && key === R.drawn) return;
    R.drawn = key;
    const more = (ctx.index() && ctx.index().more) || 0;
    const scopeBtn = (id, label) => h('button', { class: 'seg-btn', type: 'button', 'aria-pressed': String(R.scope === id), 'data-fk': 'scope-' + id, on: { click: () => { R.scope = id; R.block = ''; drawRequests(true); } } }, label);
    K.keepFocus(R.seg, () => fill(R.seg, page ? scopeBtn('page', 'This page (' + here.length + ')') : null, scopeBtn('all', 'All (' + (all.length + more) + ')')));
    const qs = list.filter((r) => r.status === 'question');
    const mid = list.filter((r) => r.status === 'sent' || r.status === 'seen' || r.status === 'working');
    // what finished during this visit comes first in Done, and Done opens the first time it shows one: it never lands folded
    const done = [...list.filter((r) => DONE[r.status] && S.doneNow.has(r.n)), ...list.filter((r) => DONE[r.status] && !S.doneNow.has(r.n))];
    const landing = done.filter((r) => S.doneNow.has(r.n) && !S.doneSeen.has(r.n));
    if (landing.length) {
      S.doneOpen = true;
      for (const r of landing) S.doneSeen.add(r.n);
    }
    const older = Math.max(0, done.length - DONE_SHOWN) + (R.scope === 'all' ? more : 0);
    fillKeeping(R.body, [
      C && C.hidden ? h('button', { class: 'wk-backdraft', type: 'button', 'data-fk': 'back-draft', on: { click: () => closeRequests('back') } }, ic('left', 14), h('span', { class: 'wk-backdraft-t' }, h('b', { text: 'Back to your draft' }), h('span', { text: chipText(C) }))) : null,
      R.block ? h('div', { class: 'wk-filter' }, ic('pin', 14), h('span', { text: 'Requests about ' + (R.block.startsWith('file:') ? ctx.pretty(baseName(R.block.slice(5))) : 'this part') }), h('button', { class: 'linkbtn', type: 'button', 'data-fk': 'unfilter', text: 'Show all', on: { click: () => { R.block = ''; drawRequests(true); } } })) : null,
      !list.length ? h('div', { class: 'wk-noreqs' }, h('span', { class: 'wk-noreqs-ic' }, ic('message', 20)), h('p', { text: R.scope === 'page' ? 'Nothing asked on this page yet. Select any words, or point at a part, to ask.' : 'No requests yet.' })) : null,
      qs.length ? h('section', { class: 'wk-group is-q', 'aria-labelledby': 'wk-g-q' }, h('h3', { class: 'eyebrow wk-group-h', id: 'wk-g-q' }, ic('chat', 12), 'Needs your answer'), h('div', { class: 'wk-cards' }, qs.map((r, i) => card(r, { panel: true, primary: i === 0, box: R.body })))) : null,
      mid.length ? h('section', { class: 'wk-group', 'aria-labelledby': 'wk-g-a' }, h('h3', { class: 'eyebrow wk-group-h', id: 'wk-g-a', text: 'With your agent' }), h('div', { class: 'wk-cards' }, mid.map((r) => card(r, { panel: true, box: R.body })))) : null,
      done.length ? h('section', { class: 'wk-group is-done' },
        h('h3', { class: 'wk-group-h' }, h('button', { class: 'disclose wk-done-t', type: 'button', 'aria-expanded': String(S.doneOpen), 'aria-controls': 'wk-done', 'data-fk': 'done', on: { click: () => { S.doneOpen = !S.doneOpen; drawRequests(true); } } }, h('span', { class: 'eyebrow', text: 'Done (' + done.length + ')' }), ic('down', 14, 'chev'))),
        S.doneOpen ? h('div', { class: 'wk-cards', id: 'wk-done' }, done.slice(0, DONE_SHOWN).map((r) => card(r, { panel: true, box: R.body })), older ? h('p', { class: 'wk-older', text: 'and ' + fmt(older) + ' older' }) : null) : null) : null]);
    // a card that just landed (its strip draws now) is brought into view, unless the owner is typing in the panel
    const fresh = landing.length ? R.body.querySelector('.wk-req[data-n="' + landing[0].n + '"]') : null;
    const a = document.activeElement;
    if (fresh && !(a && R.body.contains(a) && typing(a))) {
      const box = R.body.getBoundingClientRect();
      const at = fresh.getBoundingClientRect();
      if (at.top < box.top || at.bottom > box.bottom) R.body.scrollTop += at.top - box.top - Math.max(12, (box.height - at.height) / 2);
    }
  }
  const cardKey = (r) => [r.n, r.status, r.thread.length, r.picture, S.confirm === r.n, S.busy.has(r.n), S.errs.get(r.n) || '', S.more.has(r.n), nudges(r)];

  // ------------------------------------------------------------------------------------------- the request card
  /** The progress line: Sent, Seen, Working, Fixed; a question and a won't-fix end it in their own tone. */
  function steps(r) {
    let [at, end] = STEP[r.status] || STEP.sent;
    // an answer on its way back keeps the line where the agent had it, its end marked as the owner's send
    const back = r.status === 'sent' && answered(r);
    if (back) {
      at = Math.max(1, ...agentSaid(r).map((m) => (m.status && STEP[m.status] ? Math.min(2, STEP[m.status][0]) : 0)));
      end = 'send';
    }
    const terminal = r.status === 'wontfix' || r.status === 'withdrawn';
    const kids = [];
    for (let i = 0; i <= 3; i++) {
      if (terminal && i > at) break;
      if (i) kids.push(h('b', { class: i <= at ? 'on' : null }));
      if (i === at && end) kids.push(h('span', { class: 'wk-stepend' }, ic(end, 11)));
      else kids.push(h('i', { class: i < at ? 'on' : i === at ? 'now' : null }));
    }
    const now = back ? 'your answer is sent' : (STATUS[r.status] || STATUS.sent)[0].toLowerCase();
    return h('div', { class: 'wk-steps' + (back ? ' is-back' : ''), role: 'img', 'aria-label': STEP_WORDS.join(', ') + ': now ' + now }, kids);
  }
  /**
   * One request: what was asked, where it stands, the agent's thread, and what the owner can do now (10.4). `o.box`:
   * the box of cards it is drawn in (its answer field is kept there through redraws).
   */
  function card(r, o) {
    const st = STATUS[r.status] || STATUS.sent;
    const n = r.n;
    // a card kept through a redraw (its answer field being typed in) hovers as its request is now
    const current = () => allRequests().find((x) => x.n === n) || r;
    const words = wordsOf(r);
    const points = !r.words && !(r.items.length === 1 && !r.items[0].mark) ? r.items.filter((it) => it.text || it.mark) : [];
    const ink = ctx.shell() ? ctx.shell().ink : null;
    // the strip of a fix draws once, where its card is first seen (Requests opened later, the end matter): never again
    const drawing = S.drawStrip.has(n);
    if (drawing) S.drawStrip.delete(n);
    const q = r.status === 'question' ? questionOf(r) : '';
    const shownThread = r.thread.filter((m, i) => !(q && !m.answer && i === r.thread.length - 1 && m.say === q));
    const where = r.page
      ? h('a', { class: 'wk-req-where', href: ctx.pageHref(r.page, null), on: { click: (ev) => { ev.preventDefault(); showOnPage(r); } } }, whereOf(r))
      : h('span', { class: 'wk-req-where', text: whereOf(r) });
    return h('article', {
      class: 'ncard wk-req s-' + r.status + (S.fixedNow.has(n) ? ' wk-landed' : '') + (drawing ? ' is-drawing' : ''),
      'data-n': String(n), 'data-fk': 'card-' + n, tabindex: '-1', 'aria-label': 'Request ' + n + ', ' + st[0],
      on: { mouseenter: () => hoverReq(current(), true), mouseleave: () => hoverReq(current(), false), animationend: (ev) => { if (/** @type {AnimationEvent} */ (ev).animationName === 'closing-pop') /** @type {HTMLElement} */ (ev.currentTarget).classList.remove('is-drawing'); } },
    },
    h('div', { class: 'ncard-top' }, h('span', { class: 'num', text: String(n) }), where, h('span', { class: 'st s-' + r.status + (S.bump.has(n) ? ' bump' : '') }, ic(st[1], 12), st[0])),
    steps(r),
    h('p', { class: 'wk-req-line' }, lineOf(r), r.status === 'wontfix' && questionOf(r) ? [' ', h('span', { class: 'wk-why' }, vis(questionOf(r)))] : null),
    r.quote ? h('blockquote', { class: 'wk-req-q' }, vis(r.quote)) : null,
    words ? [h('p', { class: 'ntext wk-req-w' + (S.more.has(n) ? ' is-open' : '') }, vis(words, true)),
      words.length > 160 || /\n/.test(words) ? h('button', { class: 'linkbtn wk-more', type: 'button', 'data-fk': 'more-' + n, 'aria-expanded': String(S.more.has(n)), text: S.more.has(n) ? 'less' : 'more', on: { click: () => { if (S.more.has(n)) S.more.delete(n); else S.more.add(n); redrawCards(); } } }) : null] : null,
    r.picture ? reqPicture(r) : null,
    points.length ? h('ol', { class: 'npts' }, points.map((it, i) => h('li', { class: 'npt' },
      h('span', { class: 'mbadge sm' + (it.mark ? '' : ' none'), style: it.mark && ink ? 'background:' + (it.mark && /** @type {{ kind?: string }} */ (it.mark).kind === 'keep' ? ink.keep : ink.change) : null, text: String(i + 1) }),
      h('div', { class: 'npt-body' }, h('p', { class: 'ntext' + (it.text ? '' : ' faint') }, it.text ? vis(it.text, true) : 'Change this'))))) : null,
    shownThread.length ? h('div', { class: 'thread' }, shownThread.map((m) => (m.answer
      ? h('div', { class: 'reply is-you' }, h('div', { class: 'reply-body' }, h('div', { class: 'reply-head' }, h('b', { text: 'You' }), h('span', { class: 'grow' }), h('span', { class: 'reply-time', text: ctx.ago(m.at) })), h('div', null, vis(m.say, true))))
      : h('div', { class: 'reply' }, ic(m.status && STATUS[m.status] ? STATUS[m.status][1] : 'chat', 14), h('div', { class: 'reply-body' },
        h('div', { class: 'reply-head' }, h('b', { text: 'Your agent' }), h('span', { text: '· ' + ctx.ago(m.at) }), h('span', { class: 'grow' }), m.status && STATUS[m.status] ? h('span', { class: 'st s-' + m.status, text: STATUS[m.status][0] }) : null),
        m.say ? h('div', null, vis(m.say, true)) : null))))) : null,
    nudges(r) ? h('div', { class: 'callout wk-nudge' }, ic('clock', 16), h('p', null, 'Your agent picks up requests between steps. If it isn\'t running, open it and say "', h('b', { text: 'check my wiki requests' }), '".')) : null,
    r.status === 'question' ? answerBox(r, Boolean(o && o.primary), Boolean(o && o.panel), o ? o.box || null : null) : null,
    S.confirm === n ? confirmBox(r) : actions(r),
    S.errs.get(n) ? h('div', { class: 'callout c-rej', role: 'alert' }, ic('alert', 16), h('p', null, vis(S.errs.get(n)))) : null);
  }
  /**
   * A card's picture (a button: Look closer at it), fitted smoothly, or (pixel art, or a small picture drawn large) crisp
   * at a whole-number scale. A picture seen before is drawn at once as it was fitted: a redraw never makes it jump.
   */
  function reqPicture(r) {
    const n = r.n;
    const m = r.subject && r.subject.file ? mediaByLabel(r.subject.file) : null;
    const img = h('img', { class: 'nthumb', src: r.picture, alt: 'The picture you sent', loading: 'lazy', decoding: 'async' });
    const btn = h('button', { class: 'nthumb-btn wk-req-pic', type: 'button', 'aria-label': 'Look closer at the picture of request ' + n, 'data-fk': 'pic-' + n, on: { click: () => lookAtPicture(r, btn) } }, img);
    const was = S.pics.get(r.picture);
    if (was) showFit(btn, img, was);
    // pixel art or painted when its file is on the page on show; unknown (another page's) else
    img.addEventListener('load', () => fitPicture(btn, img, r.picture, m ? Boolean(m.pixel) : null));
    return btn;
  }
  /**
   * A card's picture that its box would blow up is never drawn blurrier than the file: pixel art crisp at the largest
   * whole-number scale its box takes; painted art smoothly, at most twice its size (larger, it would only blur); a
   * picture whose kind is not known here, at most PX_CARD a side and more than doubled, crisp. Others keep the box's
   * smooth fit.
   */
  function fitPicture(btn, img, url, pixel) {
    const w = img.naturalWidth;
    const hh = img.naturalHeight;
    if (!w || !hh) return;
    const aw = btn.clientWidth || PX_CARD_W;
    const boxH = Math.min(PX_CARD_H, aw * 9 / 16);
    const smooth = Math.min(aw / w, boxH / hh);
    const k = Math.floor(Math.min(aw / w, PX_CARD_H / hh));
    const crisp = k >= 1 && (pixel === true ? smooth > 1 : pixel === null && Math.max(w, hh) <= PX_CARD && smooth > 2);
    const fit = crisp ? { width: w * k, px: true } : pixel === false && smooth > 2 ? { width: w * 2, px: false } : { width: 0, px: false };
    S.pics.set(url, fit);
    showFit(btn, img, fit);
  }
  /** Draw a card's picture as fitted: at its width (its height follows; crisp for pixel art), else the box's smooth fit. */
  function showFit(btn, img, fit) {
    btn.classList.toggle('is-fit', fit.width > 0);
    img.classList.toggle('is-fit', fit.width > 0);
    img.classList.toggle('px', fit.px);
    img.style.width = fit.width ? fit.width + 'px' : '';
  }
  /**
   * The answer box; in Requests (`panel`) Ctrl+Enter in it sends, so its Send names that key. Its field is one per
   * request in each box of cards (`box`: Requests' body, a list), kept through the box's redraws: a field in the page
   * already is drawn as a stand-in, and fillKeeping puts the field itself there (or leaves it where it is while the
   * owner types in it).
   */
  function answerBox(r, primary, panel, box) {
    const n = r.n;
    let mine = box ? S.fields.get(box) : null;
    if (box && !mine) {
      mine = new Map();
      S.fields.set(box, mine);
    }
    let ta = mine ? mine.get(n) : null;
    if (!ta) {
      const el = h('textarea', { class: 'ta', 'data-fk': 'ans-' + n, maxlength: MAX_ANSWER, rows: 2, placeholder: 'Write your answer' });
      // its count and its Send are drawn anew with its card: the input goes to the ones drawn last
      el.addEventListener('input', () => {
        if (!el.value.startsWith(inserted.get(el) || '')) inserted.delete(el);
        const f = S.syncs.get(el);
        if (f) f();
      });
      if (mine) mine.set(n, el);
      ta = el;
    }
    // the words typed for this question are the field's (one left from an earlier question, answered since, starts empty)
    const want = S.answers.get(n) || '';
    if (ta.value !== want) {
      inserted.delete(ta);
      ta.value = want;
    }
    const own = 'wk-ans-' + n;
    ta.id = primary ? own : ta.id && ta.id !== own ? ta.id : own + '-' + Math.random().toString(36).slice(2, 7);
    const field = ta;
    const count = h('span', { class: 'wk-count' });
    const send = h('button', { class: 'btn btn-sm' + (primary ? ' btn-primary' : ''), type: 'button', 'data-fk': 'ans-send-' + n, 'aria-keyshortcuts': panel ? SEND_KEYS : null, on: { click: () => { if (!held(send)) sendAnswer(r, cardsBox(send)); } } }, S.busy.has(n) ? 'Sending…' : ['Send answer', primary ? h('span', { class: 'kbd', 'aria-hidden': 'true', text: MOD + ' ↵' }) : null]);
    const sync = () => {
      const v = field.value;
      S.answers.set(n, v);
      count.textContent = v.length >= ANSWER_COUNT_FROM ? fmt(v.length) + ' / ' + fmt(MAX_ANSWER) : '';
      send.disabled = !v.trim() && !S.busy.has(n);
      send.classList.toggle('is-busy', S.busy.has(n));
      lockBtn(send);
    };
    S.syncs.set(field, sync);
    sync();
    const slot = field.isConnected ? h('span', { class: 'wk-ta-slot' }) : field;
    if (slot !== field) S.slots.set(slot, field);
    const q = questionOf(r);
    const binary = /^(?:should|could|would|do|does|did|can|will|is|are|may|has|have)\b/i.test(q.trim()) && !/\bor\b|\//i.test(q);
    return h('div', { class: 'ask wk-answer' },
      h('p', { class: 'eyebrow', text: 'Your agent asks' }),
      q ? h('blockquote', { class: 'wk-askq' }, vis(q, true)) : null,
      h('div', { class: 'wk-quick', role: 'group', 'aria-label': 'Quick answers' }, QUICK.map((w, i) => (binary || i === 2) && h('button', { class: 'chip', type: 'button', 'data-fk': 'quick-' + n + '-' + i, text: w, on: { click: () => quickAnswer(field, w, sync) } }))),
      h('label', { class: 'field-label', for: field.id, text: 'Your answer' }), slot,
      h('div', { class: 'wk-answer-foot' }, count, h('span', { class: 'grow' }), send));
  }
  /**
   * Fill a box of cards as `fill` does, keeping the focus and the caret (K.keepFocus), and the answer field the owner
   * is in itself: that field, its card and the boxes holding it stay in the page (their attributes and their other
   * children are the new draw's), so a poll, the clock or Home's state never takes the field out from under the owner,
   * and what they type (its caret, its undo, a composition in progress) goes on. The other fields go to their places.
   * Where the new draw has no place for the field (its card left its group), the box is filled anew.
   */
  function fillKeeping(box, kids) {
    const fresh = h('div', null, kids);
    const a = document.activeElement;
    let keep = null;
    for (const slot of fresh.querySelectorAll('.wk-ta-slot')) {
      const ta = S.slots.get(slot);
      S.slots.delete(slot);
      if (ta && ta === a && box.contains(ta)) keep = { slot, ta };
      else if (ta) slot.replaceWith(ta);
      else slot.remove();
    }
    if (keep && graft(box, fresh, keep.ta, keep.slot)) return;
    if (keep) keep.slot.replaceWith(keep.ta);
    K.keepFocus(box, () => fill(box, [...fresh.childNodes]));
  }
  /**
   * Put the new draw `fresh` in `box` around the live field `ta`, whose stand-in in it is `slot`: level by level from
   * the box down, the live element on the way to the field stays, its siblings are replaced by the new draw's and its
   * attributes become the new ones. False (nothing changed) when the two ways down differ.
   */
  function graft(box, fresh, ta, slot) {
    const live = [];
    for (let x = ta; x && x !== box; x = x.parentElement) live.unshift(x);
    const made = [];
    for (let x = slot; x && x !== fresh; x = x.parentElement) made.unshift(x);
    if (!live.length || live.length !== made.length || live[0].parentElement !== box || made[0].parentElement !== fresh) return false;
    for (let i = 0; i < live.length - 1; i++) {
      if (live[i].tagName !== made[i].tagName || live[i].getAttribute('data-fk') !== made[i].getAttribute('data-fk')) return false;
    }
    let up = box;
    let upMade = fresh;
    for (let i = 0; i < live.length; i++) {
      const el = live[i];
      const twin = made[i];
      const kids = [...upMade.childNodes];
      const at = kids.indexOf(twin);
      for (const c of [...up.childNodes]) if (c !== el) c.remove();
      el.before(...kids.slice(0, at));
      el.after(...kids.slice(at + 1));
      if (i < live.length - 1) {
        for (const name of el.getAttributeNames()) if (!twin.hasAttribute(name)) el.removeAttribute(name);
        for (const name of twin.getAttributeNames()) {
          const v = twin.getAttribute(name) || '';
          if (el.getAttribute(name) !== v) el.setAttribute(name, v);
        }
      }
      up = el;
      upMade = twin;
    }
    return true;
  }
  /**
   * A quick answer starts the answer as a sentence of its own ("Yes, go ahead. "), in place of another quick answer and
   * before any words already there, the caret at the end: what the owner types next reads on cleanly.
   */
  function quickAnswer(ta, w, sync) {
    // Only undo text inserted by this control, never a similar phrase the owner typed.
    const prior = inserted.get(ta);
    const rest = prior && ta.value.startsWith(prior) ? ta.value.slice(prior.length) : ta.value;
    const prefix = w + '. ';
    if (prefix.length + rest.length > MAX_ANSWER) {
      ctx.say('Shorten your answer to add this phrase.');
      ta.focus();
      return;
    }
    ta.value = prefix + rest;
    inserted.set(ta, prefix);
    sync();
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }
  function confirmBox(r) {
    const keep = h('button', { class: 'btn btn-sm', type: 'button', 'data-fk': 'keep-' + r.n, text: 'Keep it', on: { click: (ev) => { const box = cardsBox(/** @type {HTMLElement} */ (ev.currentTarget)); S.confirm = 0; redrawCards(); focusIn('takeback-' + r.n, box); } } });
    const take = lockBtn(h('button', { class: 'btn btn-sm btn-danger', type: 'button', 'data-fk': 'take-' + r.n, on: { click: (ev) => { const el = /** @type {HTMLElement} */ (ev.currentTarget); if (!held(el)) takeBack(r, cardsBox(el)); } } }, S.busy.has(r.n) ? 'Taking it back…' : [ic('undo', 14), 'Take it back']));
    return h('div', { class: 'wk-confirm', role: 'group', 'aria-label': 'Take this back?' }, h('p', { text: "Take this back? Your agent hasn't seen it yet." }), h('div', { class: 'wk-confirm-act' }, take, keep));
  }
  /** The card's actions by state, exactly (10.4). */
  function actions(r) {
    const n = r.n;
    const b = (label, icon, run, fk, opts) => {
      const x = h('button', { class: 'btn btn-sm' + (opts && opts.quiet ? ' btn-quiet' : ''), type: 'button', 'data-fk': fk + '-' + n, on: { click: (ev) => { if (!held(/** @type {HTMLElement} */ (ev.currentTarget))) run(/** @type {HTMLElement} */ (ev.currentTarget)); } } }, icon ? ic(icon, 14) : null, label);
      return opts && opts.sends ? lockBtn(x) : x;
    };
    const show = r.page ? b('Show on page', 'right', () => showOnPage(r), 'show', { quiet: true }) : null;
    let list = [];
    if (r.status === 'sent' && canTakeBack(r)) {
      list = [b('Take it back', 'undo', (el) => { const box = cardsBox(el); S.confirm = n; redrawCards(); focusIn('keep-' + n, box, '.wk-confirm'); }, 'takeback', { sends: true }), b('Change my words', 'pen', (el) => changeWords(r, el), 'change', { sends: true }), show];
    } else if (r.status === 'sent' || r.status === 'seen' || r.status === 'working') list = [show];
    else if (r.status === 'fixed') {
      const m = r.picture && r.subject ? mediaByLabel(r.subject.file) : null;
      list = [r.page ? b('See the change', 'eye', () => showOnPage(r, true), 'see') : null, m ? b('See it side by side', 'split', (el) => sideBySide(r, m, el), 'side') : null, b('Ask again', 'pen', () => askAgain(r), 'again', { quiet: true })];
    } else if (r.status === 'wontfix' || r.status === 'withdrawn') list = [b('Ask again', 'pen', () => askAgain(r), 'again', { quiet: true })];
    list = list.filter(Boolean);
    return list.length ? h('div', { class: 'wk-req-act' }, list) : null;
  }
  /** The stable box a card is drawn in (Requests' body, a list, the end matter): its cards are drawn anew inside it. */
  const cardsBox = (el) => (el ? el.closest('.wk-reqs-body, .wk-reqlist, .wk-askend') : null);
  /**
   * Focus the control `fk` of a card drawn anew in `box` (Requests' when none), after scrolling `whole` around it (the
   * confirm row), else the control, fully into its scroller: a focused control is never cut off at a panel's edge.
   */
  function focusIn(fk, box, whole) {
    const R = S.reqs;
    const root = box && box.isConnected ? box : R ? R.body : null;
    const el = root ? root.querySelector('[data-fk="' + fk + '"]') : null;
    if (!(el instanceof HTMLElement)) return;
    const show = (whole && el.closest(whole)) || el;
    show.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    el.focus({ preventScroll: true });
  }
  /** Take a request back (only while the agent has not seen it): its card moves to Done, opened, and keeps the focus. */
  async function takeBack(r, box) {
    const n = r.n;
    if (S.busy.has(n) || blocked()) return;
    S.busy.add(n);
    S.errs.delete(n);
    redrawCards();
    const res = await withdraw(n, () => { S.errs.set(n, BUSY_RETRY); redrawCards(); });
    S.busy.delete(n);
    S.confirm = 0;
    if (res.ok) {
      S.errs.delete(n);
      S.doneOpen = true;
      // Home read a hand-over's delivery after it saved the take-back: the agent got it first, and is told to leave it
      ctx.say(res.json.request && res.json.request.late ? 'Taken back. Your agent had already picked it up: it is told to leave it.' : 'Taken back.');
      ctx.pollNow();
    } else {
      const f = failure(res);
      S.errs.set(n, f.text);
      ctx.say(f.text);
    }
    redrawAll();
    if (!res.ok) focusIn('takeback-' + n, box);
    else if (box && !(S.reqs && box === S.reqs.body)) focusIn('card-' + n, box);
    else if (S.reqs) focusCard(n, false);
  }
  /**
   * Change my words: the composer opens on the request's whole subject (its page, part, quote, file and picture, its
   * kind and words); a request with marks opens in the note kit with its points. The request is taken back only when
   * the new words are sent: Cancel leaves it as it was. Its subject's page and its picture are fetched first: once the
   * owner moved on meanwhile (stillAsked), it opens nothing.
   */
  async function changeWords(r, opener) {
    const t = askTurn();
    const sub = await subjectFor(r);
    if (!stillAsked(t, '')) return;
    const marked = r.items.some((it) => it.mark);
    // a marked request whose file's page Home did not give: the note kit cannot open on the file, and the composer
    // would drop the marks; nothing opens, and the owner is told (Try again asks again)
    if (marked && sub.unread) {
      ctx.toast.show({ text: "Couldn't load " + pageTitle(r.page) + ' from Home', sub: 'Request ' + r.n + ' is as it was. Try again in a moment.', icon: 'alert', timeout: 10000, actions: [{ label: 'Try again', run: () => changeWords(r, opener) }] });
      return;
    }
    const base = { ...sub, kind: KINDS.some((k) => k[0] === r.kind) ? r.kind : 'change', replaces: r.n, identity: r.identity, at: r.subject?.at, opener };
    if (marked && sub.file && sub.file.id >= 0 && sub.file.kind === 'image') {
      markUp({ ...base, file: sub.file, items: pointsOf(r) }, null);
      return;
    }
    const picture = r.picture && sub.file ? await pictureFrom(r.picture) : null;
    if (!stillAsked(t, '')) return;
    const words = marked ? r.items.filter((it) => it.text).map((it, i) => (i + 1) + '. ' + it.text).join('\n') : wordsOf(r) || r.words;
    // its picture did not come from Home: the composer says the new words would go without it
    open({ ...base, words, picture, ...(r.picture && sub.file && !picture ? { lost: r.n } : {}) });
  }
  function askAgain(r) {
    open({ ...subjectOf(r), kind: 'change', words: 'About request ' + r.n + ': ', picture: r.subject && r.subject.file ? undefined : null });
  }
  /** A request's subject, for the composer: its page, part and quote, and its file when the open page shows it. */
  function subjectOf(r) {
    const file = r.subject && r.subject.file ? mediaByLabel(r.subject.file) : null;
    return { page: r.page, section: r.section || '', quote: r.quote || '', file, from: file ? 'figure' : r.quote ? 'selection' : r.section ? 'section' : r.page ? 'page' : 'wiki' };
  }
  /**
   * A request's whole subject wherever the owner is: its file from its own page's media (loaded when another page
   * shows), else a reference by its label alone (it still names the file and carries the request's picture).
   * `unread`: the index lists that page and Home did not give it (no answer, its trouble), not a page gone since.
   */
  async function subjectFor(r) {
    const sub = subjectOf(r);
    const label = r.subject && r.subject.file;
    if (!label || sub.file) return sub;
    const other = r.page ? await ctx.loadPage(r.page) : null;
    const found = other ? other.media.find((m) => m.label === label) || null : null;
    const kind = r.subject && r.subject.kind;
    const file = found || { id: -1, url: '', kind: kind === 'audio' || kind === 'video' || kind === 'model' || kind === 'font' ? kind : 'image', name: baseName(label), label, bytes: 0 };
    return { ...sub, file, from: 'figure', unread: Boolean(r.page && !other && pageEntry(r.page)) };
  }
  /** A marked request's points as the note kit takes them back: its words and marks (a pin's place from its box). */
  function pointsOf(r) {
    return r.items.map((it) => {
      const m = it.mark && typeof it.mark === 'object' ? it.mark : {};
      const box = Array.isArray(m.box) && m.box.length === 4 && m.box.every((v) => typeof v === 'number') ? m.box : null;
      const mark = box && typeof m.shape === 'string' && typeof m.kind === 'string'
        ? { kind: m.kind, shape: m.shape, box, ...(Array.isArray(m.points) ? { points: m.points } : {}), ...(m.shape === 'pin' ? { at: [box[0], box[1]] } : {}) }
        : null;
      return { tags: Array.isArray(it.tags) ? it.tags : [r.kind], text: it.text, mark };
    });
  }
  /** Send the answer typed for request `n`'s question; its card, drawn anew in `box` (where it was sent from), keeps the focus. */
  async function sendAnswer(r, box) {
    const n = r.n;
    const words = (S.answers.get(n) || '').trim();
    if (!words || S.busy.has(n) || blocked()) return;
    S.busy.add(n);
    S.errs.delete(n);
    redrawCards();
    const res = await postOnce({ action: 'wiki-edit-answer', n: String(n), words }, () => { S.errs.set(n, BUSY_RETRY); redrawCards(); });
    S.busy.delete(n);
    if (res.ok) {
      S.answers.delete(n);
      S.errs.delete(n);
      const req = res.json.request || null;
      if (req) {
        S.over.set(n, req);
        S.status.set(n, req.status);
      }
      ctx.say('Answer sent.');
      ctx.pollNow();
    } else {
      const f = failure(res);
      S.errs.set(n, f.text);
      ctx.say(f.text);
    }
    redrawAll();
    if (!res.ok) return;
    // its card takes the focus where it is drawn anew: in a list (Look closer's requests on its file), or in Requests
    if (box && !(S.reqs && box === S.reqs.body)) focusIn('card-' + n, box);
    else if (S.reqs) focusCard(n, false);
  }
  function lookAtPicture(r, opener) {
    const name = r.subject && r.subject.file ? baseName(r.subject.file) : 'Request ' + r.n;
    const opened = ctx.media ? ctx.media.lookCloser({ url: r.picture, name }, opener) : false;
    if (!opened) window.open(r.picture, '_blank', 'noopener');
  }
  /** A fixed picture side by side: what the owner marked against the file as it is now (11.5). */
  function sideBySide(r, m, opener) {
    if (!ctx.media) return;
    if (S.reqs && S.reqs.modal) closeRequests('swap');
    ctx.media.lookCloser({ compare: { before: r.picture, media: m.id, labels: ['Before, with your marks', 'Now'] } }, opener);
  }
  /** Go to a request's page (when it is another) and show what it is about; `see`: what its fix changed there. */
  function showOnPage(r, see) {
    if (!r.page) return;
    if (S.reqs && S.reqs.modal) closeRequests('swap');
    closeLook();
    const page = ctx.page();
    if (page && page.path === r.page) {
      reveal(r, Boolean(see));
      return;
    }
    S.reveal = r.n;
    S.see = Boolean(see);
    ctx.go(ctx.pageHref(r.page, null).slice(1));
  }
  /**
   * Show a request on its page: what it is about scrolled to a third of the window, its quote marked for a moment, its
   * pin pulsed and focused. A file the Files hero holds shows large there first, as a pick of its tile does (a gallery
   * holding it past its first twelve draws them all), and its pin goes with it. For See the change, the first block of
   * its part the shell marks as changed (since the last read, or while reading), else the block it is about, is what
   * the focus goes to and what is marked. The focus moves unless it is in the open right panel (the owner is going
   * through Requests).
   */
  function reveal(r, see, again) {
    const file = r.subject && r.subject.file;
    if (file && !again && ctx.media) {
      const was = ctx.media.frameOf(file);
      // its pin was drawn where the file showed before (a tile, its part when it showed nowhere): drawn again on it
      if (ctx.media.showFile(file) !== was) drawPins();
    }
    const a = anchorOf(r);
    if (!a) return;
    // the page may be drawn again a moment later (its newer version, the marks of what changed): See the change looks
    // again then, the place kept (the shell holds it)
    S.seeing = see && !again ? { n: r.n, until: Date.now() + 2500 } : S.seeing;
    const box = a.range ? a.range.getBoundingClientRect() : (a.frame || a.el).getBoundingClientRect();
    if (!again) window.scrollTo(0, Math.max(0, window.scrollY + box.top - window.innerHeight / 3));
    const art = articleEl();
    // its pin; folded into its place's "+N" (more requests there than pins fit), that "+N" stands for it
    const pinEl = (art ? art.querySelector('.wk-pin[data-n="' + r.n + '"]') : null) || foldedPin(r.n);
    const target = see ? changedOf(a) : null;
    const marks = target ? [rangeOf(target)] : a.range ? quoteRanges(r.quote, r.section) : [];
    // marked for a moment under its own name: hovering a card or a pin (wk-pin) does not take the mark away
    if (marks.length) {
      setHl('wk-see', marks);
      clearTimeout(S.seeTimer);
      S.seeTimer = setTimeout(() => setHl('wk-see', null), 2400);
    }
    if (pinEl && !again) {
      pinEl.classList.remove('is-fresh');
      void pinEl.offsetWidth;
      pinEl.classList.add('is-fresh');
    }
    const R = S.reqs;
    if (R && !R.modal && R.dialog && R.dialog.contains(document.activeElement)) return;
    const to = target || pinEl || a.el;
    if (to !== a.el && to !== pinEl && !shows(to)) to.scrollIntoView({ block: 'center' });
    // held through the redraws the move brings (the page's newer version drawn again): found again by its id
    const b = to.getAttribute('data-b');
    holdFocus(to, b ? { fk: '', sel: '', name: '', b } : locOf(to), 0);
  }
  /** The "+N" of the pin group that holds request `n` without a pin of its own, else null. */
  function foldedPin(n) {
    const g = S.pins.find((p) => p.box.isConnected && p.reqs.some((x) => x.n === n));
    const more = g ? g.box.querySelector('.wk-pinmore') : null;
    return more instanceof HTMLElement ? more : null;
  }
  /** The contents of an element as a range (a block marked for a moment). */
  function rangeOf(el) {
    const r = document.createRange();
    r.selectNodeContents(el);
    return r;
  }
  /**
   * The block a fixed request changed, as the page shows it: the first block of its part (from its heading to the next
   * of its level; its block alone; the whole page for a page's request) that the shell marks as changed, else the block
   * it is about (a page's request: its title).
   */
  function changedOf(a) {
    const prose = proseEl();
    if (!prose) return a.el;
    let list = [];
    if (a.after) list = [...prose.children];
    else if (/^H[1-6]$/.test(a.el.tagName)) {
      const end = sectionEnd(a.el);
      for (let x = a.el; x; x = x.nextElementSibling) {
        list.push(x);
        if (x === end) break;
      }
    } else list = [a.el];
    return list.find((x) => x.matches('.wk-fresh, .wk-seenbar')) || a.el;
  }
  /** Hovering a request's pin, note or card marks its quote, and its marks on its figure. */
  function hoverReq(r, on) {
    if (!on) {
      setHl('wk-pin', null);
      if (r.subject && r.subject.file && ctx.media) ctx.media.marks(r.subject.file, null);
      return;
    }
    const page = ctx.page();
    if (!page || r.page !== page.path) return;
    setHl('wk-pin', r.quote ? quoteRanges(r.quote, r.section) : null);
    if (r.subject && r.subject.file && ctx.media) ctx.media.marks(r.subject.file, r.items);
  }

  // ------------------------------------------------------------------------------------------- pins and the margin
  /** The pins of the open page's requests (open ones, and the ones fixed during this visit), beside what they are about. */
  function drawPins() {
    const art = articleEl();
    // a pin or a draft dot that had the focus has it again once drawn anew (each carries its data-fk)
    if (art) K.keepFocus(art, drawPinsIn);
    else drawPinsIn();
    refocusNow();
  }
  /**
   * The margin at this size: where it starts and how wide it is, and how pins show there (notes at W and L, discs in
   * the pin gutter at T, chips after their block at P or where there is no room), and whether draft dots are chips.
   */
  function marginOf() {
    const art = articleEl();
    const prose = proseEl();
    const size = ctx.size();
    const read = (prose || art || document.body).getBoundingClientRect();
    const geo = GEO[size];
    const vw = document.documentElement.clientWidth;
    const mLeft = geo ? read.right + geo.gap : 0;
    const mWidth = geo ? Math.min(geo.width, vw - 12 - mLeft) : 0;
    let mode = size === 'P' ? 'chip' : size === 'T' ? 'disc' : 'note';
    if (mode !== 'chip' && mWidth < PIN + 4) mode = 'chip';
    else if (mode === 'note' && mWidth < 150) mode = 'disc';
    // no gap left of the text (P): a dot is a "Draft" chip after its block
    return { size, read, mLeft, mWidth, mode, dotChip: read.left - 24 < 4 };
  }
  /** A pin group's classes in this margin (a figure's pins sit on its frame; a whole page's are chips where words have no room). */
  function pinClass(g, M) {
    const fig = Boolean(g.a.frame);
    const m = fig ? 'disc' : g.a.after && M.mode === 'disc' ? 'chip' : M.mode;
    return 'wk-pins m-' + m + (fig ? ' is-fig' : '') + (fig && g.row ? ' is-row' : '') + (g.a.after ? ' is-page' : '') + (g.reqs.length === 1 ? ' one' : '') + (M.size === 'L' ? ' m-l' : '');
  }
  function drawPinsIn() {
    const art = articleEl();
    const page = ctx.page();
    // read before anything changes: each pin is made in its final form, so the page under it never shifts while the
    // pins are drawn anew (a chip in the flow above the window made for a moment out of it moves what is read)
    const M = art && page ? marginOf() : null;
    clearPins();
    if (!art || !page || !M) {
      setHl('wk-req', null);
      return;
    }
    const list = pageRequests(page.path).filter((r) => OPEN[r.status] || S.fixedHere.has(r.n));
    const groups = new Map();
    const quotes = [];
    for (const r of list.sort((a, b) => a.n - b.n)) {
      const a = anchorOf(r);
      if (!a) continue;
      // a quote that is a part of its block is underlined; a whole block (a block's ask) has its pin to say so
      if (a.range && OPEN[r.status] && String(a.range).replace(/\s+/g, '').length < 0.9 * (a.el.textContent || '').replace(/\s+/g, '').length) quotes.push(...quoteRanges(r.quote, r.section));
      // one group per place: a file's frame (each tile of a hero or a gallery its own), else the block
      const at = a.frame || a.el;
      if (!groups.has(at)) groups.set(at, { a, reqs: [] });
      groups.get(at).reqs.push(r);
    }
    /** The last group put after each block: the next one goes after it, so the groups keep their order in the page. */
    const last = new Map();
    for (const g of groups.values()) {
      const fit = g.a.frame ? fitOf(g.a.frame) : { cap: 3, row: false, width: 0 };
      g.row = fit.row;
      let cap = fit.cap;
      let box = pinGroup(g, M, cap);
      // right after what it is about: screen readers meet it there (a whole page's after its header)
      const el = g.a.after || g.a.el;
      (last.get(el) || el).after(box);
      // along a frame, pins wider than a number (a question's, a long number, "+N") may not all fit: one fewer until
      // they do (the group is out of the flow: measuring it moves nothing)
      if (g.a.frame && g.row) {
        const room = g.a.frame.getBoundingClientRect().width - 16;
        while (cap > 1 && box.getBoundingClientRect().width > room) {
          const fewer = pinGroup(g, M, --cap);
          box.replaceWith(fewer);
          box = fewer;
        }
      }
      last.set(el, box);
      S.pins.push({ box, a: g.a, reqs: g.reqs, cap, row: g.row, fit: fitKey(fit) });
      // a frame can change size while the column does not (a sound's length filling its column beside the waveform, a
      // tile's picture loading): place() then sees the fit changed and draws the pins again
      if (g.a.frame && S.frameRo) S.frameRo.observe(g.a.frame);
    }
    drawDots(page, M.dotChip);
    setHl('wk-req', quotes);
    // placed at once: a pin never shows a frame at its place in the text
    place();
  }
  function clearPins() {
    if (S.frameRo) S.frameRo.disconnect();
    for (const p of S.pins) p.box.remove();
    for (const d of S.dots) {
      d.dot.remove();
      if (d.el.isConnected) d.el.classList.remove('wk-dotted');
    }
    S.pins = [];
    S.dots = [];
  }
  /** A pin and the gap to the next: 48 px apart, so their 44 px touch areas never meet. */
  const PIN_STEP = 48;
  /**
   * How many pins a file's frame shows before "+N", and which way they run: as many as fit (three at most; 26 px each,
   * 48 px apart, 8 px in), down a picture's tile (a small tile of a phone's gallery takes two), or along a frame too
   * short for two down it (a sound's waveform on its pad or its playlist row, across its middle). They never leave the
   * frame: never over a caption, a pad's edge or the next pad's name. Elsewhere a place shows three.
   */
  function fitOf(frame) {
    const r = frame.getBoundingClientRect();
    const down = Math.floor((r.height + 10) / PIN_STEP);
    const along = 1 + Math.floor((r.width - 16 - PIN) / PIN_STEP);
    const row = down < 2 && along > down;
    return { cap: Math.max(1, Math.min(3, row ? along : down)), row, width: r.width };
  }
  /** A wider "+N" can start or stop fitting while the same number of discs still fits. */
  const fitKey = (f) => f.row ? 'along-' + f.width : 'down-' + f.cap;
  function pinGroup(g, M, cap) {
    const reqs = g.reqs;
    const shown = reqs.length > cap ? reqs.slice(0, cap - 1) : reqs;
    const more = reqs.length - shown.length;
    const page = Boolean(g.a.after);
    const key = placeKey(g.a) || '';
    return h('div', { class: pinClass(g, M), 'data-for': key },
      h('div', { class: 'wk-pinrow' }, shown.map((r) => pinBtn(r, page)), more ? h('button', { class: 'wk-pin wk-pinmore', type: 'button', 'data-fk': 'pinmore-' + (key || 'page'), 'aria-label': more + ' more requests about ' + (g.a.frame ? nameOf(reqs[0]) : 'this part'), text: '+' + more, on: { click: () => openRequests({ block: key, scope: 'page' }) } }) : null),
      g.a.frame ? null : shown.map(marginNote));
  }
  /**
   * A request's pin: its number (a question's "4 ?"), its status word where it is a chip, and on a whole page's chip (T
   * and P, after the page's header) "Your request" and its first words on a line, as the margin note says them at W.
   */
  function pinBtn(r, page) {
    const st = STATUS[r.status] || STATUS.sent;
    const checking = (S.checkUntil.get(r.n) || 0) > Date.now();
    const said = r.status === 'question' && questionOf(r) ? 'Your agent asks: ' + squash(questionOf(r)) : squash(wordsOf(r) || (r.items[0] && r.items[0].text) || '');
    return h('button', {
      class: 'wk-pin s-' + r.status + (S.fresh === r.n ? ' is-fresh' : '') + (S.bump.has(r.n) ? ' bump' : ''), type: 'button', 'data-n': String(r.n), 'data-fk': 'pin-' + r.n,
      'aria-label': (page ? 'Your request ' : 'Request ') + r.n + ', ' + st[0] + ', about ' + nameOf(r),
      on: { click: () => openRequests({ n: r.n, answer: r.status === 'question' }), mouseenter: () => hoverReq(r, true), mouseleave: () => hoverReq(r, false), focus: () => hoverReq(r, true), blur: () => hoverReq(r, false) },
    },
    page ? h('span', { class: 'wk-pin-y', text: 'Your request' }) : null,
    r.status === 'question' ? [ic('chat', 13), h('span', { class: 'wk-pin-n' }, String(r.n), h('span', { class: 'wk-pin-qm', text: ' ?' }))] : checking ? ic('check', 14, 'wk-pin-ok') : h('span', { class: 'wk-pin-n', text: String(r.n) }),
    h('span', { class: 'wk-pin-w', text: st[0] }),
    page && said ? h('span', { class: 'wk-pin-t', text: said }) : null);
  }
  function marginNote(r) {
    const st = STATUS[r.status] || STATUS.sent;
    const words = wordsOf(r) || (r.items[0] && r.items[0].text) || '';
    return h('div', {
      class: 'wk-mnote s-' + r.status, 'data-n': String(r.n),
      on: { click: (ev) => { const t = /** @type {HTMLElement} */ (ev.target); if (!(t.closest && t.closest('button'))) openRequests({ n: r.n }); }, mouseenter: () => hoverReq(r, true), mouseleave: () => hoverReq(r, false) },
    },
    h('span', { class: 'st s-' + r.status + (S.bump.has(r.n) ? ' bump' : '') }, ic(st[1], 12), st[0]),
    words ? h('p', { class: 'wk-mnote-w' }, vis(squash(words))) : null,
    r.status === 'question' && questionOf(r) ? h('p', { class: 'wk-mnote-q' }, 'Your agent asks: ', vis(squash(questionOf(r)))) : null,
    r.status === 'question' ? h('button', { class: 'linkbtn wk-mnote-a', type: 'button', 'data-fk': 'mnote-a-' + r.n, text: 'Answer', on: { click: () => openRequests({ n: r.n, answer: true }) } }) : null);
  }
  /**
   * A hollow dot in the left gap beside each part or block holding an unsent draft (its word "Draft" shows on hover and
   * focus; at P, where there is no gap, it is a "Draft" chip after the block): it opens the draft again.
   */
  function drawDots(page, chip) {
    for (const [key, d] of S.drafts) {
      if (d.page !== page.path || (S.compose && S.compose.key === key) || (S.note && S.note.key === key)) continue;
      // beside its block, its figure, the text it quotes (a gap's marker) or the missing file it names, else its part's
      // heading or the title
      const said = !d.block && !d.file && d.quote ? findQuote(d.quote, d.section) : null;
      const miss = !d.block && !d.file && d.quote && !said ? missingEl(d.quote) : null;
      const quoted = said ? ctx.blockOf(said.startContainer) : miss ? ctx.blockOf(miss) : null;
      const el = d.block ? ctx.blockEl(d.block) : (d.file ? fileBlock(d.file, page) : quoted) || (d.section ? headingFor(d.section) : titleEl());
      if (!el) continue;
      const about = (d.file ? ctx.pretty(baseName(d.file)) : '') || d.section || page.title;
      // a change of a request's words kept beside the subject's own draft: named by its request, so the two tell apart
      const name = d.edits && takable(d.edits) ? 'Your unsent change to request ' + d.edits : 'Your unsent request about ' + about;
      const dot = h('button', { class: 'wk-draftdot' + (chip ? ' is-chip' : ''), type: 'button', 'data-key': key, 'data-fk': 'dot-' + key, 'aria-label': name, title: name }, h('span', { class: 'wk-draftdot-t', 'aria-hidden': 'true', text: 'Draft' }));
      dot.addEventListener('click', () => reopenDraft(key, dot));
      (el === titleEl() ? headOf(el) : el).after(dot);
      // a part's heading keeps the left gap for its dot: its Copy link goes beside its ✎ (as on narrower windows)
      if (el.querySelector(':scope > .wk-hx-hash')) el.classList.add('wk-dotted');
      S.dots.push({ dot, el });
    }
  }
  /**
   * Where a file's draft dot goes: after the block showing the file, or after the Files hero when the file is one of
   * its items (inside the hero, its box would clip the dot; an item not in the lead has no frame of its own); else null.
   */
  function fileBlock(label, page) {
    const f = ctx.media ? ctx.media.frameOf(label) : null;
    if (f) return ctx.blockOf(f) || f.closest('.wk-hero') || f;
    const m = mediaByLabel(label);
    const art = articleEl();
    return m && art && page.assets.includes(m.id) ? art.querySelector('.wk-hero') : null;
  }
  /** A draft dot: its draft again, with its own key; one with marks opens in the note kit on them, the rest in the composer. */
  function reopenDraft(key, opener) {
    const d = S.drafts.get(key);
    if (!d) return;
    const file = d.file ? mediaByLabel(d.file) : null;
    const items = file ? markedPoints(d.items) : null;
    if (file && items) {
      markUp({ page: d.page, section: d.section, quote: d.quote, kind: d.kind, file, items, replaces: d.replaces, edits: d.edits, identity: d.identity, at: d.anchor, from: d.from, opener, key }, null);
      return;
    }
    open({ page: d.page, section: d.section, block: d.block, what: d.what, from: d.from, quote: d.quote, long: d.long, kind: d.kind, file, picture: file && d.attach ? undefined : null, opener, key });
  }
  /**
   * Make room under the right panel (W and L): while it is open, wide figures, tables and the hero keep to the reading
   * column, so nothing of the article runs under it (least of all the picture asked about). The column itself never
   * moves; what the owner was looking at (the subject, else the block at the top) keeps its place on screen, and a
   * subject that left the screen comes back into it.
   */
  function syncRoom() {
    const hosts = ctx.hosts();
    const size = ctx.size();
    const want = Boolean(hosts && (size === 'W' || size === 'L') && ((S.compose && !S.compose.hidden && !S.compose.modal) || (S.reqs && !S.reqs.modal)));
    if (!hosts || want === S.room) return;
    S.room = want;
    const C = want && S.compose && !S.compose.hidden && ctx.page() && S.compose.page === ctx.page().path ? S.compose : null;
    const span = C ? subjectSpan(C) : null;
    // what is held in place: the subject, else the block being read (at the reading line, never a wide block whose
    // height changes with the room: a hero showing its last lines above the text would move the text)
    const keep = span ? span[0] : readingBlock();
    const was = keep ? laidTop(keep) : 0;
    hosts.root.classList.toggle('wk-roomy', want);
    if (!keep || !keep.isConnected) return;
    // to the nearest whole pixel: the browser's own scroll anchoring may already have moved the page by the change, a
    // pixel off (it snaps), and a page opened on and closed again comes back where it was, not a pixel away
    const hold = () => {
      const moved = keep.isConnected ? laidTop(keep) - was : 0;
      if (Math.abs(moved) > 0.5) window.scrollBy(0, moved);
      return window.scrollY;
    };
    let y = hold();
    if (!span) {
      // the media module lays the narrower (or wider) figures out once its observers answer, a frame or two later: the
      // text read stays where it was until they settle, unless the owner scrolls meanwhile
      const gen = ++S.roomGen;
      let frames = 0;
      const again = () => {
        if (gen !== S.roomGen || !ctx.isOpen() || Math.abs(window.scrollY - y) >= 1) return;
        y = hold();
        if (++frames < 8) requestAnimationFrame(again);
      };
      requestAnimationFrame(again);
    }
    // a figure or a block asked about shows whole (a part keeps its heading where it was), once the media module has
    // laid the narrower figure out (its observers answer after this frame's layout)
    if (span && C && (C.file || C.block)) {
      // a figure with its caption (the frame is what pins and marks follow)
      const whole = C.file ? span[0].closest('figure, .wk-hero') || span[0] : null;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (S.compose !== C || C.hidden || !S.room) return;
        if (whole && whole.isConnected) showWhole(whole, whole);
        else if (span[0].isConnected && span[1].isConnected) showWhole(span[0], span[1]);
      }));
    }
  }
  /** The article's blocks in order: its header, hero and end matter, and the prose's blocks (not pins, dots or sidenotes). */
  function blocksIn(art) {
    return [...art.querySelectorAll(':scope > *, .wk-prose > *')].filter((x) => !x.matches('.wk-prose, .wk-pins, .wk-draftdot, aside'));
  }
  /** The first block of the article whose bottom is below the bar: what the owner is reading. */
  function topBlock() {
    const art = articleEl();
    const hosts = ctx.hosts();
    if (!art || !hosts) return null;
    const line = hosts.bar.getBoundingClientRect().bottom;
    for (const x of blocksIn(art)) {
      const r = x.getBoundingClientRect();
      if (r.height > 0 && r.bottom > line) return x;
    }
    return null;
  }
  /**
   * The block being read: the first that reaches the reading line (a third of the way down the window under the bar)
   * and keeps its height whatever the room beside it (not a wide figure, the hero, a board); else the last such block
   * in the window; else the first block under the bar.
   */
  function readingBlock() {
    const art = articleEl();
    const hosts = ctx.hosts();
    if (!art || !hosts) return null;
    const bar = hosts.bar.getBoundingClientRect().bottom;
    const line = bar + (window.innerHeight - bar) / 3;
    const WIDE = '.wk-wide, .wk-bleed, .wk-span, .wk-hero';
    let last = null;
    for (const x of blocksIn(art)) {
      const r = x.getBoundingClientRect();
      if (r.height <= 0 || r.bottom <= bar) continue;
      if (r.top >= window.innerHeight) break;
      if (x.matches(WIDE) || x.querySelector(WIDE)) continue;
      if (r.bottom > line) return x;
      last = x;
    }
    return last || topBlock();
  }
  /** Where the owner is reading: the block under the bar and its top (and the scroll, when no block is there). */
  function readingPlace() {
    const el = topBlock();
    return { el, top: el ? laidTop(el) : 0, y: window.scrollY };
  }
  /** The page back where `p` found it: its block at the same height on screen (whatever was drawn above it meanwhile). */
  function restorePlace(p) {
    if (!p) return;
    if (p.el && p.el.isConnected) {
      const moved = laidTop(p.el) - p.top;
      if (Math.abs(moved) >= 1) window.scrollBy(0, moved);
    } else if (Math.abs(window.scrollY - p.y) >= 1) window.scrollTo(0, p.y);
  }
  /**
   * An element's top in the window as laid out, without the column's arrival rise (a transform for a moment after a
   * page arrives): what a scroll moves.
   */
  function laidTop(el) {
    const hosts = ctx.hosts();
    const t = hosts ? getComputedStyle(hosts.col).transform : 'none';
    const lift = t && t !== 'none' && hosts && hosts.col.contains(el) ? new DOMMatrixReadOnly(t).m42 : 0;
    return el.getBoundingClientRect().top - lift;
  }
  /** Scroll as little as needed for `a` to `b` to show under the bar (its top first when it is taller than the window). */
  function showWhole(a, b) {
    const hosts = ctx.hosts();
    if (!hosts) return;
    const top = hosts.bar.getBoundingClientRect().bottom + 16;
    const bottom = window.innerHeight - 16;
    const r1 = a.getBoundingClientRect();
    const r2 = b.getBoundingClientRect();
    if (r1.top < top) window.scrollBy(0, r1.top - top);
    else if (r2.bottom > bottom) window.scrollBy(0, Math.min(r1.top - top, r2.bottom - bottom));
  }
  /** Where the right panel sits at W and L: over the margin, under the bar; the column never moves. */
  function layoutPanels() {
    syncRoom();
    const hosts = ctx.hosts();
    const ds = [S.compose && !S.compose.modal ? S.compose.dialog : null, S.reqs && !S.reqs.modal ? S.reqs.dialog : null].filter(Boolean);
    if (!hosts || !ds.length) return;
    const read = (proseEl() || hosts.col).getBoundingClientRect();
    const geo = GEO[ctx.size()] || GEO.L;
    const vw = document.documentElement.clientWidth;
    const right = Math.min(vw - 16, read.right + geo.gap + geo.width);
    const width = Math.max(280, Math.min(geo.panel, right - read.right - 8));
    const top = Math.max(0, hosts.bar.getBoundingClientRect().bottom) + 16;
    for (const d of ds) {
      d.style.left = Math.max(8, right - width) + 'px';
      d.style.width = width + 'px';
      d.style.top = top + 'px';
      d.style.maxHeight = Math.max(240, window.innerHeight - top - 16) + 'px';
    }
  }
  /** The subject of the open composer, marked: its quote highlighted, or a bar beside its part, block or figure. */
  function subjectSpan(C) {
    if (C.node && C.node.isConnected) return [C.node, C.node];
    if (C.file && ctx.media) {
      const f = ctx.media.frameOf(C.file.label);
      if (f) return [f, f];
    }
    if (C.block) {
      const b = ctx.blockEl(C.block);
      if (b) return [b, b];
    }
    // a missing file's path: the block that names it
    const miss = C.quote ? missingEl(C.quote) : null;
    const mb = miss ? ctx.blockOf(miss) : null;
    if (mb) return [mb, mb];
    if (C.section) {
      const hd = headingFor(C.section);
      if (hd) return [hd, sectionEnd(hd)];
    }
    return null;
  }
  function markSubject() {
    const C = S.compose;
    const page = ctx.page();
    const bar = S.els ? S.els.bar : null;
    let ranges = [];
    let span = null;
    if (C && !C.hidden && page && C.page === page.path) {
      // every block a selection crosses has its words marked (one range per text node: pins between stay clear)
      if (C.quote && C.from !== 'block' && HL) ranges = quoteRanges(C.quote, C.section);
      if (!ranges.length) span = subjectSpan(C);
    }
    setHl('wk-ask', ranges);
    if (!bar) return;
    const hosts = ctx.hosts();
    if (!span || !hosts) {
      bar.hidden = true;
      return;
    }
    const root = hosts.root.getBoundingClientRect();
    const read = (proseEl() || hosts.col).getBoundingClientRect();
    const a = /^H[1-6]$/.test(span[0].tagName) ? firstLine(span[0]) : span[0].getBoundingClientRect();
    const b = span[1].getBoundingClientRect();
    bar.hidden = false;
    bar.classList.toggle('is-wash', !HL && C.from === 'selection');
    bar.style.left = (read.left - 14 - root.left) + 'px';
    bar.style.top = (a.top - root.top) + 'px';
    bar.style.height = Math.max(12, b.bottom - a.top) + 'px';
  }
  function unmark() {
    setHl('wk-ask', null);
    if (S.els) S.els.bar.hidden = true;
  }
  /**
   * The margin pass: the right side has one owner. Pins (with their notes) first, then the shell's sidenotes (W only),
   * each at its anchor's height or just under the one before, never over a wide block; a figure's pin sits in its
   * frame's corner. At T discs only in the pin gutter, at P chips after their block. Under the open right panel the
   * margin fades and goes inert.
   */
  function place() {
    const hosts = ctx.hosts();
    if (!hosts || !ctx.isOpen()) return;
    // a file's frame is not the one its group sits on any more (the hero shows another item large, drawn anew), or it
    // holds its pins another way now (a tile grew or shrank): each request finds its file's frame again
    if (!S.rePin && ctx.media && S.pins.some((p) => p.a.frame && p.a.file && (!p.a.frame.isConnected || (ctx.media && ctx.media.frameOf(p.a.file) !== p.a.frame) || fitKey(fitOf(p.a.frame)) !== p.fit))) {
      S.rePin = true;
      try {
        drawPins();
      } finally {
        S.rePin = false;
      }
      return;
    }
    layoutPanels();
    markSubject();
    const art = articleEl();
    const prose = proseEl();
    if (!art) return;
    const M = marginOf();
    const { size, read, mLeft, mWidth, mode } = M;
    const panelOver = (size === 'W' || size === 'L') && Boolean((S.compose && !S.compose.hidden && !S.compose.modal) || (S.reqs && !S.reqs.modal));
    const groups = S.pins.filter((p) => p.box.isConnected);
    const sides = size === 'W' && prose && mode === 'note' ? [...prose.querySelectorAll('aside.wk-side')].filter((s) => getComputedStyle(s).display !== 'none') : [];
    // write: each item at its containing block's origin, so one read gives every origin
    for (const g of groups) {
      const fig = Boolean(g.a.frame);
      // a whole page's requests at T (no room for words in the pin gutter) are chips after the header, as at P
      g.box.className = pinClass(g, M);
      const m = g.box.classList.contains('m-chip') ? 'chip' : g.box.classList.contains('m-note') ? 'note' : 'disc';
      if (fig) g.box.removeAttribute('data-wk-m');
      else g.box.setAttribute('data-wk-m', '');
      g.box.inert = panelOver && !fig;
      if (m === 'chip') {
        g.box.style.left = '';
        g.box.style.top = '';
        g.box.style.width = '';
        continue;
      }
      g.box.style.left = '0px';
      g.box.style.top = '0px';
      g.box.style.width = m === 'note' ? mWidth + 'px' : '';
    }
    if (prose) {
      for (const s of prose.querySelectorAll('aside.wk-side[data-wk-m]')) {
        if (sides.includes(s)) continue;
        s.removeAttribute('data-wk-m');
        s.inert = false;
        s.style.position = s.style.left = s.style.top = s.style.width = '';
      }
    }
    for (const s of sides) {
      s.setAttribute('data-wk-m', '');
      s.inert = panelOver;
      s.style.position = 'absolute';
      s.style.left = '0px';
      s.style.top = '0px';
      s.style.width = mWidth + 'px';
    }
    const dotChip = M.dotChip;
    for (const d of S.dots) {
      d.dot.classList.toggle('is-chip', dotChip);
      d.dot.style.left = dotChip ? '' : '0px';
      d.dot.style.top = dotChip ? '' : '0px';
    }
    // read
    const items = [];
    for (const g of groups) {
      if (g.box.classList.contains('m-chip')) continue;
      const o = g.box.getBoundingClientRect();
      if (g.a.frame) {
        const f = g.a.frame.getBoundingClientRect();
        items.push({ el: g.box, o, frame: f });
        continue;
      }
      const line = g.a.range ? (g.a.range.getClientRects()[0] || g.a.range.getBoundingClientRect()) : firstLine(g.a.top || g.a.el);
      items.push({ el: g.box, o, h: o.height, top: line.top + Math.max(0, (Math.min(line.height, 48) - PIN) / 2), prio: 0 });
    }
    for (const s of sides) {
      const o = s.getBoundingClientRect();
      let anchor = s.previousElementSibling;
      while (anchor && anchor.matches('.wk-pins, .wk-draftdot, aside')) anchor = anchor.previousElementSibling;
      items.push({ el: s, o, h: o.height, top: anchor ? firstLine(anchor).top : o.top, prio: 1 });
    }
    const obstacles = [...art.querySelectorAll('.wk-wide')].map((e) => e.getBoundingClientRect()).filter((b) => b.height > 0 && b.right > mLeft + 2).sort((x, y) => x.top - y.top);
    const dots = S.dots.filter((d) => d.dot.isConnected && !dotChip).map((d) => ({ d, o: d.dot.getBoundingClientRect(), t: /^H[1-6]$/.test(d.el.tagName) ? firstLine(d.el) : d.el.getBoundingClientRect() }));
    // write the places
    let prevBottom = -Infinity;
    items.sort((x, y) => (x.frame ? -1 : y.frame ? 1 : x.top - y.top || x.prio - y.prio));
    for (const it of items) {
      if (it.frame) {
        // 8 px in; a frame too short for that (a sound's waveform) has its pins across its middle
        const down = it.frame.height >= PIN + 16 ? 8 : (it.frame.height - PIN) / 2;
        it.el.style.left = (it.frame.left + 8 - it.o.left) + 'px';
        it.el.style.top = (it.frame.top + down - it.o.top) + 'px';
        continue;
      }
      let y = Math.max(it.top, prevBottom + 8);
      for (const ob of obstacles) if (y < ob.bottom && y + it.h > ob.top) y = ob.bottom + 8;
      it.el.style.left = (mLeft - it.o.left) + 'px';
      it.el.style.top = (y - it.o.top) + 'px';
      prevBottom = y + it.h;
    }
    // dots at one place (two files of one hero) stack down the gap, one under the other
    let dotBottom = -Infinity;
    for (const x of dots.sort((a, b) => a.t.top - b.t.top)) {
      const at = Math.max(x.t.top + Math.max(0, (Math.min(x.t.height, 40) - 20) / 2), dotBottom + 6);
      dotBottom = at + 20;
      x.d.dot.style.left = (read.left - 24 - x.o.left) + 'px';
      x.d.dot.style.top = (at - x.o.top) + 'px';
    }
    // a ✎ showing in the gap keeps clear of the dots placed now
    if (S.gutFor && S.els && !placeGut(S.gutFor)) hideGut();
  }

  // ------------------------------------------------------------------------------------------- the end matter and lists
  function drawEnd() {
    const box = S.end;
    if (!box) return;
    const done = pageRequests(S.endPage).filter((r) => DONE[r.status]);
    K.keepFocus(box, () => fill(box, done.length ? h('section', { class: 'wk-endreqs', 'aria-labelledby': 'wk-end-reqs' },
      h('h2', { class: 'wk-endreqs-h', id: 'wk-end-reqs' }, h('button', { class: 'disclose', type: 'button', 'aria-expanded': String(S.endOpen), 'aria-controls': 'wk-end-reqlist', 'data-fk': 'end-done', on: { click: () => { S.endOpen = !S.endOpen; drawEnd(); ctx.relayout(); } } }, ic('check-circle', 14), h('span', { text: 'Finished requests on this page (' + done.length + ')' }), ic('down', 14, 'chev'))),
      S.endOpen ? h('div', { class: 'wk-cards', id: 'wk-end-reqlist' }, done.map((r) => card(r, { box }))) : null) : null));
  }
  function drawList(L) {
    const cur = new Map(allRequests().map((r) => [r.n, r]));
    fillKeeping(L.box, L.ns.map((n) => cur.get(n) || L.base.get(n)).filter(Boolean).map((r) => card(r, { box: L.box })));
  }
  /** Every card on show again (Requests, the end matter, the lists others asked for), keeping the focus. */
  function redrawCards() {
    drawRequests(true);
    drawEnd();
    for (const L of S.lists) {
      if (L.box.isConnected) {
        L.seen = true;
        drawList(L);
      } else if (L.seen) S.lists.delete(L);
    }
  }
  function redrawAll() {
    redrawCards();
    drawPins();
    S.bump.clear();
  }

  // ------------------------------------------------------------------------------------------- news
  /** The announcer's line for one change with no toast of its own (a question, a fix, a refusal has its toast). */
  const sayOf = (c) => {
    const name = nameOf(c.r);
    if (c.to === 'working') return 'Your agent is working on ' + name + '.';
    if (c.to === 'seen') return 'Your agent has your request about ' + name + '.';
    return 'Request ' + c.r.n + ': ' + (STATUS[c.to] || [c.to])[0] + '.';
  };
  /** A poll's news: one line for the announcer, and one toast for what wants the owner (a question, a fix, a refusal). */
  function tell(changes) {
    const page = ctx.page();
    for (const c of changes) {
      S.bump.add(c.r.n);
      if (DONE[c.to]) S.doneNow.add(c.r.n);
      if (c.to === 'fixed') {
        S.fixedNow.add(c.r.n);
        S.drawStrip.add(c.r.n);
        if (page && c.r.page === page.path) {
          S.fixedHere.add(c.r.n);
          S.checkUntil.set(c.r.n, Date.now() + 6000);
        }
      }
    }
    if (S.checkUntil.size) {
      clearTimeout(S.checkTimer);
      S.checkTimer = setTimeout(() => {
        S.checkUntil.clear();
        drawPins();
      }, 6100);
    }
    // newest first: the one a toast opens on
    const of = (to) => changes.filter((c) => c.to === to).sort((a, b) => b.r.n - a.r.n);
    const qs = of('question');
    const fs = of('fixed');
    const ws = of('wontfix');
    // Requests shows them all where they are: this page's when every one is on it, else all
    const scope = (list) => (page && list.every((c) => c.r.page === page.path) ? 'page' : 'all');
    let told = '';
    if (qs.length === 1) {
      const q = qs[0];
      ctx.toast.show({ text: 'Your agent has a question about ' + nameOf(q.r), sub: clip(squash(questionOf(q.r)), 90) || null, icon: 'chat', timeout: 12000, actions: [{ label: 'Answer', run: () => openRequests({ n: q.r.n, answer: true }) }] });
      told = 'question';
    } else if (qs.length) {
      // several at once: counted, each named; Answer opens the newest, and A goes on to the next
      ctx.toast.show({ text: 'Your agent has ' + qs.length + ' questions', sub: 'About ' + namesOf(qs), icon: 'chat', timeout: 12000, actions: [{ label: 'Answer', run: () => { S.qLast = qs[0].r.n; openRequests({ n: qs[0].r.n, answer: true, scope: scope(qs) }); } }] });
      told = 'question';
    } else if (fs.length === 1) {
      const f = fs[0];
      const here = page && f.r.page === page.path;
      const name = nameOf(f.r);
      ctx.toast.show({ text: 'Done: ' + name + (f.r.pageTitle && f.r.pageTitle !== name ? ', on ' + f.r.pageTitle : ''), icon: 'check', timeout: 8000, actions: f.r.page ? [{ label: here ? 'See it' : 'Open', run: () => showOnPage(f.r, true) }] : [] });
      told = 'fixed';
    } else if (fs.length) {
      ctx.toast.show({ text: fs.length + ' requests done', sub: namesOf(fs), icon: 'check', timeout: 8000, actions: [{ label: 'Show requests', run: () => openRequests({ n: fs[0].r.n, group: 'done', scope: scope(fs) }) }] });
      told = 'fixed';
    } else if (ws.length === 1) {
      const w = ws[0];
      ctx.toast.show({ text: "Your agent won't change " + nameOf(w.r), icon: 'x', timeout: 8000, actions: [{ label: 'See why', run: () => openRequests({ n: w.r.n }) }] });
      told = 'wontfix';
    } else if (ws.length) {
      ctx.toast.show({ text: "Your agent won't change " + ws.length + ' requests', sub: namesOf(ws), icon: 'x', timeout: 8000, actions: [{ label: 'See why', run: () => openRequests({ n: ws[0].r.n, group: 'done', scope: scope(ws) }) }] });
      told = 'wontfix';
    }
    // a toast is read out as a status of its own: the announcer says only the news no toast carries
    const rest = changes.filter((c) => c.to !== told);
    if (!rest.length) return;
    const head = told ? 'Also: ' : '';
    if (rest.length === 1) ctx.say(head + sayOf(rest[0]));
    else ctx.say(head + rest.length + ' requests changed.');
  }
  /** The parts a few requests are about, named once each: "Palette and Camera", "Palette, Camera and 2 more". */
  function namesOf(list) {
    const names = [...new Set(list.map((c) => nameOf(c.r)))];
    const shown = names.length > 3 ? [...names.slice(0, 2), (names.length - 2) + ' more'] : names;
    return shown.length > 1 ? shown.slice(0, -1).join(', ') + ' and ' + shown[shown.length - 1] : shown[0] || '';
  }

  // ------------------------------------------------------------------------------------------- the shell's calls
  /**
   * The focus moved: a promise of where it goes back (holdFocus) ends once the owner puts it elsewhere, and this
   * module's tools in the article (a heading's ✎, a pin, a draft dot) are remembered for a redraw to find again.
   */
  function onFocusIn(ev) {
    const t = ev.target;
    if (S.refocus && !S.placing && t !== S.refocus.placed) S.refocus = null;
    const art = articleEl();
    const fk = t instanceof HTMLElement && art && art.contains(t) ? t.getAttribute('data-fk') || '' : '';
    S.lastFk = /^(hx-|pin-|pinmore-|dot-|mnote-)/.test(fk) ? fk : '';
  }
  /** A click or a tap puts the focus where the owner wants it: no promise holds it any more. */
  function onPointerDown() {
    S.refocus = null;
  }
  function closeLook() {
    while (ctx.layers.has('look')) if (!ctx.layers.closeTop()) break;
  }
  function onResize() {
    clearTimeout(S.resizeTimer);
    S.resizeTimer = setTimeout(() => {
      hideGut();
      if (S.bubble) {
        const info = selectionInfo();
        if (info) showBubble(info);
        else hideBubble();
      }
      if (S.N && S.N.snap.open) S.N.layout();
      ctx.relayout();
    }, 100);
  }
  /**
   * The size class changed: each open panel moves to its form for the new size (the right panel or a sheet), keeping
   * what it holds. A sheet is one at a time: a composer that Requests hid closes, its words kept as a draft.
   */
  function remount() {
    const want = modalSize();
    const C = S.compose;
    if (C && C.modal !== want) {
      const old = C.dialog;
      C.dialog = null;
      if (old) {
        if (old.open) old.close();
        old.remove();
      }
      if (want && C.hidden) finishComposer('swap');
      else {
        mountComposer(C);
        if (!C.hidden) focusWords(C);
      }
    }
    const R = S.reqs;
    if (R && R.modal !== want) {
      const old = R.dialog;
      R.dialog = null;
      if (old) {
        if (old.open) old.close();
        old.remove();
      }
      mountRequests(R);
    }
  }

  return {
    endMatter(page) {
      S.end = h('div', { class: 'wk-askend' });
      S.endPage = page ? page.path : '';
      drawEnd();
      return S.end;
    },
    list(requests, opts) {
      const L = { box: h('div', { class: 'wk-reqlist' + (opts && opts.withPage ? ' with-page' : '') }), ns: requests.map((r) => r.n), base: new Map(requests.map((r) => [r.n, r])), seen: false };
      S.lists.add(L);
      drawList(L);
      return L.box;
    },
    open,
    markUp: (subject) => markUp(subject, null),
    composing,
    keyAsk,
    nextQuestion,
    toggleRequests,
    openRequests,
    // words on their way (sending, or sent and about to close) hold nothing: the owner's own request is no page change
    holdsRedraw: () => Boolean(selectionInfo()) || Boolean(S.compose && !S.compose.busy && !S.compose.sent && S.compose.ta.value.trim()),
    place,
    start() {
      const hosts = ctx.hosts();
      if (!hosts) return;
      S.drafts.clear();
      loadDrafts();
      S.status = new Map();
      S.els = {
        gut: h('button', { class: 'wk-gut', type: 'button', tabindex: '-1', 'aria-label': 'Ask about this paragraph', on: { click: gutClick, pointerenter: () => clearTimeout(S.gutHide), pointerleave: hideGutSoon } }, ic('pen', 16)),
        bar: h('div', { class: 'wk-asking', 'aria-hidden': 'true', hidden: true }),
      };
      hosts.panel.append(S.els.bar, S.els.gut);
      hosts.col.addEventListener('pointermove', onGutMove);
      hosts.col.addEventListener('pointerleave', hideGutSoon);
      S.ro = new ResizeObserver(() => ctx.relayout());
      S.ro.observe(hosts.col);
      S.frameRo = new ResizeObserver(() => ctx.relayout());
      window.addEventListener('resize', onResize);
      document.addEventListener('focusin', onFocusIn, true);
      document.addEventListener('pointerdown', onPointerDown, true);
    },
    stop() {
      // an ask still waiting for its picture opens nothing in a wiki opened again
      S.asks += 1;
      // the stack closed the note before this (its draft kept); one it did not reach is closed the same way
      if (S.note) closeNoteQuietly(S.note, false);
      if (S.compose) finishComposer('stop');
      if (S.reqs) closeRequests('stop');
      hideBubble();
      hideGut();
      for (const t of [S.selTimer, S.resizeTimer, S.checkTimer, S.freshTimer, S.gutHide, S.seeTimer]) clearTimeout(t);
      if (S.ro) S.ro.disconnect();
      S.ro = null;
      if (S.frameRo) S.frameRo.disconnect();
      S.frameRo = null;
      window.removeEventListener('resize', onResize);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      S.refocus = null;
      S.lastFk = '';
      S.room = false;
      for (const name of ['wk-ask', 'wk-pin', 'wk-req', 'wk-see']) setHl(name, null);
      S.els = null;
      S.pins = [];
      S.dots = [];
      S.end = null;
      S.lists.clear();
      S.map = null;
      S.sent = [];
      S.over.clear();
      S.fixedHere.clear();
      S.fixedNow.clear();
      S.checkUntil.clear();
      S.drawStrip.clear();
      S.bump.clear();
      S.reveal = 0;
      S.see = false;
      S.seeing = null;
      S.confirm = 0;
      S.busy.clear();
      S.errs.clear();
    },
    onRender(r) {
      S.gen += 1;
      hideGut();
      const a = document.activeElement;
      const lost = !a || a === document.body || !a.isConnected;
      decorate();
      drawPins();
      drawEnd();
      // the same page drawn again took the focus from a tool of this module (a heading's ✎, a pin): it has it again
      const art = articleEl();
      if (r.again && lost && !S.refocus && S.lastFk && art) {
        const back = refind({ fk: S.lastFk, sel: '', name: '' });
        if (back && art.contains(back)) back.focus({ preventScroll: true });
      }
      const C = S.compose;
      if (C && r.page && C.page === r.page.path && C.quote && C.from !== 'block') {
        const gone = !findQuote(C.quote, C.section);
        if (gone !== C.gone) {
          C.gone = gone;
          C.goneLine.hidden = !gone;
        }
      }
      // See the change: the page drawn again just after (its newer version, its marks): the change is looked for again
      const W = S.seeing;
      if (W && r.page && !S.reveal) {
        const req = Date.now() < W.until ? pageRequests(r.page.path).find((x) => x.n === W.n) : null;
        if (req) reveal(req, true, true);
        else S.seeing = null;
      }
      if (S.reveal && r.page) {
        const req = pageRequests(r.page.path).find((x) => x.n === S.reveal);
        if (req) {
          const see = S.see;
          S.reveal = 0;
          S.see = false;
          // after the shell's own arrival (its scroll and focus)
          setTimeout(() => {
            if (ctx.isOpen()) reveal(req, see);
          }, 80);
        }
      }
    },
    onLeave() {
      S.moves += 1;
      S.fixedHere.clear();
      S.checkUntil.clear();
      S.endOpen = false;
      hideBubble();
      hideGut();
      clearPins();
      setHl('wk-pin', null);
      setHl('wk-req', null);
      setHl('wk-see', null);
      S.map = null;
    },
    onRequests(news) {
      S.all = news.all || [];
      S.pageList = news.page || null;
      const polled = new Map();
      for (const r of S.all) polled.set(r.n, r);
      for (const r of S.pageList || []) polled.set(r.n, r);
      S.sent = S.sent.filter((r) => !polled.has(r.n));
      for (const [n, o] of S.over) {
        const r = polled.get(n);
        if (r && covers(r, o)) S.over.delete(n);
      }
      const changes = [];
      for (const r of polled.values()) {
        const was = S.status.get(r.n);
        // the owner's own moves (an answer, a take back) are no news
        if (was && was !== r.status && r.status !== 'sent' && r.status !== 'withdrawn') changes.push({ r: latest(r), from: was, to: r.status });
        S.status.set(r.n, r.status);
      }
      if (!news.first && changes.length) tell(changes);
      redrawAll();
    },
    onLayout() {
      hideGut();
      hideBubble();
      remount();
      ctx.relayout();
    },
    onState() {
      const why = blocked();
      const C = S.compose;
      if (why !== S.blockedWas) {
        S.blockedWas = why;
        if (C) refreshComposer(C);
        redrawCards();
      } else if (C) sendState(C);
      drawRequests();
    },
    keys: () => false,
    hooks: () => ({
      requests: () => pageRequests().map((r) => ({ n: r.n, status: r.status, anchor: anchorIdOf(r), canTakeBack: canTakeBack(r) })),
      request: async (fields) => {
        const page = ctx.page();
        const r = await ctx.post({ action: 'wiki-edit', page: page ? page.path : '', kind: fields.kind || 'change', section: fields.section || '', quote: fields.quote || '', words: fields.words || '' });
        if (!r.ok) return { ok: false, error: r.error };
        landed(r.json.request || null);
        return { ok: true };
      },
      composer: () => {
        const C = S.compose;
        return C ? { open: !C.hidden, modal: C.modal, where: chipText(C), kind: C.kind, quote: C.quote, words: C.ta.value } : { open: false, modal: false, where: '', kind: '', quote: '', words: '' };
      },
      panel: () => (S.reqs ? 'requests' : S.compose && !S.compose.hidden ? 'ask' : null),
      select: (text) => {
        const range = findQuote(text, '');
        const sel = window.getSelection();
        if (!range || !sel) return false;
        sel.removeAllRanges();
        sel.addRange(range);
        return true;
      },
      askAbout: (subject) => open(subject),
      markUp: (subject) => markUp(subject, null),
      composing,
    }),
  };
};
