// The game, its assets and design pages are local to one project. Never forward a page token,
// game path or note across origins. A return to a running game leaves the original tab intact.
export const studio = function studio(K, parts, host) {
  'use strict';
  const { h, ic, fill, store } = K;
  const button = (label, icon, run, primary = false) => h('button', { type: 'button', class: 'btn' + (primary ? ' btn-primary' : ''), on: { click: run } }, ic(icon, 16), label);
  const link = (label, path, icon) => h('a', { class: 'btn', href: '#' + path }, ic(icon, 16), label);
  const dialog = h('dialog', { class: 'pr-options', 'aria-labelledby': 'pr-heading' });
  const message = h('div', { class: 'pr-status', role: 'status', hidden: true });
  document.body.append(dialog, message);
  let hide = 0;
  function status(text) {
    clearTimeout(hide);
    message.hidden = false;
    message.textContent = text;
    hide = window.setTimeout(() => { message.hidden = true; }, 5200);
  }
  function sheet(name, ...kids) {
    fill(dialog, h('div', { class: 'pr-heading' }, h('h2', { id: 'pr-heading', text: name }),
      K.iconBtn('x', 'Close', () => dialog.close())), ...kids);
    if (!dialog.open) dialog.showModal();
  }
  const first = location.hash.slice(1);
  const fromEditor = new URLSearchParams(first.split('?')[1] || '').get('from') === 'editor';
  const originObject = first.split('?')[0].split('/')[3];
  const returning = (object) => fromEditor && originObject === object.id;
  let place = '', waiting = 0, activePath = '', load = 0;
  let catalog = null, library = null, lastTiles = '';
  function launch(id) {
    if (host.off()) return status(host.off());
    if (fromEditor && (!id || id === originObject)) {
      // Browser policy can disallow closing a tab the user opened by hand.
      window.close();
      status('Switch to your Editor tab to continue playing.');
      return;
    }
    host.play(id);
  }
  async function read(endpoint) {
    try {
      const res = await fetch('api/' + endpoint, { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' } });
      if (res.ok) return await res.json();
    } catch {
      // The page reports a stopped server independently. Keep the other destinations usable.
    }
    return null;
  }
  async function pin(mode, { object, view, digest }) {
    if (host.off()) return { ok: false, error: host.off() };
    try {
      const body = new URLSearchParams({ token: host.token, action: 'workshop-art-reference', mode, object, view, digest });
      const res = await fetch(location.pathname, { method: 'POST', credentials: 'same-origin', headers: { accept: 'application/json' }, body });
      return await res.json();
    } catch {
      return { ok: false, error: 'Could not save this reference. Reopen the view to check it.' };
    }
  }
  async function ask(brief, scope, art, saved) {
    if (host.off()) return host.off();
    try {
      const body = new URLSearchParams({ token: host.token, action: 'workshop-request', kind: 'brief', 'input.brief': brief });
      if (scope) body.set('objectScope', JSON.stringify(scope));
      if (art?.length) body.set('artRefs', JSON.stringify(art));
      const res = await fetch(location.pathname, { method: 'POST', credentials: 'same-origin', headers: { accept: 'application/json' }, body });
      const data = await res.json();
      if (res.ok && data?.ok === true && Number.isSafeInteger(data.request?.n) && data.request.n > 0) {
        const n = data.request.n;
        if (saved) { saved(n); return null; }
        status('Request ' + n + ' queued. Check Workshop for a reply.');
        message.append(h('a', { href: '#/workshop/request/' + n, text: 'View request', on: { click: () => { message.hidden = true; } } }));
        return null;
      }
      if (scope && data?.field === 'objectScope') return { review: true, error: data.error };
      if (data?.ok === false && typeof data.error === 'string' && data.error) return data.error;
    } catch {
      // A lost response does not mean the request was never written.
    }
    return { uncertain: true, error: 'Delivery unconfirmed. Check “With agent” in Workshop.' };
  }
  const objects = parts.objects(K, { ...host.media, root: host.root, ask, pin, latest: () => read('objects'), impact: parts.impact, editor: (object) => launch(object.id), returning, waiting: () => library?.owner.length || 0 });
  const pathOf = (item) => '/workshop/' + (item.byHand ? 'thing/' : 'bench/') + encodeURIComponent(item.id);
  const objectPath = (item) => '/workshop/objects/' + encodeURIComponent(item.id);
  const picture = (item) => item.pictures.waiting || item.pictures.latest || item.pictures.shipped;
  function recent() {
    if (place !== 'app') return;
    const game = catalog?.objects || [];
    const known = new Set(game.flatMap((o) => o.views.map((v) => v.fileId)));
    const items = (library?.things || []).filter((t) => !known.has(t.id)).sort((a, b) => (b.at || '').localeCompare(a.at || '')).slice(0, 6);
    const data = JSON.stringify([items, game, catalog?.issues]);
    if (lastTiles === data) return;
    lastTiles = data;
    const tile = (name, kind, href, src, icon, face = null) => h('a', { class: 'st-tile', href: '#' + href, title: name },
      face || h('span', { class: 'st-cover' }, src ? h('img', { alt: '', src, loading: 'lazy', on: { error: (e) => fill(e.target.parentElement, ic(icon, 24)) } }) : ic(icon, 24)),
      h('strong', { text: name }), h('small', { text: kind }));
    const lane = (label, path, cards) => cards.length ? h('section', { class: 'st-lane' },
      h('div', { class: 'st-lanehead' }, h('h2', { text: label }), h('a', { href: '#' + path }, 'View all', ic('right', 14))),
      h('div', { class: 'st-rail' }, cards)) : null;
    fill(host.recent, lane('Game objects', '/workshop/objects', game.slice(0, 6).map((item) =>
      tile(item.name, item.type, objectPath(item), null, 'cube', objects.cover(item, false)))),
    lane('Recently created', '/workshop', items.map((item) =>
      tile(item.name, item.waiting ? 'Waiting for you' : item.group || item.kindWord || 'Asset', pathOf(item), picture(item), item.pictures.mesh ? 'cube' : 'image'))),
      catalog?.issues.length ? link('Check object definitions', '/workshop/objects', 'alert') : null);
  }
  const openWorkshop = () => host.go('/workshop');
  function go(mode) {
    if (mode === 'editor') launch();
    else if (mode === 'studio') host.go('/');
    else if (host.off()) status(host.off());
    else openWorkshop();
  }
  function activity() {
    host.go('/');
    requestAnimationFrame(() => {
      const head = host.turn.querySelector('h2');
      if (head) {
        head.tabIndex = -1;
        head.focus({ preventScroll: true });
        host.turn.scrollIntoView({ block: 'start' });
      }
    });
  }
  function settings() {
    const setting = (label, key, change) => {
      const box = h('input', { type: 'checkbox', checked: store.get(key) === true });
      box.addEventListener('change', () => { store.set(key, box.checked); change(box.checked); });
      return h('label', { class: 'st-setting' }, label, box);
    };
    sheet('Workspace settings',
      button('Connections and interview', 'key', () => { dialog.close(); host.go('/settings'); }),
      setting('Compact previews', 'pixelriver:compact', (on) => host.recent.classList.toggle('st-small', on)),
      setting('Reduce motion', 'pixelriver:still', (on) => document.body.classList.toggle('pr-still', on)),
      h('p', { text: 'Search this game with Ctrl K or ⌘ K. Use the star beside a result to keep it in Favorites.' }),
      button('Search this game', 'search', () => { dialog.close(); bar.search(); }));
  }
  // Other projects have their own local ports. Only remember plain loopback shortcuts the
  // owner explicitly added. No server discovery, session paths or links carrying tokens.
  function projects() {
    const key = 'pixelriver:project-shortcuts';
    const saved = store.get(key);
    const valid = (value) => typeof value === 'string' && /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/?$/.test(value) && Number(value.split(':')[2].replace('/', '')) < 65536;
    const links = Array.isArray(saved) ? saved.filter((v) => v && typeof v.name === 'string' && valid(v.url)).slice(0, 20) : [];
    const name = h('input', { placeholder: 'Game name', 'aria-label': 'Game name', maxlength: 60, required: true });
    const url = h('input', { placeholder: 'http://127.0.0.1:…/', 'aria-label': 'Local Studio address', type: 'url', required: true, autocomplete: 'off' });
    const error = h('p', { role: 'alert' });
    const save = (list) => { store.set(key, list); projects(); };
    const form = h('form', { class: 'st-add', on: { submit: (ev) => {
      ev.preventDefault();
      if (!name.value.trim() || !valid(url.value.trim())) {
        error.textContent = 'Use a name and a plain local address with only the port. Leave out private session links.';
        return;
      }
      const dest = new URL(url.value.trim()).origin + '/';
      if (dest === location.origin + '/') { error.textContent = 'This project is already open.'; return; }
      save([{ name: name.value.trim(), url: dest }, ...links.filter((v) => v.url !== dest)]);
    } } }, name, url, error, h('button', { class: 'btn', type: 'submit' }, ic('plus', 16), 'Save shortcut'));
    sheet('Projects',
      button('New game', 'plus', () => { dialog.close(); host.planGame(); }),
      button(host.title(), 'home', () => { dialog.close(); go('studio'); }),
      ...links.map((v) => h('div', { class: 'st-setting' }, h('a', { href: v.url, target: '_blank', rel: 'noopener noreferrer', title: v.url }, v.name, ic('external', 15)),
        K.iconBtn('x', 'Remove ' + v.name, () => save(links.filter((item) => item.url !== v.url))))),
      h('p', { text: 'Save a shortcut to another running Studio on this computer.' }), form);
  }
  async function entries() {
    const [ws, wiki, data] = await Promise.all([read('workshop'), read('wiki'), read('objects')]);
    const items = [];
    const add = (id, label, group, icon, run, detail = '', keywords = '') => items.push({ id, label, group, icon, run, detail, keywords });
    const path = (to) => () => host.go(to);
    add('studio', 'Studio', 'Go to', 'home', () => go('studio'));
    add('editor', fromEditor ? 'Return to Editor' : 'Open Editor', 'Go to', 'gamepad', () => launch());
    add('workshop', 'Workshop', 'Go to', 'grid', openWorkshop);
    add('settings', 'Project settings', 'Actions', 'key', () => host.go('/settings'), 'Interview mode and connections', 'keys services preferences');
    add('workspace-settings', 'Workspace settings', 'Actions', 'more', settings, 'Compact previews and reduced motion', 'appearance');
    add('new-game', 'New game', 'Actions', 'plus', host.planGame, 'Plan a game with your agent', 'project brief quality length');
    add('objects', 'Game objects', 'Go to', 'cube', path('/workshop/objects'));
    add('wiki', 'Design wiki', 'Go to', 'book', path('/wiki/'));
    add('agent', 'Agent Chat', 'Actions', 'sparkle', path('/workshop/bench/new'), 'Create an asset');
    add('activity', 'Your turn', 'Actions', 'queue', activity);
    for (const obj of data?.objects || []) {
      add('object:' + obj.id, obj.name, 'Game objects', 'cube', path(objectPath(obj)), obj.type, obj.id);
    }
    for (const obj of data?.objects || []) {
      for (const view of obj.views) add('view:' + obj.id + ':' + view.id, obj.name + ' · ' + view.name, 'Views',
        ({ image: 'image', model: 'cube', sprite: 'frames', tiles: 'tiles' })[view.kind], path(objectPath(obj) + '/' + view.id), view.kind, [obj.id, obj.type, view.id].join(' '));
    }
    for (const item of ws?.library?.things || []) add('asset:' + item.id, item.name, 'Assets',
      item.pictures.mesh ? 'cube' : 'image', path(pathOf(item)), item.group || item.kindWord);
    for (const page of wiki?.wiki?.pages || []) add('page:' + page.path, page.title, 'Wiki', 'book',
      path('/wiki/' + page.path.split('/').map(encodeURIComponent).join('/')), page.path);
    return items;
  }
  const bar = parts.bar(K, { title: host.title, mark: host.mark, mode: 'studio', drafts: objects.draftsButton, go, projects, settings, activity, entries });
  document.body.prepend(bar.root);
  host.recent.classList.toggle('st-small', store.get('pixelriver:compact') === true);
  document.body.classList.toggle('pr-still', store.get('pixelriver:still') === true);
  const brief = h('input', { type: 'text', maxlength: 600, placeholder: 'What game asset should your agent make?', 'aria-label': 'Asset request for your agent' });
  const send = h('button', { class: 'btn', type: 'submit', disabled: true }, ic('send', 16), 'Send');
  const excluded = new Set();
  let guide = null;
  function suggest() {
    guide?.el.remove();
    guide = objects.artGuide(catalog, undefined, undefined, excluded);
    host.studio.append(guide.el);
    guide.el.hidden = !brief.value.trim();
    guide.update(brief.value);
  }
  const ready = () => {
    send.disabled = brief.readOnly || !brief.value.trim() || Boolean(host.off());
    send.classList.toggle('btn-primary', !send.disabled);
  };
  brief.addEventListener('input', () => {
    ready();
    if (guide) {
      guide.el.hidden = !brief.value.trim();
      guide.update(brief.value);
    }
  });
  const form = h('form', { class: 'st-brief', on: { submit: async (ev) => {
    ev.preventDefault();
    if (!brief.value.trim() || send.disabled) return brief.focus();
    if (document.activeElement === send) brief.focus({ preventScroll: true });
    send.disabled = true;
    brief.readOnly = true;
    const error = await ask(brief.value.trim(), undefined, guide?.selected());
    if (error) status(typeof error === 'string' ? error : error.error);
    else {
      brief.value = '';
      excluded.clear();
      suggest();
    }
    brief.readOnly = false;
    ready();
  } } }, ic('sparkle', 19), brief, h('a', { href: '#/workshop/bench/new', title: 'New asset with references · opens a separate brief', 'aria-label': 'New asset with references · opens a separate brief' }, ic('link', 17)), send);
  host.studio.append(form);
  const update = (n) => {
    waiting = n;
    bar.update(place === 'objects' || place === 'workshop' ? 'workshop' : 'studio', n);
    const stopped = Boolean(host.off());
    brief.disabled = stopped;
    ready();
    if (stopped) {
      dialog.close();
      const palette = document.querySelector('dialog.pr-palette[open]');
      if (palette instanceof HTMLDialogElement) palette.close();
    }
    for (const button of document.querySelectorAll('.pr-bar button,.pr-palette button,.pr-options button')) {
      if (button instanceof HTMLButtonElement && button !== objects.draftsButton) button.disabled = stopped;
    }
  };
  async function refresh(path) {
    const ticket = ++load;
    const got = await read('objects');
    if (ticket !== load) return;
    if (got) catalog = got;
    if (place === 'app') {
      recent();
      suggest();
    }
    else if (place === 'objects' && path === activePath) {
      if (got) objects.open(got, path);
      else fill(host.root, h('p', { class: 'pr-blank', text: 'Could not load objects.' }), button('Try again', 'refresh', () => refresh(path)));
    }
  }
  function show(next, path = '') {
    if (place !== next) {
      objects.stopCovers();
      lastTiles = '';
    }
    if (place === 'objects' && next !== 'objects') objects.close();
    place = next;
    activePath = path;
    // Reviews and wiki already own the full window, their own shortcuts and close actions.
    bar.root.hidden = place === 'review' || place === 'wiki';
    document.body.classList.toggle('pr-shown', !bar.root.hidden);
    host.root.hidden = place !== 'objects';
    update(waiting);
    load++;
    if (place === 'objects') {
      window.scrollTo(0, 0);
      document.title = 'Game objects · ' + host.title();
      refresh(path);
    } else if (place === 'app') {
      recent();
      refresh('');
    }
  }
  return { cover: objects.cover, artGuide: async (excluded, remember) => objects.artGuide(await read('objects'), undefined, undefined, excluded, remember),
    show, update, status, reconnect: objects.reconnect, library: (data) => { library = data.library; recent(); } };
};
