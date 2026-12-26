// The Workshop's game objects. Home mounts this function once and calls open for each route. All game-authored
// names, values and step descriptions stay text. Changes are proposed in a brief, never written into the game here.
export const objectWorkshop = function objectWorkshop(K, host) {
  'use strict';
  const { h, fill, ic, iconBtn, plural } = K;
  const { root, clip } = host;
  const base = '#/workshop/objects';
  /** Move to one of these addresses in place: Home keeps one history entry, so a tab it replaced can close itself. */
  const goTo = (to) => location.replace(to);
  const links = (id, view) => base + '/' + encodeURIComponent(id) + (view ? '/' + encodeURIComponent(view) : '');
  const viewIcon = (v) => ({ image: 'image', sprite: 'frames', model: 'cube', tiles: 'tiles' })[v.kind];
  const tools = host.artViewer();
  const colours = host.colourKit();
  // Keep the same selection, proposed values and unsent text across views and round trips to Studio or Editor.
  const drafts = new Map();
  const pending = (d) => Boolean(d && (d.busy || d.conflict || d.note.trim() || d.values.size || d.stage != null));
  const workspaceKey = (id, scope, whole) => JSON.stringify([id, scope.scope, scope.target, whole]);
  const reviewingSet = (scope, params) => scope.scope === 'all' && params.get('review') === 'set';
  let active = null;
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'F2' || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey ||
        !active?.compose || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    if (!event.repeat) active.compose();
  });
  let query = '';
  let galleryY = 0;
  const request = { text: '', views: new Set(), link: '', fields: '', busy: false, excluded: new Set() };
  // In-memory drafts belong to this tab. Keep the browser's leave warning off until there is work to lose.
  const unsent = new Set();
  const count = h('span', { class: 'ow-total' });
  const draftsButton = h('button', { type: 'button', class: 'ow-drafts', hidden: true, disabled: true, 'aria-haspopup': 'dialog',
    on: { click: showDrafts } }, ic('note', 16), h('span', { text: 'Drafts' }), count);
  const leaving = (event) => {
    event.preventDefault();
    event.returnValue = true;
  };
  let restart = '', panel = null, refreshNew = null;
  const restarted = 'Studio restarted. Open Drafts to copy your work.';
  function guard(item, remove = false) {
    const dirty = item === request ? request.text.trim() || request.fields.trim() :
      item.conflict || item.values.size || (item.note.trim() && !item.imported);
    const before = unsent.size;
    if (!remove && (dirty || item.busy)) unsent.add(item);
    else {
      unsent.delete(item);
      item.uncertain = false;
    }
    panel?.refresh(item);
    if (unsent.size === before) return;
    if (!before) window.addEventListener('beforeunload', leaving);
    if (!unsent.size) window.removeEventListener('beforeunload', leaving);
    draftsButton.hidden = !unsent.size && !restart;
    draftsButton.disabled = draftsButton.hidden;
    count.textContent = unsent.size ? String(unsent.size) : '';
    draftsButton.setAttribute('aria-label', 'Drafts, ' + unsent.size + ' in this tab');
    draftsButton.title = unsent.size ? 'Object drafts in this tab' : 'Studio restarted';
  }
  const unconfirmed = 'Delivery unconfirmed. Check “With agent” in Workshop.';
  function confirmRepeat(item, send) {
    const sheet = h('dialog', { class: 'sheet sheet-sm', 'aria-labelledby': 'ow-repeat-title' });
    const close = () => sheet.close();
    const keep = h('button', { type: 'button', class: 'btn', on: { click: close } }, 'Keep draft');
    sheet.append(K.sheetHead({ id: 'ow-repeat-title', title: 'Send another request?', close }),
      h('div', { class: 'sheet-body' }, h('p', { text: 'The first request may have arrived. Check “With agent” in Workshop to avoid a duplicate.' })),
      h('div', { class: 'sheet-foot' }, keep,
        h('button', { type: 'button', class: 'btn', on: { click: () => {
          close();
          if (!send.isConnected || send.disabled) return;
          item.uncertain = false;
          send.click();
        } } }, 'Send again')));
    document.body.append(sheet);
    sheet.addEventListener('close', () => sheet.remove());
    sheet.showModal();
    keep.focus();
  }
  // If Studio comes back at a new address, leave this document available for copying.
  function reconnect(path) {
    // An old tab may outlive several restarts. Refresh the link without reopening a dismissed dialog.
    if (restart) {
      restart = path;
      if (panel) panel.link.href = path + location.hash;
      return true;
    }
    if (!unsent.size) return false;
    restart = path;
    active?.render?.();
    refreshNew?.();
    draftsButton.hidden = false;
    showDrafts();
    return true;
  }
  function copyDraft(item) {
    const earlier = item.conflict?.brief;
    const current = item.lastBrief || item.note;
    const text = earlier && current && earlier !== current
      ? 'Earlier draft\n' + earlier + '\n\nCurrent draft\n' + current : current || earlier;
    const scope = item.scope?.scope === 'consumer' ? 'Only where used by [' + item.scope.target + ']' :
      item.scope?.scope === 'all' ? 'All uses' : '';
    return [item.busy ? 'Sending. Check requests before sending again.' : item.uncertain ? unconfirmed : '', scope, text].filter(Boolean).join('\n');
  }
  function showDrafts() {
    const close = () => dialog.close();
    const dialog = h('dialog', { class: 'sheet sheet-sm ow-list', 'aria-labelledby': 'ow-drafts-title' });
    const dismiss = h('button', { type: 'button', class: 'btn', on: { click: close } }, 'Stay here');
    const text = h('textarea', { class: 'ow-original', readonly: true, rows: 6, 'aria-label': 'Object drafts' });
    const list = h('div', { class: 'ow-rows' });
    const rows = new Map();
    const search = !restart && unsent.size > 6 ? h('input', { class: 'ow-field', type: 'search',
      placeholder: 'Find a draft', 'aria-label': 'Find a draft', on: { input: filter } }) : null;
    function filter() {
      if (!search) return;
      const query = search.value.trim().toLowerCase();
      let found = false;
      for (const button of rows.values()) {
        button.hidden = !button.textContent.toLowerCase().includes(query);
        if (!button.hidden) found = true;
      }
      notice.textContent = found ? '' : 'No matching drafts.';
    }
    function row(item) {
      const creating = item === request;
      return h('button', { type: 'button', class: 'ow-resume', disabled: item.busy, on: { click: async () => {
        if (!unsent.has(item) || item.busy) return;
        if (creating) {
          const catalog = await host.latest();
          if (!dialog.open || !unsent.has(item)) return;
          if (!catalog) { notice.textContent = 'Could not load objects. Try again.'; return; }
          close();
          newObject(catalog);
        } else {
          close();
          if (active?.draft === item) active.focus();
          else {
            item.resume = true;
            goTo(item.href);
          }
        }
      } } }, h('span', null, h('strong', { text: creating ? 'New game object' : item.title }),
        h('small', { text: item.busy ? 'Sending…' : item.uncertain ? unconfirmed : creating ? request.text || request.fields : item.note || copyDraft(item) })),
        ic('right', 16));
    }
    const notice = h('p', { role: 'status' });
    function refresh(item, adding = false) {
      if (restart) {
        text.value = [...unsent].map(copyDraft).join('\n\n');
        notice.textContent = text.value ? 'Drafts stay in this tab. Copy them before you close it.' : 'No drafts left in this tab.';
        return;
      }
      const was = rows.get(item);
      if (unsent.has(item)) {
        const next = row(item);
        if (was) was.replaceWith(next);
        else list.append(next);
        rows.set(item, next);
      } else if (was) {
        was.remove();
        rows.delete(item);
      }
      if (!adding) filter();
      if (!unsent.size) notice.textContent = 'No drafts left in this tab.';
    }
    dialog.append(K.sheetHead({ id: 'ow-drafts-title', title: restart ? 'Studio restarted' : 'Drafts in this tab', close }),
      h('div', { class: 'sheet-body' }, search, notice, restart ? text : list));
    const link = h('a', { class: 'btn btn-primary', href: restart + location.hash,
      rel: 'noopener noreferrer', target: '_blank' }, 'Open Studio', ic('right', 15));
    if (restart) dialog.append(h('div', { class: 'sheet-foot' },
      h('button', { type: 'button', class: 'btn', on: { click: () => { text.focus(); text.select(); } } }, 'Select text'),
      h('span', { class: 'grow' }), dismiss, link));
    panel?.close();
    panel = { close, refresh, link };
    if (restart) refresh();
    else for (const item of unsent) refresh(item, true);
    document.body.append(dialog);
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (panel?.close !== close) return;
      panel = null;
      if (draftsButton.hidden && document.activeElement === document.body) active?.focus?.();
    });
    dialog.showModal();
    (restart ? dismiss : search || list.querySelector('button:enabled') || dialog.querySelector('button')).focus();
  }
  function close() {
    if (active) {
      if (active.gallery) galleryY = root.scrollTop;
      active.stop();
      active = null;
      fill(root);
    }
  }
  function crumbs(o) {
    const part = (href, label) => h('a', { href, title: label, text: label });
    return h('nav', { class: 'ow-crumbs', 'aria-label': 'Breadcrumb' },
      part('#/workshop', 'Workshop'), ic('right', 13),
      part(base, 'Game objects'), ic('right', 13),
      part(base + '?type=' + encodeURIComponent(o.type), o.type), ic('right', 13),
      h('span', { 'aria-current': 'page', text: o.name }));
  }
  /** The Workshop's own bar over the list of objects, with the same three places as over Assets and Runs. */
  function areaBar() {
    const n = host.waiting();
    return h('header', { class: 'ws-bar' }, h('div', { class: 'ws-bar-in' }, h('nav', { class: 'ws-nav', 'aria-label': 'Workshop' },
      h('a', { href: '#/workshop' }, 'Assets', n ? h('span', { class: 'ws-n', 'aria-label': n + ' waiting for you', text: String(n) }) : null),
      h('a', { href: base, class: 'is-on', 'aria-current': 'page' }, 'Objects'),
      h('a', { href: '#/workshop/runs' }, 'Runs'))));
  }
  function empty(title, details, action) {
    return h('div', { class: 'ow-empty' }, ic('tiles', 30), h('strong', { text: title }), details ? h('p', { text: details }) : null, action);
  }
  // One queue for all visible GLBs. Keep the cube if WebGL is unavailable. The
  // hash in the checked URL changes when the artist replaces a model in place.
  const visible = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting && e.target.isConnected) continue;
      visible.unobserve(e.target);
      const path = e.target.getAttribute('data-model');
      if (path && e.target.isConnected) host.models.wantThumb({ path, url: path.slice('object:'.length) });
    }
  }, { rootMargin: '160px' });
  function stopCovers() {
    visible.disconnect();
    host.models.stopThumbs();
  }
  function cover(o, badge) {
    const art = o.views.find((v) => v.src && v.kind !== 'model') || o.views.find((v) => v.src);
    const icon = h('span', null, ic(o.views.length ? viewIcon(o.views[0]) : 'tiles', 30));
    const box = h('span', { class: 'ow-cover', 'aria-hidden': 'true' }, icon);
    if (art?.kind === 'model') {
      const path = 'object:' + art.src;
      icon.dataset.model = path;
      host.models.fillThumb(icon, path);
      if (!icon.querySelector('img')) visible.observe(icon);
    } else if (art) {
      const img = h('img', { loading: 'lazy', alt: '' });
      img.addEventListener('error', () => img.remove());
      img.addEventListener('load', () => {
        icon.remove();
        if (art.kind !== 'sprite') {
          if (Math.max(img.naturalWidth, img.naturalHeight) <= 128 || art.kind === 'tiles') img.style.imageRendering = 'pixelated';
          return;
        }
        const w = img.naturalWidth / art.columns;
        const height = img.naturalHeight / art.rows;
        const k = Math.min(1, 440 / Math.max(w, height));
        const thumb = h('canvas', { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(height * k)) });
        const ctx = thumb.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, w, height, 0, 0, thumb.width, thumb.height);
        img.replaceWith(thumb);
      });
      img.src = art.src;
      box.append(img);
    }
    if (badge) box.append(h('span', { class: 'pill', text: o.type }));
    return box;
  }
  // The owner pins a specific file revision. Match by the item being changed, its declared
  // neighbors and the requested medium. Excluded and stale examples never travel with a brief.
  function artGuide(catalog, o, view, excluded = new Set(), remember, local = false) {
    const el = h('div', { class: 'ow-matches' });
    const pins = catalog?.look?.references || [];
    const choices = pins.filter((pin) => pin.state === 'current').flatMap((pin) => {
      const item = catalog.objects.find((other) => other.id === pin.object);
      const art = item?.views.find((v) => v.id === pin.view && v.digest === pin.digest);
      if (!art) return [];
      const close = o?.uses?.some((use) => use.object === item.id) || item.uses?.some((use) => use.object === o?.id);
      const words = new Set([item.name, item.type, art.name, item.id, art.id].join(' ').toLowerCase().split(/[^\p{L}\p{N}]+/u));
      const weight = item === o ? 100 : close ? 45 : item.type === o?.type ? 20 : 0;
      return [{ pin, item, art, weight, words }];
    });
    let chosen = [], last = '';
    // A local draft can span new versions of a view. Remember exclusions by view as well as by picture.
    const keyOf = (pin) => pin.object + '/' + pin.view;
    const omitted = (pin) => excluded.has(pin.digest) || (local && excluded.has(keyOf(pin)));
    const selected = () => chosen.filter(({ pin }) => !omitted(pin)).map(({ pin }) =>
      ({ object: pin.object, view: pin.view, digest: pin.digest }));
    function update(text = '') {
      const words = new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2));
      const kind = view?.kind || (/\b(3d|models?|mesh|glb)\b/i.test(text) ? 'model' :
        /\b(tiles?|tilesets?|atlas|tilemap)\b/i.test(text) ? 'tiles' : /\b(sprites?|walk|animation)\b/i.test(text) ? 'sprite' : '');
      const seen = new Set();
      const score = (c) => c.weight + (c.art.kind === kind ? 30 : 0) + [...words].filter((w) => c.words.has(w)).length * 12;
      chosen = choices.filter((c) => (!kind && (!text.trim() || score(c) > 0)) || kind === c.art.kind ||
        (kind !== 'model' && c.art.kind === 'image' && score(c) > 0))
        .sort((a, b) => score(b) - score(a)).filter((c) => {
          if (seen.has(c.pin.digest)) return false;
          seen.add(c.pin.digest);
          return true;
        }).slice(0, 3);
      const key = chosen.map((c) => c.pin.object + '/' + c.pin.view).join(' ');
      if (key === last) return;
      last = key;
      fill(el, chosen.length ? [h('span', null, 'Match'), chosen.map(({ pin, item, art }) => {
        const button = h('button', { type: 'button', class: 'ow-match', 'aria-pressed': String(!omitted(pin)),
          title: 'Include ' + item.name + ' · ' + art.name + ' as a style reference', on: { click: () => {
            if (omitted(pin)) {
              excluded.delete(pin.digest);
              if (local) excluded.delete(keyOf(pin));
            } else {
              excluded.add(pin.digest);
              if (local) excluded.add(keyOf(pin));
            }
            remember?.();
            button.setAttribute('aria-pressed', String(!omitted(pin)));
          } } }, ic('pin', 12), h('span', { text: item.name + ' · ' + art.name }));
        return button;
      })] : null);
    }
    update();
    return { el, update, selected };
  }

  // Compare a bounded sample of visible colors. Never fetch a game path or use smoothing
  // to invent intermediate colors in a pixel-art palette.
  async function sample(view) {
    const image = new Image();
    image.src = view.src;
    await image.decode();
    const w = image.naturalWidth, height = image.naturalHeight;
    const canvas = h('canvas', { width: Math.min(256, w), height: Math.min(256, height) });
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const counts = new Map();
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] < 32) continue;
      const rgb = (pixels[i] << 16) + (pixels[i + 1] << 8) + pixels[i + 2];
      counts.set(rgb, (counts.get(rgb) || 0) + 1);
    }
    const colors = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([rgb]) => '#' + rgb.toString(16).padStart(6, '0'));
    const size = w / (view.columns || 1) + ' × ' + height / (view.rows || 1) + ' px';
    return { colors, size, info: [size, view.frames ? view.frames + ' frames' : '', view.fps ? view.fps + ' fps' : ''].filter(Boolean).join(' · ') };
  }

  function styleCheck(catalog, view) {
    const refs = catalog.look.references.filter((p) => p.state === 'current' && p.digest !== view.digest)
      .flatMap((p) => {
        const item = catalog.objects.find((o) => o.id === p.object);
        const art = item?.views.find((v) => v.id === p.view && v.digest === p.digest && v.kind === view.kind);
        return art ? [{ item, art }] : [];
      });
    if (!refs.length || !view.src || view.kind === 'model') return null;
    const body = h('div', { class: 'ow-proof' });
    const select = h('select', { 'aria-label': 'Compare with pinned art' }, refs.map(({ item, art }, i) =>
      h('option', { value: String(i), text: item.name + ' · ' + art.name })));
    const block = h('details', { class: 'ow-style-check' }, h('summary', null, 'Compare with pinned art'), select, body);
    const line = (label, result) => h('div', null, h('strong', { text: label }), h('small', { text: result.info }),
      h('div', { class: 'ow-swatches' }, result.colors.map((color) => {
        const swatch = h('span', { title: color });
        swatch.style.backgroundColor = color;
        return swatch;
      })));
    let ticket = 0;
    async function check() {
      const here = ++ticket;
      if (!block.open) return;
      const { item, art } = refs[select.selectedIndex];
      fill(body, 'Checking…');
      try {
        const [a, b] = await Promise.all([sample(view), sample(art)]);
        if (ticket !== here) return;
        const common = a.colors.filter((c) => b.colors.includes(c)).length;
        const differences = [a.size !== b.size ? 'Size' : '', view.frames !== art.frames ? 'Frame count' : '', view.fps !== art.fps ? 'Timing' : ''].filter(Boolean);
        fill(body, line('Current', a), line('Reference', b),
          h('p', { text: a.colors.length && b.colors.length ? common + ' of ' + a.colors.length + ' top colors shared' : 'No visible color sample' }),
          differences.length ? h('p', { text: 'Check ' + differences.join(' · ').toLowerCase() }) : null,
          h('a', { href: links(item.id, art.id) }, 'Open reference ', ic('right', 12)));
      } catch {
        if (ticket === here) fill(body, 'Could not sample both images.');
      }
    }
    block.addEventListener('toggle', async () => {
      await check();
      if (block.open && block.isConnected) block.scrollIntoView({ block: 'nearest' });
    });
    select.addEventListener('change', check);
    return block;
  }

  function artPins(catalog, o, view, redraw) {
    const box = h('div', { class: 'ow-pins' });
    async function save(mode, pin) {
      box.inert = true;
      const result = await host.pin(mode, pin);
      box.inert = false;
      if (!result.ok) return fill(status, result.error);
      catalog.look = result.look;
      draw();
      redraw?.();
      if (catalog.look.references.some((r) => r.state === 'current' &&
        !catalog.objects.find((item) => item.id === r.object)?.views.some((v) => v.id === r.view && v.digest === r.digest))) {
        fill(status, 'The game changed. Reopen this page to load the latest references.');
      }
    }
    const status = h('span', { class: 'ow-status is-error', role: 'status' });
    function draw() {
      const look = catalog.look;
      if (!look) return;
      const pins = look.references;
      fill(status);
      if (look.error) return fill(box, h('p', { class: 'ow-status is-error', text: look.error }));
      if (view) {
        const saved = pins.find((p) => p.object === o.id && p.view === view.id);
        const current = saved?.state === 'current';
        const label = current ? 'Style reference' : saved ? 'Update style reference' : 'Use as style reference';
        fill(box, h('div', { class: 'ow-name', text: look.name || 'Art direction' }),
          h('button', { type: 'button', class: 'btn btn-sm', 'aria-pressed': String(current), disabled: !view.digest,
            title: current ? 'Unpin this view' : 'Suggest this view to your agent on matching briefs',
            on: { click: () => save(current ? 'remove' : 'pin', current ? saved : { object: o.id, view: view.id, digest: view.digest }) } },
          ic(current ? 'check' : 'pin', 14), label), saved && !current ? h('small', null, 'The pinned file changed.') : null,
          styleCheck(catalog, view), status);
      } else if (pins.length) {
        fill(box, h('details', { class: 'ow-board', open: pins.some((p) => p.state !== 'current') },
          h('summary', { text: 'Art direction · ' + (look.name ? look.name + ' · ' : '') + pins.length + ' pinned' }),
          h('div', { class: 'ow-strip' }, pins.map((pin) => {
            const item = catalog.objects.find((other) => other.id === pin.object);
            const art = item?.views.find((v) => v.id === pin.view);
            const name = (item?.name || pin.object) + ' · ' + (art?.name || pin.view);
            return h('div', null, art ? h('a', { href: links(pin.object, pin.view) }, cover({ ...item, views: [art] }, false), name) : name,
              pin.state !== 'current' ? h('small', { text: pin.state === 'changed' ? 'File changed' : 'Missing' }) : null,
              iconBtn('x', 'Unpin ' + name, () => save('remove', pin)));
          }))), status);
      } else fill(box);
    }
    draw();
    return box;
  }

  /** An agent can create a compound object even if this game has no runs or recipes yet. */
  function newObject(catalog) {
    if (request.busy) return;
    const items = catalog.objects;
    const guide = artGuide(catalog, undefined, undefined, request.excluded, undefined, true);
    const sheet = h('dialog', { class: 'sheet sheet-sm ow ow-new', 'aria-labelledby': 'ow-new-title' });
    const subject = h('textarea', { class: 'ow-field', autofocus: true, maxlength: 600, value: request.text,
      placeholder: 'A forest courier with a running animation and a glide ability' });
    const properties = h('input', { class: 'ow-field', maxlength: 180, value: request.fields, placeholder: 'Speed, stamina, glide distance…' });
    const unavailable = request.link && !items.some((o) => o.id === request.link) ? request.link : '';
    const reference = h('select', null, h('option', { value: '', text: 'None' }),
      unavailable ? h('option', { value: unavailable, disabled: true, selected: true, text: unavailable + ' · Unavailable' }) : null,
      items.map((o) => h('option', { value: o.id, text: o.name + ' · ' + o.type, selected: request.link === o.id })));
    const status = h('span', { class: 'ow-status grow', role: 'status' });
    const send = h('button', { class: 'btn btn-primary', type: 'button', on: { click: sendBrief } }, ic('send', 16), 'Agent Chat');
    const choices = [['image', 'Image'], ['frames', 'Sprite animation'], ['tiles', 'Tile atlas'], ['cube', '3D model']];
    const views = h('div', { class: 'ow-choices', role: 'group', 'aria-label': 'Requested views' }, choices.map(([icon, name]) => {
      const choice = h('button', { class: 'btn', type: 'button', 'aria-pressed': String(request.views.has(name)), on: { click: () => {
        if (request.views.has(name)) request.views.delete(name);
        else request.views.add(name);
        choice.setAttribute('aria-pressed', String(request.views.has(name)));
        ready();
      } } }, ic(icon, 16), name);
      return choice;
    }));
    function ready() {
      request.text = subject.value;
      request.fields = properties.value;
      request.link = reference.value;
      const brief = ['Create a game object and record its steps in pixelriver/objects.json. Connect it to Editor.',
        subject.value.trim(), request.views.size ? 'Include ' + [...request.views].join(', ') : '',
        request.fields.trim() ? 'Let me tune ' + request.fields.trim() : '', request.link ? 'Reference object [' + request.link + ']' : '']
        .filter(Boolean).join(' · ').replace(/[\r\n\t]+/g, ' ');
      request.lastBrief = brief;
      guard(request);
      send.title = brief;
      guide.update([request.text, ...request.views, request.link].join(' '));
      const missing = Boolean(unavailable && request.link === unavailable);
      send.disabled = Boolean(restart) || request.busy || missing || !subject.value.trim() || brief.length > 600;
      status.classList.toggle('is-error', missing || brief.length > 600 || Boolean(request.uncertain));
      status.textContent = restart ? restarted : request.busy ? 'Sending…' : missing ? 'Choose another reference or None.'
        : brief.length > 600 ? 'Shorten by ' + (brief.length - 600) + ' characters.' : request.uncertain ? unconfirmed : '';
      return brief;
    }
    async function sendBrief() {
      const brief = ready();
      if (send.disabled) return;
      if (request.uncertain) return confirmRepeat(request, send);
      request.busy = true;
      ready();
      for (const input of body.querySelectorAll('textarea, input, button, select')) input.disabled = true;
      try {
        const error = await host.ask(brief, undefined, guide.selected());
        if (error) {
          request.uncertain = typeof error !== 'string' && 'uncertain' in error;
          status.textContent = request.uncertain ? unconfirmed : typeof error === 'string' ? error : error.error;
          status.classList.add('is-error');
        } else {
          request.text = request.fields = request.link = '';
          request.views.clear();
          request.excluded.clear();
          sheet.close();
        }
      } catch {
        status.classList.add('is-error');
        request.uncertain = true;
        status.textContent = unconfirmed;
      } finally {
        request.busy = false;
        guard(request);
        for (const input of body.querySelectorAll('textarea, input, button, select')) input.disabled = false;
        send.disabled = Boolean(restart);
      }
    }
    const body = h('div', { class: 'sheet-body', on: { input: ready } }, h('label', null, 'What should your agent build?', subject),
      h('div', null, h('h2', null, 'Views', h('span', { title: 'Leave this open for your agent to choose.' }, ' · Optional')), views),
      h('label', null, 'Properties to tune', properties),
      items.length || unavailable ? h('label', null, 'Reference object', reference) : null, guide.el);
    sheet.append(K.sheetHead({ id: 'ow-new-title', title: 'New game object', close: () => sheet.close() }),
      body, h('div', { class: 'sheet-foot' }, status, send));
    refreshNew = ready;
    sheet.addEventListener('close', () => {
      if (refreshNew === ready) refreshNew = null;
      sheet.remove();
    });
    document.body.append(sheet);
    ready();
    sheet.showModal();
  }
  function gallery(catalog, type, missing) {
    const items = catalog.objects;
    const uses = new Map();
    for (const item of items) for (const link of item.uses || []) uses.set(link.object, 1 + (uses.get(link.object) || 0));
    const types = Array.from(new Set(items.map((o) => o.type))).sort();
    if (!types.includes(type)) type = '';
    const grid = h('div', { class: 'ow-gallery' });
    const count = h('span', { class: 'ow-count', role: 'status' });
    const search = h('input', { type: 'search', placeholder: 'Find an object', 'aria-label': 'Find an object', value: query });
    const choice = h('select', { 'aria-label': 'Object type' },
      h('option', { value: '', text: 'All types' }), types.map((t) => h('option', { value: t, text: t, selected: t === type })));
    // Reopening from the gallery must check the same references as reopening from Drafts.
    const warning = h('p', { class: 'notice warn', role: 'status', hidden: true });
    const create = h('button', { type: 'button', class: 'btn btn-primary', on: { click: async () => {
      if (request.busy || create.hasAttribute('aria-busy')) return;
      if (!unsent.has(request) && !request.link && !request.excluded.size) return newObject(catalog);
      warning.hidden = true;
      create.setAttribute('aria-busy', 'true');
      const latest = await host.latest();
      create.removeAttribute('aria-busy');
      if (!create.isConnected || document.querySelector('dialog[open]')) return;
      if (latest) newObject(latest);
      else {
        warning.hidden = false;
        warning.textContent = 'Could not load objects. Try New object again.';
      }
    } } }, ic('plus', 16), 'New object');
    const home = h('div', { class: 'app ow ow-home' },
      h('div', { class: 'ow-heading' },
        h('div', { class: 'ow-tools' }, h('h1', null, 'Game objects'), count),
        h('div', { class: 'ow-filters' }, items.length ? [h('label', { class: 'ow-search' }, ic('search', 16), search), choice] : null,
          create)),
      warning,
      artPins(catalog),
      missing ? h('p', { class: 'notice warn' }, 'That object is no longer available.') : null,
      catalog.issues.length ? h('details', { class: 'ow-issue notice warn' },
        h('summary', { text: 'Check the object catalog' }), catalog.issues.map((issue) => h('p', { text: issue }))) : null,
      grid);
    const draw = () => {
      const q = query.toLowerCase().trim();
      const found = items.filter((o) => (!type || o.type === type) && (!q ||
        [o.name, o.type, o.id, ...o.views.map((v) => v.name)].some((name) => name.toLowerCase().includes(q))));
      count.textContent = String(found.length);
      grid.classList.toggle('ow-gallery', found.length > 0);
      if (!items.length) return fill(grid, empty('No game objects yet', 'Choose New object to open Agent Chat for a character, level or tileset.',
        h('a', { class: 'btn', href: '#/workshop' }, 'Browse assets', ic('right', 14))));
      if (!found.length) return fill(grid, empty('No matching objects', '', h('button', { class: 'btn', type: 'button', on: { click: () => {
        search.value = query = '';
        if (type) goTo(base);
        else draw();
      } } }, 'Clear filters')));
      fill(grid, found.map((o) => h('a', { class: 'ow-card', href: links(o.id), 'data-object': o.id, 'aria-label': o.name + ', ' + o.type },
        cover(o, true), h('b', { text: o.name }), h('em', { text: [o.views.length + ' ' + plural(o.views.length, 'view'),
          uses.has(o.id) ? 'Used in ' + uses.get(o.id) + ' ' + plural(uses.get(o.id), 'object') :
            o.properties.length + ' ' + plural(o.properties.length, 'property', 'properties')].join(' · ') }))));
    };
    search.addEventListener('input', () => { query = search.value; draw(); });
    choice.addEventListener('change', () => { root.scrollTop = 0; goTo(base + (choice.value ? '?type=' + encodeURIComponent(choice.value) : '')); });
    draw();
    active = { gallery: true, stop: () => {} };
    fill(root, areaBar(), home);
    root.scrollTop = galleryY;
  }

  /** The controls stage proposed changes. A menu, a checkbox, a numeric input and a slider use the same draft. */
  function properties(o, draft, update) {
    const fields = h('div', { class: 'ow-block ow-properties' });
    const reset = h('button', { class: 'btn btn-ghost btn-sm', type: 'button', title: 'Discard proposed changes', on: { click: () => {
      draft.values.clear();
      fields.replaceWith(properties(o, draft, update));
      update();
    } } }, ic('undo', 14), 'Reset');
    fields.append(h('div', { class: 'ow-row' }, h('h2', null, 'Properties'), reset));
    for (const p of o.properties) {
      const value = draft.values.has(p.id) ? draft.values.get(p.id) : p.value;
      const id = 'ow-property-' + p.id;
      const number = typeof p.value === 'number';
      const check = typeof p.value === 'boolean';
      const limits = { min: p.min, max: p.max, step: p.step || 'any' };
      const input = check ? h('input', { id, type: 'checkbox', checked: value })
        : p.choices ? h('select', { id }, p.choices.map((v) => h('option', { value: v, text: v, selected: value === v })))
          : h('input', { id, class: 'ow-field', type: number ? 'number' : 'text', ...(number ? limits : { maxlength: 240 }), value, required: number });
      const slider = number && p.min != null && p.max != null && p.min < p.max
        ? h('input', { type: 'range', ...limits, step: p.step || (p.max - p.min) / 100, 'aria-label': p.name + ' slider', value }) : null;
      const row = h('div', { class: 'ow-property' + (draft.values.has(p.id) ? ' is-edit' : '') },
        h('div', { class: 'ow-row' }, h('label', { for: id, text: p.name }),
          h('span', { class: 'ow-tools' }, input, p.unit ? h('span', { class: 'muted', text: p.unit }) : null)), slider);
      const change = () => {
        const next = check ? input.checked : number && input.value !== '' ? Number(input.value) : input.value;
        if (next === p.value) draft.values.delete(p.id);
        else draft.values.set(p.id, next);
        row.classList.toggle('is-edit', draft.values.has(p.id));
        reset.disabled = !draft.values.size;
        update();
      };
      input.addEventListener('input', () => {
        if (slider && input.validity.valid) slider.value = input.value;
        change();
      });
      if (slider) slider.addEventListener('input', () => { input.value = slider.value; change(); });
      fields.append(row);
    }
    reset.disabled = !draft.values.size;
    return fields;
  }

  /** A stage can be selected as part of a brief even when no automated recipe exists for it. */
  function history(o, view, draft, update) {
    // Separate clips can have separate build steps. A selected step takes precedence.
    const match = view ? o.stages.findIndex((s) => s.name === view.name) : -1;
    const initial = draft.stage ?? Math.max(0, match);
    return h('div', { class: 'ow-panel' }, o.stages.map((step, i) => {
      const expand = (label, value) => h('details', { class: 'ow-more' },
        h('summary', null, label, ic('right', 14)), h('div', { text: value }));
      const group = (title, values) => {
        const plain = typeof values === 'string';
        return h('div', { class: 'ow-group' }, h('h4', { text: title }),
          plain ? h('p', { text: values }) : h('dl', null, Object.entries(values).map(([label, v]) => {
            const value = typeof v === 'boolean' ? (v ? 'Yes' : 'No') :
              typeof v === 'number' && Number.isSafeInteger(v) ? v.toLocaleString('en-US') : String(v);
            if (value.length > 88) return h('div', { class: 'ow-long' },
              h('dt', { text: label }), h('dd', null, expand(label, value)));
            return h('div', { class: 'ow-value' }, h('dt', { text: label }), h('dd', { text: value }));
          })));
      };
      const ask = h('button', { class: 'btn btn-sm', type: 'button', on: { click: () => {
        draft.stage = i;
        update();
        root.querySelector('.ow-compose textarea')?.focus();
      } } }, ic('chat', 14), 'Ask about this step');
      return h('details', { class: 'ow-log', open: i === initial },
        h('summary', null, h('span', { class: 'num', text: String(i + 1) }), h('b', { text: step.name }), ic('right', 14)),
        h('div', { class: 'ow-receipt' },
          step.tool ? h('div', { class: 'ow-tool' }, h('strong', { text: step.tool }),
            step.version ? h('span', { text: step.version }) : null) : null,
          h('div', { class: 'ow-operation', text: step.operation }),
          step.estimate ? h('div', { class: 'ow-group' }, 'Estimated repeat cost · ' + step.estimate.amount + ' ' + step.estimate.unit) : null,
          group(typeof step.input === 'string' ? 'Input' : 'Inputs', step.input),
          group('Output', step.output),
          step.replay ? expand('How to repeat', step.replay) : null,
          step.run ? h('a', { class: 'ow-link', href: '#/workshop/bench/run/' + encodeURIComponent(step.run) }, 'Recipe receipt · ', step.run, ' ', ic('external', 12)) : null), ask);
    }));
  }

  /** Attach a point in the original picture (or a tile), independent of the art viewer's zoom and pan. */
  function pointAt(art, choose) {
    const stage = art.el.querySelector('[data-fk="art-stage"]');
    const box = art.el.querySelector('[data-fk="art-box"]');
    let start = null;
    stage.addEventListener('pointerdown', (e) => { start = e.button === 0 ? e : null; });
    stage.addEventListener('pointercancel', () => { start = null; });
    stage.addEventListener('pointerup', (e) => {
      if (!start || start.pointerId !== e.pointerId || Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > 4) return;
      const bounds = box.getBoundingClientRect();
      const x = (e.clientX - bounds.left) / bounds.width;
      const y = (e.clientY - bounds.top) / bounds.height;
      if (x >= 0 && y >= 0 && x < 1 && y < 1) choose(x, y);
    });
    return (x, y, w, height) => {
      stage.classList.toggle('ow-tiles', Boolean(w));
      stage.classList.toggle('ow-pin', !w && x != null);
      for (const [key, v] of Object.entries({ '--ox': x, '--oy': y, '--ow': w, '--oh': height })) {
        if (v != null) stage.style.setProperty(key, v * 100 + '%');
      }
    };
  }

  function tiles(art, img, view, selection, controls, update) {
    const cols = view.columns;
    const rows = view.rows;
    const n = cols * rows;
    const width = img.naturalWidth / cols;
    const height = img.naturalHeight / rows;
    const scale = Math.min(1, 100 / Math.max(width, height));
    const thumb = h('canvas', { class: 'ow-tile', width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), 'aria-hidden': 'true' });
    const current = h('output');
    const slider = h('input', { type: 'range', min: 1, max: n, step: 1, 'aria-label': 'Tile number' });
    const mark = pointAt(art, (x, y) => select(Math.floor(x * cols) + Math.floor(y * rows) * cols));
    function select(i) {
      selection.index = (i + n) % n;
      const x = selection.index % cols;
      const y = Math.floor(selection.index / cols);
      mark(x / cols, y / rows, 1 / cols, 1 / rows);
      const ctx = thumb.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, thumb.width, thumb.height);
        ctx.drawImage(img, x * width, y * height, width, height, 0, 0, thumb.width, thumb.height);
      }
      slider.value = String(selection.index + 1);
      const label = view.labels?.[selection.index];
      current.textContent = (label ? label + ' · ' : '') + 'Tile ' + slider.value + ' of ' + n;
      selection.target = 'tile ' + slider.value + ' (row ' + (y + 1) + ', column ' + (x + 1) + ')' + (label ? ' ' + label : '');
      update();
    }
    slider.addEventListener('input', () => select(Number(slider.value) - 1));
    fill(controls, thumb, current, iconBtn('prev', 'Previous tile', () => select(selection.index - 1)),
      slider, iconBtn('next', 'Next tile', () => select(selection.index + 1)), width + ' × ' + height + ' px');
    select(selection.index);
  }

  function motion(art, view, spec, selection, controls, update, mounted) {
    const n = view.frames;
    const previous = iconBtn('prev', 'Previous frame', () => player.seek((selection.index + n - 1) % n));
    const next = iconBtn('next', 'Next frame', () => player.seek((selection.index + 1) % n));
    const number = h('output', { 'aria-live': 'off' });
    const slider = h('input', { type: 'range', min: 1, max: n, step: 1, 'aria-label': 'Frame number' });
    const speed = h('select', { 'aria-label': 'Playback speed', title: 'Preview speed' }, [0.25, 0.5, 1, 1.5, 2].map((k) =>
      h('option', { value: k, selected: k === selection.rate, text: k + '×' })));
    const onion = h('button', { class: 'btn btn-sm ow-onion', type: 'button', hidden: n < 2, 'aria-label': 'Onion skin', title: 'Overlay the previous and next poses', 'aria-pressed': String(selection.onion), on: { click: () => {
      selection.onion = !selection.onion;
      onion.setAttribute('aria-pressed', String(selection.onion));
      player.seek(selection.index);
    } } }, ic('frames', 15), h('span', null, 'Onion skin'));
    const poses = h('div', { class: 'bn-poses', role: 'group', 'aria-label': 'Sprite poses' });
    const mark = pointAt(art, (x, y) => {
      selection.point = [Math.floor(x * spec.frameWidth), Math.floor(y * spec.frameHeight)];
      player.seek(selection.index);
    });
    const clearPin = h('button', { class: 'btn btn-sm', type: 'button', hidden: true, on: { click: () => {
      selection.point = null;
      player.seek(selection.index);
    } } });
    function paintStrip(sheet) {
      if (n > 64) return;
      for (let i = 0; i < n; i++) {
        const r = clip.clipFrameRect(spec, i);
        const k = Math.min(1, 128 / Math.max(r.w, r.h));
        const face = h('canvas', { width: Math.max(1, Math.round(r.w * k)), height: Math.max(1, Math.round(r.h * k)), 'aria-hidden': 'true' });
        face.getContext('2d')?.drawImage(sheet, r.x, r.y, r.w, r.h, 0, 0, face.width, face.height);
        poses.append(h('button', { class: 'bn-pose', type: 'button', tabindex: '-1', 'aria-label': 'Frame ' + (i + 1), 'aria-pressed': 'false',
          on: { click: () => player.seek(i) } }, face, h('span', { text: String(i + 1).padStart(2, '0') })));
      }
    }
    let painted = false;
    const draw = (rect, sheet, i) => {
      const neighbours = selection.onion && n > 1 ? Array.from(new Set([(i + n - 1) % n, (i + 1) % n])) : [];
      art.frame('art', rect, neighbours.map((j) => clip.clipFrameRect(spec, j)));
      const first = !painted;
      if (first) { paintStrip(sheet); painted = true; }
      if (selection.index !== i) selection.point = null;
      if (!clearPin.hidden || selection.point) {
        const point = selection.point;
        clearPin.hidden = !point;
        if (point) {
          mark((point[0] + 0.5) / rect.w, (point[1] + 0.5) / rect.h);
          fill(clearPin, 'Pin ' + point.join(', '), ic('x', 13));
        } else mark(null, null);
      }
      const before = poses.children[selection.index];
      const current = poses.children[i];
      if (current) {
        before?.setAttribute('aria-pressed', 'false');
        current.setAttribute('aria-pressed', 'true');
        const x = current.offsetLeft - poses.scrollLeft;
        if (x < 0 || x + current.offsetWidth > poses.clientWidth) poses.scrollLeft = current.offsetLeft - (poses.clientWidth - current.offsetWidth) / 2;
      }
      selection.index = i;
      slider.value = String(i + 1);
      number.textContent = 'Frame ' + (i + 1) + ' / ' + n;
      selection.target = 'frame ' + (i + 1) + ' of ' + n + ' (' + view.fps + ' fps)' + (selection.point ? ' pixel (' + selection.point.join(', ') + ')' : '');
      if (first) mounted(true);
      else if (paused.still) update();
    };
    const paused = { still: true };
    const player = clip.clipPlayer(K, clip, spec, view.src, draw, paused);
    player.seek(selection.index);
    player.speed(selection.rate);
    // Pausing playback can leave the same frame on screen without another draw callback.
    player.box.querySelector('[data-fk=clip-play]').addEventListener('click', update);
    speed.addEventListener('change', () => { selection.rate = Number(speed.value); player.speed(selection.rate); });
    slider.addEventListener('input', () => player.seek(Number(slider.value) - 1));
    art.el.addEventListener('keydown', (e) => {
      if (e.key !== ' ' || e.target !== art.el.querySelector('.av-stage')) return;
      e.preventDefault();
      if (!e.repeat) player.box.querySelector('button').click();
    });
    fill(controls, previous, player.box, next, slider, number, h('span', { class: 'ow-rate', text: view.fps + ' fps' }), speed, onion, clearPin, n <= 64 ? poses : null);
    return player;
  }

  /** Use the same image ruler, zoom, background and player as a recipe's bench, including reduced-motion controls. */
  function media(stage, actions, view, selection, update, params, noteOnPose, mounted) {
    if (!view?.src) {
      fill(stage, empty(view ? 'Preview unavailable' : 'No preview', view ? 'Use Agent Chat to check the source file.' : 'This object has no visual view.'));
      return {};
    }
    if (view.kind === 'model') {
      const model = host.modelAt(view.src);
      const camera = h('div', { class: 'bn-camera' });
      model.enableClipReview?.(camera, noteOnPose, actions);
      function pose() {
        const still = model.freezePose?.();
        if (still?.modelClip) {
          selection.pose = { clip: still.modelClip, ms: still.modelTimeMs };
          selection.target = still.modelClip + ' at ' + still.modelTimeMs + ' ms';
        } else if (still) {
          selection.pose = null;
          selection.target = '';
        }
        const seen = still?.modelView === 'weights' ? (still.modelJoint ? 'skin weights of joint ' + still.modelJoint : 'skin weight faults') : still?.modelJoint ? 'joint ' + still.modelJoint : '';
        if (seen) selection.target += (selection.target ? ' · ' : '') + seen;
      }
      fill(stage, h('div', { class: 'bn-3d' }, model.el, camera, model.ctl ? h('div', { class: 'rv-ctl' }, model.ctl) : null));
      model.layout?.();
      const ms = Number(params.get('ms'));
      if (params.get('clip') && Number.isFinite(ms) && ms >= 0) selection.pose = { clip: params.get('clip'), ms };
      if (selection.pose) model.showPose?.(selection.pose.clip, selection.pose.ms);
      return { stop: () => model.stop(), pause: pose };
    }
    const img = new Image();
    let art = null;
    let player = null;
    const invalid = () => {
      fill(stage, empty('Preview unavailable', 'Check the image and the declared grid size.'));
      mounted();
    };
    img.onerror = invalid;
    img.onload = () => {
      const w = img.naturalWidth;
      const height = img.naturalHeight;
      const sprite = view.kind === 'sprite';
      const cell = { w: w / (view.columns || 1), h: height / (view.rows || 1) };
      if (!Number.isInteger(cell.w) || !Number.isInteger(cell.h)) return invalid();
      const spec = sprite ? {
        frameWidth: cell.w, frameHeight: cell.h, cols: view.columns, rows: view.rows, frames: view.frames,
        loop: 'forever', durationsMs: Array(view.frames).fill(1000 / view.fps), caption: '', long: view.name, scale: 1,
      } : null;
      const limits = sprite ? view.frames : (view.rows || 1) * (view.columns || 1);
      const selected = view.kind === 'image' ? 0 : Number(params.get(sprite ? 'frame' : 'tile'));
      if (Number.isInteger(selected) && selected >= 1 && selected <= limits) {
        if (selection.index !== selected - 1) selection.point = null;
        selection.index = selected - 1;
      }
      art = tools.mount(K, colours, { grid: false, repeat: false, views: [{
        id: 'art', label: view.name, alt: view.name, src: view.src, img, w, h: height, grounds: true, tile: sprite,
        frame: spec ? clip.clipFrameRect(spec, selection.index) : null, cell: view.kind === 'tiles' ? cell : null,
      }] });
      const controls = h('div', { class: 'ow-controls' });
      const bar = art.el.querySelector('.av-bar');
      bar.id = 'ow-art-tools';
      const reveal = h('button', { class: 'btn btn-sm ow-reveal', type: 'button', 'aria-controls': bar.id, 'aria-expanded': 'false',
        title: 'Zoom, grid, ruler and background', on: { click: () => {
          const expanded = reveal.getAttribute('aria-expanded') !== 'true';
          reveal.setAttribute('aria-expanded', String(expanded));
          if (expanded) bar.scrollIntoView({ block: 'nearest' });
        } } }, ic('grid', 15), 'View tools');
      art.el.prepend(reveal);
      fill(stage, art.el, controls);
      art.layout();
      if (spec) player = motion(art, view, spec, selection, controls, update, mounted);
      else if (view.kind === 'tiles') tiles(art, img, view, selection, controls, update);
      else {
        const mark = pointAt(art, (x, y) => {
          selection.point = [Math.floor(x * w), Math.floor(y * height)];
          pin();
        });
        function pin() {
          const xy = selection.point;
          selection.target = xy ? 'pixel (' + xy.join(', ') + ') in ' + w + ' × ' + height : '';
          if (xy) mark((xy[0] + 0.5) / w, (xy[1] + 0.5) / height);
          else mark(null, null);
          fill(controls, w + ' × ' + height + ' px', '·', xy ? [h('output', { text: 'Pin ' + xy.join(', ') }),
            iconBtn('x', 'Remove pin', () => { selection.point = null; pin(); })] : 'Select a point to pin it');
          update();
        }
        pin();
      }
      if (!spec) mounted(true);
    };
    img.src = view.src;
    return {
      stop() { img.onload = img.onerror = null; player?.stop(); art?.stop(); },
      pause() { if (player) player.seek(selection.index); },
    };
  }

  // Large catalogs can have hundreds of placements with the same prefix.
  // Searching is a preview. Only an explicit pick changes the draft.
  function pickScope(rows, value, choose) {
    const dialog = h('dialog', { class: 'pr-palette ow-picker', 'aria-label': 'Change scope' });
    const input = h('input', { type: 'text', inputmode: 'search', role: 'combobox', autocomplete: 'off', spellcheck: 'false',
      placeholder: 'Find an object or placement', 'aria-label': 'Find scope', 'aria-expanded': 'true',
      'aria-controls': 'ow-options', 'aria-autocomplete': 'list' });
    const list = h('div', { class: 'pr-results', id: 'ow-options', role: 'listbox', 'aria-label': 'Change scope' });
    const empty = h('p', { class: 'pr-blank', role: 'status', text: 'No matching objects or placements.' });
    let results = [], index = 0;
    const close = () => dialog.close();
    function pick(row) {
      if (!row || !dialog.open) return;
      close();
      if (row.value !== value) choose(row.value);
    }
    function highlight(i) {
      list.children[index]?.setAttribute('aria-selected', 'false');
      index = Math.max(0, Math.min(i, results.length - 1));
      const active = list.children[index];
      if (!active) { input.removeAttribute('aria-activedescendant'); return; }
      active.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', active.id);
      active.scrollIntoView({ block: 'nearest' });
    }
    function filter() {
      const q = input.value.trim().toLowerCase();
      const current = rows.find((r) => r.value === value);
      results = q ? rows.filter((r) => (r.name + ' ' + r.id).toLowerCase().includes(q)) :
        current ? [current, ...rows.filter((r) => r !== current)] : rows;
      empty.hidden = !!results.length;
      list.hidden = !results.length;
      fill(list, results.map((row, i) => h('div', { class: 'pr-row', role: 'option', id: 'ow-scope-' + i, 'aria-selected': 'false',
        title: row.text, 'aria-label': row.text, 'aria-current': row.value === value ? 'true' : null, on: { click: () => pick(row) } },
        h('div', null, h('b', { text: row.label }), row.hint ? h('small', { text: row.hint }) : null),
        row.value === value ? ic('check', 16) : null,
        row.id ? h('small', { text: row.value.startsWith('instance:') ? 'Placement' : 'Object' }) : null)));
      list.scrollTop = 0;
      highlight(0);
    }
    input.addEventListener('input', filter);
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) pick(results[index]); }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        highlight(index + (e.key === 'ArrowDown' ? 1 : -1));
      }
      if (e.key === 'Escape') { e.preventDefault(); close(); }
    });
    dialog.append(h('div', { class: 'pr-query' }, ic('search', 20), input, iconBtn('x', 'Close scope search', close)),
      list, empty);
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    root.append(dialog);
    dialog.showModal();
    filter();
    input.focus();
  }

  // Scope affects only the projection. Keep every direct link navigable, including the uses being left alone.
  function connections(catalog, o, draft, choose, changed, reveal) {
    const byId = new Map(catalog.objects.map((item) => [item.id, item]));
    const all = host.impact(catalog.objects, o.id);
    const direct = all.filter((row) => row.depth === 1).map((row) => byId.get(row.id));
    const duplicate = new Set();
    const seen = new Set();
    for (const item of direct) {
      if (seen.has(item.name)) duplicate.add(item.name);
      seen.add(item.name);
    }
    const inputs = o.uses || [];
    const related = o.related.filter((id) => !inputs.some((v) => v.object === id) && !direct.some((item) => item.id === id));
    const linked = direct.length || inputs.length || related.length;
    const panel = linked ? h('div', { class: 'ow-panel ow-links', tabindex: '-1', 'aria-label': 'Connections' }) : null;
    const placements = o.instances?.length || draft.scope.scope === 'instance' ? [o.entity ?? o.id, ...(o.instances || [])] : [];
    const number = (n, word) => n.toLocaleString('en-US') + ' ' + plural(n, word);
    const impactButton = h('button', { class: 'ow-impact', type: 'button', on: { click: reveal } });
    const consumers = direct.map((item) => ({ value: 'consumer:' + item.id, name: item.name, id: item.id, label: item.name,
      hint: duplicate.has(item.name) ? item.id : '',
      text: 'Only ' + item.name + (duplicate.has(item.name) ? ' · ' + item.id : '') }));
    // Only shorten a placement if its visible ends still identify it uniquely.
    const short = (id) => {
      if (id.length <= 24) return id;
      const letters = Array.from(id);
      return letters.slice(0, 6).join('') + '…' + letters.slice(-10).join('').replace(/^.*?[-_.](?=.{4})/u, '');
    };
    const counts = new Map();
    for (const id of placements) counts.set(short(id), (counts.get(short(id)) || 0) + 1);
    const instances = placements.map((id) => ({ value: 'instance:' + id, name: 'Placement', id,
      label: counts.get(short(id)) === 1 ? short(id) : id, text: id }));
    const rows = [{ value: 'all', name: 'All uses', id: '', text: 'All uses', label: 'All uses' }, ...consumers, ...instances];
    const searchable = rows.length > 20 || rows.some((r) => r.text.length > 36);
    const option = (row) => h('option', { value: row.value, text: row.text });
    const select = searchable ? h('button', { class: 'btn btn-sm ow-target', type: 'button', 'aria-haspopup': 'dialog',
      on: { click: () => pickScope(rows, select.value, chooseRow) } }) : h('select', { 'aria-label': 'Change scope' },
      option(rows[0]),
      direct.length ? h('optgroup', { label: 'Used in' }, consumers.map(option)) : null,
      placements.length ? h('optgroup', { label: 'Placements' }, instances.map(option)) : null);
    function sync() {
      const value = draft.scope.scope === 'all' ? 'all' : draft.scope.scope + ':' + draft.scope.target;
      const row = rows.find((r) => r.value === value);
      if (!row && !searchable && !select.querySelector('[value=""]')) select.prepend(option({ value: '', text: 'Choose scope…' }));
      select.value = row ? value : '';
      impactButton.hidden = !row;
      select.title = row?.text || 'Choose scope…';
      if (searchable) {
        const name = row?.text || 'Choose scope…';
        select.setAttribute('aria-label', 'Change scope, ' + name);
        const label = row?.value.startsWith('instance:') ? row.label : name;
        fill(select, h('span', { text: label }), ic('chev', 14));
      }
    }
    function chooseRow(value) {
      if (!value || draft.busy) { sync(); return; }
      const [scope, ...rest] = value.split(':');
      const moved = choose(scope === 'all' ? { scope } : { scope, target: rest.join(':') });
      sync();
      if (!moved) return;
      draw();
      changed();
    }
    sync();
    const controls = direct.length || placements.length || !select.value ? h('div', { class: 'ow-scope' },
      h('label', null, 'Scope', select), direct.length ? impactButton : null) : null;
    if (!searchable) select.addEventListener('change', () => chooseRow(select.value));
    const section = (title, rows, detail = '') => rows.length ? h('section', { class: 'ow-block' },
      h('h2', null, title, h('span', { class: 'num', text: rows.length }), detail ? h('small', { text: detail }) : null), rows) : null;
    const card = (item, subtitle, suffix = '') => h('a', { class: 'ow-related', href: links(item.id) + suffix },
      cover(item, false), h('span', null, h('b', { text: item.name }), h('small', { text: subtitle })), ic('right', 14));
    function draw() {
      if (!panel) return;
      const scope = draft.scope;
      const plan = scope.scope === 'all' ? all : host.impact(catalog.objects, o.id, scope);
      const affected = new Map(plan.map((row) => [row.id, row]));
      const steps = plan.reduce((sum, row) => sum + row.steps.length, 0);
      const summary = [number(plan.length, 'object'), steps ? number(steps, 'step') : 'Review impact'];
      fill(impactButton, ic('link', 14), summary.join(' · '), steps ? h('span', null, 'to check') : null, ic('right', 13));
      impactButton.title = 'Review affected objects and steps';
      const rowFor = (item, subtitle) => {
        const row = affected.get(item.id);
        return h('div', { class: 'ow-use', 'data-affected': String(!!row) },
          card(item, row ? subtitle : subtitle + ' · Outside scope'),
          !row ? null : [
            row.steps.map((n) => {
              const stage = item.stages[n - 1];
              const cost = stage.estimate;
              return h('div', { class: 'ow-check', title: stage.operation }, ic('refresh', 13),
                h('span', { text: stage.name }), cost ? h('small', { text: 'Est. ' + cost.amount + ' ' + cost.unit }) : null);
            }),
            row.unmapped ? h('small', null, 'Check which steps depend on this') : null]);
      };
      let known = 0, unknown = false, included = 0;
      const users = direct.map((item) => {
        const use = item.uses.find((edge) => edge.object === o.id);
        const count = use.instances?.length ?? use.count;
        if (count) known += count;
        if (!count || (scope.scope === 'instance' && !use.instances)) unknown = true;
        if (affected.get(item.id)?.via.includes(o.id)) {
          included += scope.scope === 'instance' ? Number(Boolean(use.instances)) : count || 0;
        }
        return rowFor(item, [item.type, use.role, count ? number(count, 'placement') : '',
          scope.scope === 'instance' && !use.instances ? 'Check placement' : ''].filter(Boolean).join(' · '));
      });
      const indirect = plan.filter((row) => !direct.includes(byId.get(row.id))).map((row) =>
        rowFor(byId.get(row.id), 'Via ' + row.via.map((id) => byId.get(id).name).join(', ')));
      const sources = inputs.map((edge) => {
        const source = byId.get(edge.object);
        const count = edge.instances?.length ?? edge.count;
        return card(source, [source.type, edge.role, count ? number(count, 'placement') : ''].filter(Boolean).join(' · '),
          '?consumer=' + encodeURIComponent(o.id));
      });
      // Inspecting other uses must leave the outgoing request's scope alone.
      const others = all.filter((row) => row.depth > 1 && !affected.has(row.id) && !direct.includes(byId.get(row.id)));
      const hidden = section('Other uses', others.map((row) => rowFor(byId.get(row.id), 'Via ' + row.via.map((id) => byId.get(id).name).join(', '))));
      if (hidden) hidden.hidden = true;
      const compare = hidden ? h('button', { type: 'button', class: 'btn btn-sm ow-more-uses', 'aria-expanded': 'false', text: 'Show all uses', on: { click: () => {
        hidden.hidden = !hidden.hidden;
        compare.setAttribute('aria-expanded', String(!hidden.hidden));
        compare.textContent = hidden.hidden ? 'Show all uses' : 'Hide other uses';
      } } }) : null;
      fill(panel,
        catalog.issues.length ? h('a', { class: 'ow-warning', href: base, text: 'Catalog issues · Check for missing links' }) : null,
        compare, hidden,
        section('Used in', users, known ? (scope.scope !== 'all' && !unknown ? included + ' of ' : '') +
          number(known, 'placement') + (unknown ? ' recorded' : '') : ''),
        section('Also affected', indirect), section('Uses', sources),
        section('Related', related.map((id) => card(byId.get(id), byId.get(id).type))));
    }
    draw();
    return { panel, controls, select };
  }

  /** Keep each pick attached to its own file revision. A new export is ready for fresh eyes. */
  function reviewSet(o, catalog, context, insert, pause) {
    const views = o.views.filter((v) => v.src && v.kind !== 'model');
    if (views.length < 2) return null;
    const key = (v) => 'pr:pick:' + JSON.stringify([catalog.game, o.id, v.id, v.digest || catalog.revision, v.frames, v.fps]);
    const picks = new Map(views.map((v) => [v.id, K.store.get(key(v))]));
    const choose = (kind) => views.filter((v) => picks.get(v.id) === kind);
    let modal;
    function openSet() {
      pause();
      const work = [];
      const grid = h('div', { class: 'ow-set-grid' });
      const selector = (label, selected) => h('select', { class: 'btn btn-sm', 'aria-label': label, on: { change: comparePair } },
        views.map((v, i) => h('option', { value: String(i), selected: i === selected }, v.name)));
      const left = selector('First view', 0), right = selector('Second view', 1);
      const pair = h('div', { class: 'ow-set-pair', hidden: true }, left, right);
      const compare = h('button', { class: 'btn btn-sm', type: 'button', 'aria-pressed': 'false', on: { click: () => {
        pair.hidden = !pair.hidden;
        compare.textContent = pair.hidden ? 'Compare' : 'Show all';
        compare.setAttribute('aria-pressed', String(!pair.hidden));
        comparePair();
      } } }, 'Compare');
      function comparePair() {
        for (const [a, b] of [[left, right], [right, left]]) for (const opt of a.options) opt.disabled = opt.value === b.value;
        for (const [i, card] of [...grid.children].entries()) {
          card.hidden = !pair.hidden && i !== left.selectedIndex && i !== right.selectedIndex;
          card.style.order = pair.hidden ? '' : i === left.selectedIndex ? '0' : '1';
        }
        grid.classList.toggle('paired', !pair.hidden);
        grid.scrollTop = 0;
      }
      const count = h('div', { class: 'ow-set-count', role: 'status' });
      const ask = h('button', { class: 'btn btn-primary', type: 'button', 'aria-label': 'Draft request · Review set · All uses', on: { click: () => {
        if (insert(ask.title, choose('change')[0].id)) modal.close();
      } } }, ic('wand', 15), 'Draft request');
      const refresh = () => {
        const kept = choose('keep'), change = choose('change');
        count.textContent = 'All uses · ' + kept.length + ' kept · ' + change.length + ' to revise · ' + (views.length - kept.length - change.length) + ' undecided';
        ask.disabled = !change.length;
        const names = (rows) => rows.map((v) => v.name + ' [' + v.id + ']').join(', ');
        ask.title = change.length ? 'Review the set for ' + o.name + '. Revise only ' + names(change) + '.' + (kept.length ? ' Keep ' + names(kept) + ' unchanged.' : '') : 'Mark a view for revision first';
        if (ask.title.length > 600) {
          ask.disabled = true;
          count.textContent += ' · Choose fewer views for this request';
        }
      };
      let paused = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const toggle = h('button', { class: 'btn btn-sm', type: 'button', on: { click: () => {
        paused = !paused;
        toggle.textContent = paused ? 'Play all' : 'Pause all';
      } } }, paused ? 'Play all' : 'Pause all');
      for (const v of views) {
        const face = h('div', { class: 'ow-set-face' });
        const img = new Image();
        img.alt = v.name;
        img.onerror = () => fill(face, 'Preview unavailable');
        if (v.kind !== 'sprite') face.append(img);
        else img.onload = () => {
          const w = img.naturalWidth / v.columns, height = img.naturalHeight / v.rows;
          if (!Number.isInteger(w) || !Number.isInteger(height)) return fill(face, 'Check the sheet size');
          const canvas = h('canvas', { width: w, height, 'aria-label': v.name });
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          let last = -1;
          const draw = (time) => {
            const i = Math.floor(time * v.fps / 1000) % v.frames;
            if (i === last) return;
            last = i;
            ctx.clearRect(0, 0, w, height);
            ctx.drawImage(img, (i % v.columns) * w, Math.floor(i / v.columns) * height, w, height, 0, 0, w, height);
          };
          work.push(draw);
          draw(0);
          fill(face, canvas);
        };
        img.src = v.src;
        const pick = h('div', { class: 'ow-set-picks', role: 'group', 'aria-label': v.name });
        const card = h('article', null, face, h('div', { class: 'ow-set-line' },
          h('a', { href: context(v.id), on: { click: () => modal.close() } }, v.name, ic('right', 12)),
          h('small', null, v.kind === 'sprite' ? v.frames + 'f · ' + v.fps + ' fps' : v.kind)), pick);
        const paint = () => {
          card.dataset.pick = picks.get(v.id) || '';
          for (const b of pick.children) b.setAttribute('aria-pressed', String(b.dataset.choice === card.dataset.pick));
        };
        for (const [choice, label] of [['keep', 'Keep'], ['change', 'Revise']]) {
          pick.append(h('button', { type: 'button', class: 'btn btn-sm', 'data-choice': choice, 'aria-label': label + ' ' + v.name,
            on: { click: () => {
              const value = picks.get(v.id) === choice ? null : choice;
              picks.set(v.id, value);
              K.store.set(key(v), value);
              paint();
              refresh();
            } } }, ic(choice === 'keep' ? 'check' : 'refresh', 13), label));
        }
        paint();
        grid.append(card);
      }
      refresh();
      modal = h('dialog', { class: 'ow-set', 'aria-label': 'Review set' },
        h('header', null, h('strong', { text: o.name + ' · Review set' }), h('span', { class: 'grow' }),
          compare, views.some((v) => v.kind === 'sprite') ? toggle : null, iconBtn('x', 'Close review', () => modal.close())),
        pair, grid, h('footer', null, count, h('span', { class: 'grow' }), ask));
      root.append(modal);
      modal.showModal();
      let time = 0, prev = performance.now();
      function tick(now) {
        if (!modal.open || !modal.isConnected) return;
        if (!paused) time += now - prev;
        prev = now;
        for (const draw of work) draw(time);
        requestAnimationFrame(tick);
      }
      const opened = modal;
      modal.addEventListener('close', () => opened.remove(), { once: true });
      requestAnimationFrame(tick);
    }
    return h('button', { type: 'button', class: 'btn btn-sm ow-set-open', on: { click: openSet } }, ic('grid', 15), 'Review set');
  }

  /** Keep a proposal with its target. Inspecting a second view cannot silently retarget a note or change. */
  function detail(catalog, o, requested, params, initial, refocus) {
    function context({ scope, target }) {
      const query = new URLSearchParams();
      if (scope !== 'all') query.set(scope, target);
      if (params.get('from') === 'editor') query.set('from', 'editor');
      return query.size ? '?' + query : '';
    }
    const route = location.hash;
    const revision = catalog.revision;
    const whole = reviewingSet(initial, params);
    function workspace(scope) {
      const key = workspaceKey(o.id, scope, whole);
      if (!drafts.has(key)) drafts.set(key, { views: new Map(), view: '' });
      return drafts.get(key);
    }
    let state = workspace(initial);
    const view = o.views.find((v) => v.id === (requested || state.view)) || o.views[0];
    state.view = view?.id || '';
    const prior = state.views.get(state.view);
    const picture = view?.kind === 'image' || view?.kind === 'sprite';
    const currentTarget = { revision, digest: view?.digest, kind: view?.kind, name: o.name,
      grid: JSON.stringify([view?.columns, view?.rows, view?.frames, view?.fps]) };
    const old = prior?.compared ?? prior?.origin;
    const changedTarget = old && JSON.stringify(old) !== JSON.stringify(currentTarget);
    if (!prior || (changedTarget && !pending(prior))) state.views.set(state.view, {
      values: new Map(), note: '', pinned: null, tab: 'details', stage: null, status: '', error: false, busy: false,
      scope: initial, origin: currentTarget,
      excluded: new Set(),
      selection: { index: 0, rate: 1, onion: false, target: '' },
    });
    const draft = state.views.get(state.view);
    const selection = draft.selection;
    const freshPicture = picture && draft.origin.digest !== view.digest;
    function pinPose() {
      draft.pinned = selection.target;
      draft.pinnedIndex = selection.index;
    }
    // Proposals from the previous catalog stay attached to their original view.
    // Only identical controls and steps can carry forward for review.
    if (pending(draft) && (changedTarget || draft.stale === 'load')) {
      const conflicts = [];
      // Park obsolete fields separately. A new control with the same ID can have a different unit or range.
      for (const [key, value] of draft.values) {
        const property = o.properties.find((p) => p.id === key);
        if (property && draft.props?.get(key) === JSON.stringify(property)) continue;
        conflicts.push(key + ' → ' + JSON.stringify(value));
        draft.values.delete(key);
      }
      if (draft.stage != null && draft.step !== JSON.stringify(o.stages[draft.stage])) {
        conflicts.push('Step ' + (draft.stage + 1));
        draft.stage = null;
      }
      if (draft.set && !draft.conflict?.set) {
        // Keep the authored part if the generated directions are still intact.
        let remaining = draft.note;
        let edited = false;
        for (const { text } of draft.set) {
          const at = remaining.lastIndexOf(text);
          if (at < 0) {
            const original = draft.set[0].before;
            remaining = draft.note.startsWith(original + ' ') ? original : '';
            edited = true;
            break;
          }
          remaining = (remaining.slice(0, at).trimEnd() + ' ' + remaining.slice(at + text.length).trimStart()).trim();
        }
        conflicts.push(!remaining ? 'Entire set note' : edited ? 'Everything after your original note' : 'Set instructions');
        draft.conflict ??= { brief: draft.lastBrief, items: [] };
        draft.conflict.set = true;
        draft.conflict.entireNote = !remaining;
        if (edited && remaining) draft.conflict.removed = draft.note.slice(remaining.length).trim();
        draft.note = remaining;
        draft.set = null;
      }
      if (old.kind !== view?.kind || old.grid !== currentTarget.grid ||
        (view?.kind === 'model' && old.digest !== view.digest && draft.pinned)) {
        conflicts.push(draft.pinned || selection.target || 'Previous view');
        draft.pinned = null;
        Object.assign(selection, { index: 0, target: '', point: null, pose: null });
      }
      if (conflicts.length) {
        draft.conflict ??= { brief: draft.lastBrief, items: [] };
        draft.conflict.items.push(...conflicts);
      }
      draft.compared = currentTarget;
      draft.stale = 'check';
      draft.status = '';
      draft.error = false;
      if (picture && old.digest !== view.digest) {
        if (draft.pinned && view.kind === 'sprite') selection.index = draft.pinnedIndex;
        selection.point = null;
        selection.target = '';
      }
    }
    const returning = host.returning?.(o);
    const editor = h('button', { type: 'button', class: 'btn', title: o.comparison ? 'Select Compare versions in Editor' : null, on: { click: () => host.editor(o) } },
      ic(returning ? 'left' : 'gamepad', 16), returning ? 'Return to Editor' : 'Open in Editor');
    const tabs = h('nav', { class: 'ow-views', 'aria-label': o.name + ' views' });
    const names = new Map(catalog.objects.map((entry) => [entry.id, entry.name]));
    const describe = (scope) => {
      if (scope.scope === 'all') return '';
      if (scope.scope === 'instance') return scope.target;
      const name = names.get(scope.target);
      if (!name || name === scope.target) return scope.target;
      return name + ' · ' + scope.target;
    };
    const subject = h('div', { class: 'ow-name' });
    const current = (id) => links(o.id, id) + context(draft.scope);
    function viewTabs() {
      const name = describe(draft.scope);
      subject.textContent = whole ? 'Review set · All uses' : name ? o.type + ' · ' + name : o.type;
      for (const a of tabs.querySelectorAll('[data-view]')) a.remove();
      for (const v of o.views) {
        const unsent = v !== view && pending(state.views.get(v.id));
        tabs.append(h('a', { href: current(v.id), 'aria-current': v === view ? 'page' : null, 'data-view': v.id,
          title: unsent ? v.name + ' · Unsent draft' : v.name }, ic(viewIcon(v), 16), v.name,
          unsent ? h('span', { class: 'ow-draft', 'aria-label': 'Unsent draft', text: '•' }) : null));
      }
    }
    viewTabs();
    const stage = h('div', { class: 'ow-stage' });
    const actions = h('div', { class: 'bn-actions ow-actions' });
    const title = h('div', { class: 'ow-block' },
      h('div', null, subject, h('h1', { text: o.name })),
      o.description ? h('p', { text: o.description }) : null, actions,
      o.comparison ? h('button', { class: 'ow-compare', type: 'button', on: { click: () => host.editor(o) } },
        ic('gamepad', 18), h('span', null, h('b', null, 'Compare in Editor'), h('small', { text: o.comparison.before + ' / ' + o.comparison.after })), ic('right', 14)) : null);
    function choose(next) {
      if (whole) return;
      const dest = workspace(next);
      const id = view?.id || '';
      if (pending(dest.views.get(id))) {
        const href = links(o.id, id) + context(next);
        const resume = () => { dest.resume = id; };
        if (!pending(draft)) { resume(); goTo(href); return; }
        const label = describe(next) || 'all uses';
        const sheet = h('dialog', { class: 'sheet sheet-sm ow-switch', 'aria-labelledby': 'ow-switch-title', 'aria-describedby': 'ow-switch-desc' });
        const close = () => sheet.close();
        const stay = h('button', { type: 'button', class: 'btn', on: { click: close } }, 'Stay here');
        sheet.append(K.sheetHead({ id: 'ow-switch-title', title: 'Switch drafts?', close }),
          h('div', { class: 'sheet-body' }, h('p', { id: 'ow-switch-desc', style: 'overflow-wrap:anywhere' },
            'Open the draft for ', h('b', { text: label }), '? Both drafts will stay in this tab.')),
          h('div', { class: 'sheet-foot' }, h('span', { class: 'grow' }), stay, h('a', { class: 'btn btn-primary', href, on: { click: () => { resume(); close(); } } }, 'Open draft')));
        sheet.addEventListener('close', () => sheet.remove(), { once: true });
        root.append(sheet);
        sheet.showModal();
        stay.focus();
        return;
      }
      state.views.delete(id);
      state = dest;
      state.view = id;
      if (draft.stale === 'check') draft.reselected = true;
      draft.scope = next;
      state.views.set(id, draft);
      // Pose and incoming note are original deep-link hints, not properties of the new destination.
      window.history.replaceState(null, '', current(id));
      viewTabs();
      return true;
    }
    const graph = connections(catalog, o, draft, choose, changed, () => {
      show('connections');
      graph.panel.focus();
      if (matchMedia('(max-width:760px)').matches) side.scrollIntoView({ block: 'start' });
    });
    if (!graph.select.value) subject.textContent = o.type;
    let guide = artGuide(catalog, o, view, draft.excluded, undefined, true);
    guide.update(draft.note);
    const pins = view ? artPins(catalog, o, view, () => {
      const fresh = artGuide(catalog, o, view, draft.excluded, undefined, true);
      fresh.update(draft.note);
      guide.el.replaceWith(fresh.el);
      guide = fresh;
    }) : null;
    const inspector = h('div', { class: 'ow-panel' }, title, o.properties.length ? properties(o, draft, changed) : null, pins);
    const log = o.stages.length > 0 ? history(o, view, draft, changed) : null;
    const side = h('aside', { class: 'ow-side', 'aria-label': 'Object inspector' });
    const panels = new Map();
    const bar = h('div', { class: 'ow-tabs' });
    function add(id, label, element) {
      const button = h('button', { type: 'button', on: { click: () => show(id) } }, label);
      bar.append(button);
      panels.set(id, { button, element });
    }
    function show(id) {
      draft.tab = id;
      for (const [name, { button, element }] of panels) {
        element.hidden = name !== id;
        button.setAttribute('aria-pressed', String(!element.hidden));
      }
    }
    if (view || log || o.properties.length || !graph.panel) add('details', 'Details', inspector);
    if (graph.panel) add('connections', 'Connections', graph.panel);
    if (log && view) add('history', [ic('history', 15), 'History', h('span', { class: 'num', text: o.stages.length })], log);
    if (panels.size > 1) side.append(bar);
    for (const { element } of panels.values()) side.append(element);
    show(params.get('panel') === 'connections' && graph.panel ? 'connections' : panels.has(draft.tab) ? draft.tab : 'connections');
    let importing = false;
    let fromNote = whole || pending(draft) ? null : params.get('note');
    const note = h('textarea', { rows: 1, maxlength: 600, placeholder: 'Ask about ' + o.name + '…', 'aria-label': 'Ask about ' + o.name,
      value: draft.note, on: { input: () => {
        draft.note = note.value;
        if (!draft.note.trim()) { draft.pinned = null; draft.set = null; }
        else if (!whole && draft.pinned == null && (view?.kind === 'model' || (view?.kind === 'sprite' && selection.target))) pinPose();
        changed();
      }, focus: () => { preview?.pause?.(); render(); },
        keydown: (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send.click(); } } } });
    const send = h('button', { type: 'submit', class: 'btn btn-primary' }, ic('send', 15), h('span', null, 'Agent Chat'));
    const status = h('span', { class: 'ow-status', id: 'ow-request-status', role: 'status' });
    const summary = h('div', { class: 'ow-summary' });
    function insert(text, set = false) {
      if (draft.busy) return false;
      const next = [note.value.trim(), text].filter(Boolean).join(' ');
      if (next.length > 600) {
        status.textContent = 'Shorten your draft before adding this direction.';
        return false;
      }
      if (set) (draft.set ??= []).push({ text, before: note.value.trim() });
      note.value = next;
      note.dispatchEvent(new Event('input'));
      requestAnimationFrame(() => { if (note.isConnected) note.focus(); });
      return true;
    }
    const ideas = iconBtn('sparkle', 'Suggest changes', () => {
      preview?.pause?.();
      const modal = h('dialog', { class: 'ow-set ow-ideas', 'aria-label': 'Suggest changes' });
      const suggestions = {
        sprite: ['Plant the front foot on contact. Preserve the stride length.', 'Make the silhouette clearer at game size. Keep the pivot fixed.', 'Smooth the loop at the seam. Keep the same frame count.'],
        model: ['Ease into this pose without moving the root.', 'Clean up joint deformation around this pose. Keep the skeleton.', 'Reduce the mesh density while preserving this silhouette.'],
        tiles: ['Match the edge colors to adjacent tiles. Keep the collision shape.', 'Create two variations with identical seams.', 'Clarify the walkable edge without changing the grid.'],
        image: ['Make the focal point easier to read against the background.', 'Simplify the texture at game size. Preserve the outline.', 'Try a brighter lighting pass with the same composition.'],
      };
      const list = suggestions[view?.kind] || ['Clarify the main action.', 'Suggest a simpler version that keeps the same behavior.'];
      const lead = record() ? 'At step ' + (draft.stage + 1) + ', ' : '';
      const rows = guide.selected().length ? ['Match the pinned art direction. Keep the current proportions.', ...list] : list;
      const pose = target();
      if (pose && !draft.set) rows.push('Refine ' + pose + ' while keeping the surrounding ' + (view?.kind === 'tiles' ? 'tiles seamless.' : 'motion consistent.'));
      const property = o.properties.find((p) => draft.values.has(p.id)) || o.properties[0];
      if (property && !draft.set) {
        const value = draft.values.has(property.id) ? draft.values.get(property.id) : property.value;
        rows.push('Try a variation that keeps ' + (property.label || property.id) + ' at ' + String(value).slice(0, 60) + '.');
      }
      fill(modal, h('header', null, h('strong', null, 'Draft ideas'), h('span', { class: 'grow' }), iconBtn('x', 'Close ideas', () => modal.close())),
        h('div', { class: 'ow-idea-list' }, h('small', { text: [o.name, view?.name, target()].filter(Boolean).join(' · ') }),
          rows.map((text) => h('button', { type: 'button', on: { click: () => {
            if (insert(lead + (lead ? text[0].toLowerCase() + text.slice(1) : text))) modal.close();
          } } }, text, ic('right', 14)))));
      root.append(modal);
      modal.addEventListener('close', () => modal.remove(), { once: true });
      modal.showModal();
    });
    let loaded = !picture;
    let checking = false;
    let edit = 0, badPreview = false;
    let restoreFocus = Boolean(draft.focusOnReview);
    delete draft.focusOnReview;
    const review = h('button', { class: 'btn btn-primary ow-refresh', type: 'button', on: { click: async () => {
      if (checking || draft.busy || active?.draft !== draft) return;
      const before = edit;
      const path = location.hash;
      checking = true;
      render();
      const latest = await host.latest();
      checking = false;
      if (!detail.isConnected || active?.draft !== draft) return;
      if (path !== location.hash || edit !== before) { render(); return; }
      const current = latest?.objects.find((item) => item.id === o.id);
      if (!current || (view && !current.views.some((v) => v.id === view.id))) {
        draft.status = latest ? 'The original view is missing. Keep a copy of your note.' : 'Could not load changes. Try again.';
        render();
        review.focus();
        return;
      }
      draft.stale = 'load';
      draft.focusOnReview = document.activeElement === document.body || document.activeElement === review;
      open(latest, path.slice(1));
    } } }, 'Review changes');
    const accept = h('button', { class: 'btn btn-primary ow-resolve', type: 'button', on: { click: () => {
      if (draft.stale !== 'check' || accept.disabled || !accept.isConnected) return;
      preview?.pause?.();
      if (freshPicture && view.kind === 'sprite') pinPose();
      draft.origin = currentTarget;
      delete draft.compared;
      delete draft.reselected;
      draft.stale = null;
      changed();
      note.focus();
    } } }, freshPicture ? (view.kind === 'sprite' ? 'Use this frame' : 'Use this image') : 'Confirm target');
    const priorChanges = h('button', { type: 'button', class: 'btn btn-primary ow-previous', on: { click: () => {
      if (!draft.conflict || !priorChanges.isConnected) return;
      const sheet = h('dialog', { class: 'sheet sheet-sm ow-switch', 'aria-labelledby': 'ow-previous-title' });
      const close = () => sheet.close();
      const cancel = h('button', { type: 'button', class: 'btn', on: { click: close } }, 'Back');
      const remove = h('button', { type: 'button', class: 'btn btn-primary', on: { click: () => {
        close();
        draft.conflict = null;
        remember(brief());
        guard(draft);
        render();
        focusReview();
      } } }, draft.conflict.entireNote && draft.conflict.items.length === 1 ? 'Remove entire note' : 'Remove listed edits');
      sheet.append(K.sheetHead({ id: 'ow-previous-title', title: 'Earlier proposal', close }),
        h('div', { class: 'sheet-body' }, h('p', null, 'These edits no longer fit the current object.'),
          h('ul', null, draft.conflict.items.map((item) => h('li', { text: item }))),
          draft.conflict.removed ? h('p', null, 'Copy any wording you want to keep from the highlighted part.') : null,
          h('textarea', { class: 'ow-original', readonly: true, rows: 5, 'aria-label': 'Original proposal', value: draft.conflict.brief })),
        h('div', { class: 'sheet-foot' }, h('span', { class: 'grow' }), cancel, remove));
      sheet.addEventListener('close', () => sheet.remove(), { once: true });
      root.append(sheet);
      sheet.showModal();
      cancel.focus();
      if (draft.conflict.removed) {
        const field = sheet.querySelector('textarea');
        const start = field.value.lastIndexOf(draft.conflict.removed.replace(/[\r\n\t]+/g, ' '));
        if (start >= 0) { field.focus(); field.setSelectionRange(start, field.value.length); }
      }
    } } }, 'Review draft');
    function focusReview() {
      if (draft.stale === 'load' || badPreview) review.focus();
      else if (draft.conflict) priorChanges.focus();
      else if (!graph.select.value) graph.select.focus();
      else if (!accept.disabled) accept.focus();
      else note.focus();
    }
    for (const button of [review, priorChanges, accept]) button.setAttribute('aria-describedby', 'ow-request-status');
    const ask = h('form', { class: 'ow-ask' }, h('div', { class: 'ow-context' }, graph.controls, guide.el),
      h('div', { class: 'ow-compose' }, ideas, note), send, review, accept, priorChanges, summary);
    // A set is a separate all-uses proposal. Never append its instructions to a pose,
    // placement or consumer, or retarget a pending proposal when opening the set.
    function startSet(text, id) {
      if (draft.busy || draft.stale || !detail.isConnected) return false;
      const existing = drafts.get(workspaceKey(o.id, { scope: 'all' }, true));
      const saved = existing && [...existing.views].find(([, item]) => pending(item));
      if (saved) id = saved[0];
      if (!whole || view?.id !== id) {
        const href = links(o.id, id) + '?review=set';
        window.history.pushState(null, '', href);
        open(catalog, href.slice(1));
      }
      active?.reviewSet?.(text);
      return true;
    }
    const collection = reviewSet(o, catalog, current, startSet, () => preview?.pause?.());
    if (collection) tabs.prepend(collection);
    const overview = view ? h('section', { class: 'ow-media', 'aria-label': 'Preview' }, tabs, stage)
      : h('section', { class: 'ow-record', 'aria-label': 'Object history' }, log ? [h('h2', null, 'How it was made'), log] : title);
    const detail = h('div', { class: 'app ow ow-detail', 'data-object': o.id },
      h('div', { class: 'ow-bar' }, crumbs(o), editor), h('div', { class: 'ow-content' }, overview, side), ask);
    let preview = null;
    const record = () => draft.stage == null ? null : o.stages[draft.stage];
    // Replaying a clip to check a note must not redirect the request to a different instant.
    const choosingFrame = () => freshPicture && draft.stale === 'check';
    const target = () => whole ? 'Review set' : choosingFrame() ? selection.target : draft.pinned ?? selection.target;
    function usePose() {
      if (draft.busy) return;
      if (document.activeElement === note) preview?.pause?.();
      else note.focus();
      if (draft.note.trim()) pinPose();
      changed();
    }
    function brief() {
      const stage = record();
      const lines = ['Game object ' + o.name + ' [' + o.id + ']'];
      if (draft.scope.scope === 'instance') lines.push('Editor instance ' + draft.scope.target);
      if (view && !whole) lines.push('View ' + view.name + ' [' + view.id + ']' + (target() ? ' · ' + target() : ''));
      if (stage) lines.push('Step ' + (draft.stage + 1) + ' · ' + stage.name + (stage.run ? ' [' + stage.run + ']' : ''));
      if (draft.values.size) {
        lines.push('Proposed changes');
        for (const p of o.properties) if (draft.values.has(p.id)) lines.push(p.id + ' ' + JSON.stringify(p.value) + ' → ' + JSON.stringify(draft.values.get(p.id)));
      }
      if (draft.note.trim()) lines.push(draft.note.trim());
      // The same single-line brief as Agent Chat in the asset browser.
      return lines.join(' · ').replace(/[\r\n\t]+/g, ' ');
    }
    function remember(proposal) {
      // Pin an implicit first view to this history entry before visiting a sibling.
      // Consume the Editor link once. A later visit must not reinsert a note the owner cleared or sent.
      if (location.hash === route && (params.has('note') || (!requested && view))) {
        params.delete('note');
        window.history.replaceState(window.history.state, '', links(o.id, view?.id) + (params.size ? '?' + params : ''));
      }
      draft.title = [o.name, whole ? 'Review set' : view?.name, describe(draft.scope) || 'All uses'].filter(Boolean).join(' · ');
      draft.href = whole ? links(o.id, view?.id) + '?review=set' : current(view?.id);
      const stage = record();
      draft.props = new Map(o.properties.filter((p) => draft.values.has(p.id)).map((p) => [p.id, JSON.stringify(p)]));
      draft.step = stage && JSON.stringify(stage);
      draft.lastBrief = proposal;
    }
    function changed() {
      draft.imported = importing;
      edit++;
      draft.saved = null;
      remember(brief());
      guard(draft);
      fromNote = null;
      guide.update(draft.note);
      draft.status = '';
      draft.error = false;
      render();
    }
    function render() {
      const proposal = brief();
      const tooLong = proposal.length > 600;
      const invalid = inspector.querySelector('input:invalid') !== null;
      const count = draft.values.size;
      const stage = record();
      graph.select.disabled = whole || draft.busy || checking;
      if (collection) collection.disabled = draft.busy || Boolean(draft.stale);
      send.hidden = Boolean(draft.stale);
      const reload = draft.stale === 'load' || (draft.stale && badPreview);
      review.hidden = !reload;
      review.textContent = badPreview ? 'Retry preview' : 'Review changes';
      review.disabled = draft.busy || checking;
      priorChanges.hidden = reload || !draft.conflict;
      priorChanges.disabled = draft.busy || checking;
      accept.hidden = reload || draft.stale !== 'check' || Boolean(draft.conflict);
      accept.disabled = draft.busy || checking || !graph.select.value || !loaded || Boolean(draft.conflict);
      send.disabled = Boolean(restart || draft.stale) || draft.busy || !graph.select.value || invalid || tooLong || (!count && !draft.note.trim());
      send.title = proposal;
      send.setAttribute('aria-label', ['Agent Chat', o.name, whole ? 'Review set' : [view?.name, target()].filter(Boolean).join(' · '), describe(draft.scope) || 'All uses'].filter(Boolean).join(' · '));
      note.disabled = draft.busy;
      status.textContent = restart ? restarted : checking ? 'Loading changes…'
        : draft.stale === 'load' ? draft.status || 'The target changed. Your draft is still here.'
        : draft.stale && badPreview ? 'Preview unavailable. Your draft is still here.'
        : draft.conflict ? 'Review edits that no longer apply.'
        : !graph.select.value ? describe(draft.scope) + ' is unavailable. Choose a scope.'
        : draft.stale === 'check' ? (!loaded ? 'Waiting for the preview.' : freshPicture ? 'New artwork. Check the selection.' :
          draft.reselected ? 'Check the new scope.' : draft.origin.name !== o.name ? 'Renamed from ' + draft.origin.name + '. Check the scope.' : 'Catalog updated. Check the scope.')
        : tooLong ? 'Shorten the request by ' + (proposal.length - 600) + ' characters.'
        : invalid ? 'Check the property values.' : draft.busy ? 'Sending…' : draft.uncertain ? unconfirmed : draft.status;
      if (draft.saved && !status.textContent) {
        const href = '#/workshop/request/' + draft.saved;
        if (pending(draft)) fill(status, 'New edits unsent. ', h('a', { href, text: 'View request ' + draft.saved }));
        else fill(status, 'Request ' + draft.saved + ' saved. ', h('a', { href, text: 'View request' }));
      }
      status.classList.toggle('is-review', draft.stale === 'check' || Boolean(draft.saved && pending(draft)));
      status.classList.toggle('is-error', draft.stale === 'load' || Boolean(draft.conflict) || Boolean(draft.stale && badPreview) || !graph.select.value || tooLong || invalid || Boolean(draft.uncertain) || draft.error);
      fill(summary, stage ? h('button', { type: 'button', class: 'btn btn-sm', title: 'Remove step from request', on: { click: () => {
        draft.stage = null;
        changed();
      } } }, 'Step ' + (draft.stage + 1), ic('x', 13)) : null,
        count ? h('span', { class: 'pill k-tgt' }, count + ' proposed ' + plural(count, 'change')) : null,
        (draft.note.trim() || count || stage) && view ? h('span', { class: 'ow-clip' },
          draft.pinned && !whole && !choosingFrame() ? ic('pin', 14) : null, whole ? 'Review set · All uses' : view.name + (target() ? ' · ' + target() : '')) : null,
        !choosingFrame() && !whole && draft.pinned != null && view?.kind === 'sprite' && draft.pinned !== selection.target
          ? h('button', { type: 'button', class: 'btn btn-sm', disabled: draft.busy, on: { click: usePose } }, 'Use current frame') : null, status);
    }
    ask.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (draft.busy) return;
      preview?.pause?.();
      render();
      if (send.disabled) return;
      if (draft.uncertain) return confirmRepeat(draft, send);
      const text = brief();
      remember(text);
      const returnFocus = ask.contains(document.activeElement);
      fromNote = null;
      draft.busy = true;
      draft.imported = false;
      guard(draft);
      const values = new Map(draft.values);
      const stage = draft.stage;
      render();
      try {
        const reviewed = !whole && picture && draft.origin.digest
          ? { view: view.id, digest: draft.origin.digest } : null;
        const scope = whole || graph.controls || o.uses?.length || reviewed
          ? { object: o.id, revision: draft.origin.revision, ...draft.scope, ...(reviewed ? { reviewed } : {}) } : undefined;
        const error = await host.ask(text, scope, guide.selected(), (n) => { draft.saved = n; });
        if (error && typeof error !== 'string') {
          if ('uncertain' in error) draft.uncertain = true;
          else draft.stale = 'load';
          draft.error = true;
          draft.status = '';
          return;
        }
        draft.error = Boolean(error);
        draft.status = error || '';
        if (!error) {
          draft.note = '';
          draft.set = null;
          draft.pinned = null;
          if (draft.stage === stage) draft.stage = null;
          for (const [key, v] of values) if (draft.values.get(key) === v) draft.values.delete(key);
          // A property edited during delivery is a separate proposal. Keep delivered text out of its copy.
          if (draft.values.size) draft.lastBrief = brief();
        }
      } catch {
        draft.error = true;
        draft.uncertain = true;
        draft.status = '';
      } finally {
        draft.busy = false;
        guard(draft);
        if (active?.draft === draft) active.afterSend(returnFocus);
      }
    });
    active = {
      reviewSet(text) {
        if (pending(draft)) {
          active.focus();
          if (!draft.busy && !draft.stale) status.textContent = 'Existing set draft opened. New directions were not added.';
        } else insert(text, true);
      },
      draft, render, compose() {
        if (draft.busy) return;
        if (view?.kind === 'model') usePose();
        else note.focus();
      },
      focus: () => draft.stale ? focusReview() : note.focus(), stop() { preview?.stop?.(); },
      afterSend(restore) {
        note.value = draft.note;
        inspector.querySelector('.ow-properties')?.replaceWith(properties(o, draft, changed));
        render();
        if (restore && document.activeElement === document.body) {
          if (draft.stale) focusReview();
          else note.focus();
        }
      },
    };
    fill(root, detail);
    root.scrollTop = 0;
    function mounted(valid = false) {
      if (picture) { loaded = valid; badPreview = !valid; render(); }
      if (restoreFocus) {
        restoreFocus = false;
        if (document.activeElement === document.body) focusReview();
      }
      if (params.get('panel') === 'connections' && graph.panel && matchMedia('(max-width:760px)').matches) {
        requestAnimationFrame(() => {
          if (detail.isConnected && !graph.panel.hidden) side.scrollIntoView({ block: 'start' });
        });
      }
    }
    if (view) {
      const tab = tabs.querySelector('[aria-current]');
      if (refocus && document.activeElement === document.body) tab.focus({ preventScroll: true });
      tabs.scrollLeft = Math.max(0, tab.offsetLeft - tabs.offsetLeft - 16);
      // A link seeds a new review. Back may restore the original link after the author moved
      // to a different pose, so keep the saved selection with an unfinished request.
      const unfinished = draft.note.trim() || draft.values.size || draft.stage != null;
      preview = media(stage, actions, view, selection, render, unfinished ? new URLSearchParams() : params, usePose, mounted);
    }
    if (!view?.src || view.kind === 'model') mounted();
    render();
    if (draft.resume || state.resume === state.view) {
      delete state.resume;
      delete draft.resume;
      active.focus();
    }
    // Only an opaque reference travels in the link. Load the latest matching revision in this project
    // and never submit it or replace a draft the user started while the reply was on its way.
    if (fromNote && !draft.note.trim()) {
      const request = new URLSearchParams({ note: fromNote, object: o.id });
      fetch('api/editor-note?' + request.toString(), { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' } })
        .then((res) => res.ok ? res.json() : null).catch(() => null).then((source) => {
          if (!fromNote || !note.isConnected || note.value || draft.busy) return;
          if (typeof source?.text !== 'string') { status.textContent = 'The Editor note changed. Open it again from Notes.'; return; }
          importing = true;
          insert(source.text.length > 600 ? source.text.slice(0, 599) + '…' : source.text);
          importing = false;
          if (source.text.length > 600) status.textContent = 'Long note shortened. Review the draft before sending.';
        });
    }
  }

  function open(catalog, path) {
    // A view link is recreated with the page. Keep keyboard navigation and F2 inside the object.
    const refocus = Boolean(root.querySelector('.ow-views [data-view]:focus'));
    close();
    const [route, queryPart] = path.split('?');
    const params = new URLSearchParams(queryPart);
    const [id, view] = route.replace(/^\/workshop\/objects(?=\/|$)/, '').split('/').filter(Boolean).map(decodeURIComponent);
    const object = id && catalog.objects.find((o) => o.id === id);
    const requestedInstance = params.get('instance');
    const consumer = params.get('consumer');
    const initial = requestedInstance ? { scope: 'instance', target: requestedInstance } :
      consumer ? { scope: 'consumer', target: consumer } : { scope: 'all' };
    const state = drafts.get(workspaceKey(id, initial, reviewingSet(initial, params)));
    const original = view || state?.view;
    const saved = state?.views.get(original);
    if (pending(saved) && (!object || (original && !object.views.some((v) => v.id === original)))) {
      // A missing target must not silently redirect an unfinished request to the first view.
      const notice = h('p', { role: 'status' });
      const retry = h('button', { type: 'button', class: 'btn', on: { click: async () => {
        const route = location.hash;
        retry.disabled = true;
        const latest = await host.latest();
        if (!retry.isConnected || route !== location.hash) return;
        retry.disabled = false;
        const found = latest?.objects.find((o) => o.id === id);
        if (!found || (original && !found.views.some((v) => v.id === original))) {
          notice.textContent = latest ? 'Still unavailable.' : 'Could not load changes.';
          retry.focus();
          return;
        }
        saved.focusOnReview = true;
        saved.stale = 'load';
        open(latest, path);
      } } }, 'Try again');
      const title = h('h1', { tabindex: '-1', text: object ? 'View unavailable' : 'Object unavailable' });
      const proposal = h('textarea', { class: 'ow-original', readonly: true, rows: 5, 'aria-label': 'Original proposal' });
      const discard = h('button', { type: 'button', class: 'btn btn-quiet', on: { click: () => {
        const sheet = h('dialog', { class: 'sheet sheet-sm', 'aria-labelledby': 'ow-discard-title' });
        const close = () => sheet.close();
        const keep = h('button', { type: 'button', class: 'btn', on: { click: close } }, 'Keep draft');
        sheet.append(K.sheetHead({ id: 'ow-discard-title', title: 'Discard this draft?', close }),
          h('div', { class: 'sheet-body' }, h('p', { text: saved.title })),
          h('div', { class: 'sheet-foot' }, keep, h('button', { type: 'button', class: 'btn', on: { click: () => {
            close();
            if (saved.busy || active?.draft !== saved) return;
            state.views.delete(original);
            guard(saved, true);
            goTo(base);
          } } }, 'Discard draft')));
        root.append(sheet);
        sheet.addEventListener('close', () => sheet.remove());
        sheet.showModal();
        keep.focus();
      } } }, 'Discard draft');
      const update = () => {
        proposal.value = pending(saved) ? copyDraft(saved) : '';
        discard.hidden = saved.busy || !pending(saved);
        retry.disabled = saved.busy;
        notice.textContent = saved.busy ? 'Sending…' : !pending(saved) ? 'Sent to your agent.' : 'Copy this draft or try again when the target is back.';
      };
      active = { draft: saved, focus: () => proposal.focus(), afterSend: update, stop() {} };
      update();
      fill(root, object ? null : areaBar(), h('div', { class: 'app ow ow-home' }, object ? crumbs(object) : null,
        h('section', { class: 'ow-missing' }, title, notice, proposal,
          h('div', { class: 'ow-row' }, h('a', { class: 'btn', href: base }, 'Game objects'), retry, discard))));
      title.focus();
    } else if (object) detail(catalog, object, view, params, initial, refocus);
    else gallery(catalog, params.get('type'), Boolean(id));
  }
  return { open, close, cover, stopCovers, artGuide, draftsButton, reconnect };
};
