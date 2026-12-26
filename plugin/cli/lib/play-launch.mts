// Play opened from Home: a press on "Play it" starts `pixelriver play` as a child of Home's server, and the game opens
// beside Home, in the browser the button was pressed in. The press opens a tab at once (a browser allows that to a
// press), on Home's own address with `?play=<id>`, a random id only that tab and this server know. The tab says that
// Play opens, asks `api/launch` for it, and goes to the window's address once the child has printed it. A browser
// without tabs (an app's browser pane) opens that page in Home's place, and it leads back to Home. Where none ever
// asked, the default browser opens instead, as `pixelriver play` itself would.
// The window's link stays in this server's memory, is handed over once, and is written nowhere.
import { spawn as nodeSpawn } from 'node:child_process';
import type { SpawnOptions } from 'node:child_process';
import { field } from './guards.mts';
import { playWait } from './play-launch.page.mjs';
import { htmlPage, visibleHtml } from './services/page-html.mts';
import { openBrowser } from './services/pages.mts';
import { iconSvg } from './ui-kit.mts';

/** A press that started Play. `tab`: the id of the tab it opened; `asked`: that tab has asked; `url`: the link, until it is handed over. */
export type Launch = { at: number; state: 'opening' | 'opened' | 'failed'; tab: string | null; asked: boolean; url: string | null };
/** What Home's server keeps of them: the last press, and the last one it refused (whose tab hears why). */
export type LaunchHolder = { launch?: Launch | null; refused?: { tab: string; error: string } | null };
type Env = Record<string, string | undefined>;
/** How the child is started: node:child_process spawn, or a test's stand-in. */
export type LaunchSpawn = (cmd: string, args: string[], o: SpawnOptions) => { once(event: string, fn: () => void): unknown; unref(): void; stdout?: { on(event: 'data', fn: (c: Buffer) => void): unknown } | null };

/** How long a press that started Play counts as on its way (a first build can take minutes). */
export const LAUNCH_MAX_MS = 5 * 60_000;
/** How long a ready window waits for a tab that has not asked yet before the default browser opens it. */
const TAB_ASK_MS = 3000;
/** The most of the child's answer that is read. */
const MAX_ANSWER = 512 * 1024;
const TAB_RE = /^[0-9a-f]{32}$/;
const LINK_RE = /^http:\/\/127\.0\.0\.1:\d{1,5}\/k\/[0-9a-f]{32}$/;

export const launchTab = (value: unknown): string | null => (typeof value === 'string' && TAB_RE.test(value) ? value : null);
/** Is a press that started Play still on its way? */
export const launching = (state: LaunchHolder, now = Date.now()) => state.launch?.state === 'opening' && now - state.launch.at < LAUNCH_MAX_MS;

/** The window's link in what `pixelriver play --json` printed, or null. */
function linkIn(text: string): string | null {
  try {
    const url = field(JSON.parse(text), 'url');
    return typeof url === 'string' && LINK_RE.test(url) ? url : null;
  } catch {
    return null;
  }
}

/** Start `command` (a `pixelriver play` command line, Node first) as a detached child, for the tab `tab`. Throws when it cannot start. */
export function startLaunch(state: LaunchHolder, { command, cwd, env, tab, askMs = TAB_ASK_MS, spawn = nodeSpawn, open = openBrowser }: {
  command: readonly string[]; cwd: string; env: Env; tab: string | null; askMs?: number; spawn?: LaunchSpawn; open?: (url: string, o: { env: Env; cwd: string }) => unknown;
}) {
  const launch: Launch = { at: Date.now(), state: 'opening', tab, asked: false, url: null };
  // --json: the child's answer carries the link; --no-browser: this server decides where the window opens
  const child = spawn(process.execPath, [...command, '--no-browser', '--json'], { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, shell: false });
  state.launch = launch;
  let text = '';
  child.stdout?.on('data', (c: Buffer) => { if (text.length < MAX_ANSWER) text += c.toString('utf8'); });
  child.once('error', () => { launch.state = 'failed'; });
  child.once('close', () => {
    launch.url = linkIn(text);
    launch.state = launch.url ? 'opened' : 'failed';
    const elsewhere = () => {
      if (!launch.url || launch.asked) return;
      const url = launch.url;
      launch.url = null;
      void open(url, { env, cwd });
    };
    if (tab) setTimeout(elsewhere, askMs).unref();
    else elsewhere();
  });
  child.unref();
}

/**
 * What the tab `id` hears: `opening`, `ready` with the link (once), `failed` (with the reason of a press Home refused),
 * or `unknown` while its press has not arrived.
 */
export function launchAnswer(state: LaunchHolder, id: unknown): { state: 'opening' | 'failed' | 'unknown'; error?: string } | { state: 'ready'; url: string } {
  const tab = launchTab(id);
  if (tab && state.refused?.tab === tab) return { state: 'failed', error: state.refused.error };
  const launch = state.launch;
  if (!tab || launch?.tab !== tab) return { state: 'unknown' };
  launch.asked = true;
  if (launch.state === 'opening') return { state: launching(state) ? 'opening' : 'failed' };
  if (!launch.url) return { state: 'failed' };
  const url = launch.url;
  launch.url = null;
  return { state: 'ready', url };
}

const WAIT_CSS = `<style>
.play-wait .closing-icon .ic{animation:play-wait 1.6s var(--ease) infinite}
.play-wait.is-off .closing-icon .ic{animation:none}
@keyframes play-wait{50%{opacity:.35;transform:scale(.88)}}
@media (prefers-reduced-motion:reduce){.play-wait .closing-icon .ic{animation:none}}
</style>`;

/** The page a tab shows while Play opens (`?play=<id>` on Home's address). */
export function renderPlayWait({ game, id, nonce }: { game: string; id: string; nonce?: string }) {
  return htmlPage({
    title: `Opening Play · ${game}`,
    where: 'Play',
    body: `${WAIT_CSS}<section class="closing k-closed play-wait"><div class="closing-icon">${iconSvg('play', 28)}</div><h1 id="wait-title">Opening Play</h1><p class="closing-lead" id="wait-say" role="status">${visibleHtml(game)} starts here in a moment.</p>`
      + `<div class="closing-actions"><a class="btn btn-lg" id="wait-back" href="./" hidden>Back to Studio</a><button class="btn btn-lg" id="wait-close" type="button" hidden>Close this tab</button></div></section>`
      + (nonce ? `<script nonce="${nonce.replace(/[^\w+/=-]/g, '')}">(${playWait.toString()})('${id}')</script>` : ''),
  });
}
