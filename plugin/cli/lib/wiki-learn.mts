// learnings.md entries (read and append under a lock) and the wiki inbox that subagents' report lines go to.
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { normalizeText, parseFrontmatter } from './frontmatter.mts';
import { styled, textStyle } from './eol.mts';
import { isoDateTime, localDate } from './dates.mts';
import { errorCode } from './guards.mts';
import { CliError } from './output.mts';
import { linkBelowScratch } from './paths.mts';
import { withFileLock } from './services/fsutil.mts';

export const LEARNINGS_PAGE = 'learnings.md';
export const LOCK_DIR = path.join('.pixelriver', 'locks');
export const INBOX_FILE = path.join('.pixelriver', 'wiki-inbox.md');
/** Where `pixelriver wiki inbox` moves the items it lists (nothing a subagent wrote is lost). */
export const INBOX_ARCHIVE = path.join('.pixelriver', 'wiki-inbox.log');
/** At most this many characters per learning field and per inbox item. */
export const FIELD_MAX = 1000;
export const INBOX_ITEM_MAX = 600;

const HEADING_LINE_RE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})/;
/** H2 sections that hold entries as H3s ("## Entries") or are not entries at all. */
const CONTAINER_RE = /^(?:entries|learnings|gotchas|lessons)$/i;
const NOT_ENTRY_RE = /^(?:open questions?|questions|see also|sources|references)\b/i;
const NONE_LINE_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__|\*|_)?none(?:\s+yet)?[.!]?(?:\*\*|__|\*|_)?\s*$/i;
const TODO_RE = /TODO\(pixelriver\)/;
const DATE_RE = /\b(20\d\d-\d\d-\d\d)\b/;
/** A repo path with a folder (`src/a.ts`, `public/x/y.png`) in backticks or prose, also before a sentence's full stop. */
export const CODE_PATH_RE = /(?<=^|[\s(`'"[])((?:\.\/)?(?:[\w.@-]+\/)+[\w@-][\w.@-]*\.[A-Za-z][A-Za-z0-9]{0,7})(?=$|[\s)`'",;:\]]|\.(?:\s|$))/g;

/** Markdown to plain text: links to their text, no backticks, asterisks or emphasis underscores (THROW_MAX_RANGE keeps its own). */
export const plainText = (s: unknown) =>
  String(s ?? '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*`]/g, '')
    .replace(/(^|[\s(])_{1,2}(?=\S)|(?<=\S)_{1,2}(?=$|[\s).,;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
const plain = plainText;
const oneLine = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** A top-level list item ("- 2026-10-21: OpenAI sprites come back with …"): a dated-bullet entry under "## Entries". */
const TOP_BULLET_RE = /^ ?(?:[-*+]|\d{1,3}[.)])\s+(\S.*)$/;

/** A dated bullet's title: its text without the leading date, cut at the first sentence end or 90 characters. */
function bulletTitle(text: string) {
  const t = plain(text).replace(/^(?:\*\*|__)?\s*\d{4}-\d\d-\d\d\b\s*(?:\*\*|__)?\s*[:—–-]?\s*/, '');
  const sentence = /^(.{12,}?[.!?])(?:\s|$)/.exec(t)?.[1] ?? t;
  return sentence.length > 90 ? `${sentence.slice(0, 89).replace(/\s+\S*$/, '')}…` : sentence;
}

/** An entry as parseLearnings found it: its heading, and where its lines start and end (0-based, `end` set when it closes). */
type RawEntry = { title: string; line: number; level: number; start: number; end?: number; bullet?: boolean };

/**
 * The entries of a learnings page: "### <area>: <title>" under "## Entries" (the template), H2 entries of their own
 * ("## <title> (date)" with an "- Area:" bullet), and top-level list items under "## Entries" ("- 2026-10-21: …",
 * how older builds wrote them; `bullet: true`, titled by their first sentence). Line numbers are 1-based in
 * the whole file. Lint's learnings-empty, the status and hook counts, `pixelriver wiki brief` and `pixelriver learnings harvest`
 * all count with this.
 * @param text the page, frontmatter included
 */
export function parseLearnings(text: string): Array<{
  title: string; area: string | null; line: number; level: number; date: string | null; symptom: string | null;
  cause: string | null; fix: string | null; files: string[]; pixelriver: boolean; text: string; bullet?: boolean;
}> {
  const src = normalizeText(text);
  const { body } = parseFrontmatter(src);
  const lines = src.split('\n');
  const first = src.length - body.length ? src.slice(0, src.length - body.length).split('\n').length - 1 : 0;
  const entries: RawEntry[] = [];
  let fence = null;
  let container = false;
  let open: RawEntry | null = null;
  const close = (end: number) => {
    if (!open) return;
    open.end = end;
    entries.push(open);
    open = null;
  };
  for (let i = first; i < lines.length; i++) {
    const f = FENCE_RE.exec(lines[i]);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      continue;
    }
    if (f) {
      fence = f[1];
      continue;
    }
    const h = HEADING_LINE_RE.exec(lines[i]);
    if (!h) {
      // under an Entries section with no heading entry open: each top-level list item is an entry
      const b: RegExpExecArray | null = container && (!open || open.bullet) ? TOP_BULLET_RE.exec(lines[i]) : null;
      if (b && !NONE_LINE_RE.test(lines[i]) && !TODO_RE.test(lines[i])) {
        close(i);
        open = { title: bulletTitle(b[1]), line: i + 1, level: 0, start: i, bullet: true };
      }
      continue;
    }
    const level = h[1].length;
    const title = plain(h[2]);
    if (level === 1) {
      close(i);
      container = false;
      continue;
    }
    if (level === 2) {
      close(i);
      container = CONTAINER_RE.test(title);
      if (!container && !NOT_ENTRY_RE.test(title)) open = { title, line: i + 1, level, start: i };
      continue;
    }
    if (level === 3 && container) {
      close(i);
      open = { title, line: i + 1, level, start: i };
    }
  }
  close(lines.length);
  return entries.map((e) => entryOf(e, lines.slice(e.start, e.end)));
}

/** One parsed entry from its heading and lines. */
function entryOf(e: RawEntry, chunk: string[]) {
  const textOf = chunk.join('\n').replace(/\s+$/, '');
  const field = (name: string) => {
    const re = new RegExp(`^\\s*(?:[-*+]\\s+)?(?:\\*\\*|__)?${name}(?:\\*\\*|__)?\\s*:\\s*(?:\\*\\*|__)?\\s*(.*)$`, 'i');
    const i = chunk.findIndex((l: string) => re.test(l));
    if (i < 0) return null;
    const parts = [re.exec(chunk[i])![1]]; // findIndex found a line this pattern (no g flag) matches
    // a wrapped bullet: indented lines that are not a new bullet
    for (let j = i + 1; j < chunk.length && /^\s{2,}\S/.test(chunk[j]) && !/^\s*[-*+]\s/.test(chunk[j]); j++) parts.push(chunk[j]);
    return oneLine(parts.join(' ')) || null;
  };
  const head = /^([^:`]{1,40}):\s+(.+)$/.exec(e.title);
  const areaField = field('Area');
  const area = head ? head[1].trim() : areaField ? areaField.replace(/\s*[(,;].*$/, '').replace(/\.$/, '').trim() || null : null;
  const cause = field('Cause');
  const files = [...new Set([...textOf.matchAll(CODE_PATH_RE)].map((m) => m[1].replace(/^\.\//, '')))];
  return {
    ...(e.bullet ? { bullet: true } : {}),
    title: e.title,
    area,
    line: e.line,
    level: e.level,
    date: DATE_RE.exec(textOf)?.[1] ?? null,
    symptom: field('Symptom'),
    cause,
    fix: field('Fix'),
    files,
    pixelriver: /^PixelRiver\b/i.test(cause ?? '') || /^\s*(?:[-*+]\s+)?(?:\*\*)?PixelRiver(?:\*\*)?\s*:\s*yes\b/im.test(textOf),
    text: textOf,
  };
}

/**
 * "<area>: <title>" split; null when there is no area before a colon.
 */
export function splitLearnTitle(s: string) {
  const m = /^\s*([^:]{1,60}?)\s*:\s*(\S.*?)\s*$/.exec(oneLine(s));
  return m ? { area: m[1], title: m[2] } : null;
}

/**
 * The lines of one entry in the standard format: "### <area>: <title>" then Symptom, Cause (with --pixelriver: "PixelRiver …"),
 * Fix, Files, Scope (with --scope: machine keeps it out of the cross-game store, game keeps it in) and the date.
 */
export function learningLines({ area, title, symptom, cause, fix, files = [], pixelriver = false, scope = null, date, level = 3 }: { area: string; title: string; symptom: string; cause: string; fix: string; files?: string[]; pixelriver?: boolean; scope?: 'machine' | 'game' | null; date: string; level?: number }) {
  const c = oneLine(cause);
  const lines = [`${'#'.repeat(level)} ${oneLine(area)}: ${oneLine(title)}`, '', `- Symptom: ${oneLine(symptom)}`, `- Cause: ${pixelriver && !/^PixelRiver\b/i.test(c) ? `PixelRiver: ${c}` : c}`, `- Fix: ${oneLine(fix)}`];
  if (files.length) lines.push(`- Files: ${files.map((f) => `\`${f}\``).join(', ')}`);
  if (scope) lines.push(`- Scope: ${scope}`);
  lines.push(`- Date: ${date}`);
  return lines;
}

/**
 * Run `fn` holding an exclusive lock file (fsutil.mts withFileLock; the lock's folder is made when missing). A lock
 * file older than `staleMs` is taken over; one that cannot be moved away (or is not a file) is waited out like a held
 * one. After `timeoutMs` a CliError names the lock (or, with `orRun`, `fn` runs anyway). A lock that cannot be made at
 * all (a read-only or foreign-owned locks folder) throws its file system error, also with `orRun`: at once where the
 * create error says so, and on Windows (where EPERM and EACCES can also mean a delete still pending, so they are
 * waited on) after `timeoutMs`, when the last create failed with one of the two and no lock file is there. The lock
 * is released only while it is still this take's. `open` and `platform` are test hooks.
 * @template T
 */
export function withLock<T>(lockFile: string, fn: () => T, { timeoutMs = 5000, staleMs = 30_000, orRun = false, what = 'the file', open, platform }: { timeoutMs?: number; staleMs?: number; orRun?: boolean; what?: string; open?: typeof import('node:fs').openSync; platform?: string } = {}): T {
  mkdirSync(path.dirname(lockFile), { recursive: true });
  return withFileLock(lockFile, fn, {
    staleMs,
    waitMs: timeoutMs,
    content: `${process.pid} ${new Date().toISOString()} ${randomBytes(6).toString('hex')}\n`,
    pause: () => 50,
    ...(open ? { open } : {}),
    ...(platform ? { platform } : {}),
    unlocked: (why, err) => {
      if (why === 'impossible') throw err;
      if ((errorCode(err) === 'EPERM' || errorCode(err) === 'EACCES') && lockFileIsMissing(lockFile)) throw err;
      if (!orRun) throw new CliError(`${what} is locked by another pixelriver process (${lockFile}); run the command again, or delete the lock file if no pixelriver is running`, 1);
    },
  });
}

/** True only when nothing is at `lockFile` (ENOENT); a lock that is there, or cannot be looked at, is not missing. */
function lockFileIsMissing(lockFile: string) {
  try {
    lstatSync(lockFile);
    return false;
  } catch (err) {
    return errorCode(err) === 'ENOENT';
  }
}

/** The lines with each run of blank lines outside code fences cut to one (fenced text stays as written). */
function collapseBlankRuns(lines: string[]) {
  const out: string[] = [];
  let fence = null;
  for (const l of lines) {
    const f = FENCE_RE.exec(l);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
    } else if (f) fence = f[1];
    else if (!l.trim() && out.length && !out.at(-1)!.trim()) continue; // out.length is not 0
    out.push(l);
  }
  return out;
}

/** Where a new entry goes in the page lines, and which placeholder lines it replaces. */
function insertionPlan(lines: string[], first: number) {
  const heads = [];
  let fence = null;
  for (let i = first; i < lines.length; i++) {
    const f = FENCE_RE.exec(lines[i]);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      continue;
    }
    if (f) {
      fence = f[1];
      continue;
    }
    const h = HEADING_LINE_RE.exec(lines[i]);
    if (h) heads.push({ i, level: h[1].length, title: plain(h[2]) });
  }
  const box = heads.find((h) => h.level === 2 && CONTAINER_RE.test(h.title));
  if (box) {
    const next = heads.find((h) => h.i > box.i && h.level <= 2);
    const end = next ? next.i : lines.length;
    const firstEntry = heads.find((h) => h.i > box.i && h.i < end && h.level === 3);
    const drop = [];
    for (let i = box.i + 1; i < (firstEntry ? firstEntry.i : end); i++) if (NONE_LINE_RE.test(lines[i]) || TODO_RE.test(lines[i])) drop.push(i);
    if (firstEntry) return { at: firstEntry.i, level: 3, drop, newSection: false };
    if (drop.length) return { at: drop[0], level: 3, drop, newSection: false };
    let at = end;
    while (at > box.i + 1 && !lines[at - 1].trim()) at--;
    return { at, level: 3, drop, newSection: false };
  }
  const entry = heads.find((h) => h.level === 2 && !NOT_ENTRY_RE.test(h.title));
  if (entry) return { at: entry.i, level: 2, drop: [], newSection: false };
  const open = heads.find((h) => h.level === 2 && NOT_ENTRY_RE.test(h.title));
  return { at: open ? open.i : lines.length, level: 3, drop: [], newSection: true };
}

/**
 * Append one entry to learnings.md, newest first: under "## Entries" (replacing "None yet." or the template's
 * TODO line), before the first H2 entry of a page that has no Entries section, else in a new "## Entries" section
 * before "## Open questions". Refuses an entry whose heading is already on the page. Holds `.pixelriver/locks/learnings.lock`.
 */
export function appendLearning(projectRoot: string, wikiRoot: string, entry: { area: string; title: string; symptom: string; cause: string; fix: string; files?: string[]; pixelriver?: boolean; scope?: 'machine' | 'game' | null }, { now = new Date() }: { now?: Date } = {}): { page: string; line: number; heading: string; replaced: boolean } {
  const file = path.join(wikiRoot, LEARNINGS_PAGE);
  return withLock(path.join(projectRoot, LOCK_DIR, 'learnings.lock'), () => {
    if (!existsSync(file)) throw new CliError(`${LEARNINGS_PAGE} does not exist in the wiki: run "pixelriver init" (it writes the page from its template), then run this again`, 1);
    const raw = readFileSync(file, 'utf8');
    const style = textStyle(raw);
    const text = normalizeText(raw);
    const { body } = parseFrontmatter(text);
    const lines = text.split('\n');
    const first = text.length - body.length ? text.slice(0, text.length - body.length).split('\n').length - 1 : 0;
    const plan = insertionPlan(lines, first);
    const block = learningLines({ ...entry, date: localDate(now), level: plan.level });
    const heading = block[0].replace(/^#+\s+/, '');
    const dup = parseLearnings(text).find((e) => e.title.toLowerCase() === plain(heading).toLowerCase());
    if (dup) throw new CliError(`${LEARNINGS_PAGE}:${dup.line} already has "${dup.title}": edit that entry, or give this one another title`, 1);
    const insert = plan.newSection ? ['## Entries', '', ...block, ''] : [...block, ''];
    const out = lines.slice();
    let at = plan.at;
    for (const i of [...plan.drop].sort((a, b) => b - a)) {
      out.splice(i, 1);
      if (i < at) at -= 1;
    }
    // one blank line before the entry, one after it
    while (at > 0 && !out[at - 1].trim()) {
      out.splice(at - 1, 1);
      at -= 1;
    }
    while (at < out.length && !out[at].trim()) out.splice(at, 1);
    out.splice(at, 0, '', ...insert);
    const written = collapseBlankRuns(out).join('\n').replace(/\s*$/, '\n');
    writeFileSync(file, styled(written, style));
    const line = written.split('\n').indexOf(block[0]) + 1;
    return { page: LEARNINGS_PAGE, line, heading, replaced: plan.drop.length > 0 };
  }, { what: LEARNINGS_PAGE });
}

// ------------------------------------------------------------------------------------------------- tried fixes
// "Tried and didn't work": learnings.md's "## Open questions" holds one top-level bullet per open problem; a fix that
// was tried and measured not to help is a nested bullet under it, so a resumed session reads it before trying it again:
//   - Screenshots in the forest stall past the 10 s deadline
//     - Tried 2026-10-26: shrink the models 99 -> 15.5 MB — result: no change, 2.7 s per screenshot
// A problem that is solved leaves the section (its answer becomes an entry); its tried lines go with it.

/** The section of learnings.md that holds open problems. */
const OPEN_RE = /^open questions?$/i;
/** A nested "Tried <date>: <idea> — result: <measured>" bullet. */
const TRIED_RE = /^\s{2,}[-*+]\s+(?:\*\*|__)?Tried(?:\*\*|__)?\b\s*(\d{4}-\d\d-\d\d)?\s*:?\s*(.*)$/i;
/** Where an idea ends and its measured result starts: " — result: ", else (hand-written) the last " -> " or " → ". */
const RESULT_SPLIT_RE = /\s+[—–-]{1,2}\s*(?:\*\*|__)?result(?:\*\*|__)?\s*:\s*/i;
const ARROW_SPLIT_RE = /\s+(?:->|→)\s+(?!.*\s(?:->|→)\s)/;

/** The "## Open questions" heading line and the line after the section (0-based), or null. */
function openSection(lines: string[], first: number) {
  let fence = null;
  let start = -1;
  for (let i = first; i < lines.length; i++) {
    const f = FENCE_RE.exec(lines[i]);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      continue;
    }
    if (f) {
      fence = f[1];
      continue;
    }
    const h = HEADING_LINE_RE.exec(lines[i]);
    if (!h) continue;
    if (start >= 0 && h[1].length <= 2) return { start, end: i };
    if (start < 0 && h[1].length === 2 && OPEN_RE.test(plain(h[2]))) start = i;
  }
  return start >= 0 ? { start, end: lines.length } : null;
}

type OpenProblem = { problem: string; line: number; tried: Array<{ idea: string; result: string | null; date: string | null; line: number }> };

/**
 * The open problems of a learnings page and the fixes tried for each (1-based lines in the whole file). Placeholder
 * bullets ("None.", a TODO(pixelriver) line) are not problems.
 * @param text the page, frontmatter included
 */
export function parseOpenProblems(text: string): OpenProblem[] {
  const src = normalizeText(text);
  const { body } = parseFrontmatter(src);
  const lines = src.split('\n');
  const first = src.length - body.length ? src.slice(0, src.length - body.length).split('\n').length - 1 : 0;
  const sec = openSection(lines, first);
  if (!sec) return [];
  const out: OpenProblem[] = [];
  let open: OpenProblem | null = null;
  for (let i = sec.start + 1; i < sec.end; i++) {
    const t = TRIED_RE.exec(lines[i]);
    if (t && open) {
      const [idea, result] = RESULT_SPLIT_RE.test(t[2]) ? t[2].split(RESULT_SPLIT_RE) : t[2].split(ARROW_SPLIT_RE);
      open.tried.push({ idea: plain(idea), result: result !== undefined ? plain(result) : null, date: t[1] ?? null, line: i + 1 });
      continue;
    }
    const b = TOP_BULLET_RE.exec(lines[i]);
    if (b && !NONE_LINE_RE.test(lines[i]) && !TODO_RE.test(lines[i])) {
      open = { problem: plain(b[1]), line: i + 1, tried: [] };
      out.push(open);
    } else if (b) open = null;
  }
  return out;
}

const fold2 = (s: unknown) => plain(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Which open problem `on` names: the one whose text equals it, else the ones that contain it (or that it contains),
 * ignoring case and punctuation.
 */
export function matchProblem(problems: Array<{ problem: string; line: number }>, on: unknown): Array<{ problem: string; line: number }> {
  const want = fold2(on);
  if (!want) return [];
  const exact = problems.filter((p) => fold2(p.problem) === want);
  if (exact.length) return exact;
  return problems.filter((p) => {
    const have = fold2(p.problem);
    return have.includes(want) || want.includes(have);
  });
}

/**
 * Record a fix that was tried and did not work under an open problem of learnings.md ("## Open questions"): under
 * the problem `on` names (a new open problem when none matches), or under the only open problem when `on` is not given.
 * Refused: several problems match, no problem is open and none is named, or the same idea is already recorded there.
 * Holds `.pixelriver/locks/learnings.lock`.
 */
export function appendTried(projectRoot: string, wikiRoot: string, { idea, result, on = null }: { idea: string; result: string; on?: string | null }, { now = new Date() }: { now?: Date } = {}): { page: string; line: number; problem: string; created: boolean } {
  const file = path.join(wikiRoot, LEARNINGS_PAGE);
  return withLock(path.join(projectRoot, LOCK_DIR, 'learnings.lock'), () => {
    if (!existsSync(file)) throw new CliError(`${LEARNINGS_PAGE} does not exist in the wiki: run "pixelriver init" (it writes the page from its template), then run this again`, 1);
    const raw = readFileSync(file, 'utf8');
    const style = textStyle(raw);
    const text = normalizeText(raw);
    const problems = parseOpenProblems(text);
    const lines = text.split('\n');
    const listed = (ps: Array<{ problem: string; line: number }>) => ps.map((p: { problem: string; line: number }) => `"${clipText(p.problem, 70)}" (line ${p.line})`).join(', ');
    let target: { problem: string; line: number } | null = null;
    if (on) {
      const hits = matchProblem(problems, on);
      if (hits.length > 1) throw new CliError(`--on "${oneLine(on)}" matches ${hits.length} open problems: ${listed(hits)}; name one more exactly`, 2);
      target = hits[0] ?? null;
    } else if (problems.length === 1) target = problems[0];
    else if (!problems.length) throw new CliError(`${LEARNINGS_PAGE} has no open problem to attach this to: name it with --on "<the problem>" (it is added under ## Open questions)`, 2);
    else throw new CliError(`${LEARNINGS_PAGE} has ${problems.length} open problems: say which with --on "<problem>" (${listed(problems)})`, 2);
    const tried = `  - Tried ${localDate(now)}: ${oneLine(idea)} — result: ${oneLine(result)}`;
    let at;
    let created = false;
    if (target) {
      // target is one of problems (problems[0], or a matchProblem hit among them): its line is found
      const p = problems.find((x) => x.line === target.line)!;
      const dup = p.tried.find((t) => fold2(t.idea) === fold2(idea));
      if (dup) throw new CliError(`${LEARNINGS_PAGE}:${dup.line} already records "${clipText(dup.idea, 70)}" under "${clipText(p.problem, 70)}": edit that line if the result changed`, 1);
      // after the problem's last nested line (its tried lines and any wrapped text)
      at = p.line;
      while (at < lines.length && /^\s{2,}\S/.test(lines[at])) at++;
      lines.splice(at, 0, tried);
    } else {
      created = true;
      const { body } = parseFrontmatter(text);
      const first = text.length - body.length ? text.slice(0, text.length - body.length).split('\n').length - 1 : 0;
      let sec = openSection(lines, first);
      if (!sec) {
        while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
        lines.push('', '## Open questions', '');
        sec = { start: lines.length - 2, end: lines.length };
      }
      // the section's top-level placeholder lines ("None.", the template's TODO) give way to the first problem
      for (let i = sec.end - 1; i > sec.start; i--) {
        if (!/^\s{2,}/.test(lines[i]) && (NONE_LINE_RE.test(lines[i]) || TODO_RE.test(lines[i]))) {
          lines.splice(i, 1);
          sec.end -= 1;
        }
      }
      at = sec.end;
      while (at > sec.start + 1 && !lines[at - 1].trim()) at--;
      const block = [`- ${oneLine(on)}`, tried];
      if (at === sec.start + 1) block.unshift('');
      lines.splice(at, 0, ...block);
      at += block.length - 1;
    }
    const written = collapseBlankRuns(lines).join('\n').replace(/\s*$/, '\n');
    writeFileSync(file, styled(written, style));
    const line = written.split('\n').indexOf(tried) + 1;
    return { page: LEARNINGS_PAGE, line: line || at + 1, problem: target ? target.problem : oneLine(on), created };
  }, { what: LEARNINGS_PAGE });
}

const clipText = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// ------------------------------------------------------------------------------------------------- wiki inbox

const INBOX_HEAD = [
  '# PixelRiver wiki inbox',
  '',
  'Report lines subagents ended with ("Learning: …", "Wiki: …"), copied by the SubagentStop hook. `pixelriver wiki inbox`',
  'lists and clears them: run `pixelriver wiki learn` for each Learning line and edit the named page for each Wiki line.',
  '',
].join('\n');
const ITEM_RE = /^- \[(Learning|Wiki)\] (.*)$/;
const FROM_SEP = ' — from ';
/** A report line a subagent ends with: "Learning: …" or "Wiki: …" (a bullet, quote or bold label is fine). */
const REPORT_LINE_RE = /^\s*(?:[-*+>]\s+)?(?:\*\*|__)?(Learning|Wiki)(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(\S.*)$/i;

/**
 * The "Learning:" and "Wiki:" lines of a report, in order, each on one line and at most INBOX_ITEM_MAX characters.
 */
export function reportLines(message: string): Array<{ kind: 'Learning' | 'Wiki'; text: string }> {
  const out: Array<{ kind: 'Learning' | 'Wiki'; text: string }> = [];
  let fence = null;
  for (const line of String(message ?? '').split(/\r?\n/)) {
    const f = FENCE_RE.exec(line);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      continue;
    }
    if (f) {
      fence = f[1];
      continue;
    }
    const m = REPORT_LINE_RE.exec(line);
    if (!m) continue;
    const text = oneLine(m[2].replace(/(?:\*\*|__)\s*$/, ''));
    if (text.length < 3 || /^(?:none|n\/a|nothing)\b[.!]?$/i.test(text)) continue;
    out.push({ kind: m[1][0].toUpperCase() === 'L' ? 'Learning' : 'Wiki', text: text.length > INBOX_ITEM_MAX ? `${text.slice(0, INBOX_ITEM_MAX - 1)}…` : text });
  }
  return out;
}

/**
 * The items waiting in .pixelriver/wiki-inbox.md.
 */
export function inboxItems(projectRoot: string): Array<{ kind: 'Learning' | 'Wiki'; text: string; from: string | null }> {
  let text;
  try {
    text = readFileSync(path.join(projectRoot, INBOX_FILE), 'utf8');
  } catch {
    return [];
  }
  const out: Array<{ kind: 'Learning' | 'Wiki'; text: string; from: string | null }> = [];
  for (const line of normalizeText(text).split('\n')) {
    const m = ITEM_RE.exec(line);
    if (!m) continue;
    const cut = m[2].lastIndexOf(FROM_SEP);
    out.push({ kind: m[1] as 'Learning' | 'Wiki', text: cut >= 0 ? m[2].slice(0, cut) : m[2], from: cut >= 0 ? m[2].slice(cut + FROM_SEP.length) : null });
  }
  return out;
}

/** Is a path a symbolic link or junction (a missing path is not)? */
function isLink(p: string) {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Add report lines to the inbox (an item already waiting is not added twice). Never throws. Nothing is written when the
 * inbox file or the .pixelriver folder is a link: a subagent's lines would land in whatever it names.
 * @returns items added
 */
export function addToInbox(projectRoot: string, items: Array<{ kind: string; text: string }>, { from = 'a subagent', now = new Date() }: { from?: string; now?: Date } = {}): number {
  if (!items.length) return 0;
  try {
    const file = path.join(projectRoot, INBOX_FILE);
    if (isLink(path.join(projectRoot, '.pixelriver')) || linkBelowScratch(file)) return 0;
    return withLock(path.join(projectRoot, LOCK_DIR, 'wiki-inbox.lock'), () => {
      const have = new Set(inboxItems(projectRoot).map((i) => `${i.kind}\n${i.text}`));
      const fresh = items.filter((i) => !have.has(`${i.kind}\n${i.text}`));
      if (!fresh.length) return 0;
      const tag = `${oneLine(from).slice(0, 80)} at ${isoDateTime(now)}`;
      mkdirSync(path.dirname(file), { recursive: true });
      if (!existsSync(file)) writeFileSync(file, `${INBOX_HEAD}\n`);
      appendFileSync(file, fresh.map((i) => `- [${i.kind}] ${i.text}${FROM_SEP}${tag}\n`).join(''));
      return fresh.length;
    }, { timeoutMs: 300, orRun: true, what: INBOX_FILE });
  } catch {
    return 0;
  }
}

/**
 * The inbox items; unless `keep`, they move to .pixelriver/wiki-inbox.log and the inbox is emptied.
 */
export function takeInbox(projectRoot: string, { keep = false, now = new Date() }: { keep?: boolean; now?: Date } = {}) {
  return withLock(path.join(projectRoot, LOCK_DIR, 'wiki-inbox.lock'), () => {
    const items = inboxItems(projectRoot);
    if (keep || !items.length) return items;
    const file = path.join(projectRoot, INBOX_FILE);
    const text = normalizeText(readFileSync(file, 'utf8'));
    appendFileSync(path.join(projectRoot, INBOX_ARCHIVE), `## taken ${isoDateTime(now)}\n${text.split('\n').filter((l) => ITEM_RE.test(l)).join('\n')}\n\n`);
    writeFileSync(file, `${INBOX_HEAD}\n`);
    return items;
  }, { what: INBOX_FILE });
}
