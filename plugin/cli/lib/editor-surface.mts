// What a game declares to the PixelRiver Editor, read from its source (no browser): the knob sets (`defineKnobs`), the
// entity types with their menu items, `entities`, the view, readouts, labelled actions and panels (`defineEditor`, the
// labelled `definePlaytest` actions the window shows in Live) and what ships (`ship: true`, `shipEditor()`).
// `pixelriver wiki lint` (lint-editor.mts), `pixelriver milestone close`, `pixelriver status` and `pixelriver audit ready`
// read it, so a game that declares nothing is told so at the moment it matters, not when the owner opens the window.
//
// A static read: it counts what the declarations' object literals spell out. A declaration or a part of one held in a
// variable (`defineKnobs(SCHEMA)`, `types: TYPES`, `{ types }`) is followed to the object literal it names in the same
// file or in the module it is imported from (a named or a default import: `export default { … }`, or a JSON module's
// object, `import defaults from './tuning.json' with { type: 'json' }`). A part built at run time (`types: makeTypes()`,
// a spread, a computed key) counts as one and is listed in `dynamic`, and so does a whole defineEditor declaration
// built at run time (`defineEditor(editorFor(level))`: `runtime`); the modules an unreadable knob schema comes from are
// listed in `opaque`. The play window's Tweaks tab and window.__playtest.editor.describe() stay the truth of what a
// running game declares.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { count } from './output.mts';
import { installedKit, kitCopyDirs } from './kit.mts';

/** One token of code: an identifier, a string or template, a number, a regular expression or punctuation, with its line (1-based). */
type Tok = { k: 'id' | 'str' | 'num' | 're' | 'p'; v: string; line: number };
/**
 * An object literal's entry: its key, the tokens of its value [from, to) and, for an object value, its parse.
 * `short`: shorthand `{ key }` (the value is the variable of that name); `dynamic`: a spread or a computed key.
 */
type Entry = { key: string; line: number; from: number; to: number; obj: Entry[] | null; dynamic: boolean; short: boolean };
/** A source file read for the surface: its project-relative posix path and its tokens. */
type Src = { rel: string; abs: string; t: Tok[] };
/** An object or array literal found for a value: the file and tokens it is in, and the index of its `{` or `[`. */
type Found = { src: Src; at: number };

/** A knob set as declared: its name, where, how many knobs and how many of them ship, and the knobs' key paths. */
export type SurfaceKnobSet = { name: string; file: string; line: number; knobs: number; ship: number; paths: string[]; dynamic: boolean };
/**
 * An entity type as declared: its name, where, how many menu items (`hasItems`: it says `items`, `items: []` too), whether
 * it ships, and whether the declarations allow creating and moving it.
 */
export type SurfaceType = { name: string; file: string; line: number; items: number; hasItems: boolean; ship: boolean; create: boolean; move?: boolean };
/** Line spans [from, to] of the knob schemas in one file (lint's feel rows: a constant defined inside one is a knob). */
export type KnobSpans = Map<string, Array<{ from: number; to: number }>>;

export type EditorSurface = {
  /** The game has the playtest kit (the editor lives in it); null: no kit, so no editor (an n/a game). */
  kit: string | null;
  /** Every copy of the kit in the game (project-relative, posix): never read as the game's code. */
  kitDirs: string[];
  /** Source files read. */
  files: number;
  knobSets: SurfaceKnobSet[];
  knobs: number;
  shipKnobs: number;
  types: SurfaceType[];
  items: number;
  /** A declaration gives `entities` (the things on the stage: Scene and Play | Edit). */
  entities: boolean;
  view: boolean;
  readouts: number;
  /** defineEditor actions plus the definePlaytest actions with a label (the window's Live buttons). */
  actions: number;
  panels: number;
  /** `shipEditor()` is called or something says `ship: true` (a shipped Settings menu, a builder). */
  ships: boolean;
  /** Parts built at run time, counted as one each. */
  dynamic: string[];
  /**
   * defineEditor declarations only run time can read (a call, a parameter, an object of spreads alone): each counts as
   * a declared part, so a game that declares its editor that way is not empty.
   */
  runtime: number;
  /**
   * The game's modules an unreadable knob schema comes from (project-relative, posix: `defineKnobs(makeSchema())` with
   * makeSchema imported, a default export built by a call): any constant in one may be a knob, so lint never calls one
   * a plain constant.
   */
  opaque: string[];
  /** Nothing to tune, place, watch or press: the play window's Tweaks tab holds only a notice. */
  empty: boolean;
  /** The knob schemas' line spans by file (project-relative, posix); a JSON module's schema spans its file. */
  spans: KnobSpans;
};

/** Folders never read: dependencies, vendored and built code (a kit copy is found by its files, wherever it is). */
const SKIP_DIRS = new Set(['node_modules', 'vendor', 'dist']);
const CODE_RE = /\.(?:[cm]?[jt]sx?)$/i;
const JSON_RE = /\.json$/i;
/** What an import's module path may leave out: its extension (a `.js` import of a `.ts` file too) or `/index`. */
const RESOLVE_EXTS = ['.ts', '.mts', '.tsx', '.js', '.mjs', '.jsx', '.cts', '.cjs'];
const MAX_FILES = 4000;
const MAX_BYTES = 2 * 1024 * 1024;
const DECLARATIONS_RE = /\b(?:defineKnobs|defineEditor|definePlaytest|shipEditor)\b/;

/** The files a copy of the playtest kit holds (plugin/kit, as kit add copies it), read once. */
let kitFileNames: Set<string> | null = null;
function kitFiles() {
  if (kitFileNames) return kitFileNames;
  try {
    kitFileNames = new Set(readdirSync(fileURLToPath(new URL('../../kit/', import.meta.url))));
  } catch {
    kitFileNames = new Set();
  }
  for (const f of ['index.js', 'playtest-core.js', 'editor-core.js', 'editor-ui.js', 'editor-gizmo.js', 'phaser.js', 'kit.json']) kitFileNames.add(f);
  return kitFileNames;
}

/**
 * The game's source files under src/ (declaration files and dependencies left out). A folder holding a copy of the
 * playtest kit (its playtest-core.js: the copy kit add wrote, or a stray one) has the kit's files left out, wherever it
 * is: the kit's own declarations are not the game's.
 */
function sourceFiles(root: string) {
  const out: string[] = [];
  const visit = (dir: string, depth: number) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    const kit = entries.some((e) => e.isFile() && e.name === 'playtest-core.js') ? kitFiles() : null;
    for (const e of entries) {
      if (out.length >= MAX_FILES) return;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name.startsWith('.') || SKIP_DIRS.has(e.name) || depth >= 12) continue;
        visit(abs, depth + 1);
      } else if (e.isFile() && CODE_RE.test(e.name) && !/\.d\.[cm]?ts$/i.test(e.name) && !kit?.has(e.name)) {
        try {
          if (statSync(abs).size <= MAX_BYTES) out.push(abs);
        } catch {
          // gone since the listing
        }
      }
    }
  };
  visit(path.join(root, 'src'), 0);
  return out.sort();
}

// --- tokens ----------------------------------------------------------------------------------------

/** Punctuation of more than one character, longest first (`<` and `>` stay single: type arguments nest them). */
const MULTI_PUNCT = ['...', '===', '!==', '??=', '&&=', '||=', '=>', '==', '!=', '?.', '??', '&&', '||', '**', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^='];
/** After these words a `/` starts a regular expression, not a division. */
const REGEX_AFTER = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const ID_RE = /[\p{ID_Start}$_][\p{ID_Continue}$\u200C\u200D]*/uy;
const NUM_RE = /(?:0[xXoObB][\da-fA-F_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d+)?)n?/y;
const SPACE_RE = /[ \t\r\f\v\u00A0\uFEFF\u2028\u2029]/;

/**
 * The tokens of a JavaScript or TypeScript text, comments left out: a string's or template's text (escapes as written,
 * a template's `${…}` parts inside it, nested templates and all), a regular expression literal whole (its `{`, `(` and
 * `//` are not code), identifiers, numbers and punctuation, each with its line.
 */
export function tokens(text: string): Tok[] {
  const out: Tok[] = [];
  const n = text.length;
  let line = 1;
  const linesIn = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (text.charCodeAt(k) === 10) line += 1;
  };
  /** The end (exclusive) of the string whose quote is at `at`; an unclosed one ends with its line. */
  const stringEnd = (at: number) => {
    const q = text[at];
    let k = at + 1;
    while (k < n) {
      const c = text[k];
      if (c === '\\') k += 2;
      else if (c === q) return k + 1;
      else if (c === '\n') return k;
      else k += 1;
    }
    return n;
  };
  /** The end (exclusive) of the code in a template's `${`, from `at` (just inside it) to its closing brace. */
  const codeEnd = (at: number): number => {
    let depth = 0;
    let k = at;
    while (k < n) {
      const c = text[k];
      if (c === '`') k = templateEnd(k);
      else if (c === '"' || c === '\'') k = stringEnd(k);
      else if (c === '/' && text[k + 1] === '/') k = text.indexOf('\n', k) < 0 ? n : text.indexOf('\n', k);
      else if (c === '/' && text[k + 1] === '*') k = text.indexOf('*/', k + 2) < 0 ? n : text.indexOf('*/', k + 2) + 2;
      else if (c === '{') {
        depth += 1;
        k += 1;
      } else if (c === '}') {
        if (depth === 0) return k + 1;
        depth -= 1;
        k += 1;
      } else k += 1;
    }
    return n;
  };
  /** The end (exclusive) of the template whose backtick is at `at`. */
  const templateEnd = (at: number): number => {
    let k = at + 1;
    while (k < n) {
      const c = text[k];
      if (c === '\\') k += 2;
      else if (c === '`') return k + 1;
      else if (c === '$' && text[k + 1] === '{') k = codeEnd(k + 2);
      else k += 1;
    }
    return n;
  };
  /** The end (exclusive) of the regular expression literal at `at`, or -1 when none closes on its line. */
  const regexEnd = (at: number) => {
    let k = at + 1;
    let inClass = false;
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
        if (k === at + 1) return -1;
        k += 1;
        while (k < n && /[a-z]/i.test(text[k])) k += 1;
        return k;
      } else k += 1;
    }
    return -1;
  };
  /** Does a `/` here start a regular expression (an operand is expected), rather than divide? */
  const operandNext = () => {
    const p = out[out.length - 1];
    if (!p) return true;
    if (p.k === 'id') return REGEX_AFTER.has(p.v);
    if (p.k === 'p') return !(p.v === ')' || p.v === ']' || p.v === '}' || p.v === '++' || p.v === '--');
    return false;
  };
  let i = 0;
  while (i < n) {
    const c = text[i];
    if (c === '\n') {
      line += 1;
      i += 1;
      continue;
    }
    if (SPACE_RE.test(c)) {
      i += 1;
      continue;
    }
    if (c === '/' && text[i + 1] === '/') {
      const e = text.indexOf('\n', i);
      i = e < 0 ? n : e;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      const e = text.indexOf('*/', i + 2);
      const end = e < 0 ? n : e + 2;
      linesIn(i, end);
      i = end;
      continue;
    }
    if (c === '"' || c === '\'') {
      const e = stringEnd(i);
      const closed = e - 1 > i && text[e - 1] === c;
      out.push({ k: 'str', v: text.slice(i + 1, closed ? e - 1 : e), line });
      linesIn(i, e);
      i = e;
      continue;
    }
    if (c === '`') {
      const e = templateEnd(i);
      out.push({ k: 'str', v: text.slice(i + 1, Math.max(i + 1, text[e - 1] === '`' ? e - 1 : e)), line });
      linesIn(i, e);
      i = e;
      continue;
    }
    if (c === '/' && operandNext()) {
      const e = regexEnd(i);
      if (e > 0) {
        out.push({ k: 're', v: text.slice(i, e), line });
        i = e;
        continue;
      }
    }
    ID_RE.lastIndex = i;
    const id = ID_RE.exec(text);
    if (id) {
      out.push({ k: 'id', v: id[0], line });
      i += id[0].length;
      continue;
    }
    if (/\d/.test(c) || (c === '.' && /\d/.test(text[i + 1] ?? ''))) {
      NUM_RE.lastIndex = i;
      const num = NUM_RE.exec(text);
      if (num) {
        out.push({ k: 'num', v: num[0], line });
        i += num[0].length;
        continue;
      }
    }
    const multi = MULTI_PUNCT.find((p) => text.startsWith(p, i) && !(p === '?.' && /\d/.test(text[i + 2] ?? '')));
    out.push({ k: 'p', v: multi ?? c, line });
    i += multi ? multi.length : 1;
  }
  return out;
}

// --- literals --------------------------------------------------------------------------------------

const OPEN: Record<string, string> = { '{': '}', '[': ']', '(': ')' };
const isOpen = (tok: Tok | undefined) => tok?.k === 'p' && Object.hasOwn(OPEN, tok.v);

/** The index of the bracket that closes the one at `at`, or -1 when the text ends first or closes it wrongly. */
function closeOf(t: Tok[], at: number) {
  const stack = [OPEN[t[at].v]];
  for (let i = at + 1; i < t.length; i++) {
    if (t[i].k !== 'p') continue;
    const v = t[i].v;
    if (Object.hasOwn(OPEN, v)) stack.push(OPEN[v]);
    else if (v === stack[stack.length - 1]) {
      stack.pop();
      if (!stack.length) return i;
    } else if (v === '}' || v === ']' || v === ')') return -1;
  }
  return -1;
}

/** What may stand inside type arguments (`Record<string, number>`, `Map<K, Array<{ a: T }>>`). */
const TYPE_ARG_TOKENS = new Set([',', '.', '|', '&', ':', ';', '?', '=>', '...', '[', ']', '(', ')', '{', '}', '<', '>']);
/** What may follow the `>` that closes type arguments: a call, an arrow, or the end of a value or type. */
const AFTER_TYPE_ARGS = new Set(['(', ')', ',', ';', '=', '=>', ']', '}', '>', '.', '|', '&', '[', '{']);

/**
 * The index of the `>` that closes type arguments opened by the `<` at `at` (after an identifier), or -1 when the `<`
 * is a comparison: only type-like tokens between them, and a call, an arrow or a value's end after.
 */
function typeArgsEnd(t: Tok[], at: number) {
  if (t[at - 1]?.k !== 'id') return -1;
  let depth = 0;
  for (let i = at; i < t.length && i < at + 200; i++) {
    const tok = t[i];
    if (tok.k === 'p') {
      if (tok.v === '<') depth += 1;
      else if (tok.v === '>') {
        depth -= 1;
        if (depth > 0) continue;
        const after = t[i + 1];
        return !after || (after.k === 'p' && AFTER_TYPE_ARGS.has(after.v)) || (after.k === 'id' && after.v === 'as') ? i : -1;
      } else if (isOpen(tok)) {
        const c = closeOf(t, i);
        if (c < 0) return -1;
        i = c;
      } else if (!TYPE_ARG_TOKENS.has(tok.v)) return -1;
    } else if (tok.k === 're') return -1;
  }
  return -1;
}

/** The end (exclusive) of the expression that starts at `from`: the next `,` or closing bracket at its own depth. */
function exprEnd(t: Tok[], from: number, limit: number) {
  for (let i = from; i < limit; i++) {
    if (t[i].k !== 'p') continue;
    const v = t[i].v;
    if (Object.hasOwn(OPEN, v)) {
      const c = closeOf(t, i);
      if (c < 0 || c >= limit) return limit;
      i = c;
    } else if (v === '<') {
      const c = typeArgsEnd(t, i);
      if (c > 0 && c < limit) i = c;
    } else if (v === ',' || v === '}' || v === ']' || v === ')') return i;
  }
  return limit;
}

/** Words that may stand before a method's name in an object literal (`async list() {}`, `get speed() {}`). */
const METHOD_MODIFIERS = new Set(['async', 'get', 'set', 'static']);

/** The entries of the object literal whose `{` is at `at` (null when it does not close). */
function objectAt(t: Tok[], at: number): Entry[] | null {
  const end = closeOf(t, at);
  if (end < 0) return null;
  const out: Entry[] = [];
  let i = at + 1;
  while (i < end) {
    const tok = t[i];
    if (tok.k === 'p' && tok.v === ',') {
      i += 1;
      continue;
    }
    // a spread or a computed key: built at run time
    if (tok.k === 'p' && (tok.v === '...' || tok.v === '[')) {
      const close = tok.v === '[' ? closeOf(t, i) : i;
      const e = close < 0 ? end : exprEnd(t, close + 1, end);
      out.push({ key: '...', line: tok.line, from: i, to: e, obj: null, dynamic: true, short: false });
      i = e;
      continue;
    }
    // `async list() {}`, `get speed() {}`: the method's name follows the word
    if (tok.k === 'id' && METHOD_MODIFIERS.has(tok.v) && (t[i + 1]?.k === 'id' || t[i + 1]?.k === 'str') && t[i + 2]?.v === '(') {
      i += 1;
      continue;
    }
    const isKey = tok.k === 'id' || tok.k === 'str' || tok.k === 'num';
    if (!isKey) {
      i = exprEnd(t, i + 1, end);
      continue;
    }
    const next = t[i + 1];
    if (next?.v === ':') {
      const from = i + 2;
      const to = exprEnd(t, from, end);
      out.push({ key: tok.v, line: tok.line, from, to, obj: valueObject(t, from, to), dynamic: false, short: false });
      i = to;
    } else if (next?.v === '(' || (next?.v === '<' && typeArgsEnd(t, i + 1) > 0)) {
      // a method: key() { … } (key<T>() { … } too)
      const open = next.v === '(' ? i + 1 : typeArgsEnd(t, i + 1) + 1;
      const params = t[open]?.v === '(' ? closeOf(t, open) : -1;
      let body = params < 0 ? -1 : params + 1;
      // a return type: key(): T { … }
      if (body > 0 && t[body]?.v === ':') while (body < end && t[body]?.v !== '{') body = t[body].v === '<' && typeArgsEnd(t, body) > 0 ? typeArgsEnd(t, body) + 1 : body + 1;
      const close = body > 0 && t[body]?.v === '{' ? closeOf(t, body) : params;
      out.push({ key: tok.v, line: tok.line, from: i, to: close < 0 ? end : close + 1, obj: null, dynamic: false, short: false });
      i = close < 0 ? end : close + 1;
    } else {
      // shorthand { key }, or { key = default } in a pattern: the value of the variable named key
      out.push({ key: tok.v, line: tok.line, from: i, to: i + 1, obj: null, dynamic: false, short: true });
      i = exprEnd(t, i + 1, end);
    }
  }
  return out;
}

/** An object value spelled out at [from, to): `{ … }`, or `{ … } as const` / `satisfies T`. */
function valueObject(t: Tok[], from: number, to: number): Entry[] | null {
  if (t[from]?.v !== '{') return null;
  const close = closeOf(t, from);
  if (close < 0 || close >= to) return null;
  const rest = t.slice(close + 1, to);
  if (rest.length && !(rest[0].k === 'id' && (rest[0].v === 'as' || rest[0].v === 'satisfies'))) return null;
  return objectAt(t, from);
}

/** The number of elements of the array literal whose `[` is at `at`; `spread`: one of them is `...x`. */
function arrayAt(t: Tok[], at: number): { n: number; spread: boolean } {
  const end = closeOf(t, at);
  if (end < 0) return { n: 0, spread: true };
  let n = 0;
  let spread = false;
  let i = at + 1;
  while (i < end) {
    if (t[i].v === ',') {
      i += 1;
      continue;
    }
    if (t[i].v === '...') spread = true;
    n += 1;
    i = exprEnd(t, i, end);
  }
  return { n, spread };
}

const entry = (list: Entry[] | null, key: string) => list?.find((e) => e.key === key && !e.dynamic) ?? null;
/** An entry's value as the literal `true` or `false`, else null. */
const boolOf = (t: Tok[], e: Entry | null) => (e && !e.short && e.to - e.from === 1 && t[e.from].k === 'id' && (t[e.from].v === 'true' || t[e.from].v === 'false') ? t[e.from].v === 'true' : null);
/** An entry's value as a string literal, else null. */
const strOf = (t: Tok[], e: Entry | null) => (e && !e.short && e.to - e.from === 1 && t[e.from].k === 'str' ? t[e.from].v : null);

/** The calls of `name(` (or `name<T>(`) in the tokens: the index of each call's `(`; definitions and signatures are not calls. */
function callsOf(t: Tok[], name: string) {
  const out: number[] = [];
  for (let i = 0; i < t.length - 1; i++) {
    if (t[i].k !== 'id' || t[i].v !== name) continue;
    if (t[i - 1]?.k === 'id' && t[i - 1].v === 'function') continue;
    let open = i + 1;
    if (t[open].v === '<') {
      const c = typeArgsEnd(t, open);
      if (c < 0) continue;
      open = c + 1;
    }
    if (t[open]?.v !== '(') continue;
    const close = closeOf(t, open);
    // a method definition (`defineKnobs(schema) { … }`) or a typed signature (`defineKnobs(schema: S): T;`)
    if (close >= 0 && t[close + 1]?.v === '{') continue;
    if (callArgs(t, open).some((a) => t[a.from].k === 'id' && (t[a.from + 1]?.v === ':' || (t[a.from + 1]?.v === '?' && t[a.from + 2]?.v === ':')))) continue;
    out.push(open);
  }
  return out;
}

/** The arguments of the call whose `(` is at `at`: each argument's first token index and its end. */
function callArgs(t: Tok[], at: number) {
  const end = closeOf(t, at);
  if (end < 0) return [];
  const out: Array<{ from: number; to: number }> = [];
  let i = at + 1;
  while (i < end) {
    const to = exprEnd(t, i, end);
    if (to > i) out.push({ from: i, to });
    i = to + 1;
  }
  return out;
}

/** The end (exclusive) of a value's expression without what it says about its type (`as const`, `satisfies T`, a trailing `!`). */
function bareEnd(t: Tok[], from: number, to: number) {
  for (let i = from; i < to; i++) {
    if (isOpen(t[i])) {
      const c = closeOf(t, i);
      if (c < 0 || c >= to) return to;
      i = c;
    } else if (i > from && t[i].k === 'id' && (t[i].v === 'as' || t[i].v === 'satisfies')) return i;
  }
  return t[to - 1]?.v === '!' ? to - 1 : to;
}

// --- following a name to its literal ---------------------------------------------------------------

/** The files read for one surface, by absolute path (tokens made once, when first needed). */
type Files = { root: string; byAbs: Map<string, Src | null> };

/** A file of the game, tokenized once (null when it is not a readable file of at most MAX_BYTES). */
function srcAt(files: Files, abs: string): Src | null {
  if (files.byAbs.has(abs)) return files.byAbs.get(abs) ?? null;
  let src: Src | null = null;
  try {
    const st = statSync(abs);
    if (st.isFile() && st.size <= MAX_BYTES) src = { rel: path.relative(files.root, abs).split(path.sep).join('/'), abs, t: tokens(readFileSync(abs, 'utf8')) };
  } catch {
    src = null;
  }
  files.byAbs.set(abs, src);
  return src;
}

/** The index of the `=` after a declared name at `j` (its type annotation `: T` skipped), or of what stands there. */
function afterType(t: Tok[], j: number) {
  if (t[j]?.v !== ':') return j;
  let k = j + 1;
  while (k < t.length && t[k].v !== '=' && t[k].v !== ';') {
    if (isOpen(t[k])) {
      const c = closeOf(t, k);
      if (c < 0) break;
      k = c;
    }
    k += 1;
  }
  return k;
}

const isDecl = (tok: Tok | undefined) => tok?.k === 'id' && (tok.v === 'const' || tok.v === 'let' || tok.v === 'var');

/** Where `name` is given an object or array literal in the file: `const|let|var name (: Type)? = {`, or `name = [` (not a member); the literal's index. */
function assignedIn(t: Tok[], name: string) {
  let plain = -1;
  for (let i = 0; i < t.length - 2; i++) {
    if (t[i].k !== 'id' || t[i].v !== name) continue;
    const prev = t[i - 1];
    if (prev?.v === '.' || prev?.v === '?.') continue;
    const decl = isDecl(prev);
    const j = decl ? afterType(t, i + 1) : i + 1;
    if (t[j]?.v !== '=' || (t[j + 1]?.v !== '{' && t[j + 1]?.v !== '[')) continue;
    if (decl) return j + 1;
    if (plain < 0) plain = j + 1;
  }
  return plain;
}

/** Words that start a statement: an initializer read without semicolons ends before one. */
const STATEMENT_WORDS = new Set(['const', 'let', 'var', 'function', 'class', 'export', 'import', 'return', 'if', 'for', 'while', 'switch', 'throw']);

/** The initializer of `const|let|var name (: Type)? = <expression>` in the file: its tokens [from, to), or null. */
function declaredExpr(t: Tok[], name: string): { from: number; to: number } | null {
  for (let i = 1; i < t.length - 2; i++) {
    if (t[i].k !== 'id' || t[i].v !== name || !isDecl(t[i - 1])) continue;
    const j = afterType(t, i + 1);
    if (t[j]?.v !== '=') continue;
    let to = j + 1;
    for (; to < t.length; to++) {
      const tok = t[to];
      if (isOpen(tok)) {
        const c = closeOf(t, to);
        if (c < 0) return { from: j + 1, to: t.length };
        to = c;
      } else if (tok.k === 'p' && (tok.v === ';' || tok.v === ',' || tok.v === ')' || tok.v === ']' || tok.v === '}')) break;
      else if (to > j + 1 && tok.k === 'id' && STATEMENT_WORDS.has(tok.v)) break;
    }
    return { from: j + 1, to };
  }
  return null;
}

/** The specifier of the import clause that goes on at `k`: `from '…'`, `, { … } from '…'` or `, * as ns from '…'`. */
function specAfter(t: Tok[], k: number): string | null {
  let at = k;
  if (t[at]?.v === ',') {
    if (t[at + 1]?.v === '{') {
      const c = closeOf(t, at + 1);
      if (c < 0) return null;
      at = c + 1;
    } else if (t[at + 1]?.v === '*' && t[at + 2]?.v === 'as' && t[at + 3]?.k === 'id') at += 4;
    else return null;
  }
  return t[at]?.k === 'id' && t[at].v === 'from' && t[at + 1]?.k === 'str' ? t[at + 1].v : null;
}

/**
 * The module an import gives `name` from: its specifier and the name it has there (`import { A as name }`), or
 * `default` for a default import (`import name from '…'`, `import name, { … } from '…'`).
 */
function importOf(t: Tok[], name: string): { spec: string; orig: string } | null {
  for (let i = 0; i < t.length; i++) {
    if (t[i].k !== 'id' || t[i].v !== 'import') continue;
    let j = i + 1;
    if (t[j]?.k === 'id' && t[j].v === 'type' && t[j + 1]?.v !== 'from' && t[j + 1]?.v !== ',') j += 1;
    // `import def from '…'`, `import def, { … } from '…'`: the module's default export
    if (t[j]?.k === 'id' && (t[j + 1]?.v === 'from' || t[j + 1]?.v === ',')) {
      if (t[j].v === name) {
        const spec = specAfter(t, j + 1);
        if (spec !== null) return { spec, orig: 'default' };
      }
      if (t[j + 1].v !== ',') continue;
      j += 2;
    }
    if (t[j]?.v !== '{') continue;
    const end = closeOf(t, j);
    if (end < 0 || t[end + 1]?.v !== 'from' || t[end + 2]?.k !== 'str') continue;
    for (let k = j + 1; k < end; k++) {
      if (t[k].k !== 'id' || (t[k].v === 'type' && t[k + 1]?.k === 'id')) continue;
      const aliased = t[k + 1]?.v === 'as' && t[k + 2]?.k === 'id';
      if ((aliased ? t[k + 2].v : t[k].v) === name) return { spec: t[end + 2].v, orig: t[k].v };
      if (aliased) k += 2;
    }
  }
  return null;
}

/**
 * The file a relative import names (`./tuning`, `./tuning.js` for tuning.ts, `./tuning/` for its index, `./tuning.json`
 * for a JSON module), under the root.
 */
function resolveImport(files: Files, from: Src, spec: string): Src | null {
  if (!spec.startsWith('.')) return null;
  const base = path.resolve(path.dirname(from.abs), spec);
  if (path.relative(files.root, base).startsWith('..')) return null;
  if (JSON_RE.test(base)) return existsSync(base) ? srcAt(files, base) : null;
  const stem = base.replace(/\.(?:[cm]?js|jsx)$/i, '');
  const candidates = [base, ...RESOLVE_EXTS.map((x) => stem + x), ...RESOLVE_EXTS.map((x) => path.join(base, `index${x}`))];
  for (const c of candidates) if (CODE_RE.test(c) && existsSync(c)) return srcAt(files, c);
  return null;
}

/** What may follow `export default NAME` when NAME is the value itself, not a call or a member of it. */
const AFTER_CALLEE = new Set(['(', '.', '?.', '[', '<', '`']);

/**
 * A module's default export as a literal: a JSON module's object or array, `export default { … }`, or `export default
 * NAME` with NAME assigned a literal in the module. Null for one built at run time (`export default makeSchema()`).
 */
function defaultExport(src: Src): Found | null {
  const t = src.t;
  if (JSON_RE.test(src.abs)) return t[0]?.k === 'p' && (t[0].v === '{' || t[0].v === '[') && closeOf(t, 0) === t.length - 1 ? { src, at: 0 } : null;
  for (let i = 0; i < t.length - 2; i++) {
    if (t[i].k !== 'id' || t[i].v !== 'export' || t[i + 1].k !== 'id' || t[i + 1].v !== 'default') continue;
    const v = t[i + 2];
    if (v.k === 'p' && (v.v === '{' || v.v === '[')) return { src, at: i + 2 };
    if (v.k !== 'id' || (t[i + 3]?.k === 'p' && AFTER_CALLEE.has(t[i + 3].v))) return null;
    const at = assignedIn(t, v.v);
    return at >= 0 ? { src, at } : null;
  }
  return null;
}

/**
 * The object or array literal a value at [from, to) of `src` names: itself, or the variable it names (an identifier,
 * or a shorthand key) assigned one in the same file or in the module it is imported from (a named import, or a default
 * one: defaultExport). Null for anything built at run time (a call, a spread, a parameter).
 */
function literalOf(files: Files, src: Src, from: number, to: number): Found | null {
  const t = src.t;
  const end = bareEnd(t, from, to);
  if ((t[from]?.v === '{' || t[from]?.v === '[') && closeOf(t, from) === end - 1) return { src, at: from };
  if (end - from !== 1 || t[from].k !== 'id') return null;
  const name = t[from].v;
  const here = assignedIn(t, name);
  if (here >= 0) return { src, at: here };
  const imp = importOf(t, name);
  const there = imp ? resolveImport(files, src, imp.spec) : null;
  if (!there || !imp) return null;
  if (imp.orig === 'default') return defaultExport(there);
  // one module away only: a re-export (`export { X } from './y'`) reads as built at run time
  const at = assignedIn(there.t, imp.orig);
  return at >= 0 ? { src: there, at } : null;
}

/**
 * For a knob schema (or a part of one) at [from, to) of `src` this read cannot follow to its literal
 * (`defineKnobs(makeSchema(level))`, `{ ...BASE }`): each object literal an identifier in it names counts as schema (its
 * span is added: `structuredClone(DEFAULTS)`), and each game module an identifier in it is imported from is opaque
 * (listed in `s.opaque`: any constant in it may be a knob). A variable declared here with an expression
 * (`const SCHEMA = build()`) is read through its initializer, once. Object keys and members are not identifiers here.
 */
function markUnread(files: Files, s: EditorSurface, src: Src, from: number, to: number, depth = 0) {
  const t = src.t;
  const seen = new Set<string>();
  for (let i = from; i < to; i++) {
    const tok = t[i];
    if (tok.k !== 'id' || seen.has(tok.v) || t[i - 1]?.v === '.' || t[i - 1]?.v === '?.' || t[i + 1]?.v === ':') continue;
    seen.add(tok.v);
    const lit = literalOf(files, src, i, i + 1);
    if (lit) {
      if (lit.src.t[lit.at].v === '{') addSpan(s, lit);
      continue;
    }
    const imp = importOf(t, tok.v);
    const there = imp ? resolveImport(files, src, imp.spec) : null;
    if (there) {
      // the kit's own files are never the game's (its defineKnobs helpers included)
      const inKit = s.kitDirs.some((d) => d !== '.' && there.rel.startsWith(`${d}/`));
      if (!inKit && !s.opaque.includes(there.rel)) s.opaque.push(there.rel);
      continue;
    }
    const init = depth === 0 ? declaredExpr(t, tok.v) : null;
    if (init) markUnread(files, s, src, init.from, init.to, depth + 1);
  }
}

/** An object literal found for a value, parsed. */
type FoundObject = { found: Found; obj: Entry[] };

/** The object literal a value at [from, to) is or names (literalOf), parsed; null for an array or anything built at run time. */
function objectOf(files: Files, src: Src, from: number, to: number): FoundObject | null {
  const found = literalOf(files, src, from, to);
  if (!found || found.src.t[found.at].v !== '{') return null;
  const obj = objectAt(found.src.t, found.at);
  return obj ? { found, obj } : null;
}

/** An entry's value as the object literal it is or names (a shorthand key names the variable of its name). */
function entryObject(files: Files, src: Src, e: Entry | null): FoundObject | null {
  if (!e || e.dynamic) return null;
  if (e.obj) return { found: { src, at: e.from }, obj: e.obj };
  return objectOf(files, src, e.from, e.to);
}

/** Does a found literal say `ship: true` anywhere inside it? */
function foundShips(f: Found) {
  const close = closeOf(f.src.t, f.at);
  return saysShip(f.src.t, f.at, close < 0 ? f.src.t.length : close);
}

// --- the surface -----------------------------------------------------------------------------------

/** Any `ship: true` in the tokens [from, to) (a shipped type, action, readout, panel or launcher). */
function saysShip(t: Tok[], from: number, to: number) {
  for (let i = from; i < to - 2; i++) if (t[i].k === 'id' && t[i].v === 'ship' && t[i + 1].v === ':' && t[i + 2].v === 'true') return true;
  return false;
}

/** Record a knob schema's line span (a constant defined inside it is a knob: lint-editor's feel rows). */
function addSpan(s: EditorSurface, found: Found) {
  const close = closeOf(found.src.t, found.at);
  const span = { from: found.src.t[found.at].line, to: found.src.t[close < 0 ? found.at : close].line };
  const list = s.spans.get(found.src.rel) ?? [];
  if (!list.some((x) => x.from === span.from && x.to === span.to)) list.push(span);
  s.spans.set(found.src.rel, list);
}

/** The knobs of a schema object: leaf key paths, how many ship (a knob's own `ship` wins over its group's `$ship`, a group's over the set's), and whether a part is built at run time. */
function knobsOf(files: Files, s: EditorSurface, src: Src, obj: Entry[], prefix: string, ship: boolean, out: { paths: string[]; ship: number; dynamic: boolean }, depth = 0) {
  const t = src.t;
  const groupShip = boolOf(t, entry(obj, '$ship')) ?? ship;
  for (const e of obj) {
    if (e.key.startsWith('$')) continue;
    if (e.dynamic) {
      // `...BASE`, `[KEY]: …`: counted as one; what it names is schema all the same (markUnread)
      out.dynamic = true;
      markUnread(files, s, src, e.from, e.to);
      continue;
    }
    const p = prefix ? `${prefix}.${e.key}` : e.key;
    // a group held in a variable (`player: PLAYER`): followed, its literal is part of the schema
    const named = !e.obj && depth < 8 ? entryObject(files, src, e) : null;
    const node = e.obj ?? named?.obj ?? null;
    const nodeSrc = named ? named.found.src : src;
    // a spec ({ value, … }) is one knob; any other plain object is a group (the kit's rule: editor-core.js walkSchema)
    if (node && !entry(node, 'value')) {
      if (named) addSpan(s, named.found);
      knobsOf(files, s, nodeSrc, node, p, groupShip, out, depth + 1);
      continue;
    }
    out.paths.push(p);
    if ((node ? boolOf(nodeSrc.t, entry(node, 'ship')) : null) ?? groupShip) out.ship += 1;
  }
}

// The kit merges editor declarations. The entity provider can come after the types.
type Placement = { shared: boolean; writable: boolean; inherits: SurfaceType[] };

/** One entity type of a declaration's `types`, from its spec (inline, or the variable it names). */
function readType(files: Files, ts: Src, ty: Entry, s: EditorSurface, placement: Placement) {
  const spec = entryObject(files, ts, ty);
  if (!spec) {
    // `pickup: makePickup()`: its items cannot be read, so none are asked for
    s.dynamic.push(`${ts.rel}:${ty.line} entity type "${ty.key}"`);
    s.types.push({ name: ty.key, file: ts.rel, line: ty.line, items: 0, hasItems: true, ship: false, create: false });
    return;
  }
  const ss = spec.found.src;
  const itemsEntry = entry(spec.obj, 'items');
  const list = itemsEntry ? literalOf(files, ss, itemsEntry.from, itemsEntry.to) : null;
  const arr = list && list.src.t[list.at].v === '[' ? arrayAt(list.src.t, list.at) : null;
  if (itemsEntry && (!arr || arr.spread)) s.dynamic.push(`${ss.rel}:${itemsEntry.line} items of "${ty.key}"`);
  const create = entry(spec.obj, 'create');
  const transform = entry(spec.obj, 'transform');
  const axes = entryObject(files, ss, transform);
  const move = axes && entry(axes.obj, 'move');
  const type: SurfaceType = {
    name: ty.key, file: ts.rel, line: ty.line, items: arr ? arr.n : itemsEntry ? 1 : 0,
    hasItems: Boolean(itemsEntry), ship: boolOf(ss.t, entry(spec.obj, 'ship')) === true,
    create: Boolean(create) && boolOf(ss.t, create) !== false,
    move: boolOf(ss.t, transform) === true || Boolean(axes && move && boolOf(axes.found.src.t, move) !== false),
  };
  if (!create) placement.inherits.push(type);
  s.types.push(type);
}

/** The parts a defineEditor declaration may declare (`view` and `name` declare nothing to tune, place, watch or press). */
const EDITOR_PARTS = ['types', 'entities', 'readouts', 'actions', 'panels'];

/** One defineEditor declaration (its object found): types, entities, view, readouts, actions, panels and what ships. */
function readEditor(files: Files, decl: FoundObject, s: EditorSurface, placement: Placement) {
  const d = decl.obj;
  const ds = decl.found.src;
  if (foundShips(decl.found)) s.ships = true;
  if (d.some((e) => e.dynamic)) {
    s.dynamic.push(`${ds.rel}:${ds.t[decl.found.at].line} defineEditor (a spread or computed key)`);
    // `defineEditor({ ...parts })`: only run time knows what it declares, but it declares something
    if (!EDITOR_PARTS.some((key) => entry(d, key))) s.runtime += 1;
  }
  const typesEntry = entry(d, 'types');
  const types = entryObject(files, ds, typesEntry);
  if (types) {
    if (types.found.src !== ds && foundShips(types.found)) s.ships = true;
    for (const ty of types.obj) {
      if (!ty.dynamic) {
        readType(files, types.found.src, ty, s, placement);
        continue;
      }
      s.dynamic.push(`${types.found.src.rel}:${ty.line} entity types (a spread or computed key)`);
      s.types.push({ name: '…', file: types.found.src.rel, line: ty.line, items: 0, hasItems: true, ship: false, create: false });
    }
  } else if (typesEntry) {
    s.dynamic.push(`${ds.rel}:${typesEntry.line} entity types`);
    s.types.push({ name: '…', file: ds.rel, line: typesEntry.line, items: 0, hasItems: true, ship: false, create: false });
  }
  const entities = entry(d, 'entities');
  if (entities) {
    s.entities = true;
    const provider = entryObject(files, ds, entities);
    placement.shared = Boolean(provider && entry(provider.obj, 'create'));
    placement.writable = Boolean(provider && entry(provider.obj, 'set'));
  }
  if (entry(d, 'view')) s.view = true;
  const size = (key: string) => {
    const e = entry(d, key);
    if (!e) return 0;
    const part = entryObject(files, ds, e);
    if (!part) {
      s.dynamic.push(`${ds.rel}:${e.line} ${key}`);
      return 1;
    }
    if (part.found.src !== ds && foundShips(part.found)) s.ships = true;
    const built = part.obj.some((x) => x.dynamic);
    if (built) s.dynamic.push(`${part.found.src.rel}:${e.line} ${key} (a spread or computed key)`);
    return part.obj.filter((x) => !x.dynamic).length + (built ? 1 : 0);
  };
  s.readouts += size('readouts');
  s.actions += size('actions');
  s.panels += size('panels');
}

/** What one file declares, merged into `s`. */
function readDeclarations(files: Files, src: Src, s: EditorSurface, placement: Placement) {
  const t = src.t;
  const rel = src.rel;
  for (const at of callsOf(t, 'defineKnobs')) {
    const [schema, opts] = callArgs(t, at);
    if (!schema) continue;
    const o = opts ? objectOf(files, src, opts.from, opts.to) : null;
    const name = (o ? strOf(o.found.src.t, entry(o.obj, 'name')) : null) ?? 'tuning';
    const found = objectOf(files, src, schema.from, schema.to);
    const got = { paths: [] as string[], ship: 0, dynamic: !found };
    if (found) {
      knobsOf(files, s, found.found.src, found.obj, '', (o ? boolOf(o.found.src.t, entry(o.obj, 'ship')) : null) ?? false, got);
      addSpan(s, found.found);
    } else markUnread(files, s, src, schema.from, schema.to);
    if (got.dynamic) s.dynamic.push(`${rel}:${t[at].line} knob set "${name}"${found ? ' (a spread or computed key)' : ''}`);
    s.knobSets.push({ name, file: rel, line: t[at].line, knobs: got.paths.length || (got.dynamic ? 1 : 0), ship: got.ship, paths: got.paths, dynamic: got.dynamic });
  }
  for (const at of callsOf(t, 'defineEditor')) {
    const [arg] = callArgs(t, at);
    const decl = arg ? objectOf(files, src, arg.from, arg.to) : null;
    if (decl) readEditor(files, decl, s, placement);
    else {
      // `defineEditor(editorFor(level))`, a parameter, an object built elsewhere: declared, but only run time reads it
      s.dynamic.push(`${rel}:${t[at].line} defineEditor`);
      if (arg) s.runtime += 1;
    }
  }
  for (const at of callsOf(t, 'definePlaytest')) {
    const [arg] = callArgs(t, at);
    const def = arg ? objectOf(files, src, arg.from, arg.to) : null;
    const actions = def ? entryObject(files, def.found.src, entry(def.obj, 'actions')) : null;
    if (!actions) continue;
    for (const a of actions.obj) {
      const spec = entryObject(files, actions.found.src, a);
      if (spec && entry(spec.obj, 'label')) s.actions += 1;
    }
  }
  if (callsOf(t, 'shipEditor').length) s.ships = true;
}

/** Every copy of the kit in the game: the installed one first (kit add's manifest), then any other (playtest-core.js). */
function kitCopies(root: string) {
  const kit = installedKit(root);
  const dirs = kitCopyDirs(root);
  const first = kit?.dir ?? dirs[0] ?? null;
  return { kit: first, kitDirs: [...new Set([...(first ? [first] : []), ...dirs])] };
}

/** What the game at `root` declares to the editor (a static read of src/: see the top of this file). */
export function editorSurface(root: string): EditorSurface {
  const { kit, kitDirs } = kitCopies(root);
  const s: EditorSurface = { kit, kitDirs, files: 0, knobSets: [], knobs: 0, shipKnobs: 0, types: [], items: 0, entities: false, view: false, readouts: 0, actions: 0, panels: 0, ships: false, dynamic: [], runtime: 0, opaque: [], empty: true, spans: new Map() };
  const files: Files = { root: path.resolve(root), byAbs: new Map() };
  const placement: Placement = { shared: false, writable: false, inherits: [] };
  for (const abs of sourceFiles(files.root)) {
    let text;
    try {
      text = readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    s.files += 1;
    if (!DECLARATIONS_RE.test(text)) continue;
    let src = files.byAbs.get(abs) ?? null;
    if (!src) {
      src = { rel: path.relative(files.root, abs).split(path.sep).join('/'), abs, t: tokens(text) };
      files.byAbs.set(abs, src);
    }
    readDeclarations(files, src, s, placement);
  }
  if (placement.shared) for (const type of placement.inherits) type.create = true;
  if (!placement.writable) for (const type of s.types) type.move = false;
  s.knobs = s.knobSets.reduce((n, k) => n + k.knobs, 0);
  s.shipKnobs = s.knobSets.reduce((n, k) => n + k.ship, 0);
  s.items = s.types.reduce((n, ty) => n + ty.items, 0);
  if (s.shipKnobs || s.types.some((ty) => ty.ship)) s.ships = true;
  s.empty = !s.knobs && !s.types.length && !s.entities && !s.readouts && !s.actions && !s.panels && !s.runtime;
  return s;
}

/**
 * The surface in one line: "24 knobs in 2 sets (4 ship), 2 entity types (crate: 2 items, robot: 3 items), 3
 * readouts, 4 actions" (and "1 declaration built at run time" for a defineEditor only run time reads), or "nothing
 * declared" for an empty one.
 */
export function surfaceText(s: EditorSurface) {
  if (s.empty) return 'nothing declared (no knobs, entity types, readouts or labelled actions)';
  const parts: string[] = [];
  if (s.knobs) parts.push(`${count(s.knobs, 'knob')} in ${count(s.knobSets.length, 'set')}${s.shipKnobs ? ` (${s.shipKnobs} ship)` : ''}`);
  else parts.push('no knobs');
  if (s.types.length) {
    const named = s.types.slice(0, 4).map((ty) => `${ty.name}: ${count(ty.items, 'item')}`).join(', ');
    parts.push(`${count(s.types.length, 'entity type')} (${named}${s.types.length > 4 ? ', …' : ''})`);
  } else parts.push('no entity types');
  if (s.readouts) parts.push(count(s.readouts, 'readout'));
  if (s.actions) parts.push(count(s.actions, 'action'));
  if (s.panels) parts.push(count(s.panels, 'panel'));
  if (s.runtime) parts.push(`${count(s.runtime, 'declaration')} built at run time`);
  return parts.join(', ');
}

/** Is line `line` of `file` inside one of the knob schemas of `spans`? */
export function inKnobSchema(spans: KnobSpans, file: string, line: number) {
  return (spans.get(file) ?? []).some((sp) => line >= sp.from && line <= sp.to);
}
