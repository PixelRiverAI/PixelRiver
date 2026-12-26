// Shared navigation. Only ids go into preferences. Resolve them against the current page's
// actions each time so a stale pin can never open a missing item or a stored URL.
export const modeBar = function modeBar(K, host) {
  'use strict';
  const { h, ic, fill, store } = K;
  const button = (cls, name, run, ...children) => h('button', { class: cls, type: 'button', title: name, 'aria-label': name, on: { click: run } }, ...children);
  const modes = [['studio', 'Studio', 'home'], ['editor', 'Editor', 'gamepad'], ['workshop', 'Workshop', 'grid']];
  const nav = h('nav', { class: 'pr-modes', 'aria-label': 'Modes' }, modes.map(([id, label, icon]) =>
    h('button', { type: 'button', 'data-mode': id, on: { click: () => host.go(id) } }, ic(icon, 17), label)));
  const title = h('span', { class: 'pr-title' });
  const project = button('pr-project', 'Project shortcuts', host.projects || search, title, ic('down', 13));
  const count = h('span', { class: 'pr-count', hidden: true });
  const activity = host.activity ? button('pr-activity', 'Activity', host.activity, ic('queue', 18), count) : null;
  const find = button('pr-search', 'Search (Ctrl or ⌘ K)', search, ic('search', 18), h('span', { text: 'Search' }), h('kbd', { text: /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K' }));
  find.setAttribute('aria-keyshortcuts', 'Control+K Meta+K');
  const root = h('header', { class: 'pr-bar' },
    h('div', { class: 'pr-brand' }, button('pr-logo', 'PixelRiver Studio', () => host.go('studio'), host.mark || ic('home', 20)), project, host.drafts),
    nav, h('div', { class: 'pr-tools' }, find, activity, host.settings ? button('pr-settings', host.mode === 'editor' ? 'Keyboard shortcuts' : 'Settings and shortcuts', host.settings, ic(host.mode === 'editor' ? 'kbd' : 'more', 19)) : null));
  function update(mode, n = 0) {
    if (title.textContent !== host.title()) title.textContent = host.title();
    project.title = title.textContent;
    for (const btn of nav.querySelectorAll('button')) {
      if (mode === btn.dataset.mode) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    }
    count.hidden = n <= 0;
    count.textContent = String(n);
    if (activity) activity.setAttribute('aria-label', n ? 'Activity, ' + n + ' waiting' : 'Activity');
  }
  const read = (name) => {
    const list = store.get('pixelriver:jump:' + name);
    return Array.isArray(list) ? list.filter((x) => typeof x === 'string').slice(0, 40) : [];
  };
  const pins = new Set(read('pins'));
  let recent = read('recent');
  const input = h('input', { type: 'search', placeholder: 'Find an object, asset, page or action…', 'aria-label': 'Search this game', autocomplete: 'off', spellcheck: 'false', 'aria-controls': 'pr-list' });
  const results = h('div', { class: 'pr-results', id: 'pr-list' });
  const live = h('div', { class: 'sr', 'aria-live': 'polite' });
  const dialog = h('dialog', { class: 'pr-palette', 'aria-label': 'Search this game' },
    h('div', { class: 'pr-query' }, ic('search', 20), input, button('pr-dismiss', 'Close search', () => dialog.close(), ic('x', 18))),
    results, live, h('div', { class: 'pr-hint', text: '↑ ↓  Move     Enter  Open     Esc  Close' }));
  document.body.append(dialog);
  let entries = [], shown = [], selected = 0, generation = 0;
  const choose = (i) => {
    if (!shown.length) return;
    selected = (i + shown.length) % shown.length;
    for (const [n, el] of results.querySelectorAll('.pr-row').entries()) el.classList.toggle('is-current', n === selected);
    const row = results.querySelector('.is-current .pr-result');
    if (row) {
      row.scrollIntoView({ block: 'nearest' });
      input.setAttribute('aria-activedescendant', row.id);
      live.textContent = shown[selected].label + ', ' + shown[selected].group;
    }
  };
  const open = (item) => {
    recent = [item.id, ...recent.filter((id) => id !== item.id)].slice(0, 10);
    store.set('pixelriver:jump:recent', recent);
    dialog.close();
    item.run();
  };
  function render(keep = '') {
    const words = input.value.trim().toLowerCase().split(/\s+/);
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    const rows = [];
    const used = new Set();
    const add = (item, group) => {
      if (!item || used.has(item.id) || rows.length >= 80) return;
      const text = [item.label, item.group, item.detail, item.keywords].join(' ').toLowerCase();
      if (!words.every((w) => text.includes(w))) return;
      used.add(item.id);
      rows.push({ item, group: group || item.group });
    };
    for (const id of pins) add(byId.get(id), 'Favorites');
    if (!words[0]) for (const id of recent) add(byId.get(id), 'Recent');
    for (const item of entries) add(item, '');
    shown = rows.map((r) => r.item);
    const nodes = [];
    let category = '';
    for (const [i, { item, group }] of rows.entries()) {
      if (group !== category) nodes.push(h('div', { class: 'pr-group', text: group }));
      category = group;
      const pinned = pins.has(item.id);
      const pin = button('pr-pin', (pinned ? 'Unpin ' : 'Pin ') + item.label, () => {
        if (pinned) pins.delete(item.id);
        else pins.add(item.id);
        store.set('pixelriver:jump:pins', [...pins]);
        input.focus();
        render(item.id);
      }, ic('star', 16));
      pin.setAttribute('aria-pressed', String(pinned));
      const link = button('pr-result', item.label + (item.detail ? ' · ' + item.detail : ''), () => open(item),
        ic(item.icon || 'right', 17), h('span', { text: item.label }), h('small', { text: item.detail || item.group }));
      link.id = 'pr-result-' + i;
      link.dataset.entry = item.id;
      nodes.push(h('div', { class: 'pr-row' }, link, pin));
    }
    input.removeAttribute('aria-activedescendant');
    fill(results, nodes.length ? nodes : h('p', { class: 'pr-blank', text: 'No matches. Try a different name.' }));
    choose(Math.max(0, shown.findIndex((entry) => entry.id === keep)));
  }
  input.addEventListener('input', () => render());
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      choose(selected + (ev.key === 'ArrowDown' ? 1 : -1));
    } else if (ev.key === 'Enter' && !ev.isComposing && shown[selected]) {
      ev.preventDefault();
      open(shown[selected]);
    }
  });
  dialog.addEventListener('click', (ev) => { if (ev.target === dialog) dialog.close(); });
  async function search() {
    if (!root.isConnected || root.hidden || dialog.open || document.querySelector('dialog[open]')) return;
    const request = ++generation;
    input.value = '';
    input.removeAttribute('aria-activedescendant');
    entries = [];
    shown = [];
    fill(results, h('p', { class: 'pr-blank', text: 'Searching…' }));
    dialog.showModal();
    input.focus();
    try {
      const list = await host.entries();
      if (!dialog.open || request !== generation) return;
      entries = list;
      render();
    } catch {
      if (request === generation) fill(results, h('p', { class: 'pr-blank', text: 'Could not load this game. Try again.' }));
    }
  }
  document.addEventListener('keydown', (ev) => {
    if (ev.defaultPrevented || !(ev.ctrlKey || ev.metaKey) || ev.altKey || ev.key.toLowerCase() !== 'k' || root.hidden || !root.isConnected) return;
    ev.preventDefault();
    search();
  });
  update(host.mode);
  return { root, update, search };
};
