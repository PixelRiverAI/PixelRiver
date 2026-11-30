// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// The Three.js renderer needs WebGL 2: new THREE.WebGLRenderer() throws where the browser cannot create a context
// (WebGL turned off, a blocklisted GPU, some virtual machines and remote desktops). main.ts asks webglProblem()
// first and shows a message instead of a blank page; the same panel reports any other error that stops the start.

import { FONTS, PALETTE, UI_SHAPE } from '../core/constants';

/** Message headings: WebGL 2 missing or unusable, any other start failure. */
export const NEEDS_WEBGL = 'This game needs WebGL';
export const START_FAILED = 'The game failed to start';

const HINTS: Record<string, string> = {
  [NEEDS_WEBGL]: 'Turn on hardware acceleration in the browser settings, or open the game in a recent version of Chrome, Edge, Safari or Firefox.',
  [START_FAILED]: 'Reload the page to try again.',
};

/** Why this browser cannot run the game, or null when it creates a WebGL 2 context. */
export function webglProblem(): string | null {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return 'This browser could not create a WebGL 2 context (WebGL may be turned off or the graphics driver blocklisted).';
    // the probe's context is given back at once: browsers cap the live contexts of a page
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch (err) {
    return `WebGL could not start: ${err instanceof Error ? err.message : String(err)}`;
  }
  return null;
}

/** Full-screen message that replaces the game: `heading` is one of the constants above, `detail` the reason. */
export function showStartMessage(heading: string, detail: string): void {
  document.querySelector('.fatal-message')?.remove();
  const box = document.createElement('div');
  box.setAttribute('role', 'alert');
  box.className = 'fatal-message';
  box.style.cssText =
    `position:fixed;inset:0;z-index:20;display:grid;place-items:center;padding:24px;background:${PALETTE.bg};` +
    `color:${PALETTE.ink};font-family:${FONTS.body};text-align:center`;
  const panel = document.createElement('div');
  panel.style.cssText = `max-width:34rem;padding:28px 24px;background:${PALETTE.panel};border:${UI_SHAPE.border};border-radius:${UI_SHAPE.panelRadius}`;
  const title = document.createElement('h1');
  title.textContent = heading;
  title.style.cssText = `margin:0 0 12px;font-family:${FONTS.display};font-weight:${FONTS.displayWeight};font-size:1.6rem`;
  const body = document.createElement('p');
  body.textContent = HINTS[heading] ?? HINTS[START_FAILED];
  body.style.cssText = 'margin:0 0 12px;line-height:1.45';
  const why = document.createElement('p');
  why.textContent = detail;
  why.style.cssText = `margin:0;font-size:0.9rem;color:${PALETTE.inkDim}`;
  panel.append(title, body, why);
  box.append(panel);
  document.body.append(box);
}
