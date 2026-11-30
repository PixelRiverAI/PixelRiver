// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Dev-only deep links for screenshots and checks: ?screen=play|pause|settings|credits|gameover|victory.
// Vite replaces import.meta.env.DEV with false in production builds, so this code disappears from
// dist/. The test hook itself is the playtest kit (src/playtest/, declared with
// definePlaytest() in main.ts); it is dev-only too, so dist/ never names it. Name everything else
// (storage keys, CSS classes, globals) after the game.

/** The ?screen= deep link in dev builds; null in production builds. */
export function devScreenParam(): string | null {
  if (import.meta.env.DEV) {
    return new URLSearchParams(window.location.search).get('screen');
  }
  return null;
}
