// Runs before the game module in an opaque-origin frame. No editor state or filesystem bindings.
export function riverBridge() {
  const host = 'https://studio.invalid';
  // Only the fact of play crosses this boundary, never a key, coordinate or controller ID.
  const started = event => {
    if (event.isTrusted && !event.ctrlKey && !event.metaKey && event.key !== 'Tab') parent.postMessage('playing', host);
  };
  addEventListener('pointerdown', started, true);
  addEventListener('keydown', started, true);
  Object.defineProperty(window, 'River', { value: Object.freeze({
    postMessage(message) {
      if (typeof message === 'string' && message.length <= 8000000) parent.postMessage(message, host);
    },
  }) });
  addEventListener('message', event => {
    if (event.source !== parent || event.origin !== host || typeof event.data !== 'string') return;
    Reflect.get(window, 'river')?.send(event.data);
  });
}

// Only text and typed values from validated metadata enter the shell. The live player owns
// simulation and geometry. It never supplies controls, markup, output paths or save payloads.
export async function riverClient() {
  const el = id => document.getElementById(id);
  const input = id => {
    const node = el(id);
    if (node instanceof HTMLInputElement || node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement) return node;
    throw Error('Missing field');
  };
  const make = (tag, text = '') => {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  };
  const button = (label, click) => {
    const node = document.createElement('button');
    node.textContent = label;
    node.onclick = click;
    return node;
  };
  const pressed = (id, active) => el(id).setAttribute('aria-pressed', String(active));
  const disable = (id, disabled) => el(id).toggleAttribute('disabled', disabled);
  function status(text, error = false) {
    el('status').textContent = text;
    el('status').classList.remove('saved');
    el('status').classList.toggle('error', error);
  }
  const failure = error => status(String(error.message || error).slice(0, 320), true);
  async function host(action, data = {}) {
    const response = await fetch('/edit', { method: 'POST', body: JSON.stringify({ action, ...data }) });
    const value = await response.json();
    if (!response.ok) throw Error(value.error);
    return value;
  }
  const source = await host('describe');
  const { release, objects, editable, parent, credits } = source;
  let slots = {}, choicesFor, exportRevision, playPrompt = '';
  const registry = new Map();
  const creditMap = new Map();
  for (const object of objects) registry.set(object.id, object);
  for (const entry of [...release.credits, ...credits]) creditMap.set(entry.file, entry);
  const screen = el('player'), pointer = el('overlay');
  if (!(screen instanceof HTMLIFrameElement) || !(pointer instanceof HTMLCanvasElement)) return;
  const player = screen, overlay = pointer;
  const ctx = overlay.getContext('2d');
  const dialogs = { save: el('save'), credits: el('credits') };
  if (!(dialogs.save instanceof HTMLDialogElement) || !(dialogs.credits instanceof HTMLDialogElement)) return;
  const save = dialogs.save, about = dialogs.credits;
  const permission = el('remix');
  if (!(permission instanceof HTMLInputElement)) return;
  const checkbox = permission;
  let snapshot = source, selected = objects[0]?.id, ready = false, editing = false, busy = false;
  let muted = true, custom = false, features = {}, instance = '', seq = 0, mountTimeout;
  let generation = 0, searchGeneration = 0, scope = 'all', offset = 0, queryToken;
  let grid, brush = '', stroke, zoom = 1, lastPick = '', pickIndex = 0, resized = false;
  const pending = new Map();
  const build = source.sha256;
  const valueOf = (object, key) => Object.hasOwn(snapshot.design, object.id) && Object.hasOwn(snapshot.design[object.id], key)
    ? snapshot.design[object.id][key] : object.fields[key]?.value;
  // A player can rename a layer. Its label then follows the setting, as it does in the game.
  const labelOf = object => object.kind === 'levelLayer' && String(valueOf(object, 'name') ?? '').trim() || object.label;
  function modeStatus() {
    playPrompt = '';
    if (editing) return status('Select an object in the scene or the list.');
    // The game's goal can change in a remix. The SDK key equivalents stay the same.
    const hint = !Object.keys(snapshot.edits).length && source.hint;
    playPrompt = 'Keyboard · Arrows = D-pad · Space = A · X = B' + (hint ? '   ·   ' + hint : '');
    status(playPrompt);
  }
  function started() {
    if (!ready || editing || !playPrompt) return;
    if (el('status').textContent === playPrompt) status(Object.keys(snapshot.edits).length ? 'Playing your local edits.' : 'Playing offline');
    playPrompt = '';
  }

  function send(type, payload = {}) {
    const messageId = 'm' + (++seq);
    const packet = JSON.stringify({ sdkVersion: 1, instanceId: instance, buildId: build, messageId, type, payload });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(messageId);
        reject(Error('The game did not reply. Reload the preview to keep editing.'));
        el('retry').hidden = false;
      }, 5000);
      pending.set(messageId, { resolve, reject, timer });
      player.contentWindow.postMessage(packet, '*');
    });
  }

  // Keep device IDs and raw controller access out of community frames. The same input
  // messages as the handheld reach only the focused playing surface or game editor.
  const padCodes = ['ButtonA','ButtonB','ButtonX','ButtonY','ButtonL1','ButtonR1','ButtonL2','ButtonR2',
    '', '', '', '', 'ArrowUp','ArrowDown','ArrowLeft','ArrowRight'];
  let buttons = [], stickX = 0, stickY = 0, padIndex = -1;
  const drive = payload => player.contentWindow.postMessage(JSON.stringify({ sdkVersion: 1,
    instanceId: instance, buildId: build, messageId: 'i' + (++seq), type: 'input', payload }), '*');
  function releasePad() {
    if (padIndex >= 0 && ready) drive({ kind: 'reset' });
    padIndex = -1;
    buttons = [];
    stickX = stickY = 0;
  }
  function poll() {
    requestAnimationFrame(poll);
    if (!ready || editing && !custom || document.activeElement !== player || !document.hasFocus() || document.hidden) {
      releasePad();
      return;
    }
    let pad;
    try { pad = navigator.getGamepads().find(p => p?.connected && p.mapping === 'standard'); }
    catch { releasePad(); return; }
    if (!pad || pad.index !== padIndex) releasePad();
    if (!pad) return;
    padIndex = pad.index;
    padCodes.forEach((code, i) => {
      const down = !!pad.buttons[i]?.pressed;
      if (code && down !== !!buttons[i]) {
        if (down) started();
        drive({ kind: 'gamepad', code, down });
      }
      buttons[i] = down;
    });
    const axis = v => Math.abs(v) > .16 ? v : 0;
    const x = axis(pad.axes[0]), y = axis(pad.axes[1]);
    if (x !== stickX || y !== stickY) { started(); drive({ kind: 'gamepad', x, y }); }
    stickX = x;
    stickY = y;
  }
  window.addEventListener('blur', releasePad);
  requestAnimationFrame(poll);
  function controls() {
    const edit = editing && ready;
    el('toolbar').hidden = !ready;
    el('finder').hidden = el('inspector').hidden = !edit;
    el('undo').hidden = el('redo').hidden = el('split').hidden = !edit;
    el('modes').hidden = !ready || !editable;
    el('edit').hidden = !editable;
    el('working').hidden = el('export').hidden = !editable || !ready;
    el('custom').hidden = !edit || !features.gameEditor;
    el('camera').hidden = !edit || custom || !features.inspectCamera;
    el('custom').textContent = custom ? 'Close game editor' : 'Open game editor';
    overlay.hidden = !edit || custom;
    pressed('play', !editing);
    pressed('edit', editing);
    for (const id of ['play','edit','custom','restart','orient','working','export','about','sound']) disable(id, busy);
    disable('undo', busy || !edit || !snapshot.undo);
    disable('redo', busy || !edit || !snapshot.redo);
    disable('frame', !ready || !features.query);
    disable('sort', !ready || !features.query);
    el('fields').inert = busy || !edit;
    el('fields').hidden = !edit;
  }
  async function task(action) {
    if (busy) return;
    const trigger = document.activeElement?.closest('#toolbar button, #modes button, #custom');
    busy = true;
    controls();
    try { await action(); }
    catch (error) { failure(error); }
    finally {
      // A resize invalidates geometry even while the inspector is loading. Finish the
      // replacement query before exposing the controls, including on the first frame.
      while (ready && resized) {
        resized = false;
        await refresh().catch(failure);
      }
      busy = false;
      controls();
      if (document.activeElement === document.body && trigger instanceof HTMLButtonElement) {
        if (!trigger.disabled) trigger.focus({ preventScroll: true });
        else if (trigger.id === 'undo') el('redo').focus();
        else if (trigger.id === 'redo') el('undo').focus();
      }
    }
  }
  function launch(edit) {
    ready = false;
    resized = false;
    editing = editable && edit;
    custom = false;
    zoom = 1;
    instance = crypto.randomUUID();
    for (const request of pending.values()) { clearTimeout(request.timer); request.reject(Error('Preview closed.')); }
    pending.clear();
    clearTimeout(mountTimeout);
    generation++;
    searchGeneration++;
    grid = stroke = undefined;
    el('retry').hidden = el('intro').hidden = true;
    el('screen').hidden = false;
    status('Opening isolated preview…');
    controls();
    const inputPreference = matchMedia('(pointer: fine)').matches ? '&preferredInput=keyboard' : '';
    player.src = 'https://player.invalid/index.html?instanceId=' + instance + '&buildId=' + build + inputPreference;
    mountTimeout = setTimeout(() => {
      if (!ready) { status('The player did not start. Check the bundled SDK.', true); el('retry').hidden = false; }
    }, 10000);
  }
  window.addEventListener('message', event => {
    if (event.origin !== 'null' || event.source !== player.contentWindow ||
        typeof event.data !== 'string' || event.data.length > 8000000 || !instance) return;
    if (event.data === 'playing') return started();
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    if (msg?.sdkVersion !== 1 || msg.instanceId !== instance || msg.buildId !== build ||
        typeof msg.messageId !== 'string' || !msg.payload || typeof msg.payload !== 'object') return;
    const p = msg.payload;
    if (msg.type === 'result') {
      const request = pending.get(msg.replyTo);
      if (!request) return;
      clearTimeout(request.timer);
      pending.delete(msg.replyTo);
      if (p.ok === true) request.resolve(p);
      else request.reject(Error(typeof p.error === 'string' ? p.error : 'The game declined this change.'));
    } else if (msg.type === 'ready' && !ready && !busy) {
      task(async () => {
        features = p;
        const init = await send('init', { frame: { top: 0, bottom: 0, reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches },
          muted, mode: editing ? 'edit' : 'play', paused: false, edits: snapshot.design });
        clearTimeout(mountTimeout);
        ready = true;
        controls();
        setGrid(init.objects);
        await refresh();
        if (!editing) player.focus();
        else el('search').focus({ preventScroll: true });
        modeStatus();
      });
    } else if (msg.type === 'proposal' && custom && editing && ready && !save.open && !about.open &&
        registry.has(p.id) && p.before && p.changes) {
      task(() => change('apply', { id: p.id, changes: p.changes, before: p.before }));
    }
  });

  async function change(action, data = {}) {
    if (!ready || !editing || !editable) return;
    const revision = snapshot.revision;
    queryToken = undefined;
    const { token, transaction } = await host(action, { ...data, revision }).catch(error => {
      inspector();
      throw error;
    });
    const { id } = transaction;
    let result;
    try { result = await send('apply', transaction); }
    catch (error) {
      inspector();
      if (!el('retry').hidden) launch(true);
      throw error;
    }
    try {
      snapshot = await host('commit', { token, revision, before: result.before, changes: result.changes });
    } catch (error) {
      snapshot = await host('describe');
      launch(true);
      throw error;
    }
    if (id !== selected) brush = '';
    selected = id;
    suggestTitle();
    setGrid(result.objects);
    await refresh();
    status((action === 'undo' ? 'Undid changes to ' : action === 'redo' ? 'Redid changes to ' : 'Updated ') +
      labelOf(registry.get(id)) + ' · ' + Object.values(snapshot.edits).reduce((n, fields) => n + Object.keys(fields).length, 0) + ' changed');
  }
  function setGrid(list) {
    const v = Array.isArray(list) && list.find(o => o?.id === selected)?.level?.grid;
    grid = v && [v.left, v.top, v.dx, v.dy].every(Number.isFinite) && v.dx > 0 && v.dy > 0 ? v : undefined;
    draw();
  }
  async function refresh() {
    const epoch = ++generation;
    queryToken = undefined;
    if (!editing) return;
    if (ready && editing && !custom && selected) {
      await send('highlight', { id: selected });
      if (registry.get(selected)?.kind === 'levelLayer') {
        const list = await send('list');
        if (epoch !== generation) return;
        setGrid(list.objects);
      } else grid = undefined;
    }
    if (epoch !== generation) return;
    if (editing && selected && selected !== choicesFor) {
      const choices = await host('choices', { id: selected });
      if (epoch !== generation) return;
      choicesFor = selected;
      slots = choices;
    }
    inspector();
    draw();
    await search();
  }
  async function search(page = false) {
    const ticket = ++searchGeneration, epoch = generation;
    const text = input('search').value, kind = input('kind').value, sort = input('sort').value;
    const request = { text, kind, sort, scope, offset, limit: 50 };
    let result;
    try {
      result = ready && features.query
        ? await send('query', page && queryToken ? { token: queryToken, offset, limit: 50 } : request)
        : await host('search', request);
    } catch (error) {
      if (ticket === searchGeneration && epoch === generation) {
        if (page && queryToken) { queryToken = undefined; return search(); }
        failure(error);
      }
      return;
    }
    if (ticket !== searchGeneration || epoch !== generation) return;
    if (!Array.isArray(result.items) || !Number.isInteger(result.total) || result.total < 0 || result.total > 5000) return;
    if (offset && offset >= result.total) { offset = 0; return search(); }
    queryToken = typeof result.token === 'string' ? result.token : undefined;
    const list = el('objects');
    const scroll = list.scrollTop;
    const focused = list.contains(document.activeElement);
    list.replaceChildren();
    el('count').textContent = result.total;
    for (const item of result.items.slice(0, 50)) {
      const object = registry.get(item?.id);
      if (!object) continue;
      const row = button(labelOf(object), event => select(object.id, event.detail === 0));
      const subtitle = [object.kind, object.id, item.visible === true ? '●' : ''].filter(Boolean).join(' · ');
      row.append(make('small', subtitle));
      row.setAttribute('aria-pressed', String(selected === object.id));
      list.append(row);
      if (focused && selected === object.id) row.focus({ preventScroll: true });
    }
    if (!list.childElementCount) list.append(make('p', objects.length ? 'No matches. Try All or clear the filters.' : 'This game has no public controls.'));
    list.scrollTop = page ? 0 : scroll;
    el('pager').hidden = result.total <= 50;
    disable('prev', !offset);
    disable('next', offset + 50 >= result.total);
    pressed('all', scope === 'all');
    pressed('frame', scope === 'frame');
  }
  function select(id, withKeyboard = false) {
    if (busy || !registry.has(id)) return;
    if (id !== selected) {
      brush = '';
      status('Editing ' + labelOf(registry.get(id)));
    }
    selected = id;
    stroke = grid = undefined;
    refresh().then(() => {
      if (withKeyboard && id === selected && el('objects').contains(document.activeElement)) {
        const first = el('fields').querySelector('input:not([type=range]),select,button:not(.row button)');
        if (first instanceof HTMLElement) first.focus();
      }
    }).catch(failure);
  }

  function fieldControl(object, key, field) {
    const value = valueOf(object, key);
    const name = field.label || key;
    const row = make('div');
    const changed = Object.hasOwn(snapshot.edits, object.id) && Object.hasOwn(snapshot.edits[object.id], key);
    row.className = 'control' + (changed ? ' changed' : '');
    const label = make('div');
    label.className = 'row';
    const fieldId = 'field-' + object.id + ':' + key;
    const apply = async next => {
      const active = document.activeElement;
      const returnTo = row.contains(active) && active.id;
      await task(() => change('apply', {
        id: object.id, changes: { [key]: next }, ...(field.asset && { asset: next }),
      }));
      if (returnTo && document.activeElement === document.body) el(returnTo)?.focus({ preventScroll: true });
    };
    const reset = button('Reset', () => apply(field.value));
    reset.disabled = value === field.value;
    reset.title = 'Reset ' + name + ' to its original default';
    label.append(make('strong', name + (field.unit ? ' · ' + field.unit : '')), reset);
    row.append(label);
    if (field.asset || field.type === 'enum') {
      const control = document.createElement('select');
      control.id = fieldId;
      control.ariaLabel = name;
      if (field.asset) {
        control.add(new Option('Built-in', ''));
        const choices = new Set([value, field.value, release.design[object.id]?.[key],
          ...(slots[key] ?? []).map(i => credits[i].file)]);
        for (const path of choices) {
          const credit = creditMap.get(path);
          if (credit) control.add(new Option(credit.title + ' · ' + credit.creator, path));
        }
        const active = creditMap.get(value);
        row.append(make('small', active ? active.title + ' · ' + active.license : control.length === 1
          ? 'Open with a compatible asset feed to add ' + field.asset.kind + ' files.' : field.asset.kind));
      } else for (const option of field.options) control.add(new Option(option, option));
      control.value = value;
      control.onchange = () => apply(control.value);
      row.append(control);
    } else {
      const control = document.createElement('input');
      control.id = fieldId;
      const numeric = field.type === 'number', toggle = field.type === 'boolean';
      control.type = toggle ? 'checkbox' : field.type;
      control.ariaLabel = name;
      control.value = String(value);
      if (toggle) control.checked = value;
      if (field.type === 'text') control.maxLength = Math.min(field.max ?? 250, 1000000);
      const fields = make('div');
      fields.className = 'row';
      const hint = make('small');
      let range = '';
      if (numeric) {
        if (field.min != null) control.min = String(field.min);
        if (field.max != null) control.max = String(field.max);
        control.step = String(field.step ?? 'any');
        range = [field.min != null && field.max != null ? field.min + '–' + field.max :
          field.min != null ? 'Minimum ' + field.min : field.max != null ? 'Maximum ' + field.max : 'Number',
          field.step != null && (field.step === 1 ? 'whole numbers' : 'step ' + field.step)].filter(Boolean).join(' · ');
        hint.textContent = range;
        hint.id = fieldId + '-range';
        hint.className = 'range';
        hint.setAttribute('aria-live', 'polite');
        control.setAttribute('aria-describedby', hint.id);
        if (field.min != null && field.max != null) {
          const slider = control.cloneNode();
          if (slider instanceof HTMLInputElement) {
            slider.id = fieldId + '-slider';
            slider.type = 'range';
            slider.oninput = () => { control.value = slider.value; };
            slider.onchange = () => apply(slider.valueAsNumber);
            fields.append(slider);
          }
        }
      }
      const clear = () => {
        control.removeAttribute('aria-invalid');
        hint.classList.remove('problem');
        hint.textContent = range;
      };
      const commit = () => {
        if (numeric && (!Number.isFinite(control.valueAsNumber) || !control.validity.valid)) {
          control.setAttribute('aria-invalid', 'true');
          hint.classList.add('problem');
          hint.textContent = 'Use ' + range + '. Kept ' + value + '.';
          if (document.activeElement === control) control.select();
          else control.value = String(value);
          return false;
        }
        clear();
        const next = toggle ? control.checked : numeric ? control.valueAsNumber : control.value;
        if (value === next) return true;
        if (busy) return false;
        return apply(next).then(() => valueOf(object, key) === next);
      };
      control.oninput = clear;
      control.onchange = commit;
      control.onkeydown = event => {
        if (event.isComposing || toggle || (!numeric && field.type !== 'text')) return;
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
          event.preventDefault();
          event.stopPropagation();
          Promise.resolve(commit()).then(ok => { if (ok) el('working').click(); });
        }
        if (event.key === 'Enter') { event.preventDefault(); commit(); }
        if (event.key === 'Escape') { event.preventDefault(); control.value = String(value); clear(); control.select(); }
      };
      fields.append(control);
      row.append(fields);
      if (numeric) row.append(hint);
    }
    if (typeof field.help === 'string') row.append(make('small', field.help));
    return row;
  }

  function inspector() {
    const details = el('details'), fields = el('fields');
    details.replaceChildren();
    const scroll = el('inspector').scrollTop;
    fields.replaceChildren();
    const object = registry.get(selected);
    if (!object) {
      details.append(make('p', 'The creator has shared a playable release without editable objects.'));
      return;
    }
    details.append(make('small', object.kind || 'Object'), make('h3', labelOf(object)), make('small', object.id));
    if (typeof object.description === 'string') details.append(make('p', object.description));
    if (!editing || !ready) {
      details.append(make('p', editable ? 'Choose Edit to try changes in a local copy.' : 'Open for play only.'));
      return;
    }
    const layer = object.kind === 'levelLayer';
    const locked = layer && valueOf(object, 'locked') === true;
    for (const tool of object.tools ?? []) {
      if (!features.tool || locked) break;
      fields.append(button(tool.label, () => task(async () => {
        const proposal = await send('tool', { id: selected, tool: tool.id });
        if (proposal.id !== object.id || !proposal.before || !proposal.changes) throw Error('Unexpected tool proposal.');
        await change('apply', { id: object.id, changes: proposal.changes, before: proposal.before });
      })));
    }
    if (layer && grid && Array.isArray(object.level?.tiles) && object.level.tiles.length && !locked) {
      const palette = document.createElement('select');
      palette.ariaLabel = 'Paint tiles';
      palette.add(new Option('Pick objects', ''));
      palette.add(new Option('Erase tiles', '.'));
      for (const tile of object.level.tiles) palette.add(new Option('Paint · ' + tile.label, tile.code));
      palette.value = brush;
      palette.onchange = () => { brush = palette.value; draw(); };
      fields.append(palette, make('small', 'Choose a brush and drag in the scene. Undo removes one stroke.'));
    }
    for (const [key, field] of Object.entries(object.fields)) {
      if (locked && key !== 'locked') continue;
      if (layer && grid && /^row\d+$/.test(key)) continue;
      fields.append(fieldControl(object, key, field));
    }
    el('inspector').scrollTop = scroll;
  }

  // A brush stroke can touch several rows, but it commits through one proposal.
  function draw() {
    overlay.width = overlay.clientWidth;
    overlay.height = overlay.clientHeight;
    const object = registry.get(selected);
    if (!grid || !brush || !object || valueOf(object, 'locked') === true) return;
    // The release reader has checked the size of the level. A long one is mostly out of view.
    const { width, height } = object.level;
    const { left, top, dx, dy } = grid;
    const columns = [Math.max(0, Math.floor(-left / dx)), Math.min(width, Math.ceil((1 - left) / dx))];
    const rows = [Math.max(0, Math.floor(-top / dy)), Math.min(height, Math.ceil((1 - top) / dy))];
    ctx.strokeStyle = 'rgba(230,250,255,.33)';
    ctx.fillStyle = 'rgba(146,239,212,.60)';
    for (let i = rows[0]; i < rows[1]; i++) {
      const key = 'row' + i;
      for (let j = columns[0]; j < columns[1]; j++) {
        const x = (left + j * dx) * overlay.width, y = (top + i * dy) * overlay.height;
        const w = dx * overlay.width, h = dy * overlay.height;
        ctx.strokeRect(x, y, w, h);
        if (stroke?.[key] && stroke[key][j] !== valueOf(object, key)[j]) ctx.fillRect(x, y, w, h);
      }
    }
  }
  function paint(e) {
    if (!grid || !stroke) return;
    const col = Math.floor((e.offsetX / overlay.clientWidth - grid.left) / grid.dx);
    const row = Math.floor((e.offsetY / overlay.clientHeight - grid.top) / grid.dy);
    const object = registry.get(selected);
    if (col < 0 || col >= object.level.width || row < 0 || row >= object.level.height) return;
    const key = 'row' + row;
    const text = stroke[key] ?? valueOf(object, key);
    if (typeof text !== 'string') return;
    stroke[key] = text.slice(0, col) + brush + text.slice(col + 1);
    draw();
  }
  overlay.onpointerdown = event => {
    if (busy || !event.isPrimary || event.button !== 0) return;
    if (brush && grid && valueOf(registry.get(selected), 'locked') !== true) {
      overlay.setPointerCapture(event.pointerId);
      stroke = {};
      paint(event);
      return;
    }
    const point = { x: event.offsetX, y: event.offsetY };
    const ticket = ++generation;
    send('pick', point).then(result => {
      if (ticket !== generation || !Array.isArray(result.hits)) return;
      const ids = [...new Set(result.hits.map(hit => hit?.id).filter(id => registry.has(id)))];
      if (!ids.length) { status('No object here. Browse All to see off-screen objects.'); return; }
      const key = ids.join('/') + ':' + Math.round(point.x / 5) + ',' + Math.round(point.y / 5);
      pickIndex = key === lastPick ? (pickIndex + 1) % ids.length : 0;
      lastPick = key;
      select(ids[pickIndex]);
    }).catch(failure);
  };
  overlay.onpointermove = e => { if (e.isPrimary) paint(e); };
  overlay.onpointercancel = () => { stroke = undefined; draw(); };
  overlay.onpointerup = e => {
    if (!stroke || !e.isPrimary) return;
    const changes = stroke;
    stroke = undefined;
    draw();
    if (Object.keys(changes).length) task(() => change('apply', { id: selected, changes }));
  };

  async function mode(edit) {
    if (editing === edit) return;
    generation++;
    await send('mode', { mode: edit ? 'edit' : 'play', rememberInspection: true });
    editing = edit;
    custom = false;
    controls();
    await refresh();
    modeStatus();
    if (!edit) player.focus();
  }
  el('play').onclick = () => task(() => mode(false));
  el('edit').onclick = () => task(() => mode(true));
  el('custom').onclick = () => task(async () => {
    await send('gameEditor', { active: !custom });
    custom = !custom;
    await refresh();
    if (custom) player.focus();
  });
  el('sound').onclick = () => task(async () => {
    await send('mute', { muted: !muted });
    muted = !muted;
    pressed('sound', !muted);
    el('sound').textContent = muted ? 'Sound off' : 'Sound on';
    if (!editing) player.focus();
  });
  el('restart').onclick = () => task(async () => {
    await send('restart');
    custom = false;
    zoom = 1;
    await send('restore', { edits: snapshot.design });
    await refresh();
    modeStatus();
    if (!editing) player.focus();
  });
  el('orient').onclick = () => {
    el('screen').classList.toggle('landscape');
    if (ready && (!editing || custom)) player.focus();
  };
  new ResizeObserver(() => {
    if (ready) {
      generation++;
      grid = stroke = undefined;
      draw();
      if (busy) resized = true;
      else task(refresh);
    }
  }).observe(player);
  for (const [id, dx, dy] of [['left', -.25, 0], ['right', .25, 0], ['up', 0, -.25], ['down', 0, .25],
    ['plus', 0, 0], ['minus', 0, 0], ['reset', 0, 0]]) {
    el(id).onclick = () => task(async () => {
      generation++;
      const next = id === 'plus' ? zoom * 1.25 : id === 'minus' ? zoom / 1.25 : zoom;
      const result = await send('camera', id === 'reset' ? { action: 'reset' } :
        { action: 'move', dx, dy, zoom: Math.min(4, Math.max(.1, next)) });
      zoom = Number.isFinite(result.zoom) ? result.zoom : 1;
      await refresh();
    });
  }
  for (const action of ['undo', 'redo']) el(action).onclick = () => task(() => change(action));
  window.addEventListener('keydown', e => {
    if (save.open || about.open) return;
    if (editable && ready && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      el('working').click();
      return;
    }
    if (e.target instanceof HTMLInputElement) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      el(e.shiftKey ? 'redo' : 'undo').click();
    }
  });
  for (const name of ['all','frame']) el(name).onclick = () => { scope = name; offset = 0; search(); };
  for (const key of ['kind', 'sort', 'search']) el(key).oninput = () => { offset = 0; search(); };
  el('search').onkeydown = async event => {
    if (event.isComposing || event.key !== 'Enter' || busy) return;
    event.preventDefault();
    await search();
    const match = el('objects').querySelector('button');
    if (match) match.focus();
  };
  for (const key of ['next','prev']) el(key).onclick = () => { offset += key === 'next' ? 50 : -50; search(true); };
  const kinds = el('kind');
  if (kinds instanceof HTMLSelectElement) {
    for (const object of objects) if (object.kind && ![...kinds.options].some(o => o.value === object.kind))
      kinds.add(new Option(object.kind, object.kind));
  }

  const access = !release.remix ? 'Remixing is off, even with --own. Open an editable copy to make changes.' :
    parent ? 'Remix from ' + parent.creator + ' · Save a new game with its own ID. The original stays intact.' :
    editable ? 'Save a higher version with the same ID. Your original file stays intact.' :
    'To update your own edition, reopen with --own. To remix, supply the matching creator feed with --feed and its HTTPS address with --url. The feed must also allow remixing.';
  // An export includes every inherited credit and only the new assets still selected in the design.
  function draftCredits() {
    const included = new Set(release.credits.map(item => item.file));
    for (const [id, changes] of Object.entries(snapshot.edits)) for (const [key, value] of Object.entries(changes)) {
      if (registry.get(id).fields[key].asset) included.add(value);
    }
    return [...creditMap.values()].filter(item => included.has(item.file));
  }
  function assetCredits(id, items) {
    const list = el(id);
    list.hidden = !items.length;
    list.toggleAttribute('open', id === 'embedded' && items.length === 1);
    list.replaceChildren(make('summary', 'Asset credits · ' + items.length));
    for (const item of items) {
      const row = make('div');
      row.append(make('strong', item.title), ' · ' + item.kind + '\nBy ' + item.creator +
        '\nLicense · ' + item.license + '\nSource feed · ' + item.feed);
      list.append(row);
    }
    list.append(make('small', 'Publishers supplied the credits and licenses.'));
  }
  function sources() {
    const list = el('sources');
    list.replaceChildren();
    const line = (title, text, digest) => {
      const block = make('div');
      block.append(make('strong', title), make('p', text), make('small', digest));
      list.append(block);
    };
    line(release.title + ' · v' + release.version, access, build);
    if (release.license) line(release.lineage.length ? 'Inherited license' : 'License', release.license, '');
    for (const item of release.lineage) line(item.title + ' · v' + item.version, item.creator + ' · ' + item.feed, item.sha256);
    for (const item of draftCredits())
      line(item.title + ' · ' + item.kind, [item.creator, item.license, item.feed].join(' · '), item.sha256);
  }
  el('about').onclick = () => { sources(); about.showModal(); };
  el('close').onclick = () => about.close();
  let working = false, writing = false, customTitle = false, customId = false, cover;
  const title = input('newTitle'), slug = input('slug'), version = input('version');
  const fallback = release.id.slice(0, 57).replace(/-$/, '') + '-remix';
  const titleField = objects.find(object => object.fields.title?.type === 'text' &&
    /^edition title$/i.test(object.fields.title.label));
  function suggestId() {
    if (customId) return;
    const id = title.value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').slice(0, 63).replace(/^-|-$/g, '');
    slug.value = !parent ? release.id : !id || id === release.id ? fallback : id;
  }
  function suggestTitle() {
    const edition = titleField && Object.hasOwn(snapshot.edits, titleField.id) &&
      Object.hasOwn(snapshot.edits[titleField.id], 'title') && valueOf(titleField, 'title').trim();
    const name = edition || release.title + (parent ? ' Remix' : '');
    if (!customTitle) {
      title.value = name.slice(0, 160);
      suggestId();
    }
    el('title').textContent = edition || release.title;
    el('subtitle').textContent = !editable ? 'PixelRiver / Offline player' :
      parent && edition ? 'Remix of ' + release.title : 'PixelRiver / Offline editor';
  }
  title.oninput = () => { customTitle = true; suggestId(); };
  slug.oninput = () => { customId = true; };
  disable('slug', !parent);
  version.value = String(parent ? 1 : release.version + 1);
  version.setAttribute('min', version.value);
  if (!parent) {
    input('newDescription').value = source.description ?? '';
    input('newHint').value = source.hint ?? '';
  }
  checkbox.checked = !parent && release.remix;
  const preview = el('art');
  if (!(preview instanceof HTMLCanvasElement)) return;
  const art = preview;
  // Take the scene before the dialog opens. No play progress, inspection outlines,
  // editor grid or desktop chrome belongs in a public cover.
  async function sceneCover() {
    if (!editing || custom || !features.cleanPreview) return;
    const token = 'capture' + (++seq);
    try {
      const clean = await send('cleanPreview', { token, active: true });
      if (!clean.active) return;
      el('screen').classList.add('capturing');
      const response = await fetch('/preview', { method: 'POST' });
      if (!response.ok) return;
      const bitmap = await createImageBitmap(await response.blob());
      const scale = Math.min(1, 960 / Math.max(bitmap.width, bitmap.height));
      art.width = Math.round(bitmap.width * scale);
      art.height = Math.round(bitmap.height * scale);
      art.getContext('2d').drawImage(bitmap, 0, 0, art.width, art.height);
      bitmap.close();
      const data = art.toDataURL('image/webp', .92);
      if (data.startsWith('data:image/webp;base64,') && data.length <= 800000) return data.split(',')[1];
    } finally {
      el('screen').classList.remove('capturing');
      await send('cleanPreview', { token, active: false }).catch(() => {});
    }
  }
  const form = el('form');
  if (!(form instanceof HTMLFormElement)) return;
  function outputs() {
    const stem = slug.value + '-' + version.value;
    const kind = checkbox.checked ? 'Remixable' : 'Play-only';
    el('write').textContent = working ? 'Save editable copy' : 'Export ' + kind.toLowerCase() + ' copy';
    el('format').textContent = kind;
    el('localFile').textContent = stem + '.working.river';
    el('outputFile').textContent = source.out || stem + '.river';
    el('local').classList.toggle('chosen', working);
    el('publish').classList.toggle('chosen', !working);
    el('destination').classList.toggle('warning', !working && !checkbox.checked);
    el('destination').textContent = working
      ? 'Keep this editable copy private. Reopen it with --own to continue your edition offline.'
      : checkbox.checked ? 'Android opens the file for play only. To remix, follow a feed that also allows it. Update your own edition on desktop with --own.'
      : 'You won’t be able to edit this export, even with --own. Keep an editable copy for future changes.';
    el('feedback').textContent = '';
  }
  form.oninput = outputs;
  function openFileDialog(local) {
    return task(async () => {
      working = local;
      exportRevision = snapshot.revision;
      cover = await sceneCover().catch(() => undefined);
      art.hidden = !cover;
      el('summary').textContent = (cover ? 'New cover from your scene. ' : 'Keeping the existing cover. ') +
        (parent ? 'Remix of ' + parent.title + ' by ' + parent.creator + '. ' : '') +
        'Includes design and credits. Progress stays private.';
      assetCredits('saveCredits', draftCredits());
      el('saveTitle').textContent = working ? 'Save editable copy' : 'Export a game';
      el('permissions').hidden = working;
      outputs();
      save.showModal();
      if (title instanceof HTMLInputElement) title.select();
    });
  }
  el('working').onclick = () => openFileDialog(true);
  el('export').onclick = () => openFileDialog(false);
  el('cancel').onclick = () => save.close();
  save.oncancel = event => { if (writing) event.preventDefault(); };
  save.onclose = () => (editing ? el(working ? 'working' : 'export') : player).focus();
  about.onclose = () => { if (ready && !editing) player.focus(); };
  form.onsubmit = async event => {
    event.preventDefault();
    if (writing) return;
    writing = form.inert = true;
    try {
      const result = await host('export', { revision: exportRevision, working, title: title.value.trim(),
        description: input('newDescription').value.trim(), playHint: input('newHint').value.trim(),
        id: slug.value, version: Number(version.value), remix: checkbox.checked, cover });
      status((working ? '✓ Editable copy saved' : checkbox.checked ? '✓ Remixable copy exported' : '✓ Play-only copy exported') +
        ' · ' + result.path);
      el('status').classList.add('saved');
      save.close();
    } catch (error) {
      form.inert = false;
      el('feedback').textContent = error.message;
      if (version instanceof HTMLInputElement && error.message.includes('higher version')) {
        version.focus();
        version.select();
      } else title.focus();
    } finally { writing = form.inert = false; }
  };

  suggestTitle();
  el('name').textContent = release.title;
  document.title = release.title + ' · PixelRiver';
  el('description').textContent = source.description || source.hint || '';
  el('badge').textContent = release.kind + ' · Version ' + release.version +
    (!editable ? ' · Play only' : parent ? ' · Remix' : ' · Owner edit');
  el('create').hidden = !editable;
  el('create').textContent = parent ? '✎ Remix' : '✎ Edit';
  el('access').textContent = access;
  assetCredits('embedded', release.credits);
  el('launch').onclick = () => launch(false);
  el('create').onclick = () => launch(true);
  el('retry').onclick = () => launch(editing);
  status('Offline · Game code starts only when you choose Play' + (editable ? parent ? ' or Remix.' : ' or Edit.' : '.'));
  controls();
  el('launch').focus({ preventScroll: true });
}
