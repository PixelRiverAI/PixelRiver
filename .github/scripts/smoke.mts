// The smoke test of this repository (.github/workflows/install-smoke.yml runs it on Linux, macOS and Windows with
// Node 24 and Node 26): the plugin as a user gets it parses, starts and says the version its manifests carry.
//   1. every manifest, marketplace file and hook file is JSON, and every version one of them names is the plugin's
//   2. `pixelriver --version` prints that version
//   3. `pixelriver capabilities` exits 0
//   4. on Linux and macOS the launcher plugin/bin/pixelriver is executable and prints the version too
// It reads nothing outside this checkout and a temporary folder, uses no network and needs no key.
// Usage: node .github/scripts/smoke.mts
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const CLI = path.join(ROOT, 'plugin', 'cli', 'pixelriver.mjs');
const problems: string[] = [];

/** The JSON files a host reads to find and load the plugin: the marketplace files and the plugin's manifests and hooks. */
function manifestFiles(): string[] {
  const out: string[] = [];
  const jsonIn = (dir: string, deep: boolean): void => {
    if (!fs.existsSync(path.join(ROOT, dir))) return;
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isFile() && e.name.endsWith('.json')) out.push(rel);
      else if (e.isDirectory() && deep) jsonIn(rel, true);
    }
  };
  for (const dir of ['.claude-plugin', '.agents', '.github/plugin']) jsonIn(dir, true);
  jsonIn('plugin', false);
  for (const e of fs.readdirSync(path.join(ROOT, 'plugin'), { withFileTypes: true })) if (e.isDirectory() && e.name.startsWith('.')) jsonIn(`plugin/${e.name}`, true);
  for (const dir of ['plugin/hooks', 'plugin/monitors']) jsonIn(dir, false);
  return out.sort();
}

/** The versions a parsed manifest or marketplace file names: its own `version`, and each plugin entry's. */
function versionsIn(data: unknown): string[] {
  if (typeof data !== 'object' || data === null) return [];
  const out: string[] = [];
  if ('version' in data && typeof data.version === 'string') out.push(data.version);
  if ('plugins' in data && Array.isArray(data.plugins)) {
    for (const p of data.plugins) if (typeof p === 'object' && p !== null && 'version' in p && typeof p.version === 'string') out.push(p.version);
  }
  return out;
}

const parsed = new Map<string, unknown>();
for (const rel of manifestFiles()) {
  try {
    parsed.set(rel, JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')));
  } catch (err) {
    problems.push(`${rel}: does not parse (${err instanceof Error ? err.message : String(err)})`);
  }
}
const SOURCE = 'plugin/.claude-plugin/plugin.json';
const version = versionsIn(parsed.get(SOURCE))[0];
if (!version) problems.push(`${SOURCE}: no version`);
for (const [rel, data] of parsed) {
  if (!rel.endsWith('plugin.json') && !rel.endsWith('marketplace.json')) continue;
  for (const v of versionsIn(data)) if (v !== version) problems.push(`${rel}: version ${v}, but ${SOURCE} says ${version}`);
}
console.log(`manifests: ${parsed.size} parse, version ${version}`);

// a home of its own, so the run neither reads nor writes the account's PixelRiver folder, and no other installed copy answers
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pixelriver-smoke-'));
const env = { ...process.env, PIXELRIVER_HOME: home, PIXELRIVER_NO_HANDOFF: '1' };
/** Run a program and return what it printed, or null (and a problem) when it fails. */
function run(what: string, file: string, args: string[]): string | null {
  try {
    return execFileSync(file, args, { cwd: home, env, encoding: 'utf8', shell: false, timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (err) {
    problems.push(`${what}: failed (${err instanceof Error ? err.message.split('\n')[0] : String(err)})`);
    return null;
  }
}
try {
  const said = run('pixelriver --version', process.execPath, [CLI, '--version']);
  if (said !== null && said !== version) problems.push(`pixelriver --version printed "${said}", the manifests say ${version}`);
  if (run('pixelriver capabilities', process.execPath, [CLI, 'capabilities']) !== null) console.log('pixelriver capabilities: exit 0');
  if (process.platform !== 'win32') {
    const launcher = path.join(ROOT, 'plugin', 'bin', 'pixelriver');
    try {
      fs.accessSync(launcher, fs.constants.X_OK);
      const viaLauncher = run('plugin/bin/pixelriver --version', launcher, ['--version']);
      if (viaLauncher !== null && viaLauncher !== version) problems.push(`plugin/bin/pixelriver --version printed "${viaLauncher}", the manifests say ${version}`);
    } catch {
      problems.push('plugin/bin/pixelriver is not executable');
    }
  }
} finally {
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 });
}

if (problems.length) {
  console.error(`smoke test failed:\n${problems.join('\n')}`);
  process.exitCode = 1;
} else {
  console.log(`smoke test passed: PixelRiver ${version} on ${process.platform}`);
}
