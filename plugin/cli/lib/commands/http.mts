// `pixelriver http <credential|provider> <METHOD> <path|url> [options]`: call a provider API with a stored key, kept out of
// the agent's chat, commands, files and logs (the broker in services/http.mts does the work and enforces the rules).
import { existsSync } from 'node:fs';
import path from 'node:path';
import { collectRepeated } from '../args.mts';
import { CliError, usage } from '../output.mts';
import { isInsideRel } from '../paths.mts';
import { outsideRunNext } from '../recipes/hand-in-words.mts';
import { handInNeeds } from '../recipes/spend.mts';
import { PROJECT_FILE, findProjectRoot } from '../project.mts';
import { loadCards } from '../services/cards.mts';
import { pixelriverHome } from '../services/home.mts';
import { brokerHttp, formatBytes, normalizeText } from '../services/http.mts';
import { commandBackend, envBackend, osBackend } from '../services/keystore.mts';
import { parseDuration } from '../services/pages.mts';
import type { CommandContext } from './index.mts';

/** Options that take a value; --form, --query and --header may repeat (read with collectRepeated). */
const VALUE_FLAGS = Object.freeze(['body', 'data-file', 'content-type', 'form', 'query', 'header', 'out', 'until', 'fail-on', 'every', 'timeout', 'capability', 'purpose', 'replaces']);
/** Options that take no value. */
export const HTTP_BOOLEANS = Object.freeze(['allow-outside', 'resend']);
const GLOBAL_FLAGS = Object.freeze(['json', 'cwd', 'help']);

/** What the broker answers with. */
type HttpResult = Awaited<ReturnType<typeof brokerHttp>>;

/**
 * Terminal text: controls (except newline and tab) and format characters become U+FFFD. Never deleted: that
 * could rejoin a key split by one (the broker already normalized, then redacted; this only keeps it so).
 */
const forTerminal = (s: string) => normalizeText(s);
const hex4 = (n: number) => n.toString(16).padStart(4, '0');
/** `\uXXXX` for a character, as a surrogate pair (`\uD8xx\uDCxx`) when it is outside the BMP, so JSON round-trips. */
function jsonEscape(c: string) {
  // prettyJson's pattern matches one character, so there is a code point at 0
  const cp = c.codePointAt(0)!;
  if (cp <= 0xffff) return `\\u${hex4(cp)}`;
  const off = cp - 0x10000;
  return `\\u${hex4(0xd800 + (off >> 10))}\\u${hex4(0xdc00 + (off & 0x3ff))}`;
}
/**
 * Pretty JSON with C1 controls and format characters escaped (JSON.stringify leaves them raw; a terminal may
 * act on them or hide them). Escaping keeps every character, so nothing is rejoined and the JSON round-trips.
 */
const prettyJson = (v: unknown) => JSON.stringify(v, null, 2).replace(/[\u007f-\u009f\p{Cf}\p{Zl}\p{Zp}]/gu, jsonEscape);

/** A Windows drive-letter path (`C:/…`, `C:\…`), which is never a request URL. */
const DRIVE_PATH_RE = /^[A-Za-z]:[\\/]/;
/** The fix when Git Bash (MSYSTEM set) rewrote the argument. */
const PATH_REWRITTEN_FIX = 'Git Bash rewrote the path into a Windows path: pass the full URL (https://…), or set MSYS_NO_PATHCONV=1';
/** The fix when no Git Bash is in sight (MSYSTEM unset): some other shell or caller passed a Windows path. */
const WINDOWS_PATH_FIX = 'pass the full URL (https://<api host>/<path>), not a file path';

/**
 * Git Bash (MSYS) turns an argument that starts with `/` into a Windows path before node sees it: `/v1/models` arrives
 * as `C:/Program Files/Git/v1/models`. Such an argument is refused (`url-path-rewritten`), never guessed back. The
 * fix names Git Bash only when this shell is one (`MSYSTEM` set). The argument is echoed as it came (in quotes,
 * backslashes not doubled), with invisible characters made visible. The gateway's `service_http` takes its url from
 * MCP arguments, which no shell rewrites, so this guards the CLI only.
 * @param url the URL argument as received
 */
export function rewrittenPathError(url: string, env: Record<string, string | undefined> = process.env): CliError | null {
  if (typeof url !== 'string' || !DRIVE_PATH_RE.test(url)) return null;
  const arg = `"${normalizeText(url).replace(/\s+/g, ' ').slice(0, 120)}"`;
  const gitBash = typeof env.MSYSTEM === 'string' && env.MSYSTEM !== '';
  const msys = gitBash ? `; this shell is Git Bash (MSYSTEM=${normalizeText(env.MSYSTEM!).slice(0, 20)}), which rewrites an argument that starts with / into a Windows path` : '';
  const message = `the URL argument ${arg} is a Windows path, not a URL${msys}, so nothing was sent`;
  return new CliError(message, 2, { error: { code: 'url-path-rewritten', message, fix: gitBash ? PATH_REWRITTEN_FIX : WINDOWS_PATH_FIX } });
}

function shown(cwd: string, file: string) {
  const rel = path.relative(cwd, file);
  return isInsideRel(rel) ? rel : file;
}

/** The broker's `warning:` and `note:` lines (the first-use license note), terminal-safe. */
export function httpNotes(r: HttpResult) {
  // the polling count goes with the warnings on stderr, so `--until … > answer.json` stays the JSON answer alone
  const polled = r.polled ? [`note: polled ${r.polled} time${r.polled === 1 ? '' : 's'}`] : [];
  const lines = [];
  if (r.warning) lines.push(`warning: ${forTerminal(r.warning)}`);
  if (r.notice) lines.push(`note: ${forTerminal(r.notice)}`);
  return [...lines, ...polled];
}

/**
 * The text form of a broker result. With `notes: false` (the CLI) the `warning:` / `note:` lines are left out:
 * `pixelriver http` writes them to stderr, so stdout stays the answer alone (`| jq` works on a first use too).
 */
export function renderHttp(r: HttpResult, cwd = process.cwd(), { notes = true, root = cwd, env = process.env }: { notes?: boolean; root?: string; env?: Record<string, string | undefined> } = {}) {
  const lines = [];
  if (Array.isArray(r.files) && r.files.length > 1) lines.push(`decoded ${r.files.length} images from the JSON answer: ${r.files.map((f) => shown(cwd, f)).join(', ')}${r.metas ? ` · provenance ${r.metas.map((m) => shown(cwd, m)).join(', ')}` : ''}`);
  else if (r.file) lines.push(`wrote ${shown(cwd, r.file)} (${formatBytes(r.bytes ?? 0)})${r.decoded ? ', decoded from the JSON answer' : ''}${r.meta ? ` · provenance ${shown(cwd, r.meta)}` : ''}`);
  else if (r.json !== undefined) lines.push(prettyJson(r.json));
  else if (r.text !== undefined) lines.push(forTerminal(r.text));
  else lines.push(`HTTP ${r.status} (no body)`);
  if (typeof r.receipt === 'string') lines.push(`receipt: ${r.receipt}`);
  // a file written into the game outside a recipe run: the line that points at the tracked way, with the capability the
  // call is logged under and the flags a run with it needs
  const tool = typeof r.capability === 'string' ? r.capability : null;
  const next = typeof r.receipt === 'string' ? outsideRunNext(root, Array.isArray(r.files) && r.files.length ? r.files : r.file ? [r.file] : [], { tool, needs: handInNeeds(root, tool, env) }) : null;
  if (next) lines.push(next);
  if (notes) lines.push(...httpNotes(r));
  return lines.join('\n');
}

/** A duration flag (`--every 5s`, `--timeout 10m`) in milliseconds, or undefined; a bad value is a usage error naming the flag. */
function durationFlag(flags: Record<string, string | boolean>, name: string) {
  if (flags[name] === undefined) return undefined;
  try {
    return parseDuration(flags[name]);
  } catch (err) {
    if (err instanceof CliError) usage(`--${name}: ${err.message}`);
    throw err;
  }
}

/** @param ctx */
export async function run(ctx: CommandContext & { env?: Record<string, string | undefined>; deps?: Record<string, any> }) {
  const { flags } = ctx;
  for (const [name, value] of Object.entries(flags)) {
    if (GLOBAL_FLAGS.includes(name)) continue;
    if (HTTP_BOOLEANS.includes(name)) {
      if (typeof value !== 'boolean') usage(`--${name} takes no value`);
      continue;
    }
    // The option itself is not echoed: a mistyped flag may hold anything.
    if (!VALUE_FLAGS.includes(name)) usage(`pixelriver http does not take that option; it takes ${[...VALUE_FLAGS, ...HTTP_BOOLEANS].map((f) => `--${f}`).join(', ')} and --json`);
    if (typeof value !== 'string') usage(`--${name} needs a value`);
  }
  const [target, method, url, ...extra] = ctx.argv;
  if (!target || !method || !url) usage('usage: pixelriver http <credential|provider> <METHOD> <path|url> [options] (options: pixelriver http --help)');
  if (extra.length) usage('pixelriver http takes three arguments, <credential|provider> <METHOD> <path|url> (send a body with --body, --data-file or --form, one --form per field)');
  const env = ctx.env ?? process.env;
  const rewritten = rewrittenPathError(url, env);
  if (rewritten) throw rewritten;

  const raw = Array.isArray(ctx.rawArgv) ? ctx.rawArgv : [];
  /** Every value of a repeatable flag (parseArgs keeps only the last one). */
  const many = (name: string) => {
    const all = collectRepeated(raw, name);
    if (all.length) return all;
    return typeof flags[name] === 'string' ? [flags[name]] : [];
  };
  const home = pixelriverHome(env);
  const root = findProjectRoot(ctx.cwd);
  const projectRoot = existsSync(path.join(root, PROJECT_FILE)) ? root : null;
  const cards = loadCards({ home, projectRoot });
  const backends = ctx.deps?.backends ?? { os: osBackend({ env, home }), env: envBackend({ env }), command: commandBackend({ env, cwd: ctx.cwd ?? process.cwd() }) };

  const result = await brokerHttp({
    target,
    method,
    url,
    body: flags.body,
    dataFile: flags['data-file'],
    contentType: flags['content-type'],
    form: many('form'),
    query: many('query'),
    headers: many('header'),
    out: flags.out,
    // the loop at the top of run refuses a value flag that is not a string (commands/http.mts:121)
    until: flags.until as string | undefined,
    failOn: flags['fail-on'] as string | undefined,
    every: durationFlag(flags, 'every'),
    timeout: durationFlag(flags, 'timeout'),
    capability: flags.capability,
    purpose: flags.purpose,
    allowOutside: flags['allow-outside'] === true,
    resend: flags.resend === true,
    replaces: flags.replaces,
    snapshotBalance: true,
    projectRoot,
    cards,
    home,
    env,
    backends,
    cwd: ctx.cwd,
    ...(ctx.deps?.fetch ? { fetch: ctx.deps.fetch } : {}),
    ...(ctx.deps?.sleep ? { sleep: ctx.deps.sleep } : {}),
  });
  // stdout carries the answer only; the license note and warnings go to stderr (with --json they stay in the envelope)
  if (!ctx.json) for (const line of httpNotes(result)) ctx.stderr?.write?.(`${line}\n`);
  return { data: result, text: renderHttp(result, ctx.cwd, { notes: false, env, ...(projectRoot ? { root: projectRoot } : {}) }) };
}
