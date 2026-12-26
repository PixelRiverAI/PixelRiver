// Page code of kit-driver.mts whose text ships into the page as it is (kit-driver.page.d.mts types it).

/**
 * In the page, right after Playwright's page clock is installed (a GPU retake: kit-driver.mts openKitPage `pageClock`):
 * the clock runs every timeout, interval, animation-frame and idle callback inside its own try/catch and hands an error
 * one throws to the run's clock call (or to the console), never to the page. Each callback is wrapped so that such an
 * error is reported as the page's uncaught error (reportError: the page's error listeners, the kit's among them, and
 * the run's page errors see it), as they would without the clock. String handlers, the other arguments and what the
 * clock returns pass through. Self-contained: it is stringified into the page.
 */
export function reportTimerErrors(w) {
  const report = (e) => {
    if (typeof w.reportError !== 'function') throw e;
    w.reportError(e);
  };
  const guard = (fn) =>
    function guarded(...args) {
      try {
        return fn.apply(this, args);
      } catch (e) {
        report(e);
        return undefined;
      }
    };
  for (const name of ['setTimeout', 'setInterval', 'requestAnimationFrame', 'requestIdleCallback']) {
    const original = w[name];
    if (typeof original !== 'function') continue;
    w[name] = function wrapped(callback, ...rest) {
      return original.call(w, typeof callback === 'function' ? guard(callback) : callback, ...rest);
    };
  }
}

/**
 * In the page: what says the game is still loading, or null. The kit's word first (game state `loading`, or a scene or
 * screen named loading, boot or preload), then a visible element matching `sel` (gl-programs.mts LOADING_SELECTOR) that
 * covers the middle of the view or a quarter of it: a spinner in a corner of a running game is no loader, and neither is
 * an element that holds the game's canvas (a body whose class was never taken off); then a page whose only visible words
 * are "Loading…" or the like. Self-contained: it is stringified into the page.
 */
export function loaderShows(sel) {
  try {
    const kit = window.__playtest;
    const st = kit && typeof kit.state === 'function' ? kit.state() : null;
    const g = st && st.game && typeof st.game === 'object' ? st.game : null;
    if (g && (Reflect.get(g, 'loading') === true || [Reflect.get(g, 'scene'), Reflect.get(g, 'screen')].some((v) => typeof v === 'string' && /^(?:loading|boot(?:ing)?|preload(?:er|ing)?)$/i.test(v)))) return 'the game state says it is loading';
  } catch (e) {}
  try {
    const list = document.querySelectorAll(sel);
    for (let i = 0; i < list.length && i < 8; i++) {
      const el = list[i];
      if (el === document.body || el === document.documentElement || el.querySelector('canvas')) continue;
      if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      if (Number(getComputedStyle(el).opacity) <= 0.05) continue;
      const r = el.getBoundingClientRect();
      const w = Math.min(innerWidth, r.right) - Math.max(0, r.left);
      const h = Math.min(innerHeight, r.bottom) - Math.max(0, r.top);
      if (w < 2 || h < 2) continue;
      const middle = r.left <= innerWidth / 2 && r.right >= innerWidth / 2 && r.top <= innerHeight / 2 && r.bottom >= innerHeight / 2;
      if (!middle && w * h < 0.25 * innerWidth * innerHeight) continue;
      const text = String(el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
      const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/)[0] : '';
      return '<' + el.tagName.toLowerCase() + (el.id ? '#' + el.id : cls ? '.' + cls : '') + '>' + (text ? ' "' + text + '"' : '');
    }
    let words = '';
    const all = document.querySelectorAll('body *');
    for (let i = 0; i < all.length && i < 400 && words.length <= 40; i++) {
      const own = [...all[i].childNodes].filter((n) => n.nodeType === 3).map((n) => n.nodeValue || '').join(' ').replace(/\s+/g, ' ').trim();
      if (!own || /^(?:SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(all[i].tagName)) continue;
      if (typeof all[i].checkVisibility === 'function' && !all[i].checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      words += (words ? ' ' : '') + own;
    }
    if (words.length <= 40 && /^\W*(?:now )?(?:loading|booting|please wait|warming up)\b/i.test(words)) return 'the page says "' + words + '"';
  } catch (e) {}
  return null;
}
