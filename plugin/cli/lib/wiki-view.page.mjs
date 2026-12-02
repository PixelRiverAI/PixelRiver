// The wiki viewer's shell in the browser, a function whose text ships into the Home page: home-page.mts sends it as
// `view` of the app's fourth argument, beside the viewer's two other modules (./wiki-media.page.mjs: the media,
// ./wiki-ask.page.mjs: the owner's requests). It stays JavaScript so the text that ships is the text written here;
// wiki-view.page.d.mts declares its types (and the context it shares with the modules), and tsconfig.page.json checks
// it as the browser code it is.

/**
 * The wiki viewer's shell, run with the review kit (K), Home's review parts (P), its page (env) and the viewer's other
 * modules (W). It reads Home's wiki routes (./wiki-view.mts): the index for the pages beside the one shown, a page as
 * its AST, a search. Everything is drawn with the kit's `h` and textContent: a page's text never becomes markup.
 *
 * What it draws: the night bar (the game, Home, where the owner is, the search, their requests, the keys), the nav (the
 * pages in story order, the page's outline with a scroll spy, recently changed), the cover (the wiki's front page:
 * what changed since the last visit, the masthead, the contents, lately, the requests, then game.md as the lead
 * article), a folder's opener, an article set like a magazine page (its header and byline, the prose, tables, code,
 * quotes, footnotes beside the text, kept blocks, gaps, colour swatches, the plan's tasks and meters, the log as a
 * timeline, the end matter), a page not written yet, and the states between them. A page the agent edits while the
 * owner reads lands in place: the first block in view holds still, and the blocks that changed show it.
 *
 * It makes the context (ctx) the media module and the asking module share, and calls them at fixed points: a page's
 * media (`media.block`, `media.inline`, `media.hero`, `media.coverHero`, `media.wall`), its end matter
 * (`ask.endMatter`), each drawn view (`onRender`), each draw pass (`onState`), the requests' news (`ask.onRequests`),
 * the layout (`onLayout`) and the keys the layer stack leaves (`keys`).
 */
export const wikiView = function wikiView(K, P, env, W) {
  'use strict';
  const { h, fill, ic } = K;
  /** How often an open wiki asks for news: while the tab shows, while it is hidden, and while Home is off (as Home asks). */
  const POLL_MS = 2500;
  const HIDDEN_MS = 20000;
  const OFF_MS = 10000;
  /** The per-viewer store's prefix: every key the viewer keeps lives under it. */
  const STORE = 'pixelriver-wiki:';
  /** The size classes from the widest: W from 1360 px, L from 1100, T from 600, P below. */
  const SIZES = [['W', '(min-width: 1360px)'], ['L', '(min-width: 1100px)'], ['T', '(min-width: 600px)']];
  /** The folders in the order a game's story reads; any other folder follows, A to Z. */
  const STORY = ['design', 'art', 'audio', 'world', 'narrative', 'story', 'assets', 'ui', 'polish', 'tech', 'decisions', 'targets'];
  /** The game's own pages after its front page, in this order; any other page at the root follows, A to Z. */
  const ROOT = ['plan.md', 'learnings.md', 'verdicts.md', 'log.md'];
  /** A request still with the agent or the owner. */
  const OPEN_STATUS = ['sent', 'seen', 'working', 'question'];
  /** A status as the note kit says it, and its icon (the wiki adds Taken back). */
  const STATUS = { sent: ['Sent', 'send'], seen: ['Seen', 'eye'], working: ['Working', 'wand'], fixed: ['Fixed', 'check'], wontfix: ["Won't fix", 'x'], question: ['Question', 'chat'], withdrawn: ['Taken back', 'undo'] };
  /** A page's first blocks draw at once, the rest in idle chunks of this many. */
  const FIRST_BLOCKS = 60;
  const CHUNK = 40;
  /** A wait shorter than this shows nothing; a longer one shows the loading line (and the skeleton on a first load). */
  const WAIT_MS = 250;
  /** The pointer rests this long before a peek shows. */
  const HOVER_MS = 350;
  const WORDS_PER_MIN = 230;
  const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
  /** A task's mark: its icon, its hidden word and its class. */
  const TASK = { x: ['check-circle', 'Done: ', 'done'], X: ['check-circle', 'Done: ', 'done'], ' ': ['circle', 'To do: ', 'todo'], '~': ['half', 'Under way: ', 'way'], '/': ['half', 'Partly done: ', 'way'], '-': ['x', 'Dropped: ', 'drop'] };
  /** Where a long plan task's parts begin, as the plan writes them. */
  const MARKERS = [[' — accept:', 'accept'], [' — evidence:', 'evidence'], [' — left open:', 'open']];
  /** A colour written in the text: six hex digits after a hash. */
  const HEX = /#([0-9a-fA-F]{6})\b/g;
  /** What the search says when Home could not search the pages' text (it did not answer, or could not read a page). */
  const SEARCH_FAILED = "Home couldn't search the pages' words just now.";

  const S = {
    open: false, path: '', anchor: null, index: null, page: null, pending: null, missing: null, trouble: null, failed: '',
    view: 'loading', viewPath: '', ready: false, timer: 0, gen: 0, drawn: {}, stopped: false, fails: 0, size: 'W', folded: false,
    firstNews: true, newsKey: '', clock: { server: Date.now(), local: performance.now() },
    // the move in hand: arriving at a new place, the history entry shown, where to scroll back to, a text match to show;
    // the address the viewer saw or wrote last (one that differs is a move on its way: the spy leaves it alone)
    arrive: false, entry: '', entries: 0, restoreY: null, find: null, fetching: '', addr: '',
    // what had the focus in the history entry shown again (a link followed from it), as a way to find it anew
    restoreAt: null,
    // the history entry shown: its order among the entries (Back or Forward between two of one visit tells its way by
    // it); the router's next move is this traversal's own (closing a layer, passing an entry); a move closing the layers
    wks: 0, skipRoute: false, moving: false,
    // Show it was pressed: once the newer version is in, the focus goes to what changed
    showIt: false,
    // waiting for data, the drawing job, what the main view drew last
    waitTimer: 0, job: 0, shown: null,
    // landing: blocks changed while reading, blocks changed since the last read, the jump pill's place and the changed
    // blocks that have been in the window, the last change
    fresh: new Set(), seenDiff: [], seenStep: 0, gapStep: 0, jump: [], jumpAt: 0, jumpSeen: new Set(), lastChanged: [],
    // the nav's filter, the bar's where (the page title once its heading scrolled away), the last visit, the last key
    navQ: '', stuck: false, title: '', lastVisit: null, visitSet: false, lastKey: '', barKey: '', tabTitle: '',
    // the search: what was asked, its hits, whether Home could not search the text for it (no answer, or its trouble:
    // not "nothing matches"), which row is active; the words of the last search that opened something
    hitsQ: '', hits: null, hitsFailed: false, rows: [], active: -1, lastQ: '',
  };
  let el = null;
  /** The kit's toaster in the toasts' host (made with the frame); the wiki shows its toasts through `toast` below. */
  let kitToast = null;
  let say = (_text) => {};
  let searchTimer = 0;
  /** What had the focus before the search opened: Esc gives it back. */
  let searchFrom = null;
  /** The nav's filter says how many pages match once the typing rests. */
  let findTimer = 0;
  let placeFrame = 0;
  let spyFrame = 0;
  let resizeTimer = 0;
  let peekTimer = 0;
  let peekHide = 0;
  let headObserver = null;
  let bottomObserver = null;
  /** The scroll of each history entry the wiki showed, by the entry's key: back to a page returns to where it was. */
  const scrollMemo = new Map();
  /** What had the focus when the owner left each entry (the link they followed): back there, the focus is on it again. */
  const focusMemo = new Map();
  /** The pages read lately, by path: going back to one shows it at once while its news is asked for. */
  const CACHE_MAX = 24;
  const cache = new Map();
  const remember = (page) => {
    cache.delete(page.path);
    cache.set(page.path, page);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  };
  const store = { get: (k) => K.store.get(STORE + k), set: (k, v) => K.store.set(STORE + k, v) };

  // ------------------------------------------------------------------------------------------- the viewer's memory
  /** What the viewer saw of a page when it last left it: its time and its blocks' hashes, else null. */
  function seenRec(rel) {
    const r = store.get('seen:' + rel);
    return r && typeof r === 'object' && typeof r.updated === 'string' && r.blocks && typeof r.blocks === 'object' ? r : null;
  }
  /** Keep what the viewer saw of `page` (the newest 200 pages: older records go). */
  function keepSeen(page) {
    if (!page) return;
    const blocks = {};
    for (const b of page.blocks) blocks[b.id] = b.hash;
    store.set('seen:' + page.path, { updated: page.updated, blocks });
    const had = store.get('seen-list');
    const list = [...(Array.isArray(had) ? had.filter((x) => typeof x === 'string' && x !== page.path) : []), page.path];
    while (list.length > 200) store.set('seen:' + list.shift(), null);
    store.set('seen-list', list);
  }
  /** The page changed since the viewer last read it (a page never read shows nothing). */
  const changedSince = (e) => {
    const r = seenRec(e.path);
    return Boolean(r && Date.parse(e.updated) > Date.parse(r.updated));
  };
  /**
   * The blocks of `blocks` whose text is not among `before` (hashes; each one matches once): new or edited blocks, in
   * page order. Block ids count blocks in order, so a block added above moves every id after it: the text decides.
   */
  function changedBlocks(blocks, before) {
    const left = new Map();
    for (const x of before) left.set(x, (left.get(x) || 0) + 1);
    const out = [];
    for (const b of blocks) {
      if (b.t === 'footnotes') continue;
      const n = left.get(b.hash) || 0;
      if (n) left.set(b.hash, n - 1);
      else out.push(b);
    }
    return out;
  }
  /** The blocks of `page` that differ from the viewer's last read of it (new or changed), as their hashes. */
  function diffSeen(page) {
    const r = seenRec(page.path);
    if (!r || r.updated === page.updated) return [];
    return changedBlocks(page.blocks, Object.values(r.blocks)).map((b) => b.hash);
  }
  /** The pages read lately (the search's empty list), newest first. */
  function recentRead() {
    const had = store.get('recent');
    return Array.isArray(had) ? had.filter((x) => typeof x === 'string') : [];
  }
  const noteRead = (rel) => store.set('recent', [rel, ...recentRead().filter((x) => x !== rel)].slice(0, 8));
  const letters = () => store.get('letters') !== false;
  /** The keys that open the ask, as aria-keyshortcuts names them (E only while the single letters are on). */
  const askKeys = () => (letters() ? 'E F2' : 'F2');

  // ------------------------------------------------------------------------------------------- addresses and names
  const segs = (p) => p.split('/').map(encodeURIComponent).join('/');
  const pageHref = (rel, anchor) => '#/wiki/' + segs(rel.replace(/\.md$/, '')) + (anchor ? '#' + encodeURIComponent(anchor) : '');
  const dirHref = (dir) => '#/wiki/' + (dir ? segs(dir) + '/' : '');
  const dirOf = (rel) => (rel.lastIndexOf('/') < 0 ? '' : rel.slice(0, rel.lastIndexOf('/')));
  const baseOf = (rel) => rel.slice(rel.lastIndexOf('/') + 1);
  /** Move to a wiki address (`#/wiki/...`): a new history entry. */
  const goTo = (href) => env.go(href.replace(/^#/, ''));
  /** What the address names: the front page, a folder or a page (its wiki path). */
  function target() {
    if (S.path === '') return { kind: 'front', rel: '' };
    if (S.path.endsWith('/')) return { kind: 'folder', rel: S.path.slice(0, -1) };
    // a page's address drops only a lowercase .md (pageHref): Notes.MD keeps its own
    const rel = /\.md$/i.test(S.path) ? S.path : S.path + '.md';
    // a folder's address written without its slash
    if (S.index && !S.index.pages.some((p) => p.path === rel) && S.index.dirs.some((d) => d.path === S.path)) return { kind: 'folder', rel: S.path };
    return { kind: 'page', rel };
  }
  /** The page the address shows, or null (a folder, or the front of a wiki with no front page). */
  function pageRel() {
    const t = target();
    if (t.kind === 'page') return t.rel;
    if (t.kind === 'front' && S.index && S.index.front) return S.index.front;
    return null;
  }
  const entryOf = (rel) => (S.index && S.index.pages.find((p) => p.path === rel)) || null;
  /** A file's name as words: `night-sky.webp` is "Night sky". */
  const pretty = (name) => {
    const words = String(name || '').replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[-_.]+/g, ' ').replace(/\s+/g, ' ').trim();
    return words ? words[0].toUpperCase() + words.slice(1) : String(name || '');
  };
  /** A page's title from the index (the log is always What happened; a page the index does not list: its name as words). */
  const titleOf = (rel) => {
    if (rel === 'log.md') return 'What happened';
    const e = entryOf(rel);
    return e ? e.title : pretty(baseOf(rel));
  };
  const dirTitle = (dir) => {
    if (!dir) return 'The game';
    const d = S.index && S.index.dirs.find((x) => x.path === dir);
    return d ? d.title : pretty(baseOf(dir));
  };
  const rank = (dir) => {
    const i = STORY.indexOf(dir.split('/')[0].toLowerCase());
    return i < 0 ? STORY.length : i;
  };
  const byTitle = (a, b) => titleOf(a.path).localeCompare(titleOf(b.path), undefined, { sensitivity: 'base' });
  /**
   * Newest first. Pages changed in the same moment (a file system's clock is coarse: a folder written at once can share
   * one time) go by path, the later name first (a dated or numbered decision's later one), so the order never hangs on
   * how fast the pages were written.
   */
  const newest = (a, b) => (Date.parse(b.updated) || 0) - (Date.parse(a.updated) || 0) || (a.path < b.path ? 1 : a.path > b.path ? -1 : 0);
  const isDecisions = (dir) => dir.split('/')[0].toLowerCase() === 'decisions';
  /** The root's pages: the front page, then the plan, learnings, verdicts and the log, then the rest A to Z. */
  function rootOrder(list) {
    const first = [S.index.front, ...ROOT];
    const at = (p) => {
      const i = first.indexOf(p.path);
      return i < 0 ? first.length : i;
    };
    return list.slice().sort((a, b) => at(a) - at(b) || byTitle(a, b));
  }
  /** A folder's own pages in its order: the root's own, decisions newest first, any other folder A to Z. */
  function pagesIn(dir) {
    if (!S.index) return [];
    const list = S.index.pages.filter((p) => dirOf(p.path) === dir);
    if (dir === '') return rootOrder(list);
    return list.slice().sort(isDecisions(dir) ? newest : byTitle);
  }
  const topDirs = () => (S.index ? S.index.dirs.filter((d) => d.path && !d.path.includes('/')).sort((a, b) => rank(a.path) - rank(b.path) || a.title.localeCompare(b.title)) : []);
  const subDirs = (dir) => (S.index ? S.index.dirs.filter((d) => d.path && dirOf(d.path) === dir).sort((a, b) => a.title.localeCompare(b.title)) : []);
  /** Every page in a folder and its subfolders, its own first. */
  const pagesUnder = (dir) => [...pagesIn(dir), ...subDirs(dir).flatMap((s) => pagesUnder(s.path))];
  const reqs = () => (S.index ? S.index.requests : []);
  const openReqs = () => reqs().filter((r) => OPEN_STATUS.includes(r.status));
  const questions = () => reqs().filter((r) => r.status === 'question');
  const askedOn = (rel) => reqs().some((r) => r.status === 'question' && r.page === rel);
  /** The latest moment a request moved (sent, a reply, an answer). */
  const movedAt = (r) => Math.max(Date.parse(r.sentAt) || 0, ...r.thread.map((m) => Date.parse(m.at) || 0));

  // ------------------------------------------------------------------------------------------- the server
  /** The server's clock, from an answer's `now`. */
  const setClock = (json) => {
    const at = json && typeof json.now === 'string' ? Date.parse(json.now) : NaN;
    if (Number.isFinite(at)) S.clock = { server: at, local: performance.now() };
  };
  const now = () => S.clock.server + (performance.now() - S.clock.local);
  /** A wiki route's JSON answer, or null (Home's own poll tells a stopped or replaced Home). */
  async function getJson(url) {
    try {
      const res = await fetch(url, { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' } });
      if (res.status === 403 || res.status === 404 || res.status === 410) S.stopped = true;
      if (!res.ok) return null;
      const json = await res.json();
      setClock(json);
      return json;
    } catch {
      return null;
    }
  }
  /** A page's data by its wiki path, kept by version: null when it cannot be had. */
  async function loadPage(rel) {
    const had = cache.get(rel);
    const got = await getJson('api/wiki-page?path=' + encodeURIComponent(rel) + '&v=' + encodeURIComponent(had ? had.version : ''));
    if (got && got.page) {
      remember(got.page);
      return got.page;
    }
    return got && got.same && had ? had : null;
  }
  /**
   * A send of Home's form: the token, then `fields`; `{ ok, json }`, or `{ ok: false, cause, status, error }` with the
   * owner's words (cause: busy 409, big 413, off when Home stopped or has a newer link, net when nothing answered,
   * refused with Home's own words, http for another status).
   */
  async function post(fields) {
    const body = new URLSearchParams(fields);
    body.set('token', env.token);
    let res;
    try {
      res = await fetch(window.location.pathname, { method: 'POST', body, credentials: 'same-origin', headers: { accept: 'application/json' } });
    } catch {
      return { ok: false, cause: 'net', status: 0, error: "Couldn't reach Home. Your words are kept here." };
    }
    let json = null;
    if ((res.headers.get('content-type') || '').includes('application/json')) json = await res.json().catch(() => null);
    if (res.ok && json && json.ok) return { ok: true, json };
    const said = json && typeof json.error === 'string' && json.error ? json.error : '';
    if (res.status === 409) return { ok: false, cause: 'busy', status: 409, error: said || 'Home is busy saving something else. Try again in a moment.' };
    if (res.status === 413) return { ok: false, cause: 'big', status: 413, error: 'That picture is too big to send. Mark a smaller part, or send words only.' };
    if (res.status === 410 || res.status === 403 || res.status === 404) return { ok: false, cause: 'off', status: res.status, error: env.off() || 'Home has stopped or has a newer link. Ask your agent for Home.' };
    if (said) return { ok: false, cause: 'refused', status: res.status, error: said };
    return { ok: false, cause: 'http', status: res.status, error: 'Home could not save it (HTTP ' + res.status + '). Try again.' };
  }

  async function poll() {
    clearTimeout(S.timer);
    if (!S.open) return;
    const gen = ++S.gen;
    const idx = await getJson('api/wiki?v=' + encodeURIComponent(S.index ? S.index.version : ''));
    if (gen !== S.gen || !S.open) return;
    S.fails = idx || S.stopped ? 0 : S.fails + 1;
    if (idx) {
      S.trouble = idx.trouble || null;
      if (idx.wiki) S.index = idx.wiki;
      // this visit begins with the first answer: the next visit's band counts from here, on the server's clock
      if (!S.visitSet) {
        S.visitSet = true;
        store.set('visit', new Date(now()).toISOString());
      }
    }
    const rel = S.trouble ? null : pageRel();
    if (rel) {
      const have = S.pending && S.pending.path === rel ? S.pending : S.page && S.page.path === rel ? S.page : cache.get(rel) || null;
      const got = await getJson('api/wiki-page?path=' + encodeURIComponent(rel) + '&v=' + encodeURIComponent(have ? have.version : ''));
      if (gen !== S.gen || !S.open) return;
      if (got && got.page) {
        remember(got.page);
        takePage(got.page);
        S.missing = null;
        S.failed = '';
      } else if (got && got.same && have) {
        if (!S.page || S.page.path !== rel) takePage(have);
        S.failed = '';
      } else if (got && got.missing) {
        S.missing = got.missing;
        S.failed = '';
      } else if (got && got.trouble) {
        S.trouble = got.trouble;
      } else if (!got && !(S.page && S.page.path === rel)) {
        S.failed = rel;
      }
    }
    draw();
    S.fetching = '';
    news();
    if (!S.stopped) S.timer = setTimeout(poll, env.off() ? OFF_MS : document.hidden ? HIDDEN_MS : POLL_MS);
  }
  /**
   * A page's data to show: the page on show taking a newer version of its text waits while the owner selects text in it
   * or has words in the composer (the bar's pill offers it); anything else takes it at once.
   */
  function takePage(p) {
    const shownHere = S.shown && S.shown.path === p.path && S.page && S.page.path === p.path;
    // a version that only moved the requests changes nothing under the owner: it is taken at once
    if (shownHere && S.page.version !== p.version && holds() && sansRequests(S.page) !== sansRequests(p)) {
      S.pending = p;
      return;
    }
    S.page = p;
    S.pending = null;
  }
  /** The owner is in the middle of something on the page: a selection in its text, words in the composer. */
  function holds() {
    if (ask.holdsRedraw()) return true;
    const sel = window.getSelection ? window.getSelection() : null;
    const prose = el && el.content.querySelector('.wk-prose');
    return Boolean(sel && !sel.isCollapsed && prose && sel.anchorNode && prose.contains(sel.anchorNode) && String(sel).trim());
  }
  /** Tell the asking module when the requests changed (and once after the wiki opens). */
  function news() {
    if (!S.index) return;
    const page = (S.view === 'page' || S.view === 'cover') && S.page ? S.page.requests : null;
    const key = JSON.stringify([S.index.requests, page]);
    if (key === S.newsKey) return;
    S.newsKey = key;
    ask.onRequests({ all: S.index.requests, page, first: S.firstNews });
    S.firstNews = false;
  }

  // ------------------------------------------------------------------------------------------- words and times
  /** The words of inline content, without its markup. */
  const plainOf = (c) => (c || []).map((x) => (typeof x === 'string' ? x : 'c' in x ? plainOf(x.c) : 'v' in x ? x.v : '')).join('');
  /** The words of blocks (a quote's), without their markup. */
  const plainBlocks = (bs) => (bs || []).map((b) => ('c' in b && Array.isArray(b.c) ? (b.t === 'quote' || b.t === 'managed' ? plainBlocks(b.c) : plainOf(b.c)) : b.t === 'list' ? b.items.map((it) => plainBlocks(it.c)).join(' ') : '')).join(' ');
  const sameWords = (a, b) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();
  /** Relative time against the server's clock: "just now", "4 min ago", "2 h ago", "yesterday", "19 Nov". */
  function ago(iso) {
    const at = Date.parse(iso);
    if (!Number.isFinite(at)) return '';
    const s = Math.max(0, (now() - at) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    const day = (t) => new Date(t).toDateString();
    if (day(at) === day(now())) return Math.floor(s / 3600) + ' h ago';
    if (day(at) === day(now() - 86400000)) return 'yesterday';
    return dayOf(at);
  }
  /** A day as "19 Nov" ("19 Nov 2025" in another year). */
  const dayOf = (at) => {
    const d = new Date(at);
    if (!Number.isFinite(d.getTime())) return '';
    return d.toLocaleDateString('en-GB', d.getFullYear() === new Date(now()).getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
  };
  /** A log's day (`2026-11-19`) as words. */
  const logDay = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s).trim());
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }) : String(s);
  };
  const shortDay = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s).trim());
    return m ? dayOf(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime()) : String(s);
  };
  /** Who wrote a page, in the owner's words: the agent, PixelRiver itself or the owner (nothing when unknown). */
  const byWho = (by) => (!by ? '' : by.startsWith('pixelriver') ? 'PixelRiver' : by.startsWith('human:') ? 'You' : 'Your agent');
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  const sr = (text) => h('span', { class: 'sr', text });

  // ------------------------------------------------------------------------------------------- the page's text
  /**
   * A render's notes: the page, its footnotes by id and their numbers, the notes waiting to go beside their block, the
   * palette (each colour and its row's first cell), the swatches of the block being drawn.
   */
  function newRender(page) {
    const notes = new Map();
    for (const b of page.blocks) if (b.t === 'footnotes') for (const it of b.items) notes.set(it.id, it.c);
    return { page, notes, nums: new Map(), sides: [], placed: new Set(), pal: new Map(), sw: 0, row: '', palBtn: null, asText: false, noIds: false, log: page.kept === 'log', meters: metersOf(page.blocks) };
  }
  /** Each article's render, by its element: a note's popover draws the note from it. */
  const renders = new WeakMap();
  const inl = (c, R) => (c || []).map((x) => inline(x, R));
  function inline(x, R) {
    if (typeof x === 'string') return textOf(x, R);
    switch (x.t) {
      case 'b': return h('strong', null, inl(x.c, R));
      case 'i': return h('em', null, inl(x.c, R));
      case 's': return h('s', null, inl(x.c, R));
      case 'code': return h('code', { class: 'code', text: x.v });
      case 'link': return linkNode(x.to, inl(x.c, R), R);
      // a proof inside a plan task's "How it's checked" reads as its name: its chip sits under the task's title
      case 'ref': return R.asText ? h('code', { class: 'code', text: x.v }) : media.inline(x, R.page);
      // pictures, media files and folders of media are the media module's
      case 'img': case 'media': case 'folder': return media.inline(x, R.page);
      case 'fn': return noteRef(x.id, R);
      case 'gap': return h('button', { type: 'button', class: 'wk-gap', title: x.v, 'aria-label': 'Still to fill in: ' + x.v, 'data-gap': x.v }, ic('pen', 12), 'Still to fill in');
      case 'br': return h('br');
      default: return null;
    }
  }
  /** Plain text, with a swatch before each colour it writes (`#2B1D4F`); the colours join the page's palette. */
  function textOf(s, R) {
    if (!R || s.indexOf('#') < 0) return s;
    const out = [];
    let at = 0;
    for (const m of s.matchAll(HEX)) {
      if (m.index > at) out.push(s.slice(at, m.index));
      const sw = h('span', { class: 'wk-sw', 'aria-hidden': 'true' });
      sw.style.backgroundColor = '#' + m[1];
      out.push(h('span', { class: 'wk-hex' }, sw, m[0]));
      R.sw += 1;
      const key = m[1].toUpperCase();
      if (!R.pal.has(key) || (!R.pal.get(key) && R.row)) R.pal.set(key, R.row);
      at = m.index + m[0].length;
    }
    if (!out.length) return s;
    if (at < s.length) out.push(s.slice(at));
    return out;
  }
  /** Where a link goes, as an anchor (or a span for what cannot be opened). */
  function linkNode(to, kids, R) {
    if (to.page !== undefined) return h('a', { class: 'wk-a', href: pageHref(to.page, to.anchor || null), 'data-peek': to.page }, kids);
    if (to.dir !== undefined) return h('a', { class: 'wk-a', href: dirHref(to.dir) }, kids, ic('folder', 13, 'wk-lic'));
    if (to.missing !== undefined) return h('a', { class: 'wk-misslink', href: pageHref(to.missing, null), 'data-miss': to.missing }, kids, ic('plus', 12, 'wk-lic'));
    if (to.url !== undefined) return /^https?:/i.test(to.url) ? h('a', { class: 'wk-a', href: to.url, target: '_blank', rel: 'noopener noreferrer' }, kids, ic('external', 12, 'wk-lic'), sr(' (opens in a new tab)')) : h('span', null, kids);
    if (to.anchor !== undefined) return h('a', { class: 'wk-a', href: pageHref(R.page.path, to.anchor) }, kids);
    return h('span', { class: 'code wk-file', title: "A file in your game's folder" }, ic('file', 12), kids);
  }
  /** A footnote's reference: a small numbered button (its note goes beside the block at W, in a popover below). */
  function noteRef(id, R) {
    if (!R.nums.has(id)) R.nums.set(id, R.nums.size + 1);
    const n = R.nums.get(id);
    if (R.notes.has(id) && !R.placed.has(id) && !R.sides.includes(id)) R.sides.push(id);
    return h('sup', { class: 'wk-fnref' }, h('button', { type: 'button', class: 'wk-fnbtn', id: R.noIds ? null : 'wk-fnr-' + id, 'aria-label': 'Note ' + n, 'aria-expanded': S.size === 'W' ? null : 'false', 'data-fn': id, 'data-fk': 'fn-' + id, text: String(n) }));
  }
  /** Below W a note's reference opens its note in a popover and says whether it is open; at W the note is beside the text. */
  function noteRefs() {
    if (!el) return;
    for (const b of el.content.querySelectorAll('.wk-fnbtn')) {
      if (S.size === 'W') b.removeAttribute('aria-expanded');
      else if (b.getAttribute('aria-expanded') !== 'true') b.setAttribute('aria-expanded', 'false');
    }
  }
  /** The headings followed directly by a task list, with how many of its tasks are done. */
  function metersOf(blocks) {
    const out = new Map();
    for (let i = 0; i + 1 < blocks.length; i++) {
      const b = blocks[i];
      const next = blocks[i + 1];
      if (b.t !== 'h' || next.t !== 'list') continue;
      const tasks = next.items.filter((it) => it.task !== undefined && it.task !== '-');
      if (tasks.length) out.set(b.id, { done: tasks.filter((it) => it.task === 'x' || it.task === 'X').length, total: tasks.length });
    }
    return out;
  }
  const countGaps = (x) => (Array.isArray(x) ? x.reduce((n, y) => n + countGaps(y), 0) : x && typeof x === 'object' ? (x.t === 'gap' ? 1 : countGaps(x.c) + countGaps(x.items) + countGaps(x.rows) + countGaps(x.head)) : 0);

  /** A block of the body; every block element carries its id (`data-b`) for the anchors the modules find. */
  function block(b, R) {
    const node = blockNode(b, R);
    if (node && node.nodeType === 1 && b.id && !R.noIds) node.setAttribute('data-b', b.id);
    return node;
  }
  function blockNode(b, R) {
    switch (b.t) {
      case 'h': return R.log && b.level === 2 ? h('h2', { id: 'wk-h-' + b.slug, class: 'wk-h wk-logdate', 'data-slug': b.slug }, h('span', { class: 'wk-ht', text: logDay(plainOf(b.c)) })) : heading(b, R);
      case 'p': return h('p', null, inl(b.c, R));
      case 'list': return R.log ? logList(b, R) : listNode(b, R);
      case 'quote': return quoteNode(b, R);
      case 'code': return codeNode(b);
      case 'table': return tableNode(b, R, false);
      case 'hr': return h('hr', { class: 'wk-dinkus' });
      // galleries are the media module's
      case 'media': return media.block(b, R.page);
      case 'managed': return h('section', { class: 'wk-managed', 'aria-label': 'Kept up to date by PixelRiver' }, h('p', { class: 'eyebrow wk-kept' }, ic('lock', 12), 'Kept up to date by PixelRiver'), b.c.map((c) => (c.t === 'table' ? withId(tableNode(c, R, true), c, R) : block(c, R))));
      // the notes go beside their blocks (W) or into the end matter, never as a list where they were written
      case 'footnotes': return null;
      default: return null;
    }
  }
  const withId = (node, b, R) => {
    if (node && b.id && !R.noIds) node.setAttribute('data-b', b.id);
    return node;
  };
  function heading(b, R) {
    const level = Math.min(6, Math.max(1, b.level));
    const meter = R.meters.get(b.id);
    return h('h' + level, { id: R.noIds ? null : 'wk-h-' + b.slug, class: 'wk-h', 'data-slug': b.slug, 'data-fk': R.noIds ? null : 'h-' + b.slug, tabindex: R.noIds ? null : '-1' },
      h('span', { class: 'wk-ht' }, inl(b.c, R)),
      meter ? h('span', { class: 'wk-meter', role: 'img', 'aria-label': meter.done + ' of ' + meter.total + ' tasks done' },
        h('span', { class: 'wk-meter-t', 'aria-hidden': 'true', text: meter.done + ' of ' + meter.total + ' done' }),
        h('span', { class: 'wk-meter-bar', 'aria-hidden': 'true', style: '--wk-p:' + (meter.done / meter.total).toFixed(3) })) : null);
  }
  function listNode(b, R) {
    const tasks = b.items.some((it) => it.task !== undefined);
    // a plain list is `.wk-list`: its bullets or numbers stay whatever marks of change it gets
    return h(b.ordered ? 'ol' : 'ul', { class: tasks ? 'wk-tasks' : 'wk-list', start: b.ordered && b.start && b.start !== 1 ? b.start : null }, b.items.map((it) => {
      const task = it.task !== undefined ? TASK[it.task] || TASK[' '] : null;
      // a plain item among tasks keeps the tasks' column, with a dot where their marks are
      const mark = task ? [h('span', { class: 'wk-tick', 'aria-hidden': 'true' }, ic(task[0], 16)), sr(task[1])] : tasks ? h('span', { class: 'wk-tick', 'aria-hidden': 'true' }) : null;
      return h('li', { class: task ? 'wk-task t-' + task[2] : tasks ? 'wk-plain' : null }, mark,
        h('div', { class: 'wk-li' }, task ? taskBody(it, R) : it.c.map((c) => block(c, R))));
    }));
  }
  /** A long plan task's top-level words, cut where the plan's markers begin: its title, then accept, evidence and left open. */
  function splitTask(c) {
    const out = [{ kind: 'title', c: [] }];
    for (const x of c) {
      if (typeof x !== 'string') {
        out[out.length - 1].c.push(x);
        continue;
      }
      let s = x;
      for (;;) {
        let best = null;
        for (const [m, kind] of MARKERS) {
          const i = s.indexOf(m);
          if (i >= 0 && (!best || i < best.i)) best = { i, m, kind };
        }
        if (!best) break;
        if (best.i) out[out.length - 1].c.push(s.slice(0, best.i));
        out.push({ kind: best.kind, c: [] });
        s = s.slice(best.i + best.m.length).replace(/^\s+/, '');
      }
      if (s) out[out.length - 1].c.push(s);
    }
    return out;
  }
  /** A task: as written, or (a long plan task) its title, its proofs as chips, How it's checked and what was left open. */
  function taskBody(it, R) {
    const first = it.c[0];
    const parts = first && first.t === 'p' ? splitTask(first.c) : null;
    if (!parts || parts.length < 2) return it.c.map((c) => block(c, R));
    const refs = [];
    const collect = (c) => {
      for (const x of c || []) {
        if (!x || typeof x !== 'object') continue;
        if (x.t === 'ref') refs.push(x);
        else if (Array.isArray(x.c)) collect(x.c);
      }
    };
    for (const s of parts) collect(s.c);
    const how = parts.filter((s) => s.kind === 'accept' || s.kind === 'evidence');
    const left = parts.filter((s) => s.kind === 'open');
    const box = h('div', { class: 'wk-how', hidden: true }, how.map((s) => {
      R.asText = true;
      const kids = inl(s.c, R);
      R.asText = false;
      return h('p', null, h('span', { class: 'eyebrow wk-runin', text: s.kind + ':' }), ' ', kids);
    }));
    const btn = how.length ? h('button', { type: 'button', class: 'disclose wk-howbtn', 'aria-expanded': 'false', 'data-fk': 'how-' + first.id }, "How it's checked", ic('chev', 14, 'chev')) : null;
    if (btn) {
      btn.addEventListener('click', () => {
        const on = btn.getAttribute('aria-expanded') !== 'true';
        btn.setAttribute('aria-expanded', String(on));
        box.hidden = !on;
        relayout();
      });
    }
    return [
      withId(h('p', { class: 'wk-ttl' }, inl(parts[0].c, R)), first, R),
      refs.length ? h('div', { class: 'wk-ev' }, refs.slice(0, 4).map((x) => media.inline(x, R.page)), refs.length > 4 ? h('span', { class: 'wk-evmore', title: refs.slice(4).map((x) => x.v).join(', '), text: '+' + (refs.length - 4) }) : null) : null,
      btn,
      btn ? box : null,
      left.map((s) => h('p', { class: 'callout c-edt wk-left' }, ic('alert', 14), h('span', null, h('b', { text: 'Left open: ' }), inl(s.c, R)))),
      it.c.slice(1).map((c) => block(c, R)),
    ];
  }
  /** The log's entries of a day: `**Kind**: text` as a row with the kind as a pill. */
  function logList(b, R) {
    return h('ol', { class: 'wk-log' }, b.items.map((it) => {
      const p = it.c[0];
      const c = p && p.t === 'p' ? p.c : [];
      const head = c[0] && typeof c[0] === 'object' && c[0].t === 'b' ? plainOf(c[0].c) : '';
      let rest = head ? c.slice(1) : c;
      if (head && typeof rest[0] === 'string') rest = [rest[0].replace(/^\s*:\s*/, ''), ...rest.slice(1)];
      return h('li', { class: 'wk-logrow' }, head ? h('span', { class: 'pill', text: head }) : h('span'), h('div', { class: 'wk-logt' }, h('p', null, inl(rest, R)), it.c.slice(1).map((x) => block(x, R))));
    }));
  }
  /** A pull quote's paragraphs without the quote marks it opens and closes with (the hanging mark says it). */
  function unquoted(bs) {
    const out = bs.slice();
    const first = out[0];
    const last = out[out.length - 1];
    const trim = (b, at, re) => {
      if (!b || b.t !== 'p' || !b.c.length) return b;
      const c = b.c.slice();
      const i = at === 0 ? 0 : c.length - 1;
      if (typeof c[i] !== 'string') return b;
      c[i] = c[i].replace(re, '');
      return { ...b, c };
    };
    out[0] = trim(first, 0, /^\s*["“]/);
    out[out.length - 1] = trim(out.length === 1 ? out[0] : last, -1, /["”]\s*$/);
    return out;
  }
  function quoteNode(b, R) {
    const words = plainBlocks(b.c).trim();
    if (/^["“]/.test(words)) return h('blockquote', { class: 'wk-pull' }, h('span', { class: 'wk-pullq', 'aria-hidden': 'true', text: '“' }), unquoted(b.c).map((c) => block(c, R)));
    // a prose quote is `.wk-bq` (`.wk-quote` is the asking module's quote card in the composer)
    if (words.length <= 600) return h('blockquote', { class: 'wk-bq' }, b.c.map((c) => block(c, R)));
    const q = h('blockquote', { class: 'wk-bq is-long is-folded' }, b.c.map((c) => block(c, R)));
    const more = h('button', { type: 'button', class: 'linkbtn wk-more', 'aria-expanded': 'false', on: { click: () => { q.classList.remove('is-folded'); more.remove(); relayout(); } } }, 'Show the rest', ic('down', 14));
    return h('div', { class: 'wk-qwrap' }, q, more);
  }
  /**
   * Put `text` on the clipboard for a Copy button whose words are `label` (`idle` at rest): it reads Copied for 2 s. A
   * clipboard that refuses (blocked, no permission) is said in a toast, with `node`'s text selected to copy by hand.
   */
  async function copyText(text, node, label, idle, what) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const sel = window.getSelection();
      if (sel && node.isConnected) sel.selectAllChildren(node);
      toast.show({ text: "Couldn't copy " + what, sub: "It's selected: press " + (MAC ? '⌘C' : 'Ctrl+C') + ' to copy it.', icon: 'alert', timeout: 8000 });
      return;
    }
    label.textContent = 'Copied';
    say('Copied.');
    setTimeout(() => { label.textContent = idle; }, 2000);
  }
  function codeNode(b) {
    const lines = b.text.split('\n').length;
    const fold = lines > 24;
    const pre = h('pre', { class: 'wk-pre' + (fold ? ' is-folded' : ''), tabindex: '0', 'aria-label': (b.lang ? b.lang + ' ' : '') + 'code' }, h('code', { text: b.text }));
    const copyLabel = h('span', { text: 'Copy' });
    const copy = h('button', { type: 'button', class: 'btn btn-ghost btn-sm wk-copy', title: 'Copy' }, ic('copy', 14), copyLabel);
    copy.addEventListener('click', () => copyText(b.text, pre, copyLabel, 'Copy', 'the code'));
    const more = fold ? h('button', { type: 'button', class: 'linkbtn wk-more', 'aria-expanded': 'false', text: 'Show all ' + lines + ' lines' }) : null;
    if (more) {
      more.addEventListener('click', () => {
        const on = pre.classList.toggle('is-folded');
        more.textContent = on ? 'Show all ' + lines + ' lines' : 'Show less';
        more.setAttribute('aria-expanded', String(!on));
        relayout();
      });
    }
    return h('div', { class: 'wk-code' }, h('div', { class: 'wk-codehead' }, b.lang ? h('span', { class: 'eyebrow', text: b.lang }) : h('span'), copy), pre, more);
  }
  /** A table on its card: sideways scrolling in its own box, wide past four columns, stacked on a phone up to four. */
  function tableNode(b, R, fold) {
    const cols = b.head.length;
    const cls = (i) => (b.align[i] === 'r' ? 'n' : b.align[i] === 'c' ? 'c' : null);
    const labels = b.head.map((c) => plainOf(c).trim());
    const rows = b.rows.map((r) => {
      R.row = r.length ? plainOf(r[0]).trim() : '';
      // in a wide table a short cell stays on one line: a row is never made tall by a column out of view
      const tr = h('tr', null, r.map((c, i) => h('td', { class: [cls(i), cols > 4 && plainOf(c).trim().length <= 24 ? 'is-short' : null].filter(Boolean).join(' ') || null, 'data-label': labels[i] || null }, inl(c, R))));
      R.row = '';
      return tr;
    });
    const cut = fold && rows.length > 12;
    const body = h('tbody', null, cut ? rows.slice(0, 12) : rows);
    const table = h('table', { class: 'table' + (cols <= 4 ? ' stack' : '') }, h('thead', null, h('tr', null, b.head.map((c, i) => h('th', { class: cls(i), scope: 'col' }, inl(c, R))))), body);
    const more = cut ? h('button', { type: 'button', class: 'linkbtn wk-more', text: 'Show all ' + rows.length }) : null;
    if (more) {
      more.addEventListener('click', () => {
        fill(body, rows);
        more.remove();
        checkTables();
        relayout();
      });
    }
    return h('div', { class: 'wk-table' + (cols > 4 ? ' wk-wide' : '') }, h('div', { class: 'wk-scroll' + (b.rows.length > 15 ? ' is-tall' : '') }, table), more);
  }

  // ------------------------------------------------------------------------------------------- the article
  /** A pill of the byline: its tone, an icon, its words. */
  const pill = (tone, icon, text) => h('span', { class: 'pill ' + tone }, icon ? ic(icon, 12) : null, text);
  /** The owner's check of a page (the newest), else null. */
  const checkOf = (page) => page.verified.filter((v) => v.by === 'human:project-owner').sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))[0] || null;
  /**
   * An article: its header (the folder, the ask, the title, the standfirst, the byline, one band), its hero, the prose
   * (filled after it is in the page: `start`) and the end matter. `lead`: the front page drawn under the cover.
   */
  function articleView(page, lead) {
    const R = newRender(page);
    const e = entryOf(page.path);
    const dir = dirOf(page.path);
    const top = page.blocks[0];
    // the body's opening heading repeats the title (the log's names the file): the header says it once
    const dropTop = top && top.t === 'h' && top.level === 1 && (R.log || sameWords(plainOf(top.c), page.title));
    // a page too large to show has no body: what Home says in its place is the notice's (largeNotice), not prose
    const blocks = page.large ? [] : dropTop ? page.blocks.slice(1) : page.blocks;
    const title = page.path === 'log.md' ? 'What happened' : page.title;
    const gaps = countGaps(blocks);
    const checked = checkOf(page);
    const changes = S.seenDiff.length;
    // its key: E, or F2 while the single letters are off (WIKI_CSS shows the one that works, and no hint on a touch
    // screen); assistive tech hears the keys that work from aria-keyshortcuts
    const keyE = K.kbd('E');
    const keyF2 = K.kbd('F2');
    keyE.classList.add('wk-kl');
    keyF2.classList.add('wk-kf');
    const askBtn = h('button', { type: 'button', class: 'btn btn-sm wk-askbtn', 'data-fk': 'ask-page', 'aria-keyshortcuts': askKeys() }, ic('pen', 14), 'Ask for a change', keyE, keyF2);
    askBtn.addEventListener('click', () => ask.open({ page: page.path, kind: 'change', from: 'page', opener: askBtn }));
    const status = page.status === 'deprecated' ? pill('k-rej', null, 'Out of date')
      : page.status === 'draft' ? pill('k-warn', null, 'Draft')
        : checked ? pill('k-acc', 'check', 'You checked this · ' + dayOf(Date.parse(checked.at)))
          : page.kept ? pill('k-info', 'lock', 'Kept by PixelRiver') : null;
    const changesBtn = changes && !lead ? h('button', { type: 'button', class: 'pill k-info wk-pillbtn', title: 'Changed since you last read this page', 'data-fk': 'changes' }, ic('refresh', 12), plural(changes, 'change', 'changes')) : null;
    if (changesBtn) changesBtn.addEventListener('click', () => stepTo(S.seenDiff, 'seenStep'));
    const gapsBtn = gaps ? h('button', { type: 'button', class: 'pill k-warn wk-pillbtn', title: 'Jump to the next part still to fill in', 'data-fk': 'gaps' }, ic('pen', 12), plural(gaps, 'gap', 'gaps')) : null;
    if (gapsBtn) gapsBtn.addEventListener('click', nextGap);
    const facts = [byWho(page.by), ago(page.updated), e && e.words ? Math.max(1, Math.round(e.words / WORDS_PER_MIN)) + ' min read' : ''].filter(Boolean).slice(0, 3);
    const decision = page.status === 'deprecated' ? page.backlinks.find((l) => { const x = entryOf(l.path); return x && /decision/i.test(x.type || ''); }) : null;
    const band = page.kept ? h('div', { class: 'notice info has-ic wk-band' }, ic('lock', 16), h('p', { text: 'PixelRiver keeps this page up to date. Ask your agent for a change and it updates where this comes from.' }))
      : page.status === 'deprecated' ? h('div', { class: 'notice warn has-ic wk-band' }, ic('alert', 16), h('p', null, 'This page is out of date. Newer thinking lives elsewhere.', decision ? [' ', h('a', { class: 'wk-a', href: pageHref(decision.path, null), 'data-peek': decision.path, text: 'See the newer decision' })] : null)) : null;
    // the cover names the game in its masthead: the lead says its title only when it is another one
    const showTitle = !lead || !sameWords(title, S.index ? S.index.game.title : '');
    const byline = facts.length || status || changesBtn || gapsBtn ? h('div', { class: 'wk-byline' }, facts.map((f, i) => [i ? h('span', { class: 'wk-sep', 'aria-hidden': 'true', text: '·' }) : null, h('span', { text: f })]), status, changesBtn, gapsBtn) : null;
    // the lead under the cover: its byline and the ask share one row (the masthead said the rest)
    const head = lead
      ? h('header', { class: 'wk-head is-lead' }, showTitle ? h('h2', { class: 'wk-title', tabindex: '-1', text: title }) : null, h('div', { class: 'wk-eyerow' }, byline || h('span'), askBtn), band)
      : h('header', { class: 'wk-head' },
        h('div', { class: 'wk-eyerow' },
          dir ? h('a', { class: 'eyebrow wk-crumb', href: dirHref(dir) }, dirTitle(dir), h('span', { 'aria-hidden': 'true', text: ' ›' })) : h('span', { class: 'wk-crumb' }),
          askBtn),
        // data-fk: a redraw (a newer version landing) gives the focus back to it
        h('h1', { class: 'wk-title', tabindex: '-1', 'data-fk': 'title', text: title }),
        page.description ? h('p', { class: 'wk-dek', text: page.description }) : null,
        byline,
        band);
    const prose = h('div', { class: 'wk-prose' + (R.log ? ' is-log' : '') });
    const end = h('footer', { class: 'wk-end', 'aria-label': 'About this page' });
    const art = h('article', { class: 'wk-article' + (lead ? ' is-lead' : ''), 'aria-label': lead ? title : null }, head, lead ? null : tipNode(), page.large ? largeNotice(page, R) : null, media.hero(page), prose, end);
    renders.set(art, R);
    return {
      node: art,
      start(done) {
        renderBlocks(blocks, R, prose, () => {
          fill(end, endMatter(page, R, lead));
          if (R.palBtn) {
            const n = R.pal.size;
            R.palBtn.lastChild.textContent = 'Open palette (' + plural(n, 'colour', 'colours') + ')';
          }
          done();
        });
      },
    };
  }
  /**
   * A page too large for Home to show (`large`), in place of its body: what Home says of it (its size and Home's limit),
   * then how to read it now: its file in the game's folder, to open in the owner's editor (Copy path), or the ask Home's
   * words name, to split it. Outside the prose: its words are no part of the page to ask about.
   */
  function largeNotice(page, R) {
    const file = 'pixelriver/wiki/' + page.path;
    const pathEl = h('code', { class: 'code wk-lgpath', text: file });
    const copyLabel = h('span', { text: 'Copy path' });
    const copy = h('button', { type: 'button', class: 'btn btn-sm wk-lgcopy', 'data-fk': 'large-copy' }, ic('copy', 14), copyLabel);
    copy.addEventListener('click', () => copyText(file, pathEl, copyLabel, 'Copy path', 'the path'));
    const split = h('button', { type: 'button', class: 'btn btn-sm', 'data-fk': 'large-split' }, ic('pen', 14), 'Ask your agent to split it');
    split.addEventListener('click', () => ask.open({ page: page.path, kind: 'change', words: 'Please split this page into smaller pages.', from: 'page', opener: split }));
    return h('section', { class: 'notice warn has-ic wk-large', 'aria-label': 'Too large to show here' }, ic('file', 16),
      page.blocks.map((b) => (b.t === 'p' ? h('p', { class: 'wk-lgwhat' }, inl(b.c, R)) : null)),
      h('p', { class: 'wk-lghow', text: 'To read it now, open this file in your editor:' }),
      h('div', { class: 'wk-lgfile' }, pathEl, copy),
      h('div', { class: 'wk-lgact' }, split));
  }
  /**
   * The body's blocks into `prose`: the first ones at once, the rest in idle chunks; each block's notes go right after
   * it, and the palette's button after the first block with four colours or more. `done` once all are in.
   */
  function renderBlocks(blocks, R, prose, done) {
    const job = ++S.job;
    let i = 0;
    const step = (n) => {
      const frag = document.createDocumentFragment();
      const end = Math.min(blocks.length, i + n);
      for (; i < end; i++) {
        R.sw = 0;
        const node = block(blocks[i], R);
        if (node) frag.append(node);
        for (const id of R.sides.splice(0)) {
          R.placed.add(id);
          frag.append(sideNote(id, R));
        }
        if (!R.palBtn && R.sw >= 4) {
          R.palBtn = h('button', { type: 'button', class: 'linkbtn wk-palbtn', 'data-fk': 'palette' }, ic('swatch', 16), h('span', { text: 'Open palette' }));
          const btn = R.palBtn;
          btn.addEventListener('click', () => media.lookCloser({ palette: [...R.pal].map(([hex, label]) => ({ hex: '#' + hex, label })) }, btn));
          frag.append(btn);
        }
      }
      prose.append(frag);
    };
    step(FIRST_BLOCKS);
    if (i >= blocks.length) return done();
    const idle = typeof window.requestIdleCallback === 'function' ? (fn) => window.requestIdleCallback(fn, { timeout: 200 }) : (fn) => setTimeout(fn, 16);
    const more = () => {
      if (job !== S.job || !S.open) return;
      step(CHUNK);
      if (i < blocks.length) idle(more);
      else done();
    };
    idle(more);
  }
  /** A footnote beside its block: placed in the margin at W (the asking module's margin pass), hidden below. */
  function sideNote(id, R) {
    const n = R.nums.get(id);
    return h('aside', { class: 'wk-side', id: 'wk-side-' + id, 'aria-label': 'Note ' + n }, h('span', { class: 'wk-sidenum', 'aria-hidden': 'true', text: String(n) }), h('div', { class: 'wk-sidebody' }, R.notes.get(id).map((c) => block(c, R))));
  }
  /** The end matter: notes (below W), sources, tags, the pages that link here, the finished requests, the folder's neighbours, the ask. */
  function endMatter(page, R, lead) {
    const dir = dirOf(page.path);
    const order = pagesIn(dir);
    const at = order.findIndex((p) => p.path === page.path);
    const prev = at > 0 ? order[at - 1] : null;
    const next = at >= 0 && at + 1 < order.length ? order[at + 1] : null;
    const folder = dirTitle(dir);
    const notes = [...R.nums.keys()].filter((id) => R.notes.has(id));
    const sec = (id, title, kids) => h('section', { class: 'wk-endsec', 'aria-labelledby': 'wk-end-' + id }, h('h2', { class: 'wk-endh', id: 'wk-end-' + id, text: title }), kids);
    const links = page.backlinks.filter((l) => l.path !== page.path);
    const bl = (l) => {
      const x = entryOf(l.path);
      // a card that shows the page's description has no peek: it would say the same again over the cards beside it
      return h('li', null, h('a', { class: 'wk-blink', href: pageHref(l.path, null), 'data-peek': x && x.description ? null : l.path }, h('b', { text: titleOf(l.path) }), x && x.description ? h('span', { text: x.description }) : null));
    };
    const blList = h('ul', { class: 'wk-blinks' }, links.slice(0, 12).map(bl));
    const blMore = links.length > 12 ? h('button', { type: 'button', class: 'linkbtn wk-more', text: 'Show all ' + links.length }) : null;
    if (blMore) {
      blMore.addEventListener('click', () => {
        fill(blList, links.map(bl));
        blMore.remove();
        relayout();
      });
    }
    const askEnd = h('button', { type: 'button', class: 'btn', 'data-fk': 'ask-end' }, ic('pen', 14), 'Ask your agent');
    askEnd.addEventListener('click', () => ask.open({ page: page.path, kind: 'change', from: 'page', opener: askEnd }));
    R.noIds = true;
    const noteList = notes.length ? sec('notes', 'Notes', h('ol', { class: 'wk-notes' }, notes.map((id) => h('li', { id: 'wk-note-' + id }, h('div', { class: 'wk-notebody' }, R.notes.get(id).map((c) => block(c, R))), h('button', { type: 'button', class: 'linkbtn wk-back', 'data-back': id }, ic('up', 12), 'Back to the text'))))) : null;
    R.noIds = false;
    return [
      noteList ? h('div', { class: 'wk-endnotes' }, noteList) : null,
      page.sources.length ? sec('src', 'Where this comes from', h('ul', { class: 'wk-sources' }, page.sources.map((s) => sourceRow(page, s)))) : null,
      page.tags.length && !lead ? sec('tags', 'Tags', h('ul', { class: 'wk-tags' }, page.tags.map((t) => h('li', { class: 'wk-tag', text: t })))) : null,
      links.length ? sec('links', 'Pages that link here', [blList, blMore]) : null,
      ask.endMatter(page),
      !lead && (prev || next) ? h('nav', { class: 'wk-pn', 'aria-label': 'Pages in ' + folder },
        prev ? h('a', { class: 'wk-pnl', href: pageHref(prev.path, null) }, h('span', { class: 'eyebrow' }, ic('left', 12), 'Previous in ' + folder), h('b', { text: titleOf(prev.path) })) : h('span'),
        next ? h('a', { class: 'wk-pnr', href: pageHref(next.path, null) }, h('span', { class: 'eyebrow' }, 'Next in ' + folder, ic('right', 12)), h('b', { text: titleOf(next.path) })) : h('span')) : null,
      h('div', { class: 'wk-askcard' }, h('span', { class: 'wk-askic', 'aria-hidden': 'true' }, ic('message', 18)), h('p', { text: 'Something wrong or missing here?' }), askEnd),
    ];
  }
  /**
   * Where a source is, as a path from the game's folder (the wiki is its `pixelriver/wiki/`), from the resource the
   * page names (relative to the page's folder; `/` starts at the wiki's root); null when it names no file (a session,
   * a web address) or climbs out of the game's folder.
   */
  function sourcePath(page, label) {
    if (!label || /\s/.test(label) || /^[a-z][a-z0-9+.-]*:/i.test(label)) return null;
    if (!label.includes('/') && !/\.[a-z0-9]{1,8}$/i.test(label)) return null;
    const at = label.startsWith('/') ? ['pixelriver', 'wiki'] : ['pixelriver', 'wiki', ...dirOf(page.path).split('/').filter(Boolean)];
    for (const part of label.split('/')) {
      if (!part || part === '.') continue;
      if (part !== '..') at.push(part);
      else if (!at.pop()) return null;
    }
    return at.length ? at.join('/') : null;
  }
  /**
   * A source in the end matter: its title, then where it is: a page of this wiki (a link with its peek), a picture
   * this page shows (Look closer; a provenance record names the file it tells of), another file of the game named from
   * the game's folder, a web address, or the words as written (the session that brought it).
   */
  function sourceRow(page, s) {
    const at = sourcePath(page, s.label);
    let where = null;
    if (at && at.startsWith('pixelriver/wiki/')) {
      const rel = at.slice('pixelriver/wiki/'.length);
      const md = /\.md$/i.test(rel) ? rel : rel + '.md';
      if (entryOf(md)) where = h('a', { class: 'wk-a', href: pageHref(md, null), 'data-peek': md, text: titleOf(md) });
    }
    if (!where && at) {
      const prov = /^pixelriver\/provenance\/(.+)\.json$/i.exec(at);
      const file = prov ? prov[1] : at;
      const m = page.media.find((x) => x.kind === 'image' && x.name === baseOf(file));
      if (m) {
        where = h('button', { type: 'button', class: 'linkbtn wk-srcfile', title: 'Look closer' }, ic('image', 12), file);
        const b = where;
        b.addEventListener('click', () => media.lookCloser({ media: m.id }, b));
      } else where = h('span', { class: 'code wk-file', title: "A file in your game's folder" }, ic('file', 12), file);
    }
    if (!where && s.label) where = /^https?:/i.test(s.label) ? linkNode({ url: s.label }, [s.label], null) : h('span', { class: 'wk-srcnote', text: s.label });
    return h('li', null, h('b', { text: s.title || s.id }), where ? [h('span', { class: 'wk-sep', 'aria-hidden': 'true', text: ' · ' }), where] : null);
  }
  /** The first-visit tip (once per viewer, until Got it). */
  function tipNode() {
    if (store.get('tip')) return null;
    const box = h('div', { class: 'callout c-info wk-tip', role: 'note' }, ic('sparkle', 16), h('p', { text: 'Tip: select any words, or point at a part of a page, to ask your agent to change it.' }));
    const got = h('button', { type: 'button', class: 'btn btn-sm', text: 'Got it' });
    got.addEventListener('click', () => {
      store.set('tip', true);
      box.remove();
      relayout();
      const h1 = el && el.content.querySelector('h1');
      if (h1) h1.focus({ preventScroll: true });
    });
    box.append(got);
    return box;
  }

  // ------------------------------------------------------------------------------------------- the cover and openers
  /** The cover: since the last visit, the masthead, the hero, contents and lately, the tip, then game.md as the lead. */
  function coverView(front) {
    const I = S.index;
    const latest = I.pages.slice().sort(newest)[0];
    const hero = front ? media.coverHero(front) : null;
    const lead = front ? articleView(front, true) : null;
    const node = h('div', { class: 'wk-cover' },
      sinceBand(),
      h('header', { class: 'wk-mast wk-span' },
        h('p', { class: 'eyebrow', text: 'The wiki' }),
        h('h1', { class: 'wk-mast-t', tabindex: '-1', text: I.game.title }),
        front && front.description ? h('p', { class: 'wk-mast-dek', text: front.description }) : null,
        h('p', { class: 'wk-mast-facts', text: plural(I.pages.length, 'page', 'pages') + (latest ? ' · changed ' + ago(latest.updated) : '') })),
      hero ? h('div', { class: 'wk-coverhero' }, hero) : null,
      h('div', { class: 'wk-cols wk-span' }, contentsPart(), h('div', { class: 'wk-latecol' }, latelyPart(), requestsPart())),
      tipNode(),
      lead ? [h('div', { class: 'wk-rule', role: 'separator' }, h('span', { class: 'eyebrow', text: 'The game' })), lead.node] : null);
    return { node, start: lead ? (done) => lead.start(done) : null, article: lead ? lead.node : null };
  }
  /** "Since your last visit": pages changed, requests done, questions waiting (only parts that count, only after a first visit). */
  function sinceBand() {
    const at = Date.parse(S.lastVisit || '');
    if (!Number.isFinite(at)) return null;
    const changed = S.index.pages.filter((p) => Date.parse(p.updated) > at).length;
    const done = reqs().filter((r) => (r.status === 'fixed' || r.status === 'wontfix') && movedAt(r) > at).length;
    const q = questions();
    const parts = [];
    const part = (text, run) => {
      const b = h('button', { type: 'button', class: 'wk-sincebtn' }, h('b', { text }));
      b.addEventListener('click', () => run(b));
      return b;
    };
    if (changed) parts.push(part(plural(changed, 'page changed', 'pages changed'), () => {
      const lately = document.getElementById('wk-lately');
      if (lately) {
        lately.scrollIntoView({ block: 'start' });
        focusHere(lately);
      }
    }));
    if (done) parts.push(part(plural(done, 'request done', 'requests done'), () => ask.openRequests({ scope: 'all', group: 'done' })));
    if (q.length) parts.push(part(plural(q.length, 'question for you', 'questions for you'), () => ask.openRequests({ scope: 'all', n: q[0].n, answer: true })));
    if (!parts.length) return null;
    return h('div', { class: 'wk-since wk-span' }, ic('history', 16), h('p', null, 'Since your last visit: ', parts.map((p, i) => [i ? h('span', { class: 'wk-sep', 'aria-hidden': 'true', text: '·' }) : null, p])));
  }
  /** The cover's contents: the game's own pages, then one entry per folder in story order. */
  function contentsPart() {
    const rootPages = pagesIn('').filter((p) => p.path !== S.index.front);
    const entries = [];
    if (rootPages.length) entries.push({ dir: '', title: 'The game', n: rootPages.length, pages: rootPages });
    for (const d of topDirs()) {
      const all = pagesUnder(d.path);
      if (all.length) entries.push({ dir: d.path, title: d.title, n: all.length, pages: isDecisions(d.path) ? all.slice().sort(newest) : all });
    }
    return h('section', { class: 'wk-contents', 'aria-labelledby': 'wk-contents-h' },
      h('h2', { class: 'wk-sech', id: 'wk-contents-h', text: 'Contents' }),
      h('ul', { class: 'wk-entries' }, entries.map((x, i) => {
        const more = x.n - Math.min(3, x.pages.length);
        return h('li', { class: 'wk-entry', style: '--i:' + Math.min(i, 12) },
          x.dir ? h('a', { class: 'wk-entry-h', href: dirHref(x.dir) }, h('span', { class: 'wk-entry-t', text: x.title }), h('span', { class: 'wk-entry-n', text: String(x.n) }))
            : h('p', { class: 'wk-entry-h' }, h('span', { class: 'wk-entry-t', text: x.title }), h('span', { class: 'wk-entry-n', text: String(x.n) })),
          h('p', { class: 'wk-entry-l' }, x.pages.slice(0, 3).map((p, k) => [k ? h('span', { class: 'wk-sep', 'aria-hidden': 'true', text: '·' }) : null, h('a', { href: pageHref(p.path, null), 'data-peek': p.path, text: titleOf(p.path) })]),
            more > 0 && x.dir ? [h('span', { class: 'wk-sep', 'aria-hidden': 'true', text: '·' }), h('a', { class: 'wk-entry-more', href: dirHref(x.dir), text: '+' + more + ' more' })] : null));
      })));
  }
  function latelyPart() {
    const I = S.index;
    const changed = I.pages.slice().sort(newest).slice(0, 5);
    return h('section', { class: 'wk-lately', id: 'wk-lately', 'aria-labelledby': 'wk-lately-h' },
      h('h2', { class: 'wk-sech', id: 'wk-lately-h', text: 'Lately' }),
      I.recent.length ? [
        // the log's link reads as one: the link's colour and a chevron (a finger's reach on a touch screen, WIKI_CSS)
        h('h3', { class: 'eyebrow wk-subh' }, entryOf('log.md') ? h('a', { href: pageHref('log.md', null) }, 'What happened', ic('right', 12)) : 'What happened'),
        h('ol', { class: 'wk-happened' }, I.recent.slice(0, 5).map((r) => h('li', null, h('span', { class: 'pill', text: r.kind || 'Note' }), h('span', { class: 'wk-hap-t', text: r.text }), h('span', { class: 'wk-hap-d', text: shortDay(r.date) })))),
      ] : null,
      h('h3', { class: 'eyebrow wk-subh', text: 'Pages changed' }),
      h('ul', { class: 'wk-changed' }, changed.map((p) => h('li', null, h('a', { href: pageHref(p.path, null), 'data-peek': p.path, text: titleOf(p.path) }), h('span', { text: ago(p.updated) })))));
  }
  /** The cover's requests: the questions first, then the rest with the agent, then See all (only while some are open). */
  function requestsPart() {
    const open = openReqs();
    if (!open.length) return null;
    const q = open.filter((r) => r.status === 'question');
    const rest = open.filter((r) => r.status !== 'question');
    const row = (r) => {
      const s = STATUS[r.status] || STATUS.sent;
      const b = h('button', { type: 'button', class: 'wk-creq', 'data-fk': 'creq-' + r.n }, h('span', { class: 'num', text: String(r.n) }), h('span', { class: 'st s-' + r.status }, ic(s[1], 12), s[0]), h('span', { class: 'wk-creq-w', text: r.words || r.quote || (r.items[0] && r.items[0].text) || (r.subject ? r.subject.file : '') || 'Your request' }), h('span', { class: 'wk-creq-p', text: r.pageTitle || 'The whole wiki' }));
      b.addEventListener('click', () => ask.openRequests({ scope: 'all', n: r.n, answer: r.status === 'question' }));
      return h('li', null, b);
    };
    const all = h('button', { type: 'button', class: 'linkbtn', 'data-fk': 'creq-all' }, 'See all', ic('right', 14));
    all.addEventListener('click', () => ask.openRequests({ scope: 'all' }));
    return h('section', { class: 'wk-creqs', 'aria-labelledby': 'wk-creqs-h' },
      h('h2', { class: 'wk-sech', id: 'wk-creqs-h', text: 'Your requests' }),
      q.length ? [h('h3', { class: 'eyebrow wk-subh is-q', text: 'needs your answer' }), h('ul', { class: 'wk-creqlist' }, q.slice(0, 4).map(row))] : null,
      rest.length ? [h('h3', { class: 'eyebrow wk-subh', text: 'with your agent' }), h('ul', { class: 'wk-creqlist' }, rest.slice(0, 4).map(row))] : null,
      all);
  }
  /** A folder's opener: its head (with A–Z · Newest, and Wall · List for asset folders), then its subfolders and pages. */
  function openerView(dir) {
    const I = S.index;
    const d = I.dirs.find((x) => x.path === dir);
    const title = d ? d.title : pretty(baseOf(dir));
    const pages = I.pages.filter((p) => dirOf(p.path) === dir);
    const subs = subDirs(dir);
    const wallable = pages.length > 0 && pages.filter((p) => /^asset/i.test(p.type || '')).length * 2 > pages.length;
    const wall = wallable && store.get('wall:' + dir) !== false;
    const kept = store.get('sort:' + dir);
    const sort = kept === 'az' || kept === 'new' ? kept : isDecisions(dir) ? 'new' : 'az';
    const sorted = pages.slice().sort(sort === 'new' ? newest : byTitle);
    const seg = (label, opts, on, pick) => h('div', { class: 'seg', role: 'group', 'aria-label': label }, opts.map(([id, word]) => {
      const b = h('button', { type: 'button', class: 'seg-btn', 'aria-pressed': String(on === id), 'data-fk': 'seg-' + label + '-' + id, text: word });
      b.addEventListener('click', () => pick(id));
      return b;
    }));
    const head = h('header', { class: 'wk-ohead' },
      h('p', { class: 'eyebrow' }, dir.includes('/') ? h('a', { href: dirHref(dirOf(dir)) }, dirTitle(dirOf(dir)), ' ›') : 'Section'),
      h('h1', { class: 'wk-title', tabindex: '-1', text: title }),
      h('div', { class: 'wk-otools' },
        h('p', { class: 'wk-ocount', text: plural(pages.length + subs.reduce((n, s) => n + pagesUnder(s.path).length, 0), 'page', 'pages') }),
        pages.length > 1 ? seg('Order', [['az', 'A–Z'], ['new', 'Newest']], sort, (id) => { store.set('sort:' + dir, id); draw(true); }) : null,
        wallable ? seg('View', [['wall', 'Wall'], ['list', 'List']], wall ? 'wall' : 'list', (id) => { store.set('wall:' + dir, id === 'wall'); draw(true); }) : null));
    if (!pages.length && !subs.length) return h('div', { class: 'wk-opener' }, head, emptyFolder());
    const entry = (p, i) => {
      const meta = [ago(p.updated), p.status === 'draft' ? h('span', { class: 'wk-mk', text: 'draft' }) : null, p.large ? h('span', { class: 'wk-mk wk-mk-large' }, 'too large to show here', h('span', { 'aria-hidden': 'true', text: ' · ' }), p.size) : null, p.media ? h('span', { class: 'wk-omedia' }, ic('image', 12), String(p.media), sr(p.media === 1 ? ' picture or file' : ' pictures and files')) : null, p.requests ? h('span', { class: 'num' }, h('span', { 'aria-hidden': 'true', text: String(p.requests) }), sr(plural(p.requests, 'open request', 'open requests'))) : null];
      return h('li', { class: 'wk-entry wk-oentry' + (p.status === 'deprecated' ? ' is-old' : ''), style: '--i:' + Math.min(i, 12) },
        h('a', { class: 'wk-oe-t', href: pageHref(p.path, null), 'data-fk': 'oe-' + p.path, text: titleOf(p.path) }),
        p.description ? h('p', { class: 'wk-oe-d', text: p.description }) : null,
        h('p', { class: 'wk-oe-m' }, meta.filter(Boolean).map((m, k) => [k ? h('span', { class: 'wk-sep', 'aria-hidden': 'true', text: '·' }) : null, m])));
    };
    let body;
    if (wall) body = h('div', { class: 'wk-span wk-wallbox' }, media.wall(dir, sorted));
    else if (sort === 'new' && isDecisions(dir)) {
      const months = [];
      for (const p of sorted) {
        const m = new Date(Date.parse(p.updated) || 0).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
        if (!months.length || months[months.length - 1][0] !== m) months.push([m, []]);
        months[months.length - 1][1].push(p);
      }
      let i = 0;
      body = months.map(([m, list]) => h('section', { class: 'wk-month' }, h('h2', { class: 'wk-monthh', text: m }), h('ul', { class: 'wk-oentries' }, list.map((p) => entry(p, i++)))));
    } else body = h('ul', { class: 'wk-oentries' }, sorted.map(entry));
    return h('div', { class: 'wk-opener' }, head,
      subs.length ? h('ul', { class: 'wk-osubs' }, subs.map((s, i) => h('li', { class: 'wk-entry', style: '--i:' + Math.min(i, 12) }, h('a', { class: 'wk-osub', href: dirHref(s.path) }, ic('folder', 18), h('b', { text: s.title }), h('span', { text: plural(pagesUnder(s.path).length, 'page', 'pages') }))))) : null,
      body);
  }
  function emptyFolder() {
    const back = h('a', { class: 'btn', href: dirHref('') }, ic('left', 14), 'Back to the front page');
    return h('div', { class: 'wk-empty' }, ic('folder', 28), h('p', { text: 'Nothing in this section yet.' }), back);
  }
  /** A page not written yet: its name, the pages that link to it, and the ask to write it. */
  function missingView(m) {
    const rel = /\.md$/i.test(m.path) ? m.path : m.path + '.md';
    const write = h('button', { type: 'button', class: 'btn wk-cta' + (layers.has('compose') ? '' : ' btn-primary'), 'data-fk': 'write' }, ic('pen', 14), 'Ask your agent to write it');
    write.addEventListener('click', () => ask.open({ page: rel, kind: 'add', words: 'Please write this page.', from: 'missing-page', opener: write }));
    const back = h('button', { type: 'button', class: 'btn btn-quiet', 'data-fk': 'back' }, ic('left', 14), 'Back');
    // back to the wiki's page this one was opened from (the entry before it); opened anywhere else (another part of
    // Home, another site, the tab's first entry) the wiki's front page: the browser's Back would leave the wiki or do
    // nothing
    back.addEventListener('click', () => {
      const st = histState();
      if (st && st.wk === S.entry && typeof st.wkb === 'string' && st.wkb) window.history.back();
      else goTo(dirHref(''));
    });
    const dir = dirOf(rel);
    return h('div', { class: 'wk-missing-page' },
      dir ? h('a', { class: 'eyebrow wk-crumb', href: dirHref(dir) }, dirTitle(dir), h('span', { 'aria-hidden': 'true', text: ' ›' })) : null,
      h('h1', { class: 'wk-title', tabindex: '-1', text: m.title || pretty(baseOf(rel)) }),
      h('p', { class: 'wk-notyet' }, ic('pen', 12), 'Not written yet'),
      h('p', { class: 'wk-dek', text: "This page isn't written yet." }),
      m.linkedFrom.length ? h('section', { class: 'wk-linkedfrom', 'aria-labelledby': 'wk-lf-h' }, h('h2', { class: 'eyebrow', id: 'wk-lf-h', text: 'Linked from' }), h('ul', { class: 'wk-blinks' }, m.linkedFrom.map((l) => h('li', null, h('a', { class: 'wk-blink', href: pageHref(l.path, null), 'data-peek': l.path }, h('b', { text: l.title })))))) : null,
      h('div', { class: 'wk-actions' }, write, back));
  }
  function troubleView(kind) {
    if (kind === 'no-wiki') {
      const start = h('button', { type: 'button', class: 'btn btn-lg wk-cta' + (layers.has('compose') ? '' : ' btn-primary'), 'data-fk': 'start' }, ic('pen', 14), 'Ask your agent to start it');
      start.addEventListener('click', () => ask.open({ page: '', kind: 'add', words: 'Please start the wiki.', from: 'wiki', opener: start }));
      const home = h('button', { type: 'button', class: 'btn btn-lg', 'data-fk': 'home' }, ic('left', 14), 'Back to Home');
      home.addEventListener('click', () => env.home());
      return h('div', { class: 'closing k-closed wk-closing' }, h('div', { class: 'closing-icon' }, ic('book', 26)), h('h1', { tabindex: '-1', text: 'This game has no wiki yet' }), h('p', { class: 'closing-lead', text: 'Your agent writes it while it plans and builds the game with you.' }), h('div', { class: 'closing-actions' }, start, home));
    }
    return errorNotice('The wiki couldn\'t be read', 'Something on this computer is keeping PixelRiver out of the wiki folder. Your agent can look into it.', true);
  }
  function errorNotice(title, text, asH1) {
    const again = h('button', { type: 'button', class: 'btn btn-sm', 'data-fk': 'again' }, ic('refresh', 14), 'Try again');
    again.addEventListener('click', () => {
      S.failed = '';
      S.trouble = null;
      draw();
      poll();
    });
    return h('div', { class: 'notice err has-ic wk-err', role: 'alert' }, ic('alert-circle', 16), h(asH1 ? 'h1' : 'p', { class: 'notice-title', tabindex: '-1', text: title }), text ? h('p', { text }) : null, h('p', { class: 'wk-errfix' }, again));
  }
  /** The first load: grey bars where the page's parts will be (static under reduced motion). */
  const skeleton = () => h('div', { class: 'wk-skel', 'aria-hidden': 'true' }, h('i', { class: 's-eye' }), h('i', { class: 's-title' }), h('i', { class: 's-dek' }), h('i', { class: 's-dek s-short' }), [1, 2, 3, 4, 5, 6].map((n) => h('i', { class: 's-line' + (n === 6 ? ' s-short' : '') })));

  // ------------------------------------------------------------------------------------------- the nav
  /** The page the nav marks as current: the page on show, the cover's lead. */
  const currentRel = () => (S.view === 'page' ? S.viewPath : S.view === 'cover' && S.index ? S.index.front : target().kind === 'page' ? target().rel : null);
  /** A group is open: the viewer's choice, else its default. */
  const isOpenGroup = (key, dflt) => {
    const v = store.get('open:' + key);
    return typeof v === 'boolean' ? v : dflt;
  };
  function navView() {
    // loading lines while the first answer is on its way; a wiki that is not there (or cannot be read) lists nothing
    if (!S.index) return S.trouble ? null : h('div', { class: 'wk-skel wk-navskel', 'aria-hidden': 'true' }, [1, 2, 3, 4, 5, 6, 7].map(() => h('i', { class: 's-line' })));
    const q = S.navQ.trim();
    if (q) return findView(q);
    const current = currentRel();
    const curDir = current ? dirOf(current) : target().kind === 'folder' ? target().rel : null;
    const holds = (dir) => curDir !== null && (curDir === dir || curDir.startsWith(dir + '/'));
    const recent = S.index.pages.slice().sort(newest).slice(0, 5);
    return [
      group('~recent', 'Recently changed', null, isOpenGroup('~recent', true), () => recent.map((p) => navRow(p, current, true))),
      group('', 'The game', null, isOpenGroup('', true) || holds(''), () => pagesIn('').map((p) => navRow(p, current, false))),
      topDirs().map((d) => group(d.path, d.title, pagesUnder(d.path).length, holds(d.path) || isOpenGroup(d.path, false), () => folderRows(d.path, current, holds))),
    ];
  }
  /** A folder's rows: its subfolders (one step down), its pages (a big folder: the newest 8 and See all). */
  function folderRows(dir, current, holds) {
    const pages = pagesIn(dir);
    const big = pages.length > 20;
    let shown = big ? pages.slice().sort(newest).slice(0, 8) : pages;
    if (big && current && dirOf(current) === dir && !shown.some((p) => p.path === current)) shown = [...shown, pages.find((p) => p.path === current)].filter(Boolean);
    return [
      subDirs(dir).map((s) => h('li', { class: 'wk-sub' }, group(s.path, s.title, pagesUnder(s.path).length, holds(s.path) || isOpenGroup(s.path, false), () => folderRows(s.path, current, holds), true))),
      shown.map((p) => navRow(p, current, false)),
      big ? h('li', null, h('a', { class: 'wk-navmore', href: dirHref(dir) }, 'See all ' + pages.length, ic('right', 12))) : null,
    ];
  }
  /** A fold of the nav: its head (a disclosure with the count) and, when open, its rows. */
  function group(key, title, n, open, rows, sub) {
    const btn = h('button', { type: 'button', class: 'wk-ngh' + (sub ? ' is-sub' : ''), 'aria-expanded': String(open), 'aria-label': n ? title + ', ' + plural(n, 'page', 'pages') : null, 'data-fk': 'ng-' + key },
      sub ? ic('folder', 13, 'wk-ngi') : null, h('span', { class: 'wk-ngt', text: title }), n ? h('span', { class: 'wk-ngn', text: String(n) }) : null, ic('chev', 14, 'chev'));
    btn.addEventListener('click', () => {
      store.set('open:' + key, !open);
      drawNav(true);
    });
    return h(sub ? 'div' : 'section', { class: 'wk-ng' }, btn, open ? h('ul', { class: 'wk-nrows' }, rows()) : null);
  }
  /** A page's row: its title and its markers (each with words for a screen reader); the current one unfolds its outline. */
  function navRow(p, current, time) {
    const here = p.path === current && !time;
    const marks = [];
    // the row's name: its title and its markers' words, one comma apart ("Plan, 1 open request")
    const words = [titleOf(p.path)];
    const mark = (node, said) => {
      marks.push(node);
      words.push(said);
    };
    if (time) mark(h('span', { class: 'wk-ntime', text: ago(p.updated).replace(/ ago$/, '') }), ago(p.updated));
    if (p.status === 'draft') mark(h('span', { class: 'wk-mk', text: 'draft' }), 'draft');
    // a page too large to show: its size as its page says it (the index's `size`)
    if (p.large) mark(h('span', { class: 'wk-mk wk-mk-large', text: 'too large · ' + p.size }), 'too large to show here (' + p.size + ')');
    if (askedOn(p.path)) mark(h('span', { class: 'wk-qdot' }, h('span', { 'aria-hidden': 'true', text: '?' }), sr('your agent has a question')), 'your agent has a question');
    if (p.requests) mark(h('span', { class: 'num wk-nnum' }, h('span', { 'aria-hidden': 'true', text: String(p.requests) }), sr(plural(p.requests, 'open request', 'open requests'))), plural(p.requests, 'open request', 'open requests'));
    if (p.path !== current && changedSince(p)) mark(h('span', { class: 'wk-new' }, sr('changed since you last read')), 'changed since you last read');
    if (p.status === 'deprecated') mark(sr('out of date'), 'out of date');
    return h('li', null,
      h('a', { class: 'wk-navrow' + (p.status === 'deprecated' ? ' is-old' : ''), href: pageHref(p.path, null), 'aria-label': words.length > 1 ? words.join(', ') : null, 'aria-current': here ? 'page' : null, 'data-fk': 'nav-' + (time ? 'r-' : '') + p.path, 'data-path': p.path }, h('span', { class: 'wk-nt', text: titleOf(p.path) }), marks.length ? h('span', { class: 'wk-nm' }, marks) : null),
      here ? outlineNode(true) : null);
  }
  /** The page's outline (its levels 2 and 3), with the reading line and the heading in view. */
  function outlineNode(inNav) {
    const page = S.page && S.page.path === currentRel() ? S.page : null;
    if (!page) return null;
    const toc = page.toc.filter((t) => t.level === 2 || t.level === 3);
    if (!toc.length) return null;
    return h('ol', { class: 'wk-outline' + (inNav ? '' : ' is-alone'), 'aria-label': 'On this page' }, toc.map((t) => {
      const a = h('a', { class: 'l' + t.level, href: pageHref(page.path, t.slug), 'data-slug': t.slug, text: t.text });
      a.addEventListener('click', (ev) => {
        ev.preventDefault();
        closeOwnLayers();
        goHeading(t.slug, true);
      });
      return h('li', null, a);
    }));
  }
  /** The nav's filter results: pages by title, then words, then tags; none: a way to search the text instead. */
  function findView(q) {
    const hits = matchPages(q).slice(0, 30);
    if (!hits.length) {
      const b = h('button', { type: 'button', class: 'linkbtn', 'data-fk': 'find-text' }, ic('search', 14), 'Search the text instead');
      b.addEventListener('click', () => openSearch(q));
      return h('div', { class: 'wk-nomatch' }, h('p', { text: 'No page called "' + q + '".' }), b);
    }
    return h('ul', { class: 'wk-nrows wk-findrows', 'aria-label': 'Pages found' }, hits.map((p) => navRow(p, currentRel(), false)));
  }
  /** Pages for a query: the title first (its start best), then the description, then the tags. */
  function matchPages(q) {
    if (!S.index) return [];
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const score = (p) => {
      const t = titleOf(p.path).toLowerCase();
      const d = (p.description || '').toLowerCase();
      const g = p.tags.join(' ').toLowerCase();
      if (words.every((w) => t.includes(w))) return t.startsWith(words[0]) ? 0 : 1;
      if (words.every((w) => t.includes(w) || d.includes(w))) return 2;
      if (words.every((w) => t.includes(w) || d.includes(w) || g.includes(w))) return 3;
      return -1;
    };
    return S.index.pages.map((p) => [score(p), p]).filter(([s]) => s >= 0).sort((a, b) => a[0] - b[0] || byTitle(a[1], b[1])).map(([, p]) => p);
  }
  function drawNav(force) {
    if (!el) return;
    const page = S.page && S.page.path === currentRel() ? S.page : null;
    const key = [S.index && S.index.version, currentRel(), page && page.toc, S.navQ, S.view, S.viewPath];
    if (part('nav', key, el.navList, () => navView(), force)) placeNavBar(false);
  }
  /** The current row's bar slides to its row (it appears in place the first time). */
  function placeNavBar(slide) {
    if (!el) return;
    const row = el.navList.querySelector('a.wk-navrow[aria-current="page"]');
    const bar = el.navBar;
    if (!row || !row.offsetParent) {
      bar.classList.remove('on');
      return;
    }
    const was = bar.classList.contains('on');
    bar.classList.toggle('is-slide', was || Boolean(slide));
    bar.style.transform = 'translateY(' + row.offsetTop + 'px)';
    bar.style.height = row.offsetHeight + 'px';
    bar.classList.add('on');
  }
  /**
   * The current page's row in the nav's own view, clear of the fade over the dock (its scroll padding): on a move, and
   * when the nav's foot grows (the dock came). The nav scrolls by itself: the document never moves for it.
   */
  function showNavRow() {
    if (!el) return;
    const row = el.navList.querySelector('a.wk-navrow[aria-current="page"]');
    const sc = el.navScroll;
    if (!row || !row.offsetParent || !sc.clientHeight) return;
    const cs = getComputedStyle(sc);
    const top = sc.getBoundingClientRect().top + (parseFloat(cs.scrollPaddingTop) || 0);
    const bottom = sc.getBoundingClientRect().bottom - (parseFloat(cs.scrollPaddingBottom) || 0);
    const r = row.getBoundingClientRect();
    if (r.bottom > bottom) sc.scrollTop += Math.min(r.bottom - bottom, r.top - top);
    else if (r.top < top) sc.scrollTop -= top - r.top;
  }
  function setFolded(folded) {
    S.folded = folded;
    store.set('nav', folded ? 'folded' : 'open');
    applyFold();
    say(folded ? 'Pages hidden.' : 'Pages shown.');
    const l = { size: S.size, folded: ctxFolded() };
    media.onLayout(l);
    ask.onLayout(l);
    relayout();
    if (!folded) el.find.focus();
    else el.stripShow.focus();
  }
  const ctxFolded = () => S.folded && (S.size === 'W' || S.size === 'L');
  function applyFold() {
    if (!el) return;
    const on = ctxFolded();
    el.hosts.nav.classList.toggle('is-folded', on);
    el.layout.classList.toggle('is-folded', on);
  }

  // ------------------------------------------------------------------------------------------- the bar
  /** The bar's live parts: the where (the page title once its heading scrolled away), Reconnecting…, the requests. */
  function drawBar() {
    if (!el) return;
    const title = S.index ? S.index.game.title : env.title();
    el.gameTitle.textContent = title;
    const where = S.stuck && S.title ? S.title : 'Wiki';
    const n = openReqs().length;
    const q = questions().length;
    const toc = S.page && S.view === 'page' ? S.page.toc.some((t) => t.level === 2 || t.level === 3) : false;
    // a failed ask with Home still on: reconnecting (once Home is off, its band says so instead)
    const recon = S.fails > 0 && !env.off();
    const key = JSON.stringify([title, where, recon, n, q, toc]);
    if (key === S.barKey) return;
    S.barKey = key;
    fill(el.where, h('span', { class: 'wk-wt', text: where }), recon ? h('span', { class: 'wk-recon' }, h('i', { 'aria-hidden': 'true' }), 'Reconnecting…') : null);
    // the page's title gives way before the game's (WIKI_CSS), and goes when it cannot show a word (fitWhere)
    el.where.classList.toggle('is-page', where !== 'Wiki' || recon);
    el.onPage.hidden = !toc;
    const label = q ? plural(q, 'question', 'questions') : 'Requests';
    const name = 'Requests' + (n ? ', ' + n + ' open' : '') + (q ? ', ' + plural(q, 'question', 'questions') + ' waiting' : '');
    // the thumb bar's tab wears one badge: its count, in the question's colour while one waits (WIKI_CSS)
    for (const [b, short] of [[el.reqBtn, false], [el.thumbReq, true]]) {
      fill(b, ic('message', short ? 20 : 16), q && !short ? h('span', { class: 'wk-qpulse', 'aria-hidden': 'true' }) : null, h('span', { class: 'wk-reql', text: short ? 'Requests' : label }), n ? h('span', { class: 'num', 'aria-hidden': 'true', text: String(n) }) : null);
      b.setAttribute('aria-label', name);
      b.classList.toggle('has-q', q > 0);
    }
    fitWhere();
  }
  /**
   * The bar's room, given out in order: the game's title keeps its own (WIKI_CSS); the where gives way first, hidden
   * when the bar has no room for it or it would show less than its words (Wiki) or six letters of a page's title, never
   * cut to a letter; only a window too narrow for the rest even so cuts the game's title (`is-tight`).
   */
  function fitWhere() {
    if (!el) return;
    const w = el.where;
    const bar = el.hosts.bar;
    const row = bar.firstElementChild;
    w.classList.remove('is-cramped');
    bar.classList.remove('is-tight');
    if (!(row instanceof HTMLElement)) return;
    const over = () => row.scrollWidth > row.clientWidth + 1;
    const t = w.querySelector('.wk-wt');
    // Reconnecting… is news the bar keeps, whatever the room
    if (t && w.offsetParent && !w.querySelector('.wk-recon')) {
      const em = parseFloat(getComputedStyle(t).fontSize) || 16;
      if (over() || t.clientWidth + 1 < Math.min(t.scrollWidth, em * 6)) w.classList.add('is-cramped');
    }
    if (over()) bar.classList.add('is-tight');
  }
  function drawOff() {
    const off = env.off();
    const kind = typeof env.offKind === 'function' ? env.offKind() : off.startsWith('Home stopped') ? 'stopped' : off ? 'newer' : '';
    part('off', [off, kind], el.off, () => (off ? h('div', { class: 'notice warn has-ic' }, ic('alert', 16), h('p', null, off, kind === 'stopped' ? [' ', h('b', { text: "You can keep reading. Requests can't be sent until Home is back." })] : null)) : null));
  }

  // ------------------------------------------------------------------------------------------- search
  /** The search's rows for what is typed: Recently read (nothing typed), or Pages, In the text, and the ask. */
  function searchRows() {
    const q = el.search.value.trim();
    const rows = [];
    if (!q) {
      for (const rel of recentRead()) if (entryOf(rel)) rows.push({ group: 'Recently read', kind: 'page', path: rel });
      return rows;
    }
    const pages = matchPages(q).slice(0, 6);
    for (const p of pages) rows.push({ group: 'Pages', kind: 'page', path: p.path });
    const done = S.hitsQ === q && S.hits !== null;
    // a page the Pages group already names is not named again under In the text
    const named = new Set(pages.map((p) => p.path));
    const hits = done ? S.hits.filter((r) => !named.has(r.path)).slice(0, 10) : [];
    const askRow = { group: '', kind: 'ask', q };
    // the text could not be searched: said so under In the text, after the pages found by name (first when none)
    const failed = done && S.hitsFailed;
    if (failed && !pages.length) return [askRow, { group: 'In the text', kind: 'fail', q }];
    if (failed) rows.push({ group: 'In the text', kind: 'fail', q });
    else if (done && !pages.length && !hits.length) return [askRow, { group: 'In the text', kind: 'none', q }];
    if (!done) rows.push({ group: 'In the text', kind: 'wait' });
    for (const r of hits) rows.push({ group: 'In the text', kind: 'text', path: r.path, hit: r });
    rows.push(askRow);
    return rows;
  }
  /** Draw the results (and keep the active row active when it is still there). */
  function drawResults() {
    if (!el) return;
    const rows = searchRows();
    const was = S.rows[S.active];
    S.rows = rows;
    const pickable = (r) => r.kind === 'page' || r.kind === 'text' || r.kind === 'ask';
    let active = was ? rows.findIndex((r) => r.kind === was.kind && r.path === was.path && r.q === was.q) : -1;
    if (active < 0 && rows[0] && rows[0].kind === 'ask') active = 0;
    S.active = active;
    // each group of rows is a group of the listbox, named by its head; the ask stands on its own
    let group = '';
    let box = null;
    let n = 0;
    const kids = [];
    const add = (node) => (box ? box.append(node) : kids.push(node));
    rows.forEach((r, i) => {
      if (r.group !== group) {
        group = r.group;
        box = null;
        if (group) {
          const id = 'wk-rg-' + i;
          box = h('div', { class: 'wk-rgbox', role: 'group', 'aria-labelledby': id }, h('div', { class: 'wk-rgroup', id, role: 'presentation', text: group }));
          kids.push(box);
        }
      }
      if (r.kind === 'wait') return add(h('div', { class: 'wk-rnote', role: 'presentation', text: 'Searching…' }));
      if (r.kind === 'none') return add(h('div', { class: 'wk-rnote', role: 'presentation', text: 'Nothing in the wiki matches "' + r.q + '".' }));
      if (r.kind === 'fail') return add(h('div', { class: 'wk-rnote', role: 'presentation', text: SEARCH_FAILED + ' Type again to try once more.' }));
      if (!pickable(r)) return;
      add(resultRow(r, i, Math.min(n++, 8)));
    });
    if (!rows.length) kids.push(h('div', { class: 'wk-rnote', role: 'presentation', text: 'Type to find a page or a word.' }));
    fill(el.results, kids);
    markActive();
  }
  function resultRow(r, i, k) {
    const id = 'wk-opt-' + i;
    let kids;
    if (r.kind === 'ask') kids = [h('span', { class: 'wk-ricon is-ask' }, ic('message', 16)), h('span', { class: 'wk-rmain' }, h('b', { text: 'Ask your agent about "' + r.q + '"' }), h('span', { class: 'wk-rsub', text: 'A question from you, for the whole wiki' }))];
    else {
      const e = entryOf(r.path);
      const dir = dirOf(r.path);
      kids = [h('span', { class: 'wk-ricon' }, ic(r.kind === 'text' ? 'file' : 'book', 16)),
        h('span', { class: 'wk-rmain' }, h('b', { text: titleOf(r.path) }), dir ? h('span', { class: 'wk-rdir', text: ' ' + dirTitle(dir) }) : null,
          r.kind === 'text' ? h('span', { class: 'wk-rsnip' }, r.hit.snippet.map((s) => (s.hit ? h('mark', { class: 'wk-hit', text: s.text }) : s.text))) : e && e.description ? h('span', { class: 'wk-rsub', text: e.description }) : null)];
    }
    const row = h('div', { class: 'wk-ropt', role: 'option', id, 'aria-selected': 'false', style: '--i:' + k }, kids);
    // the field keeps the focus: a press picks, it does not blur
    row.addEventListener('mousedown', (ev) => ev.preventDefault());
    row.addEventListener('click', () => choose(r));
    row.addEventListener('mousemove', () => {
      if (S.active !== i) {
        S.active = i;
        markActive();
      }
    });
    return row;
  }
  function markActive() {
    for (const o of el.results.querySelectorAll('[role="option"]')) {
      const on = o.id === 'wk-opt-' + S.active;
      o.setAttribute('aria-selected', String(on));
      if (on) o.scrollIntoView({ block: 'nearest' });
    }
    if (S.active >= 0) el.search.setAttribute('aria-activedescendant', 'wk-opt-' + S.active);
    else el.search.removeAttribute('aria-activedescendant');
  }
  function moveActive(d) {
    const pick = S.rows.map((r, i) => (r.kind === 'page' || r.kind === 'text' || r.kind === 'ask' ? i : -1)).filter((i) => i >= 0);
    if (!pick.length) return;
    const at = pick.indexOf(S.active);
    S.active = pick[at < 0 ? (d > 0 ? 0 : pick.length - 1) : (at + d + pick.length) % pick.length];
    markActive();
  }
  /** A row picked: a page opens, a text hit opens at its first match, the ask opens the composer. */
  function choose(r) {
    const q = el.search.value.trim();
    closeSearch(false);
    // the field shows its placeholder again (no filter seems to stay on the page); the next / brings the words back
    S.lastQ = q;
    el.search.value = '';
    S.hitsQ = '';
    S.hits = null;
    S.active = -1;
    if (r.kind === 'ask') {
      ask.open({ page: '', kind: 'ask', words: r.q, from: 'search', opener: S.size === 'W' || S.size === 'L' ? el.search : null });
      return;
    }
    if (r.kind === 'text') S.find = { rel: r.path, q };
    noteRead(r.path);
    goTo(pageHref(r.path, null));
  }
  const searchLayer = {
    name: 'search',
    // Esc: the focus goes back to where it was before the search
    close: () => closeSearch(true, true),
    keys(ev) {
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        moveActive(ev.key === 'ArrowDown' ? 1 : -1);
        return true;
      }
      if (ev.key === 'Enter' && document.activeElement === el.search) {
        const r = S.rows[S.active] || S.rows.find((x) => x.kind === 'page' || x.kind === 'text');
        if (r) choose(r);
        return true;
      }
      if (ev.key === 'Escape' && el.search.value) {
        el.search.value = '';
        S.hitsQ = '';
        S.hits = null;
        drawResults();
        return true;
      }
      return false;
    },
  };
  /**
   * Open the search: the field in the bar (W, L) with its results under it, or its sheet (T, P); `q` typed in. An empty
   * field brings back the words of the last search that opened something, selected (typing replaces them).
   */
  function openSearch(q) {
    if (!el) return false;
    const sheet = S.size === 'T' || S.size === 'P';
    if (!layers.has('search')) searchFrom = focusable(document.activeElement);
    const words = typeof q === 'string' ? q : !el.search.value && S.lastQ ? S.lastQ : null;
    if (words !== null) {
      el.search.value = words;
      runSearch();
    }
    if (sheet) {
      if (!el.ssheet.open) el.ssheet.showModal();
      searchLayer.modal = true;
    } else searchLayer.modal = false;
    layers.push(searchLayer);
    showResults();
    el.search.focus();
    el.search.select();
    return true;
  }
  function showResults() {
    if (!el) return;
    if (!layers.has('search')) layers.push(searchLayer);
    drawResults();
    el.results.hidden = false;
    el.search.setAttribute('aria-expanded', 'true');
    placeResults();
  }
  function placeResults() {
    if (!el || el.results.hidden || S.size === 'T' || S.size === 'P') return;
    const r = el.searchBox.getBoundingClientRect();
    const w = Math.min(Math.max(r.width, 520), window.innerWidth - 32);
    el.results.style.left = Math.max(16, Math.min(r.right - w, window.innerWidth - 16 - w)) + 'px';
    el.results.style.width = w + 'px';
    el.results.style.top = r.bottom + 8 + 'px';
  }
  /**
   * Close the search. `back`: the focus returns to what had it before (Esc, Cancel); a row picked or a press elsewhere
   * leaves it to the move or the press. The sheet (T, P) is a modal dialog: closing it returns the focus by itself.
   */
  function closeSearch(fromStack, back) {
    if (!el) return;
    if (!fromStack) layers.drop(searchLayer);
    const from = searchFrom;
    searchFrom = null;
    el.results.hidden = S.size === 'W' || S.size === 'L';
    el.search.setAttribute('aria-expanded', 'false');
    el.search.removeAttribute('aria-activedescendant');
    if (el.ssheet.open) {
      // the dialog gives the focus back to what had it, wherever that is now: back in the window, or the part read
      el.ssheet.close();
      if (back) focusBack(from);
      return;
    }
    if (document.activeElement !== el.search) return;
    // nothing had the focus (a press in the text): the part being read takes it
    if (back) focusBack(from);
    else el.search.blur();
  }
  /** An element that can take the focus back (not the page itself, nor the search's own parts), else null. */
  const focusable = (x) => (x instanceof HTMLElement && x !== document.body && el && !el.searchBox.contains(x) && !el.results.contains(x) ? x : null);
  function onSearchInput() {
    clearTimeout(searchTimer);
    S.active = -1;
    showResults();
    searchTimer = setTimeout(runSearch, 150);
  }
  /** Ask the server for the words in the pages' text (the Pages group is the index's, at once). */
  async function runSearch() {
    clearTimeout(searchTimer);
    const q = el.search.value.trim();
    S.hitsFailed = false;
    if (q.length < 2) {
      S.hitsQ = q;
      S.hits = q ? [] : null;
      drawResults();
      return;
    }
    S.hitsQ = q;
    S.hits = null;
    drawResults();
    const got = await getJson('api/wiki-search?q=' + encodeURIComponent(q));
    if (!S.open || !el || el.search.value.trim() !== q) return;
    // no answer, or Home's trouble (a page it could not read as the search ran): the search did not run
    S.hitsFailed = !(got && Array.isArray(got.results));
    S.hits = got && Array.isArray(got.results) ? got.results : [];
    drawResults();
    const n = matchPages(q).slice(0, 6).length + S.hits.length;
    if (S.hitsFailed) say((n ? plural(n, 'result', 'results') + ' for "' + q + '". ' : '') + SEARCH_FAILED);
    else say(n ? plural(n, 'result', 'results') + ' for "' + q + '".' : 'Nothing in the wiki matches "' + q + '".');
  }
  /**
   * Mark the first place a search's words occur in the page, scroll to it, let the mark go after 2 s, and focus the
   * part of the text that holds it (its item, cell or paragraph, else its block): the focus is where the reader looks,
   * and the next Tab goes on from there, never from the page's top.
   */
  function showFind(q) {
    const prose = el.content.querySelector('.wk-prose');
    const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 1).sort((a, b) => b.length - a.length);
    if (!prose || !words.length) return false;
    const walk = document.createTreeWalker(prose, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const t = n.nodeValue.toLowerCase();
      for (const w of words) {
        const at = t.indexOf(w);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(n, at);
        range.setEnd(n, at + w.length);
        const box = n.parentElement;
        if (box) box.scrollIntoView({ block: 'center' });
        if (typeof Highlight === 'function' && CSS.highlights) {
          CSS.highlights.set('wk-hit', new Highlight(range));
          setTimeout(() => CSS.highlights.delete('wk-hit'), 2000);
        }
        const part = box && box.closest('li, p, td, th, dt, dd, figcaption, pre, blockquote, h2, h3, h4, h5, h6, [data-b]');
        const hold = part && prose.contains(part) ? part : blockOf(n);
        if (hold instanceof HTMLElement) focusHere(hold);
        return true;
      }
    }
    return false;
  }

  // ------------------------------------------------------------------------------------------- drawing
  /** Draw `name` again only when `key` changed (or `force`), keeping the focus where it was: true when it drew. */
  function part(name, key, box, kids, force) {
    const k = JSON.stringify(key);
    if (!force && S.drawn[name] === k) return false;
    S.drawn[name] = k;
    K.keepFocus(box, () => fill(box, kids()));
    return true;
  }
  /** What the address can show now: a view with its data, or `loading` while the data is on its way. */
  function decideView() {
    if (S.trouble) return { kind: 'trouble', path: '', page: null };
    const t = target();
    if (t.kind === 'front') {
      if (!S.index) return { kind: 'loading', path: '', page: null };
      const front = S.index.front;
      if (!front || S.failed === front) return { kind: 'cover', path: '', page: null };
      if (S.page && S.page.path === front) return { kind: 'cover', path: '', page: S.page };
      return { kind: 'loading', path: '', page: null };
    }
    if (t.kind === 'folder') return S.index ? { kind: 'folder', path: t.rel, page: null } : { kind: 'loading', path: t.rel, page: null };
    if (S.page && S.page.path === t.rel) return { kind: 'page', path: t.rel, page: S.page };
    if (S.missing && S.missing.path === t.rel) return { kind: 'missing', path: t.rel, page: null };
    if (S.failed === t.rel) return { kind: 'failed', path: t.rel, page: null };
    return { kind: 'loading', path: t.rel, page: null };
  }
  /** What the main view's drawing depends on (a poll that changes none of it leaves the view as it is). */
  function mainKey(v) {
    if (v.kind === 'page') return JSON.stringify(['page', v.path, v.page.version]);
    if (v.kind === 'cover') return JSON.stringify(['cover', S.index.version, v.page && v.page.version, S.lastVisit]);
    if (v.kind === 'folder') return JSON.stringify(['folder', v.path, S.index.version, store.get('sort:' + v.path), store.get('wall:' + v.path)]);
    if (v.kind === 'missing') return JSON.stringify(['missing', S.missing]);
    if (v.kind === 'trouble') return JSON.stringify(['trouble', S.trouble]);
    return JSON.stringify([v.kind, v.path]);
  }
  /** The view on show now, as the modules read it. */
  const render = (again, changed) => ({
    view: S.view, path: S.viewPath, page: (S.view === 'page' || S.view === 'cover') && S.shown ? S.page : null,
    article: el ? el.content.querySelector('article') : null, again: Boolean(again), changed: changed || [],
  });

  function draw(force) {
    if (!S.open || !el) return;
    // a game with no wiki: no pages to list or search (WIKI_CSS hides the nav and the search, and centres the closing)
    el.hosts.root.classList.toggle('is-empty', S.trouble === 'no-wiki');
    drawOff();
    const v = decideView();
    if (v.kind === 'loading') {
      S.ready = false;
      startWait();
    } else {
      const key = mainKey(v);
      if (force || S.drawn.main !== key || S.view !== v.kind) {
        // a newer version that changed none of what the view draws (a request sent, answered or moved on: the asking
        // module redraws its parts of the requests in place) keeps the view under the reader: hover, selection, clicks
        const sig = !force && !S.arrive && S.view === v.kind && S.drawn.sig ? drawnSig(v) : '';
        if (sig && sig === S.drawn.sig) keepMain(v, key);
        else drawMain(v, key);
      }
    }
    drawNav();
    drawBar();
    drawUpdated();
    media.onState();
    ask.onState();
  }
  /** Data as the view draws it: all of it but the requests and the version that counts them ('' for none). */
  const sansRequests = (x) => (x ? JSON.stringify({ ...x, version: '', requests: [] }) : '');
  /** What the main view draws of the data, as one string ('' for a view that draws no version of it). */
  function drawnSig(v) {
    if (v.kind === 'page') return sansRequests(v.page);
    // the cover draws no page's count of open requests (the nav does, a part of its own)
    if (v.kind === 'cover') return JSON.stringify(['cover', sansRequests(S.index && { ...S.index, pages: S.index.pages.map((p) => ({ ...p, requests: 0 })) }), sansRequests(v.page), S.lastVisit]);
    if (v.kind === 'folder') return JSON.stringify(['folder', v.path, sansRequests(S.index), store.get('sort:' + v.path), store.get('wall:' + v.path)]);
    return '';
  }
  /** A newer version with nothing new to draw: the view stays; the cover's parts that tell of the requests are drawn again in place. */
  function keepMain(v, key) {
    S.drawn.main = key;
    if (v.page && S.shown && S.shown.path === v.page.path) S.shown.version = v.page.version;
    if (v.kind !== 'cover') return;
    const cover = el.content.querySelector('.wk-cover');
    const col = cover && cover.querySelector('.wk-latecol');
    if (!cover || !col) return;
    const swap = (was, now, add) => {
      if (was && now) was.replaceWith(now);
      else if (was) was.remove();
      else if (now) add(now);
    };
    K.keepFocus(cover, () => {
      swap(cover.querySelector(':scope > .wk-since'), sinceBand(), (n) => cover.prepend(n));
      swap(col.querySelector(':scope > .wk-creqs'), requestsPart(), (n) => col.append(n));
    });
  }
  /**
   * Draw the main view anew. Arriving (a move): it rises in, and `arrived` scrolls and focuses once it is all in. The
   * same page in a newer version: the first block in view holds its place and the changed blocks show it.
   */
  function drawMain(v, key) {
    const arriving = S.arrive;
    const again = !arriving && v.page && S.shown && S.shown.path === v.page.path && S.shown.version !== v.page.version;
    // a page shown from the viewer's cache on arrival, and its newer version from the first answer: still the arrival
    const catchUp = again && S.fetching === v.page.path;
    const keep = again ? anchorNow() : null;
    const prev = again && !catchUp ? S.shown.hashes : null;
    if ((arriving || catchUp) && v.page && v.kind === 'page') S.seenDiff = diffSeen(v.page);
    S.view = v.kind;
    S.viewPath = v.kind === 'cover' || v.kind === 'trouble' ? '' : v.path;
    S.drawn.main = key;
    S.drawn.sig = drawnSig(v);
    S.ready = false;
    stopWait();
    ++S.job;
    let view;
    if (v.kind === 'page') view = articleView(v.page, false);
    else if (v.kind === 'cover') view = coverView(v.page);
    else if (v.kind === 'folder') view = { node: openerView(v.path) };
    else if (v.kind === 'missing') view = { node: missingView(S.missing) };
    else if (v.kind === 'failed') view = { node: errorNotice("This page didn't load.", '', false) };
    else view = { node: troubleView(S.trouble) };
    K.keepFocus(el.content, () => fill(el.content, view.node));
    el.content.classList.toggle('is-arrive', arriving);
    el.content.setAttribute('data-view', v.kind);
    if (arriving) {
      el.col.classList.remove('wk-rise');
      void el.col.offsetWidth;
      el.col.classList.add('wk-rise');
    }
    const done = () => finish(v, { arriving, again, keep, prev, catchUp });
    if (view.start) view.start(done);
    else done();
  }
  /** Everything of the view is in the page: mark what changed, tell the modules, and (arriving) scroll and focus. */
  function finish(v, { arriving, again, keep, prev, catchUp }) {
    if (!S.open || !el) return;
    const page = v.page || null;
    S.shown = page ? { path: page.path, version: page.version, hashes: new Map(page.blocks.map((b) => [b.id, b.hash])) } : null;
    checkTables();
    watchHeadings();
    let changed = [];
    if (again && page && !catchUp) changed = land(page, prev, keep);
    else if (catchUp && keep) holdPlace(page, keep);
    marks(changed);
    S.lastChanged = changed;
    nameTab(v);
    S.ready = true;
    const r = render(again, changed);
    media.onRender(r);
    ask.onRender(r);
    relayout();
    if (arriving) arrived(v);
    drawNav();
    placeNavBar(true);
    if (arriving) showNavRow();
    spy();
    if (S.showIt) {
      S.showIt = false;
      shownChange(changed);
    }
  }
  /**
   * After Show it: the focus on the first changed part when it is in the window, on the pill that steps through the
   * changes when some are out of it (land), else on the part being read.
   */
  function shownChange(changed) {
    const pill = el.jumpBox.querySelector('button');
    if (pill) return pill.focus({ preventScroll: true });
    const first = changed.map((id) => blockEl(id)).find((n) => n && inWindow(n));
    if (!first) return focusInView();
    focusHere(first);
  }
  /**
   * Focus `n` where it is (it never scrolls). A part made focusable for this alone (tabindex -1) stops being so once
   * the focus has moved on: a later press in its text then focuses nothing, and the next Tab goes on from the press,
   * as on any page (from a focused block or column it would start again at its top).
   */
  function focusHere(n) {
    if (!n.hasAttribute('tabindex')) {
      n.setAttribute('tabindex', '-1');
      const off = () => {
        n.removeEventListener('blur', later);
        if (n.getAttribute('tabindex') === '-1') n.removeAttribute('tabindex');
      };
      // the window losing the focus leaves it on `n` (it comes back there): only a move away lets it go
      const later = () => setTimeout(() => {
        if (document.activeElement !== n || !n.isConnected) off();
      }, 0);
      n.addEventListener('blur', later);
      n.focus({ preventScroll: true });
      if (document.activeElement !== n) off();
      return;
    }
    n.focus({ preventScroll: true });
  }
  /** An element's top shows: under the bar, above the window's foot (the bottom block at T and P). */
  const startsInWindow = (n) => {
    const top = n.getBoundingClientRect().top;
    return top >= barBottom() && top < footY();
  };
  /**
   * The focus back to `node` when its top shows (the bar, the bottom block and the nav always show), else to the part
   * of the page being read: what the focus goes back to is never out of the window nor the column (whose top is far
   * above: from there the next Tab would start at the page's top), and going back never scrolls. No node to go back
   * to (none, one gone, the column, a part that takes no focus): the part being read.
   */
  function focusBack(node) {
    if (!S.open || !el) return;
    const back = node instanceof HTMLElement && node !== document.body && node.isConnected && node !== el.col && node !== el.content ? node : null;
    if (back && (back.closest('.wk-bar, .wk-bottom, .wk-nav') || startsInWindow(back))) {
      back.focus({ preventScroll: true });
      if (document.activeElement === back) return;
    }
    focusInView();
  }
  /** The part of the frame a link lives in (the view, the nav, the rest): a link is found again among its part's own. */
  const regionOf = (n) => (!el ? null : el.content.contains(n) ? el.content : el.hosts.nav.contains(n) ? el.hosts.nav : el.hosts.root);
  const regions = () => (el ? { content: el.content, nav: el.hosts.nav, root: el.hosts.root } : null);
  /**
   * What has the focus in the wiki, as a way to find it again in the view drawn anew: its data-fk, else the link it is
   * in, by its part of the frame, its address and its place among that part's links with that address; null for
   * anything else.
   */
  function focusLoc() {
    const a = document.activeElement;
    const r = regions();
    if (!el || !r || !(a instanceof HTMLElement) || !el.hosts.root.contains(a)) return null;
    const fk = a.getAttribute('data-fk');
    if (fk) return { fk, part: 'root', href: '', i: 0 };
    const link = a.closest('a[href]');
    if (!link) return null;
    const href = link.getAttribute('href') || '';
    const box = regionOf(link);
    const part = box === r.content ? 'content' : box === r.nav ? 'nav' : 'root';
    const same = [...(box || el.hosts.root).querySelectorAll('a[href]')].filter((x) => x.getAttribute('href') === href);
    return { fk: '', part, href, i: Math.max(0, same.indexOf(link)) };
  }
  /** The element `loc` (focusLoc) names in the view on show, else null. */
  function findLoc(loc) {
    const r = regions();
    if (!loc || !r || !el) return null;
    if (loc.fk) return el.hosts.root.querySelector('[data-fk="' + CSS.escape(loc.fk) + '"]');
    const box = loc.part === 'content' ? r.content : loc.part === 'nav' ? r.nav : r.root;
    const same = [...box.querySelectorAll('a[href]')].filter((x) => x.getAttribute('href') === loc.href);
    return same[loc.i] || null;
  }
  /**
   * Back in a history entry shown before: the focus on what had it there (the link the owner followed) when it shows,
   * else on the page's title when it does, else on the part of the page being read (focusInView). Never off screen.
   */
  function focusReturn(node) {
    if (!el) return;
    const h1 = el.content.querySelector('h1');
    if (node instanceof HTMLElement && node.isConnected && (node.closest('.wk-bar, .wk-bottom, .wk-nav') || startsInWindow(node))) {
      node.focus({ preventScroll: true });
      if (document.activeElement === node) return;
    }
    if (h1 instanceof HTMLElement && h1.getClientRects().length && startsInWindow(h1)) {
      if (!h1.hasAttribute('tabindex')) h1.setAttribute('tabindex', '-1');
      h1.focus({ preventScroll: true });
      return;
    }
    focusInView();
  }
  /**
   * The focus on what is read now: the first heading whole in the window, else the first block that starts in it, else
   * the first part of the block that fills the window (an item of a long list, a row) that starts in it, else that
   * block; in a view with no prose in the window (the cover's parts, an opener, a closing), its first heading, item or
   * paragraph that starts in the window, else its title. Never the column; its top is never under the bar when
   * anything starts below it.
   */
  function focusInView() {
    if (!el) return;
    const whole = (n) => startsInWindow(n) && n.getBoundingClientRect().bottom <= footY();
    let n = heads.find((x) => x.isConnected && whole(x)) || null;
    const prose = proseEl();
    const blocks = prose ? [...prose.children].filter((b) => b.hasAttribute('data-b') && inWindow(b)) : [];
    // a block that starts under the bar before one the bar covers the top of; inside one that fills the window, its
    // first part that starts under the bar
    if (!n) n = blocks.find(startsInWindow) || (blocks[0] && [...blocks[0].querySelectorAll('li, p, tr, figure, pre, [data-b]')].find(startsInWindow)) || blocks[0] || null;
    if (!n) n = [...el.content.querySelectorAll('h1, h2, h3, li, p')].find((x) => x.getClientRects().length > 0 && startsInWindow(x)) || el.content.querySelector('h1');
    if (n) focusHere(n);
  }
  /**
   * After a move: back to where this history entry was (the focus on the link followed from it), else the heading the
   * address names, else a search's words (the focus on the part holding them, showFind), else the top with the title
   * focused; and say it. The focus always lands where the reader looks.
   */
  function arrived(v) {
    S.arrive = false;
    let at = null;
    let found = false;
    const back = S.restoreY !== null;
    if (back) window.scrollTo(0, S.restoreY);
    else if (S.anchor && (v.kind === 'page' || v.kind === 'cover')) {
      at = document.getElementById('wk-h-' + S.anchor);
      if (at) at.scrollIntoView({ block: 'start' });
      else {
        window.scrollTo(0, 0);
        toast.show({ text: "That part isn't on this page any more.", icon: 'info' });
      }
    } else if (S.find && v.page && S.find.rel === v.page.path) {
      found = showFind(S.find.q);
      if (!found) window.scrollTo(0, 0);
    } else window.scrollTo(0, 0);
    S.restoreY = null;
    S.find = null;
    const from = S.restoreAt;
    S.restoreAt = null;
    if (back) focusReturn(findLoc(from));
    else if (!found) {
      const focus = at || el.content.querySelector('h1') || el.content.querySelector('[tabindex="-1"]');
      if (focus) {
        if (!focus.hasAttribute('tabindex')) focus.setAttribute('tabindex', '-1');
        focus.focus({ preventScroll: true });
      }
    }
    if (at) wash(at);
    say(viewTitle(v));
    if (v.kind === 'page') noteRead(v.path);
    if (!S.stuck) drawBar();
  }
  /** The tab's title: what shows, the wiki and the game ("Controls · Wiki · Moonlit Orchard"). */
  function nameTab(v) {
    const game = S.index ? S.index.game.title : env.title();
    const what = v.kind === 'cover' || v.kind === 'trouble' ? '' : v.kind === 'page' ? titleOf(v.path) : v.kind === 'folder' ? dirTitle(v.path) : v.kind === 'missing' ? (S.missing && S.missing.title) || pretty(baseOf(v.path)) : "This page didn't load";
    document.title = (what ? what + ' · ' : '') + 'Wiki · ' + game;
  }
  const viewTitle = (v) => (v.kind === 'cover' ? (S.index ? S.index.game.title + ', the wiki' : 'The wiki') : v.kind === 'page' ? titleOf(v.path) : v.kind === 'folder' ? dirTitle(v.path) : v.kind === 'missing' ? (S.missing && S.missing.title) || 'Not written yet' : v.kind === 'failed' ? "This page didn't load." : (el && el.content.querySelector('h1') ? el.content.querySelector('h1').textContent : 'The wiki'));
  /** The top-level block nearest the top of the window under the bar, and where it is now. */
  function anchorNow() {
    const prose = el.content.querySelector('.wk-prose');
    const prev = S.shown ? S.shown.hashes : new Map();
    const ids = prose ? [...prose.children].map((b) => b.getAttribute('data-b')).filter(Boolean) : [];
    const hashes = ids.map((id) => prev.get(id));
    const line = barBottom();
    if (prose) {
      for (const b of prose.children) {
        const id = b.getAttribute('data-b');
        if (!id) continue;
        const r = b.getBoundingClientRect();
        if (r.bottom > line) return { i: ids.indexOf(id), top: r.top, hashes, y: window.scrollY };
      }
    }
    return { i: -1, top: 0, hashes, y: window.scrollY };
  }
  /** The element of the top-level block with text `hash` nearest the place `near` (in block order), else null. */
  function blockByHash(page, hash, near) {
    const top = page.blocks.filter((b) => b.t !== 'footnotes');
    let best = null;
    top.forEach((b, i) => {
      if (b.hash === hash && (!best || Math.abs(i - near) < Math.abs(best.i - near))) best = { i, b };
    });
    return best ? blockEl(best.b.id) : null;
  }
  /** After a redraw: the block that was in view back where it was (a block that is gone: the nearest earlier one that is still there). */
  function holdPlace(page, keep) {
    if (keep.i < 0) return window.scrollTo(0, keep.y);
    let node = blockByHash(page, keep.hashes[keep.i], keep.i);
    const same = Boolean(node);
    for (let i = keep.i - 1; !node && i >= 0; i--) node = blockByHash(page, keep.hashes[i], i);
    if (node) window.scrollBy(0, node.getBoundingClientRect().top - (same ? keep.top : barBottom()));
  }
  /** A newer version landed: hold the block that was in view, and return the blocks that changed (new or edited). */
  function land(page, prev, keep) {
    const changed = changedBlocks(page.blocks, [...prev.values()]);
    if (keep) holdPlace(page, keep);
    for (const b of changed) S.fresh.add(b.hash);
    // the pill counts the changes not seen yet: those in the window now are seen (seeJump)
    S.jump = changed.map((b) => b.id);
    S.jumpAt = 0;
    S.jumpSeen = new Set();
    if (!seeJump()) drawJump();
    if (changed.length) say(changed.length === 1 ? 'Your agent changed a part of this page.' : 'Your agent changed ' + changed.length + ' parts of this page.');
    return changed.map((b) => b.id);
  }
  /** The elements of the page's top-level blocks whose text is among `hashes`, in page order. */
  const blocksOf = (hashes) => (S.page ? S.page.blocks.filter((b) => b.t !== 'footnotes' && hashes.includes(b.hash)).map((b) => blockEl(b.id)).filter(Boolean) : []);
  /** The marks of change: a live bar on blocks changed while reading (the new ones draw in), a quiet bar on those since the last read. */
  function marks(now) {
    const page = S.shown && S.page && S.page.path === S.shown.path ? S.page : null;
    if (!page) return;
    for (const b of page.blocks) {
      const n = b.t === 'footnotes' ? null : blockEl(b.id);
      if (!n) continue;
      if (S.fresh.has(b.hash)) {
        n.classList.add('wk-fresh');
        n.classList.toggle('is-new', now.includes(b.id));
        n.setAttribute('aria-describedby', 'wk-fresh-word');
      } else if (S.seenDiff.includes(b.hash)) {
        n.classList.add('wk-seenbar');
        n.setAttribute('aria-describedby', 'wk-seen-word');
      }
    }
  }
  /** Step through the blocks with text among `hashes` (each press: the next one, scrolled to and focused); `at` names the counter in S. */
  function stepTo(hashes, at) {
    const list = blocksOf(hashes);
    if (!list.length) return;
    const n = list[S[at] % list.length];
    S[at] += 1;
    focusBlock(n);
  }
  function focusBlock(n) {
    n.scrollIntoView({ block: 'center' });
    focusHere(n);
  }
  function nextGap() {
    const gaps = [...el.content.querySelectorAll('.wk-prose .wk-gap')];
    if (!gaps.length) return;
    const g = gaps[S.gapStep % gaps.length];
    S.gapStep += 1;
    g.scrollIntoView({ block: 'center' });
    g.focus({ preventScroll: true });
  }
  /**
   * The changed blocks that show in the window now count as seen (a block that has been on screen is read): the pill
   * counts only the others. Runs with each scroll (spy) and when a change lands; true when it drew the pill anew.
   */
  function seeJump() {
    if (!el || !S.jump.length) return false;
    const top = barBottom();
    const foot = footY();
    let saw = false;
    for (const id of S.jump) {
      if (S.jumpSeen.has(id)) continue;
      const n = blockEl(id);
      const r = n ? n.getBoundingClientRect() : null;
      // a block gone from the page has nothing left to show; one shows when it is whole in the window, or a good part
      // of a tall one is
      if (r && Math.min(r.bottom, foot) - Math.max(r.top, top) < Math.min(r.height, 64) - 1) continue;
      S.jumpSeen.add(id);
      saw = true;
    }
    if (saw) drawJump();
    return saw;
  }
  /**
   * The pill at the foot of the column while a change has not been in the window yet: "2 parts changed ↓" (those not
   * seen), then "Part 1 of 2 ↓" (the one it took the reader to); each press goes on to the next one not seen, and it is
   * gone once every change has shown. It never stays over the change it points to.
   */
  function drawJump() {
    if (!el) return;
    const n = S.jump.length;
    const unseen = S.jump.filter((id) => !S.jumpSeen.has(id));
    if (!unseen.length) {
      // its focus goes on to the part being read, never to the page's body
      const had = el.jumpBox.contains(document.activeElement);
      fill(el.jumpBox);
      if (had) focusInView();
      return;
    }
    const b = h('button', { type: 'button', class: 'wk-jump', 'data-fk': 'jump' }, S.jumpAt === 0 ? plural(unseen.length, 'part changed', 'parts changed') : 'Part ' + S.jumpAt + ' of ' + n, ic('down', 14));
    b.addEventListener('click', () => {
      const left = S.jump.filter((id) => !S.jumpSeen.has(id));
      const to = left.find((id) => S.jump.indexOf(id) >= S.jumpAt) || left[0];
      if (!to) return drawJump();
      S.jumpAt = S.jump.indexOf(to) + 1;
      S.jumpSeen.add(to);
      const node = blockEl(to);
      if (node) focusBlock(node);
      drawJump();
      if (node && document.activeElement !== node) node.focus({ preventScroll: true });
    });
    K.keepFocus(el.jumpBox, () => fill(el.jumpBox, b));
  }
  /** The pill under the bar while a newer version waits for the owner: "This page changed · Show it". */
  function drawUpdated() {
    if (!el) return;
    const on = Boolean(S.pending && S.page && S.pending.path === S.page.path);
    if (on === Boolean(el.updBox.firstChild)) return;
    if (!on) return fill(el.updBox);
    const b = h('button', { type: 'button', class: 'wk-updated', 'data-fk': 'updated' }, ic('refresh', 14), 'This page changed', h('span', { class: 'wk-sep', 'aria-hidden': 'true', text: '·' }), h('b', { text: 'Show it' }));
    b.addEventListener('click', () => {
      if (!S.pending) return;
      S.page = S.pending;
      S.pending = null;
      // the pill goes with the redraw: the focus goes on to what changed once all of it is in (finish)
      S.showIt = true;
      fill(el.updBox);
      draw();
    });
    fill(el.updBox, b);
    say('This page changed. Show it when you are ready.');
  }
  /** After a wait of WAIT_MS: the loading line under the strip, and the skeleton when nothing shows yet. */
  function startWait() {
    if (S.waitTimer) return;
    S.waitTimer = setTimeout(() => {
      S.waitTimer = 0;
      if (!S.open || !el || S.ready || decideView().kind !== 'loading') return;
      el.load.hidden = false;
      if (!S.drawn.main) fill(el.content, skeleton());
    }, WAIT_MS);
  }
  function stopWait() {
    clearTimeout(S.waitTimer);
    S.waitTimer = 0;
    if (el) el.load.hidden = true;
  }

  // ------------------------------------------------------------------------------------------- reading: spy, tables, headings
  /**
   * Where the bar ends in the window: the line under it. The bar sticks at the top, so this is its height; a frame the
   * document outgrows can carry the sticky bar up and out of the window, and then nothing covers the page (0).
   */
  const barBottom = () => (el ? Math.max(0, el.hosts.bar.getBoundingClientRect().bottom) : 0);
  /** Where the page stops showing at the window's foot: the bottom block's top while it shows (T, P), else the window's end. */
  const footY = () => {
    const b = el ? el.hosts.bottom.getBoundingClientRect() : null;
    return b && b.height > 0 ? Math.min(window.innerHeight, b.top) : window.innerHeight;
  };
  let heads = [];
  /** The headings the spy follows, and the observer that tells when the page's title scrolled away under the bar. */
  function watchHeadings() {
    heads = el ? [...el.content.querySelectorAll('.wk-prose h2.wk-h, .wk-prose h3.wk-h')] : [];
    if (headObserver) headObserver.disconnect();
    S.stuck = false;
    // the cover names the game at the bar's start already: its where stays Wiki
    const h1 = el && el.content.querySelector('.wk-article:not(.is-lead) h1, .wk-opener h1, .wk-missing-page h1');
    S.title = h1 ? h1.textContent : '';
    if (!h1 || typeof IntersectionObserver !== 'function') return drawBar();
    headObserver = new IntersectionObserver((list) => {
      const e = list[list.length - 1];
      S.stuck = !e.isIntersecting && e.boundingClientRect.top < barBottom();
      drawBar();
      // the bar's own height, wherever the bar is when the move lands: the line it covers once it sticks at the top
    }, { rootMargin: '-' + el.hosts.bar.offsetHeight + 'px 0px 0px 0px' });
    headObserver.observe(h1);
  }
  /** The scroll spy: the heading being read marks its outline row, the outline's line fills, the address names it. */
  function spy() {
    spyFrame = 0;
    if (!S.open || !el || !S.ready) return;
    const line = barBottom() + Math.min(160, window.innerHeight * 0.25);
    let on = null;
    for (const hd of heads) {
      if (hd.getBoundingClientRect().top <= line) on = hd;
      else break;
    }
    const foot = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
    if (foot) for (const hd of heads) if (hd.getBoundingClientRect().top < window.innerHeight) on = hd;
    const slug = on ? on.getAttribute('data-slug') : '';
    const art = el.content.querySelector('.wk-article');
    let read = 0;
    if (art) {
      const r = art.getBoundingClientRect();
      const span = r.height - (window.innerHeight - barBottom());
      read = span > 0 ? Math.min(1, Math.max(0, (barBottom() - r.top) / span)) : 1;
    }
    for (const o of document.querySelectorAll('#wiki .wk-outline')) {
      if (o instanceof HTMLElement) o.style.setProperty('--wk-read', read.toFixed(3));
      for (const a of o.querySelectorAll('a')) {
        const here = a.getAttribute('data-slug') === slug;
        a.classList.toggle('is-on', here);
        if (here) a.setAttribute('aria-current', 'location');
        else a.removeAttribute('aria-current');
      }
    }
    seeJump();
    // the address follows the heading in view, in place (no history entry); only once the move has settled, and never
    // over an address the owner has just moved to (a link pressed while the page still scrolls: its hashchange is on
    // its way, and it must find the address the owner chose), nor while a layer Back closes is open (its entry keeps
    // the address of the one under it: Back to that one closes the layer, it moves nothing)
    if (S.view === 'page' && !S.arrive && S.page && !held.length && sameAddr(window.location.hash, S.addr)) {
      const want = pageHref(S.page.path, slug || null);
      if (!sameAddr(window.location.hash, want)) {
        window.history.replaceState(window.history.state, '', want);
        S.addr = window.location.hash;
      }
    }
  }
  /** Two addresses name the same place (one written encoded, one not). */
  function sameAddr(a, b) {
    if (a === b) return true;
    try {
      return decodeURIComponent(a) === decodeURIComponent(b);
    } catch {
      return false;
    }
  }
  const onScroll = () => {
    if (!spyFrame) spyFrame = requestAnimationFrame(spy);
    // a peek belongs to the link under the pointer: scrolling leaves it; a popover follows what opened it
    if (el && !el.peek.hidden) hidePeek(false);
    if (el && !el.pop.hidden && popFor && popFor.isConnected) placePop(el.pop, popFor);
  };
  /** Tables wider than their box scroll in a named region with fading edges. */
  function checkTables() {
    if (!el) return;
    for (const sc of el.content.querySelectorAll('.wk-scroll')) {
      const over = sc.scrollWidth > sc.clientWidth + 1;
      sc.classList.toggle('is-over', over);
      if (over) {
        sc.setAttribute('role', 'region');
        sc.setAttribute('tabindex', '0');
        sc.setAttribute('aria-label', 'Table, scrolls sideways');
      } else {
        sc.removeAttribute('role');
        sc.removeAttribute('tabindex');
        sc.removeAttribute('aria-label');
      }
      edges(sc);
    }
  }
  const edges = (sc) => {
    sc.classList.toggle('at-l', sc.scrollLeft > 2);
    sc.classList.toggle('at-r', sc.scrollLeft + sc.clientWidth < sc.scrollWidth - 2);
  };
  /** Scroll to the heading `slug` and focus it; `replace`: the address names it in place. */
  function goHeading(slug, replace) {
    const hd = document.getElementById('wk-h-' + slug);
    if (!hd) return false;
    if (replace && S.page) {
      window.history.replaceState(window.history.state, '', pageHref(S.page.path, slug));
      S.addr = window.location.hash;
    }
    hd.scrollIntoView({ block: 'start' });
    if (!hd.hasAttribute('tabindex')) hd.setAttribute('tabindex', '-1');
    hd.focus({ preventScroll: true });
    wash(hd);
    return true;
  }
  const wash = (n) => {
    n.classList.remove('wk-wash');
    void n.offsetWidth;
    n.classList.add('wk-wash');
  };
  /**
   * J and K: the next or the previous heading (levels 2 and 3), focused. From the heading that has the focus while it
   * is in the window (a step lands a heading under the bar, or as far down as the page's end lets it); else from the
   * line a step lands a heading on: the bar, the page's scroll padding and the heading's scroll margin.
   */
  function stepHeading(d) {
    const list = heads.filter((x) => x.isConnected);
    if (!list.length) return false;
    const at = list.indexOf(document.activeElement);
    let hd = null;
    if (at >= 0 && inWindow(list[at])) hd = list[at + d] || null;
    else {
      // scroll-padding 'auto' is no padding
      const pad = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
      const line = (Number.isFinite(pad) ? pad : 0) + parseFloat(getComputedStyle(list[0]).scrollMarginTop);
      if (d > 0) hd = list.find((x) => x.getBoundingClientRect().top > line + 2) || null;
      else hd = list.filter((x) => x.getBoundingClientRect().top < line - 2).pop() || null;
    }
    if (!hd) return false;
    goHeading(hd.getAttribute('data-slug'), true);
    return true;
  }
  /** Some of `n` shows in the window between the bar and the bottom block. */
  const inWindow = (n) => {
    const r = n.getBoundingClientRect();
    return r.bottom > barBottom() && r.top < footY();
  };
  /** [ and ]: the previous or the next page of the folder. */
  function stepPage(d) {
    const rel = S.view === 'page' ? S.viewPath : null;
    if (!rel) return false;
    const order = pagesIn(dirOf(rel));
    const at = order.findIndex((p) => p.path === rel);
    const to = at < 0 ? null : order[at + d];
    if (!to) {
      say(d > 0 ? 'This is the last page of ' + dirTitle(dirOf(rel)) + '.' : 'This is the first page of ' + dirTitle(dirOf(rel)) + '.');
      return true;
    }
    goTo(pageHref(to.path, null));
    return true;
  }

  // ------------------------------------------------------------------------------------------- peeks and popovers
  const canHover = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  /**
   * A small popover by `anchor` (the peek, a note, the outline, recently changed): kept on screen, under it, or over it
   * when there is no room under it down to the window's foot (the bottom block at T and P always shows) and more over it.
   */
  function placePop(pop, anchor) {
    const r = anchor.getBoundingClientRect();
    const w = pop.offsetWidth;
    const hgt = pop.offsetHeight;
    const under = footY() - 8 - (r.bottom + 8);
    const over = r.top - 8 - barBottom();
    const below = hgt <= under || (hgt > over && under >= over);
    pop.style.left = Math.max(12, Math.min(r.left, window.innerWidth - 12 - w)) + 'px';
    pop.style.top = (below ? r.bottom + 8 : r.top - 8 - hgt) + 'px';
  }
  const peekLayer = { name: 'peek', close: () => hidePeek(true) };
  function showPeek(a) {
    const rel = a.getAttribute('data-peek');
    const miss = a.getAttribute('data-miss');
    const e = rel ? entryOf(rel) : null;
    if (!rel && !miss) return;
    const kids = miss
      ? [h('p', { class: 'eyebrow', text: dirTitle(dirOf(miss)) }), h('b', { class: 'wk-peek-t', text: pretty(baseOf(miss)) }), h('p', { class: 'wk-peek-miss' }, ic('pen', 12), 'Not written yet. Ask your agent to write it.')]
      : e ? [h('p', { class: 'eyebrow', text: e.type || dirTitle(dirOf(rel)) }), h('b', { class: 'wk-peek-t', text: titleOf(rel) }), e.description ? h('p', { class: 'wk-peek-d', text: e.description }) : null, e.large ? h('p', { class: 'wk-peek-big', text: 'Too large to show here (' + e.size + '): open it in your editor.' }) : null, h('p', { class: 'wk-peek-m' }, 'updated ' + ago(e.updated), e.requests ? [h('span', { class: 'wk-sep', 'aria-hidden': 'true', text: ' · ' }), plural(e.requests, 'open request', 'open requests')] : null)] : null;
    if (!kids) return;
    fill(el.peek, kids);
    el.peek.hidden = false;
    el.peek.classList.toggle('is-miss', Boolean(miss));
    placePop(el.peek, a);
    layers.push(peekLayer);
  }
  function hidePeek(fromStack) {
    clearTimeout(peekTimer);
    clearTimeout(peekHide);
    if (!el || el.peek.hidden) return;
    el.peek.hidden = true;
    if (!fromStack) layers.drop(peekLayer);
  }
  function onPointerOver(ev) {
    if (ev.pointerType !== 'mouse' || !canHover() || !el) return;
    const t = ev.target instanceof Element ? ev.target : null;
    const a = t && t.closest('a[data-peek], a[data-miss]');
    if (t && el.peek.contains(t)) {
      clearTimeout(peekHide);
      return;
    }
    if (!a || !el.hosts.root.contains(a) || a.closest('.wk-nav, .wk-results, .wk-csheet')) return;
    clearTimeout(peekHide);
    if (!el.peek.hidden && el.peek.dataset.for === a.getAttribute('href')) return;
    clearTimeout(peekTimer);
    peekTimer = setTimeout(() => {
      el.peek.dataset.for = a.getAttribute('href');
      showPeek(a);
    }, HOVER_MS);
  }
  function onPointerOut(ev) {
    if (ev.pointerType !== 'mouse' || !el) return;
    const t = ev.target instanceof Element ? ev.target : null;
    const into = ev.relatedTarget instanceof Element ? ev.relatedTarget : null;
    const from = t && (t.closest('a[data-peek], a[data-miss]') || (el.peek.contains(t) ? el.peek : null));
    if (!from) return;
    if (into && (from.contains(into) || el.peek.contains(into) || (into.closest('a[data-peek], a[data-miss]') && into.closest('a[data-peek], a[data-miss]') === from))) return;
    clearTimeout(peekTimer);
    peekHide = setTimeout(() => hidePeek(false), 220);
  }
  /** A popover the shell owns (a footnote, the outline at T, recently changed in the folded nav): one at a time. */
  let popFor = null;
  const popLayer = { name: 'popover', close: () => closePop(true) };
  function openPop(anchor, kids, label, focusIn, cls) {
    closePop(false);
    // a disclosure that opens it says it is open (the outline at T, recently changed)
    if (anchor.hasAttribute('aria-expanded')) anchor.setAttribute('aria-expanded', 'true');
    fill(el.pop, kids);
    el.pop.className = 'wk-pop' + (cls ? ' ' + cls : '');
    el.pop.setAttribute('aria-label', label);
    el.pop.hidden = false;
    placePop(el.pop, anchor);
    popFor = anchor;
    layers.push(popLayer);
    if (focusIn) el.pop.focus({ preventScroll: true });
  }
  function closePop(fromStack) {
    if (!el || el.pop.hidden) return;
    // read before it hides: hiding it moves the focus out at once
    const had = el.pop.contains(document.activeElement);
    el.pop.hidden = true;
    if (!fromStack) layers.drop(popLayer);
    const back = popFor;
    popFor = null;
    if (back && back.hasAttribute('aria-expanded')) back.setAttribute('aria-expanded', 'false');
    if (fromStack && had && back && back.isConnected) back.focus({ preventScroll: true });
  }
  /** A press outside the shell's popover closes it (a press on what opened it toggles it there). */
  function onDocDown(ev) {
    if (!el || el.pop.hidden) return;
    // a press in a modal layer over it (Look closer opened from a note's picture) is that layer's: the popover stays
    // under it, and the focus comes back into it when that layer closes
    const at = stack.indexOf(popLayer);
    if (at >= 0 && stack.slice(at + 1).some((l) => l.modal)) return;
    const t = ev.target instanceof Node ? ev.target : null;
    if (t && (el.pop.contains(t) || (popFor && popFor.contains(t)))) return;
    closePop(false);
  }
  /** A footnote's reference pressed: at W its note in the margin flashes; below W the note opens by it. */
  function openNote(btn) {
    const id = btn.getAttribute('data-fn');
    const side = document.getElementById('wk-side-' + id);
    if (S.size === 'W' && side && side.offsetParent) {
      wash(side);
      return;
    }
    // a reference inside a note's popover opens its note by the reference in the text, the one the popover hangs from
    const at = el.pop.contains(btn) ? popFor : btn;
    const art = at ? at.closest('.wk-article') : null;
    const R = art ? renders.get(art) : null;
    if (!at || !R || !R.notes.has(id)) return;
    // the note drawn anew, never a copy of the end matter's (a copy keeps none of the controls its pictures, sounds and
    // files wire up), on a scratch render: the page's numbers, no ids of its own, nothing joining the page's notes or palette
    const N = { ...R, noIds: true, nums: new Map(R.nums), sides: [], placed: new Set(R.notes.keys()), pal: new Map(), sw: 0, row: '' };
    const label = 'Note ' + btn.textContent;
    // the popover marks its reference open (openPop), and closed again when it closes
    at.setAttribute('aria-expanded', 'false');
    openPop(at, [h('p', { class: 'eyebrow', text: label }), h('div', { class: 'wk-notebody' }, R.notes.get(id).map((c) => block(c, N)))], label, true, 'wk-fnpop');
  }
  /** Clicks the article hands to the shell: a footnote, Back to the text, a gap. */
  function onContentClick(ev) {
    const t = ev.target instanceof Element ? ev.target : null;
    if (!t) return;
    const fn = t.closest('.wk-fnbtn');
    if (fn) return openNote(fn);
    const back = t.closest('[data-back]');
    if (back) {
      const ref = document.getElementById('wk-fnr-' + back.getAttribute('data-back'));
      if (ref) {
        ref.scrollIntoView({ block: 'center' });
        ref.focus({ preventScroll: true });
      }
      return;
    }
    const gap = t.closest('.wk-gap');
    if (gap && S.page) ask.open({ page: S.page.path, section: sectionOf(gap), kind: 'add', quote: gap.getAttribute('data-gap') || '', from: 'gap', opener: gap });
  }
  function onScrollTable(ev) {
    const t = ev.target;
    if (t instanceof Element && t.classList.contains('wk-scroll')) edges(t);
  }
  /** The outline as a popover (the bar's On this page at T). */
  function openOutline() {
    const o = outlineNode(false);
    if (o) openPop(el.onPage, [h('p', { class: 'eyebrow', text: 'On this page' }), o], 'On this page', false);
    spy();
    // the focus on the part being read (the spy marked it), else the first
    const here = el.pop.querySelector('a[aria-current]') || el.pop.querySelector('a');
    if (here instanceof HTMLElement) {
      here.focus({ preventScroll: true });
      here.scrollIntoView({ block: 'nearest' });
    }
  }
  /** Recently changed as a popover (the folded nav's strip). */
  function openRecent(anchor) {
    const recent = S.index ? S.index.pages.slice().sort(newest).slice(0, 5) : [];
    openPop(anchor, [h('p', { class: 'eyebrow', text: 'Recently changed' }), h('ul', { class: 'wk-nrows' }, recent.map((p) => navRow(p, currentRel(), true)))], 'Recently changed', false);
    const first = el.pop.querySelector('a');
    if (first) first.focus({ preventScroll: true });
  }

  // ------------------------------------------------------------------------------------------- toasts
  /** Longer than any toast lasts: the kit's own timer never hides one first (the wiki's timer below does). */
  const HOLD_MS = 2147483647;
  /** The toast on show, its timer, the time it has left and when that time began to run. */
  const T = { node: null, timer: 0, left: 0, at: 0 };
  /** The pointer or the focus is on the toast. */
  const toastHeld = () => Boolean(el && (el.hosts.toasts.matches(':hover') || el.hosts.toasts.contains(document.activeElement)));
  /**
   * The wiki's toasts (WikiCtx.toast): the kit's, at the foot of the window, held while the pointer or the focus is on
   * one (an action stays there to be pressed, WCAG 2.2.1); its time runs on, from where it stopped, once both left it.
   */
  const toast = {
    show(t) {
      if (!kitToast) return null;
      clearTimeout(T.timer);
      T.timer = 0;
      T.node = kitToast.show({ ...t, timeout: HOLD_MS });
      T.left = Math.max(t.timeout === undefined ? 4500 : t.timeout, (t.progress || 0) + 300);
      if (!toastHeld()) runToast();
      return T.node;
    },
    hide() {
      clearTimeout(T.timer);
      T.timer = 0;
      T.node = null;
      if (kitToast) kitToast.hide();
    },
    isOpen: () => Boolean(kitToast && kitToast.isOpen()),
  };
  function holdToast() {
    if (!T.timer) return;
    clearTimeout(T.timer);
    T.timer = 0;
    T.left = Math.max(0, T.left - (performance.now() - T.at));
  }
  function runToast() {
    if (T.timer || !T.node || !T.node.isConnected || toastHeld()) return;
    T.at = performance.now();
    // a toast left after a hold stays long enough to be read again
    T.timer = setTimeout(endToast, Math.max(T.left, 1500));
  }
  /** Its time ran out (never while the pointer or the focus is on it, so the focus is never dropped with it). */
  function endToast() {
    T.timer = 0;
    if (T.node && T.node.isConnected) toast.hide();
  }

  // ------------------------------------------------------------------------------------------- sheets
  const sheetLayer = (name, dialog) => ({ name, modal: true, close: () => dialog.close() });
  /**
   * Contents at T and P: the nav itself (moved into the sheet while it is open) with Find a page at its top, then the
   * page's outline, then the pages (typing in Find a page puts its matches in the outline's place). Opened with a key
   * (C), or with a fine pointer, Find a page has the focus; a touch leaves the focus at the sheet's top (its Close), so
   * no keyboard covers the outline.
   */
  function openContents(byKey) {
    if (!el) return;
    if (S.size === 'W' || S.size === 'L') {
      if (S.folded) setFolded(false);
      el.find.focus();
      el.find.select();
      return;
    }
    const d = el.csheet;
    const o = outlineNode(false);
    if (el.con) el.con.remove();
    el.con = o ? h('section', { class: 'wk-con', hidden: Boolean(S.navQ.trim()) }, h('p', { class: 'eyebrow', text: 'On this page' }), o) : null;
    if (el.con) el.navIn.insertBefore(el.con, el.navScroll);
    fill(d, K.sheetHead({ id: 'wk-contents-t', title: 'Contents', close: () => layers.closeTop(), fk: 'contents-x' }), h('div', { class: 'sheet-body wk-cbody' }, el.hosts.nav));
    d.showModal();
    layers.push(el.contentsLayer);
    placeNavBar(false);
    spy();
    const body = d.querySelector('.sheet-body');
    if (body) body.scrollTop = 0;
    if (byKey || !window.matchMedia('(pointer: coarse)').matches) el.find.focus({ preventScroll: true });
  }
  /** Empty Find a page (the outline of the Contents sheet shows again): false when it was empty. */
  function clearFind() {
    if (!el || !el.find.value) return false;
    el.find.value = '';
    S.navQ = '';
    if (el.con) el.con.hidden = false;
    drawNav();
    return true;
  }
  /** The nav goes back to its place in the layout when the sheet closes, without the sheet's outline (again: nothing to do). */
  function onContentsClose() {
    if (!el) return;
    layers.drop(el.contentsLayer);
    if (el.con) el.con.remove();
    el.con = null;
    if (el.hosts.nav.parentElement !== el.layout) el.layout.prepend(el.hosts.nav);
    placeNavBar(false);
  }
  const KEYS = () => [
    [['／'], 'Search'], [[MAC ? '⌘' : 'Ctrl', 'K'], 'Search'],
    [['E'], 'Ask your agent: the words you selected, the part in view, or the page'], [['F2'], 'Ask your agent (also with single letters off)'],
    [['A'], 'The next question waiting for you'], [['R'], 'Your requests'], [['C'], 'Contents'],
    [['J', '/', 'K'], 'The next or previous heading'], [['[', '/', ']'], 'The previous or next page in this section'],
    [['M'], 'Play or pause the music'], [['?'], 'These shortcuts'], [[MAC ? '⌘' : 'Ctrl', '↵'], 'Send'], [['Esc'], 'Close what is on top'],
  ];
  /** The keys' signs in words. */
  const SPOKEN = { '／': 'Slash', '/': 'or', Ctrl: 'Control', '⌘': 'Command', '↵': 'Enter', '?': 'Question mark', '[': 'Left bracket', ']': 'Right bracket', Esc: 'Escape' };
  /** The shortcut sheet, with the single-letter switch at its top. */
  function openKeys(opener) {
    const d = el.ksheet;
    const keys = KEYS();
    K.fillHelp(d, keys);
    // each key as a screen reader says it ("Slash", "Control Enter", "J or K"), its signs hidden from it
    d.querySelectorAll('dt').forEach((dt, i) => {
      const signs = keys[i] ? keys[i][0] : null;
      if (!Array.isArray(signs)) return;
      for (const x of dt.children) x.setAttribute('aria-hidden', 'true');
      dt.append(sr(signs.map((k) => SPOKEN[k] || k).join(' ')));
    });
    const sw = h('button', { type: 'button', role: 'switch', class: 'wk-switch', 'aria-checked': String(letters()), 'aria-labelledby': 'wk-sw-t', 'aria-describedby': 'wk-sw-d', 'data-fk': 'letters' },
      h('span', { class: 'wk-switch-t' }, h('b', { id: 'wk-sw-t', text: 'Single-letter shortcuts' }), h('span', { id: 'wk-sw-d', text: "Turn off if you use speech input or your screen reader's quick keys." })), h('i', { 'aria-hidden': 'true' }));
    sw.addEventListener('click', () => {
      const on = !letters();
      store.set('letters', on);
      sw.setAttribute('aria-checked', String(on));
      if (el) {
        el.hosts.root.classList.toggle('wk-noletters', !on);
        for (const b of el.hosts.root.querySelectorAll('.wk-askbtn')) b.setAttribute('aria-keyshortcuts', askKeys());
      }
      say(on ? 'Single-letter shortcuts on.' : 'Single-letter shortcuts off.');
    });
    const body = d.querySelector('.sheet-body');
    if (body) body.prepend(sw);
    el.keysOpener = opener || document.activeElement;
    d.showModal();
    layers.push(el.keysLayer);
    sw.focus();
  }

  // ------------------------------------------------------------------------------------------- layers and keys
  /** The layer stack: Esc closes the topmost layer only, and nothing when none is open. */
  const stack = [];
  /**
   * The open layers Back closes: each modal one (Look closer, the note, a sheet) put a history entry of its own over
   * the page's when it opened, with the page's address, so the browser's or the phone's Back closes it and keeps the
   * page (onPop); in the order they opened.
   */
  const held = [];
  const layers = {
    push(layer) {
      const i = stack.indexOf(layer);
      if (i >= 0) stack.splice(i, 1);
      stack.push(layer);
      if (layer.modal && !held.includes(layer)) holdEntry(layer);
      stepCalls();
    },
    drop(layer) {
      const i = stack.indexOf(layer);
      if (i >= 0) stack.splice(i, 1);
      release(layer);
      stepCalls();
    },
    top: () => stack[stack.length - 1] || null,
    closeTop() {
      const layer = stack.pop();
      if (!layer) return false;
      // let go of its entry before it closes: closing may open another layer (the composer gives Look closer back)
      release(layer);
      layer.close();
      stepCalls();
      return true;
    },
    has: (name) => stack.some((l) => l.name === name),
    names: () => stack.map((l) => l.name),
  };
  /** The history state as an object (null when the entry has none). */
  const histState = () => (window.history.state && typeof window.history.state === 'object' ? window.history.state : null);
  /** A new entry's place among the entries: later entries have larger ones (across reloads too: it counts from the clock). */
  let seq = 0;
  const nextSeq = () => (seq = Math.max(Date.now(), seq + 1));
  /**
   * A modal layer opened: an entry of its own over the page's (the same address and visit, one layer deeper), unless
   * the layers are closing for a move or the wiki is not on its own entry (it is leaving). An entry a layer closed
   * since stands for it again (the history does not grow with each Look closer).
   */
  function holdEntry(layer) {
    const st = histState();
    if (!S.open || S.moving || !st || st.wk !== S.entry) return;
    held.push(layer);
    if (typeof st.wkd === 'number' && st.wkd >= held.length) {
      window.history.replaceState({ ...st, wkd: held.length }, '');
      return;
    }
    S.wks = nextSeq();
    window.history.pushState({ ...st, wkd: held.length, wks: S.wks }, '');
  }
  /**
   * A layer closed: Back no longer has it to close. Its entry stays (no traversal of our own that a move made at the
   * same moment could race): Back from it, with nothing left to close there, passes it (onPop).
   */
  function release(layer) {
    const i = held.indexOf(layer);
    if (i >= 0) held.splice(i, 1);
  }
  /**
   * Back or Forward. To another visit's entry (another page, or this page at another heading the owner moved to): the
   * router's move, nothing here. Between the entries of the visit on show (a layer's and the one under it): Back
   * closes the layers above the entry it lands on, top first, each through its own close (drafts kept, the focus
   * given back), and the page stays as it is; a press with no layer to close there (it closed already) passes the
   * entry, on the way the owner went, so no press is ever lost.
   */
  function onPop() {
    if (!S.open || !el) return;
    const st = histState();
    const was = S.wks;
    S.wks = st && typeof st.wks === 'number' ? st.wks : 0;
    if (!st || typeof st.wk !== 'string' || st.wk !== S.entry) return;
    // its address may differ from the one shown (the spy wrote it there since): this traversal moves nothing
    if (!sameAddr(window.location.hash, S.addr)) {
      S.skipRoute = true;
      S.addr = window.location.hash;
    }
    const depth = typeof st.wkd === 'number' ? st.wkd : 0;
    if (depth < held.length) {
      // the layers above that entry close; one a closing layer gives back (Look closer after the composer asked from
      // it, as Esc does) is a new one with an entry of its own, and stays for the next Back
      const above = held.slice(depth);
      for (let guard = 0; guard < 24 && above.some((l) => stack.includes(l)) && layers.closeTop(); guard++);
      // a layer that gives the focus back does so as it closes (or once its dialog's close event comes): one that
      // gave it nowhere leaves it on the part of the page being read, never on the page's body
      setTimeout(() => {
        const a = document.activeElement;
        if (S.open && el && !held.length && (!a || a === document.body)) focusInView();
      }, 60);
      return;
    }
    window.history.go(S.wks > was ? 1 : -1);
  }
  /**
   * A move (a page, a heading, Back or Forward to another entry): every layer that belongs to the page on show closes
   * before the next one draws, top first, through its own close (drafts kept): the modal ones and the shell's passing
   * ones (the peek, a popover, the search, Contents). The asking module's side panel (W, L) is the owner's, not the
   * page's: it stays open across moves. A layer a closing one gives back (Look closer after its composer) closes too.
   */
  function closeForMove() {
    S.moving = true;
    for (let guard = 0; guard < 24; guard++) {
      const l = stack.slice().reverse().find((x) => x.modal || x === peekLayer || x === popLayer || x === searchLayer || (el && x === el.contentsLayer));
      if (!l) break;
      layers.drop(l);
      l.close();
    }
    S.moving = false;
  }
  /**
   * One filled button at a time: while the composer is open its Send is that button, and a view's own call to ask (a
   * page not written yet, a game with no wiki) steps down to a plain one.
   */
  function stepCalls() {
    if (!el) return;
    const asking = layers.has('compose');
    for (const b of el.content.querySelectorAll('.wk-cta')) b.classList.toggle('btn-primary', !asking);
  }
  /** The shell's own passing layers (the peek, a popover, the search, Contents): a move closes them. */
  function closeOwnLayers() {
    for (const l of stack.slice().reverse()) {
      if (l === peekLayer || l === popLayer || l === searchLayer || (el && l === el.contentsLayer)) {
        layers.drop(l);
        l.close();
      }
    }
  }
  /** A field the owner types in: single-letter keys leave it alone. */
  const typingIn = (t) => Boolean(t && (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable || (t.tagName === 'INPUT' && !['button', 'checkbox', 'radio', 'range'].includes(t.type))));
  /**
   * The wiki's keys, one listener for all three modules: the top layer's own keys first (Esc included), then Esc closes
   * the top layer; a modal layer stops the rest; then the media module's and the asking module's scoped keys, then
   * the page's keys. Space, arrows and N are never bound here: they scroll the page.
   */
  function onKey(ev) {
    if (!S.open || !el || ev.defaultPrevented) return;
    const top = layers.top();
    if (top && top.keys && top.keys(ev)) {
      ev.preventDefault();
      ev.stopPropagation();
      return;
    }
    if (ev.key === 'Escape') {
      if (layers.closeTop()) {
        ev.preventDefault();
        ev.stopPropagation();
      }
      return;
    }
    if (top && top.modal) return;
    if (media.keys(ev) || ask.keys(ev) || pageKey(ev)) ev.preventDefault();
  }
  function pageKey(ev) {
    const mod = ev.ctrlKey || ev.metaKey;
    const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
    const did = (name) => {
      S.lastKey = name;
      return true;
    };
    if (mod && !ev.altKey && k === 'k') return openSearch() && did('search');
    if (ev.key === 'F2' && !mod && !ev.altKey) {
      ask.keyAsk();
      return did('ask');
    }
    if (mod || ev.altKey || typingIn(ev.target) || K.ignoredRepeat(ev, k)) return false;
    if (ev.key === '/') return openSearch() && did('search');
    if (ev.key === '?') {
      openKeys(document.activeElement);
      return did('help');
    }
    if (!letters() || ev.shiftKey || ev.key.length !== 1) return false;
    if (k === 'e') ask.keyAsk();
    else if (k === 'a') ask.nextQuestion();
    else if (k === 'r') ask.toggleRequests();
    else if (k === 'm') return media.togglePlay() && did('play');
    else if (k === 'c') openContents(true);
    else if (k === 'j' || k === 'k') return stepHeading(k === 'j' ? 1 : -1) && did(k === 'j' ? 'next-heading' : 'previous-heading');
    else if (k === '[' || k === ']') return stepPage(k === ']' ? 1 : -1) && did(k === ']' ? 'next-page' : 'previous-page');
    else return false;
    return did({ e: 'ask', a: 'question', r: 'requests', c: 'contents' }[k]);
  }
  /** Every part of the wiki but `keep` inert (null: all live again); the toasts and the announcer stay live. */
  function setInert(keep) {
    if (!el) return;
    for (const child of el.hosts.root.children) {
      if (child === el.hosts.toasts || child === el.say) continue;
      child.inert = Boolean(keep) && child !== keep && !child.contains(keep);
    }
  }

  // ------------------------------------------------------------------------------------------- layout
  /** The size class from the window's width (CSS px). */
  const sizeNow = () => {
    for (const [name, query] of SIZES) if (window.matchMedia(query).matches) return name;
    return 'P';
  };
  function onSize() {
    const size = sizeNow();
    if (size === S.size) return;
    S.size = size;
    if (el) {
      el.hosts.root.setAttribute('data-size', size);
      if (el.csheet.open) el.csheet.close();
      closeOwnLayers();
      mountSearch();
      applyFold();
      fitWhere();
      noteRefs();
    }
    const l = { size: S.size, folded: ctxFolded() };
    media.onLayout(l);
    ask.onLayout(l);
    relayout();
    placeNavBar(false);
  }
  /** The search's field and results: in the bar (W, L), in their sheet (T, P). */
  function mountSearch() {
    if (!el) return;
    const sheet = S.size === 'T' || S.size === 'P';
    if (sheet) {
      if (el.searchBox.parentElement !== el.ssTop) el.ssTop.prepend(el.searchBox);
      if (el.results.parentElement !== el.ssBody) el.ssBody.append(el.results);
      el.results.hidden = false;
    } else {
      if (el.searchBox.parentElement !== el.searchSlot) el.searchSlot.append(el.searchBox);
      if (el.results.parentElement !== el.pops) el.pops.append(el.results);
      el.results.hidden = !layers.has('search');
    }
    el.results.classList.toggle('is-sheet', sheet);
  }
  function onWindowResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      checkTables();
      placeResults();
      placeNavBar(false);
      fitWhere();
      relayout();
    }, 100);
  }
  /** The margin pass on the next frame. */
  function relayout() {
    if (placeFrame) return;
    placeFrame = requestAnimationFrame(() => {
      placeFrame = 0;
      if (S.open && el) ask.place();
    });
  }

  // ------------------------------------------------------------------------------------------- the frame
  function build() {
    const navList = h('div', { class: 'wk-navlist' });
    const navBar = h('span', { class: 'wk-navbar', 'aria-hidden': 'true' });
    const find = h('input', { class: 'input wk-find', type: 'search', placeholder: 'Find a page', 'aria-label': 'Find a page', maxlength: 120, autocomplete: 'off', 'data-fk': 'find' });
    const fold = K.iconBtn('side', 'Hide pages', () => setFolded(true), 'fold', 'btn btn-ghost btn-icon wk-foldbtn');
    const stripShow = K.iconBtn('toc', 'Show pages', () => setFolded(false), 'strip-show', 'btn btn-ghost btn-icon');
    const stripRecent = K.iconBtn('history', 'Recently changed', () => openRecent(stripRecent), 'strip-recent', 'btn btn-ghost btn-icon');
    stripRecent.setAttribute('aria-expanded', 'false');
    stripRecent.setAttribute('aria-controls', 'wk-pop');
    const stripSearch = K.iconBtn('search', 'Search', () => openSearch(), 'strip-search', 'btn btn-ghost btn-icon');
    const navScroll = h('div', { class: 'wk-navscroll' }, navBar, navList);
    // once the list has scrolled, its rows fade out under the nav's head (WIKI_CSS), as they do over its foot
    navScroll.addEventListener('scroll', () => navScroll.classList.toggle('is-down', navScroll.scrollTop > 0), { passive: true });
    const navIn = h('div', { class: 'wk-navin' },
      h('div', { class: 'wk-navhead' }, h('div', { class: 'wk-findbox' }, ic('search', 14, 'wk-findic'), find), fold),
      navScroll,
      h('div', { class: 'wk-strip' }, stripShow, stripRecent, stripSearch));
    const navFoot = h('div', { class: 'wk-navfoot' });
    const content = h('div', { class: 'wk-content' });
    const dock = h('div', { class: 'wk-dockslot' });
    const thumbs = h('div', { class: 'wk-thumbbar', role: 'toolbar', 'aria-label': 'Wiki' });
    const search = h('input', { class: 'wk-sinput', type: 'search', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'wk-results', 'aria-autocomplete': 'list', 'aria-keyshortcuts': MAC ? '/ Meta+K' : '/ Control+K', 'aria-label': 'Search the wiki', placeholder: 'Search the wiki', maxlength: 200, autocomplete: 'off', spellcheck: 'false', 'data-fk': 'search' });
    const searchBox = h('div', { class: 'wk-search' }, ic('search', 16, 'wk-sic'), search, K.kbd('/'));
    const results = h('div', { class: 'wk-results', id: 'wk-results', role: 'listbox', 'aria-label': 'Search the wiki', hidden: true });
    const reqBtn = h('button', { type: 'button', class: 'wk-reqbtn', 'data-fk': 'requests' });
    const onPage = h('button', { type: 'button', class: 'wk-barbtn wk-bariconbtn wk-onpage', 'aria-label': 'On this page', title: 'On this page', 'aria-expanded': 'false', 'aria-controls': 'wk-pop', 'data-fk': 'onpage', hidden: true }, ic('hash', 16), h('span', { text: 'On this page' }));
    const searchIcon = K.iconBtn('search', 'Search the wiki', () => openSearch(), 'search-icon', 'wk-barbtn wk-bariconbtn wk-tonly');
    const contentsIcon = K.iconBtn('toc', 'Contents', () => openContents(false), 'contents-icon', 'wk-barbtn wk-bariconbtn wk-tonly');
    const help = K.iconBtn('kbd', 'Keyboard shortcuts', () => openKeys(help), 'help', 'wk-barbtn wk-bariconbtn wk-help');
    const where = h('p', { class: 'wk-where', 'aria-live': 'off' });
    const gameTitle = h('span', { class: 'wk-gt', text: env.title() });
    const searchSlot = h('div', { class: 'wk-searchslot' });
    const home = h('a', { class: 'wk-home', href: '#/', 'aria-label': 'Back to Home', 'data-fk': 'home' }, ic('left', 14), h('span', { text: 'Home' }));
    home.addEventListener('click', (ev) => {
      ev.preventDefault();
      env.home();
    });
    const load = h('div', { class: 'wk-load', hidden: true, 'aria-hidden': 'true' });
    const bar = h('header', { class: 'wk-bar' }, h('div', { class: 'wk-bar-in' },
      h('a', { class: 'wk-id', href: '#/wiki/', title: "The wiki's front page" }, env.mark(), gameTitle),
      home, where, h('span', { class: 'grow' }), searchSlot, searchIcon, onPage, contentsIcon, reqBtn, help), load);
    const thumb = (icon, label, run, fk) => {
      const b = h('button', { type: 'button', class: 'wk-thumb', 'data-fk': fk }, ic(icon, 20), h('span', { text: label }));
      b.addEventListener('click', run);
      return b;
    };
    const thumbReq = thumb('message', 'Requests', () => ask.toggleRequests(), 'thumb-requests');
    fill(thumbs, thumb('toc', 'Contents', () => openContents(false), 'thumb-contents'), thumb('search', 'Search', () => openSearch(), 'thumb-search'), thumb('pen', 'Ask', () => ask.keyAsk(), 'thumb-ask'), thumbReq);
    const csheet = h('dialog', { class: 'sheet wk-csheet', 'aria-labelledby': 'wk-contents-t' });
    const ksheet = h('dialog', { class: 'sheet sheet-sm wk-ksheet', 'aria-labelledby': 'wk-keys-t' });
    // no tab stop of its own (a scroller is one by default): its rows are reached with the arrows from the field
    const ssBody = h('div', { class: 'sheet-body wk-ssbody', tabindex: '-1' });
    // the search as a sheet (T, P): the field with a way out beside it, the results under it
    const ssCancel = h('button', { type: 'button', class: 'btn btn-quiet wk-sscancel', 'data-fk': 'search-cancel', text: 'Cancel' });
    ssCancel.addEventListener('click', () => {
      layers.drop(searchLayer);
      closeSearch(true, true);
    });
    const ssTop = h('div', { class: 'wk-sstop' }, ssCancel);
    const ssheet = h('dialog', { class: 'sheet wk-ssheet', 'aria-label': 'Search the wiki' }, ssTop, ssBody);
    // no live region: the announcer says the change once (drawUpdated)
    const updBox = h('div', { class: 'wk-updbox' });
    const jumpBox = h('div', { class: 'wk-jumpbox' });
    const peek = h('div', { class: 'wk-peek', role: 'tooltip', hidden: true });
    const pop = h('div', { class: 'wk-pop', id: 'wk-pop', role: 'dialog', tabindex: '-1', hidden: true });
    const pops = h('div', { class: 'wk-pops' }, peek, pop, results);
    const hosts = {
      // wk-noletters: the single-letter keys are off, and their hints give way to the keys that still work
      root: h('div', { class: 'wk' + (letters() ? '' : ' wk-noletters'), 'data-size': S.size }),
      bar,
      nav: h('nav', { class: 'wk-nav', 'aria-label': 'Wiki pages' }, navIn, navFoot),
      navFoot,
      // the main landmark (the skip link's target): Home hides its own page frame while the wiki shows
      // no tabindex: a press in the text never focuses the whole column (the next Tab would start at its top again)
      col: h('main', { class: 'wk-col', id: 'wk-main' }, updBox, content, jumpBox),
      panel: h('div', { class: 'wk-panelhost' }),
      bottom: h('div', { class: 'wk-bottom' }, dock, thumbs),
      dock,
      sheets: h('div', { class: 'wk-sheets' }, csheet, ksheet, ssheet),
      overlay: h('div', { class: 'wk-overlay' }),
      toasts: h('div', { class: 'toasts' }),
    };
    const layout = h('div', { class: 'wk-layout' }, hosts.nav, hosts.col);
    el = {
      hosts, layout, navIn, navScroll, con: null, navList, navBar, find, stripShow, content, col: hosts.col, search, searchBox, searchSlot, results, reqBtn, thumbReq, onPage, where, gameTitle, load,
      off: h('div', { class: 'wk-off', role: 'status' }), csheet, ksheet, ssheet, ssTop, ssBody, updBox, jumpBox, peek, pop, pops,
      say: h('div', { class: 'sr', role: 'status', 'aria-live': 'polite' }),
      contentsLayer: null, keysLayer: null, keysOpener: null,
    };
    // the sheet's close event can come a while after its close: the nav goes back at once (and the event finds it there);
    // Esc clears Find a page first, as it does the search
    el.contentsLayer = {
      name: 'contents',
      modal: true,
      close: () => {
        csheet.close();
        onContentsClose();
      },
      keys: (ev) => ev.key === 'Escape' && clearFind(),
    };
    el.keysLayer = sheetLayer('help', ksheet);
    kitToast = K.toaster(hosts.toasts);
    say = K.announcer(el.say);
    const skip = h('a', { class: 'wk-skip', href: '#wk-main', text: 'Skip to the page' });
    skip.addEventListener('click', (ev) => {
      ev.preventDefault();
      const h1 = content.querySelector('h1');
      if (h1) {
        if (!h1.hasAttribute('tabindex')) h1.setAttribute('tabindex', '-1');
        h1.focus();
      } else focusInView();
    });
    fill(hosts.root, skip, bar, el.off, layout, hosts.panel, hosts.bottom, hosts.sheets, hosts.overlay, pops, hosts.toasts, el.say,
      h('span', { id: 'wk-fresh-word', hidden: true, text: 'Changed just now' }), h('span', { id: 'wk-seen-word', hidden: true, text: 'Changed since you last read' }));
    fill(env.root, hosts.root);

    // the parts' own behaviour
    find.addEventListener('input', () => {
      S.navQ = find.value;
      // in the Contents sheet, the matches take the outline's place
      if (el && el.con) el.con.hidden = Boolean(S.navQ.trim());
      drawNav();
      // how many pages match, said once the typing rests
      clearTimeout(findTimer);
      findTimer = setTimeout(() => {
        const q = S.navQ.trim();
        if (!q || !el) return;
        const n = Math.min(30, matchPages(q).length);
        // no match: the words the nav shows for it
        say(n ? plural(n, 'page matches', 'pages match') : 'No page called "' + q + '".');
      }, 500);
    });
    find.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowDown') {
        const first = navList.querySelector('a, button');
        if (first) {
          ev.preventDefault();
          first.focus();
        }
      } else if (ev.key === 'Enter' && S.navQ.trim()) {
        const hit = matchPages(S.navQ.trim())[0];
        if (hit) {
          ev.preventDefault();
          goTo(pageHref(hit.path, null));
        }
      } else if (ev.key === 'Escape') clearFind();
    });
    navList.addEventListener('keydown', (ev) => {
      if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
      const items = [...navList.querySelectorAll('a, button')];
      const at = items.findIndex((x) => x === document.activeElement);
      if (at < 0) return;
      ev.preventDefault();
      if (ev.key === 'ArrowUp' && at === 0) return find.focus();
      const next = items[at + (ev.key === 'ArrowDown' ? 1 : -1)];
      if (next) next.focus();
    });
    navList.addEventListener('click', (ev) => {
      // a page picked in the Contents sheet: the sheet closes as the page moves
      if (ev.target instanceof Element && ev.target.closest('a[href]') && el && el.csheet.open) layers.closeTop();
    });
    search.addEventListener('input', onSearchInput);
    search.addEventListener('focus', (ev) => {
      // the field reached by a press or Tab: Esc gives the focus back to what had it
      if (!layers.has('search')) searchFrom = focusable(ev.relatedTarget);
      showResults();
    });
    search.addEventListener('blur', () => {
      // the bar's field: the results close with the focus (a click on a row keeps it: mousedown is held)
      setTimeout(() => {
        if (el && document.activeElement !== el.search && (S.size === 'W' || S.size === 'L') && layers.has('search')) {
          layers.drop(searchLayer);
          closeSearch(true);
        }
      }, 0);
    });
    reqBtn.addEventListener('click', () => ask.toggleRequests());
    onPage.addEventListener('click', () => openOutline());
    csheet.addEventListener('close', onContentsClose);
    ksheet.addEventListener('close', () => {
      layers.drop(el.keysLayer);
      const back = el.keysOpener;
      el.keysOpener = null;
      // its close event comes after its closing: a key pressed since (/ for the search) keeps the focus it moved; the
      // dialog's own return to its opener is checked like any other (nothing had the focus after a press in the text:
      // the part being read takes it)
      const now = document.activeElement;
      if (!now || now === document.body || now === back || ksheet.contains(now)) focusBack(back);
    });
    ssheet.addEventListener('close', () => {
      layers.drop(searchLayer);
      el.search.setAttribute('aria-expanded', 'false');
    });
    K.modals([csheet, ksheet, ssheet]);
    content.addEventListener('click', onContentClick);
    pop.addEventListener('click', onContentClick);
    content.addEventListener('scroll', onScrollTable, true);
    hosts.root.addEventListener('pointerover', onPointerOver);
    // a toast holds while the pointer or the focus is on it
    hosts.toasts.addEventListener('pointerenter', holdToast);
    hosts.toasts.addEventListener('focusin', holdToast);
    hosts.toasts.addEventListener('pointerleave', () => setTimeout(runToast, 0));
    hosts.toasts.addEventListener('focusout', () => setTimeout(runToast, 0));
    hosts.root.addEventListener('pointerout', onPointerOut);
    if (typeof ResizeObserver === 'function') {
      let footH = 0;
      bottomObserver = new ResizeObserver((list) => {
        if (!el) return;
        for (const e of list) {
          if (e.target === navFoot) {
            // the dock came into the nav's foot (or grew): the current row stays above the fade
            const hgt = navFoot.offsetHeight;
            if (hgt > footH) showNavRow();
            footH = hgt;
            continue;
          }
          const px = Math.round(el.hosts.bottom.getBoundingClientRect().height) + 'px';
          el.hosts.root.style.setProperty('--wk-bottom', px);
          // the document's scroll padding keeps a focused element clear of it
          document.documentElement.style.setProperty('--wk-sb', px);
        }
      });
      bottomObserver.observe(hosts.bottom);
      bottomObserver.observe(navFoot);
    }
    mountSearch();
    applyFold();
    // the bar's words take their width once the brand face is in
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => fitWhere(), () => {});
  }

  // ------------------------------------------------------------------------------------------- the article's anchors
  /** The open page's prose element, else null. */
  const proseEl = () => (el ? el.content.querySelector('.wk-prose') : null);
  /** The top-level block of the prose that holds `node`, else null. */
  function blockOf(node) {
    const prose = proseEl();
    if (!prose || !node) return null;
    let x = node.nodeType === 1 ? node : node.parentElement;
    while (x && x.parentElement !== prose) x = x.parentElement;
    return x && x.parentElement === prose ? x : null;
  }
  const blockEl = (id) => (el ? el.content.querySelector('.wk-prose [data-b="' + CSS.escape(id) + '"]') : null);
  /** The text of the heading above `node` in the prose ('' when none). */
  function sectionOf(node) {
    for (let x = blockOf(node); x; x = x.previousElementSibling) {
      if (!/^H[1-6]$/.test(x.tagName)) continue;
      const slug = x.getAttribute('data-slug') || '';
      const t = S.page && S.page.toc.find((e) => e.slug === slug);
      const words = x.querySelector('.wk-ht');
      return t ? t.text : ((words || x).textContent || '').trim();
    }
    return '';
  }

  // ------------------------------------------------------------------------------------------- the context
  /** What the shell shares with the media module and the asking module (WikiCtx). */
  const ctx = {
    K, P, env,
    media: null,
    ask: null,
    hosts: () => (el ? el.hosts : null),
    isOpen: () => S.open,
    index: () => S.index,
    page: () => ((S.view === 'page' || S.view === 'cover') && S.shown && S.page && S.page.path === S.shown.path ? S.page : null),
    render: () => render(false, []),
    shell: () => (S.index ? S.index.shell : null),
    now,
    loadPage,
    getJson,
    go: (to) => env.go(to),
    pageHref: (rel, anchor) => pageHref(rel, anchor || null),
    dirHref,
    dirOf,
    titleOf,
    inlines: (c, page) => inl(c, newRender(page)),
    plainOf,
    pretty,
    ago,
    blockOf,
    blockEl,
    sectionOf,
    off: () => env.off(),
    reconnecting: () => S.fails > 0 && !env.off(),
    post,
    pollNow: () => poll(),
    toast,
    say: (text) => say(text),
    layers,
    letters,
    setInert,
    size: () => S.size,
    folded: () => ctxFolded(),
    relayout,
    focusBack,
    redraw: (force) => draw(force),
    store,
  };
  const media = W.media(K, P, ctx);
  const ask = W.ask(K, P, ctx);
  ctx.media = media;
  ctx.ask = ask;
  const sizeQueries = SIZES.map(([, q]) => window.matchMedia(q));
  /** A page left (another move, the wiki closed, the tab hidden): what the viewer saw of it is kept. */
  function leavePage() {
    if (S.shown && S.page && S.page.path === S.shown.path) keepSeen(S.page);
  }
  const onHide = () => {
    if (document.hidden && S.open) leavePage();
  };
  // a tab shown again asks at once
  const onVisible = () => {
    if (!document.hidden && S.open && !S.stopped) poll();
  };

  // ------------------------------------------------------------------------------------------- Home's controls
  return {
    open(path, anchor) {
      // a stopped Home opens no wiki; one already open keeps moving within itself (its band says the owner can read on)
      if (env.off() && !S.open) return false;
      if (typeof path !== 'string' || path.length > 300 || path.split('/').some((s) => s === '..' || s === '.')) return false;
      // the address this move came to; a spy pass still waiting from the place before has nothing to write
      S.addr = window.location.hash;
      cancelAnimationFrame(spyFrame);
      spyFrame = 0;
      const first = !S.open;
      if (first) {
        S.open = true;
        S.stopped = false;
        S.fails = 0;
        S.drawn = {};
        S.shown = null;
        S.view = 'loading';
        S.firstNews = true;
        S.newsKey = '';
        S.barKey = '';
        S.visitSet = false;
        S.lastVisit = typeof store.get('visit') === 'string' ? store.get('visit') : null;
        S.size = sizeNow();
        S.folded = store.get('nav') === 'folded';
        // the document's scroll padding (WIKI_CSS) while the wiki shows, and the tab's title to give back
        document.documentElement.classList.add('wk-on');
        S.tabTitle = document.title;
        build();
        for (const q of sizeQueries) q.addEventListener('change', onSize);
        document.addEventListener('keydown', onKey, true);
        document.addEventListener('pointerdown', onDocDown, true);
        document.addEventListener('visibilitychange', onVisible);
        document.addEventListener('visibilitychange', onHide);
        window.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('resize', onWindowResize);
        window.addEventListener('pagehide', leavePage);
        window.addEventListener('popstate', onPop);
        media.start();
        ask.start();
      }
      // which history entry this is: one seen before (back, forward) returns to where it was; a new one starts at the top
      const st = window.history.state && typeof window.history.state === 'object' ? window.history.state : null;
      let key = st && typeof st.wk === 'string' ? st.wk : '';
      // Back or Forward between two entries of the visit on show (a layer's): onPop did what it does, nothing moves
      const skip = S.skipRoute;
      S.skipRoute = false;
      if (skip && !first && key && key === S.entry) return true;
      const back = Boolean(key) && key !== S.entry;
      if (!key) {
        key = 'wk' + Date.now().toString(36) + '-' + ++S.entries;
        S.wks = nextSeq();
        // wkb: the wiki's entry this one was opened from, the one just before it for as long as it lasts (none when the
        // wiki opens on it: the entry before is another part of Home, another site or nothing)
        window.history.replaceState({ ...(st || {}), wk: key, wks: S.wks, wkb: first ? '' : S.entry }, '');
      } else S.wks = st && typeof st.wks === 'number' ? st.wks : 0;
      const samePlace = !first && path === S.path;
      if (samePlace) {
        // the same page at another heading (a link in the page), or its own address again: scroll, no redraw
        if (S.entry && S.entry !== key) {
          scrollMemo.set(S.entry, window.scrollY);
          focusMemo.set(S.entry, focusLoc());
        }
        closeForMove();
        S.entry = key;
        S.anchor = typeof anchor === 'string' && anchor ? anchor : null;
        if (!S.ready) return true;
        const find = S.find && S.page && S.find.rel === S.page.path ? S.find.q : '';
        S.find = null;
        if (find && showFind(find)) return true;
        if (back && scrollMemo.has(key)) {
          window.scrollTo(0, scrollMemo.get(key));
          focusReturn(findLoc(focusMemo.get(key) || null));
        } else if (S.anchor) {
          if (!goHeading(S.anchor, false)) toast.show({ text: "That part isn't on this page any more.", icon: 'info' });
        } else {
          window.scrollTo(0, 0);
          const h1 = el.content.querySelector('h1');
          if (h1) h1.focus({ preventScroll: true });
        }
        return true;
      }
      if (!first) {
        if (S.entry) {
          scrollMemo.set(S.entry, window.scrollY);
          focusMemo.set(S.entry, focusLoc());
        }
        leavePage();
        // the layers of the page left close before the modules let it go (Look closer gives the page back its life)
        closeForMove();
        media.onLeave(S.viewPath);
        ask.onLeave(S.viewPath);
      }
      closeForMove();
      hidePeek(false);
      S.entry = key;
      S.restoreY = back && scrollMemo.has(key) ? scrollMemo.get(key) : null;
      S.restoreAt = S.restoreY !== null ? focusMemo.get(key) || null : null;
      S.path = path;
      S.anchor = typeof anchor === 'string' && anchor ? anchor : null;
      S.arrive = true;
      S.fetching = pageRel() || '';
      S.missing = null;
      S.failed = '';
      S.pending = null;
      S.fresh = new Set();
      S.seenDiff = [];
      S.seenStep = 0;
      S.gapStep = 0;
      S.jump = [];
      S.jumpSeen = new Set();
      S.lastChanged = [];
      S.navQ = '';
      if (el) {
        el.find.value = '';
        drawJump();
      }
      const rel = pageRel();
      if (rel && (!S.page || S.page.path !== rel) && cache.has(rel)) S.page = cache.get(rel);
      S.ready = false;
      draw();
      poll();
      return true;
    },
    close() {
      if (!S.open) return;
      if (S.entry) {
        scrollMemo.set(S.entry, window.scrollY);
        focusMemo.set(S.entry, focusLoc());
      }
      leavePage();
      // every layer closes, top first (one a closing one gives back too), and none puts an entry over Home's
      S.moving = true;
      for (let guard = 0; guard < 24 && layers.closeTop(); guard++);
      S.moving = false;
      held.length = 0;
      window.removeEventListener('popstate', onPop);
      media.stop();
      ask.stop();
      for (const q of sizeQueries) q.removeEventListener('change', onSize);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDocDown, true);
      document.removeEventListener('visibilitychange', onVisible);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onWindowResize);
      window.removeEventListener('pagehide', leavePage);
      if (headObserver) headObserver.disconnect();
      if (bottomObserver) bottomObserver.disconnect();
      headObserver = null;
      bottomObserver = null;
      S.open = false;
      S.gen += 1;
      S.job += 1;
      S.entry = '';
      S.path = '';
      S.view = 'loading';
      S.shown = null;
      clearTimeout(S.timer);
      clearTimeout(searchTimer);
      clearTimeout(findTimer);
      clearTimeout(peekTimer);
      clearTimeout(peekHide);
      stopWait();
      cancelAnimationFrame(placeFrame);
      cancelAnimationFrame(spyFrame);
      placeFrame = 0;
      spyFrame = 0;
      toast.hide();
      if (typeof CSS !== 'undefined' && CSS.highlights) CSS.highlights.delete('wk-hit');
      fill(env.root);
      document.documentElement.classList.remove('wk-on');
      document.documentElement.style.removeProperty('--wk-sb');
      document.title = S.tabTitle;
      el = null;
      heads = [];
      S.drawn = {};
    },
    isOpen: () => S.open,
    refresh() {
      if (S.open) draw();
    },
    hooks() {
      if (!S.open) return null;
      return {
        ready: () => S.ready,
        view: () => ({ kind: S.view, path: S.viewPath }),
        index: () => S.index,
        page: () => {
          const p = ctx.page();
          return { path: p ? p.path : S.viewPath, version: p ? p.version : '', blocks: p ? p.blocks.map((b) => b.id) : [], changed: S.lastChanged.slice(), view: S.view };
        },
        pageData: () => ctx.page(),
        nav: () => ({ folded: ctxFolded() }),
        letters,
        layers: () => layers.names(),
        size: () => S.size,
        search: (q) => {
          openSearch();
          el.search.value = q;
          return runSearch();
        },
        poll: () => poll(),
        lastKey: () => S.lastKey,
        ...media.hooks(),
        ...ask.hooks(),
      };
    },
  };
};
