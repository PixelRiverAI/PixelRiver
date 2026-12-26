// `pixelriver playtest`: build/serve the game, drive headless Chromium, and measure what a player would see.
import { spawn } from 'node:child_process';
import type { SpawnOptions } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cp } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { CliError } from './output.mts';
import { errorCode, errorMessage, field, isRecord } from './guards.mts';
import {
  caseMismatchReason, claimDevServer, closeDevServerRecord, devServerGone, devServerLog, devServerRecords, devServerState, forgetDevServer, handOverDevServer, liveDevServerUsers, portHeldByTree, portHolder,
  killAllIfSame, processTree, reapDevServers, reapNotes, recordDevServer, recordDevServerUser, SAME_PROCESS_SLACK_MS, selfIdentity, startStaticServer,
} from './serve.mts';
import { analyzeFrame, decodePng, diffFrames, encodePng, frameDetail } from './png.mts';
import { checkSide, GPU_LAUNCH_TIMEOUT_MS, gpuCheckSkipped, gpuChecking, gpuReason, onMainGpu, PACE_MAX_MS, resolveGpuCheckMode, sessionCheck, wallPace, withGpuBrowser } from './gpu-check.mts';
import { cmdExeEnv, killTree, npmCommand, runProcess, scriptRunEnv, windowsCmdPath } from './proc.mts';
import { chromiumMissing, INSTALL_BROWSER_COMMAND, PLAYWRIGHT_INSTALL_HINT, playwrightMissingHint, resolvePlaywright } from './resolve-playwright.mts';
import { clearLeftBrowsers, closesPromptly } from './browser-close.mts';
import { browserProblem } from './browser-install.mts';
import type { ResolvedPlaywright } from './resolve-playwright.mts';
import { PROJECT_FILE, findProjectRoot, readProject } from './project.mts';
import { stampForPath } from './dates.mts';
import { pixelriverHome } from './services/home.mts';
import { pathLookup, untrustedRoots } from './services/detect.mts';
import { renameWithRetry } from './services/fsutil.mts';
import { contextOptions, DEFAULT_VIEWPORT, orientationNotes, orientationOf, parseSizes, phoneSizesFor, SizeError, sizeRecord } from './viewports.mts';
import type { Viewport } from './viewports.mts';
import {
  assetWarnings, AUDIO_PROBE_SCRIPT, coverageReport, crispnessErrors, mergeLegibility, mergeUiSystem, mergeWarnings, PAD_INIT_SCRIPT, padInfoLine, pixelScale, probeRenderer, readAudioStats, readLegibility, readPadInfo,
  shippedAudio, summarizeAudio, TARGET_PROBE_SCRIPT, watchPage, captureBlock, GL_PROBE_SCRIPT, readCaptureDiagnostics,
} from './page-watch.mts';
import type { PageWatch } from './page-watch.mts';
import { BUILD_LOCK_WAIT_MS, buildNote, PROD_BUILD_DIR, snapshotBuild } from './build-cache.mts';
import { gridBySize, writeSheet } from './sheet.mts';
import { capped } from './three-probe.mts';
import { capturePages, chromiumProcesses, chromiumText, pool } from './pool.mts';
import type { Browser, BrowserContext, Page } from 'playwright';
import { canvasFiltersProbe, findSmokeTarget, readHookProbe } from './playtest.page.mjs';
import type { CanvasFilter, HookReading } from './playtest.page.mjs';
import { MAX_WAIT_MS } from './scenario-spec.mts';

export type { CanvasFilter, HookReading, ReadHookProbe, SmokeTarget } from './playtest.page.mjs';

export { resolvePlaywright };

export const DEFAULT_KEYS = ['Enter', 'Space', 'ArrowRight', 'ArrowLeft', 'ArrowUp', 'KeyW', 'KeyD'];
/**
 * Keys a phone size presses when --keys was not given: the run already taps the canvas, and a phone has no keyboard,
 * so the desktop key list there only costs captures (minutes of them on a `--sizes all` run).
 */
export const PHONE_DEFAULT_KEYS = Object.freeze(['Enter', 'Space']);
const FRAME_CHANGE_MIN = 16;
/** Above this many keys `--keys` gets a cost warning: each key costs 3 full-page captures. */
export const KEYS_WARN_AT = 20;
/** Above this many captures in all (every size) a run gets a cost warning: as many as 20 keys at one size. */
export const CAPTURES_WARN_AT = 7 + 3 * KEYS_WARN_AT;

/** The keys one size presses: the given --keys everywhere; without them, the short phone list on a touch size. */
export function keysForSize(keys: string[], viewport: { hasTouch?: unknown } | null | undefined, { keysGiven = true } = {}) {
  return !keysGiven && viewport?.hasTouch ? [...PHONE_DEFAULT_KEYS] : keys;
}
/** A scene whose no-input windows change at least this share of the pixels moves by itself ("ambient motion"). */
const AMBIENT_SHARE = 0.01;
/**
 * WebGL launch: Playwright's headless shell, WebGL on ANGLE SwiftShader. It has no WebGPU adapter.
 * `--disable-accelerated-2d-canvas`: a 2D canvas is drawn by the CPU rasterizer, not through SwiftShader. On the canvas
 * starter's play screen a screenshot takes 5-24 s and the game runs at 19 fps through SwiftShader, against 0.1 s and
 * 60 fps on the CPU path (1280x720 and 390x844 at 2x).
 * WebGL and WebGPU drawing is unchanged.
 */
export const LAUNCH_ARGS = ['--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '--disable-accelerated-2d-canvas'];
/**
 * WebGPU launch: Chromium's new headless mode (`channel: 'chromium'`, the full Chromium build that
 * `pixelriver playtest install-browser` installs next to the headless shell) with a SwiftShader WebGPU
 * adapter. Chromium blocklists WebGPU whenever WebGL runs on ANGLE SwiftShader (`--use-angle=swiftshader`),
 * so one launch cannot serve both: WebGL games keep the launch above, and a game that asks for a WebGPU
 * adapter or probes `navigator.gpu` (WEBGPU_INIT_SCRIPT counts both) is re-run in this one.
 * `--enable-unsafe-swiftshader` stays (checked on Chromium 156: the SwiftShader WebGPU adapter is still
 * there), so a hybrid game's WebGL fallback can still use software GL on a machine without a GPU.
 */
export const WEBGPU_LAUNCH_ARGS = ['--autoplay-policy=no-user-gesture-required', '--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-unsafe-swiftshader'];

/**
 * `--keys` entries: a key name ("ArrowRight"), a key held for a time ("ArrowRight:1500", ms), or a pause with no
 * input ("wait:2000", ms, at most a script's longest wait step: scenario-spec MAX_WAIT_MS).
 */
export function parseKeyToken(token: unknown): { key: string; holdMs?: number; wait?: undefined } | { wait: number; key?: undefined; holdMs?: undefined } {
  const t = String(token).trim();
  const m = /^(.+):(\d{1,6})$/.exec(t);
  if (!m) return { key: t };
  const ms = Number(m[2]);
  if (/^wait$/i.test(m[1])) return { wait: Math.min(ms, MAX_WAIT_MS) };
  return { key: m[1], holdMs: Math.max(16, Math.min(ms, 10_000)) };
}

/**
 * The cost of a `--keys` run: the captures it takes and a rough time range (0.35-4 s per capture on SwiftShader,
 * the range measured in real games). `sizes`: how many sizes press `keys`, or one key list per size (the phone sizes
 * press fewer keys when --keys was not given: `keysForSize`). Warns above KEYS_WARN_AT keys or CAPTURES_WARN_AT
 * captures in all.
 */
export function estimateKeysCost(keys: string[], sizes: number | string[][] = 1): { keys: number; sizes: number; captures: number; lowSeconds: number; highSeconds: number; warn: boolean } {
  const lists = Array.isArray(sizes) ? sizes : Array.from({ length: Math.max(1, sizes) }, () => keys);
  const count = (list: string[]) => list.map(parseKeyToken).filter((k) => k.key).length;
  const waitsOf = (list: string[]) => list.map(parseKeyToken).reduce((s, k) => s + (k.wait ?? 0), 0) / 1000;
  const n = count(keys);
  const captures = lists.reduce((sum, list) => sum + 7 + 3 * count(list), 0);
  const waits = lists.reduce((sum, list) => sum + waitsOf(list), 0);
  return { keys: n, sizes: lists.length, captures, lowSeconds: Math.round(captures * 0.35 + waits), highSeconds: Math.round(captures * 4 + waits), warn: n > KEYS_WARN_AT || captures > CAPTURES_WARN_AT };
}

/** The cost warning for a long key list or many sizes (null when the run is short). */
export function keysCostNote(keys: string[], sizes: number | string[][] = 1) {
  const e = estimateKeysCost(keys, sizes);
  if (!e.warn) return null;
  const head = `${e.keys} keys${e.sizes > 1 ? ` x ${e.sizes} sizes` : ''} take ${e.captures} full-page captures, about ${Math.max(1, Math.round(e.lowSeconds / 60))}-${Math.max(1, Math.round(e.highSeconds / 60))} min.`;
  if (e.keys > KEYS_WARN_AT) return `${head} --keys is an input probe, not a way to play deep: reach deep states with pixelriver playtest script --preview (inject a setup scenario) and keep --keys to the few keys that start and play.`;
  return `${head} Keep --keys to the few keys that start and play (without --keys the phone sizes press only ${PHONE_DEFAULT_KEYS.join(' and ')} after the tap), and run --sizes auto once at Finishing: after a critic round, the scenario gate and one desktop "pixelriver playtest ." are enough.`;
}

/**
 * Which key windows give the middle screenshots: `shots - 2` distinct indices in [0, len-1], spread over the keys
 * (fewer when there are fewer keys). Keeps the old picks wherever they were valid.
 */
export function midShotIndices(len: number, shots: number) {
  const n = Math.min(Math.max(0, shots - 2), len);
  const old = Array.from({ length: n }, (_, i) => Math.min(len - 1, Math.max(0, Math.round(((i + 1) * len) / (n + 1)) - 1)));
  if (new Set(old).size === old.length) return old;
  return Array.from({ length: n }, (_, i) => Math.floor(((i + 1) * len) / (n + 1)));
}

/**
 * Counts WebGPU adapter requests and how many returned an adapter (navigator.gpu.requestAdapter). When the
 * browser has no navigator.gpu at all (an insecure origin, WebGPU disabled), a counting getter that returns
 * undefined stands in for it, so a game that checks for WebGPU and gives up is still detected (probes).
 */
export const WEBGPU_INIT_SCRIPT = `(() => {
  if (window.__pixelriverGpu) return;
  const stats = { requested: 0, granted: 0, pending: 0, probes: 0 };
  Object.defineProperty(window, '__pixelriverGpu', { value: stats, enumerable: false, configurable: true });
  if (!('gpu' in navigator) && window.Navigator) {
    try {
      Object.defineProperty(Navigator.prototype, 'gpu', { configurable: true, enumerable: true, get() { stats.probes += 1; return undefined; } });
    } catch (e) {}
    return;
  }
  const G = window.GPU;
  if (!G || !G.prototype || typeof G.prototype.requestAdapter !== 'function') return;
  const request = G.prototype.requestAdapter;
  G.prototype.requestAdapter = function (...args) {
    stats.requested += 1;
    stats.pending += 1;
    return request.apply(this, args).then(
      (adapter) => { stats.pending -= 1; if (adapter) stats.granted += 1; return adapter; },
      (err) => { stats.pending -= 1; throw err; },
    );
  };
})();`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function readJson(file: string) {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function tail(text: unknown, n = 800) {
  const s = String(text ?? '').trim();
  return s.length > n ? `…${s.slice(-n)}` : s;
}

// --- ports / dev server -------------------------------------------------------------------------------

function canConnect(host: string, port: number, timeoutMs = 500) {
  return new Promise((resolve) => {
    const sock = net.connect({ host, port });
    const done = (ok: boolean) => {
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(timeoutMs, () => done(false));
    sock.once('connect', () => done(true));
    sock.once('error', () => done(false));
  });
}

export async function isPortOpen(port: number) {
  return (await canConnect('127.0.0.1', port)) || (await canConnect('::1', port));
}

/**
 * Run a dev-server command line without shell:true (cmd.exe /d /s /c or /bin/sh -c), its output into the file `logFd`:
 * never into pipes, which would keep this process waiting while the server lives and end the server (EPIPE) once this
 * process is gone (a server handed over to another run outlives the one that started it).
 */
function startCommandLine(commandLine: string, cwd: string, env: Record<string, string | undefined> | undefined, logFd: number) {
  const opts: SpawnOptions = { cwd, env, shell: false, windowsHide: true, stdio: ['ignore', logFd, logFd] };
  if (process.platform === 'win32') {
    // Hold the actual server handle even when a sandbox blocks process enumeration. Only bypass cmd.exe for a
    // simple executable and literal arguments. Preserve its quoting, expansion, scripts and operators otherwise.
    const plain = commandLine.trim();
    const tokens = plain.match(/"[^"]*"|[^\s"]+/g);
    if (tokens && tokens.join(' ') === plain && tokens.every((t) => /^(?:[\w.:/\\=-]+|"[\w.:/\\= -]+")$/.test(t))) {
      const [name, ...args] = tokens.map((t) => t.replaceAll('"', ''));
      const exe = /^[A-Za-z]:[\\/]/.test(name) ? name : pathLookup({ env, exclude: untrustedRoots(cwd) })(name);
      // A direct server handed to a concurrent run must survive the first CLI leaving its Windows job.
      if (exe && /\.exe$/i.test(exe)) return spawn(exe, args, { ...opts, env: cmdExeEnv(env), detached: true });
    }
    return spawn(windowsCmdPath({ ...process.env, ...(env ?? {}) }), ['/d', '/s', '/c', `"${commandLine}"`], { ...opts, env: cmdExeEnv(env), windowsVerbatimArguments: true });
  }
  return spawn('/bin/sh', ['-c', commandLine], { ...opts, detached: true });
}

/**
 * End this process by `sig` again once its handlers are gone. Windows cannot send itself SIGHUP or SIGBREAK
 * (process.kill throws there): it exits with the signal's conventional code instead.
 */
function raiseSignal(sig: NodeJS.Signals) {
  try {
    process.kill(process.pid, sig);
  } catch {
    process.exit(128 + (os.constants.signals[sig] ?? 1));
  }
}

/** The signals that end the CLI with cleanup: Ctrl+C, a kill, a closed terminal, and on Windows Ctrl+Break. */
export const CLEANUP_SIGNALS = Object.freeze(['SIGINT', 'SIGTERM', 'SIGHUP', ...(process.platform === 'win32' ? ['SIGBREAK'] : [])]);

/**
 * On SIGINT, SIGTERM, SIGHUP (and SIGBREAK on Windows) run `cleanup` (e.g. kill a dev-server tree), remove the handlers
 * and re-raise the signal so the CLI still terminates. Without this, Ctrl+C or a closed terminal on POSIX would orphan
 * the detached dev server's process group.
 */
export function installSignalCleanup(cleanup: () => void, { raise = raiseSignal } = {}): { handler: (sig: NodeJS.Signals) => void; uninstall: () => void } {
  const signals = CLEANUP_SIGNALS;
  const uninstall = () => {
    signals.forEach((s) => process.removeListener(s, handler));
    process.removeListener('exit', onExit);
  };
  function handler(sig: NodeJS.Signals) {
    uninstall();
    try {
      cleanup();
    } finally {
      raise(sig);
    }
  }
  // process.exit() on an error path: the cleanup runs synchronously before the process ends
  function onExit() {
    uninstall();
    try {
      cleanup();
    } catch {
      // exiting anyway
    }
  }
  signals.forEach((s) => process.on(s, handler));
  process.on('exit', onExit);
  return { handler, uninstall };
}

/** " (held by pid 1234: node.exe, vite --port 5487)" for a port in use, or "" when the holder cannot be read. */
export function holderText(port: number, deps?: Parameters<typeof portHolder>[1]) {
  const h = portHolder(port, deps);
  if (!h) return '';
  return ` (held by pid ${h.pid}${h.name || h.command ? `: ${[h.name, h.command].filter(Boolean).join(', ')}` : ''})`;
}

/** How long a run waits for the port of a dev server it has just stopped to let go. */
const REAPED_PORT_WAIT_MS = 5000;

/**
 * Stop the dev servers killed earlier runs left (reapDevServers), then wait until the port of each one it stopped lets
 * go: outside Windows a server is stopped by a signal and ends a moment later, so a look at its port right away would
 * still find it open and take it for a server that runs. Returns the notes that say what was stopped.
 */
export async function reapDevServersAndWait(projectRoot: string | null): Promise<string[]> {
  if (!projectRoot) return []; // outside a project no run records its dev servers
  const reaped = reapDevServers(projectRoot);
  const until = Date.now() + REAPED_PORT_WAIT_MS;
  for (const r of reaped.filter((x) => x.stopped)) {
    while (Date.now() < until && (await isPortOpen(r.port))) await sleep(100);
  }
  return reapNotes(reaped);
}

/** How often a run waiting on another run's dev-server start looks at the port. */
const CLAIM_POLL_MS = 250;
/** Every this many looks, runs that ended are reaped, so a claim they left is free again. */
const CLAIM_REAP_EVERY = 8;
/** How much of a dev server's log `output()` returns (its end). */
const DEV_LOG_MAX = 200_000;

/**
 * Claim the port's dev-server record (claimDevServer). While another live run holds it, that run is starting (or runs)
 * the server on this port: wait for the port and use its server, recorded as a user (recordDevServerUser) so it stays up
 * while this run needs it, instead of starting a second server that races it for the port. The claim is taken over
 * when that run's record is gone (it ended or its start failed) or names a server of which no process is left
 * (devServerGone: on Windows the server outlives its root cmd.exe, so the whole recorded tree is looked at).
 */
async function claimPort(projectRoot: string, port: number, cmd: string, deadline: number): Promise<{ file: string | null } | { reuse: { user: string | null; by: Record<string, any> } }> {
  let claim = claimDevServer(projectRoot, { port, cmd });
  if (!claim.taken) return claim;
  const user = recordDevServerUser(projectRoot, port);
  let closing = false;
  for (let i = 1; ; i++) {
    // a server its run is stopping is not used: the claim is free once it is gone
    const state = devServerState(projectRoot, port);
    closing = state === 'closing' || (closing && state === null);
    if (!closing && (await isPortOpen(port))) return { reuse: { user, by: claim.taken } };
    if (Date.now() >= deadline) {
      forgetDevServer(user);
      const by = Number.isInteger(claim.taken.owner?.pid) ? ` (pid ${claim.taken.owner.pid})` : '';
      throw new CliError(`Dev server did not open port ${port}: another pixelriver run${by} holds its record (${claim.taken.file}) and its server never listened. If no other pixelriver run is going, delete that file.`, 1);
    }
    await sleep(CLAIM_POLL_MS);
    if (i % CLAIM_REAP_EVERY === 0) {
      reapDevServers(projectRoot);
      const t = claim.taken;
      // a live run whose server already exited: its record is stale for this port
      if (devServerGone(t)) forgetDevServer(t.file, { pid: t.pid });
    }
    claim = claimDevServer(projectRoot, { port, cmd });
    if (!claim.taken) {
      forgetDevServer(user);
      for (const until = Date.now() + REAPED_PORT_WAIT_MS; closing && Date.now() < until && (await isPortOpen(port)); ) await sleep(100);
      return claim;
    }
  }
}

/** How long a run waits for a dev server another run is stopping: a server that takes longer is used after all. */
const CLOSING_WAIT_MS = 30_000;

/**
 * Use the server that listens on the game's port already: this run is recorded as its user, so the run that started it
 * leaves it up, or hands it over, when it ends (leaveDevServer when this one is done). Null when the run that has it is
 * stopping it: its port is free again, for a server of this run's own.
 */
export async function joinDevServer(projectRoot: string, port: number): Promise<{ user: string | null } | null> {
  const user = recordDevServerUser(projectRoot, port);
  let closing = false;
  for (const until = Date.now() + CLOSING_WAIT_MS; ; await sleep(100)) {
    const state = devServerState(projectRoot, port);
    closing = state === 'closing' || (closing && state === null);
    if (closing && !(await isPortOpen(port))) break;
    if (!closing || Date.now() >= until) return { user };
  }
  forgetDevServer(user);
  return null;
}

/**
 * This run is done with a dev server it did not start (joinDevServer's `user`). One that was handed over to it meanwhile
 * is its to stop, unless another run uses it too: that one has it then.
 */
export async function leaveDevServer(projectRoot: string, port: number, user: string | null): Promise<void> {
  forgetDevServer(user);
  const me = selfIdentity();
  const r = devServerRecords(projectRoot).find((x) => x.port === port);
  if (!r || r.owner?.pid !== me.pid || Math.abs((r.owner.startedAt ?? 0) - me.startedAt) > SAME_PROCESS_SLACK_MS) return;
  closeDevServerRecord(r.file, r.pid);
  const users = liveDevServerUsers(projectRoot, port);
  if (users.length && handOverDevServer(r.file, users[0])) return;
  killAllIfSame(processTree(r.pid, r.spawnedAt, { known: r.tree }));
  for (const until = Date.now() + REAPED_PORT_WAIT_MS; Date.now() < until && (await isPortOpen(port)); ) await sleep(100);
  forgetDevServer(r.file, { pid: r.pid });
}

/** The file a started dev server writes its output to: beside its record, else in a fresh temp folder. */
function openDevLog(record: string | null) {
  const file = record ? devServerLog(record) : path.join(mkdtempSync(path.join(os.tmpdir(), 'pixelriver-dev-')), 'dev-server.log');
  return { file, fd: openSync(file, 'w'), temp: !record };
}

/**
 * Start a dev server command and wait for its port. A server a killed earlier run left behind (its record in
 * .pixelriver/locks/) is stopped first. The port's record is claimed before anything starts, so when another run is
 * already starting a server on this port, its server is used (`reused: true`) rather than a second one started. A
 * started server is recorded until `stop()`, and stopped on SIGINT, SIGTERM, SIGHUP and exit; its output goes to a log
 * file (`output()` reads its end). A command that exits while another server holds the port fails: that server is not
 * this project's (`heldByTree` replaces the check of whose listener it is, for tests).
 */
export async function startDevServer({ cmd, port, cwd, env, timeoutMs, projectRoot = findProjectRoot(cwd), heldByTree = portHeldByTree }: { cmd: string; port: number; cwd: string; env?: Record<string, string | undefined>; timeoutMs: number; projectRoot?: string; heldByTree?: typeof portHeldByTree }): Promise<{ stop: () => Promise<void>; output: () => string; notes: string[]; reused?: boolean }> {
  const notes = await reapDevServersAndWait(projectRoot);
  const deadline = Date.now() + timeoutMs;
  const claim = await claimPort(projectRoot, port, cmd, deadline);
  if ('reuse' in claim) {
    const { user, by } = claim.reuse;
    const who = Number.isInteger(by.owner?.pid) ? ` (pid ${by.owner.pid})` : '';
    notes.push(`Reused the dev server another pixelriver run${who} started on port ${port}; it stays up while this run uses it.`);
    return { stop: () => leaveDevServer(projectRoot, port, user), output: () => '', notes, reused: true };
  }
  let record = claim.file;
  if (await isPortOpen(port)) {
    forgetDevServer(record, { pid: null });
    throw new CliError(`Port ${port} is already in use${holderText(port)}. Left that listener running. Choose another port in both --cmd and --port. If this is your game, run pixelriver playtest http://localhost:${port}/`, 1);
  }
  let log;
  let child;
  try {
    log = openDevLog(record);
    child = startCommandLine(cmd, cwd, env, log.fd);
  } catch (err) {
    forgetDevServer(record, { pid: null });
    if (log?.temp) rmSync(path.dirname(log.file), { recursive: true, force: true });
    throw new CliError(`Could not start the dev server command: ${cmd} (${String(errorMessage(err) ?? err).split('\n')[0]})`, 1);
  } finally {
    // the child holds its own handle on the log
    if (log) closeSync(log.fd);
  }
  const spawnedAt = Date.now();
  if (record && child.pid) record = recordDevServer(projectRoot, { pid: child.pid, port, cmd, spawnedAt }) ?? record;
  let spawnError = '';
  const output = () => {
    let text = '';
    try {
      text = readFileSync(log.file, 'utf8');
    } catch {
      // not written yet
    }
    return (text.length > DEV_LOG_MAX ? text.slice(-DEV_LOG_MAX) : text) + spawnError;
  };
  let exited = false;
  child.on('exit', () => {
    exited = true;
  });
  child.on('error', (err) => {
    exited = true;
    spawnError += `\n${err.message}`;
  });
  const mine = { pid: child.pid ?? null };
  let known: ReturnType<typeof processTree> = [];
  const stopOwnedTree = () => {
    if (!child.pid) return;
    if (process.platform !== 'win32') {
      if (!exited) killTree(child.pid);
      return;
    }
    // cmd.exe can exit before its server. Keep the identities we saw at readiness even when the root is gone.
    // Never infer ownership from a listening port or send taskkill /T to a recycled pid.
    const tree = exited ? known : processTree(child.pid, spawnedAt, { known });
    if (!exited && child.exitCode === null && child.signalCode === null) child.kill();
    killAllIfSame((tree.length ? tree : known).filter((p) => p.pid !== child.pid), { exact: true });
  };
  const cleanup = () => {
    forgetDevServer(record, mine);
    if (log.temp) rmSync(path.dirname(log.file), { recursive: true, force: true });
  };
  const signalCleanup = installSignalCleanup(() => {
    closeDevServerRecord(record, child.pid);
    stopOwnedTree();
    cleanup();
  });
  const shutdown = async ({ handOver }: { handOver: boolean }) => {
    signalCleanup.uninstall();
    // from here on a run that comes waits for the port, and one that came before is in the list below
    closeDevServerRecord(record, child.pid);
    // another run reused this server and still runs: leave it up and hand the record to that run; a later run stops it
    // once nobody uses it (reapDevServers). Nothing of this process may then keep it waiting for the server.
    const users = handOver && !exited && record ? liveDevServerUsers(projectRoot, port) : [];
    if (users.length && handOverDevServer(record!, users[0])) {
      child.unref();
      return;
    }
    stopOwnedTree();
    for (let i = 0; i < 50 && !exited; i++) await sleep(100);
    if (!exited) {
      child.unref();
      throw new CliError(`Could not stop the dev server on port ${port}. Check which process is listening before retrying.`, 1);
    }
    cleanup();
  };
  const stop = () => shutdown({ handOver: true });
  // set when the port is open but the listener is not this command's: another server (a second worktree sharing the port) won it
  let other = null;
  while (Date.now() < deadline) {
    if (await isPortOpen(port)) {
      // the command already exited: the port counts only when what listens there belongs to it (it left a server behind)
      if (exited && !heldByTree(port, { pid: child.pid, startedAt: spawnedAt })) {
        other = holderText(port);
        break;
      }
      // the tree as it is now (Windows): what a later run stops if this one is killed and its root cmd.exe goes with it
      if (process.platform === 'win32' && !exited && child.pid) {
        known = processTree(child.pid, spawnedAt);
        if (record && known.length) recordDevServer(projectRoot, { pid: child.pid, port, cmd, spawnedAt, tree: known });
      }
      return { stop, output, notes };
    }
    if (exited) break;
    await sleep(250);
  }
  const text = output();
  const exitedBeforeReady = exited;
  // a server that never listened is stopped even when a run waiting on it recorded itself as a user
  await shutdown({ handOver: false });
  throw new CliError(
    other !== null
      ? `Dev server command exited before opening port ${port}, which another server now holds${other}: ${cmd}\n${tail(text)}`
      : exitedBeforeReady
        ? `Dev server command exited before opening port ${port}: ${cmd}\n${tail(text)}`
        : `Dev server did not open port ${port} within ${Math.round(timeoutMs / 1000)}s: ${cmd}\n${tail(text)}`,
    1,
  );
}

// --- build -------------------------------------------------------------------------------------------

/** The project's own Vite entry (node_modules/vite/bin/vite.js). */
const localVite = (dir: string) => path.join(dir, 'node_modules', 'vite', 'bin', 'vite.js');

/**
 * How to run the project's Vite: its own node_modules/vite, else `npx --no vite`, which finds a Vite hoisted to a
 * parent folder (a workspace) and fails rather than fetch one from the registry.
 */
export function viteCommand(dir: string, env: Record<string, string | undefined> | undefined) {
  const local = localVite(dir);
  if (existsSync(local)) return { cmd: process.execPath, args: [local], label: 'node_modules/vite/bin/vite.js' };
  const nodeDir = path.dirname(process.execPath);
  for (const npx of [path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npx-cli.js'), path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js')]) {
    if (existsSync(npx)) return { cmd: process.execPath, args: [npx, '--no', 'vite'], label: 'npx vite' };
  }
  if (process.platform === 'win32') return { cmd: windowsCmdPath(env), args: ['/d', '/s', '/c', 'npx', '--no', 'vite'], label: 'npx vite' };
  return { cmd: 'npx', args: ['--no', 'vite'], label: 'npx vite' };
}

/** The build output folders a game is served from (the first with an index.html), as a build writes them. */
export const OUTPUT_DIRS = Object.freeze(['dist', 'build', 'out']);

/** Is a playtest target a URL (http, https or file) rather than a game folder or file? */
export const isUrlTarget = (target: unknown) => /^(https?|file):\/\//i.test(String(target ?? ''));
const findOutputDir = (dir: string) => OUTPUT_DIRS.map((d) => path.join(dir, d)).find((d) => existsSync(path.join(d, 'index.html'))) ?? null;

/**
 * A run's --max-seconds limit (pixelriver playtest, pixelriver playtest script): the seconds it was given and
 * `stopAt`, the moment the run stops itself (ms since the epoch). The command counts from its own start, so its wait
 * for the game's browser and the build count too.
 */
export type TimeLimit = { maxSeconds: number; stopAt: number };

/** The exit code of a run that stopped at its --max-seconds limit with nothing failed in what it ran (a failure exits 1). */
export const TIME_LIMIT_EXIT = 3;

/**
 * `ms`, cut to the time left before `stopAt` (null: no limit). Never under 1 ms: runProcess reads 0 as no time-out at all.
 */
export const untilStop = (ms: number, stopAt: number | null) => (stopAt === null ? ms : Math.max(1, Math.min(ms, stopAt - Date.now())));

/** Playwright's own cap on a browser launch (its default), which a run's --max-seconds limit cuts to the time left. */
export const BROWSER_LAUNCH_MS = 180_000;

async function buildProject(dir: string, { env, outDir, timeoutMs, stopAt = null }: { env: Record<string, string | undefined>; outDir?: string | null; timeoutMs: number; stopAt?: number | null }) {
  const pkg = readJson(path.join(dir, 'package.json'));
  const deps = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) };
  if (Object.keys(deps).length && !existsSync(path.join(dir, 'node_modules'))) {
    throw new CliError(`${dir} has dependencies but no node_modules: run "npm install" there first (or pass --no-build to serve the folder as-is)`, 1);
  }
  const log = [];
  const npm = npmCommand(env);
  const first = await runProcess({ cmd: npm.cmd, args: [...npm.args, 'run', 'build'], cwd: dir, env: scriptRunEnv(env), timeoutMs: untilStop(timeoutMs, stopAt) });
  log.push(`$ npm run build\n${first.stdout}\n${first.stderr}\n[exit ${first.code}${first.timedOut ? ', timed out' : ''}${first.error ? `, ${first.error}` : ''}]`);
  let recipe: 'npm-build' | 'vite-build' = 'npm-build';
  let degraded = false;
  if (first.code !== 0 || first.timedOut) {
    // the fallback is the project's own Vite only: nothing is fetched from the registry, and a game that does not build
    // with Vite (webpack, Parcel, tsc) gets its own build error; past the run's --max-seconds limit no fallback starts
    if (!existsSync(localVite(dir)) || (stopAt !== null && Date.now() >= stopAt)) {
      const logPath = writeBuildLog(outDir, log);
      throw new CliError(
        `Build failed: "npm run build" exited ${first.code}${first.timedOut ? ' (timed out)' : ''}.${logPath ? ` Full log: ${logPath}.` : ''}\n${tail(first.stderr || first.stdout)}`,
        1,
      );
    }
    const vite = viteCommand(dir, env);
    const second = await runProcess({ cmd: vite.cmd, args: [...vite.args, 'build'], cwd: dir, env: scriptRunEnv(env), timeoutMs: untilStop(timeoutMs, stopAt) });
    log.push(`$ ${vite.label} build\n${second.stdout}\n${second.stderr}\n[exit ${second.code}${second.timedOut ? ', timed out' : ''}${second.error ? `, ${second.error}` : ''}]`);
    const logPath = writeBuildLog(outDir, log);
    if (second.code !== 0 || second.timedOut) {
      throw new CliError(
        `Build failed: "npm run build" exited ${first.code}${first.timedOut ? ' (timed out)' : ''} and the "vite build" fallback exited ${second.code}.` +
          `${logPath ? ` Full log: ${logPath}.` : ''}\n${tail(first.stderr || first.stdout)}`,
        1,
      );
    }
    recipe = 'vite-build';
    degraded = true;
  } else {
    writeBuildLog(outDir, log);
  }
  return { recipe, degraded };
}

function writeBuildLog(outDir: string | null | undefined, log: string[]) {
  if (!outDir) return null;
  mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, 'build.log');
  writeFileSync(file, log.join('\n\n'));
  return file;
}

/**
 * The note of a run that served the game folder itself: what that exposes, and to whom. The server answers 127.0.0.1
 * only and refuses dot files and dot folders (serve.mts).
 */
export const SERVED_ROOT_NOTE = 'The whole game folder is served on a local port (127.0.0.1) while this run lasts: other users of this machine can read its files over it, except dot files and dot folders (.env, .git, .pixelriver).';

/**
 * Turn a playtest target into a URL: pass URLs through; start a dev server for --cmd; otherwise build
 * (package.json "build" script; when it fails, the project's own node_modules Vite builds it as a degraded fallback) and serve a copy of dist/ (or build/, out/) made under the
 * project's build lock in .pixelriver/prod-build/<inputs hash>/, so parallel runs never serve each other's half-written
 * build; or serve as-is. `reuseBuild` serves an existing copy for unchanged inputs without building, unless a later
 * build of the same inputs differed from that copy (build-cache.mts marks it outdated; the notes then say so).
 * `stopAt` (a run's --max-seconds limit, TimeLimit): the wait for another run's build lock, the build and the dev
 * server's start get no more than the time left, and a build that ran out of it starts no fallback.
 */
export async function prepareTarget({ target = '.', cwd = process.cwd(), build = true, reuseBuild = false, cmd, port, outDir, env = process.env, buildTimeoutMs = 300000, devTimeoutMs = 60000, stopAt = null }: { target?: string; cwd?: string; build?: boolean; reuseBuild?: boolean; cmd?: string; port?: number; outDir?: string | null; env?: Record<string, string | undefined>; buildTimeoutMs?: number; devTimeoutMs?: number; stopAt?: number | null }): Promise<{
  url: string; buildRecipe: 'none' | 'dev-server' | 'npm-build' | 'vite-build' | 'static' | 'reused'; degradedBuild: boolean;
  projectDir: string | null; notes: string[]; stop(): Promise<void>;
} & ({ servedDir: string; build?: { from: string | null } & Record<string, unknown> } | { servedDir: null; build?: undefined })> {
  const noop = async () => {};
  if (isUrlTarget(target)) {
    return { url: target, buildRecipe: 'none', degradedBuild: false, servedDir: null, projectDir: null, notes: [], stop: noop };
  }
  let dir = path.resolve(cwd, target);
  if (!existsSync(dir)) throw new CliError(`Playtest target not found: ${dir}`, 1);
  let page = '';
  if (statSync(dir).isFile()) {
    page = path.basename(dir);
    dir = path.dirname(dir);
    // the name as the folder spells it: the server refuses a path that differs from the file on disk by letter case
    const names = readdirSync(dir);
    if (!names.includes(page)) page = names.find((n) => n.toLowerCase() === page.toLowerCase()) ?? page;
  }
  if (cmd) {
    if (!port) throw new CliError('--cmd needs --port N (the port the dev server listens on)', 2);
    const dev = await startDevServer({ cmd, port, cwd: dir, env, timeoutMs: untilStop(devTimeoutMs, stopAt) });
    return { url: `http://localhost:${port}/${encodeURIComponent(page)}`, buildRecipe: 'dev-server', degradedBuild: false, servedDir: null, projectDir: dir, notes: [...(dev.notes ?? [])], stop: dev.stop };
  }

  const notes = [];
  let servedDir = dir;
  let buildRecipe: Awaited<ReturnType<typeof prepareTarget>>['buildRecipe'] = 'static';
  let degradedBuild = false;
  let buildInfo;
  let release = () => {};
  const pkg = readJson(path.join(dir, 'package.json'));
  if (build && !page && typeof pkg?.scripts?.build === 'string') {
    const NO_OUTPUT = Symbol('no output');
    let snap = null;
    try {
      snap = await snapshotBuild({
        dir,
        parent: PROD_BUILD_DIR,
        kind: 'prod',
        reuse: reuseBuild,
        // another run's build of this project is waited for only as long as the limit leaves
        ...(stopAt === null ? {} : { lockTimeoutMs: untilStop(BUILD_LOCK_WAIT_MS, stopAt) }),
        make: async (tmp) => {
          const r = await buildProject(dir, { env, outDir, timeoutMs: buildTimeoutMs, stopAt });
          const outputDir = findOutputDir(dir);
          if (!outputDir) throw Object.assign(new Error('no output'), { [NO_OUTPUT]: r });
          // an async copy: the build lock's beat keeps running while a large output is copied
          await cp(outputDir, tmp, { recursive: true });
          return { ...r, from: path.basename(outputDir) };
        },
      });
    } catch (err) {
      if (!field(err, NO_OUTPUT)) throw err instanceof CliError ? err : new CliError(String(errorMessage(err) ?? err), 1);
      // the check above: NO_OUTPUT is a symbol of this call, so only make's throw carries it, set to buildProject's result
      buildRecipe = (err as { [NO_OUTPUT]: Awaited<ReturnType<typeof buildProject>> })[NO_OUTPUT].recipe;
      degradedBuild = (err as { [NO_OUTPUT]: Awaited<ReturnType<typeof buildProject>> })[NO_OUTPUT].degraded;
      if (existsSync(path.join(dir, 'index.html'))) notes.push('The build produced no dist/, build/ or out/ with index.html; served the folder as-is.');
      else throw new CliError(`Build finished but produced no dist/, build/ or out/ folder with an index.html in ${dir}`, 1);
    }
    // what make above returns; snapshotBuild gives it back as made when it built (build-cache.mts:426), and when it
    // reused a kept build, what that build's meta file holds (build-cache.mts:450 writes made ?? null there; a reuse
    // reads it back unchecked at build-cache.mts:382, null when the file does not read)
    type Made = Awaited<ReturnType<typeof buildProject>> & { from: string };
    if (snap) {
      servedDir = snap.servedDir;
      release = snap.release;
      buildRecipe = snap.reused ? 'reused' : (snap.made as Made).recipe;
      // a reused build keeps what made it: a kept fallback build (npm run build failed) is still degraded
      degradedBuild = Boolean((snap.made as Made | null | undefined)?.degraded);
      buildInfo = { key: snap.key, reused: snap.reused, from: (snap.made as Made | null | undefined)?.from ?? null, servedDir: snap.servedDir, waitedMs: snap.waitedMs, inputs: snap.inputs };
      const note = buildNote(snap, 'build');
      if (note) notes.push(note);
    }
  } else if (!page && !existsSync(path.join(dir, 'index.html'))) {
    const outputDir = findOutputDir(dir);
    if (!outputDir) throw new CliError(`No index.html in ${dir}${pkg?.scripts?.build ? ' (build skipped by --no-build)' : ''}`, 1);
    servedDir = outputDir;
  }
  let srv;
  try {
    srv = await startStaticServer(servedDir);
  } catch (err) {
    release();
    throw err;
  }
  // the game folder itself, not a build of it (no build script, --no-build, a single page, a build with no output folder)
  if (servedDir === dir) notes.push(SERVED_ROOT_NOTE);
  const stop = async () => {
    await srv.close();
    release();
  };
  return { url: srv.url + encodeURIComponent(page), buildRecipe, degradedBuild, servedDir, projectDir: dir, notes, ...(buildInfo ? { build: buildInfo } : {}), stop };
}

// --- leak gate ----------------------------------------------------------------------------------------

/**
 * The leak gate: look for the stored key values (every credential PixelRiver can read, in every encoding) in the build
 * output that was just made, because a key in a game bundle ships with the game. Never throws.
 *
 * - a hit: `{ leak: true, hits: [{ file, offset, credential }], scanned }` (file relative to `base`; no value, ever);
 * - none: `{ leak: false, scanned }`, plus `secretsKnown: 0` when no key is stored at all (nothing was looked for);
 * - `skipped` lists what could not be searched (over 20 MB, links, unreadable, zip/zstd archives, bad gzip) when there is any,
 *   and `unreadable` the recorded credentials whose key could not be read (so were not searched for); either one adds
 *   `complete: false` (the report text says INCOMPLETE);
 * - no output folder to scan (a URL, a dev server, a game served from its own folder): `{ leak: false, scanned: 0, checked: false, reason }`,
 *   plus `shown: true` when the caller gave the reason (the game's own folder: the report says it was not checked);
 * - the secrets could not be read (a corrupt keys.json): `{ leak: false, scanned: 0, checked: false, error }`, which is
 *   "not checked", never "clean".
 * `secrets` (`[{ name, value }]`) replaces reading the key stores (tests).
 */
export async function scanBuildOutput({ dir, base, env = process.env, secrets, reason }: { dir: string | null; base: string; env?: Record<string, string | undefined>; secrets?: Array<{ name: string; value: string }>; reason?: string }): Promise<Record<string, any>> {
  // a reason given by the caller (a game served from its own folder) is one the report prints: `shown`
  if (!dir) return { leak: false, scanned: 0, checked: false, ...(reason ? { reason, shown: true } : { reason: 'no build output to scan (a URL or dev-server target)' }) };
  try {
    const { gatherSecrets, scanForSecrets } = await import('./services/scan.mts');
    const root = findProjectRoot(base);
    const found = secrets ? { secrets, unreadable: [] } : await gatherSecrets({ projectRoot: existsSync(path.join(root, PROJECT_FILE)) ? root : null, env });
    const res = await scanForSecrets({ paths: [dir], secrets: found.secrets, cwd: base, env });
    const extra = {
      ...(res.skipped.length || found.unreadable.length ? { complete: false } : {}),
      ...(res.skipped.length ? { skipped: res.skipped } : {}),
      ...(found.unreadable.length ? { unreadable: found.unreadable } : {}),
    };
    if (res.hits.length) return { leak: true, hits: res.hits.map(({ file, offset, credential }) => ({ file, offset, credential })), scanned: res.scanned, ...extra };
    return { leak: false, scanned: res.scanned, ...(res.secretsKnown === 0 ? { secretsKnown: 0 } : {}), ...extra };
  } catch (err) {
    // CliError messages are written without secret values; anything else is reduced to its code.
    const error = err instanceof CliError ? err.message : `the scan failed unexpectedly (${errorCode(err) || field(err, 'name') || 'error'})`;
    return { leak: false, scanned: 0, checked: false, error };
  }
}

// --- browser session ----------------------------------------------------------------------------------

/**
 * Read the game's test surface: the playtest kit (window.__playtest, version 2) first, which wraps the
 * game's own state in `game` next to the clock and objectives; else the version-1 window.__pixelriver test hook
 * the Babylon Lite starter has. `game` is what `testHook` reports either way.
 */
async function readHook(page: Page): Promise<HookReading | null> {
  return page
    .evaluate(readHookProbe)
    .catch((e: unknown) => ({ kit: false, game: { error: String(errorMessage(e) ?? e).split('\n')[0] } }));
}

export async function canvasInfo(page: Page) {
  // the cast: with a canvas on the page the loop's first pass sets best (!best), so every field is a number; with
  // none the probe returns null (the probe text below, which tsc cannot follow across the loop)
  return (page
    .evaluate(() => {
      const list = [...document.querySelectorAll('canvas')];
      if (!list.length) return null;
      let best = null;
      for (const c of list) {
        const r = c.getBoundingClientRect();
        const area = r.width * r.height;
        if (!best || area > best.area) best = { x: r.left, y: r.top, width: r.width, height: r.height, area, pixelWidth: c.width, pixelHeight: c.height };
      }
      return { count: list.length, ...best };
    }) as Promise<{ count: number; x: number; y: number; width: number; height: number; area: number; pixelWidth: number; pixelHeight: number } | null>)
    .catch(() => null);
}

/** The ANGLE backend that reaches the machine's GPU per platform (headless shell, `PIXELRIVER_PLAYTEST_GPU=1`). */
const GPU_ANGLE: Readonly<Record<string, string>> = Object.freeze({ win32: 'd3d11', darwin: 'metal', linux: 'gl' });
/**
 * WebGL on the machine's GPU instead of SwiftShader (opt-in: `PIXELRIVER_PLAYTEST_GPU=1`). The headless shell with
 * `--use-angle=d3d11` rendered on a desktop GPU; SwiftShader read a heavy three.js scene back in 3.5-8.7 s
 * per screenshot. Off by default: captures then differ from machine to machine, and a machine without a GPU
 * falls back to software GL on its own.
 */
export function gpuLaunchArgs(platform = process.platform) {
  return ['--autoplay-policy=no-user-gesture-required', `--use-angle=${GPU_ANGLE[platform] ?? 'default'}`, '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'];
}
/** Whether `PIXELRIVER_PLAYTEST_GPU` asks for the GPU launch (1, true, yes, on). */
export const gpuWanted = (env = process.env) => /^(1|true|yes|on)$/i.test(String(env.PIXELRIVER_PLAYTEST_GPU ?? '').trim());

/**
 * Playwright launch options for a browser mode ('webgl': headless shell; 'webgpu': new headless). `gpu`: the WebGL
 * launch on the machine's GPU (default: what PIXELRIVER_PLAYTEST_GPU asks), else SwiftShader; `args`: more Chromium
 * arguments, after the mode's own; `timeout`: the launch's own cap in ms (left out: Playwright's, 3 min).
 */
export function launchOptions(mode: string, { gpu = gpuWanted(), args = [], timeout }: { gpu?: boolean; args?: string[]; timeout?: number } = {}): { headless: boolean; channel?: string; args: string[]; timeout?: number } {
  const capped = timeout === undefined ? {} : { timeout };
  if (mode === 'webgpu') return { headless: true, channel: 'chromium', args: [...WEBGPU_LAUNCH_ARGS, ...args], ...capped };
  return { headless: true, args: [...(gpu ? gpuLaunchArgs() : LAUNCH_ARGS), ...args], ...capped };
}

/**
 * What launchChromium reads of a chromium: its launch, called with launchOptions' options, and what that gives (B). A
 * Playwright's gives a promise of its Browser, the default for a chromium whose type is not known; a test stand-in
 * gives its own. Both launch functions take that type from the chromium alone (NoInfer), never from the variable their
 * result is assigned to.
 */
type Launcher<B> = { launch: (options: ReturnType<typeof launchOptions>) => B };
type Launched = ReturnType<ResolvedPlaywright['chromium']['launch']>;

/** Launch Chromium for a mode (`opts` as launchOptions takes them: { gpu, args }); raw Playwright errors pass through. */
export function launchChromium<B = Launched>(chromium: Launcher<B>, mode = 'webgl', opts: Parameters<typeof launchOptions>[1] = {}): NoInfer<B> {
  return chromium.launch(launchOptions(mode, opts));
}

/**
 * A failed Chromium launch as a CliError that says how to fix it: system libraries missing (Linux, WSL, a container:
 * Playwright's host check, or the loader's "error while loading shared libraries"), the browser not downloaded, or
 * else the first line of Playwright's message that says something (its "browserType.launch:" prefix and box drawing
 * left out). `who` names the Playwright that failed (where it was found) and the folder it ran for: a missing build is
 * then installed the way that copy needs (chromiumMissing); without it the game's own Playwright is assumed. A build
 * that another install is still writing, that one left half-written or pruned, or that is another version's, is said
 * as that (browser-install.mts browserProblem), so a session waits instead of reinstalling over another's install.
 */
export function launchError(err: unknown, who: { pw?: ResolvedPlaywright | Pick<ResolvedPlaywright, 'scope' | 'dir'> | null; dir?: string | null; serverReady?: boolean } = {}) {
  const msg = String((err !== null && typeof err === 'object' && 'message' in err ? err.message : undefined) ?? err);
  const denied = /\b(?:EACCES|EPERM|access (?:is )?denied|permission denied)\b/i.exec(msg);
  if (denied && who.pw && who.serverReady) {
    return new CliError(`Chromium launch denied (${denied[0]}). Check this session's permission to run Playwright's browser, then retry the same command.`, 1);
  }
  if (/missing dependencies|error while loading shared libraries|install-deps/i.test(msg)) {
    return new CliError(`Chromium for Playwright cannot start: this system lacks libraries it needs. In the game folder run: ${INSTALL_BROWSER_COMMAND} --with-deps (it may ask for sudo)`, 1);
  }
  if (/Executable doesn't exist|npx playwright install\b/i.test(msg)) {
    const pw = who.pw && 'chromium' in who.pw ? who.pw : null;
    const why = pw && (!pw.scope || pw.scope === 'project') ? browserProblem(pw) : null;
    return new CliError(why ? `Chromium for Playwright could not start: ${why}` : chromiumMissing(who.pw, who.dir, { serverReady: who.serverReady }), 1);
  }
  const line = msg.replace(/^\s*browserType\.launch:\s*/i, '').split('\n').map((l) => l.replace(/[─-╿]/g, '').trim()).find(Boolean);
  return new CliError(`Could not launch headless Chromium: ${line ?? 'no reason given'}`, 1);
}

/**
 * The WebGL launch (`opts` as launchOptions takes them: { gpu, args }); a missing or broken Chromium becomes a
 * CliError that says how to fix it (launchError, told `who` launched). In the game at `who.dir`, what the browser of a run
 * that was killed there left running is ended first, and this one's processes are kept on record (browser-close.mts).
 */
export async function launchWebgl<W = Awaited<Launched>>(chromium: Launcher<PromiseLike<W>>, opts: Parameters<typeof launchOptions>[1] = {}, who: Parameters<typeof launchError>[1] = {}): Promise<NoInfer<W>> {
  const root = who.dir ? findProjectRoot(who.dir) : null;
  if (root !== null) clearLeftBrowsers(root);
  try {
    return closesPromptly(await launchChromium(chromium, 'webgl', opts), { root });
  } catch (err) {
    throw launchError(err, who);
  }
}

/** The report's browser line for a mode: the WebGL launch names the GPU when `PIXELRIVER_PLAYTEST_GPU` put it there. */
export function browserLabel(mode: string, { gpu = gpuWanted() } = {}) {
  if (mode === 'webgpu') return 'new headless (WebGPU on SwiftShader)';
  return gpu ? 'headless shell (WebGL on the GPU: PIXELRIVER_PLAYTEST_GPU, no WebGPU)' : 'headless shell (WebGL on SwiftShader, no WebGPU)';
}

/**
 *   `secrets` replaces reading the key stores for the leak gate (tests). `gpuCheck` true runs the GPU check whatever
 *   PIXELRIVER_PLAYTEST_GPU says (and under tests), a mode name ('gpu-run') runs that mode, false leaves it out; `launchGpu`
 *   replaces the GPU launch (tests).
 *   `sizes` (all, desktop, phone-portrait, phone-landscape, small or WxH) runs the session once per size, each in its
 *   own context (phones: touch, isMobile, DPR 2), with screenshots named shot-<n>-<size>.png; without it the run is
 *   the one 1280x720 session it always was.
 *   `limit` (--max-seconds): at its `stopAt` the run stops itself. The wait for another run's build lock, the build,
 *   the dev server's start and the browser launches get only the time left; a session, a smoke path or the GPU check
 *   still running is cut (its context closed) and one not started does not start. A page whose first result was
 *   starved and whose run alone the limit cut is cut too (its starved result is the machine's, never reported as the
 *   game's). Each one cut is left out of the report and named in `timeLimit` (cut, never passed: the verdict is NOT
 *   CLEAN). A run whose every size was cut checked no size: no report.json, and a CliError with TIME_LIMIT_EXIT (1
 *   when the build scan found a stored key).
 */
export async function playtest(opts: {
  target?: string; cwd?: string; out?: string; seconds?: number; keys?: string[]; click?: boolean; shots?: number;
  build?: boolean; reuseBuild?: boolean; cmd?: string; port?: number; env?: Record<string, string | undefined>; now?: Date; pad?: boolean; touch?: boolean; resolvePlaywright?: (dir: string) => any;
  sizes?: string | string[]; sheet?: boolean; audioCoverage?: boolean;
  secrets?: Array<{ name: string; value: string }>; gpuCheck?: boolean; launchGpu?: (o: object) => Promise<any>;
  /** The other test-browser Chromium processes running, read when a capture stalled (pool.mts chromiumProcesses; tests pass their own). */
  chromiumCount?: () => Promise<number | null>;
  limit?: TimeLimit | null;
  /** The run on the graphics card, as PIXELRIVER_PLAYTEST_GPU=1 asks for one (default: what the variable says): pictures for a judge. */
  gpu?: boolean;
} = {}) {
  const started = Date.now();
  const {
    target = '.',
    cwd = process.cwd(),
    seconds = 6,
    keys: givenKeys,
    click = true,
    shots = 4,
    build = true,
    reuseBuild = false,
    cmd,
    port,
    env = process.env,
    now = new Date(),
    resolvePlaywright: resolvePw = resolvePlaywright,
  } = opts;
  const isUrl = isUrlTarget(target);
  // the game's pixelriver/project.json: its orientation picks the phone sizes, its traits and stage the checks (none for a bare page)
  const project = playtestProject(isUrl ? cwd : path.resolve(cwd, target));
  let sizes = null;
  if (opts.sizes !== undefined && opts.sizes !== null) {
    try {
      sizes = parseSizes(opts.sizes, { project });
    } catch (err) {
      if (err instanceof SizeError) throw new CliError(`--sizes: ${err.message}`, 2);
      throw err;
    }
  }
  const viewports = sizes ?? [DEFAULT_VIEWPORT];
  const keysGiven = Array.isArray(givenKeys) && givenKeys !== DEFAULT_KEYS;
  const keys = keysGiven ? givenKeys : DEFAULT_KEYS;
  const smokePaths = smokePlan({ viewports, project, pad: opts.pad !== false, touch: opts.touch !== false });

  // a folder or file target is the game (its own node_modules counts); a URL leaves the current folder a plain one
  const pw = isUrl ? resolvePw(cwd) : resolvePw(path.resolve(cwd, target), { game: true });
  if (!pw) throw new CliError(isUrl ? playwrightMissingHint(cwd) : PLAYWRIGHT_INSTALL_HINT, 1);

  // the report goes to the target game's .pixelriver/playtest, where its done gate reads it
  const outDir = makeRunDir({ out: opts.out, cwd, root: (isUrl ? null : targetFolder(path.resolve(cwd, target))) ?? cwd, now, kind: 'playtest' });

  const limit = opts.limit ?? null;
  const stopAt = limit?.stopAt ?? null;
  const over = () => stopAt !== null && Date.now() >= stopAt;
  const timings: Record<string, number> = {};
  let t0 = Date.now();
  let prepared: Awaited<ReturnType<typeof prepareTarget>>;
  try {
    prepared = await prepareTarget({ target, cwd, build, reuseBuild, cmd, port, outDir, env, stopAt });
  } catch (err) {
    // the build or the dev server ran out of the time left: the limit stopped it, whatever its own error says
    if (limit && over()) throw nothingChecked(limit, `before the game was ready to play (${String(errorMessage(err) ?? err).split('\n')[0]})`);
    throw err;
  }
  timings.buildMs = Date.now() - t0;
  const notes = prepared.notes.slice();
  let secretsReport: Awaited<ReturnType<typeof scanBuildOutput>>;
  const named = Boolean(sizes);
  const sessionOpts = (vp: (typeof viewports)[number]) => ({ seconds, keys: keysForSize(keys, vp, { keysGiven }), click, shots, outDir, viewport: vp, shotName: named ? (n: number) => `shot-${n}-${vp.id}.png` : (n: number) => `shot-${n}.png`, stopAt });
  let browser: Browser | undefined;
  const sessions: PlaytestSession[] = [];
  // the sizes whose session finished (`sessions` in order), and what the --max-seconds limit cut
  const finished: Viewport[] = [];
  const cut: { sizes: string[]; smoke: string[]; gpu: boolean } = { sizes: [], smoke: [], gpu: false };
  // "the --max-seconds 100 limit": only a run with a limit cuts anything, so a cut without one is a bug
  const byLimit = () => {
    if (!limit) throw new Error('a page was cut without a --max-seconds limit');
    return `the --max-seconds ${limit.maxSeconds} limit`;
  };
  const smoke: SmokeResult[] = [];
  let browserMode = 'webgl';
  let renderer = null;
  // the GPU check (gpu-check.mts): one session at the first size in an extra browser (the GPU; SwiftShader under
  // PIXELRIVER_PLAYTEST_GPU=1, whose run is on the GPU), beside the first session, the other sizes and the smoke paths
  const gpu = opts.gpu ?? gpuWanted();
  const gpuMode = resolveGpuCheckMode(opts.gpuCheck ?? (opts.gpu ? 'gpu-run' : undefined));
  const side = checkSide(gpuMode);
  let gpuCheck: ReturnType<typeof gpuCheckSkipped> | ReturnType<typeof sessionCheck> = gpuCheckSkipped(gpuMode);
  let gpuRun = null;
  let gpuJob: ReturnType<typeof withGpuBrowser> | null = null;
  t0 = Date.now();
  // a launch's own cap, cut to the time the limit leaves (Playwright's own is 3 min)
  const launchCap = (ms: number) => (stopAt === null ? {} : { timeout: untilStop(ms, stopAt) });
  try {
    notes.push(...orientationNotes(project, sizes ?? []));
    const costNote = keysCostNote(keys, viewports.map((vp) => keysForSize(keys, vp, { keysGiven })));
    if (costNote) notes.push(costNote);
    // Teardown also covers errors before browser launch.
    secretsReport = await scanBuildOutput({
      dir: prepared.servedDir && prepared.servedDir !== prepared.projectDir ? prepared.servedDir : null,
      base: prepared.projectDir ?? cwd,
      env,
      secrets: opts.secrets,
      reason: prepared.servedDir ? 'the game is served from its own folder, so there is no build output folder (dist/, build/ or out/) to scan: run pixelriver scan <folder>' : undefined,
    });
    if (prepared.build && prepared.projectDir) mapBuildPaths(secretsReport, path.relative(prepared.projectDir, prepared.servedDir), prepared.build.from ?? 'dist');
    timings.scanMs = Date.now() - t0;
    t0 = Date.now();
    try {
      browser = await launchWebgl(pw.chromium, { gpu, ...launchCap(BROWSER_LAUNCH_MS) }, { pw, dir: isUrl ? cwd : path.resolve(cwd, target), serverReady: !isUrl });
    } catch (err) {
      // a launch that ran out of the time the limit left: the limit stopped it, whatever the launch error says
      if (limit && over()) throw nothingChecked(limit, `before the browser started (${String(errorMessage(err) ?? err).split('\n')[0]})`, { leak: secretsReport.leak === true });
      throw err;
    }
    timings.launchMs = Date.now() - t0;
    t0 = Date.now();
    // the GPU session follows the SwiftShader session's wall time (wallPace): same steps alone are not the same timeline
    const pace = gpuChecking(gpuMode) ? wallPace() : null;
    // the GPU browser's launch cut short by the limit: when it then does not start, the limit cut the check
    let gpuLaunchCut = false;
    if (gpuChecking(gpuMode)) {
      // the same timeline as the first size; its frames, errors and warnings stay out of the report: only its last
      // frames are compared
      const gpuSession = (b: Browser) => runSession(b, prepared.url, { ...sessionOpts(viewports[0]), shots: 1, shotName: () => side.shot, stopIfWebgpuMissing: false, pace: side.reverse ? { lead: pace } : { follow: pace } });
      const gpuTimeout = untilStop(GPU_LAUNCH_TIMEOUT_MS, stopAt);
      gpuLaunchCut = gpuTimeout < GPU_LAUNCH_TIMEOUT_MS;
      gpuJob = withGpuBrowser(pw.chromium, { ...launchOptions('webgl', { gpu: !side.reverse }), timeout: gpuTimeout }, gpuSession, { launch: opts.launchGpu, reverse: side.reverse, dir: isUrl ? cwd : path.resolve(cwd, target) });
      // a leading SwiftShader session that never ran (its launch failed) leaves the run's own GPU session no wait
      if (side.reverse) gpuJob.then(() => pace!.close());
    }
    // WebGL games run exactly as before. A game that asks for a WebGPU adapter and gets none here stops
    // early and is re-run in the WebGPU launch (new headless), or reported with webgpu "unavailable".
    let session: PlaytestSession = await runSession(browser, prepared.url, { ...sessionOpts(viewports[0]), stopIfWebgpuMissing: true, pace: pace ? (side.reverse ? { follow: pace } : { lead: pace }) : null });
    // a game that asked for WebGPU and got none runs again in the WebGPU launch: past the limit that run is cut
    if (wantsWebgpu(session.webgpu) && session.webgpu.granted === 0 && !session.cut && over()) session = { ...session, cut: true };
    if (wantsWebgpu(session.webgpu) && session.webgpu.granted === 0 && !session.cut) {
      let gpuBrowser = null;
      try {
        gpuBrowser = closesPromptly(await launchChromium(pw.chromium, 'webgpu', launchCap(BROWSER_LAUNCH_MS)), { root: findProjectRoot(isUrl ? cwd : path.resolve(cwd, target)) });
      } catch (err) {
        // the launch ran out of the time the limit left: the WebGPU run is cut, not a game without WebGPU
        if (over()) session = { ...session, cut: true };
        else {
          notes.push(
            `The game asked for WebGPU, but Chromium's new headless mode could not launch (${String(errorMessage(err) ?? err).split('\n')[0]}), ` +
              `so it ran without WebGPU. Install the full Chromium build: in the game folder run ${INSTALL_BROWSER_COMMAND}`,
          );
        }
      }
      if (gpuBrowser) {
        await browser.close().catch(() => {});
        browser = gpuBrowser;
        browserMode = 'webgpu';
        session = await runSession(browser, prepared.url, { ...sessionOpts(viewports[0]), stopIfWebgpuMissing: false });
        notes.push(
          session.webgpu.granted > 0
            ? 'The game asked for WebGPU: ran in Chromium new headless with a SwiftShader WebGPU adapter.'
            : 'The game asked for WebGPU, but no adapter was available even in Chromium new headless (SwiftShader WebGPU).',
        );
      } else if (session.aborted && !session.cut) {
        session = await runSession(browser, prepared.url, { ...sessionOpts(viewports[0]), stopIfWebgpuMissing: false });
      }
    }
    // the other sizes, and the pad and touch smoke paths, each in its own context: two at once where the machine has
    // room and the first session's captures were quick, else in turns, the sizes first (capturePages); in turns too
    // when the first session stalled or timed out (no captures to measure, and the machine just proved starved)
    const atOnce = starvedSession(session) ? 1 : capturePages({ avgMs: session.shotStats?.n ? session.shotStats.ms / session.shotStats.n : null, maxMs: session.shotStats?.max ?? null });
    // the browser the other pages run in: nothing assigns `browser` after this line
    const launched = browser;
    const sizeRun = (vp: (typeof viewports)[number]) => runSession(launched, prepared.url, { ...sessionOpts(vp), stopIfWebgpuMissing: false });
    const smokeRun = (p: (typeof smokePaths)[number]) => runSmokePath(launched, prepared.url, { viewport: p.viewport, outDir, smoke: p.smoke, stopAt });
    const pages = pool<{ size: PlaytestSession } | { smoke: SmokeResult }>([...viewports.slice(1).map((vp) => async () => ({ size: await sizeRun(vp) })), ...smokePaths.map((p) => async () => ({ smoke: await smokeRun(p) }))], atOnce);
    const [done, gpuDone] = await Promise.all([pages, gpuJob]);
    const others = done.flatMap((d) => ('size' in d ? [d.size] : []));
    const smokes = done.flatMap((d) => ('smoke' in d ? [d.smoke] : []));
    // a page that timed out while others ran beside it (a busy machine starves a software renderer) runs once more
    // alone, with the GPU check done: only the second result is reported (retriedAlone keeps the first reason). A page
    // that ran alone already (the first session without a GPU check, the others in turns) is not run again.
    const wide = Math.min(atOnce, viewports.length - 1 + smokePaths.length);
    const beside = (i: number) => (i > 0 && wide > 1 ? `with ${wide} pages at once` : gpuJob ? 'beside the GPU check' : null);
    const all: PlaytestSession[] = [session, ...others];
    // A starved first result is the machine's, not the game's: only the run alone counts. When the limit cut that run,
    // the page is cut (named in timeLimit, run again by the rest), never reported by its starved first result.
    const cutAlone = (what: string, first: string | null | undefined, besideText: string) => notes.push(`${what}: ${first ?? 'a time-out'} ${besideText}; ${byLimit()} cut its run alone, so it is not checked`);
    for (let i = 0; i < all.length; i++) {
      const besideText = beside(i);
      if (!besideText || all[i].cut || !starvedSession(all[i])) continue;
      const first = all[i];
      const again: PlaytestSession = await runSession(browser, prepared.url, { ...sessionOpts(viewports[i]), stopIfWebgpuMissing: false });
      if (again.cut) {
        all[i] = { ...first, cut: true };
        cutAlone(named ? viewports[i].id : 'the session', first.stalled ?? first.loadError, besideText);
        continue;
      }
      all[i] = { ...again, retriedAlone: { firstReason: first.stalled ?? first.loadError, ran: besideText, ...(first.canvasFilters?.length ? { canvasFilters: first.canvasFilters } : {}) } };
      notes.push(retriedNote(named ? viewports[i].id : 'the session', all[i]));
    }
    const smokeBeside = beside(1);
    for (let i = 0; i < smokes.length; i++) {
      if (!smokeBeside || smokes[i].cut || !starvedSmoke(smokes[i])) continue;
      const first = smokes[i];
      const again = await smokeRun(smokePaths[i]);
      if (again.cut) {
        smokes[i] = { ...first, cut: true };
        cutAlone(`the ${first.kind} smoke path`, first.error, smokeBeside);
        continue;
      }
      smokes[i] = { ...again, retriedAlone: { firstReason: first.error ?? null, ran: smokeBeside } };
      notes.push(retriedNote(`the ${first.kind} smoke path`, smokes[i]));
    }
    session = all[0];
    if (gpuJob) {
      if (browserMode !== 'webgl') gpuCheck = { status: 'not-run', why: 'the game runs on WebGPU' };
      // the GPU session the limit cut, or its browser's launch the limit cut short: no frames to compare
      else if (gpuDone?.value?.cut === true || (gpuLaunchCut && !gpuDone?.value && !gpuDone?.noHardware && over())) {
        gpuCheck = { status: 'not-run', why: `cut by ${byLimit()}` };
        cut.gpu = true;
      } else if (session.cut) gpuCheck = { status: 'not-run', why: `the first size was cut by ${byLimit()}: it runs with the rest` };
      else if (!session.loadOk) gpuCheck = { status: 'not-run', why: 'the page did not load' };
      else if (session.stalled) gpuCheck = { status: 'not-run', why: `the capture stalled (${session.stalled})` };
      // the GPU session followed the first run's timeline, not the rerun's: their frames are not the same moments
      else if (session.retriedAlone) gpuCheck = { status: 'not-run', why: `the first size ran again alone (${session.retriedAlone.firstReason ?? 'a time-out'}), off the GPU session's timeline: run again for the check` };
      else gpuRun = gpuDone;
    }
    // what the limit cut is left out of the report (what a cut page saw so far is no check of it) and named instead
    for (const [i, s] of all.entries()) {
      if (s.cut) cut.sizes.push(viewports[i].id);
      else {
        sessions.push(s);
        finished.push(viewports[i]);
      }
    }
    for (const s of smokes) {
      if (s.cut) cut.smoke.push(s.kind);
      else smoke.push(s);
    }
    timings.sessionMs = Date.now() - t0;
    renderer = await probeRenderer(browser);
  } finally {
    try {
      if (browser) await browser.close().catch(() => {});
      // a run that threw before it waited for the extra session: let it finish (it closes its own browser)
      if (gpuJob) await gpuJob;
    } finally {
      await prepared.stop();
    }
  }
  // every size cut: no size was checked (what a smoke path saw is no report of the game's sizes)
  if (limit && !sessions.length) throw nothingChecked(limit, `before ${andList(cut.sizes)} ran to the end`, { leak: secretsReport.leak === true });
  const session = sessions[0];
  // the first size cut after a later one finished: the report's top-level page fields are that later size's
  if (finished[0].id !== viewports[0].id) notes.push(`${viewports[0].id} was cut by ${byLimit()}: the page fields at the top of this report are ${finished[0].id}'s`);
  sessions.forEach((s, i) => notes.push(...s.notes.map((n) => (named && finished[i].id !== viewports[0].id ? `[${finished[i].id}] ${n}` : n))));

  const screenshots = sessions.flatMap((s) => s.screenshots);
  const shotStats = sessions.reduce((a, s) => ({ n: a.n + s.shotStats.n, ms: a.ms + s.shotStats.ms, max: Math.max(a.max, s.shotStats.max) }), { n: 0, ms: 0, max: 0 });
  Object.assign(timings, { shots: shotStats.n, shotAvgMs: shotStats.n ? Math.round(shotStats.ms / shotStats.n) : 0, shotMaxMs: shotStats.max });
  const merge = <T extends string[]>(pick: (s: PlaytestSession) => T) => (named ? mergeBySize(sessions.map(pick), finished.map((v) => v.id)) : pick(session));
  // every size's warnings and the smoke paths', each text once with its count (GL driver noise left out)
  const consoleWarnings = mergeWarnings([...sessions, ...smoke].map((s) => s.consoleWarnings));
  if (gpuRun) gpuCheck = sessionCheck(session, side.reverse ? onMainGpu(gpuRun, renderer) : gpuRun, consoleWarnings, { reverse: side.reverse });
  // a stalled capture, or a smoke path whose page timed out, names the other test-browser Chromium processes running
  // (its browsers are closed by now, so they are the others'): best effort, left out when the process list cannot be read
  const chromium = sessions.some((s) => s.stalled) || smoke.some((s) => starvedSmoke(s)) ? await (opts.chromiumCount ?? chromiumProcesses)().catch(() => null) : null;
  const made = {
    url: prepared.url,
    loadOk: sessions.every((s) => s.loadOk),
    loadError: sessions.find((s) => s.loadError)?.loadError ?? null,
    // pages that loaded and then stalled (a capture or a page call that timed out), even run again alone, with the CSS
    // filters over the canvas the stalled page showed (the verdict names them as the likely cost)
    ...(sessions.some((s) => s.stalled)
      ? {
          captureStalled: sessions.flatMap((s, i) => {
            const filters = stallFilters(s);
            return s.stalled ? [{ size: finished[i].id, reason: s.stalled, alone: Boolean(s.retriedAlone), ...(filters ? { canvasFilters: filters } : {}) }] : [];
          }),
        }
      : {}),
    ...(typeof chromium === 'number' ? { chromiumProcesses: chromium } : {}),
    consoleErrors: merge((s) => s.consoleErrors),
    consoleWarnings,
    pageErrors: merge((s) => s.pageErrors),
    failedRequests: explainFailed(named ? sessions.flatMap((s, i) => s.failedRequests.map((f) => ({ ...f, size: finished[i].id }))) : session.failedRequests, prepared),
    canvas: session.canvas,
    framesChanged: session.framesChanged,
    inputChangedFrame: session.inputChangedFrame,
    inputVerdict: session.inputVerdict,
    inputEvidence: session.inputEvidence,
    ...inputModes(session),
    textWarnings: sessions.flatMap((s, i) => textWarnings(s.uiSystem, finished[i].id)),
    audioContextCreated: session.audio.contextCreated,
    audio: session.audio,
    testHook: session.testHook,
    testHookInitial: session.testHookInitial,
    ...(session.legibility ? { legibility: session.legibility } : {}),
    ...(session.uiSystem ? { uiSystem: session.uiSystem } : {}),
    kit: session.kit ? 'present' : 'absent',
    ...(session.kit ? { clock: session.kit.clock, objectives: session.kit.objectives } : {}),
    screenshots,
    // 'not-requested' (the game never asked: WebGL/2D games), else whether the page got a WebGPU adapter.
    webgpu: !wantsWebgpu(session.webgpu) ? 'not-requested' : session.webgpu.granted > 0 ? 'available' : 'unavailable',
    webgpuRequested: wantsWebgpu(session.webgpu),
    browser: browserLabel(browserMode, { gpu }),
    renderer: renderer ? { ...renderer, capture: 'native game loop (the page runs on its own; no kit stepping)' } : null,
    ...(gpuCheck ? { gpuCheck } : {}),
    ...(session.capture ? { capture: session.capture } : {}),
    durationMs: Date.now() - started,
    timings,
    buildRecipe: prepared.buildRecipe,
    degradedBuild: prepared.degradedBuild,
    servedDir: prepared.servedDir,
    ...(prepared.build ? { build: prepared.build } : {}),
    keys,
    seconds,
    frameDiffs: session.frameDiffs,
    ...(named ? { sizes: sessions.map((s, i) => ({ ...sizeResult(s, finished[i]), keys: keysForSize(keys, finished[i], { keysGiven }) })) } : {}),
    ...(smoke.length ? { smoke: Object.fromEntries(smoke.map((s) => [s.kind, { ...s, failedRequests: explainFailed(s.failedRequests, prepared) }])) } : {}),
    ...(project ? { project: { orientation: orientationOf(project), pixelArt: isPixelArt(project), stage: project.stage ?? null } } : {}),
    notes,
    outDir,
    secrets: secretsReport,
    ...(limit ? { timeLimit: timeLimitRecord(limit, cut, viewports[0].id) } : {}),
  };
  // the pixel-crispness check (pixel-art trait): every size's and smoke path's scale must be one whole number
  const scales = [...sessions.map((s, i) => ({ size: finished[i].id, scale: s.canvas?.pixelScale })), ...smoke.map((s) => ({ size: `${s.size} (${s.kind} smoke)`, scale: s.pixelScale }))];
  const crisp: { crispness?: { checked: number; errors: string[] } } = isPixelArt(project) ? { crispness: { checked: scales.filter((r) => r.scale).length, errors: crispnessErrors(scales) } } : {};
  // the verdict (never clean when the limit cut anything), and what the checks below add
  const report: typeof made & typeof crisp & { verdict: ReturnType<typeof playtestVerdict>; audioCoverage?: ReturnType<typeof coverageReport>; sheet?: string } = Object.assign(made, crisp, { verdict: cutVerdict(playtestVerdict({ ...made, ...crisp }), made.timeLimit) });
  if (opts.audioCoverage) {
    const shipped = shippedAudio({ servedDir: prepared.servedDir, projectDir: prepared.projectDir });
    // the served copy holds what the build wrote: name it by that folder
    if (shipped && prepared.build?.from) shipped.source = prepared.build.from;
    // shipped files and the game's named code-made sounds, merged across sizes
    report.audioCoverage = coverageReport({ shipped, blocks: sessions.map((s) => s.audio), error: 'no local game folder to list shipped audio from (a URL target): run it on the game folder' });
  }
  if (opts.sheet && screenshots.length) {
    try {
      const file = path.join(outDir, 'sheet.png');
      const sheet = named ? writeSheet({ out: file, ...gridBySize(screenshots, finished.map((v) => v.id)) }) : writeSheet({ out: file, files: screenshots });
      report.sheet = sheet.out;
    } catch (err) {
      notes.push(`sheet: not written (${String(errorMessage(err) ?? err).split('\n')[0]})`);
    }
  }
  // written whole or not at all: the done gate never reads a half-written newest report
  const reportFile = path.join(outDir, 'report.json');
  writeFileSync(`${reportFile}.tmp`, JSON.stringify(report, null, 2) + '\n');
  renameWithRetry(`${reportFile}.tmp`, reportFile);
  return report;
}

/**
 * A run's --max-seconds limit in its report (report.json `timeLimit`): `reached` when it cut anything; `cut` what did
 * not run to its end (the sizes by id, then "the pad smoke path", "the touch smoke path", "the GPU check"), never
 * passed; `rest` the --sizes that runs the rest: the sizes cut, else the first size (the smoke paths and the GPU check
 * run with any size).
 */
export function timeLimitRecord(limit: TimeLimit, cut: { sizes: string[]; smoke: string[]; gpu: boolean }, first: string) {
  const names = [...cut.sizes, ...cut.smoke.map((kind) => `the ${kind} smoke path`), ...(cut.gpu ? ['the GPU check'] : [])];
  return { maxSeconds: limit.maxSeconds, reached: names.length > 0, cut: names, ...(names.length ? { rest: (cut.sizes.length ? cut.sizes : [first]).join(',') } : {}) };
}

/** A report's `timeLimit` (timeLimitRecord). */
export type TimeLimitRecord = ReturnType<typeof timeLimitRecord>;

/** "stopped at the --max-seconds 100 limit before small and the touch smoke path ran to the end: not checked, so not passed". */
export const timeLimitReason = (t: Pick<TimeLimitRecord, 'maxSeconds' | 'cut'>) => `stopped at the --max-seconds ${t.maxSeconds} limit before ${andList(t.cut)} ran to the end: not checked, so not passed`;

/**
 * The verdict of a run its --max-seconds limit cut: never clean, the cut its last reason. `blocking` stays the found
 * problems' alone: a cut is no failure of the game (the run exits TIME_LIMIT_EXIT, not 1).
 */
export function cutVerdict(v: ReturnType<typeof playtestVerdict>, t: TimeLimitRecord | undefined): ReturnType<typeof playtestVerdict> {
  if (!t?.reached) return v;
  return { ...v, clean: false, reasons: [...v.reasons, timeLimitReason(t)] };
}

/**
 * The refusal of a run its --max-seconds limit stopped before it checked anything (before the game was ready, before
 * the browser started, or with every size cut): no report.json, exit TIME_LIMIT_EXIT. `leak`: the build scan that did
 * run found a stored key in the build output, a failure whatever the limit cut: exit 1 (key-in-build), as a run that
 * writes its report exits for it. `what`: what was not checked ("size" for pixelriver playtest, "step" for a script);
 * `fewer`: what a shorter run would drop.
 */
export function nothingChecked(limit: TimeLimit, when: string, { leak = false, what = 'size', fewer = 'fewer sizes, --keys or --seconds' }: { leak?: boolean; what?: string; fewer?: string } = {}) {
  const key = leak ? '; and a stored key is inside the build output (pixelriver scan shows where), which fails the run whatever the limit cut' : '';
  const message = `stopped at the --max-seconds ${limit.maxSeconds} limit ${when}: no ${what} was checked, so no report.json was written${key}; give it more time (a --max-seconds about 20 s under the shell tool's timeout, which goes up to 10 min), or ${fewer}`;
  if (leak) return new CliError(message, 1, { error: { code: 'key-in-build', fix: 'take the key out of the game (pixelriver scan shows where), then run it again with more time' } });
  return new CliError(message, TIME_LIMIT_EXIT, { error: { code: 'time-limit', fix: 'run it again with more time, or a shorter run' } });
}

/**
 * Failed requests with a `reason` where PixelRiver's own server refused a file that is there: a 404 for a path that
 * differs from the file on disk only by letter case (a case-insensitive disk hides it until the game is hosted).
 * @param prepared the served target (prepareTarget)
 */
export function explainFailed(list: Array<{ url: string; status?: number }>, prepared: { url: string; servedDir: string | null; buildRecipe: string }) {
  if (!prepared?.servedDir || prepared.buildRecipe === 'dev-server' || prepared.buildRecipe === 'none') return list;
  return (list ?? []).map((f) => {
    if (f?.status !== 404) return f;
    try {
      const u = new URL(f.url);
      if (u.origin !== new URL(prepared.url).origin) return f;
      const reason = caseMismatchReason(prepared.servedDir!, decodeURIComponent(u.pathname));
      return reason ? { ...f, reason } : f;
    } catch {
      return f;
    }
  });
}

/**
 * The leak scan read the served copy of the build (.pixelriver/prod-build/<hash>/…), which holds exactly what the build
 * wrote to dist/: name the files by the folder the build wrote (dist/assets/app.js), where the agent looks for them.
 */
function mapBuildPaths(report: Record<string, unknown>, servedRel: string, from: string) {
  const prefix = `${servedRel.split(path.sep).join('/')}/`;
  const map = (f: unknown) => (typeof f === 'string' && f.startsWith(prefix) ? `${from}/${f.slice(prefix.length)}` : f);
  if (Array.isArray(report.hits)) report.hits = report.hits.map((h) => ({ ...h, file: map(h.file) }));
  if (Array.isArray(report.skipped)) report.skipped = report.skipped.map(map);
}

/** Unique messages across sizes; one seen at only some sizes is prefixed with them ("[phone-portrait] …"). */
function mergeBySize(lists: string[][], ids: string[]) {
  const seen = new Map<string, Set<string>>();
  lists.forEach((list, i) => {
    for (const msg of list) {
      if (!seen.has(msg)) seen.set(msg, new Set());
      seen.get(msg)!.add(ids[i]);
    }
  });
  return [...seen].map(([msg, at]) => (at.size === ids.length ? msg : `[${[...at].join(', ')}] ${msg}`));
}

/** The folder of a target path: itself, or the folder of a file; null when it does not exist. */
function targetFolder(p: string) {
  try {
    return statSync(p).isFile() ? path.dirname(p) : p;
  } catch {
    return null;
  }
}

/** The pixelriver/project.json of the project a playtest runs in (from `dir` up), or null outside one. */
export function playtestProject(dir: string) {
  const root = findProjectRoot(dir);
  if (!existsSync(path.join(root, PROJECT_FILE))) return null;
  try {
    return readProject(root);
  } catch {
    return null;
  }
}

/** Does the project carry the pixel-art trait? */
export const isPixelArt = (project: { traits?: unknown } | null | undefined) => Array.isArray(project?.traits) && project.traits.includes('pixel-art');

/** The stages at which a NOT CLEAN playtest fails (exit 1): new checks warn while building and block at Finishing. */
export const BLOCKING_STAGES = Object.freeze(['finishing', 'done']);

/**
 * Where the smoke paths run: the pad at the first desktop size of the run (else 1280x720), touch at the first phone
 * size of the run that suits the recorded orientation (else phone-landscape for a landscape game, phone-portrait
 * otherwise).
 */
export function smokePlan({ viewports, project, pad = true, touch = true }: { viewports: ReadonlyArray<Viewport>; project: unknown; pad?: boolean; touch?: boolean }) {
  const out = [];
  if (pad) out.push({ viewport: viewports.find((v) => !v.hasTouch) ?? DEFAULT_VIEWPORT, smoke: PAD_SMOKE });
  if (touch) {
    const o = orientationOf(project);
    out.push({ viewport: viewports.find((v) => v.hasTouch && (o === 'any' || v.orientation === o)) ?? phoneSizesFor(project)[0], smoke: TOUCH_SMOKE });
  }
  return out;
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const shortUrl = (u: string) => {
  try {
    return new URL(u).pathname;
  } catch {
    return String(u);
  }
};

type VerdictErrors = Partial<Pick<PageWatch, 'failedRequests' | 'pageErrors' | 'consoleErrors'>>;
type VerdictSource = VerdictErrors & {
  loadOk: boolean; loadError?: string | null; captureStalled?: Parameters<typeof stalledReason>[0][]; chromiumProcesses?: number;
  consoleWarnings?: PageWatch['consoleWarnings']; smoke?: Record<string, VerdictErrors & { kind: string }>;
  audio?: { files?: unknown; warnings?: unknown } | null; secrets?: { leak?: unknown }; crispness?: { errors: string[] };
  project?: { stage?: unknown }; gpuCheck?: Parameters<typeof gpuReason>[0];
};

/**
 * The one-line verdict of `pixelriver playtest`: CLEAN, or NOT CLEAN with each reason: the page did not load, a page
 * that loaded and whose capture stalled even run again alone (stalledReason), failed
 * requests (with their paths), page or console errors, asset and animation warnings, audio that would not decode, a
 * stored key in the build, (pixel-art trait) a pixel scale that is not one whole number, and a failed GPU check (the
 * last frames go blank on the GPU). The smoke paths' errors count too. Other console warnings never make a run NOT
 * CLEAN. `blocking` (exit 1): NOT CLEAN at Finishing or done (pixelriver/project.json stage); while building it is a warning. `capturesRefused`: a reason that evidence.mts
 * captureDirt also checks (failed requests, page or console errors, asset warnings), so a capture whose page logged it
 * is refused as evidence; the other reasons never refuse a capture.
 */
export function playtestVerdict<T extends VerdictSource>(r: T): { clean: boolean; reasons: string[]; blocking: boolean; capturesRefused: boolean } {
  const smoke = Object.values(r.smoke ?? {});
  const all = (k: 'consoleErrors' | 'pageErrors') => [...(r[k] ?? []), ...smoke.flatMap((s) => (s[k] ?? []).map((x) => `[${s.kind} smoke] ${x}`))];
  const reasons = [];
  if (!r.loadOk) reasons.push(`the page did not load${r.loadError ? ` (${r.loadError})` : ''}`);
  for (const st of Array.isArray(r.captureStalled) ? r.captureStalled : []) reasons.push(stalledReason({ ...st, chromium: r.chromiumProcesses }));
  const failed = [...(r.failedRequests ?? []), ...smoke.flatMap((s) => s.failedRequests ?? [])];
  if (failed.length) reasons.push(`${count(failed.length, 'failed request')} (${[...new Set(failed.map((f) => `${f.status ? `HTTP ${f.status}` : f.error ?? 'failed'} ${shortUrl(f.url)}`))].slice(0, 3).join(', ')})`);
  const pageErrors = all('pageErrors');
  if (pageErrors.length) reasons.push(`${count(pageErrors.length, 'page error')} (${String(pageErrors[0]).slice(0, 100)})`);
  const consoleErrors = all('consoleErrors');
  if (consoleErrors.length) reasons.push(`${count(consoleErrors.length, 'console error')} (${String(consoleErrors[0]).slice(0, 100)})`);
  const assets = assetWarnings(r.consoleWarnings);
  const capturesRefused = failed.length + pageErrors.length + consoleErrors.length + assets.length > 0;
  if (assets.length) reasons.push(assetReason(assets));
  // an audio file that would not load is already a failed request; one that would not decode is said here
  const audio = decodeFailures(r);
  if (audio.length) reasons.push(audio.join('; '));
  if (r.secrets?.leak) reasons.push('a stored key is in the build output');
  for (const e of r.crispness?.errors ?? []) reasons.push(e.replace(/ \(the pixel-art trait needs.*$/, ''));
  // the GPU check: SwiftShader's frames are fine, so no capture is refused, but players with a GPU see it blank
  const gpu = gpuReason(r.gpuCheck);
  if (gpu) reasons.push(gpu);
  const stage = typeof r.project?.stage === 'string' ? r.project.stage : null;
  return { clean: reasons.length === 0, reasons, blocking: reasons.length > 0 && stage !== null && BLOCKING_STAGES.includes(stage), capturesRefused };
}

/**
 * The verdict's reason for a page that loaded and then stalled, never "the page did not load", worded by what stalled:
 * a Playwright time-out of a capture is the software renderer (no reason by itself to change the game); a page that
 * stopped answering (a page call or the whole session past its time) may be the game's own main thread, blocked by a
 * loop that never yields, and when it stopped alone too that is the likely cause. `chromium`: the other test-browser
 * Chromium processes running when the run ended (report.chromiumProcesses), named when known: "(page.screenshot:
 * Timeout 30000ms exceeded.; renderer starved; 93 other headless Chromium processes running)". `canvasFilters`: the
 * CSS filters over the canvas the stalled page showed (readCanvasFilters): when there are any, they are named as the
 * likely cost instead of the machine, and the advice is to take them off.
 */
export function stalledReason(st: { size?: string; reason?: string; alone?: boolean; chromium?: number | null; canvasFilters?: unknown }): string {
  const reason = st.reason ?? 'a time-out';
  const blocked = /stopped answering/i.test(reason);
  const where = `${st.size ? ` at ${st.size}` : ''}${st.alone ? ', run again alone too' : ''} (${reason}${starvedText(reason, st.chromium)}): `;
  const filters = canvasFiltersOf(st.canvasFilters) ?? [];
  if (!blocked && filters.length) return `the page loaded, but its capture stalled${where}${pageCostText(filters)}, and measure the frame cost on the GPU (pixelriver perf probe)`;
  if (blocked) {
    return (
      `the page loaded, but then stopped answering${where}` +
      (st.alone
        ? "it stopped alone too, so a busy machine is not the likely cause: look for a loop in the game's update or load that never yields, and measure the frame cost on the GPU (pixelriver perf probe)"
        : "its main thread may be blocked (a loop in the game's update or load that never yields), or the software renderer could not keep up on a busy machine: rerun when the machine is quieter, and measure the frame cost on the GPU (pixelriver perf probe)")
    );
  }
  return (
    `the page loaded, but its capture stalled${where}` +
    'the renderer could not keep up (SwiftShader, often on a busy machine), so this is no load failure and by itself no reason to change the game. ' +
    'Measure the frame cost on the GPU (pixelriver perf probe), rerun when the machine is quieter, or capture on the GPU with PIXELRIVER_PLAYTEST_GPU=1'
  );
}

/** The verdict's reason for asset and animation warnings (page-watch.mts assetWarnings). */
const assetReason = (assets: ReturnType<typeof assetWarnings>) => `${count(assets.length, 'asset/animation warning')} ("${assets[0].text.slice(0, 80)}"${assets[0].count > 1 ? ` x${assets[0].count}` : ''})`;
/** The report's audio files that never decoded (every decode of them failed), as one reason; none when all decoded. */
function decodeFailures(r: { audio?: { files?: unknown } | null } | null | undefined) {
  const failed = (Array.isArray(r?.audio?.files) ? r.audio.files : []).filter((f) => f?.decodeFailed > 0 && f.decoded === 0);
  return failed.length ? [`${count(failed.length, 'audio file')} failed to decode: ${failed.slice(0, 5).map((f) => f.url).join(', ')}`] : [];
}

/**
 * What in a playtest report blocks done: engine asset and animation warnings (page-watch.mts
 * ASSET_WARNING_PATTERNS: "has no frame", "Missing texture", "Failed to process file", ...), audio that would not
 * decode, worded as playtestVerdict words them, and a failed GPU check (a frame that goes blank on the GPU, in an
 * `pixelriver playtest` or `pixelriver playtest script` report), and a run its --max-seconds limit cut (`timeLimit`: what
 * it did not reach was never checked, so it clears nothing). Every other console warning, GL errors included, and the
 * verdict's other reasons, are reported by `pixelriver playtest` and never block done here.
 * @param r a report.json
 */
export function doneBlockers(r: Record<string, any> | null | undefined): string[] {
  if (!r || typeof r !== 'object') return [];
  const assets = assetWarnings(Array.isArray(r.consoleWarnings) ? r.consoleWarnings : []);
  const gpu = gpuReason(r.gpuCheck, { label: true });
  const t: unknown = r.timeLimit;
  const cutBy = isRecord(t) && t.reached === true && typeof t.maxSeconds === 'number' && Array.isArray(t.cut) ? [timeLimitReason({ maxSeconds: t.maxSeconds, cut: t.cut.filter((c): c is string => typeof c === 'string') })] : [];
  return [...(assets.length ? [assetReason(assets)] : []), ...decodeFailures(r), ...(gpu ? [gpu] : []), ...cutBy];
}

/**
 * The newest report under .pixelriver/playtest/<run>/report.json (a `pixelriver playtest` or `pixelriver playtest script` run, by
 * modification time): `{ file, report }`, or null when there is none or it cannot be read. The done gate reads
 * doneGateReports.
 */
export function newestPlaytestReport(projectRoot: string): { file: string; report: Record<string, any> } | null {
  const newest = playtestReportFiles(projectRoot)[0];
  if (!newest) return null;
  const report = readReport(newest.file);
  return report ? { file: newest.file, report } : null;
}

/**
 * Which script a `pixelriver playtest script` report ran: `key`, its path from the project root (`scriptKey`; an older
 * report's `script`, the path from where it ran), and `hash`, its content (`scriptHash`). Null for a full playtest.
 */
export function scriptOf(report: { script?: unknown; scriptKey?: unknown; scriptHash?: unknown } | null | undefined) {
  if (typeof report?.script !== 'string') return null;
  return { key: typeof report.scriptKey === 'string' ? report.scriptKey : report.script, hash: typeof report.scriptHash === 'string' ? report.scriptHash : null };
}

/** Two script runs ran the same script: the same path from the project root, or the same content (a renamed file). */
const sameScript = (a: ReturnType<typeof scriptOf>, b: ReturnType<typeof scriptOf>) => Boolean(a && b) && (a!.key === b!.key || (a!.hash !== null && a!.hash === b!.hash));

/**
 * The reports the done gate reads: the newest full `pixelriver playtest` run (a report.json without `script`) and,
 * newer than it, the newest `pixelriver playtest script` run of each script (both write .pixelriver/playtest/). A clean script tour
 * never clears a dirty full run, and a clean re-run of a script clears only that script's earlier run. Newest first;
 * unreadable reports are skipped. A report whose GPU check gave no verdict (off: PIXELRIVER_PLAYTEST_GPU=0; not run: no GPU,
 * a launch that timed out, --prod; pending: a frame that looked blank, or steps that failed only on the GPU, not
 * compared yet; an older PixelRiver's "not needed"; none at all) takes the GPU verdict of the newest earlier run of the same
 * kind that had one (gpuCheck.carriedFrom names it, carriedBecause says why): only a check that compares it clears a
 * blank. A script run older than the full run whose GPU check failed still counts for that alone (`gpuOnly`), until a
 * later run of that script gives a verdict: the full run's own loop never reaches the state the script captured. Runs
 * of one script are matched by its path from the project root, or its content (scriptOf), so a run from another folder
 * or of the renamed file clears it.
 */
export function doneGateReports(projectRoot: string): { file: string; report: Record<string, any>; gpuOnly?: boolean }[] {
  const out = [];
  const scripts: NonNullable<ReturnType<typeof scriptOf>>[] = [];
  const files = playtestReportFiles(projectRoot);
  const seen = (sc: NonNullable<ReturnType<typeof scriptOf>>) => scripts.some((x) => sameScript(x, sc));
  let fullAt = -1;
  for (const [i, { file }] of files.entries()) {
    const report = readReport(file);
    if (!report) continue;
    const sc = scriptOf(report);
    if (!sc) {
      out.push({ file, report });
      fullAt = i;
      break;
    }
    if (seen(sc)) continue;
    scripts.push(sc);
    out.push({ file, report });
  }
  const sameKind = (x: Parameters<typeof scriptOf>[0], y: Parameters<typeof scriptOf>[0]) => (scriptOf(x) === null && scriptOf(y) === null) || sameScript(scriptOf(x), scriptOf(y));
  const rel = (file: string) => path.relative(projectRoot, file).split(path.sep).join('/');
  const verdict = (r: ReturnType<typeof doneGateReports>[number]['report'] | null) => ['ok', 'failed'].includes(r?.gpuCheck?.status);
  // the GPU verdict of `entry` or, when it gave none, of the newest earlier run of the same kind that gave one
  const carry = (entry: ReturnType<typeof doneGateReports>[number]) => {
    if (verdict(entry.report)) return entry;
    const c = entry.report.gpuCheck;
    const because = c?.status === 'off'
      ? 'had the check off'
      : c?.status === 'not-run'
        ? `did not run the check (${String(c.why ?? 'not run').slice(0, 80)})`
        : c?.status === 'pending'
          ? `left it not compared (${String(c.why ?? 'pending').slice(0, 80)})`
          : 'had no GPU check';
    for (const { file } of files.slice(files.findIndex((x) => x.file === entry.file) + 1)) {
      const older = readReport(file);
      if (!older || !sameKind(older, entry.report) || !verdict(older)) continue;
      if (older.gpuCheck.status === 'failed') return { ...entry, report: { ...entry.report, gpuCheck: { ...older.gpuCheck, carriedFrom: rel(file), carriedBecause: because } } };
      break;
    }
    return entry;
  };
  const picked = out.map(carry);
  // script runs older than the full run: each script's newest one, for a GPU check that failed there only
  if (fullAt >= 0) {
    for (const { file } of files.slice(fullAt + 1)) {
      const report = readReport(file);
      const sc = scriptOf(report);
      if (!sc || seen(sc)) continue;
      scripts.push(sc);
      const entry = carry({ file, report });
      if (entry.report.gpuCheck?.status === 'failed') picked.push({ file, report: { script: report.script, ...(report.scriptKey ? { scriptKey: report.scriptKey } : {}), ...(report.scriptHash ? { scriptHash: report.scriptHash } : {}), gpuCheck: entry.report.gpuCheck }, gpuOnly: true });
    }
  }
  return picked;
}

/** The report.json files under .pixelriver/playtest/<run>/, newest first by modification time (runs still going have none). */
function playtestReportFiles(projectRoot: string) {
  const dir = path.join(projectRoot, '.pixelriver', 'playtest');
  let entries = [];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const file = path.join(dir, e.name, 'report.json');
    try {
      files.push({ file, at: statSync(file).mtimeMs });
    } catch {
      // a run folder without a report (a run still going, or killed)
    }
  }
  return files.sort((a, b) => b.at - a.at);
}

/** A report.json as an object, or null when it cannot be read. */
function readReport(file: string) {
  try {
    const report = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    return report && typeof report === 'object' && !Array.isArray(report) ? report : null;
  } catch {
    return null;
  }
}

/**
 * The CSS filters over the canvas a stalled session's page showed: its own read, else the first run's when it ran again
 * alone (a starved page's second read may get no answer in time); null for a session that did not stall or showed none.
 */
function stallFilters(s: PlaytestSession): CanvasFilter[] | null {
  if (!s.stalled) return null;
  if (s.canvasFilters?.length) return s.canvasFilters;
  return s.retriedAlone?.canvasFilters?.length ? s.retriedAlone.canvasFilters : null;
}

/** The first tap or click is separate from keyboard probes. A wait-only sequence sends no keys. */
function inputModes(s: PlaytestSession) {
  const pointer = s.inputVia;
  const input = pointer === 'none' && s.inputEvidence.perKey.length ? 'keyboard' : pointer;
  return { input, pointer };
}

/** Only flag common UTF-8 decoding artifacts in sampled labels. A deliberate glyph can match too. */
export function textWarnings(ui: ReturnType<typeof mergeUiSystem>, size: string) {
  const seen = new Set<string>();
  const warnings = [];
  if (ui) for (const { text, el, at } of [...ui.sizes.values, ...ui.families.values]) {
    if (typeof text !== 'string' || seen.has(text) || !/\uFFFD|\u00c3[\u0080-\u00bf]|\u00e2[\u0080-\u009f\u20ac\u2020\u2021\u0153]/u.test(text)) continue;
    seen.add(text);
    warnings.push({ size, el, at, text });
  }
  return warnings;
}

/** The per-size block of a multi-size report. */
function sizeResult(s: PlaytestSession, vp: Parameters<typeof sizeRecord>[0]) {
  const filters = stallFilters(s);
  return {
    size: sizeRecord(vp),
    loadOk: s.loadOk,
    loadError: s.loadError,
    ...(s.stalled ? { stalled: s.stalled } : {}),
    ...(filters ? { canvasFilters: filters } : {}),
    ...(s.retriedAlone ? { retriedAlone: s.retriedAlone } : {}),
    consoleErrors: s.consoleErrors,
    consoleWarnings: s.consoleWarnings,
    pageErrors: s.pageErrors,
    failedRequests: s.failedRequests,
    canvas: s.canvas,
    framesChanged: s.framesChanged,
    inputChangedFrame: s.inputChangedFrame,
    inputVerdict: s.inputVerdict,
    inputEvidence: s.inputEvidence,
    ...inputModes(s),
    audio: s.audio,
    ...(s.legibility ? { legibility: s.legibility } : {}),
    ...(s.uiSystem ? { uiSystem: s.uiSystem } : {}),
    ...(s.capture ? { capture: s.capture } : {}),
    screenshots: s.screenshots,
  };
}

/**
 * The path of a fresh, git-ignored run folder: <project>/.pixelriver/<kind>/<timestamp>[-n], the project found from
 * `root` (the game folder a run was pointed at) or else `cwd`; or --out, resolved against `cwd`. A project folder whose
 * .pixelriver is the PixelRiver home itself (the user's home folder outside any project) is refused.
 */
function runDirPath({ out, cwd, root: from, now = new Date(), kind = 'playtest' }: RunDirOptions) {
  if (out) return path.resolve(cwd, out);
  const root = findProjectRoot(from ?? cwd);
  const local = path.join(root, '.pixelriver');
  if (samePath(local, pixelriverHome())) {
    throw new CliError(`${root} is no game folder: its .pixelriver is the PixelRiver home. Run from the game's folder, name it as the target, or pass --out <dir>.`, 2);
  }
  mkdirSync(local, { recursive: true });
  if (!existsSync(path.join(local, '.gitignore'))) writeFileSync(path.join(local, '.gitignore'), '*\n');
  const base = path.join(local, kind, stampForPath(now));
  let dir = base;
  for (let i = 2; existsSync(dir); i++) dir = `${base}-${i}`;
  return dir;
}

/** What runDirPath reads: `out` (--out) names the folder, else a fresh one is made under the project found from `root` or `cwd`. */
type RunDirOptions = { out?: string | null | false; cwd: string; root?: string | null; now?: Date; kind?: string };

/** The same folder (case-insensitive on Windows and macOS, whose usual file systems are). */
const samePath = (a: string, b: string) => {
  const fold = (p: string) => (process.platform === 'win32' || process.platform === 'darwin' ? path.resolve(p).toLowerCase() : path.resolve(p));
  return fold(a) === fold(b);
};

/** Create and return a fresh run folder (see runDirPath). Two runs started in the same second get -2, -3, … */
export function makeRunDir(opts: RunDirOptions) {
  for (let i = 0; i < 20; i++) {
    const dir = runDirPath(opts);
    try {
      mkdirSync(path.dirname(dir), { recursive: true });
      mkdirSync(dir, { recursive: opts.out !== undefined && opts.out !== null && opts.out !== false });
      return dir;
    } catch (err) {
      if (errorCode(err) !== 'EEXIST') throw err;
    }
  }
  const dir = runDirPath(opts);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** WebGPU adapter requests so far, after in-flight ones settle (up to ~2 s). */
async function readGpu(page: Page) {
  const read = () => page.evaluate(() => (window.__pixelriverGpu ? { ...window.__pixelriverGpu } : null)).catch(() => null);
  let gpu = await read();
  for (let i = 0; i < 20 && gpu && gpu.pending > 0; i++) {
    await sleep(100);
    gpu = await read();
  }
  return { requested: gpu?.requested ?? 0, granted: gpu?.granted ?? 0, probes: gpu?.probes ?? 0 };
}

/** The game asked for WebGPU (an adapter request, or a read of a missing navigator.gpu). */
const wantsWebgpu = (gpu: { requested: number; probes: number }) => gpu.requested > 0 || gpu.probes > 0;

const TEXT_SIGNATURE = () => String(document.body ? document.body.innerText : '').replace(/\s+/g, ' ').trim().slice(0, 4000);

/**
 * One session of `pixelriver playtest` (see the timeline below). `pace` (the GPU check, gpu-check.mts wallPace): `lead`
 * marks each point of this session's timeline (ms after its load), its final frame included; `follow` waits at each
 * point until as long after its own load as the leader took, so the GPU session's last frames come as long after load
 * as the SwiftShader session's do. The follower takes no frame the leader does not (a frame 2 s after its
 * session can show a game-over screen the leader never reached, and be picked over a blank game). The follower's waits
 * sit outside its measured windows. Each page call is capped at `callMs` and the session at `deadlineMs`
 * (sessionDeadlineMs; twice that for a follower): a page that stops answering (a blocked main thread) or that
 * Playwright could not drive (isPlaywrightError) comes back as a result, so report.json is still written: before the
 * load event, a page that did not load (the reason as its loadError); after it, a page that loaded and stalled (the
 * reason as `stalled`: a screenshot timed out on a starved renderer, not a load failure). Any other error is not the
 * page's: the context is closed and it is thrown as it is. A session that ends while its run still goes ends that run's
 * waits too (a "wait:ms", a held key, the follower's pace), so nothing of it outlives the result. `stopAt` (a run's
 * --max-seconds limit, TimeLimit): a session still running then is cut, its context closed, and one asked to start
 * after it does not start; either comes back with `cut` and nothing measured (the caller leaves it out of the report).
 * Exported for tests (a fake browser); `playtest` is the command.
 */
/**
 * How a session keeps time with the GPU check's (gpu-check.mts wallPace): it leads (marks its steps) or follows (waits
 * for the leader's marks); null when no GPU check runs beside it.
 */
type SessionPace = { lead?: ReturnType<typeof wallPace> | null; follow?: ReturnType<typeof wallPace> | null };
/** What runSession takes besides the browser and the URL. */
type SessionOptions = {
  seconds: number; keys: string[]; click: boolean; shots: number; outDir: string; viewport?: typeof DEFAULT_VIEWPORT;
  shotName?: (n: number) => string; stopIfWebgpuMissing?: boolean; pace?: SessionPace | null; deadlineMs?: number; callMs?: number; stopAt?: number | null;
};

export async function runSession(browser: Browser, url: string, { seconds, keys, click, shots, outDir, viewport = DEFAULT_VIEWPORT, shotName = (n) => `shot-${n}.png`, stopIfWebgpuMissing = false, pace = null, deadlineMs = sessionDeadlineMs(seconds, keys) * (pace?.follow ? 2 : 1), callMs = SESSION_CALL_MS, stopAt = null }: SessionOptions) {
  // what a session that stops answering leaves to close and report: its context and page, its page watch, its notes,
  // and whether its page had loaded (its load event fired) before it stopped
  const held: Held = { context: null, page: null, watch: null, notes: [], loaded: false };
  if (stopAt !== null && Date.now() >= stopAt) {
    // a leader that never starts answers its follower's waits at once
    pace?.lead?.close();
    return { ...stalledSession(null, held, url), cut: true };
  }
  // aborted when the session is over: the waits of a run left going (cut by the limit, or a page that stopped
  // answering) end then, so none of them keeps the process alive past the result (the CLI ends by its exit code)
  const over = new AbortController();
  const run = sessionRun(browser, url, { seconds, keys, click, shots, outDir, viewport, shotName, stopIfWebgpuMissing, pace, held, callMs, signal: over.signal });
  run.catch(() => {});
  const EXPIRED = Symbol('expired');
  const LIMIT = Symbol('limit');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let limitTimer: ReturnType<typeof setTimeout> | undefined;
  let failed = null;
  let cut = false;
  try {
    const r = await Promise.race([
      run,
      new Promise<typeof EXPIRED>((resolve) => (timer = setTimeout(() => resolve(EXPIRED), deadlineMs))),
      ...(stopAt === null ? [] : [new Promise<typeof LIMIT>((resolve) => (limitTimer = setTimeout(() => resolve(LIMIT), stopAt - Date.now())))]),
    ]);
    if (r === LIMIT) cut = true;
    else if (r !== EXPIRED) return r;
    else failed = `the page stopped answering: the session did not finish within ${Math.round(deadlineMs / 1000)} s (its main thread is blocked?)`;
  } catch (err) {
    if (!(err instanceof PageStalled || isPlaywrightError(err))) {
      if (held.context) await capped(held.context.close().catch(() => {}), 10_000);
      throw err;
    }
    failed = String(errorMessage(err) ?? err).split('\n')[0];
  } finally {
    clearTimeout(timer);
    clearTimeout(limitTimer);
    over.abort();
    // a leader that ended (or threw) answers every wait still open
    pace?.lead?.close();
  }
  // a capture that timed out after the load, the page still open: the CSS filters over its canvas, which can be the
  // page's own cost rather than a busy machine (stalledReason names them). Only for a time-out: not for a page that
  // stopped answering (its main thread would not answer this either), nor for another Playwright error (a closed target,
  // a destroyed context), which no filter explains.
  const canvasFilters = failed && held.loaded && held.page && TIMED_OUT.test(failed) && !/stopped answering/i.test(failed) ? await readCanvasFilters(held.page, Math.min(callMs, CANVAS_FILTERS_MS)) : null;
  // closing the context ends the calls still waiting on the page
  if (held.context) await capped(held.context.close().catch(() => {}), 10_000);
  return cut ? { ...stalledSession(null, held, url), cut: true } : stalledSession(failed, held, url, canvasFilters);
}

/**
 * The keys whose window changed the frame. Either clearly more pixels (1.5x, and `minPixels` more) than the busiest
 * initial no-input window, where the scene was still just before the key (`before`, the no-input window right before
 * it: the key set it moving, and a snake, a thrust or a runner keeps moving after the key is up) or the key window is
 * busier than the no-input windows right around it (`localControl`, the busier of the one before and the one after);
 * or twice (and 4 x `minPixels`) those neighbouring windows (the stricter local rule: one neighbouring window is a
 * smaller sample). A key window in a scene that was already moving, and no busier than its neighbours, is no evidence
 * whatever the initial windows showed: a scene that blinks between them (a slow machine's longer windows can miss
 * every blink there) changes as much with no input as with it.
 */
export function responsiveKeysOf(perKey: Array<{ key: string; changed: number; localControl: number; before: number }>, controlMax: number, minPixels: number): string[] {
  return perKey
    .filter((p) => (p.changed >= Math.max(controlMax * 1.5, controlMax + minPixels) && (p.before < minPixels || p.changed > p.localControl)) || p.changed >= Math.max(p.localControl * 2, p.localControl + 4 * minPixels))
    .map((p) => p.key);
}

/** The cap on one page call of a playtest session: a page whose main thread is blocked never answers one. */
export const SESSION_CALL_MS = 15_000;

/**
 * How long one playtest session may take in all before it is ended as a page that stopped answering: the load, the
 * `seconds` of play and the waits in `keys`, and a generous 10 s per capture (SwiftShader takes 0.35-4 s), plus a minute.
 */
export function sessionDeadlineMs(seconds = 6, keys: readonly string[] = []) {
  const entries = (keys ?? []).map(parseKeyToken);
  const captures = 7 + 3 * entries.filter((k) => k.key).length;
  const waits = entries.reduce((s, k) => s + (k.wait ?? 0) + (k.holdMs ?? 0), 0);
  return 30_000 + 60_000 + seconds * 1000 + waits + captures * 10_000;
}

class PageStalled extends Error {}

/** Is `err` a failure Playwright reports of the page it drives: a TimeoutError, or its "page.goto: …" message form? */
export const isPlaywrightError = (err: unknown) => field(err, 'name') === 'TimeoutError' || /^[a-z][A-Za-z]*\.[a-z][A-Za-z]*: /.test(String(errorMessage(err) ?? ''));

/** A time-out a busy machine gives a page: Playwright's "Timeout 30000ms exceeded", or a page that stopped answering. */
const STARVED = /Timeout \d+ ?ms exceeded|timed out|stopped answering/i;
/** A page call or capture that ran out of time (Playwright's "Timeout 30000ms exceeded", or "… timed out"). */
const TIMED_OUT = /Timeout \d+ ?ms exceeded|timed out/i;

/**
 * Whether a playtest session ended on a time-out (its capture or a page call stalled after the load, or its load ran
 * out of time): what a busy machine does to a page on SwiftShader, so it runs once more alone before it is reported.
 */
export function starvedSession(s: { loadOk?: boolean; loadError?: string | null; stalled?: string | null } | null | undefined): boolean {
  if (!s) return false;
  if (s.stalled) return true;
  return !s.loadOk && STARVED.test(String(s.loadError ?? ''));
}

/**
 * What a time-out's reason gets after it, inside its parentheses: "; renderer starved" for a capture that ran out of
 * time (not for a page that stopped answering, which may be the game's own main thread), then the other test-browser
 * Chromium processes running when they were counted (pool.mts chromiumText): "; renderer starved; 93 other headless
 * Chromium processes running".
 */
export function starvedText(reason: string, chromium?: number | null): string {
  return `${/stopped answering/i.test(reason) ? '' : '; renderer starved'}${chromiumText(chromium)}`;
}

/** Whether a smoke path could not run because its page timed out (a screenshot, a page that stopped answering). */
export function starvedSmoke(s: { error?: string } | null | undefined): boolean {
  return Boolean(s?.error) && STARVED.test(String(s?.error));
}

/**
 * The note of a page run again alone: "phone-landscape: page.screenshot: Timeout 30000ms exceeded. with 2 pages at
 * once; run again alone it passed (the machine was busy, not the game)". When the first run's stalled page showed CSS
 * filters over its canvas (retriedAlone.canvasFilters), a pass alone does not clear the page: the note names them.
 */
export function retriedNote(what: string, r: { retriedAlone?: { firstReason?: string | null; ran?: string; canvasFilters?: unknown }; loadOk?: boolean; loadError?: string | null; stalled?: string | null; error?: string }): string {
  const first = r.retriedAlone?.firstReason ?? 'a time-out';
  const again = r.error ?? r.stalled ?? (r.loadOk === false ? r.loadError : null);
  // CSS filters over the canvas when the first run stalled: the page's own cost, which a busy machine only made worse
  const filters = canvasFiltersOf(r.retriedAlone?.canvasFilters) ?? [];
  const outcome = again
    ? `it stopped again (${again}): see the verdict`
    : filters.length
      ? `it passed, but ${pageCostText(filters)}`
      : 'it passed (the machine was busy, not the game: no reason to change the game)';
  return `${what}: ${first} ${r.retriedAlone?.ran ?? ''}; run again alone ${outcome}`.replace(/ +;/, ';');
}

/** How long a page whose capture stalled gets to name the CSS filters over its canvas (readCanvasFilters). */
export const CANVAS_FILTERS_MS = 5000;

/**
 * The CSS filters a page's canvas is redrawn through every frame (playtest.page.mjs canvasFiltersProbe), read when a
 * capture or a page call timed out, before the page closes (runSession here; kit-driver runScript, at its first
 * time-out and again at a screenshot that stalled, for a script or a critic packet's key state; critic-packet
 * captureOpening): a starved renderer can be the page's own cost (a backdrop blur over a WebGL canvas makes
 * SwiftShader redraw the canvas through the blur every frame), which a rerun alone does not cure.
 * Best effort, as the page is already starved: null when it did not answer within `ms` (or the call failed, or the
 * answer is not a list of filters); [] when it has none.
 */
export async function readCanvasFilters(page: Pick<Page, 'evaluate'>, ms: number = CANVAS_FILTERS_MS): Promise<CanvasFilter[] | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const raw: unknown = await Promise.race([page.evaluate(canvasFiltersProbe), new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)))]);
    return canvasFiltersOf(raw);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A list of CSS filters as canvasFiltersProbe gives them (or as a report holds them), checked field by field: null
 * for anything else (one entry of another shape makes the whole list unreadable).
 */
export function canvasFiltersOf(raw: unknown): CanvasFilter[] | null {
  if (!Array.isArray(raw)) return null;
  const out: CanvasFilter[] = [];
  for (const f of raw) {
    if (!isRecord(f)) return null;
    const { el, property, value, cover, holdsCanvas, hidden } = f;
    if (typeof el !== 'string' || (property !== 'filter' && property !== 'backdrop-filter') || typeof value !== 'string' || typeof cover !== 'number' || !Number.isFinite(cover) || typeof holdsCanvas !== 'boolean') return null;
    if (hidden !== undefined && typeof hidden !== 'boolean') return null;
    out.push({ el, property, value, cover, holdsCanvas, ...(hidden ? { hidden: true } : {}) });
  }
  return out;
}

/**
 * Several readings of a page's CSS filters as one list (kit-driver runScript's reads at its first time-out and at its
 * stall, a script's sizes): each element's filter once (by element, property and value), shown at some reading rather
 * than hidden when it was both, the shown ones first.
 */
export function mergeCanvasFilters(...lists: ReadonlyArray<readonly CanvasFilter[] | null | undefined>): CanvasFilter[] {
  const byKey = new Map<string, CanvasFilter>();
  for (const f of lists.flatMap((l) => l ?? [])) {
    const key = `${f.el}\n${f.property}\n${f.value}`;
    const had = byKey.get(key);
    if (!had || (had.hidden && !f.hidden)) byKey.set(key, f);
  }
  const all = [...byKey.values()];
  return [...all.filter((f) => !f.hidden), ...all.filter((f) => f.hidden)];
}

/** "a", "a and b", "a, b and c". */
export const andList = (items: readonly string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

/**
 * What a stalled capture's reason says when CSS filters were found over the canvas (canvasFiltersOf): the cost is the
 * page's own, each filter named ("div.menu has backdrop-filter blur(3px) over 100% of the canvas"), and the fix. A
 * filter on an element hidden at the time (`hidden`: a blurred pause or settings screen) is a lesser suspect, named by
 * value with the other hidden elements that carry it; with only those, the page's CSS "may be" the cost.
 */
export function pageCostText(filters: readonly CanvasFilter[]): string {
  const shown = filters.filter((f) => !f.hidden);
  const named = shown.map((f) => `${f.el} has ${f.property} ${f.value} ${f.holdsCanvas ? 'on the canvas' : `over ${Math.round(f.cover * 100)}% of the canvas`}`);
  // the hidden ones by filter: a game's pause, settings and end screens share one rule
  const hidden = new Map<string, string[]>();
  for (const f of filters) {
    if (!f.hidden) continue;
    const filter = `${f.property} ${f.value}`;
    hidden.set(filter, [...(hidden.get(filter) ?? []), f.el]);
  }
  for (const [filter, els] of hidden) named.push(`${andList(els)} ${els.length === 1 ? 'has' : 'have'} ${filter} over the canvas when ${els.length === 1 ? 'it shows' : 'they show'} (hidden at the time-out)`);
  const lead = shown.length ? "the page's own CSS is the likely cost" : "the page's own CSS may be the cost";
  const when = shown.length ? '' : ' while it shows (at another step of the run, or on another page the run has open at once)';
  return `${lead}: ${named.join('; ')}. A backdrop-filter over a canvas, or a filter on it, redraws the canvas through the filter every frame${when}, which is slow on a software renderer (SwiftShader): take the filter off and run again`;
}

/** `promise`, or a PageStalled error when the page has not answered `what` within `ms`. */
function answer<T>(promise: Promise<T>, what: string, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new PageStalled(`the page stopped answering: ${what} took over ${Math.round(ms / 100) / 10} s (its main thread is blocked?)`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Why a page ran again alone (playtest): the first run's reason, how it ran beside the others, and the CSS filters over
 * the canvas when the first run's capture stalled (readCanvasFilters; only when there were any).
 */
type Retried = { firstReason: string | null; ran: string; canvasFilters?: CanvasFilter[] };
/** A playtest session's result (runSession), with what the playtest adds: stalled, aborted, retriedAlone, cut (the --max-seconds limit). */
export type PlaytestSession = Awaited<ReturnType<typeof runSession>> & { aborted?: boolean; retriedAlone?: Retried; cut?: boolean };
/** A smoke path's result (runSmokePath), and why it ran again alone. */
export type SmokeResult = Awaited<ReturnType<typeof runSmokePath>> & { retriedAlone?: Retried };
/** What a page watch collects (page-watch.mts watchPage). */
type Watched = ReturnType<typeof watchPage>;
/** What a session leaves to close and report when it stops answering. */
type Held = { context: BrowserContext | null; page: Page | null; watch: Watched | null; notes: string[]; loaded: boolean };

/**
 * The result of a session that failed or stopped answering, with what its watch caught: a page whose load event had
 * fired (`loaded`) loaded, and its capture or a page call stalled after that (`stalled`: the reason); else a page that
 * did not load, the reason its loadError. A screenshot that times out on a starved renderer is never "did not load".
 * `canvasFilters`: the CSS filters over the canvas the stalled page showed (null when not read).
 */
function stalledSession(reason: string | null, { watch, notes, loaded = false }: { watch: Watched | null; notes: string[]; loaded?: boolean }, url: string, canvasFilters: CanvasFilter[] | null = null) {
  return {
    loadOk: loaded,
    loadError: loaded ? null : reason,
    stalled: loaded ? reason : null,
    canvasFilters: loaded ? canvasFilters : null,
    consoleErrors: watch?.consoleErrors ?? [],
    consoleWarnings: watch?.consoleWarnings ?? [],
    pageErrors: watch?.pageErrors ?? [],
    failedRequests: watch?.failedRequests ?? [],
    canvas: { present: false, nonBlank: false, contentFraction: 0, count: 0, width: null, height: null, pixelScale: null },
    framesChanged: false,
    inputChangedFrame: false,
    inputVerdict: 'no',
    inputVia: 'none',
    inputEvidence: { holdMs: 0, controlMaxChanged: 0, perKey: [], responsiveKeys: [], soundKeys: [], textKeys: [], ambientMotion: false, hookChanged: false },
    audio: summarizeAudio(null, watch?.audioRequests ?? [], url),
    legibility: null,
    uiSystem: null,
    testHook: null,
    testHookInitial: null,
    kit: null,
    screenshots: [],
    frameDiffs: [],
    webgpu: { requested: 0, granted: 0, probes: 0 },
    shotStats: { n: 0, ms: 0, max: 0 },
    capture: null,
    end: null,
    endFrame: null,
    region: null,
    notes,
  };
}

/** `signal`: runSession aborts it when the session is over, which ends the session's waits (`pause`) at once, throwing. */
async function sessionRun(browser: Browser, url: string, { seconds, keys, click, shots, outDir, viewport, shotName, stopIfWebgpuMissing, pace, held, callMs, signal }: Omit<Required<SessionOptions>, 'deadlineMs' | 'stopAt'> & { held: Held; signal: AbortSignal }) {
  const notes = held.notes;
  const ask = <T,>(promise: Promise<T>, what: string) => answer(promise, what, callMs);
  const pause = (ms: number) => delay(ms, undefined, { signal });
  const context = await browser.newContext(contextOptions(viewport));
  held.context = context;
  await context.addInitScript({ content: AUDIO_PROBE_SCRIPT });
  await context.addInitScript({ content: WEBGPU_INIT_SCRIPT });
  await context.addInitScript({ content: TARGET_PROBE_SCRIPT });
  await context.addInitScript({ content: GL_PROBE_SCRIPT });
  const page = await context.newPage();
  held.page = page;
  const watch = watchPage(page);
  held.watch = watch;

  let loadOk = false;
  let loadError = null;
  const loadStart = Date.now();
  let loadMs = null;
  try {
    const resp = await page.goto(url, { waitUntil: 'load', timeout: 30000 });
    loadMs = Date.now() - loadStart;
    loadOk = resp ? resp.ok() : true;
    if (resp && !resp.ok()) loadError = `HTTP ${resp.status()}`;
  } catch (err) {
    loadError = String(errorMessage(err) ?? err).split('\n')[0];
  }
  held.loaded = loadOk;
  // the GPU check's pace: the leader marks a point, the follower waits there until as long after its own load
  const at = async (point: string) => {
    const ms = Date.now() - loadStart;
    if (pace?.lead) return pace.lead.mark(point, ms);
    if (!pace?.follow) return;
    // the leader's mark, else null after PACE_MAX_MS; the session's end ends the wait (`signal`)
    const waited = new AbortController();
    const theirs = await Promise.race([pace.follow.wait(point), delay(PACE_MAX_MS, null, { signal: AbortSignal.any([signal, waited.signal]) })]).finally(() => waited.abort());
    const due = theirs === null ? 0 : loadStart + theirs - Date.now();
    if (due > 0) await pause(Math.min(due, PACE_MAX_MS));
  };

  // Timeline: settle → first shot → CONTROL_WINDOWS no-input windows of holdMs → click (a tap on a touch size) →
  // per key: a no-input window of holdMs (shot, wait, shot), then hold the key holdMs (or its own Key:ms), shot,
  // release ("wait:ms" entries only wait) → a trailing no-input window → final shot. Input "changed the frame" when
  // some key window changed clearly more pixels than the busiest initial no-input window (in a scene that was still
  // just before the key, or more than the no-input windows around it), or twice the no-input windows right before and
  // after it (the same scene: an animated title must not mask input during play), or the test hook state changed
  // (responsiveKeysOf). Self-animating scenes do not count as input response. Sound starts and page text during each
  // key window are kept as more evidence (inputVerdict).
  const entries = keys.map(parseKeyToken);
  const keyCount = entries.filter((e) => e.key).length;
  const waitsMs = entries.reduce((s, e) => s + (e.wait ?? 0), 0);
  const CONTROL_WINDOWS = 3;
  const SHOT_COST_MS = 100;
  const fixedMs = 600 + 150 + 300 + keyCount * (3 * SHOT_COST_MS + 40) + (CONTROL_WINDOWS + 2) * SHOT_COST_MS + waitsMs;
  const holdMs = Math.min(1500, Math.max(150, Math.floor((seconds * 1000 - fixedMs) / (2 * keyCount + CONTROL_WINDOWS + 1))));

  await pause(600);
  if (stopIfWebgpuMissing) {
    // The game asked for WebGPU and this browser has no adapter: stop here so the caller can re-run it.
    const gpu = await ask(readGpu(page), 'reading its WebGPU requests');
    if (wantsWebgpu(gpu) && gpu.granted === 0) {
      await context.close().catch(() => {});
      // the same shape as any session's (the caller always runs it again): nothing stalled, nothing failed to load
      return { ...stalledSession(null, held, url), loadOk, loadError, stalled: null, aborted: true, webgpu: gpu };
    }
  }
  const canvas = await ask(canvasInfo(page), 'reading its canvas');
  // Canvas coordinates are CSS px; screenshots are device px (x2 on phone sizes).
  const dpr = viewport.deviceScaleFactor || 1;
  const region = canvas ? { x: canvas.x * dpr, y: canvas.y * dpr, width: canvas.width * dpr, height: canvas.height * dpr } : null;
  const shotStats = { n: 0, ms: 0, max: 0 };
  const frameDiffs: number[] = [];
  let prevFrame: ReturnType<typeof decodePng> | null = null;
  let contentFraction = 0;
  let nonBlank = false;
  // the last three frames (the trailing no-input window and the final shot): the GPU check compares the most detailed of
  // them on each renderer (inside the canvas as it is at the end), so a fade caught half-way on one side is no blank
  const lastFrames: Array<ReturnType<typeof decodePng>> = [];
  // Frames are analysed as they are taken and not kept: a long --keys list holds only the PNGs it will save.
  const snap = async (keep = false) => {
    const t = Date.now();
    const buf = await page.screenshot({ type: 'png' });
    const ms = Date.now() - t;
    shotStats.n += 1;
    shotStats.ms += ms;
    shotStats.max = Math.max(shotStats.max, ms);
    const frame = decodePng(buf);
    if (prevFrame) frameDiffs.push(diffFrames(prevFrame, frame).changed);
    const a = analyzeFrame(frame, region);
    contentFraction = Math.max(contentFraction, a.differingFraction);
    nonBlank = nonBlank || a.nonBlank;
    lastFrames.push(frame);
    if (lastFrames.length > 3) lastFrames.shift();
    prevFrame = frame;
    return { buf: keep ? buf : null, frame };
  };
  const sounds = () => ask(page.evaluate(() => (window.__pixelriverAudio ? window.__pixelriverAudio.soundStarts : 0)).catch(() => 0), 'counting sound starts');
  const text = () => ask(page.evaluate(TEXT_SIGNATURE).catch(() => ''), 'reading its text');

  const first = await snap(true);
  let controlMax = 0;
  let prev: typeof first | null = first;
  for (let i = 0; i < CONTROL_WINDOWS; i++) {
    await pause(holdMs);
    const next = await snap();
    controlMax = Math.max(controlMax, diffFrames(prev.frame, next.frame).changed);
    prev = next;
  }
  prev = null;
  // legibility: the first screen (before any input) and the last (after the keys), smallest of the two per measure;
  // read after the no-input control windows, so the DOM walk never lengthens one (they judge input against controlMax).
  // The same two readings carry the UI-system values (the `uiSystem` block counts them over both screens).
  const readings = [await ask(readLegibility(page, 'first screen'), 'reading text sizes')];
  let inputVia = 'none';
  await at('click');
  if (click) {
    const pt = canvas && canvas.width > 0 && canvas.height > 0
      ? { x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height / 2 }
      : { x: viewport.width / 2, y: viewport.height / 2 };
    const [x, y] = [Math.round(pt.x), Math.round(pt.y)];
    inputVia = viewport.hasTouch ? 'tap' : 'click';
    await ask((viewport.hasTouch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y)).catch((e: unknown) => notes.push(`${inputVia} failed: ${String(errorMessage(e) ?? e).split('\n')[0]}`)), `the ${inputVia}`);
    await pause(150);
  }
  const hookInitial = await ask(readHook(page), 'reading its test hook');
  const testHookInitial = hookInitial ? hookInitial.game : null;

  const mids = new Set(midShotIndices(keyCount, shots));
  const perKey: Array<{ key: string; changed: number; sounds: number; textChanged: boolean }> = [];
  const kept = [];
  /** No-input windows between the keys: localControls[k] precedes key k, the last one trails. */
  const localControls: number[] = [];
  const quiet: Array<{ sounds: number; textChanged: boolean }> = [];
  const quietWindow = async () => {
    const a = await snap();
    const s0 = await sounds();
    const x0 = await text();
    await pause(holdMs);
    const b = await snap();
    const s1 = await sounds();
    const x1 = await text();
    localControls.push(diffFrames(a.frame, b.frame).changed);
    quiet.push({ sounds: s1 - s0, textChanged: x0 !== x1 });
    return { ...b, sounds: s1, text: x1 };
  };
  let k = 0;
  for (const [i, entry] of entries.entries()) {
    await at(`entry ${i}`);
    if (entry.wait !== undefined) {
      await pause(entry.wait);
      continue;
    }
    const key = entry.key;
    const before = await quietWindow();
    let pressed = true;
    try {
      await ask(page.keyboard.down(key), `pressing ${key}`);
      await pause(entry.holdMs ?? holdMs);
    } catch (err) {
      // a page that stopped answering, or a session that is over (its hold ended by `signal`): no key failed
      if (err instanceof PageStalled || signal.aborted) throw err;
      pressed = false;
      notes.push(`key "${key}" failed: ${String(errorMessage(err) ?? err).split('\n')[0]}${/Unknown key/i.test(String(errorMessage(err))) ? ' (Playwright key names: Enter, Space, ArrowLeft, KeyW…; "Key:ms" holds, "wait:ms" waits; timed input over exact frames: pixelriver playtest script)' : ''}`);
    }
    const during = await snap(mids.has(k));
    const s2 = await sounds();
    const x2 = await text();
    if (pressed) await ask(page.keyboard.up(key).catch(() => {}), `releasing ${key}`);
    await pause(40);
    if (mids.has(k)) kept.push(during);
    perKey.push({ key, changed: pressed ? diffFrames(before.frame, during.frame).changed : 0, sounds: pressed ? s2 - before.sounds : 0, textChanged: pressed && x2 !== before.text });
    k += 1;
  }
  await at('tail');
  await quietWindow();
  await pause(300);
  // the final frame too: the leader's last frames come seconds after 'tail' (a SwiftShader shot each), the follower's
  // would come at once
  await at('last');
  const last = await snap(true);
  readings.push(await ask(readLegibility(page, 'last screen'), 'reading text sizes'));
  const hookFinal = await ask(readHook(page), 'reading its test hook');
  const testHook = hookFinal ? hookFinal.game : null;
  const kit = hookFinal?.kit ? { clock: hookFinal.clock, objectives: hookFinal.objectives } : null;
  const audioRaw = await ask(readAudioStats(page), 'reading its audio');
  const webgpu = await ask(readGpu(page), 'reading its WebGPU requests');
  // the canvas again after play: a game that sizes its view on Start shows its real scale here
  const lastCanvas = await ask(canvasInfo(page), 'reading its canvas');
  // sizes, DPR, render targets and GL counts as the run ends, and where the time went
  let diagTimer: ReturnType<typeof setTimeout> | undefined;
  const diag = await Promise.race([readCaptureDiagnostics(page), new Promise<null>((r) => (diagTimer = setTimeout(() => r(null), 3000)))]).finally(() => clearTimeout(diagTimer));
  const capture = captureBlock(diag, { loadMs: loadMs ?? Date.now() - loadStart, firstFrameMs: diag?.gl?.firstDrawMs ?? null, compileMs: diag?.gl?.compileMs ?? null, readbackMs: shotStats.ms, shots: shotStats.n });
  await context.close().catch(() => {});
  // the canvas as the session ended (a canvas hidden or unsized at the start is no region); no area: the whole frame
  const endRegion = lastCanvas && lastCanvas.width > 0 && lastCanvas.height > 0 ? { x: lastCanvas.x * dpr, y: lastCanvas.y * dpr, width: lastCanvas.width * dpr, height: lastCanvas.height * dpr } : null;
  const scales = [pixelScale(canvas, dpr), pixelScale(lastCanvas, dpr)].filter(Boolean) as NonNullable<ReturnType<typeof pixelScale>>[];

  // metrics
  const framesChanged = frameDiffs.some((n) => n >= FRAME_CHANGE_MIN);
  const total = last.frame.width * last.frame.height;
  const minPixels = Math.max(64, Math.round(total * 0.0001));
  // each key window beside the no-input windows around it (the one before it and the one after)
  const judged = perKey.map((p, i) => Object.assign(p, {
    before: localControls[i] ?? 0,
    localControl: Math.max(localControls[i] ?? 0, localControls[i + 1] ?? 0),
    localSounds: Math.max(quiet[i]?.sounds ?? 0, quiet[i + 1]?.sounds ?? 0),
    localTextChanged: Boolean(quiet[i]?.textChanged || quiet[i + 1]?.textChanged),
  }));
  const responsiveKeys = responsiveKeysOf(judged, controlMax, minPixels);
  const hookChanged = Boolean(testHookInitial && testHook && JSON.stringify(testHookInitial) !== JSON.stringify(testHook));
  const inputChangedFrame = hookChanged || responsiveKeys.length > 0;
  const soundKeys = judged.filter((p) => p.sounds > 0 && p.sounds > p.localSounds).map((p) => p.key);
  const textKeys = judged.filter((p) => p.textChanged && !p.localTextChanged).map((p) => p.key);
  const ambient = controlMax >= total * AMBIENT_SHARE || localControls.some((c) => c >= total * AMBIENT_SHARE);
  const inputVerdict = inputChangedFrame || soundKeys.length || textKeys.length ? 'yes' : ambient && keyCount > 0 ? 'inconclusive' : 'no';

  const midShots = kept;
  if (shots > 1 && midShots.length < Math.max(0, shots - 2)) notes.push(`${count(midShots.length + 2, 'screenshot')} saved, not ${shots}: there are only ${count(keyCount, 'key window')} to take them from`);
  const toSave = shots <= 1 ? [last] : [first, ...midShots, last];
  const screenshots = toSave.map((s, i) => {
    const file = path.join(outDir, shotName(i + 1));
    // the '!': every frame saved kept its PNG (first and last are snap(true), lines 1713 and 1792; kept holds only the
    // frames taken with snap(mids.has(k)) and pushed when mids.has(k), line 1782)
    writeFileSync(file, s.buf!);
    return file;
  });

  return {
    loadOk,
    loadError,
    // a session that finished: nothing stalled (stalledSession sets it for one that did), no filters read
    stalled: null,
    canvasFilters: null,
    consoleErrors: watch.consoleErrors,
    consoleWarnings: watch.consoleWarnings,
    pageErrors: watch.pageErrors,
    failedRequests: watch.failedRequests,
    canvas: {
      present: Boolean(canvas),
      nonBlank,
      contentFraction: Math.round(contentFraction * 10000) / 10000,
      count: canvas?.count ?? 0,
      width: canvas?.pixelWidth ?? null,
      height: canvas?.pixelHeight ?? null,
      // CSS size on screen and the scale it gives (CSS x DPR / backing): the last reading, or a non-whole one
      ...(scales.length ? { pixelScale: scales.find((s) => !s.crisp) ?? scales[scales.length - 1] } : {}),
    },
    framesChanged,
    inputChangedFrame,
    inputVerdict,
    inputVia,
    inputEvidence: { holdMs, controlMaxChanged: controlMax, perKey: judged, responsiveKeys, soundKeys, textKeys, ambientMotion: ambient, hookChanged },
    audio: summarizeAudio(audioRaw, watch.audioRequests, url),
    legibility: mergeLegibility(readings),
    uiSystem: mergeUiSystem(readings),
    testHook,
    testHookInitial,
    kit,
    screenshots,
    frameDiffs,
    webgpu,
    shotStats,
    capture,
    // the most detailed of the last frames, inside the canvas region at the end, and its pixels (the GPU check,
    // gpu-check.mts; never written to a report)
    ...endOf(lastFrames, endRegion),
    region: endRegion,
    notes,
  };
}

/**
 * The most detailed of a session's last frames inside `region`: `end` ({ detail, luma }) and `endFrame` (its pixels),
 * or nulls.
 */
export function endOf(frames: Array<ReturnType<typeof decodePng>>, region: { x: number; y: number; width: number; height: number } | null = null) {
  let best = null;
  for (const frame of frames) {
    const { detail, luma } = frameDetail(frame, region);
    if (!best || detail > best.detail) best = { detail, luma, frame };
  }
  return { end: best ? { detail: best.detail, luma: best.luma } : null, endFrame: best?.frame ?? null };
}

// --- pad and touch smoke paths ------------------------------------------------------------------------
// Beside the keyboard run, two short real-input paths on a fresh page each: a stub standard gamepad (A starts, the
// stick moves, Start pauses) and touch at a phone size (tap Play, drag the stick, press an action button). Each step is
// judged like a key window: against a no-input window of the same length just before it, plus page text and the
// game's state; a scene that moves by itself as much is "inconclusive".

/** Wall time each smoke step holds its input, and the no-input window before it. */
const SMOKE_HOLD_MS = 400;
/** How long one smoke path may take before it is ended as a page that stopped answering (it normally takes seconds). */
export const SMOKE_DEADLINE_MS = 180_000;

/**
 * Run one smoke path: a fresh page at `viewport` (with the stub pad for the pad path), then per step a no-input window,
 * the input, and a capture while it is held. Never throws: a failure is the path's `error`. `stopAt` (a run's
 * --max-seconds limit): a path still running then is cut (its context closed), and one asked to start after it does
 * not start; either comes back with `cut` (the caller leaves it out of the report).
 * @param {{ kind: 'pad'|'touch', steps: Array<{ name: string, slug: string, run: (ctx: any) => Promise<any> }> }} smoke
 */
async function runSmokePath(browser: Browser, url: string, { viewport, outDir, smoke, deadlineMs = SMOKE_DEADLINE_MS, stopAt = null }: { viewport: Viewport; outDir: string; smoke: typeof PAD_SMOKE | typeof TOUCH_SMOKE; deadlineMs?: number; stopAt?: number | null }) {
  const t0 = Date.now();
  const result: {
    kind: string; size: string; steps: SmokeStepResult[]; screenshots: string[]; consoleErrors: Watched['consoleErrors']; consoleWarnings: Watched['consoleWarnings']; pageErrors: Watched['pageErrors']; failedRequests: Watched['failedRequests'];
    error?: string; pixelScale?: ReturnType<typeof pixelScale>; gamepad?: Awaited<ReturnType<typeof readPadInfo>>; verdict?: string; ms?: number; cut?: boolean;
  } = { kind: smoke.kind, size: viewport.id, steps: [], screenshots: [], consoleErrors: [], consoleWarnings: [], pageErrors: [], failedRequests: [] };
  if (stopAt !== null && t0 >= stopAt) return { ...result, cut: true };
  let context: BrowserContext | null = null;
  // a page that stops answering, or one still running at the run's limit: its context is closed, which ends the call
  // still waiting on it
  let stalled = false;
  let cut = false;
  const limitFirst = stopAt !== null && stopAt - t0 < deadlineMs;
  const timer = setTimeout(() => {
    if (limitFirst) cut = true;
    else stalled = true;
    context?.close().catch(() => {});
  }, limitFirst ? stopAt - t0 : deadlineMs);
  try {
    context = await browser.newContext(contextOptions(viewport));
    if (stalled || cut) throw new Error('closed');
    await context.addInitScript({ content: TARGET_PROBE_SCRIPT });
    if (smoke.kind === 'pad') await context.addInitScript({ content: PAD_INIT_SCRIPT });
    const page = await context.newPage();
    const watch = watchPage(page);
    Object.assign(result, { consoleErrors: watch.consoleErrors, consoleWarnings: watch.consoleWarnings, pageErrors: watch.pageErrors, failedRequests: watch.failedRequests });
    await page.goto(url, { waitUntil: 'load', timeout: 30000 });
    await sleep(600);
    const shot = async () => decodePng(await page.screenshot({ type: 'png' }));
    const text = () => answer(page.evaluate(TEXT_SIGNATURE).catch(() => ''), 'reading its text', SESSION_CALL_MS);
    const state = async () => JSON.stringify((await answer(readHook(page), 'reading its test hook', SESSION_CALL_MS))?.game ?? null);
    let prev = await shot();
    const total = prev.width * prev.height;
    const minPixels = Math.max(64, Math.round(total * 0.0001));
    for (const step of smoke.steps) {
      await sleep(SMOKE_HOLD_MS);
      const quiet = await shot();
      const control = diffFrames(prev, quiet).changed;
      const [text0, state0] = [await text(), await state()];
      let target: SmokeStepTarget | null = null;
      let error = null;
      let during = null;
      try {
        target = await step.run({ page, viewport, hold: SMOKE_HOLD_MS, capture: async () => (during = await shot()) });
      } catch (err) {
        error = String(errorMessage(err) ?? err).split('\n')[0];
      }
      await sleep(150);
      const after = await shot();
      const changed = Math.max(diffFrames(quiet, during ?? after).changed, diffFrames(quiet, after).changed);
      const textChanged = (await text()) !== text0;
      const stateChanged = (await state()) !== state0;
      const moved = changed >= Math.max(control * 1.5, control + minPixels);
      const verdict = error ? 'failed' : moved || textChanged || stateChanged ? 'yes' : control >= total * AMBIENT_SHARE ? 'inconclusive' : 'no';
      const file = path.join(outDir, `${smoke.kind}-${result.steps.length + 1}-${step.slug}.png`);
      writeFileSync(file, encodePng(after));
      result.screenshots.push(file);
      // a target may rename its step: the touch path's move is a drag on the game in a direct layout, not a stick
      const name = target && typeof target.step === 'string' ? target.step : step.name;
      result.steps.push({ name, verdict, changed, control, textChanged, stateChanged, ...(target ? { target } : {}), ...(error ? { error } : {}) });
      prev = after;
    }
    const scale = pixelScale(await canvasInfo(page), viewport.deviceScaleFactor || 1);
    if (scale) result.pixelScale = scale;
    // what the pad path ran on (never a device id): the emulated pad, its mapping, the connected count, page focus
    if (smoke.kind === 'pad') result.gamepad = await readPadInfo(page);
  } catch (err) {
    result.error = String(errorMessage(err) ?? err).split('\n')[0];
  } finally {
    clearTimeout(timer);
    await capped(context?.close().catch(() => {}), 10_000);
  }
  if (cut) return { ...result, cut: true, ms: Date.now() - t0 };
  if (stalled) result.error = `the page stopped answering: the ${smoke.kind} smoke path did not finish within ${Math.round(deadlineMs / 1000)} s (its main thread is blocked?)`;
  const yes = result.steps.filter((s) => s.verdict === 'yes').length;
  result.verdict = result.error ? 'failed' : yes === result.steps.length ? 'yes' : yes ? 'partly' : result.steps.some((s) => s.verdict === 'inconclusive') ? 'inconclusive' : 'no';
  result.ms = Date.now() - t0;
  return result;
}

/** What a smoke step runs with: its page, the size, how long it holds its input, and the capture it takes while held. */
type SmokeCtx = { page: Page; viewport: Viewport; hold: number; capture: () => Promise<unknown> };
/**
 * What a smoke step's run gives: the target it used. A touch target found in the page has its text and may rename its
 * step (`step`: a drag on the game in a direct layout); the pad's and the fallback targets have neither.
 */
type SmokeStepTarget = Awaited<ReturnType<(typeof PAD_SMOKE | typeof TOUCH_SMOKE)['steps'][number]['run']>> & { text?: unknown; step?: unknown };
/** A smoke step's result (runSmokePath): its verdict, the pixels it changed against the no-input window, and its target. */
type SmokeStepResult = { name: string; verdict: string; changed: number; control: number; textChanged: boolean; stateChanged: boolean; target?: SmokeStepTarget; error?: string };

/** A pad smoke step: hold `on` (buttons by standard index, or the left stick), capture while held, let go. */
const padSmokeStep = (name: string, slug: string, on: { buttons?: Record<number, number>; axes?: number[] }) => ({
  name,
  slug,
  run: async ({ page, hold, capture }: SmokeCtx) => {
    const off = { ...(on.buttons ? { buttons: Object.fromEntries(Object.keys(on.buttons).map((k) => [k, 0])) } : {}), ...(on.axes ? { axes: [0, 0] } : {}) };
    await page.evaluate((n) => window.__pixelriverPad.set(n), on);
    await sleep(hold);
    await capture();
    await page.evaluate((n) => window.__pixelriverPad.set(n), off);
    return { el: on.buttons ? `pad button ${Object.keys(on.buttons)[0]}` : 'left stick right', how: 'pad' };
  },
});

/** The pad path: A (button 0) starts, the left stick pushed right moves, Start (button 9) pauses. */
export const PAD_SMOKE = Object.freeze({
  kind: 'pad',
  steps: [padSmokeStep('A starts', 'a', { buttons: { 0: 1 } }), padSmokeStep('stick moves', 'stick', { axes: [1, 0] }), padSmokeStep('Start pauses', 'start', { buttons: { 9: 1 } })],
});

/** A touch press at `t` (one finger through the DevTools protocol), moved right for a drag, held `ms`, released. */
async function touchPress(page: Page, t: { x: number; y: number }, { ms, drag = false, capture, maxX }: { ms: number; drag?: boolean; capture: () => Promise<unknown>; maxX: number }) {
  const { touchPointer } = await import('./kit-driver.mts');
  const finger = await touchPointer(page);
  try {
    await finger.down({ x: t.x, y: t.y });
    if (drag) for (let k = 1; k <= 6; k++) await finger.move({ x: Math.min(maxX, t.x + k * 12), y: t.y });
    await sleep(ms);
    await capture();
    await finger.up();
  } finally {
    await finger.dispose();
  }
}

/**
 * The touch path: tap Play, drag the touch stick (or hold the d-pad right, or in a direct layout drag on the game's
 * canvas), press the action button.
 */
export const TOUCH_SMOKE = Object.freeze({
  kind: 'touch',
  steps: [
    {
      name: 'tap Play',
      slug: 'play',
      run: async ({ page, viewport }: SmokeCtx) => {
        const t = (await page.evaluate(findSmokeTarget, 'play')) ?? { x: Math.round(viewport.width / 2), y: Math.round(viewport.height / 2), el: 'the screen centre (no Play button found)', how: 'tap' };
        await page.touchscreen.tap(t.x, t.y);
        return t;
      },
    },
    {
      name: 'stick moves',
      slug: 'stick',
      run: async ({ page, viewport, hold, capture }: SmokeCtx) => {
        const t = (await page.evaluate(findSmokeTarget, 'stick')) ?? (await page.evaluate(findSmokeTarget, 'dpad')) ?? (await page.evaluate(findSmokeTarget, 'direct')) ?? { x: Math.round(viewport.width * 0.25), y: Math.round(viewport.height * 0.7), el: 'the lower left (no touch stick found)', how: 'drag' };
        await touchPress(page, t, { ms: hold, drag: t.how !== 'hold', capture, maxX: viewport.width - 1 });
        return t;
      },
    },
    {
      name: 'action button',
      slug: 'action',
      run: async ({ page, viewport, capture }: SmokeCtx) => {
        const t = (await page.evaluate(findSmokeTarget, 'action')) ?? { x: Math.round(viewport.width * 0.82), y: Math.round(viewport.height * 0.75), el: 'the lower right (no action button found)', how: 'tap' };
        await touchPress(page, t, { ms: 150, capture, maxX: viewport.width - 1 });
        return t;
      },
    },
  ],
});

/** What smokeLine reads of a smoke path's result (runSmokePath, a report's `smoke` entries). */
export type SmokeLineInput = Pick<SmokeResult, 'kind' | 'size' | 'error' | 'verdict'> & { gamepad?: Parameters<typeof padInfoLine>[0]; steps: Array<Pick<SmokeStepResult, 'name' | 'verdict' | 'target' | 'error'>> };

/**
 * "pad smoke (desktop): A starts yes | stick moves yes | Start pauses NO", with the target each touch step used; a path
 * whose page timed out names the starved renderer and the other test-browser Chromium processes running (`chromium`,
 * report.chromiumProcesses, when counted): "could not run (page.screenshot: Timeout 30000ms exceeded.; renderer starved;
 * 93 other headless Chromium processes running)".
 */
export function smokeLine(s: SmokeLineInput | null | undefined, chromium?: number | null) {
  if (!s) return null;
  const head = `${s.kind} smoke (${s.size})`;
  if (s.error) return `${head}: could not run (${s.error}${starvedSmoke(s) ? starvedText(String(s.error), chromium) : ''})`;
  const mark = (v: string) => (v === 'yes' ? 'yes' : v === 'no' ? 'NO' : v);
  const parts = s.steps.map((st) => `${st.name}${st.target?.el && st.target.how !== 'pad' ? ` [${st.target.el}${st.target.text ? ` "${st.target.text}"` : ''}]` : ''} ${mark(st.verdict)}${st.error ? ` (${st.error})` : ''}`);
  const hint = s.verdict === 'no'
    ? s.kind === 'pad'
      ? ': nothing answered a standard gamepad (if the game supports one, check its pad mapping and that it reads navigator.getGamepads() after gamepadconnected)'
      : ': nothing answered touch (check that the touch controls show during play on a touch device)'
    : '';
  const pad = s.kind === 'pad' && s.gamepad ? `; ${padInfoLine(s.gamepad)}` : '';
  return `${head}: ${parts.join(' | ')}${hint}${pad}`;
}
