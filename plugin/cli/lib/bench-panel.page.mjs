// The bench's right panel (benchPanel): the shared notes panel (./notes-panel.page.mjs, the Play window's too) with its
// tabs Review, Details and Runs, one pane, and Note at its foot; the notes as the shared panel's cards; and the note
// composer, Home's note kit opened on the picture the stage shows. It ships into the Home page as source text beside
// ./bench.page.mjs, which makes it, Home's script giving it the notes panel; bench-panel.page.d.mts declares its types.
// Every text goes in with textContent.

/** The panel, for the bench's context `C` (see bench-panel.page.d.mts), drawn with the notes panel's parts. */
export const benchPanel = function benchPanel(C, notesPanel, stepTools) {
  'use strict';
  const { X, B } = C;
  const { K, L } = X;
  const { h, fill, ic } = K;
  const P = notesPanel(K);
  /** What a point of a note is about: its tag and its word. */
  const TAGS = [['shape', 'Shape'], ['colour', 'Colour'], ['size', 'Size'], ['style', 'Style'], ['read', 'Read'], ['idea', 'Idea']];
  const TABS = [['notes', 'Review'], ['details', 'Details'], ['runs', 'Runs']];
  const tagWord = (t) => (TAGS.find((x) => x[0] === t) || [t, t])[1];
  const MOD = /Mac|iPhone|iPad/.test(navigator.platform || '') ? '⌘' : 'Ctrl';
  const shell = P.shell({ name: 'bn', label: 'Review, details and runs', tabsLabel: 'Panel', onTab: (id) => C.setTab(id) });
  const pane = shell.pane(TABS.map((t) => t[0]), 'bn-pane');
  const noteBtn = P.noteButton({ key: 'F2', title: 'Mark what to keep or change on this stage (F2)', fk: 'bench-note', onClick: () => openNote() });
  shell.foot.append(noteBtn);
  const el = shell.el;
  el.classList.add('bn-panel');
  // the ask before a note is taken back: the notes panel's, the Play window's too
  const del = P.deleteAsk();
  el.append(del.sheet);
  K.modals([del.sheet]);
  /** What the panel drew last, by tab. */
  let drawn = '';
  /** The data it draws from, as the bench gave it last. */
  let V = null;
  let current = false;
  function viewingCurrent(on) {
    current = on;
    noteBtn.disabled = on || X.off() || !C.note;
  }

  // -------------------------------------------------------------------------------------------- the tabs
  function drawTabs() {
    const runs = V && V.T ? V.T.lanes.length : 0;
    shell.drawTabs(TABS.map(([id, label]) => ({ id, label, n: id === 'runs' ? runs : 0, title: id === 'notes' ? 'Review and notes' : null })), C.tab());
  }
  const focusTab = () => shell.focusTab();

  // -------------------------------------------------------------------------------------------- review
  /** Take the reviewer to the measurements, even when a long brief would push them below the fold. */
  function inspectChecks() {
    C.setTab('details');
    shell.focusTab();
    const section = pane.querySelector('[data-check="fail"]') || pane.querySelector('[data-check="skipped"]') || pane.querySelector('[data-fk="bench-checks-sec"]');
    if (section) section.scrollIntoView({ block: 'nearest' });
  }
  /** The same groups as Details. A missing measurement never earns a tick, and a skip names who asked. */
  function inspectButton(lane, result) {
    const groups = checkGroups(lane);
    // the check of another result of the run is not a failure of the one asked about
    const fail = V.asks && !V.dec.failed ? null : groups.find((g) => g.outcome === 'fail');
    const skip = groups.find((g) => g.outcome === 'skipped');
    const nc = V.dec && V.dec.wait && V.dec.wait.notChecked;
    const failed = fail || (V.dec && V.dec.failed);
    const skipped = nc || skip || (result && result.notChecked);
    if (!failed && !skipped && !groups.length) return null;
    const passed = groups.length && groups.every((g) => g.outcome === 'pass');
    const tone = failed ? 'fail' : skipped ? 'skip' : passed ? 'pass' : 'neutral';
    const why = (result && result.failed && result.failed.say) || (fail && fail.reason);
    const by = nc ? (nc.by === 'agent' ? 'by the agent' : 'by you') : skip && skip.rows[0].who;
    const words = failed ? 'Check failed' + (why && why !== 'failed' ? ' · ' + why : '')
      : skipped ? 'Check skipped' + (by ? ' ' + by : '')
      : passed ? (groups.length === 1 ? 'Check passed' : groups.length + ' checks passed') : 'View checks';
    const help = (result && result.failed && result.failed.long) || (nc && nc.say) || (result && result.notChecked) || 'See measurements in Details';
    const limits = tone === 'pass' && V.on.take?.measured?.faces
      ? [...new Set(groups.flatMap((g) => g.rows.filter((r) => r.state === 'ok').map((r) => r.label)))] : [];
    return h('button', { class: 'bn-inspect is-' + tone, type: 'button', title: help, 'data-fk': 'bench-inspect', on: { click: inspectChecks } },
      ic(tone === 'pass' ? 'check-circle' : tone === 'neutral' ? 'info' : 'alert', 15), h('span', { text: [words, ...limits].join(' · ') }), ic('right', 13));
  }
  /** A step's inputs come from its own bindings. A check, for example, need not read the preceding stage. */
  function inputsOf(step, d, lane, cell) {
    const f = d.facts;
    const rail = d.rails.find((r) => r.step === step.id);
    const parts = [];
    const source = lane.entry && lane.entry.step === step.id && lane.entry.brought;
    const fileName = (path, label) => h('span', { tabindex: '0', title: path }, label, K.vis(path.split('/').at(-1)));
    for (const x of source || []) parts.push(x.path ? fileName(x.path, '') : (x.n ? L.runTag(x.n) + (x.take ? ' · Take ' + x.take : '') : x.port));
    for (const id of step.reads || []) {
      const prev = d.steps.find((p) => p.id === id);
      if (!prev) continue;
      const title = prev.stage === step.stage ? L.titleHead(prev.title, prev.id) : L.stageName(prev.stage, d.stageTitles);
      const col = V.T.stages.findIndex((g) => g.word === prev.stage);
      const made = col >= 0 ? B.madeCell(V.T, lane, col).cell : null;
      const files = made && prev.kind !== 'choose' ? B.shownTakes(made.takes.filter((t) => t.step === prev.id)) : [];
      const views = B.viewsOf(files);
      const picked = made && made.pick && B.readTake(V.T, lane, col + 1);
      const size = L.measuredWords(picked ? picked.measured : made && made.measured);
      const words = title + (views ? ' · ' + views.length + ' views' : files.length > 1 ? ' · ' + files.length + ' takes' : size ? ' · ' + size : '');
      parts.push(prev.stage === step.stage ? words : h('button', { type: 'button', class: 'bn-source-link', on: { click: () => C.stage(prev.stage) } }, ic('left', 11), words));
    }
    for (const name of step.inputs || []) {
      if (d.inputFiles && Object.hasOwn(d.inputFiles, name)) {
        parts.push(fileName(d.inputFiles[name], L.cap(name) + ' · '));
        continue;
      }
      const input = rail && rail.inputs && rail.inputs.find((i) => i.name === name);
      const value = input && input.value || (f && (name === d.briefInput || name === 'brief' ? f.brief : name === 'size' ? f.size : name === 'look' ? f.look : name === 'action' ? f.action : null));
      if (value) parts.push((input ? input.label : L.cap(name)) + ' · ' + L.valueWords(value) + (name === 'height' && step.stepType?.startsWith('model.') ? ' m' : ''));
    }
    if (!parts.length && cell && cell.madeIn) parts.push('Kept from an earlier run');
    if (f && ((step === d.steps[0] && !parts.length) || step.variant === 'drawn' || step.stepType === 'image' || step.variant?.endsWith('-text'))) {
      if (f.brief && !step.inputs.includes(d.briefInput)) parts.unshift('Brief · ' + f.brief);
      if (f.action && step.id === 'draw' && !step.inputs.includes('action')) parts.push('Action · ' + f.action);
      if (f.look && !step.inputs.includes('look')) parts.push(f.labels.look + ' · ' + f.look);
    }
    return parts;
  }
  /** Only recorded operations belong in this list. An older run can lack a clean report. */
  function cleanReport(t) {
    const a = t.clean;
    if (!a) return [];
    const dims = (pair) => pair.map((n) => Math.round(n * 100) / 100).join('×');
    return [
      a.cleared ? 'Removed the background' : null,
      a.trimmed ? 'Trimmed empty edges' : null,
      (a.forcedCell ? 'Set' : a.method === 'approximate' ? 'Estimated' : 'Detected') + ' ' + dims(a.cell) + ' px cells → ' + dims(a.native) + ' pixels',
      a.sample === 'mode' ? 'Most common colour per cell' : a.sample === 'centre' ? 'Centre colour per cell' : null,
      a.paletteColours ? 'Matched a ' + a.paletteColours + '-colour palette' : null,
      a.alphaThreshold != null ? '1-bit alpha · threshold ' + a.alphaThreshold : null,
      t.resampled ? t.resampled.words : a.fitted ? 'Fitted to the target size' : a.placed ? 'Placed on the target canvas' : null,
    ].filter(Boolean);
  }
  /** Keep the step record read-only. Editing options below it stages a separate request. */
  function stepRecord(step, cell, lane, d, count) {
    const title = count > 1 ? L.titleHead(step.title, step.id) : V.chip.title;
    if (step.state === 'skipped') {
      const file = V.chip.brought;
      const reason = step.skipped === 'owner' ? 'Skipped by you' : step.skipped === 'agent' ? 'Skipped by agent' : V.chip.state === 'out' ? 'Outside this run' : 'Skipped';
      return h('section', { class: 'bn-record', 'data-step': step.id },
        h('div', { class: 'bn-rec-title' }, h('b', { text: title }), h('span', { text: file ? 'Supplied file' : reason })),
        file ? h('span', { title: file.path || null }, K.vis(file.path ? file.path.split('/').at(-1) : file.n ? L.runTag(file.n) : file.port)) : null);
    }
    const takes = cell ? B.shownTakes(cell.takes.filter((t) => t.step === step.id)) : [];
    const views = B.viewsOf(takes);
    const t = V.take && V.take.step === step.id ? V.take : takes.find((x) => x.current) || takes[0];
    const checked = cell && cell.check && step.kind === 'check';
    const original = step.madeIn && B.laneOf(V.T, step.madeIn);
    const op = step.stepType === 'sprite.clean' ? 'Convert the picture to native pixel art'
      : step.kind === 'choose' ? (step.alone ? 'Select the only take automatically' : 'Choose a take to finish')
      : step.stepType === 'sprite.check' && cell?.check?.measured?.frames ? 'Check frame size, edges, palette and motion'
      : step.stepType === 'sprite.check' ? 'Check size, transparency and colours'
      : step.stepType === 'sprite.place' ? 'Preview placement at the selected scale'
      : step.stepType === 'sprite.frames' ? 'Cut the poses, align them, then pack the sheet and save its timing'
      : step.stepType === 'sprite.scale' ? 'Enlarge by a whole number of pixels'
      : step.stepType === 'image' ? 'Generate an image from the brief'
      : step.stepType === 'model.shot' ? 'Render the model from several angles'
      : step.stepType === 'model.optimize' ? 'Optimize the GLB and limit texture size'
      : step.stepType === 'model.mark' && step.id === 'fit' ? 'Scale to height and place on the ground'
      : step.stepType === 'model.mark' && step.id === 'turn' ? 'Orient the chosen side toward the camera'
      : step.stepType === 'model.check' ? 'Check the model against its limits'
      : step.variant === 'drawn' && step.id === 'draw' ? 'Draw the poses as a strip in code'
      : step.variant === 'drawn' ? 'Draw the sprite in code'
      : step.kind === 'service' && step.variant ? L.cap(step.variant.replaceAll('-', ' ')) + ' · ' + step.title
      : step.title || L.cap(step.id);
    const picking = step.state === 'pick' && B.waiting(V.dec) === 'pick';
    const status = original ? 'Reused from ' + L.runTag(original.n) : step.state === 'done' ? 'Completed' : picking ? 'Your turn' : V.chip.stop ? 'Stopped here' : step.state === 'skip' ? 'Skipped' : L.cap(step.state);
    const inputs = inputsOf(step, d, lane, cell);
    const options = d.rails.find((r) => r.step === step.id);
    const settings = options ? [...options.basic, ...options.advanced].flatMap((o) => {
      const v = o.value?.startsWith('$input.') || step.stepType === 'sprite.frames' ? o.used ?? o.value : o.value;
      return v == null || v === '' || v.startsWith('$input.') ? [] : [L.railLabel(o.label, step.stepType, o.option) + ' ' + L.withUnit(L.valueWords(v), o.unit)];
    }) : [];
    const detail = t && t.clean ? cleanReport(t) : [];
    const output = [];
    if (step.kind === 'choose') {
      const p = B.pickedFrom(V.T, lane, V.chip.col);
      const index = p ? B.shownTakes(p.cell.takes).findIndex((x) => B.isPicked(B.pickOf(lane), x)) : -1;
      if (picking) output.push(V.selection ? 'Take ' + V.selection + ' · Awaiting confirmation' : 'Select a take to continue');
      else if (index >= 0) output.push('Take ' + (index + 1) + (step.alone ? ' · Automatic' : ''));
    } else if (checked) {
      const measurements = L.checkRows(cell.check, cell.failed).filter((r) => r.state !== 'info');
      output.push(L.cap(L.checkWords(cell.check, cell.failed).words));
      const failedFrames = [...new Set(Object.values(cell.failed?.frames || {}).flat())];
      if (failedFrames.length) output.push(h('div', { class: 'bn-fail-frames' }, failedFrames.map((n) =>
        h('button', { class: 'btn btn-sm', type: 'button', on: { click: () => C.seek(n) } }, 'Frame ' + n))));
      for (const r of measurements) output.push(h('div', { class: 'bn-check-value is-' + r.state, title: r.limit || null },
        ic(r.state === 'ok' ? 'check' : 'x', 13), r.label, h('b', { text: [r.value, r.where, r.state === 'no' && r.limit].filter(Boolean).join(' · ') })));
    } else if (t) {
      const m = t.measured;
      const kind = views ? views.length + ' views' : takes.length > 1 ? takes.length + ' takes' : t.mesh ? 'GLB' : L.cap(t.output || '');
      output.push([kind, L.measuredWords(m), m && m.faces ? m.faces.toLocaleString() + ' faces' : null, m && m.alpha === 'binary' ? '1-bit alpha' : null, t.scale ? '×' + t.scale + ' preview' : null].filter(Boolean).join(' · '));
      if (t.clip) output.push(t.clip.caption + ' · ' + t.clip.frameWidth + '×' + t.clip.frameHeight + ' px each');
      if (cell) for (const file of B.besideFiles(t, cell.takes)) {
        const label = L.cap(file.output || 'file');
        const text = file.text;
        if (text == null) { output.push(label); continue; }
        output.push(h('button', { type: 'button', class: 'btn btn-sm', 'data-fk': 'inspect-' + (file.output || 'file'),
          on: { click: () => X.look([{ id: 'text', kind: 'text', text, label, output: file.output || null }], 'text') } },
        ic('file', 14), 'Inspect ' + label.toLowerCase()));
      }
      if (t.label) output.push(t.label);
    }
    if (!output.length) output.push(step.state === 'failed' ? 'Failed' : step.state === 'done' ? 'No file recorded' : step.state === 'skip' || step.state === 'skipped' ? 'Skipped' : V.chip.stop ? 'Stopped by request' : 'Waiting for output');
    const item = (label, rows) => h('div', { class: 'bn-record-row' }, h('h4', { text: label }), rows.map((v) => h('div', null, v)));
    const tools = editStep(step);
    return h('section', { class: 'bn-record', 'data-step': step.id },
      h('div', { class: 'bn-rec-title' }, h('b', { text: title }), h('span', { text: status })),
      item('Input', inputs.length ? inputs : ['No input recorded']),
      item(step.state === 'done' || original || picking ? 'Operation' : 'Planned operation', [op, ...detail, settings.length ? h('small', { text: settings.join(' · ') }) : null].filter(Boolean)),
      item('Output', output),
      tools);
  }
  /** The result and Frames share the same pending changes, request and cost preview. */
  function editStep(step) {
    if (!step?.can || !(step.can.fork || step.can.reroll) || (step.kind === 'choose' && step.alone) || X.off()) return null;
    const frames = step.stepType === 'sprite.frames';
    const tools = stepTools(V.T, V.D, step, frames ? C.timing : null);
    if (!tools.querySelector('button')) return null;
    const label = frames ? 'Animation settings' : step.kind === 'choose' ? 'Pick another take' : 'Adjust & repeat';
    const how = frames ? 'Changing these settings requests a new run. The original stays available.' : null;
    return h('details', { class: 'bn-repeat', 'data-fk': 'bench-redo-' + step.id, on: { toggle: () => { if (frames) C.timing(); } } },
      h('summary', { title: how }, ic(frames ? 'frames' : 'fork', 14), label, ic('down', 12)), tools);
  }
  function motion(clip, face) {
    const ms = clip.durationsMs.reduce((a, d) => a + d, 0);
    const same = clip.durationsMs.every((d) => d === clip.durationsMs[0]);
    const loop = clip.loop === 'forever' ? 'Loop' : clip.loop === 'once' || clip.loop === 1 ? 'Once' : '×' + clip.loop;
    const metric = (label, value) => h('div', null, h('dt', { text: label }), h('dd', { text: value }));
    const step = face && V.D?.dock.steps.find((x) => x.id === face.step && x.stepType === 'sprite.frames');
    return h('section', { class: 'bn-motion', 'aria-label': 'Animation' },
      h('dl', null, metric('Frames', String(clip.frames)), metric(loop, ms + ' ms'), metric(same ? 'Rate' : 'Avg. rate', +(1000 * clip.frames / ms).toFixed(1) + ' fps')),
      h('div', { class: 'bn-layout' }, clip.frameWidth + '×' + clip.frameHeight + ' px each',
        clip.anchor ? h('span', { title: 'Pivot in pixels from the top left of each frame' }, ic('target', 13), 'Anchor ' + clip.anchor.x + ', ' + clip.anchor.y) : null),
      editStep(step));
  }
  function history(lane) {
    if (!V.D || !V.chip) return null;
    const d = V.D.dock;
    if (V.chip.id === 'result') {
      const rows = V.T.stages.filter((s) => d.steps.some((x) => x.stage === s.word));
      if (!rows.length) return null;
      return h('details', { class: 'bn-history' }, h('summary', null, ic('clock', 13), 'How it was made', h('span', { text: String(rows.length) }), ic('down', 12)),
        rows.map((s) => {
          const steps = d.steps.filter((x) => x.stage === s.word);
          const status = steps.some((x) => x.state === 'failed') ? 'Failed' : steps.every((x) => x.madeIn) ? 'Reused' : steps.every((x) => x.state === 'skipped') ? 'Skipped' : steps.every((x) => x.state === 'done') ? 'Done' : L.cap(steps[0].state);
          return h('button', { type: 'button', on: { click: () => C.stage(s.word) } }, L.stageName(s.word, d.stageTitles), h('span', { text: status }), ic('right', 11));
        }));
    }
    const steps = d.steps.filter((x) => x.stage === V.chip.id);
    const cell = B.madeCell(V.T, lane, V.chip.col).cell;
    return steps.map((s) => stepRecord(s, cell, lane, d, steps.length));
  }
  function review() {
    const { T, lane, dec } = V;
    if (!lane) return null;
    const f = V.D && V.D.dock.facts;
    const brief = (f && f.brief) || lane.brief;
    // the review's own pictures and clip, while the result it is of is the one on show
    const result = V.asks && V.asks.review === dec.id ? dec.data : null;
    const pick = B.waiting(dec) === 'pick' ? dec.data : null;
    const face = V.on.take;
    const clip = result?.clip || face?.clip;
    const title = T.recipe ? T.recipe.title : T.kindWord || T.name;
    // on another stage one of several results is not what shows: its line stays off
    const final = V.chip && V.chip.id === 'result';
    // one of several results is said by its own measure: the run's size is not every result's
    const measured = f && f.size && !V.on.title ? (f.labels.size || 'Size') + ' · ' + sizeWords(f) : face?.measured?.faces ? 'GLB · ' + face.measured.faces.toLocaleString() + ' faces' : face && L.measuredWords(face.measured);
    const output = !final && V.on.title ? '' : [
      ...B.titled(V.on.title, measured),
      face && face.resampled ? face.resampled.words : lane.entry?.brought?.length ? 'From file' : f && f.way,
    ].filter(Boolean).join(' · ');
    const p = result && result.sprite && result.sprite.src && result.placed;
    const preview = p && p.src ? h('button', { class: 'bn-preview', type: 'button', title: p.long, 'data-fk': 'bench-preview', on: { click: () => C.preview() } },
      clip ? ic('gamepad', 16) : h('img', { src: p.src, alt: '', decoding: 'async', on: { error: () => preview.remove() } }),
      h('span', { text: p.plain ? 'View placement' : 'Preview in game' }), ic('right', 13)) : null;
    const compare = compareButton(true);
    const again = final ? newRunButton() : null;
    const vary = final && !pick && lane.result && face && B.takeWord(face) && !X.off() ? h('button', { type: 'button', class: 'btn btn-sm bn-vary', 'data-fk': 'bench-vary', title: 'Link this result and its receipt in a new request', on: { click: () => C.vary(face) } }, ic('sparkle', 14), 'Request a variation') : null;
    return h('section', { class: 'bn-review' + (final ? '' : ' is-stage'), 'aria-label': 'Review ' + L.runTag(lane.n) },
      h('h2', { class: 'bn-review-head', text: title }),
      final && clip && f?.action ? h('p', { class: 'bn-brief', title: f.action }, K.vis(f.action, true)) : null,
      final && brief ? h('p', { class: clip && f?.action ? 'bn-subject' : 'bn-brief', title: brief }, K.vis(brief, true)) : null,
      final && clip ? motion(clip, face) : output ? h('p', { class: 'bn-output', text: output }) : null,
      h('details', { class: 'bn-action-slot', 'data-fk': 'bench-clip-details' }, h('summary', null, 'Clip lengths and joints')),
      history(lane), preview, inspectButton(lane, result),
      V.dec?.kind === 'approval' && V.dec.data?.ignored ? h('p', { class: 'bn-destination', role: 'status', text: V.dec.data.ignored }) : null,
      V.asks ? h('p', { class: 'bn-destination', title: dec.data.saysLong }, K.vis('Approval · ' + dec.data.says)) : null,
      compare || again || vary ? h('div', { class: 'bn-review-actions' }, compare, again, vary) : null);
  }

  // -------------------------------------------------------------------------------------------- notes
  /** The thing's notes and requests, the one that moved last on top (not one taken back, nor a rule request). */
  function shownRequests() {
    const seen = {};
    return P.order(V.asked.filter((q) => {
      if (seen[q.n] || q.state === 'withdrawn' || q.kind === 'approval') return false;
      seen[q.n] = true;
      return true;
    }));
  }
  /** The run a request names, as the bench's link to it ("Run 3"), or none where the thing has no such run. */
  function runLink(run) {
    const lane = B.laneOf(V.T, run);
    if (!lane) return null;
    return h('a', { href: '#/workshop/bench/' + encodeURIComponent(V.T.id) + '/run/' + encodeURIComponent(run), 'data-ref-run': run }, L.runTag(lane.n));
  }
  const poseName = (q) => q.spriteFrame ? 'Frame ' + q.spriteFrame : q.modelClip ? q.modelClip + ' · ' + (q.modelTimeMs / 1000).toFixed(3) + ' s' : null;
  /** The part a request is on, by its name, where its step makes one of several parts of one piece of work; else null. */
  function partOfRequest(q) {
    const at = V.T.lanes.flatMap((l) => l.cells).flatMap((c) => (c && c.parts) || []).find((p) => p.step === q.step && p.item);
    return at ? L.sizeFull(at.item) : null;
  }
  /**
   * A request as the shared panel's card: its title (a note's name, a new run's brief, else the person's words), its
   * state, a quiet line (its kind where the title is the person's words, a new run's recipe, the stage and run it is on,
   * when), the marked picture, the points, the replies, and Take back while it may be.
   */
  function card(q) {
    const pill = L.requestPill(q.state, V.listening);
    const stage = B.stageOfRequest(V.T, q);
    const parent = q.parentRun ? B.laneOf(V.T, q.parentRun) : null;
    const { title, chip } = B.cardTitle(q, L.KIND_WORDS[q.kind] || 'Request');
    const said = q.kind === 'run' || q.kind === 'brief' ? B.runBrief(q) : q.kind !== 'note' && q.note ? String(q.note).trim() : '';
    const ink = C.note && C.note.shell ? C.note.shell.ink : null;
    const recipe = q.kind === 'run' ? q.recipeTitle || X.recipeTitle(q.recipe) : null;
    const pose = poseName(q);
    const jump = pose && stage && q.take && q.parentRun === V.lane?.run
      ? h('button', { type: 'button', class: 'bn-pose-link', title: 'Return to this pose', on: { click: () => C.revisit(q, stage) } }, pose) : pose;
    return P.card({
      n: q.n, name: title, label: 'Note ' + q.n + ': ' + title + ', ' + pill.words,
      state: pill,
      meta: [chip, recipe, stage ? L.stageName(stage, V.T.stageTitles) : null, partOfRequest(q), jump, parent ? L.runTag(parent.n) : null, P.stamp(q.sentAt, q.kind === 'brief' ? 1 : q.rev || 1, q.editedAt, X.now())],
      // Edit (a note, as the Play window's: any not deleted, unless sent before its marks were kept) and Delete, worded and
      // asked as the Play window's (the notes panel's): unread while no hand-over gave the agent any version of it
      actions: X.off() ? [] : [
        q.kind === 'note' && q.editable && C.note ? P.editAction({ n: q.n, fk: 'bench-edit-' + q.n, onClick: () => editNote(q.n) }) : null,
        q.takeBack ? P.deleteAction({ n: q.n, fk: 'bench-takeback-' + q.n, onClick: () => del.ask({ n: q.n, name: title, unread: !q.handed, onDelete: async () => {
          const route = location.hash;
          const out = await X.send({ action: 'workshop-withdraw', n: String(q.n) });
          if (route === location.hash && pane.isConnected) X.say('Request ' + q.n + ' · ' + (out.ok ? 'Taken back' : out.error), true);
        } }) }) : null,
      ].filter((a) => a !== null),
      image: q.marked ? { src: q.marked, alt: 'Note ' + q.n + ', marked' } : null,
      points: (q.points || []).map((p, i) => ({ n: p.n || i + 1, kind: p.mode === 'keep' ? 'keep' : 'change', ink: ink ? (p.mode === 'keep' ? ink.keep : ink.change) : null, tags: (p.tags || []).map(tagWord), text: p.text || '' })),
      // the person's words under the title only where they say more than it (a brief is never title and body both)
      words: said && said !== title ? (q.kind === 'run' ? said.split('\n').slice(1).join('\n').trim() || null : said) : null, wordsTitle: 'Your words',
      replies: (q.thread || []).map((m) => {
        const p = L.requestPill(m.status, true);
        return { who: 'agent', icon: p.icon, state: p, ref: q.kind === 'brief' ? null : P.replyRef(m.rev, q.rev), time: P.time(m.at, X.now()), title: m.at.slice(0, 16).replace('T', ' '), say: m.answer ? m.say + ' · You chose ' + m.answer : m.say, link: m.run ? runLink(m.run) : null };
      }),
      attrs: { 'data-request': String(q.n), 'data-state': q.state, 'data-kind': q.kind },
    });
  }
  function notesPane() {
    const list = shownRequests();
    const waiting = list.filter((q) => q.state === 'sent').length;
    const one = waiting === 1;
    const banner = !V.listening && waiting ? P.banner({ words: waiting + ' awaiting pickup', help: 'Your agent has not picked up ' + (one ? 'a request' : waiting + ' requests') + ' yet. ' + (one ? 'It is saved, and reaches' : 'They are saved, and reach') + ' your agent when it checks again.', say: 'check my Workshop requests' }) : null;
    // the run on show's notes first, then each other run's under its name; where other runs' notes follow, the run on
    // show heads its own (none: said so), so another run's head never reads as this run's
    const groups = B.notesOrder(V.T, V.lane ? V.lane.run : null, list);
    const others = groups.some((g) => g.run);
    if (others && V.lane && groups[0].run) groups.unshift({ run: null, list: [] });
    const cards = groups.flatMap((g, i) => {
      const lane = g.run ? B.laneOf(V.T, g.run) : i === 0 && others ? V.lane : null;
      const head = lane ? h('h3', { class: 'bn-eyebrow', 'data-fk': 'bench-notes-run', 'data-run': lane.run, text: L.runTag(lane.n) }) : null;
      return [head, ...(g.list.length ? g.list.map(card) : [h('p', { class: 'bn-nnone', 'data-fk': 'bench-notes-none', text: 'None' })])].filter(Boolean);
    });
    // Count this run's notes and those on no run. Other runs' notes follow under their own headings.
    const mine = groups.find((g) => !g.run);
    const count = mine && mine.list.length ? h('span', { class: 'sbadge', text: String(mine.list.length) }) : null;
    const latest = list.filter((q) => q.thread?.length).sort((a, b) => b.thread.at(-1).at.localeCompare(a.thread.at(-1).at))[0];
    const run = latest?.parentRun ? B.laneOf(V.T, latest.parentRun) : null;
    const replyName = latest ? ['Latest reply', run && L.runTag(run.n), 'Request ' + latest.n, latest.thread.at(-1).rev && 'Revision ' + latest.thread.at(-1).rev].filter(Boolean).join(' · ') : '';
    const jump = latest ? h('button', { type: 'button', class: 'btn btn-sm btn-quiet', 'data-fk': 'bench-latest-reply',
      title: replyName, 'aria-label': replyName, on: { click: () => {
        const reply = pane.querySelector('.ncard[data-request="' + latest.n + '"] .reply:last-child');
        if (!reply) return;
        reply.tabIndex = -1;
        reply.focus({ preventScroll: true });
        reply.scrollIntoView({ block: 'nearest' });
      } } }, 'Latest reply · ' + L.requestPill(latest.thread.at(-1).status, true).words, ic('down', 12)) : null;
    const intro = h('div', { class: 'bn-intro' }, review(), h('h2', { class: 'bn-eyebrow bn-note-head' }, 'Notes', count, jump), banner);
    P.draw(pane, { cards, banner: intro, empty: h('p', { class: 'bn-note-empty', text: 'No notes yet' }) });
  }

  // -------------------------------------------------------------------------------------------- details
  /** A fact: its label and value (`wrap`: words that run to more lines, as a brief), the whole of it in the tooltip. */
  const kv = (k, v, long, wrap) => (v === null || v === undefined || v === '' ? null : h('div', { class: 'bn-kv', title: long || null }, h('span', { class: 'bn-k', text: k }), h('span', { class: 'bn-v' + (wrap ? ' is-wrap' : '') }, v)));
  /**
   * A run's cost in a few words: one that is over, what it spent (the paid services it called) or Free; one still going,
   * what it can spend as the dry run's words say it (the coin only where it can spend: "own tool" has none).
   */
  function costWords(f, d) {
    if (!f) return null;
    if (f.over) return f.spent && f.spent.length ? [X.paidMark(), ' ' + f.spent.join(', ')] : 'Free';
    const c = L.wayCost(f.cost);
    if (!(c ? c.paid : f.paid)) return c ? L.cap(c.words) : 'Free';
    const tip = costLong(f, d) || 'This run may use a paid service';
    return h('span', { class: 'bc-paid', 'data-fk': 'details-cost', role: 'img', tabindex: '0', 'aria-label': tip, 'data-tip': tip }, X.paidMark());
  }
  /** Its tip: what was spent, else its sentence and the steps that can spend or use the agent's own tool. */
  function costLong(f, d) {
    if (!f) return null;
    if (f.over) return f.spent && f.spent.length ? 'Spent: called ' + f.spent.join(', ') : null;
    const c = L.wayCost(f.cost);
    if (c ? c.paid : f.paid) {
      const steps = d ? d.steps.filter((s) => s.cost === 'can-spend').map((s) => s.title) : [];
      return [c?.names.join(' and '), steps.join(', '), 'Paid steps need approval in chat'].filter(Boolean).join(' · ');
    }
    const steps = d ? d.steps.filter((s) => s.cost && s.cost !== 'free').map((s) => s.title + ': ' + L.COST_WORDS[s.cost]) : [];
    return [c ? c.long : null, ...steps].filter(Boolean).join(' · ') || null;
  }
  const sizeWords = (f) => L.sizeFull(f.size) + (f.sizeUnit && /^\d+x\d+$/.test(f.size) ? ' ' + f.sizeUnit : '') + (f.sizeWas ? ' (was ' + L.sizeFull(f.sizeWas) + ')' : '');
  function detailsPane() {
    const lane = V.lane;
    const d = V.D ? V.D.dock : null;
    const f = d && d.facts ? d.facts : null;
    if (!lane) return h('div', { class: 'bn-nempty' }, h('span', { class: 'card-ico' }, ic('clock', 18)));
    // the brief as the request had it (a run that went on from another's take: that run's), cut to a few lines on the
    // panel with the whole of it in the tooltip
    const brief = f && f.brief ? f.brief : lane.brief || null;
    const BRIEF_SHOWN = 140;
    const facts = h('section', { class: 'bn-psec' }, h('h2', { class: 'bn-eyebrow', text: L.runTag(lane.n) }),
      kv('Brief', brief ? ['“', K.vis(brief.length > BRIEF_SHOWN ? brief.slice(0, BRIEF_SHOWN - 1).trimEnd() + '…' : brief), '”'] : null, brief, true),
      kv(f ? f.labels.look : 'Look', f && f.look ? f.look : null, f && f.look ? f.look : null, true),
      kv('Way', f && f.way ? f.way : null),
      kv(f ? f.labels.size : 'Size', f && f.size ? sizeWords(f) : null),
      kv('Preset', (f && (f.presetTitle || f.preset)) || lane.presetTitle || lane.preset),
      // the stages the owner or the agent skipped in this run: never run, each with whose skip it was
      kv('Skipped', V.T.stages.map((s, i) => ({ s, by: lane.cells[i] && lane.cells[i].state === 'skipped' ? lane.cells[i].skipped : null })).filter((x) => x.by === 'owner' || x.by === 'agent').map((x) => L.stageName(x.s.word, V.T.stageTitles) + (x.by === 'agent' ? ' (by the agent)' : ' (by you)')).join(', ')),
      // a run that is over: what it spent (the paid services it called), else free; one still going: what it can spend
      kv('Cost', costWords(f, d), costLong(f, d)),
      kv('Made', lane.createdAt ? L.when(lane.createdAt, X.now()) : null, lane.createdAt ? lane.createdAt.slice(0, 16).replace('T', ' ') : null));
    const groups = checkGroups(lane);
    const checks = checkSections(groups);
    // the options in force, folded
    const opts = d ? d.rails.flatMap((r) => [...r.basic, ...r.advanced].filter((o) => o.value !== null && o.value !== '').map((o) => ({ step: r.step, o }))) : [];
    const more = opts.length ? h('details', { class: 'bn-psec bn-more-opts', 'data-fk': 'bench-options' }, h('summary', { class: 'bn-eyebrow' }, 'More · ' + opts.length, ic('down', 12)),
      opts.map(({ o }) => kv(o.label, L.withUnit(L.valueWords(o.value), o.unit || null), o.label + ': ' + o.value))) : null;
    return [facts, checks, more];
  }
  function checkGroups(lane) {
    // the checks of the run, a list for each check under its stage and size (a size set's checks each under its size),
    // each measure against what it was held to; a check skipped (by the owner or the agent): not checked, never a tick,
    // and whose skip it was
    const groups = [];
    const nc = V.dec && V.dec.wait && V.dec.wait.notChecked ? V.dec.wait.notChecked : null;
    const sizeOf = (limits) => (limits && limits.width && limits.height ? limits.width + '×' + limits.height : null);
    V.T.stages.forEach((s, i) => {
      const cell = B.madeCell(V.T, lane, i).cell;
      if (!cell) return;
      const name = L.stageName(s.word, V.T.stageTitles);
      const by = cell.skipped === 'owner' || cell.skipped === 'agent' ? cell.skipped : null;
      if (cell.check ? cell.check.outcome === 'skipped' : cell.state === 'skipped' && by && /check/i.test(s.word)) {
        const who = by || (nc ? nc.by : null);
        groups.push({ head: null, outcome: 'skipped', rows: [{ skipped: name, who: who === 'agent' ? 'by the agent' : who === 'owner' ? 'by you' : '' }] });
        return;
      }
      if (!cell.check) return;
      // a stage of several checks (a size set's): each its own list, under its size
      const parts = (cell.parts || []).filter((p) => p.check);
      const each = parts.length > 1 ? parts.map((p) => ({ check: p.check, failed: p.failed || null, item: p.item })) : [{ check: parts.length === 1 ? parts[0].check : cell.check, failed: cell.failed || null, item: parts.length === 1 ? parts[0].item : null }];
      for (const c of each) {
        const rows = [];
        if (c.check.outcome !== 'pass' && c.check.misses.length) rows.push({ miss: L.cap(c.check.misses[0]) });
        for (const r of L.checkRows(c.check, c.failed)) rows.push(r);
        const size = c.item ? L.sizeFull(c.item) : sizeOf(c.check.limits);
        groups.push({ head: name + (size ? ' · ' + size : ''), outcome: c.check.outcome, reason: L.checkWords(c.check, c.failed).words, rows });
      }
    });
    return groups;
  }
  function checkSections(groups) {
    const row = (r) => 'skipped' in r ? h('li', { class: 'bn-unchecked', 'data-fk': 'bench-unchecked' }, h('span', { class: 'bn-mark m-skip', role: 'img', 'aria-label': 'Not checked' }), h('span', { class: 'bn-mk', text: r.skipped }), h('span', { class: 'bn-mv', text: 'Not checked' }), h('span', { class: 'bn-ml', 'data-fk': 'bench-unchecked-by', text: r.who })) : 'miss' in r ? h('li', { class: 'bn-miss' }, ic('alert', 13), h('span', { text: r.miss })) : h('li', { class: 'is-' + r.state },
      h('span', { class: 'bn-mark m-' + (r.state === 'ok' ? 'done' : r.state === 'no' ? 'fail' : 'info'), role: r.state === 'info' ? null : 'img', 'aria-label': r.state === 'ok' ? 'Passed' : r.state === 'no' ? 'Failed' : null }, r.state === 'ok' ? ic('check', 11) : r.state === 'no' ? ic('x', 11) : null),
      h('span', { class: 'bn-mk', text: r.label }), h('span', { class: 'bn-mv', text: [r.value, r.where].filter(Boolean).join(' · ') }), h('span', { class: 'bn-ml', text: r.limit || '' }));
    // one list a check, under its stage and size ("Check · 32×32", "Sizes · 64×64"); a skipped check has no heading of its own
    return groups.map((g, i) => h('section', { class: 'bn-psec', 'data-check': g.outcome, 'data-fk': i ? null : 'bench-checks-sec' }, h('h2', { class: 'bn-eyebrow', text: g.head || 'Checks' }), h('ul', { class: 'bn-checks', 'data-fk': 'bench-checks' }, g.rows.map(row))));
  }

  // -------------------------------------------------------------------------------------------- runs
  function newRunButton() {
    return V.T.recipe && V.D && V.D.dock.newRun ? h('button', { class: 'btn btn-sm btn-quiet bn-newrun', type: 'button', 'data-fk': 'bench-new-run', title: 'Copy these settings to a new request', on: { click: () => C.newRun() } }, ic('plus', 13), 'New from settings') : null;
  }
  const newest = () => V.T.lanes.slice().sort((a, b) => b.n - a.n);
  /** Prefer the version actually in the game, then the parent, then the most recent other run. */
  function compareButton(review) {
    const cmp = C.comparing();
    const { T, lane } = V;
    if (!lane || T.lanes.length < 2) return null;
    const picture = (l) => {
      const face = l === lane ? V.on.take || B.lastTake(T, l) : B.besideTake(T, l, V.on);
      return face && (L.tileOf(face).src || face.sound);
    };
    if (review && !cmp && !picture(lane)) return null;
    const choices = newest().filter((l) => l.run !== lane.run && (!review || picture(l)));
    const other = choices.find((l) => l.standing.inGame) || choices.find((l) => lane.parent && l.run === lane.parent.run) || choices[0];
    if (!cmp && !other) return null;
    const label = cmp ? 'Back to runs' : !review ? 'Compare' : other.standing.inGame ? 'Compare runs' : 'Compare with ' + L.runTag(other.n);
    const title = cmp ? 'Return to ' + L.runTag(lane.n) : 'Compare with ' + L.runTag(other.n) + (other.standing.inGame ? ' in the game' : '');
    return h('button', { class: 'btn btn-sm bn-cmpbtn', type: 'button', 'aria-pressed': String(Boolean(cmp)), 'data-fk': 'bench-compare-btn', title, on: { click: () => C.compare(cmp ? null : other.run) } }, ic('side', 13), label);
  }
  function runsPane() {
    const lanes = newest();
    const cmp = C.comparing();
    const toggle = compareButton(false);
    const rows = lanes.map((l) => {
      // the part on show as each run made it; else the run's own result (its result step's take, kept from another run
      // included), else the last picture it made, else the picture it was started with
      const face = (l === V.lane ? V.on.take : V.lane && B.besideTake(V.T, l, V.on)) || B.resultTake(V.T, l) || B.lastTake(V.T, l);
      const br = !face && l.entry && l.entry.brought ? l.entry.brought.find((b) => b.src) || null : null;
      const sw = L.standWords(l.standing);
      const on = V.lane && l.run === V.lane.run;
      const ab = cmp ? (on ? 'B' : l.run === cmp ? 'A' : '') : '';
      const chips = L.rowChips(l.changes);
      // a run closed for its fork's result: replaced by that run (a link to it), never said as cancelled
      const by = l.standing && l.standing.supersededBy ? l.standing.supersededBy : null;
      const byLane = by ? V.T.lanes.find((x) => x.run === by) || null : null;
      const repWords = by ? 'Replaced by ' + (byLane ? L.runTag(byLane.n) : 'its fork') : '';
      const rep = by ? h('a', { class: 'bn-rrep', href: '#/workshop/bench/' + encodeURIComponent(V.T.id) + '/run/' + encodeURIComponent(by), 'data-fk': 'bench-replaced-by', title: repWords, on: { click: (ev) => { ev.preventDefault(); C.showRun(by); } } }, repWords, ic('right', 11)) : null;
      const long = L.runTag(l.n) + (by ? ': ' + repWords : sw.long ? ': ' + sw.long : '') + (cmp && !on ? '. Compare with it' : '');
      const row = h('button', { class: 'bn-rrow' + (on ? ' is-on' : '') + (ab === 'A' ? ' is-a' : ''), type: 'button', 'aria-current': on ? 'true' : null, 'aria-label': long, title: long, 'data-run': l.run, on: { click: () => (cmp && !on ? C.compare(l.run) : C.showRun(l.run)) } },
        cmp ? h('span', { class: 'bn-ab' + (ab === 'B' ? ' is-b' : '') + (ab ? '' : ' is-off'), 'aria-hidden': 'true', text: ab || 'A' }) : null,
        h('span', { class: 'bn-rthumb' }, X.face(face ? L.takeKind(face) : 'image', face ? L.tileOf(face).src : br ? br.src : null, 40, { m: face ? face.measured : null })),
        h('span', { class: 'bn-rmain' },
          h('span', { class: 'bn-rname' }, h('b', { text: L.runTag(l.n) }), by ? null : sw.words && sw.tone === 'warn' ? h('span', { class: 'pill k-warn' }, ic('flag', 11), sw.words) : sw.words ? h('span', { class: 'bn-rstate t-' + (sw.tone || 'none'), text: sw.words }) : null),
          h('span', { class: 'bn-rsub' }, l.remake ? h('span', { class: 'bn-rchip', text: 'remake' }) : null, chips.chips.map((c) => h('span', { class: 'bn-rchip', title: c.long, text: c.label + (c.value ? ' ' + c.value : '') })), !chips.chips.length && (l.presetTitle || l.preset) ? h('span', { class: 'bn-rchip', title: l.preset ? 'The ' + l.preset + ' preset' : null, text: l.presetTitle || l.preset }) : null)),
        h('span', { class: 'bn-rwhen', text: l.createdAt ? L.when(l.createdAt, X.now()) : '' }));
      return h('div', { class: 'bn-rli' + (rep ? ' has-rep' : ''), role: 'listitem' }, row, rep);
    });
    const again = newRunButton();
    return [toggle || again ? h('div', { class: 'bn-runbar' }, toggle, h('span', { class: 'grow' }), again) : null, h('div', { class: 'bn-rrows', role: 'list' }, rows)];
  }

  // -------------------------------------------------------------------------------------------- drawing
  function draw(data) {
    V = data;
    drawTabs();
    // one filled button: the top bar's filled decision (Approve, Pick this) where it has one, else Note
    P.notePrimary(noteBtn, !V.filled);
    const tab = C.tab();
    const decision = V.dec && [V.dec.id, V.dec.state, V.dec.open, V.dec.data && V.dec.data.version];
    const stage = tab === 'notes' && V.chip ? V.chip.id : '';
    const key = JSON.stringify([tab, stage, V.take && V.take.key, V.on ? [V.on.name, V.on.take && V.on.take.key] : null, V.selection, V.T ? V.T.version : null, V.D ? V.D.version : null, V.lane ? V.lane.run : null, decision, V.asked, V.listening, C.comparing(), X.off()]);
    if (key === drawn) return;
    drawn = key;
    const top = pane.scrollTop;
    const same = pane.getAttribute('data-tab') === tab && pane.dataset.stage === stage;
    pane.dataset.stage = stage;
    pane.setAttribute('data-tab', tab);
    if (tab === 'notes') notesPane();
    else K.keepFocus(pane, () => fill(pane, tab === 'details' ? detailsPane() : runsPane()));
    pane.scrollTop = same ? top : 0;
    viewingCurrent(current);
  }

  // -------------------------------------------------------------------------------------------- the composer
  /** The note kit, made on the first note; where its note goes (the run, step and take, named) while it is open. */
  let N = null;
  let at = null;
  let opener = null;
  const box = h('div', { class: 'bn-composer' });
  function kit() {
    if (N || !C.note || !C.note.shell) return N;
    const shell = C.note.shell;
    N = C.note.kit(K, {
      ink: shell.ink, tags: TAGS, limits: shell.limits, mod: MOD, token: '', toast: { show: (o) => X.say(o.text, true, { icon: o.icon }) }, autoName: C.note.autoName,
      post: (body) => post(body),
      notes: () => kitNotes(),
      frameUrl: (note, clean) => (clean ? sentPicture[note.n] || '' : ''),
      title: () => at ? 'Note on ' + at.stage + (poseName(at) ? ' · ' + poseName(at) : '') : 'Note',
      sub: () => (at?.tag ? at.tag + ' · ' + at.name : ''),
      noFrame: () => 'No picture of this stage: say what you see.',
      nameExample: 'e.g. Outline too thin',
      saves: false,
      crisp: true,
      firstTags: () => [],
      onClose: () => {
        at = null;
        const back = opener && opener.isConnected ? opener : noteBtn;
        opener = null;
        requestAnimationFrame(() => back.focus());
      },
      onSaved: (_note, edited) => {
        X.say(edited ? 'Note ' + edited + ' updated' : 'Sent to your agent', true, { icon: edited ? 'check' : 'send' });
        C.noteSent();
      },
      onDeleted: () => {},
    });
    N.el.append(...N.sheets);
    K.modals(N.sheets);
    N.el.classList.add('bn-snap');
    const send = N.el.querySelector('.sfoot .btn-primary');
    if (send) send.setAttribute('aria-keyshortcuts', 'Control+Enter Meta+Enter');
    const x = N.el.querySelector('[data-fk="snap-x"]');
    if (x) x.setAttribute('aria-keyshortcuts', 'Escape');
    box.append(N.el);
    return N;
  }
  /** Each note's picture as it was sent, by number, for the editor (the note kit asks by the note). */
  const sentPicture = {};
  /** The thing's notes as the note kit edits them: each one's name, its points with their marks, its picture as sent. */
  function kitNotes() {
    if (!V) return [];
    return V.asked.filter((q) => q.kind === 'note' && q.editable).map((q) => {
      sentPicture[q.n] = q.clean || '';
      return {
        // a name made from the words is made again from the new words (the kit leaves it out of the form)
        n: q.n, name: q.name || '', named: q.named === true, rev: q.rev || 1, sentAt: q.sentAt, editedAt: q.editedAt || null, status: q.state, handed: q.handed,
        items: (q.points || []).map((p) => ({ tags: [...p.tags], text: p.text, ...(p.mark ? { mark: { kind: p.mode, shape: p.mark.shape, box: [...p.mark.box], ...(p.mark.points ? { points: p.mark.points.map((x) => [...x]) } : {}), ...(p.mark.shape === 'pin' ? { at: [p.mark.box[0], p.mark.box[1]] } : {}) } } : {}) })),
        image: Boolean(q.clean), frame: Boolean(q.clean), size: null, subject: null, thread: [], edit: null, recording: null,
      };
    });
  }
  /** Edit a note in the composer, as the Play window does: its picture as sent, its name and points with their marks. */
  function editNote(n) {
    const Nk = kit();
    if (!Nk || Nk.snap.open) return;
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const q = V.asked.find((x) => x.n === n);
    at = q && poseName(q) ? { stage: L.stageName(B.stageOfRequest(V.T, q) || 'result', V.T.stageTitles), spriteFrame: q.spriteFrame, modelClip: q.modelClip, modelTimeMs: q.modelTimeMs } : null;
    Nk.edit(n);
  }
  /** The note kit's send as a request of kind note: the run, step and take the note is on, the name, points and picture; an edit as its new name and points. */
  async function post(body) {
    if (body.get('action') === 'update') {
      const out = await X.send({ action: 'workshop-edit', n: body.get('n') || '', name: body.get('name') || '', items: body.get('items') || '[]' });
      return out.ok ? { ok: true, json: { note: null } } : { ok: false, error: out.error };
    }
    if (!at) return { ok: false, error: 'This stage is not on show any more.' };
    const out = await X.send(B.noteFields(at, body));
    return out.ok ? { ok: true, json: { note: null } } : { ok: false, error: out.error };
  }
  /** Open the composer on what the stage shows: its picture (a small one drawn larger, crisp), its stage and run named. */
  async function openNote() {
    if (X.off() || !C.note) return;
    if (current) return X.say('Return to the proposed art to add a note', true, { icon: 'info' });
    const Nk = kit();
    if (!Nk || Nk.snap.open) return;
    const t = C.target();
    if (!t) return X.say('Nothing on the stage to note', true, { icon: 'info' });
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    at = t;
    const pic = t.pose || await C.picture();
    if (at !== t) return;
    Nk.open({ image: pic ? pic.url : null, iw: pic ? pic.w : 0, ih: pic ? pic.h : 0, subject: null, items: null });
  }

  return {
    el,
    draw,
    focusTab,
    viewingCurrent,
    openNote,
    composer: () => box,
    kit: () => N,
    /** Another thing on its way: the tabs without counts and the pane a quiet spinner, until its data draws the panel. */
    loading() {
      V = null;
      drawn = '';
      drawTabs();
      pane.removeAttribute('data-tab');
      fill(pane, h('div', { class: 'bn-nempty bn-loading', 'data-fk': 'bench-panel-loading', role: 'status', 'aria-label': 'Loading' }, h('span', { class: 'spin', 'aria-hidden': 'true' })));
      noteBtn.disabled = true;
    },
    close() {
      if (N && N.snap.open) N.close(true, true);
    },
  };
};
