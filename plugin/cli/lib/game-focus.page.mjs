// The Play window's focus hold inside the game, a function whose text ships into the page: game-focus.mts writes
// `(${installFocusHold.toString()})(window)` into the first scripts of every game page the window serves
// (services/pages.mts GAME_EARLY_SCRIPT). Node strips a .mts file's types by blanking them with spaces, so a typed
// function would ship the gaps: this one stays JavaScript, typed by game-focus.page.d.mts beside it and checked by
// tsconfig.page.json as page code.

/**
 * In the game page, before any of the game's own scripts: a hold the Play window puts on while the owner writes a
 * note. A game that pauses itself when its window loses focus (as the polish catalog asks) would otherwise put up its
 * own pause menu the moment the note takes the focus, over the frame the owner wants to mark up.
 * - While held, a blur of the game's window stops before the game's own listeners hear it (this listener is the
 *   window's first, in the capture phase).
 * - At the release, after the window gave the game its focus back: a key the game saw go down and never saw go up
 *   (let go while the note had the keys) gets its keyup, so nothing stays held. When the game does not have the focus
 *   again, it hears the blur it missed instead, late, and lets go and pauses as it would have.
 * `win.__pixelriverFocus` is `{ hold(on), held() }`; the window calls hold. A second call changes nothing.
 */
export function installFocusHold(win) {
  if (win.__pixelriverFocus) return;
  let held = false;
  let missed = false;
  const down = new Map();
  win.addEventListener('keydown', (ev) => {
    down.set(ev.code || ev.key, { key: ev.key, code: ev.code, location: ev.location });
  }, true);
  win.addEventListener('keyup', (ev) => {
    down.delete(ev.code || ev.key);
  }, true);
  win.addEventListener('blur', (ev) => {
    if (!held || ev.target !== win) return;
    ev.stopImmediatePropagation();
    missed = true;
  }, true);
  win.__pixelriverFocus = {
    hold(on) {
      if (on) {
        held = true;
        return;
      }
      if (!held) return;
      held = false;
      if (!missed) return;
      missed = false;
      const doc = win.document;
      if (!doc.hasFocus()) {
        down.clear();
        win.dispatchEvent(new win.FocusEvent('blur'));
        return;
      }
      const at = doc.activeElement || doc.body || doc;
      const keys = [...down.values()];
      down.clear();
      for (const k of keys) at.dispatchEvent(new win.KeyboardEvent('keyup', { key: k.key, code: k.code, location: k.location, bubbles: true, cancelable: true }));
    },
    held: () => held,
  };
}
