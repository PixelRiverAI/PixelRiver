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

/** MIN_NODE as people write it: "24", or "24.3" for a minor floor. */
const MIN_TEXT = MIN_NODE[1] ? MIN_NODE.join('.') : String(MIN_NODE[0]);
/** What only the owner can do about a Node that is too old. */
const NODE_FIX = `install Node ${MIN_TEXT} or newer from https://nodejs.org, make it the first node on PATH and start a new session`;

/**
 * What a Node that is too old is told (one sentence with no full stop).
 * @param {string} version
 * @param {string} execPath
 */
const tooOld = (version, execPath) => `Node ${version} at ${execPath} is too old: PixelRiver needs Node ${MIN_TEXT} or newer`;

/**
 * What an import on a Node that is too old throws (the stable launcher prints it on one line): the error and its fix.
 * @param {string} version
 * @param {string} execPath
 */
export const oldNodeImportError = (version, execPath) => `pixelriver: ${tooOld(version, execPath)}; owner: ${NODE_FIX}`;

/**
 * What a direct run on a Node that is too old prints, and how it exits. A hook answers only SessionStart (any host's
 * spelling): one JSON line in the host's shape (`--host copilot`: Copilot's `additionalContext`; else Claude Code's and
 * Codex's `hookSpecificOutput` plus `systemMessage`, which the user sees) that tells the agent to say so and stop, since
 * the host shows a hook's stderr to nobody. It speaks in every folder (no project is looked up on this Node). Any other
 * hook prints nothing and exits 0 (it runs on every tool call); any other command fails with the error and an `owner:` line.
 * @param {string[]} argv the arguments after the script
 * @param {{ version: string, execPath: string }} node
 * @returns {{ stdout: string, stderr: string, exitCode: number }}
 */
export function oldNodeAnswer(argv, { version, execPath }) {
  if (argv[0] !== 'hook') return { stdout: '', stderr: `pixelriver: error: ${tooOld(version, execPath)}\nowner: ${NODE_FIX}\n`, exitCode: 1 };
  if (String(argv[1]).toLowerCase() !== 'sessionstart') return { stdout: '', stderr: '', exitCode: 0 };
  const why = `PixelRiver cannot run: Node ${version} at ${execPath} is older than ${MIN_TEXT}, which its hooks and CLI need.`;
  const context = `${why} Tell the user and stop any PixelRiver work until they ${NODE_FIX}.`;
  const hostAt = argv.findIndex((a) => a === '--host' || a.startsWith('--host='));
  const host = hostAt < 0 ? '' : argv[hostAt].startsWith('--host=') ? argv[hostAt].slice(7) : argv[hostAt + 1];
  const out = host === 'copilot'
    ? { additionalContext: context }
    : { systemMessage: `${why} To use it, ${NODE_FIX}.`, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context } };
  return { stdout: `${JSON.stringify(out)}\n`, stderr: '', exitCode: 0 };
}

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
if (!supported && !direct) throw new Error(oldNodeImportError(process.versions.node, process.execPath));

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
    // a session's start says it to the user and the agent (the host shows a hook's stderr to nobody); every other hook
    // ends cleanly, so a host shows no hook error on each tool call; any other command fails with the error
    const answer = oldNodeAnswer(process.argv.slice(2), { version: process.versions.node, execPath: process.execPath });
    process.stdout.write(answer.stdout);
    process.stderr.write(answer.stderr);
    process.exitCode = answer.exitCode;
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
