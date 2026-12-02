// The Play window's sound switch inside the game, a function whose text ships into the page: game-sound.mts writes
// `(${installSoundGate.toString()})(window, key)` into the first script of every game page the window serves
// (services/pages.mts GAME_EARLY_SCRIPT). Node strips a .mts file's types by blanking them with spaces, so a typed
// function would ship the gaps: this one stays JavaScript, typed by game-sound.page.d.mts beside it and checked by
// tsconfig.page.json as page code.

/**
 * In the game page, before any of the game's own scripts: one switch for everything the page sounds, whatever the
 * game plays it with, so the window's Mute silences the game itself and never the computer or the browser.
 * - Web Audio: every connect() to a real AudioContext's destination goes through one gain of the window's (made the
 *   first time, one per context), and a disconnect() from the destination is one from that gain. An
 *   OfflineAudioContext is never touched: nobody hears it, and a game may bake its sounds with one.
 * - <audio> and <video>: `muted` stays the game's own as the game sets and reads it; while the switch is off the
 *   element is muted underneath, and the game's own value comes back when it is on again. An element is seen when the
 *   game plays it (play(), or a play event: autoplay) or sets its `muted`.
 * The switch starts as the window left it (`localStorage[key]`, the JSON `true`), so a game that sounds on its first
 * frame is already quiet. `win.__pixelriverSound` is `{ muted, set(on) }`; the window calls set. A second call changes
 * nothing.
 */
export function installSoundGate(win, key) {
  if (win.__pixelriverSound) return;
  let muted = false;
  try {
    muted = win.localStorage.getItem(key) === 'true';
  } catch {
    // storage blocked: the window sets the switch once the game has loaded
  }
  const hasWeak = typeof win.WeakRef === 'function';
  const ref = (o) => (hasWeak ? new win.WeakRef(o) : { deref: () => o });
  // ---- Web Audio: a gain in front of each context's destination
  const gains = new Set();
  const gateOf = new WeakMap();
  let webAudio = false;
  const level = () => (muted ? 0 : 1);
  if (typeof win.AudioNode === 'function' && typeof win.AudioDestinationNode === 'function') {
    const proto = win.AudioNode.prototype;
    const connect = proto.connect;
    const disconnect = proto.disconnect;
    webAudio = true;
    const Offline = win.OfflineAudioContext;
    const heard = (dest) => dest instanceof win.AudioDestinationNode && !(typeof Offline === 'function' && dest.context instanceof Offline);
    const gateFor = (ctx) => {
      let g = gateOf.get(ctx);
      if (!g) {
        g = ctx.createGain();
        g.gain.value = level();
        connect.call(g, ctx.destination);
        gateOf.set(ctx, g);
        gains.add(ref(g));
      }
      return g;
    };
    proto.connect = function (dest, ...rest) {
      if (heard(dest) && this !== gateOf.get(dest.context)) {
        connect.call(this, gateFor(dest.context), ...rest);
        // as the real one does: a connect to a node gives that node (the game may chain on it)
        return dest;
      }
      return connect.call(this, dest, ...rest);
    };
    proto.disconnect = function (...args) {
      if (args.length && heard(args[0])) {
        const g = gateOf.get(args[0].context);
        if (g) args[0] = g;
      }
      return disconnect.apply(this, args);
    };
  }
  // ---- media elements: the game's own `muted`, and the switch under it
  const elements = new Set();
  const own = new WeakMap();
  let mutedProp = null;
  let seen = null;
  const Media = win.HTMLMediaElement;
  if (typeof Media === 'function') {
    const desc = Object.getOwnPropertyDescriptor(Media.prototype, 'muted');
    if (desc && desc.get && desc.set) {
      mutedProp = desc;
      seen = (el) => {
        if (own.has(el)) return;
        own.set(el, Boolean(desc.get.call(el)));
        // a game that makes a new element for every sound leaves spent ones behind: their refs go now and then
        if (elements.size >= 256) for (const r of [...elements]) if (!r.deref()) elements.delete(r);
        elements.add(ref(el));
      };
      Object.defineProperty(Media.prototype, 'muted', {
        configurable: true,
        enumerable: desc.enumerable,
        get() {
          return own.has(this) ? own.get(this) : desc.get.call(this);
        },
        set(v) {
          seen(this);
          own.set(this, Boolean(v));
          desc.set.call(this, Boolean(v) || muted);
        },
      });
      const play = Media.prototype.play;
      Media.prototype.play = function (...args) {
        seen(this);
        if (muted) desc.set.call(this, true);
        return play.apply(this, args);
      };
      // an element set to play by itself (autoplay): seen, and muted while the switch is off before its first sample
      const auto = Object.getOwnPropertyDescriptor(Media.prototype, 'autoplay');
      if (auto && auto.get && auto.set) {
        Object.defineProperty(Media.prototype, 'autoplay', {
          configurable: true,
          enumerable: auto.enumerable,
          get() {
            return auto.get.call(this);
          },
          set(v) {
            seen(this);
            if (muted) desc.set.call(this, true);
            auto.set.call(this, v);
          },
        });
      }
      // an element in the page that plays without play() (its autoplay attribute) says so with a play event, which
      // does not bubble
      win.document.addEventListener('play', (ev) => {
        const el = ev.target;
        if (!(el instanceof Media)) return;
        seen(el);
        if (muted) desc.set.call(el, true);
      }, true);
      // elements already in the page
      for (const el of win.document.querySelectorAll('audio,video')) seen(el);
    }
  }
  function apply() {
    for (const r of [...gains]) {
      const g = r.deref();
      if (!g) {
        gains.delete(r);
        continue;
      }
      try {
        const t = g.context.currentTime;
        g.gain.cancelScheduledValues(t);
        g.gain.setValueAtTime(g.gain.value, t);
        // a short fade: no click
        g.gain.linearRampToValueAtTime(level(), t + 0.02);
      } catch {
        try {
          g.gain.value = level();
        } catch {
          // a closed context: nothing of it sounds any more
        }
      }
    }
    if (mutedProp) {
      for (const el of win.document.querySelectorAll('audio,video')) seen(el);
      for (const r of [...elements]) {
        const el = r.deref();
        if (!el) {
          elements.delete(r);
          continue;
        }
        mutedProp.set.call(el, own.get(el) || muted);
      }
    }
  }
  Object.defineProperty(win, '__pixelriverSound', {
    configurable: true,
    value: Object.freeze({
      get muted() {
        return muted;
      },
      /** Whether Web Audio goes through the switch (false only in a browser without Web Audio). */
      webAudio,
      set(on) {
        muted = Boolean(on);
        apply();
        return muted;
      },
    }),
  });
}
