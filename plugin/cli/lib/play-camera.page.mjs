// Uses the game's camera adapter. CSS transforms on the frame would also
// magnify HUDs and leave picks and gizmos in the wrong coordinate system.
export const cameraTools = function cameraTools(K, host) {
  'use strict';
  const { h, ic, fill, sv } = K;
  const { gbox } = host;
  const home = () => ({ x: 0, y: 0, zoom: 1, yaw: 0, pitch: 0 });
  const limit = (n, min, max) => Math.min(max, Math.max(min, n));
  let api, config, pose, drag, sync;
  const lens = sv('svg', { class: 'ic', 'aria-hidden': 'true', viewBox: '0 0 20 20', width: 17, height: 17,
    stroke: 'currentColor', 'stroke-width': 1.55, 'stroke-linejoin': 'round', fill: 'none' });
  lens.append(sv('path', { d: 'M3 5.5H6L7.5 3H12.5L14 5.5H17Q18 5.5 18 6.5V15.5Q18 16.5 17 16.5H3Q2 16.5 2 15.5V6.5Q2 5.5 3 5.5Z' }),
    sv('circle', { cx: 10, cy: 10.6, r: 3.4 }));
  const button = h('button', { type: 'button', class: 'tbtn ecam-btn', title: 'Camera', 'aria-label': 'Camera', 'aria-expanded': 'false', hidden: true,
    on: { click: () => !sheet.hidden ? dismiss() : !pass.hidden ? editHere() : menu() } }, lens, h('span', { class: 'tl', text: 'Camera' }), ic('down', 12));
  const icon = (name, label, click) => h('button', { class: 'om-ibtn', type: 'button', 'aria-label': label, title: label, on: { click } }, ic(name, 16));
  const sheet = h('section', { class: 'ecam-sheet', hidden: true, 'aria-label': 'Camera' });
  const pass = h('div', { class: 'ecam-pass', tabindex: '0', hidden: true, 'aria-label': 'Explore level' });
  const hint = h('span', { class: 'ecam-help' });
  const percent = h('output', { 'aria-label': 'Level zoom' });
  const edit = h('button', { type: 'button', class: 'btn btn-primary btn-sm', title: 'Edit in this view (Enter)', on: { click: editHere } }, 'Edit here');
  const focus = h('button', { type: 'button', class: 'btn btn-sm', title: 'Center on selection (F)', on: { click: center } }, 'Focus');
  const dock = h('div', { class: 'ecam-dock', hidden: true }, hint,
    focus,
    icon('zout', 'Zoom out', () => zoom(1 / 1.2)), percent, icon('zin', 'Zoom in', () => zoom(1.2)),
    icon('refresh', 'Reset level view (0)', () => show(home())),
    h('button', { type: 'button', class: 'btn btn-sm', title: 'Return to player (Esc)', on: { click: restore } }, 'Cancel'), edit);
  const back = h('div', { class: 'ecam-return', hidden: true },
    h('button', { type: 'button', title: 'Look around again', on: { click: explore } }, ic('eye', 14), 'Level view'),
    h('button', { type: 'button', title: 'Return to player (Esc)', on: { click: restore } }, ic('undo', 14), 'Return to player'));
  gbox.append(sheet, pass, dock, back);

  function dismiss() {
    clearInterval(sync);
    sheet.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    fill(sheet);
  }
  function editHere() {
    drag = null;
    pass.hidden = dock.hidden = true;
    gbox.classList.remove('ecam-away');
    back.hidden = !pose;
    button.setAttribute('aria-pressed', String(Boolean(pose)));
    if (pose) gbox.querySelector('.eov')?.focus({ preventScroll: true });
  }
  function apply(value) {
    try {
      const result = api.lookAround(value);
      if (result.ok) return true;
      host.toast(result.error);
    } catch {
      host.toast('The game could not move its camera.');
    }
    return false;
  }
  function restore() {
    dismiss();
    if (pose) apply(null);
    pose = null;
    editHere();
  }
  function show(next) {
    pose = next;
    if (!apply(pose)) return restore();
    percent.textContent = Math.round(pose.zoom * 100) + '%';
  }
  function zoom(by) {
    show({ ...pose, zoom: limit(pose.zoom * by, 0.25, 6) });
  }
  function explore() {
    dismiss();
    back.hidden = true;
    pass.hidden = dock.hidden = false;
    focus.hidden = !host.editor.selected();
    hint.textContent = config.fly ? 'Drag to orbit · WASD fly · Q/E height' : config.orbit ? 'Drag to orbit · Shift drag to pan' : 'Drag to pan · Scroll to zoom';
    pass.title = hint.textContent;
    button.setAttribute('aria-pressed', 'true');
    gbox.classList.add('ecam-away');
    pass.focus({ preventScroll: true });
    show(pose || home());
  }
  const pan = (from, x, y) => show({ ...from, x: limit(from.x + x / from.zoom, -8, 8), y: limit(from.y + y / from.zoom, -8, 8) });
  function center() {
    const id = host.editor.selected();
    const point = id && api.outline(id)?.center;
    const frame = host.frameEl;
    if (!point || !frame.clientWidth || !frame.clientHeight) return host.toast('Select a visible object to focus.');
    pan(pose, point.x / frame.clientWidth - 0.5, point.y / frame.clientHeight - 0.5);
  }
  pass.addEventListener('contextmenu', (ev) => ev.preventDefault());
  pass.addEventListener('pointerdown', (ev) => {
    if (drag || !pose) return;
    pass.setPointerCapture(ev.pointerId);
    drag = { from: pose, x: ev.clientX, y: ev.clientY, orbit: config.orbit && ev.button === 0 && !ev.shiftKey, id: ev.pointerId };
    ev.preventDefault();
  });
  pass.addEventListener('pointermove', (ev) => {
    if (drag?.id !== ev.pointerId || !pose) return;
    const x = (drag.x - ev.clientX) / pass.clientWidth;
    const y = (drag.y - ev.clientY) / pass.clientHeight;
    const p = drag.from;
    if (drag.orbit) show({ ...p, yaw: (p.yaw + x * 240) % 360, pitch: limit(p.pitch - y * 120, -64, 64) });
    else pan(p, x, y);
  });
  pass.addEventListener('lostpointercapture', () => { drag = null; });
  pass.addEventListener('wheel', (ev) => {
    if (!pose || ev.ctrlKey || ev.metaKey) return;
    ev.preventDefault();
    zoom(Math.exp(-limit(ev.deltaY * (ev.deltaMode ? 24 : 1), -220, 220) / 520));
  }, { passive: false });

  function header(title) {
    return h('header', null, title, icon('x', 'Close camera controls', () => { dismiss(); button.focus(); }));
  }
  function player(rows) {
    if (pose) restore();
    sheet.style.right = '';
    const updates = [];
    const sliders = rows.map((k) => {
      const output = h('output');
      const input = h('input', { type: 'range', 'aria-label': k.label, min: k.min, max: k.max, step: k.step || (k.type === 'int' ? 1 : 'any'), value: k.value });
      const draw = (v) => {
        input.value = String(v);
        output.textContent = String(+Number(v).toFixed(3)) + (k.unit || '');
      };
      draw(k.value);
      updates.push((values) => draw(values[k.id]));
      const change = (commit) => {
        host.editor.setCameraKnob(k.id, input.valueAsNumber, commit);
        draw(api.knobs()[k.id]);
      };
      input.addEventListener('input', () => change(false));
      input.addEventListener('change', () => change(true));
      return h('label', { class: 'ecam-row' }, k.label, output, input);
    });
    fill(sheet, header('Player camera'), h('p', { text: 'Changes the view in play.' }), ...sliders);
    sheet.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    sheet.querySelector('input')?.focus();
    // The same knobs can be edited in Tune, or undone with Ctrl+Z.
    sync = setInterval(() => {
      const values = api.knobs();
      for (const update of updates) update(values);
    }, 180);
  }
  function menu() {
    const choice = (name, title, note, click) => h('button', { class: 'ecam-choice', type: 'button', 'aria-label': title, on: { click } },
      ic(name, 18), h('span', null, h('b', { text: title }), h('small', { text: note })));
    const rows = api.describe().knobSets.flatMap((set) => set.knobs).filter((k) => config.player.includes(k.id) &&
      !k.readOnly && k.placed.panel && k.active && ['number', 'int'].includes(k.type) && Number.isFinite(k.min) && Number.isFinite(k.max));
    fill(sheet, header('Camera'),
      config.lookAround ? choice('eye', 'Look around', 'Temporary level view', explore) : null,
      rows.length ? choice('gamepad', 'Player camera', 'Change the view in play', () => player(rows)) : null);
    if (!rows.length && !config.lookAround) return host.toast('No player camera controls are available in this scene.');
    sheet.hidden = false;
    const frame = gbox.getBoundingClientRect();
    const trigger = button.getBoundingClientRect();
    sheet.style.right = 'clamp(12px,' + (frame.right - trigger.right) + 'px,100% - 284px)';
    button.setAttribute('aria-expanded', 'true');
    sheet.querySelector('.ecam-choice')?.focus();
  }
  document.addEventListener('pointerdown', (ev) => {
    if (!sheet.hidden && !sheet.contains(ev.target) && !button.contains(ev.target)) dismiss();
  }, true);
  function editing(on) {
    restore();
    api = on && host.kitApi()?.editor;
    config = api && api.describe().camera;
    button.hidden = !config;
  }
  function onKey(ev) {
    if (!config || ev.ctrlKey || ev.altKey || ev.metaKey) return false;
    if (ev.key === 'Escape' && (!sheet.hidden || pose)) {
      if (!sheet.hidden) dismiss();
      else restore();
      button.focus();
      return true;
    }
    if (pass.hidden || ev.target?.closest?.('input,textarea,[contenteditable],.insp')) return false;
    const d = ev.shiftKey ? 0.15 : 0.04;
    const key = ev.key.toLowerCase();
    if (config.fly && ['a', 'd', 'w', 's', 'q', 'e'].includes(key)) {
      if (key === 'e' || key === 'q') show({ ...pose, lift: limit((pose.lift || 0) + (key === 'e' ? d : -d) / pose.zoom, -8, 8) });
      else pan(pose, key === 'a' ? -d : key === 'd' ? d : 0, key === 'w' ? -d : key === 's' ? d : 0);
      return true;
    }
    switch (key) {
      case 'f': center(); break;
      case 'arrowleft': pan(pose, -d, 0); break;
      case 'arrowright': pan(pose, d, 0); break;
      case 'arrowup': pan(pose, 0, -d); break;
      case 'arrowdown': pan(pose, 0, d); break;
      case '0': show(home()); break;
      case '+': case '=': zoom(1.2); break;
      case '-': zoom(1 / 1.2); break;
      case 'enter': if (ev.target?.closest?.('button')) return false; editHere(); break;
      default: return false;
    }
    return true;
  }
  return { button, editing, onKey };
};
