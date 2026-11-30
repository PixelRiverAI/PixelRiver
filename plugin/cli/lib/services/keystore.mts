// Key store backends. `os` is Windows Credential Manager / macOS Keychain / Linux Secret Service through
// the vendored dotenvx helpers (plugin/cli/vendor/dotenvx-keystore). `env` and `command` are read-only.
// PixelRiver does no crypto and writes no secret files. The one exception is the test keystore: a plain JSON
// file, used only when PIXELRIVER_TEST=1 AND PIXELRIVER_TEST_KEYSTORE=memory:<absolute path>. It is never active otherwise.
//
// OS store entries are namespaced per PixelRiver home: the default home (`~/.pixelriver`, PIXELRIVER_HOME unset) keeps
// `pixelriver:<credential>:<field>`; any other PIXELRIVER_HOME (a test, a demo, an unattended run) uses
// `pixelriver:<home tag>:<credential>:<field>` (`homeTag`), so a second home can never read, overwrite or delete the
// user's own entries. The test keystore file is per run already and keeps the plain names.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { errorCode, errorMessage } from '../guards.mts';
import { CliError } from '../output.mts';
import { commandFor, spawnEnv, windowsSystemRoot } from '../proc.mts';
import { pixelriverHome } from './home.mts';
import { which as whichOnPath } from '../which.mts';
import { createWindowsStore } from '../../vendor/dotenvx-keystore/windows.mjs';
import { createMacStore } from '../../vendor/dotenvx-keystore/macos.mjs';
import { createLinuxStore } from '../../vendor/dotenvx-keystore/linux.mjs';
import { secretServiceUnavailable, summarize } from '../../vendor/dotenvx-keystore/native-store-error.mjs';

const DEFAULT_TIMEOUT_MS = 20000;
const MAX_CAPTURE = 1024 * 1024;
const LINUX_PROBE_TIMEOUT_MS = 2000;
/** The command the Linux store runs (vendor/dotenvx-keystore/linux.mjs); osBackend pins it to an absolute path. */
const LINUX_STORE_BIN = 'secret-tool';
/** The command the macOS store runs (vendor/dotenvx-keystore/macos.mjs). */
const MAC_SECURITY_BIN = '/usr/bin/security';
/** Never stored: a lookup that answers "not found" proves the Windows store works. */
const WINDOWS_PROBE_TARGET = 'pixelriver-probe:doctor:absent';
const MAX_TARGET = 512;
const TEST_REASON = 'test keystore (PIXELRIVER_TEST_KEYSTORE)';
const TEST_KEYSTORE_ADVICE = 'TEST KEYSTORE ACTIVE — keys are stored in a plain file; never use outside tests';
const FIX = 'run `pixelriver keys doctor`';

const PLATFORM_HINTS: Record<string, string> = {
  win32: 'Windows: PixelRiver needs Windows PowerShell 5.1 (powershell.exe) with Add-Type allowed; ConstrainedLanguage mode (an AppLocker/WDAC policy) blocks it.',
  darwin: 'macOS: PixelRiver uses /usr/bin/security; a locked login keychain (for example over SSH) refuses access until it is unlocked.',
  linux: 'Linux: install secret-tool (libsecret) and run a Secret Service provider such as your desktop keyring; headless, SSH, container and CI sessions usually have none.',
};
type Env = Record<string, string | undefined>;
type KeyStore = { get(target: string): Promise<string | null>; set(target: string, value: string): Promise<true>; delete(target: string): Promise<boolean> };
type OsBackend = {
  id: 'os'; namespace: string | null; available(): Promise<{ ok: boolean; reason?: string }>; get(target: string): Promise<string | null>;
  set(target: string, value: string): Promise<true>; delete(target: string): Promise<boolean>;
};

const ALTERNATIVES = 'Use an env var instead (`pixelriver keys source <name> --provider <id> --env VAR`) or a secret manager CLI that prints the key (`pixelriver keys source <name> --provider <id> --command <argv…>`). There is no file fallback.';

/**
 * The store entry name for one field of a credential: `pixelriver:<credential>:<field>`, or with a home tag
 * (`homeTag`) `pixelriver:<tag>:<credential>:<field>`. Credential and field names hold no `:`, so a tagged name can
 * never equal an untagged one.
 */
export function targetName(credential: string, field: string, tag: string | null = null) {
  return tag ? `pixelriver:${tag}:${credential}:${field}` : `pixelriver:${credential}:${field}`;
}

/** A home path as compared for the namespace: resolved, case-folded on win32. */
function normalHome(home: string, platform: string) {
  const resolved = path.resolve(String(home).trim());
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * The OS key store namespace of a PixelRiver home: null for the default home (`~/.pixelriver`, which is `pixelriverHome()` with
 * PIXELRIVER_HOME unset; an explicit PIXELRIVER_HOME naming the same folder in another spelling counts as the default), else
 * the first 8 hex digits of SHA-256 of the resolved home path (lower-cased on win32). Stable for a home, distinct
 * across homes, so a test or unattended home never touches the user's own entries.
 */
export function homeTag(home: string | null | undefined, { platform = process.platform, userHome = os.homedir() }: { platform?: string; userHome?: string } = {}): string | null {
  if (typeof home !== 'string' || !home.trim()) return null;
  const norm = normalHome(home, platform);
  if (norm === normalHome(path.join(userHome, '.pixelriver'), platform)) return null;
  return createHash('sha256').update(norm, 'utf8').digest('hex').slice(0, 8);
}

/** `pixelriver:<credential>:<field>` → `pixelriver:<tag>:<credential>:<field>` (other names, such as the probe, unchanged). */
function namespaced(target: string, tag: string | null) {
  const prefix = 'pixelriver:';
  return tag && typeof target === 'string' && target.startsWith(prefix) ? `${prefix}${tag}:${target.slice(prefix.length)}` : target;
}

/** `C:\…` or `C:/…`; UNC paths are allowed only where noted. */
const DRIVE_ABSOLUTE = /^[A-Za-z]:[\\/]/;

/**
 * Absolute path of Windows PowerShell 5.1. Never a bare `powershell.exe` (see proc.mts `windowsSystemRoot`).
 */
export function windowsPowerShellPath(env: Record<string, string | undefined> = process.env): string {
  return path.win32.join(windowsSystemRoot(env), 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

/**
 * What defaultRun may spawn. On win32 a bare name is resolved with which() over PATH only (never the
 * current directory) and must come back absolute; a relative path is refused. Absolute paths (drive or
 * UNC) are spawned as given. Other platforms spawn `cmd` as given: a bare name there is searched on PATH, relative
 * and empty entries included, so callers that pass a secret pin an absolute path first (osBackend's `pinnedRun`).
 */
function resolveCommand(cmd: unknown, { platform, which, env }: { platform: string; which: typeof whichOnPath; env: Env }): { cmd: string } | { error: 'ENOENT' | 'EINVAL' } {
  const s = String(cmd);
  if (platform !== 'win32') return { cmd: s };
  const absolute = (p: string) => DRIVE_ABSOLUTE.test(p) || /^\\\\[^\\]/.test(p);
  if (absolute(s)) return { cmd: s };
  if (!s || /[\\/:]/.test(s)) return { error: 'EINVAL' };
  const found = which(s, { env, platform });
  return typeof found === 'string' && absolute(found) ? { cmd: found } : { error: 'ENOENT' };
}

/**
 * Small spawn wrapper for keystore tools: shell:false, hidden window, `input` on stdin, a timeout.
 * It never logs or echoes its args or input. It rejects with `code` ENOENT/EINVAL/ETIMEDOUT/… when the
 * command cannot (or may not) run or runs out of time; on timeout the child is killed through its Node
 * handle. On win32, bare names resolve through PATH only and relative paths are refused (resolveCommand), and a
 * cmd.exe child gets NoDefaultCurrentDirectoryInExePath=1 (spawnEnv).
 * `cwd` sets the child's working directory (default: this process's).
 */
export function defaultRun({ cmd, args = [], input, timeoutMs = DEFAULT_TIMEOUT_MS, env = process.env, platform = process.platform, which = whichOnPath, cwd }: {
    cmd: string; args?: string[]; input?: string; timeoutMs?: number; env?: Record<string, string | undefined>;
    platform?: string; which?: typeof whichOnPath; cwd?: string;
  }): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const name = String(cmd).split(/[\\/]/).pop();
    const why: Record<string, string> = { ETIMEDOUT: `timed out after ${timeoutMs} ms`, ENOENT: 'not found on PATH', EINVAL: 'refusing a relative command path' };
    const failure = (code: unknown) => Object.assign(new Error(`${name}: ${why[`${code}`] ?? `could not run (${code})`}`), { code });
    const resolved = resolveCommand(cmd, { platform, which, env });
    if ('error' in resolved) {
      reject(failure(resolved.error));
      return;
    }
    let child;
    try {
      child = spawn(resolved.cmd, args, { shell: false, windowsHide: true, env: spawnEnv(resolved.cmd, env, platform), stdio: ['pipe', 'pipe', 'pipe'], ...(cwd ? { cwd } : {}) });
    } catch (err) {
      reject(failure(errorCode(err) || 'ESPAWN'));
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    timer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL'); // still running, so the handle (and its pid) is still ours
        settle(() => reject(failure('ETIMEDOUT')));
        return;
      }
      // It exited but a descendant still holds the pipes: release them and return what we have.
      child.stdout.destroy();
      child.stderr.destroy();
      settle(() => resolve({ code: child.exitCode, stdout, stderr }));
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (c) => {
      if (stdout.length < MAX_CAPTURE) stdout += c;
    });
    child.stderr.on('data', (c) => {
      if (stderr.length < MAX_CAPTURE) stderr += c;
    });
    child.stdin.on('error', () => {});
    child.on('error', (err) => settle(() => reject(failure(errorCode(err) || 'ESPAWN'))));
    child.on('close', (code) => settle(() => resolve({ code, stdout, stderr })));
    child.stdin.end(input ?? '');
  });
}

// ---------------------------------------------------------------------------------------------- os

function checkTarget(target: unknown) {
  if (typeof target !== 'string' || !target || target.length > MAX_TARGET || target.startsWith('-') || /[\u0000-\u001f\u007f]/.test(target)) {
    throw new CliError(`invalid key store entry name (expected something like ${targetName('<credential>', '<field>')})`, 1, {
      error: { code: 'keystore-invalid-target', fix: 'credential and field names are lowercase letters, digits and dashes (pixelriver keys list shows them)' },
    });
  }
}

function checkValue(value: unknown) {
  if (typeof value !== 'string' || !value) {
    throw new CliError('the value to store must be a non-empty string', 1, { error: { code: 'keystore-invalid-value', fix: 'paste the key again' } });
  }
}

/** Vendor errors carry only scrubbed reasons; turn them into CliErrors with a fix. */
function toCliError(err: unknown) {
  if (err instanceof CliError) return err;
  const code = errorCode(err) === 'NATIVE_UNAVAILABLE' ? 'keystore-unavailable' : errorCode(err) === 'NATIVE_INVALID_VALUE' ? 'keystore-invalid-value' : 'keystore-failed';
  return new CliError(String(errorMessage(err) || 'key store failed'), 1, { error: { code, fix: FIX } });
}

/** `tag` (a home tag, or null) is added to every `pixelriver:` entry name the store sees (`namespaced`). */
function backendFrom(store: KeyStore, available: () => Promise<{ ok: boolean; reason?: string }>, tag: string | null = null): OsBackend {
  const guard = async <T,>(fn: () => Promise<T>) => {
    try {
      return await fn();
    } catch (err) {
      throw toCliError(err);
    }
  };
  const entry = (target: string) => {
    checkTarget(target);
    const name = namespaced(target, tag);
    checkTarget(name);
    return name;
  };
  return {
    id: 'os',
    namespace: tag,
    available,
    async get(target: string) {
      const name = entry(target);
      return guard(() => store.get(name));
    },
    async set(target: string, value: string) {
      const name = entry(target);
      checkValue(value);
      return guard(() => store.set(name, value));
    },
    async delete(target: string) {
      const name = entry(target);
      return guard(() => store.delete(name));
    },
  };
}

function unsupportedStore(platform: string) {
  const no = async () => {
    throw new CliError(`no OS key store support on ${platform}`, 1, { error: { code: 'keystore-unavailable', fix: FIX } });
  };
  return { get: no, set: no, delete: no };
}

/**
 * The absolute path of a store tool found on PATH, skipping PATH entries inside the project that holds `cwd` (its git
 * checkout and node_modules/.bin, which npm, npx, direnv or a venv may put on PATH): a dependency of a cloned repo must
 * never receive a pasted key or answer a read. `which` (tests) replaces the lookup. Only absolute results are used.
 */
function trustedLookup({ env, platform, which, cwd }: { env: Env; platform: string; which?: typeof whichOnPath; cwd: string }): (name: string) => Promise<string | null> {
  const absolute = (p: unknown) => (typeof p === 'string' && path.isAbsolute(p) ? p : null);
  if (which) return async (name) => absolute(which(name, { env, platform }));
  let find: ReturnType<typeof import('./detect.mts').pathLookup> | null = null;
  return async (name) => {
    if (!find) {
      // loaded on first use: detect.mts imports this module
      const { pathLookup, untrustedRoots } = await import('./detect.mts');
      find = pathLookup({ env, platform, exclude: untrustedRoots(cwd) });
    }
    return absolute(find(name));
  };
}

/** `run` with the Linux store's bare `secret-tool` replaced by the trusted absolute path (ENOENT when there is none). */
function pinnedRun(run: typeof defaultRun, lookup: (name: string) => Promise<string | null>) {
  return async (opts: Parameters<typeof defaultRun>[0]) => {
    if (opts.cmd !== LINUX_STORE_BIN) return run(opts);
    const bin = await lookup(LINUX_STORE_BIN);
    if (!bin) throw Object.assign(new Error(`${LINUX_STORE_BIN}: not found on PATH outside the project`), { code: 'ENOENT' });
    return run({ ...opts, cmd: bin });
  };
}

async function probe({ platform, run, lookup, exists, store }: { platform: string; run: typeof defaultRun; lookup: (name: string) => Promise<string | null>; exists: (file: string) => boolean; store: KeyStore }) {
  if (platform === 'win32') {
    try {
      await store.get(WINDOWS_PROBE_TARGET);
      return { ok: true, reason: 'Windows Credential Manager (powershell.exe)' };
    } catch (err) {
      return { ok: false, reason: String(errorMessage(err) || 'Windows Credential Manager failed') };
    }
  }
  if (platform === 'darwin') {
    // the store always runs this path, never a `security` found on PATH
    return exists(MAC_SECURITY_BIN) ? { ok: true, reason: `macOS Keychain (${MAC_SECURITY_BIN})` } : { ok: false, reason: `macOS Keychain: ${MAC_SECURITY_BIN} was not found` };
  }
  if (platform === 'linux') {
    const bin = await lookup(LINUX_STORE_BIN);
    if (!bin) return { ok: false, reason: 'Linux Secret Service: secret-tool was not found on PATH outside the project folder (package libsecret-tools)' };
    let result;
    try {
      result = await run({ cmd: bin, args: ['search', 'service', 'pixelriver-probe', 'target', 'x'], timeoutMs: LINUX_PROBE_TIMEOUT_MS });
    } catch (err) {
      if (errorCode(err) === 'ETIMEDOUT') return { ok: false, reason: `Linux Secret Service did not answer within ${LINUX_PROBE_TIMEOUT_MS / 1000} s` };
      return { ok: false, reason: `Linux Secret Service: secret-tool could not run (${errorCode(err) || 'error'})` };
    }
    if (result.code === 0) return { ok: true, reason: 'Linux Secret Service (secret-tool)' };
    const detail = summarize(result.stderr) || `exit code ${result.code}`;
    if (secretServiceUnavailable(result.stderr)) return { ok: false, reason: `no Linux Secret Service is running: ${detail}` };
    return { ok: false, reason: `Linux Secret Service probe failed: ${detail}` };
  }
  return { ok: false, reason: `no OS key store support on ${platform}` };
}

/**
 * The test keystore file: set only when PIXELRIVER_TEST=1 AND PIXELRIVER_TEST_KEYSTORE=memory:<absolute path>.
 * A malformed value under PIXELRIVER_TEST=1 throws, so a test can never fall through to the real store.
 */
export function testKeystoreFile(env: Record<string, string | undefined> = process.env): string | null {
  if (env.PIXELRIVER_TEST !== '1') return null;
  const spec = env.PIXELRIVER_TEST_KEYSTORE;
  if (spec === undefined || spec === '') return null;
  const m = /^memory:(.+)$/.exec(String(spec));
  if (!m || !path.isAbsolute(m[1])) {
    throw new CliError('PIXELRIVER_TEST_KEYSTORE must be memory:<absolute path to a JSON file> (test-only)', 2, {
      error: { code: 'keystore-test-config', fix: 'unset PIXELRIVER_TEST_KEYSTORE, or give it an absolute path' },
    });
  }
  return m[1];
}

/** Test-only plain JSON file store `{ [target]: value }`. Re-read on every call so processes share it. */
function fileStore(file: string): KeyStore {
  const load = () => {
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch (err) {
      if (errorCode(err) === 'ENOENT') return Object.create(null);
      throw new CliError(`test keystore ${file} could not be read (${errorCode(err)})`, 1, { error: { code: 'keystore-failed', fix: FIX } });
    }
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = null; // never echo the parser message: it quotes the file, which holds values
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new CliError(`test keystore ${file} is not a JSON object`, 1, { error: { code: 'keystore-failed', fix: FIX } });
    }
    return Object.assign(Object.create(null), data);
  };
  const save = (data: unknown) => {
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
    renameSync(tmp, file);
  };
  return {
    async get(target: string) {
      const data = load();
      return typeof data[target] === 'string' ? data[target] : null;
    },
    async set(target: string, value: string) {
      const data = load();
      data[target] = value;
      save(data);
      return true;
    },
    async delete(target: string) {
      const data = load();
      if (!(target in data)) return false;
      delete data[target];
      save(data);
      return true;
    },
  };
}

/**
 * The test keystore keeps keys in a plain file, so it is refused for the user's default home (`~/.pixelriver`, where
 * real keys live): a test or unattended run (CI, automation) always has its own PIXELRIVER_HOME.
 */
function assertTestHome(home: string, platform: string, userHome: string | undefined) {
  if (homeTag(home, { platform, ...(userHome ? { userHome } : {}) }) !== null) return;
  throw new CliError('the test keystore (PIXELRIVER_TEST_KEYSTORE) keeps keys in a plain file, so it is refused for the default PixelRiver home (~/.pixelriver)', 2, {
    error: { code: 'keystore-test-config', fix: 'set PIXELRIVER_HOME to a test folder, or unset PIXELRIVER_TEST and PIXELRIVER_TEST_KEYSTORE so keys go to the OS key store' },
  });
}

/**
 * The OS credential store for this platform (or the test keystore, see `testKeystoreFile`), for the PixelRiver home
 * `home` (default `pixelriverHome(env)`): callers pass the home whose keys.json they use, and every
 * `pixelriver:<credential>:<field>` name is stored as `pixelriver:<homeTag(home)>:<credential>:<field>` unless `home` is the
 * default home (see `homeTag`); `namespace` is that tag (null: plain names). The test keystore keeps plain names, and is
 * refused for the default home. Errors are CliErrors whose messages never contain a value. `delete` returns false when
 * nothing was stored (on Linux `secret-tool clear` may report success either way). On win32 it spawns
 * `windowsPowerShellPath(env)`, never a bare name; on macOS `/usr/bin/security`; on Linux the `secret-tool` found on PATH
 * outside the project holding `cwd` (see trustedLookup). The store tools run with this process's environment, not
 * `env`. A store tool that writes anything to stderr counts as failed, even when it stored the value. Throws at once
 * when PIXELRIVER_TEST=1 and PIXELRIVER_TEST_KEYSTORE is malformed or the home is the default one.
 * @param [opts] `which` and `exists`: tests
 */
export function osBackend({ platform = process.platform, run = defaultRun, env = process.env, which, home, userHome, cwd = process.cwd(), exists = existsSync }: {
  platform?: string; run?: typeof defaultRun; env?: Record<string, string | undefined>; which?: typeof whichOnPath; home?: string; userHome?: string;
  cwd?: string; exists?: (file: string) => boolean;
} = {}): OsBackend {
  const testFile = testKeystoreFile(env);
  const ownHome = home ?? pixelriverHome(env);
  if (testFile) {
    assertTestHome(ownHome, platform, userHome);
    return backendFrom(fileStore(testFile), async () => ({ ok: true, reason: TEST_REASON }));
  }
  const tag = homeTag(ownHome, { platform, ...(userHome ? { userHome } : {}) });
  const lookup = trustedLookup({ env, platform, which, cwd });
  let store = null;
  if (platform === 'win32') store = createWindowsStore({ run, powershell: windowsPowerShellPath(env) });
  else if (platform === 'darwin') store = createMacStore({ run });
  else if (platform === 'linux') store = createLinuxStore({ run: pinnedRun(run, lookup) });
  if (!store) return backendFrom(unsupportedStore(platform), async () => ({ ok: false, reason: `no OS key store support on ${platform}` }), tag);
  return backendFrom(store, () => probe({ platform, run, lookup, exists, store }), tag);
}

// --------------------------------------------------------------------------------------------- env

/**
 * Read-only: the value of one named env var (null when unset or empty).
 */
export function envBackend({ env = process.env }: { env?: Record<string, string | undefined> } = {}) {
  return {
    id: 'env',
    async get(varName: unknown) {
      if (typeof varName !== 'string' || !varName) {
        throw new CliError('an env source needs a variable name', 1, { error: { code: 'keystore-invalid-source', fix: 'pixelriver keys source <name> --provider <id> --env VAR' } });
      }
      const value = env[varName];
      return typeof value === 'string' && value !== '' ? value : null;
    },
  };
}

// ----------------------------------------------------------------------------------------- command

/**
 * Runs shared by every command backend of this process, per argv, for COMMAND_CACHE_TTL_MS: secret manager CLIs are
 * slow and some are rate limited, and a short lifetime lets a long-running process (the MCP gateway) pick up a
 * rotated key or a fresh short-lived token.
 */
const PROCESS_CACHE = new Map();
const COMMAND_CACHE_TTL_MS = 5 * 60 * 1000;

/**
 * Read-only: run a secret manager CLI that prints the secret, at most once per argv every `ttlMs` (default 5 minutes;
 * memory only, shared by this process). One trailing newline is stripped. npm `.cmd` shims run through `commandFor`; any other batch file is refused.
 * A bare argv[0] is looked up on PATH outside the project that holds `cwd` (trustedLookup: its git checkout and
 * node_modules/.bin, which npm, direnv or a venv may put on PATH), so a planted `op` in a cloned repo never runs, and it
 * must come back absolute (a relative or empty PATH entry is not followed). Errors never include stdout, and a failure
 * is not cached. A relative argv[0] with a separator (`bin/op`) is refused by defaultRun on win32 as EINVAL with a
 * generic fix.
 */
export function commandBackend({ run = defaultRun, which, env = process.env, platform = process.platform, cache = PROCESS_CACHE, ttlMs = COMMAND_CACHE_TTL_MS, now = Date.now, cwd = process.cwd() }: {
  run?: typeof defaultRun; which?: typeof whichOnPath; env?: Record<string, string | undefined>; platform?: string;
  cache?: Map<string, { promise: Promise<string>; at: number }>; ttlMs?: number; now?: () => number; cwd?: string;
} = {}) {
  const lookup = trustedLookup({ env, platform, which, cwd });
  async function runCommand(argv: string[]) {
    const [first, ...rest] = argv;
    const label = path.basename(first);
    const P = platform === 'win32' ? path.win32 : path.posix;
    const onPath = async () => {
      // a hit through a relative or empty PATH entry is a program in the current folder (a cloned project): never run
      const found = await lookup(first);
      return typeof found === 'string' && P.isAbsolute(found) ? found : null;
    };
    const file = /[\\/]/.test(first) || path.isAbsolute(first) ? first : await onPath();
    if (!file) throw new CliError(`secret command not found: ${first}`, 1, { error: { code: 'command-not-found', fix: `install ${first} outside the project or give its full path` } });
    const { cmd, args } = commandFor(file);
    let result;
    try {
      result = await run({ cmd, args: [...args, ...rest] });
    } catch (err) {
      const code = err && typeof err === 'object' && 'code' in err && typeof err.code === 'string' ? err.code : '';
      const why = code === 'ETIMEDOUT' ? 'timed out' : `could not run (${code || 'error'})`;
      throw new CliError(`secret command ${label} ${why}`, 1, { error: { code: 'command-failed', fix: `check that ${label} works in your terminal` } });
    }
    const out = String(result.stdout ?? '');
    if (result.code !== 0) {
      const printed = [out, ...out.split(/\r?\n/)].map((s) => s.trim()).filter(Boolean);
      const detail = summarize(result.stderr, printed);
      throw new CliError(`secret command ${label} failed (exit ${result.code})${detail ? `: ${detail}` : ''}`, 1, {
        error: { code: 'command-failed', fix: `check that ${label} is signed in and the reference is right` },
      });
    }
    const value = out.replace(/\r?\n$/, '');
    if (!value) throw new CliError(`secret command ${label} printed no value`, 1, { error: { code: 'command-failed', fix: 'check the reference it reads' } });
    return value;
  }

  return {
    id: 'command',
    get(argv: unknown) {
      if (!Array.isArray(argv) || argv.length === 0 || argv.some((a) => typeof a !== 'string') || !argv[0]) {
        return Promise.reject(new CliError('a command source needs a non-empty argv array of strings', 1, { error: { code: 'keystore-invalid-source', fix: 'pixelriver keys source <name> --provider <id> --command <argv…>' } }));
      }
      const key = JSON.stringify(argv);
      const hit = cache.get(key);
      if (hit && now() - hit.at < ttlMs) return hit.promise;
      const entry: { at: number; promise: Promise<string> | null } = { at: now(), promise: null };
      entry.promise = runCommand(argv).catch((err) => {
        if (cache.get(key) === entry) cache.delete(key); // failures are not cached
        throw err;
      });
      cache.set(key, entry as typeof entry & { promise: Promise<string> }); // entry.promise was set on the lines above
      return entry.promise;
    },
  };
}

// ------------------------------------------------------------------------------------------ doctor

/**
 * Which backends work here, and what to do when the OS store does not. A refused test keystore (malformed, or the
 * default home) gets its reason and its own fix only.
 * `namespace` is the home tag the OS store entries of `home` carry (null: the default home's plain names).
 */
export async function keystoreDoctor({ platform = process.platform, run = defaultRun, env = process.env, which, home, userHome, cwd }: { platform?: string; run?: typeof defaultRun; env?: Record<string, string | undefined>; which?: typeof whichOnPath; home?: string; userHome?: string; cwd?: string } = {}): Promise<{ platform: string; os: { ok: boolean; reason?: string }; env: true; command: true; namespace: string | null; advice: string[] }> {
  const advice: string[] = [];
  let testFile = null;
  let os;
  let namespace = null;
  try {
    testFile = testKeystoreFile(env);
    const backend = osBackend({ platform, run, env, which, home, userHome, ...(cwd ? { cwd } : {}) });
    namespace = backend.namespace;
    os = await backend.available();
  } catch (err) {
    os = { ok: false, reason: String(errorMessage(err) || err) };
    if (err instanceof CliError && err.details?.error?.code === 'keystore-test-config') {
      // the test keystore was refused, so it is not active and no platform store was tried: only its own fix helps
      advice.push(`No usable OS key store: ${os.reason.replace(/\.$/, '')}.`, `Fix: ${err.details.error.fix}.`);
      return { platform, os, env: true, command: true, namespace, advice };
    }
  }
  if (testFile) advice.push(TEST_KEYSTORE_ADVICE);
  else if (env.PIXELRIVER_TEST_KEYSTORE && env.PIXELRIVER_TEST !== '1') advice.push('PIXELRIVER_TEST_KEYSTORE is set but ignored (it needs PIXELRIVER_TEST=1); keys go to the OS store.');
  if (os.ok) {
    if (!testFile) advice.push(`Keys are stored in ${os.reason}. Programs running as you can read them there; PixelRiver never prints them.`);
    if (namespace) advice.push(`This PIXELRIVER_HOME (${home ?? pixelriverHome(env)}) keeps its entries apart as ${targetName('<credential>', '<field>', namespace)}; the default home (~/.pixelriver) uses ${targetName('<credential>', '<field>')}.`);
  } else {
    advice.push(`No usable OS key store: ${String(os.reason).replace(/\.$/, '')}.`);
    if (PLATFORM_HINTS[platform]) advice.push(PLATFORM_HINTS[platform]);
    advice.push(ALTERNATIVES);
  }
  return { platform, os, env: true, command: true, namespace, advice };
}
