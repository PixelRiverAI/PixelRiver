// `pixelriver editor knobs <file>`: the migration for a game whose tuning lives in a module of plain constants. Each
// top-level `export const NAME = <number, boolean or string literal>` becomes `export let NAME = <the same literal>`,
// and one defineKnobs block at the end of the module declares them as live knobs whose onChange sets the binding. ES
// module bindings are live, so every import site (`import { NAME }`, `import * as K`) reads the value the playtest
// window's Tune tab sets, with no change of its own. A file sink keeps what the owner keeps (a JSON file beside the
// module), and the saved values are laid over the bindings at the next start, in dev and production.
//
// A static rewrite of one file: a dry run by default (the plan and a short preview), `--write` applies it. Only the
// module and its JSON file are ever written. A literal the playtest kit would start at another value (an uppercase hex
// colour it lowercases, text past its limit) stays a constant, so the game starts with the same values. What copies a
// value once at load (a module-level const built from one of the names, a class field initialiser), in the module or
// in a file that imports it directly or through re-exports, is reported: it would keep the old value, so it should read
// the name where it is used.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { EDITOR_LIMITS, EditorCore, checkFilePath } from '../../kit/editor-core.js';
import { editorSurface, tokens } from './editor-surface.mts';
import { BABYLON_LITE_NA, installedKit, isBabylonLiteGame } from './kit.mts';
import { commentsBlanked } from './lint-drift.mts';
import { CliError, count } from './output.mts';
import { isInsideRel, toPosix } from './paths.mts';
import { findProjectRoot } from './project.mts';

/** A literal the codemod converts: its kind, its text as written and the type its binding keeps. */
type Literal = { kind: 'number' | 'boolean' | 'string'; text: string };
/** One token of code (editor-surface.mts tokens): an identifier, a string or template, a number, or punctuation. */
type Tok = ReturnType<typeof tokens>[number];

/** A constant turned into a knob: where it was, where its default lives after the rewrite, its group and limits. */
export type KnobConst = {
  name: string;
  /** Its line in the module as it is now (1-based). */
  line: number;
  /** Its line once the rewrite is written (the knob's `source`). */
  newLine: number;
  kind: Literal['kind'];
  literal: string;
  /** The binding's type: number, boolean or string (or the annotation it had, one of those). */
  type: string;
  /** The group key (from the section comment above it), or null at the top of the set. */
  group: string | null;
  hint: string | null;
  /** Slider limits guessed from the literal (numbers only). */
  limits: { min: number; max: number; step: number } | null;
};
/** A top-level `export const` left as it was, and why. */
export type KeptConst = { name: string; line: number; reason: string };
/** A read that copies a converted value once (at load, or once per instance). */
export type ReadOnce = { file: string; line: number; names: string[]; what: 'module' | 'field' };
/** An import or re-export that may reach the module through a specifier the check does not resolve (a path alias). */
export type NotFollowed = { file: string; line: number; spec: string };
/** A section of the module: its group key, the label from its comment and how many knobs it holds. */
export type KnobGroup = { key: string; label: string; knobs: number };

export type KnobsPlan = {
  root: string;
  /** The module, project-relative with forward slashes. */
  file: string;
  set: string;
  label: string;
  kit: string;
  /** The saved file: project-relative, whether it exists, and the module's import of it. */
  saved: { path: string; exists: boolean; import: string };
  converted: KnobConst[];
  kept: KeptConst[];
  groups: KnobGroup[];
  readOnce: ReadOnce[];
  /** The imports the read-once check could not follow (a read once through one is not in readOnce). */
  notFollowed: NotFollowed[];
  warnings: string[];
  /** The lines the rewrite adds at the top (the two imports). */
  imports: string[];
  /** The defineKnobs block and the lines that lay the saved values over the bindings. */
  block: string[];
  /** The module's text after the rewrite. */
  text: string;
  /** Where the imports go (a line index of the module now) and how many lines go in there. */
  shift: { at: number; added: number };
  written: boolean;
};

/** A top-level `export const NAME [: T] = <value>` on one line (comments already blanked). */
const EXPORT_CONST_RE = /^(\s*)export(\s+)const(\s+)([A-Za-z_$][\w$]*)(\s*(?::\s*([^=]+?)\s*)?=\s*)(.*?)\s*(;?)\s*$/;
const NUMBER_RE = /^[-+]?(?:\d[\d_]*(?:\.\d[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d+)?$/;
const RADIX_RE = /^[-+]?0[xXbBoO][\da-fA-F_]+n?$/;
const BIGINT_RE = /^[-+]?\d[\d_]*n$/;
const STRING_RE = /^(?:'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\$]|\$(?!\{))*`)$/;
const AS_CONST_RE = /^(.*?)\s+as\s+const$/;
/** Annotations a binding may keep: a knob's value is a number, a boolean or a string. */
const PLAIN_TYPES = new Set(['number', 'boolean', 'string']);
const CODE_RE = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
const TYPED_RE = /\.(?:[cm]?ts|tsx)$/i;
const SET_NAME_RE = /^[A-Za-z_][A-Za-z0-9_-]{0,39}$/;

/** The literal `value` is, or null with why not. */
function literalOf(value: string, ann: string | null): { literal: Literal | null; reason: string | null } {
  let v = value.trim();
  const asConst = AS_CONST_RE.exec(v);
  if (asConst) v = asConst[1].trim();
  if (ann !== null && !PLAIN_TYPES.has(ann)) return { literal: null, reason: `its type ${ann.slice(0, 40)} is narrower than a knob's number, boolean or string` };
  if (RADIX_RE.test(v)) return { literal: null, reason: 'a hex, binary or octal number (a colour or a bit mask? a knob colour is a "#rrggbb" string)' };
  if (BIGINT_RE.test(v)) return { literal: null, reason: 'a bigint' };
  const kind: Literal['kind'] | null = NUMBER_RE.test(v) ? 'number' : v === 'true' || v === 'false' ? 'boolean' : STRING_RE.test(v) ? 'string' : null;
  if (!kind) return { literal: null, reason: v ? 'not a literal (an expression, object or array)' : 'its value spans lines' };
  if (ann !== null && ann !== kind) return { literal: null, reason: `its type ${ann} does not match its ${kind} value` };
  return { literal: { kind, text: v }, reason: null };
}

const tidy = (x: number) => Number(x.toPrecision(12));

/** The smallest of 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8 (times a power of ten) at or above `x`. */
function niceUp(x: number) {
  if (!(x > 0)) return 1;
  const k = Math.floor(Math.log10(x));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) {
    const v = tidy(m * 10 ** k);
    if (v >= x * (1 - 1e-9)) return v;
  }
  return tidy(10 ** (k + 1));
}

/**
 * First-guess slider limits for a number literal: from 0 up to about three times the value (a negative value: down
 * to three times it, up to 0), and a step that suits its size and lands on the literal's own decimals.
 */
export function knobLimits(text: string): { min: number; max: number; step: number } {
  const v = Number(text.replace(/_/g, ''));
  const a = Math.abs(v);
  const int = Number.isInteger(v) && !/[.eE]/.test(text);
  const decimals = /[eE]/.test(text) ? 0 : (/\.(\d[\d_]*)/.exec(text)?.[1].replace(/_/g, '').length ?? 0);
  let step: number;
  if (int) step = a < 100 ? 1 : tidy(10 ** (Math.floor(Math.log10(a)) - 2));
  else if (a === 0) step = 0.01;
  else step = tidy(Math.min(10 ** (Math.floor(Math.log10(a)) - 1), 10 ** -decimals));
  if (a === 0) return { min: 0, max: int ? 10 : 1, step };
  return v > 0 ? { min: 0, max: niceUp(a * 3), step } : { min: -niceUp(a * 3), max: 0, step };
}

const SIMPLE_ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v' };

/** The value of a one-line string or template literal (no `${…}`), or null for an escape a module may not hold. */
function stringValue(literal: string): string | null {
  const body = literal.slice(1, -1);
  let out = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c !== '\\') {
      out += c;
      continue;
    }
    i += 1;
    const e = body[i];
    if (Object.hasOwn(SIMPLE_ESCAPES, e)) out += SIMPLE_ESCAPES[e];
    else if (e === 'x' || e === 'u') {
      const hex = (e === 'x' ? /^[\da-fA-F]{2}/ : /^\{([\da-fA-F]+)\}|^[\da-fA-F]{4}/).exec(body.slice(i + 1));
      if (!hex) return null;
      const code = parseInt(hex[1] ?? hex[0], 16);
      if (code > 0x10ffff) return null;
      out += String.fromCodePoint(code);
      i += hex[0].length;
    } else if (e === '0' && !/\d/.test(body[i + 1] ?? '')) out += '\0';
    // a legacy octal escape, \8 or \9: a syntax error in a module
    else if (/\d/.test(e)) return null;
    // \\, \', \", \` and any other character stand for themselves
    else out += e;
  }
  return out;
}

/**
 * Why the playtest kit would start a knob of this literal at another value, or null when it keeps it: the block lays
 * each knob's start value over its binding, so a value the kit changes (a colour it lowercases, text it cuts, a number
 * it refuses) would change the game at start, in development and production. The kit itself is asked: a knob declared
 * as the block declares it (the same limits).
 */
function kitChange(lit: Literal): string | null {
  const value = lit.kind === 'number' ? Number(lit.text.replace(/_/g, '')) : lit.kind === 'boolean' ? lit.text === 'true' : stringValue(lit.text);
  if (value === null) return 'an escape a module may not hold (a legacy octal one)';
  if (typeof value === 'number' && !Number.isFinite(value)) return 'not a finite number (a knob holds one)';
  const spec = lit.kind === 'number' ? { value, ...knobLimits(lit.text) } : { value };
  let start: unknown;
  try {
    start = Reflect.get(new EditorCore({ log: () => {}, whenTimer: false }).defineKnobs({ knob: spec }, { name: 'probe' }), 'knob');
  } catch (err) {
    return `the playtest kit refuses it as a knob's default: ${(err instanceof Error ? err.message : String(err)).slice(0, 120)}`;
  }
  if (start === value) return null;
  if (typeof value === 'string' && start === value.toLowerCase()) return 'a colour with uppercase hex digits: the kit keeps a colour knob in lowercase, so its value would change at start (write it in lowercase to make it a colour knob)';
  if (typeof value === 'string' && typeof start === 'string' && start.length < value.length) return `longer than the ${EDITOR_LIMITS.text} characters a text knob holds: the kit would cut it at start`;
  return `the playtest kit would start its knob at ${String(JSON.stringify(start)).slice(0, 40)}, not at its value`;
}

/** After these words a `/` starts a regular expression literal, not a division (editor-surface.mts tokens reads so too). */
const REGEX_AFTER = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const ID_START_RE = /[\p{ID_Start}$_]/u;
const ID_PART_RE = /[\p{ID_Continue}$‌‍]/u;

/**
 * A module's text with its comments blanked to spaces (every column and line break kept), and the bracket depth at the
 * start of each line: -1 for a line that starts inside a string or a template's text. Strings, templates (their `${…}`
 * parts are code) and regular expression literals are read as such, so the `(` of /\(/ opens nothing and the `/*` of
 * /[/*]/ starts no comment.
 */
function codeOf(text: string): { code: string; depths: number[] } {
  const n = text.length;
  const blank = text.split('');
  const depths = [0];
  let depth = 0;
  // the depth each open `${` of a template started at: its `}` goes back to the template's text
  const tpl: number[] = [];
  // the token before: an identifier (its word), punctuation (its characters) or a value (a number, string or regex)
  let prev: { k: 'id' | 'p' | 'v'; v: string } | null = null;
  const lineStarts = (inside: boolean) => depths.push(inside ? -1 : depth);
  /** Past the escape at `k` in a string or template (an escaped line break still starts a line). */
  const escape = (k: number) => {
    const crlf = text[k + 1] === '\r' && text[k + 2] === '\n';
    if (crlf || text[k + 1] === '\n') lineStarts(true);
    return k + (crlf ? 3 : 2);
  };
  /** A template's text from `from`: past its closing backtick, or past its next `${` (open). */
  const templateText = (from: number) => {
    let k = from;
    while (k < n) {
      const c = text[k];
      if (c === '\\') k = escape(k);
      else if (c === '`') return { end: k + 1, open: false };
      else if (c === '$' && text[k + 1] === '{') return { end: k + 2, open: true };
      else {
        if (c === '\n') lineStarts(true);
        k += 1;
      }
    }
    return { end: n, open: false };
  };
  /** After a template's text: inside its next `${` (code), or past its end (a value). */
  const afterTemplate = (r: { end: number; open: boolean }) => {
    if (r.open) {
      tpl.push(depth);
      depth += 1;
      prev = { k: 'p', v: '${' };
    } else prev = { k: 'v', v: '`' };
    return r.end;
  };
  /** The end (after its flags) of the regular expression literal at `at`, or -1 when none closes on its line. */
  const regexEnd = (at: number) => {
    let inClass = false;
    let k = at + 1;
    while (k < n) {
      const c = text[k];
      if (c === '\n' || c === '\r') return -1;
      if (c === '\\') k += 2;
      else if (inClass) {
        if (c === ']') inClass = false;
        k += 1;
      } else if (c === '[') {
        inClass = true;
        k += 1;
      } else if (c === '/') {
        k += 1;
        while (k < n && ID_PART_RE.test(text[k])) k += 1;
        return k;
      } else k += 1;
    }
    return -1;
  };
  /** Does an operand come next (so a `/` starts a regular expression)? */
  const operandNext = () => {
    const p = prev;
    if (!p) return true;
    if (p.k === 'id') return REGEX_AFTER.has(p.v);
    return p.k === 'p' && !(p.v === ')' || p.v === ']' || p.v === '}' || p.v === '++' || p.v === '--');
  };
  let i = 0;
  while (i < n) {
    const c = text[i];
    if (c === '\n') {
      lineStarts(false);
      i += 1;
    } else if (/\s/.test(c)) i += 1;
    else if (c === '/' && text[i + 1] === '/') {
      const e = text.indexOf('\n', i) < 0 ? n : text.indexOf('\n', i);
      for (let k = i; k < e; k++) if (text[k] !== '\r') blank[k] = ' ';
      i = e;
    } else if (c === '/' && text[i + 1] === '*') {
      const e = text.indexOf('*/', i + 2) < 0 ? n : text.indexOf('*/', i + 2) + 2;
      for (let k = i; k < e; k++) {
        if (text[k] === '\n') lineStarts(false);
        else if (text[k] !== '\r') blank[k] = ' ';
      }
      i = e;
    } else if (c === '"' || c === "'") {
      let k = i + 1;
      while (k < n && text[k] !== c && text[k] !== '\n') k = text[k] === '\\' ? escape(k) : k + 1;
      i = k < n && text[k] === c ? k + 1 : k;
      prev = { k: 'v', v: c };
    } else if (c === '`') i = afterTemplate(templateText(i + 1));
    else if (c === '}' && tpl.length && depth - 1 === tpl[tpl.length - 1]) {
      depth -= 1;
      tpl.pop();
      i = afterTemplate(templateText(i + 1));
    } else if (c === '/' && operandNext() && regexEnd(i) > 0) {
      i = regexEnd(i);
      prev = { k: 'v', v: '/' };
    } else if (ID_START_RE.test(c)) {
      let k = i + 1;
      while (k < n && ID_PART_RE.test(text[k])) k += 1;
      prev = { k: 'id', v: text.slice(i, k) };
      i = k;
    } else if (/\d/.test(c) || (c === '.' && /\d/.test(text[i + 1] ?? ''))) {
      let k = i + 1;
      while (k < n && /[\w.]/.test(text[k])) k += 1;
      prev = { k: 'v', v: '0' };
      i = k;
    } else {
      if (c === '(' || c === '[' || c === '{') depth += 1;
      else if (c === ')' || c === ']' || c === '}') depth = Math.max(0, depth - 1);
      // a postfix ++ or -- ends an operand: a `/` after it divides
      const twice = (c === '+' || c === '-') && text[i + 1] === c;
      prev = { k: 'p', v: twice ? c + c : c };
      i += twice ? 2 : 1;
    }
  }
  return { code: blank.join(''), depths };
}

/** A comment line's text: the comment marks off. */
const commentText = (line: string) => line.trim().replace(/^(?:\/\/+|\/\*+|\*+(?!\/))\s?/, '').replace(/\*+\/\s*$/, '').trim();
/** The decoration a section comment carries: a run of three or more of - = # * ~ _ (`// ---- Player ----`). */
const DECORATED_RE = /[-=#*~_]{3,}/;

/**
 * The group key of a section label: its words in camelCase, a parenthesis or bracket left out ("Movement
 * (design/controls.md)" is movement), so knob ids stay short; the label keeps them.
 */
export function groupKey(label: string) {
  const bare = label.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ');
  const words = (/[A-Za-z0-9]/.test(bare) ? bare : label).split(/[^A-Za-z0-9]+/).filter(Boolean);
  if (!words.length) return '';
  const key = words.map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase())).join('');
  return /^\d/.test(key) ? `g${key}` : key;
}

/**
 * One top-level `export const` of a module as scanned: its line index, its literal (or why not), the annotation, the
 * hint, its section's group key, and its line's parts: `head` (`export let NAME`, as the line spaces it), `assign` (the
 * annotation and `=`, as written), `semi` and `end` (where the statement ends and a trailing comment may follow).
 */
type Scanned = { name: string; index: number; literal: Literal | null; reason: string | null; ann: string | null; hint: string | null; group: string | null; semi: string; head: string; assign: string; end: number };

/** An `export const NAME` that starts a line inside brackets (a namespace's, or a construct the reader misreads). */
const NESTED_EXPORT_RE = /^\s*export\s+const\s+([A-Za-z_$][\w$]*)/;

/**
 * The module's top-level `export const` lines: each with its literal (or why not), its type annotation, a hint (its
 * trailing comment, or a one-line doc comment right above it) and its section (the last section comment above it: a
 * comment line at the top level after a blank line, short, not a sentence, or one decorated with ---, ===, ###). A
 * literal the playtest kit would start at another value is not one (kitChange says why); an `export const` inside
 * brackets is listed with why it stays, never dropped.
 */
export function scanConstants(text: string): { consts: Scanned[]; groups: Map<string, string>; blank: string[]; lines: string[] } {
  const lines = text.split(/\r?\n/);
  const { code, depths } = codeOf(text);
  const blank = code.split(/\r?\n/);
  const groups = new Map<string, string>();
  const consts: Scanned[] = [];
  let group: string | null = null;
  const isComment = (i: number) => !blank[i]?.trim() && Boolean(lines[i]?.trim());
  for (let i = 0; i < lines.length; i++) {
    const depth = depths[i] ?? 0;
    if (depth !== 0) {
      const nested = depth > 0 ? NESTED_EXPORT_RE.exec(blank[i]) : null;
      if (nested) consts.push({ name: nested[1], index: i, literal: null, reason: 'not at the top level (inside a block or brackets): only a top-level export const becomes a knob', ann: null, hint: null, group, semi: '', head: '', assign: '', end: 0 });
      continue;
    }
    if (isComment(i)) {
      // a run of comment lines: a section when it is one
      let end = i;
      while (end + 1 < lines.length && isComment(end + 1)) end += 1;
      const run = lines.slice(i, end + 1);
      const texts = run.map(commentText);
      const label = (texts.find((t) => t.replace(/[-=#*~_|\s]/g, '')) ?? '').replace(/^[\s\-=#*~_|]+|[\s\-=#*~_|]+$/g, '').replace(/:$/, '').trim();
      const decorated = run.some((l) => DECORATED_RE.test(commentText(l)));
      const afterBlank = i === 0 || !lines[i - 1].trim();
      const short = label.length > 0 && label.length <= 40 && !/[.;]$/.test(label) && run.length <= 2;
      // a doc comment (/** … */) belongs to what follows it, unless it is decorated as a section
      const doc = /^\s*\/\*\*/.test(run[0]);
      const key = groupKey(label);
      if (key && label.length <= 60 && (decorated || (afterBlank && short && !doc))) {
        group = key;
        if (!groups.has(key)) groups.set(key, label);
      }
      i = end;
      continue;
    }
    const m = EXPORT_CONST_RE.exec(blank[i]);
    if (!m) continue;
    const name = m[4];
    const ann = m[6]?.trim() ?? null;
    let { literal, reason } = literalOf(m[7], ann);
    if (literal && (name === 'value' || name.startsWith('$'))) {
      reason = `a knob may not be named ${name}`;
      literal = null;
    }
    const changed = literal ? kitChange(literal) : null;
    if (changed) {
      reason = changed;
      literal = null;
    }
    // blanking keeps every column, so the parts of the original line sit where the match found them
    const headLen = m[1].length + 'export'.length + m[2].length + 'const'.length + m[3].length + name.length;
    const assign = lines[i].slice(headLen, headLen + m[5].length);
    const end = blank[i].trimEnd().length;
    const trailing = lines[i].slice(end).trim();
    let hint = trailing ? commentText(trailing) : '';
    if (!hint && i > 0 && isComment(i - 1) && /^\s*\/\*\*.*\*\/\s*$/.test(lines[i - 1])) hint = commentText(lines[i - 1]);
    consts.push({ name, index: i, literal, reason, ann, hint: hint ? hint.slice(0, 120) : null, group, semi: m[8], head: `${m[1]}export${m[2]}let${m[3]}${name}`, assign, end });
  }
  return { consts, groups, blank, lines };
}

/** A string literal in the module's quote style. */
const quoted = (s: string, q: string) => `${q}${s.replace(/\\/g, '\\\\').replace(new RegExp(q, 'g'), `\\${q}`)}${q}`;

/** The identifier `base`, or `base2`, `base3`… when the code already uses it. */
function freeName(code: string, base: string) {
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base}${n}`;
    if (!new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$')}(?![\\w$])`).test(code)) return name;
  }
}

/**
 * The line index the imports go in at: after the last top-level import (`after`), else above the first line of code
 * and the comment lines right above it (a section or doc comment belongs to the code it sits on).
 */
function importsAt(blank: string[], lines: string[]): { at: number; after: boolean } {
  let last = -1;
  for (let i = 0; i < blank.length; i++) {
    if (!/^\s*import\b(?!\s*[(.])/.test(blank[i])) continue;
    let j = i;
    // a multi-line import ends at its `from '…'` (or a bare `import '…'`)
    while (j < blank.length && !/(?:\bfrom\s*|^\s*import\s*)(['"])[^'"]*\1/.test(blank[j])) j += 1;
    if (j >= blank.length) break;
    last = j;
    i = j;
  }
  if (last >= 0) return { at: last + 1, after: true };
  const first = blank.findIndex((l) => l.trim());
  if (first < 0) return { at: blank.length, after: false };
  let at = first;
  while (at > 0 && !blank[at - 1].trim() && lines[at - 1].trim()) at -= 1;
  return { at, after: false };
}

/**
 * The module's indent unit: a tab, or the smallest run of leading spaces before code (2 when nothing is indented).
 * `code` is the module's lines with comments blanked, so a doc comment's ` * ` lines never count.
 */
function indentUnit(code: string[]) {
  if (code.some((l) => /^\t+\S/.test(l))) return '\t';
  const widths = code.map((l) => /^( +)\S/.exec(l)?.[1].length ?? 0).filter((n) => n > 0);
  return ' '.repeat(widths.length ? Math.min(...widths, 8) : 2);
}

// ---------------------------------------------------------------------------------------------
// Reads that copy a value once

const OPEN: Record<string, string> = { '{': '}', '(': ')', '[': ']' };

/** The index of the bracket that closes the one at `at` (the last token when it never closes). */
function closeAt(t: Tok[], at: number) {
  let depth = 0;
  for (let i = at; i < t.length; i++) {
    if (t[i].k !== 'p') continue;
    if (OPEN[t[i].v]) depth += 1;
    else if (t[i].v === '}' || t[i].v === ')' || t[i].v === ']') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return t.length - 1;
}

/** Punctuation that never ends a statement at the end of a line, or carries one on at the start of the next. */
const CONTINUES = new Set(['=', '+', '-', '*', '/', ',', '(', '[', '{', '?', ':', '&&', '||', '??', '.', '?.', '=>', '<', '>', '!', '%', '|', '&', '^', '===', '!==', '==', '!=', '<=', '>=', '...']);

/**
 * The end (exclusive) of the statement or member that starts at `from`: a `;` at its own depth, a bracket that closes
 * around it, or a new line where the code before does not carry on (no operator at the end, none at the start).
 */
function statementEnd(t: Tok[], from: number) {
  let depth = 0;
  for (let j = from; j < t.length; j++) {
    const v = t[j].k === 'p' ? t[j].v : '';
    if (depth === 0 && j > from && t[j].line > t[j - 1].line) {
      const prev = t[j - 1].k === 'p' ? t[j - 1].v : '';
      const carry = CONTINUES.has(prev) || (CONTINUES.has(v) && v !== '(' && v !== '[' && v !== '{' && v !== '!') || (t[j].k === 'id' && ['as', 'satisfies', 'in', 'instanceof'].includes(t[j].v));
      if (!carry) return j;
    }
    if (OPEN[v]) depth += 1;
    else if (v === '}' || v === ')' || v === ']') {
      depth -= 1;
      if (depth < 0) return j;
    } else if (v === ';' && depth === 0) return j;
  }
  return t.length;
}

/** The end (exclusive) of an expression at `from`: a `,` or a closing bracket at its own depth, or `limit`. */
function exprEnd(t: Tok[], from: number, limit: number) {
  for (let j = from; j < limit; j++) {
    const v = t[j].k === 'p' ? t[j].v : '';
    if (OPEN[v]) j = closeAt(t, j);
    else if (v === ',' || v === '}' || v === ')' || v === ']' || v === ';') return j;
  }
  return limit;
}

/**
 * What a module exposes of the converted constants, by the name it exports (or a file binds, by its local name): a
 * constant's name, or a namespace of them (`import * as K`, `export * as K`).
 */
type Exposed = Map<string, string | Exposed>;

/**
 * The converted names an initialiser [from, to) reads at once: a name bound to one (or `K.NAME`, `K.ns.NAME` through a
 * namespace), not a member, not an object key, and not inside a function the initialiser only defines (an arrow, a
 * function, a method).
 */
function readsIn(t: Tok[], from: number, to: number, locals: Exposed) {
  const out = new Set<string>();
  for (let k = from; k < to; k++) {
    const tok = t[k];
    if (tok.k === 'p' && tok.v === '=>') {
      k = t[k + 1]?.v === '{' ? closeAt(t, k + 1) : exprEnd(t, k + 1, to) - 1;
      continue;
    }
    if (tok.k === 'id' && tok.v === 'function') {
      let b = k + 1;
      while (b < to && t[b].v !== '{') b += 1;
      k = b < to ? closeAt(t, b) : to;
      continue;
    }
    if (tok.k === 'p' && tok.v === ')' && t[k + 1]?.v === '{') {
      // a method's body: key() { … }
      k = closeAt(t, k + 1);
      continue;
    }
    if (tok.k !== 'id' || t[k - 1]?.v === '.' || t[k - 1]?.v === '?.') continue;
    const bound = locals.get(tok.v);
    if (typeof bound === 'string') {
      const key = t[k + 1]?.v === ':' && (t[k - 1]?.v === '{' || t[k - 1]?.v === ',');
      if (!key) out.add(bound);
      continue;
    }
    // a namespace: follow its members to a constant
    let at: string | Exposed | undefined = bound;
    while (at !== undefined && typeof at !== 'string' && (t[k + 1]?.v === '.' || t[k + 1]?.v === '?.') && t[k + 2]?.k === 'id') {
      at = at.get(t[k + 2].v);
      k += 2;
    }
    if (typeof at === 'string') out.add(at);
  }
  return [...out];
}

/** The module's path without its extension (and without a trailing /index), compared the way the OS names files. */
function moduleKey(abs: string) {
  const key = path.normalize(abs).replace(/\.(?:[cm]?[jt]s|[jt]sx)$/i, '').replace(/[\\/]index$/i, '');
  return process.platform === 'win32' ? key.toLowerCase() : key;
}

/**
 * The reads in one file's code that copy a converted value once: module-level const/let/var initialisers and class
 * field initialisers. `locals` binds each local name to a converted constant or a namespace of them.
 */
function readOnceIn(t: Tok[], locals: Exposed): Array<{ line: number; names: string[]; what: 'module' | 'field' }> {
  const out: Array<{ line: number; names: string[]; what: 'module' | 'field' }> = [];
  const stack: boolean[] = [];
  let classPending = false;
  for (let i = 0; i < t.length; i++) {
    const tok = t[i];
    const v = tok.k === 'p' ? tok.v : '';
    // `class Name …{` or `class {`: its next brace is the body (an object key named class is no class)
    if (tok.k === 'id' && tok.v === 'class' && t[i - 1]?.v !== '.' && (t[i + 1]?.k === 'id' || t[i + 1]?.v === '{')) classPending = true;
    else if (v === ';') classPending = false;
    if (OPEN[v]) {
      stack.push(v === '{' && classPending);
      if (v === '{') classPending = false;
      continue;
    }
    if (v === '}' || v === ')' || v === ']') {
      stack.pop();
      continue;
    }
    if (!stack.length && tok.k === 'id' && ['const', 'let', 'var'].includes(tok.v) && t[i - 1]?.v !== '.') {
      const end = statementEnd(t, i + 1);
      const names = new Set<string>();
      for (let k = i + 1; k < end; k++) {
        if (t[k].k === 'p' && OPEN[t[k].v]) k = closeAt(t, k);
        else if (t[k].v === '=' && t[k].k === 'p') {
          const to = exprEnd(t, k + 1, end);
          for (const n of readsIn(t, k + 1, to, locals)) names.add(n);
          k = to - 1;
        }
      }
      if (names.size) out.push({ line: tok.line, names: [...names], what: 'module' });
      i = Math.max(i, end - 1);
      continue;
    }
    if (stack.length && stack[stack.length - 1] && v === '=') {
      // a field initialiser, straight in a class body (a parameter default sits inside its brackets)
      const end = statementEnd(t, i + 1);
      const names = readsIn(t, i + 1, end, locals);
      if (names.length) out.push({ line: tok.line, names, what: 'field' });
      i = Math.max(i, end - 1);
    }
  }
  return out;
}

/**
 * A top-level import or export of a file that names another module (or, an `export { … }` without `from`, the file's
 * own bindings: `spec` null): its line and the tokens of its clause (between the keyword and `from`).
 */
type ModuleRef = { kind: 'import' | 'export'; spec: string | null; line: number; clause: Tok[] };

/** A file's top-level `import … from`, `export … from` and `export { … }` statements. */
function moduleRefs(t: Tok[]): ModuleRef[] {
  const refs: ModuleRef[] = [];
  let depth = 0;
  for (let i = 0; i < t.length; i++) {
    const v = t[i].k === 'p' ? t[i].v : '';
    if (OPEN[v]) depth += 1;
    else if (v === '}' || v === ')' || v === ']') depth -= 1;
    if (depth !== 0 || t[i].k !== 'id' || t[i - 1]?.v === '.') continue;
    const next = t[i + 1]?.v;
    if (t[i].v === 'import' && next !== undefined && next !== '(' && next !== '.') {
      let j = i + 1;
      while (j < t.length && !(t[j].k === 'str' && (t[j - 1].v === 'from' || j === i + 1))) j += 1;
      if (j >= t.length) break;
      refs.push({ kind: 'import', spec: t[j].v, line: t[i].line, clause: t.slice(i + 1, Math.max(i + 1, j - 1)) });
      i = j;
    } else if (t[i].v === 'export' && next === '{') {
      const close = closeAt(t, i + 1);
      const from = t[close + 1]?.v === 'from' && t[close + 2]?.k === 'str';
      refs.push({ kind: 'export', spec: from ? t[close + 2].v : null, line: t[i].line, clause: t.slice(i + 1, close + 1) });
      i = from ? close + 2 : close;
    } else if (t[i].v === 'export' && next === '*') {
      // export * from '…' or export * as NAME from '…'
      let j = i + 2;
      while (j < t.length && j < i + 6 && !(t[j].k === 'str' && t[j - 1].v === 'from')) j += 1;
      if (t[j]?.k !== 'str') continue;
      refs.push({ kind: 'export', spec: t[j].v, line: t[i].line, clause: t.slice(i + 1, j - 1) });
      i = j;
    }
  }
  return refs;
}

/** What a clause names: `{ name as local }` pairs, a namespace (`* as NAME`) and a bare `*` (export * from). */
function clauseOf(clause: Tok[]) {
  const named: Array<{ name: string; as: string }> = [];
  let space: string | null = null;
  let all = false;
  // import type … / export type …: types only
  if (clause[0]?.v === 'type' && clause[1]?.v !== ',' && clause[1]?.v !== 'from') return { named, space, all };
  for (let k = 0; k < clause.length; k++) {
    const c = clause[k];
    if (c.k === 'p' && c.v === '*') {
      if (clause[k + 1]?.v === 'as' && clause[k + 2]?.k === 'id') {
        space = clause[k + 2].v;
        k += 2;
      } else all = true;
      continue;
    }
    if (c.k !== 'p' || c.v !== '{') continue;
    const close = closeAt(clause, k);
    for (let e = k + 1; e < close; e++) {
      const item = clause[e];
      // a `type NAME` item names a type: no value
      if (item.k === 'id' && !(item.v === 'type' && clause[e + 1]?.k === 'id')) {
        const as = clause[e + 1]?.v === 'as' && clause[e + 2]?.k === 'id' ? clause[e + 2].v : item.v;
        named.push({ name: item.v, as });
      }
      while (e < close && clause[e].v !== ',') e += 1;
    }
    k = close;
  }
  return { named, space, all };
}

/** The module a relative specifier in `fileAbs` names, as moduleKey keys it (null for any other specifier). */
const relativeTarget = (fileAbs: string, spec: string | null) => (spec !== null && spec.startsWith('.') ? moduleKey(path.resolve(path.dirname(fileAbs), spec)) : null);

/** The local names a file's imports bind to the converted constants (or namespaces of them), through `targets`. */
function importedBindings(refs: ModuleRef[], fileAbs: string, targets: Map<string, Exposed>): Exposed {
  const locals: Exposed = new Map();
  for (const r of refs) {
    const exposed = r.kind === 'import' ? targets.get(relativeTarget(fileAbs, r.spec) ?? '') : undefined;
    if (!exposed) continue;
    const { named, space } = clauseOf(r.clause);
    if (space) locals.set(space, exposed);
    for (const { name, as } of named) {
      const bound = exposed.get(name);
      if (bound !== undefined) locals.set(as, bound);
    }
  }
  return locals;
}

/**
 * Add to `into` what a file passes on of the converted constants: `export * from`, `export * as NAME from`, `export
 * { name as other } from` a module in `targets`, and `export { local }` of a name its imports bind. True when it grew.
 */
function addReExports(refs: ModuleRef[], fileAbs: string, targets: Map<string, Exposed>, locals: Exposed, into: Exposed) {
  let grew = false;
  const put = (name: string, bound: string | Exposed) => {
    if (into.has(name)) return;
    into.set(name, bound);
    grew = true;
  };
  for (const r of refs) {
    if (r.kind !== 'export') continue;
    const { named, space, all } = clauseOf(r.clause);
    const from = r.spec === null ? locals : targets.get(relativeTarget(fileAbs, r.spec) ?? '');
    if (!from) continue;
    if (all) for (const [name, bound] of [...from]) put(name, bound);
    if (space) put(space, from);
    for (const { name, as } of named) {
      const bound = from.get(name);
      if (bound !== undefined) put(as, bound);
    }
  }
  return grew;
}

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'vendor']);

/** The game's source files under src/ (the kit's copies, declaration files and build output left out). */
function sourceFiles(root: string, kitDirs: readonly string[], max = 4000) {
  const out: string[] = [];
  const kits = new Set(kitDirs.map((d) => path.resolve(root, d)));
  const visit = (dir: string, depth: number) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= max) return;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!e.name.startsWith('.') && !SKIP_DIRS.has(e.name) && !kits.has(abs) && depth < 12) visit(abs, depth + 1);
      } else if (e.isFile() && CODE_RE.test(e.name) && !/\.d\.[cm]?ts$/i.test(e.name)) {
        try {
          if (statSync(abs).size <= 2 * 1024 * 1024) out.push(abs);
        } catch {
          // gone since the listing
        }
      }
    }
  };
  visit(path.join(root, 'src'), 0);
  return out.sort();
}

/**
 * The modules under src/ that `pixelriver editor knobs` would convert: at least `min` top-level exported literal
 * constants and no defineKnobs yet, the most first (project-relative paths).
 */
export function tuningModules(root: string, kitDirs: readonly string[], min = 3): Array<{ file: string; constants: number }> {
  const out: Array<{ file: string; constants: number }> = [];
  for (const abs of sourceFiles(root, kitDirs, 2000)) {
    let text;
    try {
      text = readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    if (!/\bexport\s+const\b/.test(text)) continue;
    const scan = scanConstants(text);
    if (/\bdefineKnobs\b/.test(scan.blank.join('\n'))) continue;
    const n = scan.consts.filter((c) => c.literal).length;
    if (n >= min) out.push({ file: toPosix(path.relative(root, abs)), constants: n });
  }
  return out.sort((a, b) => b.constants - a.constants || a.file.localeCompare(b.file));
}

/** A specifier's last part without its extension or a trailing /index (`@/core/tuning.js` → tuning), lowercased. */
const specBase = (spec: string) => path.posix.basename(spec.replace(/\.(?:[cm]?[jt]s|[jt]sx)$/i, '').replace(/\/index$/i, '')).toLowerCase();

/**
 * Every read in src/ that copies one of `converted` once: in the module itself (`moduleText`, its own names) and in
 * every file that imports it, directly or through modules that pass its names on (`export * from`, `export { … } from`,
 * `export * as`, an import exported again), followed to the end. Lines are the files' lines as they are now.
 * `notFollowed`: the imports through a specifier the check does not resolve (a path alias such as `@/core/tuning`, or a
 * package name) that name what the module passes on, or whose last part is its name: a read once through one is not
 * listed.
 */
export function readOnceReads(root: string, moduleRel: string, moduleText: string, converted: Set<string>, kitDirs: readonly string[]): { reads: ReadOnce[]; notFollowed: NotFollowed[] } {
  const moduleId = moduleKey(path.join(root, ...moduleRel.split('/')));
  const self: Exposed = new Map([...converted].map((n) => [n, n]));
  const reads: ReadOnce[] = [];
  // tokens of the text itself (not comment-blanked): they read regular expression literals whole
  for (const r of readOnceIn(tokens(moduleText), self)) reads.push({ file: moduleRel, ...r });
  const files: Array<{ abs: string; rel: string; t: Tok[]; refs: ModuleRef[] }> = [];
  for (const abs of sourceFiles(root, kitDirs)) {
    if (moduleKey(abs) === moduleId) continue;
    let text;
    try {
      text = readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    if (!/\b(?:import|export)\b/.test(text)) continue;
    const t = tokens(text);
    const refs = moduleRefs(t);
    if (refs.length) files.push({ abs, rel: toPosix(path.relative(root, abs)), t, refs });
  }
  // the modules that pass the names on, until none passes on more (each round can only add names)
  const targets = new Map<string, Exposed>([[moduleId, self]]);
  for (let round = 0, grew = true; grew && round <= files.length; round++) {
    grew = false;
    for (const f of files) {
      const key = moduleKey(f.abs);
      const into = targets.get(key) ?? new Map<string, string | Exposed>();
      if (!addReExports(f.refs, f.abs, targets, importedBindings(f.refs, f.abs, targets), into)) continue;
      targets.set(key, into);
      grew = true;
    }
  }
  const passed = new Set([...targets.values()].flatMap((e) => [...e.keys()]));
  const bases = new Set([...targets.keys()].map((k) => path.basename(k).toLowerCase()));
  const notFollowed: NotFollowed[] = [];
  for (const f of files) {
    const locals = importedBindings(f.refs, f.abs, targets);
    if (locals.size) for (const r of readOnceIn(f.t, locals)) reads.push({ file: f.rel, ...r });
    for (const r of f.refs) {
      if (r.spec === null || r.spec.startsWith('.') || r.spec.startsWith('node:')) continue;
      const { named, space, all } = clauseOf(r.clause);
      if (named.some((n) => passed.has(n.name)) || ((space !== null || all) && bases.has(specBase(r.spec)))) notFollowed.push({ file: f.rel, line: r.line, spec: r.spec });
    }
  }
  return { reads, notFollowed };
}

/**
 * The names a module binds or reads at its top level (outside every bracket), its imports' names among them: the
 * generated onChange's parameter must shadow none (nor a converted name, which it assigns).
 */
function topLevelNames(t: Tok[]) {
  const out = new Set<string>();
  let depth = 0;
  let inImport = false;
  for (const tok of t) {
    if (tok.k === 'p' && OPEN[tok.v]) depth += 1;
    else if (tok.k === 'p' && (tok.v === '}' || tok.v === ')' || tok.v === ']')) depth = Math.max(0, depth - 1);
    else if (tok.k === 'str') inImport = false;
    else if (tok.k === 'id' && depth === 0 && tok.v === 'import') inImport = true;
    else if (tok.k === 'id' && (depth === 0 || inImport)) out.add(tok.v);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The plan and the rewrite

/** Plain JSON with comments and trailing commas taken out, or null. */
function looseJson(file: string): unknown {
  try {
    const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(commentsBlanked(text).replace(/,(\s*[}\]])/g, '$1'));
  } catch {
    return null;
  }
}

/** Why the game's tsconfig.json will not type-check a JSON import, or null when it will (or cannot tell). */
function jsonImportProblem(root: string) {
  const config = looseJson(path.join(root, 'tsconfig.json'));
  if (!config || typeof config !== 'object' || !('compilerOptions' in config)) return null;
  const opts = config.compilerOptions;
  if (!opts || typeof opts !== 'object') return null;
  const json = 'resolveJsonModule' in opts ? opts.resolveJsonModule : undefined;
  const resolution = 'moduleResolution' in opts && typeof opts.moduleResolution === 'string' ? opts.moduleResolution.toLowerCase() : null;
  if (json === true || (json === undefined && resolution === 'bundler')) return null;
  if (json === undefined && 'extends' in config) return null;
  return 'tsconfig.json does not resolve JSON imports: add "resolveJsonModule": true to its compilerOptions (the module imports its saved file)';
}

/**
 * The rewrite of one tuning module into live knobs, planned (nothing written). Refuses (CliError) a game without the
 * playtest kit, a file outside src/ or not code, a module that already names defineKnobs, one with nothing to convert, a
 * set name another file declares and a saved file that is not a JSON object.
 * @param cwd where the command runs (the project is the one it is in)
 * @param fileArg the module, relative to `cwd`
 * @param opts `name`: the knob set (default tuning); `saved`: the saved file, project-relative (default tuning.json
 *   beside the module)
 */
export function planEditorKnobs(cwd: string, fileArg: string, { name = 'tuning', saved }: { name?: string; saved?: string } = {}): KnobsPlan {
  if (!SET_NAME_RE.test(name)) throw new CliError(`--name "${name.slice(0, 60)}" is no knob set name: letters, digits, _ and -, starting with a letter (knobs are addressed <set>.<path>)`, 2);
  const root = findProjectRoot(cwd);
  const abs = path.resolve(cwd, fileArg);
  const file = toPosix(path.relative(root, abs));
  if (!isInsideRel(path.relative(root, abs))) throw new CliError(`${fileArg} is outside the project (${root})`, 1);
  if (!existsSync(abs) || !statSync(abs).isFile()) throw new CliError(`${file} does not exist`, 1);
  if (!file.startsWith('src/')) throw new CliError(`${file} is not under src/: the knobs go in the game's own code (a tuning module under src/)`, 1, { error: { code: 'editor-knobs-not-src' } });
  if (!CODE_RE.test(file) || /\.d\.[cm]?ts$/i.test(file)) throw new CliError(`${file} is not a TypeScript or JavaScript module`, 1);
  const kit = installedKit(root);
  if (!kit) {
    if (isBabylonLiteGame(root)) throw new CliError(`the PixelRiver Editor lives in the playtest kit, which has no Babylon Lite binding yet, so this game has no knobs. ${BABYLON_LITE_NA}`, 1, { error: { code: 'editor-knobs-no-kit' } });
    throw new CliError('the game has no playtest kit, and the knobs live in it: run pixelriver kit add first (a Vite game), then this again', 1, { error: { code: 'editor-knobs-no-kit', fix: 'pixelriver kit add' } });
  }
  if (file === kit.dir || file.startsWith(`${kit.dir}/`)) throw new CliError(`${file} is in the playtest kit's copy (${kit.dir}/): name the game's own tuning module`, 1);
  const raw = readFileSync(abs, 'utf8');
  const bom = raw.startsWith('\uFEFF') ? '\uFEFF' : '';
  const text = raw.slice(bom.length);
  const scan = scanConstants(text);
  const code = scan.blank.join('\n');
  if (/\bdefineKnobs\b/.test(code)) throw new CliError(`${file} already names defineKnobs: its knobs are declared (pixelriver editor shows them); nothing to convert`, 1, { error: { code: 'editor-knobs-already' } });
  const literals = scan.consts.filter((c): c is Scanned & { literal: Literal } => c.literal !== null);
  const kept = scan.consts.filter((c) => !c.literal).map((c) => ({ name: c.name, line: c.index + 1, reason: c.reason ?? 'not a literal' }));
  if (!literals.length) {
    const why = kept.length ? `; its ${count(kept.length, 'exported constant')} ${kept.length === 1 ? 'is' : 'are'} not plain literals (${kept.slice(0, 4).map((k) => `${k.name}: ${k.reason}`).join('; ')}${kept.length > 4 ? '; …' : ''})` : '';
    throw new CliError(`nothing to convert in ${file}: no top-level export const NAME = <number, boolean or string literal>${why}`, 1, { error: { code: 'editor-knobs-nothing' } });
  }
  const surface = editorSurface(root);
  const clash = surface.knobSets.find((k) => k.name === name && k.file !== file);
  if (clash) throw new CliError(`a knob set "${name}" is already declared at ${clash.file}:${clash.line}, and a second one would replace it: name this one with --name <set>`, 1, { error: { code: 'editor-knobs-set-taken' } });
  const savedRel = (saved ?? path.posix.join(path.posix.dirname(file), 'tuning.json')).replace(/\\/g, '/').replace(/^\.\//, '');
  const savedBad = checkFilePath(savedRel);
  if (savedBad) throw new CliError(`--saved: ${savedBad}`, 2);
  const savedAbs = path.join(root, ...savedRel.split('/'));
  if (!isInsideRel(path.relative(root, savedAbs))) throw new CliError(`--saved ${savedRel} is outside the project`, 2);
  if (!existsSync(path.dirname(savedAbs))) throw new CliError(`the folder of ${savedRel} does not exist: create it, or name another saved file with --saved <path>`, 1);
  const savedExists = existsSync(savedAbs);
  if (savedExists) {
    let data: unknown;
    try {
      data = JSON.parse(readFileSync(savedAbs, 'utf8').replace(/^\uFEFF/, ''));
    } catch {
      data = undefined;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new CliError(`${savedRel} holds no JSON object: the saved file is { "${name}": values } (a file sink writes it); fix or move it, or name another with --saved <path>`, 1);
  }

  // the names and styles of the module
  const typed = TYPED_RE.test(file);
  const q = (code.match(/"[^"\n]*"/g)?.length ?? 0) > (code.match(/'[^'\n]*'/g)?.length ?? 0) ? '"' : "'";
  const semi = literals.filter((c) => c.semi).length * 2 >= literals.length ? ';' : '';
  const unit = indentUnit(scan.blank);
  const camel = groupKey(name) || 'tuning';
  const knobsVar = freeName(code, `${camel}Knobs`);
  const savedVar = freeName(code, `${camel}Saved`);
  // onChange's parameter: a name it never shadows (a converted name it assigns, a module-level binding)
  const taken = new Set([...topLevelNames(tokens(text)), ...literals.map((c) => c.name)]);
  let param = 'v';
  for (let n = 2; taken.has(param); n++) param = `v${n}`;
  const rel = (to: string) => {
    const r = path.posix.relative(path.posix.dirname(file), to);
    return r.startsWith('.') ? r : `./${r}`;
  };
  const kitImport = rel(`${kit.dir === '.' ? '' : `${kit.dir}/`}index.js`);
  const savedImport = rel(savedRel);
  const imports = [`import { defineKnobs } from ${quoted(kitImport, q)}${semi}`, `import ${savedVar} from ${quoted(savedImport, q)}${semi}`];
  const where = importsAt(scan.blank, scan.lines);
  const added = where.after ? imports.length : imports.length + 1;
  const newLineOf = (index: number) => index + 1 + (index >= where.at ? added : 0);

  // group keys never clash with a knob at the top of the set
  const topNames = new Set(literals.filter((c) => !c.group).map((c) => c.name));
  const keyOf = new Map<string, string>();
  for (const key of new Set(literals.map((c) => c.group).filter((g) => g !== null))) {
    let k = key === 'value' ? 'valueGroup' : key;
    while (topNames.has(k)) k = `${k}Group`;
    keyOf.set(key, k);
  }
  const converted: KnobConst[] = literals.map((c) => {
    const lit = c.literal;
    return {
      name: c.name,
      line: c.index + 1,
      newLine: newLineOf(c.index),
      kind: lit.kind,
      literal: lit.text,
      type: c.ann ?? lit.kind,
      group: c.group === null ? null : (keyOf.get(c.group) ?? c.group),
      hint: c.hint,
      limits: lit.kind === 'number' ? knobLimits(lit.text) : null,
    };
  });

  // the rewritten lines: `export let`, the same annotation and literal (`as const` off), the trailing comment kept
  const lines = [...scan.lines];
  for (const c of literals) lines[c.index] = `${c.head}${c.assign}${c.literal.text}${c.semi}${scan.lines[c.index].slice(c.end)}`;
  const knob = (c: KnobConst, pad: string) => {
    const parts = [`value: ${c.name}`];
    if (c.limits) parts.push(`min: ${c.limits.min}`, `max: ${c.limits.max}`, `step: ${c.limits.step}`);
    if (c.hint) parts.push(`hint: ${quoted(c.hint, q)}`);
    parts.push(`source: ${quoted(`${file}:${c.newLine}`, q)}`);
    parts.push(`onChange: (${typed ? `${param}: ${c.type}` : param}) => { ${c.name} = ${param}; }`);
    return `${pad}${c.name}: { ${parts.join(', ')} },`;
  };
  const label = name[0].toUpperCase() + name.slice(1).replace(/[-_]+/g, ' ');
  const block: string[] = [
    `// Live knobs (pixelriver editor knobs): the playtest window's Tune tab sets the values above while the game runs, and`,
    `// Keep changes writes them to ${savedRel}, laid over them here at the next start (dev and production). The min,`,
    `// max and step are first guesses: set them to what suits each value.`,
    `const ${knobsVar} = defineKnobs({`,
  ];
  for (const c of converted.filter((k) => k.group === null)) block.push(knob(c, unit));
  const groups: KnobGroup[] = [];
  for (const [raw, labelText] of scan.groups) {
    const key = keyOf.get(raw);
    const members = converted.filter((k) => key !== undefined && k.group === key);
    if (!key || !members.length) continue;
    groups.push({ key, label: labelText, knobs: members.length });
    block.push(`${unit}${key}: {`, `${unit}${unit}$label: ${quoted(labelText, q)},`, ...members.map((c) => knob(c, unit + unit)), `${unit}},`);
  }
  block.push(`}, { name: ${quoted(name, q)}, label: ${quoted(label, q)}, saved: ${savedVar}, source: ${quoted(file, q)}, sinks: [{ to: ${quoted('file', q)}, path: ${quoted(savedRel, q)} }, { to: ${quoted('agent', q)} }] })${semi}`);
  for (const c of converted) block.push(`${c.name} = ${knobsVar}.${c.group === null ? '' : `${c.group}.`}${c.name}${semi}`);

  const head = lines.slice(0, where.at);
  const rest = lines.slice(where.at);
  const top = where.after ? [...head, ...imports, ...rest] : [...head, ...imports, '', ...rest];
  while (top.length && !top[top.length - 1].trim()) top.pop();
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const out = `${bom}${[...top, '', ...block].join(eol)}${eol}`;

  const warnings: string[] = [];
  const json = typed ? jsonImportProblem(root) : null;
  if (json) warnings.push(json);
  const strings = converted.filter((c) => c.kind === 'string');
  if (typed && strings.length) warnings.push(`${count(strings.length, 'string constant')} (${strings.slice(0, 4).map((c) => c.name).join(', ')}${strings.length > 4 ? ', …' : ''}) ${strings.length === 1 ? 'is' : 'are'} now typed string: a site that needs the literal type (a union such as 'easy' | 'hard') no longer type-checks; the type check after --write finds it`);
  const names = new Set(converted.map((c) => c.name));
  const { reads: readOnce, notFollowed } = readOnceReads(root, file, text, names, surface.kitDirs);
  return { root, file, set: name, label, kit: kit.dir, saved: { path: savedRel, exists: savedExists, import: savedImport }, converted, kept, groups, readOnce, notFollowed, warnings, imports, block, text: out, shift: { at: where.at, added }, written: false };
}

/**
 * Write a planned rewrite: the saved file (`{}` when it is missing), then the module. The reads
 * in the module itself then name their lines in the rewritten file.
 */
export function applyEditorKnobs(plan: KnobsPlan): KnobsPlan {
  const savedAbs = path.join(plan.root, ...plan.saved.path.split('/'));
  if (!existsSync(savedAbs)) writeFileSync(savedAbs, '{}\n');
  writeFileSync(path.join(plan.root, ...plan.file.split('/')), plan.text);
  const moved = (line: number) => line + (line - 1 >= plan.shift.at ? plan.shift.added : 0);
  return { ...plan, readOnce: plan.readOnce.map((r) => (r.file === plan.file ? { ...r, line: moved(r.line) } : r)), written: true };
}

/** The plan (or what was written) as text: what changes, what is kept, the reads to fix, a preview and the next steps. */
export function formatEditorKnobs(plan: KnobsPlan) {
  const lines: string[] = [];
  const verb = plan.written ? 'converted' : 'would convert';
  lines.push(`${plan.file}: ${verb} ${count(plan.converted.length, 'constant')} into live knobs (set "${plan.set}"${plan.groups.length ? `, ${count(plan.groups.length, 'group')}: ${plan.groups.map((g) => `${g.label} ${g.knobs}`).join(', ')}` : ''})`);
  lines.push(`  export const NAME = <literal> → export let NAME (every import site keeps working: ES module bindings are live)`);
  lines.push(`  + import { defineKnobs } from the kit (${plan.kit}/index.js) and the saved file ${plan.saved.path}${plan.saved.exists ? '' : plan.written ? ' (created as {})' : ' (to be created as {})'}`);
  lines.push(`  + one defineKnobs block at the end: each knob's onChange sets its binding, and the saved values are laid over the bindings at the next start`);
  lines.push(`  the min, max and step of the ${count(plan.converted.filter((c) => c.limits).length, 'number')} are first guesses from each literal: set them to what suits each value`);
  if (plan.kept.length) {
    lines.push(`kept as constants (${plan.kept.length}):`);
    for (const k of plan.kept.slice(0, 12)) lines.push(`  ${plan.file}:${k.line} ${k.name}: ${k.reason}`);
    if (plan.kept.length > 12) lines.push(`  … ${plan.kept.length - 12} more`);
  }
  if (plan.readOnce.length) {
    lines.push(`read once (${plan.readOnce.length}): these copy a value at load${plan.readOnce.some((r) => r.what === 'field') ? ' or once per object' : ''}, so a change in the Tune tab never reaches them:`);
    for (const r of plan.readOnce.slice(0, 20)) lines.push(`  read once: ${r.file}:${r.line}: ${r.names.join(', ')} (${r.what === 'field' ? 'a class field initialiser' : 'a module-level variable'}): read it where it is used`);
    if (plan.readOnce.length > 20) lines.push(`  … ${plan.readOnce.length - 20} more`);
  }
  if (plan.notFollowed.length) {
    lines.push(`not followed (${plan.notFollowed.length}): ${plan.notFollowed.length === 1 ? 'an import' : 'imports'} through a path alias or a package name, which this check does not resolve, so a read once through ${plan.notFollowed.length === 1 ? 'it' : 'one'} is not listed above: check by hand what ${plan.notFollowed.length === 1 ? 'it reads' : 'each reads'} at load`);
    for (const r of plan.notFollowed.slice(0, 12)) lines.push(`  not followed: ${r.file}:${r.line}: '${r.spec}'`);
    if (plan.notFollowed.length > 12) lines.push(`  … ${plan.notFollowed.length - 12} more`);
  }
  for (const w of plan.warnings) lines.push(`warn: ${w}`);
  if (!plan.written) {
    lines.push('', 'preview:');
    for (const l of plan.imports) lines.push(`  + ${l}`);
    for (const c of plan.converted.slice(0, 3)) lines.push(`  ${plan.file}:${c.line} → export let ${c.name}${c.type !== c.kind ? `: ${c.type}` : ''} = ${c.literal}`);
    if (plan.converted.length > 3) lines.push(`  … ${plan.converted.length - 3} more`);
    const shown = plan.block.slice(3, 9);
    for (const l of shown) lines.push(`  + ${l}`);
    if (plan.block.length > 9) lines.push(`  + … ${plan.block.length - 9} more lines`);
  }
  lines.push('', 'next:');
  if (!plan.written) lines.push(`  1. pixelriver editor knobs ${plan.file} --write${plan.set !== 'tuning' ? ` --name ${plan.set}` : ''} applies it (only ${plan.file} and ${plan.saved.path} are written)`);
  else {
    lines.push(`  1. run the game's type check (npx tsc --noEmit) and its quick gate (pixelriver scenario run --quick): the same values at start, now live`);
    if (plan.readOnce.length) lines.push(`  2. fix the ${count(plan.readOnce.length, 'read')} above: read the name where it is used, or rebuild what it built in an onChange`);
    lines.push(`  ${plan.readOnce.length ? 3 : 2}. set the min, max and step of the knobs whose guesses do not suit them, then pixelriver editor shows the surface; the owner tunes them in pixelriver play (Tweaks, Tune)`);
  }
  return lines.join('\n');
}
