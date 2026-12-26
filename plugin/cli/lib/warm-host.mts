// The warm browser of a game: one process (the hidden command `_warm-host`, started detached) that keeps a browser on the
// machine's graphics card, the game's dev server and the open play sessions between CLI calls, so a look takes seconds
// and a player can make one move at a time (`pixelriver look`, `pixelriver playtest step`).
//
// The commands talk to it through files in .pixelriver/warm/, never a port: a command writes inbox/<id>.json, the host
// answers in outbox/<id>.json (and says what it waits for in outbox/<id>.log). host.json names the host: made by an
// exclusive create, its heartbeat kept fresh, judged by pid plus process start time as the other records here are, so a
// game never has two and a killed one is taken over. The host works on one request at a time; while it does, it still
// answers where a session stands and takes an end (of a session, or of the browser), which cuts the request short.
//
// Whatever the game's code does, a request ends: each page call of a move has a limit of its own, a page that answers
// nothing any more closes with its session, and the page work of a request as a whole is cut once it is past its limit
// and its page answers nothing, or past REQUEST_MAX_MS however well it answers (limited). Cut, its pages are closed
// first, then its command is told why and its turn at the game's browser is given back.
//
// It never keeps the machine from others: for each request it takes its turn at the game's browser (browser-run.mts) and
// gives it back, so the scenario gate and the other browser runs of the game wait at most for one move or look, and it
// waits for them; between requests its pages stand (the kit's clock is paused). It never stays for good: a session
// nobody moved for its idle time closes, the last session's end closes the browser, a browser with no session closes
// after HOST_IDLE_MS, and the host ends with the game folder it serves. Its own children end with it: the browser on its
// closed pipe, the dev server by its record (serve.mts reapDevServers), a page stuck in its own code by the browser's
// (browser-close.mts).
import { spawn as nodeSpawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Browser, BrowserContext } from 'playwright';
import { inBrowserTurn } from './browser-run.mts';
import { ensureLocalDir } from './build-cache.mts';
import { createExclusive, takeOverFile } from './exclusive-file.mts';
import { errorCode, errorMessage, field, isRecord } from './guards.mts';
import { checkKitTarget, PAGE_SILENT_MS, resolveKitTarget, servesFiles, stopsAnswering } from './kit-driver.mts';
import { lookAt } from './look.mts';
import { CliError } from './output.mts';
import type { RendererInfo } from './page-watch.mts';
import { CLI_ROOT, linkBelowScratch } from './paths.mts';
import { launchForPictures, rendererName } from './picture-browser.mts';
import { openPlaySession, parseMoves, turnFrames } from './play-session.mts';
import type { PlaySession, TurnReport } from './play-session.mts';
import { isPortOpen } from './playtest.mts';
import { PLAYWRIGHT_INSTALL_HINT, resolvePlaywright } from './resolve-playwright.mts';
import { processState, selfIdentity } from './serve.mts';
import { writeJsonAtomic } from './services/ledger.mts';
import { makeRedactor } from './services/redact.mts';
import { capped } from './three-probe.mts';
import { parseSizes } from './viewports.mts';

type Env = Record<string, string | undefined>;

export const WARM_DIR = path.join('.pixelriver', 'warm');
/** Where a session's pictures go: .pixelriver/step/<session>/. */
export const STEP_DIR = path.join('.pixelriver', 'step');
const hostFile = (root: string) => path.join(root, WARM_DIR, 'host.json');
const LOG_FILE = path.join(WARM_DIR, 'host.log');
const inbox = (root: string) => path.join(root, WARM_DIR, 'inbox');
const outbox = (root: string) => path.join(root, WARM_DIR, 'outbox');
/** The request and answer files' shape: a host and a command that disagree do not talk. */
const PROTOCOL = 1;
/** A session nobody moved for this many minutes closes (`--idle`). */
export const SESSION_IDLE_MIN = 20;
/** A browser with no open session closes this long after its last use. */
const HOST_IDLE_MS = 10 * 60_000;
const BEAT_MS = 2_000;
/** A heartbeat older than this has its process looked up. */
const STALE_MS = 15_000;
const POLL_MS = 100;
/** Between two looks for the game's browser to be free: a move is short, so its turn is looked for often. */
const TURN_POLL_MS = 500;
/** An answer nobody fetched is removed after this. */
const ANSWER_KEPT_MS = 10 * 60_000;
/**
 * How long a request works on its pages before they are asked whether they still answer (starting the game and the browser
 * have limits of their own): a move's grows with its frames, at a third of real time, and a look's with its pictures. One
 * whose pages answer is slow, not stuck: it goes on, asked again every STILL_THERE_MS, up to REQUEST_MAX_MS in all, far
 * under the wait of a scenario gate (browser-run.mts BROWSER_WAIT_MS).
 */
const OPEN_LIMIT_MS = 4 * 60_000;
const MOVE_LIMIT_MS = 2 * 60_000;
const MOVE_FRAME_LIMIT_MS = 50;
const LOOK_PICTURE_LIMIT_MS = 75_000;
const STILL_THERE_MS = 15_000;
const REQUEST_MAX_MS = 10 * 60_000;
/** The pictures of a look that names none (look.mts: the title and up to five setups). */
const LOOK_UNNAMED = 6;
/** The longest a page or the browser gets to close; one that does not is given up on. */
const CLOSE_MS = 10_000;
/** A cut request that has had no page open for this long opens none any more. */
const NO_PAGE_MS = 500;
const MAX_LOG_BYTES = 256 * 1024;
/** How long a command waits for its answer: under the two minutes many agent hosts give a shell command. */
export const WAIT_S = 110;
/** A session's name: a folder name of its own. */
export const SESSION_NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

/** Where the game runs (kit-driver.mts KitTargetOptions): the dev server unless told otherwise. */
export type WarmTarget = { url: string | null; dir: string | null; cmd: string | null; port: number | null; preview: boolean; reuseBuild: boolean };
export type WarmRequest =
  | { op: 'open'; session: string; from: string | null; seed: number; size: string | null; idleMin: number; target: WarmTarget | null }
  | { op: 'move'; session: string; moves: string }
  | { op: 'show'; session: string | null }
  | { op: 'end'; session: string }
  | { op: 'look'; names: string[]; frames: number; size: string | null; beside: string | null; target: WarmTarget }
  | { op: 'stop' };
/** An open session as the commands show it; `playing`: since when a move of it plays, else null. */
export type SessionInfo = { name: string; from: string | null; turn: number; closesAt: string; last: TurnReport | null; playing: string | null };
type HostRecord = { protocol: number; pid: number; startedAt: number; at: string; renderer: string | null; busy: string | null };

const fail = (message: string, code: string, fix: string) => new CliError(message, 1, { error: { code, fix } });
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)));
const reason = (err: unknown) => String(errorMessage(err) ?? err).split('\n')[0];

/** A file's JSON, or null when it is missing, being written or damaged. */
function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

const removeQuietly = (file: string) => {
  try {
    rmSync(file, { force: true });
  } catch {
    // held by a reader for a moment: the host's sweep removes it later
  }
};

function recordOf(v: unknown): HostRecord | null {
  if (!isRecord(v) || typeof v.pid !== 'number' || !Number.isInteger(v.pid) || typeof v.startedAt !== 'number' || typeof v.at !== 'string' || !Number.isFinite(Date.parse(v.at))) return null;
  return { protocol: typeof v.protocol === 'number' ? v.protocol : 0, pid: v.pid, startedAt: v.startedAt, at: v.at, renderer: typeof v.renderer === 'string' ? v.renderer : null, busy: typeof v.busy === 'string' ? v.busy : null };
}

/** No process has this pid (an existence check: nothing is sent). One that has it may still be another: processState tells. */
function noSuchPid(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (err) {
    return errorCode(err) === 'ESRCH';
  }
}

/** The game's warm host while it runs: a fresh heartbeat, or a stale one whose process is provably the same; else null. */
export function liveHost(root: string, { now = Date.now() }: { now?: number } = {}): HostRecord | null {
  const r = recordOf(readJson(hostFile(root)));
  if (!r || noSuchPid(r.pid)) return null;
  if (now - Date.parse(r.at) <= STALE_MS) return r;
  return processState(r.pid, r.startedAt, {}) === 'same' ? r : null;
}

// ------------------------------------------------------------------------------------------------ the commands' side

/** Start the game's warm host, detached: it outlives the command. One that finds a live host leaves at once. */
export function startWarmHost(root: string, { env = process.env, spawn = nodeSpawn }: { env?: Env; spawn?: typeof nodeSpawn } = {}): ChildProcess {
  // its working folder is the person's own, so the host holds no handle on the game's folder
  const child = spawn(process.execPath, [path.join(CLI_ROOT, 'pixelriver.mjs'), '_warm-host', '--cwd', root], { cwd: os.homedir(), env, detached: true, stdio: 'ignore', windowsHide: true, shell: false });
  child.on('error', () => {}); // said below: no host answers
  child.unref();
  return child;
}

/** The last lines of the host's log, for a host that did not answer. */
function logTail(root: string, n = 3): string {
  try {
    return readFileSync(path.join(root, LOG_FILE), 'utf8').trim().split(/\r?\n/).slice(-n).join(' | ');
  } catch {
    return 'it wrote no log';
  }
}

/**
 * Ask the game's warm host and wait for its answer; `open` and `look` start a host when none runs, the others never do.
 * `say` gets the lines it waits with; null when no host runs to ask. Refused as the host refused it; after `waitMs` the request is taken back when it was
 * not started yet, else the host goes on with it alone and `pixelriver playtest step <session>` shows how it ended.
 * An end that closes the browser is answered at once and waited for here: the host's record goes last, when the dev
 * server it started has stopped or is another run's, so the command after this one finds the game's port settled.
 */
export async function askWarmHost(root: string, request: WarmRequest, { waitMs = WAIT_S * 1000, say = () => {}, env = process.env, start = startWarmHost }: { waitMs?: number; say?: (line: string) => void; env?: Env; start?: typeof startWarmHost } = {}): Promise<unknown> {
  if (linkBelowScratch(path.join(outbox(root), 'x'))) throw fail(`a link or junction is on the way to ${WARM_DIR}, so no warm browser is used`, 'scratch-link', 'make every folder below .pixelriver an ordinary folder inside the project');
  const starts = request.op === 'open' || request.op === 'look';
  const found = liveHost(root);
  if (!found && !starts) return null;
  if (found && found.protocol !== PROTOCOL) throw fail('this game\'s warm browser was started by another version of PixelRiver', 'warm-version', `run it again once that browser has closed itself (at most ${SESSION_IDLE_MIN} min after its last move)`);
  ensureLocalDir(root);
  mkdirSync(inbox(root), { recursive: true });
  mkdirSync(outbox(root), { recursive: true });
  const id = `${Date.now()}-${randomBytes(4).toString('hex')}`;
  const asked = path.join(inbox(root), `${id}.json`);
  const answer = path.join(outbox(root), `${id}.json`);
  const lines = path.join(outbox(root), `${id}.log`);
  const until = Date.now() + waitMs;
  writeJsonAtomic(asked, { id, pid: process.pid, until, request });
  let said = 0;
  const relay = () => {
    try {
      const text = readFileSync(lines, 'utf8');
      for (const l of text.slice(said).split('\n').filter(Boolean)) say(l);
      said = text.length;
    } catch {
      // nothing said yet
    }
  };
  let started = 0;
  let lookAgain = 0;
  try {
    for (;;) {
      relay();
      const got = readJson(answer);
      if (isRecord(got)) {
        if (got.ok === true) {
          while (found && field(got.data, 'browserClosed') === true && recordOf(readJson(hostFile(root)))?.pid === found.pid && !noSuchPid(found.pid)) {
            if (Date.now() >= until) throw fail(`the warm browser is still closing after ${Math.round(waitMs / 1000)} s (${WARM_DIR.replaceAll('\\', '/')}/host.log: ${logTail(root)})`, 'warm-slow', 'run it again: it returns once that browser is closed');
            await sleep(POLL_MS);
          }
          return got.data;
        }
        const fix = typeof got.fix === 'string' ? got.fix : undefined;
        throw new CliError(String(got.message ?? 'the warm browser refused'), got.code === 2 ? 2 : 1, { error: { ...(typeof got.error === 'string' ? { code: got.error } : {}), ...(fix ? { fix } : {}) } });
      }
      if (Date.now() >= lookAgain) {
        // a host that just started needs a moment before its record is there
        lookAgain = Date.now() + 1000;
        if (!liveHost(root)) {
          // it was closing as the command came, and never took the request: the same as none
          if (!starts && existsSync(asked)) return null;
          if (!starts || started >= 2) throw fail(`the warm browser ended before it answered (${WARM_DIR.replaceAll('\\', '/')}/host.log: ${logTail(root)})`, 'warm-gone', 'run the command again');
          started += 1;
          start(root, { env });
          lookAgain = Date.now() + 8000;
        }
      }
      if (Date.now() >= until) {
        const waiting = existsSync(asked);
        const busy = liveHost(root)?.busy;
        const s = Math.round(waitMs / 1000);
        const [does, whose] = (busy ?? '').split(' ');
        const cut = whose ? `; pixelriver playtest step ${whose} end cuts it short` : does === 'look' ? '; pixelriver look --end cuts it short' : '';
        throw waiting
          ? fail(`not started after ${s} s, and taken back: the warm browser is still ${busy ? `busy with ${busy}` : 'starting'}`, 'warm-busy', `run it again, or give it longer with --wait <seconds>${cut}`)
          : fail(`still at it after ${s} s`, 'warm-slow', 'session' in request && request.session ? `it goes on alone: pixelriver playtest step ${request.session} shows where it stands${cut}` : `run it again with --wait <seconds>${cut}`);
      }
      await sleep(POLL_MS);
    }
  } finally {
    for (const f of [asked, answer, lines]) removeQuietly(f);
  }
}

// ------------------------------------------------------------------------------------------------ the host

type Envelope = { id: string; pid: number; until: number; request: WarmRequest };
const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const whole = (v: unknown, or: number): number => (typeof v === 'number' && Number.isInteger(v) ? v : or);

function targetOf(v: unknown): WarmTarget {
  return { url: text(field(v, 'url')), dir: text(field(v, 'dir')), cmd: text(field(v, 'cmd')), port: typeof field(v, 'port') === 'number' ? whole(field(v, 'port'), 0) : null, preview: field(v, 'preview') === true, reuseBuild: field(v, 'reuseBuild') === true };
}

/** A request as read from its file, checked; null for anything else. */
function envelopeOf(v: unknown): Envelope | null {
  if (!isRecord(v) || typeof v.id !== 'string' || !/^\d+-[0-9a-f]{8}$/.test(v.id) || typeof v.pid !== 'number' || typeof v.until !== 'number' || !isRecord(v.request)) return null;
  const r = v.request;
  const session = text(r.session);
  const named = session !== null && SESSION_NAME.test(session) ? session : null;
  let request: WarmRequest | null = null;
  if (r.op === 'stop') request = { op: 'stop' };
  else if (r.op === 'show') request = { op: 'show', session: named };
  else if (r.op === 'end' && named) request = { op: 'end', session: named };
  else if (r.op === 'move' && named && typeof r.moves === 'string') request = { op: 'move', session: named, moves: r.moves };
  else if (r.op === 'open' && named) request = { op: 'open', session: named, from: text(r.from), seed: whole(r.seed, 1), size: text(r.size), idleMin: whole(r.idleMin, SESSION_IDLE_MIN), target: isRecord(r.target) ? targetOf(r.target) : null };
  else if (r.op === 'look' && Array.isArray(r.names)) request = { op: 'look', names: r.names.filter((n) => typeof n === 'string'), frames: whole(r.frames, 60), size: text(r.size), beside: text(r.beside), target: targetOf(r.target) };
  return request && { id: v.id, pid: v.pid, until: v.until, request };
}

type Served = Awaited<ReturnType<typeof resolveKitTarget>>;
type Held = { play: PlaySession; at: number; idleMs: number; target: WarmTarget; stop: () => Promise<void> };
/** The request being served: `why` it was cut short, or null; `within` ends a wait of it with the cut. */
type Running = {
  op: WarmRequest['op']; session: string | null; since: string; why: CliError | null; cutting: Promise<void> | null;
  within: <T>(work: Promise<T>) => Promise<T>; leave: () => void;
  /** Its page work: whether it still goes on, and the contexts that were open before it (null: none has begun). */
  working: boolean; had: ReadonlySet<BrowserContext> | null;
};
/** The requests answered while another is served. */
const ASIDE: readonly string[] = ['show', 'end', 'stop'];

function runningOf(r: WarmRequest): Running {
  let leave = () => {};
  const left = new Promise<void>((resolve) => { leave = resolve; });
  const run: Running = {
    op: r.op, session: 'session' in r ? r.session : null, since: new Date().toISOString(), why: null, cutting: null, working: false, had: null, leave,
    within: (work) => {
      work.catch(() => {}); // it may fail after the cut, with nobody waiting for it
      return Promise.race([work, left.then((): never => { throw run.why ?? new Error('cut short'); })]);
    },
  };
  return run;
}

/** The host's parts a test replaces: the browser, the served game, a session's page, the clock, the idle time and a request's limit. */
export type WarmDeps = {
  launch?: (dir: string, env: Env) => Promise<{ browser: Browser; renderer: RendererInfo }>;
  serve?: (root: string, target: WarmTarget, env: Env) => Promise<Served>;
  openPlay?: typeof openPlaySession;
  look?: typeof lookAt;
  now?: () => number;
  idleMs?: number;
  limitMs?: number;
};

const DEFAULT_TARGET: WarmTarget = { url: null, dir: null, cmd: null, port: null, preview: false, reuseBuild: false };

async function launchHere(dir: string, env: Env) {
  const pw = resolvePlaywright(dir, { game: true });
  if (!pw) throw new CliError(PLAYWRIGHT_INSTALL_HINT, 1);
  return launchForPictures(pw, { dir, env });
}

/** Serve the game for a request (kit-driver.mts resolveKitTarget; an unchanged preview build is served again as it is). */
async function serveHere(root: string, target: WarmTarget, env: Env): Promise<Served> {
  const where = { dir: target.dir, url: target.url, cmd: target.cmd, port: target.port, preview: target.preview };
  checkKitTarget(root, { ...where, projectRoot: root });
  return resolveKitTarget({ cwd: root, ...where, reuseBuild: target.reuseBuild || target.preview, env, projectRoot: root });
}

/** One look size (`--size`): a name or WxH, desktop by default. */
function viewportOf(size: string | null) {
  const list = parseSizes(size ?? 'desktop');
  if (list.length !== 1) throw new CliError(`one size at a time (got ${list.map((v) => v.id).join(', ')})`, 2);
  return list[0];
}

/** The turn a session's pictures number on from: the highest there is (an earlier session of the name keeps its own). */
function lastTurn(dir: string): number {
  try {
    return readdirSync(dir).reduce((n, f) => Math.max(n, Number(/^t(\d+)/.exec(f)?.[1] ?? 0)), 0);
  } catch {
    return 0;
  }
}

/**
 * Be the game's warm host until nothing needs it: 'held' at once when another one is. Serves the requests in its inbox
 * one at a time, in the order they came; the ASIDE ones at once, also while another is served.
 */
export async function runWarmHost(root: string, { env = process.env, log = () => {}, deps = {} }: { env?: Env; log?: (line: string) => void; deps?: WarmDeps } = {}): Promise<'held' | 'done'> {
  const now = deps.now ?? Date.now;
  const idleMs = deps.idleMs ?? HOST_IDLE_MS;
  const file = hostFile(root);
  ensureLocalDir(root);
  const me: HostRecord = { protocol: PROTOCOL, ...selfIdentity(), at: new Date().toISOString(), renderer: null, busy: null };
  if (linkBelowScratch(file)) return 'held';
  if (!createExclusive(file, `${JSON.stringify(me)}\n`)) {
    if (liveHost(root)) return 'held';
    takeOverFile(file, (t) => {
      const r = recordOf(t === null ? null : safeParse(t));
      return r === null || r.pid === me.pid || noSuchPid(r.pid) || processState(r.pid, r.startedAt, {}) !== 'same';
    });
    if (!createExclusive(file, `${JSON.stringify(me)}\n`)) return 'held';
  }
  const beat = () => {
    me.at = new Date().toISOString();
    try {
      writeJsonAtomic(file, me);
    } catch {
      // a missed beat only makes the record look older
    }
  };
  const timer = setInterval(beat, BEAT_MS);
  mkdirSync(inbox(root), { recursive: true });
  mkdirSync(outbox(root), { recursive: true });
  log(`host ${me.pid} started`);

  const sessions = new Map<string, Held>();
  const shared = new Map<string, Served>();
  // an object: its field is set inside the helpers below, which the checker does not follow
  const opened: { warm: { browser: Browser; renderer: RendererInfo } | null } = { warm: null };
  let usedAt = now();
  let ended = false;
  // the request being served (never an ASIDE one), and the starts of a server or a browser under way (one may outlive its cut request)
  const at: { run: Running | null } = { run: null };
  const starting = new Set<Promise<unknown>>();
  const started = <T,>(work: Promise<T>): Promise<T> => {
    const watched = work.catch(() => {}).finally(() => starting.delete(watched));
    starting.add(watched);
    return work;
  };

  /** Forget the browser, its sessions with it, and close it: at most CLOSE_MS (one that hangs ends with this process, on its closed pipe). */
  const closeBrowser = async () => {
    const browser = opened.warm?.browser;
    opened.warm = null;
    const held = [...sessions.values()];
    sessions.clear();
    for (const s of held) await capped(s.stop().catch(() => {}), CLOSE_MS);
    if (browser) await capped(browser.close().catch(() => {}), CLOSE_MS);
  };
  const browserFor = async (dir: string) => {
    if (opened.warm?.browser.isConnected()) return opened.warm;
    await closeBrowser();
    const fresh = await started((deps.launch ?? launchHere)(dir, env));
    opened.warm = fresh;
    me.renderer = rendererName(fresh.renderer);
    log(`browser on ${me.renderer}`);
    return fresh;
  };
  /** The served game for a target: a server is shared and stays while the host does, a preview build is the caller's to stop. */
  const serveFor = async (target: WarmTarget): Promise<{ served: Served; stop: () => Promise<void> }> => {
    const serve = deps.serve ?? serveHere;
    if (target.preview) {
      const served = await started(serve(root, target, env));
      return { served, stop: () => served.stop().catch(() => {}) };
    }
    const key = JSON.stringify(target);
    const held = shared.get(key);
    // a dev server that went away (stopped by hand, or crashed) is started again, never asked for a page
    const port = held && ['dev-server', 'running-server'].includes(held.kind) ? Number(new URL(held.url).port) : null;
    if (held && (port === null || (await isPortOpen(port)))) return { served: held, stop: async () => {} };
    if (held) await held.stop().catch(() => {});
    const served = await started(serve(root, target, env));
    shared.set(key, served);
    return { served, stop: async () => {} };
  };
  const infoOf = (name: string, s: Held): SessionInfo => ({ name, from: s.play.from, turn: s.play.turn, closesAt: new Date(s.at + s.idleMs).toISOString(), last: s.play.last, playing: at.run?.session === name ? at.run.since : null });
  const drop = async (name: string) => {
    const s = sessions.get(name);
    if (!s) return;
    sessions.delete(name);
    const closed = await capped(s.play.close().then(() => true), CLOSE_MS, false);
    await capped(s.stop().catch(() => {}), CLOSE_MS);
    if (closed) return;
    log(`the page of session ${name} did not close: the browser closes with it`);
    await closeBrowser();
  };
  /** End a request early: its pages close, then its command hears `why`. Only what this host opened for it is closed. */
  const cut = (run: Running, why: CliError): Promise<void> => (run.cutting ??= cutNow(run, why));
  const cutNow = async (run: Running, why: CliError) => {
    run.why = why;
    log(`${run.op}${run.session ? ` ${run.session}` : ''} cut short: ${why.message}`);
    if (run.session !== null) await drop(run.session);
    // a look (or a session that is only opening) has pages of its own, and opens the next one as one ends: closed until
    // its work has ended with them, or opens none any more
    const own = () => (run.op === 'move' ? [] : opened.warm?.browser.contexts() ?? []).filter((c) => run.had !== null && !run.had.has(c));
    const until = Date.now() + CLOSE_MS;
    for (let seen = Date.now(); run.op !== 'move' && run.working && Date.now() < until && Date.now() - seen < NO_PAGE_MS; await sleep(POLL_MS)) {
      const pages = own();
      if (pages.length) seen = Date.now();
      for (const c of pages) void c.close().catch(() => {});
    }
    if (own().length) await closeBrowser();
    run.leave();
  };
  /** Whether the pages a request works on still answer (none open just now: nothing says it is stuck). */
  const answering = async (run: Running): Promise<boolean> => {
    if (run.op === 'move') return (await sessions.get(run.session ?? '')?.play.answers()) ?? true;
    const pages = (opened.warm?.browser.contexts() ?? []).filter((c) => run.had !== null && !run.had.has(c)).flatMap((c) => c.pages());
    return !(await Promise.all(pages.map((p) => stopsAnswering(p, PAGE_SILENT_MS)))).some(Boolean);
  };
  const held = (name: string): Held => {
    const s = sessions.get(name);
    if (!s) throw fail(`no session "${name}" is open${sessions.size ? ` (open: ${[...sessions.keys()].join(', ')})` : ''}`, 'step-no-session', `start it: pixelriver playtest step ${name} new`);
    return s;
  };

  /** The requests answered at once, whatever is being served: where a session stands, the end of one, the end of the browser. */
  const aside = async (r: Extract<WarmRequest, { op: 'show' | 'end' | 'stop' }>): Promise<unknown> => {
    const run = at.run;
    const opening = run?.op === 'open' && !run.why ? run.session : null;
    if (r.op === 'show') {
      if (r.session === null) return { sessions: [...sessions].map(([n, s]) => infoOf(n, s)) };
      if (r.session === opening && !sessions.has(opening)) throw fail(`session "${opening}" is still starting`, 'step-starting', `ask again in a moment; pixelriver playtest step ${opening} end stops it`);
      return infoOf(r.session, held(r.session));
    }
    if (r.op === 'end') {
      const s = sessions.get(r.session);
      const its = run?.session === r.session && !run.why;
      if (its) await cut(run, fail(`session "${r.session}" was ended while it ${run.op === 'open' ? 'started' : 'played this move'} (pixelriver playtest step ${r.session} end)`, 'step-ended', `start again: pixelriver playtest step ${r.session} new`));
      else await drop(r.session);
      if (!sessions.size && (!at.run || at.run.why)) ended = true;
      return { ended: Boolean(s) || its, turns: s?.play.turn ?? 0, left: [...sessions.keys()], browserClosed: ended };
    }
    const open = [...new Set([...sessions.keys(), ...(opening === null ? [] : [opening])])];
    if (open.length) throw fail(`play sessions are still open: ${open.join(', ')}`, 'warm-in-use', `end them first: pixelriver playtest step ${open[0]} end`);
    if (run) await cut(run, fail('the warm browser was closed before this was done (pixelriver look --end)', 'warm-closed', 'run it again'));
    ended = true;
    return { browserClosed: true };
  };

  const handle = async (e: Envelope, say: (line: string) => void, run: Running): Promise<unknown> => {
    const r = e.request;
    if (r.op === 'show' || r.op === 'end' || r.op === 'stop') return aside(r);
    /** Its turn at the game's browser, for this one request: waited for, and given back at the latest when it is cut. */
    const turn = <T,>(command: string, work: () => Promise<T>) => inBrowserTurn(root, { command }, () => run.within(work()), { say, inside: null, pollMs: TURN_POLL_MS, waitMs: Math.max(1000, e.until - Date.now() - 2000), sleep: (ms) => run.within(sleep(ms)) });
    /** The request's page work, cut when it is not through after `ms` and its page answers nothing, or after REQUEST_MAX_MS. */
    const limited = async <T,>(ms: number, what: string, again: string, work: () => Promise<T>): Promise<T> => {
      if (run.why) throw run.why;
      const most = Math.min(REQUEST_MAX_MS, deps.limitMs ?? ms);
      const began = Date.now();
      const s = () => Math.round((Date.now() - began) / 1000);
      run.had = new Set(opened.warm?.browser.contexts());
      run.working = true;
      const past = async () => {
        const there = await answering(run);
        if (!run.working || run.why) return;
        if (!there) return void cut(run, fail(`${what} did not end within ${s()} s and its page answers nothing any more, so the page is closed`, 'warm-stuck', `look for an endless loop, or one very long task, in what the game runs there, then ${again}`));
        const left = REQUEST_MAX_MS - (Date.now() - began);
        if (left <= 0) return void cut(run, fail(`${what} did not end within ${s()} s, though its page still answers: too much for one call, so the page is closed`, 'warm-long', `ask for less at a time (fewer frames in a move, fewer pictures in a look), then ${again}`));
        limit = setTimeout(past, Math.min(STILL_THERE_MS, left));
      };
      let limit = setTimeout(past, most);
      try {
        return await run.within(work());
      } finally {
        clearTimeout(limit);
        run.working = false;
      }
    };
    if (r.op === 'move') {
      const s = held(r.session);
      const steps = parseMoves(r.moves);
      const again = `start again: pixelriver playtest step ${r.session} new${s.play.from ? ` --from ${s.play.from}` : ''}`;
      try {
        const report = await turn(`pixelriver playtest step ${r.session}`, () => limited(MOVE_LIMIT_MS + turnFrames(steps) * MOVE_FRAME_LIMIT_MS, `the move "${r.moves.slice(0, 80)}"`, again, () => s.play.play(steps)));
        s.at = now();
        return { report, info: { ...infoOf(r.session, s), playing: null }, renderer: me.renderer };
      } catch (err) {
        if (run.why || s.play.open) throw err;
        await drop(r.session);
        throw fail(`session "${r.session}" is over (${reason(err)}): its pictures stay in ${STEP_DIR.replaceAll('\\', '/')}/${r.session}/`, 'step-lost', `find what in the game stops its page there, then ${again}`);
      }
    }
    const viewport = viewportOf(r.size);
    if (r.op === 'look') {
      const limit = MOVE_LIMIT_MS + LOOK_PICTURE_LIMIT_MS * (r.names.length || LOOK_UNNAMED);
      return turn('pixelriver look', async () => {
        const { served, stop } = await serveFor(r.target);
        try {
          if (run.why) throw run.why;
          const b = await browserFor(r.target.dir ?? root);
          return await limited(limit, 'the look', 'run it again', async () => ({ ...(await (deps.look ?? lookAt)(b.browser, served.url, b.renderer, { root, names: r.names, frames: r.frames, viewport, beside: r.beside, staticBuild: servesFiles(served) })), served: served.notes, closesAt: new Date(now() + idleMs).toISOString() }));
        } finally {
          await stop();
        }
      });
    }
    return turn(`pixelriver playtest step ${r.session} new`, async () => {
      // the same name again starts over: on the same build or server unless another is asked for
      const target = r.target ?? sessions.get(r.session)?.target ?? DEFAULT_TARGET;
      await drop(r.session);
      const { served, stop } = await serveFor(target);
      try {
        if (run.why) throw run.why;
        const b = await browserFor(target.dir ?? root);
        const dir = path.join(root, STEP_DIR, r.session);
        if (linkBelowScratch(path.join(dir, 'x'))) throw fail(`a link or junction is on the way to ${STEP_DIR}`, 'scratch-link', 'make every folder below .pixelriver an ordinary folder inside the project');
        mkdirSync(dir, { recursive: true });
        return await limited(OPEN_LIMIT_MS, `session "${r.session}" opening`, 'open it again', async () => {
          const play = await (deps.openPlay ?? openPlaySession)(b.browser, served.url, { name: r.session, root, dir, from: r.from, seed: r.seed, viewport, staticBuild: servesFiles(served), turn: lastTurn(dir) });
          if (run.why) {
            await play.close();
            throw run.why;
          }
          const s: Held = { play, at: now(), idleMs: r.idleMin * 60_000, target, stop };
          sessions.set(r.session, s);
          const report = await play.play([]);
          s.at = now();
          return { report, info: { ...infoOf(r.session, s), playing: null }, renderer: me.renderer, served: served.notes };
        });
      } catch (err) {
        if (!run.why) await drop(r.session); // one that was cut closed its session itself: the name may be another's by now
        await stop();
        throw err;
      }
    });
  };

  /** The requests that wait, oldest first (none once the game's folder is gone). */
  const waiting = (): string[] => {
    try {
      return readdirSync(inbox(root)).filter((n) => /^\d+-[0-9a-f]{8}\.json$/.test(n)).sort();
    } catch {
      return [];
    }
  };
  const serveOne = async (name: string, beside = false) => {
    const from = path.join(inbox(root), name);
    const e = envelopeOf(readJson(from));
    if (beside && !(e && ASIDE.includes(e.request.op))) return; // it waits for its turn
    // taken: a command that gives up now knows it was started
    rmSync(from, { force: true });
    if (!e || noSuchPid(e.pid) || Date.now() >= e.until) return; // nobody waits for it
    const lines = path.join(outbox(root), `${e.id}.log`);
    const say = (line: string) => {
      try {
        appendFileSync(lines, `${line.replace(/\s+/g, ' ')}\n`);
      } catch {
        // a line not relayed changes nothing
      }
    };
    const label = 'session' in e.request && e.request.session ? `${e.request.op} ${e.request.session}` : e.request.op;
    const run = runningOf(e.request);
    const main = !ASIDE.includes(e.request.op);
    if (main) {
      at.run = run;
      me.busy = label;
      beat();
    }
    let answer: Record<string, unknown>;
    try {
      const data = await handle(e, say, run);
      if (run.why) throw run.why;
      answer = { ok: true, data: data ?? null };
    } catch (thrown) {
      // cut short: why, not what its closed pages said of it
      await run.cutting;
      const err = run.why ?? thrown;
      const known = err instanceof CliError ? err : null;
      log(`${label}: ${known ? known.message : String(err instanceof Error ? err.stack : err)}`);
      answer = { ok: false, message: known ? known.message : reason(err), code: known?.code ?? 1, error: known?.details?.error?.code ?? null, fix: known?.details?.error?.fix ?? null };
    }
    if (main) {
      at.run = null;
      me.busy = null;
      beat();
    }
    writeJsonAtomic(path.join(outbox(root), `${e.id}.json`), answer);
  };
  /** Serve one request, and meanwhile the ones that wait for none. */
  const serve = async (name: string) => {
    let done = false;
    const work = serveOne(name).finally(() => { done = true; });
    while (!done) {
      await Promise.race([work, sleep(POLL_MS)]);
      for (const n of done ? [] : waiting()) await serveOne(n, true);
    }
    await work;
  };

  /** Close the sessions nobody moved for their idle time, and remove the answers nobody fetched. */
  let sweptAt = 0;
  const sweep = async () => {
    for (const [name, s] of [...sessions]) {
      if (now() - s.at < s.idleMs && s.play.open) continue;
      log(s.play.open ? `session ${name} closed after ${Math.round((now() - s.at) / 60_000)} min without a move` : `session ${name} closed: its page is gone`);
      await drop(name);
    }
    if (Date.now() - sweptAt < 60_000) return;
    sweptAt = Date.now();
    for (const n of readdirSync(outbox(root))) {
      const f = path.join(outbox(root), n);
      const st = statSync(f, { throwIfNoEntry: false });
      if (st && Date.now() - st.mtimeMs > ANSWER_KEPT_MS) removeQuietly(f);
    }
  };

  try {
    while (!ended && existsSync(inbox(root))) {
      const next = waiting()[0];
      if (next !== undefined) {
        await serve(next);
        usedAt = now();
        continue;
      }
      await sweep();
      if (!sessions.size && now() - usedAt >= idleMs) break;
      await sleep(POLL_MS);
    }
  } finally {
    clearInterval(timer);
    // a server or a browser still starting for a request that was cut: closed with the rest, not left behind
    await capped(Promise.all(starting), CLOSE_MS);
    for (const name of [...sessions.keys()]) await drop(name).catch(() => {});
    await closeBrowser();
    for (const s of shared.values()) await s.stop().catch((err: unknown) => log(`the server did not stop: ${reason(err)}`));
    removeQuietly(file);
    log(`host ${me.pid} ended`);
  }
  return 'done';
}

const safeParse = (t: string): unknown => {
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
};

/** The host's own log lines: redacted, a new file once the old one is full. */
export function warmLog(root: string): (line: string) => void {
  const file = path.join(root, LOG_FILE);
  const redact = makeRedactor([]).redact;
  return (line) => {
    try {
      if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > MAX_LOG_BYTES) rmSync(file, { force: true });
      appendFileSync(file, `${new Date().toISOString()} ${redact(line)}\n`);
    } catch {
      // a line that cannot be written is lost
    }
  };
}
