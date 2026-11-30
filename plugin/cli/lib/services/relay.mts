// Commands PixelRiver relays to the user to run in their own terminal: `keys add` (key entry starts outside the
// sandbox) and `services approve`. They are fully absolute: the Node binary (`process.execPath`) and the stable
// launcher (`$PIXELRIVER_HOME/bin/pixelriver.mjs`, written first when need be), quoted for the platform, with the project as
// `--cwd`. A bare `pixelriver` is on the agent's PATH only (the plugin's bin folder), not on the user's; and cmd.exe looks
// a bare name up in the current folder first, where a sandboxed agent can plant `pixelriver.cmd` or `node.cmd`. An
// absolute command runs the same program from any folder.
//
// A launcher inside the project or a workspace the agent can write would be agent-written code the user runs
// unsandboxed: the gateway refuses to relay then (`home-inside-project`), the CLI adds a warning.
import { existsSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { errorMessage, field } from '../guards.mts';
import { CliError } from '../output.mts';
import { CLI_ROOT, foldCase, getVersion } from '../paths.mts';
import { homePaths } from './home.mts';
import { ensureLauncher } from './launcher.mts';

/** Where the user runs a relayed command, as the gateway (Codex) says it. */
export const RELAY_WHERE_CODEX = "in a terminal outside Codex (not with Codex's `!` shell prefix); any folder works";
/** Where the user runs a relayed command, as the CLI says it (it does not know which agent runs it). */
export const RELAY_WHERE = "in a terminal outside the agent's session (under Codex: not with its `!` shell prefix); any folder works";
/**
 * What only the owner can do, for an error's `owner:` line (the agent relays it word for word): paste a key, or
 * approve a card, on the page the relayed command opens. `card` may be agent-written: its name is one plain line.
 */
const cardLabel = (card: { name?: unknown; id?: unknown } | null | undefined) => String(card?.name ?? card?.id ?? 'the service').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim().slice(0, 80);
export const ownerPastesKey = (card: Parameters<typeof cardLabel>[0]) => `paste the ${cardLabel(card)} key on the page that opens in your browser`;
export const ownerApproves = (card: Parameters<typeof cardLabel>[0]) => `read what ${cardLabel(card)} may do and approve it on the page that opens in your browser`;
/** The fix when PIXELRIVER_HOME is inside the project or a workspace. */
export const HOME_INSIDE_FIX = 'set PIXELRIVER_HOME to a folder outside your projects';

/** Arguments that need no quoting in any shell: names, ids and `--flags`. */
const PLAIN_ARG = /^(?:[A-Za-z0-9][A-Za-z0-9._-]*|--[a-z][a-z0-9-]*)$/;
/** A credential name or provider id (what `keys add` and `services approve` accept). */
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** Characters a relayed command never carries (a path with one is refused rather than shown altered). */
const UNSHOWABLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
/** What cmd.exe would expand or end inside double quotes (`!` only with delayed expansion, but never relied on). */
const CMD_UNSAFE = /["%!]/;

// PowerShell: single quotes are literal; a quote (PowerShell also takes the typographic ones as quotes) is doubled.
const psQuote = (s: string) => `'${s.replace(/['‘’‚‛]/g, '$&$&')}'`;
// sh: single quotes are literal; a quote ends the string, is escaped, and the string starts again.
const shQuote = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
// cmd.exe: double quotes; a trailing backslash is doubled so the program's argv parser does not read \" as a quote.
const cmdQuote = (s: string) => `"${s.endsWith('\\') ? `${s}\\` : s}"`;

const underTest = (e: Record<string, string | undefined> | undefined) => e?.PIXELRIVER_TEST === '1' || Boolean(e?.NODE_TEST_CONTEXT);
/** Two paths name one place: compared without case where the file system ignores it (paths.mts foldCase). */
export const samePath = (a: string, b: string, platform = process.platform) => foldCase(a, platform) === foldCase(b, platform);

/** `p` with its longest existing ancestor resolved to its real path (links and junctions followed). */
function realish(p: string) {
  const tail: string[] = [];
  let cur = path.resolve(p);
  for (;;) {
    try {
      return path.join(realpathSync.native(cur), ...tail.reverse());
    } catch {
      const up = path.dirname(cur);
      if (up === cur) return path.resolve(p);
      tail.push(path.basename(cur));
      cur = up;
    }
  }
}
const within = (child: string, parent: string) => {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
};

/**
 * Is the PixelRiver home (by real path) inside one of `roots` (the project, the session's workspaces)? Then its launcher
 * is a file the agent can write.
 */
export function homeInside(home: string, roots: Array<string | null | undefined>) {
  const h = realish(home);
  return roots.filter((r): r is string => typeof r === 'string' && r !== '').some((r) => within(h, realish(r)));
}

/**
 * The stable launcher, written or refreshed first (best effort). Under tests the real default home is never
 * written. Falls back to the CLI's own absolute path when the launcher is still missing (an unwritable home).
 */
function launcherFor(home: string, env: Record<string, string | undefined>, cliPath: string, ensure: typeof ensureLauncher, userHome: string) {
  const launcher = homePaths(home).launcher;
  const realDefault = samePath(path.resolve(home), path.join(userHome, '.pixelriver'));
  if (!(realDefault && (underTest(env) || underTest(process.env)))) {
    try {
      ensure(home, cliPath, getVersion());
    } catch {
      // an unwritable home: the CLI's own path below still runs
    }
  }
  return existsSync(launcher) ? launcher : cliPath;
}

const unsafePath = () =>
  new CliError('PixelRiver could not build an absolute command for the user (a path holds a control or format character)', 1, {
    error: { code: 'relay-unsafe-path', fix: 'move the project (or PIXELRIVER_HOME) to a folder whose path has only printable characters' },
  });

/**
 * Refuse, before anything is written, a path a relayed command could not show: the project, the home and
 * Node's own path must hold no control or format character.
 */
export function assertRelayablePaths({ home, projectRoot, execPath = process.execPath }: { home?: string; projectRoot?: string | null; execPath?: string }) {
  if ([home, projectRoot, execPath].some((p) => typeof p === 'string' && UNSHOWABLE.test(p))) throw unsafePath();
}

/**
 * The absolute command the user runs for `pixelriver <args>`: on Windows one line for PowerShell (`& '…' '…' …`) and one
 * for Command Prompt (`"…" "…" …`, left out when a path holds `%`, `!` or `"`); elsewhere one sh line.
 * @param args the pixelriver arguments, e.g. `['keys', 'add', 'demo', '--provider', 'demo', '--cwd', root]`
 *   `userHome` (tests): whose `~/.pixelriver` is the real default home, never written under tests
 */
export function userCommand(args: string[], { home, env = process.env, platform = process.platform, execPath = process.execPath, cliPath = path.join(CLI_ROOT, 'pixelriver.mjs'), ensure = ensureLauncher, userHome = os.homedir() }: { home: string; env?: Record<string, string | undefined>; platform?: string; execPath?: string; cliPath?: string; ensure?: typeof ensureLauncher; userHome?: string }): { program: string; platform: string; lines: Array<{ shell: string; command: string }> } {
  const words = args.map(String);
  // Node's path by the rules of the platform the command is for (the one this runs on, except in tests); the
  // launcher, a file on this computer, by this computer's
  const absoluteForPlatform = (platform === 'win32' ? path.win32 : path.posix).isAbsolute;
  if (!absoluteForPlatform(execPath) || [execPath, home, ...words].some((w) => w === '' || UNSHOWABLE.test(w))) throw unsafePath();
  const program = launcherFor(home, env, cliPath, ensure, userHome);
  if (!path.isAbsolute(program) || UNSHOWABLE.test(program)) throw unsafePath();
  const arg = (quote: (w: string) => string) => (w: string) => (PLAIN_ARG.test(w) ? w : quote(w));
  if (platform !== 'win32') return { program, platform, lines: [{ shell: 'sh', command: [shQuote(execPath), shQuote(program), ...words.map(arg(shQuote))].join(' ') }] };
  const lines = [{ shell: 'PowerShell', command: ['&', psQuote(execPath), psQuote(program), ...words.map(arg(psQuote))].join(' ') }];
  if (![execPath, program, ...words].some((w) => CMD_UNSAFE.test(w))) lines.push({ shell: 'Command Prompt', command: [cmdQuote(execPath), cmdQuote(program), ...words.map(arg(cmdQuote))].join(' ') });
  return { program, platform, lines };
}

/** A Markdown code span for `s`: a backtick fence longer than any backtick run in it (padded when it starts or ends with one). */
export function codeSpan(s: string) {
  const longest = Math.max(0, ...[...String(s).matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(longest + 1);
  const pad = /^`|`$/.test(s) ? ' ' : '';
  return `${fence}${pad}${s}${pad}${fence}`;
}

/**
 * A relayed command as text: one code span, or on Windows `in PowerShell: …; in Command Prompt: …` (with a note when
 * the Command Prompt form had to be left out).
 */
export function relayText(cmd: ReturnType<typeof userCommand>) {
  if (cmd.lines.length === 1 && cmd.lines[0].shell === 'sh') return codeSpan(cmd.lines[0].command);
  const text = cmd.lines.map((l) => `in ${l.shell}: ${codeSpan(l.command)}`).join('; ');
  return cmd.platform === 'win32' && cmd.lines.length === 1 ? `${text} (use PowerShell: Command Prompt would expand the %, ! or " in this path)` : text;
}

/**
 * Check the home against the project and workspaces: with `refuse` (the gateway) a home inside them is an error
 * (`home-inside-project`), else a warning appended to the relayed text. The gateway also runs it before it opens a key
 * page itself: a home the agent can write holds the page tickets, the approvals and the credential records.
 * @returns '' or the warning
 */
export function homeCheck(ctx: { home: string; projectRoot?: string | null; workspaces?: string[]; refuse?: boolean }): string {
  if (!homeInside(ctx.home, [ctx.projectRoot, ...(ctx.workspaces ?? [])])) return '';
  if (ctx.refuse) {
    throw new CliError('PixelRiver does not relay this command: PIXELRIVER_HOME is inside the project or the session workspace, so the launcher it would run is a file the agent can change', 1, {
      error: { code: 'home-inside-project', fix: HOME_INSIDE_FIX },
    });
  }
  return ` (warning: home-inside-project: PIXELRIVER_HOME is inside the project, so an agent could change the launcher this command runs: ${HOME_INSIDE_FIX})`;
}

function checkName(value: unknown) {
  if (typeof value !== 'string' || !NAME_RE.test(value)) {
    throw new CliError('PixelRiver could not build the command for the user: a credential name or provider id is not lowercase letters, digits and dashes', 1, {
      error: { code: 'relay-invalid-name', fix: 'fix the name in pixelriver/project.json (services.<id>.credential) or the card id' },
    });
  }
  return value;
}

export type RelayContext = { home: string, env?: Record<string, string|undefined>, projectRoot?: string|null, workspaces?: string[], refuse?: boolean,
  where?: string, platform?: string, execPath?: string, ensure?: typeof ensureLauncher };

/**
 * `pixelriver keys add <name> --provider <id> [--cwd <project>]` as the user runs it.
 */
export function keysAddRelay(name: string, provider: string, ctx: RelayContext) {
  const args = ['keys', 'add', checkName(name), '--provider', checkName(provider), ...(ctx.projectRoot ? ['--cwd', ctx.projectRoot] : [])];
  const warning = homeCheck(ctx);
  return relayText(userCommand(args, ctx)) + warning;
}

/**
 * `pixelriver services approve <id> [--cwd <project>]` as the user runs it.
 */
export function approveRelay(id: string, ctx: RelayContext) {
  const args = ['services', 'approve', checkName(id), ...(ctx.projectRoot ? ['--cwd', ctx.projectRoot] : [])];
  const warning = homeCheck(ctx);
  return relayText(userCommand(args, ctx)) + warning;
}

/**
 * A relayed command, or, when it cannot be built, a second note that says why (the caller keeps its real error).
 */
export function relayOr(build: () => string) {
  try {
    return build();
  } catch (err) {
    const e = field(field(err, 'details'), 'error') ?? {};
    return `(PixelRiver could not show the command: ${field(e, 'code') ?? 'error'}: ${errorMessage(err) ?? err}${field(e, 'fix') ? `; fix: ${field(e, 'fix')}` : ''})`;
  }
}
