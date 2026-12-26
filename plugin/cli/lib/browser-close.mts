// A browser's end, in the two ways it goes wrong on Windows. Every browser playtest.mts launchWebgl gives ends this way,
// and so do the ones launched beside it (gpu-check.mts, the WebGPU launch).
//
// A close() that waits for pictures nobody will see: Chromium leaves only once its graphics process has drawn every
// frame already asked of it. In software (SwiftShader: the processor draws) one frame of a heavy scene takes seconds,
// and beside other busy programs a close took 12 to 46 s. A close that is not through after a moment therefore ends that
// graphics process, and the browser leaves at once.
//
// A page stuck in an endless loop that outlives its browser: when the browser, or the PixelRiver process that drives it,
// is killed outright, the page's own process is told by nobody and turns on for ever (elsewhere it notices and ends;
// Chromium's sandbox would end it, but Playwright launches without one, and it does not start in every agent host). So an
// open browser keeps its processes on record in the game (.pixelriver/locks/chromium-<pid>.json), and what a dead run
// left is ended by the next browser start there or by `pixelriver look --end`: a process only while its pid still belongs
// to the one that started when it was first seen.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync } from 'node:fs';
import path from 'node:path';
import type { Browser, CDPSession } from 'playwright';
import { errorCode, field, isFiniteNumber, isInt, isRecord } from './guards.mts';
import { linkBelowScratch } from './paths.mts';
import { killAllIfSame, LOCKS_DIR, processState, selfIdentity } from './serve.mts';
import { writeJsonAtomic } from './services/ledger.mts';
import { capped } from './three-probe.mts';

/** How long a close may take by itself: with nothing left to draw it takes under a tenth of a second. */
const GRACE_MS = 2000;
/** How long the browser gets to name its graphics process, before the close begins. */
const ASK_MS = 1000;
/** How often an open browser is asked for its processes: well under the slack a start time has (serve.mts SAME_PROCESS_SLACK_MS). */
const LOOK_MS = 1000;
/** A record not touched for this long has the process that wrote it looked up. */
const STALE_MS = 15_000;
const RECORD_RE = /^chromium-\d{1,10}\.json$/;

type Deps = { graceMs?: number; end?: typeof killAllIfSame; root?: string | null; platform?: string; lookMs?: number };
type Known = { pid: number; startedAt: number };

/** The browser's processes now, by kind and pid. */
async function processesOf(cdp: CDPSession): Promise<Array<{ type: unknown; pid: number }>> {
  const list = field(await cdp.send('SystemInfo.getProcessInfo'), 'processInfo');
  return (Array.isArray(list) ? list : []).flatMap((p: unknown) => {
    const pid = field(p, 'id');
    return typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 0 ? [{ type: field(p, 'type'), pid }] : [];
  });
}

/** The browser's graphics process by its pid, and when the browser named it; null when it has none or does not say. */
async function graphicsProcess(browser: Browser): Promise<{ pid: number; at: number } | null> {
  const gpu = (await processesOf(await browser.newBrowserCDPSession())).find((p) => p.type === 'GPU');
  return gpu ? { pid: gpu.pid, at: Date.now() } : null;
}

const isBrowser = (b: unknown): b is Browser => typeof field(b, 'newBrowserCDPSession') === 'function' && typeof field(b, 'close') === 'function';

const removeQuietly = (file: string) => {
  try {
    rmSync(file, { force: true });
  } catch {
    // held for a moment: a later start takes it for a dead run's record and removes it
  }
};

/**
 * Keep `browser`'s processes on record in the game at `root`: each with the moment it was first seen, which is its start
 * to within `lookMs`. `closing` once a close() begins, `closed` once it is through: the record goes. A browser that goes
 * away with neither (it crashed, or was killed) has what it left ended.
 */
function keepRecord(browser: Browser, root: string, { end, lookMs }: { end: typeof killAllIfSame; lookMs: number }): { closing: () => void; closed: () => void } {
  const owner = selfIdentity();
  const known = new Map<number, number>();
  const session = browser.newBrowserCDPSession();
  let file: string | null = null;
  let over = false;
  let asking = false;
  const look = async () => {
    if (asking || over) return;
    asking = true;
    try {
      const list = await processesOf(await session);
      if (over) return;
      const now = new Set(list.map((p) => p.pid));
      const at = Date.now();
      let news = false;
      for (const pid of [...known.keys()]) if (!now.has(pid)) news = known.delete(pid);
      for (const pid of now) {
        if (known.has(pid)) continue;
        known.set(pid, at);
        news = true;
      }
      const own = list.find((p) => p.type === 'browser')?.pid;
      if (file === null && own !== undefined) file = path.join(root, LOCKS_DIR, `chromium-${own}.json`);
      // a folder with no .pixelriver of its own (a picture tool run outside a game) gets none for this
      if (file === null || linkBelowScratch(file) || !existsSync(path.join(root, '.pixelriver'))) return;
      if (news) {
        mkdirSync(path.dirname(file), { recursive: true });
        writeJsonAtomic(file, { owner, processes: [...known].map(([pid, startedAt]) => ({ pid, startedAt })) });
      } else utimesSync(file, new Date(at), new Date(at));
    } catch {
      // the browser is closing, or the folder cannot be written: this browser is not on record
    } finally {
      asking = false;
    }
  };
  void look();
  const timer = setInterval(() => void look(), lookMs);
  timer.unref();
  const closing = () => {
    over = true;
    clearInterval(timer);
  };
  const closed = () => {
    closing();
    if (file !== null) removeQuietly(file);
  };
  browser.on('disconnected', () => {
    if (over) return;
    closed();
    end([...known].map(([pid, startedAt]) => ({ pid, startedAt })));
  });
  return { closing, closed };
}

/**
 * `browser`, its close() as above (a test's stand-in with no protocol session is left as it is). The process it ends is
 * the one the browser named, and only while its pid is still that process (killAllIfSame, `seen`). `root`: the game its
 * processes are kept on record in while it is open (Windows only). The other `deps` (tests): the grace, what ends a
 * process, the system, how often the browser is asked.
 */
export function closesPromptly<B>(browser: B, { graceMs = GRACE_MS, end = killAllIfSame, root = null, platform = process.platform, lookMs = LOOK_MS }: Deps = {}): B {
  if (!isBrowser(browser)) return browser;
  const record = root !== null && platform === 'win32' ? keepRecord(browser, root, { end, lookMs }) : null;
  const close = browser.close.bind(browser);
  browser.close = async (options) => {
    record?.closing();
    const graphics = await capped(graphicsProcess(browser).catch(() => null), ASK_MS);
    const closing = close(options);
    const through = await capped(closing.then(() => true), graceMs, false);
    if (!through && graphics) end([{ pid: graphics.pid, startedAt: graphics.at }], { seen: true });
    try {
      await closing;
    } finally {
      record?.closed();
    }
  };
  return browser;
}

/** A record as read from its file (untrusted until checked), or null. */
function recordOf(file: string): { owner: Known; processes: Known[] } | null {
  const known = (v: unknown): v is Known => isRecord(v) && isInt(v.pid) && isFiniteNumber(v.startedAt);
  try {
    const v: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return isRecord(v) && known(v.owner) && Array.isArray(v.processes) ? { owner: v.owner, processes: v.processes.filter(known) } : null;
  } catch {
    return null;
  }
}

/** No process has this pid (an existence check: nothing is sent). */
function noSuchPid(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (err) {
    return errorCode(err) === 'ESRCH';
  }
}

/**
 * End what the browsers of dead runs of the game at `root` left running, and remove their records; how many processes
 * that ended. A record whose run still goes, or may, is left alone.
 */
export function clearLeftBrowsers(root: string, { end = killAllIfSame, state = (o: Known) => processState(o.pid, o.startedAt, {}), now = Date.now() }: { end?: typeof killAllIfSame; state?: (owner: Known) => ReturnType<typeof processState>; now?: number } = {}): number {
  const dir = path.join(root, LOCKS_DIR);
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => RECORD_RE.test(n));
  } catch {
    return 0;
  }
  let ended = 0;
  for (const name of names) {
    const file = path.join(dir, name);
    if (linkBelowScratch(file)) continue;
    const r = recordOf(file);
    const touched = statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    if (r && !noSuchPid(r.owner.pid) && (now - touched <= STALE_MS || state(r.owner) !== 'gone')) continue;
    if (r?.processes.length) ended += end(r.processes).length;
    removeQuietly(file);
  }
  return ended;
}
