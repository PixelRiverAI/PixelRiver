// PreToolUse handler: a guard on shell commands in a PixelRiver project. It denies three things (a foreground waiting
// loop, a delete through a link, a build command from a session the lease moved away from) and warns on the rest.
// - Denies a foreground waiting loop (`until …; do … sleep …; done`, `while …; do … sleep …; done`, PowerShell
//   `while (…) { … Start-Sleep … }` or `do { … Start-Sleep … } while|until (…)`): it blocks the session for minutes
//   at a time. Not denied: a loop started with run_in_background or watched by Monitor (Claude Code runs the Bash
//   hooks for its Monitor tool, whose watch runs in the background), or with mode "async" (Copilot), or sent to the background (`done &`, a PowerShell job), and a `while read` loop, which works through its
//   input (a batch that pauses between calls, like the same loop written with `for`).
// - Warns, never denies: a bare `git commit` where the playtest gate applies (pixelriver/scenarios/*.json exists, no merge in
//   progress), naming the quick gate mid-milestone and the full gate at milestone close (only the full gate at
//   Finishing), and `project set stage=… --force` without `--reason "user: …"` or `--user-approved "…"`. A plain commit
//   is right for a commit the user asked for, a merge or the design commit, so these stay context lines, never
//   a deny.
// - Denies (link-guard.mts) a delete that goes through a link: git worktree remove of a worktree holding a link
//   or junction to outside it, rm -r of a link written with a trailing slash; names the link and the step that removes
//   only the link; notes a command that links a node_modules.
// - Keeps the build lease (build-lease.mts): a command that runs build work takes it for the payload's session, any
//   command of the holder keeps it fresh; denies a build command once the user moved the build (pixelriver lease take).
// - Warns on a foreground `pixelriver scenario run` (not run_in_background, not sent off with `&`) whose estimate (the per-scenario timings the gate records, read as
//   the gate's own estimate does; a --quick run's is its budget) is longer than the shell call's timeout: a host that kills it there keeps nothing and
//   the retry starts from zero, so it goes to the background. The runs record is read only for such a command.
// Text inside heredocs, PowerShell here-strings, quoted strings and comments is not read as commands.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { leaseOnCommand, leaseRefusal } from '../build-lease.mts';
import { commandWords, linkedDeleteReason, nativePath, nodeModulesLinkLine, segments } from '../link-guard.mts';
import { stripHeredocs } from '../paths.mts';
import type { HookResult } from './index.mts';

const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
/** The longest command whose text the guards parse (see handle). */
export const MAX_GUARDED_CHARS = 100_000;

/** Heredoc bodies (paths.mts stripHeredocs), here-strings and commit messages: data, not commands. */
export function stripInert(command: unknown) {
  return stripHeredocs(command, '<<HEREDOC')
    .replace(/@(['"])\r?\n[\s\S]*?\r?\n\1@/g, '@HERE')
    .replace(/(\s(?:-m|--message))(=|\s+)("(?:[^"\\]|\\.)*"|'[^']*')/g, '$1$2MSG');
}

/**
 * `command` with quoted strings emptied and comments removed (bash and PowerShell `#` to the end of the line, PowerShell
 * `<# … #>`), after stripInert: what is left is what the shell runs. An unclosed quote empties the rest. Inside double
 * quotes a backtick escapes the next character, and so does a backslash except in PowerShell (`"C:\dir\"` ends there).
 */
export function stripQuotesAndComments(command: unknown, { powershell = false }: { powershell?: boolean } = {}) {
  const s = stripInert(command);
  const escapes = powershell ? '`' : '\\`';
  let out = '';
  for (let i = 0; i < s.length; ) {
    const c = s[i];
    if (c === "'") {
      const end = s.indexOf("'", i + 1);
      out += "''";
      i = end < 0 ? s.length : end + 1;
    } else if (c === '"') {
      let j = i + 1;
      while (j < s.length && s[j] !== '"') j += escapes.includes(s[j]) ? 2 : 1;
      out += '""';
      i = j + 1;
    } else if (c === '<' && s[i + 1] === '#') {
      const end = s.indexOf('#>', i + 2);
      i = end < 0 ? s.length : end + 2;
    } else if (c === '#' && (i === 0 || /[\s;&|(]/.test(s[i - 1]))) {
      const end = s.indexOf('\n', i);
      i = end < 0 ? s.length : end;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

/**
 * The bash loop keywords `do` and `done`, only where a command starts (after `;`, `&`, `|`, `(`, a line break, or the
 * `}` or `)` that closes a group or subshell, as in `do { sleep 1; } done`), so the words in a condition or an argument
 * (`[ -f done.txt ]`, `grep -q done`, `echo done`, `echo ${n} done`, `echo $(date) done`) are not keywords.
 */
const LOOP_KEYWORD = /(?:^|[;&|(\n]|(?<!\$\{[^{}]*)\}|(?<!\$\([^()]*)\))[ \t]*(do|done)\b(?![.\w-])/gm;

/**
 * `until` / `while` as a loop keyword: only where a command starts (as LOOP_KEYWORD), or after `then`, `else`, `do`
 * or `!`, or as the script of a shell's `-c` / `-lc`, other flags between or not (`bash -lc …`, `bash --login -c …`,
 * `bash -o pipefail -c …`), so the word in a flag, a file name or an argument (`git log --until=yesterday`,
 * `grep -rn while src/`, `grep -c while a.js`, `--while-ready`) is not taken for a loop.
 */
const LOOP_START = /(?:^|[;&|({\n]|\b(?:then|else|do)\b|!|(?:^|[\s/\\])(?:ba|z|da|k|a)?sh(?:\.exe)?(?:\s+--?[\w-]+(?:\s+[\w-]+)?)*?\s+-[A-Za-z]*c)[ \t]*(until|while)\b(?![.=\w-])/gm;

/**
 * Each bash until/while loop in `s` (quotes and comments already stripped): its kind, its text from the condition to
 * its own `done` (do…done pairs counted, so a nested loop's `done` does not end it) and where it ends.
 */
function bashLoops(s: string): Array<{ kind: string; body: string; end: number }> {
  const loops: Array<{ kind: string; body: string; end: number }> = [];
  for (const m of s.matchAll(LOOP_START)) {
    const re = new RegExp(LOOP_KEYWORD.source, 'gm');
    re.lastIndex = m.index + m[0].length;
    let depth = 0;
    for (let k = re.exec(s); k; k = re.exec(s)) {
      if (k[1] === 'do') depth += 1;
      else if (--depth <= 0) {
        loops.push({ kind: m[1], body: s.slice(m.index + m[0].length, k.index + k[0].length), end: k.index + k[0].length });
        break;
      }
    }
  }
  return loops;
}
/** A `while` condition that reads input (`while read …`, `while IFS=, read -r …`): the loop works through it. */
const READ_LOOP = /^\s*(?:\w+=\S*\s+)*read\b/;
/** A redirection after a loop: a descriptor copy (`2>&1`, `>&2`) or a file target (`> /dev/null`, `&>log`, `2>>err`). */
const REDIRECT = /^(?:(?:\d+|&)?(?:>>?|<)&(?:\d+-?|-)|(?:\d+|&)?(?:>>?|<)[ \t]*[^\s;&|()<>{}]+)/;

/**
 * Is the loop that ends just before `rest` sent to the background? A lone `&` (not `&&`, not the `&>` redirection) after
 * its `done`, past any redirections, a `| cmd` or `|& cmd` pipeline tail and the `)` or `; }` that closes a subshell or group it is in:
 * `done &`, `done > /dev/null 2>&1 &`, `(… done) &`, `{ … done; } &`, `done | tee log &`. Anything else first (`;`, `&&`,
 * `||`, a line break: `done; other &`) leaves the loop in the foreground.
 */
function backgrounded(rest: string) {
  let s = rest;
  let piped = false;
  for (;;) {
    s = s.replace(/^[ \t]+/, '');
    const m = REDIRECT.exec(s) ?? /^\)|^;[ \t]*\}|^\}/.exec(s) ?? (piped ? /^[^\s;&|()<>{}]+/.exec(s) : null);
    if (m) {
      s = s.slice(m[0].length);
      continue;
    }
    const pipe = /^\|&?(?!\|)/.exec(s);
    if (pipe) {
      piped = true;
      s = s.slice(pipe[0].length);
      continue;
    }
    return /^&(?![&>])/.test(s);
  }
}
const PS_SLEEP = /\b(?:Start-Sleep|sleep)\b/i;

/** The index just past the bracket that closes the one at `open` (`(`/`)` or `{`/`}`), or -1. */
function closing(s: string, open: number) {
  const [o, c] = s[open] === '(' ? ['(', ')'] : ['{', '}'];
  for (let i = open, depth = 0; i < s.length; i++) {
    if (s[i] === o) depth += 1;
    else if (s[i] === c && --depth === 0) return i + 1;
  }
  return -1;
}

/** PowerShell `while|until (…) { body }` and `do { body } while|until (…)` whose body sleeps. */
function psSleepLoop(s: string) {
  for (const m of s.matchAll(/\b(?:while|until)\s*\(/gi)) {
    const condEnd = closing(s, m.index + m[0].length - 1);
    const brace = condEnd < 0 ? null : /^\s*\{/.exec(s.slice(condEnd));
    if (!brace) continue;
    const open = condEnd + brace[0].length - 1;
    const end = closing(s, open);
    if (end > 0 && PS_SLEEP.test(s.slice(open, end))) return true;
  }
  for (const m of s.matchAll(/\bdo\s*\{/gi)) {
    const open = m.index + m[0].length - 1;
    const end = closing(s, open);
    if (end > 0 && PS_SLEEP.test(s.slice(open, end)) && /^\s*(?:while|until)\b/i.test(s.slice(end))) return true;
  }
  return false;
}

/**
 * A foreground shell loop that waits by sleeping: bash until/while … do … sleep … done (not `while read`, not sent to the
 * background with `&`), PowerShell while/do with Start-Sleep (not in a command that starts a job).
 */
export function isSleepLoop(command: unknown, { powershell = false }: { powershell?: boolean } = {}) {
  const s = stripQuotesAndComments(command, { powershell });
  for (const { kind, body, end } of bashLoops(s)) {
    if (!/\bdo\b/.test(body) || !/\bsleep\b/.test(body)) continue;
    if (kind === 'while' && READ_LOOP.test(body)) continue;
    if (backgrounded(s.slice(end))) continue;
    return true;
  }
  return !/\bStart-(?:Thread)?Job\b/i.test(s) && psSleepLoop(s);
}

/** A wait this long or longer, in an inline script, blocks the session (ms; a Python sleep is in seconds). */
export const SCRIPT_WAIT_MS = 20_000;
/** `node -e|--eval|-p|--print`, `bun -e`, `deno eval`, `python -c` (python3, py, .exe): the inline script's flag, its quote next. */
const INLINE_SCRIPT = /(?:^|[\s;&|(`])(?:(?:[\w./\\:-]*[/\\])?(node|bun|deno|python3?|py)(?:\.exe)?)\b(?:\s+(?!-e\b|--eval\b|-p\b|--print\b|-c\b|eval\b)[^\s;&|]+)*?\s+(?:-e|--eval|-p|--print|-c|eval)\s+(["'])/gi;

/** The text of a quoted string that starts at `open` (its quote character), and the index past its close. */
function quoted(s: string, open: number, powershell: boolean): { text: string; end: number } {
  const q = s[open];
  if (q === "'") {
    const end = s.indexOf("'", open + 1);
    return end < 0 ? { text: s.slice(open + 1), end: s.length } : { text: s.slice(open + 1, end), end: end + 1 };
  }
  const escapes = powershell ? '`' : '\\`';
  let j = open + 1;
  while (j < s.length && s[j] !== '"') j += escapes.includes(s[j]) ? 2 : 1;
  return { text: s.slice(open + 1, j), end: Math.min(s.length, j + 1) };
}

/**
 * The arguments of the call whose `(` is at `open`, split at its top-level commas, and the index past its `)`. Strings
 * and nested brackets are skipped whole; an unclosed call runs to the end of the text.
 */
function callArgs(text: string, open: number): { args: string[]; end: number } {
  const args: string[] = [];
  let depth = 0;
  let from = open + 1;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'" || c === '`') {
      const close = text.indexOf(c, i + 1);
      i = close < 0 ? text.length : close;
    } else if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      depth--;
      if (depth === 0) {
        args.push(text.slice(from, i).trim());
        return { args: args.filter((a, k) => a !== '' || k < args.length - 1), end: i + 1 };
      }
    } else if (c === ',' && depth === 1) {
      args.push(text.slice(from, i).trim());
      from = i + 1;
    }
  }
  args.push(text.slice(from).trim());
  return { args, end: text.length };
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The largest number an expression names, reading `100_000`, `1e5` and a product such as `5 * 60 * 1000`; 0 for none. */
function largestNumber(expr: string): number {
  let max = 0;
  for (const m of expr.matchAll(/\d[\d_]*(?:\.\d+)?(?:e\d+)?(?:\s*\*\s*\d[\d_]*(?:\.\d+)?)*/gi)) {
    const n = m[0].split('*').reduce((p, f) => p * Number(f.trim().replace(/_/g, '')), 1);
    if (Number.isFinite(n)) max = Math.max(max, n);
  }
  return max;
}

/** A name as a JavaScript identifier. */
const IDENT = /^[A-Za-z_$][\w$]*$/;

/**
 * The value in ms of a timer's delay as the script writes it: a number (`100_000`, `1e5`), a product (`5 * 60 * 1000`),
 * or a name the script sets to one (`const DELAY = 3 * 60 * 1000`, or the parameter of a wrapper such as
 * `const wait = (ms) => new Promise((r) => setTimeout(r, ms))`, read from its calls, its default when a call passes
 * none: the longest). NaN when the script does not say.
 */
function delayOf(expr: string, text: string, seen: Set<string> = new Set()): number {
  const factors = expr.split('*').map((f) => f.trim());
  if (!factors.length || factors.some((f) => f === '')) return Number.NaN;
  let product = 1;
  for (const f of factors) {
    let n = /^\d[\d_]*(?:\.\d+)?(?:e\d+)?$/i.test(f) ? Number(f.replace(/_/g, '')) : Number.NaN;
    if (Number.isNaN(n) && IDENT.test(f) && !seen.has(f)) {
      seen.add(f);
      const name = escapeRe(f);
      const set = new RegExp(`\\b(?:const|let|var)\\s+${name}\\s*=\\s*([\\d_.e\\s*]+?)\\s*(?:[;,\\n)]|$)`, 'i').exec(text);
      // a name set to an expression that is not a plain number (`Number(process.env.W) || 60000`): its numbers
      const setTo = set ? undefined : new RegExp(`\\b(?:const|let|var)\\s+${name}\\s*=(?!=|>)\\s*([^;\\n]+)`).exec(text)?.[1];
      if (set?.[1] !== undefined) n = delayOf(set[1], text, seen);
      else if (setTo !== undefined && !/=>|\bfunction\b|\b(?:set(?:Timeout|Interval)|require)\s*\(/.test(setTo)) n = readDelay(setTo, text, seen);
      else {
        // the parameter of a wrapper function, with or without a default: the longest delay its calls pass
        const param = `\\(?\\s*${name}\\s*(?:=\\s*([^,)]+?)\\s*)?\\)?`;
        const wrapper = new RegExp(`(?:\\b(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*(?:async\\s*)?(?:function\\s*)?${param}\\s*(?:=>|\\{)|\\bfunction\\s+([A-Za-z_$][\\w$]*)\\s*\\(\\s*${name}\\s*(?:=\\s*([^,)]+?)\\s*)?\\))`).exec(text);
        const fn = wrapper?.[1] ?? wrapper?.[3];
        const fallback = wrapper?.[2] ?? wrapper?.[4];
        if (fn) {
          const calls = [...text.matchAll(new RegExp(`(?<![\\w$.])${escapeRe(fn)}\\s*\\(`, 'g'))].map((c) => callArgs(text, c.index + c[0].length - 1).args[0] ?? '');
          const passed = calls.map((a) => (a === '' && fallback !== undefined ? readDelay(fallback, text, seen) : readDelay(a, text, seen))).filter((d) => !Number.isNaN(d));
          if (passed.length) n = Math.max(...passed);
        }
      }
    }
    if (Number.isNaN(n)) return Number.NaN;
    product *= n;
  }
  return product;
}

/**
 * A delay argument's value in ms: delayOf, or, when the script does not spell it out (`Number(process.env.W) || 60000`,
 * `Math.max(ms, 30000)`), the largest number that argument names. NaN when it names none. Only the delay argument is
 * read, never the callback or another number of the script.
 */
function readDelay(expr: string, text: string, seen: Set<string> = new Set()): number {
  const d = delayOf(expr, text, seen);
  if (!Number.isNaN(d)) return d;
  return /\d/.test(expr) ? largestNumber(expr) : Number.NaN;
}

/** A callback that ends the run when it fires: it exits, throws, rejects or aborts (a watchdog, not a wait). */
const ENDS_RUN = /\bprocess\.exit\s*\(|\bthrow\b|\breject\s*\(|\babort\s*\(|\bprocess\.kill\s*\(/;
/**
 * Work that waits for an event of its own: a file watch or an interval. A watchdog the work clears around it is that
 * wait's own timeout (the process stays until the event or the watchdog), not the guard of a short probe.
 */
const WAITS_FOR_EVENT = /\b(?:watch|watchFile)\s*\(|(?<![\w$])setInterval\s*\(|\bchokidar\b/;

/** An argument written as a function: an arrow or a function expression. */
const isFunctionText = (arg: string) => /=>|^\s*(?:async\s+)?function\b/.test(arg);

/**
 * The longest wait a JavaScript inline script makes on its timers, in ms (Infinity for an Atomics.wait with no
 * timeout). Each timer's own delay argument is read, never another number of the script (a port, an option, a
 * product). setTimeout and setInterval take it second (first when the first argument is the delay itself:
 * `timers/promises`, its renamed imports and `scheduler.wait`), Atomics.wait fourth. A timer that cannot hold the
 * process is no wait: one unref()'d, or a watchdog whose callback ends the run while short work clears it.
 */
function scriptTimerWait(text: string): number {
  const promised = /\btimers\/promises\b/.test(text);
  const aliases = promised ? [...text.matchAll(/\bsetTimeout\s*:\s*([A-Za-z_$][\w$]*)/g)].map((a) => a[1]) : [];
  const delayFirst = new Set([...aliases, 'scheduler.wait']);
  const names = ['setTimeout', 'setInterval', 'Atomics\\.wait', ...(promised ? ['scheduler\\s*\\.\\s*wait'] : []), ...aliases.map(escapeRe)];
  let longest = 0;
  for (const call of text.matchAll(new RegExp(`(?<![\\w$])(${names.join('|')})\\s*\\(`, 'g'))) {
    const kind = call[1].replace(/\s+/g, '');
    const { args, end } = callArgs(text, call.index + call[0].length - 1);
    let delay: number;
    if (kind === 'Atomics.wait') delay = args.length >= 4 ? readDelay(args[3], text) : Number.POSITIVE_INFINITY;
    else {
      const first = delayOf(args[0] ?? '', text);
      // a delay-first timer (the promise forms) reads its first argument; the callback forms their second
      const own = delayFirst.has(kind) || (promised && kind === 'setTimeout' && args.length === 1 && !isFunctionText(args[0])) ? args[0] : args.length >= 2 ? args[1] : undefined;
      delay = !Number.isNaN(first) ? first : own !== undefined ? readDelay(own, text) : 0;
    }
    if (Number.isNaN(delay) || delay < SCRIPT_WAIT_MS) continue;
    if (kind === 'setTimeout' || kind === 'setInterval') {
      const handle = /([A-Za-z_$][\w$]*)\s*=\s*$/.exec(text.slice(0, call.index))?.[1];
      if (/^\s*\.\s*unref\s*\(/.test(text.slice(end)) || (handle && new RegExp(`\\b${escapeRe(handle)}\\s*\\.\\s*unref\\s*\\(`).test(text))) continue;
      const cleared = handle && new RegExp(`\\bclear(?:Timeout|Interval)\\s*\\(\\s*${escapeRe(handle)}\\s*\\)`).test(text);
      const rest = text.slice(0, call.index) + text.slice(end);
      if (cleared && ENDS_RUN.test(args[0] ?? '') && !WAITS_FOR_EVENT.test(rest)) continue;
    }
    longest = Math.max(longest, delay);
  }
  return longest;
}

/**
 * The text a function the script defines runs: the body of `function name(…) {…}` or of `const name = (…) => …`
 * (`let`, `var`, `async`, a function expression), or undefined when the script does not define it.
 */
function definedBody(name: string, text: string): string | undefined {
  const n = escapeRe(name);
  const decl = new RegExp(`\\b(?:async\\s+)?function\\s*\\*?\\s*${n}\\s*\\(|\\b(?:const|let|var)\\s+${n}\\s*=\\s*(?:async\\s*)?(?:function\\b[^(]*\\(|\\(|[A-Za-z_$][\\w$]*\\s*=>)`).exec(text);
  if (!decl) return undefined;
  let i = decl.index + decl[0].length;
  if (text[i - 1] === '(') i = callArgs(text, i - 1).end;
  i += /^\s*(?:=>\s*)?/.exec(text.slice(i))?.[0].length ?? 0;
  if (text[i] === '{') return text.slice(i, callArgs(text, i).end);
  return text.slice(i).split(/[;\n]/)[0];
}

/** Reads a file or a URL. */
const READS = /\b(?:readFileSync|existsSync|statSync|readFile|stat|access|fetch)\s*\(/;

/**
 * Does a callback read a file or a URL: its own text, or the body of each function it names or calls that the script
 * defines (`setInterval(poll, 500)`, `setInterval(() => { if (ready()) … })`). A callback the script does not define
 * (`m.poll`) is read as the whole script.
 */
function callbackReads(callback: string, text: string, seen: Set<string> = new Set()): boolean {
  if (READS.test(callback)) return true;
  const named = IDENT.test(callback) ? [callback] : [];
  const called = [...callback.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g)].map((c) => c[1]);
  for (const name of [...named, ...called]) {
    if (seen.has(name)) continue;
    seen.add(name);
    const body = definedBody(name, text);
    if (body === undefined) {
      if (name === callback) return READS.test(text);
      continue;
    }
    if (callbackReads(body, text, seen)) return true;
  }
  if (!named.length && !isFunctionText(callback) && callback !== '') return READS.test(text);
  return false;
}

/** A setInterval whose callback reads a file or a URL: a poll, however short its period. */
function pollsOnInterval(text: string): boolean {
  for (const call of text.matchAll(/(?<![\w$])setInterval\s*\(/g)) {
    const { args } = callArgs(text, call.index + call[0].length - 1);
    if (callbackReads(args[0] ?? '', text)) return true;
  }
  return false;
}

/** The number of times a Python loop header runs its body: a `for … in range(N)`, a `while` that compares with a number; Infinity for any other `while`, 1 for another `for`. */
function pythonLoopTimes(header: RegExpExecArray): number {
  if (header[2] !== undefined) {
    const bound = /^\s*[\w.]+\s*(?:<=?|>=?|!=)\s*(\d[\d_]*)\s*$/.exec(header[2]);
    return bound ? Number(bound[1].replace(/_/g, '')) : Number.POSITIVE_INFINITY;
  }
  if (header[3] !== undefined) {
    const range = header[3].split(',').map((a) => Number(a.trim().replace(/_/g, '')));
    const n = range.length === 1 ? range[0] : range[1] - range[0];
    return Number.isFinite(n) ? Math.max(0, n) : Number.POSITIVE_INFINITY;
  }
  return 1;
}

/**
 * How long a Python inline script sleeps, in ms: its sleeps added up, each times the loops whose body holds it (the
 * rest of the header's line, and the lines below indented deeper). A `for … in range(N)` runs N times and a `while`
 * that compares with a number runs at most that many; any other `while` (`while True`, `while not
 * os.path.exists(...)`, `while proc.poll() is None`) has no bound. A sleep after a loop runs once.
 */
function pythonSleepWait(text: string): number {
  const SLEEP = /\bsleep\s*\(\s*(\d[\d_]*(?:\.\d+)?)?/g;
  const HEADER = /^(\s*)(?:while\b([^:\n]*)|for\b[^:\n]*?\bin\s+range\s*\(([^)]*)\)|for\b[^:\n]*)\s*:(.*)$/;
  const loops: Array<{ indent: number; times: number }> = [];
  // a loop that runs no times holds no wait, even around one with no bound
  const times = (a: number, b: number) => (a === 0 || b === 0 ? 0 : a * b);
  let total = 0;
  const add = (code: string, runs: number) => {
    for (const s of code.matchAll(SLEEP)) {
      // a sleep of a length the script does not spell out, in a loop with no bound, still waits
      if (runs === Number.POSITIVE_INFINITY) return void (total = Number.POSITIVE_INFINITY);
      if (s[1] !== undefined) total += Number(s[1].replace(/_/g, '')) * 1000 * runs;
    }
  };
  for (const line of text.split('\n')) {
    if (!/\S/.test(line) || /^\s*#/.test(line)) continue;
    const indent = /^\s*/.exec(line)?.[0].length ?? 0;
    while (loops.length && loops[loops.length - 1].indent >= indent) loops.pop();
    const outer = loops.reduce((p, l) => times(p, l.times), 1);
    const header = HEADER.exec(line);
    if (!header) {
      add(line, outer);
      continue;
    }
    const own = pythonLoopTimes(header);
    add(header[4], times(outer, own));
    loops.push({ indent, times: own });
  }
  return total;
}

/**
 * A foreground inline script that waits (`node -e`, `python -c` and kin): a JavaScript timer (setTimeout, setInterval,
 * a `timers/promises` sleep, Atomics.wait) whose own delay is SCRIPT_WAIT_MS or longer, or a setInterval that polls a
 * file or a URL; a Python sleep that adds up to SCRIPT_WAIT_MS or longer, or a sleep in a loop with no bound. The same
 * wait as a shell sleep loop, written in a script. A watchdog the work clears, a short settle and any other number of
 * the script (a port, an option, a date) are no wait.
 */
export function isScriptWait(command: unknown, { powershell = false }: { powershell?: boolean } = {}) {
  const s = stripInert(command);
  for (const m of s.matchAll(INLINE_SCRIPT)) {
    const open = m.index + m[0].length - 1;
    const { text: raw, end } = quoted(s, open, powershell);
    if (backgrounded(stripQuotesAndComments(s.slice(end), { powershell }))) continue;
    // a newline written as \n inside the shell's quotes is one to the script
    const text = raw.replace(/\\n/g, '\n');
    if (/^py/i.test(m[1])) {
      if (pythonSleepWait(text) >= SCRIPT_WAIT_MS) return true;
      continue;
    }
    if (scriptTimerWait(text) >= SCRIPT_WAIT_MS || pollsOnInterval(text)) return true;
  }
  return false;
}

/** A `git commit` command (not `pixelriver scenario run … --commit`, which is the gate itself). */
export function isBareCommit(command: unknown, { powershell = false }: { powershell?: boolean } = {}) {
  const s = stripQuotesAndComments(command, { powershell });
  if (/\bscenario\s+run\b/.test(s)) return false;
  return /(?:^|[\s;&|(`])git(?:\s+-[cC]\s+\S+|\s+--?[\w-]+(?:=\S+)?)*\s+commit(?![\w-])/.test(s);
}

/**
 * `pixelriver project set … stage=… --force` without the user's words: neither `--reason "user: …"` nor `--user-approved
 * "…"` (which setProject also accepts for a stage set before its floor).
 */
export function isForcedStageWithoutUser(command: unknown) {
  const s = String(command ?? '');
  if (!/\bproject\s+set\b/.test(s) || !/\bstage=/.test(s) || !/(?:^|\s)--force\b/.test(s)) return false;
  return !/--reason(?:=|\s+)(["']?)user:/i.test(s) && !/--user-approved(?:=|\s+)(?!--)\S/i.test(s);
}

/**
 * A shell call the host runs in the background, which blocks nothing: Claude Code's run_in_background, Copilot's
 * mode "async" (optionally with detach), and Claude Code's Monitor (monitorCall).
 */
export function runsInBackground(input: unknown, call: { tool?: unknown; host?: string | null } = {}) {
  if (monitorCall(call.tool, input, call.host)) return true;
  if (!input || typeof input !== 'object') return false;
  return ('run_in_background' in input && input.run_in_background === true) || ('mode' in input && input.mode === 'async') || ('detach' in input && input.detach === true);
}

/**
 * Claude Code's Monitor tool: its watch runs in the background and each line it prints arrives as a notification, so
 * its until-loop blocks nothing. Claude Code runs the Bash hooks for it: known by its name, or by its input, which has
 * `timeout_ms` where a shell call has `timeout` (or a `ws` source instead of a command). Only on Claude Code: Codex's
 * shell tool and the `local_shell` action (Copilot's Bash) carry a `timeout_ms` of their own and run in the foreground.
 */
export function monitorCall(toolName: unknown, input: unknown, host: string | null | undefined) {
  if (host !== 'claude') return false;
  if (toolName === 'Monitor') return true;
  if (!input || typeof input !== 'object') return false;
  return ('timeout_ms' in input && !('timeout' in input) && !('run_in_background' in input)) || 'ws' in input;
}

/** The playtest gate applies: the project has scenarios and no merge is in progress. */
function gateApplies(root: string) {
  try {
    if (existsSync(path.join(root, '.git', 'MERGE_HEAD'))) return false;
    return readdirSync(path.join(root, 'pixelriver', 'scenarios')).some((f) => f.toLowerCase().endsWith('.json'));
  } catch {
    return false;
  }
}

/** What to do instead of a foreground sleep loop, per host. */
export function sleepLoopReason(host: string | null | undefined) {
  const head = 'PixelRiver: foreground sleep loops are not run in a PixelRiver project (a shell loop that sleeps, or a node -e or python -c script that waits on a timer or polls a file): they block the session for minutes.';
  if (host === 'codex') return `${head} Keep building; to wait for a subagent use wait_agent with a timeout of the box time left, and read its partial-results file at box end.`;
  if (host === 'copilot') return `${head} Keep working; at a background agent's box end check it once with read_agent or list_agents. One wait loop may run with mode "async".`;

  return `${head} ${CLAUDE_WAIT_RULE} To wait for something else, use Monitor, or one wait loop with run_in_background: true.`;
}

/**
 * When a turn may end to wait, as the keep-going Stop hook (stop.mts) reads it: the same words in the sleep-loop denial
 * and in the hook's continuation.
 */
export const CLAUDE_WAIT_RULE = 'Do the next real task instead; when only background results remain (a background agent inside its time box, or a PixelRiver command started with run_in_background, a gate or a packet, not a wait on the owner), end your turn (the task notification wakes you).';

/**
 * A bare commit while building: the quick gate mid-milestone, the full one at milestone close, the record-only route
 * for wiki pages (a run only when the game changed since the last green full run). The gate commits what is staged.
 */
export const COMMIT_WARNING =
  'PixelRiver: commits in this project go through the playtest gate, which commits what is staged (git add first): mid-milestone pixelriver scenario run --quick --commit -m "<message>" (what the change reaches; the rest is owed), at milestone close pixelriver scenario run --all --commit -m "<message>", records only (pixelriver/wiki/ pages) pixelriver scenario run --changed --commit -m "<message>" (no run while the game is unchanged); each commits only when green. A plain git commit is right only for a commit the user asked for or a merge.';
/** A bare commit at Finishing or done (FULL_GATE_STAGES), where --quick runs as --changed: the full gate, or the record-only route. */
export const FINISHING_COMMIT_WARNING =
  'PixelRiver: commits in this project go through the playtest gate, which commits what is staged (git add first), the full one at Finishing: pixelriver scenario run --all --commit -m "<message>" commits only when every scenario passes; records only (pixelriver/wiki/ pages): pixelriver scenario run --changed --commit -m "<message>" (no run while the game is unchanged). A plain git commit is right only for a commit the user asked for or a merge.';
/**
 * The stages whose commits take the full gate (playtest.mts BLOCKING_STAGES; not imported, to keep the hook light), read
 * by the same rule as the gate: the stage exactly as project.json holds it.
 */
export const FULL_GATE_STAGES: ReadonlySet<string> = new Set(['finishing', 'done']);

/**
 * The bare-commit warning for the project's stage (pixelriver/project.json `stage`, read only for a bare commit):
 * FINISHING_COMMIT_WARNING at FULL_GATE_STAGES, else COMMIT_WARNING (also when the file cannot be read).
 */
function commitWarning(root: string): string {
  let stage: unknown = null;
  try {
    const project: unknown = JSON.parse(readFileSync(path.join(root, 'pixelriver', 'project.json'), 'utf8'));
    stage = project && typeof project === 'object' && 'stage' in project ? project.stage : null;
  } catch {
    stage = null;
  }
  return typeof stage === 'string' && FULL_GATE_STAGES.has(stage) ? FINISHING_COMMIT_WARNING : COMMIT_WARNING;
}
export const FORCE_WARNING =
  'PixelRiver: forcing a stage needs the user\'s own words: pixelriver project set stage=<stage> --force --reason "user: <what they said>". An earlier --force is not a precedent; the quality floor still holds.';

/** The shell timeout Claude Code gives a Bash or PowerShell call that names none (ms). */
export const DEFAULT_SHELL_TIMEOUT_MS = 120_000;
/** `pixelriver scenario run` flags that take no value (commands/index.mts SCENARIO_BOOLEANS, --all and the global ones). */
const GATE_BOOLEANS = new Set(['--changed', '--reuse-build', '--commit', '--all-tracked', '--staged', '--quick', '--all', '--preview', '--json']);
/** The quick check's default budget in seconds (commands/scenario.mts QUICK_BUDGET_SEC; a test keeps them equal). */
export const QUICK_BUDGET_DEFAULT_SEC = 90;
const baseName = (w: string) => path.posix.basename(w.replace(/\\/g, '/'));
/** A redirection word (`2>&1`, `>gate.log`, `2>`, `>>`, `<`, `&>`, PowerShell `*>`): no scenario name. */
const REDIRECT_WORD = /^(?:\d+|&|\*)?(?:>>?|<)/;
/** A redirection operator with its target in the next word (`>`, `2>`, `>>`, `&>`, `<`, `>&`). */
const LONE_REDIRECT = /^(?:\d+|&|\*)?(?:>>?|<)&?$/;

/** The pixelriver CLI's arguments when a segment's words run it (pixelriver[.mjs|.cmd] by any path, node <path>/pixelriver.mjs, npx pixelriver, PowerShell's & and cmd's call), else null. */
function pixelriverArgs(w: string[]): string[] | null {
  const i = w[0] === '&' || /^call$/i.test(w[0] ?? '') ? 1 : 0;
  const head = baseName(w[i] ?? '');
  if (/^pixelriver(?:\.mjs|\.cmd)?$/i.test(head)) return w.slice(i + 1);
  if (!/^(?:npx(?:\.cmd)?|node(?:\.exe)?)$/i.test(head)) return null;
  const at = w.findIndex((x, k) => k > i && !x.startsWith('-'));
  return at > 0 && /^pixelriver(?:\.mjs)?$/i.test(baseName(w[at])) ? w.slice(at + 1) : null;
}

/**
 * The `pixelriver scenario run` a shell command starts, or null: the scenarios it names (names, or files as their base
 * name, and --name a,b), whether it runs them all (--all, or none named), --changed, --quick with its --budget in
 * seconds (null: the default), --repeat and --jobs (null: the default). A --help, the same words quoted, echoed or in
 * a heredoc are no run.
 */
export function gateRunOf(command: string, { powershell = false }: { powershell?: boolean } = {}): { all: boolean; names: string[]; changed: boolean; quick: boolean; budgetSec: number | null; repeat: number; jobs: number | null } | null {
  for (const seg of segments(command, { powershell })) {
    let w = pixelriverArgs(commandWords(seg, { powershell }));
    if (!w) continue;
    while (w.length && w[0].startsWith('-')) w = w.slice(/^--(?:cwd|host)$/.test(w[0]) ? 2 : 1);
    if (w[0] !== 'scenario' || w[1] !== 'run') continue;
    const args = w.slice(2);
    if (args.some((x) => /^(?:--help|-h)$/.test(x))) continue;
    const names: string[] = [];
    let all = false;
    let changed = false;
    let quick = false;
    let budgetSec: number | null = null;
    let repeat = 1;
    let jobs: number | null = null;
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      // `2>&1 | tail`, `> gate.log`: the shell's, not the gate's, so a full gate written without --all stays a full gate
      if (REDIRECT_WORD.test(a)) {
        if (LONE_REDIRECT.test(a)) i += 1;
        continue;
      }
      if (!a.startsWith('-')) {
        names.push(baseName(a).replace(/\.json$/i, ''));
        continue;
      }
      const eq = a.indexOf('=');
      const flag = eq > 0 ? a.slice(0, eq) : a;
      const value = eq > 0 ? a.slice(eq + 1) : GATE_BOOLEANS.has(flag) ? null : args[++i] ?? null;
      if (flag === '--all') all = true;
      else if (flag === '--changed') changed = true;
      else if (flag === '--quick') quick = true;
      else if (flag === '--budget' && Number.isInteger(Number(value)) && Number(value) >= 1) budgetSec = Number(value);
      else if (flag === '--name' && value) names.push(...value.split(',').map((n) => n.trim()).filter(Boolean));
      else if (flag === '--repeat' && Number.isInteger(Number(value)) && Number(value) >= 1) repeat = Number(value);
      else if (flag === '--jobs' && Number.isInteger(Number(value)) && Number(value) >= 1) jobs = Number(value);
    }
    return { all: all || !names.length, names, changed, quick, budgetSec, repeat, jobs };
  }
  return null;
}

/**
 * Does the shell itself send the gate a command starts to the background? A lone `&` (not `&&`, not a `2>&1`, `&>` or
 * `|&` redirection) after its `scenario run`, past its arguments, redirections, a `| cmd` tail and a group's `; }`:
 * `… scenario run --all &`, `… > gate.log 2>&1 &`, `(…) &`. A `;`, `&&`, `||` or line break first leaves it in front.
 */
export function gateBackgrounded(command: string, { powershell = false }: { powershell?: boolean } = {}) {
  const s = stripQuotesAndComments(command, { powershell });
  const m = /\bpixelriver(?:\.mjs|\.cmd)?\s(?:[^;&|\n]*\s)?scenario\s+run\b/i.exec(s);
  if (!m) return false;
  for (let i = m.index + m[0].length; i < s.length; i++) {
    const c = s[i];
    if (c === ';') {
      const group = /^;[ \t]*\}/.exec(s.slice(i));
      if (!group) return false;
      i += group[0].length - 1;
    } else if (c === '\n' || (c === '|' && s[i + 1] === '|')) return false;
    else if (c === '&') {
      if (s[i + 1] === '&') return false;
      if (s[i - 1] !== '>' && s[i - 1] !== '|' && s[i + 1] !== '>') return true;
    }
  }
  return false;
}

/**
 * How long the gate a command starts takes, from the per-scenario durations the gate records (.pixelriver/scenarios/
 * runs.json, estimateRun as the gate's own estimate reads them), or null with no timing to go on. Not from
 * .pixelriver/hooks/command-times.json: a call sent to the background records the seconds until it was sent there.
 * A --changed run is not estimated: which scenarios it runs is known only once the gate hashes its inputs, and a guess
 * at the whole suite would send a quick affected-only run to the background. A --quick run picks what fits its budget
 * of scenario time: it is estimated at that budget (--budget, else QUICK_BUDGET_DEFAULT_SEC). Reads the runs record and the scenario
 * folder's names, nothing else; loaded only for a scenario run, so the hook stays fast on every other shell call.
 */
export async function gateEstimateMs(root: string, run: NonNullable<ReturnType<typeof gateRunOf>>): Promise<number | null> {
  if (run.quick) return (run.budgetSec ?? QUICK_BUDGET_DEFAULT_SEC) * 1000;
  if (run.changed) return null;
  const { estimateRun, readRuns } = await import('../scenario-runs.mts');
  const { defaultJobs } = await import('../scenarios.mts');
  const runs = readRuns(root);
  const records: Record<string, unknown> = runs.scenarios;
  let names: string[];
  if (run.all) {
    let files: string[] = [];
    try {
      files = readdirSync(path.join(root, 'pixelriver', 'scenarios')).filter((f) => f.toLowerCase().endsWith('.json')).map((f) => `pixelriver/scenarios/${f}`);
    } catch {
      return null;
    }
    // a record whose scenario file is gone is no part of the run
    names = Object.entries(records).filter(([, r]) => r && typeof r === 'object' && 'file' in r && typeof r.file === 'string' && files.includes(r.file)).map(([n]) => n);
  } else names = run.names;
  const tasks = Array.from({ length: run.repeat }, () => names.map((name) => ({ name, sizes: 1 }))).flat();
  if (!tasks.length) return null;
  // the gate's own default (scenarios.mts defaultJobs): four at once, half the --jobs of a recent run the machine's
  // load starved, one at a time on a machine with fewer than 4 logical CPUs
  const estimate = estimateRun(tasks, runs, run.jobs ?? defaultJobs(root).jobs);
  return estimate ? estimate.ms : null;
}

/** The context line for a foreground gate longer than the shell call's timeout. */
export function longGateWarning(ms: number) {
  return `PixelRiver: this gate takes about ${Math.max(1, Math.round(ms / 60_000))} min: run it in the background (Claude Code: run_in_background) and read its result when it ends; never start it again while it runs (pixelriver status shows it).`;
}

/** The shell call's timeout (ms): tool_input.timeout, else DEFAULT_SHELL_TIMEOUT_MS. */
export function shellTimeoutMs(input: unknown) {
  const t = input && typeof input === 'object' && 'timeout' in input ? input.timeout : undefined;
  return typeof t === 'number' && Number.isFinite(t) && t > 0 ? t : DEFAULT_SHELL_TIMEOUT_MS;
}

/** A shell program by its argv[0]: sh, bash, zsh, dash, ksh or ash, with or without a folder and .exe. */
const ARGV_SHELL = /(?:^|[\\/])(?:ba|z|da|k|a)?sh(?:\.exe)?$/i;
/** A shell flag group that ends in c (-c, -lc): the next argument is the script. */
const ARGV_SCRIPT_FLAG = /^-[A-Za-z]*c$/;

/**
 * A command sent as argv (Codex's local shell tool) as the text the guards read: for a shell running a script
 * (`["bash", "-lc", "<script>"]`) the script itself, with its own quoting; any other argv joined by spaces.
 */
export function argvCommand(argv: unknown[]) {
  const words = argv.filter((a) => typeof a === 'string');
  if (words.length && ARGV_SHELL.test(words[0])) {
    const at = words.findIndex((w, i) => i > 0 && ARGV_SCRIPT_FLAG.test(w));
    if (at > 0 && at + 1 < words.length) return words[at + 1];
  }
  return words.join(' ');
}

export async function handle(ctx: { host: string; payload: Record<string, any>; root: string; now?: Date }): Promise<HookResult | null> {
  const p = ctx.payload ?? {};
  if (!SHELL_TOOLS.has(p.tool_name)) return null;
  const raw = p.tool_input?.command;
  const command = Array.isArray(raw) ? argvCommand(raw) : raw;
  if (typeof command !== 'string' || !command.trim()) return null;
  // a command longer than MAX_GUARDED_CHARS carries data (a generated file in a heredoc): its text is not parsed for
  // loops, deletes and commits, since heredoc stripping slows down on thousands of unclosed `<<` words and the hook
  // runs synchronously under a deadline; the build lease is still kept
  const parsed = command.length <= MAX_GUARDED_CHARS;
  // PowerShell reads a backslash inside double quotes as a plain character (Codex and Copilot call every shell "Bash")
  const quoting = { powershell: p.tool_name === 'PowerShell' };
  if (parsed && !runsInBackground(p.tool_input, { tool: p.tool_name, host: ctx.host }) && (isSleepLoop(command, quoting) || isScriptWait(command, quoting))) return { decision: 'deny', reason: sleepLoopReason(ctx.host) };
  // a recursive delete of a folder holding a link that points outside it follows the link (link-guard.mts)
  // a cwd in Git Bash's form (/c/…) is read as the drive path it names, as the paths in the command are
  const cwd = typeof p.cwd === 'string' && p.cwd ? nativePath(p.cwd) : ctx.root;
  // Claude Code names the shell its tool runs (Bash is Git Bash on Windows); Codex and Copilot call every shell "Bash"
  const shell = { tool: p.tool_name, exact: ctx.host === 'claude' };
  const linked = parsed ? linkedDeleteReason(command, { cwd, root: ctx.root, ...shell }) : null;
  if (linked) return { decision: 'deny', reason: linked };
  const moved = leaseRefusal(ctx.root, p, command, { now: ctx.now });
  if (moved) return { decision: 'deny', reason: moved };
  const warnings = [parsed ? nodeModulesLinkLine(command, { cwd, root: ctx.root, ...shell }) : null, leaseOnCommand(ctx.root, p, command, { host: ctx.host, now: ctx.now })].filter(Boolean);
  if (parsed && isBareCommit(command, quoting) && gateApplies(ctx.root)) warnings.push(commitWarning(ctx.root));
  if (parsed && isForcedStageWithoutUser(command)) warnings.push(FORCE_WARNING);
  // a foreground gate the host would kill at its timeout keeps no record, and its retry starts from zero
  // (a gate the host or the shell runs in the background blocks nothing)
  const gate = parsed && !runsInBackground(p.tool_input, { tool: p.tool_name, host: ctx.host }) ? gateRunOf(command, quoting) : null;
  if (gate && !gateBackgrounded(command, quoting)) {
    const ms = await gateEstimateMs(ctx.root, gate);
    if (ms !== null && ms > shellTimeoutMs(p.tool_input)) warnings.push(longGateWarning(ms));
  }
  return warnings.length ? { context: warnings.join('\n') } : null;
}
