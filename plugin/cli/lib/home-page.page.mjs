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
 * Library, `#/workshop/thing/<id>` a thing, `#/workshop/recipes` the shelf), `#/picture/<path>` one picture of the
 * game in place of the page's column; `#/` is the page.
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
  const ICONS = { interview: 'pen', mark: 'image', pick: 'scale', styles: 'grid', take: 'side', result: 'check-circle', play: 'play', key: 'key', approve: 'shield', decide: 'target', answer: 'message' };
  const IN_CHAT = 'Answer your agent in chat.';
  const KEEP_OPEN = 'Keep this tab open while you make the game. If it stops, request a new Home link in Agent Chat.';
  /** home: the data; off: 'stopped' or 'newer' once the server is gone; closed: no answer will come any more. */
  const S = { home: boot.home || null, title: boot.title || '', trouble: boot.trouble || null, launch: boot.launch || null, off: null, offAt: null, closed: false, retired: false, all: false, sending: false, steering: false, used: false, fails: 0 };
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
      if (route.current()?.startsWith('/new-game')) route.go('/');
    }, () => S.home?.title || S.title, () => S.home?.turns?.find((r) =>
      r.state === 'waiting' && typeof r.to === 'string' && r.to.startsWith('/review/')),
    () => S.home?.game?.target ? 'f/0?v=' + encodeURIComponent(S.home.game.target.at) : '',
    { kit: reviewParts.noteKit, autoName: reviewParts.autoName, shell: boot.noteShell || null });
    const planGame = () => { if (!S.off) route.go(S.home?.interviewOpen ? '/new-game' : '/new-game/export'); };
    const preferences = h('div', { hidden: true });
    // one picture of the game (`#/picture/<path>`, the link pixelriver home --show prints), in place of the page's column
    const pictureBox = h('section', { class: 'home-pic', hidden: true, 'aria-labelledby': 'home-pic-h' });
    const settings = h('a', { class: 'home-wiki', href: '#/settings', 'aria-label': 'Project settings', title: 'Project settings' },
      ic('key', 16), h('span', { class: 'home-wiki-l' }, 'Settings'));
    const newGame = h('button', { type: 'button', class: 'home-wiki', 'aria-label': 'New game', title: 'New game', on: { click: planGame } },
      ic('plus', 16), h('span', { class: 'home-wiki-l', text: 'New game' }));
    // the page's own scroll is Home's: back from the wiki, it returns to where the owner was
    if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
    fill(app,
      h('header', { class: 'home-bar' }, h('div', { class: 'home-bar-in' }, h('div', { class: 'home-id' }, el.title), el.pills, el.agent, wikiLink, wsLink, newGame, settings)),
      preferences,
      pictureBox,
      h('div', { class: 'home-col' }, el.notices, el.said, h('div', { class: 'st-grid' }, el.turn, el.game), el.studio, el.recent, el.sofar, el.keep),
      h('footer', { class: 'home-foot' }, h('b', { text: 'PixelRiver' }), h('span', { text: 'Local page on this computer' })),
      el.toasts, el.say);
    const toast = K.toaster(el.toasts);
    const say = K.announcer(el.say);
    let route = null;
    /** What a review says while Home is off (the words of the notice at the top of the page), else ''. */
    const offText = () => (S.off === 'stopped' ? 'Home stopped at ' + timeOfDay(S.offAt) + '. Request a new Home link in Agent Chat.' : S.off === 'newer' ? "Home restarted. Open the latest link from your agent." : '');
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
    const media = () => {
      wsMedia = wsMedia || reviewParts.reviewMedia(K, wsModels, { url: () => '', frameUrl: () => '', name: () => '', word: () => '', strip: () => null, grounds: boot.grounds });
      return wsMedia;
    };
    const wsModelAt = (src) => media().modelAt(src);
    const space = parts.studio(K, parts, {
      planGame,
      title, token, mark: markCopy('-studio'), go: (to) => route.go(to), recent: el.recent, studio: el.studio, turn: el.turn, root: objectBox,
      play: openPlay, off: offText, media: { models: wsModels, modelAt: wsModelAt, artViewer: workshopParts.artViewer, colourKit: workshopParts.colourKit, clip: workshopParts.clip },
    });
    const workshop = workshopParts.view(K, workshopParts, { root: workshopBox, token, title, mark: (suffix) => markCopy(suffix || '-ws'), off: offText, go: (to) => route.go(to), onLibrary: space.library, cover: space.cover, artGuide: space.artGuide, pollMs: boot.pollMs || 2000, modelAt: wsModelAt, soundAt: (src) => media().soundAt(src), note: { kit: reviewParts.noteKit, autoName: reviewParts.autoName, shell: boot.noteShell || null } });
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
      return node.getClientRects().length > 0 && r.bottom > (document.querySelector('.pr-bar')?.getBoundingClientRect().bottom || 0) && r.top < window.innerHeight;
    };
    /** `node` has the focus and the keyboard moves it (its ring shows): only then may the page scroll to it by itself. */
    const byKeys = (node) => node.matches(':focus-visible');
    const keyed = (root, key) => key && root.querySelector('[data-fk="' + CSS.escape(key) + '"]');
    const firstTurn = () => el.turn.querySelector('button:not(:disabled), a:not([aria-disabled])') || el.turn.querySelector('h2');
    const jump = h('a', { href: '#home-turn', class: 'btn home-jump', text: 'Skip to Your turn',
      on: { click: (ev) => { ev.preventDefault(); firstTurn()?.focus(); } } });
    document.body.prepend(jump);
    /** Show one of the page's places: the page itself (`app`), a review or the wiki; leaving one closes it. The place it was before when it is Home again after another, else ''. */
    function showPlace(place, path = '') {
      const prefs = path === '/settings';
      const pic = path.startsWith('/picture/');
      preferences.hidden = !prefs;
      if (!pic) closePicture();
      app.querySelector('.home-col').toggleAttribute('hidden', prefs || pic);
      if (!prefs) planner?.hideSettings();
      if (path !== '/new-game') planner?.close();
      const back = shownPlace !== 'app' && place === 'app' ? shownPlace : '';
      shownPlace = place;
      jump.hidden = place !== 'app' || prefs || pic || path === '/new-game' || !S.home;
      if (place !== 'app') aimedKey = null;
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
      const question = !page && anchor && /^request-[1-9]\d*$/.test(anchor) ? Number(anchor.slice(8)) : 0;
      if (!wiki.open(folder ? page + '/' : page, question ? null : anchor, question)) return false;
      showPlace('wiki');
      return true;
    }

    // ------------------------------------------------------------------------------------------ one picture
    /** The picture page's answers: one shown after a newer one was asked for is dropped. */
    let pictureSeq = 0;
    /** The picture page empty and hidden, a load still on its way dropped (a big picture is let go). */
    function closePicture() {
      pictureSeq++;
      pictureBox.hidden = true;
      fill(pictureBox);
    }
    /** The time of something today, else its day and time; '' for none. */
    function stamped(iso) {
      const t = Date.parse(iso || '');
      if (!Number.isFinite(t)) return '';
      const day = new Date(t).toDateString() === new Date(now()).toDateString() ? '' : new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ' ';
      return day + timeOfDay(t);
    }
    /**
     * Show the picture at `rel` (its path in the game's folder): the way back, its name and folder at once, then the
     * picture as Home answers (api/picture: it serves only a picture inside the game), fitted to the window; a click
     * shows it at full size. What the agent said it shows heads the page, the file's name then stands with its folder.
     * Pixel art is drawn crisp. A picture Home will not show says so.
     */
    async function showPicture(rel) {
      const seq = ++pictureSeq;
      const name = rel.split('/').pop() || rel;
      const folder = rel.includes('/') ? 'In ' + rel.slice(0, rel.lastIndexOf('/')) : 'In the game folder';
      const meta = h('p', { class: 'home-pic-meta', text: folder });
      const title = h('h1', { id: 'home-pic-h', text: name });
      const body = h('div', { class: 'home-pic-body' }, h('p', { class: 'home-words', text: 'Loading the picture…' }));
      pictureBox.hidden = false;
      fill(pictureBox,
        h('div', { class: 'home-pic-head' },
          h('a', { class: 'btn', href: '#/' }, ic('left', 16), h('span', { text: 'Home' })),
          h('div', { class: 'home-pic-id' }, title, meta)),
        body);
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      const failed = () => fill(body, notice('err', 'Home could not load the picture. Reload the page to try again.'));
      let out = null;
      try {
        const res = await fetch('api/picture?path=' + encodeURIComponent(rel), { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' } });
        out = res.ok ? await res.json() : null;
      } catch {
        out = null;
      }
      if (seq !== pictureSeq) return;
      const pic = out && out.picture;
      if (!pic) {
        if (out && out.missing) fill(body, notice('err', 'This game has no picture at ' + rel + '. It may have been moved or deleted: ask your agent for a new link.'));
        else failed();
        return;
      }
      if (pic.note) {
        title.textContent = pic.note;
        title.classList.add('is-note');
      }
      meta.textContent = [pic.note && name, folder, stamped(pic.at) && 'saved ' + stamped(pic.at), pic.w && pic.h ? pic.w + ' × ' + pic.h : ''].filter(Boolean).join(' · ');
      const img = h('img', { src: pic.url, alt: pic.note || pic.name, class: pic.pixel ? 'is-pixel' : null, width: pic.w || null, height: pic.h || null });
      img.addEventListener('error', () => { if (seq === pictureSeq) failed(); });
      const frame = h('button', { type: 'button', class: 'home-pic-frame', 'aria-pressed': 'false', 'aria-label': 'Show ' + pic.name + ' at full size' }, img);
      frame.addEventListener('click', () => {
        const full = frame.getAttribute('aria-pressed') !== 'true';
        frame.setAttribute('aria-pressed', String(full));
        frame.classList.toggle('is-full', full);
      });
      fill(body, frame);
      fitPicture();
    }
    /**
     * The fitted picture as tall as the window's room below the frame's top (the page is scrolled to its top while a
     * picture shows), at least a third of the window: Home's header is as tall as its pills make it.
     */
    function fitPicture() {
      const frame = pictureBox.querySelector('.home-pic-frame');
      if (pictureBox.hidden || !(frame instanceof HTMLElement)) return;
      const top = frame.getBoundingClientRect().top + window.scrollY;
      frame.style.setProperty('--pic-room', Math.round(Math.max(window.innerHeight / 3, window.innerHeight - top - 24)) + 'px');
    }
    window.addEventListener('resize', fitPicture);
    /** Open the picture page at a route's address (`/picture/<path>`); a stopped Home opens none. */
    function openPicture(rel, path) {
      if (S.off || !rel || rel.length > 300) return false;
      leaveHome();
      showPlace('app', path);
      showPicture(rel);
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
    /** "14 min" since a time, in whole minutes (a page that counted seconds would never rest); '' under one, or for none. */
    function lasted(since) {
      const t = Date.parse(since || '');
      const min = Number.isFinite(t) ? Math.floor(Math.max(0, now() - t) / 60000) : 0;
      if (min < 1) return '';
      if (min < 60) return min + ' min';
      if (min >= 48 * 60) return Math.floor(min / 1440) + ' days';
      return Math.floor(min / 60) + ' h' + (min % 60 ? ' ' + (min % 60) + ' min' : '');
    }
    /** "asked 14 min ago" for a row's time. */
    function asked(since) {
      if (!Number.isFinite(Date.parse(since || ''))) return '';
      const age = lasted(since);
      return age ? 'asked ' + age + ' ago' : 'asked just now';
    }
    const notice = (kind, text) => h('div', { class: 'notice has-ic ' + kind, role: kind === 'err' ? 'alert' : 'status' }, ic(kind === 'err' ? 'alert-circle' : 'alert', 16), h('p', { text }));
    const marksItem = (state, icon, kids) => h('li', { class: 'is-' + state }, ic(icon, 14), h('span', null, kids));

    // -------------------------------------------------------------------------------------------- Play
    /** Is a press that starts Play still on its way? */
    const opening = () => S.sending || (S.launch && S.launch.state === 'opening');
    async function openPlay(object = '', version = '', historyKey = '', action = 'open-play') {
      if (opening() || S.off) return;
      S.sending = true;
      const id = crypto.randomUUID().replaceAll('-', '');
      // sent before the tab opens: a browser without tabs opens it in this page's place, and a page that ends sends nothing
      const sent = fetch(window.location.pathname, { method: 'POST', body: new URLSearchParams({ token, action, tab: id, ...(object ? { object } : {}), ...(version ? { version } : {}), ...(historyKey ? { historyKey } : {}) }), credentials: 'same-origin', headers: { accept: 'application/json' } });
      // the press opens the tab, where a browser allows it: it waits there for Play and goes to it (./play-launch.mts)
      const tab = window.open(window.location.pathname + '?play=' + id, '_blank');
      draw();
      let out = null;
      try {
        const res = await sent;
        out = (res.headers.get('content-type') || '').includes('application/json') ? await res.json() : { ok: false, error: res.status === 410 ? 'Home has stopped. Request a new Home link in Agent Chat.' : 'Home could not start Play. Tell your agent: let me play.' };
      } catch {
        out = { ok: false, error: 'Home could not be reached. Tell your agent: let me play.' };
      }
      S.sending = false;
      if (out && out.ok) {
        S.launch = { state: 'opening' };
        space.status('Opening Editor…');
        say('Opening Play.');
      } else {
        tab?.close();
        if (shownPlace !== 'app') space.status(out?.error || 'Could not open Editor.');
        else toast.show({ text: 'Play did not open', sub: (out && out.error) || 'Tell your agent: let me play.', icon: 'alert', timeout: 8000 });
      }
      draw();
      poll();
    }
    /** The button that starts Play: `label`, filled when it is the page's one filled button; "Opening" while a press is on its way. */
    function playButton(label, { filled, fk }) {
      const busy = opening();
      const expected = S.home?.game.play.historyKey;
      return h('button', { class: 'btn btn-lg' + (filled ? ' btn-primary' : '') + (busy ? ' is-busy' : ''), type: 'button', disabled: busy || Boolean(S.off || S.trouble), 'data-fk': fk, on: { click: () => openPlay('', '', expected) } }, busy ? null : ic('play', 14), busy ? 'Opening' : label);
    }

    /**
     * Play latest: the newest kept version (a finished milestone, the finished game, or one that passed your agent's
     * playtests), the earlier ones, and one on its way or one that did not build. It plays apart from your agent's work.
     */
    function latestPlay(L, { filled }) {
      const busy = opening();
      const out = [];
      // a version between two milestones is named by its time already
      const timed = (v) => v.label.endsWith(timeOfDay(Date.parse(v.at)));
      if (L.version) {
        const v = L.version;
        out.push(h('div', { class: 'home-play home-latest' },
          h('button', { class: 'btn btn-lg' + (filled ? ' btn-primary' : '') + (busy ? ' is-busy' : ''), type: 'button', disabled: busy || Boolean(S.off || S.trouble), 'data-fk': 'play-latest', 'data-version': v.id,
            title: 'Plays a kept version while your agent keeps working', on: { click: () => openPlay('', v.id, '', 'open-latest') } }, busy ? null : ic('play', 14), busy ? 'Opening' : 'Play latest: ' + v.label),
          timed(v) ? null : h('span', { class: 'muted', text: 'Saved ' + timeOfDay(Date.parse(v.at)) }),
          L.earlier.length ? h('details', { class: 'home-earlier' }, h('summary', { text: 'Earlier versions' }),
            h('ul', null, L.earlier.map((e) => h('li', null, h('button', { type: 'button', class: 'linkbtn', 'data-version': e.id, disabled: busy || Boolean(S.off || S.trouble),
              on: { click: () => openPlay('', e.id, '', 'open-latest') } }, e.label + (timed(e) ? '' : ' · ' + timeOfDay(Date.parse(e.at)))))))) : null));
      }
      const ready = L.version ? ' ' + L.version.label + ' is ready to play.' : '';
      if (L.coming) out.push(h('p', { class: 'home-words', text: L.coming.label + ' is on its way.' + ready }));
      else if (L.failed) out.push(h('p', { class: 'home-words', text: L.failed.label + ' did not build' + (L.failed.why ? ': ' + L.failed.why : '.') + ready }));
      const said = latestNotesText(L.notes);
      if (said) out.push(h('p', { class: 'home-words', 'data-fk': 'latest-notes', text: said }));
      return out;
    }

    /** Where the owner's notes from Play latest stand: nobody waits on that window, so the agent hears of them as it works. */
    function latestNotesText(n) {
      if (!n) return '';
      const notes = (k) => (k === 1 ? 'your note' : 'your ' + k + ' notes');
      const working = ['coding', 'running'].includes(S.home?.agent?.state || '');
      if (n.waiting) return working ? 'Your agent reads ' + notes(n.waiting) + ' at its next step.' : 'Your agent reads ' + notes(n.waiting) + ' in its next task.';
      return n.read ? 'Your agent has read ' + notes(n.read) + '.' : 'Your agent replied to your notes.';
    }

    // The same live session follows the owner between Studio and Workshop.
    function buildLabel(p) {
      if (p.state === 'building') return 'Building ' + (p.build + 1);
      if (p.state === 'failed') return 'Build failed';
      const steer = S.home.steer?.state;
      if (steer) return { asked: 'Pausing', held: 'On hold', resuming: 'Resuming' }[steer];
      return S.home.agent?.state === 'coding' ? 'Next ' + (p.build + 1) : '';
    }
    /** Send the build a direction, a pause or a resume; the answer, or undefined when delivery is not known. */
    async function steerBuild(fields) {
      try {
        const res = await fetch(location.pathname, { method: 'POST', body: new URLSearchParams({ token, action: 'steer', ...fields }), credentials: 'same-origin', headers: { accept: 'application/json' } });
        return await res.json();
      } catch { return undefined; }
    }
    const UNSURE = 'Could not confirm delivery. Check Build history before retrying.';
    /** Resume, from the card that says the build is on hold. */
    async function resumeBuild() {
      if (S.steering || S.off || S.trouble) return;
      S.steering = true;
      draw();
      const out = await steerBuild({ mode: 'resume' });
      if (out?.ok) say('Resume sent.');
      else toast.show({ text: 'Not sent', sub: out?.error || UNSURE, icon: 'alert', timeout: 8000 });
      await poll();
      S.steering = false;
      draw();
    }
    /**
     * Build history and the owner's steering of the build, in one sheet: the kept builds of the newest Play session where
     * there are any, and a direction, a pause or a resume for the project (S.home.steer) whatever Play window was open.
     */
    function openHistory(focusDirection = false) {
      const live = () => S.home?.game.play;
      const steer = () => S.home?.steer;
      if (refreshHistory || !live()?.historyKey && !steer()) return;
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
      let displayed = target;
      const button = (text, click, disabled = false, key = null) => h('button', { class: 'btn', type: 'button', text, disabled, 'data-fk': key, on: { click } });
      const send = button('Send direction', () => submit('direction'));
      send.classList.add('btn-primary');
      const paused = () => ['asked', 'held'].includes(steer()?.state);
      const state = button('', () => submit(paused() ? 'resume' : 'pause'));
      const retarget = button('', () => { target = live().historyKey; ready(); draft.focus(); });
      function ready() {
        const p = live();
        const stale = p?.historyKey !== target;
        const blocked = busy || !steer() || !!S.off || !!S.trouble;
        draft.readOnly = busy;
        retarget.disabled = blocked;
        retarget.hidden = !stale;
        retarget.textContent = 'Use draft on build ' + p?.build;
        state.textContent = paused() ? 'Request resume' : 'Request pause';
        // a finished game has nothing to pause
        state.hidden = S.home?.stage.id === 'done' && !paused();
        state.disabled = blocked || steer().state === 'resuming';
        send.disabled = blocked || stale || !draft.value.trim();
      }
      async function submit(mode, version = 0) {
        const key = live()?.historyKey;
        // a build is restored, and a draft sent, only while the build it was chosen for is the current one
        if (busy || S.off || S.trouble || (version ? !key || displayed !== key : mode === 'direction' && target !== key)) return;
        const sender = document.activeElement;
        busy = true;
        confirm = 0;
        result.hidden = true;
        refresh();
        let out;
        if (!version) out = await steerBuild({ mode, ...(mode === 'direction' ? { text: draft.value.trim(), ...(key ? { historyKey: key } : {}) } : {}) });
        else try {
          const res = await fetch(location.pathname, { method: 'POST', body: new URLSearchParams({ token, action: 'history-restore', historyKey: key, version: String(version) }), credentials: 'same-origin', headers: { accept: 'application/json' } });
          out = await res.json();
        } catch { /* said below: delivery is uncertain */ }
        if (out?.ok && mode === 'direction') draft.value = '';
        // Only the live directions list knows whether a note is still queued.
        if (out?.ok && !version) {
          say('Sent to your agent.');
        } else {
          result.textContent = out?.ok ? 'Requested a playable copy of build ' + version + '.' : out?.error || UNSURE;
          result.hidden = false;
        }
        await poll();
        busy = false;
        refresh();
        if (dialog.open && (document.activeElement === document.body || document.activeElement === dialog)) {
          (sender === state && !state.disabled ? state : version ? keyed(cards, 'version') : draft)?.focus();
        }
      }
      function refresh() {
        const p = live();
        if (!draft.value) target = p?.historyKey;
        ready();
        if (displayed !== p?.historyKey) {
          if (confirm) {
            result.hidden = false;
            result.textContent = 'Build history changed. Check the current build before confirming a new copy.';
          }
          confirm = 0;
          compare = false;
          selected = p?.build;
          displayed = p?.historyKey;
        }
        const key = JSON.stringify([p, steer(), busy, selected, compare, confirm, opening(), S.off, S.trouble]);
        if (key === last) return;
        last = key;
        fill(log, (steer()?.directions || []).map((entry) => h('p', null,
          h('b', null, entry.status === 'sent' ? 'Queued' : entry.status === 'question' ? 'Needs reply' : entry.status === 'wontfix' ? 'Declined' : entry.status === 'fixed' ? 'Fixed' : 'Received'),
          ' · ', entry.mode === 'direction' ? '' : entry.mode === 'pause' ? 'Pause · ' : 'Resume · ', entry.text)));
        cards.hidden = !p?.historyKey;
        if (!p?.historyKey) {
          fill(cards);
          if (S.off) { result.hidden = false; result.textContent = offText(); }
          return;
        }
        current.textContent = offText() || ['Build ' + p.build, buildLabel(p)].filter(Boolean).join(' · ');
        const versions = p.versions;
        const now = versions.find((v) => v.n === p.build);
        const pick = versions.find((v) => v.n === selected) || versions[0];
        const other = pick === now ? versions.find((v) => v.n !== pick.n) : now;
        const locked = busy || !!S.off || !!S.trouble || opening() || p.state === 'building';
        const picker = h('select', { class: 'btn', 'aria-label': 'Saved version', 'data-fk': 'version', on: { change: () => {
          selected = Number(picker.value); confirm = 0; refresh();
        } } }, versions.map((v) => h('option', { value: v.n, selected: pick === v, text: 'Build ' + v.n + (v === now ? ' · Current' : '') })));
        function card(v) {
          const copy = v !== now && confirm === v.n;
          return h('article', null,
            v.picture ? h('img', { src: v.picture.src, alt: 'Game capture for build ' + v.n }) : null,
            h('strong', null, 'Build ' + v.n, v === now ? ' · Current' : ''),
            h('small', null, new Date(v.builtAt).toLocaleString(), v.restored ? ' · Copy of build ' + v.restored : ''),
            v.request ? h('p', null, h('b', null, 'Prior request '), v.request) : null,
            v.verification ? h('p', null, v.verification) : null,
            v.changes?.length ? h('details', { open: keyed(cards, 'changes-' + v.n)?.parentElement?.open }, h('summary', { 'data-fk': 'changes-' + v.n }, 'Changed files (' + v.changes.length + ')'), v.changes.map((file) => h('code', { text: file }))) : null,
            copy ? h('p', null, 'Create a new playable copy of build ' + v.n + '? Source files stay unchanged.') : null,
            h('div', { class: 'st-history-row' },
              copy ? button('Cancel', () => { confirm = 0; refresh(); keyed(cards, 'restore-' + v.n)?.focus(); }) : button('Play', () => { close(); openPlay('', String(v.n), p.historyKey); }, locked, 'play-' + v.n),
              v === now ? null : button(copy ? 'Confirm copy' : 'Restore as new', () => {
                if (copy) submit('restore', v.n);
                else { confirm = v.n; refresh(); }
              }, locked, 'restore-' + v.n)));
        }
        const hadFocus = cards.contains(document.activeElement);
        K.keepFocus(cards, () => fill(cards, h('div', { class: 'st-history-row' }, current, picker, other ? button(compare ? 'Single view' : 'Compare', () => { compare = !compare; confirm = 0; refresh(); }, false, 'compare') : null),
          h('div', { class: 'st-build-cards' }, card(pick), compare && other ? card(other) : null)));
        if (hadFocus && !cards.contains(document.activeElement)) picker.focus();
      }
      state.title = 'Your agent pauses at its next safe point. Gameplay and running jobs go on, and spending limits stay.';
      const history = !!live()?.historyKey;
      fill(dialog, K.sheetHead({ title: history ? 'Build history' : 'Steer your agent', id: 'st-history-title', close }),
        h('div', { class: 'sheet-body' }, cards, result,
          steer() ? h('div', { class: 'st-steer' }, history ? h('strong', null, 'Steer your agent') : null, draft,
            h('div', { class: 'st-history-row' }, send, state, retarget), log) : null));
      document.body.append(dialog);
      refreshHistory = refresh;
      cards.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && ev.repeat && ev.target.closest('[data-fk^="restore-"]')) ev.preventDefault();
      });
      dialog.addEventListener('cancel', (ev) => {
        if (confirm) { ev.preventDefault(); confirm = 0; refresh(); }
      });
      dialog.addEventListener('close', () => { refreshHistory = null; dialog.remove(); }, { once: true });
      refresh();
      dialog.showModal();
      if (focusDirection) draft.focus();
    }

    // -------------------------------------------------------------------------------------------- parts
    function drawHead(D) {
      const n = D ? D.turns.filter((r) => r.state === 'waiting').length + WK.questions.length : 0;
      const title = D ? D.title : S.title;
      // the wiki names the tab after what it shows
      if (shownPlace === 'app') document.title = (n ? '(' + n + ') ' : '') + title;
      space.update(n);
      const p = D?.game.play;
      historyButton.hidden = !p?.build || !(p.historyKey || D.steer);
      if (!historyButton.hidden) {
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
      part('agent', [D && D.agent, S.off, S.trouble], () => {
        const a = D && D.agent;
        el.agent.hidden = !a;
        if (!a) return;
        // once Home is off the line is what the agent did last, not what it does now: no live dot
        const stale = S.off || S.trouble;
        el.agent.className = 'agent home-agent' + (a.state === 'quiet' || stale ? ' is-quiet' : '');
        // one line in the header whatever it says, so a step starting or ending never moves the page: a long step (or a
        // long line) is cut short on the screen, and the whole line is the tooltip
        const line = stale ? 'Last seen ' + timeOfDay(clock.server) + ' · ' + a.text : a.text;
        el.agent.title = line;
        const at = a.step ? line.indexOf(a.step) : -1;
        // how long the step runs stays in sight beside its words
        const tail = at < 0 ? '' : line.slice(at + a.step.length);
        const estimate = tail.indexOf(' (');
        fill(el.agent, at < 0 ? h('span', { class: 'agent-text', text: line }) : [
          h('span', { class: 'agent-text agent-step', text: line.slice(0, at) + a.step }),
          h('span', { class: 'agent-tail', text: estimate < 0 ? tail : tail.slice(0, estimate) }),
          estimate < 0 ? null : h('span', { class: 'agent-estimate', text: tail.slice(estimate) })]);
      });
    }

    function drawNotices(D) {
      const list = [];
      if (S.off === 'stopped') list.push(['warn', 'Home stopped at ' + timeOfDay(S.offAt) + '. This page shows what it knew then. Request a new Home link in Agent Chat.']);
      if (S.off === 'newer') list.push(['warn', "Home restarted. Open the latest link from your agent."]);
      if (S.trouble === 'cannot-read') list.push(['err', boot.cannotRead]);
      if (D && D.agent && D.agent.notice && !S.off && !S.trouble) list.push(['warn', D.agent.notice]);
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
      const place = typeof row.to === 'string' && (row.to.indexOf('/review/') === 0 || row.to.indexOf('/workshop/') === 0 ||
        row.to === '/new-game') && row.state === 'waiting' ? row.to : null;
      // a question about how close a scene is has no window here: the agent asked it in chat
      if (row.kind === 'decide' && row.state === 'waiting') lines.push(IN_CHAT);
      // a row waiting over a day: the game may have moved past it
      if (row.old) lines.push('This request is over a day old. Check in Agent Chat before acting.');
      const button = place ? row.button || 'Open it' : canPlay && row.state === 'waiting' ? row.button || 'Play it' : canPlay && row.state === 'building' ? 'Building' : null;
      return { id: row.id, kind: row.kind, old: Boolean(row.old), title: row.title, long: typeof row.long === 'string' && row.long ? row.long : null, lines, button, place, disabled: row.state === 'building', quiet: row.state === 'closed' || row.state === 'failed' || Boolean(row.old) };
    }
    /** The button of a row whose review opens in this page. */
    const placeButton = (r, filled) => h('button', {
      class: 'btn btn-lg' + (filled ? ' btn-primary' : ''), type: 'button', disabled: Boolean(S.off || S.trouble),
      'aria-label': r.button + ' · ' + r.title, 'data-fk': 'row-' + r.id,
      on: { click: () => {
        if (!S.home.turns.some((row) => row.state === 'waiting' && row.id === r.id && row.to === r.place)) return poll();
        route.go(r.place);
      } },
    }, r.button);

    /**
     * What stands above the owner's rows, or null: the build on hold (or about to be, or to go on), with Resume, or their
     * approval of the plan that no longer counts. No row and not counted: nobody asked them for it.
     */
    function standing(D) {
      const s = D.steer;
      const chat = 'Say "continue" in your agent’s chat.';
      if (D.again) return { icon: 'alert', title: D.again.takenBack ? 'Build order taken back' : 'Your plan changed', lines: ['Your approval no longer counts.', D.again.heard ? 'Approve the plan again when it comes.' : chat] };
      if (s?.state === 'held') return { icon: 'pause', title: 'On hold', lines: [['Since ' + stamped(s.since), lasted(s.since)].filter(Boolean).join(' · ')], resume: 'main' };
      if (s?.state === 'asked') return { icon: 'pause', title: 'Pausing', lines: [s.heard ? 'At the next safe point' : 'Say "pause" in your agent’s chat.'], resume: 'plain' };
      if (s?.state === 'resuming') return { icon: 'play', title: 'Resuming', lines: [s.heard ? 'Your agent goes on.' : chat] };
      return null;
    }

    // Reorder between visits to the list, never between aiming at a review and
    // activating it. Only the order is held. Every row uses the latest server data.
    let shownOrder = [], heldOrder = false;
    function drawTurn(D, aiming) {
      let rows = D.turns.map((r) => rowView(r, D));
      const next = rows.find((r) => r.button && !r.disabled && !r.old);
      heldOrder = false;
      if (aiming && shownOrder.length === rows.length && shownOrder.some((id, i) => id !== rows[i].id)) {
        const latest = new Map(rows.map((r) => [r.id, r]));
        if (shownOrder.every((id) => latest.has(id))) {
          rows = shownOrder.map((id) => latest.get(id));
          heldOrder = true;
        }
      }
      shownOrder = rows.map((r) => r.id);
      const waiting = D.turns.filter((r) => r.state === 'waiting').length + WK.questions.length;
      const stand = standing(D);
      // the one filled button is the next thing to do: never an old row's (the game may have moved past it), and Resume
      // while the build is on hold
      const first = stand?.resume === 'main' ? -1 : rows.indexOf(next);
      part('turn', [rows, first, D.nothing, opening(), S.off, S.trouble, WK.questions, waiting, D.game.play.historyKey, stand, S.steering], () => K.keepFocus(el.turn, () => {
        el.turn.classList.toggle('is-wait', waiting > 0 || Boolean(stand));
        const head = h('h2', { class: 'home-h', id: 'home-turn', tabindex: '-1', 'data-fk': 'turn-head' }, 'Your turn', waiting ? h('span', { class: 'home-count', 'aria-label': waiting + ' waiting', text: String(waiting) }) : null);
        const questions = WK.questions.map((q) => h('a', { class: 'linkbtn home-question', href: '#/wiki/#request-' + q.n, 'data-fk': 'question-' + q.n },
          ic('message', 16), 'Answer Wiki question ' + q.n + (q.pageTitle ? ' · ' + q.pageTitle : '')));
        if (!rows.length && !stand) return fill(el.turn, head, questions.length ? questions : h('p', { class: 'home-none', text: S.off || S.trouble ? 'No pending requests at the last update.' : D.nothing }));
        return fill(el.turn, head, questions, h('ul', { class: 'rows turns' }, stand ? h('li', { class: 'row home-stand' },
          h('span', { class: 'row-icon', 'aria-hidden': 'true' }, ic(stand.icon, 20)),
          h('div', { class: 'row-text' }, h('p', { class: 'row-title', text: stand.title }), stand.lines.map((text) => h('p', { class: 'row-detail', text }))),
          stand.resume ? h('button', { class: 'btn btn-lg' + (stand.resume === 'main' ? ' btn-primary' : ''), type: 'button', 'data-fk': 'resume', disabled: S.steering || Boolean(S.off || S.trouble), on: { click: resumeBuild } }, ic('play', 14), 'Resume') : null) : null, rows.map((r, i) => h('li', { class: 'row' + (r.quiet ? ' is-quiet' : ''), title: r.long },
          h('span', { class: 'row-icon', 'aria-hidden': 'true' }, ic(ICONS[r.kind] || 'info', 20)),
          h('div', { class: 'row-text' }, h('p', { class: 'row-title', text: r.title }), r.lines.map((text) => h('p', { class: 'row-detail', text }))),
          !r.button ? null : r.disabled ? h('button', { class: 'btn btn-lg', type: 'button', disabled: true, text: r.button }) : r.place ? placeButton(r, i === first) : playButton(r.button, { filled: i === first, fk: 'row-' + r.id })))));
      }));
      return first >= 0 || stand?.resume === 'main';
    }

    let comparing = false;
    /** A build picture narrower than this is an older PixelRiver's thumbnail. */
    const SMALL_PICTURE = 480;
    let comparison;
    // what the owner chose to see, the build's picture or the playtest's, for the build it was chosen for
    let chosen = { key: undefined, build: false };
    function drawGame(D, rowHasButton) {
      const g = D.game;
      // Only a saved canvas from the version being played may carry its build number.
      const build = g.play.versions?.find(v => v.n === g.play.build && v.picture);
      // a moment of play stands beside the look; a first frame (a title) only where there is no capture of play
      const lead = build && (!g.capture || (build.picture.play && build.picture.w >= SMALL_PICTURE));
      const showBuild = build && (!g.capture || (chosen.key === g.play.historyKey ? chosen.build : lead));
      const shot = showBuild ? { label: 'Build ' + build.n, at: build.picture.at, behind: null } : g.capture;
      const pictures = Boolean(g.target || shot);
      const heading = showBuild ? shot.label + ' · In game' : !shot && g.target ? 'Visual target · Concept art'
        : shot?.behind ? 'Earlier capture' : 'The game now';
      part('game-shape', [pictures, Boolean(g.plan), heading], () => {
        const cols = [pictures ? el.look : el.under, g.plan ? el.plan : null];
        if (pictures) fill(el.look, el.frame, el.under);
        fill(el.game, h('h2', { class: 'home-h', id: 'home-game', text: heading }), h('div', { class: 'home-now' + (g.plan && pictures ? '' : ' is-single') }, cols));
      });
      // the frame is made again only for another picture, so the handle stays where the owner left it; it is drawn
      // only while the page itself shows, so the wiki or a review in its place loads no picture of it (the browser
      // fetches a picture even in a hidden part of the page); back on the page, it is drawn then
      if (shownPlace === 'app' && !comparing) part('frame', [g.target?.at, shot?.at, shot?.label, showBuild && g.play.historyKey], () => {
        const focused = el.frame.contains(document.activeElement);
        if (!pictures) { comparison = null; fill(el.frame); if (focused) el.game.querySelector('h2')?.focus(); return; }
        const src = (n, pic) => 'f/' + n + '?v=' + encodeURIComponent(pic.at);
        const both = g.target && shot;
        const photo = showBuild ? build.picture.src : shot && src(1, shot);
        const made = K.compare(el.frame, {
          at: showBuild ? 70 : comparison?.get() ?? 50,
          a: showBuild ? photo : g.target ? src(0, g.target) : photo,
          b: !both ? null : showBuild ? src(0, g.target) : photo,
          labels: showBuild ? [shot.label, 'Concept art'] : g.target ? ['The look you picked', shot?.label] : [shot.label],
          label: !both ? '' : showBuild ? 'Compare ' + shot.label + ' with the concept art'
            : 'Compare the look you picked with ' + shot.label[0].toLowerCase() + shot.label.slice(1),
        });
        made.frame.classList.toggle('is-alone', !both);
        // a picture of an older PixelRiver is shown at its own size, never blown up
        made.frame.classList.toggle('is-small', Boolean(showBuild) && build.picture.w < SMALL_PICTURE);
        comparison = both ? made : null;
        const range = made.frame.querySelector('input');
        if (range) {
          range.setAttribute('aria-description', 'Use the arrow keys to compare the pictures.');
          made.frame.addEventListener('pointerdown', (ev) => { if (!ev.button) comparing = true; });
          for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) made.frame.addEventListener(name, () => {
            if (comparing) { comparing = false; draw(); }
          });
        }
        if (focused) (range || el.game.querySelector('h2'))?.focus({ preventScroll: true });
        return made;
      });
      if (!comparing) part('under', [g.target && 1, g.capture?.label, showBuild, g.look && g.look.text, g.capture && g.capture.behind, g.play, Boolean(D.steer), rowHasButton, opening(), S.off, S.trouble], () => K.keepFocus(el.under, () => {
        const kids = [];
        if (g.target && shot) kids.push(h('p', { class: 'home-score' }, !showBuild && g.look ? g.look.text + ' ' : null, h('span', { class: 'muted', text: 'Drag or use arrow keys to compare.' })));
        if (build && g.capture) kids.push(h('button', { type: 'button', class: 'btn btn-sm', 'data-fk': 'home-capture',
          text: showBuild ? 'Show ' + g.capture.label : 'Show build ' + build.n,
          on: { click: () => { chosen = { key: g.play.historyKey, build: !showBuild }; comparison = null; draw(); } } }));
        // a picture older than the build Play runs says so, and what brings it up to date
        if (shot?.behind) kids.push(h('p', { class: 'home-words home-behind', text: shot.behind }));
        if (!g.target) kids.push(h('p', { class: 'home-words', text: 'No target picture yet.' }));
        else if (!shot && g.noPlay) kids.push(h('p', { class: 'home-words', text: 'No picture of play yet.' }));
        // the owner's own, whatever Play window is open or was: the kept builds, and a word to the build
        const tools = [
          g.play.versions?.length ? h('button', { type: 'button', class: 'btn', 'data-fk': 'play-history', disabled: Boolean(S.off),
            'aria-haspopup': 'dialog', on: { click: () => openHistory() } }, ic('history', 16), 'Build history') : null,
          D.steer ? h('button', { type: 'button', class: 'btn', 'data-fk': 'game-change', disabled: Boolean(S.off),
            'aria-haspopup': 'dialog', on: { click: () => openHistory(true) } }, ic('pen', 16), 'Request game change') : null,
        ].filter(Boolean);
        if (g.play.can) {
          const failed = g.play.state === 'failed';
          // starting Play builds the game again, so a failed build leaves nothing to press until one succeeds
          const note = failed ? 'The newest build failed. Play returns after a successful build.' + (g.play.build ? ' Last good build ' + g.play.build + '.' : '') : g.play.text;
          kids.push(h('div', { class: 'home-play' },
            g.play.state === 'building' ? h('button', { class: 'btn btn-lg', type: 'button', disabled: true, text: 'Building' })
              : failed ? h('button', { class: 'btn btn-lg', type: 'button', disabled: true }, ic('play', 14), g.play.label)
                : playButton(g.play.label, { filled: !rowHasButton, fk: 'play' }),
            tools,
            note ? h('p', { text: note }) : null));
          if (g.play.latest) kids.push(...latestPlay(g.play.latest, { filled: false }));
        } else {
          if (g.play.text) kids.push(h('p', { class: 'home-words', text: g.play.text }));
          // a hands-off build plays its kept versions only: that button is the page's main one when nothing else waits
          if (g.play.latest) kids.push(...latestPlay(g.play.latest, { filled: !rowHasButton }));
          if (tools.length) kids.push(h('div', { class: 'home-play' }, tools));
        }
        fill(el.under, kids);
      }));
      part('plan', [g.plan, g.lanes], () => K.keepFocus(el.plan, () => {
        const p = g.plan;
        if (!p) return fill(el.plan);
        const stateIcon = { done: 'check', now: 'play', todo: 'circle' };
        const beside = (m) => (m.n === null ? m.title : m.n + ', ' + m.title);
        return fill(el.plan,
          // the dot ends the first part, so a long title that wraps starts its own line clean; the whole plan is in the wiki
          h('div', { class: 'home-plan-head' },
            h('h3', { class: 'home-ms' }, h('span', { text: p.n === null ? 'Finishing' : 'Milestone ' + p.n + ' of ' + p.of }), p.n === null ? null : h('span', { class: 'home-ms-title', text: p.title }), h('span', { class: 'home-ms-count', text: p.done + ' of ' + p.total })),
            h('a', { class: 'linkbtn home-plan-open', 'data-fk': 'open-plan', href: '#/wiki/plan' }, 'Open the plan', ic('right', 14))),
          h('ul', { class: 'marks tasks' }, p.tasks.map((t) => marksItem(t.state, stateIcon[t.state], [h('span', { class: 'sr', text: t.state === 'done' ? 'Done: ' : t.state === 'now' ? 'Now: ' : 'To do: ' }), t.text]))),
          p.before ? h('p', { class: 'home-line' }, h('b', { text: 'Done: ' }), beside(p.before)) : null,
          p.after ? h('p', { class: 'home-line' }, h('b', { text: 'Next: ' }), beside(p.after)) : null,
          g.lanes.length ? h('h3', { class: 'home-sub', text: 'Done means all three' }) : null,
          g.lanes.length ? h('ul', { class: 'marks lanes' }, g.lanes.map((l) => marksItem(l.met === true ? 'done' : 'todo', l.met === true ? 'check' : 'circle', [h('span', { class: 'sr', text: l.met === true ? 'Met: ' : 'Open: ' }), h('b', { text: l.label }), ' ', l.text]))) : null);
      }));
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
            return h('li', { tabindex: '-1' }, r.to ? h('a', { class: 'row', 'data-fk': 'trail-' + r.to, 'aria-label': [r.kind, r.text, r.date].join(' · '), href: '#' + r.to }, cells) : h('div', { class: 'row' }, cells));
          }))),
          D.trail.length > rows.length ? h('button', { class: 'linkbtn home-more', type: 'button', 'data-fk': 'trail-all', disabled: Boolean(S.off), on: { click: () => {
            S.all = true;
            draw();
            const added = el.sofar.querySelectorAll('li')[rows.length];
            (added?.querySelector('a') || added)?.focus();
          } } }, 'Show all ' + D.trail.length) : null);
      }));
    }

    // A poll can change the order while a player is aiming at a review. Anchor that
    // action by identity. If it disappeared, do not let a stationary click hit its neighbour.
    let aimedKey = null;
    document.addEventListener('pointermove', (ev) => {
      aimedKey = null;
      if (heldOrder && !el.turn.contains(ev.target)) draw();
    });
    el.turn.addEventListener('click', (ev) => {
      const key = aimedKey;
      aimedKey = null;
      if (key && ev.detail && ev.target.closest('[data-fk]')?.getAttribute('data-fk') !== key) {
        ev.preventDefault();
        ev.stopPropagation();
        say('The queue changed. Choose a review again.');
      }
    }, true);
    app.addEventListener('click', (ev) => {
      if (S.off && ev.target instanceof Element && ev.target.closest('a[href^="#/"]')) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    }, true);
    function draw() {
      const D = S.home;
      const aimed = el.turn.querySelector('[data-fk]:is(button,a):hover');
      const previousTop = aimed?.getBoundingClientRect().top;
      const hadFocus = el.turn.contains(document.activeElement);
      const inSight = hadFocus && inWindow(document.activeElement);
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
      jump.hidden = shownPlace !== 'app' || !preferences.hidden || !D;
      // an open review and the wiki follow the page's state (Home stopped, a newer link)
      review.refresh();
      wiki.refresh();
      planner?.refreshTarget();
      if (D) {
        drawGame(D, drawTurn(D, Boolean(aimed)));
        drawTrail(D);
      }
      for (const link of app.querySelectorAll('.home-col a[href^="#/"],.home-bar a[href^="#/"]')) {
        if (S.off) {
          link.setAttribute('aria-disabled', 'true');
          link.setAttribute('tabindex', '-1');
        } else if (link.getAttribute('tabindex') === '-1') {
          link.removeAttribute('aria-disabled');
          link.removeAttribute('tabindex');
        }
      }
      // A poll can remove the action under a held key. Never arm its neighbour.
      if (hadFocus && !el.turn.contains(document.activeElement)) el.turn.querySelector('h2')?.focus({ preventScroll: true });
      if (aimed && !aimed.isConnected) {
        // Hover state is still being recalculated. Compare the actual click target instead.
        aimedKey ||= aimed.getAttribute('data-fk');
        // An age warning can add a line above the same button. Compensate only
        // for that small shift, never a move to another part of the list.
        const target = keyed(el.turn, aimedKey);
        if (target && heldOrder) {
          const delta = target.getBoundingClientRect().top - previousTop;
          if (Math.abs(delta) <= target.closest('li')?.offsetHeight) window.scrollBy({ top: delta, behavior: 'instant' });
        }
      } else if (inSight && document.activeElement && byKeys(document.activeElement) && !inWindow(document.activeElement)) {
        document.activeElement.scrollIntoView({ block: 'nearest' });
      }
    }

    // -------------------------------------------------------------------------------------------- the wiki's link
    /** What the Wiki link shows: the owner's open requests and whether the agent asks them something (the wiki's index). */
    const WK = { version: '', open: 0, question: false, questions: [], timer: 0 };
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
            WK.questions = body.wiki.requests.filter((r) => r && r.status === 'question' && Number.isSafeInteger(r.n));
            WK.question = WK.questions.length > 0;
          } else if (body && body.trouble) {
            WK.version = '';
            WK.open = 0;
            WK.question = false;
            WK.questions = [];
          }
        } catch {
          // the next ask tries again; Home's own poll tells a stopped Home
        }
        draw();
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
      // a click or a key press since the last poll is the owner using Home (the server marks it: only a used tab holds a turn)
      const used = S.used;
      try {
        res = await fetch('api/home?v=' + encodeURIComponent(S.home ? S.home.version : '') + (used ? '&used=1' : ''), { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' } });
        body = await res.json();
        if (used && res.ok) S.used = false;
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
        if (!body.trouble) clock = { server: Date.parse(body.now) || clock.server, local: performance.now() };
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
        // a newer tab took over while this look was on its way: this one stays aside
        if (S.retired) return;
        if (res.ok && /^\/s\/[^/]+\/$/.test(to.pathname) && to.pathname !== location.pathname) {
          if (space.reconnect(to.pathname)) followT = 0;
          else location.replace(to.pathname + location.hash);
          return;
        }
      } catch {
        // no Home on this port yet
      }
      followT = setTimeout(follow, document.hidden ? 30000 : 5000);
    }
    // -------------------------------------------------------------------------------------------- one tab
    /**
     * One Home tab per game (K.oneTab): a newer tab takes over, and this one stops asking for news and closes itself
     * (Home moves in place, so the browser lets a tab close itself), unless it holds words not sent yet. A tab still
     * open says so, with a way to use it again.
     */
    let tabs = K.oneTab('pixelriver-home', retireTab);
    let retiredBox = null;
    /** What the notice made inert (the whole page under it, the mode bar too), to give back with Use this tab. */
    let stilled = [];
    function retireTab() {
      S.retired = true;
      S.closed = true;
      clearTimeout(timer);
      clearTimeout(followT);
      clearTimeout(WK.timer);
      const words = [...document.querySelectorAll('textarea')].some((t) => t.value.trim() !== '' && t.value !== t.defaultValue);
      if (!words) window.close();
      // still here: it holds words, or the browser kept it open
      setTimeout(() => showRetired(words), words ? 0 : 300);
    }
    function showRetired(words) {
      if (!S.retired || retiredBox) return;
      const key = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘W' : 'Ctrl+W';
      const use = h('button', { class: 'btn btn-primary', type: 'button', 'data-fk': 'use-tab', text: 'Use this tab', on: { click: useTab } });
      retiredBox = h('div', { class: 'home-retired', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'home-retired-h', 'aria-describedby': 'home-retired-p' },
        h('div', { class: 'home-retired-in' },
          h('h2', { id: 'home-retired-h', text: 'Home moved to a newer tab' }),
          h('p', { id: 'home-retired-p', text: words ? "This tab has words you haven't sent, so it stayed open. Use it to send them, or close it." : 'This tab no longer updates. Press ' + key + ' to close it.' }),
          h('div', { class: 'home-retired-acts' },
            words ? h('button', { class: 'btn', type: 'button', 'data-fk': 'close-tab', text: 'Close this tab', on: { click: () => window.close() } }) : null,
            use)));
      stilled = [...document.body.children].filter((n) => !n.hasAttribute('inert'));
      for (const n of stilled) n.setAttribute('inert', '');
      document.body.append(retiredBox);
      use.focus();
    }
    /** Back to work in this tab: it claims Home again (the other tab steps aside) and asks for news at once. */
    function useTab() {
      retiredBox?.remove();
      retiredBox = null;
      for (const n of stilled) n.removeAttribute('inert');
      stilled = [];
      S.retired = false;
      S.closed = false;
      tabs = K.oneTab('pixelriver-home', retireTab);
      tabs.claim();
      poll();
      pollWiki();
    }
    const markUsed = () => { S.used = true; };
    document.addEventListener('pointerdown', markUsed, true);
    document.addEventListener('keydown', markUsed, true);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || S.retired) return;
      // the tab the owner looks at is the one Home keeps
      tabs.claim();
      poll();
      pollWiki();
      if (S.off) follow();
    });
    // "asked 14 min ago" moves on between two answers too
    setInterval(draw, 20000);

    // the page's places: Home itself, a review in its place, and the wiki (an address that names none falls back to Home)
    const showPlanner = (exporting = false) => {
      // Old interview links lead back to the project. Only an explicit New game opens the export form.
      if (S.off || (!S.home?.interviewOpen && !exporting)) return false;
      showPlace('app', '/new-game');
      draw();
      getPlanner().open();
    };
    K.inPlaceLinks();
    route = K.router({
      '/': () => {
        const previous = route.current();
        const back = showPlace('app');
        draw();
        if (back) {
          // where the owner was before the wiki or a review, and the link's news at once
          restoreHome(homeY);
          pollWiki();
        }
        // back from the wiki: the focus goes to the link that leads there again (else to the one the owner pressed when
        // only that one shows), and the move is said
        if (back === 'review') {
          const from = homeFrom;
          homeFrom = null;
          const action = from?.isConnected ? from : keyed(app, from?.getAttribute('data-fk'));
          const next = action && !action.disabled ? action : firstTurn();
          next?.focus({ preventScroll: true });
          // the queue may have put it out of sight meanwhile: the keyboard's place is followed, a pointer's page stays
          if (next && byKeys(next) && !inWindow(next)) {
            unhold();
            next.scrollIntoView({ block: 'center' });
          }
        } else if (previous?.startsWith('/picture/')) {
          // back from a picture: the page where the owner left it
          restoreHome(homeY);
        } else if (previous === '/settings' || previous?.startsWith('/new-game')) {
          (previous === '/settings' ? settings : newGame).focus();
        } else if (back === 'wiki' || back === 'workshop' || back === 'objects') {
          const from = homeFrom;
          homeFrom = null;
          const link = back === 'wiki' ? wikiLink : wsLink;
          (from && from.isConnected && inWindow(from) ? from : link).focus({ preventScroll: true });
          say('Home');
        }
      },
      '/settings': () => {
        if (S.off) return false;
        showPlace('app', '/settings');
        getPlanner().settings(preferences);
      },
      '/new-game': () => showPlanner(),
      '/new-game/export': () => showPlanner(true),
      '/new-game/style': () => showPlanner(),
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
      '/picture/*rel': (p, path) => openPicture(p.rel, path),
      '/wiki': (p, path) => openWiki(path),
      '/wiki/*path': (p, path) => openWiki(path),
      '/workshop': (p, path) => openWorkshop(path),
      '/workshop/objects/*path': (p, path) => {
        if (S.off && shownPlace !== 'objects') return false;
        leaveHome();
        showPlace('objects', path);
      },
      '/workshop/*path': (p, path) => openWorkshop(path),
    });
    route.start();
    tabs.claim();
    // the theme the head set for the first frames (homeFirstTheme): the place shown now holds its own (Home sets no
    // theme of its own on the root element)
    document.documentElement.removeAttribute('data-theme');
    pollWiki();
    // for checks and tests: the open review's controls (null on the page itself), and the wiki's
    window.__pixelriverHome = Object.freeze({ review: () => review.hooks(), wiki: () => wiki.hooks(), workshop: () => workshop.hooks(), go: (to) => route.go(to), poll: () => poll(), retired: () => S.retired });
    again();
  });
};
