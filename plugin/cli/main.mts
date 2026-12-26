// The PixelRiver CLI: main() and the help index. The entry point is pixelriver.mjs beside it, which checks the Node
// version and then loads this file. Zero runtime dependencies (js-yaml is vendored).
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from './lib/args.mts';
import { HELP_MAX_WIDTH, alignedIndex, commandAreas, commandHelp, formRow, indexColumns, nearestCommand, plainIndex, wrapLine } from './lib/help.mts';
import type { IndexArea } from './lib/help.mts';
import { CliError, emit, endQuietlyOnClosedPipe, escapeLine, setFinalExitCode, style, styleLabels } from './lib/output.mts';
import { getVersion } from './lib/paths.mts';
import { newerCli, refreshLauncher } from './lib/cli-start.mts';
import { COMMANDS, COMMAND_ABOUT, COMMAND_AREAS, OWN_VALUE_REFUSAL, findCommand, formsFor, subcommandForms } from './lib/commands/index.mts';

/** The --help line of the global options, in both indexes. */
const HELP_OPTION = '  --help, -h    show the command index (--help --all: every form; pixelriver <command> --help: one command\'s forms; pixelriver <command> <subcommand> --help: one in full; pixelriver <command> --help --all: every one in full)';

/**
 * `pixelriver --help`: the command index, one line per command under its area (its name, then what it does and its main
 * forms from commands/index.mts COMMAND_ABOUT, at most help.mts INDEX_LINE characters), so a new form never makes it
 * longer. `all` (`pixelriver --help --all`) gives the form index instead: every command form on a line of its own (its
 * usage without the CLI name, then the first sentence of what it does). `pixelriver <command> --help` prints
 * every form of one command. With `tty` (a person at a terminal) the same lines are laid out for reading: the descriptions
 * aligned to one column, every sentence around the index wrapped to the same columns (help.mts indexColumns), and
 * `heading` styles each area's heading; without it the bytes are the ones a pipe and an agent get.
 */
export function helpText({ tty = false, width, heading, all = false }: { tty?: boolean; width?: number; heading?: (title: string) => string; all?: boolean } = {}) {
  const cols = indexColumns(width ?? HELP_MAX_WIDTH);
  const visible = COMMANDS.filter((c) => !c.hidden);
  const areas: IndexArea[] = all
    ? COMMAND_AREAS.map(({ title, names }) => ({ title, rows: visible.filter((c) => names.includes(c.name)).map(formRow) }))
    : commandAreas(COMMANDS, COMMAND_AREAS, COMMAND_ABOUT);
  const unlisted = visible.filter((c) => !COMMAND_AREAS.some((a) => a.names.includes(c.name)));
  if (all && unlisted.length) areas.push({ title: 'Other', rows: unlisted.map(formRow) });
  const sentence = (text: string) => (tty ? wrapLine(text, cols) : text);
  const lines = [
    `pixelriver ${getVersion()} — PixelRiver game-development helper`,
    '',
    'Usage: pixelriver <command> [options]',
    sentence(all
      ? 'For every option behind […], run pixelriver <command> <subcommand> --help. Example · pixelriver wiki log --help.'
      : 'Start with pixelriver status in a game folder. Search the commands below or run pixelriver <command> --help.'),
    '',
    sentence(all
      ? 'Commands, each run as pixelriver <form> (the form\'s usage, then the first sentence of what it does; a usage ending in […] is cut here):'
      : 'Commands, one line each (what it does and its main forms; pixelriver <command> --help prints every form of one):'),
    ...(tty ? alignedIndex(areas, { width, heading }) : plainIndex(areas)),
    '',
    sentence(all
      ? 'pixelriver <command> <subcommand> --help for one form in full, pixelriver <command> --help --all for every form of that command.'
      : 'pixelriver --help --all lists every form of every command, one line each.'),
    '',
    'Global options:',
    '  --json        machine-readable JSON output',
    '  --cwd <dir>   run as if started in <dir> (default: current directory)',
    ...(tty ? wrapLine(HELP_OPTION, cols, 14).split('\n') : [HELP_OPTION]),
    '  --version     print the CLI version',
    '',
    sentence('Exit codes: 0 success, 1 failure, 2 usage error, 3 not enough credits (services balance --need).'),
  ];
  return lines.join('\n');
}

/**
 * `pixelriver <command> --help`: every form of one command, its summary in short (help.mts commandHelp).
 * @param [opts] `width`: wrap to a terminal of that many columns; `full` (`--help --all`): every summary and detail whole
 */
export function commandHelpText(name: string, opts: { width?: number; full?: boolean } = {}) {
  return commandHelp(COMMANDS, name, opts);
}

/**
 * `pixelriver <command> <subcommand> --help`: that subcommand's forms in full (usage, summary and their details), then
 * one line naming the help of the whole command. Null when `sub` is no subcommand of the command (the full text is
 * printed then).
 * @param [opts] `width`: wrap to a terminal of that many columns
 */
export function subcommandHelpText(name: string, sub: string | undefined, opts: { width?: number } = {}) {
  const forms = subcommandForms(name, sub);
  if (!forms.length) return null;
  return `${commandHelp(forms, name, { ...opts, full: true })}\npixelriver ${name} --help prints every form of ${name}.\n`;
}

/** Flags every command takes. */
const GLOBAL_BOOLEANS = ['json', 'help'];
const GLOBAL_VALUES = ['cwd'];

/**
 * Refuse what the global flags cannot mean: a value given to --json, --help or --version (`--json=true`), and --cwd
 * without a folder. The message never repeats the value, which may be a secret typed by mistake. A command in
 * OWN_VALUE_REFUSAL refuses a value on --json or --help itself.
 */
function checkGlobalFlags(flags: Record<string, string | boolean>, command: string | undefined) {
  for (const name of command !== undefined && OWN_VALUE_REFUSAL.includes(command) ? ['version'] : ['json', 'help', 'version']) {
    if (typeof flags[name] === 'string') throw new CliError(`--${name} takes no value`, 2);
  }
  if (flags.cwd !== undefined && (typeof flags.cwd !== 'string' || !flags.cwd.trim())) throw new CliError('--cwd needs a folder: --cwd <dir>', 2);
}

/**
 * For a command form that declares its `flags` (commands/index.mts CommandSpec), refuse a flag it does not take, a value
 * given to one of its booleans and a value flag without a value, naming the flags it takes.
 * @param name the command
 * @param positionals the words after the command name
 */
function checkFormFlags(name: string, positionals: string[], flags: Record<string, string | boolean>) {
  const forms = formsFor(name, positionals);
  if (!forms.length || !forms.every((f) => Array.isArray(f.flags))) return;
  const booleans = new Set([...GLOBAL_BOOLEANS, ...forms.flatMap((f) => f.boolean ?? [])]);
  const values = new Set([...GLOBAL_VALUES, ...forms.flatMap((f) => f.flags)]);
  const sub = positionals[0];
  const label = sub !== undefined && forms.every((f) => f.usage.startsWith(`${name} ${sub}`)) ? `pixelriver ${name} ${sub}` : `pixelriver ${name}`;
  const takes = () => [...booleans, ...[...values].map((v) => `${v} <value>`)].map((f) => `--${f}`).join(', ');
  for (const [key, value] of Object.entries(flags)) {
    if (booleans.has(key)) {
      if (typeof value === 'string') throw new CliError(`--${key} takes no value in ${label}`, 2);
    } else if (values.has(key)) {
      if (typeof value !== 'string') throw new CliError(`--${key} needs a value in ${label}`, 2);
    } else {
      throw new CliError(`Unknown option --${key} for ${label} (it takes ${takes()})`, 2, { error: { code: 'unknown-option', fix: `run pixelriver ${name} --help for its options` } });
    }
  }
}

/**
 * The --json error object: `error` holds the message, or, when the error carries a structured `error` (code, fix), that
 * object with the message added; `message` always holds the message too.
 * @param code exit code
 */
function errorJson(message: string, code: number, details: object | undefined) {
  const extra: Record<string, unknown> = { ...details };
  const structured = extra.error && typeof extra.error === 'object' ? { error: { message, ...extra.error } } : {};
  return { ok: false, error: message, code, ...extra, ...structured, message };
}

/**
 * Report a failed command and give its exit code. On stderr: `pixelriver: error: <message>`, then, when the error
 * carries them, `owner: <what only the owner can do next>` (the agent relays it word for word and does not try it
 * itself) and `fix: <one action for the agent>`. Each is one line: an untrusted name in a message can never forge an
 * owner:, fix: or error: line, and spaces stay exact, so a relayed command's paths are shown verbatim. Under --json the
 * same texts go to stdout as `error.message`, `error.owner` and `error.fix`, and stderr holds the error line alone.
 * @returns the exit code
 */
export function reportError(err: unknown, { json = false, stdout, stderr, env = process.env }: {
    json?: boolean; stdout: { write(s: string): any }; stderr: { write(s: string): any; isTTY?: boolean };
    env?: Record<string, string | undefined>;
  }): number {
  const known = err instanceof CliError;
  const code = known ? err.code : 1;
  setFinalExitCode(code);
  const stack = err && typeof err === 'object' && 'stack' in err ? err.stack : undefined;
  const message = known ? err.message : `Unexpected error: ${stack || err}`;
  // the error's own details (a CliError's code, owner and fix) go into the --json object
  const details = err && typeof err === 'object' && 'details' in err && err.details && typeof err.details === 'object' ? err.details : undefined;
  if (json) stdout.write(JSON.stringify(errorJson(message, code, details), null, 2) + '\n');
  stderr.write(`pixelriver: ${style(stderr, 'error', 'error:', env)} ${known ? escapeLine(message) : message}\n`);
  for (const key of ['owner', 'fix']) {
    const value = known ? (err.details?.error?.[key] ?? err.details?.[key]) : undefined;
    if (!json && typeof value === 'string' && value.trim()) stderr.write(`${style(stderr, 'strong', `${key}:`, env)} ${escapeLine(value)}\n`);
  }
  return code;
}

/**
 * @param argv arguments after `node pixelriver.mjs`
 *   `env` (default process.env) picks the PixelRiver home for the launcher refresh and, when given, is passed to the command.
 * @returns exit code
 */
export async function main(argv: string[], io: { stdout?: { write(s: string): any; isTTY?: boolean; columns?: number }; stderr?: { write(s: string): any }; cwd?: string; env?: Record<string, string | undefined> } = {}): Promise<number> {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const env = io.env ?? process.env;
  // a reader that stops early (`pixelriver … | head`) ends the run quietly, never with an EPIPE stack trace: with the
  // command's exit code once its work is done (each return below records it before the last output), else 141
  setFinalExitCode(null);
  if (!io.stdout) endQuietlyOnClosedPipe(process.stdout);
  if (!io.stderr) endQuietlyOnClosedPipe(process.stderr);
  await refreshLauncher(env);
  // A session keeps the PixelRiver it loaded; a newer installed one takes the command (its skills load on the next start).
  const newer = await newerCli(io.env ?? process.env);
  if (newer) {
    let mod = null;
    try {
      mod = await import(pathToFileURL(newer.cliPath).href);
    } catch {
      // the newer copy would not load: this one runs the command
    }
    if (typeof mod?.main === 'function') {
      process.env.PIXELRIVER_HANDED_OFF = getVersion();
      if (argv[0] === 'status') stderr.write(`note: this session loaded PixelRiver ${getVersion()}; the newer installed ${newer.version} runs its commands (its skills load when the session restarts)\n`);
      return mod.main(argv, io);
    }
  }
  let { _, flags } = parseArgs(argv);
  // A command may declare extra boolean flags (so `--stdin <name>` never swallows the name): parse again with them.
  const extraBooleans = COMMANDS.filter((c) => c.name === _[0]).flatMap((c) => c.boolean ?? []);
  if (extraBooleans.length) {
    const again = parseArgs(argv, { boolean: extraBooleans });
    if (again._[0] === _[0]) ({ _, flags } = again);
  }
  // `pixelriver help [<command>]` is `pixelriver [<command>] --help`
  if (_[0] === 'help') {
    _ = _.slice(1);
    flags = { ...flags, help: true };
  }
  const json = flags.json === true;

  try {
    checkGlobalFlags(flags, _[0]);
    if (flags.version === true && _.length === 0) {
      setFinalExitCode(0);
      if (json) emit({ version: getVersion() }, { json: true, stream: stdout });
      else stdout.write(getVersion() + '\n');
      return 0;
    }
    const name = _[0];
    // for a person at a terminal the index is laid out for reading; a pipe and an agent get the plain lines
    // `--help --all`: the form index, every form on a line of its own
    const all = flags.help === true && flags.all === true;
    const helpFor = (stream: { write(s: string): unknown; isTTY?: boolean; columns?: number }) => (stream.isTTY ? helpText({ all, tty: true, width: Number.isInteger(stream.columns) ? stream.columns : undefined, heading: (t) => style(stream, 'strong', t, env) }) : helpText({ all }));
    if (!name || (flags.help === true && !findCommand(name))) {
      if (!name && flags.help !== true) {
        setFinalExitCode(2);
        stderr.write(helpFor(stderr) + '\n');
        return 2;
      }
      const code = name && !findCommand(name) ? 2 : 0;
      setFinalExitCode(code);
      if (json) emit({ help: helpText({ all }) }, { json: true, stream: stdout });
      else stdout.write(helpFor(stdout) + '\n');
      return code;
    }
    const spec = findCommand(name);
    if (!spec) {
      const near = nearestCommand(name, [...new Set(COMMANDS.filter((c) => !c.hidden).map((c) => c.name))]);
      throw new CliError(`unknown command "${name}"`, 2, { error: { code: 'unknown-command', fix: `${near ? `did you mean "${near}"? ` : ''}run pixelriver --help for the command list` } });
    }
    if (flags.help === true) {
      // `pixelriver wiki verdict --help`: the subcommand's own forms in full, not the whole command's; `wiki --help --all`:
      // every form of the command in full
      const sub = subcommandForms(name, _[1]).length ? _[1] : undefined;
      const text = (opts: { width?: number }) => subcommandHelpText(name, sub, opts) ?? commandHelpText(name, { ...opts, full: all });
      setFinalExitCode(0);
      if (json) emit({ command: name, ...(sub !== undefined ? { subcommand: sub } : {}), help: text({}) }, { json: true, stream: stdout });
      else stdout.write(text(stdout.isTTY && Number.isInteger(stdout.columns) ? { width: stdout.columns } : {}));
      return 0;
    }
    checkFormFlags(name, _.slice(1), flags);
    const cwd = path.resolve(io.cwd ?? process.cwd(), typeof flags.cwd === 'string' ? flags.cwd : '.');
    // the form the words select brings its own module (`hold check`, and `hold "<words>"`, the owner's pause)
    const mod = await (formsFor(name, _.slice(1))[0] ?? spec).load();
    const result = await mod.run({ argv: _.slice(1), rawArgv: argv, flags, cwd, json, stdout, stderr, ...(io.env ? { env: io.env } : {}) });
    // `silent`: the command chose to print nothing at all (e.g. the session-start hook outside a project);
    // `textOnly`: it prints its text even under --json (the hook's output has a fixed size budget).
    // a person at a terminal sees the labels (error:, warn, fix:, owner:, next:) in weight; JSON and hook text never
    const text = !json && !result.textOnly && typeof result.text === 'string' ? styleLabels(stdout, result.text, env) : result.text;
    const code = result.exitCode ?? 0;
    setFinalExitCode(code);
    if (!result.silent) emit(result.data, { json: json && !result.textOnly, text, stream: stdout });
    return code;
  } catch (err) {
    return reportError(err, { json, stdout, stderr, env });
  }
}
