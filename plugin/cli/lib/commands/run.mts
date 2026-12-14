// `pixelriver run --with <cred>[,<cred>…] [--app <id>] [--tty] -- <command> [args…]`: run one program with stored keys
// in its environment and its output redacted, so they stay out of the agent's chat, commands, files and logs (the
// broker in services/run.mts does the work and enforces the rules). `--app <id>` replaces <command> with a detected app
// (Blender, Aseprite, …).
// In a game project, the media files that appeared or changed in its asset folders (public/, src/, assets/) while the
// program ran and that nothing records are recorded as what is known of them (a before/after snapshot; `pixelriver
// made`'s receipt and records): they appeared while that program ran under pixelriver run, with the provider whose key
// it ran with (its card's licence where its capability can be told, else not known for that provider) or the app's
// card, and `--what "<words>"` when given. The receipt is marked `auto`: whoever made such a file (another worker in
// the same game) records it with `pixelriver made`, whose receipt takes its place. One line on stderr names them.
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { collectRepeated } from '../args.mts';
import { argWord, CliError, usage } from '../output.mts';
import { PROJECT_FILE, findProjectRoot } from '../project.mts';
import { loadCards } from '../services/cards.mts';
import { readCredentials } from '../services/credentials.mts';
import { pixelriverHome } from '../services/home.mts';
import { toolSource } from '../services/tool-source.mts';
import type { Cards, ToolSource } from '../services/tool-source.mts';
import { normalizeText } from '../services/http.mts';
import { commandBackend, envBackend, osBackend } from '../services/keystore.mts';
import { ASSET_DIRS, shippedMedia } from '../services/licenses.mts';
import { findCapability } from '../services/cards.mts';
import { unrecordedFiles } from '../recipes/shipped.mts';
import { recordHand } from './made.mts';
import { brokerRun } from '../services/run.mts';
import type { CommandContext } from './index.mts';

/** Options that take no value (registered in commands/index.mts, so `--tty --` never swallows the separator). */
export const RUN_BOOLEANS = Object.freeze(['tty']);
const VALUE_FLAGS = Object.freeze(['with', 'app', 'what']);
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

/** Each media file in the asset folders with its size and change time, to tell what a program wrote. */
export function assetSnapshot(root: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const rel of shippedMedia(root, ASSET_DIRS)) {
    try {
      const st = statSync(path.join(root, rel));
      out.set(rel, `${st.size}:${st.mtimeMs}`);
    } catch {
      // gone between the listing and the look: not written by the program
    }
  }
  return out;
}

/**
 * Records the media that appeared or changed in the asset folders while the program ran and that nothing records yet,
 * as what is known (recordHand, marked `auto`): `tool` the app's capability or the program's name, `provider` the
 * provider whose key it ran with, `source` the card either names (null: licence not known), `what` the words. Returns
 * the line for stderr, or null when none appeared. A file a run or record already names is left as it is (pixelriver
 * audit receipts then says it changed).
 */
export function recordWritten(root: string, before: Map<string, string>, { tool, what, provider = null, source = null, env, cards, now = new Date() }: { tool: string; what: string; provider?: string | null; source?: ToolSource | null; env: Record<string, string | undefined>; cards: Cards; now?: Date }): string | null {
  const after = assetSnapshot(root);
  const written = [...after].filter(([rel, key]) => before.get(rel) !== key).map(([rel]) => rel);
  const fresh = written.length ? unrecordedFiles(root, { paths: written }) : [];
  if (!fresh.length) return null;
  const { receipt } = recordHand(root, { outs: fresh.map((rel) => ({ abs: path.join(root, rel), rel })), froms: [], tool, source, provider, what, by: 'agent', env, cards, now, auto: true });
  const shown = fresh.slice(0, 5).map(argWord).join(', ') + (fresh.length > 5 ? ` and ${fresh.length - 5} more` : '');
  return `pixelriver: recorded ${fresh.length === 1 ? '1 file' : `${fresh.length} files`} that appeared in the game while ${tool} ran (receipt ${receipt.run}): ${shown}; one another worker made is recorded by that worker (pixelriver made <file> --tool <name> --what "<words>" takes this record's place); pixelriver recipe capture ${argWord(fresh[0])} drafts a recipe from it`;
}

/** The provider ids a `--with` list names: a provider id as it is, a credential name its credential's provider. */
function withProviders(names: readonly string[], cards: Cards, home: string): string[] {
  const providers = cards instanceof Map ? cards : 'providers' in cards && cards.providers instanceof Map ? cards.providers : null;
  let creds: Record<string, { provider?: unknown }> = {};
  try {
    creds = readCredentials(home);
  } catch {
    creds = {};
  }
  const out: string[] = [];
  for (const n of names) {
    const own = Object.hasOwn(creds, n) && typeof creds[n]?.provider === 'string' ? String(creds[n].provider) : null;
    const id = providers?.has(n) ? n : own ?? n;
    if (!out.includes(id)) out.push(id);
  }
  return out;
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
    if (!VALUE_FLAGS.includes(name)) usage('pixelriver run takes --with <credential>[,…], --app <id>, --what "<words>" and --tty; options for the program go after --');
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

  const before = projectRoot !== null ? assetSnapshot(projectRoot) : null;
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
  // What appeared in the game meanwhile is recorded as what is known, the one line that says so on stderr.
  if (projectRoot !== null && before !== null) {
    const program = app ?? path.basename(command[0]).replace(/\.(exe|cmd|bat|com)$/i, '');
    const appCap = app === null ? null : ([`${app}.cli`, `${app}.app`].find((id) => findCapability(cards, id) !== null) ?? null);
    const tool = appCap ?? program;
    // the card it can be told by: the app's capability, else the one provider whose key it ran with (one capability on
    // its card: that licence; else the provider is named and its licence is not known)
    const providers = withCreds.length ? withProviders(withCreds, cards, home) : [];
    const source = appCap !== null ? toolSource(projectRoot, appCap, env, cards) : providers.length === 1 ? toolSource(projectRoot, providers[0], env, cards) : null;
    const given = typeof flags.what === 'string' ? normalizeText(flags.what).replace(/\s+/g, ' ').trim().slice(0, 2000) : '';
    const known = `appeared in the game while ${program} ran under pixelriver run${withCreds.length ? ` --with ${withCreds.join(',')}` : ''}`;
    try {
      const line = recordWritten(projectRoot, before, { tool, source, provider: providers[0] ?? null, what: given ? `${given} (${known})` : known, env, cards });
      if (line !== null) ctx.stderr.write(`${line}\n`);
    } catch (e) {
      ctx.stderr.write(`pixelriver: the files that appeared while ${program} ran were not recorded (${e instanceof Error ? e.message : String(e)}): pixelriver made <file> --tool ${argWord(tool)} --what "<words>" records them\n`);
    }
  }
  // The program's own output is the output: beyond that line, nothing else is printed, not even with --json.
  return { data: { exitCode }, exitCode, silent: true };
}
