// Wiki markdown to a JSON tree: the wiki viewer's page AST (the Home wiki viewer draws it with textContent only).
// Pure and synchronous: it reads no file. What a link, a picture, a backticked path or an evidence reference points at
// is the caller's to say (ParseOpts, ./wiki-view.mts does the file system's part), so the same body always gives the
// same tree for the same answers.
//
// What it reads is what PixelRiver's wikis use, GitHub-flavoured: ATX headings (GitHub slugs, repeats get -1, -2),
// paragraphs with soft and hard breaks, emphasis (* _ ** __; no `_` emphasis inside a word, so snake_case stays),
// ~~strikethrough~~ (a single ~ is text: "~50 ms"), code spans of any backtick count, backslash escapes, entities,
// links (inline, reference-style with their definitions, <autolinks> and bare http(s) addresses), images, GFM tables
// (alignment, \| in cells, ragged rows), bullet and ordered lists (nesting, lazy continuation lines, task items
// [ ] [x] [X] [~] [-] [/]), fenced code (``` or ~~~, 3 or more; a longer fence closes only on one at least as long;
// fences indented inside list items), blockquotes (nested, holding lists), footnotes (references and definitions,
// gathered into one footnotes block at the end), thematic breaks, HTML comments (a managed block's markers
// <!-- pixelriver:<name>:start --> ... <!-- pixelriver:<name>:end --> wrap the parsed blocks between them; any other
// comment is dropped) and template gaps (TODO(pixelriver), {{title}} and the other template variables).
// Not read: setext headings and indented code blocks (no wiki uses them; such lines stay paragraph text).
// Raw HTML is always text: pages write `<n>` and `<state>` as placeholders.
//
// Text is never lost: what does not parse stays text. Nothing here backtracks without bound (a 250 KB page parses in
// a few milliseconds) and no input throws: block and inline nesting are capped (deeper markup stays text).
import { createHash } from 'node:crypto';
import { EVIDENCE_KINDS, refsIn } from './evidence.mts';
import { TEMPLATE_VARS } from './wiki.mts';

/** Where a link goes: a wiki page (and a heading on it), a wiki folder, a page not written yet, a web address, a heading on this page, a project file. */
export type LinkTarget =
  | { page: string; anchor?: string }
  | { dir: string }
  | { missing: string }
  | { url: string }
  | { anchor: string }
  | { file: string };

/** Inline content: plain text, marks, code, links, pictures, media, evidence references, footnote references, gaps, hard breaks. */
export type Inline =
  | string
  | { t: 'b' | 'i' | 's'; c: Inline[] }
  | { t: 'code'; v: string }
  | { t: 'link'; c: Inline[]; to: LinkTarget }
  | { t: 'img'; alt: string; media: number }
  // a file that is not where the page says (`missing` as written); `elsewhere`: the path in the game's folder of the
  // one file of that name, when the caller found exactly one
  | { t: 'img'; alt: string; missing: string; elsewhere?: string }
  | { t: 'media'; media: number; v: string }
  // a folder of media: `v` the folder as written; `glob` the whole pattern as written when a glob chose its files
  | { t: 'folder'; v: string; media: number[]; more: number; glob?: string }
  | { t: 'ref'; v: string; kind: string; media?: number; ok: boolean }
  | { t: 'fn'; id: string }
  | { t: 'gap'; v: string }
  | { t: 'br' };

/** A task item's box: open, done, partly done, dropped, in progress. */
export type TaskState = ' ' | 'x' | '~' | '-' | '/';
export type Align = 'l' | 'c' | 'r' | null;
export type ListItem = { task?: TaskState; c: Block[] };
export type FootnoteItem = { id: string; c: Block[] };

/** What every block carries: its id (b<k> in document order), its first line in the body (1-based) and 8 hex of its source's hash. */
export type BlockMeta = { id: string; line: number; hash: string };

/**
 * A block. A table row may be longer than the head (the cells past it are kept, not dropped); a shorter row is padded
 * with empty cells. A media block is a gallery: `items` are media ids, `caption` the text written under the pictures,
 * `alt` (only when some picture had one) each item's alt text, in the order of `items`.
 */
export type Block = BlockMeta & (
  | { t: 'h'; level: number; slug: string; c: Inline[] }
  | { t: 'p'; c: Inline[] }
  | { t: 'list'; ordered: boolean; start?: number; items: ListItem[] }
  | { t: 'quote'; c: Block[] }
  | { t: 'code'; lang: string; text: string }
  | { t: 'table'; align: Align[]; head: Inline[][]; rows: Inline[][][] }
  | { t: 'hr' }
  | { t: 'media'; items: number[]; caption?: Inline[]; alt?: string[] }
  | { t: 'managed'; name: string; c: Block[] }
  | { t: 'footnotes'; items: FootnoteItem[] }
);

export type TocEntry = { level: number; text: string; slug: string };
export type ParsedWiki = { blocks: Block[]; toc: TocEntry[] };

/**
 * What a picture's address names: a media item, a file that is not there (and where one of that name is, when the
 * caller knows), or (null) no picture at all (it becomes a link).
 */
export type ImageAnswer = { media: number } | { missing: string; elsewhere?: string } | null;

/**
 * The caller's resolution. Every one is optional:
 * - link(href): where a link's destination (as written, escapes undone) goes; default: http(s) is a url, `#x` an
 *   anchor, anything else a file.
 * - image(src, alt): a picture's file; default: missing. Null makes the picture a link to `src` (its alt as the text).
 * - code(text): what a code span names (a media file, a folder of media, an evidence reference), or a run of inline
 *   content when it names several (a brace set: one item per entry); null (the default) or an empty run keeps it a
 *   code span.
 * - ref(raw): an evidence reference found in plain text (`capture:x`, `scenario:y/z`, ... as refsIn reads them);
 *   null (the default) keeps it text.
 */
export type ParseOpts = {
  link?: (href: string) => LinkTarget;
  image?: (src: string, alt: string) => ImageAnswer;
  code?: (text: string) => Inline | readonly Inline[] | null;
  ref?: (raw: string) => Inline | null;
};

/** Container nesting (quotes, list items, footnotes, managed blocks) past which markup stays paragraph text. */
const MAX_BLOCK_DEPTH = 24;
/** Inline nesting (marks, links, pictures) past which delimiters stay text. */
const MAX_INLINE_DEPTH = 32;

// ------------------------------------------------------------------------------------------------- text helpers

const ASCII_PUNCT = /^[!-/:-@[-`{-~]$/;
const WS_RE = /^\s$/u;
const PUNCT_RE = /^[\p{P}\p{S}]$/u;

function isBlank(s: string) {
  for (let i = 0; i < s.length; i++) if (s[i] !== ' ' && s[i] !== '\t') return false;
  return true;
}

/** The columns of a line's leading white space (a tab runs to the next multiple of 4). */
function leadCols(s: string) {
  let col = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === ' ') col++;
    else if (s[i] === '\t') col += 4 - (col % 4);
    else break;
  }
  return col;
}

/** A line without its first `cols` columns of white space (a tab cut in two leaves its other columns as spaces). */
function stripCols(s: string, cols: number) {
  let col = 0;
  let i = 0;
  while (i < s.length && col < cols) {
    if (s[i] === ' ') col++;
    else if (s[i] === '\t') {
      const next = col + 4 - (col % 4);
      if (next > cols) return ' '.repeat(next - cols) + s.slice(i + 1);
      col = next;
    } else break;
    i++;
  }
  return s.slice(i);
}

function trimStartWs(s: string) {
  let i = 0;
  while (i < s.length && (s[i] === ' ' || s[i] === '\t')) i++;
  return i ? s.slice(i) : s;
}

function trimEndWs(s: string) {
  let e = s.length;
  while (e > 0 && (s[e - 1] === ' ' || s[e - 1] === '\t')) e--;
  return e < s.length ? s.slice(0, e) : s;
}

function hashOf(src: string) {
  return createHash('sha1').update(src).digest('hex').slice(0, 8);
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = Object.freeze({
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', trade: '™',
  hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  laquo: '«', raquo: '»', times: '×', divide: '÷', plusmn: '±', deg: '°', middot: '·',
  bull: '•', rarr: '→', larr: '←', uarr: '↑', darr: '↓', harr: '↔', rArr: '⇒',
  lArr: '⇐', hArr: '⇔', le: '≤', ge: '≥', ne: '≠', minus: '−', euro: '€',
  pound: '£', yen: '¥', cent: '¢', sect: '§', para: '¶', frac12: '½', frac14: '¼',
  frac34: '¾', infin: '∞', asymp: '≈', micro: 'µ', prime: '′', Prime: '″',
  thinsp: ' ', ensp: ' ', emsp: ' ', zwj: '‍', zwnj: '‌', shy: '­', check: '✓',
});
const ENTITY_RE = /&(?:#[xX]([0-9a-fA-F]{1,6})|#([0-9]{1,7})|([A-Za-z][A-Za-z0-9]{1,31}));/y;
const ENTITY_ANY_RE = /&(?:#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[A-Za-z][A-Za-z0-9]{1,31});/g;

/** The text an entity stands for, or null for a name it does not know (that stays as written). */
function entityText(hex: string | undefined, dec: string | undefined, name: string | undefined): string | null {
  if (name !== undefined) return NAMED_ENTITIES[name] ?? null;
  const cp = hex !== undefined ? parseInt(hex, 16) : Number(dec);
  if (!cp || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return '�';
  return String.fromCodePoint(cp);
}

/** A link destination or fence info as meant: backslash escapes undone, entities decoded. */
function unescapeText(s: string) {
  let out = s.includes('\\') ? s.replace(/\\([!-/:-@[-`{-~])/g, '$1') : s;
  if (out.includes('&')) out = out.replace(ENTITY_ANY_RE, (m) => {
    ENTITY_RE.lastIndex = 0;
    const e = ENTITY_RE.exec(m);
    return (e && entityText(e[1], e[2], e[3])) ?? m;
  });
  return out;
}

/** A link label as definitions and references match it: case and runs of white space do not matter. */
function normLabel(s: string) {
  return s.trim().replace(/\s+/g, ' ').toLowerCase();
}

// ------------------------------------------------------------------------------------------------- slugs, plain text

/**
 * A heading's GitHub anchor (without the -1, -2 of a repeat): lower case, everything but letters, marks, digits,
 * connector punctuation (`_`), spaces and hyphens dropped, each space a hyphen.
 */
export function slugify(text: string): string {
  return String(text ?? '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replace(/ /g, '-');
}

/** A slug maker for one page: the second "Notes" is notes-1, the third notes-2 (as GitHub numbers repeats). */
export function slugger(): (text: string) => string {
  const seen = new Map<string, number>();
  return (text: string) => {
    const base = slugify(text);
    let slug = base;
    while (seen.has(slug)) {
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      slug = `${base}-${n}`;
    }
    seen.set(slug, 0);
    return slug;
  };
}

/** The words of inline content as one string: marks dropped, code and media as written, a picture as its alt, a line break as a space. */
export function plainText(c: readonly Inline[]): string {
  let out = '';
  for (const x of c) {
    if (typeof x === 'string') out += x.replace(/\n/g, ' ');
    else if (x.t === 'b' || x.t === 'i' || x.t === 's' || x.t === 'link') out += plainText(x.c);
    else if (x.t === 'code' || x.t === 'media' || x.t === 'folder' || x.t === 'ref' || x.t === 'gap') out += x.v;
    else if (x.t === 'img') out += x.alt;
    else if (x.t === 'br') out += ' ';
  }
  return out;
}

// ------------------------------------------------------------------------------------------------- block structure

type Line = { s: string; n: number };
type Fence = { indent: number; ch: string; len: number; info: string };
type RawItem = { task?: TaskState; c: Raw[] };
type Raw = { n: number; src: string } & (
  | { t: 'h'; level: number; text: string }
  | { t: 'p'; text: string }
  | { t: 'list'; ordered: boolean; start: number; items: RawItem[] }
  | { t: 'quote'; c: Raw[] }
  | { t: 'code'; lang: string; text: string }
  | { t: 'table'; align: Align[]; head: string[]; rows: string[][] }
  | { t: 'hr' }
  | { t: 'managed'; name: string; c: Raw[] }
);
type Note = { id: string; c: Raw[]; n: number; src: string };
/** What the block pass gathers for the inline pass: link reference definitions and footnote definitions. */
type Defs = { refs: Map<string, string>; notes: Map<string, Note>; noteOrder: string[] };

const FENCE_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const ANY_FENCE_RE = /^[ \t]*(`{3,}|~{3,})(.*)$/;
const ATX_RE = /^ {0,3}(#{1,6})(?=[ \t]|$)(.*)$/;
const HR_RE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const QUOTE_RE = /^ {0,3}>/;
const BULLET_RE = /^( {0,3})([-+*])(?=[ \t]|$)/;
const ORDERED_RE = /^( {0,3})(\d{1,9})([.)])(?=[ \t]|$)/;
const TASK_RE = /^\[([ xX~\-/])\](?:[ \t]+|$)/;
const COMMENT_RE = /^ {0,3}<!--/;
const MANAGED_START_RE = /^ {0,3}<!-- pixelriver:([a-z0-9:-]+):start -->[ \t]*$/;
const MANAGED_END_RE = /^ {0,3}<!-- pixelriver:([a-z0-9:-]+):end -->[ \t]*$/;
const FOOTNOTE_DEF_RE = /^ {0,3}\[\^([^\]\s]{1,200})\]:[ \t]*(.*)$/;
const REF_DEF_RE = /^ {0,3}\[((?:[^\][\\]|\\.){1,999})\]:[ \t]*(<[^<>\n]*>|\S+)(?:[ \t]+(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^()\\]|\\.)*\)))?[ \t]*$/;
const DELIM_CELL_RE = /^:?-+:?$/;

function fenceAt(s: string): Fence | null {
  const m = FENCE_RE.exec(s);
  if (!m) return null;
  if (m[2][0] === '`' && m[3].includes('`')) return null;
  return { indent: m[1].length, ch: m[2][0], len: m[2].length, info: m[3].trim() };
}

/** An ATX heading's level and text (closing #s dropped), or null. */
function headingAt(s: string): { level: number; text: string } | null {
  const m = ATX_RE.exec(s);
  if (!m) return null;
  let text = trimEndWs(trimStartWs(m[2]));
  let e = text.length;
  while (e > 0 && text[e - 1] === '#') e--;
  if (e < text.length && (e === 0 || text[e - 1] === ' ' || text[e - 1] === '\t')) text = trimEndWs(text.slice(0, e));
  return { level: m[1].length, text };
}

type Marker = { ordered: boolean; ch: string; start: number; w: number; rest: string };

/** A list item's marker: its kind, its content column and the text after it. */
function listMarker(s: string): Marker | null {
  let ordered = false;
  let ch: string;
  let start = 1;
  let end: number;
  const b = BULLET_RE.exec(s);
  if (b) {
    ch = b[2];
    end = b[0].length;
  } else {
    const o = ORDERED_RE.exec(s);
    if (!o) return null;
    ordered = true;
    ch = o[3];
    start = Number(o[2]);
    end = o[0].length;
  }
  let k = end;
  let col = end;
  while (k < s.length && (s[k] === ' ' || s[k] === '\t')) {
    col = s[k] === '\t' ? col + 4 - (col % 4) : col + 1;
    k++;
  }
  const rest = s.slice(k);
  const cols = col - end;
  const w = rest === '' || cols >= 5 ? end + 1 : end + cols;
  return { ordered, ch, start, w, rest };
}

/** The cells of a table row: outer pipes dropped, split on pipes that are not escaped, `\|` made a pipe. */
function splitCells(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) {
    let k = s.length - 2;
    let slashes = 0;
    while (k >= 0 && s[k] === '\\') {
      slashes++;
      k--;
    }
    if (slashes % 2 === 0) s = s.slice(0, -1);
  }
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length) {
      cur += s[i + 1] === '|' ? '|' : c + s[i + 1];
      i++;
    } else if (c === '|') {
      cells.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  cells.push(cur.trim());
  return cells;
}

/** A table that starts at line i (its head row and its alignment row), or null. */
function tableAt(lines: readonly Line[], i: number): { head: string[]; align: Align[] } | null {
  const a = lines[i]?.s;
  const b = lines[i + 1]?.s;
  if (a === undefined || b === undefined || !a.includes('|') || !b.includes('|') || !b.includes('-')) return null;
  if (leadCols(a) >= 4 || leadCols(b) >= 4) return null;
  const delim = splitCells(b);
  if (!delim.every((c) => DELIM_CELL_RE.test(c))) return null;
  const head = splitCells(a);
  if (head.length !== delim.length) return null;
  const align = delim.map((c): Align => {
    const l = c.startsWith(':');
    const r = c.endsWith(':');
    return l && r ? 'c' : r ? 'r' : l ? 'l' : null;
  });
  return { head, align };
}

/** Whether line j starts a block that ends a paragraph before it. */
function interrupts(lines: readonly Line[], j: number, depth: number) {
  const s = lines[j].s;
  if (leadCols(s) >= 4) return false;
  if (fenceAt(s) || ATX_RE.test(s) || HR_RE.test(s) || COMMENT_RE.test(s) || FOOTNOTE_DEF_RE.test(s)) return true;
  if (depth < MAX_BLOCK_DEPTH) {
    if (QUOTE_RE.test(s)) return true;
    const m = listMarker(s);
    if (m && !isBlank(m.rest) && (!m.ordered || m.start === 1)) return true;
  }
  return tableAt(lines, j) !== null;
}

/** Whether a container's last line leaves a paragraph open (so a lazy line may continue it): its innermost content is text. */
function paragraphOpen(s: string) {
  let rest = s;
  for (let k = 0; k < MAX_BLOCK_DEPTH; k++) {
    const q = /^ {0,3}> ?/.exec(rest);
    if (q) {
      rest = rest.slice(q[0].length);
      continue;
    }
    const m = HR_RE.test(rest) ? null : listMarker(rest);
    if (m) {
      rest = m.rest;
      continue;
    }
    break;
  }
  return !isBlank(rest) && !ATX_RE.test(rest) && !fenceAt(rest) && !HR_RE.test(rest);
}

/** A container's fence state after one more of its lines (any indentation: fences sit indented in nested items). */
function trackFence(open: { ch: string; len: number } | null, line: string): { ch: string; len: number } | null {
  const m = ANY_FENCE_RE.exec(line);
  if (open) return m && m[1][0] === open.ch && m[1].length >= open.len && isBlank(m[2]) ? null : open;
  if (!m || (m[1][0] === '`' && m[2].includes('`'))) return null;
  return { ch: m[1][0], len: m[1].length };
}

const srcOf = (lines: readonly Line[], from: number, to: number) => lines.slice(from, to).map((l) => l.s).join('\n');

/** The first number of a sorted list that is `from` or more, or -1. */
function firstAtOrAfter(list: readonly number[], from: number) {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid] < from) lo = mid + 1;
    else hi = mid;
  }
  return lo < list.length ? list[lo] : -1;
}

/** One container's lines with the lookups its comments need (built on first use, so each line is read once). */
class Scan {
  lines: Line[];
  private ends: Map<string, number[]> | null = null;
  private closes: number[] | null = null;
  constructor(lines: Line[]) {
    this.lines = lines;
  }
  /** The first line after `from` that is the end marker of the managed block `name`, or -1. */
  managedEnd(name: string, from: number) {
    if (!this.ends) {
      const ends = new Map<string, number[]>();
      this.lines.forEach((l, k) => {
        const m = l.s.includes('<!--') ? MANAGED_END_RE.exec(l.s) : null;
        if (!m) return;
        const list = ends.get(m[1]);
        if (list) list.push(k);
        else ends.set(m[1], [k]);
      });
      this.ends = ends;
    }
    return firstAtOrAfter(this.ends.get(name) ?? [], from);
  }
  /** The first line at or after `from` that holds `-->`, or -1. */
  commentClose(from: number) {
    this.closes ??= this.lines.flatMap((l, k) => (l.s.includes('-->') ? [k] : []));
    return firstAtOrAfter(this.closes, from);
  }
}

/** Blocks of one container's lines. */
function parseLines(lines: Line[], depth: number, defs: Defs): Raw[] {
  const scan = new Scan(lines);
  const out: Raw[] = [];
  let i = 0;
  while (i < lines.length) {
    const s = lines[i].s;
    if (isBlank(s)) {
      i++;
      continue;
    }
    if (leadCols(s) < 4) {
      const fence = fenceAt(s);
      if (fence) {
        i = collectFence(lines, i, fence, out);
        continue;
      }
      const h = headingAt(s);
      if (h) {
        out.push({ t: 'h', level: h.level, text: h.text, n: lines[i].n, src: s });
        i++;
        continue;
      }
      if (HR_RE.test(s)) {
        out.push({ t: 'hr', n: lines[i].n, src: s });
        i++;
        continue;
      }
      if (depth < MAX_BLOCK_DEPTH && QUOTE_RE.test(s)) {
        i = collectQuote(lines, i, depth, defs, out);
        continue;
      }
      if (COMMENT_RE.test(s)) {
        const next = comment(scan, i, depth, defs, out);
        if (next !== null) {
          i = next;
          continue;
        }
      }
      const fn = FOOTNOTE_DEF_RE.exec(s);
      if (fn && depth < MAX_BLOCK_DEPTH) {
        i = collectFootnote(lines, i, fn[1], fn[2], depth, defs);
        continue;
      }
      if (depth < MAX_BLOCK_DEPTH) {
        const mk = HR_RE.test(s) ? null : listMarker(s);
        if (mk) {
          i = collectList(lines, i, mk, depth, defs, out);
          continue;
        }
      }
      const table = tableAt(lines, i);
      if (table) {
        i = collectTable(lines, i, table, out);
        continue;
      }
      const ref = REF_DEF_RE.exec(s);
      if (ref && !ref[1].startsWith('^') && !isBlank(ref[1])) {
        const label = normLabel(ref[1]);
        if (!defs.refs.has(label)) defs.refs.set(label, unescapeText(ref[2].replace(/^<([^]*)>$/, '$1')));
        i++;
        continue;
      }
    }
    i = collectParagraph(lines, i, depth, out);
  }
  return out;
}

function collectParagraph(lines: Line[], i: number, depth: number, out: Raw[]) {
  const parts = [trimStartWs(lines[i].s)];
  let j = i + 1;
  while (j < lines.length && !isBlank(lines[j].s) && !interrupts(lines, j, depth)) {
    parts.push(trimStartWs(lines[j].s));
    j++;
  }
  out.push({ t: 'p', text: trimEndWs(parts.join('\n')), n: lines[i].n, src: srcOf(lines, i, j) });
  return j;
}

function collectFence(lines: Line[], i: number, f: Fence, out: Raw[]) {
  const body: string[] = [];
  let j = i + 1;
  let end = lines.length;
  for (; j < lines.length; j++) {
    const c = FENCE_CLOSE_RE.exec(lines[j].s);
    if (c && c[1][0] === f.ch && c[1].length >= f.len) {
      end = j + 1;
      break;
    }
    body.push(stripCols(lines[j].s, f.indent));
  }
  const lang = unescapeText(f.info.split(/[ \t]/)[0]);
  out.push({ t: 'code', lang, text: body.join('\n'), n: lines[i].n, src: srcOf(lines, i, end) });
  return end;
}

function collectQuote(lines: Line[], i: number, depth: number, defs: Defs, out: Raw[]) {
  const inner: Line[] = [];
  let fence: { ch: string; len: number } | null = null;
  let j = i;
  while (j < lines.length) {
    const s = lines[j].s;
    if (QUOTE_RE.test(s)) {
      let rest = s.slice(s.indexOf('>') + 1);
      if (rest.startsWith(' ')) rest = rest.slice(1);
      else if (rest.startsWith('\t')) rest = '  ' + rest.slice(1);
      inner.push({ s: rest, n: lines[j].n });
      fence = trackFence(fence, rest);
      j++;
      continue;
    }
    if (isBlank(s)) break;
    const last = inner[inner.length - 1];
    if (fence === null && paragraphOpen(last.s) && !interrupts(lines, j, depth)) {
      inner.push({ s: trimStartWs(s), n: lines[j].n });
      j++;
      continue;
    }
    break;
  }
  out.push({ t: 'quote', c: parseLines(inner, depth + 1, defs), n: lines[i].n, src: srcOf(lines, i, j) });
  return j;
}

/** The marker of a line that starts the next item of the same list, or null. */
function siblingOf(s: string, first: Marker): Marker | null {
  if (HR_RE.test(s)) return null;
  const m = listMarker(s);
  return m && m.ordered === first.ordered && m.ch === first.ch ? m : null;
}

function collectList(lines: Line[], i: number, first: Marker, depth: number, defs: Defs, out: Raw[]) {
  const items: RawItem[] = [];
  let mk: Marker = first;
  let j = i;
  let end = i;
  for (;;) {
    let rest = mk.rest;
    let task: TaskState | undefined;
    const tm = TASK_RE.exec(rest);
    if (tm) {
      task = tm[1] === 'X' ? 'x' : (tm[1] as TaskState); // TASK_RE's class is exactly the TaskState characters and X
      rest = rest.slice(tm[0].length);
    }
    const itemLines: Line[] = [{ s: rest, n: lines[j].n }];
    let fence = trackFence(null, rest);
    let k = j + 1;
    let next: Marker | null = null;
    while (k < lines.length) {
      const s = lines[k].s;
      if (isBlank(s)) {
        let b = k + 1;
        while (b < lines.length && isBlank(lines[b].s)) b++;
        if (b < lines.length && leadCols(lines[b].s) >= mk.w) {
          for (let x = k; x < b; x++) itemLines.push({ s: '', n: lines[x].n });
          k = b;
          continue;
        }
        const after = b < lines.length ? siblingOf(lines[b].s, first) : null;
        if (after) {
          next = after;
          end = b;
        }
        break;
      }
      if (leadCols(s) >= mk.w) {
        const t = stripCols(s, mk.w);
        itemLines.push({ s: t, n: lines[k].n });
        fence = trackFence(fence, t);
        k++;
        continue;
      }
      const sib = siblingOf(s, first);
      if (sib) {
        next = sib;
        end = k;
        break;
      }
      const last = itemLines[itemLines.length - 1];
      if (fence === null && paragraphOpen(last.s) && !interrupts(lines, k, depth)) {
        itemLines.push({ s: trimStartWs(s), n: lines[k].n });
        k++;
        continue;
      }
      break;
    }
    const item: RawItem = { c: parseLines(itemLines, depth + 1, defs) };
    if (task !== undefined) item.task = task;
    items.push(item);
    if (!next) {
      end = k;
      break;
    }
    j = end;
    mk = next;
  }
  out.push({ t: 'list', ordered: first.ordered, start: first.start, items, n: lines[i].n, src: srcOf(lines, i, end) });
  return end;
}

function collectTable(lines: Line[], i: number, table: { head: string[]; align: Align[] }, out: Raw[]) {
  const rows: string[][] = [];
  let k = i + 2;
  while (k < lines.length) {
    const s = lines[k].s;
    if (isBlank(s)) break;
    if (leadCols(s) < 4 && (fenceAt(s) || ATX_RE.test(s) || HR_RE.test(s) || QUOTE_RE.test(s) || COMMENT_RE.test(s) || FOOTNOTE_DEF_RE.test(s) || listMarker(s))) break;
    rows.push(splitCells(s));
    k++;
  }
  out.push({ t: 'table', align: table.align, head: table.head, rows, n: lines[i].n, src: srcOf(lines, i, k) });
  return k;
}

function collectFootnote(lines: Line[], i: number, id: string, first: string, depth: number, defs: Defs) {
  const body: Line[] = [{ s: first, n: lines[i].n }];
  let fence = trackFence(null, first);
  let k = i + 1;
  while (k < lines.length) {
    const s = lines[k].s;
    if (isBlank(s)) {
      let b = k + 1;
      while (b < lines.length && isBlank(lines[b].s)) b++;
      if (b < lines.length && leadCols(lines[b].s) >= 4) {
        for (let x = k; x < b; x++) body.push({ s: '', n: lines[x].n });
        k = b;
        continue;
      }
      break;
    }
    if (leadCols(s) >= 4) {
      const t = stripCols(s, 4);
      body.push({ s: t, n: lines[k].n });
      fence = trackFence(fence, t);
      k++;
      continue;
    }
    if (fence === null && paragraphOpen(body[body.length - 1].s) && !interrupts(lines, k, depth)) {
      body.push({ s: trimStartWs(s), n: lines[k].n });
      k++;
      continue;
    }
    break;
  }
  const c = parseLines(body, depth + 1, defs);
  const key = normLabel(id);
  const had = defs.notes.get(key);
  if (had) {
    had.c.push(...c);
    had.src += `\n${srcOf(lines, i, k)}`;
  } else {
    defs.notes.set(key, { id, c, n: lines[i].n, src: srcOf(lines, i, k) });
    defs.noteOrder.push(key);
  }
  return k;
}

/**
 * An HTML comment that starts line i: a managed block's start marker with its end below wraps the blocks between
 * them; any other comment is dropped (text after its `-->` stays). Answers the line to go on from, or null when the
 * comment never closes (its line is then paragraph text).
 */
function comment(scan: Scan, i: number, depth: number, defs: Defs, out: Raw[]): number | null {
  const lines = scan.lines;
  const s = lines[i].s;
  const managed = MANAGED_START_RE.exec(s);
  if (managed && depth < MAX_BLOCK_DEPTH) {
    const e = scan.managedEnd(managed[1], i + 1);
    if (e > i) {
      out.push({ t: 'managed', name: managed[1], c: parseLines(lines.slice(i + 1, e), depth + 1, defs), n: lines[i].n, src: srcOf(lines, i, e + 1) });
      return e + 1;
    }
  }
  const open = s.indexOf('<!--');
  const sameLine = s.indexOf('-->', open + 2);
  let at = i;
  let close = sameLine;
  if (close < 0) {
    at = scan.commentClose(i + 1);
    if (at < 0) return null;
    close = lines[at].s.indexOf('-->');
  }
  const rest = lines[at].s.slice(close + 3);
  if (isBlank(rest)) return at + 1;
  lines[at] = { s: rest, n: lines[at].n };
  return at;
}

// ------------------------------------------------------------------------------------------------- inline content

type Tok = { node: Inline | null; text: string; d: number; prev: Tok | null; next: Tok | null };
type Delim = { tok: Tok; ch: string; count: number; orig: number; open: boolean; close: boolean; prev: Delim | null; next: Delim | null };
type Bracket = { tok: Tok; image: boolean; active: boolean; at: number; delim: Delim | null; prev: Bracket | null };

/** What the inline pass resolves with: the caller's answers (or the defaults), the definitions, the footnotes in order of use. */
type Ctx = {
  defs: Defs;
  link: (href: string) => LinkTarget;
  image: (src: string, alt: string) => ImageAnswer;
  code: ((text: string) => Inline | readonly Inline[] | null) | null;
  ref: ((raw: string) => Inline | null) | null;
  used: Set<string>;
  usedOrder: string[];
};

const SPECIAL_RE = /[\n\\`*_~![\]<&]|https?:\/\//gi;
const AUTOLINK_RE = /<([A-Za-z][A-Za-z0-9.+-]{1,31}:[^\s<>]{0,4096})>/y;
const BARE_URL_RE = /https?:\/\/[A-Za-z0-9_-][^\s<]{0,4096}/iy;
const FN_REF_RE = /\[\^([^\]\s]{1,200})\]/y;
const URL_TRAIL = '?!.,:*_~\'"';
const GAP_RE = new RegExp(`TODO\\(pixelriver\\)|\\{\\{\\s*(?:${TEMPLATE_VARS.join('|')})\\s*\\}\\}`, 'g');
// where refsIn would start a reference: a registered kind and its colon, not inside a longer token
const REF_START_RE = new RegExp(`(?<![\\w.:/\\\\-])(?:${EVIDENCE_KINDS.map((k) => k.kind).join('|')}):`, 'g');

function defaultLink(href: string): LinkTarget {
  if (/^https?:\/\//i.test(href)) return { url: href };
  if (href.startsWith('#')) return { anchor: href.slice(1) };
  return { file: href };
}

/** A code() answer that is a run of inline content rather than one item. */
const isRun = (r: Inline | readonly Inline[]): r is readonly Inline[] => Array.isArray(r);

/** How deep an inline is (a caller's answer counts too), capped a little past the limit. */
function depthOf(x: Inline, cap = MAX_INLINE_DEPTH + 2): number {
  if (typeof x === 'string' || !('c' in x) || cap <= 0) return 0;
  let d = 0;
  for (const k of x.c) d = Math.max(d, depthOf(k, cap - 1));
  return d + 1;
}

/** Adjacent text joined, empty text dropped. */
function merged(list: readonly Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const x of list) {
    if (typeof x === 'string') {
      if (!x) continue;
      const last = out[out.length - 1];
      if (typeof last === 'string') out[out.length - 1] = last + x;
      else out.push(x);
    } else out.push(x);
  }
  return out;
}

/** Link text without links in it (a bare address inside a link's text stays its text). */
function unlinked(c: readonly Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const x of c) {
    if (typeof x !== 'string' && x.t === 'link') out.push(...unlinked(x.c));
    else if (typeof x !== 'string' && (x.t === 'b' || x.t === 'i' || x.t === 's')) out.push({ t: x.t, c: unlinked(x.c) });
    else out.push(x);
  }
  return merged(out);
}

/** A link destination after `(` at p: `(dest "title")`; the title is read past and dropped. */
function linkTail(src: string, p: number): { href: string; end: number } | null {
  if (src[p] !== '(') return null;
  const skip = (q: number) => {
    while (q < src.length && (src[q] === ' ' || src[q] === '\t' || src[q] === '\n')) q++;
    return q;
  };
  let q = skip(p + 1);
  let href: string;
  if (src[q] === '<') {
    let e = q + 1;
    while (e < src.length && src[e] !== '>' && src[e] !== '<' && src[e] !== '\n') e += src[e] === '\\' ? 2 : 1;
    if (src[e] !== '>') return null;
    href = src.slice(q + 1, e);
    q = e + 1;
  } else {
    let e = q;
    let depth = 0;
    while (e < src.length) {
      const ch = src[e];
      if (ch === '\\' && e + 1 < src.length && ASCII_PUNCT.test(src[e + 1])) {
        e += 2;
        continue;
      }
      if (ch === '(') {
        if (++depth > 32) return null;
      } else if (ch === ')') {
        if (depth === 0) break;
        depth--;
      } else if (ch <= ' ') break;
      e++;
    }
    if (depth !== 0) return null;
    href = src.slice(q, e);
    q = e;
  }
  const w = skip(q);
  if (w > q && (src[w] === '"' || src[w] === "'" || src[w] === '(')) {
    const close = src[w] === '(' ? ')' : src[w];
    const limit = Math.min(src.length, w + 2000);
    let e = w + 1;
    while (e < limit && src[e] !== close) {
      if (src[e] === '\\') e++;
      else if (close === ')' && src[e] === '(') return null;
      e++;
    }
    if (e >= limit) return null;
    q = skip(e + 1);
  } else q = w;
  if (src[q] !== ')') return null;
  return { href: unescapeText(href), end: q + 1 };
}

/** A link label `[...]` at p (no unescaped brackets inside, 999 characters at most). */
function labelAt(src: string, p: number): { label: string; end: number } | null {
  if (src[p] !== '[') return null;
  const limit = Math.min(src.length, p + 1001);
  for (let e = p + 1; e < limit; e++) {
    if (src[e] === '\\') e++;
    else if (src[e] === '[') return null;
    else if (src[e] === ']') return { label: src.slice(p + 1, e), end: e + 1 };
  }
  return null;
}

/** The code point before position p and the one at p, as strings ('\n' at either end). */
function charBefore(src: string, p: number) {
  if (p <= 0) return '\n';
  const c = src.charCodeAt(p - 1);
  return c >= 0xdc00 && c <= 0xdfff && p >= 2 ? src.slice(p - 2, p) : src[p - 1];
}
function charAt(src: string, p: number) {
  if (p >= src.length) return '\n';
  return String.fromCodePoint(src.codePointAt(p)!); // p is inside src: checked on the line above
}

/** Inline content of one paragraph, heading or cell. */
function parseInline(src: string, cx: Ctx): Inline[] {
  let head: Tok | null = null;
  let tail: Tok | null = null;
  let delims: Delim | null = null;
  let brackets: Bracket | null = null;
  let commentsClose = true;

  const push = (tok: Tok) => {
    tok.prev = tail;
    tok.next = null;
    if (tail) tail.next = tok;
    else head = tok;
    tail = tok;
    return tok;
  };
  const text = (s: string) => push({ node: null, text: s, d: 0, prev: null, next: null });
  const node = (n: Inline, d: number) => push({ node: n, text: '', d, prev: null, next: null });
  const removeTok = (t: Tok) => {
    if (t.prev) t.prev.next = t.next;
    else head = t.next;
    if (t.next) t.next.prev = t.prev;
    else tail = t.prev;
  };
  const removeDelim = (d: Delim) => {
    if (d.prev) d.prev.next = d.next;
    if (d.next) d.next.prev = d.prev;
    if (d === delims) delims = d.prev;
  };
  const inlineOf = (t: Tok): Inline => t.node ?? t.text;
  // the closures above move the list's ends, which the checker cannot see from the loop below
  const first = (): Tok | null => head;
  const last = (): Tok | null => tail;

  // code spans: each backtick run's start, by length, so a closing run is found without rescanning
  const runs = new Map<number, number[]>();
  if (src.includes('`')) {
    for (const m of src.matchAll(/`+/g)) {
      const list = runs.get(m[0].length) ?? [];
      list.push(m.index);
      runs.set(m[0].length, list);
    }
  }

  /** CommonMark's emphasis pass over the delimiters above `bottom`. */
  const processEmphasis = (bottom: Delim | null) => {
    const floors = new Map<string, Delim | null>();
    let closer: Delim | null = null;
    for (let d = delims; d && d !== bottom; d = d.prev) closer = d;
    while (closer) {
      if (!closer.close) {
        closer = closer.next;
        continue;
      }
      const key = `${closer.ch}${closer.open ? 1 : 0}${closer.orig % 3}`;
      const floor = floors.has(key) ? floors.get(key) : bottom;
      let opener: Delim | null = closer.prev;
      let found = false;
      while (opener && opener !== bottom && opener !== floor) {
        const odd = (closer.open || opener.close) && closer.orig % 3 !== 0 && (opener.orig + closer.orig) % 3 === 0;
        if (opener.ch === closer.ch && opener.open && !odd) {
          found = true;
          break;
        }
        opener = opener.prev;
      }
      if (found && opener) {
        let d = 0;
        for (let t = opener.tok.next; t && t !== closer.tok; t = t.next) d = Math.max(d, t.d);
        if (d + 1 > MAX_INLINE_DEPTH) {
          // too deep: every opener from this one down would enclose it too, so they all stay text (each range is
          // read once, which keeps a page of nested marks linear)
          for (let o: Delim | null = opener; o && o !== bottom; ) {
            const below: Delim | null = o.prev;
            removeDelim(o);
            o = below;
          }
          continue;
        }
        const use = closer.ch === '~' ? 2 : closer.count >= 2 && opener.count >= 2 ? 2 : 1;
        opener.count -= use;
        closer.count -= use;
        opener.tok.text = opener.tok.text.slice(0, opener.tok.text.length - use);
        closer.tok.text = closer.tok.text.slice(0, closer.tok.text.length - use);
        const kids: Inline[] = [];
        for (let t = opener.tok.next; t && t !== closer.tok; t = t.next) kids.push(inlineOf(t));
        const n: Inline = { t: closer.ch === '~' ? 's' : use === 2 ? 'b' : 'i', c: merged(kids) };
        const nt: Tok = { node: n, text: '', d: d + 1, prev: opener.tok, next: closer.tok };
        opener.tok.next = nt;
        closer.tok.prev = nt;
        opener.next = closer;
        closer.prev = opener;
        if (opener.count === 0) {
          removeTok(opener.tok);
          removeDelim(opener);
        }
        if (closer.count === 0) {
          const after: Delim | null = closer.next;
          removeTok(closer.tok);
          removeDelim(closer);
          closer = after;
        }
      } else {
        const old: Delim = closer;
        closer = closer.next;
        floors.set(key, old.prev);
        if (!old.open) removeDelim(old);
      }
    }
    while (delims && delims !== bottom) removeDelim(delims);
  };

  const delimRun = (pos: number) => {
    const ch = src[pos];
    let e = pos;
    while (e < src.length && src[e] === ch) e++;
    const run = src.slice(pos, e);
    if (ch === '~' && run.length !== 2) {
      text(run);
      return e;
    }
    const before = charBefore(src, pos);
    const after = charAt(src, e);
    const bWs = WS_RE.test(before);
    const aWs = WS_RE.test(after);
    const bP = PUNCT_RE.test(before);
    const aP = PUNCT_RE.test(after);
    const left = !aWs && (!aP || bWs || bP);
    const right = !bWs && (!bP || aWs || aP);
    const open = ch === '_' ? left && (!right || bP) : left;
    const close = ch === '_' ? right && (!left || aP) : right;
    const tok = push({ node: null, text: run, d: 0, prev: null, next: null });
    if (open || close) {
      const d: Delim = { tok, ch, count: run.length, orig: run.length, open, close, prev: delims, next: null };
      if (delims) delims.next = d;
      delims = d;
    }
    return e;
  };

  const imageNode = (alt: string, href: string): Inline => {
    const r = cx.image(href, alt);
    if (r === null) return { t: 'link', c: [alt || href], to: cx.link(href) };
    return 'media' in r ? { t: 'img', alt, media: r.media } : { t: 'img', alt, missing: r.missing, ...(r.elsewhere ? { elsewhere: r.elsewhere } : {}) };
  };

  const closeBracket = (pos: number) => {
    const op = brackets;
    if (!op || !op.active) {
      if (op) brackets = op.prev;
      text(']');
      return pos + 1;
    }
    let href: string | null = null;
    let end = pos + 1;
    const tailLink = linkTail(src, pos + 1);
    if (tailLink) {
      href = tailLink.href;
      end = tailLink.end;
    } else {
      const lb = labelAt(src, pos + 1);
      let label: string | null = null;
      if (lb && !isBlank(lb.label)) label = lb.label;
      else if (pos - op.at <= 999) label = src.slice(op.at, pos);
      const found = label === null ? undefined : cx.defs.refs.get(normLabel(label));
      if (found !== undefined) {
        href = found;
        end = lb ? lb.end : pos + 1;
      }
    }
    if (href === null) {
      brackets = op.prev;
      text(']');
      return pos + 1;
    }
    processEmphasis(op.delim);
    let d = 0;
    const kids: Inline[] = [];
    for (let t = op.tok.next; t; t = t.next) {
      kids.push(inlineOf(t));
      d = Math.max(d, t.d);
    }
    brackets = op.prev;
    if (d + 1 > MAX_INLINE_DEPTH) {
      brackets = null; // every opener below would enclose this too: the rest stays text
      text(']');
      return pos + 1;
    }
    const c = merged(kids);
    const n: Inline = op.image ? imageNode(plainText(c), href) : { t: 'link', c: unlinked(c), to: cx.link(href) };
    tail = op.tok.prev;
    if (tail) tail.next = null;
    else head = null;
    node(n, d + 1);
    if (!op.image) for (let b = brackets; b; b = b.prev) if (!b.image) b.active = false;
    return end;
  };

  const angle = (pos: number) => {
    if (src.startsWith('<!--', pos)) {
      const e = commentsClose ? src.indexOf('-->', pos + 2) : -1;
      if (e >= 0) return e + 3;
      commentsClose = false;
      text('<');
      return pos + 1;
    }
    AUTOLINK_RE.lastIndex = pos;
    const m = AUTOLINK_RE.exec(src);
    if (!m) {
      text('<');
      return pos + 1;
    }
    node({ t: 'link', c: [m[1]], to: cx.link(m[1]) }, 1);
    return pos + m[0].length;
  };

  const bareUrl = (pos: number) => {
    const before = pos > 0 ? src[pos - 1] : ' ';
    BARE_URL_RE.lastIndex = pos;
    const m = /[\s*_~(]/.test(before) ? BARE_URL_RE.exec(src) : null;
    if (!m) {
      text(src[pos]);
      return pos + 1;
    }
    let url = m[0];
    for (;;) {
      const last = url[url.length - 1];
      if (URL_TRAIL.includes(last)) url = url.slice(0, -1);
      else if (last === ')') {
        let open = 0;
        let shut = 0;
        for (const c of url) {
          if (c === '(') open++;
          else if (c === ')') shut++;
        }
        if (shut > open) url = url.slice(0, -1);
        else break;
      } else if (last === ';') {
        const ent = /&[A-Za-z0-9]+;$/.exec(url);
        if (!ent) break;
        url = url.slice(0, ent.index);
      } else break;
    }
    if (!/^https?:\/\/[A-Za-z0-9_-]/i.test(url)) {
      text(src[pos]);
      return pos + 1;
    }
    node({ t: 'link', c: [url], to: cx.link(url) }, 1);
    return pos + url.length;
  };

  let pos = 0;
  while (pos < src.length) {
    SPECIAL_RE.lastIndex = pos;
    const m = SPECIAL_RE.exec(src);
    const at = m ? m.index : src.length;
    if (at > pos) text(src.slice(pos, at));
    if (!m) break;
    pos = at;
    const c = src[pos];
    if (c === '\n') {
      let hard = false;
      const end = last();
      if (end && end.node === null) {
        const t = end.text;
        const trimmed = trimEndWs(t);
        hard = t.length - trimmed.length >= 2 && t.endsWith('  ');
        end.text = trimmed;
      }
      if (hard) node({ t: 'br' }, 1);
      else text('\n');
      pos++;
      while (pos < src.length && (src[pos] === ' ' || src[pos] === '\t')) pos++;
    } else if (c === '\\') {
      const nx = src[pos + 1];
      if (nx === '\n') {
        node({ t: 'br' }, 1);
        pos += 2;
        while (pos < src.length && (src[pos] === ' ' || src[pos] === '\t')) pos++;
      } else if (nx !== undefined && ASCII_PUNCT.test(nx)) {
        text(nx);
        pos += 2;
      } else {
        text('\\');
        pos++;
      }
    } else if (c === '`') {
      let e = pos;
      while (e < src.length && src[e] === '`') e++;
      const n = e - pos;
      const q = firstAtOrAfter(runs.get(n) ?? [], e);
      if (q < 0) {
        text(src.slice(pos, e));
        pos = e;
      } else {
        let v = src.slice(e, q).replace(/\n/g, ' ');
        if (v.length >= 2 && v[0] === ' ' && v[v.length - 1] === ' ' && !isBlank(v)) v = v.slice(1, -1);
        const r = cx.code ? cx.code(v) : null;
        if (r === null || (isRun(r) && !r.length)) node({ t: 'code', v }, 1);
        else if (isRun(r)) {
          for (const x of r) {
            if (typeof x === 'string') text(x);
            else node(x, depthOf(x) + 1);
          }
        } else node(r, depthOf(r) + 1);
        pos = q + n;
      }
    } else if (c === '*' || c === '_' || c === '~') {
      pos = delimRun(pos);
    } else if (c === '!') {
      if (src[pos + 1] === '[') {
        const tok = text('![');
        brackets = { tok, image: true, active: true, at: pos + 2, delim: delims, prev: brackets };
        pos += 2;
      } else {
        text('!');
        pos++;
      }
    } else if (c === '[') {
      FN_REF_RE.lastIndex = pos;
      const fn = FN_REF_RE.exec(src);
      const note = fn ? cx.defs.notes.get(normLabel(fn[1])) : undefined;
      if (fn && note) {
        const key = normLabel(fn[1]);
        if (!cx.used.has(key)) {
          cx.used.add(key);
          cx.usedOrder.push(key);
        }
        node({ t: 'fn', id: note.id }, 1);
        pos += fn[0].length;
      } else {
        const tok = text('[');
        brackets = { tok, image: false, active: true, at: pos + 1, delim: delims, prev: brackets };
        pos++;
      }
    } else if (c === ']') {
      pos = closeBracket(pos);
    } else if (c === '<') {
      pos = angle(pos);
    } else if (c === '&') {
      ENTITY_RE.lastIndex = pos;
      const e = ENTITY_RE.exec(src);
      const v = e ? entityText(e[1], e[2], e[3]) : null;
      if (e && v !== null) {
        text(v);
        pos += e[0].length;
      } else {
        text('&');
        pos++;
      }
    } else {
      pos = bareUrl(pos);
    }
  }
  brackets = null;
  processEmphasis(null);
  const all: Inline[] = [];
  for (let t = first(); t; t = t.next) all.push(inlineOf(t));
  return marked(merged(all), cx, 0);
}

/** Gaps and evidence references in the text of inline content (not inside links, code or pictures). */
function marked(c: Inline[], cx: Ctx, depth: number): Inline[] {
  const out: Inline[] = [];
  for (const x of c) {
    if (typeof x === 'string') out.push(...gapsIn(x, cx));
    else if ((x.t === 'b' || x.t === 'i' || x.t === 's') && depth < MAX_INLINE_DEPTH) out.push({ t: x.t, c: marked(x.c, cx, depth + 1) });
    else out.push(x);
  }
  return merged(out);
}

function gapsIn(s: string, cx: Ctx): Inline[] {
  if (!s.includes('TODO(pixelriver)') && !s.includes('{{')) return refsInText(s, cx);
  const out: Inline[] = [];
  let last = 0;
  for (const m of s.matchAll(GAP_RE)) {
    if (m.index > last) out.push(...refsInText(s.slice(last, m.index), cx));
    out.push({ t: 'gap', v: m[0] });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(...refsInText(s.slice(last), cx));
  return out;
}

/** Evidence references in plain text, each as the caller answers it (refsIn reads where each one ends). */
function refsInText(s: string, cx: Ctx): Inline[] {
  if (!cx.ref || !s.includes(':')) return [s];
  const out: Inline[] = [];
  let last = 0;
  let from = 0;
  for (;;) {
    REF_START_RE.lastIndex = from; // set before each search: the caller's answer may parse text of its own
    const m = REF_START_RE.exec(s);
    if (!m) break;
    const at = m.index;
    from = at + m[0].length;
    const found = refsIn(s.slice(at, at + 640))[0];
    if (!found || !s.startsWith(found.raw, at)) continue;
    from = at + found.raw.length;
    const r = cx.ref(found.raw);
    if (r === null) continue;
    if (at > last) out.push(s.slice(last, at));
    out.push(r);
    last = from;
  }
  if (last === 0) return [s];
  if (last < s.length) out.push(s.slice(last));
  return out;
}

// ------------------------------------------------------------------------------------------------- the tree

/** A gallery's run of media at the start of inline content: its ids and alts, where the rest starts and whether a line break comes first. */
function mediaRun(c: readonly Inline[]) {
  const items: number[] = [];
  const alt: string[] = [];
  let k = 0;
  let broke = false;
  let rest: Inline[] | null = null;
  for (; k < c.length; k++) {
    const x = c[k];
    if (typeof x === 'string') {
      const lead = x.length - x.trimStart().length;
      if (items.length && x.slice(0, lead).includes('\n')) broke = true;
      if (lead === x.length) continue;
      rest = [x.slice(lead), ...c.slice(k + 1)];
      break;
    }
    if (x.t === 'br') {
      if (items.length) broke = true;
      continue;
    }
    if (x.t === 'img' && 'media' in x) {
      items.push(x.media);
      alt.push(x.alt);
    } else if (x.t === 'media') {
      items.push(x.media);
      alt.push('');
    } else if (x.t === 'folder' && x.more === 0 && x.media.length) {
      items.push(...x.media);
      for (let n = 0; n < x.media.length; n++) alt.push('');
    } else {
      rest = c.slice(k);
      break;
    }
    broke = false;
  }
  return { items, alt, rest, broke };
}

/** Inline content as a gallery (only pictures and media, or those on their own lines and a caption under them), or null. */
function galleryOf(c: readonly Inline[], meta: Omit<BlockMeta, 'id'>, captions: boolean): Block | null {
  const run = mediaRun(c);
  if (!run.items.length) return null;
  if (run.rest !== null && (!captions || !run.broke)) return null;
  const caption = run.rest === null ? null : merged(run.rest);
  return {
    t: 'media',
    items: run.items,
    ...(caption && caption.length ? { caption } : {}),
    ...(run.alt.some(Boolean) ? { alt: run.alt } : {}),
    id: '',
    ...meta,
  };
}

type Builder = { cx: Ctx; slug: (text: string) => string; toc: TocEntry[] };

function toBlocks(raws: readonly Raw[], b: Builder, inItem = false): Block[] {
  return raws.map((r) => toBlock(r, b, inItem));
}

function toBlock(r: Raw, b: Builder, inItem: boolean): Block {
  const meta = { line: r.n, hash: hashOf(r.src) };
  switch (r.t) {
    case 'h': {
      const c = parseInline(r.text, b.cx);
      const text = plainText(c);
      const slug = b.slug(text);
      b.toc.push({ level: r.level, text, slug });
      return { t: 'h', level: r.level, slug, c, id: '', ...meta };
    }
    case 'p': {
      const c = parseInline(r.text, b.cx);
      return (inItem ? null : galleryOf(c, meta, true)) ?? { t: 'p', c, id: '', ...meta };
    }
    case 'list': {
      const items = r.items.map((it): ListItem => {
        const c = toBlocks(it.c, b, true);
        return it.task === undefined ? { c } : { task: it.task, c };
      });
      return listGallery(items, meta) ?? { t: 'list', ordered: r.ordered, ...(r.ordered ? { start: r.start } : {}), items, id: '', ...meta };
    }
    case 'quote':
      return { t: 'quote', c: toBlocks(r.c, b), id: '', ...meta };
    case 'code':
      return { t: 'code', lang: r.lang, text: r.text, id: '', ...meta };
    case 'table': {
      const head = r.head.map((cell) => parseInline(cell, b.cx));
      const rows = r.rows.map((row) => {
        const cells = row.map((cell) => parseInline(cell, b.cx));
        while (cells.length < head.length) cells.push([]);
        return cells;
      });
      return { t: 'table', align: r.align, head, rows, id: '', ...meta };
    }
    case 'hr':
      return { t: 'hr', id: '', ...meta };
    case 'managed':
      return { t: 'managed', name: r.name, c: toBlocks(r.c, b), id: '', ...meta };
  }
}

/** A list whose every item is only media (no task box, one paragraph of pictures, media or whole folders) as one gallery. */
function listGallery(items: readonly ListItem[], meta: Omit<BlockMeta, 'id'>): Block | null {
  if (!items.length) return null;
  const all: number[] = [];
  const alt: string[] = [];
  for (const it of items) {
    const only = it.c[0];
    if (it.task !== undefined || it.c.length !== 1 || only.t !== 'p') return null;
    const g = galleryOf(only.c, meta, false);
    if (!g || g.t !== 'media') return null;
    all.push(...g.items);
    alt.push(...(g.alt ?? g.items.map(() => '')));
  }
  return { t: 'media', items: all, ...(alt.some(Boolean) ? { alt } : {}), id: '', ...meta };
}

/** Number the blocks b0, b1, ... in document order (a container before what it holds). */
function numbered(blocks: readonly Block[], next: { k: number }) {
  for (const bl of blocks) {
    bl.id = `b${next.k++}`;
    if (bl.t === 'quote' || bl.t === 'managed') numbered(bl.c, next);
    else if (bl.t === 'list') for (const it of bl.items) numbered(it.c, next);
    else if (bl.t === 'footnotes') for (const it of bl.items) numbered(it.c, next);
  }
}

/**
 * A wiki page's body (frontmatter already taken off) as blocks, and its contents (every heading, in order). Line
 * numbers count from the body's first line. CRLF, CR and a byte order mark are read as LF and nothing.
 */
export function parseWikiMarkdown(body: string, opts: ParseOpts = {}): ParsedWiki {
  let text = String(body ?? '');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  text = text.replace(/\r\n?/g, '\n');
  const lines: Line[] = text.split('\n').map((s, k) => ({ s, n: k + 1 }));
  const defs: Defs = { refs: new Map(), notes: new Map(), noteOrder: [] };
  const raws = parseLines(lines, 0, defs);
  const { link, image, code, ref } = opts;
  const cx: Ctx = {
    defs,
    link: link ?? defaultLink,
    image: image ?? ((src: string) => ({ missing: src })),
    code: code ?? null,
    ref: ref ?? null,
    used: new Set(),
    usedOrder: [],
  };
  const builder: Builder = { cx, slug: slugger(), toc: [] };
  const blocks = toBlocks(raws, builder);
  if (defs.notes.size) {
    // the footnotes in the order the page first cites them (a note may cite another), then the ones it never cites
    const items: FootnoteItem[] = [];
    const done = new Set<string>();
    const add = (key: string) => {
      const note = defs.notes.get(key);
      if (!note || done.has(key)) return;
      done.add(key);
      items.push({ id: note.id, c: toBlocks(note.c, builder) });
    };
    for (let k = 0; k < cx.usedOrder.length; k++) add(cx.usedOrder[k]);
    for (const key of defs.noteOrder) add(key);
    const notes = defs.noteOrder.map((key) => defs.notes.get(key)).filter((n): n is Note => n !== undefined);
    blocks.push({ t: 'footnotes', items, id: '', line: Math.min(...notes.map((n) => n.n)), hash: hashOf(notes.map((n) => n.src).join('\n')) });
  }
  numbered(blocks, { k: 0 });
  return { blocks, toc: builder.toc };
}
