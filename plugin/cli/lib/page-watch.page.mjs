// The page-watch probes, functions whose text ships into the page: page-watch.mts sends audioProbe, padStub,
// targetProbe and glProbe as init scripts from their toString() (AUDIO_PROBE_SCRIPT, PAD_INIT_SCRIPT,
// TARGET_PROBE_SCRIPT, GL_PROBE_SCRIPT) and passes padInfo, legibilityProbe, uiSystemProbe and the three readers
// below to page.evaluate, which ships their toString() too. Node strips a .mts file's types by blanking them with
// spaces, so a typed function would ship the gaps: these stay JavaScript, typed by page-watch.page.d.mts beside them
// and checked by tsconfig.page.json as page code. Each function's text is the one page-watch.mts shipped before they
// moved here, byte for byte: a reader's inner lines keep the indentation they had inside its page.evaluate call.

/**
 * In-page audio probe (installed before any game script). Keeps the plain counters (contexts, soundStarts,
 * mediaPlays) and adds per-file detail: an ArrayBuffer fetched or loaded by XHR is tagged with its URL, the tag
 * follows slice() and decodeAudioData() into the AudioBuffer, and AudioBufferSourceNode.start() and
 * HTMLMediaElement.play() record the URL they play. Music is a looping source, one of 20 s or more, or a file named
 * like music (music, bgm, theme, soundtrack, song, track), or the game's own `<html data-music>` signal (synthesized
 * music: "playing" starts it, "ducked" or "paused" pauses it, "stopped" ends it).
 * Self-contained: it is stringified into the page, so it must not use anything from this module.
 */
export function audioProbe() {
  if (window.__pixelriverAudio) return;
  const t0 = performance.now();
  const now = () => Math.round(performance.now() - t0);
  const MUSIC_NAME = /music|bgm|theme|soundtrack|song|track/i;
  const stats = {
    contexts: 0, soundStarts: 0, mediaPlays: 0,
    bufferStarts: 0, untrackedBufferStarts: 0, synthStarts: 0, sfxStarts: 0,
    firstGestureMs: null, contextsBeforeGesture: 0, resumeCalls: 0, suspendCalls: 0,
    decoded: {}, byUrl: {},
    music: { starts: 0, firstMs: null, firstAfterGestureMs: null, mediaBefore: 0, mediaAfter: 0, bufferBefore: 0, bufferAfter: 0, signalBefore: 0, signalAfter: 0, pauses: 0, resumes: 0, pending: false },
  };
  Object.defineProperty(window, '__pixelriverAudio', { value: stats, enumerable: false, configurable: true });
  // the state of each AudioContext the page made ("running", "suspended", "closed"), read after a visibility step
  const contextList = [];
  Object.defineProperty(stats, 'contextStates', { enumerable: true, get: () => contextList.map((c) => c.state) });
  // Visibility handlers ask the audio thread to suspend or resume asynchronously.
  // Observe just those calls, never a resume waiting for the game's first gesture.
  const transitions = new Set();
  let changingTab = false;
  window.addEventListener('visibilitychange', () => {
    changingTab = true;
    queueMicrotask(() => { changingTab = false; });
  }, true);
  const transition = (result) => {
    if (changingTab && stats.firstGestureMs !== null) {
      transitions.add(result);
      const done = () => transitions.delete(result);
      result.then(done, done);
    }
    return result;
  };
  Object.defineProperty(stats, 'tabAudioReady', { value: () => Promise.allSettled([...transitions]) });
  const tags = new WeakMap();
  const xhrUrls = new WeakMap();
  const objectUrls = new Map();
  const musicNodes = new WeakSet();
  const abs = (u) => {
    try {
      return new URL(String(u), location.href).href;
    } catch (e) {
      return String(u);
    }
  };
  const onGesture = () => {
    if (stats.firstGestureMs === null) stats.firstGestureMs = now();
  };
  for (const type of ['pointerdown', 'mousedown', 'touchend', 'keydown']) window.addEventListener(type, onGesture, { capture: true, passive: true });
  const fileName = (url) => String(url || '').split('?')[0].split('#')[0].split('/').pop();
  const isMusic = (url, loop, duration) => Boolean(loop) || (Number(duration) || 0) >= 20 || (url ? MUSIC_NAME.test(fileName(url)) : false);
  const pauseEdge = () => {
    if (stats.music.starts > 0) {
      stats.music.pauses += 1;
      stats.music.pending = true;
    }
  };
  const resumeEdge = () => {
    if (stats.music.pending) {
      stats.music.resumes += 1;
      stats.music.pending = false;
    }
  };
  const record = (via, url, loop, duration) => {
    const t = now();
    const before = stats.firstGestureMs === null;
    const music = isMusic(url, loop, duration);
    if (url) {
      const r = stats.byUrl[url] || (stats.byUrl[url] = { starts: 0, music: false, via, firstMs: t, beforeGesture: 0, afterGesture: 0 });
      r.starts += 1;
      r.music = r.music || music;
      if (before) r.beforeGesture += 1;
      else r.afterGesture += 1;
    }
    if (music) {
      const m = stats.music;
      m.starts += 1;
      if (m.firstMs === null) m.firstMs = t;
      if (!before && m.firstAfterGestureMs === null) m.firstAfterGestureMs = t;
      m[`${via}${before ? 'Before' : 'After'}`] += 1;
      resumeEdge();
    } else stats.sfxStarts += 1;
    return music;
  };
  try {
    if (window.Response && Response.prototype.arrayBuffer) {
      const arrayBuffer = Response.prototype.arrayBuffer;
      Response.prototype.arrayBuffer = function () {
        const url = this.url;
        return arrayBuffer.call(this).then((buf) => {
          if (url && buf) tags.set(buf, url);
          return buf;
        });
      };
    }
    if (window.Response && Response.prototype.blob) {
      const blob = Response.prototype.blob;
      Response.prototype.blob = function () {
        const url = this.url;
        return blob.call(this).then((b) => {
          if (url && b) tags.set(b, url);
          return b;
        });
      };
    }
    if (window.URL && URL.createObjectURL) {
      const create = URL.createObjectURL;
      URL.createObjectURL = function (obj) {
        const out = create.apply(this, arguments);
        const url = obj && typeof obj === 'object' ? tags.get(obj) : undefined;
        if (url && objectUrls.size < 2000) objectUrls.set(out, url);
        return out;
      };
    }
  } catch (e) {}
  try {
    const XHR = window.XMLHttpRequest;
    if (XHR) {
      const open = XHR.prototype.open;
      XHR.prototype.open = function (method, url) {
        try {
          xhrUrls.set(this, abs(url));
        } catch (e) {}
        return open.apply(this, arguments);
      };
      const desc = Object.getOwnPropertyDescriptor(XHR.prototype, 'response');
      if (desc && desc.get) {
        Object.defineProperty(XHR.prototype, 'response', {
          configurable: true,
          enumerable: desc.enumerable,
          get() {
            const r = desc.get.call(this);
            if ((r instanceof ArrayBuffer || (window.Blob && r instanceof Blob)) && !tags.has(r)) {
              const u = xhrUrls.get(this);
              if (u) tags.set(r, u);
            }
            return r;
          },
        });
      }
    }
  } catch (e) {}
  try {
    const slice = ArrayBuffer.prototype.slice;
    ArrayBuffer.prototype.slice = function () {
      const out = slice.apply(this, arguments);
      const u = tags.get(this);
      if (u) tags.set(out, u);
      return out;
    };
  } catch (e) {}
  for (const name of ['AudioContext', 'webkitAudioContext']) {
    const Orig = window[name];
    if (typeof Orig !== 'function') continue;
    try {
      const proto = Orig.prototype;
      if (typeof proto.resume === 'function' && !proto.resume.__pixelriver) {
        const resume = proto.resume;
        proto.resume = function () {
          stats.resumeCalls += 1;
          resumeEdge();
          return transition(resume.apply(this, arguments));
        };
        proto.resume.__pixelriver = true;
      }
      if (typeof proto.suspend === 'function' && !proto.suspend.__pixelriver) {
        const suspend = proto.suspend;
        proto.suspend = function () {
          stats.suspendCalls += 1;
          pauseEdge();
          return transition(suspend.apply(this, arguments));
        };
        proto.suspend.__pixelriver = true;
      }
      const Wrapped = class extends Orig {
        constructor(...args) {
          super(...args);
          stats.contexts += 1;
          if (contextList.length < 16) contextList.push(this);
          if (stats.firstGestureMs === null) stats.contextsBeforeGesture += 1;
        }
      };
      Object.defineProperty(Wrapped, 'name', { value: name });
      // the mix probe makes its own context (to hear <audio>/<video> beside the game) from the unwrapped class, so the
      // game's context counts stay the game's
      Object.defineProperty(Wrapped, '__pixelriverOrig', { value: Orig });
      window[name] = Wrapped;
    } catch (e) {}
  }
  try {
    const Base = window.BaseAudioContext || window.AudioContext;
    if (Base && Base.prototype && typeof Base.prototype.decodeAudioData === 'function') {
      const decode = Base.prototype.decodeAudioData;
      Base.prototype.decodeAudioData = function (buf, ok, fail) {
        const url = (buf && tags.get(buf)) || null;
        const key = url || '(untracked)';
        const rec = stats.decoded[key] || (stats.decoded[key] = { ok: 0, failed: 0 });
        let counted = false;
        const done = (b) => {
          if (counted) return;
          counted = true;
          rec.ok += 1;
          if (b && url) tags.set(b, url);
        };
        const failed = () => {
          if (counted) return;
          counted = true;
          rec.failed += 1;
        };
        const okW = typeof ok === 'function' ? function (b) { done(b); return ok.apply(this, arguments); } : ok;
        const failW = typeof fail === 'function' ? function () { failed(); return fail.apply(this, arguments); } : fail;
        const p = decode.call(this, buf, okW, failW);
        if (p && typeof p.then === 'function') p.then(done, failed);
        return p;
      };
    }
  } catch (e) {}
  try {
    const ABS = window.AudioBufferSourceNode;
    if (ABS && ABS.prototype && typeof ABS.prototype.start === 'function') {
      const start = ABS.prototype.start;
      const stop = ABS.prototype.stop;
      const bufDesc = Object.getOwnPropertyDescriptor(ABS.prototype, 'buffer');
      ABS.prototype.start = function () {
        stats.soundStarts += 1;
        stats.bufferStarts += 1;
        let url = null;
        let duration = 0;
        let loop = false;
        try {
          const b = bufDesc && bufDesc.get ? bufDesc.get.call(this) : this.buffer;
          url = (b && tags.get(b)) || null;
          duration = b ? b.duration : 0;
          loop = Boolean(this.loop);
        } catch (e) {}
        if (!url) stats.untrackedBufferStarts += 1;
        if (record('buffer', url, loop, duration)) musicNodes.add(this);
        return start.apply(this, arguments);
      };
      if (typeof stop === 'function') {
        ABS.prototype.stop = function () {
          if (musicNodes.has(this)) {
            musicNodes.delete(this);
            pauseEdge();
          }
          return stop.apply(this, arguments);
        };
      }
    }
    const Osc = window.OscillatorNode;
    if (Osc && Osc.prototype && typeof Osc.prototype.start === 'function') {
      const start = Osc.prototype.start;
      Osc.prototype.start = function () {
        stats.soundStarts += 1;
        stats.synthStarts += 1;
        return start.apply(this, arguments);
      };
    }
  } catch (e) {}
  // The game's own music signal, <html data-music="playing|ducked|stopped"> (the PixelRiver starters set it): synthesized music
  // has no file or long buffer to recognise. "playing" is a music start; "ducked" or "paused" after it is a pause;
  // "stopped" is an end (game over, a scene with no music), not a pause, so it asks for no resume.
  try {
    let lastSignal = null;
    const onSignal = () => {
      const el = document.documentElement;
      const v = el ? el.getAttribute('data-music') : null;
      if (v === lastSignal) return;
      const was = lastSignal;
      lastSignal = v;
      if (v === 'playing') record('signal', null, true, 0);
      else if (was === 'playing' && (v === 'ducked' || v === 'paused')) pauseEdge();
    };
    const observe = () => {
      if (!document.documentElement) return;
      onSignal();
      new MutationObserver(onSignal).observe(document.documentElement, { attributes: true, attributeFilter: ['data-music'] });
    };
    if (document.documentElement) observe();
    else document.addEventListener('readystatechange', observe, { once: true });
  } catch (e) {}
  try {
    if (window.HTMLMediaElement) {
      const play = HTMLMediaElement.prototype.play;
      const pause = HTMLMediaElement.prototype.pause;
      const urlOf = (el) => {
        const u = el.currentSrc || el.src || null;
        return u && objectUrls.has(u) ? objectUrls.get(u) : u;
      };
      HTMLMediaElement.prototype.play = function () {
        stats.soundStarts += 1;
        stats.mediaPlays += 1;
        record('media', urlOf(this), this.loop, Number.isFinite(this.duration) ? this.duration : 0);
        return play.apply(this, arguments);
      };
      HTMLMediaElement.prototype.pause = function () {
        if (!this.paused && isMusic(urlOf(this), this.loop, Number.isFinite(this.duration) ? this.duration : 0)) pauseEdge();
        return pause.apply(this, arguments);
      };
    }
  } catch (e) {}
}

/**
 * In-page stub gamepad (installed before any game script when a run has a pad step): navigator.getGamepads() returns
 * one standard-mapping pad (17 buttons, 4 axes) once it is connected, and `gamepadconnected` / `gamepaddisconnected`
 * fire on window as a real pad's would. window.__pixelriverPad.set({ buttons: { index: value }, axes, release, disconnect })
 * changes it (connecting it on first use) and then calls the game's own `window.__gameInput.pollPad()` when it has
 * one; window.__pixelriverPad.frames(n) resolves after n animation frames (the game's rAF pad reader runs in them).
 * Held buttons and the stick stay set across frames and ticks until a release; a `set` after a disconnect plugs it back
 * in (gamepadconnected) with what that set holds, as a pad reconnecting with a button down would. Each `set` returns
 * the pad as the page sees it, never a device id: { connected, pressed, axes, pads (connected count), mapping,
 * pageFocus (document.hasFocus()), emulated: true }. Self-contained: it is stringified into the page.
 */
export function padStub() {
  if (window.__pixelriverPad) return;
  const NAMES = ['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'select', 'start', 'ls', 'rs', 'up', 'down', 'left', 'right', 'home'];
  const buttons = new Array(17).fill(0);
  const axes = [0, 0, 0, 0];
  let connected = false;
  let timestamp = 0;
  const snapshot = () => ({
    id: 'Standard Gamepad (STANDARD GAMEPAD Vendor: 0000 Product: 0000)',
    index: 0,
    connected,
    mapping: 'standard',
    timestamp,
    axes: axes.slice(),
    buttons: buttons.map((v) => ({ pressed: v > 0.5, touched: v > 0, value: v })),
    vibrationActuator: null,
  });
  const list = function getGamepads() {
    return [connected ? snapshot() : null, null, null, null];
  };
  try {
    Object.defineProperty(Navigator.prototype, 'getGamepads', { configurable: true, writable: true, value: list });
  } catch (e) {}
  const fire = (type) => {
    const ev = new Event(type);
    Object.defineProperty(ev, 'gamepad', { value: snapshot() });
    window.dispatchEvent(ev);
  };
  const read = () => ({
    connected,
    pressed: NAMES.filter((n, i) => buttons[i] > 0.5),
    axes: axes.slice(0, 2),
    pads: connected ? 1 : 0,
    mapping: 'standard',
    pageFocus: typeof document !== 'undefined' && typeof document.hasFocus === 'function' ? document.hasFocus() : null,
    emulated: true,
  });
  const api = {
    set(next) {
      next = next || {};
      if (next.disconnect) {
        if (connected) {
          buttons.fill(0);
          axes.fill(0);
          connected = false;
          timestamp = performance.now();
          fire('gamepaddisconnected');
        }
        return read();
      }
      if (next.release) {
        buttons.fill(0);
        axes.fill(0);
      }
      for (const [i, v] of Object.entries(next.buttons || {})) buttons[Number(i)] = Number(v) || 0;
      (next.axes || []).forEach((v, i) => {
        axes[i] = Number(v) || 0;
      });
      timestamp = performance.now();
      if (!connected) {
        connected = true;
        fire('gamepadconnected');
      }
      try {
        const gi = window.__gameInput;
        if (gi && typeof gi.pollPad === 'function') gi.pollPad();
      } catch (e) {}
      return read();
    },
    read,
    frames(n) {
      return new Promise((resolve) => {
        let k = 0;
        const step = () => {
          k += 1;
          if (k >= n) resolve(true);
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
    },
  };
  Object.defineProperty(window, '__pixelriverPad', { value: api, enumerable: false, configurable: true });
}

/**
 * In the page: what a playtest report records about gamepads, never a device id: page focus and visibility, the
 * connected pad count, each connected pad's mapping ("standard", or "none" when the browser maps it its own way), and
 * whether the pad is PixelRiver's emulated stub (window.__pixelriverPad). Self-contained: it runs in the page.
 */
export function padInfo() {
  let list = [];
  try {
    list = navigator.getGamepads ? [...navigator.getGamepads()] : [];
  } catch (e) {
    list = [];
  }
  const pads = list.filter((p) => p && p.connected);
  return {
    pageFocus: typeof document.hasFocus === 'function' ? document.hasFocus() : null,
    visibility: document.visibilityState,
    pads: pads.length,
    mappings: pads.map((p) => p.mapping || 'none'),
    emulated: Boolean(window.__pixelriverPad),
  };
}

/**
 * In the page (readAudioStats): a copy of the audio probe's counters, the game's named code-made sounds
 * (window.__gameSounds, window.__gameSfx), the mix probe's reading and its sound log; null with neither counters nor
 * named sounds.
 */
export const audioStatsProbe = () => {
      const a = window.__pixelriverAudio ? JSON.parse(JSON.stringify(window.__pixelriverAudio)) : null;
      let named = null;
      try {
        const list = Array.isArray(window.__gameSounds) ? window.__gameSounds.filter((s) => typeof s === 'string').slice(0, 500) : null;
        const raw = window.__gameSfx && typeof window.__gameSfx === 'object' ? window.__gameSfx : null;
        if (list || raw) {
          const counts = {};
          if (raw) for (const [k, v] of Object.entries(raw).slice(0, 500)) if (typeof v === 'number' && Number.isFinite(v)) counts[k] = v;
          named = { sounds: list, counts };
        }
      } catch (e) {
        named = null;
      }
      // the mix probe's reading and the named sounds' start times (mix-probe.mjs), kept apart from the counters
      const mix = window.__pixelriverMix ? JSON.parse(JSON.stringify(window.__pixelriverMix)) : null;
      const sounds = Array.isArray(window.__pixelriverSoundLog) ? JSON.parse(JSON.stringify(window.__pixelriverSoundLog)) : null;
      if (!a && !named) return null;
      return { ...(a ?? {}), ...(named ? { named } : {}), ...(mix ? { mix } : {}), ...(sounds ? { soundLog: sounds } : {}) };
    };

/**
 * Init script: remember the elements that get a click, pointer, mouse or touch listener, so the legibility probe can
 * count a plain div with a pointerdown handler as a tap target. Self-contained (stringified into the page).
 */
export function targetProbe() {
  if (window.__pixelriverTargets) return;
  const tagged = new WeakSet();
  const TYPES = new Set(['click', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend']);
  Object.defineProperty(window, '__pixelriverTargets', { value: { has: (el) => tagged.has(el) }, enumerable: false, configurable: true });
  try {
    const add = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (type) {
      try {
        if (TYPES.has(type) && typeof Element !== 'undefined' && this instanceof Element) tagged.add(this);
      } catch (e) {}
      return add.apply(this, arguments);
    };
  } catch (e) {}
}

/**
 * In-page legibility reading: the smallest visible DOM text (computed font-size times the CSS scale of its box, from
 * transforms, zoom and the page scale of a phone page without a viewport meta tag) and the smallest visible tap target
 * (buttons, links, roles, form fields, [onclick], [tabindex], and elements with a click, pointer or touch listener),
 * in CSS px on screen. Visually hidden (sr-only, clipped, inside a collapsed panel) elements and links inside running
 * text are skipped. Text drawn on a canvas cannot be read: `canvas` says one covers part of the screen.
 */
export const legibilityProbe = function legibilityProbe({ minText, minTarget }) {
  const vv = window.visualViewport;
  const pageScale = vv && vv.scale > 0 ? vv.scale : 1;
  const W = innerWidth;
  const H = innerHeight;
  const round = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
  const desc = (e) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${typeof e.className === 'string' && e.className.trim() ? `.${e.className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''}`;
  const onScreen = (r) => r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < W && r.top < H;
  const opacity = new Map();
  const opacityOf = (el) => {
    if (!el || el.nodeType !== 1) return 1;
    if (opacity.has(el)) return opacity.get(el);
    const o = Number(getComputedStyle(el).opacity) * opacityOf(el.parentElement);
    opacity.set(el, o);
    return o;
  };
  // Clipped out of sight: the sr-only pattern (`clip` to a pixel or less, `clip-path: inset(50%)`) or a box that hides
  // its overflow collapsed to a pixel or less (a 1x1 sr-only box, a closed slide-down panel). Overflow clips only what
  // has that box in its containing-block chain: an absolute or fixed descendant placed by a box further out escapes it.
  // <html> and <body> are skipped (their overflow belongs to the viewport).
  const boxes = new Map();
  const boxOf = (el) => {
    if (boxes.has(el)) return boxes.get(el);
    const cs = getComputedStyle(el);
    let hide = false;
    const rect = /^rect\(([^)]*)\)$/.exec(cs.clip || '');
    if (rect && /^(absolute|fixed)$/.test(cs.position)) {
      const [t, r, b, l] = rect[1].split(/[\s,]+/).map((v) => (v === 'auto' ? null : parseFloat(v)));
      hide = (r !== null && l !== null && r - l <= 1) || (b !== null && t !== null && b - t <= 1);
    }
    const inset = /^inset\(\s*([\d.]+)%/.exec(cs.clipPath || '');
    if (inset && parseFloat(inset[1]) >= 50) hide = true;
    let collapse = false;
    if (el !== document.documentElement && el !== document.body && !/^(inline|contents)$/.test(cs.display) && (cs.overflowX !== 'visible' || cs.overflowY !== 'visible')) {
      const r = el.getBoundingClientRect();
      collapse = (cs.overflowX !== 'visible' && r.width <= 1) || (cs.overflowY !== 'visible' && r.height <= 1);
    }
    const holdsFixed = cs.transform !== 'none' || cs.perspective !== 'none' || cs.filter !== 'none' || /paint|layout|strict|content/.test(cs.contain || '');
    const b = { hide, collapse, position: cs.position, holdsAbsolute: cs.position !== 'static' || holdsFixed, holdsFixed };
    boxes.set(el, b);
    return b;
  };
  const clippedAway = (el) => {
    let escaping = null; // 'absolute' | 'fixed' until the walk reaches the box that places it
    for (let a = el; a && a.nodeType === 1; a = a.parentElement) {
      const b = boxOf(a);
      if (a !== el && escaping && (escaping === 'absolute' ? b.holdsAbsolute : b.holdsFixed)) escaping = null;
      if (b.hide || (b.collapse && !escaping)) return true;
      if (b.position === 'fixed') escaping = 'fixed';
      else if (b.position === 'absolute' && escaping !== 'fixed') escaping = 'absolute';
    }
    return false;
  };
  const shown = (el) => {
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.visibility !== 'collapse' && opacityOf(el) >= 0.05 && !clippedAway(el);
  };
  // The CSS scale of an element's text up to the screen: the vertical scale of each transform and `scale` up the
  // ancestor chain (transforms skip inline boxes; a rotation is no scale), times the effective CSS zoom.
  const scaleOf = (el) => {
    // SVG text: its user units are scaled by the viewBox and transforms up to the screen
    if (typeof SVGElement !== 'undefined' && el instanceof SVGElement && typeof /** @type {SVGGraphicsElement} */ (el).getScreenCTM === 'function') {
      const m = /** @type {SVGGraphicsElement} */ (el).getScreenCTM();
      if (m) return Math.hypot(m.c, m.d) || 1;
    }
    const zoomed = typeof el.currentCSSZoom === 'number';
    let s = zoomed ? el.currentCSSZoom || 1 : 1;
    for (let a = el; a && a.nodeType === 1; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (!zoomed) {
        const z = parseFloat(cs.zoom);
        if (z > 0) s *= z;
      }
      if (/^(inline|contents)$/.test(cs.display)) continue;
      if (cs.transform && cs.transform !== 'none') {
        try {
          const m = new DOMMatrix(cs.transform);
          s *= Math.hypot(m.c, m.d) || 1;
        } catch (e) {}
      }
      if (cs.scale && cs.scale !== 'none') {
        const p = cs.scale.split(/\s+/).map(parseFloat);
        const y = p.length > 1 ? p[1] : p[0];
        if (Number.isFinite(y) && y !== 0) s *= Math.abs(y);
      }
    }
    return s;
  };
  const root = document.body || document.documentElement;
  const text = { count: 0, under: 0, min: null };
  if (root) {
    const SKIP = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TITLE|OPTION)$/;
    const seen = new Set();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let visited = 0;
    for (let n = walker.nextNode(); n && visited < 5000; n = walker.nextNode()) {
      visited += 1;
      const s = n.nodeValue.replace(/\s+/g, ' ').trim();
      const el = n.parentElement;
      if (!s || !el || seen.has(el) || SKIP.test(el.tagName)) continue;
      seen.add(el);
      const range = document.createRange();
      range.selectNodeContents(n);
      if (!onScreen(range.getBoundingClientRect()) || !shown(el)) continue;
      const cs = getComputedStyle(el);
      if (/rgba\([^)]*,\s*0\)$/.test(cs.color)) continue;
      const css = parseFloat(cs.fontSize) || 0;
      if (!css) continue;
      const px = css * scaleOf(el) * pageScale;
      text.count += 1;
      if (px < minText) text.under += 1;
      if (!text.min || px < text.min.px) text.min = { px: round(px), cssPx: round(css), scale: round(px / css, 3), text: s.slice(0, 40), el: desc(el) };
    }
  }
  const targets = { count: 0, under: 0, min: null };
  if (root) {
    const SEL = 'button, a[href], [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=radio], [role=switch], [role=slider], input:not([type=hidden]), select, textarea, summary, label[for], [onclick], [tabindex]:not([tabindex="-1"])';
    const NATIVE = 'button, a[href], [role=button], [role=link], label, summary, select';
    const cands = new Set(root.querySelectorAll(SEL));
    const tagged = window.__pixelriverTargets;
    const all = root.getElementsByTagName('*');
    for (let i = 0; i < all.length && i < 5000; i++) {
      const e = /** @type {HTMLElement} */ (all[i]);
      if ((tagged && tagged.has(e)) || typeof e.onclick === 'function' || typeof e.onpointerdown === 'function' || typeof e.onmousedown === 'function' || typeof e.ontouchstart === 'function') cands.add(e);
    }
    // a link inside running text (WCAG 2.5.8 exempts inline targets: the sentence's line height sets their size)
    const inSentence = (e) => getComputedStyle(e).display === 'inline' && Boolean(e.parentElement) && [...e.parentElement.childNodes].some((n) => n !== e && n.nodeType === 3 && n.nodeValue.trim() !== '');
    for (const e of cands) {
      if (/^(CANVAS|HTML|BODY|VIDEO)$/.test(e.tagName)) continue;
      // inside a button or link, the tap area is that button or link
      if (e.parentElement && e.parentElement.closest(NATIVE)) continue;
      if (inSentence(e)) continue;
      const r = e.getBoundingClientRect();
      if (!onScreen(r) || !shown(e)) continue;
      if (getComputedStyle(e).pointerEvents === 'none' || /** @type {HTMLButtonElement} */ (e).disabled === true) continue;
      if (r.width >= W * 0.9 && r.height >= H * 0.9) continue;
      const w = r.width * pageScale;
      const h = r.height * pageScale;
      const px = Math.min(w, h);
      targets.count += 1;
      if (px < minTarget) targets.under += 1;
      if (!targets.min || px < targets.min.px) {
        const label = e.getAttribute('aria-label') || /** @type {HTMLElement} */ (e).innerText || (typeof /** @type {HTMLInputElement} */ (e).value === 'string' ? /** @type {HTMLInputElement} */ (e).value : '') || /** @type {HTMLElement} */ (e).title || '';
        targets.min = { px: round(px), width: Math.round(w), height: Math.round(h), el: desc(e), text: String(label).replace(/\s+/g, ' ').trim().slice(0, 30) };
      }
    }
  }
  let canvas = false;
  for (const c of document.querySelectorAll('canvas')) {
    const r = c.getBoundingClientRect();
    if (onScreen(r) && r.width * r.height >= W * H * 0.1 && shown(c)) {
      canvas = true;
      break;
    }
  }
  return { width: Math.round(W * pageScale), height: Math.round(H * pageScale), pageScale: round(pageScale, 3), text, targets, canvas };
};

/**
 * In-page UI-system reading of the screen as it is now. Self-contained (stringified into the page).
 * - `sizes`, `families`: the computed font-size (CSS px, to 0.1) and first font family of text a player sees. Text
 *   with no letter or digit (an arrow, a heart) is an icon, and SVG text is sized in its own units: neither counts.
 * - `buttons`: the (radius, border, fill) of each visible `button`, `[data-action]` and `[role="button"]`, with `cls`
 *   (its classes without the state ones, sorted) and `state`: true when it is hovered, focused, pressed, disabled,
 *   selected (an aria attribute, a data attribute or a class such as is-selected) or running an animation of its
 *   fill, border or radius. mergeUiSystem decides which of those count. A button in the middle of a transition
 *   is between two looks and is not read.
 * - `panels`: the radius of the nearest box with a fill or a border around each visible heading or button. A box
 *   that covers the screen is a screen or a backdrop, not a panel.
 * - `motion`: each transition (property, time) and animation (name, time, whether it loops, the properties its
 *   keyframes set) on a rendered element or its ::before / ::after.
 * Nothing under an element marked `data-playfield` is read: a board, a hand of cards or a keyboard of letter keys
 * built from DOM elements is the game, not its menus and chrome.
 * Every entry is { v or what, el, n }: one per distinct value, with the first element that showed it.
 */
export const uiSystemProbe = function uiSystemProbe({ maxElements }) {
  const W = innerWidth;
  const H = innerHeight;
  const out = { sizes: [], families: [], buttons: [], panels: [], motion: [], truncated: false };
  const root = document.body || document.documentElement;
  if (!root) return out;
  const FIELD = '[data-playfield]';
  if (root.closest(FIELD)) return out;
  const round = (n) => Math.round(n * 10) / 10;
  const desc = (e) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${typeof e.className === 'string' && e.className.trim() ? `.${e.className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''}`;
  const onScreen = (r) => r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < W && r.top < H;
  const fullScreen = (r) => r.width >= W * 0.9 && r.height >= H * 0.9;
  const styles = new Map();
  const styleOf = (el) => {
    let cs = styles.get(el);
    if (!cs) styles.set(el, (cs = getComputedStyle(el)));
    return cs;
  };
  // the alpha of a computed colour: rgba(r, g, b, a), or the "/ a" of color(), oklch() and the like
  const alphaOf = (c) => {
    const s = String(c || '').trim();
    if (!s || s === 'transparent') return 0;
    const slash = /\/\s*([\d.]+%?)\s*\)$/.exec(s);
    if (slash) return slash[1].endsWith('%') ? parseFloat(slash[1]) / 100 : parseFloat(slash[1]);
    const legacy = /^(?:rgba|hsla)\(([^)]*)\)$/.exec(s);
    if (legacy) {
      const p = legacy[1].split(',');
      if (p.length === 4) return parseFloat(p[3]);
    }
    return 1;
  };
  // Rendered where a player can see it: no display: none, opacity under 0.05, clip-path: inset(50%) or box clipped
  // to a pixel (the sr-only pattern, a closed panel) on the element or above it.
  const chains = new Map();
  const chain = (el) => {
    if (!el || el.nodeType !== 1) return true;
    if (chains.has(el)) return chains.get(el);
    const cs = styleOf(el);
    let ok = cs.display !== 'none' && Number(cs.opacity) >= 0.05;
    if (ok && el !== document.documentElement && el !== document.body) {
      const inset = /^inset\(\s*([\d.]+)%/.exec(cs.clipPath || '');
      if (inset && parseFloat(inset[1]) >= 50) ok = false;
      const clips = cs.overflowX !== 'visible' || cs.overflowY !== 'visible' || /^rect\(/.test(cs.clip || '');
      if (ok && clips && !/^(inline|contents)$/.test(cs.display)) {
        const r = el.getBoundingClientRect();
        if (r.width <= 1 || r.height <= 1) ok = false;
      }
    }
    ok = ok && chain(el.parentElement);
    chains.set(el, ok);
    return ok;
  };
  const seen = (el) => styleOf(el).visibility === 'visible' && chain(el);
  const bump = (map, key, make) => {
    const e = map.get(key);
    if (e) e.n += 1;
    else map.set(key, { ...make(), n: 1 });
  };
  const label = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 30);

  // --- text: sizes and families
  const sizes = new Map();
  const families = new Map();
  const SKIP = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TITLE|OPTION)$/;
  const WORD = /[\p{L}\p{N}]/u;
  const texts = new Set();
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let visited = 0;
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    visited += 1;
    if (visited > maxElements) {
      out.truncated = true;
      break;
    }
    const el = n.parentElement;
    if (!el || texts.has(el) || SKIP.test(el.tagName) || !WORD.test(n.nodeValue) || el.closest(FIELD)) continue;
    if (typeof SVGElement !== 'undefined' && el instanceof SVGElement) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    if (!onScreen(range.getBoundingClientRect()) || !seen(el)) continue;
    texts.add(el);
    const cs = styleOf(el);
    if (alphaOf(cs.color) === 0) continue;
    const px = round(parseFloat(cs.fontSize));
    if (!(px > 0)) continue;
    bump(sizes, px, () => ({ v: px, el: desc(el), text: label(n.nodeValue) }));
    const family = String(cs.fontFamily).split(',')[0].trim().replace(/^["']|["']$/g, '');
    if (family) bump(families, family.toLowerCase(), () => ({ v: family, el: desc(el), text: label(n.nodeValue) }));
  }

  // the properties each @keyframes rule sets, and the rules that set a fill, a border or a radius
  let frames = null;
  const lookFrames = new Set();
  const framesOf = (name) => {
    if (!frames) {
      frames = new Map();
      const visit = (rules) => {
        for (const rule of rules) {
          if (typeof CSSKeyframesRule !== 'undefined' && rule instanceof CSSKeyframesRule) {
            const props = new Set();
            for (const kf of /** @type {Iterable<CSSKeyframeRule>} */ (rule.cssRules)) for (let i = 0; i < kf.style.length; i++) props.add(kf.style[i]);
            frames.set(rule.name, [...props].slice(0, 60));
            if ([...props].some((p) => /^(background|border)/.test(p))) lookFrames.add(rule.name);
          } else if (rule.styleSheet) {
            try {
              visit(rule.styleSheet.cssRules);
            } catch (e) {}
          } else if (rule.cssRules) {
            visit(rule.cssRules);
          }
        }
      };
      // a style sheet from another origin does not show its rules: its keyframes' properties stay unknown
      for (const sheet of [...document.styleSheets, ...(document.adoptedStyleSheets || [])]) {
        try {
          visit(sheet.cssRules);
        } catch (e) {}
      }
    }
    return frames.get(name) || [];
  };

  // --- boxes: the look of a button, the radius of a panel
  // the four corners as the page declares them (one value when they agree): the same recipe on a tall and a short
  // box is one radius
  const radiusOf = (cs) => {
    const c = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius].map((v) => {
      const s = String(v).trim();
      if (!/^[\d.]+px$/.test(s)) return s;
      const px = parseFloat(s);
      return px === 0 ? '0' : `${round(px)}px`;
    });
    return c.every((v) => v === c[0]) ? c[0] : c.join(' ');
  };
  const borderOf = (cs) => {
    const sides = ['Top', 'Right', 'Bottom', 'Left'].map((s) => {
      const w = parseFloat(cs[`border${s}Width`]) || 0;
      const style = cs[`border${s}Style`];
      const color = cs[`border${s}Color`];
      return w > 0 && style !== 'none' && style !== 'hidden' && alphaOf(color) > 0 ? `${round(w)}px ${style} ${color}` : 'none';
    });
    return sides.every((v) => v === sides[0]) ? sides[0] : sides.join(' / ');
  };
  const fillOf = (cs) => (cs.backgroundImage && cs.backgroundImage !== 'none' ? cs.backgroundImage.replace(/\s+/g, ' ').slice(0, 80) : alphaOf(cs.backgroundColor) > 0 ? cs.backgroundColor : 'none');
  const BUTTON = 'button, [data-action], [role="button"]';
  const STATE = ':disabled, [aria-disabled="true"], [aria-pressed="true"], [aria-selected="true"], [aria-checked="true"], [aria-current]:not([aria-current="false"]), [data-selected]:not([data-selected="false"]), [data-active]:not([data-active="false"]), [data-state], :hover, :active, :focus';
  // a class that names a state (is-selected, active, locked), not a recipe
  const STATE_CLASS = /^(is-[\w-]+|selected|active|current|locked|disabled|checked|pressed)$/;
  // 'transition': a transition is running, so what is read now lies between two looks and is neither.
  // 'animation': a running animation's keyframes set a fill, a border or a radius, so each reading differs.
  const motionOf = (el) => {
    try {
      if (typeof el.getAnimations !== 'function') return null;
      const running = el.getAnimations().filter((a) => a.playState === 'running');
      if (typeof CSSTransition !== 'undefined' && running.some((a) => a instanceof CSSTransition)) return 'transition';
      if (typeof CSSAnimation === 'undefined') return null;
      return running.some((a) => a instanceof CSSAnimation && (framesOf(a.animationName), lookFrames.has(a.animationName))) ? 'animation' : null;
    } catch (e) {
      return null;
    }
  };
  const buttons = new Map();
  const holders = [];
  for (const el of root.querySelectorAll(BUTTON)) {
    // inside a button, the look is that button's; a play field's buttons are the game
    if ((el.parentElement && el.parentElement.closest(BUTTON)) || el.closest(FIELD)) continue;
    const r = el.getBoundingClientRect();
    if (!onScreen(r) || fullScreen(r) || !seen(el)) continue;
    holders.push(el);
    const motion = motionOf(el);
    if (motion === 'transition') continue;
    const classes = [...el.classList];
    const state = el.matches(STATE) || classes.some((c) => STATE_CLASS.test(c)) || motion === 'animation';
    const cls = classes.filter((c) => !STATE_CLASS.test(c)).sort().join(' ');
    const cs = styleOf(el);
    const look = `radius ${radiusOf(cs)}, border ${borderOf(cs)}, fill ${fillOf(cs)}`;
    bump(buttons, `${look}|${cls}|${state}`, () => ({ v: look, cls, state, el: desc(el), text: label(el.getAttribute('aria-label') || /** @type {HTMLElement} */ (el).innerText) }));
  }
  for (const h of root.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')) {
    if (onScreen(h.getBoundingClientRect()) && seen(h) && !h.closest(FIELD)) holders.push(h);
  }
  const panels = new Map();
  const counted = new Set();
  for (const h of holders) {
    for (let a = h.parentElement; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
      const cs = styleOf(a);
      if (/^(inline|contents)$/.test(cs.display) || a.matches(BUTTON) || (fillOf(cs) === 'none' && borderOf(cs) === 'none')) continue;
      const r = a.getBoundingClientRect();
      if (!fullScreen(r) && !counted.has(a) && seen(a)) {
        counted.add(a);
        const radius = radiusOf(cs);
        bump(panels, radius, () => ({ v: radius, el: desc(a) }));
      }
      break;
    }
  }

  // --- motion: transitions and animations on rendered elements
  const list = (v) => String(v || '').split(',').map((s) => s.trim());
  const times = (v) => list(v).map((t) => {
    const x = parseFloat(t);
    return Number.isFinite(x) ? Math.round(/ms$/.test(t) ? x : x * 1000) : 0;
  });
  const motion = new Map();
  const note = (cs, where) => {
    const props = list(cs.transitionProperty);
    const durations = times(cs.transitionDuration);
    props.forEach((p, i) => {
      const ms = durations[i % durations.length];
      if (ms > 0 && p && p !== 'none') bump(motion, `t|${p}|${ms}`, () => ({ kind: 'transition', what: p, ms, loop: false, props: [p], el: where() }));
    });
    const names = list(cs.animationName);
    if (names.every((n) => !n || n === 'none')) return;
    const runs = times(cs.animationDuration);
    const counts = list(cs.animationIterationCount);
    names.forEach((name, i) => {
      const ms = runs[i % runs.length];
      if (!name || name === 'none' || !(ms > 0)) return;
      const loop = counts[i % counts.length] === 'infinite';
      bump(motion, `a|${name}|${ms}|${loop}`, () => ({ kind: 'animation', what: name, ms, loop, props: framesOf(name), el: where() }));
    });
  };
  const ew = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, { acceptNode: (el) => (styleOf(el).display === 'none' || /** @type {Element} */ (el).matches(FIELD) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
  let walked = 0;
  for (let el = root; el; el = /** @type {HTMLElement} */ (ew.nextNode())) {
    walked += 1;
    if (walked > maxElements) {
      out.truncated = true;
      break;
    }
    note(styleOf(el), () => desc(el));
    for (const pseudo of ['::before', '::after']) {
      const ps = getComputedStyle(el, pseudo);
      if (ps.content && ps.content !== 'none' && ps.content !== 'normal') note(ps, () => `${desc(el)}${pseudo}`);
    }
  }
  out.sizes = [...sizes.values()];
  out.families = [...families.values()];
  out.buttons = [...buttons.values()];
  out.panels = [...panels.values()];
  out.motion = [...motion.values()];
  return out;
};

/** In a blank page (probeRenderer): the WebGL renderer and vendor strings, null without WebGL, or the error. */
export const rendererProbe = () => {
      try {
        const c = document.createElement('canvas');
        const gl = c.getContext('webgl2') || c.getContext('webgl');
        if (!gl) return { webgl: null };
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const renderer = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
        const vendor = String(ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR));
        const lose = gl.getExtension('WEBGL_lose_context');
        if (lose) lose.loseContext();
        return { webgl: renderer, vendor };
      } catch (e) {
        return { webgl: null, error: String((e && e.message) || e) };
      }
    };

/**
 * Init script: count what WebGL is asked to do (draw calls and triangles, live textures and their estimated bytes,
 * framebuffer attachments and their sizes, linked programs and the time spent waiting on compile and link status,
 * readPixels) without changing any result. Self-contained (stringified into the page with `info`, gl-programs
 * shaderInfo); exposes window.__pixelriverGl. The program log: every linked program's type, name, variant key, light
 * array sizes, fragment size, link time and the wait on its compile and link (status and uniform reads, attributed to
 * the program; a shader's compile-status wait before the link joins it at the link), `programs(from)`; and per-call
 * counters of texture uploads (count, pixels, ms) for the hitch sampler, `counts()`.
 */
export const glProbe = function glProbe(info) {
  if (window.__pixelriverGl) return;
  const K = typeof Symbol === 'function' ? Symbol('pixelriverGl') : '__pixelriverGlState';
  const s = { draws: 0, triangles: 0, firstDrawAt: null, programs: 0, compileMs: 0, waitMs: 0, readPixels: 0, readPixelsMs: 0, textures: 0, textureBytes: 0, uploads: 0, uploadPx: 0, uploadMs: 0 };
  // the program log: records in link order (capped), and what ties shaders and programs to them
  const MAX_PROGRAMS = 4000;
  const recs = [];
  let dropped = 0;
  const doc = Math.random().toString(36).slice(2, 10);
  const srcOf = new WeakMap(); // shader -> source
  const kindOf = new WeakMap(); // shader -> VERTEX_SHADER / FRAGMENT_SHADER
  const attached = new WeakMap(); // program -> shaders
  const recOf = new WeakMap(); // program or shader -> its program's record
  const pending = new WeakMap(); // shader -> wait before its program linked (a compile-status read)
  const contexts = [];
  const sizes = new WeakMap(); // texture or renderbuffer -> { w, h, bytes, tex, samples? }
  const fbs = new Set();
  const attach = new WeakMap(); // framebuffer -> { color, depth } (texture or renderbuffer objects)
  // per context: the active texture unit and each unit's bound textures by target, the bound framebuffer and renderbuffer
  const state = (gl) => gl[K] || (gl[K] = { unit: 0x84c0, tex: {}, fb: null, rb: null });
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const tris = (mode, count, inst) => (mode === 4 ? Math.floor(count / 3) : mode === 5 || mode === 6 ? Math.max(0, count - 2) : 0) * Math.max(1, inst || 1);
  const draw = (mode, count, inst) => {
    s.draws += 1;
    s.triangles += tris(mode, count, inst);
    if (s.firstDrawAt === null) s.firstDrawAt = now();
  };
  const setSize = (obj, w, h, bytes, extra) => {
    if (!obj || !(w > 0) || !(h > 0)) return;
    const old = sizes.get(obj);
    if (old && old.tex) s.textureBytes -= old.bytes;
    const rec = Object.assign({ w, h, bytes, tex: false }, extra || {});
    sizes.set(obj, rec);
    if (rec.tex) s.textureBytes += bytes;
  };
  const CUBE_FACE = (t) => t >= 0x8515 && t <= 0x851a;
  const boundTex = (gl, target) => {
    const st = state(gl);
    const unit = st.tex[st.unit];
    return (unit && unit[CUBE_FACE(target) ? 0x8513 : target]) || null;
  };
  const isColor = (a) => a >= 0x8ce0 && a <= 0x8cef;
  const wrap = (proto, name, before) => {
    const orig = proto && proto[name];
    if (typeof orig !== 'function') return;
    proto[name] = function () {
      try {
        before.call(this, arguments);
      } catch (e) {}
      return orig.apply(this, arguments);
    };
  };
  const returned = (proto, name, after) => {
    const orig = proto && proto[name];
    if (typeof orig !== 'function') return;
    proto[name] = function () {
      const r = orig.apply(this, arguments);
      try {
        after.call(this, arguments, r);
      } catch (e) {}
      return r;
    };
  };
  const timed = (proto, name, after) => {
    const orig = proto && proto[name];
    if (typeof orig !== 'function') return;
    proto[name] = function () {
      const t = now();
      const r = orig.apply(this, arguments);
      try {
        after.call(this, arguments, now() - t);
      } catch (e) {}
      return r;
    };
  };
  const patch = (P) => {
    if (typeof P !== 'function' || !P.prototype) return;
    const p = P.prototype;
    wrap(p, 'drawArrays', (a) => draw(a[0], a[2], 1));
    wrap(p, 'drawElements', (a) => draw(a[0], a[1], 1));
    wrap(p, 'drawArraysInstanced', (a) => draw(a[0], a[2], a[3]));
    wrap(p, 'drawElementsInstanced', (a) => draw(a[0], a[1], a[4]));
    wrap(p, 'drawRangeElements', (a) => draw(a[0], a[3], 1));
    wrap(p, 'activeTexture', function (a) {
      state(this).unit = a[0];
    });
    wrap(p, 'bindTexture', function (a) {
      const st = state(this);
      (st.tex[st.unit] || (st.tex[st.unit] = {}))[a[0]] = a[1] || null;
    });
    wrap(p, 'bindFramebuffer', function (a) {
      if (a[0] === 0x8d40 || a[0] === 0x8ca9) state(this).fb = a[1] || null;
    });
    wrap(p, 'bindRenderbuffer', function (a) {
      state(this).rb = a[1] || null;
    });
    wrap(p, 'createTexture', () => {
      s.textures += 1;
    });
    wrap(p, 'deleteTexture', (a) => {
      if (!a[0]) return;
      s.textures = Math.max(0, s.textures - 1);
      const old = sizes.get(a[0]);
      if (old && old.tex) s.textureBytes -= old.bytes;
      sizes.delete(a[0]);
    });
    wrap(p, 'texImage2D', function (a) {
      if (a[1] !== 0) return;
      let w;
      let h;
      if (a.length >= 8) {
        w = a[3];
        h = a[4];
      } else {
        const src = a[5];
        w = src && (src.videoWidth || src.naturalWidth || src.displayWidth || src.width);
        h = src && (src.videoHeight || src.naturalHeight || src.displayHeight || src.height);
      }
      setSize(boundTex(this, a[0]), w, h, w * h * 4 * (CUBE_FACE(a[0]) ? 6 : 1), { tex: true });
    });
    wrap(p, 'compressedTexImage2D', function (a) {
      if (a[1] !== 0) return;
      const data = a[6];
      setSize(boundTex(this, a[0]), a[3], a[4], (data && data.byteLength) || a[3] * a[4], { tex: true });
    });
    wrap(p, 'texStorage2D', function (a) {
      const faces = a[0] === 0x8513 ? 6 : 1;
      setSize(boundTex(this, a[0]), a[3], a[4], Math.round(a[3] * a[4] * 4 * faces * (a[1] > 1 ? 4 / 3 : 1)), { tex: true });
    });
    wrap(p, 'texStorage3D', function (a) {
      setSize(boundTex(this, a[0]), a[3], a[4], Math.round(a[3] * a[4] * Math.max(1, a[5]) * 4 * (a[1] > 1 ? 4 / 3 : 1)), { tex: true });
    });
    wrap(p, 'texImage3D', function (a) {
      if (a[1] !== 0) return;
      setSize(boundTex(this, a[0]), a[3], a[4], a[3] * a[4] * Math.max(1, a[5]) * 4, { tex: true });
    });
    wrap(p, 'renderbufferStorage', function (a) {
      setSize(state(this).rb, a[2], a[3], a[2] * a[3] * 4);
    });
    wrap(p, 'renderbufferStorageMultisample', function (a) {
      setSize(state(this).rb, a[3], a[4], a[3] * a[4] * 4 * Math.max(1, a[1]), { samples: a[1] });
    });
    const attachTo = (gl, attachment, obj) => {
      const fb = state(gl).fb;
      if (!fb) return;
      fbs.add(fb);
      const rec = attach.get(fb) || {};
      if (isColor(attachment)) rec.color = obj || null;
      else rec.depth = obj || null;
      attach.set(fb, rec);
    };
    wrap(p, 'framebufferTexture2D', function (a) {
      attachTo(this, a[1], a[3]);
    });
    wrap(p, 'framebufferTextureLayer', function (a) {
      attachTo(this, a[1], a[2]);
    });
    wrap(p, 'framebufferRenderbuffer', function (a) {
      attachTo(this, a[1], a[3]);
    });
    wrap(p, 'deleteFramebuffer', (a) => {
      if (a[0]) fbs.delete(a[0]);
    });
    returned(p, 'createShader', (a, sh) => {
      if (sh) kindOf.set(sh, a[0]);
    });
    wrap(p, 'shaderSource', (a) => {
      if (a[0]) srcOf.set(a[0], String(a[1] ?? ''));
    });
    wrap(p, 'attachShader', (a) => {
      if (!a[0] || !a[1]) return;
      const l = attached.get(a[0]) || [];
      if (!l.includes(a[1])) l.push(a[1]);
      attached.set(a[0], l);
    });
    wrap(p, 'linkProgram', (a) => {
      s.programs += 1;
      if (typeof info !== 'function' || !a[0]) return;
      const shaders = attached.get(a[0]) || [];
      const vsh = shaders.find((x) => kindOf.get(x) === 0x8b31) || shaders[0];
      const fsh = shaders.find((x) => kindOf.get(x) === 0x8b30) || shaders.find((x) => x !== vsh);
      const r = info(vsh ? srcOf.get(vsh) : '', fsh ? srcOf.get(fsh) : '');
      let wait = 0;
      for (const x of shaders) {
        wait += pending.get(x) || 0;
        pending.delete(x);
      }
      const rec = { n: s.programs, t: Math.round(now() * 10) / 10, type: r.type, name: r.name, key: r.key, src: r.src, lights: r.lights, lit: r.lit, flags: r.flags, fs: r.fs, wait: Math.round(wait * 10) / 10 };
      recOf.set(a[0], rec);
      for (const x of shaders) recOf.set(x, rec);
      if (recs.length < MAX_PROGRAMS) recs.push(rec);
      else dropped += 1;
    });
    // compiling and linking finish when their status (or a uniform, an attribute, the log) is first read: that wait is
    // the shader cost of a first frame, attributed to the program (a shader read before its link waits for the link)
    const waited = (obj, ms) => {
      s.waitMs += ms;
      const rec = obj ? recOf.get(obj) : null;
      if (rec) rec.wait = Math.round((rec.wait + ms) * 10) / 10;
      else if (obj && kindOf.has(obj)) pending.set(obj, (pending.get(obj) || 0) + ms);
    };
    timed(p, 'getProgramParameter', (a, ms) => {
      if (a[1] === 0x8b82) s.compileMs += ms;
      waited(a[0], ms);
    });
    timed(p, 'getShaderParameter', (a, ms) => {
      if (a[1] === 0x8b81) s.compileMs += ms;
      waited(a[0], ms);
    });
    for (const n of ['getProgramInfoLog', 'getShaderInfoLog', 'getActiveUniform', 'getActiveAttrib', 'getUniformLocation', 'getAttribLocation', 'getUniformBlockIndex']) {
      timed(p, n, (a, ms) => {
        if (ms > 0.05) waited(a[0], ms);
      });
    }
    // texture uploads (count, pixels, time) per call, for the hitch sampler: a texture uploaded again at every event
    const dims = (o) => (o && typeof o === 'object' ? [o.videoWidth || o.naturalWidth || o.displayWidth || o.width || 0, o.videoHeight || o.naturalHeight || o.displayHeight || o.height || 0] : [0, 0]);
    const pxOf = (n, a) => {
      if (n === 'texImage2D') return a.length >= 8 ? a[3] * a[4] : dims(a[5])[0] * dims(a[5])[1];
      if (n === 'texSubImage2D') return a.length >= 9 ? a[4] * a[5] : dims(a[6])[0] * dims(a[6])[1];
      if (n === 'compressedTexImage2D') return a[3] * a[4];
      if (n === 'compressedTexSubImage2D') return a[4] * a[5];
      if (n === 'texImage3D') return a[3] * a[4] * Math.max(1, a[5]);
      if (n === 'texSubImage3D') return a[5] * a[6] * Math.max(1, a[7]);
      return 0;
    };
    for (const n of ['texImage2D', 'texSubImage2D', 'compressedTexImage2D', 'compressedTexSubImage2D', 'texImage3D', 'texSubImage3D']) {
      timed(p, n, (a, ms) => {
        s.uploads += 1;
        s.uploadMs += ms;
        const px = pxOf(n, a);
        if (px > 0 && Number.isFinite(px)) s.uploadPx += px;
      });
    }
    timed(p, 'readPixels', (a, ms) => {
      s.readPixels += 1;
      s.readPixelsMs += ms;
    });
  };
  try {
    if (typeof WebGLRenderingContext !== 'undefined') patch(WebGLRenderingContext);
    if (typeof WebGL2RenderingContext !== 'undefined') patch(WebGL2RenderingContext);
  } catch (e) {}
  const record = (canvas, gl, type) => {
    if (gl && /webgl/i.test(String(type)) && !contexts.some((c) => c.gl === gl)) contexts.push({ canvas, gl, type: String(type) });
  };
  const hookGetContext = (C) => {
    if (typeof C !== 'function' || !C.prototype || typeof C.prototype.getContext !== 'function') return;
    const orig = C.prototype.getContext;
    C.prototype.getContext = function (type) {
      const gl = orig.apply(this, arguments);
      try {
        record(this, gl, type);
      } catch (e) {}
      return gl;
    };
  };
  // ANGLE_instanced_arrays (WebGL1 instancing) lives on an extension object
  const patchedExt = new WeakSet();
  try {
    hookGetContext(typeof HTMLCanvasElement !== 'undefined' ? HTMLCanvasElement : null);
    hookGetContext(typeof OffscreenCanvas !== 'undefined' ? OffscreenCanvas : null);
    if (typeof WebGLRenderingContext !== 'undefined') {
      const orig = WebGLRenderingContext.prototype.getExtension;
      WebGLRenderingContext.prototype.getExtension = function (name) {
        const ext = orig.apply(this, arguments);
        try {
          if (ext && name === 'ANGLE_instanced_arrays' && !patchedExt.has(ext)) {
            patchedExt.add(ext);
            const a1 = ext.drawArraysInstancedANGLE;
            const a2 = ext.drawElementsInstancedANGLE;
            ext.drawArraysInstancedANGLE = function (m, f, c, i) {
              draw(m, c, i);
              return a1.apply(this, arguments);
            };
            ext.drawElementsInstancedANGLE = function (m, c, t, o, i) {
              draw(m, c, i);
              return a2.apply(this, arguments);
            };
          }
        } catch (e) {}
        return ext;
      };
    }
  } catch (e) {}
  const sizeOf = (obj) => {
    const r = obj ? sizes.get(obj) : null;
    return r ? { w: r.w, h: r.h, samples: r.samples } : null;
  };
  const snapshot = () => {
    const targets = new Map();
    for (const fb of fbs) {
      const rec = attach.get(fb) || {};
      const c = sizeOf(rec.color);
      const d = sizeOf(rec.depth);
      const z = c || d;
      if (!z) continue;
      const kind = c && d ? 'color+depth' : c ? 'color' : 'depth';
      const key = `${z.w}x${z.h}:${kind}`;
      const t = targets.get(key) || { width: z.w, height: z.h, kind, count: 0 };
      t.count += 1;
      if (c && c.samples) t.samples = c.samples;
      targets.set(key, t);
    }
    const ctxs = contexts.slice(0, 8).map((c) => {
      const el = c.canvas;
      let css = null;
      try {
        if (el && typeof el.getBoundingClientRect === 'function') {
          const r = el.getBoundingClientRect();
          css = { width: Math.round(r.width * 100) / 100, height: Math.round(r.height * 100) / 100 };
        }
      } catch (e) {}
      let lost = false;
      try {
        lost = typeof c.gl.isContextLost === 'function' && c.gl.isContextLost();
      } catch (e) {}
      return { type: c.type, offscreen: !css, css, width: el ? el.width : null, height: el ? el.height : null, drawingBuffer: { width: c.gl.drawingBufferWidth, height: c.gl.drawingBufferHeight }, lost };
    });
    return {
      contexts: ctxs,
      draws: s.draws,
      triangles: s.triangles,
      firstDrawMs: s.firstDrawAt === null ? null : Math.round(s.firstDrawAt),
      programs: s.programs,
      compileMs: Math.round(s.compileMs),
      waitMs: Math.round(s.waitMs),
      textures: s.textures,
      textureBytes: Math.max(0, Math.round(s.textureBytes)),
      readPixels: s.readPixels,
      readPixelsMs: Math.round(s.readPixelsMs),
      renderTargets: [...targets.values()].sort((a, b) => b.width * b.height - a.width * a.height).slice(0, 12),
    };
  };
  const counts = () => ({ draws: s.draws, triangles: s.triangles, programs: s.programs, waitMs: s.waitMs, uploads: s.uploads, uploadPx: s.uploadPx, uploadMs: s.uploadMs });
  // the program log from record `from` on; `doc` changes with the document (a reload starts a new log)
  const programs = (from) => {
    const i = Math.max(0, Number(from) || 0);
    return { doc, next: recs.length, dropped, list: recs.slice(i).map((r) => Object.assign({}, r)) };
  };
  Object.defineProperty(window, '__pixelriverGl', { value: { snapshot, counts, programs }, enumerable: false, configurable: true });
};

/**
 * In the page (readCaptureDiagnostics): DPR, the largest canvas (CSS size and backbuffer), the GL probe's snapshot
 * and the game's render-info hook (`hookName`, else the kit state's game.render), cleaned to JSON of bounded size.
 */
export const captureProbe = (hookName) => {
      const clean = (v, depth) => {
        if (v === null || typeof v === 'boolean') return v;
        if (typeof v === 'string') return v.slice(0, 200);
        if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null;
        if (depth > 3 || typeof v !== 'object') return undefined;
        if (Array.isArray(v)) return v.slice(0, 20).map((x) => clean(x, depth + 1)).filter((x) => x !== undefined);
        const out = {};
        for (const k of Object.keys(v).slice(0, 40)) {
          const x = clean(v[k], depth + 1);
          if (x !== undefined) out[k] = x;
        }
        return out;
      };
      let best = null;
      for (const c of document.querySelectorAll('canvas')) {
        const r = c.getBoundingClientRect();
        if (!best || r.width * r.height > best.area) best = { area: r.width * r.height, cssWidth: Math.round(r.width * 100) / 100, cssHeight: Math.round(r.height * 100) / 100, width: c.width, height: c.height };
      }
      if (best) delete best.area;
      let game = null;
      try {
        const h = /** @type {unknown} */ (window[hookName]);
        const v = typeof h === 'function' ? h() : h;
        if (v && typeof v === 'object') game = clean(v, 0);
        if (!game && window.__playtest && typeof window.__playtest.state === 'function') {
          const r = window.__playtest.state();
          if (r && r.game && /** @type {{ render?: unknown }} */ (r.game).render && typeof /** @type {{ render?: unknown }} */ (r.game).render === 'object') game = clean(/** @type {{ render?: unknown }} */ (r.game).render, 0);
        }
      } catch (e) {
        game = { error: String((e && e.message) || e).slice(0, 200) };
      }
      let gl = null;
      try {
        gl = window.__pixelriverGl ? window.__pixelriverGl.snapshot() : null;
      } catch (e) {
        gl = null;
      }
      return { dpr: window.devicePixelRatio || 1, canvas: best, gl, game };
    };
