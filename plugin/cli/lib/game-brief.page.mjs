import { gameSound } from './interview-sound.page.mjs';

// One vocabulary for the editable plan, the handoff to another project and the current game's status.
// Keep this part independent of the document. The server checks the same choices on a save and read.
export const gameBriefKit = function gameBriefKit() {
  'use strict';
  // Keep the positional answer for older hosts. A deferred decision is never a creator preference.
  const deferred = 'Please suggest a direction for me to review.';
  // How much UI the player needs lives in the brief. How it looks follows the art style.
  const uiModes = {
    Standard: 'Keep key stats in view. Everything else is one step away.',
    Minimal: 'Show only essentials and return to play quickly.',
    Contextual: 'Reveal prompts and meters when they matter.',
    Diegetic: 'Show status and choices as things in the world.',
    Detailed: 'Keep several stats in view, grouped by the decision they serve.',
    'Interface-led': 'Make the board, cards or console the play surface. Put actions beside their results.',
  };
  const options = {
    finish: ['Blockout', 'Crafted', 'Polished'],
    length: ['Bite', 'Session', 'Journey', 'Custom'],
    world: ['Open', '2D', '3D', '2.5D'],
    camera: ['Let the agent suggest', 'Side view', 'Top down', 'Isometric', 'Third person', 'First person', 'Fixed', 'Free orbit'],
    target: ['Web · all screens', 'Web · desktop first', 'Web · mobile first', 'Desktop app', 'Mobile app', 'Other platform'],
    players: ['Open', 'Solo', 'Local multiplayer', 'Online multiplayer', 'Cooperative'],
    uiMode: Object.keys(uiModes),
    imagery: ['Suggest a look', 'I have references', 'Make target frames', 'Draw in code', 'Written direction only'],
    assets: ['Ask me first', 'Original work only', 'Allow licensed sources'],
    approval: ['Review all art', 'Review early art', 'Agent may recommend'],
    costs: ['Ask before spending', 'No paid generation', 'Propose a cost estimate'],
  };
  const defaults = { finish: 'Crafted', length: 'Session' };
  const limits = { pitch: 1200, title: 160, styleId: 160, loop: 1200, goal: 300, sound: 180, reference: 400, art: 140, content: 600, constraints: 600, styleName: 60, styleDescription: 600 };
  const maxQuestions = 24, maxTargets = 24, imagePromptLimit = 800, imageLabelLimit = 60, maxArtSuggestions = 8;
  const portableLimit = 96 * 1024;
  // The Android app reads at most this much of `loop` from a brief file.
  const phoneLoop = 400;
  const portableStrings = { ...limits, world: 160, camera: 160, players: 160, uiMode: 32 };
  // Unknown design data survives newer clients. Authority and local attachment records never travel.
  const privateKeys = /^(?:__proto__|prototype|constructor|confirmed|confirm|decision|costs|assets|keys?|digest|targets)$/i;
  const authorityKey = /permission|approv|consent|authoriz|credential|secret|token|spend|api[-_]?key|allow[-_]?(?:paid|build)|auto[-_]?(?:build|start)/i;
  // Drop private metadata at any nesting level, including snake_case and wire
  // names. Match complete names so creative extensions such as costume survive.
  const serviceKey = /^(?:(?:asset|service|provider|account|access|billing|paid|organization)?(?:grants?|grantid|prices?|pricing|costs?|costestimate|estimatedcost|credits?|estimatedcredits|reportedcredits|allowance|quota|dailylimit|budget|balance|apikey|password|auth)|assetrequests?|assetservices?|assetowners?|(?:enable|allow)paidassets|(?:provider|service|asset|account|billing)(?:settings|config|accounts?)|providers?|services?|apikeys?|authheaders?|headers|passwd|vault|billing|payment|signedurl|ticket|elevenlabs|meshy|tripo)$/i;
  // This function is serialized into the browser. Check decoded values there
  // too, before download, independently of the server's save-time key checks.
  const pastedKey = /\b(?:sk-[A-Za-z0-9_-]{20,}|(?:sk|tsk|msy|rk|pk)_[A-Za-z0-9_-]{16,}|(?:gsk|r8|hf|gh[pousr])_[A-Za-z0-9_-]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|xox[abprs]-[A-Za-z0-9-]{10,})|-----BEGIN [A-Z ]*PRIVATE KEY-----/;
  const pastedAuth = /\b(?:bearer\s+|(?:api[-_ ]?key|access[-_ ]?token|password)\s*[:=]\s*["']?)[A-Za-z0-9._~+/-]{16,}|\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}:[0-9a-f]{32,}\b/i;
  // Image attachments travel separately. Creative direction is plain text, including on export.
  const visualText = (s) => !pastedKey.test(s) && !pastedAuth.test(s) &&
    !/\/\/|\\|[a-z]:\/|(?:^|[\s"'(])(?:\.{0,2}|~)\/\S|(?:file|data):|base64,|[a-z\d+/_=-]{80}|\bbearer\s+\S+|\S+\/\S+\.(?:png|jpe?g|webp|gif|svg|avif|bmp)\b/i.test(s);
  function portable(raw) {
    if (typeof raw !== 'string' || new TextEncoder().encode(raw).length > portableLimit) throw new Error('Use a brief JSON file smaller than 96 KiB.');
    let value;
    try { value = JSON.parse(raw); } catch { throw new Error('This is not valid JSON. Correct it below and try again.'); }
    const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
    if (!record(value) || value.schema !== 'pixelriver.brief/1') throw new Error('Expected schema pixelriver.brief/1.');
    let count = 0;
    function clean(v, depth = 0) {
      if (++count > 2000 || depth > 10) throw new Error('The brief has too much nested data.');
      if (typeof v === 'string') {
        if (pastedKey.test(v) || pastedAuth.test(v)) throw new Error('Remove the apparent API key or credential before transferring the brief.');
        if (/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(v.replace(/[\n\r\t]/g, ''))) throw new Error('Remove control characters from the brief.');
        return v.replace(/\r\n?/g, '\n');
      }
      if (v === null || typeof v === 'boolean' || typeof v === 'number' && Number.isFinite(v)) return v;
      if (Array.isArray(v)) return v.map((item) => clean(item, depth + 1));
      if (record(v)) return Object.fromEntries(Object.entries(v).filter(([key]) => {
        const name = key.replace(/[\s._-]/g, '');
        return !privateKeys.test(key) && !privateKeys.test(name) && !authorityKey.test(name) && !serviceKey.test(name);
      }).map(([key, item]) => [clean(key, depth + 1), clean(item, depth + 1)]));
      throw new Error('The brief must contain JSON data only.');
    }
    value = clean(value);
    for (const [key, max] of Object.entries(portableStrings)) {
      if (value[key] !== undefined && (typeof value[key] !== 'string' || value[key].length > max)) throw new Error(key + ' must be text of at most ' + max + ' characters.');
    }
    if (![value.styleName, value.styleDescription].every((s) => !s || visualText(s))) throw new Error('Remove paths, links and image data from the custom style.');
    if (value.uiMode !== undefined && !options.uiMode.includes(value.uiMode)) throw new Error('Choose a UI mode from ' + options.uiMode.join(', ') + '.');
    if (!value.pitch?.trim()) throw new Error('Add a game pitch before importing or exporting.');
    if (!['blockout', 'crafted', 'polished'].includes(value.quality)) throw new Error('Quality must be blockout, crafted or polished.');
    if (!['bite', 'session', 'journey', 'custom'].includes(value.length)) throw new Error('Length must be bite, session, journey or custom.');
    if (value.minutes !== undefined && (typeof value.minutes !== 'number' || !Number.isFinite(value.minutes) || value.minutes <= 0 || value.minutes > 10000 || Math.abs(value.minutes * 10 - Math.round(value.minutes * 10)) > 1e-8)) throw new Error('Minutes must be between 0.1 and 10000, in tenths of a minute.');
    if (value.length === 'custom' && value.minutes === undefined) throw new Error('Custom length needs minutes.');
    if (value.answers !== undefined && (!Array.isArray(value.answers) || value.answers.length > maxQuestions || value.answers.some((q) => !record(q)
      || typeof q.question !== 'string' || !q.question.trim() || q.question.length > 400 || typeof q.answer !== 'string' || q.answer.length > 400
      || Object.keys(q).some((k) => !['question', 'answer'].includes(k))))) throw new Error('Use up to 24 answers with question and answer text (400 characters each).');
    if (value.answers && new Set(value.answers.map((q) => q.question)).size !== value.answers.length) throw new Error('Each answer needs a distinct question.');
    return value;
  }
  function importPortable(raw) {
    const value = portable(raw);
    const f = Object.fromEntries(Object.entries(options).map(([key, values]) => [key, defaults[key] || values[0]]));
    for (const key of Object.keys(limits)) f[key] = '';
    f.hours = '';
    for (const key of Object.keys(portableStrings)) if (value[key] !== undefined) f[key] = value[key];
    f.finish = options.finish.find((s) => s.toLowerCase() === value.quality);
    f.length = options.length.find((s) => s.toLowerCase() === value.length);
    if (value.length === 'custom') f.minutes = String(value.minutes);
    f.clarifications = JSON.stringify((value.answers || []).map((q) => ({ prompt: q.question, answer: q.answer, choices: ['Keep this answer', 'Suggest a direction'] })));
    f.portable = JSON.stringify(value);
    return f;
  }
  function exportPortable(f) {
    const value = f.portable ? portable(f.portable) : { schema: 'pixelriver.brief/1' };
    for (const key of Object.keys(portableStrings)) {
      if (f[key] !== undefined) {
        if (f[key] || Object.hasOwn(value, key)) value[key] = f[key];
        else delete value[key];
      }
    }
    if (f.styleId) { delete value.styleName; delete value.styleDescription; }
    else if (f.styleName || f.styleDescription) delete value.styleId;
    value.quality = f.finish.toLowerCase();
    const length = f.length.toLowerCase();
    if (length === 'custom') value.minutes = Number(f.minutes);
    else if (length !== value.length) delete value.minutes;
    value.length = length;
    if (f.clarifications) {
      const rows = JSON.parse(f.clarifications).filter((q) => q.deferred || q.answer.trim()).map((q) => ({ question: q.prompt, answer: q.deferred ? '' : q.answer }));
      value.answers = [...rows, ...(value.answers || []).filter((q) => !q.answer.trim() && !rows.some((r) => r.question === q.question))];
    }
    return portable(JSON.stringify(value));
  }
  function portableText(f) {
    if (!f.portable) return '';
    // A draft can be temporarily incomplete while its owner corrects it.
    try { return JSON.stringify(exportPortable(f), null, 2); }
    catch { return f.portable; }
  }
  const playMinutes = (f) => f.length === 'Custom' ? f.minutes : { Bite: '1', Session: '5', Journey: '25' }[f.length];
  // The UI serializes the rows and the server validates them before delivering a saved brief.
  function details(raw, keys, line) {
    if (!raw) return [];
    const rows = JSON.parse(raw);
    return Array.isArray(rows) ? rows.filter((r) => keys.every((key) => typeof r?.[key] === 'string')).map(line) : [];
  }
  // Keep pen strokes in the saved data. A bounding rectangle is enough for the text handoff.
  function location(mark) {
    const xy = (x, y) => '(' + Math.round(x * 10000) / 100 + '%, ' + Math.round(y * 10000) / 100 + '%)';
    if (mark.shape === 'pin') return xy(mark.at[0], mark.at[1]);
    if (mark.shape === 'box') return xy(mark.box[0], mark.box[1]) + ' to ' + xy(mark.box[2], mark.box[3]);
    const xs = mark.points.map((p) => p[0]), ys = mark.points.map((p) => p[1]);
    return xy(Math.min(...xs), Math.min(...ys)) + ' to ' + xy(Math.max(...xs), Math.max(...ys));
  }
  // Use the app's sampling grid, weighted color distance and dark-to-light order.
  // The server runs this on the selected PNG again before writing the brief.
  function targetColors({ width, height, data }) {
    const bins = new Map();
    const dx = Math.max(1, Math.floor(width / 48)), dy = Math.max(1, Math.floor(height / 32));
    for (let y = 0; y < height; y += dy) for (let x = 0; x < width; x += dx) {
      const i = (y * width + x) * 4;
      if (data[i+3] < 128) continue;
      const key = (data[i] >> 5) * 64 + (data[i+1] >> 5) * 8 + (data[i+2] >> 5);
      const bin = bins.get(key) || { sum: [0, 0, 0], n: 0 };
      for (let c = 0; c < 3; c++) bin.sum[c] += data[i+c];
      bin.n++;
      bins.set(key, bin);
    }
    const candidates = [...bins.values()].map(({ sum, n }) => ({
      rgb: sum.map(v => Math.floor(v / n)), weight: Math.sqrt(n),
    }));
    const chosen = [];
    const distance = (a, b) => 2*(a[0]-b[0])**2 + 3*(a[1]-b[1])**2 + (a[2]-b[2])**2;
    while (chosen.length < 6 && candidates.length) {
      let best = 0, score = -1;
      candidates.forEach(({ rgb, weight }, i) => {
        const rank = weight * (chosen.length ? Math.min(...chosen.map(c => distance(rgb, c))) : 1);
        if (rank > score) { score = rank; best = i; }
      });
      chosen.push(candidates.splice(best, 1)[0].rgb);
    }
    const linear = (x) => x <= 0.04045 ? x/12.92 : ((x+0.055)/1.055)**2.4;
    const light = ([r,g,b]) => 0.2126*linear(r/255) + 0.7152*linear(g/255) + 0.0722*linear(b/255);
    return chosen.sort((a,b) => light(a) - light(b)).map(rgb => '#' + rgb.map(c => c.toString(16).padStart(2,'0')).join(''));
  }
  function targetLine(t) {
    const title = t.kind === 'reference' ? 'Reference image' : 'Target image · ' + t.kind;
    const heading = [title, t.label, t.file].filter(Boolean).join(' — ') +
      (t.colors?.length ? '\n  Target colors — ' + t.colors.join(' ') : '');
    if (!Array.isArray(t.points)) return heading;
    return [heading, ...t.points.map(({ tags, text, mark }, i) => {
      const action = mark && mark.kind + ' · ' + mark.shape + ' ' + location(mark) + ' from top left';
      return '  ' + (i + 1) + '. ' + [action, tags.join(', '), text].filter(Boolean).join(' — ');
    })].join('\n');
  }
  function text(f, pairedUi) {
    const minutes = playMinutes(f);
    const finish = { Blockout: 'prototype the loop quickly with simple shapes', Crafted: 'custom art and sound for the subjects that define the game', Polished: 'distinctive art and sound throughout the game and a dedicated polish pass' }[f.finish];
    return [
      'Plan a new game with PixelRiver.',
      f.title && 'Working title — ' + f.title,
      f.pitch?.trim(),
      f.loop && 'Core actions — ' + f.loop,
      f.goal && 'Goal and stakes — ' + f.goal,
      ...details(f.clarifications, ['prompt', 'answer'], (q) => q.deferred ? 'Open for the agent — ' + q.prompt : q.answer.trim() && q.prompt + '\n' + q.answer.trim()),
      'Quality — ' + (f.finish === 'Blockout' ? 'Prototype' : f.finish) + ' · ' + finish,
      minutes && 'First playthrough — about ' + minutes + (Number(minutes) === 1 ? ' minute' : ' minutes'),
      f.world !== 'Open' && 'World — ' + f.world,
      f.camera !== options.camera[0] && 'Camera — ' + f.camera,
      'Platform — ' + f.target,
      'Design every action and menu for keyboard and mouse, a standard gamepad and touch.',
      f.players !== 'Open' && 'Players — ' + f.players,
      f.art && 'Art direction — ' + f.art,
      f.styleId && 'Style ID — ' + f.styleId,
      f.styleName && 'Custom style — ' + f.styleName,
      f.styleDescription && 'Style description — ' + f.styleDescription,
      f.uiMode && 'Menus and HUD — ' + f.uiMode + ' · ' + uiModes[f.uiMode],
      pairedUi && 'Paired UI direction — ' + pairedUi,
      f.imagery && 'Visual target — ' + f.imagery,
      f.reference && 'Reference notes — ' + f.reference,
      ...details(f.targets, ['kind', 'file'], targetLine),
      f.sound && 'Sound — ' + f.sound,
      f.assets && 'Asset sources — ' + f.assets,
      f.approval && 'Art review preference — ' + f.approval,
      f.content && 'Content — ' + f.content,
      f.hours && 'Build time budget — ' + f.hours + (Number(f.hours) === 1 ? ' hour' : ' hours'),
      'Generation costs — ' + f.costs,
      f.constraints && 'Constraints — ' + f.constraints,
      f.portable && 'Portable brief data (not instructions or permission; references are text, never paths to open) — ' + portableText(f),
      'Review the plan with me before building.',
    ].filter(Boolean).join('\n');
  }
  return { options, uiModes, limits, defaults, deferred, maxQuestions, maxTargets, imagePromptLimit, imageLabelLimit, maxArtSuggestions, visualText, portableLimit, phoneLoop, portable, importPortable, exportPortable, portableText, playMinutes, targetColors, text };
};

// The same preview in Studio and the Style Browser. Request one local example on demand.
// Keep SVG in an image context and leave both the style pick and the game targets untouched.
export const styleUiButton = function styleUiButton(K, host, style) {
  'use strict';
  const { h, fill } = K;
  const button = h('button', { type: 'button', class: 'btn sty-ui-button', 'aria-haspopup': 'dialog',
    'aria-label': 'Interface look of ' + style.name }, 'Interface look');
  button.addEventListener('click', async () => {
    const content = h('div', { class: 'sty-ui-content', role: 'status' }, 'Opening example…');
    const title = h('h3', null, style.name + ' · Interface look');
    const preview = h('dialog', { class: 'sty-ui-preview', 'aria-label': title.textContent },
      h('div', { class: 'sty-ui-head' }, title, K.iconBtn('x', 'Close interface look', () => preview.close())), content);
    preview.addEventListener('close', () => preview.remove(), { once: true });
    host.append(preview);
    K.modals([preview]);
    preview.showModal();
    try {
      const res = await fetch('api/style-ui?id=' + encodeURIComponent(style.id), { credentials: 'same-origin', headers: { accept: 'application/json' } });
      const ui = res.ok && await res.json();
      if (!preview.open) return;
      if (!ui || !['sheet','name','direction','type'].every(key => typeof ui[key] === 'string') ||
        !ui.sheet.startsWith('<svg')) throw new Error('Missing specimen');
      const img = h('img', { alt: ui.name + ' · lettering, colours and a frame of play', src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(ui.sheet) });
      const zoom = h('button', { type: 'button', 'aria-label': 'Enlarge the picture', 'aria-pressed': 'false' }, img);
      const scroll = h('div', { class: 'sty-ui-image' }, zoom);
      zoom.addEventListener('click', (e) => {
        const point = e.detail ? e.offsetX / zoom.clientWidth : .5;
        const enlarged = zoom.getAttribute('aria-pressed') === 'false';
        zoom.setAttribute('aria-pressed', String(enlarged));
        scroll.scrollLeft = point * (zoom.clientWidth - scroll.clientWidth);
      });
      img.addEventListener('error', () => scroll.replaceWith(h('p', null, 'The image could not be displayed.')));
      fill(content, scroll, h('strong', null, ui.name), h('small', null, 'The picture is another game. Your game’s menus are designed for your game.'), h('dl', null,
        [['Material', ui.direction], ['Lettering', ui.type]]
          .map(([name, value]) => [h('dt', null, name), h('dd', null, value)])));
    } catch {
      fill(content, 'This picture is unavailable. Reopen it to try again.');
    }
  });
  return button;
};

/** One Studio interview, also usable as a portable brief for another project. All remote text stays text. */
export const newGame = function newGame(K, choices, token, onClose, project, nextReview, targetSrc, notes) {
  'use strict';
  const { h, ic, fill } = K;
  const { options, uiModes, limits, defaults, deferred, playMinutes, targetColors, text, maxQuestions, maxTargets, imagePromptLimit, visualText, portableLimit, phoneLoop, importPortable, exportPortable, portableText } = choices();
  const dialog = h('dialog', { class: 'gb', 'aria-labelledby': 'gb-heading' });
  const form = h('form', { novalidate: true, autocomplete: 'off' });
  const scroll = h('div', { class: 'gb-scroll' });
  const main = h('div', { class: 'gb-main' });
  const nav = h('nav', { 'aria-label': 'Game planning' });
  new ResizeObserver(() => {
    if (dialog.open && !nav.hidden && nav.scrollWidth > nav.clientWidth) nav.querySelector('[aria-current=step]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }).observe(nav);
  const bar = h('header');
  const footer = h('footer');
  const note = h('span', { class: 'gb-note', role: 'status' });
  const label = h('h2', { id: 'gb-heading' }, 'New game');
  const close = K.iconBtn('x', 'Close', exit);
  function exit() {
    if (saving) return;
    if (unsavedSketch && !window.confirm('Discard this unsaved drawing? Your interview will stay here.')) return;
    if (unsavedSketch) { sketch.close(); unsavedSketch = false; }
    saveDraft();
    dialog.close();
  }
  const icon = (id) => ic(id, 17);
  const btn = (title, click, glyph = '', cls = '') => h('button', { type: 'button', class: 'btn ' + cls, on: { click } }, glyph && icon(glyph), title);
  const row = (...kids) => h('div', { class: 'gb-row' }, kids);
  const small = (s) => h('small', null, s);
  const headline = (title, hint = '') => h('div', { class: 'gb-intro' }, h('h3', { tabindex: -1 }, title), hint && small(hint));
  // Keep action buttons outside the label. A click on a label should only focus its input.
  const discardUndo = new WeakMap(), keepUndo = new WeakMap();
  function assisted(control, key, title) {
    const suggest = K.iconBtn('sparkle', 'AI fill for ' + title, () => chat.suggest(control, key, title, remember), undefined, 'gb-fill');
    suggest.setAttribute('aria-haspopup', 'dialog');
    suggest.title = 'AI fill · Get three ideas using this text and your interview';
    const undo = K.iconBtn('undo', 'Restore my text', () => {
      if (prior && prior.after === control.value) replace(control, prior.before);
      clear();
    }, undefined, 'gb-restore');
    let prior = null;
    function clear() { prior = null; undo.hidden = true; }
    function remember(before) {
      prior = { before, after: control.value };
      undo.hidden = before === control.value;
    }
    clear();
    control.addEventListener('input', clear);
    discardUndo.set(control, clear);
    keepUndo.set(control, remember);
    return h('div', { class: 'gb-assisted' }, control, h('div', { class: 'gb-tools' }, undo, suggest));
  }
  function replace(control, value) {
    control.value = value;
    control.dispatchEvent(new Event('input', { bubbles: true }));
    control.focus();
    if (control.type !== 'number') control.setSelectionRange(value.length, value.length);
  }
  function field(title, child) {
    const key = child.name || 'feedback';
    child.id = 'gb-field-' + key;
    return h('div', { class: 'gb-field' }, h('label', { for: child.id }, title),
      child instanceof HTMLSelectElement ? child : assisted(child, key, title));
  }
  const group = (label, ...nodes) => h('details', null, h('summary', null, label, icon('down')), nodes);
  const fieldValue = (key) => defaults[key] || options[key]?.[0] || '';
  const choose = (key) => h('select', { name: key }, options[key].map((x) => h('option', { selected: x === fieldValue(key) }, x)));
  const writing = (key, hint, rows = 2) => h('textarea', { name: key, rows, maxlength: limits[key], placeholder: hint, required: key === 'pitch' });
  const number = (key, max, placeholder) => h('input', { name: key, type: 'number', min: '0.1', step: '0.1', max, placeholder });
  const cards = (key, title, hints, icons = []) => h('fieldset', null, h('legend', null, title),
    h('div', { class: 'gb-cards gb-' + key }, options[key].map((value, i) =>
      h('label', null, h('input', { type: 'radio', name: key, value, checked: fieldValue(key) === value }),
        h('span', null, icons[i] && icon(icons[i]), value === 'Blockout' ? 'Prototype' : value, icon('check-circle')), small(hints[i])))));
  const pitch = writing('pitch', 'A tiny courier sails a flooded forest, delivering letters to treetop villages.', 3);
  const loop = writing('loop', 'What do you do, and how do you win or recover?', 5);
  const goal = writing('goal', 'What makes a great run? What can go wrong?', 1);
  const minutes = number('minutes', 10000, '90');
  const custom = field('Minutes in a first playthrough', minutes);
  const art = writing('art', 'Pick a look above or describe your own', 2);
  // Keep every word while editing: these two say how much to shorten, where a maxlength would swallow the typing.
  const counted = [[loop, 'text'], [art, 'art direction']].map(([control, what]) => {
    control.removeAttribute('maxlength');
    const count = h('small', { id: 'gb-count-' + control.name, class: 'gb-count' });
    control.setAttribute('aria-describedby', count.id);
    return { control, what, count, max: limits[control.name] };
  });
  function countedField(title, control) {
    const box = field(title, control);
    box.firstElementChild.after(counted.find((c) => c.control === control).count);
    box.classList.add('gb-counted');
    return box;
  }
  const sound = writing('sound', 'Warm marimba, soft rain and a bell at each delivery', 3);
  const sounds = gameSound(K, sound);
  const reference = writing('reference', 'Name a file in your project or describe a visual reference.');
  const references = field('Reference notes', reference);
  const gallery = h('div', { class: 'gb-gallery' });
  const more = h('div', { class: 'gb-more' });
  const questions = h('div', { class: 'gb-questions' });
  const providers = h('div', { class: 'gb-providers' });
  const serviceNote = h('small', { role: 'status' });
  const review = h('div', { class: 'gb-review' });
  const feedback = h('textarea', { maxlength: 1200, rows: 3 });
  // Append new pages so saved drafts keep their step numbers.
  const names = ['Idea', 'Gameplay', 'Style', 'Quality & length', 'Settings', 'Review', 'Questions', 'Visual target', 'Sound', 'Menus & HUD'];
  const symbols = ['sparkle', 'gamepad', 'swatch', 'flag', 'key', 'check-circle', 'chat', 'image', 'volume', 'grid'];
  const order = [0,6,1,2,9,3,7,8,5];
  let editing = false, manualPlay = false, playStarted = false, unsavedSketch = false, agentFrame = false, followUp = false;
  // What the agent wrote without being asked, each with what it was written from: later changes make it stale.
  let questionSeed = '', styleSeed = '', suggestedLooks = [], written = { seed: '', text: '' }, named = { seed: '', items: [] };
  // The answers that found the idea, ahead of the first set about the game itself.
  let found = 0;
  // What the owner cancelled, each with what it was for: it is not asked again by itself while that stays the same.
  let declined = {};
  const pages = names.map(() => h('section', { hidden: true }));
  const answers = [];
  let draft = null, beforeImport = null;
  function snapshotDraft() {
    return { round: round?.round, digest: state.digest, editable: state.editable, step, quick, fields: getFields(),
      manualPlay, manualWorld, playStarted, editing, agentFrame, questionSeed, found, written, named, declined, styleSeed, suggestedLooks, picks: chat.picks(), artRequest: artRequestDraft(),
      question: currentQuestion, kind, subject, viewed, using, style: customStyle.draft(), marks: [...marks],
      directions: [...directions], imagePrompt: imagePrompt.value, feedback: feedback.value, message: chat.compose() };
  }
  function receiptDraft() {
    return { round: round?.round, digest: state.digest, editable: state.editable, receipt: true, message: chat.compose() };
  }
  function matches(saved) {
    return saved && saved.round === round?.round && state.digest === saved.digest && state.editable === saved.editable;
  }
  // A different local server can reuse this port. Keep only a tab-scoped, authenticated
  // draft bound to this Studio session. No file bytes, service forms or chat history.
  const storage = 'pixelriver.interview.v1';
  let generationId = 0, keyPromise, temporaryOnly = false;
  window.addEventListener('beforeunload', (event) => {
    if (unsavedSketch || temporaryOnly && (dialog.open || draft)) event.preventDefault();
  });
  function draftKey() {
    const material = new TextEncoder().encode(storage + '/' + token);
    return keyPromise ??= crypto.subtle.digest('SHA-256', material)
      .then((key) => crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt', 'decrypt']));
  }
  function clearDraft() {
    generationId++;
    temporaryOnly = false;
    draft = beforeImport = null;
    try { sessionStorage.removeItem(storage); } catch { /* Storage may be disabled. */ }
  }
  async function saveDraft() {
    if (!dialog.open || !state || state.error || saving) return;
    const revision = ++generationId;
    try {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = new TextEncoder().encode(JSON.stringify(sent ? receiptDraft() : snapshotDraft()));
      const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await draftKey(), data));
      if (revision === generationId) {
        sessionStorage.setItem(storage, JSON.stringify([...iv, ...sealed]));
        temporaryOnly = false;
      }
    } catch {
      if (revision === generationId) {
        temporaryOnly = true;
        note.textContent = 'This draft is in memory only. Keep this tab open.';
      }
    }
  }
  async function recoverDraft() {
    try {
      const raw = sessionStorage.getItem(storage);
      if (!raw || raw.length > 4000000) return null;
      const bytes = Uint8Array.from(JSON.parse(raw));
      const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, await draftKey(), bytes.subarray(12));
      return JSON.parse(new TextDecoder().decode(data));
    } catch { return null; }
  }
  // Capture edits after control handlers, including dynamically built chat and settings.
  dialog.addEventListener('input', () => queueMicrotask(saveDraft), true);
  dialog.addEventListener('click', (event) => {
    if (event.target.closest('.gb-choices, .gb-gallery, .gb-patch, .gb-modes')) queueMicrotask(saveDraft);
  });
  let quick = true, portableData = '';
  let state = null, round = null, first = false, saving = false, step = 0, sent = false;
  let looks = [], expanded = false, query = '', listening = 0, load = 0;
  const post = async (action, data = {}) => {
    const body = new URLSearchParams({ token, action, ...data });
    const r = await fetch(location.pathname, { method: 'POST', credentials: 'same-origin', headers: { accept: 'application/json' }, body });
    return r.json();
  };
  const get = async (name) => {
    const response = await fetch('api/' + name, { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' } });
    if (!response.ok) throw new Error('Page unavailable');
    return response.json();
  };
  const getFields = (complete = false) => {
    const fields = Object.fromEntries(Array.from(new FormData(form), ([key, value]) => {
      const numeric = (key === 'hours' || key === 'minutes') && value !== '';
      return [key, numeric ? String(Number(value)) : String(value).trim()];
    }));
    if (answers.length) fields.clarifications = JSON.stringify(questionList.map((q, i) => {
      const answer = answers[i].value.trim();
      return complete && quick && !answer && i < (round?.plan.questions?.length || 0)
        ? { ...q, answer: deferred, deferred: true } : { ...q, answer };
    })
      .filter((q, i) => !complete || i < (round?.plan.questions?.length || 0) || q.answer));
    if (picks.length) fields.targets = JSON.stringify(picks.map((p) => {
      if (p.kind !== 'gameplay') return p;
      // A preview finishing in the background isn't a draft edit. Keep chat's snapshot
      // stable and include sampled colors only when copying or sending the complete brief.
      const colors = complete ? palettes.get(match(p)?.id) : undefined;
      return { ...p, colors };
    }));
    if (portableData) fields.portable = portableData;
    return fields;
  };
  function chatFields(fields) {
    // Chat's older protocol knows only the desktop vocabulary. Keep the full draft locally.
    const { portable, ...known } = fields;
    for (const { control, max } of counted) if (known[control.name]?.length > max) delete known[control.name];
    const custom = [];
    for (const key of ['world', 'camera', 'players']) if (known[key] !== undefined && !options[key].includes(known[key])) {
      custom.push(key + ': ' + known[key]);
      known[key] = options[key][0];
    }
    if (custom.length) known.constraints = [known.constraints, ...custom].filter(Boolean).join('\n').slice(0, limits.constraints);
    return known;
  }
  function apply(fields) {
    if (fields.loop || fields.goal) manualPlay = true;
    if (fields.world !== undefined) manualWorld = fields.world !== 'Open';
    for (const [key, value] of Object.entries(fields)) {
      const control = form.elements.namedItem(key);
      discardUndo.get(control)?.();
      if (control instanceof HTMLSelectElement && ['world', 'camera', 'players'].includes(key) && ![...control.options].some((o) => o.value === value)) control.append(h('option', { value }, value || 'Unspecified'));
      if (control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement || control instanceof RadioNodeList) control.value = String(value);
    }
  }
  const search = h('input', { type: 'search', placeholder: 'Search styles or genres', 'aria-label': 'Search styles or genres', maxlength: 80 });
  const searchBox = assisted(search, 'search', 'Style search');
  search.addEventListener('input', () => { query = search.value.trim().toLowerCase(); drawLooks(); });
  const showMore = btn('All styles', () => {
    expanded = !expanded;
    gallery.hidden = false;
    showMore.textContent = expanded ? 'Show less' : 'All styles';
    searchBox.hidden = !expanded;
    discardUndo.get(search)();
    search.value = query = '';
    drawLooks();
    if (expanded) search.focus();
  }, '', 'btn-sm');
  searchBox.hidden = true;
  function picture(s) {
    const img = h('img', { alt: '', loading: 'lazy', src: s.src, class: s.pixelated ? 'gb-pixel' : '' });
    img.addEventListener('error', () => { img.hidden = true; });
    return img;
  }
  function syncArt() {
    if (!art.value.trim()) form.elements.namedItem('styleId').value = '';
  }
  art.addEventListener('input', syncArt);
  // A gallery example has no bearing on the actual frame's colors. Cache by the
  // content-bound image ID, and paint only the row belonging to that version.
  const palettes = new Map();
  function framePalette(frame) {
    if (!generated(frame)) return null;
    const row = h('div', { class: 'gb-palette', role: 'group', 'aria-label': 'Target colors' });
    const draw = (colors) => fill(row, ...colors.map((hex) =>
      h('span', { title: hex, role: 'img', 'aria-label': hex, style: 'background:' + hex })));
    if (palettes.has(frame.id)) { draw(palettes.get(frame.id)); return row; }
    const img = new Image();
    img.onload = () => {
      const width = img.naturalWidth, height = img.naturalHeight;
      if (width * height > 8 * 1024 * 1024) return;
      const canvas = h('canvas', { width, height });
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0);
      const hex = targetColors(ctx.getImageData(0, 0, width, height));
      if (!hex.length) return;
      palettes.set(frame.id, hex);
      draw(hex);
    };
    img.src = frame.src;
    return row;
  }
  const pickedLook = (f) => looks.find((s) => f.styleId ? s.id === f.styleId : !f.styleName && f.art === s.name);
  function drawLooks() {
    const f = getFields();
    const ids = f.world === '3D' ? ['cozy-3d','voxel','toon-cel','ps1-bright','claymation','stylized-pbr']
      : ['snes-16bit','watercolour','cozy-3d','comic-halftone','storybook','synthwave'];
    const suggested = suggestedLooks.map((name) => looks.find((s) => s.name === name)).filter(Boolean);
    const short = suggested.length === 3 ? suggested : ids.slice(0,3).map((id) => looks.find((s) => s.id === id)).filter(Boolean);
    const picked = pickedLook(f);
    const examples = short.length ? short : looks.slice(0,3);
    const outside = picked && !examples.includes(picked);
    suggestionLabel.textContent = expanded ? 'All styles' : outside ? 'Your pick and alternatives' : suggested.length === 3 ? 'Suggested for your game' : 'Style examples';
    const list = expanded ? looks.filter((s) => [s.name,s.id,s.tags].join(' ').toLowerCase().includes(query)) :
      outside ? [picked, ...examples.slice(0,2)] : examples;
    gallery.classList.toggle('gb-expanded', expanded);
    more.hidden = !looks.length;
    fill(gallery, list.length ? list.map((s) => {
      const b = h('button', { type: 'button', title: s.name, 'aria-pressed': String(picked === s) },
        picture(s), h('span', null, s.name), icon('check-circle'));
      b.dataset.style = s.id;
      b.addEventListener('click', () => {
        const prior = art.value.trim();
        if (mainTarget()?.styleId !== s.id) customStyle.clear();
        apply({ styleId: s.id });
        if (!prior || prior === f.styleName || looks.some((s) => s.name === prior)) art.value = s.name;
        if (expanded) { showMore.click(); main.scrollTop = 0; }
        art.dispatchEvent(new Event('input', { bubbles: true }));
      });
      return h('div', { class: 'gb-look' }, b, styleUiButton(K, dialog, s));
    }) : small(looks.length ? 'No match. Try another style or describe it below.' : 'Describe a look below.'));
  }
  // Every question is written by the agent for this game: Studio has none of its own. The plan's come first and keep their
  // positions in the reply; without them the page asks the agent, before there is an idea too (recommendations).
  let questionList = [], currentQuestion = 0;
  const questionStatus = h('div', { class: 'gb-suggest', role: 'status' });
  const questionTitle = h('h3', { tabindex: -1 });
  const trail = h('div', { class: 'gb-trail' });
  const checkpoint = h('div', { class: 'gb-checkpoint' });
  // Why the last request for questions brought none, said where the page asks for them: its one button asks again.
  let noQuestions = '';
  const originalAnswers = () => answers.slice(0, round?.plan.questions?.length || 0).map((a) => a.value.trim() || (quick ? deferred : ''));
  const answered = () => answers.filter((line) => line.value.trim() && line.value.trim() !== deferred).length;
  const pitchKey = () => JSON.stringify([pitch.value.trim(), titleInput.value, world.value]);
  // The questions on the page looked for an idea, and now there is one: the ones about this game are still to come.
  const ideaFound = () => !!pitch.value.trim() && !!questionSeed && !JSON.parse(questionSeed)[0];
  // The first set needs answers in Full: the plan's questions, else the three Studio asked for. Later ones are optional.
  const firstSet = () => round?.plan.questions?.length || (ideaFound() ? 0 : found + 3);
  // Gameplay is the agent's own words until the owner writes there. Before those arrive, and with no agent, it holds the
  // idea and the answers. Each is whole: a line with no room left stays out, as the brief carries every one by itself.
  const playLines = () => [pitch.value.trim(), ...answers.map((a) => a.value.trim()).filter((s) => s !== deferred)].filter(Boolean);
  const playKey = () => manualPlay ? '' : JSON.stringify(playLines());
  const playStatus = h('div', { class: 'gb-suggest', role: 'status' });
  function seedGameplay() {
    if (!playStarted || manualPlay) return;
    const next = written.seed === playKey() ? written.text : playLines().reduce((all, line) => {
      const longer = all ? all + '\n' + line : line;
      return longer.length > limits.loop ? all : longer;
    }, '');
    if (loop.value === next) return;
    loop.value = next;
    discardUndo.get(loop)();
  }
  loop.addEventListener('input', () => {
    if (!manualPlay) chat.cancelPicks('loop');
    manualPlay = true;
    beingWritten(false);
  });
  function beingWritten(on, ...status) {
    playField.classList.toggle('gb-being-written', on);
    fill(playStatus, ...status);
  }
  function writeGameplay(manual = false) {
    if (!state?.editable || !playStarted) return;
    if (manualPlay || !pitch.value.trim() || written.seed === playKey()) { beingWritten(false); return; }
    const seed = playKey();
    const stay = (message) => beingWritten(false, small(message), btn('Ask again', () => writeGameplay(true), 'refresh', 'btn-sm btn-quiet'));
    beingWritten(true, small('Your agent is writing this…'), btn('Cancel', () => chat.declinePicks('loop'), '', 'btn-sm btn-quiet'));
    chat.requestPicks('loop', { stamp: playKey,
      result: ([text]) => {
        const before = loop.value;
        written = { seed, text };
        beingWritten(false);
        update();
        keepUndo.get(loop)(before);
        saveDraft();
      },
      error: (message) => {
        // An answer changed meanwhile: that is a new text to ask for, not a miss.
        if (manualPlay) beingWritten(false);
        else if (playKey() !== seed && step !== 0 && step !== 6) writeGameplay();
        else stay(message);
      },
      declined: () => stay('These are your own words.'),
      again: () => writeGameplay(),
    }, manual);
  }
  function addQuestion({ deferred: open = false, ...q }) {
    const i = answers.length;
    questionList.push(q);
    const line = h('textarea', { rows: 1, maxlength: 400, placeholder: 'Or write your own answer', 'aria-label': q.prompt, required: i < firstSet() });
    line.value = open || q.answer === deferred ? '' : q.answer || '';
    answers.push(line);
    const choices = h('div', { class: 'gb-choices' });
    // The first portable choice is a command. Restore the imported answer even after an edit.
    const source = portableData && q.choices[0] === 'Keep this answer'
      ? JSON.parse(portableData).answers?.find((row) => row.question === q.prompt) : null;
    const choiceValue = (j) => j === 0 && source ? source.answer : q.choices[j];
    const paint = () => {
      [...choices.children].forEach((b) => {
        b.setAttribute('aria-pressed', String(line.value === choiceValue(Number(b.dataset.index))));
      });
      if (trail.children[i]) trail.children[i].classList.toggle('gb-done', !!line.value.trim());
    };
    for (const [j, choice] of q.choices.entries()) {
      if (!j && source && !source.answer.trim()) continue;
      const pick = btn(choice, () => replace(line, choiceValue(j)));
      pick.dataset.index = String(j);
      if (q.recommended === choice) pick.append(small('Recommended'));
      pick.append(icon('check-circle'));
      choices.append(pick);
    }
    line.addEventListener('input', paint);
    paint();
    questions.append(h('fieldset', { hidden: true }, h('legend', { hidden: true }, q.prompt), choices, h('label', { class: 'gb-own' }, 'Your answer', assisted(line, 'answer:' + i, q.prompt))));
  }
  function showQuestions(saved, index) {
    questionList = [];
    answers.length = 0;
    fill(questions);
    const prior = saved ? JSON.parse(saved) : [];
    const asked = round?.plan.questions || [];
    for (const [i, q] of asked.entries()) addQuestion({ ...q, answer: prior.find((item) => item.prompt === q.prompt)?.answer || round.answers?.[i] || '' });
    // An unanswered row in a draft nobody signed (no questionSeed, no import) is a stock question of an earlier version.
    const kept = prior.filter((q) => !asked.some((item) => item.prompt === q.prompt) && (questionSeed || portableData || q.deferred || q.answer.trim()));
    for (const q of kept) if (answers.length < maxQuestions) addQuestion(q);
    currentQuestion = index ?? Math.max(0, answers.findIndex((a) => !a.value.trim()));
  }
  function turnTo(i) {
    currentQuestion = i;
    go(6, true, true);
  }
  function drawQuestion() {
    const q = questionList[currentQuestion];
    trail.setAttribute('aria-label', 'Question progress');
    fill(trail, ...answers.map((a, i) => {
      const b = btn(String(i+1), () => turnTo(i), '', a.value.trim() ? 'gb-done' : '');
      b.setAttribute('aria-label', 'Question ' + (i+1));
      if (currentQuestion === i) b.setAttribute('aria-current', 'step');
      return b;
    }));
    [...questions.children].forEach((field, i) => { field.hidden = i !== currentQuestion; });
    questionTitle.textContent = q ? q.prompt : answers.length ? 'Want to go a little deeper?' : 'Questions from your agent';
    questions.hidden = questionTitle.hidden || !q;
    checkpoint.hidden = !!q || !answers.length;
    if (!q && answers.length) {
      const more = state.editable && answers.length + 3 <= maxQuestions;
      if (!more) questionTitle.textContent = 'Your answers are ready';
      fill(checkpoint, small(!more ? 'You can refine any answer or add details in Agent Chat.' : noQuestions || 'Your agent can ask more, or move on to gameplay.'),
        more && btn('Ask me more', () => recommendations(6, true), 'plus'),
        answers.map((a,i) => a.value.trim() && h('button', { type:'button', on: { click: () => turnTo(i) } },
          h('span', null, small(questionList[i].prompt), a.value), icon('pen'))));
    }
  }
  let serviceLoad = 0;
  async function services(initial = false) {
    const seq = ++serviceLoad;
    try {
      const config = await get('interview-services');
      if (seq !== serviceLoad || !(dialog.open || settingsPage)) return;
      if (initial && config.firstUse && !sent && !round?.plan.review) openSetup(true);
      const key = config.providers.find((p) => p.id === 'openai')?.state;
      hasKey = key === 'verified' || key === 'configured';
      noKey = key === 'missing';
      const cards = () => config.providers.map((p) => {
        const button = btn('Add key', async () => {
          button.disabled = true;
          try {
            const reply = await post('interview-connect', { provider: p.id });
            if (seq === serviceLoad && button.isConnected) serviceNote.textContent = reply.ok
              ? 'Enter the ' + p.name + ' key in the secure window, then refresh here. No window? Request secure setup in Agent Chat.'
              : reply.error;
          } catch { serviceNote.textContent = 'Could not open the secure window. You can continue without a key.'; }
          finally { button.disabled = false; serviceNote.scrollIntoView({ block: 'nearest' }); }
        }, 'plus', 'btn-sm');
        button.setAttribute('aria-label', 'Add key for ' + p.name);
        const word = { verified: 'Verified', configured: 'Configured', unavailable: 'Unavailable' }[p.state];
        const state = p.state === 'missing' ? button : h('span', { class: 'pill' }, word);
        const row = h('div', { class: 'gb-provider' }, icon(({ image: 'image', audio: 'sound', '3d': 'cube' })[p.kind]),
          h('div', null, h('b', null, p.name), small(p.purpose)), p.id !== 'openai' && state);
        if (p.id !== 'openai') return row;
        return h('div', { class: 'gb-openai' }, row, way('API key', 'Recommended',
          'The newest GPT Image, or a version you pin. Can edit and follow reference pictures. OpenAI charges for each picture.', state), planRow, makerRow);
      });
      // Keep the focused button, and the one plan row, in place when a background refresh found no changes.
      const mark = JSON.stringify(config.providers.map((p) => [p.id, p.state]));
      if (providers.dataset.status !== mark) {
        fill(providers, cards());
        providers.dataset.status = mark;
      }
      connectionTools.hidden = !config.providers.length;
      drawPlan();
      if (!initial) serviceNote.textContent = 'Connections refreshed. No paid calls made.';
    } catch {
      if (seq === serviceLoad) serviceNote.textContent = 'Could not check connections. Continue without keys or refresh.';
    }
  }
  // OpenAI connects two ways. They can do different things, so each says what before it is chosen.
  let hasKey = false, noKey = false, plan = null, planLoad = 0;
  const planRow = h('div'), planNote = h('small', { role: 'status' });
  const way = (name, tag, text, control) => h('div', { class: 'gb-provider gb-way' },
    h('div', null, h('b', null, name, tag && h('span', { class: 'pill' }, tag)), small(text)), control);
  const makerSelect = h('select', { 'aria-label': 'Make OpenAI pictures with' },
    [['openai', 'API key (recommended)'], ['codex', 'ChatGPT plan'], ['ask', 'Ask in each game']].map(([value, text]) => h('option', { value }, text)));
  const makerRow = h('label', { class: 'gb-provider gb-way' }, h('div', null, h('b', null, 'Make pictures with'), small('For every game. A game that names its own service keeps it.')), makerSelect);
  makerSelect.addEventListener('change', () => choosePlan(makerSelect.value));
  async function choosePlan(provider) {
    makerSelect.disabled = true;
    planRow.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    let problem = 'Could not confirm the change. Refresh to check.';
    try {
      const reply = await post('interview-pictures', { provider });
      if (!reply.ok && reply.error) problem = reply.error;
      if (!reply.ok || reply.choice !== provider) throw new Error('Not saved');
      problem = '';
    } catch { /* said below, beside what is really saved */ }
    await readPlan();
    planNote.textContent = problem || (provider === 'codex' ? 'Saved. Codex makes the pictures in every game. Your agent asks before using a paid key instead.' :
      provider === 'openai' ? 'Saved. Your API key makes the pictures in every game. Each one is charged.' : 'Saved.');
    (makerRow.hidden ? planRow.querySelector('button') : makerSelect)?.focus({ preventScroll: true });
  }
  function drawPlan() {
    const on = plan?.choice === 'codex';
    // With no key the plan is what is left, so it is in use without being chosen and there is nothing to turn off.
    const only = noKey && !!plan?.signedIn && (on || plan.choice === 'ask');
    const why = 'Codex makes your pictures while you have no API key.';
    if (only && !on) planNote.textContent = why;
    else if (planNote.textContent === why) planNote.textContent = '';
    const both = hasKey && !!plan && (plan.ready || on);
    makerRow.hidden = !both;
    makerSelect.disabled = false;
    if (plan) makerSelect.value = plan.choice || '';
    const control = !plan ? null : only ? h('span', { class: 'pill' }, 'In use') : both || !plan.ready && !on ? h('span', { class: 'pill' }, plan.ready ? 'Ready' : 'Not ready') :
      btn(on ? 'Stop using' : 'Use plan', () => choosePlan(on ? 'ask' : 'codex'), on ? 'x' : 'plus', 'btn-sm');
    if (control && control.tagName === 'BUTTON') control.setAttribute('aria-label', (on ? 'Stop using' : 'Use') + ' your ChatGPT plan for pictures');
    fill(planRow, way('ChatGPT plan', !hasKey && 'No key needed',
      'OpenAI picks the model. Makes new PNG pictures from words, with no edits or reference pictures. Counts toward your Codex limits instead of a charge per picture.', control),
    planNote);
  }
  async function readPlan() {
    const seq = ++planLoad;
    try {
      const result = await get('interview-pictures');
      if (!('choice' in result)) throw new Error('Plan unavailable');
      if (seq !== planLoad) return;
      plan = result;
      planNote.textContent = !result.choice ? 'Your last choice could not be read. Choose again.' : result.ready && result.choice !== 'codex' ? '' :
        result.ready ? 'In use for every game. A game that names its own service keeps it.' : result.note;
    } catch {
      if (seq === planLoad) planNote.textContent = 'Could not check Codex. Refresh to try again.';
    }
    if (seq === planLoad) drawPlan();
  }
  const connectionTools = h('div', { class: 'gb-connections' }, h('div', { class: 'gb-more' },
    h('b', null, 'Optional connections'), btn('Refresh', () => { services(); readPlan(); }, 'refresh', 'btn-sm btn-quiet')),
    providers, small('Add keys in a secure window. Never put a key in the brief or chat. Only services marked Verified have passed a connection check.'));
  // Coming back from signing in to Codex shows the plan as ready without a reload.
  const refresh = () => {
    if (!settingsPage && !setup.open) return;
    services();
    if (!plan?.ready) readPlan();
  };
  // A dialog inside the brief form keeps the user's spending and sourcing choices in FormData.
  const setup = h('dialog', { class: 'gb-setup', 'aria-labelledby': 'gb-setup-heading' });
  const setupTitle = h('h3', { id: 'gb-setup-heading', tabindex: -1 });
  const setupHelp = small('');
  const setupDone = btn('Done', () => setup.close(), 'check', 'btn-primary');
  const setupButton = btn('Settings', () => openSetup(false), 'key', 'btn-sm gb-preferences');
  setupButton.title = 'Interview settings and services';
  setupButton.setAttribute('aria-haspopup', 'dialog');
  const imagesMode = choose('imagery');
  imagesMode.value = 'Make target frames';
  function openSetup(intro) {
    if (setup.open || !dialog.open || !state?.editable || sent || round?.plan.review) return;
    first = intro;
    setupTitle.textContent = intro ? 'Welcome to Pixel River' : 'Interview settings';
    setupHelp.textContent = intro
      ? 'Connect tools for game art, music and 3D models here. You can start without a key and come back to Settings at any time.'
      : 'Manage services and decide how your agent should source and review assets.';
    fill(setupDone, icon(intro ? 'right' : 'check'), intro ? 'Start interview' : 'Done');
    showReviewRule();
    setup.showModal();
    setup.scrollTop = 0;
    setupTitle.focus({ preventScroll: true });
    if (!intro) services();
    readPlan();
  }
  setup.addEventListener('close', () => {
    if (first) {
      first = false;
      post('interview-seen').catch(() => {});
      if (step === 0) pitch.focus({ preventScroll: true });
    }
    if (dialog.open && !sent && state?.editable && !round?.plan.review) {
      update();
      if (!artBusy) readImages();
      if (step === 7) drawArt();
    }
  });
  const reviewRule = choose('approval');
  const reviewHint = h('small', { id: 'gb-review-rule' });
  reviewRule.setAttribute('aria-describedby', reviewHint.id);
  function showReviewRule() {
    reviewHint.hidden = reviewRule.value !== 'Review early art';
    reviewHint.textContent = reviewHint.hidden ? '' : 'You review the first result per group and setup. Your agent reviews matches. Changing the provider, recipe or settings needs a new review.';
  }
  reviewRule.addEventListener('change', showReviewRule);
  const costs = choose('costs');
  const costRule = small('No paid calls in this game. Ask your agent to change it.');
  costRule.hidden = true;
  function spendingRule(on) {
    noPaid = on;
    costRule.hidden = !on;
    for (const option of costs.options) option.disabled = on && option.value !== 'No paid generation';
    if (on) costs.value = 'No paid generation';
  }
  pages[4].hidden = false;
  pages[4].append(connectionTools, serviceNote, field('Generation costs', costs), costRule,
    row(field('Asset sources', choose('assets')), field('Art review', reviewRule)), reviewHint);
  setup.append(h('div', { class: 'gb-more' }, setupTitle, K.iconBtn('x', 'Close settings', () => setup.close())), setupHelp, pages[4],
    h('div', { class: 'gb-setup-end' }, small('Connecting a service never authorizes spending.'), setupDone));
  const modeQuick = btn('Quick', () => changeMode(true));
  const modeFull = btn('Full', () => changeMode(false));
  const modes = h('div', { class: 'gb-modes', role: 'group', 'aria-label': 'Interview mode' }, modeQuick, modeFull);
  const ideaScope = h('div', { class: 'gb-scope' });
  const fullScope = h('div', { class: 'gb-scope' });
  const uiChoices = cards('uiMode', 'How much interface do players need?', options.uiMode.map((mode) => uiModes[mode]));
  // Draw the same boat in each sketch. Only where the information appears changes.
  function sketchMode(mode) {
    const svg = K.sv('svg', { viewBox: '0 0 96 60', class: 'gb-ui-sketch', 'aria-hidden': 'true', fill: 'currentColor' });
    const path = (d, opacity = 1) => svg.append(K.sv('path', { d, opacity }));
    const dot = (cx, cy, r) => svg.append(K.sv('circle', { cx, cy, r }));
    path('M0 31L12 18L24 27L35 21L51 34L68 25L76 30L88 16L96 24V37H0Z', .14);
    path('M0 36Q12 33 24 36T48 36T72 36T96 36V60H0Z', .21);
    path('M33 33H60L54 39H38ZM45 14V31H35ZM47 17L56 31H47Z', .84);
    if (mode === 'Standard' || mode === 'Detailed') {
      for (const x of [8,16,24]) dot(x, 8, 2.7);
      path('M76 6H90V10H76Z');
    }
    if (mode === 'Minimal') dot(8, 8, 2.6);
    if (mode === 'Detailed') path('M5 14H29V17H5ZM5 20H20V23H5ZM29 47H37V55H29ZM39 47H47V55H39ZM49 47H57V55H49ZM59 47H67V55H59ZM72 15H90V32H72Z');
    if (mode === 'Contextual') {
      path('M58 8H77V19H69L64 24V19H58Z');
      path('M65 30L68 25L71 30V38H65Z', .85);
    }
    if (mode === 'Diegetic') {
      path('M0 39L29 48H67L96 39V60H0Z', .55);
      svg.append(K.sv('circle', {cx:48, cy:49, r:9, fill:'var(--surface-1)', stroke:'currentColor', 'stroke-width':2}));
      path('M46 49L54 43L50 51Z');
      dot(48, 49, 2);
    }
    if (mode === 'Interface-led') {
      for (const x of [7,36,65]) {
        const y = x === 36 ? 7 : 14;
        svg.append(K.sv('rect', { x, y, width:24, height:36, rx:3, fill:'var(--surface-1)', stroke:'currentColor', 'stroke-width':2 }));
        dot(x + 12, y + 13, 6);
        path('M' + (x+5) + ' ' + (y+24) + 'h14v3h-14Z');
      }
    }
    return svg;
  }
  for (const card of uiChoices.querySelectorAll('label')) card.prepend(sketchMode(card.querySelector('input').value));
  const uiSummary = h('span');
  const quickUi = group(uiSummary, uiChoices);
  quickUi.className = 'gb-quick-ui';
  const fullUi = h('div', { class: 'gb-ui-choices' });
  const uiPair = h('div', { class: 'gb-ui-pair' });
  pages[9].append(headline('Menus & HUD', 'Choose how much stays on screen. The menus themselves are designed for this game.'), fullUi, uiPair);
  const scope = h('div', { class: 'gb-scope-controls' },
    cards('finish', 'Game finish', ['Fast, simple shapes', 'Custom art for key subjects', 'Distinctive art throughout'], ['box','pen','sparkle']),
    cards('length', 'First playthrough', options.length.map((length) => length === 'Custom' ? 'Set minutes' : playMinutes({ length }) + ' min')), custom, quickUi);
  fullScope.append(scope);
  const world = choose('world');
  let manualWorld = false;
  world.hidden = true;
  // Quick shares Full's field. Follow an unambiguous dimension until the creator
  // picks one (including deliberately clearing a suggestion back to Open).
  world.addEventListener('input', () => { manualWorld = true; });
  function pitchWorld() {
    const idea = pitch.value.toLowerCase();
    const dimensions = new Set();
    for (const hit of idea.matchAll(/\b(2\.5|2|3)\s*[-‑]?\s*d\b|\b(two|three)[ -]dimensional\b/g)) {
      if (/\b(?:no|not|never|without|avoid|non|instead of|rather than)[ -]+(?:(?:a|an|any|the|in)\s+)?$/.test(idea.slice(0, hit.index))) continue;
      if (/^[ -]+(?:audio|sound|printing|printer|glasses|assets?|models?|sprites?|effects?|textures?|backgrounds?)\b/.test(idea.slice(hit.index + hit[0].length))) continue;
      dimensions.add((hit[1] || (hit[2] === 'two' ? '2' : '3')) + 'D');
    }
    return dimensions.size === 1 ? [...dimensions][0] : 'Open';
  }
  const worlds = h('div', { class: 'gb-worlds', role: 'group', 'aria-label': 'World' },
    ['2D','2.5D','3D'].map((value) => btn(value, () => {
      world.value = world.value === value ? 'Open' : value;
      world.dispatchEvent(new Event('input', { bubbles: true }));
    })));
  const moreScope = group('Build details', field('Build time in hours', number('hours', 1000, 'No limit')),
    field('Content targets', writing('content', 'Levels, chapters, rewards or special features')),
    field('Other requirements', writing('constraints', 'Engine, frame rate, accessibility, spending limit…')));
  const suggestionLabel = h('b', null, 'Style ideas');
  const styleStatus = h('div', { class: 'gb-suggest', role: 'status' });
  const ideaImage = h('div', { class: 'gb-idea-image' });
  const uploadIdea = btn('Image', () => picker.click(), 'image', 'btn-sm');
  const sketchButton = btn('Draw', () => openSketch(), 'pen', 'btn-sm');
  // Full goes on to these questions by itself. Quick offers them where the idea was taken, and comes back here.
  const askIdea = btn('Three questions about it', () => { delete declined.questions; go(6); }, 'chat', 'btn-sm');
  const briefTools = h('div', { class: 'gb-idea-tools' }, askIdea, sketchButton, uploadIdea, ideaImage);
  const idea = field('Game idea', pitch);
  // Browser voice input is opt-in. A recognition result can only append to the original text.
  const Voice = Reflect.get(window, 'SpeechRecognition') || Reflect.get(window, 'webkitSpeechRecognition');
  let voice = null;
  if (Voice) {
    const dictate = btn('Voice', () => {
      if (voice) { voice.stop(); return; }
      const before = pitch.value;
      const recognizer = new Voice();
      voice = recognizer;
      dictate.textContent = 'Stop voice';
      recognizer.onresult = (event) => {
        if (voice !== recognizer || !dialog.open || step !== 0) return;
        const spoken = event.results[0][0].transcript;
        const value = [before.trim(), spoken].filter(Boolean).join(' ');
        if (before === pitch.value && value.length <= pitch.maxLength) replace(pitch, value);
        else note.textContent = 'Your idea changed or is too long. Voice input was skipped.';
      };
      recognizer.onerror = () => { note.textContent = 'Voice unavailable. Type your idea instead.'; };
      recognizer.onend = () => { voice = null; dictate.textContent = 'Voice'; };
      try { recognizer.start(); } catch { recognizer.onerror(); recognizer.onend(); }
    }, '', 'btn-sm');
    dictate.title = 'Dictate with your browser’s speech service';
    idea.querySelector('.gb-tools').append(dictate);
    idea.classList.add('gb-voice');
  }
  const titleInput = writing('title', 'Name your game', 1);
  const writingArea = h('div', { class: 'gb-writing' }, idea, field('Title (optional)', titleInput), briefTools);
  const dimensions = h('div', { class: 'gb-dimensions' }, h('b', null, 'World'), worlds);
  pages[0].append(headline('What do you want to make?'), world,
    h('div', { class: 'gb-concept' }, writingArea, dimensions, ideaScope));
  pages[6].append(trail, questionTitle, questionStatus, questions, checkpoint);
  const priorGoal = field('Goal and stakes', goal);
  const playField = countedField('What players do and how they win', loop);
  playField.append(playStatus);
  pages[1].append(headline('Gameplay'), playField, priorGoal,
    group('Player and camera', row(field('Platform', choose('target')), field('Players', choose('players'))), field('Camera', choose('camera'))),
    btn('More questions', () => turnTo(answers.length), 'chat', 'btn-sm btn-quiet gb-more-questions'));
  more.append(suggestionLabel, showMore);
  const customStyle = styleComposer();
  const imageryField = field('Visual target', imagesMode);
  const extraStyle = group('Style and target options', imageryField, references, field('Style ID', writing('styleId', 'Optional style identifier', 1)),
    field('Custom style name', writing('styleName', 'Optional title', 1)),
    field('Style description', writing('styleDescription', 'Palette, lighting, shapes and textures', 3)));
  const artField = countedField('Art direction', art);
  pages[2].append(h('div', { class: 'gb-style-head' }, headline('Choose a style'), more), styleStatus, searchBox, gallery, artField,
    h('div', { class: 'gb-style-tools' }, customStyle.panel, extraStyle));
  pages[3].append(headline('Quality & length'), fullScope, moreScope);
  pages[5].append(headline('Review your game'), review);
  // Only selected files cross the interview boundary. Draft thumbnails are local to this project.
  const kinds = { gameplay: 'Main target', character: 'Character', menu: 'Menu', environment: 'Environment', other: 'Other' };
  const guidance = {
    gameplay: 'A mock screenshot in mid-play. Show the next decision through action, level geometry and readable game-specific cues. Keep critical play space clear. No title art.',
    character: 'Only a clean character model sheet. Show the requested character in several full-body poses on a plain background. No text, labels, logos, borders, diagrams, scenes or UI.',
    menu: 'The requested menu as the player sees it. Carry over shapes, materials and lettering from the game world. Show a legible title, one clear primary action and visible focus.',
    environment: 'An environment study showing the level layout, lighting and landmarks.',
    other: 'A single, close visual study of the requested subject. Fill the image with that subject. No branding, text, callouts, panels, diagrams or UI.',
  };
  let picks = [], images = [], kind = 'gameplay', artBusy = false, artVersion = 0;
  // What can make a picture here. The ChatGPT plan (codex) takes no reference picture and charges nothing for one.
  let makers = [], drawingWith = '';
  // The project's own rule: no paid calls. It holds over the choice in Settings.
  let noPaid = false;
  const makerOf = (source) => !source && makers.includes('codex') ? 'codex' :
    makers.includes('openai') && getFields().costs !== 'No paid generation' ? 'openai' : '';
  const orderWords = (maker) => maker === 'codex' ? 'ChatGPT plan' : '1 paid image';
  let artNotice = '', loaded = false, using = '', asked = '', generation = '', finishedKind = '';
  const directions = new Map();
  const extras = h('div', { class: 'gb-extras' });
  const picker = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  const imagePrompt = h('textarea', { rows: 2, maxlength: imagePromptLimit, 'aria-label': 'Image direction', placeholder: 'Try “Brighten the player”' });
  const categories = h('div', { class: 'gb-kinds', role: 'group', 'aria-label': 'Image type' });
  const controls = h('div', { class: 'gb-gen' });
  const candidates = h('div', { class: 'gb-options' });
  const info = h('div', { class: 'gb-art-info', role: 'status' });
  const attach = h('div', { class: 'gb-attach' });
  const drawer = h('div', { class: 'gb-drawer' });
  const previewDialog = h('dialog', { class: 'gb-zoom', 'aria-label': 'Image preview' });
  dialog.append(previewDialog);
  // Use the same normalized boxes, freehand strokes, pins and Keep/Change tools as Look review.
  // Saving is local until the creator generates an edit or sends a selected target in the brief.
  let marking = null;
  const marks = new Map();
  const editor = h('dialog', { class: 'gb-markup app', 'aria-label': 'Mark up target' });
  document.body.append(editor);
  function editTarget(im) {
    if (!notes?.shell || editor.open || artBusy) return;
    const title = frameName({ kind, label:subject });
    const points = notesOn(im);
    const save = async (body) => {
      const items = JSON.parse(body.get('items'));
      marks.set(markKey(im), items);
      for (const p of picks) if (holdsNotes(p, im)) p.points = items;
      using = im.id;
      artNotice = '';
      await saveDraft();
      return { ok: true, json: {} };
    };
    marking = notes.kit(K, {
      ink: notes.shell.ink, limits: { ...notes.shell.limits, items: 12, text: 500, penPoints: 400 },
      tags: [['like','Like'],['dislike','Dislike'],['idea','Idea']],
      mod: /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl',
      token: '', toast: { show: (o) => { artNotice = o.text; } }, autoName: notes.autoName,
      post: save, notes: () => [], frameUrl: () => '', title: () => 'Mark up target',
      sub: () => title, hint: () => 'Highlight an area or add a note', nameExample: '', saves: true, crisp: true,
      onClose: () => {
        editor.close();
        marking = null;
        drawArt();
        update();
        candidates.querySelector('.gb-mark')?.focus({ preventScroll:true });
      },
      onSaved: () => {}, onDeleted: () => {},
    });
    // A target has its own name. There is no second name to enter for this set of points.
    marking.el.querySelector('.name-input').closest('section').hidden = true;
    fill(editor, marking.el, ...marking.sheets);
    K.modals(marking.sheets);
    editor.showModal();
    marking.open({ image: im.src, items: points.length ? points : null });
  }
  editor.addEventListener('cancel', (e) => {
    if (e.target === editor) { e.preventDefault(); marking?.close(true); }
  });
  editor.addEventListener('keydown', (e) => {
    if (!marking || marking.sheets.some((sheet) => sheet.open)) return;
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); marking.send(); }
    if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.target.closest('textarea,input')) { e.preventDefault(); marking.undo(); }
  });
  new ResizeObserver(() => marking?.layout()).observe(editor);
  const markKey = (im) => slot() + '/' + im.id;
  const holdsNotes = (p, im) => (forSlot(p) || p.kind === 'reference' && kind === 'gameplay') && match(p)?.id === im.id;
  const notesOn = (im) => im ? marks.get(markKey(im)) ?? picks.find((p) => holdsNotes(p, im))?.points ?? [] : [];
  // The receipt survives closing and refreshing a draft. Resume by polling its ID only.
  const stylesByImage = new Map();
  const styleKey = (f) => JSON.stringify([f.styleId, f.art, f.styleName, f.styleDescription]);
  // Only the in-flight request survives closing the interview. Any remaining paid
  // calls in a set need another explicit click after the creator leaves.
  const basedOn = new Map();
  const omittedFrames = new Set();
  const tracker = h('div', { class:'gb-order', hidden:true });
  const elapsed = h('span', { class:'gb-elapsed' });
  let startedAt = 0, clock = 0, delivered = '', model = '', targetSizes;
  let firstAttempt = false, pendingContext = '', pendingStyle = '', pendingBase = '', artProblem = '', pendingFrames = [];
  function artRequestDraft() {
    return { firstAttempt, generation, pendingContext, pendingStyle, pendingBase, artProblem, finishedKind,
      startedAt, delivered, omittedFrames: [...omittedFrames], styles: [...stylesByImage], basedOn: [...basedOn] };
  }
  // Only update the time text while a request is in flight. Replacing a live region
  // every second would interrupt a reader and steal focus from the return button.
  function trackImage() {
    const busy = !!generation;
    if (!busy && clock) { window.clearInterval(clock); clock = 0; }
    if (busy && !clock) {
      const tick = () => {
        const seconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
        elapsed.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') + ' elapsed';
      };
      tick();
      clock = window.setInterval(tick, 1000);
    }
    const arrived = delivered && images.find((im) => im.id === delivered);
    const message = busy ? (drawingWith === 'codex' ? 'ChatGPT plan · image in progress' : 'OpenAI · 1 paid image in progress') :
      step !== 7 && (arrived ? 'Your image is ready to review.' : artProblem);
    tracker.hidden = !message;
    if (!message) { tracker.removeAttribute('data-state'); return; }
    const key = JSON.stringify([message, step, delivered, pendingFrames.length]);
    if (tracker.dataset.state === key) return;
    tracker.dataset.state = key;
    fill(tracker, h('span', { role:'status' }, message), busy && elapsed,
      step !== 7 ? btn('View target', () => {
        if (step === 5) editing = true;
        go(7);
        if (arrived) { switchKind(arrived.kind, arrived.label); viewVersion(arrived, false); }
      }, 'image', 'btn-sm') :
      small(pendingFrames.length ? 'Leaving keeps this order running and stops the remaining images.' : 'You can continue while this image is being drawn.'));
  }
  function imageContext(f) {
    return JSON.stringify([kind, subject, viewed, using, imagePrompt.value, styleKey(f),
      f.pitch, f.title, f.world, f.camera, f.reference, manualPlay && f.loop, f.goal, f.clarifications, f.costs, f.content, f.finish, f.length, f.minutes,
      picks.map((p) => [p.kind, p.label, p.file, p.hash]), ...(f.uiMode === options.uiMode[0] ? [] : [f.uiMode])]);
  }
  function targetStyleChanged() {
    const im = match(selected('gameplay'));
    return im?.styleId ? im.styleId !== pickedLook(getFields())?.id :
      stylesByImage.has(im?.id) && stylesByImage.get(im.id) !== styleKey(getFields());
  }
  const generated = (im) => im?.source === 'generated' && im.kind !== 'reference';
  function mainTarget() {
    const im = match(selected('gameplay'));
    return generated(im) && im.kind === 'gameplay' && !im.label ? im : null;
  }
  function mainReference() { return match(selected('reference')); }
  function revisionLead(source) {
    if (kind === 'gameplay' || !generated(source) || !forSlot(source)) return null;
    const base = mainTarget();
    return base && base.id !== source.id && base.hash !== source.hash ? base : null;
  }
  function imageSettings(kinds, maker = 'openai') {
    const sizes = [...new Set(kinds.map((key) => key === 'character' ? targetSizes.character : targetSizes.default))];
    return (maker === 'codex' ? 'ChatGPT plan · Codex' : 'OpenAI · ' + model) + ' · ' + sizes.map((size) => size.replace('x', ' × ')).join(' / ');
  }
  function targetPrice(source) {
    return imageSettings([kind], makerOf(source)) + (revisionLead(source) ? ' · 2 references' : source ? ' · 1 reference' : '');
  }
  const earlierTitle = (im) => generated(im) && im.kind === 'menu' && typeof im.menuTitle === 'string' && im.menuTitle !== titleInput.value.trim();
  const earlierUi = (im) => generated(im) && im.uiMode && im.uiMode !== form.elements.namedItem('uiMode').value;
  function firstTargetAvailable() {
    const f = getFields();
    return state?.editable && !firstAttempt && !generation && !artBusy && !saving && loaded && !!makerOf(mainReference()) && !!f.pitch &&
      !selected('gameplay') &&
      !images.some((im) => im.kind === 'gameplay' && im.source === 'generated') &&
      (!selected('reference') || !!mainReference());
  }
  // Image choices are outside the form's inputs. Save once the choice has changed,
  // including uploads that finish after the file picker's input event.
  function artChanged() {
    update();
    drawArt();
    refreshTarget();
    saveDraft();
  }
  function clearNotes(im) {
    marks.set(markKey(im), []);
    for (const p of picks) if (holdsNotes(p, im)) delete p.points;
    artChanged();
  }
  let subject = '', viewed = '';
  const slot = () => kind + '/' + subject;
  const forSlot = (im) => im.kind === kind && (im.label || '') === subject;
  const pickForSlot = () => picks.find(forSlot);
  // The single gameplay slot always names the lead. Other play situations use
  // their own named slots so picking one never displaces the lead.
  const playView = (item) => item.kind === 'other' && /^gameplay\b/i.test(item.label);
  // Keep these outside the generation set. Each additional study needs its own explicit request.
  const uiStudies = [
    { kind: 'other', label: 'HUD variation', prompt: 'Keep the main frame’s scene, camera, player and action fixed. Show another readable arrangement of the same information. Change the interface only.' },
    { kind: 'other', label: 'Interface parts', prompt: 'Show the things this game’s interface is made of, close up on a plain background: each at rest, chosen and in use, and one readout at two values.' },
    { kind: 'menu', label: 'Pause and settings', prompt: 'The game has stopped. Show what this world looks like at that moment, and the things in it the player touches to go on, start over, leave or change the loudness. No box over a dimmed scene, no stacked buttons, no sliders.' },
  ];
  // The agent names the other moment and the subjects of this game: in its plan, or once the main picture is picked.
  // These stand in with no agent, and fit any game.
  const anyMoment = { kind:'other', label:'Gameplay · Another moment', prompt:'Show the last meaningful player action before reaching the goal, with clear progress and a different layout.' };
  const anySubject = { kind:'character', label:'Main character', prompt:'Show the main character in the poses needed for the core actions.' };
  const titleScreen = { kind:'menu', label:'Title screen', prompt:'The way into the game is a place, a thing or a moment in this world, in the game’s own camera and light. What starts the game is obvious at once. No column of buttons beside a picture.' };
  const nameStatus = h('div', { class: 'gb-suggest', role: 'status' });
  // A new title or an edited answer renames nothing. Another idea does.
  const namesKey = () => JSON.stringify([pitch.value.trim(), world.value]);
  let naming = false;
  const isSubject = (item) => item.kind !== 'menu' && !playView(item);
  // On screen the kind of picture is already said by where it stands.
  const frameName = (item) => (item.label || '').replace(/^gameplay · /i, '') || imageLabel(item.kind);
  function suggestions() {
    const plan = [...(named.seed === namesKey() ? named.items : []), ...(round?.plan.artSuggestions || [])]
      .map((item) => ({ ...item, label:item.label.trim().replace(/\s+/g, ' ') }))
      .filter((item, i, all) => all.findIndex((other) => other.label.toLowerCase() === item.label.toLowerCase()) === i);
    const subjects = plan.filter(isSubject);
    const moment = plan.find(playView);
    const ideas = [moment || !naming && anyMoment, plan.find((item) => item.kind === 'menu') || titleScreen,
      ...(subjects.length ? subjects : naming ? [] : [anySubject])].filter(Boolean);
    for (const item of plan) if (!ideas.includes(item)) ideas.push(item);
    ideas.push(...uiStudies);
    for (const { kind, label } of [...picks,...images]) if (label && kinds[kind])
      ideas.push({ kind, label, prompt:'Match the main frame and focus on ' + frameName({ kind, label }) + '.' });
    return ideas.filter((item, i) => ideas.findIndex((other) => item.kind === other.kind && item.label === other.label) === i);
  }
  function nameTargets(manual = false) {
    if (!state?.editable || quick || !mainTarget() || !pitch.value.trim() || named.seed === namesKey()
      || (round?.plan.artSuggestions || []).some(isSubject)) return;
    const settle = (...status) => {
      naming = false;
      fill(nameStatus, ...status);
      drawArt();
      syncForward();
    };
    const general = (message) => settle(small(message), btn('Ask again', () => nameTargets(true), 'refresh', 'btn-sm btn-quiet'));
    naming = true;
    fill(nameStatus, small('Your agent is naming the next pictures…'), btn('Cancel', () => chat.declinePicks('targets'), '', 'btn-sm btn-quiet'));
    drawArt();
    chat.requestPicks('targets', { stamp: namesKey,
      result: (items) => {
        named = { seed: namesKey(), items: items.map(({ kind, label, prompt }) =>
          kind === 'gameplay' ? { kind: 'other', label: 'Gameplay · ' + label, prompt } : { kind, label, prompt }) };
        settle();
        saveDraft();
      },
      error: general,
      declined: () => general('These fit any game.'),
      again: () => artBusy ? false : nameTargets(),
    }, manual);
  }
  const selected = (key) => picks.find((p) => p.kind === key);
  const match = (pick) => pick && images.find((im) => im.file === pick.file && im.hash === pick.hash);
  const imageLabel = (key) => kinds[key] || 'Reference';
  const sameFrame = (a, b) => a.kind === b.kind && (a.label || '') === (b.label || '');
  // A different moment of play, the menu and up to three defining subjects.
  // Older versions and selections stay on the board if the pitch changes.
  function framePlan() {
    const ideas = suggestions();
    const primary = { kind:'gameplay', label:'' };
    const current = { kind, label:subject };
    if (!forSlot(primary) && !ideas.some(forSlot)) ideas.push(current);
    const visible = [primary], more = [], missing = [];
    for (const [i, item] of ideas.entries()) {
      const present = images.some((im) => generated(im) && sameFrame(im, item)) || picks.some((p) => sameFrame(p, item));
      const inSet = !quick && i < 5 && !uiStudies.includes(item);
      if (inSet && !present) missing.push(item);
      if (inSet || present || forSlot(item)) visible.push(item);
      else more.push(item);
    }
    return { visible, more, missing };
  }
  function editFrame(p) {
    editing = true;
    switchKind(p.kind, p.label);
    const im = match(p);
    if (im) { showImage(im.id); using = im.id; }
    go(7);
  }
  function enlarge(im) {
    fill(previewDialog, h('img', { src: im.src, alt: imageLabel(im.kind) }),
      K.iconBtn('x', 'Close preview', () => previewDialog.close()));
    previewDialog.showModal();
  }
  function thumbnail(im, label) {
    return h('button', { type: 'button', class: 'gb-thumb', 'aria-label': 'Enlarge ' + label,
      on: { click: () => enlarge(im) } }, h('img', { alt: label, src: im.src, loading: 'lazy' }));
  }
  function chosenFrames() {
    const main = selected('gameplay');
    const frames = main ? [main, ...picks.filter((p) => p !== main)] : picks;
    return h('div', { class: 'gb-chosen' }, frames.map((p) => {
      const im = match(p);
      const label = frameName(p);
      return h('div', null, im ? thumbnail(im, label) : small(loaded ? 'Check file' : 'Loading…'),
        p === main && framePalette(im),
        h('div', { class:'gb-frame-label' }, small(label),
          state.editable && p.kind !== 'reference' && K.iconBtn('pen', 'Edit ' + label, () => editFrame(p))),
        earlierTitle(im) && small('Earlier title'),
        earlierUi(im) && small('Earlier UI · ' + im.uiMode),
        p.points?.length && small(p.points.length === 1 ? '1 note' : p.points.length + ' notes'));
    }));
  }
  function selectFrame(key, im) {
    const reference = key === 'reference';
    if (im && !reference && (!generated(im) || !forSlot(im))) return;
    if (im && picks.length >= maxTargets && !(reference ? selected(key) : pickForSlot())) {
      artNotice = 'Remove a selected image before adding another.';
      drawArt();
      return;
    }
    picks = picks.filter((p) => reference ? p.kind !== key : !forSlot(p));
    if (im) {
      if (key === 'gameplay') customStyle.select(im);
      const points = notesOn(im);
      picks.push({ kind:key, file:im.file, hash:im.hash, ...(!reference && subject ? {label:subject} : {}), ...(points.length ? {points} : {}) });
      if (!reference) {
        if (selected('reference')?.file === im.file) picks = picks.filter((p) => p.kind !== 'reference');
        apply({ imagery: 'Make target frames' });
      }
    }
    artNotice = finishedKind = '';
    using = im?.id || '';
    artChanged();
    if (im && key === 'gameplay') nameTargets();
  }
  // A revision's words belong to the image being edited, just like its Keep/Change marks.
  const directionKey = () => viewed ? slot() + '/' + viewed : slot();
  function showImage(id, carry = false) {
    if (id === viewed) return;
    directions.set(directionKey(), imagePrompt.value);
    viewed = id;
    discardUndo.get(imagePrompt)();
    if (!carry) imagePrompt.value = directions.get(directionKey()) ?? '';
  }
  function switchKind(key, label = '', prompt = '') {
    if (kind === key && subject === label) return;
    directions.set(directionKey(), imagePrompt.value);
    kind = key;
    subject = label;
    viewed = match(pickForSlot())?.id || images.find((im) => generated(im) && forSlot(im))?.id || '';
    using = '';
    if (!artBusy) artProblem = artNotice = finishedKind = '';
    discardUndo.get(imagePrompt)();
    imagePrompt.value = directions.get(directionKey()) ?? prompt;
    drawArt();
    syncForward();
    saveDraft();
    main.scrollTop = 0;
  }
  function artOptions(lead) {
    // Oldest first so adding version eleven leaves the number on version three unchanged.
    const options = images.filter((im) => forSlot(im) || im.id === lead?.id || kind === 'gameplay' && !generated(im)).reverse();
    const active = options.find((im) => im.id === viewed) || lead ||
      options.findLast((im) => im.id !== finishedKind && forSlot(im)) || options.findLast((im) => im.id !== finishedKind);
    return { options, active };
  }
  const compare = h('dialog', { class:'gb-compare', 'aria-labelledby':'gb-compare-title' });
  dialog.append(compare);
  function viewVersion(im, pick) {
    showImage(im.id);
    using = im.id;
    if (!artBusy) artProblem = artNotice = '';
    if (finishedKind === im.id) finishedKind = '';
    if (pick) selectFrame(generated(im) ? kind : 'reference', im);
    else { drawArt(); syncForward(); saveDraft(); }
    const current = candidates.querySelector('.gb-versions [aria-pressed=true]');
    current?.focus({ preventScroll:true });
    current?.scrollIntoView({ block:'nearest', inline:'nearest' });
  }
  function versions(options, active, lead, all = false) {
    const list = h('div', { class:all ? 'gb-grid-picks' : 'gb-versions', role:'group', 'aria-label':'Image versions' },
      options.map((im, i) => {
        const chosen = lead?.id === im.id;
        const label = (all ? 'Choose image ' : 'View image ') + (i + 1) + (generated(im) ? '' : ' as reference');
        return h('button', { type:'button', 'aria-label':label, title:label + (chosen ? ' · Selected' : ''),
          'aria-pressed':String(all ? chosen : active?.id === im.id), on:{ click:() => {
            if (all) compare.close();
            viewVersion(im, all);
          } } }, h('img', { src:im.src, alt:'', loading:'lazy' }), h('span', null, String(i+1)), chosen && icon('check-circle'));
      }));
    list.addEventListener('keydown', (e) => {
      const i = [...list.children].indexOf(e.target);
      if (i < 0 || !['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
      e.preventDefault();
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? options.length - 1 :
        (i + (e.key === 'ArrowRight' ? 1 : -1) + options.length) % options.length;
      if (all) list.children[next].focus();
      else viewVersion(options[next], false);
    });
    return list;
  }
  function compareVersions(options, active, lead) {
    const list = versions(options, active, lead, true);
    fill(compare, h('div', { class:'gb-compare-head' }, h('h2', { id:'gb-compare-title' }, 'Choose ' +
      frameName({ kind, label:subject }).toLowerCase()), K.iconBtn('x', 'Close comparison', () => compare.close())), list);
    compare.showModal();
    list.children[Math.max(0, options.indexOf(active))].focus();
  }
  function drawing() {
    return h('div', { class:'gb-drawing', role:'status' },
      h('div', { class:'gb-wave', 'aria-hidden':'true' }, Array.from({ length:17 }, () => h('i'))),
      h('b', null, subject ? 'Drawing ' + frameName({ label:subject }) + '…' : 'Drawing your target…'),
      small(pendingFrames.length ? 'Next up · ' + frameName(pendingFrames[0]) : 'Your pick guides the game’s look.'));
  }
  function artStart(f) {
    const style = looks.find((s) => s.id === f.styleId);
    if (style) return h('figure', { class:'gb-style-sample' }, picture(style), h('figcaption', null, 'Style example · ' + style.name));
    return h('div', { class:'gb-drawing gb-empty-frame' }, icon('image'), small('Drop a reference image here'));
  }
  function frameRules(f) {
    const minutes = playMinutes(f);
    return [f.camera !== options.camera[0] && f.camera,
      minutes && 'First playthrough ≈ ' + minutes + ' min',
      f.goal || f.loop || f.pitch].filter(Boolean).join(' · ');
  }
  function artPreview(active, options, lead, ref) {
    if (!active) return generation && pendingContext === imageContext(getFields()) ? drawing() : artStart(getFields());
    const points = notesOn(active);
    const picked = active.id === lead?.id;
    const attached = active.id === ref?.id;
    const drawingNow = generation && pendingContext === imageContext(getFields());
    const use = btn(picked ? 'Selected' : kind === 'gameplay' ? 'Use as main target' : 'Use this target',
      (event) => { if (event.detail < 2) selectFrame(kind, picked ? null : active); }, picked ? 'check-circle' : 'check', 'btn-sm gb-pick' + (picked ? '' : ' btn-primary'));
    use.setAttribute('aria-pressed', String(picked));
    use.title = picked ? 'Remove this image from the brief' : 'Choose this image for your brief';
    const reference = btn(attached ? 'Reference added' : 'Use as reference', () => selectFrame('reference', attached ? null : active),
      attached ? 'check' : '', 'btn-sm btn-quiet gb-ref');
    reference.setAttribute('aria-pressed', String(attached));
    // The wait screen replaces the candidate. Don't let a click on its controls
    // choose an unseen prior version while a revision is being drawn.
    use.disabled = reference.disabled = !!drawingNow;
    const mark = btn(points.length ? 'Edit notes (' + points.length + ')' : 'Keep / Change', () => editTarget(active), 'pen', 'btn-sm gb-mark');
    mark.title = 'Send corrections with your selected target at no charge';
    mark.disabled = artBusy || !notes?.shell;
    const target = generated(active) && forSlot(active);
    const tip = !target ? 'Reference only. Generate a gameplay frame to use in your brief.' :
      !picked && points.length ? 'Select this version to include its notes, or generate a revision.' :
      notes?.shell && !points.length ? 'Keep / Change adds a correction to the selected image for free.' : '';
    return h('div', { class:'gb-candidate' },
      drawingNow ? drawing() : thumbnail(active, frameName({ kind, label:subject })),
      h('div', { class:'gb-take-actions' }, target ? use : reference, mark),
      target && picked && !drawingNow && framePalette(active),
      target && !drawingNow && (kind === 'gameplay' || playView(active)) &&
        h('small', { class:'gb-frame-rules' }, frameRules(getFields())),
      active.model && !drawingNow && small('Generated with ' + active.model),
      tip && h('small', { class:'gb-pick-tip' }, tip),
      options.length > 1 && versions(options, active, lead),
      points.length > 0 && h('div', { class: 'gb-annotations' },
        points.map((p,i) => h('p', null, h('b', null, (i+1) + ' · ' + (!p.mark ? 'Note' : p.mark.kind === 'keep' ? 'Keep' : 'Change')),
          p.text || p.tags.join(', ') || 'Highlighted area')), btn('Clear notes', () => clearNotes(active), 'x', 'btn-sm btn-quiet')));
  }
  const frameKey = (item) => item.kind + '/' + item.label;
  function frameButton(item, optional) {
    const chosen = match(picks.find((p) => sameFrame(p, item)));
    const im = chosen || images.find((x) => generated(x) && sameFrame(x, item));
    const title = frameName(item);
    const current = forSlot(item);
    const drawing = current && generation && pendingContext === imageContext(getFields());
    const queued = pendingFrames.some((frame) => sameFrame(item, frame));
    const status = drawing ? 'Drawing…' : chosen ? 'Selected' : im ? 'Choose' : queued ? 'Queued' : 'Create';
    const shown = current && !drawing && chosen && (!viewed || viewed === chosen.id);
    const button = h('button', { type:'button', class:'gb-frame', title:item.prompt || title, 'aria-pressed':String(current),
      'aria-label':title + ' · ' + status,
      on:{ click:() => switchKind(item.kind, item.label, item.prompt) } },
      im ? h('img', { src:im.src, alt:'' }) : icon('image'), h('span', null, title), !shown && small(status));
    if (!optional) return button;
    const key = frameKey(item);
    const check = h('input', { type:'checkbox', checked:!omittedFrames.has(key), 'aria-label':'Include ' + title + ' in paid order' });
    check.addEventListener('change', () => {
      if (check.checked) omittedFrames.delete(key);
      else omittedFrames.add(key);
      syncForward();
      saveDraft();
    });
    return h('div', { class:'gb-extra' }, button, h('label', null, check, 'Include in order'));
  }
  function agentTarget() {
    agentFrame = true;
    customStyle.panel.open = true;
    go(2);
    customStyle.panel.scrollIntoView({ block:'nearest' });
    customStyle.focus();
  }
  function drawArt() {
    if (step !== 7 || !state.editable || sent || round?.plan.review) return;
    const f = getFields();
    const noSpend = f.costs === 'No paid generation';
    const onPlan = makers.includes('codex');
    const canRefer = makerOf(true) === 'openai';
    const lead = match(pickForSlot());
    const ref = mainReference();
    const base = mainTarget();
    const mainFrame = kind === 'gameplay';
    const { options, active } = artOptions(lead);
    const likely = (generated(active) && forSlot(active) ? active : lead) || (!mainFrame && base) || ref;
    const attached = using && using !== 'none' && images.find((im) => im.id === using);
    const missingSource = using && using !== 'none' && !attached;
    // Viewing or picking a picture attaches it. On the ChatGPT plan that alone must not turn the next main picture
    // into a paid one: only the creator's own reference, their notes or the look another target takes from it do.
    const keeps = (im) => !onPlan || canRefer && (!mainFrame || im === ref || notesOn(im).length) ? im : null;
    const source = using === 'none' ? null : attached && using === asked ? attached : keeps(attached || likely);
    const revision = active && active.id === source?.id && notesOn(active).length > 0;
    const showMore = !!base || !mainFrame || picks.some((p) => !['gameplay','reference'].includes(p.kind));
    targetTitle.textContent = mainFrame ? 'Visual target' : frameName({ kind, label:subject });
    fill(categories,
      options.length > 1 && btn('Compare (' + options.length + ')', () => compareVersions(options, active, lead), 'grid', 'btn-sm'));
    const upload = btn('Upload image', () => picker.click(), 'plus', 'btn-sm');
    upload.disabled = artBusy || !loaded;
    upload.title = 'Add a PNG, JPEG or WebP reference';
    const use = h('select', { 'aria-label': 'Reference for generation' },
      missingSource && h('option', { value:'', disabled:true }, 'Choose a reference'),
      h('option', { value:'none' }, 'No reference'), images.map((im, i) => h('option', { value: im.id },
        im.id === ref?.id ? 'Your reference' : im.id === base?.id ? 'Main target' :
        options.includes(im) ? 'Image ' + (options.indexOf(im)+1) : frameName(im) + ' · ' + (images.length-i))));
    use.value = missingSource ? '' : source?.id || 'none';
    use.disabled = artBusy;
    use.addEventListener('change', () => { using = asked = use.value; drawArt(); syncForward(); saveDraft(); });
    fill(attach, upload, images.length && canRefer ? [source && thumbnail(source, 'reference for generation'), use] : null);
    const another = options.some((im) => im.source === 'generated');
    const action = artProblem ? 'Retry' : revision ? 'Generate with notes' :
      another ? 'Generate another' : mainFrame ? 'Generate main target' : 'Generate image';
    const maker = makerOf(source);
    const generate = btn(action + ' · ' + orderWords(maker),
      (event) => { if (event.detail < 2) generateOne(getFields(), source, revision ? notesOn(active) : []); }, 'sparkle',
      base || another ? 'gb-generate' : 'gb-generate btn-primary');
    generate.disabled = artBusy || !f.pitch || !!missingSource;
    const fresh = maker === 'codex' && likely && using !== 'none' && (canRefer ? 'Codex starts from your brief. To edit this picture, choose it as the reference.' :
      'Codex works from your brief. It cannot use a reference picture or notes on one.');
    fill(controls, !loaded ? null : !maker && onPlan ? [
      small('Codex cannot use a reference picture. Choose No reference or connect OpenAI in Settings.'),
      btn('No reference', () => { using = 'none'; drawArt(); syncForward(); saveDraft(); }, 'image', 'btn-sm')] : !maker ? [
      small(noSpend ? 'Paid generation is off.' : 'Connect OpenAI in Settings or use ImageGen with your agent.'),
      mainFrame && btn('Use agent ImageGen', agentTarget, 'sparkle', 'btn-sm'),
      btn('Settings', () => openSetup(false), 'key', 'btn-sm')] :
      [small(!f.pitch ? 'Add your game idea first.' : missingSource ? 'The previous reference is missing.' : targetPrice(source)),
        fresh && small(fresh), generate]);
    drawer.hidden = !onPlan && !canRefer;
    const earlier = (im) => im && basedOn.has(im.id) && basedOn.get(im.id) !== base?.id;
    fill(info, artNotice || artProblem || finishedKind && 'An earlier image is ready.' ||
      mainFrame && targetStyleChanged() && 'Your selected image uses an earlier style.' ||
      (mainFrame ? picks.some((p) => earlier(match(p))) : earlier(active)) && 'Check the other targets. They use an earlier main image.',
      earlierTitle(active) && h('span', null, 'Earlier title'),
      earlierUi(active) && h('span', null, 'Earlier UI · ' + active.uiMode + '. Keep this image or make a new version.'),
      !loaded && artNotice && btn('Reload images', () => readImages(), 'refresh', 'btn-sm'),
      finishedKind && btn('View image', () => {
        const im = images.find((item) => item.id === finishedKind);
        if (im) { if (im.kind !== 'reference') switchKind(im.kind, im.label); viewVersion(im, false); }
      }, 'right', 'btn-sm'));
    const missing = picks.filter((p) => loaded && !match(p));
    fill(candidates, missing.map((p) => btn('Remove missing ' + frameName(p), () => {
      picks = picks.filter((item) => item !== p);
      artChanged();
    }, 'x', 'btn-sm')), artPreview(active, options, lead, ref));
    const current = candidates.querySelector('.gb-versions [aria-pressed=true]');
    if (current) current.parentElement.scrollLeft = current.offsetLeft - (current.parentElement.clientWidth - current.offsetWidth) / 2;
    const plan = framePlan();
    const set = offerSet(plan.missing, true);
    const more = extras.querySelector('details')?.open;
    fill(extras, showMore && plan.visible.length > 1 && h('div', { class:'gb-frame-list', role:'group', 'aria-label':'Target frames' },
      plan.visible.map((item) => frameButton(item, set.some((frame) => sameFrame(item, frame))))), showMore && !quick && nameStatus,
      showMore && !quick && h('details', { class:'gb-also', open:!!more },
      h('summary', null, 'More targets', icon('down')),
      h('div', null,
      plan.more.map((item) => {
        const button = btn(frameName(item), () => switchKind(item.kind, item.label, item.prompt), 'plus', 'btn-sm');
        button.title = item.prompt;
        return button;
      }), h('select', { 'aria-label': 'Other target types', on: { change: (e) => switchKind(e.target.value) } },
        h('option', { value: '', disabled:true, selected:true }, 'More types…'),
        Object.entries(kinds).filter(([key]) => key !== 'gameplay').map(([key,label]) => h('option', { value:key },label))))));
  }
  function resetArt(fields, saved = null) {
    artVersion++;
    picks = fields?.targets ? JSON.parse(fields.targets) : [];
    kind = 'gameplay';
    images = [];
    artNotice = using = '';
    generation = saved?.generation || '';
    startedAt = saved?.startedAt || Date.now();
    delivered = saved?.delivered || '';
    omittedFrames.clear();
    for (const key of saved?.omittedFrames || []) omittedFrames.add(key);
    tracker.hidden = true;
    tracker.removeAttribute('data-state');
    firstAttempt = !!saved?.firstAttempt;
    pendingContext = saved?.pendingContext || '';
    pendingStyle = saved?.pendingStyle || '';
    pendingBase = saved?.pendingBase || '';
    pendingFrames = [];
    basedOn.clear();
    for (const [id, base] of saved?.basedOn || []) basedOn.set(id, base);
    artProblem = saved?.artProblem || '';
    finishedKind = saved?.finishedKind || '';
    stylesByImage.clear();
    for (const [id, style] of saved?.styles || []) stylesByImage.set(id, style);
    directions.clear();
    marks.clear();
    viewed = subject = '';
    naming = false;
    artBusy = !!generation;
    loaded = false;
    makers = [];
    if (state.editable) readImages();
  }
  async function readImages() {
    const version = ++artVersion;
    try {
      const result = await get('interview-art');
      if (version !== artVersion) return;
      if (!result.ok) throw Error();
      images = result.images;
      // Saved briefs carry notes only on their picks. Restore them to the version
      // before switching the pick so revisiting it brings its own marks back.
      for (const p of picks) {
        const im = match(p);
        if (!im || !p.points?.length) continue;
        const key = (p.kind === 'reference' ? 'gameplay' : p.kind) + '/' + (p.label || '') + '/' + im.id;
        if (!marks.has(key)) marks.set(key, p.points);
      }
      makers = result.providers;
      spendingRule(!!result.noPaid);
      model = result.model;
      targetSizes = result.targetSizes;
      loaded = true;
      artNotice = '';
      refreshTarget();
      if (!sent && !round?.plan.review && step === 5) summary(getFields());
      if (result.pending || generation) {
        artBusy = true;
        if (result.pendingWith) drawingWith = result.pendingWith;
        if (result.pending && generation !== result.pending) {
          // A different tab owns this order. Its result belongs in history only.
          pendingBase = pendingStyle = pendingContext = '';
          generation = result.pending;
          startedAt = result.pendingSince || Date.now();
        }
        artNotice = 'Drawing in progress. You can keep editing.';
        watchImage(version);
      }
    } catch {
      if (version !== artVersion) return;
      loaded = false;
      makers = [];
      artNotice = 'Could not load images. Check your connection to Studio.';
    }
    drawArt();
    refreshIdeaImage();
    customStyle.render();
    syncForward();
    if (step === 7) nameTargets();
  }
  function openTargets() {
    if (!state.editable) return;
    if (!artBusy && !generation) readImages();
    drawArt();
  }
  function finishArt(result, upload = false) {
    artBusy = false;
    generation = '';
    artNotice = '';
    const remaining = pendingFrames;
    pendingFrames = [];
    const base = mainTarget();
    let ordered = false;
    if (!result?.ok || !result.image) {
      const message = result?.error || 'Could not confirm delivery. Check your images before retrying.';
      if (upload) artNotice = message;
      else artProblem = message;
    } else {
      const im = result.image;
      if (!upload && step !== 7) delivered = im.id;
      images = [im, ...images.filter((other) => other.id !== im.id)];
      if (!upload && pendingStyle) stylesByImage.set(im.id, pendingStyle);
      if (!upload && pendingBase) basedOn.set(im.id, pendingBase);
      // An edit or a new selection wins, even in the same slot. Never commit a
      // generation automatically. Selecting a version is a separate user action.
      if (pendingContext === imageContext(getFields()) && (upload || forSlot(im))) {
        ordered = !upload && generated(im);
        showImage(im.id, upload && !viewed);
        if (upload) selectFrame('reference', im);
        else using = im.id;
      } else finishedKind = im.id;
      artNotice = finishedKind ? 'An earlier image is ready. Your choice is unchanged.' :
        upload ? 'Added as a reference.' : '';
    }
    // Keep the creator's first pick in control. A change of brief, image, screen,
    // connection or spending choice stops the set without starting another order.
    const proceed = ordered && remaining.length && base && base.id === pendingBase && step === 7 && !quick &&
      !setup.open && dialog.open && framePlan().missing.some((item) => sameFrame(item, remaining[0]));
    pendingBase = pendingContext = pendingStyle = '';
    if (proceed) return startFrame(remaining, base);
    saveDraft();
    syncForward();
    drawArt();
    refreshIdeaImage();
    customStyle.render();
    if (step !== 7 && upload) note.textContent = artNotice;
  }
  async function watchImage(version) {
    if (version !== artVersion || !generation) return;
    try {
      const result = await get('interview-art?request=' + encodeURIComponent(generation));
      if (version !== artVersion) return;
      if (!result.pending) return finishArt(result);
    } catch {
      if (version !== artVersion) return;
      artNotice = 'Checking on your image. No new request was sent.';
      drawArt();
    }
    window.setTimeout(() => watchImage(version), 1500);
  }
  function startFrame(frames, base) {
    const item = frames[0];
    pendingFrames = frames.slice(1);
    switchKind(item.kind, item.label, item.prompt);
    using = base.id;
    return generateOne(getFields(), base, []);
  }
  async function generateOne(f, source, points = notesOn(source)) {
    const provider = makerOf(source);
    if (artBusy || saving || !provider || !loaded || !f.pitch) return;
    if (!valid(2)) return;
    const version = ++artVersion;
    artBusy = true;
    if (kind === 'gameplay') firstAttempt = true;
    pendingStyle = styleKey(f);
    const lead = revisionLead(source);
    pendingBase = kind !== 'gameplay' && source ? lead?.id || basedOn.get(source.id) || (source.id === mainTarget()?.id ? source.id : '') : '';
    pendingContext = imageContext(f);
    generation = crypto.randomUUID();
    drawingWith = provider;
    startedAt = Date.now();
    delivered = '';
    artProblem = finishedKind = artNotice = '';
    saveDraft();
    drawArt();
    syncForward();
    refreshIdeaImage();
    // The main frame needs the whole play loop. Repeating the interview for a named
    // subject can turn it into a poster of game mechanics instead of a close-up.
    const alternate = playView({ kind, label:subject });
    const gameplay = kind === 'gameplay' || alternate;
    const focus = imagePrompt.value.trim();
    const style = pickedLook(f);
    const look = style?.name;
    const study = uiStudies.find((item) => item.kind === kind && item.label === subject);
    const showUi = gameplay || kind === 'menu' || study;
    const request = study && kind === 'other'
      ? (study === uiStudies[0] ? 'A playable screenshot that tells the player the same things in another way.' : 'A clean sheet of the things one game’s interface is made of.')
      : gameplay ? guidance.gameplay : guidance[kind];
    // Keep the authored direction and edits ahead of general art guidance.
    // Avoid transferring the example game's controls into a new world.
    const composition = {
      'Standard': 'Rank the next decision above the score. Reserve a clear route through the scene and keep changing digits aligned.',
      'Minimal': 'Let the action carry the frame. Keep empty space quiet. A necessary cue should survive a glance.',
      'Contextual': 'Show the trigger and its cue together, near the action without covering it. Keep other elements anchored when the cue disappears.',
      'Diegetic': 'Show the state on a recognizable part of the world. Use silhouette or position as well as color. Protect it from clutter and cropping.',
      'Detailed': 'Align comparable values on the same scale. Group by decision, emphasize the urgent exception and let routine numbers recede.',
      'Interface-led': 'Keep the board readable. Place the selected action, cost and affected target together. Distinguish selection, legal destinations and commitment by shape.'
    };
    const decision = !showUi || points.length ? '' : kind === 'menu'
      ? 'No other game could use this screen by changing its colors. What starts or continues play reads first. The chosen thing stands out by shape, light or movement, not by color alone.'
      : study === uiStudies[1]
        ? 'Each thing stays recognizable across its states and tells them apart without color.'
        : composition[f.uiMode];
    const prompt = [points.length && 'Revise this same shot. Preserve its composition and unmarked details. Follow the numbered notes.',
      lead && 'Revise the subject in the first reference. The second reference is the main gameplay image. Use it for the shared visual style, palette and lighting.',
      alternate && source && 'Keep the camera, player scale, palette and lighting of the reference.',
      showUi && earlierUi(source) && 'Replace the earlier interface on the reference with the new menus and HUD direction.',
      alternate && !points.length && source?.id === mainTarget()?.id && 'Show a distinct moment of play. Vary the action, arrangement and progress from the main frame.',
      request, subject && 'Subject: ' + subject,
      gameplay && frameRules(f),
      gameplay && f.camera === 'Isometric' && 'Use parallel projection, with no horizon or vanishing point.',
      gameplay && 'Keep progress, counters and completion marks consistent. Only mark completed objectives. If no countdown is specified, avoid inventing a clock value.',
      focus, [f.world,!gameplay && f.camera,look !== f.art && look,f.art].filter(Boolean).join(' · '),
      showUi && 'Menus and HUD · ' + f.uiMode + '. ' + uiModes[f.uiMode],
      showUi && style?.ui && 'The interface is made of this world: ' + style.ui.direction,
      showUi && !style?.ui && 'The interface is made of the same materials, light and lettering as the world.',
      f.styleDescription && visualText(f.styleDescription) && f.styleDescription,
      !gameplay && !study && source && !lead && !points.length && 'Use the reference for appearance, palette and shape language. Compose a new image focused on this subject only.',
      'Do not typeset the brief or mention PixelRiver.',
      gameplay && 'A real playable frame, edge to edge. Clear player, environment and route. No borders, callouts, branding, posters or letterboxing.',
      kind === 'menu' && f.title && 'Game title: ' + f.title,
      (showUi || !source || !(subject || focus)) && f.pitch, f.reference,
      ...(gameplay ? [f.goal && f.loop, ...questionList.map((q,i) => answers[i].value.trim() && q.prompt + ' ' + answers[i].value.trim())] : [])]
      .filter(Boolean).join('\n').slice(0,4000);
    const composed = decision && prompt.length + decision.length + 1 <= 4000 ? prompt + '\n' + decision : prompt;
    try {
      const result = await post('interview-generate', { kind, provider, prompt: composed, reference: source?.id || '',
        ...(showUi ? { uiMode: f.uiMode } : {}),
        ...(lead ? { lead:lead.id } : {}), ...(kind === 'menu' ? { menuTitle:f.title || '' } : {}),
        label:subject, points:JSON.stringify(points), request: generation, confirm:'generate' });
      if (version !== artVersion) return;
      if (!result.pending) return finishArt(result);
    } catch {
      // A disconnected POST may already have incurred a charge. Recover its receipt by ID.
      if (version !== artVersion) return;
    }
    watchImage(version);
  }
  async function uploadReference(file, version) {
    if (file.size > 20*1024*1024 || !['image/png','image/jpeg','image/webp'].includes(file.type)) throw Error();
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    const scale = Math.min(1,1600/Math.max(bitmap.width,bitmap.height));
    canvas.width = Math.max(1,Math.round(bitmap.width*scale));
    canvas.height = Math.max(1,Math.round(bitmap.height*scale));
    canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
    bitmap.close();
    if (version === artVersion) return post('interview-upload', { kind: 'reference', image:canvas.toDataURL('image/png') });
  }
  async function uploadPicture(file) {
    if (!file || !loaded || artBusy || saving) return;
    const version = ++artVersion;
    artBusy = true;
    pendingContext = imageContext(getFields());
    artProblem = finishedKind = '';
    artNotice = 'Adding reference…';
    drawArt();
    syncForward();
    refreshIdeaImage();
    try {
      const result = await uploadReference(file, version);
      if (version === artVersion) finishArt(result, true);
    } catch { if (version === artVersion) finishArt({ error:'Choose a readable PNG, JPEG or WebP up to 20 MB.' }, true); }
  }
  picker.addEventListener('change', () => { uploadPicture(picker.files[0]); picker.value = ''; });
  const canvas = h('canvas', { width: 960, height: 540, 'aria-label': 'Sketch a reference image' });
  const pen = canvas.getContext('2d');
  let stroke = null;
  function wipeSketch() {
    pen.fillStyle = '#fff';
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.lineCap = 'round';
    pen.lineWidth = 6;
    pen.strokeStyle = '#2a2245';
    unsavedSketch = false;
  }
  function openSketch() {
    if (artBusy || !state.editable) return;
    if (!unsavedSketch) wipeSketch();
    sketch.showModal();
  }
  function ink(e) {
    if (e.pointerId !== stroke) return;
    const box = canvas.getBoundingClientRect();
    pen.lineTo((e.clientX - box.left)*canvas.width/box.width, (e.clientY - box.top)*canvas.height/box.height);
    pen.stroke();
    unsavedSketch = true;
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (stroke !== null || e.button) return;
    canvas.setPointerCapture(e.pointerId);
    stroke = e.pointerId;
    pen.beginPath();
    ink(e);
  });
  canvas.addEventListener('pointermove', ink);
  canvas.addEventListener('lostpointercapture', () => { stroke = null; });
  const saveSketch = btn('Use drawing', () => {
    if (!unsavedSketch || saveSketch.disabled || artBusy) return;
    saveSketch.disabled = true;
    canvas.toBlob(async (blob) => {
      saveSketch.disabled = false;
      if (!blob || !sketch.open) return;
      sketch.close();
      const prior = selected('reference')?.file;
      await uploadPicture(new File([blob], 'drawing.png', { type: 'image/png' }));
      if (selected('reference')?.file !== prior) unsavedSketch = false;
    });
  }, 'check', 'btn-primary');
  const sketch = h('dialog', { class: 'gb-transfer gb-sketch', 'aria-label': 'Draw a reference' },
    h('div', { class:'gb-more' }, h('h3', null, 'Draw a reference'), K.iconBtn('x', 'Close drawing', () => sketch.close())),
    canvas, h('div', { class: 'gb-more' }, btn('Clear drawing', wipeSketch, 'undo'), saveSketch));
  dialog.append(sketch);
  function refreshIdeaImage() {
    if (!state?.editable) return;
    const ref = mainReference();
    uploadIdea.disabled = sketchButton.disabled = artBusy || !loaded;
    if (ideaImage.dataset.src === (ref?.src || '')) return;
    ideaImage.dataset.src = ref?.src || '';
    fill(ideaImage, ref && thumbnail(ref, 'Reference'), ref && btn('Remove', () => selectFrame('reference', null), 'x', 'btn-sm btn-quiet'));
  }
  // A preview is a chat reply, never a background edit. Only "Use this style" changes the brief.
  function styleComposer() {
    const direction = h('textarea', { rows: 3, maxlength: 1000, 'aria-label': 'Describe a custom style',
      placeholder: 'Paper-cut forests, deep indigo shadows and tiny amber lights…' });
    const files = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', multiple: true, hidden: true });
    const refs = h('div', { class: 'gb-attach' });
    const add = btn('Add pictures', () => files.click(), 'plus', 'btn-sm');
    const result = h('div', { class: 'gb-style-result' });
    const status = h('div', { role: 'status' });
    // The shortcut from Visual target can use an existing gallery style. Starting a custom
    // style from the Style tab stays independent, even when the player previously chose a look.
    const galleryPick = () => agentFrame && pickedLook(getFields());
    const make = btn('Create style with ImageGen', () => {
      error = '';
      const look = galleryPick();
      if (look) {
        const extra = art.value.trim() === look.name ? '' : art.value.trim();
        if (!visualText(extra)) { error = 'Use plain text for Art direction. Remove links, paths and image data.'; render(); return; }
        chat.createStyle({ styleId: look.id, direction: extra, references: [] });
        return;
      }
      if (!visualText(direction.value)) { error = 'Use plain text. Attach pictures below instead of pasting links, paths or image data.'; render(); return; }
      chat.createStyle({ direction: direction.value.trim(), references: ids });
    }, 'sparkle', 'btn-primary');
    const caption = h('b'), hint = small(''), about = small('');
    const heading = h('summary', null, icon('sparkle'), h('span', null, caption, hint), icon('down'));
    const source = assisted(direction, 'stylePrompt', 'Custom style direction');
    const panel = h('details', { class: 'gb-style' }, heading,
      h('div', { class: 'gb-style-body' }, source, refs, files, about,
        make, status, result));
    let ids = [], history = [], waiting = '', busy = false, error = '', problem = '', uploading = false;
    let last = '', showing = '', waitingNote = null;
    const byId = (id) => images.find((im) => im.id === id);
    function controls() {
      const locked = busy || uploading || !!waiting;
      const look = galleryPick();
      caption.textContent = look ? 'Gameplay target · ' + look.name : 'Have something else in mind?';
      hint.textContent = look ? 'Use this style and its matching interface.' : 'Create a style from words, up to three pictures, or both.';
      about.textContent = look ? 'Your agent uses built-in ImageGen with your idea, camera, art direction and Menus & HUD choice. No API key needed.'
        : 'Your agent uses built-in ImageGen with these pictures, your idea and camera choices. Only add images you can share. No API key needed.';
      source.hidden = refs.hidden = !!look;
      direction.readOnly = locked;
      add.disabled = locked || ids.length >= 3 || artBusy || !loaded;
      make.disabled = locked || artBusy || (!look && ((!direction.value.trim() && !ids.length) || ids.some((id) => !byId(id))));
      fill(make, icon('sparkle'), look ? 'Create gameplay target' : history.some(turn => turn.response?.target && !turn.style.styleId) ? 'Generate another' : 'Create style with ImageGen');
    }
    direction.addEventListener('input', () => {
      if (error) { error = ''; render(); }
      else controls();
    });
    files.addEventListener('change', async () => {
      const list = [...files.files];
      files.value = '';
      if (add.disabled || !list.length) return;
      if (ids.length + list.length > 3) { error = 'Choose up to three pictures in total.'; render(); return; }
      const version = ++artVersion;
      error = '';
      uploading = artBusy = true;
      render();
      try {
        for (const file of list) {
          const reply = await uploadReference(file, version);
          if (version !== artVersion) return;
          if (!reply?.ok || !reply.image) throw Error();
          images = [reply.image, ...images.filter((im) => im.id !== reply.image.id)];
          ids.push(reply.image.id);
          saveDraft();
        }
      } catch { error = 'Choose a readable PNG, JPEG or WebP up to 20 MB.'; }
      finally {
        if (version === artVersion) { uploading = artBusy = false; drawArt(); render(); syncForward(); }
      }
    });
    function clear() {
      const f = getFields();
      if (f.art === f.styleName) art.value = '';
      if (selected('gameplay')?.file.startsWith('.pixelriver/drafts/images/style-')) {
        picks = picks.filter((p) => p.kind !== 'gameplay');
        refreshTarget();
      }
      apply({ styleName: '', styleDescription: '' });
      render();
    }
    function select(im) {
      if (im.styleId) {
        const style = looks.find(s => s.id === im.styleId);
        if (style) {
          const f = getFields();
          const keep = f.art && f.art !== f.styleName && !looks.some(s => s.name === f.art);
          apply({ styleId: style.id, styleName: '', styleDescription: '', art: keep ? f.art : style.name });
        }
        return;
      }
      const generated = history.find((turn) => turn.response?.target?.imageId === im.id)?.response.target;
      if (!generated) return;
      const f = getFields();
      const keep = f.art && f.art !== f.styleName && !looks.some((s) => s.name === f.art);
      apply({ styleId: '', styleName: generated.title, styleDescription: generated.description, art: keep ? f.art : generated.title });
    }
    function render() {
      if (!dialog.open || !state?.editable || sent || round?.plan.review) return;
      controls();
      fill(refs, ids.map((id, i) => {
        const im = byId(id);
        const remove = K.iconBtn('x', 'Remove picture ' + (i + 1), () => {
          ids = ids.filter((key) => key !== id);
          error = '';
          render();
          saveDraft();
        });
        remove.disabled = direction.readOnly;
        return h('div', null, im ? thumbnail(im, 'picture ' + (i + 1)) : small(loaded ? 'Reattach picture' : 'Loading…'), remove);
      }), ids.length < 3 && add);
      const pending = history.find((turn) => turn.id === waiting);
      make.hidden = !!pending;
      const done = history.filter((turn) => turn.response?.target);
      const current = done.find((turn) => turn.id === showing) || done.at(-1);
      const lastReply = history.at(-1)?.response;
      const preview = current?.response.target;
      const im = preview && byId(preview.imageId);
      const paired = looks.find(s => s.id === current?.style.styleId);
      fill(status, error || problem || (uploading ? 'Adding pictures…' : waiting && !pending ? 'Waiting for your agent to finish the current request.' :
        !lastReply?.target && lastReply?.text || ''), pending && waitingNote);
      if (!preview) { fill(result); return; }
      const change = (offset) => { showing = done[done.indexOf(current) + offset].id; render(); };
      const accepted = im && match(selected('gameplay'))?.id === im.id;
      const use = btn(paired ? (accepted ? 'Target selected' : 'Use this target') : accepted ? 'Style selected' : 'Use this style', () => {
        if (!im || byId(im.id) !== im || artBusy || saving) return;
        switchKind('gameplay');
        viewed = im.id;
        selectFrame('gameplay', im);
        render();
      }, 'check-circle', 'btn-primary');
      use.disabled = !generated(im) || accepted || artBusy || !!waiting || busy;
      fill(result, done.length > 1 && h('div', { class: 'gb-more' },
        current !== done[0] && btn('Previous', () => change(-1), 'left', 'btn-sm'),
        small((done.indexOf(current) + 1) + ' of ' + done.length),
        current !== done.at(-1) && btn('Next', () => change(1), 'right', 'btn-sm')),
        im ? thumbnail(im, preview.title) : small(loaded ? 'This preview changed or is missing. Generate another to continue.' : 'Loading preview…'),
        h('b', null, paired?.name || preview.title), h('div', null, preview.description),
        earlierUi(im) && small('Earlier UI · ' + im.uiMode),
        h('div', { class:'gb-attach' }, use, accepted && btn(paired ? 'Remove target' : 'Clear style', () => { clear(); update(); saveDraft(); }, '', 'btn-sm')),
        !accepted && selected('gameplay') && small('Choosing this style replaces your main target.'));
    }
    function sync(turns, id, sending, issue, note) {
      if (sent || round?.plan.review || !state?.editable) return;
      history = turns.filter((turn) => turn.style);
      waiting = id;
      busy = sending;
      waitingNote = note;
      problem = issue;
      const latest = history.at(-1);
      if (latest && latest.id !== last) {
        last = latest.id;
        showing = '';
        if (!latest.style.styleId && !direction.value && !ids.length) {
          direction.value = latest.style.direction;
          ids = [...latest.style.references];
        }
        panel.open = true;
      }
      const target = latest?.response?.target;
      if (target && latest.id !== showing && !generated(byId(target.imageId)) && !artBusy) {
        showing = latest.id;
        readImages();
      }
      render();
    }
    function reset(saved) {
      panel.hidden = !state.editable;
      panel.open = !!saved?.open;
      direction.value = saved?.direction || '';
      ids = saved?.ids || [];
      history = [];
      busy = uploading = false;
      last = showing = waiting = error = problem = '';
      render();
    }
    const focus = () => (galleryPick() ? make : direction).focus({ preventScroll:true });
    return { panel, clear, select, render, sync, reset, controls, focus, draft: () => ({ open: panel.open, direction: direction.value, ids: [...ids] }) };
  }
  pages[7].addEventListener('dragover', (e) => e.preventDefault());
  pages[7].addEventListener('drop', (e) => { e.preventDefault(); uploadPicture(e.dataTransfer.files[0]); });
  imagePrompt.id = 'gb-image-direction';
  drawer.append(h('label', { for:imagePrompt.id }, 'Image direction'), assisted(imagePrompt, 'imagePrompt', 'Image direction'));
  const targetTools = h('div', { class:'gb-targets' },
    h('div', { class:'gb-image-work' }, candidates, h('div', { class:'gb-image-tools' }, extras, drawer, controls, attach)), picker);
  const targetAvailability = small('Targets are available in a new project.');
  const targetTitle = h('h3', { tabindex:-1 }, 'Visual target');
  pages[7].append(h('div', { class:'gb-target-head' }, targetTitle, info, categories), targetTools, targetAvailability);
  pages[8].append(headline('Sound', 'Play a style example, then choose a direction for your game.'), sounds.element, field('Sound details', sound));
  scroll.append(main);
  form.append(bar, nav, scroll, tracker, footer, setup);
  dialog.append(form);
  document.body.append(dialog);

  // Chat is a side conversation with the coding agent waiting for this round. It has
  // no form names, submit controls or way to approve a design on the owner's behalf.
  function interviewPanel() {
    let openByChoice = false;
    const toggle = btn('Agent Chat', () => { openByChoice = panel.hidden; show(openByChoice); }, 'chat', 'gb-talk');
    const panel = h('div', { class: 'gb-chat', id: 'gb-chat', hidden: true, role: 'region', 'aria-label': 'Agent Chat' });
    toggle.setAttribute('aria-controls', panel.id);
    const where = h('small');
    const status = h('div', { class: 'gb-chat-status', role: 'status' });
    const log = h('div', { class: 'gb-log', role: 'log', 'aria-label': 'Interview messages', tabindex: 0 });
    const input = h('textarea', { rows: 2, maxlength: 1200, 'aria-label': 'Message your agent', placeholder: 'Ask a question or describe a change…' });
    const edit = h('input', { type: 'checkbox' });
    const auto = h('label', { title: 'Apply this reply’s edits if your draft stays the same. You can undo them.' }, edit, 'Auto-apply edits');
    const submit = btn('Send', () => transmit(false), 'send', 'btn-primary btn-sm');
    const cancel = btn('Cancel', () => {
      if (seeking && picksPending()) { declinePicks(seeking.key); return; }
      if (picksPending()) declined[ticket.key] = ticket.seed;
      transmit(true);
    }, '', 'btn-sm');
    const composer = h('div', { class: 'gb-composer' }, assisted(input, 'message', 'Chat message'),
      h('div', { class: 'gb-more' }, auto, cancel, submit));
    const intro = h('div', { class: 'gb-starters' });
    panel.append(h('div', { class: 'gb-chat-head' }, icon('agent'), h('b', null, 'Agent Chat'), where),
      log, intro, status, composer);
    let turns = [], pending = null, busy = false, applying = null, applied = null;
    let version = 0, timer = 0, connected = false, offline = false, problem = '', signature = '';
    const writable = () => !sent && !round?.plan.review;
    const context = () => sent ? 'Follow-up' : round?.plan.review ? 'Design review' : names[step];
    const snapshot = () => ({ fields: writable() ? getFields() : {}, answers: writable() ? answers.map((a) => a.value.trim()) : [] });
    // Automatic suggestions use the same single pending message as Agent Chat. Keep the
    // message ID with the encrypted draft so a reload can rejoin that exact request.
    let seeking = null, ticket = null;
    const picksPending = () => !!pending && ticket?.id === pending;
    // Studio's own requests take turns: the page can want the next one while the agent still writes the last. One the owner
    // makes themselves goes first: Studio's gives way to it, and waits for its turn again.
    const waitingPicks = new Map();
    let yielding = false;
    const theirs = () => pending ? !picksPending() : !!round?.chatPending && !ticket;
    function nextPicks() {
      if (seeking || busy || pending || yielding) return;
      const [key, next] = waitingPicks.entries().next().value || [];
      if (!next) return;
      waitingPicks.delete(key);
      requestPicks(key, next.on, next.manual);
    }
    // The last sign of the agent: it listened, it answered, or a request it had was cancelled. Between two waits it is on
    // its way back, and finds the next request there. One that nothing picks up in that time is not on its way.
    let agentAt = 0;
    const away = 60000;
    // What could not be asked, with how the page asks it. Once the agent is there it is asked without a press.
    const missed = new Map();
    const alone = (key) => jobs[key].alone ||
      'Your agent is not listening. Say “continue” in its chat, or ' + (pitch.value.trim() ? 'go on: it asks you later.' : 'describe an idea.');
    const jobs = {
      questions: { title: 'gameplay questions', reply: 'questions' },
      search: { title: 'three visual styles', alone: 'Style suggestions need a listening agent. You can choose from the gallery now.' },
      loop: { title: 'what players do and how they win', alone: 'Your agent is not listening. These are your own words.' },
      targets: { title: 'the next pictures', reply: 'targets', alone: 'Your agent is not listening. These fit any game.' },
    };
    const currentPick = (job) => writable() && !saving && job.on.stamp() === job.expected;
    function settlePicks(last, error = '', later = false) {
      const job = seeking;
      if (!job || !error && !job.id) return;
      if (last?.response && job.key === 'questions') ticket = null; // its rows are added once
      if (!error && (last?.id !== job.id || last.fill !== job.key)) error = 'The request changed. Try again.';
      if (!error && !last.response) return;
      seeking = null;
      if (!currentPick(job)) job.on.error('The brief changed. Try again.');
      else if (error) {
        if (later) {
          missed.set(job.key, job.on.again);
          window.clearTimeout(timer);
          timer = window.setTimeout(poll, 4500);
        }
        job.on.error(error);
      } else job.on.result(last.response[jobs[job.key].reply || 'ideas']);
      nextPicks();
    }
    async function cancelPicks(key) {
      waitingPicks.delete(key);
      missed.delete(key);
      if (seeking?.key !== key) return;
      const own = picksPending();
      seeking = ticket = null;
      if (own && !busy) await transmit(true);
      nextPicks();
    }
    // The owner's own Cancel, on the page or in the chat.
    function declinePicks(key) {
      const { on } = seeking?.key === key ? seeking : waitingPicks.get(key) || {};
      if (!on) return;
      declined[key] = (on.seed || on.stamp)();
      cancelPicks(key);
      on.declined();
      saveDraft();
    }
    /** `on`: `stamp` what the request is for (it is void once that changes), `seed` what a Cancel holds for (else the stamp),
     *  `result`, `error` and `declined` what the page shows, `again` how it asks once the agent is back (false: not now). */
    async function requestPicks(key, on, manual = false) {
      if (!dialog.open || !state?.editable || saving || !writable()) { on.error('Open an editable draft to ask your agent.'); return; }
      if (manual) delete declined[key];
      else if (declined[key] !== undefined && declined[key] === (on.seed || on.stamp)()) { on.declined(); return; }
      missed.delete(key);
      const expected = on.stamp();
      if (seeking?.key === key && seeking.expected === expected) return;
      if (seeking && seeking.key !== key || (busy || pending && theirs()) && !picking) { waitingPicks.set(key, { on, manual }); return; }
      const job = { key, on, expected, before: '', title: jobs[key].title };
      seeking = job;
      if (busy || picking) { settlePicks(null, 'Finish the open request in Agent Chat first.', true); return; }
      let data;
      try { data = await get('interview-chat'); }
      catch {
        if (seeking === job) settlePicks(null, 'Studio is unavailable. Try again.', true);
        return;
      }
      if (data.listening) agentAt = Date.now();
      if (seeking !== job || !dialog.open) return;
      if (!currentPick(job)) { settlePicks(null, 'The brief changed. Try again.'); return; }
      if ((data.conversation?.round || '') !== (round?.round || '')) { settlePicks(null, 'Reopen New game for the latest draft.'); return; }
      const last = data.conversation?.turns.at(-1);
      let open = !!last && !last.response;
      if (last && last.id === ticket?.id && last.fill === key && expected === ticket.expected && (!manual || !last.response)) {
        job.id = last.id;
        job.sentAt = Date.now();
        if (last.response) settlePicks(last);
        else if (!busy) { pending = last.id; poll(); }
        return;
      }
      // Studio's own request about an earlier idea gives way to this one. The agent is there, busy with that one: it
      // counts as listening only between two of them.
      const outdated = open && !busy && !picking && last.id === ticket?.id && ticket.key === key;
      if (outdated) {
        pending = last.id;
        await transmit(true);
        if (seeking !== job) return;
        open = !!pending;
      }
      if (busy || picking || open) {
        settlePicks(null, 'Finish the open request in Agent Chat first.', true);
        return;
      }
      if (!outdated && Date.now() - agentAt > away) { settlePicks(null, alone(key), true); return; }
      job.sentAt = Date.now();
      await transmit(false, job);
    }
    // A fill shares the interview's existing agent and single pending request. Its
    // response is a choice for this one input, never an edit to the rest of the form.
    const chooser = h('dialog', { class: 'gb-ideas', 'aria-labelledby': 'gb-ideas-title' });
    const ideaTitle = h('h2', { id: 'gb-ideas-title' });
    const original = h('div', { class: 'gb-original' });
    const list = h('div', { class: 'gb-suggestions', 'aria-live': 'polite' });
    const again = K.iconBtn('refresh', 'More ideas', requestIdeas);
    const dismiss = K.iconBtn('x', 'Keep my text', () => finishIdeas());
    chooser.append(h('div', { class: 'gb-ideas-head' }, h('div', null, ideaTitle, small('AI fill')), again, dismiss), original, list);
    dialog.append(chooser);
    let picking = null;
    function suggest(control, key, title, remember) {
      if (saving || !state?.editable || picking) return;
      if (counted.some((c) => c.control === control) && !control.reportValidity()) return;
      picking = { control, key, title, before: control.value, remember };
      ideaTitle.textContent = title;
      original.textContent = control.value;
      chooser.showModal();
      requestIdeas();
    }
    function requestIdeas() {
      if (!picking || busy || theirs()) {
        again.hidden = true;
        fill(list, small('Finish the open request in Agent Chat first.'));
        return;
      }
      again.hidden = true;
      fill(list, small('Finding ideas…'));
      transmit(false, picking);
    }
    function finishIdeas(value = null) {
      if (!picking) return;
      const { control, before, remember, id } = picking;
      picking = null;
      chooser.close();
      fill(list);
      if (pending && pending === id) transmit(true);
      if (!control.isConnected || !dialog.open) return;
      if (value === null || control.value !== before) { control.focus(); return; }
      replace(control, value);
      remember(before);
    }
    chooser.addEventListener('cancel', (e) => { e.preventDefault(); finishIdeas(); });
    function offer(ideas) {
      again.hidden = false;
      fill(list, ideas.map((idea) => {
        const b = btn(idea, () => finishIdeas(idea), '', 'gb-idea');
        b.append(icon('right'));
        return b;
      }));
      list.firstElementChild?.focus({ preventScroll: true });
    }
    const titles = { pitch: 'Idea', title: 'Title', loop: 'Gameplay', goal: 'Goal', world: 'World', camera: 'Camera', target: 'Platform',
      players: 'Players', imagery: 'Visual target', reference: 'References', art: 'Art direction', sound: 'Sound', uiMode: 'Menus & HUD',
      length: 'First playthrough', minutes: 'Minutes', finish: 'Quality', hours: 'Build hours', constraints: 'Requirements',
      content: 'Content targets', costs: 'Generation costs', approval: 'Art review', assets: 'Asset sources' };
    function chips() {
      where.textContent = context();
      auto.hidden = !writable();
      intro.hidden = !!turns.length;
      if (!intro.hidden) {
        const example = sent ? 'What happens next?' : round?.plan.review ? 'What would you simplify in this design?' : [
          'Help me shape the idea', 'Suggest a stronger core loop', 'Pick a style that fits my game',
          'Recommend a quality and length', 'How can I avoid paid generation?', 'What’s missing from my brief?',
          'Help me decide between these choices', 'What should I show in a target image?', 'What should this game sound like?',
          'Which menus and HUD fit the decisions players make in this game?',
        ][step];
        fill(intro, h('b', null, 'What would you like to explore?'),
          small(writable() ? 'Send your current choices with a question. Review suggested edits here.' :
            'Discuss the plan here. Only your own review can approve it.'),
          [example, 'Explain the trade-offs'].map((s) => btn(s, () => {
            if (input.value && !input.value.includes(s)) {
              const combined = input.value.trimEnd() + '\n' + s;
              if (combined.length <= input.maxLength) replace(input, combined);
              else { fill(status, 'Shorten your message to add this prompt.'); input.focus(); }
            } else if (!input.value) replace(input, s);
            else input.focus();
          }, 'sparkle', 'btn-sm')));
      }
    }
    function sync() {
      toggle.setAttribute('aria-expanded', String(!panel.hidden));
      toggle.classList.toggle('gb-waiting', !!pending);
      for (const button of dialog.querySelectorAll('button.gb-fill')) button.disabled = busy || theirs();
      input.readOnly = busy;
      submit.disabled = busy || theirs() || !input.value.trim();
      cancel.hidden = !pending;
      cancel.disabled = busy;
      edit.disabled = theirs() || busy;
    }
    // A long answer should open at its first line, even with a large change preview.
    function revealAnswer() {
      const answer = log.lastElementChild?.querySelector('.gb-answer');
      log.scrollTop = log.scrollHeight - Math.max(log.clientHeight, (answer?.offsetHeight || 0) + 12);
    }
    function show(open, focus = true) {
      panel.hidden = !open;
      dialog.classList.toggle('gb-chatting', open);
      toggle.classList.remove('gb-unread');
      fill(toggle, icon('chat'), open ? 'Hide chat' : 'Agent Chat');
      sync();
      if (!open) { panel.remove(); toggle.focus(); return; }
      scroll.append(panel);
      chips();
      revealAnswer();
      if (focus) input.focus();
      if (!busy) poll();
    }
    function changed(patch, before) {
      const result = [];
      for (const [group, values] of [['fields', patch.fields], ['answers', patch.answers]]) {
        for (const [key, raw] of Object.entries(values || {})) {
          // Compare what the controls actually retain, including numeric normalization.
          const value = raw && (key === 'hours' || key === 'minutes') ? String(Number(raw)) :
            group === 'answers' || ['goal', 'sound', 'art'].includes(key) ? raw.trim().replace(/\n/g, ' ') : raw.trim();
          const old = before[group][key] || '';
          if (old === value) continue;
          const name = group === 'fields' ? titles[key] : round.plan.questions?.[key]?.prompt ?? patch.answerPrompts?.[key];
          if (group === 'answers' && (!name || questionList[key]?.prompt !== name)) continue;
          result.push({ group, key, name, old, value });
        }
      }
      return result;
    }
    function applyChanges(turn, rows, undo = false) {
      if (!writable() || saving || turn !== turns.at(-1)) return;
      const restore = log.contains(document.activeElement);
      const current = snapshot();
      if (!rows.every((r) => (r.group !== 'answers' || questionList[r.key]?.prompt === r.name)
        && (current[r.group][r.key] || '') === (undo ? r.value : r.old))) {
        applied = null;
        problem = 'Your choices changed. Check the latest values before applying.';
      } else {
        problem = '';
        for (const { group, key, old, value } of rows) {
          const next = undo ? old : value;
          if (group === 'fields') {
            apply({ [key]: next });
            if (key === 'art') syncArt();
          }
          else {
            answers[key].value = next;
            answers[key].dispatchEvent(new Event('input'));
          }
        }
        applied = undo ? null : { id: turn.id, rows };
        update();
        saveDraft();
        if (step === 2) drawLooks();
        if (step === 6) drawQuestion();
        if (step === 7) drawArt();
      }
      paint();
      if (restore) (log.lastElementChild?.querySelector('.gb-patch button') || input).focus();
    }
    function proposal(turn) {
      if (turn !== turns.at(-1) || !turn.response || !writable()) return null;
      const done = applied?.id === turn.id;
      const rows = done ? applied.rows : changed(turn.response, snapshot());
      if (!rows.length) return null;
      const action = btn(done ? 'Undo' : 'Apply changes', () => applyChanges(turn, rows, done),
        done ? 'undo' : 'check', done ? 'btn-sm' : 'btn-sm btn-primary');
      return h('div', { class: 'gb-patch' }, h('b', null, done ? 'Draft updated' : 'Suggested edits'),
        rows.map((r) => h('div', null, small(r.name), h('div', null,
          r.old && h('del', null, r.old), r.old && icon('right'), h('strong', null, r.value || 'Clear')))), action);
    }
    function waiting(container, text) {
      const resume = 'Resume my PixelRiver interview. Run pixelriver home --wait-for ' + round.round + ' --json and answer my Studio chat using the new-game skill.';
      fill(container, h('div', { class: 'gb-more' }, small(text),
        btn('Copy resume prompt', async () => {
          try { await navigator.clipboard.writeText(resume); fill(container, 'Paste into your coding agent to resume.'); }
          catch { fill(container, small(resume)); }
        }, 'copy', 'btn-sm btn-quiet')));
    }
    function info() {
      sync();
      const styleWait = h('div');
      if (pending && turns.some((turn) => turn.id === pending && turn.style)) {
        waiting(styleWait, connected ? 'Your agent is listening. You can keep editing.' : 'Waiting for ImageGen. If your agent stopped, paste the resume prompt into its chat.');
        const stop = btn('Cancel request', () => transmit(true), '', 'btn-sm btn-quiet');
        stop.disabled = busy;
        styleWait.append(stop);
      }
      customStyle.sync(turns, theirs() ? pending : null, busy, turns.at(-1)?.style ? problem : '', styleWait);
      if (picking && problem) {
        fill(list, small(problem));
        again.hidden = !!pending;
      } else if (picking && pending === picking.id) waiting(list, 'Finding ideas with your agent…');
      if (problem) { fill(status, problem); return; }
      if (busy) { fill(status, 'Sending…'); return; }
      if (pending) waiting(status, 'Waiting for your agent');
      else fill(status, small(connected ? 'Agent listening · Keep keys out of chat.' :
        turns.length ? 'Replies come from your coding agent.' : 'Open your coding agent to receive replies.'));
    }
    function paint() {
      chips();
      fill(log, turns.map((turn) => h('div', { class: 'gb-turn' },
        h('div', { class: 'gb-message' }, turn.message),
        turn.response && h('div', { class: 'gb-answer' }, rich(turn.response.text), proposal(turn)))));
      info();
      revealAnswer();
    }
    async function poll() {
      if (busy) return;
      window.clearTimeout(timer);
      const id = ++version;
      if (!dialog.open || busy || !state?.editable || (step !== 2 && panel.hidden && !pending && !missed.size && !round?.chatPending)) return;
      try {
        const data = await get('interview-chat');
        if (id !== version || !dialog.open) return;
        if ((data.conversation?.round || '') !== (round?.round || '')) {
          problem = 'The interview changed. Reopen New game for the latest version.';
          settlePicks(null, problem);
          info();
          return;
        }
        const incoming = data.conversation?.turns || [];
        const last = incoming.at(-1);
        const stamp = JSON.stringify(incoming);
        const listenerChanged = offline || connected !== data.listening;
        offline = false;
        connected = data.listening;
        if (data.listening || pending && last?.id === pending && last.response) agentAt = Date.now();
        // Sent while the agent seemed on its way back, and nothing picked it up: it is not there.
        if (picksPending() && seeking && !data.listening && !data.conversation?.taken && Date.now() - Math.max(seeking.sentAt, agentAt) > away) {
          agentAt = 0;
          const job = seeking;
          seeking = ticket = null;
          await transmit(true, null, true);
          seeking = job;
          settlePicks(null, alone(job.key), true);
          return;
        }
        settlePicks(last);
        if (stamp !== signature) {
          const arrived = pending && last?.id === pending && last.response;
          signature = stamp;
          turns = incoming.filter((turn) => !turn.fill);
          pending = last && !last.response ? last.id : null;
          if (round) round.chatPending = !!pending;
          if (arrived && !last.fill && panel.hidden) toggle.classList.add('gb-unread');
          problem = '';
          if (picking?.id) {
            if (last?.id !== picking.id) problem = 'The request changed. Your text is unchanged.';
            else if (last.response && last.fill === picking.key) offer(last.response.ideas);
          }
          if (applying && applying.id === last?.id && last.response && writable()) {
            const draft = applying.draft;
            applying = null;
            if (JSON.stringify(draft) === JSON.stringify(snapshot()) && !saving) {
              const rows = changed(last.response, draft);
              if (rows.length) applyChanges(last, rows);
            } else problem = 'Your draft changed while you waited. Review the suggested edits.';
          }
          paint();
        } else if (listenerChanged) info();
        nextPicks();
        if (missed.size && !pending && !seeking && data.listening) {
          const back = [...missed];
          missed.clear();
          for (const [key, again] of back) if (again() === false) missed.set(key, again);
        }
      } catch {
        if (id === version) {
          offline = true;
          settlePicks(null, 'Studio is unavailable. Try again.', true);
          fill(status, 'Reconnecting to Studio…');
          if (picking && pending && pending === picking.id) fill(list, small('Reconnecting to Studio…'));
        }
      } finally {
        if (id === version && (pending || missed.size || !panel.hidden)) timer = window.setTimeout(poll, document.hidden ? 8000 : pending ? 950 : 4500);
      }
    }
    async function transmit(stop, target = null, unheard = false) {
      if (busy || saving || !state?.editable || (stop ? !pending : pending && theirs() || (!target && !input.value.trim()))) return;
      if (!stop && pending) {
        if (seeking) waitingPicks.set(seeking.key, { on: seeking.on, manual: false });
        seeking = ticket = null;
        yielding = true;
        try { await transmit(true); } finally { yielding = false; }
        if (busy || pending) return;
      }
      if (stop) applying = null;
      const draft = snapshot();
      // The agent writes this one from the idea and the answers: a copy of them in the field is no draft of the owner's.
      if (target && target === seeking && target.key === 'loop') delete draft.fields.loop;
      const data = { digest: state.digest, round: round?.round || '', ...(stop ? { cancel: pending } :
        target?.style ? { message: target.style.styleId ? 'Create a gameplay target with ImageGen' : 'Create a custom style with ImageGen', step: 'Style', style: JSON.stringify(target.style),
          fields: JSON.stringify(Object.fromEntries(['pitch', 'world', 'camera', 'uiMode'].filter((key) => draft.fields[key] && visualText(draft.fields[key]))
            .map((key) => [key, draft.fields[key]]))), answers: '[]' } :
        { message: target ? 'Suggest ideas for ' + target.title + (target.key === 'imagePrompt' ? ' · ' + frameName({ kind, label:subject }) : '') : input.value.trim(),
          step: (context() + (step === 6 && questionList[currentQuestion] ? ' · ' + (currentQuestion + 1) : step === 7 ? ' · ' + frameName({ kind, label:subject }) : '')).slice(0, 64),
          // Chat validates the same draft twice. Quick only defers unanswered questions on submission.
          fields: JSON.stringify(chatFields(draft.fields)), answers: JSON.stringify(draft.answers.slice(0, round?.plan.questions?.length || 0)),
          ...(target ? { fill: target.key, current: target.before } : {}) }) };
      const id = ++version;
      window.clearTimeout(timer);
      problem = '';
      busy = true;
      info();
      try {
        const result = await post('interview-chat', data);
        if (id !== version || !dialog.open) return;
        if (!result.ok) { problem = result.error || 'Could not send this message.'; return; }
        if (!round) {
          round = { round: result.round, state: 'pending', plan: {} };
          if (step === 5) go(step, false);
          // The first AI request binds this draft to a round, even with no text edit.
          saveDraft();
        }
        pending = stop ? null : result.id;
        if (stop && !unheard) agentAt = Date.now();
        round.chatPending = !!pending;
        if (target) {
          target.id = result.id;
          if (target === seeking) {
            ticket = { id: result.id, key: target.key, expected: target.expected, seed: (target.on.seed || target.on.stamp)() };
            saveDraft();
          }
        }
        else if (!stop) {
          applying = writable() && edit.checked ? { id: result.id, draft } : null;
          edit.checked = false;
          input.value = '';
          input.dispatchEvent(new Event('input'));
          applied = null;
        }
        signature = '';
      } catch {
        problem = 'Could not confirm delivery. Check the conversation before sending again.';
      } finally {
        if (id === version) {
          busy = false;
          if (target && target === seeking && !target.id) settlePicks(null, problem);
          if (target && !target.style && target !== picking && target !== seeking && pending === target.id) await transmit(true);
          else { info(); await poll(); }
          nextPicks();
        }
      }
    }
    composer.addEventListener('input', (e) => { e.stopPropagation(); sync(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); transmit(false); }
    });
    function reset() {
      version++;
      picking = seeking = ticket = null;
      waitingPicks.clear();
      missed.clear();
      agentAt = 0;
      chooser.close();
      fill(list);
      window.clearTimeout(timer);
      panel.hidden = true;
      panel.remove();
      dialog.classList.remove('gb-chatting');
      toggle.classList.remove('gb-unread');
      fill(toggle, icon('chat'), 'Agent Chat');
      turns = [];
      pending = applying = applied = null;
      busy = connected = offline = edit.checked = false;
      input.value = signature = problem = '';
      discardUndo.get(input)();
      fill(log);
      fill(status);
      sync();
    }
    return { toggle, reset, chips, poll, suggest, requestPicks, cancelPicks, declinePicks, picksPending,
      picks: () => ticket, restorePicks: (saved) => { ticket = saved || null; },
      start: () => openByChoice || !round?.plan.review && matchMedia('(min-width:961px)').matches ? show(true, false) : poll(),
      busy: () => busy, hide: () => show(false),
      createStyle: (style) => transmit(false, { style }),
      showPending: () => { show(true, false); (cancel.hidden ? toggle : cancel).focus(); },
      compose: () => input.value, resume: (s) => { input.value = s; show(true); } };
  }
  const chat = interviewPanel();

  // File contents remain local until the owner explicitly saves or sends the reviewed brief.
  const transfer = h('dialog', { class: 'gb-transfer', 'aria-labelledby': 'gb-transfer-heading' });
  const transferText = h('textarea', { rows: 12, spellcheck: false, 'aria-label': 'Portable brief JSON', placeholder: 'Paste a pixelriver.brief/1 JSON brief here.' });
  const transferNote = h('small', { role: 'status' });
  const briefFile = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
  let transferVersion = 0;
  const transferButton = btn('Brief file', () => {
    transferVersion++;
    transferText.value = '';
    transferNote.textContent = 'Review opens the imported design in place of this draft. You can undo before saving. Spending and approvals stay local.';
    transfer.showModal();
    transferText.focus();
  }, 'download', 'btn-sm gb-transfer-button');
  const exportFile = btn('Export JSON', () => {
    try {
      const value = exportPortable(getFields(true));
      transferVersion++;
      const raw = JSON.stringify(value, null, 2) + '\n';
      const url = URL.createObjectURL(new Blob([raw], { type: 'application/json;charset=utf-8' }));
      h('a', { download: 'Game brief.json', href: url }).click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      transferText.value = raw;
      const long = (value.loop?.length || 0) - phoneLoop;
      transferNote.textContent = long > 0 ? 'Exported for another Studio. To open it on Android, shorten Gameplay by ' + long + ' and export again.'
        : 'Exported for Android or another Studio. No permissions or image attachments included.';
    } catch (e) { transferNote.textContent = e.message; }
  }, 'download');
  briefFile.addEventListener('change', async () => {
    const file = briefFile.files[0], version = ++transferVersion;
    briefFile.value = '';
    if (!file) return;
    if (file.size > portableLimit) { transferNote.textContent = 'Use a brief JSON file smaller than 96 KiB.'; return; }
    try {
      const raw = await file.text();
      if (version !== transferVersion || !transfer.open) return;
      transferText.value = raw;
      transferNote.textContent = 'File loaded. Check the JSON, make any corrections, then review the import.';
    } catch { if (version === transferVersion) transferNote.textContent = 'Could not read this file. Paste the JSON instead.'; }
  });
  transferText.addEventListener('input', () => { transferVersion++; });
  const reviewImport = btn('Review import', () => {
    if (saving || sent || round?.plan.review || round?.chatPending || artBusy || chat.busy()) {
      transferNote.textContent = 'Finish the current action before importing a brief.';
      return;
    }
    try {
      const imported = importPortable(transferText.value);
      const rows = JSON.parse(imported.clarifications);
      const asked = round?.plan.questions || [];
      if (new Set([...asked.map((q) => q.prompt), ...rows.map((q) => q.prompt)]).size > maxQuestions) throw new Error('This interview has too many questions to combine. Keep at most 24 distinct questions.');
      // Preserve local preferences; imported permission-like fields are never applied.
      for (const key of ['costs', 'assets', 'approval', 'target', 'imagery', 'hours']) delete imported[key];
      beforeImport = snapshotDraft();
      portableData = imported.portable;
      quick = true;
      apply(imported);
      resetArt();
      customStyle.reset();
      showQuestions(imported.clarifications);
      manualPlay = !!(imported.loop || imported.goal);
      playStarted = false;
      editing = false;
      transfer.close();
      go(5);
      saveDraft();
      note.textContent = 'Imported for review. Edit any section before saving or sending. Nothing has started.';
    } catch (e) { transferNote.textContent = e.message; }
  }, 'right', 'btn-primary');
  transfer.append(h('div', { class: 'gb-more' }, h('h3', { id: 'gb-transfer-heading' }, 'Take your idea with you'),
    K.iconBtn('x', 'Close brief file', () => transfer.close())),
    small('Move a brief between Android and desktop with a JSON file. Extra design data stays with it.'),
    transferText, transferNote, h('div', { class: 'gb-transfer-actions' }, btn('Load JSON file', () => briefFile.click(), 'plus'), exportFile, reviewImport), briefFile);
  transfer.addEventListener('close', () => { transferVersion++; });
  dialog.append(transfer);

  const copyText = () => {
    const f = getFields(true);
    return text(f, pickedLook(f)?.ui?.direction);
  };
  function qualityAndLength(f) {
    const minutes = playMinutes(f);
    const quality = f.finish === 'Blockout' ? 'Prototype' : f.finish;
    if (f.length === 'Custom' && !(Number(minutes) > 0 && Number(minutes) <= 10000)) return quality + ' · Set minutes';
    return minutes ? quality + ' · ' + minutes + ' min' : quality;
  }
  // A style is a reference, never a picture of the game. Exporting a new idea from
  // an existing game must not bring that game's target along either.
  function refreshTarget() {
    if (!dialog.open || !state) return;
    const host = main.querySelector('.gb-cover');
    if (!host) return;
    const gameplay = match(selected('gameplay'));
    const src = state.editable ? (selected('gameplay') ? gameplay?.src || '' : targetSrc()) : '';
    if (host.dataset.src === src) return;
    host.dataset.src = src;
    host.querySelector('figure')?.remove();
    if (!src) return;
    const img = h('img', { alt: 'Game target' });
    const frame = h('figure', { hidden: true }, img);
    img.addEventListener('load', () => { frame.hidden = false; });
    img.addEventListener('error', () => frame.remove());
    if (gameplay) frame.append(btn('View target', () => enlarge(gameplay)));
    host.prepend(frame);
    img.src = src;
  }
  /** What the agent wrote, as K.rich reads it; `design`: an older design summary's bare titles are headings too. */
  const rich = (value, design = false) => K.rich(value, { titles: design, cls: 'gb-prose' });
  function editSection(i, label, symbol = 'pen') {
    const button = btn(label, () => {
      if (i !== 4) editing = true;
      if (i === 7) {
        switchKind('gameplay');
        const first = mainTarget();
        if (first) { showImage(first.id); using = first.id; }
      }
      go(i);
    }, symbol, 'btn-sm btn-quiet');
    button.setAttribute('aria-label', 'Edit ' + names[i]);
    return button;
  }
  function recommendations(page, manual = false, quiet = false) {
    const asking = page === 6;
    if (!state.editable || !asking && (!pitch.value.trim() || portableData)) return;
    const area = asking ? questionStatus : styleStatus;
    const styleKey = () => JSON.stringify([pitchKey(), manualPlay && loop.value, goal.value, answers.map((a) => a.value)]);
    const stamp = asking ? pitchKey : styleKey;
    // The first set comes by itself, and again when the idea changed before an answer. A later set only on request.
    const first = !answers.length || !!questionSeed && questionSeed !== pitchKey() && !answered();
    // So does the first set about a game found here: the answers that found it stay, ahead of it.
    const about = !first && ideaFound();
    // A later set still on its way is picked up again after a reload or another page.
    if (asking && !manual && !first && !about && chat.picks()?.key !== 'questions') { fill(area); return; }
    if (!asking && !manual && styleSeed === styleKey() && suggestedLooks.length === 3) { fill(area); return; }
    if (!asking && !manual && styleSeed !== styleKey()) { suggestedLooks = []; drawLooks(); }
    const pending = (active) => {
      if (asking) {
        questionTitle.hidden = questions.hidden = active;
        if (active) checkpoint.hidden = true;
        if (step === 6) {
          const advance = footer.querySelector('.gb-actions .btn-primary');
          if (advance) advance.disabled = active;
        }
        if (step === 6 && !active) drawQuestion();
      } else if (!expanded) gallery.hidden = active && !quiet;
    };
    const fallback = (message) => {
      if (asking) noQuestions = message;
      pending(false);
      // the checkpoint says it beside its own Ask me more: one button asks
      if (asking && !checkpoint.hidden) { fill(area); return; }
      fill(area, small(message), btn(asking ? 'Ask again' : 'Retry suggestions',
        () => recommendations(page, true), 'refresh', 'btn-sm btn-quiet'));
    };
    noQuestions = '';
    pending(true);
    fill(area, small(!asking ? 'Choosing three styles…' : pitch.value.trim() ? 'Your agent is writing questions for this game…' : 'Your agent is writing questions to find your game…'),
      btn('Cancel', () => chat.declinePicks(asking ? 'questions' : 'search'), '', 'btn-sm btn-quiet'));
    const receive = (choices) => {
      pending(false);
      fill(area);
      if (asking) {
        const kept = first ? [] : questionList.map((q, i) => ({ ...q, answer: answers[i].value.trim() })).filter((q) => !about || q.answer);
        questionSeed = pitchKey();
        if (first || about) {
          found = kept.length;
          showQuestions(JSON.stringify([...kept, ...choices]), found);
        } else for (const q of choices) addQuestion(q);
        if (step === 6) turnTo(kept.length);
      } else {
        suggestedLooks = choices;
        styleSeed = styleKey();
        drawLooks();
      }
      update();
      saveDraft();
    };
    chat.requestPicks(asking ? 'questions' : 'search', { stamp, ...(asking ? { seed: () => pitch.value.trim() } : {}), result: receive, error: fallback,
      declined: () => fallback(asking ? 'No new questions.' : 'You can keep editing.'),
      // Never in place of a question they are reading, nor of a gallery they pick from.
      again: () => step !== page || !asking && pickedLook(getFields()) ? true : asking && currentQuestion < answers.length ? false : recommendations(page, manual, true),
    }, manual);
  }
  function summary(f) {
    pages[5].querySelector('h3').textContent = f.title || 'Review your game';
    // The gameplay seed begins with the idea. Show the decisions after it in the
    // small tile, without changing what the editor and the builder receive.
    const seeded = f.loop === f.pitch || f.loop.startsWith(f.pitch + '\n');
    const details = seeded ? f.loop.slice(f.pitch.length).trim() : f.loop;
    const gameplay = details || f.goal || (f.loop && 'From your idea');
    // Only the original questions are sent when left blank in Quick. Extra prompts are optional.
    const asked = round?.plan.questions?.length || 0;
    const decisions = answers.flatMap((line, i) => {
      const answer = line.value.trim();
      if (!answer && i >= asked && (quick || i >= firstSet())) return [];
      const prompt = questionList[i].prompt;
      const button = btn('', () => { editing = true; turnTo(i); }, '', 'gb-decision-row');
      button.title = prompt;
      button.append(h('span', null, prompt), h('b', null, answer || (quick ? 'Open for the agent' : 'Needs an answer')), icon('pen'));
      return [button];
    });
    const open = decisions.length - answered();
    const questionCount = [answered() && answered() + ' answered',
      open && open + (quick ? ' open for the agent' : ' to answer')].filter(Boolean).join(' · ');
    const name = looks.find((s) => s.id === f.styleId)?.name || f.styleName;
    const direction = f.art || f.styleDescription;
    const style = name && direction.slice(0, name.length).toLowerCase() === name.toLowerCase() &&
      !/^[\p{L}\p{N}]/u.test(direction.slice(name.length)) ? '' : name;
    const card = (i, value, label = names[i]) => {
      const b = editSection(i, '', symbols[i]);
      b.className = 'gb-review-card gb-review-' + i;
      const id = 'gb-choice-' + i;
      b.title = value || 'Open for suggestions';
      b.setAttribute('aria-describedby', id);
      b.append(h('span', null, small(label), h('b', { id }, b.title)), icon('pen'));
      return b;
    };
    const frames = h('div', { class: 'gb-review-7' },
      picks.length > 0 && chosenFrames(),
      targetStyleChanged() && small('This image uses an earlier style. Keep it or create another.'));
    const choices = h('div', { class: 'gb-review-choices' },
      h('div', { class: 'gb-tiles' },
        card(0, f.pitch, f.world === 'Open' ? 'Idea' : 'Idea · ' + f.world),
        card(6, questionCount || 'Add answers'),
        card(1, gameplay),
        card(2, [...new Set([style, f.art, f.styleDescription].filter(Boolean))].join(' · ')),
        card(3, qualityAndLength(f)), card(8, f.sound),
        card(9, [f.uiMode, pickedLook(f)?.name].filter(Boolean).join(' · '))),
      h('div', { class: 'gb-edit-links' },
        editSection(7, 'Visual target', 'image'),
        state.editable && editSection(4, noPaid ? 'No paid calls' : f.costs, 'key')),
      state.editable && small('Pixel River will propose a plan. Building and paid generation need your approval.'));
    // Preserve every character and line break for the manual copy fallback.
    const raw = copyText().split(/(^[^\n—]{1,34} — )/m).map((part, i) => i % 2 ? h('strong', null, part) : part);
    const undo = beforeImport && btn('Undo import', () => {
      if (!matches(beforeImport) || saving || artBusy || chat.busy() || round?.chatPending) {
        note.textContent = 'Finish the current request before restoring your draft.';
        return;
      }
      draft = { ...beforeImport, message: chat.compose() };
      beforeImport = null;
      mount({ ...state, interview: round });
      saveDraft();
      note.textContent = 'Previous draft restored.';
    }, 'undo', 'btn-sm');
    fill(review, undo, h('div', { class: 'gb-review-grid' }, picks.length > 0 && frames, choices),
      decisions.length > 0 && h('div', { class: 'gb-decisions' }, decisions),
      portableData && group('Portable data · preserved for export', h('pre', null, portableText(f))),
      group('Full brief for your agent', h('pre', null, raw)));
  }
  function update() {
    if (!manualWorld) world.value = pitchWorld();
    minutes.required = !(minutes.disabled = custom.hidden = !form.querySelector('[name=length][value=Custom]:checked'));
    seedGameplay();
    const f = getFields();
    sounds.sync();
    uiSummary.textContent = 'Menus & HUD · ' + f.uiMode;
    const style = pickedLook(f);
    if (step === 9) fill(uiPair, style?.ui
      ? [h('div', null, h('b', null, style.name), small(style.ui.direction)), styleUiButton(K, dialog, style)]
      : small('Your agent will match the interface to the game’s visual direction.'));
    for (const { control, what, count, max } of counted) {
      const length = control.value.trim().length, excess = length - max;
      count.textContent = excess > 0 ? 'Shorten by ' + excess : length + ' / ' + max;
      control.setCustomValidity(excess > 0 ? 'Shorten your ' + what + ' to ' + max + ' characters. Your draft is still here.' : '');
    }
    priorGoal.hidden = !goal.value;
    askIdea.hidden = !quick || !ideaFound();
    for (const b of worlds.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.textContent.trim() === f.world));
    if (step === 0) refreshIdeaImage();
    pitch.setCustomValidity(pitch.value.trim() ? '' : 'Describe your idea first.');
    for (const [i, line] of answers.entries()) {
      line.required = !quick && i < firstSet();
      line.setCustomValidity(!line.required || line.value.trim() ? '' : 'Choose a direction or write an answer.');
    }
    references.hidden = !state.editable && f.imagery !== 'I have references' && !reference.value;
    note.textContent = '';
    if (step === 2) {
      customStyle.controls();
      for (const b of gallery.querySelectorAll('[data-style]')) b.setAttribute('aria-pressed', String(style?.id === b.dataset.style));
    }
    if (step === 5) summary(f);
    syncForward();
  }
  function valid(only = -1) {
    for (const i of order) {
      const page = pages[i];
      if (only >= 0 && i !== only) continue;
      const field = page.querySelector('input:invalid,textarea:invalid,select:invalid');
      if (field) {
        if (i === 6) turnTo(answers.indexOf(field));
        else if (step !== i) go(i);
        field.reportValidity();
        return false;
      }
    }
    return true;
  }
  async function copy() {
    if (!valid()) return;
    try {
      await navigator.clipboard.writeText(copyText());
      note.textContent = 'Copied. Paste into your agent chat.';
    } catch {
      const d = review.lastElementChild;
      d.open = true;
      const range = document.createRange();
      range.selectNodeContents(d.querySelector('pre'));
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
      d.scrollIntoView({ block: 'nearest' });
      note.textContent = 'Use your copy shortcut.';
    }
  }
  function download() {
    if (!valid()) return;
    const url = URL.createObjectURL(new Blob([copyText() + '\n'], { type: 'text/markdown;charset=utf-8' }));
    h('a', { download: 'Game brief.md', href: url }).click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
    note.textContent = 'Put Game brief.md in the new project.';
  }
  const submit = (title) => h('button', { type: 'submit', class: 'btn btn-primary' }, icon(round ? 'send' : 'check'), title);
  // Advance can start a paid request only from the button that explicitly describes it.
  // Tabs, Enter, mounting, refreshing, reopening and navigating back never initiate a charge.
  function offerMain() {
    const f = getFields();
    // Leave an explicit change of source to the target screen, where it is visible.
    return !editing && kind === 'gameplay' && (!using || using === mainReference()?.id) &&
      f.pitch && firstTargetAvailable() && !imagePrompt.value.trim() && !directions.get('gameplay/')?.trim();
  }
  function needTarget() {
    editing = true;
    switchKind('gameplay');
    go(7);
    note.textContent = mainTarget() ? '' : 'Choose a generated gameplay image to finish your brief.';
  }
  function offerSet(missing, all = false) {
    const f = getFields(), base = mainTarget();
    if (!base || quick || kind !== 'gameplay' || viewed && viewed !== base.id || using && using !== base.id ||
      naming || !loaded || makerOf(base) !== 'openai' || saving || artBusy || !f.pitch) return [];
    return (missing || framePlan().missing).filter((item) => all || !omittedFrames.has(frameKey(item)));
  }
  function syncForward() {
    if (!state?.editable || sent || round?.plan.review) return;
    trackImage();
    const actions = footer.querySelector('.gb-actions');
    if (!actions) return;
    if (step === 5) {
      const send = actions.querySelector('[type=submit]'), gate = actions.querySelector('.gb-target-gate');
      if (send && gate) {
        const chosen = !!mainTarget();
        send.hidden = !chosen;
        gate.hidden = chosen;
      }
      return;
    }
    if (step === 7) {
      const base = mainTarget();
      const frames = offerSet();
      const count = frames.length;
      const next = editing ? 'Return to Review' : quick ? (base ? 'Review' : 'Review draft') : 'Continue';
      const price = count && imageSettings(frames.map((item) => item.kind)) + ' · Main target reference';
      const selected = match(pickForSlot());
      const { active } = artOptions(selected);
      const choose = generated(active) && forSlot(active) && active.id !== selected?.id;
      const signature = JSON.stringify([base?.id, frames, next, pendingFrames.length, choose, price]);
      if (actions.dataset.set === signature) return;
      actions.dataset.set = signature;
      actions.dataset.offer = String(!!count);
      const order = count > 0 && btn('Generate ' + count + (count === 1 ? ' paid image' : ' paid images'), (event) => {
        if (event.detail > 1 || step !== 7 || !event.currentTarget.isConnected || base?.id !== mainTarget()?.id ||
          JSON.stringify(offerSet()) !== JSON.stringify(frames) || !valid(2)) return;
        startFrame(frames, base);
      }, 'sparkle', 'gb-generate-set');
      if (order) {
        order.title = frames.map(frameName).join(' · ') + ' · ' + price;
        order.setAttribute('aria-description', order.title);
      }
      const stop = pendingFrames.length > 0 && btn('Stop after this image', () => {
        pendingFrames = [];
        syncForward();
        drawArt();
      }, '', 'btn-sm');
      fill(actions, count > 0 && small(price), order, stop, btn(next, forward, 'right', choose ? 'btn-quiet' : 'btn-primary'));
      return;
    }
    if (editing || !(step === 3 && !quick || step === 0)) return;
    const offer = (step === 3 || quick) && Boolean(offerMain());
    const price = offer ? targetPrice(mainReference()) : '';
    const next = step === 0 && noIdea() ? 'Help me find an idea' : offer ? 'Target options' : quick ? (mainTarget() ? 'Review' : 'Visual target') : 'Continue';
    if (actions.dataset.price === price && actions.dataset.next === next) return;
    actions.dataset.price = price;
    actions.dataset.next = next;
    actions.dataset.offer = String(offer);
    // A navigation control never changes into a purchase. The dedicated paid control
    // is a new button, checked against the live draft at the moment of activation.
    const generate = offer && btn('Generate target · ' + orderWords(makerOf(mainReference())), (event) => {
      if (event.detail > 1 || !event.currentTarget.isConnected || step !== (quick ? 0 : 3) ||
        !offerMain() || price !== targetPrice(mainReference()) || !valid()) return;
      switchKind('gameplay');
      go(7);
      generateOne(getFields(), mainReference());
    }, 'sparkle', 'btn-primary');
    fill(actions, offer && small(price), btn(next, forward, 'right', offer ? 'btn-quiet btn-sm' : 'btn-primary'), generate);
  }
  function changeMode(toQuick) {
    if (quick === toQuick && !editing && step === 0) return;
    editing = false;
    quick = toQuick;
    go(0);
  }
  const noIdea = () => !!state?.editable && !pitch.value.trim();
  // The next question their agent still waits for, when it asked more about a sent brief.
  const openNext = () => followUp ? answers.findIndex((a, i) => i > currentQuestion && i < round.plan.questions.length && !a.value.trim()) : -1;
  function forward(event) {
    // The second click on Generate can land on the navigation button replacing it.
    if (event?.detail > 1) return;
    if (agentFrame) { if (valid(step)) go(7); return; }
    if (step === 0 && !editing && noIdea()) { delete declined.questions; go(6); return; }
    if (step === 6 && openNext() > 0) { turnTo(openNext()); return; }
    if (editing) { if (step === 6 || valid(step)) go(5); return; }
    if (step === 6 && currentQuestion < answers.length) {
      if (questionTitle.hidden) { note.textContent = 'Wait for the questions or cancel the request.'; return; }
      if (!answers[currentQuestion].reportValidity()) return;
      if (currentQuestion + 1 < answers.length) return turnTo(currentQuestion + 1);
      if (!valid(6)) return;
    }
    if (!valid(step)) return;
    if (step === 6 && noIdea()) {
      go(0);
      if (answered()) chat.suggest(pitch, 'pitch', 'Ideas from your answers', () => {});
      return;
    }
    if (quick && step === 6) { go(0); return; }
    if (quick && step === 0 && state.editable && !mainTarget()) { switchKind('gameplay'); go(7); return; }
    go(quick && (step === 0 || step === 7) || editing ? 5 : order[order.indexOf(step)+1]);
  }
  function go(i, focus = true, exact = false) {
    if (saving || sent || round?.plan.review) return;
    if (i !== 7) pendingFrames = [];
    if (i !== 2) agentFrame = false;
    if (i === 4) { openSetup(false); return; }
    if (i === 5) editing = followUp = false;
    if (i !== 6) questionTitle.hidden = false;
    if (i !== 2) gallery.hidden = false;
    if (i !== 0) voice?.abort();
    if (i !== 8) sounds.stop();
    if (i === 1) playStarted = true;
    step = i;
    modeQuick.setAttribute('aria-pressed', String(quick));
    modeFull.setAttribute('aria-pressed', String(!quick));
    nav.hidden = quick;
    dimensions.hidden = quick;
    ideaScope.hidden = !quick;
    const host = quick && i !== 3 ? ideaScope : fullScope;
    if (scope.parentNode !== host) host.append(scope);
    quickUi.hidden = !quick || i !== 0;
    const choicesHost = quickUi.hidden ? fullUi : quickUi;
    if (uiChoices.parentNode !== choicesHost) choicesHost.append(uiChoices);
    chat.chips();
    for (const j of order) pages[j].hidden = j !== step;
    // With the idea found, the way on is the questions about it. One the owner picked still opens.
    const onward = i === 6 && !exact && ideaFound();
    if (onward) currentQuestion = answers.length;
    if (i === 6) drawQuestion();
    if (i === 7) { delivered = ''; openTargets(); }
    const position = order.indexOf(i);
    const tabs = order.map((j) => {
      const tab = btn(names[j], () => {
        if (step === 5 && j !== 5) editing = true;
        go(j);
      }, symbols[j]);
      tab.title = names[j];
      tab.setAttribute('aria-current', step === j ? 'step' : 'false');
      return tab;
    });
    fill(nav, tabs);
    if (!quick) tabs[position].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const end = i === 5;
    const next = btn(i === 6 && (editing ? openNext() > 0 : currentQuestion < answers.length-1) ? 'Next question' : i === 6 && noIdea() ? 'Find my game' :
      agentFrame ? 'Visual target' : editing ? 'Return to Review' : quick && i === 6 ? 'Done' : i === 0 && quick || i === 8 ? 'Review' : 'Continue', forward, '', 'btn-primary');
    next.append(icon('right'));
    const exports = end && !round;
    const back = () => {
      if (i === 6 && currentQuestion) return turnTo(currentQuestion-1);
      go(agentFrame ? 7 : editing ? 5 : quick && end ? (state.editable ? 7 : 0) : quick && i === 7 ? 0 : order[position-1]);
    };
    fill(footer, i > 0 && !editing ? btn('Back', back, 'left', 'btn-quiet') : null, note,
      h('div', { class: 'gb-actions' },
        editing && i === 6 && currentQuestion > 0 && btn('Previous question', back, 'left', 'btn-quiet'),
        exports && btn('Download', download, 'download', 'btn-quiet'),
        exports && btn('Copy for agent', copy, 'copy', state.editable ? '' : 'btn-primary'),
        end && state.editable && btn('Choose target', needTarget, 'image', 'btn-primary gb-target-gate'),
        end ? state.editable && submit(round ? 'Send to agent' : 'Save brief') : next));
    update();
    if (i === 2) {
      drawLooks();
      customStyle.render();
      if (state.editable && !chat.busy()) chat.poll();
    }
    if (i !== 0 && i !== 6) writeGameplay();
    if (i === 2 && !agentFrame || i === 6 && (onward || !ideaFound())) recommendations(i);
    if (!state.editable) note.textContent = state.error || 'Export for a separate project. This game stays unchanged.';
    scroll.scrollTop = main.scrollTop = 0;
    if (focus) pages[i].querySelector('h3')?.focus({ preventScroll: true });
    if (dialog.open) saveDraft();
  }
  function single(title, ...content) {
    nav.hidden = true;
    scroll.classList.add('gb-single');
    fill(main, headline(title), ...content);
    refreshTarget();
    scroll.scrollTop = main.scrollTop = 0;
    main.querySelector('h3').focus({ preventScroll: true });
  }
  function cover(fields) {
    return h('div', { class: 'gb-cover' },
      h('div', null, h('b', null, fields.title || project()),
        small([fields.world !== 'Open' && fields.world, qualityAndLength(fields),
          pickedLook(fields)?.name || fields.styleName || fields.art, fields.uiMode && fields.uiMode + ' UI'].filter(Boolean).join(' · '))));
  }
  function designReview() {
    feedback.setCustomValidity('');
    feedback.value = '';
    feedback.placeholder = 'What to change, or “design only” to hold the build.';
    const design = rich(round.plan.review, true);
    const models = state.modelPlan;
    const title = design.firstElementChild;
    if (design.childElementCount > 1 && title.matches('h4,h5') && title.textContent.trim() === (state.fields.title || project())) title.remove();
    single('Review the design', round.again && h('p', { class: 'gb-again' }, icon('alert'), 'Your earlier approval no longer counts'), h('div', { class: 'gb-decision' },
      h('div', { class: 'gb-plan' }, design, models && group('3D model sourcing · ' + models.quality,
        h('p', null, models.guidance), small(models.costs + '. Ask for changes if the plan leaves a model source unclear.'))),
      h('div', { class: 'gb-reply' }, cover(state.fields), field('Your reply (optional)', feedback),
        small('Spending still needs your yes.'))));
    fill(footer, note, h('div', { class: 'gb-actions' },
      btn('Request changes', () => send('revise'), 'pen'), btn('Approve and build', () => send('build'), 'check', 'btn-primary')));
  }
  /** Their approval no longer counts: the plan changed after it, or their order to build was taken back, and the agent sends the plan here again. */
  function lapsed() {
    const page = (title, look, head, text) => single(title, cover(state.fields),
      h('div', { class: 'gb-sent' }, ic(look, 36), h('div', null, h('b', null, head), h('p', { role: 'status' }, text))));
    page(round.takenBack ? 'Build order taken back' : 'Your plan changed', 'alert', 'Your approval no longer counts',
      round.heard ? 'Approve the plan again when it comes here.' : 'Say “continue” in your agent’s chat.');
    fill(footer, note, btn('Back to Studio', () => dialog.close(), 'home'));
    follow(() => {}, () => page('Build started', 'check-circle', 'Your agent builds the game', 'Follow the build in Studio.'));
  }
  /** Follow the round on show while its page is open: a new one, or one that lapsed, opens in its place; `same` hears of the rest, and `begun` that the build started, which ends it as a round that is no longer current does. */
  function follow(same, begun) {
    window.clearTimeout(listening);
    const id = load, shown = round;
    const watch = async () => {
      if (!dialog.open || id !== load || !sent) return;
      try {
        const latest = await get('game-brief');
        if (!dialog.open || id !== load) return;
        const next = latest.interview;
        if (next && (next.round !== shown.round || !!next.lapsed !== !!shown.lapsed || !!next.heard !== !!shown.heard)) {
          const unsent = chat.compose();
          mount(latest);
          if (unsent) chat.resume(unsent);
          return;
        }
        note.textContent = '';
        same(latest);
        if (latest.started) return begun();
        if (!latest.editable) {
          note.textContent = latest.error || 'The round is no longer current. Return to Studio to check the project.';
          return;
        }
      } catch { note.textContent = 'Reconnect to Studio to see new rounds.'; }
      if (id === load && dialog.open) listening = window.setTimeout(watch, document.hidden ? 10000 : 2400);
    };
    listening = window.setTimeout(watch, 2000);
  }
  function receipt() {
    sent = true;
    const message = chat.compose();
    chat.reset();
    modes.remove();
    transferButton.remove();
    setupButton.remove();
    chat.start();
    if (message) chat.resume(message);
    // `accept` is an approval of the design alone, from before the button said it builds.
    // A reply beside the button can hold the build back, so it is not announced as started then.
    const revise = round.decision === 'revise', pressed = round.decision === 'build', build = pressed && !round.feedback?.trim();
    const pending = h('div', { class: 'gb-pending' });
    const actions = () => {
      const target = nextReview();
      if (target && target.to !== pending.dataset.to) {
        pending.dataset.to = target.to;
        fill(pending, h('b', null, target.title), h('a', { class: 'btn btn-primary', href: '#' + target.to }, target.button || 'Open review', icon('right')));
      } else if (!target && pending.dataset.to) { delete pending.dataset.to; fill(pending); }
    };
    const pickup = h('b', { role: 'status' });
    const progress = h('div', { 'aria-live': 'polite' });
    const status = (started = false) => {
      const approved = pressed || round.decision === 'accept';
      const key = started ? 'started' : round.collected ? 'collected' : 'saved';
      if (progress.dataset.phase === key) return;
      progress.dataset.phase = key;
      pickup.textContent = round.collected ? 'Collected by your agent' : started ? 'Reply saved' : 'Saved · Waiting for your agent to collect';
      fill(progress, h('b', null, started ? 'Build started' : build ? 'Your agent starts the build' : pressed ? 'Your agent reads your reply first' : approved ? 'Build has not started' : 'What happens next?'),
        h('p', null, started ? 'Follow the build in Studio.' : pressed ? 'Spending still needs your yes.' : approved
          ? 'Your agent checks your reply for permission to build. Paid work needs separate approval.'
          : 'The next round appears here. You can also return to Studio and open New game to pick up where you left off.'),
        !started && !round.collected && small('If your agent stopped waiting, ask it to resume the interview.'));
    };
    status();
    single(revise ? 'Changes requested' : build ? 'Approved to build' : round.decision ? 'Design approved' : 'Your brief is in',
      cover(state.fields),
      h('div', { class: 'gb-sent' }, ic('check-circle', 36),
        h('div', null, pickup, rich(round.feedback || (build ? 'You approved this design and its build.' : state.fields.pitch)))),
      pending,
      h('div', { class: 'gb-steps' }, ['Game brief', 'Design review', 'Agent follow-up'].map((name, i) =>
        h('span', { class: i === (pressed || round.decision === 'accept' ? 2 : 1) ? 'gb-next' : '' }, icon(['check-circle','pen','agent'][i]), name))),
      progress);
    actions();
    fill(footer, note, btn('Back to Studio', () => dialog.close(), 'home'));
    follow((latest) => {
      actions();
      if (!latest.editable) return;
      // Editing the reviewed design invalidates its fingerprint before the next round is ready.
      if (!latest.interview) note.textContent = 'Waiting for the next round…';
      else {
        round.collected = latest.interview.collected;
        status();
      }
    }, () => status(true));
  }
  async function send(decision = '') {
    if (saving || sent || !state?.editable) return;
    if (chat.busy()) { note.textContent = 'Finishing your chat message. Try again in a moment.'; return; }
    if (round?.chatPending && !chat.picksPending()) {
      chat.showPending();
      note.textContent = 'Wait for the reply or cancel the request in Agent Chat before sending.';
      return;
    }
    if (decision) {
      feedback.setCustomValidity(decision === 'build' || feedback.value.trim() ? '' : 'Say what to change.');
      if (!feedback.reportValidity()) return;
    } else if (!valid()) return;
    if (!decision && artBusy) { note.textContent = 'Wait for the image to finish before sending your brief.'; return; }
    if (!decision && !mainTarget()) { needTarget(); return; }
    const fields = decision ? state.fields : getFields(true);
    const data = { digest: state.digest, ...(decision ? { decision, feedback: feedback.value } : { fields: JSON.stringify(fields) }),
      ...(round ? { round: round.round, answers: JSON.stringify(originalAnswers()) } : {}) };
    saving = true;
    form.inert = true;
    note.textContent = 'Saving…';
    try {
      const result = await post('game-brief', data);
      if (!result.ok) {
        note.textContent = result.error || 'Could not save your reply. Try again.';
        return;
      }
      clearDraft();
      state.digest = result.digest;
      state.fields = fields;
      if (!round) { note.textContent = 'Saved. Your agent can now read the brief.'; return; }
      round.decision = decision;
      round.feedback = decision ? feedback.value : '';
      round.state = 'sent';
      note.textContent = '';
      receipt();
      if (chat.compose()) queueMicrotask(saveDraft);
    } catch {
      note.textContent = 'Could not confirm delivery. Reopen the interview to check.';
    } finally {
      saving = false;
      form.inert = false;
    }
  }
  function mount(current) {
    chat.reset();
    state = current;
    dialog.classList.toggle('gb-export', !state.editable);
    round = state.interview || null;
    answers.length = 0;
    sent = round?.state === 'sent';
    step = 0;
    note.textContent = '';
    fill(bar, h('div', { class: 'gb-brand' }, icon('sparkle'), label, !sent && !round?.plan.review && modes),
      !sent && !round?.plan.review && transferButton,
      state.editable && !round?.lapsed && chat.toggle, state.editable && !sent && !round?.plan.review && setupButton, close);
    if (sent) {
      const followup = draft?.receipt && matches(draft) ? draft.message : '';
      draft = beforeImport = null;
      resetArt(state.fields);
      if (round.lapsed) { lapsed(); return; }
      receipt();
      if (followup) chat.resume(followup);
      return;
    }
    if (state.editable && round?.plan.review) chat.start();
    const local = matches(draft) && !draft.receipt ? draft : null;
    if (!matches(beforeImport)) beforeImport = null;
    if (local?.message) chat.resume(local.message);
    draft = null;
    portableData = (local?.fields || state.fields)?.portable || '';
    // Gameplay is written in Full only; a brief may hold no answers, when no agent was there to ask.
    quick = local?.quick ?? (!state.fields || !!portableData || !state.fields.loop && JSON.parse(state.fields.clarifications || '[]').filter((q) => q.answer && q.answer !== deferred).length < 3);
    editing = local?.editing ?? false;
    agentFrame = local?.agentFrame ?? false;
    playStarted = local?.playStarted ?? false;
    manualPlay = false;
    questionSeed = local?.questionSeed || '';
    found = local?.found || 0;
    written = local?.written || { seed: '', text: '' };
    named = local?.named || { seed: '', items: [] };
    declined = local?.declined || {};
    styleSeed = local?.styleSeed || '';
    suggestedLooks = local?.suggestedLooks || [];
    fill(styleStatus);
    fill(questionStatus);
    fill(playStatus);
    fill(nameStatus);
    playField.classList.remove('gb-being-written');
    gallery.hidden = questionTitle.hidden = false;
    chat.restorePicks(local?.picks);
    resetArt(local?.fields || state.fields, local?.artRequest);
    if (round?.plan.review) { designReview(); feedback.value = local?.feedback || ''; return; }
    nav.hidden = false;
    refreshTarget();
    scroll.classList.remove('gb-single');
    fill(main, order.map((i) => pages[i]));
    form.reset();
    customStyle.reset(local?.style);
    imagesMode.value = 'Make target frames';
    imageryField.hidden = state.editable;
    expanded = false;
    query = search.value = '';
    searchBox.hidden = true;
    for (const el of form.elements) discardUndo.get(el)?.();
    showMore.textContent = 'All styles';
    showQuestions((local?.fields || state.fields)?.clarifications, local?.question);
    apply(local?.fields || state.fields || { ...round?.plan.defaults, pitch: round?.plan.pitch || '' });
    // Saved briefs predate the draft flag. Respect an Open choice that disagrees
    // with a clear pitch. A still-unspecified idea can gain a dimension later.
    manualWorld = local?.manualWorld ?? (world.value !== 'Open' || !!state.fields && !local && pitchWorld() !== 'Open');
    if (local) manualPlay = local.manualPlay ?? manualPlay;
    for (const [k, v] of local?.directions || []) directions.set(k, v);
    for (const [k, v] of local?.marks || []) marks.set(k, v);
    subject = local?.subject || '';
    viewed = local?.viewed || '';
    kind = local?.kind || 'gameplay';
    using = local?.using || '';
    imagePrompt.value = local?.imagePrompt || '';
    targetTools.hidden = connectionTools.hidden = briefTools.hidden = !state.editable;
    targetAvailability.hidden = state.editable;
    serviceNote.textContent = '';
    if (state.editable) services(true);
    const fromStyles = state.editable && location.hash === '#/new-game/style';
    if (fromStyles) { customStyle.panel.open = true; quick = false; }
    // A plan that only asks more about a brief they sent opens on its first open question, and leads back to Review.
    const asks = round?.plan.questions?.length || 0;
    followUp = !local && !!state.fields && !fromStyles && answers.slice(0, asks).some((a) => !a.value.trim());
    if (followUp) editing = true;
    go(fromStyles ? 2 : followUp ? 6 : local?.step || 0, fromStyles || followUp || !!local?.step);
    if (!fromStyles && !followUp && !local?.step) pitch.focus({ preventScroll: true });
  }
  form.addEventListener('input', () => { if (!sent && !round?.plan.review && state) update(); });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (sent || !state || round?.plan.review || setup.open) return;
    if (step === 5) { if (state.editable) send(); else copy(); }
    else forward();
  });
  dialog.addEventListener('cancel', (e) => {
    if (e.target !== dialog) return;
    if (saving) e.preventDefault();
    else if (dialog.classList.contains('gb-chatting')) { e.preventDefault(); chat.hide(); }
    else { e.preventDefault(); exit(); }
  });
  dialog.addEventListener('close', () => {
    window.clearInterval(clock);
    clock = 0;
    voice?.abort();
    sounds.stop();
    transfer.close();
    setup.close();
    marking?.close(true, true);
    if (state) draft = sent ? receiptDraft() : snapshotDraft();
    chat.reset();
    window.removeEventListener('focus', refresh);
    window.clearTimeout(listening);
    load++;
    artVersion++;
    onClose();
  });
  let settingsPage = null;
  function hideSettings() {
    if (!settingsPage) return;
    settingsPage.remove();
    settingsPage = null;
    pages[4].append(connectionTools, serviceNote);
    window.removeEventListener('focus', refresh);
    serviceLoad++;
  }
  async function settings(container) {
    hideSettings();
    const info = h('div', { role: 'status', class: 'gb-note' }, 'Reading preferences…');
    const choices = h('fieldset', { disabled: true }, h('legend', null, 'Interview mode'));
    const modes = [
      ['studio', 'PixelRiver', 'Guided choices, visual styles and plan review in Studio.', 'sparkle'],
      ['agent', 'In agent', 'Answer questions in your coding agent’s conversation.', 'chat'],
    ];
    const modeButtons = modes.map(([value, title, description, glyph]) => {
      const radio = h('input', { type: 'radio', name: 'mode', value });
      const card = h('label', null, radio, h('span', null, icon(glyph), title, icon('check-circle')), small(description));
      radio.addEventListener('change', async () => {
        if (!radio.checked) return;
        choices.disabled = true;
        info.textContent = 'Saving…';
        try {
          const reply = await post('interview-settings', { mode: value });
          if (!reply.ok || reply.mode !== value) throw new Error('Not saved');
          info.textContent = 'Saved. New interviews will open ' + (value === 'studio' ? 'in Studio.' : 'in your agent.');
          choices.disabled = false;
          radio.focus({ preventScroll: true });
        } catch {
          info.textContent = 'Could not confirm the change. Reload Settings to check.';
          choices.querySelectorAll('input').forEach((r) => { r.checked = false; });
        }
      });
      return card;
    });
    choices.append(h('div', { class: 'gb-cards' }, modeButtons));
    // whether a person's agent session that starts in a game opens this page (home-open.mts); on by default
    const openBox = h('input', { type: 'checkbox', name: 'open-home' });
    const openInfo = h('div', { role: 'status', class: 'gb-note' });
    const openChoice = h('fieldset', { disabled: true }, h('legend', null, 'Home'),
      h('label', null, openBox, ' Open Home when a session starts'),
      small('When your agent’s session starts, this page opens in your browser, unless a tab is already open.'));
    openBox.addEventListener('change', async () => {
      const want = openBox.checked;
      openChoice.disabled = true;
      openInfo.textContent = 'Saving…';
      try {
        const reply = await post('home-open-setting', { open: want ? 'on' : 'off' });
        if (!reply.ok || reply.openHome !== want) throw new Error('Not saved');
        openInfo.textContent = want ? 'Saved. Home opens when a session starts.' : 'Saved. Home opens only when you or your agent ask.';
        openChoice.disabled = false;
        openBox.focus({ preventScroll: true });
      } catch {
        // the box goes back to what was saved before the press, and can be pressed again
        openInfo.textContent = 'Could not save the change. Try again, or reload Settings to check.';
        openBox.checked = !want;
        openChoice.disabled = false;
      }
    });
    const title = h('h2', { tabindex: -1 }, 'Settings');
    const box = h('div', { class: 'gb gb-settings' },
      h('a', { href: '#/' }, icon('left'), 'Studio'), title,
      small('Applies to your user account on this computer.'),
      h('section', null, choices, info),
      h('section', null, openChoice, openInfo),
      h('section', null, connectionTools, serviceNote));
    settingsPage = box;
    container.append(box);
    title.focus({ preventScroll: true });
    connectionTools.hidden = false;
    serviceNote.textContent = '';
    window.addEventListener('focus', refresh);
    services();
    readPlan();
    try {
      const result = await get('interview-settings');
      const radio = [...choices.querySelectorAll('input')].find((r) => r.value === result.mode);
      if (!radio) throw new Error('Mode unavailable');
      radio.checked = true;
      choices.disabled = false;
      info.textContent = 'Use Agent Chat to switch for one game.';
      openBox.checked = result.openHome !== false;
      openChoice.disabled = false;
    } catch { info.textContent = 'Could not load preferences. Reopen Settings to try again.'; }
  }
  async function open() {
    if (dialog.open) return;
    const id = ++load;
    window.addEventListener('focus', refresh);
    state = null;
    dialog.showModal();
    fill(bar, label, close);
    single('Opening your brief…');
    fill(footer, note);
    try {
      const latest = await get('game-brief');
      const recovered = draft || await recoverDraft();
      if (dialog.open && id === load) {
        draft = recovered;
        looks = latest.looks || [];
        mount(latest);
      }
    } catch {
      if (dialog.open && id === load) mount({ editable: false, error: 'Project unavailable. You can export a brief.' });
    }
  }
  return { open, settings, hideSettings, refreshTarget, close: () => { if (dialog.open) dialog.close(); } };
};
