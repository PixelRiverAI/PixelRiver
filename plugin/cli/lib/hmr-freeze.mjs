// The hot-reload freeze, a function whose text ships into the page: kit-driver.mts sends installHmrFreeze.toString()
// as an init script (HMR_FREEZE_SCRIPT). Node strips a .mts file's types by blanking them with spaces, so a typed
// function would ship the gaps: this one stays JavaScript, typed by hmr-freeze.d.mts beside it and checked by
// tsconfig.page.json as page code.

/**
 * In the page (an init script, HMR_FREEZE_SCRIPT): a kit run keeps the code it loaded. Vite's dev client reloads the
 * page on a `full-reload` message and swaps modules on `update` and `prune`, so one agent's save would restart another
 * agent's run mid-step. This wraps window.WebSocket: a socket opened with the `vite-hmr` protocol drops those three
 * messages, and `error` too: Vite sends every page the error of any module that failed to transform, so another agent's
 * half-done save, loaded by their own page, drew Vite's error overlay over a run still on working code. It holds them
 * from the page's start, so a save while the page still boots is held back too (it reloaded the page under the run's
 * first kit call): only a `full-reload` that names no file (a dependency re-optimize or a config change: path "*", no
 * triggeredBy) goes through until the run arms it (kit-driver waitForKit, when the kit is ready, through
 * `window[Symbol.for('pixelriver.hmrFreeze')]`), as the booting page needs the new modules. Armed, it holds every one.
 * `window[Symbol.for('pixelriver.hmrArmed')]()` says whether it is armed (unexpectedLoad: a message an armed page held
 * is no reason it loaded again). A script's own reload or goto step loads the latest code; a dev-server restart still
 * reloads the page, and the run says so (unexpectedLoad). The wrapper constructs through new.target, so a game's
 * `class Net extends WebSocket` keeps its own methods. Self-contained; `win` is the page's window.
 */
export function installHmrFreeze(win) {
  const W = win.WebSocket;
  const key = Symbol.for('pixelriver.hmrFreeze');
  if (typeof W !== 'function' || win[key]) return;
  let armed = false;
  Object.defineProperty(win, key, { value: () => (armed = true) });
  Object.defineProperty(win, Symbol.for('pixelriver.hmrArmed'), { value: () => armed });
  const DROP = ['full-reload', 'update', 'prune', 'error'];
  // a save's reload names its file (Vite's triggeredBy, or an .html path); a dependency re-optimize names none (path "*")
  const namesFile = (m) => (typeof m.triggeredBy === 'string' && m.triggeredBy !== '') || (typeof m.path === 'string' && m.path !== '' && m.path !== '*');
  const held = (data) => {
    if (typeof data !== 'string' || data.length > 2_000_000) return false;
    try {
      const m = JSON.parse(data);
      if (!m || !DROP.includes(m.type)) return false;
      return armed || m.type !== 'full-reload' || namesFile(m);
    } catch {
      return false;
    }
  };
  const isHmr = (p) => (Array.isArray(p) ? p : [p]).includes('vite-hmr');
  function WebSocket(url, protocols) {
    // a subclass (new.target) keeps its prototype: `new W()` here gave every `extends WebSocket` a plain socket
    const ws = Reflect.construct(W, protocols === undefined ? [url] : [url, protocols], new.target ?? W);
    if (!isHmr(protocols)) return ws;
    const add = ws.addEventListener;
    const remove = ws.removeEventListener;
    const wrapped = new WeakMap();
    const wrap = (fn) => {
      if (!fn || (typeof fn !== 'function' && typeof fn.handleEvent !== 'function')) return fn;
      if (!wrapped.has(fn)) {
        wrapped.set(fn, function (ev) {
          if (held(ev.data)) return undefined;
          return typeof fn === 'function' ? fn.call(this, ev) : fn.handleEvent(ev);
        });
      }
      return wrapped.get(fn);
    };
    ws.addEventListener = function (type, fn, opts) {
      return add.call(this, type, type === 'message' ? wrap(fn) : fn, opts);
    };
    ws.removeEventListener = function (type, fn, opts) {
      return remove.call(this, type, type === 'message' && wrapped.has(fn) ? wrapped.get(fn) : fn, opts);
    };
    // onmessage: its listener joins where it is first set, as a browser's event handler attribute does
    let on = null;
    let listening = false;
    const forward = function (ev) {
      if (on && !held(ev.data)) on.call(this, ev);
    };
    Object.defineProperty(ws, 'onmessage', {
      configurable: true,
      get: () => on,
      set: (fn) => {
        on = typeof fn === 'function' ? fn : null;
        if (on && !listening) add.call(ws, 'message', forward);
        listening = listening || Boolean(on);
      },
    });
    return ws;
  }
  WebSocket.prototype = W.prototype;
  for (const k of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) Object.defineProperty(WebSocket, k, { value: W[k] });
  win.WebSocket = WebSocket;
}
