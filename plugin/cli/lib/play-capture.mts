// The playtest window's snapshot of the game page, HTML overlays included (./play-page.mts sends it to the browser as
// source text, beside the window's app). Menus, cards and HUDs drawn in the DOM over a canvas are part of what the player
// sees, so a canvas read alone misses them. The technique: inside one animation frame of the game (queued from outside a
// frame, so it runs after the game's own paint and a WebGL canvas still holds its frame), copy every canvas and clone
// the page with each element's computed style inlined; then inline every image, background and same-origin @font-face
// as a data: URL, wrap the clone in an SVG <foreignObject> and draw that onto a canvas. The live game page is never
// changed. Chromium caveats measured while building it: the SVG must load from a data: URL (from a blob: URL a
// foreignObject taints the canvas), and toDataURL, not toBlob (with a game running, toBlob waits for idle time: about
// 1.2 s against 0.1 s). Fails soft: `{ url: null, why }`, and the window falls back to the canvas alone.
//
// `captureGamePage` lives in ./play-capture.page.mjs (plain JavaScript, so its text ships as written;
// play-capture.page.d.mts types it), and this module re-exports it.

import { captureGamePage } from './play-capture.page.mjs';

export type { CaptureGamePage } from './play-capture.page.mjs';
export { captureGamePage };
