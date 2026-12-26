// The Play window's frame keeper inside the game, a function whose text ships into the page: game-frame.mts writes
// `(${installFrameKeep.toString()})(window)` into the first scripts of every game page the window serves
// (services/pages.mts GAME_EARLY_SCRIPT). Node strips a .mts file's types by blanking them with spaces, so a typed
// function would ship the gaps: this one stays JavaScript, typed by game-frame.page.d.mts beside it and checked by
// tsconfig.page.json as page code.

/**
 * In the game page, before any of the game's own scripts: every WebGL context the page makes keeps its drawing buffer
 * (`preserveDrawingBuffer: true`), whatever the game asked. A browser clears a WebGL canvas once it has shown it, so a
 * game that draws only when something changed (and nothing does while a note pauses it) left a snap of its canvas
 * blank; kept, the canvas holds the frame on screen until the game draws the next. Other contexts are left as asked.
 * A second call changes nothing.
 */
export function installFrameKeep(win) {
  const proto = win.HTMLCanvasElement && win.HTMLCanvasElement.prototype;
  if (!proto || proto.getContext.__pixelriverKeep) return;
  const asked = proto.getContext;
  const webgl = new Set(['webgl', 'webgl2', 'experimental-webgl']);
  const kept = function getContext(type, attributes, ...rest) {
    if (!webgl.has(type)) return asked.call(this, type, attributes, ...rest);
    return asked.call(this, type, { ...(attributes && typeof attributes === 'object' ? attributes : {}), preserveDrawingBuffer: true }, ...rest);
  };
  kept.__pixelriverKeep = true;
  proto.getContext = kept;
}
