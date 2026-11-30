// Child processes: always shell:false, prompts via stdin, whole-tree kill on timeout.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { CliError } from './output.mts';
import { envGet } from './services/pathutil.mts';
import type { ChildProcess, ChildProcessWithoutNullStreams, SpawnSyncOptions } from 'node:child_process';

/** The most stdout and the most stderr runProcess keeps by default (characters); a run that printed more says `truncated: true`. */
const MAX_CAPTURE = 1024 * 1024;
/**
 * How long runProcess waits for the pipes to close after the child exited: a descendant that inherited them (a
 * daemonised watcher or cache helper) can hold them open for good, so after this the pipes are released and the run returns.
 */
const EXIT_GRACE_MS = 2000;

/** `C:\…` or `C:/…`. */
const DRIVE_ABSOLUTE = /^[A-Za-z]:[\\/]/;

/**
 * The Windows directory to build System32 paths from: `SystemRoot` (any case) when it is a drive-absolute
 * path, otherwise `C:\Windows`. Never a relative value: Windows searches the current directory first for
 * a bare or relative name, so a cloned repo could plant one.
 */
export function windowsSystemRoot(env: Record<string, string | undefined> = process.env): string {
  const raw = envGet(env, 'SystemRoot');
  return typeof raw === 'string' && DRIVE_ABSOLUTE.test(raw.trim()) ? raw.trim() : 'C:\\Windows';
}

/**
 * The cmd.exe to start on Windows: `ComSpec` (any case) when it is a drive-absolute path, else
 * `<SystemRoot>\System32\cmd.exe`. Never the bare name, which libuv would look up in the current directory first.
 */
export function windowsCmdPath(env: Record<string, string | undefined> = process.env) {
  const raw = envGet(env, 'ComSpec');
  return typeof raw === 'string' && DRIVE_ABSOLUTE.test(raw.trim()) ? raw.trim() : path.win32.join(windowsSystemRoot(env), 'System32', 'cmd.exe');
}

/**
 * The variable that stops cmd.exe from looking a bare program name (npm, npx, node) up in its current folder before
 * PATH, which it does on default Windows: with it set, a folder holding a planted `npm.cmd` cannot supply one.
 */
const NO_CWD_EXE_SEARCH = 'NoDefaultCurrentDirectoryInExePath';

/**
 * A copy of `env` (default: this process's) for a cmd.exe child: NoDefaultCurrentDirectoryInExePath=1, any other
 * spelling of it dropped (Windows names are case-insensitive). `env` itself is not changed.
 */
export function cmdExeEnv(env: Record<string, string | undefined> = process.env): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  const name = NO_CWD_EXE_SEARCH.toUpperCase();
  for (const [k, v] of Object.entries(env ?? process.env)) if (k.toUpperCase() !== name) out[k] = v;
  out[NO_CWD_EXE_SEARCH] = '1';
  return out;
}

/**
 * Whether `cmd` starts cmd.exe: its file name is cmd.exe (any case), or it is the command interpreter windowsCmdPath
 * picks for `env`.
 */
export function isCmdExe(cmd: unknown, env: Record<string, string | undefined> = process.env) {
  if (typeof cmd !== 'string' || !cmd) return false;
  const norm = (p: string) => path.win32.normalize(p).toLowerCase();
  return path.win32.basename(cmd).toLowerCase() === 'cmd.exe' || norm(cmd) === norm(windowsCmdPath(env ?? process.env));
}

/**
 * The environment to start `cmd` with: on Windows, when `cmd` is cmd.exe, cmdExeEnv(env) (so it never runs a program
 * from its current folder); otherwise `env` exactly as given (undefined still means "inherit").
 */
export function spawnEnv(cmd: string, env: Record<string, string | undefined> | undefined, platform: string = process.platform) {
  return platform === 'win32' && isCmdExe(cmd, env) ? cmdExeEnv(env) : env;
}

/**
 * The environment for an npm, npx or vite run in a game folder (playtest and preview builds): on Windows
 * cmdExeEnv(env), because npm runs package scripts through cmd.exe, which would otherwise look a bare name (node, vite)
 * up in the game folder first; elsewhere `env` exactly as given. The same whichever way pixelriver was started (the pixelriver.cmd
 * launchers set the variable for everything under them; `node pixelriver.mjs` does not), as for the dev-server command line.
 * A package script that runs a batch file from the project folder names it `.\name.cmd`.
 */
export function scriptRunEnv(env: Record<string, string | undefined> | undefined, platform: string = process.platform) {
  return platform === 'win32' ? cmdExeEnv(env) : env;
}

/** The one spawnSync call killTree makes (it reads no result), so a test can pass a recorder. */
type KillTreeSpawnSync = (command: string, args: string[], options: SpawnSyncOptions) => unknown;

/**
 * Kill a process and all of its descendants. On Windows through `<SystemRoot>\System32\taskkill.exe` by absolute
 * path (never a bare `taskkill`). `deps` (tests): `platform`, `env`, `spawnSync`.
 */
export function killTree(pid: number | undefined, { platform = process.platform, env = process.env, spawnSync: run = spawnSync }: { platform?: string; env?: Record<string, string | undefined>; spawnSync?: KillTreeSpawnSync } = {}) {
  if (!pid) return;
  if (platform === 'win32') {
    run(path.win32.join(windowsSystemRoot(env), 'System32', 'taskkill.exe'), ['/PID', String(pid), '/T', '/F'], { shell: false, stdio: 'ignore', windowsHide: true });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL'); // process group (spawned detached)
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
}

/** The signals that end the CLI from outside: Ctrl+C, a kill, a closed terminal. */
const INTERRUPT_SIGNALS = Object.freeze(['SIGINT', 'SIGTERM', 'SIGHUP']);

type InterruptHost = { on: Function; removeListener: Function; kill: Function; pid: number };

/** The detached children still running, each with the function that kills its tree. */
const detachedChildren = new Map();
/** The process the interrupt handlers are installed on, or null while no detached child runs. */
let interruptHost: InterruptHost | null = null;

/** Kill every detached child that has not exited, remove the handlers and raise `sig` again so the CLI still ends. */
function onInterrupt(sig: string) {
  // a listener only while interruptHost is set: both places that clear it remove this listener first or right after
  const host = interruptHost!;
  for (const [child, kill] of detachedChildren) {
    if (child.exitCode === null && child.signalCode === null) kill(child.pid);
  }
  detachedChildren.clear();
  interruptHost = null;
  INTERRUPT_SIGNALS.forEach((s) => host.removeListener(s, onInterrupt));
  host.kill(host.pid, sig);
}

/**
 * While `child` (spawned detached: its own process group, which a terminal's Ctrl+C does not reach) runs, a SIGINT,
 * SIGTERM or SIGHUP to this process kills the child's tree and is then raised again. One set of handlers serves every
 * child; they are removed when the last one is released. `host` (tests) stands in for `process`.
 * @returns release: call when the child has ended
 */
export function killOnInterrupt(child: { pid?: number; exitCode: number | null; signalCode: string | null }, kill: (pid: number | undefined) => void = killTree, host: InterruptHost = process): () => void {
  if (!detachedChildren.size) {
    interruptHost = host;
    INTERRUPT_SIGNALS.forEach((s) => host.on(s, onInterrupt));
  }
  detachedChildren.set(child, kill);
  return () => {
    if (!detachedChildren.delete(child) || detachedChildren.size || !interruptHost) return;
    const installed = interruptHost;
    INTERRUPT_SIGNALS.forEach((s) => installed.removeListener(s, onInterrupt));
    interruptHost = null;
  };
}

/** What runProcess takes (a stand-in runner, such as a test's, takes the same). */
export type RunProcessOptions = {
  cmd: string; args?: string[]; cwd?: string; env?: Record<string, string | undefined>; input?: string;
  timeoutMs?: number; maxCapture?: number; onLine?: (line: string) => void;
  onSpawn?: (child: ChildProcess) => void; killTree?: (pid: number | undefined) => void;
};
/** What runProcess resolves with. */
export type RunProcessResult = { code: number | null; signal: string | null; stdout: string; stderr: string; truncated: boolean; timedOut: boolean; durationMs: number; error: string | null };

/**
 * Spawn and collect output, decoded as UTF-8 (each stream keeps at most `maxCapture` characters, MAX_CAPTURE by
 * default; `truncated` says when one dropped output). On timeout the whole tree is killed — but only while the child has not
 * exited: after its 'exit' event Node has released the handle and Windows may already have given
 * the pid to an unrelated process, so nothing is killed by that bare pid after it. Once the child has exited, a
 * descendant still holding the pipes keeps 'close' pending: after EXIT_GRACE_MS the pipes are released and the run
 * returns. `onLine` gets every stdout line, the last one too when it has no line break. `onSpawn` gets the child
 * right after it started, for a caller that kills it through the handle. A cmd.exe child gets
 * NoDefaultCurrentDirectoryInExePath=1 (spawnEnv). Off Windows the child is detached, and an interrupt of this process
 * kills its tree (killOnInterrupt).
 */
export function runProcess({ cmd, args = [], cwd, env = process.env, input, timeoutMs = 0, maxCapture = MAX_CAPTURE, onLine, onSpawn, killTree: kill = killTree }: RunProcessOptions): Promise<RunProcessResult> {
  const started = Date.now();
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let truncated = false;
    let settled = false;
    const detached = process.platform !== 'win32';
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(cmd, args, { cwd, env: spawnEnv(cmd, env), shell: false, windowsHide: true, detached, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (err) {
      // spawn throws an Error (a bad argument, a spawn that fails at once); spawnEnv only builds the env object
      resolve({ code: null, signal: null, stdout, stderr, truncated, timedOut, durationMs: 0, error: (err as Error).message });
      return;
    }
    const release = detached ? killOnInterrupt(child, kill) : () => {};
    let releaseTimer: ReturnType<typeof setTimeout> | null = null;
    let partial = '';
    const finish = (code: number | null, signal: string | null, error: string | null = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(releaseTimer);
      release();
      if (onLine && partial) onLine(partial);
      partial = '';
      resolve({ code, signal, stdout, stderr, truncated, timedOut, durationMs: Date.now() - started, error });
    };
    const exited = () => child.exitCode !== null || child.signalCode !== null;
    const timer = timeoutMs > 0
      ? setTimeout(() => {
        if (exited()) return; // the child is gone: its pid is no longer ours to kill
        timedOut = true;
        kill(child.pid);
      }, timeoutMs)
      : null;
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      if (settled) return;
      // A descendant may still hold our pipes ('close' pending): kill nothing, release the pipes after the grace.
      releaseTimer = setTimeout(() => {
        try {
          child.stdout?.destroy();
          child.stderr?.destroy();
        } catch {
          // ignore
        }
        finish(code, signal);
      }, EXIT_GRACE_MS);
    });
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    /** `kept` plus as much of `chunk` as the cap leaves room for. */
    const capture = (kept: string, chunk: string) => {
      const room = maxCapture - kept.length;
      if (chunk.length > room) truncated = true;
      return room > 0 ? kept + chunk.slice(0, room) : kept;
    };
    child.stdout.on('data', (s) => {
      stdout = capture(stdout, s);
      if (onLine) {
        partial += s;
        const lines = partial.split(/\r?\n/);
        partial = lines.pop()!; // split always returns at least one element
        lines.forEach(onLine);
      }
    });
    child.stderr.on('data', (s) => {
      stderr = capture(stderr, s);
    });
    child.stdin.on('error', () => {});
    child.on('error', (err) => finish(null, null, err.message));
    child.on('close', (code, signal) => finish(code, signal));
    child.stdin.end(input ?? '');
    if (onSpawn) onSpawn(child);
  });
}

/**
 * Command + leading args to run `npm` without a shell (npm-cli.js via node when it can be found). The Windows fallback
 * is cmd.exe by absolute path: start it with spawnEnv (runProcess does) so cmd.exe looks `npm` up on PATH only.
 */
export function npmCommand(env = process.env) {
  const candidates = [];
  if (env.npm_execpath && /npm-cli\.js$/i.test(env.npm_execpath)) candidates.push(env.npm_execpath);
  const nodeDir = path.dirname(process.execPath);
  candidates.push(path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  candidates.push(path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  for (const c of candidates) if (existsSync(c)) return { cmd: process.execPath, args: [c] };
  if (process.platform === 'win32') return { cmd: windowsCmdPath(env), args: ['/d', '/s', '/c', 'npm'] };
  return { cmd: 'npm', args: [] };
}

/**
 * Resolve an npm `.cmd` shim to its JS entry so it can run under process.execPath. A package shim (cmd-shim) names
 * one JS file; npm's own `npm.cmd` / `npx.cmd` name a helper first (`npm-prefix.js`) and then the program
 * (`npm-cli.js` / `npx-cli.js`), so with several the one named after the shim (`<name>-cli.js` or `<name>.js`) wins,
 * else the last one (the line that runs it comes last).
 */
export function shimTarget(cmdFile: string): string | null {
  try {
    const text = readFileSync(cmdFile, 'utf8');
    const found = [...text.matchAll(/%~?dp0%?\\([^"\s]+?\.(?:c|m)?js)"/gi)].map((m) => m[1]);
    const stem = path.basename(cmdFile).replace(/\.(cmd|bat)$/i, '').toLowerCase();
    const named = found.filter((rel) => new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(-cli)?\\.(c|m)?js$`, 'i').test(path.win32.basename(rel)));
    for (const rel of [...named, ...found.slice().reverse()]) {
      // the shim names its script with backslashes: split them, so the path is right whichever separator this OS uses
      const js = path.join(path.dirname(cmdFile), ...rel.split(/[\\/]/));
      if (existsSync(js)) return js;
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Turn an executable path into { cmd, args } runnable with shell:false: a .js/.mjs/.cjs file and an npm `.cmd`/`.bat`
 * shim run under this Node; any other batch file is refused (a CliError with code `batch-refused`), on every platform,
 * because cmd.exe would split a spaced path and expand `&`, `%VAR%` and the like in its arguments.
 */
export function commandFor(file: string): { cmd: string; args: string[] } {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') return { cmd: process.execPath, args: [file] };
  if (ext === '.cmd' || ext === '.bat') {
    const js = shimTarget(file);
    if (js) return { cmd: process.execPath, args: [js] };
    throw new CliError(`${path.basename(file)} is a batch file, not an npm shim: PixelRiver does not start batch files (cmd.exe's argument parsing is an injection surface)`, 1, {
      error: { code: 'batch-refused', fix: 'run the program the batch file starts (its .exe or script) by its own path' },
    });
  }
  return { cmd: file, args: [] };
}
