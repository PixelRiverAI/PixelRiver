// No loopback server, local storage, launcher bindings or game-supplied HTML. Every request
// is answered in memory or aborted. Only the main frame can reach the editor's transaction API.
import { extname } from 'node:path';
import type { Browser, Route } from 'playwright';
import { resolvePlaywright } from './resolve-playwright.mts';
import { RiverSession } from './river-editor.mts';
import { editorHtml, editorStyle } from './river-layout.mts';
import { riverClient, riverBridge } from './river-editor.page.mjs';

const studio = 'https://studio.invalid';
const game = 'https://player.invalid';
const common = {
  'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), usb=(), serial=(), hid=(), payment=(), clipboard-read=(), clipboard-write=(), display-capture=(), accelerometer=(), magnetometer=(), gyroscope=(), gamepad=(self)',
};
const studioHeaders = { ...common, 'Content-Security-Policy': "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; connect-src 'self'; frame-src " + game + "; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" };
const gameHeaders = {
  ...common, 'Access-Control-Allow-Origin': 'null',
  'Content-Security-Policy': "sandbox allow-scripts; default-src 'none'; script-src " + game + " 'wasm-unsafe-eval'; style-src " + game + " 'unsafe-inline'; img-src " + game + " data: blob:; media-src " + game + " data: blob:; font-src " + game + " data:; connect-src " + game + "; base-uri 'none'; form-action 'none'; frame-ancestors " + studio,
};
const mime: Record<string, string> = {
  '.js':'text/javascript', '.css':'text/css', '.wasm':'application/wasm', '.svg':'image/svg+xml',
  '.png':'image/png', '.webp':'image/webp', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.gif':'image/gif',
  '.ogg':'audio/ogg', '.wav':'audio/wav', '.mp3':'audio/mpeg', '.m4a':'audio/mp4', '.mp4':'video/mp4',
  '.json':'application/json', '.woff2':'font/woff2', '.woff':'font/woff', '.glb':'model/gltf-binary',
};

function playerDocument(session: RiverSession) {
  const { script, files } = session.base;
  if (!/^assets\/[\w.-]+\.js$/.test(script)) throw Error('Expected a single player module under assets/.');
  const styles = [...files.keys()].filter(path => /^assets\/[\w.-]+\.css$/.test(path))
    .map(path => '<link rel="stylesheet" href="/' + path + '">').join('');
  return '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    styles + '<div id="root"></div><script src="/bridge.js"></script><script type="module" src="/' + script + '"></script>';
}

export async function riverPage(browser: Browser, session: RiverSession, testing = false) {
  const context = await browser.newContext({ viewport: testing ? { width: 1360, height: 820 } : null,
    acceptDownloads: false, offline: true, serviceWorkers: 'block', permissions: [] });
  const page = await context.newPage();
  const hostFiles = new Map<string, [string, string | Buffer]>([
    ['/', ['text/html; charset=utf-8', editorHtml]], ['/editor.css', ['text/css', editorStyle]],
    ['/editor.js', ['text/javascript; charset=utf-8', '(' + riverClient.toString() + ')()']],
  ]);
  const cover = session.base.files.get('cover.webp');
  if (cover) hostFiles.set('/cover.webp', ['image/webp', cover]);
  const player = playerDocument(session);
  const serve = async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const frame = req.frame();
    const main = page.mainFrame();
    if (frame === main && url.origin === studio) {
      // Capture only the isolated player, at the editor's request. The studio previews
      // the exact cover before writing. No screenshot route is available to games.
      if (session.editable && req.method() === 'POST' && url.pathname === '/preview' && req.resourceType() === 'fetch') {
        const body = await page.locator('#screen.capturing #player').screenshot({ scale: 'css', timeout: 2000 });
        return route.fulfill({ headers: studioHeaders, contentType: 'image/png', body });
      }
      if (req.method() === 'POST' && url.pathname === '/edit' && req.resourceType() === 'fetch') {
        const body = req.postDataBuffer();
        if (!body || body.length > 1_000_000) return route.abort();
        try {
          const request: unknown = JSON.parse(body.toString());
          return route.fulfill({ headers: studioHeaders, json: session.command(request) });
        } catch (error) {
          return route.fulfill({ status: 400, headers: studioHeaders,
            json: { error: error instanceof Error ? error.message : 'Cannot apply that change.' } });
        }
      }
      const entry = hostFiles.get(url.pathname);
      if (req.method() === 'GET' && entry) return route.fulfill({ contentType: entry[0], body: entry[1], headers: studioHeaders });
    }
    if (frame.parentFrame() === main && url.origin === game && req.method() === 'GET') {
      const path = url.pathname.slice(1);
      if (req.isNavigationRequest()) {
        if (path === 'index.html') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: player, headers: gameHeaders });
      } else if (path === 'bridge.js') {
        return route.fulfill({ contentType: 'text/javascript', body: '(' + riverBridge.toString() + ')()', headers: gameHeaders });
      } else if (path.startsWith('assets/') || path === 'objects.json' || path === 'cover.webp') {
        const bytes = session.base.files.get(path) ?? (session.approved.has(path) ? session.assets.get(path)?.bytes : undefined);
        if (bytes) return route.fulfill({ contentType: mime[extname(path).toLowerCase()] ?? 'application/octet-stream', body: bytes, headers: gameHeaders });
      }
    }
    return route.abort('blockedbyclient');
  };
  await context.route('**/*', route => serve(route).catch(() => route.abort().catch(() => {})));
  await context.routeWebSocket(/.*/, socket => socket.close());
  page.on('filechooser', chooser => void chooser.setFiles([]).catch(() => {}));
  context.on('page', popup => { if (popup !== page) void popup.close().catch(() => {}); });
  await page.goto(studio + '/');
  return page;
}

export async function openRiver(session: RiverSession) {
  // Never resolve Playwright from a downloaded project or the directory holding the release.
  const pw = resolvePlaywright('');
  if (!pw) throw Error('Install Playwright globally and run playwright install chromium for the offline release editor.');
  const browser = await pw.chromium.launch({ headless: false, chromiumSandbox: true,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'] });
  try {
    const page = await riverPage(browser, session);
    page.once('close', () => void browser.close());
  } catch (error) { await browser.close(); throw error; }
}
