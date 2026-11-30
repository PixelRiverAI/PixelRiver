// The source scanner the quick check stands on. A JavaScript or TypeScript file becomes its shape: each function's
// text hash keyed by the name Chromium's precise coverage reports for it (V8's functionName: the bare name of a
// declaration, method, accessor as `get x`, constructor as its class, or a function or arrow assigned to a name), each
// top-level value's text hash keyed by its name or path, and one hash of everything else (`rest`). A recorded scan
// and the current one then tell which functions a change touched and which values it changed; a change in `rest`
// sends the quick check back to file level.
//
// Conservatism is the rule: text the scanner is unsure about stays in `rest`, never in a function or a value. A
// function it cannot delimit or name is not keyed (its text stays in its enclosing function or in `rest`); a value is
// kept only when its text holds no function; a key that appears twice as a value is dropped. Nested functions are
// keyed too, and their text also counts in the function around them.
//
// Beside the hashes, the words each part reads (never recorded, always from the file as it is now): a function's,
// a value's, and the rest's, where a name is only declared (a declarator, an object or class key, a class name),
// bound by an import or export clause, or written in a type declaration does not count as read. And the aliases the
// import and export clauses make (`JUMP_V as JV`, a default import, `* as NS`), so the quick check can follow a value
// to the words that carry it, with the module each namespace binds and the modules a file loads (a namespace of a
// module that cannot reach the changed file holds none of its values). They add no hash: FN_SCAN_VERSION stays.
//
// One tokenizer (comments, strings, templates with nested `${}`, regex literals told from division by the token
// before them) and a bracket stack (null when brackets do not balance), then head patterns over the tokens.
import { createHash } from 'node:crypto';
import path from 'node:path';

export const FN_SCAN_VERSION = 1;

/**
 * A file's shape. fns: function key (its name, `name#2` for the second function of that name in source order) to the
 * hash of its text. tops: value key (`NAME` for a top-level const, let or var; `Class.field` for a class at the top
 * level; `NAME.a.b` for a leaf of an object literal assigned at top level) to the hash of its value text. rest: the
 * hash of the text in neither (and of anything keyed `__proto__`). mentions: function key to the distinct identifier
 * words its text contains. topMentions: value key to the words of its value text. restMentions: the words the rest
 * reads (declared names, import and export clauses and type declarations left out). aliases: [from, to] for each
 * name an import or export clause binds under another (`a as b`: [a, b]; a default import X: ['default', X]; a
 * namespace `* as NS`: ['*', NS]). namespaces: [NS, specifier] for each namespace an import or export clause binds
 * (`import * as NS from './x.ts'`: ['NS', './x.ts']), in source order; defaults: [X, specifier] the same way for each
 * module default an import or export clause binds to a name (`import X from './hp.json'`, `export { default as X } from
 * './hp.json'`); imports: the specifier of every module the file loads (an import or export clause's `from`, a bare `import './x.ts'`, an `import('./x.ts')` of a plain string),
 * with '' for one that cannot be told (a dynamic import of anything else, `import.meta.glob`, an import or export
 * clause the scanner cannot read), each once, sorted.
 */
export type SourceShape = {
  v: number; fns: Record<string, string>; tops: Record<string, string>; rest: string; mentions: Record<string, string[]>;
  topMentions: Record<string, string[]>; restMentions: string[]; aliases: Array<[string, string]>;
  namespaces: Array<[string, string]>; defaults: Array<[string, string]>; imports: string[];
};

const SOURCE_EXT = new Set(['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.jsx', '.tsx']);

/** What literalTokens puts in place of every literal: no real token reads this way. */
const LITERAL = '<literal>';

/** Hashes cover text with CRLF line ends as LF, the rule eolNormalized (scenario-runs.mts) keeps for file hashes. */
const lf = (text: string) => text.replace(/\r\n/g, '\n');
const hash = (text: string) => createHash('sha1').update(text).digest('hex').slice(0, 16);

// --- tokens -----------------------------------------------------------------------------------------------------

/**
 * id: identifiers and keywords (`#name` too); tpl: a template without substitutions; part: a piece of one with them;
 * open: a quote with no closing quote on its line (an apostrophe in JSX text), up to the line's end: never a literal.
 */
type Kind = 'id' | 'num' | 'str' | 'open' | 'tpl' | 'part' | 'regex' | 'p';
/** s, e: offsets in the text; nl: a line break before it; d: how many brackets enclose it (a bracket: those outside it). */
type Tok = { k: Kind; v: string; s: number; e: number; nl: boolean; d: number };
/** match: for a bracket, the index of its partner; -1 for every other token. */
type Lexed = { toks: Tok[]; match: Int32Array };

const PUNCT = ['>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=', '=>', '==', '!=', '<=', '>=',
  '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '**', '<<', '>>'];
const OPEN_OF: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
/**
 * After these words a `/` starts a regex literal; after any other word it divides (and after `of` only in a for-of
 * head: regexAllowed).
 */
const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'case', 'delete', 'void', 'throw', 'new', 'in', 'instanceof', 'do', 'else', 'yield', 'await']);
const NUMBER = /(?:0[xX][\da-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?)n?/y;
const WORD = /#?[\p{ID_Start}_$][\p{ID_Continue}$\u200c\u200d]*/uy;
const FLAGS = /[\p{ID_Continue}$]*/uy;
const WORDS_IN_TEXT = /[\p{ID_Start}_$][\p{ID_Continue}$]*/gu;
/** Marks a `${` on the bracket stack: its `}` resumes the template. */
const TEMPLATE = -1;

function lex(text: string): Lexed | null {
  const toks: Tok[] = [];
  const open: number[] = [];
  const pairs: number[] = [];
  const n = text.length;
  let i = 0;
  let nl = false;
  const push = (k: Kind, s: number, e: number) => {
    toks.push({ k, v: text.slice(s, e), s, e, nl, d: open.length });
    nl = false;
  };
  /** A template piece from s (its backtick, or the `}` closing a substitution); the index after it, null unclosed. */
  const piece = (s: number, head: boolean): number | null => {
    for (let j = s + 1; j < n; j++) {
      const c = text[j];
      if (c === '\\') j++;
      else if (c === '`') {
        push(head ? 'tpl' : 'part', s, j + 1);
        return j + 1;
      } else if (c === '$' && text[j + 1] === '{') {
        push('part', s, j + 2);
        open.push(TEMPLATE);
        return j + 2;
      }
    }
    return null;
  };
  /**
   * Whether a `/` here starts a regex. A line start is a regex context only when the token before cannot end an
   * expression: after a name, a literal, `)`, `]` or `}` the line break does not end the statement (`total\n / count`
   * divides), and reading it as a regex would hide the words between the slashes from literalTokens. `of` starts one
   * only as a for-of head's (after a binding name, `]` or `}` on its line): elsewhere it is a variable that divides.
   */
  const regexAllowed = () => {
    const prev = toks.at(-1);
    if (!prev) return true;
    if (prev.k === 'p') return !(prev.v === ')' || prev.v === ']' || prev.v === '++' || prev.v === '--' || (nl && prev.v === '}'));
    if (prev.k === 'id') return REGEX_AFTER_WORD.has(prev.v) || (prev.v === 'of' && forOfHead(toks.at(-2), prev));
    return prev.k === 'part' && prev.v.endsWith('${');
  };
  const forOfHead = (before: Tok | undefined, of: Tok) =>
    !!before && !of.nl && ((before.k === 'id' && !RESERVED.has(before.v)) || (before.k === 'p' && (before.v === ']' || before.v === '}')));
  /** The end of a regex literal starting at i, or null when none closes on its line (then the `/` divides). */
  const regexEnd = (from: number): number | null => {
    let inClass = false;
    for (let j = from + 1; j < n; j++) {
      const c = text[j];
      if (c === '\n') return null;
      if (c === '\\') j++;
      else if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) {
        FLAGS.lastIndex = j + 1;
        FLAGS.exec(text);
        return FLAGS.lastIndex;
      }
    }
    return null;
  };
  while (i < n) {
    const c = text[i];
    if (c === '\n') {
      nl = true;
      i++;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r' || /\s/.test(c)) {
      i++;
      continue;
    }
    if ((c === '/' && text[i + 1] === '/') || (i === 0 && c === '#' && text[1] === '!')) {
      const j = text.indexOf('\n', i);
      i = j === -1 ? n : j;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      const j = text.indexOf('*/', i + 2);
      if (j === -1) return null;
      if (text.slice(i, j).includes('\n')) nl = true;
      i = j + 2;
      continue;
    }
    if (c === '"' || c === "'") {
      // a string ends at its quote, or (unterminated, as in JSX text) at the line's end: then it is no literal but
      // text the scanner cannot read (`open`), which literalTokens keeps verbatim
      let j = i + 1;
      while (j < n && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
      const closed = j < n && text[j] === c;
      const e = Math.min(closed ? j + 1 : j, n);
      push(closed ? 'str' : 'open', i, e);
      i = e;
      continue;
    }
    if (c === '`' || (c === '}' && open.at(-1) === TEMPLATE)) {
      if (c === '}') open.pop();
      const j = piece(i, c === '`');
      if (j === null) return null;
      i = j;
      continue;
    }
    if ((c >= '0' && c <= '9') || (c === '.' && text[i + 1] >= '0' && text[i + 1] <= '9')) {
      NUMBER.lastIndex = i;
      NUMBER.exec(text);
      push('num', i, NUMBER.lastIndex);
      i = NUMBER.lastIndex;
      continue;
    }
    WORD.lastIndex = i;
    const word = WORD.exec(text);
    if (word) {
      push('id', i, i + word[0].length);
      i += word[0].length;
      continue;
    }
    if (c === '/' && regexAllowed()) {
      const j = regexEnd(i);
      if (j !== null) {
        push('regex', i, j);
        i = j;
        continue;
      }
    }
    if (c === '(' || c === '[' || c === '{') {
      push('p', i, i + 1);
      open.push(toks.length - 1);
      i++;
      continue;
    }
    if (c === ')' || c === ']' || c === '}') {
      const o = open.pop();
      if (o === undefined || o === TEMPLATE || toks[o].v !== OPEN_OF[c]) return null;
      push('p', i, i + 1);
      pairs.push(o, toks.length - 1);
      i++;
      continue;
    }
    let p = PUNCT.find((cand) => text.startsWith(cand, i)) ?? c;
    if (p === '?.' && text[i + 2] >= '0' && text[i + 2] <= '9') p = '?';
    push('p', i, i + p.length);
    i += p.length;
  }
  if (open.length) return null;
  const match = new Int32Array(toks.length).fill(-1);
  for (let j = 0; j < pairs.length; j += 2) {
    match[pairs[j]] = pairs[j + 1];
    match[pairs[j + 1]] = pairs[j];
  }
  return { toks, match };
}

// --- shapes -----------------------------------------------------------------------------------------------------

const RESERVED = new Set(['break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do',
  'else', 'enum', 'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'import', 'in', 'instanceof', 'new',
  'null', 'return', 'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'var', 'void', 'while', 'with', 'yield',
  'let', 'static', 'await', 'implements', 'interface', 'package', 'private', 'protected', 'public']);
/** Words after which an expression cannot end (a line break after one continues it). */
const OPERATOR_WORDS = new Set(['typeof', 'instanceof', 'in', 'new', 'delete', 'void', 'await', 'yield', 'as', 'satisfies', 'keyof']);
/** Words that continue the expression before them across a line break. */
const CONTINUE_WORDS = new Set(['in', 'instanceof', 'as', 'satisfies']);
/** Tokens that cannot continue an expression from the line before. */
const STATEMENT_PUNCT = new Set(['{', '}', ';', '++', '--', '!', '~', '@', '#']);
/** After these a `{` opens a block, not an object literal (`:` is a ternary, a case label or a type: a block). */
const BLOCK_AFTER = new Set([')', ']', '}', ';', '{', '=>', ':', '>', '++', '--']);
const OBJECT_AFTER_WORD = new Set(['return', 'yield', 'await', 'typeof', 'void', 'in', 'of', 'throw', 'delete', 'instanceof', 'default']);
/** After these a `{` in a type is a type literal, not a body. */
const TYPE_BEFORE_BRACE = new Set([':', '|', '&', '<', ',', '(', '[', '=>', '?']);
/** What continues a return type onto the next line. */
const TYPE_CONTINUE = new Set(['|', '&', '.', '<', '=>', '?', ':', 'extends', 'is', 'keyof', 'infer', 'typeof']);
const CLASS_MODIFIERS = new Set(['static', 'async', 'get', 'set', 'public', 'private', 'protected', 'readonly', 'override', 'abstract', 'declare', 'accessor']);
const OBJECT_MODIFIERS = new Set(['async', 'get', 'set']);
/** Object keys a misread block would show as methods (`if (x) {`): never keyed. */
const STATEMENT_WORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'with']);
/** A quoted key used as a name: no escapes, spaces, dots or `#`, which a V8 name or a path could not tell apart. */
const SIMPLE_QUOTED = /^(['"])([^'"\\#\s.]+)\1$/;

/** A function or a value: its first and last token. */
type Span = { name: string; a: number; z: number };

/**
 * The functions and value candidates of a token stream; keyToks: the tokens that only declare a name (a declarator,
 * an object or class key, a class name, the name an assigned function is keyed by); skips: token ranges (first and
 * last) of import and export clauses and type declarations; aliases: the names those clauses bind under another;
 * namespaces, defaults and imports as SourceShape has them.
 */
function parse({ toks, match }: Lexed): {
  fns: Span[]; vals: Span[]; keyToks: Set<number>; skips: Array<[number, number]>; aliases: Array<[string, string]>;
  namespaces: Array<[string, string]>; defaults: Array<[string, string]>; imports: string[];
} {
  const n = toks.length;
  const fns: Span[] = [];
  const vals: Span[] = [];
  const keyToks = new Set<number>();
  /** `function` tokens a declarator, property or field already keyed. */
  const consumed = new Set<number>();
  /** Declarator names, which the assignment pattern must not key a second time. */
  const declNames = new Set<number>();
  /** A class expression's token to the name it is assigned to (V8 names its constructor so). */
  const classNames = new Map<number, string>();
  /** A top-level object literal's `{` to the declarator name its leaves are keyed under. */
  const objPaths = new Map<number, string[]>();

  /** A token's text; '' past either end. */
  const text = (i: number) => (i >= 0 && i < n ? toks[i].v : '');
  const isId = (i: number) => i >= 0 && i < n && toks[i].k === 'id';
  const opens = (i: number) => match[i] > i;
  const canEnd = (t: Tok) => {
    if (t.k === 'id') return !OPERATOR_WORDS.has(t.v);
    if (t.k === 'p') return t.v === ')' || t.v === ']' || t.v === '}' || t.v === '++' || t.v === '--' || t.v === '!';
    return t.k !== 'part' || t.v.endsWith('`');
  };
  const continues = (t: Tok) => {
    if (t.k === 'p') return !STATEMENT_PUNCT.has(t.v);
    if (t.k === 'id') return CONTINUE_WORDS.has(t.v);
    return t.k === 'tpl' || (t.k === 'part' && t.v.startsWith('`'));
  };
  /** A line break before next ends the type before it. */
  const typeBreak = (prev: Tok, next: Tok) =>
    (prev.k !== 'p' || [')', ']', '}', '>', '>>', '>>>'].includes(prev.v)) && !TYPE_CONTINUE.has(next.v);
  /** How a token moves the `<...>` nesting of a type (`Map<string, number>`: its comma is inside). */
  const angleStep = (t: Tok) => (t.k !== 'p' ? 0 : t.v === '<' ? 1 : t.v === '>' || t.v === '>>' || t.v === '>>>' ? -t.v.length : 0);

  /**
   * The index after an expression (or, as a type, an annotation) starting at v: its `;` or `,`, the bracket closing
   * around it, a line break where the statement ends, and for a type its `=`. Ending early is the safe side: what
   * follows stays in `rest`.
   */
  function exprEnd(v: number, type = false): number {
    if (v >= n) return n;
    const d = toks[v].d;
    let k = v;
    let angle = 0;
    if (!type) {
      // an arrow's return type is a type: `(a): Map<K, V> => ...` ends at no comma before its `=>`
      let j = text(v) === 'async' && isId(v) ? v + 1 : v;
      if (text(j) === '<') j = angleEnd(j);
      if (j >= 0 && text(j) === '(' && text(match[j] + 1) === ':') {
        const arrow = arrowAfterType(match[j] + 2, n);
        if (arrow >= 0) k = arrow;
      }
    }
    while (k < n) {
      const t = toks[k];
      if (t.d < d) break;
      if (t.d > d) {
        k++;
        continue;
      }
      if (k > v && t.k === 'p' && t.v === ';') break;
      if (k > v && angle === 0) {
        if (t.k === 'p' && (t.v === ',' || (type && t.v === '='))) break;
        if (t.nl && (type ? typeBreak(toks[k - 1], t) : canEnd(toks[k - 1]) && !continues(t))) break;
      }
      if (type) angle = Math.max(0, angle + angleStep(t));
      k = opens(k) ? match[k] + 1 : k + 1;
    }
    return k;
  }

  /** The index after a `<...>` type parameter list at k, or -1. */
  function angleEnd(k: number): number {
    let depth = 0;
    for (let m = k; m < n; ) {
      const v = toks[m].v;
      if (toks[m].k === 'p') {
        if (v === '<') depth++;
        else if (v === '>' || v === '>>' || v === '>>>') depth -= v.length;
        else if (v === ';' || toks[m].d < toks[k].d) return -1;
        if (depth === 0) return m + 1;
        if (depth < 0) return -1;
      }
      m = opens(m) ? match[m] + 1 : m + 1;
    }
    return -1;
  }

  /** After a parameter list: the index of the body's `{` (past a return type), or -1 when there is none before end. */
  function bodyAfter(k: number, end: number): number {
    if (k >= end) return -1;
    if (text(k) === '{') return k;
    if (text(k) !== ':') return -1;
    let angle = 0;
    for (let m = k + 1; m < end; ) {
      const t = toks[m];
      if (t.k === 'p' && t.v === '{') {
        if (angle === 0 && !TYPE_BEFORE_BRACE.has(text(m - 1))) return m;
        m = match[m] + 1;
        continue;
      }
      if (t.d < toks[k].d || (t.k === 'p' && t.v === ';')) return -1;
      if (angle === 0 && m > k + 1 && t.nl && typeBreak(toks[m - 1], t)) return -1;
      if (angle === 0 && t.k === 'p' && (t.v === ',' || t.v === '=')) return -1;
      angle = Math.max(0, angle + angleStep(t));
      m = opens(m) ? match[m] + 1 : m + 1;
    }
    return -1;
  }

  /** The `=>` after an arrow's return type starting at k, or -1. */
  function arrowAfterType(k: number, end: number): number {
    let angle = 0;
    for (let m = k; m < end; ) {
      const t = toks[m];
      if (t.k === 'p' && t.v === '=>') return m;
      if (t.d < toks[k].d || (t.k === 'p' && (t.v === ';' || (angle === 0 && t.v === ',')))) return -1;
      angle = Math.max(0, angle + angleStep(t));
      m = opens(m) ? match[m] + 1 : m + 1;
    }
    return -1;
  }

  /**
   * When the value [v, end) is one function expression or arrow function as a whole: its own name (a function
   * expression's, which V8 prefers) and its `function` token (-1 for an arrow).
   */
  function fnValue(v: number, end: number): { own: string | null; head: number } | null {
    let j = v;
    if (text(j) === 'async' && isId(j) && j + 1 < end && !toks[j + 1].nl && text(j + 1) !== '=>') j++;
    if (j >= end) return null;
    if (isId(j) && text(j) === 'function') {
      let k = j + 1;
      if (text(k) === '*') k++;
      let own: string | null = null;
      if (k < end && isId(k)) own = toks[k++].v;
      if (text(k) === '<') k = angleEnd(k);
      if (k < 0 || text(k) !== '(') return null;
      const body = bodyAfter(match[k] + 1, end);
      return body >= 0 && match[body] === end - 1 ? { own, head: j } : null;
    }
    let k = j;
    if (text(k) === '<') k = angleEnd(k);
    if (k < 0) return null;
    if (text(k) === '(') {
      k = match[k] + 1;
      if (text(k) === ':') k = arrowAfterType(k + 1, end);
    } else if (isId(k) && !RESERVED.has(toks[k].v)) k++;
    else return null;
    if (k < 0 || k + 1 >= end || text(k) !== '=>') return null;
    if (text(k + 1) === '{' && match[k + 1] !== end - 1) return null;
    return { own: null, head: -1 };
  }

  /** Keys the function value [v, end) by name; whether it was one. */
  function keyFnValue(name: string, v: number, end: number): boolean {
    const fv = fnValue(v, end);
    if (!fv) return false;
    fns.push({ name: fv.own ?? name, a: v, z: end - 1 });
    if (fv.head >= 0) consumed.add(fv.head);
    return true;
  }

  /** A key's name: an identifier (`#private` too) or a simple quoted key; null for computed, numeric or odd keys. */
  function keyName(t: Tok): string | null {
    if (t.k === 'id') return t.v;
    if (t.k === 'str') return SIMPLE_QUOTED.exec(t.v)?.[2] ?? null;
    return null;
  }
  const keyStarts = (m: number, end: number) =>
    m < end && (toks[m].k === 'id' || toks[m].k === 'str' || toks[m].k === 'num' || toks[m].v === '[' || toks[m].v === '*');

  /** `const|let|var` at i: each declarator's function, class name, object path or value candidate. */
  function declarators(i: number) {
    const top = toks[i].d === 0;
    let k = i + 1;
    while (isId(k)) {
      const name = toks[k].v;
      declNames.add(k);
      k++;
      if (text(k) === '!') k++;
      if (text(k) === ':') k = exprEnd(k + 1, true);
      if (text(k) !== '=') {
        if (text(k) !== ',') return;
        k++;
        continue;
      }
      const v = k + 1;
      const end = exprEnd(v);
      if (v < end && !keyFnValue(name, v, end)) {
        if (isId(v) && text(v) === 'class') classNames.set(v, name);
        else if (top && text(v) === '{' && objectTail(match[v] + 1, end)) objPaths.set(v, [name]);
        else if (top) vals.push({ name, a: v, z: end - 1 });
      }
      if (text(end) !== ',') return;
      k = end + 1;
    }
  }
  /** Whether [k, end) after an object literal is nothing, `as const` or `satisfies T`. */
  const objectTail = (k: number, end: number) =>
    k === end || (text(k) === 'as' && text(k + 1) === 'const' && k + 2 === end) || text(k) === 'satisfies';

  /** `function NAME` at i (a declaration, or an expression with its own name). */
  function namedFunction(i: number) {
    let k = i + 1;
    if (text(k) === '*') k++;
    if (!isId(k)) return;
    const name = toks[k++].v;
    if (text(k) === '<') k = angleEnd(k);
    if (k < 0 || text(k) !== '(') return;
    const body = bodyAfter(match[k] + 1, n);
    if (body < 0) return;
    fns.push({ name, a: text(i - 1) === 'async' && isId(i - 1) ? i - 1 : i, z: match[body] });
  }

  /** A statement `NAME = <function>` (V8 names the function NAME). */
  function assignment(i: number) {
    const prev = text(i - 1);
    if (i > 0 && !toks[i].nl && prev !== ';' && prev !== '{' && prev !== '}') return;
    const v = i + 2;
    if (keyFnValue(toks[i].v, v, exprEnd(v))) keyToks.add(i);
  }

  /** `class` at i: its members. Returns the index after its body. */
  function classAt(i: number): number {
    let k = i + 1;
    let own: string | null = null;
    if (isId(k) && text(k) !== 'extends' && text(k) !== 'implements') {
      keyToks.add(k);
      own = toks[k++].v;
    }
    if (text(k) === '<') k = angleEnd(k);
    if (k < 0) return i + 1;
    while (k < n) {
      const t = toks[k];
      if (t.d < toks[i].d || (t.k === 'p' && t.v === ';')) return i + 1;
      if (t.k === 'p' && t.v === '{' && t.d === toks[i].d && !TYPE_BEFORE_BRACE.has(text(k - 1))) break;
      k = opens(k) ? match[k] + 1 : k + 1;
    }
    if (k >= n) return i + 1;
    classBody(k, own ?? classNames.get(i) ?? null, toks[i].d === 0);
    return match[k] + 1;
  }

  /** The index of the next member after one that cannot be read, from k. */
  function skipMember(k: number, z: number): number {
    const end = exprEnd(k);
    if (end >= z) return z;
    return text(end) === ';' || text(end) === ',' || end === k ? end + 1 : end;
  }

  /** A class body at o; `top`: the class is at the top level, so its fields are value candidates (`Class.field`). */
  function classBody(o: number, cname: string | null, top: boolean) {
    const z = match[o];
    let m = o + 1;
    while (m < z) {
      const start = m;
      if (text(m) === ';') {
        m++;
        continue;
      }
      if (text(m) === 'static' && text(m + 1) === '{') {
        walk(m + 2, match[m + 1]);
        m = match[m + 1] + 1;
        continue;
      }
      let acc = '';
      while (isId(m) && CLASS_MODIFIERS.has(toks[m].v) && keyStarts(m + 1, z)) {
        if (toks[m].v === 'get' || toks[m].v === 'set') acc = toks[m].v;
        m++;
      }
      if (text(m) === '*') m++;
      const keyTok = m;
      let name: string | null = null;
      if (text(m) === '[') m = match[m] + 1;
      else if (keyStarts(m, z) && text(m) !== '*') name = keyName(toks[m++]);
      else {
        m = skipMember(start, z);
        continue;
      }
      if (text(m) === '?' || text(m) === '!') m++;
      if (text(m) === '(' || text(m) === '<') {
        const p = text(m) === '<' ? angleEnd(m) : m;
        const body = p >= 0 && text(p) === '(' ? bodyAfter(match[p] + 1, z) : -1;
        if (body < 0) {
          m = skipMember(p >= 0 && text(p) === '(' ? match[p] + 1 : m, z);
          continue;
        }
        const key = name === null ? null : acc ? `${acc} ${name}` : name === 'constructor' && isId(keyTok) ? cname : name;
        if (key !== null) fns.push({ name: key, a: start, z: match[body] });
        walk(body + 1, match[body]);
        m = match[body] + 1;
        continue;
      }
      if (name !== null) keyToks.add(keyTok);
      if (text(m) === ':') m = exprEnd(m + 1, true);
      if (text(m) === '=') {
        const v = m + 1;
        const end = exprEnd(v);
        if (name !== null && v < end && !keyFnValue(name, v, end) && cname !== null && top) vals.push({ name: `${cname}.${name}`, a: v, z: end - 1 });
        walk(v, end);
        m = end;
        continue;
      }
      // a field without a value: m is at its end already, or skip to it
      if (text(m) === ';') m++;
      else if (m < z && !toks[m].nl) m = skipMember(m, z);
    }
  }

  /** An object literal at o: methods, function-valued properties and (with a path) leaf value candidates. */
  function objectAt(o: number, keyPath: string[] | null) {
    const z = match[o];
    const d = toks[o].d + 1;
    let m = o + 1;
    while (m < z) {
      let e = m;
      while (e < z && !(toks[e].d === d && toks[e].k === 'p' && (toks[e].v === ',' || toks[e].v === ';'))) e = opens(e) ? match[e] + 1 : e + 1;
      member(m, e, keyPath);
      m = e + 1;
    }
  }

  /** One object literal member [a, b). */
  function member(a: number, b: number, keyPath: string[] | null) {
    if (a >= b) return;
    let m = a;
    let acc = '';
    while (isId(m) && OBJECT_MODIFIERS.has(toks[m].v) && keyStarts(m + 1, b)) {
      if (toks[m].v === 'get' || toks[m].v === 'set') acc = toks[m].v;
      m++;
    }
    if (text(m) === '*') m++;
    const keyTok = m;
    let name: string | null = null;
    if (text(m) === '[') m = match[m] + 1;
    else if (keyStarts(m, b) && text(m) !== '*') name = keyName(toks[m++]);
    else return walk(a, b);
    if (text(m) === '(' || text(m) === '<') {
      const p = text(m) === '<' ? angleEnd(m) : m;
      const body = p >= 0 && text(p) === '(' ? bodyAfter(match[p] + 1, b) : -1;
      if (body < 0 || match[body] !== b - 1 || (isId(keyTok) && STATEMENT_WORDS.has(toks[keyTok].v))) return walk(a, b);
      if (name !== null) fns.push({ name: acc ? `${acc} ${name}` : name, a, z: b - 1 });
      return walk(body + 1, match[body]);
    }
    if (text(m) !== ':' || m !== keyTok + 1 || keyTok !== a) return walk(a, b);
    if (name !== null) keyToks.add(keyTok);
    const v = m + 1;
    if (v >= b) return;
    if (name !== null && keyFnValue(name, v, b)) return walk(v, b);
    if (text(v) === '{' && match[v] === b - 1) return objectAt(v, keyPath && name !== null ? [...keyPath, name] : null);
    if (keyPath && name !== null) vals.push({ name: [...keyPath, name].join('.'), a: v, z: b - 1 });
    walk(v, b);
  }

  /** Code from a to z (exclusive): functions, classes, declarators and object literals as they come. */
  function walk(a: number, z: number) {
    let i = a;
    while (i < z) {
      const t = toks[i];
      const prev = text(i - 1);
      if (t.k === 'id' && prev !== '.' && prev !== '?.') {
        if (t.v === 'const' || t.v === 'let' || t.v === 'var') declarators(i);
        else if (t.v === 'function') {
          if (!consumed.has(i)) namedFunction(i);
        } else if (t.v === 'class') {
          i = classAt(i);
          continue;
        } else if (text(i + 1) === '=' && !declNames.has(i)) assignment(i);
      } else if (t.k === 'p' && t.v === '{' && objectContext(i)) {
        objectAt(i, objPaths.get(i) ?? null);
        i = match[i] + 1;
        continue;
      }
      i++;
    }
  }
  /** Whether the `{` at i opens an object literal (an expression), from the token before it. */
  function objectContext(i: number): boolean {
    if (i === 0) return false;
    const p = toks[i - 1];
    if (p.k === 'p') return !BLOCK_AFTER.has(p.v);
    if (p.k === 'id') return OBJECT_AFTER_WORD.has(p.v);
    return p.k === 'part' && p.v.endsWith('${');
  }

  walk(0, n);

  // import and export clauses and type declarations: the names in them are bound or declared, not read
  const skips: Array<[number, number]> = [];
  const aliases: Array<[string, string]> = [];
  /** A specifier's name: an identifier or a quoted string's text; null for anything else. */
  const specName = (m: number) => (m < n && (toks[m].k === 'id' || toks[m].k === 'str') ? (toks[m].k === 'str' ? toks[m].v.slice(1, -1) : toks[m].v) : null);
  /** The specifiers between a clause's braces (a, z exclusive), into found; false when they do not read as such. */
  function specifiers(a: number, z: number, found: Array<[string, string]>): boolean {
    let m = a;
    while (m < z) {
      if (text(m) === 'type' && m + 1 < z && specName(m + 1) !== null && text(m + 1) !== 'as') m++;
      const from = specName(m);
      if (from === null) return false;
      m++;
      if (m < z && text(m) === 'as') {
        const to = specName(m + 1);
        if (to === null || m + 1 >= z) return false;
        found.push([from, to]);
        m += 2;
      }
      if (m < z && text(m) !== ',') return false;
      m++;
    }
    return true;
  }
  /** The module specifiers source read (each string's text), in order. */
  const specs: string[] = [];
  /** The index after `from '...'` at k (and an import attributes block), or -1. */
  function source(k: number): number {
    if (text(k) !== 'from' || k + 1 >= n || toks[k + 1].k !== 'str') return -1;
    specs.push(toks[k + 1].v.slice(1, -1));
    return attributes(k + 2);
  }
  /** Past a `with { ... }` or `assert { ... }` block at k. */
  const attributes = (k: number) => ((text(k) === 'with' || text(k) === 'assert') && text(k + 1) === '{' && !toks[k].nl ? match[k + 1] + 1 : k);
  /** An import declaration at i: the index after it, or -1 when it does not read as one. */
  function importClause(i: number, found: Array<[string, string]>): number {
    let k = i + 1;
    if (k < n && toks[k].k === 'str') {
      specs.push(toks[k].v.slice(1, -1));
      return attributes(k + 1);
    }
    if (text(k) === 'type' && (text(k + 1) === '{' || text(k + 1) === '*' || (isId(k + 1) && text(k + 1) !== 'from'))) k++;
    if (isId(k) && text(k) !== 'from') {
      found.push(['default', toks[k].v]);
      k++;
      if (text(k) !== ',') return source(k);
      k++;
    }
    if (text(k) === '*') {
      if (text(k + 1) !== 'as' || !isId(k + 2)) return -1;
      found.push(['*', toks[k + 2].v]);
      k += 3;
    } else if (text(k) === '{' && opens(k)) {
      if (!specifiers(k + 1, match[k], found)) return -1;
      k = match[k] + 1;
    } else return -1;
    return source(k);
  }
  /** An export clause at i (`export { ... }`, `export * from`, with `as` or `from`): the index after it, or -1. */
  function exportClause(i: number, found: Array<[string, string]>): number {
    let k = i + 1;
    if (text(k) === 'type' && text(k + 1) === '{') k++;
    if (text(k) === '*') {
      k++;
      if (text(k) === 'as') {
        const to = specName(k + 1);
        if (to === null) return -1;
        found.push(['*', to]);
        k += 2;
      }
      return source(k);
    }
    if (text(k) !== '{' || !opens(k) || !specifiers(k + 1, match[k], found)) return -1;
    k = match[k] + 1;
    return text(k) === 'from' ? source(k) : k;
  }
  /** `type NAME<...> = T` or `interface NAME ... { }` at i: the index after it, or -1. */
  function typeDeclaration(i: number): number {
    if (!isId(i + 1) || toks[i + 1].nl || RESERVED.has(text(i + 1))) return -1;
    let k = i + 2;
    if (toks[i].v === 'interface') {
      while (k < n && toks[k].d >= toks[i].d) {
        if (text(k) === '{' && toks[k].d === toks[i].d) return match[k] + 1;
        if (text(k) === ';' || text(k) === '=') return -1;
        k = opens(k) ? match[k] + 1 : k + 1;
      }
      return -1;
    }
    if (text(k) === '<') k = angleEnd(k);
    if (k < 0 || text(k) !== '=') return -1;
    return exprEnd(k + 1, true);
  }
  const statementStart = (i: number) => i === 0 || toks[i].nl || text(i - 1) === ';' || text(i - 1) === '}' || text(i - 1) === '{';
  const namespaces: Array<[string, string]> = [];
  const defaults: Array<[string, string]> = [];
  /** `import` tokens a clause read (its module is in specs). */
  const clauses = new Set<number>();
  for (let i = 0; i < n; i++) {
    const t = toks[i];
    if (t.k !== 'id' || text(i - 1) === '.' || text(i - 1) === '?.') continue;
    const found: Array<[string, string]> = [];
    let end = -1;
    const read = specs.length;
    const exporting = t.d === 0 && statementStart(i) && t.v === 'export';
    if (t.d === 0 && statementStart(i) && t.v === 'import' && text(i + 1) !== '(' && text(i + 1) !== '.') end = importClause(i, found);
    else if (exporting) end = exportClause(i, found);
    else if ((t.v === 'type' || t.v === 'interface') && (statementStart(i) || text(i - 1) === 'export' || text(i - 1) === 'declare')) end = typeDeclaration(i);
    if (end <= i) {
      // an export that names a module (`export {`, `export *`) the scanner could not read: its module cannot be told
      if (exporting && (text(i + 1) === '*' || text(i + 1) === '{' || (text(i + 1) === 'type' && text(i + 2) === '{'))) specs.push('');
      continue;
    }
    if (t.v === 'import') clauses.add(i);
    skips.push([i, end - 1]);
    aliases.push(...found);
    // the module a clause names: each namespace it binds is that module's, and each name it binds that module's default
    const from = specs.length > read ? specs[specs.length - 1] : null;
    if (from !== null) {
      for (const [a, b] of found) {
        if (a === '*') namespaces.push([b, from]);
        else if (a === 'default') defaults.push([b, from]);
      }
    }
    i = end - 1;
  }
  // the other modules the file loads: `import('./x.ts')` (a plain string, or '' when it is anything else), and ''
  // for `import.meta.glob` and an import declaration no clause read
  for (let i = 0; i < n; i++) {
    if (toks[i].k !== 'id' || toks[i].v !== 'import' || text(i - 1) === '.' || text(i - 1) === '?.' || clauses.has(i)) continue;
    if (text(i + 1) === '(') {
      const arg = i + 2 < n ? toks[i + 2] : null;
      const plain = arg !== null && (arg.k === 'str' || arg.k === 'tpl') && (text(i + 3) === ')' || text(i + 3) === ',');
      specs.push(plain ? arg.v.slice(1, -1) : '');
    } else if (text(i + 1) === '.') {
      if (text(i + 2) === 'meta' && text(i + 3) === '.' && text(i + 4).startsWith('glob')) specs.push('');
    } else if (text(i + 1) !== ':') specs.push('');
  }
  return { fns, vals, keyToks: new Set([...keyToks, ...declNames]), skips, aliases, namespaces, defaults, imports: [...new Set(specs)].sort() };
}

/** Whether the scanner reads a file by its extension (JavaScript or TypeScript): scanSource and literalTokens do. */
export const isSourceFile = (file: string) => SOURCE_EXT.has(path.extname(file).toLowerCase());

/**
 * The one name a plain record cannot hold as a key (assigning it sets the prototype instead, and the key vanishes):
 * a function, value or JSON leaf keyed by exactly this stays in rest, so a change to it is never unseen.
 */
const PROTO = '__proto__';

/** The shape of a JavaScript or TypeScript file; null for another extension or brackets that do not balance. */
export function scanSource(text: string, file: string): SourceShape | null {
  if (!isSourceFile(file)) return null;
  const src = lf(text);
  const lexed = lex(src);
  if (!lexed) return null;
  const { toks } = lexed;
  const { fns, vals, keyToks, skips, aliases, namespaces, defaults, imports } = parse(lexed);
  const slice = (s: Span) => src.slice(toks[s.a].s, toks[s.z].e);

  // a value holding a function (an arrow, a function, a class, or a method a function was keyed for) is code: rest
  const fnStarts = new Int32Array(toks.length + 1);
  const codeToks = new Int32Array(toks.length + 1);
  for (const f of fns) fnStarts[f.a + 1]++;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    fnStarts[i + 1] += fnStarts[i];
    codeToks[i + 1] = codeToks[i] + ((t.k === 'id' && (t.v === 'function' || t.v === 'class')) || (t.k === 'p' && t.v === '=>') ? 1 : 0);
  }
  const plain = vals.filter((s) => fnStarts[s.z + 1] === fnStarts[s.a] && codeToks[s.z + 1] === codeToks[s.a]);
  const seen = new Map<string, number>();
  for (const s of plain) seen.set(s.name, (seen.get(s.name) ?? 0) + 1);
  const kept = plain.filter((s) => seen.get(s.name) === 1 && s.name !== PROTO);
  const keyed = fns.filter((f) => f.name !== PROTO);

  const shape: SourceShape = { v: FN_SCAN_VERSION, fns: {}, tops: {}, rest: '', mentions: {}, topMentions: {}, restMentions: [], aliases: [], namespaces, defaults, imports };
  const count = new Map<string, number>();
  for (const f of [...keyed].sort((x, y) => x.a - y.a)) {
    const nth = (count.get(f.name) ?? 0) + 1;
    count.set(f.name, nth);
    const key = nth === 1 ? f.name : `${f.name}#${nth}`;
    shape.fns[key] = hash(slice(f));
    shape.mentions[key] = mentions(toks, f);
  }
  for (const s of kept) {
    shape.tops[s.name] = hash(slice(s));
    shape.topMentions[s.name] = mentions(toks, s);
  }

  const ranges = [...keyed, ...kept].map((s) => [toks[s.a].s, toks[s.z].e]).sort((x, y) => x[0] - y[0]);
  let restText = '';
  let at = 0;
  for (const [s, e] of ranges) {
    if (s >= at) {
      restText += `${src.slice(at, s)}\0`;
      at = e;
    } else if (e > at) at = e;
  }
  shape.rest = hash(restText + src.slice(at));

  // what the rest reads: its tokens outside every keyed function and value, less declared names and clauses
  const notRead = new Uint8Array(toks.length);
  for (const s of [...keyed, ...kept]) notRead.fill(1, s.a, s.z + 1);
  for (const [a, z] of skips) notRead.fill(1, a, z + 1);
  for (const k of keyToks) notRead[k] = 1;
  shape.restMentions = mentions(toks, { name: '', a: 0, z: toks.length - 1 }, notRead);
  const pairs = new Map(aliases.map(([from, to]) => [JSON.stringify([from, to]), [from, to] as [string, string]]));
  shape.aliases = [...pairs.values()];
  return shape;
}

/** The distinct words of a span's identifiers and string text, keywords (and tokens `skip` marks) left out, sorted. */
function mentions(toks: Tok[], f: Span, skip: Uint8Array | null = null): string[] {
  const words = new Set<string>();
  for (let i = f.a; i <= f.z; i++) {
    if (skip && skip[i]) continue;
    const t = toks[i];
    if (t.k === 'id') {
      if (!RESERVED.has(t.v)) words.add(t.v);
    } else if (t.k === 'str' || t.k === 'open' || t.k === 'tpl' || t.k === 'part') {
      for (const w of t.v.match(WORDS_IN_TEXT) ?? []) if (!RESERVED.has(w)) words.add(w);
    }
  }
  return [...words].sort();
}

/**
 * The shape of a JSON file: tops keyed by leaf path (`classic.player.jump`; arrays are leaves), no functions, rest
 * the hash of the structure without its leaf values. Null when it does not parse.
 */
export function scanJson(text: string): SourceShape | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  const leaves: Array<[string, unknown]> = [];
  const collect = (v: unknown, at: string[]) => {
    if (isObject(v)) for (const [k, child] of Object.entries(v)) collect(child, [...at, k]);
    else if (at.length) leaves.push([at.join('.'), v]);
  };
  collect(data, []);
  // a path two leaves share (a key with a dot in it) is ambiguous, and __proto__ cannot be a key: their values stay in rest
  const seen = new Map<string, number>();
  for (const [p] of leaves) seen.set(p, (seen.get(p) ?? 0) + 1);
  const keyable = (p: string) => seen.get(p) === 1 && p !== PROTO;
  const tops: Record<string, string> = {};
  for (const [p, v] of leaves) if (keyable(p)) tops[p] = hash(JSON.stringify(v));
  const structure = (v: unknown, at: string[]): unknown => {
    if (isObject(v)) return Object.fromEntries(Object.entries(v).map(([k, child]) => [k, structure(child, [...at, k])]));
    return at.length && keyable(at.join('.')) ? 0 : v;
  };
  return { v: FN_SCAN_VERSION, fns: {}, tops, rest: hash(JSON.stringify(structure(data, []))), mentions: {}, topMentions: {}, restMentions: [], aliases: [], namespaces: [], defaults: [], imports: [] };
}

/**
 * A file's token stream with every number, string, template without substitutions, boolean and regex literal as one
 * placeholder, comments left out: equal streams differ in literal values only. A quote that does not close on its
 * line is not a literal and stays verbatim. Null as scanSource is.
 */
export function literalTokens(text: string, file: string): string[] | null {
  if (!isSourceFile(file)) return null;
  const lexed = lex(lf(text));
  if (!lexed) return null;
  return lexed.toks.map((t) => (isLiteral(t) ? LITERAL : t.v));
}

/**
 * The text of each literal literalTokens replaces, in order (quotes, slashes and flags included): with equal token
 * streams, the i-th entries of two files are the same literal before and after. Null as literalTokens is.
 */
export function literalValues(text: string, file: string): string[] | null {
  if (!isSourceFile(file)) return null;
  const lexed = lex(lf(text));
  if (!lexed) return null;
  return lexed.toks.filter(isLiteral).map((t) => t.v);
}

const isLiteral = (t: Tok) =>
  t.k === 'num' || t.k === 'str' || t.k === 'tpl' || t.k === 'regex' || (t.k === 'id' && (t.v === 'true' || t.v === 'false'));
