// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// What a player reads when the game cannot start (no WebGL or WebGPU, an error while the world is built), instead of a
// blank page, and on a phone held the wrong way when the game has no element of its own for that. Plain text on purpose: it
// must show whatever else broke.

function plainText(...lines: ReadonlyArray<readonly ['h1' | 'p', string]>): HTMLElement {
  const box = document.createElement('div');
  box.setAttribute('role', 'alert');
  box.style.cssText = 'position:fixed;inset:0;z-index:20;overflow:auto;padding:2em;background:#000;color:#fff;font:1.1em/1.5 sans-serif';
  for (const [tag, text] of lines) box.appendChild(document.createElement(tag)).textContent = text;
  return box;
}

export function showFatal(heading: string, detail: string, hint: string): void {
  document.querySelector('.fatal-message')?.remove();
  const box = plainText(['h1', heading], ['p', hint], ['p', detail]);
  box.className = 'fatal-message';
  document.body.append(box);
}

/** Stands in for the game's [data-rotate] element (ui/menu.ts), so a player is never left with a game that does nothing. */
export function plainRotate(way: 'landscape' | 'portrait'): HTMLElement {
  const box = plainText(['p', `Turn your phone ${way === 'landscape' ? 'sideways' : 'upright'}.`]);
  box.dataset.rotate = 'plain';
  return box;
}

/** Why this browser cannot run the game, or null when it can make a WebGL 2 context. */
export function webglProblem(): string | null {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return 'This browser could not create a WebGL 2 context (WebGL may be turned off or the graphics driver blocked).';
    // given back at once: browsers cap the live contexts of a page
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return null;
  } catch (err) {
    return `WebGL could not start: ${err instanceof Error ? err.message : String(err)}`;
  }
}
