// `pixelriver ship-check`: the mechanical ship checks of Finishing on the production build and the source.
//   - kit-in-build / pixelriver-in-build (errors): a build file of any type holds the playtest kit (`__playtest`) or a
//     "pixelriver" string other than the PixelRiver credit (creditScan): the words "Made with PixelRiver" as visible
//     text, or as an alt, aria-label or title; the official badge and logo files (credit.mts, by content hash, whatever
//     they are called) and a path to one of them; and beside any of these its link, the site's name, a translation and
//     the logo's alt. Also allowed: the notice line of the starters' source, and a source map's comments of the source.
//     A path or file that carries an official file's name without its content is reported as changed or converted;
//   - credit-missing: a build that shows the credit in none of those forms (in a page, a script, a stylesheet or JSON;
//     never in a comment, a .txt or a source map). A warning, and an error at the final ship gate (--finishing, or
//     pixelriver/project.json stage finishing or done); a recorded exception, ship.credit="<why>" (a project with no
//     screens of its own, or written terms from Pixel River Inc.: the owner's words, never the agent's), keeps it a
//     warning; credit-words-only (warning): the credit shown as words or a label only, with no official file in the build;
//   - no-build (error): no build folder, or one with no files (a warning when it holds no index.html);
//   - no-source (error): no game code was found, so nothing could be checked: pass --src, never a silent pass;
//     src-not-found (error): a --src entry that is missing, outside the project, no source file or a folder that
//     holds none;
//   - url-params-in-build: the build reads the page URL (location.search/.hash/.href in any spelling, the location
//     object used as a value, document.URL/documentURI/baseURI). An error when the game's source reads it outside a
//     DEV gate (Vite drops dev-only code from a production build, so a read that ships is not dev-only), when the
//     source reads it outside the gate but uses the value only in DEV code, and when no searched source file reads it
//     (pass --src, or name the dependency that reads it: ship.urlDependency="<package>: <why>", then a warning). A
//     deliberate player-facing parameter is allowed with ship.urlParams="<why>" (a warning); a read used only as a
//     share link or a base URL, or in a file copied as-is from public/, is a warning;
//   - stale-build (error): a game source file (or index.html) is newer than the build;
//   - user-input-to-html (error): when the game reads the URL or calls prompt() outside DEV and the build shows it
//     ships (or ship.urlParams allows a parameter), every HTML write built from a value anywhere in the game is an
//     error naming the reading lines: the shape of a `?logo=` injection, read in main.ts and
//     written in ui.ts;
//   - url-read-outside-dev (warning): a read outside a DEV gate this check recognizes, which the build dropped;
//   - html-sink (warning): otherwise, an HTML write built from a value;
//   - template-defaults (error): index.html (else the build's) still holds a starter placeholder: the "Template
//     defaults" comment, the grey-square favicon, theme-color #1e1e1e or the grey page background (html, body and
//     :root only; per engine: the built-in values plus what the installed starter's index.html holds now);
//     ship.templateColors="<why>" keeps a deliberate grey theme-color and background as warnings; or the source still
//     holds the toolkit starters' placeholder game (class PlaceholderGame);
//   - turn-phone (error): a toolkit game whose VIEW.orientation is locked to landscape or portrait and that has no
//     element with data-rotate, the one a phone held the other way shows;
//   - input-coverage (error): an Action in BINDINGS that the game reads (named anywhere besides BINDINGS, PAD_BUTTONS
//     and a string union type) without a PAD_BUTTONS entry or without a touch control (a name passed to
//     setVirtualButton/holdButton or to the game's own helper that forwards it there, a { action, label } touch button,
//     a toolkit game's data-touch="<action>" in markup or code and the `touch` of what it hands to menu.over(), itself or
//     through a helper, a table or a loop, a stick or d-pad for directions, a data-action control for pause and restart;
//     confirm, back and mute come from the tapped menus); ship.inputCoverage.<action>="<how>" turns that action's
//     findings into warnings;
//   - words-residue, words-zero (errors), words-stock, words-drift, words-default-name (warnings): the words lint
//     (words-lint.mts) over text a player can reach: the string literals and template text of the game's source outside
//     DEV code, index.html's text and the JSON content data under src/ and public/. Strings that never reach the
//     screen are left out: import paths, object keys, compared values, union types, the arguments of console.*,
//     new Error(…) and assert calls, selectors and class names, URLs and file paths. Third-party code is not searched
//     (a *.min.js file, a file under vendor/ or third_party/, a .js file under lib/ or libs/, a bundle with a line over
//     100 kB); a note names those files, and a file --src names itself is searched all the same. {{name}} is no
//     leftover when any literal of the code holds "{{" that is not a whole placeholder (a filler's pattern or
//     delimiter) or the code imports a templating package.
//     ship.words.<rule>="<file:line or phrase>: <why>" answers one finding (an error becomes a warning);
//   - automation-branch (warning): game code outside DEV code that reads navigator.webdriver, tests the user agent for
//     an automated browser, tests the WebGL renderer string for a software renderer (ship.rendererFallback="<why>"
//     records a read that only lowers a quality setting), reads the kit's global (window.__playtest, window.__pixelriver)
//     or asks the kit whether it is on (kitClock()). Third-party code is not searched, by the words lint's rule;
//   - kit-edited (warning): a playtest kit file that differs from what `pixelriver kit add` wrote (its kit.json);
//   - weight-total (warning above 15 MB, error above 60 MB unless ship.weight="<why>"), weight-file, weight-audio,
//     weight-image, weight-fonts (warnings): what the build weighs without its source maps (ship-weight.mts), with
//     one `weight:` line always;
//   - waiver-cap (warning): more than five waivers that silence an error. Every active ship.* waiver is listed with
//     its reason at the end. Counted: ship.urlParams, ship.urlDependency, ship.templateColors, ship.credit, all
//     ship.inputCoverage.* keys together as one, and each ship.words waiver that answers an error;
//     ship.rendererFallback and ship.weight are listed only.
// The game's source: index.html's scripts and every file they import (relative, `/` and `@/` paths), plus src/;
// without an index.html entry, the whole project outside node_modules, dot folders, pixelriver/, public/, test folders and
// the build; or the --src folders and files. A module imported only by `import()` inside DEV code is dev-only, and so
// are the playtest kit's own files (by content). DEV gates: `if (G) { … }` or `if (G) stmt;`, `if (!G) return|throw|
// continue` (the rest of the block), `G && …`, `G ? … : …`, where G is import.meta.env.DEV, !import.meta.env.PROD,
// import.meta.env.MODE === 'development', process.env.NODE_ENV !== 'production', import.meta.hot, a const alias of one
// (also imported), or an `&&` chain holding one (`G && x || y` is not a gate). Scripts are lexed: comments, strings,
// template literals and regex literals are told apart (also in <script> of .vue, .svelte and .html files, where
// <!-- --> comments are no code). Links are not followed; files over 20 MB are listed as not searched.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { BRAND_EXT_RE, BRAND_ROOT, CREDIT_TEXT, CREDIT_URL, GAME_BRAND_DIR, LICENSE_TITLE, SOURCE_NOTICE_LINE, STARTER_BADGES, brandPathRange, creditAttributeRanges, labelValues, officialBrandFile, officialBrandHashes, officialNameIn, pathTokenRange, type BrandFile } from './credit.mts';
import { KIT_MANIFEST, KIT_ROOT, kitAddCommand } from './kit.mts';
import { TEMPLATES_ROOT } from './paths.mts';
import { readDirectionPage, weighBuild } from './ship-weight.mts';
import { EXPR, defaultNameHit, htmlTexts, jsonStringValues, lintStrings, parseWordSheet, parseWordWaivers, waiverFor } from './words-lint.mts';
import { projectStage } from './wiki.mts';
import { count as countOf } from './output.mts';
import { errorCode, errorMessage } from './guards.mts';

/** Build files read as text for URL reads and prompt() calls (the kit and "pixelriver" checks read every file). */
const TEXT_EXT_RE = /\.(m?js|cjs|css|html?|json|map|svg|txt|webmanifest|xml)$/i;
const SRC_EXT_RE = /\.(?:[cm]?[jt]sx?|vue|svelte|html?)$/i;
const SCRIPT_EXT_RE = /\.[cm]?[jt]sx?$/i;
const TYPES_ONLY_RE = /\.d\.[cm]?ts$/i;
/** Tests, stories and tool configs: not game code unless the game imports them. */
const NOT_GAME_RE = /\.(?:test|spec|stories|config)\.[cm]?[jt]sx?$/i;
const SKIP_DIRS = new Set(['node_modules', 'coverage', 'playwright-report', 'test-results', '__tests__', 'test', 'tests', 'e2e']);
const SKIP_ROOT_DIRS = new Set(['pixelriver', 'public']);
const RESOLVE_EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.mjs', '.cts', '.cjs', '.vue', '.svelte'];
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_FILES = 20_000;

// ------------------------------------------------------------------------------------------------- lexing

const CODE = 0;
const COMMENT = 1;
const LITERAL = 2;
const MARKUP = 3;
/** Words after which a `/` starts a regex literal, not a division. */
const BEFORE_EXPR_WORDS = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const NON_CODE_SCRIPT_RE = /\btype\s*=\s*['"]?(?:importmap|application\/(?:ld\+)?json|text\/(?:template|html|plain|x-template))/i;

/**
 * Mark the comments (COMMENT) and the insides of strings, template literals and regex literals (LITERAL) of the script
 * in text[from, to). A template's `${…}` is code (nested to any depth); a '…' or "…" string not closed on its line (an
 * apostrophe in JSX text) is no string; a `/` where an operand may start opens a regex literal closed on its line.
 */
function lexScript(text: string, from: number, to: number, kind: Uint8Array) {
  const mark = (a: number, b: number, k: number) => kind.fill(k, a, b);
  const tmpl: number[] = [];
  let depth = 0;
  let prev = '';
  let word = '';
  const templateText = (start: number) => {
    for (let j = start; j < to; j++) {
      const ch = text[j];
      if (ch === '\\') {
        j += 1;
        continue;
      }
      if (ch === '`') {
        mark(start, j, LITERAL);
        prev = '`';
        word = '';
        return j + 1;
      }
      if (ch === '$' && text[j + 1] === '{') {
        mark(start, j, LITERAL);
        tmpl.push(depth);
        depth += 1;
        prev = '{';
        word = '';
        return j + 2;
      }
    }
    mark(start, to, LITERAL);
    return to;
  };
  let i = from;
  while (i < to) {
    const c = text[i];
    const d = text[i + 1];
    if (c === '/' && d === '/') {
      let j = i;
      while (j < to && text[j] !== '\n') j += 1;
      mark(i, j, COMMENT);
      i = j;
    } else if (c === '/' && d === '*') {
      const e = text.indexOf('*/', i + 2);
      const j = e < 0 || e + 2 > to ? to : e + 2;
      mark(i, j, COMMENT);
      i = j;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < to && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
      if (j < to && text[j] === c) {
        mark(i + 1, j, LITERAL);
        i = j + 1;
      } else i += 1;
      prev = c;
      word = '';
    } else if (c === '`') {
      i = templateText(i + 1);
    } else if (c === '/' && regexMayStart(prev, word)) {
      const close = regexClose(text, i, to);
      if (close > 0) {
        mark(i + 1, close, LITERAL);
        i = close + 1;
        while (i < to && /[a-z]/i.test(text[i])) i += 1;
        prev = ')';
      } else {
        prev = '/';
        i += 1;
      }
      word = '';
    } else if (c === '}' && tmpl.length && tmpl[tmpl.length - 1] === depth - 1) {
      depth -= 1;
      tmpl.pop();
      i = templateText(i + 1);
    } else {
      if (c === '{') depth += 1;
      else if (c === '}') depth = Math.max(0, depth - 1);
      if (!/\s/.test(c)) {
        word = /[\w$]/.test(c) ? (i > from && /[\w$]/.test(text[i - 1]) ? word + c : c) : '';
        prev = c;
      }
      i += 1;
    }
  }
}

function regexMayStart(prev: string, word: string) {
  if (!prev) return true;
  if (/[\w$]/.test(prev)) return BEFORE_EXPR_WORDS.has(word);
  return !/[)\]'"`]/.test(prev);
}

/** The index of the `/` that closes the regex literal opened at `at` (classes and escapes kept; one line), or -1. */
function regexClose(text: string, at: number, to: number) {
  let inClass = false;
  for (let j = at + 1; j < to; j++) {
    const ch = text[j];
    if (ch === '\n' || ch === '\r') return -1;
    if (ch === '\\') {
      j += 1;
      continue;
    }
    if (inClass) {
      if (ch === ']') inClass = false;
    } else if (ch === '[') inClass = true;
    else if (ch === '/') return j;
  }
  return -1;
}

/** .vue, .svelte and .html: markup (MARKUP), <!-- --> comments, and every code <script> block lexed as a script. */
function lexMarkup(text: string, kind: Uint8Array) {
  kind.fill(MARKUP);
  const re = /<!--|<script\b([^>]*)>/gi;
  let m;
  while ((m = re.exec(text))) {
    if (m[0] === '<!--') {
      const e = text.indexOf('-->', m.index + 4);
      const end = e < 0 ? text.length : e + 3;
      kind.fill(COMMENT, m.index, end);
      re.lastIndex = end;
      continue;
    }
    const start = m.index + m[0].length;
    const close = /<\/script\s*>/i.exec(text.slice(start));
    const end = close ? start + close.index : text.length;
    if (NON_CODE_SCRIPT_RE.test(m[1])) kind.fill(LITERAL, start, end);
    else {
      kind.fill(CODE, start, end);
      lexScript(text, start, end, kind);
    }
    re.lastIndex = end;
  }
}

/**
 * A source file read for checking: `code` has its comments blanked; `bare` also blanks the insides of strings,
 * templates and regex literals (and markup), so brackets pair up (`pairs`) and gate text in a string counts for nothing.
 */
export type View = { rel: string, raw: string, kind: Uint8Array, code: string, bare: string, pairs: Int32Array, markupCode?: Array<[number, number]>, literals?: Literals };
type Literals = { strings: Array<{ open: number; close: number; text: string; at: number[] }>; regexes: Array<{ open: number; text: string; at?: undefined; close?: undefined }> };
/** A gate expression of a file with its value in a production build, and the aliases known to hold one. */
type GateAtom = { start: number; end: number; value: boolean };
type GateCtx = { atoms: Array<GateAtom>; aliases: Map<string, boolean> };
/** What a check reports about one file (and line). */
type LineFinding = { rule: string; file: string; line: number; message: string; warning?: true };
function viewOf(rel: string, raw: string): View {
  const kind = new Uint8Array(raw.length);
  if (SCRIPT_EXT_RE.test(rel)) lexScript(raw, 0, raw.length, kind);
  else lexMarkup(raw, kind);
  const code = new Array(raw.length);
  const bare = new Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const k = kind[i];
    const nl = ch === '\n' || ch === '\r';
    code[i] = k === COMMENT && !nl ? ' ' : ch;
    bare[i] = k !== CODE && !nl ? ' ' : ch;
  }
  const bareText = bare.join('');
  return { rel, raw, kind, code: code.join(''), bare: bareText, pairs: pairBrackets(bareText) };
}

function pairBrackets(s: string) {
  const pairs = new Int32Array(s.length).fill(-1);
  const stack: number[] = [];
  const OPEN = { ')': '(', ']': '[', '}': '{' };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '(' || c === '[' || c === '{') stack.push(i);
    else if (c === ')' || c === ']' || c === '}') {
      let k = stack.length - 1;
      while (k >= 0 && s[stack[k]] !== OPEN[c]) k -= 1;
      if (k < 0) continue;
      const o = stack[k];
      stack.length = k;
      pairs[o] = i;
      pairs[i] = o;
    }
  }
  return pairs;
}

const inCode = (view: View, i: number) => view.kind[i] === CODE || view.kind[i] === MARKUP;

/**
 * The markup ranges that hold code: event-handler attribute values (onclick="…", @click="…", v-on:click="…",
 * on:click={…}) and, in a .svelte file, its {…} expressions. Text and other attribute values are not code.
 */
function markupCodeRanges(view: View): Array<[number, number]> {
  if (view.markupCode) return view.markupCode;
  const out: Array<[number, number]> = [];
  const text = view.raw;
  const isMarkup = (i: number) => view.kind[i] === MARKUP;
  for (const m of text.matchAll(/\s(?:on[a-z][\w-]*|@[\w.:-]+|v-on:[\w.:-]+|on:[\w|-]+)\s*=\s*("[^"]*"|'[^']*'|\{)/gi)) {
    if (!isMarkup(m.index)) continue;
    const start = m.index + m[0].length - m[1].length;
    if (m[1] === '{') {
      const end = matchClose(text, start + 1, '{', '}');
      out.push([start, end < 0 ? text.length : end]);
    } else out.push([start + 1, start + m[1].length - 1]);
  }
  if (/\.svelte$/i.test(view.rel)) {
    for (let i = 0; i < text.length; i++) {
      if (text[i] !== '{' || !isMarkup(i)) continue;
      const end = matchClose(text, i + 1, '{', '}');
      out.push([i, end < 0 ? text.length : end]);
      if (end > 0) i = end - 1;
    }
  }
  view.markupCode = out;
  return out;
}

/** Is index `i` code that runs: a script, or markup that holds code (an event handler, a Svelte {…})? */
const runsAsCode = (view: View, i: number): boolean => view.kind[i] === CODE || (view.kind[i] === MARKUP && markupCodeRanges(view).some(([a, b]) => i >= a && i < b));

// ------------------------------------------------------------------------------------------------- DEV gates

const ENV = String.raw`\bimport\s*\.\s*meta\s*\.\s*env\s*(?:\?\.|\.)\s*`;
const NODE_ENV = String.raw`\bprocess\s*\.\s*env\s*\.\s*NODE_ENV\b`;
/** Expressions whose value in a production build is known: [regex, value(match)]. */
const GATES: Array<[RegExp, (m: RegExpMatchArray) => boolean]> = [
  [new RegExp(String.raw`${ENV}DEV\b`, 'g'), () => false],
  [new RegExp(String.raw`${ENV}PROD\b`, 'g'), () => true],
  [/\bimport\s*\.\s*meta\s*\.\s*hot\b/g, () => false],
  [new RegExp(String.raw`(?:${ENV}MODE\b|${NODE_ENV})\s*([!=])==?\s*(['"\`])(development|production)\2`, 'g'), (m) => (m[3] === 'production') === (m[1] === '=')],
  [new RegExp(String.raw`(['"\`])(development|production)\1\s*([!=])==?\s*(?:${ENV}MODE\b|${NODE_ENV})`, 'g'), (m) => (m[2] === 'production') === (m[3] === '=')],
];
const TRUE = '\u0001';
const FALSE = '\u0002';
const STMT_WORDS = new Set(['return', 'throw', 'case', 'yield', 'else', 'do', 'export', 'default', 'in', 'of', 'extends']);
const GROUPING_WORDS = new Set(['return', 'typeof', 'void', 'await', 'in', 'of', 'case', 'throw', 'yield', 'delete', 'new', 'else', 'do']);

/** The gate expressions of a file: [{ start, end, value }]. */
function gateAtoms(view: View) {
  const out: Array<GateAtom> = [];
  for (const [re, value] of GATES) {
    for (const m of view.code.matchAll(re)) if (view.kind[m.index] === CODE) out.push({ start: m.index, end: m.index + m[0].length, value: value(m) });
  }
  return out;
}

/** The value of bare[a, b) in a production build: true, false, or undefined (unknown). */
function prodValue(view: View, a: number, b: number, ctx: GateCtx): boolean | undefined {
  const n = view.bare.slice(a, b).split('');
  for (const at of ctx.atoms) {
    if (at.start < a || at.end > b) continue;
    for (let j = at.start; j < at.end; j++) n[j - a] = ' ';
    n[at.start - a] = at.value ? TRUE : FALSE;
  }
  let s = n.join('');
  s = s.replace(/(?<![\w$.])[A-Za-z_$][\w$]*(?![\w$])/g, (w) => {
    if (w === 'true') return TRUE.padEnd(w.length);
    if (w === 'false') return FALSE.padEnd(w.length);
    return ctx.aliases.has(w) ? (ctx.aliases.get(w) ? TRUE : FALSE).padEnd(w.length) : w;
  });
  return evalGate(s);
}

function evalGate(s: string): boolean | undefined {
  s = s.trim();
  if (!s) return undefined;
  while (s[0] === '(' && closeOf(s, 0) === s.length - 1) s = s.slice(1, -1).trim();
  const or = splitOps(s, '||');
  if (or.length > 1) {
    const v = or.map(([a, b]) => evalGate(s.slice(a, b)));
    return v.includes(true) ? true : v.every((x) => x === false) ? false : undefined;
  }
  const nc = splitOps(s, '??');
  if (nc.length > 1) return evalGate(s.slice(nc[0][0], nc[0][1])); // a boolean is never nullish: the left side wins
  const and = splitOps(s, '&&');
  if (and.length > 1) {
    const v = and.map(([a, b]) => evalGate(s.slice(a, b)));
    return v.includes(false) ? false : v.every((x) => x === true) ? true : undefined;
  }
  if (s[0] === '!') {
    const v = evalGate(s.slice(1));
    return v === undefined ? undefined : !v;
  }
  if (s === TRUE) return true;
  if (s === FALSE) return false;
  return undefined;
}

function closeOf(s: string, open: number) {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '(' || s[i] === '[' || s[i] === '{') depth += 1;
    else if (s[i] === ')' || s[i] === ']' || s[i] === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** The [start, end) ranges of s split at the top-level 2-character operator `op` (not `op=`). */
function splitOps(s: string, op: string) {
  const out: Array<[number, number]> = [];
  let depth = 0;
  let last = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '(' || c === '[' || c === '{') depth += 1;
    else if (c === ')' || c === ']' || c === '}') depth -= 1;
    else if (depth === 0 && c === op[0] && s[i + 1] === op[1] && s[i + 2] !== '=' && s[i + 2] !== op[1] && s[i - 1] !== op[0]) {
      out.push([last, i]);
      i += 1;
      last = i + 1;
    }
  }
  out.push([last, s.length]);
  return out;
}

const isSpace = (c: string) => c === ' ' || c === '\t' || c === '\n' || c === '\r';

function skipSpace(s: string, i: number) {
  while (i < s.length && isSpace(s[i])) i += 1;
  return i;
}

/** At a newline at the top level of an expression: does the expression go on (an operator ends or starts a line)? */
function continuesAt(bare: string, i: number) {
  let p = i - 1;
  while (p >= 0 && isSpace(bare[p])) p -= 1;
  const q = skipSpace(bare, i + 1);
  if (p >= 0 && /[([{,.=+\-*%&|^!~?:<>]/.test(bare[p])) return true;
  return /^(?:\?\.|\?\?|&&|\|\||\.(?!\.)|\?|:)/.test(bare.slice(q, q + 2));
}

/** The end of the statement starting at s (after a braceless `if (…)`): its `;`, a closing bracket, or the end of its line. */
function statementEnd(view: View, s: number) {
  const { bare, pairs } = view;
  for (let i = s; i < bare.length; i++) {
    const c = bare[i];
    if (c === '(' || c === '[' || c === '{') {
      if (pairs[i] < 0) return -1;
      i = pairs[i];
      continue;
    }
    if (c === ')' || c === ']' || c === '}') return i;
    if (c === ';') return i + 1;
    if (c === '\n' && !continuesAt(bare, i)) return i;
  }
  return bare.length;
}

function branchEnd(view: View, s: number) {
  if (view.bare[s] === '{') return view.pairs[s] < 0 ? -1 : view.pairs[s] + 1;
  return statementEnd(view, s);
}

/** Does the branch bare[s, e) always leave: its last statement is return, throw or continue? */
function exitsAlways(view: View, s: number, e: number) {
  let t = view.bare.slice(s, e).trim();
  if (t[0] === '{') t = t.slice(1, -1);
  t = t.replace(/[\s;]+$/, '');
  let ok = false;
  for (const m of t.matchAll(/(?<![\w$.])(?:return|throw|continue)\b/g)) {
    if (closeDepth(t, m.index) !== 0) continue;
    const before = t.slice(0, m.index).trimEnd();
    if (before && !/[;{}]$/.test(before)) continue; // not where a statement starts
    ok = !/;\s*\S/.test(topLevel(t.slice(m.index)));
  }
  return ok;
}

function closeDepth(t: string, end: number) {
  let depth = 0;
  for (let i = 0; i < end; i++) {
    if (t[i] === '(' || t[i] === '[' || t[i] === '{') depth += 1;
    else if (t[i] === ')' || t[i] === ']' || t[i] === '}') depth -= 1;
  }
  return depth;
}

/** The text with every bracketed group blanked (top-level characters kept). */
function topLevel(t: string) {
  let depth = 0;
  let out = '';
  for (const c of t) {
    if (c === '(' || c === '[' || c === '{') depth += 1;
    out += depth ? ' ' : c;
    if (c === ')' || c === ']' || c === '}') depth = Math.max(0, depth - 1);
  }
  return out;
}

/** The index of the `}` that closes the block holding `at`, or -1 (top level, or inside parentheses). */
function enclosingBlockEnd(view: View, at: number) {
  const { bare, pairs } = view;
  for (let k = at - 1; k >= 0; k--) {
    const c = bare[k];
    if ((c === ')' || c === ']' || c === '}') && pairs[k] >= 0) {
      k = pairs[k];
      continue;
    }
    if (c === '{') return pairs[k];
    if (c === '(' || c === '[') return -1;
  }
  return -1;
}

/** The start of the expression holding index p (walking back over brackets to an operator that ends an expression). */
function exprStart(view: View, p: number) {
  const { bare, pairs } = view;
  let k = p - 1;
  while (k >= 0) {
    const c = bare[k];
    if (c === ')' || c === ']' || c === '}') {
      if (pairs[k] < 0) return k + 1;
      k = pairs[k] - 1;
      continue;
    }
    if (c === '(' || c === '[' || c === '{' || c === ';' || c === ',' || c === ':') return k + 1;
    if (c === '?' && bare[k + 1] !== '.' && bare[k + 1] !== '?' && bare[k - 1] !== '?') return k + 1;
    if (c === '=') {
      if (bare[k + 1] === '>') return k + 2; // an arrow body
      if (bare[k + 1] !== '=' && !/[=!<>]/.test(bare[k - 1] ?? '')) return k + 1; // an assignment
    }
    if (/[\w$]/.test(c)) {
      let w = k;
      while (w > 0 && /[\w$]/.test(bare[w - 1])) w -= 1;
      if (STMT_WORDS.has(bare.slice(w, k + 1))) return k + 1;
      k = w - 1;
      continue;
    }
    if (c === '\n' && !continuesAt(bare, k)) return k + 1;
    k -= 1;
  }
  return 0;
}

/**
 * The end of the expression from p: its `;` or `,`, a closing bracket, a `:` not of its own ternary, an assignment or the
 * end of its line; `q` is its first top-level ternary `?` (−1) and `colon` the `:` that answers it.
 */
function exprEnd(view: View, p: number) {
  const { bare, pairs } = view;
  let pending = 0;
  let q = -1;
  let colon = -1;
  for (let k = p; k < bare.length; k++) {
    const c = bare[k];
    if (c === '(' || c === '[' || c === '{') {
      if (pairs[k] < 0) return { end: k, q, colon };
      k = pairs[k];
      continue;
    }
    if (c === ')' || c === ']' || c === '}' || c === ';' || c === ',') return { end: k, q, colon };
    if (c === '?' && bare[k + 1] !== '.' && bare[k + 1] !== '?' && bare[k - 1] !== '?') {
      if (q < 0) q = k;
      pending += 1;
    } else if (c === ':') {
      if (!pending) return { end: k, q, colon };
      pending -= 1;
      if (pending === 0 && colon < 0) colon = k;
    } else if (c === '=' && bare[k + 1] !== '=' && bare[k + 1] !== '>' && !/[=!<>]/.test(bare[k - 1])) return { end: k, q, colon };
    else if (c === '\n' && !continuesAt(bare, k)) return { end: k, q, colon };
  }
  return { end: bare.length, q, colon };
}

/** Is the `(` at `open` a grouping parenthesis (not a call's, nor an if/while/for condition's)? */
function isGrouping(view: View, open: number) {
  let k = open - 1;
  while (k >= 0 && isSpace(view.bare[k])) k -= 1;
  if (k < 0) return true;
  const c = view.bare[k];
  if (c === ')' || c === ']') return false;
  if (!/[\w$]/.test(c)) return true;
  let w = k;
  while (w > 0 && /[\w$]/.test(view.bare[w - 1])) w -= 1;
  return GROUPING_WORDS.has(view.bare.slice(w, k + 1));
}

/** The dev-only ranges a gate expression at [p0, p1) makes: the rest of its `&&` chain, or the branch of its `?:` that never runs. */
function exprRanges(view: View, p0: number, p1: number, ctx: GateCtx) {
  const out: Array<[number, number]> = [];
  let a0 = p0;
  let a1 = p1;
  for (let up = 0; up < 4; up++) {
    const start = exprStart(view, a0);
    const { end, q, colon } = exprEnd(view, a1);
    const condEnd = q >= 0 ? q : end;
    const s = view.bare.slice(start, condEnd);
    const part = splitOps(s, '||').flatMap(([a, b]) => splitOps(s.slice(a, b), '??').map(([c, d]) => [a + c, a + d])).find(([a, b]) => start + a <= a0 && a0 < start + b);
    if (part) {
      const ps = s.slice(part[0], part[1]);
      const ops = splitOps(ps, '&&');
      const k = ops.findIndex(([a, b]) => start + part[0] + a <= a0 && a0 < start + part[0] + b);
      if (k >= 0 && k < ops.length - 1 && prodValue(view, start + part[0] + ops[k][0], start + part[0] + ops[k][1], ctx) === false) {
        out.push([start + part[0] + ops[k][1], start + part[1]]);
      }
    }
    if (q >= 0 && colon > q) {
      const v = prodValue(view, start, q, ctx);
      if (v === false) out.push([q + 1, colon]);
      else if (v === true) out.push([colon + 1, end]);
    }
    // a gate in parentheses: look at the expression the parentheses sit in
    if (view.bare[start - 1] === '(' && view.pairs[start - 1] === end && isGrouping(view, start - 1)) {
      a0 = start - 1;
      a1 = end + 1;
      continue;
    }
    break;
  }
  return out;
}

/** The [start, end) ranges of a file that a production build never runs (see the header). */
function devRanges(view: View, ctx: GateCtx) {
  const { bare, pairs } = view;
  const out: Array<[number, number]> = [];
  if (!ctx.atoms.length && !ctx.aliases.size) return out;
  for (const m of bare.matchAll(/(?<![\w$.])if\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const close = pairs[open];
    if (close < 0) continue;
    const v = prodValue(view, open + 1, close, ctx);
    if (v === undefined) continue;
    const s = skipSpace(bare, close + 1);
    const e = branchEnd(view, s);
    if (e < 0) continue;
    if (v === false) {
      out.push([s, e]);
      continue;
    }
    const after = skipSpace(bare, e);
    if (/^else\b/.test(bare.slice(after, after + 5))) {
      const es = skipSpace(bare, after + 4);
      const ee = branchEnd(view, es);
      if (ee > 0) out.push([es, ee]);
      continue;
    }
    // `if (!DEV) return …;` where a statement starts: the rest of the block never runs in production
    let k = m.index - 1;
    while (k >= 0 && isSpace(bare[k])) k -= 1;
    if (k >= 0 && !/[;{}]/.test(bare[k])) continue;
    if (!exitsAlways(view, s, e)) continue;
    const blockEnd = enclosingBlockEnd(view, m.index);
    if (blockEnd > e) out.push([e, blockEnd]);
  }
  const uses = [...ctx.atoms];
  for (const [name, value] of ctx.aliases) {
    for (const u of bare.matchAll(new RegExp(String.raw`(?<![\w$.])${escapeRe(name)}(?![\w$])`, 'g'))) {
      if (/^\s*(?::\s*boolean\s*)?=(?![=>])/.test(bare.slice(u.index + name.length, u.index + name.length + 24))) continue; // its declaration
      uses.push({ start: u.index, end: u.index + name.length, value });
    }
  }
  for (const at of uses) out.push(...exprRanges(view, at.start, at.end, ctx));
  return out;
}

const inRanges = (ranges: Array<[number, number]>, i: number) => ranges.some(([a, b]) => i >= a && i < b);
const escapeRe = (s: string) => s.replace(/[$^.*+?()[\]{}|\\]/g, '\\$&');

/** `const NAME = <gate>` in a file: its DEV aliases and the exported ones. */
const ALIAS_RE = /\b(export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::\s*boolean\s*)?=(?![=>])/g;
function localAliases(view: View, atoms: Array<GateAtom>) {
  const aliases = new Map<string, boolean>();
  const exported = new Map<string, boolean>();
  if (!atoms.length) return { aliases, exported };
  for (const m of view.bare.matchAll(ALIAS_RE)) {
    const a = m.index + m[0].length;
    const v = prodValue(view, a, exprEnd(view, a).end, { atoms, aliases });
    if (v === undefined) continue;
    aliases.set(m[2], v);
    if (m[1]) exported.set(m[2], v);
  }
  return { aliases, exported };
}

// ------------------------------------------------------------------------------------------------- imports

const STATIC_IMPORT_RE = /\bimport\s+(?!type\s)(?:[\w$*{}\s,]+?\s+from\s*)?(['"])([^'"\n]+)\1/g;
const EXPORT_FROM_RE = /\bexport\s+(?!type\s)(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*(['"])([^'"\n]+)\1/g;
const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*(['"`])([^'"`$\n]+)\1\s*[,)]/g;
const URL_REF_RE = /\bnew\s+URL\s*\(\s*(['"`])([^'"`$\n]+)\1\s*,\s*import\s*\.\s*meta\s*\.\s*url\s*\)/g;
const SCRIPT_SRC_RE = /<script\b[^>]*?\bsrc\s*=\s*(["']?)([^"'\s>]+)\1[^>]*>/gi;
const NAMED_IMPORT_RE = /\bimport\s+(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*(['"])([^'"\n]+)\2/g;

/** The files a file loads: [{ spec, index, dynamic }] (a static import, export-from, import(), new URL(…, import.meta.url), <script src>). */
function refsOf(view: View) {
  const out: Array<{ spec: string; index: number; dynamic: boolean; html?: boolean }> = [];
  for (const re of [STATIC_IMPORT_RE, EXPORT_FROM_RE, URL_REF_RE]) {
    for (const m of view.code.matchAll(re)) if (view.kind[m.index] === CODE) out.push({ spec: m[2], index: m.index, dynamic: false });
  }
  for (const m of view.code.matchAll(DYNAMIC_IMPORT_RE)) if (view.kind[m.index] === CODE) out.push({ spec: m[2], index: m.index, dynamic: true });
  if (/\.html?$/i.test(view.rel)) {
    for (const m of view.raw.matchAll(SCRIPT_SRC_RE)) {
      if (view.kind[m.index] !== MARKUP || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(m[2])) continue;
      out.push({ spec: /^(?:\/|\.\.?\/)/.test(m[2]) ? m[2] : `./${m[2]}`, index: m.index, dynamic: false, html: true });
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------- URL and prompt() input

/** A property access in any spelling: `.x`, `?.x`, `["x"]`, `?.["x"]`. */
const ACCESS = String.raw`\s*(?:\?\.|\.)\s*|\s*(?:\?\.)?\[\s*['"\`]`;
/** Not an assignment (`location.href = "/"` navigates; it reads nothing). */
const NOT_SET = String.raw`(?!\s*['"\`]?\s*\]?\s*=(?!=))`;
const GLOBAL = String.raw`(?:window|self|globalThis|document|top|parent)`;
/** A named read of the page URL. */
const URL_READ_RE = new RegExp([
  String.raw`\blocation(?:['"\`]\s*\])?(?:${ACCESS})(?:search|hash|href)\b${NOT_SET}`,
  String.raw`\blocation\s*(?:\?\.|\.)\s*toString\s*\(`,
  String.raw`\bdocument(?:${ACCESS})(?:URL|documentURI|baseURI)\b${NOT_SET}`,
  String.raw`\{[^{}]*\b(?:search|hash|href)\b[^{}]*\}\s*=\s*(?:${GLOBAL}\s*(?:\?\.|\.)\s*)?location\b`,
  String.raw`\{[^{}]*\blocation\s*:\s*(?:\{[^{}]*\}|[\w$]+)[^{}]*\}\s*=\s*(?:window|self|globalThis)\b`,
].join('|'), 'g');
/** The location object itself; a use of it as a value (`const loc = location`, `parse(location)`, `${location}`) is a read. */
const LOCATION_RE = new RegExp(String.raw`(?:\b${GLOBAL}\s*(?:\?\.|\.)\s*|\b(?:window|self|globalThis)\s*(?:\?\.)?\[\s*['"\`])?\blocation\b(?:['"\`]\s*\])?`, 'g');
const PROMPT_RE = /(\b(?:window|globalThis|self)\s*(?:\?\.|\.)\s*)?\bprompt\s*(?:\?\.\s*)?\(/g;
/** Input from storage or another window: a warning (the same player, or a frame) rather than an error. */
const OTHER_INPUT_RE = /\blocalStorage\b|\bsessionStorage\b|\bpostMessage\b|\bonmessage\b/;

/**
 * Is the full page URL only a share link (navigator.share, clipboard.writeText) or the base of `new URL(path, base)`?
 * Only when the read is the whole argument (`url: location.href`), not part of an expression.
 */
function benignKind(text: string, start: number, end: number): 'share' | 'base' | null {
  const next = text.slice(end, end + 8).trimStart()[0];
  if (next && !/[,)}]/.test(next)) return null;
  let depth = 0;
  let crossed = false;
  let commas = 0;
  for (let k = start - 1; k >= Math.max(0, start - 400); k--) {
    const c = text[k];
    if (c === ')' || c === ']' || c === '}') depth += 1;
    else if (c === '[') {
      if (depth === 0) return null;
      depth -= 1;
    } else if (c === '{') {
      if (depth > 0) depth -= 1;
      else if (crossed) return null;
      else crossed = true;
    } else if (c === '(') {
      if (depth > 0) {
        depth -= 1;
        continue;
      }
      const callee = text.slice(Math.max(0, k - 40), k);
      if (/\bnew\s+URL\s*$/.test(callee) && commas === 1 && !crossed) return 'base';
      if (/(?:\bshare|\bwriteText|\bcanShare)\s*(?:\?\.\s*)?$/.test(callee)) return 'share';
      return null;
    } else if (c === ',' && depth === 0 && !crossed) commas += 1;
    else if (c === ';') return null;
  }
  return null;
}

/** The innermost bracket group (any of `([{` when `kinds` allows it) around `index`: [open, close], or null. */
function enclosingGroup(view: View, index: number, kinds = '([{') {
  let best: [number, number] | null = null;
  for (let k = index - 1; k >= 0; k--) {
    const c = view.bare[k];
    if (!kinds.includes(c) && c !== ')' && c !== ']' && c !== '}') continue;
    const close = view.pairs[k];
    if (close === undefined || close < 0) continue;
    if (close < k) {
      k = close; // a closed group before index: skip over it
      continue;
    }
    if (kinds.includes(c) && close > index) {
      best = [k, close];
      break;
    }
  }
  return best;
}

/**
 * Where the file binds its own `location` (a variable, a destructured name, a parameter, a function or a class): the
 * ranges in which a bare `location` is that binding, not the page's. A declaration covers its block (or the file); a
 * parameter covers its function's body.
 */
function localLocationScopes(view: View): Array<[number, number]> {
  const { bare } = view;
  const all: [number, number] = [0, bare.length];
  const blockOf = (i: number) => enclosingGroup(view, i, '{') ?? all;
  const scopes: Array<[number, number]> = [];
  if (/\b(?:function|class)\s+location\b/.test(bare)) return [all];
  for (const m of bare.matchAll(/\b(?:const|let|var)\s+location\b/g)) scopes.push(blockOf(m.index));
  // a destructuring pattern that binds location ({ location } = quest, for (const [id, location] of m)):
  // "location: where" renames it away, "where: location" binds it
  const binds = (pattern: string) => /(?<![\w$.])location\b(?!\s*:)/.test(pattern);
  for (const m of bare.matchAll(/\b(?:const|let|var)\s*([{[])/g)) {
    const open = m.index + m[0].length - 1;
    const close = view.pairs[open];
    if (close > open && binds(bare.slice(open + 1, close))) scopes.push(blockOf(m.index));
  }
  // the body of a function whose parameter list (open, close) binds location
  const body = (close: number, at: number): [number, number] | null => {
    const after = bare.slice(close + 1);
    const arrow = /^\s*(?::[^=;{]*)?=>\s*/.exec(after);
    const start = close + 1 + (arrow ? arrow[0].length : (/^\s*(?::[^{;]*)?/.exec(after)?.[0].length ?? 0));
    if (bare[start] === '{' && view.pairs[start] > start) return [at - 1, view.pairs[start]];
    if (!arrow) return null;
    const outer = enclosingGroup(view, at);
    return [at - 1, outer ? outer[1] : bare.length];
  };
  for (const m of bare.matchAll(/\(/g)) {
    const open = m.index;
    const close = view.pairs[open];
    if (!(close > open) || /\b(?:if|while|for|switch|with|catch)\s*$/.test(bare.slice(Math.max(0, open - 10), open))) continue;
    const params = bare.slice(open + 1, close);
    if (!/(?<![\w$.])location\b/.test(params)) continue;
    // a plain parameter, or one inside a destructured parameter, followed by a body
    const plain = /(?:^|,)\s*location\s*(?:[,=:?]|$)/.test(params);
    const destructured = [...params.matchAll(/[{[]/g)].some((p) => {
      const o = open + 1 + p.index;
      const c = view.pairs[o];
      return c > o && binds(bare.slice(o + 1, c));
    });
    if (!plain && !destructured) continue;
    if (!/^\s*(?:=>|\{|:)/.test(bare.slice(close + 1, close + 40))) continue;
    const range = body(close, open);
    if (range) scopes.push(range);
  }
  for (const m of bare.matchAll(/(?<![\w$.])location\s*=>/g)) {
    const range = body(m.index + 'location'.length - 1, m.index);
    if (range) scopes.push(range);
  }
  return scopes;
}

/** Is the `)` at `close` the end of an if/while condition? */
function conditionParen(text: string, close: number, view: View | null) {
  let open = -1;
  if (view) open = view.pairs[close];
  else {
    let d = 0;
    for (let k = close; k >= Math.max(0, close - 300); k--) {
      if (text[k] === ')') d += 1;
      else if (text[k] === '(' && --d === 0) {
        open = k;
        break;
      }
    }
  }
  return open > 0 && /\b(?:if|while)\s*$/.test(text.slice(Math.max(0, open - 10), open));
}

/** Is the location object at [index, index+len) used as a value (a read), not tested, navigated or read through a safe property? */
function locationValueUse(text: string, index: number, len: number, prefixed: boolean, view: View | null, local: Array<[number, number]>) {
  const before = text.slice(Math.max(0, index - 30), index);
  const after = text.slice(index + len, index + len + 40);
  if (!prefixed && (/(?:\?\.|\.)\s*$|\[\s*['"`]$|@\s*$/.test(before) || local.some(([a, b]) => index > a && index < b))) return false; // another object's, the file's own (in its scope), a WGSL @location
  if (/^\s*(?:\?\.)?\(/.test(after)) return false; // a call: a function named location (shader code), not the page's location
  // a bare `location` is code only between operators (not class="location-label", >location<, #location or "location")
  if (!prefixed && (!/(?:[=(,+:?[{]|\$\{|\breturn)\s*$/.test(before) || !/^\s*(?:[;),}\]+:]|$|\r?\n)/.test(after))) return false;
  if (/\b(?:typeof|delete|void|const|let|var|function|class|import|export)\s*$/.test(before) || /!\s*$/.test(before)) return false;
  if (/^\s*(?:\?\.|\.)\s*[\w$]|^\s*(?:\?\.)?\[/.test(after)) return false; // a property: search/hash/href are URL_READ_RE's
  if (/^\s*(?:[-+*/%&|^]|\?\?|\|\||&&)?=(?![=>])/.test(after)) return false; // an assignment navigates
  if (/^\s*(?:&&|\|\||\?\?|[!=]==?|instanceof\b|\?(?![.?]))/.test(after)) return false; // a test
  if (/^\s*\??:/.test(after) && !/\?\s*$/.test(before)) return false; // an object key or a type annotation
  if (/^\s*\}\s*=(?!=)/.test(after)) return false; // a destructuring target
  const paren = /^\s*\)/.exec(after);
  if (paren && conditionParen(text, index + len + paren[0].length - 1, view)) return false;
  return true;
}

/**
 * The page-URL reads of a text: [{ index, token, kind: 'read'|'share'|'base' }]. With a view (source) only code counts;
 * without one (a built file) the raw text is searched.
 */
function findUrlReads(text: string, view: View | null) {
  const out: Array<{ index: number; token: string; kind: 'read' | 'share' | 'base'; bare?: boolean }> = [];
  // in .html/.vue/.svelte only scripts and event handlers are code: "pick a parcel, location, and route" in a meta
  // description or page text reads nothing
  const okStart = (i: number) => !view || runsAsCode(view, i) || (view.kind[i] === LITERAL && /\[\s*['"`]$/.test(text.slice(Math.max(0, i - 4), i)));
  for (const m of text.matchAll(URL_READ_RE)) {
    if (!okStart(m.index)) continue;
    const end = m.index + m[0].length;
    const kind = /href|URL|documentURI|baseURI/.test(m[0]) ? benignKind(text, m.index, end) ?? 'read' : 'read';
    out.push({ index: m.index, token: excerpt(m[0]), kind });
  }
  const local = view ? localLocationScopes(view) : [];
  for (const m of text.matchAll(LOCATION_RE)) {
    if (!okStart(m.index)) continue;
    const prefixed = /^(?:window|self|globalThis|document|top|parent)\b/.test(m[0]);
    if (!locationValueUse(text, m.index, m[0].length, prefixed, view, local)) continue;
    const end = m.index + m[0].length;
    out.push({ index: m.index, token: excerpt(text.slice(m.index, end + 24)), kind: benignKind(text, m.index, end) ?? 'read', bare: !prefixed });
  }
  return out.sort((a, b) => a.index - b.index);
}

/**
 * The calls of the global prompt() (or window.prompt(), globalThis.prompt()): not a method (`hud.prompt(…)`), not a
 * method or function definition or signature (`prompt(text) {`, `prompt(t: string): void`), not the file's own `prompt`.
 */
function findPromptCalls(text: string, view: View | null) {
  const out: Array<{ index: number; token: string }> = [];
  const own = view && /(?:\bfunction\s*\*?\s*|\b(?:const|let|var)\s+|\bimport\s+)prompt\b|\bimport\s*(?:type\s+)?\{[^}]*\bprompt\b[^}]*\}\s*from|[{,]\s*prompt\s*[,}]\s*=/.test(view.bare);
  for (const m of text.matchAll(PROMPT_RE)) {
    if (view && !inCode(view, m.index)) continue;
    const before = text.slice(Math.max(0, m.index - 40), m.index);
    if (!m[1]) {
      if (/(?:\?\.|\.)\s*$/.test(before)) continue; // a method call
      if (/\b(?:function\s*\*?|async|get|set|static|public|private|protected|override)\s*$/.test(before) || own) continue;
    }
    const open = m.index + m[0].length - 1;
    const close = view ? view.pairs[open] : matchClose(text, open + 1, '(', ')') - 1;
    if (close > 0) {
      const after = text.slice(close + 1, close + 200);
      const args = text.slice(open + 1, close);
      const prev = before.trimEnd().slice(-1);
      if (/^\s*\{/.test(after)) continue; // a definition: prompt(text) { … }
      if (prev !== '?' && prev !== ':' && (/^\s*:\s*[^;{}\n]*\{/.test(after) || /^\s*[\w$]+\s*\??\s*:/.test(args))) continue; // a typed definition or signature
    }
    out.push({ index: m.index, token: 'prompt()' });
  }
  return out;
}

/** The index just after the `close` that ends a group opened just before `from`, or -1 (strings and comments skipped). */
function matchClose(text: string, from: number, open: string, close: string) {
  let depth = 1;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    const next = text[i + 1];
    if (c === '/' && next === '/') {
      i = text.indexOf('\n', i);
      if (i < 0) return -1;
    } else if (c === '/' && next === '*') {
      i = text.indexOf('*/', i + 2);
      if (i < 0) return -1;
      i += 1;
    } else if (c === '"' || c === "'" || c === '`') {
      i = skipString(text, i);
      if (i < 0) return -1;
    } else if (c === open) {
      depth += 1;
    } else if (c === close) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

/** The index of the quote that closes the string opened at `at` (backslash escapes kept), or -1. */
function skipString(text: string, at: number) {
  const q = text[at];
  for (let i = at + 1; i < text.length; i++) {
    if (text[i] === '\\') {
      i += 1;
      continue;
    }
    if (text[i] === q) return i;
    if (q !== '`' && text[i] === '\n') return -1;
  }
  return -1;
}

/**
 * A read whose value only DEV code uses: `const params = new URLSearchParams(location.search);` with every later use of
 * `params` inside a DEV range. Production then never uses the value, but the build keeps the read.
 */
function valueUsedOnlyInDev(view: View, at: number, ranges: Array<[number, number]>) {
  const { bare, pairs } = view;
  let k = at - 1;
  while (k >= 0) {
    const c = bare[k];
    if ((c === ')' || c === ']') && pairs[k] >= 0) {
      k = pairs[k] - 1;
      continue;
    }
    if (c === '{' || c === '}' || c === ';') break;
    k -= 1;
  }
  const m = /^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;]*?)?=(?![=>])/d.exec(bare.slice(k + 1, at));
  if (!m) return false;
  const name = m[1];
  const declAt = k + 1 + m.indices![1]![0];
  let uses = 0;
  for (const u of bare.matchAll(new RegExp(String.raw`(?<![\w$.])${escapeRe(name)}(?![\w$])`, 'g'))) {
    if (u.index === declAt) continue;
    if (/^\s*:(?!:)/.test(bare.slice(u.index + name.length, u.index + name.length + 3)) && /[{,]\s*$/.test(bare.slice(Math.max(0, u.index - 20), u.index))) continue; // an object key
    if (!inRanges(ranges, u.index)) return false;
    uses += 1;
  }
  return uses > 0; // never used here: a classic script's top-level name is a global other files may use
}

// ------------------------------------------------------------------------------------------------- HTML sinks

/** The start of an HTML write; the value after it is read by `sinkValue`. */
const SINK_START_RE = /(?:\.\s*(?:innerHTML|outerHTML|srcdoc)|\[\s*['"`](?:innerHTML|outerHTML|srcdoc)['"`]\s*\])\s*\+?=(?!=)|\binsertAdjacentHTML\s*\(|\bdocument\s*\.\s*write(?:ln)?\s*\(|\bsetHTMLUnsafe\s*\(|\bcreateContextualFragment\s*\(|\bparseFromString\s*\(/g;
/** An object literal's innerHTML property: Object.assign(el, { innerHTML: … }). */
const PROP_SINK_RE = /(?<![\w$.'"`])(?:innerHTML|outerHTML)\s*:(?!:)|['"](?:innerHTML|outerHTML)['"]\s*:(?!:)/g;
/** A TypeScript type, not a value: `innerHTML: string`. */
const TYPE_ONLY_RE = /^(?:string|String|null|undefined|any|unknown|never)(?:\s*\|\s*(?:string|String|null|undefined|any|unknown|never))*$/;
/** Framework HTML sinks whose value is an expression: always built from something. */
const FRAMEWORK_SINK_RE = /\bdangerouslySetInnerHTML\b|\bv-html\s*=|\{@html\b|(?<![\w$.])innerHTML\s*=\s*\{/g;
/** Library calls that sanitize or escape HTML. */
const LIBRARY_ESCAPE_RE = /^(?:DOMPurify|purify)\.sanitize$|^he\.(?:encode|escape)$|^(?:_|lodash)\.escape$/;
/** Packages whose import escapes or sanitizes HTML (`import escapeHtml from 'escape-html'`). */
const ESCAPE_PACKAGE_RE = /^(?:escape-html|html-escaper|he|dompurify|isomorphic-dompurify|sanitize-html|xss|lodash(?:-es)?(?:\/escape)?|lodash\.escape)$/;
/** HTML entities an escaper writes: every one of &, <, > and " must be replaced. */
const ESCAPED_ENTITIES = [/&amp;|&#0*38;|&#x0*26;/i, /&lt;|&#0*60;|&#x0*3c;/i, /&gt;|&#0*62;|&#x0*3e;/i, /&quot;|&#0*34;|&#x0*22;/i];

/** The bodies of the functions named `name` in a file: declarations, const arrows and functions, methods, object properties. */
function functionBodies(v: View, name: string) {
  const n = escapeRe(name);
  const starts = new RegExp(
    String.raw`\bfunction\s*\*?\s*${n}\s*(?:<[^>]*>)?\s*\(|\b(?:const|let|var)\s+${n}\s*(?::[^=;]*?)?=\s*(?:async\s+)?(?:function\b\s*\*?\s*[\w$]*\s*(?:<[^>]*>)?\s*\(|\(|[\w$]+\s*=>)|(?:^|[\s;{},])(?:(?:static|async|public|private|protected|readonly|override)\s+)*${n}\s*(?:<[^>]*>)?\s*\((?=[^()]*\)\s*(?::[^{;]*)?\{)|(?<![\w$.])${n}\s*:\s*(?:async\s+)?(?:function\b[^(]*\(|\(|[\w$]+\s*=>)`,
    'gm',
  );
  const out: Array<string> = [];
  for (const m of v.bare.matchAll(starts)) {
    let j = m.index + m[0].length - 1;
    if (v.bare[j] === '(') {
      const close = v.pairs[j];
      if (close < 0) continue;
      j = close + 1;
    } else j += 1;
    const head = /^\s*(?::[^{=]*)?\s*(?:=>)?\s*/.exec(v.bare.slice(j, j + 300));
    const k = j + head![0].length;
    if (v.bare[k] === '{' && v.pairs[k] > 0) out.push(v.code.slice(k, v.pairs[k] + 1));
    else out.push(v.code.slice(k, exprEnd(v, k).end));
  }
  return out;
}

/** The initializers of the constants a function body names (a module-level entity map: `const MAP = { '&': '&amp;', … }`). */
function namedConstants(body: string, v: View) {
  if (!v) return '';
  const out: Array<string> = [];
  for (const name of new Set(body.match(/(?<![\w$.])[A-Za-z_$][\w$]*/g) ?? [])) {
    if (out.length >= 8) break;
    const m = new RegExp(String.raw`\b(?:const|let|var)\s+${escapeRe(name)}\s*(?::[^=;]*?)?=(?![=>])\s*`).exec(v.bare);
    if (!m) continue;
    const at = m.index + m[0].length;
    out.push(v.bare[at] === '{' && v.pairs[at] > 0 ? v.code.slice(at, v.pairs[at] + 1) : v.code.slice(at, exprEnd(v, at).end));
  }
  return out.join('\n');
}

/** A regex character class that holds &, <, > and " (`/[&<>"']/g`). */
const ALL_SPECIALS_CLASS_RE = /\[(?=[^\]]*&)(?=[^\]]*<)(?=[^\]]*>)(?=[^\]]*")[^\]]*\]/;

/**
 * Does a function body escape HTML: it writes &amp; &lt; &gt; &quot; (in its body or a constant it names), writes a
 * numeric entity for every one of & < > " (`&#${c.charCodeAt(0)};`), or puts the text in a DOM node (textContent) and
 * reads its HTML back?
 */
function bodyEscapes(body: string, view: View, all: Array<View>, depth: number): boolean | undefined {
  const text = `${body}\n${namedConstants(body, view)}`;
  if (ESCAPED_ENTITIES.every((re) => re.test(text))) return true;
  if (/charCodeAt\s*\(|codePointAt\s*\(/.test(body) && /&#/.test(body) && ALL_SPECIALS_CLASS_RE.test(body)) return true;
  if (/\.(?:textContent|innerText)\s*=|\bcreateTextNode\s*\(/.test(body) && /\.innerHTML\b/.test(body)) return true;
  // a wrapper around another escaper: (s) => escapeHtml(String(s))
  const inner = /^\{?\s*(?:return\s+)?([\s\S]*?);?\s*\}?$/.exec(body.trim());
  return depth < 3 && Boolean(inner) && wholeEscapeCall(inner![1], view, all, depth + 1);
}

/**
 * Is the function called `name` (the last part of the callee) an escaper, as the file that calls it sees it: the file's
 * own definition escapes, or it imports it from an escaping package, or (imported from the game's own files, or a
 * global) every definition of that name in the other scanned files escapes. One escaping definition elsewhere does not
 * make a no-op of the same name an escaper.
 */
const escaperCache = new WeakMap<View, Map<string, boolean>>();
function isEscaper(name: string, view: View, all: Array<View>, depth: number): boolean | undefined {
  if (!escaperCache.has(view)) escaperCache.set(view, new Map());
  const cache = escaperCache.get(view)!;
  if (cache.has(name)) return cache.get(name);
  cache.set(name, false); // a definition that calls itself is no escaper
  const n = escapeRe(name);
  const imported = new RegExp(String.raw`\bimport\s+(?:${n}\b|\{[^}]*\b${n}\b[^}]*\}|\*\s+as\s+${n}\b)[^;]*?\bfrom\s*['"]([^'"]+)['"]`).exec(view.code);
  let ok: boolean;
  const own = functionBodies(view, name);
  // an alias of another function: const esc = escapeHtml;
  const alias = new RegExp(String.raw`\b(?:const|let|var)\s+${n}\s*(?::[^=;]*?)?=\s*([A-Za-z_$][\w$]*(?:\.[\w$]+)*)\s*(?:;|$)`, 'm').exec(view.bare);
  if (alias && !own.length) own.push(`${alias[1]}(s)`);
  if (imported && ESCAPE_PACKAGE_RE.test(imported[1])) ok = true;
  else if (own.length) ok = own.some((body) => bodyEscapes(body, view, all, depth));
  else {
    const defs = (all ?? []).filter((v) => v !== view).flatMap((v) => functionBodies(v, name).map((body) => ({ v, body })));
    ok = defs.length > 0 && defs.every(({ v, body }) => bodyEscapes(body, v, all, depth));
  }
  cache.set(name, ok);
  return ok;
}

/**
 * Is `expr` one call to an escaping function and nothing else (`escapeHtml(x)`, `DOMPurify.sanitize(x)`; a trailing `)` or
 * `;` of the sink allowed)? `escapeHtml(a) + b` is not. The function counts by what it does, not its name: its body in
 * the scanned sources replaces &, <, > and " (or uses textContent), or it comes from an escaping library. A validator
 * (sanitizeUrl that only tests ^https?://) or `const esc = (s) => s` is no escaper.
 */
function wholeEscapeCall(expr: string, view: View, all: Array<View>, depth = 0): boolean | undefined {
  const m = /^\s*((?:[\w$]+\s*(?:\?\.|\.)\s*)*([\w$]+))\s*\(/.exec(expr);
  if (!m) return false;
  const end = matchClose(expr, m[0].length, '(', ')');
  if (!(end > 0 && /^\s*\)?\s*;?\s*$/.test(expr.slice(end)))) return false;
  const callee = m[1].replace(/\s+/g, '').replace(/\?\./g, '.');
  if (LIBRARY_ESCAPE_RE.test(callee)) return true;
  return Boolean(view) && isEscaper(m[2], view, all, depth);
}

/** The index of the quote or backtick that closes the literal opened at `i` (a template's `${…}` skipped), or -1. */
function literalEnd(view: View, i: number) {
  if (view.code[i] !== '`') return skipString(view.code, i);
  for (let j = i + 1; j < view.bare.length; j++) {
    if (view.bare[j] === '`') return j;
    if (view.bare[j] === '{' && view.bare[j - 1] === '$' && view.pairs[j] > 0) j = view.pairs[j];
  }
  return -1;
}

/** The `${…}` expressions of the template literal at [i, close]. */
function templateParts(view: View, i: number, close: number) {
  const out: Array<string> = [];
  for (let j = i + 1; j < close; j++) {
    if (view.bare[j] === '$' && view.bare[j + 1] === '{' && view.pairs[j + 1] > 0) {
      out.push(view.code.slice(j + 2, view.pairs[j + 1]));
      j = view.pairs[j + 1];
    }
  }
  return out;
}

/** After a literal: is it joined with `+`, or templated by a method call that takes a value ('<b>N</b>'.replace('N', name))? */
function builtAfter(view: View, from: number) {
  let k = from;
  for (let guard = 0; guard < 20; guard++) {
    const rest = view.code.slice(k, k + 200);
    if (/^\s*\+/.test(rest)) return true;
    const m = /^\s*(?:\?\.|\.)\s*[\w$]+\s*(?:\?\.\s*)?\(/.exec(rest);
    if (!m) return false;
    const open = k + m[0].length - 1;
    const close = view.pairs[open];
    if (close < 0) return true;
    const args = view.bare.slice(open + 1, close).replace(/\/\s*\/[a-z]*/g, ' ').replace(/\b\d[\w.]*/g, ' ');
    if (/[A-Za-z_$]/.test(args)) return true;
    k = close + 1;
  }
  return false;
}

/**
 * The value an HTML write at `at` (the index after its `=`, `(` or `:`) receives, and whether it is built from something:
 * a template literal with `${…}` (over several lines too), a string joined with `+` or templated by a method call, or a
 * variable or call. A plain string, a template with no interpolation or whose every `${…}` is one whole escaping call
 * (escapeHtml(x), sanitize(x), DOMPurify.sanitize(x)), and an ALL_CAPS constant (or a ternary between two) declared as a
 * constant that is not built from a value or reassigned, are static.
 */
function sinkValue(view: View, at: number, insertAdjacent: boolean, depth: number, all: Array<View>): { dynamic: boolean; text: string } {
  const text = view.code;
  let i = at;
  if (insertAdjacent) {
    // skip the position argument: everything up to the first top-level comma
    const close = view.pairs[at - 1];
    let comma = -1;
    for (let j = at; j < (close > 0 ? close : text.length); j++) {
      const c = view.bare[j];
      if ((c === '(' || c === '[' || c === '{') && view.pairs[j] > 0) j = view.pairs[j];
      else if (c === ',') {
        comma = j;
        break;
      }
    }
    if (comma < 0) return { dynamic: false, text: '' };
    i = comma + 1;
  }
  while (i < text.length && isSpace(text[i])) i += 1;
  const c = text[i];
  if (c === '`' || c === '"' || c === "'") {
    const close = literalEnd(view, i);
    const literal = close < 0 ? text.slice(i, i + 4000) : text.slice(i, close + 1);
    let dynamic = false;
    if (c === '`') dynamic = templateParts(view, i, close < 0 ? Math.min(text.length, i + 4000) : close).some((p) => !wholeEscapeCall(p, view, all));
    if (!dynamic && close >= 0) dynamic = builtAfter(view, close + 1);
    return { dynamic, text: literal.slice(0, 120) };
  }
  const expr = text.slice(i, Math.min(exprEnd(view, i).end, i + 400));
  if (wholeEscapeCall(expr, view, all)) return { dynamic: false, text: expr.slice(0, 120) };
  // an ALL_CAPS constant, or a ternary between two of them (or plain strings): static unless the game builds it
  const consts = /^\s*(?:[^?;\n]+\?\s*)?([A-Z][A-Z0-9_]*|'[^'$]*'|"[^"$]*")\s*(?::\s*([A-Z][A-Z0-9_]*|'[^'$]*'|"[^"$]*"))?\s*\)?\s*;?\s*$/.exec(expr);
  const ternary = consts && /\?/.test(expr) ? consts[2] !== undefined : true;
  if (consts && ternary && !/^\s*[a-z_$][\w$]*\s*$/.test(expr)) {
    const names = [consts[1], consts[2]].filter((n) => n && /^[A-Z]/.test(n));
    const built = names.some((n) => declaredDynamic(view, n, depth, all));
    return { dynamic: built, text: expr.slice(0, 120) };
  }
  return { dynamic: Boolean(expr.trim()), text: expr.slice(0, 120) };
}

/**
 * Is the constant `name` built from something: declared (in this file, else in any source file) with a `${…}` template,
 * a join or another value, following constant chains up to 3 steps, assigned again after its declaration, or never
 * declared as a constant at all (a parameter, a destructured or imported name)?
 */
function declaredDynamic(view: View, name: string, depth: number, all: Array<View>) {
  if (depth > 3) return false;
  const decl = new RegExp(String.raw`\b(?:const|let|var)\s+${name}\s*(?::[^=;]*?)?=(?![=>])\s*`, 'g');
  const sets = new RegExp(String.raw`(?<![\w$.])${name}\s*\+?=(?![=>])`, 'g');
  let declared = 0;
  let assigned = 0;
  let first = null;
  for (const v of [view, ...all.filter((x) => x !== view)]) {
    for (const m of v.bare.matchAll(decl)) {
      declared += 1;
      if (!first) first = { v, at: m.index + m[0].length };
    }
    assigned += v.bare.match(sets)?.length ?? 0;
  }
  if (!first) return true;
  if (assigned > declared) return true; // reassigned somewhere: it holds whatever was put in last
  return sinkValue(first.v, first.at, false, depth + 1, all).dynamic;
}

/** The HTML writes of a source file that are built from a value: `[{ line, text }]`. */
function dynamicSinks(view: View, all: Array<View>) {
  const text = view.code;
  const out: Array<{ line: number; text: string }> = [];
  for (const m of text.matchAll(SINK_START_RE)) {
    if (!inCode(view, m.index)) continue;
    const v = sinkValue(view, m.index + m[0].length, /insertAdjacentHTML/.test(m[0]), 0, all);
    if (v.dynamic) out.push({ line: lineOf(text, m.index), text: `${m[0].replace(/\s+/g, '')} ${v.text}` });
  }
  for (const m of text.matchAll(PROP_SINK_RE)) {
    if (!inCode(view, m.index)) continue;
    const before = view.bare.slice(Math.max(0, m.index - 200), m.index).trimEnd();
    if (!/[{,]$/.test(before)) continue; // not an object literal's key
    const at = m.index + m[0].length;
    const value = text.slice(at, exprEnd(view, at).end).trim();
    if (!value || TYPE_ONLY_RE.test(value)) continue; // a TypeScript type: innerHTML: string
    const v = sinkValue(view, at, false, 0, all);
    if (v.dynamic) out.push({ line: lineOf(text, m.index), text: `${m[0].replace(/\s+/g, '')} ${v.text}` });
  }
  for (const m of text.matchAll(FRAMEWORK_SINK_RE)) {
    if (!inCode(view, m.index)) continue;
    // Solid's <div innerHTML={…}>: only inside a tag
    if (/^innerHTML/.test(m[0]) && !/<[A-Za-z][\w.:-]*(?:\s[^<>]*)?$/.test(text.slice(text.lastIndexOf('\n', m.index) + 1, m.index))) continue;
    out.push({ line: lineOf(text, m.index), text: excerpt(text.slice(m.index, m.index + 80)) });
  }
  return out.sort((a, b) => a.line - b.line);
}

// ------------------------------------------------------------------------------------------------- files

/** Every file name: the build's string checks read every file, whatever its type. */
const ANY_FILE_RE = /(?:)/;

/** The files under root/rel that pass `filter`, relative to root; one over MAX_BYTES goes to `skipped` as `shown` + its path. */
function walk(root: string, rel: string, filter: RegExp, out: Array<string>, skipped: Array<string>, shown = '') {
  let entries;
  try {
    entries = readdirSync(path.join(root, rel), { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort(byName);
  for (const e of entries) {
    if (out.length >= MAX_FILES) return;
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const child = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walk(root, child, filter, out, skipped, shown);
    else if (e.isFile() && filter.test(e.name)) {
      let st;
      try {
        st = lstatSync(path.join(root, child));
      } catch {
        continue; // gone since the listing
      }
      if (st.size > MAX_BYTES) skipped.push(`${shown}${child}`);
      else out.push(child);
    }
  }
}

const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** The project's source files outside node_modules, dot folders, pixelriver/, public/, test folders and the build (`distRel`). */
function walkProject(root: string, distRel: string, skipped: Array<string>) {
  const out: Array<string> = [];
  const visit = (rel: string) => {
    let entries;
    try {
      entries = readdirSync(path.join(root, ...rel.split('/').filter(Boolean)), { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort(byName);
    for (const e of entries) {
      if (out.length >= MAX_FILES) return;
      if (e.name.startsWith('.')) continue;
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name) || (!rel && SKIP_ROOT_DIRS.has(e.name)) || child === distRel) continue;
        visit(child);
      } else if (e.isFile() && SRC_EXT_RE.test(e.name) && !TYPES_ONLY_RE.test(e.name) && !NOT_GAME_RE.test(e.name)) {
        let st;
        try {
          st = lstatSync(path.join(root, ...child.split('/')));
        } catch {
          continue; // gone since the listing
        }
        if (st.size > MAX_BYTES) skipped.push(child);
        else out.push(child);
      }
    }
  };
  visit('');
  return out;
}

/** An inline script with code in it: no src, not JSON, an import map or a template, and not empty. */
const INLINE_SCRIPT_RE = /<script(?![^>]*\bsrc\s*=)(?![^>]*\btype\s*=\s*['"]?(?:importmap|application\/(?:ld\+)?json|text\/(?:template|html|plain)))[^>]*>\s*(?!<\/script)\S/i;
const lineOf = (text: string, index: number) => {
  let n = 1;
  for (let i = text.indexOf('\n'); i >= 0 && i < index; i = text.indexOf('\n', i + 1)) n += 1;
  return n;
};
const excerpt = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 120);
const hashText = (t: unknown) => createHash('sha256').update(String(t).replace(/\r\n/g, '\n')).digest('hex');

/** The playtest kit's own files (plugin/kit/*.js) by name and content hash. */
const KIT_HASHES = (() => {
  const m = new Map();
  try {
    for (const f of readdirSync(KIT_ROOT)) if (/\.[cm]?js$/.test(f)) m.set(f, hashText(readFileSync(path.join(KIT_ROOT, f), 'utf8')));
  } catch {
    // no kit next to the CLI: nothing is the kit
  }
  return m;
})();

/**
 * Is `rel` an unedited copy of a playtest kit file: a kit file name whose content is the kit's (this version's, or the one
 * its kit.json manifest recorded)? An edited copy, or any other file in a playtest/ folder, is game code.
 */
function isKitFile(root: string, rel: string, raw: string) {
  const base = rel.split('/').pop()!;
  if (!KIT_HASHES.has(base)) return false;
  const h = hashText(raw);
  if (h === KIT_HASHES.get(base)) return true;
  try {
    const manifest = JSON.parse(readFileSync(path.join(root, ...path.posix.dirname(rel).split('/'), KIT_MANIFEST), 'utf8').replace(/^\uFEFF/, ''));
    return manifest?.kit === 'playtest-kit' && manifest.files?.[base] === h;
  } catch {
    return false;
  }
}

/**
 * The credit the PixelRiver License asks a released game to show, "Made with PixelRiver" (any case), as words of its own:
 * not part of a name, path or URL, and in a page or SVG not inside a tag or a <!-- comment --> (where no player sees it).
 * Opening tags may stand before the name (group 1), so the name alone can be the link or in bold:
 * Made with <a href="https://…">PixelRiver</a>.
 */
const CREDIT_RE = /(?<![\w$./-])made\s+with\s+((?:<[a-z][a-z0-9]*(?:\s[^<>]*)?>\s*)*)pixelriver(?![\w$/-])/gi;
const CREDIT_NAME_LENGTH = 'pixelriver'.length;
/** An <a> tag's http(s) href: the URL is group 1, 2 or 3 by its quoting. */
const HTTP_HREF_RE = /\bhref\s*=\s*(?:"(https?:\/\/[^"]*)"|'(https?:\/\/[^']*)'|(https?:\/\/[^\s>]*))/i;
const PAGE_EXT_RE = /\.(?:html?|svg|xml)$/i;
/** Build files whose text can show the credit to a player: pages, scripts, styles and JSON data (never a .txt, .md or .map). */
const SHOWS_EXT_RE = /\.(?:html?|svg|[cm]?[jt]sx?|css|json)$/i;
/** Build files lexed as script: their comments and string literals told apart (a source map is JSON). */
const LEX_EXT_RE = /\.(?:[cm]?[jt]sx?|json|map)$/i;
const CSS_EXT_RE = /\.css$/i;
const MAP_EXT_RE = /\.map$/i;
/** An http(s) URL as written in markup or a string. */
const WEB_URL_RE = /https?:\/\/[^\s"'`<>\\]*/gi;
/** A URL of PixelRiver's site (https://pixelriver.ai, www. or not, any path). */
const SITE_URL_RE = /https?:\/\/(?:www\.)?pixelriver\.ai(?![\w.-])[^\s"'`<>\\]*/gi;
/** The site's name as text, the link's own text where links work and the credit's address where they do not: pixelriver.ai. */
const SITE_NAME_RE = /(?<![\w.@/-])(?:www\.)?pixelriver\.ai(?![\w-])(?:\/[^\s"'`<>\\]*)?/gi;
/** The name as a word of its own: no part of an identifier, a path, an address or a member (pixelriver.save). */
const NAME_WORD_RE = /(?<![\w$./@-])pixelriver(?![\w$/@-]|\.[\w$])/gi;
/** How far from the credit (in characters) its link, the site's name, a translation or the logo's alt may stand. */
const CREDIT_LINK_REACH = 200;
/** Tags whose alt, aria-label or title shows the credit: an image, a link, an inline SVG. */
const LABEL_TAG_RE = /^<(?:img|a|svg|image|area)\b/i;
/** A tag no player sees: hidden, aria-hidden="true", or styled display:none or visibility:hidden. */
const HIDDEN_TAG_RE = /\shidden(?=[\s/>=])|\saria-hidden\s*=\s*["']?true|display\s*:\s*none|visibility\s*:\s*hidden/i;
const PAGE_TEXT = 0;
const PAGE_SCRIPT = 1;
const PAGE_COMMENT = 2;

/** A page's characters by what they are: markup (PAGE_TEXT), the text of a <script> or <style> block, or a comment. */
function pageZones(text: string): Uint8Array {
  const zone = new Uint8Array(text.length);
  const re = /<!--|<(script|style)\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    let end: number;
    if (m[0] === '<!--') {
      const e = text.indexOf('-->', m.index + 4);
      end = e < 0 ? text.length : e + 3;
      zone.fill(PAGE_COMMENT, m.index, end);
    } else {
      const start = m.index + m[0].length;
      const close = new RegExp(`</${m[1]}\\s*>`, 'gi');
      close.lastIndex = start;
      const hit = close.exec(text);
      end = hit ? hit.index : text.length;
      zone.fill(PAGE_SCRIPT, start, end);
    }
    re.lastIndex = Math.max(end, m.index + m[0].length);
  }
  return zone;
}

/** The comments of the CSS in text[from, to) marked COMMENT in `kind` (strings skipped). */
function markCssComments(text: string, from: number, to: number, kind: Uint8Array): void {
  for (const m of text.slice(from, to).matchAll(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\/\*[\s\S]*?(?:\*\/|$)/g)) {
    if (m[0].startsWith('/*')) kind.fill(COMMENT, from + m.index, from + m.index + m[0].length);
  }
}

/**
 * The comments (COMMENT) and string literals (LITERAL) of a build file's script and style text: a script, JSON data or
 * a source map whole, a stylesheet's comments, a page's <script> and <style> blocks. null for any other file.
 */
function codeKinds(text: string, rel: string, zone: Uint8Array | null): Uint8Array | null {
  if (!zone && !LEX_EXT_RE.test(rel) && !CSS_EXT_RE.test(rel)) return null;
  const kind = new Uint8Array(text.length);
  if (LEX_EXT_RE.test(rel)) lexScript(text, 0, text.length, kind);
  else if (CSS_EXT_RE.test(rel)) markCssComments(text, 0, text.length, kind);
  else if (zone) {
    for (const m of text.matchAll(/<(script|style)\b[^>]*>/gi)) {
      if (zone[m.index] !== PAGE_TEXT) continue;
      const start = m.index + m[0].length;
      let end = start;
      while (end < text.length && zone[end] === PAGE_SCRIPT) end += 1;
      if (m[1].toLowerCase() === 'script') lexScript(text, start, end, kind);
      else markCssComments(text, start, end, kind);
    }
  }
  return kind;
}

/** What a JSON escape (the letter after the backslash) stands for. */
const JSON_ESCAPES: Readonly<Record<string, string>> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };

/**
 * In a source map's text, the characters of its sourcesContent strings that are comments of the source they hold (each
 * source lexed by the type its `sources` entry names): the notice line and the file header the source keeps, which name
 * PixelRiver, and which the built code drops. null for a map that is no JSON or holds no sourcesContent.
 */
function mapSourceComments(text: string): Uint8Array | null {
  let map: unknown;
  try {
    map = JSON.parse(text);
  } catch {
    return null;
  }
  if (!map || typeof map !== 'object' || !('sourcesContent' in map) || !Array.isArray(map.sourcesContent)) return null;
  const sources: unknown[] = 'sources' in map && Array.isArray(map.sources) ? map.sources : [];
  const key = /(?<!\\)"sourcesContent"\s*:\s*\[/.exec(text);
  if (!key) return null;
  const mask = new Uint8Array(text.length);
  let i = key.index + key[0].length;
  for (let n = 0; i < text.length; n++) {
    while (i < text.length && /[\s,]/.test(text[i] ?? '')) i += 1;
    if (text.startsWith('null', i)) {
      i += 4;
      continue;
    }
    if (text[i] !== '"') break;
    // the string decoded, with where in the map each of its characters was written
    let source = '';
    const at: number[] = [];
    let j = i + 1;
    while (j < text.length && text[j] !== '"') {
      at.push(j);
      if (text[j] !== '\\') {
        source += text[j];
        j += 1;
      } else if (text[j + 1] === 'u') {
        source += String.fromCharCode(parseInt(text.slice(j + 2, j + 6), 16));
        j += 6;
      } else {
        const e = text[j + 1] ?? '';
        source += JSON_ESCAPES[e] ?? e;
        j += 2;
      }
    }
    const kind = new Uint8Array(source.length);
    const name = typeof sources[n] === 'string' ? String(sources[n]) : '';
    if (/\.css$/i.test(name)) markCssComments(source, 0, source.length, kind);
    else if (/\.(?:html?|vue|svelte)$/i.test(name)) lexMarkup(source, kind);
    else lexScript(source, 0, source.length, kind);
    for (let k = 0; k < source.length; k++) if (kind[k] === COMMENT) mask.fill(1, at[k], k + 1 < source.length ? at[k + 1] : j);
    i = j + 1;
  }
  return mask;
}

/** Is the markup at `at` inside a tag (an attribute value, not text a player sees)? Script and style text is no markup. */
function insideTag(text: string, at: number, zone: Uint8Array): boolean {
  for (let i = at - 1; i >= 0; i--) {
    if (zone[i] !== PAGE_TEXT) continue;
    if (text[i] === '>') return false;
    if (text[i] === '<' && /[A-Za-z!/?]/.test(text[i + 1] ?? '')) return true;
  }
  return false;
}

/** The http(s) href of an <a> tag (`tag`, which starts at `tagAt` in the text), as a [start, end) range, or null. */
function hrefRange(tag: string, tagAt: number): [number, number] | null {
  const href = HTTP_HREF_RE.exec(tag);
  if (!href) return null;
  const url = href[1] ?? href[2] ?? href[3] ?? '';
  const start = tagAt + href.index + href[0].indexOf(url);
  return [start, start + url.length];
}

/** The http(s) href of the <a> whose text holds the markup at `at`, as a [start, end) range, or null. */
function linkHrefRange(text: string, at: number, zone: Uint8Array): [number, number] | null {
  const from = Math.max(0, at - 2000);
  const head = text.slice(from, at);
  let tag: RegExpExecArray | null = null;
  for (const m of head.matchAll(/<a\b[^>]*>/gi)) if (zone[from + m.index] === PAGE_TEXT) tag = m;
  if (!tag || /<\/a\s*>/i.test(head.slice(tag.index))) return null;
  return hrefRange(tag[0], from + tag.index);
}

/** How a build file shows the PixelRiver credit: its words, an alt, aria-label or title that is them, or a badge file it names. */
export type CreditForm = 'words' | 'label' | 'badge';

/**
 * A build file's "pixelriver" strings and the credit it shows. `stray`: where its text holds "pixelriver" (any case) other
 * than the credit and what goes with it, or -1. The credit is:
 *   - the words "Made with PixelRiver" (CREDIT_RE), never in a comment (<!-- -->, a script's or a stylesheet's);
 *   - in markup, an alt, aria-label or title whose value is those words;
 *   - a path to an official brand file of the build (`brand`: build-relative path to the official file it is, by content
 *     hash, whatever its name), from the page or the site root, or from the file that holds it (`rel`), never in a
 *     comment;
 * and beside any of them: in markup the http(s) href of the <a> that holds it (Made with <a href="…">PixelRiver</a>, <a
 * href="…"><img alt="Made with PixelRiver"></a>); within CREDIT_LINK_REACH characters, a URL of https://pixelriver.ai
 * (in script any http(s) URL naming pixelriver: a.href = "…"), the site's name pixelriver.ai as text, and the name
 * PixelRiver as a word of its own where a player reads it: visible markup text or a string phrase (a translation:
 * "Made with PixelRiver (Hecho con PixelRiver)"), or an alt, aria-label or title (the logo's alt "PixelRiver logo").
 * Also allowed, never the credit: the notice line the starters' source opens with (SOURCE_NOTICE_LINE, which a build made
 * without minifying keeps) and, in a source map, every comment of the source it holds.
 * `shown`: the first credit form the file shows a player (a path to the logo alone is allowed, but it is not the credit).
 * Only a page, a script, a stylesheet or JSON data shows one (never a .txt, .md or source map); a label shows only on an
 * img, a, svg, image or area that is not hidden.
 */
export function creditScan(text: string, rel = '', brand: ReadonlyMap<string, BrandFile> = new Map()): { stray: number; shown: CreditForm | null } {
  const first = text.search(/pixelriver/i);
  if (first < 0) return { stray: -1, shown: null };
  const zone = PAGE_EXT_RE.test(rel) ? pageZones(text) : null;
  const kinds = codeKinds(text, rel, zone);
  const sourceComments = MAP_EXT_RE.test(rel) ? mapSourceComments(text) : null;
  const shows = SHOWS_EXT_RE.test(rel);
  const allowed: Array<[number, number]> = [];
  /** Where a credit stands: what goes with it (its link, the site's name, a translation, the logo's alt) stands this close. */
  const anchors: Array<[number, number]> = [];
  const forms: CreditForm[] = [];
  const isAllowed = (i: number) => allowed.some(([x, y]) => i >= x && i < y);
  /** In a comment no player sees: <!-- --> in markup, a script's or a stylesheet's. */
  const inComment = (i: number) => (zone !== null && zone[i] === PAGE_COMMENT) || (kinds !== null && kinds[i] === COMMENT);
  // the notice line, and the comments of the source a source map holds
  for (let at = text.indexOf(SOURCE_NOTICE_LINE); at >= 0; at = text.indexOf(SOURCE_NOTICE_LINE, at + 1)) allowed.push([at, at + SOURCE_NOTICE_LINE.length]);
  if (sourceComments) for (const m of text.matchAll(/pixelriver/gi)) if (sourceComments[m.index]) allowed.push([m.index, m.index + CREDIT_NAME_LENGTH]);
  // the words
  for (const m of text.matchAll(CREDIT_RE)) {
    const at = m.index;
    const end = at + m[0].length;
    const name = end - CREDIT_NAME_LENGTH;
    const where = zone ? zone[at] : PAGE_SCRIPT;
    if (inComment(at) || (zone && where === PAGE_TEXT && insideTag(text, at, zone))) continue;
    // tags between the words: the name must be text of the same kind (not the body of a <script> the tags opened)
    if (zone && zone[name] !== where) continue;
    // only the name: a tag before it may hold another "pixelriver" (a class, a data attribute), which is no credit
    allowed.push([name, end]);
    if (shows) forms.push('words');
    anchors.push([at, end]);
    if (zone && where === PAGE_TEXT) {
      const href = linkHrefRange(text, at, zone);
      if (href) allowed.push(href);
      const tagsAt = name - (m[1] ?? '').length;
      for (const t of (m[1] ?? '').matchAll(/<a\b[^<>]*>/gi)) {
        const own = hrefRange(t[0], tagsAt + t.index);
        if (own) allowed.push(own);
      }
    }
  }
  // markup: an alt, aria-label or title that is the credit (an <img> of the badge, a link's label)
  if (zone) {
    for (const t of text.matchAll(/<[A-Za-z][^<>]*>/g)) {
      if (zone[t.index] !== PAGE_TEXT || !/pixelriver/i.test(t[0])) continue;
      const ranges = creditAttributeRanges(t[0], t.index);
      if (!ranges.length) continue;
      allowed.push(...ranges);
      if (shows && LABEL_TAG_RE.test(t[0]) && !HIDDEN_TAG_RE.test(t[0])) forms.push('label');
      anchors.push([t.index, t.index + t[0].length]);
      const href = /^<a\b/i.test(t[0]) ? hrefRange(t[0], t.index) : linkHrefRange(text, t.index, zone);
      if (href) allowed.push(href);
    }
  }
  // a path to an official file the build holds: <img src="…/made-with-pixelriver-dark@2x.png">, a script's string, a CSS url()
  const paths = [...brand.keys()];
  for (const m of text.matchAll(/pixelriver/gi)) {
    if (isAllowed(m.index)) continue;
    const hit = brandPathRange(text, m.index, paths, rel);
    if (!hit || inComment(hit.range[0])) continue;
    allowed.push(hit.range);
    if (shows && brand.get(hit.path)?.kind === 'badge') forms.push('badge');
    anchors.push(hit.range);
    if (zone && zone[hit.range[0]] === PAGE_TEXT) {
      const href = linkHrefRange(text, hit.range[0], zone);
      if (href) allowed.push(href);
    }
  }
  // beside a credit: its link, the site's name, the name as a word a player reads (a translation, the logo's alt)
  const markupAt = (i: number) => zone !== null && zone[i] === PAGE_TEXT;
  const labelAt = (i: number) => {
    const from = Math.max(0, i - CREDIT_LINK_REACH);
    return labelValues(text.slice(from, i + CREDIT_LINK_REACH), from).some(({ range: [a, b] }) => i >= a && i < b);
  };
  /** A string literal around `i` that is a phrase (a space in it, or a letter outside ASCII): text for a player, not a key. */
  const phraseAt = (i: number) => {
    if (kinds === null || kinds[i] !== LITERAL) return false;
    let a = i;
    while (a > 0 && i - a < CREDIT_LINK_REACH && kinds[a - 1] === LITERAL) a -= 1;
    let b = i;
    while (b < text.length && b - i < CREDIT_LINK_REACH && kinds[b] === LITERAL) b += 1;
    return /[\s\u0080-￿]/.test(text.slice(a, b));
  };
  const nameWordOk = (i: number) => {
    if (inComment(i)) return false;
    if (markupAt(i)) return zone !== null && !insideTag(text, i, zone) ? true : labelAt(i);
    // script, style or data text: a phrase in a string, or a label value; a file of plain text: any word
    return kinds === null && zone === null ? true : phraseAt(i) || labelAt(i);
  };
  for (const [at, end] of anchors) {
    const from = Math.max(0, at - CREDIT_LINK_REACH);
    const near = text.slice(from, Math.min(text.length, end + CREDIT_LINK_REACH));
    for (const re of [SITE_URL_RE, SITE_NAME_RE, WEB_URL_RE]) {
      for (const u of near.matchAll(re)) {
        const i = from + u.index;
        // in markup, a URL that is not PixelRiver's site goes with the credit only as the href of the <a> that holds it
        if (re === WEB_URL_RE && markupAt(i)) continue;
        if (/pixelriver/i.test(u[0]) && !inComment(i)) allowed.push([i, i + u[0].length]);
      }
    }
    for (const w of near.matchAll(NAME_WORD_RE)) {
      const i = from + w.index;
      if (!isAllowed(i) && nameWordOk(i)) allowed.push([i, i + CREDIT_NAME_LENGTH]);
    }
  }
  const shown = forms[0] ?? null;
  for (const m of text.matchAll(/pixelriver/gi)) if (!isAllowed(m.index)) return { stray: m.index, shown };
  return { stray: -1, shown };
}

/**
 * Where a build file's text holds "pixelriver" (any case) other than the credit and its link, or -1 (creditScan).
 * `brand`: the official brand files of the build by build-relative path.
 */
export function pixelriverIndex(text: string, rel = '', brand: ReadonlyMap<string, BrandFile> = new Map()): number {
  return creditScan(text, rel, brand).stray;
}

/**
 * The official brand files (credit.mts officialBrandFile: by content hash, whatever their name) among the build's files,
 * by build-relative path. Only .svg and .png files are read; one that cannot be read is no brand file (the main pass
 * reports it).
 */
function brandFilesIn(distRoot: string, files: string[]): Map<string, BrandFile> {
  const out = new Map<string, BrandFile>();
  const hashes = officialBrandHashes();
  if (!hashes.size) return out;
  for (const rel of files) {
    if (!BRAND_EXT_RE.test(rel)) continue;
    try {
      const found = officialBrandFile(rel, readFileSync(path.join(distRoot, ...rel.split('/'))), hashes);
      if (found) out.set(rel, found);
    } catch {
      // unreadable: the main pass names it
    }
  }
  return out;
}

/** What the license asks a released game to show, and where (section 5), for the credit messages. */
const CREDIT_ASKED =
  `every public release shows the PixelRiver credit on the game's credits page, the screen that names the people, tools or assets behind the game and opens from the main or pause menu (a game with none adds one; never the title screen): ` +
  `a "${CREDIT_TEXT}" badge from PixelRiver's brand files, or the PixelRiver logo with the words "${CREDIT_TEXT}" beside it, unaltered, linked to ${CREDIT_URL} where links work (${LICENSE_TITLE}, section 5(a), (b) and (d)); ` +
  `the words alone are enough only where an image cannot be shown, or where a platform's, store's or jam's written rules forbid one (5(c)), and a badge that does not fit is no such case: use the logo with the words beside it`;

/** The credit-missing message: what a released game shows, and where the official files are. */
function creditMissingMessage(dist: string): string {
  return (
    `the production build in ${dist}/ shows no PixelRiver credit: ${CREDIT_ASKED}. ` +
    `In a game from a starter creditBadge() (src/ui/credit.ts) puts the badge ${GAME_BRAND_DIR}/${STARTER_BADGES.dark} on an element of its credits page; otherwise copy a badge or the logo unaltered from ${BRAND_ROOT} (BRAND.md there sets the sizes and backgrounds) onto that page. ` +
    'An exception the license allows (a project with no screens of its own, or written terms from Pixel River Inc.) is the owner\'s to record in pixelriver/project.json ship.credit, never the agent\'s'
  );
}

/** The credit-words-only message: the build shows the words (or a label) and holds no official badge or logo file. */
function creditWordsOnlyMessage(shown: { file: string; form: CreditForm }): string {
  return (
    `the build shows the PixelRiver credit only as ${shown.form === 'label' ? 'an alt, aria-label or title' : 'words'} (${shown.file}) and holds no official badge or logo file: ${CREDIT_ASKED}. ` +
    `Copy a badge or the logo unaltered from ${BRAND_ROOT}. A logo drawn from a sprite sheet or texture atlas is no file this check can see: the done audit's credits screenshot is the proof`
  );
}

/**
 * The pixelriver-in-build message for the stray at `x` of build file `rel` (`text`, excerpt `shown`): a file, or a path,
 * that carries the name of an official brand file the build holds no unaltered copy of is one that was changed or
 * converted; anything else is a name to change.
 */
function strayMessage(text: string, x: number, rel: string, shownText: string, brandFiles: ReadonlyMap<string, BrandFile>): string {
  const [a, b] = pathTokenRange(text, x);
  const own = officialNameIn(rel);
  const named = own ?? officialNameIn(text.slice(a, b));
  if (named) {
    const what = own ? `this file has the name of the official brand file ${named} but not its content` : `the build names the official brand file ${named} (${shownText}) but holds no unaltered copy of it (${brandFiles.size ? `the copies it holds: ${[...brandFiles.keys()].slice(0, 3).join(', ')}` : 'it holds none'})`;
    return `${what}: the file was changed or converted (an image optimiser, another format, an edit), and ship-check knows the official files byte for byte. Copy it again unaltered from ${BRAND_ROOT} and keep the build from re-encoding it`;
  }
  return (
    `the production build holds a "pixelriver" string (${shownText}): name storage keys, globals, classes and folders after the game. ` +
    `The one exception is the PixelRiver credit (${LICENSE_TITLE}, section 5): an official badge or logo file from PixelRiver, unaltered, and a path to it; the words "${CREDIT_TEXT}" beside the logo (alone only where no image can be shown), as visible text or as the image's alt, aria-label or title; and beside them a translation, the site's name or the link to ${CREDIT_URL}`
  );
}

/** A build file's text around `at` for a message: bytes outside printable ASCII shown as dots (a binary file). */
const bytesExcerpt = (text: string, at: number) => text.slice(Math.max(0, at - 30), at + 30).replace(/[^\x20-\x7e]/g, '.').replace(/\s+/g, ' ').trim();

const strOf = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const listOf = (items: Array<{ file: string; line: number; token: string }>) => items.slice(0, 3).map((r) => `${r.file}:${r.line} ${r.token}`).join(', ') + (items.length > 3 ? ', …' : '');

/**
 * Run the checks.
 * @param opts `dist`
 *   relative to the project (default dist); `src` the source folders and files (default: index.html's scripts and
 *   their imports plus src/, else the whole project)
 *   `finishing`: the final ship gate of Finishing (`pixelriver ship-check --finishing`), as pixelriver/project.json stage
 *   finishing or done is: a build that shows no PixelRiver credit is an error there (credit-missing), a warning before
 *   `words`: every words-* finding, waived ones too; `weight`: null without a build; `notes`: what a rule left out
 *   `credit`: the first build file that shows the PixelRiver credit and how (creditScan), the official brand files the
 *   build holds, and whether the credit gate ran as an error
 */
export function shipCheck({ projectRoot, dist = 'dist', src, project = null, finishing = false }: { projectRoot: string; dist?: string; src?: string[]; project?: Record<string, any> | null; finishing?: boolean }): {
  ok: boolean; dist: string; distFound: boolean; errors: Array<{ rule: string; file: string; line?: number; message: string }>;
  warnings: Array<{ rule: string; file: string; line?: number; message: string }>; scanned: { dist: number; src: number };
  skipped: string[]; entries: string[]; devOnly: string[];
  credit: { shown: { file: string; form: CreditForm } | null; brandFiles: string[]; gate: 'error' | 'warning' };
  words: Array<{ rule: string; level: 'error' | 'warning'; file: string; line: number; text: string; pattern: string; waived?: string }>;
  weight: { bytes: number; files: number; images: number; audio: number; fonts: number; code: number; other: number; maps: number; largest: { file: string; bytes: number } | null; line: string } | null;
  waivers: { counted: number; list: Array<{ key: string; reason: string; counted: boolean; note?: string }> }; notes: string[];
} {
  const errors: Array<{ rule: string; file: string; line?: number; message: string }> = [];
  const warnings: Array<{ rule: string; file: string; line?: number; message: string }> = [];
  const skipped: Array<string> = [];
  const distFiles: Array<string> = [];
  const distRoot = path.resolve(projectRoot, dist);
  const distRel = path.relative(projectRoot, distRoot).split(path.sep).join('/');
  let distFound = false;
  try {
    distFound = lstatSync(distRoot).isDirectory();
  } catch {
    distFound = false;
  }
  const allowUrl = strOf(project?.ship?.urlParams);
  const allowDep = strOf(project?.ship?.urlDependency);
  const srcGiven = Array.isArray(src);

  // ---- the files: read and lexed once
  const cache = new Map();
  const exists = new Map();
  const isFile = (rel: string) => {
    if (!exists.has(rel)) {
      let ok = false;
      try {
        ok = lstatSync(path.join(projectRoot, ...rel.split('/'))).isFile();
      } catch {
        ok = false;
      }
      exists.set(rel, ok);
    }
    return exists.get(rel);
  };
  const view = (rel: string) => {
    if (cache.has(rel)) return cache.get(rel);
    let v = null;
    try {
      const abs = path.join(projectRoot, ...rel.split('/'));
      const st = lstatSync(abs);
      if (st.isFile() && st.size > MAX_BYTES) skipped.push(rel);
      else if (st.isFile()) v = viewOf(rel, readFileSync(abs, 'utf8'));
    } catch {
      v = null;
    }
    cache.set(rel, v);
    return v;
  };
  const resolve = (from: string, spec: string, html = false) => {
    if (/[?&](?:raw|url|inline)\b/.test(spec)) return null; // an asset import, not code
    const s = spec.replace(/[?#].*$/, '');
    let base;
    if (s.startsWith('/')) base = s.slice(1);
    else if (s.startsWith('./') || s.startsWith('../')) base = path.posix.join(path.posix.dirname(from), s);
    else if (s.startsWith('@/') || s.startsWith('~/')) base = `src/${s.slice(2)}`;
    else return null;
    base = path.posix.normalize(base);
    if (!base || base === '.' || base.startsWith('../') || base === '..' || path.posix.isAbsolute(base) || /(?:^|\/)node_modules\//.test(base)) return null;
    const tries = [base];
    const js = /\.[cm]?jsx?$/.exec(base);
    if (js) tries.push(...['.ts', '.tsx', '.mts', '.cts'].map((e) => base.slice(0, -js[0].length) + e));
    for (const e of RESOLVE_EXTS) tries.push(base + e);
    for (const e of RESOLVE_EXTS) tries.push(`${base}/index${e}`);
    if (html && s.startsWith('/')) tries.push(`public/${base}`);
    return tries.find((t) => SRC_EXT_RE.test(t) && !TYPES_ONLY_RE.test(t) && isFile(t)) ?? null;
  };

  // ---- per file: gate atoms, DEV aliases (own and imported), DEV ranges, loads
  const memo = new Map();
  const info = (rel: string) => {
    if (memo.has(rel)) return memo.get(rel);
    const v = view(rel);
    const out: { view: View | null; atoms: Array<GateAtom>; own: { aliases: Map<string, boolean>; exported: Map<string, boolean> }; ranges: Array<[number, number]> | null; refs: Array<{ to: string; dev: boolean }> | null } = { view: v, atoms: [], own: { aliases: new Map(), exported: new Map() }, ranges: null, refs: null };
    memo.set(rel, out);
    if (!v) return out;
    out.atoms = gateAtoms(v);
    out.own = localAliases(v, out.atoms);
    return out;
  };
  const rangesOf = (rel: string) => {
    const f = info(rel);
    if (f.ranges) return f.ranges;
    f.ranges = [];
    if (!f.view) return f.ranges;
    const aliases = new Map<string, boolean>(f.own.aliases);
    for (const m of f.view.code.matchAll(NAMED_IMPORT_RE)) {
      if (f.view.kind[m.index] !== CODE) continue;
      const to = resolve(rel, m[3]);
      if (!to) continue;
      const exported = info(to).own.exported;
      if (!exported.size) continue;
      for (const part of m[1].split(',')) {
        const p = /^\s*(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(part);
        if (p && exported.has(p[1])) aliases.set(p[2] ?? p[1], exported.get(p[1]));
      }
    }
    f.ranges = devRanges(f.view, { atoms: f.atoms, aliases });
    return f.ranges;
  };
  const refsFrom = (rel: string) => {
    const f = info(rel);
    if (f.refs) return f.refs;
    f.refs = [];
    if (!f.view) return f.refs;
    const ranges = rangesOf(rel);
    for (const r of refsOf(f.view)) {
      const to = resolve(rel, r.spec, r.html);
      if (to && to !== rel) f.refs.push({ to, dev: r.dynamic && inRanges(ranges, r.index) });
    }
    return f.refs;
  };

  // ---- the game's files: index.html's scripts and their imports (plus src/), --src, or the whole project
  const projectFiles = walkProject(projectRoot, distRel, skipped);
  if (projectFiles.length >= MAX_FILES) warnings.push({ rule: 'file-cap', file: '.', message: `the project holds more than ${MAX_FILES} source files: only the first ${MAX_FILES} were searched (pass the game's own with --src <folders,files>)` });
  const html = isFile('index.html') ? 'index.html' : null;
  const missingEntries = [];
  const entryScripts = [];
  if (html && view(html)) {
    for (const r of refsOf(view(html))) {
      if (!r.html) continue;
      const to = resolve(html, r.spec, true);
      if (to) entryScripts.push(to);
      else missingEntries.push(r.spec.replace(/^\.\//, ''));
    }
  }
  const htmlCode = Boolean(html && view(html) && INLINE_SCRIPT_RE.test(view(html).raw));
  const reached = new Set<string>();
  if (html && (entryScripts.length || htmlCode)) {
    const queue = [html];
    reached.add(html);
    while (queue.length) {
      for (const r of refsFrom(queue.shift()!)) {
        if (!reached.has(r.to)) {
          reached.add(r.to);
          queue.push(r.to);
        }
      }
    }
  }
  const { files: given, bad: badSrc } = srcGiven ? sourceFiles(projectRoot, src, skipped) : { files: [], bad: [] };
  const known = [...new Set([...reached, ...projectFiles, ...given])];
  // a module every load of which is an import() inside DEV code (or comes from such a module) is dev-only
  const loadsOf = new Map<string, Array<{ from: string; dev: boolean }>>();
  for (const rel of known) for (const r of refsFrom(rel)) (loadsOf.get(r.to) ?? loadsOf.set(r.to, []).get(r.to)!).push({ from: rel, dev: r.dev });
  const devOnly = new Set<string>();
  for (let changed = true; changed; ) {
    changed = false;
    for (const [to, loads] of loadsOf) {
      if (devOnly.has(to) || to === html || entryScripts.includes(to)) continue;
      if (loads.every((l) => l.dev || devOnly.has(l.from))) {
        devOnly.add(to);
        changed = true;
      }
    }
  }
  const kit = new Set(known.filter((rel) => view(rel) && /\.[cm]?js$/.test(rel) && isKitFile(projectRoot, rel, view(rel).raw)));
  const hasEntries = reached.size > 0;
  const gamePick = srcGiven ? [...given, ...reached] : hasEntries ? [...reached, ...projectFiles.filter((f) => f.startsWith('src/'))] : projectFiles;
  const game = [...new Set(gamePick)].filter((rel) => SRC_EXT_RE.test(rel) && !TYPES_ONLY_RE.test(rel) && !devOnly.has(rel) && !kit.has(rel) && view(rel));
  const gameSet = new Set(game);
  const others = projectFiles.filter((rel) => !gameSet.has(rel) && !devOnly.has(rel) && !kit.has(rel) && view(rel));
  const scope = srcGiven ? `--src ${src.join(',')}${hasEntries ? " plus index.html's scripts and what they import" : ''}` : hasEntries ? "index.html's scripts, what they import, and src/" : 'the project outside node_modules, dot folders, pixelriver/, public/ and the build';
  const badSrcText = badSrc.map((b) => `--src ${b.entry}: ${b.why}`).join('; ');

  // code: a script file, or an HTML page with an inline script (a single-file game)
  const hasCode = game.some((rel) => SCRIPT_EXT_RE.test(rel) || /\.(?:vue|svelte)$/i.test(rel) || (/\.html?$/i.test(rel) && INLINE_SCRIPT_RE.test(view(rel).raw)));
  if (!hasCode) {
    const where = [missingEntries.length ? `index.html loads ${missingEntries.join(', ')}, which is not there` : null, badSrcText || null, `searched ${scope}`].filter(Boolean).join('; ');
    errors.push({ rule: 'no-source', file: srcGiven ? src.join(',') : html ?? '.', message: `no game source code found (${where}), so nothing could be checked for URL input or HTML writes: pass the folders and files that hold it with --src <folders,files>` });
  } else {
    // a --src entry that gives no file: the folder meant was never searched
    for (const b of badSrc) errors.push({ rule: 'src-not-found', file: b.entry, message: `--src ${b.entry}: ${b.why}, so nothing there was searched: pass the folders and files that hold the game's code` });
  }

  // ---- the starter's placeholder head, and every action on every device
  const allowInputs = project?.ship?.inputCoverage && typeof project.ship.inputCoverage === 'object' && !Array.isArray(project.ship.inputCoverage) ? project.ship.inputCoverage : {};
  for (const { warning, ...f } of [
    ...templateDefaultFindings(projectRoot, { dist: distRel, stack: typeof project?.stack === 'string' ? project.stack : null, keepColors: strOf(project?.ship?.templateColors) }),
    ...placeholderGameFindings(game.map((rel) => ({ rel, v: view(rel) }))),
    ...turnPhoneFindings(game.map((rel) => ({ rel, v: view(rel) }))),
    ...inputCoverageFindings(game.map((rel) => ({ rel, v: view(rel) })), allowInputs),
  ]) {
    (warning ? warnings : errors).push(f);
  }

  // ---- what the game's own code reads outside DEV code
  const reads = []; // URL reads that may ship
  const usedInDev = []; // reads kept by the build whose value only DEV code uses
  const prompts = [];
  for (const rel of game) {
    const v = view(rel);
    const ranges = rangesOf(rel);
    for (const r of findUrlReads(v.code, v)) {
      if (r.kind !== 'read' || inRanges(ranges, r.index)) continue;
      const item = { file: rel, line: lineOf(v.code, r.index), token: r.token };
      if (valueUsedOnlyInDev(v, r.index, ranges)) usedInDev.push(item);
      else reads.push(item);
    }
    for (const p of findPromptCalls(v.code, v)) if (!inRanges(ranges, p.index)) prompts.push({ file: rel, line: lineOf(v.code, p.index), token: p.token });
  }
  const otherReads = [];
  for (const rel of others) {
    const v = view(rel);
    const r = findUrlReads(v.code, v).find((x) => x.kind === 'read' && !inRanges(rangesOf(rel), x.index));
    if (r) otherReads.push({ file: rel, line: lineOf(v.code, r.index), token: r.token });
  }

  // ---- the build
  const distReads = [];
  const distBare = []; // the bare word `location` as a value: evidence only next to a source read
  const distPrompts = [];
  let newestBuild = 0;
  let evidence = distFound;
  /** The official brand files the build holds (by content), by build-relative path. */
  const brandFiles = new Map<string, BrandFile>();
  let creditShown: { file: string; form: CreditForm } | null = null;
  if (!distFound) {
    const link = distLink(distRoot);
    errors.push({ rule: 'no-build', file: dist, message: link ? `${dist}/ is a link, and ship-check follows no links: point --dist at the build folder itself` : `there is no ${dist}/ build: build the production game first (npm run build, or pixelriver playtest . which builds it)` });
  } else {
    const skippedBefore = skipped.length;
    walk(distRoot, '', ANY_FILE_RE, distFiles, skipped, `${dist}/`);
    for (const [rel, file] of brandFilesIn(distRoot, distFiles)) brandFiles.set(rel, file);
    if (distFiles.length >= MAX_FILES) warnings.push({ rule: 'file-cap', file: dist, message: `${dist}/ holds more than ${MAX_FILES} files: only the first ${MAX_FILES} were searched` });
    if (!distFiles.length && skipped.length === skippedBefore) {
      evidence = false;
      errors.push({ rule: 'no-build', file: dist, message: `${dist}/ holds no files, so there is no build to check: build the production game first (npm run build, or pixelriver playtest . which builds it), or point --dist at the build folder` });
    } else if (!distFiles.some((rel) => /^index\.html?$/i.test(rel))) {
      evidence = false;
      warnings.push({ rule: 'no-build', file: dist, message: `${dist}/ holds no index.html, so it may not be the production build: the source's URL reads are judged without it` });
    }
    for (const rel of distFiles) {
      const abs = path.join(distRoot, ...rel.split('/'));
      const file = `${dist}/${rel}`;
      let text;
      try {
        text = readFileSync(abs, 'latin1');
      } catch (err) {
        errors.push({ rule: 'unreadable', file, message: `could not be read (${errorCode(err) ?? errorMessage(err)}), so it was not searched for the kit or a "pixelriver" string: fix its permissions or rebuild` });
        continue;
      }
      // every file is searched for the two strings, byte for byte; only text files have lines and code
      const textFile = TEXT_EXT_RE.test(rel);
      const at = (index: number) => (textFile ? { line: lineOf(text, index) } : {});
      const kitHit = text.indexOf('__playtest');
      if (kitHit >= 0) errors.push({ rule: 'kit-in-build', file, ...at(kitHit), message: 'the production build holds the playtest kit (__playtest): it must exist only in dev builds' });
      // an official brand file (by content) is the credit itself: its name, <title> and text are PixelRiver's to hold
      const scan = brandFiles.has(rel) ? { stray: -1, shown: null } : creditScan(text, rel, brandFiles);
      // the first file that shows it, a badge before the words
      if (scan.shown && (!creditShown || (scan.shown === 'badge' && creditShown.form !== 'badge'))) creditShown = { file, form: scan.shown };
      const x = scan.stray;
      if (x >= 0) errors.push({ rule: 'pixelriver-in-build', file, ...at(x), message: strayMessage(text, x, rel, textFile ? excerpt(text.slice(Math.max(0, x - 30), x + 30)) : bytesExcerpt(text, x), brandFiles) });
      if (!textFile || /\.map$/i.test(rel)) continue; // a source map repeats the source: its URL reads are the code's own
      newestBuild = Math.max(newestBuild, mtimeOf(abs));
      // a built page: only its scripts and event handlers are code; styles and data never use the bare word as a value
      const found = /\.(?:html?|svg)$/i.test(rel)
        ? (() => {
            const v = viewOf(rel, text);
            return findUrlReads(v.code, v);
          })()
        : findUrlReads(text, null).filter((r) => !(r.bare && /\.(?:css|json|webmanifest|txt|xml)$/i.test(rel)));
      // a named read (location.search, document.URL…); the bare word "location" used as a value is only a hint in built
      // text (a minified alias, or markup and data that happen to say location)
      const read = found.find((r) => r.kind === 'read' && !r.bare);
      const bareRead = found.find((r) => r.kind === 'read' && r.bare);
      if (read || found.length) {
        const r = read ?? bareRead ?? found[0];
        const where = { file, line: lineOf(text, r.index), token: r.token };
        // a file Vite copies as is from public/ is not the game's, unless index.html loads it (or the game imports it)
        const copied = read && publicCopy(projectRoot, rel, text) && !game.includes(`public/${rel}`);
        if (copied) warnings.push({ rule: 'url-params-in-build', file, line: where.line, message: `the build reads the URL (${r.token}) in a file copied as-is from public/${rel} (not bundled, such as a decoder or a worker): check that it is not the game's own code` });
        else if (read) distReads.push(where);
        else if (bareRead) distBare.push(where);
        else warnings.push({ rule: 'url-params-in-build', file, line: where.line, message: `the build reads the page URL only as a ${r.kind === 'base' ? 'base for new URL(…)' : 'share link'} (${r.token}): fine as long as no URL value is put into HTML` });
      }
      const p = findPromptCalls(text, null)[0];
      if (p) distPrompts.push({ file, line: lineOf(text, p.index) });
    }
  }
  // ---- the PixelRiver credit: a build with files shows it in some form (an error at the final ship gate)
  const creditGate: 'error' | 'warning' = finishing === true || projectStage(project, []).stage === 'finishing' ? 'error' : 'warning';
  const creditWhy = strOf(project?.ship?.credit);
  if (distFound && distFiles.length && !creditShown) {
    const finding = { rule: 'credit-missing', file: dist, message: creditMissingMessage(dist) };
    if (creditWhy) warnings.push({ ...finding, message: `${finding.message}; recorded exception (ship.credit: ${creditWhy})` });
    else (creditGate === 'error' ? errors : warnings).push(finding);
  }

  // the location object as a value in built text confirms a read the source makes outside DEV; alone it is a hint
  for (const d of distBare) {
    if (reads.length) distReads.push(d);
    else warnings.push({ rule: 'url-params-in-build', file: d.file, line: d.line, message: `the build may use the page's location as a value (${d.token}), and no searched source reads the URL outside a DEV gate: check that it is the page URL at all (markup or data that says "location" is not), and that no URL parameter is used` });
  }
  // a build older than any game source file says nothing about what that file ships now (the kit, a "pixelriver" key,
  // a URL read): the files that read the URL or call prompt() are named first
  const readingFiles = [...new Set([...reads, ...prompts].map((r) => r.file))];
  const stale = evidence ? [...new Set([...readingFiles, ...game, ...(html ? [html] : [])])].filter((rel) => mtimeOf(path.join(projectRoot, ...rel.split('/'))) > newestBuild + 2000) : [];
  if (stale.length) {
    const reading = stale.filter((rel) => readingFiles.includes(rel));
    const why = reading.length ? `; ${reading.slice(0, 3).join(', ')} read${reading.length === 1 ? 's' : ''} the URL or call${reading.length === 1 ? 's' : ''} prompt() outside a DEV gate this check recognizes` : '';
    errors.push({ rule: 'stale-build', file: dist, message: `the build in ${dist}/ is older than ${stale.slice(0, 3).join(', ')}${stale.length > 3 ? ` and ${stale.length - 3} more` : ''}, so it does not show what the game ships now${why}: rebuild (npm run build) and run pixelriver ship-check again` });
    evidence = false;
  }
  for (const d of distReads) {
    const at = { rule: 'url-params-in-build', file: d.file, line: d.line };
    if (allowUrl) warnings.push({ ...at, message: `the build reads the URL (allowed by pixelriver/project.json ship.urlParams: ${allowUrl}); validate every value and never put one into HTML` });
    else if (reads.length) errors.push({ ...at, message: `the build reads the URL (${d.token}) and the game's source reads it outside a DEV gate (${listOf(reads)}): a dev or debug parameter must sit inside if (import.meta.env.DEV) { … } (or after if (!import.meta.env.DEV) return …) so the production build drops it; a deliberate player-facing one needs pixelriver/project.json ship.urlParams="<why>" and validated values` });
    else if (usedInDev.length) errors.push({ ...at, message: `the build reads the URL (${d.token}): ${listOf(usedInDev)} reads it outside the DEV gate although only DEV code uses the value, so the build keeps the read: move the read inside the DEV branch (after if (!import.meta.env.DEV) return …, or inside if (import.meta.env.DEV) { … })` });
    else if (allowDep) warnings.push({ ...at, message: `the build reads the URL (${d.token}) and the game's source does not outside DEV: taken for a dependency's (pixelriver/project.json ship.urlDependency: ${allowDep}); check that it is not the game's${otherReads.length ? ` (not searched, but reading the URL: ${listOf(otherReads)})` : ''}` });
    else {
      const hint = otherReads.length ? `; files outside that which read the URL: ${listOf(otherReads)}` : '';
      errors.push({ ...at, message: `the build reads the URL (${d.token}) but none of the ${countOf(game.length, 'searched source file')} (${scope}) reads it outside a DEV gate${hint}: if the game's code lives elsewhere, pass it with --src <folders,files>; if a dependency reads it, name it with pixelriver project set ship.urlDependency="<package>: <why>"` });
    }
  }
  // URL input that ships (or an allowed parameter) makes every built HTML write a possible injection (a value passed between files)
  const urlTaint = reads.length > 0 && (distReads.length > 0 || !evidence);
  const promptTaint = prompts.length > 0 && (distPrompts.length > 0 || !evidence);
  const tainted = Boolean(allowUrl) || urlTaint || promptTaint;
  if (evidence) {
    const seen = new Set();
    for (const r of [...(urlTaint || allowUrl ? [] : reads), ...(promptTaint ? [] : prompts)]) {
      if (seen.has(r.file)) continue;
      seen.add(r.file);
      const what = r.token === 'prompt()' ? 'calls prompt()' : `reads the URL (${r.token})`;
      warnings.push({ rule: 'url-read-outside-dev', file: r.file, line: r.line, message: `${what} outside a DEV gate this check recognizes, but the production build has no such read, so it was dropped; keep dev-only input inside if (import.meta.env.DEV) { … } or after if (!import.meta.env.DEV) return …` });
    }
  }
  const sources = [...(urlTaint ? reads : []), ...(promptTaint ? prompts : [])];
  const readers = [allowUrl ? 'pixelriver/project.json ship.urlParams' : null, sources.length ? listOf(sources) : null].filter(Boolean).join('; ');
  const allViews = [...game, ...others].map(view);
  for (const rel of game) {
    const v = view(rel);
    const otherInput = OTHER_INPUT_RE.test(v.code);
    for (const s of dynamicSinks(v, allViews)) {
      if (tainted) {
        errors.push({ rule: 'user-input-to-html', file: rel, line: s.line, message: `writes HTML built from a value (${excerpt(s.text)}) while the game reads the URL or a prompt() answer (${readers}): use textContent (or DOM calls), or pass every value through an escaping function such as escapeHtml(…); validate every URL parameter` });
      } else {
        const why = otherInput ? 'this file also reads storage or messages, so check that none of it reaches this HTML' : 'check that nothing user-controlled reaches it';
        warnings.push({ rule: 'html-sink', file: rel, line: s.line, message: `writes HTML built from a value (${excerpt(s.text)}): ${why}, or use textContent` });
      }
    }
  }

  // ---- the words a player can reach: the game's strings outside DEV code, index.html's text, JSON content data
  const notes = [];
  const readWiki = (rel: string) => {
    try {
      return readFileSync(path.join(projectRoot, 'pixelriver', 'wiki', ...rel.split('/')), 'utf8');
    } catch {
      return null;
    }
  };
  const kitEdited = kitEditedFindings(projectRoot, known, view);
  const editedKit = new Set(kitEdited.map((k) => k.file));
  const ownCode = game.filter((rel) => !editedKit.has(rel));
  const sheet = parseWordSheet(readWiki('design/concept.md'));
  const strings: Array<{ file: string; text: string; lineAt: (offset: number) => number }> = [];
  const thirdParty = [];
  const namedFiles = new Set((srcGiven ? src : []).map((entry) => path.relative(projectRoot, path.resolve(projectRoot, entry)).split(path.sep).join('/')).filter((rel) => rel && isFile(rel)));
  let runtimeBraces = false;
  for (const rel of ownCode) {
    // a vendored templating library fills {{name}} as the game's own filler does
    runtimeBraces ||= fillsBraces(view(rel));
    // a file --src names itself is the game's by the owner's word, whatever its folder or shape
    if (!namedFiles.has(rel) && isThirdParty(rel, view(rel).raw)) {
      thirdParty.push(rel);
      continue;
    }
    for (const s of playerStrings(view(rel), rangesOf(rel))) strings.push(s);
  }
  if (thirdParty.length) notes.push(`words, automation-branch: not searched (taken for third-party code: a vendor or lib folder, a .min.js file or a one-line bundle; when one is the game's own, name it with --src <file> or move it out of lib/): ${thirdParty.slice(0, 5).join(', ')}${thirdParty.length > 5 ? ` and ${thirdParty.length - 5} more` : ''}`);
  if (html && view(html)) {
    const page = view(html).raw;
    for (const t of htmlTexts(page)) strings.push({ file: html, text: t.text, lineAt: (offset) => lineOf(page, t.index + offset) });
  }
  const content = jsonContentStrings(projectRoot);
  for (const s of content.strings) strings.push(s);
  if (content.tooBig.length) notes.push(`words: not searched (JSON over 2 MB): ${content.tooBig.slice(0, 5).join(', ')}${content.tooBig.length > 5 ? ', …' : ''}`);
  const wordFindings = lintStrings(strings, { sheet, runtimeBraces });
  const named = gameTitle(view, project);
  const stock = named ? defaultNameHit(named.title, sheet) : null;
  if (stock) {
    const what = stock.kind === 'stem' ? `the stock stem "${stock.stem}"` : `the stock ending ${stock.stem}`;
    wordFindings.push({ rule: 'words-default-name', level: 'warning', file: named!.file, line: named!.line, text: named!.title, full: named!.title, pattern: stock.stem, message: `the title "${named!.title}" is built on ${what}: coin one from this game's own nouns and verbs (pixelriver-new-game references/interview-guide.md §7); when the word is literal here, record why: pixelriver project set ship.words.default-name="${stock.stem}: <why>"` });
  }
  const wordWaivers = parseWordWaivers(project?.ship?.words);
  for (const b of wordWaivers.bad) notes.push(`${b.key} is not a waiver: ${b.why}`);
  const words = [];
  for (const f of wordFindings) {
    const waiver = waiverFor(f, wordWaivers.waivers);
    const finding = { rule: f.rule, file: f.file, ...(f.line ? { line: f.line } : {}), message: f.message };
    if (waiver) {
      waiver.used += 1;
      if (f.level === 'error') {
        waiver.errors = (waiver.errors ?? 0) + 1;
        warnings.push({ ...finding, message: `${f.message} (waived by pixelriver/project.json ${waiver.key}: ${waiver.why})` });
      }
    } else if (f.level === 'error') errors.push({ ...finding, message: f.hint ? `${f.message}; ${f.hint}` : f.message });
    else warnings.push(finding);
    words.push({ rule: f.rule, level: waiver ? 'warning' : f.level, file: f.file, line: f.line, text: f.text, pattern: f.pattern, ...(waiver ? { waived: waiver.why } : {}) });
  }
  if (!sheet.found) notes.push('words-drift: no word sheet on design/concept.md');
  if (runtimeBraces) notes.push('words-residue: {{name}} in a string is not reported: the game fills it at runtime');

  // ---- one game for the player and for the checker: the game's own code (an engine's test for a headless browser
  // is not the game's branch)
  const rendererFallback = strOf(project?.ship?.rendererFallback);
  const notOwn = new Set(thirdParty);
  for (const rel of ownCode) if (!notOwn.has(rel)) warnings.push(...automationFindings(view(rel), rangesOf(rel), rendererFallback));
  warnings.push(...kitEdited);

  // ---- what the build weighs
  let weight = null;
  if (distFound) {
    const weighed = weighBuild(distRoot, { dist, weightWhy: strOf(project?.ship?.weight), directionPage: readDirectionPage(projectRoot) });
    weight = weighed.weight;
    errors.push(...weighed.errors);
    warnings.push(...weighed.warnings);
    notes.push(...weighed.notes);
  }

  // ---- every waiver, and how many silence an error
  const waivers = shipWaivers(project, wordWaivers.waivers);
  if (waivers.counted > WAIVER_CAP) warnings.push({ rule: 'waiver-cap', file: 'pixelriver/project.json', message: `${waivers.counted} waivers: fix instead of waiving where you can; a known gap for the final report` });
  // the credit as words (or a label) alone, and no official badge or logo file in the build: the words alone serve only
  // where no image can be shown (license 5(c)); last, after the findings about the game's own code
  if (creditShown && creditShown.form !== 'badge' && !brandFiles.size) warnings.push({ rule: 'credit-words-only', file: creditShown.file, message: creditWordsOnlyMessage(creditShown) });

  return {
    ok: errors.length === 0, dist, distFound, errors, warnings, scanned: { dist: distFiles.length, src: game.length }, skipped, entries: entryScripts, devOnly: [...devOnly].sort(),
    credit: { shown: creditShown, brandFiles: [...brandFiles.keys()].map((rel) => `${dist}/${rel}`), gate: creditGate }, words, weight, waivers, notes,
  };
}

/** A file's modified time, or 0 when it cannot be read (gone since it was listed). */
function mtimeOf(abs: string) {
  try {
    return lstatSync(abs).mtimeMs;
  } catch {
    return 0;
  }
}

/** Is the build folder a symbolic link (or junction)? */
function distLink(abs: string) {
  try {
    return lstatSync(abs).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Is the built file a verbatim copy of public/<rel> (Vite copies public/ as is)? */
function publicCopy(root: string, rel: string, text: string) {
  try {
    return readFileSync(path.join(root, 'public', ...rel.split('/')), 'latin1') === text;
  } catch {
    return false;
  }
}

/**
 * The source files to check (project-relative, forward slashes) from the --src folders and files, and the entries that
 * give none (`bad`: outside the project, missing, not a source file, or a folder that holds none), each with why.
 */
function sourceFiles(projectRoot: string, src: Array<string>, skipped: Array<string>): { files: string[]; bad: Array<{ entry: string; why: string }> } {
  const out: Array<string> = [];
  const bad = [];
  for (const entry of src) {
    const abs = path.resolve(projectRoot, entry);
    const rel = path.relative(projectRoot, abs);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      bad.push({ entry, why: rel ? 'outside the project (only its own sources are checked)' : 'the project root itself (name its source folders and files)' });
      continue;
    }
    const relPosix = rel.split(path.sep).join('/');
    let st;
    try {
      st = lstatSync(abs);
    } catch {
      bad.push({ entry, why: 'no such file or folder in the project' });
      continue;
    }
    if (st.isDirectory()) {
      const found: Array<string> = [];
      walk(abs, '', SRC_EXT_RE, found, skipped, `${relPosix}/`);
      const sources = found.filter((f) => !TYPES_ONLY_RE.test(f));
      if (sources.length) out.push(...sources.map((f) => `${relPosix}/${f}`));
      else bad.push({ entry, why: 'the folder holds no source file (.js, .ts, .jsx, .tsx, .vue, .svelte or .html)' });
    } else if (st.isFile() && SRC_EXT_RE.test(relPosix) && !TYPES_ONLY_RE.test(relPosix)) {
      out.push(relPosix);
    } else bad.push({ entry, why: st.isSymbolicLink() ? 'a link, and links are not followed' : 'not a source file (.js, .ts, .jsx, .tsx, .vue, .svelte or .html)' });
  }
  return { files: [...new Set(out)], bad };
}

// ------------------------------------------------------------------------------------------------- template defaults

/**
 * The placeholder head every starter ships (plugin/templates/toolkit/index.html, or a stack's own): the "Template defaults" comment,
 * the grey-square favicon data URI, theme-color #1e1e1e and the grey page background. Built in per engine (the values
 * every release so far shipped) and read again from the installed templates, so a changed template is caught too.
 */
const GREY = '#1e1e1e';
const GREY_FAVICON = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='8' fill='%231e1e1e'/%3E%3Crect x='16' y='16' width='32' height='32' fill='%23bdbdbd'/%3E%3C/svg%3E";
const TEMPLATE_ENGINES = ['phaser', 'three', 'canvas', 'babylon'];
const BUILT_IN_DEFAULTS = Object.freeze({ favicons: [GREY_FAVICON], themeColors: [GREY], backgrounds: [GREY] });

const THEME_COLOR_RE = /<meta\b(?=[^>]*\bname\s*=\s*["']?theme-color\b)[^>]*\bcontent\s*=\s*["']?([^"'\s>]+)/gi;
const ICON_RE = /<link\b(?=[^>]*\brel\s*=\s*["']?[^"'>]*\bicon\b)[^>]*\bhref\s*=\s*(["'])([\s\S]*?)\1/gi;
const BACKGROUND_RE = /\bbackground(?:-color)?\s*:\s*(#[0-9a-f]{3,8})\b/gi;
const DEFAULTS_COMMENT_RE = /<!--(?:(?!-->)[\s\S])*?\bTemplate defaults\b/i;
const STYLE_BLOCK_RE = /(<style\b[^>]*>)([\s\S]*?)<\/style>/gi;
const CSS_RULE_RE = /([^{}]+)\{([^{}]*)\}/g;
/** A CSS selector list that paints the page: html, body or :root (not #game, a loader or a card). */
const PAGE_SELECTOR_RE = /(?:^|[\s,>+~])(?:html|body|:root)(?![\w-])/i;
/** A style attribute on the <html> or <body> tag. */
const PAGE_TAG_STYLE_RE = /(<(?:html|body)\b[^>]*?\bstyle\s*=\s*(["']))([\s\S]*?)\2/gi;

/** The page background colours an index.html sets (html, body and :root rules, and their tags' style attributes), with their offsets. */
function pageBackgrounds(html: string) {
  const out: Array<{ index: number; color: string }> = [];
  const scan = (css: string, offset: number) => {
    for (const m of css.matchAll(BACKGROUND_RE)) out.push({ index: offset + m.index, color: m[1] });
  };
  for (const s of html.matchAll(STYLE_BLOCK_RE)) {
    const cssAt = s.index + s[1].length;
    for (const r of s[2].matchAll(CSS_RULE_RE)) {
      if (PAGE_SELECTOR_RE.test(r[1].trim())) scan(r[2], cssAt + r.index + r[1].length + 1);
    }
  }
  for (const t of html.matchAll(PAGE_TAG_STYLE_RE)) scan(t[3], t.index + t[1].length);
  return out;
}

/** The placeholder values one template's index.html holds (its favicon href, theme-color and page background). */
function placeholdersOf(html: string): Record<string, Array<string>> {
  return {
    favicons: [...html.matchAll(ICON_RE)].map((m) => m[2]).filter((h) => h.startsWith('data:')),
    themeColors: [...html.matchAll(THEME_COLOR_RE)].map((m) => m[1].toLowerCase()),
    backgrounds: pageBackgrounds(html).map((b) => b.color.toLowerCase()),
  };
}

/**
 * The template placeholders to look for: the engine's own (pixelriver/project.json `stack`), or every engine's when the stack
 * is not a starter's.
 */
export function templatePlaceholders(stack: string | null, templatesRoot = TEMPLATES_ROOT): { favicons: string[]; themeColors: string[]; backgrounds: string[] } {
  // TEMPLATE_ENGINES holds only strings, so a stack it includes is one
  const engines = (TEMPLATE_ENGINES as ReadonlyArray<string | null>).includes(stack) ? [stack!] : TEMPLATE_ENGINES;
  const out: Record<string, Set<string>> = { favicons: new Set(BUILT_IN_DEFAULTS.favicons), themeColors: new Set(BUILT_IN_DEFAULTS.themeColors), backgrounds: new Set(BUILT_IN_DEFAULTS.backgrounds) };
  for (const folder of ['toolkit', ...engines.map((engine) => path.join('games', engine))]) {
    let html = '';
    try {
      html = readFileSync(path.join(templatesRoot, folder, 'index.html'), 'utf8');
    } catch {
      continue; // no page of its own there: the others and the built-in values stand
    }
    if (!DEFAULTS_COMMENT_RE.test(html)) continue; // a template that no longer marks its defaults has none to find
    const p = placeholdersOf(html);
    for (const k of Object.keys(out)) for (const v of p[k]) out[k].add(v);
  }
  return { favicons: [...out.favicons], themeColors: [...out.themeColors], backgrounds: [...out.backgrounds] };
}

/**
 * template-defaults: the game's index.html (else the build's) still holds a starter placeholder the game must replace.
 * `keepColors` (pixelriver/project.json ship.templateColors, "<why>") turns the theme-color and background findings into
 * warnings for a game whose palette really holds the starter's grey; the comment and the favicon stay errors.
 */
export function templateDefaultFindings(projectRoot: string, { dist = 'dist', stack = null, templatesRoot = TEMPLATES_ROOT, keepColors = null }: { dist?: string; stack?: string | null; templatesRoot?: string; keepColors?: string | null } = {}): Array<LineFinding> {
  const file = ['index.html', `${dist}/index.html`].find((rel) => {
    try {
      return lstatSync(path.join(projectRoot, ...rel.split('/'))).isFile();
    } catch {
      return false;
    }
  });
  if (!file) return [];
  const html = readFileSync(path.join(projectRoot, ...file.split('/')), 'utf8');
  const marks = templatePlaceholders(stack, templatesRoot);
  const at = (index: number, message: string) => ({ rule: 'template-defaults', file, line: lineOf(html, index), message });
  const out: Array<LineFinding> = [];
  const comment = DEFAULTS_COMMENT_RE.exec(html);
  if (comment) out.push(at(comment.index, 'still holds the starter\'s "Template defaults" comment: replace the favicon, theme-color and page background with the game\'s own (art/direction.md palette), then delete the comment'));
  for (const m of html.matchAll(ICON_RE)) {
    if (marks.favicons.includes(m[2])) out.push(at(m.index, "still uses the starter's grey-square favicon (a data URI): give the game its own icon (a file in public/ or a data URI in the game's colours)"));
  }
  const keep = keepColors ? ` (kept: pixelriver/project.json ship.templateColors: ${keepColors})` : '';
  const optOut = 'or, when the game\'s palette really uses it, record why: pixelriver project set ship.templateColors="<why>"';
  const color = (index: number, message: string): LineFinding => ({ ...at(index, keepColors ? `${message}${keep}` : `${message}, ${optOut}`), ...(keepColors ? { warning: true } : {}) });
  for (const m of html.matchAll(THEME_COLOR_RE)) {
    if (marks.themeColors.includes(m[1].toLowerCase())) out.push(color(m.index, `still sets the starter's theme-color ${m[1]}: use a colour from the game's palette`));
  }
  for (const b of pageBackgrounds(html)) {
    if (marks.backgrounds.includes(b.color.toLowerCase())) out.push(color(b.index, `still paints the page background the starter's grey ${b.color}: use the game's own background colour`));
  }
  return out.sort((a, b) => a.line - b.line);
}

/**
 * template-defaults, in the source: the toolkit starters' placeholder game (a grey thing that moves, `class
 * PlaceholderGame`) is still what the player gets. Their placeholder screens are found by their text (words-residue).
 */
function placeholderGameFindings(files: Array<{ rel: string; v: View }>): Array<LineFinding> {
  return files.flatMap(({ rel, v }) => {
    const at = v.code.search(/\bclass\s+PlaceholderGame\b/);
    return at < 0 ? [] : [{ rule: 'template-defaults', file: rel, line: lineOf(v.code, at), message: "still holds the starter's placeholder game: replace it with the game (README.md, Where the game goes)" }];
  });
}

/** The toolkit's own behaviour (plugin/templates/toolkit/src): it serves whatever controls and elements a game has, and is none itself. */
const TOOLKIT_FILE_RE = /(?:^|\/)(?:core\/(?:audio|constants|controls|fatal|fit-model|flow|input|juice|kit|pixel-font|save|scale|testhook|text)|ui\/(?:credit|focus|menu|readouts|sight|touch))\.[jt]s$/;
const VIEW_RE = /\bconst\s+VIEW\b[^=;]*=\s*\{/g;
/** The toolkit's ui/menu.ts looks for the element: `querySelectorAll('[data-rotate]')`. */
const ROTATE_ROUTER_RE = /\[data-rotate\]/;
/** An element that has it (markup, dataset.rotate, setAttribute), or a game that watches the phone itself. */
const ROTATE_RE = /(?<![[\w-])data-rotate\b|\bdataset\s*\.\s*rotate\s*=(?!=)/;

/**
 * turn-phone: a toolkit game whose VIEW.orientation is locked stops a phone held the other way and shows the game's
 * [data-rotate] element. The one the placeholder brings goes with it, so a game that has none of its own is found here.
 */
function turnPhoneFindings(files: Array<{ rel: string; v: View }>): Array<LineFinding> {
  if (!files.some(({ v }) => ROTATE_ROUTER_RE.test(v.code))) return [];
  const view = findDeclaration(files, VIEW_RE);
  if (!view) return [];
  const lock = /\borientation\s*:\s*(['"])(landscape|portrait)\1/.exec(view.v.code.slice(view.open, view.close));
  const own = files.filter(({ rel }) => !TOOLKIT_FILE_RE.test(rel));
  if (!lock || own.some(({ v }) => ROTATE_RE.test(v.code) || /\bwatchOrientation\s*\(/.test(v.code))) return [];
  const wrong = lock[2] === 'landscape' ? 'upright' : 'on its side';
  return [{ rule: 'turn-phone', file: view.rel, line: lineOf(view.v.code, view.open + lock.index), message: `the game is locked to ${lock[2]} and has no element with data-rotate, so a phone held ${wrong} stops the game and nothing of the game's own says why: give #ui one that asks the player to turn the phone (README.md, Wire the interface)` }];
}

// ------------------------------------------------------------------------------------------------- input coverage

/** Actions the menus give touch players without a touch button: menus are tapped, and mute is a value there. */
const MENU_ACTIONS = new Set(['confirm', 'back', 'mute']);
/** Actions a touch player reaches through an element or drawn thing carrying data-action="<name>". */
const DOM_ACTIONS = new Set(['pause', 'restart']);
/** Actions a pause, end-screen or settings button may offer instead of a pad button: a warning, not an error, then. */
const MENU_REACHED = new Set(['restart', 'mute']);
const DIRECTIONS = new Set(['left', 'right', 'up', 'down']);
const BINDINGS_RE = /\bconst\s+BINDINGS\b[^=;]*=\s*\{/g;
const PAD_BUTTONS_RE = /\bconst\s+PAD_BUTTONS\b[^=;]*=\s*\[/g;
const KEY_RE = /^\s*(?:(['"])([\w$-]+)\1|([A-Za-z_$][\w$]*))\s*:/;
const NAME_RE = /(['"])([\w$-]+)\1/g;

/** The first `const NAME … = {` (or `[`) in a file's code: [the file, the open bracket index], or null. */
function findDeclaration(files: Array<{ rel: string; v: View }>, re: RegExp) {
  for (const { rel, v } of files) {
    for (const m of v.code.matchAll(re)) {
      const open = m.index + m[0].length - 1;
      if (v.kind[m.index] === CODE && v.pairs[open] > open) return { rel, v, open, close: v.pairs[open] };
    }
  }
  return null;
}

/** The top-level entries of the object or array literal [open, close]: [start, end) ranges between its commas. */
function topLevelEntries(v: View, open: number, close: number) {
  const out: Array<[number, number]> = [];
  let start = open + 1;
  for (let i = open + 1; i < close; i++) {
    const c = v.bare[i];
    if ((c === '(' || c === '[' || c === '{') && v.pairs[i] > i) i = v.pairs[i];
    else if (c === ',') {
      out.push([start, i]);
      start = i + 1;
    }
  }
  out.push([start, close]);
  return out.filter(([a, b]) => v.code.slice(a, b).trim());
}

/** Quoted names in code[a, b) (string literals only, comments already blanked). */
const namesIn = (v: View, a: number, b: number) => [...v.code.slice(a, b).matchAll(NAME_RE)].map((m) => m[2]);

/** The touch-button calls every starter makes: any quoted name among their arguments is a touch control. */
const BUTTON_SINKS = ['setVirtualButton', 'holdButton'];
const NOT_A_NAME = new Set(['if', 'for', 'while', 'switch', 'catch', 'with', 'return', 'typeof', 'await', 'new', 'function', 'async', 'void', 'delete', 'in', 'of', 'super', 'import']);
/** What follows a parameter list that starts a body: an optional return type, then `{` or `=>`. */
const BODY_AFTER_RE = /^\s*(?::\s*[^=;{}()?]*?)?\s*(=>|\{)/;

/** The parameter names of the list (open, close): null for a destructured one. */
function paramNames(v: View, open: number, close: number) {
  if (!v.code.slice(open + 1, close).trim()) return [];
  return topLevelEntries(v, open, close).map(([a, b]) => /^\s*(?:\.\.\.)?\s*(?:(?:public|private|protected|readonly)\s+)*([A-Za-z_$][\w$]*)/.exec(v.code.slice(a, b))?.[1] ?? null);
}

/**
 * The named functions of a file that take parameters: `function make(a, b) {`, a method `make(a, b): void {`,
 * `const make = (a, b) => …`, `make: function (a) {`, `const make = a => …`, each with its parameter names and body.
 */
function namedFunctions(v: View): Array<{ name: string; params: Array<string | null>; body: [number, number] }> {
  const { bare, pairs } = v;
  const out: Array<{ name: string; params: Array<string | null>; body: [number, number] }> = [];
  const bodyFrom = (p: number): [number, number] | null => {
    const m = BODY_AFTER_RE.exec(bare.slice(p, p + 200));
    if (!m) return null;
    const at = p + m[0].length - m[1].length;
    if (m[1] === '{') return pairs[at] > at ? [at, pairs[at]] : null;
    const start = at + 2;
    const k = skipSpace(bare, start);
    if (bare[k] === '{') return pairs[k] > k ? [k, pairs[k]] : null;
    return [start, exprEnd(v, k).end];
  };
  for (let i = 0; i < bare.length; i++) {
    if (bare[i] !== '(' || !(pairs[i] > i) || v.kind[i] !== CODE) continue;
    const body = bodyFrom(pairs[i] + 1);
    if (!body) continue;
    const before = bare.slice(Math.max(0, i - 120), i);
    const word = /([A-Za-z_$][\w$]*)\s*(?:<[^<>()]*>)?\s*$/.exec(before);
    let name = null;
    if (word && !NOT_A_NAME.has(word[1])) name = word[1]; // function make( / a method make(
    else {
      // an anonymous function or arrow: the name it is assigned to (`make = `, `make: `)
      const head = word ? before.slice(0, word.index) : before;
      name = /([A-Za-z_$][\w$]*)\s*(?::[^=:;{}()]*)?(?:=|:)\s*(?:async\s*)?$/.exec(head)?.[1] ?? null;
      if (name && NOT_A_NAME.has(name)) name = null;
    }
    if (name) out.push({ name, params: paramNames(v, i, pairs[i]), body });
  }
  for (const m of bare.matchAll(/\b([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*=>/g)) {
    const body = bodyFrom(m.index + m[0].length - 2);
    if (body && !NOT_A_NAME.has(m[2])) out.push({ name: m[1], params: [m[2]], body });
  }
  return out;
}

/** Calls to the named functions in a file (never their definitions): [{ name, open, args: Array<[start, end)> }]. */
function callsTo(v: View, names: Array<string>) {
  if (!names.length) return [];
  const out: Array<{ name: string; open: number; args: Array<[number, number]> }> = [];
  for (const m of v.code.matchAll(new RegExp(`\\b(${names.map(escapeRe).join('|')})\\s*\\(`, 'g'))) {
    const open = m.index + m[0].length - 1;
    const close = v.pairs[open];
    if (v.kind[m.index] !== CODE || !(close > open) || BODY_AFTER_RE.test(v.bare.slice(close + 1, close + 200))) continue;
    out.push({ name: m[1], open, args: v.code.slice(open + 1, close).trim() ? topLevelEntries(v, open, close) : [] });
  }
  return out;
}

/** What names a control: a call of setVirtualButton or holdButton, or the toolkit's data-touch and data-action. */
type ControlKind = 'button' | 'touch' | 'action';
/** One place that names a control: the code [from, to) whose value is the name. */
interface ControlName { kind: ControlKind; v: View; from: number; to: number }

/** The toolkit's ui/touch.ts: it reads data-touch from whatever elements the game has, so it builds no control itself. */
const TOUCH_ROUTER_RE = /\bdataset\.touch\b(?!\s*=(?!=))/;
/** The game reads the directions in play. */
const STEERS_RE = /\.\s*axis\s*\(|\b(?:isDown|pressed)\s*\(\s*(["'])(?:left|right|up|down)\1/;
/** What input.onPointer() tells the game goes by the touches: they are the touch controls' alone. */
const NO_TOUCH_RE = /\bpointerType\s*(?:={2,3}\s*(["'])touch\1|!={1,2}\s*(["'])mouse\2)[^;{}]*\)\s*(?:\{\s*)?return\b/;
/** data-touch or data-action given in code: el.dataset.touch = …, setAttribute('data-touch', …), { 'data-touch': … }, data-touch="${…}". */
const GIVEN_ATTRIBUTE_RE = /\bdataset\s*(?:\.\s*|\[\s*["'])(touch|action)(?:["']\s*\])?\s*=(?!=)|(["'])data-(touch|action)\2\s*[,:]|(?<!\[)\bdata-(touch|action)\s*=\s*\\?["']?\$\{/g;
/** A `touch` or `action` of an object literal, written out or in short. */
const GIVEN_KEY_RE = /(?<=[{,]\s*)(touch|action)\b\s*(:|(?=[,}]))/g;

/**
 * Where a toolkit game names its touch controls and menu actions in code, besides markup: on an element, or as the
 * `touch` or `action` of a thing for menu.over(). The thing may be a row of a table that a loop hands over, so an
 * object that names one outright counts wherever it stands; one that takes the name from a variable counts beside what
 * menu.over() always gets (box, label, screen).
 */
function toolkitNames(files: Array<{ v: View }>): Array<ControlName> {
  const out: Array<ControlName> = [];
  const drawn = files.some(({ v }) => /\bmenu\s*\.\s*over\s*\(/.test(v.code));
  for (const { v } of files) {
    const add = (kind: string, from: number) => {
      const start = skipSpace(v.bare, from);
      out.push({ kind: kind as ControlKind, v, from: start, to: exprEnd(v, start).end });
    };
    for (const m of v.code.matchAll(GIVEN_ATTRIBUTE_RE)) add(m[1] ?? m[3] ?? m[4], m.index + m[0].length);
    for (const m of v.code.matchAll(GIVEN_KEY_RE)) {
      const group = v.kind[m.index] === CODE ? enclosingGroup(v, m.index) : null;
      if (!group || v.bare[group[0]] !== '{') continue;
      const from = m[2] ? m.index + m[0].length : m.index;
      const { end } = exprEnd(v, skipSpace(v.bare, from));
      const value = v.code.slice(from, end);
      const type = v.bare[end] === ';' || /(?<!\|)\|(?!\|)/.test(v.bare.slice(from, end)); // a member of a type, no value
      const beside = /\b(?:box|label|screen)\b/.test(v.code.slice(group[0], group[1]));
      if (!type && (beside || (/["']/.test(value) && (m[1] === 'touch' || drawn)))) add(m[1], from);
    }
  }
  return out;
}

/** The list a loop around index `at` runs through with the variable `name`: `for (const name of LIST)`, `LIST.map((name) => …)`. */
function loopList(v: View, name: string, at: number): [number, number] | null {
  const binds = new RegExp(`(?<![\\w$])${escapeRe(name)}(?![\\w$])`);
  let best: [number, number] | null = null;
  for (const m of v.bare.matchAll(/\bfor\s*\(\s*(?:const|let)\s+([^;()]*?)\s+of\s+/g)) {
    const close = v.pairs[v.bare.indexOf('(', m.index)];
    if (!(close > 0 && close < at) || !binds.test(m[1])) continue;
    // its body: up to the end of the first block or statement after the header
    let end = close + 1;
    while (end < v.bare.length && v.bare[end] !== ';' && v.bare[end] !== '}') end = v.pairs[end] > end ? v.pairs[end] + (v.bare[end] === '{' ? 0 : 1) : end + 1;
    if (at < end) best = [m.index + m[0].length, close];
  }
  for (const m of v.bare.matchAll(/\.\s*(?:map|flatMap|forEach)\s*\(\s*(\([^()]*\)(?:\s*:[^=;()]*)?|[\w$]+)\s*=>/g)) {
    if (m.index > at || !(v.pairs[v.bare.indexOf('(', m.index)] > at) || !binds.test(m[1]) || (best && best[0] > m.index)) continue;
    const last = v.bare[m.index - 1];
    best = [last === ']' || last === ')' ? v.pairs[m.index - 1] : m.index - /[\w$]*$/.exec(v.bare.slice(0, m.index))![0].length, m.index];
  }
  return best;
}

/**
 * Every name the given places can hold, followed back through the game's own code: a parameter to the calls of its
 * function (`make(cls, label, action)`, `thumb('action')`), a loop's variable to its list.
 */
function controlNames(files: Array<{ v: View }>, places: Array<ControlName>): Array<{ kind: ControlKind; v: View; name: string }> {
  const fns = new Map(files.map(({ v }) => [v, namedFunctions(v)]));
  const queue = [...places];
  const followed = new Set<string>();
  const out: Array<{ kind: ControlKind; v: View; name: string }> = [];
  for (const place of queue) {
    const { kind, v, from, to } = place;
    for (const name of namesIn(v, from, to)) out.push({ kind, v, name });
    const value = /^\s*([A-Za-z_$][\w$]*)(\s*\.\s*[\w$]+)?\s*(?:!|\bas\s+[\w$.]+)?\s*$/.exec(v.code.slice(from, to));
    if (!value) continue;
    // the innermost enclosing named function that takes this name as a parameter
    const owner = value[2] ? undefined : fns.get(v)!.filter((f) => f.body[0] < from && from < f.body[1] && f.params.includes(value[1])).sort((a, b) => b.body[0] - a.body[0])[0];
    if (owner) {
      const k = owner.params.indexOf(value[1]);
      const key = `${kind} ${k} ${owner.name}`;
      if (followed.has(key)) continue;
      followed.add(key);
      for (const file of files) for (const call of callsTo(file.v, [owner.name])) if (call.args[k]) queue.push({ kind, v: file.v, from: call.args[k][0], to: call.args[k][1] });
      continue;
    }
    const list = loopList(v, value[1], from);
    if (!list) continue;
    for (const name of namesIn(v, ...list)) out.push({ kind, v, name });
    // a list declared elsewhere, or the keys of a table: Object.entries(HANDS)
    const of = /^(Object\s*\.\s*(?:entries|keys)\s*\(\s*)?(?:this\s*\.\s*)?([A-Za-z_$][\w$]*)\s*\)?$/.exec(v.code.slice(...list).trim());
    const at = of && findDeclaration(files.map((f) => ({ rel: '', v: f.v })), new RegExp(`\\b${escapeRe(of[2])}\\b(?:\\s*:[^=;]*)?\\s*=\\s*[[{]`, 'g'));
    if (!at) continue;
    const names = of[1] ? topLevelEntries(at.v, at.open, at.close).map(([a, b]) => KEY_RE.exec(at.v.code.slice(a, b))).flatMap((m) => m?.[2] ?? m?.[3] ?? []) : namesIn(at.v, at.open, at.close);
    for (const name of names) out.push({ kind, v, name });
  }
  return out;
}

/** A DOM control's opening tag in markup or a template string, with the text right after it (its label). */
const CONTROL_TAG_RE = /<(button|input|a|div|span|li)\b([^<>]*)>([^<]{0,60})/gi;
/** An attribute and its value inside a tag (an escaped quote in a string allowed). */
const ATTR_RE = /([\w-]+)\s*=\s*\\?(["'])([^"'\\<>]*)\\?\2/g;
/** Attributes whose values name what a control does. */
const NAMING_ATTR_RE = /^(?:class|id|name|title|aria-label|data-[\w-]+)$/i;
/** A button the code makes: `const bell = el('button', 'gh-bell ui-interactive')`, `document.createElement('button')`. */
const MADE_BUTTON_RE = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*[\w$.]*\(\s*(['"])button\2\s*(?:,\s*(['"`])([^'"`]{0,120})\3)?/g;
/** A click or tap handler: `x.addEventListener('click', …)`, `x.onclick = …`. */
const CLICK_RE = /\.(?:addEventListener\(\s*(['"])(?:click|pointerdown|pointerup|touchstart|touchend)\1\s*,|on(?:click|pointerdown|pointerup|touchstart)\s*=)/g;
const CALL_NAME_RE = /\b([A-Za-z_$][\w$]*)\s*\(/g;
/** A control's label or name that offers a restart, and one that offers mute. */
const RESTART_WORDS_RE = /\b(?:restart|retry|play again|try again|replay)\b/i;
const MUTE_WORDS_RE = /\b(?:mute|muted|unmute|sound on|sound off)\b/i;
/** A control's words: lower-case, split at anything that is no letter or digit and at camelCase humps. */
const controlWords = (s: unknown) => String(s ?? '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 2);

/**
 * DOM controls as touch evidence: the values of naming attributes (class, id, aria-label, data-*) and the label of
 * each control tag, the name and class of each button the code makes, and the functions and quoted names a click or
 * tap handler calls. `data` holds every data-* value (data-hud="turnFwd" is a touch control for turnFwd); `offers` the
 * actions a control's label or name offers ('restart': Restart, Retry, Play again; 'mute': Mute, Sound on/off).
 */
function domControls(v: View) {
  const words = new Set<string>();
  const data = new Set<string>();
  const calls = new Set<string>();
  const offers = new Set<string>();
  const take = (text: string) => {
    for (const w of controlWords(text)) words.add(w);
    if (RESTART_WORDS_RE.test(text)) offers.add('restart');
    if (MUTE_WORDS_RE.test(text)) offers.add('mute');
  };
  for (const m of v.code.matchAll(CONTROL_TAG_RE)) {
    const button = /^button$/i.test(m[1]) || /\brole\s*=\s*\\?["']button\b/i.test(m[2]) || /\btype\s*=\s*\\?["'](?:checkbox|button)\b/i.test(m[2]);
    const attrs = [...m[2].matchAll(ATTR_RE)];
    for (const a of attrs) if (/^data-/i.test(a[1]) && /^[\w$-]+$/.test(a[3])) data.add(a[3]);
    if (!button) continue;
    for (const a of attrs) if (NAMING_ATTR_RE.test(a[1])) take(a[3]);
    take(m[3]);
  }
  for (const m of v.code.matchAll(MADE_BUTTON_RE)) {
    if (v.kind[m.index] !== CODE) continue;
    take(m[1]);
    if (m[4]) take(m[4]);
  }
  for (const m of v.code.matchAll(CLICK_RE)) {
    if (v.kind[m.index] !== CODE) continue;
    const group = m[0].includes('addEventListener') ? enclosingGroup(v, m.index + m[0].length, '(') : [m.index + m[0].length, Math.min(v.code.length, m.index + m[0].length + 300)];
    if (!group) continue;
    const handler = v.code.slice(m.index + m[0].length, group[1]);
    for (const c of handler.matchAll(CALL_NAME_RE)) if (!NOT_A_NAME.has(c[1])) calls.add(c[1]);
    for (const n of handler.matchAll(NAME_RE)) calls.add(n[2]);
  }
  return { words, data, calls, offers };
}

/**
 * What the game's code gives touch players: actions passed by name to setVirtualButton/holdButton or to the game's own
 * helper that forwards them there, `{ action, label }` touch-button entries, DOM controls with data-action="<name>" or
 * another data-* attribute naming the action, DOM buttons named after it or whose click handler calls it (domControls),
 * a toolkit game's elements and drawn things (toolkitNames), and whether a stick (setVirtualAxis, data-touch="stick")
 * or a d-pad (direction names next to a touch button call) moves. `offers`: the actions (restart, mute) a DOM control
 * offers, which pad players reach through that menu. In a toolkit game the calls of the toolkit's own files prove no
 * control, and `steered` says whether touch players can use its directions or need none: no code
 * of the game's own reads them, or it takes the touches itself (input.onPointer).
 */
function touchEvidence(files: Array<{ rel: string; v: View }>) {
  const named = new Set<string>();
  const words = new Set<string>();
  const calls = new Set<string>();
  const offers = new Set<string>();
  const router = files.some(({ v }) => TOUCH_ROUTER_RE.test(v.code));
  let stick = false;
  const touches = (name: string) => {
    if (name === 'stick') stick = true;
    named.add(DIRECTIONS.has(name) ? `dpad:${name}` : name);
  };
  const own = router ? files.filter(({ rel }) => !TOOLKIT_FILE_RE.test(rel)) : files;
  const buttonCalls = own.flatMap(({ v }) => callsTo(v, BUTTON_SINKS).flatMap((c) => c.args.map(([from, to]): ControlName => ({ kind: 'button', v, from, to }))));
  const buttonFiles = new Set(buttonCalls.map((c) => c.v));
  for (const { kind, v, name } of controlNames(files, [...buttonCalls, ...(router ? toolkitNames(files) : [])])) {
    if (kind === 'action') named.add(`dom:${name}`);
    else if (kind === 'touch') touches(name);
    else {
      named.add(name);
      buttonFiles.add(v);
    }
  }
  for (const { v } of files) {
    const dom = domControls(v);
    for (const n of dom.data) named.add(`dom:${n}`);
    for (const w of dom.words) words.add(w);
    for (const c of dom.calls) calls.add(c);
    for (const o of dom.offers) offers.add(o);
    for (const m of v.code.matchAll(/\baction\s*:\s*(['"])([\w$-]+)\1/g)) {
      if (v.kind[m.index] !== CODE) continue;
      const group = enclosingGroup(v, m.index, '{');
      if (group && /\blabel\s*:/.test(v.code.slice(group[0], group[1]))) named.add(m[2]);
    }
    for (const m of v.code.matchAll(/\bdata-action\s*=\s*\\?["']([\w-]+)\\?["']/g)) named.add(`dom:${m[1]}`);
    for (const m of v.code.matchAll(/(?<!\[)\bdata-touch\s*=\s*\\?["']([\w$-]+)\\?["']/g)) touches(m[1]);
    if (buttonFiles.has(v)) for (const n of namesIn(v, 0, v.code.length)) if (DIRECTIONS.has(n)) named.add(`dpad:${n}`);
  }
  if (own.some(({ v }) => callsTo(v, ['setVirtualAxis']).length)) stick = true;
  for (const n of named) if (n.startsWith('dom:') && (n === 'dom:restart' || n === 'dom:mute')) offers.add(n.slice(4));
  const has = (re: RegExp) => own.some(({ v }) => re.test(v.code));
  const steered = router && (!has(STEERS_RE) || (has(/\.\s*onPointer\s*\(/) && !has(NO_TOUCH_RE)));
  return { named, stick, words, calls, offers, steered };
}

/**
 * Does a DOM control give touch players this (non-direction) action: a data-* attribute naming it, a button named after
 * it (its class, id, label or variable: `gh-bell`, `bellBtn`), or a click handler that calls it (`restart()`,
 * `this.undo()`, `emit('undo')`)?
 */
function domTouches(touch: ReturnType<typeof touchEvidence>, name: string) {
  if (DIRECTIONS.has(name)) return false;
  const word = controlWords(name).join(' ');
  return touch.named.has(`dom:${name}`) || touch.calls.has(name) || (word.length >= 3 && !word.includes(' ') && touch.words.has(word));
}

/** A string-literal union type, `type Action = 'left' | 'right' | …`: naming an action there is not reading it. */
const NAME_UNION_RE = /\btype\s+[A-Za-z_$][\w$]*\s*(?:<[^<>]*>)?\s*=\s*\|?\s*(?:(['"])[\w$-]+\1\s*\|?\s*)+/g;

/**
 * The actions the game reads somewhere besides BINDINGS, PAD_BUTTONS and a string-literal union type (input.pressed('x'),
 * a switch case, a list of lane actions, a touch button…). An action named nowhere else does nothing on any device, as
 * the starters' spare action2 until a game uses it, so it needs no pad button or touch control.
 */
function readActions(files: Array<{ rel: string; v: View }>, names: Array<string>, declarations: Array<{ rel: string; open: number; close: number }>) {
  const skip = new Map(files.map(({ rel, v }): [string, Array<[number, number]>] => [rel, [...declarations.filter((d) => d.rel === rel).map((d): [number, number] => [d.open, d.close]), ...[...v.code.matchAll(NAME_UNION_RE)].map((m): [number, number] => [m.index, m.index + m[0].length])]]));
  const read = new Set();
  if (!names.length) return read;
  const re = new RegExp(`(?<![\\w$-])(${names.map(escapeRe).join('|')})(?![\\w$-])`, 'g');
  for (const { rel, v } of files) {
    const ranges = skip.get(rel)!;
    for (const m of v.code.matchAll(re)) if (!ranges.some(([a, b]) => m.index >= a && m.index <= b)) read.add(m[1]);
  }
  return read;
}

/**
 * input-coverage: every Action in BINDINGS (core/controls.ts or core/input.ts in the starters) that the game reads has a pad button in
 * PAD_BUTTONS and a touch control. Nothing to check when the game has no BINDINGS table. `allow` (pixelriver/project.json
 * ship.inputCoverage, { "<action>": "<why>" }) turns an action's findings into warnings that quote the reason: touch
 * read another way (taps on a lane or the play field), a dev-only key.
 * @param files the game's lexed source files
 */
function inputCoverageFindings(files: Array<{ rel: string; v: View }>, allow: Record<string, string> = {}): Array<LineFinding> {
  const bindings = findDeclaration(files, BINDINGS_RE);
  if (!bindings) return [];
  const { v } = bindings;
  const actions = [];
  for (const [a, b] of topLevelEntries(v, bindings.open, bindings.close)) {
    const entry = v.code.slice(a, b);
    const m = KEY_RE.exec(entry);
    // an action with no keys at all (`mute: []`) is bound to nothing: no device needs a control for it
    if (m && !/^\s*\[\s*\](?:\s*as\s+const)?\s*$/.test(v.bare.slice(a + m[0].length, b))) actions.push({ name: m[2] ?? m[3], line: lineOf(v.code, a + m[0].search(/\S/)) });
  }
  if (!actions.length) return [];
  const pad = findDeclaration(files, PAD_BUTTONS_RE);
  const read = readActions(files, actions.map((x) => x.name), [bindings, pad].filter(Boolean) as Array<NonNullable<typeof pad>>);
  const at = (line: number, message: string, name: string | null = null): LineFinding => {
    const why = name !== null && Object.hasOwn(allow, name) ? strOf(allow[name]) : null;
    if (why) return { rule: 'input-coverage', file: bindings.rel, line, message: `${message.split(': ')[0]} (allowed by pixelriver/project.json ship.inputCoverage.${name}: ${why}); check it on that device`, warning: true };
    return { rule: 'input-coverage', file: bindings.rel, line, message };
  };
  const optOut = (name: string) => `; when the game reads it another way, record how: pixelriver project set ship.inputCoverage.${name}="<how>"`;
  const out: Array<LineFinding> = [];
  if (!pad) {
    out.push(at(lineOf(v.code, bindings.open), `BINDINGS has ${countOf(actions.length, 'action')} but the game has no PAD_BUTTONS table, so pad players get none: map every action to a pad button (PAD_BUTTONS, beside BINDINGS in the starters)`));
  }
  const padNames = new Set(pad ? namesIn(pad.v, pad.open, pad.close) : []);
  const padStick = files.some(({ v: f }) => /\.axes\b/.test(f.code));
  const touch = touchEvidence(files);
  for (const { name, line } of actions) {
    if (!read.has(name)) continue;
    if (pad && !padNames.has(name) && !(DIRECTIONS.has(name) && padStick)) {
      const finding = at(line, `action "${name}" has keys in BINDINGS but no pad button in PAD_BUTTONS (${pad.rel}): map it to X/Y, a bumper or a trigger (never B, which is back on every menu)${optOut(name)}`, name);
      // restart and mute offered by a pause, end-screen or settings button: pad players reach it through that menu
      if (MENU_REACHED.has(name) && touch.offers.has(name) && !finding.warning) {
        out.push({ ...finding, message: `action "${name}" has keys in BINDINGS but no pad button in PAD_BUTTONS (${pad.rel}); a menu button offers it, which pad players reach through that menu: a pad button (X/Y, a bumper) is still quicker${optOut(name)}`, warning: true });
      } else out.push(finding);
    }
    const touched =
      MENU_ACTIONS.has(name) ||
      touch.named.has(name) ||
      (DOM_ACTIONS.has(name) && touch.named.has(`dom:${name}`)) ||
      domTouches(touch, name) ||
      (DIRECTIONS.has(name) && (touch.stick || touch.steered || touch.named.has(`dpad:${name}`)));
    if (!touched) {
      const how = DOM_ACTIONS.has(name) ? `an element or drawn thing with data-action="${name}", or ` : '';
      const what = DIRECTIONS.has(name) ? 'stick' : name;
      out.push(at(line, `action "${name}" has keys in BINDINGS but no touch control: give it ${how}a touch control (data-touch="${what}" on an element of the play screen; or touch: '${what}' in what a drawn thing gives menu.over; in an older starter a button of createTouchControls, ui/touch.ts), or call input.setVirtualButton('${name}', …) from the game's own touch control${optOut(name)}`, name));
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------- player-facing strings

/** Calls whose string arguments never reach the screen, at any depth: console.*, new …Error(…), assert-like calls. */
const UNSHOWN_CALL_RE = /(?:\bconsole\s*(?:\?\.|\.)\s*[\w$]+|\bnew\s+[\w$.]*Error|(?<![\w$.])(?:assert(?:\s*\.\s*[\w$]+)?|invariant|expect))$/;
/** Calls whose own arguments are selectors, class names, ids, event names, storage keys, needles or format patterns. */
const NAMING_CALL_RE = /(?:\bquerySelector(?:All)?|\bgetElementById|\bgetElementsByClassName|\bgetElementsByTagName|\bclosest|\bmatches|\bclassList\s*(?:\?\.|\.)\s*[\w$]+|\bcreateElement(?:NS)?|\b(?:add|remove)EventListener|\bgetContext|\b(?:get|has|remove|toggle)Attribute|\bgetItem|\bremoveItem|\bgetPropertyValue|\bsplit|\bindexOf|\bincludes|\bstartsWith|\bendsWith|[\w$]*[fF]ormat)$/;
/** Calls whose first argument alone is a name or a pattern (the second is a value a player may read). */
const NAMING_FIRST_ARG_RE = /(?:\bsetAttribute|\bsetItem|\bsetProperty|\breplace(?:All)?)$/;
/** Packages that fill {{name}} in a string at runtime. */
const BRACE_TEMPLATE_IMPORT_RE = /\bfrom\s*(['"])(?:i18next|react-i18next|vue-i18n|vue|mustache|handlebars|petite-vue|alpinejs|@angular\/core)\1/;
/** A whole placeholder, as a line of text holds it. */
const WHOLE_PLACEHOLDER_RE = /\{\{\s*[\w.]+\s*\}\}/g;
/** "{{" as a string or a regex writes it: bare, or each brace behind one or two backslashes. */
const OPEN_BRACES_RE = /\\{0,2}\{\\{0,2}\{/;
/** Third-party code by its place or its name: a vendor folder, a .js file of a lib folder, a minified file. */
const THIRD_PARTY_PATH_RE = /(?:^|\/)(?:vendor|third_party)\/|(?:^|\/)libs?\/.*\.[cm]?js$|\.min\.[cm]?js$/i;
/** A line this long is a bundler's output, not code someone wrote. */
const BUNDLE_LINE_CHARS = 100_000;

/** Is the file third-party code: by its path, or a bundle (one line over BUNDLE_LINE_CHARS)? */
function isThirdParty(rel: string, raw: string) {
  if (THIRD_PARTY_PATH_RE.test(rel)) return true;
  for (let from = 0; from < raw.length; ) {
    const end = raw.indexOf('\n', from);
    if ((end < 0 ? raw.length : end) - from > BUNDLE_LINE_CHARS) return true;
    if (end < 0) break;
    from = end + 1;
  }
  return false;
}

/**
 * Does the file fill {{name}} itself at runtime: one of its string, template or regex literals holds "{{" that is not
 * a whole placeholder (the pattern of a replace or a RegExp, the needle of an indexOf, a delimiter constant), or it
 * imports a templating package?
 */
function fillsBraces(view: View) {
  if (BRACE_TEMPLATE_IMPORT_RE.test(view.code)) return true;
  const { strings, regexes } = literalsOf(view);
  return regexes.some((r) => OPEN_BRACES_RE.test(r.text)) || strings.some((s) => s.text.includes('{') && OPEN_BRACES_RE.test(s.text.replace(WHOLE_PLACEHOLDER_RE, '')));
}

/** The index of the backtick that opens the template whose `${…}` closes at `closeBrace`, or -1. */
function templateOpen(view: View, closeBrace: number) {
  const { raw, kind, pairs } = view;
  let k = closeBrace;
  for (let guard = 0; guard < 10_000; guard++) {
    const open = pairs[k];
    if (!(open > 0) || raw[open - 1] !== '$') return -1;
    let p = open - 2;
    if (p >= 0 && kind[p] === LITERAL) {
      while (p > 0 && kind[p - 1] === LITERAL) p -= 1;
      p -= 1;
    }
    if (p < 0) return -1;
    if (raw[p] === '`') return p;
    if (raw[p] !== '}') return -1;
    k = p;
  }
  return -1;
}

/**
 * The string literals and template literals of a file's scripts, and its regex literals: `open` and `close` are the
 * indexes of the quotes (close -1: not closed), `text` what is between them with EXPR for each `${…}` of a template,
 * and `at[i]` the index in the file of text[i].
 */
function literalsOf(view: View): Literals {
  if (view.literals) return view.literals;
  const { raw, kind, pairs } = view;
  const strings = [];
  const regexes = [];
  const templates = new Set();
  const runEnd = (i: number) => {
    let e = i;
    while (e < raw.length && kind[e] === LITERAL) e += 1;
    return e;
  };
  for (let i = 1; i < raw.length; i++) {
    if (kind[i] !== LITERAL || kind[i - 1] !== CODE) continue;
    const q = raw[i - 1];
    if (q === "'" || q === '"') {
      const e = runEnd(i);
      strings.push({ open: i - 1, close: raw[e] === q ? e : -1, text: raw.slice(i, e), at: Array.from({ length: e - i }, (_, k) => i + k) });
      i = e;
    } else if (q === '/') {
      const e = runEnd(i);
      regexes.push({ open: i - 1, text: raw.slice(i, e) });
      i = e;
    } else if (q === '`' || q === '}') {
      const open = q === '`' ? i - 1 : templateOpen(view, i - 1);
      if (open < 0 || templates.has(open)) continue;
      templates.add(open);
      let text = '';
      const at = [];
      let close = -1;
      for (let j = open + 1; j < raw.length; ) {
        const e = runEnd(j);
        text += raw.slice(j, e);
        for (let k = j; k < e; k++) at.push(k);
        if (raw[e] === '`') {
          close = e;
          break;
        }
        if (raw[e] !== '$' || raw[e + 1] !== '{' || !(pairs[e + 1] > e)) break;
        text += EXPR;
        for (let k = 0; k < EXPR.length; k++) at.push(e);
        j = pairs[e + 1] + 1;
      }
      strings.push({ open, close, text, at });
    }
  }
  view.literals = { strings, regexes };
  return view.literals;
}

/** A string's text as the program holds it (\n, \t, \', \", \\, \xNN and \uNNNN read), with the file index of each character. */
function cooked({ text, at }: { text: string; at: Array<number> }) {
  if (!text.includes('\\')) return { text, at };
  let out = '';
  const map = [];
  const SIMPLE: Record<string, string> = { n: '\n', t: '\t', r: '\r', 0: '\0' };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c !== '\\' || i + 1 >= text.length) {
      out += c;
      map.push(at[i]);
      continue;
    }
    const d = text[i + 1];
    const hex = d === 'x' ? /^[0-9a-f]{2}/i.exec(text.slice(i + 2, i + 4)) : d === 'u' ? /^[0-9a-f]{4}/i.exec(text.slice(i + 2, i + 6)) : null;
    if (hex) {
      out += String.fromCharCode(parseInt(hex[0], 16));
      map.push(at[i]);
      i += 1 + hex[0].length;
    } else {
      // a backslash before a line break joins the lines: nothing is added
      if (d !== '\n') {
        out += SIMPLE[d] ?? d;
        map.push(at[i]);
      }
      i += 1;
    }
  }
  return { text: out, at: map };
}

/** For each index of `positions` (ascending): the open brackets around it, outermost first (the innermost six). */
function bracketsAround(view: View, positions: Array<number>) {
  const { bare, pairs } = view;
  const out = new Map();
  const stack = [];
  let p = 0;
  for (let i = 0; i < bare.length && p < positions.length; i++) {
    while (stack.length && pairs[stack[stack.length - 1]] < i) stack.pop();
    if (i === positions[p]) {
      out.set(i, stack.slice(-6));
      p += 1;
    }
    const c = bare[i];
    if ((c === '(' || c === '[' || c === '{') && pairs[i] > i) stack.push(i);
  }
  return out;
}

/**
 * Why a string literal never reaches the screen, or null when it may: an import path, an object key, a case label, a
 * member name, a compared value, a union type member, a class name or id, a thrown text, or an argument of a call
 * that logs, throws, asserts or takes a selector, an event name, a storage key, a needle or a format pattern.
 */
function unshownString(view: View, s: { open: number; close: number; text: string }, around: Map<number, Array<number>>): { why: string } | null {
  const { bare } = view;
  const before = bare.slice(Math.max(0, s.open - 60), s.open);
  const after = s.close < 0 ? '' : bare.slice(s.close + 1, s.close + 16);
  if (/(?:\bfrom|\bimport|\bimport\s*\(|\brequire\s*\()\s*$/.test(before)) return { why: 'import' };
  if (/^\s*:(?!:)/.test(after) && /[{,]\s*$/.test(before)) return { why: 'key' };
  // an enum-like table, `TODO: 'TODO'`: the value is the key again, a name the code compares
  const named = /(?:^|[{,\s])(['"]?)([\w$-]+)\1\s*:\s*$/.exec(view.code.slice(Math.max(0, s.open - 60), s.open));
  if (named && named[2] === s.text) return { why: 'enum' };
  if (/\bcase\s*$/.test(before)) return { why: 'case' };
  const owner = /([\w$]+|[)\]])\s*(?:\?\.)?\[\s*$/.exec(before);
  if (owner && !BEFORE_EXPR_WORDS.has(owner[1]) && /^\s*\]/.test(after)) return { why: 'member' };
  if (/(?:[!=]==?|\btypeof)\s*$/.test(before) || /^\s*(?:[!=]==?|in\b)/.test(after)) return { why: 'compared' };
  if (/(?<![|&])[|&]\s*$/.test(before) || /^\s*[|&](?![|&])/.test(after)) return { why: 'type' };
  if (/(?:\.\s*(?:className|id)\s*\+?=|\bthrow)\s*$/.test(before)) return { why: 'name' };
  const chain = around.get(s.open) ?? [];
  let innermost = true;
  for (let k = chain.length - 1; k >= 0; k--) {
    const o = chain[k];
    if (bare[o] === '{') break;
    if (bare[o] === '(') {
      const callee = bare.slice(Math.max(0, o - 60), o).trimEnd();
      if (UNSHOWN_CALL_RE.test(callee)) return { why: 'call' };
      if (innermost) {
        const first = !topLevel(bare.slice(o + 1, s.open)).includes(',');
        if (NAMING_CALL_RE.test(callee) || (first && NAMING_FIRST_ARG_RE.test(callee))) return { why: 'call' };
      }
    }
    innermost = false;
  }
  return null;
}

/**
 * The strings of a game source file that a player may read (outside DEV code), ready for the words lint.
 * @param ranges the file's DEV ranges
 */
function playerStrings(view: View, ranges: Array<[number, number]>): Array<{ file: string; text: string; lineAt: (offset: number) => number }> {
  const { strings } = literalsOf(view);
  const around = bracketsAround(view, strings.map((s) => s.open).sort((a, b) => a - b));
  const out: ReturnType<typeof playerStrings> = [];
  for (const s of strings) {
    if (inRanges(ranges, s.open) || unshownString(view, s, around)) continue;
    const c = cooked(s);
    out.push({ file: view.rel, text: c.text, lineAt: (offset) => lineOf(view.raw, c.at[Math.min(offset, c.at.length - 1)] ?? s.open) });
  }
  return out;
}

/** JSON files under 2 MB are read as content data. */
const JSON_MAX_BYTES = 2 * 1024 * 1024;
/** JSON that ships with third-party code. */
const THIRD_PARTY_JSON_RE = /(?:^|\/)(?:vendor|third_party)\//i;
/** JSON that configures a tool, not the game. */
const NOT_CONTENT_JSON_RE = /(?:^|\/)(?:package(?:-lock)?|tsconfig[\w.-]*|jsconfig|\.eslintrc|kit)\.json$/i;

/** The string values of the JSON files under src/ and public/ (tool configs, test folders and vendor folders left out), and the files over 2 MB. */
function jsonContentStrings(projectRoot: string) {
  const strings: Array<{ file: string; text: string; lineAt: () => number }> = [];
  const tooBig = [];
  for (const dir of ['src', 'public']) {
    const found: Array<string> = [];
    walk(path.join(projectRoot, dir), '', /\.json$/i, found, []);
    for (const child of found) {
      const rel = `${dir}/${child}`;
      if (NOT_CONTENT_JSON_RE.test(rel) || THIRD_PARTY_JSON_RE.test(rel) || rel.split('/').some((seg) => SKIP_DIRS.has(seg))) continue;
      const abs = path.join(projectRoot, ...rel.split('/'));
      let raw;
      try {
        if (lstatSync(abs).size > JSON_MAX_BYTES) {
          tooBig.push(rel);
          continue;
        }
        raw = readFileSync(abs, 'utf8');
      } catch {
        continue; // gone since the listing
      }
      for (const v of jsonStringValues(raw)) strings.push({ file: rel, text: v.text, lineAt: () => lineOf(raw, v.index) });
    }
  }
  return { strings, tooBig };
}

/** `title: '…'` inside the `GAME` constant of the starters' constants file. */
const GAME_CONST_RE = /\bconst\s+GAME\b[^=;]*=\s*\{/;
const TITLE_PROP_RE = /(?<![\w$.])title\s*:\s*(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/;

/**
 * The game's title and where it is written: GAME.title in src/core/constants.ts (or .js), else pixelriver/project.json
 * `title`, else index.html's <title>. Null when none of them holds one.
 */
function gameTitle(view: (rel: string) => View | null, project: Record<string, unknown> | null): { title: string; file: string; line: number } | null {
  for (const rel of ['src/core/constants.ts', 'src/core/constants.js']) {
    const v = view(rel);
    const decl = v && GAME_CONST_RE.exec(v.code);
    if (!decl) continue;
    const open = decl.index + decl[0].length - 1;
    const close = v.pairs[open] > open ? v.pairs[open] : v.code.length;
    const m = TITLE_PROP_RE.exec(v.code.slice(open, close));
    if (m) return { title: m[2], file: rel, line: lineOf(v.code, open + m.index) };
  }
  if (strOf(project?.title)) return { title: strOf(project!.title)!, file: 'pixelriver/project.json', line: 0 };
  const page = view('index.html');
  const m = page && /<title\b[^>]*>([^<]*)<\/title\s*>/i.exec(page.raw);
  return m && m[1].trim() ? { title: m[1].trim(), file: 'index.html', line: lineOf(page.raw, m.index) } : null;
}

// ------------------------------------------------------------------------------------------------- automation branches

// Idea adapted from tasteskill (MIT) by Leonxlnx.
const AUTOMATION_WHY = 'the game a player gets must be the game the checks drive (pixelriver-verify references/playtest.md §9)';
const NAVIGATOR = String.raw`\bnavigator(?:${ACCESS})`;
/** navigator.webdriver in any spelling, and `{ webdriver } = navigator`. */
const WEBDRIVER_RE = new RegExp([String.raw`${NAVIGATOR}webdriver\b`, String.raw`\{[^{}]*\bwebdriver\b[^{}]*\}\s*=\s*(?:${GLOBAL}\s*(?:\?\.|\.)\s*)?navigator\b`].join('|'), 'g');
const USER_AGENT_RE = new RegExp(String.raw`${NAVIGATOR}userAgent(?:Data)?\b|\buserAgentData\b`);
/** Names of automated browsers and their drivers, as a user-agent test names them. */
const AUTOMATED_BROWSER_RE = /Headless|HeadlessChrome|Playwright|Puppeteer|PhantomJS|Selenium/;
/** Names of software WebGL renderers, as a renderer-string test names them. */
const SOFTWARE_RENDERER_RE = /SwiftShader|llvmpipe|Software|ANGLE \(.*(?:SwiftShader|Basic Render)/;
const RENDERER_READ_RE = /\bUNMASKED_RENDERER_WEBGL\b|\bgetParameter\s*\(/;
/** A value named after the renderer that the literal is tested against: `rendererName.includes(`, `gpuRenderer ===`, `.test(renderer)`. */
const RENDERER_TESTED_BEFORE_RE = /renderer[\w$.?[\]()]*\s*(?:(?:\?\.|\.)\s*(?:includes|indexOf|startsWith|match|search)\s*\(|[!=]==?)\s*$/i;
const RENDERER_TESTED_AFTER_RE = /^[a-z]*\s*\.\s*test\s*\([^)]*renderer/i;
/** `const name = …` whose value reads the user agent, or the WebGL renderer string. */
const VALUE_NAME = String.raw`\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;]*?)?=(?![=>])[^;\n]*?`;
const USER_AGENT_NAME_RE = new RegExp(String.raw`${VALUE_NAME}(?:${NAVIGATOR}userAgent(?:Data)?\b)`, 'g');
const RENDERER_VALUE_NAME_RE = new RegExp(String.raw`${VALUE_NAME}(?:\bUNMASKED_RENDERER_WEBGL\b|\bgetParameter\s*\()`, 'g');
/** A read of the kit's page global (never an assignment), and a call that asks the kit whether it is on. */
const KIT_GLOBAL_RE = new RegExp(
  [
    String.raw`\b(?:window|globalThis|self)(?:${ACCESS})__(?:playtest|pixelriver)\b${NOT_SET}`,
    String.raw`(['"\`])__(?:playtest|pixelriver)\1\s+in\s+(?:window|globalThis|self)\b`,
    String.raw`\btypeof\s+__(?:playtest|pixelriver)\b`,
    String.raw`(?<![\w$.])kitClock\s*\(`,
  ].join('|'),
  'g',
);

/** The statement around index i: from the `;`, `{` or `}` before it to the one after it (at most 600 characters each way). */
function statementAround(view: View, i: number) {
  const { bare } = view;
  let s = i;
  while (s > 0 && i - s < 600 && !/[;{}]/.test(bare[s - 1])) s -= 1;
  let e = i;
  while (e < bare.length && e - i < 600 && !/[;{}]/.test(bare[e])) e += 1;
  return [s, e];
}

/** The whole word of `text` that index i is in ("HeadlessChrome" for a hit on "Headless"). */
const wordAt = (text: string, i: number) => /\w*$/.exec(text.slice(0, i))![0] + /^\w*/.exec(text.slice(i))![0];
const namedIn = (code: string, names: Array<string>) => names.some((n) => new RegExp(String.raw`(?<![\w$.])${escapeRe(n)}(?![\w$])`).test(code));

/**
 * automation-branch: where a game source file, outside DEV code, reads whether it is being driven: navigator.webdriver,
 * a user-agent test for an automated browser, a renderer-string test for a software renderer, the kit's global, or
 * the kit's kitClock(). `rendererFallback` (ship.rendererFallback, "<why>") rewords a renderer-string hit.
 * @param ranges the file's DEV ranges
 */
function automationFindings(view: View, ranges: Array<[number, number]>, rendererFallback: string | null = null): Array<{ rule: string; file: string; line: number; message: string }> {
  const out: Array<{ rule: string; file: string; line: number; message: string }> = [];
  const seen = new Set<string>();
  const add = (index: number, kind: string, message: string) => {
    const line = lineOf(view.raw, index);
    if (seen.has(`${kind}:${line}`)) return;
    seen.add(`${kind}:${line}`);
    out.push({ rule: 'automation-branch', file: view.rel, line, message });
  };
  const live = (i: number) => runsAsCode(view, i) && !inRanges(ranges, i);
  for (const m of view.code.matchAll(WEBDRIVER_RE)) {
    if (live(m.index)) add(m.index, 'webdriver', `reads navigator.webdriver (${excerpt(m[0])}): ${AUTOMATION_WHY}; delete the branch`);
  }
  for (const m of view.code.matchAll(KIT_GLOBAL_RE)) {
    if (!live(m.index)) continue;
    if (/^kitClock/.test(m[0])) {
      if (/\bfunction\s*\*?\s*$/.test(view.code.slice(Math.max(0, m.index - 20), m.index))) continue; // its definition
      add(m.index, 'kit', `asks the kit whether it is on (kitClock() is null in a production build): ${AUTOMATION_WHY}; a loop binding that only hands the kit the clock is fine, a branch in gameplay, timing, audio or effects is not`);
    } else {
      add(m.index, 'kit', `reads the kit's global (${excerpt(m[0])}): ${AUTOMATION_WHY}; declare state and actions with definePlaytest() and keep a dev hook inside if (import.meta.env.DEV) { … }`);
    }
  }
  const { strings, regexes } = literalsOf(view);
  const uaNames = [...view.code.matchAll(USER_AGENT_NAME_RE)].map((m) => m[1]);
  const rendererNames = [...view.code.matchAll(RENDERER_VALUE_NAME_RE)].map((m) => m[1]);
  for (const lit of [...strings, ...regexes]) {
    if (!live(lit.open)) continue;
    const ua = AUTOMATED_BROWSER_RE.exec(lit.text);
    const soft = SOFTWARE_RENDERER_RE.exec(lit.text);
    if (!ua && !soft) continue;
    const [a, b] = statementAround(view, lit.open);
    const code = view.bare.slice(a, b);
    // the literal's own closing quote or slash, then what it is tested against
    const end = lit.open + 1 + (lit.at ? (lit.close < 0 ? lit.text.length : lit.close - lit.open - 1) : lit.text.length);
    const tested = RENDERER_TESTED_BEFORE_RE.test(view.bare.slice(Math.max(0, lit.open - 80), lit.open)) || RENDERER_TESTED_AFTER_RE.test(view.bare.slice(end + 1, end + 120));
    if (ua && (USER_AGENT_RE.test(view.code.slice(a, b)) || namedIn(code, uaNames))) {
      add(lit.open, 'ua', `tests the user agent for an automated browser ("${wordAt(lit.text, ua.index)}"): ${AUTOMATION_WHY}; delete the branch`);
    } else if (soft && (RENDERER_READ_RE.test(code) || namedIn(code, rendererNames) || tested)) {
      if (rendererFallback) add(lit.open, 'renderer', `renderer fallback recorded (pixelriver/project.json ship.rendererFallback: ${rendererFallback}): check the production capture at full quality`);
      else add(lit.open, 'renderer', `tests the WebGL renderer string ("${soft[0]}"): ${AUTOMATION_WHY}; choose quality from something measured (frame time, device memory), or, when the read only lowers a quality setting, record why: pixelriver project set ship.rendererFallback="<why>"`);
    }
  }
  return out.sort((x, y) => x.line - y.line);
}

/**
 * kit-edited: the playtest kit files (by name, in a folder whose kit.json `pixelriver kit add` wrote) whose content is
 * neither this version's nor the one kit.json recorded.
 * @param files project-relative source files
 */
function kitEditedFindings(root: string, files: string[], view: (rel: string) => View | null): Array<{ rule: string; file: string; message: string }> {
  const out: Array<{ rule: string; file: string; message: string }> = [];
  const manifests = new Map();
  for (const rel of files) {
    const base = rel.split('/').pop()!;
    if (!KIT_HASHES.has(base) || !view(rel)) continue;
    const dir = path.posix.dirname(rel);
    if (!manifests.has(dir)) {
      let manifest = null;
      try {
        manifest = JSON.parse(readFileSync(path.join(root, ...dir.split('/'), KIT_MANIFEST), 'utf8').replace(/^\uFEFF/, ''));
      } catch {
        manifest = null;
      }
      manifests.set(dir, manifest?.kit === 'playtest-kit' && manifest.files && typeof manifest.files === 'object' ? manifest.files : null);
    }
    const recorded = manifests.get(dir)?.[base];
    if (typeof recorded !== 'string') continue;
    const h = hashText(view(rel)!.raw);
    if (h === recorded || h === KIT_HASHES.get(base)) continue;
    out.push({ rule: 'kit-edited', file: rel, message: `differs from what pixelriver kit add wrote (${dir}/${KIT_MANIFEST}): restore it with ${kitAddCommand(dir)} --force, fix the game, and record the cause (pixelriver wiki learn … --pixelriver when the kit is at fault)` });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------- waivers

/** More counted waivers than this adds the waiver-cap warning. */
export const WAIVER_CAP = 5;

/**
 * Every active ship.* waiver of pixelriver/project.json with its reason, and how many count toward the cap: the ones
 * that silence an error. ship.urlParams, ship.urlDependency, ship.templateColors and ship.credit count one each, all
 * ship.inputCoverage.* keys together one, and a ship.words waiver one when it answered an error in this run.
 * ship.rendererFallback and ship.weight are listed only.
 */
export function shipWaivers(project: Record<string, any> | null, wordWaivers: Array<{ key: string; target: string; why: string; used: number; errors?: number }> = []): { counted: number; list: Array<{ key: string; reason: string; counted: boolean; note?: string }> } {
  const ship = project?.ship && typeof project.ship === 'object' ? project.ship : {};
  const list: Array<{ key: string; reason: string; counted: boolean; note?: string }> = [];
  let counted = 0;
  for (const key of ['urlParams', 'urlDependency', 'templateColors', 'credit']) {
    const reason = strOf(ship[key]);
    if (!reason) continue;
    // ship.credit waives nothing: it records a license exception the owner gave (section 5(b) or written terms)
    list.push({ key: `ship.${key}`, reason, counted: true, ...(key === 'credit' ? { note: "a recorded license exception, in the owner's words" } : {}) });
    counted += 1;
  }
  const inputs = ship.inputCoverage && typeof ship.inputCoverage === 'object' && !Array.isArray(ship.inputCoverage) ? Object.entries(ship.inputCoverage).filter(([, v]) => strOf(v)) : [];
  for (const [action, how] of inputs) {
    const reason = strOf(how); // every entry has one: inputs keeps only those
    if (reason) list.push({ key: `ship.inputCoverage.${action}`, reason, counted: true, ...(inputs.length > 1 ? { note: 'all ship.inputCoverage keys count as one' } : {}) });
  }
  if (inputs.length) counted += 1;
  for (const w of wordWaivers) {
    const answersError = (w.errors ?? 0) > 0;
    list.push({ key: w.key, reason: `${w.target}: ${w.why}`, counted: answersError, ...(w.used ? {} : { note: 'matched nothing in this run: remove it' }) });
    if (answersError) counted += 1;
  }
  for (const key of ['rendererFallback', 'weight']) {
    const reason = strOf(ship[key]);
    if (reason) list.push({ key: `ship.${key}`, reason, counted: false });
  }
  return { counted, list };
}

/**
 * The waiver list as text: `waivers: <n> counted[, <m> listed only]`, then one indented line per waiver with its
 * reason and whether it counts. No line when there is no waiver.
 */
export function waiverLines(waivers: { counted: number; list: Array<{ key: string; reason: string; counted: boolean; note?: string }> } | null | undefined): string[] {
  if (!waivers?.list.length) return [];
  const listed = waivers.list.length - waivers.list.filter((w) => w.counted).length;
  return [
    `waivers: ${waivers.counted} counted${listed ? `, ${listed} listed only` : ''}`,
    ...waivers.list.map((w) => `  ${w.key}: ${w.reason} (${w.counted ? 'counted' : 'listed, not counted'}${w.note ? `; ${w.note}` : ''})`),
  ];
}

/** The credit line of a ship check's text: where the build shows the PixelRiver credit, or that it does not. */
function creditLine(r: ReturnType<typeof shipCheck>): string | null {
  if (!r.distFound || !r.scanned.dist) return null;
  const files = r.credit.brandFiles.length ? `; official brand files: ${r.credit.brandFiles.slice(0, 3).join(', ')}${r.credit.brandFiles.length > 3 ? ', …' : ''}` : '';
  const shown = r.credit.shown;
  return shown
    ? `credit: shown (${shown.form === 'words' ? 'the words' : shown.form === 'label' ? 'an alt, aria-label or title' : 'the badge'} in ${shown.file}; this check reads the build's files, and the done audit's credits screenshot is the proof)${files}`
    : `credit: not shown in the build (credit-missing, ${r.credit.gate === 'error' ? 'an error at the final ship gate' : 'a warning until the final ship gate'})${files}`;
}

/** The text form of a ship check. */
export function renderShipCheck(r: ReturnType<typeof shipCheck>) {
  const lines = [`ship check: ${r.ok ? 'clean' : 'NOT clean'}: ${countOf(r.errors.length, 'error')}, ${countOf(r.warnings.length, 'warning')}; ${countOf(r.scanned.dist, 'build file')}, ${countOf(r.scanned.src, 'source file')} searched`];
  if (r.entries?.length || r.devOnly?.length) {
    lines.push(`source: ${r.entries?.length ? `index.html loads ${r.entries.slice(0, 4).join(', ')}` : 'no index.html script'}${r.devOnly?.length ? `; dev-only (imported only in DEV code): ${r.devOnly.slice(0, 4).join(', ')}${r.devOnly.length > 4 ? ', …' : ''}` : ''}`);
  }
  for (const e of r.errors.slice(0, 60)) lines.push(`ERROR ${e.file}${e.line ? `:${e.line}` : ''} [${e.rule}] ${e.message}`);
  if (r.errors.length > 60) lines.push(`ERROR … and ${r.errors.length - 60} more (--json lists every one)`);
  for (const w of r.warnings.slice(0, 40)) lines.push(`warn  ${w.file}${w.line ? `:${w.line}` : ''} [${w.rule}] ${w.message}`);
  if (r.warnings.length > 40) lines.push(`warn  … and ${r.warnings.length - 40} more (--json lists every one)`);
  if (r.skipped.length) lines.push(`not searched (over 20 MB): ${r.skipped.slice(0, 10).join(', ')}`);
  for (const n of r.notes ?? []) lines.push(`note  ${n}`);
  if (r.weight) lines.push(r.weight.line);
  const credit = r.credit ? creditLine(r) : null;
  if (credit) lines.push(credit);
  lines.push(...waiverLines(r.waivers));
  lines.push('Also run pixelriver scan (no key in the build) and pixelriver services licenses before shipping.');
  return lines.join('\n');
}
