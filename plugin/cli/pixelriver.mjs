#!/usr/bin/env node
// @ts-check
// PixelRiver CLI entry point. Plain JavaScript on purpose, the one file under cli/ outside vendor/ that is: it checks the
// Node version in syntax any Node can parse, and only then loads the CLI itself (main.mts, TypeScript that Node runs by
// stripping its types). A Node too old for PixelRiver gets one clear sentence instead of an "Unknown file extension"
// error, and every path hosts and users hold (hooks, the bin launchers, the stable launcher
// `$PIXELRIVER_HOME/bin/pixelriver.mjs`, MCP server registrations, docs) keeps naming this file.
// Zero runtime dependencies (js-yaml is vendored).
import { realpathSync } from 'node:fs';
// a namespace, not `{ enableCompileCache }`: a named import of an export an old Node lacks (Node 20 has none) fails the
// whole file at link time, before the version check below could say anything
import * as nodeModule from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** This file: what the stable launcher imports and the hooks run. */
const CLI_FILE = fileURLToPath(import.meta.url);

/** The oldest Node the CLI runs on, [major, minor]: the one the tests run on and package.json `engines` names. */
const MIN_NODE = Object.freeze([24, 0]);

/**
 * Whether Node `version` ("24.22.3", as process.versions.node) is MIN_NODE or newer.
 * @param {string} version
 * @returns {boolean}
 */
export function nodeSupported(version) {
  const [major, minor] = String(version).split('.').map(Number);
  return major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1]);
}

/**
 * What a Node that is too old is told.
 * @param {string} version
 */
const tooOld = (version) => `pixelriver: Node ${version} is too old: PixelRiver needs Node ${MIN_NODE.join('.')} or newer. Install a current Node from https://nodejs.org and run again.`;

/**
 * Whether this file is the script Node was started with: compared by real path, so a start through a symbolic link or
 * junction (a linked plugin folder, macOS /tmp -> /private/tmp) runs the CLI too. Where the real path cannot be read
 * (some RAM disks and virtual drives), the paths are compared as given.
 * @param {string|undefined} [script] the script Node was started with
 * @param {(p: string) => string} [realpath]
 * @returns {boolean}
 */
export function invokedDirectly(script = process.argv[1], realpath = realpathSync.native) {
  if (!script) return false;
  try {
    return realpath(path.resolve(script)) === realpath(CLI_FILE);
  } catch {
    return pathToFileURL(path.resolve(script)).href === import.meta.url;
  }
}

const supported = nodeSupported(process.versions.node);
const direct = invokedDirectly();

// Imported on a Node that is too old (an older PixelRiver session handing a command to this newer one, or the stable
// launcher): fail the import with the sentence, so the older session runs the command itself and anything else says why.
if (!supported && !direct) throw new Error(tooOld(process.versions.node));

// The CLI starts on every hook (each tool call) and every status-line refresh, and Node strips the types of each .mts
// it loads: Node's compile cache (its own folder under the OS temp folder) keeps the result between runs, so a start
// costs about what it did when the CLI was JavaScript. NODE_DISABLE_COMPILE_CACHE=1 turns it off, as for any Node program.
if (supported) nodeModule.enableCompileCache();

/**
 * A hook run as hosts start it (`node pixelriver.mjs hook <Event>`, on every tool call): it loads only what the hook
 * needs (lib/hook-entry.mts), not main.mts with the command table and the help index, so it starts in about half the
 * time on a busy machine. Asked for help or JSON, it goes through main.mts like any command.
 */
const hookRun = supported && direct && process.argv[2] === 'hook' && !process.argv.slice(3).some((a) => /^(?:-h|--help|--json)(?:=|$)/.test(a));

/** The CLI itself; not loaded on a Node that is too old (that only happens on a direct run, which stops below), nor for a hook run. */
const cli = supported && !hookRun ? await import('./main.mts') : undefined;

// What importers call (tests, an older session's handoff, the stable launcher). Past the throw above an importer always
// has a supported Node, so these are set whenever anything can import them.
export const main = /** @type {typeof import('./main.mts').main} */ (cli?.main);
export const helpText = /** @type {typeof import('./main.mts').helpText} */ (cli?.helpText);
export const commandHelpText = /** @type {typeof import('./main.mts').commandHelpText} */ (cli?.commandHelpText);
export const reportError = /** @type {typeof import('./main.mts').reportError} */ (cli?.reportError);

if (hookRun) {
  import('./lib/hook-entry.mts').then((entry) => entry.hookMain(process.argv.slice(2))).then(
    (code) => {
      process.exitCode = code;
    },
    () => {
      process.exitCode = 0; // a hook never breaks a session
    },
  );
} else if (direct) {
  if (!cli) {
    // a hook runs on every tool call: it says why on stderr and ends cleanly, so a host shows no hook error each time;
    // any other command fails with the sentence, which is what the agent sees the first time a skill runs the CLI
    process.stderr.write(`${tooOld(process.versions.node)}\n`);
    process.exitCode = process.argv[2] === 'hook' ? 0 : 1;
  } else {
    cli.main(process.argv.slice(2)).then(
      (code) => {
        process.exitCode = code;
      },
      (err) => {
        process.stderr.write(`pixelriver: fatal: ${err?.stack || err}\n`);
        process.exitCode = 1;
      },
    );
  }
}
