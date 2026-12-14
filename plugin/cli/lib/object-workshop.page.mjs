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
  /** An agent can create a compound object even if this game has no runs or recipes yet. */
  function newObject(items) {
    if (request.busy) return;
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
        const error = await host.ask(brief);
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
      items.length ? h('label', null, 'Reference object', reference) : null);
    sheet.append(K.sheetHead({ id: 'ow-new-title', title: 'New game object', close: () => sheet.close() }),
      body, h('div', { class: 'sheet-foot' }, status, send));
    sheet.addEventListener('close', () => sheet.remove());
    root.querySelector('.ow').append(sheet);
    ready();
    sheet.showModal();
  }
  function gallery(catalog, type, missing) {
    const items = catalog.objects;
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
          h('button', { type: 'button', class: 'btn btn-primary', on: { click: () => newObject(items) } }, ic('plus', 16), 'New object'))),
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
        cover(o, true), h('b', { text: o.name }), h('em', { text: [o.views.length + ' ' + plural(o.views.length, 'view'), o.properties.length + ' ' + plural(o.properties.length, 'property', 'properties')].join(' · ') }))));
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
  function media(stage, actions, view, selection, update, params, noteOnPose) {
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
        if (still?.modelJoint) selection.target += (selection.target ? ' · ' : '') + 'joint ' + still.modelJoint;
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
    const invalid = () => fill(stage, empty('Preview unavailable', 'Check the image and the declared grid size.'));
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
    };
    img.src = view.src;
    return {
      stop() { img.onload = img.onerror = null; player?.stop(); art?.stop(); },
      pause() { if (player) player.seek(selection.index); },
    };
  }

  /** Keep a proposal with its target. Inspecting a second view cannot silently retarget a note or change. */
  function detail(catalog, o, requested, params) {
    const requestedInstance = params.get('instance');
    const instance = requestedInstance && (o.entity === requestedInstance || (!o.entity && o.id === requestedInstance)
      || o.instances?.includes(requestedInstance)) ? requestedInstance : null;
    const key = JSON.stringify([o.id, instance]);
    const version = JSON.stringify(o);
    if (drafts.get(key)?.version !== version) drafts.set(key, {
      version, views: new Map(), view: '',
    });
    const state = drafts.get(key);
    const view = o.views.find((v) => v.id === (requested || state.view)) || o.views[0];
    state.view = view?.id || '';
    if (!state.views.has(state.view)) state.views.set(state.view, {
      values: new Map(), note: '', pinned: null, tab: 'details', stage: null, status: '', error: false, busy: false,
      selection: { index: 0, rate: 1, onion: false, target: '' },
    });
    const draft = state.views.get(state.view);
    const selection = draft.selection;
    const related = o.related.map((id) => catalog.objects.find((other) => other.id === id)).filter(Boolean);
    const returning = host.returning?.(o);
    const editor = h('button', { type: 'button', class: 'btn', on: { click: () => host.editor(o) } },
      ic(returning ? 'left' : 'gamepad', 16), returning ? 'Return to Editor' : 'Open in Editor');
    const tabs = h('nav', { class: 'ow-views', 'aria-label': o.name + ' views' }, o.views.map((v) => {
      const saved = state.views.get(v.id);
      const pending = v !== view && saved && (saved.note.trim() || saved.values.size);
      return h('a', { href: links(o.id, v.id) + (instance ? '?instance=' + encodeURIComponent(instance) : ''), 'aria-current': v === view ? 'page' : null, 'data-view': v.id,
        title: pending ? v.name + ' · Unsent draft' : v.name }, ic(viewIcon(v), 16), v.name,
        pending ? h('span', { class: 'ow-draft', 'aria-label': 'Unsent draft', text: '•' }) : null);
    }));
    const stage = h('div', { class: 'ow-stage' });
    const actions = h('div', { class: 'bn-actions ow-actions' });
    const title = h('div', { class: 'ow-block' },
      h('div', null, h('div', { class: 'ow-name', text: instance ? o.type + ' · ' + instance : o.type }), h('h1', { text: o.name })),
      o.description ? h('p', { text: o.description }) : null, actions);
    const connections = related.length ? h('div', { class: 'ow-block' }, h('h2', null, 'Related objects'),
      related.map((other) => h('a', { class: 'ow-related', href: links(other.id) }, cover(other, false),
        h('span', null, h('b', { text: other.name }), h('small', { text: other.type })), ic('right', 14)))) : null;
    const inspector = h('div', { class: 'ow-panel' }, title, o.properties.length ? properties(o, draft, changed) : null, connections);
    const log = o.stages.length > 0 ? history(o, view, draft, changed) : null;
    const side = h('aside', { class: 'ow-side', 'aria-label': 'Object inspector' });
    if (log && view) {
      const show = (tab) => {
        draft.tab = tab;
        inspector.hidden = tab !== 'details';
        log.hidden = tab !== 'history';
        overview.setAttribute('aria-pressed', String(!inspector.hidden));
        record.setAttribute('aria-pressed', String(!log.hidden));
      };
      const overview = h('button', { type: 'button', on: { click: () => show('details') } }, 'Details');
      const record = h('button', { type: 'button', on: { click: () => show('history') } }, ic('history', 15), 'History', h('span', { class: 'num', text: o.stages.length }));
      side.append(h('div', { class: 'ow-tabs' }, overview, record), inspector, log);
      show(draft.tab);
    } else side.append(inspector);
    const note = h('textarea', { rows: 1, maxlength: 600, placeholder: 'Ask about ' + o.name + '…', 'aria-label': 'Ask about ' + o.name,
      value: draft.note, on: { input: () => {
        draft.note = note.value;
        if (!draft.note.trim()) draft.pinned = null;
        else if (view?.kind === 'model' || (view?.kind === 'sprite' && selection.target)) draft.pinned ??= selection.target;
        changed();
      }, focus: () => { preview?.pause?.(); render(); },
        keydown: (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send.click(); } } } });
    const send = h('button', { type: 'submit', class: 'btn btn-primary', 'aria-label': 'Ask agent' }, ic('send', 15), h('span', null, 'Ask agent'));
    const status = h('span', { class: 'ow-status', role: 'status' });
    const summary = h('div', { class: 'ow-summary' });
    const ask = h('form', { class: 'ow-ask' }, h('div', { class: 'ow-compose' }, ic('sparkle', 18), note), send, summary);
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
    const target = () => draft.pinned ?? selection.target;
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
      if (instance) lines.push('Editor instance ' + instance);
      if (view) lines.push('View ' + view.name + ' [' + view.id + ']' + (target() ? ' · ' + target() : ''));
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
      send.disabled = draft.busy || invalid || tooLong || (!count && !draft.note.trim());
      send.title = proposal;
      note.disabled = draft.busy;
      status.textContent = tooLong ? 'Shorten the request by ' + (proposal.length - 600) + ' characters.'
        : invalid ? 'Check the property values.' : draft.busy ? 'Sending…' : draft.status;
      status.classList.toggle('is-error', tooLong || invalid || draft.error);
      fill(summary, stage ? h('button', { type: 'button', class: 'btn btn-sm', title: 'Remove step from request', on: { click: () => {
        draft.stage = null;
        changed();
      } } }, 'Step ' + (draft.stage + 1), ic('x', 13)) : null,
        count ? h('span', { class: 'pill k-tgt' }, count + ' proposed ' + plural(count, 'change')) : null,
        (draft.note.trim() || count || stage) && view ? h('span', { class: 'ow-clip' },
          draft.pinned ? ic('pin', 14) : null, view.name + (target() ? ' · ' + target() : '')) : null,
        draft.pinned != null && view?.kind === 'sprite' && draft.pinned !== selection.target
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
        const error = await host.ask(text);
        draft.error = Boolean(error);
        draft.status = error || 'Sent to your agent';
        if (!error) {
          draft.note = '';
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
    if (view) {
      const tab = tabs.querySelector('[aria-current]');
      tabs.scrollLeft = Math.max(0, tab.offsetLeft - tabs.offsetLeft - 16);
      // A link seeds a new review. Back may restore the original link after the author moved
      // to a different pose, so keep the saved selection with an unfinished request.
      const unfinished = draft.note.trim() || draft.values.size || draft.stage != null;
      preview = media(stage, actions, view, selection, render, unfinished ? new URLSearchParams() : params, usePose);
    }
    render();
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
  return { open, close, cover, stopCovers };
};
