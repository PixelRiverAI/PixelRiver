// review-pick.mts registers this page function. Its declaration and PICK_CSS live alongside it.

/* eslint-disable no-inner-declarations */
export const pickView = function pickView(X) {
  'use strict';
  const K = X.K;
  const { h, ic, fill } = K;
  const shell = X.el.shell;
  const homeBtn = shell.querySelector('[data-fk="home"]');
  shell.classList.add('is-pick');
  /** The pills of the top bar, as the shell draws them: [bold, rest]. */
  let pills = [];
  /** The view on show (comparing, or the ending) and what it shows. */
  let V = null;
  let shown = '';
  let wasFrozen = X.frozen();
  /** What each pill means, said on hover: the shell draws the pills anew, so the words are put back whenever it does. */
  let pillTitles = [];
  const pillWatch = new MutationObserver(() => {
    [...X.el.pills.querySelectorAll('.pill')].forEach((pill, i) => {
      if (pillTitles[i]) pill.title = pillTitles[i];
    });
  });
  pillWatch.observe(X.el.pills, { childList: true });
  // Keep enlarged pixel art sharp.
  const pxOf = (img) => {
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    const w = img.clientWidth;
    const ht = img.clientHeight;
    if (!nw || !nh || !w || !ht) return;
    const s = getComputedStyle(img).objectFit === 'cover' ? Math.max(w / nw, ht / nh) : Math.min(w / nw, ht / nh);
    img.classList.toggle('px', s > 1);
  };
  const sized = new ResizeObserver((entries) => entries.forEach((e) => {
    if (!e.target.isConnected) sized.unobserve(e.target);
    else if (e.target instanceof HTMLImageElement) pxOf(e.target);
  }));
  /** A picture of the page, watched so it is drawn with hard edges whenever it is shown larger than its own pixels. */
  const crisp = (img) => {
    img.addEventListener('load', () => pxOf(img));
    sized.observe(img);
    return img;
  };
  const leave = new MutationObserver(() => {
    if (shell.isConnected) return;
    leave.disconnect();
    pillWatch.disconnect();
    sized.disconnect();
    if (V) V.stop();
    V = null;
  });
  if (shell.parentNode) leave.observe(shell.parentNode, { childList: true });
  // `files` names the pictures' addresses: when they move (another pick began to wait), the view is drawn again
  const keyOf = (D) => JSON.stringify([D.state, D.review, D.decidedAt || null, D.files || null]);
  const host = {
    /** The top bar's actions: a view puts its own button there. */
    actions: X.el.unsent.parentElement,
    pills(list, titles = []) {
      pillTitles = titles;
      if (JSON.stringify(list) === JSON.stringify(pills)) return;
      pills = list;
      X.draw();
    },
    /** A send arrived: the answer holds the pick as it is now (who made what, or the tie), shown in place. */
    sent(json) {
      if (!json || !json.review) return;
      X.S.data = { ...json.review, kind: X.S.data.kind, id: X.id, version: '' };
      show(X.S.data, true);
    },
  };
  /** The shortcuts sheet holds this view's keys (the shell fills it with a round's first). */
  function fillHelp() {
    const rows = V ? V.helpRows() : [];
    const row = ([keys, text]) => [h('dt', null, keys.map((k) => (k === '–' || k === '/' ? h('span', { text: k }) : h('span', { class: 'kbd', text: k })))), h('dd', { text })];
    fill(X.el.help, K.sheetHead({ id: 'rv-help-title', title: 'Keyboard shortcuts', close: () => X.el.help.close(), fk: 'rv-help-x' }), h('div', { class: 'sheet-body' }, h('dl', { class: 'keys' }, rows.map(row))));
  }
  function show(D, fresh) {
    if (V) V.stop();
    pills = [];
    shell.classList.toggle('pk-end', D.state !== 'pick');
    // the shell folds its panel's column away for a review with no items: a pick has its own panel there
    shell.style.setProperty('--panel-w', D.state === 'pick' ? getComputedStyle(document.documentElement).getPropertyValue('--panel-w') : '0px');
    V = D.state === 'pick' ? compare(D) : ending(D, fresh);
    shown = keyOf(D);
    queueMicrotask(fillHelp);
    X.draw();
  }

  // ====================================================================================================== comparing
  function compare(D) {
    /** What this view listens to outside its own elements, so it lets go of it all when it ends. */
    const heard = [];
    const on = (target, type, fn, opts) => {
      target.addEventListener(type, fn, opts);
      heard.push(() => target.removeEventListener(type, fn, opts));
    };
    /** The view ended (the pick was sent, the candidates changed, the owner went back to Home). */
    let over = false;
    const alive = () => !over && shell.isConnected && !shell.hidden;
    const { clamp, plural, isNarrow, fill, h, vis, ic, kbd, iconBtn, store, fitOne } = K;
    const L = D.limits;
    const AUDIO = D.mode === 'audio';
    const HOLD_MS = 250;
    const SEEN_MS = 800;
    // ------------------------------------------------------------------------------------------- the review
    const C = D.candidates.map((c, i) => {
      const media = Array.isArray(c.media) ? c.media : [];
      const looks = (m) => m.type === 'image' || m.type === 'video';
      return {
        key: c.l, l: c.l, i, clear: Boolean(c.clear), name: 'Candidate ' + c.l, target: false, media,
        shots: media.filter((m) => m.role === 'shot' && looks(m)),
        files: media.filter((m) => m.role === 'file' && looks(m)),
        clips: media.filter((m) => m.type === 'audio'),
        models: media.filter((m) => m.type === 'model'),
        other: media.filter((m) => !m.type),
      };
    });
    const BY = new Map(C.map((c) => [c.key, c]));
    const T = D.target ? { ...D.target, key: '@target', target: true, l: null, name: 'Target' } : null;
    const TV = Boolean(T && (T.type === 'image' || T.type === 'video'));
    const TA = Boolean(T && T.type === 'audio');
    const ITEMS = !AUDIO && TV ? C.concat([T]) : C;
    const itemOf = (key) => (key === '@target' ? (T || null) : BY.get(key) || null);
    /** The narrowest window that gives the target a column of its own: under it the column would leave the candidates too small to judge. */
    const COLUMN_MIN = 1100;
    /**
     * A wide window gives the target a column of its own beside the stage; a narrower one shows it as one more picture:
     * the last cell side by side, the last picture of the strip (a target sound: above the cards).
     */
    const inColumn = () => (AUDIO ? TA : TV) && app.clientWidth >= COLUMN_MIN;
    /** What One at a time and the strip walk through: the candidates, and the target too where it has no column. */
    const walkList = () => (inColumn() ? C : ITEMS);
    const AG = D.agent && D.agent.ok ? D.agent : null;
    const AGF = D.agent && !D.agent.ok ? D.agent : null;
    const canTie = Boolean(AG && AG.tie);
    const rankOf = (l) => (AG ? AG.ranking.indexOf(l) : -1);
    const score10 = (x) => (typeof x === 'number' ? (x * 10).toFixed(1) : '–');
    const ord = (n) => n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');
    const listWords = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0] || '');
    const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);
    const HAS_SHOTS = C.some((c) => c.shots.length);
    const HAS_FILES = C.some((c) => c.files.length);
    // -------------------------------------------------------------------------------------------- state
    /** The owner's notes on single pictures or clips, by noteKey (`A/file-2.png`), sent with the pick. */
    const S = { pick: null, chips: [], note: '', seen: {}, notes: {} };
    // A comparison may move back and forth between candidates. Reasons and criteria belong to one decision.
    const drafts = new Map();
    /** A send is under way: the play controls are off and Send waits (see send). */
    let sending = false;
    /** A failure while still sending means the review's status could not be checked either. */
    let sendFail = null;
    const busyLabel = () => sendFail ? 'Checking' : 'Sending';
    const retryNotice = () => sending ? sendFail : 'Not sent. Your pick is still here.';
    /** The pick arrived: nothing of it is kept in this browser any more. */
    let sent = false;
    const UI = { mode: null, view: HAS_SHOTS ? 'game' : 'alone', target: true, focus: C[0].key, lastCand: C[0].key, pair: null, idx: {}, clip: {}, judge: false, inspOpen: false };
    const KEY = D.key;
    const VIEWKEY = KEY + ':view';
    const validPick = (p) => typeof p === 'string' && (BY.has(p) || (p === 'tie' && canTie));
    function adopt(raw) {
      if (!raw || typeof raw !== 'object') return;
      if (validPick(raw.pick)) S.pick = raw.pick;
      if (Array.isArray(raw.chips)) S.chips = [...new Set(raw.chips.filter((i) => Number.isInteger(i) && i >= 0 && i < D.criteria.length))];
      if (typeof raw.note === 'string') S.note = raw.note;
      if ((!AUDIO || raw.v === 2) && raw.seen && typeof raw.seen === 'object') for (const k of Object.keys(raw.seen)) if (BY.has(k) && raw.seen[k] === true) S.seen[k] = true;
      // a note is kept only on a picture of these candidates (a letter and a blind file name this pick has)
      if (raw.notes && typeof raw.notes === 'object') {
        for (const [k, t] of Object.entries(raw.notes)) {
          const c = BY.get(k.slice(0, k.indexOf('/')));
          const m = c ? c.media.find((x) => noteKey(c, x) === k) : null;
          if (noteable(m) && typeof t === 'string' && t.trim() && Object.keys(S.notes).length < L.notes) S.notes[k] = t.slice(0, L.noteText);
        }
      }
    }
    let saveTimer = 0;
    function saveNow() {
      clearTimeout(saveTimer);
      store.set(KEY, { v: 2, pick: S.pick, chips: S.chips, note: S.note, seen: S.seen, notes: S.notes });
      store.set(VIEWKEY, { mode: UI.mode, view: UI.view, target: UI.target, judge: UI.judge, focus: UI.focus });
    }
    const save = () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(saveNow, 150);
    };
    on(window, 'pagehide', saveNow);
    // ------------------------------------------------------------------------------------------ derived
    const nSeen = () => C.filter((c) => S.seen[c.key]).length;
    const effMode = () => (AUDIO || ITEMS.length < 2 ? 'one' : UI.mode || (isNarrow() ? 'one' : 'side'));
    const focusCand = () => BY.get(UI.focus) || BY.get(UI.lastCand) || C[0];
    /** The criteria the chips name, in the brief's order. */
    const chipNames = () => (S.pick !== 'tie' ? S.chips.slice().sort((a, b) => a - b).map((i) => D.criteria[i]) : []);
    /** The reason the send carries: what the pick wins on (the chips) and the owner's own words. */
    const criteriaText = () => chipNames().length ? `${S.pick} wins on ${listWords(chipNames())}` : '';
    const reasonText = () => [criteriaText(), S.note.trim()].filter(Boolean).join('. ');
    const allowance = () => Math.max(0, L.reason - (criteriaText() ? criteriaText().length + 2 : 0));
    const tooLong = () => reasonText().length > L.reason;
    /** The picture an item shows in a view: its in-game shot or the asset alone (the other when it has none). */
    function mediaFor(it, view) {
      if (!it) return null;
      if (it.target) return TV ? { m: T, k: 0, n: 1, fallback: false, set: 'target' } : null;
      const want = view === 'alone' ? 'files' : 'shots';
      const other = want === 'files' ? 'shots' : 'files';
      const set = it[want].length ? want : it[other].length ? other : null;
      if (!set) return null;
      const list = it[set];
      const k = clamp(UI.idx[it.key + ':' + set] || 0, 0, list.length - 1);
      return { m: list[k], k, n: list.length, fallback: set !== want, set };
    }
    const mediaOf = (it) => mediaFor(it, UI.view);
    const aspectOf = (md) => (md && md.m.w && md.m.h ? md.m.w / md.m.h : 1.5);
    function mediaSummary(c) {
      const out = [];
      if (c.shots.length) out.push(`${c.shots.length} in-game ${plural(c.shots.length, 'shot')}`);
      const files = c.files.length + c.models.length + c.other.length + (AUDIO ? 0 : c.clips.length);
      if (AUDIO && c.clips.length) out.push(`${c.clips.length} ${plural(c.clips.length, 'clip')}`);
      if (files) out.push(`${files} ${plural(files, 'file')}`);
      return out.join(' · ') || 'no files';
    }
    /** A note's key: the candidate's blind letter and the blind name of the picture's (or clip's) copy, `A/file-2.png`. */
    const noteKey = (c, m) => c.l + '/' + m.name;
    /** What takes a note: a picture, a video or a sound a candidate shows here (a model or another file is not shown). */
    const noteable = (m) => Boolean(m && m.src && (m.type === 'image' || m.type === 'video' || m.type === 'audio'));
    /** A picture in words, numbered as its blind file is ("The asset 2": file-2.png; "In the game 1"); a sound as the clip switch numbers it. */
    function picWords(c, m) {
      if (m.type === 'audio') return `Clip ${c.clips.indexOf(m) + 1}`;
      const n = (/-(\d+)\.[a-z0-9]+$/i.exec(m.name) || [])[1];
      return (m.role === 'file' ? 'The asset' : 'In the game') + (n ? ' ' + n : '');
    }
    /** The notes as a send carries them: `{ l, name, text }`, the picture named by its blind letter and file name. */
    const noteList = () => Object.keys(S.notes).map((k) => ({ l: k.slice(0, k.indexOf('/')), name: k.slice(k.indexOf('/') + 1), text: S.notes[k].trim() })).filter((n) => n.text);
    // -------------------------------------------------------------------------------- the app's skeleton
    const app = shell;
    const notice = h('div', { class: 'pk-notice', role: 'status', hidden: true });
    const tools = h('div', { class: 'shell-tools pk-tools', role: 'toolbar', 'aria-label': 'View' });
    const stageUi = h('div', { class: 'stage-ui' });
    const toastBox = h('div', { class: 'toasts' });
    const stage = h('div', { class: 'stage' }, stageUi, toastBox);
    const film = h('div', { class: 'film', role: 'group', 'aria-label': 'Candidates', hidden: true });
    const tgtCol = h('aside', { class: 'tgt-col', 'aria-label': 'The target', hidden: true });
    // the shell's own line (Home has stopped) shows above the pictures
    const stageWrap = h('section', { class: 'shell-stage rv-main pk-stage', 'aria-label': 'Candidates' }, X.el.line, notice, stage, tgtCol, film);
    const insp = h('aside', { class: 'insp shell-panel rv-panel pk-panel', 'aria-label': 'The brief and the details' });
    const cf = X.addSheet(h('dialog', { class: 'sheet sheet-md pk-sheet', 'aria-labelledby': 'cf-title' }));
    const peek = X.addSheet(h('dialog', { class: 'sheet sheet-md pk-sheet', 'aria-label': 'Picture' }));
    const noteSheet = X.addSheet(h('dialog', { class: 'sheet sheet-md pk-sheet', 'aria-labelledby': 'pn-title' }));
    const sendBtn = h('button', { class: 'btn', type: 'button', 'data-fk': 'send-pick', disabled: true, on: { click: () => openConfirm() } });
    const unsent = h('div', { class: 'rv-unsent', role: 'alert', hidden: true });
    host.actions.insertBefore(sendBtn, X.el.unsent);
    host.actions.append(unsent);
    app.append(tools, stageWrap, insp);
    const anyDialog = () => [...app.querySelectorAll('dialog')].some((d) => d.open);
    const toasts = K.toaster(toastBox);
    const toast = (o) => toasts.show(o);
    /** The room an open toast takes at the top of the stage: the pictures and the cards start under it, so it covers none. */
    const toastRoom = () => (toastBox.firstChild ? toastBox.offsetHeight + 12 : 0);
    const mo = new MutationObserver(() => layoutStage());
    mo.observe(toastBox, { childList: true });
    const say = X.say;
    // ----------------------------------------------------------------------------------------- actions
    function setFocus(key) {
      const it = itemOf(key);
      if (!it) return;
      if (!AUDIO && effMode() === 'flip') return showInFlip(key);
      UI.focus = key;
      if (!it.target) UI.lastCand = key;
      save();
      renderAll();
    }
    /** Pick a candidate (`exact`: set it; otherwise the same one again clears it). */
    function setPick(key, exact) {
      if (sending || X.frozen()) return;
      const prev = S.pick;
      const next = exact ? key : prev === key ? null : key;
      if (next !== null && !validPick(next)) return;
      if (next === prev) return;
      if (prev) drafts.set(prev, { chips: S.chips, note: S.note });
      S.pick = next;
      S.chips = drafts.get(next)?.chips ?? [];
      S.note = drafts.get(next)?.note ?? '';
      sendFail = null;
      if (!AUDIO && BY.has(next)) S.seen[next] = true;
      save();
      renderAll();
      say(!next ? 'No pick' : next === 'tie' ? AG.tieChoice : `${next} picked`);
    }
    function toggleChip(i) {
      if (sending) return;
      S.chips = S.chips.includes(i) ? S.chips.filter((x) => x !== i) : S.chips.concat(i);
      save();
      renderAll();
    }
    function setView(v) {
      if (UI.view === v) return;
      UI.view = v;
      save();
      renderAll();
      say(v === 'game' ? 'In the game' : 'The asset alone');
    }
    function setMode(m) {
      UI.mode = m;
      if (m === 'flip') ensurePair();
      endHold();
      save();
      renderAll();
      say(m === 'side' ? 'Side by side' : m === 'flip' ? 'Flip: press Space to switch' : 'One at a time');
    }
    function ensurePair() {
      const ok = (k) => Boolean(itemOf(k)) && (k !== '@target' || TV);
      if (UI.pair && ok(UI.pair[0]) && ok(UI.pair[1]) && UI.pair[0] !== UI.pair[1]) return;
      const a = ok(UI.focus) ? UI.focus : C[0].key;
      const b = a !== '@target' && TV ? '@target' : (C.find((c) => c.key !== a) || C[0]).key;
      UI.pair = [a, b];
    }
    /** Flip: show `key`; the one shown before becomes its partner, so Space flips between the two. */
    function showInFlip(key) {
      ensurePair();
      if (UI.pair[0] !== key) UI.pair = [key, UI.pair[0]];
      UI.focus = key;
      if (key !== '@target') UI.lastCand = key;
      save();
      renderAll();
    }
    function flipSwap() {
      ensurePair();
      UI.pair = [UI.pair[1], UI.pair[0]];
      UI.focus = UI.pair[0];
      if (UI.focus !== '@target') UI.lastCand = UI.focus;
      save();
      renderAll();
      say(itemOf(UI.focus).name);
    }
    /** The target: its column on or off; where it has no column (a narrow window), shown among the pictures or not. */
    function toggleTarget() {
      if (!TV) return;
      const mode = effMode();
      if (inColumn() || mode === 'side') {
        UI.target = !UI.target;
        save();
        renderAll();
        say(UI.target ? 'The target is shown' : 'The target is hidden');
      } else if (mode === 'flip') {
        if (UI.pair && UI.pair[0] === '@target') flipSwap();
        else showInFlip('@target');
      } else {
        setFocus(UI.focus === '@target' ? UI.lastCand : '@target');
      }
    }
    const targetShown = () => (inColumn() || effMode() === 'side' ? UI.target : effMode() === 'flip' ? Boolean(UI.pair && UI.pair[0] === '@target') : UI.focus === '@target');
    /** The item the stage and the panel are on: never the target while it has its own column. */
    const focusItem = () => (inColumn() && UI.focus === '@target' ? null : itemOf(UI.focus)) || focusCand();
    /** The pictures on the stage (the target's column is beside it, not in this list). */
    function shownList() {
      const mode = effMode();
      if (mode === 'side') return C.concat(TV && UI.target && !inColumn() ? [T] : []);
      if (mode === 'flip') {
        ensurePair();
        return UI.pair.map(itemOf);
      }
      return [focusItem()];
    }
    function stepAny(d) {
      if (AUDIO) {
        const k = Math.max(0, C.findIndex((c) => c.key === UI.focus));
        const next = C[(k + d + C.length) % C.length];
        if (AU.cur && !AU.queue) play(next.key);
        else setFocus(next.key);
        return;
      }
      const mode = effMode();
      const list = mode === 'side' ? shownList() : walkList();
      if (list.length < 2) return;
      const k = Math.max(0, list.findIndex((it) => it.key === UI.focus));
      const next = list[(k + d + list.length) % list.length];
      setFocus(next.key);
      if (mode !== 'side') say(next.name);
    }
    function stepMedia(c, set, d) {
      const list = c[set];
      if (list.length < 2) return;
      const k = clamp(UI.idx[c.key + ':' + set] || 0, 0, list.length - 1);
      UI.idx[c.key + ':' + set] = (k + d + list.length) % list.length;
      renderAll();
    }
    let seenTimer = 0;
    function markSeen(keys) {
      let changed = false;
      for (const k of keys) {
        if (BY.has(k) && !S.seen[k]) {
          S.seen[k] = true;
          changed = true;
        }
      }
      if (!changed) return;
      save();
      renderTop();
      // the send sheet open meanwhile says what the count above it says
      const line = cf.open ? cf.querySelector('[data-fk="cf-unseen"]') : null;
      if (line) {
        const unseen = C.filter((x) => !S.seen[x.key]).map((x) => x.l);
        if (!unseen.length) line.remove();
        else if (line.lastElementChild) line.lastElementChild.textContent = unseenWords(unseen);
      }
    }
    const unseenWords = (unseen) => (AUDIO ? `You have not listened to ${listWords(unseen)} yet.` : `You have not looked closely at ${listWords(unseen)} yet.`);
    function scheduleSeen(keys) {
      clearTimeout(seenTimer);
      seenTimer = setTimeout(() => markSeen(keys), SEEN_MS);
    }
    // ------------------------------------------------------------------------------------------ sound
    const AU = { els: new Map(), cur: null, queue: null, raf: 0, waves: new Map(), loads: new Map(), qTimer: 0 };
    const cards = new Map();
    function clipOf(key) {
      if (key === '@target') return TA ? T : null;
      const c = BY.get(key);
      if (!c || !c.clips.length) return null;
      return c.clips[clamp(UI.clip[key] || 0, 0, c.clips.length - 1)];
    }
    /** The element that plays a clip, made on its first play. Until it has loaded, a WAV's length comes from the pick's data. */
    function audioEl(m) {
      let a = AU.els.get(m.src);
      if (a) return a;
      a = new Audio();
      a.preload = 'auto';
      a.src = m.src;
      a.addEventListener('loadedmetadata', () => paintAll());
      a.addEventListener('ended', () => onEnded(a));
      a.addEventListener('error', () => {
        if (AU.cur && AU.cur.a === a) {
          AU.cur = null;
          AU.queue = null;
          renderAll();
          toast({ text: 'That sound could not be played', sub: 'It did not load, or this browser cannot play it.', icon: 'alert' });
        }
      });
      AU.els.set(m.src, a);
      return a;
    }
    /**
     * A clip's shape for its waveform (the kit's columns), read and decoded once, when its card is first drawn. A clip
     * that cannot be read or decoded keeps a flat line; playing it says what is wrong.
     */
    function loadWave(m) {
      const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (sending || !OAC || typeof fetch !== 'function' || AU.waves.has(m.src) || AU.loads.has(m.src)) return;
      const stop = new AbortController();
      AU.loads.set(m.src, stop);
      fetch(m.src, { credentials: 'same-origin', signal: stop.signal })
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('the clip was not served'))))
        .then((buf) => new OAC(1, 1, 44100).decodeAudioData(buf))
        .then((sound) => {
          AU.waves.set(m.src, K.waveCols(sound, 160));
          paintAll();
        }, () => {})
        .then(() => AU.loads.delete(m.src));
    }
    function play(key, fromQueue) {
      if (sending || over) return;
      const m = clipOf(key);
      if (!m) return;
      if (!fromQueue) {
        AU.queue = null;
        clearTimeout(AU.qTimer);
      }
      for (const x of AU.els.values()) if (!x.paused) x.pause();
      const a = audioEl(m);
      AU.cur = { key, src: m.src, a };
      if (key !== '@target') {
        UI.focus = key;
        UI.lastCand = key;
      }
      try {
        a.currentTime = 0;
      } catch {
        // not seekable yet: it starts from the beginning anyway
      }
      const pr = a.play();
      if (pr && typeof pr.catch === 'function') {
        pr.catch((err) => {
          if (AU.cur && AU.cur.a === a) {
            AU.cur = null;
            AU.queue = null;
            renderAll();
            if (!err || err.name !== 'AbortError') toast({ text: 'That sound could not be played', sub: 'It did not load, or this browser cannot play it.', icon: 'alert' });
          }
        });
      }
      renderAll();
      loop();
      say(`Playing ${key === '@target' ? 'the target sound' : 'candidate ' + key}`);
    }
    function stopAll() {
      AU.queue = null;
      clearTimeout(AU.qTimer);
      for (const x of AU.els.values()) if (!x.paused) x.pause();
      const was = AU.cur;
      AU.cur = null;
      cancelAnimationFrame(AU.raf);
      if (was) {
        renderAll();
        say('Stopped');
      }
    }
    function togglePlay(key) {
      if (AU.cur && AU.cur.key === key) stopAll();
      else play(key);
    }
    function playAll() {
      const keys = (TA ? ['@target'] : []).concat(C.filter((c) => clipOf(c.key)).map((c) => c.key));
      if (!keys.length) return;
      AU.queue = keys.slice(1);
      play(keys[0], true);
      renderAll();
    }
    function onEnded(a) {
      const cur = AU.cur;
      if (!cur || cur.a !== a) return;
      markSeen([cur.key]);
      if (AU.queue && AU.queue.length) {
        const next = AU.queue.shift();
        AU.cur = null;
        renderAll();
        AU.qTimer = setTimeout(() => { if (AU.queue) play(next, true); }, 420);
        return;
      }
      AU.queue = null;
      AU.cur = null;
      renderAll();
    }
    /** While a sound plays: its playhead moves, and it counts as heard once most of it has played. */
    function loop() {
      cancelAnimationFrame(AU.raf);
      const tick = () => {
        const cur = AU.cur;
        if (!cur) return;
        const d = cur.a.duration;
        if (Number.isFinite(d) && d > 0 && cur.a.currentTime / d >= 0.6) markSeen([cur.key]);
        paintCard(cur.key);
        AU.raf = requestAnimationFrame(tick);
      };
      AU.raf = requestAnimationFrame(tick);
    }
    const fmt = (t, d) => (!Number.isFinite(t) ? '–' : d >= 10 || t >= 10 ? `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}` : `${t.toFixed(2)} s`);
    /** A clip's length in seconds: its element's once it has loaded, else its decoded length, else what the server read from a WAV header. */
    function durOf(m) {
      const a = AU.els.get(m.src);
      if (a && Number.isFinite(a.duration) && a.duration > 0) return a.duration;
      const wave = AU.waves.get(m.src);
      if (wave && wave.duration > 0) return wave.duration;
      return typeof m.dur === 'number' && m.dur > 0 ? m.dur : NaN;
    }
    /**
     * The kit's waveform of a clip on a canvas, at the canvas's own size on screen; `at` (0 to 1) is how far it has played.
     * A card is too narrow for the kit's time ruler (its labels would run into each other), so the canvas is 26 px taller
     * than its frame and the ruler falls outside it; the card writes the time as text instead.
     */
    function drawWave(canvas, m, at) {
      const r = canvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const W = Math.round(r.width * dpr);
      const H = Math.round(r.height * dpr);
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W;
        canvas.height = H;
      }
      const wave = m ? AU.waves.get(m.src) : null;
      const d = m ? durOf(m) : NaN;
      K.paintWave(canvas, W, H, { cols: wave ? wave.cols : null, duration: Number.isFinite(d) ? d : 0, at });
    }
    function paintCard(key) {
      const ref = cards.get(key);
      if (!ref || !ref.canvas.isConnected) return;
      const m = clipOf(key);
      const a = m ? AU.els.get(m.src) : null;
      const d = m ? durOf(m) : NaN;
      const playing = Boolean(AU.cur && AU.cur.key === key);
      const t = playing && a ? a.currentTime : 0;
      ref.time.textContent = `${fmt(playing ? t : 0, d)} / ${fmt(d, d)}`;
      const at = playing && d ? clamp(t / d, 0, 1) : 0;
      drawWave(ref.canvas, m, at);
      if (ref.hero) drawWave(ref.hero, m, at);
    }
    function paintAll() {
      for (const k of cards.keys()) paintCard(k);
    }
    // -------------------------------------------------------------------------------------- the stage
    const panes = new Map();
    function placeholder(it, md) {
      const c = it.target ? null : it;
      const kids = [];
      if (c && c.models.length) {
        kids.push(h('span', { class: 'ph-ico' }, ic('cube', 26)), h('b', { text: '3D model' }), h('span', { class: 'sec-sub', text: 'Open it in a 3D viewer to judge it.' }),
          h('div', { class: 'ph-files' }, c.models.map((m) => h('a', { class: 'fchip', href: m.src, download: m.name, on: { pointerdown: (ev) => ev.stopPropagation() } }, ic('download', 14), h('span', { class: 'mono', text: m.name })))));
      } else if (c && c.clips.length) {
        kids.push(h('span', { class: 'ph-ico' }, ic('wave', 26)), h('b', { text: 'A sound' }), h('span', { class: 'sec-sub', text: 'Play it in the panel.' }));
      } else {
        kids.push(h('span', { class: 'ph-ico' }, ic('file', 26)), h('b', { text: 'Nothing to show here' }),
          c && c.other.length ? h('div', { class: 'ph-files' }, c.other.map((m) => h('span', { class: 'fchip dim' }, h('span', { class: 'mono', text: m.name })))) : null,
          h('span', { class: 'sec-sub', text: 'Not a picture: judge it by the other files.' }));
      }
      return h('div', { class: 'ph' }, kids);
    }
    /** A picture's pane, made once per item, picture and `slot` ('col': the copy of the target that stays in its column). */
    function paneFor(it, md, slot = '') {
      const pk = it.key + '|' + (md ? md.m.src : 'none') + '|' + slot;
      let p = panes.get(pk);
      if (p) return p;
      let media = null;
      const alone = Boolean(md && !it.target && md.set === 'files');
      if (md && md.m.type === 'image') {
        media = crisp(h('img', { src: md.m.src, alt: it.target ? 'The target' : `${it.name}${alone ? ', the asset alone' : ', in the game'}`, draggable: 'false', decoding: 'async' }));
        media.addEventListener('load', () => {
          if (!md.m.w || !md.m.h) {
            md.m.w = media.naturalWidth;
            md.m.h = media.naturalHeight;
            layoutStage();
          }
        });
      } else if (md && md.m.type === 'video') {
        media = h('video', { src: md.m.src, preload: 'metadata', playsinline: true, loop: true, autoplay: true, 'aria-label': it.name });
        media.muted = true;
        media.addEventListener('loadedmetadata', () => {
          if (!md.m.w || !md.m.h) {
            md.m.w = media.videoWidth;
            md.m.h = media.videoHeight;
            layoutStage();
          }
        });
      }
      const cv = h('div', { class: 'cv' + (alone ? ' alone' : '') }, media || placeholder(it, md));
      const tags = h('div', { class: 'vp-tags' });
      const hint = h('span', { class: 'vp-hint', 'aria-hidden': 'true', hidden: !(media && media.tagName === 'IMG') || lens.hintHidden() }, ic('zin', 13), 'Hold to magnify');
      const vp = h('div', { class: 'vp' }, cv, tags, hint);
      const bar = h('div', { class: 'bar' });
      const el = h('div', { class: 'pane' + (it.target ? ' is-target' : ''), role: 'group', 'aria-label': it.target ? 'The target' : it.name }, vp, bar);
      p = { pk, it, md, el, vp, cv, img: media && media.tagName === 'IMG' ? media : null, tags, hint, bar, alone, vw: 0, vh: 0 };
      panes.set(pk, p);
      bindPane(p);
      return p;
    }
    /** The side padding of the target's column, and the height of its heading. */
    const TGT_PAD = 16;
    const TGT_HEAD = 36;
    const COARSE = window.matchMedia('(pointer: coarse)').matches;
    /** The height of the bar under a pane `w` wide: its label, its Pick and Note buttons and its pills wrap onto up to three lines, the judge's pill on one more. */
    function barHeight(w) {
      const need = 30 + 96 + (C.some((c) => c.shots.concat(c.files).some(noteable)) ? 112 : 0) + (C.some((c) => c.shots.length > 1 || c.files.length > 1) ? 78 : 0) + (C.some((c) => !c.clear) ? 124 : 0);
      // the judge's pill has a line of its own under every candidate, so the bars stay level
      const lines = clamp(Math.ceil(need / w), 1, 3) + (AG && UI.judge ? 1 : 0);
      return 12 + lines * (COARSE ? 44 : 32) + (lines - 1) * 6;
    }
    /** The target in its column: a cell `w` by `hh` (its own shape), level with the pictures' top at `y`, its heading right above it. */
    function placeTarget(w, hh, y) {
      const p = paneFor(T, mediaOf(T), 'col');
      p.vw = w;
      p.vh = hh;
      p.el.style.width = `${w}px`;
      tgtCol.style.paddingTop = `${Math.max(0, y - TGT_HEAD)}px`;
      p.vp.style.width = `${w}px`;
      p.vp.style.height = `${hh}px`;
      tgtCol.style.width = `${w + TGT_PAD * 2 + 1}px`;
      if (p.el.parentNode !== tgtCol) fill(tgtCol, h('h2', { class: 'eyebrow' }, ic('target', 13), 'Target'), p.el);
      fill(p.tags, h('span', { class: 'tag' }, 'Target'));
      fill(p.bar, h('span', { class: 'bar-sub', text: 'The look to match' }));
      return p;
    }
    /**
     * Lay the pictures out. Side by side, every candidate's cell has one size: n columns for 1 or 2 pictures, 2 for 3 or
     * 4, 3 for 5 or 6, 4 above (fewer in a window under COLUMN_MIN wide, where that is larger), the largest that fits, a
     * short last row centred; the target's column is a fifth of the stage (200 to 280 px, never wider than a cell), so
     * the candidates get the room.
     * One at a time and Flip fit one picture to the stage beside a narrower target column.
     */
    function layoutStage() {
      const Wt = stageWrap.clientWidth;
      const H = stage.clientHeight;
      const col = inColumn() && (AUDIO || UI.target);
      tgtCol.hidden = !col;
      if (AUDIO) {
        if (col) tgtCol.style.width = '320px';
        stage.style.setProperty('--toast-room', `${toastRoom()}px`);
        return;
      }
      if (!Wt || !H) return;
      const mode = effMode();
      const narrow = Wt < 640;
      const pad = narrow ? 10 : 22;
      const gap = narrow ? 10 : 20;
      const floatEl = stageUi.querySelector('.float');
      const topY = Math.max(col ? TGT_HEAD : pad, floatEl ? floatEl.offsetHeight + 26 : 0);
      // an open toast keeps its room at the top: the pictures are sized for what is left and never start under it
      const room = toastRoom();
      const shown = shownList().map((it) => ({ it, md: mediaOf(it) }));
      const tgtW = col ? clamp(Math.round(Wt * 0.2), 200, 280) : 0;
      let rects = [];
      let x0 = pad;
      let cell = null;
      if (mode === 'side') {
        const n = shown.length;
        const a = clamp(shown.reduce((sum, s) => sum + aspectOf(s.md), 0) / n, 0.5, 2.4);
        /** The cell's width and its bar's height with `cols` columns. */
        const sized = (cols) => {
          const rows = Math.ceil(n / cols);
          const fit = (barH) => Math.max(60, Math.min((Wt - pad * 2 - gap * (cols - 1) - (col ? tgtW + TGT_PAD * 2 + 1 : 0)) / cols, a * ((H - topY - room - pad - gap * (rows - 1)) / rows - barH)));
          // the bar's height depends on the cell's width, and the cell's on the bar's: two passes settle it
          let barH = barHeight(fit(barHeight(Infinity)));
          barH = Math.max(barH, barHeight(fit(barH)));
          return { cols, rows, barH, w: fit(barH) };
        };
        let best = sized(n <= 2 ? n : n <= 4 ? 2 : n <= 6 ? 3 : 4);
        // a window too narrow for the target's column takes fewer columns where that draws the pictures clearly larger
        if (app.clientWidth < COLUMN_MIN) for (let k = best.cols - 1; k >= 1; k--) if (sized(k).w > best.w * 1.1) best = sized(k);
        const { cols, rows, barH, w } = best;
        const hh = w / a;
        const tw = Math.min(w, tgtW);
        const W = Wt - pad * 2 - (col ? tw + TGT_PAD * 2 + 1 : 0);
        const y0 = Math.max(room, (H - topY - pad - rows * (hh + barH) - gap * (rows - 1)) / 2);
        rects = shown.map((_, i) => {
          const r = Math.floor(i / cols);
          const inRow = r === rows - 1 ? n - r * cols : cols;
          return { x: (W - inRow * w - gap * (inRow - 1)) / 2 + (i - r * cols) * (w + gap), y: y0 + r * (hh + barH + gap), w, h: hh };
        });
        if (col) cell = { w: tw, h: tw / aspectOf(mediaOf(T)), y: topY + y0 };
      } else {
        const colW = col ? clamp(Math.round(Wt * 0.24), 220, 320) : 0;
        const sideRes = walkList().length > 1 && !narrow ? 58 : 0;
        const iw = Math.max(80, Wt - colW - pad * 2 - sideRes * 2);
        const ih = Math.max(80, H - topY - pad);
        rects = shown.map((s) => {
          const r = fitOne(iw, Math.max(80, ih - room), aspectOf(s.md), barHeight(iw));
          // on a phone the one picture starts at the top, its Pick button right under it
          return { ...r, y: Math.max(room, narrow ? 0 : (ih - barHeight(iw) - r.h) / 2) };
        });
        x0 = pad + sideRes;
        if (col) {
          const w = colW - TGT_PAD * 2 - 1;
          cell = { w, h: w / aspectOf(mediaOf(T)), y: topY + rects[0].y };
        }
      }
      const keep = new Set();
      const visible = [];
      shown.forEach((s, k) => {
        const p = paneFor(s.it, s.md);
        const r = rects[k];
        keep.add(p);
        p.vw = r.w;
        p.vh = r.h;
        p.el.style.left = `${x0 + r.x}px`;
        p.el.style.top = `${topY + r.y}px`;
        p.el.style.width = `${r.w}px`;
        p.vp.style.width = `${r.w}px`;
        p.vp.style.height = `${r.h}px`;
        const off = mode === 'flip' && k > 0;
        p.el.classList.toggle('off', off);
        if (!off && !s.it.target) visible.push(s.it.key);
        p.el.classList.toggle('focus', mode === 'side' && shown.length > 1 && s.it.key === UI.focus);
        p.el.classList.toggle('is-win', S.pick === s.it.key);
        if (p.el.parentNode !== stage) stage.insertBefore(p.el, stageUi);
        fillPane(p);
      });
      if (cell) keep.add(placeTarget(cell.w, cell.h, cell.y));
      for (const p of panes.values()) {
        if (keep.has(p) || !p.el.isConnected) continue;
        p.el.remove();
      }
      // a hold whose picture left the stage (another layout, another candidate) ends with its lens, and so does a
      // lens when the pictures on show are no longer the ones it was opened over (the window crossed a width)
      const gone = (g) => g && (!g.p.el.isConnected || g.p.el.classList.contains('off'));
      if (gone(hold) || gone(keyHold) || (lens.isOpen() && lensStale())) {
        keyHold = null;
        endHold();
      }
      scheduleSeen(visible);
    }
    /** A pane's tags (on the picture) and bar (below it): its blind label, the one button that picks it, the license flag and the judge. */
    function fillPane(p) {
      const it = p.it;
      const md = p.md;
      const nm = md && !it.target && noteable(md.m) ? md.m : null;
      fill(p.tags, it.target ? h('span', { class: 'tag' }, 'Target') : null,
        md && md.fallback ? h('span', { class: 'tag' }, ic(md.set === 'files' ? 'image' : 'game', 13), md.set === 'files' ? 'No in-game shot: the asset alone' : 'Only an in-game shot') : null,
        nm && S.notes[noteKey(it, nm)] ? h('span', { class: 'tag pn-tag' }, ic('pen', 12), 'Your note') : null);
      if (it.target) {
        fill(p.bar, h('span', { class: 'bar-sub', text: 'The look to match' }));
        return;
      }
      const kids = [h('button', { class: 'bar-label', type: 'button', 'data-fk': 'bl-' + it.key, 'aria-label': `${it.name}: show its details`, title: `${it.name}: show its details`, on: { click: () => setFocus(it.key) } }, h('span', { class: 'num', text: it.l })), pickBtn(it)];
      if (md && md.n > 1) {
        kids.push(h('span', { class: 'pager' },
          h('button', { class: 'tbtn', type: 'button', 'aria-label': 'Previous picture', on: { click: () => stepMedia(it, md.set, -1) } }, ic('left', 14)),
          `${md.k + 1}/${md.n}`,
          h('button', { class: 'tbtn', type: 'button', 'aria-label': 'Next picture', on: { click: () => stepMedia(it, md.set, 1) } }, ic('right', 14))));
      }
      if (nm) kids.push(noteBtn(it, nm));
      if (!it.clear) kids.push(licPill());
      if (AG && UI.judge && rankOf(it.l) >= 0) kids.push(h('span', { class: 'bar-break' }), judgePill(it));
      fill(p.bar, ...kids);
    }
    const licPill = () => h('span', { class: 'pill k-warn', title: 'Not cleared for commercial games on your plan' }, ic('alert', 13), 'Restricted');
    function judgePill(it) {
      const r = rankOf(it.l);
      const sc = AG.scores[it.l] || {};
      return h('span', { class: 'pill k-info', title: `The judge ranked it ${ord(r + 1)} (${score10(sc.mean)} of 10)` }, r === 0 ? ic('star', 12) : null, `Judge ${ord(r + 1)} · ${score10(sc.mean)}`);
    }
    /** The one control that picks a candidate: `Pick B`, then `B picked` (pressed again, the pick is cleared). */
    function pickBtn(it) {
      const on = S.pick === it.key;
      return h('button', { class: 'btn pk-pick', type: 'button', disabled: X.frozen(), 'aria-pressed': String(on), 'data-fk': 'pick-' + it.key, title: on ? 'Your pick: press again to undo' : `Pick ${it.l} (W)`, on: { click: (ev) => { ev.stopPropagation(); setPick(it.key); } } },
        ic(on ? 'check' : 'crown', 15), h('span', { text: on ? `${it.l} picked` : `Pick ${it.l}` }));
    }
    /** The button under a picture (on a sound's card: for the clip shown) that leaves a note on it, or edits its note. */
    function noteBtn(c, m) {
      const has = Boolean(S.notes[noteKey(c, m)]);
      const what = `${c.name}, ${picWords(c, m).toLowerCase()} (${m.name})`;
      return h('button', { class: 'btn btn-sm pk-note' + (has ? ' has-note' : ''), type: 'button', 'data-fk': 'pnote-' + c.key, 'aria-label': `${has ? 'Edit note' : 'Note'} on ${what}`, title: `${has ? 'Edit your note' : 'Leave a note'} on ${what} (N)`, on: { click: (ev) => { ev.stopPropagation(); openNote(c, m); } } },
        ic('pen', 14), h('span', { text: has ? 'Edit note' : 'Note' }), has ? h('span', { class: 'pn-dot', 'aria-hidden': 'true' }) : null);
    }
    function renderStage() {
      if (AUDIO) {
        renderSounds();
        return;
      }
      const mode = effMode();
      const kids = [];
      if (mode === 'flip') kids.push(flipBar());
      if (mode !== 'side' && walkList().length > 1) {
        kids.push(h('button', { class: 'navbtn prev', type: 'button', 'aria-label': 'Previous', title: 'Previous (Left arrow)', on: { click: () => stepAny(-1) } }, ic('left', 20)));
        kids.push(h('button', { class: 'navbtn next', type: 'button', 'aria-label': 'Next', title: 'Next (Right arrow)', on: { click: () => stepAny(1) } }, ic('right', 20)));
      }
      fill(stageUi, ...kids);
      stageWrap.classList.toggle('flipping', mode === 'flip');
      layoutStage();
    }
    function flipBar() {
      ensurePair();
      const [a, b] = UI.pair;
      const kids = ITEMS.map((it) => h('button', { class: 'tb', type: 'button', 'aria-pressed': String(it.key === a), 'data-fk': 'flip-' + it.key, title: it.key === b ? `${it.name}: Space flips back to it` : `Show ${it.target ? 'the target' : it.name}`, on: { click: () => showInFlip(it.key) } },
        it.target ? h('span', { class: 'ab', style: 'color:var(--tgt)' }, ic('target', 12)) : h('span', { class: 'ab', text: it.l }),
        it.target ? 'Target' : null,
        it.key === b ? h('span', { class: 'sr', text: '(flips with the one shown)' }) : null));
      const nameOf = (k) => (k === '@target' ? 'Target' : k);
      kids.push(h('button', { class: 'tb', type: 'button', 'data-fk': 'flip-swap', title: 'Flip (Space)', on: { click: flipSwap } }, ic('flip', 16), h('span', { text: `${nameOf(a)} ⇄ ${nameOf(b)}` }), kbd('Space')));
      return h('div', { class: 'float', role: 'group', 'aria-label': 'Flip between two' }, kids);
    }
    // ------------------------------------------------------------------------- press and hold: the magnifier lens
    let hold = null;
    let keyHold = null;
    let hover = null;
    let lensAt = null; // the hold the lens follows: a pointer, or the Z key
    const lens = K.lens(stageWrap, KEY); // over the stage and the target's column: side by side, the target gets a linked lens too
    function bindPane(p) {
      const vp = p.vp;
      vp.addEventListener('contextmenu', (ev) => ev.preventDefault());
      vp.addEventListener('dragstart', (ev) => ev.preventDefault());
      vp.addEventListener('pointerdown', (ev) => {
        if (ev.pointerType === 'mouse' && ev.button !== 0) return;
        if (ev.target instanceof Element && ev.target.closest('a')) return;
        ev.preventDefault();
        // the pictures take the keyboard back from a control: Space then flips, it does not press that control
        if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) document.activeElement.blur();
        try {
          vp.setPointerCapture(ev.pointerId);
        } catch {
          // a synthetic pointer: no capture, the gesture still works
        }
        endHold();
        hold = { p, id: ev.pointerId, x0: ev.clientX, y0: ev.clientY, x: ev.clientX, y: ev.clientY, on: false, moved: false, swipe: false, touch: ev.pointerType !== 'mouse' };
        const mine = hold;
        mine.timer = setTimeout(() => { if (hold === mine && !mine.moved) startLoupe(mine); }, HOLD_MS);
      });
      vp.addEventListener('pointermove', (ev) => {
        hover = { p, x: ev.clientX, y: ev.clientY };
        if (keyHold && lensAt === keyHold) {
          if (keyHold.p === p) {
            keyHold.x = ev.clientX;
            keyHold.y = ev.clientY;
            lens.move(ev.clientX, ev.clientY);
          }
          return;
        }
        if (!hold || hold.p !== p || hold.id !== ev.pointerId) return;
        hold.x = ev.clientX;
        hold.y = ev.clientY;
        if (hold.on) {
          lens.move(ev.clientX, ev.clientY);
          return;
        }
        if (!hold.moved && Math.hypot(ev.clientX - hold.x0, ev.clientY - hold.y0) > 7) {
          hold.moved = true;
          clearTimeout(hold.timer);
          if (!hold.touch) startLoupe(hold); // a mouse that presses and drags wants a closer look at once
          else if (effMode() !== 'side') hold.swipe = true;
        }
      });
      const up = (ev) => {
        if (!hold || hold.p !== p || hold.id !== ev.pointerId) return;
        const g = hold;
        clearTimeout(g.timer);
        if (g.on) {
          endHold();
          return;
        }
        hold = null;
        if (ev.type === 'pointercancel') return;
        const dx = ev.clientX - g.x0;
        if (g.swipe) {
          if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(ev.clientY - g.y0)) stepAny(dx < 0 ? 1 : -1);
          return;
        }
        if (!g.moved) selectPane(p); // a plain click selects; it never zooms
      };
      vp.addEventListener('pointerup', up);
      vp.addEventListener('pointercancel', up);
      vp.addEventListener('pointerleave', () => { if (hover && hover.p === p) hover = null; });
      vp.addEventListener('wheel', (ev) => lens.wheel(ev), { passive: false }); // while the lens is open: its zoom
    }
    function selectPane(p) {
      if (UI.focus !== p.it.key) setFocus(p.it.key);
    }
    /** A pane as the lens shows it: its picture, under its blind label (and on a checkerboard when it is the asset alone). */
    function lensPic(q) {
      return { box: q.vp, w: q.img.naturalWidth, h: q.img.naturalHeight, src: q.img.currentSrc || q.img.src, label: q.it.target ? 'Target' : q.it.l, alone: q.alone };
    }
    /** The panes whose pictures are on show (the target's is not while its column is folded away). */
    const showing = () => [...panes.values()].filter((q) => q.el.isConnected && !q.el.classList.contains('off') && q.vp.getClientRects().length > 0);
    /** The layout and the panes an open lens was opened over: it belongs to those, and closes when they change. */
    let lensOver = null;
    const lensStale = () => {
      const now = showing();
      return !lensOver || lensOver.mode !== effMode() || now.length !== lensOver.panes.length || now.some((q) => !lensOver.panes.includes(q));
    };
    /** The lens at a hold; side by side, every picture shown gets a linked lens on the same spot. */
    function startLoupe(at) {
      const p = at.p;
      const shown = showing();
      if (!p.img || !p.img.naturalWidth || !shown.includes(p)) return;
      const others = effMode() === 'side' ? shown.filter((q) => q !== p && q.img && q.img.naturalWidth) : [];
      if (!lens.open([p, ...others].map(lensPic), at.x, at.y, at.touch)) return;
      at.on = true;
      lensAt = at;
      lensOver = { mode: effMode(), panes: shown };
    }
    function endHold() {
      if (hold) {
        clearTimeout(hold.timer);
        hold = null;
      }
      if (lens.isOpen()) {
        lens.close();
        lensAt = null;
        if (lens.hintHidden()) for (const q of panes.values()) q.hint.hidden = true;
      }
    }
    // -------------------------------------------------------------------------------------- sound cards
    function renderSounds() {
      const old = stage.querySelector('.snd-wrap');
      const scroll = old ? old.scrollTop : 0;
      cards.clear();
      const col = inColumn();
      const wrap = h('div', { class: 'snd-wrap' }, TA && !col ? targetSound() : null, h('div', { class: 'snd-grid', style: `--cols:${C.length <= 3 ? C.length : C.length === 4 ? 2 : 3}` }, C.map(soundCard)));
      if (old) old.remove();
      stage.insertBefore(wrap, stageUi);
      wrap.scrollTop = scroll;
      fill(stageUi);
      fill(tgtCol, col ? [h('h2', { class: 'eyebrow' }, ic('target', 13), 'Target'), targetSound()] : null);
      layoutStage();
      requestAnimationFrame(paintAll);
    }
    function soundCard(c) {
      const m = clipOf(c.key);
      const playing = Boolean(AU.cur && AU.cur.key === c.key);
      const queued = Boolean(AU.queue && AU.queue.includes(c.key));
      const k = C.indexOf(c) + 1;
      const canvas = h('canvas', { 'aria-hidden': 'true' });
      const time = h('span', { class: 'snd-time' });
      const playBtn = m
        ? h('button', { class: 'play', type: 'button', 'aria-label': `${playing ? 'Stop' : 'Play'} ${c.name}`, title: `${playing ? 'Stop' : 'Play'}${k <= 9 ? ` (${k})` : ''}`, 'data-fk': 'play-' + c.key, disabled: sending, on: { click: (ev) => { ev.stopPropagation(); togglePlay(c.key); } } }, ic(playing ? 'stop' : 'play', 22))
        : h('span', { class: 'play off', title: 'No sound file' }, ic('wave', 20));
      const el = h('div', { class: 'snd' + (playing ? ' playing' : '') + (queued ? ' queued' : '') + (S.pick === c.key ? ' is-win' : '') + (UI.focus === c.key ? ' focus' : ''), role: 'group', 'aria-label': c.name, on: { click: () => setFocus(c.key) } },
        h('div', { class: 'snd-top' }, h('span', { class: 'num lg', text: c.l }), h('span', { class: 'snd-name', text: c.name }), k <= 9 ? kbd(String(k)) : null, h('span', { class: 'grow' }), time),
        h('div', { class: 'snd-mid' }, playBtn, h('div', { class: 'wave' }, canvas)),
        h('div', { class: 'snd-foot' }, pickBtn(c), m ? noteBtn(c, m) : null, !c.clear ? licPill() : null, AG && UI.judge && rankOf(c.l) >= 0 ? judgePill(c) : null, h('span', { class: 'grow' }),
          c.clips.length > 1 ? clipSwitch(c) : null, !m ? h('span', { class: 'bar-sub', text: 'No sound file to play' }) : null));
      cards.set(c.key, { el, canvas, time });
      if (m) loadWave(m);
      return el;
    }
    function clipSwitch(c) {
      const k = clamp(UI.clip[c.key] || 0, 0, c.clips.length - 1);
      return h('div', { class: 'seg clipseg', role: 'group', 'aria-label': 'Clip' }, c.clips.map((m, i) => h('button', { class: 'seg-btn', type: 'button', 'aria-pressed': String(i === k), title: m.name, on: { click: (ev) => { ev.stopPropagation(); setClip(c, i); } } }, `Clip ${i + 1}`)));
    }
    function setClip(c, i) {
      const playing = AU.cur && AU.cur.key === c.key;
      UI.clip[c.key] = i;
      if (playing) play(c.key);
      else renderAll();
    }
    /** The target sound, shown once: in the target's column, or above the cards where there is no column. */
    function targetSound() {
      const playing = Boolean(AU.cur && AU.cur.key === '@target');
      const canvas = h('canvas', { 'aria-hidden': 'true' });
      const time = h('span', { class: 'snd-time' });
      const el = h('div', { class: 'snd tgt' + (playing ? ' playing' : ''), role: 'group', 'aria-label': 'The target sound' },
        h('div', { class: 'snd-top' }, h('span', { class: 'snd-name', text: 'The sound to match' }), kbd('T'), h('span', { class: 'grow' }), time),
        h('div', { class: 'snd-mid' },
          h('button', { class: 'play', type: 'button', 'aria-label': playing ? 'Stop the target sound' : 'Play the target sound', title: `${playing ? 'Stop' : 'Play'} the target (T)`, 'data-fk': 'play-target', disabled: sending, on: { click: (ev) => { ev.stopPropagation(); togglePlay('@target'); } } }, ic(playing ? 'stop' : 'play', 22)),
          h('div', { class: 'wave' }, canvas)));
      cards.set('@target', { el, canvas, time });
      loadWave(T);
      return el;
    }
    // ---------------------------------------------------------------------------------------- rendering
    let rendering = false;
    function renderAll() {
      if (rendering || over) return;
      rendering = true;
      try {
        K.keepFocus(app, () => {
          renderTop();
          renderNotice();
          renderTools();
          renderFilm();
          renderInsp();
          renderStage();
          if (cf.open) renderConfirm();
        });
      } finally {
        rendering = false;
      }
    }
    /** The top bar's part: the pills (the makers are hidden; how many were looked at) and Send pick, off until there is a pick, then the view's one filled button. */
    function renderTop() {
      const off = X.frozen();
      sendBtn.className = 'btn' + (S.pick && !sending && !off ? ' btn-primary' : '') + (sending ? ' is-busy' : '');
      sendBtn.disabled = !S.pick || sending || off;
      sendBtn.title = S.pick ? '' : 'Pick a candidate to continue';
      const restricted = S.pick && BY.has(S.pick) && !BY.get(S.pick).clear;
      fill(sendBtn, sending ? busyLabel() : [ic(restricted ? 'alert' : 'send', 16), h('span', { text: restricted ? `Review ${S.pick} · Restricted` : 'Send pick' })]);
      if (restricted) sendBtn.title = `Review ${S.pick}. Not cleared for commercial games on your plan.`;
      unsent.hidden = !sendFail || cf.open;
      if (sendFail) fill(unsent, ic('alert-circle', 16), h('p', { title: sendFail, text: sending ? sendFail : 'Your pick is still here.' }), sending ? null : h('button', { class: 'btn btn-sm', type: 'button', 'data-fk': 'send-again', on: { click: openConfirm } }, 'Review pick'));
      host.pills([['Makers', 'hidden'], [`${nSeen()} of ${C.length}`, AUDIO ? 'heard' : 'seen']],
        ['Who made which is shown after you send', AUDIO ? 'Heard after most of the clip played' : 'Seen: on the stage for a moment or magnified, or picked']);
    }
    /** Above the pictures when the agent judge could not separate the best: between which two, and where to look closer. */
    function renderNotice() {
      notice.hidden = !(AG && AG.tie && D.split);
      if (!notice.hidden && !notice.firstChild) fill(notice, ic('scale', 16), h('span', { text: D.split }));
    }
    function briefSec() {
      return h('section', { class: 'sec', 'aria-label': 'The brief' },
        h('h2', { class: 'eyebrow', text: 'The brief' }),
        h('p', { class: 'brief-text' }, vis(D.brief, true)),
        h('h2', { class: 'eyebrow', text: 'Judge it on' }),
        h('ol', { class: 'crit' }, D.criteria.map((c, i) => h('li', null, h('span', { class: 'num', text: String(i + 1) }), h('span', null, vis(cap(c)))))),
        h('p', { class: 'blindnote' }, ic('eyeoff', 15), h('span', { text: 'Who made which is shown after you send.' })));
    }
    function renderTools() {
      const narrow = isNarrow();
      if (AUDIO) {
        const qOn = Boolean(AU.queue);
        const tPlaying = Boolean(AU.cur && AU.cur.key === '@target');
        fill(tools,
          h('button', { class: 'btn btn-sm', type: 'button', 'aria-pressed': String(qOn), 'data-fk': 'play-all', disabled: sending, title: 'Play them all in turn (P)', on: { click: () => (qOn ? stopAll() : playAll()) } }, ic(qOn ? 'stop' : 'playall', 15), qOn ? 'Stop' : narrow ? 'Play all' : 'Play all in turn'),
          TA ? h('button', { class: 'btn btn-sm', type: 'button', 'aria-pressed': String(tPlaying), 'data-fk': 'tools-tgt', disabled: sending, title: 'Play the target sound (T)', on: { click: () => togglePlay('@target') } }, ic(tPlaying ? 'stop' : 'target', 15), narrow ? 'Target' : 'Play the target') : null,
          h('span', { class: 'grow' }),
          narrow ? null : h('span', { class: 'hint keyhint' }, kbd('1'), C.length > 1 ? '–' : null, C.length > 1 ? kbd(String(Math.min(9, C.length))) : null, 'play', h('span', { class: 'hint-sep' }), kbd('Space'), 'stops'));
        return;
      }
      const mode = effMode();
      // the words stay beside their icons while the row has the room
      const tiny = app.clientWidth < 600;
      const seg = (label, kids) => h('div', { class: 'seg', role: 'group', 'aria-label': label }, kids);
      const segBtn = (on, fk, label, icon, title, run) => h('button', { class: 'seg-btn', type: 'button', 'aria-pressed': String(on), 'data-fk': fk, title, on: { click: run } }, ic(icon, 16), tiny ? h('span', { class: 'sr', text: label }) : label);
      const viewSeg = HAS_SHOTS && HAS_FILES ? seg('What to show', [
        segBtn(UI.view === 'game', 'view-game', 'In the game', 'game', 'In the game (G)', () => setView('game')),
        segBtn(UI.view === 'alone', 'view-alone', 'Alone', 'image', 'The asset alone (G)', () => setView('alone'))]) : null;
      const modes = [['one', 'One', 'single', 'One at a time (O)'], ['side', 'Side by side', 'side', 'Side by side (S)'], ['flip', 'Flip', 'flip', 'Flip (F)']];
      const modeSeg = ITEMS.length > 1 ? seg('Layout', modes.map(([m, label, icon, title]) => segBtn(mode === m, 'mode-' + m, label, icon, title, () => setMode(m)))) : null;
      const tgt = TV ? h('button', { class: 'tbtn tgt-btn', type: 'button', 'aria-pressed': String(targetShown()), 'data-fk': 'tools-tgt', title: 'Show the target (T)', on: { click: toggleTarget } }, ic('target', 16), tiny ? h('span', { class: 'sr', text: 'Target' }) : 'Target') : null;
      fill(tools, viewSeg, modeSeg, tgt, h('span', { class: 'grow' }), narrow ? null : h('span', { class: 'hint keyhint' }, 'Hold', kbd('Z'), 'to magnify'));
    }
    function renderFilm() {
      const list = walkList();
      const show = !AUDIO && effMode() === 'one' && list.length > 1;
      film.hidden = !show;
      if (!show) {
        film.replaceChildren();
        return;
      }
      const cur = focusItem().key;
      fill(film, list.map((it) => {
        const md = mediaOf(it);
        const on = cur === it.key;
        const win = S.pick === it.key;
        const thumb = md && md.m.type === 'image' ? crisp(h('img', { src: md.m.src, alt: '', draggable: 'false', decoding: 'async' })) : ic(it.target ? 'target' : md ? 'film' : 'file', 20);
        const hh = isNarrow() ? 52 : 60;
        return h('div', { class: 'fi' + (on ? ' focus' : '') + (win ? ' is-win' : '') + (it.target ? ' is-target' : '') },
          h('button', { class: 'fi-btn', type: 'button', 'aria-current': on ? 'true' : null, 'data-fk': 'fi-' + it.key, 'aria-label': it.target ? 'The target' : it.name + (win ? ', your pick' : ''), on: { click: () => setFocus(it.key) } },
            h('span', { class: 'fi-img', style: `width:${Math.round(hh * aspectOf(md))}px` }, thumb),
            h('span', { class: 'fi-num', text: it.target ? 'Target' : it.l }), win ? h('span', { class: 'fi-mark' }, ic('check', 11)) : null));
      }));
    }
    // -------------------------------------------------------------------------------------- the side panel
    let inspKey = null;
    function renderInsp() {
      const narrow = isNarrow();
      insp.classList.toggle('min', narrow && !UI.inspOpen);
      const it = focusItem();
      const fresh = inspKey !== it.key;
      inspKey = it.key;
      const scroll = insp.scrollTop;
      fill(insp,
        narrow ? inspToggle() : null,
        S.pick ? null : h('p', { class: 'sec-hint next-hint', text: 'Pick a candidate to continue.' }),
        canTie ? tieSec() : null,
        briefSec(),
        D.agent ? judgeSec() : null,
        it.target ? targetSec() : candSec(it));
      if (!fresh) insp.scrollTop = scroll;
    }
    /** In a narrow window the panel is a sheet under the stage: this bar opens it and pushes it down again. */
    function inspToggle() {
      return h('button', { class: 'insp-toggle', type: 'button', 'aria-expanded': String(UI.inspOpen), 'data-fk': 'insp-toggle', on: { click: () => { UI.inspOpen = !UI.inspOpen; renderAll(); } } },
        h('span', { class: 'it-name', text: 'The brief and details' }),
        S.pick ? h('span', { class: 'pill' }, ic('check', 12), S.pick === 'tie' ? 'A tie' : `${S.pick} picked`) : null,
        h('span', { class: 'grow' }), ic(UI.inspOpen ? 'down' : 'up', 16));
    }
    function candSec(c) {
      const head = h('div', { class: 'sec-head' }, h('span', { class: 'num xl', text: c.l }),
        h('div', { class: 'sec-titles' }, h('h2', { class: 'sec-title', text: c.name }), h('span', { class: 'sec-sub', text: mediaSummary(c) })),
        h('span', { class: 'grow' }),
        C.length > 1 ? h('div', { style: 'display:flex;gap:2px' }, iconBtn('left', 'Previous candidate', () => stepCand(-1), 'pg-prev'), iconBtn('right', 'Next candidate', () => stepCand(1), 'pg-next')) : null);
      return h('section', { class: 'sec', 'aria-label': c.name }, head,
        h('div', { class: 'lic' }, c.clear
          ? h('div', { class: 'callout c-acc' }, ic('shield', 16), h('div', null, h('b', { text: 'Cleared for commercial games.' })))
          : h('div', { class: 'callout c-warn' }, ic('alert', 16), h('div', null, h('b', { text: 'Not cleared for commercial games on your plan.' }), ' The details are shown after you send.'))),
        AUDIO ? clipsField(c) : null,
        mediaField(c),
        notesField(c),
        AG && UI.judge && AG.scores[c.l] ? scoresField(c) : null);
    }
    /** The owner's notes on this candidate's pictures (or clips): each with its picture's words, Edit and Remove. */
    function notesField(c) {
      const mine = c.media.filter((m) => noteable(m) && S.notes[noteKey(c, m)]);
      if (!mine.length) return null;
      return h('div', { class: 'field', role: 'group', 'aria-label': `Your notes on ${c.name}` }, h('div', { class: 'field-label' }, 'Your notes', h('span', { class: 'hint', text: String(mine.length) })),
        mine.map((m) => h('div', { class: 'pn-row', 'data-note': noteKey(c, m) },
          h('div', { class: 'pn-head' }, h('b', { text: picWords(c, m) }), h('span', { class: 'mono', text: m.name }), h('span', { class: 'grow' }),
            h('button', { class: 'btn btn-sm', type: 'button', 'data-fk': `pn-edit-${noteKey(c, m)}`, 'aria-label': `Edit the note on ${picWords(c, m).toLowerCase()}`, on: { click: () => openNote(c, m) } }, 'Edit'),
            h('button', { class: 'btn btn-sm', type: 'button', 'data-fk': `pn-del-${noteKey(c, m)}`, 'aria-label': `Remove the note on ${picWords(c, m).toLowerCase()}`, on: { click: () => setNote(c, m, '') } }, 'Remove')),
          h('p', { class: 'pn-text', text: S.notes[noteKey(c, m)] }))));
    }
    /** The note sheet on one candidate's picture or clip: the picture itself, its blind name, the owner's words, Save and (once it has one) Remove. */
    function openNote(c, m) {
      if (!c || !noteable(m) || sending) return;
      const had = S.notes[noteKey(c, m)] || '';
      endHold();
      if (!had && Object.keys(S.notes).length >= L.notes) {
        toast({ text: `A pick takes at most ${L.notes} notes`, sub: 'Remove one to leave another.', icon: 'alert' });
        return;
      }
      const words = picWords(c, m);
      const ta = h('textarea', { class: 'ta', id: 'pn-text', 'data-fk': 'pnote-text', maxlength: L.noteText, rows: 4, placeholder: 'What should change here, or what works', value: had });
      const keep = () => setNote(c, m, ta.value);
      ta.addEventListener('keydown', (ev) => {
        if (ev.isComposing || ev.keyCode === 229 || ev.repeat) return;
        if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
          ev.preventDefault();
          keep();
        }
      });
      const ratio = Math.round(clamp(m.w && m.h ? m.w / m.h : 1.5, 0.5, 2.4) * 1000) / 1000;
      const look = m.type === 'audio'
        ? h('div', { class: 'cf-sound' }, ic('wave', 22), h('span', { class: 'mono', text: m.name }))
        : h('div', { class: 'cf-hero pn-pic' + (m.role === 'file' ? ' alone' : ''), style: `aspect-ratio:${ratio};width:min(100%,${Math.round(260 * ratio)}px)` },
          m.type === 'image' ? crisp(h('img', { src: m.src, alt: `${c.name}, ${words.toLowerCase()}`, draggable: 'false' })) : h('video', { src: m.src, autoplay: true, loop: true, playsinline: true, muted: true }));
      fill(noteSheet,
        K.sheetHead({ id: 'pn-title', title: `Note on ${c.l} · ${words}`, sub: m.name, close: () => noteSheet.close(), fk: 'pnote-x' }),
        h('div', { class: 'sheet-body' }, look,
          h('div', { class: 'field' }, h('label', { class: 'field-label', for: 'pn-text', text: 'Your note' }), ta),
          h('p', { class: 'cf-line' }, ic('send', 16), h('span', { text: `Your agent gets it with your pick, with the ${m.type === 'audio' ? 'clip' : 'picture'} it is on: ${c.l}, ${words.toLowerCase()}.` }))),
        h('div', { class: 'sheet-foot' }, h('span', { class: 'grow' }),
          h('button', { class: 'btn', type: 'button', 'data-fk': 'pnote-cancel', on: { click: () => noteSheet.close() } }, 'Cancel'),
          had ? h('button', { class: 'btn', type: 'button', 'data-fk': 'pnote-remove', on: { click: () => setNote(c, m, '') } }, ic('trash', 15), 'Remove note') : null,
          h('button', { class: 'btn btn-primary', type: 'button', 'data-fk': 'pnote-save', title: 'Save note (Ctrl+Enter)', on: { click: keep } }, ic('check', 15), 'Save note')));
      if (!noteSheet.open) noteSheet.showModal();
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    }
    /** Keep `text` as the note on a picture (none: the note goes), in this browser at once, and say so. */
    function setNote(c, m, text) {
      const k = noteKey(c, m);
      const was = S.notes[k] || '';
      const had = Boolean(was);
      const t = String(text).slice(0, L.noteText);
      if (t.trim()) S.notes[k] = t;
      else delete S.notes[k];
      // the panel goes to that candidate, which lists its notes
      UI.focus = c.key;
      UI.lastCand = c.key;
      saveNow();
      if (noteSheet.open) noteSheet.close();
      renderAll();
      const where = `${c.l}, ${picWords(c, m).toLowerCase()}`;
      say(t.trim() ? `Note saved on ${where}` : had ? `Note removed from ${where}` : 'No note saved');
      // a note removed can be put back while its toast shows
      if (had && !t.trim()) toast({ text: `Note removed from ${where}`, icon: 'trash', actions: [{ label: 'Undo', run: () => setNote(c, m, was) }] });
    }
    function stepCand(d) {
      const k = Math.max(0, C.findIndex((c) => c.key === UI.focus));
      const next = C[(k + d + C.length) % C.length];
      if (AUDIO && AU.cur && !AU.queue) play(next.key);
      else setFocus(next.key);
    }
    function thumbBtn(m, opts) {
      const img = m.type === 'image' ? crisp(h('img', { src: m.src, alt: '', draggable: 'false', decoding: 'async' })) : ic(m.type === 'video' ? 'film' : 'file', 20);
      const label = opts.label + (opts.noted ? ', with your note' : '');
      return h('button', { class: 'mthumb' + (opts.alone ? ' alone' : '') + (opts.wide ? ' wide' : ''), type: 'button', 'aria-current': opts.current ? 'true' : null, 'aria-label': label, title: label, 'data-fk': opts.fk, on: { click: opts.run } },
        img, opts.noted ? h('span', { class: 'mt-note', 'aria-hidden': 'true' }, ic('pen', 11)) : null);
    }
    function mediaField(c) {
      const rows = [];
      const shown = !AUDIO ? mediaOf(c) : null;
      const group = (label, list, set) => {
        if (!list.length) return;
        rows.push(h('div', { class: 'field' }, h('div', { class: 'field-label' }, label, h('span', { class: 'hint', text: String(list.length) })),
          h('div', { class: 'media-row' }, list.map((m, k) => thumbBtn(m, {
            alone: set === 'files',
            wide: AUDIO && list.length === 1,
            current: Boolean(shown && shown.set === set && shown.k === k && (UI.focus === c.key)),
            noted: Boolean(S.notes[noteKey(c, m)]),
            label: `${set === 'files' ? 'The asset' : 'In the game'} ${k + 1}: ${m.name}`,
            fk: `m-${c.key}-${set}-${k}`,
            run: () => {
              if (AUDIO) return openPeek(m, `${c.name}: ${m.name}`, set === 'files');
              UI.idx[c.key + ':' + set] = k;
              UI.view = set === 'files' ? 'alone' : 'game';
              setFocus(c.key);
            },
          })))));
      };
      group('In the game', c.shots, 'shots');
      group('The asset alone', c.files, 'files');
      if (c.models.length) {
        rows.push(h('div', { class: 'field' }, h('div', { class: 'field-label' }, '3D models', h('span', { class: 'hint', text: 'open them in a 3D viewer' })),
          h('div', { class: 'media-row' }, c.models.map((m) => h('a', { class: 'fchip', href: m.src, download: m.name }, ic('download', 14), h('span', { class: 'mono', text: m.name }))))));
      }
      if (c.other.length) {
        rows.push(h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Other files', h('span', { class: 'hint', text: 'not shown here' })),
          h('div', { class: 'media-row' }, c.other.map((m) => h('span', { class: 'fchip dim' }, ic('file', 14), h('span', { class: 'mono', text: m.name }))))));
      }
      if (!AUDIO && c.clips.length) {
        rows.push(h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Sounds'), clipsList(c)));
      }
      return rows;
    }
    function clipsField(c) {
      if (!c.clips.length) return h('p', { class: 'sec-hint', text: 'No sound file to play.' });
      return h('div', { class: 'field' }, h('div', { class: 'field-label' }, c.clips.length > 1 ? 'Clips' : 'Clip', h('span', { class: 'hint', text: String(c.clips.length) })), clipsList(c));
    }
    function clipsList(c) {
      const cur = clamp(UI.clip[c.key] || 0, 0, c.clips.length - 1);
      return h('div', { class: 'cliplist' }, c.clips.map((m, i) => {
        const d = durOf(m);
        const playing = Boolean(AU.cur && AU.cur.src === m.src);
        return h('div', { class: 'cliprow', 'aria-current': i === cur ? 'true' : null },
          h('button', { class: 'play sm' + (playing ? ' on' : ''), type: 'button', 'aria-label': `${playing ? 'Stop' : 'Play'} clip ${i + 1}`, 'data-fk': `clip-${c.key}-${i}`, disabled: sending, on: { click: () => { if (playing) stopAll(); else { UI.clip[c.key] = i; play(c.key); } } } }, ic(playing ? 'stop' : 'play', 15)),
          h('span', { class: 'grow' }, h('b', { text: `Clip ${i + 1}` }), h('span', { class: 'mono', text: m.name + (Number.isFinite(d) ? ` · ${fmt(d, d)}` : '') })));
      }));
    }
    function scoresField(c) {
      const sc = AG.scores[c.l];
      const r = rankOf(c.l);
      const row = (label, x, mean) => h('div', { class: 'score' + (mean ? ' mean' : '') }, h('span', null, vis(label)), h('span', { class: 'sbar' }, h('i', { style: `width:${typeof x === 'number' ? Math.round(clamp(x, 0, 1) * 100) : 0}%` })), h('span', { class: 'sval', text: score10(x) }));
      return h('div', { class: 'field' },
        h('div', { class: 'field-label' }, 'The judge’s scores', h('span', { class: 'hint', text: 'out of 10' }), h('span', { class: 'grow' }), r >= 0 ? h('span', { class: 'pill k-info' }, r === 0 ? ic('star', 11) : null, `Ranked ${ord(r + 1)}`) : null),
        h('div', { class: 'scores' }, D.criteria.map((name, i) => row(name, sc.crit[i], false)), row('Mean', sc.mean, true)),
        AG.reasons[c.l] ? h('p', { class: 'quote' }, vis(AG.reasons[c.l])) : null);
    }
    function targetSec() {
      return h('section', { class: 'sec', 'aria-label': 'The target' },
        h('div', { class: 'sec-head' }, h('span', { class: 'num xl tgt' }, ic('target', 17)), h('div', { class: 'sec-titles' }, h('h2', { class: 'sec-title', text: 'The target' }), h('span', { class: 'sec-sub', text: 'the look to match' }))),
        h('p', { class: 'sec-hint' }, 'The target image: how this part of the game should look. It is not a candidate; compare each candidate with it.'),
        h('div', { class: 'row-btns' },
          h('button', { class: 'btn btn-sm', type: 'button', 'data-fk': 'tgt-flip', on: { click: () => { UI.mode = 'flip'; UI.pair = ['@target', UI.lastCand]; UI.focus = '@target'; save(); renderAll(); } } }, ic('flip', 14), `Flip with ${UI.lastCand}`),
          h('button', { class: 'btn btn-sm', type: 'button', 'data-fk': 'tgt-back', on: { click: () => setFocus(UI.lastCand) } }, ic('left', 14), `Back to ${UI.lastCand}`)));
    }
    /** The second opinion: its heading and one line stay; the ranking itself opens on request, so it cannot anchor a blind look. */
    function judgeSec() {
      if (AGF) {
        return h('section', { class: 'sec', 'aria-label': 'A second opinion' }, h('div', { class: 'callout c-warn' }, ic('alert', 16), h('div', null, h('b', null, vis(AGF.note)))));
      }
      const open = UI.judge;
      const head = [h('h2', { class: 'eyebrow', text: 'A second opinion' }),
        h('button', { class: 'disclose', type: 'button', 'aria-expanded': String(open), 'data-fk': 'judge-toggle', on: { click: () => { UI.judge = !open; save(); renderAll(); } } }, h('span', { text: open ? "Hide the agent judge's ranking" : "Show the agent judge's ranking" }), ic('chev', 16, 'chev'))];
      if (!open) return h('section', { class: 'sec judge', 'aria-label': 'A second opinion' }, head);
      const rows = AG.ranking.map((l, r) => {
        const sc = AG.scores[l] || {};
        return h('button', { class: 'jrow' + (UI.focus === l ? ' cur' : ''), type: 'button', 'data-fk': 'jrow-' + l, 'aria-label': `${ord(r + 1)}: candidate ${l}, ${score10(sc.mean)} of 10`, on: { click: () => setFocus(l) } },
          h('span', { class: 'jrank' }, r === 0 ? ic('star', 13, 'jtop') : String(r + 1)), h('span', { class: 'num', text: l }),
          h('span', { class: 'sbar' }, h('i', { style: `width:${typeof sc.mean === 'number' ? Math.round(clamp(sc.mean, 0, 1) * 100) : 0}%` })),
          h('span', { class: 'sval', text: score10(sc.mean) }),
          AG.reasons[l] ? h('span', { class: 'jwhy' }, vis(AG.reasons[l])) : null);
      });
      return h('section', { class: 'sec judge', 'aria-label': 'A second opinion' }, head,
        h('div', { class: 'judge-body' }, AG.tie
          ? h('div', { class: 'callout c-warn' }, ic('scale', 16), h('div', null, vis(AG.tieNote)))
          : h('div', { class: 'callout c-info' }, ic('star', 16), h('div', { class: 'judge-verdict' }, vis(AG.verdict), h('span', { class: 'num', text: AG.pick }), AG.verdictTail ? vis(AG.verdictTail) : null))),
        h('p', { class: 'sec-hint' }, vis(AG.lead)), h('div', { class: 'jlist' }, rows),
        AG.failed ? h('p', { class: 'sec-hint', text: AG.failed }) : null);
    }
    /** When the agent judge could not separate the best, the owner may hand the choice back: nothing is recorded. */
    function tieSec() {
      const pressed = S.pick === 'tie';
      return h('section', { class: 'sec', 'aria-label': 'Too close to call' },
        h('button', { class: 'btn btn-block tie', type: 'button', 'aria-pressed': String(pressed), disabled: X.frozen(), 'data-fk': 'pk-tie', on: { click: () => setPick(pressed ? null : 'tie', true) } }, ic(pressed ? 'check' : 'scale', 15), h('span', null, vis(AG.tieChoice))),
        h('p', { class: 'sec-hint' }, vis(AG.tieSub)));
    }
    // ----------------------------------------------------------------------------------------- the send sheet
    /** Why: one label, chips from the criteria and one field for the owner's own words. */
    function reasonFields() {
      const tie = S.pick === 'tie';
      const label = tie ? 'Anything to tell your agent? (optional)' : `Why ${S.pick}? (optional)`;
      const ta = h('textarea', { class: 'ta', id: 'ta-note', 'data-fk': 'note', maxlength: allowance(), rows: 2, placeholder: tie ? 'Anything your agent should know' : 'In your words', value: S.note, 'aria-describedby': 'reason-count' });
      const count = h('span', { id: 'reason-count', class: 'sec-hint', role: 'status' });
      const check = () => {
        const left = allowance() - S.note.length;
        count.textContent = tooLong() ? 'Shorten the reason or remove a criterion to send.' : `${Math.max(0, left)} characters left`;
        count.hidden = !tooLong() && left > 100;
        ta.setAttribute('aria-invalid', String(tooLong()));
        const send = cf.querySelector('[data-fk="send"]');
        if (send) send.disabled = sending || tooLong() || X.frozen();
      };
      check();
      ta.addEventListener('input', () => {
        S.note = ta.value;
        check();
        save();
      });
      return h('div', { class: 'field' }, h('label', { class: 'field-label', for: 'ta-note', text: label }),
        tie ? null : h('div', { class: 'chips', role: 'group', 'aria-label': `What ${S.pick} wins on` }, D.criteria.map((name, i) => h('button', { class: 'chip good', type: 'button', 'aria-pressed': String(S.chips.includes(i)), 'data-fk': `chip-${i}`, on: { click: () => toggleChip(i) } }, ic('check', 12), vis(cap(name))))),
        ta, count);
    }
    /** The picked candidate's picture (at most 240 px tall), or its sound. */
    function heroOf(c) {
      if (AUDIO) {
        const playing = Boolean(AU.cur && AU.cur.key === c.key);
        const canvas = h('canvas', { 'aria-hidden': 'true' });
        const ref = cards.get(c.key);
        if (ref) ref.hero = canvas;
        return h('div', { class: 'cf-sound' }, h('button', { class: 'play', type: 'button', 'aria-label': `${playing ? 'Stop' : 'Play'} ${c.name}`, 'data-fk': 'cf-play', disabled: sending, on: { click: () => togglePlay(c.key) } }, ic(playing ? 'stop' : 'play', 22)), h('div', { class: 'wave' }, canvas));
      }
      const md = mediaFor(c, 'game');
      if (!md) return null;
      const alone = md.set === 'files';
      const ratio = Math.round(clamp(aspectOf(md), 1, 2.4) * 1000) / 1000;
      return h('div', { class: 'cf-hero' + (alone ? ' alone' : ''), style: `aspect-ratio:${ratio};width:min(100%,${Math.round(240 * ratio)}px)` },
        md.m.type === 'image' ? crisp(h('img', { src: md.m.src, alt: `${c.name}${alone ? ', the asset alone' : ', in the game'}`, draggable: 'false' })) : h('video', { src: md.m.src, autoplay: true, loop: true, playsinline: true, muted: true }));
    }
    /** The send sheet: the pick with its picture, why (optional), what was not looked at yet, and what sending does. */
    function renderConfirm() {
      const p = S.pick;
      const c = p && p !== 'tie' ? BY.get(p) : null;
      const won = chipNames();
      const unseen = C.filter((x) => !S.seen[x.key]).map((x) => x.l);
      // the judge's view is named only once the owner opened its ranking: a blind look stays blind
      const rank = c && AG && UI.judge ? rankOf(c.l) : -1;
      const nNotes = noteList().length;
      const thing = AUDIO ? 'clip' : 'picture';
      fill(cf,
        K.sheetHead({ id: 'cf-title', title: p === 'tie' ? 'Too close to call' : `Send your pick: ${p || ''}`, close: () => cf.close(), fk: 'cf-x' }),
        h('div', { class: 'sheet-body' },
          c ? heroOf(c) : null,
          c && won.length ? h('p', { class: 'cf-sum' }, `${p} wins on: `, vis(won.join(', ')), '.') : null,
          p === 'tie' ? h('p', { class: 'cf-line' }, ic('scale', 16), h('span', null, vis(AG.tieSub))) : null,
          p ? reasonFields() : null,
          c && !c.clear ? h('p', { class: 'cf-line warn' }, ic('alert', 16), h('span', { text: 'Not cleared for commercial games on your plan. The details are shown after you send.' })) : null,
          rank >= 0 ? h('p', { class: 'cf-line' }, ic('star', 16), h('span', { text: rank === 0 ? `The agent judge ranked ${c.l} 1st too.` : `The agent judge ranked ${c.l} ${ord(rank + 1)}. Your pick decides.` })) : null,
          c && unseen.length ? h('p', { class: 'cf-line', 'data-fk': 'cf-unseen' }, ic('eye', 16), h('span', { text: unseenWords(unseen) })) : null,
          p && nNotes ? h('p', { class: 'cf-line', 'data-fk': 'cf-notes' }, ic('pen', 16), h('span', { text: `${nNotes === 1 ? `1 note on a ${thing} goes` : `${nNotes} notes on ${thing}s go`} to your agent with ${p === 'tie' ? 'it' : 'your pick'}.` })) : null,
          c ? h('p', { class: 'cf-line' }, ic('send', 16), h('span', { text: `Sending records ${c.l} as your pick and shows who made what.` })) : null,
          // candidates that are recipe runs: the pick is the winner's approval (where only some are, it may be)
          c && D.approves ? h('p', { class: 'cf-line', 'data-fk': 'cf-approves', title: D.approvesAll ? `Your pick approves ${c.l} for the game` : `If ${c.l} was made by a recipe, your pick approves it for the game` }, ic('check', 16), h('b', { text: D.approvesAll ? 'Picking approves it' : 'Picking may approve it' })) : null),
        h('div', { class: 'sheet-foot' },
          sendFail ? h('p', { class: 'foot-note grow', role: 'alert', 'data-fk': 'send-note', title: sendFail }, h('b', { text: retryNotice() })) : h('span', { class: 'grow' }),
          h('button', { class: 'btn', type: 'button', 'data-fk': 'cf-back', on: { click: () => cf.close() } }, sending ? 'Hide' : 'Keep comparing'),
          h('button', { class: 'btn btn-primary btn-lg' + (sending ? ' is-busy' : ''), type: 'button', 'data-fk': 'send', disabled: !p || sending || tooLong() || X.frozen(), on: { click: send } }, sending ? busyLabel() : sendFail ? 'Send again' : p === 'tie' ? 'Send it back' : 'Send pick')));
      if (sending) for (const control of cf.querySelectorAll('.sheet-body button, textarea')) control.disabled = true;
      if (AUDIO && c) requestAnimationFrame(() => paintCard(c.key));
    }
    function openConfirm() {
      if (!S.pick || sending || X.frozen()) return;
      endHold();
      toasts.hide();
      renderConfirm();
      if (!cf.open) cf.showModal();
      const body = cf.querySelector('.sheet-body');
      if (body) body.scrollTop = 0;
      const title = cf.querySelector('#cf-title');
      title.tabIndex = -1;
      title.focus({ preventScroll: true });
    }
    cf.addEventListener('close', () => {
      if (over) return;
      for (const ref of cards.values()) ref.hero = null;
      renderAll();
    });
    function openPeek(m, label, alone) {
      fill(peek,
        K.sheetHead({ title: label, close: () => peek.close(), fk: 'peek-x' }),
        h('div', { class: 'sheet-body', style: 'padding:16px' }, h('div', { class: 'cf-hero peek' + (alone ? ' alone' : '') }, crisp(h('img', { src: m.src, alt: label, draggable: 'false' })))));
      if (!peek.open) peek.showModal();
    }
    /** This view's keys, for the shortcuts sheet. */
    function helpRows() {
      const row = (keys, text) => [keys, text];
      const rows = AUDIO
        ? [row(['1', '–', String(Math.min(9, C.length))], 'Play that candidate (the one playing stops)'), row(['←', '→'], 'The previous or next one (it keeps playing: quick A/B)'), row(['Space'], 'Stop, or play the one selected'),
          TA ? row(['T'], 'Play the target sound') : null, row(['P'], 'Play them all in turn'), row(['W'], 'Pick the one selected (again to undo)'), row(['N'], 'A note on the clip of the one selected'), row(['?'], 'These shortcuts'), row(['Esc'], 'Stop the sound; close a panel')]
        : [row(['1', '–', String(Math.min(9, C.length))], 'Show that candidate'), row(['←', '→'], 'The previous or next one'), row(['W'], 'Pick the one selected (again to undo)'), row(['N'], 'A note on the picture the one selected shows'),
          row(['S'], 'Side by side'), row(['F'], 'Flip'), row(['Space'], 'Flip between the two shown last'), row(['O'], 'One at a time, the others in a strip'),
          HAS_SHOTS && HAS_FILES ? row(['G'], 'In the game, or the asset alone') : null, TV ? row(['T'], 'Show the target') : null,
          row(['Z'], 'Hold to magnify where the pointer is (or press and hold on a picture); the wheel changes the zoom'), row(['?'], 'These shortcuts'), row(['Esc'], 'Close a panel')];
      return rows.filter(Boolean);
    }
    // ------------------------------------------------------------------------------------------- sending
    function setSending(active, why = null) {
      sending = active;
      sendFail = why;
      for (const el of [tools, stageWrap, insp]) el.inert = active;
      if (active || why) renderAll();
      if (why) say(retryNotice());
    }
    /** A send takes one snapshot from the open sheet. A retry goes through that same sheet. */
    async function send() {
      if (sending || X.frozen() || tooLong()) return;
      if (!cf.open) return openConfirm();
      if (!validPick(S.pick)) return renderConfirm();
      const notes = noteList();
      const request = { action: 'send', rid: D.review, pick: S.pick, reason: reasonText(), ...(notes.length ? { notes: JSON.stringify(notes) } : {}) };
      teardownAudio();
      saveNow();
      setSending(true);
      const before = X.S.data;
      const r = await X.post(request);
      if (over || X.S.over) return;
      if (!r.ok || !r.json?.review) {
        // The shell refreshes on failure. Only a full read can confirm the same pending version.
        if (!r.ok && X.S.data !== before && X.S.data.version === before.version) return setSending(false, r.error || 'Home could not save it.');
        // Request a full read on the next poll. Never repeat the POST.
        X.S.data.version = '';
        return setSending(true, 'Pick unconfirmed. Check your connection.');
      }
      setSending(false);
      sent = true;
      for (const suffix of ['', ':view', ':loupe']) store.set(KEY + suffix, null);
      host.sent(r.json);
    }
    /** Release media before sending. A retry can make the elements again. */
    function teardownAudio() {
      stopAll();
      for (const stop of AU.loads.values()) stop.abort();
      AU.loads.clear();
      for (const a of AU.els.values()) {
        try {
          a.removeAttribute('src');
          a.load();
        } catch {
          // best effort
        }
      }
      AU.els.clear();
    }
    // -------------------------------------------------------------------------------------------- keyboard
    on(document, 'keydown', (ev) => {
      if (!alive() || anyDialog() || sending || ev.isComposing || ev.keyCode === 229) return;
      const t = ev.target instanceof Element ? ev.target : null;
      const typing = Boolean(t && t.closest('textarea, input, select, [contenteditable="true"]'));
      const key = ev.key;
      if (key === 'Escape') {
        if (typing) t.blur();
        else if (lens.isOpen()) endHold();
        else if (AU.cur) stopAll();
        else toasts.hide();
        return;
      }
      if (typing || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (t && t.getAttribute('role') === 'radio' && key.startsWith('Arrow')) return;
      const lower = key.length === 1 ? key.toLowerCase() : key;
      if (K.ignoredRepeat(ev, lower)) return; // holding W must not flip the pick back and forth
      const run = (fn) => {
        ev.preventDefault();
        fn();
      };
      if (/^[1-9]$/.test(key)) {
        const c = C[Number(key) - 1];
        if (c) run(() => (AUDIO ? play(c.key) : setFocus(c.key)));
        return;
      }
      switch (lower) {
        case 'ArrowLeft': return run(() => stepAny(-1));
        case 'ArrowRight': return run(() => stepAny(1));
        case ' ':
          if (!K.spaceIsOurs(t)) return; // a focused control (a Play or a Pick button too) takes its own Space
          if (AUDIO) return run(() => (AU.cur ? stopAll() : play(focusCand().key)));
          if (ITEMS.length < 2) return;
          return run(() => (effMode() === 'flip' ? flipSwap() : setMode('flip')));
        case 'w': {
          const f = focusItem();
          if (!f.target) run(() => setPick(f.key));
          return;
        }
        case 't':
          if (AUDIO ? TA : TV) run(() => (AUDIO ? togglePlay('@target') : toggleTarget()));
          return;
        case 'g': if (!AUDIO && HAS_SHOTS && HAS_FILES) run(() => setView(UI.view === 'game' ? 'alone' : 'game')); return;
        case 's': if (!AUDIO && ITEMS.length > 1) run(() => setMode('side')); return;
        case 'f': if (!AUDIO && ITEMS.length > 1) run(() => setMode('flip')); return;
        case 'o': if (!AUDIO && ITEMS.length > 1) run(() => setMode('one')); return;
        case 'p': if (AUDIO) run(() => (AU.queue ? stopAll() : playAll())); return;
        case 'n': {
          // a note on the picture (or the clip) the selected candidate shows
          const c = focusCand();
          const m = AUDIO ? clipOf(c.key) : (mediaOf(c) || {}).m;
          if (noteable(m)) run(() => openNote(c, m));
          return;
        }
        case 'z':
          if (!AUDIO && !ev.repeat && hover && !lens.isOpen()) {
            run(() => {
              keyHold = { p: hover.p, x: hover.x, y: hover.y, touch: false, on: false };
              startLoupe(keyHold);
            });
          }
          return;
        default:
      }
    });
    on(document, 'keyup', (ev) => {
      if (!alive()) return;
      if ((ev.key === 'z' || ev.key === 'Z') && keyHold) {
        keyHold = null;
        endHold();
      }
    });
    on(window, 'blur', () => {
      keyHold = null;
      endHold();
    });
    // ------------------------------------------------------------------------------------------- start
    adopt(store.get(KEY));
    const view = store.get(VIEWKEY);
    if (view && typeof view === 'object') {
      if (['side', 'flip', 'one'].includes(view.mode)) UI.mode = view.mode;
      if ((view.view === 'game' && HAS_SHOTS) || (view.view === 'alone' && HAS_FILES)) UI.view = view.view;
      if (typeof view.target === 'boolean') UI.target = view.target;
      if (typeof view.focus === 'string' && itemOf(view.focus) && (view.focus !== '@target' || TV)) {
        UI.focus = view.focus;
        if (view.focus !== '@target') UI.lastCand = view.focus;
      }
    }
    renderAll();
    let hadColumn = inColumn();
    let wasTiny = app.clientWidth < 600;
    const ro = new ResizeObserver(() => {
      // the target moves between its column and the pictures (or the cards) as the window crosses COLUMN_MIN, and
      // the tools row drops its words where they no longer fit
      const column = inColumn();
      const tiny = app.clientWidth < 600;
      if (column !== hadColumn || tiny !== wasTiny) {
        hadColumn = column;
        wasTiny = tiny;
        renderAll();
      } else {
        layoutStage();
      }
      if (lensAt) lens.move(lensAt.x, lensAt.y);
      if (AUDIO) paintAll();
    });
    ro.observe(stage);
    const onNarrow = () => renderAll();
    K.narrowQuery().addEventListener('change', onNarrow);
    heard.push(() => K.narrowQuery().removeEventListener('change', onNarrow));
    // once a page: after a click on the stage the keyboard goes back to the pictures
    if (!document.documentElement.hasAttribute('data-pk-release')) {
      document.documentElement.setAttribute('data-pk-release', '');
      K.releaseAfterClick('.stage, .shell-tools, .film, .tgt-col');
    }
    // fetch the other pictures once the first are up, so switching views is instant
    const ahead = setTimeout(() => {
      for (const c of C) {
        for (const m of c.shots.concat(c.files)) {
          if (m.type !== 'image') continue;
          const im = new Image();
          im.decoding = 'async';
          im.src = m.src;
        }
      }
    }, 400);
    return {
      helpRows,
      refresh: () => renderAll(),
      pending() {
        if (sending && sendFail) setSending(false, 'This review is still waiting for your pick.');
      },
      stop() {
        clearTimeout(ahead);
        clearTimeout(seenTimer);
        // work in progress stays in this browser until it is sent
        if (sent) clearTimeout(saveTimer);
        else saveNow();
        over = true;
        endHold();
        teardownAudio();
        cancelAnimationFrame(AU.raf);
        ro.disconnect();
        mo.disconnect();
        for (const off of heard) off();
        for (const d of [cf, peek, noteSheet]) {
          if (d.open) d.close();
          d.remove();
        }
        for (const node of [tools, stageWrap, insp, sendBtn, unsent]) node.remove();
      },
      /** For checks and tests: the view as it is drawn, and its controls without the pointer. */
      hooks: () => ({
        state: () => 'pick', pick: () => S.pick, setPick: (key) => setPick(key, true), seen: () => ({ ...S.seen }), layout: () => effMode(), setLayout: (m) => setMode(m), setView: (v) => setView(v),
        showTarget: (shown) => { UI.target = Boolean(shown); renderAll(); }, judge: (open) => { UI.judge = Boolean(open); renderAll(); }, focus: (key) => setFocus(key), reason: (text) => { S.note = String(text).slice(0, L.reason); save(); },
        openSend: () => openConfirm(), sendPick: () => send(), sendingPick: () => sending, notes: () => noteList(),
        // the lens at the middle of a candidate's picture, as a held Z opens it
        lensOn(key) {
          keyHold = null;
          endHold();
          const p = showing().find((q) => q.it.key === key);
          if (!p) return false;
          const r = p.vp.getBoundingClientRect();
          keyHold = { p, x: r.left + r.width / 2, y: r.top + r.height / 2, touch: false, on: false };
          startLoupe(keyHold);
          return lens.isOpen();
        },
      }),
    };
  }

  // ====================================================================================================== the ending
  /**
   * After the send (and whenever a decided pick is opened again): who made what, with each candidate's picture, its
   * maker, its license in a few words and the judge's rank, the winner first in the heading; `fresh`: it has just been
   * sent, so the cards arrive one after the other. A tie that was handed back names no maker and shows no picture;
   * nor does a pick that was closed (the candidates changed), which says that the agent will ask again.
   */
  function ending(D, fresh) {
    const closed = D.state === 'closed';
    const tie = D.state === 'tie';
    const back = h('button', { class: 'btn btn-primary btn-lg', type: 'button', 'data-fk': 'back-home', on: { click: () => homeBtn && homeBtn.click() } }, 'Back to Home');
    let sound = null;
    /** A candidate that is a sound: a button that plays it (one at a time). */
    function soundThumb(c) {
      const btn = h('button', { class: 'play', type: 'button', 'aria-label': `Play ${c.label}` }, ic('play', 22));
      btn.addEventListener('click', () => {
        const mine = sound && sound.btn === btn;
        if (sound) {
          sound.a.pause();
          fill(sound.btn, ic('play', 22));
          sound = null;
        }
        if (mine) return;
        const a = new Audio(c.src);
        sound = { a, btn };
        fill(btn, ic('stop', 22));
        const end = () => {
          if (sound && sound.a === a) {
            fill(btn, ic('play', 22));
            sound = null;
          }
        };
        a.addEventListener('ended', end);
        a.addEventListener('error', end);
        const started = a.play();
        if (started && started.catch) started.catch(end);
      });
      return h('div', { class: 'pk-thumb pk-snd' }, btn, h('span', { text: 'Sound' }));
    }
    const card = (c, i) => h('li', { class: 'pk-card' + (c.win ? ' is-win' : ''), style: `--i:${i}`, 'data-l': c.l },
      !c.src ? null : c.type === 'audio' ? soundThumb(c) : crisp(h('img', { class: 'pk-thumb', alt: c.label, src: c.src, decoding: 'async', draggable: 'false' })),
      h('div', { class: 'pk-card-top' }, c.blind ? h('span', { class: 'pk-letter', text: c.l }) : null, h('b', { class: 'pk-who', text: c.label }), c.win ? h('span', { class: 'pill k-acc' }, ic('crown', 13), 'Winner') : null),
      h('p', { class: 'pk-judge', text: c.maker }),
      h('p', { class: 'pk-lic' + (c.clear ? '' : ' is-warn'), text: c.lic }),
      c.judge ? h('p', { class: 'pk-judge', text: c.judge }) : null,
      // a recipe run: its recipe in a few words, and its run in the Workshop
      c.recipe || c.run ? h('p', { class: 'pk-judge' }, c.recipe ? h('span', { title: 'Recipe', text: c.recipe }) : null, c.recipe && c.run ? ' · ' : null,
        c.run ? h('a', { class: 'pk-run', href: c.run.to, 'data-fk': 'pk-run-' + c.l, title: 'Open the run in the Workshop' }, c.run.label, ic('right', 12)) : null) : null,
      h('details', { class: 'pk-more' }, h('summary', { text: 'Details' }), h('p', null, h('code', { class: 'code', text: c.source })), c.note ? h('p', { text: c.note }) : null));
    const body = tie || closed
      ? h('section', { class: 'closing ' + (tie ? 'k-tie' : 'k-closed') },
        h('div', { class: 'closing-icon' }, ic(tie ? 'scale' : 'refresh', 28)),
        h('p', { class: 'eyebrow', text: D.eyebrow }),
        h('h1', { text: D.title }),
        h('p', { class: 'closing-lead', text: D.lead }),
        h('div', { class: 'closing-actions' }, back))
      : h('section', { class: 'closing k-win' },
        h('div', { class: 'closing-icon' + (D.winner.length > 2 ? ' is-word' : '') }, h('span', { class: 'closing-crown' }, ic('crown', 24)), D.winner),
        h('p', { class: 'eyebrow', text: D.eyebrow }),
        h('h1', { text: D.title }),
        h('p', { class: 'closing-lead', text: D.lead }),
        h('div', { class: 'closing-body' },
          D.warn ? h('div', { class: 'notice warn has-ic', role: 'status' }, ic('alert', 18), h('p', { text: D.warn })) : null,
          h('h2', { class: 'pk-h', text: 'Who made what' }),
          h('ol', { class: 'pk-grid' }, D.cards.map(card)),
          D.reason ? h('p', { class: 'pk-reason' }, h('b', { text: 'Your reason: ' }), D.reason) : null,
          h('div', { class: 'pk-foot' }, D.tally ? h('p', { class: 'pk-tally', text: D.tally }) : h('span', { class: 'grow' }), back)));
    const wrap = h('main', { class: 'shell-stage pk-end-stage' + (fresh ? ' is-fresh' : ''), tabindex: '-1', 'aria-label': tie || closed ? D.title : 'Who made what' }, X.el.line, h('div', { class: 'pk-end-col' }, body));
    shell.append(wrap);
    if (fresh) {
      X.say(tie ? 'Too close to call. Nothing was chosen.' : `${D.title}. ${D.lead}`);
      requestAnimationFrame(() => {
        const heading = body.querySelector('h1');
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      });
    }
    return {
      helpRows: () => [[['Esc'], 'Close a sheet']],
      refresh() {},
      stop() {
        if (sound) sound.a.pause();
        wrap.remove();
      },
      hooks: () => ({ state: () => D.state, cards: () => (tie || closed ? [] : D.cards.map((c) => ({ l: c.l, label: c.label, maker: c.maker, win: Boolean(c.win) }))) }),
    };
  }

  show(X.S.data, false);
  return {
    mark: () => null,
    first: () => null,
    /** The shell draws these; it asks on every draw, so a view also learns here that Home went off or came back. */
    pills() {
      if (wasFrozen !== X.frozen()) {
        wasFrozen = X.frozen();
        queueMicrotask(() => V && V.refresh());
      }
      return pills;
    },
    main: () => null,
    act() {},
    panel: () => null,
    key: () => false,
    keys: [],
    /** A poll's view: another review of the aspect, or its ending, takes the view's place; else nothing moves. */
    apply(prev, next) {
      if (keyOf(next) !== shown) show(next, false);
      else V?.pending?.();
    },
    hooks: () => (V ? V.hooks() : {}),
  };
};
