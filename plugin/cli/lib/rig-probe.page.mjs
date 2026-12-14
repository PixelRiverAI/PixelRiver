// The rig check's page code, functions whose text ships into the page: rig-probe.mts takeRigCloseups passes
// rigCloseupProbe to page.evaluate, and `rig check --anim` installs animWatchInstall as an init script
// (rig-probe.mts animWatchScript), each shipped as its toString(). Node strips a .mts file's types by blanking them with
// spaces, so a typed function would ship the gaps: they stay JavaScript, typed by rig-probe.page.d.mts beside them and
// checked by tsconfig.page.json as page code. rigCloseupProbe's text is the arrow rig-probe.mts passed inline before it
// moved here, byte for byte.

/** In the page: the three probe's close-up of rig `id`, framed to fill `fill` of the frame height. */
export const rigCloseupProbe = ([id, fill]) => window.__pixelriverThree.rig.closeup(id, { fill });

/**
 * In the page: what `rig check --anim` reads at its end, the playtest state's game.anim[id] (null when the game reports
 * none), the errors the kit caught from the game's steps, and the animation watch's record.
 */
export const animEndProbe = (id) => {
  const k = window.__playtest;
  const st = k && typeof k.state === 'function' ? k.state() : null;
  const game = st ? st.game : null;
  const all = game && typeof game === 'object' ? Reflect.get(game, 'anim') : null;
  const anim = all && typeof all === 'object' ? Reflect.get(all, id) : undefined;
  const recent = st && st.errors && Array.isArray(st.errors.recent) ? st.errors.recent : [];
  return { anim: anim === undefined ? null : anim, errors: recent.map((e) => String(e && e.message)), watch: window.__pixelriverAnimWatch || null };
};

/**
 * In the page, before any game script (after the three probe): watch the character `id` the game drives with the kit's
 * animation runtime. After each mixer update (once a frame), it reads the playtest state's game.anim[id] and counts
 * which state played which clip, keeping the last report, in window.__pixelriverAnimWatch.
 */
export const animWatchInstall = function animWatchInstall(win, id) {
  if (win.__pixelriverAnimWatch) return;
  const W = { id, reads: 0, seen: 0, pairs: {}, last: null, errors: [] };
  win.__pixelriverAnimWatch = W;
  let pending = false;
  const read = () => {
    pending = false;
    try {
      const k = win.__playtest;
      if (!k || typeof k.state !== 'function') return;
      W.reads++;
      const game = k.state().game;
      const a = game && typeof game === 'object' && game.anim && typeof game.anim === 'object' ? game.anim[id] : undefined;
      if (!a || typeof a !== 'object' || typeof a.state !== 'string' || typeof a.clip !== 'string') return;
      W.seen++;
      const byState = Object.prototype.hasOwnProperty.call(W.pairs, a.clip) ? W.pairs[a.clip] : (W.pairs[a.clip] = {});
      byState[a.state] = (Object.prototype.hasOwnProperty.call(byState, a.state) ? byState[a.state] : 0) + 1;
      W.last = { state: a.state, clip: a.clip, ended: a.ended === true };
    } catch (e) {
      if (W.errors.length < 5) W.errors.push(String((e && e.message) || e).slice(0, 200));
    }
  };
  const hook = (mx) => {
    const orig = mx.update;
    if (typeof orig !== 'function' || orig.__pixelriverAnim) return;
    const wrapped = function () {
      const out = orig.apply(this, arguments);
      if (!pending) {
        pending = true;
        Promise.resolve().then(read);
      }
      return out;
    };
    wrapped.__pixelriverAnim = true;
    mx.update = wrapped;
  };
  try {
    let target = win.__THREE_DEVTOOLS__;
    if (!target || typeof target.addEventListener !== 'function') {
      target = new win.EventTarget();
      win.__THREE_DEVTOOLS__ = target;
    }
    target.addEventListener('observe', (e) => {
      const o = e && e.detail;
      if (o && typeof o === 'object' && typeof o.clipAction === 'function' && typeof o.update === 'function') hook(o);
    });
  } catch (e) {
    W.errors.push(String((e && e.message) || e).slice(0, 200));
  }
};
