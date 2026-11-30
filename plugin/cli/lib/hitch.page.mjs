// The hitch sampler's page code, functions whose text ships into the page: hitch.mts sends hitchSampler.toString(),
// with settledAt.toString() and gl-programs loadingVisible.toString() as its arguments, as an init script
// (HITCH_SAMPLER_SCRIPT), and passes hitchCallProbe and resourcesProbe to page.evaluate, which ships their toString()
// too. Node strips a .mts file's types by blanking them with spaces, so a typed function would ship the gaps: these stay
// JavaScript, typed by hitch.page.d.mts beside them and checked by tsconfig.page.json as page code. Each function's
// text is the one hitch.mts shipped before they moved here, byte for byte, but for one comment in resourcesProbe (a
// JSDoc cast naming the resource entries' type: a comment, so the code that runs is the same).

/**
 * The start of the first run of `n` frames under `ms` after `fromT` (frame times `ts`, rAF timestamps), held: when a
 * frame over `longMs` comes within `holdMs` of it, the search starts again after that frame. null when there is none
 * (yet). Self-contained: the hitch sampler stringifies it into the page so the run waits the same way it reports.
 */
export const settledAt = function settledAt(ts, fromT, n = 30, ms = 34, holdMs = 0, longMs = 50) {
  let from = fromT;
  for (let guard = 0; guard < 10000; guard++) {
    let start = -1;
    let run = 0;
    for (let i = 1; i < ts.length; i++) {
      if (ts[i] <= from) continue;
      if (ts[i] - ts[i - 1] < ms) {
        if (run === 0) start = i;
        run += 1;
        if (run >= n) break;
      } else run = 0;
    }
    if (run < n) return null;
    const s = ts[start];
    if (!holdMs) return s;
    let late = -1;
    for (let i = start + 1; i < ts.length && ts[i - 1] <= s + holdMs; i++) if (ts[i] - ts[i - 1] > longMs) late = i;
    if (late < 0) return s;
    from = ts[late];
  }
  return null;
};

/**
 * In the page (an init script, before the game's code): every animation frame's time and the GL probe's running counts
 * (programs, compile wait, texture uploads), whether a loading state shows, the JS heap in use (MB; -1 where the browser
 * has no performance.memory), and the kit's events as they are seen. The browser's long-animation-frame entries (each
 * frame with over 50 ms of main-thread work: its scripts, the style and layout they forced, when rendering began) are
 * kept for the spike causes; `loafOn` says whether the browser reports them at all.
 * `settle` is settledAt and `shows` gl-programs.mts loadingVisible (both stringified in), `LOADING` the loading
 * selectors. Self-contained; exposes window.__pixelriverHitch.
 */
export const hitchSampler = function hitchSampler(settle, shows, LOADING) {
  if (window.__pixelriverHitch) return;
  const ts = [];
  const frames = []; // [t, programs, waitMs, uploads, uploadPx, uploadMs, loading, heap MB]
  const marks = []; // [t, name, kit frame]
  const long = [];
  const calls = []; // [t0, t1]: the driver's own kit calls (call()), never the game's frame time
  const loaf = Array.of(); // LoafRow: [start, duration, renderStart, styleStart, scriptMs, forcedMs, top script, its ms]
  let loafOn = false;
  let seq = 0;
  const r1p = (x = 0) => Math.round((Number(x) || 0) * 10) / 10;
  const loading = () => (shows(LOADING) ? 1 : 0);
  // every resource of the boot is counted (Chromium keeps 250 entries by default; an unbundled dev server fetches more)
  try {
    performance.setResourceTimingBufferSize(10000);
  } catch (e) {}
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (long.length < 5000) long.push([Math.round(e.startTime), Math.round(e.duration)]);
    }).observe({ type: 'longtask', buffered: true });
  } catch (e) {}
  try {
    const types = (window.PerformanceObserver && PerformanceObserver.supportedEntryTypes) || [];
    if (types.indexOf('long-animation-frame') >= 0) {
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) {
          if (loaf.length >= 20000) break;
          let scriptMs = 0;
          let forced = 0;
          let top = null;
          let topMs = 0;
          // read by name: the entry's fields are newer than the DOM types
          for (const x of Reflect.get(e, 'scripts') || []) {
            const d = Number(x.duration) || 0;
            scriptMs += d;
            forced += Number(x.forcedStyleAndLayoutDuration) || 0;
            if (d > topMs) {
              topMs = d;
              const file = String(x.sourceURL || '').split(/[?#]/)[0].split('/').pop();
              const at = Number(x.sourceCharPosition);
              top = [x.sourceFunctionName ? x.sourceFunctionName + '()' : '', x.invoker ? '[' + String(x.invoker).slice(0, 80) + ']' : '', file ? file + (at >= 0 ? ' char ' + at : '') : ''].filter(Boolean).join(' ') || null;
            }
          }
          loaf.push([r1p(e.startTime), r1p(e.duration), r1p(Reflect.get(e, 'renderStart')), r1p(Reflect.get(e, 'styleAndLayoutStart')), r1p(scriptMs), r1p(forced), top, r1p(topMs)]);
        }
      }).observe({ type: 'long-animation-frame', buffered: true });
      loafOn = true;
    }
  } catch (e) {}
  const heap = () => {
    const m = Reflect.get(performance, 'memory');
    return m && m.usedJSHeapSize > 0 ? Math.round(m.usedJSHeapSize / 1e5) / 10 : -1;
  };
  const tick = (t) => {
    const g = window.__pixelriverGl && typeof window.__pixelriverGl.counts === 'function' ? window.__pixelriverGl.counts() : null;
    const at = Math.round(t * 10) / 10;
    if (frames.length < 100000) {
      ts.push(at);
      frames.push([at, g ? g.programs : 0, g ? Math.round(g.waitMs * 10) / 10 : 0, g ? g.uploads : 0, g ? g.uploadPx : 0, g ? Math.round(g.uploadMs * 10) / 10 : 0, loading(), heap()]);
    }
    try {
      const k = window.__playtest;
      if (k && typeof k.events === 'function') {
        const ev = k.events(seq);
        if (ev && Array.isArray(ev.events)) {
          for (const e of ev.events) if (marks.length < 50000) marks.push([at, String(e.name), e.frame ?? null]);
          seq = ev.nextSeq;
        }
      }
    } catch (e) {}
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  // the first Canvas 2D draw (a 2D game has no WebGL draw for the boot wait to see): the drawing calls are wrapped
  // until the first one, then put back, so the frames measured after it pay nothing for it
  // (-1: none yet; the text ships, so no type annotation says it is a number)
  let first2d = -1;
  try {
    const P = window.CanvasRenderingContext2D && window.CanvasRenderingContext2D.prototype;
    const DRAWS = ['fillRect', 'strokeRect', 'drawImage', 'fill', 'stroke', 'fillText', 'strokeText', 'putImageData'];
    const own = new Map();
    const restore = () => own.forEach((f, m) => Reflect.set(P, m, f));
    if (P) {
      for (const m of DRAWS) {
        const f = Reflect.get(P, m);
        if (typeof f !== 'function') continue;
        own.set(m, f);
        // a method of an object literal: its `this` is the context the game called it on
        const wrapped = {
          draw() {
            if (first2d < 0) {
              first2d = Math.round(performance.now() * 10) / 10;
              restore();
            }
            return Reflect.apply(f, this, arguments);
          },
        }.draw;
        Reflect.set(P, m, wrapped);
      }
    }
  } catch (e) {}
  const now = () => Math.round(performance.now() * 10) / 10;
  Object.defineProperty(window, '__pixelriverHitch', {
    value: {
      now,
      first2d: () => (first2d < 0 ? null : first2d),
      mark: (name) => {
        const t = now();
        marks.push([t, String(name), null]);
        return t;
      },
      seen: (name, since) => marks.some((m) => m[1] === name && m[0] >= since),
      // a kit call of the driver's, timed: the frame it delays is graded without it (frameDeltas), as the kit's own
      // hitch ring takes kit-call time off the next frame
      call: (m, a) => {
        const k = window.__playtest;
        if (!k) return { __kit: 'absent' };
        if (typeof k[m] !== 'function') return { __kit: 'nomethod' };
        const t0 = now();
        try {
          const r = k[m](...a);
          return r === undefined ? null : JSON.parse(JSON.stringify(r));
        } finally {
          if (calls.length < 50000) calls.push([t0, now()]);
        }
      },
      // `last`: the newest recorded frame (a freeze in progress has not recorded its long frame yet)
      settled: (from, holdMs) => ({ t: settle(ts, from, 30, 34, holdMs, 50), now: now(), last: ts.length ? ts[ts.length - 1] : null, frames: ts.length }),
      take: () => ({ frames: frames.slice(), marks: marks.slice(), long: long.slice(), calls: calls.slice(), loaf: loaf.slice(), loafOn, now: now() }),
    },
    enumerable: false,
  });
};

/** In the page: a kit call of the driver's through the sampler (hitch.mts hitchCall), `{ __kit: 'absent' }` without it. */
export const hitchCallProbe = ([m, a]) => (window.__pixelriverHitch ? window.__pixelriverHitch.call(m, a) : { __kit: 'absent' });

/** In the page: what the page fetched (its resource entries: name, bytes, start and end). */
export const resourcesProbe = () => /** @type {PerformanceResourceTiming[]} */ (performance.getEntriesByType('resource')).map((e) => ({ name: e.name, bytes: e.decodedBodySize || e.encodedBodySize || e.transferSize || 0, start: Math.round(e.startTime), end: Math.round(e.responseEnd) }));
