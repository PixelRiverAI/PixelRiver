// Which wiki page owns a code file, ranked (tuning row, pixelriver_code glob, architecture map, citation), the learnings and
// decisions that cite it, and the wiki's health line. The wiki side is indexed once and cached in .pixelriver/cache, keyed by
// the wiki files' mtimes and sizes; the health line's git facts are cached by the commit HEAD resolves to.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { BundlePage } from './wiki.mts';
import { expandBraces, lineOfKey, loadBundle, managedSpansOf, pageTitle, resolveLink, search, wikiCommitTimes, wikiRootFor } from './wiki.mts';
import { normalizeText } from './frontmatter.mts';
import { LATER_RE } from './templates.mts';
import { readProject } from './project.mts';
import { toPosix, inGitWorkTree, linkBelowScratch } from './paths.mts';
import { findGit, gitSync, repositoryFiltersOf } from './git-exec.mts';
import { CODE_PATH_RE, inboxItems, LEARNINGS_PAGE, parseLearnings, plainText } from './wiki-learn.mts';
import { unfiledCount, unfiledSummary } from './wiki-unfiled.mts';
import { codeConstants as srcDefinitions, codePathClaims, feelRows, keyCandidates, missingPathTest, rowNames as feelRowNames, rowValues, textDefinitions, unitContext, valueCheck } from './lint-drift.mts';

/** Bumped whenever the index shape changes, so an old cache is rebuilt. */
export const ENGINE_VERSION = 5;
export const CACHE_DIR = path.join('.pixelriver', 'cache');
export const OWNERS_CACHE = 'wiki-owners.json';
export const HEALTH_CACHE = 'wiki-health-git.json';
/** Owner ranks, best first. */
export const RANK = Object.freeze({ feel: 1, glob: 2, map: 3, cite: 4 });
/** Folders and files whose changes `--changed` and the owner hook look at. */
export const WATCHED = Object.freeze(['src', 'public', 'index.html']);
/** Pages that describe one entity of the game: stale when last committed before the first code commit. */
export const ENTITY_PAGE_RE = /^(?:world\/|design\/mechanics\/)/;

const CODE_EXT_RE = /\.(?:[cm]?[jt]sx?|json)$/i;
const IMAGE_RE = /\.(?:png|jpe?g|webp|gif)$/i;
const MAX_CODE_BYTES = 1024 * 1024;
/** A constant name as feel tables and code write it: RIDE_SPEED_BASE, GRAVITY (3+ characters). */
const NAME_RE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;
const NAME_WORD_RE = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g;
const MAP_HEADING_RE = /^(?:architecture|module|code)\s+map\b/i;
const LINK_COLUMN_RE = /^(?:wiki\s+pages?|owning\s+pages?|owners?|pages?)$/i;
/** File names too common to tie a learning or decision to one file by name alone. */
const GENERIC_BASES = new Set(['index.ts', 'index.js', 'main.ts', 'main.js', 'types.ts', 'utils.ts', 'index.html', 'package.json', 'readme.md']);
/** Project-root files a page may cite without a folder (a bare `main.ts` usually means src/main.ts, so it is not one). */
const ROOT_FILE_RE = /^(?:index\.html|vite\.config\.[cm]?[jt]s|package\.json|tsconfig\.json)$/i;
const MD_LINK_RE = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

const HEADING_LINE_RE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})/;
/** The index of one wiki (JSON-safe: it is cached): what buildOwnerIndex reads and the owner lookups search. */
export type OwnerIndex = {
  v: number; wikiRel: string;
  pages: Record<string, { title: string; description: string; type: string | null; status: string | null; outline: Array<{ heading: string; line: number; level: number }> }>;
  feel: Array<{ name: string; value: string; num: number | null; unit: string; page: string; section: string | null; line: number }>;
  feelRows: Array<{ cell: string; value: string; unit: string; page: string; section: string | null; line: number; keys: string[] }>;
  globs: Array<{ glob: string; page: string; line: number }>;
  map: Array<{ paths: string[]; links: string[]; column: boolean; page: string; section: string | null; line: number; text: string }>;
  cites: Record<string, Array<{ page: string; section: string | null; line: number; n: number }>>;
  claims: Array<{ rel: string; page: string; line: number }>;
  learnings: Array<{ title: string; area: string | null; line: number; date: string | null; files: string[]; pixelriver: boolean; refs: string[]; text: string }>;
  decisions: Array<{ page: string; title: string; status: string | null; supersededBy: string | null; refs: string[] }>;
  targets: string[];
};
/** A pipe table the architecture-map reader is in: whether its separator row was seen, whether it is the map, and the wiki-page column. */
type MapTable = { sepSeen: boolean; map: boolean; linkCol: number };
/** One wiki page's claim on a file: the rank of how it owns it, and the sub-rank within that. */
type OwnerEntry = { page: string; section: string | null; line: number | null; rank: number; sub: number; reason: string; rows?: OwnerRow[]; n?: number };
/** A feel row a code file's constant fills. */
type OwnerRow = { name: string; wiki: string; code: string; drift: boolean; comparable: boolean; line: number; section: string | null; codeLine: number };

const plain = plainText;
const clip = (s: unknown, n: number) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const cellsOf = (row: string) => row.trim().replace(/^\|/, '').replace(/(?<!\\)\|\s*$/, '').split(/(?<!\\)\|/).map((c) => c.trim());
const isSeparator = (cells: string[]) => cells.length > 0 && cells.every((c) => /^:?-{1,}:?$/.test(c));
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ------------------------------------------------------------------------------------------------- values and code

/**
 * The constants a source text defines (lint-drift.mts textDefinitions, the engine lint uses: comments blanked, so an old
 * value in a comment is not read; members, ternaries, case labels, destructuring and type-only members are no
 * definitions): name → { raw, num, line, defs }. raw, num and line are the first numeric definition's, else the first
 * one's; `defs` holds every definition ({ line, value, raw }), and drift compares against all of them, as lint does.
 * `keys`: object-key names to resolve as nested keys (camelCase, dotted paths: the feel rows' keys, feelKeys), or
 * 'all' to add every nested key under its last key and each dotted suffix; none by default.
 */
export function codeConstants(text: string, { hash = false, keys = null }: { hash?: boolean; keys?: Iterable<string> | 'all' | null } = {}): Map<string, { raw: string; num: number | null; line: number; defs: Array<{ line: number; value: number | null; raw: string }> }> {
  const out = new Map();
  for (const [name, defs] of textDefinitions(text, { hash, keys })) {
    const first = defs.find((d) => d.value !== null) ?? defs[0];
    out.set(name, { raw: first.raw, num: first.value, line: first.line, defs });
  }
  return out;
}

/** The constant names a feel-table name cell holds (lint-drift.mts rowNames: the one row parser lint uses too). */
export function rowNames(cell: string, defined: { has(name: string): boolean } | null = null) {
  return feelRowNames(cell, defined);
}

/** A glob (`src/game/**`, `src/*.{ts,js}`, `src/ui/`) as a RegExp over project-relative paths. */
export function globRegExp(glob: string) {
  const g = String(glob).trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\//, '');
  const alts = expandBraces(g.endsWith('/') ? `${g}**` : g).map((p) =>
    p.split('**').map((part) => part.split('*').map((s) => s.split('?').map(escapeRe).join('[^/]')).join('[^/]*')).join('.*'),
  );
  return new RegExp(`^(?:${alts.join('|')})$`);
}

/** Does a path the wiki writes (a file, a `folder/`, a folder without a slash, or a glob) name this file? 0: no; 1: exactly; 2: by folder or glob. */
function pathNames(p: string, file: string) {
  const q = p.replace(/^\.\//, '').replace(/^\//, '');
  if (q === file) return 1;
  if (/[*{?]/.test(q)) return globRegExp(q).test(file) ? 2 : 0;
  if (q.endsWith('/')) return file.startsWith(q) ? 2 : 0;
  return !path.posix.extname(q) && file.startsWith(`${q}/`) ? 2 : 0;
}

// ------------------------------------------------------------------------------------------------- the wiki index

/** The tokens a text refers to code by: paths, their file names, backticked words and UPPER_SNAKE names. */
function refsOf(text: unknown) {
  const refs = new Set<string>();
  for (const m of String(text).matchAll(CODE_PATH_RE)) {
    const p = m[1].replace(/^\.\//, '');
    refs.add(p);
    refs.add(path.posix.basename(p).toLowerCase());
  }
  for (const m of String(text).matchAll(/`([^`\s]{3,80})`/g)) {
    refs.add(m[1]);
    if (/\.[a-z]{1,5}$/i.test(m[1])) refs.add(path.posix.basename(m[1]).toLowerCase());
  }
  for (const m of String(text).matchAll(NAME_WORD_RE)) refs.add(m[0]);
  return [...refs];
}

/** The line ranges (1-based, inclusive) of a text's managed blocks. */
function managedLines(text: string) {
  const at = (i: number) => text.slice(0, i).split('\n').length;
  return managedSpansOf(text).map((s) => [at(s.at), at(s.to)]);
}

/**
 * Index one wiki: feel rows, pixelriver_code globs, architecture-map rows, citations, the code paths pages claim exist (lint's
 * own reader, lint-drift.mts codePathClaims), learnings, decisions, page outlines and target frames. JSON-safe (it is
 * cached).
 * @param wikiRel the wiki folder relative to the project root (posix)
 */
export function buildOwnerIndex(wikiRoot: string, wikiRel: string): OwnerIndex {
  const pages = loadBundle(wikiRoot);
  const known = new Set(pages.map((p) => p.path));
  const index: OwnerIndex = { v: ENGINE_VERSION, wikiRel, pages: {}, feel: [], feelRows: [], globs: [], map: [], cites: {}, claims: [], learnings: [], decisions: [], targets: [] };
  for (const page of pages) {
    if (!page.error && page.data?.status !== 'deprecated') indexFeelRows(index, page);
    // the health line's code paths: what lint's code-path-missing reads (no broken page; codePathClaims skips deprecated)
    if (!page.error) for (const c of codePathClaims(page)) index.claims.push({ rel: c.rel, page: page.path, line: c.line });
    const lines = page.text.split('\n');
    const managed = managedLines(page.text);
    const inManaged = (n: number) => managed.some(([a, b]) => n >= a && n <= b);
    const outline: OwnerIndex['pages'][string]['outline'] = [];
    let section = null;
    let fence = null;
    let table = null; // { sepSeen, map, linkCol }
    for (let i = Math.max(0, page.bodyLine - 1); i < lines.length; i++) {
      const line = lines[i];
      const n = i + 1;
      const f = FENCE_RE.exec(line);
      if (fence) {
        if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
        continue;
      }
      if (f) {
        fence = f[1];
        continue;
      }
      const h = HEADING_LINE_RE.exec(line);
      if (h) {
        table = null;
        if (h[1].length >= 2 && h[1].length <= 3) {
          section = plain(h[2]);
          outline.push({ heading: section, line: n, level: h[1].length });
        }
        continue;
      }
      if (/^\s*\|/.test(line)) {
        const cells = cellsOf(line);
        if (!table) {
          const header = cells.map((c) => plain(c));
          table = {
            sepSeen: false,
            map: MAP_HEADING_RE.test(section ?? ''),
            linkCol: header.findIndex((c) => LINK_COLUMN_RE.test(c)),
          };
          continue;
        }
        if (!table.sepSeen && isSeparator(cells)) {
          table.sepSeen = true;
          continue;
        }
        if (inManaged(n)) continue;
        if (table.map) {
          indexMapRow(index, page.path, section, n, cells, table, known);
          continue;
        }
      } else table = null;
      if (!inManaged(n)) indexCites(index, page.path, section, n, line);
    }
    index.pages[page.path] = {
      title: pageTitle(page),
      description: typeof page.data?.description === 'string' ? clip(page.data.description, 400) : '',
      type: typeof page.data?.type === 'string' ? page.data.type : null,
      status: typeof page.data?.status === 'string' ? page.data.status : null,
      outline,
    };
    const globs = Array.isArray(page.data?.pixelriver_code) ? page.data.pixelriver_code : typeof page.data?.pixelriver_code === 'string' ? [page.data.pixelriver_code] : [];
    for (const g of globs) if (typeof g === 'string' && g.trim()) index.globs.push({ glob: g.trim(), page: page.path, line: lineOfKey(page.text, 'pixelriver_code') });
    if (page.path === LEARNINGS_PAGE) {
      index.learnings = parseLearnings(page.text).map((e) => ({ title: e.title, area: e.area, line: e.line, date: e.date, files: e.files, pixelriver: e.pixelriver, refs: refsOf(e.text), text: e.text.length > 4000 ? `${e.text.slice(0, 3999)}…` : e.text }));
    }
    if (page.path.startsWith('decisions/') || page.data?.type === 'Decision') {
      index.decisions.push({ page: page.path, title: pageTitle(page), status: typeof page.data?.status === 'string' ? page.data.status : null, supersededBy: typeof page.data?.superseded_by === 'string' ? page.data.superseded_by : null, refs: refsOf(page.body) });
    }
  }
  const targets = path.join(wikiRoot, 'art', 'targets');
  try {
    for (const e of readdirSync(targets, { withFileTypes: true })) if (e.isFile() && IMAGE_RE.test(e.name)) index.targets.push(`${wikiRel}/art/targets/${e.name}`);
  } catch {
    // no target frames yet
  }
  index.targets.sort();
  return index;
}

/**
 * A page's feel rows, read with lint's row parser (lint-drift.mts feelRows: the same tables, names and values as
 * tuning-drift): `feelRows` keeps each row (its name cell, value and unit) so drift can name it against src/'s
 * definitions as lint does; `feel` one entry per name the row gives without src/ (ownership and the hooks).
 */
function indexFeelRows(index: OwnerIndex, page: BundlePage) {
  for (const row of feelRows(page)) {
    const section = row.heading || null;
    index.feelRows.push({ cell: row.cell, value: row.value, unit: row.unit, page: page.path, section, line: row.line, keys: keyCandidates(row.cell) });
    if (!row.names.length) continue;
    const values = rowValues(row, { comparable: true });
    const parts = row.value.split(/\s*\/\s*/);
    row.names.forEach((name, k) => {
      const text = row.names.length > 1 && parts.length === row.names.length ? parts[k] : row.value;
      index.feel.push({ name, value: clip(text, 60), num: values[k] ?? null, unit: unitContext(row, name), page: page.path, section, line: row.line });
    });
  }
}

/**
 * Each feel row checked against a name → definitions map (the one drift engine: lint-drift.mts rowNames with src/'s
 * names, rowValues and valueCheck): `[{ name, page, section, line, wiki, num, check }]` for every name a row gives
 * that the map defines.
 */
export function feelChecks<D extends { value: number | null }>(index: OwnerIndex, defsByName: Map<string, D[]>) {
  const out: Array<{ name: string; page: string; section: string | null; line: number; wiki: string; num: number | null; check: ReturnType<typeof valueCheck<D>> }> = [];
  const defined = { has: (n: string) => defsByName.has(n) };
  for (const r of index.feelRows ?? []) {
    const row = { names: rowNames(r.cell, defined), value: r.value, unit: r.unit };
    if (!row.names.length) continue;
    const values = rowValues(row, { comparable: true });
    const parts = r.value.split(/\s*\/\s*/);
    row.names.forEach((name, k) => {
      const defs = defsByName.get(name);
      if (!defs) return;
      const text = row.names.length > 1 && parts.length === row.names.length ? parts[k] : r.value;
      out.push({ name, page: r.page, section: r.section, line: r.line, wiki: clip(text, 60), num: values[k] ?? null, check: valueCheck(values[k] ?? null, defs, unitContext(row, name)) });
    });
  }
  return out;
}

function indexMapRow(index: OwnerIndex, page: string, section: string | null, line: number, cells: string[], table: MapTable, known: Set<string>) {
  const first = cells[0] ?? '';
  const paths: string[] = [];
  // `a.ts, b.ts` in one span is two paths; the comma in `audio/{music,sfx}/` is not a separator
  for (const m of first.matchAll(/`([^`]+)`/g)) for (const p of m[1].split(/\s*,\s*(?![^{]*\})/)) if (/^[\w.@/*{},?-]+$/.test(p) && /[/.]/.test(p)) paths.push(p.replace(/^\.\//, ''));
  if (!paths.length) for (const m of first.matchAll(CODE_PATH_RE)) paths.push(m[1].replace(/^\.\//, ''));
  if (!paths.length && /^[\w.@/-]+$/.test(plain(first)) && /[/.]/.test(plain(first))) paths.push(plain(first));
  if (!paths.length) return;
  const linkCells = table.linkCol >= 0 ? [cells[table.linkCol] ?? ''] : cells.slice(1);
  const links: string[] = [];
  for (const c of linkCells) {
    for (const m of c.matchAll(MD_LINK_RE)) {
      const rel = resolveLink(page, m[1]);
      if (rel && known.has(rel) && rel !== page && !links.includes(rel)) links.push(rel);
    }
    if (table.linkCol >= 0) {
      for (const m of c.matchAll(/`([^`]+\.md)`/g)) {
        const rel = resolveLink(page, `/${m[1].replace(/^\/?(?:pixelriver\/wiki\/)?/, '')}`);
        if (rel && known.has(rel) && !links.includes(rel)) links.push(rel);
      }
    }
  }
  const text = plain(cells.slice(1).filter((_, k) => k + 1 !== table.linkCol).join(' '));
  index.map.push({ paths, links, column: table.linkCol >= 0, page, section, line, text: clip(text, 140) });
}

/** A root file named in backticks (`package.json`), the path in group 1, for indexCites. */
const ROOT_CITE_RE = /`([\w.-]+)`/g;
const citeRel = (p: string) => p.replace(/^\.\//, '').replace(/^\//, '');

/** Index the paths one wiki line cites, for the owner lookup (every citation counts, a history line's too). */
function indexCites(index: OwnerIndex, page: string, section: string | null, line: number, text: string) {
  const seen = new Set<string>();
  const add = (p: string) => {
    const rel = citeRel(p);
    if (seen.has(rel) || /[*{}<>]/.test(rel)) return;
    seen.add(rel);
    const list = (index.cites[rel] ??= []);
    const mine = list.find((c) => c.page === page);
    if (mine) mine.n += 1;
    else list.push({ page, section, line, n: 1 });
  };
  for (const m of text.matchAll(CODE_PATH_RE)) add(m[1]);
  for (const m of text.matchAll(ROOT_CITE_RE)) if (ROOT_FILE_RE.test(m[1])) add(m[1]);
}

/** The project's wiki: root, folder (relative, posix) and project.json (null when unreadable). */
export function wikiContext(projectRoot: string) {
  let project = null;
  try {
    project = readProject(projectRoot);
  } catch {
    project = null;
  }
  const wikiRoot = wikiRootFor(projectRoot, project);
  return { projectRoot, project, wikiRoot, wikiRel: toPosix(path.relative(projectRoot, wikiRoot)) || '.' };
}

/**
 * Every file under the wiki (dot folders skipped) as "rel:mtime:size", sorted and hashed with the engine version: the
 * cache key.
 * @param [keep] only the files this accepts
 * @param [version] the engine version hashed in (tests: the key an earlier engine wrote)
 */
export function wikiFingerprint(wikiRoot: string, keep: (rel: string) => boolean = () => true, version: number = ENGINE_VERSION) {
  const parts: string[] = [];
  const visit = (dir: string, rel: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) visit(path.join(dir, e.name), r);
      else if (e.isFile() && keep(r)) {
        try {
          const st = statSync(path.join(dir, e.name));
          parts.push(`${r}:${st.mtimeMs}:${st.size}`);
        } catch {
          // gone meanwhile
        }
      }
    }
  };
  visit(wikiRoot, '');
  return createHash('sha1').update(`v${version}\n${parts.sort().join('\n')}`).digest('hex');
}

/** Read a JSON cache file; null when missing or bad. */
function readCache(file: string) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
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
 * Write a JSON cache file of the project (.pixelriver/cache/<name>) through a temp file and a rename; failures are
 * ignored (a cache is optional). Nothing is written when .pixelriver, .pixelriver/cache, the cache file or its temp
 * file is a symbolic link or junction: the write would land in whatever it names, and the index is built by hooks too
 * (PostToolUse, SubagentStop). The next call builds the index again.
 */
function writeCache(projectRoot: string, name: string, data: unknown) {
  const file = path.join(projectRoot, CACHE_DIR, name);
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    if (isLink(path.join(projectRoot, '.pixelriver')) || linkBelowScratch(file) || linkBelowScratch(tmp)) return;
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(tmp, JSON.stringify(data));
    renameSync(tmp, file);
  } catch {
    // read-only folder or a race: the next call rebuilds
  }
}

/**
 * The wiki index of a project, from .pixelriver/cache when the wiki files are unchanged.
 * @param [opts] cache: false neither reads nor writes .pixelriver/cache
 */
export function ownerIndex(projectRoot: string, { cache = true }: { cache?: boolean } = {}): OwnerIndex {
  const ctx = wikiContext(projectRoot);
  const key = wikiFingerprint(ctx.wikiRoot);
  const file = path.join(projectRoot, CACHE_DIR, OWNERS_CACHE);
  if (cache) {
    const hit = readCache(file);
    if (hit?.key === key && hit.index?.v === ENGINE_VERSION && hit.index.wikiRel === ctx.wikiRel) return hit.index;
  }
  const index = buildOwnerIndex(ctx.wikiRoot, ctx.wikiRel);
  if (cache) writeCache(projectRoot, OWNERS_CACHE, { key, index });
  return index;
}

// ------------------------------------------------------------------------------------------------- owners of a file

/** A project-relative posix path for `file` (absolute, or relative to `base`); null when it is outside the project. */
export function projectRel(projectRoot: string, file: string, base: string = projectRoot) {
  const abs = path.resolve(base, String(file));
  const rel = path.relative(projectRoot, abs);
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return null;
  return toPosix(rel);
}

/**
 * The object-key names the index's feel rows may give (camelCase, dotted, lower-case words, bare or backticked:
 * lint-drift.mts keyCandidates): the nested keys to resolve in code, the same set lint and the health line resolve.
 */
export function feelKeys(index: { feelRows?: Array<{ keys?: string[] }> } | null) {
  return new Set((index?.feelRows ?? []).flatMap((r) => r.keys ?? []));
}

/**
 * The constants a project file defines (empty for a missing, large or non-code file): UPPER_SNAKE names and the
 * object keys in `keys` (feelKeys of the owner index) resolved as nested keys, so a camelCase or dotted feel row finds
 * its value too. Only those keys: a big JSON file (a texture atlas) is not tokenized for names nothing asks for.
 * @param file project-relative posix path
 */
export function fileConstants(projectRoot: string, file: string, { keys = null }: { keys?: Iterable<string> | null } = {}) {
  if (!CODE_EXT_RE.test(file) && !/\.html$/i.test(file)) return { exists: existsSync(path.join(projectRoot, file)), consts: new Map() };
  try {
    const abs = path.join(projectRoot, file);
    const st = statSync(abs);
    if (!st.isFile()) return { exists: false, consts: new Map() };
    if (st.size > MAX_CODE_BYTES) return { exists: true, consts: new Map() };
    return { exists: true, consts: codeConstants(readFileSync(abs, 'utf8'), { keys }) };
  } catch {
    return { exists: false, consts: new Map() };
  }
}

/** "THROW_MAX_RANGE wiki 170, code 250 (differs); 17 match, 2 not numbers": the tuning rows a file's constants fill. */
function rowsReason(rows: OwnerRow[]) {
  const drifted = rows.filter((r) => r.drift);
  const same = rows.filter((r) => r.comparable && !r.drift).length;
  const other = rows.length - drifted.length - same;
  const tail = [same ? `${same} match` : '', other ? `${other} not a number` : ''].filter(Boolean).join(', ');
  if (!drifted.length) return `${rows.slice(0, 3).map((r) => `${r.name} ${r.code}`).join(', ')}${rows.length > 3 ? ` +${rows.length - 3} more` : ''} (${tail})`;
  const shown = drifted.slice(0, 3).map((r) => `${r.name} wiki ${r.wiki}, code ${r.code}`).join('; ');
  return `${shown} (differ${drifted.length === 1 ? 's' : ''}${drifted.length > 3 ? `; +${drifted.length - 3} more differ` : ''})${tail ? `; ${tail}` : ''}`;
}

/**
 * Does a learning's or decision's refs name this file (its path, a distinctive file name) or one of its constants (an
 * UPPER_SNAKE name, or an object key a feel row names: a generic key such as `width` ties nothing to one file)?
 */
function refsName(refs: string[], file: string, consts: ReadonlyMap<string, unknown>, named: ReadonlySet<unknown> = new Set()) {
  const base = path.posix.basename(file).toLowerCase();
  return refs.some((r) => r === file || (r === base && !GENERIC_BASES.has(base)) || (consts.has(r) && (NAME_RE.test(r) || named.has(r))));
}

/**
 * The owners of one file from an index.
 * @param file project-relative posix path
 */
export function ownersFrom(index: OwnerIndex, projectRoot: string, file: string, { consts: given = null }: { consts?: ReturnType<typeof codeConstants> | null } = {}) {
  const { exists, consts } = given ? { exists: true, consts: given } : fileConstants(projectRoot, file, { keys: feelKeys(index) });
  const byPage = new Map<string, OwnerEntry>();
  const add = (o: OwnerEntry) => {
    const cur = byPage.get(o.page);
    if (!cur || o.rank < cur.rank || (o.rank === cur.rank && o.sub < cur.sub)) byPage.set(o.page, o);
  };
  // 1. feel or tuning rows whose constant this file defines, checked by the one drift engine (feelChecks)
  const rowsByPage = new Map<string, OwnerRow[]>();
  const defsOf: Map<string, Array<{ line: number; value: number | null; raw: string }>> = new Map([...consts].map(([name, c]) => [name, c.defs ?? [{ line: c.line, value: c.num, raw: c.raw }]]));
  for (const f of feelChecks(index, defsOf)) {
    const { comparable, drift, def } = f.check;
    const list = rowsByPage.get(f.page) ?? [];
    list.push({ name: f.name, wiki: f.wiki, code: def?.raw ?? consts.get(f.name).raw, drift, comparable, line: f.line, section: f.section, codeLine: def?.line ?? consts.get(f.name).line });
    rowsByPage.set(f.page, list);
  }
  for (const [page, rows] of rowsByPage) {
    rows.sort((a, b) => Number(b.drift) - Number(a.drift) || a.line - b.line);
    add({ page, section: rows[0].section, line: rows[0].line, rank: RANK.feel, sub: 0, reason: rowsReason(rows), rows });
  }
  // 2. pixelriver_code frontmatter globs
  for (const g of index.globs) if (globRegExp(g.glob).test(file)) add({ page: g.page, section: 'pixelriver_code', line: g.line, rank: RANK.glob, sub: 0, reason: `pixelriver_code: ${g.glob}` });
  // 3. the architecture map: the pages its row links (the "Wiki page" column), then the map row itself
  for (const row of index.map) {
    const how = Math.min(...row.paths.map((p) => pathNames(p, file) || 9));
    if (how === 9) continue;
    for (const link of row.links) add({ page: link, section: null, line: null, rank: RANK.map, sub: how, reason: `${row.page}:${row.line} maps it here` });
    add({ page: row.page, section: row.section, line: row.line, rank: RANK.map, sub: how + 2, reason: row.text || 'architecture map row' });
  }
  // 4. direct citations (asset pages last: their file lists are noisy)
  for (const c of index.cites[file] ?? []) add({ page: c.page, section: c.section, line: c.line, rank: RANK.cite, sub: c.page.startsWith('assets/') ? 1 : 0, n: c.n, reason: c.n > 1 ? `cites it ${c.n}x` : 'cites it' });
  const owners = [...byPage.values()]
    .sort((a, b) => a.rank - b.rank || a.sub - b.sub || (b.n ?? 0) - (a.n ?? 0) || (a.page < b.page ? -1 : 1))
    .map(({ sub, n, ...o }) => o);
  const named = feelNameSet(index);
  const learnings = index.learnings.filter((l) => refsName(l.refs, file, consts, named)).map(({ title, line }) => ({ title, line }));
  const decisions = index.decisions.filter((d) => refsName(d.refs, file, consts, named)).map(({ page, title, status }) => ({ page, title, status }));
  return { file, exists, owners, learnings, decisions };
}

/** The names the index's feel rows give (UPPER_SNAKE constants and object keys). */
function feelNameSet(index: OwnerIndex) {
  return new Set((index.feel ?? []).map((f) => f.name));
}

/**
 * Git, read-only, from the project root (git-exec.mts: git found on PATH outside the project and its work trees, a
 * reduced environment with no index lock taken, no fsmonitor, textconv or external diff command, the repository's own
 * content filters switched off, 5 s). The repository may be the project's own or one it sits inside.
 * @returns stdout, or null when git is missing, its filters cannot be listed or switched off, or it fails
 */
export function gitRead(projectRoot: string, args: string[], { timeout = 5000 }: { timeout?: number } = {}): string | null {
  if (!inGitWorkTree(projectRoot)) return null;
  const git = findGit(projectRoot);
  if (!git) return null;
  const filters = repositoryFiltersOf(projectRoot, git);
  if (filters === null) return null;
  const r = gitSync(git, projectRoot, args, { timeout, maxBuffer: 16 * 1024 * 1024, filters });
  return r.error || r.status !== 0 ? null : r.stdout;
}

/**
 * Files under src/, public/ and index.html changed since `since` (a commit), else uncommitted (staged, unstaged and
 * untracked). Null when git cannot answer.
 */
export function changedFiles(projectRoot: string, { since = null }: { since?: string | null } = {}) {
  let diff = gitRead(projectRoot, ['diff', '--name-only', '--no-renames', '--relative', since ?? 'HEAD', '--', ...WATCHED]);
  // a repository with no commit yet has no HEAD: what is staged is the change
  if (diff === null && !since && gitRead(projectRoot, ['rev-parse', '--git-dir']) !== null && gitRead(projectRoot, ['rev-parse', '--verify', '-q', 'HEAD']) === null) {
    diff = gitRead(projectRoot, ['diff', '--cached', '--name-only', '--no-renames', '--relative', '--', ...WATCHED]);
  }
  if (diff === null) return null;
  const untracked = gitRead(projectRoot, ['ls-files', '--others', '--exclude-standard', '--', ...WATCHED]) ?? '';
  return [...new Set(`${diff}\n${untracked}`.split(/\r?\n/).map((l) => l.trim()).filter(Boolean))].sort();
}

/**
 * The owners of each file, best first, with the learnings and decisions that cite it.
 * @param files project-relative (or absolute) paths
 * @param [opts] since/changed add the files git reports
 */
export function wikiOwners(projectRoot: string, files: string[] = [], { since = null, changed = false, cache = true }: { since?: string | null; changed?: boolean; cache?: boolean } = {}): Array<{
  file: string; exists: boolean; owners: Array<{ page: string; section: string | null; line: number | null; rank: number; reason: string }>;
  learnings: Array<{ title: string; line: number }>; decisions: Array<{ page: string; title: string; status: string | null }>;
}> {
  const list = files.map((f) => projectRel(projectRoot, f) ?? toPosix(String(f)));
  if (since || changed) {
    const more = changedFiles(projectRoot, { since });
    if (more === null) throw new Error(`git could not list the changed files${since ? ` since ${since}` : ''} (no git repository, git not on PATH, or an unknown commit)`);
    list.push(...more);
  }
  const index = ownerIndex(projectRoot, { cache });
  return [...new Set(list)].map((f) => ownersFrom(index, projectRoot, f));
}

// ------------------------------------------------------------------------------------------------- learnings

/**
 * The learnings for some files (citing their path, file name or constants) or an area (its "<area>:" label, Area
 * line or a title word), newest first as the page orders them, each with its full text.
 *   `index`: an owner index already read (else it is read here)
 */
export function learningsFor(projectRoot: string, { files = [], area = null, cache = true, index: given = null }: { files?: string[]; area?: string | null; cache?: boolean; index?: ReturnType<typeof ownerIndex> | null } = {}) {
  const index = given ?? ownerIndex(projectRoot, { cache });
  const rels = files.map((f) => projectRel(projectRoot, f) ?? toPosix(String(f)));
  const keys = feelKeys(index);
  const consts: Array<[string, ReturnType<typeof fileConstants>['consts']]> = rels.map((f) => [f, fileConstants(projectRoot, f, { keys }).consts]);
  const word = area ? new RegExp(`(^|[^\\w-])${escapeRe(String(area).trim().toLowerCase())}(?:e?s)?(?![\\w])`, 'i') : null;
  const named = feelNameSet(index);
  return index.learnings.filter((l) => consts.some(([f, c]) => refsName(l.refs, f, c, named)) || (word && (word.test(l.area ?? '') || word.test(l.title))));
}

// ------------------------------------------------------------------------------------------------- health

/**
 * Every constant defined under src/, read as lint's tuning rules read it (lint-drift.mts codeConstants, with the
 * object-key names the index's feel rows give): name → [{ file, raw, num, value, line, saved }] (`saved`: a value kept in a
 * knob file sink's JSON, which the game runs over the code default, so drift is judged against it).
 */
export function srcConstants(projectRoot: string, { keys = null }: { keys?: Iterable<string> | null } = {}) {
  const out = new Map();
  for (const [name, defs] of srcDefinitions(projectRoot, { keys })) out.set(name, defs.map((d) => ({ file: d.file, raw: d.raw, num: d.value, value: d.value, line: d.line, ...(d.saved ? { saved: true } : {}) })));
  return out;
}

/**
 * Feel rows whose value differs from every definition of the constant in src/ (a row with no single number, or a
 * constant with no numeric definition, is never drift): lint's tuning-drift, through the same engine (feelChecks).
 */
export function tuningDrift(index: OwnerIndex, code: Map<string, Array<{ file: string; raw: string; value: number | null; line: number; saved?: boolean }>>) {
  const out = [];
  for (const f of feelChecks(index, code)) {
    if (!f.check.drift) continue;
    const d = f.check.def;
    out.push({ name: f.name, page: f.page, line: f.line, section: f.section, wiki: f.wiki, code: d.raw, file: d.file, codeLine: d.line });
  }
  return out;
}

/**
 * The code paths the wiki claims exist that do not: exactly lint's code-path-missing findings, one per page and path
 * (`[{ path, page, line }]`, the page's first claim), read by lint's own reader (index.claims, lint-drift.mts
 * codePathClaims) and checked by its own test (missingPathTest: the top folder is a project folder, so no src/ path
 * before the scaffold made src/, and the path exists neither in the project, nor in the wiki, nor next to the page).
 */
export function missingCodePaths(index: OwnerIndex, projectRoot: string) {
  const missing = missingPathTest({ root: projectRoot, wikiDir: path.resolve(projectRoot, index.wikiRel ?? '.') });
  return (index.claims ?? []).filter((c) => missing(path.posix.dirname(c.page), c.rel)).map((c) => ({ path: c.rel, page: c.page, line: c.line }));
}

const SHA_RE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i;

/** The nearest folder at or above `dir` that holds `.git` (a folder, or the file a worktree has); null when none does. */
function repoFolder(dir: string) {
  let d = path.resolve(dir);
  for (;;) {
    if (existsSync(path.join(d, '.git'))) return d;
    const parent = path.dirname(d);
    if (parent === d) return null;
    d = parent;
  }
}

/**
 * What HEAD resolves to, read from the git files without starting git: a sha, "<ref>@unborn" before the first
 * commit, null when neither the project folder nor a folder above it holds `.git`. Follows a linked worktree's `.git`
 * file and `commondir`, and packed-refs.
 */
export function headRef(projectRoot: string): string | null {
  try {
    const top = repoFolder(projectRoot);
    if (!top) return null;
    let gitDir = path.join(top, '.git');
    if (statSync(gitDir).isFile()) {
      const m = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(gitDir, 'utf8'));
      if (!m) return null;
      gitDir = path.resolve(top, m[1]);
    }
    const head = readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    if (SHA_RE.test(head)) return head.toLowerCase();
    const ref = /^ref:\s*(\S+)$/.exec(head)?.[1];
    if (!ref) return null;
    let common = gitDir;
    try {
      common = path.resolve(gitDir, readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim());
    } catch {
      // not a linked worktree
    }
    const dirs = [...new Set([gitDir, common])];
    for (const dir of dirs) {
      try {
        const sha = readFileSync(path.join(dir, ...ref.split('/')), 'utf8').trim();
        if (SHA_RE.test(sha)) return sha.toLowerCase();
      } catch {
        // packed, or no commit yet
      }
    }
    for (const dir of dirs) {
      try {
        for (const line of readFileSync(path.join(dir, 'packed-refs'), 'utf8').split(/\r?\n/)) {
          const [sha, name] = line.trim().split(/\s+/);
          if (name === ref && SHA_RE.test(sha)) return sha.toLowerCase();
        }
      } catch {
        // no packed refs
      }
    }
    return `${ref}@unborn`;
  } catch {
    return null;
  }
}

/** Entity pages under the wiki: the only pages whose working-tree state "written before code" reads. */
const isEntityPage = (rel: string) => ENTITY_PAGE_RE.test(rel);

/** The history facts (first src/ commit, learnings at the last M commit): they change only with HEAD. */
function headFacts(projectRoot: string, wikiRel: string) {
  const out: { srcKnown: boolean; firstCode: number | null; learningsAtM: number | null; mCommit: string | null } = { srcKnown: false, firstCode: null, learningsAtM: null, mCommit: null };
  const srcLog = gitRead(projectRoot, ['log', '--format=%cI', '--', 'src']);
  if (srcLog !== null) {
    const times = srcLog.split(/\r?\n/).filter(Boolean);
    const first = times.length ? Date.parse(times[times.length - 1]) : NaN;
    out.srcKnown = true;
    out.firstCode = Number.isFinite(first) ? first : null;
  }
  const m = gitRead(projectRoot, ['log', '-n', '1', '--format=%H %s', '-E', '--grep=^M[0-9]+']);
  if (m !== null) {
    const sha = m.trim().split(' ')[0];
    if (sha) {
      out.mCommit = m.trim().slice(0, 60);
      // "./": a path from the project folder, which may sit below the repository's top
      const old = gitRead(projectRoot, ['show', `${sha}:./${wikiRel === '.' ? '' : `${wikiRel}/`}${LEARNINGS_PAGE}`]);
      out.learningsAtM = old === null ? 0 : parseLearnings(normalizeText(old)).length;
    } else out.learningsAtM = 0;
  }
  return out;
}

/** The last commit of each clean entity page (page → ms); null when git cannot answer. */
function entityCommits(projectRoot: string, wikiRoot: string) {
  const all = wikiCommitTimes(wikiRoot, projectRoot);
  return all ? Object.fromEntries([...all].filter(([p]) => isEntityPage(p))) : null;
}

/**
 * The git facts of the health line: entity pages last committed before the first src/ commit, and the learnings count
 * at the last M commit. Cached in .pixelriver/cache: the history facts keyed by the commit HEAD resolves to (read from the
 * git files, so a commit, an amend or a checkout renews them and a wiki edit does not), the entity pages' commit times
 * by HEAD plus those pages' mtimes. `mode: 'cached'` never starts git: it answers from a matching cache entry, else
 * unknown (null). A repository above the project folder counts only when its HEAD holds files of the project (a home
 * folder kept in git does not make every game below it read that history).
 */
function gitHealth(projectRoot: string, wikiRoot: string, wikiRel: string, index: OwnerIndex, { cache, mode }: { cache: boolean; mode: 'cached' | 'read' }): { preCode: string[] | null; learningsAtM: number | null } {
  const head = headRef(projectRoot);
  if (!head) return { preCode: null, learningsAtM: null };
  const file = path.join(projectRoot, CACHE_DIR, HEALTH_CACHE);
  const entityKey = wikiFingerprint(wikiRoot, isEntityPage);
  const hit = cache || mode === 'cached' ? readCache(file) : null;
  const same = hit?.v === ENGINE_VERSION && hit.head === head && hit.wikiRel === wikiRel ? hit : null;
  let facts = same;
  let commits = same?.entity?.key === entityKey ? same.entity.commits : undefined;
  if (mode === 'cached') {
    if (!facts) return { preCode: null, learningsAtM: null };
    if (commits === undefined) commits = null;
  } else {
    if (!facts && repoFolder(projectRoot) !== path.resolve(projectRoot) && !gitRead(projectRoot, ['ls-tree', '--name-only', 'HEAD'])?.trim()) return { preCode: null, learningsAtM: null };
    if (!facts) facts = headFacts(projectRoot, wikiRel);
    if (commits === undefined) commits = facts.srcKnown && facts.firstCode !== null ? entityCommits(projectRoot, wikiRoot) : null;
    if (cache && (facts !== same || commits !== same?.entity?.commits)) {
      const { srcKnown, firstCode, learningsAtM, mCommit } = facts;
      writeCache(projectRoot, HEALTH_CACHE, { v: ENGINE_VERSION, head, wikiRel, srcKnown, firstCode, learningsAtM, mCommit, entity: { key: entityKey, commits } });
    }
  }
  let preCode = null;
  if (facts.srcKnown && facts.firstCode === null) preCode = []; // no code committed yet: nothing was written before it
  else if (facts.srcKnown && commits) preCode = Object.keys(index.pages).filter((p) => isEntityPage(p) && commits[p] !== undefined && commits[p] < facts.firstCode).sort();
  return { preCode, learningsAtM: facts.learningsAtM ?? null };
}

/**
 * The wiki's health. drift: tuning rows that differ from the code plus cited code paths that do not exist;
 * preCodePages: entity pages last committed before the first src/ commit (null without git); learnings: entries;
 * learningsNew: entries since the last "M<n>" commit (all of them before the first; null without git); inbox: report
 * lines waiting in .pixelriver/wiki-inbox.md; unfiled: the owner decisions in brief.md no decision page files and the
 * judged bake-offs nobody picked (wiki-unfiled.mts; null when they cannot be read).
 * `git`: true reads git (a few read-only calls after a commit, cached until HEAD moves); 'cached' is the fast path for
 * hooks: the git facts only from the cache an earlier `git: true` call filled, else null; false leaves git out.
 */
export function wikiHealth(projectRoot: string, { cache = true, git = true }: { cache?: boolean; git?: boolean | 'cached' } = {}) {
  const ctx = wikiContext(projectRoot);
  const index = ownerIndex(projectRoot, { cache });
  const tuning = tuningDrift(index, srcConstants(projectRoot, { keys: feelKeys(index) }));
  const missingPaths = missingCodePaths(index, projectRoot);
  const g = git ? gitHealth(projectRoot, ctx.wikiRoot, ctx.wikiRel, index, { cache, mode: git === 'cached' ? 'cached' : 'read' }) : { preCode: null, learningsAtM: null };
  const learnings = index.learnings.length;
  const h = {
    drift: tuning.length + missingPaths.length,
    tuning,
    missingPaths,
    preCodePages: g.preCode ? g.preCode.length : null,
    preCode: g.preCode ?? [],
    learnings,
    learningsNew: g.learningsAtM === null ? null : Math.max(0, learnings - g.learningsAtM),
    inbox: inboxItems(projectRoot).length,
    unfiled: unfiledOf(projectRoot, ctx.wikiRoot),
  };
  return { ...h, line: wikiHealthLine(h) };
}

/**
 * "wiki: 0 drift, 2 pages written before code, learnings 6 (+2 this milestone), inbox 0", then ", unfiled 3 (2 owner
 * decisions, 1 bake-off)" when something is unfiled.
 */
export function wikiHealthLine(h: {
    drift: number; tuning?: any[]; missingPaths?: any[]; preCodePages: number | null; learnings: number; learningsNew: number | null; inbox: number;
    unfiled?: { count: number; decisions: number; bakeoffs: number } | null;
  }) {
  const kinds = [h.tuning?.length ? `${h.tuning.length} tuning` : '', h.missingPaths?.length ? `${h.missingPaths.length} code path${h.missingPaths.length === 1 ? '' : 's'}` : ''].filter(Boolean);
  const parts = [`${h.drift} drift${h.drift && kinds.length ? ` (${kinds.join(', ')})` : ''}`];
  if (h.preCodePages !== null && h.preCodePages !== undefined) parts.push(`${h.preCodePages} page${h.preCodePages === 1 ? '' : 's'} written before code`);
  parts.push(`learnings ${h.learnings}${h.learningsNew !== null && h.learningsNew !== undefined ? ` (+${h.learningsNew} this milestone)` : ''}`);
  parts.push(`inbox ${h.inbox}`);
  if (h.unfiled?.count) parts.push(`unfiled ${unfiledSummary(h.unfiled)}`);
  return `wiki: ${parts.join(', ')}`;
}

/** The unfiled counts, or null when they cannot be read (the health line leaves them out). */
function unfiledOf(projectRoot: string, wikiRoot: string) {
  try {
    return unfiledCount(projectRoot, { wikiRoot });
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------------------------------------- after a decision

const STOP_WORDS = new Set(
  'about above after again against also although among another because been before being below between but could does doing done down during else from further game have having here into itself just made make many more most much must never other over page rather same should since some such than that their them then there these they this those through under until upon used uses using very want were what when where which while whole will with within without would your instead keeps kept decision decided changes changed agent user request asked'.split(' '),
);
/** Words of three letters or fewer that carry no fact (a 3-letter word such as "far", "top" or "hud" does). */
const SHORT_STOP = new Set('a an the and or nor of on in at to by for is are was be as it its not but has had can our you we he she his her him who how why too via may now yet so if up do did out off own new old use'.split(' '));
/** Words that state how many or where; next to a decision's subject they state the arrangement a decision changes. */
const COUNT_WORDS = new Set('one two three four five six seven eight nine ten eleven twelve twenty thirty both each per either every all only single sole no none half twice double'.split(' '));
const SAME_COUNT: Readonly<Record<string, string>> = Object.freeze({ every: 'all', each: 'per' });
/** Words that spread a thing over several places: "both sides", "15 per side", "on either side". */
const SPREAD_WORDS = new Set(['both', 'each', 'per', 'either']);
/** A done plan task ("- [x] …") is a record of what was built, not a fact to update. */
const DONE_TASK_RE = /^\s*[-*+]\s+\[[xX]\]/;

const wordsOf = (text: unknown) => String(text ?? '').toLowerCase().replace(/\]\([^)]*\)/g, ']').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const stemOf = (w: string) => (w.length > 3 && w.endsWith('s') && !/(?:ss|us|is)$/.test(w) ? w.slice(0, -1) : w);
const isCount = (w: string) => /^\d+(?:\.\d+)?$/.test(w) || COUNT_WORDS.has(w);
const countKey = (w: string) => (/^\d/.test(w) ? String(Number(w)) : SAME_COUNT[w] ?? w);
const isContent = (w: string) => !isCount(w) && !SHORT_STOP.has(w) && !STOP_WORDS.has(w) && (w.length >= 3 || /\d/.test(w));
/** Clauses of a text (split at punctuation), each as its words without the short stop words. */
const clausesOf = (text: unknown) => String(text ?? '').replace(/\]\([^)]*\)/g, ']').split(/[,;:.!?]+(?=\s|$)|[()[\]—–]/).map((c) => wordsOf(c).filter((w) => !SHORT_STOP.has(w))).filter((c) => c.length);
const countOrStem = (w: string) => (isCount(w) ? countKey(w) : stemOf(w));

/**
 * Does a run of words put a count the decision does not state within 3 words of a title word (`conflict`), or a
 * spread word ("both", "each", "per", "either") within 2 (`spread`)?
 * @param raw lower-case words
 */
function countsNear(raw: string[], words: { title: string[]; counts: Set<string> }) {
  let conflict = false;
  let spread = false;
  raw.forEach((w, i) => {
    if (!words.title.includes(stemOf(w))) return;
    for (let j = Math.max(0, i - 3); j <= Math.min(raw.length - 1, i + 3); j++) {
      if (j === i || !isCount(raw[j]) || words.counts.has(countKey(raw[j]))) continue;
      conflict = true;
      if (SPREAD_WORDS.has(raw[j]) && Math.abs(j - i) <= 2) spread = true;
    }
  });
  return { conflict, spread };
}

/**
 * What a decision says, as word stems: `title` (its subject and new fact), `description` (more context), the count
 * words it states (`counts`: "all", "one", "30"), and `phrases`: the word pairs of the title ("far side", "one side")
 * a line that already states the new fact repeats.
 */
export function decisionWords({ title, description = '' }: { title: string; description?: string }) {
  const pick = (text: unknown, skip: string[], max: number) => {
    const out: string[] = [];
    for (const w of wordsOf(text)) {
      const s = stemOf(w);
      if (isContent(w) && !out.includes(s) && !skip.includes(s)) out.push(s);
      if (out.length >= max) break;
    }
    return out;
  };
  const t = pick(title, [], 12);
  const d = pick(description, t, 12);
  const counts = new Set(wordsOf(`${title} ${description}`).filter(isCount).map(countKey));
  const phrases = new Set();
  const inTitle = (w: string) => t.includes(stemOf(w));
  for (const clause of clausesOf(title)) {
    for (let i = 0; i + 1 < clause.length; i++) {
      const [a, b] = [clause[i], clause[i + 1]];
      if ((inTitle(a) || isCount(a)) && (inTitle(b) || isCount(b)) && (inTitle(a) || inTitle(b))) phrases.add(`${countOrStem(a)} ${countOrStem(b)}`);
    }
  }
  return { title: t, description: d, counts, phrases };
}

/** The terms a decision's title and description use, title first (for messages). */
export function decisionTerms(text: string, max = 12) {
  return decisionWords({ title: text }).title.slice(0, max);
}

/**
 * How one line relates to a decision: null when it says nothing about the subject, already states the new fact (a
 * clause repeats a title phrase and spreads the subject no other way) or is not worth a look; else its score and
 * terms. A line gains 2 for each title word and 1 for each description word (at most 2) it holds, 3 when it puts a
 * count the decision does not state next to a title word, and 1 more for a spread word there; a done plan task
 * loses 3.
 */
function echoScore(line: string, words: ReturnType<typeof decisionWords>) {
  const raw = wordsOf(line);
  const stems = raw.map(stemOf);
  const t = words.title.filter((s) => stems.includes(s));
  const d = words.description.filter((s) => stems.includes(s));
  if (!t.length || t.length + d.length < 2) return null;
  for (const clause of clausesOf(line)) {
    const restates = clause.some((w, i) => i + 1 < clause.length && words.phrases.has(`${countOrStem(w)} ${countOrStem(clause[i + 1])}`));
    if (restates && !countsNear(clause, words).spread) return null;
  }
  const { conflict, spread } = countsNear(raw, words);
  const score = 2 * t.length + Math.min(2, d.length) + (conflict ? 3 : 0) + (spread ? 1 : 0) - (DONE_TASK_RE.test(line) ? 3 : 0);
  return score >= 3 ? { score, terms: [...t, ...d] } : null;
}

/** A template hint, no statement of the game: a TODO(pixelriver) line, or a "Not run yet (…)" / "Not filled yet (…)" placeholder. */
const isTemplateHint = (line: string) => /TODO\(pixelriver\)/.test(line) || LATER_RE.test(line.replace(/^\s*(?:[-*+]\s+)?/, ''));

/**
 * After a new decision, the wiki lines that may still state the old fact. Every page `pixelriver wiki search` finds
 * for the decision's words is read line by line (managed blocks, code fences, headings and the frontmatter skipped);
 * lines that link to the new decision or already repeat its title's phrases ("far side") are left out, and lines that
 * put another count or spread ("15 per side", "both sides") next to its subject rank first. At most 2 per page.
 * @param decision exclude: the new
 *   decision pages (left out, and lines linking to them are too)
 */
export function decisionEchoes(wikiRoot: string, { title, description = '', exclude = [], limit = 8 }: { title: string; description?: string; exclude?: string[]; limit?: number }): Array<{ page: string; line: number; text: string; terms: string[]; score: number }> {
  const words = decisionWords({ title, description });
  if (words.title.length + words.description.length < 2) return [];
  const links = exclude.flatMap((p) => [p.replace(/^\/+/, ''), path.posix.basename(p)]); // "/decisions/x.md", "(x.md)"
  const pages = new Map(loadBundle(wikiRoot).map((p) => [p.path, p]));
  const ranked = search(wikiRoot, [...words.title, ...words.description].join(' '), { limit: pages.size || 1 });
  const hits: Array<{ page: string; line: number; text: string; terms: string[]; score: number; rank: number }> = [];
  ranked.forEach((r, rank) => {
    const page = pages.get(r.path);
    if (!page || exclude.includes(r.path)) return;
    const managed = managedLines(page.text);
    const lines = page.text.split('\n');
    const found = [];
    let fence = null;
    for (let i = Math.max(0, page.bodyLine - 1); i < lines.length; i++) {
      const f = FENCE_RE.exec(lines[i]);
      if (fence) {
        if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
        continue;
      }
      if (f) {
        fence = f[1];
        continue;
      }
      if (managed.some(([a, b]) => i + 1 >= a && i + 1 <= b) || HEADING_LINE_RE.test(lines[i]) || isTemplateHint(lines[i])) continue;
      if (links.some((l) => lines[i].includes(l))) continue;
      const s = echoScore(lines[i], words);
      if (s) found.push({ page: r.path, line: i + 1, text: clip(lines[i].replace(/^\s*[-*+|]\s*/, ''), 160), terms: s.terms, score: s.score, rank });
    }
    found.sort((a, b) => b.score - a.score || a.line - b.line);
    hits.push(...found.slice(0, 2));
  });
  return hits
    .sort((a, b) => b.score - a.score || a.rank - b.rank || a.line - b.line)
    .slice(0, limit)
    .map(({ rank, ...h }) => h);
}
