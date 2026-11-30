// `pixelriver run --with <cred>[,<cred>…] [--app <id>] [--tty] -- <command> [args…]`: run one program with stored keys
// in its environment and its output redacted, so they stay out of the agent's chat, commands, files and logs (the
// broker in services/run.mts does the work and enforces the rules). `--app <id>` replaces <command> with a detected app
// (Blender, Aseprite, …).
import { existsSync } from 'node:fs';
import path from 'node:path';
import { collectRepeated } from '../args.mts';
import { CliError, usage } from '../output.mts';
import { PROJECT_FILE, findProjectRoot } from '../project.mts';
import { loadCards } from '../services/cards.mts';
import { pixelriverHome } from '../services/home.mts';
import { normalizeText } from '../services/http.mts';
import { commandBackend, envBackend, osBackend } from '../services/keystore.mts';
import { brokerRun } from '../services/run.mts';
import type { CommandContext } from './index.mts';

/** Options that take no value (registered in commands/index.mts, so `--tty --` never swallows the separator). */
export const RUN_BOOLEANS = Object.freeze(['tty']);
const VALUE_FLAGS = Object.freeze(['with', 'app']);
const GLOBAL_FLAGS = Object.freeze(['json', 'cwd', 'help']);
/** What tests may inject into the broker. */
const DEPS = Object.freeze(['backends', 'detectApp', 'spawn', 'signals', 'idleMs', 'platform', 'exclude', 'appPathOpts']);

/** A path as Git Bash writes a Windows one (`C:/…`, forward slash after the drive). */
const MSYS_PATH_RE = /^([A-Za-z]):\//;
/** The program folders `EXEPATH` may name inside the Git folder (`…\Git\bin`, `…\Git\cmd`, `…\Git\mingw64\bin`). */
const GIT_BIN_RE = /\/(?:(?:usr|mingw(?:32|64)|clang(?:32|64|arm64)|ucrt64)\/)?(?:bin|cmd)$/i;

/**
 * The first program argument Git Bash (MSYS, `MSYSTEM` set) rewrote from a `/switch`, or null. Git Bash turns an
 * argument that starts with `/` into a Windows path before node sees it: `/R` arrives as `R:/`, `/Ewav` as
 * `C:/Program Files/Git/Ewav`, `/O/out` as `O:/out`, and a Windows program then gets switches nobody wrote (FL Studio
 * opened its window and waited instead of rendering). Such an argument is on a drive that does not exist, or inside
 * the Git folder (named by `EXEPATH`) at a path that does not exist, also with a PATHEXT extension (`/usr/bin/env`
 * arrives as `C:/Program Files/Git/usr/bin/env`, which is `env.exe` and passes). A path Git Bash converted on purpose
 * (`/c/work/a.blend` arriving as `C:/work/a.blend`) exists and passes. A switch on a drive that exists (`/C` as
 * `C:/`) cannot be told from that drive and passes. Only on Windows under Git Bash.
 */
export function rewrittenArg(
  args: string[],
  { env = process.env, platform = process.platform, exists = existsSync }: { env?: Record<string, string | undefined>; platform?: string; exists?: (p: string) => boolean } = {},
): string | null {
  if (platform !== 'win32' || typeof env.MSYSTEM !== 'string' || env.MSYSTEM === '') return null;
  const exe = typeof env.EXEPATH === 'string' && env.EXEPATH !== '' ? env.EXEPATH.replace(/\\/g, '/').replace(/\/+$/, '') : null;
  const root = exe === null ? null : exe.replace(GIT_BIN_RE, '');
  // a drive root is never the Git folder: every new file on that drive would look rewritten
  const gitRoot = root !== null && !/^[A-Za-z]:$/.test(root) ? `${root.toLowerCase()}/` : null;
  // Windows' own default when PATHEXT is unset
  const exts = (typeof env.PATHEXT === 'string' && env.PATHEXT !== '' ? env.PATHEXT : '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  const present = (p: string) => exists(p) || exts.some((x) => exists(`${p}${x}`));
  for (const arg of args) {
    const m = MSYS_PATH_RE.exec(arg);
    if (!m) continue;
    if (!exists(`${m[1]}:/`)) return arg;
    if (gitRoot !== null && arg.toLowerCase().startsWith(gitRoot) && !present(arg)) return arg;
  }
  return null;
}

function rewrittenError(arg: string, env: Record<string, string | undefined>): CliError {
  const shown = `"${normalizeText(arg).replace(/\s+/g, ' ').slice(0, 120)}"`;
  const message = `${shown} looks like an argument Git Bash (MSYSTEM=${normalizeText(env.MSYSTEM ?? '').slice(0, 20)}) rewrote from a /switch into a Windows path, so nothing was run`;
  const fix = 'write a switch that starts with / with two slashes (//R //Emp3), run the command from PowerShell, or set MSYS_NO_PATHCONV=1 for this command';
  return new CliError(message, 2, { error: { code: 'arg-path-rewritten', message, fix } });
}

/** @param ctx */
export async function run(ctx: CommandContext & { env?: Record<string, string | undefined>; deps?: Record<string, any> }) {
  const { flags } = ctx;
  for (const [name, value] of Object.entries(flags)) {
    if (GLOBAL_FLAGS.includes(name)) continue;
    if (RUN_BOOLEANS.includes(name)) {
      if (typeof value !== 'boolean') usage(`--${name} takes no value`);
      continue;
    }
    // The option itself is not echoed: a mistyped flag may hold anything.
    if (!VALUE_FLAGS.includes(name)) usage('pixelriver run takes --with <credential>[,…], --app <id> and --tty; options for the program go after --');
    if (typeof value !== 'string' || value === '') usage(`--${name} needs a value`);
  }
  const raw = Array.isArray(ctx.rawArgv) ? ctx.rawArgv : [];
  const sep = raw.indexOf('--');
  const command = sep >= 0 ? raw.slice(sep + 1) : [];
  // Everything after -- belongs to the program; nothing may sit between the options and the separator.
  if (ctx.argv.length !== command.length) usage('put -- before the program: pixelriver run --with <credential> -- <command> [args…]');

  // --with repeats (parseArgs keeps only the last one) and takes comma-separated lists.
  const repeated = collectRepeated(raw, 'with');
  const withCreds = (repeated.length ? repeated : typeof flags.with === 'string' ? [flags.with] : [])
    .flatMap((v) => v.split(','))
    .map((v) => v.trim())
    .filter(Boolean);
  const app = typeof flags.app === 'string' ? flags.app : null;
  if (withCreds.length === 0 && app === null) {
    usage('pixelriver run needs --with <credential> (keys for the program) or --app <id> (a detected app): pixelriver run --with <credential> -- <command> [args…]');
  }
  if (app === null && command.length === 0) usage('put the program after --: pixelriver run --with <credential> -- <command> [args…]');

  const env = ctx.env ?? process.env;
  const deps = ctx.deps ?? {};
  // Before anything is looked up or run: a switch Git Bash rewrote would reach the program as a path.
  const rewritten = rewrittenArg(command, { env, platform: deps.platform ?? process.platform, exists: deps.exists ?? existsSync });
  if (rewritten !== null) throw rewrittenError(rewritten, env);
  const home = pixelriverHome(env);
  const root = findProjectRoot(ctx.cwd);
  const projectRoot = existsSync(path.join(root, PROJECT_FILE)) ? root : null;
  const cards = deps.cards ?? loadCards({ home, projectRoot });
  const backends = deps.backends ?? { os: osBackend({ env, home, cwd: ctx.cwd }), env: envBackend({ env }), command: commandBackend({ env, cwd: ctx.cwd }) };
  const injected = Object.fromEntries(DEPS.filter((k) => deps[k] !== undefined && k !== 'backends').map((k) => [k, deps[k]]));

  const exitCode = await brokerRun({
    withCreds,
    app,
    tty: flags.tty === true,
    cmd: app === null ? command[0] : undefined,
    args: app === null ? command.slice(1) : command,
    cwd: ctx.cwd,
    projectRoot,
    cards,
    home,
    env,
    backends,
    stdout: ctx.stdout,
    stderr: ctx.stderr,
    ...injected,
  });
  // The program's own output is the output: nothing else is printed, not even with --json.
  return { data: { exitCode }, exitCode, silent: true };
}
