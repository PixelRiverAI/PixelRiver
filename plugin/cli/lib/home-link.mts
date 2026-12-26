// The Home page's address: whether a game's Home page runs, starting one, and which link a command prints for the
// owner. One page per game (kind `home`, named from the game's folder), on the game's own port.
//
// Which link a command prints is decided here, in `ownerLink`:
//
//   Home's server                | a tab asked it in the last 150 s | the link                                   | and
//   not running                  |                                  | a tokened link from a new server           | the browser opens
//   running                      | yes                              | plain address for a row, fresh entry for explicit Home | keep the tab
//   running                      | no                               | a tokened link from a server that replaces | the browser opens
//   running, another CLI version | any                              | a tokened link from a server that replaces | the browser opens
//
// "Running" is asked of the address (`GET /alive/<ticket id>`), never of a process id. The tokened link holds the
// page's token and goes only to the browser launch and to the command's own output; the plain address
// (`http://127.0.0.1:<port>/`) holds no secret, and opens the page only in a browser that already holds its session.
import http from 'node:http';
import path from 'node:path';
import { isoDateTime } from './dates.mts';
import { field } from './guards.mts';
import { TAB_SEEN_MS, tabSeen } from './listening.mts';
import { getVersion } from './paths.mts';
import { projectPageName } from './play.mts';
import { pixelriverHome } from './services/home.mts';
import { homeEntry, openBrowser, readTicketResult, startDetachedPage, ticketFile, updateTicket } from './services/pages.mts';
import { gameHash } from './turns.mts';

/** The Home page's kind (./home-page.mts registers it). */
export const HOME_KIND = 'home';
/** Home stops this long after the last request from a tab and the last PixelRiver command for the game. */
export const HOME_IDLE_MS = 8 * 60 * 60 * 1000;
/** And this long after it started, in any case. */
export const HOME_MAX_MS = 7 * 24 * 60 * 60 * 1000;
/** A tab counts as open when it asked its server anything this recently (a hidden tab asks once a minute). */
export const TAB_SEEN_SEC = TAB_SEEN_MS / 1000;
/** How long the question "does it run" waits for an answer. */
const ALIVE_TIMEOUT_MS = 1500;
/** A command touches the ticket at most this often. */
const TOUCH_EVERY_MS = 60_000;
const LOOPBACK = '127.0.0.1';

/** The page name of a game's Home page. */
export const homePageName = (root: string) => projectPageName(HOME_KIND, root);

/** `GET url` as JSON within `timeoutMs`: `{ status, body }`, or null when nothing answers. */
function getJson(url: string, timeoutMs: number) {
  return new Promise<{ status: number | undefined; body: unknown } | null>((resolve) => {
    let done = false;
    const finish = (value: { status: number | undefined; body: unknown } | null) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    let req;
    try {
      req = http.get(url, { agent: false, headers: { accept: 'application/json', connection: 'close' }, timeout: timeoutMs }, (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c) => {
          size += c.length;
          if (size <= 4096) chunks.push(c);
        });
        res.on('end', () => {
          let body = null;
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch {
            body = null;
          }
          finish({ status: res.statusCode, body });
        });
        res.on('error', () => finish(null));
      });
    } catch {
      finish(null);
      return;
    }
    req.on('timeout', () => req.destroy());
    req.on('error', () => finish(null));
  });
}

/**
 * Does this game's Home page run? Asked of its address: `{ running: true, port, seenSec, version, id }` when the
 * server of the current ticket answers (`seenSec`: how long ago a tab asked it anything, null when none has;
 * `version`: the CLI version that started it), else `{ running: false, port: null, seenSec: null }`. A process id is
 * never read: a ticket whose server is gone answers nothing, whatever it says.
 * @param home the PixelRiver home
 * @param root the game's folder
 */
export async function homeAlive(home: string, root: string, { timeoutMs = ALIVE_TIMEOUT_MS }: { timeoutMs?: number } = {}) {
  const off = { running: false as const, port: null, seenSec: null };
  let read;
  try {
    read = readTicketResult(home, HOME_KIND, homePageName(root));
  } catch {
    return off;
  }
  const t = read.ticket;
  if (!t || t.state !== 'pending' || typeof t.port !== 'number' || !Number.isSafeInteger(t.port) || t.port < 1 || t.port > 65535 || typeof t.id !== 'string') return off;
  const got = await getJson(`http://${LOOPBACK}:${t.port}/alive/${t.id}`, timeoutMs);
  if (!got || got.status !== 200 || typeof got.body !== 'object' || got.body === null) return off;
  const seen = field(got.body, 'seen');
  return { running: true as const, port: t.port, seenSec: typeof seen === 'number' && Number.isFinite(seen) && seen >= 0 ? seen : null, version: typeof field(t.payload, 'version') === 'string' ? field(t.payload, 'version') : null, id: t.id, entries: Array.isArray(t.homeLinks) };
}

/**
 * Tell a running Home page that a command for its game ran (the ticket's `touchedAt`, which the server reads on its
 * ticket poll): it stays up while commands keep coming. Written at most once a minute; never throws.
 * @returns whether the ticket was written
 */
export function touchHome(root: string, { home, env = process.env, now = new Date() }: { home?: string; env?: Record<string, string | undefined>; now?: Date } = {}): boolean {
  try {
    const dir = home ?? pixelriverHome(env);
    const name = homePageName(root);
    const t = readTicketResult(dir, HOME_KIND, name).ticket;
    if (!t || t.state !== 'pending') return false;
    // touchedAt and id: as the Home ticket's writers left them (touchHome writes touchedAt as an ISO time), not checked
    const last = Date.parse((t.touchedAt ?? '') as string);
    if (Number.isFinite(last) && now.getTime() - last < TOUCH_EVERY_MS) return false;
    return updateTicket(ticketFile(dir, HOME_KIND, name), t.id as string, { touchedAt: isoDateTime(now) }, { ifPending: true });
  } catch {
    return false;
  }
}

/**
 * A place in Home as the fragment of an address: `/review/target-images` gives `#/review/target-images`. A heading of a
 * wiki page follows the place's first `#` and keeps it as written, each part encoded on its own:
 * `/wiki/design/core-loop#first-30-seconds` gives `#/wiki/design/core-loop#first-30-seconds`, so a `#` inside a part
 * (`%23`) never reads as the heading's (the Home page splits the address at its first `#` before decoding).
 */
const fragment = (to: unknown) => {
  const place = typeof to === 'string' && to.startsWith('/') ? to : '/';
  const hash = place.indexOf('#');
  const where = hash < 0 ? place : place.slice(0, hash);
  return `#${where.split('/').map(encodeURIComponent).join('/')}${hash < 0 ? '' : `#${encodeURIComponent(place.slice(hash + 1))}`}`;
};

/**
 * Start a Home page for the game, replacing one that runs (its tabs then say Home has a newer link), and open it in
 * the browser unless `browser` is false.
 *   `url` is the tokened address
 */
async function startHome(root: string, { home, env, browser, deps }: { home: string; env: Record<string, string | undefined>; browser: boolean; deps: { startPage?: typeof startDetachedPage; openBrowser?: typeof openBrowser } }): Promise<{ url: string; port: number | null; opened: boolean; browser: 'opened' | 'skipped' | 'failed' }> {
  const page = await (deps.startPage ?? startDetachedPage)({
    home,
    kind: HOME_KIND,
    name: homePageName(root),
    // no secret: which game the page is for, and the CLI that serves it (a newer CLI replaces it)
    payload: { game: gameHash(root), version: getVersion() },
    cwd: path.resolve(root),
    env,
    timeoutMs: HOME_MAX_MS,
  });
  let port = null;
  try {
    port = Number(new URL(page.url).port) || null;
  } catch {
    port = null;
  }
  const launch = browser === false ? { ok: false, skipped: true } : await (deps.openBrowser ?? openBrowser)(page.url, { env, cwd: path.resolve(root) });
  return { url: page.url, port, opened: Boolean(launch.ok), browser: launch.ok ? 'opened' : launch.skipped ? 'skipped' : 'failed' };
}

/**
 * The game's Home page, started when it does not run (or runs from another CLI version, or `fresh` asks for a new
 * link). A page that runs is left as it is and its plain address returned; a page that is started is opened in the
 * browser unless `browser` is false.
 * @param root the game's folder
 */
export async function ensureHome(root: string, { home, env = process.env, browser = true, fresh = false, deps = {} }: { home?: string; env?: Record<string, string | undefined>; browser?: boolean; fresh?: boolean; deps?: Record<string, any> } = {}): Promise<{ url: string; tokened: boolean; opened: boolean; started: boolean; port: number | null; seenSec: number | null; browser?: string }> {
  const dir = home ?? pixelriverHome(env);
  const alive = fresh ? null : await (deps.homeAlive ?? homeAlive)(dir, root);
  if (alive?.running && alive.version === getVersion()) {
    touchHome(root, { home: dir, env });
    return { url: `http://${LOOPBACK}:${alive.port}/`, tokened: false, opened: false, started: false, port: alive.port, seenSec: alive.seenSec };
  }
  const started = await startHome(root, { home: dir, env, browser, deps });
  return { url: started.url, tokened: true, opened: started.opened, started: true, port: started.port, seenSec: null, browser: started.browser };
}

/**
 * The link a command prints for the owner, to a place in the game's Home page (`to`: `/`, `/review/<id>`). See the
 * table at the top of this file. Explicit Home commands request an entry that also works in a different browser.
 * When the interview launches a browser, it gets a separate entry so it cannot spend the link printed in chat.
 * @param root the game's folder
 */
export async function ownerLink(root: string, { to = '/', home, env = process.env, browser = true, entry, deps = {} }: Omit<NonNullable<Parameters<typeof ensureHome>[1]>, 'fresh'> & { to?: string; entry?: 'print' | 'print-and-launch' } = {}): Promise<{ url: string; tokened: boolean; opened: boolean; resumed?: boolean; launchUrl?: string }> {
  const dir = home ?? pixelriverHome(env);
  const alive = await (deps.homeAlive ?? homeAlive)(dir, root);
  // the same rule the Stop hook and turn wait judge an open tab by (listening.mts tabSeen)
  const tabOpen = alive.running && alive.version === getVersion() && tabSeen(alive.seenSec === null ? null : alive.seenSec * 1000);
  if (tabOpen && entry && alive.entries) {
    const url = () => `http://${LOOPBACK}:${alive.port}/k/${homeEntry(ticketFile(dir, HOME_KIND, homePageName(root)), alive.id)}${fragment(to)}`;
    return { url: url(), tokened: true, opened: false, resumed: true, ...(entry === 'print-and-launch' ? { launchUrl: url() } : {}) };
  }
  if (tabOpen && !entry) {
    touchHome(root, { home: dir, env });
    return { url: `http://${LOOPBACK}:${alive.port}/${fragment(to)}`, tokened: false, opened: false };
  }
  const started = await startHome(root, { home: dir, env, browser, deps });
  return { url: `${started.url}${fragment(to)}`, tokened: true, opened: started.opened };
}
