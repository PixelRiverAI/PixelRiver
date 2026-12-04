// `pixelriver playtest install-browser [dir]`: install the Chromium build the game's own Playwright launches, with that
// Playwright. A bare `npx` install may run another copy (a global one of another version, before
// the game has its package.json): that copy fetches its own build, removes builds it does not use (the game's among
// them) and can hold the shared browser folder's lock while the game's install waits on it.
import { existsSync, readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CliError } from './output.mts';
import { nearestProjectRoot } from './project.mts';
import { runProcess } from './proc.mts';
import { INSTALL_BROWSER_COMMAND, playwrightCli, resolvePlaywright } from './resolve-playwright.mts';
import type { ResolvedPlaywright } from './resolve-playwright.mts';

/** The lock Playwright holds on its browser folder while it installs. */
export const DIRLOCK = '__dirlock';
/**
 * How long a lock a live install holds is waited out before the command stops (--wait): well under a host's usual
 * 2-minute limit on a foreground command, so the report of who holds it is printed.
 */
export const DEFAULT_LOCK_WAIT_MS = 60_000;
/**
 * A lock untouched for longer than this is no live install's: Playwright's holder refreshes the folder's time every 5 s
 * and Playwright itself takes over a lock untouched for 10 s (this adds a margin).
 */
export const STALE_LOCK_MS = 15_000;
/** How long the install itself may run before it is stopped. */
export const INSTALL_TIMEOUT_MS = 20 * 60_000;

/**
 * Playwright's browser folder by its own rule: PLAYWRIGHT_BROWSERS_PATH when set (a relative one from the current
 * folder), else ms-playwright in the OS cache folder. Null for PLAYWRIGHT_BROWSERS_PATH=0 (a folder inside the
 * package, read from the executable path instead). `platform` and `home` are seams for tests.
 */
export function defaultBrowsersDir(env: Record<string, string | undefined> = process.env, platform: string = process.platform, home: string = os.homedir()): string | null {
  const set = env.PLAYWRIGHT_BROWSERS_PATH;
  if (set === '0') return null;
  if (set) return path.resolve(set);
  if (platform === 'win32') return path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'ms-playwright');
  if (platform === 'darwin') return path.join(home, 'Library', 'Caches', 'ms-playwright');
  return path.join(env.XDG_CACHE_HOME || path.join(home, '.cache'), 'ms-playwright');
}

/**
 * The build an executable path names (`<browsers>/chromium-<n>/…` or `<browsers>/chromium_headless_shell-<n>/…`): the
 * build number and the browser folder holding it, or null when the path names no build.
 */
export function chromiumBuild(exe: string): { build: number; browsersDir: string } | null {
  const parts = exe.split(/[\\/]/);
  for (let i = parts.length - 1; i > 0; i--) {
    const m = /^chromium(?:_headless_shell)?-(\d+)$/.exec(parts[i]);
    if (m) return { build: Number(m[1]), browsersDir: parts.slice(0, i).join(exe.includes('\\') ? '\\' : '/') };
  }
  return null;
}

/** Is `version` (major.minor…) at least major.minor? A version that cannot be read counts as new. */
export function versionAtLeast(version: string | null | undefined, major: number, minor: number): boolean {
  const m = /^(\d+)\.(\d+)/.exec(version ?? '');
  if (!m) return true;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a > major || (a === major && b >= minor);
}

/** What chromiumState reads of a Playwright: its version and its chromium's executablePath (tests pass stand-ins). */
type PwBuild = Pick<ResolvedPlaywright, 'version'> & { chromium: Pick<ResolvedPlaywright['chromium'], 'executablePath'> };
/** What installBrowser reads of the Playwright it resolves. */
type PwInstall = PwBuild & Pick<ResolvedPlaywright, 'from' | 'package' | 'dir' | 'scope'>;

/** What chromium.executablePath() gives, or null when it throws or gives nothing. */
function executablePath(pw: PwBuild): string | null {
  try {
    const exe: unknown = pw.chromium?.executablePath?.();
    return typeof exe === 'string' && exe ? exe : null;
  } catch {
    return null;
  }
}

/**
 * Is the Chromium build a Playwright launches there: its executable and, from Playwright 1.49 (a headless launch runs
 * the headless shell, a folder of its own beside the full build), its headless shell. `executable` is what
 * chromium.executablePath() gives; `build` the build and browser folder it names. capabilities reports the same.
 */
export function chromiumState(pw: PwBuild): { executable: string | null; build: { build: number; browsersDir: string } | null; headlessShell: boolean; ready: boolean } {
  const executable = executablePath(pw);
  const build = executable ? chromiumBuild(executable) : null;
  const headlessShell = !versionAtLeast(pw.version, 1, 49) || (build !== null && headlessShellExecutable(path.join(build.browsersDir, `chromium_headless_shell-${build.build}`)) !== null);
  return { executable, build, headlessShell, ready: executable !== null && existsSync(executable) && headlessShell };
}

/** The headless shell's executable in its build folder (chrome-headless-shell-<platform>/chrome-headless-shell[.exe]), or null. */
export function headlessShellExecutable(buildDir: string): string | null {
  let subs: string[];
  try {
    subs = readdirSync(buildDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return null;
  }
  for (const sub of subs) {
    for (const name of ['chrome-headless-shell', 'chrome-headless-shell.exe', 'headless_shell', 'headless_shell.exe']) {
      const file = path.join(buildDir, sub, name);
      if (existsSync(file)) return file;
    }
  }
  return null;
}

/** The marker Playwright writes into a build folder once its download is unpacked. */
const INSTALL_MARKER = 'INSTALLATION_COMPLETE';

/**
 * Why the Chromium build the Playwright `pw` launches is not usable, in a sentence that says what to do, or null when it
 * is (chromiumState ready) or the folder cannot be read: another install holds the browser folder's lock (wait and
 * retry, never reinstall: a reinstall waits on the same lock), a lock a stopped install left (its age), a build folder
 * marked complete whose executable or headless shell is missing (pruned or half-installed by another install), or a
 * folder that holds other builds only (another Playwright version's). `now` is a seam for tests.
 */
export function browserProblem(pw: PwBuild, { now = Date.now() }: { now?: number } = {}): string | null {
  const state = chromiumState(pw);
  if (state.ready || !state.build) return null;
  const { build, browsersDir } = state.build;
  const lock = path.join(browsersDir, DIRLOCK);
  const t = lockTime(lock);
  if (t !== null) {
    const age = Math.max(0, Math.round((now - t) / 1000));
    if (now - t <= STALE_LOCK_MS) return `another Playwright install is running on ${browsersDir} (its lock ${lock} was refreshed ${age} s ago): wait for it to finish, then retry; a second install would only wait on the same lock`;
    return `a stopped install left the lock ${lock} (${age >= 120 ? `${Math.round(age / 60)} min` : `${age} s`} old): run ${INSTALL_BROWSER_COMMAND} (Playwright takes a stale lock over)`;
  }
  const full = path.join(browsersDir, `chromium-${build}`);
  const shell = path.join(browsersDir, `chromium_headless_shell-${build}`);
  const marked = (dir: string) => existsSync(path.join(dir, INSTALL_MARKER));
  const exeMissing = state.executable !== null && !existsSync(state.executable);
  if ((exeMissing && marked(full)) || (!state.headlessShell && marked(shell))) {
    const which = exeMissing && marked(full) ? state.executable : `the headless shell in ${shell}`;
    return `build ${build} is marked installed in ${browsersDir}, but ${which} is missing (another install removed or half-wrote it): run ${INSTALL_BROWSER_COMMAND} --force`;
  }
  let others: number[] = [];
  try {
    others = readdirSync(browsersDir).map((n) => /^chromium-(\d+)$/.exec(n)).filter((m): m is RegExpExecArray => m !== null).map((m) => Number(m[1])).filter((n) => n !== build).sort((a, b) => a - b);
  } catch {
    others = [];
  }
  if (others.length && !existsSync(full)) return `${browsersDir} holds Chromium build${others.length === 1 ? '' : 's'} ${others.join(', ')}, but Playwright ${pw.version ?? ''} launches build ${build}: run ${INSTALL_BROWSER_COMMAND}`.replace('  ', ' ');
  return null;
}

/**
 * The game folder a command run in `cwd` means: inside a PixelRiver project, the nearest folder at or above `cwd` (up
 * to the project root) that has a package.json, else the project root; outside a project, `cwd` itself. A game that
 * sits in a subfolder of its project is found when the command runs in it.
 */
export function gameFolderFor(cwd: string): string {
  const start = path.resolve(cwd);
  const root = nearestProjectRoot(start);
  if (root === null) return start;
  for (let d = start; d !== root && path.dirname(d) !== d; d = path.dirname(d)) {
    if (existsSync(path.join(d, 'package.json'))) return d;
  }
  return root;
}

/** A lock's last refresh as a time, or null when it is gone (released just now). */
function lockTime(lock: string): number | null {
  try {
    return statSync(lock).mtimeMs;
  } catch {
    return null;
  }
}

/** The game's Playwright as a few words: "Playwright 1.65.1 (playwright in <dir>)". */
const named = (pw: Pick<ResolvedPlaywright, 'version' | 'package' | 'dir' | 'from'>) => `Playwright ${pw.version ?? '(version unknown)'} (${pw.package} in ${pw.dir ?? pw.from})`;

/**
 * The folders an install added to the browser folder, each with its size on disk, and their total; `before`: the build's
 * own folders that were there before the install (a stopped install's, or a --force reinstall), with their size after
 * it, which the total leaves out since what the install downloaded into them is unknown.
 */
export type AddedFolders = { dir: string; folders: { name: string; bytes: number }[]; bytes: number; before: { name: string; bytes: number }[] };

export type InstallBrowserResult = {
  game: string; playwright: { package: string; version: string | null; dir: string }; build: number | null; browsersDir: string | null;
  executable: string | null; headlessShell: boolean; already: boolean; installed: boolean; withDeps: boolean; command: string[] | null; durationMs: number;
  added: AddedFolders | null; notes: string[];
};

/**
 * The folders in Playwright's browser folder (not the lock or a hidden one): an empty list while the folder does not
 * exist yet, null when it cannot be read.
 */
function browserFolders(dir: string): string[] | null {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== DIRLOCK && !e.name.startsWith('.')).map((e) => e.name).sort();
  } catch (err) {
    return err instanceof Error && 'code' in err && err.code === 'ENOENT' ? [] : null;
  }
}

/** The bytes of the files under `dir` (links are not followed). */
export function folderBytes(dir: string): number {
  let total = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, e.name);
    if (e.isDirectory()) total += folderBytes(file);
    else if (e.isFile()) total += statSync(file).size;
  }
  return total;
}

/**
 * A size as the install line shows it, in decimal units (1 MB = 1,000,000 bytes; Windows Explorer's "MB" is 1,048,576):
 * "474 MB", "4 MB", "12 KB", "1 B". The unit is chosen after rounding, so 999,600 bytes is "1 MB", never "1000 KB".
 */
export function sizeText(bytes: number): string {
  if (Math.round(bytes / 1e6) >= 1000) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (Math.round(bytes / 1e3) >= 1000) return `${Math.round(bytes / 1e6)} MB`;
  if (bytes >= 1e3) return `${Math.round(bytes / 1e3)} KB`;
  return `${bytes} B`;
}

/**
 * Install the Chromium build the game's own Playwright launches, with that Playwright's own script run by this Node
 * (no shell, no npx). Refused, with what to do, when the folder has no package.json (scaffold and npm install first,
 * or name the subfolder that holds the game) or when the game has no Playwright of its own (a copy next to the CLI or
 * a global one is never used: its build is another version's). Nothing runs when the build (and, from Playwright
 * 1.49, its headless shell) is already there, unless `withDeps` or `force`. A lock on the browser folder that a live
 * install keeps refreshing is waited out up to `waitMs`, then reported; a stale one (no refresh for STALE_LOCK_MS, a
 * stopped install's) is left to Playwright, which takes it over. Playwright is asked not to remove other builds
 * (--no-remove, when its version has it). `resolve`, `run`, `sleep` and `now` are seams for tests (`now` is also
 * the clock a lock's time is read against).
 */
export async function installBrowser({
  dir, env = process.env, withDeps = false, force = false, waitMs = DEFAULT_LOCK_WAIT_MS, timeoutMs = INSTALL_TIMEOUT_MS,
  onLine, resolve = resolvePlaywright, run = runProcess, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), now = () => Date.now(),
}: {
  dir: string; env?: Record<string, string | undefined>; withDeps?: boolean; force?: boolean; waitMs?: number; timeoutMs?: number;
  onLine?: (line: string) => void; resolve?: (...args: Parameters<typeof resolvePlaywright>) => PwInstall | null; run?: typeof runProcess; sleep?: (ms: number) => Promise<void>; now?: () => number;
}): Promise<InstallBrowserResult> {
  const started = now();
  const game = path.resolve(dir);
  if (!existsSync(path.join(game, 'package.json'))) {
    const subs = gameSubfolders(game);
    if (subs.length) {
      const shown = subs.slice(0, 3).map((s) => path.join(game, s)).join(', ');
      throw new CliError(
        `${game} has no package.json, but ${shown} ${subs.length === 1 ? 'holds one' : 'each hold one'}: if the game sits there, run the command in that folder or name it (${INSTALL_BROWSER_COMMAND} ${subs[0]}). ` +
          'Do not scaffold a new game over the one you have.',
        1,
        { error: { code: 'install-browser-no-game', fix: `${INSTALL_BROWSER_COMMAND} <the game's folder>` } },
      );
    }
    throw new CliError(
      `${game} has no package.json yet, so it has no Playwright of its own: scaffold the game first (pixelriver scaffold <engine>) and run npm install there, then ${INSTALL_BROWSER_COMMAND}. ` +
        'Install no browser before that: an install outside the game runs whatever Playwright npx finds, often a global one of another version.',
      1,
      { error: { code: 'install-browser-no-game', fix: `pixelriver scaffold <engine>, npm install, then ${INSTALL_BROWSER_COMMAND}` } },
    );
  }
  const pw = resolve(game, { env, game: true });
  if (!pw || pw.scope !== 'project' || !pw.dir) {
    const other = pw && pw.scope !== 'project'
      ? ` The only Playwright found is ${named(pw)}, ${pw.scope === 'global' ? 'installed globally' : 'next to the PixelRiver CLI'}: ` +
        "installing with it fetches the build that version needs, not the game's, and removes builds it does not use."
      : '';
    throw new CliError(
      `The game in ${game} has no Playwright of its own in its node_modules.${other} In ${game} run npm install (the scaffold's package.json lists playwright) ` +
        `or npm i -D playwright, then ${INSTALL_BROWSER_COMMAND}.`,
      1,
      { error: { code: 'install-browser-no-playwright', fix: `npm i -D playwright, then ${INSTALL_BROWSER_COMMAND}` } },
    );
  }
  const playwright = { package: pw.package, version: pw.version ?? null, dir: pw.dir };
  const cli = playwrightCli(pw.dir);
  if (!cli) throw new CliError(`${named(pw)} has no command-line script (its package.json names no bin file that exists): reinstall it with npm i -D playwright`, 1);

  const state = chromiumState(pw);
  const before = state.executable;
  const found = state.build;
  const browsersDir = found?.browsersDir ?? defaultBrowsersDir(env);
  const build = found?.build ?? null;
  const base = { game, playwright, build, browsersDir, executable: before, withDeps };
  const notes: string[] = [];
  if (state.ready && !withDeps && !force) {
    return { ...base, headlessShell: true, already: true, installed: true, command: null, durationMs: now() - started, added: null, notes };
  }

  // another install (any Playwright on this machine) holds the browser folder while it keeps the lock's time fresh:
  // wait while it does, then say whose it may be; a lock no one refreshes is a stopped install's, which Playwright takes over
  const lock = browsersDir ? path.join(browsersDir, DIRLOCK) : null;
  const fresh = (t: number | null): t is number => t !== null && now() - t <= STALE_LOCK_MS;
  let last = lock ? lockTime(lock) : null;
  if (lock && fresh(last)) {
    onLine?.(`Another Playwright install holds ${lock} (refreshed ${Math.max(0, Math.round((now() - last) / 1000))} s ago): waiting up to ${Math.round(waitMs / 1000)} s for it to finish.`);
    const until = now() + waitMs;
    while (fresh(last) && now() < until) {
      await sleep(Math.min(2000, Math.max(1, until - now())));
      last = lockTime(lock);
    }
    if (fresh(last)) {
      throw new CliError(
        `Another Playwright install holds ${lock}: it is still being refreshed (last at ${new Date(last).toISOString()}), so that install still runs, ` +
          `and it did not finish in ${Math.round(waitMs / 1000)} s. It may be a global Playwright's install started earlier (look for a node process running ` +
          `playwright's cli.js install). Let it finish, or stop it, then run ${INSTALL_BROWSER_COMMAND} again: a lock no one refreshes is taken over within ` +
          'seconds. Remove the folder by hand only as a last resort. Do not point ' +
          'PLAYWRIGHT_BROWSERS_PATH at a private folder to get around it.',
        1,
        { error: { code: 'install-browser-locked', lock, refreshedAt: new Date(last).toISOString() } },
      );
    }
  }
  if (lock && last !== null) {
    const note = `A lock left by a stopped install was found (${lock}, last refreshed ${new Date(last).toISOString()}): Playwright takes it over.`;
    notes.push(note);
    onLine?.(note);
  }

  // --no-remove keeps the builds other games' Playwright versions use (older versions have no such option)
  const help = await run({ cmd: process.execPath, args: [cli, 'install', '--help'], cwd: game, env, timeoutMs: 60_000 });
  const keep = /--no-remove\b/.test(help.stdout) ? ['--no-remove'] : [];
  const args = [cli, 'install', ...(withDeps ? ['--with-deps'] : []), ...(force ? ['--force'] : []), ...keep, 'chromium'];
  // no garbage collection of other builds: an install in the shared folder never removes another game's build
  const installEnv = { ...env, PLAYWRIGHT_SKIP_BROWSER_GC: '1' };
  // the browser folder's folders before the install: the ones it adds are measured after it (the download's size)
  const foldersBefore = browsersDir ? browserFolders(browsersDir) : null;
  const r = await run({ cmd: process.execPath, args, cwd: game, env: installEnv, timeoutMs, onLine });
  const tail = (s: string) => s.split(/\r?\n/).map((l) => l.replace(/[─-╿]/g, '').trim()).filter(Boolean).slice(-4).join(' | ');
  if (r.timedOut) {
    throw new CliError(`${named(pw)}'s install did not finish in ${Math.round(timeoutMs / 60_000)} min and was stopped. Its last output: ${tail(r.stdout + '\n' + r.stderr) || 'none'}`, 1, { error: { code: 'install-browser-timeout' } });
  }
  if (r.code !== 0) {
    throw new CliError(`${named(pw)}'s install failed (exit ${r.code ?? r.error ?? r.signal}): ${tail(r.stderr) || tail(r.stdout) || 'no output'}`, 1, { error: { code: 'install-browser-failed' } });
  }
  const done = chromiumState(pw);
  const after = done.executable;
  if (!after || !existsSync(after)) {
    throw new CliError(`${named(pw)}'s install ended without error, but its Chromium is still missing${after ? ` (${after})` : ''}: run ${INSTALL_BROWSER_COMMAND} --force`, 1, { error: { code: 'install-browser-missing' } });
  }
  const dirAfter = done.build?.browsersDir ?? browsersDir;
  const buildAfter = done.build?.build ?? build;
  const added = addedFolders({ dir: browsersDir, dirAfter, before: foldersBefore, build: buildAfter }, notes);
  return {
    ...base, executable: after, build: buildAfter, browsersDir: dirAfter, headlessShell: done.headlessShell,
    already: false, installed: true, command: [process.execPath, ...args], durationMs: now() - started, added, notes,
  };
}

/**
 * The folders the install added to `dir` (those not in `before`), each measured, and the build's own folders that were
 * there before it, measured but left out of the total; or null with a note saying why the download was not measured:
 * the browser folder was unknown, Playwright installed into another folder than the one it named before the install,
 * the folder could not be read before or after it, or a folder could not be read.
 */
function addedFolders({ dir, dirAfter, before, build }: { dir: string | null; dirAfter: string | null; before: string[] | null; build: number | null }, notes: string[]): AddedFolders | null {
  const unmeasured = (why: string) => {
    notes.push(`the download's size was not measured: ${why}`);
    return null;
  };
  if (!dir) return unmeasured("Playwright's browser folder was not known before the install");
  if (dirAfter !== dir) return unmeasured(`Playwright installed into ${dirAfter ?? 'a folder it does not name'}, not ${dir}, the folder it named before the install`);
  if (!before) return unmeasured(`${dir} could not be read before the install`);
  const after = browserFolders(dir);
  if (!after) return unmeasured(`${dir} could not be read after the install`);
  const own = build !== null ? [`chromium-${build}`, `chromium_headless_shell-${build}`] : [];
  try {
    const measured = (name: string) => ({ name, bytes: folderBytes(path.join(dir, name)) });
    const folders = after.filter((name) => !before.includes(name)).map(measured);
    return { dir, folders, bytes: folders.reduce((n, f) => n + f.bytes, 0), before: own.filter((name) => before.includes(name) && after.includes(name)).map(measured) };
  } catch (err) {
    notes.push(`the download's size was not measured: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/** The subfolders (one level down, not node_modules or hidden ones) that hold a package.json: where a game may sit. */
export function gameSubfolders(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name !== 'node_modules' && !e.name.startsWith('.') && existsSync(path.join(dir, e.name, 'package.json')))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

/** The text form of an installBrowser result: what was installed and, after a download, each folder it added and its size. */
export function installBrowserText(r: InstallBrowserResult): string {
  const who = `Playwright ${r.playwright.version ?? '(version unknown)'} (the game's own: ${r.playwright.dir})`;
  const build = r.build !== null ? `Chromium build ${r.build}` : 'its Chromium';
  const lines = [r.already ? `${who}: ${build} is already installed, nothing to do.` : `${who}: installed ${build}${r.withDeps ? ' and the system libraries it needs' : ''}.`];
  if (r.executable) lines.push(`  browser: ${r.executable}`);
  if (r.added?.folders.length) {
    lines.push(`  added to ${r.added.dir}:`);
    for (const f of r.added.folders) lines.push(`    ${f.name}: ${sizeText(f.bytes)}`);
    lines.push(`    total: ${sizeText(r.added.bytes)}`);
  } else if (r.added) lines.push(`  added to ${r.added.dir}: no new folder`);
  if (r.added?.before.length) {
    const was = r.added.before.map((f) => `${f.name} (${sizeText(f.bytes)} now)`).join(', ');
    lines.push(`  there before this install, so what it downloaded into ${r.added.before.length === 1 ? 'it is' : 'them is'} not in the total: ${was}`);
  }
  for (const n of r.notes) lines.push(`  note: ${n}`);
  if (!r.headlessShell) lines.push(`  note: no chromium_headless_shell-${r.build ?? '<build>'} next to it; headless runs may still fail: run ${INSTALL_BROWSER_COMMAND} --force`);
  return lines.join('\n');
}
