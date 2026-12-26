// `pixelriver services connect|disconnect`: register a provider's MCP server with Claude Code and/or Codex
// by building the HOST'S OWN commands (`claude mcp add`, `codex mcp add`, …). PixelRiver writes no host config itself.
// Without --apply the commands are only printed (and the agent asks the user before applying); with --apply each
// runs once, in order, with a timeout and redacted output, and the first failure stops the rest.
//
// Rules enforced here, whatever the card or the caller says:
//   - only trusted cards (shipped or approved by the user) are connected or disconnected;
//   - no key value ever reaches an argv or a host config: a keyed stdio server is wrapped as
//     `node <launcher> run --with <credential> -- <command…>` (the broker injects the key at start), and a hosted
//     server that wants an API-key header is refused (use `pixelriver http`); the credential must belong to the card;
//   - a card's `mcp.env` holds non-secret settings only (cards.mts mcpEnvProblems); they go AFTER the server name
//     (`claude mcp add … <name> -e K=V -- cmd`: Claude's variadic -e would otherwise swallow the name);
//   - the registered `node` is this Node's absolute path on Windows (a host starting the server from a project
//     folder could otherwise pick up a planted node.exe);
//   - the host CLIs are looked up on PATH only, skipping directories inside the project (a cloned repo could plant
//     a `claude` there), run as absolute paths with shell:false (an npm `.cmd` shim runs its JS under node);
//   - the commands' output has its control characters removed, THEN is redacted, THEN is shortened.
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { errorCode, isRecord } from '../guards.mts';
import { hostWritesOff, noHostWritesNote, refuseHostWrites } from '../host-writes.mts';
import { CliError } from '../output.mts';
import { CLI_ROOT, getVersion } from '../paths.mts';
import { ID_RE, MCP_AUTHS, MCP_BAD_CHAR_RE, MCP_NAME_RE, MCP_RESERVED_NAMES, MCP_TRANSPORTS, SECRET_ENV_NAME_RE, isLoopbackUrl, mcpEnvProblems } from './cards.mts';
import { credentialForProvider, readCredentials } from './credentials.mts';
import { pathLookup, untrustedRoots } from './detect.mts';
import { isAbsoluteFor } from './pathutil.mts';
import { claudeConfigPath, codexConfigPath, readClaudeMcp } from './hostconfig.mts';
import type { ClaudeServer } from './hostconfig.mts';
import { homePaths } from './home.mts';
import { defaultRun } from './keystore.mts';
import { ensureLauncher } from './launcher.mts';
import { visibleText } from './pages.mts';
import { makeRedactor } from './redact.mts';
import { RELAY_WHERE, approveRelay, keysAddRelay, relayOr } from './relay.mts';
import { programFor } from './run.mts';

/** The special id that registers PixelRiver's own gateway MCP server (Claude Code only; Codex gets it from the plugin). */
export const GATEWAY_ID = 'pixelriver-gateway';
/** What the gateway is called in the host config (no card may take it: see MCP_RESERVED_NAMES). */
export const GATEWAY_NAME = 'pixelriver';
/** A frozen list of words whose `includes` takes any value (Array.prototype.includes answers false for anything else). */
type WordList<T extends string> = readonly T[] & { includes(value: unknown): boolean };
export const HOSTS: WordList<'claude' | 'codex'> = Object.freeze(['claude', 'codex']);
export const SCOPES: WordList<'local' | 'project' | 'user'> = Object.freeze(['local', 'project', 'user']);
/** How long one host command may run before it is killed. */
export const CONNECT_TIMEOUT_MS = 60_000;
/** Longest stdout/stderr text kept per command in the result. */
const MAX_OUTPUT = 4000;

const HOST_LABEL: Readonly<Record<string, string>> = Object.freeze({ claude: 'Claude Code', codex: 'Codex' });
const INSTALL_HINT: Readonly<Record<string, string>> = Object.freeze({
  claude: 'install Claude Code (https://claude.com/claude-code), then run this again',
  codex: 'ask the user whether they want to install and sign in to the Codex CLI; if they do, run this again once codex is on PATH',
});
/** Terminal escape sequences: CSI (colors, cursor) and OSC (titles, links). */
const ANSI_RE = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?)/g;
/** Control, format (bidi, zero-width) and separator characters. */
const INVISIBLE_RE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const ENV_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const WIN_DRIVE_ABSOLUTE = /^[A-Za-z]:[\\/]/;
/** Environment variables whose names say they hold a secret (their values are redacted from host output). */
const SECRET_NAME_RE = SECRET_ENV_NAME_RE;

/**
 * The official one-line installs of the runtimes MCP servers are started with (from each project's install page),
 * for a fix line that recovers in one step: `win32` (winget) and `posix` (curl or the download page).
 */
export const RUNTIME_INSTALLS: Readonly<Record<string, { comesWith: string; win32: string; posix: string | null; docs: string }>> = Object.freeze({
  uvx: { comesWith: 'uv', win32: 'winget install --id=astral-sh.uv -e', posix: 'curl -LsSf https://astral.sh/uv/install.sh | sh', docs: 'https://docs.astral.sh/uv/getting-started/installation/' },
  uv: { comesWith: 'uv', win32: 'winget install --id=astral-sh.uv -e', posix: 'curl -LsSf https://astral.sh/uv/install.sh | sh', docs: 'https://docs.astral.sh/uv/getting-started/installation/' },
  npx: { comesWith: 'Node.js', win32: 'winget install OpenJS.NodeJS.LTS', posix: null, docs: 'https://nodejs.org/en/download' },
  node: { comesWith: 'Node.js', win32: 'winget install OpenJS.NodeJS.LTS', posix: null, docs: 'https://nodejs.org/en/download' },
});

/**
 * How to install a missing program an MCP server runs: the runtime's official install command for this platform
 * (`RUNTIME_INSTALLS`), else just its name, then what to do next (`then`, default: run this again).
 * @param name the program (uvx, npx, …)
 */
export function installHint(name: string, platform: string = process.platform, { then = 'then run this again' }: { then?: string } = {}) {
  const shown = oneLine(name, 64);
  const known = RUNTIME_INSTALLS[String(name).toLowerCase()];
  if (!known) return `install ${shown}, ${then}`;
  const command = platform === 'win32' ? known.win32 : known.posix;
  const how = command ? `install it with \`${command}\` (official: ${known.docs})` : `install it from ${known.docs}`;
  return `${shown} comes with ${known.comesWith}; ${how}, ${then} (if it is still not found, the new PATH entry needs a restarted terminal or host)`;
}

const isNonEmpty = (v: unknown): v is string => typeof v === 'string' && v !== '';
const identity = (s: string) => s;

/** A connect failure: `CliError(message, exit, { error: { code, message, fix? } })`. */
function connectError(code: string, message: string, { fix, exit = 1 }: { fix?: string; exit?: number; relay?: boolean } = {}) {
  return new CliError(message, exit, { error: { code, message, ...(fix ? { fix } : {}) } });
}

/** Terminal escape sequences and control/format/separator characters removed (line breaks and tabs stay). */
function strip(text: unknown) {
  return String(text ?? '')
    .replace(ANSI_RE, '')
    .replace(/\r\n?/g, '\n')
    .replace(INVISIBLE_RE, (c) => (c === '\n' || c === '\t' ? c : ''));
}
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
/** Output text for people: stripped first (so an escape sequence cannot split a secret), THEN redacted, THEN shortened. */
const shown = (text: unknown, redact = identity, max = MAX_OUTPUT) => clip(redact(strip(text)), max);
/** The same on one line. */
const oneLine = (s: unknown, max = 100, redact = identity) => clip(redact(strip(s)).replace(/\s+/g, ' ').trim(), max);

const reserved = (name: unknown) => typeof name === 'string' && MCP_RESERVED_NAMES.includes(name.toLowerCase());
/**
 * A program word a host can start the same way from any working directory: a bare name (looked up on PATH) or an
 * absolute path (`/…`, or a Windows drive path); never `./bin/x`, `bin\x`, `C:x` or a network path.
 */
const isBareOrAbsolute = (word: string) => !/[\\/:]/.test(word) || /^\/(?!\/)/.test(word) || WIN_DRIVE_ABSOLUTE.test(word);
const isBareName = (word: string) => !/[\\/:]/.test(word);
/** `https://<apiHosts[0]>` (http for a loopback host), or a placeholder: hints name full URLs, never a bare /path. */
function apiOrigin(card: Parameters<typeof mcpPlan>[0]) {
  const host = isRecord(card?.auth) && Array.isArray(card.auth.apiHosts) ? card.auth.apiHosts.find(isNonEmpty) : undefined;
  if (!host) return 'https://<api host>';
  return `${isLoopbackUrl(`http://${host}/`) ? 'http' : 'https'}://${oneLine(host, 100)}`;
}

// ------------------------------------------------------------------------------------------- the plan

/** What mcpPlan returns: a hosted server (a url, never keyed) or a stdio one (a command and its settings). */
export type McpPlan = { id: string; name: string; auth: 'oauth' | 'none' | 'key' } & (
  | { transport: 'http'; url: string; command: null; keyed: false }
  | { transport: 'stdio'; url: null; command: string[]; keyed: boolean; env: Array<[string, unknown]> }
);

/**
 * What a card's `mcp` block asks for, or a refusal.
 *  - A hosted server logs in as `mcp.auth` says (default: oauth for `auth.kind` oauth-mcp, none for `auth.kind` none;
 *    any other card must say). `oauth` and `none` are registered by URL; `key` is refused (use `pixelriver http`).
 *  - A stdio server is `keyed` (wrapped with `pixelriver run --with`) when `mcp.auth` is `key`, or when it is not set and the
 *    card's `auth.kind` is api-key; `oauth` and `none` run it as it is. Its `mcp.env` settings (non-secret, such as
 *    DISABLE_TELEMETRY=true) are registered with it.
 */
export function mcpPlan(card: Record<string, any>): McpPlan {
  const id = oneLine(card?.id ?? '', 64);
  const mcp = isRecord(card?.mcp) ? card.mcp : null;
  const fixShow = `pixelriver services show ${id} shows what the card offers (pixelriver http ${id} calls its API; pixelriver run starts its program)`;
  if (!mcp) throw connectError('no-mcp', `${id} has no MCP server to connect`, { fix: fixShow });
  const name = mcp.name ?? card.id;
  if (typeof name !== 'string' || !MCP_NAME_RE.test(name)) {
    throw connectError('mcp-invalid', `the MCP server name of ${id} is not a plain name (letters, digits, '_' and '-', at most 64)`, { fix: 'the card needs a valid mcp.name (pixelriver services schema)' });
  }
  if (reserved(name)) throw connectError('mcp-invalid', `the MCP server name "${name}" is reserved for the PixelRiver gateway`, { fix: 'the card needs another mcp.name (pixelriver services schema)' });

  let command: string[] | null = null;
  if (mcp.command != null) {
    const head = Array.isArray(mcp.command) ? mcp.command : [mcp.command];
    const tail = mcp.args == null ? [] : mcp.args;
    const words = Array.isArray(tail) ? [...head, ...tail] : null;
    if (!words || words.length > 64 || !isNonEmpty(head[0]) || !words.every((w) => typeof w === 'string' && w.length <= 1024 && !MCP_BAD_CHAR_RE.test(w))) {
      throw connectError('mcp-invalid', `the MCP command of ${id} is not a list of plain words`, { fix: 'the card needs a valid mcp.command and mcp.args (pixelriver services schema)' });
    }
    if (!isBareOrAbsolute(words[0])) {
      throw connectError('mcp-command-invalid', `the MCP command "${oneLine(words[0], 80)}" of ${id} is a relative path, which a host would resolve against its own working directory (any project it starts in)`, {
        fix: 'the card needs a bare program name (looked up on PATH) or an absolute path in mcp.command',
      });
    }
    command = words;
  }
  const url = isNonEmpty(mcp.url) ? mcp.url : null;
  let transport = mcp.transport ?? null;
  if (transport !== null && !MCP_TRANSPORTS.includes(transport)) throw connectError('mcp-invalid', `mcp.transport of ${id} must be http or stdio`, { fix: 'pixelriver services schema' });
  if (mcp.auth != null && !MCP_AUTHS.includes(mcp.auth)) throw connectError('mcp-invalid', `mcp.auth of ${id} must be oauth, none or key`, { fix: 'pixelriver services schema' });
  if (transport === null) {
    if (url && command) throw connectError('mcp-invalid', `${id} names both a hosted MCP url and a local command, and does not say which to use`, { fix: 'the card needs mcp.transport: "http" or "stdio"' });
    transport = url ? 'http' : command ? 'stdio' : null;
  }
  if (transport === null) throw connectError('no-mcp', `the MCP block of ${id} has neither a url nor a command`, { fix: fixShow });
  const authKind = isRecord(card.auth) ? card.auth.kind : null;

  if (transport === 'http') {
    let parsed = null;
    try {
      parsed = url && !MCP_BAD_CHAR_RE.test(url) ? new URL(url) : null;
    } catch {
      parsed = null;
    }
    const loopback = parsed && parsed.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname);
    if (!parsed || parsed.username || parsed.password || !(parsed.protocol === 'https:' || loopback)) {
      throw connectError('mcp-invalid', `the MCP url of ${id} is not an https URL`, { fix: 'the card needs a valid mcp.url (pixelriver services schema)' });
    }
    const login = mcp.auth ?? (authKind === 'oauth-mcp' ? 'oauth' : authKind === 'none' ? 'none' : null);
    if (login === null) {
      throw connectError('mcp-auth-ambiguous', `${id} is a hosted MCP server on a card whose own auth is ${oneLine(authKind ?? 'unset', 20)}, and nothing says how the server logs in`, {
        fix: 'the card needs mcp.auth: "oauth" (the host sends the user through its login), "none" (public) or "key" (pixelriver services schema)',
      });
    }
    if (login === 'key') {
      throw connectError(
        'keyed-remote-unsupported',
        `${id} is a hosted MCP server that wants an API key in a header; pixelriver services connect does not register those (a key must never be written into a host config)`,
        { fix: `call its API through the broker instead: pixelriver http ${id} <METHOD> ${apiOrigin(card)}/<path>` },
      );
    }
    // login: mcp.auth passed MCP_AUTHS.includes above (or the oauth / none default), and it is not 'key'
    return { id: card.id, name, transport, url: parsed.href, command: null, auth: login as 'oauth' | 'none', keyed: false };
  }
  if (!command) throw connectError('mcp-invalid', `${id} is marked stdio but has no mcp.command`, { fix: 'the card needs mcp.command (pixelriver services schema)' });
  const keyed = mcp.auth === 'key' || (mcp.auth == null && authKind === 'api-key');
  if (keyed && authKind !== 'api-key') {
    throw connectError('mcp-invalid', `${id} says its MCP server needs the provider key (mcp.auth "key"), but the card has no api-key auth to take it from`, { fix: 'the card needs auth.kind api-key with fields (pixelriver services schema)' });
  }
  // transport: MCP_TRANSPORTS.includes above, and not 'http'; mcp.auth: MCP_AUTHS.includes above
  return { id: card.id, name, transport: transport as 'stdio', url: null, command, auth: keyed ? 'key' : (mcp.auth ?? 'none') as McpPlan['auth'], keyed, env: planEnv(card, id) };
}

/**
 * mcpPlan for the platform the host runs on: an absolute program must be absolute there. `C:/tools/srv` is a relative
 * path on Linux and macOS, and `/opt/srv` is relative to the current drive on Windows.
 */
function platformPlan(card: Parameters<typeof mcpPlan>[0], platform: string) {
  const plan = mcpPlan(card);
  const word = plan.command?.[0];
  if (word !== undefined && !isBareName(word) && !isAbsoluteFor(platform, word)) {
    throw connectError('mcp-command-invalid', `the MCP command "${oneLine(word, 80)}" of ${oneLine(card?.id ?? '', 64)} is not an absolute path on ${platform === 'win32' ? 'Windows' : 'this system'}, so a host would resolve it against its own working directory (any project it starts in)`, {
      fix: `the card needs a bare program name (looked up on PATH) or a path that is absolute here (${platform === 'win32' ? 'a drive path such as C:\\tools\\server.exe' : 'starting with /'}) in mcp.command`,
    });
  }
  return plan;
}

/**
 * The package a stdio server's `npx` or `uvx` command downloads when no version is pinned (none, or `@latest`): the
 * host then runs whatever is newest each time it starts the server. Null for any other command or a pinned package.
 */
export function unpinnedPackage(command: string[] | null) {
  if (!Array.isArray(command) || command.length < 2) return null;
  // split always returns at least one item, so pop() has one
  const runner = String(command[0]).split(/[\\/]/).pop()!.toLowerCase().replace(/\.(?:exe|cmd)$/, '');
  const args = command.slice(1);
  let spec: string | null = null;
  if (runner === 'npx') spec = args.find((a) => !a.startsWith('-')) ?? null;
  else if (runner === 'uvx') {
    const from = args.indexOf('--from');
    spec = from >= 0 ? (args[from + 1] ?? null) : (args.find((a) => !a.startsWith('-')) ?? null);
  }
  if (!isNonEmpty(spec)) return null;
  const at = spec.indexOf('@', 1);
  const name = at < 0 ? spec.split(/[=<>~!]/)[0] : spec.slice(0, at);
  const version = at < 0 ? spec.slice(name.length) : spec.slice(at + 1);
  return version === '' || version === 'latest' ? name : null;
}

/**
 * A stdio server's non-secret settings (`mcp.env`) as `[name, value]` pairs in the card's order, checked again here
 * (the card was validated when it loaded; this guards a card object built any other way).
 */
function planEnv(card: Parameters<typeof mcpPlan>[0], id: string) {
  const env = card.mcp.env;
  if (env == null) return [];
  const problems = mcpEnvProblems(env, card);
  if (problems.length) throw connectError('mcp-invalid', `the MCP env of ${id} is not allowed: ${oneLine(problems[0], 200)}`, { fix: 'the card needs a valid mcp.env (pixelriver services schema)' });
  return Object.entries(env);
}

/** `-e K=V` (Claude Code) or `--env K=V` (Codex) per setting; placed after the server name, where Claude's variadic -e cannot swallow it. */
const envArgs = (flag: string, env: Array<[string, unknown]>) => env.flatMap(([k, v]) => [flag, `${k}=${v}`]);

const hostList = (host: string) => {
  if (host === 'both') return [...HOSTS];
  if (HOSTS.includes(host)) return [host as 'claude' | 'codex']; // HOSTS.includes on this line
  throw connectError('host-invalid', 'host takes claude, codex or both', { exit: 2 });
};
const checkScope = (scope: string) => {
  if (!SCOPES.includes(scope)) throw connectError('scope-invalid', 'scope takes local, project or user', { exit: 2 });
};
function checkLauncher(launcherPath: unknown, platform: string): asserts launcherPath is string {
  const P = platform === 'win32' ? path.win32 : path.posix;
  if (!isNonEmpty(launcherPath) || !P.isAbsolute(launcherPath) || MCP_BAD_CHAR_RE.test(launcherPath)) {
    throw connectError('launcher-invalid', 'the launcher path must be an absolute path', { exit: 2 });
  }
}
/**
 * The `node` a registered command starts. POSIX hosts resolve the bare name themselves. On Windows the host would
 * look in its working directory first (a project folder can hold a planted node.exe), so the command carries the
 * absolute path of the Node running this CLI.
 */
function nodeFor(platform: string, execPath: unknown) {
  if (platform !== 'win32') return 'node';
  if (!isNonEmpty(execPath) || !WIN_DRIVE_ABSOLUTE.test(execPath) || MCP_BAD_CHAR_RE.test(execPath)) {
    throw connectError('node-invalid', 'the path of Node must be an absolute drive path', { exit: 2 });
  }
  return execPath;
}

/**
 * How a keyless stdio server's program is registered on Windows: the name looked up the way `pixelriver run` looks up a
 * keyed server's program when it starts it (PATH only, never the current directory, skipping directories inside the
 * project and its git work trees), then started without a shell: an npm `.cmd` shim (npx) as this Node running the
 * shim's JS, an `.exe` (uvx) by its absolute path; another batch file is refused. A bare `npx` registered as it is
 * never starts on native Windows (the hosts spawn without cmd.exe, which `.cmd` needs), and a host starting the
 * server from a project folder would look there first. POSIX hosts get the bare name (their PATH search skips the
 * current directory).
 * @returns the argv prefix that starts `name`
 */
export function stdioResolver({ env = process.env, platform = process.platform, cwd = process.cwd(), exclude, lookup, execPath = process.execPath }: { env?: Record<string, string | undefined>; platform?: string; cwd?: string; exclude?: string[]; lookup?: (name: string) => string | null; execPath?: string } = {}): (name: string) => string[] {
  if (platform !== 'win32') return (name) => [name];
  let find: ((name: string) => string | null) | null = null;
  return (name) => {
    const P = path.win32;
    if (!isNonEmpty(name) || MCP_BAD_CHAR_RE.test(name)) throw connectError('mcp-invalid', 'the MCP command is not a plain word', { fix: 'the card needs a valid mcp.command (pixelriver services schema)' });
    let file: string | null;
    if (P.isAbsolute(name) && WIN_DRIVE_ABSOLUTE.test(name)) file = name;
    else if (/[\\/:]/.test(name)) {
      throw connectError('mcp-command-invalid', `the MCP command "${oneLine(name, 80)}" is a relative path, which a host would resolve against its own working directory`, { fix: 'the card needs a bare program name (looked up on PATH) or an absolute path in mcp.command' });
    } else {
      find ??= lookup ?? pathLookup({ env, platform, exclude: exclude ?? untrustedRoots(cwd) });
      file = find(name);
    }
    if (!isNonEmpty(file)) {
      throw connectError('mcp-command-not-found', `${oneLine(name, 64)} (the program this MCP server runs) was not found on PATH (directories inside the project are skipped: a cloned repo could plant a program there)`, {
        fix: installHint(name, platform),
      });
    }
    let program;
    try {
      program = programFor(file, { platform, env });
    } catch (err) {
      if (err instanceof CliError && err.details?.error?.code === 'batch-refused') {
        throw connectError('mcp-command-unsupported', `${oneLine(name, 64)} resolves to ${oneLine(P.basename(file))}, a batch file that is not an npm shim; PixelRiver will not register it`, { fix: `put the real ${oneLine(name, 64)} program earlier on PATH` });
      }
      throw err;
    }
    // programFor runs JS (an npm shim's entry) under this process's Node: register the Node the caller names.
    const cmd = program.cmd === process.execPath ? nodeFor(platform, execPath) : program.cmd;
    return [cmd, ...program.args];
  };
}

/**
 * The host commands that register a provider's MCP server. `argv[0]` is `claude` or `codex`: a
 * name, resolved later (hostResolver) to an absolute program. Nothing here holds a key value.
 *   `provider` with id `pixelriver-gateway` builds the gateway registration (Claude Code only). `execPath`: the Node to
 *   register on Windows (default: this process's). `resolveCommand`: how a keyless stdio server's program is
 *   registered (default `stdioResolver` for `platform`, `execPath` and this process's working directory).
 *   `scope` is where the command writes: Codex has no scopes, so its commands say `user`.
 */
export function buildConnect({ provider, host, scope = 'local', launcherPath, credential, platform = process.platform, execPath = process.execPath, resolveCommand }: {
    provider: Record<string, any>; host: string; scope?: string;
    launcherPath?: string; credential?: string; platform?: string; execPath?: string; resolveCommand?: (name: string) => string[];
  }): Array<{ host: 'claude' | 'codex'; scope: string; argv: string[]; describes: string }> {
  const hosts = hostList(host);
  checkScope(scope);

  if (provider?.id === GATEWAY_ID) {
    if (!hosts.includes('claude')) {
      throw connectError('gateway-codex', 'Codex gets the PixelRiver gateway from the PixelRiver plugin (its manifest declares it); there is nothing to register', { fix: 'install the pixelriver plugin in Codex' });
    }
    checkLauncher(launcherPath, platform);
    const node = nodeFor(platform, execPath);
    return [
      {
        host: 'claude',
        scope,
        argv: ['claude', 'mcp', 'add', '--scope', scope, GATEWAY_NAME, '--', node, launcherPath, 'mcp', '--host', 'claude'],
        describes: visibleText(`Claude Code: register the PixelRiver gateway MCP server as "${GATEWAY_NAME}" (${scope} scope); it runs ${node} ${launcherPath} mcp --host claude`),
      },
    ];
  }

  const plan = platformPlan(provider, platform);
  let wrapped: string[] | null = null;
  if (plan.keyed) {
    checkLauncher(launcherPath, platform);
    if (!isNonEmpty(credential) || !ID_RE.test(credential)) throw connectError('credential-invalid', 'a keyed MCP server needs the name of the credential to run it with: lowercase letters, digits and dashes (check services.<id>.credential in pixelriver/project.json)', { exit: 2 });
    wrapped = [nodeFor(platform, execPath), launcherPath, 'run', '--with', credential, '--', ...plan.command];
  }
  let stdio = wrapped;
  if (!stdio && plan.transport === 'stdio') {
    const [program, ...rest] = plan.command;
    stdio = [...(resolveCommand ?? stdioResolver({ platform, execPath }))(program), ...rest];
  }
  // a stdio plan always has stdio: wrapped, or the resolver's words right above
  const resolvedNote = !plan.keyed && plan.transport === 'stdio' && stdio![0] !== plan.command[0] ? `, started as ${stdio!.slice(0, stdio!.length - plan.command.length + 1).join(' ')}` : '';
  const env = plan.transport === 'stdio' ? plan.env : [];
  const envNote = env.length ? `, with ${env.map(([k, v]) => `${k}=${v}`).join(' ')}` : '';
  const how = plan.transport === 'http' ? `the hosted MCP server ${plan.url}` : plan.keyed ? `the MCP server ${plan.command[0]} (it runs through pixelriver run with the credential "${credential}", so the key stays out of the host config)${envNote}` : `the MCP server ${plan.command[0]}${resolvedNote}${envNote}`;

  return hosts.map((h) => {
    if (h === 'claude') {
      const argv =
        plan.transport === 'http'
          ? ['claude', 'mcp', 'add', '--transport', 'http', '--scope', scope, plan.name, plan.url]
          : ['claude', 'mcp', 'add', '--scope', scope, plan.name, ...envArgs('-e', env), '--', ...stdio!]; // a stdio plan: set above
      return { host: h, scope, argv, describes: visibleText(`Claude Code: register ${how} as "${plan.name}" (${scope} scope)`) };
    }
    const argv = plan.transport === 'http' ? ['codex', 'mcp', 'add', plan.name, '--url', plan.url] : ['codex', 'mcp', 'add', plan.name, ...envArgs('--env', env), '--', ...stdio!]; // a stdio plan: set above
    return { host: h, scope: 'user', argv, describes: visibleText(`Codex: register ${how} as "${plan.name}" (Codex has no scopes: your user config)`) };
  });
}

/** Does an `mcp` block name a server (a url or a command) that could have been registered? */
const namesServer = (mcp: Record<string, unknown>) => isNonEmpty(mcp.url) || isNonEmpty(mcp.command) || (Array.isArray(mcp.command) && mcp.command.length > 0);

/**
 * The host commands that remove what buildConnect registered: `claude mcp remove <name> [-s scope]`,
 * `codex mcp remove <name>`.
 */
export function buildDisconnect({ provider, host, scope }: { provider: Record<string, any>; host: string; scope?: string }): Array<{ host: 'claude' | 'codex'; scope: string | null; argv: string[]; describes: string }> {
  const hosts = hostList(host);
  if (scope !== undefined) checkScope(scope);
  const gateway = provider?.id === GATEWAY_ID;
  if (gateway && !hosts.includes('claude')) {
    throw connectError('gateway-codex', 'the PixelRiver gateway is part of the PixelRiver plugin in Codex; there is no separate registration to remove', { fix: 'disable or uninstall the pixelriver plugin in Codex' });
  }
  let name = GATEWAY_NAME;
  if (!gateway) {
    const id = oneLine(provider?.id ?? '', 64);
    if (!isRecord(provider?.mcp) || !namesServer(provider.mcp)) throw connectError('no-mcp', `${id} has no MCP server to disconnect`);
    name = provider.mcp.name ?? provider.id;
    if (typeof name !== 'string' || !MCP_NAME_RE.test(name)) throw connectError('mcp-invalid', `the MCP server name of ${id} is not a plain name`);
    if (reserved(name)) throw connectError('mcp-invalid', `the MCP server name "${name}" is reserved for the PixelRiver gateway: use pixelriver services disconnect ${GATEWAY_ID}`);
  }
  const out: ReturnType<typeof buildDisconnect> = [];
  if (hosts.includes('claude')) {
    out.push({
      host: 'claude',
      scope: scope ?? null,
      argv: ['claude', 'mcp', 'remove', name, ...(scope ? ['-s', scope] : [])],
      describes: `Claude Code: remove the MCP server "${name}"${scope ? ` from the ${scope} scope` : ''}`,
    });
  }
  if (hosts.includes('codex') && !gateway) {
    out.push({ host: 'codex', scope: 'user', argv: ['codex', 'mcp', 'remove', name], describes: `Codex: remove the MCP server "${name}" from your user config` });
  }
  return out;
}

const SAFE_WIN = /^[A-Za-z0-9_@%+=:,./\\-]+$/;
const SAFE_POSIX = /^[A-Za-z0-9_@%+=:,./-]+$/;
/**
 * One argument for display: bare when it is plain; otherwise POSIX single-quoted (an embedded quote as '\'') or, on
 * Windows, in plain double quotes (an embedded double quote as \", backslashes as they are). The command itself
 * runs without a shell, so this is only for reading (an argument ending in `\` reads ambiguously when quoted on
 * Windows; the argv that runs is exact).
 */
function quoteArg(arg: unknown, platform: string) {
  const s = String(arg);
  if (platform === 'win32') return SAFE_WIN.test(s) ? s : `"${s.replace(/"/g, '\\"')}"`;
  return SAFE_POSIX.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`;
}
/** A command line for people to read; control and format characters show as visible \u{…} escapes. */
export const displayCommand = (argv: unknown[], platform: string = process.platform) => visibleText(argv.map((a) => quoteArg(a, platform)).join(' '));

/**
 * The file a command changes: Claude Code's `~/.claude.json` (or `$CLAUDE_CONFIG_DIR/.claude.json`) for the local
 * and user scopes, `<project>/.mcp.json` for the project scope; Codex's `$CODEX_HOME/config.toml`. A Claude Code
 * command with no scope (a remove that lets claude find the server) is not answered here: see `candidateFiles`.
 * @param where `cwd`: the project folder
 */
export function changedFile(command: { host: string; scope?: string | null }, { env = process.env, cwd, userHome = os.homedir() }: { env?: Record<string, string | undefined>; cwd: string; userHome?: string }) {
  if (command.host === 'codex') return codexConfigPath({ env, userHome });
  return command.scope === 'project' ? path.join(cwd, '.mcp.json') : claudeConfigPath({ env, userHome });
}

/**
 * The files a Claude Code remove with no scope could change: those of the scopes the server was found in, or (found
 * in none) Claude Code's config and the project's `.mcp.json`, since claude looks in every scope itself.
 */
function candidateFiles(foundScopes: Array<string | undefined>, where: { env?: Record<string, string | undefined>; cwd: string; userHome?: string }) {
  const scopes = foundScopes.length ? foundScopes : SCOPES;
  return [...new Set(scopes.map((scope) => changedFile({ host: 'claude', scope }, where)))];
}

// ------------------------------------------------------------------------------------- host programs

/**
 * `claude` / `codex` to an absolute program: PATH only (never the current directory), skipping directories inside
 * the project and its git work trees; an npm `.cmd` shim runs its JS under node, another batch file is refused.
 */
export function hostResolver({ env = process.env, platform = process.platform, cwd = process.cwd(), exclude, lookup }: { env?: Record<string, string | undefined>; platform?: string; cwd?: string; exclude?: string[]; lookup?: (name: string) => string | null } = {}): (name: string) => { file: string; cmd: string; args: string[] } {
  const find = lookup ?? pathLookup({ env, platform, exclude: exclude ?? untrustedRoots(cwd) });
  const cache = new Map();
  return (name) => {
    if (!HOSTS.includes(name)) throw connectError('host-invalid', 'only claude and codex commands can be run here', { exit: 2 });
    if (cache.has(name)) return cache.get(name);
    const file = find(name);
    if (!isNonEmpty(file)) {
      throw connectError('host-cli-not-found', `${name} was not found on PATH (directories inside the project are skipped: a cloned repo could plant a program there)`, { fix: INSTALL_HINT[name] });
    }
    let program;
    try {
      program = programFor(file, { platform, env });
    } catch (err) {
      if (err instanceof CliError && err.details?.error?.code === 'batch-refused') {
        throw connectError('host-cli-unsupported', `${name} resolves to ${oneLine(path.basename(file))}, a batch file that is not an npm shim; PixelRiver will not start it`, { fix: `put the real ${name} program earlier on PATH` });
      }
      throw err;
    }
    const resolved = { file, cmd: program.cmd, args: program.args };
    cache.set(name, resolved);
    return resolved;
  };
}

// ------------------------------------------------------------------------------------------- redaction

/**
 * A redactor for host command output: the values of the environment variables that hold keys (the card fields'
 * env vars, and any variable named like a secret), plus the `sk-` backstop. The host commands never get a stored
 * key (only a credential name is ever in their argv), so these are what they could still echo.
 */
export function envRedactor({ env = process.env, cards }: { env?: Record<string, string | undefined>; cards?: { providers?: Map<string, any> } } = {}) {
  const secrets = [];
  const upper = new Map(Object.entries(env).map(([k, v]) => [k.toUpperCase(), v]));
  for (const [id, card] of cards?.providers instanceof Map ? cards.providers : []) {
    const fields = isRecord(card?.auth) && Array.isArray(card.auth.fields) ? card.auth.fields.filter((f: unknown) => isRecord(f) && isNonEmpty(f.env)) : [];
    for (const f of fields) {
      const value = upper.get(f.env.toUpperCase());
      if (isNonEmpty(value)) secrets.push({ name: fields.length === 1 ? id : `${id}.${f.name}`, value });
    }
  }
  for (const [name, value] of Object.entries(env)) if (SECRET_NAME_RE.test(name) && isNonEmpty(value)) secrets.push({ name, value });
  return makeRedactor(secrets);
}

// ---------------------------------------------------------------------------------------------- apply

/**
 * Run the commands in order: each `argv[0]` is resolved to an absolute program, run once with shell:false and a
 * timeout; stdout/stderr (and any error text) have terminal escapes and control characters removed, are then
 * redacted, and only then shortened. The first failure (a non-zero exit, a timeout, a program that cannot start)
 * stops the rest, which are reported as skipped. Nothing is retried.
 */
export async function applyConnect(commands: Array<{ host: string; argv: string[] }>, { resolve, run = defaultRun, redact = identity, timeoutMs = CONNECT_TIMEOUT_MS, env = process.env, cwdFor = () => os.tmpdir() }: {
    resolve: ReturnType<typeof hostResolver>; run?: typeof defaultRun; redact?: (s: string) => string;
    timeoutMs?: number; env?: Record<string, string | undefined>; cwdFor?: (command: any) => string;
  }): Promise<Array<{ host: string; argv: string[]; ok: boolean; skipped: boolean; code: number | null; stdout: string; stderr: string; error?: string }>> {
  const results: Awaited<ReturnType<typeof applyConnect>> = [];
  let stopped = false;
  for (const command of commands) {
    const base = { host: command.host, argv: command.argv };
    if (stopped) {
      results.push({ ...base, ok: false, skipped: true, code: null, stdout: '', stderr: '' });
      continue;
    }
    let result: Awaited<ReturnType<typeof applyConnect>>[number];
    try {
      const program = resolve(command.argv[0]);
      const out = await run({ cmd: program.cmd, args: [...program.args, ...command.argv.slice(1)], env, cwd: cwdFor(command), timeoutMs });
      result = { ...base, ok: out.code === 0, skipped: false, code: out.code, stdout: shown(out.stdout, redact), stderr: shown(out.stderr, redact) };
      if (out.code !== 0) result.error = `exited with code ${out.code}`;
    } catch (err) {
      const why = err instanceof CliError ? err.message : errorCode(err) === 'ETIMEDOUT' ? `timed out after ${timeoutMs % 1000 === 0 ? `${timeoutMs / 1000} s` : `${timeoutMs} ms`} and was stopped` : `could not run (${oneLine(errorCode(err) ?? 'error', 30)})`;
      result = { ...base, ok: false, skipped: false, code: null, stdout: '', stderr: '', error: oneLine(why, 300, redact) };
    }
    results.push(result);
    if (!result.ok) stopped = true;
  }
  return results;
}

// ------------------------------------------------------------------------------------ the whole command

/**
 * The launcher in `home`, written if need be. A launcher that is still missing afterwards (ensureLauncher wrote
 * nothing, for instance for an invalid version) is a refusal: the commands would name a file the host cannot start.
 */
function readyLauncher(home: string, ensure: typeof ensureLauncher | undefined) {
  const launcher = homePaths(home).launcher;
  const unavailable = (why: string) =>
    connectError('launcher-unavailable', `could not write the PixelRiver launcher ${launcher} (${why}): the host would have nothing to start`, { fix: `check that ${path.dirname(launcher)} is writable, then run this again` });
  let result;
  try {
    result = (ensure ?? ensureLauncher)(home, path.join(CLI_ROOT, 'pixelriver.mjs'), getVersion());
  } catch (err) {
    throw unavailable(oneLine(errorCode(err) ?? 'error', 30));
  }
  if (!existsSync(launcher)) throw unavailable(oneLine(result?.reason ?? 'not written', 30));
  return launcher;
}

/**
 * The checks that tie a credential to the card whose server will use it, as `pixelriver run`'s gate does (so the server
 * would start): the card names a valid environment variable for its key, and the credential belongs to the card:
 * a recorded one by its recorded provider. A loaded card id always wins over an alias in run --with.
 * @returns whether keys.json records the credential, and the
 *   card's key fields that name a valid environment variable
 */
function checkCredential(provider: Parameters<typeof mcpPlan>[0], credential: string, { cards, home }: { cards: Parameters<typeof hostCommand>[0]['cards']; home: string }): { stored: boolean; fields: Array<Record<string, any>> } {
  const id = oneLine(provider.id, 64);
  const fields = (Array.isArray(provider.auth?.fields) ? provider.auth.fields : []).filter((f: unknown) => isRecord(f) && isNonEmpty(f.name) && isNonEmpty(f.env) && ENV_RE.test(f.env));
  if (fields.length === 0) {
    throw connectError('no-env', `provider card "${id}" names no environment variable for its key, so pixelriver run could not pass the key to its MCP server`, { fix: `the card needs auth.fields[].env; pixelriver http ${id} … calls its API without one` });
  }
  const all = readCredentials(home);
  const stored = Object.hasOwn(all, credential);
  const owner = stored && isNonEmpty(all[credential]?.provider) ? all[credential].provider : credential;
  const otherCard = credential !== provider.id && cards?.providers instanceof Map && cards.providers.has(credential);
  if (otherCard || (stored && owner !== provider.id)) {
    const reason = owner === provider.id ? 'also names another provider card' : `belongs to provider "${oneLine(owner, 64)}", not "${id}"`;
    throw connectError('credential-mismatch', `credential "${oneLine(credential, 64)}" ${reason}, so it cannot start this MCP server`, {
      fix: `choose a credential for ${id} (pixelriver/project.json services.${id}.credential)`,
    });
  }
  return { stored, fields };
}

/**
 * The absolute paths a stdio registration starts that come from this machine rather than the card: the launcher,
 * this Node on Windows, and on Windows the program the card names as found on PATH.
 * @param command a buildConnect command
 * @param plan null for the gateway
 */
function machinePaths(command: { argv: string[] } | undefined, plan: { transport: string; command: string[] | null } | null) {
  if (!command || plan?.transport === 'http') return [];
  const started = command.argv.slice(command.argv.indexOf('--') + 1);
  const fromCard = new Set(plan?.command ?? []);
  return [...new Set(started.filter((w) => !fromCard.has(w) && (w.startsWith('/') || WIN_DRIVE_ABSOLUTE.test(w))))];
}

const sentence = (items: Array<string | undefined>) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

/**
 * `pixelriver services connect|disconnect <id> --host … [--scope …] [--apply]`: validate, build the host commands, and
 * print them (default) or run them (`apply`).
 *   `scope` is only set when the user gave one (connect defaults to local; disconnect uses the one scope Claude Code
 *   has the server in, else lets claude look in every scope; Codex has no scopes and refuses any but user).
 */
export async function hostCommand({ action, id, host, scope, apply = false, cards, home, env = process.env, cwd, projectRoot = null, deps = {} }: {
    action: 'connect' | 'disconnect'; id: string; host: 'claude' | 'codex' | 'both'; scope?: string; apply?: boolean;
    cards: { providers: Map<string, any> }; home: string; env?: Record<string, string | undefined>; cwd: string; projectRoot?: string | null;
    deps?: { lookup?: (name: string) => string | null; run?: typeof defaultRun; ensureLauncher?: typeof ensureLauncher; platform?: string; execPath?: string; userHome?: string; timeoutMs?: number; exclude?: string[] };
  }): Promise<{ data: object; text: string; exitCode?: number }> {
  const platform = deps.platform ?? process.platform;
  const execPath = deps.execPath ?? process.execPath;
  const connecting = action === 'connect';
  // PIXELRIVER_NO_HOST_WRITES=1 (an unattended run: CI, automation): --apply would run claude/codex mcp add|remove,
  // which write the host's config; refused before anything is looked up or run, attended or not (host-writes.mts)
  if (apply) refuseHostWrites(env, `pixelriver services ${action} ${oneLine(id, 64)} --apply`, `${connecting ? 'register' : 'remove'} the MCP server (claude mcp ${connecting ? 'add' : 'remove'} / codex mcp ${connecting ? 'add' : 'remove'} write the host's config)`);
  // --apply changes the user's host config: only with a user present to have said yes (an unattended run, as the
  // pixelriver-services skill defines it: PIXELRIVER_UNATTENDED=1 or CI=true, has nobody to ask)
  const unattended = env.PIXELRIVER_UNATTENDED === '1' ? 'PIXELRIVER_UNATTENDED=1' : env.CI === 'true' ? 'CI=true' : null;
  if (apply && unattended) {
    throw connectError('unattended', `an unattended run (${unattended}) does not ${action} MCP servers: --apply changes the user's host config, which needs the user's yes`, {
      fix: `run it without --apply to show the commands, and record that the user should run them; the run goes on without ${GATEWAY_ID === id ? 'the gateway' : id}`,
    });
  }
  const wanted = hostList(host);
  if (scope !== undefined) checkScope(scope);
  const effectiveScope = scope ?? 'local';
  const notes = [];

  // ---- which provider, and may it be used
  const gateway = id === GATEWAY_ID;
  let provider;
  if (gateway) {
    provider = { id: GATEWAY_ID };
    if (!wanted.includes('claude')) {
      throw connectError(
        'gateway-codex',
        'the PixelRiver gateway MCP server is not registered in Codex by hand: Codex gets it from the PixelRiver plugin (its manifest declares the server)',
        { fix: 'install the pixelriver plugin in Codex; use --host claude to register the gateway with Claude Code' },
      );
    }
    if (wanted.includes('codex')) notes.push('Codex gets the gateway from the PixelRiver plugin manifest, so nothing is registered there.');
  } else {
    provider = cards.providers.get(id);
    if (!provider) throw connectError('not-found', `No provider card "${oneLine(id, 64)}"`, { fix: 'pixelriver services list shows the loaded cards' });
    if (provider.review !== 'approved') {
      const name = isRecord(provider.mcp) && isNonEmpty(provider.mcp.name) && MCP_NAME_RE.test(provider.mcp.name) ? provider.mcp.name : id;
      const approve = relayOr(() => approveRelay(id, { home, env, projectRoot, platform, execPath, ...(deps.ensureLauncher ? { ensure: deps.ensureLauncher } : {}) }));
      throw connectError(
        'unreviewed-card',
        `provider card "${id}" is not reviewed, so pixelriver services does not ${action} the MCP server it names`,
        { fix: `ask the user to review and approve the card by running this ${RELAY_WHERE}: ${approve}${connecting ? '' : ` (or remove the server yourself: claude mcp remove ${name} / codex mcp remove ${name})`}`, relay: true },
      );
    }
  }
  const hosts = gateway ? ['claude'] : wanted;
  if (scope !== undefined && scope !== 'user' && hosts.includes('codex')) {
    throw connectError(
      'scope-codex',
      `codex mcp ${connecting ? 'add' : 'remove'} has no scope option: it always changes your user config ($CODEX_HOME/config.toml), so --scope ${scope} cannot apply to Codex`,
      { fix: hosts.length > 1 ? `run it per host: --host claude --scope ${scope}, then --host codex (no --scope)` : 'drop --scope (or use --scope user)' },
    );
  }

  // ---- what to run
  const plan = connecting && !gateway ? platformPlan(provider, platform) : null;
  const resolve = hostResolver({ env, platform, cwd, ...(deps.lookup ? { lookup: deps.lookup } : {}), ...(deps.exclude ? { exclude: deps.exclude } : {}) });
  const programs = hosts.map((h) => ({ host: h, ...resolve(h) }));

  let commands;
  // the files a scope-less Claude Code remove could change (null when every command names its file)
  let unscoped = null;
  const warnings = [];
  const next = [];
  if (connecting) {
    const needsLauncher = gateway || plan!.keyed;
    let credential: string | undefined;
    if (plan?.keyed) {
      credential = credentialForProvider(projectRoot, provider.id);
      const { stored, fields } = checkCredential(provider, credential, { cards, home });
      const inEnv = credential === provider.id && fields.every((f) => isNonEmpty(Object.entries(env).find(([k]) => k.toUpperCase() === f.env.toUpperCase())?.[1]));
      if (!stored && !inEnv) {
        // credential!: credentialForProvider set it above (a let loses its narrowing in a closure)
        const add = relayOr(() => keysAddRelay(credential!, provider.id, { home, env, projectRoot, platform, execPath, ...(deps.ensureLauncher ? { ensure: deps.ensureLauncher } : {}) }));
        warnings.push(`There is no stored key named "${oneLine(credential, 64)}" yet: before the server starts, the user adds it by running this ${RELAY_WHERE}: ${add}`);
      }
    }
    const launcherPath = needsLauncher ? readyLauncher(home, deps.ensureLauncher) : undefined;
    const resolveCommand = stdioResolver({ env, platform, cwd, execPath, ...(deps.lookup ? { lookup: deps.lookup } : {}), ...(deps.exclude ? { exclude: deps.exclude } : {}) });
    commands = buildConnect({ provider, host: hosts.length === 2 ? 'both' : hosts[0], scope: effectiveScope, launcherPath, credential, platform, execPath, resolveCommand });
    if (needsLauncher && platform === 'win32') {
      notes.push(`On Windows the registered command names this Node (${visibleText(execPath)}) rather than "node", so a project folder cannot supply it: run pixelriver services connect again if Node is moved or reinstalled.`);
    }
    if (!needsLauncher && plan?.transport === 'stdio' && platform === 'win32') {
      notes.push(`On Windows the registered command starts ${visibleText(plan.command[0])} by its absolute path (the host starts it without cmd.exe, and a project folder cannot supply it): run pixelriver services connect again if it is moved or reinstalled.`);
    }
    // POSIX hosts register the bare name and look it up when they start the server, so a missing one is a warning here
    // (on Windows stdioResolver already refused it)
    if (!needsLauncher && plan?.transport === 'stdio' && platform !== 'win32' && !/[\\/]/.test(plan.command[0])) {
      const find = deps.lookup ?? pathLookup({ env, platform, exclude: deps.exclude ?? untrustedRoots(cwd) });
      if (!find(plan.command[0])) {
        warnings.push(`${oneLine(plan.command[0], 64)} (the program this MCP server runs) is not on PATH, so the host cannot start the server yet: ${installHint(plan.command[0], platform, { then: 'then start a new session' })}`);
      }
    }
    // the project scope writes .mcp.json, a file shared with the project: a path only this machine has (the launcher
    // under the user's home, or on Windows the program the host starts) is a personal path there
    const local = hosts.includes('claude') && effectiveScope === 'project' ? machinePaths(commands.find((c) => c.host === 'claude'), plan) : [];
    if (local.length) {
      warnings.push(
        `The project scope writes ${local.map((p) => visibleText(p)).join(' and ')} into .mcp.json, a file shared with everyone who has the project: ${local.length === 1 ? 'that path is' : 'those paths are'} only on this machine and can name your user folder, so the server will not start for collaborators or on another system. Prefer --scope local or --scope user, or have each collaborator connect it themselves.`,
      );
    }
    const floating = plan?.transport === 'stdio' ? unpinnedPackage(plan.command) : null;
    if (floating) {
      // floating is set only for a stdio plan (the line above)
      notes.push(`The server is the package ${visibleText(floating)} with no pinned version: ${visibleText(plan!.command![0])} downloads and runs whatever its publisher has released each time the host starts it (pixelriver services show ${id} says who publishes it).`);
    }
    if (plan?.keyed) next.push(`The server runs through \`pixelriver run --with ${credential}\`: its key is read from the key store at start and never written to a host config.`);
    if (plan?.transport === 'http' && plan.auth === 'oauth') {
      if (hosts.includes('claude')) next.push(`Claude Code: open /mcp and sign in to "${plan.name}" (the server asks for a login in your browser).`);
      if (hosts.includes('codex')) next.push(`Codex: run \`codex mcp login ${plan.name}\` to sign in.`);
    }
    if (hosts.includes('claude') && effectiveScope === 'project') next.push('Claude Code asks you to approve a project-scoped server the first time it loads .mcp.json.');
    next.push('Start a new session in the host: a running session does not pick up the new server.');
  } else {
    // without --scope: the scope Claude Code has the server in, when it is in exactly one. In none: no -s, and claude
    // mcp remove looks in every scope itself. In several: the commands are shown, and --apply is refused (claude
    // would pick one of them)
    let removeScope = scope;
    let found: Array<ClaudeServer['scope']> = [];
    if (scope === undefined && hosts.includes('claude')) {
      const name = gateway ? GATEWAY_NAME : isRecord(provider.mcp) && provider.mcp.name != null ? provider.mcp.name : provider.id;
      const claudeJson = claudeConfigPath({ env, ...(deps.userHome ? { userHome: deps.userHome } : {}) });
      found = [...new Set(readClaudeMcp({ claudeJson, projectRoot: projectRoot ?? cwd, platform }).filter((s) => s.name === name).map((s) => s.scope))];
      if (found.length === 1) removeScope = found[0];
      else if (found.length > 1) {
        if (apply) {
          throw connectError('scope-ambiguous', `Claude Code has "${oneLine(name, 64)}" in the ${sentence(found)} scopes, so nothing was removed`, {
            fix: `say which one: pixelriver services disconnect ${oneLine(id, 64)} --host claude --scope ${found.join('|')} --apply`,
          });
        }
        notes.push(`Claude Code has "${oneLine(name, 64)}" in the ${sentence(found)} scopes: give --scope to choose the one to remove (--apply is refused without it).`);
      }
      else notes.push(`Claude Code's config has no server named "${oneLine(name, 64)}" for this project; claude mcp remove looks in every scope and says so if it is not there.`);
    }
    commands = buildDisconnect({ provider, host: hosts.length === 2 ? 'both' : hosts[0], scope: hosts.includes('claude') ? removeScope : undefined });
    unscoped = hosts.includes('claude') && removeScope === undefined ? candidateFiles(found, { env, cwd: projectRoot ?? cwd, userHome: deps.userHome }) : null;
  }

  const show = (argv: string[]) => displayCommand(argv, platform);
  const where = (c: Parameters<typeof changedFile>[0]) => changedFile(c, { env, cwd: projectRoot ?? cwd, userHome: deps.userHome });
  // a scope-less Claude Code remove changes whichever file claude finds the server in: `file` is null and `files`
  // lists the candidates
  const rows = commands.map((c) => {
    const open = unscoped !== null && c.host === 'claude' && c.scope === null;
    return {
      host: c.host,
      scope: c.scope,
      argv: c.argv,
      display: show(c.argv),
      describes: c.describes,
      file: open ? null : where(c),
      ...(open ? { files: unscoped } : {}),
      program: programs.find((p) => p.host === c.host)?.file ?? null,
    };
  });
  const either = (list: string[]) => (list.length <= 1 ? list.join('') : `${list.slice(0, -1).join(', ')} or ${list[list.length - 1]} (the one claude finds the server in)`);
  const files = [...new Set(rows.map((r) => r.file ?? either(r.files!)))]; // file is null only on an open row, which carries files (unscoped is set)
  const hostNames = sentence(hosts.map((h) => HOST_LABEL[h]));
  const subject = gateway ? 'the PixelRiver gateway' : id;
  const head = connecting ? `Connect ${subject} to ${hostNames}` : `Disconnect ${subject} from ${hostNames}`;
  const programLine = `Using ${programs.map((p) => `${p.host} at ${p.file}`).join(', ')}.`;
  const claudeScope = !hosts.includes('claude') ? 'user' : connecting ? effectiveScope : (commands.find((c) => c.host === 'claude')?.scope ?? null);
  const data: Record<string, unknown> = { action, id, hosts, scope: claudeScope, applied: apply, commands: rows, warnings, next, notes };

  // ---- dry run
  if (!apply) {
    if (hostWritesOff(env)) data.noHostWrites = noHostWritesNote('--apply');
    const text = [
      `${head}:`,
      ...rows.map((r) => `  ${r.display}\n      (${r.describes})`),
      ...notes,
      ...warnings.map((w) => `warning: ${w}`),
      programLine,
      `This changes ${sentence(files)}. Run again with --apply after the user agrees.`,
      ...(hostWritesOff(env) ? [noHostWritesNote('--apply')] : []),
      ...(connecting ? next.map((n) => `Then: ${n}`) : []),
    ].join('\n');
    return { data, text };
  }

  // ---- apply
  const redactor = envRedactor({ env, cards });
  // Claude Code reads the local and project scopes from its working directory: a command for one of them, or one
  // with no scope (claude looks in every scope), runs in the project; any other in a neutral folder
  const childCwd = (c: Parameters<typeof changedFile>[0]) => (c.host === 'claude' && c.scope !== 'user' ? projectRoot ?? cwd : os.tmpdir());
  const results = await applyConnect(commands, { resolve, run: deps.run, redact: redactor.redact, timeoutMs: deps.timeoutMs, env, cwdFor: childCwd });
  const ok = results.every((r) => r.ok);
  const lines = [`${head}:`];
  for (const r of results) {
    lines.push(`  ${show(r.argv)}`);
    if (r.skipped) lines.push('      skipped: an earlier command failed');
    else if (r.ok) lines.push('      ok');
    else lines.push(`      FAILED: ${r.error}`);
    for (const stream of [r.stdout, r.stderr]) {
      const outLines = stream.trim().split('\n').filter(Boolean).slice(0, 12);
      for (const l of outLines) lines.push(`      | ${clip(l.replace(/\s+/g, ' ').trim(), 300)}`);
    }
  }
  const done = results.filter((r) => r.ok).map((r) => HOST_LABEL[r.host]);
  if (ok) {
    lines.push(connecting ? `Connected ${subject} to ${sentence(done)}.` : `Disconnected ${subject} from ${sentence(done)}.`, ...notes, ...warnings.map((w) => `warning: ${w}`));
    if (connecting) lines.push(...next.map((n) => `Then: ${n}`));
  } else {
    const first = results.find((r) => r.ok);
    const undoScope = first?.host === 'claude' && scope !== undefined ? ` --scope ${scope}` : '';
    const undo = connecting && first ? ` ${sentence(done)} was changed; undo it with pixelriver services disconnect ${id} --host ${first.host}${undoScope} --apply.` : '';
    lines.push(`Stopped at the first failure; nothing was retried.${undo}`);
  }
  data.results = results.map((r) => ({ host: r.host, display: show(r.argv), ok: r.ok, skipped: r.skipped, code: r.code, ...(r.error ? { error: r.error } : {}), stdout: r.stdout, stderr: r.stderr }));
  data.ok = ok;
  return { data, text: lines.join('\n'), exitCode: ok ? 0 : 1 };
}
