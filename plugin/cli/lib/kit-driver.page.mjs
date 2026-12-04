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
