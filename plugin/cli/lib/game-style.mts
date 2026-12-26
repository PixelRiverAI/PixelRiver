// The game's own art style: the atlas style it is made in, recorded in two places that must agree.
//   pixelriver/project.json `style`: { id, name, from, at, why? }: id and name from the style atlas (styles.mts), `from`
//     how it was chosen (pick: in the Style Browser; picture: matched to the creator's own picture; named: the creator
//     named it; agent: the agent's own pick, in a build that asks nothing), `at` when it was recorded, `why` the agent's reasons and departures in a line (a picture matched by eye).
//   the wiki's art/direction.md: the line `- Style: <id> (<name>)` under a `## Style` section, with a `why` as
//     `- Style: <id> (<name>), <how it was chosen>: <why>`.
// `pixelriver styles use` writes both, `pixelriver project set` checks the key (project.mts), `pixelriver status` and
// Home show it, and `pixelriver wiki lint` warns when a target is locked with no style or the two places differ
// (lint-targets.mts). A leaf module: project.mts and the lint read it, so it imports nothing that reads a project.
import { isIsoDateTime } from './dates.mts';
import { styled, textStyle } from './eol.mts';

/** How a style was chosen: picked in the Style Browser, matched to the creator's picture, named by the creator, or the agent's own pick. */
export type StyleFrom = 'pick' | 'picture' | 'named' | 'agent';
/** project.json `style`: `why` (optional) is one line of the reasons and departures it was chosen with. */
export type GameStyle = { id: string; name: string; from: StyleFrom; at: string; why?: string };
/** What project.json says of the style: none recorded, a record, or a value that is no record (and why). */
export type GameStyleRead = { state: 'none' } | { state: 'ok'; style: GameStyle } | { state: 'invalid'; why: string };
/** The longest `why`: one line of reasons. */
export const WHY_MAX = 1000;
/** The style line on art/direction.md: its id, the name in brackets (null when it has none) and its 1-based line. */
export type DirectionStyle = { id: string; name: string | null; line: number };

export const STYLE_FROM: readonly StyleFrom[] = Object.freeze(['pick', 'picture', 'named', 'agent']);
/** The page that carries the style line, wiki-relative. */
export const DIRECTION_REL = 'art/direction.md';
/** The section that holds the style line. */
export const STYLE_SECTION = 'Style';
/** In words, after "from": how the style was chosen. */
export const FROM_WORDS: Readonly<Record<StyleFrom, string>> = Object.freeze({
  pick: 'picked in the Style Browser',
  picture: "matched to the creator's picture",
  named: 'named by the creator',
  agent: 'picked by the agent',
});

const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const KEYS = Object.freeze(['id', 'name', 'from', 'at', 'why']);
const HEADING_RE = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})/;
/**
 * `- Style: moody-pixel (Moody Dithered Pixel)`, the id in backticks too, and anything after the name: [, id, name].
 * A hand may write `style:` or the id in capitals; an atlas id is lower case, so the id is read lower-cased.
 */
const STYLE_LINE_RE = /^\s*[-*+]\s+Style:\s*`?([a-z0-9]+(?:-[a-z0-9]+)*)`?(?:\s*\(([^()]*)\))?(?:[\s,:;.].*)?$/i;
const TODO_RE = /TODO\(pixelriver\)/;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isFrom = (v: unknown): v is StyleFrom => STYLE_FROM.some((f) => f === v);
const shown = (v: unknown) => (JSON.stringify(v) ?? String(v)).slice(0, 80);

/**
 * Why `v` is no project.json `style` record, or null when it is one: an object of exactly id (an atlas id's shape),
 * name, from (pick, picture or named) and at (an ISO time). With `nameOf` (the atlas: an id's style name, or null when
 * no style has it), the id must be a style's and the name that style's.
 */
export function styleProblem(v: unknown, nameOf?: (id: string) => string | null): string | null {
  const read = checkStyle(v, nameOf);
  return 'why' in read ? read.why : null;
}

/** `v` as a `style` record, or why it is none (styleProblem's checks). */
function checkStyle(v: unknown, nameOf?: (id: string) => string | null): { style: GameStyle } | { why: string } {
  if (!isObj(v)) return { why: `style must be an object { id, name, from, at } (got ${shown(v)}): pixelriver styles use <id> writes it` };
  const extra = Object.keys(v).filter((k) => !KEYS.includes(k));
  if (extra.length) return { why: `style has unknown key${extra.length === 1 ? '' : 's'} ${extra.slice(0, 4).map((k) => k.slice(0, 40)).join(', ')} (it holds id, name, from, at and why)` };
  const { id, name, from, at, why } = v;
  if (typeof id !== 'string' || !ID_RE.test(id)) return { why: `style.id must be a style's id, e.g. moody-pixel (got ${shown(id)}): pixelriver styles list prints them` };
  if (typeof name !== 'string' || !name.trim()) return { why: `style.name must be the style's name (got ${shown(name)})` };
  if (!isFrom(from)) return { why: `style.from must be one of ${STYLE_FROM.join(', ')}: how the style was chosen (got ${shown(from)})` };
  if (typeof at !== 'string' || !isIsoDateTime(at)) return { why: `style.at must be an ISO 8601 time with seconds and an offset (got ${shown(at)})` };
  if (why !== undefined && whyProblem(why) !== null) return { why: `style.why ${whyProblem(why)} (got ${shown(why)})` };
  if (nameOf) {
    const named = nameOf(id);
    if (named === null) return { why: `style.id "${id.slice(0, 64)}" is no style of the atlas: pixelriver styles list prints the ids` };
    if (named !== name) return { why: `style.name must be ${JSON.stringify(named)}, the atlas's name for ${id} (got ${shown(name)})` };
  }
  return { style: { id, name, from, at, ...(typeof why === 'string' ? { why } : {}) } };
}

/** Why `v` is no `why` (one line of words, at most WHY_MAX characters), or null when it is one; the clause follows "why". */
export function whyProblem(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim()) return 'must be the reasons in words';
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(v)) return 'must be one line';
  if (v.length > WHY_MAX) return `must be at most ${WHY_MAX} characters`;
  if (v !== v.trim()) return 'must not start or end with a space';
  return null;
}

/** `--why` text as a `why`: line breaks, tabs and other control characters as one space, runs of spaces as one, trimmed. */
export const whyText = (text: string) => text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/ {2,}/g, ' ').trim();

/** The style project.json records (`project.style`): none, a record, or why the value is none (shape only, no atlas). */
export function readGameStyle(project: Record<string, unknown> | null | undefined): GameStyleRead {
  if (!project || project.style === undefined || !Object.hasOwn(project, 'style')) return { state: 'none' };
  const read = checkStyle(project.style);
  return 'why' in read ? { state: 'invalid', why: read.why } : { state: 'ok', style: read.style };
}

/** The style line as art/direction.md carries it: `- Style: <id> (<name>)`, and with a why `, <how it was chosen>: <why>`. */
export const styleLine = (style: StyleShown) => `- Style: ${style.id} (${style.name})${style.why ? `, ${FROM_WORDS[style.from]}: ${style.why}` : ''}`;
/** What the style line shows of a style. */
type StyleShown = Pick<GameStyle, 'id' | 'name' | 'from' | 'why'>;

/** A page's text as LF lines, without a BOM or the empty line after its last line break. */
function linesOf(raw: string): string[] {
  let s = String(raw ?? '');
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  const lines = s.replace(/\r\n?/g, '\n').split('\n');
  if (lines.length > 1 && lines.at(-1) === '') lines.pop();
  return lines;
}

/** The index of the first body line (after a frontmatter block), 0 when there is none. */
function bodyStart(lines: readonly string[]): number {
  if (!/^---\s*$/.test(lines[0] ?? '')) return 0;
  for (let i = 1; i < lines.length; i++) if (/^(---|\.\.\.)\s*$/.test(lines[i])) return i + 1;
  return 0;
}

type Heading = { i: number; level: number; title: string };

/** The body's headings outside code fences, each with its 0-based line. */
function headingsOf(lines: readonly string[], from: number): Heading[] {
  const out: Heading[] = [];
  let fence: string | null = null;
  for (let i = from; i < lines.length; i++) {
    const f = FENCE_RE.exec(lines[i]);
    if (fence !== null) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      continue;
    }
    if (f) {
      fence = f[1];
      continue;
    }
    const h = HEADING_RE.exec(lines[i]);
    if (h) out.push({ i, level: h[1].length, title: h[2].replace(/[*_`]+/g, '').trim() });
  }
  return out;
}

/** The `## Style` section: its heading line and the line its body ends before (the next heading of its level or above). */
function styleSection(lines: readonly string[]): { head: number; end: number; heads: Heading[] } | { head: null; heads: Heading[] } {
  const heads = headingsOf(lines, bodyStart(lines));
  const at = heads.findIndex((h) => h.level === 2 && h.title.toLowerCase() === STYLE_SECTION.toLowerCase());
  if (at < 0) return { head: null, heads };
  const next = heads.slice(at + 1).find((h) => h.level <= 2);
  return { head: heads[at].i, end: next ? next.i : lines.length, heads };
}

/** The first `- Style:` line of the section, as its 0-based index and what it says. */
function styleLineIn(lines: readonly string[], head: number, end: number): { i: number; id: string; name: string | null } | null {
  for (let i = head + 1; i < end; i++) {
    const m = STYLE_LINE_RE.exec(lines[i]);
    if (m) return { i, id: m[1].toLowerCase(), name: m[2] === undefined || !m[2].trim() ? null : m[2].trim() };
  }
  return null;
}

/** The style line under `## Style` on an art/direction.md text, or null when the page has none. */
export function directionStyle(raw: string): DirectionStyle | null {
  const lines = linesOf(raw);
  const s = styleSection(lines);
  if (s.head === null) return null;
  const found = styleLineIn(lines, s.head, s.end);
  return found ? { id: found.id, name: found.name, line: found.i + 1 } : null;
}

/**
 * An art/direction.md text with the style line `- Style: <id> (<name>)` under `## Style`: it replaces the section's
 * earlier `- Style:` line, else its first TODO(pixelriver) line, else it opens the section's body; a page with no such
 * section gets one after its first heading block (before the second heading, else at the end). Pure; the text keeps
 * its line endings and BOM (eol.mts). `changed` is false when the page already says it.
 */
export function withDirectionStyle(raw: string, style: StyleShown): { text: string; changed: boolean; how: 'kept' | 'replaced' | 'todo' | 'added' | 'section' } {
  const lines = linesOf(raw);
  const line = styleLine(style);
  const s = styleSection(lines);
  let how: 'kept' | 'replaced' | 'todo' | 'added' | 'section';
  if (s.head !== null) {
    const found = styleLineIn(lines, s.head, s.end);
    const todo = found ? -1 : lines.slice(s.head + 1, s.end).findIndex((l) => TODO_RE.test(l));
    if (found) {
      how = lines[found.i] === line ? 'kept' : 'replaced';
      lines[found.i] = line;
    } else if (todo >= 0) {
      how = 'todo';
      lines[s.head + 1 + todo] = line;
    } else {
      how = 'added';
      let first = s.head + 1;
      while (first < s.end && !lines[first].trim()) first++;
      // the line opens the body: one blank line after the heading, and one before what was there
      lines.splice(s.head + 1, first - (s.head + 1), '', line, ...(first < s.end ? [''] : []));
    }
  } else {
    how = 'section';
    // after the first heading block: before the heading that follows the page's first one
    const second = s.heads[1];
    let at = second ? second.i : lines.length;
    while (at > 0 && !lines[at - 1].trim()) at--;
    const block = [...(at > 0 ? [''] : []), `## ${STYLE_SECTION}`, '', line, ...(second ? [''] : [])];
    lines.splice(at, (second ? second.i : lines.length) - at, ...block);
  }
  if (how === 'kept') return { text: raw, changed: false, how };
  return { text: styled(`${lines.join('\n')}\n`, textStyle(raw)), changed: true, how };
}
