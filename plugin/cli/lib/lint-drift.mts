// Lint rules that hold the wiki to the game itself (a rule module: `pixelriver wiki lint` runs lintRules, see wiki.mts
// LINT_MODULES). They find file paths and tuning values that drifted from the code, one value kept on two pages,
// superseded decisions still in force, whole-number pixel scaling dropped without the user, asset pages that list
// removed files, entity pages older than the code, an empty learnings log after two milestones, and a design write-up
// too large for a short game.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { errorMessage, isFiniteNumber } from './guards.mts';
import {
  ASSET_DIR, CODE_FILE_RE, HEADING_RE, PATH_TOKEN_RE, fenceBlanked, firstCommitTime, lineOfKey, managedSpansOf,
  milestoneProgress, projectHasCode, rangeFiles, resolveLink, wikiCommitTimes,
} from './wiki.mts';
import { isoDateTime } from './dates.mts';
import { assetRecordMap, entryHasRecord, entryPath } from './services/asset-page.mts';
import { parseLearnings } from './wiki-learn.mts';
import { count as countOf } from './output.mts';
import { editorSurface } from './editor-surface.mts';
import type { LintContext } from './wiki.mts';

/** A page as the lint context reads it: the bundle page with its frontmatter. */
type LintPage = NonNullable<ReturnType<LintContext['readPage']>>;
/** The context the rules of this module take: the lint context, with the git lookups tests replace. */
type DriftContext = LintContext & { pageCommitTimes?: Map<string, number> | null; firstCodeCommit?: number | null };

/** One lint finding, as lintRules returns it. */
type Finding = ReturnType<typeof lintRules>[number];

const listOf = (v: unknown) => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v.trim() ? [v] : []);
const severity = (ctx: LintContext) => (ctx.finishing ? 'error' : 'warning');
const atFinishing = (ctx: LintContext) => (ctx.finishing ? ' (Finishing: required before done)' : '');
const deprecated = (page: LintPage) => page.frontmatter?.status === 'deprecated';
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * The rules of this module, each run on its own: one that throws becomes a note and the others still run.
 *   `pageCommitTimes` and `firstCodeCommit` (tests) replace the git lookups of entity-stale
 */
export function lintRules(ctx: DriftContext): Array<{ path: string; line?: number; rule: string; message: string; severity: 'error' | 'warning' | 'note' }> {
  const pages = ctx.listPages().map((rel) => ctx.readPage(rel)).filter((p) => p && !p.error) as LintPage[];
  const rules = { codePathMissing, tuningRules, decisionSuperseded, ruleOverride, assetFileMissing, entityStale, learningsEmpty, wikiSize };
  return Object.entries(rules).flatMap(([name, rule]) => {
    try {
      return rule(ctx, pages);
    } catch (err) {
      return [{ path: 'lint-drift.mts', rule: 'lint-module-failed', severity: 'note' as const, message: `the ${name} rule threw (${String(errorMessage(err) ?? err).slice(0, 200)}): its findings are missing; the other rules ran` }];
    }
  });
}

/**
 * The page body's lines with every managed block (`<!-- pixelriver:…:start -->` … end, written by PixelRiver) blanked to spaces,
 * so line numbers and the offsets of a nested block stay as they were.
 */
function bodyLines(page: { body?: string }) {
  let body = String(page.body ?? '');
  for (const s of managedSpansOf(body)) body = body.slice(0, s.at) + body.slice(s.at, s.to).replace(/[^\n]/g, ' ') + body.slice(s.to);
  return body.split('\n');
}

// ---------------------------------------------------------------------------------------------
// code-path-missing: a project path on a page that does not exist.

/** Top folders whose paths are never checked: local scratch, build output, dependencies, outside the project. */
const SKIP_TOPS = new Set(['.pixelriver', '.git', 'dist', 'node_modules', '..', '.']);
/**
 * A clause that tells a file's history, so none of its paths claims to exist: "was deleted", "removed in M3",
 * "retired", "no longer", "formerly", "superseded". Words that also describe play or processing ("moved by",
 * "dropped rolls", "silence removed") are not history on their own.
 */
const HISTORY_CLAUSE_RE = /\b(?:(?:was|were|has been|have been|had been|got)\s+(?:deleted|removed|retired|renamed|dropped|merged|superseded)|(?:deleted|removed|retired|dropped|merged)\s+(?:in|on|during|since|at|after)\s+(?:M\d+\b|v\d|r\d+\b|\d{4}-\d\d|\d+\.\d+\.\d+|rounds?\b|milestones?\b|iterations?\b|commits?\b)|retired|no longer|formerly|superseded|used to (?:be|live|sit|exist))\b/i;
/** Right after a path: it is gone or has a new name (`a.ts` (removed), `a.ts` renamed to …, `a.ts` is gone). */
const GONE_AFTER_RE = /^\s*[(,—–-]?\s*(?:(?:is|are|was|were|now)\s+)?(?:deleted|removed|retired|renamed|moved|dropped|replaced|merged|gone)\b/i;
/** Right before a path: what removed or renamed it (deleted `a.ts`, renamed `a.ts`, moved from `a.ts`, formerly `a.ts`). */
const GONE_BEFORE_RE = /\b(?:deleted|removed|retired|dropped|renamed|replaced|merged|moved|deprecated|formerly|previously)\s+(?:the\s+)?(?:old\s+)?(?:files?\s+)?(?:from\s+|out of\s+)?$/i;

/** The clause of `line` around [at, to): the text between the nearest "; " or sentence end on each side. */
function clauseAround(line: string, at: number, to: number) {
  const ends = [...line.matchAll(/;|[.!?](?=\s|$)/g)].map((m) => m.index);
  const start = Math.max(-1, ...ends.filter((e) => e < at)) + 1;
  const end = ends.find((e) => e >= to) ?? line.length;
  return { start, end };
}

/**
 * The path tokens of one line that claim a file exists: `[{ rel, at }]`, leaving out the paths whose clause tells
 * their history, and a path right after "deleted", "renamed" or "moved from" or right before "(removed)", "renamed to".
 * In "`a.ts` moved to `b.ts`", `b.ts` is still a claim. `tokenRe` (global, the path in group 1) finds the paths:
 * lint's PATH_TOKEN_RE by default.
 */
export function claimedPaths(line: string, tokenRe: RegExp = PATH_TOKEN_RE) {
  const tokens = [...line.matchAll(tokenRe)].map((t) => {
    const at = t.index + Math.max(0, t[0].indexOf(t[1]));
    return { rel: t[1], at, to: at + t[1].length };
  });
  return tokens.filter((t, k) => {
    const c = clauseAround(line, t.at, t.to);
    if (HISTORY_CLAUSE_RE.test(line.slice(c.start, c.end))) return false;
    const prev = tokens[k - 1];
    const before = line.slice(Math.max(c.start, prev ? prev.to : 0), t.at).replace(/[`'"([]+$/, '');
    const after = line.slice(t.to, c.end).replace(/^[`'"\])]+/, '');
    return !GONE_BEFORE_RE.test(before) && !GONE_AFTER_RE.test(after);
  }).map(({ rel, at }) => ({ rel, at }));
}

/** A TODO(pixelriver) line: template text still to be filled in, so none of its paths claims to exist. */
export const TODO_LINE_RE = /TODO\(pixelriver\)/;

/**
 * The path claims of one wiki line as code-path-missing reads them: none on a TODO(pixelriver) template line, and none whose
 * clause tells the file's history (claimedPaths).
 */
export function lineClaims(line: string, tokenRe: RegExp = PATH_TOKEN_RE) {
  return TODO_LINE_RE.test(line) ? [] : claimedPaths(line, tokenRe);
}

/**
 * The paths one page claims exist, as code-path-missing reads them: `[{ rel, line }]`, each path once (its first claim,
 * with the page's file line). Every body line outside managed blocks is read (table rows such as a code map's, and
 * code fences, included) with lint's PATH_TOKEN_RE (a path with a folder and an extension, so no root file and no path
 * ending a sentence); TODO(pixelriver) lines, history clauses (lineClaims), deprecated pages and paths under `.pixelriver/`,
 * `dist/`, `node_modules/` or outside the project are left out. The owner engine's health line reads these too
 * (wiki-owners.mts buildOwnerIndex caches them, missingCodePaths checks them with missingPathTest), so both count the
 * same findings.
 */
export function codePathClaims(page: { path: string; body?: string; bodyLine: number; frontmatter?: any; data?: any }) {
  if ((page.frontmatter ?? page.data)?.status === 'deprecated') return [];
  const out: Array<{ rel: string; line: number }> = [];
  const seen = new Set();
  bodyLines(page).forEach((line, i) => {
    for (const t of lineClaims(line)) {
      const rel = t.rel.replace(/^\.\//, '');
      if (seen.has(rel) || SKIP_TOPS.has(rel.split('/')[0])) continue;
      seen.add(rel);
      out.push({ rel, line: page.bodyLine + i });
    }
  });
  return out;
}

/** Is `rel` a file or folder in the project, in the wiki, or next to the page? */
function pathThere(where: { root: string; wikiDir: string }, pageDir: string, rel: string) {
  return [where.root, where.wikiDir, path.join(where.wikiDir, pageDir)].some((base) => existsSync(path.join(base, ...rel.split('/'))));
}

/**
 * code-path-missing's test of one claim (codePathClaims), shared with the health line (wiki-owners.mts
 * missingCodePaths): `(pageDir, rel) => true` when the path's top folder is a folder of the project and the path exists
 * nowhere, neither in the project nor in the wiki nor next to the page (a range shorthand, shots/h2..h6.png, checked
 * file by file; any other ".." is no claim).
 */
export function missingPathTest(where: { root: string; wikiDir: string }) {
  const dirs = new Map();
  const isDir = (top: string) => {
    if (!dirs.has(top)) {
      let yes = false;
      try {
        yes = statSync(path.join(where.root, top)).isDirectory();
      } catch {
        yes = false;
      }
      dirs.set(top, yes);
    }
    return dirs.get(top);
  };
  return (pageDir: string, rel: string) => {
    if (!isDir(rel.split('/')[0]) || pathThere(where, pageDir, rel)) return false;
    if (!rel.includes('..')) return true;
    const range = rangeFiles(rel);
    return Boolean(range) && !range!.every((r) => pathThere(where, pageDir, r));
  };
}

/**
 * code-path-missing (a record: lint keeps it a warning, wiki.mts RECORD_RULES): a path whose top folder is in the project
 * (`src/world/boneyard.ts`, `public/fonts/x.txt`) that exists nowhere. Managed blocks, TODO(pixelriver) lines, paths the
 * text says are gone (claimedPaths), deprecated pages, globs and placeholders (`src/*.ts`, `<name>.png`), `.pixelriver/`,
 * `dist/` and paths outside the project are not checked (codePathClaims, missingPathTest).
 */
function codePathMissing(ctx: LintContext, pages: LintPage[]): Finding[] {
  const missing = missingPathTest(ctx);
  return pages.flatMap((page) => {
    const pageDir = path.posix.dirname(page.path);
    return codePathClaims(page).filter((c) => missing(pageDir, c.rel)).map((c) => ({
      path: page.path,
      line: c.line,
      rule: 'code-path-missing',
      severity: severity(ctx),
      message: `\`${clip(c.rel, 160)}\` does not exist in the project: fix the path (the file that holds it now), or, for code not written yet, write "Not built yet (planned: M<n>)" and name no files until they exist${atFinishing(ctx)}`,
    }));
  });
}

// ---------------------------------------------------------------------------------------------
// Feel tables: tuning-drift, tuning-unnamed, fact-duplicated.

/** A section whose tables are feel tables: "Feel parameters", "Tuning values", "Constants"… */
const FEEL_HEADING_RE = /\b(?:feel|tuning|tunables?|constants?|parameters?)\b/i;
/** A table whose first column names tunables. */
const NAME_HEADER_RE = /^(?:parameters?|constants?|tunables?|names?|knobs?|variables?|tuning)$/i;
const VALUE_HEADER_RE = /^(?:values?|defaults?|current(?:\s+value)?|settings?)\b/i;
const UNIT_HEADER_RE = /^units?\b/i;
/** A code constant's name as a feel row writes it: UPPER_SNAKE (`THROW_MAX_RANGE`, `GRAVITY`). */
const IDENT_RE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;
/** An object key or variable written in camelCase (`hopTime`, `winHold`): always a name. */
const CAMEL_RE = /^[a-z][a-z0-9]*(?:[A-Z][a-z0-9]*)+$/;
/** A lower-case word (`gravity`): a name only when src/ defines it (else it is a plain label). */
const LOWER_RE = /^[a-z][a-z0-9_]*$/;
/** A dotted path of identifiers (`swing.amplitude`, `TUNING.hopTime`): nested object keys, resolved in src/. */
const DOTTED_RE = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/;

/** Is `name` an object-key name (camelCase, a lower-case word or a dotted path), not an UPPER_SNAKE constant? */
const isKeyName = (name: string) => !IDENT_RE.test(name) && (CAMEL_RE.test(name) || LOWER_RE.test(name) || DOTTED_RE.test(name));

const cellsOf = (row: string) => row.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim());
const isSeparator = (cells: string[]) => cells.length > 0 && cells.every((c) => /^:?-+:?$/.test(c));
/** A cell as plain text: no emphasis, code spans or link targets. */
const plain = (cell: unknown) => String(cell ?? '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*|__|`/g, '').trim();

/** A bare part this short after an underscored name is a shorthand suffix (`STREAK_X2 / X3`, `HP_MAX / MIN`). */
const SHORTHAND_MAX = 3;

/**
 * The constant names a row's first cell gives: `ROLLS_START / ROLLS_MAX`, `STREAK_X2 / X3 / X4` (STREAK_X3, STREAK_X4)
 * and `AIM_ASSIST_AHEAD / _SIDE` (AIM_ASSIST_SIDE) spelled out; a parenthesis (`HIT_STOP (Mummified)`) is left out.
 * A longer bare part is a constant of its own (`PLAYER_SPEED / GRAVITY`: GRAVITY), unless `defined` (src/'s constants)
 * has only the spelled-out name. Object keys count too: camelCase (`hopTime`), a dotted path (`swing.amplitude`) and
 * a lower-case word src/ defines (`gravity`). A cell whose parts name nothing gives the backticked names in it
 * ("Max speed (`MAX_SPEED`)"). Empty when the cell names no constant ("Max speed"). Lint, the owners engine
 * (wiki-owners.mts) and the gate-commit check all read rows with this.
 */
export function rowNames(cell: string, defined: { has(name: string): boolean } | null = null) {
  const parts = plain(cell).replace(/\([^)]*\)/g, ' ').split(/\s*[/,]\s*/).map((s) => s.trim()).filter(Boolean);
  const names: string[] = [];
  let first = null;
  for (const p of parts) {
    let name = p;
    if (first?.includes('_') && p.startsWith('_')) name = first.slice(0, first.lastIndexOf('_')) + p;
    else if (first?.includes('_') && /^[A-Z0-9]+$/.test(p)) {
      const spelled = first.slice(0, first.lastIndexOf('_') + 1) + p;
      if (!defined?.has(p) && (defined?.has(spelled) || p.length <= SHORTHAND_MAX)) name = spelled;
    }
    const constant = name.length >= 2 && IDENT_RE.test(name);
    const key = !constant && (CAMEL_RE.test(name) || DOTTED_RE.test(name) || (LOWER_RE.test(name) && name.length >= 3 && Boolean(defined?.has(name))));
    if (!constant && !key) continue;
    if (!names.includes(name)) names.push(name);
    if (constant) first ??= name;
  }
  if (!names.length) {
    for (const n of tickedNames(cell)) {
      const ok = (n.length >= 3 && IDENT_RE.test(n)) || CAMEL_RE.test(n) || DOTTED_RE.test(n) || (LOWER_RE.test(n) && n.length >= 3 && Boolean(defined?.has(n)));
      if (ok && !names.includes(n)) names.push(n);
    }
  }
  return names;
}

/** The backticked identifiers and dotted paths of a cell ("Hop time (`hopTime`)": hopTime). */
const tickedNames = (cell: unknown) => [...String(cell ?? '').matchAll(/`([A-Za-z_$][\w$.]{1,80})`/g)].map((m) => m[1]);

/**
 * The object-key names a row's first cell may give (camelCase, dotted, lower-case words), bare or backticked ("Hop
 * time (`hopTime`)"): what to look up in src/ as nested keys, so every name rowNames can return is resolved. A dotted
 * name also gives its path after the first segment: a knob's full id names its set first (`tuning.player.maxSpeed`),
 * and addSetPaths resolves it by the knob's own path (`player.maxSpeed`).
 */
export function keyCandidates(cell: string) {
  const bare = plain(cell).replace(/\([^)]*\)/g, ' ').split(/\s*[/,]\s*/).map((s) => s.trim());
  const names = [...bare, ...tickedNames(cell)];
  const inSet = names.filter((p) => DOTTED_RE.test(p)).map((p) => p.slice(p.indexOf('.') + 1));
  return [...new Set([...names, ...inSet])].filter((p) => isKeyName(p) && p.length >= 3);
}

/**
 * Row names written as a knob's full id, its set's name first (`tuning.player.maxSpeed`: the knob player.maxSpeed of
 * the set tuning, as scenarios and the play window name it): each name of `names` whose first segment is one of
 * `sets` (the knob sets editor-surface.mts reads) also gets the definitions of the path after it, so it resolves as
 * the path alone does. Changes `consts` in place.
 */
export function addSetPaths<D extends { file: string; line: number }>(consts: Map<string, D[]>, names: Iterable<string>, sets: Iterable<string>) {
  const setNames = new Set(sets);
  for (const name of new Set(names)) {
    const dot = name.indexOf('.');
    if (dot <= 0 || !setNames.has(name.slice(0, dot))) continue;
    const own = consts.get(name) ?? [];
    const inSet = (consts.get(name.slice(dot + 1)) ?? []).filter((d) => !own.some((o) => o.file === d.file && o.line === d.line));
    if (inSet.length) consts.set(name, [...own, ...inSet]);
  }
}

/**
 * The number a value cell starts with (`170`, `0.22 (0.08 Heavy Blaster)`, `+3 rolls every 5`, `1,500`); null for a
 * range, a size or a ratio (`0.32-0.50`, `10x18`, `3 / 5`, `1:2`) and for a cell that starts with words. A sequence
 * (`400 then 250`) gives its first number here; comparableNumber says it is not comparable.
 */
export function leadingNumber(text: unknown) {
  const t = String(text ?? '').replace(/\u2212/g, '-').trim().replace(/^(?:~|≈|about\s+)/i, '');
  const m = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|^[+-]?\.\d+/.exec(t);
  if (!m) return null;
  if (/^\s*(?:[-–—~]|to\b|x|×|\/|:|\.\.)\s*[+-]?\.?\d/i.test(t.slice(m[0].length))) return null;
  const n = Number(m[0].replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** Do a wiki value and a code value agree, allowing ms written as s (and back), a percent as a fraction, degrees as radians? */
export function sameNumber(wiki: number, code: number, unit: string = '') {
  const eq = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  if (eq(wiki, code)) return true;
  const u = String(unit).toLowerCase();
  if (/\bms\b|millisecond/.test(u) && eq(wiki / 1000, code)) return true;
  if (/(?:^|[\s\d])(?:s|sec|secs|seconds?)\b|_ms\b/.test(u) && eq(wiki * 1000, code)) return true;
  if (u.includes('%') && eq(wiki / 100, code)) return true;
  if (/°|\bdeg/.test(u) && eq((wiki * Math.PI) / 180, code)) return true;
  return false;
}

/**
 * The rows of a page's feel tables: tables with a Value column under a feel heading ("Feel parameters", "Tuning values")
 * or whose first column is Parameter / Constant / Tunable. Fenced code, managed blocks and TODO(pixelriver) rows are skipped.
 * `cell` and `raw` are the name and value cells as written; `heading` the section the table sits in; `text` the row's
 * whole line; `defined` is passed to rowNames. The one row parser: lint, the owners engine (wiki-owners.mts) and the
 * gate-commit check use it.
 */
export function feelRows(page: { path: string; body: string; bodyLine: number }, defined: { has(name: string): boolean } | null = null): Array<{ line: number; label: string; cell: string; names: string[]; value: string; raw: string; unit: string; heading: string; text: string }> {
  const lines = fenceBlanked(bodyLines(page).join('\n'));
  const rows = [];
  let heading = '';
  for (let i = 0; i < lines.length; i++) {
    const h = HEADING_RE.exec(lines[i]);
    if (h) {
      heading = h[2];
      continue;
    }
    if (!/^\s*\|/.test(lines[i]) || !isSeparator(cellsOf(lines[i + 1] ?? ''))) continue;
    const header = cellsOf(lines[i]).map(plain);
    const valueCol = header.findIndex((c, k) => k > 0 && VALUE_HEADER_RE.test(c));
    const unitCol = header.findIndex((c, k) => k > 0 && UNIT_HEADER_RE.test(c));
    const feel = valueCol > 0 && (FEEL_HEADING_RE.test(heading) || NAME_HEADER_RE.test(header[0] ?? ''));
    let j = i + 2;
    for (; j < lines.length && /^\s*\|/.test(lines[j]); j++) {
      if (!feel || /TODO\(pixelriver\)/.test(lines[j])) continue;
      const cells = cellsOf(lines[j]);
      const label = plain(cells[0]);
      if (!label) continue;
      rows.push({
        line: page.bodyLine + j,
        label,
        cell: cells[0],
        names: rowNames(cells[0], defined),
        value: plain(cells[valueCol] ?? ''),
        raw: cells[valueCol] ?? '',
        unit: unitCol > 0 ? plain(cells[unitCol] ?? '') : '',
        heading: plain(heading),
        text: lines[j],
      });
    }
    i = j - 1;
  }
  return rows;
}

/** Two values for one name: "400 then 250", "400 ms, then 250", "2 or 3", "1 → 3". */
const SEQUENCE_RE = /^\s*[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?\s*(?:[a-z%°/]+\s*)?,?\s*(?:then|or|and|→|->|=>)\s+[+-]?\.?\d/i;

/**
 * The number a value cell gives for comparing with the code: leadingNumber, but null for a sequence of two values
 * ("400 then 250": the row names two values for one name, so it neither drifts nor matches). Lint's tuning-drift and
 * the owners engine compare with this.
 */
export function comparableNumber(text: unknown) {
  const t = String(text ?? '').replace(/−/g, '-').trim().replace(/^(?:~|≈|about\s+)/i, '');
  return SEQUENCE_RE.test(t) ? null : leadingNumber(t);
}

/**
 * The value of each name of a row: a cell split on " / " when it has one part per name, else only a one-name row's.
 * `comparable` (lint and the owners engine): a sequence ("400 then 250") gives null (comparableNumber).
 */
export function rowValues(row: { names: string[]; value: string }, { comparable = false }: { comparable?: boolean } = {}) {
  const num = comparable ? comparableNumber : leadingNumber;
  if (row.names.length <= 1) return [num(row.value)];
  const parts = row.value.split(/\s*\/\s*/);
  return parts.length === row.names.length ? parts.map(num) : row.names.map(() => null);
}

/** Folders never read for constants. */
const SKIP_CODE_DIRS = new Set(['node_modules', 'dist', 'build', 'vendor']);
/** A constant's definition: `NAME = 1`, `NAME: 1`, `"NAME": 1`, `NAME := 1`, `const NAME: number = 1`. */
const DEFINITION_RE = /(["']?)\b([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*)\b\1\s*(:=|=(?![=>])|:(?![:=]))/g;
const NUMBER_VALUE_RE = /^\s*([+-]?(?:\d[\d_]*(?:\.\d[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d+)?)[fFdDmMlLnN]?(?=\s*(?:[,;})\]]|as\b|$))/;

/** The source files under `dir` (CODE_FILE_RE, plus JSON data), at most `max`, none over 2 MB. */
function sourceFiles(dir: string, max: number) {
  const out: string[] = [];
  const visit = (d: string, depth: number) => {
    let entries;
    try {
      entries = readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= max) return;
      const abs = path.join(d, e.name);
      if (e.isDirectory()) {
        if (!e.name.startsWith('.') && !SKIP_CODE_DIRS.has(e.name) && depth < 12) visit(abs, depth + 1);
      } else if (e.isFile() && (CODE_FILE_RE.test(e.name) || /\.json$/i.test(e.name))) {
        try {
          if (statSync(abs).size <= 2 * 1024 * 1024) out.push(abs);
        } catch {
          // gone since the listing
        }
      }
    }
  };
  visit(dir, 0);
  return out;
}

/** In C-like code: a line comment, a block comment, or a '…', "…" or `…` string (a '…' or "…" ends with its line). */
const C_TOKEN_RE = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:\\[\s\S]|[^'\\\n])*'?|"(?:\\[\s\S]|[^"\\\n])*"?|`(?:\\[\s\S]|[^`\\])*`?/g;
/** In GDScript and Python: a # comment, or a '…' or "…" string. */
const HASH_TOKEN_RE = /#[^\n]*|'(?:\\[\s\S]|[^'\\\n])*'?|"(?:\\[\s\S]|[^"\\\n])*"?/g;

/**
 * `text` with its comments blanked to spaces, line breaks kept: `//` and `/* … *\/` in C-like code, `#` in GDScript
 * and Python (`hash`). Strings are read as strings, so a `/*` or `//` inside one ('./sfx/*.ogg', 'http://…') opens no
 * comment; the strings themselves are kept (a JSON key is a definition).
 */
export function commentsBlanked(text: string, { hash = false }: { hash?: boolean } = {}) {
  return String(text).replace(hash ? HASH_TOKEN_RE : C_TOKEN_RE, (m) => (m[0] === '/' || m[0] === '#' ? m.replace(/[^\r\n]/g, ' ') : m));
}

/** `NAME: number;` in an interface or type: a declaration with no value. */
const TYPE_ONLY_RE = /^\s*(?:readonly\s+)?(?:typeof\s+[\w$.]+|(?:number|string|boolean|bigint|symbol|any|unknown|never|object)(?:\[\])?(?:\s*\|\s*(?:number|string|boolean|bigint|symbol|any|unknown|never|object|null|undefined)(?:\[\])?)*)\s*(?:[;,}]|$)/;

/** A definition's literal as text: up to the next top-level `,`, `;` or closing bracket, `as const` and quotes off. */
function literalText(rest: string) {
  let depth = 0;
  let end = rest.length;
  let quote = null;
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === '\'' || c === '`') quote = c;
    else if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      if (depth === 0) {
        end = i;
        break;
      }
      depth--;
    } else if ((c === ',' || c === ';') && depth === 0) {
      end = i;
      break;
    }
  }
  const t = rest.slice(0, end).trim().replace(/\s+as\s+const\b.*$/, '').trim();
  const q = /^(['"`])(.*)\1$/.exec(t);
  const s = q ? q[2] : t;
  return s.length > 60 ? `${s.slice(0, 59)}…` : s;
}

/**
 * The definitions on one line of code (comments already removed): `[{ name, value: number|null, raw }]` (`raw`: the
 * literal as written, quotes and `as const` off, at most 60 characters). A member (`T.NAME = 2`), a ternary branch, a
 * case label, a destructuring pattern (`const { NAME: x } = T`) and a type-only member (`NAME: number;`) are not
 * definitions.
 */
export function definitionsIn(line: string) {
  const out = [];
  for (const m of line.matchAll(DEFINITION_RE)) {
    const before = line.slice(0, m.index).trimEnd();
    if (/(?:\.|\?)$/.test(before) || /\bcase$/.test(before)) continue;
    let rest = line.slice(m.index + m[0].length);
    if (m[3] === ':') {
      if (/\b(?:const|let|var)\s*\{[^}]*$/.test(before) || TYPE_ONLY_RE.test(rest)) continue;
      const typed = /^\s*[A-Za-z_$][\w$.<>[\]| ]*?\s*=(?![=>])/.exec(rest);
      if (typed) rest = rest.slice(typed[0].length);
    }
    const v = NUMBER_VALUE_RE.exec(rest);
    out.push({ name: m[2], value: v ? Number(v[1].replace(/_/g, '')) : null, raw: literalText(rest) });
  }
  return out;
}

/** Tokens of code for nestedDefinitions: a string, a template, an identifier, a number or punctuation. */
const NEST_TOKEN_RE = /(["'])((?:\\.|(?!\1)[^\\\n])*)\1|`(?:\\[\s\S]|[^`\\])*`|([A-Za-z_$][\w$]*)|((?:\d[\d_]*(?:\.\d[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d+)?)[fFdDnN]?|(=>|===|!==|==|!=|<=|>=|:=|[{}[\]():=,;?.\-+]|\n)/g;
const LITERAL_WORDS = new Set(['true', 'false', 'null']);

/**
 * The literal values a code text sets as object keys or variables, with the keys of the objects around them:
 * `export const CONFIG = { swing: { amplitude: 250 } }` gives `{ path: ['CONFIG', 'swing', 'amplitude'], value: 250 }`.
 * Each is `{ path, line, value: number|null, raw }`. Brackets with no key (a function body, an array) add nothing to the
 * path; `NAME = fn({ … })` keys the object NAME. Comments must be blanked first (commentsBlanked).
 */
export function nestedDefinitions(text: string): Array<{ path: string[]; line: number; value: number | null; raw: string }> {
  const out: Array<{ path: string[]; line: number; value: number | null; raw: string }> = [];
  const stack = [];
  const toks: Array<{ k: string; v: string; line: number }> = [];
  let line = 1;
  let pending = null;
  // a knob spec ({ value: 9, min: 1 }: pixelriver-editor) defines its key, not only a key named value: the key's path too
  const emit = (d: { path: string[]; line: number; value: number | null; raw: string }) => {
    out.push(d);
    if (d.path.length >= 2 && d.path[d.path.length - 1] === 'value') out.push({ ...d, path: d.path.slice(0, -1) });
  };
  const keyBefore = (at: number) => {
    // [KEY, ':'|'=', here], [KEY, ':', TYPE, '=', here], [KEY, '=', a, '.', b, '(' here] (a call's argument object)
    const t = (k: number) => toks[at - k];
    const isKey = (x: { k: string } | undefined) => x && (x.k === 'id' || x.k === 'str');
    if (t(1)?.v === ':' || t(1)?.v === '=') {
      if (isKey(t(2)) && !(t(2).k === 'id' && t(3)?.v === '.')) return t(2).v;
      if (t(1).v === '=' && t(2)?.k === 'id' && t(3)?.v === ':' && isKey(t(4))) return t(4).v;
    }
    return null;
  };
  for (const m of String(text ?? '').matchAll(NEST_TOKEN_RE)) {
    const s = m[0];
    if (s === '\n') {
      line += 1;
      continue;
    }
    const tok = m[1] !== undefined ? { k: 'str', v: m[2], line } : s[0] === '`' ? { k: 'tpl', v: s, line } : m[3] !== undefined ? { k: 'id', v: m[3], line } : m[4] !== undefined ? { k: 'num', v: m[4], line } : { k: 'p', v: s, line };
    if (tok.k === 'tpl') line += (s.match(/\n/g) ?? []).length;
    if (pending) {
      if (tok.k === 'p' && /^[,;})\]]$/.test(tok.v)) emit(pending);
      else if (tok.k === 'id' && tok.v === 'as') emit(pending);
      pending = null;
    }
    toks.push(tok);
    const i = toks.length - 1;
    if (tok.v === '{' || tok.v === '[' || tok.v === '(') {
      let key = keyBefore(i);
      if (tok.v === '(' && key === null) {
        // NAME = a.b(  …  the call's argument object is NAME
        let j = i - 1;
        while (j >= 1 && toks[j].k === 'id' && toks[j - 1]?.v === '.') j -= 2;
        if (toks[j]?.k === 'id' && toks[j - 1]?.v === '=' && toks[j - 2]?.k === 'id') key = toks[j - 2].v;
      }
      stack.push({ key });
      continue;
    }
    if (tok.v === '}' || tok.v === ']' || tok.v === ')') {
      stack.pop();
      continue;
    }
    // KEY ':'|'=' [-|+] literal, then a terminator
    let at = i;
    let sign = '';
    if ((tok.k === 'num') && (toks[i - 1]?.v === '-' || toks[i - 1]?.v === '+') && (toks[i - 2]?.v === ':' || toks[i - 2]?.v === '=')) {
      sign = toks[i - 1].v;
      at = i - 1;
    }
    const literal = tok.k === 'num' || tok.k === 'str' || (tok.k === 'id' && LITERAL_WORDS.has(tok.v));
    if (!literal) continue;
    const key = keyBefore(at);
    if (key === null) continue;
    // a member (`T.k = 1`), a ternary or case label, and a `const { k: x }` destructuring are no definitions
    const keyTok = toks[at - 2];
    if (toks[at - 3]?.v === '.' || toks[at - 3]?.v === '?' || (toks[at - 3]?.k === 'id' && toks[at - 3].v === 'case')) continue;
    const value = tok.k === 'num' ? Number(`${sign}${tok.v.replace(/_/g, '')}`) : null;
    pending = { path: [...(stack.map((x) => x.key).filter(Boolean) as string[]), key], line: keyTok.line, value: Number.isFinite(value) ? value : null, raw: tok.k === 'num' ? `${sign}${tok.v}` : tok.v };
  }
  if (pending) emit(pending);
  return out;
}

/** Does a definition's key path end with a row name's segments (`swing.amplitude` ends `CONFIG.swing.amplitude`)? */
function pathEndsWith(defPath: string[], name: string) {
  const segs = String(name).split('.');
  if (segs.length > defPath.length) return false;
  return segs.every((s, k) => defPath[defPath.length - segs.length + k] === s);
}

/**
 * The definitions of one code text: UPPER_SNAKE constants by name (definitionsIn), plus, for each of `keys` (object-key
 * row names: `hopTime`, `swing.amplitude`), the nested definitions whose key path ends with it (nestedDefinitions).
 * NAME → `[{ line, value, raw }]`. `keys: 'all'` adds every nested definition under its last key and each dotted
 * suffix of its path. Comments are left out, so an old value kept in a comment is not read.
 */
export function textDefinitions(text: string, { hash = false, keys = null }: { hash?: boolean; keys?: Iterable<string> | 'all' | null } = {}): Map<string, Array<{ line: number; value: number | null; raw: string }>> {
  const out = new Map();
  const add = (name: string, d: { line: number; value: number | null; raw: string }) => {
    if (!out.has(name)) out.set(name, []);
    out.get(name).push(d);
  };
  const code = commentsBlanked(String(text ?? ''), { hash });
  code.split(/\r?\n/).forEach((line, i) => {
    for (const d of definitionsIn(line)) add(d.name, { line: i + 1, value: d.value, raw: d.raw });
  });
  const wanted = keys === 'all' ? 'all' : [...(keys ?? [])].filter((k) => !IDENT_RE.test(k));
  // a knob spec under a constant's name (`JUMP_HEIGHT: { value: 48, min: 1 }`: pixelriver-editor, or `"value": 48` in a
  // JSON schema) gives the constant its value
  const specs = /\bvalue["']?\s*:/.test(code);
  if (wanted === 'all' || wanted.length || specs) {
    const lastOf = (k: string) => k.slice(k.lastIndexOf('.') + 1);
    if (specs || wanted === 'all' || wanted.some((k) => code.includes(lastOf(k)))) {
      for (const d of nestedDefinitions(code)) {
        const entry = { line: d.line, value: d.value, raw: d.raw };
        const n = d.path.length;
        if (specs && n >= 2 && d.path[n - 1] === 'value' && IDENT_RE.test(d.path[n - 2])) add(d.path[n - 2], entry);
        if (wanted === 'all') {
          for (let k = d.path.length - 1; k >= 0; k--) {
            const name = d.path.slice(k).join('.');
            if (!IDENT_RE.test(name)) add(name, entry);
          }
        } else for (const k of wanted) if (pathEndsWith(d.path, k)) add(k, entry);
      }
    }
  }
  return out;
}

/** An object literal of code that names a file sink (`{ to: 'file', path: 'src/tuning.json' }`, keys in either order). */
const FILE_SINK_RE = /\{[^{}]*\bto\s*:\s*(['"`])file\1[^{}]*\}/g;
const SINK_PATH_RE = /\bpath\s*:\s*(['"`])([^'"`\n]+)\1/;

/**
 * The files a knob file sink in one code text writes (`{ to: 'file', path: '<path>' }` on a defineKnobs set or group:
 * pixelriver-editor), project-relative and posix. Comments must be blanked first (commentsBlanked).
 */
export function fileSinkPaths(code: string) {
  const out: string[] = [];
  for (const m of code.matchAll(FILE_SINK_RE)) {
    const p = SINK_PATH_RE.exec(m[0]);
    if (p) out.push(p[2].trim().replace(/\\/g, '/').replace(/^\.\//, ''));
  }
  return out;
}

/** One definition codeConstants found: where, its number (null when it is not a number literal) and its text. */
export type CodeDefinition = {
  file: string;
  line: number;
  value: number | null;
  raw: string;
  /** In a JSON file a knob file sink of src/ writes: the value kept from the playtest window, which the game runs. */
  saved?: boolean;
};

/**
 * Every constant defined in the project's src/: NAME → `[{ file, line, value, raw, saved }]` (`value` null when it is
 * not a number literal), plus the object-key names in `keys` resolved as nested keys (textDefinitions). Line and block
 * comments are left out, so an old value kept in a comment is not read. A definition in a JSON file that a knob file
 * sink in src/ names (`{ to: 'file', path: 'src/core/tuning.json' }`, holding `{ "<set>": { … } }`) is `saved`: the value
 * Keep changes wrote, which the game lays over the code default (valueCheck compares a row with it). Lint's tuning
 * rules and the wiki health line (wiki-owners.mts) both read src/ with this.
 */
export function codeConstants(projectRoot: string, { maxFiles = 4000, keys = null }: { maxFiles?: number; keys?: Iterable<string> | null } = {}): Map<string, CodeDefinition[]> {
  const out = new Map<string, CodeDefinition[]>();
  const wanted = [...(keys ?? [])];
  const sinks = new Set<string>();
  for (const file of sourceFiles(path.join(projectRoot, 'src'), maxFiles)) {
    if (/\.d\.[cm]?ts$/i.test(file)) continue;
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const rel = path.relative(projectRoot, file).split(path.sep).join('/');
    const hash = /\.(?:gd|py)$/i.test(file);
    if (!hash && !/\.json$/i.test(file) && /\bfile\b/.test(text)) for (const p of fileSinkPaths(commentsBlanked(text))) sinks.add(p);
    for (const [name, defs] of textDefinitions(text, { hash, keys: wanted })) {
      const list = out.get(name) ?? [];
      for (const d of defs) list.push({ file: rel, ...d });
      out.set(name, list);
    }
  }
  if (sinks.size) for (const defs of out.values()) for (const d of defs) if (/\.json$/i.test(d.file) && sinks.has(d.file)) d.saved = true;
  return out;
}

/**
 * The one drift engine (lint's tuning-drift, the wiki health line, `pixelriver wiki owners` and the hooks): does a row's
 * value for a name agree with any numeric definition of it, allowing units (sameNumber)? When some definitions are
 * `saved` (a knob's value kept in its file sink's JSON: codeConstants), only those count: the game runs the kept
 * value, and the code default only where nothing is kept. `comparable` is false when the row gives no single number
 * or the code no numeric definition; `def` is the agreeing definition, else the first numeric one (else the first).
 * @param wiki the row's value for the name (rowValues)
 * @param defs the name's definitions
 * @param unit the row's unit context: `${row.unit} ${row.value} ${name}`
 */
export function valueCheck<D extends { value: number | null; saved?: boolean }>(wiki: number | null, defs: D[], unit: string = '') {
  const all = defs ?? [];
  const list = all.some((d) => d.saved === true) ? all.filter((d) => d.saved === true) : all;
  const known = list.filter((d) => d.value !== null && d.value !== undefined);
  if (wiki === null || wiki === undefined || !known.length) return { comparable: false, drift: false, def: known[0] ?? list[0] ?? null, known };
  // known holds only definitions with a value (the filter above)
  const same = known.find((d) => sameNumber(wiki, d.value!, unit));
  return { comparable: true, drift: !same, def: same ?? known[0], known };
}

/** A row's unit context for sameNumber and valueCheck: the unit cell, the value cell and the name. */
export const unitContext = (row: { unit?: string | null; value?: string | null }, name: string) => `${row.unit ?? ''} ${row.value ?? ''} ${name}`;

/**
 * tuning-drift (a record: lint keeps it a warning, wiki.mts RECORD_RULES): a feel row's value differs from the number its
 * constant has in src/. tuning-unnamed (a warning while building, an error at Finishing; an onboarded game: a warning):
 * feel rows that name no constant src/ defines, one finding per page; a row that says "not in code: <why>" is answered.
 * fact-duplicated (a warning): constants given a value on two pages, one finding per page that repeats them.
 * Drift and naming are checked once src/ holds code.
 */
function tuningRules(ctx: LintContext, pages: LintPage[]): Finding[] {
  const feel = pages.filter((p) => !deprecated(p)).map((page) => ({ page, rows: feelRows(page) })).filter((x) => x.rows.length);
  if (!feel.length) return [];
  const out: Finding[] = [];
  if (projectHasCode(ctx.root)) {
    const keys = new Set(feel.flatMap(({ rows }) => rows.flatMap((row) => keyCandidates(row.cell))));
    const consts = codeConstants(ctx.root, { keys });
    for (const { rows } of feel) for (const row of rows) row.names = rowNames(row.cell, consts);
    // a knob's full id, its set's name first (`tuning.player.maxSpeed`): the sets are read only when a row is dotted
    const names = feel.flatMap(({ rows }) => rows.flatMap((row) => row.names));
    if (names.some((n) => n.includes('.'))) addSetPaths(consts, names, editorSurface(ctx.root).knobSets.map((k) => k.name));
    for (const { page, rows } of feel) out.push(...rowDrift(ctx, page, rows, consts));
  }
  out.push(...factDuplicated(feel));
  return out;
}

/** A feel row the code holds no value for, said so: "not in code: <why>" anywhere on its line. */
const NOT_IN_CODE_RE = /\bnot in code\s*:\s*[^\s|]/i;

/** tuning-drift and tuning-unnamed for one page's feel rows. */
function rowDrift(ctx: LintContext, page: LintPage, rows: ReturnType<typeof feelRows>, consts: ReturnType<typeof codeConstants>): Finding[] {
  const out: Finding[] = [];
  const unnamed = [];
  for (const row of rows) {
    // a row the code holds no value for, said so: never unnamed (a name it gives is still compared)
    const answered = NOT_IN_CODE_RE.test(row.text);
    if (!row.names.length) {
      if (!answered) unnamed.push({ line: row.line, text: `"${clip(row.label, 40)}"` });
      continue;
    }
    const values = rowValues(row, { comparable: true });
    const missing: string[] = [];
    row.names.forEach((name, k) => {
      const defs = consts.get(name);
      if (!defs) {
        missing.push(name);
        return;
      }
      const w = values[k];
      const { drift, def: d, known } = valueCheck(w, defs, unitContext(row, name));
      if (!drift) return;
      // a kept knob value: the game runs it, not the code default (which the message still names)
      const dflt = d.saved ? defs.find((x) => !x.saved && x.value !== null) : undefined;
      const kept = d.saved ? ` (kept from the playtest window's Tune tab, which the game runs${dflt ? ` over the default ${dflt.value} at ${dflt.file}:${dflt.line}` : ''})` : '';
      out.push({
        path: page.path,
        line: row.line,
        rule: 'tuning-drift',
        severity: severity(ctx),
        message: `${name} is ${w} here, but ${d.file}:${d.line} sets ${d.value}${kept}${known.length > 1 ? ` (${known.length} definitions in src/, none ${w})` : ''}: write the value the game uses (${d.saved ? 'or set the knob to the row in the Tune tab and keep it' : 'or change the code to the row'}), so the wiki and the game agree${atFinishing(ctx)}`,
      });
    });
    if (missing.length && !answered) unnamed.push({ line: row.line, text: missing.join(', ') });
  }
  if (unnamed.length) {
    // an error at Finishing, except in an onboarded game, whose feel tables are the owner's
    const strict = ctx.finishing && ctx.project?.mode !== 'existing';
    const list = unnamed.slice(0, 8).map((u) => `${u.text} (line ${u.line})`).join(', ') + (unnamed.length > 8 ? `, … ${unnamed.length - 8} more` : '');
    out.push({
      path: page.path,
      line: unnamed[0].line,
      rule: 'tuning-unnamed',
      severity: strict ? 'error' : 'warning',
      message: `${countOf(unnamed.length, 'feel row')} ${unnamed.length === 1 ? 'names' : 'name'} no constant src/ defines: ${list}: give each tunable a knob in defineKnobs, so the owner can tune it live, and name it in the row's first cell by its constant name or key path (\`player.maxSpeed\`, or the set's name first: \`tuning.player.maxSpeed\`); a value that must stay a code constant: its constant name, and "not a knob: <why>" on its row; a value the code does not hold: "not in code: <why>" on its row; or rename the row after the knob or constant the code uses, so tuning stays traceable${strict ? atFinishing(ctx) : ''}`,
    });
  }
  return out;
}

/** Words that only point to where a value lives ("see", "as in", "set on the … page"). */
const POINTER_WORDS_RE = /\b(?:see|also|as|in|on|at|per|from|defined|set|given|listed|kept|lives?|the|its|value|values|page|section|table|there|here|home)\b/gi;

/** Does a value cell give a value? Not when it is empty or only points to another page ("see [Controls](/design/controls.md)"). */
export function givesValue(raw: unknown) {
  const cell = String(raw ?? '');
  if (leadingNumber(plain(cell)) !== null) return true;
  return cell.replace(/!?\[[^\]]*\]\([^)]*\)/g, ' ').replace(POINTER_WORDS_RE, ' ').replace(/[^\p{L}\p{N}]+/gu, '').length > 0;
}

type FactPlace = { path: string; line: number; value: number | null; several: boolean };

/**
 * fact-duplicated: per page, the constants another page (design/controls.md first, else the first by path) also gives
 * a value. A row whose value cell is empty or only links to the value's page gives none.
 */
function factDuplicated(feel: Array<{ page: LintPage; rows: ReturnType<typeof feelRows> }>): Finding[] {
  /** name → [{ path, line, value }] in page order, one entry per page */
  const where = new Map<string, FactPlace[]>();
  for (const { page, rows } of feel) {
    for (const row of rows) {
      const values = rowValues(row, { comparable: true });
      const given = givesValue(row.raw);
      // several qualified values in one cell ("50 (monster), 80 (Mummified)") or a qualified row ("HIT_STOP (Mummified)")
      // give no single value to compare
      const several = (plain(row.value).replace(/\([^)]*\)/g, ' ').match(/[+-]?\d+(?:\.\d+)?/g) ?? []).length > 1 || /\([^)]*\)/.test(plain(row.cell));
      row.names.forEach((name, k) => {
        if (values[k] === null && !given) return;
        if (!where.has(name)) where.set(name, []);
        const list = where.get(name)!;
        if (!list.some((e) => e.path === page.path)) list.push({ path: page.path, line: row.line, value: values[k], several });
      });
    }
  }
  /** page → [{ name, here, home }] */
  const repeats = new Map<string, Array<{ name: string; here: FactPlace; home: FactPlace }>>();
  for (const [name, list] of where) {
    if (list.length < 2) continue;
    const home = list.find((e) => e.path === 'design/controls.md') ?? list[0];
    for (const e of list) {
      if (e === home) continue;
      if (!repeats.has(e.path)) repeats.set(e.path, []);
      repeats.get(e.path)!.push({ name, here: e, home });
    }
  }
  return [...repeats].map(([page, list]) => {
    const shown = list.slice(0, 8).map(({ name, here, home }) => {
      const differ = here.value !== null && home.value !== null && !here.several && !home.several && here.value !== home.value ? `: ${here.value} here, ${home.value} there` : '';
      return `${name} (also given on ${home.path}:${home.line}${differ})`;
    });
    return {
      path: page,
      line: list[0].here.line,
      rule: 'fact-duplicated',
      severity: 'warning',
      message: `${countOf(list.length, 'constant')} here also ${list.length === 1 ? 'has' : 'have'} a value on another page: ${shown.join(', ')}${list.length > 8 ? `, … ${list.length - 8} more` : ''}: keep each value on one page (its home) and link to it from the others, so a change cannot miss a copy`,
    };
  });
}

// ---------------------------------------------------------------------------------------------
// decision-superseded

/** "Superseded 2026-10-23 by [x](…)", "superseded by …" in one sentence. */
const SUPERSEDED_BY_RE = /\bsuperseded\b[^.\n]{0,80}?\bby\b/i;
/** A "Status: superseded" line. */
const STATUS_SUPERSEDED_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?status(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*superseded\b/i;
const NOT_SUPERSEDED_RE = /\b(?:not|never)\s+(?:been\s+|yet\s+)?superseded\b/i;
/** "… superseded by this decision": the sentence is about an older decision this one replaces. */
const BY_THIS_RE = /^\s*(?:this|the present)\s+(?:decision|one|page|record|adr|choice)\b/i;
const LINK_TARGET_RE = /\]\(\s*<?([^)\s>]+)/g;

/** A page reference (`/decisions/x.md`, `decisions/x`, `x.md` next to the page) as a bundle path, preferring one that exists. */
function pageRef(from: string, target: unknown, known: ReadonlySet<unknown>) {
  const t = String(target ?? '').trim().replace(/^<|>$/g, '');
  if (!t) return null;
  const withMd = (r: string | null) => (r && !/\.md$/i.test(r) ? `${r}.md` : r);
  const rel = withMd(resolveLink(from, t));
  const rooted = withMd(resolveLink(from, `/${t.replace(/^\/+/, '')}`));
  return [rel, rooted].find((r) => r && known.has(r)) ?? rel ?? rooted;
}

/**
 * Where a decision's own text says it is superseded, and the newer decision it names: a "Status: superseded" line, or
 * a sentence "… superseded … by <newer>" about this decision. A sentence about an older decision is not read: one with
 * a link to another decision before "superseded" ("[Old](/decisions/old.md) is superseded by …"), "by this decision",
 * a link back to this page, and, on a page whose `supersedes:` lists older decisions, one that names no other newer
 * decision.
 * @returns `i`: the 0-based body line; `newer`: the link target as written
 */
function supersededInText(p: LintPage, known: ReadonlySet<unknown>): { i: number; newer: string | null } | null {
  const ref = (target: string) => pageRef(p.path, target, known);
  const otherDecision = (rel: string | null) => Boolean(rel) && rel !== p.path && rel!.startsWith('decisions/');
  const older = new Set(listOf(p.frontmatter?.supersedes).map(ref).filter(Boolean));
  const lines = fenceBlanked(bodyLines(p).join('\n'));
  for (let i = 0; i < lines.length; i++) {
    if (/TODO\(pixelriver\)/.test(lines[i])) continue;
    if (STATUS_SUPERSEDED_RE.test(lines[i])) return { i, newer: null };
    for (const sentence of lines[i].split(/(?<=[.!?])\s+/)) {
      const m = SUPERSEDED_BY_RE.exec(sentence);
      if (!m || NOT_SUPERSEDED_RE.test(sentence)) continue;
      if ([...sentence.slice(0, m.index).matchAll(LINK_TARGET_RE)].some((x) => otherDecision(ref(x[1])))) continue;
      const after = sentence.slice(m.index + m[0].length);
      if (BY_THIS_RE.test(after)) continue;
      const link = [...after.matchAll(LINK_TARGET_RE)][0];
      const target = link ? ref(link[1]) : null;
      if (target === p.path || (older.size && !(otherDecision(target) && !older.has(target)))) continue;
      return { i, newer: link ? link[1] : null };
    }
  }
  return null;
}

/**
 * decision-superseded (a warning while building, an error at Finishing): a decision that is superseded (its
 * `superseded_by:`, another decision's `supersedes:`, or a "Superseded … by" line) but not status: deprecated, and a
 * `superseded_by:` that names no wiki page.
 */
function decisionSuperseded(ctx: LintContext, pages: LintPage[]): Finding[] {
  const decisions = pages.filter((p) => p.path.startsWith('decisions/'));
  const known: ReadonlySet<unknown> = new Set(pages.map((p) => p.path));
  const supersededBy = new Map();
  for (const p of decisions) {
    for (const t of listOf(p.frontmatter?.supersedes)) {
      const rel = pageRef(p.path, t, known);
      if (rel) supersededBy.set(rel, p.path);
    }
  }
  const out: Array<{ path: string; line: number; rule: string; severity: 'error' | 'warning'; message: string }> = [];
  const push = (page: LintPage, line: number, message: string) => out.push({ path: page.path, line, rule: 'decision-superseded', severity: severity(ctx), message: `${message}${atFinishing(ctx)}` });
  for (const p of decisions) {
    const fm = typeof p.frontmatter?.superseded_by === 'string' && p.frontmatter.superseded_by.trim() ? p.frontmatter.superseded_by.trim() : null;
    if (fm && !known.has(pageRef(p.path, fm, known))) push(p, lineOfKey(p.text, 'superseded_by'), `superseded_by: ${clip(fm, 120)} names no wiki page: write the newer decision's path (/decisions/<slug>.md)`);
    if (deprecated(p)) continue;
    const status = typeof p.frontmatter?.status === 'string' ? p.frontmatter.status : 'stable';
    let line = null;
    let how = '';
    let newer = fm;
    if (fm) {
      line = lineOfKey(p.text, 'superseded_by');
      how = `superseded_by: ${clip(fm, 120)}`;
    } else if (supersededBy.has(p.path)) {
      line = lineOfKey(p.text, 'status');
      newer = `/${supersededBy.get(p.path)}`;
      how = `${supersededBy.get(p.path)} says it supersedes this one`;
    } else {
      const hit = supersededInText(p, known);
      if (hit) {
        line = p.bodyLine + hit.i;
        how = 'its text says it is superseded';
        newer = hit.newer;
      }
    }
    if (line === null) continue;
    push(p, line, `this decision is superseded (${how}) but is status: ${status}: set status: deprecated and superseded_by: ${newer ?? '/decisions/<newer>.md'} in its frontmatter, so readers take the newer decision; when only part of it was replaced, rewrite it to state only what still holds and drop the "superseded" wording`);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// rule-override: whole-number pixel scaling dropped on a pixel-art game.

/** Wording that drops whole-number scaling: fractional or non-integer scaling, scaling to fit, replacing the rule. */
const OVERRIDE_RES = Object.freeze([
  { kind: 'fractional', re: /\bfractional\s+(?:scale|scaling|zoom|stretch|factors?|multiples?|upscal\w*)\b|\b(?:scal\w*|zoom\w*|stretch\w*)\s+(?:by\s+)?(?:a\s+)?fractional\b|\bnon[- ]integer\s+(?:scale|scaling|zoom|factors?)\b/i },
  { kind: 'fit', re: /\b(?:scaled?|scales|scaling|stretch(?:ed|es)?)\s+(?:\w+\s+){0,3}to\s+(?:fit|fill)\b/i },
  { kind: 'replace', re: /\b(?:replac\w*|drops?|dropp\w*|abandon\w*|overrid\w*|remov\w*|relax\w*|lift\w*)\s+(?:the\s+)?(?:whole[- ]number|integer)(?:[- ]only)?\s+(?:scal\w*|rules?|zoom|pixels?|requirements?)\b/i },
]);
const NEGATION_RE = /\b(?:never|no|not|without|avoid\w*|forbid\w*|bans?|banned|instead of|rather than|reject\w*|don'?t|cannot|can'?t)\b/i;
const INTEGER_RE = /\bwhole[- ]number|\bintegers?\b|\bnearest whole\b/i;
/** A footnote definition that cites the user. */
const USER_SOURCE_RE = /\b(?:user|owner|interview|request(?:ed)?|asked|human)\b/i;
/** Sections that list what not to do or what was not chosen: "Avoid", "Alternatives considered", "Rejected options". */
const NOT_CHOSEN_HEADING_RE = /\b(?:avoid\w*|alternatives?|rejected|not chosen|options|don'?t|never|forbidden|banned|anti-?patterns?)\b/i;

/**
 * The prose of a body as units: a paragraph or a list item with its wrapped lines, each with the 0-based body line it
 * starts on and the headings it sits under. Fenced code and managed blocks are blank, so they hold no unit.
 */
function proseUnits(lines: string[]): Array<{ line: number; text: string; headings: string[] }> {
  const units: Array<{ line: number; text: string; headings: string[] }> = [];
  const headings: string[] = [];
  let unit: { line: number; text: string; headings: string[] } | null = null;
  lines.forEach((l, i) => {
    const h = HEADING_RE.exec(l);
    if (h) {
      unit = null;
      headings.length = Math.min(headings.length, h[1].length - 1);
      headings[h[1].length - 1] = h[2];
      return;
    }
    if (!l.trim() || /^\s*\|/.test(l)) {
      unit = null;
      return;
    }
    if (unit && !/^\s*(?:[-*+]|\d+[.)])\s/.test(l)) {
      unit.text += ` ${l.trim()}`;
      return;
    }
    unit = { line: i, text: l.trim(), headings: headings.filter(Boolean) };
    units.push(unit);
  });
  return units;
}

/** The first sentence of a line that drops whole-number scaling, or null. */
function overrideIn(line: string) {
  for (const sentence of line.split(/(?<=[.!?;])\s+/)) {
    for (const { kind, re } of OVERRIDE_RES) {
      const m = re.exec(sentence);
      if (!m || NEGATION_RE.test(sentence.slice(0, m.index))) continue;
      if (kind === 'fit' && INTEGER_RE.test(sentence)) continue;
      if (kind === 'fractional' && /\b(?:replac|remov|fix|instead)\w*/i.test(sentence.slice(m.index + m[0].length))) continue;
      return sentence.trim();
    }
  }
  return null;
}

/**
 * rule-override (a warning, pixel-art trait only): tech/stack.md, art/direction.md or a decision that is not deprecated
 * drops whole-number scaling (fractional scaling, scaled to fit, "replaces the whole-number rule") in a paragraph or
 * list item that cites no user words (a footnote whose definition names the user, owner, interview or request).
 * Negated wording ("never a fractional zoom") and sections of what to avoid or what was not chosen are not read. One
 * finding per page.
 */
function ruleOverride(ctx: LintContext, pages: LintPage[]): Finding[] {
  const traits = listOf(ctx.project?.traits).map((t) => t.toLowerCase());
  if (!traits.includes('pixel-art')) return [];
  const out: Finding[] = [];
  for (const page of pages) {
    if (!(page.path === 'tech/stack.md' || page.path === 'art/direction.md' || page.path.startsWith('decisions/')) || deprecated(page)) continue;
    const lines = fenceBlanked(bodyLines(page).join('\n'));
    const userNotes = new Set(lines.map((l) => /^\s*\[\^([^\]]+)\]:\s*(.*)$/.exec(l)).filter((m) => m && USER_SOURCE_RE.test(m[2])).map((m) => m![1]));
    const hits = [];
    for (const u of proseUnits(lines)) {
      if (/TODO\(pixelriver\)/.test(u.text) || /^\[\^[^\]]+\]:/.test(u.text) || u.headings.some((h) => NOT_CHOSEN_HEADING_RE.test(h))) continue;
      const cited = [...u.text.matchAll(/\[\^([^\]]+)\]/g)].some((m) => userNotes.has(m[1]));
      const sentence = cited ? null : overrideIn(u.text);
      if (sentence) hits.push({ line: page.bodyLine + u.line, sentence });
    }
    if (!hits.length) continue;
    out.push({
      path: page.path,
      line: hits[0].line,
      rule: 'rule-override',
      severity: 'warning',
      message: `drops whole-number pixel scaling without the user's words${hits.length > 1 ? ` (${hits.length} lines)` : ''}: "${clip(hits[0].sentence, 140)}": a pixel-art game scales by whole numbers only (pixelriver-target-art references/pixel-art.md); higher resolution means a larger logical short side at a whole-number scale, never a fractional stretch. Restore the rule here, or cite the user's own request on that line with a footnote`,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// asset-file-missing

/**
 * asset-file-missing (a warning while building, an error at Finishing): an asset page's `pixelriver_files` lists files that
 * are not in the project. `pixelriver wiki sync` drops an entry with no provenance record left (retiredEntries); one whose
 * record remains (entryHasRecord, the same test sync uses) is a file that went missing, and the finding names it.
 */
function assetFileMissing(ctx: LintContext, pages: LintPage[]): Finding[] {
  const out: Finding[] = [];
  let records: ReturnType<typeof assetRecordMap> | null = null;
  for (const page of pages) {
    if (!page.path.startsWith(`${ASSET_DIR}/`)) continue;
    const entries = listOf(page.frontmatter?.pixelriver_files).map(entryPath).filter((e) => e && !e.split('/').includes('..'));
    const gone = entries.filter((e) => !existsSync(path.join(ctx.root, ...e.split('/'))));
    if (!gone.length) continue;
    records ??= assetRecordMap(ctx.root);
    const recorded = gone.filter((e) => entryHasRecord(records!, e));
    const names = (list: string[]) => `${list.slice(0, 4).join(', ')}${list.length > 4 ? `, … ${list.length - 4} more` : ''}`;
    const retired = gone.length - recorded.length;
    const advice = [
      retired ? `run "pixelriver wiki sync" to drop the ${retired} with no provenance record left` : '',
      recorded.length ? `${recorded.length} still ${recorded.length === 1 ? 'has' : 'have'} a provenance record (${names(recorded)}): restore each file, or delete its record (pixelriver/provenance/<file>.json, or .pixelriver/assets-meta/ or .pixelriver/images-meta/), then run "pixelriver wiki sync"` : '',
    ].filter(Boolean).join('; ');
    out.push({
      path: page.path,
      line: lineOfKey(page.text, 'pixelriver_files'),
      rule: 'asset-file-missing',
      severity: severity(ctx),
      message: `pixelriver_files lists ${countOf(gone.length, 'file')} that ${gone.length === 1 ? 'is' : 'are'} not in the project (${names(gone)}): ${advice}${atFinishing(ctx)}`,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// entity-stale, learnings-empty, wiki-size

/** Entity pages: the world's characters, enemies, levels, places and items, and the mechanics. */
const ENTITY_PAGE_RE = /^(?:world|design\/mechanics)\//;

/** Milestones the plan has done (every task ticked or left open with a reason), or 0. */
function milestonesDone(ctx: LintContext) {
  const plan = ctx.readPage('plan.md');
  return plan && !plan.error ? milestoneProgress(plan)?.done ?? 0 : 0;
}

/**
 * entity-stale (a warning): an entity page whose last commit is older than the first commit of src/ while a
 * milestone is done, so what it says about the code was written before the code.
 */
function entityStale(ctx: DriftContext, pages: LintPage[]): Finding[] {
  const entities = pages.filter((p) => ENTITY_PAGE_RE.test(p.path) && !deprecated(p));
  if (!entities.length) return [];
  const done = milestonesDone(ctx);
  if (!done) return [];
  const firstCode = ctx.firstCodeCommit !== undefined ? ctx.firstCodeCommit : firstCommitTime(ctx.root, 'src');
  if (!isFiniteNumber(firstCode)) return [];
  const times = ctx.pageCommitTimes !== undefined ? ctx.pageCommitTimes : wikiCommitTimes(ctx.wikiDir, ctx.root);
  const out: Finding[] = [];
  for (const page of entities) {
    const at = times?.get(page.path);
    if (!isFiniteNumber(at) || at >= firstCode) continue;
    out.push({
      path: page.path,
      line: 1,
      rule: 'entity-stale',
      severity: 'warning',
      message: `last committed ${isoDateTime(new Date(at))}, before the first commit of src/ (${isoDateTime(new Date(firstCode))}), and ${countOf(done, 'milestone')} ${done === 1 ? 'is' : 'are'} done: check it against the code (paths, numbers, behaviour), update what changed and commit it ("pixelriver wiki owners --since <the last M commit>" lists the pages a milestone touched)`,
    });
  }
  return out;
}

/**
 * learnings-empty (a warning): two or more milestones done and learnings.md holds no entry (wiki-learn.mts
 * parseLearnings, as the status line counts them: `### <area>: <title>` under "## Entries", a `## <title>` of its
 * own, or a top-level "- 2026-10-21: …" bullet under "## Entries").
 */
function learningsEmpty(ctx: LintContext): Finding[] {
  const done = milestonesDone(ctx);
  if (done < 2) return [];
  const page = ctx.readPage('learnings.md');
  if (!page || page.error) return [];
  if (parseLearnings(page.text).length) return [];
  let at: number | null = null;
  fenceBlanked(page.body).forEach((l, i) => {
    const h = HEADING_RE.exec(l);
    if (h && at === null && /^entries\b/i.test(h[2])) at = page.bodyLine + i;
  });
  return [{
    path: page.path,
    line: at ?? 1,
    rule: 'learnings-empty',
    severity: 'warning',
    message: `${done} milestones are done and learnings.md has no entry: record each thing that cost more than one attempt (a red scenario run, a refused tick, a tool workaround with its exact command or location) as "### <area>: <title>" with Symptom, Cause, Fix and the date, newest first (pixelriver wiki learn "<area>: <title>" --symptom … --cause … --fix … writes one)`,
  }];
}

/** A first playthrough this short (minutes) gets the design size target. */
const SMALL_GAME_MINUTES = 10;
/** The design write-up target for a small game, in bytes of wiki markdown. */
export const DESIGN_BYTES_TARGET = 100_000;

/**
 * wiki-size (a warning): before src/ holds any code (the define commit), a game of SMALL_GAME_MINUTES or less
 * (budget.playtimeMinutes) whose wiki holds more than DESIGN_BYTES_TARGET bytes of markdown.
 */
function wikiSize(ctx: LintContext): Finding[] {
  const minutes = Number(ctx.project?.budget?.playtimeMinutes);
  if (!(minutes > 0 && minutes <= SMALL_GAME_MINUTES) || projectHasCode(ctx.root)) return [];
  const bytes = ctx.listPages().reduce((n, rel) => n + Buffer.byteLength(ctx.readPage(rel)?.text ?? ''), 0);
  if (bytes <= DESIGN_BYTES_TARGET) return [];
  return [{
    path: 'game.md',
    rule: 'wiki-size',
    severity: 'warning',
    message: `the wiki holds ${Math.round(bytes / 1000)} KB of markdown before any game code, for a ${minutes}-min first playthrough: scale the write-up to the game (about ${DESIGN_BYTES_TARGET / 1000} KB or less for ${SMALL_GAME_MINUTES} minutes of play): keep each page to what the build needs now, and add detail when the milestone that needs it starts`,
  }];
}
