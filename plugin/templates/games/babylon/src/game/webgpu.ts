// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Babylon.js Lite renders with WebGPU only: there is no WebGL fallback, and createEngine() throws
// without an adapter. Check first and show a clear message instead of a blank page. The same panel
// reports a failed start (assets, WASM, code chunks) and a GPU device loss that could not recover.

import { FONTS, PALETTE, UI_SHAPE } from '../core/constants';

/** Message headings: WebGPU missing or unusable, any other start failure, an unrecoverable device loss. */
export const NEEDS_WEBGPU = 'This game needs WebGPU';
export const START_FAILED = 'The game failed to start';
export const DEVICE_LOST = 'The graphics device was lost';

const HINTS: Record<string, string> = {
  [NEEDS_WEBGPU]: 'Open it in a recent version of Chrome, Edge, Safari or Firefox with WebGPU and hardware acceleration turned on.',
  [START_FAILED]: 'Reload the page to try again.',
  [DEVICE_LOST]: 'Reload the page to continue.',
};

/** Thrown when the WebGPU engine itself cannot start (shown as NEEDS_WEBGPU, not START_FAILED). */
export class WebGPUStartError extends Error {}

/** Why this browser cannot run the game, or null when a WebGPU adapter is available. */
export async function webgpuProblem(): Promise<string | null> {
  if (!('gpu' in navigator) || !navigator.gpu) {
    return window.isSecureContext
      ? 'This browser does not support WebGPU.'
      : 'WebGPU needs a secure page: open the game over https:// or from localhost.';
  }
  try {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return 'WebGPU is supported but no graphics adapter is available (it may be disabled or blocklisted).';
  } catch (err) {
    return `WebGPU could not start: ${err instanceof Error ? err.message : String(err)}`;
  }
  return null;
}

/** Full-screen message that replaces the game: `heading` is one of the constants above, `detail` the reason. */
export function showWebGPUMessage(heading: string, detail: string): void {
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
