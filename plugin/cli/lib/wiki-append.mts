// `pixelriver wiki append <page> --section "<heading>" (--text "<md>" | --stdin)`: append markdown under a section of a wiki
// page without losing the page's line endings. Game agents on Windows edited CRLF pages with String.replace on "\n"
// patterns and the edits missed silently; this finds the section on the page's LF text and
// writes it back in the page's own style (eol.mts): CRLF stays CRLF, LF stays LF, a BOM stays, mixed endings become
// the page's majority.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { CliError } from './output.mts';
import { normalizeText } from './frontmatter.mts';
import { eolName, styled, textStyle } from './eol.mts';
import { HEADING_RE } from './wiki.mts';

const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})/;
const LIST_RE = /^\s*(?:[-*+]|\d+[.)])\s+/;
const TABLE_RE = /^\s*\|/;
export const MAX_APPEND_CHARS = 100_000;

const fail = (message: string, code: string, fix?: string) => new CliError(message, 1, { error: { code, ...(fix ? { fix } : {}) } });

/** A heading's text for matching: no markdown emphasis or code marks, links as their text, case and spacing folded. */
export function headingKey(text: unknown) {
  return String(text ?? '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** The section argument: "Notes" or "## Notes" (the hashes give its level). */
export function parseSection(raw: unknown) {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  const m = /^(#{1,6})\s+(.+)$/.exec(s);
  const title = (m ? m[2] : s).trim();
  if (!title || title.length > 200 || /^#+$/.test(title)) throw fail(`--section needs the heading's text (got "${s.slice(0, 60)}"), e.g. --section "Tuning notes" or --section "## Tuning notes"`, 'wiki-append-section');
  return { title, level: m ? m[1].length : null };
}

/** The index of the first body line (after a frontmatter block), 0 when there is none. */
function bodyStart(lines: readonly string[]) {
  if (!/^---\s*$/.test(lines[0] ?? '')) return 0;
  for (let i = 1; i < lines.length; i++) if (/^(---|\.\.\.)\s*$/.test(lines[i])) return i + 1;
  return 0;
}

/** The headings of the body, outside code fences: { i (0-based line), level, title }. */
export function headingsOf(lines: readonly string[], from = 0) {
  const out = [];
  let fence = null;
  for (let i = from; i < lines.length; i++) {
    const f = FENCE_RE.exec(lines[i]);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      continue;
    }
    if (f) {
      fence = f[1];
      continue;
    }
    const h = HEADING_RE.exec(lines[i]);
    if (h) out.push({ i, level: h[1].length, title: h[2] });
  }
  return out;
}

/**
 * The line after the last table (kind 'table') or list (kind 'list', with its indented or lazy continuation lines) in
 * lines[from, to), outside code fences; null when there is none.
 */
function blockEnd(lines: readonly string[], from: number, to: number, kind: 'table' | 'list') {
  let fence = null;
  let last = null;
  for (let i = from; i < to; i++) {
    const f = FENCE_RE.exec(lines[i]);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      continue;
    }
    if (f) {
      fence = f[1];
      continue;
    }
    if (kind === 'table' ? TABLE_RE.test(lines[i]) : LIST_RE.test(lines[i])) last = i;
  }
  if (last === null) return null;
  let end = last + 1;
  if (kind !== 'list') return end;
  // a list item's own lines: lazy continuation up to a blank line, or a heading, a table or a fence indented less than
  // the item's content column (a table indented to that column is the item's own); a fence indented to the
  // item's content column (its code block) up to its closing line; and after blank lines, lines still indented to that
  // column (a loose item's next paragraph)
  const content = LIST_RE.exec(lines[last])![0].length;
  while (end < to) {
    const l = lines[end];
    const f = INDENTED_FENCE_RE.exec(l);
    if (f && indentOf(l) >= content) {
      let close = end + 1;
      while (close < to && !closesFence(lines[close], f[2])) close++;
      end = Math.min(close + 1, to);
      continue;
    }
    if (l.trim()) {
      if (indentOf(l) < content && (HEADING_RE.test(l) || TABLE_RE.test(l) || FENCE_RE.test(l))) break;
      end++;
      continue;
    }
    let next = end;
    while (next < to && !lines[next].trim()) next++;
    if (next >= to || indentOf(lines[next]) < content) break;
    end = next;
  }
  return end;
}

/** A fence line at any indentation: [, indent, fence]. */
const INDENTED_FENCE_RE = /^([ \t]*)(`{3,}|~{3,})/;
/** A line's indentation in columns (a tab is 4). */
const indentOf = (line: string) => /^[ \t]*/.exec(line)![0].replace(/\t/g, '    ').length;
/** Does `line` close a code block opened by `fence`? */
const closesFence = (line: string, fence: string) => {
  const m = INDENTED_FENCE_RE.exec(line);
  return Boolean(m && m[2][0] === fence[0] && m[2].length >= fence.length && !line.slice(m[0].length).trim());
};

/**
 * Append `text` under `section` in a page's text (any line endings). Returns the new text in the page's own style
 * and what was done. Pure (no file access). The text ends the section's own body, before its first subsection; a table
 * row joins the section's own table and a list item its own list even when a paragraph follows them.
 * `afterSubsections`: at the very end of the section, after its subsections (the older placement). `replace`: the text
 * takes the place of the section's own text (a placeholder such as "Not grown yet"; its subsections stay), and
 * `replaced` counts the lines it took out.
 * @param raw the page as read
 */
export function appendToSection(raw: string, { section, text, level = null, afterSubsections = false, replace = false }: { section: string; text: string; level?: number | null; afterSubsections?: boolean; replace?: boolean }): { text: string; created: boolean; level: number; heading: string; line: number; lines: number; where: 'end' | 'table' | 'list' | 'before-subsection' | 'replaced'; before: string | null; replaced: number; style: ReturnType<typeof textStyle> } {
  const style = textStyle(raw);
  const want = parseSection(section);
  const add = normalizeText(text).replace(/\s+$/, '').split('\n');
  while (add.length && !add[0].trim()) add.shift();
  if (!add.length) throw fail('nothing to append: --text (or stdin) is empty', 'wiki-append-text');
  if (level !== null && (!Number.isInteger(level) || level < 1 || level > 6)) throw fail('--level must be 1-6', 'wiki-append-level');
  if (replace && afterSubsections) throw fail('--replace takes the place of the section\'s own text, before its subsections: it does not go with --after-subsections', 'wiki-append-replace');
  const src = normalizeText(raw);
  const lines = src.split('\n');
  if (lines.length > 1 && lines.at(-1) === '') lines.pop();
  const start = bodyStart(lines);
  const heads = headingsOf(lines, start);
  const key = headingKey(want.title);
  const hits = heads.filter((h) => headingKey(h.title) === key && (want.level === null || h.level === want.level));
  if (hits.length > 1) {
    throw fail(`${hits.length} sections are headed "${want.title}" (lines ${hits.map((h) => h.i + 1).join(', ')}): name one by its level (--section "${'#'.repeat(hits[0].level)} ${want.title}") or make the headings differ`, 'wiki-append-ambiguous');
  }
  let created = false;
  let at;
  let lvl: number;
  let insert;
  let before = null;
  let where: 'end' | 'table' | 'list' | 'before-subsection' | 'replaced' = 'end';
  let replaced = 0;
  if (hits.length && replace) {
    const h = hits[0];
    lvl = h.level;
    const next = heads.find((x) => x.i > h.i && x.level <= h.level);
    const child = heads.find((x) => x.i > h.i && x.level > h.level && (!next || x.i < next.i)) ?? null;
    const stop = child ?? next;
    const end = stop ? stop.i : lines.length;
    replaced = lines.slice(h.i + 1, end).filter((l) => l.trim()).length;
    lines.splice(h.i + 1, end - h.i - 1, '', ...add, ...(stop ? [''] : []));
    at = h.i + 2;
    where = 'replaced';
    if (child) before = `${'#'.repeat(child.level)} ${child.title}`;
  } else if (hits.length) {
    const h = hits[0];
    lvl = h.level;
    const next = heads.find((x) => x.i > h.i && x.level <= h.level);
    // the section's own body ends at its first subsection (unless the text goes after the subsections)
    const child = afterSubsections ? null : heads.find((x) => x.i > h.i && x.level > h.level && (!next || x.i < next.i)) ?? null;
    const stop = child ?? next;
    const end = stop ? stop.i : lines.length;
    at = end;
    while (at > h.i + 1 && !lines[at - 1].trim()) at--;
    const kind = TABLE_RE.test(add[0]) ? 'table' : LIST_RE.test(add[0]) ? 'list' : null;
    const block = kind && !afterSubsections ? blockEnd(lines, h.i + 1, at, kind) : null;
    if (block !== null && block < at) {
      // into the section's own table or list, ahead of the paragraph that follows it
      lines.splice(block, 0, ...add);
      at = block;
      where = kind!;
    } else {
      const prev = lines[at - 1] ?? '';
      // a list item after a list, a table row after a table: no blank line between (it would split the list or table)
      const joins = at > h.i + 1 && ((kind === 'list' && LIST_RE.test(prev)) || (kind === 'table' && TABLE_RE.test(prev)) || (kind === 'list' && block === at));
      insert = [...(joins ? [] : ['']), ...add];
      // one blank line before the next heading
      if (stop) insert.push('');
      // drop the blank lines the insert replaces (between the section's last line and the next heading)
      lines.splice(at, end - at, ...insert);
      at += joins ? 0 : 1;
      if (joins && kind) where = kind;
      if (child) {
        before = `${'#'.repeat(child.level)} ${child.title}`;
        if (!joins) where = 'before-subsection';
      }
    }
  } else {
    created = true;
    const top = heads.length ? Math.min(...heads.map((x) => x.level)) : 1;
    lvl = level ?? want.level ?? (top === 1 ? 2 : top);
    // a page's last section stays "Open questions" (okf.md): a new section goes before it
    const last = heads.filter((x) => x.level <= lvl).at(-1);
    if (last && last.level === lvl && /^open questions?$/.test(headingKey(last.title))) {
      let end = last.i;
      while (end > start && !lines[end - 1].trim()) end--;
      insert = [...(end > start ? [''] : []), `${'#'.repeat(lvl)} ${want.title}`, '', ...add, ''];
      lines.splice(end, last.i - end, ...insert);
      at = end + (end > start ? 1 : 0) + 2;
      before = `${'#'.repeat(last.level)} ${last.title}`;
    } else {
      while (lines.length > start && !lines.at(-1)!.trim()) lines.pop();
      insert = [...(lines.length > start ? [''] : []), `${'#'.repeat(lvl)} ${want.title}`, '', ...add];
      at = lines.length + (lines.length > start ? 1 : 0) + 2;
      lines.push(...insert);
    }
  }
  const out = `${lines.join('\n')}\n`;
  return { text: styled(out, style), created, level: lvl, heading: `${'#'.repeat(lvl)} ${hits[0]?.title ?? want.title}`, line: at + 1, lines: add.length, where, before, replaced, style };
}

/**
 * Append to a page file in place (appendToSection); refused when the file is missing.
 */
export function appendSectionFile(file: string, spec: Parameters<typeof appendToSection>[1]): ReturnType<typeof appendToSection> {
  if (!existsSync(file)) throw fail(`no such page: ${file}`, 'wiki-append-page', 'pixelriver wiki new <path> --type <type> --title "<title>" makes one');
  const raw = readFileSync(file, 'utf8');
  if (spec.text && String(spec.text).length > MAX_APPEND_CHARS) throw fail(`the text is longer than ${MAX_APPEND_CHARS} characters`, 'wiki-append-text');
  const r = appendToSection(raw, spec);
  writeFileSync(file, r.text);
  return r;
}

/** The result as one line. */
export function appendText(rel: string, r: ReturnType<typeof appendToSection>) {
  const n = `${r.lines} line${r.lines === 1 ? '' : 's'}`;
  if (r.where === 'replaced') return `${rel}: replaced the text of "${r.heading}" (${r.replaced} line${r.replaced === 1 ? '' : 's'}) with ${n}${r.before ? `, before its subsection "${r.before}"` : ''} (from line ${r.line}); kept its ${eolName(r.style)} line endings${r.style.bom ? ' and byte-order mark' : ''}`;
  // the literal names three of r.where's values: the others read undefined (a widening of the literal's own type)
  const into = ({ table: `to the table of "${r.heading}"`, list: `to the list of "${r.heading}"`, 'before-subsection': `at the end of "${r.heading}"'s own text` } as Partial<Record<typeof r.where, string>>)[r.where] ?? `at the end of "${r.heading}"`;
  const how = r.created ? `created "${r.heading}" ${r.before ? `before "${r.before}"` : 'at the end of the page'} and appended ${n} under it` : `appended ${n} ${into}${r.before ? `, before its subsection "${r.before}"` : ''}`;
  return `${rel}: ${how} (from line ${r.line}); kept its ${eolName(r.style)} line endings${r.style.bom ? ' and byte-order mark' : ''}${r.style.mixed ? ` (it had mixed endings: now all ${eolName(r.style)})` : ''}`;
}
