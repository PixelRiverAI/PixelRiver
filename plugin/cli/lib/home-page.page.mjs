// The Home page's browser app (homeApp), moved unchanged out of home-page.mts, which sends its text into the page as
// source text (`(${homeApp.toString()})(...)`). It stays JavaScript so the text that ships is the text written here;
// home-page.page.d.mts declares its type, and tsconfig.page.json checks it as the browser code it is.

/**
 * The page's app, sent as source text and run with the review kit, the reviews (./review-page.mts `reviews`) and the
 * parts they build with. It draws the data block the server wrote, asks `api/home` for news (every 2 s while the tab
 * shows, once a minute while it is hidden) and redraws only the parts whose data changed. Every text goes in with
 * textContent. `#/review/<id>` shows a review in place of the page; `#/` is the page.
 */
export const homeApp = function homeApp(K, reviews, reviewParts) {
  'use strict';
  const { h, fill, ic } = K;
  // this script's CSP nonce: a review's 3D viewer loads its module script with it (the page allows no other script)
  const NONCE = (document.currentScript && document.currentScript.nonce) || '';
  const boot = K.readData() || {};
  const app = document.getElementById('app');
  const reviewBox = document.getElementById('review');
  const token = /** @type {Partial<HTMLInputElement>} */ (document.querySelector('#send input[name="token"]') || {}).value || '';
  const ICONS = { mark: 'image', pick: 'scale', styles: 'grid', play: 'play', key: 'key', approve: 'shield', decide: 'target', answer: 'message' };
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
      keep: h('p', { class: 'home-keep', hidden: true, text: KEEP_OPEN }),
      toasts: h('div', { class: 'toasts' }),
      say: h('div', { class: 'sr', role: 'status', 'aria-live': 'polite' }),
    };
    const mark = /** @type {HTMLTemplateElement} */ (document.getElementById('pr-mark'));
    fill(app,
      h('header', { class: 'home-bar' }, h('div', { class: 'home-bar-in' }, h('div', { class: 'home-id' }, mark ? mark.content.cloneNode(true) : null, el.title), el.pills, el.agent)),
      h('div', { class: 'home-col' }, el.notices, el.said, el.turn, el.game, el.sofar, el.keep),
      h('footer', { class: 'home-foot' }, h('b', { text: 'PixelRiver' }), h('span', { text: 'Local page on this computer' })),
      el.toasts, el.say);
    const toast = K.toaster(el.toasts);
    const say = K.announcer(el.say);
    let route = null;
    /** What a review says while Home is off (the words of the notice at the top of the page), else ''. */
    const offText = () => (S.off === 'stopped' ? 'Home stopped at ' + timeOfDay(S.offAt) + '. Ask your agent for Home to bring it back.' : S.off === 'newer' ? "Home has a newer link. Use the latest link in your agent's chat, then close this tab." : '');
    const review = reviews(K, reviewParts, {
      root: reviewBox,
      token,
      nonce: NONCE,
      title: () => (S.home ? S.home.title : S.title),
      // the review's copy of the mark has ids of its own: the page's copy is not drawn while a review shows, and a
      // gradient, clip or shape inside an element that is not drawn paints nothing
      mark() {
        if (!mark) return null;
        const copy = /** @type {DocumentFragment} */ (mark.content.cloneNode(true));
        for (const node of copy.querySelectorAll('[id]')) node.id += '-rv';
        for (const node of copy.querySelectorAll('[fill^="url(#"],[stroke^="url(#"],[clip-path^="url(#"],use[href^="#"]')) {
          for (const name of ['fill', 'stroke', 'clip-path']) {
            const v = node.getAttribute(name);
            if (v && v.startsWith('url(#')) node.setAttribute(name, v.replace(')', '-rv)'));
          }
          const ref = node.getAttribute('href');
          if (ref && ref.startsWith('#')) node.setAttribute('href', ref + '-rv');
        }
        return copy;
      },
      off: offText,
      // back to the page; a review that was sent says so here, once, and its row is gone with the next answer
      home(sent) {
        route.go('/');
        if (sent) {
          toast.show(sent);
          say(sent.text);
          poll();
        }
      },
    });
    /** Show the page, or a review in its place. */
    function showPlace(inReview) {
      app.hidden = inReview;
      document.body.classList.toggle('app-on', inReview);
      if (!inReview) review.close();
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
      return 'asked ' + Math.floor(min / 60) + ' h' + (min % 60 ? ' ' + (min % 60) + ' min' : '') + ' ago';
    }
    const notice = (kind, text) => h('div', { class: 'notice has-ic ' + kind, role: kind === 'err' ? 'alert' : 'status' }, ic(kind === 'err' ? 'alert-circle' : 'alert', 16), h('p', { text }));
    const marksItem = (state, icon, kids) => h('li', { class: 'is-' + state }, ic(icon, 14), h('span', null, kids));

    // -------------------------------------------------------------------------------------------- Play
    /** Is a press that starts Play still on its way? */
    const opening = () => S.sending || (S.launch && S.launch.state === 'opening');
    async function openPlay() {
      if (opening() || S.off) return;
      S.sending = true;
      draw();
      let out = null;
      try {
        const res = await fetch(window.location.pathname, { method: 'POST', body: new URLSearchParams({ token, action: 'open-play' }), credentials: 'same-origin', headers: { accept: 'application/json' } });
        out = (res.headers.get('content-type') || '').includes('application/json') ? await res.json() : { ok: false, error: res.status === 410 ? 'Home has stopped. Ask your agent for Home to bring it back.' : 'Home could not start Play. Tell your agent: let me play.' };
      } catch {
        out = { ok: false, error: 'Home could not be reached. Tell your agent: let me play.' };
      }
      S.sending = false;
      if (out && out.ok) {
        S.launch = { state: 'opening' };
        say('Opening Play.');
      } else {
        toast.show({ text: 'Play did not open', sub: (out && out.error) || 'Tell your agent: let me play.', icon: 'alert', timeout: 8000 });
      }
      draw();
      poll();
    }
    /** The button that starts Play: `label`, filled when it is the page's one filled button; "Opening" while a press is on its way. */
    function playButton(label, { filled, fk }) {
      const busy = opening();
      return h('button', { class: 'btn btn-lg' + (filled ? ' btn-primary' : '') + (busy ? ' is-busy' : ''), type: 'button', disabled: busy || Boolean(S.off), 'data-fk': fk, on: { click: openPlay } }, busy ? null : ic('play', 14), busy ? 'Opening' : label);
    }

    // -------------------------------------------------------------------------------------------- parts
    function drawHead(D) {
      const n = D ? D.turns.length : 0;
      const title = D ? D.title : S.title;
      document.title = (n ? '(' + n + ') ' : '') + title;
      part('title', title, () => { el.title.textContent = title; });
      part('pills', D && [D.stage.label, D.clock, D.style && D.style.name], () => fill(el.pills, D ? [h('span', { class: 'pill pill-lg', text: D.stage.label }), D.clock ? h('span', { class: 'pill pill-lg', title: 'Hours and minutes used of the time set for this build', text: D.clock }) : null, D.style ? h('span', { class: 'pill pill-lg', title: 'The art style this game is made in', text: 'Style: ' + D.style.name }) : null] : []));
      part('agent', [D && D.agent, S.off], () => {
        const a = D && D.agent;
        el.agent.hidden = !a;
        if (!a) return;
        // once Home is off the line is what the agent did last, not what it does now: no live dot
        el.agent.className = 'agent home-agent' + (a.state === 'quiet' || S.off ? ' is-quiet' : '');
        const at = a.command ? a.text.indexOf(a.command) : -1;
        // a command the agent runs reads as code
        fill(el.agent, at < 0 ? a.text : [a.text.slice(0, at), h('code', { class: 'code', text: a.command }), a.text.slice(at + a.command.length)]);
      });
    }

    function drawNotices(D) {
      const list = [];
      if (S.off === 'stopped') list.push(['warn', 'Home stopped at ' + timeOfDay(S.offAt) + '. This page shows what it knew then. Ask your agent for Home to bring it back.']);
      if (S.off === 'newer') list.push(['warn', "Home has a newer link. Use the latest link in your agent's chat, then close this tab."]);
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
      const place = typeof row.to === 'string' && row.to.indexOf('/review/') === 0 && row.state === 'waiting' ? row.to : null;
      // a question about how close a scene is has no window here: the agent asked it in chat
      if (row.kind === 'decide' && row.state === 'waiting') lines.push(IN_CHAT);
      const button = place ? row.button || 'Open it' : canPlay && row.state === 'waiting' ? row.button || 'Play it' : canPlay && row.state === 'building' ? 'Building' : null;
      return { id: row.id, kind: row.kind, title: row.title, lines, button, place, disabled: row.state === 'building', quiet: row.state === 'closed' || row.state === 'failed' };
    }
    /** The button of a row whose review opens in this page. */
    const placeButton = (r, filled) => h('button', { class: 'btn btn-lg' + (filled ? ' btn-primary' : ''), type: 'button', disabled: Boolean(S.off), 'data-fk': 'row-' + r.id, on: { click: () => route.go(r.place) } }, r.button);

    function drawTurn(D) {
      const rows = D.turns.map((r) => rowView(r, D));
      const first = rows.findIndex((r) => r.button && !r.disabled);
      part('turn', [rows, first, D.nothing, opening(), S.off], () => K.keepFocus(el.turn, () => {
        el.turn.classList.toggle('is-wait', rows.length > 0);
        const head = h('h2', { class: 'home-h', id: 'home-turn' }, 'Your turn', rows.length ? h('span', { class: 'home-count', 'aria-label': rows.length + ' waiting', text: String(rows.length) }) : null);
        if (!rows.length) return fill(el.turn, head, h('p', { class: 'home-none', text: D.nothing }));
        return fill(el.turn, head, h('ul', { class: 'rows turns' }, rows.map((r, i) => h('li', { class: 'row' + (r.quiet ? ' is-quiet' : '') },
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
      // the frame is made again only for another picture, so the handle stays where the owner left it
      part('frame', [g.target && g.target.at, g.capture && [g.capture.at, g.capture.label]], () => {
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
      part('under', [g.target && 1, g.capture && 1, g.look && g.look.text, g.play, waitsOnMark, rowHasButton, opening(), S.off], () => K.keepFocus(el.under, () => {
        const kids = [];
        if (g.target && g.capture) kids.push(h('p', { class: 'home-score' }, g.look ? g.look.text + ' ' : null, h('span', { class: 'muted', text: 'Drag to compare.' })));
        if (!g.target) kids.push(h('p', { class: 'home-words', text: waitsOnMark ? 'No look picked yet. It is the picture you choose above.' : 'No look picked yet.' }));
        if (g.play.can) {
          const failed = g.play.state === 'failed';
          // starting Play builds the game again, so a failed build leaves nothing to press until one succeeds
          const note = failed ? 'The newest build failed. Your agent is on it. Play comes back when it builds.' : g.play.text;
          kids.push(h('div', { class: 'home-play' },
            g.play.state === 'building' ? h('button', { class: 'btn btn-lg', type: 'button', disabled: true, text: 'Building' })
              : failed ? h('button', { class: 'btn btn-lg', type: 'button', disabled: true }, ic('play', 14), g.play.label)
                : playButton(g.play.label, { filled: !rowHasButton, fk: 'play' }),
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
          // the dot ends the first part, so a long title that wraps starts its own line clean
          h('h3', { class: 'home-ms' }, h('span', { text: p.n === null ? 'Finishing' : 'Milestone ' + p.n + ' of ' + p.of + ' ·' }), p.n === null ? null : h('span', { class: 'home-ms-title', text: p.title }), h('span', { class: 'home-ms-count', text: p.done + ' of ' + p.total })),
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
      // an open review follows the page's state (Home stopped, a newer link)
      review.refresh();
      if (!D) return;
      drawGame(D, drawTurn(D));
      drawTrail(D);
    }

    // -------------------------------------------------------------------------------------------- news
    let timer = 0;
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
    }
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) poll();
    });
    // "asked 14 min ago" moves on between two answers too
    setInterval(draw, 20000);

    // the page's places: Home itself, and a review in its place (an address that names none falls back to Home)
    route = K.router({
      '/': () => {
        showPlace(false);
        draw();
      },
      '/review/:id': (p) => {
        if (S.off || !review.open(p.id)) return false;
        showPlace(true);
        return true;
      },
    });
    route.start();
    // for checks and tests: the open review's controls (null on the page itself)
    window.__pixelriverHome = Object.freeze({ review: () => review.hooks(), go: (to) => route.go(to), poll: () => poll() });
    again();
  });
};
