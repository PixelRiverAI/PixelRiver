// Optional peer: find Playwright in the game project, then next to the CLI, then the global npm root.
//
// Each place is a node_modules folder looked in directly, never Node's own walk up through the parent folders: that
// walk reached a playwright, @playwright/test or playwright-core planted in a folder above (C:\node_modules) and ran
// its code. The project part is the game project only: a PixelRiver project (the nearest folder at or above the given one
// that holds pixelriver/project.json; a drive or filesystem root never counts, since anyone may create folders there), or,
// for a game folder playtest and the kit commands are pointed at, that folder (never a drive or filesystem root either).
// Outside a project the current folder is not looked in at all. Next to the CLI means up to the folder that holds the
// plugin (a development checkout keeps its node_modules there); the global roots are each looked in as they are.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { foldCase } from './paths.mts';
import { npmCommand, spawnEnv } from './proc.mts';
import { nearestProjectRoot } from './project.mts';
import type { BrowserType } from 'playwright';

const PACKAGES = ['playwright', '@playwright/test', 'playwright-core'];
const CLI_DIR = path.dirname(fileURLToPath(import.meta.url));
/** The folder that holds the plugin (plugin/cli/lib → three up): the CLI's own lookup stops there. */
const PLUGIN_HOLDER = path.resolve(CLI_DIR, '..', '..', '..');

function globalRoots(env = process.env) {
  const roots = [];
  const nodeDir = path.dirname(process.execPath);
  if (env.npm_config_prefix) {
    roots.push(process.platform === 'win32' ? path.join(env.npm_config_prefix, 'node_modules') : path.join(env.npm_config_prefix, 'lib', 'node_modules'));
  }
  if (process.platform === 'win32') {
    if (env.APPDATA) roots.push(path.join(env.APPDATA, 'npm', 'node_modules'));
    roots.push(path.join(nodeDir, 'node_modules'));
  } else {
    roots.push(path.join(nodeDir, '..', 'lib', 'node_modules'));
  }
  return roots.map((r) => path.resolve(r)).filter((r) => existsSync(r));
}

/**
 * `npm root -g`, or null. npm runs as npmCommand gives it (process.execPath + npm-cli.js when that is found, else
 * cmd.exe by absolute path on Windows), from the temp folder: never from the user's current folder, where cmd.exe would
 * look a bare `npm` up first. A cmd.exe child also gets NoDefaultCurrentDirectoryInExePath=1 (spawnEnv).
 * `spawnSync`, `npm`, `cwd` and `platform` are seams for tests.
 */
export function npmRootGlobal(env: Record<string, string | undefined> = process.env, { spawnSync: run = spawnSync, npm = npmCommand(env), cwd = os.tmpdir(), platform = process.platform } = {}): string | null {
  const r = run(npm.cmd, [...npm.args, 'root', '-g'], { cwd, env: spawnEnv(npm.cmd, env, platform), encoding: 'utf8', shell: false, windowsHide: true, timeout: 15000 });
  const out = String(r?.stdout ?? '').trim().split(/\r?\n/).pop();
  return out && existsSync(out) ? out : null;
}

/**
 * `<d>/node_modules` for `start` and each folder above it, up to and including `top` (`start` is inside `top`), never a
 * drive or filesystem root's (anyone may create folders there: a plugin installed right under C:\ stops below it).
 */
export function nodeModulesUpTo(start: string, top: string) {
  const out: string[] = [];
  let d = start;
  for (;;) {
    if (path.dirname(d) === d) return out;
    out.push(path.join(d, 'node_modules'));
    if (d === top) return out;
    const parent = path.dirname(d);
    if (parent === d) return out;
    d = parent;
  }
}

/**
 * The node_modules folders Playwright is looked for in, in order. `project`: from `fromDir` (a file means its folder) up
 * to its PixelRiver project root; with `game` (the folder is the game a command was pointed at) up to that folder itself when
 * it is in no PixelRiver project and is not a drive or filesystem root (the kit commands name findProjectRoot(cwd), which is
 * C:\ itself when C:\pixelriver\project.json was planted); empty outside a project. `cli`: from the CLI's folder up to the
 * folder holding the plugin. `global`: the npm global roots this Node knows of (`npm root -g` is asked only when none
 * of these has Playwright).
 * `exists` is a seam for tests.
 */
export function playwrightSearchDirs(fromDir: string, { env = process.env, game = false, exists = existsSync }: { env?: Record<string, string | undefined>; game?: boolean; exists?: (p: string) => boolean } = {}): { project: string[]; cli: string[]; global: string[] } {
  let project: string[] = [];
  if (fromDir) {
    let start = path.resolve(fromDir);
    try {
      if (statSync(start).isFile()) start = path.dirname(start);
    } catch {
      // a folder that is not there yet: looked at as given
    }
    const fsRoot = path.dirname(start) === start;
    // code is loaded from this folder: the nearest project below the filesystem root (never the start folder as a guess)
    const root = nearestProjectRoot(start, exists) ?? (game && !fsRoot ? start : null);
    if (root) project = nodeModulesUpTo(start, root);
  }
  return { project, cli: nodeModulesUpTo(CLI_DIR, PLUGIN_HOLDER), global: globalRoots(env) };
}

/**
 * Is `child` inside `parent` (both real paths)? Compared without case where the file system ignores it (paths.mts
 * foldCase: Windows and macOS). `platform` is a seam for tests.
 */
export function isInside(child: string, parent: string, platform = process.platform) {
  const rel = path.relative(foldCase(parent, platform), foldCase(child, platform));
  return Boolean(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/** Where a Playwright was found: the game project's node_modules, next to the CLI, or an npm global root. */
export type PlaywrightScope = 'project' | 'cli' | 'global';
/**
 * A loaded Playwright: its chromium (the two members PixelRiver calls), the folder of what Node resolved (`from`) and
 * the package name; resolvePlaywright also sets the package folder, its version and where it was found (test stand-ins
 * may leave them out).
 */
export type ResolvedPlaywright = { chromium: Pick<BrowserType, 'launch' | 'executablePath'>; from: string; package: string; dir?: string; version?: string | null; scope?: PlaywrightScope };

/** The `version` in `<dir>/package.json`, or null when it cannot be read. */
export function packageVersion(dir: string): string | null {
  try {
    const pkg: unknown = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
    return pkg && typeof pkg === 'object' && 'version' in pkg && typeof pkg.version === 'string' ? pkg.version : null;
  } catch {
    return null;
  }
}

/** The package's command-line script (its package.json `bin`, the first one when there are several), or null. */
export function playwrightCli(dir: string): string | null {
  try {
    const pkg: unknown = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
    if (!pkg || typeof pkg !== 'object' || !('bin' in pkg)) return null;
    const bin: unknown = pkg.bin;
    const rel = typeof bin === 'string' ? bin : bin && typeof bin === 'object' ? Object.values(bin).find((v): v is string => typeof v === 'string') : undefined;
    if (!rel) return null;
    const file = path.join(dir, rel);
    return existsSync(file) ? file : null;
  } catch {
    return null;
  }
}

/**
 * Load a Playwright package that sits in `nodeModules` itself. The package must be there before anything is resolved,
 * and what Node resolves (its exports or main) must be inside that package's folder before it is loaded: Node walks
 * up to the folders above when a package does not resolve, and nothing from there is ever loaded.
 */
function tryIn(nodeModules: string, scope: PlaywrightScope): ResolvedPlaywright | null {
  const req = createRequire(path.join(nodeModules, '..', '__pixelriver__.js'));
  for (const pkg of PACKAGES) {
    const dir = path.join(nodeModules, pkg);
    if (!existsSync(path.join(dir, 'package.json'))) continue;
    try {
      const entry = req.resolve(pkg);
      if (!isInside(realpathSync(entry), realpathSync(dir))) continue;
      const mod = req(entry);
      // the package's API is not validated beyond the chromium truthiness check below
      if (mod?.chromium) return { chromium: mod.chromium, from: path.dirname(entry), package: pkg, dir, version: packageVersion(dir), scope };
    } catch {
      // try next
    }
  }
  return null;
}

/**
 * @param [fromDir] the game folder (`game: true`), or the current folder (looked in only inside a PixelRiver project)
 */
export function resolvePlaywright(fromDir: string, { env = process.env, game = false }: { env?: Record<string, string | undefined>; game?: boolean } = {}): ResolvedPlaywright | null {
  const dirs = playwrightSearchDirs(fromDir, { env, game });
  const seen = new Set<string>();
  const places: Array<[string, PlaywrightScope]> = [
    ...dirs.project.map((d): [string, PlaywrightScope] => [d, 'project']),
    ...dirs.cli.map((d): [string, PlaywrightScope] => [d, 'cli']),
    ...dirs.global.map((d): [string, PlaywrightScope] => [d, 'global']),
  ];
  for (const [d, scope] of places) {
    if (seen.has(d)) continue;
    seen.add(d);
    const hit = tryIn(d, scope);
    if (hit) return hit;
  }
  const npmRoot = npmRootGlobal(env);
  return npmRoot && !seen.has(path.resolve(npmRoot)) ? tryIn(path.resolve(npmRoot), 'global') : null;
}

/**
 * The one command that installs Chromium. It runs the game's own Playwright, never a copy `npx` may find elsewhere (a
 * global one of another version), so the build is the one the game's Playwright launches (browser-install.mts).
 */
export const INSTALL_BROWSER_COMMAND = 'pixelriver playtest install-browser';
/** The two install commands, run one after the other in the game folder (no `&&`: Windows PowerShell 5.1 rejects it). */
export const PLAYWRIGHT_INSTALL_STEPS = `npm i -D playwright, then ${INSTALL_BROWSER_COMMAND}`;
export const PLAYWRIGHT_INSTALL_HINT = `Playwright is not installed. In the game folder run: ${PLAYWRIGHT_INSTALL_STEPS}`;
/** A launch that found no Chromium build for the Playwright it used (playtest.mts launchError). */
export const CHROMIUM_MISSING = `Chromium for Playwright is not installed. In the game folder run: ${INSTALL_BROWSER_COMMAND}`;
/**
 * A Playwright installed on purpose outside any game: the global copy's own `playwright` command installs the build
 * that copy needs (`npx playwright` run inside a folder may pick another copy).
 */
export const GLOBAL_PLAYWRIGHT_STEPS = "npm i -g playwright, then playwright install chromium (the global copy's own command, not npx)";

/**
 * What to say when the Playwright `pw` launched no Chromium because its build is not installed, run for the folder
 * `dir` (a game when it, or the PixelRiver project holding it, has a package.json). The game's own Playwright (or one
 * of unknown origin): CHROMIUM_MISSING. A global one or the one next to the CLI, in a game: the game has no Playwright of
 * its own, so install that first. Outside a game: that copy's own command, never one run in the game folder.
 * `exists` is a seam for tests.
 */
export function chromiumMissing(pw: Pick<ResolvedPlaywright, 'scope' | 'dir'> | null | undefined, dir: string | null | undefined, { exists = existsSync, serverReady = false }: { exists?: (p: string) => boolean; serverReady?: boolean } = {}): string {
  const scope = pw?.scope;
  if (!scope || scope === 'project') return CHROMIUM_MISSING;
  const whose = `${scope === 'global' ? 'a global Playwright' : 'the Playwright next to the PixelRiver CLI'}${pw.dir ? ` (${pw.dir})` : ''}`;
  if (dir && isGameFolder(dir, exists)) {
    return `Chromium for Playwright is not installed, and the Playwright used was ${whose}, not the game's own. In the game folder run: ${PLAYWRIGHT_INSTALL_STEPS} (npm install is enough when package.json lists playwright)`;
  }
  const cli = scope === 'cli' && pw.dir ? playwrightCli(pw.dir) : null;
  const own = scope === 'global' ? "playwright install chromium (the global copy's own command, not npx)" : cli ? `node "${cli}" install chromium` : 'its own install command';
  if (serverReady) {
    return `Chromium unavailable to ${whose}. Check this session's browser access and PLAYWRIGHT_BROWSERS_PATH, then retry the same command. If the browser is missing, install it with ${own}.`;
  }
  return (
    `Chromium for Playwright is not installed for ${whose}, used here because this folder holds no game. Run the command from the game's folder, ` +
    `or install that copy's build with ${own}. Before a game is scaffolded, install no Playwright or browser in its folder.`
  );
}

/** Does `dir`, or the PixelRiver project holding it, have a package.json (a game, or the start of one)? */
export function isGameFolder(dir: string, exists: (p: string) => boolean = existsSync): boolean {
  const abs = path.resolve(dir);
  if (exists(path.join(abs, 'package.json'))) return true;
  const root = nearestProjectRoot(abs, exists);
  return root !== null && exists(path.join(root, 'package.json'));
}

/**
 * What to say when no Playwright was found for `fromDir` looked up as a plain current folder (playtest of a URL). When
 * that folder is in no PixelRiver project and its own node_modules holds a Playwright package, that package was not looked in
 * (it is only checked for here, never loaded): say why and what to do instead of "not installed". Otherwise the install
 * steps. A parent folder's node_modules is never named. `exists` is a seam for tests.
 */
export function playwrightMissingHint(fromDir: string, { exists = existsSync }: { exists?: (p: string) => boolean } = {}): string {
  if (!fromDir) return PLAYWRIGHT_INSTALL_HINT;
  const dir = path.resolve(fromDir);
  if (nearestProjectRoot(dir, exists)) return PLAYWRIGHT_INSTALL_HINT;
  if (!PACKAGES.some((pkg) => exists(path.join(dir, 'node_modules', pkg, 'package.json')))) return PLAYWRIGHT_INSTALL_HINT;
  return (
    `Playwright in ${path.join(dir, 'node_modules')} was not used: for a URL, playtest uses the current folder's Playwright only ` +
    'inside a PixelRiver project (a folder with pixelriver/project.json). Give the game folder as the target instead (pixelriver playtest . serves it), ' +
    `or install Playwright globally: ${GLOBAL_PLAYWRIGHT_STEPS}`
  );
}
