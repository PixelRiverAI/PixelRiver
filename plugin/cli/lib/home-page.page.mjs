// The Home page's browser app (homeApp), moved unchanged out of home-page.mts, which sends its text into the page as
// source text (`(${homeApp.toString()})(...)`). It stays JavaScript so the text that ships is the text written here;
// home-page.page.d.mts declares its type, and tsconfig.page.json checks it as the browser code it is.

/**
 * The theme the address needs, from the page's head, before anything is drawn. The Style Browser
 * (`#/review/styles`) is night whatever the system's theme, but its night comes from its shell, which the app makes,
 * and the app is a script of more than a megabyte at the end of the body: the frames drawn while the browser reads it
 * would have the system's ground. So the head puts the kit's forced dark theme (`data-theme="dark"`) on the root
 * element for that address, and homeApp takes it off in the same task its router shows the address, when the place
 * shown holds its own theme. Any other address is left to follow the system.
 */
export const homeFirstTheme = function homeFirstTheme() {
  'use strict';
  // the router's reading of the address (review-kit.page.mjs router): the path without a query, its segments
  const segs = window.location.hash.slice(1).split('?')[0].split('/').filter(Boolean);
  if (segs.length === 2 && segs[0] === 'review' && segs[1] === 'styles') document.documentElement.setAttribute('data-theme', 'dark');
};

/**
 * The page's app, sent as source text and run with the review kit, the reviews (./review-page.mts `reviews`), the
 * parts they build with and the wiki's viewer (its three modules: ./wiki-view.page.mjs `wikiView`, the shell, with
 * ./wiki-media.page.mjs and ./wiki-ask.page.mjs), and the Workshop (./workshop.page.mjs `workshopView` and the
 * modules beside it). It draws the data block the server
 * wrote, asks `api/home` for news (every 2 s while the tab shows, once a minute while it is hidden) and redraws only the
 * parts whose data changed. Every text goes in with textContent. `#/review/<id>` shows a review in place of the page,
 * `#/wiki/<page>` the wiki (`#/wiki/` its front page, `#/wiki/<folder>/` a folder), `#/workshop` the Workshop (its
 * Library, `#/workshop/thing/<id>` a thing, `#/workshop/recipes` the shelf); `#/` is the page.
 */
export const homeApp = function homeApp(K, reviews, reviewParts, wikiParts, workshopParts, parts) {
  'use strict';
  const { h, fill, ic } = K;
  // this script's CSP nonce: a review's 3D viewer loads its module script with it (the page allows no other script)
  const NONCE = (document.currentScript && document.currentScript.nonce) || '';
  const boot = K.readData() || {};
  const app = document.getElementById('app');
  const reviewBox = document.getElementById('review');
  const wikiBox = document.getElementById('wiki');
  const workshopBox = document.getElementById('workshop');
  const objectBox = document.getElementById('objects');
  const token = /** @type {Partial<HTMLInputElement>} */ (document.querySelector('#send input[name="token"]') || {}).value || '';
  const ICONS = { mark: 'image', pick: 'scale', styles: 'grid', take: 'side', result: 'check-circle', play: 'play', key: 'key', approve: 'shield', decide: 'target', answer: 'message' };
  const IN_CHAT = 'Answer your agent in chat.';
  const KEEP_OPEN = 'Keep this tab open while you make the game. If it stops, ask your agent for Home.';
  /** home: the data; off: 'stopped' or 'newer' once the server is gone; closed: no answer will come any more. */
  const S = { home: boot.home || null, title: boot.title || '', trouble: boot.trouble || null, launch: boot.launch || null, off: null, offAt: null, closed: false, all: false, sending: false, fails: 0 };
  // the server's clock: "asked 14 min ago" then agrees with what the agent is told
  let clock = { server: Date.parse(boot.now) || Date.now(), local: performance.now() };
  const now = () => clock.server + (performance.now() - clock.local);

  K.mount(() => {
    const el = {
      title: h('h1', { class: 'home-title' }),
      pills: h('div', { class: 'home-pills' }),
      agent: h('p', { class: 'agent home-agent', hidden: true }),
      notices: h('div', { class: 'home-notices' }),
      said: h('p', { class: 'home-said', hidden: true }),
      turn: h('section', { class: 'home-sec', 'aria-labelledby': 'home-turn' }),
      game: h('section', { class: 'home-sec', 'aria-labelledby': 'home-game' }),
      look: h('div', { class: 'home-card home-look' }),
      frame: h('div'),
      under: h('div'),
      plan: h('div', { class: 'home-card home-plan' }),
      sofar: h('section', { class: 'home-sec', 'aria-labelledby': 'home-sofar', hidden: true }),
      recent: h('div', { class: 'st-recent' }),
      studio: h('div', { class: 'st-prompt' }),
      keep: h('p', { class: 'home-keep', hidden: true, text: KEEP_OPEN }),
      toasts: h('div', { class: 'toasts' }),
      say: h('div', { class: 'sr', role: 'status', 'aria-live': 'polite' }),
    };
    const mark = /** @type {HTMLTemplateElement} */ (document.getElementById('pr-mark'));
    // the wiki, always one press away: a link (no button, so a stopped Home disables nothing here; the wiki refuses to
    // open then, and the link says so), with the owner's open requests and a dot while the agent asks them something
    const wikiLink = h('a', { class: 'home-wiki', href: '#/wiki/', 'aria-label': 'Wiki' }, ic('book', 16), h('span', { class: 'home-wiki-l', text: 'Wiki' }));
    wikiLink.addEventListener('click', (ev) => {
      if (S.off) ev.preventDefault();
    });
    const wsLink = h('a', { class: 'home-wiki ws-link', href: '#/workshop/objects', 'aria-label': 'Game objects', title: 'Game objects' }, ic('cube', 16), h('span', { class: 'home-wiki-l', text: 'Objects' }));
    wsLink.addEventListener('click', (ev) => {
      if (S.off) ev.preventDefault();
    });
    let planner = null;
    const getPlanner = () => planner ??= parts.newGame(K, parts.gameBriefKit, token, () => {
      if (route.current() === '/new-game' || route.current() === '/new-game/style') route.go('/');
    }, () => S.home?.title || S.title, () => S.home?.turns?.find((r) =>
      r.state === 'waiting' && typeof r.to === 'string' && r.to.startsWith('/review/')),
    () => S.home?.game?.target ? 'f/0?v=' + encodeURIComponent(S.home.game.target.at) : '',
    { kit: reviewParts.noteKit, autoName: reviewParts.autoName, shell: boot.noteShell || null });
    const planGame = () => { if (!S.off) route.go('/new-game'); };
    const preferences = h('div', { hidden: true });
    const settings = h('a', { class: 'home-wiki', href: '#/settings', 'aria-label': 'Settings', title: 'Settings' },
      ic('more', 16), h('span', { class: 'home-wiki-l' }, 'Settings'));
    const newGame = h('button', { type: 'button', class: 'home-wiki', 'aria-label': 'New game', title: 'New game', on: { click: planGame } },
      ic('plus', 16), h('span', { class: 'home-wiki-l', text: 'New game' }));
    // the page's own scroll is Home's: back from the wiki, it returns to where the owner was
    if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
    fill(app,
      h('header', { class: 'home-bar' }, h('div', { class: 'home-bar-in' }, h('div', { class: 'home-id' }, el.title), el.pills, el.agent, wikiLink, wsLink, newGame, settings)),
      preferences,
      h('div', { class: 'home-col' }, el.notices, el.said, h('div', { class: 'st-grid' }, el.turn, el.game), el.studio, el.recent, el.sofar, el.keep),
      h('footer', { class: 'home-foot' }, h('b', { text: 'PixelRiver' }), h('span', { text: 'Local page on this computer' })),
      el.toasts, el.say);
    const toast = K.toaster(el.toasts);
    const say = K.announcer(el.say);
    let route = null;
    /** What a review says while Home is off (the words of the notice at the top of the page), else ''. */
    const offText = () => (S.off === 'stopped' ? 'Home stopped at ' + timeOfDay(S.offAt) + '. Ask your agent for Home to bring it back.' : S.off === 'newer' ? "Home restarted. Open its newest link from your agent's chat: this tab follows." : '');
    /**
     * A copy of the mark with ids of its own (`suffix`): the page's copy is not drawn while a review or the wiki
     * shows, and a gradient, clip or shape inside an element that is not drawn paints nothing.
     */
    function markCopy(suffix) {
      if (!mark) return null;
      const copy = /** @type {DocumentFragment} */ (mark.content.cloneNode(true));
      for (const node of copy.querySelectorAll('[id]')) node.id += suffix;
      for (const node of copy.querySelectorAll('[fill^="url(#"],[stroke^="url(#"],[clip-path^="url(#"],use[href^="#"]')) {
        for (const name of ['fill', 'stroke', 'clip-path']) {
          const v = node.getAttribute(name);
          if (v && v.startsWith('url(#')) node.setAttribute(name, v.replace(')', suffix + ')'));
        }
        const ref = node.getAttribute('href');
        if (ref && ref.startsWith('#')) node.setAttribute('href', ref + suffix);
      }
      return copy;
    }
    /** Back to the page; a send that ends a place (a review's round) says so here, once, and its row is gone with the next answer. */
    /** Where a review was opened from when that was the Workshop: its back link and its send return there. */
    let reviewFrom = null;
    function home(sent) {
      const back = reviewFrom;
      reviewFrom = null;
      route.go(back || '/');
      if (sent) {
        toast.show(sent);
        say(sent.text);
        poll();
      }
    }
    const title = () => (S.home ? S.home.title : S.title);
    const review = reviews(K, reviewParts, { root: reviewBox, token, nonce: NONCE, title, mark: () => markCopy('-rv'), off: offText, home, backLabel: () => (reviewFrom ? 'Workshop' : 'Home') });
    const offKind = () => (S.off === 'stopped' || S.off === 'newer' ? S.off : '');
    const wiki = wikiParts.view(K, reviewParts, { root: wikiBox, token, nonce: NONCE, title, mark: () => markCopy('-wk'), off: offText, offKind, home, go: (to) => route.go(to) }, wikiParts);
    /**
     * The Workshop's 3D viewer: the reviews' model view, lean; three.js loads only when the first model is opened. Its
     * grounds are the reviews' own, from the boot data (the dark one is its stage under the low light, as in a review).
     */
    const wsModels = reviewParts.modelKit(K, NONCE, (f) => f.url || '');
    let wsMedia = null;
    const wsModelAt = (src) => {
      wsMedia = wsMedia || reviewParts.reviewMedia(K, wsModels, { url: () => '', frameUrl: () => '', name: () => '', word: () => '', strip: () => null, grounds: boot.grounds });
      return wsMedia.modelAt(src);
    };
    const space = parts.studio(K, parts, {
      planGame,
      title, token, mark: markCopy('-studio'), go: (to) => route.go(to), recent: el.recent, studio: el.studio, turn: el.turn, root: objectBox,
      play: openPlay, off: offText, media: { models: wsModels, modelAt: wsModelAt, artViewer: workshopParts.artViewer, colourKit: workshopParts.colourKit, clip: workshopParts.clip },
    });
    const workshop = workshopParts.view(K, workshopParts, { root: workshopBox, token, title, mark: (suffix) => markCopy(suffix || '-ws'), off: offText, go: (to) => route.go(to), onLibrary: space.library, cover: space.cover, artGuide: space.artGuide, pollMs: boot.pollMs || 2000, modelAt: wsModelAt, note: { kit: reviewParts.noteKit, autoName: reviewParts.autoName, shell: boot.noteShell || null } });
    const historyButton = h('button', { class: 'st-build', type: 'button', hidden: true, 'aria-haspopup': 'dialog', on: { click: () => openHistory() } });
    document.querySelector('.pr-bar .pr-brand')?.append(historyButton);
    let refreshHistory;
    /** The place on show, where the page itself was scrolled when the owner left it, and what had the focus there. */
    let shownPlace = 'app';
    let homeY = 0;
    let homeFrom = null;
    /**
     * A scroll the keyboard began in another place may run on into the page once it is back: the keys that scroll, how
     * recent a press of one must be for that, how long the page is held at most, and the stillness that ends it.
     */
    const SCROLL_KEYS = ['End', 'Home', 'PageDown', 'PageUp', ' ', 'ArrowDown', 'ArrowUp'];
    const KEY_MS = 1500;
    const HOLD_MAX_MS = 3000;
    const QUIET_MS = 1000;
    let scrollKeyAt = -Infinity;
    let unhold = () => {};
    document.addEventListener('keydown', (ev) => {
      if (SCROLL_KEYS.includes(ev.key)) scrollKeyAt = performance.now();
    }, true);
    /**
     * The page's frame (the document's `main`): the wiki is a sibling of it, with a `main` of its own (its reading
     * column), and the frame is hidden while the wiki shows, so the document has one main landmark at a time.
     */
    const frame = app.parentElement && app.parentElement.tagName === 'MAIN' ? app.parentElement : null;
    if (frame && wikiBox && frame.contains(wikiBox)) frame.after(wikiBox);
    // the Workshop too: it has a main of its own
    if (frame && workshopBox && frame.contains(workshopBox)) frame.after(workshopBox);
    if (frame && frame.contains(objectBox)) frame.after(objectBox);
    /** Where the page itself is scrolled, kept before another place opens (opening one can already scroll the document). */
    function leaveHome() {
      if (shownPlace !== 'app') return;
      homeY = window.scrollY;
      homeFrom = document.activeElement instanceof HTMLElement && app.contains(document.activeElement) ? document.activeElement : null;
    }
    /**
     * The page back where the owner left it. A scroll a key began in the place before (End, Page Down, Space) runs on
     * after the move: the browser carries it on to where it was going, now the page's end. After such a key, until the
     * scrolling has been still for a second, the owner moves the page themselves (a wheel, a key, a press, a touch) or
     * 3 s have passed, a scroll that is not theirs goes back.
     */
    function restoreHome(y) {
      unhold();
      const to = () => window.scrollTo({ top: y, left: 0, behavior: 'instant' });
      to();
      if (performance.now() - scrollKeyAt > KEY_MS) return;
      const t0 = performance.now();
      const own = ['wheel', 'keydown', 'pointerdown', 'touchstart'];
      let quiet = 0;
      const stop = () => {
        if (unhold === stop) unhold = () => {};
        clearTimeout(quiet);
        window.removeEventListener('scroll', hold);
        for (const e of own) window.removeEventListener(e, stop, true);
      };
      const hold = () => {
        if (performance.now() - t0 > HOLD_MAX_MS || shownPlace !== 'app') return stop();
        if (Math.round(window.scrollY) !== Math.round(y)) to();
        clearTimeout(quiet);
        quiet = setTimeout(stop, QUIET_MS);
      };
      unhold = stop;
      quiet = setTimeout(stop, QUIET_MS);
      window.addEventListener('scroll', hold, { passive: true });
      for (const e of own) window.addEventListener(e, stop, { capture: true, passive: true });
    }
    /** Some of `node` shows in the window. */
    const inWindow = (node) => {
      const r = node.getBoundingClientRect();
      return node.getClientRects().length > 0 && r.bottom > 0 && r.top < window.innerHeight;
    };
    /** Show one of the page's places: the page itself (`app`), a review or the wiki; leaving one closes it. The place it was before when it is Home again after another, else ''. */
    function showPlace(place, path = '') {
      const prefs = path === '/settings';
      preferences.hidden = !prefs;
      app.querySelector('.home-col').toggleAttribute('hidden', prefs);
      if (!prefs) planner?.hideSettings();
      if (path !== '/new-game') planner?.close();
      const back = shownPlace !== 'app' && place === 'app' ? shownPlace : '';
      shownPlace = place;
      app.hidden = place !== 'app';
      if (frame) frame.hidden = place === 'wiki' || place === 'workshop' || place === 'objects';
      // a review fills the window and scrolls inside itself; the wiki reads down the page (the document scrolls)
      document.body.classList.toggle('app-on', place === 'review');
      if (place !== 'review') review.close();
      if (place !== 'wiki') wiki.close();
      if (place !== 'workshop') workshop.close();
      space.show(place, path);
      return back;
    }
    /**
     * Open the wiki at a route's address: `path` is the address as written (`/wiki/<page>`, `/wiki/<folder>/`,
     * `/wiki/<page>#<heading>`). It splits at its first `#` before any part is decoded: a `#` in a page's name is written
     * `%23`, the heading's own is not. A trailing slash names a folder. A stopped Home opens no wiki, but a wiki already
     * open keeps moving within itself (its pages read lately, a heading of the page shown): its band says the owner can
     * keep reading.
     */
    function openWiki(path) {
      if (S.off && !wiki.isOpen()) return false;
      const raw = path.replace(/^\/wiki(?:\/|$)/, '');
      const at = raw.indexOf('#');
      const head = at < 0 ? raw : raw.slice(0, at);
      let page = '';
      let anchor = null;
      try {
        page = head.split('/').filter(Boolean).map(decodeURIComponent).join('/');
        anchor = at < 0 ? null : decodeURIComponent(raw.slice(at + 1)) || null;
      } catch {
        return false;
      }
      leaveHome();
      const folder = page !== '' && head.endsWith('/');
      if (!wiki.open(folder ? page + '/' : page, anchor)) return false;
      showPlace('wiki');
      return true;
    }

    /** Open the Workshop at a route's address (`/workshop`, `/workshop/<place>`); a stopped Home opens none. */
    function openWorkshop(path) {
      if (S.off && !workshop.isOpen()) return false;
      leaveHome();
      if (!workshop.open(path.replace(/^\/workshop/, ''))) return false;
      showPlace('workshop');
      return true;
    }

    // a part is drawn again only when what it shows changed, so a poll leaves the rest of the page as it is
    const drawn = {};
    const part = (name, value, draw) => {
      const key = JSON.stringify(value === undefined ? null : value);
      if (drawn[name] === key) return;
      drawn[name] = key;
      draw();
    };

    const two = (n) => String(n).padStart(2, '0');
    const timeOfDay = (ms) => {
      const d = new Date(ms);
      return two(d.getHours()) + ':' + two(d.getMinutes());
    };
    /** "asked 14 min ago" for a row's time, in whole minutes (a page that counted seconds would never rest). */
    function asked(since) {
      const t = Date.parse(since || '');
      if (!Number.isFinite(t)) return '';
      const min = Math.floor(Math.max(0, now() - t) / 60000);
      if (min < 1) return 'asked just now';
      if (min < 60) return 'asked ' + min + ' min ago';
      if (min >= 48 * 60) return 'asked ' + Math.floor(min / 1440) + ' days ago';
      return 'asked ' + Math.floor(min / 60) + ' h' + (min % 60 ? ' ' + (min % 60) + ' min' : '') + ' ago';
    }
    const notice = (kind, text) => h('div', { class: 'notice has-ic ' + kind, role: kind === 'err' ? 'alert' : 'status' }, ic(kind === 'err' ? 'alert-circle' : 'alert', 16), h('p', { text }));
    const marksItem = (state, icon, kids) => h('li', { class: 'is-' + state }, ic(icon, 14), h('span', null, kids));

    // -------------------------------------------------------------------------------------------- Play
    /** Is a press that starts Play still on its way? */
    const opening = () => S.sending || (S.launch && S.launch.state === 'opening');
    async function openPlay(object = '', version = '', historyKey = '') {
      if (opening() || S.off) return;
      S.sending = true;
      draw();
      let out = null;
      try {
        const res = await fetch(window.location.pathname, { method: 'POST', body: new URLSearchParams({ token, action: 'open-play', ...(object ? { object } : {}), ...(version ? { version } : {}), ...(historyKey ? { historyKey } : {}) }), credentials: 'same-origin', headers: { accept: 'application/json' } });
        out = (res.headers.get('content-type') || '').includes('application/json') ? await res.json() : { ok: false, error: res.status === 410 ? 'Home has stopped. Ask your agent for Home to bring it back.' : 'Home could not start Play. Tell your agent: let me play.' };
      } catch {
        out = { ok: false, error: 'Home could not be reached. Tell your agent: let me play.' };
      }
      S.sending = false;
      if (out && out.ok) {
        S.launch = { state: 'opening' };
        space.status('Opening Editor…');
        say('Opening Play.');
      } else {
        if (shownPlace !== 'app') space.status(out?.error || 'Could not open Editor.');
        else toast.show({ text: 'Play did not open', sub: (out && out.error) || 'Tell your agent: let me play.', icon: 'alert', timeout: 8000 });
      }
      draw();
      poll();
    }
    /** The button that starts Play: `label`, filled when it is the page's one filled button; "Opening" while a press is on its way. */
    function playButton(label, { filled, fk }) {
      const busy = opening();
      return h('button', { class: 'btn btn-lg' + (filled ? ' btn-primary' : '') + (busy ? ' is-busy' : ''), type: 'button', disabled: busy || Boolean(S.off), 'data-fk': fk, on: { click: () => openPlay() } }, busy ? null : ic('play', 14), busy ? 'Opening' : label);
    }

    // The same live session follows the owner between Studio and Workshop.
    function buildLabel(p) {
      if (p.state === 'building') return 'Building ' + (p.build + 1);
      if (p.state === 'failed') return 'Build failed';
      if (p.steering?.pauseRequested) return 'Pause requested';
      return S.home.agent?.state === 'coding' ? 'Next ' + (p.build + 1) : '';
    }
    function openHistory() {
      const live = () => S.home?.game.play;
      if (!live()?.historyKey || refreshHistory) return;
      const dialog = h('dialog', { class: 'sheet sheet-md st-history', 'aria-labelledby': 'st-history-title' });
      const close = () => dialog.close();
      const cards = h('div', { class: 'st-versions' });
      const current = h('strong');
      const result = h('p', { role: 'status', hidden: true });
      const log = h('div', { class: 'st-directions', 'aria-live': 'polite' });
      const draft = h('textarea', { rows: 2, maxlength: boot.noteShell.limits.text, 'aria-label': 'Direction for your agent', placeholder: 'What should change next?', on: {
        input: () => { if (!draft.value) target = live()?.historyKey; ready(); },
        keydown: (ev) => { if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter' && !ev.repeat) { ev.preventDefault(); send.click(); } },
      } });
      let target = live().historyKey, selected = live().build, compare = false, confirm = 0, busy = false, last = '';
      const button = (text, click, disabled = false) => h('button', { class: 'btn', type: 'button', text, disabled, on: { click } });
      const send = button('Send direction', () => submit('direction'));
      send.classList.add('btn-primary');
      const state = button('', () => submit(live().steering.pauseRequested ? 'resume' : 'pause'));
      const retarget = button('', () => { target = live().historyKey; ready(); });
      function ready() {
        const p = live();
        const stale = p?.historyKey !== target;
        const blocked = busy || !p?.historyKey || !!S.off;
        draft.readOnly = busy;
        retarget.hidden = !stale || !p?.historyKey;
        retarget.textContent = 'Use draft on build ' + p?.build;
        state.textContent = p?.steering?.pauseRequested ? 'Request resume' : 'Request pause';
        state.disabled = blocked || stale;
        send.disabled = state.disabled || !draft.value.trim();
      }
      async function submit(mode, version = 0) {
        if (busy || S.off || !live()?.historyKey || (!version && target !== live().historyKey)) return;
        const body = new URLSearchParams({ token, action: version ? 'history-restore' : 'history-steer',
          historyKey: live().historyKey, ...(version ? { version: String(version) } : { mode, text: draft.value.trim() }) });
        busy = true;
        confirm = 0;
        result.hidden = true;
        refresh();
        let out;
        try {
          const res = await fetch(location.pathname, { method: 'POST', body, credentials: 'same-origin', headers: { accept: 'application/json' } });
          out = await res.json();
        } catch { /* Keep the draft when delivery is uncertain. */ }
        if (out?.ok && !version) draft.value = '';
        result.textContent = out?.ok ? (version ? 'Requested a playable copy of build ' + version + '.' : 'Saved in Editor notes.') : out?.error || 'Could not confirm delivery. Check the Editor before retrying.';
        result.hidden = false;
        await poll();
        busy = false;
        refresh();
      }
      function refresh() {
        const p = live();
        if (!draft.value) target = p?.historyKey;
        ready();
        const key = JSON.stringify([p, busy, selected, compare, confirm, opening(), S.off]);
        if (key === last) return;
        last = key;
        current.textContent = offText() || (!p?.historyKey ? 'No active Play session' : ['Build ' + p.build, buildLabel(p)].filter(Boolean).join(' · '));
        if (!p?.historyKey) { fill(cards); fill(log); return; }
        const versions = p.versions;
        const now = versions.find((v) => v.n === p.build);
        const pick = versions.find((v) => v.n === selected) || versions[0];
        const other = pick === now ? versions.find((v) => v.n !== pick.n) : now;
        const locked = busy || !!S.off || opening() || p.state === 'building';
        const picker = h('select', { class: 'btn', 'aria-label': 'Saved version', on: { change: () => {
          selected = Number(picker.value); confirm = 0; refresh();
        } } }, versions.map((v) => h('option', { value: v.n, selected: pick === v, text: 'Build ' + v.n + (v === now ? ' · Current' : '') })));
        function card(v) {
          const copy = v !== now && confirm === v.n;
          return h('article', null,
            v.thumb ? h('img', { src: v.thumb, alt: 'Game capture for build ' + v.n }) : null,
            h('strong', null, 'Build ' + v.n, v === now ? ' · Current' : ''),
            h('small', null, new Date(v.builtAt).toLocaleString(), v.restored ? ' · Copy of build ' + v.restored : ''),
            v.request ? h('p', null, h('b', null, 'Prior request '), v.request) : null,
            v.verification ? h('p', null, v.verification) : null,
            v.changes?.length ? h('details', null, h('summary', null, 'Changed files (' + v.changes.length + ')'), v.changes.map((file) => h('code', { text: file }))) : null,
            copy ? h('p', null, 'Create a new playable copy of build ' + v.n + '? Source files stay unchanged.') : null,
            h('div', { class: 'st-history-row' },
              copy ? button('Cancel', () => { confirm = 0; refresh(); }) : button('Play', () => { close(); openPlay('', String(v.n), p.historyKey); }, locked),
              v === now ? null : button(copy ? 'Confirm copy' : 'Restore as new', () => {
                if (copy) submit('restore', v.n);
                else { confirm = v.n; refresh(); }
              }, locked)));
        }
        fill(cards, h('div', { class: 'st-history-row' }, current, picker, other ? button(compare ? 'Single view' : 'Compare', () => { compare = !compare; confirm = 0; refresh(); }) : null),
          h('div', { class: 'st-build-cards' }, card(pick), compare && other ? card(other) : null));
        fill(log, p.steering.directions.map((entry) => h('p', null,
          h('b', null, entry.status === 'sent' ? 'Queued' : entry.status === 'question' ? 'Needs reply' : entry.status === 'wontfix' ? 'Declined' : 'Received'),
          ' · ', entry.mode === 'direction' ? '' : entry.mode === 'pause' ? 'Pause · ' : 'Resume · ', entry.text)));
      }
      fill(dialog, K.sheetHead({ title: 'Build history', id: 'st-history-title', close }),
        h('div', { class: 'sheet-body' }, cards, result,
          h('div', { class: 'st-steer' }, h('strong', null, 'Steer your agent'), draft,
            h('div', { class: 'st-history-row' }, send, state, retarget),
            h('small', null, 'Pause takes effect at the next safe checkpoint. Gameplay and running jobs continue. Spending limits stay in place.'), log)));
      document.body.append(dialog);
      refreshHistory = refresh;
      dialog.addEventListener('close', () => { refreshHistory = null; dialog.remove(); }, { once: true });
      refresh();
      dialog.showModal();
    }

    // -------------------------------------------------------------------------------------------- parts
    function drawHead(D) {
      const n = D ? D.turns.length : 0;
      const title = D ? D.title : S.title;
      // the wiki names the tab after what it shows
      if (shownPlace === 'app') document.title = (n ? '(' + n + ') ' : '') + title;
      space.update(n);
      const p = D?.game.play;
      historyButton.hidden = !p?.historyKey;
      if (p?.historyKey) {
        const phase = buildLabel(p);
        const label = ['Build ' + p.build, phase].filter(Boolean).join(' · ');
        historyButton.title = label + ' · Build history and agent controls';
        historyButton.setAttribute('aria-label', historyButton.title);
        historyButton.disabled = !!S.off;
        fill(historyButton, ic('history', 15), h('span', null, 'Build ' + p.build), phase ? h('b', null, phase) : null);
      }
      refreshHistory?.();
      part('title', title, () => { el.title.textContent = title; });
      part('pills', D && [D.stage.label, D.clock, D.style && D.style.name], () => fill(el.pills, D ? [h('span', { class: 'pill pill-lg', text: D.stage.label }), D.clock ? h('span', { class: 'pill pill-lg', title: 'Hours and minutes used of the time set for this build', text: D.clock }) : null, D.style ? h('span', { class: 'pill pill-lg', title: 'The art style this game is made in', text: 'Style: ' + D.style.name }) : null] : []));
      part('agent', [D && D.agent, S.off], () => {
        const a = D && D.agent;
        el.agent.hidden = !a;
        if (!a) return;
        // once Home is off the line is what the agent did last, not what it does now: no live dot
        el.agent.className = 'agent home-agent' + (a.state === 'quiet' || S.off ? ' is-quiet' : '');
        // one line in the header whatever it says, so a command starting or ending never moves the page: a long
        // command (or a long line) is cut short on the screen, and the whole line is the tooltip
        el.agent.title = a.text;
        const at = a.command ? a.text.indexOf(a.command) : -1;
        // a command the agent runs reads as code
        fill(el.agent, at < 0 ? h('span', { class: 'agent-text', text: a.text }) : [h('span', { text: a.text.slice(0, at) }), h('code', { class: 'code', text: a.command }), h('span', { class: 'agent-tail', text: a.text.slice(at + a.command.length) })]);
      });
    }

    function drawNotices(D) {
      const list = [];
      if (S.off === 'stopped') list.push(['warn', 'Home stopped at ' + timeOfDay(S.offAt) + '. This page shows what it knew then. Ask your agent for Home to bring it back.']);
      if (S.off === 'newer') list.push(['warn', "Home restarted. Open its newest link from your agent's chat: this tab follows."]);
      if (S.trouble === 'cannot-read') list.push(['err', boot.cannotRead]);
      if (D && D.agent && D.agent.notice && !S.off) list.push(['warn', D.agent.notice]);
      part('notices', list, () => fill(el.notices, list.map(([kind, text]) => notice(kind, text))));
    }

    /** One row of Your turn, as what it shows: its words, and the button Home has for it (none for a row with no place in this page). */
    function rowView(row, D) {
      const lines = [];
      const when = row.state === 'waiting' ? asked(row.since) : '';
      if (!when) lines.push(row.detail);
      else if (/[.!?]$/.test(row.detail)) lines.push(row.detail + ' ' + when[0].toUpperCase() + when.slice(1) + '.');
      else lines.push(row.detail + ' · ' + when);
      const canPlay = row.kind === 'play' && D.game.play.can;
      // a review in this page: the row's button opens it
      const place = typeof row.to === 'string' && (row.to.indexOf('/review/') === 0 || row.to.indexOf('/workshop/') === 0) && row.state === 'waiting' ? row.to : null;
      // a question about how close a scene is has no window here: the agent asked it in chat
      if (row.kind === 'decide' && row.state === 'waiting') lines.push(IN_CHAT);
      // a row waiting over a day: the game may have moved past it
      if (row.old) lines.push('Old: the game may have moved past this. Ask your agent whether it still needs it.');
      const button = place ? row.button || 'Open it' : canPlay && row.state === 'waiting' ? row.button || 'Play it' : canPlay && row.state === 'building' ? 'Building' : null;
      return { id: row.id, kind: row.kind, old: Boolean(row.old), title: row.title, long: typeof row.long === 'string' && row.long ? row.long : null, lines, button, place, disabled: row.state === 'building', quiet: row.state === 'closed' || row.state === 'failed' || Boolean(row.old) };
    }
    /** The button of a row whose review opens in this page. */
    const placeButton = (r, filled) => h('button', { class: 'btn btn-lg' + (filled ? ' btn-primary' : ''), type: 'button', disabled: Boolean(S.off), 'data-fk': 'row-' + r.id, on: { click: () => route.go(r.place) } }, r.button);

    function drawTurn(D) {
      const rows = D.turns.map((r) => rowView(r, D));
      // the one filled button is the next thing to do: never an old row's (the game may have moved past it)
      const first = rows.findIndex((r) => r.button && !r.disabled && !r.old);
      part('turn', [rows, first, D.nothing, opening(), S.off], () => K.keepFocus(el.turn, () => {
        el.turn.classList.toggle('is-wait', rows.length > 0);
        const head = h('h2', { class: 'home-h', id: 'home-turn' }, 'Your turn', rows.length ? h('span', { class: 'home-count', 'aria-label': rows.length + ' waiting', text: String(rows.length) }) : null);
        if (!rows.length) return fill(el.turn, head, h('p', { class: 'home-none', text: D.nothing }));
        return fill(el.turn, head, h('ul', { class: 'rows turns' }, rows.map((r, i) => h('li', { class: 'row' + (r.quiet ? ' is-quiet' : ''), title: r.long },
          h('span', { class: 'row-icon', 'aria-hidden': 'true' }, ic(ICONS[r.kind] || 'info', 20)),
          h('div', { class: 'row-text' }, h('p', { class: 'row-title', text: r.title }), r.lines.map((text) => h('p', { class: 'row-detail', text }))),
          !r.button ? null : r.disabled ? h('button', { class: 'btn btn-lg', type: 'button', disabled: true, text: r.button }) : r.place ? placeButton(r, i === first) : playButton(r.button, { filled: i === first, fk: 'row-' + r.id })))));
      }));
      return first >= 0;
    }

    function drawGame(D, rowHasButton) {
      const g = D.game;
      const pictures = Boolean(g.target || g.capture);
      const waitsOnMark = D.turns.some((r) => r.kind === 'mark');
      part('game-shape', [pictures, Boolean(g.plan)], () => {
        const cols = [pictures ? el.look : el.under, g.plan ? el.plan : null];
        if (pictures) fill(el.look, el.frame, el.under);
        fill(el.game, h('h2', { class: 'home-h', id: 'home-game', text: 'The game now' }), h('div', { class: 'home-now' + (g.plan && pictures ? '' : ' is-single') }, cols));
      });
      // the frame is made again only for another picture, so the handle stays where the owner left it; it is drawn
      // only while the page itself shows, so the wiki or a review in its place loads no picture of it (the browser
      // fetches a picture even in a hidden part of the page); back on the page, it is drawn then
      if (shownPlace === 'app') part('frame', [g.target && g.target.at, g.capture && [g.capture.at, g.capture.label]], () => {
        if (!pictures) return fill(el.frame);
        const src = (n, pic) => 'f/' + n + '?v=' + encodeURIComponent(pic.at);
        const both = g.target && g.capture;
        const made = K.compare(el.frame, {
          a: g.target ? src(0, g.target) : src(1, g.capture),
          b: both ? src(1, g.capture) : null,
          labels: g.target ? ['The look you picked', both ? g.capture.label : null] : [g.capture.label],
          label: both ? 'Compare the look you picked with ' + g.capture.label[0].toLowerCase() + g.capture.label.slice(1) : '',
        });
        made.frame.classList.toggle('is-alone', !both);
        return made;
      });
      part('under', [g.target && 1, g.capture && 1, g.look && g.look.text, g.capture && g.capture.behind, g.play, waitsOnMark, rowHasButton, opening(), S.off], () => K.keepFocus(el.under, () => {
        const kids = [];
        if (g.target && g.capture) kids.push(h('p', { class: 'home-score' }, g.look ? g.look.text + ' ' : null, h('span', { class: 'muted', text: 'Drag to compare.' })));
        // a picture older than the build Play runs says so, and what brings it up to date
        if (g.capture && g.capture.behind) kids.push(h('p', { class: 'home-words home-behind', text: g.capture.behind }));
        if (!g.target) kids.push(h('p', { class: 'home-words', text: waitsOnMark ? 'No look picked yet. It is the picture you choose above.' : 'No look picked yet.' }));
        if (g.play.can) {
          const failed = g.play.state === 'failed';
          // starting Play builds the game again, so a failed build leaves nothing to press until one succeeds
          const note = failed ? 'The newest build failed. Your agent is on it. Play comes back when it builds.' : g.play.text;
          const versions = g.play.versions || [];
          kids.push(h('div', { class: 'home-play' },
            g.play.state === 'building' ? h('button', { class: 'btn btn-lg', type: 'button', disabled: true, text: 'Building' })
              : failed ? h('button', { class: 'btn btn-lg', type: 'button', disabled: true }, ic('play', 14), g.play.label)
                : playButton(g.play.label, { filled: !rowHasButton, fk: 'play' }),
            versions.length ? h('button', { type: 'button', class: 'btn', disabled: Boolean(S.off),
              'aria-haspopup': 'dialog', on: { click: openHistory } }, ic('history', 16), 'Build history') : null,
            note ? h('p', { text: note }) : null));
        } else {
          kids.push(h('p', { class: 'home-words', text: g.play.text }));
        }
        fill(el.under, kids);
      }));
      part('plan', [g.plan, g.lanes], () => {
        const p = g.plan;
        if (!p) return fill(el.plan);
        const stateIcon = { done: 'check', now: 'play', todo: 'circle' };
        const beside = (m) => (m.n === null ? m.title : m.n + ', ' + m.title);
        return fill(el.plan,
          // the dot ends the first part, so a long title that wraps starts its own line clean; the whole plan is in the wiki
          h('div', { class: 'home-plan-head' },
            h('h3', { class: 'home-ms' }, h('span', { text: p.n === null ? 'Finishing' : 'Milestone ' + p.n + ' of ' + p.of + ' ·' }), p.n === null ? null : h('span', { class: 'home-ms-title', text: p.title }), h('span', { class: 'home-ms-count', text: p.done + ' of ' + p.total })),
            h('a', { class: 'linkbtn home-plan-open', href: '#/wiki/plan' }, 'Open the plan', ic('right', 14))),
          h('ul', { class: 'marks tasks' }, p.tasks.map((t) => marksItem(t.state, stateIcon[t.state], [h('span', { class: 'sr', text: t.state === 'done' ? 'Done: ' : t.state === 'now' ? 'Now: ' : 'To do: ' }), t.text]))),
          p.before ? h('p', { class: 'home-line' }, h('b', { text: 'Done: ' }), beside(p.before)) : null,
          p.after ? h('p', { class: 'home-line' }, h('b', { text: 'Next: ' }), beside(p.after)) : null,
          g.lanes.length ? h('h3', { class: 'home-sub', text: 'Done means all three' }) : null,
          g.lanes.length ? h('ul', { class: 'marks lanes' }, g.lanes.map((l) => marksItem(l.met === true ? 'done' : 'todo', l.met === true ? 'check' : 'circle', [h('span', { class: 'sr', text: l.met === true ? 'Met: ' : 'Open: ' }), h('b', { text: l.label }), ' ', l.text]))) : null);
      });
    }

    function drawTrail(D) {
      part('trail', [D.trail, S.all, S.off], () => K.keepFocus(el.sofar, () => {
        el.sofar.hidden = !D.trail.length;
        if (!D.trail.length) return fill(el.sofar);
        const rows = S.all ? D.trail : D.trail.slice(0, boot.trailShown || 6);
        return fill(el.sofar,
          h('h2', { class: 'home-h', id: 'home-sofar', text: 'So far' }),
          // a row with a place opens the review it came from, read-only
          h('div', { class: 'home-card home-trail' }, h('ol', { class: 'rows trail' }, rows.map((r) => {
            const cells = [h('span', { text: r.date }), h('span', { text: r.kind }), h('span', null, h('span', { class: 'home-kind', text: r.kind + ' ' }), r.text), h('span', { 'aria-hidden': 'true' }, r.to ? ic('right', 14) : null)];
            return h('li', null, r.to ? h('a', { class: 'row', href: '#' + r.to }, cells) : h('div', { class: 'row' }, cells));
          }))),
          D.trail.length > rows.length ? h('button', { class: 'linkbtn home-more', type: 'button', 'data-fk': 'trail-all', disabled: Boolean(S.off), on: { click: () => { S.all = true; draw(); } } }, 'Show all ' + D.trail.length) : null);
      }));
    }

    function draw() {
      const D = S.home;
      drawHead(D);
      drawNotices(D);
      part('said', D && D.pitch, () => {
        el.said.hidden = !(D && D.pitch);
        fill(el.said, D && D.pitch ? [h('b', { text: 'You said: ' }), '"' + D.pitch + '"'] : []);
      });
      el.turn.hidden = el.game.hidden = !D;
      el.keep.hidden = !D || D.built;
      drawWikiLink();
      newGame.disabled = Boolean(S.off);
      if (S.off) wsLink.setAttribute('aria-disabled', 'true');
      else wsLink.removeAttribute('aria-disabled');
      // an open review and the wiki follow the page's state (Home stopped, a newer link)
      review.refresh();
      wiki.refresh();
      planner?.refreshTarget();
      if (!D) return;
      drawGame(D, drawTurn(D));
      drawTrail(D);
    }

    // -------------------------------------------------------------------------------------------- the wiki's link
    /** What the Wiki link shows: the owner's open requests and whether the agent asks them something (the wiki's index). */
    const WK = { version: '', open: 0, question: false, timer: 0 };
    const OPEN_REQ = ['sent', 'seen', 'working', 'question'];
    function drawWikiLink() {
      part('wiki-link', [WK.open, WK.question, S.off], () => {
        // its name says what its badges show: the count it draws, then the question its dot marks
        const name = ['Wiki', WK.open ? WK.open + (WK.open === 1 ? ' open request' : ' open requests') : '', WK.question ? 'your agent has a question' : ''].filter(Boolean).join(', ');
        fill(wikiLink, ic('book', 16), h('span', { class: 'home-wiki-l', text: 'Wiki' }), WK.open ? h('span', { class: 'num', 'aria-hidden': 'true', text: String(WK.open) }) : null, WK.question ? h('span', { class: 'home-wiki-dot', 'aria-hidden': 'true' }) : null);
        wikiLink.setAttribute('aria-label', name);
        // a stopped Home opens no wiki: the link says so, and a press does nothing
        if (S.off) {
          wikiLink.setAttribute('aria-disabled', 'true');
          wikiLink.title = S.off === 'stopped' ? 'Home has stopped' : 'Home restarted';
        } else {
          wikiLink.removeAttribute('aria-disabled');
          wikiLink.removeAttribute('title');
        }
      });
    }
    /**
     * Ask the wiki's index for the link's badge: every 10 s while the tab shows, once a minute while it is hidden, never
     * while the wiki is open (it asks for itself) or Home is off. Only the version is kept between asks.
     */
    async function pollWiki() {
      clearTimeout(WK.timer);
      if (S.closed) return;
      if (!wiki.isOpen() && !S.off) {
        try {
          const res = await fetch('api/wiki?v=' + encodeURIComponent(WK.version), { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' } });
          const body = res.ok ? await res.json() : null;
          if (body && body.wiki && Array.isArray(body.wiki.requests)) {
            WK.version = typeof body.wiki.version === 'string' ? body.wiki.version : '';
            WK.open = body.wiki.requests.filter((r) => r && OPEN_REQ.includes(r.status)).length;
            WK.question = body.wiki.requests.some((r) => r && r.status === 'question');
          } else if (body && body.trouble) {
            WK.version = '';
            WK.open = 0;
            WK.question = false;
          }
        } catch {
          // the next ask tries again; Home's own poll tells a stopped Home
        }
        drawWikiLink();
      }
      if (!S.closed) WK.timer = setTimeout(pollWiki, document.hidden ? 60000 : 10000);
    }

    // -------------------------------------------------------------------------------------------- news
    let timer = 0;
    /** The wait before the next look for a Home back on this port (follow), 0 while none waits. */
    let followT = 0;
    const pace = () => (S.off ? 10000 : document.hidden ? 60000 : boot.pollMs || 2000);
    const again = () => {
      clearTimeout(timer);
      if (!S.closed) timer = setTimeout(poll, pace());
    };
    function stopped() {
      if (!S.off) {
        S.off = 'stopped';
        S.offAt = now();
      }
    }
    async function poll() {
      clearTimeout(timer);
      if (S.closed) return;
      let res = null;
      let body = null;
      try {
        res = await fetch('api/home?v=' + encodeURIComponent(S.home ? S.home.version : ''), { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' } });
        body = await res.json();
      } catch {
        body = null;
      }
      if (res && (res.status === 404 || res.status === 403)) {
        // this address belongs to a newer Home, or this browser's session is gone
        S.off = 'newer';
        S.closed = true;
      } else if (res && res.status === 410) {
        stopped();
        S.closed = true;
      } else if (!res || !res.ok || !body) {
        // one missed answer is a busy computer: three in a row is a server that is gone
        S.fails += 1;
        if (S.fails >= 3) stopped();
      } else {
        S.fails = 0;
        S.off = null;
        clock = { server: Date.parse(body.now) || clock.server, local: performance.now() };
        const was = S.launch && S.launch.state;
        S.launch = body.launch || null;
        if (was === 'opening' && S.launch && S.launch.state === 'failed') toast.show({ text: 'Play did not open', sub: 'Tell your agent: let me play.', icon: 'alert', timeout: 8000 });
        S.trouble = body.trouble || null;
        if (body.home) S.home = body.home;
      }
      draw();
      again();
      if (S.off && !followT) follow();
    }
    /**
     * While Home is off: a Home back on this port that this browser holds the session of (a restart whose newest link
     * was opened here) answers its root with its page, and this tab goes there, keeping the place it shows; a browser
     * without its session is refused there and waits on.
     */
    async function follow() {
      // one look at a time (-1: one is on its way)
      if (followT === -1) return;
      clearTimeout(followT);
      followT = 0;
      if (!S.off) return;
      followT = -1;
      try {
        const res = await fetch('/', { cache: 'no-store', credentials: 'same-origin' });
        const to = new URL(res.url);
        if (res.ok && /^\/s\/[^/]+\/$/.test(to.pathname) && to.pathname !== location.pathname) {
          location.replace(to.pathname + location.hash);
          return;
        }
      } catch {
        // no Home on this port yet
      }
      followT = setTimeout(follow, document.hidden ? 30000 : 5000);
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      poll();
      pollWiki();
      if (S.off) follow();
    });
    // "asked 14 min ago" moves on between two answers too
    setInterval(draw, 20000);

    // the page's places: Home itself, a review in its place, and the wiki (an address that names none falls back to Home)
    const showPlanner = () => {
      if (S.off) return false;
      showPlace('app', '/new-game');
      draw();
      getPlanner().open();
    };
    route = K.router({
      '/': () => {
        const back = showPlace('app');
        draw();
        if (back) {
          // where the owner was before the wiki or a review, and the link's news at once
          restoreHome(homeY);
          pollWiki();
        }
        // back from the wiki: the focus goes to the link that leads there again (else to the one the owner pressed when
        // only that one shows), and the move is said
        if (back === 'wiki' || back === 'workshop' || back === 'objects') {
          const from = homeFrom;
          homeFrom = null;
          const link = back === 'wiki' ? wikiLink : wsLink;
          (!inWindow(link) && from && from.isConnected && inWindow(from) ? from : link).focus({ preventScroll: true });
          say('Home');
        }
      },
      '/settings': () => {
        if (S.off) return false;
        showPlace('app', '/settings');
        getPlanner().settings(preferences);
      },
      '/new-game': showPlanner,
      '/new-game/style': showPlanner,
      '/review/:id': (p) => {
        // Stay on the bench for a review reached inside Workshop. A standalone
        // review link still opens Home's focused pick or approval page.
        const onBench = workshop.isOpen() && workshop.benchOf(p.id);
        if (onBench) {
          window.history.replaceState(null, '', '#' + onBench);
          return openWorkshop(onBench);
        }
        const from = route.current();
        if (from && from.indexOf('/workshop') === 0) reviewFrom = from;
        else if (from && from.indexOf('/review/') !== 0) reviewFrom = null;
        leaveHome();
        if (S.off || !review.open(p.id)) return false;
        showPlace('review');
        return true;
      },
      '/wiki': (p, path) => openWiki(path),
      '/wiki/*path': (p, path) => openWiki(path),
      '/workshop': (p, path) => openWorkshop(path),
      '/workshop/objects/*path': (p, path) => {
        leaveHome();
        showPlace('objects', path);
      },
      '/workshop/*path': (p, path) => openWorkshop(path),
    });
    route.start();
    // the theme the head set for the first frames (homeFirstTheme): the place shown now holds its own (Home sets no
    // theme of its own on the root element)
    document.documentElement.removeAttribute('data-theme');
    pollWiki();
    // for checks and tests: the open review's controls (null on the page itself), and the wiki's
    window.__pixelriverHome = Object.freeze({ review: () => review.hooks(), wiki: () => wiki.hooks(), workshop: () => workshop.hooks(), go: (to) => route.go(to), poll: () => poll() });
    again();
  });
};
