// The Workshop's game objects. Home mounts this function once and calls open for each route. All game-authored
// names, values and step descriptions stay text. Changes are proposed in a brief, never written into the game here.
export const objectWorkshop = function objectWorkshop(K, host) {
  'use strict';
  const { h, fill, ic, iconBtn, plural } = K;
  const { root, clip } = host;
  const base = '#/workshop/objects';
  const links = (id, view) => base + '/' + encodeURIComponent(id) + (view ? '/' + encodeURIComponent(view) : '');
  const viewIcon = (v) => ({ image: 'image', sprite: 'frames', model: 'cube', tiles: 'tiles' })[v.kind];
  const tools = host.artViewer();
  const colours = host.colourKit();
  // Keep the same selection, proposed values and unsent text across views and round trips to Studio or Editor.
  const drafts = new Map();
  let active = null;
  let query = '';
  let galleryY = 0;
  const request = { text: '', views: new Set(), link: '', fields: '', busy: false };
  function close() {
    if (active) {
      if (active.gallery) galleryY = root.scrollTop;
      active.stop();
      active = null;
      fill(root);
    }
  }
  function crumbs(o, type) {
    const part = (href, label) => h('a', { href, title: label, text: label });
    return h('nav', { class: 'ow-crumbs', 'aria-label': 'Breadcrumb' },
      part('#/workshop', 'Workshop'), ic('right', 13),
      o || type ? [part(base, 'Game objects'), ic('right', 13)] : null,
      o ? [part(base + '?type=' + encodeURIComponent(o.type), o.type), ic('right', 13)] : null,
      h('span', { 'aria-current': 'page', text: o ? o.name : type || 'Game objects' }));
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
  function artGuide(catalog, o, view, excluded = new Set(), remember) {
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
    const selected = () => chosen.filter(({ pin }) => !excluded.has(pin.digest)).map(({ pin }) =>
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
        const button = h('button', { type: 'button', class: 'ow-match', 'aria-pressed': String(!excluded.has(pin.digest)),
          title: 'Include ' + item.name + ' · ' + art.name + ' as a style reference', on: { click: () => {
            if (excluded.has(pin.digest)) excluded.delete(pin.digest);
            else excluded.add(pin.digest);
            remember?.();
            button.setAttribute('aria-pressed', String(!excluded.has(pin.digest)));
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
    const guide = artGuide(catalog);
    const sheet = h('dialog', { class: 'sheet sheet-sm ow-new', 'aria-labelledby': 'ow-new-title' });
    const subject = h('textarea', { class: 'ow-field', autofocus: true, maxlength: 600, value: request.text,
      placeholder: 'A forest courier with a running animation and a glide ability' });
    const properties = h('input', { class: 'ow-field', maxlength: 180, value: request.fields, placeholder: 'Speed, stamina, glide distance…' });
    const reference = h('select', null, h('option', { value: '', text: 'None' }),
      items.map((o) => h('option', { value: o.id, text: o.name + ' · ' + o.type, selected: request.link === o.id })));
    const status = h('span', { class: 'ow-status grow', role: 'status' });
    const send = h('button', { class: 'btn btn-primary', type: 'button', on: { click: sendBrief } }, ic('send', 16), 'Ask agent');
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
      send.title = brief;
      guide.update([request.text, ...request.views, request.link].join(' '));
      send.disabled = request.busy || !subject.value.trim() || brief.length > 600;
      status.classList.toggle('is-error', brief.length > 600);
      status.textContent = request.busy ? 'Sending…' : brief.length > 600 ? 'Shorten by ' + (brief.length - 600) + ' characters.' : '';
      return brief;
    }
    async function sendBrief() {
      const brief = ready();
      if (send.disabled) return;
      request.busy = true;
      ready();
      for (const input of body.querySelectorAll('textarea, input, button, select')) input.disabled = true;
      try {
        const error = await host.ask(brief, undefined, guide.selected());
        if (error) {
          status.textContent = error;
          status.classList.add('is-error');
        } else {
          request.text = request.fields = request.link = '';
          request.views.clear();
          sheet.close();
        }
      } catch {
        status.classList.add('is-error');
        status.textContent = 'Could not confirm delivery. Check requests before sending again.';
      } finally {
        request.busy = false;
        for (const input of body.querySelectorAll('textarea, input, button, select')) input.disabled = false;
        send.disabled = false;
      }
    }
    const body = h('div', { class: 'sheet-body', on: { input: ready } }, h('label', null, 'What should your agent build?', subject),
      h('div', null, h('h2', null, 'Views', h('span', { title: 'Leave this open for your agent to choose.' }, ' · Optional')), views),
      h('label', null, 'Properties to tune', properties),
      items.length ? h('label', null, 'Reference object', reference) : null, guide.el);
    sheet.append(K.sheetHead({ id: 'ow-new-title', title: 'New game object', close: () => sheet.close() }),
      body, h('div', { class: 'sheet-foot' }, status, send));
    sheet.addEventListener('close', () => sheet.remove());
    root.querySelector('.ow').append(sheet);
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
    const home = h('div', { class: 'app ow ow-home' }, crumbs(null, type),
      h('div', { class: 'ow-heading' },
        h('div', { class: 'ow-tools' }, h('h1', null, 'Game objects'), count),
        h('div', { class: 'ow-filters' }, items.length ? [h('label', { class: 'ow-search' }, ic('search', 16), search), choice] : null,
          h('button', { type: 'button', class: 'btn btn-primary', on: { click: () => newObject(catalog) } }, ic('plus', 16), 'New object'))),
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
      if (!items.length) return fill(grid, empty('No game objects yet', 'Choose New object to ask your agent for a character, level or tileset.',
        h('a', { class: 'btn', href: '#/workshop' }, 'Browse assets', ic('right', 14))));
      if (!found.length) return fill(grid, empty('No matching objects', '', h('button', { class: 'btn', type: 'button', on: { click: () => {
        search.value = query = '';
        if (type) location.hash = base;
        else draw();
      } } }, 'Clear filters')));
      fill(grid, found.map((o) => h('a', { class: 'ow-card', href: links(o.id), 'data-object': o.id, 'aria-label': o.name + ', ' + o.type },
        cover(o, true), h('b', { text: o.name }), h('em', { text: [o.views.length + ' ' + plural(o.views.length, 'view'),
          uses.has(o.id) ? 'Used in ' + uses.get(o.id) + ' ' + plural(uses.get(o.id), 'object') :
            o.properties.length + ' ' + plural(o.properties.length, 'property', 'properties')].join(' · ') }))));
    };
    search.addEventListener('input', () => { query = search.value; draw(); });
    choice.addEventListener('change', () => { root.scrollTop = 0; location.hash = base + (choice.value ? '?type=' + encodeURIComponent(choice.value) : ''); });
    draw();
    active = { gallery: true, stop: () => {} };
    fill(root, home);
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

  function motion(art, view, spec, selection, controls, update) {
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
      if (!painted) { paintStrip(sheet); painted = true; }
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
      if (paused.still) update();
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
      fill(stage, empty(view ? 'Preview unavailable' : 'No preview', view ? 'Ask your agent to check the source file.' : 'This object has no visual view.'));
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
      if (spec) player = motion(art, view, spec, selection, controls, update);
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
      mounted();
    };
    img.src = view.src;
    return {
      stop() { img.onload = img.onerror = null; player?.stop(); art?.stop(); },
      pause() { if (player) player.seek(selection.index); },
    };
  }

  // Scope affects only the projection. Keep every direct link navigable, including the uses being left alone.
  function connections(catalog, o, draft, changed, reveal) {
    const byId = new Map(catalog.objects.map((item) => [item.id, item]));
    const all = host.impact(catalog.objects, o.id);
    const direct = all.filter((row) => row.depth === 1).map((row) => byId.get(row.id));
    const inputs = o.uses || [];
    const related = o.related.filter((id) => !inputs.some((v) => v.object === id) && !direct.some((item) => item.id === id));
    const linked = direct.length || inputs.length || related.length;
    const panel = linked ? h('div', { class: 'ow-panel ow-links', tabindex: '-1', 'aria-label': 'Connections' }) : null;
    const placements = o.instances?.length || draft.scope.scope === 'instance' ? [o.entity ?? o.id, ...(o.instances || [])] : [];
    const number = (n, word) => n.toLocaleString('en-US') + ' ' + plural(n, word);
    const impactButton = h('button', { class: 'ow-impact', type: 'button', on: { click: reveal } });
    const option = (value, text) => h('option', { value, text });
    const select = h('select', { 'aria-label': 'Change scope' },
      option('all', 'All uses'),
      direct.length ? h('optgroup', { label: 'Used in' }, direct.map((item) => option('consumer:' + item.id, 'Only ' + item.name))) : null,
      placements.length ? h('optgroup', { label: 'Placements' }, placements.map((id) => option('instance:' + id, 'Placement · ' + id))) : null);
    select.value = draft.scope.scope === 'all' ? 'all' : draft.scope.scope + ':' + draft.scope.target;
    if (!select.value) {
      select.prepend(option('', 'Choose scope…'));
      select.value = '';
    }
    const controls = direct.length || placements.length || !select.value ? h('div', { class: 'ow-scope' },
      h('label', null, 'Scope', select), direct.length ? impactButton : null) : null;
    select.addEventListener('change', () => {
      if (select.value) {
        const [scope, ...rest] = select.value.split(':');
        draft.scope = scope === 'all' ? { scope } : { scope, target: rest.join(':') };
      }
      draw();
      changed();
    });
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
          card(item, subtitle),
          !row ? h('small', null, 'Outside scope') : [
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
      fill(panel,
        catalog.issues.length ? h('a', { class: 'ow-warning', href: base, text: 'Catalog issues · Check for missing links' }) : null,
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
      const ask = h('button', { class: 'btn btn-primary', type: 'button', on: { click: () => {
        if (insert(ask.title, true)) modal.close();
      } } }, ic('wand', 15), 'Draft request');
      const refresh = () => {
        const kept = choose('keep'), change = choose('change');
        count.textContent = kept.length + ' kept · ' + change.length + ' to revise · ' + (views.length - kept.length - change.length) + ' undecided';
        ask.disabled = !change.length;
        const names = (rows) => rows.map((v) => v.name + ' [' + v.id + ']').join(', ');
        ask.title = change.length ? 'Review the set for ' + o.name + '. Revise only ' + names(change) + '.' + (kept.length ? ' Keep ' + names(kept) + ' unchanged.' : '') : 'Mark a view for revision first';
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
          h('a', { href: links(o.id, v.id) + context, on: { click: () => modal.close() } }, v.name, ic('right', 12)),
          h('small', null, v.kind === 'sprite' ? v.frames + 'f · ' + v.fps + ' fps' : v.kind)), pick);
        const paint = () => {
          card.dataset.pick = picks.get(v.id) || '';
          for (const b of pick.children) b.setAttribute('aria-pressed', String(b.dataset.choice === card.dataset.pick));
        };
        for (const [choice, label] of [['keep', 'Keep'], ['change', 'Revise']]) {
          pick.append(h('button', { type: 'button', class: 'btn btn-sm', 'data-choice': choice,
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
  function detail(catalog, o, requested, params) {
    const requestedInstance = params.get('instance');
    const instance = requestedInstance && ((o.entity ?? o.id) === requestedInstance || o.instances?.includes(requestedInstance)) ? requestedInstance : null;
    const consumer = params.get('consumer');
    const key = JSON.stringify([o.id, requestedInstance, consumer]);
    const version = JSON.stringify(o);
    if (drafts.get(key)?.version !== version) drafts.set(key, {
      version, views: new Map(), view: '',
    });
    const state = drafts.get(key);
    const view = o.views.find((v) => v.id === (requested || state.view)) || o.views[0];
    state.view = view?.id || '';
    if (!state.views.has(state.view)) state.views.set(state.view, {
      values: new Map(), note: '', pinned: null, tab: 'details', stage: null, status: '', error: false, busy: false,
      scope: requestedInstance ? { scope: 'instance', target: requestedInstance } : consumer ? { scope: 'consumer', target: consumer } : { scope: 'all' },
      excluded: new Set(),
      selection: { index: 0, rate: 1, onion: false, target: '' },
    });
    const draft = state.views.get(state.view);
    const selection = draft.selection;
    const context = requestedInstance ? '?instance=' + encodeURIComponent(requestedInstance) : consumer ? '?consumer=' + encodeURIComponent(consumer) : '';
    const returning = host.returning?.(o);
    const editor = h('button', { type: 'button', class: 'btn', title: o.comparison ? 'Select Compare versions in Editor' : null, on: { click: () => host.editor(o) } },
      ic(returning ? 'left' : 'gamepad', 16), returning ? 'Return to Editor' : 'Open in Editor');
    const tabs = h('nav', { class: 'ow-views', 'aria-label': o.name + ' views' }, o.views.map((v) => {
      const saved = state.views.get(v.id);
      const pending = v !== view && saved && (saved.note.trim() || saved.values.size);
      return h('a', { href: links(o.id, v.id) + context, 'aria-current': v === view ? 'page' : null, 'data-view': v.id,
        title: pending ? v.name + ' · Unsent draft' : v.name }, ic(viewIcon(v), 16), v.name,
        pending ? h('span', { class: 'ow-draft', 'aria-label': 'Unsent draft', text: '•' }) : null);
    }));
    const stage = h('div', { class: 'ow-stage' });
    const actions = h('div', { class: 'bn-actions ow-actions' });
    const title = h('div', { class: 'ow-block' },
      h('div', null, h('div', { class: 'ow-name', text: instance ? o.type + ' · ' + instance : o.type }), h('h1', { text: o.name })),
      o.description ? h('p', { text: o.description }) : null, actions,
      o.comparison ? h('button', { class: 'ow-compare', type: 'button', on: { click: () => host.editor(o) } },
        ic('gamepad', 18), h('span', null, h('b', null, 'Compare in Editor'), h('small', { text: o.comparison.before + ' / ' + o.comparison.after })), ic('right', 14)) : null);
    const graph = connections(catalog, o, draft, changed, () => {
      show('connections');
      graph.panel.focus();
      if (matchMedia('(max-width:760px)').matches) side.scrollIntoView({ block: 'start' });
    });
    let guide = artGuide(catalog, o, view, draft.excluded);
    guide.update(draft.note);
    const pins = view ? artPins(catalog, o, view, () => {
      const fresh = artGuide(catalog, o, view, draft.excluded);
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
    const note = h('textarea', { rows: 1, maxlength: 600, placeholder: 'Ask about ' + o.name + '…', 'aria-label': 'Ask about ' + o.name,
      value: draft.note, on: { input: () => {
        draft.note = note.value;
        if (!draft.note.trim()) { draft.pinned = null; draft.set = false; }
        else if (view?.kind === 'model' || (view?.kind === 'sprite' && selection.target)) draft.pinned ??= selection.target;
        changed();
      }, focus: () => { preview?.pause?.(); render(); },
        keydown: (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send.click(); } } } });
    const send = h('button', { type: 'submit', class: 'btn btn-primary', 'aria-label': 'Ask agent' }, ic('send', 15), h('span', null, 'Ask agent'));
    const status = h('span', { class: 'ow-status', role: 'status' });
    const summary = h('div', { class: 'ow-summary' });
    function insert(text, set = false) {
      if (draft.busy) return false;
      const next = [note.value.trim(), text].filter(Boolean).join(' ');
      if (next.length > 600) {
        status.textContent = 'Shorten your draft before adding this direction.';
        return false;
      }
      if (set) draft.set = true;
      note.value = next;
      note.dispatchEvent(new Event('input'));
      requestAnimationFrame(() => note.focus());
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
    const ask = h('form', { class: 'ow-ask' }, h('div', { class: 'ow-context' }, graph.controls, guide.el),
      h('div', { class: 'ow-compose' }, ideas, note), send, summary);
    const collection = reviewSet(o, catalog, context, insert, () => preview?.pause?.());
    if (collection) tabs.prepend(collection);
    const overview = view ? h('section', { class: 'ow-media', 'aria-label': 'Preview' }, tabs, stage)
      : h('section', { class: 'ow-record', 'aria-label': 'Object history' }, log ? [h('h2', null, 'How it was made'), log] : title);
    const detail = h('div', { class: 'app ow ow-detail', 'data-object': o.id },
      h('div', { class: 'ow-bar' }, crumbs(o), editor), h('div', { class: 'ow-content' }, overview, side), ask);
    detail.addEventListener('keydown', (e) => {
      if (e.key === 'F2' && !e.defaultPrevented && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (view?.kind === 'model') usePose();
        else note.focus();
      }
    });
    let preview = null;
    const record = () => draft.stage == null ? null : o.stages[draft.stage];
    // Replaying a clip to check a note must not redirect the request to a different instant.
    const target = () => draft.set ? 'Review set' : draft.pinned ?? selection.target;
    function usePose() {
      if (draft.busy) return;
      if (document.activeElement === note) preview?.pause?.();
      else note.focus();
      if (draft.note.trim()) draft.pinned = selection.target;
      changed();
    }
    function brief() {
      const stage = record();
      const lines = ['Game object ' + o.name + ' [' + o.id + ']'];
      if (draft.scope.scope === 'instance') lines.push('Editor instance ' + draft.scope.target);
      if (view && !draft.set) lines.push('View ' + view.name + ' [' + view.id + ']' + (target() ? ' · ' + target() : ''));
      if (stage) lines.push('Step ' + (draft.stage + 1) + ' · ' + stage.name + (stage.run ? ' [' + stage.run + ']' : ''));
      if (draft.values.size) {
        lines.push('Proposed changes');
        for (const p of o.properties) if (draft.values.has(p.id)) lines.push(p.id + ' ' + JSON.stringify(p.value) + ' → ' + JSON.stringify(draft.values.get(p.id)));
      }
      if (draft.note.trim()) lines.push(draft.note.trim());
      // The same single-line brief as Ask agent in the asset browser.
      return lines.join(' · ').replace(/[\r\n\t]+/g, ' ');
    }
    function changed() {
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
      graph.select.disabled = draft.busy;
      send.disabled = draft.busy || !graph.select.value || invalid || tooLong || (!count && !draft.note.trim());
      send.title = proposal;
      note.disabled = draft.busy;
      status.textContent = !graph.select.value ? 'Selection unavailable. Choose a scope.'
        : tooLong ? 'Shorten the request by ' + (proposal.length - 600) + ' characters.'
        : invalid ? 'Check the property values.' : draft.busy ? 'Sending…' : draft.status;
      status.classList.toggle('is-error', !graph.select.value || tooLong || invalid || draft.error);
      fill(summary, stage ? h('button', { type: 'button', class: 'btn btn-sm', title: 'Remove step from request', on: { click: () => {
        draft.stage = null;
        changed();
      } } }, 'Step ' + (draft.stage + 1), ic('x', 13)) : null,
        count ? h('span', { class: 'pill k-tgt' }, count + ' proposed ' + plural(count, 'change')) : null,
        (draft.note.trim() || count || stage) && view ? h('span', { class: 'ow-clip' },
          draft.pinned && !draft.set ? ic('pin', 14) : null, draft.set ? 'Review set' : view.name + (target() ? ' · ' + target() : '')) : null,
        !draft.set && draft.pinned != null && view?.kind === 'sprite' && draft.pinned !== selection.target
          ? h('button', { type: 'button', class: 'btn btn-sm', disabled: draft.busy, on: { click: usePose } }, 'Use current frame') : null, status);
    }
    ask.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (draft.busy) return;
      preview?.pause?.();
      render();
      if (send.disabled) return;
      const text = brief();
      draft.busy = true;
      const values = new Map(draft.values);
      const stage = draft.stage;
      render();
      try {
        const scope = graph.controls || o.uses?.length ? { object: o.id, revision: catalog.revision, ...draft.scope } : undefined;
        const error = await host.ask(text, scope, guide.selected());
        draft.error = Boolean(error);
        draft.status = error || 'Sent to your agent';
        if (!error) {
          draft.note = '';
          draft.set = false;
          draft.pinned = null;
          if (draft.stage === stage) draft.stage = null;
          for (const [key, v] of values) if (draft.values.get(key) === v) draft.values.delete(key);
        }
      } catch {
        draft.error = true;
        draft.status = 'Could not confirm delivery. Check requests before sending again.';
      } finally {
        draft.busy = false;
        if (active?.draft === draft) active.afterSend();
      }
    });
    active = {
      draft, stop() { preview?.stop?.(); },
      afterSend() {
        note.value = draft.note;
        inspector.querySelector('.ow-properties')?.replaceWith(properties(o, draft, changed));
        render();
      },
    };
    fill(root, detail);
    root.scrollTop = 0;
    function mounted() {
      if (params.get('panel') === 'connections' && graph.panel && matchMedia('(max-width:760px)').matches) {
        requestAnimationFrame(() => {
          if (detail.isConnected && !graph.panel.hidden) side.scrollIntoView({ block: 'start' });
        });
      }
    }
    if (view) {
      const tab = tabs.querySelector('[aria-current]');
      tabs.scrollLeft = Math.max(0, tab.offsetLeft - tabs.offsetLeft - 16);
      // A link seeds a new review. Back may restore the original link after the author moved
      // to a different pose, so keep the saved selection with an unfinished request.
      const unfinished = draft.note.trim() || draft.values.size || draft.stage != null;
      preview = media(stage, actions, view, selection, render, unfinished ? new URLSearchParams() : params, usePose, mounted);
    }
    if (!view?.src || view.kind === 'model') mounted();
    render();
    // Only an opaque reference travels in the link. Load the latest matching revision in this project
    // and never submit it or replace a draft the user started while the reply was on its way.
    const fromNote = params.get('note');
    if (fromNote && !draft.note.trim()) {
      const request = new URLSearchParams({ note: fromNote, object: o.id });
      fetch('api/editor-note?' + request.toString(), { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' } })
        .then((res) => res.ok ? res.json() : null).catch(() => null).then((source) => {
          if (!note.isConnected || note.value || draft.busy) return;
          if (typeof source?.text !== 'string') { status.textContent = 'The Editor note changed. Open it again from Notes.'; return; }
          insert(source.text.length > 600 ? source.text.slice(0, 599) + '…' : source.text);
          if (source.text.length > 600) status.textContent = 'Long note shortened. Review the draft before sending.';
        });
    }
  }

  function open(catalog, path) {
    close();
    const [route, queryPart] = path.split('?');
    const params = new URLSearchParams(queryPart);
    const [id, view] = route.replace(/^\/workshop\/objects(?=\/|$)/, '').split('/').filter(Boolean).map(decodeURIComponent);
    const object = id && catalog.objects.find((o) => o.id === id);
    if (object) detail(catalog, object, view, params);
    else gallery(catalog, params.get('type'), Boolean(id));
  }
  return { open, close, cover, stopCovers, artGuide };
};
