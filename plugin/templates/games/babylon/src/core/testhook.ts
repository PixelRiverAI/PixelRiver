// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Dev-only test hook for automated playtests (`pixelriver playtest` reads window.__pixelriver.state()).
// Vite replaces import.meta.env.DEV with false in production builds, so these blocks and the global
// disappear from dist/: the only "pixelriver" left in the build is then the Credits screen's credit (ui.ts),
// which pixelriver ship-check accepts. Keep every reference to the hook inside this file and behind the same guard;
// name everything else (storage keys, CSS classes, globals) after the game.

declare global {
  interface Window {
    __pixelriver?: { version: 1; state: () => Record<string, unknown> };
  }
}

/** Expose read-only, JSON-serializable game state in dev builds. Keep state() cheap. */
export function installTestHook(state: () => Record<string, unknown>): void {
  if (import.meta.env.DEV) {
    window.__pixelriver = { version: 1, state };
  }
}

/**
 * Dev-only deep link for screenshots and checks: ?screen=play|pause|settings|credits|gameover|victory.
 * Returns null in production builds.
 */
export function devScreenParam(): string | null {
  if (import.meta.env.DEV) {
    return new URLSearchParams(window.location.search).get('screen');
  }
  return null;
}
