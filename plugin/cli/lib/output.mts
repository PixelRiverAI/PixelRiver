// Output helpers: JSON vs human text, typed CLI failures, and how much of a command's text a host shows an agent.
import { createRequire } from 'node:module';
import type * as Yaml from '../vendor/js-yaml.mjs';

/**
 * The vendored js-yaml, loaded on first use: only formatHuman prints YAML, and the hooks, which load this module on
 * every tool call (for CliError), never do.
 */
let yaml: typeof Yaml | null = null;
const loadYaml = (): typeof Yaml => (yaml ??= createRequire(import.meta.url)('../vendor/js-yaml.mjs'));

/**
 * How much of one command's output each host shows the agent that ran it, and the budget PixelRiver's agent-facing text
 * is sized to (output-budget.test.mts holds every agent-facing command to it at 1,000 learnings, decisions and tasks).
 * - Claude Code: the Bash tool reads back about 30,000 characters inline (BASH_MAX_OUTPUT_LENGTH, default 30000, at most
 *   150000, or the bashOutputMaxChars setting); past that the agent gets a file path and a preview of only the first 2,000
 *   characters (code.claude.com/docs/en/env-vars, and tools-reference "Output limits"). Checked 2026-11-15.
 * - Codex: a tool's output reaches the model cut to the model's truncation_policy, 10,000 tokens for every model in
 *   codex-rs/models-manager/models.json, at about 4 bytes a token (codex-rs/utils/string truncate.rs
 *   APPROX_BYTES_PER_TOKEN), so about 40,000 bytes, its middle cut out (head and tail kept); a model missing from that
 *   list gets 10,000 bytes (model_info.rs), and tool_output_token_limit in config.toml changes it. Checked 2026-11-15.
 * The budget sits under the smaller of the two (Claude Code's 30,000 characters) with room for the host's own framing and
 * for text a command prints around it; Codex's 40,000 bytes hold it too, as long as the text stays mostly ASCII.
 */
export const HOST_OUTPUT = Object.freeze({ claudeCodeChars: 30_000, codexTokens: 10_000, codexBytes: 40_000 });
/** Characters an agent-facing command prints at most without --all (wiki brief's BRIEF_MAX is this budget). */
export const AGENT_OUTPUT_BUDGET = 24_000;

/** What a CliError carries for --json: `error` holds the code, the owner line and the fix line. */
export type CliErrorDetails = { error?: { code?: string; owner?: string; fix?: string; [key: string]: unknown }; [key: string]: unknown };

export class CliError extends Error {
  code: number;
  details: CliErrorDetails | undefined;
  /**
   * @param message one sentence that starts lower-case and has no full stop
   * @param [code] exit code (1 failure, 2 usage)
   * @param [details] extra machine-readable fields for --json output. `details.error` may hold `code`,
   *   `owner` (what only the owner can do next: one sentence the agent relays word for word and does not try itself)
   *   and `fix` (one action for the agent); the CLI prints them as `owner:` and `fix:` lines after the error.
   */
  constructor(message: string, code: number = 1, details: CliErrorDetails | undefined = undefined) {
    super(message);
    this.name = 'CliError';
    this.code = code;
    this.details = details;
  }
}

/** Throw a CliError (caught by the CLI entry point). */
export function fail(message: string, code: number = 1, details: CliErrorDetails | undefined = undefined): never {
  throw new CliError(message, code, details);
}

/** Usage error (exit 2). */
export function usage(message: string): never {
  throw new CliError(message, 2);
}

const SHORT_ESCAPES: Readonly<Record<string, string>> = Object.freeze({ '\n': '\\n', '\r': '\\r', '\t': '\\t' });
/**
 * One line of an error report (`error: …`, `fix: …`): control, format and line/paragraph separator characters become
 * visible escapes (`\n`, `\u{202E}`), so text from an untrusted source (a credential name in pixelriver/project.json, a
 * vendor answer) can never start a line of its own; other characters, spaces included, are kept as they are (a
 * relayed command's paths must stay exact).
 */
export function escapeLine(text: unknown): string {
  return String(text ?? '')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => SHORT_ESCAPES[c] ?? `\\u{${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}}`)
    .trim();
}

/**
 * A value as a printed command line takes it (a path, an input's words): as it is when plain, else on one line
 * (escapeLine) in double quotes, with what a shell reads inside them (`"`, `\`, `$`, a backquote) escaped, so a pasted
 * line passes it as one word.
 */
export const argWord = (v: string) => (/^[A-Za-z0-9_.,:/=+@-]+$/.test(v) ? v : `"${escapeLine(v).replace(/["\\$`]/g, '\\$&')}"`);

/** Nouns whose plural is not the singular plus "s". */
const PLURALS: Readonly<Record<string, string>> = Object.freeze({ entry: 'entries', query: 'queries', match: 'matches' });

/**
 * A number with its noun in the right number: `count(1, 'page')` is "1 page", `count(15, 'page')` "15 pages",
 * `count(2, 'entry')` "2 entries". `plural` names an irregular one.
 * @param word the singular
 */
export function count(n: number, word: string, plural: string = PLURALS[word] ?? `${word}s`) {
  return `${n} ${n === 1 ? word : plural}`;
}

/** The three styles terminal text takes for a person: the escape sequence that opens each. */
const STYLES = Object.freeze({ error: '\x1b[1;31m', warn: '\x1b[33m', strong: '\x1b[1m' });
const RESET = '\x1b[0m';

/**
 * Does `stream` show styles: a terminal, with NO_COLOR unset and TERM not "dumb"? A pipe, a file and an agent's tool
 * never do, so the bytes they read hold no escape sequence.
 */
export function styled(stream: { isTTY?: boolean } | null | undefined, env: Record<string, string | undefined> = process.env) {
  return Boolean(stream?.isTTY) && !(typeof env?.NO_COLOR === 'string' && env.NO_COLOR !== '') && env?.TERM !== 'dumb';
}

/**
 * `text` in one of the three styles when `stream` shows them (`styled`), else unchanged: `error` bold red, `warn`
 * yellow, `strong` bold (the `fix:`, `owner:` and `next:` labels and headings).
 */
export function style(stream: { isTTY?: boolean } | null | undefined, kind: 'error' | 'warn' | 'strong', text: string, env: Record<string, string | undefined> = process.env) {
  return styled(stream, env) && STYLES[kind] ? `${STYLES[kind]}${text}${RESET}` : text;
}

/** A line that opens with one of the labels a person scans for, and the style that label takes. */
const LABEL_RE = /^(\s*)(error:|warn\b|fix:|owner:|next:|do now:)/;
const LABEL_STYLE: Readonly<Record<string, 'error' | 'warn'>> = Object.freeze({ 'error:': 'error', warn: 'warn' });

/**
 * A command's text for a person: on a stream that shows styles, the label that opens a line (`error:`, `warn`, `fix:`,
 * `owner:`, `next:`, `do now:`) takes its style; any other stream gets the text unchanged.
 */
export function styleLabels(stream: { isTTY?: boolean } | null | undefined, text: string, env: Record<string, string | undefined> = process.env) {
  if (!styled(stream, env)) return text;
  return text.split('\n').map((line) => line.replace(LABEL_RE, (_, lead: string, label: string) => `${lead}${style(stream, LABEL_STYLE[label] ?? 'strong', label, env)}`)).join('\n');
}

/** A stream that can report a write error (process.stdout and process.stderr). */
type ErrorStream = { on(event: 'error', listener: (err: unknown) => void): unknown };
/** Streams already watched by endQuietlyOnClosedPipe. */
const watchedPipes = new WeakSet<object>();

/** Whether `err` says the reader of a pipe went away (EPIPE: `pixelriver … | head`). */
export function isClosedPipe(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'EPIPE';
}

/** The exit code of a run cut off by a closed pipe before its work was done: 128 + SIGPIPE (13), as a shell reports it. */
export const CLOSED_PIPE_EXIT = 141;
/**
 * Where the finished command's exit code is kept: on the global object under a registered symbol, so a newer CLI a
 * session hands a command to (its own copy of this module) and this one read the same value.
 */
const FINAL_CODE = Symbol.for('pixelriver.finalExitCode');

/**
 * Record that the command's work is done and `code` is its exit code (null: a new run, nothing done yet). main() calls
 * it before the run's last output, so a reader that goes away during that output ends the run with this code.
 */
export function setFinalExitCode(code: number | null): void {
  Reflect.set(globalThis, FINAL_CODE, code);
}

/** The exit code setFinalExitCode recorded for this run, or null while the command is still at work. */
export function finalExitCode(): number | null {
  const code: unknown = Reflect.get(globalThis, FINAL_CODE);
  return typeof code === 'number' ? code : null;
}

/**
 * When the reader of `stream` goes away early (`pixelriver … | head`, a tool that stops reading), end the process
 * quietly, as a program ended by SIGPIPE does, in place of Node's unhandled-error stack trace: with the command's own
 * exit code when its work was done (setFinalExitCode), else with CLOSED_PIPE_EXIT, so a script with pipefail or a host
 * that reads the code never takes work that was cut off for a success. Any other write error is thrown as before.
 * Watches each stream once.
 * @param exit ends the process (process.exit; a test passes its own)
 */
export function endQuietlyOnClosedPipe(stream: ErrorStream, exit: (code: number) => void = (code) => process.exit(code)): void {
  if (watchedPipes.has(stream)) return;
  watchedPipes.add(stream);
  stream.on('error', (err) => {
    if (!isClosedPipe(err)) throw err;
    exit(finalExitCode() ?? CLOSED_PIPE_EXIT);
  });
}

/**
 * Print a result.
 */
export function emit<T>(result: T, { json = false, text, stream = process.stdout }: { json?: boolean; text?: string | ((r: T) => string); stream?: { write(s: string): unknown } } = {}) {
  if (json) {
    stream.write(JSON.stringify(result, null, 2) + '\n');
    return;
  }
  let out;
  if (typeof text === 'function') out = text(result);
  else if (typeof text === 'string') out = text;
  else out = formatHuman(result);
  stream.write(out.endsWith('\n') ? out : out + '\n');
}

function formatHuman(result: unknown): string {
  if (result === undefined || result === null) return '';
  if (typeof result === 'string') return result;
  return loadYaml().dump(result, { lineWidth: 120, noRefs: true, skipInvalid: true }).trimEnd();
}
